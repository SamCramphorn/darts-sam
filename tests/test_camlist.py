# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Camera names, labels and which cameras run. Run: python -m tests.test_camlist"""
from server import camlist


def discover_off_the_pi():
    from server import cameras

    class Cap:
        opened = []

        def __init__(self, index, backend=None):
            self.index = index
            Cap.opened.append(index)

        def isOpened(self):
            return self.index in (0, 1, 2)

        def read(self):
            return (self.index in (0, 2), None)  # 1 opens but gives no picture

        def release(self):
            pass

    real = cameras.cv2.VideoCapture, cameras.sys.platform
    cameras.cv2.VideoCapture, cameras.sys.platform = Cap, "darwin"
    try:
        assert cameras.discover() == [0, 2]
        assert Cap.opened == [0, 1, 2, 3, 4]  # stopped after 3 and 4 both failed
    finally:
        cameras.cv2.VideoCapture, cameras.sys.platform = real


def windows_uses_directshow():
    """On Windows OpenCV's default (Media Foundation) starts each camera
    uncompressed, so only one fits through a USB hub: DirectShow takes MJPG.
    Finding and opening must use the same system, or the numbers differ."""
    from server import cameras

    class Cap:
        used = []
        params = []

        def __init__(self, index, backend=None, params=None):
            Cap.used.append(backend)
            Cap.params.append(params)

        def isOpened(self):
            return False

        def read(self):
            return False, None

        def set(self, *a):
            return True

        def release(self):
            pass

    real = cameras.cv2.VideoCapture, cameras.sys.platform
    cameras.cv2.VideoCapture, cameras.sys.platform = Cap, "win32"
    try:
        cameras.discover()
        cam = cameras.Camera.__new__(cameras.Camera)  # without its thread
        cam.device, cam._size = 0, (1280, 720, 15)
        cam._open()
        assert Cap.used and set(Cap.used) == {cameras.cv2.CAP_DSHOW}
        # MJPG, size and rate go in the open call: DirectShow ignores them set after.
        cv2 = cameras.cv2
        assert [cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"), cv2.CAP_PROP_FRAME_WIDTH, 1280,
                cv2.CAP_PROP_FRAME_HEIGHT, 720, cv2.CAP_PROP_FPS, 15] in Cap.params
        cameras.sys.platform = "linux"
        assert cameras.backend() == cameras.cv2.CAP_V4L2
        cameras.sys.platform = "darwin"
        assert cameras.backend() == cameras.cv2.CAP_ANY
    finally:
        cameras.cv2.VideoCapture, cameras.sys.platform = real

def make_sysfs(root, cameras):
    """A fake /sys: cameras is {video number: (port, vid, pid, serial)}; the capture nodes only."""
    import os
    for n, (port, vid, pid, serial) in cameras.items():
        usb = os.path.join(root, "devices", "usb1", port)
        iface = os.path.join(usb, f"{port}:1.0")
        os.makedirs(iface, exist_ok=True)
        for file, text in (("idVendor", vid), ("idProduct", pid), ("serial", serial)):
            if text:
                with open(os.path.join(usb, file), "w") as f:
                    f.write(text + "\n")
        os.makedirs(os.path.join(root, "class", f"video{n}"), exist_ok=True)
        os.symlink(iface, os.path.join(root, "class", f"video{n}", "device"))
    return os.path.join(root, "class")


def names_by_identity():
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        sysfs = make_sysfs(tmp, {0: ("1-8", "0bda", "5844", "200901010001"),
                                 2: ("1-12", "0bda", "5844", "200901010001"),
                                 4: ("1-1", "0bda", "5844", "200901010001")})
        # three identical cameras with one serial: told apart by the USB port
        assert camlist.identify([0, 2, 4], "linux", sysfs) == {0: "usb:port-1-8", 2: "usb:port-1-12", 4: "usb:port-1-1"}
        assert camlist.name(2) == "usb:port-1-12" and camlist.device("usb:port-1-12") == 2
        assert camlist.label("usb:port-1-12") == "USB camera 2" and camlist.kind("usb:port-1-1") == "usb"
        assert camlist.running([0, 2, 4], [], ["usb:port-1-8"]) == [2, 4]
        assert camlist.ordered([0, 2, 4], ["usb:port-1-1"]) == [4, 0, 2]
    with tempfile.TemporaryDirectory() as tmp:
        # one with its own serial: named by it, wherever it is plugged in; a hub port with dots
        sysfs = make_sysfs(tmp, {0: ("1-4.2", "046d", "0825", "ABC123"), 2: ("1-5", "0bda", "5844", "S"),
                                 4: ("1-6", "0bda", "5844", "S"), 6: ("1-7", "0bda", "5844", "")})
        got = camlist.identify([0, 2, 4, 6, 8], "linux", sysfs)  # 8: no sysfs entry at all
        assert got == {0: "usb:046d:0825:ABC123", 2: "usb:port-1-5", 4: "usb:port-1-6",
                       6: "usb:port-1-7", 8: "usb:8"}, got
        assert camlist.device("usb:046d:0825:ABC123") == 0 and camlist.device("usb:8") == 8
        # Windows and macOS: by number, as before
        assert camlist.identify([0, 1], "win32", sysfs) == {0: "usb:0", 1: "usb:1"}
        assert camlist.identify([0, 1], "darwin", sysfs) == {0: "usb:0", 1: "usb:1"}
        assert camlist.name(1) == "usb:1" and camlist.label("usb:1") == "USB camera 2"
    camlist.identify([])  # names by number again for the rest


