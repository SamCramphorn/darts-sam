# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Sending problem reports from a paired server at home up to the hosted site.

A report is a folder of pictures and one report.json (see report.py). When the
server is paired with an account (link.py) each new report is sent to the site
so whoever runs the trial can see what the cameras saw.

A small marker file in the report's folder says what is still to be sent:
  wait     a new report: send everything, but give the person two minutes to
           type what really happened first, so one upload carries it all
  now      they have typed it: send everything now
  note     everything was sent before the note was saved: send report.json again
  refused  the site said it is too big: never try again
No marker: nothing to send (already sent, or made while not paired).

This file needs no OpenCV: the site uses unpack() and meta() too.
"""
import io
import json
import os
import re
import shutil
import threading
import time
import urllib.error
import urllib.request
import zipfile
import zlib
from pathlib import Path

MARKER = "upload"
WAIT = 120  # seconds a new report waits for its note
SAFE_FILE = re.compile(r"^[\w-]+\.(png|jpg|json)$")  # as report.py: the only files a report has
FILES_MOST = 1000  # files in one report, however many times it is sent (one of 12 looks from 4 cameras has about 250)
MOST_PLAYERS = 16  # more than any game seats
MOST = 128 * 2**20  # bytes in one report; was 60 MB, when a report kept 4 looks (now 12, about 75 MB)
BLOCK = 4096  # bytes a file takes on a disk at the least


def mark(folder: Path, how: str):
    (folder / MARKER).write_text(how)


def clear(folder: Path):
    (folder / MARKER).unlink(missing_ok=True)


def noted(folder: Path):
    """The person saved what really happened."""
    marker = folder / MARKER
    if marker.exists():
        if marker.read_text() != "refused":
            mark(folder, "now")
    else:
        mark(folder, "note")


def due(root: Path, now: float) -> list[tuple[str, str]]:
    """Reports to send now: (id, "all" or "note"), oldest first."""
    out = []
    for marker in sorted(root.glob(f"*/{MARKER}")) if root.is_dir() else []:
        how = marker.read_text()
        if how == "now" or (how == "wait" and now - marker.stat().st_mtime > WAIT):
            out.append((marker.parent.name, "all"))
        elif how == "note":
            out.append((marker.parent.name, "note"))
    return out


def nameless(data: bytes) -> bytes:
    """A report.json without the names of who was playing: "Player 1", "Player 2"
    for the players, and no team names. The app leaves them out itself
    (web/screens/report.js); this is for older apps, and reports saved by them."""
    try:
        r = json.loads(data)
    except (ValueError, RecursionError):
        return data
    if not isinstance(r, dict) or not isinstance(r.get("app"), dict):
        return data
    app = dict(r["app"])
    if "players" in app:
        players = app["players"] if isinstance(app["players"], list) else []
        app["players"] = [f"Player {n}" for n in range(1, min(len(players), MOST_PLAYERS) + 1)]
    if isinstance(app.get("opts"), dict):
        app["opts"] = {k: v for k, v in app["opts"].items() if k != "teamNames"}
    return data if app == r["app"] else json.dumps({**r, "app": app}).encode()


def pack(folder: Path, what: str) -> bytes:
    """The report as a zip: all of it, or (what == "note") just report.json.
    It is about to leave the computer: no player's name goes with it."""
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w", zipfile.ZIP_STORED) as z:  # pictures don't squash further
        for p in sorted(folder.iterdir()):
            if p.is_file() and SAFE_FILE.match(p.name) and (what == "all" or p.name == "report.json"):
                if p.name == "report.json":
                    z.writestr(p.name, nameless(p.read_bytes()))
                else:
                    z.write(p, p.name)
    return data.getvalue()


