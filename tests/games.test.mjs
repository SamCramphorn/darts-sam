// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
import { sportProgress } from '../web/games/sportProgress.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, compute, gameById, canStart, needsMore, elapsed, pauseMatch, resumeMatch, pausedBefore, clock, timeSpent, previousVisit } from '../web/engine.js';
import { bogeyAdvice, checkout, safeTip } from '../web/games/x01.js';
import { ghostDarts, ghostDartsOn } from '../web/engine.js';
import { scoreAt, scoreTapAt, value, label, spoken, half, heatGrid, bullUp, bullFar } from '../web/board.js';
import { GAMES, LISTED_GAMES } from '../web/games/index.js';
import { targets as rcTargets } from '../web/games/rcheckout.js';
import { WARMUP_STEPS } from '../web/routine.js';

const D = (seg, mult = 1) => ({ t: 'dart', seg, mult });
const NEXT = { t: 'next' };
const play = (id, players, opts, log) => compute({ ...newMatch(id, players, opts), log });

test('ghost darts are per game, require a first throw and never invent positions', () => {
  for (const game of GAMES) assert.equal(ghostDartsOn({}, game.id), ['golf', 'curling'].includes(game.id));
  const settings = { ghostDarts: { golf: false, x01: true } };
  assert.equal(ghostDartsOn(settings, 'golf'), false);
  assert.equal(ghostDartsOn(settings, 'x01'), true);
  assert.equal(ghostDartsOn(settings, 'curling'), true);
  const hit = { ...D(1), x: 20, y: 65 };
  function count(id, log) {
    const s = play(id, ['A', 'B'], { start: 501, holes: 9, ends: 8 }, log);
    return ghostDarts(id, s, previousVisit(s)).length;
  }
  assert.equal(count('golf', [hit, NEXT]), 0);
  assert.equal(count('golf', [hit, NEXT, hit]), 1);
  assert.equal(count('golf', [hit, NEXT, hit, NEXT, hit]), 0);
  assert.equal(count('curling', Array(4).fill(hit)), 3);
  assert.equal(count('curling', Array(7).fill(hit)), 0);
  assert.equal(count('x01', [hit, D(20), NEXT, hit]), 1);
  assert.equal(count('x01', [{ t: 'visit', total: 60 }, hit]), 0);
});

test('board geometry', () => {
  assert.deepEqual(scoreAt(0, 0), { seg: 25, mult: 2 });
  assert.deepEqual(scoreAt(0, 10), { seg: 25, mult: 1 });
  assert.deepEqual(scoreAt(0, 103), { seg: 20, mult: 3 });
  assert.deepEqual(scoreAt(0, -166), { seg: 3, mult: 2 });
  assert.deepEqual(scoreAt(130, 0), { seg: 6, mult: 1 });
  assert.deepEqual(scoreAt(-130, 0), { seg: 11, mult: 1 });
  assert.deepEqual(scoreAt(0, 180), { seg: 0, mult: 0 });
});

test('tap scoring slightly widens double and treble rings only', () => {
  assert.deepEqual(scoreTapAt(0, 98), { seg: 20, mult: 3 });
  assert.deepEqual(scoreTapAt(0, 108), { seg: 20, mult: 3 });
  assert.deepEqual(scoreTapAt(0, 108.1), { seg: 20, mult: 1 });
  assert.deepEqual(scoreTapAt(0, 161), { seg: 20, mult: 2 });
  assert.deepEqual(scoreTapAt(0, 171), { seg: 20, mult: 2 });
  assert.deepEqual(scoreTapAt(0, 171.1), { seg: 0, mult: 0 });
  assert.deepEqual(scoreAt(0, 108), { seg: 20, mult: 1 });
  assert.deepEqual(scoreAt(0, 170.5), { seg: 0, mult: 0 });
});

test('x01: scoring, turns and averages', () => {
  const s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [D(20, 3), D(20, 3), D(20, 3), NEXT, D(5)]);
  assert.deepEqual(s.score, [321, 496]);
  assert.equal(s.current, 1);
  assert.equal(s.turn.length, 1);
});

test('x01: a new dart after three auto-advances without a takeout', () => {
  const s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [D(1), D(1), D(1), D(20)]);
  assert.deepEqual(s.score, [498, 481]);
});

test('x01: bust restores the score and moves straight on', () => {
  const o = { start: 301, out: 'double' };
  let s;
  const to32 = [D(20, 3), D(20, 3), D(20, 3), NEXT, D(19, 3), D(16, 2), NEXT];  // 301-180-89 = 32
  s = play('x01', ['A'], o, [...to32, D(20), D(20)]);
  assert.equal(s.score[0], 32); assert.equal(s.bust, 0);
  assert.equal(s.turnOver, false); assert.equal(s.turn.length, 0); assert.equal(s.round, 4);
  s = play('x01', ['A'], o, [...to32, D(16), D(15)]);   // leaves 1
  assert.equal(s.score[0], 32); assert.equal(s.bust, 0);
  s = play('x01', ['A'], o, [...to32, D(16), D(15), D(1)]);  // the flag clears with the next dart
  assert.equal(s.score[0], 31); assert.equal(s.bust, null);
  // With two players a bust on the first dart hands over immediately.
  s = play('x01', ['A', 'B'], { start: 101, out: 'double' }, [D(20, 3), NEXT, D(1), NEXT, D(20, 3)]);
  assert.equal(s.bust, 0); assert.equal(s.current, 1); assert.deepEqual(s.score, [41, 100]);
  s = play('x01', ['A'], o, [...to32, D(16), D(16)]);   // zero but not on a double
  assert.equal(s.winner, null); assert.equal(s.score[0], 32);
  s = play('x01', ['A'], o, [...to32, D(16, 2)]);
  assert.equal(s.winner, 0);
  s = play('x01', ['A'], { start: 301, out: 'straight' }, [...to32, D(16), D(16)]);
  assert.equal(s.winner, 0);
  // double-in: non-doubles don't count until a double opens the leg
  const di = play('x01', ['A'], { start: 301, in: 'double', out: 'double' }, [D(20, 3), D(20, 2), D(20, 3)]);
  assert.equal(di.score[0], 201);
  // master-out: finishing on a treble wins, finishing on a single busts
  const moBust = play('x01', ['A'], { start: 301, out: 'master' }, [...to32, D(16), D(16)]);
  assert.equal(moBust.winner, null);
  const moWin = play('x01', ['A'], { start: 60, out: 'master' }, [D(20, 3)]);
  assert.equal(moWin.winner, 0);
});

test('x01: checkout suggestions are valid', () => {
  for (let n = 2; n <= 170; n++) {
    const r = checkout(n, 3, true);
    if ([169, 168, 166, 165, 163, 162, 159].includes(n)) { assert.equal(r, null, `${n}`); continue; }
    assert.ok(r, `no route for ${n}`);
    assert.equal(r.reduce((t, d) => t + value(d), 0), n);
    assert.equal(r.at(-1).mult, 2);
  }
  assert.deepEqual(checkout(170, 3, true), [{ seg: 20, mult: 3 }, { seg: 20, mult: 3 }, { seg: 25, mult: 2 }]);
  assert.deepEqual(checkout(40, 1, true), [{ seg: 20, mult: 2 }]);
  assert.equal(checkout(100, 1, true), null);
});

test('x01: checkouts follow the standard chart and the darts in hand', () => {
  const route = (n, darts, dbl = true) => checkout(n, darts, dbl)?.map(label).join(' ') ?? null;
  assert.equal(route(170, 3), 'T20 T20 Bull');
  assert.equal(route(57, 3), '17 D20');
  assert.equal(route(48, 2), '16 D16');       // 57, hit a 9, two darts left
  assert.equal(route(99, 3), 'T19 10 D16');
  assert.equal(route(101, 3), 'T20 9 D16');   // three darts: no need to risk the bull
  assert.equal(route(101, 2), 'T17 Bull');    // two darts: the only way out
  assert.equal(route(61, 3), 'T15 D8');
  assert.equal(route(61, 2), 'T11 D14');      // a single 11 still leaves the bull
  assert.equal(route(50, 1), 'Bull');
  assert.equal(route(32, 1), 'D16');
  assert.equal(route(57, 1), null);
  assert.equal(route(57, 1, false), 'T19');   // straight out is worked out, not charted
  // Every two-dart and one-dart suggestion is a real finish, and nothing finishable is missed.
  const doubles = new Set([50, ...Array.from({ length: 20 }, (_, i) => 2 * i + 2)]);
  const singles = new Set([0, 25, 50]);
  for (let n = 1; n <= 20; n++) [n, 2 * n, 3 * n].forEach(v => singles.add(v));
  for (let n = 2; n <= 170; n++) {
    for (const darts of [1, 2]) {
      const r = checkout(n, darts, true);
      const possible = [...doubles].some(d => d === n || (darts === 2 && singles.has(n - d)));
      assert.equal(r != null, possible, `${n} with ${darts}`);
      if (!r) continue;
      assert.ok(r.length <= darts, `${n} with ${darts}`);
      assert.equal(r.reduce((t, d) => t + value(d), 0), n, `${n} with ${darts}`);
      assert.equal(r.at(-1).mult, 2, `${n} with ${darts}`);
    }
  }
});

test('x01: the TV scoreboard counts each finished visit once', () => {
  const x01 = gameById('x01'), o = { start: 501, out: 'double', legs: 2 };
  const s = play('x01', ['A', 'B'], o, [
    D(20, 3), D(20, 3), D(20, 3),            // A 180
    { t: 'visit', total: 140 },              // B 140, typed
    D(20, 3), D(20, 3), D(19),               // A 139
    { t: 'visit', total: 99 },               // B 99
    D(20, 3), D(20, 3),                      // A on 120, still throwing
  ]);
  assert.deepEqual(x01.tv(s, 0), { score: 62, legs: 0, sets: null, t100: 1, t140: 0, t180: 1, average: '164.6' });
  assert.deepEqual(x01.tv(s, 1), { score: 262, legs: 0, sets: null, t100: 0, t140: 1, t180: 0, average: '119.5' });
  assert.equal(x01.tvTitle(s), '501 · Best of 3');
  assert.equal(x01.tvTitle(play('x01', ['A'], { start: 301, legs: 3, sets: 2 }, [])), '301 · First to 2 sets');
  assert.equal(x01.tvTitle(play('x01', ['A', 'B'], { start: 501 }, [])), '501 · One leg');
  // a bust scores nothing, and the visit that wins the match counts although its darts are still on show
  const w = play('x01', ['A'], { start: 101, out: 'double' }, [D(20, 3), D(20), D(20), D(7, 3), D(20, 2)]);
  assert.equal(w.winner, null);
  const won = play('x01', ['A'], { start: 141, out: 'double' }, [D(20, 3), D(19, 3), D(12, 2)]);
  assert.equal(won.winner, 0);
  assert.equal(x01.tv(won, 0).t140, 1);
  assert.equal(x01.tv(w, 0).t100, 0);
});

test('cricket: for Simple mode the marks are a row for each player, and what everybody has closed is dimmed', () => {
  const { simplePanel } = gameById('cricket');
  // each row's cells as they are read out, and whether it is the thrower's
  const rows = html => [...html.matchAll(/<tr( class="cur" aria-current="true")?>(.*?)<\/tr>/g)].map(([, cur, cells]) => [!!cur,
    ...[...cells.matchAll(/<(t[hd])([^>]*)>(.*?)<\/\1>/g)].map(([, , attrs, inner]) => /aria-label="([^"]*)"/.exec(attrs)?.[1] ?? inner.replace(/<[^>]+>/g, ''))]);
  const count = (html, what) => html.split(what).length - 1;
  let s = play('cricket', ['A', 'B'], {}, [D(20, 3), D(19), D(25, 2), NEXT, D(20, 3), D(18, 3), D(18), NEXT]);
  let html = simplePanel(s, ['&lt;A', 'B'], false);
  assert.deepEqual(rows(html), [
    [false, '', '20', '19', '18', '17', '16', '15', 'Bull', 'Score'],
    [true, '&lt;A', 'closed', 'one mark', '', '', '', '', 'two marks', '0'],
    [false, 'B', 'closed', '', 'closed', '', '', '', '', '18'],
  ]);
  assert.equal(count(html, ' dead"'), 3);  // the 20s: their heading and both players' marks
  // the scores are marked as being in the TV view's bar as well, where they are
  assert.deepEqual([false, true].map(inBar => count(simplePanel(s, s.players, inBar), 'pts in-bar')), [0, 3]);
  // alone there is nobody to tell apart, and the score is the figure above
  s = play('cricket', ['A'], {}, [D(20)]);
  html = simplePanel(s, s.players, false);
  assert.deepEqual(rows(html), [[false, '20', '19', '18', '17', '16', '15', 'Bull'], [true, 'one mark', '', '', '', '', '', '']]);
});

test('cricket: marks, points and win', () => {
  let s = play('cricket', ['A', 'B'], {}, [D(20, 3), D(20, 3), D(1)]);
  assert.equal(s.marks[0][20], 3); assert.equal(s.points[0], 60);
  s = play('cricket', ['A', 'B'], {}, [D(20, 3), D(1), D(1), NEXT, D(20, 3), D(1), D(1), NEXT, D(20)]);
  assert.equal(s.points[0], 0, 'no points on a number everyone has closed');
  const all = [D(20, 3), D(19, 3), D(18, 3), NEXT, NEXT, D(17, 3), D(16, 3), D(15, 3), NEXT, NEXT, D(25, 2), D(25)];
  s = play('cricket', ['A', 'B'], {}, all);
  assert.equal(s.winner, 0);
});

test('around the clock', () => {
  let s = play('clock', ['A'], { skip: 'no' }, [D(1), D(2, 3), D(4)]);
  assert.equal(s.target[0], 3);
  assert.equal(gameById('clock').aim(s), String(s.target[0]));    // the number needed, for the caller
  assert.equal(gameById('clock').aim({ ...s, target: [25] }), 'Bull');
  s = play('clock', ['A'], { skip: 'yes' }, [D(1, 3), D(4, 2), D(6)]);
  assert.equal(s.target[0], 7);
  const log = [];
  for (let n = 1; n <= 20; n++) { log.push(D(n)); if (n % 3 === 0) log.push(NEXT); }
  log.push(D(25));
  assert.equal(play('clock', ['A'], { skip: 'no' }, log).winner, 0);
});

test('clock: doubles only (round the world)', () => {
  let s = play('clock', ['A'], { skip: 'no', hit: 'double' }, [D(1), D(1, 3), D(1, 2)]);
  assert.equal(s.target[0], 2); assert.equal(s.hits[0], 1);
  s = play('clock', ['A'], { skip: 'yes', hit: 'treble' }, [D(1, 3)]);
  assert.equal(s.target[0], 2);  // skip ignored outside 'any'
  s = play('clock', ['A'], { skip: 'no', hit: 'treble' }, [D(1, 2)]);
  assert.equal(s.target[0], 1);  // a double is not a treble
  s = play('clock', ['A'], { skip: 'no', hit: 'double' }, [D(25)]);
  assert.equal(s.target[0], 1);
});
test('clock: the bull counts on any part in every mode', () => {
  const log = [];
  for (let n = 1; n <= 20; n++) { log.push(D(n, 2)); if (n % 3 === 0) log.push(NEXT); }
  log.push(D(25));
  assert.equal(play('clock', ['A'], { skip: 'no', hit: 'double' }, log).winner, 0);
});
test('clock: a game saved before the option replays the same', () => {
  const s = play('clock', ['A'], { skip: 'yes' }, [D(1, 3)]);
  assert.equal(s.target[0], 4);
});

test('free mode: only the visit in hand is added up, and it never ends', () => {
  let s = play('free', ['A'], {}, [D(20, 3), D(20)]);
  assert.deepEqual(s.visit, [80]); assert.equal(s.turn.length, 2);
  s = play('free', ['A'], {}, [D(20, 3), D(20), D(5), D(1)]);       // a new visit starts from nothing
  assert.deepEqual(s.visit, [1]); assert.equal(s.lastVisit, null);
  assert.deepEqual(previousVisit(s).darts.map(label), ['T20', '20', '5']);
  s = play('free', ['A', 'B'], {}, [D(20, 3), D(20), D(5), D(19)]);  // each player keeps their own last visit
  assert.deepEqual(s.visit, [85, 19]); assert.equal(s.current, 1);
  assert.deepEqual(gameById('free').summary(s, 0), { big: 85, small: 'last visit · avg 85.0' });
  assert.deepEqual(gameById('free').summary(s, 1), { big: 19, small: 'this visit · avg 57.0' });
  s = play('free', ['A'], {}, Array.from({ length: 300 }, () => D(20, 3)));
  assert.equal(s.winner, null); assert.equal(s.round, 101);
  assert.deepEqual([D(20, 3), D(16, 2), D(7), D(25, 2), D(25), D(0, 0)].map(spoken),
    ['Treble 20', 'Double 16', '7', 'Bullseye', '25', 'Miss']);
});

test('free mode: the 3-dart average counts every dart, and follows undo and corrections', () => {
  const free = gameById('free'), small = (s, i, view) => free.summary(s, i, view).small;
  let s = play('free', ['A', 'B'], {}, []);
  assert.equal(small(s, 0), 'avg –');
  assert.equal(small(s, 0, { average: false }), '');
  const log = [D(20, 3), D(20), D(0, 0), D(1), D(2), NEXT, D(5)];  // B's third dart not entered counts as a miss
  s = play('free', ['A', 'B'], {}, log);
  assert.equal(small(s, 0), 'this visit · avg 63.8');    // 85 from 4 darts, one miss included
  assert.equal(small(s, 0, { average: false }), 'this visit');
  assert.equal(small(s, 1), 'last visit · avg 3.0');     // 3 from 3 darts
  assert.equal(small(play('free', ['A', 'B'], {}, log.slice(0, -1)), 0), 'last visit · avg 80.0');        // undo
  assert.equal(small(play('free', ['A', 'B'], {}, [D(20, 3), D(20, 3), ...log.slice(2)]), 0), 'this visit · avg 93.8');  // dart corrected
});

test('count up ends after the last round', () => {
  const log = [];
  for (let r = 0; r < 5; r++) log.push(D(20), D(20), D(20), NEXT, D(1), D(1), D(1), NEXT);
  const s = play('countup', ['A', 'B'], { rounds: 5 }, log);
  assert.equal(s.winner, 0);
  assert.deepEqual(s.total, [300, 15]);
});

test('undo is just dropping the last log entry', () => {
  const log = [D(20, 3), D(20, 3)];
  const a = play('x01', ['A'], { start: 501, out: 'double' }, log);
  const b = play('x01', ['A'], { start: 501, out: 'double' }, log.slice(0, -1));
  assert.equal(a.score[0], 381); assert.equal(b.score[0], 441);
});

test('throws: every dart is credited to the right player and round', () => {
  const s = play('x01', ['A', 'B'], { start: 101, out: 'double' },
    [D(20, 3), NEXT, D(20, 3), D(20, 3), { t: 'dart', seg: 1, mult: 1, x: 5, y: 60, src: 'cam', ts: 7 }, D(20, 2)]);
  assert.deepEqual(s.throws.map(t => [t.player, t.round, t.seg * t.mult, t.bust]), [
    [0, 1, 60, false], [0, 1, 0, false], [0, 1, 0, false],  // moving on early: the other two are misses
    [1, 1, 60, true], [1, 1, 60, true],  // 101 - 120 is a bust: both darts of the visit are marked
    [0, 2, 1, false], [0, 2, 40, false],
  ]);
  assert.deepEqual(s.throws[5], { player: 0, round: 2, seg: 1, mult: 1, x: 5, y: 60, src: 'cam', ts: 7, bust: false });
  assert.equal(s.winner, 0);
});

test('x01: what is left is only called at 170 or below', () => {
  const x01 = gameById('x01');
  const at = log => x01.left(play('x01', ['A', 'B'], { start: 301, out: 'double' }, log));
  assert.equal(at([]), null);                                    // 301
  assert.equal(at([D(20, 3), D(20, 3)]), null);                  // 181
  assert.equal(at([D(20, 3), D(20, 3), D(11)]), null);           // third dart moves on to B: 301
  assert.equal(at([D(20, 3), D(20, 3), D(11), NEXT]), null);     // B's turn: 301
  assert.equal(at([D(20, 3), D(20, 3), D(11), NEXT, NEXT]), 170);
});

test('next player: darts not entered count as misses, in every game', () => {
  const misses = s => s.throws.filter(t => t.src === 'miss').map(t => [t.player, t.seg, t.mult]);
  let s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [D(20), NEXT]);
  assert.deepEqual(misses(s), [[0, 0, 0], [0, 0, 0]]);
  assert.equal(s.score[0], 481); assert.equal(s.thrown[0], 3); assert.equal(s.current, 1);
  s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [NEXT]);          // nothing entered: three misses
  assert.equal(misses(s).length, 3); assert.equal(s.score[0], 501); assert.equal(s.current, 1);
  s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [D(1), D(1), D(1), NEXT]);  // a full visit adds none
  assert.equal(s.throws.length, 3); assert.equal(s.current, 1);
  s = play('cricket', ['A', 'B'], {}, [D(20, 3), NEXT]);
  assert.equal(s.throws.length, 3); assert.equal(s.marks[0][20], 3); assert.equal(s.current, 1);
  s = play('clock', ['A', 'B'], { skip: 'no' }, [D(1), NEXT]);
  assert.equal(s.thrown[0], 3); assert.equal(s.target[0], 2); assert.equal(s.current, 1);
  s = play('countup', ['A'], { rounds: 5 }, [D(20), NEXT, NEXT, NEXT, NEXT, NEXT]);
  assert.equal(s.throws.length, 15); assert.equal(s.total[0], 20); assert.equal(s.winner, 0);
  const o = { start: 121, darts: 9, inc: 1, rounds: 2 };
  s = play('c121', ['A'], o, [D(20, 3), NEXT, NEXT, NEXT]);                     // out of darts (61 can't go in one): back to the start
  assert.equal(s.throws.length, 8); assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 9 }]);
  s = play('c121', ['A'], o, [D(20, 3), D(11, 3), D(14, 2), NEXT]);             // a checkout is not padded out
  assert.equal(s.throws.length, 3); assert.equal(s.target[0], 122);
});

