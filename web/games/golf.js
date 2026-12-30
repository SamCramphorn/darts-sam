// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Golf scores each hole from the dart the player keeps. The lowest total wins.
import { sideOf, sideName } from '../teams.js';
import { half } from '../board.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { option, shuffled, finish, recap, visitFeedback, result, scorecard, esc } from './sports.js';

const ambrose = opts => opts.teams && opts.teamMode === 'ambrose';
const retained = s => s.teamCards[sideOf(s, s.current)][s.round - 1];
const best = (s, current = s.shot) => ambrose(s.opts) && retained(s) != null
  ? Math.min(current ?? 5, retained(s)) : current;
const alternate = opts => opts.teams && opts.teamMode === 'alternate';
const cardOf = (s, i) => alternate(s.opts) ? sideOf(s, i) : i;
const target = s => s.course[s.round - 1];
const strokes = n => tp(n, '{n} stroke', '{n} strokes');
const shot = n => t(['', 'Hole-in-one!', 'Birdie', 'Par', 'Bogey', 'Double bogey'][n]);
function shotStrokes(s, d) {
  return d.seg !== target(s) || !d.mult ? 5 : d.mult === 2 ? 1 : d.mult === 3 ? 2
    : !s.opts.golfFlat && half(d) === 'out' ? 4 : 3;
}

function shotAfter(s, d) {
  const n = shotStrokes(s, d);
  return ambrose(s.opts) || s.opts.golfBest ? Math.min(s.shot ?? 5, n) : n;
}

const parLabel = delta => delta === 0 ? t('Par') : t(delta > 0 ? '{n} over par' : '{n} under par', { n: Math.abs(delta) });
const relative = (s, i) => parLabel(s.scores[i] - s.cards[i].length * 3);

function golfCell({ n, live, combined, delta }) {
  if (delta != null) {
    const label = esc(parLabel(delta));
    return `<span class="golf-delta" title="${label}" aria-label="${label}">${delta > 0 ? '+' : ''}${delta}</span>`;
  }
  if (n == null) return '';
  // A combined team total is not a single golfer's shot.
  const mark = combined ? '' : ['', 'ace', 'birdie', '', 'bogey', 'double-bogey'][n];
  const label = esc([live && t('Provisional'), !combined && shot(n), strokes(n)].filter(Boolean).join(' · '));
  return `<span class="golf-mark${mark ? ' ' + mark : ''}${live ? ' provisional' : ''}" title="${label}" aria-label="${label}">${n}</span>`;
}

function golfCard(s) {
  const offset = s.round > 9 ? 9 : 0;
  const headings = s.course.slice(offset, offset + 9);
  const combined = s.opts.teams && s.opts.teamMode === 'combined';
  const cards = s.teamCards ?? s.cards;
  const rows = cards.map((card, side) => {
    const cells = headings.map((_, i) => {
      const hole = offset + i;
      const saved = card[hole];
      const active = s.winner == null && !s.recapping && side === sideOf(s, s.current) && hole === s.round - 1;
      const current = active ? s.landedShot ?? s.shot : null;
      let n = saved;
      if (current != null) n = combined ? (saved ?? 0) + current : Math.min(saved ?? 5, current);
      return { n, live: current != null, combined };
    });
    // Keep the totals tied to the recorded card, even while a shot is being weighed up.
    const played = combined ? s.cards.reduce((count, row, i) => count + (sideOf(s, i) === side ? row.length : 0), 0) : card.length;
    const total = card.reduce((sum, n) => sum + n, 0);
    if (offset) {
      const front = card.slice(0, 9).reduce((sum, n) => sum + n, 0);
      cells.push({ n: front, combined: true }, { n: total - front, combined: true });
    }
    cells.push({ delta: total - 3 * played });
    return cells;
  });
  if (offset) headings.push('1–9', '10–18');
  headings.push('±');
  const table = scorecard(s, headings, rows, offset, [], golfCell);
  if (!ambrose(s.opts)) return table;
  const members = s.players.map((name, i) => {
    const count = s.contributions[i];
    return `<span>${esc(name)} · ${count}${s.opts.balancedAmbrose ? '/2' : ''}</span>`;
  });
  return table + `<div class="golf-contributions">${esc(t('Holes counted'))}${members.join('')}</div>`;
}

// Plan each hole separately. A team may need to reserve the remaining
// holes of this nine for the partner who still needs two contributions.
function planHole(s) {
  const left = 9 - (s.hole - 1) % 9;
  s.order = s.players.map((_, i) => i).filter(i =>
    !s.opts.balancedAmbrose || 2 - s.contributions[(i + 2) % 4] < left);
}

