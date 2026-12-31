# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""How many online matches the hosted site can take, tried on a throwaway copy on this computer.

  load_test.py costs   --dir D     what one app opening, one live line and one dart cost the server
  load_test.py steps   --dir D     5, 10, 20, 30 matches at a player's pace, with people opening the app meanwhile
  load_test.py restart --dir D     a restart with 100 apps open: how long until all are back

Each starts this copy's own server.host on 127.0.0.1 (--port, default 8920), on made-up accounts seeded afresh in
--dir (a throwaway folder, wiped at its start), and stops it at the end. It can't be pointed at a running server.
The server gets --quota percent of one processor core (default 25, an e2-micro's steady share; 0 = no limit) and
1 GB of memory, which needs Linux with systemd. What an app opening asks for is recorded first with a real browser
(tools/load_visit.mjs; CHROME=/path/to/chrome if it finds none). Counting a dart's disk writes needs strace.

The numbers depend on how busy the computer is: compare two runs made one after the other. Not covered: Caddy, TLS,
real networks and the server's own disk. The results are printed, and kept in <dir>/<command>.json.
"""
import argparse
import asyncio
import json
import os
import random
import re
import shutil
import signal
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path

import httpx2 as httpx
from websockets.asyncio.client import connect

ROOT = Path(__file__).resolve().parent.parent
MINE = ".load-test"  # marks a folder as this tool's, to wipe
VISITORS = 60        # accounts that open the app during `steps`
PACE_DART, PACE_TAKEOUT = 1.5, 10.0  # seconds: three darts, then a walk to the board and back
SNAP = b"\xff\xd8\xff\xe0" + bytes(24 * 1024)  # a dart close-up's worth


class Server:
    """The hosted site, started here and stopped here."""

    def __init__(self, args, log, quota=0, trace=None):
        self.port, self.log = args.port, args.dir / log
        cmd = ["nice", "-n", "10", sys.executable, "-m", "server.host", "--port", str(args.port),
               "--data", str(args.dir / "data"), "--settings", str(args.dir / "host.json")]
        if trace:
            cmd = ["strace", "-f", "-qq", "-e", "trace=fsync,fdatasync", "-o", str(trace)] + cmd
        if quota:
            cmd = ["systemd-run", "--user", "--scope", "--quiet", "-p", f"CPUQuota={quota}%",
                   "-p", "MemoryMax=1G", "-p", "MemorySwapMax=0", "--"] + cmd
        env = dict(os.environ, DARTSSAM_HOME=str(args.dir / "home"), PYTHONUNBUFFERED="1")
        with open(self.log, "w") as out:
            self.proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)

    def __enter__(self):
        end = time.time() + 120
        while time.time() < end:
            if self.proc.poll() is not None:
                sys.exit("the server stopped: " + self.log.read_text()[-1500:])
            try:
                socket.create_connection(("127.0.0.1", self.port), 1).close()
                return self
            except OSError:
                time.sleep(0.2)
        self.__exit__()
        sys.exit("the server did not start in 2 minutes")

    def __exit__(self, *_):
        for sig in (signal.SIGINT, signal.SIGKILL):  # to its group: strace's child too
            try:
                os.killpg(self.proc.pid, sig)
                self.proc.wait(15)
                return
            except ProcessLookupError:
                return
            except subprocess.TimeoutExpired:
                pass

    def cpu(self):
        """Seconds of processor time used so far (nice and systemd-run become the server, so the pid is its own)."""
        f = Path(f"/proc/{self.proc.pid}/stat").read_text().rsplit(")", 1)[1].split()
        return (int(f[11]) + int(f[12])) / os.sysconf("SC_CLK_TCK")

    def memory(self):
        return round(int(re.search(r"VmRSS:\s+(\d+)", Path(f"/proc/{self.proc.pid}/status").read_text())[1]) / 1024)


def cookie(who):
    return {"Cookie": "ds_session=" + who["token"]}


def live(port, who, **more):
    return connect(f"ws://127.0.0.1:{port}/ws", additional_headers=cookie(who), ping_interval=None, max_size=2**22, **more)


class Match:
    """Two signed-in players in a 501. The site keeps no score, so it goes on for as long as it is played."""

    def __init__(self, port, a, b):
        self.base, self.port, self.who = f"http://127.0.0.1:{port}", port, (a, b)
        self.lines, self.seq, self.turn = [], 0, 0

    async def call(self, http, who, path, body=None):
        r = await http.post(self.base + path, json=body, headers=cookie(who))
        if r.status_code >= 300:
            raise RuntimeError(f"POST {path}: {r.status_code} {r.text[:200]}")
        return r.json()

    async def start(self, http):
        a, b = self.who
        room = await self.call(http, a, "/api/rooms", {"gameId": "x01", "opts": {"start": 501, "first": "host"}})
        self.room = room["id"]
        await self.call(http, b, "/api/rooms/join", {"code": room["code"]})
        for who in self.who:
            self.lines.append(await live(self.port, who, open_timeout=60))
            await self.lines[-1].send(json.dumps({"type": "room.sub", "roomId": self.room}))
        await self.call(http, a, f"/api/rooms/{self.room}/start")

    async def heard(self, line):
        while True:
            m = json.loads(await asyncio.wait_for(line.recv(), 60))
            if m["type"] == "room.ev":
                return time.perf_counter()
            if m["type"] in ("room.err", "room.resync"):
                raise RuntimeError(json.dumps(m)[:200])

    async def dart(self):
        """One dart from whoever's turn it is; the seconds until the other player has it."""
        me, other, end = self.turn, 1 - self.turn, self.seq % 3 == 2
        ev = {"t": "dart", "seg": random.randint(1, 20), "mult": 1, "x": random.uniform(-150, 150),
              "y": random.uniform(-150, 150), "ts": int(time.time() * 1000)}
        began = time.perf_counter()
        await self.lines[me].send(json.dumps({"type": "room.act", "roomId": self.room, "opId": f"{self.seq}-{me}",
                                              "baseSeq": self.seq, "ev": ev, "turnEnd": end, "finished": False}))
        there, _ = await asyncio.gather(self.heard(self.lines[other]), self.heard(self.lines[me]))
        self.seq += 1
        self.turn = other if end else me
        return there - began

    async def closeup(self, http, thrower, slot):
        """The thrower's camera sends its picture of the dart, and the other player fetches it."""
        url = f"{self.base}/api/rooms/{self.room}/snap"
        r = await http.post(f"{url}?slot={slot}&seg=20&mult=1", content=SNAP,
                            headers={**cookie(self.who[thrower]), "Content-Type": "image/jpeg"})
        r.raise_for_status()
        (await http.get(f"{url}/{r.json()['snap']['snapId']}", headers=cookie(self.who[1 - thrower]))).raise_for_status()

    async def close(self):
        for line in self.lines:
            await line.close()


def seed(args, n):
    """A fresh data folder with n made-up accounts, each signed in."""
    d = args.dir
    if d.exists() and any(d.iterdir()) and not (d / MINE).exists():
        sys.exit(f"{d} has something else in it: give an empty or new folder.")
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True)
    (d / MINE).touch()
    (d / "host.json").write_text(json.dumps({"google_client_id": "loadtest.apps.googleusercontent.com", "dev": True}))
    sys.path.insert(0, str(ROOT))
    from server import hoststore
    store, out = hoststore.Store(d / "data"), []
    print(f"PROGRESS: preparing 0/2: making {n} made-up accounts", flush=True)
    for i in range(n):
        a = store.create_account(f"load:{i:05d}", f"Load{i:05d}", False)
        store.account_db(a["id"])
        out.append({"id": a["id"], "token": store.new_session(a["id"])})
    return out


