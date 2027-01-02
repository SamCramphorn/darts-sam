// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { SEGMENTS } from '../board.js';
import { tvCameraForTarget } from '../tv-camera.js';
import { t, tp } from '../i18n.js';

const NUMERIC_SEQ = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];
const SPATIAL_SEQ = [...SEGMENTS, 25];
const seqFor = opts => (opts?.order === 'spatial' ? SPATIAL_SEQ : NUMERIC_SEQ);

const name = tgt => (tgt === 25 ? t('Bull') : String(tgt));
const RING = { double: 2, treble: 3 };
// What to aim at: with Round the World the ring too ("Double 5"); the bull is the bull.
const aimAt = (s, tgt) => (tgt === 25 || !RING[s.opts.hit] ? name(tgt) : t(s.opts.hit === 'double' ? 'Double {n}' : 'Treble {n}', { n: tgt }));

export default {
  id: 'clock',
  kind: 'training',
  name: 'Around the Clock',
  blurb: 'Hit 1 through 20 in order, then the bull. First to finish wins. Choose doubles only or trebles only for Round the World.',
  showTotal: false,  // the three-dart sum means nothing in this game
  options: [
    { key: 'skip', label: 'Doubles & trebles', choices: [['no', 'Count as one'], ['yes', 'Jump ahead 2 / 3']], default: 'no', brief: (v, o) => o?.hit === 'double' || o?.hit === 'treble' ? '' : v === 'yes' ? t('Doubles & trebles jump ahead') : t('Doubles & trebles count as one'),
      help: (v, o) => o?.hit === 'double' || o?.hit === 'treble' ? t('Makes no difference with {ring}s only: every hit moves you on one number.', { ring: t(o.hit) })
        : v === 'yes' ? t('A double moves you on two numbers and a treble three. Jump past 20 and you go straight to the bull.')
        : t('A double or a treble moves you on one number, the same as a single.') },
    { key: 'hit', label: 'What counts', choices: [['any', 'Any part'], ['double', 'Doubles only'], ['treble', 'Trebles only']], default: 'any', brief: v => v === 'double' ? t('Doubles only') : v === 'treble' ? t('Trebles only') : '',
      help: v => v === 'any' ? t('Any part of the number counts: single, double or treble.')
        : t('Only the {ring} of each number counts, from 1 to 20. Any part of the bull finishes.', { ring: t(v) }) },
    { key: 'order', label: 'Order', choices: [['numeric', '1 to 20'], ['spatial', 'Clockwise']], default: 'numeric',
      brief: v => v === 'spatial' ? t('Clockwise') : '',
      help: v => v === 'spatial'
        ? t('Work clockwise around the board from 20 (20, 1, 18, 4, …, 5), then finish on the bull.')
        : t('Hit the numbers in numerical order from 1 through 20, then the bull.') },
  ],

  init(n, opts) {
    const seq = seqFor(opts);
    return { idx: Array(n).fill(0), target: Array(n).fill(seq[0]), hits: Array(n).fill(0), thrown: Array(n).fill(0) };
  },

  dart(s, d) {
    const p = s.current;
    s.thrown[p]++;
    if (!d.mult || d.seg !== s.target[p]) return;
    // Round the World: on 1-20 only the chosen ring counts (the final bull takes any part).
    const hit = s.opts.hit || 'any';
    if (d.seg !== 25 && hit !== 'any' && d.mult !== (hit === 'double' ? 2 : 3)) return;
    s.hits[p]++;
    if (d.seg === 25) { s.winner = p; return; }
    const seq = seqFor(s.opts);
    const step = hit === 'any' && s.opts.skip === 'yes' ? d.mult : 1;
    s.idx[p] = Math.min(20, s.idx[p] + step);
    s.target[p] = seq[s.idx[p]];
  },

  summary(s, i) {
    const n = s.thrown[i];
    const rate = n ? t('{pct}% hit', { pct: Math.round(s.hits[i] / n * 100) }) : '';
    const small = rate ? `${rate} · ${tp(n, '{n} dart', '{n} darts')}` : '';
    return { big: s.winner === i ? '✓' : s.target[i] !== 25 && RING[s.opts.hit] ? `${s.opts.hit === 'double' ? 'D' : 'T'}${s.target[i]}` : name(s.target[i]), small, detail: rate };
  },

  // The number needed, as the caller says it at the start of each visit and
  // after each hit.
  aim(s) { return s.winner == null ? aimAt(s, s.target[s.current]) : ''; },

  hint(s) { return s.turnOver ? '' : t('Aim for {target}', { target: aimAt(s, s.target[s.current]) }); },

  // Round the World lights the ring to hit; any part of the number lights nothing extra.
  target(s) {
    const t = s.target[s.current], m = RING[s.opts.hit];
    if (s.winner != null || !m) return null;
    return t === 25 ? { seg: 25, mult: 1 } : { seg: t, mult: m };
  },

  tvCamera(s) {
    if (s.winner != null) return tvCameraForTarget(null);
    const t = s.target[s.current], m = RING[s.opts.hit] ?? 1;
    return tvCameraForTarget(t === 25 ? { seg: 25, mult: 2 } : { seg: t, mult: m }, { finishing: t === 25 });
  },
};
