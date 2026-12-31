// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The league screens (web/screens/leagues.js, leagueroom.js) without a browser: what each page and
// each state of the camera check offers, to whom, and what a match held up or ended early says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./leaguescreen/hooks.mjs', import.meta.url);
class El {
  constructor() { this.innerHTML = ''; this.dataset = {}; this.buttons = []; }
  querySelectorAll() { return this.buttons = [...this.innerHTML.matchAll(/<button[^>]*>([^<]*)</g)].map(m => ({ text: m[1], focus() {} })); }
  querySelector() { return null; }
  setAttribute() {}
  remove() { body.children = body.children.filter(c => c !== this); }
}
const body = { children: [], append() {}, appendChild(el) { this.children.push(el); return el; } };
globalThis.document = { addEventListener() {}, body, activeElement: null, createElement: () => new El(), querySelector: () => null, querySelectorAll: () => [] };
globalThis.location = { origin: 'https://x', pathname: '/', search: '', hash: '' };
globalThis.setInterval = () => 0;  // (nothing ticks here)

const app = await import('./leaguescreen/stub.mjs');
const L = await import('../web/screens/leagues.js');
const R = await import('../web/screens/leagueroom.js');
const { newMatch } = await import('../web/engine.js');

const acts = html => [...html.matchAll(/data-act="([\w-]+)"/g)].map(m => m[1]);
const settle = () => new Promise(r => setImmediate(r));
const DAY = 864e5, now = Date.now();
const player = (id, name, more = {}) => ({ id, name, gone: null, struck: false, deleted: false, ...more });
const line = (slot, a, b, more = {}) => ({ slot, round: slot + 1, a, b, mine: a === 1 || b === 1, canPlay: a === 1 || b === 1, how: null, held: null, stopped: null,
  winner: null, legs: null, due: now + (slot + 1) * 7 * DAY, overdue: false, agreedAt: null, offer: null, room: null, notes: [], ...more });
const league = (more = {}) => ({ id: 'l1', name: 'Thursday <b>', status: 'running', now, me: 1, organiser: false, code: null, maxPlayers: 4, rounds: 3, winners: [],
  opts: { start: 301, out: 'double', legs: 3 }, players: [player(1, 'Ada'), player(2, 'Bob <i>'), player(3, 'Cleo')],
  table: [1, 2, 3].map(n => ({ n, place: n, shared: false, played: 0, won: 0, lost: 0, diff: 0, points: 0 })),
  matches: [line(0, 1, 2), line(1, 1, 3), line(2, 2, 3)], ...more });
async function openOne(l) {
  app.answers['/leagues/l1'] = { league: l };
  L.openLeagues({ view: 'one', id: 'l1' });
  await settle();
  return app.$app.innerHTML;
}

test('leagues: with the feature off only a link to one opens, and Back leads to the device', async () => {
  app.flags.leagues = false;
  L.openLeagues({ view: 'list' });
  assert.equal(L.leagueView.on, false);
  L.openLeagues({ view: 'join', code: 'ABC234' });
  assert.equal(L.leagueView.on, true);
  assert.deepEqual(acts(app.$app.innerHTML).filter(a => a.startsWith('league-')), ['league-device', 'league-join']);
  assert.match(await openOne(league()), /career-rank/);
  assert.deepEqual(L.leagueNews(), []);
  app.answers['/leagues/l1/leave'] = { league: null };
  await L.leagueAct('league-post', { path: 'leave' });
  assert.equal(L.leagueView.on, false);  // left: the list is not for them
  assert.equal(app.clicked.length, 1);
  app.flags.leagues = true;
});

test('leagues: the rules, or a suspension, stand before every page', () => {
  app.flags.leagues = true;
  app.gate.html = '<p>THE RULES</p>';
  for (const view of ['list', 'new', 'join']) {
    L.openLeagues({ view });
    L.renderLeagues();
    assert.match(app.$app.innerHTML, /THE RULES/);
    assert.deepEqual(acts(app.$app.innerHTML).filter(a => a.startsWith('league-') && !['league-device', 'league-list'].includes(a)), []);
  }
  app.gate.html = '';
});
test('leagues: the names people typed are text, and the organiser alone has the start, the code and the ×', async () => {
  const open = { status: 'open', table: [], matches: [] };
  const own = await openOne(league({ ...open, organiser: true, code: 'ABC234' }));
  assert.doesNotMatch(own, /Thursday <b>|Bob <i>/);
  assert.match(own, /data-ask="start"/);
  assert.match(own, /online-qr/);
  assert.equal(acts(own).filter(a => a === 'league-remove').length, 2);  // not themselves
  const other = await openOne(league(open));
  assert.doesNotMatch(other, /data-ask="(start|cancel)"|online-qr|league-remove/);
  assert.match(other, /data-ask="leave"/);
  const few = await openOne(league({ ...open, organiser: true, players: [player(1, 'Ada')] }));
  assert.match(few, /<button[^>]*data-ask="start"[^>]*disabled|<button[^>]*disabled[^>]*data-ask="start"/);
});

test('leagues: what waits is listed with the most pressing first, and an arranged time only until it was seen', async () => {
  app.answers['/leagues'] = { invites: [{ id: 'l9', from: 'Dan', name: 'Other', opts: { start: 501, out: 'double', legs: 1 }, players: 2, maxPlayers: 4 }],
    leagues: [league({ matches: [line(0, 1, 2, { agreedAt: now + DAY }), line(1, 1, 3, { room: { id: 'r1', status: 'lobby', otherThere: true } })] })] };
  await L.loadLeagueNews();
  assert.deepEqual(L.leagueNews().map(n => [n.act, n.slot]), [['play', 1], ['look', 0], ['list', undefined]]);
  await openOne(app.answers['/leagues'].leagues[0]);
  assert.deepEqual(L.leagueNews().map(n => n.act), ['play', 'list']);
  app.account.account = null;
  assert.deepEqual(L.leagueNews(), []);  // signed out
  app.account.account = { id: 'me', nickname: 'Ada' };
});

