# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""New features that are not released yet: each has a name here and is off until
it is turned on. Off, the app doesn't show it and the server refuses it.

The hosted site: "features" in host.json. The server at home: the environment
variable DARTSSAM_FEATURES, or else "features" in config.json. Each is "all", a
list of names, or names with commas between them.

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
    "playerReports": "reporting another player of a room, or something they wrote",
    "playerBlock": "blocking another player from the room you are both in, with no chat, voice or camera between you",
    "accountSuspend": "suspending an account from online play, on /admin/player-reports",
    "onlineRules": "a yes to the rules for online play (web/terms.html) before any of it",
    "dataExport": "\"Download my data\": everything of an account's in one zip",
    "featureCounts": "daily counts of how the new features are used, on /admin",
    "career": "Career Mode",
    "zombies": "Zombie Siege",
    "siegeModels": "Zombie Siege's new 3D models",
    "cameraIds": "Windows and macOS: cameras named by the system's own id",
    "phoneScoring": "a switch over the board: type the total, tap each dart on a grid, or tap the board",
}
NEEDS_ONLINE = {"bullOff", "inviteBell", "onlineTournaments", "onlineLeagues", "invitePreviews", "boardSnaps"}
# What web/terms.html says players can do, and what happens to those who break the rules: it isn't asked for without them.
RULES_NEED = {"online", "playerReports", "playerBlock", "accountSuspend"}
HOME = {"career", "zombies", "siegeModels", "cameraIds", "phoneScoring"}  # what a server at home has: no accounts there, so nothing online


def parse(value) -> frozenset:
    """The names turned on. ValueError for one there is no feature of."""
    if value is None:
        return frozenset()
    if isinstance(value, str):
        value = [v.strip() for v in value.split(",") if v.strip()]
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise ValueError('"features" should be "all" or a list of names')
    if "all" in value:
        return frozenset(NAMES)
    if unknown := sorted(set(value) - set(NAMES)):
        raise ValueError(f'"features": there is no {", ".join(unknown)}. There are: {", ".join(NAMES)}')
    names = frozenset(value)
    if "onlineRules" in names and (missing := sorted(RULES_NEED - names)):
        raise ValueError(f'"features": onlineRules needs {", ".join(missing)} too: the rules promise them')
    return names if "online" in names else names - NEEDS_ONLINE


def home(config: dict) -> frozenset:
    """What is on at a server at home. A name it doesn't know turns nothing on, and it still starts."""
    try:
        return parse(os.environ.get("DARTSSAM_FEATURES") or config.get("features")) & HOME
    except ValueError as e:
        print("features: none turned on:", e, flush=True)
        return frozenset()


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
