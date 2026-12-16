# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Command-line tool (server/cli.py) against a real local server.
Run: python -m tests.test_cli"""
import contextlib
import io
import json
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from server import app, cameras, camlist, cli, desktop

ROOT = Path(__file__).resolve().parent.parent


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


SERVER_BOOTSTRAP = """
import json, sys, time, uvicorn
from pathlib import Path
import numpy as np
from server import app, db

tmp = Path(sys.argv[1])
port = int(sys.argv[2])
plugged = [0]

class FakeCamera:
    def __init__(self, cam_id, device, width, height, fps, controls=None, levels=None):
        self.id = cam_id
        self.device = device
        self.frame = np.full((height, width, 3), 24, dtype=np.uint8)
        self.seq = 1
        self.ok = True
        self.levels = levels or {"brightness": 128.0, "contrast": 32.0, "gain": 0.0}
        self.refused = []
        self._controls = dict(controls or {})
    def set_controls(self, controls): self._controls = dict(controls or {})
    def wait_applied(self, timeout=1.5): return True
    def sleep(self): self.ok = False
    def wake(self): self.ok = True
    def stop(self): pass
    def join(self, timeout=None): pass

app.CONFIG_PATH = tmp / "config.json"
app.config.update({**app.DEFAULTS, "calibration": {}, "camera_controls": {}, "camera_levels": {}})
app.config["usb_enabled"] = True  # this fixture has already chosen USB scoring
app.extra_hosts = ["darts.example.com"]
app.cameras.Camera = FakeCamera
app.camlist.SYSFS = str(tmp / "no-sysfs")  # names by number, whatever cameras this computer has
def discover(max_index=10):
    flag = tmp / "plug2"
    return [0, 2] if flag.exists() else [0]
