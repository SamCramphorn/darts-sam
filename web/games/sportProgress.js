// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { t, tp } from '../i18n.js';
import { boutCard, boutPosition } from './sumo.js';
import { rackAfter } from './bowling.js';
import { lineScore } from './baseball.js';
import { footballCard } from './football.js';
import { countingBoard, jackResult } from './petanque.js';
import { clearedBlack } from './snooker.js';
import { endCard } from './curling.js';
import { dartLabel } from '../board.js';
import { sideName, sideOf } from '../teams.js';
import { advicePrompt, esc } from './sports.js';

export const HUMAN_LANDING_MS = 1000;

// Shared by the World of Sports picker and match header in every theme.
const sportPaths = {
  'world-of-sports': 'M6 3h12v6a6 6 0 0 1-12 0z M6 5H2q0 7 5 7m11-7h4q0 7-5 7M12 15v5m-5 1h10',
  'aussie-rules': 'M3 21C-1 8 12 0 21 3c3 9-5 22-18 18ZM8 16l8-8m-7 4 3 3m0-6 3 3',
  baseball: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM5 5q8 7 0 14M19 5q-8 7 0 14',
  bowling: 'M5 3q3-2 4 1c-3 7 5 8 1 17H4C0 12 8 10 5 3ZM5 9h4m13 7a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM16 14h.2m2.4 1h.2',
  curling: 'M3 12q0-3 4-3h10q4 0 4 3v4q0 3-4 3H7q-4 0-4-3ZM3 14h18M8 5h7q2 0 2 4',
  'english-cricket': 'M3 17 13 7l4 4L7 21zM15 9l6-6m0 15a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  'football-soccer': 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7l5 4-2 5H9l-2-5zM12 7V2m5 9 5-1m-7 6 3 4m-9-4-3 4m1-9-5-1',
  golf: 'M9 17V2l11 4-11 4m-4 5c-9 5 10 9 16 4q2-3-7-4',
  petanque: 'M15 14a6 6 0 1 1-12 0 6 6 0 1 1 12 0ZM5 18l8-8m8-4a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  snooker: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm-5 9a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm10 0a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  sumo: 'M15 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM2 7l4 4 3-2h6l3 2 4-4M7 11l1 4h8l1-4M8 15l-5 2 2 5m11-7 5 2-2 5M8 15l4 4 4-4',
};
export function sportIcon(id) {
  if (!Object.hasOwn(sportPaths, id)) return '';
  return `<svg class="sport-icon" aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${sportPaths[id]}"/></svg>`;
}

// Team IDs can be in the opposite order to the seats. Ask each game's summary
// for its representative seat rather than assuming the first thrower is Blue.
function standings(game, s) {
  const series = game.id === 'snooker' && s.opts.bestOf > 1;
  const sides = s.opts.teams ? [0, 1] : s.players.map((_, i) => i);
  return sides.map(side => {
    const seat = s.opts.teams ? s.opts.teams.indexOf(side) : side;
    const points = game.id === 'bowling' ? (s.teamScores ?? s.scores)[side] : game.summary(s, seat).big;
    return { seat, name: sideName(s, side), points, total: series ? s.frames[seat % 2] : points,
      won: sides.length > 1 && s.winner != null && s.winner >= 0 && sideOf(s, s.winner) === side,
      active: s.winner == null && sideOf(s, s.current) === side };
  });
}

function scoreColumns(game, s) {
  const series = game.id === 'snooker' && s.opts.bestOf > 1;
  return '<div class="sport-totals">' + standings(game, s).map((row, i) =>
    `<div class="sport-column side-${i}${row.won ? ' won' : row.active ? ' active' : ''}">
      <strong>${esc(row.name)}</strong><b>${esc(row.points)}</b>
      ${series ? '<small>' + t('Frames') + ' · ' + row.total + '</small>' : ''}
    </div>`).join('') + '</div>';
}

