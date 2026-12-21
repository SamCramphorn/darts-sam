// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, compute } from '../web/engine.js';
import { captureCheckout, checkoutFor, saveCheckout } from '../web/sharecard.js';

globalThis.Image = class {
  set src(url) { this.url = url; this.onload(); }
};
let ts = 0;
function land(m, seg, mult) {
  const before = compute(m);
  m.log.push({ t: 'dart', ts: ++ts, src: 'cam', seg, mult });
  captureCheckout(m, before, compute(m));
}

test('three-dart finish survives sync and a new leg, undo invalidates it', async () => {
  let m = { ...newMatch('x01', ['Sam'], { start: 121, legs: 2 }), id: 'one' };
  land(m, 20, 3);
  m = structuredClone(m);
  land(m, 11, 3);
  assert.equal(checkoutFor(m), null);
  land(m, 14, 2);
  const card = checkoutFor(structuredClone(m));
  assert.equal(card.total, 121);
  assert.deepEqual(await Promise.all(card.slots.map(async s => new URL((await s.image).url, 'http://localhost').searchParams.get('seg'))), ['20','11','14']);
  land(m, 1, 1);
  assert.equal(checkoutFor(m), card);
  m.log.splice(2);
  assert.equal(checkoutFor(m), null);
  land(m, 16, 2);
  assert.equal(checkoutFor(m), null); // bust
});

test('one-dart match finish and two-dart practice checkout', () => {
  const m = { ...newMatch('x01', ['Sam'], { start: 40 }), id: 'two' };
  land(m, 20, 2);
  assert.equal(checkoutFor(m).slots.length, 1);
  const practice = { ...newMatch('c121', ['Sam'], { start: 81, darts: 12, inc: 1, dec: 1, rounds: 10 }), id: 'three' };
  land(practice, 19, 3);
  land(practice, 12, 2);
  assert.equal(checkoutFor(practice).total, 81);
  assert.equal(checkoutFor(practice).slots.length, 2);
  const random = { ...newMatch('rcheckout', ['Sam'], { range: 'low', darts: 6, count: 3, seed: 42 }), id: 'four' };
  const s = compute(random);
  land(random, 9, 1);
  land(random, 8, 2);
  assert.equal(checkoutFor(random).total, s.left[0]);
});

test('download includes every dart in throwing order', async t => {
  const m = { ...newMatch('x01', ['Sam'], { start: 100 }), id: 'png' };
  land(m, 20, 3);
  land(m, 20, 2);
  const labels = [], photos = [];
  const ctx = {
    fillRect() {}, fillText(text) { labels.push(text); },
    drawImage(img) { photos.push(img.url); },
  };
  const canvas = { getContext: () => ctx, toBlob: (cb, type) => cb(new Blob(['png'], { type })) };
  let downloaded;
  const anchor = { click() { downloaded = this.download; } };
  globalThis.document = {
    createElement: tag => tag === 'canvas' ? canvas : tag === 'a' ? anchor : { setAttribute() {} },
    querySelector() {}, body: { appendChild() {} },
  };
  t.after(() => { delete globalThis.document; });
  t.mock.method(globalThis, 'setTimeout', () => 0);
  await saveCheckout(m);
  assert.equal(downloaded, 'dartssam-checkout-100.png');
  assert.match(anchor.href, /^blob:/);
  assert.deepEqual(labels.slice(-2), ['T20  ·  60', 'D20  ·  40']);
  assert.equal(photos.length, 2);
  assert.match(photos[0], /mult=3/);
  assert.match(photos[1], /mult=2/);
});
