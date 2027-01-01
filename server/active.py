# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Active-user metrics for the hosted site's admin dashboard.

An active user is an account that has thrown human darts in saved games on more
than two distinct UTC days (3+ days). Bot throws, remote stand-in throws and
empty matches with no throws are excluded.
"""
from datetime import date, timedelta
from pathlib import Path
import threading

from . import db, insight

DAY = 86_400_000
ACTIVE_MIN_DAYS = 3  # strictly more than 2 days

BUCKETS = (
    ("0 days (no darts)", 0, 0),
    ("1 day", 1, 1),
    ("2 days (almost active)", 2, 2),
    ("3–5 days (active)", 3, 5),
    ("6–14 days (regular)", 6, 14),
    ("15+ days (power users)", 15, None),
)

_CACHE_LOCK = threading.Lock()
_CACHE: dict[Path, tuple[tuple, dict]] = {}


def _empty_play() -> dict:
    return {
        "days_played": 0,
        "games": 0,
        "darts": 0,
        "first_played": None,
        "last_played": None,
        "span_days": 0,
        "by_day": {},
    }


def _scan_play(db_file: Path) -> dict:
    standin = db.STANDIN_NAME + "*~*~*"
    with db.at(db_file), db.connect() as c:
        rows = c.execute(
            """
            SELECT CAST(COALESCE(t.ts, m.started) / 86400000 AS INTEGER) AS day,
                   m.id AS match_id,
                   COUNT(*) AS darts,
                   MIN(COALESCE(t.ts, m.started)) AS first_ts,
                   MAX(COALESCE(t.ts, m.started)) AS last_ts
            FROM throws t
            JOIN matches m ON m.id = t.match_id
            JOIN players p ON p.id = t.player_id
            WHERE p.bot IS NULL
              AND COALESCE(t.src, '') != 'bot'
              AND p.name NOT GLOB ?
              AND COALESCE(t.ts, m.started) IS NOT NULL
            GROUP BY day, m.id
            """,
            (standin,),
        ).fetchall()
    if not rows:
        return _empty_play()
    by_day: dict[int, list[int]] = {}
    matches: set[str] = set()
    darts = 0
    first_ts = None
    last_ts = None
    for r in rows:
        day, mid, n, lo, hi = r[0], r[1], r[2], r[3], r[4]
        matches.add(mid)
        darts += n
        if first_ts is None or lo < first_ts:
            first_ts = lo
        if last_ts is None or hi > last_ts:
            last_ts = hi
        entry = by_day.get(day)
        if entry is None:
            by_day[day] = [1, n]
        else:
            entry[0] += 1
            entry[1] += n
    min_day = min(by_day)
    max_day = max(by_day)
    return {
        "days_played": len(by_day),
        "games": len(matches),
        "darts": darts,
        "first_played": first_ts,
        "last_played": last_ts,
        "span_days": max_day - min_day + 1,
        "by_day": {d: (v[0], v[1]) for d, v in by_day.items()},
    }


def account_play(db_file: Path | None) -> dict:
    """Per-account human play summary, cached by the account DB's file signature."""
    if db_file is None:
        return _empty_play()
    sig = insight.db_sig(db_file)
    if sig is None:
        return _empty_play()
    with _CACHE_LOCK:
        hit = _CACHE.get(db_file)
    if hit is not None and hit[0] == sig:
        return hit[1]
    raw = _scan_play(db_file)
    with _CACHE_LOCK:
        _CACHE[db_file] = (sig, raw)
    return raw


def _week_start(day_num: int) -> date:
    d = date(1970, 1, 1) + timedelta(days=day_num)
    return d - timedelta(days=d.weekday())


def summary(store, now_ms: int, include_admins: bool = False, weeks_count: int = 12) -> dict:
    """Active-user summary, distribution buckets, weekly trend and per-account rows."""
    snap = store.admin_people_data()
    usage = store.usage(now_ms)
    helpers, counts, cal = snap["helpers"], snap["counts"], snap["calibrated"]

    today = now_ms // DAY
    this_week = _week_start(today)
    week_dates = [this_week - timedelta(weeks=i) for i in range(weeks_count)]
    week_stats = {
        w: {"week": w.isoformat(), "players": set(), "active_players": set(), "games": 0, "darts": 0}
        for w in week_dates
    }

    accounts = []
    for acc in snap["accounts"]:
        aid = acc["id"]
        u = usage.get(aid) or {}
        if u.get("install"):
            continue
        if acc["admin"] and not include_admins:
            continue
        play = account_play(store.existing_account_db(aid))
        days_played = play["days_played"]
        is_active = days_played >= ACTIVE_MIN_DAYS
        last_played = play["last_played"]
        active_7d = last_played is not None and (now_ms - last_played) <= 7 * DAY
        active_30d = last_played is not None and (now_ms - last_played) <= 30 * DAY

        _, phone_found = cal.get(aid, (0, 0))
        phone_games = counts.get((aid, "phone-game"), 0)
        phone_used = phone_found > 0 or phone_games > 0 or counts.get((aid, "asked"), 0) > 0

        for day_num, (g_count, d_count) in play["by_day"].items():
            wk = _week_start(day_num)
            ws = week_stats.get(wk)
            if ws is not None:
                ws["players"].add(aid)
                if is_active:
                    ws["active_players"].add(aid)
                ws["games"] += g_count
                ws["darts"] += d_count

        accounts.append({
            **acc,
            "helper": helpers.get(aid),
            "phone_used": phone_used,
            "phone_games": phone_games,
            "usage": u,
            "days_played": days_played,
            "games": play["games"],
            "darts": play["darts"],
            "first_played": play["first_played"],
            "last_played": last_played,
            "span_days": play["span_days"],
            "active": is_active,
            "active_7d": active_7d,
            "active_30d": active_30d,
        })

    active_list = [a for a in accounts if a["active"]]
    active_count = len(active_list)
    total_accounts = len(accounts)

    buckets = []
    for label, lo, hi in BUCKETS:
        in_bucket = [
            a for a in accounts
            if a["days_played"] >= lo and (hi is None or a["days_played"] <= hi)
        ]
        buckets.append({
            "label": label,
            "min_days": lo,
            "max_days": hi,
            "is_active": lo >= ACTIVE_MIN_DAYS,
            "accounts": len(in_bucket),
            "games": sum(a["games"] for a in in_bucket),
            "darts": sum(a["darts"] for a in in_bucket),
        })

    weeks = [
        {
            "week": ws["week"],
            "players": len(ws["players"]),
            "active_players": len(ws["active_players"]),
            "games": ws["games"],
            "darts": ws["darts"],
        }
        for w in week_dates
        for ws in (week_stats[w],)
    ]

    return {
        "total_accounts": total_accounts,
        "active_count": active_count,
        "active_pct": (active_count / total_accounts) if total_accounts else None,
        "active_7d_count": sum(1 for a in active_list if a["active_7d"]),
        "active_30d_count": sum(1 for a in active_list if a["active_30d"]),
        "almost_active_count": sum(1 for a in accounts if a["days_played"] == ACTIVE_MIN_DAYS - 1),
        "tried_once_count": sum(1 for a in accounts if a["days_played"] == 1),
        "never_played_count": sum(1 for a in accounts if a["days_played"] == 0),
        "avg_days_active": (sum(a["days_played"] for a in active_list) / active_count) if active_count else None,
        "active_games": sum(a["games"] for a in active_list),
        "active_darts": sum(a["darts"] for a in active_list),
        "buckets": buckets,
        "weeks": weeks,
        "accounts": accounts,
    }