app.cameras.discover = discover
db.init(str(tmp / "test.db"))
app.cameras_on = True
app.start_cameras()
uvicorn.run(app.app, host="127.0.0.1", port=port, log_level="critical")
"""


def run_cli(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        rc = cli.main(list(argv))
    return rc, out.getvalue(), err.getvalue()


def test_probe():
    real_discover, real_sysfs = cameras.discover, camlist.SYSFS
    camlist.SYSFS = "/nonexistent"  # names by number, whatever cameras this computer has
    try:
        cameras.discover = lambda max_index=10: []
        rc, out, err = run_cli("cameras", "probe")
        assert rc == 0 and "No local USB cameras found" in out and err == "", (rc, out, err)

        cameras.discover = lambda max_index=10: [0, 2] if max_index == 6 else [0]
        rc, out, err = run_cli("cameras", "probe", "--max-index", "6", "--json")
        assert rc == 0 and err == ""
        data = json.loads(out)
        assert data == {
            "usb": [
                {"index": 0, "name": "usb:0", "label": "USB camera 1"},
                {"index": 2, "name": "usb:2", "label": "USB camera 2"},
            ]
        }, data
    finally:
        cameras.discover, camlist.SYSFS = real_discover, real_sysfs


def test_serve_forwards():
    called = []
    real_main = app.main
    real_argv = list(sys.argv)
    try:
        app.main = lambda: called.append(list(sys.argv))
        rc, _, _ = run_cli("serve", "--port", "9001", "--no-cameras", "--allow-host", "darts.example.com")
        assert rc == 0
        assert called == [["python -m server.app", "--port", "9001", "--no-cameras", "--allow-host", "darts.example.com"]]
        assert sys.argv == real_argv
    finally:
        app.main = real_main


def test_unreachable_server():
    port = free_port()
    rc, _, err = run_cli("--server", f"http://127.0.0.1:{port}", "status")
    assert rc == 1 and "Could not reach Darts S.A.M server" in err


def test_desktop_dispatch():
    assert desktop._cli_command([], cli.COMMANDS) is None
    assert desktop._cli_command(["--no-browser", "--no-cameras", "--port", "8123"], cli.COMMANDS) is None
    assert desktop._cli_command(["status"], cli.COMMANDS) == "status"
    assert desktop._cli_command(["--server", "http://127.0.0.1:8000", "--json", "cameras", "list"], cli.COMMANDS) == "cameras"
    assert desktop._cli_command(["--server=http://127.0.0.1:8000", "-k", "watch"], cli.COMMANDS) == "watch"
    assert desktop._cli_command(["cli", "--help"], cli.COMMANDS) == "cli"
    assert desktop._cli_command(["serve", "--port", "9002"], cli.COMMANDS) == "serve"

    real_argv = list(sys.argv)
    real_cli_main = cli.main
    real_app_main = app.main
    real_running = desktop._running
    real_open = desktop.webbrowser.open
    try:
        seen_cli = []
        cli.main = lambda argv=None: (seen_cli.append(list(argv)), 0)[1]

        sys.argv = ["DartsSAM", "--json", "cameras", "list"]
        try:
            desktop.main()
            raise AssertionError("expected SystemExit")
        except SystemExit as e:
            assert e.code == 0
        assert seen_cli == [["--json", "cameras", "list"]]

        seen_cli.clear()
        sys.argv = ["DartsSAM", "cli", "--help"]
        try:
            desktop.main()
            raise AssertionError("expected SystemExit")
        except SystemExit as e:
            assert e.code == 0
        assert seen_cli == [["--help"]]

        seen_app = []
        opened = []
        desktop._running = lambda addr: False
        desktop.webbrowser.open = lambda url: opened.append(url)
        app.main = lambda: seen_app.append(list(sys.argv))

        sys.argv = ["DartsSAM", "serve", "--port", "9002", "--no-cameras"]
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            desktop.main()
        assert seen_app == [["DartsSAM", "--port", "9002", "--no-cameras"]]
        assert opened == []  # headless serve must not open a browser
    finally:
        sys.argv = real_argv
        cli.main = real_cli_main
        app.main = real_app_main
        desktop._running = real_running
        desktop.webbrowser.open = real_open


def wait_ready(base: str, proc: subprocess.Popen):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        assert proc.poll() is None, f"server exited early with {proc.returncode}"
        try:
            with urllib.request.urlopen(base + "/api/status", timeout=1) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.05)
    raise AssertionError(f"server at {base} did not become ready")


def main():
    test_probe()
    test_serve_forwards()
    test_unreachable_server()
    test_desktop_dispatch()

    with tempfile.TemporaryDirectory() as tmp:
        tmp_path = Path(tmp)
        port = free_port()
        base = f"http://127.0.0.1:{port}"
        proc = subprocess.Popen(
            [sys.executable, "-c", SERVER_BOOTSTRAP, str(tmp_path), str(port)],
            cwd=ROOT,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        try:
            wait_ready(base, proc)

            # --json and --server work before or after the subcommand
            rc, out, err = run_cli("--server", base, "--json", "status")
            assert rc == 0 and err == "", err
            st = json.loads(out)
            assert st["status"]["cameras"][0]["name"] == "usb:0"

            rc, out, _ = run_cli("cameras", "list", "--server", base, "--json")
            assert rc == 0 and json.loads(out)["cameras"][0]["id"] == 0

            # --allow-host allows extra hostname through LocalOnly
            req = urllib.request.Request(f"{base}/api/status", headers={"Host": "darts.example.com"})
            with urllib.request.urlopen(req, timeout=5) as resp:
                assert resp.status == 200

            # add, disable, enable, place, remove
            rc, out, err = run_cli("cameras", "add", "192.168.1.50:8080/video", "--server", base, "--json")
            assert rc == 0, err
            names = [c["name"] for c in json.loads(out)["cameras"]]
            assert names == ["usb:0", "http://192.168.1.50:8080/video"], names

            rc, out, _ = run_cli("cameras", "disable", "http://192.168.1.50:8080/video", "--server", base, "--json")
            assert rc == 0 and [c["name"] for c in json.loads(out)["off"]] == ["http://192.168.1.50:8080/video"]

            rc, out, _ = run_cli("cameras", "enable", "http://192.168.1.50:8080/video", "--server", base, "--json")
            assert rc == 0 and len(json.loads(out)["cameras"]) == 2

            rc, out, _ = run_cli("cameras", "place", "0", "http://192.168.1.50:8080/video", "--server", base, "--json")
            assert rc == 0 and [c["name"] for c in json.loads(out)["cameras"]] == ["http://192.168.1.50:8080/video", "usb:0"]

            rc, out, _ = run_cli("cameras", "remove", "http://192.168.1.50:8080/video", "--server", base, "--json")
            assert rc == 0 and [c["name"] for c in json.loads(out)["cameras"]] == ["usb:0"]

            # refresh finds a newly plugged camera
            (tmp_path / "plug2").write_text("1")
            rc, out, _ = run_cli("cameras", "refresh", "--server", base, "--json")
            assert rc == 0 and [c["name"] for c in json.loads(out)["cameras"]] == ["usb:0", "usb:2"]

            # snapshot by camera name and by id
            snap_file = tmp_path / "snap.jpg"
            rc, out, _ = run_cli("cameras", "snapshot", "usb:2", "--out", str(snap_file), "--server", base, "--json")
            assert rc == 0 and json.loads(out)["camera_id"] == 1
            assert snap_file.read_bytes().startswith(b"\xff\xd8\xff")

            # manual 4-point calibration, then overlay snapshot
            rc, out, _ = run_cli(
                "cameras", "calibrate", "usb:0",
                "--points", "100,100", "200,100", "200,200", "100,200",
                "--server", base, "--json",
            )
            assert rc == 0 and json.loads(out) == {"ok": True}
            overlay_file = tmp_path / "overlay.jpg"
            rc, _, _ = run_cli("cameras", "snapshot", "0", "--overlay", "--out", str(overlay_file), "--server", base)
            assert rc == 0 and overlay_file.read_bytes().startswith(b"\xff\xd8\xff")

            # controls read & update
            rc, out, _ = run_cli("cameras", "controls", "usb:0", "--brightness", "90", "--zoom", "1.5", "--server", base, "--json")
            assert rc == 0
            ctrl_res = json.loads(out)
            assert ctrl_res["controls"]["brightness"] == 90.0 and ctrl_res["controls"]["zoom"] == 1.5
            rc, out, _ = run_cli("cameras", "controls", "0", "--server", base, "--json")
            assert rc == 0 and json.loads(out)["controls"]["brightness"] == 90.0
            rc, out, _ = run_cli("cameras", "controls", "0", "--reset", "--server", base, "--json")
            assert rc == 0 and json.loads(out)["controls"]["zoom"] == 1.0

            # settings read & update
            rc, out, _ = run_cli("cameras", "settings", "--fps", "30", "--server", base, "--json")
            assert rc == 0 and json.loads(out)["settings"]["fps"] == 30

            # wake, reset, simulate
            assert run_cli("cameras", "wake", "--server", base)[0] == 0
            assert run_cli("reset", "--server", base)[0] == 0
            rc, out, _ = run_cli("simulate", "dart", "0", "103", "--server", base, "--json")
            assert rc == 0 and json.loads(out)["seg"] == 20 and json.loads(out)["mult"] == 3
            rc, out, _ = run_cli("simulate", "dart", "0", "103", "--server", base)
            assert rc == 0 and "T20" in out

            # watch streams live WebSocket events. It runs as its own process:
            # run_cli swaps the process-wide sys.stdout, so a watcher thread's
            # dart line landed in the simulate call's capture (failed 2 runs in 3).
            watch = subprocess.Popen(
                [sys.executable, "-m", "server.cli", "watch", "--count", "2", "--server", base, "--json"],
                cwd=ROOT,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            # Keep throwing until the watcher has its dart: one thrown before it
            # has connected is missed.
            deadline = time.time() + 5
            while watch.poll() is None and time.time() < deadline:
                assert run_cli("simulate", "dart", "0", "0", "--server", base)[0] == 0
                with contextlib.suppress(subprocess.TimeoutExpired):
                    watch.wait(0.25)
            if watch.poll() is None:
                watch.kill()
            watch_stdout, watch_stderr = watch.communicate(timeout=5)
            assert watch.returncode == 0, (watch.returncode, watch_stdout, watch_stderr)
            lines = [json.loads(line) for line in watch_stdout.strip().splitlines()]
            assert lines[0]["type"] == "hello" and lines[1]["type"] == "dart" and lines[1]["seg"] == 25

            # bad camera name gives clear error
            rc, _, err = run_cli("cameras", "snapshot", "usb:99", "--out", str(snap_file), "--server", base)
            assert rc == 1 and "No active camera named" in err
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
            if proc.stderr:
                proc.stderr.close()

    print("OK")


if __name__ == "__main__":
    main()
