// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// "Find a match", 501 against whoever is found (server/matchmaking.py), without a browser or a server:
// the online client's side of it (web/online.js) and its screens (web/screens/findmatch.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineClient, fixtureOf, isRandomMatch, onOurClock, resolveOnlineHubTab, roomToMatch } from '../web/online.js';

const ref = '0123456789abcdef';
const me = { average: 41.2, darts: 312, stars: 4.4, ratings: 9, slow: false };
const seats = [{ seat: 0, controllerAccountId: 'me', displayName: 'Ann' }, { seat: 1, controllerAccountId: 'bob', displayName: 'Bob' }];
const roomOf = (more = {}) => ({ id: 'r1', code: null, hostId: 'me', gameId: 'x01', status: 'playing', seq: 0, log: [], seats,
  opts: { start: 501, legs: 2, sets: 1, out: 'double', in: 'straight', maxDarts: 0, first: 'random', fixture: { kind: 'random', ref, slot: 0 } }, ...more });
const refused = (status, words = 'no', body = { detail: words }) => Object.assign(new Error(words), { status, body });
const settle = () => new Promise(done => setImmediate(done));

// The site: answers[path] is what it says, or an Error. told: every State the app was given, with the one before.
function site(answers = {}, tab = null) {
  const s = { answers, asked: [], told: [], sent: [], rooms: [], errors: [], left: [] };
  s.client = createOnlineClient({
    getAccountId: () => 'me',
    api: async (path, method, body) => {
      s.asked.push([method, path, body]);
      const got = typeof answers[path] === 'function' ? await answers[path](body) : answers[path];
      if (got instanceof Error) throw got;
      return got;
    },
    wsSend: m => { s.sent.push(m); return true; },
    onFind: (now, was) => s.told.push([now?.state ?? null, was?.state ?? null]),
    onRoom: (room, meta) => s.rooms.push([room?.status ?? null, meta]),
    onError: msg => s.errors.push(msg),
    onLeft: room => s.left.push([room.id, room.leftBy]),
    tab,
  });
  s.push = state => s.client.onWsMessage({ type: 'matchmaking', ...state });
  return s;
}
const searching = (now, more = {}) => ({ state: 'searching', now, me, since: now - 1000, any: false, others: null, nearest: null, notice: null, ...more });
const bob = { name: 'Bob', average: 44, darts: 120, stars: null, ratings: 1, inputMode: 'manual', done: 4, dnf: 0 };
const found = (now, more = {}) => ({ state: 'found', now, me, offerId: 'o1', until: now + 30000, opponent: bob, you: false, they: false, ...more });

test('a match between two who were found for each other is known as one, and as nothing else', () => {
  const match = roomToMatch(roomOf(), 'me');
  assert.deepEqual(match.opts.fixture, { kind: 'random', ref, slot: 0 });
  assert.ok(isRandomMatch(match) && isRandomMatch(roomOf()));
  for (const kind of ['tournament', 'league']) assert.equal(isRandomMatch(roomToMatch(roomOf({ opts: { start: 501, fixture: { kind, ref, slot: 0 } } }))), false);
  assert.equal(isRandomMatch(roomToMatch(roomOf({ opts: { start: 501 } }))), false);
  assert.equal(isRandomMatch(null), false);
  assert.equal(fixtureOf({ fixture: { kind: 'random', ref: '"><b>', slot: 0 } }), null);
});

test("a search's times are by this device's clock", () => {
  const behind = Date.now() - 600000;  // the site's clock is ten minutes behind
  assert.ok(Math.abs(onOurClock({ now: behind, since: behind - 5000 }).since - (Date.now() - 5000)) < 50);
  assert.ok(Math.abs(onOurClock({ now: behind, until: behind + 30000 }).until - (Date.now() + 30000)) < 50);
  assert.ok(Math.abs(onOurClock({ now: behind, pausedUntil: behind + 300000 }).pausedUntil - (Date.now() + 300000)) < 50);
  assert.equal(onOurClock({ now: behind, pausedUntil: null }).pausedUntil, null);
});

