# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Darts S.A.M server: runs on the computer the cameras are plugged into (a
Mac or PC; the desktop apps are this in a window).

  python -m server.app            # finds USB cameras; add a phone on the app's Cameras screen

For development: --no-cameras leaves the cameras alone, and --camera SOURCE
names them outright instead of what was found and added.

Serves the web app (web/), watches the cameras, and pushes dart events to the
app over a WebSocket. docs/architecture.md says where everything else is.
"""
import argparse
import asyncio
import copy
import hashlib
import json
import math
import os
import shutil
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, RedirectResponse, Response
from pydantic import BaseModel
from websockets.exceptions import ConnectionClosed

from . import accountsync, autocalib, board, boardowner, build, cameras, camhealth, camlist, data_api, db, detect_nn, features, guard, limits, link, paths, release, report, reportsync, share, syncdata
from .awake import keep_awake
from . import calib, omni, visitvideo
from .tracker import STABLE_FRAMES, Tracker
from .version import Compress, WebFiles, vision_files, web_version

WEB = paths.BUNDLE / "web"
CONFIG_PATH = paths.HOME / "config.json"
# "added": stream addresses added in the app; "off": names of cameras switched
# off there; "calibration": by camera name (see camlist.py). "devices", like
# --camera, names the cameras outright and turns all of that off. "order": the
# cameras' names in the order they are shown. "width", "height", "fps": what
# USB cameras are asked for (Cameras screen, one of SIZES and RATES);
# "standby": minutes unused before the cameras rest, 0 never (STANDBY).
# "needs_lineup": names of USB cameras whose calibration came from the old
# number-based names and is unverified until the player lines them up again;
# "legacy": what the one-time rename (camlist.migrate) kept aside;
# "cameras_named": that rename has run.
# "last_names": Windows and macOS, camera number -> name at the last start that could read the system's
# list; "standing_in": the numbers going by temporary names since one that could not (camlist._stand_in).
# "features": unreleased features that are on, and "-name" for a released one that is off (features.py); DARTSSAM_FEATURES goes first.
# "anchors": USB camera name -> a small grey picture of its view when its line-up
# was saved (camhealth.pack), what a knock is measured against.
# "detector": "nn" (trained ONNX pose model) or "classic"
# (fixed classical detector).
# "auto_calibrate_on_start": every lined-up camera finds the board again as the server
# starts, if its board is empty (start_calibration; default on).
# "host": the hosted site's address; "link": {"token"} once paired with an
# account there (see link.py), and with "holder" (the player here who is that
# account), "upload_past", "push" and "pull" (cursors) once games are kept in
# step with it (accountsync.py; only when "everyone" is true, set by POST /api/link/players
# once the people here and there were matched), "name_first" until the holder's name and the account's are
# settled and "last_sync" after a good round; "holder": null
# means the pairing is for the cameras only. "share": whether its owner agreed to send what
# it records without an account (see share.py). Without "link" or a yes in
# "share" this server contacts nothing.
DEFAULTS = {"devices": None, "added": [], "off": [], "order": [], "width": 1280, "height": 720, "fps": 15,
            "standby": 15, "detector": "nn", "calibration": {}, "camera_controls": {}, "camera_levels": {},
            "needs_lineup": [], "legacy": {}, "cameras_named": False, "anchors": {}, "auto_calibrate_on_start": True, "auto_calibrate_low_accuracy": True, "host": None, "link": None, "share": None}
SIZES = [(640, 360), (1280, 720), (1920, 1080)]  # all one shape, so calibration scales from one to another
RATES = [15, 30]
STANDBY = [0, 5, 15, 30, 60]
DETECTORS = ["nn", "classic"]
SHARED_PATH = paths.HOME / "data" / "shared.json"  # which games have been sent (share.py)

loop: asyncio.AbstractEventLoop | None = None


@asynccontextmanager
async def lifespan(_app):
    global loop
    loop = asyncio.get_running_loop()  # lets the camera thread send events to the app
    if config.get("link") and site():
        start_link()
    start_share()
    if pair_at_start:
        loop.create_task(_pair(announce=True))
    if config.get("omni_ip"):
        try:
            await ring.select(omni.address(config["omni_ip"]))
        except ValueError as exc:
            print("Target Omni:", exc)
    try:
        yield
    finally:
        await ring.select("")


app = FastAPI(lifespan=lifespan)
config = dict(DEFAULTS)
extra_hosts: list[str] = []  # hostnames added with --allow-host
# No sign-in here, so pages on other websites are kept out (guard.py), and no request may be huge (limits.py).
app.add_middleware(Compress)  # first: innermost, see version.py
app.add_middleware(limits.BodyLimit)
app.add_middleware(guard.LocalOnly, extra=lambda: [*(config.get("hosts") or ()), *extra_hosts])
cams: dict[int, cameras.Camera] = {}
sources: list | None = None  # cameras named with --camera; None: config.json, else auto-detect
found: list[int] = []  # the USB cameras the last search saw, switched off or not
cameras_on = False  # False under --no-cameras
refreshing = threading.Lock()
wanted = time.time()  # when the cameras were last wanted: a dart, a game, the Cameras screen
resting = False  # standby: the cameras have let go of their devices until wanted
tracker = Tracker({})
health = camhealth.Health()  # which USB cameras look knocked (camhealth.py); kept in memory only: the anchors find it again
clients: set[WebSocket] = set()
board_owner = boardowner.BoardOwner()  # which tab scores the board (boardowner.py)
lock = threading.Lock()
live_state: dict | None = None
tv_state: dict | None = None


def _detector() -> str:
    d = config.get("detector")
    return d if d in DETECTORS and (d == "classic" or detect_nn.available()) else "classic"


def _stable_frames() -> int:
    return max(STABLE_FRAMES, round(config["fps"] * 0.2))


def _cv_threads() -> int:
    """Threads OpenCV may use: DARTSSAM_CV_THREADS, or 1. Its default is one per
    processor, and the idle ones spin between camera pictures: several processors
    busy with nothing going on. More threads only speed up the trained model."""
    try:
        return max(1, int(os.environ.get("DARTSSAM_CV_THREADS", "")))
    except ValueError:
        return 1


def load_config():
    if CONFIG_PATH.exists():
        config.update(json.loads(CONFIG_PATH.read_text()))
    paired = config.get("link") or {}
    if paired.get("holder") is not None and "name_first" not in paired:
        # Paired before holders' names were synced: a first sync for the names. Pulled from
        # the start, as the account's name may already be behind the cursor.
        config["link"] = {**paired, "name_first": True, "pull": 0}
    tracker.use_nn = _detector() == "nn"
    tracker.stable_frames = _stable_frames()


def save_config():
    CONFIG_PATH.write_text(json.dumps(config, indent=2))


def rebuild_tracker():
    with lock:
        tracker.H = {int(i): calib.view(p) for i, p in calibration_by_id().items()}
        tracker.use_nn = _detector() == "nn"
        tracker.stable_frames = _stable_frames()
        tracker.reset()
    if the_link:
        the_link.say_hello()  # the hosted site shows how many cameras score


def start_cameras():
    """Find the cameras and start watching them: at startup, and again whenever
    the app asks (a camera plugged in late, or back under another number)."""
    global cams, found
    old, cams = cams, {}  # a new dict, so nothing reading the old one sees it change
    for c in old.values():
        c.stop()
    for c in old.values():
        c.join()  # auto-detect can't open a device an old camera still holds
    if fixed():
        found, devices = [], sources or config["devices"]
        camlist.identify([])
        renamed = False
    else:
        # First launch on Windows is manual. Do not probe every capture device
        # before the user has even chosen a scoring source.
        camlist.choose_names(config, "cameraIds" in features.home(config))
        scan = sys.platform != "win32" or config.get("usb_enabled", bool(config["calibration"]))
        found = cameras.discover() if scan and not config.get("omni_ip") else []
        camlist.identify(found)
        renamed = camlist.settle(config) or _name_cameras()  # before "order" and "off" are read below
        devices = camlist.ordered(camlist.running(found, config["added"], config["off"]), config["order"])
    print("cameras:", devices)
    global resting, wanted
    resting, wanted = False, time.time()
    _strangers.clear()
    moved = camlist.adopt(config["calibration"], [camlist.name(dev) for dev in devices]) or renamed  # from before cameras had names
    cams = {i: cameras.Camera(i, dev, config["width"], config["height"], config["fps"],
                              controls=_controls_for(camlist.name(dev)),
                              levels=(config.get("camera_levels") or {}).get(camlist.name(dev)))
            for i, dev in enumerate(devices)}
    if resize_calibration(devices) or moved:
        save_config()
    health.reset_swaps()
    rebuild_tracker()


_strangers: set[int] = set()  # cameras whose picture is not the one saved under their number


def _name_cameras() -> bool:
    """The one-time rename of "usb:<number>" keys (camlist.migrate), after a copy
    of config.json is saved beside it as config.json.bak-<date and time>."""
    trial = copy.deepcopy(config)
    if fixed() or not camlist.migrate(trial, {i: camlist.name(i) for i in found}):
        return False
    if CONFIG_PATH.exists():
        shutil.copy2(CONFIG_PATH, CONFIG_PATH.with_name("config.json.bak-" + time.strftime("%Y-%m-%d-%H%M%S")))
    config.update(trial)
    print("cameras: saved names renamed, to be lined up again:", config["needs_lineup"])
    return True


def fit_to(saved, size):
    """A found calibration (which knows the picture size it was made at) moved to
    pictures of `size` [w, h]. Anything else is returned as it is."""
    if isinstance(saved, dict) and saved.get("size") and list(saved["size"]) != list(size):
        return calib.rescale(saved, saved["size"], size)
    return saved


def resize_calibration(devices) -> bool:
    """Every USB camera's picture is the size in config.json (cameras.Camera
    resizes one that gives another), so a calibration found at another size is
    scaled to it. Before 1.7.2 a camera's pictures came at whatever size it gave,
    and a line-up found then, used unscaled, puts the 20 somewhere else and every
    dart on the wrong number. Whether any changed."""
    size, changed = [config["width"], config["height"]], False
    for name in map(camlist.name, devices):
        saved = config["calibration"].get(name)
        if camlist.kind(name) == "usb" and fit_to(saved, size) is not saved:
            print(f"calibration: {name} scaled from {saved['size'][0]}x{saved['size'][1]} to {size[0]}x{size[1]}")
            config["calibration"][name] = fit_to(saved, size)
            changed = True
    return changed


def fixed() -> bool:
    """The cameras were named when the server was started (--camera, or
    "devices" in config.json), so the app can't add, remove or switch them."""
    return bool(sources or config["devices"])


