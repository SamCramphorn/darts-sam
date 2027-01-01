// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The game's camera chip and its status sheet: pure text and markup, so node can test them (tests/camchip.test.mjs).
// state: { auto: cameras or the phone camera are in play, paused: scoring paused for this game,
//          lineup: [{ id, name }] cameras that need a line-up (needs_lineup or knocked), cameras: [{ id, name }] all of them }
import { t } from './i18n.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 'scoring' | 'paused' | 'lineup' while cameras are in play; null otherwise (the chip keeps its by-hand wording).
export function camChipKind(state) {
  if (!state?.auto) return null;
  if (state.lineup?.length) return 'lineup';
  return state.paused ? 'paused' : 'scoring';
}
export function camChipLabel(state) {
  if (state?.wait) return state.wait.title;
  const kind = camChipKind(state);
  return kind === 'lineup' ? t('Needs line-up') : kind === 'paused' ? t('Paused') : kind === 'scoring' ? t('Cameras') : null;
}

// Each dash is centred on the camera, clockwise from 20. Reduce the length
// for close neighbours. Older helpers may have no bearings at all.
export function cameraArcs(cameras) {
  const gap = (a, b) => Math.abs((a - b + 540) % 360 - 180);
  const angles = cameras.map(c => c.bearing);
  const known = angles.every((a, i) => Number.isFinite(a) && a >= 0 && a < 360 &&
    angles.every((b, j) => i === j || gap(a, b) >= 20));
  return cameras.map((cam, i) => {
    const angle = known ? angles[i] : i * 360 / cameras.length;
    const space = known ? Math.min(120, ...angles.map((b, j) => i === j ? 120 : gap(angle, b)))
      : Math.min(120, 360 / cameras.length);
    return { cam, angle, span: space * .6 };
  });
}

export function cameraRing(state) {
  const { cameras = [], paused, wait, phase, adjusting } = state;
  const path = (d, cls) => `<path class="${cls}" d="${d}"/>`;
  const arc = half => {
    const x = 21 * Math.sin(half * Math.PI / 180), y = 24 - 21 * Math.cos(half * Math.PI / 180);
    return `M${(24 - x).toFixed(2)} ${y.toFixed(2)}A21 21 0 0 1 ${(24 + x).toFixed(2)} ${y.toFixed(2)}`;
  };
  const arcs = cameraArcs(cameras).map(({ cam, angle, span }) => {
    const tone = paused ? 'idle' : adjusting === cam.id ? 'adjusting' : cam.need || cam.offline ? 'fault'
      : cam.agreement != null ? 'watch' : 'healthy';
    const segments = tone === 'fault' ? [-1, 0, 1].map(i =>
      `<g transform="rotate(${i * span * .39} 24 24)">${path(arc(span * .085), tone)}</g>`).join('')
      : path(arc(span / 2), tone);
    return `<g transform="rotate(${angle} 24 24)">${segments}</g>`;
  }).join('');
  let centre = '<g transform="translate(24 24)" stroke-width="1.9"><circle r="14"/><circle r="8"/><circle r="2.5" fill="currentColor"/></g>';
  if (paused) centre = path('M20 17V31M28 17V31', 'idle');
  else if (phase === 'remove') centre = path('M24 34V14M16 22L24 14 32 22', 'watch');
  else if (wait || adjusting != null) centre = path('M24 12A12 12 0 1 1 12 24', 'adjusting spin');
  else if (phase === 'partial') centre = path('M16 24h.1M24 24h.1M32 24h.1', 'watch');
  else if (phase === 'clear') centre = path('M14 24l7 7 13-14', 'healthy') + '<circle cx="24" cy="24" r="14" class="healthy ripple"/>';
  else if (cameras.some(c => c.need || c.offline)) centre = path('M24 14V26M24 33v.1', 'fault');
  return `<svg class="cam-ring" viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <g stroke-width="4">${arcs || '<circle cx="24" cy="24" r="21" class="idle" stroke-width="1.5"/>'}</g>
    <g stroke-width="4">${centre}</g></svg>`;
}

