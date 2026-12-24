// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Check scoring, turn changes and replay in Golf, Snooker and Bowling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, gameById, newMatch } from '../web/engine.js';
import { botLevel } from '../web/bot.js';
import { rng } from '../web/board.js';

const dart = (seg, mult = 1, y) => ({ t: 'dart', seg, mult, x: 0, y });
const miss = dart(0, 0);
const next = { t: 'next' };
const run = (id, opts, log, players = ['Jack']) => compute({ ...newMatch(id, players, opts), log });
const golf = (log, opts = {}) => run('golf', opts, log);
const snooker = (log, opts = {}) => run('snooker', opts, log, ['Jack', 'Sam']);
const bowl = (log, opts = {}) => run('bowling', opts, log);

test('Golf keeps only real darts and supports undo, last/best scoring and position fallback', () => {
  const log = [dart(1, 1, 130), dart(1, 1, 65)];
  const kept = golf([...log, next]);
  assert.equal(kept.throws.length, 2);
  assert.equal(kept.lastVisit.darts.length, 2);
  assert.equal(kept.scores[0], 3);
  assert.equal(kept.round, 2);
  assert.equal(golf(log).shot, 3);
  assert.equal(golf([log[0], next]).scores[0], 4);
  assert.equal(golf([log[0], next], { golfFlat: true }).scores[0], 3);
  assert.equal(golf([dart(1), next]).scores[0], 3);
  assert.equal(golf([...log, miss]).scores[0], 5);
  assert.equal(golf([...log, miss], { golfBest: true }).scores[0], 3);
  assert.equal(golf([dart(1, 3)], { golfAttempts: 1 }).scores[0], 2);
  assert.equal(golf([dart(1, 2), next]).scores[0], 1);
});

test('Golf plays the same shuffled course for everyone and lowest total wins', () => {
  const m = newMatch('golf', ['A', 'B'], { golfRandom: true, holes: 18 });
  const course = compute(m).course;
  assert.equal(new Set(course).size, 18);
  m.log = course.flatMap(n => [dart(n, 2), dart(n, 3), next]);
  assert.deepEqual(compute(m).scores, [18, 36]);
  assert.equal(compute(m).winner, 0);
  m.log = course.flatMap(n => [dart(n, 2), dart(n, 2)]);
  assert.equal(compute(m).winner, -1);
});

test('Snooker continues breaks over visits and scores a maximum 147 with a final free black', () => {
  const log = Array.from({ length: 15 }, (_, i) => [dart(i + 1), dart(25)]).flat();
  assert.equal(snooker(log).on, 2);
  assert.equal(snooker(log).breakScore, 120);
  const s = snooker([...log, ...[16, 17, 18, 19, 20, 25].map(n => dart(n))]);
  assert.equal(s.winner, 0);
  assert.deepEqual(s.scores, [147, 0]);
  assert.equal(s.recap.text, 'Maximum 147!');
});

test('Snooker handles nominated colours, unavailable reds, early misses, penalties and alternate layouts', () => {
  const log = [dart(1), { t: 'nominate', seg: 3 }, dart(17)];
  assert.equal(snooker(log, { callColour: true }).scores[0], 4);
  assert.equal(snooker([...log, dart(1)]).current, 1);
  assert.equal(snooker([miss]).current, 1);
  assert.equal(snooker([dart(1, 2)], { potSingles: true }).current, 1);
  assert.equal(snooker([dart(1), dart(25)], { blackInner: true }).current, 1);
  assert.equal(snooker([dart(25)], { snookerFoul: true }).scores[1], 7);
  assert.equal(snooker([dart(1), dart(7), dart(1)], { singleRed: true }).scores[0], 9);
  assert.equal(snooker([dart(1), dart(7), dart(1)], { singleRed: true, shortBreak: true }).current, 1);
});

test('Snooker resets the table and alternates the opening player in a best-of-three', () => {
  const frame = [1, 25, 2, 25, 3, 25, 16, 17, 18, 19, 20, 25].map(n => dart(n));
  const opts = { reds: 3, bestOf: 3 };
  const s = snooker(frame, opts);
  assert.equal(s.current, 1);
  assert.equal(s.redsLeft, 3);
  assert.deepEqual(s.frames, [1, 0]);
  assert.equal(snooker([...frame, miss, ...frame], opts).winner, 0);
});

const strike = dart(20, 3), outer = dart(20, 1, 130), inner = dart(20, 1, 70);
test('Bowling scores 300, 130 for repeated three-seven spares and 90 for open frames', () => {
  const perfect = bowl(Array(12).fill(strike));
  assert.equal(perfect.scores[0], 300);
  assert.equal(perfect.recap.text, 'Perfect game!');
  assert.equal(bowl([...Array(10).fill([outer, inner]).flat(), outer]).scores[0], 130);
  assert.equal(bowl(Array(10).fill([dart(20, 2), miss]).flat()).scores[0], 90);
  assert.equal(bowl(Array(10).fill(strike), { noBonus: true }).scores[0], 100);
  assert.equal(bowl(Array(11).fill(strike)).winner, null);
});

test('Bowling counts only personal scoring rolls and preserves the rack in a bonus visit', () => {
  const row = [dart(20), strike];
  const log = [...row, ...row, ...row, strike];
  const opts = { laneMode: 'dart', bowlFrames: 3 };
  const bonus = bowl(log, opts);
  assert.equal(bonus.winner, null);
  assert.deepEqual(bonus.rolls, [10, 10]);
  assert.equal(bowl([...log, strike], opts).scores[0], 90);
  const two = run('bowling', {}, [strike, outer, outer, inner, miss], ['Jack', 'Sam']);
  assert.deepEqual(two.scores, [24, 6]);
  assert.equal(bowl([outer, dart(20, 2)]).scores[0], 3);
  assert.equal(bowl([outer, dart(20, 2)], { capPins: true }).recap.text, 'Spare!');
  assert.equal(bowl([inner, dart(20, 2)], { easyPins: true }).recap.text, 'Spare!');
  assert.equal(bowl([dart(5, 3)], { neighbours: true }).recap.text, 'Strike!');
});

test('new sports: seeded bot visits finish and replay identically', () => {
  const random = rng(147);
  for (const id of ['snooker', 'golf', 'bowling']) {
    const game = gameById(id);
    const m = newMatch(id, ['Jack', 'Sam'], { callColour: true, laneMode: 'dart', golfRandom: true });
    let s = compute(m);
    while (s.winner == null && m.log.length < 500) {
      m.log.push({ t: 'dart', ...game.bot(s, botLevel(7), random), src: 'bot' });
      s = compute(m);
      assert.doesNotMatch(game.panel(s), /undefined|NaN/);
    }
    assert.notEqual(s.winner, null);
    assert.deepEqual(compute(m), s);
  }
});

test('A tie on the final black goes to a deciding black', () => {
  // A takes two red-black pairs and yellow (18). B takes red and green (4).
  // A takes brown (22), B finishes blue, pink, black (22).
  const log = [dart(1), dart(25), dart(2), dart(25), miss, dart(3), miss,
    dart(16), miss, dart(17), miss, dart(18), miss, dart(19), dart(20), dart(25)];
  const opts = { reds: 3 };
  const s = snooker(log, opts);
  assert.deepEqual(s.scores, [22, 22]);
  assert.equal(s.winner, null);
  assert.equal(s.on, 7);
  assert.equal(snooker([...log, dart(25)], opts).winner, 0);
});