def key(cam_id: int) -> str:
    """The name a running camera's calibration is saved under."""
    cam = cams.get(cam_id)
    if cam is None:
        raise HTTPException(404, "camera not available")
    return camlist.name(cam.device)


def calibration_by_id() -> dict:
    """The running cameras' calibration by their id, as the tracker and reports know them."""
    saved = config["calibration"]
    return {str(c.id): saved[camlist.name(c.device)] for c in cams.values() if camlist.name(c.device) in saved}


def scoring_cameras() -> int:
    """How many cameras are both present and calibrated."""
    return sum(1 for i in cams if i in tracker.H)


async def broadcast_local(event: dict):
    """Push an event only to open browser tabs/overlays on this server (a dart or take-out: the board's owner only)."""
    for ws in (board_owner.targets(clients) if event.get("type") in ("dart", "takeout", "removed", "bounce") else list(clients)):
        try:
            await ws.send_json(event)
        except Exception:
            clients.discard(ws)


_last_dart: dict | None = None


async def broadcast(event: dict):
    global _last_dart
    if ring.ip and event.get("type") in ("dart", "takeout", "removed", "bounce"):
        return  # only one automatic source may score this visit
    if event.get("type") == "dart":
        _last_dart = {
            "seg": event.get("seg"), "mult": event.get("mult"),
            "x": event.get("x"), "y": event.get("y"), "at": time.monotonic(),
        }
    if the_link:
        the_link.send_event(event)  # and to the person's apps on the hosted site
    await broadcast_local(event)


ring = omni.Omni(broadcast_local)


class OmniCommand(BaseModel):
    action: str
    ip: str = ""
    visit: int | None = None


@app.post("/api/omni")
async def omni_control(body: OmniCommand, request: Request):
    if not request.client or request.client.host not in ("127.0.0.1", "::1"):
        raise HTTPException(403, "Manage Target Omni on the computer running Darts S.A.M.")
    if body.action == "find":
        try:
            return {"ip": await omni.discover()}
        except (TimeoutError, OSError):
            raise HTTPException(404, "Couldn't find an Omni on this network. Type its IP address instead.")
    async with ring.control:
        try:
            if body.action in ("connect", "disconnect"):
                ip = omni.address(body.ip) if body.action == "connect" else ""
                if ring.owned and ring.socket and ip != ring.ip:
                    await ring.action("stop")
                await ring.select(ip)
                config["omni_ip"] = ip
                save_config()
            else:
                await ring.action(body.action, body.visit)
        except (ValueError, ConnectionClosed) as exc:
            raise HTTPException(409, str(exc))
        return ring.status()


LINEUP_CALM = 3.0  # seconds the board must be calm (no dart/removed/takeout) before a knocked camera finds the board again
_board_match = (None, False)  # opaque match id and finished flag from the scoring tab
_maintenance_window = None  # match whose last visit ended with a confirmed takeout
_lineup_pending: set[int] = set()  # camera ids flagged moved or low accuracy at a takeout, waiting for a calm, empty board
_lineup_quiet = time.time()  # when the last dart/removed/takeout event came
_board_wait = None
_wait_started = 0.0


def board_match(match_id, finished):
    global _board_match
    if isinstance(match_id, str) and 0 < len(match_id) <= 128:
        _board_match = (match_id, finished is True)
    else:
        _board_match = (None, False)


def _board_state(state, now):
    """One wait across the settling period, all cameras and the final clear check."""
    global _board_wait, _wait_started
    if state == _board_wait:
        return
    if state == "waiting":
        _wait_started = now
    _board_wait = state
    tracker.protect_empty = bool(state)
    _lineup_emit({"type": "board_readiness", "state": state or "ready"})


def lineup_events(active, events, now):
    """An early throw belongs to the tracker until removed, never to the next score."""
    if _board_wait:
        if _board_wait == "clear_board" and any(e["type"] == "takeout" for e in events):
            _lineup_pending.clear()
            _board_state(None, now)
            return []
        if tracker.darts or any(e["type"] == "dart" for e in events):
            _lineup_pending.clear()
            _board_state("clear_board", now)
        return []
    note_lineup_events(active, events, now)
    for ev in events:
        if ev["type"] == "takeout":
            ev["low_agreement"] = {c.id: pct for c in active
                                   if (pct := health.low_agreement(camlist.name(c.device))) is not None}
    if _lineup_pending:
        _board_state("waiting", now)  # before takeout releases the player's turn
    return events


def _maintenance_due(name, now, finished=False):
    return (config.get("auto_calibrate_low_accuracy", True)
            and health.maintenance_due(name, _board_match[0], finished, now))


def _lineup_emit(ev: dict):
    print("event:", ev)
    if loop:
        asyncio.run_coroutine_threadsafe(broadcast(ev), loop)


def note_lineup_events(active, events, now: float | None = None):
    """Movement and persistent severe bias can interrupt play. Otherwise wait for a result."""
    global _lineup_quiet, _maintenance_window
    now = time.time() if now is None else now
    if not events:
        # The result may arrive after the pull (e.g. keeping the last Golf shot).
        # Don't claim the board during the settling period if a rematch starts.
        if _maintenance_window:
            if _board_match[0] != _maintenance_window or now - _lineup_quiet > 30:
                _maintenance_window = None
            elif _board_match[1] and now - _lineup_quiet >= LINEUP_CALM and tracker.calm and tracker.clean:
                _maintenance_window = None
                for c in active:
                    if _maintenance_due(camlist.name(c.device), now, finished=True):
                        _lineup_pending.add(c.id)
        return
    _lineup_quiet = now
    _maintenance_window = None
    if any(ev.get("type") == "takeout" for ev in events):
        _maintenance_window = _board_match[0]
        for c in active:
            name = camlist.name(c.device)
            health.assess_visit(name)
            if health.flag(name) or _maintenance_due(name, now):
                _lineup_pending.add(c.id)


def run_lineups(now: float | None = None, frames=None) -> list[dict]:
    """The idle auto-calibration (autocalibrate, idle) for one pending camera, once the board is empty and has
    been calm LINEUP_CALM seconds: never mid-visit, never with darts in. ok re-anchors (set_anchor, in
    autocalibrate); failed leaves the flag and is not retried until the next takeout. Returns the events sent."""
    now = time.time() if now is None else now
    sent = []
    if _board_wait == "waiting" and now - _wait_started > 30 and not tracker.darts:
        _lineup_pending.clear()
    if tracker.darts or not tracker.calm or tracker.changed_at is not None or tracker.doubtful or tracker.pulling:
        return sent
    if not _lineup_pending:
        if _board_wait and tracker.clean:
            _board_state(None, now)
        return sent
    if not tracker.clean or now - _lineup_quiet < LINEUP_CALM:
        return sent
    cam_id = min(_lineup_pending)
    _lineup_pending.discard(cam_id)
    try:
        name = key(cam_id)
    except HTTPException:
        return sent
    flagged = bool(health.flag(name))
    low_acc = _maintenance_due(name, now, finished=_board_match[1])
    if not flagged and not low_acc:  # already lined up (set_anchor) since the takeout
        return sent
    reason = "moved" if flagged else "low_accuracy"
    if not flagged:
        health.attempted(name, _board_match[0], now)
    ev = {"type": "camera_lineup", "camera": cam_id, "name": name, "reason": reason}
    sent.append({**ev, "state": "started"})
    _lineup_emit(sent[-1])
    try:
        _calibrate(cam_id, AutoCalibration(idle=True), frames)
        state = "ok"
    except Exception as e:  # a line-up must never stop the scoring
        print("camera health:", name, "line-up after takeout failed:", getattr(e, "detail", e))
        state = "failed"
    if frames is not None:
        # Observe fresh frames before giving the all-clear, even on failure.
        tracker.stable = 0
        tracker.calm = False
    sent.append({**ev, "state": state})
    _lineup_emit(sent[-1])
    return sent


def tag_held(active, events):
    """A dart seen while a USB camera may have been knocked (camhealth held) is tagged held: the app
    keeps it aside until the camera reads still (web/knockhold.js)."""
    if any(camlist.kind(n) == "usb" and health.held(n) for n in (camlist.name(c.device) for c in active)):
        for ev in events:
            if ev.get("type") == "dart":
                ev["held"] = True


