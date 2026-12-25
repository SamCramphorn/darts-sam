// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { t, tp } from '../i18n.js';
import { boutCard, boutPosition } from './sumo.js';
import { endCard } from './curling.js';
import { sideName } from '../teams.js';
import { esc } from './sports.js';

// Keep finish reasons independent of the score and consistent across displays.
function finishReason(id, s) {
  const n = s.opts?.playLimit;
  if (!n) return '';
  if (id === 'snooker' && s.frameLimited) return t('{n} turns each', { n });
  if (id === 'english-cricket' && s.inningsHandoff?.limited &&
      s.inningsHandoff.throwCount === s.throws.length) return t('{n} overs complete', { n });
  if (s.winner == null) return '';
  if ((id === 'football-soccer' && s.throws.length === 6 * n && Math.max(...s.goals) < (s.opts.target ?? 5)) ||
      (id === 'petanque' && s.round === n)) return t('{n} rounds complete', { n });
  if (id === 'baseball' && s.handoff?.inning === (s.opts.innings ?? 9) + 2)
    return t('Two extra innings complete');
  return '';
}

export function sportOutcome(game, before, after) {
  if (game.collection !== 'world-of-sports') return null;
  const feedback = game.visitFeedback?.(before, after);
  const reason = game.id === 'snooker' && before.framesPlayed === after.framesPlayed
    ? '' : finishReason(game.id, after);
  const finish = after.winner == null ? '' : !reason && ['aussie-rules', 'football-soccer'].includes(game.id)
    ? game.call(after) || game.result(after)
    : [reason, game.result(after)].filter(Boolean).join(' · ');
  const flash = feedback && (after.winner == null || feedback.showOnFinish) ? {
    ...feedback, small: [reason, feedback.small].filter(Boolean).join(' · '),
    duration: feedback.showOnFinish ? 4000 : feedback.next ? 3500 : feedback.celebrate ? 2800 : 2200,
    board: before, stage: sportRecapState(game.id, before, after),
  } : null;
  return { flash, finish };
}

function lastOutcome(id, s) {
  if (!s.lastVisit || s.reviewing || s.winner != null) return '';
  const recap = s.lastVisitFeedback ?? s.recap;
  if (!recap || (recap.throwCount != null && recap.throwCount !== s.throws.length)) return '';
  const label = id === 'sumo' ? recap.small : recap.text;
  const line = [s.players[recap.player], label].filter(Boolean).join(' · ');
  return '<div class="sport-recent">' + esc(t('Last visit') + ' · ' + line) + '</div>';
}

// During the recap keep the stage that the darts belonged to. Keep updated
// goal/point totals, and never present the next target as the one just hit.
export function sportRecapState(id, before, after) {
  if (!before || after.winner != null) return after;
  switch (id) {
    case 'football-soccer': return { ...after, throws: before.throws, scoringDouble: before.scoringDouble };
    case 'petanque': return { ...after, round: before.round };
    case 'sumo': return { ...after, recapping: true };
    case 'english-cricket': return { ...before, wickets: after.inningsHandoff?.throwCount === after.throws.length
      ? after.inningsHandoff.wickets : after.wickets };
    case 'snooker': return before.framesPlayed !== after.framesPlayed ? before : { ...after, frameTurns: before.frameTurns };
    case 'baseball':
    case 'aussie-rules': return before;
    case 'bowling':
      return { ...before, cards: after.cards, rolls: after.rolls, recapping: true };
    case 'golf':
      // Show the score just recorded on the correct page, including the ninth hole.
      return { ...before, cards: after.cards, teamCards: after.teamCards, recapping: true };
    default: return after;
  }
}

