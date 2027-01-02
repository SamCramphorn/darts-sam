# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Camera names, labels and which cameras run. Run: python -m tests.test_camlist"""
import os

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


def win_path(where, pid="5844"):
    return rf"\\?\usb#vid_0bda&pid_{pid}&mi_00#{where}#{{65e8773d-8f56-11d0-a3b9-00a0c9223196}}\global"


def library(paths, broken=False):
    """A fake cv2-enumerate-cameras listing `paths` as cameras 0, 1, 2…
    (or [(name, path), …]; `broken`: it raises; `paths` None: not installed)."""
    import sys
    from types import SimpleNamespace
    from unittest.mock import patch
    import cv2  # noqa: F401  (first imported inside the patch, it is unloaded again after, and numpy can't load twice)

    def enumerate_cameras(api):
        if broken:
            raise OSError("no list")
        return [SimpleNamespace(index=i, name=p[0] if isinstance(p, tuple) else "USB Camera",
                                path=p[1] if isinstance(p, tuple) else p) for i, p in enumerate(paths)]
    module = None if paths is None else SimpleNamespace(enumerate_cameras=enumerate_cameras)
    return patch.dict(sys.modules, cv2_enumerate_cameras=module)


def mac_system(ids, muxed=()):
    """A fake AVFoundation: what OpenCV numbers from, in no particular order."""
    import sys
    from types import SimpleNamespace
    from unittest.mock import patch
    lists = {"vide": ids, "muxx": muxed}
    device = SimpleNamespace(devicesWithMediaType_=lambda media: [
        SimpleNamespace(uniqueID=lambda u=u: u) for u in lists[media]])
    return patch.dict(sys.modules, AVFoundation=SimpleNamespace(
        AVMediaTypeVideo="vide", AVMediaTypeMuxed="muxx", AVCaptureDevice=device))


def names_on_windows():
    a, b = win_path("7&1a2b&0&0000"), win_path("7&3c4d&0&0000")  # two of one model, no serial: by port
    A, B = "usb:win-usb-vid_0bda-pid_5844-mi_00-7-1a2b-0-0000", "usb:win-usb-vid_0bda-pid_5844-mi_00-7-3c4d-0-0000"
    with library([a]):
        assert camlist.identify([0], "win32") == {0: A}
        assert camlist.device(A) == 0 and camlist.label(A) == "USB camera 1" and camlist.kind(A) == "usb"
    with library([a, win_path("SERIAL123", "0825")]):
        assert camlist.identify([0, 1], "win32") == {0: A, 1: "usb:win-usb-vid_0bda-pid_0825-mi_00-serial123"}
    with library([a, b]):
        assert camlist.identify([0, 1], "win32") == {0: A, 1: B}
    with library([b, a]):  # the other way round after a restart: each name goes with its camera
        assert camlist.identify([0, 1], "win32") == {0: B, 1: A}
        assert camlist.device(A) == 1
    with library([a, win_path("7&9999&0&0000")]):  # moved to another port: a new name, not another's
        assert camlist.identify([0, 1], "win32")[1] not in (A, B)
    by_number = {0: "usb:0", 1: "usb:1"}
    with library(None):
        assert camlist.identify([0, 1], "win32") == by_number
    with library([a, b], broken=True):
        assert camlist.identify([0, 1], "win32") == by_number
    with library([a]):  # OpenCV opened a camera the list hasn't got
        assert camlist.identify([0, 1], "win32") == by_number
    with library([a, ""]):
        assert camlist.identify([0, 1], "win32") == by_number
    with library([a, a, b]):  # two the system can't tell apart stay numbers
        assert camlist.identify([0, 1, 2], "win32") == {0: "usb:0", 1: "usb:1", 2: B}
    with library([a, b]):
        camlist.before_search("win32")
    with library([b, a]):  # plugged about while the cameras were being tried
        assert camlist.identify([0, 1], "win32") == by_number
        assert camlist.identify([0, 1], "win32") == {0: B, 1: A}  # the next search is fine
    camlist.identify([])


