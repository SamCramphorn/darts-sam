// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Ten-pin bowling keeps each player’s rolls together so later rolls can score strikes and spares.
import { sideOf, sideName, teamTotals } from '../teams.js';
import { half, SEGMENTS } from '../board.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { option, toggle, shuffled, finish, result, recap, scorecard, visitFeedback } from './sports.js';

const baker = opts => opts.teams && opts.teamMode !== 'combined';
const cardOf = (s, i) => baker(s.opts) ? sideOf(s, i) : i;
const frames = s => s.opts.bowlFrames ?? 10;
const bonuses = s => !s.opts.noBonus;
const pins = n => tp(n, '{n} pin', '{n} pins');
const left = s => tp(s.left, '{n} pin left', '{n} pins left');
const frame = s => t('Frame {n}', { n: Math.min(s.round, frames(s)) });
const lane = s => s.lane ?? s.lanes[s.round - 1];
const choosing = s => s.opts.laneMode === 'dart' && s.lane == null;
const blocked = s => s.left < 3 && !s.opts.capPins;
const target = s => {
  if (s.left === 10 || s.opts.capPins) return { seg: lane(s), mult: 3 };
  if (s.left === (s.opts.easyPins ? 6 : 9)) return { seg: lane(s), mult: 2 };
  return { seg: lane(s), mult: 1, part: s.left >= (s.opts.easyPins ? 4 : 7) ? 'in' : 'out' };
};
const aim = s => choosing(s) ? t('Throw to choose a lane') : t('Lane {n}', { n: lane(s) });

// A frame keeps its own rolls. Bonus rolls come from this player's later frames only.
export function totals(cards, count, bonus) {
  const rolls = cards.flat();
  let index = 0, score = 0;
  return cards.map((row, i) => {
    const extra = !bonus || i === count - 1 ? 0 : row[0] === 10 ? 2 : row[0] + row[1] === 10 ? 1 : 0;
    const end = index + row.length + extra;
    const part = rolls.slice(index, end);
    index += row.length;
    if (end > rolls.length) return null;
    score += part.reduce((a, b) => a + b, 0);
    return score;
  });
}

function rollTarget(s) {
  if (blocked(s)) return t('No scoring hit fits the pins left');
  const bed = target(s);
  return bed.mult === 3 ? t('Treble {n}', { n: bed.seg })
    : bed.mult === 2 ? t('Double {n}', { n: bed.seg })
    : t(bed.part === 'in' ? 'Inner single' : 'Outer single') + ' ' + bed.seg;
}

function pinfall(s, d) {
  if (!d.mult) return 0;
  if (d.seg !== lane(s)) {
    const distance = Math.abs(SEGMENTS.indexOf(d.seg) - SEGMENTS.indexOf(lane(s)));
    if (!s.opts.neighbours || d.seg === 25 || (distance !== 1 && distance !== 19)) return 0;
  }
  return pinsForBed(s, d.mult, half(d));
}

function pinsForBed(s, mult, part) {
  if (mult === 3) return 10;
  if (mult === 2) return s.opts.easyPins ? 6 : 9;
  return part === 'in' ? (s.opts.easyPins ? 4 : 7) : 3;
}

// The engine may already have reset the rack for the next player or fill ball.
// Only the last roll fell against the rack that was standing before this dart.
export function rackAfter(before, after) {
  const rolls = after.cards[cardOf(before, before.current)][before.round - 1] ?? after.rolls;
  return { rolls, left: before.left - (rolls.at(-1) ?? 0) };
}

function rollMarks(row) {
  return row.map((n, i) => {
    const partial = (i === 1 && row[0] !== 10) || (i === 2 && row[0] === 10 && row[1] !== 10);
    if (partial && n + row[i - 1] === 10) return '/';
    return n === 10 ? 'X' : n || '–';
  });
}

const marks = row => rollMarks(row).join(' ');

