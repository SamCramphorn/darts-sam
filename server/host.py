# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Darts S.A.M, hosted: one address on the internet that anyone can sign in to.

  python -m server.host            # needs host.json (see host.example.json)

Serves the same web app as the server at home (app.py), but for many people:
each signs in with Google, Apple, Facebook or a code sent by email and has their own players, games and stats. It has
no cameras and must run without OpenCV installed. See docs/hosting.md.
"""
import argparse
import asyncio
import hmac
import ipaddress
import json
import logging
import os
import re
import shutil
import sqlite3
import sys
import threading
import time
from contextlib import asynccontextmanager, contextmanager
from functools import partial
from pathlib import Path
from urllib.parse import urlsplit

import uvicorn
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.websockets import WebSocketState

from . import admin, auth, build, data_api, dataexport, db, featurecounts, features, headers, hoststore, leagues, limits, mail, matchmaking, onlinesafety, playerreports, reportsync, rooms, seo, subscriptions, syncdata, tournaments
from .relay import FORGOTTEN, NoHelper, Relay, TimedOut
from .version import NOT_FOUND, Compress, WebFiles, vision_files, web_stamp
from . import onlineform, release_feed

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
COOKIE = "ds_session"
# The apps people download to score with their cameras (web/download.html): the
# files tools/build_exe.py makes, by the name the page knows each one by.
DOWNLOADS = {"mac-arm64": "DartsSAM-arm64.dmg", "mac-x86_64": "DartsSAM-x86_64.dmg", "windows": "DartsSAM.exe",
             "linux": "DartsSAM-linux-x86_64.tar.gz"}
RELEASES = "releases.json"  # in the downloads folder: each file's version and notes (tools/fetch_apps.py)


class SignIn(BaseModel):
    credential: str  # the token Google's, Apple's or Facebook's button gave the page
    name: str | None = None  # Apple only: it tells the page the person's name, once, and leaves it out of the token


class Email(BaseModel):
    email: str


class EmailCode(BaseModel):
    email: str
    code: str


class EmailLink(BaseModel):
    token: str  # from the link in the email


class TvScan(BaseModel):
    scan: str = Field(pattern=r"^[A-Za-z0-9_-]{32}$")


class TvApproval(TvScan):
    number: str = Field(pattern=r"^[0-9]{6}$")
    account: str = Field(pattern=r"^[0-9a-f]{16}$")


class TvDevice(BaseModel):
    secret: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$")


class Nickname(BaseModel):
    nickname: str
    player: bool = False  # their player of the old name takes the new one too (a new account naming itself)


class Code(BaseModel):
    code: str


class Collect(BaseModel):
    code: str
    secret: str


class HelperSync(BaseModel):
    """One round of account sync from the home server: what it has, and where it had got to."""
    cursor: int = Field(0, ge=0, le=2**62)
    records: list = []
    limit: int | None = Field(None, ge=1)


class Events(BaseModel):
    events: list


class AppCount(BaseModel):
    """Something that went wrong in an app: one of a few fixed names (featurecounts.py) and nothing else."""
    model_config = ConfigDict(extra="forbid")
    what: str = Field(max_length=32)


class GuestGame(BaseModel):
    """A game finished on the website by someone not signed in: these three numbers and nothing else."""
    model_config = ConfigDict(extra="forbid")
    game: str = Field(pattern=r"^[a-z0-9-]{1,32}$")
    legs: int = Field(ge=1, le=99)
    darts: int = Field(ge=0, le=5000)


class Feedback(BaseModel):
    text: str
    app: dict | None = None  # the app it was sent from: version, browser, screen


class Hello(BaseModel):
    """What a desktop app says of itself (as a paired helper does down its line)."""
    platform: str | None = None
    version: str | None = None
    cameras: int | None = None
    calibrated: int | None = None


class RoomCreate(BaseModel):
    gameId: str
    opts: dict | None = None
    displayName: str | None = None
    inputMode: str | None = None


class RoomJoin(BaseModel):
    code: str
    displayName: str | None = None
    inputMode: str | None = None


class RoomSeats(BaseModel):
    action: str
    displayName: str | None = None
    seat: int | None = None


class RoomInvite(BaseModel):
    accountId: str


MATCH_MOST = 4 * 2**20  # bytes in one game sent by an install
ACCOUNT_MOST = 256 * 2**20  # bytes one account's games may fill; past it nothing more is saved
INSTALL_MOST = 32 * 2**20  # ...and one install's, which anyone can make without signing in (was ACCOUNT_MOST)
WS_MOST = 64 * 1024  # characters in one message from an app on /ws (the longest, a video offer, is under 40,000)
REPORTS_KEPT_MS = 60 * 24 * 3600 * 1000  # problem reports are deleted after 60 days
REVIEW_WRONG = 50  # wrong codes for the reviewers' address before it stops working until a restart
TALLY_KEPT = 60  # seconds the welcome page's totals stand before they are counted again
EXPORT_SECONDS = 1800  # the longest "Download my data" may take to be fetched: until then its file is on the disk
ROOM_SWEEP_SECONDS = 300  # seconds between idle lobby & expired room sweeps
WS_SILENCE_SECONDS = 45.0  # seconds of silence on /ws before the host closes the socket
DEFAULT_ICE_SERVERS = [
    {"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]},
]
_ICE_URL_PREFIXES = ("stun:", "stuns:", "turn:", "turns:")


def _parse_ice_servers(raw) -> list[dict]:
    if raw is None or raw == []:
        return [{"urls": list(s["urls"])} for s in DEFAULT_ICE_SERVERS]
    if not isinstance(raw, list) or len(raw) > 8:
        raise ValueError('"ice_servers" in the settings must be a list of at most 8 ICE server objects.')
    out = []
    for entry in raw:
        if not isinstance(entry, dict):
            raise ValueError('"ice_servers" entries must be objects with a "urls" key.')
        urls = entry.get("urls")
        if isinstance(urls, str):
            if not urls or not urls.startswith(_ICE_URL_PREFIXES):
                raise ValueError('"ice_servers" "urls" must start with stun:, stuns:, turn:, or turns:.')
            clean_urls = urls
        elif isinstance(urls, list) and urls and all(isinstance(u, str) and u.startswith(_ICE_URL_PREFIXES) for u in urls):
            clean_urls = list(urls)
        else:
            raise ValueError('"ice_servers" "urls" must be a non-empty STUN/TURN URL string or list of strings.')
        clean: dict = {"urls": clean_urls}
        for key in ("username", "credential"):
            if key in entry and entry[key] is not None:
                if not isinstance(entry[key], str):
                    raise ValueError(f'"ice_servers" "{key}" must be a string.')
                clean[key] = entry[key]
        out.append(clean)
    return out


class Tries:
    """No more than `most` of something in any minute, or `seconds` (kept in memory: a restart forgives)."""

    def __init__(self, most: int, seconds: int = 60, count_refused: bool = True):
        """count_refused=False: only what was let through counts, so that something trying again and again
        by itself (an app with a backlog) still gets its `most` a minute."""
        self.most, self.seconds, self.times, self.count_refused = most, seconds, {}, count_refused

    def another(self, who: str = "") -> bool:
        now = time.time()
        recent = [t for t in self.times.get(who, []) if now - t < self.seconds]
        if len(self.times) > 10_000:  # those with nothing that recent are forgotten
            self.times = {w: t for w, t in self.times.items() if now - t[-1] < self.seconds}
        ok = len(recent) < self.most
        if ok or self.count_refused:
            self.times[who] = (recent + [now])[-self.most:]  # (the latest `most` are all that decide)
        return ok


async def next_text(ws: WebSocket) -> str:
    """What the line says next; WebSocketDisconnect once it has gone. A send that failed marks the line closed
    before its goodbye is read, and ws.receive_text() then raises an error of its own. A frame that isn't text is ""."""
    if ws.application_state is not WebSocketState.CONNECTED:
        raise WebSocketDisconnect(1006)
    message = await ws.receive()
    if message["type"] == "websocket.disconnect":
        raise WebSocketDisconnect(message.get("code") or 1005)
    return message.get("text") or ""