test("when a match between strangers can be ended or left for nothing is by this device's clock, in a room's state and with every dart", async () => {
  const behind = Date.now() - 600000, near = (at, ms) => Math.abs(at - (Date.now() + ms)) < 200;
  const s = site();
  s.client.onWsMessage({ type: 'room.state', now: behind, room: roomOf({ stalledAt: behind + 180000, seats: [seats[0], { ...seats[1], connected: false, graceUntil: behind + 120000, leaveFreeAt: behind + 20000 }] }) });
  const { room } = s.client;
  assert.ok(near(room.stalledAt, 180000) && near(room.seats[1].leaveFreeAt, 20000) && near(room.seats[1].graceUntil, 120000));
  const { online } = roomToMatch(room, 'me');
  assert.deepEqual([online.stalledAt, online.seats[1].leaveFreeAt], [room.stalledAt, room.seats[1].leaveFreeAt]);
  const dart = (seq, more) => s.client.onWsMessage({ type: 'room.ev', now: behind, roomId: 'r1', seq, ev: { t: 'dart', seg: 20, mult: 1 }, fromSeat: 0, turnSeat: 0, status: 'playing', ...more });
  dart(1, { stalledAt: behind + 100000 });
  assert.ok(near(s.client.room.stalledAt, 100000));
  dart(2);  // (left out: it is over, or not such a match)
  assert.equal(s.client.room.stalledAt, null);
  assert.equal(roomToMatch(roomOf(), 'me').online.stalledAt, null);
});

test('looking, found, both pressed Play: only the screen that pressed it opens the match', async () => {
  const t0 = 1000000;
  const here = site({
    '/matchmaking': body => (body ? searching(t0) : { state: 'idle', now: t0 - 1, me, why: null }),
    '/matchmaking/answer': found(t0 + 6000, { you: true }),
  });
  await here.client.loadFind();
  assert.equal(here.client.find.state, 'idle');
  await here.client.findMatch({ inputMode: 'manual' });
  assert.deepEqual(here.asked.at(-1), ['POST', '/matchmaking', { inputMode: 'manual' }]);
  await here.client.findMatch({ inputMode: 'manual', any: true });
  assert.equal(here.asked.at(-1)[2].any, true);
  here.push(found(t0 + 5000));
  assert.equal(here.client.find.here, false);
  await here.client.answerFound(true, 'manual');
  assert.deepEqual(here.asked.at(-1), ['POST', '/matchmaking/answer', { offerId: 'o1', accept: true, inputMode: 'manual' }]);
  assert.deepEqual([here.client.find.you, here.client.find.here], [true, true]);
  here.push({ state: 'matched', now: t0 + 9000, me, roomId: 'r1' });
  here.push({ state: 'matched', now: t0 + 9001, me, roomId: 'r1' });  // (told twice: by the answer and on the socket)
  assert.equal(here.client.find.here, true);
  assert.equal(here.told.filter(([now, was]) => now === 'matched' && was !== 'matched').length, 1);

  const other = site();
  other.push(found(t0 + 5000));
  other.push(found(t0 + 6000, { you: true }));
  assert.deepEqual([other.client.find.you, other.client.find.here], [true, false]);
  other.push({ state: 'matched', now: t0 + 9000, me, roomId: 'r1' });
  assert.equal(other.client.find.here, false);

  // Play was for somebody before, who went, which was not heard here; for the next one it was pressed on another screen
  const before = site({ '/matchmaking/answer': found(t0 + 6000, { you: true }) });
  before.push(found(t0 + 5000));
  await before.client.answerFound(true, 'manual');
  before.push(found(t0 + 9000, { offerId: 'o2' }));
  assert.equal(before.client.find.here, false);
  before.push({ state: 'matched', now: t0 + 12000, me, roomId: 'r2' });
  assert.equal(before.client.find.here, false, 'the match opens there, not here');
});

