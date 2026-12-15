// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/camhealth.test.mjs
// Unit tests for camera diagnostics, swap warnings, and manual 4-point nudge in web/screens/cameras.js.
import test from 'node:test';
import assert from 'node:assert/strict';

const kept = new Map();
const $app = { innerHTML: '', scrollTop: 0, addEventListener() {}, querySelectorAll: () => [], querySelector: () => null };
Object.assign(globalThis, {
  window: globalThis,
  addEventListener() {},
  scrollTo() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  location: { host: '', hash: '#/', protocol: 'http:' },
  localStorage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } },
  history: { state: null, pushState() {}, replaceState() {}, go() {}, back() {} },
  document: {
    getElementById: id => (id === 'app' ? $app : null),
    querySelector: sel => (sel === '.home-body' || sel === '.page' ? { scrollTop: 0 } : null),
    querySelectorAll: () => [],
    addEventListener() {},
    documentElement: { scrollTop: 0, classList: { toggle() {}, add() {}, remove() {} } },
    body: { scrollTop: 0, classList: { toggle() {}, add() {}, remove() {} } },
    hidden: false,
    activeElement: null,
  },
  fetch: async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => '' }),
  setInterval: () => 0,
  setTimeout: () => 0,
  clearTimeout: () => {},
});
globalThis.navigator ??= {};

const {
  camDiagStrip, camHealthPanel, camScreen, calibTap, cameraKnocked, cameraLineup, cameraLineupDone,
  knocked, knockedBanner, nudgeCalibPoint, selectCalibPoint, swapBanner,
  syncKnocked, undoCalibPoint, alertKnock, knockAlert, knockFlashing,
} = await import('../web/screens/cameras.js');

function resetState() {
  camScreen.calib = {};
  camScreen.calibSel = null;
  camScreen.autoCal = null;
  knocked.flags = {};
  knocked.hidden = {};
  knocked.busy = null;
  knocked.auto = null;
  knocked.found = false;
  knocked.note = '';
  knocked.failed = false;
  knocked.alerted = {};
  knocked.flashUntil = 0;
  knockAlert.on = null;
}

test('manual calibration: nudgeCalibPoint moves selected point, updates fx/fy, and clamps to bounds', () => {
  resetState();
  camScreen.calib[0] = [
    { fx: 100 / 1280, fy: 200 / 720, x: 100, y: 200, w: 1280, h: 720 },
    { fx: 500 / 1280, fy: 400 / 720, x: 500, y: 400, w: 1280, h: 720 },
  ];
  camScreen.calibSel = 1;

  assert.equal(nudgeCalibPoint(0, 5, -3), true);
  assert.equal(camScreen.calib[0][1].x, 505);
  assert.equal(camScreen.calib[0][1].y, 397);
  assert.equal(camScreen.calib[0][1].fx, 505 / 1280);
  assert.equal(camScreen.calib[0][1].fy, 397 / 720);

  // Switch selection to point 0 and test clamping at (0, 0)
  assert.equal(selectCalibPoint(0, 0), true);
  assert.equal(camScreen.calibSel, 0);
  nudgeCalibPoint(0, -500, -500);
  assert.equal(camScreen.calib[0][0].x, 0);
  assert.equal(camScreen.calib[0][0].y, 0);
  assert.equal(camScreen.calib[0][0].fx, 0);
  assert.equal(camScreen.calib[0][0].fy, 0);

  // Clamp at (w - 1, h - 1)
  nudgeCalibPoint(0, 2000, 2000);
  assert.equal(camScreen.calib[0][0].x, 1279);
  assert.equal(camScreen.calib[0][0].y, 719);
  assert.equal(camScreen.calib[0][0].fx, 1279 / 1280);
  assert.equal(camScreen.calib[0][0].fy, 719 / 720);
});

test('manual calibration: undoCalibPoint pops last point and adjusts selection', () => {
  resetState();
  camScreen.calib[0] = [
    { fx: 0.1, fy: 0.1, x: 128, y: 72, w: 1280, h: 720 },
    { fx: 0.2, fy: 0.2, x: 256, y: 144, w: 1280, h: 720 },
  ];
  camScreen.calibSel = 1;

  assert.equal(undoCalibPoint(0), true);
  assert.equal(camScreen.calib[0].length, 1);
  assert.equal(camScreen.calibSel, 0);

  assert.equal(undoCalibPoint(0), true);
  assert.equal(camScreen.calib[0].length, 0);
  assert.equal(camScreen.calibSel, null);

  assert.equal(undoCalibPoint(0), false);
});

