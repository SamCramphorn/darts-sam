# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""How much the new features are used and how often they go wrong, counted by the day.

One table in host.db, feature_counts(day, what, n). `what` is one of the names below,
fixed here: no account, name, room or address is kept with a count, so a count can't be
traced to anyone (and an admin's own games can't be left out). hoststore.Store.count adds
to it, /admin shows it (admin.py). Off, nothing is counted and no app sends anything,
unless "features" in host.json has "featureCounts" (or is "all").
"""
# What is counted, as /admin says it, in the order it is shown.
COUNTS = {
    "invite.room.sent": "Room invites sent",
    "invite.room.accepted": "Room invites accepted",
    "invite.room.declined": "Room invites declined",
    "invite.league.sent": "League invites sent",
    "invite.league.accepted": "League invites accepted",
    "invite.league.declined": "League invites declined",
    "friend.requested": "Friend requests sent",
    "friend.accepted": "Friend requests accepted",
    "friend.declined": "Friend requests declined",
    "room.opened": "Rooms opened",
    "room.closed": "Rooms closed before a match dart",
    "room.expired": "Rooms left idle until they closed",
    "match.started": "Online matches started",
    "match.finished": "Online matches finished",
    "match.left": "Online matches a player left",
    "match.timeout": "Online matches claimed when the other player dropped out",
    "match.void": "Matches left or claimed that nobody won",
    "match.away": "Random matches left once the other player had gone (which counts as theirs)",
    "match.disputed": "Online matches with a disputed result",
    "search.started": "Searches for a random opponent",
    "search.found": "Random opponents found",
    "search.unanswered": "Random opponents found, but no match came of it",
    "search.stopped": "Searches for a random opponent given up",
    "connection.dropped": "Players who lost their connection in a match",
    "connection.resync": "Times an app was behind its room and was caught up",
    "quit.career": "Career matches given up",
    "quit.zombies": "Zombie Siege games given up",
    "error.online": "App errors: online",
    "error.career": "App errors: Career",
    "error.zombies": "App errors: Zombie Siege",
    "error.zombies3d": "Zombie Siege's 3D stage failed to load",
    "error.other": "App errors: everywhere else",
}
FROM_APP = frozenset(w for w in COUNTS if w.startswith("error."))  # what an app may send; the rest the server sees itself