test('an answer overtaken by a newer one on the socket changes nothing, and the timer does not jump', async () => {
  const t0 = Date.now();
  const s = site();
  s.push(searching(t0));
  const { since } = s.client.find;
  s.push(searching(t0 + 400, { since: t0 - 1000, others: 2 }));
  assert.equal(s.client.find.since, since);
  assert.equal(s.client.find.others, 2);
  s.push(found(t0 + 500));
  s.push(searching(t0 + 450));
  assert.equal(s.client.find.state, 'found');
  s.push(searching(t0 - 3600000));  // the site's clock was put back an hour
  assert.equal(s.client.find.state, 'searching');
});

test('Play that got no answer may have reached the site all the same: this screen still opens the match', async () => {
  const s = site({ '/matchmaking/answer': new TypeError('not reached') });
  s.push(found(1000));
  await assert.rejects(s.client.answerFound(true), /not reached/);
  s.push({ state: 'matched', now: 2000, me, roomId: 'r1' });
  assert.equal(s.client.find.here, true);

  const gate = site({ '/matchmaking/answer': refused(504) });  // the site had it: only its answer was lost on the way back
  gate.push(found(1000));
  await assert.rejects(gate.client.answerFound(true));
  gate.push({ state: 'matched', now: 2000, me, roomId: 'r1' });
  assert.equal(gate.client.find.here, true);

  const late = site({ '/matchmaking/answer': refused(409) });  // that offer is over
  late.push(found(1000));
  await assert.rejects(late.client.answerFound(true));
  late.push({ state: 'matched', now: 2000, me, roomId: 'r2' });  // (Play was pressed on another screen of theirs)
  assert.equal(late.client.find.here, false);
});

test('Play is remembered in its tab: loaded again before the other has answered, the app opens the match all the same', async () => {
  const tab = new Map(), box = { getItem: k => tab.get(k) ?? null, setItem: (k, v) => tab.set(k, v), removeItem: k => tab.delete(k) };
  const answers = { '/matchmaking/answer': found(1000, { you: true }) };
  const pressPlay = async () => { const s = site(answers, box); s.push(found(900)); await s.client.answerFound(true, 'manual'); };
  const matched = { state: 'matched', now: 3000, me, roomId: 'r1' };
  await pressPlay();
  let again = site({}, box);
  again.push(found(2000, { you: true }));
  assert.equal(again.client.find.here, true, 'still waiting for the other');
  again.push(matched);
  assert.equal(again.client.find.here, true);
  assert.equal(tab.size, 0, 'and that is the end of it');
  await pressPlay();
  again = site({}, box);
  again.push(matched);
  assert.equal(again.client.find.here, true, 'the match was made while it was being loaded');
  // not once anything else has come of it, nor for the next one signed in here, nor in a tab where Play was not pressed
  for (const over of [s => s.push({ state: 'idle', now: 2000, me, why: 'missed' }), s => s.push(searching(2000)), s => s.client.dropFind(), s => s.client.stopFinding()]) {
    await pressPlay();
    const s = site({ '/matchmaking/cancel': { state: 'idle', now: 2000, me, why: 'stopped' } }, box);
    await over(s);
    assert.equal(tab.size, 0);
    s.push(matched);
    assert.equal(s.client.find.here, false);
  }
  await pressPlay();
  const other = site();
  other.push(matched);
  assert.equal(other.client.find.here, false);
  // (a browser that keeps nothing: as before)
  const shut = site(answers, { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } });
  shut.push(found(900));
  await shut.client.answerFound(true, 'manual');
  shut.push(matched);
  assert.equal(shut.client.find.here, true);
});