def old_names_migrate():
    import copy
    # Sam's live file: usb:1 has no camera now, usb:4 has one but was never in "order"
    old = {"calibration": {"usb:0": "A", "usb:2": "B", "usb:1": "S", "usb:4": "D", "http://p/v": "P"},
           "off": ["usb:4", "usb:7"], "order": ["usb:2", "usb:1", "usb:0"],
           "camera_controls": {"usb:0": {"focus": 5}}, "camera_levels": {"usb:2": {"gain": 1}}}
    names = {0: "usb:port-1-8", 2: "usb:port-1-12", 4: "usb:port-1-1"}
    cfg = copy.deepcopy(old)
    assert camlist.migrate(cfg, names) is True
    assert cfg["calibration"] == {"usb:port-1-8": "A", "usb:port-1-12": "B", "usb:port-1-1": "D", "http://p/v": "P"}
    assert cfg["order"] == ["usb:port-1-12", "usb:port-1-8"] and cfg["off"] == ["usb:port-1-1"]
    assert cfg["camera_controls"] == {"usb:port-1-8": {"focus": 5}}
    assert cfg["camera_levels"] == {"usb:port-1-12": {"gain": 1}}
    # nothing deleted: the camera that is gone is kept aside
    assert cfg["legacy"] == {"calibration": {"usb:1": "S"}, "order": ["usb:1"], "off": ["usb:7"]}, cfg["legacy"]
    # every attached camera's calibration waits to be checked; the phone's does not
    assert sorted(cfg["needs_lineup"]) == ["usb:port-1-1", "usb:port-1-12", "usb:port-1-8"]
    # once only
    again = copy.deepcopy(cfg)
    assert camlist.migrate(cfg, names) is False and cfg == again
    # never over a new-style key
    cfg = {"calibration": {"usb:0": "old", "usb:port-1-8": "new"}, "order": ["usb:0", "usb:port-1-8"]}
    assert camlist.migrate(cfg, names) is True
    assert cfg["calibration"] == {"usb:port-1-8": "new"} and cfg["legacy"]["calibration"] == {"usb:0": "old"}
    assert cfg["order"] == ["usb:port-1-8"]
    # cameras that still go by number (Windows, macOS): nothing to rename, and no mark, so a later start still can
    cfg = {"calibration": {"usb:0": "A"}}
    assert camlist.migrate(cfg, {0: "usb:0"}) is False and cfg == {"calibration": {"usb:0": "A"}}


