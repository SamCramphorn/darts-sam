// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Deep stats, worked out on this device from the visit-by-visit history the server
// sends with a player's stats ("matches", see _history() in server/db.py).
//
// The X01 figures follow the ones the PDC publishes for its matches: three-dart
// and first-nine averages, checkout rate (checkouts per dart thrown at a
// double), highest and 100+ checkouts, 180s / 140+ / 100+, and legs won with
// and against the throw.
//
// Every figure is counted from a list of visits or legs, and that same list is
// what the stats screen shows when the figure is tapped, so the two can never
// disagree. Plain data in, plain data out: nothing here touches the page.
import { won } from './teams.js';
import { value, label, scoreAt, SEGMENTS } from './board.js';
import { compute, gameById } from './engine.js';
import { doubleAttempt } from './games/x01.js';
import { localeFor, t, tp } from './i18n.js';

const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
const most = (list, f) => list.reduce((m, x) => Math.max(m, f(x)), -Infinity);
const avg3 = (points, darts) => darts ? points / darts * 3 : null;
const one = n => n == null ? null : n.toFixed(1);

// A match's visits as objects, in the order thrown. The server sends each one as
// [player, round, ts, bust, darts] with a dart as seg * 10 + mult, or, for a
// visit typed in as one number, [player, round, ts, bust, null, total, darts used].
//   i      where the visit comes in the match (what a scoresheet highlights)
//   darts  [{seg, mult}], or null for a typed visit
//   n      darts thrown;  total: what they add up to (a bust still adds up)
export function visitsOf(m) {
  return m.visits.map(([p, round, ts, bust, darts, total, n], i) => {
    const thrown = darts?.map(c => ({ seg: Math.floor(c / 10), mult: c % 10 })) ?? null;
    return {
      m, i, p, round, ts: ts ?? m.started, bust: !!bust, darts: thrown,
      n: thrown ? thrown.length : n, total: thrown ? sum(thrown, value) : total,
    };
  });
}

// One X01 match played back and split into its legs (a match is one leg, or
// the first to a number of legs and sets). Each visit gains:
//   no        the player's 1st, 2nd, ... visit of the leg
//   before, score, after   what was left, what counted (0 for a bust), what remained
//   thrown    darts it counts as in the average: a bust uses up all three
//   atDouble  one {aim, hit} per dart thrown at a double to win (double out,
//             and only when the single darts are known). aim is the double's
//             number, 25 for the bull.
//   checkout  it won the leg
// A leg has n (1st, 2nd, ... of the match's `of` legs), when it began, who
// started it and who won it, everyone's visits, and one summary per player in
// sides. Its own mine (visits), darts, avg and so on are those of the player
// the history belongs to (m.me): first says they had the throw, won that they
// took the leg.
export function x01Legs(m) {
  const start = m.opts.start ?? 501, dbl = m.opts.out !== 'straight', equalDarts = !!m.opts.equalDarts && m.players.length > 1;
  const legs = [];
  let leg = null, left, no, thrown, eq;
  for (const v of visitsOf(m)) {
    if (!leg) {
      leg = { m, n: legs.length + 1, start, dbl, when: v.ts, starter: v.p, winner: null, visits: [] };
      legs.push(leg);
      left = m.players.map(() => start);
      no = m.players.map(() => 0);
      thrown = m.players.map(() => 0);
      eq = null;
    }
    const before = left[v.p], atDouble = [];
    if (dbl && v.darts) {
      let r = before;
      v.darts.forEach((d, k) => {
        const att = doubleAttempt(r, d, k);
        if (att) atDouble.push(att);
        r -= value(d);
      });
    }
    const score = v.bust ? 0 : v.total;
    const darts = v.bust ? 3 : v.n;
    thrown[v.p] += darts;
    left[v.p] = before - score;
    const checkout = !v.bust && left[v.p] === 0;
    leg.visits.push({
      ...v, leg: leg.n, no: ++no[v.p], before, score, after: left[v.p], thrown: darts, atDouble, checkout,
    });
    if (equalDarts) {
      if (eq) {
        if (checkout && thrown[v.p] < eq.darts) { eq.leader = v.p; eq.darts = thrown[v.p]; }
        eq.pending = eq.pending.filter(x => x !== v.p);
        if (!eq.pending.length) { leg.winner = eq.leader; leg = null; }
      } else if (checkout) {
        const n = m.players.length;
        const order = Array.from({ length: n }, (_, i) => (leg.starter + i) % n);
        const pending = order.slice(order.indexOf(v.p) + 1);
        if (!pending.length) { leg.winner = v.p; leg = null; }
        else eq = { leader: v.p, darts: thrown[v.p], pending };
      }
    } else if (checkout) { leg.winner = v.p; leg = null; }  // the next visit begins a new leg
  }
  return legs.map(l => {
    const sides = m.players.map((_, p) => {
      const own = l.visits.filter(v => v.p === p), nine = own.slice(0, 3);
      const darts = sum(own, v => v.thrown), points = sum(own, v => v.score);
      const ninePoints = sum(nine, v => v.score), nineDarts = sum(nine, v => v.thrown);
      return {
        mine: own, darts, points, avg: avg3(points, darts), ninePoints, nineDarts, first9: avg3(ninePoints, nineDarts),
        checkout: l.winner === p ? own.at(-1).score : null,
      };
    });
    return {
      ...l, of: legs.length, sides, ...sides[m.me],
      finished: l.winner != null, won: l.winner === m.me, first: l.starter === m.me, solo: m.players.length === 1,
    };
  });
}

