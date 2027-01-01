// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Find a match: 501 against somebody new, with an online average near one's own (server/matchmaking.py). Its tab on the
// Online page, the line that says the search is on wherever else the player goes, the question once somebody is found,
// and the stars they can give each other afterwards.
// Where a search stands is only ever what the site last said (online.find, web/online.js): with nobody there, it says so.
import { announce } from '../announce.js';
import { closeViewSheet } from '../camchip.js';
import { clock, compute, gameById } from '../engine.js';
import { isRandomMatch } from '../online.js';
import { fmtTime, t, tp } from '../i18n.js';
import { closeQuit, isOnlineMatch, pauseSiege, quitGame, renderGame, showGameToast, thrown } from './game.js';
import { findMatchEnabled } from './home.js';
import { closeInvites } from './invites.js';
import { currentInputMode, inputBadgeLabel, onlineAct, onlineView, openOnline, renderOnline } from './online.js';
import { blockFoundButton, closeBlock, closeSafety, gateHtml, onceAgreed } from './onlinesafety.js';
import { closePlayerReport, reportCheatingButton } from './reportplayer.js';
import { closeFirst, dropBull } from './start.js';
import { $app, account, connected, esc, fit, mark, match, online, pairStore, say, screen, sfx, sfxOn, store } from '../app.js';

// ---------- a star, and an online average ----------
const star = (cls = '') => `<svg class="star${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.3 14.8 9.1 22.1 9.6 16.5 14.4 18.2 21.5 12 17.6 5.8 21.5 7.5 14.4 1.9 9.6 9.2 9.1z"/></svg>`;
const known = Number.isFinite;
const oneDecimal = n => n.toFixed(1);

// A figure, what it is and what is behind it: a ledger line (.tile). said: how the last two are read out.
const ledgerLine = (label, value, small = '', said = `${value}${small ? `, ${small}` : ''}`) =>
  `<div class="tile" role="img" aria-label="${esc(`${label} ${said}`)}"><b>${value}</b><span>${esc(label)}${small ? `<small class="muted">${esc(small)}</small>` : ''}</span></div>`;
export const averageLine = (label, average, small = '') => ledgerLine(label, known(average) ? oneDecimal(average) : t('New'), small);
const starsSaid = (stars, ratings) => t('{stars} out of 5 stars, from {n} players', { stars: oneDecimal(stars), n: ratings });
// none: what to say while too few have given them any for a figure.
export const starsLine = (label, { stars, ratings }, none = '') => (known(stars)
  ? ledgerLine(label, `${star(' on')} ${oneDecimal(stars)}`, t('From {n} players', { n: ratings }), starsSaid(stars, ratings))
  : ledgerLine(label, t('New'), none));

// ---------- the search ----------
const MINE = 'findMine';
let mine = false;
try { mine = !!pairStore.getItem(MINE); } catch { /* storage unavailable */ }
export const findView = {
  busy: '',      // what the site has been asked and has not answered yet: 'go', 'any' or 'stop'
  error: '',     // why it was not done
  shut: false,   // it is not open here just now, the site says
  gone: false,   // ... and the tab went with the next look at the page
  stars: false,  // the stars of the last match are open in its row
  // The search that is on was started on this screen: also once the app is loaded again in the same tab.
  get mine() { return mine; },
  set mine(on) {
    if (on === mine) return;
    mine = on;
    try { if (on) pairStore.setItem(MINE, '1'); else pairStore.removeItem(MINE); } catch { /* as above */ }
  },
};
const isOn = find => find?.state === 'searching' || find?.state === 'found';
export const searching = () => isOn(online.find);
// Whether the Online page has the tab.
export const findTab = () => findMatchEnabled() && !findView.gone;
// The Online page is opened: a tab that was found shut is not shown again.
export function lookAgain() {
  onceAgreed(null);
  if (findView.shut) findView.gone = true;
  if (findTab()) ask();
}
// Where the search stands, asked for: with the page, and whenever the line to the site is back. With no proper answer
// (busy, or being started again) all stays as last told, and it is asked again.
const AGAIN_MS = 20000, SOON_MS = 5000;
let again = 0;
function askAgain(ms) {
  clearTimeout(again);
  again = setTimeout(ask, ms);
  again?.unref?.();
}
export async function ask() {
  clearTimeout(again);
  if (!account.account || !findTab()) return;
  const open = await online.loadFind();
  if (open === null) { if (connected) askAgain(searching() ? SOON_MS : AGAIN_MS); return; }
  if (connected) offSince = 0;
  if (open !== findView.shut) return;  // (as it was)
  findView.shut = !open;
  draw();
}

let last = null;  // the search as it was last told, for the page behind the question
let lost = false;  // a search ended and the site does not know why: it was started again meanwhile
let ended = null;  // a search that ended by itself: {words: why, on: the screen that says so, once more, in place of the line}
let nearSaid = 0;  // when "Somebody is free now" was last read out
const BACK_MS = 20000;  // a line that is back within this has not ended a search (server/matchmaking.py, AWAY_MS)
let offSince = 0;  // when the line went, until it is back and the site has been asked
const waited = () => clock(Math.max(0, Date.now() - (last?.since ?? Date.now())));