function marginText(id, s, n) {
  switch (id) {
    case 'golf': return tp(n, '{n} stroke', '{n} strokes');
    case 'baseball':
    case 'english-cricket': return tp(n, '{n} run', '{n} runs');
    case 'football-soccer': return tp(n, '{n} goal', '{n} goals');
    case 'bowling': return tp(n, '{n} pin', '{n} pins');
    case 'sumo': return tp(n, '{n} bout', '{n} bouts');
    case 'snooker': if (s.opts.bestOf > 1) return tp(n, '{n} frame', '{n} frames');
  }
  return tp(n, '{n} point', '{n} points');
}

export function sportFinishCard(game, s, darts, animate) {
  const rows = standings(game, s);
  const winner = rows.find(r => r.won);
  const title = game.id === 'aussie-rules' ? t('Final siren') : game.id === 'baseball' ? t('Ballgame over')
    : game.id === 'football-soccer' ? t('Full time') : t('Final score');
  // Games can supply plain text for either line. Keep numeric totals for margins.
  const report = game.finishReport?.(s, rows);
  let result = report?.result ?? game.result(s);
  if (!report?.result && winner) {
    const other = rows.filter(r => !r.won).map(r => r.total);
    const second = game.id === 'golf' ? Math.min(...other) : Math.max(...other);
    const margin = marginText(game.id, s, Math.abs(winner.total - second));
    result = t('{name} wins by {margin}', { name: winner.name, margin });
  } else if (!report?.result && rows.length === 1) {
    result = marginText(game.id, s, rows[0].total);
  }
  const scores = report?.scores ?? (rows.length === 2 ? rows.map(r => r.total) : []);
  const last = s.players[s.throws.at(-1)?.player];
  return `<div class="sport-tray sport-finish${winner ? ' won' : ''}${animate ? ' arrive' : ''}" role="status">
    <strong>${esc(title)}</strong>
    <div class="sport-result">${esc(result)}</div>
    ${scores.length ? '<b>' + scores.map(esc).join(' – ') + '</b>' : ''}
    ${darts.length ? `<div class="sport-last"><span>${esc(last)}</span>${darts.map(d => '<b>' + esc(dartLabel(d)) + '</b>').join('')}</div>` : ''}
  </div>`;
}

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
  const flash = feedback && after.winner == null ? {
    ...feedback, small: [reason, feedback.small].filter(Boolean).join(' · '),
    duration: feedback.next ? 3500 : feedback.celebrate ? 2800 : 2200,
    transition: before.round !== after.round || before.innings !== after.innings ||
      before.framesPlayed !== after.framesPlayed || before.end !== after.end || before.legsEnded !== after.legsEnded ||
      before.batting !== after.batting || after.pendingHalfInning || after.pendingInnings,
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
    case 'football-soccer': return { ...after, current: before.current, throws: before.throws, scoringDouble: before.scoringDouble, visitStart: before.visitStart };
    case 'petanque': return { ...before, ...jackResult(before, after) };
    case 'curling': return { ...after, current: before.current,
      ...(before.end !== after.end && { end: before.end, stones: after.lastHouse, reviewing: true }) };
    case 'sumo': return { ...after, current: before.current, recapping: true };
    case 'english-cricket': return { ...before, turn: [], runs: after.runs, shots: after.shots,
      pendingInnings: after.innings !== before.innings || after.pendingInnings, wickets: after.inningsHandoff?.throwCount === after.throws.length
      ? after.inningsHandoff.wickets : after.wickets };
    case 'snooker': return { ...(before.framesPlayed !== after.framesPlayed ? before : after),
      clearedBlack: clearedBlack(before, after),
      current: before.current, pots: after.pots, frameTurns: before.frameTurns };
    case 'baseball':
      return after.handoff?.throwCount === after.throws.length
        ? { ...before, plays: after.plays, runs: after.runs, inningRuns: after.inningRuns, handoff: after.handoff, pendingHalfInning: true, outs: after.handoff.outs }
        : { ...after, current: before.current, halfVisits: before.halfVisits };
    case 'aussie-rules': return { ...after, round: before.round, current: before.current };
    case 'bowling':
      return { ...before, scores: after.scores, teamScores: after.teamScores, cards: after.cards, shots: after.shots, ...rackAfter(before, after), recapping: true };
    case 'golf':
      // Show the score just recorded on the correct page, including the ninth hole.
      return { ...before, scores: after.scores, teamScores: after.teamScores, cards: after.cards, teamCards: after.teamCards,
        contributions: after.contributions, recapping: true };
    default: return after;
  }
}