def record(args, who):
    """What a browser asks for: {"first": [(method, address, status)], "again": ...}, from the server's own log."""
    print("PROGRESS: preparing 1/2: opening the app twice in a browser, to see what it asks for", flush=True)
    with Server(args, "visit.log") as s:
        done = subprocess.run(["node", str(ROOT / "tools" / "load_visit.mjs"), f"http://127.0.0.1:{args.port}", who["token"],
                               str(args.dir / "profile")], capture_output=True, text=True, timeout=180)
    if done.returncode:
        sys.exit("the browser visit failed: " + (done.stdout + done.stderr)[-1500:])
    lists, part = {}, None
    for line in s.log.read_text().splitlines():
        m = re.search(r'"(GET|HEAD|POST|PUT|PATCH|DELETE) (\S+) HTTP[^"]*" (\d{3})', line)
        if m and m[2].startswith("/__mark_"):
            part = lists.setdefault(m[2].removeprefix("/__mark_"), [])
        elif m and part is not None:
            part.append(m.groups())
    if not lists.get("first") or not lists.get("again"):
        sys.exit(f"the browser asked for nothing: see {s.log}")
    shutil.rmtree(args.dir / "profile", ignore_errors=True)
    print("PROGRESS: preparing 2/2", flush=True)
    return lists


async def app_open(port, who, asked, etags, count=None):
    """The same requests as the browser's, in its order, six at a time; the seconds it took."""
    began, six = time.perf_counter(), asyncio.Semaphore(6)
    async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", timeout=120) as http:
        async def one(method, path, status):
            async with six:
                h = {**cookie(who), "Accept-Encoding": "gzip"}
                if status == "304" and path in etags:
                    h["If-None-Match"] = etags[path]
                if status == "206":
                    h["Range"] = "bytes=0-65535"
                r = await http.request(method, path, headers=h, json={"events": []} if method == "POST" else None)
                etags[path] = r.headers.get("etag", "")
                if count is not None:
                    count["requests"] += 1
                    count["bytes"] += r.num_bytes_downloaded
        async with live(port, who, open_timeout=60) as line:
            await line.recv()
            await asyncio.gather(*(one(*a) for a in asked))
    return time.perf_counter() - began


