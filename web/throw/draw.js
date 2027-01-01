// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What the throw analyser draws: the body and each dart's path over the picture, the
// graph of an angle, and the darts laid over each other. Each dart has a colour that
// colour-blind people can tell apart too, a line of its own and its number, always
// all three, on a dark ground whatever the theme.
import { curveOf, pathOf } from './analyse.js';

export const DARTS = [
  { colour: '#F0E442', dash: [] },
  { colour: '#56B4E9', dash: [9, 5] },
  { colour: '#CC79A7', dash: [2, 5] },
];
const SAVED = { colour: '#ffffff', dash: [12, 4], mark: 'S' };  // the player's own saved throw, laid beside them
const HALO = 'rgba(0, 0, 0, .75)', BODY = 'rgba(255, 255, 255, .75)', ARM = '#ffffff';
const BONES = [['leftShoulder', 'rightShoulder'], ['leftHip', 'rightHip'], ...['left', 'right'].flatMap(s => [['Shoulder', 'Elbow'], ['Elbow', 'Wrist'],
  ['Shoulder', 'Hip'], ['Hip', 'Knee'], ['Knee', 'Ankle']].map(([a, b]) => [s + a, s + b]))];
export const degrees = v => (v == null ? '–' : `${Math.round(v)}°`);

// view: { points, hand, angles, paths: [{n, path}], minScore }. The canvas lies exactly over a picture w by h
// pixels big; it is drawn at the screen's own sharpness, so lines and numbers are the same size on any video.
export function drawBody(canvas, [w, h], { points, hand, angles, paths = [], body = true }) {
  const box = canvas.getBoundingClientRect(), dpr = globalThis.devicePixelRatio || 1;
  const W = Math.round(box.width * dpr), H = Math.round(box.height * dpr);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const c = canvas.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, W, H);
  if (!w || !W) return;
  const k = Math.min(box.width / w, box.height / h);
  c.setTransform(dpr, 0, 0, dpr, (box.width - w * k) / 2 * dpr, (box.height - h * k) / 2 * dpr);
  const at = p => [p.x * k, p.y * k], ok = p => p && p.score >= .5;
  c.lineCap = c.lineJoin = 'round';
  const line = (list, width, colour, dash = []) => {
    for (const [lw, style, d] of [[width + 3, HALO, []], [width, colour, dash]]) {
      c.lineWidth = lw; c.strokeStyle = style; c.setLineDash(d);
      c.beginPath();
      list.forEach((p, i) => (i ? c.lineTo(...p) : c.moveTo(...p)));
      c.stroke();
    }
    c.setLineDash([]);
  };
  if (points && body) {
    for (const [a, b] of BONES) if (ok(points[a]) && ok(points[b]) && !(a.startsWith(hand) && /Shoulder|Elbow/.test(a) && /Elbow|Wrist/.test(b))) line([at(points[a]), at(points[b])], 2, BODY);
    const arm = ['Shoulder', 'Elbow', 'Wrist'].map(j => points[hand + j]);
    if (arm.every(ok)) line(arm.map(at), 4, ARM);
    for (const p of arm) if (ok(p)) { c.beginPath(); c.arc(...at(p), 5, 0, 7); c.fillStyle = ARM; c.fill(); c.lineWidth = 2; c.strokeStyle = HALO; c.stroke(); }
  }
  for (const { n, path } of paths) if (path.length > 1) line(path.map(at), 3.5, DARTS[n - 1].colour, DARTS[n - 1].dash);
  for (const { n, path } of paths) if (path.length > 1) {
    const [x, y] = at(path.at(-1));
    c.beginPath(); c.arc(x, y, 10, 0, 7); c.fillStyle = DARTS[n - 1].colour; c.fill(); c.lineWidth = 2; c.strokeStyle = HALO; c.stroke();
    c.fillStyle = '#111'; c.font = '700 13px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(n, x, y + .5);
  }
  if (points && body && angles) {
    // Clear of the arm and the path: the shoulder's behind it, the elbow's below it, the wrist's above the hand.
    c.font = '700 17px system-ui, sans-serif'; c.textAlign = 'left'; c.textBaseline = 'middle';
    const way = points[hand + 'Elbow']?.x < points[hand + 'Shoulder']?.x ? -1 : 1;
    for (const [id, joint] of [['shoulder', 'Shoulder'], ['elbow', 'Elbow'], ['wrist', 'Wrist']]) {
      const p = points[hand + joint];
      if (!ok(p) || angles[id] == null) continue;
      const [x, y] = at(p), text = degrees(angles[id]), wide = c.measureText(text).width, [cx, cy] = { shoulder: [x - way * (wide / 2 + 17), y - 4], elbow: [x + way * 8, y + 28], wrist: [x, y - 32] }[id];
      const X = Math.min(Math.max(cx - wide / 2, 7), w * k - wide - 7), Y = Math.min(Math.max(cy, 14), h * k - 14);
      c.fillStyle = HALO; c.fillRect(X - 5, Y - 12, wide + 10, 24);
      c.fillStyle = '#fff'; c.fillText(text, X, Y + 1);
    }
  }
}

