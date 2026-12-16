# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only
"""One local Target Omni connection. No image requests or cloud service."""
import asyncio
import ipaddress
import json
import math
import socket
from contextlib import suppress

from websockets.asyncio.client import connect

LAN = tuple(map(ipaddress.ip_network, ("192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12")))


def address(value):
    try:
        ip = ipaddress.IPv4Address(value.strip())
        if any(ip in network for network in LAN):
            return str(ip)
    except (ValueError, AttributeError):
        pass
    raise ValueError("Enter the Omni’s local IPv4 address.")


async def discover(seconds=5):
    """Listen for the board's own announcements, without probing other devices."""
    loop = asyncio.get_running_loop()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
        sock.setblocking(False)
        sock.bind(("", 30000))
        async with asyncio.timeout(seconds):
            while True:
                payload, peer = await loop.sock_recvfrom(sock, 4096)
                try:
                    obj = json.loads(payload)
                    if isinstance(obj, dict) and obj.get("type") == "omni" and obj.get("guid"):
                        return address(peer[0])
                except (ValueError, RecursionError):
                    continue


def packet(raw):
    if not isinstance(raw, str) or not raw.startswith("42"):
        return {}
    try:
        pair = json.loads(raw[2:])
        if isinstance(pair, list) and len(pair) == 2 and pair[0] == "message":
            obj = json.loads(pair[1]) if isinstance(pair[1], str) else pair[1]
            if isinstance(obj, dict):
                return obj
    except (ValueError, RecursionError):
        pass
    return {}


def dart(msg):
    i = msg.get("dartIndex")
    if type(i) is not int or not 0 <= i <= 2 or msg.get("has_exception"):
        return None
    seg, mult = msg.get("fieldHit"), msg.get("multiplier")
    if msg.get("isBounceout"):
        seg = mult = 0
    if type(seg) is not int or type(mult) is not int:
        return None
    if seg == 50:
        seg = 25
    if not seg or not mult:
        seg = mult = 0
    elif not (1 <= seg <= 20 and 1 <= mult <= 3 or seg == 25 and mult in (1, 2)):
        return None
    r, a = msg.get("coordinate_rho"), msg.get("coordinate_theta")
    x = y = None
    if (not msg.get("isBounceout") and type(r) in (int, float) and 0 <= r <= 300
            and type(a) in (int, float) and -20 <= a <= 20):
        # Darts S.A.M uses millimetres with positive Y at the 20.
        x, y = r * math.cos(a), r * math.sin(a)
    return {"type": "dart", "seg": seg, "mult": mult, "x": x, "y": y, "omniIndex": i}


class DirectConnection(connect):
    # Only the selected board may answer, never follow an HTTP redirect.
    def process_redirect(self, exc):
        return exc


class Omni:
    def __init__(self, publish):
        self.publish = publish
        self.ip = ""
        self.phase = "off"
        self.socket = self.task = None
        self.hits = {}
        self.owned = False
        self.serial = 0
        self.control = asyncio.Lock()

    def status(self):
        return dict(ip=self.ip, phase=self.phase, owned=self.owned, visit=self.serial,
                    count=len(self.hits))

    async def update(self, phase):
        self.phase = phase
        await self.publish({"type": "omni", **self.status()})

    async def select(self, ip):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
            self.task = None
        if ip != self.ip:
            self.hits.clear()
            self.owned = False
            self.serial += 1
        self.ip = ip
        await self.update("connecting" if ip else "off")
        if ip:
            self.task = asyncio.create_task(self.run())

    async def command(self, name, **args):
        if not self.socket:
            raise ValueError("The Omni is offline. Reconnect first.")
        body = json.dumps(dict(command=name, **args))
        await self.socket.send("42" + json.dumps(["message", body]))

    async def action(self, name, visit=None):
        if name == "start" and self.phase == "idle":
            await self.command("StartGame", saveAllImages=False)
            self.owned = True
            await self.update("starting")
            await self.command("GetState")
        elif name == "stop" and self.owned:
            await self.command("Interrupt")
            self.owned = False
            self.hits.clear()
            self.serial += 1
            await self.update("idle")
        elif name == "finish" and visit == self.serial and 0 < len(self.hits) < 3 and self.phase == "ready":
            await self.command("AllThrown")
            await self.update("remove")
        else:
            raise ValueError("The board state has changed. Check its status and try again.")

    async def receive(self, obj):
        kind = obj.get("responseType")
        if kind == "info":
            await self.update("checking" if obj.get("successfulCamerasetup") is not False else "setup")
            return
        if self.phase in ("off", "setup", "connecting", "retry"):
            return
        if obj.get("messageType") == "info":
            if kind == "throw":
                hit = dart(obj)
                if hit is None:
                    await self.update("review")
                    return
                i = hit["omniIndex"]
                if i in self.hits:
                    if hit != self.hits[i]:
                        await self.update("review")
                    return
                if not self.hits:
                    self.serial += 1
                self.hits[i] = hit
                await self.publish({**hit, "omniVisit": self.serial})
                await self.update("remove" if 2 in self.hits or self.phase == "remove" else "ready")
                return
            if kind == "playerchange" or (kind == "board_empty_state" and obj.get("is_empty") is True):
                if self.hits:
                    self.hits.clear()
                    await self.publish({"type": "takeout", "omniVisit": self.serial})
                await self.update("ready")
                return
            if kind == "remove_darts" or (kind == "board_empty_state" and obj.get("is_empty") is False):
                await self.update("remove")
                return
            if kind == "system_ready" and isinstance(obj.get("waitingForDarts"), bool):
                if not self.hits:
                    await self.update("ready" if obj["waitingForDarts"] else "idle")
                return
        # State snapshots are NOT proof of a physical takeout.
        phase = {"WAITING_FOR_DART": "ready", "WAITING_ON_BOARD_EMPTY": "remove",
                 "READY": "idle"}.get(str(obj.get("state")))
        if phase:
            if phase == "idle":
                self.owned = False
            if self.hits and phase == "ready" and (2 in self.hits or self.phase == "remove"):
                phase = "remove"
            await self.update(phase)

    async def run(self):
        url = f"ws://{self.ip}:8765/socket.io/?EIO=4&transport=websocket"
        while True:
            try:
                async with DirectConnection(url, proxy=None, ping_interval=None, open_timeout=4,
                                            close_timeout=1, max_size=65536) as ws:
                    self.socket = ws
                    self.phase = "connecting"
                    while True:
                        probing = self.phase in ("connecting", "checking", "starting")
                        raw = await asyncio.wait_for(ws.recv(), 7 if probing else 43)
                        if raw == "2":
                            await ws.send("3")
                        elif isinstance(raw, str) and raw.startswith("0"):
                            await ws.send("40")
                        elif isinstance(raw, str) and raw.startswith("40"):
                            await self.command("info")
                        else:
                            obj = packet(raw)
                            if obj:
                                await self.receive(obj)
                                if obj.get("responseType") == "info" and self.phase == "checking":
                                    await self.command("GetState")
            except Exception as exc:
                print("Target Omni:", type(exc).__name__)
            finally:
                self.socket = None
            await self.update("retry")
            await asyncio.sleep(3)