// Read the same replayed state as the scoreboard. Never advance a separate UI counter.
// Advice is transient. Never attach it to a saved throw or a held result.
export function sportAdvice(game, s, enabled = true) {
  if (!enabled || !game?.advice || s.winner != null || s.turnOver || s.reviewing ||
      s.recapping || game.needsChoice?.(s) || s.pendingInnings || s.turn.length >= 3) return null;
  const advice = game.advice(s, 3 - s.turn.length);
  if (!advice) return null;
  const beds = advice.route.map(({ seg, mult, part }) => {
    if (part === 'in' || part === 'out') return t(part === 'in' ? 'Inner single' : 'Outer single') + ' ' + seg;
    if (seg === 25) return mult === 2 ? t('Inner bull') : t('Either bull');
    const n = seg;
    return mult === 3 ? t('Treble {n}', { n }) : mult === 2 ? t('Double {n}', { n }) : t('Single {n}', { n });
  });
  const route = beds.join(' → ');
  const first = advice.route[0];
  const target = first.seg === 25 && first.mult === 1 ? { ...first, part: 'either' } : first;
  const headline = advice.headline || (advice.targetFirst ? beds[0] : null);
  return { ...advice, target, headline, tip: t('Try {route}', { route }) };
}

function stage(id, s, advice, guidanceInTray) {
  const o = s.opts, n = s.round, done = s.winner != null;
  switch (id) {
    case 'aussie-rules':
      return { n, total: 4, title: t('Quarter {n}', { n }), final: t('Final quarter'),
        detail: n <= 2 ? t('First half') : t('Second half') };
    case 'football-soccer':
      return { title: done ? t('Goals') : t('First to {n} goals', { n: o.target ?? 5 }) + (s.scoringDouble ? ' · D' + s.scoringDouble : ''),
        numbered: true, card: footballCard(s), detail: s.possession == null ? t('No possession') : '' };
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
      return { card: lineScore(s), n: inning, total, position: visit ? esc(t('Visit {n}', { n: s.halfVisits + 1 })) + ' / ' + o.playLimit : '',
        title: inning > total ? extra
        : t('Inning {n} of {total}', { n: inning, total }), numbered: true,
        detail: top ? t('Top half') : t('Bottom half') };
    }
    case 'golf':
      return { n, total: s.course.length, title: t('Hole {n}', { n }), final: t('Final hole'),
        detail: t('Par') + ' 3 · ' + t('Target {n}', { n: s.course[n - 1] }) };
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
      return { card: boutCard(s, guidanceInTray || advice), position: boutPosition(s), n: bout, total: o.bouts ?? 1, title: t('Bout {n}', { n: bout }), series: true,
        final: t('Deciding bout'), detail: s.scores.join(' – ') };
    }
    case 'petanque':
      return { title: t('Round {n}', { n }), numbered: true, card: countingBoard(s),
        detail: t('First to {n}', { n: o.goalPoints ?? 13 }) };
  }
}

function track(total, filled, current) {
  return `<div class="stage-track" aria-hidden="true">${Array.from({ length: total }, (_, i) =>
    `<i class="${i < filled ? 'filled' : i + 1 === current ? 'now' : ''}"></i>`).join('')}</div>`;
}

export function sportSlot(game, stage, dart, i, next = false) {
  if (!dart) return `<div class="slot empty${next ? ' next' : ''}"><b>–</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`;
  return `<div class="slot"><b>${esc(dartLabel(dart))}</b><small>${esc(game.shotLabel(stage, dart, i))}</small></div>`;
}

