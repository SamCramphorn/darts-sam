// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, compute } from '../web/engine.js';
import { captureCheckout, saveCheckout, shareMatchCard } from '../web/sharecard.js';

function setupEnv(t, nav = {}) {
  const downloads = [];
  const notes = [];
  const revoked = [];
  const timers = [];
  let usedToDataUrl = false;
  let usedToBlob = false;
  const ctx = {
    fillRect() {}, strokeRect() {}, fillText() {}, beginPath() {}, roundRect() {},
    fill() {}, moveTo() {}, lineTo() {}, stroke() {}, drawImage() {},
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ctx,
    toBlob(cb, type) {
      usedToBlob = true;
      cb(new Blob(['png-bytes'], { type: type || 'image/png' }));
    },
    toDataURL() {
      usedToDataUrl = true;
      return 'data:image/png;base64,bad';
    },
  };
  const doc = {
    documentElement: {},
    querySelector: () => null,
    body: { appendChild(el) { notes.push(el); } },
    createElement(tag) {
      if (tag === 'canvas') return canvas;
      if (tag === 'a') return { click() { downloads.push([this.href, this.download]); } };
      const attrs = {};
      return {
        attrs,
        setAttribute(k, v) { attrs[k] = v; },
        remove() {},
      };
    },
  };
  const orig = {};
  const setGlobal = (key, value) => {
    orig[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
  };
  setGlobal('document', doc);
  setGlobal('navigator', nav);
  setGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  setGlobal('Image', class { set src(u) { this.url = u; this.onload?.(); } });
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  let urlSeq = 0;
  URL.createObjectURL = () => `blob:share-${++urlSeq}`;
  URL.revokeObjectURL = url => { revoked.push(url); };
  t.mock.method(globalThis, 'setTimeout', fn => { timers.push(fn); return timers.length; });
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    for (const [key, desc] of Object.entries(orig)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  return {
    downloads, notes, revoked, timers,
    get usedToBlob() { return usedToBlob; },
    get usedToDataUrl() { return usedToDataUrl; },
  };
}

function finishCheckout(id) {
  const m = { ...newMatch('x01', ['Sam'], { start: 100 }), id };
  let ts = 0;
  for (const [seg, mult] of [[20, 3], [20, 2]]) {
    const before = compute(m);
    m.log.push({ t: 'dart', ts: ++ts, src: 'cam', seg, mult });
    captureCheckout(m, before, compute(m));
  }
  return m;
}

test('shareMatchCard returns quietly on AbortError without downloading or showing Saved to Downloads', async t => {
  let shared = null;
  const env = setupEnv(t, {
    canShare: ({ files }) => files?.length === 1,
    share: async data => {
      shared = data;
      throw new DOMException('Share cancelled', 'AbortError');
    },
  });
  const m = finishCheckout('abort-card');
  await shareMatchCard(m);
  assert.equal(shared.files[0].name, 'dartssam-x01.png');
  assert.deepEqual(env.downloads, []);
  assert.deepEqual(env.notes, []);
});

test('shareMatchCard falls back to Blob download on non-AbortError share failure', async t => {
  const env = setupEnv(t, {
    canShare: () => true,
    share: async () => { throw new Error('Share failed'); },
  });
  const m = finishCheckout('fallback-card');
  await shareMatchCard(m);
  assert.deepEqual(env.downloads, [['blob:share-1', 'dartssam-x01.png']]);
  assert.equal(env.notes.length, 1);
  assert.equal(env.notes[0].textContent, 'Saved to Downloads');
  assert.equal(env.notes[0].attrs.role, 'status');
  for (const fn of env.timers) fn();
  assert.deepEqual(env.revoked, ['blob:share-1']);
});

test('saveCheckout uses toBlob and Web Share when supported and handles AbortError cleanly', async t => {
  const calls = [];
  let cancel = false;
  const env = setupEnv(t, {
    canShare: ({ files }) => files?.length === 1 && files[0].type === 'image/png',
    share: async data => {
      calls.push(data);
      if (cancel) throw new DOMException('Cancelled', 'AbortError');
    },
  });
  const m = finishCheckout('share-checkout');
  await saveCheckout(m);
  assert.equal(env.usedToBlob, true);
  assert.equal(env.usedToDataUrl, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].files[0].name, 'dartssam-checkout-100.png');
  assert.deepEqual(env.downloads, []);
  assert.deepEqual(env.notes, []);

  cancel = true;
  await saveCheckout(m);
  assert.equal(calls.length, 2);
  assert.deepEqual(env.downloads, []);
  assert.deepEqual(env.notes, []);
});

test('saveCheckout falls back to Blob object-URL download and revokes the URL', async t => {
  const env = setupEnv(t, {});
  const m = finishCheckout('download-checkout');
  await saveCheckout(m);
  assert.equal(env.usedToBlob, true);
  assert.equal(env.usedToDataUrl, false);
  assert.deepEqual(env.downloads, [['blob:share-1', 'dartssam-checkout-100.png']]);
  assert.equal(env.notes.length, 1);
  assert.equal(env.notes[0].textContent, 'Saved to Downloads');
  for (const fn of env.timers) fn();
  assert.deepEqual(env.revoked, ['blob:share-1']);
});
