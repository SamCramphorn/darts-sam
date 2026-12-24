// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Team numbers follow the players in throwing order, even after a bull-off.
// Store positions, not local player IDs, so synced matches keep the same sides.
import { t } from './i18n.js';

export const teamName = (side, opts) => opts?.teamNames?.[side] || (side === 0 ? t('Team Blue') : t('Team Gold'));
export const supportsTeams = id => ['curling', 'petanque', 'baseball', 'english-cricket', 'snooker', 'football-soccer', 'sumo', 'bowling', 'golf', 'aussie-rules'].includes(id);
export const teamSetup = setup => supportsTeams(setup.gameId) && setup.doubles === true;

// Keep player IDs in the usual compact order for sync and match start.
// Only incomplete teams need extra information about gaps in the lineup.
export function teamSlots(setup) {
  const slots = Array(4).fill(null);
  const positions = setup.teamPositions;
  const valid = Array.isArray(positions) && positions.length === setup.players.length &&
    positions.every((p, i) => Number.isInteger(p) && p >= 0 && p < 4 && (!i || positions[i - 1] < p));
  setup.players.slice(0, 4).forEach((id, i) => { slots[valid ? positions[i] : i] = id; });
  return slots;
}

export function setTeamSlots(setup, slots) {
  const occupied = slots.flatMap((id, i) => id == null ? [] : [i]);
  setup.players = [...occupied.map(i => slots[i]), ...setup.players.slice(4)];
  if (occupied.some((p, i) => p !== i)) setup.teamPositions = occupied;
  else delete setup.teamPositions;
}

// These choices only apply to local pairs. Keep them separate from individual and online rules.
export function teamModes(id) {
  if (id === 'aussie-rules') return [
    ['alternate', t('Alternate quarters'), t('The first partner plays quarters 1 and 3. The second plays 2 and 4. Each side throws three darts per quarter.')],
    ['everyone', t('Everyone plays'), t('Everyone throws each quarter. Both partners’ goals and behinds count.')],
  ];
  if (id === 'golf') return [
    ['best', t('Best Ball'), t('Both partners finish the hole separately. Your last dart counts, so stop when happy. Keep the lower finished score.')],
    ['ambrose', t('Ambrose'), t('Keep the best dart across both partners. A hole-in-one ends your team’s hole. Ties favour the partner with fewer counted holes, then the first thrower.')],
    ['alternate', t('Alternate Shot'), t('Partners take turns playing whole holes.')],
    ['combined', t('Combined Score'), t('Both partners play every hole. Add their strokes.')],
  ];
  if (id === 'bowling') return [
    ['baker', t('Baker'), t('Partners alternate frames. Bonuses carry over to the next bowler.')],
    ['combined', t('Combined Score'), t('Bowl separate games and add both scores.')],
  ];
  return [];
}

export function teamRule(id, mode, balanced = false) {
  if (id === 'golf' && mode === 'ambrose' && balanced) {
    return teamRule(id, mode) + ' ' + t('Each partner must count twice per nine. Only the partner who needs the remaining holes throws them.');
  }
  const choices = teamModes(id);
  if (choices.length) return (choices.find(c => c[0] === mode) ?? choices[0]).slice(1).join(' · ');
  if (id === 'curling') return t('Each player throws three stones. Your six stones score together after everyone throws.');
  if (id === 'petanque') return t('One jack per round. Everyone throws three darts. Take turns placing the jack and share points.');
  if (id === 'baseball') return t('Partners alternate batting visits. Runs, runners and outs belong to the team.');
  if (id === 'english-cricket') return t('Partners rotate visits. Share runs and wickets, then swap roles at the innings break.');
  if (id === 'snooker') return t('Scotch Doubles. Pass to your partner after every pot. A miss passes play to the other team.');
  if (id === 'sumo') return t('Partners take turns pushing the same marker. A slip moves your team back.');
  return t('Teams alternate visits. Both partners share possession and goals.');
}

export const sideOf = (s, i) => s.opts.teams?.[i] ?? i;
export const sideName = (s, side) => s.opts.teams ? teamName(side, s.opts) : s.players[side];
export const teamTotals = (s, scores) => scores.reduce((totals, score, i) => {
  totals[s.opts.teams[i]] += score;
  return totals;
}, [0, 0]);

export function finishTeams(s, low = false) {
  const [a, b] = s.teamScores;
  const winner = low ? Number(b < a) : Number(b > a);
  s.winner = a === b ? -1 : s.opts.teams.indexOf(winner);
}
export const multiBots = setup => setup.gameId === 'aussie-rules' || teamSetup(setup);

export function doublesOrder(ids, order, teams) {
  if (ids.length !== 4 || order.length !== 4 || new Set(order).size !== 4) return null;
  const side = id => teams[ids.indexOf(id)];
  const first = side(order[0]);
  const a = order.filter(id => side(id) === first);
  const b = order.filter(id => side(id) === 1 - first);
  if (a.length !== 2 || b.length !== 2) return null;
  return { ids: [a[0], b[0], a[1], b[1]], teams: [first, 1 - first, first, 1 - first] };
}

// The winning seat represents the whole side in saved matches.
export function won(m, i) {
  if (m.winner == null || m.winner < 0) return false;
  const sides = m.opts?.teams;
  return i === m.winner || (Array.isArray(sides) && sides[i] != null && sides[i] === sides[m.winner]);
}

export function winners(m) {
  return m.players.filter((_, i) => won(m, i)).join(' & ');
}

// The two batting orders start with seats 0 and 1. A bull-off can put
// either team first, so map those scores back to the named sides.
export function pairState(opts) {
  return opts?.teams ? { rotation: [0, 1], teamScores: [0, 0], contributions: [0, 0, 0, 0] } : {};
}
export function syncPairScores(s, scores) {
  if (s.opts.teams) scores.forEach((n, i) => { s.teamScores[sideOf(s, i)] = n; });
}
export const pairName = (s, i) => s.opts?.teams ? sideName(s, sideOf(s, i)) : s.players[i];
