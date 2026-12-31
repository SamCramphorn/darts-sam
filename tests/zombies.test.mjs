// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compute, gameById, newMatch } from '../web/engine.js';
import { isFinished, statsCsv } from '../web/stats.js';
import { matchBody, matchSheet } from '../web/sync.js';

const D = (seg, mult = 1, ts = 1000) => ({ t: 'dart', seg, mult, ts });
const NEXT = { t: 'next', ts: 2000 };
const MISS3 = [D(0, 0), D(0, 0), D(0, 0)];

function make(players = ['Sam'], opts = { diff: 'normal', pace: 'turn', seed: 12345 }, log = []) {
  const m = newMatch('zombies', players, { pace: 'turn', ...opts });
  m.log = log;
  return m;
}

test('newMatch stamps rules and seed via initOpts without mutating on replay', () => {
  const m = newMatch('zombies', ['Sam'], { diff: 'normal' });
  assert.equal(m.opts.rules, 4);
  assert.equal(typeof m.opts.seed, 'number');
  const s1 = compute(m);
  const s2 = compute(m);
  assert.deepEqual(s1.zombies, s2.zombies);
  assert.equal(s1.wave, 1);
  assert.equal(s1.day, 1);
  assert.equal(s1.dayTime, 'Morning');
  assert.equal(gameById('zombies').result(s1), null);
});

test('undo across dart 3 wave advance and across game over restores exact prior state', () => {
  const m = make(['Sam'], { diff: 'hardcore', seed: 99 });
  let s = compute(m);
  assert.equal(s.wave, 1);
  // Throw 2 misses (still wave 1)
  m.log.push(D(0, 0), D(0, 0));
  const beforeDart3 = compute(m);
  assert.equal(beforeDart3.wave, 1);
  assert.equal(beforeDart3.zombies[0].y, 0);

  // Throw dart 3 -> wave 2 and zombies advance
  m.log.push(D(0, 0));
  const afterDart3 = compute(m);
  assert.equal(afterDart3.wave, 2);
  assert.ok(afterDart3.zombies[0].y > 0);

  // Undo dart 3 -> exact pre-advance state
  m.log.pop();
  assert.deepEqual(compute(m).zombies, beforeDart3.zombies);
  assert.equal(compute(m).wave, 1);

  // Play to game over, then undo the fatal dart
  while (compute(m).winner == null && m.log.length < 200) m.log.push(D(0, 0));
  const over = compute(m);
  assert.equal(over.winner, -1);
  assert.match(gameById('zombies').result(over), /Survived to Day \d+ \(Wave \d+\) · Score/);
  m.log.pop();
  const undone = compute(m);
  assert.equal(undone.winner, null);
  assert.ok(undone.hp > 0);
  assert.equal(gameById('zombies').result(undone), null);
});

test('before rules 4 a co-op day goes by rounds: every player gets the same phase per round', () => {
  const m = make(['Sam', 'Alex', 'Jo'], { diff: 'casual', seed: 7, rules: 3 });
  // Visit 1 (Sam, round 1): Morning
  assert.equal(compute(m).dayTime, 'Morning');
  // Visit 2 (Alex, round 1): still Morning
  m.log.push(...MISS3);
  let s = compute(m);
  assert.equal(s.current, 1);
  assert.equal(s.round, 1);
  assert.equal(s.dayTime, 'Morning');
  // Visit 3 (Jo, round 1): still Morning
  m.log.push(...MISS3);
  s = compute(m);
  assert.equal(s.current, 2);
  assert.equal(s.round, 1);
  assert.equal(s.dayTime, 'Morning');
  // Visit 4 (Sam, round 2): Midday
  m.log.push(...MISS3);
  s = compute(m);
  assert.equal(s.current, 0);
  assert.equal(s.round, 2);
  assert.equal(s.dayTime, 'Midday');
});

