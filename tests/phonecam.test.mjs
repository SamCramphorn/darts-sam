// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DRIFT_CHECK_MS, MAX_REALIGN_TRIES, REALIGN_WAIT_MS, TOUCH_SETTLE_MS,
  createPhoneCam, isTouchSettling, probeCapabilities, screenPoint, settleState, videoNormPoint, videoPoint,
} from '../web/phonecam.js';
import { MOUNT_UNLOCK_MS, createPhoneUi } from '../web/phoneui.js';

// Stand-ins for the browser: a worker that answers when told to, a camera,
// a page that can be hidden, and a clock.
function fakes({
  camera = 'ok', capabilities = {}, settings = {}, applyConstraints = null, wait = null, focusSettleMs = 0,
  touchSettleMs = TOUCH_SETTLE_MS, realignWaitMs = REALIGN_WAIT_MS, maxRealignTries = MAX_REALIGN_TRIES,
} = {}) {
  const posted = [], statuses = [], events = [], realigned = [], listeners = {}, listenerLists = {}, applied = [];
  let clock = 0;
  const worker = {
    postMessage(m) { posted.push(m); },
    reply(m) { this.onmessage({ data: m }); },
    // answer the last request of this kind
    answer(cmd, m) { const req = [...posted].reverse().find(p => p.cmd === cmd); this.reply({ id: req.id, ...m }); },
  };
  const trackListeners = {};
  const track = {
    readyState: 'live',
    stop() { this.stopped = true; this.readyState = 'ended'; },
    getCapabilities: capabilities === null ? undefined : () => capabilities,
    getSettings: () => settings,
    applyConstraints: async c => {
      applied.push(c);
      if (applyConstraints) return applyConstraints(c);
    },
    addEventListener(n, f) { (trackListeners[n] ||= []).push(f); },
    dispatch(n, ev = {}) { for (const f of trackListeners[n] || []) f(ev); },
  };
  const wakeStats = { requests: 0, releases: 0, current: null };
  const nav = {
    mediaDevices: {
      getUserMedia: async () => {
        if (camera === 'denied') throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
        if (camera === 'none') throw Object.assign(new Error('no'), { name: 'NotFoundError' });
        return { getTracks: () => [track], getVideoTracks: () => [track] };
      },
    },
    wakeLock: {
      request: async () => {
        wakeStats.requests++;
        const rel = [];
        const sentinel = {
          release: async () => { wakeStats.releases++; },
          addEventListener(n, f) { if (n === 'release') rel.push(f); },
          triggerRelease() { for (const f of rel) f(); },
        };
        wakeStats.current = sentinel;
        return sentinel;
      },
    },
  };
  const doc = {
    visibilityState: 'visible',
    addEventListener: (n, f) => { listeners[n] = f; (listenerLists[n] ||= []).push(f); },
    dispatch: (n, ev = {}) => { for (const f of listenerLists[n] || []) f(ev); },
  };
  const scheduled = { n: 0 };
  const cam = createPhoneCam({
    onEvent: e => events.push(e), onStatus: s => statuses.push(s), onRealigned: r => realigned.push(r),
    nav, doc, secure: true, worker: () => worker, now: () => clock,
    grab: () => ({ frame: new ArrayBuffer(16), w: 2, h: 2 }), schedule: () => { scheduled.n++; },
    focusSettleMs, wait: wait || (async () => {}),
    touchSettleMs, realignWaitMs, maxRealignTries,
  });
  const video = { play: async () => {} };
  return {
    cam, worker, posted, statuses, events, realigned, track, doc, listeners, video, scheduled, applied, wakeStats,
    tick: ms => { clock += ms; },
  };
}

async function watching(f) {
  const opening = f.cam.open(f.video);
  await new Promise(r => setTimeout(r));
  f.worker.answer('load', { type: 'ready' });
  await opening;
  const starting = f.cam.start({ points: [] });
  f.worker.answer('start', { type: 'started' });
  await starting;
}

test('a picture that never settles is said to be unsettled after 10 s', () => {
  assert.equal(settleState(9_000, 0), 'watching');
  assert.equal(settleState(10_001, 0), 'unsettled');
});

test('the camera needs a secure page and a browser that has one', () => {
  assert.equal(createPhoneCam({ nav: {}, secure: true }).supported(), false);
  assert.equal(createPhoneCam({ nav: { mediaDevices: { getUserMedia() {} } }, secure: false }).supported(), false);
  assert.equal(createPhoneCam({ nav: { mediaDevices: { getUserMedia() {} } }, secure: true }).supported(), true);
});

test('a refused camera says so, and nothing is loaded', async () => {
  const f = fakes({ camera: 'denied' });
  await assert.rejects(f.cam.open(f.video));
  assert.equal(f.statuses.at(-1), 'denied');
  assert.equal(f.posted.length, 0);
});

test('no camera says so', async () => {
  const f = fakes({ camera: 'none' });
  await assert.rejects(f.cam.open(f.video));
  assert.equal(f.statuses.at(-1), 'no-camera');
});

test('one picture at a time: the next waits for the answer', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick(); f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 1);
  f.worker.answer('frame', { type: 'events', events: [] });
  await new Promise(r => setTimeout(r));
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 2);
});

test('darts are passed on and "still" is not', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'still' }, { type: 'dart', seg: 20, mult: 3 }] });
  await new Promise(r => setTimeout(r));
  assert.deepEqual(f.events, [{ type: 'dart', seg: 20, mult: 3 }]);
});