const homeGame = () => (match && !isOnlineMatch(match) && compute(match).winner == null ? match : null);
// A match of a tournament at home can't be left without putting somebody out of it.
const inBracket = () => !!homeGame()?.opts?.tournament;

// What the site refused, in the app's words. (Its own are English only.)
async function refused(e) {
  const code = e?.body?.code;
  if (code === 'pause') return '';  // the page says until when
  if (code === 'busy') return t('Too many players are looking just now. Try again in a minute.');
  if (!e?.status || e.status >= 500) return t('Could not reach the site. Try again.');
  if (e.status === 429) return t('That was a lot of tries. Wait a minute, then try again.');
  if (e.status === 409) {  // in a room: the banner over the tabs names it, with the way back
    onlineView.activeRoom = await online.activeRoom().catch(() => null);
    return onlineView.activeRoom ? '' : t('You are in another room. Leave it first.');
  }
  if (![403, 404].includes(e.status)) return t("That didn't work. Try again.");
  if (e.status === 403) await account.load();  // suspended, or rules to agree to: that has its own page
  if (!gateHtml()) findView.shut = true;
  return '';
}

// Three times no within an hour, a missed one counted: until when they are to wait for the next (0: not at all).
const paused = find => (find?.state === 'idle' && find.pausedUntil > Date.now() ? find.pausedUntil : 0);
const pauseWords = find => (paused(find) ? t('You said no to three players or missed them. You can look again at {time}.',
  { time: fmtTime(Math.ceil(paused(find) / 60000) * 60000, { hour: '2-digit', minute: '2-digit' }) }) : '');
let pauseOver = 0;
// The last one's result may still be waiting to be confirmed. It stands as it is, and leaving the room settles it.
async function leftOver() {
  const room = await online.activeRoom();
  if (!isRandomMatch(room) || room.status !== 'confirming') return false;
  await online.leaveRoomById(room.id);
  return true;
}
// any: whoever is there, however far apart.
async function start(any = false) {
  if (findView.busy || paused(online.find)) return;
  if (inBracket()) {
    findView.error = t('Finish your tournament match first. Leaving it would knock somebody out of the tournament.');
    return draw();
  }
  sfx.unlock();  // the bell can ring later without a press
  const asking = look(any);
  draw();
  await asking;
  draw();
  if (searching()) onTab()?.querySelector('[data-act="find-stop"]')?.focus({ preventScroll: true });
}
async function look(any) {
  findView.busy = any ? 'any' : 'go';
  findView.error = '';
  findView.mine = true;
  const go = () => online.findMatch({ inputMode: currentInputMode(), any });
  try {
    try { await go(); } catch (e) {
      if (e?.status !== 409 || !await leftOver()) throw e;
      await go();
    }
  } catch (e) {
    findView.error = await refused(e);
    if (e?.status === 403 && account.rulesDue) onceAgreed(() => { if (onTab()) start(any); });  // asked for the rules first: then it goes on by itself
  }
  findView.busy = '';
  if (!searching()) findView.mine = false;
}
// The site was restarted, and forgets who was looking when it is. Nobody pressed Stop, so it is asked again; the wait starts from nothing.
async function lookOn() {
  closeFound();
  await look(!!last?.any);
  if (!searching()) {
    lost = true;
    keepTime();
    tellStopped(online.find ?? {});
  }
  draw();
}
async function stop() {
  if (findView.busy === 'stop') return;
  const here = onTab();
  findView.busy = 'stop';
  try { await online.stopFinding(); } catch (e) { findView.error = await refused(e); }
  findView.busy = '';
  draw();
  if (here && !searching()) onTab()?.querySelector('[data-act="find-go"]')?.focus({ preventScroll: true });
}

