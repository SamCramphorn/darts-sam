// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The deep stats (web/stats.js): X01 figures and the lists behind them, worked
// out from the history the server sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENOUGH, X01_TILES, x01Tile, doubleForm, doubleClockBreakdown, doubleIntentBreakdown, filterAimSamples, fitDispersion, optimalAim, targetAccuracyBreakdown, x01HubSummary, x01PhaseSplit, x01Stats, x01Legs, x01Trend, x01Daily, x01Brackets, headToHead, isFinished, matchSummary, statsCsv, visitsOf, dartTable, visitsWith, setsSideBySide, boardsSideBySide } from '../web/stats.js';
import { createWarmup, practiceStreak, recordPracticeDay, warmupDart, warmupNext, warmupUndo } from '../web/routine.js';

const T20 = 203, S20 = 201, D20 = 202, D16 = 162, S1 = 11, MISS = 0;
const match = (id, visits, more = {}) => ({
  id, game: 'x01', name: 'X01', opts: { start: 501, out: 'double' }, started: 1000, finished: 2000, duration: 1000,
  players: ['Sam', 'Alex'], me: 0, winner: 0, visits, ...more,
});
// Sam throws first and wins 501 in 12 darts: 180, 140, 141 (leaving 40), then D20 with the third dart.
const quick = match('a', [
  [0, 1, 1100, 0, [T20, T20, T20]], [1, 1, 1200, 0, [S20, S20, S20]],
  [0, 2, 1300, 0, [T20, T20, S20]], [1, 2, 1400, 0, [S1, S1, MISS]],
  [0, 3, 1500, 0, [T20, T20, 73]], [1, 3, 1600, 0, [S20, S20, S20]],
  [0, 4, 1700, 0, [MISS, MISS, D20]],
]);
// Sam throws second from 101 and loses: a typed 60, then a bust on 41 (9 leaves 32, D20 is too many).
const lost = match('b', [
  [0, 1, 5100, 0, [T20, S1, MISS]],
  [1, 1, 5200, 0, null, 60, 3],
  [0, 2, 5300, 0, null, 0, 3],
  [1, 2, 5400, 1, [91, D20]],
  [0, 3, 5500, 0, null, 40, 2],
], { opts: { start: 101, out: 'double' }, players: ['Alex', 'Sam'], me: 1, winner: 0, started: 5000 });

test('a visit as the server sends it', () => {
  const [first, , , , , , last] = visitsOf(quick);
  assert.deepEqual(first.darts, [{ seg: 20, mult: 3 }, { seg: 20, mult: 3 }, { seg: 20, mult: 3 }]);
  assert.equal(first.total, 180);
  assert.equal(last.i, 6);
  const typed = visitsOf(lost)[1];
  assert.deepEqual([typed.darts, typed.total, typed.n], [null, 60, 3]);
});

test('x01 leg: what was left, darts at a double, both sides', () => {
  const [leg] = x01Legs(quick);
  assert.deepEqual(leg.mine.map(v => [v.no, v.before, v.score, v.after]), [[1, 501, 180, 321], [2, 321, 140, 181], [3, 181, 141, 40], [4, 40, 40, 0]]);
  assert.deepEqual(leg.mine[3].atDouble, [{ aim: 20, hit: false }, { aim: 20, hit: false }, { aim: 20, hit: true }]);
  assert.equal(leg.mine[3].checkout, true);
  assert.deepEqual([leg.darts, leg.points, leg.checkout, leg.won, leg.first], [12, 501, 40, true, true]);
  assert.equal(leg.avg, 125.25);
  assert.ok(Math.abs(leg.first9 - 461 / 3) < 1e-9);
  assert.equal(leg.sides[1].avg, 122 / 9 * 3);
  assert.equal(leg.sides[1].checkout, null);
  // a bust scores nothing, leaves what was there and counts as three darts
  const bust = x01Legs(lost)[0].mine[1];
  assert.deepEqual([bust.before, bust.score, bust.after, bust.thrown], [41, 0, 41, 3]);
  assert.deepEqual(bust.atDouble, [{ aim: 16, hit: false }]);  // the 9 left 32
});

