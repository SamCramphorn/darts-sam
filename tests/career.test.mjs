// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROS, TIERS, canPromote, careerMatchSummary, careerUndoKeep, dropUnnumberedResets, formatCareerEvent, mergeCareers, moveCareers, newCareer, nextCareerMatch,
  orderOfMerit, recommendedTier, recordCareerResult, seasonComplete, seasonReview, selectCareerPlayer, startNextSeason
} from '../web/career.js';
import { loadLang, setLang, t } from '../web/i18n.js';

await Promise.all(['de', 'it', 'nl', 'ja'].map(loadLang));  // fetched when asked for: here all are used at once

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
  const moved = moveCareers({ '-1': { ...c(-1, 90), id: 'g' } }, [[-1, 7]]);
  assert.deepEqual(moved, { 7: { ...c(7, 0), id: 'g', moved: true } });
  assert.deepEqual(mergeCareers({ careers: moved }, { careers: { 7: c(7, 3) } }).careers, { 7: c(7, 3) });
  assert.deepEqual(mergeCareers({ careers: moved }, {}).careers, { 7: { ...c(7, 0), id: 'g' } });  // (the mark has done its work)
});

// A guest's career, moved to the number their player got, against what the account has there.
test('career: one that has moved to an account gives way to the account\'s own, whenever either was played', () => {
  const played = (career, at) => ({ ...recordCareerResult(career, { won: true, legs: [2, 0], avg: 50, now: at, random: seeded(at) }), saved: at });
  const begun = (pid, seed, id) => { const { id: made, ...rest } = newCareer(pid, { startTier: 0, random: seeded(seed) }); return { ...rest, ...(id && { id }), saved: 1 }; };
  const merged = (mine, theirs, resets) => mergeCareers({ careers: { 7: mine } }, { careers: theirs && { 7: theirs }, careerResets: resets }).careers[7];
  for (const [guests, own] of [['g', 'a'], [null, 'a'], ['g', null], [null, null]]) {  // (up to 2.12 a career had no id)
    const account = played(begun(7, 11, own), 20), guest = moveCareers({ '-1': played(begun(-1, 12, guests), 30) }, [[-1, 7]])[7];
    assert.ok(guest.id && guest.moved && guest.saved === 0);
    const on = { ...played(guest, 90), moved: true };  // played on before it has met the account's (screens/career.js, saveCareer)
    for (const mine of [guest, on]) {
      assert.deepEqual(merged(mine, account), account);
      assert.deepEqual(merged(mine, { ...account, saved: 0 }), { ...account, saved: 0 });  // (itself a guest's once, and not played on since)
      const { moved, ...stays } = mine;
      assert.deepEqual(merged(mine, null), stays);  // none there: it is the account's from here on
      assert.deepEqual(merged(mine, null, { 7: 95 }), { ...stays, saved: 96 });  // one reset there once was another one
    }
    // its own copy, sent and played on since before the answer came: the newest
    const { moved, ...sent } = guest;
    assert.equal(merged(on, sent).history.length, 2);
    assert.equal(merged({ ...sent, moved: true }, { ...played(sent, 90) }).history.length, 2);
  }
});

test('career: one that 2.12 or before moved, with no id and no mark, is still told from the account\'s own', () => {
  const { id, ...bare } = newCareer(7, { startTier: 0, random: seeded(21) });
  const { id: other, ...theirs } = newCareer(7, { startTier: 0, random: seeded(22) });
  const played = (career, at) => ({ ...recordCareerResult(career, { won: true, legs: [2, 0], avg: 50, now: at, random: seeded(at) }), saved: at });
  const merged = (x, y) => mergeCareers({ careers: { 7: x } }, { careers: { 7: y } }).careers[7];
  const mine = { ...bare, saved: 0 }, on = { ...played(mine, 90), moved: true };
  assert.deepEqual(merged(on, played(theirs, 20)), played(theirs, 20));
  assert.equal(merged(on, mine).saved, 90);  // its own older copy
  let season = on;
  while (!seasonComplete(season)) season = played(season, season.saved + 1);
  season = { ...startNextSeason(season, { random: seeded(5) }), saved: 200, moved: true };
  assert.equal(merged(season, { ...played(mine, 90) }).saved, 200);  // (a season on, against other opponents)
  assert.equal(merged(season, mine).saved, 200);
});