test('manual calibration: calibTap ignores extra taps once 4 points are placed', async () => {
  resetState();
  camScreen.calib[0] = [];
  const img = {
    naturalWidth: 1280,
    naturalHeight: 720,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
  };
  for (let i = 0; i < 4; i++) {
    await calibTap(0, img, { clientX: 100 + i * 50, clientY: 100 + i * 20 });
  }
  assert.equal(camScreen.calib[0].length, 4);
  assert.equal(camScreen.calibSel, 3);

  // 5th tap is ignored
  await calibTap(0, img, { clientX: 500, clientY: 300 });
  assert.equal(camScreen.calib[0].length, 4);
  assert.equal(camScreen.calib[0][3].x, 500);
});

test('knockedBanner: renders Check cameras for swapped and Line it up again for moved', () => {
  resetState();
  cameraKnocked({ camera: 0, reason: 'swapped', matched_name: 'usb:1', matched_label: 'USB camera 2' });
  const swapHtml = knockedBanner(false);
  assert.match(swapHtml, /Camera 1 looks swapped with USB camera 2/);
  assert.match(swapHtml, /data-act="knocked-cams"/);
  assert.match(swapHtml, /Check cameras/);
  assert.doesNotMatch(swapHtml, /knocked-fix/);
  assert.doesNotMatch(swapHtml, /Line it up again/);
  assert.equal(knockedBanner(true), '');

  resetState();
  cameraKnocked({ camera: 1, reason: 'moved', shift_mm: 8.5, rotation_deg: 0.2 });
  const movedHtml = knockedBanner(false);
  assert.match(movedHtml, /Camera 2 looks knocked/);
  assert.match(movedHtml, /data-act="knocked-fix"/);
  assert.match(movedHtml, /Line it up again/);
  assert.doesNotMatch(movedHtml, /knocked-cams/);
});

test('knockedBanner: the server\'s own line-up (camera_lineup) started, ok, failed', () => {
  resetState();
  cameraKnocked({ camera: 0, reason: 'moved', shift_mm: 8, rotation_deg: 0 });
  cameraLineup({ camera: 0, name: 'usb:0', state: 'started' });
  const started = knockedBanner(false);
  assert.match(started, /Finding the board again/);
  assert.doesNotMatch(started, /<button/);
  cameraLineup({ camera: 0, name: 'usb:0', state: 'ok' });
  const ok = knockedBanner(false);
  assert.match(ok, /Board found again/);
  assert.doesNotMatch(ok, /<button/);
  cameraLineupDone();
  assert.equal(knockedBanner(false), '');
  cameraKnocked({ camera: 0, reason: 'moved', shift_mm: 8, rotation_deg: 0 });
  cameraLineup({ camera: 0, name: 'usb:0', state: 'started' });
  cameraLineup({ camera: 0, name: 'usb:0', state: 'failed' });
  const failed = knockedBanner(false);
  assert.match(failed, /Camera 1 looks knocked|find the board/);
  assert.match(failed, /Line it up again/);
  assert.match(failed, /data-act="knocked-hand"/);
  assert.match(failed, /Mark it by hand/);

  // Low-accuracy auto-calibration shows "Calibrating, please wait…" and does not raise a knocked flag on failure
  resetState();
  cameraLineup({ camera: 0, name: 'usb:0', reason: 'low_accuracy', state: 'started' });
  assert.match(knockedBanner(false), /Calibrating, please wait/);
  cameraLineup({ camera: 0, name: 'usb:0', reason: 'low_accuracy', state: 'failed' });
  assert.equal(knockedBanner(false), '');
  assert.equal(knocked.flags[0], undefined);
});

test('syncKnocked: swap takes precedence over health', () => {
  resetState();
  syncKnocked({
    cameras: [
      {
        id: 0,
        health: { reason: 'moved', shift_mm: 10 },
        diagnostics: { swap: { reason: 'swapped', matched_name: 'usb:1', matched_label: 'USB camera 2' } },
      },
      { id: 1, health: { reason: 'moved_far', shift_mm: 40 }, diagnostics: { swap: null } },
    ],
  });
  assert.equal(knocked.flags[0].reason, 'swapped');
  assert.equal(knocked.flags[1].reason, 'moved_far');
});

