// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { pointToMm, scoreAt, settledBox } from '../web/board.js';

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

test('taps mid-glide are mapped against the settled view: the same pixel scores the same bed', () => {
  const side = 600, view = [-125, -226, 250];  // glide from the full board to a window round the top
  const s = 452 / view[2], k = side / 452;
  const settled = boxFor(side, s, s * -(view[0] + view[2] / 2) / 452 * side, s * -(view[1] + view[2] / 2) / 452 * side);
  const px = [settled.left + settled.width / 2, settled.top + settled.height / 2 - 103 * s * k];  // T20 once settled
  const bedAt = rect => { const p = pointToMm(px[0], px[1], rect); const d = scoreAt(p.x, p.y); return [d.seg, d.mult]; };
  assert.deepEqual(bedAt(settled), [20, 3]);
  const seen = new Set();
  for (const f of [0, .1, .3, .6, .9]) {  // mid-glide: scale and shift part of the way
    const sc = 1 + (s - 1) * f, dx = (settled.left + settled.width / 2 - 500) * f, dy = (settled.top + settled.height / 2 - 400) * f;
    const now = boxFor(side, sc, dx, dy);
    seen.add(bedAt(now).join('x'));
    assert.deepEqual(bedAt(settledBox(now, { a: sc, e: dx, f: dy }, view)), [20, 3]);
  }
  assert.ok(seen.size > 1, 'the raw mid-glide box does move the bed under the finger');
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
