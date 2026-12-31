# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Try the unreleased features: a throwaway hosted site with all of them on.

  python tools/try_local.py                              # http://<this computer>:8620
  python tools/try_local.py --features online,career     # only these (see server/features.py)

Ann and Bob have accounts, and are admins. Sign in by email: the code is printed
here, not sent. The site can be reached from other computers on the network while
this runs. Ctrl+C stops it and deletes everything it kept."""
import argparse
import asyncio
import json
import os
import signal
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from server import db, features, hoststore  # noqa: E402

PEOPLE = {"Ann": "ann@example.com", "Bob": "bob@example.com"}


async def pipe(reader, writer):
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except OSError:
        pass
    finally:
        writer.close()


async def serve(port: int, folder: Path, settings: dict, name: str):
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        inner = s.getsockname()[1]  # the site itself only listens on this computer (server/host.py)

    async def forward(reader, writer):
        try:
            up_reader, up_writer = await asyncio.open_connection("127.0.0.1", inner)
        except OSError:
            return writer.close()
        await asyncio.gather(pipe(reader, up_writer), pipe(up_reader, writer))

    try:
        front = await asyncio.start_server(forward, "0.0.0.0", port)
    except OSError as e:
        sys.exit(f"Port {port} can't be used ({e.strerror}). Try another: --port {port + 1}")
    store = hoststore.Store(folder / "data")
    for nickname, email in PEOPLE.items():
        account = store.create_account(hoststore.email_sub(email), nickname, True)
        with db.at(store.account_db(account["id"])):
            db.add_player(nickname)
    (folder / "host.json").write_text(json.dumps(settings), encoding="utf-8")
    stop = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            asyncio.get_running_loop().add_signal_handler(sig, stop.set)
        except NotImplementedError:  # Windows: Ctrl+C ends asyncio.run instead
            pass
    # (a session of its own: Ctrl+C comes here first, and this stops the site)
    site = subprocess.Popen([sys.executable, "-m", "server.host", "--port", str(inner), "--data", str(folder / "data"),
                             "--settings", str(folder / "host.json")], cwd=ROOT, start_new_session=True)
    try:
        while site.poll() is None and not stop.is_set():
            try:
                (await asyncio.open_connection("127.0.0.1", inner))[1].close()
                break
            except OSError:
                await asyncio.sleep(0.1)
        if site.poll() is None and not stop.is_set():
            print(f"""
Practice site, with {settings['features']} on:
  from any computer on your network   http://{name}:{port}
  on this computer                    http://localhost:{port}
Sign in by email as {' or '.join(PEOPLE.values())} (admins: they see every feature, on or off).
Any other made-up address is an ordinary player, who sees only what is on.
The sign-in code is printed below, after "--- email to". Two players: use two browsers, or a private window.
Cameras, microphone and offline use need the localhost address: browsers only allow them there or over https.
Ctrl+C stops the site and deletes all of it.
""", flush=True)
        while site.poll() is None and not stop.is_set():
            await asyncio.sleep(0.2)
    finally:
        front.close()
        ended = site.poll()
        if ended is None:
            site.terminate()
            try:
                site.wait(5)
            except subprocess.TimeoutExpired:  # an open app's line holds it
                site.kill()
                site.wait()
    if ended is not None:
        sys.exit(f"The site stopped by itself (exit code {ended}); what it said is above.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8620)
    ap.add_argument("--features", default="all", help='names with commas between them, "all", or "" for none')
    ap.add_argument("--name", default=socket.gethostname(), help="what other computers call this one")
    args = ap.parse_args()
    try:
        features.parse(args.features)
    except ValueError as e:
        sys.exit(str(e))
    settings = {"google_client_id": "practice.apps.googleusercontent.com", "site": f"http://{args.name}:{args.port}",
                "admins": list(PEOPLE.values()), "features": args.features, "dev": True}
    (ROOT / ".run").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="try-local-", dir=ROOT / ".run") as tmp:
        try:
            asyncio.run(serve(args.port, Path(tmp), settings, args.name))
        except KeyboardInterrupt:
            pass
    print("Stopped, and deleted what it kept.")


if __name__ == "__main__":
    main()