def names_on_a_mac():
    a, b = "0x1100000bda5844", "0x1200000bda5844"
    want = {0: f"usb:mac-{a}", 1: f"usb:mac-{b}"}
    with library([a, b]), mac_system([b, a]):
        assert camlist.identify([0, 1], "darwin") == want
    by_number = {0: "usb:0", 1: "usb:1"}
    with library([b, a]), mac_system([a, b]):  # not OpenCV's order
        assert camlist.identify([0, 1], "darwin") == by_number
    with library([a, b]), mac_system([a, b], muxed=["0x0100"]):  # OpenCV counts one the library doesn't
        assert camlist.identify([0, 1], "darwin") == by_number
    with library([a, b]), mac_system([a]):
        assert camlist.identify([0, 1], "darwin") == by_number
    with library(None), mac_system([a, b]):
        assert camlist.identify([0, 1], "darwin") == by_number
    camlist.identify([])


class Plugged:
    """A camera as it is plugged in: `port` makes its Windows path or Mac id, `tag` its line-up and what it sees."""
    def __init__(self, tag, port, uid=None):
        self.tag, self.path, self.uid = tag, win_path(f"7&{port:04x}&0&0000"), uid or f"0x{port:04x}00000bda5844"


def line_up(tag):
    n = 7 * ord(tag) % 60
    return [[500 + n, 100], [800 + n, 110], [790, 500 + n], [510, 490 + n]]


def view_of(tag):
    """What the camera `tag` sees: a picture like no other's."""
    import cv2
    import numpy as np
    noise = np.random.default_rng(ord(tag)).integers(0, 255, (45, 80, 3), np.uint8)
    return cv2.resize(noise, (1280, 720), interpolation=cv2.INTER_CUBIC)


class Computer:
    """A Windows PC or a Mac with fake cameras: the app's real start, search and names."""
    def __init__(self, platform):
        self.platform, self.plugged, self.broken, self.extra = platform, [], False, []

    def cameras(self):
        return sorted(self.plugged, key=lambda c: c.uid) if self.platform == "darwin" else self.plugged

    def __enter__(self):
        import contextlib
        import copy
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        from server import app
        pc, self.app = self, app

        class Cap:
            def __init__(self, index, *a):
                self.index = index
            def isOpened(self): return self.index < len(pc.plugged)
            def read(self): return self.isOpened(), None
            def set(self, *a): return True
            def release(self): pass

        class Cam:
            def __init__(self, cam_id, device, width, height, fps, controls=None, levels=None):
                self.id, self.device, self.ok, self.refused, self.levels = cam_id, device, True, [], levels or {}
                self.controls, self.tag = controls, pc.cameras()[device].tag
                self.frame = view_of(self.tag)
            def stop(self): pass
            def join(self, timeout=None): pass

        self.stack = contextlib.ExitStack()
        folder = self.stack.enter_context(tempfile.TemporaryDirectory())
        self.real_cams, self.real_found = app.cams, app.found
        for what, name, value in ((app, "CONFIG_PATH", Path(folder) / "config.json"), (app, "config", copy.deepcopy(app.DEFAULTS)),
                                  (app, "sources", None), (app, "cameras_on", True), (app.cameras, "Camera", Cam),
                                  (app.cameras.cv2, "VideoCapture", Cap), (app.cameras.sys, "platform", self.platform)):
            self.stack.enter_context(patch.object(what, name, value))
        app.cams = {}
        return self

    def __exit__(self, *error):
        self.stack.close()
        self.app.cams, self.app.found = self.real_cams, self.real_found
        camlist.identify([])

    def saved(self, tags, **more):
        """config.json as an older version left it: cameras `tags` lined up as 0, 1, 2…"""
        import copy
        self.app.config.clear()
        self.app.config.update(copy.deepcopy(self.app.DEFAULTS), calibration={f"usb:{i}": line_up(t) for i, t in enumerate(tags)},
                               anchors={f"usb:{i}": self.app.camhealth.pack(view_of(t)) for i, t in enumerate(tags)}, **more)
        self.app.save_config()

    def lists(self):
        import contextlib
        stack = contextlib.ExitStack()
        paths = [c.uid if self.platform == "darwin" else c.path for c in self.cameras()]
        stack.enter_context(library(paths, broken=self.broken))
        stack.enter_context(mac_system([c.uid for c in self.plugged], muxed=self.extra))
        return stack

    def start(self, *plugged):
        """A start with these cameras: {camera: whose line-up it has}."""
        self.plugged = list(plugged)
        self.app.config.clear()
        self.app.load_config()
        with self.lists():
            self.app.start_cameras()
        return self.now()

    def now(self):
        saved = self.app.calibration_by_id()
        return {c.tag: next((t for t in "ABCDW" if line_up(t) == saved.get(str(c.id))), None) for c in self.app.cams.values()}

    def id_of(self, tag):
        return next(c.id for c in self.app.cams.values() if c.tag == tag)

    def by_hand(self, *tags):
        for t in tags:
            self.app.calibrate(self.id_of(t), self.app.Calibration(points=line_up(t)))

    def by_itself(self):
        """The line-up at the start of the server: the board is found on every camera."""
        from types import SimpleNamespace
        from unittest.mock import patch
        def detect(img, twenty, number=20):
            tag = next(t for t in self.finds if (view_of(t) == img).all())
            return SimpleNamespace(saved=lambda: line_up(tag), joins=0, rms_px=0.0, lens=0.0)
        with patch.object(self.app.autocalib, "detect", detect):
            self.app.start_calibration()

    finds = "ABCD"

    def asked(self):
        return {c["id"]: c["needs_lineup"] for c in self.app.status()["cameras"]}


