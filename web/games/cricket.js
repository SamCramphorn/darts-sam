// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const TARGETS = [20, 19, 18, 17, 16, 15, 25];
// The marks as a chalker draws them: one stroke, a cross, then a ring round the cross to close the number.
// Drawn rather than typed: few devices have a letter for the third.
const stroke = d => `<svg viewBox="0 0 20 20" aria-hidden="true">${d}</svg>`;
const MARK = ['', stroke('<path d="M5.5 16 14.5 4"/>'), stroke('<path d="M5.5 16 14.5 4M5.5 4l9 12"/>'),
  stroke('<path d="M5.5 16 14.5 4M5.5 4l9 12"/><circle cx="10" cy="10" r="8.6"/>')];
const SAID = ['', 'one mark', 'two marks', 'closed'];
const NAME = t => t === 25 ? tr('Bull') : t;
const box = (n, cls = 'mark') => `<td class="${cls}"${n ? ` aria-label="${tr(SAID[n])}"` : ''}>${MARK[n]}</td>`;
const isDead = (s, t) => s.marks.every(m => m[t] === 3);  // closed by everybody: nothing more to be had from it

export default {
  id: 'cricket',
  kind: 'match',
  name: 'Cricket',
  blurb: 'Close 15–20 and bull with three marks each; score on what others have open.',
  showTotal: false,  // the three-dart sum means nothing in this game
  options: [],

  init(n) {
    return {
      marks: Array.from({ length: n }, () => Object.fromEntries(TARGETS.map(t => [t, 0]))),
      points: Array(n).fill(0),
    };
  },

  dart(s, d) {
    const p = s.current;
    const hits = TARGETS.includes(d.seg) ? d.mult : 0;
    for (let i = 0; i < hits; i++) {
      if (s.marks[p][d.seg] < 3) s.marks[p][d.seg]++;
      else if (s.marks.some((m, o) => o !== p && m[d.seg] < 3)) s.points[p] += d.seg;
    }
    const closed = TARGETS.every(t => s.marks[p][t] === 3);
    if (closed && s.points.every(pts => pts <= s.points[p])) s.winner = p;
  },

  summary(s, i) {
    const closed = TARGETS.filter(t => s.marks[i][t] === 3).length;
    return { big: s.points[i], small: tr('{closed}/7 closed', { closed }) };
  },

  panel(s) {
    const head = s.players.map((p, i) =>
      `<th class="${i === s.current ? 'cur' : ''}">${p.replace(/</g, '&lt;')}</th>`).join('');
    const rows = TARGETS.map(t => `<tr class="${isDead(s, t) ? 'dead' : ''}"><td>${NAME(t)}</td>${s.marks.map(m => box(m[t])).join('')}</tr>`).join('');
    return `<table class="cricket"><tr><th></th>${head}</tr>${rows}</table>`;
  },

  // Turned on its side for Simple mode, so that it is short: a row for each player, with their points at the end of it.
  simplePanel(s, names, inBar) {
    const several = s.players.length > 1, pts = `pts${inBar ? ' in-bar' : ''}`;
    const dead = t => isDead(s, t) ? ' dead' : '';
    return `<table><thead><tr>${several ? '<td class="who"></td>' : ''}${
      TARGETS.map(t => `<th scope="col" class="num${dead(t)}">${NAME(t)}</th>`).join('')}${several ? `<th scope="col" class="${pts}">${tr('Score')}</th>` : ''}</tr></thead><tbody>${
      s.players.map((_, i) => `<tr${i === s.current ? ' class="cur" aria-current="true"' : ''}>${several ? `<th scope="row" class="who">${names[i]}</th>` : ''}${
        TARGETS.map(t => box(s.marks[i][t], `mark${dead(t)}`)).join('')}${several ? `<td class="${pts}">${s.points[i]}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    const p = s.current;
    // Frame the highest live Cricket bed the thrower still needs to close, or one they can score on.
    const open = TARGETS.find(t => s.marks[p][t] < 3)
      ?? TARGETS.find(t => s.marks.some((m, o) => o !== p && m[t] < 3));
    if (!open) return fullViewShot();
    return tvCameraForTarget(open === 25 ? { seg: 25, mult: 2 } : { seg: open, mult: 3 });
  },
};
