# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

import tempfile
import unittest
from pathlib import Path

from server import db
from server.retention import DAY, activity, measures


class RetentionTests(unittest.TestCase):
    def test_only_closed_windows(self):
        start = DAY + DAY // 2
        self.assertIsNone(measures(start, 2 * DAY, [])["Scored in 24h"])
        self.assertIs(measures(start, start + DAY, [])["Scored in 24h"], False)
        rows = [("a", start + DAY, 0, None)]
        self.assertIsNone(measures(start, 3 * DAY - 1, rows)["Day 1"])
        result = measures(start, 3 * DAY, rows)
        self.assertTrue(result["Day 1"])
        self.assertFalse(result["Scored in 24h"])
        self.assertIsNone(result["Day 7"])
        self.assertIsNone(result["Day 30"])
        self.assertIsNone(result["Repeat by day 7"])

    def test_saved_scores(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "games.db"
            db.prepare(path)
            with db.at(path), db.connect() as c:
                c.execute("INSERT INTO players(id,name,created,bot) VALUES(1,'A',0,NULL),(2,'B',0,5)")
                c.executemany("""INSERT INTO matches(id,seq,game_id,game_name,opts,log,started,finished)
                                 VALUES(?,1,'x01','501','{}','[]',0,?)""", [("a", 9*DAY), ("b", None)])
                c.executemany("""INSERT INTO throws(match_id,player_id,round,seg,mult,src,ts)
                                 VALUES(?,?,1,1,1,?,?)""", [
                    ("b", 1, "tap", DAY-1), ("b", 2, "bot", DAY), ("b", 1, "tap", 40*DAY),
                    ("a", 1, "visit", DAY), ("a", 1, "cam", DAY+5), ("a", 1, "miss", 8*DAY)])
            rows = activity(path, DAY, 32*DAY)
            self.assertEqual([tuple(r) for r in rows], [("a", DAY, 1, 9*DAY), ("a", 8*DAY, 0, 9*DAY)])
            result = measures(DAY, 32*DAY, rows)
            for key in ("Finished", "One finished, no other game", "2+ days", "Day 7", "Repeat by day 7"):
                self.assertTrue(result[key])
            for key in ("2+ games", "Day 1", "Day 30"):
                self.assertFalse(result[key])

    def test_device_and_install_breakdown(self):
        from server.hoststore import Store, device_type
        from server.retention import groups

        self.assertEqual(device_type("Android Mobile"), "Phone")
        self.assertEqual(device_type("iPad"), "Tablet")
        self.assertEqual(device_type("Macintosh", True), "Tablet")
        self.assertEqual(device_type("Windows NT"), "Computer")
        self.assertEqual(device_type(None), "Unknown")
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp))
            acc = store.create_account("test", "A", False)
            aid = acc["id"]
            store.event(aid, "signup", {"device": "Phone"})
            store.add_events(aid, [
                {"kind": "open", "ts": acc["created"] + 50, "detail": {"browser": "X11", "installed": True}},
                {"kind": "open", "ts": acc["created"] + 10, "detail": {"browser": "iPhone", "installed": False}},
            ])
            install = store.install_account(store.create_install())
            store.install_seen(install, {"platform": "Windows"})
            total, _, _, segments = groups(store, acc["created"] + DAY)
            self.assertEqual(len(total), 1)
            self.assertEqual(segments["Signup device"]["Phone"], total)
            self.assertEqual(segments["Latest device"]["Computer"], total)
            self.assertEqual(segments["Latest web session"]["Installed web app"], total)
            self.assertEqual(len(segments["Desktop sharing"]["Windows"]), 1)


if __name__ == "__main__":
    unittest.main()
