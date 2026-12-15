# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Looking for the cameras again without a restart (POST /api/cameras/refresh).
Run: python -m tests.test_refresh"""
import numpy as np
from fastapi import HTTPException

from server import app, board


PTS = [[0, 0], [100, 0], [100, 100], [0, 100]]


class FakeCamera:
    made, dead = [], set()  # dead: devices that never deliver a picture
    refused = []

    def __init__(self, cam_id, device, width, height, fps, **settings):
        self.id, self.device, self.frame = cam_id, device, None
        self.ok = device not in FakeCamera.dead
        self.stopped = self.joined = False
        FakeCamera.made.append(self)

    def stop(self):
        self.stopped = True

    def sleep(self):
        self.ok = False

    def wake(self):
        self.ok = self.device not in FakeCamera.dead

    def join(self, timeout=None):
        assert self.stopped  # told to stop before being waited for
        self.joined = True


def refused(code, fn, *a):
    try:
        fn(*a)
    except HTTPException as e:
        assert e.status_code == code, e.status_code
        return e.detail
    raise AssertionError("not refused")


def main():
    plugged = [0]

    def discover():
        # a device still held by an old camera could not be found again
        assert all(c.joined for c in app.cams.values())
        return list(plugged)

    app.cameras.Camera, app.cameras.discover = FakeCamera, discover
    app.camlist.SYSFS = "/nonexistent"  # named by number, whatever cameras this computer has
    app.config.update(devices=None, added=[], off=[], calibration={"0": PTS})
    app.save_config = lambda: None

    # started with --no-cameras: refreshing must not switch them on
    app.cameras_on = False
    try:
        app.refresh_cameras()
        raise AssertionError("refreshed with cameras switched off")
    except HTTPException as e:
        assert e.status_code == 409
    assert not app.cams
    refused(409, app.add_camera, app.Address(address="http://phone/video"))
    assert app.config["added"] == []

    # never paired with the online site: nothing here may contact it
    def no_network(*a, **k):
        raise AssertionError("an unpaired server tried to reach the online site")
    app.link.Link = app.link.pair = no_network
    assert app.link_status() == {"host": "https://app.dartssam.co.uk", "paired": False, "connected": False, "code": None, "url": None,
                                 "holder": None, "holder_name": None, "chosen": False, "needs_confirm": False, "everyone": False, "last_sync": None}
    app.config["host"] = "https://my-own.example"  # someone running their own site
    assert app.link_status()["host"] == "https://my-own.example"
    app.config["host"], app.link.DEFAULT_HOST = None, None  # and with no site at all, pairing says so
    assert app.link_status()["host"] is None
    assert "No address is set" in refused(409, app.start_pairing)
    app.link.DEFAULT_HOST = "https://app.dartssam.co.uk"
    assert app.unlink() == {"ok": True} and app.config["link"] is None
    # ...and its problem reports stay on this machine: nothing marks them to be sent
    import tempfile
    from pathlib import Path
    with tempfile.TemporaryDirectory() as tmp:
        real, app.report.DIR = app.report.DIR, Path(tmp)
        (Path(tmp) / "r1").mkdir()
        app.send_report("r1")
        app.send_report("r1", noted=True)
        assert [p.name for p in (Path(tmp) / "r1").iterdir()] == []
        # paired: a new report waits for its note, and the note sends it
        app.config["link"] = {"token": "t"}
        app.send_report("r1")
        assert (Path(tmp) / "r1" / "upload").read_text() == "wait"
        app.send_report("r1", noted=True)
        assert (Path(tmp) / "r1" / "upload").read_text() == "now"
        app.config["link"] = None
        app.report.DIR = real
    assert app.uploader is None

    # startup finds one camera
    app.cameras_on = True
    app.start_cameras()
    first = app.cams[0]
    assert [c.device for c in app.cams.values()] == [0]
    assert app.scoring_cameras() == 1

    # calibration saved by position in an old config.json now belongs to that camera
    assert app.config["calibration"] == {"usb:0": PTS}
    s = app.status()
    assert s["cameras"][0] == {"id": 0, "ok": True, "points": PTS,
                               "needs_lineup": False, "health": None, "held": False,
                               "diagnostics": {"swap": None, "fps": None, "accuracy": None},
                               "name": "usb:0", "label": "USB camera 1", "kind": "usb"}
    assert s["off"] == [] and s["fixed"] is False
    assert app.key(0) == "usb:0" and app.calibration_by_id() == {"0": PTS}

    # a second is plugged in: a refresh lets go of the old ones and finds both
    plugged.append(2)
    r = app.refresh_cameras()
    assert first.stopped and first.joined
    assert app.cams[0] is not first
    assert [c.device for c in app.cams.values()] == [0, 2]
    assert [c["id"] for c in r["cameras"]] == [0, 1]
    assert r["scoring"] == 1  # the new one is not calibrated yet

    # all unplugged: none left, and none counted as scoring
    plugged.clear()
    r = app.refresh_cameras()
    assert r["cameras"] == [] and r["scoring"] == 0 and not app.cams

    # a saved phone runs after the USB cameras, and each keeps its own calibration
    plugged[:] = [0, 2]
    app.config["added"] = ["http://phone/video"]
    app.config["calibration"]["http://phone/video"] = PTS
    r = app.refresh_cameras()
    assert [c["name"] for c in r["cameras"]] == ["usb:0", "usb:2", "http://phone/video"]
    assert [bool(c["points"]) for c in r["cameras"]] == [True, False, True]
    assert sorted(app.tracker.H) == [0, 2] and r["scoring"] == 2

    # one USB camera unplugged: the phone moves up an id and its calibration goes with it
    plugged[:] = [2]
    r = app.refresh_cameras()
    assert [c["name"] for c in r["cameras"]] == ["usb:2", "http://phone/video"]
    assert sorted(app.tracker.H) == [1]

    # switched off: not run, listed as off
    app.config["off"] = ["usb:2"]
    r = app.refresh_cameras()
    assert [c["name"] for c in r["cameras"]] == ["http://phone/video"]
    assert r["off"] == [{"name": "usb:2", "label": "USB camera 1", "kind": "usb"}]

    # calibration for a camera that isn't there is kept, and counts for nothing
    app.config.update(added=[], off=[])
    app.config["calibration"]["usb:9"] = PTS
    plugged.clear()
    r = app.refresh_cameras()
    assert r["cameras"] == [] and r["scoring"] == 0 and "usb:9" in app.config["calibration"]

    # --- changing the cameras from the app ---
    plugged[:] = [0]
    app.config.update(added=[], off=[], calibration={"usb:0": PTS})
    app.refresh_cameras()

    # add a phone, typed without http://
    r = app.add_camera(app.Address(address=" phone:8080/video "))
    assert app.config["added"] == ["http://phone:8080/video"]
    assert [c["name"] for c in r["cameras"]] == ["usb:0", "http://phone:8080/video"]
    assert r["cameras"][1]["kind"] == "added" and r["scoring"] == 1
    assert refused(409, app.add_camera, app.Address(address="http://phone:8080/video"))
    assert refused(400, app.add_camera, app.Address(address="ftp://x/y"))
    assert app.config["added"] == ["http://phone:8080/video"]

    # an address nothing answers at: listed, not ok, and nothing else disturbed
    FakeCamera.dead.add("http://nowhere/video")
    r = app.add_camera(app.Address(address="http://nowhere/video"))
    assert [(c["name"], c["ok"]) for c in r["cameras"]] == [
        ("usb:0", True), ("http://phone:8080/video", True), ("http://nowhere/video", False)]
    assert r["cameras"][0]["points"] == PTS and r["scoring"] == 1

    # calibrate the phone, then remove the dead one: calibration stays put
    app.calibrate(1, app.Calibration(points=PTS))
    r = app.remove_camera(app.CameraName(name="http://nowhere/video"))
    assert app.config["added"] == ["http://phone:8080/video"]
    assert [bool(c["points"]) for c in r["cameras"]] == [True, True]
    refused(404, app.remove_camera, app.CameraName(name="usb:0"))  # USB can't be removed
    refused(404, app.remove_camera, app.CameraName(name="http://nowhere/video"))

    # switch the USB camera off: the phone becomes id 0 and is still calibrated
    r = app.enable_camera(app.CameraOn(name="usb:0", on=False))
    assert app.config["off"] == ["usb:0"]
    assert [c["name"] for c in r["cameras"]] == ["http://phone:8080/video"] and r["scoring"] == 1
    assert [o["name"] for o in r["off"]] == ["usb:0"]
    app.enable_camera(app.CameraOn(name="usb:0", on=False))  # twice is harmless
    assert app.config["off"] == ["usb:0"]
    refused(404, app.enable_camera, app.CameraOn(name="usb:7", on=False))

    # unplugged while off: gone from the list, still off when it comes back
    plugged.clear()
    r = app.refresh_cameras()
    assert r["off"] == [] and app.config["off"] == ["usb:0"]
    plugged[:] = [0]
    r = app.refresh_cameras()
    assert [o["name"] for o in r["off"]] == ["usb:0"]
    r = app.enable_camera(app.CameraOn(name="usb:0", on=True))
    assert app.config["off"] == [] and r["cameras"][0]["points"] == PTS  # its calibration was kept

    # removing an added camera forgets its calibration and its off switch
    app.enable_camera(app.CameraOn(name="http://phone:8080/video", on=False))
    app.remove_camera(app.CameraName(name="http://phone:8080/video"))
    assert app.config["added"] == [] and app.config["off"] == []
    assert "http://phone:8080/video" not in app.config["calibration"]

    # --- which camera goes where ---
    plugged[:] = [0, 1, 2]
    app.config.update(off=[], order=[], calibration={"usb:0": PTS})
    names = lambda r: [c["name"] for c in r["cameras"]]
    r = app.refresh_cameras()
    assert names(r) == ["usb:0", "usb:1", "usb:2"]
    # one shown elsewhere swaps with it, and the order is kept for next time
    r = app.place_camera(app.Place(place=0, name="usb:2"))
    assert names(r) == ["usb:2", "usb:1", "usb:0"] and r["cameras"][2]["points"] == PTS
    assert names(app.refresh_cameras()) == ["usb:2", "usb:1", "usb:0"]
    # none: that one is switched off
    r = app.place_camera(app.Place(place=1))
    assert names(r) == ["usb:2", "usb:0"] and app.config["off"] == ["usb:1"]
    # a switched-off one takes the place, and the one there is switched off
    r = app.place_camera(app.Place(place=0, name="usb:1"))
    assert names(r) == ["usb:1", "usb:0"] and app.config["off"] == ["usb:2"]
    refused(404, app.place_camera, app.Place(place=5, name="usb:0"))
    refused(404, app.place_camera, app.Place(place=0, name="usb:7"))
    app.config.update(off=[], order=[])

    # --- picture size, frames a second, standby ---
    r = app.refresh_cameras()
    expected_det = "nn" if app.detect_nn.available() else "classic"
    assert r["settings"] == {"width": 1280, "height": 720, "fps": 15, "standby": 15, "detector": expected_det, "auto_calibrate_on_start": True, "auto_calibrate_low_accuracy": True, "cast_app_id": None}
    assert [1920, 1080] in [list(x) for x in r["choices"]["sizes"]]
    tapped = [[100, 200], [300, 200], [300, 400], [100, 400]]
    found_board = {"points": tapped, "lens": -0.1, "size": [1280, 720]}
    app.config["calibration"] = {"usb:0": tapped, "usb:1": found_board, "http://phone/video": tapped}
    before = list(app.cams.values())
    r = app.camera_settings(app.CameraSettings(width=1920, height=1080, fps=30, standby=5))
    assert all(c.stopped for c in before)  # restarted at the new size
    assert (app.config["width"], app.config["height"], app.config["fps"], app.config["standby"]) == (1920, 1080, 30, 5)
    cal = app.config["calibration"]
    assert cal["usb:0"] == [[150, 300], [450, 300], [450, 600], [150, 600]]  # tapped: scaled from the old size
    assert cal["usb:1"] == {"points": [[150, 300], [450, 300], [450, 600], [150, 600]], "lens": -0.1, "size": [1920, 1080]}
    assert cal["http://phone/video"] == tapped  # a phone decides its own size
    # standby alone doesn't restart them
    before = list(app.cams.values())
    app.camera_settings(app.CameraSettings(width=1920, height=1080, fps=30, standby=0))
    assert not any(c.stopped for c in before) and app.config["standby"] == 0
    refused(400, app.camera_settings, app.CameraSettings(width=1000, height=500, fps=30, standby=0))
    refused(400, app.camera_settings, app.CameraSettings(width=1920, height=1080, fps=60, standby=0))
    app.camera_settings(app.CameraSettings(width=1280, height=720, fps=15, standby=15))

    # A board found at another size (before 1.7.2 a camera's pictures came at whatever
    # size it gave) is scaled to the size asked for when the cameras start: used as it
    # was, its 20 is somewhere else and every dart lands on the wrong number.
    cal_at = lambda s: [[320 * s + 0.8 * s * x, 180 * s - 0.8 * s * y] for x, y in (p["xy"] for p in board.CALIBRATION_POINTS)]
    app.config["calibration"] = {"usb:0": {"points": cal_at(1), "lens": 0.0, "size": [640, 360]},
                                 "http://gone/video": {"points": cal_at(1), "lens": 0.0, "size": [640, 360]}}
    app.refresh_cameras()
    usb0 = next(c for c in app.cams.values() if app.key(c.id) == "usb:0")
    assert app.config["calibration"]["usb:0"] == {"points": cal_at(2), "lens": 0.0, "size": [1280, 720]}
    assert app.config["calibration"]["http://gone/video"]["size"] == [640, 360]  # not running: left alone
    # Finding the board again without a tap goes by the old 20, on this picture at this
    # picture's size: (0, 130) mm is (320, 76) px at 640 x 360, so (640, 152) here.
    seen, real_detect = {}, app.autocalib.detect

    def detect(img, twenty, number=20):
        seen["twenty"] = twenty
        raise app.autocalib.Failed("enough")
    app.autocalib.detect = detect
    try:
        usb0.frame = np.zeros((720, 1280, 3), np.uint8)
        app.config["calibration"]["usb:0"] = {"points": cal_at(1), "lens": 0.0, "size": [640, 360]}
        refused(422, app.autocalibrate, usb0.id, app.AutoCalibration())
        assert np.allclose(seen["twenty"], [640, 152]), seen
    finally:
        app.autocalib.detect, usb0.frame = real_detect, None

    # resting: wanted wakes them
    app.resting = True
    for c in app.cams.values():
        c.sleep()
    assert app.status()["resting"] is True
    assert app.wake() == {"ok": True, "resting": False}
    assert all(c.ok for c in app.cams.values())
    app.config["calibration"] = {}

    # a change while another is under way is refused and changes nothing
    app.refreshing.acquire()
    try:
        assert refused(409, app.add_camera, app.Address(address="http://late/video")) == "Already looking for cameras."
        assert app.config["added"] == []
    finally:
        app.refreshing.release()

    # cameras named on the command line win over auto-detect, as at startup
    app.sources = ["http://phone/video"]
    app.refresh_cameras()
    assert [c.device for c in app.cams.values()] == ["http://phone/video"]
    assert app.fixed() and app.status()["fixed"] is True
    refused(409, app.add_camera, app.Address(address="http://other/video"))
    refused(409, app.enable_camera, app.CameraOn(name="http://phone/video", on=False))
    assert app.config["added"] == [] and app.config["off"] == []
    # the app still calibrates by id; the file keeps it under the camera's name
    app.calibrate(0, app.Calibration(points=PTS))
    assert app.config["calibration"]["http://phone/video"] == PTS
    try:
        app.key(5)
        raise AssertionError("named a camera that isn't there")
    except HTTPException as e:
        assert e.status_code == 404
    print("OK")


if __name__ == "__main__":
    main()
