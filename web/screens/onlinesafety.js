// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Blocking another player of an online room, and what stands in place of online play for an account
// that is suspended or has not agreed to its rules yet (server/onlinesafety.py, which refuses both).
import { getLang, t } from '../i18n.js';
import { account, api, esc, online, screen } from '../app.js';
import { renderGame } from './game.js';
import { playerBlockEnabled, playerReportsEnabled } from './home.js';
import { onlineAct, renderOnline } from './online.js';
import { openPlayerReport, othersIn, reportPlayerButton, roomNow, trapKeys } from './reportplayer.js';
import { renderTournament } from './tournament.js';

let sheet = null;
let opener = null;
// Blocked from here, and still not on our list: they had blocked us first, and the site keeps one block for two people.
// That is never told, so the button goes as it does for everybody else.
const unlisted = new Set();

// The others in the room who are not blocked already (by us: a block by them is never told).
function toBlock(seats = roomNow().seats) {
  const blocked = new Set([...(online.friends?.blocked ?? []).map(f => f.accountId), ...unlisted]);
  return othersIn(seats, account.account?.id).filter(p => !blocked.has(p.id));
}

// The button by a player (id), or for the room: then the sheet asks who, if there are several.
export function blockPlayerButton(id = null) {
  if (!playerBlockEnabled()) return '';
  const all = toBlock();
  const one = id ? all.find(p => p.id === id) : all.length === 1 ? all[0] : null;
  if (!all.length || (id && !one)) return '';
  return `<button type="button" class="ghost online-report" data-act="online-block"${id ? ` data-id="${esc(id)}"` : ''} aria-label="${esc(one ? t('Block {name}', { name: one.name }) : t('Block a player'))}">${t('Block')}</button>`;
}

// Beside "Report cheating" (reportplayer.js), once a match against somebody who was found is over or they have left it:
// the button says which match, as nothing on screen may hold its room any more.
export function blockFoundButton(roomId, seats) {
  const [other] = playerBlockEnabled() ? toBlock(seats) : [];
  if (!other) return '';
  return `<button type="button" class="ghost online-report" data-act="online-block" data-room="${esc(roomId)}" data-id="${esc(other.id)}" data-name="${esc(other.name)}" aria-label="${esc(t('Block {name}', { name: other.name }))}">${t('Block')}</button>`;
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
  const { room, id, name } = from?.dataset ?? {};
  const { id: roomId, found, seats } = room ? { id: room, found: true, seats: [{ controllerAccountId: id, displayName: name }] } : roomNow();
  let people = toBlock(seats);
  if (from?.dataset.id) people = people.filter(p => p.id === from.dataset.id);
  if (!roomId || !people.length) return;
  opener = from ?? null;
  // An open lobby is left; a match goes on, and a tournament's or league's lobby is theirs to play in.
  const leaves = online.room?.id === roomId && online.room.status === 'lobby' && !online.room.opts?.fixture;
  sheet = document.body.appendChild(document.createElement('div'));
  sheet.className = 'modal reportsheet';
  sheet.innerHTML = blockHtml(people, leaves, found);
  sheet.onclick = e => { if (e.target.closest?.('[data-block="close"]')) closeBlock(); };
  sheet.onsubmit = e => { e.preventDefault(); send(roomId, people, leaves); };
  trapKeys(sheet, closeBlock);
  (sheet.querySelector('select') ?? sheet.querySelector('[type="submit"]')).focus();
}

