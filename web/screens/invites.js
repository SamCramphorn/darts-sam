// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The bell's list: the invites that can still be answered. A row whose room goes while the list
// is open stays where it is, without its buttons, so nothing moves under a finger.
import { fmtTime, t } from '../i18n.js';
import { connected, esc, match, online, openWallBoard, refreshBell } from '../app.js';
import { wearBellHtml } from './boardspanel.js';
import { confirmNewGame, isOnlineMatch } from './game.js';
import { leagueNewsAct, leagueNewsHtml, loadLeagueNews } from './leagues.js';
import { acceptInvite, roomOptsSummary } from './online.js';
import { cupAct, cupNewsHtml, loadCupNews } from './onlinetour.js';

let sheet = null;
let rows = [];      // {invite, state: '' | 'busy' | 'started' | 'closed', error}
let opener = null;

// Why joining failed, from the status and the server's own words (which are English only).
export function joinRefusal(e) {
  const detail = e?.message ?? '';
  if (e?.status === 404 || /no longer open/i.test(detail)) return 'This room has closed.';
  if (/started/i.test(detail)) return 'This match has started.';
  if (/full/i.test(detail)) return 'This room is full.';
  if (/another active room/i.test(detail)) return 'You are in another room. Leave it first.';
  return "Couldn't join just now. Check your connection and press Accept again.";
}

export function closeInvites() {
  if (!sheet) return;
  sheet.remove();
  sheet = null;
  rows = [];
  opener?.focus?.();
}

export function openInvites(from) {
  closeInvites();
  opener = from ?? null;
  rows = online.invites.map(invite => ({ invite, state: '' }));
  sheet = document.body.appendChild(document.createElement('div'));
  sheet.className = 'modal invitesheet';
  sheet.onclick = e => {
    if (e.target === sheet) return closeInvites();
    const button = e.target.closest?.('button');
    if (button?.dataset.league) {  // a league's row: it leads to the league, or says no to it
      const what = { ...button.dataset };
      if (what.league !== 'decline') closeInvites();
      return Promise.resolve(leagueNewsAct(what)).then(() => { if (sheet) draw(); });
    }
    if (button?.dataset.cup) {  // a tournament match: to its room
      const { cup: id, slot } = button.dataset;
      closeInvites();
      return cupAct('tour-cup-ready', { id, slot });
    }
    if (button?.dataset.wearOpen) {
      closeInvites();
      return openWallBoard();
    }
    if (button) answer(button.dataset.answer, button.dataset.id);
  };
  sheet.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); return closeInvites(); }
    if (e.key !== 'Tab') return;
    const all = [...sheet.querySelectorAll('button:not([disabled])')];
    e.preventDefault();
    all[(all.indexOf(document.activeElement) + (e.shiftKey ? all.length - 1 : 1)) % all.length]?.focus();
  };
  draw();
  (sheet.querySelector('button.primary:not([disabled])') ?? sheet.querySelector('[data-answer="close"]')).focus();
  online.loadInvites();
  loadLeagueNews().then(() => { if (sheet) draw(); });
  loadCupNews().then(changed => { if (changed) { refreshBell(); if (sheet) draw(); } });
}

// The list changed on the server (a new invite, a room started or closed).
export function refreshInvites() {
  if (!sheet) return;
  const now = new Map(online.invites.map(i => [i.roomId, i]));
  rows = rows.filter(r => r.state === 'started' || r.state === 'closed' || now.has(r.invite.roomId));
  for (const r of rows) {
    const invite = now.get(r.invite.roomId);
    if (invite?.gone) r.state = invite.gone === 'started' ? 'started' : 'closed';
    else if (invite) r.invite = invite;
  }
  for (const invite of now.values()) {
    if (!invite.gone && !rows.some(r => r.invite.roomId === invite.roomId)) rows.push({ invite, state: '' });
  }
  draw();
}

async function answer(what, roomId) {
  if (what === 'close') return closeInvites();
  const row = rows.find(r => r.invite.roomId === roomId);
  if (!row) return;
  if (what === 'decline') {
    const index = rows.indexOf(row);
    rows.splice(index, 1);
    draw();
    const next = rows[index]?.invite.roomId;
    (sheet.querySelector(`[data-answer="accept"][data-id="${next}"]`) ?? sheet.querySelector('[data-answer="close"]')).focus();
    online.declineInvite(roomId).catch(() => online.loadInvites());
    return;
  }
  // A game open at home would be replaced by the match: ask first. (In an online one, the site refuses.)
  if (match && !isOnlineMatch(match)) return confirmNewGame(() => accept(row));
  return accept(row);
}

async function accept(row) {
  row.state = 'busy';
  row.error = '';
  if (sheet) draw();
  try {
    await acceptInvite(row.invite.code);
    closeInvites();
  } catch (e) {
    row.error = joinRefusal(e);
    row.state = row.error === 'This room has closed.' ? 'closed' : row.error === 'This match has started.' ? 'started' : '';
    if (sheet) draw();
  }
}

function rowHtml({ invite, state, error }) {
  const id = esc(invite.roomId);
  const gone = state === 'closed' ? 'This room has closed.' : state === 'started' ? 'This match has started.' : '';
  const off = state === 'busy' || !connected ? 'disabled' : '';
  return `<li class="online-friend-row"><span class="online-wizard-summary-main"><b>${esc(invite.from.nickname)}</b>
    <span class="muted small">${esc(roomOptsSummary(invite))} · ${esc(fmtTime(invite.sentAt, { hour: '2-digit', minute: '2-digit' }))}</span></span>
    ${gone ? `<p class="muted small">${t(gone)}</p>` : `${error ? `<p class="warn small" role="alert">${t(error)}</p>` : ''}
    <div class="modal-actions"><button type="button" class="primary" data-answer="accept" data-id="${id}" ${off}>${t('Accept')}</button>
      <button type="button" data-answer="decline" data-id="${id}" ${off}>${t('Decline')}</button></div>`}</li>`;
}

function draw() {
  const focused = sheet.contains(document.activeElement) ? document.activeElement.dataset : null;
  const cups = cupNewsHtml(), league = leagueNewsHtml(), wear = wearBellHtml();
  sheet.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="invTitle">
    <h1 id="invTitle">${t('Invites')}</h1>
    ${!connected && rows.length ? `<p class="muted">${t('You are offline. You can answer when you are back.')}</p>` : ''}
    ${rows.length || cups || league || wear ? `<ul class="online-friends-list">${wear}${cups}${league}${rows.map(rowHtml).join('')}</ul>`
    : `<p class="muted">${t('No invites. When a friend invites you, it waits here until their room closes.')}</p>`}
    <div class="modal-actions"><button type="button" data-answer="close">${t('Close')}</button></div></div>`;
  if (focused?.answer) sheet.querySelector(`[data-answer="${focused.answer}"]${focused.id ? `[data-id="${focused.id}"]` : ''}`)?.focus();
}
