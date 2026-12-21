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
  const kind = camChipKind(state);
  return kind === 'lineup' ? t('Needs line-up') : kind === 'paused' ? t('Paused') : kind === 'scoring' ? t('Scoring') : null;
}
// The sheet a tap on the chip opens. Pausing is its own labelled button; the chip itself never pauses.
export function camStatusSheet(state) {
  const kind = camChipKind(state);
  const lineup = new Set((state.lineup ?? []).map(c => c.id));
  const head = state.omni ? (kind === 'paused' ? t('Target Omni scoring is paused.') : t('Target Omni scoring is on.'))
    : kind === 'paused' ? t('Camera scoring is paused for this game.')
    : kind === 'lineup' ? t('A camera needs lining up again.') : t('Camera scoring is on.');
  const cams = (state.cameras ?? []).map(c => `<li class="${lineup.has(c.id) ? 'warn' : 'ok'}"><i class="cam-pip ${lineup.has(c.id) ? 'warn' : 'ok'}"></i><span>${esc(c.name)}</span><b>${lineup.has(c.id) ? t('Needs line-up') : t('Lined up')}</b></li>`).join('');
  return `<div class="modal cam-sheet-back" data-act="cam-sheet-close"><div class="modal-card cam-sheet" role="dialog" aria-modal="true" aria-label="${esc(t('Camera status'))}">
    <h3>${esc(t('Camera status'))}</h3>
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
export function viewSheetHtml(optionsHtml) {
  return `<div class="cam-sheet-back view-sheet-back modal" data-act="view-close"><div class="modal-card cam-sheet view-sheet" role="dialog" aria-modal="true" aria-label="${esc(t('View'))}">
    <h3>${esc(t('View'))}</h3>
    <div class="view-opts">${optionsHtml}</div>
    <div class="modal-actions"><button class="ghost" data-act="view-close">${t('Close')}</button></div>
  </div></div>`;
}
const viewOpeners = new WeakMap();
export function openViewSheet(root, optionsHtml) {
  const existing = root.querySelector('.view-sheet-back');
  const active = globalThis.document?.activeElement;
  let keepAct = null;
  if (existing) {
    if (active && (active.closest?.('.view-sheet') || existing.contains?.(active))) {
      keepAct = active.getAttribute?.('data-act') ?? active.dataset?.act ?? null;
    }
    existing.remove();
  } else {
    viewOpeners.set(root, active ?? null);
  }
  root.insertAdjacentHTML('beforeend', viewSheetHtml(optionsHtml));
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