def create(folder: Path, settings: dict, check_google=auth.check_google, check_apple=auth.check_apple,
           send_email=None, check_facebook=auth.check_facebook, ws_silence: float = WS_SILENCE_SECONDS,
           room_grace: float = rooms.GRACE_SECONDS, room_confirm: float = rooms.CONFIRM_SECONDS,
           room_correct: float = rooms.CORRECT_SECONDS, room_react_cooldown: float = rooms.REACT_COOLDOWN_SECONDS,
           room_chat_rate: int = rooms.CHAT_RATE_LIMIT, room_chat_window: float = rooms.CHAT_RATE_WINDOW,
           room_rtc_rate: int = rooms.RTC_RATE_LIMIT, room_rtc_window: float = rooms.RTC_RATE_WINDOW,
           room_snap_rate: int = rooms.SNAP_RATE_LIMIT, room_snap_window: float = rooms.SNAP_RATE_WINDOW) -> FastAPI:
    """The host, keeping everything under `folder`. settings: "google_client_id";
    "apple_client_id", the Services ID for "Sign in with Apple" (left out: no Apple
    button); "facebook_app_id", the Meta app's App ID for "Continue with Facebook" (left out: no
    Facebook button); "email" and "site", for signing in by email (see mail.py; left out: no
    such button), "site" being the address of the app, where the email's link leads;
    "home", the address of the home page when that is a different one (there the
    welcome page is always shown, and it sends people to "site" to sign in; search
    engines are asked to list that address only: seo.py); "admins", the
    email addresses whose accounts may see the admin pages; "analytics_token", the
    site token of Cloudflare Web Analytics (left out: no visitor counter on the pages);
    "google_analytics_id", the G-... measurement ID of Google Analytics (left out: no
    Google Analytics; when set, each page asks before counting: web/consent.js);
    "analytics_skip_ips", addresses (or ranges, like "2a00:1:2:3::/64") whose visits
    are not counted: pages sent to them carry neither counter; "cast_app_id", the
    8-character Google Cast Application ID for the custom TV receiver at /cast.html
    (left out: no Cast button); "android", the
    Android app from Google Play, {"package": "uk.co.dartssam.app", "fingerprints":
    ["AB:CD:..."]}: the SHA-256 fingerprints of the keys it is signed with (Play
    Console, Setup > App signing), so Android opens the site in the app without an
    address bar (left out: no /.well-known/assetlinks.json); "review", sign-in
    details for app store reviewers, who cannot be sent an email, {"email": "...",
    "code": "123456"}: that address signs in by email with that fixed code, and is
    sent no email (left out: no such address); "features", the unreleased features
    that are on, "all" or a list of names (left out: only the released ones; see features.py); "strict_csp", true to have
    browsers refuse what the site's content policy doesn't name, instead of only reporting it (headers.py);
    "dev", true when run on a laptop over
    plain http."""
    store = hoststore.Store(folder)
    flags = features.Site(settings, store)
    store.counting = "featureCounts" in flags.names  # not on a "dev" site that names no features
    relay = Relay()
    hub = rooms.RoomsHub(
        store,
        relay,
        grace_seconds=room_grace,
        confirm_seconds=room_confirm,
        correct_seconds=room_correct,
        react_cooldown=room_react_cooldown,
        chat_rate=room_chat_rate,
        chat_window=room_chat_window,
        rtc_rate=room_rtc_rate,
        rtc_window=room_rtc_window,
        snap_rate=room_snap_rate,
        snap_window=room_snap_window,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        store.hold()
        await hub.sweep_idle()
        await hub.resume()

        async def _sweep_loop():
            while True:
                await asyncio.sleep(ROOM_SWEEP_SECONDS)
                await hub.sweep_idle()
                player_reports.expire()
                try:
                    _app.state.form.sweep()
                except Exception:
                    logging.getLogger("onlineform").exception("the sweep failed")

        async def _tournament_loop():  # scheduled starts, and the rooms of their matches; seasons that are over
            while True:
                try:
                    _app.state.tournaments.sweep()
                    await _app.state.tournaments.announce()
                except Exception:
                    logging.getLogger("tournaments").exception("the sweep failed")
                try:
                    await _app.state.leagues.sweep()
                except Exception:
                    logging.getLogger("leagues").exception("the sweep failed")
                await asyncio.sleep(tournaments.SWEEP_SECONDS)

        task = asyncio.create_task(_sweep_loop())
        cup_task = asyncio.create_task(_tournament_loop())
        try:
            yield
        finally:
            cup_task.cancel()
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            await hub.close()
            store.release()

    app = FastAPI(lifespan=lifespan, openapi_url=None)  # no public /docs: it runs a script from elsewhere at the app's address
    app.add_middleware(Compress)  # before the others: innermost, see version.py
    app.state.store, app.state.relay, app.state.rooms, app.state.flags = store, relay, hub, flags
    store.expire_reports(REPORTS_KEPT_MS)
    player_reports = playerreports.Reports(store)
    code_tries, pairings, emails, installs = Tries(5), Tries(20), Tries(30), Tries(10)
    room_creates, room_joins, room_invites = Tries(10), Tries(20), Tries(15)
    friend_requests, friend_rotates = Tries(10), Tries(10)
    email_askers = Tries(10)  # by address on the internet, so that one can't use up everyone's emails (kept a minute, in memory)
    events_sent, feedback_sent = Tries(30), Tries(10)
    exports, export_going = Tries(5, 3600, count_refused=False), threading.Lock()  # one is made at a time: it is work for a small server
    unpacking = asyncio.Lock()  # one report at a time, and no account deleted meanwhile: see take_report
    reports_sent = Tries(30, count_refused=False)  # by account or install; an app sends the rest of its backlog a little later
    guest_games = Tries(60)  # everyone's together: nothing is kept of who sent one, not even for a minute
    app_counts = Tries(60)  # everyone's together too
    send_email = send_email or mail.sender(settings)
    review = settings.get("review") or {}
    review_sub = hoststore.email_sub(hoststore.clean_email(str(review["email"]))) if review.get("email") else None
    review_code = str(review.get("code") or "")
    if review_sub and not re.fullmatch(r"\d{6}", review_code):
        raise ValueError('"review" "code" in the settings must be 6 digits, as the sign-in page takes')
    review_wrong = [0]  # wrong codes typed for it since the site started: after REVIEW_WRONG it stops working
    site = str(settings.get("site") or "http://localhost:8000").rstrip("/")
    home = str(settings.get("home") or "").rstrip("/") or None
    if home == site:
        home = None  # one address for both, as it was before the two were split
    client_id = settings["google_client_id"]
    apple_id = settings.get("apple_client_id") or None
    facebook_id = settings.get("facebook_app_id") or None
    admins = {a.lower() for a in settings.get("admins", [])}
    downloads = Path(settings.get("downloads") or ROOT / "downloads")  # the folder the apps to download are put in
    counter = str(settings.get("analytics_token") or "")
    if counter and not re.fullmatch(r"[A-Za-z0-9_-]+", counter):
        raise ValueError('"analytics_token" should be the token from Cloudflare Web Analytics, nothing else')
    beacon = ("<script defer src='https://static.cloudflareinsights.com/beacon.min.js' "
              f"""data-cf-beacon='{{"token": "{counter}"}}'></script>\n""") if counter else ""
    google = str(settings.get("google_analytics_id") or "")
    if google and not re.fullmatch(r"G-[A-Z0-9]+", google):
        raise ValueError('"google_analytics_id" should be the measurement ID from Google Analytics, like G-AB12CD34EF')
    cast_app_id = str(settings.get("cast_app_id") or "").strip().upper() or None
    if cast_app_id and not re.fullmatch(r"[0-9A-F]{8}", cast_app_id):
        raise ValueError('"cast_app_id" should be an 8-character hex Google Cast Application ID, like A1B2C3D4')
    ice_servers = _parse_ice_servers(settings.get("ice_servers"))
    counters = beacon + (f"<script defer src='consent.js' data-ga='{google}'></script>\n" if google else "")
    try:
        skipped = [ipaddress.ip_network(str(a).strip(), strict=False) for a in settings.get("analytics_skip_ips", [])]
    except ValueError as e:
        raise ValueError(f'"analytics_skip_ips" should be a list of IP addresses or ranges: {e}')

    def page_head(scope) -> str:
        """The counters for a page, or nothing for an address in "analytics_skip_ips".
        Behind Caddy the address is the visitor's: uvicorn takes it from the
        X-Forwarded-For header Caddy sets, trusting that header from this machine only."""
        try:
            ip = ipaddress.ip_address((scope.get("client") or ("",))[0])
        except ValueError:
            return counters
        ip = getattr(ip, "ipv4_mapped", None) or ip
        return "" if any(ip in net for net in skipped) else counters

    @app.middleware("http")
    async def same_origin(request: Request, call_next):
        # A page on another site can make a signed-in browser send requests here,
        # cookie and all. Browsers say which site a changing request came from.
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD", "OPTIONS") and origin \
                and urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Wrong origin."}, status_code=403)
        return await call_next(request)

    def barred(who: dict | None) -> tuple[str, str] | None:
        return onlinesafety.barred(who, onlinesafety.rules(flags.names))

    def rules_due(who: dict | None) -> dict:
        """For the app: the version of the rules for online play it has to ask about, if it has to."""
        version = onlinesafety.rules(flags.names)
        return {"rulesDue": version} if onlinesafety.rules_due(who, version) else {}

    @app.middleware("http")
    async def online_gate(request: Request, call_next):
        # Suspended, or the rules not agreed to yet: every way into online play is refused here, in one place.
        if onlinesafety.gated(request.method, request.url.path) and (why := barred(account(request))):
            return JSONResponse({"detail": why[1], "code": why[0]}, status_code=403)
        return await call_next(request)

    # Every request's size is counted as it arrives, not taken from its headers.
    app.add_middleware(limits.BodyLimit, most=MATCH_MOST, bigger={"/api/helper/reports/": reportsync.MOST,
                                                                   "/api/phone/reports/": reportsync.MOST})

    @app.exception_handler(hoststore.Gone)
    def account_gone(request: Request, _e: hoststore.Gone):
        return JSONResponse({"detail": "That account is gone."}, status_code=401)

    def full(path: Path, most: int | None = None) -> bool:
        return path.exists() and path.stat().st_size > (ACCOUNT_MOST if most is None else most)

    def account_file(request: Request) -> Path:
        """The signed-in account's games, refusing anything new once they fill their room."""
        path = store.account_db(signed_in(request)["id"])
        if request.method in ("POST", "PUT", "PATCH") and full(path):
            raise HTTPException(507, "This account has no room left for more games.")
        return path

    def account(request: Request) -> dict | None:
        return store.session_account(request.cookies.get(COOKIE))

    def signed_in(request: Request) -> dict:
        who = account(request)
        if who is None:
            raise HTTPException(401, "Sign in first.")
        return who

    def start_session(response: Response, account_id: str):
        response.set_cookie(COOKIE, store.new_session(account_id), max_age=hoststore.SESSION_MS // 1000,
                            httponly=True, samesite="lax", secure=not settings.get("dev"))

    def is_admin(email: str) -> bool:
        return email.lower() in admins  # the address is looked at, never kept

    def enter(request: Request, sub: str, name: str | None, admin: bool, response: Response) -> dict:
        """Sign in the person a sign-in was checked for. Someone new gets an account
        there and then, called by their first name, and a first player of that name.
        "named" is false when the sign-in said no name: the app asks for one."""
        acc, new, named = store.account_by_sub(sub), False, True
        if acc is None:
            try:
                nickname = hoststore.clean_nickname(name or "")
            except ValueError:
                nickname, named = syncdata.DEFAULT_NAME, False  # they gave no name
            acc, new = store.create_account(sub, nickname, admin), True
            with db.at(store.account_db(acc["id"])):
                db.add_player(nickname[:db.NAME_MAX].strip())
            store.event(acc["id"], "signup", {"device": hoststore.device_type(request.headers.get("user-agent"))})
        else:
            store.seen(acc["id"], admin)
            store.event(acc["id"], "signin")  # a sign-up is the first sign-in, so is not counted twice
            acc["admin"] = admin
        start_session(response, acc["id"])
        return {"account": acc, "new": new, "named": named, **rules_due(acc)}

    @app.post("/auth/google")
    def sign_in(request: Request, body: SignIn, response: Response):
        try:
            who = check_google(body.credential, client_id)
        except auth.Rejected:
            raise HTTPException(401, "Google sign-in was not accepted. Try again.")
        return enter(request, who["sub"], who.get("name"), is_admin(who.get("email", "")), response)

    @app.post("/auth/facebook")
    def sign_in_facebook(request: Request, body: SignIn, response: Response):
        if not facebook_id:
            raise HTTPException(404, "Continue with Facebook is not set up here.")
        try:
            who = check_facebook(body.credential, facebook_id)
        except auth.Rejected:
            raise HTTPException(401, "Facebook sign-in was not accepted. Try again.")
        # "facebook:" keeps Facebook's numbers apart from the others in the one column; no email: never admin
        return enter(request, "facebook:" + who["sub"], who["name"] or body.name, False, response)

    @app.post("/auth/apple")
    def sign_in_apple(request: Request, body: SignIn, response: Response):
        if not apple_id:
            raise HTTPException(404, "Sign in with Apple is not set up here.")
        try:
            who = check_apple(body.credential, apple_id)
        except auth.Rejected:
            raise HTTPException(401, "Apple sign-in was not accepted. Try again.")
        # "apple:" keeps Apple's numbers apart from Google's in the one column
        return enter(request, "apple:" + who["sub"], body.name, is_admin(who.get("email", "")), response)

    # By email: 1. the person gives their address and is sent a code and a link
    # 2. they type the code where they asked for it, or open the link anywhere.
    @app.post("/auth/email/start")
    def email_start(request: Request, body: Email):
        if not send_email:
            raise HTTPException(404, "Signing in by email is not set up here.")
        try:
            address = hoststore.clean_email(body.email)
        except ValueError as e:
            raise HTTPException(400, str(e))
        if hoststore.email_sub(address) == review_sub:
            return {"sent": True}  # the reviewers were given the code: nothing is sent
        if not email_askers.another(request.client.host if request.client else "") or not emails.another():
            raise HTTPException(429, "Too many sign-in emails just now. Try again in a minute.")
        sub = hoststore.email_sub(address)
        made = store.email_code(sub, is_admin(address))
        if made is None:
            raise HTTPException(429, "An email was sent to you less than a minute ago. Check your inbox, or wait a minute and ask again.")
        try:
            send_email(address, mail.sign_in_message(made["code"], f"{site}/#/in/{made['token']}", hoststore.EMAIL_MS // 60000))
        except mail.NotSent:
            store.forget_email_code(sub)
            raise HTTPException(502, "The email could not be sent. Try again.")
        return {"sent": True}

    @app.post("/auth/email")
    def email_code(request: Request, body: EmailCode, response: Response):
        try:
            sub = hoststore.email_sub(body.email)
        except ValueError:
            sub = None
        if sub is not None and sub == review_sub:
            typed = "".join(ch for ch in body.code if ch.isdigit())
            if review_wrong[0] < REVIEW_WRONG and code_tries.another("review") \
                    and hmac.compare_digest(typed, review_code):
                return enter(request, sub, None, False, response)
            review_wrong[0] += 1
            raise HTTPException(401, "That code isn't right, or it has run out. Check the email, or ask for a new one.")
        try:
            who = store.use_email_code(sub, body.code) if sub is not None else None
        except ValueError:
            who = None
        if who is None:
            if sub is not None and store.codes_spent(sub):
                raise HTTPException(429, "Too many wrong codes for this address today. Open the link in the email instead.")
            raise HTTPException(401, "That code isn't right, or it has run out. Check the email, or ask for a new one.")
        return enter(request, who["sub"], None, who["admin"], response)

    @app.post("/auth/email/link")
    def email_link(request: Request, body: EmailLink, response: Response):
        who = store.use_email_link(body.token)
        if who is None:
            raise HTTPException(401, "That link has been used or has run out. Ask for a new email.")
        return enter(request, who["sub"], None, who["admin"], response)

    # The packaged LG launcher checks availability before leaving its offline menu.
    # Only this public yes/no answer can be read from another origin.
    @app.get("/api/tv-login")
    def tv_available(response: Response):
        response.headers["Access-Control-Allow-Origin"] = "*"
        response.headers["Cache-Control"] = "no-store"
        return {"available": "tvLogin" in flags.names}

    if "tvLogin" in flags.names:
        tv_starts, tv_total = Tries(10), Tries(100)

        def tv_gone():
            return HTTPException(410, "This QR code is no longer valid. Get a new one on the TV.")

        @app.post("/auth/tv/start")
        def tv_start(request: Request, response: Response):
            if account(request):
                raise HTTPException(409, "Already signed in.")
            if not tv_starts.another(request.client.host if request.client else "") or not tv_total.another():
                raise HTTPException(429, "Too many QR codes. Try again in a minute.")
            response.headers["Cache-Control"] = "no-store"
            return store.start_tv()

        @app.post("/auth/tv/check")
        def tv_check(request: Request, body: TvScan):
            who = signed_in(request)
            number = store.tv_number(body.scan)
            if not number:
                raise tv_gone()
            return {"number": number, "account": who["id"], "nickname": who["nickname"]}

        @app.post("/auth/tv/approve")
        def tv_approve(request: Request, body: TvApproval):
            who = signed_in(request)
            if who["id"] != body.account or not store.approve_tv(body.scan, body.number, request.cookies[COOKIE], body.account):
                raise tv_gone()
            return {"ok": True}

        @app.post("/auth/tv/status")
        def tv_status(body: TvDevice):
            who = store.tv_account(body.secret)
            if who is None:
                raise tv_gone()
            return {"nickname": who.get("nickname")}

        @app.post("/auth/tv/cancel")
        def tv_cancel(body: TvDevice):
            store.cancel_tv(body.secret)
            return {"ok": True}

        @app.post("/auth/tv/collect")
        def tv_collect(request: Request, body: TvDevice, response: Response):
            if account(request):
                raise HTTPException(409, "Already signed in.")
            who = store.tv_account(body.secret, collect=True)
            if not who:
                raise tv_gone()
            start_session(response, who["id"])
            store.event(who["id"], "signin")
            return {"account": who, "new": False, **rules_due(who)}

    @app.post("/auth/signout")
    def sign_out(request: Request, response: Response):
        token = request.cookies.get(COOKIE)
        if token:
            store.end_session(token)
        response.delete_cookie(COOKIE)
        return {"ok": True}

    @app.get("/api/me")
    def me(request: Request):
        """Only the hosted version has this address: it is how the app knows it is hosted."""
        who = account(request)
        return {"hosted": True, "google_client_id": client_id, "apple_client_id": apple_id, "facebook_app_id": facebook_id, "email": bool(send_email),
                "cast_app_id": cast_app_id,
                **({"counting": True} if store.counting else {}),  # the app may send /api/count
                "ice_servers": ice_servers if who else [],
                "features": sorted(flags.names),  # (an admin's app shows the others too)
                "home": home, "app": site if home else None,  # the two addresses, when the home page has its own
                **rules_due(who),
                "account": who, "helper": who and helper_of(who["id"])}

    def helper_of(account_id: str) -> dict | None:
        """The computer the person's cameras are plugged into, if they have paired one."""
        h = store.helper(account_id)
        return h and {"connected": relay.connected(account_id), "cameras": h["cameras"], "platform": h["platform"]}

    def holder_of(acc: dict) -> int | None:
        """The player in the account's games (the database now in use) who is the account."""
        mine = store.helper_holder(acc["id"])
        if mine is None:
            old = acc["nickname"][:db.NAME_MAX].strip()
            mine = next((p["id"] for p in db.list_players() if p["name"] == old), None)
        return mine

    def rename_in_account(request: Request, player_id: int, name: str) -> dict:
        """A rename in the player list: the account holder's renames the account too, as PATCH /api/me does."""
        acc = signed_in(request)
        mine = holder_of(acc)
        was = syncdata.holder_name(player_id)
        player = db.rename_player(player_id, name)  # refused: the nickname stays
        if player_id == mine and syncdata.holder_name(player_id) != was:
            store.rename(acc["id"], player["name"])
        return player

    @app.patch("/api/me")
    def rename(request: Request, body: Nickname):
        acc = signed_in(request)
        try:
            nickname = hoststore.clean_nickname(body.nickname)
            paired = store.helper(acc["id"])  # its holder's name is shared with the computer at home
            if body.player or paired:
                # the player first: if a player of that name exists already, nothing changes
                with db.at(store.account_db(acc["id"])):
                    new = nickname[:db.NAME_MAX].strip()
                    mine = holder_of(acc)
                    if mine is not None and syncdata.holder_name(mine) != new:
                        db.rename_player(mine, new)
            return {"account": store.rename(acc["id"], nickname)}
        except (ValueError, db.Invalid) as e:
            raise HTTPException(400, str(e))

    @app.delete("/api/me")
    async def delete(request: Request, response: Response):
        """Everything of the account's goes: its games, its sign-ins, its record."""
        account_id = signed_in(request)["id"]
        former_friends = store.accepted_friend_ids(account_id)
        await hub.account_leaving(account_id)
        async with unpacking:  # not while a report of its is being stored: its files would arrive after this
            closed = store.delete_account(account_id)
        await relay.drop_helper(account_id)
        await hub.account_deleted(account_id, former_friends)
        for room_id in closed:
            await hub.close_room(room_id)
        response.delete_cookie(COOKIE)
        return {"ok": True}

    @app.get("/api/me/export")
    def export(request: Request):
        """Everything of the account's, as one zip to download (dataexport.py)."""
        who = signed_in(request)
        if request.headers.get("sec-fetch-site", "none") not in ("same-origin", "none"):  # a link or a page of another site
            raise HTTPException(403, "Start this from Settings, Account in the app.")
        if not flags.on("dataExport", who):
            raise HTTPException(403, "This isn't open yet.")
        if not export_going.acquire(blocking=False):
            raise HTTPException(429, "Someone else's download is being made. Try again in a minute.")
        try:
            if not exports.another(who["id"]):
                raise HTTPException(429, "Too many downloads. Try again in an hour.")
            made = dataexport.build(store, app.state.tournaments, app.state.leagues, who["id"], hub.pending_invites(who["id"]))
        except dataexport.NoRoom:
            raise HTTPException(503, "The site can't make your file just now. Try again later.")
        finally:
            export_going.release()

        def sent():
            with made:
                while part := made.read(2**16):
                    yield part

        class Zip(StreamingResponse):
            """Sent, broken off or not read: the file goes at the end of it, and after EXPORT_SECONDS whatever happens."""
            async def __call__(self, scope, receive, send):
                try:
                    async with asyncio.timeout(EXPORT_SECONDS):
                        await super().__call__(scope, receive, send)
                finally:
                    made.close()

        return Zip(sent(), media_type="application/zip", headers={
            "Content-Length": str(os.fstat(made.fileno()).st_size), "Cache-Control": "no-store",
            "Content-Disposition": 'attachment; filename="darts-sam-my-data.zip"'})

    # ---------- pairing the computer the cameras are plugged into (the "helper") ----------
    # 1. the helper asks for a code and shows it   2. the signed-in person types it here
    # 3. the helper, which has been asking, is given the token it will connect with
    @app.post("/api/pair/start")
    def pair_start():
        if not pairings.another():
            raise HTTPException(429, "Too many pairings just now. Try again in a minute.")
        return store.start_pairing()

    @app.post("/api/pair/claim")
    def pair_claim(request: Request, body: Code):
        account_id = signed_in(request)["id"]
        if not code_tries.another(account_id):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        if not store.claim(body.code, account_id):
            raise HTTPException(404, "That code isn't right, or it has run out. Check the code on your cameras' computer.")
        store.event(account_id, "paired")
        return {"ok": True}

    @app.post("/api/pair/collect")
    def pair_collect(body: Collect):
        token = store.collect(body.code, body.secret)
        if token is False:
            raise HTTPException(404, "No such code, or it has run out.")
        return {"token": token} if token else {"waiting": True}

    @app.delete("/api/helper")
    async def forget_helper(request: Request):
        """Disconnect cameras: the helper is told to forget its token, and is not let back in."""
        account_id = signed_in(request)["id"]
        store.forget_helper(account_id)
        await relay.drop_helper(account_id)
        return {"ok": True}

    # ---------- what the trial records (see insight.py and admin.py) ----------
    def not_too_often(tries: Tries, account_id: str) -> str:
        if not tries.another(account_id):
            raise HTTPException(429, "Too many just now. Try again in a minute.")
        return account_id

    @app.post("/api/events")
    def events(request: Request, body: Events):
        """Small notes from the app on how it is being used, such as a camera dart put right by hand."""
        return {"kept": store.add_events(not_too_often(events_sent, signed_in(request)["id"]), body.events)}

    @app.post("/api/feedback")
    def feedback(request: Request, body: Feedback):
        who = signed_in(request)
        not_too_often(feedback_sent, who["id"])
        try:
            store.add_feedback(who["id"], body.text, {"app": body.app or {}, "helper": store.helper(who["id"])})
        except ValueError as e:
            raise HTTPException(400, str(e))
        return {"ok": True}

    # ---------- desktop apps sharing without an account ("installs": share.py, hoststore.py) ----------
    # The app's owner said yes to sending what it records; nobody signs in. The
    # app is given a token once and sends with it from then on.
    def bearer(request: Request) -> str:
        return request.headers.get("authorization", "").removeprefix("Bearer ").strip()

    def install(request: Request) -> str:
        account_id = store.install_account(bearer(request))
        if account_id is None:
            raise HTTPException(401, "Not sharing.")
        return account_id

    @app.post("/api/install")
    def install_start(body: Hello):
        token = store.create_install() if installs.another() else None
        if token is None:
            raise HTTPException(429, "Too many just now. Try again later.")
        account_id = store.install_account(token)
        store.install_seen(account_id, body.model_dump())
        store.event(account_id, "install")
        return {"token": token}

    @app.post("/api/install/hello")
    def install_hello(request: Request, body: Hello):
        store.install_seen(install(request), body.model_dump())
        return {"ok": True}

    @app.post("/api/install/events")
    def install_events(request: Request, body: Events):
        return {"kept": store.add_events(not_too_often(events_sent, install(request)), body.events)}

    @app.post("/api/install/feedback")
    def install_feedback(request: Request, body: Feedback):
        account_id = not_too_often(feedback_sent, install(request))
        try:
            store.add_feedback(account_id, body.text, {"app": body.app or {}, "helper": store.helper(account_id)})
        except ValueError as e:
            raise HTTPException(400, str(e))
        return {"ok": True}

    @contextmanager
    def games_of(account_id: str):
        """An install's own database. Deleted while a game of its is being saved, its file goes from under the
        save, which SQLite calls a disk error: that is no fault of the site's, only an account that is gone."""
        try:
            path = store.account_db(account_id)
            with db.at(path):
                yield path
        except (sqlite3.Error, OSError):
            if store.account_exists(account_id):
                raise
            raise hoststore.Gone from None

    @app.put("/api/install/matches/{match_id}")
    def install_match(request: Request, match_id: str, body: data_api.MatchIn):
        """A game from the app's own database. Its players are the app's numbers
        for them and are kept here as "Player 3": their names are not sent."""
        account_id = install(request)
        if len(body.players) > 12 or len(match_id) > 64:  # the bytes themselves are counted by limits.BodyLimit
            raise HTTPException(413, "That game is too big.")
        m = body.model_dump()
        with games_of(account_id) as path:
            if full(path, INSTALL_MOST):
                raise HTTPException(507, "No room left for more games.")
            try:
                m["players"] = [db.player_named(f"Player {n}") for n in m["players"]]
                return {"ok": True, "saved": db.save_match(match_id, m)}
            except db.Invalid as e:
                raise HTTPException(400, str(e))

    @app.delete("/api/install/matches/{match_id}")
    def install_match_gone(request: Request, match_id: str):
        """A game that was quit part-way and thrown away in the app."""
        with games_of(install(request)):
            return {"ok": True, "deleted": db.delete_match(match_id)}

    @app.delete("/api/install")
    async def install_delete(request: Request):
        """Everything the app has sent goes, and its token stops working."""
        account_id = install(request)
        async with unpacking:  # (as for an account)
            await run_in_threadpool(store.delete_account, account_id)
        return {"ok": True}

    # ---------- account sync with a paired home server (syncdata.py) ----------
    # By the helper's token only: a sign-in cookie counts for nothing here.
    def linked(request: Request) -> dict:
        link = store.helper_link(bearer(request))
        if link is None:
            raise HTTPException(401, "Not paired.")
        return link

    @app.post("/api/helper/sync")
    def helper_sync(request: Request, body: HelperSync):
        """Take in what the home server sends, then answer with what has changed here since its cursor."""
        link = linked(request)
        path = store.account_db(link["account_id"])
        if body.records and full(path):
            raise HTTPException(507, "This account has no room left for more games.")
        with db.at(path):
            try:
                was = syncdata.holder_name(link["holder"])
                before = db.get_settings().get("settings")
                taken = syncdata.apply_changes(body.records, link["holder"], link["link_id"])
                name = syncdata.holder_name(link["holder"])
                if name != was:  # renamed at home: the account is called that too
                    store.rename(link["account_id"], name)
                after = db.get_settings().get("settings")
                if after != before:  # the holder's career may have come in: the profile's tier follows
                    store.cache_career(link["account_id"], link["holder"], after)
            except (db.Invalid, ValueError, KeyError, TypeError) as e:  # a record of the wrong shape, too
                raise HTTPException(400, f"Those records could not be read: {e}")
            if taken["applied"]:
                relay.poke(link["account_id"], helper=False)  # the apps; the helper sent it, and is not told back
            return {**syncdata.changes_since(body.cursor, link["holder"], body.limit), **taken}

    @app.get("/api/helper/players")
    def helper_players(request: Request):
        """The account's people, for the home server's linking screen: ids and names, nothing else
        (no stand-ins, no online-only players)."""
        link = linked(request)
        with db.at(store.account_db(link["account_id"])):
            return syncdata.people(link["holder"])

    @app.delete("/api/helper/sync")
    async def helper_forgets_itself(request: Request):
        """The home server disconnects itself: its token is not let back in."""
        account_id = linked(request)["account_id"]
        store.forget_helper(account_id)
        await relay.drop_helper(account_id)
        return {"ok": True}

    @app.post("/api/helper/reports/{report_id}")
    async def report_up(report_id: str, request: Request):
        """A helper sends a problem report: a zip of its folder (reportsync.py). Sent again, it is laid over the first.
        So does a desktop app sharing without an account, with its install's token."""
        account_id = store.helper_account(bearer(request)) or store.install_account(bearer(request))
        if account_id is None:
            raise HTTPException(401, "Not paired.")
        return await take_report(account_id, report_id, request)

    @app.post("/api/phone/reports/{report_id}")
    async def phone_report_up(report_id: str, request: Request):
        """A phone scoring with its own camera (Beta) sends a problem report it made
        itself (server/phonevision.py), packed the same way. It has no computer
        paired, so it is the person signed in on it who sends it."""
        return await take_report(signed_in(request)["id"], report_id, request)

    async def take_report(account_id: str, report_id: str, request: Request):
        try:
            folder = store.report_folder(account_id, report_id)
        except ValueError:
            raise HTTPException(400, "Not a report.")
        if not reports_sent.another(account_id):
            raise HTTPException(429, "Too many reports. Try again in a minute.")
        data = await request.body()  # no bigger than reportsync.MOST: limits.BodyLimit counts it
        async with unpacking:  # the next one's room is only known once this one is counted
            if not store.account_exists(account_id):
                raise HTTPException(401, "That account is gone.")  # deleted while this one waited
            store.expire_reports(REPORTS_KEPT_MS)
            had = store.report(account_id, report_id)
            room = store.report_room(account_id) + (had["bytes"] if had else 0)
            if len(data) > min(room, reportsync.MOST):
                raise HTTPException(413, "No room left for reports.")
            try:
                await run_in_threadpool(reportsync.receive, data, folder, store.folder / "reports" / ".unpacking", room,
                                        partial(store.save_report, account_id, report_id))
            except ValueError as e:
                raise HTTPException(413 if str(e) in ("too big", "too many files") else 400, "That report could not be read.")
        return {"ok": True}

    app.include_router(subscriptions.router(store, signed_in, send_email, Tries(10)))
    cup_routes, app.state.tournaments = tournaments.router(store, hub, signed_in, Tries(10), Tries(20), Tries(20),
                                                           bool(settings.get("online_admin_only")), flags, room_creates)
    app.include_router(cup_routes)
    league_routes, app.state.leagues = leagues.router(store, hub, signed_in, Tries(10), Tries(20), Tries(120),
                                                      Tries(60), bool(settings.get("online_admin_only")), flags, room_creates)
    app.include_router(league_routes)
    # Find a match (matchmaking.py): 501 against somebody you don't know. The averages and stars it goes by are
    # app.state.form's (onlineform.py), made further down, so it is looked up when asked. Until that is there,
    # everybody counts as new.
    match_routes, app.state.matchmaker = matchmaking.router(
        store, hub, signed_in, flags, barred, matchmaking.LaterForm(lambda: getattr(app.state, "form", None)),
        Tries(20), Tries(60), Tries(60), Tries(60), bool(settings.get("online_admin_only")))
    app.include_router(match_routes)
    app.include_router(admin.make_router(store, relay, account))
    app.include_router(playerreports.router(player_reports, hub, signed_in, account,
                                            lambda who: flags.on("playerReports", who), Tries(5),
                                            lambda: flags.on("accountSuspend")))
    # Online averages and stars (onlineform.py): kept, shown and given only while finding a match is on.
    store.online_form = "matchmaking" in flags.names or flags.lenient
    app.state.form = onlineform.Form(store)
    app.include_router(onlineform.router(app.state.form, hub, signed_in, flags, Tries(20)))
    hub.keeps_apart = lambda a, b: flags.on("playerBlock", owner=a) or flags.on("playerBlock", owner=b)
    app.include_router(onlinesafety.router(store, hub, signed_in, account, flags, Tries(10)))

    @app.websocket("/helper")
    async def helper_line(ws: WebSocket):
        """A helper's line to the host: it connects out from home and stays (see relay.py)."""
        await ws.accept()
        account_id = store.helper_account(ws.headers.get("authorization", "").removeprefix("Bearer ").strip())
        if account_id is None:
            return await ws.close(FORGOTTEN)
        await relay.helper_joined(account_id, ws)
        try:
            while True:
                hello = await relay.helper_said(account_id, await next_text(ws), ws)
                if hello:
                    store.helper_seen(account_id, hello)
        except WebSocketDisconnect:
            pass
        finally:
            await relay.helper_left(account_id, ws)

    # What the app asks its cameras: passed down the helper's line, answer passed back.
    # Only these addresses; nothing else ever reaches a helper.
    async def cameras(request: Request):
        account_id = signed_in(request)["id"]
        path = request.url.path + (f"?{request.url.query}" if request.url.query else "")
        try:
            status, kind, body = await relay.request(account_id, request.method, path,
                                                     request.headers.get("content-type"), await request.body())
        except NoHelper:
            raise HTTPException(503, "Your cameras aren't connected.")
        except TimedOut:
            raise HTTPException(504, "Your cameras' computer didn't answer.")
        return Response(body, status_code=status, media_type=kind, headers={"Cache-Control": "no-store"})

    for path in ("/api/status", "/api/reset", "/api/cameras", "/api/cameras/{rest:path}",
                 "/api/reports", "/api/reports/{rest:path}"):
        app.add_api_route(path, cameras, methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)

    @app.post("/api/replay/{key}")
    async def replay_video(key: str, request: Request, portrait: bool = False):
        account_id = signed_in(request)["id"]
        if not re.fullmatch("[0-9a-f]{32}", key) or not relay.recording(account_id):
            raise HTTPException(404, "Visit unavailable.")
        panels = await request.body()
        # One RGBA score panel per dart plus the final score (see web/replay.js).
        if len(panels) not in (n * 420 * 420 * 4 for n in (2, 3, 4)):
            raise HTTPException(400, "Invalid score panels.")
        path = f"/api/replay/{key}?portrait={str(portrait).lower()}"
        try:
            status, kind, video = await relay.request(account_id, "POST", path, "application/octet-stream",
                                                      panels, timeout=90)
        except NoHelper:
            raise HTTPException(503, "Your cameras aren't connected.")
        except TimedOut:
            raise HTTPException(504, "Your cameras' computer didn't answer.")
        if status != 200 or kind != "video/mp4" or not video:
            raise HTTPException(status if status in (400, 404, 409, 413, 503) else 502, "Video unavailable.")
        return Response(video, media_type="video/mp4", headers={"Cache-Control": "no-store"})

    def settings_saved(request: Request, value):
        # Runs in the writing account's database context, never during profile lookup.
        acc = signed_in(request)
        holder = holder_of(acc)
        if not any(p["id"] == holder and not p.get("bot") for p in db.list_players()):
            holder = None
        store.cache_career(acc["id"], holder, value)

    app.include_router(data_api.make_router(account_file, rename=rename_in_account,
                                         settings_saved=settings_saved, given_up=lambda kind: store.count(f"quit.{kind}"),
                                         wrote=lambda request: relay.poke(signed_in(request)["id"])))

    # ---------- online play rooms (server/rooms.py) ----------
    def room_http_error(e: rooms.RoomError) -> HTTPException:
        if isinstance(e, rooms.RoomNotFound):
            return HTTPException(404, str(e))
        if isinstance(e, rooms.RoomForbidden):
            return HTTPException(403, str(e))
        if isinstance(e, rooms.RoomConflict):
            return HTTPException(409, str(e))
        if isinstance(e, rooms.RoomPayloadTooLarge):
            return HTTPException(413, str(e))
        if isinstance(e, rooms.RoomRateLimited):
            return HTTPException(429, str(e))
        return HTTPException(400, str(e))

    def must_be_on(name: str, who: dict, owner: str | None = None, why: str = "This isn't open yet."):
        if not flags.on(name, who, owner):
            raise HTTPException(403, why)

    preview_tries = Tries(120)

    @app.get("/invite/{code}", include_in_schema=False)
    def invite_preview(code: str, request: Request):
        # Crawlers never see the fragment in a normal QR join link. Let a browser
        # follow it even when a busy preview service hits the lookup limit.
        code = code.upper() if re.fullmatch(r"[A-Za-z0-9]{6}", code) else ""
        room = None
        if code and preview_tries.another(request.client.host if request.client else ""):
            room = store.room_by_code(code)
        if room and not flags.on("invitePreviews", owner=room["hostId"]):
            room = None  # the link still opens the room; it says nothing about it
        return seo.invite_page(site, code, room)

    invited_tries = Tries(30)

    @app.get("/api/invited/{kind}/{code}")
    def invited(kind: str, code: str, request: Request):
        """Is this invite still open, and to what? Asked by its page before anyone signs in, so it says only what
        the link preview does. By address and few a minute: codes are not to be tried out here."""
        if not invited_tries.another(request.client.host if request.client else ""):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        if kind not in ("room", "cup"):
            raise HTTPException(404)
        found = None
        if re.fullmatch(r"[A-Za-z0-9]{6}", code):
            found = hub.glance(code) if kind == "room" else app.state.tournaments.glance(code, db.now_ms())
        # (one that could not be joined, its feature being off, is not open)
        if not found or not flags.on("online" if kind == "room" else "onlineTournaments", owner=found.pop("hostId")):
            return {"open": False}
        return {"open": True, **found}

    @app.post("/api/rooms")
    async def room_create(request: Request, body: RoomCreate):
        who = signed_in(request)
        if settings.get("online_admin_only") and not who.get("admin"):
            raise HTTPException(403, "Only invited players can make rooms for now. You can still join one with its code.")
        must_be_on("online", who, why="Only invited players can make rooms for now. You can still join one with its code.")
        if body.gameId == "zombies":
            must_be_on("zombies", who)
        if isinstance(body.opts, dict) and body.opts.get("first") == "bull":
            must_be_on("bullOff", who)
        if not room_creates.another(who["id"]):
            raise HTTPException(429, "Too many rooms created. Try again in a minute.")
        try:
            room = await hub.create_room(who, body.gameId, body.opts, body.displayName, body.inputMode)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"id": room["id"], "code": room["code"], "room": room}

    @app.post("/api/rooms/join")
    async def room_join(request: Request, body: RoomJoin):
        who = signed_in(request)
        if not room_joins.another(who["id"]):
            raise HTTPException(429, "Too many join attempts. Try again in a minute.")
        there = store.room_by_code(body.code)
        if there and not any(s.get("controllerAccountId") == who["id"] for s in there["seats"]):
            must_be_on("online", who, there["hostId"])  # an admin's room is open to whoever has its code
        try:
            room = await hub.join_room(who, body.code, body.displayName, body.inputMode)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"room": room, "now": db.now_ms()}

    @app.get("/api/rooms/active")
    async def rooms_active(request: Request):
        who = signed_in(request)
        active = store.active_room_for(who["id"])
        if active is None:
            return {"room": None}
        try:
            room = await hub.get_room(who["id"], active["id"])
        except rooms.RoomError:
            return {"room": None}
        return {"room": room, "now": db.now_ms()}

    @app.get("/api/invites")
    async def invites_pending(request: Request):
        who = signed_in(request)
        if not flags.on("inviteBell", who):
            raise HTTPException(404, "This isn't open yet.")  # (the app takes a 404 for none)
        return {"invites": hub.pending_invites(who["id"])}

    @app.get("/api/rooms/pending")
    async def rooms_pending(request: Request):
        who = signed_in(request)
        return {"rooms": await hub.pending_rooms(who["id"])}

    @app.get("/api/rooms/{room_id}")
    async def room_get(request: Request, room_id: str):
        who = signed_in(request)
        try:
            room = await hub.get_room(who["id"], room_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"room": room, "now": db.now_ms()}

    @app.post("/api/rooms/{room_id}/ack")
    async def room_ack(request: Request, room_id: str):
        who = signed_in(request)
        try:
            room = await hub.ack_room(who["id"], room_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"ok": True, "room": room}

    @app.post("/api/rooms/{room_id}/seats")
    async def room_seats(request: Request, room_id: str, body: RoomSeats):
        who = signed_in(request)
        try:
            room = await hub.manage_seats(who, room_id, body.action, body.displayName, body.seat)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"room": room, "now": db.now_ms()}

    @app.post("/api/rooms/{room_id}/start")
    async def room_start(request: Request, room_id: str):
        who = signed_in(request)
        try:
            room = await hub.start_room(who["id"], room_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"room": room, "now": db.now_ms()}

    @app.get("/api/profiles/{account_id}")
    def online_profile(request: Request, account_id: str):
        who = signed_in(request)
        profile = store.online_profile(who["id"], account_id)
        if profile is None:
            raise HTTPException(404, "Profile unavailable.")
        for name, part in (("career", "career_tier"), ("zombies", "zombie_wave")):
            if not flags.on(name, who):
                profile[part] = None
        return profile

    @app.post("/api/rooms/{room_id}/forfeit")
    async def room_forfeit(request: Request, room_id: str):
        who = signed_in(request)
        try:
            return {"room": await hub.claim_forfeit(who["id"], room_id)}
        except rooms.RoomError as e:
            raise room_http_error(e)

    @app.post("/api/rooms/{room_id}/leave")
    async def room_leave(request: Request, room_id: str):
        who = signed_in(request)
        try:
            room = await hub.leave_room(who["id"], room_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"ok": True, "room": room}

    @app.post("/api/rooms/{room_id}/invite")
    async def room_invite(request: Request, room_id: str, body: RoomInvite):
        who = signed_in(request)
        if not room_invites.another(who["id"]):
            raise HTTPException(429, "Too many invitations. Try again in a minute.")
        try:
            await hub.invite_friend(who, room_id, body.accountId)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"ok": True}

    @app.post("/api/rooms/{room_id}/invite/decline")
    async def room_invite_decline(request: Request, room_id: str):
        who = signed_in(request)
        if not room_invites.another(who["id"]):
            raise HTTPException(429, "Too many invitations. Try again in a minute.")
        try:
            await hub.decline_invite(who, room_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"ok": True}

    @app.post("/api/rooms/{room_id}/snap")
    async def room_snap_upload(
        request: Request,
        room_id: str,
        slot: int = Query(...),
        seq: int | None = Query(None),
        seg: int | None = Query(None),
        mult: int | None = Query(None),
        x: float | None = Query(None),
        y: float | None = Query(None),
    ):
        who = signed_in(request)
        must_be_on("boardSnaps", who)
        body = await request.body()
        if len(body) > rooms.SNAP_MAX_BYTES:
            raise HTTPException(413, "Snapshot exceeds 60 KB limit.")
        try:
            meta = await hub.store_snap(
                who["id"],
                room_id,
                body,
                slot=slot,
                seq=seq,
                seg=seg,
                mult=mult,
                x=x,
                y=y,
            )
        except rooms.RoomError as e:
            raise room_http_error(e)
        return {"snap": meta}

    @app.get("/api/rooms/{room_id}/snap/{snap_id}")
    async def room_snap_get(request: Request, room_id: str, snap_id: str):
        who = signed_in(request)
        try:
            jpg = hub.get_snap(who["id"], room_id, snap_id)
        except rooms.RoomError as e:
            raise room_http_error(e)
        # no-store: a board snapshot is held in memory and never written to a disk, a browser's cache included
        return Response(content=jpg, media_type="image/jpeg", headers={"Cache-Control": "no-store"})

    # ---------- friends & rotatable friend codes ----------
    @app.get("/api/friends")
    def friends_list(request: Request):
        who = signed_in(request)
        data = store.list_friends(who["id"])
        for f in data["accepted"]:
            f["presence"] = hub.presence_of(f["accountId"])
        return data

    @app.post("/api/friends/code/rotate")
    def friends_code_rotate(request: Request):
        who = signed_in(request)
        must_be_on("online", who)
        if not friend_rotates.another(who["id"]):
            raise HTTPException(429, "Too many code rotations. Try again in a minute.")
        return {"code": store.rotate_friend_code(who["id"])}

    @app.post("/api/friends/request")
    async def friends_request(request: Request, body: Code):
        who = signed_in(request)
        if not friend_requests.another(who["id"]):
            raise HTTPException(429, "Too many friend requests. Try again in a minute.")
        must_be_on("online", who, (store.account_by_friend_code(body.code) or {}).get("id"))
        try:
            status, target_id = store.request_friend(who["id"], body.code)
        except ValueError as e:
            msg = str(e)
            if "No player found" in msg:
                raise HTTPException(404, msg)
            if "Unblock" in msg:
                raise HTTPException(409, msg)
            raise HTTPException(400, msg)
        if status == "dropped":
            return {"ok": True, "status": "pending"}
        if status == "accepted" and target_id:
            await hub.notify_friends_accepted(who["id"], target_id)
        if target_id:
            await hub.tell(target_id, {"type": "friends"})  # their list has changed (never told of one that was dropped)
        return {"ok": True, "status": status}

    @app.post("/api/friends/{other_id}/accept")
    async def friends_accept(request: Request, other_id: str):
        who = signed_in(request)
        if not store.accept_friend(who["id"], other_id):
            raise HTTPException(404, "Friend request not found.")
        await hub.notify_friends_accepted(who["id"], other_id)
        await hub.tell(other_id, {"type": "friends"})
        return {"ok": True}

    @app.post("/api/friends/{other_id}/decline")
    def friends_decline(request: Request, other_id: str):
        who = signed_in(request)
        if not store.decline_friend(who["id"], other_id):
            raise HTTPException(404, "Friend request not found.")
        return {"ok": True}

    @app.post("/api/friends/{other_id}/block")
    async def friends_block(request: Request, other_id: str):
        who = signed_in(request)
        try:
            ok = store.block_friend(who["id"], other_id)
        except ValueError as e:
            raise HTTPException(400, str(e))
        if not ok:
            raise HTTPException(404, "Player not found.")
        await hub.notify_friend_removed(who["id"], other_id)
        await hub.blocked(who["id"], other_id)  # (nothing while "playerBlock" is off)
        return {"ok": True}

    @app.delete("/api/friends/{other_id}")
    async def friends_remove(request: Request, other_id: str):
        who = signed_in(request)
        if not store.remove_friend(who["id"], other_id):
            raise HTTPException(404, "Friendship not found.")
        await hub.notify_friend_removed(who["id"], other_id)
        return {"ok": True}

    async def hang_up(ws: WebSocket):
        """Closes a line. (Without end for an app that has stopped reading, were it waited for.)"""
        try:
            async with asyncio.timeout(hub.send_seconds):
                await ws.close(code=1001)
        except TimeoutError:
            pass

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        """An app's live line: a hello (which also lets an open app see its files
        have changed), then, for someone signed in, their cameras' darts and online rooms."""
        origin = ws.headers.get("origin")
        if origin and urlsplit(origin).netloc != ws.headers.get("host"):
            return await ws.close(1008)  # a page on another site: as same_origin above, for the live line
        await ws.accept()
        who = store.session_account(ws.cookies.get(COOKIE))
        try:
            if who is None:
                await ws.send_json({"type": "hello", "cameras": 0, "helper": False, "version": web_stamp(WEB)})
            else:
                await relay.app_joined(who["id"], ws, web_stamp(WEB))
                await hub.socket_joined(who["id"], ws)
            while True:
                try:
                    text = await asyncio.wait_for(next_text(ws), timeout=ws_silence)
                except asyncio.TimeoutError:
                    if ws.application_state is WebSocketState.CONNECTED:
                        await hang_up(ws)
                    break
                if who is not None and hub.gave_up(ws):
                    await hang_up(ws)  # it had stopped reading, and counts as gone: its app connects anew and is told all of it
                    break
                if len(text) > WS_MOST:
                    continue  # nothing the app says is that long: not read
                as_now = who and store.session_account(ws.cookies.get(COOKIE))
                if who is not None and as_now is None:
                    await ws.close(1008)  # signed out, or the account deleted, since the line opened (an app pings every 15 s)
                    break
                if who is not None and not await relay.app_said(who["id"], ws, text):
                    await hub.handle_message(who["id"], ws, text, barred(as_now))
        except WebSocketDisconnect:
            pass
        finally:
            if who:
                relay.app_left(who["id"], ws)
                await hub.socket_left(who["id"], ws)

    # ---------- the totals on the welcome page (no signing in needed) ----------
    app.state.tally = None  # (when counted, the totals)

    @app.get("/api/tally")
    def tally():
        """How many darts everyone has thrown here between them, and in how many
        games. Counted again at most once a minute, however often it is asked for."""
        if app.state.tally is None or time.time() - app.state.tally[0] > TALLY_KEPT:
            app.state.tally = (time.time(), store.tally())
        return app.state.tally[1]

    @app.post("/api/guest/game")
    def guest_game(body: GuestGame):
        """A guest's finished game, counted in the totals above. Who sent it (their address
        included) is not kept, not even to slow one sender down: the limit is everyone's."""
        if not guest_games.another():
            raise HTTPException(429, "Too many just now. Try again later.")
        store.add_guest_game(body.game, body.legs, body.darts)
        return {"ok": True}

    @app.post("/api/count")
    def app_count(body: AppCount):
        """One more of something only an app can see, on /admin. As above, nothing of who sent it is kept."""
        if not store.counting:
            raise HTTPException(404, "Not Found")
        if body.what not in featurecounts.FROM_APP:
            raise HTTPException(422, "Not something that is counted.")
        if not app_counts.another():
            raise HTTPException(429, "Too many just now. Try again later.")
        store.count(body.what)
        return {"ok": True}

    # ---------- the apps to download (no signing in needed) ----------
    @app.get("/api/downloads")
    def downloads_there():
        """Which of the apps are in the downloads folder now, and how big each is."""
        try:
            rels = json.loads((downloads / RELEASES).read_text())
        except (OSError, ValueError):
            rels = {}
        there = []
        for name, file in DOWNLOADS.items():
            try:
                st = (downloads / file).stat()
            except OSError:
                continue  # not put on the server (yet): the page says so
            item = {"id": name, "file": file, "size": st.st_size, "updated": int(st.st_mtime * 1000)}
            ver = (rels.get(file) or {}).get("version") if isinstance(rels, dict) else None
            if ver:
                item["version"] = ver
            there.append(item)
        return {"downloads": there}

    @app.get("/api/release")
    def release(app_id: str = Query(alias="app")):
        """The version of one app in the downloads folder, and what changed in each
        version (tools/fetch_apps.py records them). The desktop app asks this when it
        starts, to offer a newer version (server/release.py)."""
        file = DOWNLOADS.get(app_id)
        if not file:
            raise HTTPException(404, "No such app.")
        try:
            there = json.loads((downloads / RELEASES).read_text()).get(file) or {}
            size = (downloads / file).stat().st_size
        except (OSError, ValueError, AttributeError):
            there, size = {}, None
        if not there.get("version") or size is None:
            return {"version": None}
        return {"version": there["version"], "notes": there.get("notes") or {}, "file": file, "size": size,
                "url": f"/downloads/{file}", "sha256": there.get("sha256"), "signature": there.get("signature")}

    @app.get("/downloads/{file}")
    def download(file: str, request: Request):
        # only the names above: nothing else in the folder, or outside it, can be asked for
        if file not in DOWNLOADS.values() or not (downloads / file).is_file():
            raise HTTPException(404, "No such download.")
        if "range" not in request.headers:
            try:
                store.count_download(next(key for key, name in DOWNLOADS.items() if name == file))
            except sqlite3.Error:
                pass  # An unavailable counter must not prevent a download.
        return FileResponse(downloads / file, filename=file, media_type="application/octet-stream")

    # ---------- for an uptime checker (no signing in needed; see docs/hosting.md, "Being told") ----------
    disk_low = int(settings.get("disk_low_mb", 2048)) * 2**20  # less free than this and the site says so

    @app.api_route("/api/health", methods=["GET", "HEAD"])
    def health():
        """200 while the site can keep what people send it; 503 when its disk is
        nearly full or the accounts' database won't open. Says nothing more,
        since anyone can ask."""
        try:
            with store.connect() as c:
                c.execute("SELECT 1 FROM accounts LIMIT 1").fetchall()
        except sqlite3.Error:
            return JSONResponse({"ok": False, "problem": "database"}, status_code=503, headers={"Cache-Control": "no-store"})
        if shutil.disk_usage(folder).free < disk_low:
            return JSONResponse({"ok": False, "problem": "disk"}, status_code=503, headers={"Cache-Control": "no-store"})
        return JSONResponse({"ok": True}, headers={"Cache-Control": "no-store"})

    @app.get("/version.json")
    def version():
        """version: the stamp for the app's files (web/update.js). release, build,
        commit: which code the site is running (server/build.py)."""
        b = build.info()
        return Response(json.dumps({"version": web_stamp(WEB), "release": b["version"], "build": b["build"],
                                    "commit": b["commit"]}), media_type="application/json",
                        headers={"Cache-Control": "no-cache"})

    # ---------- the Android app proving the site is its own (no signing in needed) ----------
    android = settings.get("android") or {}
    android_package = str(android.get("package") or "")
    android_keys = [str(f).upper() for f in android.get("fingerprints") or []]
    for f in android_keys:
        if not re.fullmatch(r"([0-9A-F]{2}:){31}[0-9A-F]{2}", f):
            raise ValueError(f'"android" "fingerprints" in the settings: {f!r} is not a SHA-256 fingerprint (AB:CD:... 32 pairs)')
    if android_keys and not re.fullmatch(r"[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+", android_package):
        raise ValueError(f'"android" "package" in the settings: {android_package!r} is not an Android package name')

    @app.get("/.well-known/assetlinks.json")
    def assetlinks():
        """Digital Asset Links: the Android app (a Trusted Web Activity, see
        android/README.md) shows the site full screen only when the site names it here."""
        if not android_keys:
            raise HTTPException(404, "No Android app.")
        return [{"relation": ["delegate_permission/common.handle_all_urls"],
                 "target": {"namespace": "android_app", "package_name": android_package,
                            "sha256_cert_fingerprints": android_keys}}]

    search = seo.Search(WEB, site, home)  # robots.txt, the sitemap, and which address is listed
    search.install(app)
    vision_files(app)

    @app.get("/releases.xml", include_in_schema=False)
    def release_rss():
        return Response(release_feed.rss(search.base), media_type="application/rss+xml",
                        headers={"Cache-Control": "public, max-age=300"})

    files = WebFiles(directory=WEB, html=True, head=lambda scope: page_head(scope) + search.head(scope))

    @app.get("/terms.html", include_in_schema=False)
    async def terms(request: Request):
        """The rules for online play: a draft for the owner to approve, so only an admin sees it until it is asked for."""
        if "onlineRules" not in flags.names and not (account(request) or {}).get("admin"):
            return HTMLResponse(NOT_FOUND, status_code=404, headers={"Cache-Control": "no-cache"})
        return await files.get_response("terms.html", request.scope)

    app.mount("/", files, name="web")
    app.add_middleware(headers.Headers, web=WEB, addresses=[a for a in (site, home) if a],
                       strict=settings.get("strict_csp") is True)  # last: outermost, so refusals have them too
    return app


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--data", default=str(ROOT / "data" / "host"), help="folder for accounts and their games")
    ap.add_argument("--settings", default=str(ROOT / "host.json"), help="settings file (see host.example.json)")
    args = ap.parse_args()
    try:
        settings = json.loads(Path(args.settings).read_text())
    except (OSError, ValueError) as e:
        sys.exit(f"Can't read the settings file {args.settings}: {e}. Copy host.example.json to it and fill it in.")
    if not str(settings.get("google_client_id", "")).endswith(".apps.googleusercontent.com") \
            or settings["google_client_id"].startswith("YOUR-"):
        sys.exit(f'{args.settings} needs "google_client_id": the Client ID of the Google sign-in client.')
    # Only this machine can reach the port: on a server Caddy sits in front (see
    # docs/hosting.md), and on a laptop Google's button only works on localhost anyway.
    print("Darts S.A.M site", build.label(), flush=True)  # in journalctl -u dartssam-host
    uvicorn.run(create(Path(args.data), settings), host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
