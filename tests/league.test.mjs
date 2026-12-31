// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Online leagues without a screen (web/league.js): what to do next, what a line says,
// the round, whether the picture arrives, and what holds a match.
import test from 'node:test';
import assert from 'node:assert/strict';
import { legsFor, lineState, nextThing, pictureWatch, roundCount, roundNow, viewTrouble } from '../web/league.js';

const NOW = new Date(2027, 0, 20, 12).getTime(), HOUR = 3600e3, DAY = 24 * HOUR;
const match = (slot, more = {}) => ({ slot, round: slot + 1, a: 1, b: slot + 2, mine: true, canPlay: true, how: null, held: null, stopped: null,
  winner: null, legs: null, due: NOW + (slot + 1) * 7 * DAY, overdue: false, agreedAt: null, offer: null, room: null, ...more });
const league = (...matches) => ({ status: 'running', me: 1, rounds: 3, matches });
const next = (...matches) => { const x = nextThing(league(...matches), NOW); return [x.kind, x.match?.slot]; };

test('leagues: the block says the most pressing thing, in the order of the design', () => {
  const lobby = { room: { status: 'lobby', otherThere: true } }, going = { room: { status: 'playing' } };
  const today = { agreedAt: NOW + 2 * HOUR }, answer = { offer: { by: 4, times: [NOW + DAY] } }, late = { due: NOW - DAY, overdue: true };
  assert.deepEqual(next(match(0, going), match(1, lobby)), ['here', 1]);
  assert.deepEqual(next(match(0, today), match(1, going)), ['going', 1]);
  assert.deepEqual(next(match(0, today), match(2, answer)), ['today', 0]);
  assert.deepEqual(next(match(0, late), match(2, answer)), ['answer', 2]);
  assert.deepEqual(next(match(0), match(1, late)), ['overdue', 1]);
  assert.deepEqual(next(match(0, { agreedAt: NOW + 3 * DAY }), match(1)), ['next', 1]);
  assert.deepEqual(next(match(0, { agreedAt: NOW + 3 * DAY })), ['later', 0]);
  assert.deepEqual(next(match(0, { offer: { by: 1, times: [NOW + DAY] } })), ['waiting', 0]);
  assert.deepEqual(next(match(0, { how: 'played', canPlay: false })), ['done', undefined]);
  // a room nobody else is in, and a time that has passed on an earlier day, are not pressing
  assert.deepEqual(next(match(0, { room: { status: 'lobby', otherThere: false }, agreedAt: NOW - 2 * DAY })), ['next', 0]);
  assert.equal(nextThing({ ...league(match(0)), me: null }, NOW), null);
});

test('leagues: a line, the legs as each player sees them, and the round', () => {
  const state = more => lineState(match(0, more), 1, NOW);
  assert.equal(state({}), 'open');
  assert.equal(state({ overdue: true }), 'overdue');
  assert.equal(state({ agreedAt: NOW + DAY }), 'arranged');
  assert.equal(state({ agreedAt: NOW + DAY, offer: { by: 2, times: [NOW + DAY] } }), 'answer');
  assert.equal(state({ stopped: { legs: [2, 1] } }), 'stopped');
  assert.equal(state({ held: 'disputed' }), 'held');
  assert.equal(state({ how: 'settled', winner: 2 }), 'settled');
  assert.equal(state({ how: 'expired' }), 'nopoints');
  assert.equal(state({ how: 'forfeit', winner: 1 }), 'played');
  assert.deepEqual(legsFor(match(0, { legs: [3, 1] }), 2), [1, 3]);
  assert.deepEqual(legsFor(match(0, { legs: [3, 1] })), [3, 1]);
  assert.deepEqual([3, 4, 7, 8].map(roundCount), [3, 3, 7, 7]);
  assert.equal(roundNow(league(match(0, { due: NOW - 1 }), match(1)), NOW), 2);
  assert.equal(roundNow(league(match(0, { due: NOW - 1 })), NOW), 3);
});

test('leagues: the picture is judged by what arrives', () => {
  const w = pictureWatch(20000);
  assert.equal(w.feed(0, 0), 'waiting');
  assert.equal(w.feed(0, 20000), 'gone');  // never came
  assert.equal(w.feed(9, 21000), 'here');
  assert.equal(w.feed(9, 40000), 'here');
  assert.equal(w.feed(9, 41000), 'gone');  // stood still
  assert.equal(w.feed(2, 42000), 'gone');  // a new connection counts from nought
  assert.equal(w.feed(5, 43000), 'here');
});

test('leagues: what holds a match, whose camera it is, and when there is something to choose', () => {
  const said = more => ({ withoutView: false, endedBy: null, cameraOffSince: {}, pictureLostAt: null, saidPlayOn: [], waitMs: 120000, ...more });
  assert.equal(viewTrouble(said({}), 'me', NOW), null);
  assert.equal(viewTrouble(said({ pictureLostAt: NOW, withoutView: true }), 'me', NOW), null);
  assert.deepEqual(viewTrouble(said({ cameraOffSince: { me: NOW - 1000 } }), 'me', NOW), { kind: 'mine', left: 119000, over: false, answered: false });
  assert.equal(viewTrouble(said({ cameraOffSince: { you: NOW - 120000 } }), 'me', NOW).over, true);
  const lost = viewTrouble(said({ pictureLostAt: NOW - 130000, saidPlayOn: ['me'] }), 'me', NOW);
  assert.deepEqual([lost.kind, lost.over, lost.answered], ['lost', true, true]);
});
