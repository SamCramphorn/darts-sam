// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Four-quarter darts game: score on each quarter's goal and behind numbers.
import { advicePrompt, pointsRoute } from './sports.js';
import { sideOf, sideName, teamTotals, finishTeams } from '../teams.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { throwAt } from '../bot.js';
import { t as tr } from '../i18n.js';

const QUARTERS = [
  { label: 'Q1', goal: 20, behinds: [5, 1] },
  { label: 'Q2', goal: 6, behinds: [13, 10] },
  { label: 'Q3', goal: 3, behinds: [17, 19] },
  { label: 'Q4', goal: 11, behinds: [8, 14] },
];

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

function totalPoints(s, i) {
  const goals = s.qGoals[i].reduce((a, b) => a + b, 0);
  const behinds = s.qBehinds[i].reduce((a, b) => a + b, 0);
  return goals * 6 + behinds;
}

function finish(s) {
  if (s.teamScores) return finishTeams(s);
  const totals = s.players.map((_, i) => totalPoints(s, i));
  const best = Math.max(...totals);
  const leaders = totals.flatMap((score, i) => score === best ? [i] : []);
  s.winner = leaders.length === 1 ? leaders[0] : -1;
}

function phaseHandoffIsCurrent(s, handoff) {
  return s.winner != null || (s.lastVisit?.auto && s.throws.length === handoff.throwCount);
}

const matchTotals = s => s.teamScores ?? s.players.map((_, i) => totalPoints(s, i));
function scoreBreakdown(s, side) {
  const sum = quarters => quarters.reduce((total, row, seat) =>
    sideOf(s, seat) === side ? row.reduce((n, value) => n + value, total) : total, 0);
  return `${sum(s.qGoals)}.${sum(s.qBehinds)}`;
}
const winningSide = s => s.winner != null && s.winner >= 0 && s.players.length > 1 ? sideOf(s, s.winner) : -1;

function quarterScore(s) {
  if (s.teamScores) return s.teamScores.map((points, i) =>
    tr('{name}: {points} points', { name: sideName(s, i), points })).join(' · ');
  return s.players.map((name, i) => tr('{name}: {points} points', { name, points: totalPoints(s, i) })).join(' · ');
}

function resultText(s) {
  if (s.winner < 0) return tr('Match drawn.');
  if (s.teamScores) {
    const side = sideOf(s, s.winner);
    return tr('{name} wins with {points} points.', { name: sideName(s, side), points: s.teamScores[side] });
  }
  const points = totalPoints(s, s.winner);
  return s.players.length === 1
    ? tr(points === 1 ? 'You finished on 1 point.' : 'You finished on {points} points.', { points })
    : tr(points === 1 ? '{name} wins with 1 point.' : '{name} wins with {points} points.', { name: s.players[s.winner], points });
}

function countText(n, one, many) {
  return tr(n === 1 ? one : many, { n });
}

function visitResult(goals, behinds) {
  const points = goals * 6 + behinds;
  const breakdown = [
    goals ? countText(goals, '{n} goal', '{n} goals') : '',
    behinds ? countText(behinds, '{n} behind', '{n} behinds') : '',
  ].filter(Boolean).join(' · ');
  return {
    text: points ? countText(points, '{n} point', '{n} points') : tr('No score'),
    small: goals === 9 ? tr('Maximum!') + ' · ' + breakdown : breakdown,
    ...(goals === 9 ? { celebrate: true } : {}),
  };
}

function breakResult(s, handoff, visit) {
  const { quarter, final } = handoff;
  const text = final ? tr('Final siren') : quarter === 2 ? tr('Half time')
    : quarter === 3 ? tr('Three-quarter time') : tr('Quarter time');
  const board = s.teamScores ? quarterScore(s) : s.players.length === 2
    ? `${s.players[0]} ${totalPoints(s, 0)} — ${totalPoints(s, 1)} ${s.players[1]}` : '';
  const small = [visit.celebrate && tr('Maximum!'), visit.text, board].filter(Boolean).join(' · ');
  if (final) return { text, small, next: resultText(s), showOnFinish: true };
  return { text, small, next: tr('Quarter {n} starts · {name} up', { n: quarter + 1, name: s.players[s.current] }) };
}

// Older match logs have no teamMode and used four visits per quarter.
const alternating = s => s.opts?.teams && s.opts.teamMode === 'alternate';

