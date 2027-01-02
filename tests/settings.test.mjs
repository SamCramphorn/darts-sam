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
  players: [],
  boards: [],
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
const REAL = new Set(['../i18n.js', '../sync.js', '../boards.js', '../tournament.js', './settings.js']);
export async function resolve(spec, ctx, next) {
  const parent = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/(settings|playerspanel|boardspanel)\\.js$/.test(parent) && !REAL.has(spec)) {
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
      players: 'globalThis.__settingsTestState.players',
      boards: 'globalThis.__settingsTestState.boards',
      countriesFor: '() => []',
      flagCode: '() => ""',
      flagHtml: '() => ""',
      grams: 'g => g + "g"',
      setsOf: '() => []',
      MAX_PLAYERS: '4',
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
    dailyCardEnabled: '() => !!globalThis.__settingsTestState.dailyCard',
    featureOn: 'name => !!globalThis.__settingsTestState[name]',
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
const { playersPanel, roster } = await import('../web/screens/playerspanel.js');
const { boardsPanel, bench } = await import('../web/screens/boardspanel.js');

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
  assert.match(sections[1].body, /aria-checked="false" data-advanceafterthree="on"[\s\S]*Advance after three darts/);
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

test('Settings desktop tabs expose WAI-ARIA tablist, tab, aria-selected, tabindex and active tabpanel roles', () => {
  state.account.hosted = false;
  settingsView.tab = 'game';
  renderSettings();

  const html = appEl.innerHTML;
  assert.match(html, /<div class="row tabs stabs" role="tablist" aria-label="Settings">/);
  assert.match(html, /<button id="stab-game" class="on" role="tab" aria-selected="true" aria-controls="sect-game" tabindex="0" data-stab="game">In game<\/button>/);
  assert.match(html, /<button id="stab-look" class="" role="tab" aria-selected="false" aria-controls="sect-look" tabindex="-1" data-stab="look">Theme<\/button>/);
  assert.match(html, /<section class="sect on" id="sect-game" role="tabpanel" aria-labelledby="stab-game">/);
  assert.match(html, /<section class="sect " id="sect-look"><h2>Theme<\/h2>/);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 1);
});

test('In game leads the tabs and the list, and is what Settings opens on (gameSettingsFirst)', () => {
  state.account.hosted = false;
  const first = () => {
    Object.assign(settingsView, { tab: '', open: false });
    renderSettings();
    return [settingsView.tab, appEl.innerHTML.match(/data-stab="(\w+)"/)[1], appEl.innerHTML.match(/data-sopen="(\w+)"/)[1], settingsView.open];
  };
  assert.deepEqual(first(), ['players', 'players', 'players', false]);
  try {
    state.gameSettingsFirst = true;
    assert.deepEqual(first(), ['game', 'game', 'game', false]);
    assert.equal(appEl.innerHTML.match(/data-stab="game"/g).length, 1);
    assert.match(appEl.innerHTML, /data-stab="players"[\s\S]*data-stab="look"/);
  } finally { delete state.gameSettingsFirst; }
});

test('Players and Boards panels mark errors with role="alert" and confirmations with role="status"', () => {
  state.players.splice(0, state.players.length, { id: 1, name: 'Sam' });
  Object.assign(roster, {
    open: 1,
    dartsForm: 'new',
    dartsError: { at: 1, text: 'Duplicate darts name' },
    formError: 'Name already taken',
    renameFailed: 1,
    refused: null,
    removeArmed: 1,
  });
  let pHtml = playersPanel();
  assert.match(pHtml, /<p class="warn" role="alert">Duplicate darts name<\/p>/);
  assert.match(pHtml, /<p class="warn" role="alert">Name already taken<\/p>/);
  assert.match(pHtml, /<p class="muted small" role="status">They leave the lists\./);

  Object.assign(roster, { renameFailed: null, refused: 1, formError: 'Sam is still in Cup.', removeArmed: false });
  pHtml = playersPanel();
  assert.match(pHtml, /<p class="warn" role="alert">Sam is still in Cup\.<\/p>/);

  state.boards.splice(0, state.boards.length, { id: 'b1', brand: 'Winmau', model: 'Blade 6', down: null, up: 1000 });
  Object.assign(bench, { open: 'b1', ask: null, error: 'Pick a valid date', note: 'Saved.' });
  const bHtml = boardsPanel();
  assert.match(bHtml, /<p class="warn" role="alert">Pick a valid date<\/p>/);
  assert.match(bHtml, /<p class="muted small" role="status">Saved\.<\/p>/);
});

test('Help keeps the tour, the demo and the reminder once they are only for new players on Home (dailyCard)', () => {
  const links = () => { renderSettings(); return (appEl.innerHTML.match(/id="sect-help"[^]*?<\/section>/)[0].match(/data-act="[\w-]+"/g) ?? []).join(' '); };
  try {
    state.dailyCard = true;
    assert.equal(links(), 'data-act="feature-tour" data-act="practice-demo" data-act="practice-reminder"');
  } finally { delete state.dailyCard; }
  assert.equal(links(), '', 'off: as released');
});

test('TRN-01: Settings > In game renders Mental math pause, Visual callout captions, and Guided Learn 501 hints', () => {
  renderSettings();
  const html = appEl.innerHTML;
  assert.match(html, /data-mentalmath/);
  assert.match(html, /Mental math pause/);
  assert.match(html, /data-captions="on"/);
  assert.match(html, /Visual callout captions/);
  assert.match(html, /data-learn501="on"/);
  assert.match(html, /Guided Learn 501 hints/);
});
