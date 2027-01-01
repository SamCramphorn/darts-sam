// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Reporting another player of an online room, or a message of theirs (server/playerreports.py).
// The app sends who, why, any words and which message; the server adds the chat itself.
// Nothing about it is shown to anyone else in the room.
import { t } from '../i18n.js';
import { isRandomMatch } from '../online.js';
import { account, api, esc, match, online, screen } from '../app.js';
import { findMatchEnabled, playerReportsEnabled } from './home.js';

const TEXT_MAX = 500;  // as the server keeps
const reasons = () => [
  ['abuse', t('Abuse, threats or hate')],
  ['name', t('Offensive name')],
  ['media', t('Something offensive on camera or voice')],
  ['cheating', t('Cheating or false scores')],
  ['other', t('Something else')],
];

let sheet = null;
let opener = null;
let ended = null;  // the room that has just closed: {id, seats, found, scored}

// The room on screen: a match under way has its own copy of the seats.
// found: its two players were found for each other (screens/findmatch.js), so they had no chat, voice or camera.
// scored: its match goes with a report (server/playerreports.py: any X01, while finding a match is on).
export const roomNow = () => screen === 'game' && match?.online
  ? { id: match.online.roomId, seats: match.online.seats ?? [], found: isRandomMatch(match), scored: match.gameId === 'x01' }
  : { id: online.room?.id ?? null, seats: online.room?.seats ?? [], found: isRandomMatch(online.room), scored: online.room?.gameId === 'x01' };

// The other accounts in the room, each once, by the name on their own seat rather than a guest's.
export function othersIn(seats, myId) {
  const found = new Map();
  for (const s of seats ?? []) {
    const id = s.controllerAccountId;
    if (!id || id === myId || (found.has(id) && s.isGuest)) continue;
    found.set(id, s.displayName);
  }
  return [...found].map(([id, name]) => ({ id, name }));
}

// The button by a player (id), or for the room: then the sheet asks who, if there are several.
export function reportPlayerButton(id = null) {
  if (!playerReportsEnabled()) return '';
  const all = othersIn(roomNow().seats, account.account?.id);
  const one = id ? all.find(p => p.id === id) : all.length === 1 ? all[0] : null;
  if (!all.length || (id && !one)) return '';
  return `<button type="button" class="ghost online-report" data-act="online-report"${id ? ` data-id="${esc(id)}"` : ''} aria-label="${esc(one ? t('Report {name}', { name: one.name }) : t('Report a player'))}">${t('Report')}</button>`;
}

// The room closed with somebody else in it: the words that say so offer a report too, as its page is gone.
export function roomEnded(id, seats, found = false, scored = false) {
  ended = { id, seats: seats ?? [], found, scored };
  const words = sheet?.querySelector('.reportgoes');  // begun before they left: its chat has gone meanwhile
  if (words && !found) words.textContent = goes(true, { scored });
}
export function reportEndedButton() {
  const all = othersIn(ended?.seats, account.account?.id);
  if (!playerReportsEnabled() || !all.length) return '';
  return `<button type="button" class="ghost online-report" data-act="online-report" data-ended="1">${esc(all.length === 1 ? t('Report {name}', { name: all[0].name }) : t('Report a player'))}</button>`;
}

// After a match against somebody who was found: the same sheet, with that reason chosen. The button says which match,
// as it may be yesterday's.
export function reportCheatingButton(roomId, seats) {
  const [other] = othersIn(seats, account.account?.id);
  if (!playerReportsEnabled() || !other) return '';
  return `<button type="button" class="ghost online-report" data-act="online-report" data-why="cheating" data-room="${esc(roomId)}" data-id="${esc(other.id)}" data-name="${esc(other.name)}">${t('Report cheating')}</button>`;
}

