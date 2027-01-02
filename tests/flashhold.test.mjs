// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const fakeEl = () => {
  const classes = new Set();
  return {
    innerHTML: '', textContent: '', hidden: false,
    classes,
    classList: {
      toggle(c, on) { if (on === undefined) { classes.has(c) ? classes.delete(c) : classes.add(c); } else if (on) classes.add(c); else classes.delete(c); },
      add(c) { classes.add(c); },
      remove(c) { classes.delete(c); },
      contains(c) { return classes.has(c); },
    },
    toggleAttribute(k, on) { if (k === 'hidden') this.hidden = !!on; }, addEventListener() {}, setAttribute() {},
    insertAdjacentHTML(_at, html) { this.innerHTML += html; }, append(el) { this.appended = el; },
    querySelector: () => fakeEl(),
  };
};

const gameEl = fakeEl();
const sideEl = fakeEl();
const rulesHost = { ...fakeEl(), dataset: {} };
const tvBarEl = fakeEl();
const camTagEl = fakeEl();
const takeoutStatus = fakeEl();
const asksEl = fakeEl();
const stageParts = new Map();
const stageEl = { ...fakeEl(), querySelector: sel => stageParts.get(sel) ?? stageParts.set(sel, fakeEl()).get(sel) };
const appEl = { innerHTML: '' };
const state = {
  match: null,
  screen: 'game',
  connected: false,
  cameraCount: 0,
  autoScore: true,
  phoneScoring: false,
  settings: { voice: false, sfx: false, entry: 'board' },
  storeData: new Map(),
  said: [],
  arcadeUpdates: [],
  arcadeSfx: [],
  listeners: {},
  events: [],
  clicks: [],
  quit: [],
  features: new Set(),  // the unreleased ones that are on
};

