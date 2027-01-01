// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, compute, gameById } from '../web/engine.js';
import { dismissReplayOffer, openReplay, replayOffer, replayScores, saveReplayInBackground, clipsFor, followVisit, replayDart, stopReplay, missingClip } from '../web/replay.js';
import { captureCheckout } from '../web/sharecard.js';
import { add } from '../web/achievements.js';

function play(t, start, opts = {}, keepOffer = false, gameId = 'x01') {
  globalThis.Image = class { set src(url) { this.onload(); } };
  t.after(() => { delete globalThis.Image; });
  t.after(stopReplay);
  const m = { ...newMatch(gameId, ['A'], { start, ...opts }), id: 'local' };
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
    if (gameId === 'x01' && start <= 180) captureCheckout(m, before, after);
    replayDart(m, before, after, false, { bestX01Visit: 120 }, keepOffer);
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

test('ask once per completed camera visit, keep declined clips and skip missing visits', t => {
  const { m, land, follow } = play(t, 501);
  land(20, 3);
  land(20, 3);
  assert.equal(replayOffer(m), null);
  land(20, 3);
  const first = replayOffer(m);
  assert.equal(first.total, 180);
  follow();
  assert.equal(replayOffer(m), first);
  dismissReplayOffer();
  follow();
  assert.equal(replayOffer(m), null);
  assert.equal(clipsFor(m)[0], first);
  for (let i = 0; i < 3; i++) land(20, 1);
  assert.equal(replayOffer(m).total, 60);
  missingClip(replayOffer(m).key);
  assert.equal(replayOffer(m), null);
  assert.deepEqual(clipsFor(m), [first]);
  for (let i = 0; i < 3; i++) land(5, 1);
  assert.equal(replayOffer(m).total, 15);
  assert.equal(clipsFor(m)[0].key, replayOffer(m).key);
  assert.deepEqual(clipsFor(m).map(c => c.total), [15, 180]);
  land(1, 1);
  assert.equal(replayOffer(m), null);
});

function mockReplayDom(t, fetchImpl) {
  let focused = null;
  let removed = false;
  const listeners = new Map();
  const makeNode = () => {
    const classes = new Set();
    const attrs = new Map();
    const node = {
      textContent: '',
      disabled: false,
      hidden: false,
      children: [],
      classList: {
        toggle(cls, force) {
          if (force === undefined) return classes.has(cls) ? (classes.delete(cls), false) : (classes.add(cls), true);
          if (force) classes.add(cls); else classes.delete(cls);
          return force;
        },
        contains(cls) { return classes.has(cls); },
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) { this.children.push(child); return child; },
      focus() { focused = this; doc.activeElement = this; },
      click() { this.onclick?.(); },
      load() {},
      play() { this.played = true; return Promise.resolve(); },
    };
    return node;
  };
  const opener = makeNode();
  opener.isConnected = true;
  const downloads = [];
  const revoked = [];
  let box = null;
  let els = {};
  const labels = [];
  const ctx = {
    fillRect() {}, fillText(text) { labels.push(text); }, drawImage() {},
    getImageData: () => ({ data: new Uint8Array(4) }),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const svgNode = () => ({
    setAttribute() {}, append() {}, appendChild() {}, replaceChildren() {}, querySelector() { return null; },
  });
  const doc = {
    activeElement: opener,
    body: {
      appendChild(node) { box = node; removed = false; return node; },
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    createElement(tag) {
      if (tag === 'canvas') return canvas;
      if (tag === 'a') return { click() { downloads.push([this.href, this.download]); } };
      if (tag === 'div') {
        const boxEls = els = {};
        const div = {
          className: '',
          innerHTML: '',
          querySelector(sel) { return boxEls[sel] ??= makeNode(); },
          remove() { removed = true; },
        };
        return div;
      }
      return makeNode();
    },
    createElementNS: () => svgNode(),
  };
  const orig = {};
  const setGlobal = (key, value) => {
    orig[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
  };
  setGlobal('document', doc);
  setGlobal('fetch', fetchImpl);
  setGlobal('navigator', {});
  setGlobal('matchMedia', () => ({ matches: false }));
  setGlobal('XMLSerializer', class { serializeToString() { return '<svg/>'; } });
  setGlobal('Image', class { decode() { return Promise.resolve(); } set src(v) { this._src = v; this.onload?.(); } });
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:replay';
  URL.revokeObjectURL = url => { revoked.push(url); };
  t.after(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    for (const [key, desc] of Object.entries(orig)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  });
  const flush = () => new Promise(r => setImmediate(r));
  t.mock.method(globalThis, 'setTimeout', () => 0);
  return {
    opener, downloads, revoked, flush, listeners, labels,
    get els() { return els; },
    get box() { return box; },
    get focused() { return focused; },
    get removed() { return removed; },
  };
}

for (const id of ['d99', 'free']) {
  test(id + ' saves a camera visit with the correct scores and no checkout countdown', async t => {
    const { m, land, messages, follow } = play(t, undefined, { seg: 19, darts: 3 }, false, id);
    assert.deepEqual(messages[0].aim, id === 'd99' ? [19, 1] : [25, 2]);
    land(19, 1);
    land(19, 3);
    assert.equal(replayOffer(m), null);
    land(5, 1);
    const clip = replayOffer(m);
    const total = id === 'd99' ? 4 : 81;
    assert.equal(clip.total, total);
    assert.equal(clip.checkout, false);
    assert.equal(messages.find(msg => msg.finish === clip.key).total, total);
    assert.deepEqual(clip.scores, id === 'd99' ? [1, 3, 0] : [19, 57, 5]);
    const dom = mockReplayDom(t, async () => ({ ok: true, blob: async () => new Blob(['mp4']) }));
    await saveReplayInBackground(m, clip.key, () => {});
    assert.ok(dom.downloads[0][1].startsWith('dartssam-' + total + '-'));
    assert.ok(!dom.labels.includes('Remaining') && !dom.labels.includes(NaN));
    assert.ok(dom.labels.includes(id === 'd99' ? '2 hits' : 'Free Mode'));
    m.log.pop();
    follow();
    assert.deepEqual(clipsFor(m), []);
  });
}

test('background save keeps scoring and downloads the selected visit even as another completes', async t => {
  const { m, land, messages } = play(t, 501, {}, true);
  for (let i = 0; i < 3; i++) land(20, 1);
  const first = replayOffer(m);
  land(5, 1);
  assert.equal(replayOffer(m), first);
  const response = Promise.withResolvers();
  const dom = mockReplayDom(t, url => {
    assert.ok(url.includes(first.key));
    return response.promise;
  });
  const notices = [];
  const saving = saveReplayInBackground(m, first.key, msg => notices.push(msg));
  await dom.flush();
  assert.equal(dom.box, null);
  assert.equal(replayOffer(m), null);
  land(5, 1); land(5, 1);
  assert.equal(replayOffer(m).total, 15);
  response.resolve({ ok: true, blob: async () => new Blob(['mp4']) });
  await saving;
  assert.match(dom.downloads[0][1], /^dartssam-60-/);
  assert.match(notices.at(-1), /Download requested/);
  assert.equal(replayOffer(m).total, 15);
  assert.deepEqual(messages.filter(m => m.index != null).map(m => m.index), [0, 1, 2, 0, 1, 2]);
  assert.equal(messages.some(m => m.stop), false);
  assert.equal(m.log.length, 6);
});

test('a busy encoder leaves the background save offer available to retry', async t => {
  const { m, land } = play(t, 501, {}, true);
  for (let i = 0; i < 3; i++) land(20, 1);
  const first = replayOffer(m);
  const dom = mockReplayDom(t, async () => ({ ok: false, status: 409 }));
  const notices = [];
  await saveReplayInBackground(m, first.key, (...info) => notices.push(info));
  assert.equal(notices.at(-1)[1], true);
  assert.equal(replayOffer(m), first);
  assert.equal(dom.downloads.length, 0);
});

test('quick save stays paused, highlights Back to game, and lets the next throw score', async t => {
  const { m, land } = play(t, 501);
  for (let i = 0; i < 3; i++) land(20, 3);
  const dom = mockReplayDom(t, async () => ({ ok: true, blob: async () => new Blob(['mp4']) }));
  openReplay(m, replayOffer(m).key);
  await dom.flush();
  assert.equal(dom.downloads.length, 1);
  assert.ok(dom.els.p.textContent.includes(dom.downloads[0][1]));
  assert.ok(!dom.els.video.played);
  assert.equal(dom.els['.close'].classList.contains('primary'), true);
  assert.equal(dom.els['.save'].textContent, 'Download again');
  dom.els['.close'].click();
  assert.equal(dom.removed, true);
  assert.equal(dom.listeners.has('keydown'), false);
  land(5, 1);
  assert.equal(compute(m).turn[0].seg, 5);

  openReplay(m);
  await dom.flush();
  assert.equal(dom.els.video.played, true);
  assert.equal(dom.els['.save'].textContent, 'Save video');
  assert.equal(dom.downloads.length, 1);
  dom.els['.save'].click();
  assert.equal(dom.downloads.length, 2);
  dom.els['.format'].click();
  await dom.flush();
  assert.equal(dom.els['.save'].classList.contains('primary'), true);
  assert.equal(dom.els['.save'].textContent, 'Save video');
  assert.ok(!dom.els.p.textContent.includes(dom.downloads[1][1]));
  dom.listeners.get('keydown')({ key: 'Escape', stopPropagation() {} });
  assert.equal(dom.removed, true);
});

test('openReplay handles clip selection, choice aria-pressed, 404/409 errors, backdrop close and focus restoration', async t => {
  const { m, land } = play(t, 501);
  for (let i = 0; i < 3; i++) land(20, 3);
  const clip180 = replayOffer(m);
  for (let i = 0; i < 3; i++) land(20, 1);
  missingClip(replayOffer(m).key);
  for (let i = 0; i < 3; i++) land(5, 1);
  const offer = replayOffer(m);
  assert.equal(clipsFor(m)[0].key, offer.key);

  const requested = [];
  let nextStatus = 200;
  const dom = mockReplayDom(t, async url => {
    requested.push(url);
    if (nextStatus !== 200) return { ok: false, status: nextStatus };
    return { ok: true, status: 200, blob: async () => new Blob(['mp4'], { type: 'video/mp4' }) };
  });

  // Open with the latest offer key after 180 -> 60(missing) -> 15
  openReplay(m, offer.key);
  await dom.flush();
  assert.ok(dom.box, 'modal opened');
  assert.match(requested[0], new RegExp('/api/replay/' + offer.key));
  assert.equal(dom.downloads.length, 1);

  const choices = dom.els['.choices'].children;
  assert.equal(choices.length, 2);
  assert.equal(choices[0].getAttribute('aria-pressed'), 'true');
  assert.equal(choices[0].classList.contains('on'), true);
  assert.equal(choices[1].getAttribute('aria-pressed'), 'false');
  assert.equal(choices[1].classList.contains('on'), false);

  // Switch to the highlight clip -> 409 busy message keeps clip available
  nextStatus = 409;
  choices[1].onclick();
  await dom.flush();
  assert.equal(choices[0].getAttribute('aria-pressed'), 'false');
  assert.equal(choices[0].classList.contains('on'), false);
  assert.equal(choices[1].getAttribute('aria-pressed'), 'true');
  assert.equal(choices[1].classList.contains('on'), true);
  assert.equal(dom.els['p'].textContent, 'Another video is being prepared. Try again in a moment.');
  assert.equal(clipsFor(m).length, 2);

  // Switch back to latest clip -> 404 calls missingClip and says there is no video
  nextStatus = 404;
  choices[0].onclick();
  await dom.flush();
  assert.equal(dom.els['p'].textContent, 'No video for that visit. You can save the next one.');
  assert.deepEqual(clipsFor(m).map(c => c.key), [clip180.key]);

  // Clicking inside the dialog does not close; clicking backdrop closes and restores focus to opener
  dom.box.onclick({ target: dom.els['h3'] });
  assert.equal(dom.removed, false);
  dom.box.onclick({ target: dom.box });
  assert.equal(dom.removed, true);
  assert.equal(dom.focused, dom.opener);

  // Opening a specific non-first clip by downloadKey works directly too
  for (let i = 0; i < 3; i++) land(1, 1);
  assert.equal(clipsFor(m).length, 2);
  assert.equal(clipsFor(m)[1].key, clip180.key);
  nextStatus = 200;
  openReplay(m, clip180.key);
  await dom.flush();
  assert.match(requested.at(-1), new RegExp('/api/replay/' + clip180.key));
  const reopenedChoices = dom.els['.choices'].children;
  assert.equal(reopenedChoices.length, 2);
  assert.equal(reopenedChoices[0].getAttribute('aria-pressed'), 'false');
  assert.equal(reopenedChoices[1].getAttribute('aria-pressed'), 'true');
  assert.equal(reopenedChoices[1].classList.contains('on'), true);
});
