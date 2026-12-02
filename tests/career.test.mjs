// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROS, TIERS, canPromote, careerMatchSummary, careerUndoKeep, mergeCareers, moveCareers, newCareer, nextCareerMatch,
  orderOfMerit, recommendedTier, recordCareerResult, seasonComplete, seasonReview, startNextSeason
} from '../web/career.js';

const seeded = (seed = 1) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

test('career: recommendedTier maps X01 average to the right starting tier', () => {
  assert.equal(recommendedTier(0), 0);
  assert.equal(recommendedTier(28), 0);
  assert.equal(recommendedTier(50), 1);
  assert.equal(recommendedTier(70), 2);
  assert.equal(recommendedTier(90), 3);
  assert.equal(recommendedTier(105), 4);
});

test('career: league fixtures lead into a knockout cup, trophy, and tier promotion', () => {
  const rand = seeded(42);
  let c = newCareer(1, { startTier: 0, random: rand });
  assert.equal(c.tier, 0);
  assert.equal(c.stage, 'league');
  assert.equal(c.fixtures.length, TIERS[0].leagueCount);
  assert.equal(PROS.length, 30);

  // Win all 3 Pub League fixtures
  for (let i = 0; i < 3; i++) {
    const up = nextCareerMatch(c);
    assert.equal(up.kind, 'league');
    c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 52.4, now: 1000 + i, random: rand });
  }
  assert.equal(c.stage, 'cup');
  assert.ok(c.cup);
  assert.equal(c.cup.size, 4);

  // Win Semi-final and Final of Pub League Cup
  const sf = nextCareerMatch(c);
  assert.equal(sf.kind, 'cup');
  c = recordCareerResult(c, { won: true, legs: [2, 1], avg: 55.0, now: 2000, random: rand });
  const fin = nextCareerMatch(c);
  assert.equal(fin.kind, 'cup');
  assert.equal(fin.opts.legs, TIERS[0].finalOpts.legs);
  c = recordCareerResult(c, { won: true, legs: [3, 1], avg: 61.2, now: 3000, random: rand });

  assert.equal(seasonComplete(c), true);
  assert.equal(canPromote(c), true);
  assert.equal(c.unlockedTier, 1);
  assert.equal(c.trophies.length, 1);
  assert.equal(c.trophies[0].name, 'Pub League Cup');
  assert.equal(c.stats.won, 5);
  assert.equal(c.stats.bestAvg, 61.2);

  // Promote to Season 2 in County Circuit
  const s2 = startNextSeason(c, { tierIndex: 1, random: rand });
  assert.equal(s2.season, 2);
  assert.equal(s2.tier, 1);
  assert.equal(s2.stage, 'league');
  assert.equal(s2.cup, null);
  assert.equal(s2.trophies.length, 1);
});

test('career: losing in the cup simulates the rest of the bracket and completes the season', () => {
  const rand = seeded(99);
  let c = newCareer(1, { startTier: 0, random: rand });
  for (let i = 0; i < 3; i++) c = recordCareerResult(c, { won: false, legs: [0, 2], avg: 30, now: i, random: rand });
  assert.equal(c.stage, 'cup');
  c = recordCareerResult(c, { won: false, legs: [0, 2], avg: 28, now: 10, random: rand });
  assert.equal(seasonComplete(c), true);
  assert.ok(c.cup.winner && c.cup.winner !== 'YOU');
  assert.equal(c.trophies.length, 0);
});

test('career: careerMatchSummary reports points, promotion, cup win and season end of one match', () => {
  const rand = seeded(42);
  let c = newCareer(1, { startTier: 0, random: rand });
  let prev = c;
  c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: 1, random: rand });
  let sum = careerMatchSummary(prev, c);
  assert.deepEqual(sum, { ptsEarned: TIERS[0].pts.leagueWin, points: c.points, promotedTo: null, cupWon: false, seasonOver: false });
  assert.equal(sum.ptsEarned, c.history[0].ptsEarned);
  for (let i = 0; i < 2; i++) c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: 2 + i, random: rand });
  prev = c;
  c = recordCareerResult(c, { won: true, legs: [2, 1], avg: 50, now: 10, random: rand });  // semi-final: 24 + 6 >= 25
  sum = careerMatchSummary(prev, c);
  assert.equal(sum.promotedTo, 1);
  assert.equal(sum.cupWon, false);
  assert.equal(sum.seasonOver, false);
  assert.equal(sum.ptsEarned, c.history[0].ptsEarned);
  prev = c;
  c = recordCareerResult(c, { won: true, legs: [3, 1], avg: 50, now: 11, random: rand });  // final
  sum = careerMatchSummary(prev, c);
  assert.equal(sum.promotedTo, null);
  assert.equal(sum.cupWon, true);
  assert.equal(sum.seasonOver, true);
  assert.equal(sum.ptsEarned, TIERS[0].pts.cupRound + TIERS[0].pts.cupWin);
  assert.equal(sum.points, c.points);
});