test('a picture that keeps moving is reported, and settling clears it', async () => {
  const f = fakes();
  await watching(f);
  f.tick(11_000);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [] });
  await new Promise(r => setTimeout(r));
  assert.equal(f.statuses.at(-1), 'unsettled');
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'still' }] });
  await new Promise(r => setTimeout(r));
  assert.equal(f.statuses.at(-1), 'watching');
});

test('hidden, it stops; back, it starts again from a fresh empty board', async () => {
  const f = fakes();
  await watching(f);
  f.doc.visibilityState = 'hidden'; f.listeners.visibilitychange();
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 0);
  f.doc.visibilityState = 'visible'; f.listeners.visibilitychange();
  assert.ok(f.posted.some(p => p.cmd === 'restart'));
});

test('a knocked phone stops scoring and says so', async () => {
  const f = fakes();
  await watching(f);
  f.tick(61_000);
  f.cam.tick();
  const check = f.posted.find(p => p.cmd === 'check');
  assert.ok(check, 'a minute with the board empty: look whether it has moved');
  f.worker.answer('check', { type: 'checked', ok: false });
  await new Promise(r => setTimeout(r));
  assert.equal(f.statuses.at(-1), 'knocked');
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 0);
});

test('no knock check while darts are in the board', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'dart', seg: 1, mult: 1 }] });
  await new Promise(r => setTimeout(r));
  f.tick(61_000);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'check').length, 0);
});

test('a tap on the shown picture is turned into the camera picture\'s pixels', () => {
  // a 1280x720 picture shown "contain" in a 640x480 box: 640x360, 60 px bars above and below
  const rect = { left: 0, top: 0, width: 640, height: 480 };
  assert.deepEqual(videoPoint(rect, 1280, 720, 320, 240), [640, 360]);
  assert.deepEqual(videoPoint(rect, 1280, 720, 0, 60), [0, 0]);
  assert.equal(videoPoint(rect, 1280, 720, 320, 30), null, 'a tap on the bars is not on the picture');
});

test('a point in the camera\'s picture is drawn where it shows on screen', () => {
  const rect = { left: 0, top: 0, width: 640, height: 480 };
  assert.deepEqual(screenPoint(rect, 1280, 720, 640, 360), [320, 240]);
  assert.deepEqual(screenPoint(rect, 1280, 720, 0, 0), [0, 60]);
});

test('the board\'s outline comes from the worker', async () => {
  const f = fakes();
  await watching(f);
  const asking = f.cam.outline({ points: [] });
  f.worker.answer('outline', { type: 'outline', lines: [[[1, 2], [3, 4]]] });
  assert.deepEqual(await asking, [[[1, 2], [3, 4]]]);
});

test('a report comes back with its own id, apart from the request\'s', async () => {
  const f = fakes();
  await watching(f);
  const asking = f.cam.report({ game: 'x01' }, 'T20');
  f.worker.answer('report', { type: 'report', reportId: '2026-11-21_18-00-00', zip: new Uint8Array([1]) });
  const made = await asking;
  assert.equal(made.id, '2026-11-21_18-00-00');
  assert.deepEqual([...made.zip], [1]);
});

test('the knock check goes by the tracker\'s own count of darts', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'dart', seg: 1, mult: 1 }], darts: 1 });
  await new Promise(r => setTimeout(r));
  // The tracker started again by itself (someone stood in front of it): it has no darts now, though no takeout was said.
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [], darts: 0 });
  await new Promise(r => setTimeout(r));
  f.cam.tick();
  assert.ok(f.posted.some(p => p.cmd === 'check'), 'the board emptied: look straight away whether the phone moved');
});

test('the knock check runs straight after the darts are pulled', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'dart', seg: 1, mult: 1 }], darts: 1 });
  await new Promise(r => setTimeout(r));
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'takeout' }], darts: 0 });
  await new Promise(r => setTimeout(r));
  f.cam.tick();
  assert.ok(f.posted.some(p => p.cmd === 'check'));
});

test('a failed load is tried again', async () => {
  const f = fakes();
  const first = f.cam.open(f.video);
  await new Promise(r => setTimeout(r));
  f.worker.answer('load', { type: 'error', message: 'network' });
  await assert.rejects(first);
  const again = f.cam.open(f.video);
  await new Promise(r => setTimeout(r));
  assert.equal(f.posted.filter(p => p.cmd === 'load').length, 2);
  f.worker.answer('load', { type: 'ready' });
  await again;
});

test('a worker that dies says so instead of leaving it loading', async () => {
  const f = fakes();
  const opening = f.cam.open(f.video);
  await new Promise(r => setTimeout(r));
  f.worker.onerror({ message: 'out of memory' });
  await assert.rejects(opening);
  assert.equal(f.statuses.at(-1), 'error');
});

test('a camera that stopped while the page was hidden is noticed', async () => {
  const f = fakes();
  await watching(f);
  f.doc.visibilityState = 'hidden'; f.listeners.visibilitychange();
  f.track.readyState = 'ended';
  f.doc.visibilityState = 'visible'; f.listeners.visibilitychange();
  assert.equal(f.statuses.at(-1), 'lost');
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 0);
});

