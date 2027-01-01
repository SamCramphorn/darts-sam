// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The other player left an online match (or ended it while you were away): a dialog
// over whatever is on screen, the score still behind it, until one of its buttons.
import { t } from '../i18n.js';
import { esc } from '../app.js';

const QUIET = 400;  // ms: it comes up where the player was tapping the board
let ask = null;

export const leftOpen = () => !!ask;
export function closeLeft() { ask?.remove(); ask = null; }

// next: what the first button says (a tournament's match goes back to its tournament).
// only: that button alone (a league's match). report: the button to report who left ('' for none).
// rate: the stars for who left ('' for none, screens/findmatch.js); one that is pressed leaves the dialog open.
// still: the keyboard waits on the dialog, not on a button: Enter or Space meant for a score must not start a search.
export function openLeft({ title, line, next = t('New match'), only = false, report = '', rate = '', still = false }, { onNew, onBack, onReport, onStar }) {
  closeLeft();
  const opened = Date.now();
  // (a report begun before they left stays on top, to be finished)
  const sheet = document.querySelector('.reportsheet');
  ask = document.body.insertBefore(document.createElement('div'), sheet);
  ask.className = 'modal leftask';
  ask.innerHTML = `<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="leftTitle" aria-describedby="leftText"${still ? ' tabindex="-1"' : ''}>
    <h1 id="leftTitle">${esc(title)}</h1>
    <p class="muted" id="leftText">${esc(line)}</p>${rate}
    <div class="modal-actions"><button class="primary" type="button" data-left="new">${esc(next)}</button>${only ? '' : `
      <button type="button" data-left="back">${t('Back to Online')}</button>`}</div>${report}</div>`;
  const buttons = [...ask.querySelectorAll('[data-left]')], all = [...ask.querySelectorAll('button')];
  const answer = fn => {
    if (Date.now() - opened < QUIET) return;
    closeLeft();
    fn();
  };
  buttons[0].onclick = () => answer(onNew);
  if (!only) buttons[1].onclick = () => answer(onBack);
  const stars = [...ask.querySelectorAll('.mm-stars button')];
  for (const b of stars) b.onclick = () => { if (Date.now() - opened >= QUIET) onStar(b); };
  for (const b of all) if (!buttons.includes(b) && !stars.includes(b)) b.onclick = () => onReport(b);  // (outside the page's own click handler)
  ask.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); return answer(only ? onNew : onBack); }
    if (e.key === 'Tab') {
      e.preventDefault();
      const on = all.filter(b => !b.disabled && b.isConnected !== false), at = on.indexOf(document.activeElement);  // (blocked meanwhile: that button has gone)
      on.at(at < 0 && e.shiftKey ? -1 : (at + (e.shiftKey ? -1 : 1)) % on.length).focus();
    }
  };
  if (!sheet) (still ? ask.querySelector('.modal-card') : buttons[0]).focus();
}