test('x01 figures, and each tile counted from the list it opens', () => {
  const s = x01Stats([quick, lost, match('c', [], { game: 'clock' }), match('d', [[1, 1, 1, 0, [S20]]])]);
  assert.equal(s.legs.length, 2);  // not the Around the Clock game, nor the leg Sam has not thrown in
  const shows = key => { const t = x01Tile(key), rows = t.rows(s); return t.value ? t.value(s, rows) : rows.length; };
  assert.equal(shows('average'), (561 / 18 * 3).toFixed(1));
  assert.equal(shows('first9'), (521 / 15 * 3).toFixed(1));
  assert.deepEqual(['highest', 't180', 't140', 't100', 't60', 'busts'].map(shows), [180, 1, 2, 0, 1, 1]);
  // Below 100 in steps of ten: Sam's typed 60 is the only one
  assert.deepEqual(['t90', 't80', 't70', 't60', 't50'].map(shows), [0, 0, 0, 1, 0]);
  assert.equal(shows('checkout'), '25.0%');
  // Scoring darts (over 100 left, single darts known): Sam's 180, 140 and 141
  assert.deepEqual(['on20', 'rateT20', 'wide20', 'dart1', 'dart2', 'dart3'].map(shows), ['88.9%', '77.8%', '0.0%', '60.0', '60.0', '33.7']);
  assert.deepEqual(['under30', 'b26'].map(shows), [0, 0]);
  // Visits begun on a finish: on 40 (made), on 41 (bust), on 101 (typed 60)
  assert.deepEqual(['co40', 'co80', 'co170'].map(shows), ['100% (1/1)', '0% (0/1)', '0% (0/1)']);
  assert.deepEqual(['bestDouble', 'worstDouble'].map(shows), [null, null]);  // no double with 6 darts yet
  assert.deepEqual(x01Daily(s).map(d => d.darts), [18]);  // all on one day
  assert.deepEqual(s.doubles, [{ aim: 20, hit: 1, darts: 3 }, { aim: 16, hit: 0, darts: 1 }]);
  assert.deepEqual(['bestCheckout', 'tonCheckouts', 'played', 'won'].map(shows), [40, 0, 2, 1]);
  assert.deepEqual(['holds', 'breaks', 'bestLeg', 'perLeg', 'in15', 'in18'].map(shows), ['1/1', '0/1', 12, '12.0', 1, 1]);
  for (const t of X01_TILES.flatMap(g => g.tiles)) assert.ok(Array.isArray(t.rows(s)), t.key);
  assert.equal(x01Stats([match('c', [], { game: 'clock' })]), null);
});

test('X01 average can be limited to 501 games', () => {
  const short = match('short', quick.visits, { opts: { start: 301, out: 'double' } });
  assert.equal(x01Stats([quick, short], 501).average, x01Stats([quick]).average);
  assert.equal(x01Stats([quick, short], 301).average, x01Stats([short]).average);
});

test('dashboard uses recorded finishing darts and the same records as Stats', () => {
  const summary = x01HubSummary([quick, lost]);
  assert.deepEqual([summary.coHits, summary.coAtt, summary.coPct], [1, 4, 25]);
  assert.deepEqual([summary.bestLeg, summary.highOut, summary.tons180], [12, 40, 1]);
  assert.equal(x01HubSummary([quick]).coPct, 33);
  assert.equal(x01HubSummary([lost]).coPct, 0);
  assert.equal(x01HubSummary([]).coPct, null);
  const typed = match('typed', [[0, 1, 1, 0, null, 40, 2]], { opts: { start: 40, out: 'double' } });
  assert.equal(x01HubSummary([typed]).coPct, null);
});

test('finishing doubles compare hit rates, skip small samples and retain zero hits', () => {
  const doubles = [[20, 8, 20], [16, 6, 10], [8, 1, 10], [4, 0, 6], [25, 5, 5]]
    .map(([aim, hit, darts]) => ({ aim, hit, darts }));
  const form = doubleForm({ doubles });
  assert.deepEqual(form.favourites.map(d => d.aim), [16, 20]);
  assert.deepEqual(form.practise.map(d => d.aim), [4, 8]);
  assert.equal(x01Tile('bestDouble').value({ doubles }), 'D16 · 60%');
  assert.equal(x01Tile('worstDouble').value({ doubles }), 'D4 · 0%');
  for (const rows of [[], [doubles[0]], [doubles[0], { aim: 2, hit: 4, darts: 10 }]]) {
    assert.deepEqual(doubleForm({ doubles: rows }), { favourites: [], practise: [] });
  }
});

test('straight out has no darts at a double; nothing thrown gives no figures', () => {
  const s = x01Stats([match('e', [[0, 1, 1, 0, [S20, S20, D20]]], { opts: { start: 301, out: 'straight' }, winner: null })]);
  assert.equal(s.coDarts, 0);
  assert.equal(x01Tile('checkout').value(s), null);
  assert.equal(x01Tile('played').rows(s).length, 0);  // not finished
});

test('on 50, a dart counts as one at the bull only if it lands there or is the last', () => {
  const on50 = darts => x01Legs(match('f', [[0, 1, 1, 0, darts]], { opts: { start: 50, out: 'double' }, winner: null }))[0].mine[0].atDouble;
  assert.deepEqual(on50([101, D20]), [{ aim: 20, hit: true }]);  // 10, D20: the 10 was a set-up dart
  assert.deepEqual(on50([251, MISS, MISS]), [{ aim: 25, hit: false }]);
  assert.deepEqual(on50([MISS, MISS, 252]), [{ aim: 25, hit: true }]);
});

