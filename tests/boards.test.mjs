// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// How a board is named and described (web/boards.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEAR_DEFAULT, boardName, boardState, dayStart, mergeLocalWear, physicalWedge,
  rotationAdviceText, rotationOffset, suggestRotation, wearRingSvg, wearSummary,
} from '../web/boards.js';

const b = (id, more = {}) => ({ id, brand: null, model: null, bought: null, notes: null, up: null, down: 0, created: id.charCodeAt(0), ...more });

test('a board is called by its brand and model, or by its place in the list', () => {
  const all = [b('a', { brand: 'Winmau', model: 'Blade 6' }), b('b'), b('c', { model: 'Pro' }), b('d')];
  assert.deepEqual(all.map(x => boardName(x, all)), ['Winmau Blade 6', 'Board 2', 'Pro', 'Board 4']);
});

test('two boards that read the same are told apart by the year bought, then by number', () => {
  const all = [b('a', { brand: 'Winmau', bought: 2020 }), b('b', { brand: 'Winmau', bought: 2024 }), b('c', { brand: 'Winmau', bought: 2024 })];
  assert.deepEqual(all.map(x => boardName(x, all)), ['Winmau (2020)', 'Winmau (2024)', 'Winmau (2024, 2)']);
  const plain = [b('a', { brand: 'Target' }), b('b', { brand: 'target' })];
  assert.deepEqual(plain.map(x => boardName(x, plain)), ['Target', 'target (2)']);
});

test('what a board is doing: on the wall, taken down, played on until, or not up yet', () => {
  const day = ts => `d${ts}`;
  assert.equal(boardState(b('a', { up: 5, down: null }), day), 'On the wall · up since d5');
  assert.equal(boardState(b('a', { up: null, down: null }), day), 'On the wall');
  assert.equal(boardState(b('a', { up: 5, down: 9 }), day), 'Taken down · d5 to d9');
  assert.equal(boardState(b('a', { up: null, down: 9 }), day), 'Played on until d9');
  assert.equal(boardState(b('a'), day), 'Not put up yet');
});

test('a date picked is the start of that day here', () => {
  const t = dayStart('2026-03-03');
  const d = new Date(t);
  assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()], [2026, 2, 3, 0, 0]);
  assert.equal(dayStart(''), null);
});

test('physicalWedge and rotationOffset track physical sectors across clockwise and anticlockwise turns', () => {
  assert.equal(rotationOffset([]), 0);
  assert.equal(rotationOffset([{ at: 10, steps: 2 }, { at: 20, steps: -4 }]), 18);
  assert.equal(physicalWedge(20, 0), 0);
  assert.equal(physicalWedge(20, 2), 18);  // after +2 cw, physical 18 sits under 20
  assert.equal(physicalWedge(18, 2), 0);   // physical 0 moved clockwise to 18
  assert.equal(physicalWedge(25, 0), -1);  // bull is not a wedge
});

test('suggestRotation picks the freshest black bed and shortest direction', () => {
  // Fresh board with worn 20 bed (physical 0): ties broken by shortest distance (2 wedges), cw before ccw (12 -> 20)
  const w1 = new Array(20).fill(0);
  w1[0] = 1600;
  const s1 = suggestRotation(w1, 0);
  assert.equal(s1.physical, 18);
  assert.equal(s1.currentSeg, 12);
  assert.equal(s1.dir, 'cw');
  assert.equal(s1.wedgesToTurn, 2);
  assert.equal(s1.steps, 2);
  assert.match(rotationAdviceText(s1), /Turn 2 wedges clockwise.*12 → 20/);

  // Only physical 2 (currently at 18) is fresh: shortest turn is 2 wedges anticlockwise
  const w2 = new Array(20).fill(1500);
  w2[2] = 10;
  const s2 = suggestRotation(w2, 0);
  assert.equal(s2.physical, 2);
  assert.equal(s2.currentSeg, 18);
  assert.equal(s2.dir, 'ccw');
  assert.equal(s2.wedgesToTurn, 2);
  assert.equal(s2.steps, -2);
  assert.match(rotationAdviceText(s2), /Turn 2 wedges anticlockwise.*18 → 20/);
});

test('mergeLocalWear combines server wear with pending throws and resets since on local rotation', () => {
  const board = b('a', { rotations: [{ at: 2000, steps: 2 }], wear_limit: 1000 });
  const server = {
    board: 'a', offset: 0,
    wedges: [1500, ...new Array(19).fill(0)],
    since: [1500, ...new Array(19).fill(0)],
    total: 1500, since_total: 1500, last_rotated: null, rotations: 0, wear_limit: 1000,
  };
  const merged = mergeLocalWear(board, server, [
    { seg: 20, mult: 3, src: 'cam', ts: 3000 },
    { seg: 20, mult: 1, src: 'bot', ts: 3100 },
  ]);
  assert.equal(merged.offset, 2);
  assert.equal(merged.wedges[0], 1500);
  assert.equal(merged.wedges[18], 1);
  assert.equal(merged.since[0], 0);
  assert.equal(merged.since[18], 1);
  assert.equal(merged.since_total, 1);

  const summary = wearSummary(board, merged);
  assert.equal(summary.due, false);
  assert.equal(summary.hottestSince, 1);
  assert.equal(summary.limit, 1000);
  const svg = wearRingSvg(summary);
  assert.ok(svg.includes('<svg') && (svg.match(/<path /g) ?? []).length === 20);
  assert.equal(WEAR_DEFAULT, 1500);
});