const styled = (throws, saved) => [...throws.map((th, i) => [th, { ...DARTS[i], mark: i + 1 }]), ...(saved ? [[saved, SAVED]] : [])];
const dash = d => (d.dash.length ? ` stroke-dasharray="${d.dash.join(' ')}"` : '');
const tag = (d, x, y) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8" fill="${d.colour}"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" fill="#111" font-weight="700" font-size="12">${d.mark}</text>`;

// The graph: one angle against time, 0 where the dart was let go. words: { label, release }, already safe for HTML.
// saved: one of the player's saved throws to lay beside them, or null.
export const GRAPH = { w: 360, h: 190, left: 34, right: 10, top: 14, bottom: 24, from: -900, to: 600 };
const X = t => GRAPH.left + (t - GRAPH.from) / (GRAPH.to - GRAPH.from) * (GRAPH.w - GRAPH.left - GRAPH.right);
const Y = v => GRAPH.top + (180 - v) / 180 * (GRAPH.h - GRAPH.top - GRAPH.bottom);
export const timeAt = x => GRAPH.from + (x - GRAPH.left) / (GRAPH.w - GRAPH.left - GRAPH.right) * (GRAPH.to - GRAPH.from);
// Lines with a gap wherever the angle isn't known: never drawn across more than two pictures.
export function pieces(curve) {
  const gaps = curve.slice(1).map((c, i) => c.t - curve[i].t).sort((a, b) => a - b), usual = gaps[gaps.length >> 1] || 0, out = [];
  let last = null;
  for (const c of curve) {
    if (c.v == null) continue;
    if (last && c.t - last.t <= Math.max(usual * 2.5, 60)) out.at(-1).push(c); else out.push([c]);
    last = c;
  }
  return out.filter(p => p.length > 1);
}
export function graphSvg(throws, id, words, saved = null) {
  const { w, h, left, right, top, bottom, from, to } = GRAPH;
  const lines = styled(throws, saved).map(([th, d], n) => {
    const curve = curveOf(th, id).filter(c => c.t >= from && c.t <= to), parts = pieces(curve), end = parts.at(-1)?.at(-1);
    return parts.map(p => `<polyline fill="none" stroke="${d.colour}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"${dash(d)} points="${p.map(c => `${X(c.t).toFixed(1)},${Y(c.v).toFixed(1)}`).join(' ')}"/>`).join('')
      + (end ? tag(d, X(end.t) - n * 18, Y(end.v)) : '');
  }).join('');
  return `<svg class="ta-graph" viewBox="0 0 ${w} ${h}" role="img" aria-label="${words.label}">
    ${[0, 45, 90, 135, 180].map(v => `<path d="M${left} ${Y(v)}H${w - right}" stroke="#444"/><text x="${left - 5}" y="${Y(v) + 4}" text-anchor="end">${v}°</text>`).join('')}
    <path d="M${X(0)} ${top}V${h - bottom}" stroke="#ccc" stroke-dasharray="3 3"/><text x="${X(0)}" y="${h - 7}" text-anchor="middle">${words.release}</text>
    <text x="${X(-600)}" y="${h - 7}" text-anchor="middle">-0.6 s</text><text x="${X(400)}" y="${h - 7}" text-anchor="middle">+0.4 s</text>
    ${lines}<path class="ta-now" d="M0 ${top}V${h - bottom}" stroke="#fff" stroke-width="1.5" visibility="hidden"/></svg>`;
}
export function moveNow(svg, t) {
  const now = svg?.querySelector('.ta-now');
  if (!now) return;
  const on = t != null && t >= GRAPH.from && t <= GRAPH.to;
  now.setAttribute('visibility', on ? 'visible' : 'hidden');
  if (on) now.setAttribute('transform', `translate(${X(t).toFixed(1)} 0)`);
}

// The hand's paths laid over each other from the shoulder, whatever the player's feet did in between.
export function overlaySvg(throws, label, saved = null) {
  const each = styled(throws, saved), paths = each.map(([th]) => pathOf(th, 'wrist', { relative: true })), all = [{ x: 0, y: 0 }, ...paths.flat()];
  const x0 = Math.min(...all.map(p => p.x)) - .35, x1 = Math.max(...all.map(p => p.x)) + .35, y0 = Math.min(...all.map(p => p.y)) - .35, y1 = Math.max(...all.map(p => p.y)) + .35;
  const k = Math.min(360 / (x1 - x0), 220 / (y1 - y0)), at = p => [(p.x - x0) * k, (p.y - y0) * k], w = (x1 - x0) * k, h = (y1 - y0) * k;
  const [sx, sy] = at({ x: 0, y: 0 });
  return `<svg class="ta-graph" viewBox="0 0 ${w.toFixed(0)} ${h.toFixed(0)}" role="img" aria-label="${label}"><circle cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="5" fill="none" stroke="#fff" stroke-width="2"/>
    ${paths.map((p, n) => (p.length > 1 ? `<polyline fill="none" stroke="${each[n][1].colour}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"${dash(each[n][1])} points="${p.map(q => at(q).map(v => v.toFixed(1)).join(',')).join(' ')}"/>${tag(each[n][1], ...at(p.reduce((a, b) => (Math.abs(b.t) < Math.abs(a.t) ? b : a))))}` : '')).join('')}</svg>`;
}
