// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Zombie Siege (Arcade Mode — full-screen real-time / turn-based wave defence).
// Pure deterministic engine (zero DOM): solo or 2-4 player co-op.
// Mechanics:
//   - Continuous real-time movement via {t:'tick', dt} (or classic Turn-based)
//   - Streak (per-player): consecutive hits build score mult (1x..3x), 5 hits = +1 AP
//   - Headshot: Treble deals 2x crit (6 base dmg) with distinct cue
//   - Explosive Barrel: periodic hazard on a free segment; blasts neighbouring lanes
//   - Extraction mode (Day 3 / Day 5) or Endless; hit either Bull when chopper arrives to win
import { rng } from '../board.js';
import { fmtNum, localeFor, t } from '../i18n.js';

// Balance version stamped on new games. Older games replay with their own table (cfgOf),
// so a saved run keeps its outcome when the numbers are tuned.
export const CURRENT_RULES = 4; // was 3: rules 4 counts every siege's days in waves (syncDay) and has a slower real-time pace (RT_3). Rules 3: same Daily waves for all (fixedWaves)
const MAX_ZOMBIES = 6;
const MAX_ITEMS = 4;
const DAY_TIMES = ['Morning', 'Midday', 'Evening', 'Midnight'];

// The real-time numbers (rt*, clearSec) come from a simulation, not from people playing: a Normal siege lasts about
// 6 to 9 minutes in it, where rules 3 gave 3 to 4. Have two people play one before calling them settled.
const RT = { rtMinSec: 9, rtSecDrop: 0.2, rtSlope: 0.025, rtEsc: 0.02, clearSec: 5 };
const DIFFS = {
  casual: {
    label: 'Casual', startHp: 7, maxHp: 9, baseStep: 14, ...RT, rtBase: 2.0, rtWaveSec: 16, runnerMult: 1.5,
    looterW: 5, tankW: 6, runnerW: 8, bossW: 12, bossSeq: 2, escWave: 14, spawnDiv: 6,
  },
  normal: {
    label: 'Normal', startHp: 5, maxHp: 8, baseStep: 20, /* was 18 */ ...RT, rtBase: 2.5, rtWaveSec: 15, runnerMult: 1.75,
    looterW: 3, tankW: 4, runnerW: 5, bossW: 8, bossSeq: 2, escWave: 8, /* was 10 */ spawnDiv: 5,
  },
  hardcore: {
    label: 'Hardcore', startHp: 3, maxHp: 6, baseStep: 22, ...RT, rtBase: 3.3, rtWaveSec: 13, runnerMult: 2.0,
    looterW: 2, tankW: 3, runnerW: 3, bossW: 6, bossSeq: 3, escWave: 8, spawnDiv: 4,
  },
};

// What rules 1 to 3 had where they differ from the table above.
const RT_3 = { rtMinSec: 5.5, rtSecDrop: 0.18, rtSlope: 0.04, rtEsc: 0.03, clearSec: 1.2 };
const RULES_3 = {
  casual: { ...DIFFS.casual, ...RT_3, rtBase: 2.8, rtWaveSec: 11 },
  normal: { ...DIFFS.normal, ...RT_3, rtBase: 3.8, rtWaveSec: 9.5 },
  hardcore: { ...DIFFS.hardcore, ...RT_3, rtBase: 5.0, rtWaveSec: 8 },
};
const RULES_1 = { ...RULES_3, normal: { ...RULES_3.normal, baseStep: 18, escWave: 10 } };

const TYPE_WEIGHTS = [
  ['walker', 45],
  ['runner', 20],
  ['tank', 20],
  ['looter', 15],
];

const ITEM_WEIGHTS = [
  ['medkit', 25],
  ['ap', 30],
  ['freeze', 20],
  ['barricade', 25],
];

// Short names for the hint, translated where they are shown.
const ITEM_SHORT = {
  medkit: () => t('HP'), ap: () => t('AP'), freeze: () => t('ICE'), barricade: () => t('GATE'),
};

function cfgOf(opts) {
  const diff = Object.hasOwn(DIFFS, opts?.diff) ? opts.diff : 'normal';
  const rules = opts?.rules ?? 1;
  return (rules < 2 ? RULES_1 : rules < 4 ? RULES_3 : DIFFS)[diff];
}
const isRealtime = opts => (opts?.pace ?? 'realtime') === 'realtime';
const isVersus = opts => (opts?.mode ?? 'versus') === 'versus';
const extractDayOf = opts => (opts?.goal === 'extract3' ? 4 : opts?.goal === 'extract5' ? 6 : 0);
const speedMultOf = (w, cfg) => +(1 + (w - 1) * cfg.rtSlope + Math.max(0, w - cfg.escWave) * cfg.rtEsc).toFixed(2);
const waveInterval = (w, cfg) => +Math.max(cfg.rtMinSec, cfg.rtWaveSec - (w - 1) * cfg.rtSecDrop).toFixed(2);
export const waveGap = s => waveInterval(s.wave, cfgOf(s.opts));  // the whole wait the next-wave bar fills over
const streakMult = n => (n >= 10 ? 3 : n >= 6 ? 2 : n >= 3 ? 1.5 : 1);

