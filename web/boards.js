// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// How a board is named and described: in Settings (screens/boardspanel.js) and on Stats.
// A board has no name of its own. It is called by its brand and model ("Winmau Blade 6"), or
// by its place in the list ("Board 2") when neither was given. Two that read the same are
// told apart by the year each was bought, then by number.

import { SEGMENTS } from './board.js';
import { t, tp } from './i18n.js';

export const WEAR_DEFAULT = 1500;
export const WEAR_MIN = 100;
export const WEAR_MAX = 50000;

const SEG_INDEX = Object.fromEntries(SEGMENTS.map((s, i) => [s, i]));

const label = (b, all) => [b.brand, b.model].filter(Boolean).join(' ') || t('Board {n}', { n: all.findIndex(o => o.id === b.id) + 1 });

// all: every board, in the order they were added.
export function boardName(b, all) {
  if (!b) return '?';
  const name = label(b, all), same = o => label(o, all).toLowerCase() === name.toLowerCase();
  const twins = all.filter(same);
  if (twins.length < 2) return name;
  const alike = twins.filter(o => o.bought === b.bought);  // (bought the same year, or neither said)
  const n = alike.findIndex(o => o.id === b.id) + 1;
  const extra = [b.bought, n > 1 ? n : null].filter(v => v != null);
  return extra.length ? `${name} (${extra.join(', ')})` : name;
}

// What a board is doing, in a line: day(ts) writes a date.
export function boardState(b, day) {
  if (b.down == null) return b.up != null ? t('On the wall · up since {date}', { date: day(b.up) }) : t('On the wall');
  if (b.up != null) return t('Taken down · {from} to {to}', { from: day(b.up), to: day(b.down) });
  if (b.down) return t('Played on until {date}', { date: day(b.down) });
  return t('Not put up yet');
}

// The start of a day picked in a date box ("2026-03-03"), on this device's clock, in ms; null if none.
export const dayStart = value => value ? new Date(`${value}T00:00`).getTime() : null;

// ---------- Physical board wear & rotation advisor ----------

// Cumulative clockwise rotation offset (0..19) from a board's rotation log [{at, steps}].
export function rotationOffset(rotations) {
  if (!Array.isArray(rotations) || !rotations.length) return 0;
  let acc = 0;
  for (const r of rotations) acc += Number(r?.steps) || 0;
  return ((acc % 20) + 20) % 20;
}

// Physical wedge index (0..19) struck by a dart scoring `seg` (1..20) at clockwise rotation `offset`.
// Even physical wedges (0, 2, 4, ..., 18) are black beds; odd wedges are cream/white beds.
export function physicalWedge(seg, offset = 0) {
  const c = SEG_INDEX[seg];
  if (c === undefined) return -1;
  return (((c - offset) % 20) + 20) % 20;
}

// Combine server wear snapshot with any locally pending/in-progress throws not yet counted.
// `localThrows` is an optional array of {seg, mult, src, ts} for this board.
export function mergeLocalWear(board, serverWear, localThrows = []) {
  const rots = [...(board?.rotations ?? [])].sort((a, b) => a.at - b.at);
  const cum = [];
  let acc = 0;
  for (const r of rots) {
    acc = (((acc + (Number(r.steps) || 0)) % 20) + 20) % 20;
    cum.push([r.at, acc]);
  }
  const offset = cum.length ? cum.at(-1)[1] : (serverWear?.offset ?? 0);
  const boardLastRot = cum.length ? cum.at(-1)[0] : null;
  const serverLastRot = serverWear?.last_rotated ?? null;
  const rotatedLocally = boardLastRot != null && (serverLastRot == null || boardLastRot > serverLastRot);

  const wedges = Array.isArray(serverWear?.wedges) && serverWear.wedges.length === 20
    ? [...serverWear.wedges] : new Array(20).fill(0);
  const since = !rotatedLocally && Array.isArray(serverWear?.since) && serverWear.since.length === 20
    ? [...serverWear.since] : new Array(20).fill(0);
  let total = serverWear?.total ?? wedges.reduce((a, b) => a + b, 0);
  let sinceTotal = rotatedLocally ? 0 : (serverWear?.since_total ?? since.reduce((a, b) => a + b, 0));
  const lastRotated = boardLastRot ?? serverLastRot;

  for (const d of localThrows) {
    if (!d || !(d.mult > 0) || d.src === 'bot' || d.src === 'visit') continue;
    const c = SEG_INDEX[d.seg];
    if (c === undefined) continue;
    const ts = d.ts || 0;
    let rot = 0;
    for (const [at, off] of cum) {
      if (at <= ts) rot = off;
      else break;
    }
    const p = (((c - rot) % 20) + 20) % 20;
    wedges[p] += 1;
    total += 1;
    if (lastRotated == null || ts >= lastRotated) {
      since[p] += 1;
      sinceTotal += 1;
    }
  }

  return {
    board: board?.id ?? serverWear?.board ?? null,
    offset,
    wedges,
    since,
    total,
    since_total: sinceTotal,
    last_rotated: lastRotated,
    rotations: rots.length || (serverWear?.rotations ?? 0),
    wear_limit: board?.wear_limit || serverWear?.wear_limit || WEAR_DEFAULT,
  };
}