test('the third dart moves play on by itself', () => {
  const x = { start: 501, out: 'double' };
  let s = play('x01', ['A', 'B'], x, [D(20), D(20), D(20)]);
  assert.equal(s.current, 1); assert.equal(s.turn.length, 0); assert.equal(s.turnOver, false);
  assert.equal(s.lastVisit.player, 0); assert.equal(s.lastVisit.total, 60); assert.equal(s.lastVisit.darts.length, 3);
  assert.equal(s.lastVisit.auto, true);
  s = play('x01', ['A', 'B'], x, [D(20), D(20), D(20), NEXT]);   // pressing next out of habit skips nobody
  assert.equal(s.current, 1); assert.equal(s.throws.length, 3);
  s = play('x01', ['A', 'B'], x, [D(20), D(20), D(20), NEXT, NEXT]);  // a second press is B passing
  assert.equal(s.current, 0); assert.equal(s.round, 2); assert.equal(s.throws.length, 6);
  s = play('x01', ['A', 'B'], x, [D(20), NEXT]);                 // filled with misses: asked for, not automatic
  assert.equal(s.lastVisit.total, 20); assert.equal(s.lastVisit.auto, false);
  s = play('x01', ['A', 'B'], x, [D(20), D(20), D(20), D(5)]);   // the visit is only shown until the next dart
  assert.equal(s.lastVisit, null); assert.equal(s.score[1], 496);
  s = play('x01', ['A'], x, [D(20), D(20), D(20)]);              // solo: round two
  assert.equal(s.current, 0); assert.equal(s.round, 2);
  s = play('cricket', ['A', 'B'], {}, [D(20), D(1), D(1)]);
  assert.equal(s.current, 1);
  s = play('clock', ['A', 'B'], { skip: 'no' }, [D(1), D(2), D(9)]);
  assert.equal(s.current, 1); assert.equal(s.target[0], 3);
  s = play('countup', ['A', 'B'], { rounds: 5 }, [D(1), D(2), D(3)]);
  assert.equal(s.current, 1); assert.equal(s.total[0], 6);
  s = play('x01', ['A', 'B'], { start: 101, out: 'double' }, [D(20, 3), D(1), D(20, 2)]);  // a win stays put
  assert.equal(s.winner, 0); assert.equal(s.current, 0); assert.equal(s.turn.length, 3);
});

const V = (total, darts) => ({ t: 'visit', total, ...(darts ? { darts } : {}) });

test('x01: a visit typed in as one number', () => {
  const o = { start: 101, out: 'double' };
  let s = play('x01', ['A', 'B'], o, [V(60)]);
  assert.deepEqual(s.score, [41, 101]); assert.equal(s.current, 1);   // straight on to B
  assert.deepEqual(s.lastVisit, { player: 0, total: 60 });
  assert.equal(s.throws.length, 3);
  assert.deepEqual(s.throws.map(t => t.seg * t.mult), [60, 0, 0]);
  assert.ok(s.throws.every(t => t.src === 'visit' && t.player === 0));
  s = play('x01', ['A', 'B'], o, [V(60), V(100)]);                     // B leaves 1: bust
  assert.deepEqual(s.score, [41, 101]); assert.equal(s.bust, 1); assert.equal(s.current, 0);
  assert.ok(s.throws.slice(3).every(t => t.bust));
  s = play('x01', ['A', 'B'], o, [V(60), V(0), V(41, 2)]);             // A finishes in two darts
  assert.equal(s.winner, 0); assert.equal(s.throws.filter(t => t.player === 0).length, 5);
  assert.equal(s.thrown[0], 5);
  s = play('x01', ['A'], o, [D(20), V(60)]);                           // not in the middle of a visit
  assert.equal(s.score[0], 81); assert.equal(s.turn.length, 1);
  s = play('x01', ['A'], o, [D(20), D(20), D(20), V(41, 2)]);          // after three darts it moves on first
  assert.equal(s.winner, 0);
  const game = gameById('x01');
  s = play('x01', ['A'], { start: 301, out: 'double' }, [V(131)]);     // 170 left
  assert.equal(game.visitDarts(s, 60), null);
  assert.deepEqual(game.visitDarts(s, 170), [3]);
  s = play('x01', ['A'], { start: 301, out: 'double' }, [V(132)]);     // 169 can't be finished
  assert.deepEqual(game.visitDarts(s, 169), []);
  s = play('x01', ['A'], { start: 301, out: 'double' }, [V(180), V(81)]);  // 40 left
  assert.deepEqual(game.visitDarts(s, 40), [1, 2, 3]);
});

test('count up: typed visits', () => {
  const s = play('countup', ['A', 'B'], { rounds: 5 }, Array.from({ length: 10 }, (_, i) => V(i % 2 ? 40 : 60)));
  assert.deepEqual(s.total, [300, 200]); assert.equal(s.winner, 0);
});

test('typed visits are ignored by games that need each dart', () => {
  const s = play('cricket', ['A', 'B'], {}, [V(60)]);
  assert.equal(s.current, 0); assert.equal(s.throws.length, 0);
});

test('121 checkout: target climbs on a finish and falls back to the start', () => {
  const o = { start: 121, darts: 9, inc: 1, rounds: 10 };
  const M = D(0, 0), miss9 = Array(9).fill(M);
  const c121 = [D(20, 3), D(11, 3), D(14, 2)], c122 = [D(18, 3), D(18, 3), D(7, 2)];
  let s = play('c121', ['A'], o, [M, M, M, ...c121]);            // checked out with the sixth dart
  assert.equal(s.target[0], 122); assert.equal(s.turnOver, false);  // third dart of the visit: straight on
  assert.deepEqual(s.results[0], [{ target: 121, ok: true, darts: 6 }]);
  s = play('c121', ['A'], { ...o, start: 81 }, [D(19, 3), D(12, 2)]);  // out with a dart in hand: pull them first
  assert.equal(s.target[0], 82); assert.equal(s.turnOver, true); assert.equal(s.turn.length, 2);
  s = play('c121', ['A'], o, [...c121, ...c122]);
  assert.equal(s.target[0], 123); assert.equal(s.streak[0], 2);
  s = play('c121', ['A'], o, [...c121, ...c122, ...miss9]);      // a miss goes all the way back
  assert.equal(s.target[0], 121); assert.equal(s.left[0], 121); assert.equal(s.streak[0], 0); assert.equal(s.highest[0], 122);
  s = play('c121', ['A'], { ...o, inc: 5 }, [...c121, D(20, 3)]);
  assert.equal(s.target[0], 126); assert.equal(s.left[0], 66);
  s = play('c121', ['A'], { ...o, dec: 0 }, [...c121, ...c122, ...miss9]);     // "back to start", spelled out
  assert.equal(s.target[0], 121);
  s = play('c121', ['A'], { ...o, dec: 1 }, [...c121, ...c122, ...miss9]);     // a miss costs the chosen amount
  assert.equal(s.target[0], 122); assert.equal(s.left[0], 122); assert.equal(s.streak[0], 0);
  s = play('c121', ['A'], { ...o, dec: 1 }, [...c121, ...c122, ...miss9, ...miss9, ...miss9]);  // but never below the start
  assert.equal(s.target[0], 121); assert.equal(s.left[0], 121);
  s = play('c121', ['A'], { ...o, dec: 5 }, [...c121, ...c122, ...miss9]);     // 123 - 5 stops at 121
  assert.equal(s.target[0], 121);
  s = play('c121', ['A'], { ...o, inc: 5, dec: 2 }, [...c121, ...miss9]);
  assert.equal(s.target[0], 124);
  s = play('c121', ['A'], o, [D(20, 3), D(20), D(1), D(20, 2)]);  // 121 target checked out in 2 visits: 3-dart checkout is 40, not 121
  assert.equal(s.target[0], 122); assert.equal(s.highest[0], 40);
});

test('121 checkout: typed visits', () => {
  const o = { start: 121, darts: 9, inc: 1, rounds: 2 };
  const game = gameById('c121');
  let s = play('c121', ['A'], o, [V(60), V(61, 2)]);             // checked out with the fifth dart
  assert.deepEqual(s.results[0], [{ target: 121, ok: true, darts: 5 }]);
  assert.equal(s.highest[0], 61);
  assert.equal(s.target[0], 122); assert.equal(s.left[0], 122); assert.equal(s.used[0], 0); assert.equal(s.turnOver, false);
  s = play('c121', ['A'], o, [V(100), V(40)]);                   // 21 - 40 is a bust, as is leaving 1
  assert.equal(s.left[0], 21); assert.equal(s.bust, 0); assert.equal(s.used[0], 6);
  s = play('c121', ['A'], o, [V(100), V(20)]);
  assert.equal(s.left[0], 21); assert.equal(s.bust, 0);
  s = play('c121', ['A'], o, [V(20), V(20), V(20)]);             // out of darts: back to the start
  assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 9 }]); assert.equal(s.left[0], 121);
  s = play('c121', ['A'], o, [V(60), V(60), V(140)]);            // a bust on the last visit also ends it
  assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 9 }]); assert.equal(s.bust, 0);
  s = play('c121', ['A', 'B'], o, [V(81), V(60), V(40, 1)]);     // head-to-head: A takes out 121 to lead 1-0, both move to 122, B throws first
  assert.deepEqual(s.legs, [1, 0]); assert.deepEqual(s.left, [122, 122]); assert.deepEqual(s.target, [122, 122]); assert.equal(s.current, 1);
  s = play('c121', ['A'], o, [D(20, 3), NEXT, V(61, 2)]);        // mixed with darts tapped on the board
  assert.deepEqual(s.results[0], [{ target: 121, ok: true, darts: 5 }]);
  s = play('c121', ['A'], o, [V(81)]);
  assert.equal(game.visitDarts(s, 20), null);
  assert.deepEqual(game.visitDarts(s, 40), [1, 2, 3]);
  s = play('c121', ['A'], o, []);
  assert.deepEqual(game.visitDarts(s, 121), [3]);
});

test('121 checkout: busts, dart limit, separate scores and the end of the game', () => {
  const o = { start: 121, darts: 9, inc: 1, rounds: 2 };
  const M = D(0, 0);
  let s = play('c121', ['A'], o, [D(20, 3), D(20), D(20, 3)]);   // 121-140: bust on the third dart
  assert.equal(s.left[0], 121); assert.equal(s.bust, 0); assert.equal(s.used[0], 3);
  s = play('c121', ['A'], o, [D(20, 3), D(19, 3), D(4)]);        // zero, but not on a double
  assert.equal(s.left[0], 121); assert.equal(s.bust, 0);
  s = play('c121', ['A'], o, [M, NEXT]);                         // unthrown darts are gone
  assert.equal(s.used[0], 3);
  s = play('c121', ['A'], { ...o, darts: 3 }, [D(20, 3), D(11), D(1)]);
  assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 3 }]); assert.equal(s.left[0], 121);
  // Head-to-head: A fails to check out in 1st visit; B checks out 121 before A -> 1-0 to B, target rises to 122.
  s = play('c121', ['A', 'B'], o, [D(20, 3), D(11, 3), M, D(20, 3), D(11), D(25, 2)]);
  assert.deepEqual(s.legs, [0, 1]); assert.deepEqual(s.target, [122, 122]); assert.deepEqual(s.left, [122, 122]);
  assert.deepEqual(s.legWon, { player: 1, set: false }); assert.equal(s.current, 1); assert.equal(s.winner, null);
  // Both miss in a 2-round match (darts: 3): leg 1 is a draw (0-0, no legWon), leg 2 B checks out -> B wins 1-0.
  s = play('c121', ['A', 'B'], { ...o, darts: 3 }, [NEXT, NEXT]);
  assert.deepEqual(s.legs, [0, 0]); assert.equal(s.legWon, null); assert.equal(s.current, 1); assert.equal(s.winner, null);
  s = play('c121', ['A', 'B'], { ...o, darts: 3 }, [NEXT, NEXT, D(20, 3), D(11), D(25, 2)]);
  assert.equal(s.winner, 1); assert.deepEqual(s.legs, [0, 1]); assert.deepEqual(s.highest, [0, 121]);
  assert.match(gameById('c121').result(s), /B wins 1–0.*121/);
});