globalThis.__flashHoldState = state;
globalThis.matchMedia = () => ({ matches: false });
globalThis.requestAnimationFrame = () => 0;
globalThis.setInterval = () => 0;
globalThis.document = {
  hidden: false,
  addEventListener: (type, fn) => { (state.listeners[type] ??= []).push(fn); if (type === 'click') state.clicks.push(fn); },
  querySelector: sel => (sel === '.quitask, .firstask' ? null : sel === '.game' ? gameEl : sel === '.side' ? sideEl : sel === '.game-rules-host' ? rulesHost : sel === '.tvbar' ? tvBarEl : sel === '.tvcam-tag' ? camTagEl : sel === '.takeout-status' ? takeoutStatus : sel === '.arcade-stage' ? stageEl : sel === '.arcade-asks' ? asksEl : fakeEl()),
  body: { appendChild: el => el },
  createElement: () => ({ ...fakeEl(), remove() {}, querySelector: sel => (sel === '.primary' ? { focus() {} } : null) }),
  querySelectorAll: () => [],
  getElementById: () => fakeEl(),
};

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../engine.js', '../typedart.js', '../tv-camera.js', '../voice.js', '../speech.js', '../sync.js', '../bot.js', '../banter.js', '../routine.js', '../i18n.js', '../teams.js', '../games/sportRules.js', '../games/sportProgress.js', '../games/botFocus.js']);
export async function resolve(spec, ctx, next) {
  const parent = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/game\\.js$/.test(parent) && !REAL.has(spec)) {
    return { url: 'flashhold-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(parent), shortCircuit: true };
  }
  if (/\\/tests\\/flashhold\\.test\\.mjs$/.test(parent) && spec === '../web/app.js') {
    const gameUrl = new URL('../web/screens/game.js', parent).href;
    return { url: 'flashhold-stub:///' + encodeURIComponent('../app.js') + '?from=' + encodeURIComponent(gameUrl), shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('flashhold-stub:///')) return next(url, ctx);
  const u = new URL(url);
  const spec = decodeURIComponent(u.pathname.slice(1));
  const from = fileURLToPath(u.searchParams.get('from'));
  const src = readFileSync(from, 'utf8');
  const m = [...src.matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [];
  if (spec === '../arcade/zombies-stage.js') {
    return {
      format: 'module',
      source: 'export const createZombiesStage = () => ({ mount() {}, unmount() {}, patchLive() {}, update(view, opts) { globalThis.__flashHoldState.arcadeUpdates.push({ wave: view.wave, zombies: view.zombies.map(z => ({ id: z.id, y: z.y })), advanceEvents: [...(view.advanceEvents ?? [])], rt: opts.rt, grew: opts.grew, shrank: opts.shrank, newEvents: [...(opts.newEvents ?? [])] }); } });',
      shortCircuit: true,
    };
  }
  if (spec === '../arcade/sfx.js') {
    return {
      format: 'module',
      source: 'export const playArcadeEvents = (_ctx, evs) => { globalThis.__flashHoldState.arcadeSfx.push(...evs); }; export const playCountdownBeep = () => {};',
      shortCircuit: true,
    };
  }
  if (spec === './phonegame.js') {
    const real = new URL('./phonegame.js', u.searchParams.get('from')).href;
    return {
      format: 'module',
      source: 'export * from ' + JSON.stringify(real) + '; export const onPhone = () => globalThis.__flashHoldState.onPhone === true;',
      shortCircuit: true,
    };
  }
  if (spec === '../board.js') {
    const realBoard = new URL('../board.js', u.searchParams.get('from')).href;
    return {
      format: 'module',
      source: 'export { dartLabel, label, spoken, value } from ' + JSON.stringify(realBoard) + '; export const buildBoard = (_el, onTap) => { globalThis.__flashHoldState.boardTap = onTap; return { showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] }; };',
      shortCircuit: true,
    };
  }
  if (spec === '../app.js') {
    const map = {
      $app: 'globalThis.__flashHoldAppEl',
      account: '{}',
      atmosphereOn: '() => false',
      autoScoreOn: '() => globalThis.__flashHoldState.autoScore',
      boardClaim: '{ asking: () => false, taken: () => false }',
      cameraCount: '0',
      boardScoring: '() => connected && cameraCount > 0',
      careerOpt: '() => false',
      connected: 'false',
      dartsName: '() => ""',
      data: '{ saveMatch() {}, sync() {}, quitMatch(m) { globalThis.__flashHoldState.quit.push(m.id); } }',
      esc: 's => String(s)',
      fit: '() => {}',
      flagHtml: '() => ""',
      gameEvent: '(...e) => { globalThis.__flashHoldState.events.push(e); }',
      goHome: '() => {}',
      icon: '() => ""',
      mark: '() => {}',
      match: 'undefined',
      online: '{ sendLeg() {}, sendConfirm() {} }',
      phone: '{ scoring: () => globalThis.__flashHoldState.phoneScoring }',
      queueSync: '() => {}',
      refreshStatus: '() => {}',
      replayStatus: '() => globalThis.__flashHoldState.replay',
      say: 'text => { globalThis.__flashHoldState.said.push(text); }',
      sayBanter: '() => {}',
      screen: '"game"',
      setMatch: 'm => { globalThis.__flashHoldState.match = m; match = m; }',
      setScreen: 's => { globalThis.__flashHoldState.screen = s; }',
      setsOf: '() => []',
      settings: 'globalThis.__flashHoldState.settings',
      sfx: '{ dart() {}, win() {}, bust() {}, ton() {}, ambienceStop() {}, context() { return null; } }',
      sfxOn: '() => globalThis.__flashHoldState.settings.sfx === true',
      speech: '{ active: () => false, supported: () => false, stop() {} }',
      store: '{ get: (k, d) => globalThis.__flashHoldState.storeData.get(k) ?? d, set: (k, v) => globalThis.__flashHoldState.storeData.set(k, v) }',
      tracker: '{ entered() {}, moved() {}, undone() {} }',
      voice: '{ none: () => globalThis.__flashHoldState.noVoice === true }',
    };
    const code = names.map(n => {
      if (n === 'match') return 'export let match = null; export function __setMatch(m) { match = m; }';
      if (n === 'screen') return 'export let screen = "game"; export function __setScreen(v) { screen = v; }';
      if (n === 'connected') return 'export let connected = false; export function __setCam(c, n) { connected = c; cameraCount = n; }';
      if (n === 'cameraCount') return 'export let cameraCount = 0;';
      return 'export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';';
    }).join('\\n');
    return { format: 'module', source: code, shortCircuit: true };
  }
  // Of web/gated.js, the names that draw something: '' until their part is loaded, as it says itself.
  const blank = spec === '../gated.js' ? [...readFileSync(new URL('../gated.js', u.searchParams.get('from')), 'utf8').matchAll(/(\\w+) = blank\\b/g)].map(m => m[1]) : [];
  const code = names.map(n => {
    if (blank.includes(n)) return 'export const ' + n + ' = () => "";';
    if (n === 'featureOn') return 'export const featureOn = name => globalThis.__flashHoldState.features.has(name);';
    if (n === 'phoneGameEnabled') return 'export const phoneGameEnabled = () => globalThis.__flashHoldState.phoneGameEnabled === true;';
    if (n === 'clipsFor') return 'export const clipsFor = () => globalThis.__flashHoldState.clips ?? [];';
    if (n === 'checkoutFor') return 'export const checkoutFor = () => globalThis.__flashHoldState.finish ?? null;';
    if (n === 'foundUp') return 'export const foundUp = () => !!globalThis.__flashHoldState.foundUp;';
    if (n === 'WARMUP_STEPS') return 'export const WARMUP_STEPS = [];';
    if (n === 'menu') return 'export const menu = {};';
    if (n === 'knockHold') return 'export const knockHold = { list: () => [] };';
    if (n === 'bases') return 'export const bases = null;';
    if (n === 'roomToMatch') return 'export const roomToMatch = (...a) => globalThis.__flashHoldState.roomToMatch(...a);';
    if (n === 'sanitizeEv') return 'export const sanitizeEv = ev => ev;';
    if (n === 'ONLINE_VISIT_HOLD_MS') return 'export const ONLINE_VISIT_HOLD_MS = 5000;';
    if (n === 'photoAsk') return 'export const photoAsk = null;';
    if (n === 'achievementsOn' || n === 'photosOn') return 'export const ' + n + ' = () => false;';
    if (n === 'earnedLine' || n === 'slipHtml' || n === 'summaryHtml' || n === 'quitTerms') return 'export const ' + n + ' = () => "";';
    return 'export const ' + n + ' = () => {};';
  }).join('\\n');
  return { format: 'module', source: code, shortCircuit: true };
}
`;

globalThis.__flashHoldAppEl = appEl;
register('data:text/javascript,' + encodeURIComponent(loader));

const appStub = await import('../web/app.js');
const { compute, newMatch, gameById } = await import('../web/engine.js');
const game = await import('../web/screens/game.js');
const { GAMES } = await import('../web/games/index.js');
const { createWarmup } = await import('../web/routine.js');

let nextId = 1;
function setupMatch(players, bots = null, gameId = 'x01', opts = { start: 501, out: 'double' }) {
  const m = newMatch(gameId, players, opts);
  m.id = `fh${nextId++}`;
  if (bots) m.bots = bots;
  state.match = m;
  state.said = [];
  appStub.__setMatch(m);
  game.gameBoard.ui = { showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] };
  sideEl.innerHTML = '';
  return m;
}

const hasFlash = () => /class="vflash|turn-summary recap/.test(sideEl.innerHTML);

test('Golf camera takeout keeps one or two darts, releases a full visit and never advances twice', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  const dart = { t: 'dart', seg: 1, mult: 1, x: 20, y: 65, src: 'cam' };
  try {
    for (const n of [1, 2, 3]) {
      const m = setupMatch(['Alice', 'Bob'], null, 'golf', { holes: 9 });
      for (let i = 0; i < n; i++) game.push({ ...dart });
      if (n < 3) assert.match(takeoutStatus.textContent, /Pull darts to keep/);
      if (n === 2) {
        game.cameraRemoval(false);
        assert.match(takeoutStatus.textContent, /Waiting for a clear board/);
        assert.equal(compute(m).current, 0);
      }
      game.cameraRemoval(true);
      game.cameraRemoval(true);
      assert.match(takeoutStatus.textContent, /Board clear/);
      assert.equal(game.pullWaiting(), false);
      assert.equal(compute(m).current, 1);
      assert.equal(compute(m).throws.length, n);
      assert.equal(m.log.length, n < 3 ? n + 1 : n);
      assert.equal(game.onBounce(), false);
      t.mock.timers.tick(5000);
      assert.equal(takeoutStatus.textContent, '');
      game.push({ ...dart });
      assert.equal(compute(m).turn.length, 1);
    }
    const m = setupMatch(['Alice'], null, 'golf', { holes: 9 });
    game.push({ ...dart });
    game.push({ t: 'next' });
    assert.doesNotMatch(takeoutStatus.textContent, /Board clear/);
    assert.equal(game.onBounce(), false);
    const afterKeyboard = m.log.length;
    game.cameraRemoval(true);
    assert.match(takeoutStatus.textContent, /Board clear/);
    assert.equal(m.log.length, afterKeyboard);
    t.mock.timers.tick(2500);
    assert.equal(game.onBounce(), true);
    assert.equal(compute(m).throws.length, 1);
  } finally {
    appStub.__setCam(false, 0);
    state.autoScore = false;
  }
});

test('camera scoring: score stays on screen past FLASH_MS until darts are pulled out (default on)', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.phoneScoring = false;
  delete state.settings.flashHold;
  assert.equal(game.flashHoldOn(), true);

  setupMatch(['Sam']);
  let marks;
  game.gameBoard.ui.showDarts = darts => { marks = darts; };
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 5, mult: 1, src: 'cam' });
  assert.equal(hasFlash(), true);
  assert.ok(sideEl.innerHTML.includes('<div class="big">85</div>'));

  // Still visible well after the usual 2.2s flash duration
  t.mock.timers.tick(10000);
  assert.equal(hasFlash(), true);

  // Pulling the darts out clears the visit score immediately
  assert.equal(marks.length, 3);
  assert.equal(game.onTakeout(), true);
  assert.equal(hasFlash(), false);
  assert.deepEqual(marks, []);

  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('advance after three accepts the next camera dart and a late takeout cannot skip it', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  Object.assign(state.settings, { advanceAfterThree: true, turnHold: 0 });
  t.after(() => {
    delete state.settings.advanceAfterThree;
    delete state.settings.turnHold;
    appStub.__setCam(false, 0);
  });
  const m = setupMatch(['Sam', 'Jo']);
  const land = seg => game.push({ t: 'dart', seg, mult: 1, src: 'cam' });
  land(20); land(19); land(18);
  assert.equal(game.pullWaiting(), false);
  assert.equal(compute(m).current, 1);
  assert.match(state.said.at(-1), /57.*Jo/);
  assert.equal(hasFlash(), true);
  assert.doesNotMatch(sideEl.innerHTML, /Pull darts out/);
  land(5);
  game.cameraRemoval(true);
  assert.equal(m.log.length, 4);
  assert.deepEqual(compute(m).turn.map(d => d.seg), [5]);
  land(1); land(4);
  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);
  assert.equal(compute(m).current, 0);
  assert.equal(m.log.length, 6);
  game.cameraRemoval(true);
  land(12);
  game.cameraRemoval(true); // ordinary partial visit after the previous removal was seen
  assert.equal(m.log.at(-1).t, 'next');
});

test('advance after three works on the phone and still waits on a two-dart bust', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  state.phoneScoring = true;
  state.settings.advanceAfterThree = true;
  t.after(() => { delete state.settings.advanceAfterThree; state.phoneScoring = false; });
  const m = setupMatch(['Sam'], null, 'x01', { start: 101, out: 'double' });
  const land = () => game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  land(); land(); land();
  assert.equal(game.pullWaiting(), false);
  land(); land(); // 41 -> 21 -> 1
  assert.equal(game.pullWaiting(), true);
  land();
  assert.equal(m.log.length, 5);
  game.cameraRemoval(true);
  assert.equal(game.pullWaiting(), false);
  land();
  assert.equal(m.log.length, 6);
});

test('advance after three releases the bot even with its pull-out preference on', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  Object.assign(state.settings, { advanceAfterThree: true, botPullWait: true, botHold: 0 });
  t.after(() => {
    delete state.settings.advanceAfterThree;
    delete state.settings.botPullWait;
    delete state.settings.botHold;
    appStub.__setCam(false, 0);
  });
  const m = setupMatch(['Sam', 'Bot'], [null, 5]);
  for (let i = 0; i < 3; i++) game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(game.pullWaiting(), false);
  game.botThrow();
  assert.equal(m.log[3].src, 'bot');
});

test('phone camera scoring: score stays on screen until darts are pulled out', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = true;
  state.phoneScoring = true;
  delete state.settings.flashHold;

  setupMatch(['Sam']);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(hasFlash(), true);

  t.mock.timers.tick(10000);
  assert.equal(hasFlash(), true);

  game.onTakeout();
  assert.equal(hasFlash(), false);

  state.phoneScoring = false;
  t.mock.timers.reset();
});

test('flashHold setting off: camera score clears after FLASH_MS', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.flashHold = false;
  assert.equal(game.flashHoldOn(), false);

  setupMatch(['Sam']);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(hasFlash(), true);

  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);

  delete state.settings.flashHold;
  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('manual entry with camera connected: score clears after FLASH_MS rather than waiting for takeout', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  delete state.settings.flashHold;

  setupMatch(['Sam']);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  assert.equal(hasFlash(), true);

  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);

  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('bot games: bot visits clear after FLASH_MS, while human camera visits wait for takeout', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.botHold = 15;
  delete state.settings.flashHold;

  setupMatch(['Sam', 'Bot 5'], [null, 5]);

  // Human throws 3 darts via camera: score stays until pulled out
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(hasFlash(), true);
  t.mock.timers.tick(5000);
  assert.equal(hasFlash(), true);
  assert.equal(game.onTakeout(), true);
  assert.equal(hasFlash(), false);

  // Bot throws 3 darts: not applicable for bots, so score clears after FLASH_MS
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'bot' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'bot' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'bot' });
  assert.equal(hasFlash(), true);
  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);

  delete state.settings.botHold;
  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('camera bust and pausing camera scoring mid-hold', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  delete state.settings.flashHold;

  const m = setupMatch(['Sam']);
  m.log.push(
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 3 },
  ); // remaining: 21
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // bust on 1st dart
  assert.equal(hasFlash(), true);
  assert.ok(sideEl.innerHTML.includes('Bust'));

  t.mock.timers.tick(8000);
  assert.equal(hasFlash(), true);

  // Pausing camera scoring falls back to FLASH_MS instead of staying stuck
  state.autoScore = false;
  game.renderGame();
  assert.equal(hasFlash(), true);
  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);

  state.autoScore = true;
  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('121 checkout: busting on dart 2 ignores dart 3 and waits for takeout before starting new 121', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.flashHold = false;  // even with flashHold off, takeout must gate the new target and 3rd dart

  const m2 = setupMatch(['Sam'], null, 'c121', { start: 121, darts: 6, inc: 1, dec: 1, rounds: 10 });
  m2.log.push(
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 1 },
    { t: 'dart', seg: 1, mult: 1 }, // 121 - 81 = 40 left for visit 2
    { t: 'dart', seg: 20, mult: 2 }, // checkout 121 on D20 -> turnOver, then next
    { t: 'next' },
    { t: 'dart', seg: 20, mult: 3 },
    { t: 'dart', seg: 20, mult: 1 },
    { t: 'dart', seg: 2, mult: 1 },  // 122 - 82 = 40 left for visit 2
  );
  assert.equal(compute(m2).target[0], 122);
  assert.equal(compute(m2).left[0], 40);

  state.said = [];
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // 20 left
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // BUST on dart 2!
  assert.equal(game.pullWaiting(), true);
  assert.deepEqual(state.said, ['Bust']); // has NOT called "You require 121" yet!

  // Even after FLASH_MS clears the Bust flash, the card still shows target 122 (not 121 yet)
  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(hasFlash(), false);
  assert.ok(sideEl.innerHTML.includes('target 122'));
  assert.ok(!sideEl.innerHTML.includes('target 121'));
  assert.ok(sideEl.innerHTML.includes('6 / 6'));
  assert.ok(sideEl.innerHTML.includes('2 / 10'));
  assert.ok(!sideEl.innerHTML.includes('Missed 122'));

  // Throwing the 3rd dart after busting is ignored and does not start the new 121
  const lenBefore = m2.log.length;
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(m2.log.length, lenBefore);
  assert.equal(game.pullWaiting(), true);

  // Pulling the darts out registers takeout and starts the new 121
  assert.equal(game.onTakeout(), true);
  assert.equal(game.pullWaiting(), false);
  assert.deepEqual(state.said, ['Bust', 'You require 121']);
  assert.ok(sideEl.innerHTML.includes('target 121'));
  assert.ok(sideEl.innerHTML.includes('New target: 121'));
  assert.ok(sideEl.innerHTML.includes('0 / 6'));
  assert.ok(sideEl.innerHTML.includes('3 / 10'));

  // Next dart after takeout scores in the new 121 and clears the new-target banner
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  assert.equal(m2.log.length, lenBefore + 1);
  assert.equal(compute(m2).left[0], 61);
  assert.ok(!sideEl.innerHTML.includes('New target: 121'));

  delete state.settings.flashHold;
  appStub.__setCam(false, 0);
  t.mock.timers.reset();
});

test('121 checkout: NO_OUT and checkout on dart 2 wait for takeout and ignore dart 3', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  delete state.settings.flashHold;

  // NO_OUT on dart 2 (121 in 3 darts: T20, S20 leaves 41 with 1 dart)
  const m1 = setupMatch(['Sam'], null, 'c121', { start: 121, darts: 3, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.deepEqual(state.said, ["Can't check out"]);
  assert.ok(sideEl.innerHTML.includes('3 / 3'));
  assert.ok(sideEl.innerHTML.includes('1 / 10'));

  const len1 = m1.log.length;
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // 3rd dart ignored
  assert.equal(m1.log.length, len1);

  game.onTakeout();
  assert.equal(game.pullWaiting(), false);
  assert.deepEqual(state.said, ["Can't check out", 'You require 121']);
  assert.ok(sideEl.innerHTML.includes('2 / 10'));

  // Checkout on dart 2 (81 -> 82): turnOver waits for takeout, dart 3 is ignored
  const m2 = setupMatch(['Sam'], null, 'c121', { start: 81, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 19, mult: 3, src: 'cam' });
  game.push({ t: 'dart', seg: 12, mult: 2, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.equal(compute(m2).turnOver, true);
  assert.deepEqual(state.said, ['Check Out 81']); // does NOT announce 82 yet
  assert.ok(sideEl.innerHTML.includes('2 / 9'));
  assert.ok(sideEl.innerHTML.includes('1 / 10'));
  assert.ok(!sideEl.innerHTML.includes('Checked out 81'));

  const len2 = m2.log.length;
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // 3rd dart ignored
  assert.equal(m2.log.length, len2);

  // On takeout when turnOver is true, app calls onTakeout({ render: false }) then push({ t: 'next' })
  game.onTakeout({ render: false });
  game.push({ t: 'next' });
  assert.equal(game.pullWaiting(), false);
  assert.deepEqual(state.said, ['Check Out 81', 'You require 82']);
  assert.ok(sideEl.innerHTML.includes('target 82'));
  assert.ok(sideEl.innerHTML.includes('2 / 10'));

  appStub.__setCam(false, 0);
});

test('camera bust undo clears pullWaiting so the corrected dart can be entered', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;

  const m = setupMatch(['Sam'], null, 'c121', { start: 121, darts: 6, inc: 1, dec: 1, rounds: 10 });
  m.log.push({ t: 'dart', seg: 20, mult: 3 }, { t: 'dart', seg: 20, mult: 1 }, { t: 'dart', seg: 1, mult: 1 }); // 40 left
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // 20 left
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // misread bust
  assert.equal(game.pullWaiting(), true);

  game.undo();
  assert.equal(game.pullWaiting(), false);
  assert.equal(compute(m).left[0], 20);
  game.push({ t: 'dart', seg: 10, mult: 2, src: 'cam' }); // corrected D10 checkout!
  assert.equal(compute(m).target[0], 122);

  appStub.__setCam(false, 0);
});

test('121 checkout TV view and X01 camera bust: wait for takeout and ignore extra dart', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.flashHold = false;
  state.settings.view = 'tv';

  // 121 Checkout in TV view: bust on 3rd dart keeps target 122 on TV scoreboard until takeout
  const m121 = setupMatch(['Sam'], null, 'c121', { start: 121, darts: 3, inc: 1, dec: 1, rounds: 10 });
  m121.log.push({ t: 'dart', seg: 20, mult: 3 }, { t: 'dart', seg: 11, mult: 1 }, { t: 'dart', seg: 25, mult: 2 }); // -> 122
  game.push({ t: 'dart', seg: 25, mult: 2, src: 'cam' }); // 72 left
  game.push({ t: 'dart', seg: 16, mult: 2, src: 'cam' }); // 40 left
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // bust on 3rd dart
  assert.equal(game.pullWaiting(), true);
  assert.deepEqual(state.said, ['Bust']);
  assert.ok(sideEl.innerHTML.includes('2 / 10'));
  assert.ok(tvBarEl.innerHTML.includes('target 122'));
  assert.ok(!tvBarEl.innerHTML.includes('target 121'));
  assert.ok(!sideEl.innerHTML.includes('Missed 122'));

  game.onTakeout();
  assert.equal(game.pullWaiting(), false);
  assert.deepEqual(state.said, ['Bust', 'You require 121']);
  assert.ok(sideEl.innerHTML.includes('3 / 10'));
  assert.ok(tvBarEl.innerHTML.includes('target 121'));

  // X01 bust on dart 2: 3rd dart ignored until takeout
  delete state.settings.view;
  const mx = setupMatch(['Sam'], null, 'x01', { start: 40, out: 'double' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // 20 left
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // bust on dart 2
  assert.equal(game.pullWaiting(), true);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' }); // dart 3 ignored
  assert.equal(mx.log.length, 2);

  game.onTakeout();
  assert.equal(game.pullWaiting(), false);
  game.push({ t: 'dart', seg: 20, mult: 2, src: 'cam' }); // checkout after takeout
  assert.equal(compute(mx).winner, 0);

  delete state.settings.flashHold;
  appStub.__setCam(false, 0);
});

test('121 checkout: clicking Miss on a bounce-out shows a prominent new-target banner and vflash note', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  delete state.settings.flashHold;

  const m = setupMatch(['Sam'], null, 'c121', { start: 121, darts: 3, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // 61 left
  game.push({ t: 'dart', seg: 11, mult: 1, src: 'cam' }); // 50 left (Bull finish)
  // 3rd dart bounces out and isn't registered by cameras; player clicks Miss
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'miss' });
  assert.equal(compute(m).target[0], 121);
  assert.ok(sideEl.innerHTML.includes('class="banner target"'));
  assert.ok(sideEl.innerHTML.includes('New target: 121'));
  assert.ok(sideEl.innerHTML.includes('Scored this visit · New target: 121'));

  appStub.__setCam(false, 0);
});

test('visit flash sets .flashing on .game with darts and pull prompt until takeout or timeout', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  delete state.settings.flashHold;
  delete state.settings.view;

  setupMatch(['Sam']);
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  assert.equal(gameEl.classes.has('flashing'), false);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(gameEl.classes.has('flashing'), false);
  game.push({ t: 'dart', seg: 5, mult: 1, src: 'cam' });
  assert.equal(gameEl.classes.has('flashing'), true);
  assert.ok(sideEl.innerHTML.includes('vflash-darts'));
  assert.ok(sideEl.innerHTML.includes('T20'));
  assert.ok(sideEl.innerHTML.includes('Pull darts out to continue'));

  game.onTakeout();
  assert.equal(gameEl.classes.has('flashing'), false);

  // Manual 3rd dart without camera hold: flashes for FLASH_MS without pull prompt
  appStub.__setCam(false, 0);
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  assert.equal(gameEl.classes.has('flashing'), true);
  assert.ok(!sideEl.innerHTML.includes('Pull darts out to continue'));
  t.mock.timers.tick(game.FLASH_MS);
  assert.equal(gameEl.classes.has('flashing'), false);

  t.mock.timers.reset();
});

test('TV mode mid-visit with camera shows remaining score and checkout needed in .side and .tvcam-tag', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.view = 'tv';
  delete state.settings.flashHold;

  setupMatch(['Sam', 'Bot'], [null, 5], 'x01', { start: 141, out: 'double' });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // 81 left
  assert.equal(gameEl.classes.has('flashing'), false);
  assert.ok(sideEl.innerHTML.includes('class="tvremain"'));
  assert.ok(sideEl.innerHTML.includes('<div class="big">81</div>'));
  assert.ok(sideEl.innerHTML.includes('Checkout: T19  D12'));
  assert.ok(camTagEl.innerHTML.includes('81 left'));

  game.push({ t: 'dart', seg: 19, mult: 3, src: 'cam' }); // 24 left
  assert.ok(sideEl.innerHTML.includes('<div class="big">24</div>'));
  assert.ok(sideEl.innerHTML.includes('Checkout: D12'));
  assert.ok(camTagEl.innerHTML.includes('24 left'));

  // 3rd dart misses double (hits S12 -> 12 left): .vflash shows on .side while .tvbar retains .tv-usual remaining score
  game.push({ t: 'dart', seg: 12, mult: 1, src: 'cam' });
  assert.equal(gameEl.classes.has('flashing'), true);
  assert.ok(sideEl.innerHTML.includes('tv-flash'));
  assert.ok(sideEl.innerHTML.includes('<div class="big">129</div>'));
  assert.ok(tvBarEl.innerHTML.includes('<span class="tv-usual">12</span>'));

  game.onTakeout();
  assert.equal(gameEl.classes.has('flashing'), false);

  delete state.settings.view;
  appStub.__setCam(false, 0);
});

test('Report stays in the top bar while pulling darts in Simple view', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  state.settings.simple = true;
  state.autoScore = true;
  t.after(() => {
    delete state.settings.simple;
    appStub.__setCam(false, 0);
  });
  appStub.__setCam(false, 0);
  setupMatch(['Sam']);
  game.renderGame();
  assert.doesNotMatch(sideEl.innerHTML, /data-act="report"/);
  appStub.__setCam(true, 3);
  for (let i = 0; i < 3; i++) game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.ok(game.pullWaiting());
  assert.match(sideEl.innerHTML, /class="top">[\s\S]*?data-act="report"[^>]*>Report<\/button>/);
  game.cameraRemoval(true);
  assert.match(sideEl.innerHTML, /data-act="report"/);
});

test('Simple mode shows only remaining, checkout and visit score across Card and TV modes while Data mode keeps full details', () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.simple = true;
  state.settings.view = 'cards';

  // Card view in Simple mode (X01)
  setupMatch(['Sam', 'Bot'], [null, 5], 'x01', { start: 141, out: 'double' });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // 81 left
  assert.equal(gameEl.classes.has('simple'), true);
  assert.ok(sideEl.innerHTML.includes('class="simple-board"'));
  assert.ok(sideEl.innerHTML.includes('<div class="big">81</div>'));
  assert.ok(sideEl.innerHTML.includes('Checkout: T19  D12'));
  assert.ok(sideEl.innerHTML.includes('simple-visit-score">60</div>'));
  assert.ok(game.viewOptions().includes('Simple scoreboard: on'));  // the option lives in the View sheet
  assert.ok(!sideEl.innerHTML.includes('avg '));
  assert.ok(!sideEl.innerHTML.includes('Last visit'));
  assert.ok(!sideEl.innerHTML.includes('quick-acts'));

  // TV view in Simple mode simplifies tvbar too, shows remaining + checkout + visit score, and keeps avg in-bar for mobile
  state.settings.view = 'tv';
  game.renderGame();
  assert.equal(gameEl.classes.has('simple'), true);
  assert.equal(gameEl.classes.has('tv'), true);
  assert.ok(sideEl.innerHTML.includes('<div class="big">81</div>'));
  assert.ok(sideEl.innerHTML.includes('Checkout: T19  D12'));
  assert.ok(sideEl.innerHTML.includes('simple-visit-score">60</div>'));
  assert.ok(sideEl.innerHTML.includes('class="in-bar simple-avg">avg '));
  assert.ok(!tvBarEl.innerHTML.includes('100+'));
  assert.ok(!tvBarEl.innerHTML.includes('Average'));
  assert.ok(tvBarEl.innerHTML.includes('81'));

  // Switching back to Data mode restores full stats, last visit, and TV columns
  state.settings.simple = false;
  game.renderGame();
  assert.equal(gameEl.classes.has('simple'), false);
  assert.ok(!sideEl.innerHTML.includes('class="simple-board"'));
  assert.ok(game.viewOptions().includes('Simple scoreboard: off'));
  assert.ok(tvBarEl.innerHTML.includes('100+'));
  assert.ok(tvBarEl.innerHTML.includes('Average'));

  // Non-X01 mode (c121) in Simple mode hides the stats table and shows remaining + checkout + visit score
  state.settings.simple = true;
  delete state.settings.view;
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 6, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' }); // 61 left
  assert.ok(sideEl.innerHTML.includes('<div class="big">61</div>'));
  assert.ok(sideEl.innerHTML.includes('Checkout: T11  D14'));
  assert.ok(sideEl.innerHTML.includes('simple-visit-score">60</div>'));
  assert.ok(!sideEl.innerHTML.includes('class="cricket"'));

  delete state.settings.simple;
  delete state.settings.view;
  appStub.__setCam(false, 0);
});

test('Round the World keeps the hit percentage beside the aim hint in Simple mode', t => {
  const was = { ...state.settings };
  t.after(() => {
    state.onPhone = state.phoneGameEnabled = false;
    delete state.settings.simple;
    delete state.settings.view;
    Object.assign(state.settings, was);
  });
  Object.assign(state.settings, { simple: true, view: 'cards' });
  const m = setupMatch(['Sam'], null, 'clock', { hit: 'double' });
  game.renderGame();
  assert.match(sideEl.innerHTML, /Aim for Double 1/);
  assert.doesNotMatch(sideEl.innerHTML, /% hit/);

  m.log.push({ t: 'dart', seg: 1, mult: 2 }, { t: 'dart', seg: 2, mult: 1 });
  for (const view of ['cards', 'tv']) {
    state.settings.view = view;
    game.renderGame();
    assert.match(sideEl.innerHTML, /Aim for Double 2/);
    assert.match(sideEl.innerHTML, /class="simple-meta">50% hit<\/div>/);
  }

  state.onPhone = state.phoneGameEnabled = true;
  game.renderGame();
  assert.match(sideEl.innerHTML, /class="pg-small">50% hit · Aim for Double 2<\/span>/);
});

test('121 checkout announces "Check Out <number>" on finish (1-visit, multi-visit, typed, final round, multiplayer)', () => {
  appStub.__setCam(false, 0);
  state.autoScore = false;

  // 1-visit 3-dart checkout (121 -> 122)
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 20, mult: 3 });
  game.push({ t: 'dart', seg: 11, mult: 1 });
  game.push({ t: 'dart', seg: 25, mult: 2 });
  assert.deepEqual(state.said, ['Check Out 121. You require 122']);

  // Multi-visit checkout (122: visit 1 scores 82 leaving 40, visit 2 hits D20 for 40)
  state.said = [];
  game.push({ t: 'dart', seg: 20, mult: 3 });
  game.push({ t: 'dart', seg: 20, mult: 1 });
  game.push({ t: 'dart', seg: 2, mult: 1 });
  assert.deepEqual(state.said, ['82. You require 40']);
  state.said = [];
  game.push({ t: 'dart', seg: 20, mult: 2 });
  assert.deepEqual(state.said, ['Check Out 40']);

  // Typed visit checkout
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'visit', total: 121, darts: 3 });
  assert.deepEqual(state.said, ['Check Out 121. You require 122']);

  // Final round checkout
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 1 });
  game.push({ t: 'dart', seg: 20, mult: 3 });
  game.push({ t: 'dart', seg: 11, mult: 1 });
  game.push({ t: 'dart', seg: 25, mult: 2 });
  assert.match(state.said[0], /^Check Out 121\. Game over\./);

  // Multiplayer head-to-head leg checkout
  setupMatch(['Alice', 'Bob'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.push({ t: 'dart', seg: 20, mult: 3 });
  game.push({ t: 'dart', seg: 11, mult: 1 });
  game.push({ t: 'dart', seg: 25, mult: 2 });
  assert.match(state.said[0], /^Check Out 121\. Game shot, and the leg, Alice\./);
});

test('suggested checkout sits inline on the same row as the score in 121 and X01', () => {
  appStub.__setCam(false, 0);
  state.autoScore = false;
  delete state.settings.view;
  delete state.settings.simple;

  // Solo 121 in Card view: checkout shares .score-row with .big inside .pcard, no separate .hint row
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">121</div><div class="pcard-co checkout-on">Checkout: T20  T11  D14</div></div>'));
  assert.ok(!sideEl.innerHTML.includes('class="hint'));

  // Solo X01 in Card view: no empty .hint at 501; inline .score-row once on a finish
  setupMatch(['Sam'], null, 'x01', { start: 501, out: 'double' });
  game.renderGame();
  assert.ok(!sideEl.innerHTML.includes('class="score-row"'));
  assert.ok(!sideEl.innerHTML.includes('class="hint'));
  setupMatch(['Sam'], null, 'x01', { start: 121, out: 'double' });
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">121</div><div class="pcard-co checkout-on">Checkout: T20  T11  D14</div></div>'));
  assert.ok(!sideEl.innerHTML.includes('class="hint'));

  // Solo X01 Double In (non-checkout hint): still renders in .hint underneath
  setupMatch(['Sam'], null, 'x01', { start: 121, in: 'double', out: 'double' });
  game.renderGame();
  assert.ok(!sideEl.innerHTML.includes('class="score-row"'));
  assert.ok(sideEl.innerHTML.includes('<div class="hint long">Double in: hit any double to start</div>'));

  // 2-player X01 in Card view: checkout remains in .hint.checkout-on below the visit
  setupMatch(['Sam', 'Jo'], null, 'x01', { start: 121, out: 'double' });
  game.renderGame();
  assert.ok(!sideEl.innerHTML.includes('class="score-row"'));
  assert.ok(sideEl.innerHTML.includes('<div class="hint checkout-on">Checkout: T20  T11  D14</div>'));

  // TV view (2-player X01 and solo 121): checkout shares .score-row with .big inside .tvremain
  state.settings.view = 'tv';
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">121</div><div class="tvremain-need checkout-on">Checkout: T20  T11  D14</div></div>'));
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">121</div><div class="tvremain-need checkout-on">Checkout: T20  T11  D14</div></div>'));

  // Simple mode keeps its large stacked layout (no .score-row)
  state.settings.simple = true;
  game.renderGame();
  assert.ok(!sideEl.innerHTML.includes('class="score-row"'));
  assert.ok(sideEl.innerHTML.includes('<div class="big">121</div>'));
  assert.ok(sideEl.innerHTML.includes('<div class="simple-co checkout-on">Checkout: T20  T11  D14</div>'));

  delete state.settings.view;
  delete state.settings.simple;
});

test('World of Sports prompts are named and full selected rules are available in-game', () => {
  appStub.__setCam(false, 0);
  state.autoScore = false;
  delete state.settings.view;
  delete state.settings.simple;
  setupMatch(['Alice', 'Bob'], null, 'english-cricket', { batterBullOut: true });

  game.renderGame();

  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Alice[\s\S]*sport-action">Score over 40 this visit/);
  assert.ok(sideEl.innerHTML.includes('data-act="game-rules"'));

  game.openGameRules();
  assert.match(rulesHost.innerHTML, /Score the most runs.*<\/strong>/);
  assert.ok(rulesHost.innerHTML.indexOf('Each point above 40') < rulesHost.innerHTML.indexOf('Rules used in this match'));
  assert.ok(rulesHost.innerHTML.indexOf('Rules used in this match') < rulesHost.innerHTML.indexOf('<details'));
  assert.ok(rulesHost.innerHTML.includes('Rules used in this match'));
  assert.ok(rulesHost.innerHTML.includes('<b>Batter bull dismissal: Inner bull</b>'));
  assert.ok(rulesHost.innerHTML.includes('An inner bull by the batter costs one wicket instead of scoring its 50 points.'));

  // Simulate an expanded section in the persistent host while a bot completes a visit.
  rulesHost.innerHTML += '<details open>Reading here</details>';
  for (let i = 0; i < 3; i++) game.push({ t: 'dart', seg: 20, mult: 1, src: 'bot' });
  assert.match(sideEl.innerHTML, /Innings 1 \/ 2.*Over 1 \/ 20.*10 wickets left/);
  assert.match(rulesHost.innerHTML, /<details open>Reading here/);
  assert.equal(state.match.log.length, 3);
  assert.equal(game.closeGameRules({ closest: sel => sel === '.game-rules-card' ? {} : null }), false);
  assert.ok(rulesHost.innerHTML.includes('game-rules-back'), 'clicking inside the card keeps it open');
  assert.equal(game.closeGameRules({ closest: sel => sel === '.game-rules-dismiss' || sel === '.game-rules-card' ? {} : null }), true);
  assert.ok(!rulesHost.innerHTML.includes('game-rules-back'));
});

test('Football shows each play without blocking rapid throws or competing with the recap', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  const m = setupMatch(['Alice', 'Bob'], null, 'football-soccer', { target: 5 });
  const ball = { t: 'dart', seg: 25, mult: 1, src: 'tap' };
  const goal = { ...ball, seg: 16, mult: 2 };
  game.renderGame();
  game.push(ball);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Alice[\s\S]*>Possession won</);
  assert.match(sideEl.innerHTML, /football-owner[^>]*>⚽<\/span> Alice/);
  assert.match(sideEl.innerHTML, /Any double to score/);
  t.mock.timers.tick(1300);
  game.renderGame();
  assert.match(sideEl.innerHTML, /sport-action">Possession won/);
  assert.match(sideEl.innerHTML, /<small>Possession<\/small>/);
  game.push(goal);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Alice[\s\S]*>Goal!</);
  assert.match(sideEl.innerHTML, /D16<\/b><small>Goal!/);
  game.push(goal);
  assert.match(sideEl.innerHTML, /sport-action">2 goals!/);
  assert.equal(compute(m).goals[0], 2);
  t.mock.timers.tick(1000);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*2 goals![\s\S]*Bob to throw/);
  assert.equal((sideEl.innerHTML.match(/filled scored/g) ?? []).length, 2);
  t.mock.timers.tick(10000);
  assert.doesNotMatch(sideEl.innerHTML, /filled scored/);
  assert.match(sideEl.innerHTML, /football-owner[^>]*>⚽<\/span> Alice/);
  game.push(ball);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Bob[\s\S]*>Tackle won</);
  assert.match(sideEl.innerHTML, /football-owner[^>]*>⚽<\/span> Bob/);
  game.push({ ...goal, mult: 1 });
  assert.match(sideEl.innerHTML, /sport-action">No goal/);
  assert.match(sideEl.innerHTML, /<small>Tackle<\/small>[\s\S]*<small>No goal<\/small>/);
});

test('Football waits for a bot tackle to land before announcing it', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = setupMatch(['Alice', 'Bot'], [null, 5], 'football-soccer', {});
  const ball = { t: 'dart', seg: 25, mult: 1, x: 10, y: 0 };
  m.log = [ball, { ...ball, seg: 7 }, { ...ball, seg: 7 }];
  game.renderGame();
  game.gameBoard.ui.showDarts = () => 1080;
  t.mock.method(gameById(m.gameId), 'bot', () => ball);
  game.botThrow();
  t.mock.timers.tick(1079);
  assert.doesNotMatch(sideEl.innerHTML, /Tackle won/);
  t.mock.timers.tick(1);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Bot[\s\S]*>Tackle won</);
  m.bots = null; // Keep the board idle beyond the old announcement timeout.
  game.renderGame();
  t.mock.timers.tick(1300);
  assert.match(sideEl.innerHTML, /sport-action">Tackle won/);
});

test('Baseball announces an early third out and changes sides without a tap', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  const m = setupMatch(['Alice', 'Bob'], null, 'baseball', {});
  const miss = { t: 'dart', seg: 0, mult: 0, src: 'tap' };
  m.log = [{ ...miss, seg: 1, mult: 1 }, miss, miss];
  game.renderGame();
  game.push({ ...miss });
  t.mock.timers.tick(1000);
  assert.match(sideEl.innerHTML, /Inning 1 of 9.*Top half/);
  assert.match(sideEl.innerHTML, /Side retired!/);
  assert.match(sideEl.innerHTML, /Bob bats next/);
  assert.doesNotMatch(sideEl.innerHTML, /Change sides/);
  t.mock.timers.tick(10000);
  assert.match(sideEl.innerHTML, /Bottom half/);
  assert.match(sideEl.innerHTML, /Bob batting/);
  assert.equal(m.log.length, 4);
  assert.equal(compute(m).current, 1);
});

test('sports phase changes use the visit flash, with sport-specific recap details', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  delete state.settings.simple;

  setupMatch(['Alice', 'Bob'], null, 'football-soccer', { target: 5 });
  game.push({ t: 'dart', seg: 25, mult: 2, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 2, src: 'tap' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'tap' });
  t.mock.timers.tick(1000);
  assert.ok(sideEl.innerHTML.includes('turn-summary'));
  assert.ok(sideEl.innerHTML.includes('<div class="sport-action">Goal!</div>'));
  assert.ok(sideEl.innerHTML.includes('Alice 1 — 0 Bob'));
  assert.match(sideEl.innerHTML, /First to 5 goals/);

  setupMatch(['Alice', 'Bob'], null, 'baseball', { halfInning: 'outs' });
  game.push({ t: 'dart', seg: 1, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'tap' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'tap' });
  t.mock.timers.tick(1000);
  assert.ok(sideEl.innerHTML.includes('turn-summary'));
  assert.ok(sideEl.innerHTML.includes('1 out remaining · Runner on First'));
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'bot' });
  assert.ok(!sideEl.innerHTML.includes('sports-handoff'));
  assert.ok(sideEl.innerHTML.includes('turn-summary'));
  assert.ok(sideEl.innerHTML.includes('<div class="sport-action">Side retired!</div>'));
  assert.ok(sideEl.innerHTML.includes('Bob bats next'));

  setupMatch(['Alice', 'Bob'], null, 'aussie-rules');
  for (const dart of [
    { seg: 0, mult: 0 }, { seg: 0, mult: 0 }, { seg: 0, mult: 0 },
    { seg: 20, mult: 1 }, { seg: 5, mult: 1 }, { seg: 0, mult: 0 },
  ]) game.push({ t: 'dart', ...dart, src: 'bot' });
  assert.ok(sideEl.innerHTML.includes('<div class="sport-action">Quarter time</div>'));
  assert.match(sideEl.innerHTML, /Quarter 1 \/ 4/);
  assert.doesNotMatch(sideEl.innerHTML, /Quarter 2 \/ 4/);
  assert.ok(sideEl.innerHTML.includes('7 points · Alice 0 — 7 Bob'));
  assert.ok(!sideEl.innerHTML.includes('sports-handoff'));

  setupMatch(['Alice', 'Bob'], null, 'english-cricket');
  for (const dart of [
    { seg: 0, mult: 0 }, { seg: 0, mult: 0 }, { seg: 0, mult: 0 },
    { seg: 25, mult: 2 }, { seg: 25, mult: 2 }, { seg: 25, mult: 2 },
    { seg: 0, mult: 0 }, { seg: 0, mult: 0 }, { seg: 0, mult: 0 },
    { seg: 25, mult: 2 }, { seg: 25, mult: 2 },
  ]) game.push({ t: 'dart', ...dart, src: 'bot' });
  assert.ok(sideEl.innerHTML.includes('<div class="sport-action">All out!</div>'));
  assert.ok(sideEl.innerHTML.includes('Alice scored 0 runs · 10 of 10 wickets taken'));
  assert.ok(sideEl.innerHTML.includes('Bob bats · Alice bowls next'));
  assert.ok(!sideEl.innerHTML.includes('sports-handoff'));
  assert.doesNotMatch(sideEl.innerHTML, /Change innings/);
  t.mock.timers.tick(2500);
  assert.match(sideEl.innerHTML, /Innings 2 \/ 2.*Over 1 \/ 20.*10 wickets left/);

  setupMatch(['Alice', 'Bob'], null, 'football-soccer', { target: 1 });
  game.push({ t: 'dart', seg: 25, mult: 2, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 2, src: 'tap' });
  t.mock.timers.tick(1000);
  assert.match(sideEl.innerHTML, /Full time[\s\S]*Alice wins by 1 goal/);

  delete state.settings.visitFlash;
});

test('setup suggestion shows inline like checkout and highlights the bed on the board', () => {
  appStub.__setCam(false, 0);
  state.autoScore = false;
  delete state.settings.view;
  delete state.settings.simple;
  delete state.settings.checkouts;
  delete state.settings.checkoutHighlight;

  let lit = null;
  const watchBoard = () => {
    lit = null;
    game.gameBoard.ui = {
      showDarts() {},
      showTarget(target) { lit = target; },
      viewBox: () => [0, 0, 100, 100],
    };
  };

  // Solo X01 Card view: 85 -> S20, S20 leaves 45 with 1 dart left -> Setup: 13 inline + highlights S13
  setupMatch(['Sam'], null, 'x01', { start: 85, out: 'double' });
  watchBoard();
  game.push({ t: 'dart', seg: 20, mult: 1 });
  game.push({ t: 'dart', seg: 20, mult: 1 });
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">45</div><div class="pcard-co checkout-on setup-on">Setup: 13</div></div>'));
  assert.ok(!sideEl.innerHTML.includes('class="hint'));
  assert.deepEqual(lit, { seg: 13, mult: 1 });

  // 2-player X01 Card view: setup shows in .hint.checkout-on.setup-on and highlights S13
  setupMatch(['Sam', 'Jo'], null, 'x01', { start: 85, out: 'double' });
  watchBoard();
  game.push({ t: 'dart', seg: 20, mult: 1 });
  game.push({ t: 'dart', seg: 20, mult: 1 });
  assert.ok(!sideEl.innerHTML.includes('class="score-row"'));
  assert.ok(sideEl.innerHTML.includes('<div class="hint checkout-on setup-on">Setup: 13</div>'));
  assert.deepEqual(lit, { seg: 13, mult: 1 });

  // TV view: setup shares .score-row inside .tvremain and highlights S13
  state.settings.view = 'tv';
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">45</div><div class="tvremain-need checkout-on setup-on">Setup: 13</div></div>'));
  assert.deepEqual(lit, { seg: 13, mult: 1 });

  // Simple mode: setup shows in .simple-co.checkout-on.setup-on and highlights S13
  state.settings.simple = true;
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('<div class="simple-co checkout-on setup-on">Setup: 13</div>'));
  assert.deepEqual(lit, { seg: 13, mult: 1 });

  // 121 Checkout: 121 -> S20, S16 leaves 85 with 1 dart left -> Setup: T15 and highlights T15
  delete state.settings.simple;
  delete state.settings.view;
  setupMatch(['Sam'], null, 'c121', { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
  watchBoard();
  game.push({ t: 'dart', seg: 20, mult: 1 });
  game.push({ t: 'dart', seg: 16, mult: 1 });
  assert.ok(sideEl.innerHTML.includes('<div class="score-row"><div class="big">85</div><div class="pcard-co checkout-on setup-on">Setup: T15</div></div>'));
  assert.deepEqual(lit, { seg: 15, mult: 3 });

  // Respects checkoutHighlight: false (keeps text, clears board highlight) and checkouts: false (hides both)
  state.settings.checkoutHighlight = false;
  game.renderGame();
  assert.ok(sideEl.innerHTML.includes('Setup: T15'));
  assert.equal(lit, null);

  state.settings.checkouts = false;
  game.renderGame();
  assert.ok(!sideEl.innerHTML.includes('Setup:'));
  assert.equal(lit, null);

  delete state.settings.checkouts;
  delete state.settings.checkoutHighlight;
});

test('zombies turn-based camera Dart 3 holds pre-advance wave/highlights until takeout, then fires advanceEvents once', async () => {
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.sfx = true;
  state.arcadeUpdates = [];
  state.arcadeSfx = [];

  let highlights = [];
  const m = setupMatch(['Sam'], null, 'zombies', { diff: 'normal', pace: 'turn', mode: 'coop', seed: 12345 });
  game.gameBoard.ui = {
    showDarts() {},
    showTarget() {},
    showHighlights(list) { highlights = list; },
    viewBox: () => [0, 0, 100, 100],
  };

  // Initial render triggers async loadArcadeMods(); wait for the loader thread to finish mounting arcadeStage
  game.renderGame();
  for (let i = 0; i < 100 && !state.arcadeUpdates.length; i++) {
    await new Promise(r => setTimeout(r, 5));
  }
  assert.ok(state.arcadeUpdates.length > 0, 'arcadeStage mounted and received initial update');
  const wave1Hl = highlights.slice();
  assert.ok(wave1Hl.length >= 1, 'Wave 1 highlights rendered');

  // Dart 1 & Dart 2 (misses): still Wave 1
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  assert.equal(game.pullWaiting(), false);

  // Dart 3: engine computes Wave 2, but pullWaiting holds pre-advance Wave 1 until takeout
  state.arcadeUpdates = [];
  state.arcadeSfx = [];
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.equal(compute(m).wave, 2);
  assert.ok(sideEl.innerHTML.includes('Wave 1'), 'side card stays on Wave 1 during pullWait');
  assert.ok(!sideEl.innerHTML.includes('Wave 2'), 'Wave 2 hidden until takeout');
  assert.deepEqual(highlights, wave1Hl, 'board highlights stay on pre-advance targets');
  const d3Update = state.arcadeUpdates.at(-1);
  assert.equal(d3Update.wave, 1);
  assert.equal(d3Update.zombies[0].y, 0);
  assert.deepEqual(d3Update.advanceEvents, []);
  assert.ok(!d3Update.newEvents.some(e => e.type === 'wave-advance'), 'wave-advance deferred until takeout');
  assert.ok(!state.arcadeSfx.some(e => e.type === 'wave-advance'), 'wave-advance SFX deferred until takeout');

  // Pulling darts out transitions to Wave 2 and fires advanceEvents SFX/FX once
  state.arcadeUpdates = [];
  state.arcadeSfx = [];
  assert.equal(game.onTakeout(), true);
  assert.equal(game.pullWaiting(), false);
  assert.ok(sideEl.innerHTML.includes('Wave 2'));
  const takeoutUpdate = state.arcadeUpdates.at(-1);
  assert.equal(takeoutUpdate.wave, 2);
  assert.ok(takeoutUpdate.zombies[0].y > 0);
  assert.equal(takeoutUpdate.grew, true);
  assert.ok(takeoutUpdate.newEvents.some(e => e.type === 'wave-advance'));
  assert.ok(state.arcadeSfx.some(e => e.type === 'wave-advance'));

  // Unrelated re-render does not replay advanceEvents
  state.arcadeUpdates = [];
  state.arcadeSfx = [];
  game.renderGame();
  assert.deepEqual(state.arcadeUpdates.at(-1).newEvents, []);
  assert.deepEqual(state.arcadeSfx, []);

  // Undo during pullWaiting clears pullWait and restores pre-advance wave cleanly
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.equal(compute(m).wave, 3);
  state.arcadeUpdates = [];
  state.arcadeSfx = [];
  game.undo();
  assert.equal(game.pullWaiting(), false);
  assert.equal(compute(m).wave, 2);
  assert.equal(m.log.length, 5);
  assert.equal(state.arcadeUpdates.at(-1).shrank, true);
  assert.deepEqual(state.arcadeUpdates.at(-1).newEvents, []);
  assert.deepEqual(state.arcadeSfx, []);

  game.unmountArcade?.();
  state.settings.sfx = false;
  appStub.__setCam(false, 0);
});

// The Total box beside the three dart slots (L23): only where a visit's sum means something.
test('zombies in real time: a game the clock ends is told as finished, like one a dart ends', async t => {
  const m = setupMatch(['Sam'], null, 'zombies', { diff: 'nightmare', pace: 'realtime', mode: 'coop', seed: 12345 });
  state.arcadeUpdates = [];
  game.renderGame();  // (brings in the stage's stand-ins)
  for (let i = 0; i < 500 && !state.arcadeUpdates.length; i++) await new Promise(done => setTimeout(done, 10));
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  state.events = [];
  game.renderGame();
  game.push({ t: 'dart', seg: 0, mult: 0 });  // (starts the clock)
  for (let s = 0; s < 3600 && compute(m).winner == null; s++) t.mock.timers.tick(1000);
  assert.notEqual(compute(m).winner, null);
  assert.equal(m.log.at(-1).t, 'tick', 'the clock ended it');
  assert.deepEqual(state.events, [['game_end', 'finished']]);
});

test('an online match is told as started when its room begins, and not again on a reconnect or a reload', async () => {
  state.roomToMatch = (await import('../web/online.js')).roomToMatch;
  const seats = ['a', 'b'].map((id, seat) => ({ seat, controllerAccountId: id, displayName: id }));
  const room = { id: 'r1', status: 'playing', gameId: 'x01', opts: { start: 501 }, seats, log: [], seq: 0 };
  const get = game.applyOnlineState;
  appStub.__setMatch(null);
  state.events = [];
  get({ ...room, status: 'lobby' });
  assert.deepEqual(state.events, []);
  get(room);
  assert.deepEqual(state.events, [['game_start']]);
  get(room);  // (a reconnect; after a reload the match kept on the device says the same)
  const dart = { t: 'dart', seg: 20, mult: 1 };
  get({ ...room, log: [dart], seq: 1 });
  appStub.__setMatch(null);
  get({ ...room, log: [dart], seq: 1 });  // (opened part-way on another screen)
  assert.equal(state.events.length, 1);
  get({ ...room, id: 'r2' });  // a rematch is a match of its own
  assert.equal(state.events.length, 2);
});

test('Total box: shown in X01 and Count-Up, left out where the sum means nothing', () => {
  appStub.__setCam(false, 0);
  delete state.settings.entry;
  for (const [gameId, shown] of [['x01', true], ['countup', true], ['cricket', false], ['clock', false]]) {
    setupMatch(['Sam'], null, gameId, gameId === 'x01' ? { start: 501, out: 'double' } : {});
    game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
    const html = sideEl.innerHTML;
    assert.ok(html.includes('class="turn'), `${gameId}: the dart slots are drawn`);
    assert.equal(html.includes('slot total'), shown, `${gameId}: Total box`);
    assert.equal(html.includes('turn nototal'), !shown, `${gameId}: three columns without it`);
  }
  state.settings.entry = 'board';
});

test('local tap-slot edit: fix Dart 1 mid-visit or during camera pullWait without undoing later darts', () => {
  appStub.__setCam(true, 2);
  const m = setupMatch(['Sam'], null, 'x01', { start: 501, out: 'double' });
  // Throw 2 darts: Dart 1 misread as Miss, Dart 2 is T20
  game.push({ t: 'dart', seg: 0, mult: 0, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  assert.ok(sideEl.innerHTML.includes('data-act="local-edit-slot" data-idx="0" data-slot="1"'));
  assert.ok(sideEl.innerHTML.includes('data-act="local-edit-slot" data-idx="1" data-slot="2"'));

  // Tap Dart 1 slot -> enters edit mode with banner
  game.localGameAct('local-edit-slot', { idx: '0', slot: '1' });
  assert.equal(game.localEditing(), true);
  assert.ok(sideEl.innerHTML.includes('Edit Dart 1'));
  assert.ok(sideEl.innerHTML.includes('slot editable editing'));

  // Tap the board on S20 -> replaces Dart 1, keeps Dart 2 (T20), still 1 dart left
  game.commitLocalBoardEdit({ seg: 20, mult: 1, x: 0, y: 120 });
  assert.equal(game.localEditing(), false);
  assert.equal(m.log.length, 2);
  assert.deepEqual([m.log[0].seg, m.log[0].mult, m.log[0].src], [20, 1, 'tap']);
  assert.deepEqual([m.log[1].seg, m.log[1].mult], [20, 3]);
  assert.equal(compute(m).score[0], 501 - 20 - 60);
  assert.equal(compute(m).turn.length, 2);

  // Throw Dart 3 (camera) -> pullWait holds all 3 darts in the slots
  game.push({ t: 'dart', seg: 19, mult: 1, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.ok(sideEl.innerHTML.includes('data-act="local-edit-slot" data-idx="0" data-slot="1"'));
  assert.ok(sideEl.innerHTML.includes('data-act="local-edit-slot" data-idx="2" data-slot="3"'));

  // Fix Dart 1 during pullWait (e.g. change S20 to T20) without touching Darts 2 & 3
  game.localGameAct('local-edit-slot', { idx: '0', slot: '1' });
  game.commitLocalBoardEdit({ seg: 20, mult: 3, x: 0, y: 103 });
  assert.equal(game.localEditing(), false);
  assert.equal(game.pullWaiting(), true);
  assert.equal(m.log.length, 3);
  assert.deepEqual([m.log[0].seg, m.log[0].mult], [20, 3]);
  assert.deepEqual([m.log[1].seg, m.log[1].mult], [20, 3]);
  assert.deepEqual([m.log[2].seg, m.log[2].mult], [19, 1]);
  assert.equal(compute(m).score[0], 501 - 60 - 60 - 19);

  // Miss button in edit mode replaces the selected dart with Miss
  game.localGameAct('local-edit-slot', { idx: '1', slot: '2' });
  game.localGameAct('local-edit-miss');
  assert.deepEqual([m.log[1].seg, m.log[1].mult, m.log[1].src], [0, 0, 'miss']);
  assert.equal(compute(m).score[0], 501 - 60 - 0 - 19);

  // Cancel exits edit mode without modifying the log
  game.localGameAct('local-edit-slot', { idx: '2', slot: '3' });
  assert.equal(game.localEditing(), true);
  game.localGameAct('local-edit-cancel');
  assert.equal(game.localEditing(), false);
  assert.equal(m.log.length, 3);

  // Remove deletes just the selected dart and exits pullWait so the 3rd dart can be thrown
  game.localGameAct('local-edit-slot', { idx: '0', slot: '1' });
  game.localGameAct('local-edit-remove');
  assert.equal(game.localEditing(), false);
  assert.equal(game.pullWaiting(), false);
  assert.equal(m.log.length, 2);
  assert.deepEqual([m.log[0].seg, m.log[0].mult], [0, 0]);
  assert.deepEqual([m.log[1].seg, m.log[1].mult], [19, 1]);
  assert.equal(compute(m).turn.length, 2);

  // Bot darts are never editable
  const botMatch = setupMatch(['Sam', 'Bot'], [null, 5], 'x01', { start: 501, out: 'double' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'bot' });
  assert.ok(!sideEl.innerHTML.includes('data-act="local-edit-slot"'));
  assert.equal(botMatch.log.length, 1);

  appStub.__setCam(false, 0);
});

test('an edit stays open when a sync gives the app a fresh copy of the match, and closes when its dart is gone', () => {
  appStub.__setCam(false, 0);
  const m = setupMatch(['Sam'], null, 'x01', { start: 501, out: 'double' });
  for (const mult of [3, 3, 1]) game.push({ t: 'dart', seg: mult === 1 ? 5 : 20, mult, src: 'tap' });
  const fresh = () => { const copy = structuredClone(appStub.match); appStub.__setMatch(copy); game.renderGame(); return copy; };
  game.localGameAct('local-fix-open');
  fresh();
  assert.ok(sideEl.innerHTML.includes('Fix last visit:'), 'the picker is still up');
  game.localGameAct('local-edit-slot', { idx: '2', slot: '3' });
  const copy = fresh();
  assert.equal(game.localEditing(), true);
  game.commitLocalBoardEdit({ seg: 20, mult: 3, x: 0, y: 103 });
  assert.equal(copy.log.length, 3);
  assert.equal(compute(copy).score[0], 501 - 180);

  game.localGameAct('local-edit-slot', { idx: '2', slot: '3' });
  appStub.__setMatch({ ...copy, log: copy.log.slice(0, 2) });  // undone in another window
  game.renderGame();
  assert.equal(game.localEditing(), false);
  setupMatch(['Sam']);
  assert.notEqual(m, copy);
});

test('local Fix last visit and bounce-out confirmation prompt', () => {
  appStub.__setCam(false, 0);
  const m = setupMatch(['Sam'], null, 'x01', { start: 501, out: 'double' });
  // Throw 3 manual darts -> visit finishes and slots clear (visitHold = 0)
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
  assert.equal(compute(m).turn.length, 0);
  assert.ok(sideEl.innerHTML.includes('data-act="local-fix-open"'), 'Fix last visit prompt shown after visit clears');

  // Open Fix last visit picker, pick Dart 1, replace with T20
  game.localGameAct('local-fix-open');
  assert.ok(sideEl.innerHTML.includes('Fix last visit:'));
  assert.ok(sideEl.innerHTML.includes('data-act="local-edit-slot" data-idx="0" data-slot="1"'));
  game.localGameAct('local-edit-slot', { idx: '0', slot: '1' });
  game.commitLocalBoardEdit({ seg: 20, mult: 3, x: 0, y: 103 });
  assert.equal(compute(m).score[0], 501 - 60 - 20 - 20);

  // Bounce-out prompt: shows Count as Miss / Ignore, and Count as Miss logs a miss dart
  assert.equal(game.onBounce(), true);
  assert.ok(sideEl.innerHTML.includes('Bounce-out?'));
  assert.ok(sideEl.innerHTML.includes('data-act="bounce-miss"'));
  game.localGameAct('bounce-ignore');
  assert.ok(!sideEl.innerHTML.includes('Bounce-out?'));
  assert.equal(m.log.length, 3);

  assert.equal(game.onBounce(), true);
  game.localGameAct('bounce-miss');
  assert.ok(!sideEl.innerHTML.includes('Bounce-out?'));
  assert.equal(m.log.length, 4);
  assert.deepEqual([m.log[3].seg, m.log[3].mult, m.log[3].src], [0, 0, 'miss']);
});

test('botPullWait setting: off by default; when on with camera, bot waits until darts are pulled out', () => {
  delete state.settings.botPullWait;
  assert.equal(game.botPullWaitOn(), false);

  state.settings.botPullWait = true;
  state.settings.botHold = 0;
  appStub.__setCam(true, 2);
  const m = setupMatch(['Sam', 'Bot'], [null, 5], 'x01', { start: 501, out: 'double' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  assert.equal(game.pullWaiting(), true);
  assert.ok(sideEl.innerHTML.includes('Bot is waiting for you to pull your darts.'));

  // Calling botThrow while still waiting for pull-out does not throw
  game.botThrow();
  assert.equal(m.log.length, 3);

  // Pulling darts out clears pullWait so the bot can throw
  assert.equal(game.onTakeout(), true);
  assert.equal(game.pullWaiting(), false);
  game.botThrow();
  assert.equal(m.log.length, 4);
  assert.equal(m.log[3].src, 'bot');

  delete state.settings.botPullWait;
  delete state.settings.botHold;
  appStub.__setCam(false, 0);
});

const siege = (log = [], opts = {}) => {
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Ann'], null, 'zombies', { diff: 'normal', pace: 'realtime', seed: 5, ...opts });
  m.log = log;
  game.renderGame();
  return m;
};
const tick = (dt, ts = 1) => ({ t: 'tick', dt, ts });
const missed = (ts = 1) => ({ t: 'dart', seg: 0, mult: 0, ts });

test('real-time siege: Undo takes back the dart, not the waves before or after it', () => {
  const m = siege([tick(1.5), missed(), tick(16), missed(), tick(2)]);
  const { wave, clock } = compute(m);
  assert.ok(wave > 1);
  game.undo();
  assert.equal(compute(m).shots[0], 1);
  assert.equal(compute(m).clock, clock);
  assert.equal(compute(m).wave, wave);
  game.undo();
  assert.equal(compute(m).shots[0], 0);
  assert.equal(compute(m).clock, clock);
  game.undo();  // no dart left: nothing happens
  assert.equal(compute(m).clock, clock);
});

test('real-time siege: an undo while the clock runs still reaches the stage as an undo', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = siege([tick(1.5), missed(), missed()]);
  game.toggleRealtime();
  for (let i = 0; i < 10; i++) t.mock.timers.tick(100);
  game.undo();
  assert.deepEqual(m.log.map(e => e.t), ['tick', 'dart', 'tick']);
  assert.equal(state.arcadeUpdates.at(-1).shrank, true);
  game.unmountArcade();
});

test('real-time siege: Undo after the fall goes back to the moment of the last dart', () => {
  const m = siege([tick(1.5), missed()]);
  while (compute(m).winner == null) m.log.push(tick(5));
  game.undo();
  assert.equal(compute(m).winner, null);
  assert.deepEqual(m.log, [tick(1.5)]);
});

test('real-time siege: hidden, reloaded or left for the menu, no time is given back; after the last two it waits for Resume', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  state.arcadeUpdates = [];
  const m = siege([tick(1.5), missed()]);
  const run = ms => { for (; ms > 0; ms -= 100) t.mock.timers.tick(100); };
  const badge = () => state.arcadeUpdates.at(-1).rt;
  assert.equal(badge().paused, true);  // as after a reload
  game.toggleRealtime();
  run(3000);
  assert.equal(compute(m).clock, 1.5);
  document.hidden = true;
  for (const fn of state.listeners.visibilitychange) fn();
  document.hidden = false;
  assert.equal(compute(m).clock, 4.5);
  assert.equal(compute(state.storeData.get('match')).clock, 4.5);
  run(2000);
  appStub.__setScreen('home');
  game.unmountArcade();
  assert.equal(compute(m).clock, 6.5);
  run(5000);
  appStub.__setScreen('game');
  game.renderGame();
  assert.equal(badge().paused, true);
  run(1000);
  assert.equal(compute(m).clock, 6.5);
  game.unmountArcade();
});

test('real-time siege: a dart sets a paused siege going again, whatever paused it', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = siege([tick(1.5), missed()]);
  const badge = () => state.arcadeUpdates.at(-1).rt;
  const pauses = { reload() {}, pause: game.toggleRealtime, undo: game.undo, 'view or quit': game.pauseSiege };
  for (const [name, pause] of Object.entries(pauses)) {
    pause();
    assert.equal(badge().paused, true, name);
    const { clock } = compute(m);
    game.push({ t: 'dart', seg: 0, mult: 0 });
    assert.equal(badge().paused, false, name);
    for (let i = 0; i < 10; i++) t.mock.timers.tick(100);
    game.push({ t: 'dart', seg: 0, mult: 0 });
    assert.ok(compute(m).clock > clock, name);
  }
  game.unmountArcade();
});

test('real-time siege: without a camera the street waits while the darts are pulled, or until the next dart', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const miss = () => game.push({ t: 'dart', seg: 0, mult: 0 });
  const rt = () => state.arcadeUpdates.at(-1).rt;
  const wait = s => { for (let i = 0; i < s * 10; i++) t.mock.timers.tick(100); };
  const m = siege([tick(1.5)]);
  miss(); miss();
  assert.equal(rt().waiting, false);
  miss();
  assert.equal(rt().waiting, true);
  const { clock } = compute(m);
  wait(9);
  miss();  // back early
  assert.equal(compute(m).clock, clock);
  assert.equal(rt().active, true);
  miss(); miss();
  wait(9.9);
  assert.equal(rt().active, false);
  wait(2);
  assert.equal(rt().active, true);
  const held = compute(m).clock;
  miss();
  assert.ok(compute(m).clock - held > 1 && compute(m).clock - held < 2.5);
  game.unmountArcade();
});

test('a siege asks about a bounce-out over the street, and has View and Quit in its bar', () => {
  stageParts.clear();
  const m = siege([missed(2)], { pace: 'turn', seed: 6 });
  assert.match(stageEl.querySelector('.zs-top-r').innerHTML, /data-act="view-open"[\s\S]*data-act="quit"/);
  assert.equal(stageEl.querySelector('.zs-top').appended, stageEl.querySelector('.zs-chopper-banner'));
  assert.equal(asksEl.hidden, true);
  assert.equal(game.onBounce(), true);
  assert.match(asksEl.innerHTML, /data-act="bounce-miss"/);
  assert.equal(asksEl.hidden, false);
  game.push({ t: 'dart', seg: 0, mult: 0 });
  assert.equal(asksEl.hidden, true);
  assert.equal(m.log.length, 2);
  assert.match(game.viewOptions(), /data-act="tv"/);
  assert.doesNotMatch(game.viewOptions(), /data-act="simple"/);
  for (const act of ['arcade-board', 'arcade-gfx', 'sfx-toggle', 'quit']) assert.match(game.viewOptions(), new RegExp(`data-act="${act}"`));  // a phone's bar leaves these out
  game.unmountArcade();
});

test('real-time siege: the street waits while it asks about a bounce-out, until the answer or its time is up', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const rt = () => state.arcadeUpdates.at(-1).rt;
  const wait = s => { for (let i = 0; i < s * 10; i++) t.mock.timers.tick(100); };
  const m = siege([tick(1.5), missed()]);
  const clock = () => compute(m).clock;
  game.toggleRealtime();
  wait(1);
  assert.equal(game.onBounce(), true);
  assert.equal(rt().waiting, true);
  wait(5);
  game.localGameAct('bounce-miss');
  assert.ok(clock() > 2.3 && clock() < 2.7, `${clock()}`);  // the second before it, none of the five
  assert.equal(rt().active, true);
  assert.equal(game.onBounce(), true);
  wait(5);
  game.localGameAct('bounce-ignore');
  assert.equal(rt().active, true);
  assert.equal(game.onBounce(), true);
  wait(12.2);  // nobody answers
  assert.equal(asksEl.hidden, true);
  assert.equal(rt().active, true);
  wait(1);
  game.push({ t: 'dart', seg: 0, mult: 0 });
  assert.ok(clock() > 3.3 && clock() < 4.1, `${clock()}`);
  game.unmountArcade();
});

test('the TV view is offered to four in a siege, two elsewhere', () => {
  const canTv = (id, n) => game.canTv(gameById(id), { players: Array(n).fill('A') });
  assert.deepEqual([canTv('zombies', 4), canTv('x01', 2), canTv('x01', 3)], [true, true, false]);
});

test('a quiet siege tick does not carry the last wave event on', () => {
  const m = siege([tick(15)]);
  assert.ok(compute(m).advanceEvents.length);
  m.log.push(tick(0.2));
  assert.deepEqual(compute(m).advanceEvents, []);
});

test('Zombie Siege TV strip shows shared health and all four co-op players', () => {
  state.settings.view = 'tv';
  setupMatch(['Abel', 'Bella', 'Cam', 'Dan'], null, 'zombies', { pace: 'turn', mode: 'coop' });
  game.renderGame();
  assert.match(tvBarEl.innerHTML, /siege-tv/);
  assert.match(tvBarEl.innerHTML, /Safehouse/);
  assert.match(tvBarEl.innerHTML, /Abel.*Bella.*Cam.*Dan/);
  assert.equal(tvBarEl.innerHTML.match(/Kills/g).length, 4);
  delete state.settings.view;
});

test('every sport keeps the final human dart visible for a second before the recap', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  for (const id of ['aussie-rules', 'baseball', 'bowling', 'curling', 'english-cricket',
    'football-soccer', 'golf', 'petanque', 'snooker', 'sumo']) {
    setupMatch(['Alice', 'Bob'], null, id, {});
    const count = id === 'snooker' ? 1 : id === 'bowling' ? 2 : 3;
    for (let i = 0; i < count; i++) game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
    t.mock.timers.tick(999);
    game.renderGame();
    assert.match(sideEl.innerHTML, /sport-tray live/, id);
    assert.doesNotMatch(sideEl.innerHTML, /data-act="noscore"|data-empty-visit/, id);
    assert.equal(hasFlash(), false, id);
    t.mock.timers.tick(1);
    assert.match(sideEl.innerHTML, /sport-shots[\s\S]*turn-summary recap[\s\S]*Alice[\s\S]*Bob/, id);
    assert.doesNotMatch(sideEl.innerHTML, /data-empty-visit/, id);
    t.mock.timers.tick(10000);
    game.renderGame();
    assert.match(sideEl.innerHTML, /data-act="next" data-empty-visit=/, id);
  }
});

test('Bowling, Curling and Pétanque keep the outgoing throws and player through the recap', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  for (const [id, throws, labels, result] of [
    ['bowling', [[20, 1, 130], [20, 1, 70]], /3 pins[\s\S]*\/ · Spare!/, '/ · Spare!'],
    ['curling', [[25, 2], [20, 3], [20, 2]], /Inner bull[\s\S]*Treble[\s\S]*Out/, 'In the house'],
    ['petanque', [[14, 1], [9, 1], [14, 2]], /Jack 14[\s\S]*\+1[\s\S]*\+2/, '+3'],
  ]) {
    setupMatch(['Alice', 'Bob'], null, id, {});
    for (const [seg, mult, radius] of throws) game.push({ t: 'dart', seg, mult, ...(radius && { x: 0, y: -radius }), src: 'tap' });
    for (const delay of [999, 1]) {
      t.mock.timers.tick(delay);
      game.renderGame();
      const html = sideEl.innerHTML;
      const tray = html.slice(html.indexOf('sport-shots'), html.indexOf('turn-summary'));
      assert.match(tray, labels, id);
      if (id === 'bowling') assert.doesNotMatch(tray, /Dart 3/);
      const summary = html.slice(html.indexOf('turn-summary')).split('class="actions"')[0];
      assert.match(summary, /Alice/, id);
      assert.ok(summary.includes(result), id);
      assert.equal(summary.includes('Bob to throw'), delay === 1, id);
    }
    t.mock.timers.tick(10000);
  }
});

test('sports flash timings prioritise finishes, changes of sides and camera removal', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  delete state.settings.flashHold;
  const dart = (seg, mult, src = 'tap') => game.push({ t: 'dart', seg, mult, src });
  function lasts(ms) {
    t.mock.timers.tick(ms - 1);
    assert.equal(hasFlash(), true);
    t.mock.timers.tick(1);
    assert.equal(hasFlash(), false);
  }
  setupMatch(['Alice', 'Bob'], null, 'aussie-rules');
  for (let i = 0; i < 3; i++) dart(20, 3);
  t.mock.timers.tick(999);
  game.renderGame();
  assert.equal(hasFlash(), false);
  assert.match(sideEl.innerHTML, /sport-shots[\s\S]*3 goals · \+18[\s\S]*turn-summary[\s\S]*Alice/);
  t.mock.timers.tick(1);
  assert.match(sideEl.innerHTML, /turn-summary recap[\s\S]*54 points[\s\S]*Maximum!/);
  lasts(2800);
  t.mock.timers.tick(5000); // allow the normal change-of-player delay to finish
  for (let i = 0; i < 3; i++) dart(1, 1);
  t.mock.timers.tick(1000);
  lasts(3500);
  setupMatch(['Alice', 'Bob'], null, 'football-soccer', { target: 1 });
  dart(25, 1);
  dart(20, 2);
  t.mock.timers.tick(5000);
  assert.equal(hasFlash(), false);
  assert.match(sideEl.innerHTML, /Alice wins by 1 goal/);

  appStub.__setCam(true, 2);
  state.autoScore = true;
  const early = setupMatch(['Alice', 'Bob'], null, 'baseball', { halfInning: 'outs' });
  const miss = { t: 'dart', seg: 0, mult: 0, src: 'cam' };
  early.log = [{ ...miss, seg: 1, mult: 1 }, miss, miss];
  dart(0, 0, 'cam');
  t.mock.timers.tick(10000);
  assert.match(sideEl.innerHTML, /Side retired!/);
  assert.match(sideEl.innerHTML, /Bob bats next/);
  assert.match(sideEl.innerHTML, /Pull darts out to continue/);
  game.onTakeout();
  assert.equal(hasFlash(), false);
  assert.match(sideEl.innerHTML, /Bob batting/);
  assert.equal(early.log.length, 4);
  setupMatch(['Alice', 'Bob'], null, 'baseball', { halfInning: 'darts' });
  for (let i = 0; i < 3; i++) dart(1, 1, 'cam');
  t.mock.timers.tick(10000);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Bob bats next/);
  assert.equal((sideEl.innerHTML.match(/Pull darts out to continue/g) || []).length, 1);
  assert.doesNotMatch(sideEl.innerHTML, /Remove darts · Switch players/);
  game.onTakeout();
  assert.equal(hasFlash(), false);
  appStub.__setCam(false, 0);
  state.autoScore = false;
  delete state.settings.visitFlash;
});

test('Sports recaps replace the visit tray, retain the scored quarter and leave match finishes prominent', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  const hit = { t: 'dart', seg: 20, mult: 1, src: 'tap' };
  for (const count of [2, 5, 23]) {
    const m = setupMatch(['Alice', 'Bob'], null, 'aussie-rules', {});
    m.log = Array(count).fill(hit);
    game.push({ ...hit });
    assert.match(sideEl.innerHTML, /sport-tray live/);
    assert.doesNotMatch(sideEl.innerHTML, /Final siren|visit-recap/);
    t.mock.timers.tick(1000);
    const html = sideEl.innerHTML;
    if (count === 23) {
      assert.match(html, /quarter-scores[\s\S]*Q4<\/th>[\s\S]*Final siren[\s\S]*Match drawn\./);
      assert.doesNotMatch(html, /visit-recap|flashwrap|class="won"/);
      t.mock.timers.tick(5000);
      game.renderGame();
      assert.match(sideEl.innerHTML, /Final siren/);
      continue;
    }
    assert.match(html, /Quarter 1 \/ 4[\s\S]*3\.0 \(18\)[\s\S]*sport-shots[\s\S]*turn-summary recap/);
    assert.match(html, /class="footy-total"/);
    assert.doesNotMatch(html, /class="sport-score/);
    assert.equal(html.includes('Quarter time'), count === 5);
    assert.match(html, /sport-tray[\s\S]*sport-note/);
    assert.match(html, count === 5 ? /Quarter 2 starts · Alice up · Hit 6 for a goal/
      : /Bob to throw · Hit 20 for a goal/);
    assert.doesNotMatch(html, /underflash|flashwrap|class="visit"/);
    t.mock.timers.tick(4000);
    assert.match(sideEl.innerHTML, /sport-shots[\s\S]*turn-summary[\s\S]*sport-action/);
    assert.doesNotMatch(sideEl.innerHTML, /visit-recap/);
  }
});

test('Aussie Rules shows the last dart immediately, cancels on undo and survives a quick takeout', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.visitFlash = true;
  state.settings.flashHold = true;
  const m = setupMatch(['Alice', 'Bob'], null, 'aussie-rules', {});
  const hit = { t: 'dart', src: 'cam', seg: 20, mult: 1, x: 0, y: 135 };
  m.log = [hit, hit];
  let marks;
  game.gameBoard.ui.showDarts = darts => { marks = darts; };
  game.push({ ...hit });
  assert.equal(marks.length, 3);
  t.mock.timers.tick(400);
  game.undo();
  t.mock.timers.tick(1000);
  assert.equal(hasFlash(), false);
  assert.equal(marks.length, 2);
  game.push({ ...hit });
  t.mock.timers.tick(500);
  game.onTakeout();
  assert.equal(hasFlash(), false);
  t.mock.timers.tick(500);
  assert.match(sideEl.innerHTML, /turn-summary recap[\s\S]*18 points/);
  assert.doesNotMatch(sideEl.innerHTML, /Pull darts out/);
  t.mock.timers.tick(2200);
  assert.equal(hasFlash(), false);
  delete state.settings.flashHold;
  state.autoScore = false;
  appStub.__setCam(false, 0);
});

test('Aussie Rules keeps the winner, margin, last darts and rematch available with flashes off', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const previous = state.settings.visitFlash;
  state.settings.visitFlash = false;
  try {
    const m = setupMatch(['Alice', 'Bot 5'], null, 'aussie-rules', {});
    const miss = { t: 'dart', seg: 0, mult: 0 };
    m.log = Array(23).fill(miss);
    game.push({ t: 'dart', seg: 8, mult: 1, src: 'tap' });
    t.mock.timers.tick(6000);
    game.renderGame();
    const html = sideEl.innerHTML;
    assert.match(html, /class="won">Bot 5<\/th>/);
    assert.match(html, /Final siren[\s\S]*Bot 5 wins by 1 point[\s\S]*sport-last/);
    assert.match(html, /data-act="rematch"/);
    assert.match(html, /data-act="matchstats"/);
    assert.doesNotMatch(html, /flashwrap|vflash|class="pcard/);
  } finally {
    state.settings.visitFlash = previous;
  }
});

test('Bot visit summary waits for the animated hit, survives redraws and gets its full hold', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  const m = setupMatch(['Bot', 'Alice'], [5, null], 'sumo', {});
  const miss = { t: 'dart', seg: 0, mult: 0, src: 'bot', x: 180, y: 0 };
  m.log = [miss, miss];
  let flights = 0;
  game.gameBoard.ui.showDarts = (darts, radius, fly) => {
    if (!fly) return;
    assert.equal(darts.length, 3);
    flights++;
    return 1080;
  };
  game.renderGame();
  game.botThrow();
  assert.equal(flights, 1);
  assert.equal(m.log.length, 3);
  assert.ok(!hasFlash());
  t.mock.timers.tick(1079);
  game.renderGame();
  assert.ok(!hasFlash());
  t.mock.timers.tick(1);
  assert.ok(hasFlash());
  t.mock.timers.tick(2499);
  assert.ok(hasFlash());
  t.mock.timers.tick(1);
  assert.ok(!hasFlash());
  assert.equal(flights, 1);
});

test('501 clears the previous visit when the countdown ends, even before the next dart', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.turnHold = 4;
  state.settings.visitFlash = true;
  try {
    for (const view of ['cards', 'tv']) {
      state.settings.view = view;
      const m = setupMatch(['Bot', 'Sam'], [5, null]);
      const hit = { t: 'dart', seg: 20, mult: 1, x: 0, y: 130, src: 'bot' };
      m.log = [hit, hit];
      let marks;
      game.gameBoard.ui.showDarts = darts => { marks = darts; };
      game.push({ ...hit });
      t.mock.timers.tick(3999);
      assert.equal(marks.length, 3);
      assert.equal(game.gameBoard.holdingDarts(), true);
      t.mock.timers.tick(1);
      assert.deepEqual(marks, []);
      assert.equal(game.gameBoard.holdingDarts(), false);
      game.renderGame();
      assert.deepEqual(marks, []);
      assert.equal(compute(m).lastVisit.total, 60);
      game.push({ ...hit, src: 'tap' });
      assert.equal(marks.length, 1);
      game.undo();
      assert.deepEqual(marks, []);
    }
  } finally {
    delete state.settings.view;
    delete state.settings.turnHold;
    delete state.settings.visitFlash;
  }
});

test('Solo 501 clears a bust after the recap and a fresh visit immediately with summaries off', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Sam'], null, 'x01', { start: 32, out: 'double' });
  const hit = { t: 'dart', seg: 20, mult: 1, x: 0, y: 130, src: 'tap' };
  let marks;
  game.gameBoard.ui.showDarts = darts => { marks = darts; };
  game.push(hit);
  game.push({ ...hit });
  assert.equal(marks.length, 2);
  t.mock.timers.tick(game.FLASH_MS);
  assert.deepEqual(marks, []);
  assert.equal(compute(m).score[0], 32);
  state.settings.visitFlash = false;
  try {
    for (let i = 0; i < 3; i++) game.push({ ...hit, seg: 1 });
    assert.deepEqual(marks, []);
  } finally { delete state.settings.visitFlash; }
});

test('Golf keeps a bot landing and recap together until 2.5s, including an early keep', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  state.settings.visitFlash = true;
  for (const early of [false, true]) {
    const m = setupMatch(['Alice', 'Bot'], [null, 5], 'golf', { holes: 9 });
    m.log.push({ t: 'dart', seg: 1, mult: 2 });
    let target, marks, highlights;
    game.gameBoard.ui.showTarget = bed => { target = bed; };
    game.gameBoard.ui.showDarts = darts => { marks = darts; };
    game.gameBoard.ui.showHighlights = beds => { highlights = beds; };
    game.renderGame();
    game.push({ t: 'dart', src: 'bot', seg: 1, mult: early ? 3 : 2 });
    if (early) game.push({ t: 'next', src: 'bot' });
    t.mock.timers.tick(2499);
    game.renderGame();
    assert.equal(target.seg, 1);
    assert.equal(highlights[0].seg, 1);
    assert.equal(marks.at(-1).seg, 1);
    assert.match(sideEl.innerHTML, /Hole 1 \/ 9.*Target 1/);
    assert.match(sideEl.innerHTML, early
      ? /Bot<\/th><td><span class="golf-mark birdie"[^>]*>2<\/span>/
      : /Bot<\/th><td><span class="golf-mark ace"[^>]*>1<\/span>/);
    assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Score recorded · Alice · Hole 2 · Aim at 2/);
    assert.doesNotMatch(sideEl.innerHTML, /vflash-darts/);
    t.mock.timers.tick(1);
    assert.equal(target.seg, 2);
    assert.deepEqual(marks, []);
    assert.equal(highlights[0].seg, 2);
    assert.match(sideEl.innerHTML, /Hole 2 \/ 9.*Target 2/);
    assert.ok(!hasFlash());
  }
});

test('A human throw interrupts bot focus even with visit summaries disabled', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  state.settings.visitFlash = false;
  try {
    const m = setupMatch(['Alice', 'Bot'], [null, 5], 'golf', { holes: 9 });
    m.log.push({ t: 'dart', seg: 1, mult: 2 });
    let target;
    game.gameBoard.ui.showTarget = bed => { target = bed; };
    game.push({ t: 'dart', src: 'bot', seg: 1, mult: 2 });
    assert.equal(target.seg, 1);
    game.push({ t: 'dart', src: 'tap', seg: 2, mult: 1 });
    assert.equal(target.seg, 2);
    assert.equal(m.log.length, 3);
  } finally { state.settings.visitFlash = true; }
});

test('Snooker holds the red for 800ms without delaying the next bot dart', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = setupMatch(['Bot', 'Alice'], [5, null], 'snooker', { singleRed: true });
  let target;
  game.gameBoard.ui.showTarget = bed => { target = bed; };
  game.push({ t: 'dart', src: 'bot', seg: 1, mult: 1 });
  t.mock.timers.tick(799);
  assert.equal(target.seg, 1);
  t.mock.timers.tick(1);
  assert.equal(target, null);
  t.mock.timers.tick(400);
  assert.equal(m.log.length, 2);
});

test('A bot finish keeps the last visit on the board until stats are requested', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = setupMatch(['Alice', 'Bot'], [null, 5], 'football-soccer', { target: 3 });
  const goal = { t: 'dart', seg: 1, mult: 2, src: 'bot', x: 51, y: 157 };
  const misses = Array(3).fill({ t: 'dart', seg: 0, mult: 0 });
  m.log = [...misses, { t: 'dart', seg: 25, mult: 2, src: 'bot' }, goal, goal, ...misses];
  let marks;
  game.gameBoard.ui.showDarts = darts => { marks = darts; };
  game.renderGame();
  game.push(goal);
  t.mock.timers.tick(5000);
  game.renderGame();
  assert.match(sideEl.innerHTML, /Bot wins by 3 goals/);
  assert.match(sideEl.innerHTML, /sport-last[\s\S]*Bot[\s\S]*D1/);
  assert.match(sideEl.innerHTML, /data-act="matchstats">Match stats/);
  assert.equal(marks.at(-1).x, 51);
  game.toggleMatchStats();
  assert.match(sideEl.innerHTML, /data-act="matchstats">Show the board/);
  game.toggleMatchStats();
  assert.equal(marks.at(-1).y, 157);
});

test('Curling shows the completed house then lets the bot start without a click', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Alice', 'Bot'], [null, 5], 'curling', { ends: 4, hammer: true });
  state.settings.visitFlash = true;
  const miss = { t: 'dart', seg: 0, mult: 0 };
  m.log = [miss, miss, miss, miss, miss];
  game.push({ t: 'dart', seg: 25, mult: 2, src: 'bot' });
  t.mock.timers.tick(2499);
  assert.equal(m.log.length, 6);
  assert.match(sideEl.innerHTML, /End 1 \/ 4.*End complete/);
  assert.doesNotMatch(sideEl.innerHTML, /Start end 2/);
  assert.match(sideEl.innerHTML, /Bot \+1/);
  t.mock.timers.tick(1);
  assert.equal(m.log.length, 6);
  assert.match(sideEl.innerHTML, /End 2 \/ 4.*6 stones left/);
  assert.match(sideEl.innerHTML, /No stones in play/);
  t.mock.timers.tick(game.BOT_WAIT);
  assert.equal(m.log.length, 7);
});

test('Camera takeout releases the completed curling end without a click', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.phoneScoring = false;
  try {
    const m = setupMatch(['Alice', 'Lee'], null, 'curling', { ends: 8 });
    m.log = Array(5).fill({ t: 'dart', seg: 0, mult: 0 });
    const bull = { t: 'dart', seg: 25, mult: 2, src: 'cam' };
    game.push(bull);
    t.mock.timers.tick(1000);
    assert.match(sideEl.innerHTML, /Lee \+1/);
    assert.equal(game.onTakeout(), true);
    t.mock.timers.tick(10000);
    assert.match(sideEl.innerHTML, /End 2 \/ 8.*6 stones left/);
    game.push(bull);
    assert.equal(m.log.length, 7);
    assert.match(sideEl.innerHTML, /End 2 \/ 8.*5 stones left/);
    assert.match(sideEl.innerHTML, /Alice holding 1/);
    assert.doesNotMatch(sideEl.innerHTML, /Start end 2/);
  } finally {
    state.autoScore = false;
    appStub.__setCam(false, 0);
  }
});

test('Sumo holds the final marker and scorecard until the next bot bout starts', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Alice', 'Bot'], [null, 5], 'sumo', { bouts: 3, boutRounds: 4 });
  const miss = { t: 'dart', seg: 0, mult: 0 };
  m.log = [{ t: 'dart', seg: 20, mult: 1 }, ...Array(22).fill(miss)];
  game.push({ ...miss, src: 'bot' });
  t.mock.timers.tick(10000);
  game.botThrow();
  assert.equal(m.log.length, 24);
  assert.match(sideEl.innerHTML, /Start bout 2/);
  assert.doesNotMatch(sideEl.innerHTML, /Score high/);
  assert.match(sideEl.innerHTML, /Ahead on steps · Alice wins/);
  assert.match(sideEl.innerHTML, /left:55%/);
  game.startNextEnd();
  assert.match(sideEl.innerHTML, /Bout 2/);
  assert.match(sideEl.innerHTML, /left:50%/);
  assert.match(sideEl.innerHTML, /10 steps to win/);
  assert.match(sideEl.innerHTML, /turn-summary[\s\S]*Bot[\s\S]*sport-action">Score high/);
  assert.doesNotMatch(sideEl.innerHTML, /sports-hint/);
  t.mock.timers.tick(game.BOT_WAIT);
  assert.equal(m.log.length, 25);
});

test('Golf keeps individual shots above the same summary in Simple and TV views', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  const { simple, view, visitFlash } = state.settings;
  try {
    for (const mode of ['cards', 'simple', 'tv']) {
      Object.assign(state.settings, { simple: mode === 'simple', view: mode === 'tv' ? 'tv' : 'cards', visitFlash: true });
      setupMatch(['Alice', 'Bob'], null, 'golf', { golfAttempts: 2, golfBest: true });
      game.renderGame();
      const check = () => {
        const html = sideEl.innerHTML;
        assert.match(html, /sport-table[\s\S]*sport-shots[\s\S]*turn-summary[\s\S]*Alice[\s\S]*Birdie · 2 strokes/);
        assert.equal(html.match(/class="slot[ "]/g)?.length, 2);
        assert.doesNotMatch(html, /simple-rem|vflash-darts|Try Double/);
      };
      game.push({ t: 'dart', seg: 1, mult: 3, src: 'tap' });
      check();
      game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
      check();
      assert.match(sideEl.innerHTML, /Double bogey · 5 strokes/);
      t.mock.timers.tick(1000);
      check();
      assert.match(sideEl.innerHTML, /Score recorded · Bob to throw/);
      t.mock.timers.tick(10000);
    }
  } finally {
    Object.assign(state.settings, { simple, view, visitFlash });
  }
});

test('World of Sports keeps the current instruction inside one card in player and TV views', () => {
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const previous = state.settings.view;
  try {
    for (const id of ['aussie-rules', 'baseball', 'bowling', 'curling', 'english-cricket',
      'football-soccer', 'golf', 'petanque', 'snooker', 'sumo']) {
      setupMatch(['Alice', 'Bob'], null, id, {});
      for (const view of ['cards', 'tv']) {
        state.settings.view = view;
        game.renderGame();
        const html = sideEl.innerHTML;
        assert.equal(html.match(/class="sport-action"/g)?.length, 1, id);
        assert.match(html, /sport-progress[\s\S]*sport-shots[\s\S]*turn-summary[\s\S]*Alice[\s\S]*sport-action/, id);
        assert.doesNotMatch(html, /sports-hint|class="tvremain"/, id);
        const panel = html.slice(html.indexOf('class="sport-progress'), html.indexOf('class="statusslot'));
        assert.doesNotMatch(panel, /undefined|NaN/, id);
      }
    }
  } finally {
    state.settings.view = previous;
  }
});

test('Baseball bot changes sides without throwing the human’s first dart', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Bot', 'Alice'], [5, null], 'baseball', {});
  const miss = { t: 'dart', seg: 0, mult: 0, src: 'bot' };
  m.log = [{ ...miss, seg: 1, mult: 1 }, miss, miss, miss];
  assert.equal(compute(m).pendingHalfInning, false);
  game.botThrow();
  assert.equal(m.log.length, 4);
  assert.equal(compute(m).current, 1);
  assert.equal(compute(m).throws.length, 4);
});

test('Voice batches stop at an early out, a same-player visit and a choice', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Alice', 'Bob'], null, 'baseball', {});
  const miss = { t: 'dart', seg: 0, mult: 0 };
  m.log = [{ ...miss, seg: 1, mult: 1 }, miss, miss];
  game.handleVoice(['miss double twenty']);
  assert.equal(m.log.length, 4);
  assert.equal(compute(m).current, 1);
  game.push({ ...miss, src: 'cam' });
  assert.equal(m.log.length, 4);
  const g = setupMatch(['Alice'], null, 'golf', {});
  game.handleVoice(['double one treble two']);
  assert.equal(g.log.length, 1);
  const sn = setupMatch(['Alice', 'Bob'], null, 'snooker', { callColour: true });
  game.handleVoice(['one seven']);
  assert.equal(sn.log.length, 1);
});

test('Voice accepts multiple warm-up darts but never carries the transcript into play', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  const m = setupMatch(['Alice']);
  const warmup = { darts: 3, thrown: [1], turn: [{ seg: 1, mult: 1 }], log: [], current: 0, done: false };
  m.warmup = warmup;
  game.handleVoice(['twenty nineteen eighteen']);
  assert.deepEqual(warmup.log.map(e => e.dart.seg), [20, 19]);
  assert.equal(m.log.length, 0);
});
test('A winning Cricket chase is called once, without an obsolete handoff', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Alice', 'Bob'], null, 'english-cricket', { cricketFormat: 'quick' });
  m.log = Array(30).fill({ t: 'dart', seg: 0, mult: 0 });
  game.push({ t: 'dart', seg: 1, mult: 1, src: 'tap' });
  assert.equal(compute(m).winner, 1);
  assert.equal(state.said.join(' ').match(/Bob wins/g)?.length, 1);
  assert.doesNotMatch(state.said.join(' '), /bats next/);
});

test('The caller announces a new opportunity once while the action updates per dart', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  setupMatch(['Alice', 'Bob'], null, 'sumo', {});
  game.push({ t: 'dart', seg: 19, mult: 1, src: 'tap' });
  game.push({ t: 'dart', seg: 10, mult: 1, src: 'tap' });
  assert.equal(state.said.join(' ').match(/for next step/g)?.length, 1);
  assert.match(sideEl.innerHTML, /Score 11\+ for next step/);
});

test('Sports hints and target pulses respect independent checkout settings', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  const m = setupMatch(['Alice', 'Bob'], null, 'sumo', {});
  m.log = [{ t: 'dart', seg: 19, mult: 1 }];
  let target;
  const ui = game.gameBoard.ui;
  t.mock.method(ui, 'showTarget', bed => { target = bed; });
  game.renderGame();
  assert.match(sideEl.innerHTML, /Try Single 20/);
  assert.deepEqual(target, { seg: 20, mult: 1 });
  state.settings.checkoutHighlight = false;
  game.renderGame();
  assert.match(sideEl.innerHTML, /Try Single 20/);
  assert.equal(target, null);
  delete state.settings.checkoutHighlight;
  state.settings.checkouts = false;
  game.renderGame();
  assert.doesNotMatch(sideEl.innerHTML, /Try Single/);
  assert.match(sideEl.innerHTML, /Score high/);
  assert.equal(target, null);
  delete state.settings.checkouts;
});

test('Football explains a draw at the cap once with or without flashes', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(false, 0);
  state.autoScore = false;
  for (const visitFlash of [false, true]) {
    state.settings.visitFlash = visitFlash;
    const m = setupMatch(['Alice', 'Bob'], null, 'football-soccer', { playLimit: 12 });
    const miss = { t: 'dart', seg: 0, mult: 0 };
    m.log = Array(71).fill(miss);
    game.push(miss);
    t.mock.timers.tick(1000);
    assert.equal(sideEl.innerHTML.match(/12 rounds complete/g)?.length, 1);
    assert.match(state.said.join(' '), /12 rounds complete · Match drawn/);
    t.mock.timers.tick(5000);
    game.renderGame();
    assert.equal(sideEl.innerHTML.match(/12 rounds complete/g)?.length, 1);
  }
  delete state.settings.visitFlash;
});

test('camera calibration holds the next human, including an early Golf keep, until ready', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 10000 });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  const dart = { t: 'dart', seg: 1, mult: 1, x: 20, y: 65, src: 'cam' };
  try {
    for (const n of [1, 3]) {
      const m = setupMatch(['Alice', 'Bob'], null, 'golf', { holes: 9 });
      for (let i = 0; i < n; i++) game.push({ ...dart });
      game.cameraReadiness('waiting');
      game.cameraRemoval(true);
      assert.equal(compute(m).current, 1);
      assert.match(sideEl.innerHTML, /Calibrating cameras/);
      assert.equal(takeoutStatus.textContent, '');
      const length = m.log.length;
      game.push({ ...dart });
      game.push({ t: 'next' });
      game.cameraReadiness('clear_board');
      t.mock.timers.tick(4000);
      assert.match(sideEl.innerHTML, /Early throw not scored/);
      assert.equal(m.log.length, length);
      assert.doesNotMatch(state.said.join(' '), /Bob/);
      game.cameraReadiness('ready');
      assert.match(takeoutStatus.textContent, /Ready to throw/);
      assert.match(state.said.join(' '), /Bob/);
      assert.equal(m.pauses.at(-1)[1] - m.pauses.at(-1)[0], 4000);
      game.push({ ...dart });
      assert.equal(compute(m).turn.length, 1);
    }
    const finished = setupMatch(['Alice', 'Bob'], null, 'x01', { start: 40, out: 'double' });
    const states = [];
    appStub.boardClaim.matchState = (id, won) => states.push([id, won]);
    game.push({ t: 'dart', seg: 20, mult: 2, src: 'cam' });
    t.mock.timers.tick(5000);
    game.renderGame();
    assert.deepEqual(states.at(-1), [finished.id, true]);
    game.cameraReadiness('waiting');
    assert.match(game.cameraWaitMessage().note, /Calibrating cameras/);
    game.cameraReadiness('ready');
    assert.equal(game.cameraWaitMessage(), null);
    assert.equal(compute(finished).winner, 0);
    assert.doesNotMatch(takeoutStatus.textContent, /Ready to throw/);
  } finally {
    delete appStub.boardClaim.matchState;
    game.cameraReadiness('disconnect');
    appStub.__setCam(false, 0);
    state.autoScore = false;
  }
});

test('a hosted helper reconnect restores readiness while the browser stays connected', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 10000 });
  state.autoScore = true;
  appStub.__setCam(true, 2);
  try {
    const m = setupMatch(['Alice', 'Bob']);
    const dart = { t: 'dart', seg: 20, mult: 1, src: 'cam' };
    game.cameraReadiness('waiting');
    t.mock.timers.tick(1000);
    appStub.__setCam(true, 0);
    game.syncHelperReadiness({ helper: false, cameras: 0 });
    assert.equal(m.pausedAt, undefined);
    appStub.__setCam(true, 2);
    game.syncHelperReadiness({ helper: true, cameras: 2, board_readiness: 'clear_board' });
    game.push({ ...dart });
    assert.equal(m.log.length, 0);
    game.syncHelperReadiness({ helper: true, cameras: 2, board_readiness: 'ready' });
    game.push({ ...dart });
    assert.equal(m.log.length, 1);
    assert.equal(game.cameraWaitMessage(), null);
  } finally {
    game.cameraReadiness('disconnect');
    appStub.__setCam(false, 0);
    state.autoScore = false;
  }
});

test('"Quit & start new game" quits the game it asked about, and no other that has taken its place', () => {
  const answer = () => { for (const fn of state.clicks) fn({ target: { closest: sel => (sel === '.quitask [data-quit]' ? { dataset: { quit: 'yes' } } : null) } }); };
  let started = 0;
  const ask = () => { state.quit = []; started = 0; game.confirmNewGame(() => { started++; }); };
  const mine = setupMatch(['A', 'B']);
  ask();
  answer();
  assert.deepEqual([state.quit, started], [[mine.id], 1]);
  setupMatch(['A', 'B']);
  ask();
  setupMatch(['C', 'D']);  // another window's game, taken up here while the question was open
  answer();
  assert.deepEqual([state.quit, started], [[], 0]);
  const open = setupMatch(['A', 'B'], null, 'x01', { start: 101, out: 'straight', legs: 1, sets: 1 });
  ask();
  const D = (seg, mult) => ({ t: 'dart', seg, mult, ts: 1 });
  appStub.__setMatch({ ...open, log: [D(20, 3), D(20, 2), D(1, 1)] });  // won meanwhile in the other window
  answer();
  assert.deepEqual([state.quit, started], [[], 0], 'a finished result is not thrown away');
});

// ---------- pulling one or two darts out ----------
const defaultOpts = g => Object.fromEntries((g.options ?? []).map(o => [o.key, o.default ?? o.choices?.[0]?.value]));
function withCamera(t, pullOut = true) {
  if (pullOut) state.features.add('pullOut');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1e6 });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.settings.turnHold = 0;
  t.after(() => { appStub.__setCam(false, 0); state.autoScore = false; delete state.settings.turnHold; state.features.delete('pullOut'); });
}
const camDart = (seg, mult = 1) => game.push({ t: 'dart', seg, mult, x: 5, y: 60, src: 'cam' });

test('pulling one or two darts out ends the visit in every game, and Undo opens it again', t => {
  withCamera(t);
  let checked = 0;
  for (const [g, extra] of [...GAMES.map(g => [g, {}]), [gameById('zombies'), { pace: 'turn' }]]) {  // real-time by default
    const players = g.minPlayers === 1 && g.maxPlayers === 1 ? ['Ann'] : ['Ann', 'Ben'];
    for (const n of [1, 2]) {
      const m = setupMatch(players, null, g.id, { ...defaultOpts(g), ...extra, seed: 7 });
      for (let i = 0; i < n; i++) camDart(1);
      const s = compute(m), at = `${g.id}, ${n}`;
      if (s.winner != null || s.turn.length !== n || s.turnOver) continue;  // the darts themselves ended the visit
      game.cameraRemoval(false);
      assert.equal(m.log.length, n, `${at}: only some pulled`);
      game.cameraRemoval(true, false);
      assert.equal(m.log.length, n, `${at}: it dropped out by itself`);
      assert.match(takeoutStatus.textContent, /Dart dropped out/, at);
      game.cameraRemoval(true);
      assert.deepEqual(m.log.slice(n).map(e => e.t), ['next'], at);
      const after = compute(m), added = after.throws.slice(n);
      assert.equal(after.turn.length, 0, at);
      assert.ok(added.length <= 3 - n && added.every(d => d.src === 'miss' && d.player === 0), at);
      // Where pressing Miss for the rest would have left the game (Golf keeps the shot instead).
      const missed = compute({ ...m, log: [...m.log.slice(0, n), ...added.map(() => ({ t: 'dart', seg: 0, mult: 0, src: 'miss' }))] });
      if (added.length) assert.deepEqual([after.current, after.round, after.winner], [missed.current, missed.round, missed.winner], at);
      else assert.ok(g.keep && after.current === 1, at);
      assert.match(takeoutStatus.textContent, added.length ? /counted as (a miss|misses)/ : /^✓ Board clear$/, at);
      game.cameraRemoval(true);
      assert.equal(m.log.length, n + 1, `${at}: a second look at the clear board`);
      game.undo();
      assert.deepEqual(compute(m).turn.map(d => d.seg), Array(n).fill(1), `${at}: undone`);
      checked++;
    }
  }
  assert.ok(checked >= GAMES.length, `${checked} visits checked`);
});

test('an early pull-out never counts against the next player, or a turn the cameras had no part in', t => {
  withCamera(t);
  const m = setupMatch(['Ann', 'Ben']);
  game.cameraRemoval(true);
  assert.equal(m.log.length, 0, 'nothing thrown');
  camDart(20); camDart(5);
  game.cameraRemoval(true);
  assert.equal(compute(m).lastVisit.total, 25);
  game.push({ t: 'dart', seg: 19, mult: 1, src: 'tap' });
  game.cameraRemoval(true);
  assert.deepEqual(compute(m).turn.map(d => d.seg), [19], 'a tapped turn is the player’s to end');
  camDart(18);
  game.cameraRemoval(true);
  assert.equal(compute(m).current, 0, 'one the cameras saw a dart of is not');

  // End turn pressed before the darts were pulled, then the next player taps a dart in.
  camDart(20);
  game.push({ t: 'next' });
  game.push({ t: 'dart', seg: 3, mult: 1, src: 'tap' });
  game.cameraRemoval(true);
  assert.deepEqual(compute(m).turn.map(d => d.seg), [3]);
});

test('a camera dart put right by hand is still pulled out like one', t => {
  withCamera(t);
  const m = setupMatch(['Ann', 'Ben']);
  camDart(20);
  game.localGameAct('local-edit-slot', { idx: 0, slot: 1 });
  game.commitLocalBoardEdit({ seg: 1, mult: 1 });
  assert.equal(m.log[0].src, 'tap');
  game.cameraRemoval(true);
  assert.equal(compute(m).current, 1);
});

test('warm-up darts pulled early end that warm-up turn', t => {
  withCamera(t);
  const m = setupMatch(['Ann', 'Ben']);
  m.warmup = createWarmup([null, null]);
  camDart(20); camDart(5);
  game.cameraRemoval(true, false);
  assert.equal(m.warmup.current, 0);
  game.cameraRemoval(true);
  assert.equal(m.warmup.current, 1);
  game.cameraRemoval(true);
  assert.equal(m.warmup.current, 1);
  assert.equal(m.log.length, 0);
});

test('online, pulling two darts out hands the turn over once, with the miss on show', t => {
  withCamera(t);
  const sent = [];
  appStub.online.enter = (type, { send }) => send();
  appStub.online.sendAct = a => { sent.push(a); return true; };
  let handed = 0;
  appStub.online.sendHandoff = () => { handed++; };
  const m = setupMatch(['Ann', 'Ben']);
  m.online = { roomId: 'r', status: 'playing', turnSeat: 0, visitStart: 0, seq: 2, myAccountId: 'a',
    seats: [{ controllerAccountId: 'a' }, { controllerAccountId: 'b' }] };
  m.log = [{ t: 'dart', seg: 20, mult: 1, src: 'cam', ts: 1 }, { t: 'dart', seg: 5, mult: 1, src: 'cam', ts: 2 }];
  game.cameraRemoval(true, false);
  assert.equal(sent.length, 0, 'dropped out by itself');
  game.cameraRemoval(true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].ev.t, 'next');
  assert.deepEqual([sent[0].turnEnd, sent[0].nextSeat, sent[0].finished], [true, 1, false]);
  assert.equal(handed, 0);

  // The server's answer: the visit stays up, and can be undone, until the hold runs out.
  m.log.push({ ...sent[0].ev });
  Object.assign(m.online, { seq: 3, holdUntil: Date.now() + sent[0].holdMs });
  game.renderGame();
  assert.equal((sideEl.innerHTML.match(/<b>Miss<\/b>/g) ?? []).length, 1);
  game.cameraRemoval(true);
  assert.equal(sent.length, 1, 'not ended twice');

  // Handed over: the board is the opponent's business now.
  Object.assign(m.online, { holdUntil: null, turnSeat: 1, visitStart: 3 });
  game.cameraRemoval(true);
  assert.equal(sent.length, 1);
});

test('pullOut off: a takeout does what the released app does', t => {
  withCamera(t, false);
  const m = setupMatch(['Ann', 'Ben']);
  camDart(20); camDart(5);
  game.cameraRemoval(true);
  assert.equal(compute(m).current, 1, 'two darts and a pull end the visit');
  assert.equal(compute(m).lastVisit.total, 25);
  assert.equal(takeoutStatus.textContent, '✓ Board clear');
  camDart(20);
  game.cameraRemoval(true, false);
  assert.equal(compute(m).current, 0, 'a drop-out does too');
  game.push({ t: 'dart', seg: 19, mult: 1, src: 'tap' });
  game.cameraRemoval(true);
  assert.equal(compute(m).current, 1, 'and a pull after a tapped dart');
  const w = setupMatch(['Ann', 'Ben']);
  w.warmup = createWarmup([null, null]);
  camDart(20);
  game.cameraRemoval(true);
  assert.deepEqual([w.warmup.current, w.warmup.turn.length], [0, 1], 'the warm-up takes no notice');
});

// ---------- the shot clock running out on one device ----------
test('shotClock: on, running out says "Time!" and records nothing; off, the rest of the visit is misses, as released', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 2e6 });
  t.after(() => { state.features.delete('shotClock'); state.settings.entry = 'board'; });
  const runOut = (on, entry) => {
    state.features[on ? 'add' : 'delete']('shotClock');
    state.settings.entry = entry;
    const m = setupMatch(['Ann', 'Ben'], null, 'x01', { start: 501, out: 'double', shotTimer: 20 });
    game.renderGame();
    if (entry === 'board') game.push({ t: 'dart', seg: 20, mult: 1, src: 'tap' });
    const before = m.log.length;
    t.mock.timers.tick(20600);
    game.renderGame();
    return { m, added: m.log.slice(before), shown: sideEl.innerHTML };
  };
  for (const entry of ['board', 'pad']) {
    const on = runOut(true, entry);
    assert.deepEqual(on.added, [], entry);
    assert.match(on.shown, /shot-clock-sec">Time!</, entry);
    const off = runOut(false, entry), s = compute(off.m);
    assert.ok(off.added.length, entry);
    assert.deepEqual([s.current, s.lastVisit.total], [1, entry === 'board' ? 20 : 0], entry);
    assert.doesNotMatch(off.shown, /shot-clock-sec">Time!</, entry);
  }
});

test('the shot clock stands while somebody found for a match online waits for an answer (screens/findmatch.js)', t => {
  t.after(() => { state.foundUp = false; });
  setupMatch(['Ann', 'Ben'], null, 'x01', { start: 501, out: 'double', shotTimer: 20 });
  for (const up of [false, true, false]) {
    state.foundUp = up;
    game.renderGame();
    game.renderGame();  // (it is drawn first, and looked at after)
    assert.match(sideEl.innerHTML, up ? /class="shot-clock paused"/ : /class="shot-clock"/);
  }
});

// ---------- a dart typed on a keyboard ----------
test('typedDarts: on, T20 and Enter is a dart; off, no key is, and the hints are the released ones', t => {
  t.after(() => state.features.delete('typedDarts'));
  const type = m => ['t', '2', '0', 'Enter'].map(key => game.typeDart({ key, shiftKey: false }, compute(m)));
  const hints = () => /kbd-hint">([^<]*)</.exec(sideEl.innerHTML)?.[1];
  let m = setupMatch(['Ann', 'Ben']);
  game.renderGame();
  assert.deepEqual(type(m), [false, false, false, false]);
  assert.equal(m.log.length, 0);
  assert.match(hints(), /^Keys: M miss .* · T TV /);
  state.features.add('typedDarts');
  m = setupMatch(['Ann', 'Ben']);
  game.renderGame();
  assert.match(hints(), /^Keys: 20, T20, .* · Shift\+T TV /);
  assert.deepEqual(type(m), [true, true, true, true]);
  assert.deepEqual(m.log.map(d => [d.seg, d.mult, d.src]), [[20, 3, 'tap']]);
});

// ---------- what somebody new starts with (web/newdefaults.js) ----------
test('newDefaults: in the TV view the whole board is there to tap, and it zooms in once cameras score', t => {
  const was = { ...state.settings };
  t.after(() => {
    appStub.__setCam(false, 0);
    state.phoneScoring = false;
    for (const k of Object.keys(state.settings)) delete state.settings[k];
    Object.assign(state.settings, was);
  });
  Object.assign(state.settings, { view: 'tv', simple: true });
  setupMatch(['Ann', 'Ben']);
  let box = null;
  game.gameBoard.ui.showTarget = (_bed, { viewBox }) => { box = viewBox ?? null; };
  const see = () => { game.renderGame(); return [box !== null, /data-act="tvcam" aria-pressed="(\w+)"/.exec(game.viewOptions())[1]]; };
  // what is saved | by hand | the board's cameras | a phone's camera
  for (const [saved, hand, cams, phone] of [['cameras', false, true, true], [undefined, true, true, true], [true, true, true, true], [false, false, false, false]]) {
    state.settings.tvCam = saved;
    assert.deepEqual(see(), [hand, String(hand)], `${saved}, by hand`);
    appStub.__setCam(true, 2);
    assert.deepEqual(see(), [cams, String(cams)], `${saved}, with cameras`);
    appStub.__setCam(false, 0);
    state.phoneScoring = true;
    assert.deepEqual(see(), [phone, String(phone)], `${saved}, with a phone's camera`);
    state.phoneScoring = false;
  }
  // the sports are framed in every view, so they are for somebody new as well
  setupMatch(['Ann', 'Ben'], null, 'golf', {});
  game.gameBoard.ui.showTarget = (_bed, { viewBox }) => { box = viewBox ?? null; };
  state.settings.tvCam = 'cameras';
  assert.deepEqual(see(), [true, 'true']);
  state.settings.tvCam = false;
  assert.deepEqual(see(), [false, 'false']);
});