export default {
  id: 'aussie-rules',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'Aussie Rules',
  blurb: 'Score the most points over four quarters. Aim for gold for a goal or blue for a behind.',
  intro: [
    'One Australian version of footy darts uses a magnetic board shaped like a football oval. Here, the goalposts move around a standard dartboard.',
    'In the first quarter, hit 20 for a six-point goal. Stray into 5 or 1 and you still earn a point for a behind. The targets move each quarter. Highest total wins after four.',
  ],
  showTotal: false,
  options: [],
  initOpts: opts => opts?.teams ? { teamMode: opts.teamMode ?? 'alternate' } : {},

  init(n, opts = {}) {
    return {
      ...(opts.teams && { teamScores: [0, 0], contributions: Array(n).fill(0) }),
      qGoals: Array.from({ length: n }, () => Array(4).fill(0)),
      qBehinds: Array.from({ length: n }, () => Array(4).fill(0)),
      phaseHandoff: null,
      visitStart: null,
      lastVisitFeedback: null,
      event: '',
    };
  },

  turnStart(s) {
    if (alternating(s)) s.round = 1 + Math.floor(s.throws.length / 6);
    s.event = '';
    if (s.round > QUARTERS.length) finish(s);
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    s.visitStart = {
      player: s.current,
      quarter: q,
      goals: s.qGoals[s.current][q],
      behinds: s.qBehinds[s.current][q],
    };
  },

  dart(s, d) {
    const p = s.current;
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    const target = QUARTERS[q];
    s.event = '';

    if (d.mult && d.seg === target.goal) {
      s.qGoals[p][q] += d.mult;
      s.event = d.mult === 3 ? tr('Three goals! 18 points')
        : d.mult === 2 ? tr('Two goals! 12 points')
        : tr('Goal! 6 points');
    } else if (d.mult && target.behinds.includes(d.seg)) {
      s.qBehinds[p][q] += d.mult;
      s.event = d.mult > 1 ? tr('{n} behinds!', { n: d.mult }) : tr('Behind! 1 point');
    }

    if (s.teamScores) {
      s.contributions[p] = totalPoints(s, p);
      s.teamScores = teamTotals(s, s.contributions);
    }
    if (s.turn.length === 3 && s.visitStart?.player === p) {
      const goals = s.qGoals[p][q] - s.visitStart.goals;
      const behinds = s.qBehinds[p][q] - s.visitStart.behinds;
      s.lastVisitFeedback = {
        player: p,
        ...visitResult(goals, behinds),
        throwCount: s.throws.length,
      };
    }

    const lastPlayerTurn = (alternating(s) ? s.current % 2 === 1 : s.current === s.players.length - 1) && s.turn.length === 3;
    if (lastPlayerTurn && s.round < QUARTERS.length) {
      s.phaseHandoff = { quarter: s.round, throwCount: s.throws.length };
    } else if (lastPlayerTurn && s.round === QUARTERS.length) {
      finish(s);
      s.phaseHandoff = { quarter: s.round, final: true, throwCount: s.throws.length };
    }
  },

  finishReport(s, rows) {
    return {
      result: rows.length === 1 ? resultText(s) : undefined,
      scores: rows.length <= 2 ? rows.map((row, side) => `${scoreBreakdown(s, side)} (${row.total})`) : [],
    };
  },
  summary(s, i) {
    if (s.teamScores) return { big: s.teamScores[sideOf(s, i)], small: sideName(s, sideOf(s, i)) };
    const goals = s.qGoals[i].reduce((a, b) => a + b, 0);
    const behinds = s.qBehinds[i].reduce((a, b) => a + b, 0);
    return {
      big: goals * 6 + behinds,
      small: `${goals}.${behinds} · Q${Math.min(QUARTERS.length, s.round)}/${QUARTERS.length}`,
    };
  },

  result(s) {
    return resultText(s);
  },

  call(s) {
    const handoff = s.phaseHandoff;
    if (!handoff || !phaseHandoffIsCurrent(s, handoff)) return s.event;
    if (handoff.final) return tr('Final siren. {result}', { result: resultText(s) });
    return tr('Quarter {n} complete. {score}', { n: handoff.quarter, score: quarterScore(s) });
  },

  visitFeedback(before, after) {
    const summary = after.lastVisitFeedback;
    if (after.throws.length <= before.throws.length || summary?.throwCount !== after.throws.length) return null;
    const handoff = after.phaseHandoff?.throwCount === summary.throwCount ? after.phaseHandoff : null;
    if (!after.lastVisit && !handoff) return null;
    const { throwCount, ...visit } = summary;
    if (after.teamScores && !handoff) visit.next = tr('{name} to throw', { name: after.players[after.current] });
    return handoff ? { ...visit, ...breakResult(after, handoff, visit) } : visit;
  },

  highlights(s) {
    if (s.winner != null) return [];
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    const target = QUARTERS[q];
    return [
      { seg: target.goal, tone: 'goal' },
      ...target.behinds.map(seg => ({ seg, tone: 'behind' })),
    ];
  },

  bot(s, skill, random) {
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    return throwAt({ seg: QUARTERS[q].goal, mult: 3 }, skill.spread, random);
  },

  aim(s) {
    const q = QUARTERS[Math.min(QUARTERS.length - 1, s.round - 1)];
    return tr('Hit {goal} for a goal · 6 points', { goal: q.goal });
  },

  advice(s, darts) {
    if (s.round !== QUARTERS.length || s.players.length < 2) return null;
    const scores = matchTotals(s);
    const p = s.teamScores ? sideOf(s, s.current) : s.current;
    const gap = Math.max(...scores.filter((_, i) => i !== p)) - scores[p];
    if (gap < 0) return null;
    const final = alternating(s) ? s.current % 2 === 1 : s.current === s.players.length - 1;
    const goal = QUARTERS.at(-1).goal;
    const n = gap + 1;
    const route = pointsRoute(n, darts, goal, 6);
    if (route) return final ? { key: 'win', action: tr('Score {n}+ to win', { n }), route }
      : { key: 'lead', action: tr('Score {n}+ to lead', { n }), route };
    if (gap === darts * 18) return { key: 'level', action: tr('Score {n} to level', { n: gap }),
      route: pointsRoute(gap, darts, goal, 6) };
    return null;
  },

  shotLabel(s, d) {
    const q = QUARTERS[s.round - 1];
    if (!d.mult) return tr('Miss');
    if (d.seg === q.goal) return countText(d.mult, '{n} goal', '{n} goals') + ' · +' + 6 * d.mult;
    if (q.behinds.includes(d.seg)) return countText(d.mult, '{n} behind', '{n} behinds') + ' · +' + d.mult;
    return tr('No score');
  },
  landingState(before, dart, after) {
    return { qGoals: after.qGoals, qBehinds: after.qBehinds, teamScores: after.teamScores, lastVisitFeedback: after.lastVisitFeedback };
  },
  shotPrompt(s, { advice } = {}) {
    if (advice) return advicePrompt(advice);
    const q = QUARTERS[s.round - 1];
    return { headline: this.aim(s), note: tr('Behinds {first} & {second} · 1 point', { first: q.behinds[0], second: q.behinds[1] }) };
  },
  prompt(s) {
    const target = QUARTERS[Math.min(QUARTERS.length - 1, s.round - 1)];
    return {
      action: s.players[s.current] + ' · ' + tr('Hit {goal} for a goal · 6 points', { goal: target.goal }),
      note: [s.event, tr('Behinds {first} & {second} · 1 point', { first: target.behinds[0], second: target.behinds[1] }), tr('Doubles score twice; trebles score three times.')].filter(Boolean).join(' · '),
    };
  },
  hint(s) {
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    const target = QUARTERS[q];
    const tip = s.players[s.current] + ' · ' + tr('Hit {goal} for a goal or {first}/{second} for a behind.', {
      goal: target.goal,
      first: target.behinds[0],
      second: target.behinds[1],
    });
    return [s.event, tip].filter(Boolean).join(' · ');
  },

  panel(s) {
    // Each column owns its heading, running total and four quarter scores.
    const totals = matchTotals(s);
    const winner = winningSide(s);
    const current = s.winner == null ? sideOf(s, s.current) : -1;
    const columns = totals.map((points, side) => ({
      name: sideName(s, side), points,
      seats: s.players.map((_, i) => i).filter(i => sideOf(s, i) === side),
      active: side === current ? ' class="cur"' : side === winner ? ' class="won"' : '',
    }));
    const head = columns.map(c => `<th scope="col"${c.active}>${esc(c.name)}</th>`).join('');
    const scores = columns.map((c, side) =>
      `<td${c.active}><small>${scoreBreakdown(s, side)}</small> (${c.points})</td>`).join('');
    const rows = QUARTERS.map(({ label }, q) => {
      const cells = columns.map(({ seats, active }) => {
        if (!s.throws.some(d => d.round === q + 1 && seats.includes(d.player))) return '<td></td>';
        const goals = seats.reduce((n, i) => n + s.qGoals[i][q], 0);
        const behinds = seats.reduce((n, i) => n + s.qBehinds[i][q], 0);
        return `<td${winner >= 0 ? active : ''}>${goals}.${behinds} (${goals * 6 + behinds})</td>`;
      }).join('');
      return `<tr${s.winner == null && q + 1 === s.round ? ' class="cur"' : ''}>
        <th scope="row">${label}</th>${cells}</tr>`;
    }).join('');
    return `<div class="quarter-scores"><table aria-label="${esc(tr('Quarter scores'))}">
      <thead><tr><th scope="col">${tr('Quarter')}</th>${head}</tr></thead>
      <tbody><tr class="footy-total"><th scope="row">${tr('Total')}</th>${scores}</tr>
      ${rows}</tbody></table><div class="footy-key">${tr('Goals')}.${tr('Behinds')} (${tr('Points')}) · ${tr('Goals')} × 6 + ${tr('Behinds')}</div></div>`;
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    const q = Math.min(QUARTERS.length - 1, Math.max(0, s.round - 1));
    return tvCameraForTarget({ seg: QUARTERS[q].goal, mult: 3 });
  },
};
