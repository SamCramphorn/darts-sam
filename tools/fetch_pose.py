# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Fetch what finds a body in a picture (MediaPipe's Pose Landmarker) into
web/vision/pose/, for the throw analyser (web/throw/pose-worker.js).

  python tools/fetch_pose.py [--to web/vision/pose]

Run once wherever the app is served from, and again when VERSION changes. The
files are about 17 MB, so they are not kept in git. The site gives them out
itself, and each must match the hash pinned below, as with fetch_pyodide.py.

VERSION stays at 0.10.35: from 1.0.0 the library sends measurements of its use
to Google (its README, "Privacy Notice"), and nothing may leave the device here.
Before moving it, look for that in the new version (tests/test_fetch_pose.py does too).
"""
import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from tools.fetch_pyodide import fetch  # noqa: E402

VERSION = "0.10.35"
MODEL = "lite-1"  # the model's size and its own version
PACKAGE = f"https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@{VERSION}/"
SOURCES = {
    PACKAGE: {
        "vision_bundle.mjs": "55d7ab624fbb70dcc5adc4ae6d7ea9cfcb569139d3dbfbf2b1deafcb966bc0fe",
    },
    PACKAGE + "wasm/": {
        "vision_wasm_module_internal.js": "1f1d6215324a1fe62f6742d49a3db911170987ca18ad8c1b75f1a1c82acf2b44",
        "vision_wasm_module_internal.wasm": "617b8e0248dbd27e9d7ece4218004eae4cefb499196d1bb4fa0e3fef21708756",
    },
    "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/": {
        "pose_landmarker_lite.task": "59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a",
    },
}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--to", type=Path, default=ROOT / "web" / "vision" / "pose")
    args = ap.parse_args(argv)
    done = {}
    for base, hashes in SOURCES.items():
        done |= fetch(base, args.to, hashes)
    for name, what in done.items():
        print(f"{what:14s} {name}")
    if "wrong hash" in done.values():
        print("Some files did not match their hashes and were not kept.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
