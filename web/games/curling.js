// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Keep the stones on the ice until both players have thrown. Rings decide distance.
import { sideOf, sideName } from '../teams.js';
import { half } from '../board.js';
import { throwAt } from '../bot.js';
import { t } from '../i18n.js';
import { option, toggle, finish, recap, result, visitFeedback, esc } from './sports.js';

function rank(d) {
  if (!d.mult) return 0;
  if (d.seg === 25) return 2 + d.mult;
  if (d.mult === 3) return 1;
  return d.mult === 1 && half(d) !== 'out' ? 2 : 0;
}

const aim = s => t('End {n} · Aim at the bull', { n: s.end });
// Use the same strictly-closer test for live positions and the final score.
function standing(stones) {
  const best = stones.map(row => Math.max(0, ...row.map(a => a.rank)));
  const win = best[0] > best[1] ? 0 : 1;
  const counting = stones[win].filter(a => a.rank > best[1 - win]);
  return { win, counting, points: counting.length, empty: !best[0] && !best[1] };
}

const lastSeat = s => (s.lead + s.players.length - 1) % s.players.length;
const hammerLabel = s => t('Hammer · {name} throws last', { name: s.players[lastSeat(s)] });

// Only settled ends count towards the total. A plus sign marks a live lead.
export function endCard(s) {
  const live = !s.reviewing && s.winner == null && !s.endScores[s.end - 1] ? standing(s.stones) : null;
  const ends = Array.from({ length: s.opts.ends ?? 8 }, (_, i) => i + 1);
  const rows = s.scores.map((total, side) => {
    const cells = ends.map(n => {
      const points = s.endScores[n - 1]?.[side];
      const current = n === s.end && s.winner == null;
      if (current && live?.points && live.win === side) {
        const label = t('{name} holding {n}', { name: sideName(s, side), n: live.points });
        return `<td class="current holding" aria-label="${esc(label)}">+${live.points}</td>`;
      }
      return `<td class="${current ? 'current ' : ''}${points ? 'scored' : ''}">${points ?? ''}</td>`;
    });
    const active = !s.reviewing && s.winner == null && sideOf(s, s.current) === side;
    const hammer = live && s.opts.hammer && sideOf(s, lastSeat(s)) === side
      ? ` <svg class="curl-hammer" viewBox="0 0 20 20" role="img"><title>${esc(hammerLabel(s))}</title><path fill="currentColor" d="M1 5L6 1L17 12L13 16L9 12L3 19L0 16L7 9Z"/></svg>` : '';
    return `<tr class="side-${side}${s.winner != null && s.winner >= 0 && sideOf(s, s.winner) === side ? ' won' : ''}"><th scope="row">${active ? '▶ ' : ''}${esc(sideName(s, side))}${hammer}</th>${cells.join('')}<td class="sum">${total}</td></tr>`;
  });
  return `<div class="sport-table curl-card"><table>
    <thead><tr><th>${t('Ends')}</th>${ends.map(n =>
      `<th scope="col"${n === s.end && s.winner == null ? ' class="current"' : ''}>${n}</th>`).join('')}<th>${t('Total')}</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`;
}

function panel(s) {
  const hammer = s.opts.hammer && s.winner == null
    ? (s.reviewing ? t('Next end') + ' · ' : '') + hammerLabel(s) : '';
  return house(s) + (hammer ? `<div class="curl-order">${esc(hammer)}</div>` : '');
}

function house(s) {
  const { win, counting, points, empty } = standing(s.stones);
  const complete = s.reviewing || s.winner != null;
  const status = points ? t(!complete ? '{name} holding {n}' : '{name} +{n}', { name: sideName(s, win), n: points })
    : (complete ? t('Blank end') + ' · ' : '') + (empty ? t('No stones in play') : t('Tied closest · no points'));
  const rings = ['#225782', '#e6edf2', '#b7434e', '#f7fafb'].map((fill, i) =>
    `<circle r="${94 - 20 * i}" fill="${fill}"/>`).join('');
  // Equal ranks share a radius. Six stones fit in each side’s semicircle,
  // even on the button. Angles only separate stones, never decide a tie.
  const marks = [];
  const rows = s.stones.map((row, side) => {
    const labels = Array.from({ length: s.opts.teams ? 6 : 3 }, (_, i) => {
      const stone = row[i];
      if (!stone) return '<span>·</span>';
      const { rank, seg } = stone;
      if (!rank) return stone.removed ? '<s>' + stone.removed + '</s>' : '<span>–</span>';
      const peers = row.filter(a => a.rank === rank);
      const angle = Math.PI * (side + (peers.indexOf(stone) + .5) / peers.length);
      const radius = 24 + 20 * (4 - rank);
      const counts = counting.includes(stone);
      marks.push(`<g class="side-${side}" transform="translate(${(radius * Math.cos(angle)).toFixed(2)} ${(radius * Math.sin(angle)).toFixed(2)})">
        <circle r="6" opacity="${points && !counts ? .55 : 1}" fill="var(--team)" stroke="#12202a" stroke-width="2"/>
        ${counts ? '<circle r="8" fill="none" stroke="white" stroke-width="2"/>' : ''}
      </g>`);
      const label = stoneLabel(rank, seg);
      return counts ? '<b>' + label + '</b>' : '<span>' + label + '</span>';
    });
    return `<div class="side-${side}"><strong>${esc(sideName(s, side))}</strong>
      <div class="curl-stones">${labels.join('')}</div></div>`;
  });
  return `<div class="sport-panel curl-house">
    <svg viewBox="-96 -96 192 192" aria-hidden="true">${rings}<circle r="4" fill="#344759"/>${marks.join('')}</svg>
    <div><strong class="curl-status" role="status">${esc(status)}</strong>${complete && points ? `<small>${t('Only the outlined stones score.')}</small>` : ''}${rows.join('')}</div>
  </div>`;
}