// The button on a chat message of somebody else's.
export function reportMessageButton(m) {
  if (!playerReportsEnabled() || !m.id || !m.fromAccountId || m.fromAccountId === account.account?.id) return '';
  return `<button type="button" class="link online-report-msg" data-act="online-report" data-id="${esc(m.fromAccountId)}" data-msg="${esc(m.id)}" aria-label="${esc(t('Report this message from {name}', { name: m.fromName || t('Player') }))}">${t('Report')}</button>`;
}

// The keyboard stays in the sheet, and Escape closes it. (Also of the sheet for a block, onlinesafety.js.)
export function trapKeys(el, close) {
  el.onkeydown = e => {
    e.stopPropagation();  // (a letter typed here is not a score)
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (e.key !== 'Tab') return;
    const all = [...el.querySelectorAll('select, textarea, button:not([disabled])')];
    const end = e.shiftKey ? all[0] : all.at(-1);
    if (document.activeElement !== end) return;
    e.preventDefault();
    (e.shiftKey ? all.at(-1) : all[0]).focus();
  };
}

export function closePlayerReport() {
  if (!sheet) return;
  sheet.remove();
  sheet = null;
  // the screen behind may have been drawn again since: the same button there, if so
  const act = opener?.dataset;
  const again = opener?.isConnected ? opener : act && [...document.querySelectorAll('[data-act="online-report"]')]
    .find(b => b.dataset.id === act.id && b.dataset.msg === act.msg && b.dataset.why === act.why);
  // (they left while the sheet was open: that dialog is what is on screen now)
  const left = opener?.closest?.('.leftask') ? null : document.querySelectorAll('.leftask .primary')[0];
  (left ?? again)?.focus?.();
  opener = null;
}

export function openPlayerReport(from) {
  if (!playerReportsEnabled()) return;
  closePlayerReport();
  const over = !!from?.dataset.ended, why = from?.dataset.why ?? '';
  const { id: roomId, seats, found, scored } = why ? { id: from.dataset.room, seats: [{ controllerAccountId: from.dataset.id, displayName: from.dataset.name }], found: true }
    : over ? ended : roomNow();
  const said = from?.dataset.msg ? online.chat.find(m => m.id === from.dataset.msg) : null;
  let people = othersIn(seats, account.account?.id);
  // (somebody who wrote and has left the room since is only in its chat)
  if (from?.dataset.id) people = [people.find(p => p.id === from.dataset.id) ?? { id: from.dataset.id, name: said?.fromName || t('Player') }];
  if (!roomId || !people.length) return;
  opener = from ?? null;
  sheet = document.body.appendChild(document.createElement('div'));
  sheet.className = 'modal reportsheet';
  sheet.innerHTML = sheetHtml(people, said, over, { found, scored, why });
  sheet.onclick = e => { if (e.target.closest?.('[data-report="close"]')) closePlayerReport(); };
  sheet.onsubmit = e => { e.preventDefault(); send(roomId, people, said, found); };
  trapKeys(sheet, closePlayerReport);
  sheet.querySelector('select').focus();
  // Which kind of screen, as counted() in app.js tells it: never who, which room or why.
  try { window.dartsCount?.('/report-player'); } catch { /* counting never gets in the way */ }
}

// The site drops a room's chat as it closes (web/privacy.html), so a report made after that goes without.
function goes(over, { found, scored, name } = {}) {
  if (found) return esc(t('This goes to the people who run the site, with the match: every visit, how it was entered, and both averages. A person reads it before anything is done. {name} is not told. It is deleted after 60 days.', { name }));
  if (scored && findMatchEnabled()) {
    return over ? t("This goes to the people who run the site, with the match: every visit, how it was entered, and the players' averages. The room has closed and its chat is gone, so write what happened. Nobody in the room is told. It is deleted after 60 days.")
      : t("This goes to the people who run the site, with the room's latest chat messages and the match: every visit, how it was entered, and the players' averages. Nobody in the room is told. It is deleted after 60 days.");
  }
  return over ? t('This goes to the people who run the site. The room has closed and its chat is gone, so write what happened. Nobody in the room is told. It is deleted after 60 days.')
    : t("This goes to the people who run the site, with the room's latest chat messages. Nobody in the room is told. It is deleted after 60 days.");
}

