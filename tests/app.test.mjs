// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The app itself (web/app.js) without a browser: how it joins its parts up. Its own
// rules and the data layer are the real ones; every screen is a stand-in that draws
// nothing and notes what it was asked (tests/app/), and the browser is the few things
// below. Here: what it does when a sync is over or a player is numbered, where the
// Tournament screen is kept in the history, and what the menu's Tournament button does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./app/hooks.mjs', import.meta.url);

// ---------- the browser ----------
const heard = {};  // what listens on the window and the document, by event
const listen = (type, fn) => { (heard[type] ??= []).push(fn); };
const tell = (type, e = {}) => { for (const fn of heard[type] ?? []) fn(e); };
const onApp = {};  // what listens on the app's own element
const $app = { innerHTML: '', addEventListener: (type, fn) => { onApp[type] = fn; }, querySelectorAll: () => [], querySelector: () => null };
const kept = new Map();
// The history: every entry written, as [how, what rides along, its address].
const steps = [];
const history = {
  state: null,
  pushState(state, _, url) { this.state = state; steps.push(['push', state, url]); },
  replaceState(state, _, url) { this.state = state; steps.push(['replace', state, url]); },
  go() {}, back() {},
};
Object.assign(globalThis, {
  window: globalThis, history, addEventListener: listen,
  location: { host: '', hash: '#/', protocol: 'http:' },  // (no host: no live line to the cameras, no version to ask for)
  localStorage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } },
  document: {
    getElementById: id => (id === 'app' ? $app : null), querySelector: () => null, querySelectorAll: () => [],
    addEventListener: listen, documentElement: {}, hidden: false, activeElement: null,
  },
  setInterval: () => 0,  // (the app's own timers would keep the test from ending)
});
globalThis.navigator ??= {};  // (Node has one of its own from version 21)

const S = await import('./app/standins.mjs');
const app = await import('../web/app.js');
const { makeDraw, recordResult } = await import('../web/tournament.js');
const { newMatch } = await import('../web/engine.js');
const { server, calls, asked, tourView } = S;
const { data, store } = app;
const { menu } = await import('./app/standins.mjs');

// ---------- a pretend server ----------
// players, tournaments and saved settings as it has them; hold: a request whose address starts with this waits until let go.
const srv = { players: [], tournaments: [], saved: {}, nextId: 1, hold: null, letGo: null };
server.answer = async (path, method, body) => {
  if (srv.hold && path.startsWith(srv.hold)) await new Promise(done => { srv.letGo = done; });
  if (path === '/players' && method === 'GET') return srv.players.map(p => ({ ...p }));
  if (path === '/players' && method === 'POST') { srv.players.push({ id: srv.nextId++, ...body }); return { ...srv.players.at(-1) }; }
  if (path === '/tournaments') return structuredClone(srv.tournaments);
  if (path.startsWith('/tournaments/')) {
    const id = path.split('/')[2], at = srv.tournaments.findIndex(t => t.id === id);
    if (!(srv.tournaments[at]?.seq >= body.seq)) srv.tournaments.splice(at < 0 ? srv.tournaments.length : at, at < 0 ? 0 : 1, { id, ...structuredClone(body) });
    return { ok: true };
  }
  if (path === '/settings') return structuredClone(srv.saved);
  if (method === 'GET') return [];  // darts, boards, finished games
  return { ok: true };
};
// Everything set going gets its turn, and any sync still running is over.
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(done => setImmediate(done)); };
// A new device, at the menu, with these people on the server and nothing else anywhere.
async function fresh(people = []) {
  await settle();
  for (const k of ['players', 'ops', 'pending', 'tournaments', 'tournamentsq', 'tourSeen', 'match']) store.set(k, null);
  Object.assign(srv, { players: people.map(p => ({ ...p })), tournaments: [], saved: {}, nextId: 50, hold: null, letGo: null });
  app.setMatch(null);
  Object.assign(tourView, { id: null, past: false });
  app.setScreen('home');
  await data.sync(true);
  await settle();
  calls.length = steps.length = 0;
}
const sam = { id: 1, name: 'Sam' }, phil = { id: 2, name: 'Phil' }, mum = { id: 3, name: 'Mum' };
const cup = (id, name = 'Test') => makeDraw({ id, name, entrants: [sam, phil, mum], opts: { start: 301, out: 'straight' }, rounds: [{ legs: 1 }, { legs: 1 }] }, () => 0.5);
// What was drawn since `calls` was last emptied, by which screen.
const drawn = () => calls.map(c => c[0]).filter(n => /^render/.test(n));
// A tap on something of the app's with these data- attributes.
const tap = dataset => onApp.click({ target: { tagName: 'BUTTON', closest: sel => (sel === '.camview' ? null : { tagName: 'BUTTON', dataset }) }, preventDefault() {} });

test('app: a game start and end are told to Google Analytics once each, with only the allowed facts', async () => {
  await fresh([sam, phil]);
  const sent = [];
  window.dartsEvent = (name, params) => sent.push([name, params]);
  const match = { ...newMatch('x01', ['Sam', 'Bot 5'], { start: 501 }), id: 'm1', playerIds: [1, 90], bots: [null, 5], seq: 0 };
  app.setMatch(match);
  app.gameEvent('game_start');
  app.gameEvent('game_start');  // (a resume or a redraw)
  assert.deepEqual(sent, [['game_start', { game: '501', players: 2, computer: 'yes', scoring: 'typed', online: 'no' }]]);
  app.gameEvent('game_end', 'finished');
  app.gameEvent('game_end', 'finished');  // (an undone winning dart, thrown again)
  app.gameEvent('game_end', 'left');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], ['game_end', { game: '501', players: 2, computer: 'yes', scoring: 'typed', online: 'no', outcome: 'finished' }]);
  assert.ok(!JSON.stringify(sent).match(/Sam|Bot|m1/), 'no names or ids');
  app.setMatch({ ...match, id: 'm2', bots: [null, null], players: ['A'] });
  app.gameEvent('game_end', 'left');
  assert.deepEqual(sent[2][1], { game: '501', players: 1, computer: 'no', scoring: 'typed', online: 'no', outcome: 'left' });
  app.setMatch({ ...match, id: 'r1', online: { roomId: 'r1' } });
  app.gameEvent('game_start');
  assert.deepEqual(sent[3][1], { game: '501', players: 2, computer: 'yes', scoring: 'typed', online: 'yes' });
  delete window.dartsEvent;
  app.gameEvent('game_start');  // (nowhere to tell: nothing happens)
  assert.equal(sent.length, 4);
});