test('121 checkout: an attempt ends as soon as it cannot be finished', () => {
  const o = { start: 121, darts: 3, inc: 1, dec: 1, rounds: 5 };
  const M = D(0, 0);
  let s = play('c121', ['A'], o, [D(20, 3), D(20)]);             // 41 left with one dart: no way out
  assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 3 }]);
  // Not a bust: it is called "Can't check out", and the darts thrown still count.
  assert.equal(s.noOut, 0); assert.equal(s.bust, null); assert.equal(s.turn.length, 0); assert.equal(s.left[0], 121);
  assert.ok(s.throws.every(t => !t.bust));
  s = play('c121', ['A'], o, [M]);                               // 121 with two darts
  assert.equal(s.results[0].length, 1); assert.equal(s.noOut, 0);
  s = play('c121', ['A'], o, [D(20, 3), D(1)]);                  // 60 left: still not one dart
  assert.equal(s.results[0].length, 1);
  s = play('c121', ['A'], o, [D(20, 3), D(11)]);                 // 50 left: the bull is on
  assert.equal(s.results[0].length, 0); assert.equal(s.turn.length, 2);
  s = play('c121', ['A'], { ...o, darts: 9 }, [D(20, 3), D(20)]);  // more visits to come: carry on
  assert.equal(s.results[0].length, 0); assert.equal(s.left[0], 41);
  s = play('c121', ['A'], { ...o, darts: 6 }, [M, M, M, D(20, 3), D(20)]);  // the last visit of two
  assert.deepEqual(s.results[0], [{ target: 121, ok: false, darts: 6 }]);
  s = play('c121', ['A', 'B'], o, [D(20, 3), D(20)]);            // A has no out, so B gets their turn at the same target
  assert.equal(s.current, 1); assert.equal(s.noOut, 0); assert.equal(s.legDone[0], true); assert.equal(s.legsPlayed, 0);
  s = play('c121', ['A'], o, [D(20, 3), D(20, 3)]);              // going over is still a bust
  assert.equal(s.bust, 0); assert.equal(s.noOut, null);
});

test('match clock: runs until the winning dart, then stops', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(65999), '1:05');
  assert.equal(clock(3723000), '1:02:03');
  assert.deepEqual([59999, 2700000, 12000000].map(timeSpent), ['under a minute', '45 min', '3 h 20 min']);
  const m = { ...newMatch('x01', ['A'], { start: 101, out: 'double' }), started: 1000, log: [] };
  assert.equal(elapsed(m, compute(m), 31000), 30000);
  m.log.push({ ...D(20, 3), ts: 5000 }, { ...D(9), ts: 8000 }, { ...D(16, 2), ts: 12000 });
  assert.equal(compute(m).winner, 0);
  assert.equal(elapsed(m, compute(m), 99000), 11000);   // stopped at the winning dart
  m.log.pop();                                          // undo: running again
  assert.equal(elapsed(m, compute(m), 99000), 98000);
});

test('match clock: pauses when away from the game screen and resumes without counting paused time', () => {
  const m = { ...newMatch('x01', ['A'], { start: 101, out: 'double' }), started: 1000, log: [] };
  m.log.push({ ...D(20, 3), ts: 5000 });
  assert.equal(elapsed(m, compute(m), 6000), 5000);

  // Leave the game screen at t = 6000: clock freezes while paused
  assert.equal(pauseMatch(m, 6000), true);
  assert.equal(pauseMatch(m, 9000), false);             // already paused: keeps original pausedAt
  assert.equal(elapsed(m, compute(m), 6000), 5000);
  assert.equal(elapsed(m, compute(m), 106000), 5000);   // 100s away: still 5s played

  // Return to the game screen at t = 106000: resumes from 5s
  assert.equal(resumeMatch(m, 106000), true);
  assert.equal(resumeMatch(m, 107000), false);          // already running
  assert.equal(elapsed(m, compute(m), 106000), 5000);
  assert.equal(elapsed(m, compute(m), 110000), 9000);   // 4s more -> 9s total

  // Second pause/resume cycle
  assert.equal(pauseMatch(m, 110000), true);
  assert.equal(resumeMatch(m, 210000), true);
  assert.equal(elapsed(m, compute(m), 210000), 9000);

  // pausedBefore excludes pauses after a throw (e.g. quit without throwing after resume)
  assert.equal(pausedBefore(m, 5000), 0);
  assert.equal(pausedBefore(m, 108000), 100000);
  assert.equal(pausedBefore(m, 215000), 200000);

  // Winning dart stops the clock with all prior pauses excluded
  m.log.push({ ...D(9), ts: 212000 }, { ...D(16, 2), ts: 215000 });
  assert.equal(compute(m).winner, 0);
  assert.equal(elapsed(m, compute(m), 999000), 14000);  // 5s + 4s + 5s
  assert.equal(pauseMatch(m, 300000), false);           // won match is never paused

  // Online match is never paused on leaving the screen
  const online = { ...newMatch('x01', ['A', 'B'], { start: 501, out: 'double' }), started: 1000, online: { roomId: 'r1' } };
  assert.equal(pauseMatch(online, 5000), false);
});

test('previous visit: the last finished visit, kept while the next one is thrown', () => {
  const o = { start: 501, out: 'double' };
  const segs = v => v.darts.map(d => d.seg);
  assert.equal(previousVisit(play('x01', ['A'], o, [D(20), D(5)])), null);
  let v = previousVisit(play('x01', ['A', 'B'], o, [D(20), D(5), D(1)]));       // third dart moved play on
  assert.equal(v.player, 0); assert.deepEqual(segs(v), [20, 5, 1]); assert.equal(v.bust, false);
  v = previousVisit(play('x01', ['A', 'B'], o, [D(20), D(5), D(1), D(19), D(7)])); // still A's while B throws
  assert.equal(v.player, 0); assert.deepEqual(segs(v), [20, 5, 1]);
  v = previousVisit(play('x01', ['A'], o, [D(20), D(5), D(1), D(19), D(7), D(3)])); // solo: same player, next round
  assert.deepEqual(segs(v), [19, 7, 3]);
  v = previousVisit(play('x01', ['A'], { start: 101, out: 'double' }, [D(20, 3), D(20, 3)]));
  assert.equal(v.bust, true); assert.equal(v.darts.length, 2);
  v = previousVisit(play('x01', ['A'], o, [{ t: 'visit', total: 100 }]));
  assert.equal(v.typed, true);
});

test('heat map: hottest where the darts are, nothing where there are none', () => {
  const grid = heatGrid([[0, 103], [1, 104], [0, 102], [-120, -60]]);
  const at = (x, y) => grid[Math.floor((226 - y) / 2) * 226 + Math.floor((x + 226) / 2)];
  assert.ok(at(0, 103) > 0.95);                // three darts together: the busiest spot
  assert.ok(at(-120, -60) > 0.3 && at(-120, -60) < at(0, 103));  // one dart: warm, not hottest
  assert.equal(at(120, -120), 0);              // nowhere near a dart
  assert.ok(heatGrid([]).every(v => v === 0));
  assert.ok(heatGrid([[900, 900]]).every(v => v === 0));  // far off the board: left out
});

test('x01: legs and sets', () => {
  const V = (total, darts) => ({ t: 'visit', total, darts });
  const WIN = [D(20, 3), D(1), D(20, 2)];  // 101 in three darts
  const o = { start: 101, out: 'double', legs: 2, sets: 1 };
  const game = gameById('x01');
  // A takes the first leg: scores start again and B throws first in the second.
  let s = play('x01', ['A', 'B'], o, WIN);
  assert.equal(s.winner, null);
  assert.deepEqual(s.legs, [1, 0]); assert.deepEqual(s.score, [101, 101]);
  assert.equal(s.current, 1); assert.equal(s.turn.length, 0);
  assert.deepEqual(s.legWon, { player: 0, set: false });
  assert.equal(s.lastVisit.darts.length, 3);          // the winning darts stay on show
  assert.equal(game.summary(s, 0).small, 'legs 1 · 3 darts · avg 101.0');
  s = play('x01', ['A', 'B'], o, [...WIN, NEXT]);      // pressing next out of habit skips nobody
  assert.equal(s.current, 1); assert.equal(s.throws.length, 3);
  s = play('x01', ['A', 'B'], o, [...WIN, D(20)]);     // the news only lasts until the next dart
  assert.equal(s.legWon, null); assert.deepEqual(s.score, [101, 81]);
  // A leg won in fewer than three darts moves on just the same.
  s = play('x01', ['A', 'B'], o, [D(20, 3), NEXT, NEXT, D(1), D(20, 2)]);   // B passes
  assert.deepEqual(s.legs, [1, 0]); assert.equal(s.current, 1); assert.equal(s.lastVisit.darts.length, 2);
  // B wins the second leg, A the third: A has two and the match.
  const three = [...WIN, ...WIN, ...WIN];
  s = play('x01', ['A', 'B'], o, three.slice(0, 6));
  assert.deepEqual(s.legs, [1, 1]); assert.equal(s.current, 0); assert.equal(s.winner, null);
  s = play('x01', ['A', 'B'], o, three);
  assert.equal(s.winner, 0); assert.deepEqual(s.legs, [2, 1]); assert.equal(s.legWon, null);
  // Every visit is still one player in one round, so the server can tell them apart.
  const visits = new Set(s.throws.map(t => `${t.player}/${t.round}`));
  assert.equal(visits.size, 3);
  s = play('x01', ['A'], o, [...WIN, ...WIN]);         // alone: the same player starts every leg
  assert.equal(s.winner, 0); assert.equal(new Set(s.throws.map(t => t.round)).size, 2);
  // Typed visits win legs too.
  s = play('x01', ['A', 'B'], o, [V(101, 3)]);
  assert.deepEqual(s.legs, [1, 0]); assert.equal(s.current, 1); assert.deepEqual(s.legWon, { player: 0, set: false });
  s = play('x01', ['A', 'B'], o, [V(101, 3), V(0), V(101, 2)]);
  assert.equal(s.winner, 0);
  // Sets: first to two legs takes the set, first to two sets the match.
  const so = { ...o, sets: 2 };
  s = play('x01', ['A', 'B'], so, [V(101, 3), V(0), V(101, 3)]);   // A wins the first set 2-0
  assert.deepEqual(s.sets, [1, 0]); assert.deepEqual(s.legs, [0, 0]); assert.equal(s.winner, null);
  assert.deepEqual(s.legWon, { player: 0, set: true });
  assert.equal(s.current, 1);                                      // B throws first in the second set
  assert.equal(game.summary(s, 0).small, 'sets 1 · legs 0 · 6 darts · avg 101.0');
  s = play('x01', ['A', 'B'], so, [V(101, 3), V(0), V(101, 3), V(0), V(101, 3), V(101, 3)]);  // A starts the last leg
  assert.equal(s.winner, 0); assert.deepEqual(s.sets, [2, 0]);
  // A set that took three legs: A, B, A started them, and B still starts the next set.
  s = play('x01', ['A', 'B'], so, [V(101, 3), V(101, 3), V(101, 3)]);
  assert.deepEqual(s.sets, [1, 0]); assert.equal(s.current, 1);
  // A match saved before the options existed is one leg.
  s = play('x01', ['A', 'B'], { start: 101, out: 'double' }, WIN);
  assert.equal(s.winner, 0); assert.equal(game.summary(s, 0).small, '3 darts · avg 101.0');
});

test('killer: weak-hand darts hand out the numbers', () => {
  const o = { lives: 5, mode: 'house' };
  // A gets 7 with one dart; B misses, hits the taken 7 and the bull, then comes round again.
  let s = play('killer', ['A', 'B', 'C'], o, [D(7), NEXT, D(0, 0), D(7, 3), D(25)]);
  assert.deepEqual(s.num, [7, null, null]); assert.equal(s.current, 2);
  s = play('killer', ['A', 'B', 'C'], o, [D(7), NEXT, D(0, 0), D(7, 3), D(25), D(12, 2), NEXT]);
  assert.deepEqual(s.num, [7, null, 12]); assert.equal(s.current, 1);  // A has a number: passed over
  // The next dart moves play on without a takeout; play starts once all have a number.
  s = play('killer', ['A', 'B'], o, [D(7), D(3), NEXT]);
  assert.deepEqual(s.num, [7, 3]); assert.equal(s.current, 0); assert.deepEqual(s.lives, [5, 5]);
});

test('killer: becoming a killer, taking lives and knocking players out', () => {
  const pick = [D(7), D(3), D(12), NEXT];
  let s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' }, [...pick, D(3, 2), D(7), D(7, 2)]);
  assert.deepEqual(s.killer, [true, false, false]);   // B's double did nothing: A wasn't a killer yet
  assert.deepEqual(s.lives, [3, 3, 3]); assert.equal(s.event, 'A is a killer');
  // Only doubles count; a killer's own double costs them a life.
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' },
    [...pick, D(7, 2), D(3, 2), D(3, 3), D(1), D(1), D(1), D(1), D(1), D(1), D(7, 2), D(12, 2), D(12)]);
  assert.deepEqual(s.lives, [2, 2, 2]);
  // B is knocked out and passed over from then on; C takes their own last life and A wins.
  const M = D(0, 0);
  const kill = [...pick, D(7, 2), D(3, 2), D(3, 2), M, M, M, D(12, 2), D(3, 2), D(12, 2), D(12, 2), M, M];
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' }, kill);
  assert.deepEqual(s.lives, [3, 0, 1]); assert.equal(s.current, 2); assert.equal(s.winner, null);
  assert.equal(gameById('killer').summary(s, 1).out, true);
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' }, [...kill, D(12, 2)]);
  assert.equal(s.winner, 0);
  // A killer who takes their own last life is out and their visit ends there.
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' },
    [...pick, D(7, 2), D(7, 2), D(7, 2), M, M, M, M, M, M, D(7, 2), D(1)]);
  assert.equal(s.lives[0], 0); assert.equal(s.current, 1); assert.equal(s.turn.length, 1);
});

test('killer: house rules', () => {
  const o = { lives: 5, mode: 'house' }, pick = [D(7), D(3), D(12), NEXT];
  // Hit someone else's double before you are a killer and they become one.
  let s = play('killer', ['A', 'B', 'C'], o, [...pick, D(3, 2)]);
  assert.deepEqual(s.killer, [false, true, false]); assert.deepEqual(s.lives, [5, 5, 5]);
  assert.equal(s.event, 'B is a killer');
  // A Shanghai on your own number wins outright, in any order.
  s = play('killer', ['A', 'B', 'C'], o, [...pick, D(7, 3), D(7), D(7, 2)]);
  assert.equal(s.winner, 0); assert.equal(s.event, 'Shanghai');
  s = play('killer', ['A', 'B', 'C'], o, [...pick, D(3, 3), D(3), D(3, 2)]);   // not on someone else's number
  assert.equal(s.winner, null); assert.equal(s.current, 1);
  s = play('killer', ['A', 'B', 'C'], { lives: 5, mode: 'classic' }, [...pick, D(7, 3), D(7), D(7, 2)]);
  assert.equal(s.winner, null);
  // It has to be in one visit.
  s = play('killer', ['A', 'B', 'C'], o, [...pick, D(1), D(7, 3), D(7), NEXT, NEXT, D(7, 2)]);
  assert.equal(s.winner, null);
});

test('killer: treble to become a killer, any part of a number to take a life', () => {
  const pick = [D(7), D(3), D(12), NEXT], M = D(0, 0);
  // Treble to start: A's double does nothing, the treble makes A a killer.
  let s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic', become: 'treble' }, [...pick, D(7, 2), D(7, 3)]);
  assert.deepEqual(s.killer, [true, false, false]); assert.equal(s.event, 'A is a killer');
  assert.match(gameById('killer').hint(play('killer', ['A', 'B', 'C'], { lives: 3, become: 'treble' }, pick)), /T7/);
  // House rules with treble to start: someone else's treble makes them a killer, their double doesn't.
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'house', become: 'treble' }, [...pick, D(3, 2), D(12, 3)]);
  assert.deepEqual(s.killer, [false, false, true]);
  // Any part: a killer's single takes a life (one a dart, whatever the bed); doubles still only.
  const any = { lives: 3, mode: 'classic', kill: 'any' };
  s = play('killer', ['A', 'B', 'C'], any, [...pick, D(7, 2), D(3), D(12, 3)]);
  assert.deepEqual(s.lives, [3, 2, 2]);
  s = play('killer', ['A', 'B', 'C'], { lives: 3, mode: 'classic' }, [...pick, D(7, 2), D(3), D(12, 3)]);
  assert.deepEqual(s.lives, [3, 3, 3]);
  // Before you are a killer a single on your own number does nothing; after, it costs a life.
  s = play('killer', ['A', 'B', 'C'], any, [...pick, D(7), D(7, 2), D(7)]);
  assert.deepEqual(s.lives, [2, 3, 3]);
  // Both together.
  s = play('killer', ['A', 'B', 'C'], { ...any, become: 'treble' }, [...pick, D(7, 3), D(3), D(3), M]);
  assert.deepEqual(s.lives, [3, 1, 3]);
});

