// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The menu's lines about tournaments (web/screens/home.js) without a browser, over the
// real Tournament screen and data layer; the rest of the app is the stand-ins in
// tests/tourscreen. "Tournament" itself is on the menu only when home.js's
// TOURNAMENT_ON_MENU constant is on (it is, since 1.8). The menu each way is tried on a
// copy of the file that the loader makes (tests/tourscreen/hooks.mjs:
// home.js?tournament-off-menu and ?tournament-on-menu); the file itself is never changed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { sportIcon } from '../web/games/sportProgress.js';

register('./tourscreen/hooks.mjs', import.meta.url);
const body = { scrollTop: 0 };  // what the menu scrolls in
globalThis.document = { addEventListener() {}, querySelector: sel => (sel === '.home-body' ? body : null), getElementById: () => null };
const H = await import('../web/screens/home.js?tournament-off-menu');
const On = await import('../web/screens/home.js?tournament-on-menu');
const S = await import('../web/screens/tournament.js');
const app = await import('./tourscreen/app.mjs');
const { text } = await import('./tourscreen/page.mjs');
const { makeDraw } = await import('../web/tournament.js');
const { newMatch, compute, gameById, selectSetupGame } = await import('../web/engine.js');
const { LANGUAGES, getLang, loadLang, setLang, t } = await import('../web/i18n.js');
await Promise.all(['de', 'it', 'nl', 'ja'].map(loadLang));  // fetched when asked for: here all are used at once
const { data, store, loadPlayers } = app;