// A player's X01 figures from their history, or null if they have thrown no X01.
//   legs     every leg they threw in (finished or not), oldest first
//   visits   every visit of theirs
//   doubles  [{aim, hit, darts}] per double thrown at, most thrown at first
// A start score keeps averages comparable instead of mixing games such as 301 and 501.
export function x01Stats(matches, start = null) {
  const legs = matches.filter(m => m.game === 'x01'
    && (m.opts?.bull ?? 'standard') === 'standard'
    && (start == null || (m.opts?.start ?? 501) === start))
    .flatMap(x01Legs).filter(l => l.mine.length);
  if (!legs.length) return null;
  const visits = legs.flatMap(l => l.mine);
  const doubles = new Map();
  for (const v of visits) for (const a of v.atDouble) {
    const d = doubles.get(a.aim) ?? { aim: a.aim, hit: 0, darts: 0 };
    d.darts++;
    d.hit += a.hit;
    doubles.set(a.aim, d);
  }
  const list = [...doubles.values()].sort((a, b) => b.darts - a.darts);
  return {
    legs, visits, doubles: list,
    average: avg3(sum(legs, l => l.points), sum(legs, l => l.darts)),
    first9: avg3(sum(legs, l => l.ninePoints), sum(legs, l => l.nineDarts)),
    coHit: sum(list, d => d.hit), coDarts: sum(list, d => d.darts),
  };
}

// ---------- sets of darts side by side ----------
// A figure for one set is only shown once there are enough darts behind it: with
// fewer, a set can look better or worse than another by luck alone.
//   average   X01 darts (about 100 visits)
//   checkout  darts thrown at a double to win
//   trebles   single darts (typed visits have none), in any game
export const ENOUGH = { average: 300, checkout: 50, trebles: 300, dispersion: 60 };

// Each set's figures from a player's history (every match says the set they
// threw: m.darts, null if not said), as a Map from set id (or null) to:
//   x01Darts, average     X01 darts and the 3-dart average from them
//   coDarts, coHit        darts at a double to win, and those that won
//   singles, trebleHits   darts known one by one, and the trebles among them
//   need                  for each of average, checkout and trebles: how many more
//                         darts until it can be shown (0: it can)
// The average, checkout rate (%) and trebles (%) are null until there are ENOUGH.
// boardsSideBySide is the same, by the board each game was played on (m.board).
export const setsSideBySide = matches => sideBySide(matches, m => m.darts);
export const boardsSideBySide = matches => sideBySide(matches, m => m.board);
function sideBySide(matches, keyOf) {
  const groups = new Map();
  for (const m of matches) {
    const key = keyOf(m) ?? null;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }
  const out = new Map();
  for (const [key, list] of groups) {
    const x = x01Stats(list);
    const x01Darts = x ? sum(x.legs, l => l.darts) : 0, coDarts = x?.coDarts ?? 0, coHit = x?.coHit ?? 0;
    let singles = 0, trebleHits = 0;
    for (const m of list) for (const v of visitsOf(m)) if (v.p === m.me && v.darts) {
      singles += v.darts.length;
      trebleHits += v.darts.filter(d => d.mult === 3).length;
    }
    const need = {
      average: Math.max(0, ENOUGH.average - x01Darts),
      checkout: Math.max(0, ENOUGH.checkout - coDarts),
      trebles: Math.max(0, ENOUGH.trebles - singles),
    };
    out.set(key, {
      x01Darts, coDarts, coHit, singles, trebleHits, need,
      average: need.average ? null : x.average,
      checkout: need.checkout ? null : coHit / coDarts * 100,
      trebles: need.trebles ? null : trebleHits / singles * 100,
    });
  }
  return out;
}

const scored = (lo, hi) => s => s.visits.filter(v => v.score >= lo && v.score <= hi);
const wonLegs = s => s.legs.filter(l => l.won);
const versus = first => s => s.legs.filter(l => l.finished && !l.solo && l.first === first);
const wonOf = (s, rows) => rows.length ? `${rows.filter(l => l.won).length}/${rows.length}` : null;
const quick = darts => s => wonLegs(s).filter(l => l.start === 501 && l.darts <= darts);

// Scoring visits: more than 100 left, so the darts were (most likely) thrown
// at the 20 to score rather than to set up a finish. Only those with their
// single darts known, as a typed total says nothing about where they landed.
const scoring = s => s.visits.filter(v => v.before > 100 && v.darts);
const scoringDarts = rows => rows.flatMap(v => v.darts);
const share = (darts, f) => darts.length ? (darts.filter(f).length / darts.length * 100).toFixed(1) + '%' : null;
// Full scoring visits that did not go bust, for the points of their 1st, 2nd and 3rd dart.
const full = s => scoring(s).filter(v => !v.bust && v.darts.length === 3);
const nthAvg = k => (s, rows) => rows.length ? one(sum(rows, v => value(v.darts[k])) / rows.length) : null;
// 20, 5, 1, all singles, in any order: the classic "bed and breakfast".
const is26 = v => v.darts?.length === 3 && v.darts.every(d => d.mult === 1)
  && v.darts.map(d => d.seg).sort((a, b) => a - b).join() === '1,5,20';
// A visit where the leg could have been won: what was left can be checked out
// in three darts (2 to 170 with a double to finish, 1 to 180 straight out).
const NO_FINISH = new Set([159, 162, 163, 165, 166, 168, 169]);
const canFinish = v => v.before >= 2 && v.before <= 170 && !NO_FINISH.has(v.before);
const chances = (lo, hi) => s => s.visits.filter(v => canFinish(v) && v.before >= lo && v.before <= hi);
const madeOf = (s, rows) => rows.length
  ? `${(rows.filter(v => v.checkout).length / rows.length * 100).toFixed(0)}% (${rows.filter(v => v.checkout).length}/${rows.length})` : null;
// Best and weakest double, among those with at least 6 darts thrown at them.
const named = aim => aim === 25 ? 'Bull' : `D${aim}`;
const enough = s => s.doubles.filter(d => d.darts >= 6);
// Compare like-for-like with the player's combined rate on established doubles.
// Tied rates stay neutral, so one double can never be both a favourite and a weakness.
export function doubleForm(s) {
  const rows = enough(s);
  const darts = sum(rows, d => d.darts), hits = sum(rows, d => d.hit);
  const difference = d => d.hit * darts - hits * d.darts;
  const byRate = (a, b) => a.hit / a.darts - b.hit / b.darts;
  return {
    favourites: rows.filter(d => difference(d) > 0).sort((a, b) => byRate(b, a)).slice(0, 3),
    practise: rows.filter(d => difference(d) < 0).sort(byRate).slice(0, 3),
  };
}

