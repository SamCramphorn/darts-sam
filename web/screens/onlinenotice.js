// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// An online match in Simple mode or the TV view (flag onlineNotices). Neither has room for its chat, reactions and call:
// a notice over the title row says when something comes in, a button beside View counts the messages not read yet, and
// either opens all of it in a sheet.

import { announce } from '../announce.js';
import { t } from '../i18n.js';
import { isRandomMatch } from '../online.js';
import { $app, account, esc, match, online, rtc, screen } from '../app.js';
import { isOnlineMatch, reactionsHidden, renderGame, viewHidesOnline } from './game.js';
import { onlineFeature } from './home.js';

const SHORT = 4000, LONG = 8000;  // ms: a reaction, and what may be worth walking over for
const STATES = new Set(['playing', 'confirming', 'finished', 'disputed']);  // when there is something to open
let notice = null;  // what has just come in: {id: the match's, who, what, at, call, own}
let timer = 0;
let open = false;  // the sheet, together with online.chatOpen: "Hide chat" and another room clear that
let calls = new Map();  // by account: whose microphone (1) and camera (2) were on at the last change

const mine = id => id === (match?.online?.myAccountId ?? account.account?.id ?? null);
const sheetOpen = () => open && online.chatOpen;
const all = () => (isRandomMatch(match) ? t('Reactions') : t('Chat'));  // what there is (a stranger can't write or call)

// Is the match's chat out of sight, with the notice and the button in its place? hidden: what renderGame already knows.
export const chatTucked = hidden => isOnlineMatch(match) && STATES.has(match.online.status) && onlineFeature('onlineNotices')
  && (hidden ?? viewHidesOnline());

function put(who, what, ms, more) {
  clearTimeout(timer);
  timer = setTimeout(() => { notice = null; if (screen === 'game' && match) renderGame(); }, ms);
  notice = { id: match.id, who, what, at: Date.now(), ...more };
  if (screen === 'game') renderGame();
}
const upNow = () => notice?.id === match.id && (notice.call || !reactionsHidden()) ? notice : null;
export function reactionNotice(from, pill) {  // (my own comes back too: the sheet it was sent from says it has gone)
  announce(`${from.name}: ${t(pill.label)}`);
  put(from.name, `${pill.emoji} ${t(pill.label)}`, SHORT, { own: mine(from.id) });
}
export function chatNotice() {  // (app.js has read the message out)
  const said = online.chatOpen ? null : online.chat.at(-1);
  if (said?.text && !mine(said.fromAccountId)) put(said.fromName || t('Player'), `💬 ${said.text}`, LONG);
  else renderGame();
}
// At every change of the call. Somebody's microphone is heard, and their camera missed, without a word of whose it is.
export function callNotice() {
  const was = calls;
  calls = new Map(Object.values(rtc.peers).map(p => [p.accountId, (p.audio ? 1 : 0) + (p.video ? 2 : 0)]));
  if (screen !== 'game' || !chatTucked()) return;
  for (const [id, on] of calls) {
    const fresh = on & ~(was.get(id) ?? 0);
    if (!fresh || mine(id)) continue;
    const who = match.online.seats?.find(s => s.controllerAccountId === id && !s.isGuest)?.displayName || t('Player');
    const [icon, what] = fresh & 2 ? ['📹', t('Video')] : ['🎤', t('Voice chat')];
    announce(`${who}: ${what}`);
    put(who, `${icon} ${what}`, LONG, { call: true });
  }
}

export function noticeHtml() {
  const n = sheetOpen() ? null : upNow();
  return n && !n.own ? `<button type="button" class="chat-notice" data-act="online-chat-sheet" style="--age:${Date.now() - n.at}"><span><b>${esc(n.who)}</b> ${esc(n.what)}</span></button>` : '';
}
export function chatButtonHtml() {
  const unread = online.chatUnread, on = s => s.audio || s.video;
  const mark = unread > 0 ? ` <span class="online-chat-badge">${unread > 99 ? '99+' : unread}</span>`
    : on(rtc.localState) || Object.values(rtc.peers).some(on) ? '<i class="micdot" aria-hidden="true"></i>' : '';  // a call is on
  return `<button class="ghost" data-act="online-chat-sheet" aria-haspopup="dialog">${all()}${mark}</button>`;
}

// The sheet as it should be, after every drawing of the match. panels(): the chat, the reactions and the call; null when
// they are on the match screen itself. (Not drawn in the side panel, which is shrunk when it is too tall: fit in app.js.)
export function drawChatSheet(panels) {
  if (!panels) open = false;
  else if (online.chatOpen && !open) online.setChatOpen(false);  // it was open in the ordinary view: from here on, count
  let sheet = $app.querySelector('.chat-sheet-back');
  if (!sheetOpen()) return sheet?.remove();
  if (!sheet) {
    $app.insertAdjacentHTML('beforeend', `<div class="modal chat-sheet-back" data-act="online-chat-sheet-close">
      <div class="modal-card chat-sheet" data-act="online-chat-sheet-in" role="dialog" aria-modal="true" aria-label="${esc(all())}">
        <div class="chat-sheet-head"><h3>${all()}</h3><span></span></div>
        <div class="chat-sheet-in"></div>
        <div class="modal-actions"><button class="ghost" data-esc data-act="online-chat-sheet-close">${t('Close')}</button></div>
      </div></div>`);
    sheet = $app.querySelector('.chat-sheet-back');
  }
  const n = upNow(), html = panels(), inside = sheet.querySelector('.chat-sheet-in');
  sheet.querySelector('.chat-sheet-head span').textContent = n ? `${n.who} ${n.what}` : '';
  // What is being typed is no change, nor is who is speaking (rtc.js marks that): a phone puts its keyboard away when
  // the box is drawn anew.
  const shown = html.replace(/ value="[^"]*"/, '').replace(/ speaking"/g, '"');
  if (inside.shown === shown) return;
  inside.innerHTML = html;
  inside.shown = shown;
  const list = inside.querySelector('.online-chat-list');
  if (list) list.scrollTop = list.scrollHeight;  // at the newest (a dart that comes in leaves somebody reading further up alone)
}
export function chatSheetAct(act) {
  if (act === 'online-chat-sheet-in') return;  // a tap in the sheet, on none of its buttons
  open = online.setChatOpen(act === 'online-chat-sheet');
  if (open) notice = null;
  renderGame();
  if (!open) return;  // (the keyboard goes back to the button by itself: focus.js)
  const box = globalThis.matchMedia?.('(pointer: coarse)').matches ? null : document.getElementById('online-chat-input');
  (box ?? $app.querySelector('.chat-sheet [data-esc]'))?.focus();
}