test('newDefaults: on a phone the TV view waits for the cameras, or until it is turned on there', t => {
  const was = { ...state.settings };
  t.after(() => {
    appStub.__setCam(false, 0);
    state.onPhone = state.phoneGameEnabled = false;
    state.autoScore = true;
    for (const k of Object.keys(state.settings)) delete state.settings[k];
    Object.assign(state.settings, was);
  });
  setupMatch(['Ann', 'Ben']);
  const tv = () => /data-act="tv" aria-pressed="(\w+)"/.exec(game.viewOptions())[1] === 'true';
  const see = () => { game.renderGame(); return tv(); };
  const given = () => Object.assign(state.settings, { view: 'tv', tvCam: 'cameras', phoneTv: 'cameras' });
  given();
  state.autoScore = true;
  assert.equal(see(), true, 'on a computer it is there from the start');
  state.onPhone = true;
  assert.equal(see(), true, 'and so it is on a phone with the layout from before');
  state.phoneGameEnabled = true;
  assert.equal(see(), false);
  appStub.__setCam(true, 2);
  assert.equal(see(), true, 'the cameras score');
  state.autoScore = false;
  assert.equal(see(), false, 'paused: darts are tapped again');
  state.autoScore = true;
  appStub.__setCam(false, 0);
  game.toggleTv();
  assert.deepEqual([see(), state.settings.view, state.settings.phoneTv], [true, 'tv', true], 'turned on here');
  game.toggleTv();
  assert.deepEqual([see(), state.settings.view], [false, 'cards'], 'and off');
  // chosen by somebody who was not given it: as ever
  delete state.settings.phoneTv;
  state.settings.view = 'tv';
  assert.equal(see(), true);
});

