// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The first dart places the jack. Alternate that duty so both players get the extra dart.
import { sideOf, sideName } from '../teams.js';
import { SEGMENTS, wedge } from '../board.js';
import { throwAt } from '../bot.js';
import { t } from '../i18n.js';
import { initPlayLimit, option, toggle, recap, visitFeedback, result as scoreResult, esc } from './sports.js';

const goal = s => s.opts.goalPoints ?? 13;
const neighbours = s => {
  const i = SEGMENTS.indexOf(s.jack);
  return [SEGMENTS[(i + 19) % 20], SEGMENTS[(i + 1) % 20]];
};
const needsChoice = s => s.chooser != null;
const pointsFor = (s, d) => !d.mult ? 0 : d.seg === s.jack ? 2 : neighbours(s).includes(d.seg) ? 1 : 0;
const aim = s => needsChoice(s) ? t('{name}, choose the jack', { name: s.players[s.chooser] })
  : s.jack ? t('Jack') + ' ' + s.jack + ' (+2) · ' + neighbours(s).join(' / ') + ' (+1)' : t('Place the jack');
const result = s => scoreResult(s) + (s.fanny ? ' · Fanny!' : '');

// The engine resets gained when the next visit starts, before the old jack leaves the screen.
export function jackResult(before, after) {
  const side = sideOf(before, before.current);
  return { scores: after.scores, teamScores: after.teamScores,
    gained: before.gained + after.scores[side] - before.scores[side] };
}

export function countingBoard(s) {
  const limit = goal(s);
  // Both sides finish the round. Keep the scale fixed even after a tie above the target.
  const beyond = s.scores.some(n => n > limit);
  const holes = Array.from({ length: limit + 1 }, (_, i) => i);
  const scale = holes.map(i => `<span>${i}${i === limit && beyond ? '+' : ''}</span>`).join('');
  const rows = s.scores.map((score, side) => {
    const active = s.winner == null && sideOf(s, s.current) === side;
    const won = s.winner != null && s.winner >= 0 && sideOf(s, s.winner) === side;
    const peg = Math.min(score, limit);
    const sockets = holes.map(i => `<i${i === peg ? ' class="peg"' : ''}></i>`).join('');
    return `<div class="boules-row side-${side}${won ? ' won' : active ? ' active' : ''}">
      <strong>${esc(sideName(s, side))}</strong><b>${score}</b>
      <div class="boules-rail" aria-hidden="true">${sockets}</div></div>`;
  });
  return `<div class="boules-board" style="--holes:${holes.length}">${rows[0]}
    <div class="boules-scale" aria-hidden="true">${scale}</div>${rows[1]}</div>`;
}