// A new State from the site, or from pressing Stop with no line to it (online.js, onFind). now: null when there is none to tell of.
export function findNews(now, was) {
  const state = now?.state;
  if (state === 'searching') last = now;
  if (isOn(now)) ended = null;
  lost = state === 'idle' && !now.why && isOn(was);
  if (lost && findView.mine && offSince && Date.now() - offSince < BACK_MS) {
    lost = false;
    return void lookOn();
  }
  if (!isOn(now) && !['go', 'any'].includes(findView.busy)) findView.mine = false;  // (busy: how it was before the press, told late)
  if (state !== was?.state) findView.error = '';
  if (was?.state === 'matched' && now?.roomId !== was.roomId && onlineView.activeRoom?.id === was.roomId) onlineView.activeRoom = null;  // that one is over
  clearTimeout(pauseOver);
  if (paused(now)) {
    pauseOver = setTimeout(draw, paused(now) - Date.now() + 100);  // the button works again
    pauseOver?.unref?.();
  }
  tellNews(now, was);
  if (state === 'found') showFound(now);
  else if (state === 'matched' && now.here && was?.state !== 'matched') openMatch(now.roomId);
  else if (state === 'idle' && now.why === 'missed' && box) showMissed();
  else if (state === 'idle' && now.why === 'busy' && was?.state === 'found' && was.here) openFoundRoom();
  else closeFound();
  if (state === 'matched') findElsewhere(now.roomId);
  if (now?.why === 'barred') account.load().then(draw);  // the page says why
  keepTime();
  draw();
}
// Read out once each; the clocks never are.
function tellNews(now, was) {
  const state = now?.state;
  if (state === 'searching') {
    if (was?.state === 'found') announce(noticeOf(now));
    else if (was?.state !== 'searching') { if (was || findView.busy) announce(t('Looking for a match.')); }
    else if (!now.any) {
      if (now.others && !was.others) announce(whoLooks(now));
      if (now.nearest && !was.nearest && Date.now() - nearSaid > 30000) {
        nearSaid = Date.now();
        announce(`${t('Somebody is free now')}. ${whyNot(now)}`);
      }
    }
  } else if (state === 'found' && was?.state === 'found' && now.they && !was.they) announce(t('{name} is ready.', { name: now.opponent.name }));
  else if (state === 'idle' && isOn(was) && now.why !== 'busy' && !(now.why === 'missed' && box)) tellStopped(now);  // (busy: they are in a friend's room now, which says it; missed: so does the question, unless the app was asleep)
  else if (state === 'idle' && was && !isOn(was) && !paused(was)) announce(pauseWords(now));
}
function tellStopped(now) {
  const words = whyStopped(now) || t('The search has stopped.');
  announce([words, pauseWords(now)].filter(Boolean).join(' '));
  if (['stopped', 'declined'].includes(now.why)) return;
  ended = { words, on: null };  // nobody here stopped it, and they may be waiting for the bell
  if (screen === 'game') showGameToast(words);
}

// Both have pressed Play, and this screen doesn't have the match: the app was closed or loaded again meanwhile, or it is
// played on another one. The other player may leave once there is no line from here, and it is this one who was away
// then. So it is said on every screen, with the way in: on the Online page by the banner over its tabs.
const openHere = roomId => opening || [online.room?.id, match?.online?.roomId].includes(roomId);
function elsewhere() {
  const { state, roomId } = online.find ?? {}, room = onlineView.activeRoom;
  return state === 'matched' && room?.id === roomId && room.status === 'playing' && !openHere(roomId) ? room : null;
}
const rivalOf = room => room.seats?.find(s => s.controllerAccountId !== account.account?.id)?.displayName || t('Opponent');
async function findElsewhere(roomId) {
  if (openHere(roomId)) return;
  if (onlineView.activeRoom?.id !== roomId) {
    const room = await online.activeRoom().catch(() => null);
    if (online.find?.roomId !== roomId || openHere(roomId)) return;
    if (room?.id === roomId) onlineView.activeRoom = room;
    if (elsewhere()) {
      announce(t('You are in a match against {name}.', { name: rivalOf(room) }));
      if (screen === 'online') renderOnline(); else drawLine();
    }
  }
  askAgain(AGAIN_MS);  // nobody says when it is over
}

// The Online page while it shows this tab, or null.
const onTab = () => (screen === 'online' && onlineView.hubTab === 'find' && online.room?.status !== 'lobby' ? $app : null);
function draw() {
  if (onTab()) return renderOnline();
  drawLine();
}
// The line to the site came or went.
export function findConnected() {
  if (connected) ask(); else offSince ||= Date.now();
  if (!isOn(online.find)) return;
  paint();
  draw();
}
// Signed out: the next person here finds nothing of this one's. (What is kept on the device goes with the rest: account.js, DEVICE_KEYS.)
export function findSignedOut() {
  clearTimeout(again);
  clearTimeout(pauseOver);
  rates.clear();
  Object.assign(findView, { busy: '', error: '', shut: false, gone: false, mine: false, stars: false });
  last = ended = null;
}

// ---------- its tab on the Online page ----------
export function findHtml() {
  const find = online.find;
  return `<section class="online-card online-find">${isOn(find) ? lookingHtml(find.state === 'searching' ? find : last ?? find) : readyHtml(find)}</section>`;
}
const banner = words => (words ? `<div class="online-banner info" role="status">${words}</div>` : '');
const errorHtml = () => (findView.error ? `<p class="warn small" role="alert">${esc(findView.error)}</p>` : '');

