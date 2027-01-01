// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// 99 Darts. Pick a number and how many darts to throw at it (99 is the
// classic). Every dart in that number is a hit, whatever its ring, and the
// singles, doubles and trebles are counted apart. Most hits wins; with the
// same number of hits, more trebles, then more doubles.

import { tvCameraForTarget } from '../tv-camera.js';
import { t, tp } from '../i18n.js';

const bed = n => (n === 25 ? t('the bull') : t('the {n}', { n }));
const darts = s => s.opts.darts ?? 99;  // the app always sends the options; a bare {} gets the default
const target = s => s.opts.seg ?? 20;
export const targetPoints = (seg, dart) => dart.mult > 0 && dart.seg === seg ? dart.mult : 0;
const pct = (n, of) => (of ? Math.round(n / of * 100) : 0);
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

function finish(s) {
  const key = i => s.hits[i] * 1e6 + s.by[i][3] * 1e3 + s.by[i][2];
  let w = 0;
  for (let i = 1; i < s.players.length; i++) if (key(i) > key(w)) w = i;
  s.winner = w;
}

export default {
  id: 'd99',
  kind: 'training',
  name: '99 Darts',
  blurb: 'Pick a number and throw a set number of darts at it. Every dart in it is a hit; singles, doubles and trebles are counted apart.',
  showTotal: false,  // the three-dart sum means nothing here
  options: [
    { key: 'seg', label: 'Number', choices: [...Array(20)].map((_, i) => [i + 1, String(i + 1)]).concat([[25, 'Bull']]), default: 20,
      brief: v => t('On {target}', { target: v === 25 ? t('the bull') : v }),
      help: v => t('Every dart is thrown at {bed}. A dart anywhere in it is a hit{extra}.', {
        bed: bed(v),
        extra: v === 25 ? t(' (the outer bull is the single, the bull the double)') : '',
      }) },
    { key: 'darts', label: 'Darts each', choices: [[33, '33'], [66, '66'], [99, '99']], default: 99, brief: v => t('{n} darts', { n: v }),
      help: v => t('Everyone throws {n} darts, which is {visits} visits.', { n: v, visits: v / 3 }) },
  ],

  // by[i]: player i's darts by ring, [misses, singles, doubles, trebles]
  init(n) {
    const zeros = () => Array(n).fill(0);
    return {
      hits: zeros(), points: zeros(), streak: zeros(), bestStreak: zeros(), thrown: zeros(),
      by: [...Array(n)].map(() => [0, 0, 0, 0]),
    };
  },

  dart(s, d) {
    const p = s.current, points = targetPoints(target(s), d);
    s.thrown[p]++;
    s.by[p][points]++;
    if (points) {
      s.hits[p]++;
      s.points[p] += points;
      s.streak[p]++;
      s.bestStreak[p] = Math.max(s.bestStreak[p], s.streak[p]);
    } else s.streak[p] = 0;
    if (p === s.players.length - 1 && s.thrown[p] >= darts(s)) finish(s);
  },

  summary(s, i) {
    const [, one, two, three] = s.by[i], n = s.thrown[i];
    const rings = target(s) === 25 ? `25 ${one} · ${t('Bull')} ${two}` : `S ${one} · D ${two} · T ${three}`, thrown = t('{n} of {total} thrown', { n, total: darts(s) });
    const detail = `${tp(s.points[i], '{n} point', '{n} points')} · ${t('Best streak')} ${s.bestStreak[i]}`;
    return { big: s.hits[i], small: `${detail} · ${rings} · ${thrown}${n ? ` · ${pct(s.hits[i], n)}%` : ''}`, detail, rings, thrown };
  },

  // On a phone: what the thrower needs of the table on one line, the most needed first (it is cut at its end), and less
  // of it for who waits. The table itself is behind the ⋯ button there.
  phone(s, i) {
    const { detail, rings, thrown } = this.summary(s, i);
    return i === s.current ? `${thrown} · ${detail} · ${rings.replaceAll(' · ', '  ')}` : detail;
  },

  // The rings, as a small table: how many of each, and of all darts thrown.
  panel(s) {
    const rows = s.players.map((p, i) => {
      const n = s.thrown[i], [, one, two, three] = s.by[i];
      const cell = k => `<td>${k} <span class="dim">${pct(k, n)}%</span></td>`;
      return `<tr><th>${s.players.length > 1 ? esc(p) : t('Hits')}</th>${cell(one)}${cell(two)}${target(s) === 25 ? '' : cell(three)}${cell(s.hits[i])}
        <td>${s.points[i]}</td><td>${s.bestStreak[i]}</td></tr>`;
    }).join('');
    return `<table class="d99"><thead><tr><th></th><th>${target(s) === 25 ? '25' : t('Singles')}</th><th>${target(s) === 25 ? t('Bull') : t('Doubles')}</th>${
      target(s) === 25 ? '' : `<th>${t('Trebles')}</th>`}<th>${t('All')}</th><th>${t('Points')}</th><th>${t('Best streak')}</th></tr></thead><tbody>${rows}</tbody></table>`;
  },

  result(s) {
    const w = s.winner, n = s.thrown[w];
    const line = t('{hits} of {total} in {bed} ({pct}%)', { hits: s.hits[w], total: n, bed: bed(target(s)), pct: pct(s.hits[w], n) });
    return s.players.length > 1 ? t('{name} wins with {detail}.', { name: s.players[w], detail: line }) : t('You hit {detail}.', { detail: line });
  },

  target(s) { return s.winner != null ? null : { seg: target(s), mult: 1 }; },

  aim(s) { return s.winner == null ? (target(s) === 25 ? t('bull') : String(target(s))) : ''; },

  hint(s) {
    if (s.turnOver || s.winner != null) return '';
    const left = darts(s) - s.thrown[s.current];
    return `${tp(left, '{n} dart', '{n} darts')} ${t('left at {bed}', { bed: bed(target(s)) })}`;
  },

  tvCamera(s) { return tvCameraForTarget(this.target(s)); },
};