test('turn-based, the days go by waves, so the helicopter comes as soon for four players as for one', () => {
  for (const names of [['A'], ['A', 'B', 'C', 'D']]) {
    const m = make(names, { diff: 'casual', pace: 'turn', goal: 'extract3', seed: 7 });
    for (let i = 0; i < 200 && !compute(m).chopper && compute(m).winner == null; i++) {
      const z = [...compute(m).zombies].sort((a, b) => b.y - a.y)[0];
      m.log.push(z ? D(z.seq ? z.seq[z.prog] : z.seg, 3) : D(0, 0));
    }
    const s = compute(m);
    assert.deepEqual([s.chopper, s.day, s.dayTime, s.wave], [true, 4, 'Morning', 13], `${names.length} players`);
  }
});

test('direct hit kills zombie, awards score, and never collides numbers across zombies & items', () => {
  const m = make(['Sam'], { diff: 'normal', seed: 101 });
  let s = compute(m);
  const z0 = s.zombies[0];
  m.log.push(D(z0.seg, 3));
  s = compute(m);
  assert.equal(s.kills[0], 1);
  assert.ok(s.score >= z0.maxHp * 10 + z0.maxHp * 2);
  assert.ok(s.zombies.every(z => z.id !== z0.id));

  // Verify zero segment collisions over 15 waves
  for (let w = 0; w < 15; w++) {
    const cur = compute(m);
    if (cur.winner != null) break;
    const used = [];
    for (const z of cur.zombies) {
      if (z.type === 'boss') used.push(...z.seq);
      else used.push(z.seg);
    }
    for (const it of cur.items) used.push(it.seg);
    assert.equal(new Set(used).size, used.length, 'no segment collisions');
    assert.ok(cur.zombies.length <= 6);
    assert.ok(cur.items.length <= 4);
    const target = cur.zombies[0];
    if (target) {
      const seg = target.type === 'boss' ? target.seq[target.prog] : target.seg;
      m.log.push(D(seg, 3), D(25, 2), D(0, 0));
    } else {
      m.log.push(...MISS3);
    }
  }
});

test('bull specials: 25 Snap Shot hits closest zombie; Bull Grenade damages all and advances boss', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', seed: 1 }),
  };
  s.started = true;
  s.zombies = [
    { id: 1, type: 'tank', seg: 10, hp: 5, maxHp: 5, y: 20, lane: 0, speed: 15, breachDmg: 2, wave: 4, spawnIdx: 0 },
    { id: 2, type: 'walker', seg: 5, hp: 4, maxHp: 4, y: 70, lane: 1, speed: 18, breachDmg: 1, wave: 4, spawnIdx: 1 },
    { id: 3, type: 'boss', seg: 14, seq: [14, 6], prog: 0, hp: 2, maxHp: 2, y: 10, lane: 2, speed: 12, breachDmg: 3, wave: 8, spawnIdx: 0 },
  ];

  // Outer bull (25): hits closest (id 2 at y=70) for 2 dmg
  game.dart(s, D(25, 1));
  assert.equal(s.zombies.find(z => z.id === 2).hp, 2);
  assert.equal(s.zombies.find(z => z.id === 1).hp, 5);
  assert.equal(s.zombies.find(z => z.id === 3).prog, 0);

  // Inner bull (50): damages tank (5->3), kills walker (2->0), advances boss (0->1)
  game.dart(s, D(25, 2));
  assert.equal(s.zombies.find(z => z.id === 1).hp, 3);
  assert.equal(s.zombies.find(z => z.id === 2), undefined);
  assert.equal(s.zombies.find(z => z.id === 3).prog, 1);
  assert.equal(s.zombies.find(z => z.id === 3).seg, 6);
});