function whyStopped(find) {
  if (find.why === 'missed') return t("You didn't press Play in time, so the search has stopped.");
  if (find.why === 'declined') return t('You said not now, so the search has stopped.');
  if (find.why === 'away' || lost) return t('The search stopped because the app was closed or offline.');
  return '';
}
function readyHtml(find) {
  const me = find?.me, busy = findView.busy === 'go', wait = pauseWords(find);
  const low = me?.slow && known(me.stars);  // they wait longer: said as it is, and how it gets better
  const mine = me ? averageLine(t('Your online average'), me.average, known(me.average) ? t('Over your last {n} darts in online 501', { n: me.darts }) : t('Your first online 501 sets it. Until then you count as a typical player.'))
    + starsLine(t('Your stars'), me, t('They show a day or more after 3 players have rated you.'))
    : ledgerLine(t('Your online average'), '…') + ledgerLine(t('Your stars'), '…');  // (not told yet: their place is kept)
  return `${banner(find?.state === 'idle' ? whyStopped(find) : '')}
    <h2>${t('501 against somebody new')}</h2>
    <p>${t('Double out, first to 2 legs, against a player with an online average near yours.')}</p>
    ${findView.shut ? '' : `<div class="tiles">${mine}</div>`}
    ${findView.shut ? `<p>${t("Finding a match isn't open just now. You can still play a friend.")}</p>` : `${errorHtml()}
    <button type="button" class="primary online-create-btn" data-act="find-go" ${busy || wait ? 'disabled' : ''}>${busy ? t('Looking…') : t('Find a match')}</button>
    ${wait ? `<p>${wait}</p>` : low ? `<p>${t('Your stars are low just now, so better rated players look for somebody else first, for up to three minutes. Good ratings from the players you meet next bring them back up, and ratings over a year old stop counting.')}</p>`
    : `<p class="muted small">${t('After a match you can give each other 1 to 5 stars. Players with low stars wait longer for their next match.')}</p>`}
    <p class="muted small">${t("Before you play, you each see the other's name, online average, stars, finished matches and way of scoring. There is no chat, voice or camera, only ready-made reactions.")}</p>`}
    ${lastHtml()}`;
}

const noticeOf = find => (find.notice === 'unanswered' ? t("The last player didn't press Play. The time you have waited still counts.")
  : find.notice === 'declined' ? t('The last player said not now. The time you have waited still counts.') : '');
// others: only from five on (server/matchmaking.py, FEW).
const whoLooks = find => (find.any ? t('You now take anybody who is free, whatever their average.')
  : find.others ? t('{n} other players are looking. The longer you wait, the wider the search.', { n: find.others })
  : t('Not many people are looking just now, so this can take a while. The longer you wait, the wider the search.'));
// What keeps somebody who is free outside this player's own limits just now (server/matchmaking.py, too_far). Whoever has no
// average yet is taken there for a typical player: nothing can be said here of how close that one is.
const whyNot = ({ me, nearest: { why, average } }) => (why === 'average' ? (known(average) && known(me?.average) ? t('Their average is not close to yours, so the search goes on. Or play them now.')
  : t('One of you has no online average yet, so the search goes on. Or play them now.'))
  : why === 'stars' ? t('Their stars are low, so the search goes on. Or play them now.')
  : why === 'again' ? t('You played them not long ago, so the search goes on. Or play them now.')
  : t('Not a close match for you, so the search goes on. Or play them now.'));
function lookingHtml(find) {
  const near = !find.any && find.nearest;
  return `${banner(noticeOf(find))}
    <h2>${t('Looking for a player')}</h2>
    <div class="mm-clockrow"><div class="mm-clock" role="timer" aria-live="off"><i class="online-pulse" aria-hidden="true"></i><b data-waited>${waited()}</b></div>
      <button type="button" data-act="find-stop">${t('Stop looking')}</button></div>
    <p class="mm-say">${connected ? whoLooks(find) : t('Reconnecting… The search stops if this takes more than 20 seconds.')}</p>
    ${errorHtml()}
    ${near ? `<div class="cup-ready"><span><b>${t('Somebody is free now')}</b>
        <span class="cup-line">${[known(near.average) ? t('Online average {n}', { n: Math.round(near.average) }) : t('Online average: new'),
          known(near.stars) ? `<span role="img" aria-label="${esc(`${t('Stars')} ${oneDecimal(near.stars)}`)}">${star(' on')} ${oneDecimal(near.stars)}</span>` : t('Stars: new'),
          inputBadgeLabel(near.inputMode)].join(' · ')}</span>
        <small class="muted">${whyNot(find)}</small></span>
      <button type="button" class="primary" data-act="find-any" ${findView.busy || !connected ? 'disabled' : ''}>${t('Play them now')}</button></div>` : ''}
    <div class="online-lobby-acts"><button type="button" data-nav="home">${t('Practise while you wait')}</button></div>
    <p class="muted small">${sfxOn() ? t('Practise or look around while you wait. A bell rings when a player is found, and you then have 30 seconds to press Play.')
      : t('Practise or look around while you wait, but keep an eye on the screen: your sound is off. When a player is found you have 30 seconds to press Play.')}</p>
    <p class="muted small">${t('Keep the app open. On a phone, the search stops if you lock it or switch to another app.')}</p>`;
}