const ranked = best => s => {
  const form = doubleForm(s);
  const d = (best ? form.favourites : form.practise)[0];
  return d ? `${named(d.aim)} · ${(d.hit / d.darts * 100).toFixed(0)}%` : null;
};

// Three-dart average day by day, oldest first: [{day: 'YYYY-MM-DD', avg, darts}].
// What the by-day progress chart on the stats screen is drawn from.
export function x01Daily(s) {
  const days = new Map();
  for (const v of s.visits) {
    const t = new Date(v.ts);
    const day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    const d = days.get(day) ?? { day, points: 0, darts: 0 };
    d.points += v.score;
    d.darts += v.thrown;
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => a.day < b.day ? -1 : 1).map(d => ({ day: d.day, avg: avg3(d.points, d.darts), darts: d.darts }));
}

// The X01 tiles, in the order shown. Each one:
//   key, label, note (optional: more to say after the label, from the stats)
//   kind   what its list is made of: 'visits', 'legs' or 'doubles'
//   rows   the list it is counted from, which is what tapping it shows
//   value  what the tile says (left out: how many rows there are)
//   sort   how its list is first ordered (left out: newest first)
export const X01_TILES = [
  { group: 'scoring', tiles: [
    { key: 'average', label: '3-dart average', kind: 'legs', rows: s => s.legs, value: s => one(s.average) },
    { key: 'first9', label: 'First 9 average', kind: 'legs', rows: s => s.legs, value: s => one(s.first9), sort: { by: 'first9' } },
    { key: 'highest', label: 'Highest visit', kind: 'visits', rows: s => s.visits.filter(v => !v.bust),
      value: (s, rows) => rows.length ? most(rows, v => v.score) : null, sort: { by: 'score' } },
    { key: 't180', label: '180s', kind: 'visits', rows: scored(180, 180) },
    { key: 't140', label: '140+', kind: 'visits', rows: scored(140, 179) },
    { key: 't100', label: '100+', kind: 'visits', rows: scored(100, 139) },
    // Below 100 in steps of ten, counted the same way: 90 to 99 is a 90+.
    { key: 't90', label: '90+', kind: 'visits', rows: scored(90, 99) },
    { key: 't80', label: '80+', kind: 'visits', rows: scored(80, 89) },
    { key: 't70', label: '70+', kind: 'visits', rows: scored(70, 79) },
    { key: 't60', label: '60+', kind: 'visits', rows: scored(60, 69) },
    { key: 't50', label: '50+', kind: 'visits', rows: scored(50, 59) },
    { key: 'busts', label: 'Busts', kind: 'visits', rows: s => s.visits.filter(v => v.bust) },
    { key: 'under30', label: 'Under 30 (scoring)', kind: 'visits', rows: s => scoring(s).filter(v => !v.bust && v.score < 30), sort: { by: 'score', desc: false } },
    { key: 'b26', label: '26s (20, 5, 1)', kind: 'visits', rows: s => s.visits.filter(is26) },
  ] },
  // Scoring darts (more than 100 left), on the assumption they were thrown at the 20.
  { group: 'treble 20', tiles: [
    { key: 'on20', label: 'Scoring darts in the 20', kind: 'visits', rows: scoring, value: (s, rows) => share(scoringDarts(rows), d => d.seg === 20 && d.mult) },
    { key: 'rateT20', label: 'Treble 20', kind: 'visits', rows: scoring, value: (s, rows) => share(scoringDarts(rows), d => d.seg === 20 && d.mult === 3) },
    { key: 'wide20', label: 'Wide, in the 1 or 5', kind: 'visits', rows: scoring, value: (s, rows) => share(scoringDarts(rows), d => (d.seg === 1 || d.seg === 5) && d.mult) },
    { key: 'dart1', label: '1st dart, points', kind: 'visits', rows: full, value: nthAvg(0) },
    { key: 'dart2', label: '2nd dart, points', kind: 'visits', rows: full, value: nthAvg(1) },
    { key: 'dart3', label: '3rd dart, points', kind: 'visits', rows: full, value: nthAvg(2) },
  ] },
  { group: 'checkouts', tiles: [
    { key: 'checkout', label: 'Checkout rate', note: s => s.coDarts ? t(' ({hit} of {total} darts)', { hit: s.coHit, total: s.coDarts }) : '', kind: 'doubles',
      rows: s => s.doubles, value: s => s.coDarts ? (s.coHit / s.coDarts * 100).toFixed(1) + '%' : null },
    { key: 'bestCheckout', label: 'Highest checkout', kind: 'visits', rows: s => s.visits.filter(v => v.checkout),
      value: (s, rows) => rows.length ? most(rows, v => v.score) : null, sort: { by: 'score' } },
    { key: 'tonCheckouts', label: '100+ checkouts', kind: 'visits', rows: s => s.visits.filter(v => v.checkout && v.score >= 100) },
    // Out of the visits that began on a finish in that range, how many won the leg.
    { key: 'co40', label: 'Checkouts from 2–40', kind: 'visits', rows: chances(2, 40), value: madeOf, sort: { by: 'score' } },
    { key: 'co80', label: 'Checkouts from 41–80', kind: 'visits', rows: chances(41, 80), value: madeOf, sort: { by: 'score' } },
    { key: 'co170', label: 'Checkouts from 81–170', kind: 'visits', rows: chances(81, 170), value: madeOf, sort: { by: 'score' } },
    { key: 'bestDouble', label: 'Best double (6+ darts)', kind: 'doubles', rows: enough, value: ranked(true) },
    { key: 'worstDouble', label: 'Weakest double (6+ darts)', kind: 'doubles', rows: enough, value: ranked(false) },
  ] },
  { group: 'legs', tiles: [
    { key: 'played', label: 'Legs played', kind: 'legs', rows: s => s.legs.filter(l => l.finished) },
    { key: 'won', label: 'Legs won', kind: 'legs', rows: wonLegs },
    { key: 'holds', label: 'Won with the throw', kind: 'legs', rows: versus(true), value: wonOf },
    { key: 'breaks', label: 'Won against the throw', kind: 'legs', rows: versus(false), value: wonOf },
    { key: 'bestLeg', label: 'Best leg (darts)', kind: 'legs', rows: wonLegs,
      value: (s, rows) => rows.length ? -most(rows, l => -l.darts) : null, sort: { by: 'darts', desc: false } },
    { key: 'perLeg', label: 'Darts per leg won', kind: 'legs', rows: wonLegs,
      value: (s, rows) => rows.length ? one(sum(rows, l => l.darts) / rows.length) : null, sort: { by: 'darts', desc: false } },
    { key: 'in15', label: '501 in 15 darts or fewer', kind: 'legs', rows: quick(15) },
    { key: 'in18', label: '501 in 18 darts or fewer', kind: 'legs', rows: quick(18) },
  ] },
];
export const x01Tile = key => X01_TILES.flatMap(g => g.tiles).find(t => t.key === key);

