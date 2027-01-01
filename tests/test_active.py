# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Active-user analytics tests. Run: python -m tests.test_active"""
import tempfile
import unittest
from pathlib import Path

from server import active, db, syncdata
from server.hoststore import Store

DAY = active.DAY


def _add_match(path: Path, pid: int, mid: str, started: int, throw_times: list[int], src: str = "tap"):
    throws = [
        {"player": 0, "round": i + 1, "seg": 20, "mult": 1, "x": None, "y": None, "src": src, "bust": False, "ts": ts}
        for i, ts in enumerate(throw_times)
    ]
    with db.at(path):
        db.save_match(mid, {
            "seq": 1, "game_id": "x01", "game_name": "501", "opts": {"start": 501}, "log": [],
            "started": started, "players": [pid], "winner": None, "duration": None, "throws": throws,
        })


class ActiveUsersTests(unittest.TestCase):
    def test_account_play_excludes_empty_bots_and_standins(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "a" / "darts.db"
            # Absent DB does not create the file
            self.assertEqual(active.account_play(path)["days_played"], 0)
            self.assertFalse(path.exists())

            db.prepare(path)
            with db.at(path):
                pid = db.add_player("Ann")["id"]
                with db.connect() as c:
                    c.execute("INSERT INTO players(id,name,created,bot) VALUES(99,'Bot',0,5)")
                    sid = syncdata._standin(c, "Other", 1, None)

            # Empty match on day 10 -> does not count
            _add_match(path, pid, "empty", 10 * DAY, [])
            self.assertEqual(active.account_play(path)["days_played"], 0)

            # Bot-only match on day 11 -> does not count
            with db.at(path):
                db.save_match("botonly", {
                    "seq": 1, "game_id": "x01", "game_name": "501", "opts": {}, "log": [],
                    "started": 11 * DAY, "players": [pid, 99], "winner": None, "duration": None,
                    "throws": [{"player": 1, "round": 1, "seg": 20, "mult": 1, "x": None, "y": None,
                                "src": "bot", "bust": False, "ts": 11 * DAY + 1000}],
                })
            self.assertEqual(active.account_play(path)["days_played"], 0)

            # Stand-in-only throw on day 12 -> does not count
            with db.at(path):
                db.save_match("standin", {
                    "seq": 1, "game_id": "x01", "game_name": "501", "opts": {}, "log": [],
                    "started": 12 * DAY, "players": [pid, sid], "winner": None, "duration": None,
                    "throws": [{"player": 1, "round": 1, "seg": 20, "mult": 1, "x": None, "y": None,
                                "src": "cam", "bust": False, "ts": 12 * DAY + 1000}],
                })
            self.assertEqual(active.account_play(path)["days_played"], 0)

            # One match spanning two UTC days counts as 2 days, 1 game, 2 darts
            _add_match(path, pid, "m1", 20 * DAY + 1000, [20 * DAY + 1000, 21 * DAY + 1000])
            p = active.account_play(path)
            self.assertEqual(p["days_played"], 2)
            self.assertEqual(p["games"], 1)
            self.assertEqual(p["darts"], 2)
            self.assertEqual(p["span_days"], 2)

            # Third day makes it 3 days (strictly > 2)
            _add_match(path, pid, "m2", 25 * DAY + 500, [25 * DAY + 500, 25 * DAY + 2000], src="cam")
            p = active.account_play(path)
            self.assertEqual(p["days_played"], 3)
            self.assertEqual(p["games"], 2)
            self.assertEqual(p["darts"], 4)
            self.assertEqual(p["span_days"], 6)

    def test_summary_threshold_admins_installs_and_trends(self):
        now = 20000 * DAY + 12 * 3600 * 1000
        with tempfile.TemporaryDirectory() as tmp:
            store = Store(Path(tmp))
            # 0 days
            store.create_account("sub0", "Zero", False)
            # 1 day
            a1 = store.create_account("sub1", "One", False)
            # 2 days (almost active — NOT > 2 days)
            a2 = store.create_account("sub2", "Two", False)
            # 3 days (active, recent within 7d)
            a3 = store.create_account("sub3", "Three", False)
            # 4 days (active, older than 30d)
            a4 = store.create_account("sub4", "FourOld", False)
            # Admin with 5 days (excluded by default)
            adm = store.create_account("subadm", "AdminBoss", True)
            # Anonymous desktop sharing install with 5 days (always excluded)
            inst_id = store.install_account(store.create_install())

            def setup_days(aid: str, day_offsets: list[int]):
                p = store.account_db(aid)
                db.prepare(p)
                with db.at(p):
                    pid = db.add_player("P")["id"]
                for i, off in enumerate(day_offsets):
                    ts = now - off * DAY
                    _add_match(p, pid, f"m{i}", ts, [ts, ts + 1000])

            setup_days(a1["id"], [1])
            setup_days(a2["id"], [1, 3])
            setup_days(a3["id"], [0, 2, 5])
            setup_days(a4["id"], [40, 42, 45, 50])
            setup_days(adm["id"], [0, 1, 2, 3, 4])
            setup_days(inst_id, [0, 1, 2, 3, 4])

            s = active.summary(store, now, include_admins=False)
            self.assertEqual(s["total_accounts"], 5)
            self.assertEqual(s["active_count"], 2)  # Three and FourOld
            self.assertAlmostEqual(s["active_pct"], 2 / 5)
            self.assertEqual(s["active_7d_count"], 1)   # Three
            self.assertEqual(s["active_30d_count"], 1)  # Three
            self.assertEqual(s["almost_active_count"], 1)  # Two
            self.assertEqual(s["tried_once_count"], 1)     # One
            self.assertEqual(s["never_played_count"], 1)   # Zero
            self.assertAlmostEqual(s["avg_days_active"], 3.5)
            self.assertEqual(s["active_games"], 7)
            self.assertEqual(s["active_darts"], 14)

            # Current week includes Three (active) and One/Two (non-active)
            this_week = s["weeks"][0]
            self.assertGreaterEqual(this_week["active_players"], 1)
            self.assertGreaterEqual(this_week["players"], this_week["active_players"])

            # Buckets sum to total_accounts
            self.assertEqual(sum(b["accounts"] for b in s["buckets"]), 5)

            # Including admins adds AdminBoss
            s_adm = active.summary(store, now, include_admins=True)
            self.assertEqual(s_adm["total_accounts"], 6)
            self.assertEqual(s_adm["active_count"], 3)


if __name__ == "__main__":
    unittest.main()
