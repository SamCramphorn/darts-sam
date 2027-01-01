# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Run today's detection over saved problem reports (see report.py).

  python -m server.replay                       # every report in data/reports
  python -m server.replay data/reports/2026-11-15_20-40-12

For each look in a report it finds the dart again from the saved before and
after pictures and prints what was scored then, what the code scores now and
what the player said it should have been. Change detect.py, run this, and see
whether the reported darts come out right without breaking the others.

It redoes finding and placing a dart. Deciding between a new dart and darts
being pulled out depends on what went before, and is not replayed
(tests/test_pullout.py checks that, over recorded pictures).
"""
import json
import sys
from pathlib import Path

from . import board, detect, report
from . import calib, camhealth, tracker


def replay(folder: Path) -> None:
    rep = json.loads((folder / "report.json").read_text())
    H = {c: calib.view(p) for c, p in rep["calibration"].items() if p}
    print(f"\n{rep['id']}   should have been: {rep['expected'] or '?'}   {rep['note']}")
    health, skipped, names = camhealth.Health(), {}, {}
    # The tracker's own comparison: it keeps a change to where a dart can be
    # (and a camera board gives no strength map), so what is found is what it found.
    track = tracker.Tracker(rep["calibration"], use_nn=False)
    for look in rep["looks"]:
        lines, seen, sight = [], [], {}
        for cam, c in look["cameras"].items():
            before, after = (calib.read_picture(folder / c[k]) for k in ("before", "after"))
            s = detect.find_dart(track._diff(cam, before, after), H[cam])
            names[cam] = True
            if s is not None:
                sight[cam] = s
                lines.append(s)
                seen.append(f"cam {int(cam) + 1} {report.label(board.score(*s.tip))}")
        if len(look["cameras"]) >= 2 and len(lines) < 2:
            now = "one camera only" if lines else "no dart"
        else:
            found = detect.locate(lines)
            now = "no position" if found is None else \
                f"{report.label(board.score(*found[0]))} ({found[0][0]:.1f}, {found[0][1]:.1f}) conf {found[1]}"
        then = look["outcome"] or "undecided"
        if look["event"]:
            e = look["event"]
            then = f"{report.label(e)} ({e['x']}, {e['y']}) conf {e['confidence']}"
        why = "no scored point in report" if not look["event"] else \
            "fewer than 2 cameras in look" if len(look["cameras"]) < 2 else None
        if why:
            for cam in look["cameras"]:
                skipped.setdefault(cam, why)
        else:
            e = look["event"]
            health.record_dart(list(look["cameras"]), sight, (e["x"], e["y"]))
        print(f"  look {look['n']}: then {then:34} now {now:34} [{', '.join(seen) or 'no camera saw a dart'}]")
    for cam in names:
        a = health.accuracy(cam)
        if a is None:
            print(f"agree: cam {int(cam) + 1} n/a ({skipped.get(cam, 'no look recorded')})")
        else:
            print(f"agree: cam {int(cam) + 1} {a['agree_pct']}% agree, saw {a['seen_pct']}% of {a['darts']} darts, "
                  f"mean err {a['mean_err_mm']} mm, {a['status']}")


def main():
    folders = [Path(a) for a in sys.argv[1:]] or sorted(p.parent for p in report.DIR.glob("*/report.json"))
    if not folders:
        print("No reports yet. Tap Report in a game when a dart is scored wrongly.")
    for f in folders:
        replay(f)


if __name__ == "__main__":
    main()
