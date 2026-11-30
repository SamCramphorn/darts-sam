// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Bullseye. Throw at the bull: 2 points for the inner bull, 1 for the outer
// bull, nothing for anywhere else. Either everyone throws the same number of
// darts and the highest score wins, or players race to a target score.

import { tvCameraForTarget } from '../tv-camera.js';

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
      brief: v => v === 'race' ? 'Target score' : 'Darts limit',
      help: v => v === 'race'
        ? 'Race to reach the target score first (2 points for the bull, 1 for the outer bull).'
        : 'Everyone throws the same number of darts at the bull; the highest score wins.' },
    { key: 'darts', label: 'Darts each', choices: [[30, '30'], [60, '60'], [99, '99']], default: 60,
      brief: (v, o) => o?.mode === 'race' ? '' : `${v} darts`,
      help: (v, o) => o?.mode === 'race'
        ? 'Not used in Target score mode.'
        : `Everyone throws ${v} darts, which is ${v / 3} visits.` },
    { key: 'target', label: 'Target score', choices: [[15, '15'], [25, '25'], [50, '50'], [100, '100']], default: 25,
      brief: (v, o) => o?.mode === 'race' ? `First to ${v}` : '',
      help: (v, o) => o?.mode === 'race'
        ? `First player to reach ${v} points wins.`
        : 'Not used in Darts limit mode.' },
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
    const detail = `Bull ${s.bulls[i]} · 25 ${s.outer[i]}${n ? ` · ${pct(hits, n)}%` : ''}`;
    const progress = modeOf(s) === 'race' ? `of ${goalOf(s)}` : `${n} of ${limitOf(s)} darts`;
    return { big: s.points[i], small: `${detail} · ${progress}` };
  },

  result(s) {
    const w = s.winner, pts = s.points[w], n = s.thrown[w];
    if (modeOf(s) === 'race') {
      return s.players.length > 1
        ? `${s.players[w]} wins, reaching ${pts} in ${n} dart${n === 1 ? '' : 's'}.`
        : `You reached ${pts} in ${n} dart${n === 1 ? '' : 's'}.`;
    }
    return s.players.length > 1
      ? `${s.players[w]} wins with ${pts} points (${s.bulls[w]} bull, ${s.outer[w]} outer).`
      : `You scored ${pts} points (${s.bulls[w]} bull, ${s.outer[w]} outer).`;
  },

  target(s) { return s.winner != null ? null : { seg: 25, mult: 2 }; },

  aim(s) { return s.winner == null ? 'bull' : ''; },

  hint(s) {
    if (s.turnOver || s.winner != null) return '';
    const p = s.current;
    if (modeOf(s) === 'race') {
      const need = Math.max(0, goalOf(s) - s.points[p]);
      return `${need} point${need === 1 ? '' : 's'} to win · Bull 2, outer 1`;
    }
    const left = limitOf(s) - s.thrown[p];
    return `${left} dart${left === 1 ? '' : 's'} left at the bull · Bull 2, outer 1`;
  },

  tvCamera(s) {
    return tvCameraForTarget(this.target(s));
  },
};
