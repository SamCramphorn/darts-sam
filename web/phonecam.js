// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Scoring with this phone's own camera (Beta). The camera's pictures go to a
// worker running the same Python vision code as the cameras' computer
// (vision-worker.js, server/phonevision.py), and what it sees comes back as
// the events /ws sends: dart, takeout, removed. Nothing leaves the phone.
//
// Browsers only give a page the camera over https (or on localhost).

const WIDTH = 1280;          // px across the picture the vision code is given
const EVERY_MS = 125;        // at most 8 pictures a second: enough, and kinder to the battery
export const SETTLE_MS = 10_000;       // no still picture for this long: something keeps it moving
export const TOUCH_SETTLE_MS = 1500;   // suppress frame diffs after any screen tap on a mounted phone
export const DRIFT_CHECK_MS = 5_000;   // calm-board anchor drift check interval
export const REALIGN_WAIT_MS = 1_000;  // wait for calm board before each auto-realign try
export const MAX_REALIGN_TRIES = 3;    // give up and ask for manual Re-lineup after this many tries
const CHECK_MS = 60_000;     // fallback interval when no 'still' has been seen yet

export function isTouchSettling(nowMs, settleUntilMs) {
  return nowMs < settleUntilMs;
}

const clamp01 = v => Math.min(1, Math.max(0, v));

function rangeOf(r) {
  if (!r || typeof r !== 'object' || !Number.isFinite(r.min) || !Number.isFinite(r.max)) return null;
  return { min: r.min, max: r.max, step: Number.isFinite(r.step) ? r.step : 0 };
}

function clampRange(v, range) {
  if (!Number.isFinite(v)) return null;
  if (!range) return v;
  return Math.min(range.max, Math.max(range.min, v));
}

// Inspect what focus/exposure controls this browser's video track actually
// exposes (Android Chrome exposes focusMode/focusDistance/exposureMode/pointsOfInterest;
// iOS Safari typically exposes none). Never throws.
export function probeCapabilities(track) {
  let can = {};
  try { can = track?.getCapabilities?.() || {}; } catch { can = {}; }
  const focusModes = Array.isArray(can.focusMode) ? [...can.focusMode] : [];
  const exposureModes = Array.isArray(can.exposureMode) ? [...can.exposureMode] : [];
  const wbModes = Array.isArray(can.whiteBalanceMode) ? [...can.whiteBalanceMode] : [];
  const focusDistance = rangeOf(can.focusDistance);
  const exposureTime = rangeOf(can.exposureTime);
  const pointsOfInterest = Boolean(can.pointsOfInterest);
  const canTapFocus = pointsOfInterest || focusModes.includes('single-shot');
  const canFocusLock = focusModes.includes('manual');
  const canExposureLock = exposureModes.includes('manual');
  const canContinuousFocus = focusModes.includes('continuous');
  const canContinuousExposure = exposureModes.includes('continuous');
  return {
    focusModes,
    exposureModes,
    wbModes,
    focusDistance,
    exposureTime,
    pointsOfInterest,
    canTapFocus,
    canFocusLock,
    canExposureLock,
    canContinuousFocus,
    canContinuousExposure,
    supported: canTapFocus || canFocusLock || canExposureLock,
  };
}

// The picture has been moving for too long (autofocus hunting, a flickering light).
export function settleState(nowMs, lastStillMs) {
  return nowMs - lastStillMs > SETTLE_MS ? 'unsettled' : 'watching';
}

// Where a tap on the shown picture (object-fit: contain) is in the camera's
// own picture, in its pixels; null on the bars beside it.
export function videoPoint(rect, vw, vh, clientX, clientY) {
  const scale = Math.min(rect.width / vw, rect.height / vh);
  const left = rect.left + (rect.width - vw * scale) / 2, top = rect.top + (rect.height - vh * scale) / 2;
  const x = (clientX - left) / scale, y = (clientY - top) / scale;
  if (x < 0 || y < 0 || x > vw || y > vh) return null;
  return [Math.round(x), Math.round(y)];
}