def vision_loop():
    global wanted
    last_seq: dict[int, int] = {}
    while True:
        start = time.time()
        period = 1.0 / config["fps"]
        active = [c for c in cams.values() if c.ok and c.frame is not None and c.id in tracker.H]
        seqs = {c.id: getattr(c, "seq", None) for c in active}
        if active and all(s is not None for s in seqs.values()) and seqs == last_seq:
            time.sleep(max(0.0, period - (time.time() - start)))
            continue
        last_seq = seqs
        frames = {c.id: c.frame for c in active}
        with lock:
            events = tracker.update(frames) if frames else []
            last_sightings = dict(tracker.history[-1]["sightings"]) if (events and tracker.history) else None
        if events:
            wanted = time.time()
        events = lineup_events(active, events, time.time())
        tag_held(active, events)
        for ev in events:
            if ev.get("type") == "dart" and last_sightings is not None and "x" in ev and "y" in ev:
                try:
                    id_to_name = {c.id: camlist.name(c.device) for c in active}
                    sightings_by_name = {id_to_name[cid]: s for cid, s in last_sightings.items() if cid in id_to_name}
                    health.record_dart(list(id_to_name.values()), sightings_by_name, (ev["x"], ev["y"]))
                except Exception as e:
                    print("camera health: record_dart failed:", e)
            print("event:", ev)
            if loop:
                asyncio.run_coroutine_threadsafe(broadcast(ev), loop)
        check_health(active)
        run_lineups(frames=frames)
        time.sleep(max(0.0, period - (time.time() - start)))


_health_noted: dict = {}  # camera name -> (what was last logged, when): check_health's log lines are rate-limited


def _health_log(name, now, reason, text):
    """One short "camera health:" line, at most once per camhealth.CHECK_EVERY a camera; a skip reason
    that has not changed is not repeated, so a long game does not fill the log."""
    last = _health_noted.get(name)
    if last and now - last[1] < camhealth.CHECK_EVERY:
        return
    if reason.startswith("skip") and last and last[0] == reason and now - last[1] < 60:
        return
    _health_noted[name] = (reason, now)
    print("camera health:", name, text)


def check_health(active, now: float | None = None) -> list[dict]:
    """Once the scene is still (darts on the board or not: a knock often comes while darts are pulled),
    look at each USB camera's picture against its anchor (camhealth). Outside `lock`, on a copy of the picture, and at most every
    camhealth.CHECK_EVERY seconds a camera. Returns the events sent (camera_health)."""
    now = time.time() if now is None else now
    why = None if tracker.calm else "skip: not calm"
    empty = bool(tracker.clean and not tracker.darts)  # only an anchor is taken from an empty, clean board
    sent = []
    if not why and not health._swap_checked:
        usb_frames, usb_views, usb_by_name = {}, {}, {}
        for c in active:
            name = camlist.name(c.device)
            saved = config["calibration"].get(name)
            if camlist.kind(name) == "usb" and saved and c.frame is not None:
                usb_frames[name] = c.frame.copy()
                usb_views[name] = calib.view(saved)
                usb_by_name[name] = c
        if len(usb_frames) >= 2:
            try:
                swaps = health.check_startup_swaps(usb_frames, config.get("anchors") or {}, usb_views)
            except Exception as e:
                print("camera health: startup swap check failed:", e)
                swaps = {}
            for name, sw in swaps.items():
                c = usb_by_name[name]
                matched_label = camlist.label(sw["matched_name"])
                print("camera health:", name, f"swapped with {sw['matched_name']} (match={sw['match']}, own={sw['own_match']})")
                ev = {"type": "camera_health", "camera": c.id, "name": name, **sw, "matched_label": matched_label}
                print("event:", ev)
                sent.append(ev)
                if loop:
                    asyncio.run_coroutine_threadsafe(broadcast(ev), loop)
    for c in active:
        name = camlist.name(c.device)
        saved = config["calibration"].get(name)
        if camlist.kind(name) != "usb" or not saved or c.frame is None:
            continue
        if why:
            _health_log(name, now, why, why)
            continue
        packed = (config.get("anchors") or {}).get(name)
        anchor = health.anchor(name, packed)
        if anchor is None:
            # A line-up saved before anchors were kept has none. The first still empty, clean board after
            # the start is taken as it, unless the camera is flagged needs_lineup: that one is
            # unverified (it may be where its line-up was never made), so nothing is taken from it.
            if not empty:
                _health_log(name, now, "skip: no anchor, waiting", "skip: no anchor, waiting for an empty board")
            elif not _needs_lineup(c, name) and health.due(name, now):
                config.setdefault("anchors", {})[name] = camhealth.pack(c.frame.copy())
                save_config()
                _health_log(name, now, "anchor", "no anchor: took this picture as it")
            else:
                _health_log(name, now, "skip: no anchor", "skip: no anchor" + (", needs_lineup" if _needs_lineup(c, name) else ""))
            continue
        if not health.due(name, now):
            continue
        frame = c.frame.copy()
        try:
            got = camhealth.measure(anchor, frame, calib.view(saved))
        except Exception as e:  # a check must never stop the scoring
            print("camera health:", name, "failed:", e)
            continue
        was_held = health.held(name)
        flagged = health.observe(name, now, got)
        if health.held(name) != was_held:
            ev = {"type": "camera_hold", "camera": c.id, "name": name, "held": health.held(name)}
            print("event:", ev)
            sent.append(ev)
            if loop:
                asyncio.run_coroutine_threadsafe(broadcast(ev), loop)
        st = health.state.get(name) or {}
        if got is None:
            _health_log(name, now, "run", "run: no result (pictures can't be compared)" + f" off={st.get('off', 0)} far={st.get('far', 0)}")
        else:
            drop = " discarded" if got["match"] < camhealth.CHECK_MATCH else ""
            _health_log(name, now, "run", f"run: match={got['match']:.3f} frac={got['frac']:.4f} shift_mm={got['shift_mm']} "
                        f"rot={got['rotation_deg']} off={st.get('off', 0)}/{camhealth.MOVED_IN_A_ROW} far={st.get('far', 0)}{drop}")
        if flagged:
            ev = {"type": "camera_health", "camera": c.id, "name": name, **flagged}
            print("event:", ev)
            sent.append(ev)
            if loop:
                asyncio.run_coroutine_threadsafe(broadcast(ev), loop)
    return sent


def standby_loop():
    """Rest the cameras once nothing has wanted them for "standby" minutes."""
    global resting
    while True:
        time.sleep(10)
        minutes = config.get("standby") or 0
        if minutes and cams and not resting and time.time() - wanted > minutes * 60:
            resting = True
            print("cameras: resting")
            for c in list(cams.values()):
                c.sleep()


def wake_cameras():
    """The cameras are wanted: a game, the Cameras screen. Wakes them if resting."""
    global wanted, resting
    wanted = time.time()
    if resting:
        resting = False
        print("cameras: awake")
        for c in list(cams.values()):
            c.wake()
        with lock:
            tracker.reset()  # the board may have changed while they rested


recorders = {}


def stop_replay(ws):
    recorder = recorders.pop(ws, None)
    if recorder:
        recorder.close()


@app.post("/api/replay/{key}")
async def replay_video(key: str, request: Request, portrait: bool = False):
    recorder = next((r for ws, r in recorders.items() if ws in board_owner.sockets and r.find(key)), None)
    if not recorder:
        raise HTTPException(404, "visit unavailable")
    video = await visitvideo.export(recorder, key, await request.body(), portrait)
    return Response(video, media_type="video/mp4", headers={"Cache-Control": "no-store"})


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket):
    await ws.accept()
    # version: lets an app that was already open see that its files have changed (web/update.js)
    await ws.send_json({"type": "hello", "cameras": scoring_cameras(), "version": web_version(WEB),
                        "omni": ring.status()})
    clients.add(ws)
    try:
        if _board_wait:
            await ws.send_json({"type": "board_readiness", "state": _board_wait})
        while True:
            text = await ws.receive_text()  # keep-alive pings from the app, and board claims
            if text.startswith("{"):
                try:
                    m = json.loads(text)
                except ValueError:
                    continue
                if isinstance(m, dict) and m.get("type") == "claim":
                    for sock, msg in board_owner.claim(ws, m.get("token"), m.get("force") is True):
                        try:
                            await sock.send_json(msg)
                        except Exception:
                            pass
                elif isinstance(m, dict) and m.get("type") == "board_match" and ws in board_owner.sockets:
                    board_match(m.get("id"), m.get("finished"))
                elif isinstance(m, dict) and m.get("type") == "replay" and ws in board_owner.sockets:
                    if m.get("stop"):
                        stop_replay(ws)
                    else:
                        if ws not in recorders:
                            recorders[ws] = visitvideo.Recorder(
                                _replay_camera, focus=_replay_focus, last_dart=lambda: _last_dart
                            )
                        recorders[ws].command(m)
                        finish = m.get("finish")
                        if isinstance(finish, str) and len(finish) <= 64 and not recorders[ws].find(finish):
                            await ws.send_json({"type": "replay-missing", "key": finish})
                elif isinstance(m, dict) and m.get("type") == "release":
                    board_owner.release(m.get("token"))
                for old in recorders.keys() - board_owner.sockets:
                    stop_replay(old)
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(ws)
        stop_replay(ws)
        if board_owner.sockets == {ws}:
            board_match(None, False)
        board_owner.left(ws)


class LiveState(BaseModel):
    active: bool = True
    game: str = ""
    title: str = ""
    players: list[dict] = []
    current: int = 0
    turn: list[dict] = []
    visitTotal: int | str | None = None
    showTotal: bool = True
    winner: int | None = None
    banner: str = ""
    checkout: str = ""
    flash: dict | None = None
    updated: float = 0


