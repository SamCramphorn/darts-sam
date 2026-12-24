// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Computer players ("bots"): how good each level is, and how one throws.
//
// A bot throws the way a person does: it picks a bed to aim at, and the dart
// lands somewhere near the middle of it. How near is the level's skill, given
// as a spread in mm (the standard deviation of where its darts land, the same
// in every direction). Where the dart lands is scored like any other dart, so
// a bot's darts show on the board and count in the game as a player's would.
//
// A level has two spreads, because its two published figures are set apart:
//   spread  for scoring, tuned to give the level's `average` (three-dart
//           average over a leg of 501, double out)
//   finish  for finishing, tuned to give its `checkout` rate (the share of
//           darts thrown at a double that hit it)
// What counts as finishing is the game's to say. In X01 it is the dart that
// would win the leg and the single that leaves its double, so a level takes as
// much care setting a double up as throwing at it. (With that single thrown as
// a scoring dart, the lower levels went bust on most visits once they were on
// a finish, and had to score well above their average to make up for it.)
// The averages rise evenly from 18 at level 1 to 110 at level 15, and the
// checkout rates from 8% (about 1 in 12) to 80%. The spreads are worked out
// from those by tools/bot_levels.mjs: change the targets there, run it, and
// paste what it prints here.
//
// Which bed to aim at is the game's business: a game that bots can play has a
// bot(state, skill, random) of its own (see engine.js), which calls throwAt().
import { scoreAt, SEGMENTS } from './board.js';

//                      level, average, checkout, spread, finish
export const LEVELS = [
  [1, 18, 0.08, 107.1, 26.8],
  [2, 25, 0.13, 73.5, 19.8],
  [3, 31, 0.18, 51, 15.8],
  [4, 38, 0.23, 31.4, 13],
  [5, 44, 0.29, 24.1, 10.6],
  [6, 51, 0.34, 19.3, 9.1],
  [7, 57, 0.39, 16.9, 7.8],
  [8, 64, 0.44, 14.4, 6.9],
  [9, 71, 0.49, 12.7, 6.1],
  [10, 77, 0.54, 11.4, 5.4],
  [11, 84, 0.59, 10, 4.8],
  [12, 90, 0.65, 9.1, 4.3],
  [13, 97, 0.70, 7.9, 3.8],
  [14, 103, 0.75, 7, 3.5],
  [15, 110, 0.80, 6.2, 3.1],
].map(([level, average, checkout, spread, finish]) => ({ level, average, checkout, spread, finish }));

// The skill of level n (1 to LEVELS.length); anything else is taken as the nearest there is.
export const botLevel = n => LEVELS[Math.min(LEVELS.length, Math.max(1, Math.round(n) || 1)) - 1];

// The level to suggest to someone whose own three-dart average in X01 is `average`: the first
// one that averages as much or more, so a game to reach for and never a walkover (40 gets the
// level that averages 44, not the one on 38). Better than every level gets the top one.
export const levelFor = average => LEVELS.find(l => l.average >= average) ?? LEVELS.at(-1);

// The middle of a bed {seg, mult}, in mm from the bull (+y up): where a player
// aims for it. A single is its big outer half, between the treble and the
// double; the 25 ring has no middle of its own, so that is the bull.
const AIM = { 1: 134.5, 2: 166, 3: 103 };
export function aimPoint({ seg, mult, part }) {
  if (seg === 25) return [0, 0];
  const a = SEGMENTS.indexOf(seg) * 18 * Math.PI / 180;
  const radius = mult === 1 && part === 'in' ? 75 : AIM[mult];
  return [radius * Math.sin(a), radius * Math.cos(a)];
}

// The outside of the doubles, and how far out the app's picture of the board
// (the numbers and the surround) can show a dart: both in mm from the bull.
const EDGE = 170, SEEN = 215;

// One dart aimed at `bed` by a thrower whose darts land `spread` mm around
// where they aim: {seg, mult, x, y}, as a tap on the board gives.
// random: a function giving numbers from 0 up to 1 (a seeded one, for tests).
export function throwAt(bed, spread, random = Math.random) {
  const [ax, ay] = aimPoint(bed);
  const far = spread * Math.sqrt(-2 * Math.log(1 - random())), turn = 2 * Math.PI * random();
  let x = ax + far * Math.cos(turn), y = ay + far * Math.sin(turn);
  // A dart that misses the board is brought in to land among the numbers round
  // it, where it can be seen to miss: the further off it was going, the nearer
  // to SEEN, and never past it. It is a miss either way. (The lowest levels
  // miss the board with a lot of their darts, some by a long way.)
  const out = Math.hypot(x, y);
  if (out > EDGE) {
    const room = SEEN - EDGE, pull = (EDGE + room * (1 - Math.exp((EDGE - out) / room))) / out;
    x *= pull;
    y *= pull;
  }
  x = +x.toFixed(1);
  y = +y.toFixed(1);
  return { ...scoreAt(x, y), x, y };
}