const sam = { id: 1, name: 'Sam' }, phil = { id: 2, name: 'Phil' }, mum = { id: 3, name: 'Mum' }, dad = { id: 4, name: 'Dad' };
function fresh() {
  for (const k of ['ops', 'tournaments', 'tournamentsq']) store.set(k, []);
  store.set('players', [sam, phil, mum, dad]);
  store.set('pending', {});
  store.set('match', null);
  app.setMatch(null);
  loadPlayers();
}
// Every tag of the menu that is a way to the Tournament screen: [its class, what it is].
const ways = () => [...app.$app.innerHTML.matchAll(/<(\w+)[^>]*>/g)].filter(m => /data-act="tournament"/.test(m[0]))
  .map(m => [m[0].match(/class="([^"]*)"/)?.[1].trim() ?? '', m[1]]);
const lines = () => ways().filter(([cls]) => /\btourline\b/.test(cls));
function going() {
  data.saveTournament(makeDraw({ id: 'T1', name: 'Test', entrants: [sam, phil, mum, dad], opts: { start: 301, out: 'straight' }, rounds: [{ legs: 1 }, { legs: 1 }] }, () => 0.5));
  const t = data.tournament('T1');
  return i => [t.data.slots[i].a, t.data.slots[i].b].map(id => t.data.entrants.find(e => e.id === id).name).join(' v ');
}

test('menu: Tournament is not on it while TOURNAMENT_ON_MENU is off', () => {
  fresh();
  H.renderHome();
  assert.match(text(), /Matches/, 'the menu is drawn');
  assert.deepEqual(lines(), [], 'no line for it, a computer\'s or a phone\'s');
  assert.deepEqual(ways(), [], 'and no other way in, with none going');
  assert.doesNotMatch(text(), /Tournament|tournament/);
});

test('menu: with a tournament going, "Back to the tournament" is there all the same, and names the next match', () => {
  fresh();
  const title = going();
  H.renderHome();
  assert.deepEqual(lines(), []);
  assert.deepEqual(ways(), [['start', 'button']]);
  assert.match(text(), new RegExp(`In progress Back to the tournament: Test, ${title(0)} `));
});

test('menu: "Back to the tournament" names the match being played, not the first one ready', () => {
  fresh();
  const title = going();
  // the second match is the one started (a tap on its boxes): the game in progress on this device
  const s = data.tournament('T1').data.slots[1];
  const m = { ...newMatch('x01', ['A', 'B'], { start: 301, out: 'straight', legs: 1, sets: 1, tournament: { id: 'T1', slot: 1 } }),
    id: 'm1', playerIds: [s.a, s.b], bots: [null, null], seq: 0 };
  app.setMatch(m);
  S.onMatchStarted(m);
  H.renderHome();
  assert.match(text(), new RegExp(`Back to the tournament: Test, ${title(1)} `));
  assert.doesNotMatch(text(), new RegExp(title(0)));
});

test('menu: "Menu" on a won match whose result the bracket never heard of puts the result in before the game is let go of', () => {
  // The app closed on the winning dart, and is opened again on the won game, which has been sent since
  // (it is not waiting here): "Menu" is one of its two ways out, and the game on screen the only copy
  // of it this device has. (The other, "Back to the tournament": tests/tourscreen.test.mjs.)
  fresh();
  const title = going();
  const s = data.tournament('T1').data.slots[1];
  const m = { ...newMatch('x01', ['A', 'B'], { start: 301, out: 'straight', legs: 1, sets: 1, tournament: { id: 'T1', slot: 1 } }),
    id: 'm1', playerIds: [s.a, s.b], bots: [null, null], seq: 0 };
  app.setMatch(m);
  S.onMatchStarted(m);
  for (const [seg, mult] of [[20, 3], [20, 3], [20, 3], [0, 0], [0, 0], [0, 0], [20, 3], [20, 3], [1, 1]]) m.log.push({ t: 'dart', seg, mult, ts: 1 });
  assert.equal(compute(m).winner, 0);
  store.set('match', m);
  assert.equal(data.tournament('T1').data.slots[1].winner, null, 'started, and no result');

  H.renderHome();
  const now = data.tournament('T1').data.slots[1];
  assert.deepEqual([now.winner, now.legs, now.how], [s.a, [1, 0], 'played'], 'the result is in');
  assert.equal(app.match, null, 'and the game is let go of');
  assert.match(text(), new RegExp(`Back to the tournament: Test, ${title(0)} `), 'the menu names the match still to play');

  // An ordinary won game is let go of as ever.
  const plain = { ...newMatch('x01', ['A', 'B'], { start: 301, out: 'straight', legs: 1, sets: 1 }), id: 'm2', playerIds: [1, 2], bots: [null, null], seq: 0, log: m.log };
  app.setMatch(plain);
  const seq = data.tournament('T1').seq;
  H.renderHome();
  assert.equal(app.match, null);
  assert.equal(data.tournament('T1').seq, seq);
});

test('menu: with TOURNAMENT_ON_MENU on, Tournament is in the Modes tab, shared by computer and phone', () => {
  fresh();
  On.renderHome();
  assert.match(app.$app.innerHTML, /data-hometab="modes"[^>]*>Modes</);
  On.menu.tab = 'modes';
  On.renderHome();
  assert.equal(lines().length, 1, 'one Tournament line shared across desktop and phone');
  assert.ok(lines().every(([, tag]) => tag === 'button'));
  assert.match(text(), /Tournament A knockout for 3 to 16 players, people and bots/);
  // and "Back to the tournament" is still in the In progress bar
  going();
  On.renderHome();
  assert.equal(lines().length, 1);
  assert.deepEqual(ways().filter(([cls]) => cls === 'start'), [['start', 'button']]);
  On.menu.tab = null;
});

test('menu: a game in progress shows a distinct Resume button with game and players', () => {
  fresh();
  const m = { ...newMatch('x01', ['Sam', 'Phil'], { start: 501, out: 'double', legs: 1, sets: 1 }), id: 'm3', playerIds: [1, 2], bots: [null, null], seq: 0 };
  app.setMatch(m);
  On.renderHome();
  assert.match(app.$app.innerHTML, /class="start resume" data-act="resume"/);
  assert.match(text(), /Resume game in progress 501 · Sam v Phil/);
});

test('menu: toggling between Matches, Practice and Modes remembers the last game for each mode', () => {
  fresh();
  app.setup.gameId = 'killer';
  delete app.setup.lastGame;
  On.renderHome();
  assert.equal(On.menu.tab, 'matches');

  // Switch to Practice: defaults to Around the Clock ('clock') while remembering 'killer' for Matches.
  On.switchHomeTab('practice');
  On.renderHome();
  assert.equal(On.menu.tab, 'practice');
  assert.equal(app.setup.gameId, 'clock');
  assert.equal(app.setup.lastGame.matches, 'killer');

  // Pick Bob's 27 in Practice, switch to Modes, then back to Matches -> restores 'killer'.
  app.setup.gameId = 'bobs27';
  On.renderHome();
  On.switchHomeTab('modes');
  On.renderHome();
  assert.equal(On.menu.tab, 'modes');

  On.switchHomeTab('matches');
  On.renderHome();
  assert.equal(On.menu.tab, 'matches');
  assert.equal(app.setup.gameId, 'killer');

  // Switch back to Practice -> restores 'bobs27'.
  On.switchHomeTab('practice');
  On.renderHome();
  assert.equal(On.menu.tab, 'practice');
  assert.equal(app.setup.gameId, 'bobs27');
  On.menu.tab = null;
});

test('World of Sports cards follow the displayed names in each language', t => {
  fresh();
  const before = getLang();
  t.after(() => {
    setLang(before, { persist: false });
    On.menu.gameGroup = null;
  });
  app.setup.gameId = 'golf';
  Object.assign(On.menu, { tab: 'matches', gameGroup: 'world-of-sports' });
  for (const { id, locale } of LANGUAGES) {
    setLang(id, { persist: false });
    On.renderHome();
    const names = Array.from(app.$app.innerHTML.matchAll(/data-game="[^"]+">\s*<svg[^>]*>.*?<\/svg><b>([^<]+)<\/b>/gs), m => m[1]);
    assert.equal(names.length, 10, id);
    assert.deepEqual(names, [...names].sort(new Intl.Collator(locale).compare), id);
    assert.match(app.$app.innerHTML, /game-card on" aria-pressed="true" data-game="golf"/);
  }
});

test('each selected sport has a translated origin and play example, separate from its short card', context => {
  fresh();
  const lang = getLang(), saved = structuredClone(app.setup);
  context.after(() => {
    setLang(lang, { persist: false });
    Object.assign(app.setup, saved);
    On.menu.gameGroup = null;
  });
  Object.assign(On.menu, { tab: 'matches', gameGroup: 'world-of-sports', rulesOpen: false });
  for (const id of ['aussie-rules', 'baseball', 'bowling', 'curling', 'english-cricket', 'football-soccer', 'golf', 'petanque', 'snooker', 'sumo']) {
    selectSetupGame(app.setup, id);
    const game = gameById(id);
    assert.equal(game.intro.length, 2);
    for (const language of LANGUAGES) {
      setLang(language.id, { persist: false });
      if (language.id !== 'en') for (const line of game.intro) assert.notEqual(t(line), line, language.id + ' ' + id);
    }
    setLang('en', { persist: false });
    On.renderHome();
    const html = app.$app.innerHTML;
    assert.equal(html.match(/class="sport-intro"/g)?.length, 1);
    assert.ok(html.includes(`<h3>${t(game.name)}</h3>`), id);
    assert.equal(html.match(/class="sport-icon"/g)?.length, 10);
    assert.match(sportIcon(id), /aria-hidden="true"/);
    assert.ok(html.includes(game.intro[0]), id);
    assert.ok(html.includes(game.blurb), id);
  }
  assert.match(app.$app.innerHTML, /Every 20 points.*10 steps from the centre/);
  Object.assign(app.setup.opts, { step: 30, edge: 5 });
  On.renderHome();
  assert.match(app.$app.innerHTML, /Every 30 points.*5 steps from the centre/);
});

test('menu: World of Sports is a collection entered from the top-level picker and has a back action', () => {
  fresh();
  app.setup.gameId = 'aussie-rules';
  On.menu.tab = 'matches';
  On.menu.gameGroup = null;
  On.renderHome();
  assert.match(app.$app.innerHTML, /data-gamegroup="world-of-sports"/);
  assert.equal(app.$app.innerHTML.match(/class="sport-icon"/g)?.length, 1);
  assert.equal(sportIcon('x01'), '');
  assert.doesNotMatch(app.$app.innerHTML, /data-groupback=/);
  assert.match(app.$app.innerHTML, /<p class="blurb muted small">Darts games inspired by sports from around the world\.<\/p>/);
  assert.doesNotMatch(app.$app.innerHTML, /Score the most points over four quarters/);

  On.menu.gameGroup = 'world-of-sports';
  On.renderHome();
  assert.match(app.$app.innerHTML, /data-groupback="true"/);
  assert.match(app.$app.innerHTML, /data-scroll-columns/);
  assert.match(app.$app.innerHTML, /data-game="football-soccer"/);
  assert.match(app.$app.innerHTML, /Score the most points over four quarters/);
  On.menu.gameGroup = null;
});

test('restoring hidden bots keeps the human lineup and respects the seat limit', () => {
  const people = Array.from({ length: app.MAX_PLAYERS }, (_, i) => i + 1);
  const bots = [app.makeBotSeat(3), app.makeBotSeat(7)];
  assert.deepEqual(On.limitLineup([...bots, ...people]), people);
  assert.deepEqual(On.limitLineup([app.BOT, ...people]), people);
  const partial = people.slice(1);
  assert.deepEqual(On.limitLineup([...bots, ...partial]), [bots[0], ...partial]);
});

test('daily warm-up skips both kinds of bot and falls back to a real player', () => {
  fresh();
  const previous = app.setup.players;
  try {
    app.setup.players = [app.makeBotSeat(5), app.BOT, phil.id];
    assert.equal(On.warmupPlayer(), phil.id);
    app.setup.players.pop();
    assert.equal(On.warmupPlayer(), app.players[0].id);
  } finally {
    app.setup.players = previous;
  }
});

test('Arcade is a separate, gated tab and remembers its game independently of Practice', t => {
  fresh();
  const location = globalThis.location;
  t.after(() => {
    if (location) globalThis.location = location;
    else delete globalThis.location;
  });
  globalThis.location = { hostname: 'localhost', search: '' };
  assert.equal(On.switchHomeTab('arcade'), false);
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-hometab="arcade"/);
  globalThis.location.search = '?arcade=1';
  On.switchHomeTab('practice');
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-game="zombies"/);
  On.switchHomeTab('arcade');
  On.renderHome();
  assert.match(app.$app.innerHTML, /data-hometab="arcade"/);
  assert.match(app.$app.innerHTML, /data-game="zombies"/);
  assert.match(app.$app.innerHTML, />Daily</);
  const previous = app.setup.players;
  app.setup.players = [1, 2, 3, 4, 5];
  On.renderHome();
  assert.match(app.$app.innerHTML, /4 players at most/);
  assert.match(app.$app.innerHTML, /data-act="start" disabled/);
  app.setup.players = previous;
  On.switchHomeTab('practice');
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-game="zombies"/);
  On.switchHomeTab('arcade');
  globalThis.location.search = '';
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-hometab="arcade"|data-game="zombies"/);
});