test('"Not now" is told to the site, and with nobody found there is nothing to answer', async () => {
  const s = site({ '/matchmaking/answer': { state: 'idle', now: 2000, me, why: 'declined' } });
  await s.client.answerFound(true);
  assert.deepEqual(s.asked, []);
  s.push(found(1000));
  await s.client.answerFound(false, 'manual');
  assert.deepEqual(s.asked, [['POST', '/matchmaking/answer', { offerId: 'o1', accept: false, inputMode: 'manual' }]]);
  assert.equal(s.client.find.why, 'declined');
});

test('Not now is gone from the screen at once, whatever becomes of the answer: the site is told until it has heard it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const fault of [new TypeError('not reached'), refused(502), refused(429), refused(409)]) {
    const s = site({ '/matchmaking/answer': fault, '/matchmaking/cancel': fault.status === 409 ? { state: 'idle', now: 3000, me, why: 'stopped' } : fault });
    s.push(found(1000));
    const told = s.client.answerFound(false, 'manual');
    assert.deepEqual([s.client.find.state, s.client.find.why, s.told.at(-1)], ['idle', 'declined', ['idle', 'found']], 'before the site has said anything');
    await told;
    assert.deepEqual(s.asked.map(a => a[1]), ['/matchmaking/answer', '/matchmaking/cancel']);
    if (fault.status === 409) continue;  // (that offer was over: the search is stopped, and nothing is owed)
    s.push(found(1500, { they: true }));  // it has not heard yet
    await settle();
    assert.equal(s.client.find.state, 'idle', 'the question does not come back');
    s.push({ state: 'matched', now: 2000, me, roomId: 'r1' });  // (Play was pressed on another screen of theirs meanwhile)
    assert.equal(s.client.find.here, false, 'the match opens there');
    s.answers['/matchmaking/cancel'] = { state: 'idle', now: 3000, me, why: 'stopped' };
    s.asked.length = 0;
    t.mock.timers.tick(3000);
    await settle();
    assert.deepEqual(s.asked.map(a => a[1]), ['/matchmaking/cancel']);
    t.mock.timers.tick(60000);
    await settle();
    assert.equal(s.asked.length, 1, 'heard: no more of it');
  }
});

test('a new search is not ended by the Not now or the Stop before it, and a Stop is not undone by an answer on its way', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = () => { let go; const got = new Promise((ok, no) => { go = { ok, no }; }); return [() => got, go]; };
  // Not now does not reach the site, and by the time that is known they are looking again
  let [answer, way] = late();
  let s = site({ '/matchmaking/answer': answer, '/matchmaking': searching(2000) });
  s.push(found(1000));
  const no = s.client.answerFound(false, 'manual');
  await s.client.findMatch({ inputMode: 'manual' });
  way.no(new TypeError('not reached'));
  await no;
  assert.deepEqual([s.client.find.state, s.asked.map(a => a[1])], ['searching', ['/matchmaking/answer', '/matchmaking']]);
  // the same with a Stop that waits to be said again
  s = site({ '/matchmaking/cancel': new TypeError('not reached'), '/matchmaking': searching(2000) });
  s.push(searching(1000));
  await s.client.stopFinding();
  await s.client.findMatch({ inputMode: 'manual' });
  t.mock.timers.tick(10000);
  await settle();
  assert.deepEqual([s.client.find.state, s.asked.map(a => a[1])], ['searching', ['/matchmaking/cancel', '/matchmaking']]);
  // Play them now, and Stop before it is answered
  [answer, way] = late();
  s = site({ '/matchmaking': answer, '/matchmaking/cancel': new TypeError('not reached') });
  s.push(searching(1000));
  const any = s.client.findMatch({ inputMode: 'manual', any: true });
  await s.client.stopFinding();
  way.ok(searching(1500, { any: true }));
  await any;
  assert.equal(s.client.find.state, 'idle');
});