test('app: the site is told where something went wrong, only when it counts that, and once', async () => {
  await fresh([sam]);
  const sent = [], answer = server.answer;
  server.answer = async (path, method, body) => (path === '/count' ? (sent.push(body), { ok: true }) : answer(path, method, body));
  const { account } = app;
  tell('error');
  account.account = { id: 'a1' };
  tell('error');
  assert.deepEqual(sent, []);  // (not counted here)
  Object.assign(account, { counting: true, account: null });
  tell('error');
  assert.deepEqual(sent, []);  // (a guest)
  account.account = { id: 'a1' };
  for (const reason of [undefined, new TypeError('Failed to fetch'), Object.assign(new Error('Taken'), { status: 409 })]) tell('unhandledrejection', { reason });
  assert.deepEqual(sent, []);  // (no fault of the app's)
  tell('error');
  tell('unhandledrejection', { reason: new TypeError('x is undefined') });
  app.setMatch({ ...newMatch('x01', ['Sam'], { start: 501 }), id: 'm9', playerIds: [1], online: { roomId: 'r1' } });
  tell('error');
  app.countError('zombies3d');
  assert.deepEqual(sent, [{ what: 'error.other' }, { what: 'error.online' }, { what: 'error.zombies3d' }]);
  Object.assign(account, { counting: false, account: null });
  server.answer = answer;
  app.setMatch(null);
});

test('app: it starts at the menu, and has the server\'s players once its first sync is over', async () => {
  await fresh([sam, phil]);
  assert.equal(app.screen, 'home');
  assert.deepEqual(app.players, [sam, phil]);
});

test('app: Play Now opens the top-level game picker, not the last collection submenu', async () => {
  await fresh([sam, phil]);
  menu.gameGroup = 'world-of-sports';
  app.setScreen('hub');
  calls.length = 0;

  tap({ nav: 'home' });

  assert.equal(menu.gameGroup, null);
  assert.deepEqual(drawn(), ['renderHome']);
});

test('app: in-game rules actions open and close through delegated clicks', async () => {
  await fresh([sam, phil]);
  calls.length = 0;

  tap({ act: 'game-rules' });
  tap({ act: 'game-rules-close' });

  assert.equal(asked('openGameRules').length, 1);
  assert.equal(asked('closeGameRules').length, 1);
});

test('app: a pull that brings a tournament changed on another screen draws the bracket again', async () => {
  await fresh([sam, phil, mum]);
  data.saveTournament(cup('T1'));
  await data.sync(true);
  await settle();
  app.setScreen('tournament');
  calls.length = 0;
  await data.sync(true);
  assert.deepEqual(drawn(), [], 'nothing new: nothing drawn again');

  // Another screen plays the first match. This one is brought to the front, which syncs and pulls.
  const theirs = srv.tournaments[0], i = theirs.data.slots.findIndex(s => s.winner == null && s.a != null && s.b != null);
  srv.tournaments[0] = { ...recordResult(theirs, i, theirs.data.slots[i].a, [1, 0], 'played'), seq: theirs.seq + 1 };
  tell('visibilitychange');
  await settle();
  assert.equal(data.tournament('T1').data.slots[i].winner, theirs.data.slots[i].a, 'the result is here');
  assert.deepEqual(drawn(), ['renderTournament'], 'and the bracket shows it');
  calls.length = 0;
  await data.sync(true);
  assert.deepEqual(drawn(), [], 'drawn the once');

  // A change made here is drawn by the screen that made it, not again when the server hands it back.
  data.saveTournament({ ...data.tournament('T1'), name: 'Renamed here' });
  await data.sync(true);
  await settle();
  assert.equal(srv.tournaments[0].name, 'Renamed here');
  assert.deepEqual(drawn(), []);
});

test('app: and the menu, for its line about the tournament going; the other screens are left alone', async () => {
  await fresh([sam, phil, mum]);
  // One started on another screen while this one is at the menu.
  srv.tournaments.push({ ...cup('T1'), seq: 1 });
  await data.sync(true);
  assert.deepEqual(drawn(), ['renderHome'], '"Back to the tournament" appears');
  // And abandoned there, while this one is in the stats, then the settings.
  for (const [at, seq] of [['players', 2], ['settings', 3], ['game', 4]]) {
    app.setScreen(at);
    calls.length = 0;
    srv.tournaments[0] = { ...srv.tournaments[0], seq, name: `Test ${seq}` };
    await data.sync(true);
    assert.equal(data.tournament('T1').name, `Test ${seq}`);
    assert.deepEqual(drawn(), [], `${at}: nothing of a tournament is on it`);
  }
});

test('app: switching replay off elsewhere stops recording without redrawing the game', async () => {
  await fresh([sam]);
  app.setScreen('game');
  srv.saved = { settings: { ...app.settings, visitVideo: false } };
  await data.sync(true);
  assert.equal(app.settings.visitVideo, false);
  assert.equal(asked('stopReplay').length, 1);
  assert.deepEqual(drawn(), []);
  await data.sync(true);
  assert.equal(asked('stopReplay').length, 1);
  delete srv.saved.settings.visitVideo;
  await data.sync(true);
});

