# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The hosted version's own records: who has an account, and who is signed in.

One file, <folder>/host.db. Each account's players, games and stats are not
here but in a database of its own, <folder>/accounts/<account id>/darts.db
(see db.py), so deleting an account is deleting its folder.

About a person this keeps Google's or Apple's number for their account
("sub"), or for someone who signs in by email a fingerprint of the address
(email_sub), a nickname (their first name until they change it), and some
times. Not their email address.

A desktop app whose owner agreed to share without an account (share.py) is an
account too, an "install": its sub is "install:" and a fingerprint of the
token the app sends with, its nickname "Desktop app" and four characters. So
its games, reports and feedback are kept, shown and deleted like anyone's.
Nobody can sign in to one.
"""
import hashlib
import json
import re
import secrets
import shutil
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from . import db, insight

SESSION_MS = 90 * 24 * 3600 * 1000  # signed in for 90 days
NICKNAME_MAX = 24
ACCOUNT_ID = re.compile(r"^[0-9a-f]{16}$")
CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # none that look alike (0 O, 1 I L)
CODE_MS = 10 * 60 * 1000  # a pairing code works for ten minutes
EMAIL_MS = 15 * 60 * 1000  # so does the code in a sign-in email, with a little longer for the post
EMAIL_AGAIN_MS = 60 * 1000  # one email a minute to an address
EMAIL_TRIES = 5  # wrong codes before a new email is needed
APP_EVENTS = ("open", "correction", "calibrated", "report", "asked", "phone-check", "phone-game")
# what an app may record; the rest is the host's to say. From the phone camera: "asked" (it asked which bed),
# "phone-check" (the board was found but looked too dark, small or steep), "phone-game" (a game it scored darts in).
EVENTS_AT_ONCE, DETAIL_MAX, FEEDBACK_MAX = 50, 2000, 2000
REPORT_ROOM = 2**30  # bytes of problem reports kept per account
INSTALL_REPORT_ROOM = 400 * 2**20  # ...per install, which anyone can make without signing in; was 200 MB, before reports grew
INSTALLS_REPORT_ROOM = 4 * 2**30   # ...and for all the installs together
INSTALLS_A_DAY = 200  # new installs in any 24 hours
DAY_MS = 24 * 3600 * 1000
REPORT_ID = re.compile(r"^[\w-]+$")
ROOM_ID = re.compile(r"^[0-9a-f]{16}$")
ROOM_LOG_MAX = 64 * 1024
ROOM_OPTS_MAX = 8 * 1024
ROOM_IDLE_MS = 30 * 60 * 1000
ROOM_RETENTION_MS = 7 * 24 * 3600 * 1000
ACTIVE_ROOM_STATUSES = ("lobby", "playing", "confirming")
_UNSET = object()

SCHEMA = """
CREATE TABLE IF NOT EXISTS download_counts (
  day INTEGER NOT NULL, platform TEXT NOT NULL, requests INTEGER NOT NULL,
  PRIMARY KEY(day, platform)
);
CREATE TABLE IF NOT EXISTS accounts (
  id        TEXT PRIMARY KEY,            -- 16 random hex characters; also its folder's name
  sub       TEXT NOT NULL UNIQUE,        -- Google's number for the person's account, "apple:" and Apple's, or email_sub()
  nickname  TEXT NOT NULL,
  created   INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  agreed    INTEGER NOT NULL,            -- when they signed up, which is when they agreed
  admin     INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,           -- SHA-256 of the cookie; the cookie itself is not kept
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires    INTEGER NOT NULL
);
-- The computer a person's cameras are plugged into ("helper"), one per account.
CREATE TABLE IF NOT EXISTS helpers (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,       -- SHA-256 of the token the helper connects with
  platform   TEXT,                       -- what it last said about itself
  version    TEXT,
  cameras    INTEGER,
  calibrated INTEGER,
  last_seen  INTEGER NOT NULL,
  holder     INTEGER                     -- the player in the account's games that account sync is about
);
-- A helper being paired: it shows the code, the person types it when signed in.
CREATE TABLE IF NOT EXISTS pair_codes (
  code        TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,             -- proves which helper asked for the code
  expires     INTEGER NOT NULL,
  account_id  TEXT REFERENCES accounts(id) ON DELETE CASCADE  -- set once the code has been typed
);
-- Someone signing in by email: the code and link they were sent. One per address.
CREATE TABLE IF NOT EXISTS email_codes (
  sub        TEXT PRIMARY KEY,           -- email_sub() of the address
  code_hash  TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,       -- the link's
  admin      INTEGER NOT NULL,           -- the address is one of the admins' (the address itself is not kept)
  sent       INTEGER NOT NULL,
  expires    INTEGER NOT NULL,
  tries      INTEGER NOT NULL DEFAULT 0  -- wrong codes typed
);
-- What the trial is for: how the app is used, what people say, what went wrong.
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ts         INTEGER NOT NULL,
  kind       TEXT NOT NULL,
  detail     TEXT NOT NULL                -- JSON
);
CREATE INDEX IF NOT EXISTS events_account ON events(account_id, kind);
CREATE INDEX IF NOT EXISTS events_kind ON events(kind, account_id);
CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  ts         INTEGER NOT NULL,
  text       TEXT NOT NULL,
  detail     TEXT NOT NULL                -- JSON: the app and set-up it came from
);
-- Problem reports sent up by helpers. The files are in <folder>/reports/<account>/<id>/.
CREATE TABLE IF NOT EXISTS reports (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  id         TEXT NOT NULL,
  ts         INTEGER NOT NULL,
  bytes      INTEGER NOT NULL,
  expected   TEXT NOT NULL DEFAULT '',    -- what the person says it should have been
  note       TEXT NOT NULL DEFAULT '',
  summary    TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (account_id, id)
);
-- A game finished on the website by someone not signed in. Only these: nothing of who, or where from.
CREATE TABLE IF NOT EXISTS guest_games (
  id         INTEGER PRIMARY KEY,
  ts         INTEGER NOT NULL,
  game       TEXT NOT NULL,              -- the game's id in the app ("x01")
  legs       INTEGER NOT NULL,
  darts      INTEGER NOT NULL
);
-- Online play rooms: one row per room, kept while active and for 7 days after it ends.
CREATE TABLE IF NOT EXISTS online_matches (
  id                   TEXT PRIMARY KEY,     -- 16-hex
  code                 TEXT UNIQUE,          -- 6-char CODE_LETTERS (NULL once finished/abandoned)
  host_id              TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status               TEXT NOT NULL,        -- 'lobby' | 'playing' | 'confirming' | 'finished' | 'abandoned' | 'disputed'
  game_id              TEXT NOT NULL,
  opts_json            TEXT NOT NULL,        -- JSON object (max 8 KB; includes locked seed at start)
  seats_json           TEXT NOT NULL,        -- [{seat, controllerAccountId, displayName, isGuest, inputMode, ready, connected}]
  log_json             TEXT NOT NULL,        -- engine.js log array (max 64 KB)
  seq                  INTEGER NOT NULL DEFAULT 0,
  turn_seat            INTEGER NOT NULL DEFAULT 0,
  winner_seat          INTEGER,              -- NULL if void/coop/in-progress
  synced_accounts_json TEXT NOT NULL DEFAULT '[]',
  created              INTEGER NOT NULL,
  updated              INTEGER NOT NULL,
  recorded             INTEGER NOT NULL DEFAULT 0  -- 1 once account_profiles/online_wins counted this room
);
CREATE INDEX IF NOT EXISTS online_matches_status ON online_matches(status, updated);
CREATE INDEX IF NOT EXISTS online_matches_host ON online_matches(host_id, status);
-- Online reputation survives the seven-day room retention window.
CREATE TABLE IF NOT EXISTS account_profiles (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  matches_done INTEGER NOT NULL DEFAULT 0,
  matches_dnf INTEGER NOT NULL DEFAULT 0,
  camera_matches INTEGER NOT NULL DEFAULT 0,
  avg_3d REAL, turn_pace_s REAL, career_tier TEXT, zombie_wave INTEGER,
  updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS online_wins (
  winner TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  loser TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  wins INTEGER NOT NULL,
  PRIMARY KEY (winner, loser)
);
CREATE TABLE IF NOT EXISTS room_legs (
  room_id TEXT REFERENCES online_matches(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  events INTEGER NOT NULL,
  digest TEXT NOT NULL,
  PRIMARY KEY (room_id, account_id)
);
-- Rotatable 6-char friend codes (zero email/sub exposure).
CREATE TABLE IF NOT EXISTS friend_codes (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  code       TEXT NOT NULL UNIQUE            -- 6-char CODE_LETTERS, rotatable
);
-- Friendships & block controls: invariant a_id < b_id.
CREATE TABLE IF NOT EXISTS friendships (
  a_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  requester_id TEXT NOT NULL,                -- who sent the request, or who initiated the block
  status       TEXT NOT NULL,                -- 'pending' | 'accepted' | 'blocked'
  updated      INTEGER NOT NULL,
  PRIMARY KEY (a_id, b_id)
);
CREATE INDEX IF NOT EXISTS friendships_a ON friendships(a_id, status);
CREATE INDEX IF NOT EXISTS friendships_b ON friendships(b_id, status);
"""


def clean_nickname(text: str) -> str:
    name = " ".join(text.split())[:NICKNAME_MAX].strip()
    if not name:
        raise ValueError("Choose a nickname.")
    return name


def clean_email(text: str) -> str:
    """An email address as someone typed it, or ValueError if it can't be one."""
    address = text.strip().lower()
    if len(address) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s.]+", address):
        raise ValueError("That doesn't look like an email address.")
    return address


def email_sub(address: str) -> str:
    """What stands for an email address in accounts.sub: a fingerprint that is
    the same every time for the same address, from which it cannot be read back."""
    return "email:" + _hash("dartssam-email:" + clean_email(address))


def clean_code(text: str) -> str:
    """A pairing code as someone typed it."""
    return "".join(ch for ch in text.upper() if ch.isalnum())


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _account(row) -> dict | None:
    return row and {"id": row["id"], "nickname": row["nickname"], "admin": bool(row["admin"]), "created": row["created"]}



# What an app says of itself (a helper's or an install's hello) is only kept as these.
def _number(v):
    return v if isinstance(v, int) and not isinstance(v, bool) and 0 <= v < 100 else None


def _text(v):
    return str(v)[:40] if isinstance(v, str) else None

def device_type(agent, touch=False):
    """Coarse browser hints only. No stable identifier or model lookup."""
    ua = agent.lower() if isinstance(agent, str) else ""
    if any(word in ua for word in ("bot", "crawler", "spider")):
        return "Unknown"
    if "ipad" in ua or "tablet" in ua or "kindle" in ua or ("macintosh" in ua and touch):
        return "Tablet"
    if any(word in ua for word in ("iphone", "ipod", "windows phone", "mobile")):
        return "Phone"
    if "android" in ua:
        return "Tablet" if "tv" not in ua else "Unknown"
    if any(word in ua for word in ("windows nt", "macintosh", "x11", "cros")):
        return "Computer"
    return "Unknown"


class Store:
    def __init__(self, folder: Path):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        self._prepared: set[Path] = set()  # account files brought up to date since this started
        self._played_cache: dict[Path, tuple[tuple, tuple]] = {}  # path -> (sig, (all_g, all_d, max_f, max_t))
        with self.connect() as c:
            c.execute("PRAGMA journal_mode = WAL")
            c.executescript(SCHEMA)
            if "holder" not in [r["name"] for r in c.execute("PRAGMA table_info(helpers)")]:
                c.execute("ALTER TABLE helpers ADD COLUMN holder INTEGER")
            if "recorded" not in [r["name"] for r in c.execute("PRAGMA table_info(online_matches)")]:
                c.execute("ALTER TABLE online_matches ADD COLUMN recorded INTEGER NOT NULL DEFAULT 0")

    @contextmanager
    def connect(self):
        c = sqlite3.connect(self.folder / "host.db", timeout=10)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys = ON")
        try:
            with c:  # commit on success, roll back on error
                yield c
        finally:
            c.close()

    # ---------- accounts ----------
    def account_by_sub(self, sub: str) -> dict | None:
        with self.connect() as c:
            return _account(c.execute("SELECT * FROM accounts WHERE sub = ?", (sub,)).fetchone())

    def create_account(self, sub: str, nickname: str, admin: bool) -> dict:
        now, account_id = db.now_ms(), secrets.token_hex(8)
        with self.connect() as c:
            c.execute("INSERT INTO accounts (id, sub, nickname, created, last_seen, agreed, admin) VALUES (?,?,?,?,?,?,?)",
                      (account_id, sub, clean_nickname(nickname), now, now, now, int(admin)))
        return self.account_by_sub(sub)

    def seen(self, account_id: str, admin: bool):
        with self.connect() as c:
            c.execute("UPDATE accounts SET last_seen = ?, admin = ? WHERE id = ?", (db.now_ms(), int(admin), account_id))

    def rename(self, account_id: str, nickname: str) -> dict:
        with self.connect() as c:
            c.execute("UPDATE accounts SET nickname = ? WHERE id = ?", (clean_nickname(nickname), account_id))
            return _account(c.execute("SELECT * FROM accounts WHERE id = ?", (account_id,)).fetchone())

    def existing_account_db(self, account_id: str) -> Path | None:
        """The account's database if it already exists on disk (brought up to date once), else None."""
        if not ACCOUNT_ID.match(account_id):
            raise ValueError("not an account id")
        path = self.folder / "accounts" / account_id / "darts.db"
        if not path.is_file():
            return None
        if path not in self._prepared:
            db.prepare(path)
            self._prepared.add(path)
        return path

    def account_db(self, account_id: str) -> Path:
        """The account's own database of players and games, made on first use.
        One made by an older version is brought up to date (new tables and
        columns) the first time it is used after a restart."""
        if not ACCOUNT_ID.match(account_id):
            raise ValueError("not an account id")
        path = self.folder / "accounts" / account_id / "darts.db"
        if path not in self._prepared:
            db.prepare(path)
            self._prepared.add(path)
        return path

    def delete_account(self, account_id: str):
        if not ACCOUNT_ID.match(account_id):
            raise ValueError("not an account id")
        with self.connect() as c:
            c.execute("DELETE FROM accounts WHERE id = ?", (account_id,))  # everything of its goes with it
        shutil.rmtree(self.folder / "accounts" / account_id, ignore_errors=True)
        shutil.rmtree(self.folder / "reports" / account_id, ignore_errors=True)

    def tally(self) -> dict:
        """What everyone here has played between them: darts thrown, games begun and accounts made.
        Three totals and nothing about anyone: the welcome page shows them. Guests' games count too."""
        darts = 0
        games: set = set()  # an online match sits in both players' accounts under one id
        for path in (self.folder / "accounts").glob("*/darts.db"):
            try:
                with db.at(path):
                    darts += db.total_darts()
                    with db.connect() as c:
                        games.update(r[0] for r in c.execute("SELECT id FROM matches"))
            except sqlite3.Error:
                continue  # an account being deleted as it is counted
        with self.connect() as c:
            users = c.execute("SELECT COUNT(*) FROM accounts").fetchone()[0]
            guests, thrown = c.execute("SELECT COUNT(*), COALESCE(SUM(darts), 0) FROM guest_games").fetchone()
        return {"darts": darts + thrown, "games": len(games) + guests, "users": users}

    def add_guest_game(self, game: str, legs: int, darts: int):
        with self.connect() as c:
            c.execute("INSERT INTO guest_games (ts, game, legs, darts) VALUES (?,?,?,?)", (db.now_ms(), game, legs, darts))

    def played(self, now_ms: int) -> dict:
        """Games finished and darts thrown, by the signed in and by guests, today (UTC), in the
        last 7 days and ever: {"signed_in"|"guests": {"today"|"week"|"all": (games, darts)}}.
        Darts are counted as in tally(); a dart with no time on it counts only in "all"."""
        today = now_ms - now_ms % 86_400_000
        week = now_ms - 7 * 86_400_000
        signed = {"today": [0, 0], "week": [0, 0], "all": [0, 0]}
        for path in (self.folder / "accounts").glob("*/darts.db"):
            sig = insight.db_sig(path)
            if sig is None:
                continue
            hit = self._played_cache.get(path)
            if hit is not None and hit[0] == sig:
                all_g, all_d, max_f, max_t = hit[1]
                if (max_f is None or max_f < week) and (max_t is None or max_t < week):
                    signed["all"][0] += all_g
                    signed["all"][1] += all_d
                    continue
            try:
                with db.at(path), db.connect() as c:
                    g_today, g_week, g_all, max_f = c.execute(
                        "SELECT COALESCE(SUM(finished >= ?), 0), COALESCE(SUM(finished >= ?), 0), "
                        "COALESCE(SUM(finished >= 0), 0), MAX(finished) FROM matches",
                        (today, week)).fetchone()
                    d_today, d_week, d_all, max_t = c.execute(
                        "SELECT COALESCE(SUM(ts >= ?), 0), COALESCE(SUM(ts >= ?), 0), "
                        "COUNT(*), MAX(ts) FROM throws WHERE COALESCE(src, '') NOT IN ('visit', 'bot')",
                        (today, week)).fetchone()
            except sqlite3.Error:
                continue  # an account being deleted as it is counted
            self._played_cache[path] = (sig, (g_all, d_all, max_f, max_t))
            signed["today"][0] += g_today
            signed["today"][1] += d_today
            signed["week"][0] += g_week
            signed["week"][1] += d_week
            signed["all"][0] += g_all
            signed["all"][1] += d_all
        with self.connect() as c:
            gt, gdt, gw, gdw, ga, gda = c.execute(
                "SELECT COALESCE(SUM(ts >= ?), 0), COALESCE(SUM(CASE WHEN ts >= ? THEN darts ELSE 0 END), 0), "
                "COALESCE(SUM(ts >= ?), 0), COALESCE(SUM(CASE WHEN ts >= ? THEN darts ELSE 0 END), 0), "
                "COALESCE(SUM(ts >= 0), 0), COALESCE(SUM(CASE WHEN ts >= 0 THEN darts ELSE 0 END), 0) "
                "FROM guest_games",
                (today, today, week, week)).fetchone()
        guests = {"today": (gt, gdt), "week": (gw, gdw), "all": (ga, gda)}
        return {"signed_in": {k: tuple(v) for k, v in signed.items()}, "guests": guests}

    def admin_people_data(self) -> dict:
        """All host.db data needed for /admin in one connection and a handful of bulk queries."""
        kinds = ("correction", "phone-game", "phone-check", "asked", "signup", "signin")
        with self.connect() as c:
            accounts = [{**_account(r), "last_seen": r["last_seen"]}
                        for r in c.execute("SELECT * FROM accounts ORDER BY last_seen DESC, created DESC")]
            helpers = {r["account_id"]: {k: r[k] for k in ("platform", "version", "cameras", "calibrated", "last_seen")}
                       for r in c.execute("SELECT account_id, platform, version, cameras, calibrated, last_seen FROM helpers")}
            counts = {(r["account_id"], r["kind"]): r["n"] for r in c.execute(
                f"SELECT account_id, kind, COUNT(*) AS n FROM events "
                f"WHERE kind IN ({','.join('?' * len(kinds))}) GROUP BY account_id, kind", kinds)}
            cal: dict[str, list[int]] = {}  # account_id -> [helper_calibrated, phone_found]
            for r in c.execute("SELECT account_id, detail FROM events WHERE kind = 'calibrated'"):
                detail = json.loads(r["detail"])
                if not detail.get("ok"):
                    continue
                pair = cal.setdefault(r["account_id"], [0, 0])
                pair[1 if detail.get("how") == "phone" else 0] += 1
            reports = {r["account_id"]: r["n"] for r in c.execute(
                "SELECT account_id, COUNT(*) AS n FROM reports GROUP BY account_id")}
        return {"accounts": accounts, "helpers": helpers, "counts": counts, "calibrated": cal, "reports": reports}

    def count_download(self, platform):
        with self.connect() as c:
            c.execute("""INSERT INTO download_counts VALUES (?, ?, 1)
                         ON CONFLICT(day, platform) DO UPDATE SET requests=requests+1""",
                      (db.now_ms() // DAY_MS, platform))

    def downloads(self):
        with self.connect() as c:
            return dict(c.execute("SELECT platform, SUM(requests) FROM download_counts GROUP BY platform ORDER BY platform"))

    def usage(self, now):
        """Separate anonymous desktop installs from people. Open events may arrive out of order."""
        with self.connect() as c:
            rows = c.execute("""
                SELECT a.id, a.sub LIKE 'install:%' AS install, h.account_id AS helper, h.platform,
                  (SELECT detail FROM events WHERE account_id=a.id AND kind='signup' LIMIT 1) AS signup,
                  (SELECT detail FROM events WHERE account_id=a.id AND kind='open' AND ts BETWEEN a.created AND ?
                   ORDER BY ts DESC, id DESC LIMIT 1) AS latest
                FROM accounts a LEFT JOIN helpers h ON h.account_id=a.id""", (now,))
            result = {}
            for row in rows:
                signup = json.loads(row["signup"] or "{}").get("device", "Unknown")
                latest = json.loads(row["latest"] or "{}")
                if not isinstance(latest, dict):
                    latest = {}
                device = device_type(latest.get("browser"), latest.get("touch") is True)
                if row["install"]:
                    mode = "Desktop sharing"
                    device = "Computer"
                elif latest.get("installed") is True:
                    mode = "Installed web app"
                elif latest.get("installed") is False:
                    mode = "Browser"
                else:
                    mode = "Unknown"
                result[row["id"]] = dict(signup=signup, device=device, mode=mode,
                                         install=bool(row["install"]), linked=row["helper"] is not None and not row["install"],
                                         platform=row["platform"])
            return result

    def accounts(self) -> list[dict]:
        with self.connect() as c:
            return [{**_account(r), "last_seen": r["last_seen"]} for r in c.execute("SELECT * FROM accounts ORDER BY created")]

    # ---------- sessions ----------
    def new_session(self, account_id: str) -> str:
        token = secrets.token_urlsafe(32)
        with self.connect() as c:
            c.execute("DELETE FROM sessions WHERE expires < ?", (db.now_ms(),))
            c.execute("INSERT INTO sessions (token_hash, account_id, expires) VALUES (?,?,?)",
                      (_hash(token), account_id, db.now_ms() + SESSION_MS))
        return token

    def session_account(self, token: str | None) -> dict | None:
        if not token:
            return None
        with self.connect() as c:
            return _account(c.execute(
                "SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires > ?",
                (_hash(token), db.now_ms())).fetchone())

    def end_session(self, token: str):
        with self.connect() as c:
            c.execute("DELETE FROM sessions WHERE token_hash = ?", (_hash(token),))

    # ---------- signing in by email ----------
    def email_code(self, sub: str, admin: bool) -> dict | None:
        """A code to type and a token for the link, for an email about to be
        sent. None: one went to this address under a minute ago."""
        code, token, now = f"{secrets.randbelow(10**6):06d}", secrets.token_urlsafe(32), db.now_ms()
        with self.connect() as c:
            c.execute("DELETE FROM email_codes WHERE expires < ?", (now,))
            if c.execute("SELECT 1 FROM email_codes WHERE sub = ? AND sent > ?", (sub, now - EMAIL_AGAIN_MS)).fetchone():
                return None
            c.execute("INSERT OR REPLACE INTO email_codes (sub, code_hash, token_hash, admin, sent, expires) VALUES (?,?,?,?,?,?)",
                      (sub, _hash(sub + code), _hash(token), int(admin), now, now + EMAIL_MS))
        return {"code": code, "token": token}

    def forget_email_code(self, sub: str):
        """The email could not be sent: they may ask again straight away."""
        with self.connect() as c:
            c.execute("DELETE FROM email_codes WHERE sub = ?", (sub,))

    def use_email_code(self, sub: str, code: str) -> dict | None:
        """The code was typed: {"sub", "admin"} if it is the one sent, and it
        is used up. After EMAIL_TRIES wrong ones it stops working."""
        with self.connect() as c:
            row = c.execute("SELECT * FROM email_codes WHERE sub = ? AND expires > ?", (sub, db.now_ms())).fetchone()
            if row is None:
                return None
            if row["code_hash"] != _hash(sub + "".join(ch for ch in code if ch.isdigit())):
                if row["tries"] + 1 >= EMAIL_TRIES:
                    c.execute("DELETE FROM email_codes WHERE sub = ?", (sub,))
                else:
                    c.execute("UPDATE email_codes SET tries = tries + 1 WHERE sub = ?", (sub,))
                return None
            c.execute("DELETE FROM email_codes WHERE sub = ?", (sub,))
            return {"sub": sub, "admin": bool(row["admin"])}

    def use_email_link(self, token: str) -> dict | None:
        """The link in the email was opened: the same, by its token."""
        with self.connect() as c:
            row = c.execute("SELECT * FROM email_codes WHERE token_hash = ? AND expires > ?", (_hash(token), db.now_ms())).fetchone()
            if row is None:
                return None
            c.execute("DELETE FROM email_codes WHERE sub = ?", (row["sub"],))
            return {"sub": row["sub"], "admin": bool(row["admin"])}

    # ---------- pairing a helper ----------
    def start_pairing(self) -> dict:
        """A helper asks to be paired: a code for the person to type, and a
        secret for the helper to collect its token with afterwards."""
        secret = secrets.token_urlsafe(32)
        with self.connect() as c:
            c.execute("DELETE FROM pair_codes WHERE expires < ?", (db.now_ms(),))
            while True:
                code = "".join(secrets.choice(CODE_LETTERS) for _ in range(6))
                if not c.execute("SELECT 1 FROM pair_codes WHERE code = ?", (code,)).fetchone():
                    break
            c.execute("INSERT INTO pair_codes (code, secret_hash, expires) VALUES (?,?,?)",
                      (code, _hash(secret), db.now_ms() + CODE_MS))
        return {"code": code, "secret": secret, "expires_in": CODE_MS // 1000}

    def claim(self, code: str, account_id: str) -> bool:
        """The signed-in person typed a code. False: no such code, run out, or already used."""
        with self.connect() as c:
            return c.execute("UPDATE pair_codes SET account_id = ? WHERE code = ? AND account_id IS NULL AND expires > ?",
                             (account_id, clean_code(code), db.now_ms())).rowcount == 1

    def collect(self, code: str, secret: str):
        """The helper asks how its code is doing. Its new token once the code has
        been typed (given once); None while nobody has; False if there is no such
        code, it has run out, or the secret is not the one it was made with."""
        with self.connect() as c:
            row = c.execute("SELECT * FROM pair_codes WHERE code = ? AND secret_hash = ? AND expires > ?",
                            (clean_code(code), _hash(secret), db.now_ms())).fetchone()
            if row is None:
                return False
            if row["account_id"] is None:
                return None
            token = secrets.token_urlsafe(32)
            c.execute("DELETE FROM pair_codes WHERE code = ?", (row["code"],))
            nickname = c.execute("SELECT nickname FROM accounts WHERE id = ?", (row["account_id"],)).fetchone()[0]
            c.execute("INSERT OR REPLACE INTO helpers (account_id, token_hash, last_seen, holder) VALUES (?,?,?,?)",
                      (row["account_id"], _hash(token), db.now_ms(),  # an earlier helper is replaced
                       self._pick_holder(row["account_id"], nickname)))
            return token

    def _pick_holder(self, account_id: str, nickname: str) -> int:
        """The account's own player: the one called by its nickname, else the first
        there is (stand-ins are archived, so never listed), else one made now."""
        name = nickname[:db.NAME_MAX].strip()
        with db.at(self.account_db(account_id)):
            players = db.list_players()
            mine = next((p for p in players if p["name"] == name), None) or min(players, key=lambda p: p["id"], default=None)
            return (mine or db.add_player(name))["id"]

    def helper_link(self, token: str | None) -> dict | None:
        """What account sync needs to know of a helper's token: its account, the
        holder, and a name for this pairing (a new one each time it pairs)."""
        if not token:
            return None
        with self.connect() as c:
            row = c.execute("SELECT h.account_id, h.holder, h.token_hash, a.nickname FROM helpers h "
                            "JOIN accounts a ON a.id = h.account_id WHERE h.token_hash = ?", (_hash(token),)).fetchone()
            if row is None:
                return None
            holder = row["holder"]
            if holder is None:  # paired before the holder was recorded
                holder = self._pick_holder(row["account_id"], row["nickname"])
                c.execute("UPDATE helpers SET holder = ? WHERE account_id = ?", (holder, row["account_id"]))
        return {"account_id": row["account_id"], "holder": holder, "link_id": row["token_hash"][:16]}

    def helper_account(self, token: str | None) -> str | None:
        if not token:
            return None
        with self.connect() as c:
            row = c.execute("SELECT account_id FROM helpers WHERE token_hash = ?", (_hash(token),)).fetchone()
            return row and row["account_id"]

    def helper(self, account_id: str) -> dict | None:
        with self.connect() as c:
            row = c.execute("SELECT platform, version, cameras, calibrated, last_seen FROM helpers WHERE account_id = ?",
                            (account_id,)).fetchone()
            return row and dict(row)

    def helper_holder(self, account_id: str) -> int | None:
        """The account's player that games and the name are synced for; None: not paired, or not recorded yet."""
        with self.connect() as c:
            row = c.execute("SELECT holder FROM helpers WHERE account_id = ?", (account_id,)).fetchone()
            return row and row["holder"]

    def helper_seen(self, account_id: str, hello: dict):
        """What a paired helper says of itself. It is somebody else's program
        talking, so only small numbers and short text are kept."""
        with self.connect() as c:
            c.execute("UPDATE helpers SET platform = ?, version = ?, cameras = ?, calibrated = ?, last_seen = ? WHERE account_id = ?",
                      (_text(hello.get("platform")), _text(hello.get("version")), _number(hello.get("cameras")),
                       _number(hello.get("calibrated")), db.now_ms(), account_id))

    def forget_helper(self, account_id: str):
        with self.connect() as c:
            c.execute("DELETE FROM helpers WHERE account_id = ?", (account_id,))

    # ---------- installs: desktop apps sharing without an account ----------
    def create_install(self) -> str | None:
        """A new install and the token its app will send with (given once).
        None: too many have been made today."""
        token = secrets.token_urlsafe(32)
        with self.connect() as c:
            if c.execute("SELECT COUNT(*) FROM accounts WHERE sub LIKE 'install:%' AND created > ?",
                         (db.now_ms() - DAY_MS,)).fetchone()[0] >= INSTALLS_A_DAY:
                return None
        acc = self.create_account("install:" + _hash(token), "Desktop app", False)
        self.rename(acc["id"], f"Desktop app {acc['id'][:4]}")
        return token

    def install_account(self, token: str | None) -> str | None:
        acc = self.account_by_sub("install:" + _hash(token)) if token else None
        return acc and acc["id"]

    def install_seen(self, account_id: str, hello: dict):
        """What an install's app says of itself, kept where a paired helper's is
        (its token_hash is no fingerprint, so nothing can connect as it)."""
        now = db.now_ms()
        with self.connect() as c:
            c.execute("""INSERT INTO helpers (account_id, token_hash, platform, version, cameras, calibrated, last_seen)
                         VALUES (?,?,?,?,?,?,?)
                         ON CONFLICT (account_id) DO UPDATE SET platform = excluded.platform, version = excluded.version,
                           cameras = excluded.cameras, calibrated = excluded.calibrated, last_seen = excluded.last_seen""",
                      (account_id, "install:" + account_id, _text(hello.get("platform")), _text(hello.get("version")),
                       _number(hello.get("cameras")), _number(hello.get("calibrated")), now))
            c.execute("UPDATE accounts SET last_seen = ? WHERE id = ?", (now, account_id))

    # ---------- what the trial records ----------
    def add_events(self, account_id: str, events: list) -> int:
        """Events sent by the app. Unknown kinds, oversized details and anything
        past the first 50 are dropped quietly. Returns how many were kept."""
        rows = []
        for e in events if isinstance(events, list) else []:
            if len(rows) == EVENTS_AT_ONCE:
                break
            if not isinstance(e, dict) or e.get("kind") not in APP_EVENTS:
                continue
            detail = json.dumps(e.get("detail") or {})
            ts = e.get("ts")
            if len(detail) <= DETAIL_MAX:
                rows.append((account_id, ts if isinstance(ts, int) else db.now_ms(), e["kind"], detail))
        with self.connect() as c:
            c.executemany("INSERT INTO events (account_id, ts, kind, detail) VALUES (?,?,?,?)", rows)
        return len(rows)

    def event(self, account_id: str, kind: str, detail: dict | None = None):
        """Something the host itself saw (signed up, paired)."""
        with self.connect() as c:
            c.execute("INSERT INTO events (account_id, ts, kind, detail) VALUES (?,?,?,?)",
                      (account_id, db.now_ms(), kind, json.dumps(detail or {})))

    def events(self, account_id: str, kind: str | None = None) -> list[dict]:
        with self.connect() as c:
            rows = c.execute("SELECT ts, kind, detail FROM events WHERE account_id = ? AND (? IS NULL OR kind = ?) ORDER BY ts, id",
                             (account_id, kind, kind))
            return [{"ts": r["ts"], "kind": r["kind"], "detail": json.loads(r["detail"])} for r in rows]

    def count_events(self, account_id: str, kind: str) -> int:
        with self.connect() as c:
            return c.execute("SELECT COUNT(*) FROM events WHERE account_id = ? AND kind = ?", (account_id, kind)).fetchone()[0]

    def add_feedback(self, account_id: str, text: str, detail: dict):
        text = text.strip()[:FEEDBACK_MAX]
        if not text:
            raise ValueError("Type what you want to say first.")
        with self.connect() as c:
            c.execute("INSERT INTO feedback (account_id, ts, text, detail) VALUES (?,?,?,?)",
                      (account_id, db.now_ms(), text, json.dumps(detail or {})[:DETAIL_MAX * 2]))

    def feedback(self) -> list[dict]:
        with self.connect() as c:
            rows = c.execute("SELECT f.*, a.nickname FROM feedback f JOIN accounts a ON a.id = f.account_id ORDER BY f.ts DESC, f.id DESC")
            return [{"account_id": r["account_id"], "nickname": r["nickname"], "ts": r["ts"], "text": r["text"],
                     "detail": _json(r["detail"])} for r in rows]

    # ---------- problem reports ----------
    def report_folder(self, account_id: str, report_id: str) -> Path:
        if not ACCOUNT_ID.match(account_id) or not REPORT_ID.match(report_id):
            raise ValueError("not a report")
        return self.folder / "reports" / account_id / report_id

    def report_room(self, account_id: str) -> int:
        """Bytes of reports the account may still send. An install has less
        room, and all the installs share a limit, since anyone can make one."""
        with self.connect() as c:
            used = c.execute("SELECT COALESCE(SUM(bytes), 0) FROM reports WHERE account_id = ?", (account_id,)).fetchone()[0]
            who = c.execute("SELECT sub FROM accounts WHERE id = ?", (account_id,)).fetchone()
            if who and who["sub"].startswith("install:"):
                all_used = c.execute("""SELECT COALESCE(SUM(r.bytes), 0) FROM reports r JOIN accounts a ON a.id = r.account_id
                                        WHERE a.sub LIKE 'install:%'""").fetchone()[0]
                return max(0, min(INSTALL_REPORT_ROOM - used, INSTALLS_REPORT_ROOM - all_used))
        return max(0, REPORT_ROOM - used)

    def save_report(self, account_id: str, report_id: str, size: int, meta: dict):
        """Record a report whose files are in report_folder (again, when it is sent again)."""
        with self.connect() as c:
            c.execute("""INSERT INTO reports (account_id, id, ts, bytes, expected, note, summary) VALUES (?,?,?,?,?,?,?)
                         ON CONFLICT (account_id, id) DO UPDATE SET bytes = excluded.bytes, expected = excluded.expected,
                           note = excluded.note, summary = excluded.summary""",
                      (account_id, report_id, db.now_ms(), size, str(meta.get("expected") or "")[:500],
                       str(meta.get("note") or "")[:2000], str(meta.get("summary") or "")[:500]))

    def reports(self, account_id: str | None = None) -> list[dict]:
        with self.connect() as c:
            rows = c.execute("""SELECT r.*, a.nickname FROM reports r JOIN accounts a ON a.id = r.account_id
                                WHERE ? IS NULL OR r.account_id = ? ORDER BY r.ts DESC, r.id DESC""", (account_id, account_id))
            return [dict(r) for r in rows]

    def report(self, account_id: str, report_id: str) -> dict | None:
        with self.connect() as c:
            row = c.execute("""SELECT r.*, a.nickname FROM reports r JOIN accounts a ON a.id = r.account_id
                               WHERE r.account_id = ? AND r.id = ?""", (account_id, report_id)).fetchone()
            return row and dict(row)

    def expire_reports(self, older_than_ms: int) -> int:
        """Delete reports received more than that long ago, files and all."""
        with self.connect() as c:
            old = c.execute("SELECT account_id, id FROM reports WHERE ts < ?", (db.now_ms() - older_than_ms,)).fetchall()
            c.execute("DELETE FROM reports WHERE ts < ?", (db.now_ms() - older_than_ms,))
        for r in old:
            shutil.rmtree(self.report_folder(r["account_id"], r["id"]), ignore_errors=True)
        return len(old)

    # ---------- online rooms ----------
    def create_room(self, host_id: str, game_id: str, opts: dict, seats: list[dict]) -> dict:
        """Create a new online room in 'lobby' status with a 16-hex id and unique 6-char code."""
        opts_json = json.dumps(opts, separators=(",", ":"))
        if len(opts_json.encode("utf-8")) > ROOM_OPTS_MAX:
            raise ValueError("Room options are too large.")
        seats_json = json.dumps(seats, separators=(",", ":"))
        room_id, now = secrets.token_hex(8), db.now_ms()
        with self.connect() as c:
            while True:
                code = "".join(secrets.choice(CODE_LETTERS) for _ in range(6))
                if not c.execute("SELECT 1 FROM online_matches WHERE code = ?", (code,)).fetchone():
                    break
            c.execute("""INSERT INTO online_matches
                         (id, code, host_id, status, game_id, opts_json, seats_json, log_json,
                          seq, turn_seat, winner_seat, synced_accounts_json, created, updated)
                         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                      (room_id, code, host_id, "lobby", game_id, opts_json, seats_json, "[]",
                       0, 0, None, "[]", now, now))
            return _room(c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone())

    def room(self, room_id: str) -> dict | None:
        if not isinstance(room_id, str) or not ROOM_ID.match(room_id):
            return None
        with self.connect() as c:
            return _room(c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone())

    def room_by_code(self, code: str) -> dict | None:
        cleaned = clean_code(code) if isinstance(code, str) else ""
        if not cleaned:
            return None
        with self.connect() as c:
            return _room(c.execute("SELECT * FROM online_matches WHERE code = ?", (cleaned,)).fetchone())

    def active_room_for(self, account_id: str) -> dict | None:
        """The active room ('lobby', 'playing', 'confirming') this account hosts or has a seat in."""
        placeholders = ",".join("?" for _ in ACTIVE_ROOM_STATUSES)
        with self.connect() as c:
            row = c.execute(f"SELECT * FROM online_matches WHERE host_id = ? AND status IN ({placeholders}) ORDER BY updated DESC LIMIT 1",
                            (account_id, *ACTIVE_ROOM_STATUSES)).fetchone()
            if row is not None:
                return _room(row)
            rows = c.execute(f"SELECT * FROM online_matches WHERE status IN ({placeholders}) ORDER BY updated DESC",
                             ACTIVE_ROOM_STATUSES).fetchall()
            for r in rows:
                for seat in _json_list(r["seats_json"]):
                    if isinstance(seat, dict) and seat.get("controllerAccountId") == account_id:
                        return _room(r)
        return None

    def cache_career(self, account_id: str, holder: int | None, settings):
        """Cache only an allowlisted tier label for the account player (web/career.js TIERS)."""
        names = ("Pub League", "County Circuit", "Challenge Tour", "Pro Tour", "World Championship")
        def holder_value(field):
            values = settings.get(field) if isinstance(settings, dict) else None
            return values.get(str(holder)) if holder is not None and isinstance(values, dict) else None

        career = holder_value("careers")
        reset = holder_value("careerResets")
        label = None
        if isinstance(career, dict):
            tier = career.get("tier")
            saved = career.get("saved", 0)
            active = reset is None or (type(reset) is int and type(saved) is int and saved > reset)
            if active and type(tier) is int and 0 <= tier < len(names):
                label = names[tier]
        with self.connect() as c:
            if label is None:
                c.execute("UPDATE account_profiles SET career_tier=NULL, updated=? WHERE account_id=? "
                          "AND career_tier IS NOT NULL", (db.now_ms(), account_id))
            else:
                c.execute("""INSERT INTO account_profiles(account_id,career_tier,updated) VALUES(?,?,?)
                             ON CONFLICT(account_id) DO UPDATE SET career_tier=excluded.career_tier,
                             updated=excluded.updated WHERE career_tier IS NOT excluded.career_tier""",
                          (account_id, label, db.now_ms()))

    def online_profile(self, viewer: str, target: str) -> dict | None:
        """Only share host-side aggregates with friends and current opponents."""
        if viewer != target:
            relation = self.friendship(viewer, target) or {}
            if relation.get("status") == "blocked":
                return None
            if relation.get("status") != "accepted":
                room = self.active_room_for(viewer)
                if not room or not any(s.get("controllerAccountId") == target for s in room["seats"]):
                    return None
        with self.connect() as c:
            row = c.execute("""SELECT a.id AS account_id, p.avg_3d, p.turn_pace_s,
                    p.career_tier, p.zombie_wave, COALESCE(p.matches_done,0) AS matches_done,
                    COALESCE(p.matches_dnf,0) AS matches_dnf,
                    100.0 * p.camera_matches / NULLIF(p.matches_done,0) AS cam_pct
                    FROM accounts a LEFT JOIN account_profiles p ON p.account_id = a.id
                    WHERE a.id = ?""", (target,)).fetchone()
            if not row:
                return None
            def wins(a, b):
                result = c.execute("SELECT wins FROM online_wins WHERE winner=? AND loser=?", (a, b)).fetchone()
                return result["wins"] if result else 0
            return {**dict(row), "h2h": {"won": wins(viewer, target), "lost": wins(target, viewer)}}

    def confirm_leg(self, room: dict, account_id: str):
        """Bind both clients' first-leg acknowledgements to the actual event prefix."""
        with self.connect() as c:
            previous = c.execute("SELECT events,digest FROM room_legs WHERE room_id=? AND account_id=?",
                                 (room["id"], account_id)).fetchone()
            if previous and previous["digest"] == _hash(json.dumps(room["log"][:previous["events"]])):
                return
            c.execute("""INSERT OR REPLACE INTO room_legs VALUES (?,?,?,?)""",
                      (room["id"], account_id, len(room["log"]), _hash(json.dumps(room["log"]))))

    def leg_completed(self, room: dict) -> bool:
        with self.connect() as c:
            rows = c.execute("SELECT events, digest FROM room_legs WHERE room_id=?", (room["id"],)).fetchall()
        return len(rows) == 2 and all(
            r["digest"] == _hash(json.dumps(room["log"][:r["events"]])) for r in rows
        )

    @staticmethod
    def _record_result(c, room, quitter):
        # A room is counted once: the marker is checked and set in the caller's transaction.
        if c.execute("UPDATE online_matches SET recorded=1 WHERE id=? AND recorded=0", (room["id"],)).rowcount == 0:
            return
        seats = room["seats"]
        controllers = {s["controllerAccountId"] for s in seats}
        if len(controllers) < 2:
            return
        for aid in controllers:
            dnf = aid == quitter
            if quitter and not dnf and room["winnerSeat"] is None:
                continue  # a void doesn't affect the staying player's completion rate
            camera = not dnf and any(s["controllerAccountId"] == aid and s.get("inputMode") == "multi-cam"
                                     for s in seats)
            c.execute("""INSERT INTO account_profiles(account_id,matches_done,matches_dnf,camera_matches,updated)
                    SELECT id, ?, ?, ?, ? FROM accounts WHERE id=?
                    ON CONFLICT(account_id) DO UPDATE SET matches_done=matches_done+excluded.matches_done,
                        matches_dnf=matches_dnf+excluded.matches_dnf,
                        camera_matches=camera_matches+excluded.camera_matches,updated=excluded.updated""",
                      (int(not dnf), int(dnf), int(camera), db.now_ms(), aid))
        if len(seats) == 2 and room["winnerSeat"] in (0, 1) and room["gameId"] != "zombies":
            winner = seats[room["winnerSeat"]]["controllerAccountId"]
            loser = seats[1-room["winnerSeat"]]["controllerAccountId"]
            c.execute("""INSERT INTO online_wins SELECT ?, ?, 1
                         WHERE (SELECT COUNT(*) FROM accounts WHERE id IN (?,?))=2
                         ON CONFLICT(winner,loser) DO UPDATE SET wins=wins+1""", (winner, loser, winner, loser))

    def update_room(self, room_id: str, *, status=_UNSET, code=_UNSET, opts=_UNSET, seats=_UNSET,
                    log=_UNSET, seq=_UNSET, turn_seat=_UNSET, winner_seat=_UNSET, updated=_UNSET, quitter=None) -> dict | None:
        """Update selected columns of a room and return the updated record (or None if missing)."""
        if not isinstance(room_id, str) or not ROOM_ID.match(room_id):
            return None
        sets, params = [], []
        if status is not _UNSET:
            sets.append("status = ?")
            params.append(status)
        if code is not _UNSET:
            sets.append("code = ?")
            params.append(code)
        if opts is not _UNSET:
            opts_json = json.dumps(opts, separators=(",", ":"))
            if len(opts_json.encode("utf-8")) > ROOM_OPTS_MAX:
                raise ValueError("Room options are too large.")
            sets.append("opts_json = ?")
            params.append(opts_json)
        if seats is not _UNSET:
            sets.append("seats_json = ?")
            params.append(json.dumps(seats, separators=(",", ":")))
        if log is not _UNSET:
            log_json = json.dumps(log, separators=(",", ":"))
            if len(log_json.encode("utf-8")) > ROOM_LOG_MAX:
                raise ValueError("Match log is full.")
            sets.append("log_json = ?")
            params.append(log_json)
        if seq is not _UNSET:
            sets.append("seq = ?")
            params.append(seq)
        if turn_seat is not _UNSET:
            sets.append("turn_seat = ?")
            params.append(turn_seat)
        if winner_seat is not _UNSET:
            sets.append("winner_seat = ?")
            params.append(winner_seat)
        sets.append("updated = ?")
        params.append(db.now_ms() if updated is _UNSET else updated)
        params.append(room_id)
        with self.connect() as c:
            record = status == "finished" or quitter is not None
            if record:
                c.execute("BEGIN IMMEDIATE")
                before = c.execute("SELECT * FROM online_matches WHERE id=?", (room_id,)).fetchone()
                if not before or before["status"] not in ACTIVE_ROOM_STATUSES:
                    return _room(before)
            cur = c.execute(f"UPDATE online_matches SET {', '.join(sets)} WHERE id = ?", params)
            if cur.rowcount == 0:
                return None
            room = _room(c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone())
            if record:
                self._record_result(c, room, quitter)
            return room

    def expire_rooms(self, now_ms: int | None = None, idle_ms: int = ROOM_IDLE_MS,
                     retention_ms: int = ROOM_RETENTION_MS) -> dict:
        """Abandon lobbies idle past idle_ms (freeing their join code) and delete ended rooms past retention_ms."""
        now = db.now_ms() if now_ms is None else now_ms
        idle_cutoff = now - idle_ms
        retention_cutoff = now - retention_ms
        with self.connect() as c:
            idle_rows = c.execute("SELECT id FROM online_matches WHERE status = 'lobby' AND updated < ?",
                                  (idle_cutoff,)).fetchall()
            abandoned = [r["id"] for r in idle_rows]
            if abandoned:
                c.execute("UPDATE online_matches SET status = 'abandoned', code = NULL, updated = ? "
                          "WHERE status = 'lobby' AND updated < ?", (now, idle_cutoff))
            deleted = c.execute("DELETE FROM online_matches "
                                "WHERE status IN ('finished', 'abandoned', 'disputed') AND updated < ?",
                                (retention_cutoff,)).rowcount
        return {"abandoned": abandoned, "deleted": deleted}

    def pending_rooms_for(self, account_id: str, now_ms: int | None = None,
                          retention_ms: int = ROOM_RETENTION_MS) -> list[dict]:
        """Ended rooms with events in the retention window that this account has not acked yet."""
        now = db.now_ms() if now_ms is None else now_ms
        cutoff = now - retention_ms
        with self.connect() as c:
            rows = c.execute(
                "SELECT * FROM online_matches WHERE status IN ('finished', 'abandoned') AND updated >= ? ORDER BY updated ASC",
                (cutoff,),
            ).fetchall()
        out = []
        for r in rows:
            room = _room(r)
            is_member = room["hostId"] == account_id or any(
                isinstance(s, dict) and s.get("controllerAccountId") == account_id for s in room["seats"]
            )
            if is_member and account_id not in room["syncedAccounts"] and len(room["log"]) > 0:
                out.append(room)
        return out

    def ack_room(self, room_id: str, account_id: str) -> dict | None:
        """Record that this account has synced the ended room (idempotent; preserves updated)."""
        if not isinstance(room_id, str) or not ROOM_ID.match(room_id):
            return None
        with self.connect() as c:
            row = c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone()
            if row is None:
                return None
            synced = _json_list(row["synced_accounts_json"])
            if account_id not in synced:
                synced.append(account_id)
                c.execute(
                    "UPDATE online_matches SET synced_accounts_json = ? WHERE id = ?",
                    (json.dumps(synced, separators=(",", ":")), room_id),
                )
                row = c.execute("SELECT * FROM online_matches WHERE id = ?", (room_id,)).fetchone()
            return _room(row)

    # ---------- friends & rotatable friend codes ----------
    @staticmethod
    def _pair(id1: str, id2: str) -> tuple[str, str]:
        return (id1, id2) if id1 < id2 else (id2, id1)

    @staticmethod
    def _new_friend_code(c, exclude: str | None = None) -> str:
        while True:
            code = "".join(secrets.choice(CODE_LETTERS) for _ in range(6))
            if code == exclude:
                continue
            if not c.execute("SELECT 1 FROM friend_codes WHERE code = ?", (code,)).fetchone():
                return code

    def friend_code(self, account_id: str) -> str:
        """Return this account's 6-char friend code, creating one lazily on first use."""
        with self.connect() as c:
            row = c.execute("SELECT code FROM friend_codes WHERE account_id = ?", (account_id,)).fetchone()
            if row is not None:
                return row["code"]
            code = self._new_friend_code(c)
            c.execute("INSERT INTO friend_codes (account_id, code) VALUES (?,?)", (account_id, code))
            return code

    def rotate_friend_code(self, account_id: str) -> str:
        """Replace this account's 6-char friend code with a fresh unique code."""
        with self.connect() as c:
            row = c.execute("SELECT code FROM friend_codes WHERE account_id = ?", (account_id,)).fetchone()
            old = row["code"] if row is not None else None
            code = self._new_friend_code(c, exclude=old)
            c.execute(
                "INSERT INTO friend_codes (account_id, code) VALUES (?,?) "
                "ON CONFLICT (account_id) DO UPDATE SET code = excluded.code",
                (account_id, code),
            )
            return code

    def account_by_friend_code(self, code: str) -> dict | None:
        """Look up an account by its 6-char friend code (never exposes sub or email)."""
        cleaned = clean_code(code) if isinstance(code, str) else ""
        if len(cleaned) != 6:
            return None
        with self.connect() as c:
            row = c.execute(
                "SELECT a.* FROM friend_codes fc JOIN accounts a ON a.id = fc.account_id WHERE fc.code = ?",
                (cleaned,),
            ).fetchone()
            return _account(row)

    def friendship(self, id1: str, id2: str) -> dict | None:
        if not isinstance(id1, str) or not isinstance(id2, str) or id1 == id2:
            return None
        a_id, b_id = self._pair(id1, id2)
        with self.connect() as c:
            row = c.execute("SELECT * FROM friendships WHERE a_id = ? AND b_id = ?", (a_id, b_id)).fetchone()
            return dict(row) if row is not None else None

    def are_friends(self, id1: str, id2: str) -> bool:
        rel = self.friendship(id1, id2)
        return bool(rel and rel["status"] == "accepted")

    def accepted_friend_ids(self, account_id: str) -> list[str]:
        with self.connect() as c:
            rows = c.execute(
                "SELECT a_id, b_id FROM friendships WHERE (a_id = ? OR b_id = ?) AND status = 'accepted'",
                (account_id, account_id),
            ).fetchall()
            return [r["b_id"] if r["a_id"] == account_id else r["a_id"] for r in rows]

    def list_friends(self, account_id: str) -> dict:
        """Return {code, accepted, pendingIn, pendingOut, blocked} with zero email/sub exposure."""
        code = self.friend_code(account_id)
        accepted, pending_in, pending_out, blocked = [], [], [], []
        with self.connect() as c:
            rows = c.execute(
                """SELECT f.a_id, f.b_id, f.requester_id, f.status, f.updated,
                          a.id AS other_id, a.nickname AS other_nickname
                   FROM friendships f
                   JOIN accounts a ON a.id = CASE WHEN f.a_id = ? THEN f.b_id ELSE f.a_id END
                   WHERE f.a_id = ? OR f.b_id = ?
                   ORDER BY f.updated DESC""",
                (account_id, account_id, account_id),
            ).fetchall()
        for r in rows:
            item = {"accountId": r["other_id"], "nickname": r["other_nickname"], "updated": r["updated"]}
            status = r["status"]
            if status == "accepted":
                accepted.append(item)
            elif status == "pending":
                if r["requester_id"] == account_id:
                    pending_out.append(item)
                else:
                    pending_in.append(item)
            elif status == "blocked" and r["requester_id"] == account_id:
                blocked.append(item)
        return {
            "code": code,
            "accepted": accepted,
            "pendingIn": pending_in,
            "pendingOut": pending_out,
            "blocked": blocked,
        }

    def request_friend(self, requester_id: str, code: str) -> tuple[str, str | None]:
        """Send a friend request by 6-char code. Silently drops if blocked by target."""
        target = self.account_by_friend_code(code)
        if target is None:
            raise ValueError("No player found with that friend code.")
        target_id = target["id"]
        if target_id == requester_id:
            raise ValueError("You cannot add yourself.")
        a_id, b_id = self._pair(requester_id, target_id)
        now = db.now_ms()
        with self.connect() as c:
            row = c.execute("SELECT * FROM friendships WHERE a_id = ? AND b_id = ?", (a_id, b_id)).fetchone()
            if row is not None:
                status = row["status"]
                if status == "blocked":
                    if row["requester_id"] != requester_id:
                        return ("dropped", None)
                    raise ValueError("Unblock this player first.")
                if status == "accepted":
                    return ("accepted", target_id)
                if status == "pending":
                    if row["requester_id"] != requester_id:
                        c.execute(
                            "UPDATE friendships SET status = 'accepted', updated = ? WHERE a_id = ? AND b_id = ?",
                            (now, a_id, b_id),
                        )
                        return ("accepted", target_id)
                    return ("pending", target_id)
            c.execute(
                "INSERT INTO friendships (a_id, b_id, requester_id, status, updated) VALUES (?,?,?,?,?)",
                (a_id, b_id, requester_id, "pending", now),
            )
            return ("pending", target_id)

    def accept_friend(self, account_id: str, other_id: str) -> bool:
        if not isinstance(other_id, str) or other_id == account_id:
            return False
        a_id, b_id = self._pair(account_id, other_id)
        with self.connect() as c:
            cur = c.execute(
                "UPDATE friendships SET status = 'accepted', updated = ? "
                "WHERE a_id = ? AND b_id = ? AND status = 'pending' AND requester_id != ?",
                (db.now_ms(), a_id, b_id, account_id),
            )
            return cur.rowcount == 1

    def decline_friend(self, account_id: str, other_id: str) -> bool:
        if not isinstance(other_id, str) or other_id == account_id:
            return False
        a_id, b_id = self._pair(account_id, other_id)
        with self.connect() as c:
            cur = c.execute(
                "DELETE FROM friendships WHERE a_id = ? AND b_id = ? AND status = 'pending'",
                (a_id, b_id),
            )
            return cur.rowcount == 1

    def block_friend(self, account_id: str, other_id: str) -> bool:
        if other_id == account_id:
            raise ValueError("You cannot block yourself.")
        if not isinstance(other_id, str) or not ACCOUNT_ID.match(other_id):
            return False
        a_id, b_id = self._pair(account_id, other_id)
        now = db.now_ms()
        with self.connect() as c:
            if not c.execute("SELECT 1 FROM accounts WHERE id = ?", (other_id,)).fetchone():
                return False
            row = c.execute("SELECT requester_id, status FROM friendships WHERE a_id = ? AND b_id = ?", (a_id, b_id)).fetchone()
            if row is not None and row["status"] == "blocked" and row["requester_id"] != account_id:
                return True  # preserve the other user's block so blocked user cannot gain unblock control
            c.execute(
                "INSERT INTO friendships (a_id, b_id, requester_id, status, updated) VALUES (?,?,?,?,?) "
                "ON CONFLICT (a_id, b_id) DO UPDATE SET requester_id = excluded.requester_id, "
                "status = excluded.status, updated = excluded.updated",
                (a_id, b_id, account_id, "blocked", now),
            )
            return True

    def remove_friend(self, account_id: str, other_id: str) -> bool:
        if not isinstance(other_id, str) or other_id == account_id:
            return False
        a_id, b_id = self._pair(account_id, other_id)
        with self.connect() as c:
            cur = c.execute(
                "DELETE FROM friendships WHERE a_id = ? AND b_id = ? "
                "AND (status IN ('accepted', 'pending') OR (status = 'blocked' AND requester_id = ?))",
                (a_id, b_id, account_id),
            )
            return cur.rowcount == 1


def _room(row) -> dict | None:
    if row is None:
        return None
    return {
        "id": row["id"],
        "code": row["code"],
        "hostId": row["host_id"],
        "status": row["status"],
        "gameId": row["game_id"],
        "opts": _json(row["opts_json"]),
        "seats": _json_list(row["seats_json"]),
        "log": _json_list(row["log_json"]),
        "seq": row["seq"],
        "turnSeat": row["turn_seat"],
        "winnerSeat": row["winner_seat"],
        "syncedAccounts": _json_list(row["synced_accounts_json"]),
        "created": row["created"],
        "updated": row["updated"],
    }


def _json(text: str):
    try:
        return json.loads(text)
    except ValueError:
        return {}


def _json_list(text: str) -> list:
    try:
        v = json.loads(text)
        return v if isinstance(v, list) else []
    except ValueError:
        return []