// ---------- the line on every other screen ----------
// where: the place it is drawn in, 'game' for a match. It stands in the page, under its head: a strip that floats would
// lie over the button many of them have at the foot on a phone.
export function findLine(where) {
  const room = elsewhere();
  if (room) {
    return where === 'online' ? '' : `<div class="mm-line"><div class="online-banner warn online-correct-banner">
    <span>${t('You are in a match against {name}.', { name: `<b>${esc(rivalOf(room))}</b>` })}</span>
    <span class="online-correct-acts"><button type="button" class="primary" data-act="online-active-rejoin">${t('Open')}</button></span></div></div>`;
  }
  if (where === 'online' && onlineView.hubTab === 'find') { ended = null; return ''; }  // (the tab says it all)
  if (!searching()) return where === 'game' ? '' : endedLine();
  return `<div class="mm-line"><div class="online-banner info online-correct-banner">
    <span>${connected ? `${t('Looking for a match')} · <b data-waited>${waited()}</b>` : t('Reconnecting…')}</span>
    <span class="online-correct-acts">${where === 'game' ? '' : `<button type="button" data-nav="online" aria-label="${esc(t('Show the search'))}">${t('Show')}</button>`}
      <button type="button" data-act="find-stop" aria-label="${esc(t('Stop looking'))}">${t('Stop')}</button></span></div></div>`;
}
// In a game's own layout on a phone (phonegame.js) no row is free for as long as this may take: it stands in the bar, in
// the place of the game's name. (A match that is on without them is one of the messages there: findLine.)
export const findPill = () => (elsewhere() || !searching() ? '' : `<button type="button" class="ghost mm-line pg-find" data-nav="online" aria-label="${esc(`${t('Looking for a match')}: ${t('Show the search')}`)}">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 5.5 5.5"/></svg><span>${connected ? t('Looking…') : t('Reconnecting…')}</span>${connected ? `<b data-waited>${waited()}</b>` : ''}</button>`);
// It ended by itself: said where they are (or on the first screen after a game, which had a message for it), until the next one.
function endedLine() {
  if (!ended || !findTab() || (ended.on ??= screen) !== screen) { ended = null; return ''; }
  return `<div class="mm-line"><div class="online-banner info online-correct-banner"><span>${ended.words}</span>
    <span class="online-correct-acts"><button type="button" class="primary" data-act="find-go">${t('Find a match')}</button></span></div></div>`;
}
// The screen itself stays as it is: somebody may be typing in it. (A game has its own place for the line.)
function drawLine() {
  const old = $app.querySelector('.mm-line'), html = findLine(screen);
  if (old && html && !$app.querySelector('.game.phone')) {
    // The keyboard stays on its button: in a game the next Space would end the turn.
    const at = document.activeElement, { act, nav } = at?.closest?.('.mm-line') ? at.dataset : {};
    old.outerHTML = html;
    if (act || nav) $app.querySelector(`.mm-line [data-${act ? 'act' : 'nav'}="${act ?? nav}"]`)?.focus({ preventScroll: true });
    return;
  }
  if (!old && !html) return;
  if (screen === 'game') { if (match) renderGame(); return; }
  old?.remove();
  $app.querySelector('.page > .head')?.insertAdjacentHTML('afterend', html);
  fit();
}

let ticking = 0;
function keepTime() {
  const due = searching() || !!box;
  if (due === !!ticking) return;
  if (due) ticking = setInterval(tick, 250);
  else { clearInterval(ticking); ticking = 0; }
}
function tick() {
  const time = waited();
  for (const el of document.querySelectorAll('[data-waited]')) if (el.textContent !== time) el.textContent = time;
  if (online.find?.state === 'searching' && findView.mine && findView.busy !== 'stop' && inBracket()) {  // a match of the tournament at home was begun meanwhile
    showGameToast(t('The search has stopped.'));
    stop();
  }
  if (online.find?.state === 'found') countDown();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && searching()) ask(); });  // (asleep, the app heard nothing)

// ---------- somebody is found ----------
const QUIET = 700;  // ms: it comes up where somebody may be tapping the board
const RING = 5000;
let box = null;  // the question, over whatever is on screen
let shown = 0, rung = 0, asked = 0;
let pressed = '';  // 'yes', until the site has answered
let fault = '';
let opening = false;  // both have pressed Play: the match is being fetched
let warned = false;  // "10 seconds left" was said
let title = '';  // the browser tab's own
let missed = '';  // who was found and not answered
export const foundUp = () => !!box;