test('finding the board again keeps one picture loop', async () => {
  const f = fakes();
  await watching(f);
  const n = f.scheduled.n;
  const again = f.cam.start({ points: [] });
  f.worker.answer('start', { type: 'started' });
  await again;
  assert.equal(f.scheduled.n, n, 'the loop already running carries on; no second one');
});

test('paused while the board is found, nothing is scored', async () => {
  const f = fakes();
  await watching(f);
  f.cam.pause();
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 0);
});

const ANDROID_CAPS = {
  focusMode: ['continuous', 'single-shot', 'manual'],
  focusDistance: { min: 0.1, max: 10, step: 0.05 },
  exposureMode: ['continuous', 'manual'],
  exposureTime: { min: 100, max: 10000, step: 10 },
  whiteBalanceMode: ['continuous', 'manual'],
  pointsOfInterest: true,
};

async function opened(f) {
  const opening = f.cam.open(f.video);
  await new Promise(r => setTimeout(r));
  f.worker.answer('load', { type: 'ready' });
  await opening;
}

test('probeCapabilities detects full, partial, and unsupported browser tracks', () => {
  const full = probeCapabilities({ getCapabilities: () => ANDROID_CAPS });
  assert.equal(full.canTapFocus, true);
  assert.equal(full.canFocusLock, true);
  assert.equal(full.canExposureLock, true);
  assert.equal(full.canContinuousFocus, true);
  assert.equal(full.canContinuousExposure, true);
  assert.equal(full.pointsOfInterest, true);
  assert.deepEqual(full.focusDistance, { min: 0.1, max: 10, step: 0.05 });
  assert.deepEqual(full.exposureTime, { min: 100, max: 10000, step: 10 });
  assert.equal(full.supported, true);

  const partial = probeCapabilities({ getCapabilities: () => ({ exposureMode: ['continuous', 'manual'] }) });
  assert.equal(partial.canTapFocus, false);
  assert.equal(partial.canFocusLock, false);
  assert.equal(partial.canExposureLock, true);
  assert.equal(partial.supported, true);

  const iosMissing = probeCapabilities({});
  assert.equal(iosMissing.supported, false);
  assert.equal(iosMissing.canTapFocus, false);
  assert.equal(iosMissing.canFocusLock, false);
  assert.equal(iosMissing.canExposureLock, false);

  const iosEmpty = probeCapabilities({ getCapabilities: () => ({}) });
  assert.equal(iosEmpty.supported, false);

  const throwing = probeCapabilities({ getCapabilities() { throw new Error('boom'); } });
  assert.equal(throwing.supported, false);
});

test('videoNormPoint normalizes in-frame taps and returns null on letterbox bars', () => {
  const rect = { left: 10, top: 20, width: 640, height: 480 };
  assert.deepEqual(videoNormPoint(rect, 1280, 720, 10 + 320, 20 + 240), [0.5, 0.5]);
  assert.deepEqual(videoNormPoint(rect, 1280, 720, 10, 20 + 60), [0, 0]);
  assert.deepEqual(videoNormPoint(rect, 1280, 720, 10 + 640, 20 + 420), [1, 1]);
  assert.equal(videoNormPoint(rect, 1280, 720, 10 + 320, 20 + 30), null);
  assert.equal(videoNormPoint(rect, 0, 720, 100, 100), null);
});

test('tapToFocus applies pointsOfInterest + single-shot, clamps coords, and locks after settle when requested', async () => {
  const f = fakes({ capabilities: ANDROID_CAPS, settings: { focusDistance: 12.5 } });
  await opened(f);

  const r1 = await f.cam.tapToFocus(-0.5, 1.4);
  assert.deepEqual(r1, { ok: true, supported: true, locked: false });
  assert.deepEqual(f.applied[0], { advanced: [{ pointsOfInterest: [{ x: 0, y: 1 }], focusMode: 'single-shot' }] });

  const r2 = await f.cam.tapToFocus(0.25, 0.75, { lockAfter: true });
  assert.deepEqual(r2, { ok: true, supported: true, locked: true });
  assert.deepEqual(f.applied[1], { advanced: [{ pointsOfInterest: [{ x: 0.25, y: 0.75 }], focusMode: 'single-shot' }] });
  // focusDistance 12.5 is clamped to max 10
  assert.deepEqual(f.applied[2], { advanced: [{ focusMode: 'manual', focusDistance: 10 }] });
  assert.equal(f.cam.capabilities().focusLocked, true);
});

test('tapToFocus cancellation: a second tap or stop() cancels the earlier pending lock transition', async () => {
  const waiters = [];
  const f = fakes({
    capabilities: ANDROID_CAPS,
    settings: { focusDistance: 1.5 },
    wait: () => new Promise(resolve => waiters.push(resolve)),
  });
  await opened(f);

  const tap1 = f.cam.tapToFocus(0.2, 0.2, { lockAfter: true });
  await new Promise(r => setTimeout(r));
  const tap2 = f.cam.tapToFocus(0.8, 0.8, { lockAfter: true });
  await new Promise(r => setTimeout(r));
  assert.equal(waiters.length, 2);

  // First waiter resolves after second tap superseded it: should NOT lock yet
  waiters[0]();
  await tap1;
  assert.equal(f.applied.filter(c => c.advanced[0].focusMode === 'manual').length, 0);

  // Second waiter resolves: locks once
  waiters[1]();
  await tap2;
  assert.equal(f.applied.filter(c => c.advanced[0].focusMode === 'manual').length, 1);

  // Now verify stop() cancels a pending lock transition
  const tap3 = f.cam.tapToFocus(0.5, 0.5, { lockAfter: true });
  await new Promise(r => setTimeout(r));
  f.cam.stop();
  waiters[2]();
  await tap3;
  assert.equal(f.applied.filter(c => c.advanced[0].focusMode === 'manual').length, 1);
  assert.equal(f.cam.capabilities().focusLocked, false);
});