test('nobody hears any more what came of the question: it is over here, and Play pressed before opens nothing by itself later', async () => {
  const s = site({ '/matchmaking/answer': found(1000, { you: true }) });
  s.push(found(900));
  await s.client.answerFound(true, 'manual');
  s.client.loseFind();
  assert.deepEqual([s.client.find.state, s.client.find.why, s.told.at(-1)], ['idle', 'away', ['idle', 'found']]);
  s.client.loseFind();
  assert.equal(s.told.length, 3, 'once');
  s.push(searching(2000));  // it goes on at the site: so it does here
  assert.equal(s.client.find.state, 'searching');
  const late = site({ '/matchmaking/answer': found(1000, { you: true }) });
  late.push(found(900));
  await late.client.answerFound(true, 'manual');
  late.client.loseFind();
  late.push({ state: 'matched', now: 3000, me, roomId: 'r1' });
  assert.equal(late.client.find.here, false);
});

test('a search that is refused can say how things stand: until when to wait', async () => {
  const now = Date.now() - 600000;  // (by the site's clock)
  const pause = refused(429, 'You said no', { state: 'idle', now, me, why: 'declined', pausedUntil: now + 240000, code: 'pause', detail: 'You said no' });
  const s = site({ '/matchmaking': pause });
  await assert.rejects(s.client.findMatch({ inputMode: 'manual' }), e => e === pause);
  const { find } = s.client;
  assert.deepEqual([find.state, 'code' in find, 'detail' in find], ['idle', false, false]);
  assert.ok(Math.abs(find.pausedUntil - (Date.now() + 240000)) < 200);
  s.answers['/matchmaking'] = refused(429);  // (asked too often: nothing is known from that)
  await assert.rejects(s.client.findMatch({ inputMode: 'manual' }));
  assert.equal(await s.client.loadFind(), null, 'nor is it closed');
  assert.equal(s.client.find, find);
});

test('a Stop the site did not hear stops the search here all the same, and is said again as soon as it can be', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = site({ '/matchmaking/cancel': new TypeError('not reached'), '/matchmaking': searching(2000) });
  s.push(searching(1000));
  await s.client.stopFinding();
  assert.deepEqual([s.client.find.state, s.client.find.why, s.client.find.me], ['idle', 'stopped', me]);
  s.push(searching(1500, { others: 1 }));  // it still looks
  await settle();
  assert.equal(s.client.find.state, 'idle', 'the search does not come back on the screen');
  s.answers['/matchmaking/cancel'] = { state: 'idle', now: 3000, me, why: 'stopped' };
  await s.client.loadFind();
  assert.equal(s.client.find.state, 'idle');
  assert.deepEqual(s.asked.map(a => a[1]), ['/matchmaking/cancel', '/matchmaking/cancel', '/matchmaking', '/matchmaking/cancel']);
  assert.deepEqual(s.told, [['searching', null], ['idle', 'searching'], ['idle', 'idle']]);
  // asked too often, or in the seconds it is started again: the same, and by itself, as nobody would press Stop twice
  for (const [status, at] of [[429, 3500], [502, 4500]]) {
    s.answers['/matchmaking/cancel'] = refused(status);
    s.push(searching(at));
    await s.client.stopFinding();
    assert.equal(s.client.find.state, 'idle');
    s.asked.length = 0;
    t.mock.timers.tick(3000);
    await settle();
    s.answers['/matchmaking/cancel'] = { state: 'idle', now: at + 100, me, why: 'stopped' };
    t.mock.timers.tick(3000);
    await settle();
    t.mock.timers.tick(30000);
    await settle();
    assert.deepEqual(s.asked.map(a => a[1]), ['/matchmaking/cancel', '/matchmaking/cancel'], `${status}: until it is heard`);
  }
  s.answers['/matchmaking/cancel'] = refused(403);  // (not open to them any more: that is not for asking again)
  s.push(searching(5000));
  await assert.rejects(s.client.stopFinding(), e => e.status === 403);
  s.answers['/matchmaking'] = searching(6000);
  await s.client.findMatch({ inputMode: 'manual' });
  await s.client.loadFind();
  assert.equal(s.client.find.state, 'searching', 'a new search is not stopped by the old Stop');
});