export default {
  id: 'petanque', name: 'Pétanque / Bocce', kind: 'match', collection: 'world-of-sports',
  minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Hit the target number for two points or either neighbour for one. The first dart sets the target, called the jack.',
  intro: [
    'In French pétanque and Italian bocce, you roll or toss balls towards a smaller ball. On the dartboard, a single throw can put that little target anywhere from 1 to 20.',
    'The opening dart sets the jack, your target for the round. Land it in 14 and everyone scores two points for 14 or one for its neighbours, 9 and 11.',
  ],
  options: [
    option('goalPoints', 'First to', [7, 13], 13, 'A tie at the target means another round.', false),
    toggle('deadJack', 'Dead jack', 'Normally a miss sets the jack to 20. Turn this on to let your opponent choose the number instead.'),
    toggle('fanny', 'Fanny badge', 'Show a Fanny badge for a 13–0 win.'),
    option('playLimit', 'Round limit', [12, 20, [0, 'Unlimited']], 12,
      'Everyone finishes the round. At the limit the highest score wins, even below the target. A tie is a draw.'),
  ],
  initOpts: initPlayLimit,
  init(n, opts = {}) {
    const scores = [0, 0];
    return { scores, jack: null, lead: 0, chooser: null,
      ...(opts.teams && { teamScores: scores, contributions: Array(n).fill(0) }) };
  },
  turnStart(s) {
    // One visit each is a round, whoever places the jack.
    s.round = Math.floor(s.throws.length / (3 * s.players.length)) + 1;
    if (s.current === s.lead) s.jack = null;
    s.gained = 0;
  },
  needsChoice,
  nominate(s, seg) {
    if (needsChoice(s) && SEGMENTS.includes(seg)) {
      s.jack = seg;
      s.chooser = null;
    }
  },
  dart(s, d) {
    const p = s.current, next = (p + 1) % s.players.length;
    if (p === s.lead && s.turn.length === 1) {
      if (d.mult && SEGMENTS.includes(d.seg)) s.jack = d.seg;
      else if (!d.mult && s.opts.deadJack && !d.skipped) s.chooser = next;
      else s.jack = 20;
      return;
    }
    const points = pointsFor(s, d);
    s.gained += points;
    s.scores[sideOf(s, p)] += points;
    if (s.opts.teams) s.contributions[p] += points;
    if (s.turn.length < 3) return;
    if (next === s.lead) {
      const high = Math.max(...s.scores);
      const tied = s.scores[0] === s.scores[1];
      if (s.round === s.opts.playLimit && tied) s.winner = -1;
      else if (!tied && (high >= goal(s) || s.round === s.opts.playLimit)) {
        const side = s.scores.indexOf(high);
        s.winner = s.opts.teams ? s.opts.teams.indexOf(side) : side;
        s.fanny = !!s.opts.fanny && goal(s) === 13 && high === 13 && s.scores[1 - side] === 0;
      } else {
        s.lead = (s.lead + 1) % s.players.length;
        s.nextThrower = s.lead;
      }
    }
    recap(s, s.gained ? '+' + s.gained : t('No score'), t('Jack') + ' ' + s.jack + ' · ' + s.scores.join(' – '), s.gained >= 4,
      t('{name} to throw', { name: s.players[s.nextThrower ?? next] }));
    if (s.winner != null) s.recap.next = result(s);
  },
  landingState(before, dart, after) {
    return { ...jackResult(before, after), lastVisitFeedback: after.recap };
  },
  pullPreview(before, after) {
    return { ...jackResult(before, after), lead: before.lead, jack: before.jack, lastVisitFeedback: after.recap };
  },
  shotLabel(s, dart, i) {
    if (!i && s.current === s.lead) return t('Jack') + (s.jack ? ' ' + s.jack : '');
    const points = pointsFor(s, dart);
    return points ? '+' + points : dart.mult ? t('No score') : t('Miss');
  },
  shotPrompt(s, { advice } = {}) {
    if (needsChoice(s)) return { headline: aim(s), note: '' };
    if (!s.jack) return { headline: t('Hit any number to set the jack'), note: '' };
    return { headline: t('Aim at {n}', { n: s.jack }), note: [advice?.action, aim(s)].filter(Boolean).join(' · ') };
  },
  advice(s, darts) {
    if (!s.jack || (s.current + 1) % s.players.length !== s.lead) return null;
    const p = sideOf(s, s.current);
    const threshold = s.round === s.opts.playLimit ? 0 : goal(s);
    const n = Math.max(threshold, s.scores[1 - p] + 1) - s.scores[p];
    if (n <= 0 || n > 2 * darts) return null;
    return { key: 'win', headline: t('Aim at {n}', { n: s.jack }), action: t('Score {n}+ to win', { n }), context: aim(s),
      route: Array.from({ length: Math.ceil(n / 2) }, () => ({ seg: s.jack, mult: 1 })) };
  },
  prompt(s) {
    if (!s.jack || needsChoice(s)) return { action: this.hint(s) };
    return { action: s.players[s.current] + ' · ' + t('Aim at {n}', { n: s.jack }), note: aim(s) };
  },
  result, visitFeedback, aim, hint: s => needsChoice(s) ? aim(s) : s.players[s.current] + ' · ' + (s.jack ? aim(s) : t('Hit any number to set the jack')),
  summary: (s, i) => ({ big: s.scores[sideOf(s, i)], small: s.fanny && s.winner === i ? 'Fanny!' : t('First to') + ' ' + goal(s) }),
  panel(s) {
    if (s.fanny) return '<div class="sport-panel jack-panel"><b>Fanny!</b></div>';
    if (s.jack) {
      const [left, right] = neighbours(s);
      const beds = [left, s.jack, right].map((number, i) => {
        const angle = (i - 1) * 18;
        return `<g transform="rotate(${angle})">
          <path d="${wedge(103, 169, -8.6, 8.6)}" fill="${i === 1 ? '#ffcf56' : '#b6ddf8'}"/>
          <g transform="translate(0 -137) rotate(${-angle})" text-anchor="middle" fill="#102334">
            <text y="-1" font-size="22">${number}</text><text y="17" font-size="15">+${i === 1 ? 2 : 1}</text>
          </g></g>`;
      }).join('');
      return `<div class="sport-panel jack-target"><svg viewBox="-80 -172 160 84" aria-hidden="true">${beds}</svg>
        <div><strong>${esc(t('Jack'))} · ${s.jack}</strong><br>${esc(t('This visit'))} +${s.gained}</div></div>`;
    }
    if (!needsChoice(s)) return `<div class="sport-panel jack-panel">${esc(t('Place the jack'))}</div>`;
    const buttons = SEGMENTS.map(n =>
      `<button data-act="nominate" data-value="${n}">${n}</button>`).join('');
    return `<div class="sport-panel jack-panel"><div>${buttons}</div></div>`;
  },
  highlights: s => !s.jack ? [] : [{ seg: s.jack, tone: 'goal' }, ...neighbours(s).map(seg => ({ seg, tone: 'hint' }))],
  bot(s, skill, random) {
    if (needsChoice(s)) return { t: 'nominate', seg: 20 };
    return throwAt({ seg: s.jack || 20, mult: 1 }, skill.spread, random);
  },
};
