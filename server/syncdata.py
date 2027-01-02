# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Account sync, the data side: what one database has to tell another, and taking it in.

Two databases are linked through one person in each, the holder, but everyone in the
household syncs: every player (with name, removed or not, computer level), every set of
darts, every match with its throws and every match thrown away, and the household's boards
(and which board each game was on), tournaments, and each player's flag and career. Players are told apart by
a shared id (players.uid), never by name: one that arrives with a name already taken here
is a new player called "name (2)" (synced_name keeps the shared name), and two players
are one only when a pair was confirmed (join), which is kept in sync_ids with the links'
player ids. Someone from an online room (a seat only that account's opponents know) is
not synced: the other side files them under a hidden stand-in player.

Each side keeps a cursor, the other's change number it has read up to. Applying
the same records again changes nothing, so starting over from 0 is safe.
"""
import json

from . import db

# Left out of a match's options: the names of an online room's seats. Kept as they were here on an update.
PRIVATE_OPTS = ("onlineSeats",)
DEFAULT_NAME = "Player"  # what an account is called when the sign-in gave no name (host.py)


def clock() -> int:
    """The number of the latest change."""
    with db.connect() as c:
        return _clock(c)


def _clock(c) -> int:
    return c.execute("SELECT n FROM sync_clock WHERE id = 1").fetchone()[0]


def _hidden(c, holder_id: int) -> set:
    """Ids of the players that are not synced: stand-ins, and those only an online room had (not
    the holder, seated in some matches and in every one of them as an online seat)."""
    out = {r[0] for r in c.execute("SELECT id FROM players WHERE standin IS NOT NULL")}
    out |= {r[0] for r in c.execute(
        "SELECT p.id FROM players p WHERE p.id <> ? "
        "AND EXISTS (SELECT 1 FROM match_players mp WHERE mp.player_id = p.id) "
        "AND NOT EXISTS (SELECT 1 FROM match_players mp JOIN matches m ON m.id = mp.match_id "
        "WHERE mp.player_id = p.id AND json_extract(m.opts, '$.onlineSeats') IS NULL)", (holder_id,))}
    return out


def people(holder_id: int) -> list:
    """The players that sync, as [{"id": uid, "name", "bot", "archived"}]: for the linking screen's pick list.
    The holder (the account's own player, on the account side) also says "own": true."""
    with db.connect() as c:
        hidden = _hidden(c, holder_id)
        return [{"id": r["uid"], "name": r["name"], "bot": r["bot"], "archived": bool(r["archived"]),
                 **({"own": True} if r["id"] == holder_id else {})}
                for r in c.execute("SELECT * FROM players ORDER BY name, id") if r["id"] not in hidden]


def changes_since(cursor: int, holder_id: int, limit: int | None = None) -> dict:
    """What has changed since `cursor`: {"cursor", "more", "records"}, pairs, players and sets of
    darts first (with the players and sets the rest names, changed or not). With `limit`, only the
    earliest that many changes; "more" says there are others, to be asked for from the "cursor" returned."""
    with db.connect() as c:
        c.execute("BEGIN")  # one view of everything, whatever is saved meanwhile
        hidden = _hidden(c, holder_id)
        found = [(r["chg"], "pair", r) for r in c.execute(
            "SELECT s.chg, p.uid AS mine, s.uid AS theirs FROM sync_ids s JOIN players p ON p.id = s.player_id "
            "WHERE s.chg > ? AND s.uid <> p.uid", (cursor,))]
        found += [(r["chg"], "player", r) for r in c.execute("SELECT * FROM players WHERE chg > ?", (cursor,))
                  if r["id"] not in hidden]
        found += [(r["chg"], "darts", r) for r in c.execute("SELECT * FROM dart_sets WHERE chg > ?", (cursor,))
                  if r["player_id"] not in hidden]
        found += [(r["chg"], "match", r) for r in c.execute("SELECT * FROM matches WHERE chg > ?", (cursor,))]
        found += [(r["chg"], "board", r) for r in c.execute("SELECT * FROM boards WHERE chg > ?", (cursor,))]
        found += [(r["chg"], "tournament", r) for r in c.execute("SELECT * FROM tournaments WHERE chg > ?", (cursor,))]
        found += [(r["chg"], "gone", r) for r in c.execute("SELECT * FROM tombstones WHERE chg > ?", (cursor,))]
        found.sort(key=lambda f: f[0])
        taken = found if limit is None else found[:limit]

        pairs, players, sets, boards, rest = [], {}, {}, {}, []
        settings = _settings(c)

        def with_player(pid):
            if pid not in hidden and pid not in players:
                players[pid] = _player_record(c.execute("SELECT * FROM players WHERE id = ?", (pid,)).fetchone(), holder_id, settings)

        def with_board(board_id):
            row = board_id and c.execute("SELECT * FROM boards WHERE id = ?", (board_id,)).fetchone()
            if row and board_id not in boards:
                boards[board_id] = _board_record(row)

        def uid_of(pid):  # (a player nobody else knows is nobody: None)
            row = None if pid is None or pid in hidden else c.execute("SELECT uid FROM players WHERE id = ?", (pid,)).fetchone()
            if row:
                with_player(pid)
                return row[0]

        def with_set(row):
            if row["player_id"] not in hidden and row["id"] not in sets:
                with_player(row["player_id"])
                sets[row["id"]] = _set_record(row, c.execute("SELECT uid FROM players WHERE id = ?",
                                                             (row["player_id"],)).fetchone()[0])

        for _, kind, r in taken:
            if kind == "pair":
                pairs.append({"kind": "pair", "mine": r["mine"], "theirs": r["theirs"]})
            elif kind == "player":
                with_player(r["id"])
                if r["id"] == holder_id:
                    rest.append({"kind": "name", "name": r["synced_name"] or r["name"], "rev": r["name_rev"]})
            elif kind == "darts":
                with_set(r)
            elif kind == "board":
                with_board(r["id"])
            elif kind == "tournament":
                rest.append(_tournament_record(r, uid_of))
            elif kind == "gone":
                rest.append({"kind": "gone", "id": r["id"], "seq": r["seq"], "what": r["what"]})
            elif kind == "match":
                record = _match_record(c, r, hidden)
                with_board(record["board"])
                for pid, darts in record.pop("_seated"):
                    with_player(pid)
                    row = darts and c.execute("SELECT * FROM dart_sets WHERE id = ? AND player_id = ?", (darts, pid)).fetchone()
                    if row:
                        with_set(row)
                rest.append(record)
        return {"cursor": taken[-1][0] if limit is not None and taken else _clock(c),
                "more": len(taken) < len(found), "records": [*pairs, *players.values(), *sets.values(), *boards.values(), *rest]}


def holder_name(holder_id: int) -> str | None:
    """The holder's name as synced: not the suffixed one a clash here may have given them."""
    with db.connect() as c:
        row = c.execute("SELECT name, synced_name FROM players WHERE id = ?", (holder_id,)).fetchone()
        return row and (row["synced_name"] or row["name"])


def first_name(record: dict, holder_id: int):
    """The first round after a holder is chosen, given the account's name record: the holder
    here takes that name, unless it is the default one, when the name here is to go up."""
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        mine = c.execute("SELECT name, synced_name, name_rev FROM players WHERE id = ?", (holder_id,)).fetchone()
        if record["name"] == DEFAULT_NAME and (mine["synced_name"] or mine["name"]) != DEFAULT_NAME:
            c.execute("UPDATE players SET name_rev = ?, chg = ? WHERE id = ?",
                      (max(mine["name_rev"], int(record["rev"])) + 1, db._tick(c), holder_id))
        else:
            _apply_name(c, record, holder_id, take=True)


def _settings(c) -> dict:
    """The app's settings (one JSON blob): flags, careers and careerResets are by player id (as text)."""
    row = c.execute("SELECT value FROM settings WHERE key = 'settings'").fetchone()
    value = json.loads(row[0]) if row else None
    return value if isinstance(value, dict) else {}


def _entry(settings: dict, part: str, pid: int):
    """A player's flag (part "flags"), career or career reset in the settings; None if none."""
    found = settings.get(part)
    return found.get(str(pid)) if isinstance(found, dict) else None


def _set_entry(settings: dict, part: str, pid: int, value):
    """Give the player that entry (None: take it away), in the settings given."""
    if not isinstance(settings.get(part), dict):
        if value is None:
            return
        settings[part] = {}
    if value is None:
        settings[part].pop(str(pid), None)
    else:
        settings[part][str(pid)] = value


def _put_settings(c, settings: dict):
    c.execute("INSERT INTO settings (key, value) VALUES ('settings', ?) "
              "ON CONFLICT(key) DO UPDATE SET value = excluded.value", (json.dumps(settings),))
    db.bump_settings_rev(c)  # a browser holding the rev from before this is refused (409) on its next save


def _canon(value) -> str:
    return json.dumps(value, sort_keys=True)


def _careers(mine, mine_reset, theirs, theirs_reset):
    """Two copies of a player's career and reset put together as web/sync.js (mergeCareers) does: the
    reset is the later one, the career the one saved last (at a tie the greater contents, so that both
    sides end up with the same), and a career saved at or before the reset is gone."""
    resets = [x for x in (mine_reset, theirs_reset) if x is not None]
    reset = max(resets) if resets else None
    pick = mine if not theirs else theirs if not mine else \
        theirs if ((theirs.get("saved") or 0), _canon(theirs)) > ((mine.get("saved") or 0), _canon(mine)) else mine
    if pick and (pick.get("saved") or 0) <= (reset if reset is not None else -1):
        pick = None
    return pick, reset


def _player_record(r, holder_id: int, settings: dict) -> dict:
    return {"kind": "player", "id": r["uid"], **({"holder": True} if r["id"] == holder_id else {}),
            "name": r["synced_name"] or r["name"], "name_rev": r["name_rev"], "created": r["created"],
            "rev": r["rev"], "archived": bool(r["archived"]), "bot": r["bot"],
            "flag": _entry(settings, "flags", r["id"]), "career": _entry(settings, "careers", r["id"]),
            "career_reset": _entry(settings, "careerResets", r["id"])}


def _set_record(r, owner: str) -> dict:
    return {"kind": "darts", "id": r["id"], "player": owner, "rev": r["rev"], "name": r["name"], "grams": r["grams"],
            "created": r["created"], "retired": bool(r["retired"]),
            "details": json.loads(r["details"]) if r["details"] else None}


def _board_record(r) -> dict:
    return {"kind": "board", "rev": r["rev"], **db._board(r)}


def _map_ids(data: dict, change) -> dict:
    """A tournament's bracket with every player id (entrants, and who is in or won each match) put through
    `change`; 'bye', None and the rest stay (web/tournament.js, remapIds)."""
    return {**data,
            "entrants": [{**e, "id": change(e["id"])} if "id" in e else e for e in data["entrants"]],
            "slots": [{**s, **{k: change(s[k]) for k in ("a", "b", "winner") if k in s}} for s in data["slots"]]}


def _tournament_record(r, uid_of) -> dict:
    ids = lambda v: uid_of(v) if type(v) is int else v
    return {"kind": "tournament", "id": r["id"], "seq": r["seq"], "name": r["name"],
            "data": _map_ids(json.loads(r["data"]), ids), "created": r["created"], "finished": r["finished"],
            "abandoned": bool(r["abandoned"]), "winner": ids(r["winner_id"])}


def _match_record(c, m, hidden: set) -> dict:
    players = c.execute(
        "SELECT mp.player_id, mp.darts, p.uid FROM match_players mp JOIN players p ON p.id = mp.player_id "
        "WHERE mp.match_id = ? ORDER BY mp.position", (m["id"],)).fetchall()
    ids = [p["player_id"] for p in players]
    seats, others, seated = [], 0, []
    for p in players:
        if p["player_id"] in hidden:  # someone only this side knows: a seat number, nothing more
            others += 1
            seats.append({"standin": others})
        else:
            seats.append({"player": p["uid"], "darts": p["darts"]})
            seated.append((p["player_id"], p["darts"]))
    throws = c.execute("SELECT * FROM throws WHERE match_id = ? ORDER BY id", (m["id"],)).fetchall()
    return {
        "kind": "match", "id": m["id"], "seq": m["seq"], "board": m["board"], "board_rev": m["board_rev"], "game_id": m["game_id"], "game_name": m["game_name"],
        "opts": {k: v for k, v in json.loads(m["opts"]).items() if k not in PRIVATE_OPTS},
        "log": json.loads(m["log"]), "started": m["started"], "finished": m["finished"], "duration": m["duration"],
        "paused_ms": m["paused_ms"],
        "winner": ids.index(m["winner_id"]) if m["winner_id"] in ids else None,
        "seats": seats, "_seated": seated,  # (_seated is taken off again by changes_since)
        "throws": [{"seat": ids.index(t["player_id"]), "round": t["round"], "seg": t["seg"], "mult": t["mult"],
                    "x": t["x"], "y": t["y"], "src": t["src"], "bust": bool(t["bust"]), "ts": t["ts"]}
                   for t in throws if t["player_id"] in ids],
    }


# The order records are taken in (the rest: as given). Each kind is handled in one place, _KINDS.
_FIRST = ("pair", "player", "darts", "board")


def apply_changes(records: list, holder_id: int, link_id: str) -> dict:
    """Take in another database's records (see changes_since) for the holder here:
    {"applied", "skipped"}. All or nothing; a record already held, or older than
    what is here, is skipped. link_id names the link, and with it its stand-ins and shared ids."""
    applied = skipped = 0
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")  # nothing is saved between a check and its write
        if not c.execute("SELECT 1 FROM players WHERE id = ?", (holder_id,)).fetchone():
            raise db.Invalid("unknown player id")
        for r in sorted(records, key=lambda r: _FIRST.index(r["kind"]) if r["kind"] in _FIRST else len(_FIRST)):
            handler = _KINDS.get(r["kind"])
            done = handler(c, r, holder_id, link_id) if handler else False  # (a kind from a newer version: skipped)
            applied += done
            skipped += not done
    return {"applied": applied, "skipped": skipped}


def join(pairs: list, link_id: str) -> int:
    """Pairs confirmed at the linking step, [(uid here, uid there), ...]: each is one player, and
    is kept so (and sent on, so the other side makes the same). Returns how many changed anything."""
    with db.connect() as c:
        c.execute("BEGIN IMMEDIATE")
        return sum(_pair(c, link_id, mine, theirs) for mine, theirs in pairs)


def _local(c, link_id: str, uid: str):
    """The id here of the player the shared id `uid` stands for: by this link's ids, then another link's
    (a link made again keeps its pairs), then the player whose own id it is. None: nobody yet."""
    row = c.execute("SELECT s.player_id FROM sync_ids s JOIN players p ON p.id = s.player_id WHERE s.uid = ? "
                    "ORDER BY s.link = ? DESC, s.chg DESC, s.link", (uid, link_id)).fetchone()
    if row:
        return row[0]
    row = c.execute("SELECT id FROM players WHERE uid = ?", (uid,)).fetchone()
    return row and row[0]


def _known(c, link_id: str, uid: str) -> int:
    pid = _local(c, link_id, uid)
    if pid is None:
        raise db.Invalid("unknown player id")
    return pid


def _link(c, link_id: str, uid: str, player_id: int, chg: int):
    """This link's shared id `uid` stands for a player here (chg 0: not a pair, nothing to tell)."""
    c.execute("INSERT INTO sync_ids (link, uid, player_id, chg) VALUES (?, ?, ?, ?) "
              "ON CONFLICT(link, uid) DO UPDATE SET player_id = excluded.player_id, chg = excluded.chg",
              (link_id, uid, player_id, chg))


def _pair(c, link_id: str, mine: str, theirs: str, holder_id: int | None = None) -> bool:
    """`mine` (a player here) and `theirs` (a shared id of the other side's) are the same person."""
    here = c.execute("SELECT id FROM players WHERE uid = ?", (mine,)).fetchone()
    if not here or mine == theirs:
        return False
    other = _local(c, link_id, theirs)
    if other is None:
        _link(c, link_id, theirs, here[0], db._tick(c))
        return True
    if other == here[0] or other == holder_id:
        return False
    if c.execute("SELECT uid FROM players WHERE id = ?", (other,)).fetchone()[0] != theirs:
        return False  # already one of someone else here
    _join(c, here[0], other)
    _link(c, link_id, theirs, here[0], db._tick(c))
    return True


def _rev_part(archived, bot, flag=None) -> str:
    """What a player's rev stands for (removed or not, computer level, flag), as one string,
    the same on both sides, to settle a tie."""
    return json.dumps([bool(archived), bot, flag], sort_keys=True)


def _join(c, keep: int, gone: int):
    """Two players that are one: everything of `gone` goes to `keep`, the greater name and rev part
    win, and `gone` is no more. Each game stays one row, so counts stay right."""
    g = c.execute("SELECT * FROM players WHERE id = ?", (gone,)).fetchone()
    k = c.execute("SELECT * FROM players WHERE id = ?", (keep,)).fetchone()
    settings = _settings(c)
    gf, kf = _entry(settings, "flags", gone), _entry(settings, "flags", keep)
    for sql in ("UPDATE match_players SET player_id = ? WHERE player_id = ?", "UPDATE throws SET player_id = ? WHERE player_id = ?",
                "UPDATE matches SET winner_id = ? WHERE winner_id = ?", "UPDATE dart_sets SET player_id = ? WHERE player_id = ?",
                "UPDATE tournaments SET winner_id = ? WHERE winner_id = ?", "UPDATE sync_ids SET player_id = ? WHERE player_id = ?"):
        c.execute(sql, (keep, gone))
    c.execute("DELETE FROM players WHERE id = ?", (gone,))
    for t in c.execute("SELECT id, data FROM tournaments").fetchall():  # (the bracket's ids too)
        data = json.loads(t["data"])
        moved = _map_ids(data, lambda v: keep if type(v) is int and v == gone else v)
        if moved != data:
            c.execute("UPDATE tournaments SET data = ? WHERE id = ?", (json.dumps(moved), t["id"]))
    if (g["name_rev"], g["synced_name"] or g["name"]) > (k["name_rev"], k["synced_name"] or k["name"]):
        name = g["synced_name"] or g["name"]
        local = db._free_name(c, name, keep)
        c.execute("UPDATE players SET name = ?, synced_name = ?, name_rev = ? WHERE id = ?",
                  (local, name if local != name else None, g["name_rev"], keep))
    flag, rev = kf, k["rev"]
    if (g["rev"], _rev_part(g["archived"], g["bot"], gf)) > (k["rev"], _rev_part(k["archived"], k["bot"], kf)):
        c.execute("UPDATE players SET archived = ?, bot = ?, rev = ? WHERE id = ?", (g["archived"], g["bot"], g["rev"], keep))
        flag, rev = gf, g["rev"]
    elif kf is None and gf is not None:  # a flag keep has none of moves to it, and is told as a change
        flag, rev = gf, max(k["rev"], g["rev"]) + 1
        c.execute("UPDATE players SET rev = ? WHERE id = ?", (rev, keep))
    career, reset = _careers(_entry(settings, "careers", keep), _entry(settings, "careerResets", keep),
                             _entry(settings, "careers", gone), _entry(settings, "careerResets", gone))
    for part, value in (("flags", flag), ("careers", career), ("careerResets", reset)):
        _set_entry(settings, part, keep, value)
        _set_entry(settings, part, gone, None)
    if settings or c.execute("SELECT 1 FROM settings WHERE key = 'settings'").fetchone():
        _put_settings(c, settings)
    c.execute("UPDATE players SET chg = ? WHERE id = ?", (db._tick(c), keep))


def _apply_pair(c, r: dict, holder_id: int, link_id: str) -> bool:
    # the sender's "mine" is theirs to us, and "theirs" is who we are
    return _pair(c, link_id, r["theirs"], r["mine"], holder_id)


def _apply_player(c, r: dict, holder_id: int, link_id: str) -> bool:
    uid, done = r["id"], False
    if r.get("holder"):  # their holder is ours, unless this link has said otherwise
        if not c.execute("SELECT 1 FROM sync_ids WHERE link = ? AND (uid = ? OR player_id = ?)",
                         (link_id, uid, holder_id)).fetchone():
            same = c.execute("SELECT id FROM players WHERE uid = ?", (uid,)).fetchone()
            if same and same[0] != holder_id:
                _join(c, holder_id, same[0])
            _link(c, link_id, uid, holder_id, 0)
    pid = _local(c, link_id, uid)
    if pid is None:
        name = db._clean_name(r["name"])
        local = db._free_name(c, name, 0)
        pid = c.execute(
            "INSERT INTO players (name, synced_name, name_rev, created, archived, bot, rev, uid, chg) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (local, name if local != name else None, int(r["name_rev"]), int(r["created"]), int(bool(r["archived"])),
             r["bot"], int(r["rev"]), uid, db._tick(c))).lastrowid
        _link(c, link_id, uid, pid, 0)
        _apply_settings(c, r, pid, True)
        return True
    if pid != holder_id:  # (the holder's name is the name record's, and first_name's)
        done = _apply_name(c, {"name": r["name"], "rev": r["name_rev"]}, pid)
    mine = c.execute("SELECT archived, bot, rev FROM players WHERE id = ?", (pid,)).fetchone()
    flag = _entry(_settings(c), "flags", pid)
    if (int(r["rev"]), _rev_part(r["archived"], r["bot"], r.get("flag"))) > (mine["rev"], _rev_part(mine["archived"], mine["bot"], flag)):
        c.execute("UPDATE players SET archived = ?, bot = ?, rev = ?, chg = ? WHERE id = ?",
                  (int(bool(r["archived"])), r["bot"], int(r["rev"]), db._tick(c), pid))
        done = True
        _apply_settings(c, r, pid, True)
    else:
        done = _apply_settings(c, r, pid, False) or done
    return done


def _apply_settings(c, r: dict, pid: int, with_flag: bool) -> bool:
    """A player's flag (when theirs counts: with_flag) and career come in, written in the settings under the
    id here (the rev is the record's, not bumped here). Whether anything changed; a career change is told on."""
    settings = _settings(c)
    before = _canon(settings)
    if with_flag:
        _set_entry(settings, "flags", pid, r.get("flag"))
    career, reset = _careers(_entry(settings, "careers", pid), _entry(settings, "careerResets", pid),
                             r.get("career"), r.get("career_reset"))
    _set_entry(settings, "careers", pid, career)
    _set_entry(settings, "careerResets", pid, reset)
    if _canon(settings) == before:
        return False
    _put_settings(c, settings)
    c.execute("UPDATE players SET chg = ? WHERE id = ?", (db._tick(c), pid))
    return True


def _apply_name(c, r: dict, holder_id: int, take: bool = False) -> bool:
    """The higher rev wins; at the same rev the greater name. take: whatever the revs, theirs.
    Players are never merged: if another here has the name, the holder gets a suffixed one."""
    name, rev = db._clean_name(r["name"]), int(r["rev"])
    old = c.execute("SELECT name, synced_name, name_rev FROM players WHERE id = ?", (holder_id,)).fetchone()
    theirs, mine = (rev, name), (old["name_rev"], old["synced_name"] or old["name"])
    if theirs == mine or (not take and theirs < mine):
        return False
    local = db._free_name(c, name, holder_id)
    c.execute("UPDATE players SET name = ?, synced_name = ?, name_rev = ?, chg = ? WHERE id = ?",
              (local, name if local != name else None, rev, db._tick(c), holder_id))
    return True


def _content(name, grams, retired, details) -> str:
    """A set's contents as one string, the same on both sides, to settle a tie."""
    return json.dumps([name, None if grams is None else float(grams), bool(retired), details], sort_keys=True)


def _apply_set(c, r: dict, holder_id: int, link_id: str) -> bool:
    """The higher rev wins; at the same rev (both sides edited it) the greater contents,
    so that both end up with the same. A set stays with the player it was made for."""
    owner = _known(c, link_id, r["player"])
    name, grams = db._clean_set(r["id"], r)
    details = db.clean_details(r["details"])
    old = c.execute("SELECT * FROM dart_sets WHERE id = ?", (r["id"],)).fetchone()
    if old:
        mine = _content(old["name"], old["grams"], old["retired"],
                        json.loads(old["details"]) if old["details"] else None)
        if old["player_id"] != owner or (r["rev"], _content(name, grams, r["retired"], details)) <= (old["rev"], mine):
            return False
    c.execute(
        "INSERT INTO dart_sets (id, player_id, name, grams, created, retired, details, rev, chg) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET name = excluded.name, grams = excluded.grams, retired = excluded.retired, "
        "details = excluded.details, rev = excluded.rev, chg = excluded.chg",
        (r["id"], owner, name, grams, int(r["created"]), int(bool(r["retired"])),
         json.dumps(details) if details else None, int(r["rev"]), db._tick(c)))
    return True


def _standin(c, link_id: str, n: int, bot: int | None) -> int:
    """The id of this link's stand-in number n (a computer player: one per level), made if need be."""
    key = f"{link_id}|{n}|{bot or 0}"
    row = c.execute("SELECT id FROM players WHERE standin = ?", (key,)).fetchone()
    if row:
        return row["id"]
    return c.execute("INSERT INTO players (name, created, archived, bot, standin) VALUES (?, ?, 1, ?, ?)",
                     (f"{db.STANDIN_NAME}{link_id}~{n}~{bot or 0}", db.now_ms(), bot or None, key)).lastrowid


def _apply_match(c, r: dict, holder_id: int, link_id: str) -> bool:
    # (the board a game was on has its own number: it comes in even when the rest is older than what is here)
    return _apply_match_part(c, r, holder_id, link_id) | _apply_match_board(c, r)


def _apply_match_board(c, r: dict) -> bool:
    """The match is on the board with the greater (board_rev, board id), as it is on both sides; a board not
    here is none. Whether anything changed."""
    row = c.execute("SELECT board, board_rev FROM matches WHERE id = ?", (r["id"],)).fetchone()
    if not row or "board_rev" not in r or (int(r["board_rev"]), r.get("board") or "") <= (row["board_rev"], row["board"] or ""):
        return False
    board = r.get("board") if c.execute("SELECT 1 FROM boards WHERE id = ?", (r.get("board"),)).fetchone() else None
    if (board, int(r["board_rev"])) == (row["board"], row["board_rev"]):
        return False
    c.execute("UPDATE matches SET board = ?, board_rev = ?, chg = ? WHERE id = ?", (board, int(r["board_rev"]), db._tick(c), r["id"]))
    return True


def _apply_match_part(c, r: dict, holder_id: int, link_id: str) -> bool:
    # Checked before any stand-in is made, so a skipped record leaves nothing behind.
    if db._stale(c, r["id"], r["seq"]):
        return False
    local = db._seated(c, r["id"])
    local_darts = [row["darts"] for row in c.execute(
        "SELECT darts FROM match_players WHERE match_id = ? ORDER BY position", (r["id"],))]
    ids = [_known(c, link_id, s["player"]) if "player" in s else None for s in r["seats"]]
    darts = [s.get("darts") if "player" in s else None for s in r["seats"]]  # (kept by _put_match only if it is theirs)
    for i, seat in enumerate(r["seats"]):
        if ids[i] is not None:
            continue
        # A match already here keeps who was in that place (at home, a real player), and their darts.
        if i < len(local) and local[i] not in ids:
            ids[i], darts[i] = local[i], local_darts[i]
        else:
            ids[i] = _standin(c, link_id, int(seat["standin"]), None)
    opts = dict(r["opts"] or {})
    row = c.execute("SELECT opts FROM matches WHERE id = ?", (r["id"],)).fetchone()
    if row:  # what was left out on the way (an online room's names) stays as it was here
        opts.update({k: v for k, v in json.loads(row["opts"]).items() if k in PRIVATE_OPTS})
    return db._put_match(c, r["id"], {
        **{k: r[k] for k in ("seq", "game_id", "game_name", "log", "started", "winner", "finished", "duration")},
        "paused_ms": r.get("paused_ms", 0),
        "opts": opts, "players": ids, "darts": darts,
        "throws": [{**t, "player": t["seat"]} for t in r["throws"]],
    }, synced=True)


def _apply_board(c, r: dict, holder_id: int, link_id: str) -> bool:
    """Higher rev wins, at the same rev the greater contents, unless the board was removed at that rev or
    later. Written as it is (the board on the wall here is not taken down: theirs says what it is)."""
    if c.execute("SELECT 1 FROM tombstones WHERE id = ? AND what = 'board' AND seq >= ?", (r["id"], r["rev"])).fetchone():
        return False
    details = db.clean_board({k: r.get(k) for k in ("brand", "model", "bought", "notes")}) or {}
    rots = db.clean_rotations(r.get("rotations"))
    rot_json = json.dumps(rots) if rots else None
    wear_limit = db.clean_wear_limit(r.get("wear_limit"))
    fields = (details.get("brand"), details.get("model"), details.get("bought"), details.get("notes"), r["up"], r["down"],
              int(r["down"] is not None and bool(r.get("retired"))), rot_json, wear_limit)
    old = c.execute("SELECT brand, model, bought, notes, up, down, retired, rotations, wear_limit, rev FROM boards WHERE id = ?", (r["id"],)).fetchone()
    if old and (int(r["rev"]), _canon(fields)) <= (old["rev"], _canon(list(old)[:-1])):
        return False
    c.execute(
        "INSERT INTO boards (id, brand, model, bought, notes, up, down, retired, rotations, wear_limit, created, rev, chg) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT(id) DO UPDATE SET brand = excluded.brand, model = excluded.model, bought = excluded.bought, "
        "notes = excluded.notes, up = excluded.up, down = excluded.down, retired = excluded.retired, "
        "rotations = excluded.rotations, wear_limit = excluded.wear_limit, rev = excluded.rev, chg = excluded.chg",
        (r["id"], *fields, int(r["created"]), int(r["rev"]), db._tick(c)))
    return True


def _apply_tournament(c, r: dict, holder_id: int, link_id: str) -> bool:
    ids = lambda v: _known(c, link_id, v) if isinstance(v, str) and v != "bye" else v
    if not isinstance(r["data"], dict) or not all(isinstance(r["data"].get(k), list) for k in ("entrants", "slots")):
        raise db.Invalid("a tournament needs its players and its matches")
    return db._put_tournament(c, r["id"], {
        **{k: r[k] for k in ("seq", "name", "created", "finished", "abandoned")},
        "data": _map_ids(r["data"], ids), "winner": None if r["winner"] is None else _known(c, link_id, r["winner"])})


def _apply_gone_board(c, r: dict) -> bool:
    """A board removed there goes here too, unless it was changed here since (a later rev) or games here
    are on it: then it stays, a rev up and told again (with those games), so it comes back to them."""
    board = c.execute("SELECT rev FROM boards WHERE id = ?", (r["id"],)).fetchone()
    if board is None:
        return db._bury_board(c, r["id"], r["seq"])
    if board["rev"] > r["seq"]:
        return False
    used = [m["id"] for m in c.execute("SELECT id FROM matches WHERE board = ?", (r["id"],))]
    if used:
        c.execute("UPDATE boards SET rev = ?, chg = ? WHERE id = ?", (r["seq"] + 1, db._tick(c), r["id"]))
        for match_id in used:
            c.execute("UPDATE matches SET chg = ? WHERE id = ?", (db._tick(c), match_id))
        return True
    c.execute("DELETE FROM boards WHERE id = ?", (r["id"],))
    db._bury_board(c, r["id"], r["seq"])
    return True


def _apply_gone(c, r: dict, holder_id: int, link_id: str) -> bool:
    if r.get("what") == "board":
        return _apply_gone_board(c, r)
    ids = db._seated(c, r["id"])
    dropped = c.execute("SELECT 1 FROM matches WHERE id = ? AND seq <= ?", (r["id"], r["seq"])).fetchone() is not None
    if dropped:
        db._drop_match(c, r["id"])
    return db._bury(c, r["id"], r["seq"], ids) or dropped


def _apply_name_record(c, r: dict, holder_id: int, link_id: str) -> bool:
    return _apply_name(c, r, holder_id)


# Every kind of record, and what takes it in: (c, record, holder_id, link_id) -> whether it changed anything.
_KINDS = {"pair": _apply_pair, "player": _apply_player, "darts": _apply_set, "match": _apply_match,
          "board": _apply_board, "tournament": _apply_tournament, "gone": _apply_gone, "name": _apply_name_record}