@app.get("/play")
def play():
    """Links on home.html go to /play; on the local server that is the app at /."""
    return RedirectResponse("/", status_code=302)


@app.get("/api/live")
def get_live():
    return live_state or {"active": False}


@app.post("/api/live")
def set_live(body: LiveState):
    global live_state
    data = body.model_dump()
    live_state = data if data.get("active") else None
    if loop:
        asyncio.run_coroutine_threadsafe(broadcast_local({"type": "live", "state": live_state or {"active": False}}), loop)
    return {"ok": True}


@app.delete("/api/live")
def clear_live():
    global live_state
    live_state = None
    if loop:
        asyncio.run_coroutine_threadsafe(broadcast_local({"type": "live", "state": {"active": False}}), loop)
    return {"ok": True}


class TvState(BaseModel):
    active: bool = False
    match: dict | None = None
    flags: list[str] = []
    theme: str = "chalk"
    lang: str = "en"
    opts: dict = {}
    updated: float = 0


@app.get("/api/tv")
def get_tv():
    return tv_state or {"active": False}


@app.post("/api/tv")
def set_tv(body: TvState):
    global tv_state
    data = body.model_dump()
    tv_state = data if data.get("active") else None
    if loop:
        asyncio.run_coroutine_threadsafe(broadcast_local({"type": "tv", "state": tv_state or {"active": False}}), loop)
    return {"ok": True}


@app.delete("/api/tv")
def clear_tv():
    global tv_state
    tv_state = None
    if loop:
        asyncio.run_coroutine_threadsafe(broadcast_local({"type": "tv", "state": {"active": False}}), loop)
    return {"ok": True}


def _diagnostics(c, name: str) -> dict:
    sw = health.swap(name)
    swap = {**sw, "matched_label": camlist.label(sw["matched_name"])} if sw else None
    fps = camhealth.fps_health(getattr(c, "fps", None), config["fps"], kind=camlist.kind(name), ok=c.ok)
    diag = {"swap": swap, "fps": fps, "accuracy": health.accuracy(name)}
    if c.id in tracker.H and (angle := calib.view(tracker.H[c.id]).bearing()) is not None:
        diag["bearing"] = angle
    if (pct := health.low_agreement(name)) is not None:
        diag["low_agreement"] = pct
    return diag


@app.get("/api/status")
def status():
    return {
        "targets": [p["label"] for p in board.CALIBRATION_POINTS],
        "cameras": [{"id": c.id, "ok": c.ok, "points": config["calibration"].get(n),
                     "needs_lineup": _needs_lineup(c, n), "health": health.flag(n), "held": health.held(n),
                     "diagnostics": _diagnostics(c, n), **_about(n)}
                    for c in cams.values() for n in [camlist.name(c.device)]],
        # switched off, but there to be switched back on
        "off": [_about(n) for n in config["off"]
                if n in config["added"] or n in map(camlist.name, found)],
        "fixed": fixed(),
        "resting": resting,
        "features": sorted(features.home(config)),  # those that are on
        "settings": {"width": config["width"], "height": config["height"], "fps": config["fps"],
                     "standby": config.get("standby") or 0, "detector": _detector(),
                     "auto_calibrate_on_start": bool(config.get("auto_calibrate_on_start", True)),
                     "auto_calibrate_low_accuracy": bool(config.get("auto_calibrate_low_accuracy", True)),
                     "cast_app_id": str(config.get("cast_app_id") or "").strip().upper() or None},
        "controls": {camlist.name(c.device): _controls_for(camlist.name(c.device)) for c in cams.values()},
        "refused": {camlist.name(c.device): c.refused for c in cams.values()},  # settings a camera would not take
        "choices": {"sizes": SIZES, "rates": RATES, "standby": STANDBY,
                    "detectors": ["nn", "classic"] if detect_nn.available() else ["classic"],
                    "exposure": cameras.EXPOSURE_RANGE},
    }


def _needs_lineup(cam, name: str) -> bool:
    """Flagged, or going by a number (camlist.settle) with nothing to show that what is saved there is this camera's."""
    return name in (config.get("needs_lineup") or []) or cam.id in _strangers or (
        camlist.waiting(cam.device) and name in config["calibration"] and name not in (config.get("anchors") or {}))


def _controls_for(name: str) -> dict:
    saved = (config.get("camera_controls") or {}).get(name) or {}
    return {**cameras.CONTROL_DEFAULTS, **saved}


def _about(name: str) -> dict:
    return {"name": name, "label": camlist.label(name), "kind": camlist.kind(name)}


def _frame(cam_id: int):
    wake_cameras()
    cam = cams.get(cam_id)
    deadline = time.time() + 3  # one just woken takes a moment
    while cam is not None and cam.frame is None and time.time() < deadline:
        time.sleep(0.1)
    if cam is None or cam.frame is None:
        raise HTTPException(404, "camera not available")
    return cam.frame.copy()


def _jpeg(img) -> Response:
    return Response(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])[1].tobytes(),
                    media_type="image/jpeg", headers={"Cache-Control": "no-store"})


def change_cameras(change=None) -> dict:
    """Look for the cameras again, as a restart would, after making `change`
    to the saved list (if any). One at a time: a second is refused, unmade."""
    if not cameras_on:
        raise HTTPException(409, "The server was started with its cameras switched off (--no-cameras).")
    if not refreshing.acquire(blocking=False):
        raise HTTPException(409, "Already looking for cameras.")
    try:
        if change:
            change()
            save_config()
        start_cameras()
        deadline = time.time() + 3  # give each a moment to deliver its first picture
        while time.time() < deadline and not all(c.ok for c in cams.values()):
            time.sleep(0.1)
    finally:
        refreshing.release()
    return {**status(), "scoring": scoring_cameras()}


def _changeable():
    if cameras_on and fixed():
        raise HTTPException(409, "These cameras were chosen when the server was started (--camera), "
                                 "so they can't be changed here.")


@app.post("/api/cameras/refresh")
def refresh_cameras():
    """For a camera plugged in late, or back under another number."""
    if sys.platform == "win32" and not ring.ip:
        return change_cameras(lambda: config.update(usb_enabled=True))
    return change_cameras()


class Address(BaseModel):
    address: str


@app.post("/api/cameras")
def add_camera(body: Address):
    """Add a phone or other network camera by its stream address."""
    _changeable()
    try:
        address = camlist.clean_address(body.address)
    except ValueError as e:
        raise HTTPException(400, str(e))

    def add():
        if address in config["added"]:
            raise HTTPException(409, "That camera is already added.")
        config["added"].append(address)
    return change_cameras(add)


class CameraName(BaseModel):
    name: str


@app.post("/api/cameras/remove")
def remove_camera(body: CameraName):
    """Forget an added camera, and its calibration."""
    _changeable()

    def remove():
        if body.name not in config["added"]:
            raise HTTPException(404, "No such added camera.")
        config["added"].remove(body.name)
        if body.name in config["off"]:
            config["off"].remove(body.name)
        config["calibration"].pop(body.name, None)
        for kept in ("camera_controls", "camera_levels"):
            (config.get(kept) or {}).pop(body.name, None)
    return change_cameras(remove)


class CameraOn(BaseModel):
    name: str
    on: bool


@app.post("/api/cameras/enabled")
def enable_camera(body: CameraOn):
    """Switch a camera off (a laptop's own webcam, say) or back on. Its calibration is kept."""
    _changeable()

    def switch():
        off = config["off"]
        if body.on:
            if body.name in off:
                off.remove(body.name)
        elif body.name not in off:
            if body.name not in config["added"] and body.name not in map(camlist.name, found):
                raise HTTPException(404, "No such camera.")
            off.append(camlist.own(body.name))
    return change_cameras(switch)


class Place(BaseModel):
    place: int  # a camera's position as shown (its id)
    name: str | None = None  # the camera to show there; None: none, that one switched off


@app.post("/api/cameras/place")
def place_camera(body: Place):
    """Choose the camera in one place: one shown elsewhere swaps with it, one
    switched off takes its place (and it is switched off), None switches it off."""
    _changeable()

    def place():
        names = [camlist.name(c.device) for c in cams.values()]
        if not 0 <= body.place < len(names):
            raise HTTPException(404, "No camera there.")
        here, off = names[body.place], config["off"]
        if body.name is None:
            off.append(camlist.own(here))
        elif body.name in names:
            there = names.index(body.name)
            names[body.place], names[there] = names[there], names[body.place]
        elif body.name in off:
            off.remove(body.name)
            off.append(camlist.own(here))
            names[body.place] = body.name
        else:
            raise HTTPException(404, "No such camera.")
        config["order"] = names + [n for n in config["order"] if n not in names]
    return change_cameras(place)


class CameraSettings(BaseModel):
    width: int
    height: int
    fps: int
    standby: int
    detector: str | None = None


