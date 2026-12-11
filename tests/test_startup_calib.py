# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Finding the board again as the server starts (app.start_calibration), with fake
cameras and a fake auto-calibration. Run: python -m tests.test_startup_calib"""
import contextlib
import io
from types import SimpleNamespace

from fastapi import HTTPException

from server import app


def run(outcomes, on=True, needs_lineup=(), lined=(0, 1, 2)):
    """Start-up calibration with each camera's fake outcome: None = ok, or an HTTPException.
    Returns the cameras asked and the log lines."""
    saved = (app.config, app.cams, app.autocalibrate)
    cams = {i: SimpleNamespace(id=i, device=i, frame=object(), ok=True) for i in range(3)}
    names = {i: app.camlist.name(i) for i in cams}
    app.config = {**app.DEFAULTS, "auto_calibrate_on_start": on, "needs_lineup": [names[i] for i in needs_lineup],
                  "calibration": {names[i]: [[0, 0]] * 4 for i in lined}}
    app.cams = cams
    asked = []

    def fake(cam_id, body):
        assert body.idle  # only with no darts in the board
        asked.append(cam_id)
        if outcomes.get(cam_id):
            raise outcomes[cam_id]
    app.autocalibrate = fake
    try:
        with contextlib.redirect_stdout(io.StringIO()) as out:
            app.start_calibration()
    finally:
        app.config, app.cams, app.autocalibrate = saved
    return asked, out.getvalue().splitlines(), names


def main():
    label = lambda names, i: app.camlist.label(names[i])
    asked, lines, names = run({})
    assert asked == [0, 1, 2] and lines == [f"camera calibration: {label(names, i)} ok" for i in range(3)], lines
    asked, lines, names = run({0: HTTPException(409, "There are darts in the board.")})
    assert lines[0] == f"camera calibration: {label(names, 0)} skipped (darts in board)", lines
    asked, lines, names = run({1: HTTPException(422, "no board")})
    assert lines[1] == f"camera calibration: {label(names, 1)} failed: no board", lines
    asked, lines, names = run({2: RuntimeError("boom")})
    assert lines[2] == f"camera calibration: {label(names, 2)} failed: boom", lines
    asked, lines, names = run({}, needs_lineup=(1,), lined=(0, 1))
    assert asked == [0] and len(lines) == 1, (asked, lines)  # one needing its line-up, one never lined up: left alone
    asked, lines, names = run({}, on=False)
    assert asked == [] and lines == [], (asked, lines)
    print("OK")


if __name__ == "__main__":
    main()
