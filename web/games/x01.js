// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { SEGMENTS, value, label } from '../board.js';
import { throwAt } from '../bot.js';
import { tvCameraFor, tvCameraForTarget, unblockedTarget } from '../tv-camera.js';
import { t as tr, tp } from '../i18n.js';

// Every dart worth throwing, best setup darts first.
const SETUP = [];
for (let n = 20; n >= 1; n--) SETUP.push({ seg: n, mult: 3 });
SETUP.push({ seg: 25, mult: 2 });
for (let n = 20; n >= 1; n--) SETUP.push({ seg: n, mult: 1 });
SETUP.push({ seg: 25, mult: 1 });
for (let n = 20; n >= 1; n--) SETUP.push({ seg: n, mult: 2 });
// Finishing doubles, the ones players like to leave first.
const DOUBLES = [20, 16, 18, 12, 8, 10, 14, 6, 4, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1]
  .map(seg => ({ seg, mult: 2 })).concat({ seg: 25, mult: 2 });
// Master out: any double, treble, or bullseye.
const MASTERS = [...DOUBLES, ...Array.from({ length: 20 }, (_, i) => ({ seg: 20 - i, mult: 3 }))];

// The standard double-out chart: the route most published charts agree on for
// each score, with three darts in hand. Sources: dartbase.com out charts, the
// Berman "How the Pros Do It" table, Darts501 and William Hill charts.
// T = treble, D = double, 25 = outer bull, Bull = bullseye.
const THREE = chart(`
170:T20 T20 Bull;167:T20 T19 Bull;164:T20 T18 Bull;161:T20 T17 Bull;160:T20 T20 D20;158:T20 T20 D19;157:T20
T19 D20;156:T20 T20 D18;155:T20 T19 D19;154:T20 T18 D20;153:T20 T19 D18;152:T20 T20 D16;151:T20 T17
D20;150:T20 T18 D18;149:T20 T19 D16;148:T20 T20 D14;147:T20 T17 D18;146:T20 T18 D16;145:T20 T15 D20;144:T20
T20 D12;143:T20 T17 D16;142:T20 T14 D20;141:T20 T19 D12;140:T20 T20 D10;139:T19 T14 D20;138:T20 T18
D12;137:T20 T19 D10;136:T20 T20 D8;135:T20 T17 D12;134:T20 T14 D16;133:T20 T19 D8;132:T20 T16 D12;131:T20
T13 D16;130:T20 T20 D5;129:T19 T16 D12;128:T18 T14 D16;127:T20 T17 D8;126:T19 T19 D6;125:25 T20 D20;124:T20
T14 D11;123:T19 T16 D9;122:T18 T18 D7;121:T20 T11 D14;120:T20 20 D20;119:T19 T12 D13;118:T20 18 D20;117:T20
17 D20;116:T20 16 D20;115:T19 18 D20;114:T20 14 D20;113:T19 16 D20;112:T20 12 D20;111:T19 14 D20;110:T20 18
D16;109:T19 20 D16;108:T20 16 D16;107:T20 15 D16;106:T20 14 D16;105:T20 13 D16;104:T18 18 D16;103:T20 11
D16;102:T20 10 D16;101:T20 9 D16;100:T20 D20;99:T19 10 D16;98:T20 D19;97:T19 D20;96:T20 D18;95:T19
D19;94:T18 D20;93:T19 D18;92:T20 D16;91:T17 D20;90:T20 D15;89:T19 D16;88:T20 D14;87:T17 D18;86:T18
D16;85:T15 D20;84:T20 D12;83:T17 D16;82:Bull D16;81:T19 D12;80:T20 D10;79:T19 D11;78:T18 D12;77:T19
D10;76:T20 D8;75:T17 D12;74:T14 D16;73:T19 D8;72:T16 D12;71:T13 D16;70:T10 D20;69:T19 D6;68:T20 D4;67:T17
D8;66:T10 D18;65:25 D20;64:T16 D8;63:T13 D12;62:T10 D16;61:T15 D8;60:20 D20;59:19 D20;58:18 D20;57:17
D20;56:16 D20;55:15 D20;54:14 D20;53:13 D20;52:12 D20;51:11 D20;50:10 D20;49:9 D20;48:16 D16;47:7 D20;46:6
D20;45:13 D16;44:12 D16;43:3 D20;42:10 D16;41:9 D16;40:D20;39:7 D16;38:D19;37:5 D16;36:D18;35:3
D16;34:D17;33:1 D16;32:D16;31:15 D8;30:D15;29:13 D8;28:D14;27:11 D8;26:D13;25:9 D8;24:D12;23:7
D8;22:D11;21:5 D8;20:D10;19:3 D8;18:D9;17:1 D8;16:D8;15:7 D4;14:D7;13:5 D4;12:D6;11:3 D4;10:D5;9:1
D4;8:D4;7:3 D2;6:D3;5:1 D2;4:D2;3:1 D1;2:D1`);
// With only two darts in hand the best route sometimes changes (for example
// 101 becomes T17 Bull, and 61-70 go for the treble whose single leaves Bull).
// Only the scores that differ from the chart above are listed.
const TWO = chart(`
110:T20 Bull;107:T19 Bull;104:T18 Bull;101:T17 Bull;90:T18 D18;82:T14 D20;70:T20 D5;68:T18 D7;66:T16
D9;65:T15 D10;64:T14 D11;62:T12 D13;61:T11 D14`);

