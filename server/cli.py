# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Command-line tool for running the headless darts server and querying or
configuring cameras from a terminal.

  python -m server.cli serve
  python -m server.cli status
  python -m server.cli cameras probe
  python -m server.cli cameras list
  python -m server.cli cameras snapshot 0 --out cam0.jpg --overlay
  python -m server.cli cameras calibrate 0 --twenty 530,183
  python -m server.cli watch
"""
import argparse
import asyncio
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from . import paths

DEFAULT_SERVER = "http://127.0.0.1:8000"
COMMANDS = ("serve", "status", "reset", "watch", "cameras", "simulate", "link")


class CliError(Exception):
    """Error shown as a plain message on stderr with exit code 1."""


def _common_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument(
        "--server", default=argparse.SUPPRESS, metavar="URL",
        help=f"running server URL (default: $DARTSSAM_SERVER or {DEFAULT_SERVER})")
    common.add_argument(
        "-k", "--insecure", action="store_true", default=argparse.SUPPRESS,
        help="skip TLS certificate check for self-signed https servers")
    common.add_argument(
        "--json", action="store_true", default=argparse.SUPPRESS,
        help="print machine-readable JSON output")
    return common


class ServerClient:
    """Thin HTTP client for a running Darts S.A.M server (stdlib only)."""

    def __init__(self, base_url: str, insecure: bool = False, timeout: float = 15.0):
        self.base_url = base_url.rstrip("/")
        self.insecure = insecure
        self.timeout = timeout
        self._ctx = ssl._create_unverified_context() if (insecure and self.base_url.startswith("https://")) else None

    def _request(self, method: str, path: str, body: dict | None = None) -> tuple[bytes, str | None]:
        url = self.base_url + path
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        req = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout, context=self._ctx) as resp:
                return resp.read(), resp.headers.get("Content-Type")
        except urllib.error.HTTPError as e:
            raw = e.read()
            detail = raw.decode("utf-8", errors="replace").strip()
            try:
                parsed = json.loads(detail)
                if isinstance(parsed, dict) and "detail" in parsed:
                    detail = str(parsed["detail"])
            except ValueError:
                pass
            raise CliError(f"Server returned {e.code} for {method} {path}: {detail or e.reason}") from e
        except urllib.error.URLError as e:
            raise CliError(
                f"Could not reach Darts S.A.M server at {self.base_url} ({e.reason}). "
                f"Start it with: python -m server.cli serve"
            ) from e

    def get_json(self, path: str):
        raw, _ = self._request("GET", path)
        return json.loads(raw.decode("utf-8"))

    def post_json(self, path: str, body: dict | None = None):
        raw, _ = self._request("POST", path, body)
        return json.loads(raw.decode("utf-8"))

    def delete_json(self, path: str):
        raw, _ = self._request("DELETE", path)
        return json.loads(raw.decode("utf-8"))

    def get_bytes(self, path: str) -> bytes:
        raw, _ = self._request("GET", path)
        return raw


def _parse_pair(text: str, label: str) -> list[float]:
    parts = [p.strip() for p in text.split(",")]
    if len(parts) != 2:
        raise CliError(f"{label} must be X,Y (for example 530,183), got {text!r}.")
    try:
        return [float(parts[0]), float(parts[1])]
    except ValueError as e:
        raise CliError(f"{label} must be two numbers X,Y, got {text!r}.") from e


def _parse_size(text: str) -> tuple[int, int]:
    parts = text.lower().split("x")
    if len(parts) != 2:
        raise CliError(f"--size must be WxH (for example 1280x720), got {text!r}.")
    try:
        return int(parts[0]), int(parts[1])
    except ValueError as e:
        raise CliError(f"--size must be two integers WxH, got {text!r}.") from e


def _parse_bool(text: str) -> bool:
    v = text.strip().lower()
    if v in ("1", "true", "on", "yes"):
        return True
    if v in ("0", "false", "off", "no"):
        return False
    raise CliError(f"Expected on/off (or true/false), got {text!r}.")


def _resolve_camera_id(client: ServerClient, ref: str) -> int:
    """Accept either an integer camera id ('0') or a camera name ('usb:0', stream URL)."""
    if ref.isdigit():
        return int(ref)
    st = client.get_json("/api/status")
    for cam in st.get("cameras", []):
        if cam.get("name") == ref:
            return int(cam["id"])
    raise CliError(f"No active camera named {ref!r}. Run 'cameras list' to see active cameras.")


def _describe_calibration(points) -> str:
    if not points:
        return "uncalibrated"
    if isinstance(points, dict):
        lens = points.get("lens", 0.0)
        size = points.get("size")
        size_s = f" @ {size[0]}x{size[1]}" if size else ""
        return f"auto (lens {lens:+.2f}{size_s})"
    if isinstance(points, list):
        return f"manual ({len(points)} pts)"
    return "calibrated"


def _print_cameras(st: dict) -> None:
    cams = st.get("cameras", [])
    refused_map = st.get("refused") or {}
    if not cams:
        print("Active cameras: none")
    else:
        print(f"Active cameras ({len(cams)}):")
        for c in cams:
            state = "ok" if c.get("ok") else "no picture"
            cal = _describe_calibration(c.get("points"))
            refused = refused_map.get(c.get("name")) or []
            refused_s = f"  refused=[{', '.join(refused)}]" if refused else ""
            print(f"  [{c['id']}] {c['name']}  ({c['label']}, {c['kind']})  {state}  {cal}{refused_s}")
    off = st.get("off") or []
    if off:
        print(f"Switched off ({len(off)}):")
        for c in off:
            print(f"  [-] {c['name']}  ({c['label']}, {c['kind']})")


def _dump_json(data) -> int:
    print(json.dumps(data, indent=2))
    return 0


def _cmd_status(args, client: ServerClient) -> int:
    st = client.get_json("/api/status")
    ver = None
    lnk = None
    try:
        ver = client.get_json("/version.json")
    except CliError:
        pass
    try:
        lnk = client.get_json("/api/link")
    except CliError:
        pass
    if args.json:
        return _dump_json({"server": client.base_url, "version": ver, "link": lnk, "status": st})
    label = f"{ver.get('release', '')} ({ver.get('commit', '')})".strip() if ver else "unknown"
    print(f"Server:   {client.base_url}  version {label}")
    cfg = st.get("settings", {})
    mode = "resting (standby)" if st.get("resting") else "awake"
    fixed = "yes (--camera/devices)" if st.get("fixed") else "no"
    print(f"Cameras:  {mode}, fixed={fixed}")
    print(f"Settings: {cfg.get('width')}x{cfg.get('height')} @ {cfg.get('fps')} fps, "
          f"standby={cfg.get('standby')} min, detector={cfg.get('detector')}")
    if lnk:
        state = "connected" if lnk.get("connected") else ("paired (offline)" if lnk.get("paired") else "not paired")
        print(f"Link:     {state}  host={lnk.get('host')}")
    _print_cameras(st)
    return 0


def _cmd_cameras_probe(args) -> int:
    from . import cameras, camlist, features

    try:
        config = json.loads((paths.HOME / "config.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        config = {}
    camlist.choose_names(config, "cameraIds" in features.home(config))  # the names the server gives them
    found = cameras.discover(max_index=args.max_index)
    camlist.identify(found)
    camlist.settle(config)
    rows = [{"index": i, "name": camlist.name(i), "label": camlist.label(camlist.name(i))} for i in found]
    if args.json:
        return _dump_json({"usb": rows})
    if not rows:
        print("No local USB cameras found.")
        print("Note: if the darts server is already running, it may hold the devices; use 'cameras list' instead.")
        return 0
    print(f"Local USB cameras ({len(rows)}):")
    for r in rows:
        print(f"  [{r['index']}] {r['name']}  ({r['label']})")
    return 0


def _cmd_cameras_list(args, client: ServerClient) -> int:
    st = client.get_json("/api/status")
    if args.json:
        return _dump_json({"cameras": st.get("cameras", []), "off": st.get("off", []), "refused": st.get("refused", {})})
    _print_cameras(st)
    return 0


def _cmd_cameras_mutate(args, client: ServerClient, method_path: str, payload: dict | None = None) -> int:
    res = client.post_json(method_path, payload)
    if args.json:
        return _dump_json(res)
    _print_cameras(res)
    if "scoring" in res:
        print(f"Scoring cameras: {res['scoring']}")
    return 0


def _cmd_cameras_snapshot(args, client: ServerClient) -> int:
    cam_id = _resolve_camera_id(client, args.camera)
    q = "?overlay=true" if args.overlay else ""
    data = client.get_bytes(f"/api/cameras/{cam_id}/snapshot.jpg{q}")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    if args.json:
        return _dump_json({"ok": True, "camera_id": cam_id, "file": str(out), "bytes": len(data)})
    print(f"Saved snapshot from camera {cam_id} to {out} ({len(data)} bytes)")
    return 0


def _cmd_cameras_focus(args, client: ServerClient) -> int:
    params = {"seg": args.seg, "mult": args.mult, "radius": args.radius}
    if args.camera is not None:
        params["cam_id"] = _resolve_camera_id(client, args.camera)
    qs = urllib.parse.urlencode(params)
    data = client.get_bytes(f"/api/cameras/focus.jpg?{qs}")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    if args.json:
        return _dump_json({"ok": True, "file": str(out), "bytes": len(data)})
    print(f"Saved focus crop to {out} ({len(data)} bytes)")
    return 0


def _cmd_cameras_calibrate(args, client: ServerClient) -> int:
    cam_id = _resolve_camera_id(client, args.camera)
    if args.points:
        pts = [_parse_pair(p, "point") for p in args.points]
        res = client.post_json(f"/api/cameras/{cam_id}/calibration", {"points": pts})
        if args.json:
            return _dump_json(res)
        print(f"Saved 4-point calibration for camera {cam_id}.")
        return 0
    body: dict = {"number": args.number, "idle": args.idle}
    if args.twenty is not None:
        body["twenty"] = _parse_pair(args.twenty, "--twenty")
    res = client.post_json(f"/api/cameras/{cam_id}/autocalibration", body)
    if args.json:
        return _dump_json(res)
    print(f"Calibrated camera {cam_id}: {res['joins']} of 40 joins, "
          f"error {res['rms_px']} px, lens {res['lens']:+.2f}")
    return 0


def _cmd_cameras_controls(args, client: ServerClient) -> int:
    patch: dict = {}
    if args.reset:
        patch["reset"] = True
    for key in ("auto_exposure", "auto_focus", "auto_wb"):
        val = getattr(args, key)
        if val is not None:
            patch[key] = _parse_bool(val)
    for key in ("exposure", "focus", "wb_temp", "brightness", "contrast", "gain", "zoom", "pan_x", "pan_y"):
        val = getattr(args, key)
        if val is not None:
            patch[key] = val

    if not patch:
        st = client.get_json("/api/status")
        controls = st.get("controls", {})
        refused = st.get("refused", {})
        if args.camera is not None:
            cam_id = _resolve_camera_id(client, args.camera)
            cam = next((c for c in st.get("cameras", []) if c["id"] == cam_id), None)
            name = cam["name"] if cam else str(cam_id)
            data = {"camera": name, "controls": controls.get(name, {}), "refused": refused.get(name, [])}
            if args.json:
                return _dump_json(data)
            print(f"Controls for {name}:")
            for k, v in data["controls"].items():
                print(f"  {k}: {v}")
            if data["refused"]:
                print(f"  refused: {', '.join(data['refused'])}")
            return 0
        if args.json:
            return _dump_json({"controls": controls, "refused": refused})
        if not controls:
            print("No active cameras.")
            return 0
        for name, ctrls in controls.items():
            non_default = {k: v for k, v in ctrls.items() if v is not None and not (k == "zoom" and v == 1.0) and not (k in ("pan_x", "pan_y") and v == 0.5)}
            print(f"{name}: {non_default or 'defaults'}")
            if refused.get(name):
                print(f"  refused: {', '.join(refused[name])}")
        return 0

    if args.camera is None:
        raise CliError("Specify a camera id or name when updating controls.")
    cam_id = _resolve_camera_id(client, args.camera)
    res = client.post_json(f"/api/cameras/{cam_id}/controls", patch)
    if args.json:
        return _dump_json(res)
    print(f"Updated controls for camera {cam_id}.")
    if res.get("refused"):
        print(f"Refused by camera: {', '.join(res['refused'])}")
    if res.get("refind"):
        print(f"Crop moved the board; re-calibrate with --twenty {res['refind']['twenty'][0]},{res['refind']['twenty'][1]}")
    return 0


def _cmd_cameras_settings(args, client: ServerClient) -> int:
    st = client.get_json("/api/status")
    cur = dict(st.get("settings", {}))
    changed = any(v is not None for v in (args.size, args.fps, args.standby, args.detector))
    if not changed:
        if args.json:
            return _dump_json({"settings": cur, "choices": st.get("choices", {})})
        print(f"Settings: {cur.get('width')}x{cur.get('height')} @ {cur.get('fps')} fps, "
              f"standby={cur.get('standby')} min, detector={cur.get('detector')}")
        choices = st.get("choices", {})
        print(f"Choices:  sizes={choices.get('sizes')}, rates={choices.get('rates')}, "
              f"standby={choices.get('standby')}, detectors={choices.get('detectors')}")
        return 0

    w, h = _parse_size(args.size) if args.size else (cur["width"], cur["height"])
    body = {
        "width": w,
        "height": h,
        "fps": args.fps if args.fps is not None else cur["fps"],
        "standby": args.standby if args.standby is not None else cur["standby"],
        "detector": args.detector if args.detector is not None else cur.get("detector"),
    }
    res = client.post_json("/api/cameras/settings", body)
    if args.json:
        return _dump_json(res)
    new = res.get("settings", {})
    print(f"Updated settings: {new.get('width')}x{new.get('height')} @ {new.get('fps')} fps, "
          f"standby={new.get('standby')} min, detector={new.get('detector')}")
    return 0


def _cmd_reset(args, client: ServerClient) -> int:
    res = client.post_json("/api/reset")
    if args.json:
        return _dump_json(res)
    print("Board marked empty.")
    return 0


def _bed_label(ev: dict) -> str:
    mult, seg = ev.get("mult", 0), ev.get("seg", 0)
    if not mult:
        return "Miss"
    if seg == 25:
        return "Bull" if mult == 2 else "25"
    return ("", "D", "T")[mult - 1] + str(seg)


def _cmd_simulate_dart(args, client: ServerClient) -> int:
    res = client.post_json("/api/simulate", {"x": args.x, "y": args.y})
    if args.json:
        return _dump_json(res)
    print(f"Simulated dart: {_bed_label(res)} ({res.get('x')}, {res.get('y')}) score={res.get('seg', 0) * res.get('mult', 0)}")
    return 0


def _cmd_simulate_takeout(args, client: ServerClient) -> int:
    res = client.post_json("/api/simulate/takeout")
    if args.json:
        return _dump_json(res)
    print("Simulated takeout.")
    return 0


def _cmd_link(args, client: ServerClient) -> int:
    if args.link_action == "status":
        res = client.get_json("/api/link")
    elif args.link_action == "pair":
        res = client.post_json("/api/link/pair")
    elif args.link_action == "unlink":
        res = client.delete_json("/api/link")
    else:
        raise CliError(f"Unknown link action: {args.link_action}")
    if args.json:
        return _dump_json(res)
    if args.link_action == "unlink":
        print("Disconnected from online account.")
    elif res.get("code"):
        print(f"Pairing code: {res['code']}  open {res.get('url')}")
    else:
        state = "connected" if res.get("connected") else ("paired" if res.get("paired") else "not paired")
        print(f"Link: {state}  host={res.get('host')}")
    return 0


def _format_ws_event(ev: dict) -> str:
    kind = ev.get("type", "event")
    if kind == "hello":
        return f"connected: cameras={ev.get('cameras')}, version={ev.get('version')}"
    if kind == "dart":
        return (f"dart: {_bed_label(ev)}  ({ev.get('x')}, {ev.get('y')})  "
                f"conf={ev.get('confidence')}  cams={ev.get('cameras')}")
    if kind == "takeout":
        return "takeout: board cleared"
    if kind == "removed":
        return f"removed: {ev}"
    return f"{kind}: {json.dumps(ev)}"


async def _watch_loop(ws_url: str, ssl_ctx, count: int | None, as_json: bool) -> int:
    import websockets

    seen = 0
    async with websockets.connect(ws_url, ssl=ssl_ctx) as ws:
        async for text in ws:
            if as_json:
                print(text, flush=True)
            else:
                print(_format_ws_event(json.loads(text)), flush=True)
            seen += 1
            if count is not None and seen >= count:
                return 0
    return 0


def _cmd_watch(args, client: ServerClient) -> int:
    if client.base_url.startswith("https://"):
        ws_url = "wss://" + client.base_url[len("https://"):] + "/ws"
    elif client.base_url.startswith("http://"):
        ws_url = "ws://" + client.base_url[len("http://"):] + "/ws"
    else:
        raise CliError(f"Unsupported server URL scheme: {client.base_url}")
    try:
        return asyncio.run(_watch_loop(ws_url, client._ctx, args.count, args.json))
    except KeyboardInterrupt:
        return 0
    except OSError as e:
        raise CliError(f"Could not connect to {ws_url}: {e}") from e


def build_parser() -> argparse.ArgumentParser:
    common = _common_parser()
    prog = Path(sys.argv[0]).name if paths.FROZEN else "python -m server.cli"
    ap = argparse.ArgumentParser(
        prog=prog,
        parents=[common],
        description="Run Darts S.A.M headlessly and query or configure cameras from the CLI.",
    )
    sub = ap.add_subparsers(dest="command", required=True)

    sub.add_parser("serve", help="start the headless Darts S.A.M server for all devices (forwards options to server.app)")
    sub.add_parser("status", parents=[common], help="show server status, settings, link state and cameras")
    sub.add_parser("reset", parents=[common], help="tell the server the board is empty right now")

    watch_p = sub.add_parser("watch", parents=[common], help="stream live dart and takeout events from /ws")
    watch_p.add_argument("--count", type=int, default=None, help="stop after N events")

    cam_p = sub.add_parser("cameras", parents=[common], help="query, calibrate and configure cameras")
    cam_sub = cam_p.add_subparsers(dest="cam_command", required=True)

    probe_p = cam_sub.add_parser("probe", parents=[common], help="scan local USB camera indices without a running server")
    probe_p.add_argument("--max-index", type=int, default=10, help="highest /dev/video or USB index to test (default: 10)")

    cam_sub.add_parser("list", parents=[common], help="list active and switched-off cameras on the running server")
    cam_sub.add_parser("refresh", parents=[common], help="re-scan USB cameras on the running server")
    cam_sub.add_parser("wake", parents=[common], help="wake cameras from standby")

    add_p = cam_sub.add_parser("add", parents=[common], help="add a network camera stream (e.g. http://IP:8080/video)")
    add_p.add_argument("address")

    rem_p = cam_sub.add_parser("remove", parents=[common], help="remove an added network camera")
    rem_p.add_argument("name")

    en_p = cam_sub.add_parser("enable", parents=[common], help="switch a camera on")
    en_p.add_argument("name")

    dis_p = cam_sub.add_parser("disable", parents=[common], help="switch a camera off (keeps calibration)")
    dis_p.add_argument("name")

    place_p = cam_sub.add_parser("place", parents=[common], help="assign or swap a camera slot (0, 1, 2...)")
    place_p.add_argument("place", type=int, help="slot number (camera id)")
    place_p.add_argument("name", nargs="?", help="camera name to move into this slot")
    place_p.add_argument("--off", action="store_true", help="switch off the camera currently in this slot")

    snap_p = cam_sub.add_parser("snapshot", parents=[common], help="save a JPEG snapshot from a camera")
    snap_p.add_argument("camera", help="camera id (0, 1...) or name (usb:0, http://...)")
    snap_p.add_argument("--out", required=True, metavar="FILE", help="output JPEG path")
    snap_p.add_argument("--overlay", action="store_true", help="draw the calibrated board wires on the picture")

    focus_p = cam_sub.add_parser("focus", parents=[common], help="save a zoomed broadcast crop of a target bed")
    focus_p.add_argument("--seg", type=int, default=20, help="board segment (1-20 or 25 for bull, default: 20)")
    focus_p.add_argument("--mult", type=int, default=3, help="multiplier (1, 2, 3, default: 3)")
    focus_p.add_argument("--radius", type=float, default=55.0, help="crop radius in mm (default: 55)")
    focus_p.add_argument("--camera", default=None, help="optional camera id or name")
    focus_p.add_argument("--out", required=True, metavar="FILE", help="output JPEG path")

    cal_p = cam_sub.add_parser("calibrate", parents=[common], help="auto-calibrate or set 4-point manual calibration")
    cal_p.add_argument("camera", help="camera id (0, 1...) or name (usb:0, ...)")
    cal_mode = cal_p.add_mutually_exclusive_group()
    cal_mode.add_argument("--twenty", metavar="X,Y", help="pixel inside the 20 (or --number) segment")
    cal_p.add_argument("--number", type=int, default=20, help="segment number tapped by --twenty (default: 20)")
    cal_p.add_argument("--idle", action="store_true", help="refuse if darts are currently in the board")
    cal_mode.add_argument("--points", nargs=4, metavar="X,Y", help="four manual calibration points instead of autocalib")

    ctrl_p = cam_sub.add_parser("controls", parents=[common], help="show or update camera picture controls")
    ctrl_p.add_argument("camera", nargs="?", help="camera id or name (omit to show all)")
    ctrl_p.add_argument("--auto-exposure", metavar="on|off")
    ctrl_p.add_argument("--exposure", type=float)
    ctrl_p.add_argument("--auto-focus", metavar="on|off")
    ctrl_p.add_argument("--focus", type=float)
    ctrl_p.add_argument("--auto-wb", metavar="on|off")
    ctrl_p.add_argument("--wb-temp", type=float)
    ctrl_p.add_argument("--brightness", type=float)
    ctrl_p.add_argument("--contrast", type=float)
    ctrl_p.add_argument("--gain", type=float)
    ctrl_p.add_argument("--zoom", type=float)
    ctrl_p.add_argument("--pan-x", type=float)
    ctrl_p.add_argument("--pan-y", type=float)
    ctrl_p.add_argument("--reset", action="store_true", help="reset all picture controls to defaults")

    set_p = cam_sub.add_parser("settings", parents=[common], help="show or update global camera settings")
    set_p.add_argument("--size", metavar="WxH", help="picture resolution, e.g. 1280x720")
    set_p.add_argument("--fps", type=int, help="frames per second (15 or 30)")
    set_p.add_argument("--standby", type=int, help="idle minutes before cameras rest (0 = never)")
    set_p.add_argument("--detector", choices=["classic", "nn"], help="dart detector")

    sim_p = sub.add_parser("simulate", parents=[common], help="simulate dart events (development)")
    sim_sub = sim_p.add_subparsers(dest="sim_command", required=True)
    sim_dart = sim_sub.add_parser("dart", parents=[common], help="simulate a dart at (x, y) mm from bull")
    sim_dart.add_argument("x", type=float)
    sim_dart.add_argument("y", type=float)
    sim_sub.add_parser("takeout", parents=[common], help="simulate darts being pulled from the board")

    link_p = sub.add_parser("link", parents=[common], help="manage pairing with a hosted site account")
    link_sub = link_p.add_subparsers(dest="link_action", required=True)
    link_sub.add_parser("status", parents=[common], help="show current pairing status")
    link_sub.add_parser("pair", parents=[common], help="request a 6-letter pairing code")
    link_sub.add_parser("unlink", parents=[common], help="disconnect from the hosted account")

    return ap


def _dispatch(args) -> int:
    if args.command == "cameras" and args.cam_command == "probe":
        return _cmd_cameras_probe(args)

    client = ServerClient(args.server, insecure=args.insecure)
    if args.command == "status":
        return _cmd_status(args, client)
    if args.command == "reset":
        return _cmd_reset(args, client)
    if args.command == "watch":
        return _cmd_watch(args, client)
    if args.command == "link":
        return _cmd_link(args, client)
    if args.command == "simulate":
        if args.sim_command == "dart":
            return _cmd_simulate_dart(args, client)
        return _cmd_simulate_takeout(args, client)
    if args.command == "cameras":
        cmd = args.cam_command
        if cmd == "list":
            return _cmd_cameras_list(args, client)
        if cmd == "refresh":
            return _cmd_cameras_mutate(args, client, "/api/cameras/refresh")
        if cmd == "wake":
            res = client.post_json("/api/cameras/wake")
            if args.json:
                return _dump_json(res)
            print("Cameras awake.")
            return 0
        if cmd == "add":
            return _cmd_cameras_mutate(args, client, "/api/cameras", {"address": args.address})
        if cmd == "remove":
            return _cmd_cameras_mutate(args, client, "/api/cameras/remove", {"name": args.name})
        if cmd in ("enable", "disable"):
            return _cmd_cameras_mutate(args, client, "/api/cameras/enabled", {"name": args.name, "on": cmd == "enable"})
        if cmd == "place":
            if not args.off and args.name is None:
                raise CliError("Give a camera name to place in that slot, or pass --off.")
            return _cmd_cameras_mutate(args, client, "/api/cameras/place",
                                       {"place": args.place, "name": None if args.off else args.name})
        if cmd == "snapshot":
            return _cmd_cameras_snapshot(args, client)
        if cmd == "focus":
            return _cmd_cameras_focus(args, client)
        if cmd == "calibrate":
            return _cmd_cameras_calibrate(args, client)
        if cmd == "controls":
            return _cmd_cameras_controls(args, client)
        if cmd == "settings":
            return _cmd_cameras_settings(args, client)
    raise CliError(f"Unknown command: {args.command}")


def main(argv=None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] == "serve":
        from . import app

        old_argv = sys.argv
        sys.argv = ["python -m server.app", *argv[1:]]
        try:
            app.main()
            return 0
        finally:
            sys.argv = old_argv

    parser = build_parser()
    args = parser.parse_args(argv)
    if not hasattr(args, "server"):
        args.server = os.environ.get("DARTSSAM_SERVER") or DEFAULT_SERVER
    if not hasattr(args, "insecure"):
        args.insecure = False
    if not hasattr(args, "json"):
        args.json = False
    try:
        return _dispatch(args)
    except CliError as e:
        print(f"Error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
