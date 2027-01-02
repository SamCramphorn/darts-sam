# Darts S.A.M. Copyright (C) 2027 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Send a published version to the verified feature-update list via Resend."""

import argparse
import json
import time
from functools import partial
from pathlib import Path
from xml.etree.ElementTree import fromstring
import urllib.request

from . import db, hoststore, mail, release, release_feed, subscriptions

# Resend retains idempotency keys for 24 hours. Allow a margin before expiry.
RETRY_MS = 23 * 60 * 60 * 1000
SCHEMA = """
CREATE TABLE IF NOT EXISTS release_mailings (
    version TEXT PRIMARY KEY
);
CREATE TABLE IF NOT EXISTS release_mail_recipients (
    version TEXT NOT NULL REFERENCES release_mailings(version),
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    started INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    PRIMARY KEY (version, account_id)
);
"""


def send_release(connect, send, version, notes, site, home):
    """Run under the host job's file lock. Store account IDs, with addresses read at send time."""
    with connect() as c:
        c.executescript(SCHEMA)
        c.execute("BEGIN IMMEDIATE")
        if c.execute("INSERT OR IGNORE INTO release_mailings VALUES (?)", (version,)).rowcount:
            c.execute("""INSERT INTO release_mail_recipients (version, account_id)
                         SELECT ?, MIN(account_id) FROM subscriptions WHERE updates=1 GROUP BY address""", (version,))
        pending = c.execute("""SELECT account_id, started FROM release_mail_recipients
                               WHERE version=? AND status='pending' ORDER BY account_id""", (version,)).fetchall()

    subject = f"Darts S.A.M {version} is out"
    link = f"{home}/releases.html#v{version}"
    text = "\n\n".join(notes[:3])
    results = {"sent": 0, "retry": 0, "skipped": 0, "expired": 0}
    for row in pending:
        aid, now = row["account_id"], db.now_ms()
        if row["started"] is not None and now - row["started"] >= RETRY_MS:
            status = "expired"
        else:
            with connect() as c:
                c.execute("""UPDATE release_mail_recipients SET started=COALESCE(started, ?)
                             WHERE version=? AND account_id=?""", (now, version, aid))
                choice = subscriptions.current(c, aid)
            message = subscriptions.format_optional_message(choice, "updates", site, subject, text, read_more=link)
            if message is None:
                status = "skipped"
            else:
                try:
                    send(*message, idempotency_key=f"release/{version}/{aid}")
                except mail.NotSent:
                    results["retry"] += 1
                    continue
                status = "sent"
        with connect() as c:
            c.execute("UPDATE release_mail_recipients SET status=? WHERE version=? AND account_id=?",
                      (status, version, aid))
        results[status] += 1
    return results


def main():
    import fcntl

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--settings", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    args = parser.parse_args()
    settings = json.loads(args.settings.read_text(encoding="utf-8"))
    first = settings.get("release_email_from", "")
    if not first:
        return 0
    if not release.key(first):
        parser.error("release_email_from must be a version number")
    metadata = release.load()
    version = metadata["version"]
    notes = metadata["notes"].get(version)
    if release.key(version) < release.key(first) or not notes or not release_feed.publication_date(metadata, version):
        return 0
    site = settings.get("site", "").rstrip("/")
    home = (settings.get("home") or site).rstrip("/")
    send = mail.sender(settings)
    if settings.get("dev") or not send or not site.startswith("https://") or not home.startswith("https://"):
        parser.error("release emails require a production HTTPS site and Resend settings")
    if not (args.data / "host.db").is_file():
        parser.error("the hosted database does not exist")

    with (args.data / "release-email.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return 0
        # Check the public feed, so picking up a checkout before deployment cannot send emails.
        with urllib.request.urlopen(f"{home}/releases.xml", timeout=10) as response:
            items = fromstring(response.read()).findall("channel/item")
        if not any(item.findtext("guid") == f"urn:dartssam:release:{version}" for item in items):
            return 0
        # Share the sending key's request budget with sign-in and confirmation codes.
        def paced_send(*args, **kwargs):
            try:
                send(*args, **kwargs)
            finally:
                time.sleep(1)

        results = send_release(partial(hoststore.connect, args.data), paced_send, version, notes, site, home)
    if any(results.values()):
        print(f"Release {version}: {results}")
    return int(bool(results["retry"] or results["expired"]))


if __name__ == "__main__":
    raise SystemExit(main())
