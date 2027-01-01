# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""What the privacy page, the rules, the FAQ and the app's own screens say about Find a match, against what the server
does: every number in those words is one of the server's. Change it there, and this names what still says the old one.
Run: python -m tests.test_findwords
"""
from html.parser import HTMLParser
from pathlib import Path

from server import matchmaking, onlineform, playerreports, rooms

WEB = Path(__file__).resolve().parent.parent / "web"
HOUR, DAY = 3600_000, 24 * 3600_000

SAID = [  # (what the server has, what the words mean, the words, where they are said)
    ([matchmaking.MATCH[k] for k in ("start", "in", "out", "legs", "sets")], [501, "straight", "double", 2, 1],
     "The match is 501, double out, first to 2 legs.", ("faq",)),
    (matchmaking.GAP_ANY_AFTER, 120, "after two minutes it can be anybody", ("faq",)),
    (matchmaking.ANSWER_MS, 30_000, "you both have 30 seconds to press Play", ("faq",)),
    (matchmaking.HOLD_MOST, 180, "look for somebody else first, for up to three minutes", ("terms", "privacy", "faq")),
    (onlineform.WINDOW, 600, "over about the last 600 of those darts", ("privacy",)),
    (onlineform.WINDOW, 600, "over about your last 600 darts", ("faq",)),
    (onlineform.COUNT_FROM, 3, "once three people who have finished", ("terms", "faq")),
    (onlineform.COUNT_FROM, 3, "It starts with three people and moves three at a time", ("privacy",)),
    (onlineform.COUNT_FROM, 3, "moves three people at a time", ("faq",)),
    (onlineform.RATE_MS, 24 * HOUR, "For 24 hours after the match you can", ("terms", "faq")),
    (onlineform.STARS_MS, 365 * DAY, "Stars are deleted after a year", ("privacy", "faq")),
    (onlineform.STARS_MS, 365 * DAY, "apart in Find a match for a year", ("terms",)),
    (onlineform.STARS_MS, 365 * DAY, "keeps you apart for a year after you give them 1 star", ("faq",)),
    (playerreports.KEPT_MS, 60 * DAY, "is deleted with it, after 60 days", ("privacy",)),
    (playerreports.KEPT_MS, 60 * DAY, "for 60 days after you report them", ("faq",)),
    (playerreports.VISITS_KEPT, 600, "every visit (up to the last 600)", ("privacy",)),
    (onlineform.MATCHES_FROM, 3, "who have finished 3 online matches", ("terms", "privacy", "faq")),
    (onlineform.RATE_MS, DAY, "moves three at a time, a day late", ("privacy",)),
    (onlineform.RATE_MS, DAY, "It is a day behind and moves three people at a time", ("faq",)),
    (onlineform.MATCHES_MS, 8 * DAY, "What your online average is worked out from is kept for 8 days.", ("privacy",)),
    (onlineform.WINDOW, 600, "Of what is older, the site keeps about the last 600 darts.", ("privacy",)),
    (rooms.FREE_MS, 20_000, "have been gone for 20 seconds, you can leave", ("terms", "faq")),
    (rooms.GRACE_SECONDS, 120, "After two minutes you can end the match, and you win it if a leg was finished.", ("faq",)),
    (rooms.STALL_MS, 3 * 60_000, "turn takes longer than 3 minutes", ("terms", "faq")),
    ([matchmaking.NOES_MOST, matchmaking.NOES_MS], [3, HOUR], "Say Not now, or don't answer, three times within an hour", ("terms", "faq")),
    (matchmaking.PAUSE_MS, 5 * 60_000, "you wait 5 minutes before you can look again", ("terms", "faq")),
    # the app's sentences, in web/screens (their translations are held to them by tests/i18n.test.mjs)
    (matchmaking.ANSWER_MS, 30_000, "and you then have 30 seconds to press Play.", ("app",)),
    (matchmaking.AWAY_MS, 20_000, "The search stops if this takes more than 20 seconds.", ("app",)),
    (matchmaking.NOES_MOST, 3, "You said no to three players or missed them.", ("app",)),
    (matchmaking.HOLD_MOST, 180, "better rated players look for somebody else first, for up to three minutes.", ("app",)),
    ([onlineform.COUNT_FROM, onlineform.RATE_MS], [3, DAY], "They show a day or more after 3 players have rated you.", ("app",)),
    (onlineform.RATE_MS, DAY, "You can change that for 24 hours.", ("app",)),
    (onlineform.STARS_MS, 365 * DAY, "so you won't be matched with {name} for a year.", ("app",)),
    (playerreports.KEPT_MS, 60 * DAY, "You won't be matched with {name} for 60 days.", ("app",)),
    (playerreports.KEPT_MS, 60 * DAY, "{name} is not told. It is deleted after 60 days.", ("app",)),
    (rooms.STALL_MS, 3 * 60_000, "{name}'s turn has taken 3 minutes.", ("app",)),
]


class About(HTMLParser):
    """The words of a page that are marked data-feature="matchmaking"."""
    ALONE = {"br", "hr", "img", "input", "link", "meta"}  # tags without an end

    def __init__(self, page: str):
        super().__init__()
        self.inside, self.said = [], []
        self.feed((WEB / f"{page}.html").read_text(encoding="utf-8"))

    def handle_starttag(self, tag, attrs):
        if tag not in self.ALONE:
            self.inside.append(("data-feature", "matchmaking") in attrs or any(self.inside))

    def handle_endtag(self, tag):
        if self.inside:
            self.inside.pop()

    def handle_data(self, data):
        if any(self.inside):
            self.said.append(data)

    def text(self) -> str:
        return " ".join("".join(self.said).split())


def test_the_words_say_what_the_server_does():
    text = {page: About(page).text() for page in ("terms", "privacy", "faq")}
    text["app"] = "".join(f.read_text(encoding="utf-8") for f in sorted((WEB / "screens").glob("*.js")))
    wrong = [f"{words!r}: the server has {has}" for has, means, words, _ in SAID if has != means]
    wrong += [f"{page}: doesn't say {words!r}" for *_, words, pages in SAID for page in pages if words not in text[page]]
    assert not wrong, "\n".join(wrong)


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
    print("what is said about Find a match: ok")