// The hub shows whole percentages and the same personal records as the Stats tiles.
export function x01HubSummary(matches) {
  const stats = x01Stats(matches);
  const tileValue = key => {
    if (!stats) return null;
    const tile = x01Tile(key), rows = tile.rows(stats);
    return tile.value ? tile.value(stats, rows) : rows.length;
  };
  const coHits = stats?.coHit ?? 0, coAtt = stats?.coDarts ?? 0;
  return {
    average: stats?.average ?? null,
    bestLeg: tileValue('bestLeg'),
    highOut: tileValue('bestCheckout'),
    tons180: tileValue('t180') ?? 0,
    practiceDoubles: stats ? doubleForm(stats).practise : [],
    coHits, coAtt,
    coPct: coAtt ? Math.round(coHits / coAtt * 100) : null,
  };
}


const pad2 = n => String(n).padStart(2, '0');
function trendBucket(ts, by) {
  const d = new Date(ts);
  const loc = localeFor();
  if (by === 'years') {
    const key = String(d.getFullYear());
    return { key, label: key };
  }
  if (by === 'months') {
    const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
    const lbl = d.toLocaleDateString(loc, { month: 'short', year: '2-digit' });
    return { key, label: lbl };
  }
  if (by === 'weeks') {
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
    const key = `${mon.getFullYear()}-${pad2(mon.getMonth() + 1)}-${pad2(mon.getDate())}`;
    const lbl = t('Wk {date}', { date: mon.toLocaleDateString(loc, { day: 'numeric', month: 'short' }) });
    return { key, label: lbl };
  }
  const key = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const lbl = d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
  return { key, label: lbl };
}