A, B, C, D = (Plugged(t, i + 1) for i, t in enumerate("ABCD"))
W = Plugged("W", 9, uid="3F45E80A-0176-46F7-B185-BB9E2C0E82E3")  # the laptop's own webcam: last on a Mac


def nothing_moves_by_number():
    """Another camera at a saved number never gets to keep what is saved there."""
    for platform in ("win32", "darwin"):
        with Computer(platform) as pc:
            # the board camera unplugged at the first start, the webcam in its place
            focus = {"usb:0": {"focus": 40}}
            pc.saved("A", camera_controls=focus)
            before = dict(pc.app.config)
            pc.start(W)
            pc.by_itself()
            assert pc.asked() == {0: True}  # what is saved here is not seen here
            for _ in range(2):
                assert pc.start(A, W) == {"A": "A", "W": None}, platform
            for k in ("calibration", "anchors", "camera_controls"):
                assert pc.app.config[k] == before[k], k
            # three and the webcam, one of the three out
            pc.saved("ABC", camera_controls=focus)
            pc.start(B, C, W)
            pc.by_itself()
            assert pc.start(A, B, C, W) == {"A": "A", "B": "B", "C": "C", "W": None}
            # another camera in place of one
            pc.start(A, C, D)
            pc.by_itself()
            pc.start(A, B, C)
            assert pc.now() == {"A": "A", "B": "B", "C": "C"}
            # the camera in another's place is lined up by hand: its own from now on, and the other's is still there
            pc.saved("ABC", camera_controls=focus)
            pc.start(B, C)
            pc.by_hand("B")
            assert pc.start(A, B, C) == {"A": "A", "B": "B", "C": "C"}
            assert pc.app.config["camera_controls"]["usb:0"] == {"focus": 40}
            assert pc.app.cams[pc.id_of("A")].controls["focus"] == 40