export function turnSummary(game, stage, flag, options) {
  const { recap, landing, complete, pull, after } = options;
  const feedback = recap || ((landing || complete) && (stage.lastVisitFeedback ?? stage.recap));
  let headline, note;
  if (feedback && game.id !== 'golf') {
    headline = feedback.text;
    const next = !landing && (feedback.next || t('{name} to throw', { name: after.players[after.current] }));
    const target = next && game.id === 'aussie-rules' && game.aim(after);
    note = [feedback.small, pull && t('Pull darts out to continue'), next, target].filter(Boolean).join(' · ');
  } else {
    ({ headline, note } = game.shotPrompt(stage, options));
  }
  return `<div class="sport-tray live turn-summary${recap ? ' recap' : ''}${recap?.transition ? ' transition' : ''}" role="status">
    <div class="name">${flag}${esc(stage.players[stage.current])}</div>
    <div class="sport-action">${esc(headline)}</div>
    <div class="sport-note">${esc(note)}</div>
  </div>`;
}

export function sportInstruction(game, s, advice) {
  if (advice) {
    // A specific bed leads. For open scoring the points matter more than one possible route.
    const { headline, note } = advicePrompt(advice);
    return `<div class="sport-action">${esc(s.players[s.current])} · ${esc(headline)}
      <div class="sport-note">${esc(note)}</div></div>`;
  }
  if (!game || s.winner != null || s.reviewing) return '';
  const { action, note } = game.prompt?.(s) ?? { action: game.hint?.(s) };
  if (!action) return '';
  return `<div class="sport-action">${esc(action)}</div>${note ? `<div class="sport-note">${esc(note)}</div>` : ''}`;
}

export function sportProgress(id, s, { game, simple = false, flashing = false, inlineRecap = false, guidanceInTray = false, advice = null } = {}) {
  const info = stage(id, s, advice, guidanceInTray);
  if (!info) return '';
  const { n, total, title, final, detail, series, numbered } = info;
  const done = s.winner != null;
  const last = n === total && total > 1 && final;
  const label = last ? final + ' · ' + n + '/' + total
    : numbered || total === 1 ? title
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
  const columns = game && (!simple || done) && (id === 'snooker' ||
    (id === 'bowling' && s.opts.teams && s.cards.length > 2));
  const progress = info.card ?? (columns ? scoreColumns(game, s)
    : total > 1 && !['golf', 'bowling', 'aussie-rules', 'english-cricket'].includes(id) ? track(total, done ? n : n - 1, n) : '');
  const show = !flashing || (s.reviewing && !inlineRecap);
  const placingJack = id === 'petanque' && !s.jack && s.chooser == null && !s.fanny;
  const showCard = ['golf', 'bowling', 'aussie-rules', 'english-cricket'].includes(id);
  // Keep the scorecard visible without exposing the next player's choices.
  const keepPanel = inlineRecap && !game?.needsChoice?.(s);
  const panel = (show || showCard || keepPanel) && !placingJack && (!simple || done || id === 'golf' || id === 'baseball' || id === 'english-cricket' || game?.needsChoice?.(s) || s.reviewing)
    && (!done || showCard || id === 'curling' || id === 'snooker' || s.fanny)
    ? game?.panel?.(s) ?? '' : '';
  return `<div class="sport-progress sport-${id}${last ? ' final-stage' : ''}">
    <div class="stage-label"><strong>${id === 'petanque' && position ? position : esc(label)}</strong>${position && id !== 'petanque' ? `<b>${position}</b>` : ''}<span>${esc(done ? (!flashing && finishReason(id, s)) || t('Match over') : detail)}</span></div>
    ${progress}${panel}${show && !guidanceInTray ? sportInstruction(game, s, advice) : ''}
    ${show ? lastOutcome(id, s) : ''}</div>`;
}
