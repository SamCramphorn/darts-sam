# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""What the hosted site tells search engines and link previews.

With the home page at an address of its own ("home" in host.json) and the app at
another ("site"), the same files are at both. Search engines are asked to list
the home address only: every response at any other address says
"X-Robots-Tag: noindex", and every page names its home-address copy as the one
to list (<link rel="canonical">). At the home address, / is web/home.html, the
welcome page written out in plain HTML, not the app.

Every page also gets a preview card (og: and twitter: lines, taken from its own
<title> and description, with the picture web/shots/share.jpg), and the home
page a short description of the app for Google (JSON-LD): what it is, and
that it is free. (Google shows it as a rich result only alongside ratings,
which the site doesn't have and mustn't invent.) Addresses come from the settings, never from the files: a site of
your own gets its own.

With one address for both (no "home"), / stays the app and nothing is hidden.
"""
import html
import json
import re
from datetime import datetime, timezone
from functools import cache
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import RedirectResponse, Response

from .headers import script_hash

# The pages in the sitemap, the home page ("") first.
PAGES = ["", "about.html", "howto.html", "autoscoring.html", "obs.html", "compare.html", "faq.html", "rules.html",
         "free-darts-scorer.html", "download.html", "releases.html", "opensource.html", "privacy.html"]
FRONT = ("", "index.html", "home.html")  # the names the home page goes by
PICTURE = "shots/share.jpg"
SCREENSHOT = "shots/live-mac.webp"  # the picture on the home page: the desktop app scoring a real leg
# What each inner page is called in its breadcrumb (Home > name).
CRUMBS = {"about.html": "About", "howto.html": "How to", "autoscoring.html": "How autoscoring works",
          "obs.html": "OBS overlay", "compare.html": "Compare", "faq.html": "FAQ", "rules.html": "Rules",
          "free-darts-scorer.html": "Free online darts scorer",
          "download.html": "Download", "releases.html": "Release notes", "opensource.html": "Open source",
          "privacy.html": "Privacy"}


@cache
def _texts(file: Path) -> tuple[str, str]:
    """A page's title and description, read once ("" for a page without them)."""
    try:
        page = file.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return "", ""
    title = re.search(r"<title>(.*?)</title>", page, re.S)
    desc = re.search(r'<meta name="description" content="([^"]*)"', page)
    return (html.unescape(title.group(1).strip()) if title else "",
            html.unescape(desc.group(1)) if desc else "")


class Search:
    """web: the folder of pages. site: the app's address. home: the home page's
    address, or None when the home page is at the app's."""

    def __init__(self, web: Path, site: str, home: str | None):
        self.web, self.site, self.home = web, site.rstrip("/"), (home or "").rstrip("/") or None
        self.base = self.home or self.site  # the address search engines are told to list
        self.home_host = urlsplit(self.home).netloc.lower() if self.home else None

    def at_home(self, scope) -> bool:
        """Whether a request is for the home address (always true with one address)."""
        if not self.home:
            return True
        host = dict(scope.get("headers") or []).get(b"host", b"").decode("latin-1").strip().lower()
        if host.endswith((":80", ":443")):
            host = host.rsplit(":", 1)[0]
        return host == self.home_host

    def install(self, app: FastAPI) -> None:
        @app.middleware("http")
        async def search_engines(request: Request, call_next):
            home = self.at_home(request.scope)
            if self.home and home and request.scope["path"] == "/":
                request.scope["path"] = "/home.html"
            response = await call_next(request)
            if not home:
                response.headers["X-Robots-Tag"] = "noindex"
            return response

        @app.get("/robots.txt")
        def robots(request: Request):
            text = "User-agent: *\nAllow: /\n"
            if self.at_home(request.scope):
                text += f"Sitemap: {self.base}/sitemap.xml\n"
            return Response(text, media_type="text/plain")

        @app.get("/sitemap.xml")
        def sitemap(request: Request):
            if not self.at_home(request.scope):
                raise HTTPException(404, "The sitemap is at the home page's address.")
            lines = []
            for page in PAGES:
                name = page or ("home.html" if self.home else "index.html")
                lastmod = ""
                try:
                    mtime = (self.web / name).stat().st_mtime
                    lastmod = f"<lastmod>{datetime.fromtimestamp(mtime, tz=timezone.utc).strftime('%Y-%m-%d')}</lastmod>"
                except OSError:
                    pass
                lines.append(f"<url><loc>{html.escape(self.base)}/{page}</loc>{lastmod}</url>\n")
            urls = "".join(lines)
            return Response('<?xml version="1.0" encoding="UTF-8"?>\n'
                            f'<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n{urls}</urlset>\n',
                            media_type="application/xml")

        @app.get("/play")
        def play():
            """"Open the app" on the home page: the app is at the app's address."""
            return RedirectResponse(self.site + "/", status_code=302)

    def head(self, scope) -> str:
        """The lines put at the end of a page's <head>."""
        page = str(scope.get("path") or "/").lstrip("/")
        front = page in FRONT
        if front:
            page = ""
        url = f"{self.base}/{page}"
        e = lambda s: html.escape(s, quote=True)  # noqa: E731
        lines = [f'<link rel="canonical" href="{e(url)}">']
        name = (("home.html" if self.home and self.at_home(scope) else "index.html") if front else page)
        file = (self.web / name).resolve()
        title, desc = _texts(file) if file.suffix == ".html" and file.is_relative_to(self.web.resolve()) else ("", "")
        if title:
            picture = f"{self.base}/{PICTURE}"
            lines += [f'<meta property="og:title" content="{e(title)}">',
                      f'<meta property="og:description" content="{e(desc)}">',
                      f'<meta property="og:url" content="{e(url)}">',
                      f'<meta property="og:image" content="{e(picture)}">',
                      '<meta property="og:image:alt" content="Darts S.A.M scoreboard during a game of 501">',
                      '<meta property="og:type" content="website">',
                      '<meta property="og:locale" content="en_GB">',
                      '<meta property="og:site_name" content="Darts S.A.M">',
                      '<meta name="twitter:card" content="summary_large_image">']
            if front and self.at_home(scope):
                names = ["Darts SAM", "Darts S.A.M.", "Scoring Assisted Marker"]
                about = {
                    "@context": "https://schema.org",
                    "@graph": [
                        {"@type": "WebSite", "name": "Darts S.A.M", "alternateName": names,
                         "url": f"{self.base}/"},
                        {"@type": "SoftwareApplication", "name": "Darts S.A.M", "alternateName": names,
                         "applicationCategory": "SportsApplication", "operatingSystem": "Any device with a web browser; Windows, macOS and Linux apps",
                         "description": desc, "url": f"{self.base}/", "image": picture,
                         "screenshot": f"{self.base}/{SCREENSHOT}",
                         "sameAs": ["https://github.com/SamCramphorn/darts-sam"],
                         "license": "https://www.gnu.org/licenses/agpl-3.0.html",
                         "author": {"@type": "Person", "name": "Sam Cramphorn"},
                         "offers": {"@type": "Offer", "price": "0", "priceCurrency": "GBP"}},
                    ],
                }
                ld = json.dumps(about, indent=1, ensure_ascii=False).replace("</", "<\\/")
                lines.append(f'<script type="application/ld+json">\n{ld}\n</script>')
            elif not front and self.at_home(scope) and page in CRUMBS:
                crumbs = {
                    "@context": "https://schema.org", "@type": "BreadcrumbList",
                    "itemListElement": [
                        {"@type": "ListItem", "position": 1, "name": "Darts S.A.M", "item": f"{self.base}/"},
                        {"@type": "ListItem", "position": 2, "name": CRUMBS[page], "item": url}],
                }
                ld = json.dumps(crumbs, indent=1, ensure_ascii=False).replace("</", "<\\/")
                lines.append(f'<script type="application/ld+json">\n{ld}\n</script>')
        return "".join(line + "\n" for line in lines)