@app.post("/api/cameras/settings")
def camera_settings(body: CameraSettings):
    """Picture size, frames a second, standby and dart detector. A new size or
    rate restarts the cameras; each USB camera's calibration is scaled to the
    new size."""
    if (body.width, body.height) not in SIZES or body.fps not in RATES or body.standby not in STANDBY:
        raise HTTPException(400, "Not one of the choices.")
    if body.detector is not None:
        if body.detector not in DETECTORS or (body.detector == "nn" and not detect_nn.available()):
            raise HTTPException(400, "Not one of the choices.")
        config["detector"] = body.detector
        with lock:
            tracker.use_nn = _detector() == "nn"
    config["standby"] = body.standby
    if (body.width, body.height, body.fps) == (config["width"], config["height"], config["fps"]):
        save_config()
        wake_cameras()
        return {**status(), "scoring": scoring_cameras()}
    _changeable()

    def change():
        old = (config["width"], config["height"])
        for name, saved in config["calibration"].items():
            if camlist.kind(name) == "usb":
                config["calibration"][name] = calib.rescale(saved, old, (body.width, body.height))
        config["width"], config["height"], config["fps"] = body.width, body.height, body.fps
    return change_cameras(change)


class AutoCalibrateOnStart(BaseModel):
    on: bool


@app.post("/api/cameras/auto-calibrate-on-start")
def set_auto_calibrate_on_start(body: AutoCalibrateOnStart):
    """Whether the cameras find the board again each time the server starts."""
    config["auto_calibrate_on_start"] = body.on
    save_config()
    return {"ok": True, "auto_calibrate_on_start": body.on}


@app.post("/api/cameras/auto-calibrate-low-accuracy")
def set_auto_calibrate_low_accuracy(body: AutoCalibrateOnStart):
    """Whether persistent disagreement can schedule camera maintenance."""
    config["auto_calibrate_low_accuracy"] = body.on
    save_config()
    return {"ok": True, "auto_calibrate_low_accuracy": body.on}


class CameraControls(BaseModel):
    auto_exposure: bool | None = None
    exposure: float | None = None
    auto_focus: bool | None = None
    focus: float | None = None
    auto_wb: bool | None = None
    wb_temp: float | None = None
    brightness: float | None = None
    contrast: float | None = None
    gain: float | None = None
    zoom: float | None = None
    pan_x: float | None = None
    pan_y: float | None = None
    reset: bool = False


def _follow_crop(cam, name: str, before: dict, after: dict) -> dict | None:
    """A camera's zoom or crop has changed, so the board is somewhere else in
    its picture and the saved calibration is wrong. One tapped in (four points)
    is moved with the picture, which is exact. One found from the picture
    (autocalib.py) also knows the lens, which a crop off to one side changes:
    it is dropped, so no dart is scored against it, and where its 20 now is
    is returned for the app to find the board again from: {"twenty": [x, y]}."""
    was, now = cameras.crop_window(before), cameras.crop_window(after)
    saved = config["calibration"].get(name)
    if was == now or not saved:
        return None
    if cam.frame is not None:
        size = [cam.frame.shape[1], cam.frame.shape[0]]
    elif isinstance(saved, dict) and saved.get("size"):
        size = list(saved["size"])
    else:
        size = [config["width"], config["height"]]
    if isinstance(saved, dict):
        twenty = calib.view(fit_to(saved, size)).to_picture([board.polar(0, 130)])[0].tolist()
        del config["calibration"][name]
        return {"twenty": [round(v, 1) for v in cameras.recrop(twenty, size, was, now)]}
    config["calibration"][name] = [cameras.recrop(p, size, was, now) for p in saved]
    return None


@app.post("/api/cameras/{cam_id}/controls")
def set_camera_controls(cam_id: int, body: CameraControls):
    """One camera's picture settings (exposure, focus, white balance, levels,
    zoom and crop): kept in config.json and used from the next picture on.
    Says which the camera would not take, and whether the board has to be
    found again (see _follow_crop)."""
    name, cam = key(cam_id), cams[cam_id]
    wake_cameras()
    before = _controls_for(name)
    if body.reset:
        after = dict(cameras.CONTROL_DEFAULTS)
    else:
        patch = body.model_dump(exclude_unset=True, exclude={"reset"})
        if patch.get("zoom") is not None:
            patch["zoom"] = round(min(3.0, max(1.0, float(patch["zoom"]))), 2)
        for k in ("pan_x", "pan_y"):
            if patch.get(k) is not None:
                patch[k] = round(min(1.0, max(0.0, float(patch[k]))), 2)
        after = {**before, **patch}
    kept = {k: v for k, v in after.items() if v != cameras.CONTROL_DEFAULTS.get(k)}
    store, levels = config.setdefault("camera_controls", {}), config.setdefault("camera_levels", {})
    if kept:
        store[name] = kept
    else:
        store.pop(name, None)
    # The levels the camera started with are kept for as long as one of them is
    # set: a camera can hold on to what it was last given, so after a restart
    # they could no longer be read from it.
    if any(k in kept for k in cameras.LEVELS):
        if name not in levels and cam.levels:
            levels[name] = cam.levels
    else:
        levels.pop(name, None)
    refind = _follow_crop(cam, name, before, after)
    save_config()
    cam.set_controls(after)
    shown = cam.wait_applied()
    rebuild_tracker()  # the picture has changed under the tracker, and perhaps the calibration
    return {"ok": True, "controls": after, "refused": cam.refused if shown else [], "refind": refind}


@app.post("/api/cameras/wake")
def wake():
    """The app is in a game or on the Cameras screen: keep the cameras awake."""
    wake_cameras()
    return {"ok": True, "resting": resting}


def _target_mm(seg: int, mult: int) -> tuple[float, float]:
    """Board coordinates (mm) for the middle of a target bed."""
    if seg == 25 or seg not in board.SEGMENTS:
        return (0.0, 0.0)
    idx = board.SEGMENTS.index(seg)
    r = 103.0 if mult == 3 else 166.0 if mult == 2 else 134.5
    return board.polar(idx * 18.0, r)


def _focus_map(img, view, bx, by, radius, square=False):
    """Map a board patch to a camera, with 20 up and 6 to the right."""
    h, w = img.shape[:2]
    # Project a coarse grid through both perspective and lens calibration.
    # Use a square patch for video and a 4:3 patch for the stills.
    xs = bx + (np.linspace(-1, 1, 28) if square else np.linspace(-4 / 3, 4 / 3, 37)) * radius
    ys = by + np.linspace(1, -1, 28) * radius
    grid = np.stack(np.meshgrid(xs, ys), axis=-1)
    px = view.to_picture(grid.reshape(-1, 2)).reshape(grid.shape)
    cx, cy = view.to_picture([[bx, by]])[0]
    if not (0 <= cx < w and 0 <= cy < h and np.isfinite(px).all()):
        return None
    # Align the grid nodes with the output edges (resize maps pixel centres).
    size = (747, 747) if square else (370, 280)
    edge = 13 if square else 5
    height, width = (720, 720) if square else (270, 360)
    return cv2.resize(px.astype(np.float32), size)[edge:edge+height, edge:edge+width]


def _focus_crop(img, view, bx, by, radius):
    coords = _focus_map(img, view, bx, by, radius)
    return None if coords is None else cv2.remap(img, coords, None, cv2.INTER_LINEAR)


@app.get("/api/cameras/focus.jpg")
def focus_snapshot(seg: int = 20, mult: int = 3, radius: float = 55.0,
                   x: float | None = None, y: float | None = None, cam_id: int | None = None):
    """Live zoomed crop from the best calibrated camera focused on a target bed
    or exact board coordinates (x, y in mm)."""
    wake_cameras()
    if x is not None and y is not None and math.isfinite(x) and math.isfinite(y):
        bx = max(-230.0, min(230.0, float(x)))
        by = max(-230.0, min(230.0, float(y)))
    else:
        bx, by = _target_mm(seg, mult)
    rad = max(25.0, min(140.0, float(radius)))
    candidates = [cams[cam_id]] if cam_id is not None and cam_id in cams else list(cams.values())
    best = _best_camera(candidates, bx, by, rad)
    if best is None:
        raise HTTPException(404, "no calibrated camera sees that bed")
    _, frame, view = best
    crop = _focus_crop(frame, view, bx, by, rad)
    if crop is None:
        raise HTTPException(404, "invalid camera mapping")
    return _jpeg(crop)


def _best_camera(candidates, bx, by, rad, aspect=4/3):
    best = None
    best_score = None
    for c in candidates:
        if not c.ok:
            continue
        saved = config["calibration"].get(camlist.name(c.device))
        if not saved:
            continue
        frame = c.frame
        if frame is None:
            continue
        view = calib.view(fit_to(saved, [frame.shape[1], frame.shape[0]]))
        cx, cy = view.to_picture([[bx, by]])[0]
        if not (0 <= cx < frame.shape[1] and 0 <= cy < frame.shape[0]):
            continue
        px = view.to_picture([[bx - 20.0, by], [bx + 20.0, by], [bx, by - 20.0], [bx, by + 20.0]])
        # Prefer a fully visible patch, then the most detail. A bounding
        # box would favour a diagonal camera even for a grazing view.
        corners = view.to_picture([[bx + dx * rad * aspect, by + dy * rad]
                                   for dx in (-1, 1) for dy in (-1, 1)])
        visible = np.all((corners >= 0) & (corners < frame.shape[1::-1]))
        area = abs(np.linalg.det([px[1] - px[0], px[3] - px[2]]))
        score = (bool(visible), area)
        if best_score is None or score > best_score:
            best_score = score
            best = (c, frame, view)
    return best


def _replay_focus(seg, mult, xy=None):
    # Pick the best camera and lens-corrected crop map for where the dart actually landed.
    if xy is not None and math.isfinite(xy[0]) and math.isfinite(xy[1]):
        bx = max(-220.0, min(220.0, float(xy[0])))
        by = max(-220.0, min(220.0, float(xy[1])))
    elif seg > 0:
        bx, by = _target_mm(seg, mult)
    else:
        return None
    radius = 65 if mult == 2 else 100
    best = _best_camera(list(cams.values()), bx, by, radius, aspect=1)
    if not best:
        return None
    camera, frame, view = best
    coords = _focus_map(frame, view, bx, by, radius, square=True)
    if coords is None:
        return None
    return camera.id, coords