test('setFocusLock toggles manual (with and without focusDistance) and continuous, preserving state on rejection', async () => {
  let failNext = false;
  const f = fakes({
    capabilities: { focusMode: ['continuous', 'manual'] },
    settings: {},
    applyConstraints: async () => {
      if (failNext) { failNext = false; throw Object.assign(new Error('nope'), { name: 'OverconstrainedError' }); }
    },
  });
  await opened(f);

  // Without focusDistance capability: omits focusDistance
  const on = await f.cam.setFocusLock(true);
  assert.deepEqual(on, { ok: true, supported: true, locked: true });
  assert.deepEqual(f.applied.at(-1), { advanced: [{ focusMode: 'manual' }] });

  // Rejection preserves focusLocked = true
  failNext = true;
  const failed = await f.cam.setFocusLock(false);
  assert.deepEqual(failed, { ok: false, supported: true, locked: true, reason: 'OverconstrainedError' });
  assert.equal(f.cam.capabilities().focusLocked, true);

  // Unlock switches back to continuous
  const off = await f.cam.setFocusLock(false);
  assert.deepEqual(off, { ok: true, supported: true, locked: false });
  assert.deepEqual(f.applied.at(-1), { advanced: [{ focusMode: 'continuous' }] });
});

test('setExposureLock toggles manual and continuous and no-ops when unsupported', async () => {
  const f = fakes({ capabilities: ANDROID_CAPS, settings: { exposureTime: 500 } });
  await opened(f);

  const on = await f.cam.setExposureLock(true);
  assert.deepEqual(on, { ok: true, supported: true, locked: true });
  assert.deepEqual(f.applied.at(-1), { advanced: [{ exposureMode: 'manual', exposureTime: 500 }] });

  const off = await f.cam.setExposureLock(false);
  assert.deepEqual(off, { ok: true, supported: true, locked: false });
  assert.deepEqual(f.applied.at(-1), { advanced: [{ exposureMode: 'continuous' }] });
});

test('unsupported browser (iOS Safari) gracefully no-ops without calling applyConstraints', async () => {
  const f = fakes({ capabilities: null });
  await opened(f);

  assert.equal(f.cam.capabilities().supported, false);
  assert.deepEqual(await f.cam.tapToFocus(0.5, 0.5), { ok: false, supported: false, reason: 'unsupported' });
  assert.deepEqual(await f.cam.setFocusLock(true), { ok: false, supported: false, locked: false, reason: 'unsupported' });
  assert.deepEqual(await f.cam.setExposureLock(true), { ok: false, supported: false, locked: false, reason: 'unsupported' });
  assert.equal(f.applied.length, 0);
});

test('start() auto-locks focus and exposure via holdPicture() and syncs capabilities()', async () => {
  const f = fakes({ capabilities: ANDROID_CAPS, settings: { focusDistance: 2.0, exposureTime: 1000 } });
  await watching(f);

  const c = f.cam.capabilities();
  assert.equal(c.focusLocked, true);
  assert.equal(c.exposureLocked, true);
  assert.ok(f.applied.some(a => a.advanced[0].focusMode === 'manual' && a.advanced[0].focusDistance === 2.0));
  assert.ok(f.applied.some(a => a.advanced[0].exposureMode === 'manual' && a.advanced[0].exposureTime === 1000));
  assert.ok(f.applied.some(a => a.advanced[0].whiteBalanceMode === 'manual'));
});

function fakeDom() {
  function makeEl(tag) {
    const classes = new Set();
    const listeners = {};
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      hidden: false,
      style: {},
      dataset: {},
      innerHTML: '',
      offsetWidth: 0,
      videoWidth: 1280,
      videoHeight: 720,
      children: [],
      classList: {
        add(...cs) { cs.forEach(c => classes.add(c)); },
        remove(...cs) { cs.forEach(c => classes.delete(c)); },
        toggle(c, on) { if (on) classes.add(c); else classes.delete(c); },
        contains(c) { return classes.has(c); },
      },
      addEventListener(n, fn) { (listeners[n] ||= []).push(fn); },
      dispatch(n, ev = {}) { for (const fn of listeners[n] || []) fn(ev); },
      appendChild(child) { this.children.push(child); return child; },
      closest() { return null; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 480 }),
      getContext: () => ({ clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {} }),
      querySelector(sel) { return this._slots?.[sel] || null; },
    };
    return el;
  }
  const body = makeEl('body');
  const doc = {
    body,
    querySelector: () => null,
    createElement(tag) {
      const el = makeEl(tag);
      const view = makeEl('div');
      const video = makeEl('video');
      const canvas = makeEl('canvas');
      const reticle = makeEl('div'); reticle.hidden = true;
      const optics = makeEl('div'); optics.hidden = true;
      const guide = makeEl('div'); guide.hidden = true;
      const say = makeEl('div');
      const pill = makeEl('div');
      const unlockBtn = makeEl('button');
      el._slots = {
        '.ps-view': view, video, canvas, '.ps-reticle': reticle, '.ps-optics': optics, '.ps-guide': guide, '.ps-say': say,
        '.mountlock-pill': pill, '[data-ml="unlock"]': unlockBtn,
      };
      return el;
    },
  };
  return doc;
}