test('boss sequence requires active number in order; hitting other zombies does not reset boss', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'hardcore', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'hardcore', seed: 1 }),
  };
  s.started = true;
  s.zombies = [
    { id: 1, type: 'boss', seg: 19, seq: [19, 7, 3], prog: 0, hp: 3, maxHp: 3, y: 10, lane: 0, speed: 14, breachDmg: 3, wave: 6, spawnIdx: 0 },
    { id: 2, type: 'walker', seg: 20, hp: 2, maxHp: 2, y: 20, lane: 1, speed: 22, breachDmg: 1, wave: 6, spawnIdx: 1 },
  ];

  // Out-of-order boss number is a dry miss
  game.dart(s, D(7, 1));
  assert.equal(s.zombies[0].prog, 0);
  // First sequence number advances prog
  game.dart(s, D(19, 1));
  assert.equal(s.zombies[0].prog, 1);
  // Hitting another zombie does not reset boss
  game.dart(s, D(20, 2));
  assert.equal(s.zombies.length, 1);
  assert.equal(s.zombies[0].prog, 1);
  // Finish sequence -> boss killed + guaranteed drop
  game.dart(s, D(7, 3));
  game.dart(s, D(3, 1));
  assert.equal(s.zombies.length, 0);
  assert.equal(s.kills[0], 2);
  assert.ok(s.items.length >= 1, 'boss guarantees item drop');
});

test('safe backpack items are not consumed when already at cap; full backpack replaced by guaranteed drops only', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', seed: 1 }),
  };
  s.started = true;
  s.hp = s.maxHp; // full HP
  s.items = [{ id: 10, type: 'medkit', seg: 12 }];

  // Hit medkit while at max HP -> safe no-op, not consumed
  game.dart(s, D(12, 1));
  assert.equal(s.items.length, 1);
  assert.equal(s.lastEvents[0].type, 'item-noop');

  // Take damage, then double medkit restores +2 and consumes item
  s.hp = 5;
  game.dart(s, D(12, 2));
  assert.equal(s.hp, 7);
  assert.equal(s.items.length, 0);
  assert.equal(s.lastEvents[0].type, 'item-use');

  // Full 4 slots + guaranteed looter kill replaces oldest item
  s.nextId = 100;
  s.items = [
    { id: 1, type: 'medkit', seg: 1 },
    { id: 2, type: 'ap', seg: 2 },
    { id: 3, type: 'freeze', seg: 3 },
    { id: 4, type: 'barricade', seg: 4 },
  ];
  s.zombies = [{ id: 5, type: 'looter', seg: 20, hp: 1, maxHp: 1, y: 10, lane: 0, speed: 30, breachDmg: 1, wave: 3, spawnIdx: 0 }];
  game.dart(s, D(20, 1));
  assert.equal(s.items.length, 4);
  assert.ok(s.items.every(it => it.id !== 1), 'oldest item replaced by guaranteed looter drop');
});

test('looter steals oldest item at y>=50, or marches to breach when backpack is empty', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', seed: 1 }),
  };
  s.started = true;
  s.items = [{ id: 1, type: 'medkit', seg: 11 }, { id: 2, type: 'ap', seg: 12 }];
  s.zombies = [{ id: 3, type: 'looter', seg: 15, hp: 1, maxHp: 1, y: 40, lane: 0, speed: 30, breachDmg: 1, wave: 3, spawnIdx: 0 }];

  game.turnStart(s);
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].id, 2);
  assert.ok(s.advanceEvents.some(e => e.type === 'steal' && e.item === 'medkit'));

  // Empty backpack: looter keeps marching past 50% and breaches at 100%
  s.items = [];
  s.zombies = [{ id: 4, type: 'looter', seg: 16, hp: 1, maxHp: 1, y: 40, lane: 0, speed: 35, breachDmg: 1, wave: 4, spawnIdx: 0 }];
  game.turnStart(s);
  const looter = s.zombies.find(z => z.id === 4);
  assert.ok(looter && looter.y === 75, 'looter keeps marching when backpack is empty');
  const hpBefore = s.hp;
  game.turnStart(s);
  assert.equal(s.hp, hpBefore - 1, 'looter deals 1 breach damage at y>=100');
});