def _replay_camera(seg, mult):
    # Capture full JPEG frames from active calibrated cameras so each dart can
    # be cropped around its actual landing spot once it hits.
    cache: dict[int, tuple[int, bytes]] = {}

    def grab():
        out = {}
        for cid, camera in list(cams.items()):
            if not camera.ok:
                continue
            if not config["calibration"].get(camlist.name(camera.device)):
                continue
            current = camera.frame
            if current is None:
                continue
            fid = id(current)
            cached = cache.get(cid)
            if cached and cached[0] == fid:
                out[cid] = cached[1]
                continue
            ok, jpeg = cv2.imencode(".jpg", current, [cv2.IMWRITE_JPEG_QUALITY, 75])
            if ok:
                data = jpeg.tobytes()
                cache[cid] = (fid, data)
                out[cid] = data
        return out or None

    return grab


@app.get("/api/cameras/{cam_id}/snapshot.jpg")
def snapshot(cam_id: int, overlay: bool = False):
    img = _frame(cam_id)
    pts = config["calibration"].get(key(cam_id))
    if overlay and pts:
        calib.draw_board(img, pts)
    return _jpeg(img)


def _same_camera(name: str, img) -> bool:
    """Whether the picture is of the board as in the one saved with the line-up under `name` (a small knock is allowed)."""
    anchor, saved = camhealth.unpack((config.get("anchors") or {}).get(name)), config["calibration"].get(name)
    if anchor is None or not saved or img is None:
        return False
    try:
        got = camhealth.measure(anchor, img, calib.view(fit_to(saved, [img.shape[1], img.shape[0]])))
    except Exception as e:  # pictures that can't be compared show nothing
        print("cameras:", name, "could not be compared with its saved picture:", e)
        return False
    return got is not None and got["match"] >= camhealth.SWAP_MATCH_MIN and got["frac"] <= camhealth.FAR_FRAC


def _take_own_name(cam_id: int, sure: bool):
    """A line-up is about to be saved: a camera still going by its number (camlist.settle) gets its own name first."""
    if camlist.waiting(cams[cam_id].device):
        _reset_health(key(cam_id))  # darts held under the old name are let go
        camlist.take_own_name(config, cams[cam_id].device, sure)
    _strangers.discard(cam_id)


def _save_anchor(name: str, img):
    """A line-up was saved for this camera: its picture goes with it (what a knock is measured
    against, camhealth.py) and it no longer looks moved."""
    config.setdefault("anchors", {})[name] = camhealth.pack(img)
    _reset_health(name)


def _reset_health(name: str):
    """health.set_anchor, and the release of the darts held for this camera (the caller may be a request
    thread or the vision thread: _lineup_emit is safe in both)."""
    was_held = health.held(name)
    health.set_anchor(name)
    if was_held:
        cam_id = next((c.id for c in cams.values() if camlist.name(c.device) == name), None)
        _lineup_emit({"type": "camera_hold", "camera": cam_id, "name": name, "held": False})


def _lined_up(name: str):
    """The player has lined this camera up: its calibration is verified again."""
    if name in (config.get("needs_lineup") or []):
        config["needs_lineup"].remove(name)


class Calibration(BaseModel):
    points: list[list[float]]  # four [x, y] pixel positions, in target order


@app.post("/api/cameras/{cam_id}/calibration")
def calibrate(cam_id: int, body: Calibration):
    if len(body.points) != 4:
        raise HTTPException(400, "need exactly 4 points")
    name = key(cam_id)
    _take_own_name(cam_id, camlist.waiting(cams[cam_id].device) and _same_camera(name, cams[cam_id].frame))
    config["calibration"][key(cam_id)] = body.points
    _lined_up(key(cam_id))
    try:
        _save_anchor(key(cam_id), _frame(cam_id))
    except HTTPException:  # no picture just now: it is taken at the next still, empty board
        config.get("anchors", {}).pop(key(cam_id), None)
        _reset_health(key(cam_id))
    save_config()
    rebuild_tracker()
    return {"ok": True}


class AutoCalibration(BaseModel):
    twenty: list[float] | None = None  # a pixel anywhere inside the 20 segment
    number: int = 20  # ...or inside this one, for a camera that can't see the 20
    idle: bool = False  # only if no darts are in the board: the app asking by itself as it opens


@app.post("/api/cameras/{cam_id}/autocalibration")
def autocalibrate(cam_id: int, body: AutoCalibration):
    return _calibrate(cam_id, body)


def _calibrate(cam_id, body, frames=None):
    """Calibrate from the picture itself (see autocalib.py). The colours can't
    say which way up the board is, so the app sends one rough tap on the 20;
    without one, the existing calibration says where the 20 is."""
    # During a takeout use exactly the frame the tracker judged clear.
    img = frames[cam_id].copy() if frames is not None else _frame(cam_id)
    if body.idle and tracker.darts:
        raise HTTPException(409, "There are darts in the board.")
    twenty = body.twenty
    if twenty is None:
        old = config["calibration"].get(key(cam_id))
        if not old:
            raise HTTPException(400, "Tap the 20 segment first.")
        # where the old line-up's 20 is on this picture, at this picture's size
        old = fit_to(old, [img.shape[1], img.shape[0]])
        twenty = calib.view(old).to_picture([board.polar(0, 130)])[0].tolist()
    if body.number not in board.SEGMENTS:
        raise HTTPException(400, "Not a number on the board.")
    same = camlist.waiting(cams[cam_id].device) and _same_camera(key(cam_id), img)
    if body.twenty is None and camlist.waiting(cams[cam_id].device) and not same:
        # The old line-up may be another camera's, and its 20 another number here.
        _strangers.add(cam_id)
        raise HTTPException(422, "This may not be the camera that was lined up here. Line it up again.")
    try:
        board_found = autocalib.detect(img, twenty, body.number if body.twenty is not None else 20)
    except autocalib.Failed as e:
        raise HTTPException(422, str(e))
    if frames is not None:
        latest = {i: c.frame for i, c in cams.items() if i in frames and c.ok and c.frame is not None}
        if (latest.keys() != frames.keys() or any(latest[i].shape != f.shape for i, f in frames.items())
                or not tracker.unchanged(frames, latest)):
            raise HTTPException(409, "Board changed during calibration.")
    _take_own_name(cam_id, same)
    config["calibration"][key(cam_id)] = board_found.saved()
    _save_anchor(key(cam_id), img)
    if body.twenty is not None:  # a tap by the player; the old line-up's own 20 proves nothing
        _lined_up(key(cam_id))
    save_config()
    if frames is None:
        rebuild_tracker()
    else:
        # Geometry changed, not the empty board. A dart landing during the
        # save must still be compared with the pre-calibration reference.
        with lock:
            tracker.H[cam_id] = calib.view(config["calibration"][key(cam_id)])
            tracker.regions.clear()
    return {"ok": True, "joins": board_found.joins, "rms_px": round(board_found.rms_px, 2),
            "lens": round(board_found.lens, 2)}


def start_calibration():
    """As the server starts: each lined-up camera (not one still needing its line-up) finds the
    board again, as autocalibrate does with idle set, so only with no darts in the board. A camera
    that can't keeps the calibration it had. Each result is one line of the log."""
    if not config.get("auto_calibrate_on_start", True):
        return
    deadline = time.time() + 15  # cameras just opened have no picture for a moment
    while time.time() < deadline and any(c.frame is None for c in list(cams.values())):
        time.sleep(0.25)
    for cam_id in list(cams):
        name = key(cam_id)
        if name in (config.get("needs_lineup") or []) or not config["calibration"].get(name):
            continue
        try:
            autocalibrate(cam_id, AutoCalibration(idle=True))
            result = "ok"
        except HTTPException as e:
            result = "skipped (darts in board)" if e.status_code == 409 else f"failed: {e.detail}"
        except Exception as e:
            result = f"failed: {e}"
        print(f"camera calibration: {camlist.label(name)} {result}", flush=True)


@app.post("/api/reset")
def reset():
    """Tell the tracker the board is empty right now."""
    wake_cameras()
    with lock:
        tracker.reset()
    return {"ok": True}


class ReportIn(BaseModel):
    app: Any = None  # what the app was showing: the game, the visit so far, the last darts


class ReportNote(BaseModel):
    expected: str = ""  # what the dart really was, e.g. "T20"
    note: str = ""


@app.post("/api/reports")
def make_report(body: ReportIn):
    """Save what the cameras saw over the last few darts (see report.py)."""
    with lock:  # the pictures are only pointed at here; the writing happens after
        frames = {c.id: c.frame for c in cams.values() if c.frame is not None and c.id in tracker.H}
        snap = report.snapshot(tracker, frames)
    if not snap["H"]:
        raise HTTPException(409, "No calibrated cameras to report on.")
    r = report.save(snap, calibration_by_id(), body.app)
    print("report:", r["id"])
    send_report(r["id"])
    return r


def send_report(report_id: str, noted: bool = False):
    """Paired with an online account, or sharing without one (share.py): mark
    the report to go up to the site (reportsync.py). Neither: reports stay on
    this machine, unmarked."""
    if not config.get("link") and not sharing():
        return
    folder = report.DIR / report_id
    reportsync.noted(folder) if noted else reportsync.mark(folder, "wait")