test('99 Darts and Free Mode offer video replay when camera scoring is available and replay enabled', t => {
  const was = state.autoScore, video = state.settings.visitVideo;
  t.after(() => {
    appStub.__setCam(false, 0);
    state.autoScore = was;
    state.settings.visitVideo = video;
    delete state.replay; delete state.clips;
  });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.replay = 'ready';
  state.clips = [{ key: 'a' }];
  for (const id of ['d99', 'free']) {
    setupMatch(['Ann'], null, id, {});
    for (const enabled of [true, false]) {
      state.settings.visitVideo = enabled;
      game.renderGame();
      assert.equal(sideEl.innerHTML.includes('data-act="replay-video"'), enabled, id);
    }
  }
});

test('on a phone the video of a throw and the picture of a finish are among the Options until the match is over', t => {
  const was = state.autoScore;
  t.after(() => {
    appStub.__setCam(false, 0);
    state.onPhone = state.phoneGameEnabled = false;
    state.autoScore = was;
    delete state.replay; delete state.clips; delete state.finish;
  });
  const m = setupMatch(['Ann', 'Ben'], null, 'x01', { start: 101, out: 'double' });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.replay = 'ready';
  const both = /data-act="(replay-video|save-checkout)">([^<]+)</g;
  const see = () => { game.renderGame(); return [sideEl.innerHTML, game.viewOptions()].map(html => [...html.matchAll(both)].map(b => b[2])); };
  const names = ['Video replay', 'Save checkout · 60'];
  state.onPhone = state.phoneGameEnabled = true;
  assert.deepEqual(see(), [[], []], 'nothing to keep yet');
  state.clips = [{ key: 'a' }];
  assert.deepEqual(see(), [[], ['Video replay']]);
  state.finish = { total: 60 };  // (of the leg before)
  assert.deepEqual(see(), [[], names]);
  assert.match(game.viewOptions(), /^<button class="ghost" data-act="replay-video">/, 'they come first');
  state.phoneGameEnabled = false;
  assert.deepEqual(see(), [names, []], 'the layout from before has them in its row of buttons');
  state.phoneGameEnabled = true;
  for (const [seg, mult] of [[20, 3], [1, 1], [20, 2]]) m.log.push({ t: 'dart', seg, mult });
  assert.deepEqual(see(), [names, []], 'and so has this one when the match is over');
});