// Recommend rotating to the freshest black bed (even physical wedge) other than the current 20 bed.
export function suggestRotation(wedges, offset = 0) {
  const norm = ((offset % 20) + 20) % 20;
  const topPhysical = (20 - norm) % 20;
  let best = null;
  for (let p = 0; p < 20; p += 2) {
    if (p === topPhysical) continue;
    const cNow = (p + norm) % 20;
    const cw = (20 - cNow) % 20;
    const ccw = cNow;
    const dir = cw <= ccw ? 'cw' : 'ccw';
    const wedgesToTurn = dir === 'cw' ? cw : ccw;
    const hits = wedges[p] ?? 0;
    if (!best
      || hits < best.hits
      || (hits === best.hits && wedgesToTurn < best.wedgesToTurn)
      || (hits === best.hits && wedgesToTurn === best.wedgesToTurn && dir === 'cw' && best.dir !== 'cw')) {
      best = {
        physical: p,
        currentSeg: SEGMENTS[cNow],
        hits,
        dir,
        wedgesToTurn,
        steps: dir === 'cw' ? cw : -ccw,
      };
    }
  }
  return best;
}

// Full wear summary for a board, ready for cards, badges, post-match prompts, and the wear ring.
export function wearSummary(board, wear) {
  const w = wear ?? { wedges: new Array(20).fill(0), since: new Array(20).fill(0), total: 0, since_total: 0, offset: 0 };
  const offset = board?.rotations?.length ? rotationOffset(board.rotations) : (w.offset ?? 0);
  const limit = board?.wear_limit || w.wear_limit || WEAR_DEFAULT;
  const wedges = Array.isArray(w.wedges) && w.wedges.length === 20 ? w.wedges : new Array(20).fill(0);
  const since = Array.isArray(w.since) && w.since.length === 20 ? w.since : new Array(20).fill(0);
  const topPhysical = (20 - offset) % 20;
  let hottestSince = 0, hottestSincePhysical = topPhysical, hottestLife = 0;
  for (let p = 0; p < 20; p++) {
    if (since[p] > hottestSince) { hottestSince = since[p]; hottestSincePhysical = p; }
    if (wedges[p] > hottestLife) hottestLife = wedges[p];
  }
  const hottestSinceClock = (hottestSincePhysical + offset) % 20;
  const suggestion = suggestRotation(wedges, offset);
  return {
    board: board?.id ?? w.board ?? null,
    offset,
    limit,
    wedges,
    since,
    total: w.total ?? wedges.reduce((a, b) => a + b, 0),
    sinceTotal: w.since_total ?? since.reduce((a, b) => a + b, 0),
    topPhysical,
    topSince: since[topPhysical] ?? 0,
    hottestSince,
    hottestSinceSeg: SEGMENTS[hottestSinceClock],
    hottestLife,
    pct: Math.min(100, Math.round((hottestSince / limit) * 100)),
    due: hottestSince >= limit,
    lastRotated: w.last_rotated ?? (board?.rotations?.length ? Math.max(...board.rotations.map(r => r.at)) : null),
    rotations: board?.rotations?.length ?? w.rotations ?? 0,
    suggestion,
  };
}

