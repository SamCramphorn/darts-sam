# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""What the hosted site tells browsers to refuse (host.py).

Every answer: its type is not to be guessed at, and another site is told only our
address, not the page. Every page: no other site may show it in a frame, and it
may hold no plug-in. The answers under /api/ may run nothing if opened as a page.

The whole policy names every place the app's scripts, pictures and connections may
come from: our own files, the scripts written in our own pages (by their SHA-256,
worked out from the files), and what Google, Apple, Facebook, Cloudflare and Cast
need. Anything slipped into a page is then not run. Until "strict_csp" is true in
host.json browsers only report what it would have stopped, in their console,
since the real sign-in buttons can only be tried on the real site.
The TV's page (cast.html) is left out of it: it runs Google's receiver code on a
Chromecast, where it could not be tried.
"""
import base64
import hashlib
import re
from functools import cache
from pathlib import Path

ALWAYS = {"x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin"}
PAGE = "object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
DATA = "default-src 'none'; frame-ancestors 'none'"
INLINE = re.compile(r"<script>(.*?)</script>", re.S)  # (the ones with a type or a src need no hash)


def script_hash(text: str) -> str:
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode()).digest()).decode() + "'"


@cache
def _hashes(file: Path, _size: int, _changed: int) -> tuple[str, ...]:
    return tuple(script_hash(s) for s in INLINE.findall(file.read_text(encoding="utf-8")))


def page_scripts(web: Path) -> list[str]:
    """The hashes of the scripts written in the pages as they are now (new files may be copied over a running site)."""
    found = set()
    for file in web.glob("*.html"):
        st = file.stat()
        found.update(_hashes(file, st.st_size, st.st_mtime_ns))
    return sorted(found)


def policy(web: Path, addresses: list[str]) -> str:
    """addresses: the site's own, whose live line (/ws) older Safaris don't count as 'self'."""
    lines = " ".join(re.sub("^http", "ws", a) for a in addresses)
    return "; ".join([
        "default-src 'self'",
        # wasm: the arcade's models are unpacked by a small WebAssembly program (web/arcade/vendor)
        "script-src 'self' 'wasm-unsafe-eval' " + " ".join(page_scripts(web)) + " https://accounts.google.com/gsi/client"
        " https://appleid.cdn-apple.com https://connect.facebook.net https://www.gstatic.com https://*.googletagmanager.com"
        " https://static.cloudflareinsights.com",
        "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style https://www.gstatic.com",
        "img-src 'self' data: blob: https://*.google-analytics.com https://*.googletagmanager.com https://www.gstatic.com"
        " https://www.facebook.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "media-src 'self' data: blob:",
        "worker-src 'self' blob:",
        f"connect-src 'self' data: blob: {lines} https://accounts.google.com/gsi/ https://appleid.apple.com"
        " https://*.facebook.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com"
        " https://cloudflareinsights.com",
        "frame-src 'self' https://accounts.google.com/gsi/ https://appleid.apple.com https://*.facebook.com",
        "form-action 'self' https://*.facebook.com",
        PAGE])


class Headers:
    """ASGI middleware. An answer that already has a header of its own keeps it."""

    def __init__(self, app, web: Path, addresses: list[str], strict: bool = False):
        self.app, self.web, self.addresses, self.strict = app, web, addresses, strict

    def of(self, path: str, kind: str) -> dict[str, str]:
        if path.startswith("/api/"):
            return {**ALWAYS, "content-security-policy": DATA}
        if not kind.startswith("text/html"):
            return ALWAYS
        framed = {**ALWAYS, "x-frame-options": "SAMEORIGIN", "content-security-policy": PAGE}
        if path == "/cast.html":
            return framed
        whole = policy(self.web, self.addresses)
        return {**framed, "content-security-policy" if self.strict else "content-security-policy-report-only": whole}

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]  # as asked for: seo.py may change it on the way in

        async def named(message):
            if message["type"] == "http.response.start":
                has = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in message.get("headers", [])}
                extra = self.of(path, has.get("content-type", ""))
                if "content-security-policy" in has:  # a page with a policy of its own needs no other
                    extra = {k: v for k, v in extra.items() if not k.startswith("content-security-policy")}
                message = {**message, "headers": [*message.get("headers", []), *(
                    (k.encode(), v.encode("latin-1")) for k, v in extra.items() if k not in has)]}
            await send(message)
        await self.app(scope, receive, named)