const stoneLabel = (rank, seg) => rank === 4 ? '50' : rank === 3 ? '25' : (rank === 2 ? 'S' : 'T') + seg;

export default {
  id: 'curling', name: 'Curling', kind: 'match', collection: 'world-of-sports',
  minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Get closer to the bull than your opponent. Each dart is a stone. Only one side can score each round.',
  intro: [
    'In this darts version of Scotland’s ice sport, the rings around the bull form the house. At its centre sits the button, your bullseye.',
    'Each dart is a stone. If two of yours are closer than your opponent’s best, you score two. One well-placed reply can wipe out both points.',
  ],
  options: [
    option('ends', 'Ends', [4, 8, 10], 8, 'Each round is called an end. Everyone throws three darts per end.', false),
    toggle('hammer', 'Hammer advantage', 'Throwing last lets you respond. Give the last throw next round to the side that did not score. A tie keeps the order.'),
    toggle('takeout', 'Takeout shot', 'Hit the same number and ring to remove one opposing stone. Either bull counts as its own ring.'),
  ],
  init(n, opts = {}) {
    const scores = [0, 0];
    return { end: 1, lead: 0, endScores: [], stones: [[], []], scores,
      ...(opts.teams && { teamScores: scores, contributions: Array(n).fill(0) }) };
  },
  turnStart(s) {
    s.round = s.end;  // Both visits belong to one end, even when player two leads.
    if (s.current === s.lead) s.stones = [[], []];
  },
  dart(s, d) {
    const p = sideOf(s, s.current), other = s.stones[1 - p], r = rank(d);
    const hit = other.findIndex(a => a.rank === r && a.seg === d.seg);
    if (s.opts.takeout && r && hit >= 0) {
      other[hit].removed = stoneLabel(r, d.seg);
      other[hit].rank = 0;
    }
    s.stones[p].push({ rank: r, seg: d.seg, player: s.current });
    if (s.turn.length < 3) return;
    const count = s.stones[0].length + s.stones[1].length;
    if (count < 3 * s.players.length) {
      s.nextThrower = (s.current + 1) % s.players.length;
      recap(s, t('In the house'), s.stones[p].slice(-3).filter(a => a.rank).length + ' / 3', false, t('{name} to throw', { name: s.players[s.nextThrower] }));
      return;
    }
    const { win, counting, points } = standing(s.stones);
    if (s.opts.teams) {
      for (const stone of counting) s.contributions[stone.player]++;
    }
    s.scores[win] += points;
    s.endScores.push(win === 0 ? [points, 0] : [0, points]);
    // turnStart replaces the rows, so the finished house survives the change of lead.
    s.lastHouse = s.stones;
    const title = points ? t('{name} +{n}', { name: sideName(s, win), n: points }) : t('Blank end');
    if (s.end === (s.opts.ends ?? 8)) finish(s);
    else {
      s.end++;
      if (s.opts.hammer && points) s.lead = s.opts.teams ? s.opts.teams.indexOf(win) : win;
      s.nextThrower = s.lead;
    }
    recap(s, title, s.scores.join(' – '), points === 3, t('{name} to throw', { name: s.players[s.lead] }));
  },
  landingState(before, dart, after) {
    return { stones: before.end === after.end ? after.stones : after.lastHouse, lastVisitFeedback: after.recap };
  },
  shotLabel(s, dart) {
    return t(['Out', 'Treble', 'Inner single', 'Outer bull', 'Inner bull'][rank(dart)]);
  },
  shotPrompt(s, { advice } = {}) {
    const count = s.turn.filter(dart => rank(dart) > 0).length;
    return { headline: advice?.headline || t('Hit the bull'),
      note: [advice?.action, s.turn.length && t('In the house') + ' · ' + count + ' / 3'].filter(Boolean).join(' · ') };
  },
  advice(s) {
    const other = s.stones[1 - sideOf(s, s.current)];
    const best = Math.max(0, ...other.map(stone => stone.rank));
    if (!best) return null;
    if (best === 4) {
      if (s.opts.takeout) return { key: 'takeout', targetFirst: true, action: t('Remove an opposing stone'),
        route: [{ seg: 25, mult: 2 }] };
      if (!standing(s.stones).points) return null;
      return { key: 'tie', targetFirst: true, action: t('Match their closest stone'), route: [{ seg: 25, mult: 2 }] };
    }
    return { key: 'closer', targetFirst: true, action: t('Beat their closest stone'),
      route: [{ seg: 25, mult: best === 3 ? 2 : 1 }] };
  },
  result, visitFeedback, aim, hint: s => s.players[s.current] + ' · ' + t('Hit the bull'),
  summary: (s, i) => ({ big: s.scores[sideOf(s, i)], small: i === s.lead ? t('First') : t('Last') }),
  panel,
  highlights: () => [{ seg: 25, tone: 'goal' }],
  bot(s, skill, random) { return throwAt({ seg: 25, mult: 2 }, skill.finish, random); },
};