test('darts by number, from visits with single darts', () => {
  const mine = [quick, lost].flatMap(m => visitsOf(m).filter(v => v.p === m.me));
  const table = dartTable(mine);
  assert.deepEqual(table[0], { seg: 20, by: [0, 1, 2, 7], n: 10, share: 10 / 14 });
  assert.deepEqual(table.find(r => r.seg === 0).by, [2, 0, 0, 0]);
  assert.equal(table.reduce((n, r) => n + r.n, 0), 14);  // the typed visit has no darts to count
  assert.equal(visitsWith(mine, 0).length, 1);
  assert.equal(visitsWith(mine, 9).length, 1);
});

test('a match of several legs is split into its legs', () => {
  // First to two legs from 101: Sam wins the first, Alex (who starts the second) wins it,
  // Sam starts the third and it is not finished.
  const legs = x01Legs(match('g', [
    [0, 1, 100, 0, [T20, S1, D20]],
    [1, 2, 200, 0, [T20, S1, MISS]], [0, 2, 300, 0, [T20, MISS, MISS]], [1, 3, 400, 0, [D20]],
    [0, 4, 500, 0, [S20]],
  ], { opts: { start: 101, out: 'double', legs: 2, sets: 1 }, winner: null }));
  assert.deepEqual(legs.map(l => [l.n, l.of, l.when, l.first, l.finished, l.won, l.darts, l.checkout]), [
    [1, 3, 100, true, true, true, 3, 101], [2, 3, 200, false, true, false, 3, null], [3, 3, 500, true, false, false, 1, null]]);
  assert.deepEqual(legs[1].visits.map(v => [v.p, v.no, v.before, v.after]), [[1, 1, 101, 40], [0, 1, 101, 41], [1, 2, 40, 0]]);
  assert.equal(legs[1].sides[1].checkout, 40);
  const s = x01Stats([legs[0].m]);
  assert.deepEqual(['played', 'won', 'holds', 'breaks'].map(k => x01Tile(k).rows(s).length), [2, 1, 1, 1]);
});

test('sets of darts side by side: each set\'s figures, once there are enough darts behind them', () => {
  // Sam's 12-darter thrown with red, 101 games with blue, and one with no set said.
  const many = n => Array.from({ length: n }, (_, i) => ({ ...quick, id: `q${i}`, darts: 'red' }));
  const blue = { ...lost, darts: 'blue' }, unsaid = { ...quick, id: 'u', darts: null };
  let side = setsSideBySide([...many(1), blue, unsaid]);
  assert.deepEqual([...side.keys()], ['red', 'blue', null]);
  const red = side.get('red');
  assert.deepEqual([red.x01Darts, red.coDarts, red.coHit, red.singles, red.trebleHits], [12, 3, 1, 12, 8]);
  assert.deepEqual(red.need, { average: ENOUGH.average - 12, checkout: ENOUGH.checkout - 3, trebles: ENOUGH.trebles - 12 });
  assert.deepEqual([red.average, red.checkout, red.trebles], [null, null, null]);  // not enough yet
  // blue: only Sam's visits (Alex threw first): a typed 60 counts 3 in the average but has no single
  // darts, and the bust's two darts count as three in the average, as the X01 tiles count them
  const b = side.get('blue');
  assert.deepEqual([b.x01Darts, b.singles, b.trebleHits], [6, 2, 0]);

  // 17 games: 51 darts at a double (17 hit) is enough for checkouts, 204 darts is not for the rest
  side = setsSideBySide(many(17));
  assert.equal(side.get('red').checkout, 17 / 51 * 100);
  assert.deepEqual([side.get('red').average, side.get('red').trebles], [null, null]);
  // 25 games of 12 darts is 300 X01 darts and 300 single darts: everything shows
  const r = setsSideBySide(many(25)).get('red');
  assert.equal(r.average, 501 / 12 * 3);
  assert.equal(r.trebles, 8 / 12 * 100);
  assert.deepEqual(r.need, { average: 0, checkout: 0, trebles: 0 });
  assert.deepEqual(setsSideBySide([]), new Map());
});

test('boards side by side: the same figures, grouped by the board each game was on', () => {
  const side = boardsSideBySide([{ ...quick, board: 'old', darts: 'red' }, { ...lost, board: 'new', darts: 'red' }]);
  assert.deepEqual([...side.keys()], ['old', 'new']);
  assert.equal(side.get('old').x01Darts, 12);
  assert.equal(side.get('new').x01Darts, 6);
  assert.equal(side.get('old').average, null);  // not enough yet, as for sets
});

