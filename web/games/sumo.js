// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The shared marker moves only after all three darts. Positive steps favour player one.
import { sideName, sideOf } from '../teams.js';
import { value } from '../board.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { advicePrompt, pointsRoute, option, toggle, recap, visitFeedback, esc } from './sports.js';

const edge = s => s.opts.edge ?? 10;
// Saved bouts from before the rule change required crossing the edge.
const winningSteps = s => edge(s) + (s.opts.reachEdge ? 0 : 1);
const stepsLeft = (s, side) => tp(Math.max(0, winningSteps(s) + (side ? 1 : -1) * s.balance),
  '{n} step to win', '{n} steps to win');
const step = s => s.opts.step ?? 20;
const dartPoints = (s, d) => !s.opts.contested || d.seg === s.opts.contested ? value(d) : 0;
const movement = s => s.opts.slapDown && s.total < 20 ? -2 : Math.floor(s.total / step(s));
const deciderTitle = () => t('Torinaoshi · Deciding round');
const target = s => s.opts.contested ? t('Aim at {n}', { n: s.opts.contested }) : t('Score high');
const explanation = s => s.decider ? t('Three darts each. Highest points win.') : t('{n} points per step', { n: step(s) });
const aim = s => target(s) + ' · ' + explanation(s);
const result = s => (s.winner < 0 ? t('Match drawn.') : t('{name} wins!', { name: sideName(s, sideOf(s, s.winner)) }))
  + ' · ' + s.scores.join(' – ');

// Missing limits belong to saved games. Only new matches get the eight-round default.
const limit = s => s.opts.boutRounds ?? 0;
const freshBout = () => ({ balance: 0, total: 0, visits: 0, deadline: null,
  rounds: [], regulation: [0, 0], decider: null, outcome: '' });
const complete = s => s.reviewing || s.winner != null;
const roundNumber = s => complete(s) || s.recapping || s.decider ? s.rounds.length : Math.floor(s.visits / 2) + 1;

function closeBout(s, p, next, difference, reason) {
  const win = difference === 0 ? -1 : difference > 0 ? 0 : 1;
  const winner = win < 0 ? -1 : win === p ? s.current : next;
  if (win >= 0) s.scores[win]++;
  s.outcome = win < 0 ? t('Bout drawn') : t(reason, { name: sideName(s, win) });
  const title = s.outcome;
  // Draws use one of the scheduled bouts. Stop once the lead cannot be caught.
  const remaining = (s.opts.bouts ?? 1) - s.legsEnded - 1;
  const lead = s.scores[0] - s.scores[1];
  if (remaining <= 0 || Math.abs(lead) > remaining) {
    const side = lead > 0 ? 0 : 1;
    s.winner = !lead ? -1 : side === win ? winner : (s.nextSeat?.[side] ?? side);
  } else {
    const openingSide = sideOf(s, (s.legsEnded + 1) % 2);
    s.newLeg = { starter: s.nextSeat?.[openingSide] ?? openingSide, winner, draw: win < 0 };
    // Keep just the finished bout while the engine prepares the next throw.
    const { balance, rounds, regulation, decider, outcome, visits, legsEnded } = s;
    s.lastBout = { balance, rounds, regulation, decider, outcome, visits, legsEnded };
    Object.assign(s, freshBout());
    s.contributions?.fill(0);
  }
  return title;
}

export function boutCard(s, advice) {
  const n = roundNumber(s);
  const count = limit(s) > 0 ? limit(s) : n;
  const first = Math.max(1, count - 11);
  const headings = Array.from({ length: count - first + 1 }, (_, i) => i + first);
  const current = i => i === n && !s.decider && !complete(s);
  const majority = Math.floor((s.opts.bouts ?? 1) / 2) + 1;
  const rows = s.scores.map((wins, side) => {
    const active = !complete(s) && !s.recapping && sideOf(s, s.current) === side;
    const cells = headings.map(i => {
      const steps = s.rounds[i - 1]?.[side];
      return `<td class="${current(i) ? 'current ' : ''}${steps < 0 ? 'slip' : steps ? 'scored' : ''}">${steps ?? ''}</td>`;
    });
    const tally = majority === 1 ? wins : `<span class="bout-wins" role="img" aria-label="${t('Bouts')} · ${wins}">${'<i class="won"></i>'.repeat(wins)}${'<i></i>'.repeat(Math.max(0, majority - wins))}</span>`;
    return `<tr class="side-${side}${s.winner != null && s.winner >= 0 && sideOf(s, s.winner) === side ? ' won' : ''}"><th scope="row">${active ? '▶ ' : ''}${esc(sideName(s, side))}</th>${cells.join('')}<td class="sum">${tally}</td></tr>`;
  });
  return `<div class="sport-table sumo-card"><table><thead><tr><th>${t('Steps')}</th>${headings.map(i =>
    `<th scope="col"${current(i) ? ' class="current"' : ''}>${i}</th>`).join('')}<th>${t('Bouts')}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    ${ring(s, advice)}`;
}

export function boutPosition(s) {
  const time = s.opts.quickBout && !s.decider && !complete(s)
    ? `<time data-bout-end="${s.deadline ?? ''}">${s.deadline == null ? '1:00' : ''}</time> · ` : '';
  return time + esc(position(s));
}