test('createPhoneUi renders optics controls, toggles locks, shows reticle on aim tap, and calibrates on twenty tap', async () => {
  const doc = fakeDom();
  const state = { focusLocked: false, exposureLocked: false, taps: [], calibrated: [] };
  const fakeCam = {
    supported: () => true,
    watching: () => false,
    open: async () => {},
    start: async () => {},
    outline: async () => [],
    pause: () => {},
    stop: () => {},
    calibrate: async pt => { state.calibrated.push(pt); return { ok: false, reason: 'test' }; },
    capabilities: () => ({
      canTapFocus: true, canFocusLock: true, canExposureLock: true,
      focusLocked: state.focusLocked, exposureLocked: state.exposureLocked,
    }),
    tapToFocus: async (x, y) => { state.taps.push([x, y]); return { ok: true, supported: true, locked: state.focusLocked }; },
    setFocusLock: async on => { state.focusLocked = on; return { ok: true, supported: true, locked: on }; },
    setExposureLock: async on => { state.exposureLocked = on; return { ok: true, supported: true, locked: on }; },
  };
  const store = { get: () => null, set: () => {} };
  const ui = createPhoneUi({ store, doc, makeCam: () => fakeCam });
  ui.open();
  await new Promise(r => setTimeout(r));

  const sheet = doc.body.children[0];
  const optics = sheet.querySelector('.ps-optics');
  const canvas = sheet.querySelector('canvas');
  const reticle = sheet.querySelector('.ps-reticle');

  // In aim state, Focus lock and Exposure lock buttons render
  assert.equal(optics.hidden, false);
  assert.ok(optics.innerHTML.includes('data-ps="focus-lock"'));
  assert.ok(optics.innerHTML.includes('data-ps="exposure-lock"'));
  assert.ok(optics.innerHTML.includes('Tap the board preview to focus'));

  // Clicking focus-lock toggles focusLocked and updates aria-pressed
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'focus-lock' } }) } });
  await new Promise(r => setTimeout(r));
  assert.equal(state.focusLocked, true);
  assert.ok(optics.innerHTML.includes('aria-pressed="true"'));

  // Clicking exposure-lock toggles exposureLocked
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'exposure-lock' } }) } });
  await new Promise(r => setTimeout(r));
  assert.equal(state.exposureLocked, true);

  // Tapping canvas in aim state triggers tapToFocus and shows reticle
  sheet.dispatch('click', { target: canvas, clientX: 320, clientY: 240, closest: () => null });
  // wait microtask
  await new Promise(r => setTimeout(r));
  assert.deepEqual(state.taps, [[0.5, 0.5]]);
  assert.equal(reticle.hidden, false);
  assert.equal(reticle.style.left, '320px');
  assert.equal(reticle.style.top, '240px');

  // Switching to calibration (twenty): optics hidden, reticle hidden, tap calibrates instead of focusing
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'find' } }) } });
  assert.equal(optics.hidden, true);
  assert.equal(reticle.hidden, true);
  sheet.dispatch('click', { target: canvas, clientX: 320, clientY: 240, closest: () => null });
  await new Promise(r => setTimeout(r));
  assert.equal(state.taps.length, 1, 'tapToFocus must not fire in twenty state');
  assert.deepEqual(state.calibrated, [[640, 360]]);

  // Clean up timer on off
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'off' } }) } });
});

test('createPhoneUi shows honest unsupported-browser note when focus and exposure lock are unavailable', async () => {
  const doc = fakeDom();
  let tapped = false;
  const fakeCam = {
    supported: () => true,
    watching: () => false,
    open: async () => {},
    stop: () => {},
    capabilities: () => ({
      canTapFocus: false, canFocusLock: false, canExposureLock: false,
      focusLocked: false, exposureLocked: false,
    }),
    tapToFocus: async () => { tapped = true; return { ok: false, supported: false }; },
  };
  const ui = createPhoneUi({ store: { get: () => null, set: () => {} }, doc, makeCam: () => fakeCam });
  ui.open();
  await new Promise(r => setTimeout(r));

  const sheet = doc.body.children[0];
  const optics = sheet.querySelector('.ps-optics');
  const canvas = sheet.querySelector('canvas');
  const reticle = sheet.querySelector('.ps-reticle');

  assert.equal(optics.hidden, false);
  assert.ok(!optics.innerHTML.includes('data-ps="focus-lock"'));
  assert.ok(!optics.innerHTML.includes('data-ps="exposure-lock"'));
  assert.ok(optics.innerHTML.includes('Focus and exposure lock are not available in this browser.'));

  // Tapping canvas does nothing and never shows a fake reticle
  sheet.dispatch('click', { target: canvas, clientX: 320, clientY: 240, closest: () => null });
  await new Promise(r => setTimeout(r));
  assert.equal(tapped, false);
  assert.equal(reticle.hidden, true);
});

