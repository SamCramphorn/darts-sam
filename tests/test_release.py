# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Telling the desktop app's user about a newer version (server/release.py). Run: python -m tests.test_release"""
import base64
import hashlib
import html
import io
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from xml.etree.ElementTree import fromstring

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from server import db, hoststore, mail, release, release_email, release_feed, subscriptions

NOTES = {"1.0": ["First"], "1.1": ["Fixed the 501 checkout"], "1.2": ["Cricket", "Quicker cameras"]}


def check_release_email():
    with tempfile.TemporaryDirectory() as root:
        store = hoststore.Store(Path(root))
        updates = store.create_account("u", "Updates", False)["id"]
        duplicate = store.create_account("d", "Duplicate", False)["id"]
        practice = store.create_account("p", "Practice", False)["id"]
        withdraw = store.create_account("w", "Withdraw", False)["id"]
        with store.connect() as c:
            c.executescript(subscriptions.SCHEMA)
            c.executemany("INSERT INTO subscriptions VALUES (?, ?, ?, ?, 'revision', ?)", [
                (updates, "news@example.org", 1, 0, "news-token"),
                (duplicate, "news@example.org", 1, 0, "duplicate-token"),
                (practice, "practice@example.org", 0, 1, "practice-token"),
                (withdraw, "leave@example.org", 1, 0, "leave-token"),
            ])
        attempts = []

        def fake_send(address, message, *, idempotency_key):
            assert "https://darts.example.org/releases.html#v1.2" in message["html"]
            assert "https://app.example.org/api/email-preferences/stop#" in message["text"]
            assert "&lt;new&gt;" in message["html"]
            attempts.append((address, idempotency_key))
            if len(attempts) <= 2:
                raise mail.NotSent("temporary failure")

        def run():
            return release_email.send_release(store.connect, fake_send, "1.2", ["<new>"],
                                              "https://app.example.org", "https://darts.example.org")

        assert run()["retry"] == 2
        with store.connect() as c:
            subscriptions.record(c, withdraw, False, False, "link")
        assert run() == dict(sent=1, retry=0, skipped=1, expired=0)
        assert run() == dict(sent=0, retry=0, skipped=0, expired=0)
        assert sorted(address for address, _ in attempts) == ["leave@example.org", "news@example.org", "news@example.org"]
        assert attempts[-1] in attempts[:2]
        with store.connect() as c:
            c.execute("""UPDATE release_mail_recipients SET status='pending', started=?
                         WHERE status='sent'""", (db.now_ms() - release_email.RETRY_MS,))
        assert run()["expired"] == 1
        assert len(attempts) == 3


def wait(cond):
    for _ in range(200):
        if cond():
            return
        time.sleep(0.01)
    raise AssertionError("never happened")


class Answer(io.BytesIO):
    def __init__(self, body: bytes, length=None):
        super().__init__(body)
        self.headers = {"Content-Length": str(len(body) if length is None else length)}