test('newDefaults: View has a switch for the caller, with the feature on and where there is a voice', t => {
  const voice = state.settings.voice;
  t.after(() => { state.features.delete('newDefaults'); state.settings.voice = voice; state.noVoice = false; });
  setupMatch(['Ann', 'Ben']);
  const caller = on => {
    state.settings.voice = on;
    game.renderGame();
    return /data-act="caller-toggle" aria-pressed="(\w+)">([^<]+)</.exec(game.viewOptions())?.slice(1) ?? null;
  };
  assert.equal(caller(true), null);
  state.features.add('newDefaults');
  assert.deepEqual([caller(true), caller(false)], [['true', 'Voice caller: on'], ['false', 'Voice caller: off']]);
  state.noVoice = true;
  assert.equal(caller(true), null);
});

test('with "Call each dart" on, every dart is said as it lands, and the visit\'s total after the third', t => {
  const was = { eachDart: state.settings.eachDart };
  t.after(() => { state.settings.eachDart = was.eachDart; });
  const said = on => {
    state.settings.eachDart = on;
    setupMatch(['Ann', 'Ben']);
    game.renderGame();
    state.said.length = 0;
    for (const [seg, mult] of [[20, 3], [5, 1], [0, 0]]) game.push({ t: 'dart', seg, mult, src: 'tap' });
    return [...state.said];
  };
  assert.deepEqual(said(true).map(s => s.split('. ')[0]), ['Treble 20', '5', 'Miss']);
  assert.match(said(true)[2], /^Miss\. 65\b/);
  assert.match(said(false).join('|'), /^\|*65\b/);
});