// Where a tap on the shown picture (object-fit: contain) is in normalised
// [0..1, 0..1] camera coordinates; null on the letterbox bars beside it.
export function videoNormPoint(rect, vw, vh, clientX, clientY) {
  if (!vw || !vh) return null;
  const pt = videoPoint(rect, vw, vh, clientX, clientY);
  if (!pt) return null;
  return [clamp01(pt[0] / vw), clamp01(pt[1] / vh)];
}

// The other way: where a point in the camera's picture shows on screen.
export function screenPoint(rect, vw, vh, x, y) {
  const scale = Math.min(rect.width / vw, rect.height / vh);
  const left = rect.left + (rect.width - vw * scale) / 2, top = rect.top + (rect.height - vh * scale) / 2;
  return [left + x * scale, top + y * scale];
}

function canvasGrab(video) {
  let canvas, ctx;
  return () => {
    if (!video?.videoWidth) return null;
    const w = WIDTH, h = Math.round(video.videoHeight * WIDTH / video.videoWidth);
    if (!canvas) {
      // OffscreenCanvas on the page itself needs iOS 16.4 or later; a plain canvas does the same job.
      canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(globalThis.document.createElement('canvas'), { width: w, height: h });
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.drawImage(video, 0, 0, w, h);
    return { frame: ctx.getImageData(0, 0, w, h).data.buffer, w, h };
  };
}

// onEvent(ev): a dart, takeout or removed. onStatus(status, detail): one of
// loading (detail {step, of}), no-camera, denied, busy (another app has the
// camera), watching, unsettled, knocked, lost (the camera stopped), error
// (detail {reason}), stopped. The rest are stand-ins for the browser, for the tests.
export function createPhoneCam({
  onEvent = () => {}, onStatus = () => {}, onRealigned = () => {},
  nav = globalThis.navigator, doc = globalThis.document, secure = globalThis.isSecureContext,
  worker = () => new Worker(new URL('./vision-worker.js', import.meta.url), { type: 'module' }),
  now = () => Date.now(), grab = null, schedule = f => setTimeout(f, EVERY_MS),
  focusSettleMs = 600, wait = ms => new Promise(r => setTimeout(r, ms)),
  touchSettleMs = TOUCH_SETTLE_MS, realignWaitMs = REALIGN_WAIT_MS, maxRealignTries = MAX_REALIGN_TRIES,
} = {}) {
  let w = null, stream = null, video = null, grabber = grab, lock = null;
  let watching = false, realigning = false, busy = false, status = '', lastStill = 0, lastCheck = 0, darts = 0, seq = 0;
  let loaded = false, looping = false, hasStill = false, realignTries = 0, lastRealignAt = -Infinity;
  let settleUntil = 0, lastTouchAt = -Infinity, touchCheckPending = false;
  let caps = probeCapabilities(null), focusLocked = false, exposureLocked = false, focusSeq = 0;
  const pending = new Map();
  const active = () => watching || realigning;

  const say = (s, detail) => { if (s !== status || detail) { status = s; onStatus(s, detail); } };

  function call(cmd, data = {}, transfer = []) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      if (!w) return reject(new Error('The vision code has stopped.'));
      pending.set(id, { resolve, reject });
      w.postMessage({ id, cmd, ...data }, transfer);
    });
  }
  function answer(m) {
    if (m.type === 'progress') return say('loading', { step: m.step, of: m.of });
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message)); else p.resolve(m);
  }

  // The worker died (out of memory, or its files couldn't be loaded): say so,
  // rather than wait for answers that will never come. open() starts another.
  function died(e) {
    e?.preventDefault?.();
    const err = new Error(e?.message || 'The vision code stopped.');
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    w = null; loaded = false; watching = false; realigning = false; realignTries = 0; busy = false;
    say('error', { reason: err.message });
  }

  // The camera itself stopped (the phone took it back while the app was in the background).
  function lost() {
    if (!active()) return;
    watching = false;
    realigning = false;
    realignTries = 0;
    say('lost');
  }

  async function wake() {
    try {
      const sentinel = await nav?.wakeLock?.request?.('screen');
      lock = sentinel || null;
      lock?.addEventListener?.('release', () => { if (lock === sentinel) lock = null; });
    } catch { lock = null; }
  }

  function noteTouch() {
    if (!active()) return;
    const t = now();
    lastTouchAt = t;
    settleUntil = Math.max(settleUntil, t + touchSettleMs);
    lastStill = Math.max(lastStill, settleUntil);
    touchCheckPending = true;
    if (!lock) wake();
  }

  function liveTrack() {
    const t = stream?.getVideoTracks?.()[0];
    return t && t.readyState !== 'ended' ? t : null;
  }

  async function setFocusLock(on) {
    const want = Boolean(on);
    if (!caps.canFocusLock) return { ok: false, supported: false, locked: false, reason: 'unsupported' };
    const track = liveTrack();
    if (!track) return { ok: false, supported: true, locked: focusLocked, reason: 'no-track' };
    if (want) {
      let s = {};
      try { s = track.getSettings?.() || {}; } catch {}
      const constraint = { focusMode: 'manual' };
      if (caps.focusDistance && Number.isFinite(s.focusDistance)) {
        constraint.focusDistance = clampRange(s.focusDistance, caps.focusDistance);
      }
      try {
        await track.applyConstraints({ advanced: [constraint] });
        focusLocked = true;
        return { ok: true, supported: true, locked: true };
      } catch (err) {
        return { ok: false, supported: true, locked: focusLocked, reason: err?.name || 'failed' };
      }
    }
    focusSeq++;
    if (caps.canContinuousFocus) {
      try {
        await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        focusLocked = false;
        return { ok: true, supported: true, locked: false };
      } catch (err) {
        return { ok: false, supported: true, locked: focusLocked, reason: err?.name || 'failed' };
      }
    }
    focusLocked = false;
    return { ok: true, supported: true, locked: false };
  }

  async function setExposureLock(on) {
    const want = Boolean(on);
    if (!caps.canExposureLock) return { ok: false, supported: false, locked: false, reason: 'unsupported' };
    const track = liveTrack();
    if (!track) return { ok: false, supported: true, locked: exposureLocked, reason: 'no-track' };
    if (want) {
      let s = {};
      try { s = track.getSettings?.() || {}; } catch {}
      const constraint = { exposureMode: 'manual' };
      if (caps.exposureTime && Number.isFinite(s.exposureTime)) {
        constraint.exposureTime = clampRange(s.exposureTime, caps.exposureTime);
      }
      try {
        await track.applyConstraints({ advanced: [constraint] });
        exposureLocked = true;
        return { ok: true, supported: true, locked: true };
      } catch (err) {
        return { ok: false, supported: true, locked: exposureLocked, reason: err?.name || 'failed' };
      }
    }
    if (caps.canContinuousExposure) {
      try {
        await track.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] });
        exposureLocked = false;
        return { ok: true, supported: true, locked: false };
      } catch (err) {
        return { ok: false, supported: true, locked: exposureLocked, reason: err?.name || 'failed' };
      }
    }
    exposureLocked = false;
    return { ok: true, supported: true, locked: false };
  }

  async function tapToFocus(nx, ny, { lockAfter } = {}) {
    if (!caps.canTapFocus) return { ok: false, supported: false, reason: 'unsupported' };
    const track = liveTrack();
    if (!track || !Number.isFinite(nx) || !Number.isFinite(ny)) {
      return { ok: false, supported: true, reason: !track ? 'no-track' : 'invalid' };
    }
    const x = clamp01(nx), y = clamp01(ny);
    const mySeq = ++focusSeq;
    const constraint = {};
    if (caps.pointsOfInterest) constraint.pointsOfInterest = [{ x, y }];
    if (caps.focusModes.includes('single-shot')) constraint.focusMode = 'single-shot';
    else if (caps.canContinuousFocus) constraint.focusMode = 'continuous';
    try {
      await track.applyConstraints({ advanced: [constraint] });
    } catch (err) {
      return { ok: false, supported: true, reason: err?.name || 'failed' };
    }
    if ((lockAfter ?? focusLocked) && caps.canFocusLock) {
      await wait(focusSettleMs);
      if (mySeq === focusSeq && liveTrack() === track) await setFocusLock(true);
    }
    return { ok: true, supported: true, locked: focusLocked };
  }

  // Auto exposure and focus keep changing the picture, which looks like
  // movement. Once the board is found, hold them where they are, where the
  // browser lets a page.
  async function holdPicture() {
    if (caps.canFocusLock) await setFocusLock(true);
    if (caps.canExposureLock) await setExposureLock(true);
    const track = liveTrack();
    if (track && caps.wbModes.includes('manual')) {
      await track.applyConstraints({ advanced: [{ whiteBalanceMode: 'manual' }] }).catch(() => {});
    }
  }

  function onFrame(m, shotAt) {
    const t = now();
    if (!watching || lastTouchAt >= shotAt || isTouchSettling(t, settleUntil)) return;
    const before = darts;
    for (const ev of m.events || []) {
      lastStill = t;
      if (ev.type === 'still') { hasStill = true; continue; }
      if (ev.type === 'dart') darts++;
      else if (ev.type === 'removed') darts = Math.max(0, darts - 1);
      else if (ev.type === 'takeout') darts = 0;
      onEvent(ev);
    }
    // The tracker's own count wins: it can start again by itself without saying so.
    if (typeof m.darts === 'number') darts = m.darts;
    if (before > 0 && darts === 0) lastCheck = -Infinity;  // the board just emptied: look at once whether the phone moved
    if (watching) say(settleState(t, lastStill));
  }

  function tick() {
    if (!active() || busy || doc?.visibilityState === 'hidden') return;
    const t = now();
    if (isTouchSettling(t, settleUntil)) return;
    if (realigning) {
      if (t - lastRealignAt < realignWaitMs) return;
      const shot = grabber();
      if (!shot) return;
      busy = true;
      const failRealign = () => {
        if (!realigning) return;
        realignTries++;
        lastRealignAt = now();
        if (realignTries >= maxRealignTries) {
          watching = false;
          realigning = false;
          say('knocked');
        }
      };
      call('realign', shot, [shot.frame]).then(m => {
        if (!realigning) return;
        if (m.result?.ok) {
          realigning = false;
          realignTries = 0;
          watching = true;
          darts = 0;
          hasStill = false;
          lastStill = lastCheck = now();
          onRealigned({ calibration: m.result.calibration, lines: m.result.lines });
          say('watching');
        } else {
          failRealign();
        }
      }).catch(failRealign).finally(() => { busy = false; });
      return;
    }
    const shot = grabber();
    if (!shot) return;
    busy = true;
    const dueTouch = darts === 0 && touchCheckPending;
    const dueDrift = darts === 0 && (t - lastCheck > CHECK_MS || (hasStill && t - lastCheck >= DRIFT_CHECK_MS));
    if (dueTouch || dueDrift) {
      touchCheckPending = false;
      lastCheck = t;
      call('check', shot, [shot.frame]).then(m => {
        if (!watching) return;
        if (m.ok === false && m.status === 'shifted') {
          watching = false;
          realigning = true;
          realignTries = 0;
          lastRealignAt = now();
          say('realigning', { shift_mm: m.shift_mm, rotation_deg: m.rotation_deg });
        } else if (m.ok === false) {
          watching = false;
          realigning = false;
          say('knocked');
        }
      }).catch(() => {}).finally(() => { busy = false; });
      return;
    }
    const shotAt = t;
    call('frame', shot, [shot.frame]).then(m => onFrame(m, shotAt)).catch(() => {}).finally(() => { busy = false; });
  }

  // One loop at a time, however often start() is called; it ends when active() stops.
  function loop() {
    if (!active()) { looping = false; return; }
    try { tick(); } finally { schedule(loop); }
  }
  function startLoop() {
    if (looping) return;
    looping = true;
    schedule(loop);
  }

  const onTouch = () => noteTouch();
  doc?.addEventListener?.('pointerdown', onTouch, { capture: true, passive: true });
  doc?.addEventListener?.('touchstart', onTouch, { capture: true, passive: true });

  doc?.addEventListener?.('visibilitychange', () => {
    if (!active()) return;
    if (doc.visibilityState === 'hidden') { lock?.release?.().catch?.(() => {}); lock = null; return; }
    const track = stream?.getVideoTracks?.()[0];
    if (!track || track.readyState === 'ended') return lost();
    if (realigning) {
      lastRealignAt = now();
      wake();
      return;
    }
    // The camera stopped while hidden; the board may have changed meanwhile.
    lastStill = lastCheck = now();
    darts = 0;
    call('restart').catch(() => {});
    wake();
  });

  return {
    supported: () => !!(secure && nav?.mediaDevices?.getUserMedia),

    // Ask for the back camera and show it in `videoEl`, then load the vision
    // code (about 27 MB the first time, kept for next time).
    async open(videoEl) {
      video = videoEl;
      for (const t of stream?.getTracks?.() || []) t.stop();  // trying again: let go of the last one first
      try {
        stream = await nav.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch (e) {
        say(e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : e?.name === 'NotReadableError' ? 'busy' : 'no-camera');
        throw e;
      }
      const track = stream.getVideoTracks?.()[0];
      track?.addEventListener?.('ended', lost);
      caps = probeCapabilities(track);
      focusLocked = false;
      exposureLocked = false;
      focusSeq++;
      if (video) { video.srcObject = stream; video.muted = true; video.playsInline = true; await video.play?.(); }
      grabber ||= canvasGrab(video);
      if (!w) {
        w = worker();
        w.onmessage = e => answer(e.data);
        w.onerror = died;
        w.onmessageerror = died;
      }
      if (!loaded) {
        say('loading', { step: 0, of: 3 });
        await call('load');
        loaded = true;
      }
    },

    // Find the board in the picture now. twenty: [x, y] in the camera's
    // picture (see videoPoint), anywhere in the 20.
    async calibrate(twenty) {
      const shot = grabber();
      if (!shot) return { ok: false, reason: 'The camera has no picture yet.' };
      const scale = shot.w / (video?.videoWidth || shot.w);
      const m = await call('calibrate', { ...shot, twenty: twenty && twenty.map(v => v * scale) }, [shot.frame]);
      return m.result;
    },

    // Where the found board's rings and wires are in the pictures the vision
    // code is given (the calibration's own size), to draw over the picture.
    async outline(calibration) {
      return (await call('outline', { calibration })).lines;
    },

    // A problem report of what it saw: {id, zip}, packed as the site takes them.
    async report(app, expected) {
      const m = await call('report', { app, expected });
      return { id: m.reportId, zip: m.zip };
    },

    async start(calibration) {
      await call('start', { calibration });
      await holdPicture();
      watching = true;
      realigning = false;
      realignTries = 0;
      hasStill = false;
      darts = 0;
      settleUntil = 0;
      lastTouchAt = -Infinity;
      touchCheckPending = false;
      lastStill = lastCheck = now();
      say('watching');
      wake();
      startLoop();
    },

    // Stop scoring for a moment (while the board is found again), keeping the camera.
    pause() {
      watching = false;
      realigning = false;
      realignTries = 0;
      settleUntil = 0;
      lastTouchAt = -Infinity;
      touchCheckPending = false;
    },

    stop() {
      watching = false;
      realigning = false;
      realignTries = 0;
      settleUntil = 0;
      lastTouchAt = -Infinity;
      touchCheckPending = false;
      focusSeq++;
      for (const t of stream?.getTracks?.() || []) t.stop();
      stream = null;
      caps = probeCapabilities(null);
      focusLocked = false;
      exposureLocked = false;
      if (video) video.srcObject = null;
      lock?.release?.().catch?.(() => {});
      lock = null;
      if (w) call('stop').catch(() => {});
      say('stopped');
    },

    capabilities: () => ({ ...caps, focusLocked, exposureLocked }),
    tapToFocus,
    setFocusLock,
    setExposureLock,
    noteTouch,
    settling: () => isTouchSettling(now(), settleUntil),
    wakeLocked: () => Boolean(lock),
    tick,
    watching: () => watching,
  };
}
