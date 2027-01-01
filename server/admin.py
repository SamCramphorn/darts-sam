# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""The trial's private pages, for whoever runs the hosted site.

  /admin            every account: set-up, how far along, games, how accurate the cameras were;
                    sorted and filtered from the address, e.g. /admin?sort=games&dir=desc&setup=paired
  /admin/active     active users dashboard: accounts with human darts on more than 2 days (3+ days)
  /admin/retention  retention cohorts and device breakdown
  /admin/reports    problem reports sent up by people's helpers, with the pictures
  /admin/feedback   what people have written
  /admin/player-reports  players reported by other players (playerreports.py)

Plain pages made here, no scripts. Only accounts signed in with a Google
address listed under "admins" in host.json see them; to anyone else these
addresses do not exist (404). Everything a person typed is escaped.
"""
import io
import json
import time
import zipfile
from datetime import datetime, timezone
from html import escape as e
from urllib.parse import urlencode

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse

from . import active, build, insight, reportsync, retention, subscriptions
from .featurecounts import COUNTS

STYLE = """
body { font: 15px/1.45 system-ui, sans-serif; margin: 0; background: #f6f5f1; color: #1c1c1c; }
header { background: #1c1c1c; color: #fff; padding: 10px 20px; display: flex; flex-wrap: wrap; gap: 22px; align-items: baseline; }
header a { color: #fff; } header b { font-size: 18px; }
main { padding: 16px 20px 60px; max-width: 1280px; }
table { border-collapse: collapse; width: 100%; background: #fff; }
th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #e3e0d8; vertical-align: top; }
th { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: #666; }
td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
.steps { white-space: nowrap; }
.steps span { display: inline-block; width: 12px; height: 12px; border-radius: 50%; background: #d8d4c8; margin-right: 3px; }
.steps span.on { background: #2e7d4f; }
.tiles { display: flex; gap: 12px; flex-wrap: wrap; margin: 0 0 18px; }
.tile { background: #fff; padding: 10px 14px; min-width: 120px; }
.tile.accent { border-left: 4px solid #2e7d4f; }
.tile b { display: block; font-size: 24px; }
.tile small { display: block; font-size: 12px; color: #666; margin-top: 2px; }
.grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 18px; margin: 0 0 22px; }
.bar { background: #ebe8df; height: 10px; min-width: 80px; border-radius: 3px; overflow: hidden; }
.bar i { display: block; height: 100%; background: #2e7d4f; }
.bar i.soft { background: #9aa0a6; }
.badge { display: inline-block; font-size: 11px; padding: 1px 6px; border-radius: 999px; background: #e3f2e9; color: #1f5c39; margin-left: 6px; font-weight: 600; }
.muted { color: #777; } .quote { white-space: pre-wrap; }
figure { display: inline-block; margin: 0 10px 14px 0; max-width: 400px; vertical-align: top; }
figure img { max-width: 100%; display: block; } figcaption { font-size: 13px; color: #555; }
h1 { font-size: 22px; } h2 { font-size: 17px; margin-top: 26px; }
th a { color: inherit; text-decoration: none; } th a:hover { text-decoration: underline; } th a.on { color: #1c1c1c; }
form.filter { display: flex; gap: 10px 16px; flex-wrap: wrap; align-items: end; margin: 0 0 12px; }
form.filter label { display: flex; flex-direction: column; font-size: 12px; color: #666; gap: 2px; }
form.filter input, form.filter select, form.filter button { font: inherit; padding: 4px 6px; }
"""

# The pages have no scripts, so the browser is told to run none: if something a
# person sent ever gets through unescaped, it still can't do anything.
CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
HEADERS = {"Cache-Control": "no-store", "Content-Security-Policy": CSP, "X-Content-Type-Options": "nosniff"}


def when(ms) -> str:
    if not ms:
        return "–"
    t = datetime.fromtimestamp(ms / 1000, timezone.utc)
    return f"{t.day} {t:%b %Y %H:%M}"  # not %-d: Windows has no such format


def pct(x) -> str:
    return "–" if x is None else f"{x * 100:.1f}%"


def page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<title>{e(title)} · Darts S.A.M trial</title><style>{STYLE}</style></head><body>
<header><b>Darts S.A.M trial</b><a href="/admin">People</a><a href="/admin/active">Active users</a><a href="/admin/retention">Retention</a><a href="/admin/reports">Reports</a><a href="/admin/player-reports">Player reports</a>
<a href="/admin/feedback">Feedback</a><a href="/">The app</a><span style="margin-left:auto;color:#aaa">Version {e(build.label())}</span></header><main><h1>{e(title)}</h1>{body}</main></body></html>""",
                        headers=HEADERS)


# The People table's columns: (sort key, heading, numeric?, value to sort by).
# Sorting and filtering are done here from the address (?sort=games&dir=desc&q=ann),
# so the page still needs no script.
COLUMNS = [
    ("who", "Who", False, lambda p: (p["nickname"] or "").lower()),
    ("email", "Email", False, lambda p: p["email"].lower()),
    ("path", "Path", False, lambda p: sum(p["steps"])),
    ("setup", "Set-up", False, lambda p: None if not (p["helper"] or p["phone"]["used"])
     else ((p["helper"] or {}).get("cameras") or 0, p["phone"]["games"])),
    ("games", "Games", True, lambda p: p["n"]["games"]),
    ("darts", "Darts", True, lambda p: p["n"]["darts"]),
    ("kept", "Camera darts kept", True, lambda p: p["n"]["kept"]),
    ("corrected", "Corrected", True, lambda p: p["n"]["corrected"]),
    ("missed", "Missed", True, lambda p: p["n"]["missed"]),
    ("accuracy", "Accuracy", True, lambda p: p["n"]["accuracy"]),
    ("days", "Days played", True, lambda p: p["n"]["days_played"]),
    ("sets", "Sets of darts", True, lambda p: (p["n"]["comparing"], p["n"]["sets"])),
    ("boards", "Boards", True, lambda p: (p["n"]["comparing_boards"], p["n"]["boards"])),
    ("time", "Time played", True, lambda p: p["n"]["played_ms"]),
    ("reports", "Reports", True, lambda p: p["reports"]),
    ("joined", "Joined", False, lambda p: p["created"]),
    ("signins", "Sign-ins", True, lambda p: p["signins"]),
    ("last", "Last signed in", False, lambda p: p["last_seen"]),
]
SORTS = {key: value for key, _, _, value in COLUMNS}
SETUPS = {"": "Anyone", "none": "No cameras", "paired": "Has cameras", "connected": "Connected now",
          "1": "1 camera", "2": "2 cameras", "3": "3 cameras", "4": "4+ cameras", "phone": "Phone camera"}
SEEN = {"": "Any time", "1": "Last 24 hours", "7": "Last 7 days", "30": "Last 30 days", "old": "Over 30 days ago"}

ACTIVE_COLUMNS = [
    ("who", "Who", False, lambda p: (p["nickname"] or "").lower()),
    ("days", "Days played", True, lambda p: (p["days_played"], p["last_played"] or 0)),
    ("games", "Games", True, lambda p: p["games"]),
    ("darts", "Darts", True, lambda p: p["darts"]),
    ("first", "First played", False, lambda p: p["first_played"]),
    ("last", "Last played", False, lambda p: p["last_played"]),
    ("span", "Span (days)", True, lambda p: p["span_days"]),
    ("setup", "Set-up", False, lambda p: None if not (p["helper"] or p["phone_used"])
     else ((p["helper"] or {}).get("cameras") or 0, p["phone_games"])),
    ("joined", "Joined", False, lambda p: p["created"]),
]
ACTIVE_SORTS = {key: value for key, _, _, value in ACTIVE_COLUMNS}
ACTIVE_MIN_DAYS = {
    "3": "Active (> 2 days / 3+)",
    "2": "2+ days",
    "5": "5+ days",
    "10": "10+ days",
    "1": "Any play (1+ days)",
    "0": "All accounts (0+ days)",
}
ACTIVE_RECENCY = {"": "Any time", "7": "Played in last 7 days", "30": "Played in last 30 days", "old": "Over 30 days ago"}
ACTIVE_ADMINS = {"": "Non-admins only", "1": "Include admins"}


def sort_active_rows(rows: list[dict], sort: str, desc: bool) -> list[dict]:
    value = ACTIVE_SORTS.get(sort)
    if not value:
        return rows
    have = [p for p in rows if value(p) is not None]
    return sorted(have, key=value, reverse=desc) + [p for p in rows if value(p) is None]


def filter_active_rows(rows: list[dict], q: str, min_days: int, recency: str, now_ms: int) -> list[dict]:
    q = q.strip().lower()

    def keep(p):
        if p["days_played"] < min_days:
            return False
        if q and q not in (p["nickname"] or "").lower():
            return False
        if recency:
            lp = p["last_played"]
            if lp is None:
                return False
            ago = now_ms - lp
            if recency == "old" and ago <= 30 * active.DAY:
                return False
            if recency.isdigit() and ago > int(recency) * active.DAY:
                return False
        return True

    return [p for p in rows if keep(p)]


def rel_day(ms: int | None, now_ms: int) -> str:
    if not ms:
        return "–"
    diff = (now_ms // active.DAY) - (ms // active.DAY)
    if diff <= 0:
        return "Today"
    if diff == 1:
        return "Yesterday"
    return f"{diff}d ago"


def sort_rows(rows: list[dict], sort: str, desc: bool) -> list[dict]:
    """Sorted by one column; people with nothing in it always go last."""
    value = SORTS.get(sort)
    if not value:
        return rows
    have = [p for p in rows if value(p) is not None]
    return sorted(have, key=value, reverse=desc) + [p for p in rows if value(p) is None]


def filter_rows(rows: list[dict], q: str, setup: str, reached: str, seen: str, now_ms: int) -> list[dict]:
    q = q.strip().lower()

    def keep(p):
        h = p["helper"]
        if q and q not in (p["nickname"] or "").lower():
            return False
        phone = p["phone"]["used"]
        if setup == "none" and (h or phone):
            return False
        if setup == "paired" and not (h or phone):
            return False
        if setup == "phone" and not phone:
            return False
        if setup == "connected" and not p["connected"]:
            return False
        if setup in ("1", "2", "3") and not (h and h["cameras"] == int(setup)):
            return False
        if setup == "4" and not (h and (h["cameras"] or 0) >= 4):
            return False
        if reached.isdigit() and int(reached) < len(insight.STEPS):
            if not p["steps"][int(reached)]:
                return False
        if seen:
            ago = now_ms - (p["last_seen"] or 0)
            if seen == "old" and ago <= 30 * 86400000:
                return False
            if seen.isdigit() and ago > int(seen) * 86400000:
                return False
        return True
    return [p for p in rows if keep(p)]


def options(choices: dict, chosen: str) -> str:
    return "".join(f'<option value="{e(k)}"{" selected" if k == chosen else ""}>{e(v)}</option>' for k, v in choices.items())


def make_router(store, relay, account) -> APIRouter:
    """account(request) -> the signed-in account or None."""
    router = APIRouter()

    def admin(request: Request):
        who = account(request)
        if not who or not who["admin"]:
            raise HTTPException(404, "Not Found")

    def people() -> list[dict]:
        snap = store.admin_people_data()
        usage = store.usage(int(time.time() * 1000))
        with store.connect() as c:
            emails = {r["account_id"]: subscriptions.masked(r["address"]) for r in
                      c.execute("SELECT account_id, address FROM subscriptions")}
        helpers, counts, cal, reports = snap["helpers"], snap["counts"], snap["calibrated"], snap["reports"]
        out = []
        for acc in snap["accounts"]:
            aid = acc["id"]
            helper = helpers.get(aid)
            corrected = counts.get((aid, "correction"), 0)
            db_path = store.existing_account_db(aid)
            n = insight.numbers(db_path, corrected) if db_path else insight.empty_numbers(corrected)
            calibrated, phone_found = cal.get(aid, (0, 0))
            phone = {"found": phone_found, "games": counts.get((aid, "phone-game"), 0),
                     "checks": counts.get((aid, "phone-check"), 0)}
            # only the phone camera asks "Which bed?": that shows it was used before games were counted
            phone["used"] = phone["found"] > 0 or phone["games"] > 0 or counts.get((aid, "asked"), 0) > 0
            out.append({**acc, "email": emails.get(aid, ""), "usage": usage.get(aid), "helper": helper, "connected": relay.connected(aid), "n": n, "phone": phone,
                        "steps": insight.steps(acc, helper, n, calibrated, phone["found"]),
                        # signing up signs you in; sign-ins after that were only counted from 1.4 on
                        "signins": counts.get((aid, "signup"), 0) + counts.get((aid, "signin"), 0),
                        "reports": reports.get(aid, 0)})
        return out

    @router.post("/admin/email/{aid}")
    def email_detail(request: Request, aid: str):
        admin(request)
        with store.connect() as c:
            row = subscriptions.current(c, aid)
        if not row:
            raise HTTPException(404, "No active subscription.")
        topics = ", ".join(label for key, label in (("updates", "Feature updates"), ("practice", "Practice and progress"))
                           if row[key])
        return page("Optional email", f'<p>{e(row["address"])}</p><p>Subscribed to {topics}.</p>'
                    '<p>Use this address only for the selected emails.</p>')

    @router.get("/admin/active")
    def active_dashboard(request: Request, q: str = "", min_days: str = "3", recency: str = "",
                         admins: str = "", sort: str = "", dir: str = ""):
        admin(request)
        now_ms = int(time.time() * 1000)
        min_days = min_days if min_days in ACTIVE_MIN_DAYS else "3"
        recency = recency if recency in ACTIVE_RECENCY else ""
        admins = "1" if admins == "1" else ""
        explicit_sort = sort if sort in ACTIVE_SORTS else ""
        active_sort = explicit_sort or "days"
        desc = (dir == "desc") if explicit_sort else True

        data = active.summary(store, now_ms, include_admins=(admins == "1"))
        rows = sort_active_rows(
            filter_active_rows(data["accounts"], q, int(min_days), recency, now_ms),
            active_sort,
            desc,
        )
        filters = {k: v for k, v in (
            ("q", q.strip()),
            ("min_days", min_days if min_days != "3" else ""),
            ("recency", recency),
            ("admins", admins),
        ) if v}

        total = data["total_accounts"]
        active_n = data["active_count"]
        avg_days = f'{data["avg_days_active"]:.1f}' if data["avg_days_active"] is not None else "–"
        tiles = (
            f'<div class="tile accent"><b>{active_n}</b>Active users (&gt; 2 days)'
            f'<small>{pct(data["active_pct"])} of {total} {"accounts" if admins else "non-admin accounts"}</small></div>'
            f'<div class="tile"><b>{data["active_7d_count"]}</b>Active in last 7 days'
            f'<small>{pct(data["active_7d_count"] / active_n) if active_n else "–"} of active users</small></div>'
            f'<div class="tile"><b>{data["active_30d_count"]}</b>Active in last 30 days'
            f'<small>{pct(data["active_30d_count"] / active_n) if active_n else "–"} of active users</small></div>'
            f'<div class="tile"><b>{data["almost_active_count"]}</b>Almost active (2 days)'
            f'<small>1 more play day to qualify</small></div>'
            f'<div class="tile"><b>{avg_days}</b>Avg play days (active)'
            f'<small>{data["active_games"]:,} games total</small></div>'
            f'<div class="tile"><b>{data["active_darts"]:,}</b>Darts by active users'
            f'<small>Human throws in saved games</small></div>'
        )

        max_bucket = max((b["accounts"] for b in data["buckets"]), default=0) or 1
        bucket_rows = "".join(
            f'<tr><td>{"<b>" + e(b["label"]) + "</b>" if b["is_active"] else e(b["label"])}</td>'
            f'<td class=n>{b["accounts"]}</td>'
            f'<td class=n>{pct(b["accounts"] / total) if total else "–"}</td>'
            f'<td><div class="bar"><i class="{"" if b["is_active"] else "soft"}" style="width:{b["accounts"] * 100 / max_bucket:.1f}%"></i></div></td>'
            f'<td class=n>{b["games"]:,}</td><td class=n>{b["darts"]:,}</td></tr>'
            for b in data["buckets"]
        )
        bucket_table = (
            "<div><h2>Play-day distribution</h2>"
            "<table><tr><th>Play days</th><th class=n>Users</th><th class=n>Share</th><th></th>"
            f"<th class=n>Games</th><th class=n>Darts</th></tr>{bucket_rows}</table></div>"
        )

        max_week = max((w["players"] for w in data["weeks"]), default=0) or 1
        week_rows = "".join(
            f'<tr><td>{e(w["week"])}</td>'
            f'<td class=n><b>{w["active_players"]}</b></td>'
            f'<td class=n>{w["players"]}</td>'
            f'<td><div class="bar"><i style="width:{w["active_players"] * 100 / max_week:.1f}%"></i></div></td>'
            f'<td class=n>{w["games"]:,}</td><td class=n>{w["darts"]:,}</td></tr>'
            for w in data["weeks"]
        )
        week_table = (
            "<div><h2>Weekly activity (last 12 weeks)</h2>"
            "<table><tr><th>Week of (UTC)</th><th class=n>Active users</th><th class=n>All players</th><th></th>"
            f"<th class=n>Games</th><th class=n>Darts</th></tr>{week_rows}</table></div>"
        )

        def setup_label(p):
            h = p["helper"]
            parts = []
            if h:
                cams = h["cameras"] if h["cameras"] is not None else "?"
                parts.append(f"{e(str(cams))} cam ({e(str(h['platform'] or '?'))})")
            if p["phone_used"]:
                parts.append("phone cam")
            return "; ".join(parts) or "manual"

        def user_row(p):
            badge = '<span class="badge">Active</span>' if p["active"] else ""
            adm = " (admin)" if p["admin"] else ""
            last_str = f'{when(p["last_played"])} <span class="muted">({e(rel_day(p["last_played"], now_ms))})</span>' if p["last_played"] else "–"
            return (
                f'<tr><td><b>{e(p["nickname"])}</b>{adm}{badge}</td>'
                f'<td class=n><b>{p["days_played"]}</b></td>'
                f'<td class=n>{p["games"]:,}</td>'
                f'<td class=n>{p["darts"]:,}</td>'
                f'<td>{when(p["first_played"])}</td>'
                f'<td>{last_str}</td>'
                f'<td class=n>{p["span_days"]}</td>'
                f'<td>{setup_label(p)}</td>'
                f'<td>{when(p["created"])}</td></tr>'
            )

        def heading(key, name, numeric, _):
            on = key == active_sort
            down = (not desc) if on else (numeric or key in ("first", "last", "joined", "setup"))
            link = "/admin/active?" + urlencode({**filters, "sort": key, "dir": "desc" if down else "asc"})
            mark = (" ▼" if desc else " ▲") if on else ""
            return f'<th{" class=n" if numeric else ""}><a href="{e(link)}"{" class=on" if on else ""}>{e(name)}{mark}</a></th>'

        hidden = "".join(
            f'<input type="hidden" name="{k}" value="{e(v)}">'
            for k, v in (("sort", explicit_sort), ("dir", dir)) if explicit_sort
        )
        form = (
            f'<form class="filter" method="get" action="/admin/active">'
            f'<label>Name<input type="search" name="q" value="{e(q.strip())}"></label>'
            f'<label>Threshold<select name="min_days">{options(ACTIVE_MIN_DAYS, min_days)}</select></label>'
            f'<label>Last played<select name="recency">{options(ACTIVE_RECENCY, recency)}</select></label>'
            f'<label>Accounts<select name="admins">{options(ACTIVE_ADMINS, admins)}</select></label>'
            f'{hidden}<button type="submit">Filter</button>'
            + (f'<span class="muted">Showing {len(rows)} of {total} · <a href="/admin/active">Reset</a></span>'
               if filters or explicit_sort else f'<span class="muted">Showing {len(rows)} of {total}</span>')
            + "</form>"
        )
        user_table = (
            "<table><tr>" + "".join(heading(*c) for c in ACTIVE_COLUMNS) + "</tr>"
            + "".join(user_row(p) for p in rows) + "</table>"
        ) if rows else '<p class="muted">No users match this filter.</p>'

        legend = (
            '<p class="muted">Active user: an account that has thrown human darts in saved games on more than 2 distinct UTC days (3+ days). '
            "Bot throws, remote stand-ins, empty games with no darts, and anonymous desktop-sharing installs are excluded. "
            "Weekly activity shows how many distinct users threw darts in each UTC week (Monday–Sunday), and how many of them are lifetime active users (&gt; 2 days). "
            "Span is the number of calendar days from first play to last play, inclusive. Times are UTC.</p>"
        )
        return page(
            "Active users",
            f'<div class="tiles">{tiles}</div>'
            f'<div class="grid-2">{bucket_table}{week_table}</div>'
            f'<h2>Users</h2>{form}{user_table}{legend}',
        )

    @router.get("/admin/retention")
    def retention_report(request: Request):
        admin(request)
        total, weeks, methods, segments = retention.groups(store, int(time.time() * 1000))


        def table(label, groups, columns):
            head = "".join(f"<th>{e(key)}</th>" for key in columns)
            body = []
            for name, group in groups:
                cells = []
                for key in columns:
                    eligible = [row[key] for row in group if row[key] is not None]
                    hits, n = sum(eligible), len(eligible)
                    value = f"<b>{pct(hits / n)}</b><br>{hits}/{n}" if n else "–"
                    cells.append(f'<td class="n">{value}</td>')
                body.append(f"<tr><th>{e(name)}</th><td>{len(group)}</td>{''.join(cells)}</tr>")
            return (f'<div style="overflow:auto"><table><tr><th>{label}</th><th>Accounts</th>{head}</tr>'
                    + "".join(body) + "</table></div>")

        downloads = ", ".join(f"{e(platform)} {count}" for platform, count in store.downloads().items())
        breakdown = "<h2>Devices and desktop use</h2><p>Device types are estimates. Older signups have unknown devices. " \
                    "Latest device and web session use the last reported app open after signup. A linked computer " \
                    "can work alongside a browser or installed web app.</p>"
        for title, groups in segments.items():
            if title == "Desktop sharing":
                breakdown += ("<h2>Desktop downloads and sharing</h2><p>Download requests since counting began · "
                              + (downloads or "None") + ". Excludes range requests. Updates and retries may count. "
                              "A request does not prove installation.</p><p>Unlinked desktop installs that opted into "
                              "sharing are counted separately from signups. Days here start when sharing began.</p>")
            if groups:
                breakdown += table(title, sorted(groups.items()), ["Scored", "Finished", "2+ days", "Day 7"])
        if not total:
            return page("Retention", "<p>No non-admin signups yet.</p>" + breakdown)
        overall = [("All signups", total)]
        return page("Retention",
            "<p>Non-admin accounts with synced play measured from signup. Each percentage shows "
            "accounts meeting the goal over eligible accounts. A dash means nobody is eligible yet.</p>"
            "<h2>Play since signup</h2>"
            + table("Group", overall, ["Scored", "Finished", "One finished, no other game", "2+ games", "2+ days"])
            + "<p>Scored includes a manual visit or a miss. Empty games and bot throws are excluded. "
            "These lifetime totals include recent signups, so use the fixed windows below to compare weeks.</p>"
            "<h2>Signup week</h2><p>Weeks start Monday. Day 1, 7 and 30 measure play on that exact UTC "
            "date after signup. Repeat means play on at least two dates from signup day through day 7. "
            "Each column waits for its full window to close.</p>"
            + table("Week of", overall + sorted(weeks.items(), reverse=True),
                    ["Scored in 24h", "Repeat by day 7", "Day 1", "Day 7", "Day 30"])
            + breakdown + "<h2>First game scoring method</h2>"
            + (table("Method", sorted(methods.items()), ["Finished", "2+ days", "Day 7", "Day 30"])
               if methods else "<p>No scores yet.</p>")
            + "<p>Camera means a camera score was saved in the first game on its first play date. "
            "Manual includes all other scoring. Finished counts any completed game. "
            "Unsynced and pre-signup scores are excluded. Shared boards can include other players. "
            "Scores missing a timestamp use the game start.</p>")

    @router.get("/admin")
    def home(request: Request, q: str = "", setup: str = "", reached: str = "", seen: str = "",
             sort: str = "", dir: str = ""):
        admin(request)
        everyone = people()
        setup = setup if setup in SETUPS else ""
        seen = seen if seen in SEEN else ""
        explicit_sort = sort if sort in SORTS else ""
        active_sort = explicit_sort or "last"
        desc = (dir == "desc") if explicit_sort else True
        rows = sort_rows(filter_rows(everyone, q, setup, reached, seen, int(time.time() * 1000)), active_sort, desc)
        filters = {k: v for k, v in (("q", q.strip()), ("setup", setup), ("reached", reached), ("seen", seen)) if v}

        def accuracy(group):
            kept = sum(p["n"]["kept"] for p in group)
            judged = kept + sum(p["n"]["corrected"] + p["n"]["missed"] for p in group)
            return (kept / judged if judged else None), judged
        overall, judged = accuracy(rows)
        tiles = "".join(f'<div class="tile"><b>{sum(1 for p in rows if p["steps"][i])}</b>{e(name)}</div>'
                        for i, name in enumerate(insight.STEPS))
        tiles += f'<div class="tile"><b>{pct(overall)}</b>Accuracy, {judged} camera darts</div>'
        tiles += f'<div class="tile"><b>{sum(p["signins"] for p in rows)}</b>Sign-ins</div>'
        tiles += (f'<div class="tile"><b>{sum(p["n"]["comparing"] for p in rows)}</b>Players with 2+ sets to compare,'
                  f' {sum(p["n"]["sets"] for p in rows)} sets</div>')
        tiles += (f'<div class="tile"><b>{sum(p["n"]["comparing_boards"] for p in rows)}</b>Players with 2+ boards to compare,'
                  f' {sum(1 for p in rows if p["n"]["boards"] > 1)} accounts with 2+ boards</div>')
        # Someone with both a computer's cameras and a phone is put with the computer's.
        by_cams = {}
        for p in rows:
            if p["helper"] and p["helper"]["cameras"] is not None:
                by_cams.setdefault(p["helper"]["cameras"], []).append(p)
            elif p["phone"]["used"] and not p["helper"]:
                by_cams.setdefault("phone", []).append(p)
        named = lambda cams: "Phone camera" if cams == "phone" else f"{cams} camera{'s' if cams != 1 else ''}"  # noqa: E731
        split = "".join(f"<tr><td>{e(named(cams))}</td><td class=n>{len(group)}</td>"
                        f"<td class=n>{pct(accuracy(group)[0])}</td><td class=n>{accuracy(group)[1]}</td></tr>"
                        for cams, group in sorted(by_cams.items(), key=lambda kv: (kv[0] == "phone", str(kv[0]).zfill(3))))

        def row(p):
            h, n, ph = p["helper"], p["n"], p["phone"]
            parts = [] if not h else [
                f'{e(str(h["cameras"] if h["cameras"] is not None else "?"))} cameras ({e(str(h["calibrated"] or 0))} calibrated), '
                f'{e(str(h["platform"] or "?"))}{", connected now" if p["connected"] else ""}']
            if ph["used"]:
                warned = f', {ph["checks"]} warned' if ph["checks"] else ""
                parts.append(f'phone camera ({ph["found"]} found the board{warned}, {ph["games"]} game{"s" if ph["games"] != 1 else ""})')
            setup = "; ".join(parts) or "no cameras"
            usage = p["usage"]
            if usage:
                if usage["install"]:
                    setup += "<br>Desktop sharing"
                else:
                    setup += (f'<br>Signup · {e(usage["signup"])}'
                              f'<br>Latest open · {e(usage["device"])} / {e(usage["mode"])}')
            steps = "".join(f'<span class="{"on" if on else ""}" title="{e(name)}"></span>' for on, name in zip(p["steps"], insight.STEPS))
            email = (f'<form method="post" action="/admin/email/{e(p["id"])}">'
                     f'<button type="submit">{e(p["email"])}</button></form>' if p["email"] else "—")
            games = ", ".join(f"{e(g)} {c}" for g, c in n["by_game"].items())
            comparing = f' ({n["comparing"]} comparing)' if n["comparing"] else ""
            on_boards = f' ({n["comparing_boards"]} comparing)' if n["comparing_boards"] else ""
            return (f'<tr><td><b>{e(p["nickname"])}</b>{" (admin)" if p["admin"] else ""}</td>'
                    f'<td>{email}</td><td class=steps>{steps}</td>'
                    f'<td>{setup}</td><td class=n title="{games}">{n["games"]}</td><td class=n>{n["darts"]}</td>'
                    f'<td class=n>{n["kept"]}</td><td class=n>{n["corrected"]}</td><td class=n>{n["missed"]}</td>'
                    f'<td class=n><b>{pct(n["accuracy"])}</b></td><td class=n>{n["days_played"]}</td>'
                    f'<td class=n>{n["sets"]}{comparing}</td><td class=n>{n["boards"]}{on_boards}</td>'
                    f'<td class=n>{n["played_ms"] // 3600000}h {n["played_ms"] // 60000 % 60:02d}m</td>'
                    f'<td class=n><a href="/admin/reports?who={e(p["id"])}">{p["reports"]}</a></td>'
                    f'<td>{when(p["created"])}</td><td class=n>{p["signins"]}</td><td>{when(p["last_seen"])}</td></tr>')
        def heading(key, name, numeric, _):
            # a click sorts by the column; a second click turns it round. Numbers start biggest first.
            on = key == active_sort
            down = (not desc) if on else (numeric or key in ("joined", "last", "path", "setup"))
            link = "/admin?" + urlencode({**filters, "sort": key, "dir": "desc" if down else "asc"})
            mark = (" ▼" if desc else " ▲") if on else ""
            return f'<th{" class=n" if numeric else ""}><a href="{e(link)}"{" class=on" if on else ""}>{e(name)}{mark}</a></th>'
        table = ("<table><tr>" + "".join(heading(*c) for c in COLUMNS) + "</tr>"
                 + "".join(row(p) for p in rows) + "</table>") if rows else '<p class="muted">Nobody matches.</p>'
        steps_choice = {"": "Anywhere"} | {str(i): name for i, name in enumerate(insight.STEPS) if i}
        hidden = "".join(f'<input type="hidden" name="{k}" value="{e(v)}">'
                         for k, v in (("sort", explicit_sort), ("dir", dir)) if explicit_sort)
        form = (f'<form class="filter" method="get" action="/admin">'
                f'<label>Name<input type="search" name="q" value="{e(q.strip())}"></label>'
                f'<label>Set-up<select name="setup">{options(SETUPS, setup)}</select></label>'
                f'<label>Got as far as<select name="reached">{options(steps_choice, reached)}</select></label>'
                f'<label>Last signed in<select name="seen">{options(SEEN, seen)}</select></label>'
                f'{hidden}<button type="submit">Filter</button>'
                + (f'<span class="muted">Showing {len(rows)} of {len(everyone)} · <a href="/admin">Clear</a></span>'
                   if filters or explicit_sort else "")
                + "</form>")
        legend = ('<p class="muted">Path: ' + " → ".join(insight.STEPS) + ". Kept: camera darts left as scored. Corrected: "
                  "camera darts undone and entered by hand. Missed: darts entered by hand in a game the cameras were "
                  "scoring. Accuracy = kept ÷ (kept + corrected + missed). Time played: every game from its start to its winning "
                  "(or, if not finished, last) dart. Sign-ins: times they signed in, sign-up included; staying signed in "
                  "(90 days on a device) is not a new one, and sign-ins before version 1.4 were not counted. Phone camera: times "
                  "it found the board, times it warned the picture was too dark, small or steep, and games it scored darts "
                  "in; counted from the release after 1.8.2. Times are UTC.</p>")
        cams = (f"<h2>Accuracy by set-up</h2><table style='width:auto'><tr><th>Set-up</th><th class=n>People</th>"
                f"<th class=n>Accuracy</th><th class=n>Camera darts</th></tr>{split}</table>") if split else ""
        # Games finished and darts thrown, by everyone: the signed in from their own games, guests from
        # the one count each finished game sends (hoststore.played). Not filtered: it is the whole site.
        played = store.played(int(time.time() * 1000))
        spans = (("today", "Today"), ("week", "Last 7 days"), ("all", "All time"))
        played = ("<h2>Games played</h2><table style='width:auto'><tr><th></th>"
                  + "".join(f"<th class=n>{name}: games</th><th class=n>darts</th>" for _, name in spans) + "</tr>"
                  + "".join(f"<tr><td>{who}</td>" + "".join(f"<td class=n>{played[key][k][0]}</td><td class=n>{played[key][k][1]}</td>"
                                                           for k, _ in spans) + "</tr>"
                            for key, who in (("signed_in", "Signed in"), ("guests", "Guests")))
                  + "</table><p class=\"muted\">Games: finished games. Today: since midnight UTC.</p>")
        if store.counting:
            counts = store.feature_counts(int(time.time() * 1000))
            played += ("<h2>New features</h2><table style='width:auto'><tr><th></th>"
                       + "".join(f"<th class=n>{name}</th>" for _, name in spans) + "</tr>"
                       + "".join(f"<tr><td>{e(label)}</td>" + "".join(f"<td class=n>{n}</td>" for n in counts.get(what, (0, 0, 0)))
                                 + "</tr>" for what, label in COUNTS.items())
                       + "</table><p class=\"muted\">Counted by the day (UTC), with nothing of who: admins' own are in here too. "
                         "The last 7 days include today.</p>")
        return page("People", f'<div class="tiles">{tiles}</div>{played}{form}{table}{legend}{cams}')

    @router.get("/admin/feedback")
    def feedback(request: Request):
        admin(request)
        rows = "".join(
            f'<tr><td>{when(f["ts"])}</td><td><b>{e(f["nickname"])}</b></td><td class=quote>{e(f["text"])}</td>'
            f'<td class=muted>{e(json.dumps(f["detail"]))}</td></tr>' for f in store.feedback())
        return page("Feedback", f"<table><tr><th>When</th><th>Who</th><th>What they said</th><th>From</th></tr>{rows}</table>"
                    if rows else '<p class="muted">Nothing yet.</p>')

    @router.get("/admin/reports")
    def reports(request: Request, who: str | None = None):
        admin(request)
        rows = "".join(
            f'<tr><td>{when(r["ts"])}</td><td><b>{e(r["nickname"])}</b></td>'
            f'<td><a href="/admin/reports/{r["account_id"]}/{e(r["id"])}">{e(r["summary"] or r["id"])}</a></td>'
            f'<td>{e(r["expected"])}</td><td class=quote>{e(r["note"])}</td><td class=n>{r["bytes"] / 2**20:.1f} MB</td></tr>'
            for r in store.reports(who))
        return page("Problem reports", "<table><tr><th>Received</th><th>Who</th><th>What the cameras decided</th>"
                    f"<th>Should have been</th><th>Their note</th><th class=n>Size</th></tr>{rows}</table>"
                    '<p class="muted">Kept for 60 days.</p>' if rows else '<p class="muted">None yet.</p>')

    def folder_of(account_id: str, report_id: str):
        try:
            folder = store.report_folder(account_id, report_id)
        except ValueError:
            raise HTTPException(404, "Not Found")
        if store.report(account_id, report_id) is None or not folder.is_dir():
            raise HTTPException(404, "Not Found")
        return folder

    @router.get("/admin/reports/{account_id}/{report_id}")
    def report(request: Request, account_id: str, report_id: str):
        admin(request)
        folder = folder_of(account_id, report_id)
        row = store.report(account_id, report_id)
        try:
            r = json.loads((folder / "report.json").read_text())
        except (OSError, ValueError):
            r = {}
        base = f"/admin/reports/{account_id}/{e(report_id)}"

        def part(p):
            if not isinstance(p, dict):
                return ""
            lines, cams = p.get("lines") or [], list((p.get("cameras") or {}).values())
            pics = "".join(
                f'<figure><a href="{base}/{e(str(c.get("seen")))}"><img src="{base}/{e(str(c.get("seen")))}" alt=""></a>'
                f'<figcaption>{e(str(lines[i]) if i < len(lines) else "")}</figcaption></figure>'
                for i, c in enumerate(cams) if isinstance(c, dict) and reportsync.SAFE_FILE.match(str(c.get("seen"))))
            return f'<h2>{e(str(p.get("summary", "")))}</h2>{pics}'
        app = r.get("app") or {}
        said = (f'<p><b>Should have been:</b> {e(row["expected"]) or "<span class=muted>not said</span>"}<br>'
                f'<b>Their note:</b> <span class=quote>{e(row["note"]) or "<span class=muted>none</span>"}</span></p>')
        context = (f'<p class="muted">{e(row["nickname"])} · received {when(row["ts"])} · game {e(str(app.get("game", "?")))} · '
                   f'the app showed this visit as {e(json.dumps([d.get("label") for d in app.get("visit") or [] if isinstance(d, dict)]))} · '
                   f'<a href="{base}/download.zip">Download everything</a> (for <code>python -m server.replay</code>)</p>')
        looks = r.get("looks") if isinstance(r.get("looks"), list) else []
        body = said + context + "".join(part(p) for p in reversed(looks)) + part(r.get("now"))
        body += ('<p class="muted">Red is what changed in the picture, green is the board as the calibration has it, yellow '
                 "the line of the dart, the cyan ring that camera's tip, and the magenta cross what was scored. Newest first.</p>")
        return page(f"Report {report_id}", body)

    @router.get("/admin/reports/{account_id}/{report_id}/download.zip")
    def download(request: Request, account_id: str, report_id: str):
        admin(request)
        folder = folder_of(account_id, report_id)
        data = io.BytesIO()
        with zipfile.ZipFile(data, "w", zipfile.ZIP_STORED) as z:
            for p in sorted(folder.iterdir()):
                if p.is_file() and reportsync.SAFE_FILE.match(p.name):
                    z.write(p, f"{report_id}/{p.name}")
        return Response(data.getvalue(), media_type="application/zip",
                        headers={"Content-Disposition": f'attachment; filename="{report_id}.zip"'})

    @router.get("/admin/reports/{account_id}/{report_id}/{name}")
    def report_file(request: Request, account_id: str, report_id: str, name: str):
        admin(request)
        folder = folder_of(account_id, report_id)
        if not reportsync.SAFE_FILE.match(name) or not (folder / name).is_file():
            raise HTTPException(404, "Not Found")
        return FileResponse(folder / name, headers={"Cache-Control": "private, max-age=3600"})

    return router