function chart(text) {
  const routes = {};
  for (const entry of text.split(';')) {
    const [score, route] = entry.split(':');
    routes[+score] = route.trim().split(/\s+/).map(t =>
      t === 'Bull' ? { seg: 25, mult: 2 }
        : t[0] === 'T' ? { seg: +t.slice(1), mult: 3 }
        : t[0] === 'D' ? { seg: +t.slice(1), mult: 2 }
        : { seg: +t, mult: 1 });
  }
  return routes;
}

export function x01Value(d, bullRule = 'standard') {
  if (d.seg === 25) {
    if (bullRule === '50_100') return d.mult === 2 ? 100 : d.mult === 1 ? 50 : 0;
    if (bullRule === '75') return d.mult === 2 ? 75 : d.mult === 1 ? 25 : 0;
  }
  return value(d);
}

function maxCheckout(outMode = 'double', bullRule = 'standard') {
  if (bullRule === '50_100') return 300;
  if (bullRule === '75') return 225;
  if (bullRule === 'bullout') return 170;
  return outMode === 'double' ? 170 : 180;
}

export const BOGEYS = new Set([169, 168, 166, 165, 163, 162, 159]);
const DOUBLE_RANK = { 16: 22, 20: 21, 18: 19, 12: 18, 10: 17, 8: 17, 14: 15, 6: 14, 4: 13, 2: 11, 25: 10 };

function halvingChain(seg) {
  const out = new Set();
  let cur = seg;
  while (cur && cur !== 25 && cur % 2 === 0) {
    cur /= 2;
    out.add(cur);
  }
  return out;
}

function ringDistance(ring, a, b) {
  if (a === b) return 0;
  if (a === 25 || b === 25) return 4;
  const ia = ring.indexOf(a), ib = ring.indexOf(b);
  if (ia < 0 || ib < 0) return 5;
  const diff = Math.abs(ia - ib);
  return Math.min(diff, ring.length - diff);
}

function handSideBonus(seg, hand, ring) {
  if (!hand || seg === 25) return 0;
  const idx = ring.indexOf(seg);
  if (idx < 0) return 0;
  // Indices 1..9 are right side of the board; 11..19 are left side.
  if (hand === 'left') return idx >= 11 ? 3 : 0;
  return idx >= 1 && idx <= 9 ? 1 : 0;
}

// The route to show for `score` with `darts` left in this visit, or null if
// it can't be finished. `outMode` is 'double' (or true), 'master', or 'straight' (or false).
// `bullRule` is 'standard', '50_100', '75', or 'bullout'.
// `prefs` is optional { favDouble?: number, hand?: 'right'|'left', ring?: number[] }.
export function checkout(score, darts, outMode = 'double', bullRule = 'standard', prefs = null) {
  const mode = outMode === true ? 'double' : outMode === false ? 'straight' : outMode;
  const hasCustomPrefs = !!(prefs?.ring || prefs?.favDouble || prefs?.hand === 'left');
  if (bullRule === 'standard' && mode === 'double') {
    const curated = darts >= 3 ? THREE[score]
      : darts === 2 ? (TWO[score] ?? (THREE[score]?.length <= 2 ? THREE[score] : null))
      : score === 50 ? [{ seg: 25, mult: 2 }]
      : score <= 40 && score % 2 === 0 ? [{ seg: score / 2, mult: 2 }] : null;
    if (!hasCustomPrefs) return curated ?? search(score, darts, mode, bullRule, prefs);
    // Keep the curated PDC route when it already finishes on the player's favourite double.
    if (!prefs.ring && prefs.favDouble && curated?.length && curated.at(-1).seg === prefs.favDouble) return curated;
  }
  return search(score, darts, mode, bullRule, prefs);
}

// Whether a dart `d` thrown with `left` remaining (k = 0, 1, 2 in the visit)
// counts as a dart at a double to win (double out): returns {aim, hit} or null.
// On 2 to 40 and even, the dart is at that double. On 50 it is only counted as
// a dart at the bull if it landed there or was the last of the visit: with
// darts in hand most players set up a double instead.
export function doubleAttempt(left, d, k) {
  const aim = left === 50 ? (d.seg === 25 || k === 2 ? 25 : 0) : left >= 2 && left <= 40 && left % 2 === 0 ? left / 2 : 0;
  return aim ? { aim, hit: d.mult === 2 && value(d) === left } : null;
}