test('End turn (NEXT) pads misses cleanly and co-op finished sheet works with isFinished and CSV', () => {
  const m = make(['Sam', 'Alex'], { diff: 'hardcore', seed: 11 });
  m.id = 'z-csv';
  m.playerIds = [1, 2];
  m.seq = 1;
  m.log.push(D(0, 0), NEXT);
  const afterNext = compute(m);
  assert.equal(afterNext.wave, 2);
  assert.equal(afterNext.throws.length, 3);

  while (compute(m).winner == null && m.log.length < 150) m.log.push(D(0, 0));
  const body = matchBody(m);
  const sheet = { ...matchSheet(m), me: 0 };
  assert.equal(body.winner, null);
  assert.equal(body.finished, true);
  assert.equal(isFinished(sheet), true);
  assert.match(statsCsv([sheet]), /,Finished,/);
  assert.ok(gameById('zombies').hint(compute(m)).includes('Bull Grenade'));
  assert.ok(Array.isArray(gameById('zombies').highlights(compute(m))));
});

test('streak earns +1 AP every 5 hits, capped items are neutral, misses reset, and treble headshot deals 6 base dmg', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', seed: 1 }),
  };
  s.started = true;
  s.hp = s.maxHp;
  s.zombies = [
    { id: 1, type: 'tank', seg: 20, hp: 10, maxHp: 10, y: 10, lane: 1, speed: 15, breachDmg: 2, wave: 4, spawnIdx: 0 },
  ];
  s.items = [{ id: 2, type: 'medkit', seg: 12 }];

  // Treble headshot deals 6 base dmg (10 -> 4), increments streak & headshots
  game.dart(s, D(20, 3));
  assert.equal(s.zombies[0].hp, 4);
  assert.equal(s.headshots[0], 1);
  assert.equal(s.streak[0], 1);

  // Hitting a capped item is neutral: streak stays 1
  game.dart(s, D(12, 1));
  assert.equal(s.streak[0], 1);

  // 4 more hits reach streak 5 -> awards +1 AP
  for (let i = 0; i < 4; i++) {
    s.zombies = [{ id: 10 + i, type: 'tank', seg: 19, hp: 20, maxHp: 20, y: 10, lane: 1, speed: 15, breachDmg: 2, wave: 4, spawnIdx: i }];
    game.dart(s, D(19, 1));
  }
  assert.equal(s.streak[0], 5);
  assert.equal(s.ap, 1);

  // Miss resets streak to 0
  game.dart(s, D(0, 0));
  assert.equal(s.streak[0], 0);
  assert.equal(s.bestStreak[0], 5);
});

test('explosive barrel blasts neighbouring lanes and extraction chopper lets either Bull win', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', goal: 'extract3', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', goal: 'extract3', seed: 1 }),
  };
  s.started = true;
  s.barrel = { id: 50, seg: 11, lane: 2, y: 40 };
  s.zombies = [
    { id: 1, type: 'tank', seg: 5, hp: 6, maxHp: 6, y: 40, lane: 1, speed: 15, breachDmg: 2, wave: 4, spawnIdx: 0 },
    { id: 2, type: 'walker', seg: 6, hp: 4, maxHp: 4, y: 40, lane: 3, speed: 18, breachDmg: 1, wave: 4, spawnIdx: 1 },
    { id: 3, type: 'walker', seg: 7, hp: 4, maxHp: 4, y: 40, lane: 5, speed: 18, breachDmg: 1, wave: 4, spawnIdx: 2 },
  ];
  // Barrel at lane 2 hits lane 1 (6->1) and kills lane 3 (4->0), spares far lane 5
  game.dart(s, D(11, 1));
  assert.equal(s.barrel, null);
  assert.equal(s.zombies.find(z => z.id === 1).hp, 1);
  assert.equal(s.zombies.find(z => z.id === 2), undefined);
  assert.equal(s.zombies.find(z => z.id === 3).hp, 4);

  // Chopper waiting: outer bull (25) extracts & wins instead of Snap Shot
  s.chopper = true;
  const hl = game.highlights(s);
  assert.ok(hl.some(h => h.seg === 25 && h.tone === 'bull'));
  game.dart(s, D(25, 1));
  assert.equal(s.extracted, true);
  assert.equal(s.winner, -1);
  assert.match(game.result(s), /Extracted on Day/);
});

