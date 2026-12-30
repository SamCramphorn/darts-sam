// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Check scoring, turn changes and replay across World of Sports.
import { FULL_VIEW, sportCamera, pointInView } from '../web/tv-camera.js';
import { sportFinishCard, sportAdvice, sportInstruction, sportProgress, sportRecapState, sportOutcome } from '../web/games/sportProgress.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, gameById, newMatch, previousVisit, selectSetupGame } from '../web/engine.js';
import { scoringGuide, sportRules } from '../web/games/sportRules.js';
import { botLevel } from '../web/bot.js';
import { doublesOrder, won, winners } from '../web/teams.js';
import { matchSheet } from '../web/sync.js';
import { tally } from '../web/achievements.js';
import { matchSummary, statsCsv } from '../web/stats.js';
import { rng } from '../web/board.js';

const dart = (seg, mult = 1, y) => ({ t: 'dart', seg, mult, x: 0, y });
const miss = dart(0, 0);
const next = { t: 'next' };
const run = (id, opts, log, players = ['Jack']) => compute({ ...newMatch(id, players, opts), log });
const golf = (log, opts = {}) => run('golf', opts, log);
const snooker = (log, opts = {}) => run('snooker', opts, log, ['Jack', 'Sam']);
const bowl = (log, opts = {}) => run('bowling', opts, log);

test('Golf keeps only real darts and supports undo, last/best scoring and position fallback', () => {
  const log = [dart(1, 1, 130), dart(1, 1, 65)];
  const kept = golf([...log, next]);
  assert.equal(kept.throws.length, 2);
  assert.equal(kept.lastVisit.darts.length, 2);
  assert.equal(kept.scores[0], 3);
  assert.equal(kept.round, 2);
  assert.equal(golf(log).shot, 3);
  assert.equal(golf([log[0], next]).scores[0], 4);
  assert.equal(golf([log[0], next], { golfFlat: true }).scores[0], 3);
  assert.equal(golf([dart(1), next]).scores[0], 3);
  assert.equal(golf([...log, miss]).scores[0], 5);
  assert.equal(golf([...log, miss], { golfBest: true }).scores[0], 3);
  assert.equal(golf([dart(1, 3)], { golfAttempts: 1 }).scores[0], 2);
  assert.equal(golf([dart(1, 2), next]).scores[0], 1);
});

test('Golf marks each stroke result and excludes the live shot from par and total', () => {
  const game = gameById('golf');
  const log = [dart(1, 2), dart(2, 3), next, dart(3), next, dart(4, 1, 130), next, miss];
  const live = game.panel(golf(log));
  for (const [i, mark] of ['ace', 'birdie', '', 'bogey', 'double-bogey provisional'].entries())
    assert.match(live, new RegExp(`class="golf-mark${mark ? ' ' + mark : ''}"[^>]*>${i + 1}</span>`));
  assert.match(live, /golf-delta[^>]*>-2<.*class="sum">10</);
  const kept = game.panel(golf([...log, next]));
  assert.doesNotMatch(kept, /provisional/);
  assert.match(kept, /golf-delta[^>]*>0<.*class="sum">15</);
});

test('Golf keeps the ninth hole on recap and shows both subtotals on the back nine', () => {
  const game = gameById('golf');
  const play = n => golf(Array(n).fill(miss), { holes: 18, golfAttempts: 1 });
  const recap = game.panel(sportRecapState('golf', play(8), play(9)));
  assert.match(recap, /aria-current="step">9</);
  assert.doesNotMatch(recap, /provisional|10–18/);
  const back = game.panel(play(10));
  assert.match(back, /1–9<\/th><th>10–18/);
  assert.match(back, />45<\/span>.*>5<\/span>.*>\+20<\/span>.*class="sum">50</);
});

test('Golf plays the same shuffled course for everyone and lowest total wins', () => {
  const m = newMatch('golf', ['A', 'B'], { golfRandom: true, holes: 18 });
  const course = compute(m).course;
  assert.equal(new Set(course).size, 18);
  m.log = course.flatMap(n => [dart(n, 2), dart(n, 3), next]);
  assert.deepEqual(compute(m).scores, [18, 36]);
  assert.equal(compute(m).winner, 0);
  m.log = course.flatMap(n => [dart(n, 2), dart(n, 2)]);
  assert.equal(compute(m).winner, -1);
});

test('Snooker continues breaks over visits and scores a maximum 147 with a final free black', () => {
  const log = Array.from({ length: 15 }, (_, i) => [dart(i + 1), dart(25)]).flat();
  assert.equal(snooker(log).on, 2);
  assert.equal(snooker(log).breakScore, 120);
  const s = snooker([...log, ...[16, 17, 18, 19, 20, 25].map(n => dart(n))]);
  assert.equal(s.winner, 0);
  assert.deepEqual(s.scores, [147, 0]);
  assert.equal(s.recap.text, 'Maximum 147!');
});

