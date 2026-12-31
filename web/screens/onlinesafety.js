// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Blocking another player of an online room, and what stands in place of online play for an account
// that is suspended or has not agreed to its rules yet (server/onlinesafety.py, which refuses both).
import { getLang, t } from '../i18n.js';
import { account, api, esc, online, screen } from '../app.js';
import { renderGame } from './game.js';
import { playerBlockEnabled } from './home.js';
import { onlineAct, renderOnline } from './online.js';
import { othersIn, roomNow, trapKeys } from './reportplayer.js';
import { renderTournament } from './tournament.js';

let sheet = null;
let opener = null;

// The others in the room who are not blocked already (by us: a block by them is never told).
function toBlock() {
  const blocked = new Set((online.friends?.blocked ?? []).map(f => f.accountId));
  return othersIn(roomNow().seats, account.account?.id).filter(p => !blocked.has(p.id));
}

// The button by a player (id), or for the room: then the sheet asks who, if there are several.
export function blockPlayerButton(id = null) {
  if (!playerBlockEnabled()) return '';
  const all = toBlock();
  const one = id ? all.find(p => p.id === id) : all.length === 1 ? all[0] : null;
  if (!all.length || (id && !one)) return '';
  return `<button type="button" class="ghost online-report" data-act="online-block"${id ? ` data-id="${esc(id)}"` : ''} aria-label="${esc(one ? t('Block {name}', { name: one.name }) : t('Block a player'))}">${t('Block')}</button>`;
}

export function closeBlock() {
  if (!sheet) return;
  sheet.remove();
  sheet = null;
  if (opener?.isConnected) opener.focus?.();
  opener = null;
}

export function openBlock(from) {
  if (!playerBlockEnabled()) return;
  closeBlock();
  const { id: roomId } = roomNow();
  let people = toBlock();
  if (from?.dataset.id) people = people.filter(p => p.id === from.dataset.id);
  if (!roomId || !people.length) return;
  opener = from ?? null;
  // An open lobby is left; a match goes on, and a tournament's or league's lobby is theirs to play in.
  const leaves = online.room?.id === roomId && online.room.status === 'lobby' && !online.room.opts?.fixture;
  sheet = document.body.appendChild(document.createElement('div'));
  sheet.className = 'modal reportsheet';
  sheet.innerHTML = blockHtml(people, leaves);
  sheet.onclick = e => { if (e.target.closest?.('[data-block="close"]')) closeBlock(); };
  sheet.onsubmit = e => { e.preventDefault(); send(roomId, people, leaves); };
  trapKeys(sheet, closeBlock);
  (sheet.querySelector('select') ?? sheet.querySelector('[type="submit"]')).focus();
}

export function blockHtml(people, leaves) {
  const one = people.length === 1 ? people[0] : null;
  return `<form class="modal-card" role="dialog" aria-modal="true" aria-labelledby="blockTitle" novalidate>
    <h1 id="blockTitle">${esc(one ? t('Block {name}', { name: one.name }) : t('Block a player'))}</h1>
    ${one ? '' : `<label for="blockWho">${t('Who?')}</label>
    <select id="blockWho" class="plain" required><option value="">${t('Choose…')}</option>${people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`}
    <p>${t('Neither of you can join or invite the other. Chat, voice and camera between you stop. They are not told.')}</p>
    ${leaves ? `<p>${t('You will leave this room.')}</p>` : ''}
    <p class="warn small" role="alert" hidden></p>
    <div class="modal-actions"><button type="submit" class="primary">${t('Block')}</button>
      <button type="button" data-block="close">${t('Cancel')}</button></div></form>`;
}

async function send(roomId, people, leaves) {
  const here = sheet, $ = s => here.querySelector(s);
  const button = $('[type="submit"]'), alert = $('[role="alert"]');
  const problem = words => { alert.textContent = words; alert.hidden = !words; };
  if (button.disabled) return;
  const who = people.length === 1 ? people[0] : people.find(p => p.id === $('#blockWho').value);
  if (!who) {
    problem(t('Choose a player.'));
    return $('#blockWho').focus();
  }
  problem('');
  button.disabled = true;
  try {
    await api(`/rooms/${encodeURIComponent(roomId)}/block`, 'POST', { accountId: who.id });
  } catch (e) {
    button.disabled = false;
    return problem([400, 403, 404].includes(e?.status) ? t('This player can no longer be blocked from here.')
      : t('Could not block the player. Check your connection and try again.'));
  }
  online.loadFriends().then(() => { if (screen === 'game') renderGame(); }).catch(() => {});  // the button by them goes
  if (leaves && online.room?.id === roomId) onlineAct('online-leave');
  if (sheet !== here) return;  // closed meanwhile
  here.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="blockTitle">
    <h1 id="blockTitle">${esc(t('{name} is blocked', { name: who.name }))}</h1>
    <p>${t('You can unblock them under Friends, on the Online screen.')}</p>
    <div class="modal-actions"><button type="button" class="primary" data-block="close">${t('Close')}</button></div></div>`;
  $('button').focus();
}

// ---------- what stands in the way of online play ----------
let agreeing = { busy: false, error: '' };

// '' for an account that may play.
export function gateHtml() {
  if (account.account?.suspended) return `<div class="online-card online-notice">
    <h2>${t('Suspended from online play')}</h2>
    <p>${t('Your account is suspended from online play. You can still play on your own board.')}</p>
    <p class="muted">${t('If you think this is a mistake, write to {email}.', { email: '<a href="mailto:hello@dartssam.co.uk">hello@dartssam.co.uk</a>' })}</p>
  </div>`;
  if (!account.rulesDue) return '';
  return `<div class="online-card online-notice">
    <h2>${t('Rules for Online play')}</h2>
    <p>${t('Before you play other people, read the rules and agree to them.')}</p>
    ${agreeing.error ? `<p class="warn small" role="alert">${esc(agreeing.error)}</p>` : ''}
    <div class="row"><a class="linkopen" href="terms.html" target="_blank" rel="noopener">${t('Read the rules')}${getLang() === 'en' ? '' : ` ${t('(in English)')}`}</a>
      <button class="primary" data-act="online-rules-agree" ${agreeing.busy ? 'disabled' : ''}>${t('I agree to the rules')}</button></div>
  </div>`;
}

const draw = () => { if (screen === 'online') renderOnline(); else if (screen === 'tournament') renderTournament(); };

export async function agreeRules() {
  if (agreeing.busy || !account.rulesDue) return;
  agreeing = { busy: true, error: '' };
  draw();
  let error = '';
  try {
    await api('/online-rules', 'POST', { version: account.rulesDue });
    account.rulesAgreed();
  } catch (e) {
    error = e?.status === 409 ? t('The rules have changed. Read them again.') : t('Could not save your answer. Try again.');
    if (e?.status === 409) await account.load();  // (the version to say yes to)
  }
  agreeing = { busy: false, error };
  draw();
}