@app.patch("/api/reports/{report_id}")
def note_report(report_id: str, body: ReportNote):
    if not report.annotate_report(report_id, body.expected, body.note):
        raise HTTPException(404, "no such report")
    send_report(report_id, noted=True)
    return {"ok": True}


@app.get("/api/reports/{report_id}/{name}")
def report_file(report_id: str, name: str):
    p = report.path(report_id, name)
    if p is None:
        raise HTTPException(404, "no such file")
    return FileResponse(p, headers={"Cache-Control": "no-store"})


class SimDart(BaseModel):
    x: float
    y: float


@app.post("/api/simulate")
async def simulate(d: SimDart):
    """Development aid: pretend the cameras saw a dart at (x, y) mm.
    curl -X POST localhost:8000/api/simulate -H 'Content-Type: application/json' -d '{"x":0,"y":103}'"""
    ev = {"type": "dart", "x": d.x, "y": d.y, "confidence": 1.0, "cameras": 0, **board.score(d.x, d.y)}
    await broadcast(ev)
    return ev


@app.post("/api/simulate/takeout")
async def simulate_takeout():
    await broadcast({"type": "takeout"})
    return {"ok": True}


# ---------- the hosted site (see link.py) ----------
# Only for someone who wants these cameras to score in the hosted app. Nothing
# below contacts the site until they ask to be paired.
the_link: link.Link | None = None
the_sync: accountsync.Sync | None = None  # keeps games in step with the account, once its player here is named
uploader: reportsync.Uploader | None = None  # sends problem reports up while paired, or sharing
sharer: share.Sharer | None = None  # sends games up while sharing without an account
pairing: dict | None = None   # {"code", "url"} while a code is waiting to be typed on the site
pair_at_start = False         # --pair
pair_choice: "PairIn | None" = None  # who is the account here, asked for with the latest pairing
host_override: str | None = None  # --host
own_address = "http://127.0.0.1:8000"  # where this server answers itself


def site() -> str | None:
    """The hosted site's address, if one is set."""
    return host_override or config.get("host") or link.DEFAULT_HOST


