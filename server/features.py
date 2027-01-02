# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""New features, each with a name here. One that is not released yet is off until
it is turned on: off, the app doesn't show it and the server refuses it. One that
is released (RELEASED) is on for everybody, and can still be turned off.

The hosted site: "features" in host.json. The server at home: the environment
variable DARTSSAM_FEATURES, or else "features" in config.json. Each is "all", a
list of names, or names with commas between them. "-pullOut" turns that one off.

Admins of the hosted site see everything, on or off, and what an admin has made
(a room, a tournament, a league) is open to the people they ask in. A site run
with "dev": true and no "features" at all refuses nothing: the app hides what is
off, and shows it with ?online=1 and the like (web/screens/home.js, featureOn).

Privacy and security rules are never put behind a name here.
"""
import os

NAMES = {
    "tvLogin": "sign in on a TV by scanning a QR code on a phone",
    "online": "rooms, friends and the Online screen",
    "bullOff": "closest to the bull throws first, in online matches",
    "inviteBell": "the bell with the invites still to be answered",
    "onlineTournaments": "tournaments between accounts",
    "onlineLeagues": "leagues between accounts",
    "invitePreviews": "a shared room link that shows the match in messaging apps",
    "boardSnaps": "sending close-ups of your darts to the room, for players who choose to",
    "onlineNotices": "a notice and a Chat button in an online match's Simple mode and TV view, which hide its chat, reactions and call",
    "playerReports": "reporting another player of a room, or something they wrote",
    "playerBlock": "blocking another player from the room you are both in, with no chat, voice or camera between you",
    "accountSuspend": "suspending an account from online play, on /admin/player-reports",
    "onlineRules": "a yes to the rules for online play (web/terms.html) before any of it",
    "matchmaking": "Find a match: 501 against somebody you don't know, picked by online average, and stars for each other after it",
    "dataExport": "\"Download my data\": everything of an account's in one zip",
    "featureCounts": "daily counts of how the new features are used, on /admin, and Google Analytics told which games were online matches",
    "career": "Career Mode",
    "zombies": "Zombie Siege",
    "siegeModels": "Zombie Siege's new 3D models",
    "cameraIds": "Windows and macOS: cameras named by the system's own id",
    "phoneScoring": "a switch over the board: type the total, tap each dart on a grid, or tap the board",
    "phoneGame": "a game's own layout on a phone: everything in its place, and nothing that scrolls",
    "throwAnalyser": "a video of your throw, looked at on your own device",
    "pullOut": "pulling one or two darts out shows the rest of the visit as misses; a dart that drops out by itself doesn't end it",
    "shotClock": "the shot clock on one device: off in a new tournament, and running out records nothing",
    "typedDarts": "typing a dart on a keyboard (T20, D16, 50, Enter); the TV view moves from T to Shift+T",
    "easierStart": "the quicker box for adding players, the shorter welcome page and a guest's own games on Home",
    "tournamentDesk": "a tournament on one device: paste a list of names, \"Not here?\" and the new set-up screen",
    "dailyCard": "Home's daily challenge as a card like Play Now; the tour, demo and reminder for new players only",
    "newDefaults": "somebody new starts with the TV view, Simple mode and a caller who says each dart; Simple mode has Cricket's marks",
    "reactionClips": "a short cartoon after an X01 visit; each player's setting, off until chosen",
    "gameSettingsFirst": "In game first in Settings, and the section it opens on",
}
# On for everybody, wherever nothing is said about them. The app has the same list (RELEASED in web/account.js),
# for when it opens before the server has answered, or with no network.
RELEASED = frozenset({"dataExport", "phoneScoring", "phoneGame", "pullOut", "shotClock", "typedDarts", "easierStart",
                      "tournamentDesk", "dailyCard", "newDefaults"})  # (2.13)
NEEDS_ONLINE = {"bullOff", "inviteBell", "onlineTournaments", "onlineLeagues", "invitePreviews", "boardSnaps", "onlineNotices"}
# What has to be on with these, and why: the site doesn't start without them.
NEEDS = {
    # (what web/terms.html says players can do, and what happens to those who break the rules)
    "onlineRules": ({"online", "playerReports", "playerBlock", "accountSuspend"}, "the rules promise them"),
    # (Google Play too asks for rules people have said yes to, for reporting and for blocking where they meet each other)
    "matchmaking": ({"online", "playerReports", "playerBlock", "accountSuspend", "onlineRules"},
                    "strangers have to know the rules and be able to report and block each other, and a cheat has to be stopped"),
}
HOME = {"career", "zombies", "siegeModels", "cameraIds", "phoneScoring", "phoneGame", "throwAnalyser", "pullOut", "shotClock", "typedDarts",
        "easierStart", "tournamentDesk", "dailyCard", "newDefaults",
        "reactionClips", "gameSettingsFirst"}  # what a server at home has: no accounts there, so nothing online


def parse(value) -> frozenset:
    """The names that are on: those released, and what `value` says. ValueError for one there is no feature of."""
    if value is None:
        return RELEASED
    if isinstance(value, str):
        value = [v.strip() for v in value.split(",") if v.strip()]
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise ValueError('"features" should be "all" or a list of names')
    off = {v[1:] for v in value if v.startswith("-")}
    on = {v for v in value if not v.startswith("-")}
    if unknown := sorted((on - {"all"} | off) - set(NAMES)):
        raise ValueError(f'"features": there is no {", ".join(unknown)}. There are: {", ".join(NAMES)}')
    names = frozenset((set(NAMES) if "all" in on else RELEASED | on) - off)
    for name, (needs, why) in NEEDS.items():
        if name in names and (missing := sorted(needs - names)):
            raise ValueError(f'"features": {name} needs {", ".join(missing)} too: {why}')
    return names if "online" in names else names - NEEDS_ONLINE


def home(config: dict) -> frozenset:
    """What is on at a server at home. With a name it doesn't know it is what is released, and it still starts."""
    try:
        return parse(os.environ.get("DARTSSAM_FEATURES") or config.get("features")) & HOME
    except ValueError as e:
        print("features: only the released ones are on:", e, flush=True)
        return RELEASED & HOME


class Site:
    """The hosted site's: which are on, and for whom."""

    def __init__(self, settings: dict, store):
        self.names = parse(settings.get("features"))
        self.lenient = bool(settings.get("dev")) and "features" not in settings
        self.store = store

    def on(self, name: str, who: dict | None = None, owner: str | None = None) -> bool:
        """Whether the account `who` may use it, or use what the account id `owner` made with it."""
        return (name in self.names or self.lenient or bool(who and who.get("admin"))
                or bool(owner and self.store.is_admin(owner)))