def lineup_flag_in_the_app():
    import glob
    import tempfile
    from pathlib import Path
    from server import app

    class Cam:
        def __init__(self, cam_id, device, width, height, fps, controls=None, levels=None):
            self.id, self.device, self.ok, self.frame, self.refused = cam_id, device, True, None, []
            self.levels = levels or {}
        def set_controls(self, controls): pass
        def stop(self): pass
        def join(self, timeout=None): pass

    real = (app.CONFIG_PATH, app.cameras.Camera, app.cameras.discover, app.config, app.cams, app.sources)
    with tempfile.TemporaryDirectory() as tmp:
        # Exercise Linux port migration on every runner. The filesystem layout
        # (including colons and symlinks) is covered by names_by_identity.
        identify, usb_info = camlist.identify, camlist._usb_info
        camlist.identify = lambda found: identify(found, platform="linux")
        camlist._usb_info = lambda i, root: {"id": "0bda:5844", "serial": "S", "port": {0: "1-8", 2: "1-12"}[i]}
        try:
            app.CONFIG_PATH = Path(tmp) / "config.json"
            app.cameras.Camera, app.cameras.discover, app.sources = Cam, lambda: [0, 2], None
            quad = [[1, 1], [2, 1], [2, 2], [1, 2]]
            app.config = {**app.DEFAULTS, "calibration": {"usb:0": quad, "usb:2": quad}, "needs_lineup": [],
                          "legacy": {}, "order": [], "off": [], "added": [], "camera_controls": {}, "camera_levels": {}}
            app.CONFIG_PATH.write_text('{"calibration": "as it was"}')
            app.start_cameras()
            assert sorted(app.config["calibration"]) == ["usb:port-1-12", "usb:port-1-8"]
            assert len(glob.glob(str(Path(tmp) / "config.json.bak-*"))) == 1  # the old file first
            assert "as it was" in Path(glob.glob(str(Path(tmp) / "config.json.bak-*"))[0]).read_text()
            flags = {c["name"]: c["needs_lineup"] for c in app.status()["cameras"]}
            assert flags == {"usb:port-1-8": True, "usb:port-1-12": True}, flags
            app.start_cameras()  # again: no second copy, nothing flagged anew
            assert len(glob.glob(str(Path(tmp) / "config.json.bak-*"))) == 1
            # lining one up clears its flag, and only its
            app.calibrate(0, app.Calibration(points=quad))
            flags = {c["name"]: c["needs_lineup"] for c in app.status()["cameras"]}
            assert flags == {"usb:port-1-8": False, "usb:port-1-12": True}, flags
            assert "usb:port-1-12" in app.config["needs_lineup"] and "usb:port-1-8" not in app.config["needs_lineup"]
        finally:
            camlist.identify, camlist._usb_info = identify, usb_info
            app.CONFIG_PATH, app.cameras.Camera, app.cameras.discover, app.config, app.cams, app.sources = real
            camlist.identify([])


def main():
    assert camlist.name(2) == "usb:2"
    assert camlist.name("http://192.168.1.50:8080/video") == "http://192.168.1.50:8080/video"
    assert camlist.device("usb:2") == 2
    assert camlist.device("rtsp://cam/1") == "rtsp://cam/1"
    assert camlist.kind("usb:0") == "usb" and camlist.kind("http://x/video") == "added"
    assert camlist.label("usb:0") == "USB camera 1"
    assert camlist.label("http://192.168.1.50:8080/video") == "Phone 192.168.1.50"

    # addresses as people type them
    assert camlist.clean_address("  http://192.168.1.50:8080/video ") == "http://192.168.1.50:8080/video"
    assert camlist.clean_address("192.168.1.50:8080/video") == "http://192.168.1.50:8080/video"
    assert camlist.clean_address("RTSP://cam/1") == "rtsp://cam/1"
    for bad in ["", "   ", "ftp://x/video", "http://", "usb:0", "3"]:
        try:
            camlist.clean_address(bad)
            raise AssertionError(f"accepted {bad!r}")
        except ValueError as e:
            assert str(e)  # a sentence the app can show

    # USB found first, then added, leaving out any switched off
    assert camlist.running([0, 2], ["http://p/video"], []) == [0, 2, "http://p/video"]
    assert camlist.running([0, 2], ["http://p/video"], ["usb:0"]) == [2, "http://p/video"]
    assert camlist.running([], ["http://p/video"], ["http://p/video"]) == []
    assert camlist.running([], [], []) == []

    # calibration saved by position (old files) moves to the camera in that position
    cal = {"0": "A", "1": "B", "2": "C"}
    assert camlist.adopt(cal, ["usb:0", "usb:2"]) is True
    assert cal == {"usb:0": "A", "usb:2": "B", "2": "C"}  # no third camera yet: kept
    assert camlist.adopt(cal, ["usb:0", "usb:2"]) is False  # nothing left to move
    assert camlist.adopt(cal, ["usb:0", "usb:2", "http://p/video"]) is True
    assert cal == {"usb:0": "A", "usb:2": "B", "http://p/video": "C"}
    # never overwrite a calibration the camera already has
    cal = {"0": "old", "usb:0": "new"}
    assert camlist.adopt(cal, ["usb:0"]) is False and cal == {"0": "old", "usb:0": "new"}
    import sys
    if sys.platform != "win32":  # the fake /sys needs ':' in folder names and symlinks; Linux-only code
        names_by_identity()
    old_names_migrate()
    lineup_flag_in_the_app()
    discover_off_the_pi()
    windows_uses_directshow()
    print("OK")


if __name__ == "__main__":
    main()