def _answer(method: str, path: str, content_type: str | None, body: bytes):
    """Answer one of the site's questions by asking this server."""
    req = urllib.request.Request(own_address + path, data=body or None, method=method,
                                 headers={"Content-Type": content_type} if content_type else {})
    ctx = ssl._create_unverified_context() if own_address.startswith("https") else None  # our own certificate
    try:
        with urllib.request.urlopen(req, timeout=40, context=ctx) as r:
            return r.status, r.headers.get("Content-Type"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type"), e.read()


def _hello() -> dict:
    return {"cameras": len(cams), "calibrated": scoring_cameras(), "platform": sys.platform,
            "version": web_version(WEB), "replay": True, "board_readiness": _board_wait or "ready"}


def _drop_link() -> str | None:
    """Stop using the account, keeping every game here. Returns the token that was in use."""
    token = (config.get("link") or {}).get("token")
    stop_link()
    config["link"] = None
    save_config()
    start_uploader()
    return token


def _forgotten(token: str):
    """The site no longer knows this helper (the person disconnected it there)."""
    if (config.get("link") or {}).get("token") != token:
        return  # already dropped, or paired again since
    _drop_link()
    if site():
        threading.Thread(target=accountsync.disconnect, args=(site(), token), daemon=True).start()
    print("link: disconnected from the online account")


def stop_uploader():
    global uploader
    if uploader:
        uploader.stop()
        uploader = None


def start_uploader():
    """Problem reports go to the account these cameras are paired with; with
    none, to the site as this install's, if its owner agreed to share."""
    global uploader
    stop_uploader()
    token = (config.get("link") or {}).get("token") or (sharing() and config["share"].get("token"))
    if token:
        uploader = reportsync.Uploader(report.DIR, site(), token)
        uploader.start()


def start_link():
    global the_link
    token = config["link"]["token"]
    the_link = link.Link(site(), token, _answer, _hello, lambda: _forgotten(token), nudge_sync,
                         replay_camera=_replay_camera, replay_focus=_replay_focus,
                         replay_last_dart=lambda: _last_dart, board_match=board_match)
    asyncio.run_coroutine_threadsafe(the_link.run(), loop)
    start_uploader()
    start_sync()


def _save_cursors(token: str, cursors: dict):
    if (config.get("link") or {}).get("token") == token:
        config["link"] = {**config["link"], **cursors}
        save_config()


def start_sync():
    """Only for a pairing that names a player here and whose people were confirmed ("everyone"); otherwise
    nothing is synced."""
    global the_sync
    stop_sync()
    paired = config.get("link") or {}
    if paired.get("holder") is None or not paired.get("everyone") or not site():
        return
    token = paired["token"]
    the_sync = accountsync.Sync(site(), token, paired["holder"],
                                {"push": paired.get("push", 0), "pull": paired.get("pull", 0)},
                                lambda cursors: _save_cursors(token, cursors), lambda: _forgotten(token),
                                name_first=paired.get("name_first", False), applied=_synced_here)
    asyncio.run_coroutine_threadsafe(the_sync.run(), loop)


def stop_sync():
    global the_sync
    if the_sync:
        the_sync.stop()
        the_sync = None


def _synced_here():
    """A round took records in from the site: tell this server's open apps to read them."""
    asyncio.run_coroutine_threadsafe(broadcast_local({"type": "synced"}), loop)


def nudge_sync():
    """A match was saved here."""
    if the_sync:
        the_sync.nudge()


def _linked(token: str, holder: int | None, upload_past: bool) -> dict:
    """config["link"] for a pairing. Without upload_past, what is here already stays here."""
    if holder is None:
        return {"token": token}
    return {"token": token, "holder": holder, "upload_past": upload_past, "name_first": True,
            "push": 0 if upload_past else syncdata.clock(), "pull": 0}


def _check_holder(holder: int):
    if holder not in [p["id"] for p in db.list_players()]:
        raise HTTPException(400, "No such player.")


async def _pair(announce=False):
    global pairing

    def show(code, url):
        global pairing
        pairing = {"code": code, "url": url}
        if announce:
            print(f"Pairing code: {code} — open {url}", flush=True)
    try:
        token = await link.pair(site(), show)
    except OSError as e:
        pairing = {"error": f"Couldn't reach the online site at {site()}. Check this computer's internet connection, then try again."}
        print("link:", e, flush=True)
        return
    pairing = None
    if token:
        stop_link()
        choice = pair_choice
        config["link"] = _linked(token, choice and choice.holder, bool(choice and choice.upload_past))
        save_config()
        start_link()
        print("link: paired with an online account", flush=True)


def stop_link():
    global the_link
    stop_uploader()
    stop_sync()
    if the_link:
        the_link.stop()
        the_link = None


@app.get("/api/link")
def link_status():
    waiting = pairing if pairing and "code" in pairing else None
    paired = config.get("link") or {}
    holder = paired.get("holder")
    name = next((p["name"] for p in db.list_players() if p["id"] == holder), None) if holder is not None else None
    return {"host": site(), "paired": bool(paired), "connected": bool(the_link and the_link.connected),
            "code": waiting and waiting["code"], "url": waiting and waiting["url"],
            "holder": holder, "holder_name": name,
            "chosen": "holder" in paired,  # a choice was saved, "cameras only" (holder null) included
            "needs_confirm": holder is not None and not paired.get("everyone"),
            "everyone": bool(paired.get("everyone")),  # every player here is synced (the linking sheet was confirmed)
            "last_sync": paired.get("last_sync")}


class PairIn(BaseModel):
    holder: int | None = None  # the player here who is the account; none: games are not synced
    upload_past: bool = False  # send the games already here too


class HolderIn(BaseModel):
    holder: int | None  # null: cameras only, no games are synced
    upload_past: bool = False


@app.post("/api/link/pair")
def start_pairing(body: PairIn | None = None):
    """Ask the site for a code to type there. This is the first moment this server contacts the site."""
    global pairing, pair_choice
    if body and body.holder is not None:
        _check_holder(body.holder)
    pair_choice = body
    if not site():
        raise HTTPException(409, 'No address is set for the online site. Start the server with --host, '
                                 'or set "host" in config.json.')
    if not (pairing and "code" in pairing):
        pairing = None
        asyncio.run_coroutine_threadsafe(_pair(), loop)
        deadline = time.time() + 12
        while pairing is None and time.time() < deadline:
            time.sleep(0.1)  # until the site has given a code, or could not be reached
        if pairing is None or "error" in pairing:
            message, pairing = (pairing or {}).get("error", "The online site didn't answer. Check this computer's internet connection, then try again."), None
            raise HTTPException(502, message)
    return link_status()


@app.post("/api/link/holder")
def set_holder(body: HolderIn):
    """For a server already paired: say which player here is the account, and start syncing,
    or (holder null) that nobody is: the pairing stays for the cameras alone."""
    if not config.get("link"):
        raise HTTPException(409, "These cameras are not paired with an account.")
    if body.holder is not None:
        _check_holder(body.holder)
    stop_sync()  # first: nothing of the old round's is saved over the new choice
    token = config["link"]["token"]
    config["link"] = ({"token": token, "holder": None} if body.holder is None
                      else _linked(token, body.holder, body.upload_past))
    save_config()
    start_sync()
    return link_status()


class PairsIn(BaseModel):
    holder: int
    pairs: list[list[str]] = []  # [[uid here, uid there], ...]: people confirmed to be the same


@app.get("/api/link/players")
def link_players():
    """The linking screen's two lists: {"home": [{uid, id, name, bot, archived}] (the players here), "account":
    the online account's people (the site's list, passed on; its own player says "own": true)}."""
    paired = config.get("link") or {}
    if not paired.get("token") or not site():
        raise HTTPException(409, "These cameras are not paired with an account.")
    try:
        status, answer = share.call(site() + "/api/helper/players", paired["token"], "GET", timeout=10)
    except OSError:
        raise HTTPException(502, "The online site didn't answer. Check this computer's internet connection, then try again.")
    if status != 200 or not isinstance(answer, list):
        print(f"link: the site answered {status} for its players", flush=True)
        raise HTTPException(502, "The online site couldn't do that just now. Try again in a minute.")
    holder = paired.get("holder")
    with db.connect() as c:
        here = {r["uid"]: r["id"] for r in c.execute("SELECT id, uid FROM players")}
    home = [{"uid": p["id"], "id": here[p["id"]], "name": p["name"], "bot": p["bot"], "archived": p["archived"]}
            for p in syncdata.people(holder if holder is not None else -1)]
    return {"home": home, "account": answer}


@app.post("/api/link/players")
def confirm_players(body: PairsIn):
    """The linking screen's last step: which player here is the account, and which people here and
    there are the same. Joins them, marks the pairing as for everyone and starts the sync, past games included."""
    paired = config.get("link") or {}
    if not paired.get("token"):
        raise HTTPException(409, "These cameras are not paired with an account.")
    _check_holder(body.holder)
    token = paired["token"]
    stop_sync()
    try:
        syncdata.join([tuple(p) for p in body.pairs if len(p) == 2], hashlib.sha256(token.encode()).hexdigest()[:16])
    except (db.Invalid, db.NotFound, ValueError, KeyError) as e:
        print("link: players not matched:", e, flush=True)
        raise HTTPException(400, "Those players couldn't be matched. Close this, open it again and check each row.")
    config["link"] = {**_linked(token, body.holder, True), "everyone": True, "push": 0, "pull": 0}
    save_config()
    start_sync()
    return link_status()


@app.delete("/api/link")
def unlink():
    """Stop using these cameras with the online account."""
    token = _drop_link()
    if token and site():
        accountsync.disconnect(site(), token)
    return {"ok": True}


# ---------- sharing without an account (see share.py) ----------
# Only for someone who said yes when the app asked. Nothing below contacts the
# site until then.
class ShareIn(BaseModel):
    on: bool


class EventsIn(BaseModel):
    events: list


class FeedbackIn(BaseModel):
    text: str
    app: dict | None = None


def sharing() -> bool:
    return bool((config.get("share") or {}).get("on") and site())


def _share_token(token: str | None):
    """The site gave this install its token, or (None) no longer knows it."""
    config["share"] = {**(config.get("share") or {}), "token": token}
    save_config()
    start_uploader()


def start_share():
    global sharer
    if sharer:
        sharer.stop()
        sharer = None
    if sharing():
        sharer = share.Sharer(site(), config["share"].get("token"), SHARED_PATH, _hello, _share_token,
                              allow=lambda: not config.get("link"))
        sharer.start()
    start_uploader()


def _to_site(path: str, body: dict) -> dict:
    """Pass something from the app on to the site as this install's."""
    token = sharing() and config["share"].get("token")
    if not token:
        raise HTTPException(409, "Sharing is switched off.")
    try:
        status, answer = share.call(site() + path, token, "POST", body)
    except OSError:
        raise HTTPException(502, "Not sent: the Darts S.A.M site couldn't be reached. Try again.")
    if status != 200:
        detail = answer.get("detail")
        raise HTTPException(status if status in (400, 429) else 502,
                            detail if isinstance(detail, str) else "Not sent: the Darts S.A.M site refused it.")
    return answer


@app.get("/api/share")
def share_status():
    """asked: has anyone here said yes or no yet? The app asks until someone has."""
    return {"asked": config.get("share") is not None, "on": sharing(), "paired": bool(config.get("link")), "site": site()}


@app.put("/api/share")
def set_share(body: ShareIn):
    """Yes or no to sending what this server records. A yes is the first moment it contacts the site."""
    config["share"] = {**(config.get("share") or {}), "on": body.on}
    save_config()
    start_share()
    return share_status()


@app.delete("/api/share")
def delete_shared():
    """Stop sharing, and have the site delete everything this server has sent."""
    global sharer
    if sharer:
        sharer.stop()  # nothing more goes while the site is asked
        sharer = None
    token = (config.get("share") or {}).get("token")
    if token:
        try:
            status, _ = share.call(site() + "/api/install", token, "DELETE")
        except OSError:
            status = None
        if status not in (200, 401):  # 401: it was gone already
            start_share()
            raise HTTPException(502, "Nothing was deleted: the Darts S.A.M site couldn't be reached. Try again.")
    config["share"] = {"on": False}
    save_config()
    share.forget(SHARED_PATH)
    start_share()
    return share_status()


@app.post("/api/share/events")
def share_events(body: EventsIn):
    return _to_site("/api/install/events", body.model_dump())


@app.post("/api/share/feedback")
def share_feedback(body: FeedbackIn):
    return _to_site("/api/install/feedback", body.model_dump())


# ---------- saved data: players, settings, matches, stats (see data_api.py) ----------
app.include_router(data_api.make_router(lambda request: None, reports=report.count, saved=nudge_sync))


# ---------- a newer version of the desktop app (see release.py) ----------
updater = release.Updater(lambda: site(), auto=True)


@app.get("/api/update")
def update_status():
    """This app's version, and a newer one if the site has it (asked once, at start)."""
    return updater.state()


@app.post("/api/update")
def start_update():
    """Download the newer version, then start installing it."""
    if not updater.start_download():
        raise HTTPException(409, "There is no new version to download.")
    return updater.state()


@app.post("/api/update/restart")
def restart_for_update():
    """Close and start again as the new version, already put in place (the page asks
    for this between games, if the player said so)."""
    if not updater.restart():
        raise HTTPException(409, "There is no new version waiting to start.")
    return {"ok": True}


@app.get("/version.json")
def version():
    """The stamp for the app's files as they are now. The app fetches it along with its
    files, so a saved copy of the app carries the stamp of the files it was saved with.
    release, build, commit: which code is running (server/build.py)."""
    b = build.info()
    return Response(json.dumps({"version": web_version(WEB), "release": b["version"], "build": b["build"],
                                "commit": b["commit"]}), media_type="application/json",
                    headers={"Cache-Control": "no-cache"})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-cameras", action="store_true")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--bind", default="0.0.0.0",
                    help="network address to listen on (default: 0.0.0.0, all interfaces)")
    ap.add_argument("--allow-host", action="append", default=[], metavar="HOST",
                    help="extra hostname allowed to reach this server (e.g. a domain or reverse proxy). Repeat for more.")
    ap.add_argument("--db", help="database file (default: data/dartssam.db)")
    ap.add_argument("--camera", action="append", metavar="SOURCE",
                    help="for development: use only this camera, not those found or added in the app: a stream address such as "
                         "http://192.168.1.50:8080/video, or a camera number. Repeat for more cameras.")
    ap.add_argument("--cert", help="https certificate file. The app only installs itself for offline "
                                   "use when it is served over https (see docs/setup.md).")
    ap.add_argument("--key", help="the certificate's private key file")
    ap.add_argument("--host", metavar="URL", help="the hosted site's address, to use these cameras with an "
                                                  "account there (instead of \"host\" in config.json)")
    ap.add_argument("--pair", action="store_true", help="pair with an account on the hosted site now: "
                                                        "prints a code to type there")
    args = ap.parse_args()
    if bool(args.cert) != bool(args.key):
        ap.error("--cert and --key go together")

    print("Darts S.A.M", build.label(), flush=True)
    cv2.setNumThreads(_cv_threads())  # before any camera picture is looked at
    load_config()
    db.init(args.db)
    global sources, cameras_on, host_override, pair_at_start, own_address, extra_hosts
    extra_hosts = list(args.allow_host)
    host_override = args.host and args.host.rstrip("/")
    local_ip = "127.0.0.1" if args.bind in ("0.0.0.0", "::", "") else args.bind
    own_address = f"{'https' if args.cert else 'http'}://{local_ip}:{args.port}"
    if args.pair and not site():
        ap.error('--pair needs the hosted site\'s address: add --host URL, or set "host" in config.json')
    pair_at_start = args.pair
    if paths.FROZEN or os.environ.get("DARTSSAM_UPDATES") == "1":
        release.tidy()  # the version before this one, if this one replaced it
        updater.start_check()  # only the built desktop app: running from the code is updated with git
    else:
        updater.checked = True  # nothing to wait for
    if not args.no_cameras:
        if args.camera:
            sources = [int(c) if c.isdigit() else c for c in args.camera]
        cameras_on = True
        keep_awake()  # a computer gone to sleep with its screen counts nothing
        start_cameras()
        threading.Thread(target=start_calibration, daemon=True).start()  # needs the pictures: off the main thread
        threading.Thread(target=vision_loop, daemon=True).start()
        threading.Thread(target=standby_loop, daemon=True).start()

    vision_files(app)
    app.mount("/", WebFiles(directory=WEB, html=True), name="web")
    uvicorn.run(app, host=args.bind, port=args.port, ssl_certfile=args.cert, ssl_keyfile=args.key)


if __name__ == "__main__":
    main()
