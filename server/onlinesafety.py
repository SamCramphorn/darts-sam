# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Keeping players of online rooms safe from each other, beside reporting (playerreports.py):

- blocking somebody from the room you are both in, a friend or not ("playerBlock"). It is the
  block of the Friends list: neither can join or invite the other. In a room they already share,
  the match goes on, but chat, reactions, voice, camera and close-ups no longer pass between
  them (rooms.RoomsHub.keeps_apart). The one blocked is told nothing;
- an admin suspending an account from online play ("accountSuspend"), from /admin/player-reports.
  Its own games, stats and settings are untouched. One already made holds, and can be lifted,
  with the feature off again;
- a yes to the rules for online play, web/terms.html, before any of it ("onlineRules").

Each is off until turned on (features.py)."""
import re

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

# The rules people say yes to. A new version here asks everybody again: change it with the wording of web/terms.html.
RULES = "draft-2"
STRANGERS = "+random"  # after it: with the part about meeting somebody you don't know, hidden there until "matchmaking" is on

SUSPENDED = "Your account is suspended from online play. You can still play on your own board."
RULES_FIRST = "Agree to the rules for online play first."

# What changes something in online play. Reading is never refused, nor is getting out of it or away from somebody.
_ONLINE = re.compile(r"/api/(rooms|friends|online-tournaments|leagues|matchmaking)(/.*)?")
_ALWAYS = {"leave", "ack", "forfeit", "decline", "block", "report", "rating", "unregister", "withdraw", "cancel"}


def gated(method: str, path: str) -> bool:
    return (method not in ("GET", "HEAD", "OPTIONS", "DELETE") and _ONLINE.fullmatch(path) is not None
            and path.rstrip("/").rsplit("/", 1)[-1] not in _ALWAYS)


def rules(names) -> str | None:
    """The version of the rules to say yes to while these features are on. None: nobody is asked.
    Who said yes before "matchmaking" was on never saw the part about it, and is asked again."""
    if "onlineRules" not in names:
        return None
    return RULES + STRANGERS if "matchmaking" in names else RULES


def rules_due(who: dict | None, version: str | None) -> bool:
    """version: as rules() has it. (A yes to all of them is a yes to them without that part.)"""
    return bool(who and version) and who.get("rules") not in (version, RULES + STRANGERS)


def barred(who: dict | None, version: str | None) -> tuple[str, str] | None:
    """Why this account may not play online now: (a code for the app, the words). None: it may.
    version: of the rules it has to have said yes to, as rules() has it."""
    if not who:
        return None  # (not signed in: the routes say so themselves)
    if who.get("suspended"):
        return "suspended", SUSPENDED
    return ("rules", RULES_FIRST) if rules_due(who, version) else None


class Block(BaseModel):
    accountId: str


class Rules(BaseModel):
    version: str


def router(store, hub, signed_in, account, flags, tries) -> APIRouter:
    """tries: a host.Tries, for the minute's limit on blocks."""
    routes = APIRouter()

    @routes.post("/api/rooms/{room_id}/block")
    async def block(request: Request, room_id: str, body: Block):
        who = signed_in(request)
        if not flags.on("playerBlock", who):
            raise HTTPException(403, "This isn't open yet.")
        room = store.room(room_id)
        if room is None or not hub._is_member(room, who["id"]):
            raise HTTPException(404, "Room not found.")  # the same for both: not a way to look for rooms
        if not tries.another(who["id"]):
            raise HTTPException(429, "Too many tries. Wait a minute.")
        there = hub._controllers(room) | {m["fromAccountId"] for m in hub.chat_of(room_id)}
        if body.accountId == who["id"] or body.accountId not in there:
            raise HTTPException(400, "That player is not in this room.")
        if not store.block_friend(who["id"], body.accountId):
            raise HTTPException(404, "Player not found.")
        await hub.notify_friend_removed(who["id"], body.accountId)
        await hub.blocked(who["id"], body.accountId)
        return {"ok": True}

    @routes.post("/api/online-rules")
    def agree(request: Request, body: Rules):
        who = signed_in(request)
        version = rules(flags.names)
        if version is None:
            raise HTTPException(403, "This isn't open yet.")
        if body.version != version:
            raise HTTPException(409, "The rules have changed. Read them again.")
        store.agree_rules(who["id"], version)
        return {"ok": True}

    def admin(request: Request):
        who = account(request)
        if not who or not who["admin"]:
            raise HTTPException(404, "Not Found")  # as the other admin pages

    @routes.post("/admin/accounts/{account_id}/suspend")
    async def suspend(request: Request, account_id: str):
        admin(request)
        if not flags.on("accountSuspend"):  # (not opened by being an admin: only they come here)
            raise HTTPException(403, "This isn't open yet.")
        if not store.suspend(account_id, True):
            raise HTTPException(404, "Not Found")
        await hub.suspended(account_id)
        return RedirectResponse("/admin/player-reports", 303)

    @routes.post("/admin/accounts/{account_id}/unsuspend")
    async def unsuspend(request: Request, account_id: str):
        admin(request)
        if not store.suspend(account_id, False):
            raise HTTPException(404, "Not Found")
        await hub.tell(account_id, {"type": "account"})
        return RedirectResponse("/admin/player-reports", 303)

    return routes