def at(xs, share):
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(share * len(xs)))], 3) if xs else None


async def costs(args):
    who = seed(args, 60)
    asked, out, rounds = record(args, who[0]), {}, 5
    with Server(args, "server.log") as s:  # no limit: processor time is counted, not waited for
        etags = {}
        await app_open(args.port, who[0], asked["first"], etags)
        for kind in ("first", "again"):
            count, c0 = {"requests": 0, "bytes": 0}, s.cpu()
            for _ in range(rounds):
                await app_open(args.port, who[0], asked[kind], etags, count)
            out[f"app_open_{kind}"] = {"cpu_s": round((s.cpu() - c0) / rounds, 2), "requests": count["requests"] // rounds,
                                       "mb": round(count["bytes"] / rounds / 1e6, 2)}
        c0 = s.cpu()
        for w in who[:50]:
            async with live(args.port, w) as line:
                await line.recv()
        out["live_line_cpu_ms"] = round((s.cpu() - c0) / 50 * 1000, 1)
        out["memory_mb"] = s.memory()
    print("PROGRESS: measured 1/2", flush=True)
    if not shutil.which("strace"):
        print("NOT MEASURED: a dart's forced disk writes (strace is not installed)")
    else:
        trace = args.dir / "strace.log"
        with Server(args, "strace-server.log", trace=trace):
            async with httpx.AsyncClient(timeout=60) as http:
                m = Match(args.port, who[1], who[2])
                await m.start(http)
                await asyncio.sleep(2)
                n = len(re.findall(r"\bf(?:data)?sync\(", trace.read_text(errors="replace")))
                for _ in range(60):
                    await m.dart()
                await asyncio.sleep(1)
                out["forced_disk_writes_a_dart"] = round((len(re.findall(r"\bf(?:data)?sync\(", trace.read_text(errors="replace"))) - n) / 60, 2)
                await m.close()
        trace.unlink()
    print("PROGRESS: measured 2/2", flush=True)
    return out


async def steps(args):
    sizes = [int(x) for x in args.steps.split(",")]
    who = seed(args, 2 * max(sizes) + VISITORS)
    asked, rows = record(args, who[0]), []
    darts, opens, health, errors, matches, tasks = [], [], [], [], [], []

    async def play(m, http):
        camera = random.random() < args.camera
        await asyncio.sleep(random.random() * 13)
        while True:
            for slot in range(3):
                try:
                    thrower = m.turn
                    darts.append((time.time(), await m.dart()))
                    if camera:
                        await m.closeup(http, thrower, slot)
                except Exception as e:
                    errors.append((time.time(), f"dart: {e!r}"[:150]))
                    return
                await asyncio.sleep(PACE_DART)
            await asyncio.sleep(PACE_TAKEOUT)

    async def open_one(w, kind):
        t = time.time()
        try:
            opens.append((t, kind, await asyncio.wait_for(app_open(args.port, w, asked[kind], etags), 90)))
        except Exception as e:
            errors.append((t, f"app open: {e!r}"[:150]))

    async def visitors():
        """Each player opens the app once in a 10-minute match; one opening in five is a new device."""
        i = 0
        while True:
            tasks.append(asyncio.create_task(open_one(who[-1 - i % VISITORS], "first" if i % 5 == 4 else "again")))
            i += 1
            await asyncio.sleep(600 / (2 * len(matches)))

    async def pings():
        """As web/app.js does: the site closes a line it hears nothing on."""
        while True:
            await asyncio.gather(*(line.send('{"type":"ping"}') for m in matches for line in m.lines), return_exceptions=True)
            await asyncio.sleep(15)

    async def checker():
        async with httpx.AsyncClient(timeout=30) as http:
            while True:
                t = time.time()
                try:
                    (await http.get(f"http://127.0.0.1:{args.port}/api/health")).raise_for_status()
                    health.append((t, time.time() - t))
                except Exception as e:
                    errors.append((t, f"health: {e!r}"[:150]))
                await asyncio.sleep(3)

    with Server(args, "server.log", quota=args.quota) as s:
        etags = {}
        await app_open(args.port, who[0], asked["first"], etags)
        try:
            async with httpx.AsyncClient(timeout=90) as http:
                tasks += [asyncio.create_task(checker()), asyncio.create_task(pings())]
                for k, n in enumerate(sizes):
                    print(f"PROGRESS: steps {k}/{len(sizes)}: {n} matches", flush=True)
                    while len(matches) < n:
                        i = len(matches)
                        m = Match(args.port, who[2 * i], who[2 * i + 1])
                        await m.start(http)
                        matches.append(m)
                        tasks.append(asyncio.create_task(play(m, http)))
                    if k == 0:
                        tasks.append(asyncio.create_task(visitors()))
                    await asyncio.sleep(12)
                    t0, c0 = time.time(), s.cpu()
                    await asyncio.sleep(args.secs)
                    t1, c1 = time.time(), s.cpu()
                    d, h = ([x for t, x in xs if t0 <= t < t1] for xs in (darts, health))
                    first, again = ([x for t, kk, x in opens if kk == kind and t0 <= t + x < t1] for kind in ("first", "again"))
                    wrong = [x for t, x in errors if t0 <= t < t1]
                    rows.append({"matches": n, "darts": len(d), "dart_median_s": at(d, .5), "dart_95_s": at(d, .95),
                                 "app_opens": len(again), "app_open_median_s": at(again, .5),
                                 "first_opens": len(first), "first_open_median_s": at(first, .5), "health_95_s": at(h, .95),
                                 "core_used": round((c1 - c0) / (t1 - t0), 2), "memory_mb": s.memory(),
                                 "errors": len(wrong), "computer_load": round(os.getloadavg()[0], 1)})
                    print(json.dumps(rows[-1]), *wrong[:3], flush=True)
        finally:
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
            await asyncio.gather(*(m.close() for m in matches), return_exceptions=True)
    print(f"PROGRESS: steps {len(sizes)}/{len(sizes)}", flush=True)
    return rows