function keepAmbrose(s) {
  const p = s.current, side = sideOf(s, p), hole = s.round - 1;
  const old = retained(s), n = best(s);
  const previous = s.owners[side];
  // Equal shots favour the player with fewer counted holes, then the first thrower.
  if (old == null || s.shot != null && (s.shot < old ||
      (s.shot === old && s.contributions[p] < s.contributions[previous]))) s.owners[side] = p;
  const owner = s.owners[side];
  s.teamCards[side][hole] = n;
  s.teamScores[side] += n - (old ?? 0);
  s.order.shift();
  if (n === 1) s.order = s.order.filter(i => sideOf(s, i) !== side);
  if (!s.order.some(i => sideOf(s, i) === side)) s.contributions[owner]++;
  if (!s.order.length && s.hole === s.course.length) finish(s, true);
  else {
    if (!s.order.length) {
      s.hole++;
      if (s.hole === 10 && s.opts.balancedAmbrose) s.contributions.fill(0);
      planHole(s);
    }
    s.nextThrower = s.order[0];
  }
  recap(s, shot(n), (owner === p ? '' : s.players[owner] + ' · ') + strokes(n), n === 1,
    s.winner == null ? t('{name} to throw', { name: s.players[s.nextThrower] }) : '');
}

function keep(s) {
  if (ambrose(s.opts)) return keepAmbrose(s);
  const p = cardOf(s, s.current), n = s.shot;
  s.cards[p].push(n);
  s.scores[p] += n;
  if (s.opts.teams) {
    // The first partner sets a provisional score. The second can improve it.
    const side = sideOf(s, s.current), hole = s.round - 1;
    const row = s.teamCards[side], old = row[hole];
    row[hole] = s.opts.teamMode === 'combined' ? (old ?? 0) + n : Math.min(old ?? n, n);
    s.teamScores[side] += row[hole] - (old ?? 0);
    if (alternate(s.opts)) s.contributions[s.current] += n;
    else s.contributions = s.scores;
  }
  if (s.round === s.course.length && s.cards.every(card => card.length === s.course.length)) finish(s, true);
  recap(s, shot(n), strokes(n) + ' · ' + relative(s, p), n === 1);
}

const advice = s => ambrose(s.opts) || s.opts.golfBest
  ? t('Try again safely. Your best dart counts.') : t('Keep it or risk another dart');