test('real-time pace moves zombies continuously via tick, ramps speed, supports freeze seconds & speed-clear', () => {
  const game = gameById('zombies');
  const m = newMatch('zombies', ['Sam'], { diff: 'normal', pace: 'realtime', seed: 77 });
  const s0 = compute(m);
  assert.equal(game.realtime(m.opts), true);
  assert.equal(s0.zombies[0].y, 0);
  assert.equal(s0.speedMult, 1);

  // previewTick must not mutate source state
  const prev = game.previewTick(s0, 3);
  assert.equal(s0.zombies[0].y, 0);
  assert.ok(prev.state.zombies[0].y > 7);
  assert.equal(prev.significant, false);

  // Logging a tick advances zombies smoothly and deterministically
  m.log.push({ t: 'tick', dt: 4, ts: 5000 });
  const s1 = compute(m);
  assert.ok(s1.zombies[0].y > 9);
  assert.equal(s1.wave, 1);

  // Killing the last zombie on screen awards speed-clear (+15) and shortens next wave timer to 5s
  const z0 = s1.zombies[0];
  m.log.push(D(z0.seg, 3, 6000));
  const sClear = compute(m);
  assert.equal(sClear.zombies.length, 0);
  assert.equal(sClear.nextWaveIn, 5);
  assert.ok(sClear.lastEvents.some(e => e.type === 'speed-clear'));

  // 5.5s tick spawns Wave 2 and ramps speedMult above 1.0x
  m.log.push({ t: 'tick', dt: 5.5, ts: 7500 });
  const s2 = compute(m);
  assert.equal(s2.wave, 2);
  assert.ok(s2.speedMult > 1);
  assert.ok(s2.zombies.length >= 1);

  // Freeze item in real-time adds 6s * mult and pauses movement + wave timer
  const sFreeze = game.previewTick(s2, 0).state;
  sFreeze.items = [{ id: 99, type: 'freeze', seg: 19 }];
  game.dart(sFreeze, D(19, 2));
  assert.equal(sFreeze.freezeSec, 12);
  const yBefore = sFreeze.zombies[0].y;
  const nextBefore = sFreeze.nextWaveIn;
  game.tick(sFreeze, 5);
  assert.equal(sFreeze.zombies[0].y, yBefore);
  assert.equal(sFreeze.nextWaveIn, nextBefore);
  assert.equal(sFreeze.freezeSec, 7);

  // Long ticks eventually breach and end the run cleanly
  for (let i = 0; i < 40; i++) m.log.push({ t: 'tick', dt: 5, ts: 10000 + i * 5000 });
  const over = compute(m);
  assert.equal(over.winner, -1);
  assert.ok(game.result(over).includes('Survived to Day'));
});

test('Most Kills (versus) mode crowns highest killer while Co-op mode keeps team result', () => {
  const m = make(['Sam', 'Alex'], { diff: 'hardcore', pace: 'turn', mode: 'versus', seed: 42 });
  m.playerIds = [1, 2];
  // Sam kills 1 zombie on visit 1, Alex misses on visit 2, then both miss until safehouse falls
  const z0 = compute(m).zombies[0];
  m.log.push(D(z0.seg, 3), D(0, 0), D(0, 0));
  assert.equal(compute(m).kills[0], 1);
  assert.equal(compute(m).current, 1);
  while (compute(m).winner == null && m.log.length < 200) m.log.push(D(0, 0));
  const fin = compute(m);
  assert.equal(fin.winner, 0, 'Sam wins with 1 kill vs Alex 0 kills');
  assert.match(gameById('zombies').result(fin), /Sam wins Most Kills! \(1 kills\)/);
  assert.equal(matchBody(m).winner, 0, 'winning player seat index saved for Most Kills');

  // Same throws in Co-op mode stay a team survival finish (winner = -1)
  const coop = make(['Sam', 'Alex'], { diff: 'hardcore', pace: 'turn', mode: 'coop', seed: 42 });
  coop.log = m.log.slice();
  const cFin = compute(coop);
  assert.equal(cFin.winner, -1);
  assert.match(gameById('zombies').result(cFin), /Top: Sam \(1 kills\)/);
});