// Dynamic checkout solver: finds the shortest finish and ranks candidates by
// favourite double, halving chain, single-dart setup simplicity, handedness, and board travel.
function search(score, darts, mode, bullRule = 'standard', prefs = null) {
  const val = d => x01Value(d, bullRule);
  const ring = prefs?.ring ?? SEGMENTS;
  const fav = prefs?.favDouble ?? null;
  const chain = fav ? halvingChain(fav) : null;
  const hand = prefs?.hand ?? 'right';
  const lasts = bullRule === 'bullout' ? [{ seg: 25, mult: 2 }] : mode === 'double' ? DOUBLES : mode === 'master' ? MASTERS : SETUP;

  const scoreRoute = route => {
    const last = route.at(-1);
    let pts = (DOUBLE_RANK[last.seg] ?? 4) + handSideBonus(last.seg, hand, ring);
    if (fav && last.mult === 2) {
      if (last.seg === fav) pts += 120;
      else if (chain.has(last.seg)) pts += 45;
    }
    for (let i = 0; i < route.length - 1; i++) {
      const d = route[i];
      // Singles are far safer setup darts than trebles or doubles.
      pts += d.mult === 1 ? 14 : d.mult === 3 ? 5 : 2;
      if (d.seg !== 25) pts += d.seg * 0.08;
      pts -= ringDistance(ring, d.seg, route[i + 1].seg) * 0.4;
    }
    return pts;
  };

  // Pre-index setup darts by value for O(1) 3-dart lookup (best setup dart per value).
  const byVal = new Map();
  for (const d of SETUP) {
    const v = val(d);
    const prev = byVal.get(v);
    if (!prev || (d.mult === 1 && prev.mult !== 1)) byVal.set(v, d);
  }

  for (let n = 1; n <= darts; n++) {
    let best = null, bestPts = -Infinity;
    for (const last of lasts) {
      const rest = score - val(last);
      if (rest < 0) continue;
      if (n === 1) {
        if (rest === 0) {
          const pts = scoreRoute([last]);
          if (pts > bestPts) { best = [last]; bestPts = pts; }
        }
        continue;
      }
      if (n === 2) {
        for (const a of SETUP) {
          if (rest - val(a) !== 0) continue;
          const cand = [a, last], pts = scoreRoute(cand);
          if (pts > bestPts) { best = cand; bestPts = pts; }
        }
        continue;
      }
      for (const a of SETUP) {
        const r2 = rest - val(a);
        if (r2 <= 0) continue;
        const b = byVal.get(r2);
        if (!b) continue;
        const cand = [a, b, last], pts = scoreRoute(cand);
        if (pts > bestPts) { best = cand; bestPts = pts; }
      }
    }
    if (best) return best;
  }
  return null;
}

// Setup-phase bogey avoidance (171–350): alerts when the default T20 line risks leaving
// a bogey number (169, 168, 166, 165, 163, 162, 159) and suggests a clean switch bed.
export function bogeyAdvice(score, dartsLeft, outMode = 'double', bullRule = 'standard', prefs = null) {
  if (outMode !== 'double' || bullRule !== 'standard' || prefs?.ring) return null;
  if (score < 171 || score > 350 || dartsLeft < 1 || dartsLeft > 3) return null;
  let avoids = null;
  if (dartsLeft === 1) {
    if (BOGEYS.has(score - 60)) avoids = score - 60;
    else if (BOGEYS.has(score - 20)) avoids = score - 20;
  } else if (dartsLeft === 2 && BOGEYS.has(score - 120)) {
    avoids = score - 120;
  } else if (dartsLeft === 3 && BOGEYS.has(score - 180)) {
    avoids = score - 180;
  }
  if (avoids == null) return null;

  // Prefer the highest-scoring switch treble (19 down to 14) whose treble & single both dodge bogeys.
  for (const seg of [19, 18, 17, 16, 15, 14]) {
    const tRem = score - seg * 3, sRem = score - seg;
    if (dartsLeft === 1) {
      if (!BOGEYS.has(tRem) && !BOGEYS.has(sRem)) {
        return { target: { seg, mult: 3 }, avoids, leaves: tRem };
      }
    } else {
      const remAfter = tRem - (dartsLeft - 1) * 60;
      if (!BOGEYS.has(remAfter) && !BOGEYS.has(tRem)) {
        return { target: { seg, mult: 3 }, avoids, leaves: tRem };
      }
    }
  }
  return null;
}