function ring(s, advice) {
  const pct = Math.min(100, Math.max(0, 50 + 50 * s.balance / edge(s)));
  const label = i => esc(sideName(s, i));
  const points = s.decider?.map((v, side) => v ?? (side === sideOf(s, s.current) && s.turn.length ? s.total : '–'));
  const score = points ? `${t('Points')} · ${points.join(' — ')}` : s.balance === 0 ? t('Level score')
    : t('{name} leads by {n}', { name: label(s.balance > 0 ? 0 : 1), n: Math.abs(s.balance) });
  const sideLabel = i => label(i) + (points || complete(s) ? '' : `<small>${stepsLeft(s, i)}</small>`);
  const steps = s.turn.length === 3 ? movement(s) : Math.floor(s.total / step(s));
  const detail = points ? (points[0] === points[1] && complete(s)
    ? t('Total points') + ' · ' + s.regulation.join(' — ') : '')
    : complete(s) || !s.turn.length ? '' : [t('This visit'), tp(s.total, '{n} point', '{n} points'), tp(steps, '{n} step', '{n} steps')].join(' · ');
  const action = complete(s) ? s.outcome : s.players[s.current] + ' · ' + target(s);
  return `<div class="sumo-ring">
    <div class="sumo-sides"><span>${sideLabel(0)}</span><strong>${score}</strong><span>${sideLabel(1)}</span></div>
    ${points ? '' : `<div class="sumo-track"><i style="left:${pct}%"></i></div>`}
    ${detail ? `<small>${detail}</small>` : ''}
    ${advice || s.recapping ? '' : '<div class="sport-action">' + esc(action) + '</div>'}
    ${advice || complete(s) || s.recapping ? '' : `<small>${esc(explanation(s))}</small>`}
    ${s.reviewing ? `<small>${esc(t('{name} to throw', { name: s.players[s.current] }))}</small>` : ''}
  </div>`;
}

function position(s) {
  if (s.decider) return deciderTitle();
  const n = roundNumber(s);
  if (limit(s) === n && !complete(s)) return t('Final round') + ' · ' + n + '/' + n;
  return t('Round {n}', { n }) + (limit(s) > 0 ? ' / ' + limit(s) : '');
}