test('matchSummary: everyone side by side, the best marked, X01 leg by leg', async () => {
  const { matchSummary } = await import('../web/stats.js');
  // 101, first to 2 legs. A: T20 S11 (40 left), then D20 out; B: 60 (41 left). Leg 2 unfinished, B typed a visit.
  const m = { game: 'x01', opts: { start: 101, legs: 2 }, players: ['A', 'B'], started: 0, visits: [
    [0, 1, 1, 0, [203, 11, 0]], [1, 1, 2, 0, [201, 201, 201]], [0, 2, 3, 0, [202]],
    [0, 1, 4, 0, [201, 0, 0]], [1, 1, 5, 0, null, 45, 3]] };
  const { rows, legs } = matchSummary(m);
  const line = label => rows.find(r => r.label === label);
  assert.deepEqual(line('Legs won').cells, ['1', '0']);
  assert.equal(line('Legs won').best, 0);
  assert.deepEqual(line('Highest checkout').cells, ['40', '–']);
  assert.deepEqual(line('Checkout rate').cells, ['50% (1/2)', '–']);  // the miss left on 40 was a dart at D20
  assert.deepEqual(line('Trebles').cells, ['1', '0']);
  assert.deepEqual(line('Darts thrown').cells, ['7', '6']);
  assert.equal(line('Darts thrown').best, null);  // more or fewer is neither better nor worse
  assert.equal(line('Highest checkout').best, null);  // only one player has one
  assert.equal(legs.length, 2);
  assert.deepEqual(legs[0], { n: 1, set: 1, winner: 0, cells: [{ avg: '75.8', darts: 4 }, { avg: '60.0', darts: 3 }] });
  assert.equal(legs[1].winner, null);
  // other games: the darts alone
  assert.deepEqual(matchSummary({ ...m, game: 'cricket' }).rows.map(r => r.label),
    ['Darts thrown', 'Trebles', 'Doubles', 'Bulls (25 and 50)', 'Misses']);
});

test('99 Darts scoresheet counts only the selected number and keeps runs across visits', () => {
  const { rows } = matchSummary({ game: 'd99', players: ['A', 'B'], opts: { seg: 19 }, visits: [
    [0, 1, 0, 0, [203, 191, 193]], [1, 1, 0, 0, [191, 0, 191]], [0, 2, 0, 0, [192]],
  ] });
  assert.deepEqual(rows.slice(0, 3), [
    { label: 'Hits', cells: ['3', '2'], best: 0 },
    { label: 'Points', cells: ['6', '2'], best: 0 },
    { label: 'Best run of hits', cells: ['3', '1'], best: 0 },
  ]);
});

test('matchSummary: 121 Checkout and Random Checkout count darts at a double, not rounds', async () => {
  const { matchSummary } = await import('../web/stats.js');
  // 121 in nine darts: T20 T11 D14 hits 1/1 dart at a double; then 122 gets down to 40
  // (T20 S20 S2) and misses 6 darts at D20 (two visits of misses) -> 1/7 darts at a double, not 1/2 rounds.
  const m = { game: 'c121', opts: { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 }, players: ['A'], started: 0, visits: [
    [0, 1, 1, 0, [203, 113, 142]],
    [0, 2, 2, 0, [203, 201, 21]], [0, 3, 3, 0, [0, 0, 0]], [0, 4, 4, 0, [0, 0, 0]],
  ] };
  assert.deepEqual(matchSummary(m).rows.find(r => r.label === 'Checkout rate').cells, ['14% (1/7)']);

  // 10 rounds of 121, each down to D20 after 3 darts and 6 darts at the double -> 60 chances, not 10
  const visits60 = [];
  let rnd = 0;
  for (let r = 0; r < 10; r++) {
    visits60.push([0, ++rnd, rnd, 0, [203, 11, 201]]);  // 121 -> 40
    visits60.push([0, ++rnd, rnd, 0, [0, 0, 0]]);       // 3 darts at D20
    visits60.push([0, ++rnd, rnd, 0, [0, 0, 0]]);       // 3 darts at D20
  }
  const m60 = { game: 'c121', opts: { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 }, players: ['A'], started: 0, visits: visits60 };
  assert.deepEqual(matchSummary(m60).rows.find(r => r.label === 'Checkout rate').cells, ['0% (0/60)']);

  // Typed visits have no single darts, so they do not add double attempts
  const mTyped = { game: 'c121', opts: { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 }, players: ['A'], started: 0, visits: [
    [0, 1, 1, 0, [203, 113, 142]], [0, 2, 2, 0, null, 0, 3], [0, 3, 3, 0, null, 0, 3], [0, 4, 4, 0, null, 0, 3]] };
  assert.deepEqual(matchSummary(mTyped).rows.find(r => r.label === 'Checkout rate').cells, ['100% (1/1)']);

  // Random Checkout also counts darts at a double
  const { targets: rcTargets } = await import('../web/games/rcheckout.js');
  const [t0] = rcTargets(7, 'low', 10);
  const setup = t0 % 2 === 1 ? [11] : [];
  const dbl = ((t0 - (t0 % 2)) / 2) * 10 + 2;
  const mRc = { game: 'rcheckout', opts: { range: 'low', darts: 6, count: 10, seed: 7 }, players: ['A'], started: 0, visits: [
    [0, 1, 1, 0, [...setup, 0, dbl].slice(0, 3)],
  ] };
  assert.deepEqual(matchSummary(mRc).rows.find(r => r.label === 'Checkout rate').cells, ['50% (1/2)']);
});