// Use the same clock face as the board, with 20 at twelve o'clock.
function cameraClock(angle) {
  if (!Number.isFinite(angle)) return '';
  const minutes = Math.round(angle / 2.5) * 5;
  return ` · ${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')}`;
}
// The sheet a tap on the chip opens. Pausing is its own labelled button; the chip itself never pauses.
export function camStatusSheet(state) {
  const kind = camChipKind(state);
  const lineup = new Set((state.lineup ?? []).map(c => c.id));
  const head = state.wait ? state.wait.note : state.omni ? (kind === 'paused' ? t('Target Omni scoring is paused.') : t('Target Omni scoring is on.'))
    : kind === 'paused' ? t('Camera scoring is paused for this game.')
    : kind === 'lineup' ? t('A camera needs lining up again.') : t('Camera scoring is on.');
  const cams = (state.cameras ?? []).map(c => {
    const tone = c.offline || lineup.has(c.id) ? 'warn' : c.agreement != null ? 'monitor' : 'ok';
    const label = c.offline ? t('Offline') : lineup.has(c.id) ? t('Needs line-up') : c.agreement != null ? t('{pct}% agree', { pct: c.agreement }) : t('Lined up');
    return `<li class="${tone}"><i class="cam-pip ${tone}"></i><span>${esc(c.name)}${cameraClock(c.bearing)}</span><b>${esc(label)}</b></li>`;
  }).join('');
  return `<div class="modal cam-sheet-back" data-act="cam-sheet-close"><div class="modal-card cam-sheet" role="dialog" aria-modal="true" aria-label="${esc(t('Camera status'))}">
    <h3>${esc(t('Cameras'))}</h3>
    ${cams ? cameraRing(state) : ''}
    <p class="cam-sheet-state ${kind}">${head}</p>
    ${cams ? `<ul class="cam-sheet-list">${cams}</ul>` : ''}
    <div class="modal-actions">
      <button class="ghost" data-esc data-act="cam-sheet-close">${t('Close')}</button>
      <button data-act="cam-sheet-cameras">${state.omni ? 'Target Omni' : t('Cameras')}</button>
      <button data-act="cam-sheet-toggle">${state.paused ? t('Resume scoring') : t('Pause scoring')}</button>
    </div></div></div>`;
}

// The in-game View sheet: the game's view options (simple scoreboard, TV view, typing scores, camera switches) in one
// dialog. It reuses the camera sheet's look. `root` is the app element, so node can test it with a stand-in.
// `title`: what the sheet is called. A phone's holds Bust and Quit as well, so it is "Options" there.
export function viewSheetHtml(optionsHtml, title = t('View')) {
  return `<div class="cam-sheet-back view-sheet-back modal" data-act="view-close"><div class="modal-card cam-sheet view-sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <h3>${esc(title)}</h3>
    <div class="view-opts">${optionsHtml}</div>
    <div class="modal-actions"><button class="ghost" data-act="view-close">${t('Close')}</button></div>
  </div></div>`;
}
const viewOpeners = new WeakMap();
export function openViewSheet(root, optionsHtml, title) {
  const existing = root.querySelector('.view-sheet-back');
  const active = globalThis.document?.activeElement;
  let keepAct = null, at = 0;
  if (existing) {
    at = existing.querySelector?.('.view-opts')?.scrollTop ?? 0;
    if (active && (active.closest?.('.view-sheet') || existing.contains?.(active))) {
      keepAct = active.getAttribute?.('data-act') ?? active.dataset?.act ?? null;
    }
    existing.remove();
  } else {
    viewOpeners.set(root, active ?? null);
  }
  root.insertAdjacentHTML('beforeend', viewSheetHtml(optionsHtml, title));
  if (at) root.querySelector('.view-opts').scrollTop = at;  // drawn again with the new states: where it was
  const kept = keepAct ? root.querySelector(`.view-sheet [data-act="${keepAct.replace(/["\\]/g, '\\$&')}"]`) : null;
  (kept ?? root.querySelector('.view-sheet .modal-actions button'))?.focus?.();
}
export function closeViewSheet(root) {
  const el = root.querySelector('.view-sheet-back');
  const opener = viewOpeners.get(root);
  viewOpeners.delete(root);
  if (el) {
    el.remove();
    if (opener && (opener.isConnected ?? root.contains?.(opener) ?? true)) opener.focus?.();
  }
  return !!el;
}
// A tap on the backdrop or Close closes; a tap inside the card (not on Close) does not.
export function viewSheetTap(root, target) {
  if (target.closest('.view-sheet') && !target.closest('[data-act="view-close"]:not(.view-sheet-back)')) return false;
  return closeViewSheet(root);
}

// Shared by first-run guidance and desktop startup. A saved calibration can
// outlive the camera that made it, or become invalid if the camera moves.
export function camerasAligned(status) {
  const cams = status?.cameras ?? [];
  return status?.scoring > 0 && cams.length > 0 &&
    cams.every(c => c.ok && c.points && !c.needs_lineup && !c.health && !c.diagnostics?.swap);
}