def own_name_once_seen():
    """Lined up again, or found again by itself where its saved picture is: then it can be plugged in anywhere."""
    for platform in ("win32", "darwin"):
        for how in ("by hand", "by itself"):
            with Computer(platform) as pc:
                pc.saved("ABC", camera_controls={"usb:1": {"focus": 7}}, order=["usb:2", "usb:1", "usb:0"])
                assert pc.start(A, B) == {"A": "A", "B": "B"}  # C never comes back, and holds up nobody
                pc.by_hand("A", "B") if how == "by hand" else pc.by_itself()
                c = pc.app.config
                assert not {"usb:0", "usb:1"} & (set(c["calibration"]) | set(c["anchors"]) | set(c["camera_controls"]))
                assert c["calibration"]["usb:2"] == line_up("C") and c["legacy"]["calibration"]["usb:1"] == line_up("B")
                assert c["order"] == ["usb:2", camlist.name(1), camlist.name(0)]
                assert pc.asked() == {0: False, 1: False}
                if platform == "win32":  # (a Mac's order is by id)
                    assert pc.start(B, A) == {"A": "A", "B": "B"} and pc.app.cams[pc.id_of("B")].controls["focus"] == 7
                # On a Mac the webcam is now 2, C's number: C's line-up shows on it as before, but is not kept for it.
                assert pc.start(W, A, B) == {"A": "A", "B": "B", "W": "C" if platform == "darwin" else None}
                pc.by_itself()
                assert pc.asked()[pc.id_of("W")] == (platform == "darwin")
                assert pc.start(A, B, C) == {"A": "A", "B": "B", "C": "C"}
    # no picture saved with the line-up (an older version's): asked for, not guessed
    with Computer("win32") as pc:
        pc.saved("A")
        pc.app.config["anchors"].clear()
        pc.app.save_config()
        pc.start(A)
        pc.by_itself()
        assert pc.asked() == {0: True} and list(pc.app.config["calibration"]) == ["usb:0"]
        pc.app.tracker.calm = pc.app.tracker.clean = True
        pc.app.check_health(list(pc.app.cams.values()), now=1e9)
        assert not pc.app.config["anchors"]  # nor is this picture taken as the one it was lined up with
        pc.by_hand("A")
        assert pc.asked() == {0: False} and camlist.name(0).startswith("usb:win-")
    # one switched off by the player stays off wherever it is, and nobody else is
    with Computer("win32") as pc:
        pc.saved("A")
        pc.start(W)
        with pc.lists():
            pc.app.enable_camera(pc.app.CameraOn(name="usb:0", on=False))
        assert pc.start(A, W) == {"A": "A"} and pc.start(W, A) == {"A": None}
        pc.start(W, A)
        off = pc.app.status()["off"]
        assert [o["label"] for o in off] == ["USB camera 1"]
        with pc.lists():
            pc.app.enable_camera(pc.app.CameraOn(name=off[0]["name"], on=True))
        assert set(pc.now()) == {"A", "W"}


def start_without_the_list():
    """Ids are saved, and at one start the system's list can't be used."""
    for platform, fail in (("win32", "broken"), ("darwin", "broken"), ("darwin", "extra")):
        with Computer(platform) as pc:
            def list_fails(yes):
                pc.broken, pc.extra = yes and fail == "broken", ["FFFF-DESKVIEW"] if yes and fail == "extra" else []
            pc.saved("AB", camera_controls={"usb:1": {"focus": 7}})
            pc.start(A, B, W)
            pc.by_hand("A", "B")
            with pc.lists():
                pc.app.enable_camera(pc.app.CameraOn(name=camlist.name(2), on=False))
                pc.app.place_camera(pc.app.Place(place=0, name=camlist.name(1)))
            good = pc.start(A, B, W)
            assert list(good.items()) == [("B", "B"), ("A", "A")]
            ids = {k: v for k, v in pc.app.config["calibration"].items()}
            order, off = list(pc.app.config["order"]), list(pc.app.config["off"])
            # the same cameras: line-ups, settings, order and the one switched off are as they were
            list_fails(True)
            for _ in range(2):
                assert list(pc.start(A, B, W).items()) == list(good.items()), (platform, fail)
                assert pc.app.cams[pc.id_of("B")].controls["focus"] == 7
            # a line-up made now lasts while the list is away, and touches no camera's own
            pc.app.calibrate(pc.id_of("A"), pc.app.Calibration(points=line_up("D")))
            assert pc.start(A, B, W) == {"B": "B", "A": "D"}
            assert {k: v for k, v in pc.app.config["calibration"].items() if k in ids} == ids
            # one unplugged as well: which is which can't be told, so nothing is guessed and no webcam comes on
            assert pc.start(B, W) == {} and len(pc.app.status()["off"]) == 2
            with pc.lists():
                pc.app.enable_camera(pc.app.CameraOn(name=camlist.name(0), on=True))
            assert pc.start(B, W) == {"B": None}
            list_fails(False)
            assert pc.start(A, B, W) == good
            c = pc.app.config
            assert c["calibration"] == ids and c["order"] == order and c["off"] == off and "standing_in" not in c
            assert line_up("D") in c["legacy"]["calibration"].values()
            assert not any("temp" in k for f in camlist.MAPS for k in c[f])
    # no ids saved yet: by number, as before
    with Computer("win32") as pc:
        pc.saved("AB")
        pc.broken = True
        assert pc.start(A, B) == {"A": "A", "B": "B"} and camlist.name(0) == "usb:0"