function rankPlayers(s) {
  return s.players.map((name, i) => ({
    i, name,
    kills: s.kills[i] ?? 0,
    headshots: s.headshots[i] ?? 0,
    dmg: s.dmg[i] ?? 0,
    bestStreak: s.bestStreak[i] ?? 0,
  })).sort((a, b) =>
    (b.kills - a.kills) || (b.headshots - a.headshots) || (b.dmg - a.dmg) || (b.bestStreak - a.bestStreak) || (a.i - b.i));
}

function resolveWinner(s) {
  if (s.players.length <= 1 || !isVersus(s.opts)) return -1;
  const ranked = rankPlayers(s);
  const a = ranked[0], b = ranked[1];
  if (a.kills === b.kills && a.headshots === b.headshots && a.dmg === b.dmg) return -1;
  return a.i;
}

function mix32(...ints) {
  let h = 0x811c9dc5;
  for (const raw of ints) {
    let k = (raw | 0) >>> 0;
    k = Math.imul(k, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  h ^= ints.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function occupiedSegments(s) {
  const used = new Set();
  for (const z of s.zombies) {
    if (z.type === 'boss') {
      for (const seg of z.seq) used.add(seg);
    } else {
      used.add(z.seg);
    }
  }
  for (const it of s.items) used.add(it.seg);
  if (s.barrel) used.add(s.barrel.seg);
  return used;
}

// From rules 3 a wave is dealt without looking at the street, so how someone plays never changes who comes next: each
// zombie has dice of its own, and a number or lane in use is passed over for the next in an order fixed beforehand.
// (Only a street already full still turns zombies away.)
const fixedWaves = s => (s.opts?.rules ?? 1) >= 3;
function firstFree(all, used, count, rand) {
  const order = [];
  while (all.length) order.push(all.splice(Math.floor(rand() * all.length), 1)[0]);
  return order.filter(n => !used.has(n)).slice(0, count);
}

function pickFreeSegments(s, count, rand) {
  const used = occupiedSegments(s);
  if (fixedWaves(s)) {
    const segs = firstFree(Array.from({ length: 20 }, (_, i) => i + 1), used, count, rand);
    return segs.length < count ? null : segs;
  }
  const free = [];
  for (let seg = 1; seg <= 20; seg++) if (!used.has(seg)) free.push(seg);
  if (free.length < count) return null;
  const picked = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.floor(rand() * free.length);
    picked.push(free.splice(idx, 1)[0]);
  }
  return picked;
}

function pickFreeLane(s, rand) {
  const used = new Set(s.zombies.map(z => z.lane));
  if (fixedWaves(s)) {
    const [lane] = firstFree(Array.from({ length: MAX_ZOMBIES }, (_, i) => i), used, 1, rand);
    if (lane != null) return lane;
  }
  const free = [];
  for (let lane = 0; lane < MAX_ZOMBIES; lane++) if (!used.has(lane)) free.push(lane);
  if (!free.length) return Math.floor(rand() * MAX_ZOMBIES);
  return free[Math.floor(rand() * free.length)];
}

function pickWeighted(pool, rand) {
  const total = pool.reduce((sum, [, w]) => sum + w, 0);
  let roll = rand() * total;
  for (const [val, w] of pool) {
    roll -= w;
    if (roll < 0) return val;
  }
  return pool[pool.length - 1][0];
}

function syncDay(s) {
  // Before rules 4 a turn-based day went by rounds, and with 3 or 4 players nobody lived to see the helicopter.
  const byWave = isRealtime(s.opts) || (s.opts?.rules ?? 1) >= 4;
  const idx = Math.max(1, (byWave ? s.wave : s.round) ?? 1);
  s.day = 1 + Math.floor((idx - 1) / 4);
  s.dayTime = DAY_TIMES[(idx - 1) % 4];
  const needDay = extractDayOf(s.opts);
  if (needDay && !s.chopper && s.day >= needDay) {
    s.chopper = true;
    s.advanceEvents.push({ type: 'chopper-arrived', day: s.day });
  }
}

function maybeSpawnBarrel(s, w, waveRng) {
  if (s.barrel || w < 2) return;
  // Spawn an explosive barrel roughly every 3rd wave (or 35% chance from wave 2+)
  if (w % 3 !== 0 && waveRng() >= 0.35) return;
  const seed = (s.opts?.seed ?? 1) >>> 0;
  const bRng = rng(mix32(seed, 0x4241524c, w));
  const segs = pickFreeSegments(s, 1, bRng);
  if (!segs) return;
  const lane = 1 + Math.floor(bRng() * (MAX_ZOMBIES - 2)); // central lanes 1..4 for blast reach
  const y = 32 + Math.floor(bRng() * 30);
  s.barrel = { id: s.nextId++, seg: segs[0], lane, y };
}

function spawnWave(s) {
  const cfg = cfgOf(s.opts);
  const w = s.wave;
  const seed = (s.opts?.seed ?? 1) >>> 0;
  const waveRng = rng(mix32(seed, 0x57415645, w));

  const count = 1
    + Math.floor((w - 1) / cfg.spawnDiv)
    + (s.dayTime === 'Midnight' && w >= 4 ? 1 : 0)
    + Math.max(0, Math.floor((w - cfg.escWave) / 5));

  const escHp = w > cfg.escWave ? Math.floor((w - cfg.escWave) / 2) : 0;
  const escSpeed = w > cfg.escWave ? 1 + (w - cfg.escWave) * 0.025 : 1;
  const rtMult = speedMultOf(w, cfg);
  s.speedMult = rtMult;

  const unlocked = TYPE_WEIGHTS.filter(([type]) => {
    if (type === 'walker') return true;
    if (type === 'looter') return w >= cfg.looterW;
    if (type === 'tank') return w >= cfg.tankW;
    if (type === 'runner') return w >= cfg.runnerW;
    return false;
  });

  // Before rules 3 a boss still up kept the next one away, and shifted every roll after it.
  const hasBoss = () => !fixedWaves(s) && s.zombies.some(z => z.type === 'boss');

  for (let spawnIdx = 0; spawnIdx < count; spawnIdx++) {
    if (s.zombies.length >= MAX_ZOMBIES) break;
    const segRng = rng(mix32(seed, 0x53454753, w, spawnIdx));
    const kindRng = fixedWaves(s) ? rng(mix32(seed, 0x4b494e44, w, spawnIdx)) : waveRng;

    let type;
    if (spawnIdx === 0 && w >= cfg.bossW && !hasBoss()) {
      const bossChance = s.dayTime === 'Midnight' ? 0.35 : 0.12;
      if (kindRng() < bossChance) type = 'boss';
    }
    if (!type) type = pickWeighted(unlocked, kindRng);

    const lane = pickFreeLane(s, kindRng);
    if (type === 'boss') {
      const seq = pickFreeSegments(s, cfg.bossSeq, segRng);
      if (!seq) continue;
      s.zombies.push({
        id: s.nextId++,
        type: 'boss',
        seg: seq[0],
        seq,
        prog: 0,
        hp: cfg.bossSeq,
        maxHp: cfg.bossSeq,
        y: 0,
        lane,
        speed: +(cfg.baseStep * 0.65 * escSpeed).toFixed(2),
        rtSpeed: +(cfg.rtBase * 0.6 * rtMult).toFixed(2),
        breachDmg: 3,
        wave: w,
        spawnIdx,
      });
    } else {
      const segs = pickFreeSegments(s, 1, segRng);
      if (!segs) continue;
      let hp = 1;
      let speed = cfg.baseStep * escSpeed;
      let rtSpeed = cfg.rtBase * rtMult;
      let breachDmg = 1;
      if (type === 'walker') {
        hp = 1 + Math.floor(w / 4) + escHp;
      } else if (type === 'looter') {
        hp = 1 + Math.floor(escHp / 3);
        speed = cfg.baseStep * cfg.runnerMult * escSpeed;
        rtSpeed = cfg.rtBase * cfg.runnerMult * rtMult;
      } else if (type === 'tank') {
        hp = 4 + Math.floor(w / 4) + escHp * 2;
        speed = cfg.baseStep * 0.85 * escSpeed;
        rtSpeed = cfg.rtBase * 0.8 * rtMult;
        breachDmg = 2;
      } else if (type === 'runner') {
        hp = 1 + Math.floor(escHp / 2);
        speed = cfg.baseStep * cfg.runnerMult * escSpeed;
        rtSpeed = cfg.rtBase * cfg.runnerMult * rtMult;
      }
      s.zombies.push({
        id: s.nextId++,
        type,
        seg: segs[0],
        hp,
        maxHp: hp,
        y: 0,
        lane,
        speed: +speed.toFixed(2),
        rtSpeed: +rtSpeed.toFixed(2),
        breachDmg,
        wave: w,
        spawnIdx,
      });
    }
  }

  maybeSpawnBarrel(s, w, fixedWaves(s) ? rng(mix32(seed, 0x4241524d, w)) : waveRng);
}

function maybeDropItem(s, z) {
  const guaranteed = z.type === 'looter' || z.type === 'boss';
  if (!guaranteed && s.items.length >= MAX_ITEMS) return;
  const seed = (s.opts?.seed ?? 1) >>> 0;
  const dropRng = rng(mix32(seed, 0x44524f50, z.wave, z.spawnIdx));
  if (!guaranteed && dropRng() >= 0.35) return;

  const itemType = pickWeighted(ITEM_WEIGHTS, dropRng);
  let replaced = null;
  if (s.items.length >= MAX_ITEMS) {
    replaced = s.items.shift();
  }
  const segs = pickFreeSegments(s, 1, dropRng);
  if (!segs) {
    if (replaced) s.items.unshift(replaced);
    return;
  }
  const item = { id: s.nextId++, type: itemType, seg: segs[0] };
  s.items.push(item);
  s.lastEvents.push({ type: 'item-drop', item: itemType, seg: item.seg, replaced: replaced?.type ?? null });
}

function registerHit(s, p) {
  s.hits[p] = (s.hits[p] ?? 0) + 1;
  s.streak[p] = (s.streak[p] ?? 0) + 1;
  if (s.streak[p] > (s.bestStreak[p] ?? 0)) s.bestStreak[p] = s.streak[p];
  if (s.streak[p] % 5 === 0 && s.ap < 9) {
    s.ap = Math.min(9, s.ap + 1);
    s.lastEvents.push({ type: 'streak-ap', streak: s.streak[p], player: p });
  }
}

function resetStreak(s, p) {
  s.streak[p] = 0;
}

function killZombie(s, z, playerIdx, headshot = false) {
  const idx = s.zombies.indexOf(z);
  if (idx >= 0) s.zombies.splice(idx, 1);
  s.kills[playerIdx] = (s.kills[playerIdx] ?? 0) + 1;
  const basePts = z.type === 'boss' ? 150 : z.maxHp * 10;
  const pts = Math.round(basePts * streakMult(s.streak[playerIdx] ?? 0));
  s.score += pts;
  s.lastEvents.push({
    type: 'kill', id: z.id, zombieType: z.type, lane: z.lane, y: z.y,
    seg: z.type === 'boss' ? z.seq[z.seq.length - 1] : z.seg, points: pts, headshot,
  });
  maybeDropItem(s, z);
  const { clearSec } = cfgOf(s.opts);
  if (isRealtime(s.opts) && s.zombies.length === 0 && s.nextWaveIn > clearSec) {
    s.nextWaveIn = clearSec;
    s.score += 15;
    s.lastEvents.push({ type: 'speed-clear', points: 15 });
  }
}

function hitBossStep(s, boss, mult, playerIdx) {
  boss.prog += 1;
  boss.hp = Math.max(0, boss.seq.length - boss.prog);
  boss.seg = boss.seq[Math.min(boss.prog, boss.seq.length - 1)];
  const headshot = mult === 3;
  if (headshot) s.headshots[playerIdx] = (s.headshots[playerIdx] ?? 0) + 1;
  const stepPts = Math.round((headshot ? 20 : 5) * streakMult(s.streak[playerIdx] ?? 0));
  s.score += stepPts;
  s.dmg[playerIdx] = (s.dmg[playerIdx] ?? 0) + 1;
  s.lastEvents.push({
    type: 'hit', id: boss.id, zombieType: 'boss', lane: boss.lane, y: boss.y,
    seg: boss.seq[boss.prog - 1], mult, dmg: 1, crit: headshot, headshot,
  });
  if (boss.prog >= boss.seq.length) {
    killZombie(s, boss, playerIdx, headshot);
  }
}

function hitRegular(s, z, dmg, seg, mult, playerIdx, usedAp, headshot = false) {
  const actual = Math.min(z.hp, dmg);
  z.hp -= actual;
  s.dmg[playerIdx] = (s.dmg[playerIdx] ?? 0) + actual;
  if (headshot) s.headshots[playerIdx] = (s.headshots[playerIdx] ?? 0) + 1;
  s.score += Math.round(actual * 2 * streakMult(s.streak[playerIdx] ?? 0));
  s.lastEvents.push({
    type: 'hit', id: z.id, zombieType: z.type, lane: z.lane, y: z.y, seg, mult, dmg: actual,
    crit: usedAp || isFrozen(s) || headshot, headshot,
  });
  if (z.hp <= 0) {
    killZombie(s, z, playerIdx, headshot);
  }
}

function activeSeg(z) {
  return z.type === 'boss' ? z.seq[z.prog] : z.seg;
}

function remainingHp(z) {
  return z.type === 'boss' ? z.seq.length - z.prog : z.hp;
}

function isFrozen(s) {
  return isRealtime(s.opts) ? s.freezeSec > 0 : s.freeze > 0;
}

function closestZombie(zombies) {
  if (!zombies.length) return null;
  return zombies.slice().sort((a, b) =>
    (b.y - a.y) || (remainingHp(b) - remainingHp(a)) || (activeSeg(a) - activeSeg(b))
  )[0];
}

function itemUsable(s, itemType, cfg) {
  if (itemType === 'medkit') return s.hp < cfg.maxHp;
  if (itemType === 'ap') return s.ap < 9;
  if (itemType === 'freeze') return isRealtime(s.opts) ? s.freezeSec < 18 : s.freeze < 3;
  if (itemType === 'barricade') return s.barricade < 12;
  return false;
}

function useItem(s, item, mult, cfg, p) {
  if (!itemUsable(s, item.type, cfg)) {
    // Capped item hit is neutral: not consumed, does not reset streak.
    s.lastEvents.push({ type: 'item-noop', item: item.type, seg: item.seg });
    return;
  }
  const idx = s.items.indexOf(item);
  if (idx >= 0) s.items.splice(idx, 1);
  let val = 0;
  if (item.type === 'medkit') {
    val = Math.min(cfg.maxHp - s.hp, 1 * mult);
    s.hp += val;
  } else if (item.type === 'ap') {
    val = Math.min(9 - s.ap, 2 * mult);
    s.ap += val;
  } else if (item.type === 'freeze') {
    if (isRealtime(s.opts)) {
      val = Math.min(18 - s.freezeSec, 6 * mult);
      s.freezeSec = +(s.freezeSec + val).toFixed(2);
      s.freeze = Math.ceil(s.freezeSec / 6);
    } else {
      val = Math.min(3 - s.freeze, 1 * mult);
      s.freeze += val;
    }
  } else if (item.type === 'barricade') {
    val = Math.min(12 - s.barricade, 3 * mult);
    s.barricade += val;
  }
  registerHit(s, p);
  s.lastEvents.push({ type: 'item-use', item: item.type, seg: item.seg, mult, val });
}

function detonateBarrel(s, barrel, p) {
  s.barrel = null;
  const dmg = 5 * (isFrozen(s) ? 2 : 1);
  const victims = s.zombies.filter(z => Math.abs(z.lane - barrel.lane) <= 1);
  registerHit(s, p);
  s.lastEvents.push({ type: 'barrel-blast', lane: barrel.lane, y: barrel.y, seg: barrel.seg, targets: victims.length, dmg });
  for (const z of victims.slice()) {
    if (!s.zombies.includes(z)) continue;
    if (z.type === 'boss') hitBossStep(s, z, 2, p);
    else hitRegular(s, z, dmg, barrel.seg, 2, p, false, false);
  }
}

function cloneBattlefield(s) {
  return {
    wave: s.wave,
    day: s.day,
    dayTime: s.dayTime,
    hp: s.hp,
    barricade: s.barricade,
    freeze: s.freeze,
    score: s.score,
    chopper: s.chopper,
    speedMult: s.speedMult,
    zombies: s.zombies.map(z => ({ ...z, ...(z.seq ? { seq: z.seq.slice() } : {}) })),
    items: s.items.map(it => ({ ...it })),
    barrel: s.barrel ? { ...s.barrel } : null,
  };
}

function cloneForTick(s) {
  return {
    ...s,
    kills: s.kills.slice(),
    dmg: s.dmg.slice(),
    shots: s.shots.slice(),
    hits: s.hits.slice(),
    headshots: s.headshots.slice(),
    streak: s.streak.slice(),
    bestStreak: s.bestStreak.slice(),
    zombies: s.zombies.map(z => ({ ...z, ...(z.seq ? { seq: z.seq.slice() } : {}) })),
    items: s.items.map(it => ({ ...it })),
    barrel: s.barrel ? { ...s.barrel } : null,
    lastEvents: (s.lastEvents ?? []).slice(),
    advanceEvents: (s.advanceEvents ?? []).slice(),
  };
}

function advanceRealtime(s, dtSec) {
  if (!isRealtime(s.opts) || s.winner != null || !(dtSec > 0)) return false;
  const cfg = cfgOf(s.opts);
  let rem = Math.min(60, dtSec);
  let significant = false;
  const events = [];

  while (rem > 1e-6 && s.winner == null) {
    const step = Math.min(0.25, rem);
    rem -= step;
    s.clock = +(s.clock + step).toFixed(3);

    if (s.freezeSec > 0) {
      s.freezeSec = Math.max(0, +(s.freezeSec - step).toFixed(3));
      s.freeze = Math.ceil(s.freezeSec / 6);
      continue;
    }

    const survivors = [];
    for (const z of s.zombies) {
      z.y = +(z.y + z.rtSpeed * step).toFixed(2);
      if (z.type === 'looter' && z.y >= 50 && s.items.length > 0) {
        const stolen = s.items.shift();
        events.push({ type: 'steal', id: z.id, item: stolen.type, lane: z.lane, y: z.y });
        significant = true;
        continue;
      }
      if (z.y >= 100) {
        let dmg = z.breachDmg;
        const blocked = Math.min(s.barricade, dmg);
        s.barricade -= blocked;
        dmg -= blocked;
        s.hp = Math.max(0, s.hp - dmg);
        events.push({ type: 'breach', id: z.id, zombieType: z.type, lane: z.lane, dmg, blocked });
        significant = true;
        continue;
      }
      survivors.push(z);
    }
    s.zombies = survivors;

    if (s.hp <= 0) {
      s.winner = resolveWinner(s);
      events.push({ type: 'game-over', score: s.score, wave: s.wave });
      significant = true;
      break;
    }

    s.nextWaveIn = +(s.nextWaveIn - step).toFixed(3);
    if (s.nextWaveIn <= 0) {
      s.wave += 1;
      s.score += 25;
      const hadChopper = s.chopper;
      syncDay(s);
      if (!hadChopper && s.chopper) events.push({ type: 'chopper-arrived', day: s.day });
      spawnWave(s);
      s.nextWaveIn = waveInterval(s.wave, cfg);
      events.push({ type: 'wave-advance', wave: s.wave, day: s.day, dayTime: s.dayTime, frozen: false });
      significant = true;
    }
  }

  if (events.length) s.advanceEvents = events;
  return significant;
}

export default {
  id: 'zombies',
  kind: 'arcade',
  coop: true,
  seeded: true,
  showTotal: false,
  ownSfx: true,
  silentDarts: true,
  minPlayers: 1,
  maxPlayers: 4,
  name: 'Zombie Siege',
  blurb: 'Hold the safehouse against real-time waves of zombies — solo, co-op, or Most Kills.',
  options: [
    {
      key: 'run',
      label: 'Run',
      default: 'random',
      choices: [['random', 'Random'], ['daily', 'Daily']],
      brief: v => v === 'daily' ? t('Daily') : t('Random'),
      help: v => v === 'daily'
        ? t('Same enemy wave schedule today for the same settings and player count.')
        : t('A new wave schedule each game.'),
    },
    {
      key: 'mode',
      label: 'Format',
      default: 'versus',
      choices: [['versus', 'Most Kills'], ['coop', 'Co-op Team']],
      brief: v => (v === 'coop' ? t('Co-op') : t('Most Kills')),
      help: v => (v === 'coop'
        ? t('Work together to survive as long as possible for the highest shared score.')
        : t('With 2–4 players, defend the same street and compete to wipe out the most zombies.')),
    },
    {
      key: 'pace',
      label: 'Pace',
      default: 'realtime',
      choices: [['realtime', 'Real-time'], ['turn', 'Turn-based']],
      brief: v => (v === 'turn' ? t('Turn-based') : t('Real-time')),
      help: v => (v === 'turn'
        ? t('Zombies only advance at the end of each 3-dart visit.')
        : t('Zombies move toward the safehouse in real time while you throw, speeding up each wave.')),
    },
    {
      key: 'diff',
      label: 'Difficulty',
      default: 'normal',
      choices: [['casual', 'Casual'], ['normal', 'Normal'], ['hardcore', 'Hardcore']],
      brief: v => t(DIFFS[v]?.label ?? 'Normal'),
      help: v => {
        if (v === 'casual') return t('Start with 7 safehouse HP, slower zombies, and later elite waves.');
        if (v === 'hardcore') return t('Start with 3 safehouse HP, fast zombies, and 3-number Abomination bosses.');
        return t('Start with 5 safehouse HP with balanced wave speed and enemy unlocks.');
      },
    },
    {
      key: 'goal',
      label: 'Mission',
      default: 'endless',
      choices: [['endless', 'Endless'], ['extract3', '3-Day Extract'], ['extract5', '5-Day Extract']],
      brief: v => (v === 'extract3' ? t('3-Day Extract') : v === 'extract5' ? t('5-Day Extract') : t('Endless')),
      help: v => {
        if (v === 'extract3') return t('Survive 3 full days, then hit either Bull to board the rescue chopper and win.');
        if (v === 'extract5') return t('Survive 5 full days, then hit either Bull to board the rescue chopper and win.');
        return t('Survive as many waves as possible for the highest team score.');
      },
    },
  ],

  realtime: opts => isRealtime(opts),

  initOpts(opts) {
    const stamped = opts?.rules == null ? { rules: CURRENT_RULES } : {};
    // Capture the local calendar day once so a replay after midnight stays identical.
    if (opts?.run === 'daily' && opts.seed == null) {
      const now = new Date();
      stamped.seed = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
    }
    return stamped;
  },

  init(playerCount, opts) {
    const cfg = cfgOf(opts);
    return {
      rules: opts?.rules ?? 1,  // unstamped: from before there were versions, as cfgOf reads it
      started: false,
      wave: 1,
      day: 1,
      dayTime: DAY_TIMES[0],
      hp: cfg.startHp,
      maxHp: cfg.maxHp,
      barricade: 0,
      ap: 0,
      freeze: 0,
      freezeSec: 0,
      clock: 0,
      speedMult: 1,
      nextWaveIn: waveInterval(1, cfg),
      score: 0,
      chopper: false,
      extracted: false,
      barrel: null,
      kills: Array(playerCount).fill(0),
      dmg: Array(playerCount).fill(0),
      shots: Array(playerCount).fill(0),
      hits: Array(playerCount).fill(0),
      headshots: Array(playerCount).fill(0),
      streak: Array(playerCount).fill(0),
      bestStreak: Array(playerCount).fill(0),
      zombies: [],
      items: [],
      nextId: 1,
      lastEvents: [],
      advanceEvents: [],
      preAdvance: null,
    };
  },

  tick(s, dtSec) {
    s.advanceEvents = [];  // a quiet tick must not show the last breach or wave again
    return advanceRealtime(s, dtSec);
  },

  previewTick(s, dtSec) {
    const copy = cloneForTick(s);
    const significant = advanceRealtime(copy, dtSec);
    return { state: copy, significant };
  },

  turnStart(s) {
    if (!s.started) {
      s.started = true;
      syncDay(s);
      spawnWave(s);
      return;
    }

    if (isRealtime(s.opts)) return;

    s.preAdvance = { ...cloneBattlefield(s), advanceEvents: [] };
    s.advanceEvents = [];
    const wasFrozen = s.freeze > 0;
    if (wasFrozen) {
      s.freeze -= 1;
    } else {
      const survivors = [];
      for (const z of s.zombies) {
        z.y = +(z.y + z.speed).toFixed(2);
        if (z.type === 'looter' && z.y >= 50 && s.items.length > 0) {
          const stolen = s.items.shift();
          s.advanceEvents.push({ type: 'steal', id: z.id, item: stolen.type, lane: z.lane, y: z.y });
          continue;
        }
        if (z.y >= 100) {
          let rem = z.breachDmg;
          const blocked = Math.min(s.barricade, rem);
          s.barricade -= blocked;
          rem -= blocked;
          s.hp = Math.max(0, s.hp - rem);
          s.advanceEvents.push({ type: 'breach', id: z.id, zombieType: z.type, lane: z.lane, dmg: rem, blocked });
          continue;
        }
        survivors.push(z);
      }
      s.zombies = survivors;
    }

    if (s.hp <= 0) {
      s.winner = resolveWinner(s);
      s.advanceEvents.push({ type: 'game-over', score: s.score, wave: s.wave });
      return;
    }

    s.wave += 1;
    s.score += 25;
    syncDay(s);
    spawnWave(s);
    s.advanceEvents.push({ type: 'wave-advance', wave: s.wave, day: s.day, dayTime: s.dayTime, frozen: wasFrozen });
  },

  dart(s, d) {
    s.preAdvance = null;
    s.lastEvents = [];
    const cfg = cfgOf(s.opts);
    const p = s.current;
    const frozenNow = isFrozen(s);
    s.shots[p] = (s.shots[p] ?? 0) + 1;

    if (!d.mult || !d.seg) {
      resetStreak(s, p);
      s.lastEvents.push({ type: 'miss', seg: 0 });
      return;
    }

    // Extraction chopper waiting: either Bull (25 or 50) boards the chopper and wins!
    if (s.chopper && d.seg === 25) {
      registerHit(s, p);
      s.extracted = true;
      s.score += 500;
      s.winner = resolveWinner(s);
      s.lastEvents.push({ type: 'extracted', score: s.score, day: s.day, wave: s.wave });
      return;
    }

    // Inner Bull (50): Grenade — hits every active zombie (2 dmg * freeze) & advances Boss by 1. No AP consumed.
    if (d.seg === 25 && d.mult === 2) {
      const dmg = 2 * (frozenNow ? 2 : 1);
      const targets = s.zombies.slice();
      if (!targets.length) {
        resetStreak(s, p);
        s.lastEvents.push({ type: 'miss', seg: 25 });
        return;
      }
      registerHit(s, p);
      s.lastEvents.push({ type: 'bull-grenade', targets: targets.length, dmg });
      for (const z of targets) {
        if (!s.zombies.includes(z)) continue;
        if (z.type === 'boss') hitBossStep(s, z, 2, p);
        else hitRegular(s, z, dmg, 25, 2, p, false, false);
      }
      return;
    }

    // Outer Bull (25): Snap Shot — 2 * AP * Freeze to closest zombie (or advances Boss by 1). Consumes AP if active.
    if (d.seg === 25 && d.mult === 1) {
      const target = closestZombie(s.zombies);
      if (!target) {
        resetStreak(s, p);
        s.lastEvents.push({ type: 'miss', seg: 25 });
        return;
      }
      const usedAp = s.ap > 0;
      if (usedAp) s.ap -= 1;
      registerHit(s, p);
      const dmg = 2 * (usedAp ? 3 : 1) * (frozenNow ? 2 : 1);
      s.lastEvents.push({ type: 'bull-snap', id: target.id, seg: activeSeg(target), lane: target.lane, y: target.y, dmg });
      if (target.type === 'boss') hitBossStep(s, target, 1, p);
      else hitRegular(s, target, dmg, activeSeg(target), 1, p, usedAp, false);
      return;
    }

    // Explosive barrel on the street!
    if (s.barrel && s.barrel.seg === d.seg) {
      detonateBarrel(s, s.barrel, p);
      return;
    }

    // Boss active sequence number
    const boss = s.zombies.find(z => z.type === 'boss' && z.seq[z.prog] === d.seg);
    if (boss) {
      registerHit(s, p);
      hitBossStep(s, boss, d.mult, p);
      return;
    }

    // Regular zombie segment — Treble = Headshot (2x crit -> 6 base dmg!)
    const z = s.zombies.find(e => e.type !== 'boss' && e.seg === d.seg);
    if (z) {
      const usedAp = s.ap > 0;
      if (usedAp) s.ap -= 1;
      const headshot = d.mult === 3;
      const baseDmg = headshot ? 6 : d.mult;
      const dmg = baseDmg * (usedAp ? 3 : 1) * (frozenNow ? 2 : 1);
      registerHit(s, p);
      hitRegular(s, z, dmg, d.seg, d.mult, p, usedAp, headshot);
      return;
    }

    // Backpack item segment (capped item is neutral — does not reset streak)
    const item = s.items.find(it => it.seg === d.seg);
    if (item) {
      useItem(s, item, d.mult, cfg, p);
      return;
    }

    resetStreak(s, p);
    s.lastEvents.push({ type: 'miss', seg: d.seg });
  },

  pullPreview(before, after) {
    if (isRealtime(after.opts) || !after.preAdvance) return null;
    return { ...cloneBattlefield(after.preAdvance), advanceEvents: [], preAdvance: null };
  },

  highlights(s) {
    if (s.winner != null) return [];
    const out = [];
    const rtMode = isRealtime(s.opts);
    for (const z of s.zombies) {
      if (z.type === 'boss') {
        out.push({ seg: z.seq[z.prog], tone: 'boss' });
      } else {
        const urgent = rtMode
          ? (z.y >= 72 || (z.type === 'looter' && s.items.length > 0 && z.y >= 32))
          : (z.y + z.speed >= 100 || (z.type === 'looter' && s.items.length > 0 && z.y + z.speed >= 50));
        out.push({ seg: z.seg, tone: urgent ? 'urgent' : 'enemy' });
      }
    }
    if (s.barrel) out.push({ seg: s.barrel.seg, tone: 'barrel' });
    const cfg = cfgOf(s.opts);
    for (const it of s.items) {
      if (itemUsable(s, it.type, cfg)) out.push({ seg: it.seg, tone: 'item' });
    }
    if (s.chopper) out.push({ seg: 25, tone: 'bull' });
    return out;
  },

  summary(s, i) {
    const stand = { wave: s.wave, hp: s.hp, max: s.maxHp };
    if (s.players.length === 1) {
      return { big: s.score, small: t('Wave {wave} · {hp}/{max} HP · {kills} kills', { ...stand, kills: s.kills[i] ?? 0 }) };
    }
    return { big: s.kills[i] ?? 0, small: t('Wave {wave} · {hp}/{max} HP · Team {score}', { ...stand, score: s.score }) };
  },

  hint(s) {
    if (s.chopper) return t('CHOPPER READY! Hit 25 or Bull to Extract & Win!');
    const aims = s.zombies.slice().sort((a, b) => b.y - a.y).slice(0, 4).map(z => String(activeSeg(z)));
    const parts = [];
    if (aims.length) parts.push(t('Aim for {targets}', { targets: new Intl.ListFormat(localeFor(), { type: 'disjunction' }).format(aims) }));
    if (s.barrel) parts.push(t('Barrel: {seg}', { seg: s.barrel.seg }));
    if (s.items.length) parts.push(t('Items: {items}', { items: s.items.map(it => `${it.seg} ${ITEM_SHORT[it.type]()}`).join(', ') }));
    parts.push(t('25 Snap · Bull Grenade'));
    return parts.join(' · ');
  },

  result(s) {
    if (s.winner == null) return null;
    if (s.players.length > 1 && isVersus(s.opts)) {
      const ranked = rankPlayers(s);
      if (s.winner >= 0) {
        const w = ranked.find(r => r.i === s.winner) ?? ranked[0];
        return t('{name} wins Most Kills! ({kills} kills) · Wave {wave}', { name: w.name, kills: w.kills, wave: s.wave });
      }
      return t('Draw! ({kills} kills each) · Wave {wave}', { kills: ranked[0].kills, wave: s.wave });
    }
    const prefix = s.extracted
      ? t('Extracted on Day {day} (Wave {wave})', { day: s.day, wave: s.wave })
      : t('Survived to Day {day} (Wave {wave})', { day: s.day, wave: s.wave });
    const base = `${prefix} · ${t('Score {score}', { score: fmtNum(s.score) })}`;
    if (s.players.length <= 1) return base;
    const top = rankPlayers(s)[0];
    return `${base} · ${t('Top: {name} ({kills} kills)', { name: top.name, kills: top.kills })}`;
  },
};