test('pullPreview snapshots deep-copied preAdvance state in turn-based mode and isolates mutations', () => {
  const game = gameById('zombies');
  const m = make(['Sam'], { diff: 'normal', pace: 'turn', seed: 12345 });
  m.log.push(D(0, 0), D(0, 0));
  const before = compute(m);
  assert.equal(before.wave, 1);
  assert.equal(before.preAdvance, null);
  assert.equal(game.pullPreview(before, before), null);

  // Dart 3 triggers turnStart -> advances wave 1 -> wave 2 and moves zombies
  m.log.push(D(0, 0));
  const after = compute(m);
  assert.equal(after.wave, 2);
  assert.ok(after.advanceEvents.some(e => e.type === 'wave-advance'));
  assert.ok(after.preAdvance);
  assert.equal(after.preAdvance.wave, 1);
  assert.equal(after.preAdvance.zombies[0].y, 0);
  assert.ok(after.zombies[0].y > 0);

  const preview = game.pullPreview(before, after);
  assert.ok(preview);
  assert.equal(preview.wave, 1);
  assert.deepEqual(preview.advanceEvents, []);
  assert.equal(preview.preAdvance, null);
  assert.equal(preview.zombies[0].y, 0);

  // Highlights on preview reflect pre-advance targets (not Wave 2 spawns)
  const previewHl = game.highlights({ ...after, ...preview });
  const afterHl = game.highlights(after);
  assert.deepEqual(previewHl, game.highlights(before));
  assert.ok(afterHl.length >= previewHl.length);
  assert.deepEqual(game.highlights({ ...after, winner: -1 }), []);

  // Mutating returned preview or after does not corrupt after.preAdvance
  const origSeg = after.preAdvance.zombies[0].seg;
  preview.zombies[0].y = 999;
  preview.zombies[0].seg = 99;
  after.zombies[0].y = 888;
  assert.equal(after.preAdvance.zombies[0].y, 0);
  assert.equal(after.preAdvance.zombies[0].seg, origSeg);

  // Mid-visit dart clears preAdvance so pullPreview returns null
  m.log.push(D(0, 0));
  const midVisit = compute(m);
  assert.equal(midVisit.preAdvance, null);
  assert.equal(game.pullPreview(after, midVisit), null);

  // Real-time mode never populates preAdvance or pullPreview
  const rt = newMatch('zombies', ['Sam'], { diff: 'normal', pace: 'realtime', seed: 12345 });
  rt.log.push(...MISS3);
  const rtAfter = compute(rt);
  assert.equal(rtAfter.preAdvance, null);
  assert.equal(game.pullPreview(compute(newMatch('zombies', ['Sam'], { diff: 'normal', pace: 'realtime', seed: 12345 })), rtAfter), null);
});

test('preAdvance deep-copies boss seq, items, and barrel before looter steal and movement', () => {
  const game = gameById('zombies');
  const s = {
    players: ['Sam'], opts: { diff: 'normal', pace: 'turn', seed: 1 }, current: 0, round: 1,
    ...game.init(1, { diff: 'normal', pace: 'turn', seed: 1 }),
  };
  s.started = true;
  s.items = [{ id: 1, type: 'medkit', seg: 11 }];
  s.barrel = { id: 2, seg: 12, lane: 2, y: 40 };
  s.zombies = [
    { id: 3, type: 'looter', seg: 15, hp: 1, maxHp: 1, y: 40, lane: 0, speed: 30, breachDmg: 1, wave: 3, spawnIdx: 0 },
    { id: 4, type: 'boss', seg: 19, seq: [19, 7], prog: 0, hp: 2, maxHp: 2, y: 10, lane: 1, speed: 12, breachDmg: 3, wave: 8, spawnIdx: 0 },
  ];

  game.turnStart(s);
  assert.equal(s.items.length, 0, 'looter stole the item during turnStart');
  assert.equal(s.preAdvance.items.length, 1, 'preAdvance still holds the item before steal');
  assert.equal(s.preAdvance.barrel.seg, 12);

  // Mutating boss seq on post-advance state does not affect preAdvance or pullPreview
  const bossAfter = s.zombies.find(z => z.id === 4);
  bossAfter.seq.push(20);
  const preview = game.pullPreview(s, s);
  const bossPre = preview.zombies.find(z => z.id === 4);
  assert.deepEqual(bossPre.seq, [19, 7]);
  bossPre.seq.push(5);
  assert.deepEqual(s.preAdvance.zombies.find(z => z.id === 4).seq, [19, 7]);
});

