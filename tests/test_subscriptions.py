# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Consent, verification and withdrawal with a test outbox only."""
import re
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from server import host, subscriptions

URL = "/api/email-preferences"


class Subscriptions(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.outbox = []
        app = host.create(Path(tmp.name), {"google_client_id": "test", "admins": ["admin@example.org"], "dev": True},
                          check_google=lambda name, _: dict(sub=name, email=name + "@example.org", name=name),
                          send_email=lambda to, msg: self.outbox.append((to, msg)))
        self.store = app.state.store
        self.person, self.admin, self.guest = (TestClient(app) for _ in range(3))
        self.aid = self.person.post("/auth/google", json={"credential": "person"}).json()["account"]["id"]
        self.admin.post("/auth/google", json={"credential": "admin"})
        self.data = dict(revision="", updates=True, practice=False, address="contact@example.org")

    def request_code(self):
        self.assertTrue(self.person.post(URL, json=self.data).json()["pending"])
        to, message = self.outbox[-1]
        self.assertEqual(to, self.data["address"])
        return re.search(r"\d{8}", message["text"])[0]

    def subscribe(self):
        code = self.request_code()
        return self.person.post(URL, json=dict(self.data, code=code)).json()

    def test_optional(self):
        self.assertEqual(self.guest.get(URL).status_code, 401)
        self.assertEqual(self.guest.post(URL, json=self.data).status_code, 401)
        self.assertEqual(self.person.get(URL).json(), dict(revision="", address="", updates=False, practice=False))
        self.assertFalse(self.outbox)
        code = self.request_code()
        self.assertEqual(self.person.post(URL, json=self.data).status_code, 429)
        for change in (dict(practice=True), dict(address="other@example.org")):
            self.assertEqual(self.person.post(URL, json=dict(self.data, code=code, **change)).status_code, 400)
        self.assertFalse(self.person.get(URL).json()["address"])
        self.assertIsNone(subscriptions.optional_message(self.store, self.aid, "updates", "https://app.example", "Hi", "Test"))
        state = self.person.post(URL, json=dict(self.data, code=code)).json()
        self.assertTrue(state["updates"])
        self.assertFalse(state["practice"])
        self.assertNotIn("contact@", self.admin.get("/admin").text)
        self.assertIn("c•••@example.org", self.admin.get("/admin").text)
        path = "/admin/email/" + self.aid
        self.assertEqual(self.person.post(path).status_code, 404)
        self.assertEqual(self.guest.post(path).status_code, 404)
        self.assertIn("contact@example.org", self.admin.post(path).text)
        self.assertNotIn("contact@", self.person.get("/api/me").text)
        self.assertEqual(self.person.post(URL, json=dict(self.data, code=code)).status_code, 409)
        self.assertIsNone(subscriptions.optional_message(self.store, self.aid, "practice", "https://app.example", "Hi", "Test"))
        edit = dict(revision=state["revision"], updates=False, practice=True)
        new = self.person.post(URL, json=edit).json()
        self.assertTrue(new["practice"])
        self.assertFalse(new["updates"])
        self.person.post(URL, json=dict(edit, revision=new["revision"], practice=False))
        self.assertEqual(self.admin.post(path).status_code, 404)
        events = self.store.events(self.aid, "email-choice")
        self.assertEqual(len(events), 3)
        self.assertNotIn("contact@", str(events))
        self.assertEqual(events[-1]["detail"]["notice"], subscriptions.NOTICE)

    def test_stop(self):
        self.subscribe()
        to, msg = subscriptions.optional_message(self.store, self.aid, "updates", "https://app.example", "Hi", "Test")
        token = msg["text"].split("#")[-1]
        self.assertIn(token, msg["html"])
        self.assertEqual(self.guest.get(URL + "/stop").status_code, 200)
        self.assertTrue(self.person.get(URL).json()["updates"])
        self.assertEqual(self.guest.post(URL + "/stop", json={"token": token}).status_code, 200)
        self.assertFalse(self.person.get(URL).json()["updates"])
        self.subscribe()
        self.guest.post(URL + "/stop", json={"token": token})
        self.assertTrue(self.person.get(URL).json()["updates"])
        self.store.delete_account(self.aid)
        with self.store.connect() as c:
            self.assertIsNone(subscriptions.current(c, self.aid))
        self.assertEqual(self.store.events(self.aid, "email-choice"), [])

    def test_limits(self):
        code = self.request_code()
        for _ in range(5):
            self.assertEqual(self.person.post(URL, json=dict(self.data, code="bad")).status_code, 400)
        self.assertEqual(self.person.post(URL, json=dict(self.data, code=code)).status_code, 400)


if __name__ == "__main__":
    unittest.main()
