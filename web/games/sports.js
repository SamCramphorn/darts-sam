// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// World of Sports games share setup choices, scorecards and end-of-visit messages.
import { t } from '../i18n.js';
import { sideName, sideOf, finishTeams } from '../teams.js';
import { rng } from '../board.js';

// Minimum scores allow overshooting. Keep the route on one wedge where possible.
export function pointsRoute(points, darts, seg = 20, unit = seg, allowBull = false) {
  if (points <= 0 || points > darts * unit * 3) return null;
  const route = [];
  while (points > 0) {
    if (allowBull && points > 20 && points <= 25) {
      route.push({ seg: 25, mult: 1 });
      break;
    }
    const mult = Math.min(3, Math.ceil(points / unit));
    route.push({ seg, mult });
    points -= mult * unit;
  }
  return route;
}

export const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export function option(key, label, choices, value, help, house = true) {
  return { key, label, house, default: value, help: () => t(help),
    choices: choices.map(c => Array.isArray(c) ? c : [c, String(c)]) };
}
// Store the limit on creation. Replaying an older match without this key stays unlimited.
export function initPlayLimit(opts = {}) {
  return { playLimit: opts.playLimit ?? this.options.find(o => o.key === 'playLimit').default };
}

export const toggle = (key, label, help) => option(key, label, [[false, 'Off'], [true, 'On']], false, help);

export function shuffled(n, seed) {
  const random = rng(seed);
  const order = Array.from({ length: n }, (_, i) => i + 1);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export function finish(s, low = false) {
  if (s.teamScores) return finishTeams(s, low);
  const best = low ? Math.min(...s.scores) : Math.max(...s.scores);
  s.winner = s.scores.indexOf(best) === s.scores.lastIndexOf(best) ? s.scores.indexOf(best) : -1;
}

export function result(s) {
  if (s.winner < 0) return t('Match drawn.');
  if (s.teamScores) {
    const side = sideOf(s, s.winner);
    return t('{name} wins!', { name: sideName(s, side) }) + ' · ' + s.teamScores[side];
  }
  if (s.players.length === 1) return t('Final score') + ' · ' + s.scores[0];
  return t('{name} wins!', { name: s.players[s.winner] }) + ' · ' + s.scores[s.winner];
}

// A specific bed leads. For open scoring, show the points needed above the suggested route.
export function advicePrompt(advice) {
  const note = advice.headline
    ? [advice.action, advice.context, advice.targetFirst && advice.route.length > 1 && advice.tip]
    : [advice.context, advice.tip];
  return { headline: advice.headline || advice.action, note: note.filter(Boolean).join(' · ') };
}

// Keep the recap tied to this particular visit, including a voluntary early stop.
export function recap(s, text, small, celebrate = false, next = '') {
  if (s.opts.teams && !next && s.winner == null)
    next = t('{name} to throw', { name: s.players[(s.current + 1) % s.players.length] });
  s.visitComplete = true;
  s.recap = { player: s.current, text, small, celebrate,
    ...(s.winner != null ? { next: result(s), showOnFinish: true } : next ? { next } : {}) };
}
export function visitFeedback(before, after) {
  if (before === after || before.winner != null) return null;
  return after.winner != null || after.lastVisit ? after.recap : null;
}

export function scorecard(s, headings, rows, offset = 0, pending = [], renderCell = value => esc(value ?? '–')) {
  const current = s.winner == null ? s.round - offset - 1 : -1;
  const shared = s.opts.teams && rows.length === 2;
  const active = shared ? sideOf(s, s.current) : s.current;
  const winner = s.winner != null && s.winner >= 0 && s.players.length > 1 ? sideOf(s, s.winner) : -1;
  const totals = shared ? s.teamScores : s.scores;
  const rowClass = i => {
    const side = shared ? i : sideOf(s, i);
    return side === winner ? 'won' : i === active && s.winner == null ? 'active' : '';
  };
  return `<div class="sport-table"><table><thead><tr><th></th>${headings.map((h, i) => `<th${i === current ? ' aria-current="step"' : ''}>${esc(h)}</th>`).join('')}<th>${t('Total')}</th></tr></thead>
    <tbody>${rows.map((row, i) => `<tr class="${rowClass(i)}"><th>${esc(shared ? sideName(s, i) : s.players[i])}</th>${headings.map((_, j) => `<td>${renderCell(row[j], j)}</td>`).join('')}<td class="sum">${totals[i]}${pending[i] ? '…' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
