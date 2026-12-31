# Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
# AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
# SPDX-License-Identifier: AGPL-3.0-only

"""Who is nearer the bull: the server's copy of the rule in web/board.js (bullUp).

The bullseye beats the 25 ring, which beats anything outside it. Two darts in
the same one of those two beds are level; outside them the distance to the
millimetre decides, and a dart with no position is further than any with one.
"""
import math


def _bed(d: dict) -> int:
    return 2 - d["mult"] if d["seg"] == 25 else 2  # 0 bullseye, 1 the 25 ring, 2 anywhere else


def _mm(d: dict) -> float:
    if d.get("x") is None or d.get("y") is None:
        return math.inf
    return math.floor(math.hypot(d["x"], d["y"]) + 0.5)  # rounds as JavaScript's Math.round


def compare(a: dict, b: dict) -> int:
    """Negative: a is nearer. Positive: b is. 0: level, throw again."""
    bed_a, bed_b = _bed(a), _bed(b)
    if bed_a != bed_b:
        return bed_a - bed_b
    if bed_a < 2 or _mm(a) == _mm(b):
        return 0
    return -1 if _mm(a) < _mm(b) else 1
