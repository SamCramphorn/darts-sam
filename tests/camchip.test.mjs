// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/camchip.test.mjs
// The game's camera chip label, its status sheet, and that the chip alone never pauses (web/camchip.js, web/app.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { cameraArcs, cameraRing, camChipLabel, camStatusSheet } = await import('../web/camchip.js');

const cams = [{ id: 0, name: 'Left' }, { id: 1, name: 'Right' }];
const on = { auto: true, paused: false, cameras: cams, lineup: [] };

test('chip label per state', () => {
  assert.equal(camChipLabel(on), 'Cameras');
  assert.equal(camChipLabel({ ...on, paused: true }), 'Paused');
  assert.equal(camChipLabel({ ...on, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ ...on, paused: true, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ auto: false }), null);
  const monitored = { ...on, cameras: [{ ...cams[0], agreement: 80 }] };
  assert.equal(camChipLabel(monitored), 'Cameras');
  assert.match(camStatusSheet(monitored), /80% agree/);
});

test('camera ring follows bearings, narrows close arcs and falls back for unknown positions', () => {
  const rig = [240, 0, 120].map((bearing, id) => ({ id, bearing }));
  assert.deepEqual(cameraArcs(rig).map(a => [a.angle, a.span]), [[240, 72], [0, 72], [120, 72]]);
  assert.deepEqual(cameraArcs(cams).map(a => a.angle), [0, 180]);
  assert.equal(cameraArcs([{ bearing: 340 }, { bearing: 20 }])[0].span, 24);
  const state = { cameras: [rig[0], { ...rig[1], agreement: 79 }, { ...rig[2], need: true }] };
  const svg = cameraRing(state);
  assert.match(svg, /rotate\(240 24 24\).*healthy/);
  assert.match(svg, /class="watch"/);
  assert.equal(svg.match(/class="fault"/g).length, 4);
  assert.match(cameraRing({ ...state, phase: 'clear' }), /ripple/);
  assert.match(cameraRing({ ...state, phase: 'remove' }), /M24 34V14/);
  assert.match(cameraRing({ ...state, adjusting: 0 }), /adjusting spin/);
  assert.doesNotMatch(cameraRing({ ...state, paused: true }), /healthy|fault|watch/);
  assert.match(camStatusSheet({ ...on, cameras: [{ name: 'Right', bearing: 120, agreement: 81 }] }),
    /cam-pip monitor.*Right · 4:00.*81% agree/);
});

test('sheet has a labelled pause or resume button, close, and per-camera line-up need', () => {
  const html = camStatusSheet({ ...on, lineup: [cams[1]] });
  assert.match(html, /data-act="cam-sheet-toggle">Pause scoring</);
  assert.match(html, /data-act="cam-sheet-close">Close</);
  assert.match(html, /<li class="ok">.*Left.*Lined up/);
  assert.match(html, /<li class="warn">.*Right.*Needs line-up/);
  assert.match(camStatusSheet({ ...on, paused: true }), /data-act="cam-sheet-toggle">Resume scoring</);
});

test('the chip action alone never pauses; only the sheet button does', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const quick = src.slice(src.indexOf("case 'cam-quick':"), src.indexOf("case 'cam-sheet-toggle':"));
  assert.ok(quick.includes('camStatusSheet'));
  assert.ok(!/setAutoScore|scoringPaused/.test(quick.slice(0, quick.indexOf('camScreen.adding'))));
  assert.match(src.slice(src.indexOf("case 'cam-sheet-toggle':"), src.indexOf("case 'cam-sheet-close':")), /setAutoScore\(!autoScoreOn\(\)\)/);
});

// Cameras from a game (web/app.js can't be imported in node: its own lines are run against stand-ins).
const appSrc = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const between = (from, to) => appSrc.slice(appSrc.indexOf(from), appSrc.indexOf(to));