// Recent X01 3-dart average trend (oldest first, up to `limit` points).
// `by` can be 'legs' (default), 'days', 'weeks', 'months', or 'years'.
export function x01Trend(s, opts = 20) {
  const { limit = 20, by = 'legs' } = typeof opts === 'number' ? { limit: opts } : (opts ?? {});
  let legs = null;
  let points;
  if (by === 'legs') {
    legs = (s?.legs ?? []).filter(l => l.avg != null).slice(-limit);
    if (legs.length < 2) return null;
    points = legs.map(l => ({
      ...l,
      label: t('Leg {n}', { n: l.n }),
      title: t('Leg {n}: {avg} ({darts} darts)', { n: l.n, avg: l.avg.toFixed(1), darts: l.darts }),
    }));
  } else {
    const buckets = new Map();
    for (const l of s?.legs ?? []) {
      if (l.avg == null || l.when == null) continue;
      const { key, label: bucketLabel } = trendBucket(l.when, by);
      const b = buckets.get(key) ?? { key, label: bucketLabel, points: 0, darts: 0, count: 0, wins: 0 };
      b.points += l.points;
      b.darts += l.darts;
      b.count++;
      if (l.won) b.wins++;
      buckets.set(key, b);
    }
    points = [...buckets.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .slice(-limit)
      .map(b => {
        const avg = avg3(b.points, b.darts);
        return {
          ...b,
          avg,
          won: b.wins > 0 && b.wins === b.count,
          title: `${b.label}: ${avg.toFixed(1)} (${tp(b.count, '{n} leg', '{n} legs')}, ${t('{n} darts', { n: b.darts })})`,
        };
      });
    if (!points.length) return null;
  }
  const avgs = points.map(p => p.avg);
  const mid = Math.floor(points.length / 2);
  const mean = list => list.reduce((t, v) => t + v, 0) / list.length;
  const delta = points.length >= 2 ? mean(avgs.slice(mid)) - mean(avgs.slice(0, mid)) : 0;
  return {
    by,
    points,
    ...(legs ? { legs } : {}),
    min: Math.min(...avgs),
    max: Math.max(...avgs),
    latest: avgs.at(-1),
    overall: s.average,
    delta,
  };
}

// Visit score distribution for X01 horizontal breakdown bars.
export function x01Brackets(s) {
  const visits = (s?.visits ?? []).filter(v => !v.bust);
  if (!visits.length) return [];
  const total = visits.length;
  const defs = [
    ['t180', '180', 180, 180, 'gold'],
    ['t140', '140+', 140, 179, 'accent'],
    ['t100', '100+', 100, 139, 'accent'],
    ['t90', '90+', 90, 99, 'mid'],
    ['t80', '80+', 80, 89, 'mid'],
    ['t70', '70+', 70, 79, 'mid'],
    ['t60', '60+', 60, 69, 'mid'],
    ['t50', '50+', 50, 59, 'mid'],
    [null, t('Under 50'), 0, 49, 'muted'],
  ];
  const rows = defs.map(([key, label, lo, hi, tone]) => {
    const count = visits.filter(v => v.score >= lo && v.score <= hi).length;
    return { key, label, count, pct: count / total * 100, tone };
  });
  const peak = Math.max(1, ...rows.map(r => r.count));
  return rows.map(r => ({ ...r, width: r.count / peak * 100 }));
}

// A rival is told apart by player id (a rename keeps it), by name when a record has no id.
export function rivalKey(m) {
  const them = 1 - (m.me ?? 0);
  return m.ids?.[them] ?? 'n:' + m.players[them];
}

// Head-to-head rivalry records across finished 2-player matches, most-played rivals first.
export function headToHead(matches) {
  const map = new Map();
  for (const m of matches ?? []) {
    if (m.players?.length !== 2 || !isFinished(m) || gameById(m.game)?.coop) continue;
    const me = m.me ?? 0, them = 1 - me, opp = m.players[them];
    if (m.standin?.[them]) continue;  // a stand-in is nobody to keep a record against
    const key = rivalKey(m);
    const r = map.get(key) ?? { key, opponentId: m.ids?.[them] ?? null, opponent: opp, last: -Infinity, played: 0, won: 0, draws: 0, lost: 0, myPts: 0, myDarts: 0, oppPts: 0, oppDarts: 0, bestCo: 0 };
    r.played++;
    if (m.winner == null) r.draws++;
    else if (won(m, me)) r.won++;
    else r.lost++;
    if (m.game === 'x01') {
      for (const l of x01Legs(m)) {
        r.myPts += l.sides[me].points;
        r.myDarts += l.sides[me].darts;
        r.oppPts += l.sides[them].points;
        r.oppDarts += l.sides[them].darts;
        if (l.sides[me].checkout) r.bestCo = Math.max(r.bestCo, l.sides[me].checkout);
      }
    }
    if ((m.started ?? 0) >= r.last) { r.opponent = opp; r.last = m.started ?? 0; }  // the most recent name
    map.set(key, r);
  }
  return [...map.values()]
    .map(r => ({
      key: r.key,
      opponentId: r.opponentId,
      opponent: r.opponent,
      played: r.played,
      won: r.won,
      draws: r.draws,
      lost: r.lost,
      winPct: r.won / r.played * 100,
      myAvg: avg3(r.myPts, r.myDarts),
      oppAvg: avg3(r.oppPts, r.oppDarts),
      bestCheckout: r.bestCo || null,
    }))
    .sort((a, b) => b.played - a.played || b.won - a.won);
}

// How often each number was hit, from visits whose single darts are known:
// [{seg, by: [misses, singles, doubles, trebles], n, share}], most hit first.
// seg is 25 for the bull and 0 for a miss.
export function dartTable(visits) {
  const rows = new Map();
  let all = 0;
  for (const v of visits) for (const d of v.darts ?? []) {
    const seg = d.mult ? d.seg : 0;
    const r = rows.get(seg) ?? { seg, by: [0, 0, 0, 0], n: 0 };
    r.by[d.mult]++;
    r.n++;
    all++;
    rows.set(seg, r);
  }
  return [...rows.values()].map(r => ({ ...r, share: r.n / all })).sort((a, b) => b.n - a.n);
}
export const visitsWith = (visits, seg) => visits.filter(v => v.darts?.some(d => (d.mult ? d.seg : 0) === seg));

const AUSSIE_QUARTERS = [
  { goal: 20, behinds: [5, 1] },
  { goal: 6, behinds: [13, 10] },
  { goal: 3, behinds: [17, 19] },
  { goal: 11, behinds: [8, 14] },
];
function aussieVisitPoints(round, darts) {
  const q = AUSSIE_QUARTERS[Math.min(AUSSIE_QUARTERS.length - 1, Math.max(0, (round ?? 1) - 1))];
  let goals = 0, behinds = 0;
  for (const d of darts ?? []) {
    if (!d.mult) continue;
    if (d.seg === q.goal) goals += d.mult;
    else if (q.behinds.includes(d.seg)) behinds += d.mult;
  }
  return { goals, behinds, points: goals * 6 + behinds };
}

// Play a scoresheet back through the game's own rules.
// No 'next' events are needed: a visit short of three darts ended itself
// (checkout, bust or no way out).
function replayVisits(m) {
  const log = visitsOf(m).flatMap(v => v.darts
    ? [...v.darts.map(d => ({ t: 'dart', seg: d.mult ? d.seg : 0, mult: d.mult })), ...(v.bust ? [{ t: 'bust', replay: true }] : [])]
    : [v.bust ? { t: 'bust' } : { t: 'visit', total: v.total, darts: v.n }]);
  return compute({ gameId: m.game, players: m.players, opts: m.opts, log });
}

function checkoutAttempts(m) {
  const s = replayVisits(m);
  return m.players.map((_, p) => ({ hit: s.coHit[p], darts: s.coDarts[p] }));
}

// ---------- one match, player by player ----------
// The summary shown when a game is over and at the top of its scoresheet: a line
// per figure with everyone's side by side, and for X01 every leg's averages.
//   rows   [{label, cells: [text per player], best: the player who did best, or null}]
//   legs   X01 only: [{n, set, winner, cells: [{avg, darts} per player]}]
// Trebles, doubles and bulls come from darts known one by one (a typed visit has
// none); a player with no such darts shows –.
export function matchSummary(m) {
  const n = m.players.length, all = visitsOf(m);
  const each = f => m.players.map((_, p) => f(p));
  const rows = [];
  // more: higher is better (false: lower is, null: neither); text: how a figure reads
  // (a figure is only marked best when at least two players have one, and no one ties for it)
  const row = (label, vals, { more = true, text = v => v == null ? '–' : String(v) } = {}) => {
    const known = vals.filter(v => v != null);
    const top = known.length > 1 && more != null ? (more ? Math.max(...known) : Math.min(...known)) : null;
    const best = top != null && vals.filter(v => v === top).length === 1 ? vals.indexOf(top) : null;
    rows.push({ label, cells: vals.map(text), best });
  };
  const darts = p => all.filter(v => v.p === p && v.darts).flatMap(v => v.darts);
  const count = f => each(p => darts(p).length ? darts(p).filter(f).length : null);
  let legs = null;
  if (m.game === 'x01') {
    const played = x01Legs(m), legsTo = m.opts.legs ?? 1, setsOn = (m.opts.sets ?? 1) > 1;
    const sets = m.players.map(() => 0), inSet = m.players.map(() => 0);
    let set = 1;
    legs = played.map(l => {
      const out = { n: l.n, set, winner: l.winner, cells: l.sides.map(s => ({ avg: one(s.avg), darts: s.darts })) };
      if (l.winner != null && ++inSet[l.winner] >= legsTo) { sets[l.winner]++; inSet.fill(0); set++; }
      return out;
    });
    const add = f => each(p => sum(played, l => f(l.sides[p], p, l)));
    const visits = p => played.flatMap(l => l.sides[p].mine);
    const thrown = add(s => s.darts);
    const scored = (lo, hi) => each(p => visits(p).filter(v => v.score >= lo && v.score <= hi).length);
    if (setsOn) row('Sets won', sets);
    if (played.length > 1 || setsOn) row('Legs won', add((s, p, l) => +(l.winner === p)));
    row('3-dart average', each(p => avg3(add(s => s.points)[p], thrown[p])), { text: v => one(v) ?? '–' });
    row('First 9 average', each(p => avg3(add(s => s.ninePoints)[p], add(s => s.nineDarts)[p])), { text: v => one(v) ?? '–' });
    row('Highest visit', each(p => visits(p).filter(v => !v.bust).reduce((t, v) => Math.max(t, v.score), 0) || null));
    row('180s', scored(180, 180));
    row('140+', scored(140, 179));
    row('100+', scored(100, 139));
    row('60+', scored(60, 99));
    const at = each(p => visits(p).flatMap(v => v.atDouble));
    row('Checkout rate', at.map(a => a.length ? a.filter(d => d.hit).length / a.length * 100 : null),
      { text: v => v == null ? '–' : `${v.toFixed(0)}%` });
    rows.at(-1).cells = rows.at(-1).cells.map((t, p) => at[p].length ? `${t} (${at[p].filter(d => d.hit).length}/${at[p].length})` : t);
    row('Highest checkout', each(p => played.reduce((t, l) => Math.max(t, l.sides[p].checkout ?? 0), 0) || null));
    row('Best leg (darts)', each(p => played.filter(l => l.winner === p).reduce((t, l) => Math.min(t, l.sides[p].darts), Infinity))
      .map(v => v === Infinity ? null : v), { more: false });
    row('Busts', each(p => visits(p).filter(v => v.bust).length), { more: false });
    row('Darts thrown', thrown, { more: null });
  } else {
    if (m.game === 'd99') {
      const s = replayVisits(m);
      row('Hits', s.hits);
      row('Points', s.points);
      row('Best run of hits', s.bestStreak);
    }
    if (m.game === 'football-soccer' && m.opts?.teams) row('Goals', replayVisits(m).scorers);
    if (m.game === 'aussie-rules') {
      const totals = each(p => {
        let goals = 0, behinds = 0;
        for (const v of all) {
          if (v.p !== p || v.bust) continue;
          const res = aussieVisitPoints(v.round, v.darts);
          goals += res.goals;
          behinds += res.behinds;
        }
        return { goals, behinds, points: goals * 6 + behinds };
      });
      row('Score', totals.map(x => x.points));
      row('Goals.Behinds', totals.map(x => `${x.goals}.${x.behinds}`), { more: null });
    }
    if (m.game === 'c121' || m.game === 'rcheckout') {
      const at = checkoutAttempts(m);
      row('Checkout rate', at.map(c => c.darts ? c.hit / c.darts * 100 : null),
        { text: v => v == null ? '–' : `${v.toFixed(0)}%` });
      rows.at(-1).cells = rows.at(-1).cells.map((t, p) => at[p].darts ? `${t} (${at[p].hit}/${at[p].darts})` : t);
    }
    row('Darts thrown', each(p => sum(all.filter(v => v.p === p), v => v.n ?? 0)), { more: null });
  }
  row('Trebles', count(d => d.mult === 3));
  row('Doubles', count(d => d.mult === 2 && d.seg !== 25));
  row('Bulls (25 and 50)', count(d => d.mult && d.seg === 25));
  row('Misses', count(d => !d.mult), { more: false });
  return { rows, legs };
}

// ---------- CSV export ----------
// One row per visit thrown by the player across the given matches (RFC 4180 CSV).
const csvCell = v => {
  if (v == null) return '';
  if (typeof v === 'number') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const isoDate = ts => {
  if (ts == null) return '';
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
};
// Whether a scoresheet represents a finished game: either a player won, or its
// finished timestamp is set (e.g. drawn Aussie Rules or co-op runs where winner is null).
export const isFinished = sheet => sheet.winner != null || sheet.finished != null;

export function statsCsv(matches) {
  const header = ['Date', 'Match ID', 'Game', 'Players', 'Result', 'Leg', 'Round', 'Score', 'Bust', 'Darts Thrown', 'Darts', 'Left Before', 'Left After', 'Checkout'];
  const lines = [header.join(',')];
  for (const m of matches ?? []) {
    const result = !isFinished(m) ? 'Unfinished'
      : m.winner != null ? (m.players.length === 1 ? 'Finished' : won(m, m.me) ? 'Won' : 'Lost')
      : (m.players.length > 1 && !gameById(m.game)?.coop ? 'Draw' : 'Finished');
    const players = m.players.join(' vs ');
    if (m.game === 'x01') {
      for (const leg of x01Legs(m)) {
        for (const v of leg.mine) {
          lines.push([
            isoDate(v.ts), m.id, m.name ?? m.game, players, result, leg.n, v.round,
            v.score, v.bust ? 'Yes' : 'No', v.thrown, v.darts ? v.darts.map(label).join(' ') : 'typed',
            v.before, v.after, v.checkout ? 'Yes' : 'No',
          ].map(csvCell).join(','));
        }
      }
    } else {
      for (const v of visitsOf(m).filter(v => v.p === m.me)) {
        const score = v.bust ? 0
          : m.game === 'aussie-rules' && v.darts ? aussieVisitPoints(v.round, v.darts).points
          : v.total;
        lines.push([
          isoDate(v.ts), m.id, m.name ?? m.game, players, result, '', v.round,
          score, v.bust ? 'Yes' : 'No', v.n, v.darts ? v.darts.map(label).join(' ') : 'typed',
          '', '', '',
        ].map(csvCell).join(','));
      }
    }
  }
  return lines.join('\r\n') + '\r\n';
}

// ---------- ANA-01: 2D shot dispersion, Tibshirani EV optimal aim & X01 breakdowns ----------

// The board as points per 2 mm square (each the mean of four spots in it), for optimalAim. The beds are only 8 mm
// deep, so a few sample points per throw are not enough: they made some spots look twice as good as they are.
const CELL = 2, EDGE = 85, SIDE = 2 * EDGE + 1;  // squares from the middle to the double wire, and across
let cells = null;
function boardCells() {
  if (cells) return cells;
  cells = new Float64Array(SIDE * SIDE);
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const x = (i - EDGE) * CELL, y = (j - EDGE) * CELL;
      let v = 0;
      for (const [dx, dy] of [[-.5, -.5], [-.5, .5], [.5, -.5], [.5, .5]]) v += value(scoreAt(x + dx, y + dy));
      cells[j * SIDE + i] = v / 4;
    }
  }
  return cells;
}