test('diagnostics rendering: swap banner, low-FPS USB warning, warming state, accuracy summary, and null diagnostics', () => {
  const camOk = {
    id: 0, ok: true, points: [[0, 0]],
    diagnostics: {
      swap: null,
      fps: { actual: 14.9, target: 15, status: 'ok', reason: null },
      accuracy: { darts: 18, seen_pct: 94, agree_pct: 94, mean_err_mm: 3.8, status: 'ok' },
    },
  };
  const camLowFps = {
    id: 1, ok: true, points: [[0, 0]],
    diagnostics: {
      swap: { reason: 'swapped', matched_name: 'usb:0', matched_label: 'USB camera 1' },
      fps: { actual: 4.1, target: 15, status: 'bad', reason: 'usb_bandwidth' },
      accuracy: { darts: 3, seen_pct: 100, agree_pct: 100, mean_err_mm: 2.0, status: 'warming' },
    },
  };
  const camNull = { id: 2, ok: true, points: null, diagnostics: null };

  // Swap banner
  assert.equal(swapBanner([camOk, camNull]), '');
  assert.match(swapBanner([camOk, camLowFps]), /Some USB cameras appear swapped/);

  // Compact grid strip
  const stripOk = camDiagStrip(camOk);
  assert.match(stripOk, /14\.9 fps/);
  assert.match(stripOk, /94% agree/);

  const stripWarm = camDiagStrip(camLowFps);
  assert.match(stripWarm, /4\.1 fps/);
  assert.doesNotMatch(stripWarm, /agree/);  // warming state omitted from compact strip

  assert.equal(camDiagStrip(camNull), '');

  // Ledger health panel
  const panelOk = camHealthPanel(camOk, [camOk, camLowFps]);
  assert.match(panelOk, /14\.9 \/ 15 fps/);
  assert.match(panelOk, /94% agree · 94% seen/);
  assert.match(panelOk, /3\.8 mm avg/);
  assert.match(panelOk, /Steady/);

  const panelLow = camHealthPanel(camLowFps, [camOk, camLowFps]);
  assert.match(panelLow, /separate USB ports/);
  assert.match(panelLow, /Not enough darts yet \(3\/5\)/);
  assert.match(panelLow, /Swapped/);

  // Null/partial diagnostics & single-camera mode
  const panelNull = camHealthPanel(camNull, [camNull]);
  assert.match(panelNull, /Measuring…/);
  assert.match(panelNull, /Needs 2\+ cameras/);
  assert.match(panelNull, /Not lined up/);
});

test('knock alert: once per flag, repeats are quiet, a cleared flag alerts again, sound follows the setting', () => {
  resetState();
  let fresh = [];
  knockAlert.on = ids => fresh.push(...ids);
  const ev = { camera: 1, reason: 'moved', shift_mm: 9, rotation_deg: 2 };
  cameraKnocked(ev);
  assert.deepEqual(fresh, ['1']);
  cameraKnocked(ev);
  syncKnocked({ cameras: [{ id: 1, health: { reason: 'moved' } }] });
  assert.deepEqual(fresh, ['1']);  // repeat event and status sync: no second alert
  syncKnocked({ cameras: [{ id: 1 }, { id: 2, health: { reason: 'moved' } }] });
  assert.deepEqual(fresh, ['1', '2']);  // a flag first seen by a status sync alerts once; camera 1 cleared
  cameraLineup({ camera: 2, state: 'ok' });
  cameraKnocked(ev);
  assert.deepEqual(fresh, ['1', '2', '1']);  // camera 1 was cleared by the sync and flagged again: alerts
});

test('knock alert: alertKnock plays only in a game and only with sound on', () => {
  resetState();
  let beeps = 0;
  const sfx = { camAlert: () => { beeps++; } };
  assert.equal(alertKnock({ inGame: false, soundOn: true, sfx }), false);
  assert.equal(knockFlashing(), false);
  assert.equal(beeps, 0);
  assert.equal(alertKnock({ inGame: true, soundOn: false, sfx }), true);
  assert.equal(knockFlashing(), true);  // the flash stays, the sound is skipped
  assert.equal(beeps, 0);
  assert.equal(alertKnock({ inGame: true, soundOn: true, sfx }), true);
  assert.equal(beeps, 1);
});
