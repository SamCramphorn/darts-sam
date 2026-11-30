// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const fakeEl = () => ({
  innerHTML: '', textContent: '', hidden: false,
  classList: { toggle() {}, add() {}, remove() {} },
  toggleAttribute() {}, addEventListener() {}, setAttribute() {},
  querySelector: () => fakeEl(),
});

const sideEl = fakeEl();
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
};

globalThis.__flashHoldState = state;
globalThis.matchMedia = () => ({ matches: false });
globalThis.requestAnimationFrame = () => 0;
globalThis.setInterval = () => 0;
globalThis.document = {
  addEventListener: () => {},
  querySelector: sel => (sel === '.side' ? sideEl : fakeEl()),
  querySelectorAll: () => [],
  getElementById: () => fakeEl(),
};

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../engine.js', '../tv-camera.js', '../voice.js', '../speech.js', '../sync.js', '../bot.js', '../banter.js', '../routine.js', '../i18n.js']);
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
  if (spec === '../board.js') {
    const realBoard = new URL('../board.js', u.searchParams.get('from')).href;
    return {
      format: 'module',
      source: 'export { dartLabel, label, spoken, value } from ' + JSON.stringify(realBoard) + '; export const buildBoard = () => ({ showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] });',
      shortCircuit: true,
    };
  }
  if (spec === '../app.js') {
    const map = {
      $app: 'globalThis.__flashHoldAppEl',
      account: '{}',
      atmosphereOn: '() => false',
      autoScoreOn: '() => globalThis.__flashHoldState.autoScore',
      cameraCount: '0',
      careerOpt: '() => false',
      connected: 'false',
      dartsName: '() => ""',
      data: '{ saveMatch() {} }',
      esc: 's => String(s)',
      fit: '() => {}',
      flagHtml: '() => ""',
      goHome: '() => {}',
      icon: '() => ""',
      mark: '() => {}',
      match: 'undefined',
      phone: '{ scoring: () => globalThis.__flashHoldState.phoneScoring }',
      queueSync: '() => {}',
      refreshStatus: '() => {}',
      say: '() => {}',
      sayBanter: '() => {}',
      screen: '"game"',
      setMatch: 'm => { globalThis.__flashHoldState.match = m; }',
      setScreen: 's => { globalThis.__flashHoldState.screen = s; }',
      setsOf: '() => []',
      settings: 'globalThis.__flashHoldState.settings',
      sfx: '{ dart() {}, win() {}, bust() {}, ton() {}, ambienceStop() {} }',
      sfxOn: '() => false',
      speech: '{ active: () => false, supported: () => false, stop() {} }',
      store: '{ get: (k, d) => globalThis.__flashHoldState.storeData.get(k) ?? d, set: (k, v) => globalThis.__flashHoldState.storeData.set(k, v) }',
      tracker: '{ entered() {}, moved() {}, undone() {} }',
    };
    const code = names.map(n => {
      if (n === 'match') return 'export let match = null; export function __setMatch(m) { match = m; }';
      if (n === 'connected') return 'export let connected = false; export function __setCam(c, n) { connected = c; cameraCount = n; }';
      if (n === 'cameraCount') return 'export let cameraCount = 0;';
      return 'export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';';
    }).join('\\n');
    return { format: 'module', source: code, shortCircuit: true };
  }
  const code = names.map(n => {
    if (n === 'WARMUP_STEPS') return 'export const WARMUP_STEPS = [];';
    if (n === 'menu') return 'export const menu = {};';
    if (n === 'bases') return 'export const bases = null;';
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
const { newMatch } = await import('../web/engine.js');
const game = await import('../web/screens/game.js');

let nextId = 1;
function setupMatch(players, bots = null) {
  const m = newMatch('x01', players, { start: 501, out: 'double' });
  m.id = `fh${nextId++}`;
  if (bots) m.bots = bots;
  state.match = m;
  appStub.__setMatch(m);
  game.gameBoard.ui = { showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] };
  sideEl.innerHTML = '';
  return m;
}

const hasFlash = () => sideEl.innerHTML.includes('class="vflash');

test('camera scoring: score stays on screen past FLASH_MS until darts are pulled out (default on)', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] });
  appStub.__setCam(true, 2);
  state.autoScore = true;
  state.phoneScoring = false;
  delete state.settings.flashHold;
  assert.equal(game.flashHoldOn(), true);

  setupMatch(['Sam']);
  game.push({ t: 'dart', seg: 20, mult: 3, src: 'cam' });
  game.push({ t: 'dart', seg: 20, mult: 1, src: 'cam' });
  game.push({ t: 'dart', seg: 5, mult: 1, src: 'cam' });
  assert.equal(hasFlash(), true);
  assert.ok(sideEl.innerHTML.includes('<div class="big">85</div>'));

  // Still visible well after the usual 2.2s flash duration
  t.mock.timers.tick(10000);
  assert.equal(hasFlash(), true);

  // Pulling the darts out clears the visit score immediately
  assert.equal(game.onTakeout(), true);
  assert.equal(hasFlash(), false);

  appStub.__setCam(false, 0);
  t.mock.timers.reset();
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
