// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Bermuda. Thirteen rounds, each with its own target: 12, 13, 14, any double,
// 15, 16, 17, any treble, 18, 19, 20, the outer bull, then the bull. Every dart
// that hits the target adds what it scores; a visit with no hit at all halves
// your total (rounded down). Everyone keeps their own total, and the highest
// total after the last round wins.

import { value } from '../board.js';
import { tvCameraForTarget } from '../tv-camera.js';
import { t } from '../i18n.js';

export const ROUNDS = [12, 13, 14, 'D', 15, 16, 17, 'T', 18, 19, 20, 25, 50];

const hits = (t, d) =>
  t === 'D' ? d.mult === 2
  : t === 'T' ? d.mult === 3
  : t === 50 ? d.seg === 25 && d.mult === 2
  : d.seg === t;  // a number, or 25 for the outer or the bull

const said = tgt => (tgt === 'D' ? t('Any double') : tgt === 'T' ? t('Any treble') : tgt === 25 ? t('Outer bull') : tgt === 50 ? t('Bull') : String(tgt));
const shown = tgt => (tgt === 'D' ? t('Dbl') : tgt === 'T' ? t('Trb') : tgt === 25 ? t('Outer') : tgt === 50 ? t('Bull') : String(tgt));

function finish(s) {
  const best = Math.max(...s.total);
  s.winner = s.total.indexOf(best);
}

export default {
  id: 'bermuda',
  kind: 'training',
  name: 'Bermuda',
  blurb: 'Thirteen rounds, a new target each: 12 to 14, any double, 15 to 17, any treble, 18 to 20, then the bull. Hit it and score; a visit with no hit halves your total.',
  showTotal: false,  // the three-dart sum includes darts that did not score
  options: [],

  init(n) { return { total: Array(n).fill(0), halved: Array(n).fill(0), cut: Array(n).fill(false) }; },

  turnStart(s) { if (s.round > ROUNDS.length) finish(s); },

  dart(s, d) {
    const p = s.current, t = ROUNDS[s.round - 1];
    if (hits(t, d)) s.total[p] += value(d);
    if (s.turn.length < 3) return;
    // The third dart ends the visit ("Next" fills in the misses first).
    s.cut[p] = !s.turn.some(x => hits(t, x)) && s.total[p] > 0;  // (nothing has no half)
    if (!s.turn.some(x => hits(t, x))) {
      s.total[p] = Math.floor(s.total[p] / 2);
      s.halved[p]++;
    }
    if (s.round === ROUNDS.length && p === s.players.length - 1) finish(s);
  },

  summary(s, i) {
    return { big: s.total[i], small: t('round {r}/{n}', { r: Math.min(s.round, ROUNDS.length), n: ROUNDS.length }) };
  },

  // On a phone, beside the darts of player i's last visit: what it did to their total.
  visitMark(s, i) { return s.cut[i] ? '÷2' : ''; },

  // On a phone: what the thrower needs of the table on one line, the most needed first (it is cut at its end), and less
  // of it for who waits. The table itself is behind the ⋯ button there.
  phone(s, i) {
    const { small } = this.summary(s, i);
    return i === s.current && s.winner == null ? `${t('Aim for {target}', { target: said(ROUNDS[s.round - 1]).toLowerCase() })} · ${small}` : small;
  },

  result(s) {
    const w = s.winner;
    return s.players.length > 1 ? t('{name} wins with {score}.', { name: s.players[w], score: s.total[w] }) : t('You finished on {score}.', { score: s.total[w] });
  },

  // The bed to light up: the number or the bull. Doubles and trebles can be anywhere.
  target(s) {
    if (s.winner != null) return null;
    const t = ROUNDS[s.round - 1];
    if (t === 'D' || t === 'T') return null;
    return t === 25 ? { seg: 25, mult: 1 } : t === 50 ? { seg: 25, mult: 2 } : { seg: t, mult: 1 };
  },

  aim(s) { return s.winner == null ? said(ROUNDS[s.round - 1]) : ''; },

  panel(s) {
    const r = Math.min(s.round, ROUNDS.length);
    const cells = ROUNDS.map((t, i) => `<th${i + 1 === r && s.winner == null ? ' class="cur"' : ''}>${shown(t)}</th>`);
    return `<table class="cricket"><tr>${cells.slice(0, 7).join('')}</tr><tr>${cells.slice(7).join('')}</tr></table>`;
  },

  hint(s) { return s.turnOver || s.winner != null ? '' : t('Aim for {target}; a visit with no hit halves your total', { target: said(ROUNDS[s.round - 1]).toLowerCase() }); },

  tvCamera(s) { return tvCameraForTarget(this.target(s)); },
};