test('app: the Career screen is drawn again when a pull brings its career or its players', async () => {
  await fresh([]);
  app.setScreen('career');
  // Drawn before the first pull ("Add a player first"): the account's player arrives.
  srv.players.push({ ...sam });
  tell('visibilitychange');
  await settle();
  assert.deepEqual(drawn(), ['renderCareer']);
  // A match won on another device: the career it brings is shown, not the one drawn before.
  calls.length = 0;
  srv.saved = { settings: { ...app.settings, careers: { 1: { playerId: 1, points: 16, saved: 2 } } } };
  tell('visibilitychange');
  await settle();
  assert.equal(app.settings.careers[1].points, 16);
  assert.deepEqual(drawn(), ['renderCareer']);
  calls.length = 0;
  await data.sync(true);
  await settle();
  assert.deepEqual(drawn(), [], 'nothing new: nothing drawn again');
});

test('app: the game in progress goes by a player\'s new number the moment the server gives it, not when the sync is over', async () => {
  await fresh([sam]);
  const jake = data.addPlayer('Jake');
  assert.equal(jake.id, -1);
  const m = { ...newMatch('x01', ['Sam', 'Jake'], { start: 301, out: 'straight' }), id: 'm1', playerIds: [1, jake.id], seq: 1 };
  app.setMatch(m);
  store.set('match', m);
  data.saveMatch(m);
  srv.hold = '/matches/';  // the server numbers Jake, and is then slow to take the game
  const syncing = data.sync();
  try {
    while (store.get('ops', []).length) await null;
    assert.equal(srv.letGo, null, 'the sync is not over');
    assert.deepEqual(store.get('match').playerIds, [1, 50], 'the saved game has the number');
    assert.deepEqual(app.match.playerIds, [1, 50], 'and so has the app\'s own copy of it, which the next dart saves whole');
    // That dart, as the game screen saves it (queueSync): the old number is not put back.
    app.match.log.push({ t: 'dart', seg: 20, mult: 1, ts: 1 });
    app.queueSync();
    assert.deepEqual(store.get('pending')['m1'].m.playerIds, [1, 50]);
  } finally {
    while (!srv.letGo) await null;
    srv.hold = null;
    srv.letGo();
    await syncing;
    await settle();
  }
  assert.equal(data.waiting(), 0, 'and the game is not left waiting for ever');
});

// Another window of the same browser saves its match: the browser tells this one.
const otherWindow = m => { store.set('match', m); tell('storage', { key: 'match' }); };
const D = seg => ({ t: 'dart', seg, mult: 1, ts: seg });
const x01 = (id, names, log = [], seq = log.length) => ({ ...newMatch('x01', names, { start: 301, out: 'straight' }), id, playerIds: [1, 2], seq, log });

test('app: with a match in each of two windows, each keeps its own through a sync', async () => {
  await fresh([sam, phil]);
  const mine = x01('m1', ['Sam', 'Phil'], [D(20)]);
  app.setMatch(mine);
  store.set('match', mine);
  app.setScreen('game');
  otherWindow(x01('m2', ['Mum', 'Phil'], [D(1), D(1)]));
  await data.sync(true);
  assert.equal(app.match.id, 'm1');
  app.match.log.push(D(5));
  app.queueSync();
  await settle();
  assert.deepEqual([app.match.id, app.match.log.length, store.get('match').id], ['m1', 2, 'm1']);
  otherWindow(null);  // the other one's is over
  await data.sync(true);
  assert.equal(app.match?.id, 'm1');
});

test('app: the same match in two windows: a dart in one is drawn in the other, and the next goes on top of it', async () => {
  await fresh([sam, phil]);
  const m = x01('m1', ['Sam', 'Phil'], [D(20)]);
  app.setMatch(m);
  store.set('match', m);
  app.setScreen('game');
  calls.length = 0;
  otherWindow({ ...m, log: [D(20), D(19)], seq: 2 });
  assert.deepEqual(drawn(), ['renderGame']);
  app.match.log.push(D(18));
  app.queueSync();
  assert.deepEqual(store.get('match').log.map(d => d.seg), [20, 19, 18]);
  otherWindow({ ...m, log: [D(20), D(19)], seq: 2 });  // an older copy is not taken
  await data.sync(true);
  assert.equal(app.match.log.length, 3);
  await settle();
});

test('app: a half-played game is kept on every screen, whatever another window saves or lets go of', async () => {
  for (const at of ['settings', 'cameras', 'players', 'career', 'home']) {
    for (const theirs of [x01('m2', ['Mum', 'Phil'], [D(1)]), null]) {
      await fresh([sam, phil]);
      const mine = x01('m1', ['Sam', 'Phil'], [D(20), D(19)]);
      app.setMatch(mine);
      store.set('match', mine);
      app.setScreen('game');
      app.setScreen(at);
      otherWindow(theirs);
      await data.sync(true);  // (a sync reads the saved copy again)
      assert.equal(app.match?.id, 'm1', `${at}, ${theirs ? 'a dart' : 'let go'} in the other`);
      app.setScreen('game');
      app.match.log.push(D(5));
      app.queueSync();
      await settle();
      assert.deepEqual([store.get('match').id, store.get('match').log.map(d => d.seg)], ['m1', [20, 19, 5]]);
    }
  }
});

test('app: a game quit in another window is let go of here, and does not come back over the new one', async () => {
  for (const at of ['home', 'settings', 'hub']) {
    for (const next of [null, x01('m2', ['Mum', 'Phil'], [D(1)])]) {
      await fresh([sam, phil]);
      const mine = x01('m1', ['Sam', 'Phil'], [D(20), D(19)]);
      app.setMatch(mine);
      store.set('match', mine);
      app.setScreen('game');
      app.setScreen(at);
      app.markQuit('m1');  // as quitGame does there
      otherWindow(null);
      assert.equal(app.match, null, at);
      if (next) otherWindow(next);
      await data.sync(true);
      assert.equal(app.match?.id, next?.id, at);
      assert.equal(store.get('match', null)?.id, next?.id, at);
    }
  }
  store.set('quitMatches', []);
});

