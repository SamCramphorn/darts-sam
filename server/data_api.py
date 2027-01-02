# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The saved-data addresses: players, their darts, boards, settings, matches and stats (see db.py).

Shared by the server at home (app.py), which keeps everything in one file, and
the hosted version (host.py), where each account has a file of its own.
"""
from pathlib import Path
from typing import Any, Callable

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from . import db, photos


class Name(BaseModel):
    name: str
    bot: int | None = None  # a new player only: the level of a computer player


class DartsIn(BaseModel):
    player: int
    name: str
    grams: float | None = None
    created: int | None = None
    retired: bool = False
    details: dict | None = None  # brand, barrel and so on: see db.DARTS_DETAILS


class BoardIn(BaseModel):
    retired: bool = False
    brand: str | None = None
    model: str | None = None
    bought: int | None = None  # the year
    notes: str | None = None
    up: int | None = None  # ms: when it went up
    down: int | None = None  # ms: when it came down; None while it is on the wall
    created: int | None = None
    rotations: list[dict] | None = None
    wear_limit: int | None = None


class MoveIn(BaseModel):
    """Games started from `start` up to `end` (ms; None: open) were on a board. With
    `only`, just those on one of these boards (None: on no board)."""
    start: int | None = None
    end: int | None = None
    only: list[str | None] | None = None


class Setting(BaseModel):
    value: Any
    rev: int | None = None  # the "settings" blob's revision the sender last saw; none: an old client


class ThrowIn(BaseModel):
    player: int  # index into the match's players
    round: int
    seg: int
    mult: int
    x: float | None = None
    y: float | None = None
    src: str | None = None
    bust: bool = False
    ts: int | None = None


class MatchIn(BaseModel):
    seq: int
    game_id: str
    game_name: str
    opts: dict
    log: list[dict]
    started: float
    players: list[int]
    darts: list[str | None] | None = None  # the set each player threw with, in the same order
    board: str | None = None  # the board it was played on (left out: the one on the wall)
    winner: int | None = None
    finished: bool = False  # true for finished team/co-op games that have no single winner
    duration: float | None = None  # ms from start to the winning dart
    paused_ms: float | None = None  # ms paused away from the game screen before the last throw
    throws: list[ThrowIn]


class TournamentIn(BaseModel):
    seq: int
    name: str
    data: dict  # opts, rounds, entrants, slots: the app's own bracket (db.save_tournament says what it must have)
    created: int
    finished: int | None = None
    abandoned: bool = False
    winner: int | None = None  # a player id


def _db(fn, *args):
    try:
        return fn(*args)
    except db.NotFound as e:
        raise HTTPException(404, str(e))
    except db.Invalid as e:
        raise HTTPException(400, str(e))


def make_router(db_file: Callable[[Request], Path | None], reports: Callable[[], int] = lambda: 0,
                saved: Callable[[], None] = lambda: None,
                rename: Callable[[Request, int, str], dict] | None = None,
                wrote: Callable[[Request], None] = lambda request: None,
                settings_saved: Callable[[Request, Any], None] | None = None,
                given_up: Callable[[str], None] | None = None) -> APIRouter:
    """db_file says which database a request is for (None: the usual one), or
    refuses it by raising HTTPException. reports counts saved problem reports;
    saved is told when anything has been written (a player, darts, a board, a tournament, a setting, a match),
    wrote the same with the request (the site tells that account's helper and apps). rename renames a player in place
    of db.rename_player, inside the request's database. given_up is told the kind (db.match_kind) of a match
    deleted before its end."""
    router = APIRouter()

    @router.get("/api/players")
    def players(request: Request):
        with db.at(db_file(request)):
            return db.list_players()

    @router.post("/api/players")
    def add_player(request: Request, body: Name):
        with db.at(db_file(request)):
            made = _db(db.add_player, body.name, body.bot)
        saved()
        wrote(request)
        return made

    @router.patch("/api/players/{player_id}")
    def rename_player(request: Request, player_id: int, body: Name):
        with db.at(db_file(request)):
            done = _db(rename, request, player_id, body.name) if rename else _db(db.rename_player, player_id, body.name)
        saved()
        wrote(request)
        return done

    @router.delete("/api/players/{player_id}")
    def remove_player(request: Request, player_id: int):
        with db.at(db_file(request)):
            _db(db.remove_player, player_id)
        saved()
        wrote(request)
        return {"ok": True}

    @router.get("/api/players/{player_id}/stats")
    def player_stats(request: Request, player_id: int, game: str | None = None, darts: str | None = None,
                     board: str | None = None):
        """Stats for every game together, or with ?game=x01 (a game id) for one game type,
        with ?darts=<set id> only from the games thrown with that set, and with ?board=<board id>
        only from the games played on that board."""
        with db.at(db_file(request)):
            return _db(db.stats, player_id, game, darts, board)

    @router.get("/api/darts")
    def darts(request: Request):
        with db.at(db_file(request)):
            return db.list_darts()

    @router.put("/api/darts/{darts_id}")
    def save_darts(request: Request, darts_id: str, body: DartsIn):
        with db.at(db_file(request)):
            # (details left out, not sent as nothing: an older app keeps a set's details as they are)
            kept = _db(db.save_darts, darts_id, body.model_dump(exclude={"details"} if "details" not in body.model_fields_set else None))
        saved()
        wrote(request)
        return kept

    @router.get("/api/boards")
    def boards(request: Request):
        with db.at(db_file(request)):
            return db.list_boards()

    @router.get("/api/boards/wear")
    def boards_wear(request: Request):
        with db.at(db_file(request)):
            return db.board_wear()

    @router.get("/api/boards/{board_id}/wear")
    def board_wear(request: Request, board_id: str):
        with db.at(db_file(request)):
            return _db(db.board_wear, board_id)

    @router.put("/api/boards/{board_id}")
    def save_board(request: Request, board_id: str, body: BoardIn):
        with db.at(db_file(request)):
            # (up and down left out: details changed on a device that may not know of a swap; kept as they are)
            kept = _db(db.save_board, board_id, body.model_dump(exclude_unset=True))
        saved()
        wrote(request)
        return kept

    @router.delete("/api/boards/{board_id}", status_code=204)
    def delete_board(request: Request, board_id: str):
        with db.at(db_file(request)):
            _db(db.delete_board, board_id)
        saved()
        wrote(request)

    @router.post("/api/boards/{board_id}/games")
    def move_games(request: Request, board_id: str, body: MoveIn):
        with db.at(db_file(request)):
            moved = _db(db.move_games, board_id, body.start, body.end, body.only)
        saved()
        wrote(request)
        return {"moved": moved}

    @router.get("/api/tournaments")
    def tournaments(request: Request):
        with db.at(db_file(request)):
            return db.list_tournaments()

    @router.get("/api/tournaments/{tid}")
    def get_tournament(request: Request, tid: str):
        with db.at(db_file(request)):
            return _db(db.get_tournament, tid)

    @router.put("/api/tournaments/{tid}")
    def put_tournament(request: Request, tid: str, body: TournamentIn):
        with db.at(db_file(request)):
            kept = _db(db.save_tournament, tid, body.model_dump())
        saved()
        wrote(request)
        return {"ok": True, "saved": kept}

    @router.get("/api/settings")
    def get_settings(request: Request):
        with db.at(db_file(request)):
            return db.get_settings()

    @router.put("/api/settings/{key}")
    def put_setting(request: Request, key: str, body: Setting):
        with db.at(db_file(request)):
            try:
                rev = db.set_setting(key, body.value, body.rev)
            except db.StaleSettings as e:  # saved from before another device's or a sync's change
                return JSONResponse({"detail": str(e), "value": e.value, "rev": e.rev}, status_code=409)
            if key == "settings" and settings_saved:
                settings_saved(request, body.value)
        saved()
        wrote(request)
        return {"ok": True, **({"rev": rev} if rev is not None else {})}

    @router.put("/api/matches/{match_id}")
    def put_match(request: Request, match_id: str, body: MatchIn):
        with db.at(db_file(request)):
            kept = _db(db.save_match, match_id, body.model_dump())
        saved()
        wrote(request)
        return {"ok": True, "saved": kept}

    @router.delete("/api/matches/{match_id}")
    def delete_match(request: Request, match_id: str):
        with db.at(db_file(request)):
            kind = db.match_kind(match_id) if given_up else None
            deleted = db.delete_match(match_id)
            if deleted and kind:
                given_up(kind)
            if deleted:
                photos.drop(db.file(), match_id)  # its pictures go with it
        saved()
        wrote(request)
        return {"ok": True, "deleted": deleted}

    @router.get("/api/matches")
    def matches(request: Request, limit: int = 20):
        with db.at(db_file(request)):
            return db.recent_matches(max(1, min(limit, 200)))

    @router.get("/api/totals")
    def totals(request: Request):
        """The two figures in the corner of the menu: darts on record and problem reports saved."""
        with db.at(db_file(request)):
            return {"darts": db.total_darts(), "reports": reports()}

    @router.get("/api/matches/{match_id}")
    def get_match(request: Request, match_id: str):
        """One match, visit by visit: what the app shows at a match's own address."""
        with db.at(db_file(request)):
            return _db(db.match, match_id)

    # A picture of the board, taken when a dart the cameras scored earned an achievement
    # (photos.py). Only ever beside a game that is in this database: on the hosted site,
    # the signed-in account's own.
    def _photo(fn, *args):
        try:
            return fn(db.file(), *args)
        except photos.Refused as e:
            raise HTTPException(400, str(e))

    @router.put("/api/matches/{match_id}/photos/{visit}")
    async def put_photo(request: Request, match_id: str, visit: str):
        body = await request.body()
        with db.at(db_file(request)):
            if not db.has_match(match_id):
                raise HTTPException(404, "no such match")
            _photo(photos.save, match_id, visit, body)
            return {"ok": True}

    @router.get("/api/matches/{match_id}/photos/{visit}")
    def get_photo(request: Request, match_id: str, visit: str):
        with db.at(db_file(request)):
            body = _photo(photos.read, match_id, visit)
        if body is None:
            raise HTTPException(404, "no picture")
        return Response(body, media_type="image/jpeg", headers={"Cache-Control": "private, no-cache"})

    @router.delete("/api/matches/{match_id}/photos/{visit}")
    def delete_photo(request: Request, match_id: str, visit: str):
        with db.at(db_file(request)):
            return {"ok": True, "deleted": _photo(photos.drop, match_id, visit)}

    return router
