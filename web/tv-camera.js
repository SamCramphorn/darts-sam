// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// TV broadcast camera framing for X01 in TV view:
// - Scoring / 20s: frames the top of the board (12 / 5 / 20 / 1 / 18) down to the bull.
// - Other trebles / setup beds: frames the target segment with 1 number either side.
// - Doubles: zooms in tightly on the double bed with 1 number either side.
// - Bullseye: zooms in tightly on the bull.

import { R, SEGMENTS } from './board.js';
import { t } from './i18n.js';

export const FULL_VIEW = [-226, -226, 452, 452];
export const TOP_20_VIEW = [-127, -226, 254, 254];
const BLOCK_MM = 5;
const COVER_NEXT = { 20: 19, 19: 18 };

// Adjacent segment numbers [left, center, right] around `seg`.
export function neighborsOf(seg) {
  const i = SEGMENTS.indexOf(seg);
  if (i < 0) return [];
  return [SEGMENTS[(i + 19) % 20], seg, SEGMENTS[(i + 1) % 20]];
}

function polarToSvg(r, deg) {
  const rad = deg * Math.PI / 180;
  return [r * Math.sin(rad), -r * Math.cos(rad)];
}

function squareBox(cx, cy, w, clamp = true) {
  let x = cx - w / 2, y = cy - w / 2;
  if (clamp) {
    x = Math.min(230 - w, Math.max(-230, x));
    y = Math.min(230 - w, Math.max(-230, y));
  }
  return [x, y, w, w];
}

// Compute the TV camera viewBox and label for a target bed { seg, mult }.
export function cameraForBed(bed, { tightness = 'broadcast', finishing = false } = {}) {
  const tight = tightness === 'tight';
  if (!bed) {
    return {
      viewBox: TOP_20_VIEW,
      mode: 'scoring',
      camTag: t('Top 20s'),
      subtitle: '12 · 5 · 20 · 1 · 18',
      target: { seg: 20, mult: 3 },
      neighbors: [12, 5, 20, 1, 18],
      finishing: false,
    };
  }

  if (bed.seg === 25) {
    const isFinish = finishing && bed.mult === 2;
    const w = isFinish ? (tight ? 76 : 88) : (tight ? 92 : 108);
    return {
      viewBox: squareBox(0, 0, w, false),
      mode: 'bull',
      camTag: bed.mult === 2 ? t('Bullseye') : t('Outer Bull'),
      subtitle: '',
      target: bed,
      neighbors: [],
      finishing: isFinish,
    };
  }

  const idx = SEGMENTS.indexOf(bed.seg);
  if (idx < 0) {
    return { viewBox: FULL_VIEW, mode: 'full', camTag: t('Full board'), subtitle: '', target: null, neighbors: [], finishing: false };
  }

  const deg = idx * 18;
  const nbrs = neighborsOf(bed.seg);

  if (bed.mult === 2) {
    // Push in tighter on a 1-dart double finish for broadcast match-dart tension.
    const w = finishing ? (tight ? 102 : 118) : (tight ? 148 : 172);
    const [cx, cy] = polarToSvg(finishing ? 168 : 154, deg);
    return {
      viewBox: squareBox(cx, cy, w),
      mode: 'double',
      camTag: t('Double {n}', { n: bed.seg }),
      subtitle: nbrs.join(' · '),
      target: bed,
      neighbors: nbrs,
      finishing,
    };
  }

  if (bed.seg === 20) {
    const w = tight ? 232 : 254;
    return {
      viewBox: [-w / 2, -226, w, w],
      mode: 'scoring',
      camTag: t('Top 20s'),
      subtitle: '12 · 5 · 20 · 1 · 18',
      target: bed,
      neighbors: [12, 5, 20, 1, 18],
      finishing: false,
    };
  }

  const w = tight ? 190 : 214;
  const [cx, cy] = polarToSvg(bed.mult === 3 ? 118 : 136, deg);
  return {
    viewBox: squareBox(cx, cy, w),
    mode: bed.mult === 3 ? 'treble' : 'setup',
    camTag: t(bed.mult === 3 ? 'Treble {n}' : 'Single {n}', { n: bed.seg }),
    subtitle: nbrs.join(' · '),
    target: bed,
    neighbors: nbrs,
    finishing: false,
  };
}

export function fullViewShot() {
  return { viewBox: FULL_VIEW, mode: 'full', camTag: t('Full board'), subtitle: '', target: null, neighbors: [], finishing: false };
}

// Whether a landed dart at (x, y, +y up) sits just below treble `seg` and blocks it.
// On the top half of the board (e.g. T20) "below" is just inside the inner wire;
// on the bottom half (e.g. T19) "below" is just outside the outer wire.
export function isBlockingTreble(d, seg, maxMm = BLOCK_MM) {
  if (!d || d.x == null || d.y == null || d.seg !== seg || d.mult !== 1) return false;
  const idx = SEGMENTS.indexOf(seg);
  if (idx < 0) return false;
  const r = Math.hypot(d.x, d.y);
  const lowerHalf = Math.cos(idx * 18 * Math.PI / 180) < 0;
  return lowerHalf
    ? r > R.tOut && r - R.tOut <= maxMm
    : r < R.tIn && R.tIn - r <= maxMm;
}