function showFound(find) {
  if (['landing', 'welcome', 'overlay'].includes(screen)) return;
  if (inBracket()) {  // (begun a moment ago: see tick. Where the search was not begun it is just not asked: they may be at the board of another screen)
    if (findView.mine) online.answerFound(false).catch(() => {});
    return;
  }
  if (box?.dataset.offer !== find.offerId) ringUp(find);
  paint();
  countDown();
}
function ringUp({ offerId, until, opponent: o }) {
  closeFound();
  // The browser's own windows (the tour, the email preferences, a dart's close-up) lie over everything else, and nothing
  // outside them can be pressed or is read out, nor what is announced: they go first.
  for (const open of document.querySelectorAll('dialog[open]')) open.close();
  box = document.body.appendChild(document.createElement('div'));
  box.className = 'modal mm-found';
  box.dataset.offer = offerId;
  const played = (o.done ?? 0) + (o.dnf ?? 0);
  box.innerHTML = `<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="mmTitle" aria-describedby="mmWho mmTime mmFacts mmNotes" tabindex="-1">
    <div class="mm-top"><div><h1 id="mmTitle">${t('Match found')}</h1>
        <div class="mm-who" id="mmWho">${esc(o.name)} <span class="online-badge ${esc(o.inputMode ?? 'manual')}">${esc(inputBadgeLabel(o.inputMode))}</span></div></div>
      <div class="mm-secs" role="timer" aria-live="off"><b></b><small></small></div></div>
    <div><p class="sr-only" id="mmTime">${esc(t('{n} seconds to press Play', { n: Math.max(0, Math.ceil((until - Date.now()) / 1000)) }))}</p>
      <div class="tiles" id="mmFacts">${averageLine(t('Online average'), o.average)}${starsLine(t('Stars'), o)}${played ? ledgerLine(t('Matches finished'), `${Math.round(100 * o.done / played)}%`,
    o.dnf ? tp(o.dnf, '{n} match left unfinished', '{n} matches left unfinished') : t('Every match finished')) : ''}</div>
      <div class="mm-notes" id="mmNotes"></div>
      <p class="mm-wait"></p><p class="warn mm-fault" role="alert" hidden></p></div>
    <div class="modal-actions"><button type="button" class="primary" data-found="yes">${t('Play')}</button><button type="button" data-found="no">${t('Not now')}</button></div></div>`;
  box.onclick = e => press(e.target.closest?.('[data-found]')?.dataset.found);
  box.onmousedown = e => { if (!e.target.closest?.('button')) e.preventDefault(); };  // (a press beside the buttons does nothing, nor takes the keyboard off them)
  box.onkeydown = keys;
  shown = Date.now();
  pauseSiege();
  title = document.title;
  document.title = `${t('Match found')} · Darts S.A.M`;
  ring();
  try { navigator.vibrate?.([200, 100, 200, 100, 200]); } catch { /* it can't, or may not */ }
  say(t('Match found. {name}. Press Play.', { name: o.name }));
  toCard();
}
// On the card and never on a button: Enter or Space meant for a score, or for what somebody is typing, must not answer.
const toCard = () => box.querySelector('.modal-card').focus();
const ring = () => { rung = Date.now(); if (sfxOn()) sfx.bell(); };

// All of it that changes while it is up. The buttons stay the same ones, so the keyboard stays on them.
function paint() {
  const find = online.find;
  if (!box || missed || !(find?.state === 'found' || opening)) return;
  const name = find.opponent?.name ?? '', ready = opening || find.you || pressed === 'yes';
  if (find.you) fault = '';  // (the site has it all the same)
  const both = opening || (ready && find.they);  // (one of them may have lost the line: it begins when that is back)
  const game = homeGame();
  const notes = opening ? [] : [
    find.they && !both && t('{name} is ready.', { name }),
    game && (game.opts?.career ? t('When the match starts, your career match ends. It will not count in your career.')
      : t('When the match starts, your {game} at home ends. The darts you threw are saved.', { game: game.gameId === 'x01' ? String(game.opts.start) : t(gameById(game.gameId).name) })),
    !findView.mine && !ready && t('Press Play on the screen you score on.'),
  ].filter(Boolean).map(line => `<p>${esc(line)}</p>`).join('');
  const put = (sel, key, value) => { const el = box.querySelector(sel); if (el[key] !== value) el[key] = value; };
  put('.mm-notes', 'innerHTML', notes);
  put('.mm-wait', 'textContent', opening || (both && connected) ? t('You are both ready. Opening the match…') : !connected ? t('Reconnecting…') : ready ? t('Waiting for {name} to press Play…', { name }) : '');
  put('.mm-fault', 'textContent', fault);
  put('.mm-fault', 'hidden', !fault);
  put('[data-found="yes"]', 'textContent', ready ? `✓ ${t('Ready')}` : t('Play'));
  box.querySelector('[data-found="yes"]').setAttribute('aria-disabled', String(ready || !connected));
  box.querySelector('[data-found="no"]').setAttribute('aria-disabled', String(opening));  // (it needs no line: there may be a game under this)
}
function countDown() {
  const find = online.find;
  if (!box || missed || find?.state !== 'found') return;
  const left = Math.max(0, Math.ceil((find.until - Date.now()) / 1000)), secs = box.querySelector('.mm-secs');
  const [figure, words] = [secs.querySelector('b'), secs.querySelector('small')];
  if (figure.textContent !== String(left)) {
    figure.textContent = left;
    words.textContent = left === 1 ? t('second to press Play') : t('seconds to press Play');
    secs.classList.toggle('late', left <= 10);
  }
  const waits = !find.you && pressed !== 'yes' && left > 0;
  if (waits && left <= 10 && !warned) { warned = true; announce(t('10 seconds left.')); }
  if (waits && Date.now() - rung >= RING) ring();
  // Its end was not heard: asked for. With no line, or no answer, it is over here: it must not stand over a game for longer.
  const over = Date.now() - find.until;
  if (over > (connected ? 12000 : 2000)) return online.loseFind();
  if (over > 2000 && Date.now() - asked > 2000) { asked = Date.now(); online.loadFind(); }
}