test('career: a match won as a guest can still be undone once their career has moved, and never undoes the account\'s own', () => {
  const kept = new Map(), store = { get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d, set: (k, v) => kept.set(k, JSON.stringify(v)) };
  for (const id of ['g', undefined]) {
    const { id: made, ...bare } = newCareer(-1, { startTier: 0, random: seeded(31) });
    const before = { ...bare, ...(id && { id }), saved: 10 };
    const after = { ...recordCareerResult(before, { won: true, legs: [2, 0], avg: 50, now: 20, random: seeded(4) }), saved: 20 };
    const undo = careerUndoKeep(store);
    undo.record('m1', -1, before, after);
    const now = moveCareers({ '-1': after }, [[-1, 7]])[7];
    undo.moved(after, now);
    const back = undo.take('m1', now);
    assert.deepEqual(back, { ...before, id: now.id, playerId: 7, saved: 0 });
    // The account has one of its own there: the guest's is dropped, and what is kept of it is no copy of the account's.
    undo.record('m1', -1, before, after);
    const { id: theirs, ...own } = newCareer(7, { startTier: 0, random: seeded(32) });
    const stays = moveCareers({ '-1': after, 7: { ...own, saved: 0 } }, [[-1, 7]])[7];
    assert.deepEqual(stays, { ...own, saved: 0 });
    undo.moved(after, stays);
    assert.equal(undo.take('m1', stays), null);
  }
});

test('career: season rollover at World Championship (tier 4) keeps tier, trophies, and points', () => {
  const rand = seeded(101);
  let c = newCareer(1, { startTier: 4, random: rand });
  assert.equal(TIERS[4].promotePts, null);
  assert.equal(canPromote(c), false);
  // Win all 3 league fixtures and all 3 cup rounds (QF, SF, Final)
  for (let i = 0; i < 6; i++) {
    c = recordCareerResult(c, { won: true, legs: [3, 1], avg: 98.5, now: 1000 + i, random: rand });
  }
  assert.equal(seasonComplete(c), true);
  assert.equal(canPromote(c), false);
  assert.equal(c.trophies.length, 1);
  const ptsBefore = c.points;

  const s2 = startNextSeason(c, { tierIndex: 99, random: rand });
  assert.equal(s2.season, 2);
  assert.equal(s2.tier, 4);
  assert.equal(s2.unlockedTier, 4);
  assert.equal(s2.points, ptsBefore);
  assert.equal(s2.trophies.length, 1);
  assert.equal(s2.stage, 'league');
  assert.equal(s2.cup, null);
  assert.equal(s2.fixtures.length, TIERS[4].leagueCount);
  assert.ok(s2.fixtures.every(f => !f.played));
});

test('career: cup win promotes below promotePts, points promote after cup exit, and locked tier clamps', () => {
  // 1. Cup win promotes even when league losses leave points below promotePts
  const rand1 = seeded(202);
  let c1 = newCareer(1, { startTier: 1, random: rand1 }); // County Circuit: startPts 30, promotePts 95
  for (let i = 0; i < TIERS[1].leagueCount; i++) {
    c1 = recordCareerResult(c1, { won: false, legs: [0, 3], avg: 42, now: i, random: rand1 });
  }
  // Win QF, SF, Final (30 + 4*3 + 10 + 10 + 10 + 35 = 107? Wait: use Pub League where startPts 0, promotePts 25, or verify before/after)
  // Actually in Pub League: 3 losses = 6 pts; SF win = +6 (12); Final win = +6+20 = 38.
  // In Pro Tour (tier 3): startPts 220, promotePts 380. 4 losses = +24 (244). QF+SF = +48 (292). Final = +104 (396).
  // Even clearer: check that unlockedTier jumps to tier+1 on cup win even if points < promotePts before promotion.
  const lowCup = {
    ...newCareer(1, { startTier: 2, random: rand1 }),
    points: 110, // well below Challenge Tour promotePts (210)
    unlockedTier: 2,
    stage: 'cup',
    cup: {
      name: TIERS[2].cupName, size: 2, rounds: 1, winner: null, finished: false,
      slots: [{ round: 0, a: 'YOU', b: 'p13', winner: null, score: null }],
    },
  };
  const wonLowCup = recordCareerResult(lowCup, { won: true, legs: [5, 2], avg: 68, now: 50, random: rand1 });
  assert.ok(wonLowCup.points < TIERS[2].promotePts); // 110 + 16 + 55 = 181 < 210
  assert.equal(wonLowCup.unlockedTier, 3);
  assert.equal(canPromote(wonLowCup), true);
  const promotedLow = startNextSeason(wonLowCup, { tierIndex: 3, random: rand1 });
  assert.equal(promotedLow.tier, 3);
  assert.equal(promotedLow.points, TIERS[3].startPts); // lifted from 181 to 220

  // 2. Points promotion works even after cup elimination, including legacy career where unlockedTier === tier
  const rand2 = seeded(203);
  let c2 = newCareer(1, { startTier: 0, random: rand2 });
  for (let i = 0; i < 3; i++) c2 = recordCareerResult(c2, { won: true, legs: [2, 0], avg: 50, now: i, random: rand2 });
  // 24 pts; lose in SF (+2 = 26 >= 25)
  c2 = recordCareerResult(c2, { won: false, legs: [1, 2], avg: 48, now: 10, random: rand2 });
  assert.equal(seasonComplete(c2), true);
  assert.notEqual(c2.cup.winner, 'YOU');
  assert.equal(canPromote(c2), true);
  assert.equal(seasonReview(c2).promoteTo, 1);

  // Legacy career with points >= promotePts but unlockedTier still at tier 0
  const legacy = { ...c2, unlockedTier: 0 };
  assert.equal(canPromote(legacy), true);
  const fromLegacy = startNextSeason(legacy, { tierIndex: 1, random: rand2 });
  assert.equal(fromLegacy.tier, 1);
  assert.equal(fromLegacy.unlockedTier, 1);

  // 3. Locked tier index is clamped to unlockedTier
  const clamped = startNextSeason(legacy, { tierIndex: 4, random: rand2 });
  assert.equal(clamped.tier, 1);
});

