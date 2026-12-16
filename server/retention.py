# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Account-level play after signup, from synced games only."""
from collections import defaultdict
from datetime import date, timedelta

from . import db

DAY = 86_400_000


def activity(path, created, now):
    """One row per match and UTC play date, ordered by first human score."""
    if not path:
        return []
    with db.at(path), db.connect() as c:
        return c.execute("""
            SELECT m.id, MIN(COALESCE(t.ts, m.started)) AS first_score,
                   MAX(CASE WHEN t.src='cam' THEN 1 ELSE 0 END), m.finished
            FROM throws t JOIN matches m ON m.id=t.match_id
            JOIN players p ON p.id=t.player_id
            WHERE p.bot IS NULL AND COALESCE(t.src,'') != 'bot'
              AND COALESCE(t.ts, m.started) BETWEEN ? AND ?
            GROUP BY m.id, CAST(COALESCE(t.ts, m.started) / 86400000 AS INTEGER)
            ORDER BY first_score, m.id
        """, (created, now)).fetchall()


def measures(created, now, rows):
    # None means the observation window is still open.
    today = now // DAY
    start = created // DAY
    days = {ts // DAY - start for _, ts, _, _ in rows}
    games = {mid for mid, *_ in rows}
    finished = {mid for mid, ts, _, end in rows if end is not None and ts <= end <= now}
    scored_early = bool(rows) and rows[0][1] < created + DAY
    result = {
        "Scored": bool(rows),
        "Finished": bool(finished),
        "One finished, no other game": bool(finished) and len(games) == 1,
        "2+ games": len(games) >= 2,
        "2+ days": len(days) >= 2,
        "Scored in 24h": scored_early if now >= created + DAY else None,
        "Repeat by day 7": len(days.intersection(range(8))) >= 2 if today >= start + 8 else None,
    }
    for day in (1, 7, 30):
        result[f"Day {day}"] = day in days if today > start + day else None
    return result


def groups(store, now):
    weeks = defaultdict(list)
    methods = defaultdict(list)
    total = []
    usage = store.usage(now)
    segments = {key: defaultdict(list) for key in ("Signup device", "Latest device", "Latest web session", "Desktop link", "Desktop sharing")}
    for account in store.accounts():
        created = account["created"]
        if account["admin"] or created > now:
            continue
        rows = activity(store.existing_account_db(account["id"]), created, now)
        values = measures(created, now, rows)
        u = usage[account["id"]]
        if u["install"]:
            segments["Desktop sharing"][u["platform"] or "Unknown"].append(values)
            continue
        segments["Signup device"][u["signup"]].append(values)
        segments["Latest device"][u["device"]].append(values)
        segments["Latest web session"][u["mode"]].append(values)
        segments["Desktop link"]["Linked" if u["linked"] else "Unlinked"].append(values)
        total.append(values)
        signup = date(1970, 1, 1) + timedelta(days=created // DAY)
        weeks[(signup - timedelta(days=signup.weekday())).isoformat()].append(values)
        if rows:
            methods["Camera" if rows[0][2] else "Manual"].append(values)
    return total, weeks, methods, segments