// ---------- the room ----------
const room = (status, said = {}, more = {}) => ({ id: 'r1', status, hostId: 'me', gameId: 'x01', opts: { start: 301, legs: 2, fixture: { kind: 'league', ref: 'l1', slot: 0, round: 1 } },
  seats: [{ seat: 0, controllerAccountId: 'me', displayName: 'Ada' }, { seat: 1, controllerAccountId: 'bob', displayName: 'Bob' }],
  league: { saidTheySee: [], askedWithout: null, withoutView: false, cameraOffSince: {}, pictureLostAt: null, saidPlayOn: [], endedBy: null, stoppedBy: null, noAnswer: false, waitMs: 120000, ...said }, ...more });
const m = { ...newMatch('x01', { start: 301, legs: 2, out: 'straight' }, ['Ada', 'Bob']), online: { roomId: 'r1' } };
const cameras = (mine, theirs) => { app.rtc.localState.video = mine; app.rtc.localState.source = mine ? 'cam' : 'none'; app.rtc.peers = { bob: { video: theirs } }; };

test('league room: a match is held between visits while a board cannot be seen, and only then', () => {
  const held = (said, turn = []) => { app.online.room = room('playing', said); return R.leagueHolds(m, { turn }); };
  assert.equal(held({}), false);
  assert.equal(held({ cameraOffSince: { bob: now } }), true);
  assert.equal(held({ cameraOffSince: { bob: now } }, [{}]), false);  // a visit begun may be finished
  assert.equal(held({ cameraOffSince: { bob: now }, withoutView: true }), false);
  app.online.room = { ...room('playing', { cameraOffSince: { bob: now } }), opts: { start: 301 } };
  assert.equal(R.leagueHolds(m, { turn: [] }), false);  // an ordinary room
});

test('league room: the one whose camera is off is asked to show it; the other may end it only after the wait', () => {
  const banner = said => { app.online.room = room('playing', said); return acts(R.leagueBannerHtml(m)); };
  assert.deepEqual(banner({ cameraOffSince: { me: now } }), ['league-room-show']);
  assert.deepEqual(banner({ cameraOffSince: { bob: now } }), []);
  assert.deepEqual(banner({ cameraOffSince: { bob: now - 120001 } }), ['league-room-end', 'league-room-playon']);
  assert.deepEqual(banner({}), []);
});

test('league room: the camera check asks for my camera, then waits for theirs, then for my yes', () => {
  const lobby = said => { app.online.room = room('lobby', said); return acts(R.leagueLobbyHtml(app.online.room)); };
  cameras(false, true);
  assert.ok(lobby().includes('league-room-show') && !lobby().includes('league-room-yes'));
  cameras(true, false);
  assert.ok(!lobby().includes('league-room-yes'));
  cameras(true, true);
  assert.ok(lobby().includes('league-room-yes'));
  assert.ok(!lobby({ saidTheySee: ['me'] }).includes('league-room-yes'));
  assert.ok(!lobby().some(a => /ready|online-start/.test(a)));  // it starts by itself
});

test('league room: a refusal is in words, and a camera in a match is only stopped after a question', async () => {
  cameras(true, true);
  app.online.room = room('lobby');
  app.answers['/leagues/l1/matches/0/camera'] = Object.assign(new Error('Both cameras have to be on.'), { status: 409 });
  await R.leagueRoomAct('league-room-yes');
  assert.match(R.leagueLobbyHtml(app.online.room), /role="alert">Both cameras have to be on\./);
  assert.equal(R.askStopCamera('online-rtc-cam'), false);  // before the match: at once
  app.online.room = room('playing', { withoutView: true });
  assert.equal(R.askStopCamera('online-rtc-cam'), false);
  app.online.room = room('playing');
  assert.equal(R.askStopCamera('online-rtc-mic'), false);
  assert.equal(R.askStopCamera('online-rtc-cam'), true);
  const [keep, stop] = body.children.at(-1).buttons;
  keep.onclick();
  assert.deepEqual([body.children.length, app.rtc.toggled], [0, []]);
  R.askStopCamera('online-rtc-cam');
  body.children.at(-1).buttons[1].onclick();
  assert.deepEqual([stop.text, app.rtc.toggled], ['Stop camera', ['cam']]);
});

test('league room: a match that ended early says who, and whether it counts', () => {
  const over = (said, more) => R.leagueOver(room('abandoned', said, more), null, 'Bob left the match.');
  assert.deepEqual(over({}, { winnerSeat: null, leftBy: 'bob' }), { title: 'Bob left the match.', line: 'This match is still to be played.' });
  assert.match(over({ endedBy: 'camera' }, { winnerSeat: 0, leftBy: 'bob' }).title, /Bob's camera stayed off\. You win/);
  assert.match(over({ endedBy: 'camera' }, { winnerSeat: 1, leftBy: 'me' }).title, /Your camera was off too long, so Bob/);
  assert.match(over({ endedBy: 'camera' }, { winnerSeat: null, leftBy: 'me' }).title, /nobody wins/);
  assert.match(over({ endedBy: 'stopped', stoppedBy: 'me' }).line, /^You did not want/);
  assert.match(over({ endedBy: 'stopped', stoppedBy: 'bob', noAnswer: true }).line, /^Bob did not answer/);
  assert.match(over({ endedBy: 'stopped', noAnswer: true }).line, /^Neither/);
});
