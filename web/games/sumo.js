// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The shared marker moves only after all three darts. Positive steps favour player one.
import { sideName, sideOf } from '../teams.js';
import { value } from '../board.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { option, toggle, recap, visitFeedback, esc } from './sports.js';

const edge = s => s.opts.edge ?? 10;
// Saved bouts from before the rule change required crossing the edge.
const winningSteps = s => edge(s) + (s.opts.reachEdge ? 0 : 1);
const step = s => s.opts.step ?? 20;
const movement = s => s.opts.slapDown && s.total < 20 ? -2 : Math.floor(s.total / step(s));
const aim = s => (s.opts.contested ? t('Aim at {n}', { n: s.opts.contested }) : t('Score high'))
  + ' · ' + t('{n} points per step', { n: step(s) });
const result = s => t('{name} wins!', { name: sideName(s, sideOf(s, s.winner)) }) + ' · ' + s.scores.join(' – ');

export default {
  id: 'sumo', name: 'Sumo / Oshidashi', kind: 'match', collection: 'world-of-sports',
  minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Score as much as you can to push your opponent out of the ring. On their turn they can push you back.',
  options: [
    option('bouts', 'Best of', [1, 3, 5], 1, 'Alternate the opening player each bout.', false),
    option('edge', 'Ring edge', [5, 10], 10, 'Choose five for a shorter bout.'),
    option('step', 'Points per step', [10, 20, 30], 20, 'Only complete steps count each turn. At 20 points per step, 59 points moves two steps. Leftover points expire.'),
    option('contested', 'Contested number', [[0, 'Any'], 18, 19, 20], 0, 'Only hits on the chosen number score.'),
    toggle('quickBout', 'One-minute bouts', 'After a minute, finish both visits. Play another pair if tied.'),
    toggle('slapDown', 'Slap-down', 'Below 20 points you slip back two steps instead.'),
  ],
  initOpts: () => ({ reachEdge: true }),
  init(n, opts = {}) {
    const scores = [0, 0];
    return { balance: 0, scores, total: 0, visits: 0, deadline: null,
      ...(opts.teams && { teamScores: scores, contributions: Array(n).fill(0), nextSeat: [opts.teams.indexOf(0), opts.teams.indexOf(1)] }) };
  },
  turnStart(s) { s.total = 0; },
  dart(s, d) {
    // Use the recorded dart times so undo and replay give the same decision.
    if (s.opts.quickBout && s.deadline == null && Number.isFinite(d.ts)) s.deadline = d.ts + 60000;
    if (!s.opts.contested || d.seg === s.opts.contested) s.total += value(d);
    if (s.turn.length < 3) return;
    const p = sideOf(s, s.current), steps = movement(s), slip = steps < 0;
    // Keep each side's rotation even when the last side to throw opens the next bout.
    if (s.nextSeat) s.nextSeat[p] = (s.current + 2) % 4;
    const next = s.nextSeat?.[1 - p] ?? (1 - p);
    if (s.contributions) s.contributions[s.current] += steps;
    s.balance += p ? -steps : steps;
    s.visits++;
    const out = Math.abs(s.balance) >= winningSteps(s);
    const decision = s.deadline != null && d.ts >= s.deadline && s.visits % 2 === 0 && s.balance !== 0;
    let title = slip ? t('Slap-down') : t('Push');
    if (out || decision) {
      const win = s.balance > 0 ? 0 : 1;
      title = out ? t('Ring-out · {name}', { name: sideName(s, win) })
        : t('Time · {name} wins', { name: sideName(s, win) });
      s.deadline = null;
      s.visits = 0;
      const winner = win === p ? s.current : next;
      if (++s.scores[win] > (s.opts.bouts ?? 1) / 2) s.winner = winner;
      else {
        const openingSide = sideOf(s, (s.legsEnded + 1) % 2);
        s.newLeg = { starter: s.nextSeat?.[openingSide] ?? openingSide, winner };
        s.balance = 0;
        s.contributions?.fill(0);
      }
    }
    if (s.nextSeat && !s.newLeg && s.winner == null) s.nextThrower = next;
    recap(s, title, s.total + ' · ' + t('Steps') + ' ' + (steps > 0 ? '+' : '') + steps, out && !slip,
      t('{name} to throw', { name: s.players[s.newLeg?.starter ?? next] }));
    if (s.winner != null) s.recap.next = result(s);
  },
  result, visitFeedback, aim,
  hint: s => s.players[s.current] + ' · ' + aim(s),
  summary(s, i) {
    i = sideOf(s, i);
    const n = Math.max(0, winningSteps(s) + (i ? 1 : -1) * s.balance);
    return { big: s.scores[i], small: tp(n, '{n} step to win', '{n} steps to win') };
  },
  panel(s) {
    const time = s.opts.quickBout && s.winner == null
      ? `<time data-bout-end="${s.deadline ?? ''}">${s.deadline == null ? '1:00' : ''}</time> · ` : '';
    const pct = Math.min(100, Math.max(0, 50 + 50 * s.balance / edge(s)));
    return `<div class="sport-panel sumo-ring"><div><span>−${edge(s)} · ${esc(sideName(s, 0))}</span>
      <strong>${s.balance}</strong><span>${esc(sideName(s, 1))} · +${edge(s)}</span></div>
      <div class="sumo-track"><i style="left:${pct}%"></i></div>
      <small>${time}${tp(s.total, '{n} point', '{n} points')} · ${t('Steps')} ${s.turn.length ? movement(s) : 0}</small></div>`;
  },
  highlights: s => s.opts.contested ? [{ seg: s.opts.contested, tone: 'goal' }] : [],
  bot(s, skill, random) { return throwAt({ seg: s.opts.contested || 20, mult: 3 }, skill.spread, random); },
};
