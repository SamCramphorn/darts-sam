// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { newMatch } from '../web/engine.js';
import { dayKey, recordPracticeDay, recordWarmupStep } from '../web/routine.js';

const storeMap = new Map();
const appEl = {
  innerHTML: '',
  querySelector: () => null,
  querySelectorAll: () => [],
};
const state = {
  players: [
    { id: 1, name: 'Sam' },
    { id: 2, name: 'Alex' },
  ],
  darts: [
    { id: 'd1', player: 1, name: 'Old Brass', grams: 22 },
    { id: 'd2', player: 1, name: 'Match Tungsten', grams: 24 },
  ],
  activeDartId: 'd2',
  setup: { gameId: 'x01', players: [1], bot: 4, opts: {}, darts: { 1: 'd2' } },
  settings: { heatMode: 'dots' },
  account: { locked: false, guest: false, showHubIntro: () => false },
  match: null,
  screen: 'hub',
  statsPayload: null,
  loadStatsCalls: [],
};

globalThis.__hubTestState = state;
globalThis.__hubTestAppEl = appEl;
globalThis.__hubTestStore = {
  get: (k, d) => (storeMap.has(k) ? storeMap.get(k) : d),
  set: (k, v) => storeMap.set(k, v),
};
globalThis.location = { hash: '' };
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.matchMedia = () => ({ matches: false });

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL_HUB = new Set(['../practice.js', '../engine.js', '../bot.js', '../stats.js', '../routine.js', '../i18n.js', '../teams.js', '../online.js']);
const REAL_STATS = new Set(['../games/index.js', '../engine.js', '../board.js', '../stats.js', '../boards.js', '../i18n.js', '../teams.js']);
export async function resolve(spec, ctx, next) {
  const parent = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/hub\\.js$/.test(parent) && !REAL_HUB.has(spec)) {
    return { url: 'hub-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(parent), shortCircuit: true };
  }
  if (/\\/web\\/screens\\/stats\\.js$/.test(parent) && !REAL_STATS.has(spec)) {
    return { url: 'hub-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(parent), shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('hub-stub:///')) return next(url, ctx);
  const u = new URL(url);
  const spec = decodeURIComponent(u.pathname.slice(1));
  const from = fileURLToPath(u.searchParams.get('from'));
  const src = readFileSync(from, 'utf8');
  const m = [...src.matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m ? m[1].replace(/\\s+/g, ' ').split(',').map(s => s.trim()).filter(Boolean) : [];
  if (spec === '../app.js') {
    const map = {
      $app: 'globalThis.__hubTestAppEl',
      BOT: '0',
      Machine: '() => "Server"',
      machine: '() => "server"',
      account: 'globalThis.__hubTestState.account',
      boards: '[]',
      connected: 'true',
      dartsFor: 'id => globalThis.__hubTestState.activeDartId',
      dartsName: 'id => globalThis.__hubTestState.darts.find(d => d.id === id)?.name ?? "?"',
      data: '{ waitingGames: () => 0, waitingSheets: () => globalThis.__hubTestState.waiting ?? [], sheet: () => null, quitMatch: () => {}, sync: async () => true }',
      esc: 's => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")',
      fit: '() => {}',
      grams: 'g => g == null ? "" : g + "g"',
      loadStats: 'async path => { globalThis.__hubTestState.loadStatsCalls.push(path); return globalThis.__hubTestState.statsPayload; }',
      mark: '() => {}',
      nameOf: 'id => globalThis.__hubTestState.players.find(p => p.id === id)?.name ?? "Player"',
      pageFoot: '() => ""',
      pageHead: '() => ""',
      players: 'globalThis.__hubTestState.players',
      redraw: 'fn => fn()',
      refreshStatus: '() => {}',
      seats: '() => globalThis.__hubTestState.setup.players',
      setsOf: 'id => globalThis.__hubTestState.darts.filter(d => d.player === id)',
      settings: 'globalThis.__hubTestState.settings',
      setup: 'globalThis.__hubTestState.setup',
      shelf: 'async () => ({ keys: async () => [] })',
      statsPath: '(id, g, s, b) => "/players/" + id + "/stats"',
      store: 'globalThis.__hubTestStore',
      updater: '{ check: () => {} }',
    };
    const live = {
      screen: 'export let screen = globalThis.__hubTestState.screen;',
      setScreen: 'export const setScreen = v => { screen = v; globalThis.__hubTestState.screen = v; };',
      match: 'export let match = globalThis.__hubTestState.match;',
      setMatch: 'export const setMatch = v => { match = v; globalThis.__hubTestState.match = v; };',
    };
    const lines = [];
    if (names.includes('setScreen') && !names.includes('screen')) lines.push('let screen = globalThis.__hubTestState.screen;');
    if (names.includes('setMatch') && !names.includes('match')) lines.push('let match = globalThis.__hubTestState.match;');
    for (const n of names) {
      lines.push(live[n] ?? ('export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';'));
    }
    return {
      format: 'module',
      source: lines.join('\\n'),
      shortCircuit: true,
    };
  }
  const map = {
    renderLanding: '() => {}',
    currentTournament: '() => null',
    onMatchWon: '() => {}',
    slotTitle: '() => ""',
    tourMarked: '() => null',
    onlineEnabled: '() => !!globalThis.__hubTestState.online',
    findMatchEnabled: '() => !!globalThis.__hubTestState.finds',
    easierStartEnabled: '() => globalThis.__hubTestState.easierStart !== false',
    dailyCardEnabled: '() => !!globalThis.__hubTestState.dailyCard',
    guestWall: '() => {}',
    achTab: '{ all: null }',
    achievementView: '() => null',
    achievementsPane: '() => ""',
    hubResetCache: '() => {}',
  };
  return {
    format: 'module',
    source: names.map(n => 'export const ' + n + ' = ' + (map[n] ?? '(() => {})') + ';').join('\\n'),
    shortCircuit: true,
  };
}
`;
register(`data:text/javascript;base64,${Buffer.from(loader).toString('base64')}`, import.meta.url);

const { hubAct, hubResetCache, pausedSummary, renderHub, summarizeHubStats } = await import('../web/screens/hub.js');
const { drawPlayers, renderPlayers, statsView } = await import('../web/screens/stats.js');

const x01Match = (id, started, finished, visits, extra = {}) => ({
  id, game: 'x01', name: 'X01', opts: { start: 301, out: 'double' },
  started, finished, players: ['Sam', 'Alex'], me: 0, winner: 0, visits, ...extra,
});

test('summarizeHubStats sorts X01 matches newest-first so improving recent averages produce a positive delta', () => {
  // History arrives oldest-first: first 3 matches average ~30, latest 3 matches average ~90.
  const oldMatches = [1, 2, 3].map(i => x01Match(`old${i}`, i * 1000, i * 1000 + 500, [
    [0, 1, i * 1000 + 100, 0, null, 30, 3],
    [0, 2, i * 1000 + 200, 0, null, 30, 3],
  ]));
  const newMatches = [4, 5, 6].map(i => x01Match(`new${i}`, i * 1000, i * 1000 + 500, [
    [0, 1, i * 1000 + 100, 0, null, 90, 3],
    [0, 2, i * 1000 + 200, 0, null, 90, 3],
  ]));

  const improving = summarizeHubStats([...oldMatches, ...newMatches], state.players);
  assert.ok(improving.delta > 0, `expected positive delta, got ${improving.delta}`);
  assert.equal(Math.round(improving.delta), 60);

  // Also test declining trend (newest matches worse than older ones).
  const declining = summarizeHubStats([
    ...newMatches.map((m, i) => ({ ...m, id: `early${i}`, started: (i + 1) * 1000, finished: (i + 1) * 1000 + 500 })),
    ...oldMatches.map((m, i) => ({ ...m, id: `late${i}`, started: (i + 10) * 1000, finished: (i + 10) * 1000 + 500 })),
  ], state.players);
  assert.ok(declining.delta < 0, `expected negative delta, got ${declining.delta}`);
  assert.equal(Math.round(declining.delta), -60);
});

test('summarizeHubStats derives X01 leg score (2-1) when m.legs is absent and resolves oppId by player name or bot', () => {
  const multiLeg = x01Match('m-legs', 10000, 20000, [
    // Leg 1: Sam wins 101
    [0, 1, 11000, 0, [203, 11, 202]],
    // Leg 2: Alex wins 101
    [1, 2, 12000, 0, [203, 11, 202]],
    // Leg 3: Sam wins 101
    [0, 3, 13000, 0, [203, 11, 202]],
  ], { opts: { start: 101, out: 'double', legs: 2 }, winner: 0 });

  const vsBot = x01Match('m-bot', 5000, 8000, [
    [0, 1, 6000, 0, [203, 11, 202]],
  ], { opts: { start: 101, out: 'double' }, players: ['Sam', 'Bot 12'], bots: [null, 12], winner: 0 });

  const s = summarizeHubStats([vsBot, multiLeg], state.players);
  assert.equal(s.recent[0].id, 'm-legs');
  assert.equal(s.recent[0].score, '2–1');
  assert.equal(s.recent[0].opp, 'Alex');
  assert.equal(s.recent[0].oppId, 2);
  assert.equal(s.recent[0].stat, '101.0 avg');

  assert.equal(s.recent[1].id, 'm-bot');
  assert.equal(s.recent[1].score, '1–0');
  assert.equal(s.recent[1].oppId, 0);
  assert.equal(s.recent[1].oppBot, 12);
});

test('pausedSummary shows real live scores for paused X01, Cricket, and Aussie Rules', () => {
  const x01 = newMatch('x01', ['Sam', 'Alex'], { start: 501, out: 'double', legs: 2, sets: 1 });
  x01.log.push(
    { t: 'dart', seg: 20, mult: 3, ts: 1 },
    { t: 'dart', seg: 20, mult: 3, ts: 2 },
    { t: 'dart', seg: 20, mult: 3, ts: 3 },
    { t: 'dart', seg: 20, mult: 1, ts: 4 },
    { t: 'dart', seg: 20, mult: 1, ts: 5 },
    { t: 'dart', seg: 20, mult: 1, ts: 6 },
  );
  const px = pausedSummary(x01);
  assert.equal(px.title, '501');
  assert.equal(px.headline, '321 – 441 · Legs 0–0');
  assert.equal(px.sub, 'Sam vs Alex');

  const crk = newMatch('cricket', ['Sam', 'Alex'], {});
  crk.log.push(
    { t: 'dart', seg: 20, mult: 3, ts: 1 },
    { t: 'dart', seg: 20, mult: 1, ts: 2 },
    { t: 'dart', seg: 0, mult: 0, ts: 3 },
  );
  const pc = pausedSummary(crk);
  assert.equal(pc.headline, '20 – 0');
  assert.equal(pc.sub, 'Sam vs Alex');

  const aus = newMatch('aussie-rules', ['Sam', 'Alex', 'Jo'], {});
  aus.log.push(
    { t: 'dart', seg: 20, mult: 1, ts: 1 }, // Q1 goal = 6
    { t: 'dart', seg: 5, mult: 1, ts: 2 },  // Q1 behind = 1
    { t: 'dart', seg: 0, mult: 0, ts: 3 },
    { t: 'dart', seg: 20, mult: 2, ts: 4 }, // Q1 2 goals = 12
    { t: 'dart', seg: 0, mult: 0, ts: 5 },
    { t: 'dart', seg: 0, mult: 0, ts: 6 },
  );
  const pa = pausedSummary(aus);
  assert.equal(pa.headline, '7 – 12 – 0');
  assert.equal(pa.sub, 'Sam, Alex, Jo');
});

test('hubAct quick-bot clamps level to 1..15 and rematch sets up 2P human or bot match', () => {
  let started = null;
  let wentPlay = false;
  const hooks = {
    confirmNewGame: fn => fn(),
    startMatch: (_act, play) => { started = play; },
    openSheet: () => {},
    goPlay: () => { wentPlay = true; },
  };

  hubAct('quick-bot', { level: '14' }, hooks);
  assert.equal(state.setup.bot, 14);
  assert.deepEqual(started.ids, [1, 0]);

  hubAct('quick-bot', { level: '20' }, hooks);
  assert.equal(state.setup.bot, 15);

  wentPlay = false;
  hubAct('rematch', { game: 'cricket', opp: '', oppName: 'alex', oppBot: '' }, hooks);
  assert.equal(wentPlay, true);
  assert.equal(state.setup.gameId, 'cricket');
  assert.deepEqual(state.setup.players, [1, 2]);

  hubAct('rematch', { game: 'x01', opp: '0', oppName: 'Bot 13', oppBot: '13' }, hooks);
  assert.deepEqual(state.setup.players, [1, 0]);
  assert.equal(state.setup.bot, 13);
});

test('renderHub uses dartsFor active set, neutral badge for solo/draws, and per-step warm-up checks', async () => {
  storeMap.clear();
  hubResetCache();
  recordPracticeDay(globalThis.__hubTestStore);
  recordWarmupStep(globalThis.__hubTestStore, 'clock');

  const solo = {
    id: 'solo1', game: 'countup', name: 'Count Up', opts: { rounds: 5 },
    started: 5000, finished: 6000, players: ['Sam'], me: 0, winner: 0,
    visits: [[0, 1, 5500, 0, [201, 201, 201]]],
  };
  const drawnAus = {
    id: 'aus1', game: 'aussie-rules', name: 'Aussie Rules', opts: {},
    started: 7000, finished: 8000, players: ['Sam', 'Alex'], me: 0, winner: null,
    visits: [[0, 1, 7100, 0, [201, 0, 0]], [1, 1, 7200, 0, [201, 0, 0]]],
  };
  state.statsPayload = { matches: [solo, drawnAus] };
  state.screen = 'hub';
  renderHub();
  await new Promise(r => setTimeout(r, 10));

  // Uses active dart set ('Match Tungsten 24g') rather than first set ('Old Brass 22g')
  assert.match(appEl.innerHTML, /Match Tungsten 24g/);
  assert.doesNotMatch(appEl.innerHTML, /Old Brass 22g/);

  // Drawn & solo '·' badges use neutral .d class, not .l loss class
  assert.match(appEl.innerHTML, /<span class="hub-res d">·<\/span>/);
  assert.doesNotMatch(appEl.innerHTML, /<span class="hub-res l">·<\/span>/);

  // Only Clock warm-up step shows checkmark, not Bob's 27 or 121
  assert.match(appEl.innerHTML, /class="hub-wstep done" data-hub="warmup-step" data-step="0">✓ Clock<\/button>/);
  assert.match(appEl.innerHTML, /class="hub-wstep" data-hub="warmup-step" data-step="1">Bob's 27<\/button>/);
  assert.match(appEl.innerHTML, /class="hub-wstep" data-hub="warmup-step" data-step="2">121<\/button>/);
});

test('Stats screen renders Aussie Rules tiles, X01 start-score filter pills, and tappable H2H rival drill-down', async () => {
  const m301 = x01Match('x301', 1000, 2000, [[0, 1, 1100, 0, null, 60, 3]], { opts: { start: 301, out: 'double' } });
  const m501 = x01Match('x501', 3000, 4000, [[0, 1, 3100, 0, null, 120, 3]], { opts: { start: 501, out: 'double' } });
  const drawAus = {
    id: 'aus-draw', game: 'aussie-rules', name: 'Aussie Rules', opts: {},
    started: 5000, finished: 6000, duration: 1000, players: ['Sam', 'Alex'], me: 0, winner: null,
    visits: [[0, 1, 5100, 0, [201, 0, 0]], [1, 1, 5200, 0, [201, 0, 0]]],
  };

  state.screen = 'players';
  statsView.player = 1;
  statsView.game = 'x01';
  statsView.x01Start = null;
  statsView.drill = [];
  state.statsPayload = {
    player: { id: 1, name: 'Sam' },
    game: 'x01',
    set: null,
    board: null,
    darts: 12, misses: 0, trebles: 0, doubles: 0, bulls: 0, since: 1000, played_ms: 2000,
    games: [],
    detail: null,
    matches: [m301, m501, drawAus],
    segments: [],
    recent: [],
    gear: [],
    boards: [],
  };
  await renderPlayers(1);

  // X01 start-score pills appear for 301 & 501
  assert.match(appEl.innerHTML, /data-x01start=""[^>]*>All<\/button>/);
  assert.match(appEl.innerHTML, /data-x01start="301"[^>]*>301<\/button>/);
  assert.match(appEl.innerHTML, /data-x01start="501"[^>]*>501<\/button>/);

  // Filtering to 501 updates the 3-dart average tile from 90.0 to 120.0
  assert.match(appEl.innerHTML, /<b>90\.0<\/b><span>3-dart average<\/span>/);
  statsView.x01Start = 501;
  drawPlayers();
  assert.match(appEl.innerHTML, /<b>120\.0<\/b><span>3-dart average<\/span>/);

  // H2H row is a tappable button with rival drill and W-D-L display (2-1-0)
  assert.match(appEl.innerHTML, /<button type="button" class="h2h-row tap"[^>]*data-drill="\{&quot;v&quot;:&quot;rival&quot;,&quot;key&quot;:&quot;n:Alex&quot;,&quot;opponent&quot;:&quot;Alex&quot;\}"/);
  assert.match(appEl.innerHTML, /W–D–L<\/small> <b class="w">2<\/b>–<b class="d">1<\/b>–<b class="l">0<\/b>/);

  // Opening rival drill shows matches against Alex including Draw winner cell
  statsView.drill = [{ v: 'rival', key: 'n:Alex', opponent: 'Alex' }];
  drawPlayers();
  assert.match(appEl.innerHTML, /vs Alex \(3\)/);
  assert.match(appEl.innerHTML, /<td[^>]*>Draw<\/td>/);

  // Matches list drill also shows Draw instead of undefined for drawn 2P Aussie Rules
  statsView.drill = [{ v: 'matches', name: 'Aussie Rules' }];
  drawPlayers();
  assert.match(appEl.innerHTML, /<td[^>]*>Draw<\/td>/);
  assert.doesNotMatch(appEl.innerHTML, /undefined/);

  // Switching to Aussie Rules renders GAME_TILES['aussie-rules']
  statsView.drill = [];
  statsView.game = 'aussie-rules';
  state.statsPayload = {
    ...state.statsPayload,
    game: 'aussie-rules',
    detail: { avg_total: 42.5, best_total: 68, goals: 10, behinds: 8, hit_rate: 55.2 },
    matches: [drawAus],
  };
  await renderPlayers(1);
  assert.match(appEl.innerHTML, /<b>42\.5<\/b><span>Average score<\/span>/);
  assert.match(appEl.innerHTML, /<b>68<\/b><span>Best score<\/span>/);
  assert.match(appEl.innerHTML, /<b>10<\/b><span>Goals<\/span>/);
  assert.match(appEl.innerHTML, /<b>8<\/b><span>Behinds<\/span>/);
  assert.match(appEl.innerHTML, /<b>55\.2%<\/b><span>Hit rate<\/span>/);

  // Switching players resets x01Start filter
  statsView.x01Start = 301;
  await renderPlayers(2);
  assert.equal(statsView.x01Start, null);
});

test('Stats screen shows markup kept in an old saved game as text, in every list and on its scoresheet', async () => {
  // an online game saved before the site checked a room's options; the first visit is a bust, so its start is what is left too
  const bad = '"><x-pwn>';
  const old = x01Match('old', 1000, 2000, [[0, 1, 1100, 1, [203, 203, 203]], [0, 2, 1200, 0, null, 60, 3]], { opts: { start: bad, out: 'double' } });
  const fine = x01Match('fine', 3000, 4000, [[0, 1, 3100, 0, null, 120, 3]]);
  state.screen = 'players';
  Object.assign(statsView, { player: 1, game: 'x01', x01Start: null, drill: [] });
  state.statsPayload = { player: { id: 1, name: 'Sam' }, game: 'x01', set: null, board: null, darts: 9, misses: 0, trebles: 3, doubles: 0,
    bulls: 0, since: 1000, played_ms: 2000, games: [], detail: null, matches: [old, fine], segments: [], recent: [], gear: [], boards: [] };
  await renderPlayers(1);
  const views = [[], ...['average', 'bestLeg', 't180', 'checkout', 'first9'].map(key => [{ v: 'tile', key }]), [{ v: 'numbers' }], [{ v: 'number', seg: 20 }],
    [{ v: 'matches', name: 'X01' }], [{ v: 'rival', key: 'n:Alex', opponent: 'Alex' }], [{ v: 'match', id: 'old' }]];
  let shown = 0;
  for (const drill of views) {
    statsView.drill = drill;
    drawPlayers();
    assert.doesNotMatch(appEl.innerHTML, /<x-pwn/, JSON.stringify(drill));
    shown += appEl.innerHTML.includes('&lt;x-pwn');
  }
  assert.ok(shown >= 4, `the old game's start was only met on ${shown} pages`);  // (or this proves nothing)
  statsView.drill = [];
});

test('Home: a game against somebody who was found is among the recent ones, without a rematch: they are not here to play again', async () => {
  const fixture = { kind: 'random', ref: '0123456789abcdef', slot: 0 };
  const matches = [x01Match('g-mate', 1000, 2000, []), x01Match('g-found', 3000, 4000, [], { players: ['Sam', 'Rob'], opts: { start: 501, out: 'double', fixture } })];
  state.screen = 'hub';
  state.statsPayload = { player: { id: 1, name: 'Sam' }, matches };
  hubResetCache();
  renderHub();
  await new Promise(done => setTimeout(done, 5));
  renderHub();
  const [found, mate] = appEl.innerHTML.split('<div class="hub-recent-item">').slice(1);
  assert.match(found, /data-id="g-found"[^]*vs Rob/);
  assert.doesNotMatch(found, /rematch/i);
  assert.match(mate, /data-id="g-mate"[^]*vs Alex[^]*data-hub="rematch"/);
  hubResetCache();
});

test('Doubles history lists both opponents and credits the partner of the scorer', () => {
  const m = { id: 'pairs', game: 'football-soccer', opts: { teams: [1, 0, 1, 0] },
    players: ['Jo', 'Lee', 'Pat', 'Kim'], me: 2, winner: 0, started: 1, finished: 2, visits: [] };
  const summary = summarizeHubStats([m]);
  assert.equal(summary.wins, 1);
  assert.equal(summary.recent[0].opp, 'Lee & Kim');
  assert.equal(summary.recent[0].res, 'W');
  assert.equal(summarizeHubStats([{ ...m, me: 3 }]).recent[0].res, 'L');
});

test('a guest on Home: no name picked for them, and the games they finished here', () => {
  const was = { ...state.setup };
  state.account.guest = true;
  state.setup.players = [];
  state.waiting = [
    { ids: [-1, -2], sheet: x01Match('g1', 1000, 2000, [], { players: ['Guest', 'Ben'], winner: 1 }) },
    { ids: [-1], sheet: x01Match('g2', 3000, null, [], { players: ['Guest'], winner: null }) },
  ];
  try {
    renderHub();
    assert.doesNotMatch(appEl.innerHTML, /hub-player-row|hub-monogram|No recent matches/);
    assert.match(appEl.innerHTML, /data-id="g1"[\s\S]*Guest vs Ben[\s\S]*Ben won/);
    assert.doesNotMatch(appEl.innerHTML, /data-id="g2"/, 'one left unfinished is not listed');
    state.easierStart = false;
    renderHub();
    assert.match(appEl.innerHTML, /hub-monogram/, 'easierStart off: Home as released before');
    assert.doesNotMatch(appEl.innerHTML, /data-id="g1"/);
  } finally {
    state.account.guest = false;
    state.setup.players = was.players;
    delete state.waiting;
    delete state.easierStart;
  }
});

test('the card for online play: with Find a match on, it says that as well', () => {
  const card = () => { renderHub(); return appEl.innerHTML.match(/<button class="hub-hero-sec" data-nav="online">[^]*?<\/button>/)?.[0]; };
  try {
    assert.equal(card(), undefined);
    state.online = true;
    assert.match(card(), /<h2>Play a friend online<\/h2>\s*<p>Send a link, or join with their code\.<\/p>/);
    state.finds = true;
    assert.match(card(), /<h2>Play online<\/h2>\s*<p>Find a match, or send a friend a link\.<\/p>/);
  } finally {
    delete state.online;
    delete state.finds;
  }
});

// ---------- dailyCard (server/features.py) ----------
const HUB = new URL('../web/screens/hub.js', import.meta.url).href;
const hubApp = await import('hub-stub:///' + encodeURIComponent('../app.js') + '?from=' + encodeURIComponent(HUB));  // hub.js's own stand-in for app.js
const LINKS = /data-act="(?:feature-tour|practice-demo|practice-reminder)"/g;
async function dailyHome({ rows = [], finished = 0, card = true, paused = null, act = null } = {}) {
  storeMap.clear();
  hubResetCache();
  const over = [];
  const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return dayKey(d); };
  storeMap.set('practiceResults', rows.map(([ago, score, target], i) => ({ pid: 1, id: `r${i}`, day: day(ago), score, target })));
  Object.assign(state, { dailyCard: card, screen: 'hub', setup: { ...state.setup, players: [1] },
    statsPayload: { matches: Array.from({ length: finished }, (_, i) => x01Match(`f${i}`, i * 1000 + 1, i * 1000 + 500, [])) } });
  Object.assign(state.account, { newHere: () => !over.length, introOver: () => over.push(1), showHubIntro: () => true });
  try {
    hubApp.setMatch(paused);
    renderHub();
    await new Promise(r => setTimeout(r, 10));  // the stats have come
    if (act) hubAct(act, {}, {});
    return { html: appEl.innerHTML, over: over.length };
  } finally {
    hubApp.setMatch(null);
    state.dailyCard = false;
    state.account.showHubIntro = () => false;
    storeMap.clear();
  }
}
const cardOf = html => html.match(/<button class="[^"]*hub-daily"[^]*?<\/button>/)?.[0] ?? '';
const lit = html => (html.match(/class="lit"/g) ?? []).length;

test('dailyCard: the daily challenge is a card like Play Now, its ring filled as far as today\'s best has got', async () => {
  const fresh = cardOf((await dailyHome()).html);
  assert.match(fresh, /^<button class="hub-hero-primary hub-daily" data-hub="practice" data-target="\d+">/);
  assert.match(fresh, /New target every day[^]*<h2>Daily Challenge<\/h2>/);
  assert.equal(lit(fresh), 0);
  assert.doesNotMatch(fresh, /Best today|class="tick"/);

  const short = cardOf((await dailyHome({ rows: [[2, 140, 132], [1, 137, 136], [0, 121, 139], [0, 90, 139]] })).html);
  assert.match(short, /^<button class="hub-hero-primary hub-daily" data-hub="practice" data-target="139">/);
  assert.match(short, /Make it 3 days in a row/);
  assert.match(short, /139 points in 15 darts[^]*Best today: 121[^]*18 points short/);
  assert.equal(lit(short), 17);
  assert.equal(lit(cardOf((await dailyHome({ rows: [[0, 138, 139]] })).html)), 19, 'the last bed is for reaching it');

  const beaten = cardOf((await dailyHome({ rows: [[1, 137, 136], [0, 139, 139]] })).html);
  assert.match(beaten, /^<button class="hub-hero-sec hub-daily"/, 'quieter once it is done');
  assert.match(beaten, /Beaten 2 days in a row[^]*class="tick"[^]*Best today: 139/);
  assert.doesNotMatch(beaten, /points short/);
  assert.equal(lit(beaten), 20);
  assert.match(cardOf((await dailyHome({ rows: [[0, 150, 139]] })).html), /Goal reached!/);
});

test('dailyCard: one main card at a time: quieter while a match waits to be resumed', async () => {
  const paused = { ...newMatch('x01', ['Sam', 'Alex'], { start: 501, out: 'double', legs: 1, sets: 1 }), id: 'p1' };
  const { html } = await dailyHome({ paused });
  assert.match(html, /<button class="hub-hero-primary" data-act="resume">/);
  assert.match(cardOf(html), /^<button class="hub-hero-sec hub-daily"/);
});

test('dailyCard: the tour, the demo and the reminder are for someone new, and closed for good', async () => {
  const fresh = await dailyHome({ finished: 2 });
  assert.equal(fresh.html.match(LINKS).length, 3);
  assert.match(fresh.html, /class="hub-new" role="group" aria-label="New here\?"/);
  assert.equal(fresh.over, 0);
  const played = await dailyHome({ finished: 3 });
  assert.equal(played.html.match(LINKS), null, 'three games finished: not new');
  assert.equal(played.over, 1, 'and it is not brought back for another player here');
  const closed = await dailyHome({ act: 'intro-close' });
  assert.equal(closed.html.match(LINKS), null);
  assert.equal(closed.over, 1);
});

test('dailyCard off: Home as released, the reminder always there', async () => {
  const { html, over } = await dailyHome({ card: false, finished: 3, rows: [[0, 121, 139]] });
  assert.equal(cardOf(html), '');
  assert.doesNotMatch(html, /with-daily|hub-new|hub-more/);
  assert.match(html, /practice-box[^]*Daily challenge · 139 points in 15 darts[^]*Best today: 121[^]*Weekly leaderboard[^]*data-act="practice-reminder"/);
  assert.equal(over, 0);
});

test('Home offers Quit game only while a match is in progress', async () => {
  const paused = { ...newMatch('x01', ['Sam', 'Alex'], { start: 501, out: 'double', legs: 1, sets: 1 }), id: 'p1' };
  const quit = /data-act="quit" aria-label="Quit game"/;
  assert.match((await dailyHome({ paused })).html, quit);
  assert.doesNotMatch((await dailyHome()).html, quit, 'nothing to quit');
});