test('career: seasonReview tells a won season and a lost one apart', () => {
  let rand = seeded(42);
  let c = newCareer(1, { startTier: 0, random: rand });
  for (let i = 0; i < 2; i++) c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: i, random: rand });
  c = recordCareerResult(c, { won: false, legs: [1, 2], avg: 50, now: 3, random: rand });
  for (let i = 0; i < 2; i++) c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: 10 + i, random: rand });
  assert.deepEqual(seasonReview(c), {
    won: 2, lost: 1, cupWon: true, outRound: null, outTo: null, cupWinner: 'YOU', promoteTo: 1, nextSeason: 2,
  });

  rand = seeded(99);
  c = newCareer(1, { startTier: 0, random: rand });
  for (let i = 0; i < 3; i++) c = recordCareerResult(c, { won: false, legs: [0, 2], avg: 30, now: i, random: rand });
  const semi = nextCareerMatch(c);
  c = recordCareerResult(c, { won: false, legs: [0, 2], avg: 28, now: 10, random: rand });
  const r = seasonReview(c);
  assert.equal(r.won, 0);
  assert.equal(r.lost, 3);
  assert.equal(r.cupWon, false);
  assert.equal(r.outRound, 'Semi-final');
  assert.equal(r.outTo, semi.pro.id);
  assert.equal(r.cupWinner, c.cup.winner);
  assert.notEqual(r.cupWinner, 'YOU');
  assert.equal(r.promoteTo, null);
  assert.equal(r.nextSeason, 2);
});

test('career: orderOfMerit ranks all 30 pros plus the player by points', () => {
  const c = newCareer(1, { startTier: 2, random: seeded(7) });
  const table = orderOfMerit(c, 'Sam', '🏴󠁧󠁢󠁥󠁮󠁧󠁿');
  assert.equal(table.length, 31);
  assert.equal(table[0].rank, 1);
  assert.equal(table.at(-1).rank, 31);
  const me = table.find(r => r.isYou);
  assert.ok(me);
  assert.equal(me.name, 'Sam');
  assert.equal(me.points, TIERS[2].startPts);
  for (let i = 1; i < table.length; i++) assert.ok(table[i - 1].points >= table[i].points);
});

test('career: promotion lifts points to the new tier start; staying or a high total keeps them', () => {
  const base = { ...newCareer(1, { startTier: 0, random: seeded(3) }), stage: 'cup', cup: { finished: true } };
  // Promoted early by a cup win with fewer points than County's start: lifted to 30.
  const low = startNextSeason({ ...base, points: 20, unlockedTier: 1 }, { tierIndex: 1, random: seeded(4) });
  assert.equal(low.tier, 1);
  assert.equal(low.points, TIERS[1].startPts);
  // Promoted with more than the start: kept.
  const high = startNextSeason({ ...base, points: 41, unlockedTier: 1 }, { tierIndex: 1, random: seeded(4) });
  assert.equal(high.points, 41);
  // Another season in the same tier: points as they were.
  const stay = startNextSeason({ ...base, points: 20, unlockedTier: 1 }, { tierIndex: 0, random: seeded(4) });
  assert.equal(stay.tier, 0);
  assert.equal(stay.points, 20);
});

// Every pro the player could meet in a season: the league fixtures and every cup entrant.
const seasonPros = c => [...c.fixtures.map(f => f.proId), ...c.cup.slots.filter(s => s.round === 0).flatMap(s => [s.a, s.b]).filter(id => id !== 'YOU')];