test('career: losing in the Cup Final awards the AI champion both cupRound and cupWin points', () => {
  const rand = seeded(303);
  let c = newCareer(1, { startTier: 0, random: rand });
  for (let i = 0; i < 3; i++) c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: i, random: rand });
  // Win SF to reach the Final
  c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 52, now: 10, random: rand });
  const fin = nextCareerMatch(c);
  assert.equal(fin.kind, 'cup');
  const oppBefore = c.proPoints[fin.pro.id];
  // Lose the Cup Final
  c = recordCareerResult(c, { won: false, legs: [1, 3], avg: 49, now: 20, random: rand });
  assert.equal(seasonComplete(c), true);
  assert.equal(c.cup.winner, fin.pro.id);
  assert.equal(c.proPoints[fin.pro.id], oppBefore + TIERS[0].pts.cupRound + TIERS[0].pts.cupWin);
});

test('career: careerUndoKeep across reload, clear(), matchId mismatch, and sign-in remap (saved: 0)', () => {
  const kept = new Map();
  const store = { get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d, set: (k, v) => kept.set(k, JSON.stringify(v)) };
  const before = { ...newCareer(1, { startTier: 0, random: seeded(11) }), saved: 100 };
  const after = { ...recordCareerResult(before, { won: true, legs: [2, 0], avg: 50, now: 1, random: seeded(12) }), saved: 200 };

  careerUndoKeep(store).record('m1', 1, before, after);
  // After sign-in remap, moveCareers sets saved: 0 -> Undo must refuse
  assert.equal(careerUndoKeep(store).take('m1', { ...after, saved: 0 }), null);
  // Mismatched matchId -> refuses and keeps snap intact
  assert.equal(careerUndoKeep(store).take('other', after), null);
  assert.ok(careerUndoKeep(store).find('m1'));
  // clear() wipes pending undo (e.g. when starting next match)
  careerUndoKeep(store).clear();
  assert.equal(careerUndoKeep(store).find('m1'), null);
  assert.equal(careerUndoKeep(store).take('m1', after), null);
});

test('career: careerResets boundary equality, max-timestamp merge, and dropUnnumberedResets', () => {
  const c = (pid, saved) => ({ playerId: pid, saved });
  // Exact equality (saved === resetAt) drops the career; strictly newer survives
  assert.deepEqual(mergeCareers({ careers: { 1: c(1, 200) } }, { careerResets: { 1: 200 } }).careers, {});
  assert.deepEqual(mergeCareers({ careers: { 1: c(1, 201) } }, { careerResets: { 1: 200 } }).careers, { 1: c(1, 201) });
  // Max timestamp kept when both devices hold resets
  assert.deepEqual(
    mergeCareers({ careerResets: { 1: 150, 2: 300 } }, { careerResets: { 1: 250, 2: 100 } }).careerResets,
    { 1: 250, 2: 300 },
  );
  // dropUnnumberedResets removes remapped negative guest IDs without touching numbered account resets
  const resets = { '-1': 500, '-2': 600, 1: 100, 2: 200 };
  const cleaned = dropUnnumberedResets(resets, [[-1, 1], [-3, 3]]);
  assert.deepEqual(cleaned, { '-2': 600, 1: 100, 2: 200 });
  // Returns original object reference when nothing changes
  assert.equal(dropUnnumberedResets(cleaned, [[-1, 1], [1, 9]]), cleaned);
  assert.equal(dropUnnumberedResets(undefined, [[-1, 1]]), undefined);
});