// Miss-safe / border-aiming tip: for 2-dart finishes (21–60), finds an adjacent wire
// pair (a/b) on the board where hitting either single leaves a clean 1-dart double.
export function safeTip(score, dartsLeft, outMode = 'double', bullRule = 'standard', prefs = null) {
  if (outMode !== 'double' || bullRule !== 'standard' || dartsLeft < 2 || score < 21 || score > 60) return null;
  const ring = prefs?.ring ?? SEGMENTS;
  const fav = prefs?.favDouble ?? null;
  const isDbl = rem => rem === 50 || (rem >= 2 && rem <= 40 && rem % 2 === 0);
  const dblScore = rem => {
    const seg = rem === 50 ? 25 : rem / 2;
    return (DOUBLE_RANK[seg] ?? 4) + (fav && seg === fav ? 40 : 0);
  };
  let best = null, bestPts = -Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const leaveA = score - a, leaveB = score - b;
    if (!isDbl(leaveA) || !isDbl(leaveB)) continue;
    const pts = dblScore(leaveA) + dblScore(leaveB);
    if (pts > bestPts) {
      bestPts = pts;
      // Order higher-scoring double leave first so the tip reads naturally (e.g. 16/8 on 48).
      best = dblScore(leaveA) >= dblScore(leaveB)
        ? { a, b, leaveA, leaveB }
        : { a: b, b: a, leaveA: leaveB, leaveB: leaveA };
    }
  }
  return best;
}

// Matches saved before there were legs and sets have neither option: one leg.
const legsTo = s => s.opts.legs ?? 1, setsTo = s => s.opts.sets ?? 1;
const sum = list => list.reduce((t, n) => t + n, 0);

// Player p has just finished a leg. That may win a set, and the match. If the
// match goes on, everyone starts again and the engine is told who throws first.
// cap: true when the leg ended because the maxDarts per-leg limit was reached.
function wonLeg(s, p, cap = false) {
  s.equalizer = null;
  s.legs[p]++;
  const set = s.legs[p] >= legsTo(s);
  if (set) s.sets[p]++;
  if (set && s.sets[p] >= setsTo(s)) { s.winner = p; if (cap) s.capWin = true; return; }
  if (set) s.legs.fill(0);
  s.score.fill(s.opts.start);
  s.opened.fill(s.opts.in !== 'double');
  s.legThrown.fill(0);
  // The throw passes round with each leg, and with each set: the player who
  // threw first in one set throws second in the next, however many legs it took.
  const starter = (sum(s.sets) + sum(s.legs)) % s.players.length;
  s.legStarter = starter;
  s.newLeg = { starter, set, winner: p, ...(cap ? { cap: true } : {}) };
}

// Handle a checkout under Equal Darts: trailing players in the current round get one final
// visit to steal the leg in strictly fewer total darts.
function finishCheckout(s, p) {
  if (!s.opts.equalDarts || s.players.length < 2) { wonLeg(s, p); return; }
  if (!s.equalizer) {
    const n = s.players.length;
    const order = Array.from({ length: n }, (_, i) => (s.legStarter + i) % n);
    const pending = order.slice(order.indexOf(p) + 1);
    if (!pending.length) { wonLeg(s, p); return; }
    s.equalizer = { leader: p, darts: s.legThrown[p], pending };
    s.visitComplete = true;
    return;
  }
  if (s.legThrown[p] < s.equalizer.darts) {
    s.equalizer.leader = p;
    s.equalizer.darts = s.legThrown[p];
  }
  s.equalizer.pending = s.equalizer.pending.filter(x => x !== p);
  if (!s.equalizer.pending.length) {
    const win = s.equalizer.leader;
    s.equalizer = null;
    wonLeg(s, win);
  } else {
    s.visitComplete = true;
  }
}

// Resolve Equal Darts when a trailing player finishes their equalizing visit without checking out.
function finishEqualizerTurn(s, p) {
  if (!s.equalizer) return false;
  s.equalizer.pending = s.equalizer.pending.filter(x => x !== p);
  if (!s.equalizer.pending.length) {
    const win = s.equalizer.leader;
    s.equalizer = null;
    wonLeg(s, win);
    return true;
  }
  return false;
}

// If a per-leg dart cap is set and everyone has thrown that many darts in this
// leg without checking out, the player with the lowest score left wins the leg.
function checkCap(s) {
  const cap = s.opts.maxDarts || 0;
  if (!cap || s.winner != null || s.newLeg) return;
  if (s.legThrown.every(n => n >= cap)) {
    const best = Math.min(...s.score);
    wonLeg(s, s.score.indexOf(best), true);
  }
}

