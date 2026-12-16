# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Tests for P2 features: persistent camera controls + crop, live focus crop,
and the OBS live scoreboard state endpoints.
Run: python -m tests.test_p2_features"""
import json
import tempfile
from pathlib import Path

import cv2
import numpy as np
from fastapi import HTTPException

from server import app, board, cameras, calib


class DummyCam:
    def __init__(self, cam_id, device, width, height, fps, controls=None, levels=None):
        self.id = cam_id
        self.levels, self.refused = levels, []
        self.device = device
        self.ok = True
        self.frame = np.zeros((height, width, 3), dtype=np.uint8)
        cv2.circle(self.frame, (width // 2, height // 2), 180, (40, 120, 40), -1)
        self.controls_seen = [dict(controls or {})]

    def set_controls(self, controls):
        self.controls_seen.append(dict(controls))

    def wait_applied(self, timeout=1.5):
        return True

    def wake(self):
        pass

    def stop(self):
        pass

    def join(self, timeout=None):
        pass


def test_focus_orientation():
    for angle in (0, 90, 180, 237):
        transform = np.eye(3)
        transform[:2] = cv2.getRotationMatrix2D((0, 0), angle, 1)
        transform[:, 1] *= -1
        transform[:2, 2] = 300
        view = calib.view(np.linalg.inv(transform))
        img = np.zeros((600, 600, 3), np.uint8)
        for point, colour in [((0, 166), (255, 0, 0)), ((0, 190), (0, 255, 0)), ((32, 166), (0, 0, 255))]:
            x, y = view.to_picture([point])[0]
            cv2.circle(img, (round(x), round(y)), 4, colour, -1)
        crop = app._focus_crop(img, view, *app._target_mm(20, 2), 48)
        assert crop.shape == (270, 360, 3)
        assert crop[135, 180, 0] and crop[67, 180, 1] and crop[135, 270, 2]


def main():
    test_focus_orientation()
    # 1. Digital crop preserves target frame size and shifts/zooms region
    img = np.zeros((360, 640, 3), dtype=np.uint8)
    img[140:220, 280:360] = (0, 255, 0)
    full = cameras.apply_crop(img, {"zoom": 1.0, "pan_x": 0.5, "pan_y": 0.5})
    assert full.shape == (360, 640, 3)
    zoomed = cameras.apply_crop(img, {"zoom": 2.0, "pan_x": 0.5, "pan_y": 0.5})
    assert zoomed.shape == (360, 640, 3)
    assert int(zoomed[:, :, 1].sum()) > int(img[:, :, 1].sum()), "2x centered zoom expands central green patch"
    # A picture keeps the size it came in (a phone's stream is not the size in config.json)
    assert cameras.apply_crop(np.zeros((480, 800, 3), np.uint8), {"zoom": 1.5}).shape == (480, 800, 3)
    # A place in the picture follows the crop: the middle stays put under a centred
    # zoom, and the corner of a 2x window pushed top left is the picture's corner
    centre, corner = cameras.crop_window({"zoom": 2.0}), cameras.crop_window({"zoom": 2.0, "pan_x": 0, "pan_y": 0})
    assert cameras.recrop([320, 180], [640, 360], (0, 0, 1), centre) == [320, 180]
    assert cameras.recrop([160, 90], [640, 360], (0, 0, 1), centre) == [0, 0]
    assert cameras.recrop([320, 180], [640, 360], (0, 0, 1), corner) == [640, 360]
    assert cameras.recrop([640, 360], [640, 360], corner, (0, 0, 1)) == [320, 180]

    # 1b. Settings the camera refuses are named, and a cleared one is put back
    class Cap:
        def __init__(self, deaf=()):
            self.deaf, self.sets = deaf, []

        def set(self, prop, value):
            self.sets.append((prop, value))
            return prop not in self.deaf

        def get(self, prop):
            return 128.0

    cap = Cap(deaf=(cv2.CAP_PROP_FOCUS,))
    refused = cameras.apply_controls(cap, {"auto_focus": False, "focus": 40, "brightness": 90, "exposure": -6, "auto_exposure": True})
    assert refused == ["focus"], refused
    assert (cv2.CAP_PROP_EXPOSURE, -6.0) not in cap.sets, "no exposure by hand while it is automatic"
    cap = Cap()
    assert cameras.apply_controls(cap, {}, back={"auto_exposure": True, "brightness": 128.0, "gain": None}) == []
    assert cap.sets == [(cv2.CAP_PROP_AUTO_EXPOSURE, cameras._switch("auto_exposure", True)), (cv2.CAP_PROP_BRIGHTNESS, 128.0)], cap.sets

    # 2. Persistent camera controls save to config.json and apply on start_cameras()
    with tempfile.TemporaryDirectory() as tmp:
        old_cfg_path = app.CONFIG_PATH
        old_camera_cls = app.cameras.Camera
        old_discover = app.cameras.discover
        old_sysfs = app.camlist.SYSFS
        old_cams = dict(app.cams)
        old_config = json.loads(json.dumps(app.config))
        try:
            app.CONFIG_PATH = Path(tmp) / "config.json"
            app.config = dict(app.DEFAULTS)
            app.config["calibration"] = {}
            app.config["camera_controls"] = {}
            app.config["usb_enabled"] = True  # this fixture has already chosen USB scoring
            app.cameras.Camera = DummyCam
            app.cameras.discover = lambda: [0]
            app.camlist.SYSFS = "/nonexistent"  # named by number, whatever cameras this computer has
            app.cameras_on = True
            app.sources = None
            app.start_cameras()
            assert 0 in app.cams
            res = app.set_camera_controls(0, app.CameraControls(
                auto_exposure=False, exposure=-7, auto_focus=False, focus=45, zoom=1.5, pan_x=0.4, pan_y=0.6
            ))
            assert res["ok"] is True
            assert res["controls"]["exposure"] == -7
            assert res["controls"]["zoom"] == 1.5
            saved = json.loads(app.CONFIG_PATH.read_text())
            assert saved["camera_controls"]["usb:0"]["exposure"] == -7
            assert saved["camera_controls"]["usb:0"]["zoom"] == 1.5
            assert "camera_controls" in app.config

            # Reloading from config.json applies saved controls to newly started cameras
            app.config = dict(app.DEFAULTS)
            app.load_config()
            app.start_cameras()
            assert app.cams[0].controls_seen[-1]["exposure"] == -7
            assert app.cams[0].controls_seen[-1]["zoom"] == 1.5
            st = app.status()
            assert st["controls"]["usb:0"]["focus"] == 45

            # A cleared setting reaches the camera as cleared (it puts the camera back: see 1b)
            assert app.set_camera_controls(0, app.CameraControls(auto_focus=None))["controls"]["auto_focus"] is None
            assert app.cams[0].controls_seen[-1]["auto_focus"] is None

            # A tapped calibration moves with the crop; a found one is dropped, and
            # where its 20 now is comes back for the board to be found again from
            app.set_camera_controls(0, app.CameraControls(reset=True))
            size = [w, h] = [app.config["width"], app.config["height"]]
            assert [app.cams[0].frame.shape[1], app.cams[0].frame.shape[0]] == size
            app.config["calibration"]["usb:0"] = [[w / 4, h / 4], [w * 3 / 4, h / 4], [w * 3 / 4, h * 3 / 4], [w / 4, h * 3 / 4]]
            res = app.set_camera_controls(0, app.CameraControls(zoom=2.0))
            assert res["refind"] is None
            assert app.config["calibration"]["usb:0"] == [[0, 0], [w, 0], [w, h], [0, h]]
            found = {"points": [[w / 2 + p["xy"][0], h / 2 - p["xy"][1]] for p in board.CALIBRATION_POINTS], "lens": 0.0, "size": size}
            twenty = calib.view(found).to_picture([board.polar(0, 130)])[0]
            app.config["calibration"]["usb:0"] = found
            res = app.set_camera_controls(0, app.CameraControls(zoom=1.0))
            assert "usb:0" not in app.config["calibration"] and 0 not in app.tracker.H
            want = cameras.recrop(twenty.tolist(), size, cameras.crop_window({"zoom": 2.0}), (0, 0, 1))
            assert all(abs(a - b) < 0.1 for a, b in zip(res["refind"]["twenty"], want)), (res["refind"], want)
            # ...and a change that leaves the crop alone leaves the calibration alone
            app.config["calibration"]["usb:0"] = found
            assert app.set_camera_controls(0, app.CameraControls(brightness=100))["refind"] is None
            assert app.config["calibration"]["usb:0"] == found
            app.config["calibration"].clear()
            app.set_camera_controls(0, app.CameraControls(exposure=-7, focus=45, zoom=1.5))

            # Reset restores defaults and removes saved overrides
            res_reset = app.set_camera_controls(0, app.CameraControls(reset=True))
            assert res_reset["controls"]["zoom"] == 1.0
            assert res_reset["controls"]["exposure"] is None
            assert "usb:0" not in json.loads(app.CONFIG_PATH.read_text()).get("camera_controls", {})

            # 3. Live focus crop endpoint returns JPEG centered around the calibrated target bed
            # Calibrate with four points centered around (320, 180)
            pts = []
            for p in board.CALIBRATION_POINTS:
                bx, by = p["xy"]
                pts.append([320.0 + bx * 0.8, 180.0 - by * 0.8])
            app.config["calibration"]["usb:0"] = pts
            app.rebuild_tracker()
            resp = app.focus_snapshot(seg=20, mult=3, radius=50.0)
            assert resp.media_type == "image/jpeg"
            assert len(resp.body) > 500

            # Without any calibrated camera, focus_snapshot returns 404
            app.config["calibration"].clear()
            app.rebuild_tracker()
            try:
                app.focus_snapshot(seg=20, mult=3)
                raise AssertionError("expected 404 without calibration")
            except HTTPException as exc:
                assert exc.status_code == 404
        finally:
            app.CONFIG_PATH = old_cfg_path
            app.cameras.Camera = old_camera_cls
            app.cameras.discover = old_discover
            app.camlist.SYSFS = old_sysfs
            app.cams = old_cams
            app.config = old_config

    # 4. OBS live scoreboard endpoints (/api/live GET/POST/DELETE)
    assert app.get_live() == {"active": False}
    app.set_live(app.LiveState(
        active=True, game="x01", title="501 · 1 leg",
        players=[{"name": "Sam", "score": 141, "legs": 0, "avg": "65.2"}],
        current=0, turn=[{"label": "T20", "seg": 20, "mult": 3}],
        visitTotal=60, checkout="Checkout · Double 12",
    ))
    live = app.get_live()
    assert live["active"] is True and live["players"][0]["score"] == 141
    app.clear_live()
    assert app.get_live() == {"active": False}
    print("p2 features: ok")


if __name__ == "__main__":
    main()