const TREBLE_R = 103;
// What a player is told to aim at: the trebles of the big numbers. Other spots can come out higher on paper for a wide
// spread (the single 8, say), but nobody wants to practise those.
const AIM_SPOTS = [20, 19, 18].map(seg => {
  const a = SEGMENTS.indexOf(seg) * 18 * Math.PI / 180;
  return { label: `T${seg}`, x: TREBLE_R * Math.sin(a), y: TREBLE_R * Math.cos(a) };
});

// Filter camera aim samples ([dx, dy, ts], newest first) by time range or dart count.
export function filterAimSamples(samples, range = 'all', now = Date.now()) {
  const list = samples ?? [];
  if (range === '1000') return list.slice(0, 1000);
  if (range === '30d' || range === '90d') {
    const days = range === '30d' ? 30 : 90;
    const cutoff = now - days * 86400e3;
    return list.filter(s => {
      const ts = Array.isArray(s) ? s[2] : s?.ts;
      return ts != null && ts >= cutoff;
    });
  }
  return list;
}

// Per-target accuracy ranking from camera aim samples ([dx, dy, ts, targetCode]).
// Ranks targets with at least `minDarts` throws by average radial distance (mm)
// from the target centre — lower mm means tighter accuracy.
export function targetAccuracyBreakdown(samples, minDarts = 6) {
  const groups = new Map();
  for (const s of samples ?? []) {
    const dx = Array.isArray(s) ? s[0] : s?.dx;
    const dy = Array.isArray(s) ? s[1] : s?.dy;
    const code = Array.isArray(s) ? s[3] : s?.target;
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || !code) continue;
    const g = groups.get(code) ?? { code, sumR: 0, n: 0 };
    g.sumR += Math.hypot(dx, dy);
    g.n++;
    groups.set(code, g);
  }
  const rows = [...groups.values()]
    .filter(g => g.n >= minDarts)
    .map(g => {
      const seg = Math.floor(g.code / 10), mult = g.code % 10;
      return { code: g.code, seg, mult, label: label({ seg, mult }), n: g.n, avgMm: g.sumR / g.n };
    })
    .sort((a, b) => a.avgMm - b.avgMm);
  if (rows.length < 2) return { rows, best: rows.slice(0, 1), worst: [] };
  const half = Math.min(3, Math.floor(rows.length / 2));
  const best = rows.slice(0, Math.max(1, half));
  const bestCodes = new Set(best.map(r => r.code));
  const worst = rows.slice(-Math.max(1, half)).filter(r => !bestCodes.has(r.code)).reverse();
  return { rows, best, worst };
}