test('app: a game quit in another window is left on its game screen too, and no dart brings it back', async () => {
  for (const heard of [true, false]) {
    for (const next of [null, x01('m2', ['Mum', 'Phil'], [D(1)])]) {
      await fresh([sam, phil]);
      const mine = x01('m1', ['Sam', 'Phil'], [D(20), D(19)]);
      app.setMatch(mine);
      store.set('match', mine);
      app.setScreen('game');
      calls.length = 0;
      app.markQuit('m1');  // as quitGame does there
      if (heard) {
        tell('storage', { key: 'quitMatches' });
        assert.equal(app.match, null);
        otherWindow(next);
      } else {
        store.set('match', next);
        app.queueSync();  // (a dart, in a window that has not heard)
        assert.equal(app.match.id, 'm1', 'not pulled from under the one asking');
        await new Promise(done => setTimeout(done, 5));
      }
      assert.equal(calls.filter(c => c[0] === 'leaveQuit').length, 1);
      assert.equal(app.match?.id, next?.id);
      assert.equal(store.get('match', null)?.id, next?.id);
      assert.equal(store.get('pending', null)?.m1, undefined, 'nothing of it is sent');
    }
  }
  store.set('quitMatches', []);
});

test('app: a game kept off the game screen still takes a newer copy of itself, and is let go of once won', async () => {
  await fresh([sam, phil]);
  const mine = x01('m1', ['Sam', 'Phil'], [D(20)]);
  app.setMatch(mine);
  store.set('match', mine);
  app.setScreen('game');
  app.setScreen('settings');
  otherWindow({ ...mine, log: [D(20), D(19)], seq: 2 });
  assert.equal(app.match.log.length, 2);
  const T20 = { t: 'dart', seg: 20, mult: 3, ts: 1 };
  otherWindow({ ...x01('m1', ['Sam', 'Phil'], [T20, { ...T20, mult: 2 }, D(1)], 3), opts: { start: 101, out: 'straight', legs: 1, sets: 1 } });
  otherWindow(x01('m2', ['Mum', 'Phil'], [D(1)]));
  assert.equal(app.match.id, 'm2', 'over: the menu follows the game being played');
});

test('app: an online game is not swapped for another window\'s, and is not kept for the next person to sign in', async () => {
  await fresh([sam, phil]);
  const room = { ...x01('r1', ['Sam', 'Phil'], [D(20)]), online: { roomId: 'r1', seq: 1, status: 'playing' } };
  app.setMatch(room);
  store.set('match', room);
  app.setScreen('game');
  otherWindow(x01('m2', ['Mum', 'Phil'], [D(1)]));
  await data.sync(true);
  assert.equal(app.match.id, 'r1');
  store.set('owner', 'one');
  const mine = x01('m1', ['Sam', 'Phil'], [D(20)]);
  app.setMatch(mine);
  store.set('match', mine);
  app.setScreen('settings');
  store.set('owner', null);  // signed out in the other window
  otherWindow(null);
  assert.equal(app.match, null);
});

test('app: a match started in another window is on the menu here at once, and its clock is left running', async () => {
  await fresh([sam, phil]);
  otherWindow(x01('m2', ['Sam', 'Phil']));
  assert.equal(app.match.id, 'm2');
  assert.deepEqual(drawn(), ['renderHome']);
  app.setScreen('settings');
  assert.equal(store.get('match').pausedAt, undefined);
  otherWindow(null);
  assert.equal(app.match, null);
});

test('app: the Tournament screen\'s place in the history says which tournament, and whether it was opened from the list of past ones', async () => {
  await fresh([sam, phil, mum]);
  app.setScreen('tournament');
  Object.assign(tourView, { id: 'A', past: true });
  app.mark(true);
  const [how, state, url] = steps.at(-1);
  assert.deepEqual([how, url, state.screen, state.tourId, state.tourPast], ['push', '#/tournament', 'tournament', 'A', true]);
  Object.assign(tourView, { id: 'B', past: false });
  app.mark();
  assert.deepEqual([steps.at(-1)[0], steps.at(-1)[1].tourId, steps.at(-1)[1].tourPast], ['replace', 'B', false]);

  // Back, forward or a reload brings that entry back: the same tournament, opened the same way.
  calls.length = 0;
  tell('popstate', { state });
  assert.deepEqual(asked('openTournament'), [['A', true]]);
  tell('popstate', { state: { screen: 'tournament', depth: 1, tourId: 'B', tourPast: false } });
  assert.deepEqual(asked('openTournament').at(-1), ['B', false]);
  // (an entry from the form, which is no tournament's)
  tell('popstate', { state: { screen: 'tournament', depth: 1, tourId: null } });
  assert.deepEqual(asked('openTournament').at(-1), [null, false]);
});

test('app: "Tournament" on the menu opens it as a step on from the menu, and a won match\'s "Back to the tournament" takes the game\'s place', async () => {
  await fresh([sam, phil, mum]);
  tap({ act: 'tournament' });
  assert.deepEqual(asked('openTournament'), [[]], 'from the menu: whichever it is to show');
  assert.equal(steps.at(-1)[0], 'push');

  app.setMatch({ id: 'm9', opts: { tournament: { id: 'T7', slot: 2 } } });
  tap({ act: 'tour-back' });
  assert.deepEqual(asked('openTournament').at(-1), ['T7']);
  assert.equal(steps.at(-1)[0], 'replace');
  app.setMatch(null);

  // Every other button of the Tournament screen is its own to answer.
  tap({ act: 'tour-open', id: 'A' });
  assert.deepEqual(asked('tourAct').at(-1).slice(0, 1), ['tour-open']);
  assert.equal(asked('tourAct').at(-1)[1].id, 'A');
});