test('x01Trend and x01Brackets summarise recent form and visit score distribution', () => {
  // Two 101 legs: first leg 6 darts (50.5 avg), second leg 3 darts (101.0 avg -> +50.5 delta)
  const m = {
    game: 'x01', opts: { start: 101, legs: 2 }, players: ['Sam'], me: 0, started: 1000,
    visits: [
      [0, 1, 1001, 0, null, 61, 3], [0, 2, 1002, 0, null, 40, 3],
      [0, 1, 1003, 0, null, 101, 3],
    ],
  };
  const s = x01Stats([m]);
  const trend = x01Trend(s);
  assert.equal(trend.legs.length, 2);
  assert.equal(Math.round(trend.min * 10) / 10, 50.5);
  assert.equal(Math.round(trend.max * 10) / 10, 101);
  assert.equal(Math.round(trend.delta * 10) / 10, 50.5);

  const brackets = x01Brackets(s);
  const byLabel = Object.fromEntries(brackets.map(b => [b.label, b.count]));
  assert.deepEqual(byLabel, { '180': 0, '140+': 0, '100+': 1, '90+': 0, '80+': 0, '70+': 0, '60+': 1, '50+': 0, 'Under 50': 1 });
});

test('x01Trend groups 3-dart average by days, weeks, months, and years', () => {
  const ts = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0).getTime();
  const leg = (y, m, d, score, darts = 3) => ({
    game: 'x01', opts: { start: 101, legs: 1 }, players: ['Sam'], me: 0, started: ts(y, m, d),
    visits: [[0, 1, ts(y, m, d), 0, null, score, darts]],
  });
  const s = x01Stats([
    leg(2025, 11, 10, 60, 3),  // 60.0 avg, Mon 10 Nov 2025
    leg(2026, 11, 2, 45, 3),   // Mon 2 Nov 2026
    leg(2026, 11, 2, 75, 6),   // Same day -> weighted avg (45+75)/(3+6)*3 = 40.0
    leg(2026, 11, 4, 90, 3),   // Same week (2-8 Nov), diff day -> 90.0
    leg(2026, 11, 18, 60, 3),  // Diff week in Nov 2026 -> 60.0
  ]);

  const days = x01Trend(s, { by: 'days' });
  assert.equal(days.by, 'days');
  assert.equal(days.points.length, 4);
  assert.deepEqual(days.points.map(p => Math.round(p.avg * 10) / 10), [60, 40, 90, 60]);

  const weeks = x01Trend(s, { by: 'weeks' });
  assert.equal(weeks.points.length, 3);
  assert.deepEqual(weeks.points.map(p => Math.round(p.avg * 10) / 10), [60, 52.5, 60]);

  const months = x01Trend(s, { by: 'months' });
  assert.equal(months.points.length, 2);
  assert.deepEqual(months.points.map(p => Math.round(p.avg * 10) / 10), [60, 54]);

  const years = x01Trend(s, { by: 'years' });
  assert.equal(years.points.length, 2);
  assert.deepEqual(years.points.map(p => p.key), ['2025', '2026']);

  // Single bucket still returns a point so the scale switcher stays visible
  const oneYear = x01Trend(x01Stats([leg(2026, 11, 2, 60, 3)]), { by: 'years' });
  assert.equal(oneYear.points.length, 1);
  assert.equal(oneYear.delta, 0);
});

test('headToHead aggregates 2-player rivalry records and X01 averages', () => {
  const m1 = { game: 'x01', opts: { start: 101 }, players: ['Sam', 'Jo'], me: 0, winner: 0, started: 1,
    visits: [[0, 1, 1, 0, null, 101, 3]] };
  const m2 = { game: 'x01', opts: { start: 101 }, players: ['Sam', 'Jo'], me: 0, winner: 1, started: 2,
    visits: [[0, 1, 2, 0, null, 41, 3], [1, 1, 3, 0, null, 101, 3]] };
  const rows = headToHead([m1, m2]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].opponent, 'Jo');
  assert.equal(rows[0].won, 1);
  assert.equal(rows[0].lost, 1);
  assert.equal(rows[0].bestCheckout, 101);
});

test('practiceStreak counts consecutive practice days', () => {
  const mem = new Map();
  const st = { get: (k, d) => mem.has(k) ? mem.get(k) : d, set: (k, v) => mem.set(k, v) };
  recordPracticeDay(st, new Date(2026, 10, 24));
  recordPracticeDay(st, new Date(2026, 10, 25));
  assert.deepEqual(practiceStreak(st, new Date(2026, 10, 26)), { days: 2, doneToday: false });
  recordPracticeDay(st, new Date(2026, 10, 26));
  assert.deepEqual(practiceStreak(st, new Date(2026, 10, 26)), { days: 3, doneToday: true });
});