test('Snooker keeps numbered reds in place and removes colours only during clearance', () => {
  const game = gameById('snooker');
  const panel = log => game.panel(snooker(log.map(n => dart(n)), { reds: 3 }));
  const first = panel([2]);
  assert.equal(first.match(/snooker-ball red/g).length, 3);
  assert.match(first, /red potted"[^>]*>2</);
  const reds = [2, 16, 1, 25, 3];
  assert.equal(panel(reds).match(/snooker-colour \w+ lit/g).length, 6);
  assert.match(panel([...reds, 16]), /Yellow lit/);
  assert.match(panel([...reds, 16, 16]), /Yellow potted[\s\S]*Green lit/);
  const finish = [...reds, 16, 16, 17, 18, 19, 20, 25];
  assert.equal(panel(finish).match(/snooker-colour \w+ potted/g).length, 6);
  const opts = { reds: 3, bestOf: 3 };
  const before = snooker(finish.slice(0, -1).map(n => dart(n)), opts);
  const after = snooker(finish.map(n => dart(n)), opts);
  assert.match(game.panel(sportRecapState('snooker', before, after)), /Black potted/);
  assert.doesNotMatch(game.panel(after), /potted/);
});

test('Snooker counts repeated single reds and lets players nominate a numbered colour', () => {
  const game = gameById('snooker');
  const opts = { singleRed: true, reds: 6, callColour: true };
  const log = [dart(1), { t: 'nominate', seg: 4 }, dart(4), dart(1)];
  const html = game.panel(snooker(log, opts));
  assert.equal(html.match(/red potted"[^>]*>1</g).length, 2);
  assert.equal(html.match(/data-act="nominate"/g).length, 6);
  assert.match(html, /Black lit[^>]*>[^<]*<span class="snooker-ball">7</);
  const named = snooker([...log, { t: 'nominate', seg: 5 }], opts);
  assert.match(game.panel(named), /Blue called"[^>]*aria-pressed="true"/);
  assert.match(game.aim(named), /Aim at 5 · Blue · 5 points/);
});

test('Snooker handles nominated colours, unavailable reds, early misses, penalties and alternate layouts', () => {
  const log = [dart(1), { t: 'nominate', seg: 3 }, dart(17)];
  assert.equal(snooker(log, { callColour: true }).scores[0], 4);
  assert.equal(snooker([...log, dart(1)]).current, 1);
  assert.equal(snooker([miss]).current, 1);
  assert.equal(snooker([dart(1, 2)], { potSingles: true }).current, 1);
  assert.equal(snooker([dart(1), dart(25)], { blackInner: true }).current, 1);
  assert.equal(snooker([dart(25)], { snookerFoul: true }).scores[1], 7);
  assert.equal(snooker([dart(1), dart(7), dart(1)], { singleRed: true }).scores[0], 9);
  assert.equal(snooker([dart(1), dart(7), dart(1)], { singleRed: true, shortBreak: true }).current, 1);
});

test('Snooker resets the table and alternates the opening player in a best-of-three', () => {
  const frame = [1, 25, 2, 25, 3, 25, 16, 17, 18, 19, 20, 25].map(n => dart(n));
  const opts = { reds: 3, bestOf: 3 };
  const s = snooker(frame, opts);
  assert.equal(s.current, 1);
  assert.equal(s.redsLeft, 3);
  assert.deepEqual(s.frames, [1, 0]);
  assert.equal(snooker([...frame, miss, ...frame], opts).winner, 0);
});

const strike = dart(20, 3), outer = dart(20, 1, 130), inner = dart(20, 1, 70);
test('Bowling scores 300, 130 for repeated three-seven spares and 90 for open frames', () => {
  const perfect = bowl(Array(12).fill(strike));
  assert.equal(perfect.scores[0], 300);
  assert.equal(perfect.recap.text, 'Perfect game!');
  assert.equal(bowl([...Array(10).fill([outer, inner]).flat(), outer]).scores[0], 130);
  assert.equal(bowl(Array(10).fill([dart(20, 2), miss]).flat()).scores[0], 90);
  assert.equal(bowl(Array(10).fill(strike), { noBonus: true }).scores[0], 100);
  assert.equal(bowl(Array(11).fill(strike)).winner, null);
});

function bowlingFrames(state) {
  return [...gameById('bowling').panel(state).matchAll(/<div class="bowl-frame[^"]*">(.*?)<\/div>/g)]
    .map(([, frame]) => [...frame.matchAll(/<(?:span|strong)[^>]*>([^<]*)<\//g)].map(m => m[1]));
}

test('Bowling boxes strikes, settles live bonuses and reserves three slots for fill balls', () => {
  const play = log => bowlingFrames(bowl(log, { bowlFrames: 3 }));
  assert.deepEqual(play([strike, outer]), [['', 'X', ''], ['3', '', ''], ['', '', '', '']]);
  assert.deepEqual(play([outer, inner, strike, outer]), [['3', '/', '20'], ['', 'X', ''], ['3', '', '', '']]);
  assert.deepEqual(play([miss, miss, strike, strike, outer, inner]),
    [['–', '–', '0'], ['', 'X', '23'], ['X', '3', '/', '43']]);
  assert.deepEqual(bowlingFrames(bowl(Array(12).fill(strike))).at(-1), ['X', 'X', 'X', '300']);
  assert.deepEqual(bowlingFrames(bowl(Array(3).fill(strike), { bowlFrames: 3, noBonus: true })).at(-1), ['', 'X', '30']);
});

test('Bowling clears the head pin first and keeps all ten rack positions', () => {
  const game = gameById('bowling');
  for (let left = 10; left >= 0; left--) {
    const html = game.panel({ ...bowl([]), left });
    const pins = [...html.matchAll(/<i( class="down")?><\/i>/g)];
    assert.equal(pins.length, 10);
    pins.forEach((pin, index) => assert.equal(!!pin[1], index >= left));
  }
});

test('Bowling holds the last pinfall through landing and recap, including fill balls', () => {
  const game = gameById('bowling');
  const check = (log, dart, down, text) => {
    const opts = { bowlFrames: 3 };
    const play = darts => duel('bowling', darts, opts);
    const before = play(log), after = play([...log, dart]);
    const landing = { ...before, ...game.landingState(before, dart, after) };
    const stage = sportRecapState('bowling', before, after);
    for (const state of [landing, stage]) {
      assert.equal((game.panel(state).match(/class="down"/g) ?? []).length, down);
    }
    if (text) assert.equal(game.visitFeedback(before, after).text, text);
  };
  check([outer], outer, 6);
  check([outer], inner, 10, '/ · Spare!');
  check([], strike, 10, 'X · Strike!');
  check([...Array(8).fill(miss), strike, outer], outer, 6);
});

test('Bowling counts only personal scoring rolls and preserves the rack in a bonus visit', () => {
  const row = [dart(20), strike];
  const log = [...row, ...row, ...row, strike];
  const opts = { laneMode: 'dart', bowlFrames: 3 };
  const bonus = bowl(log, opts);
  assert.equal(bonus.winner, null);
  assert.deepEqual(bonus.rolls, [10, 10]);
  assert.equal(bowl([...log, strike], opts).scores[0], 90);
  const two = run('bowling', {}, [strike, outer, outer, inner, miss], ['Jack', 'Sam']);
  assert.deepEqual(two.scores, [24, 6]);
  assert.equal(bowl([outer, dart(20, 2)]).scores[0], 3);
  assert.equal(bowl([outer, dart(20, 2)], { capPins: true }).recap.text, 'Spare!');
  assert.equal(bowl([inner, dart(20, 2)], { easyPins: true }).recap.text, 'Spare!');
  assert.equal(bowl([dart(5, 3)], { neighbours: true }).recap.text, 'Strike!');
});

test('new sports: seeded bot visits finish and replay identically', () => {
  const random = rng(147);
  for (const id of ['snooker', 'golf', 'bowling', 'curling', 'sumo', 'petanque']) {
    const game = gameById(id);
    const m = newMatch(id, ['Jack', 'Sam'], { callColour: true, laneMode: 'dart', golfRandom: true });
    let s = compute(m);
    while (s.winner == null && m.log.length < 500) {
      m.log.push({ t: 'dart', ...game.bot(s, botLevel(7), random), src: 'bot' });
      s = compute(m);
      assert.doesNotMatch(sportProgress(id, s) + (game.panel?.(s) ?? ''), /undefined|NaN/);
    }
    assert.notEqual(s.winner, null);
    assert.deepEqual(compute(m), s);
  }
});

test('A tie on the final black goes to a deciding black', () => {
  // A takes two red-black pairs and yellow (18). B takes red and green (4).
  // A takes brown (22), B finishes blue, pink, black (22).
  const log = [dart(1), dart(25), dart(2), dart(25), miss, dart(3), miss,
    dart(16), miss, dart(17), miss, dart(18), miss, dart(19), dart(20), dart(25)];
  const opts = { reds: 3 };
  const s = snooker(log, opts);
  assert.deepEqual(s.scores, [22, 22]);
  assert.equal(s.winner, null);
  assert.equal(s.on, 7);
  assert.match(gameById('snooker').panel(s), /Black lit/);
  assert.equal(snooker([...log, dart(25)], opts).winner, 0);
});

const duel = (id, log, opts = {}) => run(id, opts, log, ['Jack', 'Sam']);
const blank = [miss, miss, miss];

test('Turn summaries retain the outgoing quarter, break, wickets and contested points', () => {
  const labels = (id, log, opts) => {
    const game = gameById(id);
    const before = duel(id, log.slice(0, -1), opts);
    const after = duel(id, log, opts);
    const stage = sportOutcome(game, before, after).flash.stage;
    assert.equal(stage.current, before.current);
    return after.lastVisit.darts.map((d, i) => game.shotLabel(stage, d, i));
  };
  assert.deepEqual(labels('aussie-rules', [...blank, dart(20, 2), dart(5), dart(6)]),
    ['2 goals · +12', '1 behind · +1', 'No score']);
  assert.deepEqual(labels('snooker', [dart(1), dart(25), miss]), ['Red · +1', 'Black · +7', 'Miss']);
  assert.deepEqual(labels('snooker', [dart(25)], { snookerFoul: true }), ['Foul']);
  assert.deepEqual(labels('english-cricket', [...blank, dart(25, 2), dart(25, 2)], { wickets: 3 }),
    ['2 wickets', '1 wicket']);
  assert.deepEqual(labels('english-cricket', [...blank, dart(19, 2), miss, miss], { wides: true }),
    ['Wide · 19 runs', 'No wickets', 'No wickets']);
  assert.deepEqual(labels('sumo', [dart(20), dart(18, 3), miss], { contested: 18 }),
    ['0 points', '54 points', '0 points']);
});

test('Specific board targets precede the purpose of the throw', () => {
  const instruction = (id, s) => {
    const game = gameById(id);
    return sportInstruction(game, s, sportAdvice(game, s));
  };
  assert.match(instruction('bowling', bowl([outer])), /Inner single 20[\s\S]*Go for a spare/);
  assert.match(instruction('curling', duel('curling', [dart(25), miss, miss])), /Inner bull[\s\S]*Beat their closest stone/);
  assert.match(instruction('english-cricket', duel('english-cricket', blank, { wickets: 3 })),
    /Inner bull[\s\S]*Wickets to end innings · 3[\s\S]*Inner bull → Either bull/);
  assert.match(instruction('petanque', duel('petanque', [dart(14)])), /Aim at 14[\s\S]*Jack 14/);
  const black = { ...snooker([]), on: 7 };
  assert.match(instruction('snooker', black), /Either bull · Black/);
  assert.match(instruction('snooker', { ...black, opts: { blackInner: true } }), /Inner bull · Black/);
});

test('Football shows the required bull before a tackle and confirms a successful tackle', () => {
  const game = gameById('football-soccer');
  const start = duel(game.id, []);
  assert.deepEqual(game.shotPrompt(start), { headline: 'Either bull', note: 'Win possession' });
  assert.deepEqual(game.shotPrompt({ ...start, possession: 0 }), { headline: 'Any double', note: 'Shoot for goal' });
  const log = [dart(25, 2), miss, miss];
  for (const [gainBall, target] of [['either', 'Either bull'], ['inner', 'Inner bull'], ['pair', 'Two outer or one inner']]) {
    const prompt = game.shotPrompt(duel(game.id, log, { gainBall }));
    assert.equal(prompt.headline, target);
    assert.equal(prompt.note, 'Tackle to win possession');
  }
  assert.equal(game.shotPrompt(duel(game.id, [...log, dart(25, 2)])).headline, 'Tackle won');
});

test('Football routes follow possession, paired bulls and changing doubles', () => {
  const game = gameById('football-soccer');
  const opts = { target: 3, goalMode: 'changing', seed: 55, gainBall: 'pair' };
  const play = log => pairs(game.id, log, opts);
  const opener = play([]);
  const start = [dart(25, 2), dart(opener.scoringDouble, 2), miss, ...blank];
  const s = play(start);
  const advice = sportAdvice(game, s);
  assert.equal(advice.tip, 'Try Double ' + s.draw[1] + ' → Double ' + s.draw[2]);
  assert.equal(play([...start, ...advice.route.map(d => dart(d.seg, d.mult))]).winner, s.current);
  const final = Array(69).fill(miss);
  const free = duel(game.id, [...final, dart(25)], { playLimit: 12 });
  assert.deepEqual(sportCamera(game, free, sportAdvice(game, free).target).viewBox, FULL_VIEW);
  const chase = log => sportAdvice(game, duel(game.id, log, { gainBall: 'pair', playLimit: 12 }));
  assert.equal(chase(final).tip, 'Try Inner bull → Double 20');
  assert.equal(chase([...final, dart(25)]).tip, 'Try Either bull → Double 20');
  assert.equal(chase([...final, miss, miss]), null);
});

test('Baseball brings the leading runner home only when bases are in use', () => {
  const game = gameById('baseball');
  for (const mult of [1, 2, 3]) {
    const hit = dart(1, mult);
    const advice = sportAdvice(game, duel(game.id, [hit]));
    assert.equal(advice.target.mult, 4 - mult);
    assert.equal(duel(game.id, [hit, dart(1, advice.target.mult)]).runs[0], 1);
    assert.equal(sportAdvice(game, duel(game.id, [hit], { directRuns: true })), null);
  }
});

test('Curling distinguishes beating, matching and removing the closest stone', () => {
  const game = gameById('curling');
  const house = (d, opts) => sportAdvice(game, duel(game.id, [d, miss, miss], opts));
  assert.equal(house(dart(25)).tip, 'Try Inner bull');
  assert.equal(house(dart(25, 2)).key, 'tie');
  assert.equal(house(dart(25, 2), { takeout: true }).key, 'takeout');
  assert.equal(house(miss), null);
});

test('Pétanque waits for the final thrower, accounts for both scores and honours the cap', () => {
  const game = gameById('petanque');
  const log = [...Array(66).fill(miss), dart(14), dart(14), dart(14)];
  const play = extra => duel(game.id, [...log, ...extra], { playLimit: 12 });
  assert.equal(sportAdvice(game, play([])).action, 'Score 5+ to win');
  assert.equal(sportAdvice(game, play([miss])), null);
  assert.equal(play([dart(14), dart(14), dart(9)]).winner, 0);
  assert.equal(sportAdvice(game, pairs(game.id, [...Array(132).fill(miss), dart(14), ...blank])), null);
  assert.equal(sportAdvice(game, duel(game.id, [miss], { deadJack: true })), null);
});

test('Snooker suggests an available red or free black and respects nomination', () => {
  const game = gameById('snooker');
  const advice = (log, opts) => sportAdvice(game, snooker(log, opts));
  assert.equal(advice([]).target.seg, 1);
  assert.deepEqual(sportCamera(game, snooker([]), advice([]).target).viewBox, FULL_VIEW);
  assert.equal(advice([dart(1)]).tip, 'Try Either bull');
  assert.equal(advice([dart(1)], { blackInner: true }).tip, 'Try Inner bull');
  assert.equal(advice([dart(1)], { singleRed: true }).tip, 'Try Single 7');
  assert.equal(advice([dart(1)], { callColour: true }), null);
  assert.equal(advice([dart(1), dart(25, 2)]).target.seg, 2);
});

test('Golf keeps risk and strokes visible and respects the actual course', () => {
  const game = gameById('golf');
  const s = golf([miss], { golfRandom: true, golfBest: true });
  const hint = sportAdvice(game, s);
  assert.equal(hint.target.seg, s.course[0]);
  assert.match(sportProgress(game.id, s, { game, advice: hint }), /5 strokes.*Try Double/);
  assert.match(hint.action, /safely/);
  assert.match(sportAdvice(game, golf([dart(1, 3)])).action, /risk/);
  assert.equal(sportAdvice(game, s, false), null);
});

test('Bowling offers only achievable spares and distinguishes both singles', () => {
  const game = gameById('bowling');
  const hint = (first, opts) => sportAdvice(game, bowl([first], opts));
  assert.equal(hint(outer).tip, 'Try Inner single 20');
  assert.equal(hint(inner).tip, 'Try Outer single 20');
  assert.equal(hint(inner, { easyPins: true }).tip, 'Try Double 20');
  assert.equal(hint(outer, { easyPins: true }), null);
  assert.equal(hint(dart(20, 2)), null);
  assert.equal(hint(dart(20, 2), { capPins: true }).tip, 'Try Treble 20');
  assert.equal(hint(outer, { laneMode: 'dart' }), null);
});

test('Cricket routes use unbanked points, dismissal rules and remaining wickets', () => {
  const game = gameById('english-cricket');
  const start = [...Array(3).fill(dart(20)), ...Array(117).fill(miss)];
  const advice = (extra, opts) => sportAdvice(game, duel(game.id, [...start, ...extra], opts));
  assert.equal(advice([]).action, 'Score 61+ to win');
  assert.equal(advice([dart(20)]).action, 'Score 41+ to win');
  const two = [dart(20), dart(20)];
  assert.equal(advice(two).tip, 'Try Either bull');
  assert.deepEqual(advice(two).target, { seg: 25, mult: 1, part: 'either' });
  assert.equal(advice(two, { batterBullOut: true }).tip, 'Try Double 20');
  assert.equal(advice([miss, miss]), null);
  assert.equal(advice([...two, dart(25)]), null);
  const opts = { wickets: 3 };
  const route = sportAdvice(game, pairs(game.id, blank, opts));
  assert.equal(route.tip, 'Try Inner bull → Either bull');
  const end = pairs(game.id, [...blank, ...route.route.map(d => dart(d.seg, d.mult))], opts);
  assert.equal(end.inningsHandoff.wickets, 3);
  assert.equal(end.wickets, 0);
  assert.equal(end.innings, 2);
  assert.equal(end.current % 2, end.batter);
  assert.notEqual(sportAdvice(game, end)?.key, 'wickets');
});

test('Aussie Rules separates a provisional lead from a win and a last-dart draw', () => {
  const game = gameById('aussie-rules');
  const q4 = Array(18).fill(miss);
  assert.equal(sportAdvice(game, duel(game.id, q4)).key, 'lead');
  const log = [...q4, dart(11, 2), dart(8), miss, miss, miss];
  for (const play of [duel, pairs]) {
    const hint = sportAdvice(game, play(game.id, log));
    assert.equal(hint.action, 'Score 14+ to win');
    assert.equal(hint.tip, 'Try Treble 11');
    assert.equal(play(game.id, [...log, dart(11, 3)]).winner, 1);
  }
  const tied = [...q4, dart(11, 3), miss, miss, miss, miss];
  assert.equal(sportAdvice(game, duel(game.id, tied)).key, 'level');
  assert.equal(duel(game.id, [...tied, dart(11, 3)]).winner, -1);
});

test('Sumo uses counted points, ring edge, slip threshold and deciding round', () => {
  const game = gameById('sumo');
  const advice = (log, opts) => sportAdvice(game, duel(game.id, log, opts));
  assert.equal(advice([dart(20, 2), dart(19), dart(20, 3), ...blank]).action, 'Score 100+ for ring-out');
  assert.equal(advice([dart(20), dart(18)], { contested: 18, step: 30 }).tip, 'Try Single 18');
  assert.equal(advice([miss, dart(10)], { slapDown: true, step: 10 }).key, 'slip');
  const opts = { boutRounds: 4 };
  assert.equal(advice(Array(21).fill(miss), opts).key, 'bout');
  assert.equal(advice([...Array(24).fill(miss), dart(20), miss, miss], opts).action, 'Score 21+ to win bout');
});

test('Curling counts only stones strictly closer than the other best and ignores outer singles', () => {
  const log = [dart(25, 2), dart(25), dart(8, 1, 70), dart(5, 1, 120), dart(7, 3), dart(3, 2)];
  assert.deepEqual(duel('curling', log).scores, [3, 0]);
  log[3] = dart(11, 1, 75);
  assert.deepEqual(duel('curling', log).scores, [2, 0]);
  log[5] = dart(25, 2);
  assert.deepEqual(duel('curling', log).scores, [0, 0]);
  assert.equal(duel('curling', Array(24).fill(miss), { ends: 4 }).winner, -1);
});

test('Curling takeouts remove one matching bed and the hammer survives a blank end', () => {
  const opts = { hammer: true, takeout: true };
  const log = [dart(9), dart(9), miss, dart(9), dart(9, 3), miss];
  assert.deepEqual(duel('curling', log, opts).scores, [0, 0]);
  log[1] = miss;
  const s = duel('curling', log, opts);
  const live = duel('curling', log.slice(0, -1), opts);
  assert.match(sportProgress('curling', live), /current holding"[^>]*>\+2/);
  assert.match(sportProgress('curling', live), /curl-hammer.*Sam throws last/);
  assert.deepEqual(live.scores, [0, 0]);
  assert.deepEqual(s.scores, [0, 2]);
  assert.equal(s.current, 1);
  assert.equal(s.end, 2);
  assert.equal(duel('curling', [...log, ...blank], opts).round, 2);
  assert.equal(duel('curling', [...log, ...blank, ...blank], opts).current, 1);
  assert.equal(duel('curling', log, {}).current, 0);
});

test('Sumo wins at the edge, ignores partial steps and starts the next bout from centre', () => {
  const max = Array(3).fill(dart(20, 3));
  const log = [...max, ...blank, dart(13), dart(13), dart(13)];
  assert.equal(duel('sumo', log).balance, 10);
  assert.equal(duel('sumo', log).winner, 0);
  assert.equal(duel('sumo', log.slice(0, -1)).winner, null);
  const old = { gameId: 'sumo', opts: {}, players: ['A', 'B'], log };
  assert.equal(compute(old).winner, null);
  const win = log;
  assert.equal(duel('sumo', win).winner, 0);
  const bout = duel('sumo', win, { bouts: 3 });
  assert.equal(bout.current, 1);
  assert.equal(bout.balance, 0);
  assert.deepEqual(bout.scores, [1, 0]);
  assert.equal(duel('sumo', [...win, ...blank, ...max, ...blank, ...max], { bouts: 3 }).winner, 0);
});

test('Sumo counts only contested hits and can end on a backwards slip', () => {
  const log = Array(3).fill(dart(20, 3));
  assert.equal(duel('sumo', log, { contested: 19 }).balance, 0);
  assert.equal(duel('sumo', [...log, ...blank], { slapDown: true }).winner, 0);
  assert.equal(duel('sumo', blank, { slapDown: true }).balance, -2);
});

test('Pétanque gives the leader two scoring darts and swaps the lead after both visits', () => {
  const log = [dart(14), dart(11, 3), dart(9), dart(14, 2), dart(12), dart(11)];
  const s = duel('petanque', log);
  assert.deepEqual(s.scores, [2, 3]);
  assert.equal(s.current, 1);
  assert.equal(s.jack, null);
  assert.equal(duel('petanque', [...log, ...blank]).round, 2);
  assert.equal(duel('petanque', [...log, dart(20), dart(5), dart(1)]).scores[1], 5);
});

test('Dead jack waits for a legal choice, including on replay, without using another dart', () => {
  const play = log => duel('petanque', log, { deadJack: true });
  assert.equal(play([miss]).chooser, 1);
  assert.equal(play([next]).chooser, null);
  assert.equal(play([next]).current, 1);
  assert.equal(play([miss, { t: 'nominate', seg: 25 }, dart(5)]).turn.length, 1);
  const chosen = play([miss, { t: 'nominate', seg: 14 }, dart(14), dart(9)]);
  assert.deepEqual(chosen.scores, [3, 0]);
  assert.equal(chosen.throws.length, 3);
  assert.equal(duel('petanque', [miss]).jack, 20);
});

test('Pétanque pegs follow the jack score through the handoff and use the named team order', () => {
  const game = gameById('petanque');
  const hit = dart(14), log = [hit, hit], before = duel(game.id, log);
  const after = duel(game.id, [...log, dart(9)]);
  const pegs = s => {
    const html = sportProgress(game.id, s, { game });
    assert.doesNotMatch(html, /stage-track|sport-totals/);
    return [...html.matchAll(/class="boules-rail"[^>]*>(.*?)<\/div>/g)].map(([, rail]) =>
      [...rail.matchAll(/<i(.*?)>/g)].findIndex(([, attrs]) => attrs.includes('peg')));
  };
  assert.deepEqual(pegs(duel(game.id, [])), [0, 0]);
  assert.deepEqual(pegs(before), [2, 0]);
  for (const stage of [{ ...before, ...game.landingState(before, dart(9), after) }, sportRecapState(game.id, before, after)]) {
    assert.deepEqual(pegs(stage), [3, 0]);
    assert.match(game.panel(stage), /This visit \+3/);
  }
  assert.deepEqual(pegs(after), [3, 0]);
  assert.deepEqual(pegs(pairs(game.id, log)), [0, 2]);
});

test('Pétanque finishes both visits, plays on at a tie and awards Fanny only at 13–0', () => {
  const hit = dart(20);
  const round = [hit, hit, hit, hit, hit, miss];
  const tied = duel('petanque', [...round, ...round], { goalPoints: 7 });
  assert.equal(tied.winner, null);
  const board = sportProgress('petanque', tied);
  assert.match(board, />7\+<\/span>/);
  assert.equal(board.match(/<b>8<\/b>/g).length, 2);
  assert.equal(board.match(/<i class="peg"><\/i><\/div>/g).length, 2);
  const log = [hit, hit, hit, ...blank, ...blank, hit, hit, hit, hit, hit, dart(5)];
  assert.equal(duel('petanque', log).winner, null);
  const s = duel('petanque', [...log, ...blank], { fanny: true });
  assert.deepEqual(s.scores, [13, 0]);
  assert.equal(s.winner, 0);
  assert.match(s.recap.next, /Fanny/);
  assert.match(sportProgress('petanque', s), /side-0 won[\s\S]*>13<\/b>/);
  assert.equal(duel('petanque', [...log, ...blank]).fanny, false);
});

test('Timed Sumo waits for equal visits, breaks ties, resets the clock and replays by dart time', () => {
  const opts = { quickBout: true, bouts: 3 };
  const timed = (seg, ts) => ({ ...dart(seg), ts });
  const first = [timed(20, 1000), timed(20, 5000), timed(20, 61000)];
  const tied = [...first, ...Array(3).fill(timed(20, 62000))];
  assert.equal(duel('sumo', first, opts).deadline, 61000);
  assert.deepEqual(duel('sumo', tied, opts).scores, [0, 0]);
  const lead = [...tied, ...Array(3).fill(timed(20, 64000)), ...Array(3).fill(timed(1, 66000))];
  const s = duel('sumo', lead, opts);
  assert.deepEqual(s.scores, [1, 0]);
  assert.equal(s.deadline, null);
  assert.equal(s.current, 1);
  assert.equal(duel('sumo', [...lead, timed(5, 81000)], opts).deadline, 141000);
  assert.equal(duel('sumo', lead, { quickBout: true }).winner, 0);
  assert.equal(duel('sumo', lead).winner, null);
});

test('Doubles preserves partners even when both teammates are closest to bull', () => {
  const teams = [0, 0, 1, 1];
  const ids = [1, 2, 3, 4];
  assert.deepEqual(doublesOrder(ids, [4, 3, 2, 1], teams), { ids: [4, 2, 3, 1], teams: [1, 0, 1, 0] });
  assert.deepEqual(doublesOrder(ids, [2, 3, 4, 1], teams), { ids: [2, 3, 1, 4], teams: [0, 1, 0, 1] });
  assert.equal(doublesOrder(ids, [1, 2, 3], teams), null);
});

test('Football partners inherit the ball, share wins and keep their individual goals after saving', () => {
  const game = gameById('football-soccer');
  const m = newMatch(game.id, ['Jack', 'Bot A', 'Jill', 'Bot B'], { teams: [0, 1, 0, 1], target: 3 });
  m.log = [dart(25), dart(20, 2), miss, ...blank];
  const before = compute(m);
  assert.equal(before.current, 2);
  assert.equal(before.possession, 0);
  assert.equal(game.target(before), null);
  assert.match(game.hint(before), /Jill.*double/);
  m.log.push(dart(16, 2), dart(1, 2));
  const s = compute(m);
  assert.deepEqual(s.goals, [3, 0]);
  assert.deepEqual(s.scorers, [1, 0, 2, 0]);
  assert.equal(s.winner, 2);
  assert.match(game.result(s), /Team Blue/);
  assert.deepEqual(s.throws.map(d => d.player), [0, 0, 0, 1, 1, 1, 2, 2]);
  const sheet = matchSheet(m);
  assert.equal(winners(sheet), 'Jack & Jill');
  assert.equal(tally(sheet, 0).wins, 1);
  assert.equal(tally({ ...sheet, bots: [null, null, 8, null] }, 0).botWins, undefined);
  assert.equal(tally({ ...sheet, bots: [null, 8, null, 8] }, 0).botWins, 1);
  assert.deepEqual(sheet.players.map((_, i) => won(sheet, i)), [true, false, true, false]);
  assert.deepEqual(matchSummary(sheet).rows.find(r => r.label === 'Goals').cells, ['1', '0', '2', '0']);
  assert.match(statsCsv([{ ...sheet, me: 0 }]), /Won/);
  assert.match(statsCsv([{ ...sheet, me: 1 }]), /Lost/);
  m.log.pop();
  assert.equal(compute(m).winner, null);
  m.log.pop();
  assert.deepEqual(compute(m), before);
});

test('Football possession changes sides on tackles, including with Gold starting and bot partners', () => {
  const game = gameById('football-soccer');
  const m = newMatch(game.id, ['A', 'B', 'C', 'D'], { teams: [1, 0, 1, 0], goalDouble: 16 });
  m.log = [dart(25), miss, miss, dart(25), miss, miss, ...blank];
  const s = compute(m);
  assert.equal(s.current, 3);
  assert.equal(s.possession, 0);
  assert.deepEqual(game.target(s), { seg: 16, mult: 2 });
  assert.equal(game.bot(s, botLevel(5), () => 0).seg, 16);
  m.opts.loseBall = true;
  m.log.push(...blank);
  assert.equal(compute(m).possession, null);
});

test('Football notices respect paired bulls, changing doubles and goals this visit', () => {
  const game = gameById('football-soccer');
  const play = log => duel(game.id, log, { gainBall: 'pair', goalMode: 'changing', seed: 7 });
  const ball = dart(25);
  const first = play([ball]);
  assert.equal(game.shotLabel(first, ball, 0), 'Outer bull');
  assert.equal(game.dartNotice(first), '');
  const second = play([ball, ball]);
  assert.equal(game.dartNotice(second), 'Possession won');
  const log = [ball, ball, miss, ...blank];
  const start = play(log);
  const one = [...log, dart(start.scoringDouble, 2)];
  const scored = play(one);
  assert.equal(game.dartNotice(scored), 'Goal!');
  assert.notEqual(start.scoringDouble, scored.scoringDouble);
  const two = play([...one, dart(scored.scoringDouble, 2)]);
  assert.equal(game.dartNotice(two), '2 goals!');
  assert.equal((sportProgress(game.id, two, { game }).match(/filled scored/g) ?? []).length, 2);
});

test('Football separates the thrower from possession and keeps each goal in its own slot', () => {
  const id = 'football-soccer', game = gameById(id);
  const ball = dart(25), goal = dart(16, 2);
  for (const target of [3, 5, 10]) {
    const card = log => sportProgress(id, duel(id, log, { target }), { game });
    const start = card([]);
    assert.match(start, /No possession/);
    assert.equal(start.match(/<i><\/i>/g).length, 2 * target);
    assert.doesNotMatch(start, /football-owner|stage-track/);
    const log = [ball, goal, goal];
    const defending = card(log);
    assert.match(defending, /side-0"[\s\S]*football-owner[^>]*>⚽<\/span> Jack[\s\S]*<b>2<\/b>[\s\S]*side-1 active/);
    assert.equal(defending.match(/class="filled">⚽/g).length, 2);
    assert.doesNotMatch(defending, /filled scored/);
    const reply = card([...log, ball, goal]);
    assert.match(reply, /side-1 active[\s\S]*football-owner[^>]*>⚽<\/span> Sam[\s\S]*class="filled scored">⚽/);
    assert.equal(reply.match(/football-owner/g).length, 1);
  }
  const final = sportProgress(id, duel(id, [ball, goal, goal, ...blank, goal], { target: 3 }), { game });
  assert.match(final, /side-0 won[\s\S]*<b>3<\/b>/);
  assert.doesNotMatch(final, /football-owner|side-1 active/);
});

test('Football team names appear in the scoreline, possession and final result', () => {
  const game = gameById('football-soccer');
  const m = newMatch(game.id, ['Jo', 'Lee', 'Pat', 'Kim'],
    { teams: [1, 0, 1, 0], teamNames: ['Rovers', 'Town & City'], target: 3 });
  m.log = [dart(25), dart(20, 2), dart(20, 2), ...blank, dart(20, 2)];
  const s = compute(m);
  assert.match(sportProgress(game.id, compute({ ...m, log: m.log.slice(0, -1) })), /Ball with Town &#38; City/);
  const defending = compute({ ...m, log: m.log.slice(0, 3) });
  for (const simple of [false, true]) {
    const html = sportProgress(game.id, defending, { game, simple });
    assert.match(html, /side-0 active/);
    assert.match(html, /football-owner[^>]*>⚽<\/span> Town &#38; City/);
  }
  assert.match(game.result(s), /Town & City wins/);
  assert.match(s.lastVisitFeedback.small, /Rovers 0 .* 3 Town & City/);
});

const pairs = (id, log, opts = {}) => run(id, {
  teams: [1, 0, 1, 0], teamNames: ['Blue', 'Gold'], ...opts,
}, log, ['A', 'B', 'C', 'D']);

test('Golf doubles counts the better shot on each hole or adds both scores', () => {
  const first = [dart(1), dart(1, 3), dart(1, 2), dart(1, 3)];
  const log = Array.from({ length: 9 }, (_, i) => first.map(d => ({ ...d, seg: i + 1 }))).flat();
  const play = (events, teamMode) => pairs('golf', events, { golfAttempts: 1, teamMode });
  assert.deepEqual(play(first.slice(0, 2)).teamScores, [2, 3]);
  assert.deepEqual(play(first).teamScores, [2, 1]);
  const best = play(log);
  assert.deepEqual(best.teamScores, [18, 9]);
  assert.deepEqual(best.contributions, [27, 18, 9, 18]);
  assert.equal(winners(best), 'A & C');
  assert.match(best.recap.next, /Gold/);
  assert.equal(play(log.slice(0, -1)).winner, null);
  const both = play(log, 'combined');
  const panel = gameById('golf').panel(both);
  assert.equal(panel.match(/golf-delta[^>]*>-18</g).length, 2);
  assert.doesNotMatch(panel, /golf-mark bogey/);
  assert.deepEqual(both.teamScores, [36, 36]);
  assert.equal(both.winner, -1);
});

test('Alternate Shot Golf advances after two players, including a voluntary keep', () => {
  const log = [dart(1), next, dart(1, 2)];
  const play = () => pairs('golf', log, { teamMode: 'alternate' });
  assert.equal(play().current, 2);
  assert.equal(play().round, 2);
  for (let n = 2; n <= 9; n++) log.push(dart(n, 2), dart(n, 2));
  const s = play();
  assert.deepEqual(s.teamScores, [9, 11]);
  assert.deepEqual(s.contributions, [7, 5, 4, 4]);
  assert.equal(winners(s), 'B & D');
  assert.equal(s.throws.length, 18);
  assert.deepEqual(s.throws.slice(0, 4).map(d => d.player), [0, 1, 2, 3]);
});

test('Baker Bowling shares strike and spare bonuses, keeping the last fill rolls with the bowler', () => {
  const x = dart(20, 3), three = dart(20), seven = dart(20, 1, 70);
  const log = [x, miss, miss, three, seven, miss, miss, x, x, x, miss, miss];
  const s = pairs('bowling', log, { bowlFrames: 3 });
  assert.deepEqual(s.teamScores, [0, 70]);
  assert.deepEqual(s.contributions, [50, 0, 20, 0]);
  assert.deepEqual(s.cards[1], [[10], [3, 7], [10, 10, 10]]);
  assert.deepEqual(s.throws.map(d => d.player), [0, 1, 1, 2, 2, 3, 3, 0, 0, 0, 1, 1]);
  assert.equal(winners(s), 'A & C');
  const lane = pairs('bowling', [three, x, three, x, three, x, three, x, three, x, x],
    { bowlFrames: 3, laneMode: 'dart' });
  assert.equal(lane.current, 0);
  assert.equal(lane.round, 3);
  assert.deepEqual(lane.rolls, [10, 10]);
});

test('Combined Bowling gives all players complete games and individual bonuses', () => {
  const log = [];
  for (let frame = 1; frame <= 3; frame++) {
    for (let p = 0; p < 4; p++) log.push(...(p === 3 ? [miss, miss] : Array(frame === 3 ? 3 : 1).fill(dart(20, 3))));
  }
  const s = pairs('bowling', log, { teamMode: 'combined', bowlFrames: 3 });
  assert.deepEqual(s.scores, [90, 90, 90, 0]);
  assert.deepEqual(s.teamScores, [90, 180]);
  assert.equal(winners(s), 'A & C');
});

test('Aussie Rules keeps names, totals and played quarters in the same column', () => {
  const id = 'aussie-rules';
  const game = gameById(id);
  const s = run(id, {}, [dart(20), dart(5), miss, ...blank], ['Jack 2', 'Bot 5']);
  const card = game.panel(s);
  assert.equal(card.match(/<th scope="row">Q[1-4]<\/th>/g).length, 4);
  assert.match(game.prompt(s).action, /Hit 6 for a goal/);
  assert.match(card, /Jack 2<\/th><th scope="col">Bot 5/);
  assert.match(card, /Total<\/th><td class="cur"><small>1\.1<\/small> \(7\)<\/td><td><small>0\.0<\/small> \(0\)<\/td>/);
  assert.match(card, /Q1<\/th><td>1.1 \(7\)<\/td><td>0.0 \(0\)<\/td>/);
  assert.match(card, /Goals\.Behinds \(Points\) · Goals × 6 \+ Behinds/);
  assert.match(card, /Q2<\/th><td><\/td><td><\/td>/);
  const teams = game.panel(pairs(id, [dart(20), miss, miss, ...blank, dart(6, 2)]));
  assert.match(teams, /Blue<\/th><th scope="col" class="cur">Gold/);
  assert.match(teams, /Total<\/th><td><small>0\.0<\/small> \(0\)<\/td><td class="cur"><small>3\.0<\/small> \(18\)<\/td>/);
  assert.match(teams, /Q2<\/th><td><\/td><td>2.0 \(12\)<\/td>/);
});

test('All four Aussie Rules players throw every quarter and retain their own points', () => {
  const log = [20, 6, 3, 11].flatMap(n => [dart(n), miss, miss, ...blank, dart(n, 2), miss, miss, ...blank]);
  const s = pairs('aussie-rules', log, { teamMode: 'everyone' });
  assert.deepEqual(s.teamScores, [0, 72]);
  const card = gameById('aussie-rules').panel(s);
  assert.match(card, /Total<\/th><td><small>0\.0<\/small> \(0\)<\/td><td class="won"><small>12\.0<\/small> \(72\)<\/td>/);
  assert.match(sportFinishCard(gameById('aussie-rules'), s, [], false), /0\.0 \(0\) – 12\.0 \(72\)/);
  assert.equal(card.match(/3\.0 \(18\)/g).length, 4);
  assert.match(sportFinishCard(gameById('aussie-rules'), s, [], false), /Gold wins by 72 points/);
  assert.deepEqual(s.contributions, [24, 0, 48, 0]);
  assert.equal(winners(s), 'A & C');
  assert.match(gameById('aussie-rules').result(s), /Gold.*72/);
  assert.equal(pairs('aussie-rules', log.slice(0, -1), { teamMode: 'everyone' }).winner, null);
  assert.equal(pairs('aussie-rules', Array(48).fill(miss), { teamMode: 'everyone' }).winner, -1);
});

test('Sumo rotates partners across bouts and applies a slap-down to the whole side', () => {
  const shove = Array(3).fill(dart(20, 3));
  const log = [...shove, ...blank, ...shove];
  const s = pairs('sumo', log, { bouts: 3 });
  assert.deepEqual(s.scores, [0, 1]);
  assert.equal(s.current, 3);
  assert.equal(s.balance, 0);
  const slip = pairs('sumo', [...shove, ...blank], { slapDown: true });
  assert.equal(slip.balance, -11);
  assert.deepEqual(slip.contributions, [9, -2, 0, 0]);
  assert.equal(winners(slip), 'A & C');
  const rotate = pairs('sumo', [...shove, ...shove, ...shove], { edge: 5, bouts: 5 });
  assert.equal(rotate.current, 3);
  assert.deepEqual(rotate.scores, [1, 2]);
});

test('Doubles bots finish and replay team sports and scoring formats', () => {
  for (const [id, teamMode] of [['golf', 'alternate'], ['golf', 'best'], ['golf', 'combined'],
    ['bowling', 'baker'], ['bowling', 'combined'], ['aussie-rules'], ['sumo'], ['curling'], ['petanque'],
    ['baseball'], ['english-cricket'], ['snooker']]) {
    const game = gameById(id), random = rng(593);
    const m = newMatch(id, ['A', 'B', 'C', 'D'], { teams: [0, 1, 0, 1], teamMode, laneMode: 'dart', bouts: 3, edge: 5 });
    let s = compute(m);
    while (s.winner == null && m.log.length < 500) {
      m.log.push({ t: 'dart', ...game.bot(s, botLevel(s.current % 2 ? 4 : 8), random), src: 'bot' });
      s = compute(m);
      assert.doesNotMatch(sportProgress(id, s) + (game.panel?.(s) ?? ''), /undefined|NaN/);
    }
    assert.notEqual(s.winner, null, id);
    assert.deepEqual(compute(JSON.parse(JSON.stringify(m))).teamScores, s.teamScores);
  }
});

const ambrose = (log, opts = {}) => pairs('golf', log, { teamMode: 'ambrose', ...opts });

test('Ambrose banks the best dart, skips an ace’s partner and replays undo', () => {
  const log = [dart(1, 3), miss, next, dart(1, 2)];
  const s = ambrose(log);
  assert.equal(s.current, 2);
  assert.deepEqual(s.teamScores, [1, 2]);
  assert.equal(gameById('golf').endTurnLabel(s), 'Keep Birdie');
  const bank = ambrose([...log, { ...next, force: true }]);
  assert.equal(bank.round, 2);
  assert.equal(bank.lastVisit.darts.length, 0);
  assert.deepEqual(bank.contributions, [1, 1, 0, 0]);
  assert.match(gameById('golf').panel(bank), /Holes counted.*A · 1.*B · 1.*C · 0.*D · 0/);
  assert.equal(ambrose(log.slice(0, -1)).current, 1);
  assert.equal(ambrose([...log, dart(1, 2)]).teamScores[1], 1);
  assert.equal(gameById('golf').bot(ambrose([dart(1, 3)]), botLevel(5), () => 0).seg, 1);
});

test('Balanced Ambrose reserves holes, resets after nine and finishes on the last eligible seat', () => {
  const log = [], opts = { holes: 18, balancedAmbrose: true };
  for (let hole = 1; hole <= 18; hole++) {
    const s = ambrose(log, opts);
    assert.equal(s.round, hole);
    assert.equal(s.current, (hole - 1) % 9 >= 7 ? 2 : 0);
    if (hole === 10) assert.deepEqual(s.contributions, [0, 0, 0, 0]);
    log.push(dart(hole, 2), dart(hole, 2));
  }
  const end = ambrose(log, opts);
  assert.deepEqual(end.contributions, [7, 7, 2, 2]);
  assert.deepEqual(end.teamScores, [18, 18]);
  assert.equal(end.winner, -1);
});

test('Ambrose credits ties fairly and finishes unequal team scores', () => {
  const opts = { golfAttempts: 1 };
  assert.deepEqual(ambrose(Array(8).fill(miss), opts).contributions, [1, 1, 1, 1]);
  const log = Array.from({ length: 9 }, (_, i) => [miss, dart(i + 1, 2), dart(i + 1, 3)]).flat();
  assert.equal(ambrose(log, opts).winner, 1);
});

test('Curling counts both partners after four visits and the scoring side leads', () => {
  const bull = dart(25, 2), opts = { hammer: true, ends: 2 };
  const log = [miss, miss, miss, bull, bull, bull, miss, miss, miss, bull, bull, bull];
  assert.deepEqual(pairs('curling', log.slice(0, -1), opts).teamScores, [0, 0]);
  const s = pairs('curling', log, opts);
  assert.deepEqual(s.teamScores, [6, 0]);
  assert.deepEqual(s.contributions, [0, 3, 0, 3]);
  assert.equal(s.current, 1);
  assert.equal(pairs('curling', log.concat(Array(12).fill(miss)), opts).winner, 1);
  const takeout = pairs('curling', [bull, miss, miss, bull, ...Array(8).fill(miss)], { takeout: true });
  assert.deepEqual(takeout.teamScores, [1, 0]);
});

test('Pétanque rotates the jack and waits for both partners before declaring a win', () => {
  const log = Array(12).fill(dart(14));
  assert.equal(pairs('petanque', log.slice(0, -1), { goalPoints: 7 }).winner, null);
  assert.equal(pairs('petanque', log, { goalPoints: 7 }).winner, 1);
  const s = pairs('petanque', [...log, miss], { deadJack: true });
  assert.deepEqual(s.teamScores, [12, 10]);
  assert.equal(s.chooser, 2);
  assert.equal(s.current, 1);
});

test('Baseball rotates batters across visits and keeps runners for the next teammate', () => {
  const log = Array(3).fill(dart(1));
  const s = pairs('baseball', log);
  assert.equal(s.current, 2);
  assert.deepEqual(s.bases, [true, true, true]);
  assert.deepEqual(pairs('baseball', [...log, dart(1)]).teamScores, [0, 1]);
  assert.equal(pairs('baseball', [...log, miss, miss, miss]).current, 1);
  const fixed = pairs('baseball', [...log, miss, miss, miss], { halfInning: 'darts' });
  assert.equal(fixed.current, 2);
});

test('English Cricket hands the new innings to the next batter on the bowling team', () => {
  const opts = { wickets: 3, allRuns: true };
  const log = [dart(20), miss, miss, dart(25, 2), dart(25), next];
  const s = pairs('english-cricket', log, opts);
  assert.equal(s.current, 3);
  assert.equal(s.innings, 2);
  assert.deepEqual(s.wicketsTaken, [0, 3, 0, 0]);
  assert.deepEqual(s.teamScores, [0, 20]);
  const end = pairs('english-cricket', [...log, dart(1), miss, miss, dart(25, 2), dart(25), next], opts);
  assert.equal(end.winner, 0);
  assert.deepEqual(end.teamScores, [1, 20]);
});

test('Scotch Doubles rotates each pot, preserves the break and shares fouls', () => {
  const log = [dart(1), dart(25), dart(2)];
  const s = pairs('snooker', log);
  assert.equal(s.current, 2);
  assert.equal(s.breakScore, 9);
  assert.deepEqual(s.contributions, [2, 0, 7, 0]);
  assert.equal(pairs('snooker', log, { shortBreak: true }).current, 1);
  const foul = pairs('snooker', [...log, dart(3)], { snookerFoul: true });
  assert.deepEqual(foul.teamScores, [4, 9]);
  assert.equal(foul.current, 1);
  assert.equal(pairs('snooker', [...log, miss, miss]).current, 0);
});

test('Snooker starts a fresh break on red after a missed colour, including doubles and nominations', () => {
  const game = gameById('snooker');
  for (const opts of [{}, { singleRed: true }, { callColour: true }, { teams: [1, 0, 1, 0] }]) {
    const players = opts.teams ? ['A', 'B', 'C', 'D'] : ['A', 'B'];
    const log = [dart(1), ...(opts.callColour ? [{ t: 'nominate', seg: 7 }] : []), miss];
    const s = run('snooker', opts, log, players);
    assert.equal(s.current, 1);
    assert.equal(s.called, null);
    assert.equal(s.on, 1);
    assert.equal(s.breakScore, 0);
    assert.ok(game.highlights(s).every(h => h.tone === 'Red'));
    assert.deepEqual(run('snooker', opts, [...log, dart(opts.singleRed ? 7 : 25)], players).scores, [1, 0]);
  }
});

test('Snooker clears from yellow after missing the last free colour or reaching the break limit', () => {
  const game = gameById('snooker');
  const opts = { reds: 3 };
  const s = snooker([dart(1), dart(25), dart(2), dart(25), dart(3), miss], opts);
  assert.equal(s.current, 1);
  assert.equal(s.on, 2);
  assert.deepEqual(game.highlights(s), [{ seg: 16, tone: 'Yellow' }]);
  const capped = snooker([dart(1), dart(25), dart(2)], { shortBreak: true });
  assert.equal(capped.current, 1);
  assert.equal(capped.on, 1);
});

test('Football distinguishes a qualifying outer bull, progress toward a pair and scoring doubles', () => {
  const game = gameById('football-soccer');
  const marks = (opts, log = []) => game.highlights(duel(game.id, log, opts));
  assert.deepEqual(marks({}), [{ seg: 25, mult: 1, tone: 'goal' }]);
  assert.deepEqual(marks({ gainBall: 'inner' }), []);
  assert.equal(marks({ gainBall: 'pair' })[0].tone, 'hint');
  assert.equal(marks({ gainBall: 'pair' }, [dart(25)])[0].tone, 'goal');
  assert.equal(marks({}, [dart(25)]).length, 20);
  assert.deepEqual(marks({ goalDouble: 16, bullGoal: true }, [dart(25)]), [{ seg: 25, mult: 2, tone: 'goal' }]);
});

test('Target guidance respects singles, the inner black, adjacent lanes and bowling for wickets', () => {
  const game = gameById('snooker');
  assert.equal(game.highlights(snooker([], { singleRed: true }))[0].mult, 1);
  assert.equal(game.highlights(snooker([dart(1)], { blackInner: true })).at(-1).mult, 2);
  assert.deepEqual(gameById('bowling').highlights(bowl([], { neighbours: true })).map(h => h.seg), [20, 5, 1]);
  const cricket = gameById('english-cricket');
  assert.equal(cricket.highlights(duel(cricket.id, [])).length, 0);
  assert.equal(cricket.highlights(duel(cricket.id, [miss, miss, miss]))[0].mult, 1);
});

test('Rules explain the active scoring before team options and the optional reference', () => {
  const opts = { teams: [1, 0, 1, 0], teamMode: 'ambrose', golfFlat: true, golfAttempts: 2 };
  const html = sportRules(gameById('golf'), opts, ['A', 'B', '<C>', 'D'], 'Reference');
  assert.match(html, /fewest strokes[\s\S]*up to 2 darts[\s\S]*Outer single<\/span><b>3 strokes[\s\S]*Ambrose[\s\S]*<details[\s\S]*Reference/);
  assert.match(html, /&#60;C&#62;/);
  assert.doesNotMatch(html, /last dart|outer single 4|<C>/i);
  assert.match(scoringGuide('golf'), /replaces the previous score/);
  assert.match(scoringGuide('golf', { golfBest: true }), /best dart/);
  assert.doesNotMatch(scoringGuide('golf', { golfAttempts: 1 }), /Stop early/);
});

test('Scoring guidance follows selected targets and house rules', () => {
  assert.match(scoringGuide('football-soccer', { gainBall: 'pair', goalDouble: 7, target: 3 }), /two outer bulls.*D7.*3 goals/);
  assert.match(scoringGuide('sumo', { edge: 5, step: 30, contested: 18 }), /18.*30 points.*Reach 5 steps/);
  assert.match(scoringGuide('english-cricket', { allRuns: true, wickets: 3 }), /Every point.*3 wickets/);
  assert.doesNotMatch(scoringGuide('baseball', { directRuns: true, halfInning: 'darts' }), /runners|misses/);
  assert.match(scoringGuide('snooker', { singleRed: true }), /single 1.*2–7/);
  const pins = scoringGuide('bowling', { easyPins: true, capPins: true, noBonus: true });
  assert.match(pins, /inner single 4, double 6/);
  assert.doesNotMatch(pins, /scores zero|adds/);
  assert.match(scoringGuide('curling', { ends: 4 }), /4 rounds/);
  assert.match(scoringGuide('petanque', { goalPoints: 7 }), /at least 7/);
  assert.match(scoringGuide('aussie-rules'), /goal scores 6/);
});

test('Aussie Rules alternates both pairs over four quarters and announces the right starter', () => {
  const log = [20, 6, 3, 11].flatMap(n => [dart(n), miss, miss, ...blank]);
  const play = n => pairs('aussie-rules', log.slice(0, n));
  for (let q = 0; q < 4; q++) {
    const start = play(q * 6);
    assert.equal(start.round, q + 1);
    assert.equal(start.current, (q % 2) * 2);
    if (q) assert.match(gameById('aussie-rules').visitFeedback(play(q * 6 - 1), start).next, new RegExp(start.players[start.current] + ' up'));
  }
  assert.equal(play(23).winner, null);
  const s = play(24);
  assert.equal(winners(s), 'A & C');
  assert.deepEqual(s.contributions, [12, 0, 12, 0]);
  assert.deepEqual(s.teamScores, [0, 24]);
  assert.equal(s.throws.filter(d => d.player === 3).length, 6);
  assert.equal(compute({ gameId: 'aussie-rules', players: s.players, opts: { teams: s.opts.teams }, log }).winner, null);
});

test('Football shares a seeded double and only changes it on goals in changing mode', () => {
  const game = gameById('football-soccer');
  for (const goalMode of ['changing', 'random']) {
    const m = newMatch(game.id, ['A', 'B'], { seed: 22, goalMode, target: 10 });
    m.log.push(dart(25));
    const first = compute(m).scoringDouble;
    assert.ok(first >= 1 && first <= 20);
    m.log.push(dart(first % 20 + 1, 2));
    assert.equal(compute(m).scoringDouble, first);
    m.log.push(dart(first, 2), dart(25));
    const s = compute(m);
    assert.deepEqual(s.goals, [1, 0]);
    assert.equal(s.possession, 1);
    assert.equal(s.scoringDouble === first, goalMode === 'random');
    assert.equal(game.target(s).seg, s.scoringDouble);
    assert.equal(game.bot(s, botLevel(8), () => 0).seg, s.scoringDouble);
    assert.equal(compute(JSON.parse(JSON.stringify(m))).scoringDouble, s.scoringDouble);
    assert.equal(compute({ ...m, log: m.log.slice(0, 2) }).scoringDouble, first);
  }
});

test('New Best Ball matches use finished scores while Ambrose keeps earlier good darts', () => {
  const log = [dart(1, 3), miss, miss];
  const best = pairs('golf', log, { teamMode: 'best', golfBest: true });
  assert.equal(best.teamScores[1], 5);
  assert.equal(ambrose(log).teamScores[1], 2);
  assert.equal(golf(log, { golfBest: true }).scores[0], 2);
});

test('The curling house shows provisional scoring, tied rings, takeouts and undo', () => {
  const game = gameById('curling');
  const panel = (log, opts) => game.panel(duel('curling', log, opts));
  const log = [dart(25), dart(25), dart(20, 3)];
  assert.match(panel([]), /No stones in play/);
  assert.match(panel(log), /Jack holding 3/);
  assert.match(panel([...log, dart(5, 3)]), /Jack holding 2/);
  assert.match(panel([...log, dart(25)]), /Tied closest/);
  const takeout = panel([...log, dart(25)], { takeout: true });
  assert.match(takeout, /<s>25<\/s>/);
  assert.match(takeout, /Tied closest/);
  assert.doesNotMatch(panel(log, { takeout: true }), /<s>/);
  assert.match(panel([...log, dart(25, 2)]), /Sam holding 1/);
  assert.match(panel([...log, ...blank]), /No stones in play/);
  const full = pairs('curling', Array(12).fill(dart(25, 2)), { ends: 1 });
  const house = game.panel(full);
  assert.equal(house.match(/<g class="side-/g).length, 12);
  assert.match(house, /Tied closest/);
});

test('Golf rules label every part of the wedge with the selected stroke values', () => {
  const key = opts => sportRules(gameById('golf'), opts, null, '');
  assert.match(key({}), /Miss<\/span><b>5 strokes.*Double<\/span><b>1 stroke.*Outer single<\/span><b>4 strokes.*Treble<\/span><b>2 strokes.*Inner single<\/span><b>3 strokes/);
  assert.match(key({ golfFlat: true }), /Outer single<\/span><b>3 strokes/);
  assert.doesNotMatch(key({ golfAttempts: 1 }), /Stop early/);
});

test('Pétanque draws the jack between its two physical neighbours after placement', () => {
  const game = gameById('petanque');
  for (const [left, jack, right] of [[11, 14, 9], [5, 20, 1], [12, 5, 20]]) {
    const html = game.panel(duel('petanque', [dart(jack)]));
    assert.deepEqual([...html.matchAll(/<text [^>]+>([^<]+)/g)].map(m => m[1]),
      [String(left), '+1', String(jack), '+2', String(right), '+1']);
  }
  assert.match(game.panel(duel('petanque', [])), /Place the jack/);
  assert.match(game.panel(duel('petanque', [miss], { deadJack: true })), /data-act="nominate"/);
  assert.match(game.panel(duel('petanque', [miss])), /Jack · 20/);
});

test('Match progress follows the replayed stage, including final holes and undo', () => {
  const holes = Array.from({ length: 8 }, (_, i) => dart(i + 1, 2));
  assert.match(sportProgress('golf', golf(holes)), /Final hole · 9\/9.*Target 9/);
  assert.match(sportProgress('golf', golf(holes.slice(0, -1))), /Hole 8 \/ 9/);
  assert.match(sportProgress('bowling', bowl([...blank, miss, dart(20, 3)], { bowlFrames: 3 })), /Final frame.*Bonus roll/);
  assert.match(sportProgress('curling', duel('curling', [dart(25), miss, miss, dart(25)], { takeout: true })), /2 stones left/);
  assert.match(sportProgress('aussie-rules', pairs('aussie-rules', [...blank, ...blank])), /Quarter 2 \/ 4/);
  assert.match(sportProgress('petanque', duel('petanque', [...blank, ...blank])), /Round 2.*First to 13/);
});

test('Series progress distinguishes an opening game from a decider', () => {
  const max = Array(3).fill(dart(20, 3));
  const deciding = sportProgress('sumo', duel('sumo', [...max, ...max], { bouts: 3, edge: 5 }));
  assert.match(deciding, /Deciding bout.*1 – 1/);
  assert.equal(deciding.match(/<i class="won"><\/i><i><\/i>/g)?.length, 2);
  assert.doesNotMatch(sportProgress('sumo', duel('sumo', [], { bouts: 1 })), /bout-wins/);
  assert.match(sportProgress('snooker', snooker([], { bestOf: 3, reds: 3 })), /Frame 1 · Best of 3.*3 reds left/);
});

test('Desktop Golf keeps the same headline through landing, Keep and the next player handoff', () => {
  const game = gameById('golf');
  const par = dart(1, 1, 65);
  const start = duel('golf', []);
  assert.equal(game.shotPrompt(start).headline, 'Aim at 1');
  const before = duel('golf', [par]);
  const live = game.shotPrompt(before);
  assert.equal(live.headline, 'Par · 3 strokes');
  assert.match(live.note, /Keep Par/);
  const flash = sportOutcome(game, before, duel('golf', [par, next])).flash;
  const kept = game.shotPrompt(flash.stage, { complete: true, next: flash.next });
  assert.equal(kept.headline, live.headline);
  assert.match(kept.note, /Score recorded · Sam to throw/);
  for (const play of [log => duel('golf', log, { golfBest: true }),
    log => pairs('golf', log, { teamMode: 'ambrose' })]) {
    const shots = [dart(1, 3), par];
    const prior = play(shots);
    const landing = game.shotPrompt({ ...prior, turn: [...shots, miss] }, { landing: true });
    const stage = sportRecapState('golf', prior, play([...shots, miss]));
    assert.equal(landing.headline, 'Birdie · 2 strokes');
    assert.equal(game.shotPrompt(stage, { complete: true }).headline, landing.headline);
    assert.match(game.shotPrompt(stage, { complete: true, pull: true }).note, /Pull darts/);
  }
});

test('Golf explains the risk of replacing a shot only when the last dart counts', () => {
  const game = gameById('golf');
  assert.match(game.hint(golf([])), /Double 1 for a hole-in-one/);
  const par = [dart(1, 1, 65)];
  assert.match(game.hint(golf(par)), /Par · 3 strokes · Keep it or risk another dart/);
  assert.match(game.hint(golf([...par, miss], { golfBest: true })), /Par · 3 strokes · Try again safely/);
  assert.match(game.hint(pairs('golf', par, { teamMode: 'ambrose' })), /Try again safely/);
});

test('Bowling suggests a legal bed or clears guidance when no hit fits', () => {
  const game = gameById('bowling');
  assert.match(game.hint(bowl([])), /Treble 20/);
  assert.match(game.hint(bowl([dart(20, 1, 130)])), /Inner single 20/);
  const first = [dart(20, 2)];
  const blocked = bowl(first);
  assert.match(game.hint(blocked), /No scoring hit.*1 pin left/);
  assert.equal(game.target(blocked), null);
  assert.deepEqual(game.highlights(blocked), []);
  assert.match(game.hint(bowl(first, { capPins: true })), /Treble 20/);
  assert.match(game.hint(bowl(first, { easyPins: true })), /Inner single 20/);
});

test('Sports keep open choices wide and leave the treble ring around the bull', () => {
  const camera = (id, log = [], opts = {}) => sportCamera(gameById(id), duel(id, log, opts));
  for (const id of ['english-cricket', 'petanque', 'sumo', 'snooker'])
    assert.deepEqual(camera(id).viewBox, FULL_VIEW, id);
  assert.deepEqual(camera('football-soccer', [dart(25)]).viewBox, FULL_VIEW);
  for (const cam of [camera('football-soccer'), camera('english-cricket', blank), camera('curling')]) {
    assert.equal(cam.mode, 'bull');
    for (const n of [-107, 107]) {
      assert.ok(pointInView(n, 0, cam.viewBox));
      assert.ok(pointInView(0, n, cam.viewBox));
    }
  }
  for (const cam of [camera('golf'), camera('baseball'), camera('bowling'),
    camera('petanque', [dart(14)]), camera('sumo', [], { contested: 19 })]) {
    assert.ok(cam.viewBox[2] >= 254 && cam.viewBox[2] < 452);
    assert.ok(pointInView(0, 0, cam.viewBox));
  }
});

test('Curling records zeroes, keeps the resolved house and rebuilds after undo', () => {
  const game = gameById('curling');
  const opts = { ends: 4, hammer: true, takeout: true };
  const log = [dart(9), miss, miss, dart(9), dart(9, 3), miss];
  const s = duel('curling', log, opts);
  const review = sportRecapState('curling', duel('curling', log.slice(0, -1), opts), s);
  assert.deepEqual(s.endScores, [[0, 2]]);
  assert.equal(review.end, 1);
  assert.match(game.panel(review), /<s>S9<\/s>/);
  assert.match(game.panel(review), /Sam \+2/);
  assert.match(game.panel(review), /Next end · Hammer · Jack throws last/);
  const card = sportProgress('curling', review);
  assert.match(card, /class="current scored">2/);
  assert.doesNotMatch(card, /stage-track/);
  assert.doesNotMatch(game.panel(review), /curl-card/);
  assert.deepEqual(duel('curling', log.slice(0, -1), opts).endScores, []);
  assert.equal(duel('curling', [...log, miss], opts).end, 2);
  const blanked = duel('curling', [...log, ...blank, ...blank], opts);
  assert.deepEqual(blanked.endScores, [[0, 2], [0, 0]]);
  assert.match(game.panel(sportRecapState('curling', s, blanked)), /Blank end · No stones in play/);
  const team = pairs('curling', [dart(25, 2), ...Array(11).fill(miss)], { ends: 1 });
  assert.deepEqual(team.endScores, [[0, 1]]);
  assert.equal(sportRecapState('curling', s, team), team);
  assert.match(sportProgress('curling', team), /Gold.*class="scored">1/);
});

test('Sumo limits regulation to equal visits and keeps old unlimited matches intact', () => {
  const one = [dart(20), miss, miss];
  for (const n of [4, 8, 12]) {
    const log = [...Array((n - 1) * 6).fill(miss), ...one];
    const opts = n === 8 ? {} : { boutRounds: n };
    const before = duel('sumo', log, opts);
    assert.equal(before.winner, null);
    assert.equal(before.rounds.length, n);
    assert.match(sportProgress('sumo', before), /Final round[\s\S]*sumo-card[\s\S]*sumo-ring/);
    const after = duel('sumo', [...log, ...blank], opts);
    assert.equal(after.winner, 0);
    assert.deepEqual(after.rounds.at(-1), [1, 0]);
    assert.equal(after.balance, 1);
    assert.match(after.outcome, /Ahead on steps/);
  }
  const log = [...Array(60).fill(miss), ...one, ...blank];
  assert.equal(duel('sumo', log, { boutRounds: 0 }).winner, null);
  assert.equal(compute({ gameId: 'sumo', players: ['A', 'B'], opts: { reachEdge: true }, log }).winner, null);
  assert.equal(duel('sumo', Array(3).fill(dart(20, 3)), { edge: 5 }).winner, 0);
});

test('Sumo decider counts qualifying points only, then uses earlier points or a draw', () => {
  const opts = { boutRounds: 4, contested: 19, slapDown: true };
  const tied = Array(24).fill(dart(19));
  const a = [...tied, dart(19), miss, miss];
  const s = duel('sumo', a, opts);
  assert.deepEqual(s.decider, [19, null]);
  assert.equal(s.balance, 0);
  assert.equal(s.winner, null);
  assert.match(sportProgress('sumo', s), /sport-action.*19[\s\S]*Highest points/);
  assert.equal(duel('sumo', [...a, dart(20, 3), miss, miss], opts).winner, 0);
  assert.equal(duel('sumo', [...a, dart(19, 2), miss, miss], opts).winner, 1);
  assert.equal(duel('sumo', [...a, dart(19), miss, miss], opts).winner, -1);
  const tieBreak = [dart(18), ...tied.slice(1), ...blank, ...blank];
  const win = duel('sumo', tieBreak, { boutRounds: 4 });
  assert.equal(win.winner, 1);
  assert.match(win.outcome, /Total points/);
  assert.equal(duel('sumo', tieBreak.slice(0, -1), { boutRounds: 4 }).winner, null);
});

test('Sumo draws consume scheduled bouts and review preserves the last position', () => {
  const game = gameById('sumo');
  const opts = { boutRounds: 4, bouts: 3 };
  const drawn = Array(30).fill(miss);
  const win = [dart(20), ...Array(23).fill(miss)];
  const state = duel('sumo', win, opts);
  const review = game.reviewBout(state);
  assert.equal(review.balance, 1);
  assert.equal(state.balance, 0);
  assert.equal(review.rounds.length, 4);
  assert.deepEqual(state.rounds, []);
  assert.equal(state.current, 1);
  assert.equal(game.reviewBout(duel('sumo', [...win, miss], opts)), null);
  assert.equal(duel('sumo', [...drawn, ...drawn, ...drawn], opts).winner, -1);
  assert.equal(duel('sumo', [...win, ...drawn, ...drawn], opts).winner, 0);
  const team = pairs('sumo', [...drawn, ...win, ...drawn], opts);
  assert.deepEqual(team.scores, [1, 0]);
  assert.equal(team.opts.teams[team.winner], 0);
});

test('New sports limits end scoreless matches, preserve undo and leave old logs unlimited', () => {
  for (const [id, darts] of [['football-soccer', 72], ['petanque', 72], ['english-cricket', 240],
    ['baseball', 66], ['snooker', 72]]) {
    const log = Array(darts).fill(miss);
    const played = duel(id, log);
    assert.equal(played.winner, -1, id);
    assert.equal(played.throws.length, darts, id);
    assert.equal(duel(id, log.slice(0, -1)).winner, null, id);
    assert.match(gameById(id).result(played), id === 'english-cricket' ? /^Match tied$/ : /drawn/i, id);
    assert.equal(duel(id, log, { playLimit: 0 }).winner, null, id);
    const old = { gameId: id, players: ['A', 'B'], opts: {}, log };
    assert.equal(compute(old).winner, null, id);
    assert.doesNotMatch(sportRules(gameById(id), {}, old.players, ''), /Round limit|Turns per side|Visits per half|Rounds per innings/);
  }
});

test('Football replays from oversized online rooms count every side at full time', () => {
  const log = Array(72).fill(miss);
  const replay = () => run('football-soccer', { playLimit: 12 }, log, ['A', 'B', 'C']);
  log[6] = dart(25);
  log[7] = dart(20, 2);
  const after = replay();
  assert.deepEqual(after.goals, [0, 0, 1]);
  assert.equal(after.winner, 2);
  assert.match(after.lastVisitFeedback.small, /C 1/);
  assert.equal(gameById('football-soccer').result(after), 'C wins! · 1 goal');
  log[0] = dart(25);
  log[1] = dart(20, 2);
  assert.equal(replay().winner, -1);
});

test('Football gives the trailing side a final visit and credits the leading team', () => {
  const log = [dart(25), dart(20, 2), ...Array(70).fill(miss)];
  const before = pairs('football-soccer', log.slice(0, -1));
  assert.match(sportProgress('football-soccer', before), /Final round.*12\/12/);
  const after = pairs('football-soccer', log);
  assert.equal(after.opts.teams[after.winner], 1);
  assert.match(after.lastVisitFeedback.next, /Gold wins/);
  assert.deepEqual(after.goals, [0, 1]);
  assert.equal(duel('football-soccer', [...log.slice(0, -2), dart(25), dart(16, 2)]).winner, -1);
});

test('Pétanque finishes the entire doubles round before counting a lead below target', () => {
  const log = [dart(14), dart(14), ...Array(142).fill(miss)];
  assert.equal(pairs('petanque', log.slice(0, -1)).winner, null);
  const after = pairs('petanque', log);
  assert.equal(after.opts.teams[after.winner], 1);
  assert.deepEqual(after.scores, [0, 2]);
  assert.match(after.recap.next, /Gold wins/);
});

test('Cricket swaps roles at the limit without inventing wickets and resets every innings', () => {
  const opts = { playLimit: 6, batTwice: true };
  const first = [dart(20), dart(20), dart(20), ...Array(33).fill(miss)];
  const after = pairs('english-cricket', first, opts);
  assert.equal(after.innings, 2);
  assert.equal(after.current % 2, after.batter);
  assert.equal(after.inningsVisits, 0);
  const feedback = gameById('english-cricket').visitFeedback(pairs('english-cricket', first.slice(0, -1), opts), after);
  assert.equal(feedback.text, 'Innings complete');
  assert.match(feedback.small, /20 runs.*0 of 10 wickets/);
  const end = pairs('english-cricket', [...first, ...Array(108).fill(miss)], opts);
  assert.equal(end.winner, 0);
  assert.equal(end.innings, 4);
});

test('Baseball caps a perfect batting streak, respects earlier outs and allows two extra innings', () => {
  const opts = { playLimit: 2, innings: 3 };
  const top = duel('baseball', Array(6).fill(dart(1)), opts);
  assert.equal(top.batting, 1);
  assert.equal(top.outs, 0);
  assert.equal(top.lastVisitFeedback.text, 'Visit limit reached');
  assert.equal(top.runs[0], 3);
  const bottom = duel('baseball', [...Array(6).fill(dart(1)), ...blank], opts);
  assert.equal(bottom.inning, 2);
  assert.equal(bottom.lastVisitFeedback.text, 'Side retired!');
  for (const tie of ['bull', 'extra', 'runner', 'draw']) {
    const end = duel('baseball', Array(30).fill(miss), { ...opts, tie, halfInning: 'darts' });
    assert.equal(end.winner, -1);
    assert.equal(end.inning, tie === 'draw' ? 3 : 5);
  }
});

test('Snooker counts whole breaks, credits the leader, and drawn frames consume the series', () => {
  const opts = { playLimit: 12, bestOf: 3, singleRed: true };
  const first = [...Array(23).fill(miss), dart(1), dart(7), dart(1)];
  const breaking = snooker(first, opts);
  assert.equal(breaking.framesPlayed, 0);
  assert.equal(breaking.frameTurns, 23);
  const nextFrame = snooker([...first, miss], opts);
  assert.deepEqual(nextFrame.frames, [0, 1]);
  assert.equal(nextFrame.current, 1);
  assert.equal(nextFrame.frameTurns, 0);
  const end = snooker([...first, miss, ...Array(48).fill(miss)], opts);
  assert.equal(end.winner, 1);
  assert.equal(end.framesPlayed, 3);
  assert.equal(end.recap.text, 'Frame drawn');
  assert.equal(pairs('snooker', Array(72).fill(miss), opts).winner, -1);
});

test('Golf handoffs use the real course order, next partner and the correct side of the turn', () => {
  const game = gameById('golf');
  const opts = { holes: 18, golfRandom: true, seed: 42, golfAttempts: 1 };
  const play = n => duel('golf', Array(n).fill(miss), opts);
  const sameHole = game.visitFeedback(play(0), play(1));
  assert.equal(sameHole.next, 'Sam to throw');
  const ten = play(18);
  assert.equal(game.visitFeedback(play(17), ten).next, 'Jack · Hole 10 · Aim at ' + ten.course[9]);
  const ambrose = log => pairs('golf', log, { teamMode: 'ambrose' });
  const ace = dart(1, 2);
  assert.equal(game.visitFeedback(ambrose([ace]), ambrose([ace, ace])).next, 'A · Hole 2 · Aim at 2');
  assert.doesNotMatch(game.visitFeedback(play(35), play(36)).next, /Hole 19|to throw/);
});

test('Bowling recaps distinguish the next side, Baker partner and a bonus roll after choosing a lane', () => {
  const game = gameById('bowling');
  const strike = dart(20, 3);
  const baker = log => pairs('bowling', log, { teamMode: 'baker', newLane: true });
  assert.equal(game.visitFeedback(baker([]), baker([strike])).next, 'B to throw');
  assert.equal(game.visitFeedback(baker([strike]), baker([strike, strike])).next, 'C · Frame 2 · Lane 1');
  const lane = log => bowl(log, { bowlFrames: 3, laneMode: 'dart' });
  const start = [...blank, ...blank, dart(19), dart(19, 3)];
  const bonus = [...start, dart(19, 3)];
  const extra = game.visitFeedback(lane(start), lane(bonus));
  const held = sportRecapState('bowling', lane(start), lane(bonus));
  assert.equal(game.visitLimit(held), 3);
  assert.equal(game.shotLabel(held, dart(19), 0), 'Lane 19');
  assert.equal(game.shotLabel(held, dart(19, 3), 2), 'X · Strike!');
  assert.equal(game.visitLimit(lane(bonus)), 1);
  const last = dart(19, 2);
  const landing = game.landingState(lane(bonus), last, lane([...bonus, last]));
  assert.equal(game.shotLabel(landing, last, 0), '9 pins');
  assert.equal(game.visitLimit({ ...lane(bonus), ...landing }), 1);
  assert.deepEqual(bowlingFrames(held).at(-1), ['X', 'X', '', '']);
  assert.deepEqual(bowlingFrames(lane(bonus)).at(-1), ['X', 'X', '', '']);
  assert.equal(extra.small, 'Bonus roll');
  assert.equal(extra.next, 'Jack · Continue · Lane 19');
  assert.doesNotMatch(game.visitFeedback(lane(bonus), lane([...bonus, dart(19, 3)])).next, /Frame 4|Continue/);
});

test('Twenty20 counts batting and bowling as one over and ends on the winning dart', () => {
  const cricket = log => duel('english-cricket', log);
  const twenty = dart(20);
  const first = [twenty, twenty, twenty, ...Array(117).fill(miss)];
  const afterBat = cricket(first.slice(0, 3));
  assert.match(sportProgress('english-cricket', afterBat), /Over 1 \/ 20/);
  assert.match(sportProgress('english-cricket', cricket(first.slice(0, 6))), /Over 2 \/ 20/);
  assert.match(sportProgress('english-cricket', cricket(first.slice(0, -1))), /Over 20 \/ 20/);
  const chase = cricket(first);
  const game = gameById('english-cricket');
  assert.equal(chase.current, 1);
  assert.match(game.panel(chase), /Sam needs 21 runs to win · 20 overs left/);
  const tied = [...first, twenty, twenty, twenty, ...blank];
  assert.match(game.panel(cricket(tied)), /Sam needs one run to win · 19 overs left/);
  const won = cricket([...tied, dart(20, 3), miss]);
  assert.equal(won.winner, 1);
  assert.equal(won.throws.length, tied.length + 1);
  assert.deepEqual(won.runs, [20, 40]);
  assert.equal(cricket(tied).winner, null);
  assert.equal(game.visitFeedback(cricket(tied), won).next, 'Sam wins by 10 wickets');
  assert.match(sportFinishCard(game, won, [], false), /Sam wins by 10 wickets[\s\S]*20\/0 – 40\/0/);
});

test('Traditional stays unlimited and a wide can decide a cricket chase in doubles', () => {
  const s = duel('english-cricket', Array(246).fill(miss), { cricketFormat: 'traditional' });
  assert.equal(s.innings, 1);
  assert.doesNotMatch(sportProgress('english-cricket', s), /Over |Round /);
  const opts = { cricketFormat: 'traditional', wickets: 3, wides: true };
  const start = [...blank, dart(25, 2), dart(25), next, ...blank];
  const end = pairs('english-cricket', [...start, dart(8, 2)], opts);
  assert.equal(end.winner, 1);
  assert.deepEqual(end.teamScores, [8, 0]);
  assert.match(sportFinishCard(gameById('english-cricket'), end, [], false), /Blue wins by 3 wickets[\s\S]*8\/0 – 0\/3/);
  assert.match(gameById('english-cricket').visitFeedback(pairs('english-cricket', start, opts), end).small, /Wide/);
});

test('Test Match totals innings, can finish after three, and shows the fourth innings target', () => {
  const play = log => duel('english-cricket', log, { cricketFormat: 'test', wickets: 3, allRuns: true });
  const innings = n => [dart(n), miss, miss, dart(25, 2), dart(25), next];
  const early = play([1, 10, 2].flatMap(innings));
  assert.equal(early.innings, 3);
  assert.equal(early.winner, 1);
  const game = gameById('english-cricket');
  assert.match(sportFinishCard(game, early, [], false), /Sam wins by an innings and 7 runs[\s\S]*3 – 10/);
  const fourth = [10, 5, 7].flatMap(innings);
  const s = play(fourth);
  assert.equal(s.innings, 4);
  assert.equal(s.current, 1);
  const panel = gameById('english-cricket').panel(s);
  assert.deepEqual(s.inningsCard, [{ runs: 10, wickets: 3 }, { runs: 5, wickets: 3 }, { runs: 7, wickets: 3 }]);
  assert.match(panel, /Jack<\/th>[\s\S]*>10\/3<.*>7\/3<.*class="sum">17</);
  assert.match(panel, /Sam<\/th>[\s\S]*Batter[\s\S]*>5\/3<.*>0\/0<.*class="sum">5</);
  assert.match(panel, /Target 18 · Sam needs 13 runs to win/);
  assert.match(gameById('english-cricket').panel(early), /Sam<\/th>[\s\S]*>10\/3<\/td><td><\/td>/);
  assert.equal(play([...fourth, dart(12)]).winner, null);
  assert.equal(play([...fourth, dart(13)]).winner, 1);
  assert.equal(play([...fourth, ...innings(12)]).winner, -1);
  assert.equal(game.result(play([...fourth, ...innings(12)])), 'Match tied');
  assert.equal(game.result(play([...fourth, ...innings(11)])), 'Jack wins by 1 run');
  assert.equal(game.result(play([...fourth, dart(13)])), 'Sam wins by 3 wickets');
  assert.equal(game.result(play([...fourth, ...blank, dart(25, 2), miss, miss, dart(13)])), 'Sam wins by 1 wicket');
});

test('English Cricket Quick counts every run and swaps after five overs or three wickets', () => {
  const quick = log => duel('english-cricket', log, { cricketFormat: 'quick', wickets: 10,
    allRuns: false, missOut: true, wides: true, batterBullOut: 'both' });
  const first = [dart(2), ...Array(29).fill(miss)];
  assert.match(sportProgress('english-cricket', quick(first.slice(0, -1))), /Over 5 \/ 5/);
  assert.equal(quick(first).current, 1);
  assert.deepEqual(quick(first).runs, [2, 0]);
  assert.equal(quick([...first, dart(3)]).winner, 1);
  assert.equal(quick([...first, ...first]).winner, -1);
  const allOut = [...blank, dart(25), dart(25, 2)];
  assert.equal(quick(allOut).pendingInnings, false);
  assert.equal(quick(allOut).innings, 2);
  assert.equal(quick([...allOut, dart(3)]).winner, 1);
  assert.equal(quick([...allOut, next]).innings, 2);
  assert.equal(quick([dart(25, 2)]).wickets, 0);
});

test('English Cricket presets reset house rules and allow custom overs and innings', () => {
  const game = gameById('english-cricket');
  const opts = {};
  for (const [format, overs, twice, wickets, runs] of [
    ['quick', 5, false, 3, true], ['test', 0, true, 10, false],
    ['traditional', 0, false, 10, false], ['t20', 20, false, 10, false],
  ]) {
    Object.assign(opts, { cricketFormat: format, wides: true }, game.presetFor('cricketFormat', format));
    assert.deepEqual([opts.cricketOvers, opts.batTwice, opts.wickets, opts.allRuns, opts.wides],
      [overs, twice, wickets, runs, false]);
  }
  Object.assign(opts, { cricketOvers: 10, batTwice: true });
  const play = n => duel('english-cricket', Array(n).fill(miss), opts);
  assert.equal(play(60).innings, 2);
  assert.equal(play(120).innings, 3);
  assert.equal(play(240).winner, -1);
  assert.match(game.setupGuide(opts), /10 overs per innings/);
});

test('Sport options belong to one game across tab switches, reloads and resets', () => {
  let setup = { gameId: 'football-soccer', opts: { playLimit: 12, unrelated: 3 }, players: [1, 2] };
  const pick = id => {
    selectSetupGame(setup, id);
    return setup.opts;
  };
  assert.equal(pick('snooker').playLimit, 36);
  pick('baseball').playLimit = 0;
  assert.equal(pick('petanque').playLimit, 12);
  setup = JSON.parse(JSON.stringify(setup));
  assert.equal(pick('football-soccer').unrelated, undefined);
  assert.equal(setup.opts.playLimit, 12);
  assert.equal(pick('baseball').playLimit, 0);
  assert.equal(pick('snooker').playLimit, 36);
  assert.deepEqual(setup.players, [1, 2]);
});

test('Timed Sumo counts only pauses within this bout and respects expired clocks', () => {
  const m = newMatch('sumo', ['A', 'B'], { quickBout: true });
  m.log = [1, 2, 3, 94, 95, 96].map((sec, i) => ({ ...dart(i < 3 ? 20 : 1), ts: sec * 1000 }));
  m.pauses = [[0, 500], [3500, 93500]];
  assert.equal(compute(m).winner, null);
  assert.equal(compute(m).deadline, 151000);
  m.pauses.push([97000, 99000]);
  assert.equal(compute(m).deadline, 153000);
  m.log.push(...[100, 101, 102, 103, 104, 153].map(sec => ({ ...miss, ts: sec * 1000 })));
  assert.equal(compute(m).winner, 0);
  m.pauses = [[62000, 90000]];
  assert.equal(compute(m).winner, 0);
});

test('Bowling keeps the same frame but splits the fill ball into a new visit', () => {
  const m = newMatch('bowling', ['A', 'B'], { laneMode: 'dart', bowlFrames: 3 });
  const strike = dart(20, 3);
  m.log = [...Array(5).fill([dart(20), strike]).flat(), strike, strike];
  const s = compute(m);
  assert.equal(previousVisit(s).darts.length, 1);
  assert.equal(s.current, 1);
  assert.deepEqual(matchSheet(m).visits.slice(-2).map(v => [v[1], v[4].length]), [[3, 3], [3, 1]]);
  m.log.pop();
  assert.equal(previousVisit(compute(m)).darts.length, 3);
});

test('Cricket pavilion keeps the final wicket through landing and recap, then resets for the chase', () => {
  const game = gameById('english-cricket');
  const play = log => duel(game.id, log, { cricketFormat: 'quick' });
  const log = [dart(20), miss, miss, dart(25, 2)];
  const before = play(log), last = dart(25), after = play([...log, last]);
  assert.equal(game.panel(before).match(/class="fallen"/g).length, 2);
  for (const stage of [{ ...before, ...game.landingState(before, last, after) }, sportRecapState(game.id, before, after)]) {
    const html = sportProgress(game.id, stage, { game });
    assert.equal(html.match(/class="fallen"/g).length, 3);
    assert.match(html, /Runs\/Wickets lost[\s\S]*Jack<\/th>[\s\S]*class="sum current"[^>]*>20\/3</);
    assert.doesNotMatch(html, /sport-totals|stage-track|needs .* to win/);
  }
  assert.doesNotMatch(game.panel(after), /class="fallen"/);
  assert.match(game.panel(after), /Target 21 · Sam needs 21 runs to win/);
  const won = play([...log, last, dart(7, 3)]);
  assert.match(game.panel(won), /class="won"[\s\S]*Sam<\/th>[\s\S]*class="sum"[^>]*>21\/0</);
  assert.doesNotMatch(game.panel(won), /needs .* to win|This visit|cricket-stumps/);
});

test('Cricket pavilion respects custom wickets and the batting team when Gold opens', () => {
  const game = gameById('english-cricket');
  for (const wickets of [3, 5, 10, 11]) {
    const s = pairs(game.id, [dart(20), dart(20), dart(20), dart(25)], { cricketFormat: 't20', wickets });
    const html = game.panel(s);
    assert.equal(html.match(/<i(?: class="fallen")?>/g).length, wickets);
    assert.match(html, /Gold<\/th>[\s\S]*Batter[\s\S]*class="sum current"[^>]*>20\/1</);
    assert.match(html, /Blue<\/th>[\s\S]*Bowler[\s\S]*<td class="sum"><\/td>/);
  }
});

test('Cricket previews the chase without banking runs and clears the old innings call', () => {
  const game = gameById('english-cricket');
  const play = log => duel(game.id, log, { cricketFormat: 'quick' });
  const start = [...Array(3).fill(dart(20)), ...Array(27).fill(miss)];
  const s = play([...start, dart(20, 3)]);
  assert.deepEqual(s.runs, [60, 0]);
  assert.match(game.panel(s), /\+60 runs.*This visit.*Sam needs one run to win/s);
  assert.match(game.panel(play(start)), /Sam needs 61 runs/);
  const won = play([...start, dart(20, 3), dart(1)]);
  assert.doesNotMatch(game.call(won), /bats next/);
  assert.match(sportOutcome(game, s, won).finish, /Sam wins by 3 wickets/);
  assert.match(game.hint(duel(game.id, [dart(20), dart(20)])), /Every extra point/);
  assert.match(game.hint(duel(game.id, [dart(20)])), /21 more points/);
  const out = duel(game.id, [dart(25, 2)], { batterBullOut: true });
  assert.doesNotMatch(game.panel(out), /\+10 runs/);
});

test('Capped finishes keep the reason on the board and in the call without covering the result', () => {
  for (const [id, darts, reason] of [
    ['football-soccer', 72, '12 rounds complete'], ['petanque', 72, '12 rounds complete'],
    ['english-cricket', 240, '20 overs complete'], ['baseball', 66, 'Two extra innings complete'],
    ['snooker', 72, '36 turns each'],
  ]) {
    const game = gameById(id);
    const before = duel(id, Array(darts - 1).fill(miss));
    const after = duel(id, Array(darts).fill(miss));
    const outcome = sportOutcome(game, before, after);
    assert.ok(outcome.finish.includes(reason), id);
    assert.equal(outcome.flash, null, id);
    assert.match(sportFinishCard(game, after, [], false), /sport-finish/, id);
    assert.ok(sportProgress(id, after, { game }).includes(reason), id);
  }
});

test('Baseball line score distinguishes empty innings, live runs and completed shutouts', () => {
  const game = gameById('baseball');
  const card = s => sportProgress(game.id, s, { game });
  const play = log => duel(game.id, log, { innings: 3, halfInning: 'darts', directRuns: true });
  const first = play(blank);
  assert.deepEqual(first.inningRuns, [[0], []]);
  assert.match(card(first), /Jack<\/th><td>0<\/td><td><\/td><td><\/td>/);
  assert.match(card(first), /Sam<\/th><td class="current">0<\/td>/);
  const before = play([...blank, dart(1), miss]);
  const last = dart(1, 2);
  const after = play([...blank, dart(1), miss, last]);
  assert.match(card(before), /Sam<\/th><td class="current">1</);
  for (const stage of [{ ...before, ...game.landingState(before, last, after) }, sportRecapState(game.id, before, after)]) {
    assert.match(card(stage), /Sam<\/th><td class="current">3</);
    assert.doesNotMatch(card(stage), /sport-totals|stage-track/);
  }
  assert.match(card(after), /Jack<\/th><td>0<\/td><td class="current">0</);
  assert.deepEqual(after.inningRuns, [[0], [3]]);
});

test('Baseball preserves team batting order and the seventh-inning adjustment', () => {
  const game = gameById('baseball');
  const log = [dart(1, 3), ...Array(38).fill(miss)];
  const state = pairs(game.id, log, { innings: 7, directRuns: true, halfInning: 'darts', stretch: true });
  const html = sportProgress(game.id, state, { game });
  assert.deepEqual(state.inningRuns[0], [3, 0, 0, 0, 0, 0, 0]);
  assert.match(html, /Gold<\/th><td>3<.*Score halved.*class="sum">1<.*Blue<\/th>/);
  assert.deepEqual(state.runs, [1, 0]);
});

test('Baseball adds extra innings and leaves no active cell on the final line score', () => {
  const game = gameById('baseball');
  const opts = { innings: 3, halfInning: 'darts', tie: 'bull' };
  const state = duel(game.id, [...Array(18).fill(miss), dart(25, 2), ...Array(5).fill(miss)], opts);
  const card = sportProgress(game.id, state, { game });
  assert.deepEqual(state.inningRuns, [[0, 0, 0, 2], [0, 0, 0, 0]]);
  assert.match(card, /scope="col">4<.*class="won".*Jack/);
  assert.doesNotMatch(card, /class="current"|aria-current="step"/);
});

test('Baseball shows this half’s runs through the final dart and caps only the dots', () => {
  const game = gameById('baseball');
  const play = (log, opts) => duel(game.id, log, opts);
  const triple = dart(1, 3);
  const runs = Array(7).fill(triple);
  const check = (s, n) => {
    const row = game.panel(s).match(/<b class="baseball-runs"[^>]*>(.*?)<\/b>/)[1];
    assert.equal((row.match(/class="lit"/g) ?? []).length, Math.min(n, 5));
    assert.ok(row.endsWith(n === 1 ? '1 run' : n + ' runs'));
  };
  check(play([triple]), 0);
  check(play([triple, triple]), 1);
  check(play(runs), 6);
  const before = play([...runs, miss, miss]);
  const after = play([...runs, miss, miss, miss]);
  check(sportRecapState(game.id, before, after), 6);
  check(after, 0);
  assert.equal(after.runs[0], 6);
  const fixed = { halfInning: 'darts' };
  const start = play([dart(1), dart(1)], fixed);
  const home = dart(25, 2);
  const end = play([dart(1), dart(1), home], fixed);
  check({ ...start, ...game.landingState(start, home, end) }, 3);
  check(sportRecapState(game.id, start, end), 3);
  check(end, 0);
});

test('Baseball turn guidance reports the latest hit, run or out', () => {
  const game = gameById('baseball');
  const headline = (log, opts) => game.shotPrompt(duel(game.id, log, opts)).headline;
  const single = dart(1);
  assert.equal(headline([single]), 'Single!');
  assert.equal(headline([dart(1, 3), single]), '1 run');
  assert.equal(headline([single, miss]), '1st out!');
  assert.equal(headline([single, single, single, dart(25, 2)]), 'Grand slam!');
  assert.equal(headline([miss], { halfInning: 'darts' }), 'Miss');
});

test('Baseball counts new outs, prioritises runs and clears the lights after changing sides', () => {
  const game = gameById('baseball');
  const play = (log, opts) => duel(game.id, log, opts);
  const lit = s => (game.panel(s).match(/class="lit"/g) ?? []).length;
  const single = dart(1);
  const log = [single, single, miss];
  const first = play(log);
  assert.equal(first.lastVisitFeedback.text, '1st out!');
  assert.match(first.lastVisitFeedback.small, /2 outs remaining/);
  assert.equal(lit(first), 1);
  const scoring = play([dart(1, 3), single, miss]);
  assert.equal(scoring.lastVisitFeedback.text, '1 run');
  assert.match(scoring.lastVisitFeedback.small, /1 out/);
  const second = play([...log, miss]);
  const third = play([...log, miss, miss]);
  assert.equal(lit(second), 2);
  assert.equal(lit(sportRecapState(game.id, second, third)), 3);
  assert.equal(lit(play([...log, miss, miss, single])), 0);
  const fixed = game.panel(play([miss], { halfInning: 'darts' }));
  assert.doesNotMatch(fixed, /baseball-outs/);
  assert.match(fixed, /2 darts left/);
});

test('Baseball, Sumo and Snooker keep instructions tied to the correct visit', () => {
  const game = gameById('baseball');
  const log = [dart(1), miss, miss];
  const simple = sportProgress(game.id, duel(game.id, log), { game, simple: true });
  assert.match(simple, /2 outs[\s\S]*Runners on First/);
  const after = duel(game.id, [...log, miss]);
  const pending = sportProgress(game.id, sportRecapState(game.id, duel(game.id, log), after), { game });
  assert.match(pending, /Jack batting[\s\S]*3 outs/);
  assert.doesNotMatch(pending, /Sam batting/);
  assert.equal(after.lastVisitFeedback.next, 'Sam bats next');
  const first = duel('sumo', [miss], { slapDown: true });
  assert.doesNotMatch(sportProgress('sumo', first), /-2 steps/);
  const snooker = gameById('snooker');
  assert.doesNotMatch(snooker.panel(duel('snooker', [dart(1)])), /<button/);
  assert.match(snooker.panel(duel('snooker', [dart(1)], { callColour: true })), /data-act="nominate"/);
});

test('All ten sports retain a visit line without an animation and clear it on the next throw', () => {
  for (const id of ['aussie-rules', 'golf', 'baseball', 'english-cricket', 'sumo', 'bowling',
    'petanque', 'snooker', 'football-soccer', 'curling']) {
    const game = gameById(id);
    const log = id === 'snooker' ? [miss] : id === 'bowling' ? [miss, miss] :
      id === 'baseball' ? [dart(1), miss, miss] : blank;
    const s = duel(id, log);
    const outcome = sportOutcome(game, duel(id, log.slice(0, -1)), s);
    assert.equal(outcome.flash.player, 0, id);
    assert.match(sportProgress(id, s, { game }), /Last visit · Jack/, id);
    assert.doesNotMatch(sportProgress(id, duel(id, [...log, dart(1)]), { game }), /Last visit · Jack/, id);
  }
});