def windows_without_the_list():
    """The library gone or failing: the numbers are tried as on a Mac, never no cameras."""
    from server import cameras

    class Cap:
        def __init__(self, index, *a):
            self.index = index

        def isOpened(self):
            return self.index in (0, 1)

        def read(self):
            return True, None

        def set(self, *a):
            return True

        def release(self):
            pass

    real = cameras.cv2.VideoCapture, cameras.sys.platform
    cameras.cv2.VideoCapture, cameras.sys.platform = Cap, "win32"
    try:
        for fake in (library(None), library([], broken=True), library([]), library([("USB", ""), ("USB", "")])):
            with fake:
                assert cameras.windows_indices() is None and cameras.discover() == [0, 1]
        with library([("OBS Virtual Camera", "")]):  # listed, and not a real camera
            assert cameras.discover() == []
    finally:
        cameras.cv2.VideoCapture, cameras.sys.platform = real
        camlist.identify([])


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


def ids_behind_the_flag():
    """Off, a camera goes by its number, except where the saved settings have the system's names already."""
    from unittest.mock import patch
    from server import features
    path, by_id = win_path("7&1a2b&0&0000"), "usb:win-usb-vid_0bda-pid_5844-mi_00-7-1a2b-0-0000"
    try:
        with library([path]):
            for config, on, want in (({}, False, "usb:0"), ({}, True, by_id), ({"calibration": {"usb:0": 1}}, False, "usb:0"),
                                     ({"calibration": {by_id: 1}}, False, by_id), ({"off": [by_id]}, False, by_id)):
                camlist.choose_names(config, on)
                assert camlist.identify([0], "win32") == {0: want}, (config, on)
        with patch.dict(os.environ, DARTSSAM_FEATURES="all"):
            assert features.home({}) == features.HOME
        with patch.dict(os.environ, DARTSSAM_FEATURES=""):
            released = features.RELEASED & features.HOME
            assert features.home({}) == released and features.home({"features": ["cameraIds", "online"]}) == {"cameraIds"} | released
            assert features.home({"features": "-pullOut"}) == released - {"pullOut"}
            assert features.home({"features": ["nonsense"]}) == released  # and the server still starts
    finally:
        camlist.os_ids_on = True
        camlist.identify([])


def main():
    os.environ["DARTSSAM_FEATURES"] = "cameraIds"
    camlist.os_ids_on = True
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
    for bad in ["", "   ", "ftp://x/video", "http://", "usb:0", "3", "abc def"]:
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
    names_on_windows()
    ids_behind_the_flag()
    names_on_a_mac()
    nothing_moves_by_number()
    own_name_once_seen()
    start_without_the_list()
    windows_without_the_list()
    lineup_flag_in_the_app()
    discover_off_the_pi()
    windows_uses_directshow()
    print("OK")


if __name__ == "__main__":
    main()