async function press(what) {
  if (!what || Date.now() - shown < QUIET) return;
  if (what === 'close') { closeFound(); return stop(); }
  if (what === 'again') {
    await start();
    if (!box || !missed) return;  // looking again
    if (!findView.error) { closeFound(); return openTab(); }  // the page says what is in the way
    const say = box.querySelector('.mm-fault');
    say.textContent = findView.error;
    say.hidden = false;
    return;
  }
  const find = online.find;
  if (opening) return;
  if (what === 'no') {
    if (find?.state !== 'found') return closeFound();
    try { await online.answerFound(false, currentInputMode()); } catch (e) { findView.error = await refused(e); draw(); }
    return;
  }
  if (find?.state !== 'found' || !connected || pressed || find.you) return;
  pressed = what;
  fault = '';
  paint();
  try { await online.answerFound(true, currentInputMode()); } catch (e) {
    if ([404, 409].includes(e?.status)) await online.loadFind();  // that one is over: what is so now says it
    else fault = await refused(e);
  }
  pressed = '';
  paint();
}
function keys(e) {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); return press(missed ? 'close' : 'no'); }
  if (e.key !== 'Tab') return;
  e.preventDefault();
  const all = [...box.querySelectorAll('button')], at = all.indexOf(document.activeElement);
  all.at(at < 0 ? (e.shiftKey ? -1 : 0) : (at + (e.shiftKey ? -1 : 1)) % all.length).focus();
}

// Nobody pressed Play here in time. It stays until somebody is back at the board to see it.
function showMissed() {
  if (missed) return;
  missed = box.querySelector('.mm-who').firstChild.textContent.trim();
  const words = t('{name} was found, but nobody pressed Play here, so the search has stopped.', { name: missed }), wait = pauseWords(online.find);
  document.title = title;
  shown = 0;
  box.innerHTML = `<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="mmTitle" aria-describedby="mmWho" tabindex="-1">
    <h1 id="mmTitle">${t('You missed a match')}</h1><p id="mmWho">${esc(words)}${wait ? ` ${wait}` : ''}</p><p class="warn mm-fault" role="alert" hidden></p>
    <div class="modal-actions">${wait ? '' : `<button type="button" class="primary" data-found="again">${t('Find a match')}</button>`}<button type="button" data-found="close">${t('Close')}</button></div></div>`;
  toCard();
  announce(`${t('You missed a match')}. ${words}${wait ? ` ${wait}` : ''}`);
}
function closeFound() {
  if (!box) return;
  if (!missed) document.title = title;
  box.remove();
  box = null;
  missed = pressed = fault = '';
  warned = opening = false;
}

// Both have pressed Play, and this is the screen that is played on. The game at home ends now, not before: had the
// other player not answered, it would have gone on.
async function openMatch(roomId) {
  opening = true;
  paint();
  const game = homeGame();
  if (game) quitGame(thrown(game), null, () => {});
  for (const close of [closeFirst, closeQuit, closeInvites, closePlayerReport, closeBlock, closeSafety, dropBull]) close();  // (what was open under the question)
  closeViewSheet($app);
  onlineView.hubTab = 'find';
  onlineView.activeRoom = null;
  let room = null, failed = false;
  try { room = await online.loadRoom(roomId); } catch { failed = true; }
  closeFound();
  keepTime();
  if (room && screen !== 'game') { renderGame(); mark(true); }
  if (!failed) return;  // (over already: the page says so)
  openOnline();  // it looks for the room, and has the way back into it
  onlineView.error = t('Could not load room.');
  renderOnline();
  mark(true);
  findElsewhere(roomId);
}
// Play was pressed here and the news that the match is on was lost on the way.
async function openFoundRoom() {
  const room = await online.activeRoom().catch(() => null);
  if (isRandomMatch(room)) return openMatch(room.id);
  closeFound();
}

// ---------- the stars afterwards ----------
const DAY = 24 * 3600 * 1000;  // as long as the site takes them
const rates = new Map();  // room id -> {given: the stars on screen, kept: those the site has, busy, error, over: it takes none any more}
// The last match against somebody who was found, for a day, on the device it was played on, until they sign out there.
export function lastMatch() {
  const m = store.get('lastRandom', null);
  return m && m.owner === account.account?.id && Date.now() - m.at < DAY ? m : null;
}
// It is over. left: this player left it, so has no stars to give.
export function randomOver(roomId, seats, left = false) {
  const me = account.account?.id, other = (seats ?? []).find(s => s.controllerAccountId && s.controllerAccountId !== me);
  if (!findMatchEnabled() || !me || !other) return;
  const was = store.get('lastRandom', null);
  if (was?.id === roomId) { if (left !== was.left) store.set('lastRandom', { ...was, left }); return; }  // (its last dart was taken back; or the site says it was the other one who had gone)
  findView.stars = false;
  store.set('lastRandom', { owner: me, id: roomId, at: Date.now(), left, stars: null, seats: [{ controllerAccountId: other.controllerAccountId, displayName: other.displayName }] });
}
function rated(roomId) {
  if (!rates.has(roomId)) {
    const m = lastMatch(), stars = m?.id === roomId ? m.stars : null;
    rates.set(roomId, { given: stars, kept: stars, busy: false, error: false, over: false });
  }
  return rates.get(roomId);
}
export const notAgain = roomId => rated(roomId).given === 1;