// If a dart in `turn` is blocking T20 (or T19), shift to the next cover bed (20 -> 19 -> 18).
export function unblockedTarget(bed, turn) {
  if (!bed || bed.mult !== 3 || !turn?.length) return bed;
  let { seg } = bed;
  while (COVER_NEXT[seg] && turn.some(d => isBlockingTreble(d, seg))) {
    seg = COVER_NEXT[seg];
  }
  return seg === bed.seg ? bed : { seg, mult: 3 };
}

// Decide the TV camera shot for a remaining score and optional checkout route.
export function tvCameraFor(score, route = null, { opened = true, tightness = 'broadcast', turn = null, canFinish = false } = {}) {
  if (!opened) return cameraForBed({ seg: 20, mult: 2 }, { tightness });
  if (score <= 0) return fullViewShot();
  const planned = route?.[0] ?? { seg: 20, mult: 3 };
  const finishing = route?.length === 1 && planned.mult === 2;
  const nextBed = canFinish ? planned : unblockedTarget(planned, turn);
  return cameraForBed(nextBed, { tightness, finishing });
}

// Decide the TV camera shot for any target-based game given its target bed {seg, mult}.
export function tvCameraForTarget(bed, { tightness = 'broadcast', finishing = false } = {}) {
  return bed ? cameraForBed(bed, { tightness, finishing }) : fullViewShot();
}

// Whether a landed dart at board coordinates (x, y, +y up) sits inside viewBox
// (only returning false if out of shot or very close to the edge).
export function pointInView(x, y, viewBox, margin = 6) {
  if (x == null || y == null || !viewBox) return true;
  const [vx, vy, vw, vh = vw] = viewBox;
  const sx = x, sy = -y;
  return sx >= vx + margin && sx <= vx + vw - margin && sy >= vy + margin && sy <= vy + vh - margin;
}

// Whether a dart (with x/y, or just {seg, mult} from voice input) is inside viewBox.
export function dartInView(d, viewBox, margin = 6) {
  if (!d || !viewBox) return true;
  if (d.x != null && d.y != null) return pointInView(d.x, d.y, viewBox, margin);
  if (!d.mult) return true;
  if (d.seg === 25) return pointInView(0, 0, viewBox, margin);
  const idx = SEGMENTS.indexOf(d.seg);
  if (idx < 0) return true;
  const r = d.mult === 3 ? 103 : d.mult === 2 ? 166 : 134.5;
  const [sx, sy] = polarToSvg(r, idx * 18);
  return pointInView(sx, -sy, viewBox, margin);
}

// Camera shot focused on where a dart just landed (e.g. a switch to T19 or a stray lower bed).
export function cameraForDart(d, { tightness = 'broadcast' } = {}) {
  if (!d) return cameraForBed(null, { tightness });
  if (d.mult > 0) return cameraForBed({ seg: d.seg, mult: d.mult }, { tightness });
  const w = tightness === 'tight' ? 148 : 172;
  return {
    viewBox: squareBox(d.x ?? 0, -(d.y ?? 0), w),
    mode: 'dart',
    camTag: t('Miss'),
    subtitle: '',
    target: null,
    neighbors: [],
  };
}

// From the oche, keep neighbouring numbers and the centre in view. An open
// choice (any double, any colour or the whole board) has no preferred wedge.
export function sportCamera(game, s, suggested) {
  if (s.winner != null) return fullViewShot();
  if (game.id === 'aussie-rules') return game.tvCamera(s);
  const segment = game.id === 'petanque' ? s.jack : game.id === 'sumo' ? s.opts.contested : null;
  const required = game.target?.(s);
  // Keep the other legal reds, colours and scoring doubles in view.
  if (suggested && !required && (game.id === 'snooker' || game.id === 'football-soccer')) return fullViewShot();
  const bed = suggested ?? required ?? (game.id === 'curling' ? { seg: 25, mult: 2 } : null);
  if (!bed && !segment) return fullViewShot();
  if (game.id === 'football-soccer' && s.opts.bullGoal && bed.seg !== 25) return fullViewShot();
  const cam = cameraForBed(bed ?? { seg: segment, mult: 1 });
  if (bed?.part === 'either') cam.camTag = t('Either bull');
  if (segment) cam.camTag = t('Target {n}', { n: segment });
  if (cam.mode === 'bull') {
    cam.viewBox = squareBox(0, 0, 272);
  } else {
    const [x, y] = polarToSvg(96, SEGMENTS.indexOf(cam.target.seg) * 18);
    cam.viewBox = squareBox(x, y, 276);
  }
  return cam;
}
