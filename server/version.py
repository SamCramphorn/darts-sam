# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""A stamp for the app's files that changes whenever any of them does.

The app compares the stamp it was loaded with against the one the server has now,
and reloads itself when they differ (web/update.js).
"""
import hashlib
import mimetypes
import time
from pathlib import Path
from typing import Callable

from fastapi import HTTPException
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as NoSuchFile
from starlette.middleware.gzip import GZipMiddleware

# Python in the browser (web/vision/pyodide/, see web/vision-worker.js): some
# systems know neither type, and a browser won't run them sent as anything else.
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/javascript", ".mjs")

# The vision code a phone runs in its own browser to score with its camera.
# Only these, and only from here: nothing else of the server's is sent.
VISION_FILES = ("board", "calib", "autocalib", "detect", "tracker", "camhealth", "phonevision", "report", "reportsync", "paths")
SERVER = Path(__file__).resolve().parent


class Compress(GZipMiddleware):
    """Gzip for what both servers send. Add it before any other middleware, so it sits
    innermost and sees whole answers (small ones are then left as they are)."""

    def __init__(self, app, **kwargs):
        super().__init__(app, minimum_size=500, compresslevel=6, **kwargs)

    async def __call__(self, scope, receive, send):
        # Desktop apps, MP4 replays and an account's data (a zip) are big and packed already: sent as they are, with their length.
        if scope["type"] == "http" and scope["path"].startswith(("/downloads/", "/api/replay/", "/api/me/export")):
            return await self.app(scope, receive, send)
        await super().__call__(scope, receive, send)


# What a mistyped address shows (WebFiles): plain, in the app's default colours.
NOT_FOUND = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found - Darts S.A.M</title>
<style>body { font: 18px/1.5 system-ui, sans-serif; background: #111513; color: #efeadb; text-align: center; padding: 15vh 20px; }
a { color: inherit; display: inline-block; padding: 10px 16px; }</style>
</head>
<body>
<main>
<h1>Page not found</h1>
<p>There is nothing at this address.</p>
<p><a href="/">Home</a></p>
</main>
</body>
</html>
"""


def vision_files(app) -> None:
    """Serve /vision/py/<name>.py for the phone's camera (both servers)."""
    @app.get("/vision/py/{name}.py")
    def vision_py(name: str):
        p = SERVER / f"{name}.py"
        if name not in VISION_FILES or not p.is_file():  # a built desktop app keeps no .py files
            raise HTTPException(404)
        return PlainTextResponse(p.read_text(encoding="utf-8"),
                                 headers={"Cache-Control": "no-cache"})


def web_version(folder: Path) -> str:
    """Built from each file's name, size and time of last change: quick enough
    to work out afresh every time it is asked for, so copying new files over
    is noticed without restarting the server."""
    h = hashlib.sha1()
    for p in sorted(folder.rglob("*")):
        if p.is_file() and not p.name.startswith("."):
            st = p.stat()
            h.update(f"{p.relative_to(folder).as_posix()}:{st.st_size}:{st.st_mtime_ns}\n".encode())
    return h.hexdigest()[:12]


STAMP_SECONDS = 5.0
_stamps: dict[Path, tuple[float, str]] = {}  # folder -> when its stamp was worked out, and the stamp


def web_stamp(folder: Path) -> str:
    """web_version for the hosted site, worked out at most every 5 seconds: it looks at 1,600
    files (0.1 s, with everyone else waiting), and after a restart every open app asks at once.
    New files are noticed that much later."""
    kept = _stamps.get(folder)
    if kept is None or time.monotonic() - kept[0] >= STAMP_SECONDS:
        stamp = web_version(folder)
        kept = _stamps[folder] = (time.monotonic(), stamp)
    return kept[1]


# The throw analyser's worker sees the pictures of the player: it may load its own files and
# nothing else, whatever the library in it asks for. (A page's policy doesn't reach a worker.)
WORKER_POLICY = {"throw/pose-worker.js": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'"}


class WebFiles(StaticFiles):
    """The app's files, always checked with the server before a saved copy is used.
    Otherwise a browser can run a new app.js against an old board.js after an update.
    A file that isn't there is answered with the "Page not found" page; an unknown
    /api/ address, which also ends up here, keeps the API's JSON answer.
    head: put at the end of each page's <head> as it is sent (the hosted site's
    visitor counters), or a function of the request's scope giving that; the files
    themselves are not changed."""

    def __init__(self, *args, head: str | Callable[[dict], str] = "", **kwargs):
        super().__init__(*args, **kwargs)
        self.head = head if callable(head) else (lambda scope: head)

    async def get_response(self, path, scope):
        try:
            response = await super().get_response(path, scope)
        except NoSuchFile as e:
            if e.status_code != 404 or scope["path"].startswith("/api/"):
                raise
            return HTMLResponse(NOT_FOUND, status_code=404, headers={"Cache-Control": "no-cache"})
        head = self.head(scope)
        if head and isinstance(response, FileResponse) and str(response.path).endswith(".html"):
            page = Path(response.path).read_text(encoding="utf-8")
            response = HTMLResponse(page.replace("</head>", head + "</head>", 1), status_code=response.status_code)
        response.headers["Cache-Control"] = "no-cache"
        if policy := WORKER_POLICY.get(path.replace("\\", "/")):
            response.headers["Content-Security-Policy"] = policy
        return response