test('statsCsv exports X01 and non-X01 visits as RFC 4180 CSV', () => {
  const m1 = {
    id: 'm1', game: 'x01', name: 'X01', started: 1700000000000, me: 0, winner: 0,
    players: ['Sam, Jr.', 'Alex'], opts: { start: 301, out: 'double' },
    visits: [
      [0, 1, 1700000001000, 0, [203, 203, 203]],
      [1, 1, 1700000002000, 0, null, 60, 3],
      [0, 2, 1700000003000, 0, [203, 193, 22]],
    ],
  };
  const m2 = {
    id: 'm2', game: 'countup', name: 'Count Up', started: 1700000010000, me: 0, winner: 0,
    players: ['Sam'], opts: { rounds: 1 },
    visits: [[0, 1, 1700000011000, 0, [201, 201, 0]]],
  };
  const csv = statsCsv([m1, m2]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /^Date,Match ID,Game,Players,Result,Leg,Round,Score,Bust,Darts Thrown,Darts,Left Before,Left After,Checkout$/);
  assert.ok(lines[1].includes('"Sam, Jr. vs Alex"'));
  assert.ok(lines[1].includes(',Won,1,1,180,No,3,T20 T20 T20,301,121,No'));
  assert.ok(lines[2].includes(',Won,1,2,121,No,3,T20 T19 D2,121,0,Yes'));
  assert.ok(lines[3].includes(',m2,Count Up,Sam,Finished,,1,40,No,3,20 20 Miss,,,'));
});

test('pre-match warm-up darts: 9 darts per human player, bots skipped, undo works', () => {
  // Human + Bot: only human throws 9 warm-up darts
  const w1 = createWarmup([null, 5], 9);
  assert.deepEqual(w1.thrown, [0, 9]);
  assert.equal(w1.current, 0);
  for (let i = 0; i < 8; i++) assert.equal(warmupDart(w1, { seg: 20, mult: 1 }).done, false);
  assert.equal(warmupUndo(w1), true);
  assert.equal(w1.thrown[0], 7);
  assert.equal(warmupDart(w1, { seg: 20, mult: 3 }).done, false);
  assert.equal(warmupDart(w1, { seg: 20, mult: 3 }).done, true);
  assert.equal(w1.done, true);

  // Two humans alternate 3 darts each until both reach 9
  const w2 = createWarmup([null, null], 9);
  for (let i = 0; i < 3; i++) warmupDart(w2, { seg: 20, mult: 1 });
  assert.equal(w2.current, 1);
  warmupNext(w2);  // player 1 skips visit -> back to player 0
  assert.equal(w2.current, 0);
  assert.deepEqual(w2.thrown, [3, 3]);
});

test('isFinished and headToHead handle drawn Aussie Rules matches and skip unfinished or co-op games', () => {
  const won = { id: 'a1', game: 'aussie-rules', opts: {}, players: ['Sam', 'Jo'], me: 0, winner: 0, started: 1, finished: 10, visits: [] };
  const drawn = { id: 'a2', game: 'aussie-rules', opts: {}, players: ['Sam', 'Jo'], me: 0, winner: null, started: 2, finished: 20, visits: [] };
  const unfinished = { id: 'a3', game: 'aussie-rules', opts: {}, players: ['Sam', 'Jo'], me: 0, winner: null, started: 3, finished: null, visits: [] };
  const coop = { id: 'z1', game: 'zombies', opts: {}, players: ['Sam', 'Jo'], me: 0, winner: null, started: 4, finished: 40, visits: [] };

  assert.equal(isFinished(won), true);
  assert.equal(isFinished(drawn), true);
  assert.equal(isFinished(unfinished), false);
  assert.equal(isFinished(coop), true);

  const rows = headToHead([won, drawn, unfinished, coop]);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].played, rows[0].won, rows[0].draws, rows[0].lost], [2, 1, 1, 0]);
  assert.equal(rows[0].winPct, 50);
});