test('touch-vibration settle guard suppresses frames, discards shaken in-flight darts, and runs post-settle drift check', async () => {
  assert.equal(isTouchSettling(1499, 1500), true);
  assert.equal(isTouchSettling(1500, 1500), false);
  assert.equal(isTouchSettling(1501, 1500), false);

  const f = fakes();
  await watching(f);

  // Start an in-flight frame right before a screen tap
  f.tick(500);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 1);

  // User taps screen while frame is in flight (via capture pointerdown on doc)
  f.tick(100);
  f.doc.dispatch('pointerdown');
  assert.equal(f.cam.settling(), true);

  // In-flight frame returns a phantom dart AND darts: 1 — both must be ignored
  f.worker.answer('frame', { type: 'events', events: [{ type: 'dart', seg: 20, mult: 3 }], darts: 1 });
  await new Promise(r => setTimeout(r));
  assert.equal(f.events.length, 0, 'shaken in-flight frame must not emit phantom dart');

  // Inside the 1500ms settle window, tick() must not post frame or check
  f.tick(TOUCH_SETTLE_MS - 1);
  assert.equal(f.cam.settling(), true);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 1);
  assert.equal(f.posted.filter(p => p.cmd === 'check').length, 0);

  // Repeated touch extends settle window and never triggers unsettled
  f.doc.dispatch('touchstart');
  f.tick(TOUCH_SETTLE_MS);
  assert.equal(f.cam.settling(), false);
  assert.ok(!f.statuses.includes('unsettled'));

  // First tick after settle window runs a single drift check (proving darts was not poisoned to 1)
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'check').length, 1);
  f.worker.answer('check', { type: 'checked', ok: true, status: 'ok' });
  await new Promise(r => setTimeout(r));

  // Subsequent tick posts a normal frame (no second check)
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'check').length, 1);
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 2);
});

test('Screen Wake Lock acquires on start, clears on OS release, re-acquires on visibility/touch, and releases on stop', async () => {
  const f = fakes();
  await watching(f);
  await new Promise(r => setTimeout(r));
  assert.equal(f.cam.wakeLocked(), true);
  assert.equal(f.wakeStats.requests, 1);

  // OS releases wake lock -> wakeLocked() becomes false
  f.wakeStats.current.triggerRelease();
  assert.equal(f.cam.wakeLocked(), false);

  // Touch opportunistically re-acquires wake lock
  f.cam.noteTouch();
  await new Promise(r => setTimeout(r));
  assert.equal(f.cam.wakeLocked(), true);
  assert.equal(f.wakeStats.requests, 2);

  // Page hidden releases lock; visible re-acquires it
  f.doc.visibilityState = 'hidden'; f.doc.dispatch('visibilitychange');
  assert.equal(f.cam.wakeLocked(), false);
  f.doc.visibilityState = 'visible'; f.doc.dispatch('visibilitychange');
  await new Promise(r => setTimeout(r));
  assert.equal(f.cam.wakeLocked(), true);
  assert.equal(f.wakeStats.requests, 3);

  // Stop releases lock
  f.cam.stop();
  assert.equal(f.cam.wakeLocked(), false);
  assert.ok(f.wakeStats.releases >= 2);
});

test('anchor drift shift pauses scoring, auto-realigns on calm empty board, and resumes watching', async () => {
  const f = fakes();
  await watching(f);

  // Establish a 'still' frame so DRIFT_CHECK_MS (5s) cadence activates
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'still' }], darts: 0 });
  await new Promise(r => setTimeout(r));

  // After DRIFT_CHECK_MS, check runs and reports 'shifted'
  f.tick(DRIFT_CHECK_MS);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'check').length, 1);
  f.worker.answer('check', { type: 'checked', ok: false, status: 'shifted', shift_mm: 9.2, rotation_deg: 0.4 });
  await new Promise(r => setTimeout(r));

  assert.equal(f.statuses.at(-1), 'realigning');
  assert.equal(f.cam.watching(), false);

  // Before REALIGN_WAIT_MS, tick() posts neither frame nor realign
  f.tick(REALIGN_WAIT_MS - 1);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'frame').length, 1);
  assert.equal(f.posted.filter(p => p.cmd === 'realign').length, 0);

  // After REALIGN_WAIT_MS, realign runs and recovers
  f.tick(1);
  f.cam.tick();
  assert.equal(f.posted.filter(p => p.cmd === 'realign').length, 1);
  const newCal = { size: [1280, 720], anchor: 'new-anchor' };
  const newLines = [[[10, 20], [30, 40]]];
  f.worker.answer('realign', { type: 'realigned', result: { ok: true, calibration: newCal, lines: newLines } });
  await new Promise(r => setTimeout(r));

  assert.equal(f.statuses.at(-1), 'watching');
  assert.equal(f.cam.watching(), true);
  assert.equal(f.realigned.length, 1);
  assert.deepEqual(f.realigned[0], { calibration: newCal, lines: newLines });
});