test('a game without a section on the rules page is not blamed on the connection', () => {
  fresh();
  On.menu.rules = { x01: '<p>501</p>' };
  assert.match(On.noRulesHtml({ name: 'Zombie Siege' }), /no written rules for Zombie Siege/);
  On.menu.rules = {};
  assert.match(On.noRulesHtml({ name: 'Zombie Siege' }), /back online/);
  On.menu.rules = null;
});

test('sports setup keeps reset visible and hides irrelevant house rules', () => {
  fresh();
  Object.assign(app.setup, { gameId: 'baseball', opts: {}, players: [1, 2] });
  Object.assign(On.menu, { tab: 'matches', gameGroup: 'world-of-sports', houseGame: null });
  On.renderHome();
  assert.match(app.$app.innerHTML, /Reset defaults/);
  assert.doesNotMatch(app.$app.innerHTML, /data-opt="tie"/);
  On.menu.houseGame = 'baseball';
  Object.assign(app.setup.opts, { directRuns: true, runnerOnThird: true, innings: 3, tie: 'runner' });
  On.renderHome();
  assert.match(app.$app.innerHTML, /data-opt="fourRunBull"/);
  assert.doesNotMatch(app.$app.innerHTML, /data-opt="(runnerOnThird|stretch)"/);
  assert.equal(On.startOpts().runnerOnThird, false);
  assert.equal(On.startOpts().tie, 'extra');
  app.setup.gameId = 'aussie-rules';
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-act="reset-sport"/);
});

test('Sports setup keeps individual golf settings separate and shows only relevant Football targets', () => {
  fresh();
  Object.assign(app.setup, { gameId: 'golf', doubles: true, players: [1, 2], opts: { golfBest: true }, teamModes: {} });
  Object.assign(On.menu, { tab: 'matches', gameGroup: 'world-of-sports', houseGame: 'golf' });
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-opt="golfBest"/);
  assert.equal(On.startOpts().golfBest, false);
  app.setup.doubles = false;
  On.renderHome();
  assert.equal(On.startOpts().golfBest, true);
  app.setup.gameId = On.menu.houseGame = 'football-soccer';
  app.setup.opts = { goalDouble: 7 };
  On.renderHome();
  assert.equal(On.startOpts().goalMode, 'fixed');
  assert.match(app.$app.innerHTML, /data-opt="goalDouble"/);
  app.setup.opts.goalMode = 'random';
  On.renderHome();
  assert.doesNotMatch(app.$app.innerHTML, /data-opt="goalDouble"/);
});