test('matchSummary and statsCsv compute accurate Aussie Rules scores, defend against CSV injection, and guard bad timestamps', () => {
  // Q1: goal 20 (6), behinds 5/1 (1)
  // Q2: goal 6 (6), behinds 13/10 (1)
  // Q3: goal 3 (6), behinds 17/19 (1)
  // Q4: goal 11 (6), behinds 8/14 (1)
  const aussie = {
    id: 'ar1', game: 'aussie-rules', name: 'Aussie Rules', opts: {},
    started: 1700000000000, finished: 1700000050000, me: 0, winner: 0,
    players: ['=Sam', '+Alex'],
    visits: [
      [0, 1, 1700000001000, 0, [202, 51, 191]], // Q1: 2 goals (12) + 1 behind (1) + 0 = 13
      [1, 1, 1700000002000, 0, [201, 11, 0]],   // Q1: 1 goal (6) + 1 behind (1) = 7
      [0, 2, 'not-a-date', 0, [63, 132, 0]],    // Q2: 3 goals (18) + 2 behinds (2) = 20
      [1, 2, 1700000004000, 0, [61, 101, 0]],   // Q2: 1 goal (6) + 1 behind (1) = 7
    ],
  };

  const summary = matchSummary(aussie);
  const scoreRow = summary.rows.find(r => r.label === 'Score');
  const gbRow = summary.rows.find(r => r.label === 'Goals.Behinds');
  assert.deepEqual(scoreRow.cells, ['33', '14']);
  assert.equal(scoreRow.best, 0);
  assert.deepEqual(gbRow.cells, ['5.3', '2.2']);
  assert.equal(gbRow.best, null);

  const csv = statsCsv([aussie]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 3);
  // Leading '=' in Players cell is neutralized with a leading apostrophe
  assert.ok(lines[1].includes("'=Sam vs +Alex"));
  // Q1 visit scores 13 (not raw 20*2 + 5 + 19 = 64)
  assert.ok(lines[1].includes(',ar1,Aussie Rules,\'=Sam vs +Alex,Won,,1,13,No,3,D20 5 19,,,'));
  // Invalid timestamp produces empty Date column instead of throwing, and Q2 scores 20
  assert.ok(lines[2].startsWith(',ar1,Aussie Rules,\'=Sam vs +Alex,Won,,2,20,No,3,T6 D13 Miss,,,'));

  // Drawn Aussie Rules match reports Draw in Result column; negative numbers stay unprefixed
  const drawn = {
    id: 'ar2', game: 'aussie-rules', name: 'Aussie Rules', opts: {},
    started: 1700000000000, finished: 1700000050000, me: 0, winner: null,
    players: ['-2+3', '@Bot'],
    visits: [[0, 1, 1700000001000, 0, [201, 0, 0]], [1, 1, 1700000002000, 0, [201, 0, 0]]],
  };
  const drawnCsv = statsCsv([drawn]);
  assert.ok(drawnCsv.includes("'-2+3 vs @Bot,Draw,,1,6,"));

  const negScore = {
    id: 'neg', game: 'bobs27', name: "Bob's 27", opts: {},
    started: 1700000000000, finished: 1700000050000, me: 0, winner: 0,
    players: ['Sam'],
    visits: [[0, 1, 1700000001000, 0, null, -5, 3]],
  };
  assert.ok(statsCsv([negScore]).includes(',-5,No,3,typed,'));
});

test('headToHead keys rivals by id, skips stand-ins, counts household players', () => {
  const mk = (id, ids, names, started, standin = [false, false]) => ({ id, game: 'aussie-rules', opts: {}, players: names, ids, standin, me: 0, winner: 0, started, finished: started + 1, visits: [] });
  const renamed = headToHead([mk('a', ['me', 'p1'], ['Sam', 'Jo'], 1), mk('b', ['me', 'p1'], ['Sam', 'Joanne'], 5)]);
  assert.equal(renamed.length, 1);
  assert.deepEqual([renamed[0].played, renamed[0].opponent, renamed[0].opponentId], [2, 'Joanne', 'p1']);
  const standins = headToHead([mk('c', ['me', null], ['Sam', 'Opponent'], 1, [false, true]), mk('d', ['me', null], ['Sam', 'Opponent'], 2, [false, true])]);
  assert.equal(standins.length, 0);
  const house = headToHead([mk('e', ['me', 'p2'], ['Sam', 'Dave'], 1)]);
  assert.equal(house.length, 1);
  assert.equal(house[0].key, 'p2');
});

test('GME-01 stats rules: Custom Bullseye X01 is excluded from standard X01 stats while Equal Darts is included', () => {
  const mkX01 = (id, opts, visits) => ({
    id, game: 'x01', name: 'X01', opts: { start: 100, out: 'double', ...opts },
    started: 1000, finished: 2000, me: 0, winner: 0, players: ['Sam', 'Jo'], visits,
  });
  const bull100 = mkX01('b1', { bull: '50_100' }, [[0, 1, 1001, 0, [252]]]);
  assert.equal(x01Stats([bull100]), null);

  // Equal Darts: P0 checks out in 3 darts, P1 steals in 2 darts -> stays one leg, winner is P1
  const eq = mkX01('e1', { equalDarts: true }, [
    [0, 1, 1001, 0, [201, 163, 162]],
    [1, 1, 1002, 0, [203, 202]],
  ]);
  const st = x01Stats([eq]);
  assert.ok(st);
  assert.equal(st.legs.length, 1);
  assert.equal(st.legs[0].winner, 1);
  assert.equal(st.legs[0].won, false);
});

