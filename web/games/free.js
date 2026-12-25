// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { value } from '../board.js';
import { t } from '../i18n.js';

// Free Mode: just throw. Every dart is called out, then the visit's total.
// The score isn't added up from one visit to the next, so there is none to
// reach and no winner: it goes on until the game is quit. Each player's 3-dart
// average over the whole game (misses count) is shown beside their visit line,
// unless summary() is told average: false (the View sheet's toggle).
export default {
  id: 'free',
  kind: 'training',
  name: 'Free Mode',
  blurb: 'Just throw. Each dart is called out, then the total of the three. No running score and no end.',
  options: [],

  init(n) {
    return {
      visit: Array(n).fill(null),  // each player's latest visit total
      points: Array(n).fill(0), thrown: Array(n).fill(0),  // over the whole game, for the average
    };
  },

  dart(s, d) {
    const p = s.current;
    s.visit[p] = (s.turn.length === 1 ? 0 : s.visit[p]) + value(d);
    s.points[p] += value(d);
    s.thrown[p]++;
  },

  summary(s, i, { average = true } = {}) {
    const avg = s.thrown[i] ? (s.points[i] / s.thrown[i] * 3).toFixed(1) : '–';
    const when = s.visit[i] == null ? '' : i === s.current && s.turn.length ? t('this visit') : t('last visit');
    return { big: s.visit[i] ?? '–', small: [when, average ? t('avg {avg}', { avg }) : ''].filter(Boolean).join(' · ') };
  },
};
