// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Career Mode: a 5-tier Pro Tour progression ladder against 30 named AI pros
// (bot levels 1-15), with league fixtures, knockout cups, Order of Merit
// rankings, and a trophy cabinet. Pure functions: zero DOM, easy to test.

import { botLevel, levelFor } from './bot.js';
import { t } from './i18n.js';

export const TIERS = [
  {
    id: 'pub', index: 0, name: 'Pub League', cupName: 'Pub League Cup',
    levels: [1, 4], startPts: 0, promotePts: 25,
    leagueCount: 3, cupSize: 4,
    matchOpts: { start: 501, legs: 2, sets: 1, out: 'double' },
    finalOpts: { start: 501, legs: 3, sets: 1, out: 'double' },
    pts: { leagueWin: 8, leagueLoss: 2, cupRound: 6, cupWin: 20 },
    blurb: 'Local pub nights against friendly regulars (avg 18–38).',
  },
  {
    id: 'county', index: 1, name: 'County Circuit', cupName: 'County Open Shield',
    levels: [4, 7], startPts: 30, promotePts: 95,
    leagueCount: 4, cupSize: 8,
    matchOpts: { start: 501, legs: 3, sets: 1, out: 'double' },
    finalOpts: { start: 501, legs: 4, sets: 1, out: 'double' },
    pts: { leagueWin: 14, leagueLoss: 3, cupRound: 10, cupWin: 35 },
    blurb: 'County-level competition with sharper scoring (avg 38–57).',
  },
  {
    id: 'challenge', index: 2, name: 'Challenge Tour', cupName: 'Challenge Masters',
    levels: [7, 10], startPts: 100, promotePts: 210,
    leagueCount: 4, cupSize: 8,
    matchOpts: { start: 501, legs: 3, sets: 1, out: 'double' },
    finalOpts: { start: 501, legs: 5, sets: 1, out: 'double' },
    pts: { leagueWin: 22, leagueLoss: 5, cupRound: 16, cupWin: 55 },
    blurb: 'Semi-pro circuit chasing a Tour Card (avg 57–77).',
  },
  {
    id: 'pro', index: 3, name: 'Pro Tour', cupName: 'Pro Tour Classic',
    levels: [10, 13], startPts: 220, promotePts: 380,
    leagueCount: 4, cupSize: 8,
    matchOpts: { start: 501, legs: 4, sets: 1, out: 'double' },
    finalOpts: { start: 501, legs: 5, sets: 1, out: 'double' },
    pts: { leagueWin: 32, leagueLoss: 6, cupRound: 24, cupWin: 80 },
    blurb: 'Ranked televised floor events against top pros (avg 77–97).',
  },
  {
    id: 'world', index: 4, name: 'World Championship', cupName: 'World Championship',
    levels: [12, 15], startPts: 400, promotePts: null,
    leagueCount: 3, cupSize: 8,
    matchOpts: { start: 501, legs: 3, sets: 2, out: 'double' },
    finalOpts: { start: 501, legs: 3, sets: 3, out: 'double' },
    pts: { leagueWin: 45, leagueLoss: 10, cupRound: 35, cupWin: 120 },
    blurb: 'The biggest stage in darts, played in sets (avg 90–110).',
  },
];