export default {
  id: 'sumo', name: 'Sumo / Oshidashi', kind: 'match', collection: 'world-of-sports',
  minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Score as much as you can to push your opponent out of the ring. On their turn they can push you back.',
  intro: [
    'This darts take on Japanese sumo turns three throws into one shove. Push your rival out of the ring, the dohyō, to win by oshidashi.',
    'Start in the centre. Every {step} points in three darts pushes the marker one step. Your opponent can push it back. Reach their edge, {edge} steps from the centre, to win.',
  ],
  introValues: o => ({ step: o.step ?? 20, edge: o.edge ?? 10 }),
  options: [
    option('bouts', 'Best of', [1, 3, 5], 1, 'Alternate the opening player each bout.', false),
    option('edge', 'Ring edge', [5, 10], 10, 'Choose five for a shorter bout.'),
    option('step', 'Points per step', [10, 20, 30], 20, 'Only complete steps count each turn. At 20 points per step, 59 points moves two steps. Leftover points expire.'),
    option('contested', 'Contested number', [[0, 'Any'], 18, 19, 20], 0, 'Only hits on the chosen number score.'),
    option('boutRounds', 'Bout length', [[4, '4 rounds'], [8, '8 rounds'], [12, '12 rounds'], [-1, 'One-minute bouts'], [0, 'Unlimited']], 8,
      'One visit each per round. At the limit, the side ahead wins. If level, play one deciding round.', false),
    toggle('slapDown', 'Slap-down', 'Below 20 points you slip back two steps instead.'),
  ],
  initOpts(opts = {}) {
    const boutRounds = opts.boutRounds ?? (opts.quickBout ? -1 : 8);
    return { reachEdge: true, boutRounds, quickBout: boutRounds === -1 };
  },
  init(n, opts = {}, pauses = []) {
    const scores = [0, 0];
    return { ...freshBout(), scores, pauses,
      ...(opts.teams && { teamScores: scores, contributions: Array(n).fill(0), nextSeat: [opts.teams.indexOf(0), opts.teams.indexOf(1)] }) };
  },
  landingState(s, d) { return { total: s.total + dartPoints(s, d) }; },
  turnStart(s) { s.total = 0; },
  dart(s, d) {
    // Use the recorded dart times so undo and replay give the same decision.
    if (s.opts.quickBout && !s.decider && s.deadline == null && Number.isFinite(d.ts)) {
      s.deadline = d.ts + 60000;
      // Replay the original wall-clock timestamps, excluding pauses within this bout.
      for (const [from, to] of s.pauses) {
        if (from >= s.deadline) break;
        if (to > d.ts) s.deadline += to - Math.max(from, d.ts);
      }
    }
    s.total += dartPoints(s, d);
    if (s.turn.length < 3) return;
    const p = sideOf(s, s.current);
    // Keep each side's rotation even when the last side to throw opens the next bout.
    if (s.nextSeat) s.nextSeat[p] = (s.current + 2) % 4;
    const next = s.nextSeat?.[1 - p] ?? (1 - p);
    const total = s.total;
    const steps = s.decider ? 0 : movement(s);
    let title, detail;
    if (s.decider) {
      // Only qualifying points count here. No rounding or slap-downs.
      s.decider[p] = total;
      title = deciderTitle();
      detail = tp(total, '{n} point', '{n} points');
      if (s.decider[1 - p] != null) {
        const diff = s.decider[0] - s.decider[1];
        title = closeBout(s, p, next, diff || s.regulation[0] - s.regulation[1],
          diff ? 'Deciding round · {name} wins' : 'Total points · {name} wins');
      }
    } else {
      if (s.contributions) s.contributions[s.current] += steps;
      if (s.visits % 2 === 0) s.rounds.push([null, null]);
      s.rounds.at(-1)[p] = steps;
      s.regulation[p] += total;
      s.balance += p ? -steps : steps;
      s.visits++;
      const out = Math.abs(s.balance) >= winningSteps(s);
      const timed = s.deadline != null && d.ts >= s.deadline;
      const last = s.visits % 2 === 0 && (timed || s.visits === 2 * limit(s));
      title = steps < 0 ? t('Slap-down') : t('Push');
      detail = total + ' · ' + t('Steps') + ' ' + (steps > 0 ? '+' : '') + steps;
      if (out || (last && s.balance)) {
        title = closeBout(s, p, next, s.balance, out ? 'Ring-out · {name}'
          : timed ? 'Time · {name} wins' : 'Ahead on steps · {name} wins');
      } else if (last && s.opts.boutRounds != null) {
        s.decider = [null, null];
        s.deadline = null;
        title = deciderTitle();
        detail = t('Three darts each. Highest points win.');
      }
    }
    if (s.nextSeat && !s.newLeg && s.winner == null) s.nextThrower = next;
    recap(s, title, detail, !!s.outcome && steps > 0,
      t('{name} to throw', { name: s.players[s.newLeg?.starter ?? next] }));
    if (s.winner != null) s.recap.next = result(s);
  },
  reviewBout(s) {
    if (!s.lastBout || s.visits || !s.lastVisit || s.winner != null) return null;
    return { ...s, ...s.lastBout, reviewing: true };
  },
  nextLabel: s => t('Start bout {n}', { n: s.legsEnded + 1 }),
  result, visitFeedback, aim,
  shotLabel(s, d) {
    return tp(dartPoints(s, d), '{n} point', '{n} points');
  },
  landingState(before, dart, after) {
    return { total: before.total + dartPoints(before, dart), lastVisitFeedback: after.recap };
  },
  shotPrompt(s, { advice } = {}) {
    return advice ? advicePrompt(advice) : { headline: target(s), note: explanation(s) };
  },
  prompt(s) {
    return { action: s.players[s.current] + ' · ' + target(s), note: explanation(s) };
  },

  advice(s, darts) {
    const p = sideOf(s, s.current);
    const suggest = (key, n, action) => {
      const route = pointsRoute(n, darts, s.opts.contested || 20);
      return route && { key, action, route };
    };
    if (s.decider) {
      if (s.decider[1 - p] == null) return null;
      const n = s.decider[1 - p] + Number(s.regulation[p] <= s.regulation[1 - p]) - s.total;
      return suggest('bout', n, t('Score {n}+ to win bout', { n }));
    }
    const lead = p ? -s.balance : s.balance;
    const remaining = steps => Math.max(s.opts.slapDown ? 20 : 0, steps * step(s)) - s.total;
    const last = s.visits + 1 === 2 * limit(s);
    if (last) {
      const n = remaining(1 - lead);
      const win = suggest('bout', n, t('Score {n}+ to win bout', { n }));
      if (win || n <= 0) return win;
      const tie = remaining(-lead);
      return suggest('level', tie, t('Score {n} to level', { n: tie }));
    }
    const n = remaining(winningSteps(s) - lead);
    if (n <= 0) return null;
    const out = suggest('out', n, t('Score {n}+ for ring-out', { n }));
    if (out) return out;
    if (s.opts.slapDown && s.total < 20 && darts === 1)
      return suggest('slip', 20 - s.total, t('Score {n}+ to avoid slipping', { n: 20 - s.total }));
    if (!s.turn.length) return null;
    const more = remaining(Math.floor(s.total / step(s)) + 1);
    return suggest('step', more, t('Score {n}+ for next step', { n: more }));
  },
  summary(s, i) {
    i = sideOf(s, i);
    if (s.decider || s.winner != null) return { big: s.scores[i], small: t('Points') + ' · ' + (s.decider ? s.decider[i] ?? '–' : s.regulation[i]) };
    return { big: s.scores[i], small: stepsLeft(s, i) };
  },
  highlights: s => s.opts.contested ? [{ seg: s.opts.contested, tone: 'goal' }] : [],
  bot(s, skill, random) { return throwAt({ seg: s.opts.contested || 20, mult: 3 }, skill.spread, random); },
};