def unpack(data: bytes, dest: Path, most: int = MOST) -> int:
    """Write a packed report into dest, over what is there. Only a report's own
    kinds of file, by plain name, are written; anything else in the zip is
    skipped, and players' names are taken out. Returns the bytes written.
    ValueError: not a zip, damaged, or more than `most`.
    A failure can leave files in dest: receive() clears them away."""
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("not a report")
    wanted = [i for i in z.infolist() if SAFE_FILE.match(i.filename)]  # a name with a folder in it does not match
    if sum(i.file_size for i in wanted) > most:
        raise ValueError("too big")
    if len(wanted) > FILES_MOST:
        raise ValueError("too many files")
    if any(len(i.filename.encode()) > 255 for i in wanted):  # longer than a disk takes
        raise ValueError("not a report")
    try:  # read to the end once first: a damaged picture is only known by its checksum
        for info in wanted:
            with z.open(info) as src:
                while src.read(2**20):
                    pass
    except (zipfile.BadZipFile, zlib.error, EOFError, OSError, RuntimeError, NotImplementedError):  # (the last two: locked, or packed in a way not known here)
        raise ValueError("not a report")
    # The names go before anything is written: without them report.json can be longer than it was.
    notes = {i.filename: nameless(z.read(i)) for i in wanted if i.filename == "report.json"}
    if sum(len(notes[i.filename]) if i.filename in notes else i.file_size for i in wanted) > most:
        raise ValueError("too big")
    dest.mkdir(parents=True, exist_ok=True)
    written = 0
    for info in wanted:
        if info.filename in notes:
            content = notes[info.filename]
        else:
            with z.open(info) as src:
                content = src.read(most - written + 1)
        written += len(content)
        if written > most:
            raise ValueError("too big")  # the sizes it declared were not true
        (dest / info.filename).write_bytes(content)
    return written


def receive(data: bytes, folder: Path, aside: Path, room: int, count) -> None:
    """Unpack a report into its folder, over what is there, so that nothing is ever kept uncounted: it is unpacked
    in `aside` first, count(bytes, meta) records it, and only then is it moved into place. Whatever goes wrong,
    nothing is left of it. `room`: bytes the whole report may fill, with what was sent of it before.
    ValueError: as unpack(), or its note can't be read. `aside` is for one report at a time."""
    shutil.rmtree(aside, ignore_errors=True)  # (left there if the site was stopped half way)
    try:
        unpack(data, aside, min(room, MOST))
        new = {p.name for p in aside.iterdir()}
        old = [p for p in folder.iterdir() if p.is_file() and p.name not in new] if folder.is_dir() else []
        if len(new) + len(old) > FILES_MOST:
            raise ValueError("too many files")
        size = disk_size([*aside.iterdir(), *old])
        if size > room:
            raise ValueError("too big")
        try:
            about = meta(aside if "report.json" in new else folder)
        except (LookupError, RecursionError):  # not a note of ours
            raise ValueError("not a report")
        count(size, about)
        folder.mkdir(parents=True, exist_ok=True)
        for name in sorted(new):
            os.replace(aside / name, folder / name)
    finally:
        shutil.rmtree(aside, ignore_errors=True)


def disk_size(files: list[Path]) -> int:
    """About what a report of these files takes on a disk: whole blocks, and one for its folder, so that a great
    many tiny or empty files (or reports) are not free."""
    return BLOCK + sum(-(-max(p.stat().st_size, 1) // BLOCK) * BLOCK for p in files)


def meta(folder: Path) -> dict:
    """What the index shows of a report: what the person said, and its latest line."""
    try:
        r = json.loads((folder / "report.json").read_text())
        looks = r.get("looks") or []
        summary = (looks[-1] if looks else r.get("now") or {}).get("summary", "")
        return {"expected": str(r.get("expected") or ""), "note": str(r.get("note") or ""), "summary": str(summary)}
    except (OSError, ValueError, AttributeError, TypeError):
        return {"expected": "", "note": "", "summary": ""}


def _post(url: str, token: str, body: bytes) -> int:
    req = urllib.request.Request(url, data=body, method="POST",
                                 headers={"Authorization": f"Bearer {token}", "Content-Type": "application/zip"})
    try:
        with urllib.request.urlopen(req, timeout=600) as r:  # was 300; a report is up to 3 times bigger
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


class Uploader:
    """Sends due reports from `root` to the site, now and then, in the background."""

    def __init__(self, root: Path, host: str, token: str, post=_post):
        self.root, self.host, self.token, self.post = root, host.rstrip("/"), token, post
        self._stop = threading.Event()

    def once(self):
        for rid, what in due(self.root, time.time()):
            folder = self.root / rid
            try:
                status = self.post(f"{self.host}/api/helper/reports/{rid}", self.token, pack(folder, what))
            except OSError:
                continue  # offline: next time
            if status == 200:
                clear(folder)
            elif status == 429:
                return  # enough for this minute: the rest next time
            elif status == 413:
                mark(folder, "refused")  # too big, or the account's room is full

    def start(self):
        def run():
            while not self._stop.wait(15):
                try:
                    self.once()
                except Exception as e:  # never let one bad folder end the uploads
                    print("report upload:", e)
        threading.Thread(target=run, daemon=True).start()

    def stop(self):
        self._stop.set()