# Every game the app has (web/games/index.js), by id: what a room can be made for, and its name in a preview.
GAMES = {
    "x01": "X01", "cricket": "Cricket", "killer": "Killer", "gotcha": "Gotcha",
    "aussie-rules": "Aussie Rules", "clock": "Around the Clock", "bobs27": "Bob's 27",
    "shanghai": "Shanghai", "bermuda": "Bermuda", "segment": "Segment Training",
    "d99": "99 Darts", "bullseye": "Bullseye", "rcheckout": "Random Checkout",
    "c121": "121 Checkout", "countup": "Count Up", "random": "Random Targets",
    "lineweight": "Line & Weight", "free": "Free Mode", "zombies": "Zombie Siege",
    "football-soccer": "Football (Soccer)", "english-cricket": "English Cricket",
    "baseball": "Baseball / Dartball", "golf": "Golf", "snooker": "Snooker",
    "bowling": "Ten-Pin Bowling", "curling": "Curling", "sumo": "Sumo / Oshidashi",
    "petanque": "Pétanque / Bocce",
}


def invite_page(site: str, code: str, room: dict | None) -> Response:
    """Public preview. Allowlist labels since room hosts control game IDs and options."""
    title = "Darts S.A.M"
    description = "Join a private darts match online."
    if room and room["status"] == "lobby":
        game = room["gameId"]
        label = GAMES.get(game, "Online darts")
        opts = room["opts"]
        details = []
        if game == "x01":
            start = opts.get("start", 501)
            if start in (301, 501, 701):
                label = str(int(start))
            for key in ("legs", "sets"):
                n = opts.get(key, 1)
                if type(n) is int and 1 <= n <= 99 and (key == "legs" or n > 1):
                    details.append("1 leg" if n == 1 else f"First to {n} {key}")
        host = next((s for s in room["seats"] if s["controllerAccountId"] == room["hostId"]), {})
        details.append({"multi-cam": "Multi-Cam", "phone-beta": "Phone Cam (Beta)"}
                       .get(host.get("inputMode"), "Manual"))
        title = f"Join my {label} match · Darts S.A.M"
        description = " · ".join(details)
    target = f"/#/online/join/{code}" if re.fullmatch("[A-Z0-9]{6}", code) else "/#/online"
    go = f'location.replace("{target}")'
    page = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>{html.escape(title)}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="{html.escape(title)}">
<meta property="og:description" content="{html.escape(description)}">
<meta property="og:image" content="{html.escape(site)}/{PICTURE}">
<meta property="og:site_name" content="Darts S.A.M">
<meta name="twitter:card" content="summary_large_image">
</head><body><a href="{target}">Open Darts S.A.M</a>
<script>{go}</script></body></html>"""
    return Response(page, media_type="text/html", headers={
        "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": f"default-src 'none'; script-src {script_hash(go)}; base-uri 'none'; frame-ancestors 'none'",
    })
