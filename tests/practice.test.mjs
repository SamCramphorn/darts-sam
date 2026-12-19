// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { x01HubSummary } from '../web/stats.js';
import { compute, gameById, newMatch } from '../web/engine.js';
import { calendar, challengePlay, challengeScore, dailyDouble, dailyGoal, practicePlay, resultHtml, savePractice, weeklyScores } from '../web/practice.js';

test('quick practice ends after 15 darts and updates once even after a correction', () => {
  const play = practicePlay(8);
  const m = { ...newMatch(play.gameId, ['Player'], play.opts), playerIds: play.ids, id: 'a' };
  const store = { get: () => store.rows, set: (_, v) => { store.rows = v; }, rows: [] };
  for (let n = 0; n < 15; n++) {
    assert.equal(compute(m).winner, null);
    m.log.push({ t: 'dart', src: 'tap', seg: 20, mult: 1, ts: Date.now() });
  }
  const state = compute(m);
  assert.equal(state.winner, 0);
  assert.equal(gameById('countup').result(state), '300 points in 15 darts');
  savePractice(store, m, state);
  savePractice(store, m, state);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].score, 300);
  assert.match(resultHtml(m, state, store), /Aim for 305/);
  savePractice(store, m, null);
  assert.deepEqual(store.rows, []);
});

test('daily goal stays fixed during retries and weekly ranks reset Monday', () => {
  const date = new Date(2026, 11, 14, 12);
  const history = [{ pid: 1, score: 300, day: '2026-12-13' }, { pid: 2, score: 400, day: '2026-12-14' }];
  assert.equal(dailyGoal(history, 1, date).target, 310);
  history.push({ pid: 1, day: '2026-12-14', target: 310, score: 200 }, { pid: 1, day: '2026-12-14', score: 100 });
  assert.deepEqual(dailyGoal(history, 1, date), { target: 310, best: 200 });
  assert.deepEqual(weeklyScores(history, date), [[2, 400], [1, 200]]);
});

test('friend challenges only accept bounded scores and cap perfect games', () => {
  for (const x of ['-1', '901', 'Infinity', '1.5', '1&x']) assert.equal(challengeScore('#/hub?beat=' + x), null);
  assert.equal(challengeScore('#/hub?beat=0'), 0);
  assert.equal(challengePlay(1, 300).opts.practice.target, 301);
  assert.equal(challengePlay(1, 900).opts.practice.target, 900);
});

test('calendar reminder starts at the next local occurrence', () => {
  const file = calendar('18:30', new Date(2026, 11, 31, 19));
  assert.match(file, /DTSTART:20270101T183000\r\n/);
  assert.match(file, /RRULE:FREQ=DAILY/);
  assert.throws(() => calendar('25:00'));
});

test('X01 practice goal uses the human average even when the bot starts', () => {
  const match = { gameId: 'x01', opts: { start: 501 } };
  const sheet = { game: 'x01', opts: match.opts, players: ['Bot', 'Player'], bots: [3, null],
    visits: [[0, 1, 1, 0, null, 100, 3], [1, 1, 2, 0, null, 60, 3]] };
  const result = resultHtml(match, {}, null, sheet);
  assert.match(result, /data-seat="1"/);
  assert.match(result, /305 points in 15 darts/);
  assert.equal(resultHtml(match, {}, null, { ...sheet, bots: [null, null] }), '');
});

test('daily doubles use X01 weaknesses, stay fixed per player, then rotate', () => {
  const data = new Map();
  const store = { get: (k, d) => data.get(k) ?? d, set: (k, v) => data.set(k, v) };
  const sheet = (aim, darts) => ({ game: 'x01', opts: { start: aim * 2, out: 'double' },
    players: ['Player'], me: 0, visits: [[0, 1, 1, 0, darts]] });
  const matches = Array.from({ length: 6 }, () => [
    sheet(5, [0, 0, 0]), sheet(8, [0, 0, 82]), sheet(16, [162]), sheet(20, [202]),
  ]).flat();
  const choices = x01HubSummary(matches).practiceDoubles;
  const date = new Date(2026, 11, 31, 12);
  assert.equal(dailyDouble(store, 1, [], date), null);
  const focus = dailyDouble(store, 1, choices, date);
  assert.deepEqual([focus.aim, focus.hit, focus.darts], [5, 0, 18]);
  assert.equal(dailyDouble(store, 1, choices.slice(1), date).aim, 5);
  assert.equal(dailyDouble(store, 2, choices.slice(1), date).aim, 8);

  const play = practicePlay(1, { aim: focus.aim, day: focus.day });
  const m = { ...newMatch(play.gameId, ['Player'], play.opts), playerIds: play.ids, id: 'drill' };
  for (let i = 0; i < 30; i++) {
    assert.equal(compute(m).winner, null);
    m.log.push({ t: 'dart', src: 'tap', seg: i % 3 === 0 ? 8 : 5, mult: i % 3 === 1 ? 1 : 2, ts: +date });
  }
  const state = compute(m);
  assert.equal(state.winner, 0);
  assert.equal(gameById(play.gameId).result(state), '10 of 30 hit');
  savePractice(store, m, state);
  savePractice(store, m, state);
  assert.deepEqual(dailyDouble(store, 1, choices, date).results, [{ id: 'drill', hits: 10 }]);
  assert.equal(data.has('practiceResults'), false);
  savePractice(store, m, null);
  assert.deepEqual(dailyDouble(store, 1, choices, date).results, []);
  assert.equal(dailyDouble(store, 1, choices, new Date(2027, 0, 1)).aim, 8);
});