test('random targets: seeded targets, a point for each hit, up to three in a visit', async () => {
  const { targets } = await import('../web/games/random.js');
  const o = { doubles: 'yes', trebles: 'yes', hard: 'no', goes: 20, seed: 7 };
  const seq = targets(o);
  assert.equal(seq.length, 60);                                   // three beds for every go
  assert.deepEqual(targets(o), seq);                              // the same seed, the same targets
  assert.notDeepEqual(targets({ ...o, seed: 8 }), seq);
  seq.forEach((t, i) => assert.ok(!seq.slice(Math.max(0, i - 3), i).includes(t)));  // never one of the last three
  const plain = targets({ doubles: 'no', trebles: 'no', goes: 50, seed: 3 });
  assert.ok(plain.every(t => t.mult === 1 && !t.part));
  assert.ok(targets({ ...o, trebles: 'no', goes: 50 }).every(t => t.mult !== 3));
  const game = gameById('random');
  assert.ok(Number.isInteger(newMatch('random', ['A'], { ...o, seed: undefined }).opts.seed));  // a new match is given a seed
  assert.equal(newMatch('x01', ['A'], {}).opts.seed, undefined);
  assert.equal(targets(o, 3).length, 180);                        // ... of every player
  const two = { ...o, goes: 2 }, [a1, a2, a3, b1, b2, , c1, , , d1] = targets(two, 2);
  assert.deepEqual(targets(two).slice(0, 3), [a1, a2, a3]);       // alone, a go is one visit
  const hit = t => ({ t: 'dart', ...t }), M = D(0, 0);
  let s = play('random', ['A', 'B'], two, []);
  assert.deepEqual(game.target(s), a1);
  s = play('random', ['A', 'B'], two, [hit(a1)]);                 // a hit on the first dart: two darts left, at the next bed
  assert.deepEqual(s.hits, [1, 0]); assert.equal(s.current, 0); assert.equal(s.turn.length, 1);
  assert.deepEqual(game.target(s), a2);
  s = play('random', ['A', 'B'], two, [hit(a1), hit(a2)]);
  assert.deepEqual(game.target(s), a3); assert.equal(s.current, 0);
  s = play('random', ['A', 'B'], two, [hit(a1), hit(a2), hit(a3)]);  // three targets in one visit
  assert.deepEqual(s.hits, [3, 0]); assert.equal(s.current, 1);
  assert.deepEqual(game.target(s), b1);                           // B starts on a bed of their own
  s = play('random', ['A', 'B'], two, [M, M, M]);
  assert.deepEqual(game.target(s), b1);                           // ... not the one A was left on
  s = play('random', ['A', 'B'], two, [M, hit(a1), M, M, M, hit(b1)]);
  assert.deepEqual(s.hits, [1, 1]); assert.deepEqual(s.thrown, [3, 3]);
  assert.deepEqual(game.target(s), c1);                           // a new go starts on a new bed
  // the right number in the wrong ring does not count
  s = play('random', ['A'], two, [{ t: 'dart', seg: a1.seg, mult: a1.mult === 1 ? 2 : 1 }]);
  assert.equal(s.hits[0], 0); assert.deepEqual(game.target(s), a1);
  s = play('random', ['A', 'B'], two, [M, M, M, M, M, M]);         // three misses each: no points, next go
  assert.deepEqual(s.hits, [0, 0]); assert.deepEqual(game.target(s), c1); assert.equal(s.current, 0);
  s = play('random', ['A', 'B'], two, [hit(a1), NEXT, NEXT, hit(c1), M, M, hit(d1), M, M]);
  assert.equal(s.winner, 0); assert.deepEqual(s.hits, [2, 1]); assert.equal(game.target(s), null);
  s = play('random', ['A'], two, [hit(a1), M, M, M, NEXT]);        // moving on early ends the last go too
  assert.equal(s.winner, 0); assert.match(game.result(s), /Hit 1 target in 6 darts/);
});

test('random targets: hard mode splits each single into its inner and outer half', async () => {
  const { targets, hits } = await import('../web/games/random.js');
  const o = { doubles: 'yes', trebles: 'yes', hard: 'yes', goes: 50, seed: 5 };
  const seq = targets(o);
  assert.ok(seq.every(t => t.mult !== 1 || t.seg === 25 || t.part === 'in' || t.part === 'out'));
  assert.ok(seq.some(t => t.part === 'in') && seq.some(t => t.part === 'out'));
  const inner = { seg: 20, mult: 1, part: 'in' }, outer = { seg: 20, mult: 1, part: 'out' };
  assert.equal(half({ ...scoreAt(0, 60), x: 0, y: 60 }), 'in');
  assert.equal(half({ ...scoreAt(0, 130), x: 0, y: 130 }), 'out');
  assert.equal(half({ seg: 20, mult: 3, x: 0, y: 103 }), null);
  assert.equal(hits({ seg: 20, mult: 1, x: 0, y: 60 }, inner), true);
  assert.equal(hits({ seg: 20, mult: 1, x: 0, y: 130 }, inner), false);  // the right number, the wrong half
  assert.equal(hits({ seg: 20, mult: 1, x: 0, y: 130 }, outer), true);
  assert.equal(hits({ seg: 20, mult: 1 }, outer), true);                 // no position: taken as a hit
  assert.equal(hits({ seg: 20, mult: 3, x: 0, y: 103 }, outer), false);
  const game = gameById('random'), s = play('random', ['A'], o, []);
  const first = seq[0], word = first.part === 'in' ? 'Inner' : first.part === 'out' ? 'Outer' : null;
  if (word) assert.equal(game.aim(s), `${word} ${first.seg}`);
  const said = t => game.aim({ winner: null, round: 1, got: 0, opts: o, seq: [t], players: ['A'], current: 0 });
  assert.equal(said(inner), 'Inner 20'); assert.equal(said(outer), 'Outer 20');
  assert.equal(said({ seg: 16, mult: 3 }), 'Treble 16'); assert.equal(said({ seg: 9, mult: 2 }), 'Double 9');
  assert.equal(said({ seg: 9, mult: 1 }), 'Single 9'); assert.equal(said({ seg: 25, mult: 2 }), 'Bullseye');
});

test('checkout hints can be hidden', () => {
  const x = gameById('x01');
  const s = play('x01', ['A'], { start: 40, out: 'double' }, []);
  assert.equal(x.hint(s), 'Checkout: D20');
  assert.deepEqual(x.checkoutRoute(s), ['D20']);
  assert.equal(x.hint(s, { checkouts: false }), '');
  assert.equal(x.checkoutRoute(s, { checkouts: false }), null);
  const s2 = play('x01', ['A'], { start: 91, out: 'double' }, []);
  assert.deepEqual(x.checkoutRoute(s2), ['T17', 'D20']);
  const c = gameById('c121');
  const t = play('c121', ['A'], { start: 121, darts: 9, inc: 1, rounds: 2 }, []);
  assert.match(c.hint(t), /^Checkout: /);
  assert.deepEqual(c.checkoutRoute(t), ['T20', 'T11', 'D14']);
  assert.equal(c.hint(t, { checkouts: false }), '');
  assert.equal(c.checkoutRoute(t, { checkouts: false }), null);
  const rc = gameById('rcheckout');
  const r = play('rcheckout', ['A'], { range: 'low', darts: 6, count: 3, seed: 42 }, []);
  assert.ok(Array.isArray(rc.checkoutRoute(r)) && rc.checkoutRoute(r).length > 0);
  assert.equal(rc.checkoutRoute(r, { checkouts: false }), null);
});

test('setup suggestions when a checkout is out of reach with darts in hand', () => {
  const x = gameById('x01');
  // 85 with 1 dart left (45 after two 20s from 85 -> 45 with 1 dart left): suggests 13 to leave D16
  const x45 = play('x01', ['A'], { start: 85, out: 'double' }, [D(20), D(20)]);
  assert.equal(x.checkoutRoute(x45), null);
  assert.deepEqual(x.setupTarget(x45), { seg: 13, mult: 1 });
  assert.equal(x.hint(x45), 'Setup: 13');
  assert.deepEqual(x.checkoutTarget(x45), { seg: 13, mult: 1 });
  assert.equal(x.hint(x45, { checkouts: false }), '');
  assert.equal(x.checkoutTarget(x45, { checkouts: false }), null);

  // 125 -> S20, S20 leaves 85 with 1 dart left: suggests T15 to leave D20
  const x85 = play('x01', ['A'], { start: 125, out: 'double' }, [D(20), D(20)]);
  assert.deepEqual(x.setupTarget(x85), { seg: 15, mult: 3 });
  assert.equal(x.hint(x85), 'Setup: T15');
  assert.deepEqual(x.checkoutTarget(x85), { seg: 15, mult: 3 });

  // Blocked T20 on a setup shot (167 -> S20 just below T20 wire leaves 147, 2 darts left): shifts to T19
  const xBlock = play('x01', ['A'], { start: 167, out: 'double' }, [{ seg: 20, mult: 1, x: 0, y: 97.5 }]);
  assert.deepEqual(x.setupTarget(xBlock), { seg: 19, mult: 3 });
  assert.equal(x.hint(xBlock), 'Setup: T19');
  assert.deepEqual(x.checkoutTarget(xBlock), { seg: 19, mult: 3 });

  // No setup suggestion when scoring above 170, on a bogey number, or when a live checkout is on
  assert.equal(x.setupTarget(play('x01', ['A'], { start: 501, out: 'double' }, [D(20)])), null);
  assert.equal(x.setupTarget(play('x01', ['A'], { start: 189, out: 'double' }, [D(20)])), null); // 169 bogey
  assert.equal(x.setupTarget(play('x01', ['A'], { start: 80, out: 'double' }, [D(20), D(20)])), null); // 40 = live D20
  // No setup on the final visit of a maxDarts cap
  assert.equal(x.setupTarget(play('x01', ['A'], { start: 85, out: 'double', maxDarts: 3 }, [D(20), D(20)])), null);

  // 121 Checkout: highlights checkout bed and suggests setup bed mid-visit when more visits remain
  const c = gameById('c121');
  const c0 = play('c121', ['A'], { start: 121, darts: 9, inc: 1, dec: 1, rounds: 5 }, []);
  assert.deepEqual(c.checkoutTarget(c0), { seg: 20, mult: 3 });
  const c85 = play('c121', ['A'], { start: 121, darts: 9, inc: 1, dec: 1, rounds: 5 }, [D(20), D(16)]);
  assert.equal(c.checkoutRoute(c85), null);
  assert.deepEqual(c.setupTarget(c85), { seg: 15, mult: 3 });
  assert.equal(c.hint(c85), 'Setup: T15');
  assert.deepEqual(c.checkoutTarget(c85), { seg: 15, mult: 3 });
  assert.equal(c.checkoutTarget(c85, { checkouts: false }), null);

  // Random Checkout: suggests setup on visit 1 of 6 darts, but not on the final visit (3 darts)
  const rc = gameById('rcheckout');
  const r6 = play('rcheckout', ['A'], { range: 'high', darts: 6, count: 3, seed: 7 }, [M, M]);
  assert.equal(rc.checkoutRoute(r6), null);
  assert.ok(rc.setupTarget(r6));
  assert.match(rc.hint(r6), /^Setup: /);
  assert.deepEqual(rc.checkoutTarget(r6), rc.setupTarget(r6));
  const r3 = play('rcheckout', ['A'], { range: 'high', darts: 3, count: 3, seed: 7 }, [M, M]);
  assert.equal(rc.setupTarget(r3), null);
  assert.equal(rc.hint(r3), '');
  assert.equal(rc.checkoutTarget(r3), null);
});

test('closest to the bull: who throws first', () => {
  const at = (x, y) => ({ ...scoreAt(x, y), x, y });
  // part-way through: B is next
  let b = bullUp([1, 2, 3], [at(0, 50)]);
  assert.deepEqual([b.next, b.order, b.thrown], [2, null, 1]);
  // nearest first, the rest nearest first too
  b = bullUp([1, 2, 3], [at(0, 50), at(30, 0), at(0, -40)]);
  assert.deepEqual(b.order, [2, 3, 1]);
  assert.equal(b.next, null);
  // the bullseye beats the 25 ring, which beats a dart just outside it
  assert.deepEqual(bullUp([1, 2, 3], [at(0, 17), at(0, 15), at(6, 0)]).order, [3, 2, 1]);
  // two in the 25 ring are level whatever the distance: those two throw again, the third is settled
  b = bullUp([1, 2, 3], [at(0, 8), at(0, 60), at(15, 0)]);
  assert.deepEqual([b.order, b.round, b.next, b.again, b.thrown, b.tail], [null, [1, 3], 1, true, 0, [2]]);
  b = bullUp([1, 2, 3], [at(0, 8), at(0, 60), at(15, 0), at(0, 90), at(0, 70)]);
  assert.deepEqual(b.order, [3, 1, 2]);
  // the same distance out is level too, and so on until it is settled
  b = bullUp([1, 2], [at(0, 40), at(40, 0), at(0, 0), at(1, 1), at(0, 100), at(0, 99)]);
  assert.deepEqual(b.order, [2, 1]);
  // a dart with no position is the furthest away
  assert.deepEqual(bullUp([1, 2], [{ seg: 0, mult: 0 }, at(0, 160)]).order, [2, 1]);
});

test('closest to the bull: what each card shows', () => {
  const at = (x, y) => ({ ...scoreAt(x, y), x, y });
  assert.deepEqual(bullFar(undefined), { kind: 'none' });
  assert.deepEqual(bullFar(at(0, 3)), { kind: 'bull' });
  assert.deepEqual(bullFar(at(0, 11)), { kind: 'mm', mm: 11 });  // the 25 ring too
  assert.deepEqual(bullFar({ seg: 0, mult: 0 }), { kind: 'miss' });
  assert.deepEqual(bullFar({ seg: 25, mult: 1 }), { kind: 'ring' });
  // one in the 25 ring and one outside it: each card its own mm
  const b = bullUp([1, 2], [at(0, 11), at(34, 46)]);
  assert.deepEqual([1, 2].map(id => bullFar(b.last[id])), [{ kind: 'mm', mm: 11 }, { kind: 'mm', mm: 57 }]);
});

test('games are grouped into matches, training, and arcade', () => {
  const ids = (list, k) => list.filter(g => g.kind === k).map(g => g.id);
  assert.deepEqual(ids(LISTED_GAMES, 'match'), ['x01', 'cricket', 'killer', 'gotcha', 'aussie-rules', 'football-soccer', 'english-cricket', 'baseball', 'golf', 'snooker', 'bowling', 'curling', 'sumo', 'petanque']);
  assert.deepEqual(GAMES.filter(g => g.collection === 'world-of-sports').map(g => g.id), ['aussie-rules', 'football-soccer', 'english-cricket', 'baseball', 'golf', 'snooker', 'bowling', 'curling', 'sumo', 'petanque']);
  assert.deepEqual(ids(LISTED_GAMES, 'training'), ['clock', 'bobs27', 'shanghai', 'bermuda', 'segment', 'd99', 'bullseye', 'rcheckout', 'c121', 'countup', 'random', 'lineweight', 'free']);
  assert.ok(GAMES.every(g => g.kind === 'match' || g.kind === 'training' || g.kind === 'arcade'));
});

test('Aussie Rules: multiplier scoring, four quarters, solo finish and tied draw', () => {
  const game = gameById('aussie-rules');
  const targets = [
    [{ seg: 20, tone: 'goal' }, { seg: 5, tone: 'behind' }, { seg: 1, tone: 'behind' }],
    [{ seg: 6, tone: 'goal' }, { seg: 13, tone: 'behind' }, { seg: 10, tone: 'behind' }],
    [{ seg: 3, tone: 'goal' }, { seg: 17, tone: 'behind' }, { seg: 19, tone: 'behind' }],
    [{ seg: 11, tone: 'goal' }, { seg: 8, tone: 'behind' }, { seg: 14, tone: 'behind' }],
  ];
  for (const [q, expected] of targets.entries()) {
    const log = Array.from({ length: q * 3 }, () => D(0, 0));
    assert.deepEqual(game.highlights(play('aussie-rules', ['A'], {}, log)), expected);
  }

  const firstQuarterBefore = play('aussie-rules', ['A'], {}, [D(20, 3), D(5, 2)]);
  let s = play('aussie-rules', ['A'], {}, [D(20, 3), D(5, 2), D(0, 0)]);
  assert.deepEqual(s.qGoals[0], [3, 0, 0, 0]);
  assert.deepEqual(s.qBehinds[0], [2, 0, 0, 0]);
  assert.deepEqual(game.summary(s, 0), { big: 20, small: '3.2 · Q2/4' });
  assert.equal(s.winner, null);
  assert.equal(game.transition, undefined);
  assert.deepEqual(game.visitFeedback(firstQuarterBefore, s), {
    player: 0,
    text: 'Quarter time',
    small: '20 points', next: 'Quarter 2 starts · A up',
  });
  assert.match(game.call(s), /Quarter 1 complete/);
  s = play('aussie-rules', ['A'], {}, [D(20, 3), D(5, 2), D(0, 0), D(6)]);
  assert.equal(game.visitFeedback(s, s), null, 'a later ordinary turn must not reuse the quarter recap');

  const solo = [20, 0, 0, 6, 0, 0, 3, 0, 0, 11, 0, 0].map(seg => D(seg, seg ? 1 : 0));
  const beforeFinalSiren = play('aussie-rules', ['A'], {}, solo.slice(0, -1));
  s = play('aussie-rules', ['A'], {}, solo);
  assert.equal(s.winner, 0);
  assert.deepEqual(game.highlights(s), []);
  assert.match(game.result(s), /You finished on 24 points/);
  assert.deepEqual(game.visitFeedback(beforeFinalSiren, s), {
    player: 0,
    text: 'Final siren',
    small: '6 points', next: 'You finished on 24 points.',
    showOnFinish: true,
  });

  s = play('aussie-rules', ['A', 'B'], {}, Array.from({ length: 24 }, () => D(0, 0)));
  assert.equal(s.winner, -1);
  assert.equal(game.result(s), 'Match drawn.');
});

