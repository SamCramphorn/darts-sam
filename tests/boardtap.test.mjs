// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointToMm, scoreAt } from '../web/board.js';

// The svg box on screen after look()'s CSS transform: scaled about its centre, then shifted.
const boxFor = (side, scale, dx, dy, cx = 500, cy = 400) => {
  const w = side * scale;
  return { left: cx + dx - w / 2, top: cy + dy - w / 2, width: w, height: w };
};
test('a tap maps to board mm through a zoomed, shifted TV-view box', () => {
  // 20 treble is 103 mm straight up from the centre
  for (const [scale, dx, dy] of [[1, 0, 0], [2.5, -120, 300], [3.2, 400, -250]]) {
    const r = boxFor(600, scale, dx, dy), k = r.width / 452;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const p = pointToMm(cx, cy - 103 * k, r);
    assert.ok(Math.abs(p.x) < 1e-6 && Math.abs(p.y - 103) < 1e-6);
    const d = scoreAt(p.x, p.y);
    assert.deepEqual([d.seg, d.mult], [20, 3]);
    const b = scoreAt(...Object.values(pointToMm(cx, cy, r)));
    assert.equal(b.seg, 25);
  }
});

import { LEVELS, throwAt } from '../web/bot.js';
import { rng } from '../web/board.js';
test('the bull throw uses the scoring spread: L1 rarely hits the 25 ring, L15 usually does', () => {
  const share = L => {
    const r = rng(7); let n = 0;
    for (let i = 0; i < 2000; i++) if (throwAt({ seg: 25, mult: 2 }, LEVELS[L - 1].spread, r).seg === 25) n++;
    return n / 2000;
  };
  assert.ok(share(1) < 0.05, `L1 ${share(1)}`);
  assert.ok(share(15) > 0.5, `L15 ${share(15)}`);
});