function starLabel(n) {
  if (n === 1) return t('1 star: not again');
  if (n === 2) return t('2 stars: poor');
  if (n === 3) return t('3 stars: all right');
  if (n === 4) return t('4 stars: good');
  return t('5 stars: great');
}
function rateWords({ given, error, over }, name) {
  if (over) return t('This match can no longer be rated.');
  if (error) return t('Your stars were not saved. Check your connection and tap again.');
  if (given === 1) return t("You gave 1 star, so you won't be matched with {name} for a year. You can change that for 24 hours.", { name });
  if (given) return t('You gave {n} stars. You can change it for 24 hours.', { n: given });
  return t('Optional. 1 is "not again", 5 is "great". {name} is not told what you gave.', { name });
}
// Five buttons, not radios: an arrow key presses a radio, and passing over the first star would send it.
// more: the buttons under them.
export function rateHtml(roomId, name, more = '') {
  const r = rated(roomId);
  return `<section class="online-card mm-rate" data-room="${esc(roomId)}" data-name="${esc(name)}">
    <b>${t('How was playing {name}?', { name: esc(name) })}</b>
    <div class="mm-stars" role="group" aria-label="${esc(t('Stars for {name}', { name }))}">${[1, 2, 3, 4, 5].map(n =>
    `<button type="button" data-act="find-star" data-val="${n}" aria-pressed="${n === r.given}" aria-label="${esc(starLabel(n))}" ${r.over ? 'disabled' : ''}>${star(n <= (r.given ?? 0) ? ' on' : '')}</button>`).join('')}</div>
    <p class="muted">${esc(rateWords(r, name))}</p>${more ? `<div class="mm-acts">${more}</div>` : ''}</section>`;
}
// The same block again after a star: in the dialog about who left it is changed where it stands, as nothing draws that again.
function drawStars(roomId) {
  for (const el of document.querySelectorAll('.leftask .mm-rate')) {
    const r = rated(roomId);
    for (const b of el.querySelectorAll('[data-val]')) {
      const n = Number(b.dataset.val);
      b.setAttribute('aria-pressed', String(n === r.given));
      b.disabled = r.over;
      b.firstElementChild.classList.toggle('on', n <= (r.given ?? 0));
    }
    el.querySelector('p').textContent = rateWords(r, el.dataset.name);
    return;
  }
  if (screen === 'game' && match) renderGame(); else draw();
}
// One star at a time goes to the site, and the newest last: it keeps the one it hears last.
export async function giveStars(button) {
  const stars = Number(button.dataset.val), { room: roomId, name } = button.closest('.mm-rate').dataset, r = rated(roomId);
  if (r.over || (r.given === stars && !r.error)) return;
  r.given = stars;
  r.error = false;
  drawStars(roomId);
  if (r.busy) return;
  r.busy = true;
  while (r.given !== r.kept && !r.over) {
    const n = r.given;
    try {
      await online.rateMatch(roomId, n);
      r.kept = n;
      const m = lastMatch();
      if (m?.id === roomId) store.set('lastRandom', { ...m, stars: n });
    } catch (e) {
      if (r.given !== n) continue;  // another was pressed meanwhile: that one, then
      r.given = r.kept;
      if ([400, 404, 409].includes(e?.status)) r.over = true; else r.error = true;
    }
  }
  r.busy = false;
  drawStars(roomId);
  announce(rateWords(r, name));
}

// Its row on the tab.
function lastHtml() {
  const m = lastMatch();
  if (!m) return '';
  const name = m.seats[0].displayName, { given } = rated(m.id);
  const said = m.left ? '' : given === 1 ? t('You gave 1 star.') : given ? t('You gave {n} stars.', { n: given }) : t('No stars given yet.');
  return `<div class="online-friend-row mm-last"><span class="online-wizard-summary-main"><b>${t('Last match: {name}', { name: esc(name) })}</b>${said ? `<small class="muted">${said}</small>` : ''}</span>
    <span class="online-friend-acts">${m.left ? '' : `<button type="button" class="ghost" data-act="find-last" aria-expanded="${findView.stars}">${given ? t('Change') : t('Give stars')}</button>`}${reportCheatingButton(m.id, m.seats)}${blockFoundButton(m.id, m.seats)}</span>
    ${findView.stars && !m.left ? rateHtml(m.id, name) : ''}</div>`;
}

// "Find another match": out of the one that is over, and looking again.
async function findAnother() {
  if (online.room?.status === 'confirming') await online.leaveRoom().catch(() => {});  // (its result stands, and the site lets go of it now)
  onlineView.hubTab = 'find';
  await onlineAct('online-back');
  onlineView.activeRoom = null;
  return start();
}

function openTab() {
  onlineView.hubTab = 'find';
  openOnline();
  mark(true);
}
export function findAct(act, button) {
  if (act === 'find-go') {
    if (!onTab()) openTab();  // (from the line on another page: what may be in the way is said there)
    return start();
  }
  if (act === 'find-any') return start(true);
  if (act === 'find-stop') return stop();
  if (act === 'find-another') return findAnother();
  if (act === 'find-star') return giveStars(button);
  if (act === 'find-last') {
    findView.stars = !findView.stars;
    return renderOnline();
  }
}
