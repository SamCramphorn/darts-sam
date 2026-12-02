# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Test tools/gen_banter_audio.py's text cleaning (it runs without the speech models).

  python -m tests.test_banter_audio
"""
import importlib.util
from pathlib import Path

TOOL = Path(__file__).resolve().parent.parent / "tools" / "gen_banter_audio.py"


def main():
    spec = importlib.util.spec_from_file_location("gen_banter_audio", TOOL)
    tool = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tool)
    # R57: "oche" is said "ockey"; the voices would read it "osh"
    assert tool.clean_text("Step up to the oche") == "Step up to the ockey", tool.clean_text("Step up to the oche")
    assert tool.clean_text("the Oche!") == "the ockey!"
    print("OK")


if __name__ == "__main__":
    main()
