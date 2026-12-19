// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, compute, gameById } from '../web/engine.js';
import { replayScores, clipsFor, followVisit, replayDart, stopReplay, missingClip } from '../web/replay.js';
import { captureCheckout } from '../web/sharecard.js';
import { add } from '../web/achievements.js';

function play(t, start, opts = {}) {
  globalThis.Image = class { set src(url) { this.onload(); } };
  t.after(() => { delete globalThis.Image; });
  t.after(stopReplay);
  const m = { ...newMatch('x01', ['A'], { start, ...opts }), id: 'local' };
  const messages = [];
  function follow() {
    const s = compute(m);
    followVisit(m, gameById(m.gameId), s, msg => messages.push(msg), s.winner == null);
  }
  follow();
  function land(seg, mult) {
    const before = compute(m);
    m.log.push({ t: 'dart', ts: m.log.length + 1, src: 'cam', seg, mult });
    const after = compute(m);
    if (start <= 180) captureCheckout(m, before, after);
    replayDart(m, before, after, false, { bestX01Visit: 120 });
    follow();
  }
  return { m, messages, follow, land };
}

test('replay follows a checkout and invalidates the export on undo', t => {
  const { m, messages, follow, land } = play(t, 121);
  land(20, 3);
  land(11, 3);
  assert.deepEqual(clipsFor(m), []);
  assert.deepEqual(messages.at(-1).aim, [14, 2]);
  land(14, 2);
  const [clip] = clipsFor(m);
  assert.equal(clip.total, 121);
  assert.equal(clip.checkout, true);
  assert.deepEqual([0, 1, 2, 3].map(i => replayScores(clip, i).left), [121, 61, 28, 0]);
  assert.equal(replayScores(clip, 3).label, 'Checkout');
  assert.equal(messages.at(-2).finish, clip.key);
  assert.equal(messages.at(-1).aim, null);
  m.log.pop();
  follow();
  assert.deepEqual(clipsFor(m), []);
  assert.equal(messages.at(-1).keep, 2);
  assert.equal(messages.at(-1).undo, clip.key);
});

test('a maximum stays available beside the latest visit', t => {
  const { m, land } = play(t, 501);
  for (let i = 0; i < 3; i++) land(20, 3);
  for (let i = 0; i < 3; i++) land(20, 1);
  assert.deepEqual(clipsFor(m).map(c => c.total), [60, 180]);
  missingClip(clipsFor(m)[0].key);
  assert.deepEqual(clipsFor(m).map(c => c.total), [180]);
  stopReplay();
  assert.deepEqual(clipsFor(m), []);
});

test('double in only counts scoring darts and best visits use the maximum', t => {
  const { m, land } = play(t, 501, { in: 'double' });
  land(20, 1);
  land(20, 2);
  land(20, 3);
  assert.deepEqual(clipsFor(m)[0].scores, [0, 40, 60]);
  assert.equal(add({ bestX01Visit: 100 }, { bestX01Visit: 120 }).bestX01Visit, 120);
});

test('game view adds only landed darts and restores the score on a bust', t => {
  const { m, land } = play(t, 101);
  land(20, 3);
  land(20, 3);
  const [clip] = clipsFor(m);
  assert.deepEqual(replayScores(clip, 1), { left: 41, total: 60, label: 'Visit score', landed: [clip.darts[0]] });
  assert.deepEqual(replayScores(clip, 2), { left: 101, total: 0, label: 'Bust', landed: clip.darts });
});
