// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Closest to the bull for the first throw online. Both players throw one dart on their own board;
// the server holds each dart until both are in and says who won (server/rooms.py _on_bull_dart).
// This screen shows the throw-off and sends only the dart thrown here.
import { buildBoard, bullFar } from '../board.js';
import { t } from '../i18n.js';
import { $app, account, connected, esc, fit, liveLine, online, refreshStatus, rtc, say, screen, setScreen } from '../app.js';
import { callHtml } from './online.js';
import { nth } from './start.js';

const SEND_AFTER = 3;    // s: a slip of the finger, or a camera's misread, can be taken back
const RESULT_MS = 4000;  // the result stays up before the match opens (BULL_PAUSE in start.js)

let board = null;
let at = '';         // room:round the darts below belong to
let order = [];      // account ids in the seat order first shown (the winner's seat moves to the front)
let pending = null;  // my dart, still waiting out its SEND_AFTER
let sent = null;     // my dart, on its way or held by the server
let sentOn = null;   // the line it went out on: one that dies may take the dart with it
let left = 0, timer = 0, ticking = 0;
let failed = false;
let said = '';
let held = null;     // {room, timer}: the result being shown, though the match has started

export const inBull = room => room?.status === 'lobby' && !!room.bull && !room.bull.done;
export const bulloffLive = () => screen === 'online' && (inBull(online.room) || !!held);
export const bulloffShowing = roomId => screen === 'online' && at.startsWith(`${roomId}:`) && !!$app.querySelector('.bullup.online');
export const bulloffHolding = roomId => held?.room.id === roomId;

function reset(key) {
  clearInterval(timer);
  timer = 0;
  pending = sent = null;
  failed = false;
  at = key;
}

export function bulloffEnd() {
  reset('');
  clearInterval(ticking);
  ticking = 0;
  clearTimeout(held?.timer);
  held = null;
  order = [];
  said = '';
  closeAsk();
}

// The match has started: keep the result up, then open it (then).
export function holdBullResult(room, then) {
  held = { room, timer: setTimeout(() => { bulloffEnd(); then(); }, RESULT_MS) };
  renderBulloff();
}

// The clocks and the answers behind this screen go on when the player looks at another one, and never pull them back.
const redraw = () => { if (screen === 'online') renderBulloff(); };

// The room as the server has it. My dart went out on a line that has since died, and the server never had it: send it again.
export function bulloffRoom(room) {
  if (!sent || !inBull(room) || at !== `${room.id}:${room.bull.round}` || room.bull.thrown.includes(myId())) return;
  if (sentOn !== liveLine && online.sendBullDart({ t: 'dart', ...sent })) sentOn = liveLine;
}

const myId = () => account.account?.id ?? null;
const threw = bull => !!pending || !!sent || !!bull.mine || bull.thrown.includes(myId());

// A dart from the cameras or a tap on the drawn board. One a round: more are ignored.
export function bulloffDart(d) {
  const room = online.room;
  if (!inBull(room) || !connected || threw(room.bull)) return;
  pending = { seg: d.seg, mult: d.mult, ...(d.x != null && d.y != null ? { x: d.x, y: d.y } : {}) };
  failed = false;
  left = SEND_AFTER;
  timer = setInterval(() => { if (--left <= 0) send(); else redraw(); }, 1000);
  renderBulloff();
}

function send() {
  clearInterval(timer);
  timer = 0;
  const dart = pending;
  pending = null;
  if (dart && online.sendBullDart({ t: 'dart', ...dart })) { sent = dart; sentOn = liveLine; }
  else failed = !!dart;
  redraw();
}

export function bulloffUndo() {
  reset(at);
  renderBulloff();
}

export function bulloffRefused() {
  const bull = online.room?.bull;
  if (!sent || bull?.thrown?.includes(myId())) return;  // (sent twice after a dropped line: the first one counted)
  reset(at);
  failed = true;
  redraw();
}