test('the sheet has a Cameras button, on the chip\'s own route to Cameras', () => {
  assert.match(camStatusSheet(on), /data-act="cam-sheet-cameras">Cameras</);
  const route = between("case 'cam-sheet-cameras':", "case 'cam-back':");
  assert.match(route, /renderCameras\(\);\s*return mark\(true\);/);
  assert.ok(!/setMatch|push\(|setAutoScore|open\(/.test(route));
});

test('no camera dart or takeout reaches the match while on Cameras', () => {
  const calls = [];
  const onBoardEvent = new Function('screen', 'match', 'bull', 'labEvent', 'autoScoreOn', 'push', 'cameraRemoval', 'knockHold',
    `${between('function onBoardEvent', 'function releaseHeldDarts')}; return onBoardEvent;`)(
    'cameras', { id: 'm', log: [] }, null, null, () => true, () => calls.push('push'), () => calls.push('takeout'), null);
  onBoardEvent({ type: 'dart', seg: 20, mult: 3 });
  onBoardEvent({ type: 'takeout' });
  assert.deepEqual(calls, []);
});

test('a takeout says whether a hand took the darts, and the bull-off ignores it', () => {
  const calls = [];
  const held = [];
  let pullOut = true;
  const on = (screen, wait = false) => new Function('featureOn', 'screen', 'match', 'bull', 'autoScoreOn', 'botUp', 'onlineWait', 'cameraRemoval', 'knockHold', 'gameKey', 'renderGame', 'bullDart',
    `${between('function onBoardEvent', 'function releaseHeldDarts')}; return onBoardEvent;`)(
    name => name === 'pullOut' && pullOut, screen, { id: 'm', log: [] }, {}, () => true, () => wait, () => false, (...a) => calls.push(a),
    { list: () => held, deferTakeout: () => calls.push('deferred') }, () => 'm', () => {}, () => calls.push('bull'));
  on('bull')({ type: 'takeout' });
  assert.deepEqual(calls, []);
  on('game')({ type: 'takeout' });
  on('game')({ type: 'takeout', hand: false });
  on('game', true)({ type: 'takeout', hand: false });
  on('game')({ type: 'removed' });
  assert.deepEqual(calls.splice(0), [[true, true], [true, false], [true, false], [false]]);
  held.push({});
  on('game')({ type: 'takeout' });
  on('game')({ type: 'takeout', hand: false });
  assert.deepEqual(calls.splice(0), ['deferred', [true, false]]);
  pullOut = false;  // as released: whatever took them out, the held darts wait for it
  on('game')({ type: 'takeout', hand: false });
  held.pop();
  on('game')({ type: 'takeout', hand: false });
  assert.deepEqual(calls, ['deferred', [true, true]]);
});

test('Back to game returns to the game\'s history entry, or redraws it, and changes nothing else', () => {
  const camScreen = {}, match = { id: 'm', log: [{ t: 'dart' }] };
  const go = new Function('camScreen', 'match', 'at', `let screen = at, depth = 2; const document = {}, rtcReady = false, boardClaim = null, speech = null, sfx = null, voice = null, unmountArcade = null, thrower = null, syncMatchClock = () => {}, counted = () => {}, wakeCameras = () => {}, syncBoardClaim = () => {};
    ${between('export const setScreen', 'function syncMatchClock').replace('export const', 'const')}; return v => setScreen(v);`);
  go(camScreen, match, 'game')('cameras');
  assert.deepEqual(camScreen.fromGame, { depth: 2 });
  go(camScreen, match, 'cameras')('accuracy');
  assert.deepEqual(camScreen.fromGame, { depth: 2 });
  go(camScreen, match, 'cameras')('hub');
  assert.equal(camScreen.fromGame, null);
  go(camScreen, match, 'hub')('cameras');
  assert.equal(camScreen.fromGame, null);

  const calls = [];
  const back = depth => new Function('camScreen', 'depth', 'match', 'history', 'renderGame', 'mark', 'goHome',
    `switch ('cam-back') { ${between("case 'cam-back':", "case 'view-open':")} }`)(
    { fromGame: { depth: 1 } }, depth, match, { go: n => calls.push(n) }, () => calls.push('game'), () => calls.push('mark'), () => calls.push('home'));
  back(3);
  back(1);
  assert.deepEqual(calls, [-2, 'game', 'mark']);
  assert.deepEqual(match, { id: 'm', log: [{ t: 'dart' }] });
});

test('a guest on the Cameras wall has the way back too', () => {
  const cams = readFileSync(new URL('../web/screens/cameras.js', import.meta.url), 'utf8');
  assert.match(cams, /return guestWall\('cameras', backToGame\);/);
  const guest = readFileSync(new URL('../web/screens/guest.js', import.meta.url), 'utf8');
  assert.ok(guest.indexOf('setScreen(place)') < guest.indexOf('${top()}'));
});

test('Target Omni status sheet messages are localized via t()', () => {
  assert.match(camStatusSheet({ ...on, omni: true }), /Target Omni scoring is on\./);
  assert.match(camStatusSheet({ ...on, omni: true, paused: true }), /Target Omni scoring is paused\./);
  const src = readFileSync(new URL('../web/camchip.js', import.meta.url), 'utf8');
  assert.match(src, /t\('Target Omni scoring is paused\.'\)/);
  assert.match(src, /t\('Target Omni scoring is on\.'\)/);
});

test('desktop readiness requires live aligned cameras, including every configured view', async () => {
  const { camerasAligned } = await import('../web/camchip.js');
  const good = { ok: true, points: [[1, 2]] };
  assert.ok(camerasAligned({ scoring: 1, cameras: [good] }));
  assert.equal(camerasAligned({ scoring: 0, cameras: [good] }), false);
  for (const change of [{ ok: false }, { points: null }, { needs_lineup: true },
    { health: { reason: 'moved_far' } }, { diagnostics: { swap: {} } }]) {
    assert.equal(camerasAligned({ scoring: 1, cameras: [good, { ...good, ...change }] }), false);
  }
});