test('Daily uses the local calendar date at creation, including across replay after midnight', t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 0, 9, 23, 59, 59).getTime() });
  const daily = () => make(['A', 'B'], { run: 'daily' }, MISS3);
  const m = daily();
  assert.equal(m.opts.seed, 20260109);
  const before = compute(m);
  assert.deepEqual(compute(daily()).zombies, before.zombies);
  t.mock.timers.tick(2000);
  assert.equal(daily().opts.seed, 20260110);
  assert.deepEqual(compute(m), before);
  assert.equal(make(['A'], { run: 'daily', seed: 123 }).opts.seed, 123);
});

test('a game saved under rules 1 replays with its own balance table', () => {
  const run = rules => compute(make(['A'], { diff: 'normal', ...(rules ? { rules } : {}) }, MISS3));
  const speed = s => s.zombies[0].speed;
  assert.equal(speed(run(1)), 18);
  assert.equal(speed(run()), 20);
  const unstamped = make(['A'], { diff: 'normal' }, MISS3);
  delete unstamped.opts.rules;
  assert.equal(speed(compute(unstamped)), 18);
});

test('the scoreboard and the TV say wave, health and what to aim for, and light every kind of target', () => {
  const g = gameById('zombies');
  const s = { ...compute(make()), hp: 4, wave: 6, zombies: [
    { type: 'walker', seg: 14, y: 40 }, { type: 'boss', seq: [6, 2], prog: 0, y: 10 }, { type: 'tank', seg: 13, y: 60 }] };
  assert.match(g.hint(s), /^Aim for 13, 14 or 6 ·/);
  assert.equal(g.summary(s, 0).small, 'Wave 6 · 4/8 HP · 0 kills');
  assert.equal(g.summary({ ...s, players: ['A', 'B'], kills: [1, 2] }, 1).small, `Wave 6 · 4/8 HP · Team ${s.score}`);
  const css = readFileSync(new URL('../web/cast.css', import.meta.url), 'utf8');
  for (const tone of ['enemy', 'urgent', 'boss', 'item', 'barrel', 'bull']) assert.match(css, new RegExp(`#cast-board \\.b-hl-${tone} \\{ fill`));
});

// The kinds, numbers and lanes met, wave by wave, by someone who shoots everything and by someone who only stops what is about to break in.
function dealt(seed, all, diff, rules = 4) {
  const m = make(['A'], { run: 'daily', diff, seed, rules }), met = {};
  for (let i = 0; i < 400; i++) {
    const s = compute(m);
    if (s.winner != null || s.wave > 25) break;
    met[s.wave] ??= s.zombies.filter(z => z.wave === s.wave).map(z => [z.spawnIdx, z.type]);
    const z = [...s.zombies].sort((a, b) => b.y - a.y).find(e => all || (e.type !== 'boss' && e.y + 2 * e.speed >= 100));
    m.log.push(z ? D(z.seq ? z.seq[z.prog] : z.seg, 3) : NEXT);
  }
  return met;
}
const parted = rules => {
  let days = 0;
  for (const diff of ['casual', 'normal', 'hardcore']) for (let seed = 20261201; seed <= 20261231; seed++) {
    const a = dealt(seed, true, diff, rules), b = dealt(seed, false, diff, rules);
    // (a full street turns some away, so only those both met are compared)
    if (Object.keys(a).some(w => b[w] && a[w].some(([i, type]) => b[w].some(([j, other]) => i === j && type !== other)))) days++;
  }
  return days;
};
test('Daily: everyone meets the same kinds of zombie, however they play', () => {
  assert.equal(parted(4), 0);
  assert.ok(parted(2) > 20, 'older sieges keep the waves they were played with');
});
