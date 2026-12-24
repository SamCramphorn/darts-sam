// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { t, tp } from '../i18n.js';
import { boutCard, boutPosition } from './sumo.js';
import { endCard } from './curling.js';
import { sideName } from '../teams.js';
import { esc } from './sports.js';

// Read the same replayed state as the scoreboard. Never advance a separate UI counter.
function stage(id, s) {
  const o = s.opts, n = s.round, done = s.winner != null;
  switch (id) {
    case 'aussie-rules':
      return { n, total: 4, title: t('Quarter {n}', { n }), final: t('Final quarter'),
        detail: n <= 2 ? t('First half') : t('Second half') };
    case 'football-soccer':
      return { title: t('First to {n} goals', { n: o.target ?? 5 }) + (s.scoringDouble ? ' · D' + s.scoringDouble : ''),
        scores: s.goals, goal: o.target ?? 5,
        detail: s.possession == null ? t('No possession') : t('Ball with {name}', { name: sideName(s, s.possession) }) };
    case 'english-cricket': {
      const limit = o.wickets ?? 10;
      return { n: s.innings, total: o.batTwice ? 4 : 2, title: t('Innings {n}', { n: s.innings }),
        detail: t('{n}/{limit} wickets', { n: s.wickets, limit }) };
    }
    case 'baseball': {
      // On the third out the engine prepares the next half before confirmation.
      const pending = s.handoff && (s.pendingHalfInning || done);
      const inning = pending ? s.handoff.inning : s.inning;
      const top = pending ? s.handoff.half === 'top' : s.batting === 0;
      const total = o.innings ?? 9;
      return { n: inning, total, title: inning > total ? t('Extra inning {n}', { n: inning })
        : t('Inning {n} of {total}', { n: inning, total }), numbered: true,
        detail: top ? t('Top half') : t('Bottom half') };
    }
    case 'golf':
      return { n, total: s.course.length, title: t('Hole {n}', { n }), final: t('Final hole'),
        detail: t('Target {n}', { n: s.course[n - 1] }) };
    case 'snooker': {
      const total = o.bestOf ?? 1, frame = s.frames[0] + s.frames[1] + (done ? 0 : 1);
      const remaining = s.redsLeft ? tp(s.redsLeft, '{n} red left', '{n} reds left')
        : s.on === 0 ? t('Last colour attempt') : t('Clear the colours');
      return { n: frame, total, title: t('Frame {n}', { n: frame }), series: true,
        final: t('Deciding frame'), detail: remaining };
    }
    case 'bowling': {
      const total = o.bowlFrames ?? 10;
      const choosing = o.laneMode === 'dart' && s.lane == null;
      const bonus = n === total && !o.noBonus && (s.rolls[0] === 10 || s.rolls.length >= 2);
      return { n, total, title: t('Frame {n}', { n }), final: t('Final frame'),
        detail: choosing ? t('Throw to choose a lane') : bonus ? t('Bonus roll') : t('Roll {n}', { n: s.rolls.length + 1 }) };
    }
    case 'curling': {
      const left = 3 * s.players.length - s.stones[0].length - s.stones[1].length;
      return { card: endCard(s), n: s.end, total: o.ends ?? 8, title: t('End {n}', { n: s.end }), final: t('Final end'),
        detail: s.reviewing ? t('End complete') : tp(left, '{n} stone left', '{n} stones left') };
    }
    case 'sumo': {
      const bout = s.legsEnded + 1;
      return { card: boutCard(s), position: boutPosition(s), n: bout, total: o.bouts ?? 1, title: t('Bout {n}', { n: bout }), series: true,
        final: t('Deciding bout'), detail: s.scores.join(' – ') };
    }
    case 'petanque':
      return { title: t('Round {n}', { n }), scores: s.scores, goal: o.goalPoints ?? 13,
        detail: t('First to {n}', { n: o.goalPoints ?? 13 }) };
  }
}

function track(total, filled, current = 0) {
  return `<div class="stage-track" aria-hidden="true">${Array.from({ length: total }, (_, i) =>
    `<i class="${i < filled ? 'filled' : i + 1 === current ? 'now' : ''}"></i>`).join('')}</div>`;
}

// Keep the prompt in the same place across sports. Games can separate a short
// throwing instruction from context without parsing translated text or names.
function instruction(game, s) {
  if (!game || s.winner != null || s.reviewing) return '';
  const { action, note } = game.prompt?.(s) ?? { action: game.hint?.(s) };
  if (!action) return '';
  return `<div class="sport-action">${esc(action)}</div>${note ? `<div class="sport-note">${esc(note)}</div>` : ''}`;
}

export function sportProgress(id, s, { game, players = '', simple = false, flashing = false } = {}) {
  const info = stage(id, s);
  if (!info) return '';
  const { n, total, title, final, detail, scores, goal, series, numbered } = info;
  const done = s.winner != null;
  const last = n === total && total > 1 && final;
  const label = last ? final + ' · ' + n + '/' + total
    : numbered || scores || total === 1 ? title
    : series ? title + ' · ' + t('Best of {n}', { n: total }) : title + ' / ' + total;
  const progress = info.card ?? (scores ? scores.map((points, side) =>
    `<div class="stage-score side-${side}" aria-label="${esc(sideName(s, side))} ${points}">${track(goal, points)}</div>`).join('')
    : total > 1 && !['golf', 'bowling', 'aussie-rules'].includes(id) ? track(total, done ? n : n - 1, n) : '');
  const show = !flashing || s.reviewing;
  const placingJack = id === 'petanque' && !s.jack && s.chooser == null && !s.fanny;
  const panel = show && !placingJack && (!simple || game?.needsChoice?.(s) || s.reviewing)
    && (!done || ['curling', 'golf', 'bowling'].includes(id) || s.fanny)
    ? game?.panel?.(s) ?? '' : '';
  return `<div class="sport-progress${last ? ' final-stage' : ''}">
    <div class="stage-label"><strong>${esc(label)}</strong>${info.position ? `<b>${info.position}</b>` : ''}<span>${esc(done ? t('Match over') : detail)}</span></div>
    ${progress}${players}${panel}${show ? instruction(game, s) : ''}</div>`;
}
