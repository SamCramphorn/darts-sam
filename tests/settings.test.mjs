// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const appEl = { innerHTML: '' };
const state = {
  account: { hosted: false, locked: false, account: null },
  settings: { voice: false, sfx: true },
  voiceNames: ['Daniel'],
  voiceNone: false,
  storeData: new Map(),
};

globalThis.__settingsTestState = state;
globalThis.__settingsTestAppEl = appEl;
globalThis.matchMedia = () => ({ matches: false });
globalThis.document = {
  querySelector: () => null,
};

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../i18n.js']);
export async function resolve(spec, ctx, next) {
  const parent = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/settings\\.js$/.test(parent) && !REAL.has(spec)) {
    return { url: 'settings-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(parent), shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('settings-stub:///')) return next(url, ctx);
  const u = new URL(url);
  const spec = decodeURIComponent(u.pathname.slice(1));
  const from = fileURLToPath(u.searchParams.get('from'));
  const src = readFileSync(from, 'utf8');
  const m = [...src.matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m ? m[1].replace(/\\s+/g, ' ').split(',').map(s => s.trim()).filter(Boolean) : [];
  if (spec === '../app.js') {
    const map = {
      $app: 'globalThis.__settingsTestAppEl',
      THEMES: '[{ id: "classic", name: "Classic", blurb: "Plain" }]',
      account: 'globalThis.__settingsTestState.account',
      applyTheme: '() => ({ id: "classic", name: "Classic" })',
      cast: '{ available: () => false, connected: () => false, deviceName: () => "" }',
      depth: '0',
      esc: 's => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")',
      fit: '() => {}',
      icon: '() => ""',
      mark: '() => {}',
      pageFoot: '() => ""',
      pageHead: '() => ""',
      players: '[]',
      refreshStatus: '() => {}',
      replayStatus: '() => globalThis.__settingsTestState.replayStatus',
      screen: '"home"',
      setScreen: '() => {}',
      settings: 'globalThis.__settingsTestState.settings',
      sfxOn: '() => globalThis.__settingsTestState.settings.sfx !== false',
      store: '{ get: (k, d) => globalThis.__settingsTestState.storeData.get(k) ?? d }',
      voice: '{ none: () => globalThis.__settingsTestState.voiceNone, voices: () => globalThis.__settingsTestState.voiceNames }',
    };
    return {
      format: 'module',
      source: names.map(n => 'export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';').join('\\n'),
      shortCircuit: true,
    };
  }
  if (spec === './game.js') {
    return {
      format: 'module',
      source: [
        'export const BOT_HOLD_MAX = 30, BOT_HOLD_USUAL = 8, TURN_HOLD_MAX = 30, TURN_HOLD_USUAL = 4, VISIT_HOLD_MAX = 15;',
        'export const botHoldSecs = () => 8;',
        'export const botPullWaitOn = () => globalThis.__settingsTestState.settings.botPullWait === true;',
        'export const turnHoldSecs = () => 4;',
        'export const visitHoldSecs = () => 0;',
        'export const flashOn = () => globalThis.__settingsTestState.settings.visitFlash !== false;',
        'export const flashHoldOn = () => globalThis.__settingsTestState.settings.flashHold !== false;',
        'export const simpleOn = () => globalThis.__settingsTestState.settings.simple === true;',
      ].join('\\n'),
      shortCircuit: true,
    };
  }
  if (spec === './earned.js') {
    return {
      format: 'module',
      source: [
        'export const achievementsOn = () => globalThis.__settingsTestState.settings.achievements !== false;',
        'export const photosOn = () => globalThis.__settingsTestState.settings.photos ?? true;',
      ].join('\\n'),
      shortCircuit: true,
    };
  }
  const map = {
    share: 'null',
    sharePanel: '() => ""',
    accountPanel: '() => ""',
    feedbackBox: '() => ""',
    renderLanding: '() => {}',
    playersPanel: '() => ""',
    aboutPanel: '() => ""',
    appRelease: '() => "1.0.0"',
    boardsPanel: '() => ""',
    wallName: '() => ""',
    refreshLink: 'async () => false',
  };
  return {
    format: 'module',
    source: names.map(n => 'export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';').join('\\n'),
    shortCircuit: true,
  };
}
`;
register(`data:text/javascript;base64,${Buffer.from(loader).toString('base64')}`, import.meta.url);

const { renderSettings, settingsView } = await import('../web/screens/settings.js');

function inGameSections(html) {
  const start = html.indexOf('<h2>In game</h2>');
  assert.ok(start >= 0, 'In game section exists');
  const end = html.indexOf('</section><section class="sect', start);
  const block = end >= 0 ? html.slice(start, end) : html.slice(start);
  return [...block.matchAll(/<section class="setgroup"[^>]*>\s*<h3 class="setgroup-head">([^<]+)<\/h3>([\s\S]*?)<\/section>/g)]
    .map(([, title, body]) => ({ title, body }));
}

test('settings In game orders all settings under clear labelled sections', () => {
  state.account.hosted = false;
  state.replayStatus = 'ready';
  Object.assign(state.settings, { voice: true, sfx: true, visitFlash: true, checkouts: true });
  settingsView.tab = 'game';
  renderSettings();

  const sections = inGameSections(appEl.innerHTML);
  assert.deepEqual(sections.map(s => s.title), [
    'Sound and voice',
    'Visits and turns',
    'Checkouts',
    'Against the computer',
    'Achievements',
    'TV view and streaming',
  ]);

  assert.match(sections[0].body, /Sound effects[\s\S]*Voice caller[\s\S]*<div class="setsub">[\s\S]*Call each dart[\s\S]*data-voicename/);
  assert.match(sections[1].body, /Show each visit's score large[\s\S]*<div class="setsub">[\s\S]*Keep score up until darts are pulled[\s\S]*<\/div>[\s\S]*Keep my darts up after a visit[\s\S]*Off \(clear at once\)[\s\S]*Leaves your three darts on the board[\s\S]*Delay between turns \(2\+ players\)[\s\S]*Simple mode/);
  assert.match(sections[2].body, /Checkout hints[\s\S]*<div class="setsub">[\s\S]*Highlight checkout bed on the board/);
  assert.match(sections[3].body, /Show the bot's darts landing[\s\S]*Bot waits before it throws/);
  assert.match(sections[4].body, /Show achievements as they are earned[\s\S]*Keep a picture of the board with an achievement/);
  assert.match(sections[5].body, /aria-checked="true" data-visit-video="off"/);
  assert.match(sections[5].body, /Camera close-up in TV view[\s\S]*TV display and Chromecast[\s\S]*OBS live scoreboard overlay/);
});

test('settings In game hides conditional sub-settings when their parent toggle is off and adapts TV section when hosted', () => {
  state.account.hosted = true;
  state.replayStatus = 'unlinked';
  Object.assign(state.settings, { voice: false, sfx: true, visitFlash: false, checkouts: false });
  settingsView.tab = 'game';
  renderSettings();

  const sections = inGameSections(appEl.innerHTML);
  assert.deepEqual(sections.map(s => s.title), [
    'Sound and voice',
    'Visits and turns',
    'Checkouts',
    'Against the computer',
    'Achievements',
    'TV view',
  ]);

  assert.doesNotMatch(sections[0].body, /Call each dart|setsub/);
  assert.doesNotMatch(sections[1].body, /Keep score up until darts are pulled|setsub/);
  assert.doesNotMatch(sections[2].body, /Highlight checkout bed on the board|setsub/);
  assert.doesNotMatch(sections[5].body, /Video replay|OBS live scoreboard overlay/);
});

test('hosted TV view keeps the replay preference available while waiting for the linked computer', () => {
  state.account.hosted = true;
  settingsView.tab = 'game';
  function tv(status) {
    state.replayStatus = status;
    renderSettings();
    return inGameSections(appEl.innerHTML).find(s => s.title === 'TV view').body;
  }
  assert.match(tv('offline'), /Connect your linked computer/);
  assert.match(tv('update'), /Update Darts S.A.M on your linked computer/);
  assert.match(tv('update'), /data-visit-video="off"/);
  assert.match(tv('ready'), /aria-checked="true" data-visit-video="off"[\s\S]*Video replay[\s\S]*through the site/);
  state.settings.visitVideo = false;
  for (const status of ['offline', 'update', 'ready']) {
    assert.match(tv(status), /aria-checked="false" data-visit-video="on"/);
  }
  assert.doesNotMatch(tv('ready'), /OBS live scoreboard overlay/);
});