// 30 fictional AI pros (2 per bot level 1..15) with country flags and base Order of Merit points.
export const PROS = [
  ['p01', 'Davey', 'The Pint', 'GB-ENG', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 1, 4],
  ['p02', 'Terry', 'Lucky Bounce', 'GB-WLS', '🏴󠁧󠁢󠁷󠁬󠁳󠁿', 1, 7],
  ['p03', 'Gavin', 'The Wire', 'GB-SCT', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', 2, 11],
  ['p04', 'Kev', 'Double One', 'IE', '🇮🇪', 2, 15],
  ['p05', 'Bas', 'The Tulip', 'NL', '🇳🇱', 3, 20],
  ['p06', 'Toby', 'Chalkie', 'GB-ENG', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 3, 26],
  ['p07', 'Dieter', 'Der Pfeil', 'DE', '🇩🇪', 4, 34],
  ['p08', 'Sean', 'The Shamrock', 'IE', '🇮🇪', 4, 42],
  ['p09', 'Craig', 'Outback', 'AU', '🇦🇺', 5, 52],
  ['p10', 'Wim', 'The Windmill', 'NL', '🇳🇱', 5, 62],
  ['p11', 'Connor', 'Maple Leaf', 'CA', '🇨🇦', 6, 74],
  ['p12', 'Marek', 'The Eagle', 'PL', '🇵🇱', 6, 86],
  ['p13', 'Callum', 'Highland', 'GB-SCT', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', 7, 102],
  ['p14', 'Bram', 'De Molen', 'BE', '🇧🇪', 7, 116],
  ['p15', 'Stefan', 'Alpine', 'AT', '🇦🇹', 8, 132],
  ['p16', 'Ricky', 'The Bull', 'US', '🇺🇸', 8, 148],
  ['p17', 'Maren', 'Iron Sight', 'SE', '🇸🇪', 9, 166],
  ['p18', 'Rhys', 'Red Dragon', 'GB-WLS', '🏴󠁧󠁢󠁷󠁬󠁳󠁿', 9, 184],
  ['p19', 'Koji', 'Laser', 'JP', '🇯🇵', 10, 205],
  ['p20', 'Lukas', 'Der Hammer', 'DE', '🇩🇪', 10, 228],
  ['p21', 'Liam', 'The Belfast Kid', 'GB-NIR', '🇬🇧', 11, 255],
  ['p22', 'Jeroen', 'Orange Flash', 'NL', '🇳🇱', 11, 282],
  ['p23', 'Mateo', 'El Toro', 'ES', '🇪🇸', 12, 315],
  ['p24', 'Rory', 'The Viper', 'GB-SCT', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', 12, 348],
  ['p25', 'Paolo', 'Maestro', 'PH', '🇵🇭', 13, 385],
  ['p26', 'Jack', 'The Governor', 'GB-ENG', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 13, 425],
  ['p27', 'Thibault', 'Clockwork', 'FR', '🇫🇷', 14, 470],
  ['p28', 'Owen', 'The Hurricane', 'GB-WLS', '🏴󠁧󠁢󠁷󠁬󠁳󠁿', 14, 520],
  ['p29', 'Viktor', 'Ice Cold', 'DE', '🇩🇪', 15, 580],
  ['p30', 'Arthur', 'The Crown', 'GB-ENG', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 15, 650],
].map(([id, name, nick, country, flag, level, basePts]) => ({
  id, name, nick, country, flag, level, basePts, average: botLevel(level).average,
}));

export const proById = id => PROS.find(p => p.id === id) ?? PROS[0];
export const tierByIndex = i => TIERS[Math.min(TIERS.length - 1, Math.max(0, i | 0))];

// Suggest a starting tier index (0..4) from a player's X01 3-dart average.
export function recommendedTier(avg) {
  if (!avg || avg <= 0) return 0;
  const lvl = levelFor(avg).level;
  if (lvl <= 3) return 0;
  if (lvl <= 6) return 1;
  if (lvl <= 9) return 2;
  if (lvl <= 12) return 3;
  return 4;
}

// Track starting-tier auto-selection on the Career setup screen, as it is opened: switching
// players resets any manual pick, and an X01 average that is known by then selects the
// recommended tier unless the user explicitly clicked a tier card. (One that comes later moves
// nothing on the open page: that tier is only marked, screens/career.js.)
export function selectCareerPlayer(view, playerId, avg = null) {
  if (view.player !== playerId) {
    view.player = playerId;
    view.pickTierManual = false;
    view.pickTier = recommendedTier(avg ?? 0);
  } else if (!view.pickTierManual && avg != null) {
    view.pickTier = recommendedTier(avg);
  }
  return view;
}

// Deterministic-friendly shuffle using supplied random().
function shuffle(list, random = Math.random) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Pick `count` pros suited to tier `t` (ordered from lower to higher level for a nice ramp).
// Pros inside the tier's levels come first; when too few are free, the pool widens one level
// at a time on both sides (distance 1, then 2, ...), so opponents stay as near the tier as possible.
// `exclude` holds pro ids already met this season (the league's, when the cup is drawn).
function pickPros(tier, count, random = Math.random, exclude = []) {
  const [lo, hi] = tier.levels;
  const skip = new Set(exclude);
  const free = PROS.filter(p => !skip.has(p.id));
  const distance = p => Math.max(0, lo - p.level, p.level - hi);
  const picked = [];
  for (let d = 0; picked.length < count && d < 15; d++) {
    const ring = free.filter(p => distance(p) === d);
    if (ring.length) picked.push(...shuffle(ring, random).slice(0, count - picked.length));
  }
  return picked.sort((a, b) => a.level - b.level);
}

function makeFixtures(tier, random = Math.random) {
  return pickPros(tier, tier.leagueCount, random).map((p, i) => ({
    id: `f${i + 1}`, proId: p.id, played: false, won: null, score: null, avg: null,
  }));
}

// Build a 4- or 8-player knockout cup bracket with the player ('YOU') and `cupSize - 1` pros,
// none of them a pro the player already met in this season's league (`exclude`).
function makeCup(tier, random = Math.random, exclude = []) {
  const size = tier.cupSize;
  const opponents = pickPros(tier, size - 1, random, exclude);
  // Seed the player in slot 0 against the lowest-ranked opponent in the draw, top pros on the far side.
  const entries = ['YOU', opponents[0].id, ...shuffle(opponents.slice(1).map(p => p.id), random)];
  const rounds = Math.log2(size);
  const slots = [];
  for (let r = 0; r < rounds; r++) {
    const count = size / (2 ** (r + 1));
    for (let j = 0; j < count; j++) {
      slots.push({
        round: r,
        a: r === 0 ? entries[j * 2] : null,
        b: r === 0 ? entries[j * 2 + 1] : null,
        winner: null,
        score: null,
      });
    }
  }
  return { name: tier.cupName, size, rounds, slots, winner: null, finished: false };
}

export function cupRoundName(cup, r) {
  const left = cup.rounds - 1 - r;
  return [t('Final'), t('Semi-final'), t('Quarter-final')][left] ?? t('Round {n}', { n: r + 1 });
}

// Format a career match event label in the current UI language from structured metadata,
// falling back to translating the legacy saved `event` string for older saved histories.
export function formatCareerEvent(h) {
  const meta = h?.eventMeta;
  if (meta?.kind === 'league') {
    const tier = tierByIndex(meta.tier ?? h.tier ?? 0);
    return t('{tier} · match {a} of {b}', { tier: t(tier.name), a: meta.matchNo, b: meta.of });
  }
  if (meta?.kind === 'cup') {
    const tier = tierByIndex(meta.tier ?? h.tier ?? 0);
    const round = cupRoundName({ rounds: meta.rounds }, meta.cupRound);
    return `${t(tier.cupName)} · ${round}`;
  }
  return h?.event ? t(h.event) : '';
}

function nextSlotIndex(cup, idx) {
  const r = cup.slots[idx].round;
  if (r >= cup.rounds - 1) return null;
  let rStart = 0;
  for (let k = 0; k < r; k++) rStart += cup.size / (2 ** (k + 1));
  const pos = idx - rStart;
  const nextStart = rStart + cup.size / (2 ** (r + 1));
  return { idx: nextStart + Math.floor(pos / 2), side: pos % 2 ? 'b' : 'a' };
}

// Simulate an AI-vs-AI cup match based on their bot averages.
function simAiMatch(aId, bId, legsTo, random = Math.random) {
  const a = proById(aId), b = proById(bId);
  const diff = (a.average - b.average) / 18;
  const pA = 1 / (1 + Math.exp(-diff));
  let la = 0, lb = 0;
  while (la < legsTo && lb < legsTo) {
    if (random() < pA) la++; else lb++;
  }
  return { winner: la > lb ? aId : bId, score: [la, lb] };
}

// Simulate any ready AI-vs-AI matches in the current cup bracket and award them ranking points.
function simulateAiCupMatches(cup, tier, proPoints, random = Math.random) {
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < cup.slots.length; i++) {
      const s = cup.slots[i];
      if (s.winner || !s.a || !s.b || s.a === 'YOU' || s.b === 'YOU') continue;
      const legsTo = s.round === cup.rounds - 1 ? tier.finalOpts.legs : tier.matchOpts.legs;
      const res = simAiMatch(s.a, s.b, legsTo, random);
      s.winner = res.winner;
      s.score = res.score;
      proPoints[res.winner] = (proPoints[res.winner] ?? 0) + tier.pts.cupRound;
      const nxt = nextSlotIndex(cup, i);
      if (nxt) cup.slots[nxt.idx][nxt.side] = res.winner;
      else {
        cup.winner = res.winner;
        cup.finished = true;
        proPoints[res.winner] = (proPoints[res.winner] ?? 0) + tier.pts.cupWin;
      }
      changed = true;
    }
  }
}

const careerId = (random = Math.random) => Math.floor(random() * 2 ** 40).toString(36);
export function newCareer(playerId, { startTier = 0, random = Math.random } = {}) {
  const tier = tierByIndex(startTier);
  const proPoints = Object.fromEntries(PROS.map(p => [p.id, p.basePts]));
  return {
    playerId,
    season: 1,
    tier: tier.index,
    unlockedTier: tier.index,
    points: tier.startPts,
    proPoints,
    trophies: [],
    history: [],
    stage: 'league',
    fixtures: makeFixtures(tier, random),
    cup: null,
    stats: { played: 0, won: 0, lost: 0, bestAvg: 0, cupsWon: 0 },
    id: careerId(random),  // tells it from the one after a reset (none in careers from before this)
  };
}

// What match is up next in this career, or null if the season is complete and ready to advance.
export function nextCareerMatch(career) {
  if (!career) return null;
  const tier = tierByIndex(career.tier);
  if (career.stage === 'league') {
    const idx = career.fixtures.findIndex(f => !f.played);
    if (idx < 0) return null;
    const pro = proById(career.fixtures[idx].proId);
    const eventMeta = { kind: 'league', tier: tier.index, matchNo: idx + 1, of: career.fixtures.length };
    return {
      kind: 'league',
      label: formatCareerEvent({ eventMeta }),
      eventMeta,
      pro,
      opts: { ...tier.matchOpts },
      fixtureIdx: idx,
    };
  }
  if (career.stage === 'cup' && career.cup && !career.cup.finished) {
    const idx = career.cup.slots.findIndex(s => !s.winner && (s.a === 'YOU' || s.b === 'YOU') && s.a && s.b);
    if (idx < 0) return null;
    const slot = career.cup.slots[idx];
    const pro = proById(slot.a === 'YOU' ? slot.b : slot.a);
    const isFinal = slot.round === career.cup.rounds - 1;
    const eventMeta = { kind: 'cup', tier: tier.index, cupRound: slot.round, rounds: career.cup.rounds };
    return {
      kind: 'cup',
      label: formatCareerEvent({ eventMeta }),
      eventMeta,
      pro,
      opts: { ...(isFinal ? tier.finalOpts : tier.matchOpts) },
      slotIdx: idx,
    };
  }
  return null;
}

// Where the career's next match has its place in it, kept with the match (match.opts.career).
export const careerPlace = (career, up) => ({
  careerId: career.id ?? null, season: career.season, tier: career.tier, kind: up.kind, proId: up.pro.id,
  fixtureIdx: up.fixtureIdx ?? null, slotIdx: up.slotIdx ?? null,
});
// Whether the match with that place is still the career's next one: not once it has been played on another
// device, or the career was reset meanwhile. (A match from an earlier version goes by what it has of it.)
export function careerMatchFits(career, info) {
  const up = nextCareerMatch(career);
  return !!up && Object.entries(careerPlace(career, up)).every(([k, v]) => info[k] === undefined || info[k] === v);
}

// Whether the player can promote to the next tier or start the next season.
export function seasonComplete(career) {
  return !!career && career.stage === 'cup' && !!career.cup?.finished;
}

export function canPromote(career) {
  if (!career || career.tier >= TIERS.length - 1) return false;
  const tier = tierByIndex(career.tier);
  return career.unlockedTier > career.tier || (tier.promotePts != null && career.points >= tier.promotePts);
}

// What one recorded career match changed, from the career before it to the career after it
// (for the game's end screen).
export function careerMatchSummary(before, after) {
  return {
    ptsEarned: after.points - before.points,
    points: after.points,
    promotedTo: after.unlockedTier > before.unlockedTier ? after.unlockedTier : null,
    cupWon: after.cup?.winner === 'YOU' && before.cup?.winner !== 'YOU',
    seasonOver: seasonComplete(after) && !seasonComplete(before),
  };
}

// What happened in a finished season and what comes next (for the season-end card).
export function seasonReview(career) {
  const played = career.fixtures.filter(f => f.played);
  const won = played.filter(f => f.won).length;
  const cup = career.cup;
  const cupWon = cup?.winner === 'YOU';
  const out = cupWon || !cup ? null
    : cup.slots.find(s => (s.a === 'YOU' || s.b === 'YOU') && s.winner && s.winner !== 'YOU') ?? null;
  return {
    won,
    lost: played.length - won,
    cupWon,
    outRound: out ? cupRoundName(cup, out.round) : null,
    outTo: out ? out.winner : null,
    cupWinner: cup?.winner ?? null,
    promoteTo: canPromote(career) ? career.tier + 1 : null,
    nextSeason: career.season + 1,
  };
}

// Start the next season (either in a newly unlocked tier or defending/retrying the current tier).
// On promotion the player's points become the higher of what they had and the new tier's
// starting points (Sam, phase 1.5 approval): nobody loses what they earned, and a player
// promoted early by a cup win never starts below a new career at that tier.
export function startNextSeason(career, { tierIndex = career.tier, random = Math.random } = {}) {
  const next = structuredClone(career);
  if (canPromote(career)) next.unlockedTier = Math.max(next.unlockedTier, career.tier + 1);
  const allowed = Math.min(next.unlockedTier, Math.max(0, tierIndex));
  const tier = tierByIndex(allowed);
  if (tier.index > career.tier) next.points = Math.max(next.points, tier.startPts);
  next.season += 1;
  next.tier = tier.index;
  next.stage = 'league';
  next.fixtures = makeFixtures(tier, random);
  next.cup = null;
  return next;
}

// Record the outcome of the current career match (matchId: the game it was). Returns a brand-new career object.
export function recordCareerResult(career, { won, legs = [0, 0], avg = 0, matchId, now = Date.now(), random = Math.random }) {
  const next = structuredClone(career);
  const tier = tierByIndex(next.tier);
  const up = nextCareerMatch(next);
  if (!up) return next;

  const avgNum = Number.isFinite(+avg) ? +(+avg).toFixed(1) : 0;
  let ptsEarned = 0;

  if (up.kind === 'league') {
    const f = next.fixtures[up.fixtureIdx];
    f.played = true;
    f.won = !!won;
    f.score = legs;
    f.avg = avgNum;
    ptsEarned = won ? tier.pts.leagueWin : tier.pts.leagueLoss;
    next.points += ptsEarned;
    // Opponent also earns points for their result
    next.proPoints[up.pro.id] = (next.proPoints[up.pro.id] ?? up.pro.basePts) + (won ? tier.pts.leagueLoss : tier.pts.leagueWin);
    // If all league fixtures are done, open the tier's Knockout Cup!
    if (next.fixtures.every(x => x.played)) {
      next.stage = 'cup';
      next.cup = makeCup(tier, random, next.fixtures.map(x => x.proId));
      simulateAiCupMatches(next.cup, tier, next.proPoints, random);
    }
  } else if (up.kind === 'cup' && next.cup) {
    const slot = next.cup.slots[up.slotIdx];
    const oppId = slot.a === 'YOU' ? slot.b : slot.a;
    slot.winner = won ? 'YOU' : oppId;
    slot.score = slot.a === 'YOU' ? legs : [legs[1], legs[0]];
    const nxt = nextSlotIndex(next.cup, up.slotIdx);
    if (won) {
      ptsEarned = nxt ? tier.pts.cupRound : tier.pts.cupRound + tier.pts.cupWin;
      next.points += ptsEarned;
      if (nxt) {
        next.cup.slots[nxt.idx][nxt.side] = 'YOU';
      } else {
        // Won the Cup Final!
        next.cup.winner = 'YOU';
        next.cup.finished = true;
        next.stats.cupsWon += 1;
        next.trophies.unshift({
          id: `${tier.id}-s${next.season}`,
          tier: tier.index,
          name: tier.cupName,
          season: next.season,
          date: now,
          opponent: `${up.pro.name} "${up.pro.nick}"`,
          score: `${legs[0]}–${legs[1]}`,
        });
        if (next.tier < TIERS.length - 1) {
          next.unlockedTier = Math.max(next.unlockedTier, next.tier + 1);
        }
      }
    } else {
      // Eliminated from the cup: opponent moves on and remaining AI rounds finish
      ptsEarned = tier.pts.leagueLoss;
      next.points += ptsEarned;
      next.proPoints[oppId] = (next.proPoints[oppId] ?? up.pro.basePts) + tier.pts.cupRound + (nxt ? 0 : tier.pts.cupWin);
      if (nxt) next.cup.slots[nxt.idx][nxt.side] = oppId;
      else { next.cup.winner = oppId; next.cup.finished = true; }
      simulateAiCupMatches(next.cup, tier, next.proPoints, random);
    }
  }

  // Check points-based promotion unlock
  if (tier.promotePts != null && next.points >= tier.promotePts && next.tier < TIERS.length - 1) {
    next.unlockedTier = Math.max(next.unlockedTier, next.tier + 1);
  }

  next.stats.played += 1;
  if (won) next.stats.won += 1; else next.stats.lost += 1;
  if (avgNum > next.stats.bestAvg) next.stats.bestAvg = avgNum;

  next.history.unshift({
    date: now,
    season: next.season,
    tier: tier.index,
    event: up.label,
    eventMeta: up.eventMeta,
    opponent: up.pro.name,
    oppNick: up.pro.nick,
    oppFlag: up.pro.country,
    oppLevel: up.pro.level,
    won: !!won,
    score: `${legs[0]}–${legs[1]}`,
    avg: avgNum,
    ptsEarned,
    ...(matchId != null && { match: matchId }),
  });
  if (next.history.length > 50) next.history.length = 50;
  return next;
}

// The live Order of Merit ranking table: all 30 AI pros + the player, sorted by points desc.
export function orderOfMerit(career, playerName = 'You', playerFlag = '') {
  const rows = PROS.map(p => ({
    id: p.id,
    name: p.name,
    nick: p.nick,
    flag: p.country,
    level: p.level,
    points: career?.proPoints?.[p.id] ?? p.basePts,
    isYou: false,
  }));
  rows.push({
    id: 'YOU',
    name: playerName,
    nick: tierByIndex(career?.tier ?? 0).name,
    flag: playerFlag,
    level: null,
    points: career?.points ?? 0,
    isYou: true,
  });
  rows.sort((a, b) => b.points - a.points || (b.isYou ? 1 : 0) - (a.isYou ? 1 : 0));
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

// ---------- keeping a career across reloads, devices and signing in ----------
// A career carries `saved`: when it was last saved (Date.now(), stamped by the Career screen).
// A reset leaves no career to stamp, so it is noted in settings.careerResets {playerId: when}.

// The career before the last recorded match, kept in the store ('careerUndo') so that undoing the
// winning dart still puts it back after a reload. Kept as {matchId, playerId, prev, after}: after is
// the career as saved with that match, and it is only put back while the career is still that one
// (not moved on since, on another device for one).
export function careerUndoKeep(store) {
  const KEY = 'careerUndo';
  const find = matchId => {
    const snap = store.get(KEY, null);
    return snap && snap.matchId === matchId ? snap : null;
  };
  return {
    record(matchId, playerId, prev, after) { store.set(KEY, { matchId, playerId, prev, after }); },
    find,
    // The career to put back, or null; once taken it is gone.
    take(matchId, current) {
      const snap = find(matchId);
      if (!snap || !current || current.saved !== snap.after?.saved) return null;
      store.set(KEY, null);
      return snap.prev;
    },
    // The career `was` is `now`: its player has a new number (moveCareers). If it is the one kept here, both copies
    // go with it, so that the match can still be undone.
    moved(was, now) {
      const snap = store.get(KEY, null);
      // (one that was at the new number already is another one, and theirs is gone)
      if (!snap || !was || was.saved !== snap.after?.saved || !now?.moved || now.saved !== 0 || (was.id ?? now.id) !== now.id) return;
      const to = { id: now.id, playerId: now.playerId, saved: 0 };
      store.set(KEY, { ...snap, playerId: now.playerId, prev: { ...snap.prev, ...to }, after: { ...snap.after, ...to } });
    },
    clear() { store.set(KEY, null); },
  };
}

// The careers of two copies of the settings (this device's and the server's) put together: for each
// player the one saved last (a career from before `saved` counts as never; a tie keeps mine), resets
// kept by their latest time, and a career saved before (or as) its player's reset is gone.
// One of mine that has moved to this number (moveCareers; saved 0 without the mark: moved by a version up to 2.12) gives
// way to another one there, however new it is; if it is the one that stays, it is the player's own from here on.
// (Players not numbered yet, id < 0, are this device's alone: the server's copy never has a say on them.)
const drawn = career => JSON.stringify((career.fixtures ?? []).map(f => f.proId));
// Whether theirs is a copy of mine: by the id. Careers from before they had one: by the season's opponents, or by its last
// result being in mine too (a season on). One with no result yet counts as a copy: nothing is lost with it.
const sameCareer = (mine, theirs) => (mine.id != null || theirs.id != null ? mine.id === theirs.id
  : drawn(mine) === drawn(theirs) || !theirs.history?.length || !!mine.history?.some(h => h.date === theirs.history[0].date));
export function mergeCareers(mine, theirs) {
  const careerResets = numbered(theirs?.careerResets);
  for (const [pid, at] of Object.entries(mine?.careerResets ?? {})) careerResets[pid] = Math.max(at, careerResets[pid] ?? 0);
  const careers = {};
  const a = mine?.careers ?? {}, b = numbered(theirs?.careers);
  for (const pid of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const reset = careerResets[pid] ?? -1, left = c => (c && (c.saved ?? 0) > reset ? c : null);
    // (what was reset at this number was not the one that has moved to it)
    const x = a[pid]?.moved ? { ...a[pid], saved: Math.max(a[pid].saved ?? 0, reset + 1) } : left(a[pid]), y = left(b[pid]);
    const pick = !y ? x : !x || ((x.moved || x.saved === 0) && !sameCareer(x, y)) ? y : (y.saved ?? 0) > (x.saved ?? 0) ? y : x;
    if (!pick) continue;
    const { moved, ...career } = pick;
    careers[pid] = career;
  }
  return { careers, careerResets };
}

// The entries of a careers or careerResets map for players the server has numbered (no id below 0), and
// the rest: those of players still waiting for a number, which are never sent (sync.js).
export const numbered = map => Object.fromEntries(Object.entries(map ?? {}).filter(([pid]) => +pid >= 0));
export const unnumbered = map => Object.fromEntries(Object.entries(map ?? {}).filter(([pid]) => +pid < 0));

// Players the server has now numbered (remapped: [[old id, new id]]): their careers go to the new
// number. Where the account already has a career at that number it is kept, and the old one (a
// guest's, say) is dropped. A moved career counts as saved never (saved 0) and is marked as moved, so a career
// the account has on the server wins over it when they meet, though it was played on before that (mergeCareers); with
// none there it carries over. One from before careers had an id gets one, to know its own copy by once it has been sent.
// Gives back the same map when nothing moved.
export function moveCareers(careers, remapped) {
  if (!careers) return careers;
  let next = careers;
  for (const [old, id] of remapped) {
    if (!next[old]) continue;
    if (next === careers) next = { ...careers };
    if (!next[id]) next[id] = { ...next[old], id: next[old].id ?? careerId(), playerId: id, saved: 0, moved: true };
    delete next[old];
  }
  return next;
}

// Remapped guest player IDs (old < 0): drop their local reset timestamps so they don't linger
// after sign-in, without touching the signed-in account's own careerResets or active career.
// Gives back the same map when nothing changed.
export function dropUnnumberedResets(careerResets, remapped) {
  if (!careerResets) return careerResets;
  let next = careerResets;
  for (const [old] of remapped) {
    if (!(+old < 0) || !(old in next)) continue;
    if (next === careerResets) next = { ...careerResets };
    delete next[old];
  }
  return next;
}