async def restart(args):
    who, back = seed(args, args.apps), set()

    async def app(w):
        while True:  # as web/app.js does: again 3 seconds after the line is lost
            try:
                async with live(args.port, w, open_timeout=300) as line:
                    await line.recv()
                    back.add(w["id"])
                    while True:  # a ping every 15 s, as web/app.js does; ends when the line is lost
                        await line.send('{"type":"ping"}')
                        try:
                            while True:
                                await asyncio.wait_for(line.recv(), 15)
                        except asyncio.TimeoutError:
                            pass
            except Exception:
                pass
            back.discard(w["id"])
            await asyncio.sleep(3)

    async def all_back(limit):
        began, waits = time.time(), []
        async with httpx.AsyncClient(timeout=30) as http:
            while len(back) < len(who) and time.time() - began < limit:
                t = time.time()
                try:
                    await http.get(f"http://127.0.0.1:{args.port}/api/health")
                except httpx.HTTPError:
                    pass
                waits.append(time.time() - t)
                await asyncio.sleep(0.5)
        return time.time() - began, max(waits, default=0)

    tasks = []
    try:
        with Server(args, "before.log", quota=args.quota):
            tasks = [asyncio.create_task(app(w)) for w in who]
            await all_back(300)
            if len(back) < len(who):
                sys.exit(f"only {len(back)} of {len(who)} apps connected before the restart")
        print("PROGRESS: restarts 0/1", flush=True)
        back.clear()
        with Server(args, "after.log", quota=args.quota) as s:
            secs, worst = await all_back(300)
            out = {"apps": len(who), "back": len(back), "all_back_s": round(secs, 1), "longest_wait_s": round(worst, 1), "cpu_s": round(s.cpu(), 1)}
            for t in tasks:
                t.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    finally:
        for t in tasks:
            t.cancel()
    print("PROGRESS: restarts 1/1", flush=True)
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=("costs", "steps", "restart"))
    ap.add_argument("--dir", type=lambda p: Path(p).resolve(), required=True, help="a throwaway folder, wiped at the start")
    ap.add_argument("--port", type=int, default=8920)
    ap.add_argument("--quota", type=int, default=25, help="steps, restart: percent of one core for the server (0 = no limit)")
    ap.add_argument("--steps", default="5,10,20,30", help="steps: how many matches, smallest first")
    ap.add_argument("--secs", type=int, default=90, help="steps: how long each is measured")
    ap.add_argument("--camera", type=float, default=0.5, help="steps: the share of matches that send dart close-ups")
    ap.add_argument("--apps", type=int, default=100, help="restart: how many apps are open")
    args = ap.parse_args()
    if args.quota and args.command != "costs" and not shutil.which("systemd-run"):
        sys.exit("holding the server to a share of a core needs systemd-run: without it, only --quota 0.")
    with socket.socket() as s:  # someone else's server would be measured, or bothered, in place of ours
        if s.connect_ex(("127.0.0.1", args.port)) == 0:
            sys.exit(f"port {args.port} is in use: give another with --port.")
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # stopped from outside: the server goes too
    out = asyncio.run({"costs": costs, "steps": steps, "restart": restart}[args.command](args))
    (args.dir / f"{args.command}.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