test('app: starting a new game checks confirmNewGame before starting', async () => {
  await fresh([sam, phil]);
  app.setup.players = [1];
  tap({ act: 'start' });
  assert.equal(asked('confirmNewGame').length, 1);
  assert.equal(asked('startMatch').length, 0, 'waits for confirmNewGame callback');
  // Invoking the callback proceeds to startMatch
  asked('confirmNewGame')[0][0]();
  assert.equal(asked('startMatch').length, 1);
});

test('app: toggling flashHold setting updates settings.flashHold and redraws settings', async () => {
  await fresh([sam]);
  assert.notEqual(app.settings.flashHold, false);
  tap({ flashhold: 'off' });
  assert.equal(app.settings.flashHold, false);
  assert.deepEqual(drawn(), ['renderSettings']);
  calls.length = 0;
  tap({ flashhold: 'on' });
  assert.equal(app.settings.flashHold, true);
  assert.deepEqual(drawn(), ['renderSettings']);
});

test('app: toggling Simple mode from settings and in-game updates settings.simple', async () => {
  await fresh([sam]);
  assert.notEqual(app.settings.simple, true);
  tap({ simple: 'on' });
  assert.equal(app.settings.simple, true);
  assert.deepEqual(drawn(), ['renderSettings']);
  calls.length = 0;
  tap({ act: 'simple' });
  assert.equal(app.settings.simple, false);
  assert.deepEqual(drawn(), ['renderGame']);
});

test('app: sports handoffs preserve the playing scale until the viewport changes', t => {
  let handoff = false, height = 735;
  const side = {
    style: {}, clientHeight: 700, clientWidth: 500, scrollWidth: 500,
    get scrollHeight() { return Math.round(height * (parseFloat(this.style.zoom) || 1)); },
    querySelector: sel => sel === '.sport-shots' ? { hasAttribute: name => name === 'data-handoff' && handoff } : null,
  };
  const width = globalThis.innerWidth;
  t.after(() => { if (width === undefined) delete globalThis.innerWidth; else globalThis.innerWidth = width; });
  globalThis.innerWidth = 1366;
  t.mock.method($app, 'querySelector', sel => sel === '.side' ? side : null);
  t.mock.method($app, 'querySelectorAll', sel => sel.includes('.page') ? [side] : []);
  app.fit();
  assert.equal(side.style.zoom, '0.95');
  handoff = true;
  height = 800;
  app.fit();
  assert.equal(side.style.zoom, '0.95');
  globalThis.innerWidth = 1200;
  app.fit();
  assert.equal(side.style.zoom, '0.85');
  handoff = false;
  height = 680;
  app.fit();
  assert.equal(side.style.zoom, '');
});

test('app: fit() on the desktop home grid zooms only overflowing columns, leaving .page unscaled', () => {
  const mk = (clientHeight, scrollHeight) => ({
    style: {}, clientWidth: 500, scrollWidth: 500, clientHeight,
    get scrollHeight() { return Math.round(scrollHeight * (parseFloat(this.style.zoom) || 1)); },
  });
  const page = mk(700, 760);
  const pick = mk(560, 520);
  const setup = mk(560, 650);
  const home = { querySelectorAll: () => [pick, setup] };
  let overflowY = 'visible';
  const prevQsa = $app.querySelectorAll, prevQs = $app.querySelector, prevGcs = globalThis.getComputedStyle;
  $app.querySelectorAll = sel => (sel.includes('.page') && sel.includes('.setup') ? [page, pick, setup] : [page]);
  $app.querySelector = sel => (sel === '.home-body' ? home : null);
  globalThis.getComputedStyle = el => ({ overflowY: el === home ? overflowY : 'visible' });
  try {
    app.fit();
    assert.equal(page.style.zoom, '');
    assert.equal(pick.style.zoom, '');
    assert.equal(setup.style.zoom, '0.85');

    globalThis.getComputedStyle = el => ({ overflowY: el === setup ? 'auto' : 'visible' });
    app.fit();
    assert.equal(setup.style.zoom, '');
    globalThis.getComputedStyle = el => ({ overflowY: el === home ? overflowY : 'visible' });

    overflowY = 'auto';
    app.fit();
    assert.equal(setup.style.zoom, '');
  } finally {
    $app.querySelectorAll = prevQsa;
    $app.querySelector = prevQs;
    globalThis.getComputedStyle = prevGcs;
  }
});

test('app: a change heard from elsewhere is not drawn over a field being typed in, or a game being scored', () => {
  const on = tag => ({ activeElement: { tagName: tag } });
  assert.equal(app.redrawHeld(on('INPUT'), 'home'), true);
  assert.equal(app.redrawHeld(on('TEXTAREA'), 'settings'), true);
  assert.equal(app.redrawHeld(on('SELECT'), 'players'), true);
  assert.equal(app.redrawHeld(on('BODY'), 'game'), true);
  assert.equal(app.redrawHeld(on('BODY'), 'home'), false);
  assert.equal(app.redrawHeld({ activeElement: null }, 'players'), false);
  app.drawHeld();  // nothing waiting: nothing happens
});

test('app: applyTheme updates html class and <meta name="theme-color"> for every theme', () => {
  let metaContent = null;
  const prevQs = document.querySelector;
  document.querySelector = sel => (sel === 'meta[name="theme-color"]' ? { setAttribute: (k, v) => { if (k === 'content') metaContent = v; } } : null);
  const prevTheme = app.settings.theme;
  try {
    for (const th of app.THEMES) {
      app.settings.theme = th.id;
      app.applyTheme();
      assert.equal(document.documentElement.className, 't-' + th.id);
      assert.equal(metaContent, th.bar, `meta theme-color should match ${th.id}`);
    }
  } finally {
    app.settings.theme = prevTheme;
    document.querySelector = prevQs;
    app.applyTheme();
  }
});