// Fit a 2D Gaussian dispersion model in mm from camera-only [dx, dy] offsets
// relative to each dart's intended target (origin at target, +x right, +y up).
export function fitDispersion(samples) {
  const pts = [];
  for (const s of samples ?? []) {
    const dx = Array.isArray(s) ? s[0] : s?.dx;
    const dy = Array.isArray(s) ? s[1] : s?.dy;
    if (Number.isFinite(dx) && Number.isFinite(dy)) pts.push([dx, dy]);
  }
  const n = pts.length;
  const need = Math.max(0, ENOUGH.dispersion - n);
  if (!n) return { n: 0, need, ready: false };
  let sx = 0, sy = 0;
  for (const [dx, dy] of pts) { sx += dx; sy += dy; }
  const meanX = sx / n, meanY = sy / n;
  let vx = 0, vy = 0, cxy = 0;
  for (const [dx, dy] of pts) {
    const ex = dx - meanX, ey = dy - meanY;
    vx += ex * ex;
    vy += ey * ey;
    cxy += ex * ey;
  }
  const denom = n > 1 ? n - 1 : 1;
  const varX = vx / denom, varY = vy / denom, covXY = cxy / denom;
  const sigmaX = Math.sqrt(varX), sigmaY = Math.sqrt(varY);
  const trace = varX + varY, diff = varX - varY;
  const disc = Math.hypot(diff, 2 * covXY);
  const major = Math.sqrt(Math.max(0, (trace + disc) / 2));
  const minor = Math.sqrt(Math.max(0, (trace - disc) / 2));
  const angleDeg = 0.5 * Math.atan2(2 * covXY, diff) * 180 / Math.PI;
  const absX = Math.abs(meanX), absY = Math.abs(meanY);
  let cue = 'Steady grouping — keep working both spreads under 15 mm.';
  if (absX >= 6 && absX >= absY) {
    cue = meanX < 0
      ? 'Drifting left — check your stance alignment and follow straight through.'
      : 'Drifting right — line up slightly left and keep your elbow still.';
  } else if (absY >= 6) {
    cue = meanY < 0
      ? 'Dropping low — release a touch earlier or follow through higher.'
      : 'Running high — hold your release a fraction longer and stay relaxed.';
  } else if (sigmaX <= 12 && sigmaY <= 12) {
    cue = 'Dialled in — tight line and steady weight.';
  } else if (sigmaX >= 18 && sigmaX > sigmaY + 5) {
    cue = 'Height is steady, line is wandering — keep your elbow still through release.';
  } else if (sigmaY >= 18 && sigmaY > sigmaX + 5) {
    cue = 'Line is straight, height is varying — focus on a consistent release point.';
  } else if (sigmaX > 24 && sigmaY > 24) {
    cue = 'Wide grouping — slow your tempo and aim for under 15 mm.';
  }
  return {
    n, need, ready: need === 0,
    meanX, meanY, sigmaX, sigmaY, covXY,
    major, minor, angleDeg, cue,
  };
}

