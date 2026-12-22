// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Golf scores each hole from the dart the player keeps. The lowest total wins.
import { half } from '../board.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { option, shuffled, finish, recap, visitFeedback, result, scorecard } from './sports.js';

const target = s => s.course[s.round - 1];
const strokes = n => tp(n, '{n} stroke', '{n} strokes');
const shot = n => t(['', 'Hole-in-one!', 'Birdie', 'Par', 'Bogey', 'Double bogey'][n]);
const relative = (s, i) => {
  const delta = s.scores[i] - s.cards[i].length * 3;
  return delta === 0 ? t('Par') : t(delta > 0 ? '{n} over par' : '{n} under par', { n: Math.abs(delta) });
};

function keep(s) {
  const p = s.current, n = s.shot;
  s.cards[p].push(n);
  s.scores[p] += n;
  if (p === s.players.length - 1 && s.round === s.course.length) finish(s, true);
  recap(s, shot(n), strokes(n) + ' · ' + relative(s, p), n === 1);
}

export default {
  id: 'golf', name: 'Golf', kind: 'match', collection: 'world-of-sports', showTotal: false, seeded: true,
  blurb: 'Aim at each hole number. Keep a good shot or risk another dart. Fewest strokes wins.',
  guide: () => t('Last dart counts. Double 1, treble 2, inner single 3, outer single 4, miss 5 strokes.'),
  options: [
    option('holes', 'Holes', [9, 18], 9, 'Play nine or eighteen holes at par three.', false),
    option('golfBest', 'Scoring dart', [[false, 'Last dart'], [true, 'Best dart']], false, 'Keep the last shot or the best shot on each hole.'),
    option('golfFlat', 'Single beds', [[false, 'Separate'], [true, 'Both par']], false, 'An outer single costs four strokes unless both singles count as par.'),
    option('golfRandom', 'Course order', [[false, 'Sequential'], [true, 'Random']], false, 'Shuffle the same course for all players.'),
    option('golfAttempts', 'Darts per hole', [1, 2, 3], 3, 'Choose the maximum number of attempts per hole.'),
  ],
  init(n, opts = {}) {
    const holes = opts.holes ?? 9;
    return { course: opts.golfRandom ? shuffled(holes, opts.seed) : Array.from({ length: holes }, (_, i) => i + 1),
      cards: Array.from({ length: n }, () => []), scores: Array(n).fill(0) };
  },
  turnStart(s) { s.shot = null; },
  dart(s, d) {
    const n = d.seg !== target(s) || !d.mult ? 5 : d.mult === 2 ? 1 : d.mult === 3 ? 2
      : !s.opts.golfFlat && half(d) === 'out' ? 4 : 3;
    s.shot = s.opts.golfBest ? Math.min(s.shot ?? 5, n) : n;
    if (s.shot === 1 || s.turn.length >= (s.opts.golfAttempts ?? 3)) keep(s);
  },
  keep, result, visitFeedback,
  visitLimit: s => s.opts.golfAttempts ?? 3,
  endTurnLabel: s => s.shot ? t('Keep {shot}', { shot: shot(s.shot) }) : t('End turn'),
  summary: (s, i) => ({ big: s.scores[i], small: relative(s, i) }),
  panel(s) {
    const offset = s.round > 9 ? 9 : 0;
    return scorecard(s, s.course.slice(offset, offset + 9), s.cards.map(row => row.slice(offset)));
  },
  aim: s => t('Hole {hole} · Aim at {n}', { hole: s.round, n: target(s) }),
  hint(s) {
    return s.players[s.current] + ' · ' + this.aim(s) + (s.shot ? ' · ' + shot(s.shot) + ' · ' + strokes(s.shot) : '');
  },
  highlights: s => [{ seg: target(s), tone: 'goal' }],
  target: s => ({ seg: target(s), mult: 2 }),
  bot(s, skill, random) {
    const par = s.cards.map((card, i) => s.scores[i] - 3 * card.length);
    const trailing = par[s.current] > Math.min(...par);
    if (s.shot && !s.opts.golfBest && s.shot <= (skill.level < 7 && !trailing ? 3 : 2)) return { t: 'next' };
    return throwAt(this.target(s), skill.finish, random);
  },
};