test('Football: bull possession, doubles score, tackles turn possession over, first to target wins', () => {
  const game = gameById('football-soccer');
  assert.equal(game.options[0].default, 5);
  assert.deepEqual(game.options[0].choices, [[3, '3 goals'], [5, '5 goals'], [10, '10 goals']]);
  assert.equal(canStart(game, 1), false);
  assert.equal(canStart(game, 2), true);

  const finalGoalLog = [
    D(25, 1), D(20, 2), D(18, 1),
    D(25, 2), D(20, 2), D(20, 2),
  ];
  const beforeFinalGoal = play('football-soccer', ['A', 'B'], { target: 2 }, finalGoalLog.slice(0, -1));
  let s = play('football-soccer', ['A', 'B'], { target: 2 }, finalGoalLog);
  assert.deepEqual(s.goals, [1, 2]);
  assert.equal(s.possession, 1);
  assert.equal(s.winner, 1);
  assert.equal(game.result(s), 'B wins with 2 goals.');
  assert.equal(game.call(s), 'Full time! B wins. Final score: A 1, B 2.');
  assert.deepEqual(game.visitFeedback(beforeFinalGoal, s), {
    player: 1,
    text: '2 goals!', small: 'A 1 — 2 B', next: 'Full time · B wins!',
    showOnFinish: true,
  });

  s = play('football-soccer', ['A', 'B'], { target: 5 }, [D(25, 2), D(19, 2)]);
  assert.equal(game.call(s), 'A scores! Current score: A 1, B 0.');

  s = play('football-soccer', ['A', 'B'], { target: 5 }, [
    D(25, 2), D(19, 2), D(19, 3),
    D(25, 1), D(19, 1), D(19, 1),
    D(19, 2), D(0, 0), D(0, 0),
  ]);
  assert.deepEqual(s.goals, [1, 0]);
  assert.equal(s.possession, 1);
  assert.equal(game.summary(s, 1).small, 'Possession');
  assert.equal(game.target(s), null);
  assert.deepEqual(game.target({ ...s, current: 0 }), { seg: 25, mult: 2 });
  assert.equal(game.hint({ ...s, current: 0 }), 'A: hit the bull to tackle B and take possession.');
});

test('English Cricket: runs above 40, bull wickets and role changes', () => {
  const game = gameById('english-cricket');
  const dismissal = game.options.find(o => o.key === 'batterBullOut');
  assert.equal(dismissal.default, false);
  assert.deepEqual(dismissal.choices, [[false, 'Off'], [true, 'Inner bull'], ['both', 'Both bulls']]);
  assert.equal(canStart(game, 1), false);
  assert.equal(canStart(game, 2), true);

  let s = play('english-cricket', ['A', 'B'], { batterBullOut: false }, [
    D(15, 3), D(0, 0), D(0, 0),
    D(25, 1), D(25, 2), D(25, 2),
  ]);
  assert.deepEqual(s.runs, [5, 0]);
  assert.equal(s.wickets, 5);
  assert.equal(s.innings, 1);
  assert.equal(s.batter, 0);
  assert.equal(s.current, 0);
  assert.deepEqual(game.summary(s, 0), { big: 5, small: 'Batter' });
  assert.deepEqual(game.summary(s, 1), { big: 0, small: 'Bowler' });

  const dismiss = [D(25, 2), D(20, 2), D(5)];
  s = play('english-cricket', ['A', 'B'], { batterBullOut: true }, dismiss);
  assert.deepEqual(s.runs, [5, 0]);
  assert.equal(s.wickets, 1);
  s = play('english-cricket', ['A', 'B'], { batterBullOut: false }, dismiss);
  assert.deepEqual(s.runs, [55, 0]);
  assert.equal(s.wickets, 0);


  const firstInningsOutLog = [
    ...miss3, D(25, 2), D(25, 2), D(25, 2),
    ...miss3, D(25, 2), D(25, 2),
  ];
  const beforeFirstInningsEnd = play('english-cricket', ['A', 'B'], {}, firstInningsOutLog.slice(0, -1));
  s = play('english-cricket', ['A', 'B'], {}, firstInningsOutLog);
  assert.equal(s.pendingInnings, false);
  assert.equal(s.innings, 2);
  assert.equal(s.current, 1);
  assert.equal(s.lastVisit.darts.length, 2);
  assert.equal(game.transition, undefined);
  assert.deepEqual(game.visitFeedback(beforeFirstInningsEnd, s), {
    player: 1,
    text: 'All out!',
    small: 'A scored 0 runs · 10 of 10 wickets taken', next: 'B bats · A bowls next',
  });
  assert.equal(game.call(s), 'All out. A scored 0 runs; B bats next.');

  s = play('english-cricket', ['A', 'B'], {}, [
    ...miss3, D(25, 2), D(25, 2), D(25, 2),
    ...miss3, D(25), D(25, 2), D(25),
  ]);
  assert.equal(s.lastVisit.auto, true);
  s = play('english-cricket', ['A', 'B'], {}, [
    ...miss3, D(25, 2), D(25, 2), D(25, 2),
    ...miss3, D(25), D(25, 2), D(25),
    ...miss3,
  ]);
  assert.equal(game.visitFeedback(s, s), null, 'an ordinary visit must not reuse the innings recap');

  s = play('english-cricket', ['A', 'B'], {}, [
    ...miss3, D(25, 2), D(25, 2), D(25, 2),
    ...miss3, D(25, 2), D(25, 2), NEXT,
  ]);
  assert.equal(s.innings, 2);
  assert.equal(s.batter, 1);
  assert.equal(s.wickets, 0);
  assert.equal(s.current, 1, 'the chasing side bats first in the new over');
  assert.equal(game.result({ ...s, winner: -1 }), 'Match tied');

  const matchEndingLog = [
    ...miss3, D(25, 2), D(25, 2), D(25, 2),
    ...miss3, D(25, 2), D(25, 2), NEXT,
    D(25, 2), D(25, 2), D(25, 2),
    D(15, 3), D(0, 0), D(0, 0),
    D(25, 2), D(25, 2), NEXT,
  ];
  // Previously saved games alternate into a bowling visit and play out every wicket.
  const replay = log => compute({ gameId: 'english-cricket', players: ['A', 'B'], opts: {}, log });
  const beforeMatchEndingOut = replay(matchEndingLog.slice(0, -2));
  assert.equal(beforeMatchEndingOut.winner, null);
  s = replay(matchEndingLog);
  assert.equal(s.winner, 1);
  assert.equal(game.result(s), 'B wins by 5 runs');
  assert.equal(game.call(s), 'Match over. B wins by 5 runs');
  assert.equal(game.visitFeedback(beforeMatchEndingOut, s).showOnFinish, true);
});

test('World of Sports visits produce semantic, game-specific summaries', () => {
  const aussie = gameById('aussie-rules');
  const aussieBefore = play('aussie-rules', ['A', 'B'], {}, [D(20), D(5)]);
  const aussieAfter = play('aussie-rules', ['A', 'B'], {}, [D(20), D(5), D(0, 0)]);
  assert.deepEqual(aussie.visitFeedback(aussieBefore, aussieAfter), {
    player: 0, text: '7 points', small: '1 goal · 1 behind',
  });

  const football = gameById('football-soccer');
  const footballBefore = play('football-soccer', ['A', 'B'], { target: 5 }, [D(25, 2), D(20, 2)]);
  const footballAfter = play('football-soccer', ['A', 'B'], { target: 5 }, [D(25, 2), D(20, 2), D(0, 0)]);
  assert.deepEqual(football.visitFeedback(footballBefore, footballAfter), {
    player: 0, text: 'Goal!', small: 'A 1 — 0 B',
  });

  const cricket = gameById('english-cricket');
  const batterBefore = play('english-cricket', ['A', 'B'], {}, [D(20), D(20)]);
  const batterAfter = play('english-cricket', ['A', 'B'], {}, [D(20), D(20), D(20)]);
  assert.deepEqual(cricket.visitFeedback(batterBefore, batterAfter), {
    player: 0, text: '20 runs', small: '60 scored · 40 deducted',
  });
  const bowlerLog = [D(20), D(20), D(20)];
  const bowlerBefore = play('english-cricket', ['A', 'B'], {}, bowlerLog);
  const bowlerAfter = play('english-cricket', ['A', 'B'], {}, [...bowlerLog, D(25), D(25), D(25)]);
  assert.deepEqual(cricket.visitFeedback(bowlerBefore, bowlerAfter), {
    player: 1, text: '3 wickets', small: 'Hat-trick! · 3 of 10 wickets taken', celebrate: true,
  });

  const baseball = gameById('baseball');
  const baseballBefore = play('baseball', ['A', 'B'], {}, [D(1), D(0, 0)]);
  const baseballAfter = play('baseball', ['A', 'B'], {}, [D(1), D(0, 0), D(0, 0)]);
  assert.deepEqual(baseball.visitFeedback(baseballBefore, baseballAfter), {
    player: 0, text: '2nd out!', small: '1 out remaining · Runner on First',
  });
});