// ---------- the TV view with Simple on: on a phone the card stands in for the bar of scores under the board ----------
const inTvSimple = (t, more = {}) => {
  const was = { ...state.settings };
  t.after(() => { for (const k of Object.keys(state.settings)) delete state.settings[k]; Object.assign(state.settings, was); });
  Object.assign(state.settings, { view: 'tv', simple: true, ...more });
};
test('TV view and Simple: the card has the others\' scores, and the legs and sets of a match that has them', t => {
  inTvSimple(t);
  const card = (gameId, opts) => {
    setupMatch(['Ann', 'Ben'], null, gameId, opts);
    game.renderGame();
    const html = sideEl.innerHTML, line = /<div class="simple-others( in-bar)?">(.*?)<\/div>/.exec(html);
    return [html.includes('class="simple-rem nobar"'), !!line?.[1], line?.[2].replace(/<\/span>\s*<span[^>]*>/g, ' | ').replace(/<[^>]+>/g, '').trim() ?? null];
  };
  const x01 = more => card('x01', { start: 501, out: 'double', ...more });
  assert.deepEqual(x01({ legs: 1 }), [true, true, 'Ben: 501']);
  assert.deepEqual(x01({ legs: 3 }), [true, true, 'Ben: 501 | Legs: Ann 0, Ben 0']);
  assert.deepEqual(x01({ legs: 3, sets: 3 }), [true, true, 'Ben: 501 | Sets: Ann 0, Ben 0 | Legs: Ann 0, Ben 0']);
  assert.deepEqual(card('clock', {}).slice(0, 2), [true, true]);
  assert.equal(card('golf', {})[0], false);  // the sports have a layout of their own
  delete state.settings.view;  // no bar there to stand in for, but just as short
  assert.deepEqual(x01({ legs: 3 }), [true, false, 'Ben: 501']);
  assert.equal(card('golf', {})[0], false);
});

