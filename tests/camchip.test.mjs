// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/camchip.test.mjs
// The game's camera chip label, its status sheet, and that the chip alone never pauses (web/camchip.js, web/app.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { camChipLabel, camStatusSheet } = await import('../web/camchip.js');

const cams = [{ id: 0, name: 'Left' }, { id: 1, name: 'Right' }];
const on = { auto: true, paused: false, cameras: cams, lineup: [] };

test('chip label per state', () => {
  assert.equal(camChipLabel(on), 'Scoring');
  assert.equal(camChipLabel({ ...on, paused: true }), 'Paused');
  assert.equal(camChipLabel({ ...on, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ ...on, paused: true, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ auto: false }), null);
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
  const onBoardEvent = new Function('screen', 'match', 'bull', 'labEvent', 'autoScoreOn', 'push', 'onTakeout', 'runTakeout', 'knockHold',
    `${between('function onBoardEvent', 'function runTakeout')}; return onBoardEvent;`)(
    'cameras', { id: 'm', log: [] }, null, null, () => true, () => calls.push('push'), () => calls.push('takeout'), () => calls.push('takeout'), null);
  onBoardEvent({ type: 'dart', seg: 20, mult: 3 });
  onBoardEvent({ type: 'takeout' });
  assert.deepEqual(calls, []);
});

test('Back to game returns to the game\'s history entry, or redraws it, and changes nothing else', () => {
  const camScreen = {}, match = { id: 'm', log: [{ t: 'dart' }] };
  const go = new Function('camScreen', 'match', 'at', `let screen = at, depth = 2; const document = {}, boardClaim = null, speech = null, sfx = null, voice = null, unmountArcade = null, syncMatchClock = () => {}, counted = () => {}, wakeCameras = () => {}, syncBoardClaim = () => {};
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