let ask = null;
function closeAsk() { ask?.remove(); ask = null; }
export function askLeaveBull() {
  closeAsk();
  ask = document.body.appendChild(document.createElement('div'));
  ask.className = 'modal quitask';
  ask.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="bullQuit">
    <h1 id="bullQuit">${t('Leave this online match?')}</h1>
    <p class="muted">${t('No match dart has been thrown, so nothing counts.')}</p>
    <div class="modal-actions"><button class="primary" type="button">${t('Keep playing')}</button>
      <button class="danger" type="button">${t('Leave match')}</button></div></div>`;
  const [keep, go] = ask.querySelectorAll('button');
  keep.onclick = closeAsk;
  go.onclick = () => {
    bulloffEnd();
    online.leaveRoom().catch(() => {});
  };
  ask.onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAsk(); } };
  keep.focus();
}

const far = d => {
  const f = bullFar(d);
  if (f.kind === 'none') return '–';
  if (f.kind === 'mm') return `${f.mm}<small> mm</small>`;
  return `<span class="word">${{ bull: t('In the bull'), miss: t('Miss'), ring: t('Outer bull') }[f.kind]}</span>`;
};

function tick() {
  if (screen === 'online') return renderBulloff();
  clearInterval(ticking);  // (it starts again when they come back)
  ticking = 0;
}

export function renderBulloff() {
  const room = held?.room ?? online.room;
  if (!room?.bull) return;
  const bull = room.bull, me = myId(), done = !!bull.done;
  const key = `${room.id}:${bull.round}`;
  if (key !== at) {
    if (!at.startsWith(`${room.id}:`)) { order = []; said = ''; closeAsk(); }
    reset(key);
  }
  if (!order.length) order = room.seats.map(s => s.controllerAccountId);
  const seatOf = id => room.seats.find(s => s.controllerAccountId === id);
  const name = id => seatOf(id)?.displayName ?? '';
  const otherId = order.find(id => id !== me);
  const other = seatOf(otherId);
  const mineIn = threw(bull);
  const otherIn = bull.thrown.includes(otherId);
  // Nobody sees how close the other was until both are in; a card keeps last round's figure till then.
  const dartOf = id => {
    if (done) return bull.last[id];
    if (id === me) return pending ?? sent ?? bull.mine ?? (mineIn ? undefined : bull.last[id]);
    return otherIn ? undefined : bull.last[id];
  };
  const line = id => {
    if (done) return t('throws {nth}', { nth: nth(bull.winner === id ? 1 : 2) });
    if (id === me) return mineIn ? t('thrown') : bull.again ? t('to throw again') : t('to throw');
    if (otherIn) return mineIn ? t('thrown') : t('thrown, hidden until you throw');
    return bull.again ? t('to throw again') : t('to throw');
  };
  const cur = id => !done && (id === me ? !mineIn || !!pending : mineIn && !pending && !otherIn);

  if (screen !== 'online' || !$app.querySelector('.bullup.online')) {
    setScreen('online');
    $app.innerHTML = `<div class="game bullup online"><div class="side">
      <div class="top"><button class="ghost" data-act="online-bull-back">${t('‹ Back')}</button><b>${t('Closest to the bull')}</b>
        <span class="spacer"></span><span class="conn brief muted"></span></div>
      <div class="players"></div><div class="banner" role="status"></div><div class="actions"></div><div class="calls"></div>
    </div><div class="boardwrap"><svg id="board"></svg></div></div>`;
    board = buildBoard($app.querySelector('#board'), d => bulloffDart(d));
  }
  $app.querySelector('.players').innerHTML = order.map(id => `<div class="pcard ${done && bull.winner === id ? 'win' : cur(id) ? 'cur' : ''}">
    <div class="name">${esc(id === me ? t('{name} (You)', { name: name(id) }) : name(id))}</div>
    <div class="big">${far(dartOf(id))}</div><div class="small twoline">${esc(line(id))}</div></div>`).join('');

  // The match has begun: leaving now is leaving a match, and is asked about there.
  $app.querySelector('[data-act="online-bull-back"]').hidden = done;
  if (done) closeAsk();
  // A microphone or camera left on in the lobby is still on: its buttons come along.
  const calls = $app.querySelector('.calls'), live = [rtc?.localState, ...Object.values(rtc?.peers ?? {})].some(p => p?.audio || p?.video);
  const callsHtml = live ? callHtml(room) : '';
  if (calls.shown !== callsHtml) calls.innerHTML = calls.shown = callsHtml;  // (drawn again, a picture would flicker)
  rtc?.attachVideos?.($app);
  rtc?.syncSpeakingDom?.($app);

  const away = !done && other?.connected === false && other.graceUntil != null;
  const awayLeft = away ? Math.ceil((other.graceUntil - Date.now()) / 1000) : 0;
  let words, end = false;
  if (!connected) words = esc(t('Reconnecting… darts paused'));
  else if (done) words = esc(t('{name} is closest and throws first', { name: name(bull.winner) }));
  else if (failed) words = esc(t('Could not send your dart. Throw again.'));
  else if (pending) words = esc(t('Your dart counts in {s}s. Wrong? Undo it now.')).replace('{s}', `<span aria-hidden="true">${left}</span>`);
  else if (away && awayLeft > 0) {
    words = esc(t('{name} disconnected · Waiting {time} to rejoin', { name: other.displayName }))
      .replace('{time}', `<b aria-hidden="true">${Math.floor(awayLeft / 60)}:${String(awayLeft % 60).padStart(2, '0')}</b>`);
  } else if (away) {
    words = esc(t('{name} has not come back. If you end it now, nobody wins.', { name: other.displayName }));
    end = true;
  } else if (mineIn) words = esc(t('Waiting for {name} to throw', { name: name(otherId) }));
  else if (otherIn) words = esc(t('{name} has thrown. Throw one dart at the bull', { name: name(otherId) }));
  else if (bull.again) {
    words = esc(`${t('Level! {names} throw again. ', { names: order.map(name).join(t(' and ')) })}${t('Take your dart out first.')}`);
  } else words = esc(t('Throw one dart at the bull'));

  const banner = $app.querySelector('.banner');
  banner.classList.toggle('win', done);
  words = `<span>${words}</span>`;  // (one box: the banner is a grid, and would give the seconds a line of their own)
  if (banner.innerHTML !== words) banner.innerHTML = words;
  $app.querySelector('.actions').innerHTML = `<button type="button" data-act="online-bull-undo" ${pending ? '' : 'disabled'}>${t('Undo')}</button>${
    end ? `<button type="button" class="ghost" data-act="online-forfeit" data-id="${esc(room.id)}">${t('End match')}</button>` : ''}`;

  const shown = done ? order.map(id => bull.last[id]) : [pending ?? sent ?? bull.mine];
  board.showDarts(shown.filter(d => d && d.x != null));
  board.showTarget(null);

  // the other's time to come back counts down without anything arriving
  if (away && awayLeft > 0 && !ticking) ticking = setInterval(tick, 1000);
  else if (!(away && awayLeft > 0) && ticking) { clearInterval(ticking); ticking = 0; }

  const spoken = done ? t('{name} is closest', { name: name(bull.winner) })
    : bull.again ? t('Level! {names} throw again. ', { names: order.map(name).join(t(' and ')) })
      : t('Throw one dart at the bull');
  if (`${key}:${done}` !== said) { said = `${key}:${done}`; say(spoken); }
  refreshStatus();
  fit();
}