function frameCell({ rolls, score, final, current }) {
  const slots = rollMarks(rolls);
  // A regular strike occupies the boxed second position. Fill balls stay in order.
  if (!final && slots[0] === 'X') slots.unshift('');
  const boxes = Array.from({ length: final ? 3 : 2 }, (_, i) => {
    const mark = slots[i];
    return `<span${mark === 'X' || mark === '/' ? ' class="clear"' : ''}>${mark ?? ''}</span>`;
  });
  return `<div class="bowl-frame${final ? ' fill' : ''}${current ? ' current' : ''}">${boxes.join('')}<strong>${score ?? ''}</strong></div>`;
}

export default {
  id: 'bowling', name: 'Ten-Pin Bowling', kind: 'match', collection: 'world-of-sports', showTotal: false, seeded: true,
  blurb: 'Knock down ten pins in two scoring darts. Clear all ten on the first for a strike or the second for a spare.',
  intro: [
    'On some electronic dartboards, you throw a dart to choose your bowling lane. All ten pins fit in a single numbered wedge.',
    'Hit the treble with your first scoring dart for a strike. Leave pins standing and you have one more dart to clear them for a spare.',
  ],
  options: [
    option('bowlFrames', 'Frames', [3, 5, 10], 10, 'Play three, five or ten frames.', false),
    option('laneMode', 'Lane selection', [['fixed', 'Fixed'], ['dart', 'First dart'], ['random', 'Random']], 'fixed',
      'Choose a lane, throw to select one each frame or draw a random lane.', false),
    { key: 'bowlLane', label: 'Lane', default: 20, min: 1, max: 20, visible: o => o.laneMode !== 'random',
      help: () => t('Use this number for a fixed lane or if the selection dart misses.') },
    toggle('easyPins', 'Beginner pins', 'Outer single 3, inner 4, double 6, treble 10.'),
    toggle('capPins', 'Cap pinfall', 'Excess hits knock down the remaining pins instead of scoring zero.'),
    option('noBonus', 'Strike and spare bonuses', [[false, 'On'], [true, 'Off']], false, 'With bonuses on, a strike adds your next two rolls and a spare adds one. Turn bonuses off to count pins only.'),
    { ...toggle('newLane', 'Change lane each frame', 'Move to the next number or draw another random lane.'), visible: o => o.laneMode !== 'dart' },
    toggle('neighbours', 'Adjacent lanes', 'The two neighbouring numbers also count.'),
  ],
  init(n, opts = {}) {
    const order = shuffled(20, opts.seed);
    const lanes = Array.from({ length: opts.bowlFrames ?? 10 }, (_, i) => {
      const step = opts.newLane ? i : 0;
      return opts.laneMode === 'random' ? order[step] : ((opts.bowlLane ?? 20) - 1 + step) % 20 + 1;
    });
    if (baker(opts)) n = 2;
    return { lanes, ...(opts.teams && { teamScores: [0, 0], contributions: Array(4).fill(0) }), scores: Array(n).fill(0), cards: Array.from({ length: n }, () => []) };
  },
  turnStart(s) {
    s.round = s.cards[cardOf(s, s.current)].length + 1;
    // A lane-selection dart plus two rolls fills the tray. Keep the rack for the fill ball.
    if (s.extraRoll) {
      s.extraRoll = false;
      return;
    }
    s.lane = null;
    s.rolls = [];
    s.left = 10;
    s.foul = false;
  },
  dart(s, d) {
    if (s.turn.length === 1) s.shots = [];
    if (choosing(s)) {
      s.lane = d.mult && d.seg >= 1 && d.seg <= 20 ? d.seg : lane(s);
      s.shots.push({ lane: s.lane });
      return;
    }
    const p = cardOf(s, s.current), row = s.rolls;
    const hit = pinfall(s, d);
    s.foul = hit > s.left && !s.opts.capPins;
    const down = s.foul ? 0 : Math.min(hit, s.left);
    s.shots.push({ down, foul: s.foul, cleared: down === s.left });
    row.push(down);
    s.left -= down;
    const strike = row[0] === 10, spare = !strike && row[0] + row[1] === 10;
    const last = s.round === frames(s);
    const fill = last && bonuses(s) && (strike || spare);
    if (!s.left) s.left = 10;
    if (row.length < (fill ? 3 : strike ? 1 : 2)) {
      // Selecting a lane can leave the final bonus roll for a fresh visit.
      if (s.turn.length === 3) {
        s.extraRoll = true;
        recap(s, strike ? t('Strike!') : t('Spare!'), t('Bonus roll'), true, t('Continue'));
      }
      return;
    }
    const cards = s.cards[p];
    cards.push(row);
    const cumulative = totals(cards, frames(s), bonuses(s));
    s.scores[p] = cumulative.filter(v => v != null).at(-1) ?? 0;
    if (s.opts.teams) {
      s.teamScores = baker(s.opts) ? s.scores : teamTotals(s, s.scores);
      if (baker(s.opts)) {
        // Credit bonuses to the bowler of the original frame when they resolve.
        const first = s.opts.teams.indexOf(p);
        s.contributions[first] = s.contributions[first + 2] = 0;
        cumulative.forEach((score, i) => {
          if (score != null) s.contributions[first + 2 * (i % 2)] += score - (cumulative[i - 1] ?? 0);
        });
      } else s.contributions = s.scores;
    }
    if (last && s.cards.every(card => card.length === frames(s))) finish(s);
    const streak = strike && cards.at(-2)?.[0] === 10;
    const total = row.reduce((a, b) => a + b, 0);
    const text = s.scores[p] === 300 ? t('Perfect game!') : streak && cards.at(-3)?.[0] === 10 ? t('Turkey!')
      : streak ? t('Double!') : strike ? t('Strike!') : spare ? t('Spare!') : pins(total);
    const small = last || !bonuses(s) ? frame(s) + ' · ' + marks(row)
      : strike ? t('10 pins · Next two rolls count again') : spare ? t('10 pins · Next roll counts again')
      : s.foul ? t('Foul') : frame(s);
    recap(s, text, small, strike || spare);
  },
  out: (s, i) => !!s.extraRoll && i !== s.current,
  aim, result,
  landingState(before, dart, after) {
    return { ...rackAfter(before, after), shots: after.shots, lastVisitFeedback: this.visitFeedback(before, after) };
  },
  pullPreview(before, after, dart) {
    return { ...this.landingState(before, dart, after), lane: before.lane };
  },
  shotLabel(s, dart, i) {
    const shot = s.shots?.[i];
    if (!shot) return '';
    if (shot.lane) return t('Lane {n}', { n: shot.lane });
    if (shot.foul) return t('Foul');
    if (shot.cleared) return shot.down === 10 ? 'X · ' + t('Strike!') : '/ · ' + t('Spare!');
    return pins(shot.down);
  },
  shotPrompt(s, { advice } = {}) {
    if (choosing(s)) return { headline: aim(s), note: '' };
    const headline = advice?.headline || rollTarget(s);
    const note = [s.foul && t('Foul'), advice?.action, left(s)].filter(Boolean).join(' · ');
    return { headline, note };
  },
  visitFeedback(before, after) {
    const feedback = visitFeedback(before, after);
    if (!feedback || after.winner != null) return feedback;
    const name = after.players[after.current];
    // With a lane selection dart, a bonus roll can start a fresh visit in the same frame.
    const next = after.rolls.length ? name + ' · ' + t('Continue') + ' · ' + aim(after)
      : before.round !== after.round ? name + ' · ' + frame(after) + ' · ' + aim(after)
      : t('{name} to throw', { name });
    const { rolls } = rackAfter(before, after);
    const symbol = rolls[0] === 10 ? 'X' : rolls[0] + rolls[1] === 10 ? '/' : '';
    return { ...feedback, next, text: symbol ? symbol + ' · ' + feedback.text : feedback.text };
  },
  target: s => choosing(s) || blocked(s) ? null : target(s),
  visitLimit(s) {
    if ((s.recapping || s.lastVisitFeedback) && s.shots?.length) {
      if (s.opts.laneMode === 'dart') return s.shots[0].lane ? 3 : 1;
      return Math.max(2, s.shots.length);
    }
    if (s.rolls.length >= 2) return Math.min(3, s.turn.length + 1);
    return (s.rolls[0] === 10 || s.opts.laneMode === 'dart') ? 3 : 2;
  },
  summary(s, i) {
    const row = s.cards[cardOf(s, i)].at(-1);
    if (s.opts.teams) return { big: s.teamScores[sideOf(s, i)], small: sideName(s, sideOf(s, i)) };
    const pending = bonuses(s) && row && row.length <= 2 && row.reduce((a, b) => a + b, 0) === 10;
    return { big: pending ? s.scores[i] + '…' : s.scores[i], small: row ? marks(row) : frame(s) };
  },
  advice(s) {
    if (choosing(s) || blocked(s) || s.rolls.length !== 1 || s.rolls[0] === 10) return null;
    const bed = target(s);
    const pins = pinsForBed(s, bed.mult, bed.part);
    if (pins < s.left) return null;
    return { key: 'spare', targetFirst: true, action: t('Go for a spare'), context: left(s), route: [bed] };
  },
  prompt(s) {
    const name = s.players[s.current];
    if (choosing(s)) return { action: name + ' · ' + aim(s) };
    const { headline, note } = this.shotPrompt(s);
    return { action: name + ' · ' + headline, note };
  },
  hint(s) {
    const { action, note } = this.prompt(s);
    return [action, note].filter(Boolean).join(' · ');
  },
  panel(s) {
    const labels = s.lanes.map((_, i) => i + 1);
    const pending = [];
    const scores = [];
    const rows = s.cards.map((cards, player) => {
      const active = s.winner == null && player === cardOf(s, s.current);
      // Live rolls settle earlier bonuses without banking the unfinished frame.
      const live = active && cards.length < s.round && s.rolls.length;
      const played = live ? [...cards, s.rolls] : cards;
      const sums = totals(played, frames(s), bonuses(s)).slice(0, cards.length);
      pending[player] = sums.at(-1) === null;
      scores[player] = sums.filter(n => n != null).at(-1) ?? 0;
      return labels.map((label, i) => ({
        rolls: played[i] ?? [], score: sums[i],
        final: bonuses(s) && label === frames(s), current: active && label === s.round,
      }));
    });
    const card = scorecard({ ...s, scores, teamScores: scores }, labels, rows, 0, pending, frameCell);
    if (s.winner != null || choosing(s)) return card;
    const { rolls } = s;
    // Draw the back row first, leaving the head pin at the bottom.
    let standing = s.left;
    const rack = [4, 3, 2, 1].map(n => {
      const row = Array.from({ length: n }, () => standing-- > 0 ? '<i></i>' : '<i class="down"></i>');
      return '<b>' + row.join('') + '</b>';
    }).join('');
    return `<div class="sport-panel bowling-rack"><span>${aim(s)}${rolls.length ? ' · ' + marks(rolls) : ''}</span>
      <div class="bowling-pins" aria-hidden="true">${rack}</div></div>${card}`;
  },
  highlights(s) {
    if (choosing(s) || blocked(s)) return [];
    const marks = [{ seg: lane(s), tone: 'goal' }];
    if (s.opts.neighbours) {
      const i = SEGMENTS.indexOf(lane(s));
      for (const offset of [19, 1]) marks.push({ seg: SEGMENTS[(i + offset) % 20], tone: 'hint' });
    }
    return marks;
  },
  bot(s, skill, random) {
    const bed = choosing(s) ? { seg: lane(s), mult: 1 } : target(s);
    return throwAt(bed, skill.spread, random);
  },
};
