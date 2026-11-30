// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Bullseye. Throw at the bull: 2 points for the inner bull, 1 for the outer
// bull, nothing for anywhere else. Either everyone throws the same number of
// darts and the highest score wins, or players race to a target score.

import { tvCameraForTarget } from '../tv-camera.js';
import { t, tp } from '../i18n.js';

const modeOf = s => (s.opts.mode === 'race' ? 'race' : 'darts');
const limitOf = s => s.opts.darts ?? 60;
const goalOf = s => s.opts.target ?? 25;
const pct = (n, of) => (of ? Math.round(n / of * 100) : 0);

function finishDarts(s) {
  // Higher points wins; tie-breaker: more inner bulls.
  const key = i => s.points[i] * 1e4 + s.bulls[i];
  let w = 0;
  for (let i = 1; i < s.players.length; i++) if (key(i) > key(w)) w = i;
  s.winner = w;
}

export default {
  id: 'bullseye',
  kind: 'training',
  name: 'Bullseye',
  blurb: '2 points for the bull, 1 for the outer bull. Play for a set number of darts or race to a target score.',
  showTotal: false,  // non-bull darts score 0 while the board value is 25/50
  options: [
    { key: 'mode', label: 'Goal', choices: [['darts', 'Darts limit'], ['race', 'Target score']], default: 'darts',
      brief: v => v === 'race' ? t('Target score') : t('Darts limit'),
      help: v => v === 'race'
        ? t('Race to reach the target score first (2 points for the bull, 1 for the outer bull).')
        : t('Everyone throws the same number of darts at the bull; the highest score wins.') },
    { key: 'darts', label: 'Darts each', choices: [[30, '30'], [60, '60'], [99, '99']], default: 60,
      brief: (v, o) => o?.mode === 'race' ? '' : t('{n} darts', { n: v }),
      help: (v, o) => o?.mode === 'race'
        ? t('Not used in Target score mode.')
        : t('Everyone throws {n} darts, which is {visits} visits.', { n: v, visits: v / 3 }) },
    { key: 'target', label: 'Target score', choices: [[15, '15'], [25, '25'], [50, '50'], [100, '100']], default: 25,
      brief: (v, o) => o?.mode === 'race' ? t('First to {n}', { n: v }) : '',
      help: (v, o) => o?.mode === 'race'
        ? t('First player to reach {n} points wins.', { n: v })
        : t('Not used in Darts limit mode.') },
  ],

  init(n) {
    return {
      points: Array(n).fill(0),
      bulls: Array(n).fill(0),
      outer: Array(n).fill(0),
      thrown: Array(n).fill(0),
    };
  },

  dart(s, d) {
    const p = s.current;
    s.thrown[p]++;
    if (d.seg === 25 && d.mult === 2) {
      s.bulls[p]++;
      s.points[p] += 2;
    } else if (d.seg === 25 && d.mult === 1) {
      s.outer[p]++;
      s.points[p] += 1;
    }
    if (modeOf(s) === 'race') {
      if (s.points[p] >= goalOf(s)) s.winner = p;
      return;
    }
    if (p === s.players.length - 1 && s.thrown[p] >= limitOf(s)) finishDarts(s);
  },

  summary(s, i) {
    const n = s.thrown[i], hits = s.bulls[i] + s.outer[i];
    const detail = `${t('Bull')} ${s.bulls[i]} · 25 ${s.outer[i]}${n ? ` · ${pct(hits, n)}%` : ''}`;
    const progress = modeOf(s) === 'race' ? t('of {n}', { n: goalOf(s) }) : t('{n} of {total} darts', { n, total: limitOf(s) });
    return { big: s.points[i], small: `${detail} · ${progress}` };
  },

  result(s) {
    const w = s.winner, pts = s.points[w], n = s.thrown[w];
    if (modeOf(s) === 'race') {
      return s.players.length > 1
        ? t('{name} wins, reaching {pts} in {darts}.', { name: s.players[w], pts, darts: tp(n, '{n} dart', '{n} darts') })
        : t('You reached {pts} in {darts}.', { pts, darts: tp(n, '{n} dart', '{n} darts') });
    }
    return s.players.length > 1
      ? t('{name} wins with {pts} points ({bulls} bull, {outer} outer).', { name: s.players[w], pts, bulls: s.bulls[w], outer: s.outer[w] })
      : t('You scored {pts} points ({bulls} bull, {outer} outer).', { pts, bulls: s.bulls[w], outer: s.outer[w] });
  },

  target(s) { return s.winner != null ? null : { seg: 25, mult: 2 }; },

  aim(s) { return s.winner == null ? t('bull') : ''; },

  hint(s) {
    if (s.turnOver || s.winner != null) return '';
    const p = s.current;
    if (modeOf(s) === 'race') {
      const need = Math.max(0, goalOf(s) - s.points[p]);
      return `${tp(need, '{n} point', '{n} points')} ${t('to win')} · ${t('Bull 2, outer 1')}`;
    }
    const left = limitOf(s) - s.thrown[p];
    return `${tp(left, '{n} dart', '{n} darts')} ${t('left at the bull')} · ${t('Bull 2, outer 1')}`;
  },

  tvCamera(s) {
    return tvCameraForTarget(this.target(s));
  },
};