test('app: Space activates the focused Snooker colour without ending the visit', async () => {
  await fresh([sam]);
  app.setScreen('game');
  app.settings.entry = 'board';
  const m = newMatch('snooker', ['Sam', 'Alex'], { callColour: true });
  m.log.push({ t: 'dart', seg: 1, mult: 1 });
  app.setMatch(m);
  const key = focused => {
    let prevented = false;
    tell('keydown', { key: ' ', target: { closest: sel => focused && sel.includes('button') },
      preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(key(true), false);
  assert.equal(m.log.length, 1);
  assert.equal(key(false), true);
});

test('app: Z and Backspace hotkeys trigger undo during active 9-dart warm-up only when darts were thrown', async () => {
  await fresh([sam]);
  app.setScreen('game');
  app.settings.entry = 'board';
  const mkKey = key => {
    let prevented = false;
    return { key, ctrlKey: false, metaKey: false, altKey: false, target: { closest: () => null }, preventDefault() { prevented = true; }, get prevented() { return prevented; } };
  };

  // Active warm-up with 1 thrown dart and empty match.log: Z and Backspace both call undo()
  const base = { ...newMatch('x01', ['Sam'], { start: 501 }), id: 'mw1', playerIds: [1], bots: [null], seq: 0 };
  app.setMatch({ ...base, warmup: { darts: 9, thrown: [1], turn: [{ seg: 20, mult: 1 }], log: [{ player: 0, dart: { seg: 20, mult: 1 } }], current: 0, done: false } });
  calls.length = 0;
  const eZ = mkKey('z');
  tell('keydown', eZ);
  assert.equal(eZ.prevented, true);
  assert.equal(asked('undo').length, 1);

  const eBs = mkKey('Backspace');
  tell('keydown', eBs);
  assert.equal(eBs.prevented, true);
  assert.equal(asked('undo').length, 2);

  // Active warm-up with 0 thrown darts: Z does nothing
  app.setMatch({ ...base, warmup: { darts: 9, thrown: [0], turn: [], log: [], current: 0, done: false } });
  calls.length = 0;
  const eEmpty = mkKey('z');
  tell('keydown', eEmpty);
  assert.equal(eEmpty.prevented, false);
  assert.equal(asked('undo').length, 0);

  // Completed warm-up with empty match.log: Z does nothing
  app.setMatch({ ...base, warmup: { darts: 9, thrown: [9], turn: [], log: [{ player: 0, dart: { seg: 20, mult: 1 } }], current: 0, done: true } });
  calls.length = 0;
  const eDone = mkKey('z');
  tell('keydown', eDone);
  assert.equal(eDone.prevented, false);
  assert.equal(asked('undo').length, 0);
});

test('app: Settings controls preserve keyboard focus across re-renders', async () => {
  await fresh([sam]);
  app.setScreen('settings');
  const focused = [];
  const prevQs = $app.querySelector;
  $app.querySelector = sel => ({ focus: opts => { focused.push([sel, opts]); } });
  try {
    tap({ advanceafterthree: 'on' });
    assert.deepEqual(focused.at(-1), ['[data-advanceafterthree]', { preventScroll: true }]);
    assert.equal(store.get('settings').advanceAfterThree, true);
    tap({ act: 'save-replay', clip: 'test-clip' });
    assert.equal(asked('saveReplayInBackground').at(-1)[1], 'test-clip');
    assert.equal(asked('openReplay').length, 0);
    tap({ advanceafterthree: 'off' });
    assert.equal(store.get('settings').advanceAfterThree, false);

    tap({ flashhold: 'off' });
    assert.deepEqual(focused.at(-1), ['[data-flashhold]', { preventScroll: true }]);

    tap({ visitVideo: 'off' });
    assert.deepEqual(focused.at(-1), ['[data-visit-video]', { preventScroll: true }]);

    tap({ theme: 'dark-blue' });
    assert.deepEqual(focused.at(-1), ['[data-theme="dark-blue"]', { preventScroll: true }]);

    tap({ stab: 'game' });
    assert.deepEqual(focused.at(-1), ['[data-stab="game"]', { preventScroll: true }]);

    tap({ act: 'openplayer', id: '1' });
    assert.deepEqual(focused.at(-1), ['[data-act="openplayer"][data-id="1"]', { preventScroll: true }]);
  } finally {
    $app.querySelector = prevQs;
  }
});

test('app: ArrowLeft/ArrowRight/Home/End navigate tablists and ArrowUp/ArrowDown navigate radiogroups', () => {
  const mkItem = name => {
    let focused = 0, clicked = 0;
    return {
      name,
      focus() { focused++; },
      click() { clicked++; },
      get focused() { return focused; },
      get clicked() { return clicked; },
      closest: null,
    };
  };
  const tabs = [mkItem('matches'), mkItem('practice'), mkItem('modes')];
  const tablist = { querySelectorAll: () => tabs };
  for (const tb of tabs) tb.closest = sel => (sel.includes('tablist') ? tablist : tb);

  const fire = (target, key) => {
    let prevented = false;
    onApp.keydown({ key, target, ctrlKey: false, metaKey: false, altKey: false, preventDefault() { prevented = true; } });
    return prevented;
  };

  assert.equal(fire(tabs[0], 'ArrowRight'), true);
  assert.equal(tabs[1].focused, 1);
  assert.equal(tabs[1].clicked, 1);

  assert.equal(fire(tabs[0], 'ArrowLeft'), true);
  assert.equal(tabs[2].focused, 1);
  assert.equal(tabs[2].clicked, 1);

  assert.equal(fire(tabs[2], 'Home'), true);
  assert.equal(tabs[0].focused, 1);
  assert.equal(tabs[0].clicked, 1);

  assert.equal(fire(tabs[0], 'End'), true);
  assert.equal(tabs[2].focused, 2);
  assert.equal(tabs[2].clicked, 2);

  // Radiogroup arrow navigation
  const radios = [mkItem('chalk'), mkItem('stage'), mkItem('dark-blue')];
  const group = { querySelectorAll: () => radios };
  for (const r of radios) r.closest = sel => (sel.includes('radiogroup') ? group : r);

  assert.equal(fire(radios[0], 'ArrowDown'), true);
  assert.equal(radios[1].focused, 1);
  assert.equal(radios[1].clicked, 1);

  assert.equal(fire(radios[0], 'ArrowUp'), true);
  assert.equal(radios[2].focused, 1);
  assert.equal(radios[2].clicked, 1);
});

test('app: pageHead localizes brand aria-label and uses theme accent for BRAND_DART', () => {
  const html = app.pageHead('home');
  assert.ok(html.includes('aria-label="Darts S.A.M Home"'));
  assert.ok(html.includes('stroke="var(--accent-ink, var(--accent, #f2d16b))"'));
  assert.ok(!html.includes('stroke="#f2d16b"'));
});

test('app: leaving game screen to home pauses the match clock and returning resumes it', async () => {
  await fresh([sam]);
  app.setScreen('game');
  const m = { ...newMatch('x01', ['Sam'], { start: 501, out: 'double' }), id: 'mp1', playerIds: [1], bots: [null], seq: 0, started: 1000 };
  app.setMatch(m);
  app.store.set('match', m);

  app.setScreen('hub');
  assert.equal(typeof m.pausedAt, 'number');
  const firstPausedAt = m.pausedAt;
  assert.equal(app.store.get('match', null)?.pausedAt, firstPausedAt);

  // Moving between non-game screens keeps the original pausedAt
  app.setScreen('home');
  assert.equal(m.pausedAt, firstPausedAt);
  app.setScreen('settings');
  assert.equal(m.pausedAt, firstPausedAt);

  // Returning to the game screen resumes and records the pause
  m.pausedAt = Date.now() - 5000;
  app.setScreen('game');
  assert.equal(m.pausedAt, undefined);
  assert.equal(m.pauses?.length, 1);
  assert.ok(m.pauses[0][1] - m.pauses[0][0] >= 5000);
  assert.equal(app.store.get('match', null)?.pausedAt, undefined);
  assert.equal(app.store.get('match', null)?.pauses?.length, 1);
});

test('changing sports restores only that game’s rules, including after reset', async () => {
  await fresh([sam, phil]);
  Object.assign(app.setup, { gameId: 'football-soccer', players: [1, 2], opts: { playLimit: 12 } });
  tap({ game: 'snooker' });
  assert.equal(app.setup.opts.playLimit, 36);
  tap({ opt: 'playLimit', val: '24' });
  tap({ game: 'baseball' });
  tap({ opt: 'playLimit', val: '0' });
  tap({ game: 'snooker' });
  assert.equal(app.setup.opts.playLimit, 24);
  tap({ act: 'reset-sport' });
  assert.equal(app.setup.opts.playLimit, 36);
  tap({ game: 'baseball' });
  assert.equal(app.setup.opts.playLimit, 0);
  tap({ game: 'football-soccer' });
  assert.equal(app.setup.opts.playLimit, 12);
});

test('sports reset closes house rules and restores only the selected game', async () => {
  await fresh([sam, phil]);
  const { gameById } = await import('../web/engine.js');
  for (const gameId of ['football-soccer', 'english-cricket', 'baseball', 'golf', 'snooker', 'bowling', 'curling', 'sumo', 'petanque']) {
    const game = gameById(gameId);
    Object.assign(app.setup, { gameId, players: [1, 2], opts: { start: 301 } });
    for (const o of game.options) app.setup.opts[o.key] = o.choices?.find(([v]) => v !== o.default)[0] ?? 7;
    tap({ act: 'house-rules' });
    assert.equal(menu.houseGame, gameId);
    tap({ act: 'reset-sport' });
    assert.equal(menu.houseGame, null);
    for (const o of game.options) assert.equal(app.setup.opts[o.key], o.default);
    assert.deepEqual(app.setup.players, [1, 2]);
    assert.equal(app.setup.opts.start, 301);
  }
});

test('Football doubles fills the opposite side, adjusts each bot and switches partners', async () => {
  await fresh([sam, phil]);
  Object.assign(app.setup, { gameId: 'football-soccer', players: [1, 2], opts: {}, bot: 5 });
  tap({ format: 'teams' });
  tap({ act: 'fill-team' });
  const [a, b, first, second] = app.seats();
  assert.deepEqual([a, b], [1, 2]);
  assert.notEqual(first, second);
  assert.deepEqual(app.seats().map(app.levelOf), [null, null, 5, 5]);
  tap({ botseatlevel: first, step: '1' });
  tap({ act: 'addbot' });
  assert.deepEqual(app.seats().map(app.levelOf), [null, null, 6, 5]);
  tap({ teamSlot: '1' });
  tap({ teamSlot: '2' });
  assert.deepEqual(app.seats().map(app.levelOf), [null, 6, null, 5]);
  tap({ act: 'shuffle-teams' });
  assert.notEqual(app.levelOf(app.seats()[1]), 6);
  tap({ format: 'individual' });
  assert.deepEqual(app.seats(), [1, 2]);
});

test('Doubles formats reset independently without removing the four selected players', async () => {
  await fresh([sam, phil]);
  Object.assign(app.setup, { gameId: 'golf', players: [1, 2], opts: {}, doubles: false, teamModes: {} });
  tap({ format: 'teams' });
  tap({ act: 'fill-team' });
  const ids = app.seats();
  assert.equal(ids.length, 4);
  tap({ teamMode: 'ambrose' });
  tap({ ambroseBalance: 'true' });
  assert.equal(app.setup.balancedAmbrose, true);
  tap({ teamMode: 'alternate' });
  assert.equal(app.setup.teamModes.golf, 'alternate');
  tap({ teamMode: 'baker' });
  assert.equal(app.setup.teamModes.golf, 'alternate');
  app.setup.gameId = 'bowling';
  tap({ teamMode: 'combined' });
  assert.equal(app.setup.teamModes.bowling, 'combined');
  tap({ act: 'reset-sport' });
  assert.equal(app.setup.teamModes.bowling, undefined);
  assert.equal(app.setup.teamModes.golf, 'alternate');
  assert.deepEqual(app.seats(), ids);
  app.setup.gameId = 'golf';
  tap({ act: 'reset-sport' });
  assert.equal(app.setup.balancedAmbrose, false);
  assert.equal(app.setup.teamModes.golf, undefined);
  assert.deepEqual(app.seats(), ids);
  tap({ format: 'individual' });
  assert.deepEqual(app.seats(), [1, 2]);
});

test('Aussie Rules keeps its multiple individual bots when leaving doubles', async () => {
  await fresh([sam, phil]);
  Object.assign(app.setup, { gameId: 'aussie-rules', players: [1, 2], opts: {}, doubles: false });
  tap({ format: 'teams' });
  tap({ act: 'fill-team' });
  const ids = app.seats();
  tap({ format: 'individual' });
  assert.deepEqual(app.seats(), ids);
  tap({ act: 'addbot' });
  assert.equal(app.seats().length, 5);
  app.setup.gameId = 'sumo';
  tap({ format: 'teams' });
  assert.equal(app.setup.doubles, true);
  tap({ format: 'individual' });
  assert.deepEqual(app.seats(), [1, 2]);
});

test('Doubles keeps empty positions when moving, removing, adding and filling seats', async () => {
  await fresh([sam, phil]);
  Object.assign(app.setup, { gameId: 'golf', players: [1, 2], opts: {} });
  tap({ format: 'teams' });
  const slot = i => tap({ teamSlot: String(i) });
  slot(0); slot(0);
  slot(1); slot(3);
  assert.deepEqual(app.setup.teamPositions, [0, 3]);
  slot(2); tap({ act: 'addbot' });
  const bot = app.seats()[1];
  assert.ok(app.isBotSeat(bot));
  assert.deepEqual(app.setup.teamPositions, [0, 2, 3]);
  tap({ pick: '1' });
  assert.deepEqual(app.setup.teamPositions, [2, 3]);
  slot(1); tap({ pick: '1' });
  assert.deepEqual(app.setup.teamPositions, [1, 2, 3]);
  tap({ act: 'fill-team' });
  assert.deepEqual(app.seats().slice(1), [1, bot, 2]);
  slot(2); slot(3);
  assert.deepEqual(app.seats().slice(1), [1, 2, bot]);
  assert.equal(app.setup.teamPositions, undefined);
});

test('app: a throw-off or a match that starts opens by itself wherever the player is, once', async () => {
  await fresh([sam, phil]);
  const room = { id: 'r1', status: 'lobby', seats: [], bull: { round: 1, thrown: [] } };
  const on = r => { app.online.room = r; S.wired.online.onRoom(r, { kind: 'state' }); };
  const opened = () => asked('renderOnline').length;
  app.setMatch(null);
  app.setScreen('settings');
  calls.length = 0;
  on(room);
  assert.equal(opened(), 1);
  on({ ...room });  // (they went back to the settings: the next news leaves them there)
  assert.equal(opened(), 1);
  on({ ...room, bull: { ...room.bull, round: 2 } });  // level: their dart is waited for again
  assert.equal(opened(), 2);
  on({ ...room, status: 'playing', log: [], bull: { round: 2, done: true } });
  assert.equal(asked('renderGame').length, 1);

  app.setMatch({ ...newMatch('x01', [1, 2], {}, false), id: 'home' });  // a game at home is asked about first
  on({ ...room, id: 'r2' });
  assert.equal(opened(), 2);
  asked('confirmNewGame').at(-1)[0]();
  assert.equal(opened(), 3);
  app.setMatch(null);
  app.online.room = null;
});

test('app: a game started at home while waiting in a room is asked about when the match starts, not replaced', async () => {
  await fresh([sam, phil]);
  const room = { id: 'r5', gameId: 'x01', status: 'playing', seats: [], log: [] };
  const on = r => { app.online.room = r; S.wired.online.onRoom(r, { kind: 'state' }); };
  const home = { ...newMatch('x01', [1, 2], {}, false), id: 'home' };
  const put = () => asked('applyOnlineState').length, questions = () => asked('confirmNewGame').length;
  for (const [i, at] of ['game', 'online', 'settings'].entries()) {
    const id = `r5${i}`;
    app.setMatch(home);
    app.setScreen(at);
    calls.length = 0;
    on({ ...room, id });
    assert.deepEqual([put(), questions()], [0, 1], at);
    on({ ...room, id, log: [{ t: 'dart', seg: 20, mult: 1 }] });  // the other player throws: not asked again
    assert.deepEqual([put(), questions()], [0, 1], at);
    app.setMatch(null);  // quit it, they said
    asked('confirmNewGame')[0][0]();
    assert.equal(asked('applyOnlineState')[0][0].log.length, 1, 'as the match is by now');
    assert.equal(asked('renderGame').length, 1, at);
  }
  app.setMatch(home);  // they kept their game, and the match ended without them
  calls.length = 0;
  on({ ...room, id: 'r52', status: 'finished' });
  assert.deepEqual([put(), questions()], [0, 0]);
  assert.equal(app.match.id, 'home');
  app.setMatch(null);
  app.online.room = null;
});

test('app: somebody leaving the throw-off is told in the dialog, though ending the call draws the page again', async () => {
  await fresh([sam]);
  calls.length = 0;
  S.throwOff.showing = true;
  const quiet = app.rtc.syncRoom;
  app.rtc.syncRoom = () => { S.throwOff.showing = false; };
  S.wired.online.onRoom(null, { abandoned: true, roomId: 'r1', notice: 'This room has closed.',
    left: { gameId: 'x01', opts: {}, line: 'No match dart was thrown, so nothing counts.' } });
  app.rtc.syncRoom = quiet;
  assert.equal(asked('openLeft').length, 1);
});