test('career: history caps at 50 entries while cumulative stats remain exact', () => {
  const rand = seeded(505);
  let c = newCareer(1, { startTier: 0, random: rand });
  let played = 0, won = 0, lost = 0;
  for (let i = 0; i < 60; i++) {
    if (seasonComplete(c)) c = startNextSeason(c, { tierIndex: c.tier, random: rand });
    const win = i % 3 !== 0;
    c = recordCareerResult(c, { won: win, legs: win ? [2, 0] : [0, 2], avg: 45, now: 1000 + i, random: rand });
    played++;
    if (win) won++; else lost++;
  }
  assert.equal(c.history.length, 50);
  assert.equal(c.stats.played, played);
  assert.equal(c.stats.won, won);
  assert.equal(c.stats.lost, lost);
});

test('career: match history formats structured eventMeta live across en/de/ja and falls back for legacy entries', () => {
  const rand = seeded(77);
  let c = newCareer(1, { startTier: 0, random: rand });
  try {
    // Record league and cup matches while in English
    setLang('en');
    for (let i = 0; i < 3; i++) c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 50, now: 100 + i, random: rand });
    c = recordCareerResult(c, { won: true, legs: [2, 0], avg: 52, now: 200, random: rand }); // Semi-final
    c = recordCareerResult(c, { won: true, legs: [3, 1], avg: 56, now: 300, random: rand }); // Final

    const finalEntry = c.history[0];
    const semiEntry = c.history[1];
    const leagueEntry = c.history[4]; // match 1 of 3

    assert.deepEqual(leagueEntry.eventMeta, { kind: 'league', tier: 0, matchNo: 1, of: 3 });
    assert.deepEqual(semiEntry.eventMeta, { kind: 'cup', tier: 0, cupRound: 0, rounds: 2 });
    assert.deepEqual(finalEntry.eventMeta, { kind: 'cup', tier: 0, cupRound: 1, rounds: 2 });

    assert.equal(formatCareerEvent(leagueEntry), 'Pub League · match 1 of 3');
    assert.equal(formatCareerEvent(semiEntry), 'Pub League Cup · Semi-final');
    assert.equal(formatCareerEvent(finalEntry), 'Pub League Cup · Final');

    setLang('de');
    assert.equal(formatCareerEvent(leagueEntry), t('{tier} · match {a} of {b}', { tier: t('Pub League'), a: 1, b: 3 }));
    assert.ok(formatCareerEvent(leagueEntry).includes(t('Pub League')) && !formatCareerEvent(leagueEntry).includes('Pub League'));
    assert.equal(formatCareerEvent(semiEntry), `${t('Pub League Cup')} · ${t('Semi-final')}`);
    assert.equal(formatCareerEvent(finalEntry), `${t('Pub League Cup')} · ${t('Final')}`);

    setLang('ja');
    assert.equal(formatCareerEvent(leagueEntry), t('{tier} · match {a} of {b}', { tier: t('Pub League'), a: 1, b: 3 }));
    assert.ok(formatCareerEvent(leagueEntry).includes(t('Pub League')) && !formatCareerEvent(leagueEntry).includes('Pub League'));
    assert.equal(formatCareerEvent(semiEntry), `${t('Pub League Cup')} · ${t('Semi-final')}`);
    assert.equal(formatCareerEvent(finalEntry), `${t('Pub League Cup')} · ${t('Final')}`);

    // Legacy saved history entry without eventMeta falls back to translating h.event
    assert.equal(formatCareerEvent({ event: 'Pub League Cup' }), t('Pub League Cup'));
    assert.equal(formatCareerEvent({ event: 'Custom Legacy Event' }), 'Custom Legacy Event');
  } finally {
    setLang('en');
  }
});

test('career: setup auto-selects the recommended tier if it is known as it opens, and on player switch, while respecting manual pick', () => {
  const view = { player: null, pickTier: 0, pickTierManual: false };

  // Open player 1 before avg loads
  selectCareerPlayer(view, 1, null);
  assert.equal(view.player, 1);
  assert.equal(view.pickTier, 0);
  assert.equal(view.pickTierManual, false);

  // Opened again once player 1's X01 avg is known (70 -> Challenge Tour tier 2)
  selectCareerPlayer(view, 1, 70);
  assert.equal(view.pickTier, 2);

  // User manually picks tier 0 -> re-opening same player keeps manual pick
  view.pickTier = 0;
  view.pickTierManual = true;
  selectCareerPlayer(view, 1, 70);
  assert.equal(view.pickTier, 0);
  assert.equal(view.pickTierManual, true);

  // Switching to player 2 clears manual override
  selectCareerPlayer(view, 2, null);
  assert.equal(view.player, 2);
  assert.equal(view.pickTierManual, false);
  assert.equal(view.pickTier, 0);

  // Switching back to player 1 with cached avg immediately selects player 1's recommended tier
  selectCareerPlayer(view, 1, 70);
  assert.equal(view.player, 1);
  assert.equal(view.pickTierManual, false);
  assert.equal(view.pickTier, 2);
});
