// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Golf, Snooker and Bowling share setup choices, scorecards and end-of-visit messages.
import { t } from '../i18n.js';
import { rng } from '../board.js';

export const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export function option(key, label, choices, value, help, house = true) {
  return { key, label, house, default: value, help: () => t(help),
    choices: choices.map(c => Array.isArray(c) ? c : [c, String(c)]) };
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
  const best = low ? Math.min(...s.scores) : Math.max(...s.scores);
  s.winner = s.scores.indexOf(best) === s.scores.lastIndexOf(best) ? s.scores.indexOf(best) : -1;
}

export function result(s) {
  if (s.winner < 0) return t('Match drawn.');
  if (s.players.length === 1) return t('Final score') + ' · ' + s.scores[0];
  return t('{name} wins!', { name: s.players[s.winner] }) + ' · ' + s.scores[s.winner];
}

// Keep the recap tied to this particular visit, including a voluntary early stop.
export function recap(s, text, small, celebrate = false, next = '') {
  s.visitComplete = true;
  s.recap = { player: s.current, text, small, celebrate,
    ...(s.winner != null ? { next: result(s), showOnFinish: true } : next ? { next } : {}) };
}
export function visitFeedback(before, after) {
  if (before === after || before.winner != null) return null;
  return after.winner != null || after.lastVisit ? after.recap : null;
}

export function scorecard(s, headings, rows) {
  return `<div class="sport-table"><table><thead><tr><th></th>${headings.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((row, i) => `<tr class="${i === s.current ? 'active' : ''}"><th>${esc(s.players[i])}</th>${headings.map((_, j) => `<td>${esc(row[j] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
