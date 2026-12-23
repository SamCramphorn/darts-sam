// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Keep the stones on the ice until both players have thrown. Rings decide distance.
import { sideOf, sideName } from '../teams.js';
import { half } from '../board.js';
import { throwAt } from '../bot.js';
import { t } from '../i18n.js';
import { option, toggle, finish, recap, result, visitFeedback, scorecard } from './sports.js';

function rank(d) {
  if (!d.mult) return 0;
  if (d.seg === 25) return 2 + d.mult;
  if (d.mult === 3) return 1;
  return d.mult === 1 && half(d) !== 'out' ? 2 : 0;
}

const aim = s => t('End {n} · Aim at the bull', { n: s.end });
const names = ['–', 'T', 'S', '25', '50'];

export default {
  id: 'curling', name: 'Curling', kind: 'match', collection: 'world-of-sports',
  minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Get closer to the bull than your opponent. Each dart is a stone. Only one side can score each round.',
  options: [
    option('ends', 'Ends', [4, 8, 10], 8, 'Each round is called an end. Everyone throws three darts per end.', false),
    toggle('hammer', 'Hammer advantage', 'Throwing last lets you respond. Give the last throw next round to the side that did not score. A tie keeps the order.'),
    toggle('takeout', 'Takeout shot', 'Hit the same number and ring to remove one opposing stone. Either bull counts as its own ring.'),
  ],
  init(n, opts = {}) {
    const scores = [0, 0];
    return { end: 1, lead: 0, stones: [[], []], scores,
      ...(opts.teams && { teamScores: scores, contributions: Array(n).fill(0) }) };
  },
  turnStart(s) {
    s.round = s.end;  // Both visits belong to one end, even when player two leads.
    if (s.current === s.lead) s.stones = [[], []];
  },
  dart(s, d) {
    const p = sideOf(s, s.current), other = s.stones[1 - p], r = rank(d);
    const hit = other.findIndex(a => a.rank === r && a.seg === d.seg);
    if (s.opts.takeout && r && hit >= 0) other[hit].rank = 0;
    s.stones[p].push({ rank: r, seg: d.seg, player: s.current });
    if (s.turn.length < 3) return;
    const count = s.stones[0].length + s.stones[1].length;
    if (count < 3 * s.players.length) {
      s.nextThrower = (s.current + 1) % s.players.length;
      recap(s, t('In the house'), s.stones[p].slice(-3).filter(a => a.rank).length + ' / 3', false, t('{name} to throw', { name: s.players[s.nextThrower] }));
      return;
    }
    const best = s.stones.map(row => Math.max(...row.map(a => a.rank)));
    const win = best[0] > best[1] ? 0 : 1;
    const points = s.stones[win].filter(a => a.rank > best[1 - win]).length;
    if (s.opts.teams) {
      for (const stone of s.stones[win]) if (stone.rank > best[1 - win]) s.contributions[stone.player]++;
    }
    s.scores[win] += points;
    const title = points ? t('{name} +{n}', { name: sideName(s, win), n: points }) : t('Blank end');
    if (s.end === (s.opts.ends ?? 8)) finish(s);
    else {
      s.end++;
      if (s.opts.hammer && points) s.lead = s.opts.teams ? s.opts.teams.indexOf(win) : win;
      s.nextThrower = s.lead;
    }
    recap(s, title, s.scores.join(' – '), points === 3, t('{name} to throw', { name: s.players[s.lead] }));
  },
  result, visitFeedback, aim, hint: s => s.players[s.current] + ' · ' + aim(s),
  summary: (s, i) => ({ big: s.scores[sideOf(s, i)], small: i === s.lead ? t('First') : t('Last') }),
  panel: s => scorecard(s, s.opts.teams ? [1, 2, 3, 4, 5, 6] : [1, 2, 3], s.stones.map(row => row.map(a =>
    names[a.rank] + (a.rank === 1 || a.rank === 2 ? a.seg : '')))),
  highlights: () => [{ seg: 25, tone: 'goal' }],
  bot(s, skill, random) { return throwAt({ seg: 25, mult: 2 }, skill.finish, random); },
};