// found, scored: as roomNow has them. why: the reason that is chosen already, and first. (Between two who were found for
// each other false scores come first anyway: it is what a stranger can do to them there.)
export function sheetHtml(people, said, over = false, { found = false, scored = false, why = '' } = {}) {
  const one = people.length === 1 ? people[0] : null;
  const all = reasons().filter(([v]) => !found || v !== 'media');
  const first = why || (found ? 'cheating' : ''), whys = [...all.filter(([v]) => v === first), ...all.filter(([v]) => v !== first)];
  const pick = (id, label, options, chosen = '') => `<label for="${id}">${label}</label>
    <select id="${id}" class="plain" required><option value="">${t('Choose…')}</option>${options.map(([v, words]) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(words)}</option>`).join('')}</select>`;
  return `<form class="modal-card" role="dialog" aria-modal="true" aria-labelledby="reportTitle" novalidate>
    <h1 id="reportTitle">${esc(one ? t('Report {name}', { name: one.name }) : t('Report a player'))}</h1>
    ${said ? `<p class="reportsaid">${esc(said.text)}</p>` : ''}
    ${one ? '' : pick('reportWho', t('Who?'), people.map(p => [p.id, p.name]))}
    ${pick('reportWhy', t('What is wrong?'), whys, why)}
    <label for="reportText">${t('Anything to add? (optional)')}</label>
    <textarea id="reportText" rows="3" maxlength="${TEXT_MAX}"></textarea>
    <p class="muted small reportgoes">${goes(over, { found, scored, name: one?.name })}</p>
    <p class="warn small" role="alert" hidden></p>
    <div class="modal-actions"><button type="submit" class="primary">${t('Send report')}</button>
      <button type="button" data-report="close">${t('Cancel')}</button></div></form>`;
}

// Why it wasn't taken, from the status: the server's own words are English only.
export function refusal(status) {
  if (status === 429) return t('You have sent several reports. Try again later.');
  if (status === 401) return t('Sign in first.');
  if (status === 400 || status === 403 || status === 404) return t('This player can no longer be reported from here.');
  return t('Could not send the report. Check your connection and try again.');
}

async function send(roomId, people, said, found) {
  const here = sheet, $ = s => here.querySelector(s);
  const button = $('[type="submit"]'), alert = $('[role="alert"]');
  const problem = words => { alert.textContent = words; alert.hidden = !words; };
  if (button.disabled) return;
  const accountId = people.length === 1 ? people[0].id : $('#reportWho').value;
  const reason = $('#reportWhy').value;
  if (!accountId || !reason) {
    problem(accountId ? t('Choose what is wrong.') : t('Choose a player.'));
    return $(accountId ? '#reportWhy' : '#reportWho').focus();
  }
  problem('');
  button.disabled = true;
  button.textContent = t('Sending…');
  try {
    await api(`/rooms/${encodeURIComponent(roomId)}/report`, 'POST', {
      accountId, reason, text: $('#reportText').value.trim() || null, messageId: said?.id ?? null,
    });
  } catch (e) {
    button.disabled = false;
    button.textContent = t('Send report');
    return problem(refusal(e?.status));
  }
  if (sheet !== here) return;  // closed meanwhile
  here.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="reportTitle">
    <h1 id="reportTitle">${t('Report sent')}</h1>
    <p>${t('Thank you. It has gone to the people who run the site.')}</p>${found ? `
    <p>${esc(t("You won't be matched with {name} for 60 days.", { name: people[0].name }))}</p>` : ''}
    <div class="modal-actions"><button type="button" class="primary" data-report="close">${t('Close')}</button></div></div>`;
  $('button').focus();
}