// Read the same replayed state as the scoreboard. Never advance a separate UI counter.
function stage(id, s) {
  const o = s.opts, n = s.round, done = s.winner != null;
  switch (id) {
    case 'aussie-rules':
      return { n, total: 4, title: t('Quarter {n}', { n }), final: t('Final quarter'),
        detail: n <= 2 ? t('First half') : t('Second half') };
    case 'football-soccer':
      return { title: done ? t('Goals') + ' · ' + s.goals.join(' – ') : t('First to {n} goals', { n: o.target ?? 5 }) + (s.scoringDouble ? ' · D' + s.scoringDouble : ''),
        scores: s.goals, goal: o.target ?? 5,
        detail: s.possession == null ? t('No possession') : t('Ball with {name}', { name: sideName(s, s.possession) }) };
    case 'english-cricket': {
      const limit = o.wickets ?? 10;
      const over = Math.min(o.playLimit, Math.floor(s.inningsVisits / 2) + 1);
      const position = o.cricketFormat && o.playLimit && !done ? esc(t('Over {n}', { n: over })) + ' / ' + o.playLimit : '';
      return { n: s.innings, total: o.batTwice ? 4 : 2, position, title: t('Innings {n}', { n: s.innings }),
        detail: o.cricketFormat ? tp(limit - s.wickets, '{n} wicket left', '{n} wickets left')
          : t('{n}/{limit} wickets', { n: s.wickets, limit }) };
    }
    case 'baseball': {
      // On the third out the engine prepares the next half before confirmation.
      const pending = s.handoff && (s.pendingHalfInning || done);
      const inning = pending ? s.handoff.inning : s.inning;
      const top = pending ? s.handoff.half === 'top' : s.batting === 0;
      const total = o.innings ?? 9;
      const extra = t('Extra inning {n}', { n: inning }) + (o.playLimit ? ' / ' + (total + 2) : '');
      const visit = !pending && o.playLimit && o.halfInning !== 'darts' && !(o.tie === 'bull' && inning > total);
      return { n: inning, total, position: visit ? esc(t('Visit {n}', { n: s.halfVisits + 1 })) + ' / ' + o.playLimit : '',
        title: inning > total ? extra
        : t('Inning {n} of {total}', { n: inning, total }), numbered: true,
        detail: top ? t('Top half') : t('Bottom half') };
    }
    case 'golf':
      return { n, total: s.course.length, title: t('Hole {n}', { n }), final: t('Final hole'),
        detail: t('Target {n}', { n: s.course[n - 1] }) };
    case 'snooker': {
      const total = o.bestOf ?? 1, frame = s.framesPlayed + (done ? 0 : 1);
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
  const count = s.opts?.playLimit;
  let position = info.position;
  if (count && !done && !position) {
    const round = id === 'football-soccer' ? Math.floor(s.throws.length / 6) + 1
      : id === 'english-cricket' ? Math.floor(s.inningsVisits / 2) + 1
      : id === 'snooker' ? Math.floor(s.frameTurns / 2) + 1
      : id === 'petanque' ? s.round : null;
    if (round != null) position = round === count ? esc(t('Final round')) + ' · ' + count + '/' + count
      : esc(t('Round {n}', { n: round })) + ' / ' + count;
  }
  const progress = info.card ?? (scores ? scores.map((points, side) =>
    `<div class="stage-score side-${side}" aria-label="${esc(sideName(s, side))} ${points}">${track(goal, points)}</div>`).join('')
    : total > 1 && !['golf', 'bowling', 'aussie-rules'].includes(id) ? track(total, done ? n : n - 1, n) : '');
  const show = !flashing || s.reviewing;
  const placingJack = id === 'petanque' && !s.jack && s.chooser == null && !s.fanny;
  const showCard = id === 'golf' || id === 'bowling';
  const panel = (show || showCard) && !placingJack && (!simple || id === 'baseball' || id === 'english-cricket' || game?.needsChoice?.(s) || s.reviewing)
    && (!done || showCard || id === 'curling' || s.fanny)
    ? game?.panel?.(s) ?? '' : '';
  return `<div class="sport-progress${last ? ' final-stage' : ''}">
    <div class="stage-label"><strong>${id === 'petanque' && position ? position : esc(label)}</strong>${position && id !== 'petanque' ? `<b>${position}</b>` : ''}<span>${esc(done ? (!flashing && finishReason(id, s)) || t('Match over') : detail)}</span></div>
    ${progress}${players}${panel}${show ? instruction(game, s) : ''}
    ${show ? lastOutcome(id, s) : ''}</div>`;
}