test('auto-realign falls back to knocked after MAX_REALIGN_TRIES failures, and lifecycle calls reset realigning', async () => {
  const f = fakes();
  await watching(f);
  f.cam.tick();
  f.worker.answer('frame', { type: 'events', events: [{ type: 'still' }], darts: 0 });
  await new Promise(r => setTimeout(r));
  f.tick(DRIFT_CHECK_MS);
  f.cam.tick();
  f.worker.answer('check', { type: 'checked', ok: false, status: 'shifted', shift_mm: 12, rotation_deg: 0.9 });
  await new Promise(r => setTimeout(r));
  assert.equal(f.statuses.at(-1), 'realigning');

  for (let i = 0; i < MAX_REALIGN_TRIES; i++) {
    f.tick(REALIGN_WAIT_MS);
    f.cam.tick();
    f.worker.answer('realign', { type: 'realigned', result: { ok: false, reason: 'obstructed' } });
    await new Promise(r => setTimeout(r));
  }
  assert.equal(f.statuses.at(-1), 'knocked');
  assert.equal(f.cam.watching(), false);

  // Verify pause() / stop() / lost() / died() cleanly abort realigning
  for (const abort of ['pause', 'stop', 'lost', 'died']) {
    const g = fakes();
    await watching(g);
    g.cam.tick();
    g.worker.answer('frame', { type: 'events', events: [{ type: 'still' }], darts: 0 });
    await new Promise(r => setTimeout(r));
    g.tick(DRIFT_CHECK_MS);
    g.cam.tick();
    g.worker.answer('check', { type: 'checked', ok: false, status: 'shifted', shift_mm: 8, rotation_deg: 0.2 });
    await new Promise(r => setTimeout(r));
    assert.equal(g.statuses.at(-1), 'realigning');

    if (abort === 'pause') g.cam.pause();
    else if (abort === 'stop') g.cam.stop();
    else if (abort === 'lost') g.track.dispatch('ended');
    else if (abort === 'died') g.worker.onerror({ message: 'oom' });

    g.tick(REALIGN_WAIT_MS * 2);
    g.cam.tick();
    assert.equal(g.posted.filter(p => p.cmd === 'realign').length, 0, `${abort} must stop realign posts`);
  }
});

test('createPhoneUi Mount Lock blocks accidental taps until long-press and shows non-blocking shift banner', async () => {
  assert.equal(MOUNT_UNLOCK_MS, 1200);
  const doc = fakeDom();
  let camOpts = null;
  let stored = { calibration: { size: [1280, 720], anchor: 'orig-anchor' } };
  const startedCals = [];
  const fakeCam = {
    supported: () => true,
    watching: () => true,
    open: async () => {},
    start: async cal => { startedCals.push(cal); },
    outline: async () => [[[0, 0], [1, 1]]],
    pause: () => {},
    stop: () => {},
    capabilities: () => ({
      canTapFocus: false, canFocusLock: false, canExposureLock: false,
      focusLocked: false, exposureLocked: false,
    }),
  };
  const store = { get: () => stored, set: (_k, v) => { stored = v; } };
  const ui = createPhoneUi({
    store, doc, mountUnlockMs: 40,
    makeCam: opts => { camOpts = opts; return fakeCam; },
  });
  ui.open();
  await new Promise(r => setTimeout(r));

  const sheet = doc.body.children[0];
  const optics = sheet.querySelector('.ps-optics');
  assert.ok(optics.innerHTML.includes('data-ps="mount-lock"'), 'Mount lock available even when focus/exposure lock unsupported');

  // Enable Mount lock: tucks sheet and shows .mountlock overlay
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'mount-lock' } }) } });
  assert.equal(ui.mountLocked(), true);
  assert.equal(sheet.classList.contains('tucked'), true);
  const lockEl = doc.body.children.find(c => c.className === 'mountlock');
  assert.ok(lockEl && !lockEl.hidden);

  // Accidental tap outside unlock button is prevented and does not unlock
  let prevented = false, stopped = false;
  lockEl.dispatch('click', {
    target: { closest: () => null },
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
  });
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(ui.mountLocked(), true);

  // contextmenu is prevented on mobile long-press
  let ctxPrevented = false;
  lockEl.dispatch('contextmenu', { preventDefault() { ctxPrevented = true; } });
  assert.equal(ctxPrevented, true);

  // Short press on unlock button does NOT unlock (even with duplicate touchstart + pointerdown)
  const unlockTarget = { closest: sel => sel === '[data-ml="unlock"]' ? {} : null };
  lockEl.dispatch('touchstart', { target: unlockTarget, preventDefault() {}, stopPropagation() {} });
  lockEl.dispatch('pointerdown', { target: unlockTarget, preventDefault() {}, stopPropagation() {} });
  await new Promise(r => setTimeout(r, 15));
  lockEl.dispatch('pointerup', { target: unlockTarget });
  await new Promise(r => setTimeout(r, 50));
  assert.equal(ui.mountLocked(), true, 'short press must not unlock');

  // Holding for mountUnlockMs unlocks and hides .mountlock
  lockEl.dispatch('pointerdown', { target: unlockTarget, preventDefault() {}, stopPropagation() {} });
  await new Promise(r => setTimeout(r, 60));
  assert.equal(ui.mountLocked(), false);
  assert.equal(lockEl.hidden, true);

  // Re-enable Mount lock, then trigger 'realigning': non-blocking top banner appears without opening sheet
  ui.setMountLock(true);
  assert.equal(ui.mountLocked(), true);
  camOpts.onStatus('realigning', { shift_mm: 9.2, rotation_deg: 0.4 });
  assert.equal(sheet.classList.contains('tucked'), true, 'realigning must not force-open full-screen sheet');
  assert.equal(ui.scoring(), false);
  assert.ok(ui.statusText().includes('Beta') && ui.statusText().includes('realigning'));
  const banner = doc.body.children.find(c => c.className === 'shiftbanner');
  assert.ok(banner && !banner.hidden);
  assert.ok(banner.innerHTML.includes('Phone moved — realigning…'));
  assert.ok(banner.innerHTML.includes('Re-lineup'));

  // Opening sheet hides banner; tucking restores it while still realigning
  ui.open();
  assert.equal(banner.hidden, true);
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'close' } }) } });
  assert.equal(banner.hidden, false);

  // Auto-realign recovery updates persisted + in-memory calibration, hides banner, and restores scoring
  const nextCal = { size: [1280, 720], anchor: 'realigned-anchor' };
  camOpts.onRealigned({ calibration: nextCal, lines: [[[2, 3], [4, 5]]] });
  camOpts.onStatus('watching');
  assert.equal(ui.scoring(), true);
  assert.equal(banner.hidden, true);
  assert.deepEqual(stored.calibration, nextCal);

  // Verify in-memory calibration was updated: enter twenty then cancel ('aim') restarts with nextCal
  camOpts.onStatus('knocked');
  assert.equal(banner.hidden, false);
  banner.dispatch('click', { target: { closest: () => ({ dataset: { sb: 'relineup' } }) } });
  assert.equal(ui.mountLocked(), false, 'Re-lineup must release Mount Lock');
  assert.equal(sheet.classList.contains('tucked'), false);
  assert.equal(sheet.classList.contains('tapping'), true);
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'aim' } }) } });
  await new Promise(r => setTimeout(r));
  assert.deepEqual(startedCals.at(-1), nextCal, 'in-memory calibration must reflect realigned calibration');

  // Clean up
  sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps: 'off' } }) } });
});

