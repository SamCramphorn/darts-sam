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
  const head = kind === 'paused' ? t('Camera scoring is paused for this game.')
    : kind === 'lineup' ? t('A camera needs lining up again.') : t('Camera scoring is on.');
  const cams = (state.cameras ?? []).map(c => `<li class="${lineup.has(c.id) ? 'warn' : 'ok'}"><i class="cam-pip ${lineup.has(c.id) ? 'warn' : 'ok'}"></i><span>${esc(c.name)}</span><b>${lineup.has(c.id) ? t('Needs line-up') : t('Lined up')}</b></li>`).join('');
  return `<div class="cam-sheet-back" data-act="cam-sheet-close"><div class="cam-sheet" role="dialog" aria-modal="true" aria-label="${esc(t('Camera status'))}">
    <h3>${esc(t('Camera status'))}</h3>
    <p class="cam-sheet-state ${kind}">${head}</p>
    ${cams ? `<ul class="cam-sheet-list">${cams}</ul>` : ''}
    <div class="cam-sheet-btns">
      <button data-act="cam-sheet-toggle">${state.paused ? t('Resume scoring') : t('Pause scoring')}</button>
      <button class="ghost" data-act="cam-sheet-close">${t('Close')}</button>
    </div></div></div>`;
}