def main():
    check_release_email()
    # the release.json in the code is a good one
    mine = release.load()
    assert release.VERSION.match(mine["version"]) and isinstance(mine["notes"], dict)
    assert "unreleased" in mine
    assert mine["version"] in mine["published"], "Add this release's UTC publication timestamp to release.json"
    for version, date in mine["published"].items():
        assert version in mine["notes"] and release.key(version) <= release.key(mine["version"])
        assert datetime.fromisoformat(date).utcoffset() == timezone.utc.utcoffset(None)

    fixture = {"version": "1.2", "unreleased": ["Work in progress"],
               "notes": {**NOTES, "1.2": ["Practice & games", "<new>", "Third", "Fourth"], "1.3": ["Future"]},
               "published": {"1.1": "2999-01-01T00:00:00+00:00", "1.2": "2020-01-02T03:04:05+00:00",
                             "1.3": "2020-01-03T04:05:06+00:00"}}
    with patch.object(release, "load", return_value=fixture):
        raw = release_feed.rss("https://darts.example.org")
        items = fromstring(raw).findall("channel/item")
    assert len(items) == 1
    item = items[0]
    assert item.findtext("guid") == "urn:dartssam:release:1.2"
    assert item.findtext("link") == "https://darts.example.org/releases.html#v1.2"
    assert item.findtext("pubDate") == "Thu, 02 Jan 2020 03:04:05 GMT"
    assert item.findtext("description") == "Practice & games <new> Third"
    # the release notes page has every version, and every note of each word for word
    page = (Path(release.__file__).parent.parent / "web" / "releases.html").read_text(encoding="utf-8")
    for version, notes in mine["notes"].items():
        assert f'id="v{version}"' in page, f"releases.html has no section for {version}"
        for note in notes:
            assert html.escape(note, quote=False) in page, f"releases.html is missing a {version} note: {note}"
    assert page.count('class="tag">Latest') == 1 and f'id="v{mine["version"]}" class="latest"' in page
    with tempfile.TemporaryDirectory() as tmp:
        assert release.load(Path(tmp) / "missing.json")["version"] == "0"
        (Path(tmp) / "bad.json").write_text('{"version": "one"}')
        assert release.load(Path(tmp) / "bad.json")["version"] == "0"

    assert release.key("1.10") > release.key("1.9") > release.key("1") > release.key("nonsense") == ()

    assert release.app_id("darwin", "arm64") == "mac-arm64"
    assert release.app_id("darwin", "x86_64") == "mac-x86_64"
    assert release.app_id("win32", "AMD64") == "windows"
    assert release.app_id("linux", "x86_64") == "linux"
    assert release.app_id("linux", "aarch64") is None  # ARM Linux: no download for it

    # only what changed after the version you have, newest first
    assert release.since(NOTES, "1.0") == [{"version": "1.2", "changes": ["Cricket", "Quicker cameras"]},
                                          {"version": "1.1", "changes": ["Fixed the 501 checkout"]}]
    assert release.since(NOTES, "1.2") == []

    asked = []

    def site_says(answer):
        def get(url):
            asked.append(url)
            return answer
        return get

    # builds are signed (tools/sign_release.py) and checked with the key built into the app
    private = Ed25519PrivateKey.generate()
    KEY = private.public_key().public_bytes_raw()

    def signed(app, version, body):
        sha = hashlib.sha256(body).hexdigest()
        return {"sha256": sha, "signature": base64.b64encode(private.sign(release.signed_text(app, version, sha))).decode()}
    assert release.genuine(KEY, "windows", "1.2", **signed("windows", "1.2", b"12345"))
    assert not release.genuine(KEY, "windows", "1.3", **signed("windows", "1.2", b"12345"))  # another version
    assert not release.genuine(KEY, "linux", "1.2", **signed("windows", "1.2", b"12345"))    # another app
    assert not release.genuine(Ed25519PrivateKey.generate().public_key().public_bytes_raw(),
                               "windows", "1.2", **signed("windows", "1.2", b"12345"))         # another key
    assert not release.genuine(KEY, "windows", "1.2", hashlib.sha256(b"x").hexdigest(), "not base64!")
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "k.pub").write_text(base64.b64encode(KEY).decode() + "\n")
        assert release.public_key(Path(tmp) / "k.pub") == KEY
        assert release.public_key(Path(tmp) / "missing.pub") is None

    newer = {"version": "1.2", "notes": NOTES, "file": "DartsSAM.exe", "size": 5, "url": "/downloads/DartsSAM.exe",
             **signed("windows", "1.2", b"12345")}
    found = release.check("https://app.example", "windows", "1.0", site_says(newer))
    assert asked == ["https://app.example/api/release?app=windows"]  # nothing but the kind of computer
    assert found["version"] == "1.2" and [v["version"] for v in found["changes"]] == ["1.2", "1.1"]
    assert found["url"] == "https://app.example/downloads/DartsSAM.exe"
    assert release.check("https://app.example", "windows", "1.2", site_says(newer)) is None  # up to date
    assert release.check("https://app.example", "windows", "1.3", site_says(newer)) is None  # newer than the site's
    assert release.check("https://app.example", "windows", "1.0", site_says({"version": None})) is None
    # not signed, or somewhere other than the site: not offered
    unsigned = {k: v for k, v in newer.items() if k not in ("sha256", "signature")}
    assert release.check("https://app.example", "windows", "1.0", site_says(unsigned)) is None
    for elsewhere in ["https://evil.example/DartsSAM.exe", "//evil.example/DartsSAM.exe", "http://app.example/x.exe"]:
        assert release.check("https://app.example", "windows", "1.0", site_says({**newer, "url": elsewhere})) is None

    assert release.saved_name("DartsSAM.exe", "1.2") == "DartsSAM-1.2.exe"
    assert release.saved_name("DartsSAM-arm64.dmg", "1.2") == "DartsSAM-1.2-arm64.dmg"

    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        installed = []

        def make(answer, body=b"12345", length=None):
            return release.Updater(
                lambda: "https://app.example", {"version": "1.0", "notes": {}}, "windows", get=site_says(answer),
                fetch=lambda req, timeout: Answer(body, length), folder=lambda: folder,
                install=lambda path: installed.append(path) or "quit", key=KEY)

        # the site can't be reached: nothing is offered, and the page stops waiting
        def no_site(url):
            raise OSError("no network")
        u = release.Updater(lambda: "https://app.example", {"version": "1.0", "notes": {}}, "windows", get=no_site)
        u.check()
        assert u.state()["checked"] and u.state()["available"] is None
        assert not u.start_download()

        # a newer version: offered, downloaded, installed
        u = make(newer)
        assert u.state()["checked"] is False
        u.check()
        s = u.state()
        assert s["version"] == "1.0" and s["available"]["version"] == "1.2"
        assert s["page"] == "https://app.example/download.html"
        assert u.start_download()
        wait(lambda: u.download["state"] != "downloading")
        assert u.download["state"] == "ready", u.download
        assert (folder / "DartsSAM-1.2.exe").read_bytes() == b"12345"
        assert installed == [folder / "DartsSAM-1.2.exe"] and u.download["next"] == "quit"
        assert not u.start_download()  # once is enough

        # a download that stops part way: said, nothing half-written left, and it can be tried again
        installed.clear()
        u = make(newer, body=b"123", length=5)
        u.check()
        u.start_download()
        wait(lambda: u.download["state"] != "downloading")
        assert u.download["state"] == "failed" and "part way" in u.download["error"]
        assert installed == [] and not list(folder.glob("*.part"))
        assert u.start_download()  # Try again
        wait(lambda: u.download["state"] != "downloading")

        # a file that isn't what was signed (the site broken into): never opened, and not left about
        for answer, body in [(newer, b"EVIL!"),                                         # other bytes
                             ({**newer, **signed("windows", "1.1", b"EVIL!")}, b"EVIL!"),  # an old genuine signature
                             ({**newer, "sha256": hashlib.sha256(b"EVIL!").hexdigest()}, b"EVIL!")]:  # a made-up hash
            installed.clear()
            u = make(answer, body=body)
            u.check()
            assert u.start_download()
            wait(lambda: u.download["state"] != "downloading")
            assert u.download["state"] == "failed" and "genuine" in u.download["error"], u.download
            assert installed == [] and not (folder / "DartsSAM-1.2.exe.part").exists()

        # by itself at start: put in place of the running program, nothing left in Downloads,
        # and restarted onto only when asked
        here, relaunched = folder / "app" / "DartsSAM.exe", []
        u = release.Updater(lambda: "https://app.example", {"version": "1.0", "notes": {}}, "windows",
                            get=site_says(newer), fetch=lambda req, timeout: Answer(b"12345"), folder=lambda: folder,
                            install=lambda path: installed.append(path) or "quit", key=KEY,
                            replace=lambda path: here, relaunch=relaunched.append, auto=True)
        assert not u.restart()  # nothing waiting yet
        installed.clear()
        u.start_check()
        wait(lambda: u.download["state"] not in ("idle", "downloading"))
        assert u.download["state"] == "installed" and u.download["here"] == str(here), u.download
        assert installed == [] and not (folder / "DartsSAM-1.2.exe").exists()
        assert not u.start_download()  # already done
        assert u.restart() and relaunched == [here]

        # where it can't replace itself: downloaded, and opened only when the player says Update
        u = release.Updater(lambda: "https://app.example", {"version": "1.0", "notes": {}}, "windows",
                            get=site_says(newer), fetch=lambda req, timeout: Answer(b"12345"), folder=lambda: folder,
                            install=lambda path: installed.append(path) or "quit", key=KEY,
                            replace=lambda path: None, auto=True)
        u.start_check()
        wait(lambda: u.download["state"] not in ("idle", "downloading"))
        assert u.download["state"] == "downloaded" and installed == [] and not u.restart()
        assert u.start_download()
        assert u.download["state"] == "ready" and installed == [folder / "DartsSAM-1.2.exe"]

        # replace() itself (Windows): the running .exe set aside, the new one in its name; tidied next start
        here.parent.mkdir()
        here.write_bytes(b"old")
        (folder / "new.exe").write_bytes(b"new")
        assert release.replace(folder / "new.exe", here, "win32") == here
        assert here.read_bytes() == b"new" and (here.parent / "DartsSAM.old.exe").read_bytes() == b"old"
        assert sorted(f.name for f in here.parent.iterdir()) == ["DartsSAM.exe", "DartsSAM.old.exe"]
        release.tidy(here)
        assert [f.name for f in here.parent.iterdir()] == ["DartsSAM.exe"]
        # a download that can't be read: the running one left just as it was
        assert release.replace(folder / "missing.exe", here, "win32") is None
        assert [f.name for f in here.parent.iterdir()] == ["DartsSAM.exe"] and here.read_bytes() == b"new"
        assert release.replace(folder / "new.exe", None, "win32") is None  # not a built program: never
        # the version that has just started says what is new in it
        assert release.Updater(lambda: None, {"version": "1.2", "notes": NOTES}).state()["new"] == NOTES["1.2"]

        # an app with no key built in (a fork's) offers no updates at all
        u = release.Updater(lambda: "https://app.example", {"version": "1.0", "notes": {}}, "windows",
                            get=site_says(newer), key=b"")
        u.check()
        assert u.state()["checked"] and u.state()["available"] is None
    print("ok")


if __name__ == "__main__":
    main()