export default {
  id: 'golf', name: 'Golf', kind: 'match', collection: 'world-of-sports', showTotal: false, seeded: true,
  blurb: 'Finish in the fewest strokes. Aim for the hole number. A double is a hole-in-one.',
  intro: [
    'A 1933 US patent for indoor golf used different darts for different clubs. Here, each number on the board becomes a hole.',
    'Aim for the hole number. A treble costs two strokes, but the narrow double is a hole-in-one. Lowest total wins.',
  ],
  options: [
    option('holes', 'Holes', [9, 18], 9, 'Play nine or eighteen holes at par three.', false),
    { ...option('golfBest', 'Which dart counts?', [[false, 'Last dart'], [true, 'Best dart']], false,
      'Each new dart replaces the previous score. Stop early to keep a good shot.'),
      visible: o => !ambrose(o) && !(o.teams && (!o.teamMode || o.teamMode === 'best')) && o.golfAttempts !== 1,
      help: () => t('Last dart') + ' · ' + t('Each new dart replaces the previous score. Stop early to keep a good shot.')
        + ' ' + t('Best dart') + ' · ' + t('Keep your best dart even if you miss afterwards.') },
    option('golfFlat', 'Single scoring', [[false, 'Separate'], [true, 'Both par']], false, 'Inside the treble ring a single costs 3 strokes. Between treble and double it costs 4. Both par makes either single worth 3.'),
    option('golfRandom', 'Hole order', [[false, 'Sequential'], [true, 'Random']], false, 'Play 1, 2, 3 and so on, or shuffle the numbers. Everyone plays the same order.'),
    option('golfAttempts', 'Maximum darts per hole', [1, 2, 3], 3, 'Choose the maximum number of attempts per hole.'),
  ],
  initOpts: opts => opts?.teams && (!opts.teamMode || opts.teamMode === 'best')
    ? { golfBest: false } : {},
  init(n, opts = {}) {
    const holes = opts.holes ?? 9;
    if (alternate(opts)) n = 2;
    return { ...(ambrose(opts) && { hole: 1, owners: [], order: [0, 1, 2, 3] }),
      ...(opts.teams && { teamCards: [[], []], teamScores: [0, 0], contributions: Array(4).fill(0) }), course: opts.golfRandom ? shuffled(holes, opts.seed) : Array.from({ length: holes }, (_, i) => i + 1),
      cards: Array.from({ length: n }, () => []), scores: Array(n).fill(0) };
  },
  turnStart(s) {
    if (alternate(s.opts)) s.round = s.cards[sideOf(s, s.current)].length + 1;
    if (ambrose(s.opts)) s.round = s.hole;
    s.shot = null;
  },
  shotLabel(s, d) {
    const n = shotStrokes(s, d);
    return shot(n) + ' · ' + strokes(n);
  },
  dart(s, d) {
    s.shot = shotAfter(s, d);
    if (s.shot === 1 || s.turn.length >= (s.opts.golfAttempts ?? 3)) keep(s);
  },
  canKeep: s => ambrose(s.opts) && retained(s) != null,
  keep, result,
  visitFeedback(before, after) {
    const feedback = visitFeedback(before, after);
    if (!feedback || after.winner != null) return feedback;
    const name = after.players[after.current];
    const next = before.round === after.round ? t('{name} to throw', { name }) : name + ' · ' + this.aim(after);
    return { ...feedback, next };
  },
  visitLimit: s => s.opts.golfAttempts ?? 3,
  endTurnLabel: s => s.shot || (ambrose(s.opts) && retained(s)) ? t('Keep {shot}', { shot: shot(best(s)) }) : t('End turn'),
  summary: (s, i) => s.opts.teams
    ? { big: s.teamScores[sideOf(s, i)], small: sideName(s, sideOf(s, i)) }
    : { big: s.scores[i], small: relative(s, i) },
  panel: golfCard,
  landingState: (s, d) => ({ landedShot: shotAfter(s, d) }),
  aim: s => t('Hole {hole} · Aim at {n}', { hole: s.round, n: target(s) }),
  // The landing preview still has the previous shot. The recap has the completed
  // card and the outgoing player's hole, even if the next player has moved on.
  shotPrompt(s, { landing, complete, next, pull } = {}) {
    const team = ambrose(s.opts);
    const current = landing ? shotAfter(s, s.turn.at(-1)) : s.shot;
    const n = complete ? (team ? retained(s) : s.cards[cardOf(s, s.current)][s.round - 1])
      : best(s, current);
    if (n == null) return { headline: t('Aim at {n}', { n: target(s) }), note: t('A double scores a hole-in-one.') };
    const headline = shot(n) + ' · ' + strokes(n);
    let note;
    if (complete || landing) {
      const status = pull ? t('Pull darts out to continue') : t('Score recorded');
      note = [status, next].filter(Boolean).join(' · ');
    } else if (team || s.opts.golfBest) {
      note = advice(s);
    } else if (n === 5) {
      note = t('Try again. Five strokes is the most you can score.');
    } else {
      note = t('Keep {shot} or throw again. Only the last dart counts.', { shot: shot(n) });
    }
    return { headline, note };
  },
  advice(s) {
    if (!s.shot && !(ambrose(s.opts) && retained(s))) return null;
    const n = best(s);
    return { key: 'keep', action: advice(s), context: shot(n) + ' · ' + strokes(n),
      route: [this.target(s)] };
  },
  prompt(s) {
    if (!s.shot && !(ambrose(s.opts) && retained(s))) return { action: this.hint(s) };
    const n = best(s);
    return { action: s.players[s.current] + ' · ' + advice(s), note: shot(n) + ' · ' + strokes(n) };
  },
  hint(s) {
    const team = ambrose(s.opts);
    const name = s.players[s.current];
    if (!s.shot && !(team && retained(s))) return name + ' · ' + t('Double {n} for a hole-in-one', { n: target(s) });
    const n = best(s);
    return [name, team && sideName(s, sideOf(s, s.current)), shot(n), strokes(n), advice(s)].filter(Boolean).join(' · ');
  },
  highlights: s => [{ seg: target(s), tone: 'goal' }],
  target: s => ({ seg: target(s), mult: 2 }),
  bot(s, skill, random) {
    if (ambrose(s.opts)) return throwAt(this.target(s), skill.finish, random);
    const par = s.cards.map((card, i) => s.scores[i] - 3 * card.length);
    const trailing = par[cardOf(s, s.current)] > Math.min(...par);
    if (s.shot && !s.opts.golfBest && s.shot <= (skill.level < 7 && !trailing ? 3 : 2)) return { t: 'next' };
    return throwAt(this.target(s), skill.finish, random);
  },
};