test('career: never the same pro twice in a season, at every tier, opponents near the tier', () => {
  for (const tier of TIERS) {
    for (let seed = 1; seed <= 200; seed++) {
      const rand = seeded(seed);
      let c = newCareer(1, { startTier: tier.index, random: rand });
      for (let season = 0; season < 2; season++) {
        while (c.stage === 'league') c = recordCareerResult(c, { won: rand() < 0.5, legs: [1, 0], avg: 40, random: rand });
        const met = seasonPros(c);
        assert.equal(met.length, tier.leagueCount + tier.cupSize - 1);
        assert.equal(new Set(met).size, met.length, `${tier.id} seed ${seed}: ${met}`);
        for (const id of met) {
          const lvl = PROS.find(p => p.id === id).level;
          assert.ok(lvl >= tier.levels[0] - 1 && lvl <= tier.levels[1] + 1, `${tier.id}: ${id} level ${lvl}`);
        }
        c = startNextSeason(c, { tierIndex: tier.index, random: rand });
      }
    }
  }
});

test('career: a record saved mid-league before this rule still plays into a cup with no repeats', () => {
  // The shape saved by earlier versions: County, three of four fixtures played, no cup yet.
  const old = JSON.parse(JSON.stringify({
    playerId: 1, season: 3, tier: 1, unlockedTier: 1, points: 61,
    proPoints: Object.fromEntries(PROS.map(p => [p.id, p.basePts])), trophies: [], history: [],
    stage: 'league',
    fixtures: ['p07', 'p09', 'p11', 'p14'].map((proId, i) => ({ id: `f${i + 1}`, proId, played: i < 3, won: i < 3 ? true : null, score: i < 3 ? [3, 1] : null, avg: i < 3 ? 45 : null })),
    cup: null, stats: { played: 3, won: 3, lost: 0, bestAvg: 45, cupsWon: 0 },
  }));
  assert.equal(nextCareerMatch(old).pro.id, 'p14');
  const c = recordCareerResult(old, { won: true, legs: [3, 2], avg: 48, random: seeded(5) });
  assert.equal(c.stage, 'cup');
  assert.equal(c.points, 61 + TIERS[1].pts.leagueWin);
  const met = seasonPros(c);
  assert.equal(new Set(met).size, 11);
  assert.ok(nextCareerMatch(c).kind === 'cup');
});

test('career: the undo of a recorded match survives a reload, and only while the career has not moved on', () => {
  const kept = new Map();
  const store = { get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d, set: (k, v) => kept.set(k, JSON.stringify(v)) };
  const before = { ...newCareer(1, { startTier: 0, random: seeded(3) }), saved: 100 };
  const after = { ...recordCareerResult(before, { won: true, legs: [2, 0], avg: 50, now: 1, random: seeded(4) }), saved: 200 };
  careerUndoKeep(store).record('m1', 1, before, after);
  const reloaded = careerUndoKeep(store);  // a fresh page over the same saved data
  assert.equal(reloaded.find('m2'), null);
  assert.equal(reloaded.take('m1', { ...after, saved: 300 }), null);  // played on since (here or on another device)
  assert.deepEqual(reloaded.take('m1', after), before);
  assert.equal(careerUndoKeep(store).take('m1', after), null);  // once taken it is gone
});

test('career: two copies of the careers meet: newest wins, a tie keeps mine, a reset stays, unnumbered ignored', () => {
  const c = (pid, saved) => ({ playerId: pid, saved });
  const m = mergeCareers(
    { careers: { 1: c(1, 50), 2: c(2, 10), 3: c(3, 7), 4: c(4, 5) }, careerResets: {} },
    { careers: { 1: c(1, 40), 2: c(2, 20), 3: { ...c(3, 7), theirs: true }, 5: c(5, 30), '-1': c(-1, 99) },
      careerResets: { 4: 6, '-2': 1 } });
  assert.deepEqual(m.careers, { 1: c(1, 50), 2: c(2, 20), 3: c(3, 7), 5: c(5, 30) });
  assert.deepEqual(m.careerResets, { 4: 6 });
  // a career started after the reset is kept; one of mine waiting for a number is mine to keep
  assert.deepEqual(mergeCareers({ careers: { 4: c(4, 8), '-1': c(-1, 1) } }, { careerResets: { 4: 6 } }).careers,
    { 4: c(4, 8), '-1': c(-1, 1) });
  // a career moved to the account's number counts as saved never: the account's own wins
  const moved = moveCareers({ '-1': c(-1, 90) }, [[-1, 7]]);
  assert.deepEqual(moved, { 7: c(7, 0) });
  assert.deepEqual(mergeCareers({ careers: moved }, { careers: { 7: c(7, 3) } }).careers, { 7: c(7, 3) });
  assert.deepEqual(mergeCareers({ careers: moved }, {}).careers, { 7: c(7, 0) });
});