// Human-readable rotation instruction for the suggested freshest black bed.
export function rotationAdviceText(suggestion) {
  if (!suggestion) return '';
  const n = suggestion.wedgesToTurn;
  return suggestion.dir === 'cw'
    ? tp(n, 'Turn {n} wedge clockwise to your freshest black bed ({from} → 20)',
      'Turn {n} wedges clockwise to your freshest black bed ({from} → 20)', { n, from: suggestion.currentSeg })
    : tp(n, 'Turn {n} wedge anticlockwise to your freshest black bed ({from} → 20)',
      'Turn {n} wedges anticlockwise to your freshest black bed ({from} → 20)', { n, from: suggestion.currentSeg });
}

// Heat colour for a physical wedge based on ratio (0..1+) of wear to scale.
function heatFill(ratio, isBlack) {
  if (ratio <= 0.01) return isBlack ? 'var(--wear-fresh-dark, #243028)' : 'var(--wear-fresh-light, #3a4a40)';
  if (ratio < 0.45) return isBlack ? '#2f6f4e' : '#3d8560';
  if (ratio < 0.75) return '#c89222';
  if (ratio < 1.0) return '#d96b27';
  return '#cf3a3a';
}

// Compact SVG wear-ring heatmap showing all 20 physical wedges in their current wall orientation.
export function wearRingSvg(summary, { size = 160 } = {}) {
  const cx = 100, cy = 100, rIn = 48, rOut = 78, rLbl = 90;
  const scale = Math.max(summary.limit, summary.hottestLife, 1);
  const targetP = summary.suggestion?.physical;
  const slices = [];
  const labels = [];

  for (let c = 0; c < 20; c++) {
    const p = (c - summary.offset + 20) % 20;
    const isBlack = p % 2 === 0;
    const hits = summary.wedges[p] ?? 0;
    const ratio = hits / scale;
    const a0 = (c * 18 - 99) * Math.PI / 180;
    const a1 = (c * 18 - 81) * Math.PI / 180;
    const x1 = (cx + rOut * Math.cos(a0)).toFixed(2), y1 = (cy + rOut * Math.sin(a0)).toFixed(2);
    const x2 = (cx + rOut * Math.cos(a1)).toFixed(2), y2 = (cy + rOut * Math.sin(a1)).toFixed(2);
    const x3 = (cx + rIn * Math.cos(a1)).toFixed(2), y3 = (cy + rIn * Math.sin(a1)).toFixed(2);
    const x4 = (cx + rIn * Math.cos(a0)).toFixed(2), y4 = (cy + rIn * Math.sin(a0)).toFixed(2);
    const isTarget = p === targetP;
    const isTop = c === 0;
    const stroke = isTarget ? 'var(--accent, #22c55e)' : 'var(--bg, #111)';
    const sw = isTarget ? '2.2' : '1.1';
    slices.push(`<path d="M${x1},${y1} A${rOut},${rOut} 0 0,1 ${x2},${y2} L${x3},${y3} A${rIn},${rIn} 0 0,0 ${x4},${y4} Z" fill="${heatFill(ratio, isBlack)}" stroke="${stroke}" stroke-width="${sw}"><title>${SEGMENTS[c]}: ${hits}</title></path>`);

    const am = (c * 18 - 90) * Math.PI / 180;
    const lx = (cx + rLbl * Math.cos(am)).toFixed(1), ly = (cy + rLbl * Math.sin(am)).toFixed(1);
    const cls = isTop ? 'wear-lbl wear-top' : isTarget ? 'wear-lbl wear-fresh' : 'wear-lbl';
    labels.push(`<text x="${lx}" y="${ly}" class="${cls}" text-anchor="middle" dominant-baseline="central">${SEGMENTS[c]}</text>`);
  }

  const labelAria = t('Board wear ring: hottest wedge {hits} of {limit} hits since last turn', { hits: summary.hottestSince, limit: summary.limit });
  return `<svg class="wear-ring" viewBox="0 0 200 200" width="${size}" height="${size}" role="img" aria-label="${labelAria.replace(/"/g, '&quot;')}">
    ${slices.join('')}
    ${labels.join('')}
    <text x="${cx}" y="${cy - 5}" class="wear-mid-val" text-anchor="middle" dominant-baseline="central">${summary.hottestSince}</text>
    <text x="${cx}" y="${cy + 14}" class="wear-mid-sub" text-anchor="middle" dominant-baseline="central">/ ${summary.limit}</text>
  </svg>`;
}
