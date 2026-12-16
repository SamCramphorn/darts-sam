# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""Local Target Omni scoring tests. No physical device or network required."""
import json
import math
import sys
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from server import app, cameras, omni


def event(kind, **props):
    return dict(messageType="info", responseType=kind, **props)


def hit(index, field=20, multiplier=3, **props):
    return event("throw", dartIndex=index, fieldHit=field, multiplier=multiplier, **props)


class BoardTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.events = []

        async def publish(e):
            self.events.append(e)

        self.board = omni.Omni(publish)
        self.board.phase = "ready"
        self.board.socket = AsyncMock()

    def test_addresses(self):
        self.assertEqual(omni.address(" 192.168.1.8 "), "192.168.1.8")
        for value in (None, "localhost", "127.0.0.1", "::1", "8.8.8.8", "192.168.1.8/path"):
            with self.assertRaises(ValueError):
                omni.address(value)

    def test_decode(self):
        for payload in (hit(0), json.dumps(hit(0))):
            self.assertEqual(omni.packet("42" + json.dumps(["message", payload])), hit(0))
        for raw in (b"42", "2", "42???", '42["other", {}]', "42[]"):
            self.assertEqual(omni.packet(raw), {})
        self.assertIsNone(omni.dart(hit(3)))
        self.assertIsNone(omni.dart(hit(0, 21)))
        self.assertIsNone(omni.dart(hit(0, has_exception=True)))
        self.assertEqual(omni.dart(hit(0, 50, 2))["seg"], 25)
        self.assertEqual(omni.dart(hit(1, 25, 1))["mult"], 1)
        self.assertEqual(omni.dart(hit(0, 0, 0))["seg"], 0)
        self.assertEqual(omni.dart(event("throw", dartIndex=2, isBounceout=True))["mult"], 0)
        t20 = omni.dart(hit(0, coordinate_rho=103, coordinate_theta=math.pi/2))
        self.assertAlmostEqual(t20["x"], 0)
        self.assertAlmostEqual(t20["y"], 103)

    async def test_visit(self):
        for msg in [hit(0), hit(0), hit(1), hit(2, 1, 1), event("remove_darts"),
                    {"state": "WAITING_FOR_DART"}, event("system_ready", waitingForDarts=True)]:
            await self.board.receive(msg)
        scores = [e["seg"] * e["mult"] for e in self.events if e["type"] == "dart"]
        self.assertEqual(scores, [60, 60, 1])
        self.assertEqual(self.board.phase, "remove")
        self.assertFalse(any(e["type"] == "takeout" for e in self.events))
        await self.board.receive(event("board_empty_state", is_empty=True))
        await self.board.receive(event("playerchange"))
        self.assertEqual(sum(e["type"] == "takeout" for e in self.events), 1)
        await self.board.receive(hit(0))
        self.assertEqual(len(self.board.hits), 1)

    async def test_short_visit(self):
        await self.board.receive(hit(0))
        with self.assertRaises(ValueError):
            await self.board.action("finish", self.board.serial - 1)
        await self.board.action("finish", self.board.serial)
        self.assertIn("AllThrown", self.board.socket.send.await_args.args[0])
        self.assertEqual(self.board.phase, "remove")
        self.assertEqual(len(self.board.hits), 1)
        await self.board.receive(event("playerchange"))
        self.assertEqual(self.board.phase, "ready")
        self.assertFalse(self.board.hits)

    async def test_conflicting_packet_after_reconnect(self):
        await self.board.receive(hit(0))
        await self.board.receive(event("info", successfulCamerasetup=True))
        await self.board.receive({"state": "WAITING_FOR_DART"})
        await self.board.receive(hit(0))
        await self.board.receive(hit(0, 1, 1))
        self.assertEqual(self.board.phase, "review")
        self.assertEqual(sum(e["type"] == "dart" for e in self.events), 1)

    async def test_session_ownership(self):
        with self.assertRaises(ValueError):
            await self.board.action("stop")
        self.board.socket.send.assert_not_called()
        await self.board.receive({"state": "READY"})
        await self.board.action("start")
        self.assertTrue(self.board.owned)
        await self.board.receive({"state": "WAITING_FOR_DART"})
        await self.board.receive(hit(0))
        await self.board.action("stop")
        self.assertIn("Interrupt", self.board.socket.send.await_args.args[0])
        self.assertFalse(self.board.hits)

    def test_windows_discovery(self):
        devices = [SimpleNamespace(name=name, index=i, path=path)
                   for i, (name, path) in enumerate([("USB", "a"), ("OBSBOT Virtual Camera", "b"),
                                                     ("Virtual", ""), ("USB", "d")])]
        module = SimpleNamespace(enumerate_cameras=lambda api: devices)
        with patch.dict(sys.modules, cv2_enumerate_cameras=module):
            self.assertEqual(cameras.windows_indices(), [0, 3])

    def test_windows_first_run(self):
        with (patch.object(sys, "platform", "win32"),
              patch.object(app, "config", {**app.DEFAULTS, "cameras_named": True}),
              patch.object(app, "save_config"),
              patch.object(cameras, "discover", return_value=[]) as discover):
            app.start_cameras()
            discover.assert_not_called()
            app.config["usb_enabled"] = True
            app.start_cameras()
            discover.assert_called_once()
            app.config["omni_ip"] = "192.168.1.8"
            app.start_cameras()
            discover.assert_called_once()

    async def test_only_local_computer_can_control_the_ring(self):
        request = SimpleNamespace(client=SimpleNamespace(host="192.168.1.9"))
        with self.assertRaises(HTTPException) as error:
            await app.omni_control(app.OmniCommand(action="disconnect"), request)
        self.assertEqual(error.exception.status_code, 403)

    async def test_one_scoring_source(self):
        with (patch.object(app.ring, "ip", "192.168.1.8"),
              patch.object(app, "broadcast_local", new_callable=AsyncMock) as publish):
            for kind in ("dart", "takeout", "removed", "bounce"):
                await app.broadcast({"type": kind})
            publish.assert_not_awaited()
            await app.broadcast({"type": "synced"})
            publish.assert_awaited_once_with({"type": "synced"})


if __name__ == "__main__":
    unittest.main()