test('newDefaults: in Cricket, Simple mode has everybody\'s marks in place of how many numbers are closed', t => {
  inTvSimple(t);
  t.after(() => state.features.delete('newDefaults'));
  const card = (on, gameId = 'cricket', opts = {}) => {
    state.features[on ? 'add' : 'delete']('newDefaults');
    setupMatch(['Ann', 'Ben'], null, gameId, opts);
    for (const [seg, mult] of [[20, 3], [19, 1]]) game.push({ t: 'dart', seg, mult, src: 'tap' });
    return sideEl.innerHTML;
  };
  const has = (html, ...what) => what.map(x => html.includes(x));
  const marked = 'class="simple-rem nobar marked" style="--rows:2;--len:3">', plain = 'class="simple-rem nobar" role="status">';
  const parts = [marked, plain, 'aria-label="closed"', 'aria-label="one mark"', '1/7 closed', 'class="simple-others'];
  assert.deepEqual(has(card(false), ...parts), [false, true, false, false, true, true]);
  assert.deepEqual(has(card(true), ...parts), [true, false, true, true, false, false]);
  assert.ok(sideEl.innerHTML.includes('pts in-bar'));
  delete state.settings.view;  // no bar there with the scores
  assert.deepEqual(has(card(true), marked, 'class="pts"', 'pts in-bar'), [true, true, false]);
  assert.deepEqual(has(card(true, 'x01', { start: 501, out: 'double' }), 'simple-marks', plain), [false, true]);
});

test('TV view and Simple: a visit\'s total is laid over the card, which keeps its room; with no card there, it has the side', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  inTvSimple(t, { flashHold: 'time' });
  const visit = () => {
    setupMatch(['Ann', 'Ben']);
    game.renderGame();
    for (const [seg, mult] of [[20, 3], [20, 1], [5, 1]]) game.push({ t: 'dart', seg, mult, src: 'tap' });
    assert.ok(hasFlash());
    const html = sideEl.innerHTML;
    return ['class="flashwrap"', 'class="simple-board"', 'tv-flash', '<div class="big">85</div>'].map(x => html.includes(x));
  };
  assert.deepEqual(visit(), [true, true, false, true]);
  state.settings.simple = false;
  assert.deepEqual(visit(), [false, false, true, true]);
});