test('not open here, or signed out: the search is gone from the screen; not reached: it stays as it was', async () => {
  const s = site({ '/matchmaking': new TypeError('not reached') });
  s.push(searching(1000));
  assert.equal(await s.client.loadFind(), null, 'not reached');
  assert.equal(s.client.find.state, 'searching');
  s.answers['/matchmaking'] = refused(404);
  assert.equal(await s.client.loadFind(), false);
  assert.equal(s.client.find, null);
  assert.deepEqual(s.told.at(-1), [null, 'searching']);
  s.push(searching(500));
  assert.equal(s.client.find.state, 'searching', 'the next one signed in starts afresh');
  s.client.dropFind();
  assert.equal(s.client.find, null);
});

test('stars go to the site at once, also while the result is being confirmed', async () => {
  const s = site({ '/rooms/r1/rating': body => ({ ok: true, stars: body.stars }) });
  s.client.onWsMessage({ type: 'room.state', room: roomOf({ status: 'confirming' }) });
  assert.deepEqual(await s.client.rateMatch('r1', 5), { ok: true, stars: 5 });
  assert.deepEqual(s.asked, [['POST', '/rooms/r1/rating', { stars: 5 }]]);
});

test('a refusal of chat in such a match leaves the darts on their way alone', () => {
  const s = site();
  s.client.onWsMessage({ type: 'room.state', room: roomOf() });
  assert.equal(s.client.sendAct({ ev: { t: 'dart', seg: 20, mult: 3 } }), true);
  s.client.onWsMessage({ type: 'room.err', roomId: 'r1', code: 'not_here', detail: 'Not in this match.' });
  assert.ok(s.client.pendingAct);
  assert.equal(s.errors.length, 1);
});

test('a room that closes: who had been found for each other, which of the two left, and whether there are scores to report', async () => {
  const dart = [{ t: 'dart', seg: 20, mult: 3 }];
  const ended = async (room, end) => {
    const s = site({ '/rooms/r1': { room } });
    await s.client.loadRoom('r1');
    s.client.onWsMessage({ type: 'room.state', room: { ...room, status: 'abandoned', ...end } });
    const [state, meta] = s.rooms.at(-1);
    assert.equal(state, null);
    return [!!meta.found, meta.left?.mine, !!meta.scored];
  };
  assert.deepEqual(await ended(roomOf({ log: dart, seq: 1 }), { leftBy: 'bob', winnerSeat: 0 }), [true, false, true]);
  assert.deepEqual(await ended(roomOf({ log: dart, seq: 1 }), { leftBy: 'me', winnerSeat: 1 }), [true, true, true]);
  assert.deepEqual(await ended(roomOf(), { leftBy: 'bob', winnerSeat: null }), [true, false, false], 'nothing thrown: no scores');
  // a friend's room: nothing of a match between strangers, but its scores go with a report too
  const friends = { opts: { start: 501 } };
  assert.deepEqual(await ended(roomOf({ ...friends, log: dart, seq: 1 }), { leftBy: 'bob', winnerSeat: 0 }), [false, undefined, true]);
  assert.deepEqual(await ended(roomOf({ ...friends, status: 'lobby' }), {}), [false, undefined, false]);
  assert.deepEqual(await ended(roomOf({ opts: {}, gameId: 'cricket', log: dart, seq: 1 }), { leftBy: 'bob', winnerSeat: 0 }), [false, undefined, false]);
});

