#!/usr/bin/env node
// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Reproducible Monte Carlo balance harness for Zombie Siege (provisional v1).
// Uses web/board.js rings and web/bot.js spreads across solo, 2P, and 4P co-op.
// Turn-based only, endless, one visit counted as 30 seconds. The target is a median of 8 to 12
// minutes on matched difficulty (MATCHED below); a matched cell outside it is marked "!".
//
// Usage:
//   node sim/zombies-sim.mjs                (100 runs/cell — quick check)
//   node sim/zombies-sim.mjs --runs 250     (250 runs/cell — full sweep)
import { rng } from '../web/board.js';
import { botLevel, throwAt } from '../web/bot.js';
import { compute, newMatch } from '../web/engine.js';

const args = process.argv.slice(2);
const runsIdx = args.indexOf('--runs');
const MATCHED = { casual: [2], normal: [4, 6], hardcore: [10] };  // bot levels
const RUNS = runsIdx >= 0 ? Math.max(10, parseInt(args[runsIdx + 1], 10) || 100) : 100;

// Simple tactical aiming heuristic for simulated human throwers:
// 1. If HP <= 2 and a Medkit is available, aim for Medkit (single/treble by skill).
// 2. If 3+ zombies are active and skill >= 6, aim for Bull (Grenade) occasionally.
// 3. Otherwise target the most urgent zombie (fewest turns to breach, breaking ties by Boss/Tank).
//    Stronger players aim Treble for high-HP zombies, Singles for 1-HP or Boss steps.
function pickAim(s, level) {
  const wantMedkit = s.hp <= 2 ? s.items.find(it => it.type === 'medkit') : null;
  if (wantMedkit) return { seg: wantMedkit.seg, mult: level >= 6 ? 3 : 1 };

  const wantFreeze = s.zombies.some(z => z.y + z.speed >= 100) && s.freeze === 0
    ? s.items.find(it => it.type === 'freeze') : null;
  if (wantFreeze && s.zombies.length >= 3) return { seg: wantFreeze.seg, mult: 1 };

  if (s.zombies.length >= 4 && level >= 6) return { seg: 25, mult: 2 };

  if (!s.zombies.length) {
    const useful = s.items.find(it =>
      (it.type === 'barricade' && s.barricade < 9)
      || (it.type === 'ap' && s.ap < 6)
      || (it.type === 'medkit' && s.hp < s.maxHp));
    if (useful) return { seg: useful.seg, mult: 1 };
    return { seg: 20, mult: 1 };
  }

  const ranked = s.zombies.slice().sort((a, b) => {
    const tA = (100 - a.y) / Math.max(1, a.speed);
    const tB = (100 - b.y) / Math.max(1, b.speed);
    if (Math.abs(tA - tB) > 0.4) return tA - tB;
    return b.breachDmg - a.breachDmg;
  });
  const target = ranked[0];
  if (target.type === 'boss') {
    return { seg: target.seq[target.prog], mult: 1 };
  }
  const oneHitMult = s.ap > 0 ? 3 : 1;
  const freezeMult = s.freeze > 0 ? 2 : 1;
  const singleDmg = oneHitMult * freezeMult;
  const wantTreble = target.hp > singleDmg && level >= 5;
  return { seg: target.seg, mult: wantTreble ? 3 : 1 };
}

function simulateRun(diff, level, playerCount, seed) {
  const players = Array.from({ length: playerCount }, (_, i) => `P${i + 1}`);
  const match = newMatch('zombies', players, { diff, pace: 'turn', mode: 'coop', seed });
  const spread = botLevel(level).spread;
  const rand = rng((seed ^ 0x9e3779b9) >>> 0);

  let s = compute(match);
  while (s.winner == null && s.wave < 120) {
    const bed = pickAim(s, level);
    const dart = throwAt(bed, spread, rand);
    match.log.push({ t: 'dart', seg: dart.seg, mult: dart.mult });
    s = compute(match);
  }
  return { wave: s.wave, day: s.day, score: s.score, darts: s.throws.length };
}

function quantile(sorted, q) {
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * q));
  return sorted[idx];
}

function runGrid(playerCount) {
  const levels = [2, 4, 6, 10];
  const diffs = ['casual', 'normal', 'hardcore'];
  console.log(`\n=== Zombie Siege Sim (${playerCount === 1 ? 'solo' : `${playerCount}P co-op`}, ${RUNS} runs/cell) ===`);
  console.log('Level'.padEnd(10) + diffs.map(d => d.toUpperCase().padEnd(30)).join(''));
  for (const lvl of levels) {
    const cells = diffs.map((diff, di) => {
      const res = [];
      for (let r = 0; r < RUNS; r++) {
        res.push(simulateRun(diff, lvl, playerCount, 10000 + playerCount * 1000 + lvl * 100 + di * 37 + r));
      }
      const waves = res.map(x => x.wave).sort((a, b) => a - b);
      const scores = res.map(x => x.score).sort((a, b) => a - b);
      const medW = quantile(waves, 0.5);
      const p90W = quantile(waves, 0.9);
      const medS = quantile(scores, 0.5);
      const mins = ((medW * 30) / 60).toFixed(1);
      const miss = MATCHED[diff].includes(lvl) && (medW < 16 || medW > 24) ? '!' : '';  // 16-24 waves = 8-12 min
      return `${medW}w (~${mins}m)${miss} p90:${p90W}w sc:${medS}`.padEnd(30);
    });
    console.log(`Lvl ${lvl}`.padEnd(10) + cells.join(''));
  }
}

for (const n of [1, 2, 4]) runGrid(n);