// Tibshirani-style expected single-dart score over a player's 2D Gaussian spread (the drift is left out: the spot is
// where the middle of the group should be), at treble 20, 19 and 18: which of them scores this player the most.
export function optimalAim(disp) {
  if (!disp || !disp.n) return null;
  const sx = Math.max(3, Math.min(80, disp.sigmaX || 15));
  const sy = Math.max(3, Math.min(80, disp.sigmaY || 15));
  const rho = Math.max(-0.95, Math.min(0.95, (disp.covXY || 0) / (sx * sy)));
  const board = boardCells(), k = 1 - rho * rho;
  const peak = CELL * CELL / (2 * Math.PI * sx * sy * Math.sqrt(k));
  const chance = (dx, dy) => {  // of a dart in the square that far from the spot aimed at
    const u = dx / sx, v = dy / sy;
    return peak * Math.exp(-(u * u - 2 * rho * u * v + v * v) / (2 * k));
  };
  const nx = Math.ceil(4 * sx / CELL), ny = Math.ceil(4 * sy / CELL);  // (further off than that, next to no darts)
  const evAt = (ax, ay) => {
    const ci = Math.round(ax / CELL), cj = Math.round(ay / CELL);
    let ev = 0;
    for (let j = Math.max(-EDGE, cj - ny); j <= Math.min(EDGE, cj + ny); j++) {
      for (let i = Math.max(-EDGE, ci - nx); i <= Math.min(EDGE, ci + nx); i++) {
        const v = board[(j + EDGE) * SIDE + i + EDGE];
        if (v) ev += v * chance(i * CELL - ax, j * CELL - ay);
      }
    }
    return ev;
  };
  const spots = AIM_SPOTS.map(s => ({ ...s, ev: evAt(s.x, s.y) }));
  const t20Ev = spots[0].ev, top = spots.reduce((a, b) => b.ev > a.ev ? b : a);
  const best = top.ev - t20Ev < 0.1 ? spots[0] : top;  // treble 20, unless another is really better
  return { best, t20Ev, gainVsT20: best.ev - t20Ev, spots: spots.sort((a, b) => b.ev - a.ev) };
}

// X01 Scoring Phase (>170) vs. Checkout Phase (<=170) three-dart average split.
export function x01PhaseSplit(s) {
  if (!s?.visits?.length) return null;
  const sc = s.visits.filter(v => v.before > 170);
  const co = s.visits.filter(v => v.before <= 170);
  const scPts = sum(sc, v => v.score), scDarts = sum(sc, v => v.thrown);
  const coPts = sum(co, v => v.score), coDarts = sum(co, v => v.thrown);
  return {
    scoring: { avg: avg3(scPts, scDarts), darts: scDarts, points: scPts, visits: sc.length },
    checkout: { avg: avg3(coPts, coDarts), darts: coDarts, points: coPts, visits: co.length },
  };
}

// Double hit rates grouped by physical clock orientation on a standard board.
const VERTICAL_DOUBLES = new Set([20, 3]);
const HORIZONTAL_DOUBLES = new Set([11, 6]);
export function doubleClockBreakdown(s) {
  const bucket = () => ({ hit: 0, darts: 0, rate: null });
  const out = { vertical: bucket(), horizontal: bucket(), diagonal: bucket(), bull: bucket() };
  for (const d of s?.doubles ?? []) {
    const b = d.aim === 25 ? out.bull
      : VERTICAL_DOUBLES.has(d.aim) ? out.vertical
      : HORIZONTAL_DOUBLES.has(d.aim) ? out.horizontal
      : out.diagonal;
    b.hit += d.hit;
    b.darts += d.darts;
  }
  for (const b of Object.values(out)) b.rate = b.darts ? (b.hit / b.darts) * 100 : null;
  return out;
}

// Intentional double attempts (e.g. D16/D20) vs. "missed-inside save" rescue
// doubles (e.g. dropping from D16 -> D8 -> D4 -> D2 within the same visit).
export function doubleIntentBreakdown(s) {
  const intentional = { hit: 0, darts: 0, rate: null };
  const rescue = { hit: 0, darts: 0, rate: null };
  for (const v of s?.visits ?? []) {
    let prevAim = null;
    for (const a of v.atDouble ?? []) {
      const isRescue = prevAim != null && prevAim !== 25 && a.aim * 2 === prevAim;
      const b = isRescue ? rescue : intentional;
      b.darts++;
      b.hit += a.hit;
      prevAim = a.aim;
    }
  }
  intentional.rate = intentional.darts ? (intentional.hit / intentional.darts) * 100 : null;
  rescue.rate = rescue.darts ? (rescue.hit / rescue.darts) * 100 : null;
  return { intentional, rescue };
}