test('ANA-01: fitDispersion gates at 60 darts and computes 2D Gaussian spread, bias and optimalAim', () => {
  const few = fitDispersion([[5, -3], [7, -1]]);
  assert.equal(few.ready, false);
  assert.equal(few.n, 2);
  assert.equal(few.need, ENOUGH.dispersion - 2);

  // 60 tight camera darts centred near target (sigma ~ 6 mm) -> T20 should be optimal
  const tightSamples = Array.from({ length: 60 }, (_, i) => [
    ((i % 5) - 2) * 3,
    ((Math.floor(i / 5) % 5) - 2) * 3,
  ]);
  const tight = fitDispersion(tightSamples);
  assert.equal(tight.ready, true);
  assert.equal(tight.need, 0);
  assert.ok(tight.sigmaX > 3 && tight.sigmaX < 10);
  assert.ok(tight.sigmaY > 3 && tight.sigmaY < 10);
  const tightAim = optimalAim(tight);
  assert.equal(tightAim.best.label, 'T20');
  assert.ok(tightAim.best.ev > 30);

  // Wide thrower (sigma ~ 45 mm): Tibshirani model shifts away from T20 (higher EV than T20)
  const wide = { n: 60, sigmaX: 45, sigmaY: 45, covXY: 0 };
  const wideAim = optimalAim(wide);
  assert.notEqual(wideAim.best.label, 'T20');
  assert.ok(wideAim.best.ev > wideAim.t20Ev);

  // The scores are what throwing at the spot gives (simulated, 400,000 darts each): a treble is only 8 mm deep
  const usual = optimalAim({ n: 60, sigmaX: 17.5, sigmaY: 24.3, covXY: 0 });
  assert.ok(Math.abs(usual.t20Ev - 17.69) < 0.15, `T20 ${usual.t20Ev}`);
  // ...and only the big trebles are ever advised, however wide the darts go
  for (let s = 4; s <= 80; s += 4) for (const k of [.6, 1, 1.6]) {
    const aim = optimalAim({ n: 60, sigmaX: s, sigmaY: s * k, covXY: 0 });
    assert.ok(['T20', 'T19', 'T18'].includes(aim.best.label), `${s} ${k}: ${aim.best.label}`);
  }

  // Time / dart-count range filtering
  const now = 1_800_000_000_000;
  const timed = [
    [1, 1, now - 5 * 86400e3],
    [2, 2, now - 45 * 86400e3],
    [3, 3, now - 120 * 86400e3],
  ];
  assert.equal(filterAimSamples(timed, 'all', now).length, 3);
  assert.equal(filterAimSamples(timed, '30d', now).length, 1);
  assert.equal(filterAimSamples(timed, '90d', now).length, 2);
  assert.equal(filterAimSamples(Array.from({ length: 1200 }, () => [0, 0, now]), '1000', now).length, 1000);

  // Per-target best & worst accuracy (e.g. sharp on T19, wide on T20)
  const targetSamples = [
    ...Array.from({ length: 8 }, () => [3, 4, now, 193]),   // T19: 5 mm avg miss
    ...Array.from({ length: 8 }, () => [20, 15, now, 203]), // T20: 25 mm avg miss
  ];
  const acc = targetAccuracyBreakdown(targetSamples);
  assert.equal(acc.best[0].label, 'T19');
  assert.equal(acc.worst[0].label, 'T20');
});

test('ANA-01: X01 phase split (>170 vs <=170), clock-angle doubles, and intentional vs rescue doubles', () => {
  // Leg 1: 501 -> 321 (180, scoring >170) -> 181 (140, scoring >170) -> 41 (140, scoring >170)
  //        -> 41 left (checkout <=170): S9 leaves 32, misses inside D16 with S16 (leaves 16), hits D8!
  const m = match('ana1', [
    [0, 1, 1001, 0, [T20, T20, T20]],
    [0, 2, 1002, 0, [T20, T20, S20]],
    [0, 3, 1003, 0, [T20, T20, S20]],
    [0, 4, 1004, 0, [91, 161, 82]],
  ]);
  const s = x01Stats([m]);
  const phase = x01PhaseSplit(s);
  assert.equal(phase.scoring.visits, 3);
  assert.equal(phase.checkout.visits, 1);
  assert.ok(phase.scoring.avg > 150);
  assert.equal(phase.checkout.avg, 41);

  const clockB = doubleClockBreakdown(s);
  // D16 (miss) and D8 (hit) are both diagonals
  assert.equal(clockB.diagonal.darts, 2);
  assert.equal(clockB.diagonal.hit, 1);
  assert.equal(clockB.vertical.darts, 0);

  const intent = doubleIntentBreakdown(s);
  // D16 was intentional (0/1); D8 was a missed-inside rescue save (1/1)
  assert.equal(intent.intentional.darts, 1);
  assert.equal(intent.intentional.hit, 0);
  assert.equal(intent.rescue.darts, 1);
  assert.equal(intent.rescue.hit, 1);
});