test('createPhoneUi renders collapsible mount setup guide with Beta label and hands-free tips', async () => {
  const doc = fakeDom();
  let camOpts = null;
  let calResult = { ok: false, reason: 'too dark' };
  const fakeCam = {
    supported: () => true,
    watching: () => false,
    open: async () => {},
    start: async () => {},
    outline: async () => [],
    pause: () => {},
    stop: () => {},
    calibrate: async () => calResult,
    capabilities: () => ({
      canTapFocus: false, canFocusLock: false, canExposureLock: false,
      focusLocked: false, exposureLocked: false,
    }),
  };
  const ui = createPhoneUi({
    store: { get: () => null, set: () => {} },
    doc,
    makeCam: opts => { camOpts = opts; return fakeCam; },
  });
  ui.open();
  await new Promise(r => setTimeout(r));

  const sheet = doc.body.children[0];
  const guide = sheet.querySelector('.ps-guide');
  const canvas = sheet.querySelector('canvas');
  const clickPs = ps => sheet.dispatch('click', { target: { closest: () => ({ dataset: { ps } }) } });

  // Visible and collapsed by default in aim state (even when optics are unsupported)
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));
  assert.ok(guide.innerHTML.includes('Mount & setup tips'));
  assert.ok(guide.innerHTML.includes('<div class="ps-guide-body" hidden>'));

  // Clicking toggle expands guide with Beta label and mount/lighting/lock/hands-free tips
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="true"'));
  assert.ok(guide.innerHTML.includes('Hide setup tips'));
  assert.ok(guide.innerHTML.includes('<div class="ps-guide-body">'));
  assert.ok(guide.innerHTML.includes('<span class="beta">Beta</span>'));
  assert.ok(guide.innerHTML.includes('Mount & angle:'));
  assert.ok(guide.innerHTML.includes('Lighting:'));
  assert.ok(guide.innerHTML.includes('Lock it in:'));
  assert.ok(guide.innerHTML.includes('Stay hands-free:'));
  assert.ok(guide.innerHTML.includes('TV view'));

  // Clicking toggle again collapses it back
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));
  assert.ok(guide.innerHTML.includes('Mount & setup tips'));
  assert.ok(guide.innerHTML.includes('<div class="ps-guide-body" hidden>'));

  // Expand, then close (tuck) -> reopening starts collapsed
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="true"'));
  clickPs('close');
  ui.open();
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));

  // Expand, then enter twenty (find) -> guide hides and resets to collapsed
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="true"'));
  clickPs('find');
  assert.equal(guide.hidden, true);
  assert.equal(guide.innerHTML, '');

  // Failed calibration state shows guide collapsed
  sheet.dispatch('click', { target: canvas, clientX: 320, clientY: 240, closest: () => null });
  await new Promise(r => setTimeout(r));
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));

  // Check state shows guide collapsed
  calResult = { ok: true, calibration: { size: [1280, 720], anchor: 'a' }, checks: [{ kind: 'dark', text: 'Too dark' }] };
  clickPs('find');
  assert.equal(guide.hidden, true);
  sheet.dispatch('click', { target: canvas, clientX: 320, clientY: 240, closest: () => null });
  await new Promise(r => setTimeout(r));
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));

  // Watching, unsettled, knocked show guide; realigning hides it and resets open state
  clickPs('use');
  await new Promise(r => setTimeout(r));
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));

  camOpts.onStatus('unsettled');
  assert.equal(guide.hidden, false);
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="true"'));

  camOpts.onStatus('realigning');
  assert.equal(guide.hidden, true);

  camOpts.onStatus('knocked');
  assert.equal(guide.hidden, false);
  assert.ok(guide.innerHTML.includes('aria-expanded="false"'));

  // Turning off hides and resets guide
  clickPs('guide');
  assert.ok(guide.innerHTML.includes('aria-expanded="true"'));
  clickPs('off');
  assert.equal(guide.hidden, true);
  assert.equal(guide.innerHTML, '');
});