// found: they were found for each other (screens/findmatch.js).
export function blockHtml(people, leaves, found = false) {
  const one = people.length === 1 ? people[0] : null;
  return `<form class="modal-card" role="dialog" aria-modal="true" aria-labelledby="blockTitle" novalidate>
    <h1 id="blockTitle">${esc(one ? t('Block {name}', { name: one.name }) : t('Block a player'))}</h1>
    ${one ? '' : `<label for="blockWho">${t('Who?')}</label>
    <select id="blockWho" class="plain" required><option value="">${t('Choose…')}</option>${people.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`}
    ${found && one ? `<p>${esc(t("You won't be matched with {name} again.", { name: one.name }))}</p>` : ''}
    <p>${found ? t('Neither of you can join or invite the other. Reactions between you stop. They are not told.') : t('Neither of you can join or invite the other. Chat, voice and camera between you stop. They are not told.')}</p>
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
  online.loadFriends().then(list => {  // the button by them goes
    const listed = list?.blocked?.some(f => f.accountId === who.id);
    if (!listed) unlisted.add(who.id);
    if (screen === 'game') renderGame(); else if (!listed) draw();
  }).catch(() => {});
  for (const b of document.querySelectorAll('.leftask [data-act="online-block"]')) b.remove();  // (nothing draws that dialog again)
  if (leaves && online.room?.id === roomId) onlineAct('online-leave');
  if (sheet !== here) return;  // closed meanwhile
  here.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="blockTitle">
    <h1 id="blockTitle">${esc(t('{name} is blocked', { name: who.name }))}</h1>
    <p>${t('You can unblock them under Friends, on the Online screen.')}</p>
    <div class="modal-actions"><button type="button" class="primary" data-block="close">${t('Close')}</button></div></div>`;
  $('button').focus();
}

// ---------- both, during a match against somebody who was found (screens/findmatch.js) ----------
// One button in the row at the foot, the only one that every view has in sight. It sends nothing, and nor does the next press.
// (The keyboard finds its way back to it by itself, also when a dart has drawn it again meanwhile: web/focus.js.)
let choice = null;

export function safetyButton() {
  const [other] = othersIn(roomNow().seats, account.account?.id);
  if (!other || !(reportPlayerButton() || blockPlayerButton())) return '';
  return `<button type="button" class="ghost" data-act="online-safety" aria-haspopup="dialog" aria-label="${esc(t('Report or block {name}', { name: other.name }))}">${t('Report or block')}</button>`;
}

export function closeSafety() {
  choice?.remove();
  choice = null;
}

export function openSafety(from) {
  closeSafety();
  const [other] = othersIn(roomNow().seats, account.account?.id);
  if (!other) return;
  const name = esc(other.name), open = { report: openPlayerReport, block: openBlock };
  const blocked = !toBlock().length;
  choice = document.body.appendChild(document.createElement('div'));
  choice.className = 'modal reportsheet';
  choice.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="safetyTitle">
    <h1 id="safetyTitle">${t('Report or block {name}', { name })}</h1>
    <p class="muted">${t('The match goes on, and {name} is not told.', { name })}</p>
    <div class="view-opts">
      ${playerReportsEnabled() ? `<button type="button" class="ghost" data-safety="report">${t('Report {name}', { name })}<small>${t('For cheating, abuse or an offensive name. A person reads it.')}</small></button>` : ''}
      ${!playerBlockEnabled() ? '' : blocked ? `<p class="muted">${t('{name} is blocked', { name })}</p>`
    : `<button type="button" class="ghost" data-safety="block">${t('Block {name}', { name })}<small>${t("You won't be matched again, and reactions between you stop.")}</small></button>`}
    </div>
    <div class="modal-actions"><button type="button" class="primary" data-safety="close">${t('Keep playing')}</button></div></div>`;
  choice.onclick = e => {
    const what = e.target === choice ? 'close' : e.target.closest?.('[data-safety]')?.dataset.safety;
    if (!what) return;
    closeSafety();
    open[what]?.(from);
  };
  trapKeys(choice, closeSafety);
  choice.querySelector('[data-safety="close"]').focus();  // (pressed by accident: Enter goes on with the match)
}

// ---------- what stands in the way of online play ----------
let agreeing = { busy: false, error: '' };
let next = null;  // what they had pressed when they were asked for the rules: it goes on once they agree
export const onceAgreed = go => { next = go; };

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
  if (error) return;
  const go = next;
  next = null;
  go?.();
}
