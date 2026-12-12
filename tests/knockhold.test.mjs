// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/knockhold.test.mjs
// Darts held while a camera may have moved: order, accept/drop, release, the deferred take-out (web/knockhold.js).
import test from 'node:test';
import assert from 'node:assert/strict';

const { createKnockHold } = await import('../web/knockhold.js');
const d = n => ({ t: 'dart', seg: n, mult: 1, src: 'cam' });

test('held darts keep their order; accept and drop take one out', () => {
  const h = createKnockHold();
  h.add('m1', d(20)); h.add('m1', d(5)); h.add('m1', d(1));
  assert.deepEqual(h.list('m1').map(x => x.seg), [20, 5, 1]);
  assert.equal(h.accept('m1', 1).seg, 5);
  h.drop('m1', 0);
  assert.deepEqual(h.list('m1').map(x => x.seg), [1]);
  assert.equal(h.accept('m1', 4), null);
});

test('release gives all of them in order, then none; another match starts afresh', () => {
  const h = createKnockHold();
  h.add('m1', d(20)); h.add('m1', d(5));
  assert.deepEqual(h.release('m1').map(x => x.seg), [20, 5]);
  assert.deepEqual(h.release('m1'), []);
  h.add('m1', d(3));
  assert.deepEqual(h.list('m2'), []);
  assert.deepEqual(h.list('m1'), []);
});

test('an untagged dart is pushed after the held ones: release first, in order', () => {
  const h = createKnockHold(), pushed = [];
  h.add('m1', d(20)); h.add('m1', d(5));
  const untagged = d(1);
  if (h.list('m1').length) h.release('m1').forEach(x => pushed.push(x));  // what app.js does
  pushed.push(untagged);
  assert.deepEqual(pushed.map(x => x.seg), [20, 5, 1]);
});

test('a take-out while darts are held waits until the list is empty', () => {
  const h = createKnockHold();
  h.add('m1', d(20)); h.add('m1', d(5));
  h.deferTakeout('m1');
  assert.equal(h.takeoutDue('m1'), false);
  h.accept('m1', 0);
  assert.equal(h.takeoutDue('m1'), false);
  h.drop('m1', 0);
  assert.equal(h.takeoutDue('m1'), true);
  assert.equal(h.takeoutDue('m1'), false);
});

test('the last holding camera letting go is the release', () => {
  const h = createKnockHold();
  assert.equal(h.camera(0, true), false);
  assert.equal(h.camera(1, true), false);
  assert.equal(h.camera(0, false), false);
  assert.equal(h.camera(1, false), true);
  assert.equal(h.camera(1, false), true);  // a release for one never seen holding
});