test('Baseball: base running, three-out half innings, fixed-dart option and extra innings', () => {
  const game = gameById('baseball');
  assert.equal(game.options[0].default, 'outs');
  assert.deepEqual(game.options[0].choices, [['outs', 'Three outs'], ['darts', 'Three darts']]);
  assert.equal(canStart(game, 1), false);
  assert.equal(canStart(game, 2), true);

  const runner = play('baseball', ['A & B', 'C'], {}, [D(1)]);
  assert.match(game.panel(runner), /baseball-base first occupied/);
  assert.match(game.panel(runner), /A &#38; B batting/);
  assert.match(game.hint(play('baseball', ['A', 'B'], {}, [D(0, 0)])), /Out 1 of 3!/);

  let s = play('baseball', ['A', 'B'], {}, [D(1), D(1, 2), D(25, 2)]);
  assert.deepEqual(s.runs, [3, 0]);
  assert.deepEqual(s.bases, [false, false, false]);
  assert.equal(s.current, 0, 'the batter keeps batting over multiple visits');
  assert.deepEqual(game.highlights(s), [{ seg: 1, tone: 'goal' }, { seg: 25, mult: 2, tone: 'hint' }]);

  const beforeThirdOut = play('baseball', ['A', 'B'], {}, [D(1), D(0, 0), D(0, 0)]);
  s = play('baseball', ['A', 'B'], {}, [D(1), D(0, 0), D(0, 0), D(0, 0)]);
  assert.equal(s.outs, 0);
  assert.equal(s.batting, 1);
  assert.equal(s.current, 1);
  assert.equal(s.inning, 1);
  assert.equal(s.pendingHalfInning, false);
  assert.equal(s.turn.length, 0);
  assert.equal(s.lastVisit.darts.length, 1, 'the third out ends the visit immediately');
  assert.match(game.hint(s), /New half-inning: B batting/);
  assert.equal(game.transition, undefined, 'Baseball handoffs are included in the visit recap');
  assert.equal(game.call(s), '1 left stranded. Side retired.');
  assert.deepEqual(game.visitFeedback(beforeThirdOut, s), {
    player: 0,
    text: 'Side retired!', next: 'B bats next',
    small: '3 outs · No runs',
  });
  s = play('baseball', ['A', 'B'], {}, [D(1), D(0, 0), D(0, 0), D(0, 0), NEXT]);
  assert.equal(s.outs, 0);
  assert.equal(s.batting, 1);
  assert.equal(s.current, 1);
  assert.equal(s.pendingHalfInning, false);
  assert.match(game.hint(s), /New half-inning: B batting\./);

  s = play('baseball', ['A', 'B'], { halfInning: 'outs' }, [
    D(0, 0), D(0, 0), D(0, 0), NEXT,
    D(1), D(1), D(1),
  ]);
  assert.equal(s.lastVisit.auto, true);
  assert.equal(game.call(s), 'Single!', 'an ordinary visit should announce its own result');

  s = play('baseball', ['A', 'B'], { halfInning: 'darts' }, [
    D(1), D(1), D(0, 0),
    D(1, 3), D(1), D(0, 0),
  ]);
  assert.deepEqual(s.runs, [0, 1]);
  assert.equal(s.outs, 0);
  assert.equal(s.inning, 2);
  assert.equal(s.batting, 0);
  assert.equal(s.current, 0);
  const firstDartHalf = play('baseball', ['A', 'B'], { halfInning: 'darts' }, [
    D(1), D(1), D(0, 0),
  ]);
  assert.deepEqual(game.visitFeedback(firstDartHalf, s), {
    player: 1, text: '1 run', small: '2 hits', next: 'A bats next',
  });

  s = play('baseball', ['A', 'B'], {}, miss3);
  assert.equal(game.call(s), 'Third out! Side retired.');
  const beforeThreeUp = play('baseball', ['A', 'B'], {}, miss3.slice(0, 2));
  assert.deepEqual(game.visitFeedback(beforeThreeUp, s), {
    player: 0,
    text: 'Side retired!', next: 'B bats next',
    small: '3 outs · No runs',
  });

  s = play('baseball', ['A', 'B'], {}, [...Array.from({ length: 54 }, () => D(0, 0)), NEXT]);
  assert.equal(s.inning, 10);
  assert.equal(s.winner, null);
  assert.deepEqual(game.highlights(s), [{ seg: 1, tone: 'goal' }, { seg: 25, mult: 2, tone: 'hint' }]);
  const winningHalfLog = [
    ...Array.from({ length: 54 }, () => D(0, 0)),
    D(1, 3), D(1), D(0, 0), ...miss3, ...miss3, NEXT,
  ];
  const beforeWinningOut = play('baseball', ['A', 'B'], {}, winningHalfLog.slice(0, -4));
  s = play('baseball', ['A', 'B'], {}, winningHalfLog);
  assert.equal(s.winner, 0);
  assert.equal(game.result(s), 'A wins with one run.');
  assert.equal(game.call(s), 'Ballgame over.');
  assert.equal(game.visitFeedback(beforeWinningOut, s).showOnFinish, true);
  assert.match(game.visitFeedback(beforeWinningOut, s).next, /Ballgame over/);
});

test('World of Sports hints name the player, role and next action', () => {
  const football = gameById('football-soccer');
  const footballState = { ...football.init(2), players: ['Jack', 'Sam'], current: 0 };
  assert.equal(football.hint(footballState), 'Jack: hit the bull to win possession.');
  footballState.possession = 1;
  assert.equal(football.hint(footballState), 'Jack: hit the bull to tackle Sam and take possession.');
  footballState.possession = 0;
  assert.equal(football.hint(footballState), 'Jack has possession: hit any double to score.');

  const cricket = gameById('english-cricket');
  const cricketState = { ...cricket.init(2), players: ['Jack', 'Sam'], current: 0 };
  assert.equal(cricket.hint(cricketState), 'Jack batting: score more than 40 this visit.');
  cricketState.current = 1;
  assert.equal(cricket.hint(cricketState), 'Sam bowling to Jack: hit the bull to take wickets.');

  const baseball = gameById('baseball');
  const baseballState = { ...baseball.init(2), players: ['Jack', 'Sam'], current: 0 };
  assert.equal(baseball.hint(baseballState), 'Jack · Hit 1 to advance runners. Inner bull for a home run.');

  const aussie = gameById('aussie-rules');
  const aussieState = { ...aussie.init(2), players: ['Jack', 'Sam'], current: 0, round: 1 };
  assert.equal(aussie.hint(aussieState), 'Jack · Hit 20 for a goal or 5/1 for a behind.');
});

const miss3 = [D(0, 0), D(0, 0), D(0, 0)];
test("bob's 27: hits add, a blank visit takes the double away", () => {
  let s = play('bobs27', ['A'], {}, [D(1, 2), D(5), D(5)]);
  assert.equal(s.score[0], 29); assert.equal(s.target[0], 2);
  s = play('bobs27', ['A'], {}, [D(1, 2), D(5), D(5), ...miss3]);
  assert.equal(s.score[0], 25);
  s = play('bobs27', ['A'], {}, [D(1, 2), D(5), D(5), D(2, 2), D(2, 2), D(0, 0)]);
  assert.equal(s.score[0], 37);
});
test("bob's 27: Next after one dart still costs the double", () => {
  const s = play('bobs27', ['A'], {}, [D(0, 0), NEXT]);
  assert.equal(s.score[0], 25);
});
test("bob's 27: undoing the third dart gives the penalty back", () => {
  const s = play('bobs27', ['A'], {}, [D(0, 0), D(0, 0)]);
  assert.equal(s.score[0], 27);
});
test("bob's 27: falling to zero ends a solo game", () => {
  // 27 -2 -4 -6 -8 -10 = -3, out at D5
  const s = play('bobs27', ['A'], {}, Array(5).fill(miss3).flat());
  assert.equal(s.score[0], -3); assert.equal(s.winner, 0);
  assert.ok(gameById('bobs27').result(s));
});
test("bob's 27: one player out, the other plays on and wins", () => {
  const log = [];
  for (let r = 0; r < 5; r++) log.push(...miss3, D(r + 1, 2), D(0, 0), D(0, 0));
  const s = play('bobs27', ['A', 'B'], {}, log);
  assert.equal(s.winner, null); assert.equal(s.current, 1);  // A is passed over
});
test("bob's 27: a full round without the bull ends after D20", () => {
  const log = [];
  for (let d = 1; d <= 20; d++) log.push(D(d, 2), D(0, 0), D(0, 0));
  const s = play('bobs27', ['A'], { bull: 'no' }, log);
  assert.equal(s.score[0], 27 + 420); assert.equal(s.winner, 0);
});
test("bob's 27: the bull is the last double, and the game goes on past zero if asked", () => {
  const log = [];
  for (let d = 1; d <= 20; d++) log.push(D(d, 2), D(0, 0), D(0, 0));
  let s = play('bobs27', ['A'], {}, log);
  assert.equal(s.winner, null); assert.deepEqual(gameById('bobs27').target(s), { seg: 25, mult: 2 });
  assert.equal(gameById('bobs27').aim(s), 'Bull');
  s = play('bobs27', ['A'], { zero: 'on' }, Array(6).fill(miss3).flat());
  assert.equal(s.winner, null); assert.equal(gameById('bobs27').aim(s), 'Double 7');
});

test('shanghai: only the round number scores', () => {
  const s = play('shanghai', ['A'], {}, [D(1, 3), D(20, 3), D(1)]);
  assert.equal(s.total[0], 4);
});
test('shanghai: single, double and treble wins outright', () => {
  const s = play('shanghai', ['A', 'B'], {}, [D(1), D(1, 2), D(1, 3)]);
  assert.equal(s.winner, 0); assert.equal(s.shanghais[0], 1);
  assert.equal(gameById('shanghai').result(s), 'Shanghai! A wins');
});
test('shanghai: with the rule off it is just points', () => {
  const log = [D(1), D(1, 2), D(1, 3), ...Array(18).fill(D(0, 0))];
  const s = play('shanghai', ['A'], { shanghai: 'no' }, log);
  assert.equal(s.total[0], 6); assert.equal(s.winner, 0);
  assert.equal(s.shanghais[0], 1);
  assert.equal(gameById('shanghai').result(s), 'You finished on 6.');
});
test('shanghai: Next after one dart ends the visit', () => {
  const s = play('shanghai', ['A'], {}, [D(1), NEXT]);
  assert.equal(s.round, 2);
});
test('shanghai: two players, the highest total wins and a tie goes to the earlier player', () => {
  // 7 rounds: A hits the round's number once a visit, B twice
  const rounds = (a, b) => Array.from({ length: 7 }, (_, r) => [
    ...a.map(() => D(r + 1)), ...Array(3 - a.length).fill(D(0, 0)),
    ...b.map(() => D(r + 1)), ...Array(3 - b.length).fill(D(0, 0))]).flat();
  let s = play('shanghai', ['A', 'B'], {}, rounds([1], [1, 1]));
  assert.deepEqual(s.total, [28, 56]); assert.equal(s.winner, 1);
  s = play('shanghai', ['A', 'B'], {}, rounds([1, 1], [1, 1]));
  assert.deepEqual(s.total, [56, 56]); assert.equal(s.winner, 0);
  assert.equal(gameById('shanghai').result(s), 'A wins with 56.');
  s = play('shanghai', ['A', 'B'], {}, rounds([1], [1, 1]).slice(0, -3));  // not finished until B's last visit
  assert.equal(s.winner, null);
});

test('bermuda: hits score, a blank visit halves', () => {
  let s = play('bermuda', ['A'], {}, [D(12), D(12, 3), D(0, 0)]);
  assert.equal(s.total[0], 48);
  s = play('bermuda', ['A'], {}, [D(12), D(12, 3), D(0, 0), D(1), D(1), D(1)]);
  assert.equal(s.total[0], 24); assert.equal(s.halved[0], 1);
});
test('bermuda: any double and any treble rounds', () => {
  const to4 = [D(12), D(0, 0), D(0, 0), D(13), D(0, 0), D(0, 0), D(14), D(0, 0), D(0, 0)];
  const s = play('bermuda', ['A'], {}, [...to4, D(20, 2), D(25, 2), D(5)]);
  assert.equal(s.total[0], 12 + 13 + 14 + 40 + 50);
});
test('bermuda: Next after one miss halves, undo gives it back', () => {
  assert.equal(play('bermuda', ['A'], {}, [D(12), D(0, 0), D(0, 0), D(0, 0), NEXT]).total[0], 6);
  assert.equal(play('bermuda', ['A'], {}, [D(12), D(0, 0), D(0, 0), D(0, 0), D(0, 0)]).total[0], 12);
});
test('bermuda: ends after the bull round', () => {
  const s = play('bermuda', ['A'], {}, Array(39).fill(D(0, 0)));
  assert.equal(s.winner, 0); assert.equal(s.total[0], 0);
});
test('bermuda: two players, the highest total wins', () => {
  // B scores 36 in round 1 and halves away to nothing, then hits the bull in round 13; A never hits
  const log = [...Array(3).fill(D(0, 0)), D(12), D(12), D(12), ...Array(66).fill(D(0, 0)),
    ...Array(3).fill(D(0, 0)), D(25, 2), D(0, 0), D(0, 0)];
  let s = play('bermuda', ['A', 'B'], {}, log);
  assert.deepEqual(s.total, [0, 50]); assert.equal(s.winner, 1);
  assert.equal(gameById('bermuda').result(s), 'B wins with 50.');
  s = play('bermuda', ['A', 'B'], {}, log.slice(0, -3));  // not finished until B's last visit
  assert.equal(s.winner, null);
});

test('segment: points by multiplier on the chosen bed only', () => {
  const s = play('segment', ['A'], { seg: 20, counts: 'any', darts: 30 }, [D(20, 3), D(20), D(5)]);
  assert.equal(s.points[0], 4); assert.equal(s.hits[0], 2); assert.equal(s.thrown[0], 3);
});
test('segment: trebles only ignores singles', () => {
  const s = play('segment', ['A'], { seg: 19, counts: 'treble', darts: 30 }, [D(19), D(19, 3), D(19, 2)]);
  assert.equal(s.points[0], 3);
});
test('segment: trebles on the bull means the inner bull', () => {
  const s = play('segment', ['A'], { seg: 25, counts: 'treble', darts: 30 }, [D(25, 2), D(25), D(25, 2)]);
  assert.equal(s.points[0], 4); assert.equal(s.hits[0], 2);
  const g = gameById('segment');
  assert.deepEqual(g.target(s), { seg: 25, mult: 2 });
  assert.equal(g.aim(s), 'bull'); assert.doesNotMatch(g.hint(s), /treble/);
});
test('clock: Round the World names the ring and lights the bed', () => {
  const g = gameById('clock');
  let s = play('clock', ['A'], { skip: 'no', hit: 'double' }, [D(1, 2), D(2, 2), D(3, 2), D(4, 2)]);
  assert.equal(g.aim(s), 'Double 5'); assert.equal(g.hint(s), 'Aim for Double 5');
  assert.equal(g.summary(s, 0).big, 'D5'); assert.deepEqual(g.target(s), { seg: 5, mult: 2 });
  s = play('clock', ['A'], { skip: 'no', hit: 'treble' }, [D(1, 3)]);
  assert.equal(g.aim(s), 'Treble 2'); assert.equal(g.summary(s, 0).big, 'T2'); assert.deepEqual(g.target(s), { seg: 2, mult: 3 });
  assert.equal(g.aim({ ...s, target: [25] }), 'Bull'); assert.deepEqual(g.target({ ...s, target: [25] }), { seg: 25, mult: 1 });
  s = play('clock', ['A'], { skip: 'no' }, [D(1)]);
  assert.equal(g.aim(s), '2'); assert.equal(g.target(s), null);
});
test('clock: the options summary says each thing once', () => {
  const [skip, hit] = gameById('clock').options;
  assert.equal(hit.brief('any'), ''); assert.equal(skip.brief('yes', { hit: 'any' }), 'Doubles & trebles jump ahead');
  assert.equal(skip.brief('yes', { hit: 'double' }), ''); assert.equal(hit.brief('treble'), 'Trebles only');
});
test('segment: ends after the set number of darts', () => {
  const s = play('segment', ['A'], { seg: 25, counts: 'any', darts: 30 }, Array(30).fill(D(25, 2)));
  assert.equal(s.winner, 0); assert.equal(s.points[0], 60);
});
test('segment: two players, most points wins, a tie goes to the first', () => {
  const opts = { seg: 20, counts: 'any', darts: 30 };
  const turn = (...ds) => [...ds, ...Array(3 - ds.length).fill(D(0, 0))];
  const log = [];
  for (let r = 0; r < 10; r++) log.push(...turn(D(20)), ...turn(r === 9 ? D(20, 3) : D(20)));
  let s = play('segment', ['A', 'B'], opts, log.slice(0, -3));
  assert.equal(s.winner, null);  // not over until B's last darts
  s = play('segment', ['A', 'B'], opts, log);
  assert.equal(s.winner, 1); assert.equal(s.points[1], 12);
  assert.match(gameById('segment').result(s), /B wins/);
  s = play('segment', ['A', 'B'], opts, [...Array(10).fill(turn(D(20))).flat(), ...Array(10).fill(turn(D(20))).flat()]);
  assert.equal(s.winner, 0);
});

test('99 darts: hits anywhere in the number, counted by ring', () => {
  const s = play('d99', ['A'], { seg: 20, darts: 33 }, [D(20), D(20, 2), D(20, 3), D(1), D(0, 0), D(20, 3)]);
  assert.deepEqual([s.hits[0], s.thrown[0], s.by[0]], [4, 6, [2, 1, 1, 2]]);
  assert.deepEqual([s.points[0], s.bestStreak[0], s.streak[0]], [9, 3, 1]);
  assert.equal(s.winner, null);
  assert.match(gameById('d99').summary(s, 0).small, /S 1 · D 1 · T 2 · 6 of 33 thrown · 67%/);
});
test('99 darts: each player keeps their own run across visits, including after undo', () => {
  const log = [D(20), D(20, 3), D(5)];
  const get = () => play('d99', ['A', 'B'], {}, log);
  const game = gameById('d99');
  assert.equal(game.summary(get(), 0).big, 2);
  assert.match(game.summary(get(), 0).small, /^4 points · Best streak 2/);
  log.push(D(20), D(20), D(20, 2), D(1), D(20), D(5), D(20, 3), D(0, 0));
  const s = get();
  assert.deepEqual(s.bestStreak, [2, 4]);
  assert.deepEqual(s.streak, [0, 0]);
  assert.deepEqual(s.points, [5, 7]);
  assert.match(game.panel(s), /<td>7<\/td><td>4<\/td>/);
  log.pop();
  assert.deepEqual(get().streak, [0, 4]);
});
test('99 darts: ends after the set number of darts; on the bull, 25 and bull', () => {
  const s = play('d99', ['A'], { seg: 25, darts: 33 }, [...Array(32).fill(D(25)), D(25, 2)]);
  assert.equal(s.winner, 0); assert.deepEqual(s.by[0], [0, 32, 1, 0]);
  assert.deepEqual([s.points[0], s.bestStreak[0]], [34, 33]);
  assert.equal(gameById('d99').result(s), 'You hit 33 of 33 in the bull (100%).');
});
test('99 darts: most hits wins, then more trebles', () => {
  const opts = { seg: 19, darts: 33 };
  const visit = d => [d, d, d];
  let log = [];
  for (let r = 0; r < 11; r++) log.push(...visit(D(19)), ...visit(r === 10 ? D(19, 3) : D(19)));
  let s = play('d99', ['A', 'B'], opts, log.slice(0, -1));
  assert.equal(s.winner, null);  // not over until B's last dart
  s = play('d99', ['A', 'B'], opts, log);
  assert.equal(s.winner, 1);  // 33 hits each, B has the trebles
  assert.match(gameById('d99').result(s), /^B wins with 33 of 33 in the 19/);
  assert.match(gameById('d99').panel(s), /Trebles/);
});

test('bullseye: 2 pts bull, 1 pt outer bull, darts limit and target score race', () => {
  let s = play('bullseye', ['A'], { mode: 'darts', darts: 30 }, [D(25, 2), D(25, 1), D(20, 3)]);
  assert.deepEqual([s.points[0], s.bulls[0], s.outer[0], s.thrown[0]], [3, 1, 1, 3]);
  assert.equal(s.winner, null);
  assert.match(gameById('bullseye').summary(s, 0).small, /Bull 1 · 25 1 · 67% · 3 of 30 darts/);

  // Darts limit: inner bulls break ties.
  const visit = d => [d, d, d];
  const log = [];
  // 10 rounds of 3 darts each = 30 darts. A hits 1 bull + 2 misses (2 pts/visit -> 20 pts, 10 bulls);
  // B hits 2 outer bulls + 1 miss (2 pts/visit -> 20 pts, 0 bulls).
  for (let r = 0; r < 10; r++) {
    log.push(D(25, 2), D(0, 0), D(0, 0));
    log.push(D(25, 1), D(25, 1), D(0, 0));
  }
  s = play('bullseye', ['A', 'B'], { mode: 'darts', darts: 30 }, log.slice(0, -1));
  assert.equal(s.winner, null);
  s = play('bullseye', ['A', 'B'], { mode: 'darts', darts: 30 }, log);
  assert.equal(s.winner, 0);
  assert.match(gameById('bullseye').result(s), /^A wins with 20 points/);

  // Target score race: first to reach target wins immediately.
  s = play('bullseye', ['A', 'B'], { mode: 'race', target: 15 }, [
    ...visit(D(25, 2)),  // A: 6
    ...visit(D(25, 1)),  // B: 3
    ...visit(D(25, 2)),  // A: 12
    ...visit(D(25, 2)),  // B: 9
    D(25, 2), D(25, 1),  // A: 15 -> wins on dart 8
  ]);
  assert.equal(s.winner, 0);
  assert.equal(s.points[0], 15);
  assert.match(gameById('bullseye').result(s), /^A wins, reaching 15 in 8 darts\./);
});

test('random checkout: targets are seeded, in range and finishable', () => {
  const a = rcTargets(12345, 'mid', 20);
  assert.equal(a.length, 20);
  assert.deepEqual(a, rcTargets(12345, 'mid', 20));
  assert.ok(a.every(t => t >= 41 && t <= 100 && checkout(t, 3, true)));
  assert.ok(rcTargets(1, 'high', 50).every(t => t >= 101 && t <= 170 && checkout(t, 3, true)));
  assert.ok(rcTargets(1, 'low', 50).every(t => t >= 2 && t <= 40));
  assert.notDeepEqual(rcTargets(1, 'all', 20), rcTargets(2, 'all', 20));
});
test('random checkout: finishing on a double counts and moves on', () => {
  const opts = { range: 'low', darts: 6, count: 10, seed: 7 };
  const t = rcTargets(7, 'low', 10)[0];
  const route = checkout(t, 3, true);  // [{seg, mult}, …]
  const s = play('rcheckout', ['A'], opts, route.map(d => D(d.seg, d.mult)));
  assert.equal(s.made[0], 1); assert.equal(s.tried[0], 1); assert.equal(s.left[0], rcTargets(7, 'low', 10)[1]);
  assert.equal(s.dartsMade[0], route.length);
  assert.equal(gameById('rcheckout').left(s), rcTargets(7, 'low', 10)[1]);
});
test('random checkout: out of darts is a miss', () => {
  const s = play('rcheckout', ['A'], { range: 'low', darts: 3, count: 10, seed: 7 }, [D(0, 0), D(0, 0), D(0, 0)]);
  assert.equal(s.made[0], 0); assert.equal(s.tried[0], 1);
  assert.equal(s.left[0], rcTargets(7, 'low', 10)[1]);
});
test('random checkout: a bust resets the visit and uses it up', () => {
  const t = rcTargets(7, 'low', 10)[0];
  let s = play('rcheckout', ['A'], { range: 'low', darts: 6, count: 10, seed: 7 }, [D(20, 3)]);  // over any low target
  assert.equal(s.left[0], t); assert.equal(s.used[0], 3); assert.equal(s.tried[0], 0);
  s = play('rcheckout', ['A'], { range: 'low', darts: 3, count: 10, seed: 7 }, [D(20, 3)]);
  assert.equal(s.tried[0], 1); assert.equal(s.made[0], 0);
});

// Plays a whole game: plan(s, p) gives the darts of the current player's next visit.
function playOut(players, opts, plan) {
  const m = newMatch('rcheckout', players, opts);
  for (let n = 0; n < 500; n++) {
    const s = compute(m);
    if (s.winner != null) return s;
    if (s.turnOver) m.log.push(NEXT);  // checked out: pull the darts first
    else m.log.push(...plan(s, s.current));
  }
  throw new Error('the game never ended');
}
const M = D(0, 0);
const routeTo = left => checkout(left, 3, true).map(d => D(d.seg, d.mult));

test('random checkout: a game ends once everyone has had every target; most made wins', () => {
  const opts = { range: 'mid', darts: 3, count: 10, seed: 99 };
  let s = playOut(['A', 'B'], opts, (s, p) => (p === 1 ? routeTo(s.left[p]) : [M, M, M]));
  assert.equal(s.winner, 1); assert.deepEqual(s.made, [0, 10]); assert.deepEqual(s.tried, [10, 10]);
  assert.match(gameById('rcheckout').result(s), /^B wins/);
  s = playOut(['A'], opts, s => routeTo(s.left[0]));
  assert.equal(s.winner, 0); assert.equal(s.made[0], 10);
  assert.match(gameById('rcheckout').result(s), /10 of 10/);
});
test('random checkout: equal checkouts go to fewer darts, then to the first player', () => {
  const opts = { range: 'low', darts: 6, count: 10, seed: 3 };
  // A wastes a visit on every target; B goes straight out: 10 each, B in fewer darts
  let s = playOut(['A', 'B'], opts, (s, p) => (p === 0 && s.used[p] === 0 ? [M, M, M] : routeTo(s.left[p])));
  assert.deepEqual(s.made, [10, 10]); assert.ok(s.dartsMade[1] < s.dartsMade[0]);
  assert.equal(s.winner, 1);
  s = playOut(['A', 'B'], opts, (s, p) => routeTo(s.left[p]));
  assert.equal(s.winner, 0);
});

const T20x3 = [D(20, 3), D(20, 3), D(20, 3)];
test('gotcha: matching a score sends the other player back to zero', () => {
  const s = play('gotcha', ['A', 'B'], {}, [...T20x3, ...T20x3]);
  assert.deepEqual(s.score, [0, 180]);
  assert.equal(gameById('gotcha').call(s), 'Gotcha! A back to zero');
});
test('gotcha: going over is a bust, exactly the target wins', () => {
  let s = play('gotcha', ['A', 'B'], {}, [...T20x3, D(1), NEXT, D(20, 3), D(20, 3), D(20, 3)]);
  // A 180, B 1, A 360 > 301: bust back to 180
  assert.equal(s.score[0], 180); assert.equal(s.bust, 0);
  s = play('gotcha', ['A', 'B'], {}, [...T20x3, D(1), NEXT, D(20, 3), D(20, 3), D(1)]);
  assert.equal(s.score[0], 301); assert.equal(s.winner, 0);
});
test('gotcha: a miss does not send anyone back, and a game needs two players', () => {
  const s = play('gotcha', ['A', 'B'], {}, [D(0, 0), D(0, 0), D(0, 0), D(0, 0)]);
  assert.deepEqual(s.score, [0, 0]);
  assert.equal(canStart(gameById('gotcha'), 1), false);
  assert.equal(canStart(gameById('gotcha'), 2), true);
  assert.equal(canStart(gameById('x01'), 1), true);
});
test('gotcha: a bust voids the whole visit, including a player it sent back to zero', () => {
  // Target 100. A scores 60. B's first dart matches it (A to zero), B's second goes over: both are put back.
  const s = play('gotcha', ['A', 'B'], { target: 100 }, [D(20, 3), D(0, 0), D(0, 0), D(20, 3), D(20, 3)]);
  assert.deepEqual(s.score, [60, 0]);
  assert.equal(s.bust, 1);
  assert.equal(gameById('gotcha').call(s), '');
});
test('needsMore only shows for a game that needs more players', () => {
  assert.equal(needsMore(gameById('gotcha'), 0), true);
  assert.equal(needsMore(gameById('gotcha'), 2), false);
  assert.equal(needsMore(gameById('x01'), 0), false);
});

test('killer needs two players: alone, the first dart after the numbers would win it', () => {
  assert.equal(canStart(gameById('killer'), 1), false);
  assert.equal(canStart(gameById('killer'), 2), true);
  assert.equal(needsMore(gameById('killer'), 1), true);
  assert.equal(needsMore(gameById('killer'), 2), false);
});

test('every option of every game says in a sentence what each of its settings means', () => {
  for (const g of GAMES) {
    const defaults = Object.fromEntries(g.options.map(o => [o.key, o.default]));
    const settings = o => (o.choices ? o.choices.map(c => c[0]) : [o.min, o.default, o.max]);
    for (const o of g.options) {
      assert.equal(typeof o.help, 'function', `${g.id}: ${o.label} has no help`);
      // each setting, as the others stand and with each of the others moved in turn (some depend on another)
      const rest = [defaults, ...g.options.filter(x => x !== o).flatMap(x => settings(x).map(v => ({ ...defaults, [x.key]: v })))];
      for (const v of settings(o)) for (const opts of rest) {
        const said = o.help(v, { ...opts, [o.key]: v });
        assert.match(said, /^[A-Z0-9][^]*\.$/, `${g.id}: ${o.label} at ${v} says "${said}"`);
        assert.doesNotMatch(said, /undefined|NaN|null/, `${g.id}: ${o.label} at ${v} says "${said}"`);
      }
    }
  }
  const help = (id, key, v, opts = {}) => gameById(id).options.find(o => o.key === key).help(v, { ...opts, [key]: v });
  assert.match(help('x01', 'legs', 3, { sets: 1 }), /3 legs wins the match/);
  assert.match(help('x01', 'legs', 3, { sets: 2 }), /3 legs wins the set/);
  assert.match(help('x01', 'sets', 1, { legs: 3 }), /legs alone/);
  assert.match(help('clock', 'skip', 'yes', { hit: 'any' }), /two numbers and a treble three/);
  assert.match(help('clock', 'skip', 'yes', { hit: 'double' }), /no difference/);
  assert.match(help('segment', 'counts', 'treble', { seg: 20 }), /treble scores, 3/);
  assert.match(help('segment', 'counts', 'treble', { seg: 25 }), /no treble/);
  assert.match(help('c121', 'dec', 0), /back to the start/);
  assert.match(help('segment', 'darts', 99), /33 visits/);
});

test('every game has its rules on web/rules.html, under its id, with each option it has', async () => {
  const { readFile } = await import('node:fs/promises');
  const page = await readFile(new URL('../web/rules.html', import.meta.url), 'utf8');
  for (const g of LISTED_GAMES) {
    const at = page.indexOf(`<section id="${g.id}">`);
    assert.ok(at >= 0, `rules.html has no section for ${g.id}`);
    const section = page.slice(at, page.indexOf('</section>', at));
    assert.ok(section.includes(`<h2>${g.name.replace(/&/g, '&amp;')}</h2>`), `${g.id}: the section is headed with the game's name`);
    for (const o of g.options) assert.ok(section.includes(`<b>${o.label.replace(/&/g, '&amp;')}`), `${g.id}: rules.html says nothing about ${o.label}`);
    assert.ok(page.includes(`href="#${g.id}"`), `rules.html's list at the top leaves out ${g.id}`);
  }
});

test('Zombie Siege has its rules on web/rules.html, kept hidden while the game is off the menu', async () => {
  const { readFile } = await import('node:fs/promises');
  const page = await readFile(new URL('../web/rules.html', import.meta.url), 'utf8');
  const g = gameById('zombies');
  const at = page.search(/<div hidden data-feature="zombies">\s+<section id="zombies">/);
  assert.ok(at >= 0, 'rules.html has a hidden section for zombies');
  const section = page.slice(at, page.indexOf('</section>', at));
  assert.ok(section.includes(`<h2>${g.name}</h2>`));
  for (const o of g.options) assert.ok(section.includes(`<b>${o.label}`), `rules.html says nothing about ${o.label}`);
  assert.ok(!page.includes('href="#zombies"'));
});

test('the comparison page and the app agree on features and mobile scorer labels', async () => {
  const { readFile } = await import('node:fs/promises');
  const { compareTable, COMPARE_CHECKED } = await import('../web/screens/compare.js');
  const page = await readFile(new URL('../web/compare.html', import.meta.url), 'utf8');
  const table = page.match(/<table class="scorers"[^>]*>[\s\S]*?<\/table>/)[0];
  const rows = html => [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map(([, row]) =>
    row.replace(/>\s+</g, '><').trim());
  assert.deepEqual(rows(table), rows(compareTable()));
  assert.match(table, /<th scope="row">Career Mode<\/th>\s*<td data-label="Darts S.A.M">[^<]*World Championship\*<\/td>/);
  assert.match(table, /<th scope="row">Training feedback<\/th>\s*<td data-label="Darts S.A.M">[^<]*weaker doubles/);
  for (const feature of ['voice activation', 'Zombie Siege (arcade)']) {
    assert.ok(table.includes(`${feature}*`), `missing upcoming feature: ${feature}`);
  }
  assert.ok(table.includes('account data export<'), 'the data export is out');
  for (const html of [page, compareTable()]) assert.ok(html.includes('* Coming soon to Darts S.A.M.'));
  assert.ok(page.includes(`>${COMPARE_CHECKED}</time>`));
  assert.doesNotMatch(table, /<a\b|[£€]/);
  assert.match(table, /<th scope="col">Scolia<\/th>/);
  assert.match(page, /<details class="compare-sources">[\s\S]*?href="https:\/\/scoliadarts\.com\/scolia-home2\/"/);
});

test('every page of the site has the same links at its foot, the rules among them', async () => {
  const { readFile } = await import('node:fs/promises');
  const foot = async name => {
    const page = await readFile(new URL(`../web/${name}.html`, import.meta.url), 'utf8');
    return page.slice(page.indexOf('<footer')).split('\n').find(line => line.includes('href="faq.html"'))?.trim();
  };
  const first = await foot('faq');
  assert.match(first, /href="rules\.html">Rules</);
  assert.match(first, /href="about\.html">About</);
  for (const name of ['about', 'rules', 'download', 'releases', 'opensource', 'privacy', 'compare', 'howto', 'autoscoring', 'obs', 'home', 'free-darts-scorer']) assert.equal(await foot(name), first, `${name}.html's foot`);
});

test('no score (forced next) works even straight after a three-dart visit', () => {
  const s = play('x01', ['A', 'B'], { start: 501, out: 'double' }, [
    D(20), D(20), D(20),        // A scores 60 (auto-advances to B)
    { t: 'next', force: true }, // B taps No score -> 3 misses, advances back to A
  ]);
  assert.deepEqual(s.score, [441, 501]);
  assert.deepEqual(s.thrown, [3, 3]);
  assert.equal(s.current, 0);
  assert.equal(s.lastVisit.player, 1);
  assert.equal(s.lastVisit.total, 0);
  assert.equal(s.throws.length, 6);
  assert.ok(s.throws.slice(3).every(t => t.player === 1 && t.seg === 0 && t.mult === 0));
});

test('bust event: start-of-visit and mid-visit in x01, c121, rcheckout and gotcha', async () => {
  const { matchSheet } = await import('../web/sync.js');
  const { endOf } = await import('../web/achievements.js');

  const x01 = gameById('x01');
  assert.equal(x01.canBust(play('x01', ['A'], { start: 501, out: 'double' }, [])), false);
  assert.equal(x01.canBust(play('x01', ['A'], { start: 501, out: 'double' }, [{ t: 'visit', total: 180 }, { t: 'visit', total: 141 }])), true); // 180 left

  // Start-of-visit bust (e.g. pad mode or board mode at 0 darts)
  const m1 = { ...newMatch('x01', ['A', 'B'], { start: 301, out: 'double' }), log: [{ t: 'visit', total: 180 }, { t: 'visit', total: 100 }, { t: 'bust' }] };
  const s1 = compute(m1);
  assert.deepEqual(s1.score, [121, 201]);
  assert.deepEqual(s1.thrown, [6, 3]);
  assert.equal(s1.bust, 0);
  assert.equal(s1.current, 1);
  const re1 = endOf(matchSheet(m1));
  assert.deepEqual(re1.score, s1.score);
  assert.deepEqual(re1.thrown, s1.thrown);
  assert.equal(re1.bust, 0);

  // Mid-visit bust (board mode after 1 dart): reverts score and points
  const m2 = { ...newMatch('x01', ['A', 'B'], { start: 301, out: 'double' }), log: [{ t: 'visit', total: 180 }, { t: 'visit', total: 100 }, D(20), { t: 'bust' }] };
  const s2 = compute(m2);
  assert.deepEqual(s2.score, [121, 201]);
  assert.deepEqual(s2.points, [180, 100]);
  assert.deepEqual(s2.thrown, [6, 3]);
  assert.equal(s2.bust, 0);
  assert.equal(s2.current, 1);
  const re2 = endOf(matchSheet(m2));
  assert.deepEqual(re2.score, s2.score);
  assert.deepEqual(re2.thrown, s2.thrown);
  assert.equal(re2.bust, 0);

  // Consecutive busts by two different players both count
  const sBoth = play('x01', ['A', 'B'], { start: 301, out: 'double' }, [{ t: 'visit', total: 180 }, { t: 'visit', total: 180 }, { t: 'bust' }, { t: 'bust' }]);
  assert.deepEqual(sBoth.thrown, [6, 6]);
  assert.equal(sBoth.bust, 1);
  assert.equal(sBoth.current, 0);

  // 121 Checkout bust uses 3 darts and resets left
  const sc = play('c121', ['A'], { start: 121, darts: 9, rounds: 5, dec: 1 }, [D(20), { t: 'bust' }]);
  assert.equal(sc.left[0], 121);
  assert.equal(sc.used[0], 3);
  assert.equal(sc.bust, 0);

  // Gotcha mid-visit bust restores everyone's score (including anyone sent back to zero)
  const sg = play('gotcha', ['A', 'B'], { target: 301 }, [
    D(20), D(0, 0), D(0, 0),    // A: 20
    D(20), { t: 'bust' },       // B hits 20 (sends A to 0), then busts -> A restored to 20, B back to 0
  ]);
  assert.deepEqual(sg.score, [20, 0]);
  assert.equal(sg.bust, 1);
  assert.equal(sg.current, 0);
});

test('x01: maxDarts per leg awards the leg to the lowest remaining score', () => {
  // 2-player, 1-leg match with 30-dart cap: player B scores more and wins at 30 darts each
  const visits = [];
  for (let i = 0; i < 10; i++) visits.push({ t: 'visit', total: 20 }, { t: 'visit', total: 30 });
  const s = play('x01', ['A', 'B'], { start: 501, out: 'double', maxDarts: 30 }, visits);
  assert.equal(s.winner, 1);
  assert.equal(s.capWin, true);
  assert.deepEqual(s.score, [301, 201]);
  assert.deepEqual(s.legThrown, [30, 30]);

  // Multi-leg match: cap triggers leg 1 win for A (lowest score), resets legThrown and scores for leg 2
  const multi = [];
  for (let i = 0; i < 10; i++) multi.push({ t: 'visit', total: 40 }, { t: 'visit', total: 20 });
  const sm = play('x01', ['A', 'B'], { start: 501, legs: 2, out: 'double', maxDarts: 30 }, multi);
  assert.equal(sm.winner, null);
  assert.deepEqual(sm.legs, [1, 0]);
  assert.equal(sm.legWon.player, 0);
  assert.equal(sm.legWon.cap, true);
  assert.equal(sm.current, 1);  // B starts leg 2
  assert.deepEqual(sm.score, [501, 501]);
  assert.deepEqual(sm.legThrown, [0, 0]);
});

test('daily warm-up steps initialize with valid options (121 is 10 goes, 12 darts)', () => {
  const c121Step = WARMUP_STEPS.find(s => s.gameId === 'c121');
  assert.ok(c121Step);
  assert.deepEqual(c121Step.opts, { start: 121, darts: 12, inc: 1, dec: 1, rounds: 10 });

  for (const step of WARMUP_STEPS) {
    const s = play(step.gameId, ['A'], { ...step.opts }, [D(20)]);
    assert.equal(s.winner, null);
  }
  const s121 = play('c121', ['A'], { ...c121Step.opts }, [D(20, 3)]);
  assert.deepEqual(s121.target, [121]);
  assert.deepEqual(s121.left, [61]);
  assert.equal(s121.opts.darts, 12);
  assert.equal(s121.opts.rounds, 10);
});

test('short football and cricket games finish at the selected limits', () => {
  const players = ['A', 'B'];
  const misses = Array(3).fill(D(0, 0));
  const goals = [D(25), D(1, 2), D(2, 2), ...misses, D(3, 2)];
  assert.equal(play('football-soccer', players, { target: 3 }, goals).winner, 0);
  for (const wickets of [3, 5]) {
    const log = [...misses, ...Array(Math.ceil(wickets / 2)).fill(D(25, 2))];
    const s = play('english-cricket', players, { wickets }, log);
    assert.equal(s.inningsHandoff.innings, 1);
    assert.equal(s.lastVisitFeedback.text, wickets + ' wickets');
    const second = play('english-cricket', players, { wickets }, [...log, NEXT]);
    assert.equal(second.current, 1);
    assert.equal(second.batter, 1);
    const final = play('english-cricket', players, { wickets }, [...log, NEXT, ...log, NEXT]);
    assert.equal(final.winner, -1);
  }
});

test('short baseball allows a draw or gives both sides a runner in extras', () => {
  const game = gameById('baseball');
  const start = (tie, log) => play(game.id, ['A', 'B'], { innings: 3, halfInning: 'darts', tie }, log);
  const misses = Array(18).fill(D(0, 0));
  assert.equal(start('draw', misses.slice(0, 17)).winner, null);
  assert.equal(start('draw', misses).winner, -1);
  assert.deepEqual(start('extra', misses).bases, [false, false, false]);
  const top = start('runner', misses);
  assert.match(sportProgress('baseball', top), /Extra inning 4/);
  assert.deepEqual(top.bases, [false, true, false]);
  const hit = [...misses, D(4, 2), D(0, 0), D(0, 0)];
  const bottom = start('runner', hit);
  assert.deepEqual(bottom.runs, [1, 0]);
  assert.deepEqual(bottom.bases, [false, true, false]);
  assert.equal(start('runner', [...hit, ...misses.slice(0, 3)]).winner, 0);
});

test('beginner baseball gives each side a runner on third once per half-inning', () => {
  const opts = { innings: 3, runnerOnThird: true, tie: 'draw' };
  const hit = [D(1), D(0, 0), D(0, 0)];
  const top = play('baseball', ['A', 'B'], opts, hit);
  assert.deepEqual(top.runs, [1, 0]);
  assert.deepEqual(top.bases, [true, false, false]);
  const bottom = play('baseball', ['A', 'B'], opts, [...hit, D(0, 0), NEXT, D(1)]);
  assert.deepEqual(bottom.runs, [1, 1]);
});

test('Football house rules distinguish acquiring, keeping and losing the ball', () => {
  const game = (opts, log) => play('football-soccer', ['A', 'B'], opts, log);
  const pair = { gainBall: 'pair', goalDouble: 7, loseBall: true };
  const miss = D(0, 0);
  assert.equal(game(pair, [D(25)]).possession, null);
  assert.equal(game(pair, [D(25), miss, miss, D(25)]).possession, null);
  const won = [miss, D(25), D(25)];
  assert.equal(game(pair, won).possession, 0);
  const kept = [...won, miss, miss, miss];
  assert.equal(game(pair, [...kept, D(20, 2), miss, miss]).possession, null);
  assert.deepEqual(game(pair, [...kept, D(7, 2)]).goals, [1, 0]);
  assert.equal(game({ gainBall: 'inner' }, [D(25)]).possession, null);
  assert.deepEqual(game({ bullGoal: true }, [D(25, 2), D(25, 2)]).goals, [1, 0]);
});

test('English Cricket house rules handle wides, wickets and four innings', () => {
  const game = (opts, log) => play('english-cricket', ['A', 'B'], opts, log);
  const rules = { wickets: 3, allRuns: true, batTwice: true };
  const innings = n => [D(n), D(n), D(n), D(25, 2), D(25), NEXT];
  const final = game(rules, [1, 2, 5, 3].flatMap(innings));
  assert.deepEqual(final.runs, [18, 15]);
  assert.equal(final.winner, 0);
  assert.equal(final.innings, 4);
  const dismiss = game({ ...rules, missOut: true, batterBullOut: 'both' }, [D(4), D(25, 2), D(0, 0)]);
  assert.equal(dismiss.innings, 2);
  assert.deepEqual(dismiss.runs, [4, 0]);
  const wide = game({ wides: true }, [D(1), D(1), D(1), { ...D(5), x: 120, y: 0 }, D(8, 2), D(20)]);
  assert.deepEqual(wide.runs, [13, 0]);
  assert.match(sportProgress('english-cricket', game({ wickets: 11 }, [])), /11 wickets left/);
});

test('Baseball direct scoring, seventh inning and three-dart bull tiebreaks', () => {
  const game = (opts, log) => play('baseball', ['A', 'B'], opts, log);
  const misses = n => Array(n).fill(D(0, 0));
  const rules = { directRuns: true, halfInning: 'darts' };
  assert.deepEqual(game(rules, [D(1), D(1, 2), D(1, 3)]).runs, [6, 0]);
  assert.deepEqual(game(rules, [D(25, 2)]).runs, [0, 0]);
  assert.deepEqual(game({ ...rules, fourRunBull: true }, [D(25, 2)]).runs, [4, 0]);
  const seventh = game({ ...rules, stretch: true, innings: 7 }, [D(1, 3), D(1, 2), ...misses(37), D(7, 3), ...misses(2)]);
  assert.deepEqual(seventh.runs, [2, 3]);
  assert.equal(seventh.winner, 1);
  for (const halfInning of ['outs', 'darts']) {
    const opts = { innings: 3, halfInning, tie: 'bull', runnerOnThird: true };
    const extra = game(opts, misses(18));
    assert.equal(extra.current, 0);
    assert.deepEqual(extra.bases, [false, false, false]);
    assert.deepEqual(gameById('baseball').target(extra), { seg: 25, mult: 2 });
    const final = game(opts, [...misses(18), D(25), ...misses(2), D(25, 2), ...misses(2)]);
    assert.deepEqual(final.runs, [1, 2]);
    assert.equal(final.winner, 1);
  }
});

test('World of Sports recaps reward achievements and explain missed targets', () => {
  function recap(id, log, opts = {}) {
    const at = darts => play(id, ['A', 'B'], opts, darts);
    return gameById(id).visitFeedback(at(log.slice(0, -1)), at(log));
  }
  const blank = Array(3).fill(D(0, 0));
  const football = log => recap('football-soccer', log);
  const ball = [D(25), D(1), D(1), ...blank];
  assert.equal(football(ball).text, 'No tackle');
  assert.equal(football([...ball, D(1, 2), D(2, 2), D(3, 2)]).celebrate, true);
  assert.equal(football([D(25), D(20, 2), D(10, 2)]).text, '2 goals!');
  assert.equal(football([D(1), D(2), D(25)]).text, 'Possession won');

  const low = [D(20), D(10), D(5)];
  assert.equal(recap('english-cricket', low).small, 'Scored 35 · Need over 40');
  const all = recap('english-cricket', low, { allRuns: true });
  assert.equal(all.text, '35 runs');
  assert.equal(all.small, '');
  const ton = recap('english-cricket', [D(20, 3), D(20, 3), D(20)]);
  assert.match(ton.small, /Century!/);
  assert.equal(ton.celebrate, true);
  const three = recap('english-cricket', [...blank, D(25, 2), D(25), D(1)]);
  assert.equal(three.text, '3 wickets');
  assert.equal(three.celebrate, undefined);

  const loaded = [D(1), D(1), D(1), D(25, 2), D(1), D(1)];
  assert.equal(recap('baseball', loaded).text, 'Grand slam!');
  assert.equal(recap('baseball', loaded, { directRuns: true, fourRunBull: true }).text, 'Home run!');
  const trebles = Array(3).fill(D(1, 3));
  assert.equal(recap('baseball', trebles, { directRuns: true }).text, 'Perfect inning!');
  assert.equal(recap('baseball', trebles).celebrate, undefined);

  const max = recap('aussie-rules', Array(3).fill(D(20, 3)));
  assert.equal(max.text, '54 points');
  assert.match(max.small, /Maximum! · 9 goals/);
  assert.equal(recap('aussie-rules', Array(12).fill(D(0, 0))).text, 'Half time');
  assert.equal(recap('aussie-rules', Array(18).fill(D(0, 0))).text, 'Three-quarter time');
});

test('GME-01: Random Cricket uses 6 deterministic seeded targets plus bull', () => {
  const m1 = newMatch('cricket', ['A', 'B'], { targets: 'random', seed: 42 });
  const m2 = newMatch('cricket', ['A', 'B'], { targets: 'random', seed: 42 });
  const s1 = compute(m1), s2 = compute(m2);
  assert.deepEqual(s1.targets, s2.targets);
  assert.equal(s1.targets.length, 7);
  assert.equal(s1.targets.at(-1), 25);
  assert.equal(new Set(s1.targets).size, 7);
  assert.notDeepEqual(s1.targets, [20, 19, 18, 17, 16, 15, 25]);
  // Hitting the first random target marks it
  m1.log.push({ t: 'dart', seg: s1.targets[0], mult: 3, ts: 1 });
  assert.equal(compute(m1).marks[0][s1.targets[0]], 3);
});

test('GME-01: Spatial Around the Clock follows clockwise board order from 20 to 5 then bull', () => {
  const m = newMatch('clock', ['Sam'], { order: 'spatial', skip: 'no', hit: 'any' });
  assert.equal(compute(m).target[0], 20);
  m.log.push({ t: 'dart', seg: 20, mult: 1, ts: 1 });
  assert.equal(compute(m).target[0], 1);
  m.log.push({ t: 'dart', seg: 1, mult: 1, ts: 2 });
  assert.equal(compute(m).target[0], 18);
  m.log.push({ t: 'dart', seg: 18, mult: 1, ts: 3 });
  assert.equal(compute(m).target[0], 4);
});

test('GME-01: X01 Custom Bullseye house rules (50/100, 75, Bull-Out Only)', () => {
  // 50/100 Bull: outer bull = 50, inner bull = 100
  const m100 = newMatch('x01', ['Sam'], { start: 301, out: 'double', bull: '50_100' });
  m100.log.push({ t: 'dart', seg: 25, mult: 2, ts: 1 }, { t: 'dart', seg: 25, mult: 1, ts: 2 });
  assert.equal(compute(m100).score[0], 151);

  // 75 Triple Bull: outer bull = 25, inner bull = 75
  const m75 = newMatch('x01', ['Sam'], { start: 301, out: 'double', bull: '75' });
  m75.log.push({ t: 'dart', seg: 25, mult: 2, ts: 1 }, { t: 'dart', seg: 25, mult: 1, ts: 2 });
  assert.equal(compute(m75).score[0], 201);

  // Bull-Out Only: leaving < 50 or finishing on D20 busts; finishing on Bull wins
  const mb = newMatch('x01', ['Sam'], { start: 100, out: 'double', bull: 'bullout' });
  mb.log.push({ t: 'dart', seg: 20, mult: 3, ts: 1 });  // leaves 40 (< 50) -> bust!
  assert.equal(compute(mb).score[0], 100);
  const mb2 = newMatch('x01', ['Sam'], { start: 100, out: 'double', bull: 'bullout' });
  mb2.log.push({ t: 'dart', seg: 25, mult: 2, ts: 1 }, { t: 'dart', seg: 25, mult: 2, ts: 2 });
  assert.equal(compute(mb2).winner, 0);
});

test('GME-01: X01 Equal Darts gives trailing player one final visit to steal in fewer darts', () => {
  // P0 checks out in 2 darts (from 100: T20 D20); P1 steals in 1 dart (from 50? both start 100 -> P0 checks out in 3 darts, P1 steals in 2 darts!)
  const m = newMatch('x01', ['A', 'B'], { start: 100, out: 'double', equalDarts: true });
  // P0 checks out in 3 darts: 20, T16 (48), D16 (32) -> total 3 darts
  m.log.push(
    { t: 'dart', seg: 20, mult: 1, ts: 1 },
    { t: 'dart', seg: 16, mult: 3, ts: 2 },
    { t: 'dart', seg: 16, mult: 2, ts: 3 },
  );
  let s = compute(m);
  assert.equal(s.winner, null);  // not won yet: P1 gets equalizing visit
  assert.equal(s.current, 1);
  assert.ok(s.equalizer && s.equalizer.leader === 0 && s.equalizer.darts === 3);

  // P1 steals in 2 darts: T20 (60), D20 (40) -> 2 < 3 darts!
  m.log.push(
    { t: 'dart', seg: 20, mult: 3, ts: 4 },
    { t: 'dart', seg: 20, mult: 2, ts: 5 },
  );
  s = compute(m);
  assert.equal(s.winner, 1);

  // Tie on dart count goes to the first checkout (P0)
  const tie = newMatch('x01', ['A', 'B'], { start: 100, out: 'double', equalDarts: true });
  tie.log.push(
    { t: 'dart', seg: 20, mult: 3, ts: 1 },
    { t: 'dart', seg: 20, mult: 2, ts: 2 },  // P0 checks out in 2 darts
    { t: 'dart', seg: 20, mult: 3, ts: 3 },
    { t: 'dart', seg: 20, mult: 2, ts: 4 },  // P1 also checks out in 2 darts (not fewer)
  );
  assert.equal(compute(tie).winner, 0);
});

test('CHK-01: favourite double & dynamic solver adapt checkout routes per player and remapped rings', () => {
  // On 52: D20 fan gets 12 D20, D16 fan gets 20 D16
  assert.deepEqual(checkout(52, 2, 'double', 'standard', { favDouble: 20 }).map(label), ['12', 'D20']);
  assert.deepEqual(checkout(52, 2, 'double', 'standard', { favDouble: 16 }).map(label), ['20', 'D16']);
  // On 80: D10 fan gets T20 D10, D20 fan gets D20 D20
  assert.deepEqual(checkout(80, 2, 'double', 'standard', { favDouble: 10 }).map(label), ['T20', 'D10']);
  assert.deepEqual(checkout(80, 2, 'double', 'standard', { favDouble: 20 }).map(label), ['D20', 'D20']);
  // Remapped ring (VBD-01): dynamic solver finds valid finish
  const customRing = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const r = checkout(92, 2, 'double', 'standard', { ring: customRing, favDouble: 16 });
  assert.equal(r.length, 2);
  assert.equal(r.reduce((t, d) => t + value(d), 0), 92);
  assert.equal(r.at(-1).mult, 2);
});

test('CHK-01: setup-phase bogey avoidance dodges 169/168/166/165/163/162/159 in 171-350 range', () => {
  // 229 with 1 dart left: T20 leaves 169 (bogey) -> suggests T19 (leaves 172)
  const b1 = bogeyAdvice(229, 1);
  assert.ok(b1 && b1.avoids === 169 && b1.target.seg === 19 && b1.target.mult === 3);
  // 189 with 1 dart left: S20 leaves 169 (bogey) -> suggests T19
  const b2 = bogeyAdvice(189, 1);
  assert.ok(b2 && b2.avoids === 169 && b2.target.seg === 19);
  // 289 with 2 darts left: 2xT20 leaves 169 (bogey) -> suggests T19
  const b3 = bogeyAdvice(289, 2);
  assert.ok(b3 && b3.avoids === 169 && b3.target.seg === 19);
  // Normal non-bogey setup score returns null
  assert.equal(bogeyAdvice(240, 1), null);
  // Integrated into x01.hint() and x01.setupTarget()
  const g = gameById('x01');
  const m = newMatch('x01', ['Sam'], { start: 301, out: 'double' });
  m.log.push(D(20, 3), D(12, 1));  // 301 - 72 = 229 with 1 dart left
  const s = compute(m);
  assert.match(g.hint(s), /Avoid 169: aim T19/);
  assert.deepEqual(g.setupTarget(s), { seg: 19, mult: 3 });
  assert.deepEqual(g.tvCamera(s).target, { seg: 19, mult: 3 });
});

test('CHK-01: miss-safe adjacent-wire tips identify 16/8 on 48 and 8/16 on 44', () => {
  const t48 = safeTip(48, 2);
  assert.ok(t48);
  assert.deepEqual([t48.a, t48.b].sort((x, y) => x - y), [8, 16]);
  assert.equal(t48.leaveA === 32 || t48.leaveB === 32, true);
  assert.equal(t48.leaveA === 40 || t48.leaveB === 40, true);

  const t44 = safeTip(44, 2);
  assert.ok(t44);
  assert.deepEqual([t44.a, t44.b].sort((x, y) => x - y), [8, 16]);

  const g = gameById('x01');
  const m = newMatch('x01', ['Sam'], { start: 48, out: 'double' });
  assert.match(g.safeHint(compute(m)), /Aim 16\/8 wire \(16 → D16, 8 → D20\)/);
  // 1 dart left: no 2-dart wire tip
  assert.equal(safeTip(48, 1), null);
});

test('TRN-01: Line & Weight targets, scoring, diagonal switching, and horizontal/vertical drift readout', () => {
  const g = gameById('lineweight');
  assert.ok(g, 'lineweight game is registered');
  assert.equal(g.kind, 'training');

  // Vertical 20 -> Bull -> 3
  const m = newMatch('lineweight', ['Sam'], { pattern: 'vertical', goes: 5 });
  assert.deepEqual(g.target(compute(m)), { seg: 20, mult: 3 });
  // Throw slightly right (+6 mm) and low (-4 mm) at T20 (0, 103)
  m.log.push({ t: 'dart', seg: 20, mult: 3, x: 6, y: 99 });
  assert.deepEqual(g.target(compute(m)), { seg: 25, mult: 2 });
  // Throw slightly right (+4 mm) and low (-6 mm) at Bull (0, 0)
  m.log.push({ t: 'dart', seg: 25, mult: 1, x: 4, y: -6 });
  assert.deepEqual(g.target(compute(m)), { seg: 3, mult: 3 });
  // Throw slightly right (+8 mm) and low (-2 mm) at T3 (0, -103)
  m.log.push({ t: 'dart', seg: 3, mult: 1, x: 8, y: -105 });
  const s = compute(m);
  // T20 = 2 pts, outer bull = 1 pt, S3 = 1 pt => 4 pts, 3/3 hits
  assert.equal(s.points[0], 4);
  assert.equal(s.hits[0], 3);
  assert.match(g.summary(s, 0).small, /Line: 6 mm right/);
  assert.match(g.summary(s, 0).small, /Weight: 4 mm low/);
  assert.match(g.panel(s), /Drifting right/);
  assert.match(g.tipVoice(s), /Drifting right/);
  assert.equal(g.phone, undefined);

  // Diagonal alternates 18-Bull-7 (round 1) and 12-Bull-15 (round 2)
  const md = newMatch('lineweight', ['Sam'], { pattern: 'diagonal', goes: 5 });
  assert.deepEqual(g.target(compute(md)), { seg: 18, mult: 3 });
  md.log.push(D(18, 1), D(25, 2), D(7, 1));
  assert.deepEqual(g.target(compute(md)), { seg: 12, mult: 3 });
});

test('TRN-01: Random Targets includes Shot-Clock option (1.5s–5s)', () => {
  const g = gameById('random');
  const opt = g.options.find(o => o.key === 'shotClock');
  assert.ok(opt, 'shotClock option exists on Random Targets');
  assert.equal(opt.default, 0);
  const vals = opt.choices.map(c => c[0]);
  assert.deepEqual(vals, [0, 1.5, 2, 3, 4, 5]);
  assert.match(opt.brief(3), /3s shot clock/);
  assert.equal(opt.brief(0), '');
});

test('TRN-01: X01 tracks bustReason="one" and provides guided Learn 501 hints', () => {
  const g = gameById('x01');
  // Opening 501 welcome tip
  const m0 = newMatch('x01', ['Sam'], { start: 501, out: 'double' });
  assert.match(g.learnHint(compute(m0)), /Welcome to 501!/);

  // Bust leaving 1 sets bustReason = 'one'
  const m1 = newMatch('x01', ['Sam'], { start: 21, out: 'double' });
  m1.log.push(D(20, 1));  // 21 - 20 = 1 -> bust!
  const s1 = compute(m1);
  assert.equal(s1.bust, 0);
  assert.equal(s1.bustReason, 'one');
  assert.match(g.learnHint(s1), /You left 1/);

  // Next dart clears bustReason
  m1.log.push(D(1, 1));  // 21 - 1 = 20 (D10)
  const s2 = compute(m1);
  assert.equal(s2.bust, null);
  assert.equal(s2.bustReason, null);
  assert.match(g.learnHint(s2), /D10/);

  // Odd finish tip
  const m3 = newMatch('x01', ['Sam'], { start: 19, out: 'double' });
  m3.log.push(D(0, 0));
  assert.match(g.learnHint(compute(m3)), /Odd number left \(19\)/);
});