test('gone from a match for so long that the other could leave it: whoever was away has one unfinished, and nobody wins', async () => {
  const dart = [{ t: 'dart', seg: 20, mult: 3 }];
  const ended = async end => {
    const s = site({ '/rooms/r1': { room: roomOf({ log: dart, seq: 1 }) } });
    await s.client.loadRoom('r1');
    s.client.onWsMessage({ type: 'room.state', room: { ...roomOf({ log: dart, seq: 1 }), status: 'abandoned', winnerSeat: null, ...end } });
    const { notice, noticeVars, left } = s.rooms.at(-1)[1];
    return [notice, noticeVars.name, left.line, left.mine];
  };
  const counts = 'The darts you threw still count in your stats.';
  assert.deepEqual(await ended({ leftBy: 'me', leftHow: 'away' }), ['You were away too long and the match ended. Nobody wins.', 'Bob', 'It counts as a match you left unfinished.', true]);
  assert.deepEqual(await ended({ leftBy: 'bob', leftHow: 'away' }), ['{name} left the match, so it ended. Nobody wins.', 'Bob', counts, false], '(told on another screen of the one who stayed)');
  assert.deepEqual((await ended({ leftBy: 'me', leftHow: 'left' })).slice(0, 3), ['You left before Leg 1 ended, so nobody wins.', 'Bob', 'It counts as a match you left unfinished.']);
  // Ended by the one who waited: for somebody gone, or for a turn of over three minutes. Said so that it is true of both.
  const unfinished = 'It counts as a match you left unfinished.';
  assert.deepEqual((await ended({ leftBy: 'me', leftHow: 'timeout', winnerSeat: 1 })).slice(0, 3), ['You took too long, so {name} ended the match and won.', 'Bob', unfinished]);
  assert.deepEqual((await ended({ leftBy: 'me', leftHow: 'timeout' })).slice(0, 3), ['You took too long before Leg 1 ended, so nobody wins.', 'Bob', unfinished]);
  assert.deepEqual((await ended({ leftBy: 'bob', leftHow: 'timeout', winnerSeat: 0 })).slice(0, 2), ['{name} took too long. You win.', 'Bob']);
  assert.deepEqual((await ended({ leftBy: 'bob', leftHow: 'timeout' })).slice(0, 2), ['{name} took too long before Leg 1 ended, so nobody wins.', 'Bob']);
});

test('what the site made of a match that was left is told on, also when it could only be reached later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gone = { ok: true, room: roomOf({ status: 'abandoned', leftBy: 'bob', leftHow: 'away' }) };
  const s = site({ '/rooms/r1/leave': gone });
  s.client.onWsMessage({ type: 'room.state', room: roomOf() });
  await s.client.leaveRoom();
  assert.deepEqual(s.left, [['r1', 'bob']]);
  await s.client.leaveRoomById('r1');  // (from the Online page)
  assert.equal(s.left.length, 2);
  const late = site({ '/rooms/r1/leave': new TypeError('not reached') });
  late.client.onWsMessage({ type: 'room.state', room: roomOf() });
  await assert.rejects(late.client.leaveRoom());
  assert.deepEqual(late.left, []);
  late.answers['/rooms/r1/leave'] = gone;
  t.mock.timers.tick(3000);
  await settle();
  assert.deepEqual(late.left, [['r1', 'bob']]);
});

test('End match came too late, as they are back or their visit counts now: no alarm between strangers; in any other room as before', async () => {
  for (const [opts, words] of [[{}, []], [{ opts: { start: 501 } }, ['Could not end match']]]) {
    const s = site({ '/rooms/r1/forfeit': refused(409) });
    s.client.onWsMessage({ type: 'room.state', room: roomOf(opts) });
    await s.client.claimForfeit('r1');
    assert.deepEqual(s.errors.map(e => e.detail), words);
    s.answers['/rooms/r1/forfeit'] = refused(500);
    await s.client.claimForfeit('r1');
    assert.equal(s.errors.length, words.length + 1);
  }
});

test('the Online page opens at Find a match only where there is one', () => {
  assert.equal(resolveOnlineHubTab({ tab: 'find', finds: true }), 'find');
  assert.equal(resolveOnlineHubTab({ tab: 'find' }), 'create', 'switched off since it was last open');
  assert.equal(resolveOnlineHubTab({ tab: 'find', finds: true, hasJoinCode: true }), 'join');
  assert.equal(resolveOnlineHubTab({ tab: 'friends', finds: true }), 'friends');
});