export default {
  id: 'x01',
  kind: 'match',
  name: 'X01',
  blurb: 'Race from 501 (or 301 / 701) down to exactly zero. One leg, or first to a number of legs and sets.',
  options: [
    { key: 'start', label: 'Start', choices: [[301, '301'], [501, '501'], [701, '701']], default: 501, brief: v => `${v}`,
      help: v => tr('Everyone starts on {n} and brings it down to exactly zero. The last dart has to be a double or the bull.', { n: v }) },
    // First to this many legs wins the set; first to this many sets wins the match.
    { key: 'legs', label: 'Legs to win', min: 1, max: 99, default: 1, brief: v => tp(v, '{n} leg', '{n} legs'),
      help: (v, o) => {
        const legsWord = v === 1 ? tr('a leg') : tr('{n} legs', { n: v });
        const prize = tr(o?.sets > 1 ? 'set' : 'match');
        return tr('The first to win {legs} wins the {prize}.', { legs: legsWord, prize })
          + (v > 1 ? ' ' + tr('Throwing first takes turns from one leg to the next.') : '');
      } },
    { key: 'sets', label: 'Sets to win', min: 1, max: 99, default: 1, brief: v => v > 1 ? tp(v, '{n} set', '{n} sets') : '',
      help: (v, o) => v > 1
        ? tr('The first to win {n} sets wins the match. A set goes to the first to win {legs}.', { n: v, legs: o?.legs > 1 ? tr('{n} legs', { n: o.legs }) : tr('a leg') })
        : tr('No sets: the match is decided on legs alone.') },
    { key: 'in', label: 'In', choices: [['straight', 'Straight'], ['double', 'Double']], default: 'straight',
      brief: v => v === 'double' ? tr('double in') : '',
      help: v => v === 'double' ? tr('You must hit a double (or bullseye) before your score starts counting down.')
        : tr('Any dart starts your score counting down.') },
    { key: 'out', label: 'Out', choices: [['double', 'Double'], ['master', 'Master'], ['straight', 'Straight']], default: 'double',
      brief: v => v === 'double' ? '' : tr('{mode} out', { mode: tr(v) }),
      help: v => v === 'master' ? tr('Finish on any double, treble, or bullseye.')
        : v === 'straight' ? tr('Finish on any bed that brings your score to exactly zero.')
        : tr('The last dart must be a double or the bullseye.') },
    { key: 'maxDarts', label: 'Max darts per leg', min: 0, max: 300, step: 5, zero: 'Unlimited', default: 0,
      brief: v => v ? tr('max {n} darts', { n: v }) : '',
      help: v => v ? tr('Each player gets up to {n} darts per leg. If nobody checks out in time, the lowest score left wins the leg.', { n: v })
        : tr('No dart limit: legs play until someone checks out on zero.') },
    { key: 'equalDarts', label: 'Equal darts', choices: [[false, 'Off'], [true, 'On']], default: false,
      brief: v => v ? tr('Equal darts') : '',
      help: v => v
        ? tr('When the first thrower checks out, trailing players get one final visit to steal the leg in fewer total darts.')
        : tr('Standard rules: the first player to reach zero wins the leg immediately.') },
    { key: 'bull', label: 'Bullseye',
      choices: [['standard', '25 / 50'], ['50_100', '50 / 100'], ['75', '25 / 75'], ['bullout', 'Bull out']], default: 'standard',
      brief: v => v === '50_100' ? tr('50/100 Bull') : v === '75' ? tr('75 Bull') : v === 'bullout' ? tr('Bull out') : '',
      help: v => v === '50_100' ? tr('Outer bull scores 50 and inner bull scores 100. Excluded from standard X01 career stats.')
        : v === '75' ? tr('Outer bull scores 25 and inner bull scores 75. Excluded from standard X01 career stats.')
        : v === 'bullout' ? tr('You must finish every leg on the inner bullseye (50). Excluded from standard X01 career stats.')
        : tr('Standard bullseye scoring: 25 for outer bull, 50 for bullseye.') },
    { key: 'alternate', label: 'Alternate X01 & Cricket', choices: [[false, 'Off'], [true, 'On']], default: false,
      brief: v => v ? tr('Alternate X01 & Cricket') : '',
      help: v => v
        ? tr('Play again switches to Cricket with the same players, then back to X01 after that.')
        : tr('Play again starts another game of X01.') },
  ],

  init(n, opts) {
    return {
      score: Array(n).fill(opts.start),
      opened: Array(n).fill(opts.in !== 'double'),
      turnStartScore: opts.start,
      points: Array(n).fill(0),  // for averages, over the whole match
      thrown: Array(n).fill(0),
      legThrown: Array(n).fill(0),
      legs: Array(n).fill(0),    // legs won in the set being played
      sets: Array(n).fill(0),    // sets won
      legStarter: 0,
      equalizer: null,
      bustReason: null,
    };
  },

  turnStart(s) { s.turnStartScore = s.score[s.current]; },

  dart(s, d) {
    const p = s.current, outMode = s.opts.out ?? 'double', bullRule = s.opts.bull ?? 'standard';
    s.bustReason = null;
    s.thrown[p]++;
    s.legThrown[p]++;
    if (!s.opened[p]) {
      if (d.mult !== 2) {
        if (s.turn.length >= 3 && finishEqualizerTurn(s, p)) return;
        checkCap(s);
        return;
      }
      s.opened[p] = true;
    }
    const pts = x01Value(d, bullRule);
    const left = s.score[p] - pts;
    const badLeave = bullRule === 'bullout' ? (left > 0 && left < 50) : (outMode !== 'straight' && left === 1);
    const badOut = left === 0 && (bullRule === 'bullout' ? !(d.seg === 25 && d.mult === 2) : ((outMode === 'double' && d.mult !== 2) || (outMode === 'master' && d.mult < 2)));
    if (left < 0 || badLeave || badOut) {
      s.points[p] -= s.turnStartScore - s.score[p];
      const rem = 3 - s.turn.length;  // a bust uses up the whole visit
      s.thrown[p] += rem;
      s.legThrown[p] += rem;
      s.score[p] = s.turnStartScore;
      s.note = 'BUST';
      s.bustReason = (bullRule !== 'bullout' && outMode !== 'straight' && left === 1) ? 'one'
        : badOut ? 'out'
        : badLeave ? 'bull'
        : 'over';
      s.turnOver = true;
      if (!finishEqualizerTurn(s, p)) checkCap(s);
      return;
    }
    s.score[p] = left;
    s.points[p] += pts;
    if (left === 0) finishCheckout(s, p);
    else if (s.turn.length >= 3 && finishEqualizerTurn(s, p)) return;
    else checkCap(s);
  },

  canBust(s) {
    const bullRule = s.opts.bull ?? 'standard';
    const maxDart = bullRule === '50_100' ? 100 : bullRule === '75' ? 75 : 60;
    return s.score[s.current] <= (3 - s.turn.length) * maxDart;
  },

  bust(s) {
    const p = s.current;
    s.bustReason = 'manual';
    s.points[p] -= s.turnStartScore - s.score[p];
    const rem = 3 - s.turn.length;  // a bust uses up the whole visit
    s.thrown[p] += rem;
    s.legThrown[p] += rem;
    s.score[p] = s.turnStartScore;
    s.note = 'BUST';
    s.turnOver = true;
    if (!finishEqualizerTurn(s, p)) checkCap(s);
  },

  // A whole visit typed in as one number.
  visit(s, total, n) {
    const p = s.current, outMode = s.opts.out ?? 'double', bullRule = s.opts.bull ?? 'standard';
    s.bustReason = null;
    if (!s.opened[p] && total > 0) s.opened[p] = true;
    const left = s.score[p] - total;
    const badLeave = bullRule === 'bullout' ? (left > 0 && left < 50) : (outMode !== 'straight' && left === 1);
    if (left < 0 || badLeave) {
      s.thrown[p] += 3;
      s.legThrown[p] += 3;
      s.note = 'BUST';
      s.bustReason = (bullRule !== 'bullout' && outMode !== 'straight' && left === 1) ? 'one'
        : badLeave ? 'bull' : 'over';
      if (!finishEqualizerTurn(s, p)) checkCap(s);
      return;
    }
    s.score[p] = left;
    s.points[p] += total;
    s.thrown[p] += n;
    s.legThrown[p] += n;
    if (left === 0) finishCheckout(s, p);
    else if (!finishEqualizerTurn(s, p)) checkCap(s);
  },

  // If `total` would finish the leg: how many darts that could have taken.
  visitDarts(s, total) {
    const n = s.score[s.current];
    if (total !== n) return null;
    return [1, 2, 3].filter(d => checkout(n, d, s.opts.out ?? 'double', s.opts.bull ?? 'standard'));
  },

  summary(s, i, { tally: counted = true } = {}) {  // tally: false where the legs and sets are shown beside it
    const avg = s.thrown[i] ? (s.points[i] / s.thrown[i] * 3).toFixed(1) : '–';
    // A bust counts as a full visit of three darts, the same as in the average.
    const n = s.thrown[i], cap = s.opts.maxDarts || 0;
    const tally = !counted ? '' : [setsTo(s) > 1 ? tr('sets {n}', { n: s.sets[i] }) : '', legsTo(s) > 1 || setsTo(s) > 1 ? tr('legs {n}', { n: s.legs[i] }) : '']
      .filter(Boolean).map(x => x + ' · ').join('');
    const dartsText = cap ? tr('{used}/{cap} darts', { used: s.legThrown[i], cap }) : tp(n, '{n} dart', '{n} darts');
    return { big: s.score[i], small: `${tally}${dartsText} · ${tr('avg {avg}', { avg })}` };
  },

  // The TV scoreboard (one line per player along the bottom, as on a broadcast):
  // its heading, and player i's figures for the match so far. A visit counts
  // once, as in the stats: 100 to 139 is a 100+, 140 to 179 a 140+. Busts score
  // nothing, and the visit being thrown isn't counted until it is over.
  tvTitle(s) {
    const solo = s.players.length === 1, of = n => solo ? tr('First to {n}', { n }) : tr('Best of {n}', { n: 2 * n - 1 });
    const length = setsTo(s) > 1 ? tr('{title} sets', { title: of(setsTo(s)) }) : legsTo(s) > 1 ? of(legsTo(s)) : tr('One leg');
    return `${s.opts.start} · ${length}`;
  },
  tv(s, i) {
    const done = s.winner != null ? s.throws : s.throws.slice(0, s.throws.length - s.turn.length);
    const visits = new Map();
    for (const t of done) {
      if (t.player === i && !t.bust) visits.set(t.round, (visits.get(t.round) ?? 0) + value(t));
    }
    const count = (min, max) => [...visits.values()].filter(v => v >= min && v <= max).length;
    return {
      score: s.score[i], legs: s.legs[i], sets: setsTo(s) > 1 ? s.sets[i] : null,
      t100: count(100, 139), t140: count(140, 179), t180: count(180, 180),
      average: s.thrown[i] ? (s.points[i] / s.thrown[i] * 3).toFixed(1) : '–',
    };
  },

  // What the current player has left, once they are on a possible finish
  // (170 or below). The app calls this out; null means say nothing.
  left(s) {
    const n = s.score[s.current];
    return n <= 170 ? n : null;
  },

  // The dart a computer player throws now (see bot.js). It follows the checkout
  // chart: on a finish it throws the route's first dart, with too few darts in
  // hand it sets up as the three-dart route would, and otherwise it scores on
  // treble 20. Once it is finishing it throws with the skill's `finish` spread:
  // a dart that would win the leg, and a single that leaves the double for the
  // dart after it. Anything else is thrown with its `spread`: scoring, and a
  // treble or the bull on the way to a finish.
  bot(s, skill, random) {
    if (!s.opened[s.current]) return throwAt({ seg: 20, mult: 2 }, skill.finish, random);
    const n = s.score[s.current], outMode = s.opts.out ?? 'double', bullRule = s.opts.bull ?? 'standard';
    const max = maxCheckout(outMode, bullRule);
    const route = n > max ? null : checkout(n, 3 - s.turn.length, outMode, bullRule) ?? checkout(n, 3, outMode, bullRule);
    const aim = route?.[0] ?? (bullRule === '50_100' || bullRule === '75' ? { seg: 25, mult: 2 } : { seg: 20, mult: 3 });
    const finishing = route?.length === 1 || (route?.length === 2 && aim.mult === 1 && aim.seg !== 25);
    return throwAt(aim, finishing ? skill.finish : skill.spread, random);
  },

  checkoutRoute(s, { checkouts = true, prefs = null } = {}) {
    if (s.turnOver || !checkouts || s.winner != null || !s.opened[s.current]) return null;
    const route = checkout(s.score[s.current], 3 - s.turn.length, s.opts.out ?? 'double', s.opts.bull ?? 'standard', prefs);
    return route ? route.map(label) : null;
  },

  // When you can't check out with the darts left in hand, either bogey-avoidance setup
  // (171–350) or the bed from the 3-dart chart that sets up the next visit.
  setupTarget(s, { checkouts = true, prefs = null } = {}) {
    if (s.turnOver || !checkouts || s.winner != null || !s.opened[s.current]) return null;
    const p = s.current, n = s.score[p], outMode = s.opts.out ?? 'double', bullRule = s.opts.bull ?? 'standard';
    const dartsLeft = 3 - s.turn.length;
    if (dartsLeft <= 0) return null;
    const bogey = bogeyAdvice(n, dartsLeft, outMode, bullRule, prefs);
    if (bogey) return unblockedTarget(bogey.target, s.turn);
    const max = maxCheckout(outMode, bullRule);
    if (n > max || dartsLeft >= 3) return null;
    if (s.opts.maxDarts && s.opts.maxDarts - s.legThrown[p] <= dartsLeft) return null;
    if (checkout(n, dartsLeft, outMode, bullRule, prefs)) return null;
    const bed = checkout(n, 3, outMode, bullRule, prefs)?.[0] ?? null;
    return bed ? unblockedTarget(bed, s.turn) : null;
  },

  hint(s, { checkouts = true, prefs = null } = {}) {
    if (s.turnOver) return '';
    const eqPrefix = s.equalizer ? tr('Equal darts: finish in under {n} darts to steal', { n: s.equalizer.darts }) : '';
    if (!checkouts) return eqPrefix;
    if (!s.opened[s.current]) return tr('Double in: hit any double to start');
    const route = this.checkoutRoute(s, { checkouts, prefs });
    if (route) return eqPrefix ? `${eqPrefix} · ${route.join('  ')}` : tr('Checkout: {route}', { route: route.join('  ') });
    const bogey = bogeyAdvice(s.score[s.current], 3 - s.turn.length, s.opts.out ?? 'double', s.opts.bull ?? 'standard', prefs);
    if (bogey) {
      const msg = tr('Avoid {bogey}: aim {target}', { bogey: bogey.avoids, target: label(bogey.target) });
      return eqPrefix ? `${eqPrefix} · ${msg}` : msg;
    }
    const setup = this.setupTarget(s, { checkouts, prefs });
    if (setup) return eqPrefix ? `${eqPrefix} · ${label(setup)}` : tr('Setup: {target}', { target: label(setup) });
    return eqPrefix;
  },

  // Optional miss-safe border-aiming tip for Detailed mode (e.g. 16/8 wire on 48).
  safeHint(s, { checkouts = true, prefs = null } = {}) {
    if (s.turnOver || !checkouts || s.winner != null || !s.opened[s.current]) return '';
    const tip = safeTip(s.score[s.current], 3 - s.turn.length, s.opts.out ?? 'double', s.opts.bull ?? 'standard', prefs);
    if (!tip) return '';
    const dbl = rem => rem === 50 ? tr('Bull') : `D${rem / 2}`;
    return tr('Aim {a}/{b} wire ({a} → {da}, {b} → {db})', { a: tip.a, b: tip.b, da: dbl(tip.leaveA), db: dbl(tip.leaveB) });
  },

  // Guided beginner hints for "Learn 501" mode (toggleable in Settings > In game).
  learnHint(s) {
    if (s.winner != null) return '';
    const p = s.current;
    const score = s.score[p];
    const outMode = s.opts.out ?? 'double';
    const bullRule = s.opts.bull ?? 'standard';
    if (s.bust != null && s.bustReason === 'one') {
      return tr('You left 1 — in Double Out you must finish on a double, so 1 is impossible and your score resets.');
    }
    if (s.note === 'BUST' || s.bust != null) {
      return tr('Bust! Going below 0 or not finishing on a double resets your score to the start of the visit.');
    }
    if (!s.opened[p]) {
      return tr('Double in: hit any outer narrow ring (a double) before your score starts counting down.');
    }
    if (s.legThrown[p] === 0 && s.turn.length === 0) {
      return tr('Welcome to {start}! Count down to 0 and finish on a double. Aim at 20 (or Treble 20 for 60) to build your score.', { start: s.opts.start ?? 501 });
    }
    if (bullRule === 'bullout') {
      return score <= 50
        ? tr('Bull out: hit the inner bullseye (50) to win the leg.')
        : tr('Score down to 50, then finish on the inner bullseye.');
    }
    if (outMode === 'straight') {
      return score <= 60
        ? tr('Straight out: hit {n} on any bed to win the leg.', { n: score })
        : tr('Scoring phase: aim for high numbers (20, 19 or 18) to bring your score down to 0.');
    }
    if (score === 50) {
      return tr('Double out! Hit the inner bullseye (50) to win the leg, or hit 18 to leave D16.');
    }
    if (score <= 40 && score % 2 === 0) {
      return tr('Double out! Hit the outer narrow ring (D{n}) to win the leg.', { n: score / 2 });
    }
    if (score < 40 && score % 2 === 1) {
      return tr('Odd number left ({n}) — hit Single 1 (or any odd single) first to leave an even double.', { n: score });
    }
    if (score <= 170) {
      return tr('Checkout range! Follow the route above to set up a double on the outer narrow ring.');
    }
    if (score <= 200) {
      return tr('Approaching a finish — avoid leaving a bogey number (169, 168, 166, 165, 163, 162, 159) that cannot be finished in 3 darts.');
    }
    return tr('Scoring phase: aim for high numbers (20, 19 or 18) to bring your score under 170.');
  },

  // The first recommended bed of the current checkout route (or setup shot), to highlight subtly on the board.
  checkoutTarget(s, { checkouts = true, prefs = null } = {}) {
    if (s.turnOver || !checkouts || s.winner != null) return null;
    if (!s.opened[s.current]) return { seg: 20, mult: 2 };
    return checkout(s.score[s.current], 3 - s.turn.length, s.opts.out ?? 'double', s.opts.bull ?? 'standard', prefs)?.[0]
      ?? this.setupTarget(s, { checkouts, prefs });
  },

  // Dynamic TV broadcast camera framing for TV view (top 20s scoring, switch beds, double & bull zooms).
  tvCamera(s, { prefs = null } = {}) {
    if (s.winner != null) return tvCameraFor(0);
    const p = s.current, n = s.score[p], outMode = s.opts.out ?? 'double', bullRule = s.opts.bull ?? 'standard';
    const dartsLeft = Math.max(1, 3 - s.turn.length);
    if (s.opened[p]) {
      const bogey = bogeyAdvice(n, dartsLeft, outMode, bullRule, prefs);
      if (bogey) return tvCameraForTarget(unblockedTarget(bogey.target, s.turn));
    }
    const max = maxCheckout(outMode, bullRule);
    const liveRoute = n <= max ? checkout(n, dartsLeft, outMode, bullRule, prefs) : null;
    const route = liveRoute ?? (n <= max && dartsLeft < 3 ? checkout(n, 3, outMode, bullRule, prefs) : null);
    return tvCameraFor(n, route, { opened: s.opened[p], turn: s.turn, canFinish: !!liveRoute });
  },
};
