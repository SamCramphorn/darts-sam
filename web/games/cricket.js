// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { rng } from '../board.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const STANDARD_TARGETS = [20, 19, 18, 17, 16, 15, 25];

export function cricketTargets(opts) {
  if (opts?.targets !== 'random' || opts?.seed == null) return STANDARD_TARGETS;
  const rand = rng(opts.seed);
  const pool = Array.from({ length: 20 }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return [...pool.slice(0, 6).sort((a, b) => b - a), 25];
}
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
  seeded: true,
  options: [
    { key: 'targets', label: 'Targets', choices: [['standard', '15–20 & Bull'], ['random', 'Random 6 & Bull']], default: 'standard',
      brief: v => v === 'random' ? tr('Random targets') : '',
      help: v => v === 'random'
        ? tr('Six random numbers (1–20) plus bull instead of 15–20. Excluded from standard Cricket career stats.')
        : tr('Standard Cricket targets: 15 through 20 and the bull.') },
    { key: 'alternate', label: 'Alternate X01 & Cricket', choices: [[false, 'Off'], [true, 'On']], default: false,
      brief: v => v ? tr('Alternate X01 & Cricket') : '',
      help: v => v
        ? tr('Play again switches to X01 with the same players, then back to Cricket after that.')
        : tr('Play again starts another game of Cricket.') },
  ],

  init(n, opts) {
    const targets = cricketTargets(opts);
    return {
      targets,
      marks: Array.from({ length: n }, () => Object.fromEntries(targets.map(t => [t, 0]))),
      points: Array(n).fill(0),
    };
  },

  dart(s, d) {
    const p = s.current;
    const targets = s.targets ?? STANDARD_TARGETS;
    const hits = targets.includes(d.seg) ? d.mult : 0;
    for (let i = 0; i < hits; i++) {
      if (s.marks[p][d.seg] < 3) s.marks[p][d.seg]++;
      else if (s.marks.some((m, o) => o !== p && m[d.seg] < 3)) s.points[p] += d.seg;
    }
    const closed = targets.every(t => s.marks[p][t] === 3);
    if (closed && s.points.every(pts => pts <= s.points[p])) s.winner = p;
  },

  summary(s, i) {
    const targets = s.targets ?? STANDARD_TARGETS;
    const closed = targets.filter(t => s.marks[i][t] === 3).length;
    return { big: s.points[i], small: tr('{closed}/7 closed', { closed }) };
  },

  panel(s) {
    const targets = s.targets ?? STANDARD_TARGETS;
    const head = s.players.map((p, i) =>
      `<th class="${i === s.current ? 'cur' : ''}">${p.replace(/</g, '&lt;')}</th>`).join('');
    const rows = targets.map(t => `<tr class="${isDead(s, t) ? 'dead' : ''}"><td>${NAME(t)}</td>${s.marks.map(m => box(m[t])).join('')}</tr>`).join('');
    return `<table class="cricket"><tr><th></th>${head}</tr>${rows}</table>`;
  },

  // Turned on its side for Simple mode, so that it is short: a row for each player, with their points at the end of it.
  simplePanel(s, names, inBar) {
    const targets = s.targets ?? STANDARD_TARGETS;
    const several = s.players.length > 1, pts = `pts${inBar ? ' in-bar' : ''}`;
    const dead = t => isDead(s, t) ? ' dead' : '';
    return `<table><thead><tr>${several ? '<td class="who"></td>' : ''}${
      targets.map(t => `<th scope="col" class="num${dead(t)}">${NAME(t)}</th>`).join('')}${several ? `<th scope="col" class="${pts}">${tr('Score')}</th>` : ''}</tr></thead><tbody>${
      s.players.map((_, i) => `<tr${i === s.current ? ' class="cur" aria-current="true"' : ''}>${several ? `<th scope="row" class="who">${names[i]}</th>` : ''}${
        targets.map(t => box(s.marks[i][t], `mark${dead(t)}`)).join('')}${several ? `<td class="${pts}">${s.points[i]}</td>` : ''}</tr>`).join('')}</tbody></table>`;
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    const p = s.current, targets = s.targets ?? STANDARD_TARGETS;
    // Frame the highest live Cricket bed the thrower still needs to close, or one they can score on.
    const open = targets.find(t => s.marks[p][t] < 3)
      ?? targets.find(t => s.marks.some((m, o) => o !== p && m[t] < 3));
    if (!open) return fullViewShot();
    return tvCameraForTarget(open === 25 ? { seg: 25, mult: 2 } : { seg: open, mult: 3 });
  },
};
