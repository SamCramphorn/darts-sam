// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A league match's own part of its online room: before it, each player says they can see the
// other's board and it starts by itself; during it, what happens when a picture goes away; after
// it, what a match that ended early means for the league. The host keeps what each app said
// (room.league, server/leagues.py) and decides; the picture itself only the two apps can see,
// so this measures whether it arrives (pictureWatch) and tells the host.

import { compute } from '../engine.js';
import { t as tr } from '../i18n.js';
import { pictureWatch, viewTrouble } from '../league.js';
import { renderGame, showGameToast } from './game.js';
import { hostNow, leagueAct, leagueView } from './leagues.js';
import { renderOnline, roomOptsSummary } from './online.js';
import { account, api, cameraCount, connected, esc, match, online, redraw, rtc, screen, store } from '../app.js';

const TICK_MS = 1000;
const FEED_EVERY = 2;       // ticks between two looks at the picture
const RETRY_MS = 15000;     // while it is lost in a match: how often another way through is tried

const isLeague = room => room?.opts?.fixture?.kind === 'league';
const myId = () => account.account?.id ?? null;
const otherSeat = room => room?.seats?.find(s => s.controllerAccountId !== myId()) ?? null;
const nameOf = room => otherSeat(room)?.displayName ?? tr('Player');
const theirVideo = room => !!rtc.peers[otherSeat(room)?.controllerAccountId]?.video;
const trouble = room => (isLeague(room) && room.status === 'playing' ? viewTrouble(room.league, myId(), hostNow()) : null);
const clock = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const button = (name, label, cls = '', off = false) => `<button type="button" class="${cls}" data-act="league-room-${name}" ${off ? 'disabled' : ''}>${label}</button>`;
const errorHtml = () => (here.error ? `<p class="warn small" role="alert">${esc(here.error)}</p>` : '');

// What this app knows of the room it is in. seen: 'waiting', 'here' or 'gone' (pictureWatch).
// asked: this player asked to play without the live view. told: no_picture was said once.
const fresh = id => ({ id, seen: 'waiting', asked: false, told: false, was: null, retriedAt: 0, status: '', error: '', busy: false });
let here = fresh(null);
const picture = pictureWatch();
let timer = null, ticks = 0, looking = false;

function watch(room) {
  if (here.id !== room.id) { here = fresh(room.id); picture.reset(); }
  timer ??= setInterval(tick, TICK_MS);
}

function draw() {
  if (screen === 'online') redraw(renderOnline);
  else if (screen === 'game' && match) renderGame();
}

const refusal = e => (!e.status ? tr('Could not reach the server.') : ({
  'Both cameras have to be on.': tr('Both cameras have to be on.'),
  "That can't be said now.": tr("That can't be said now."),
  'That match has no room open.': tr('That match has no room open.'),
  'Only the player who lost the picture can say that it is back.': tr('Only the player who lost the picture can say that it is back.'),
  'Nobody has asked to play without the live view.': tr('Nobody has asked to play without the live view.'),
  'Too many tries. Wait a minute.': tr('Too many tries. Wait a minute.'),
})[e.message] ?? e.message);
// by: 'app' for what the watcher says by itself. It never greys out a button, and a refusal is
// told to nobody (it only came too late to matter).
async function say(word, by = 'player') {
  const room = online.room, f = room?.opts?.fixture, own = by === 'player';
  if (!f || (own && here.busy)) return false;
  if (own) Object.assign(here, { busy: true, error: '' });
  try {
    await api(`/leagues/${encodeURIComponent(f.ref)}/matches/${f.slot}/camera`, 'POST', { say: word });
    return true;
  } catch (e) {
    if (own) here.error = refusal(e);
    return false;
  } finally {
    if (own) here.busy = false;
  }
}

// Once a second while a league room is open: the clocks, and every other time the picture.
async function tick() {
  const room = online.room;
  if (!isLeague(room) || !['lobby', 'playing'].includes(room.status)) {
    clearInterval(timer);
    timer = null;
    closeAsk();
    return;
  }
  if (here.id !== room.id) { here = fresh(room.id); picture.reset(); }
  if (here.status !== room.status) { here.status = room.status; here.was = null; }
  const now = trouble(room);
  if (here.was && !now && !room.league?.withoutView && room.status === 'playing') showGameToast(tr('The live view is back.'));
  if (now?.kind !== here.was?.kind || now?.over !== here.was?.over) { here.was = now; draw(); }
  for (const el of document.querySelectorAll('[data-league-clock]')) if (now) el.textContent = clock(now.left);
  syncAsk();
  if (++ticks % FEED_EVERY || looking) return;
  looking = true;
  try { await look(room); } finally { looking = false; }
}

async function look(room) {
  const other = otherSeat(room)?.controllerAccountId, both = theirVideo(room) && rtc.localState.video;
  if (!both) {
    picture.reset();
    here.told = false;
    return seen('waiting');
  }
  const state = picture.feed(await rtc.framesFrom(other), Date.now());
  if (online.room?.id !== room.id) return;
  seen(state);
  const said = online.room.league ?? {};
  if (online.room.status === 'lobby') {
    if (state === 'gone' && !here.told) here.told = await say('no_picture', 'app');
    return;
  }
  if (online.room.status !== 'playing' || said.withoutView) return;
  if (state === 'gone' && said.pictureLostAt == null) {
    if (await say('picture_lost', 'app')) store.set('leagueLost', room.id);
  } else if (state === 'here' && said.pictureLostAt != null && store.get('leagueLost', null) === room.id) {
    if (await say('picture_back', 'app')) store.set('leagueLost', null);  // only the app that missed it knows it is back
  }
  if (state === 'gone' && Date.now() - here.retriedAt >= RETRY_MS) {
    here.retriedAt = Date.now();
    rtc.retryPeer(other);
  }
}
function seen(state) {
  if (here.seen === state) return;
  here.seen = state;
  draw();
}

// ---------- the dialogs: over whatever is on screen, one at a time ----------
let ask = null;  // {key, el, from}
function closeAsk() {
  if (!ask) return;
  const { el, from } = ask;
  ask = null;
  el.remove();
  if (from?.isConnected) from.focus?.();
}
// buttons: [label, class, what it does], the first one the safe answer (Escape too, if `esc`)
function openAsk(key, title, text, buttons, { quits = false } = {}) {
  if (ask?.key === key) return;
  closeAsk();
  const from = document.activeElement, el = document.body.appendChild(document.createElement('div'));
  ask = { key, el, from };
  el.className = 'modal cupask';
  el.innerHTML = `<div class="modal-card" role="alertdialog" aria-modal="true" aria-labelledby="leagueRoomAsk" aria-describedby="leagueRoomText">
    <h1 id="leagueRoomAsk">${esc(title)}</h1><p class="muted" id="leagueRoomText">${esc(text)}</p>
    <div class="modal-actions">${buttons.map(([label, cls]) => `<button type="button" class="${cls}">${esc(label)}</button>`).join('')}</div></div>`;
  const all = [...el.querySelectorAll('button')];
  all.forEach((b, i) => { b.onclick = () => buttons[i][2](); });
  el.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape' && quits) { e.preventDefault(); return buttons[0][2](); }
    if (e.key === 'Tab') {
      e.preventDefault();
      const at = all.indexOf(document.activeElement);
      all[(at + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus();
    }
  };
  all[0].focus();
}
const answer = word => async () => { closeAsk(); await say(word); draw(); };

// The dialog the room's own state asks for, if any. (Stopping the camera is asked by its button.)
function syncAsk() {
  const room = online.room, said = room?.league, name = nameOf(room), now = trouble(room);
  const theyAsk = isLeague(room) && room.status === 'lobby' && said?.askedWithout && said.askedWithout !== myId();
  if (theyAsk && !here.busy) {
    return openAsk('without', tr('Play without the live view?'), [
      tr('{name} asks, because it is not getting through between your networks. Everyone in the league will see that this match was played without it.', { name }),
      here.seen === 'here' ? tr("You can see {name}'s board.", { name }) : ''].filter(Boolean).join(' '), [
      [tr('No, not without it'), 'primary', answer('refuse_without')],
      [tr('Yes, play without it'), '', answer('agree_without')]]);
  }
  if (now?.kind === 'lost' && now.over && !now.answered && !here.busy) {
    return openAsk('lost', tr('The live view is not coming back'),
      tr('Both cameras are on, but the picture is not getting through between your networks. Play on without it? Everyone in the league will see that.'), [
        [tr('Play on without it'), 'primary', answer('play_on')],
        [tr('Stop here'), '', answer('stop')]]);
  }
  if (ask && (ask.key !== 'camera' || room?.status !== 'playing')) closeAsk();
}

// True when a camera button would stop the camera in the middle of a league match: it is asked about first.
export function askStopCamera(act) {
  const room = online.room, { video, source } = rtc.localState;
  const stops = video && (act === 'online-rtc-cam' ? source === 'cam' : act === 'online-rtc-multicam' && source === 'multicam');
  if (!stops || !isLeague(room) || room.status !== 'playing' || room.league?.withoutView) return false;
  openAsk('camera', tr('Stop your camera?'), tr('{name} can end the match if it stays off for 2 minutes.', { name: nameOf(room) }), [
    [tr('Keep it on'), 'primary', closeAsk],
    [tr('Stop camera'), 'danger', () => { closeAsk(); rtc.toggleCamera(source); }]], { quits: true });
  return true;
}

// ---------- in the match ----------
// The next visit waits while a board cannot be seen; one already begun may be finished.
export function leagueHolds(m, s) {
  const room = online.room;
  if (!isLeague(room) || m?.online?.roomId !== room.id || room.status !== 'playing') return false;
  watch(room);
  return !!trouble(room) && !s?.turn?.length;
}

export function leagueBannerHtml(m) {
  const room = online.room;
  if (!isLeague(room) || m?.online?.roomId !== room.id) return '';
  watch(room);
  const now = trouble(room);
  if (!now) return errorHtml();
  const name = nameOf(room), time = '\u0001';  // (the time ticks in its own element)
  const line = (text, acts = '') => `<div class="online-banner warn league-view" role="status"><span>${
    esc(text).replace(time, `<span data-league-clock>${clock(now.left)}</span>`)}</span>${acts && `<span class="online-correct-acts">${acts}</span>`}</div>${errorHtml()}`;
  if (now.kind === 'mine') {
    return line(now.over ? tr('{name} cannot see your board. Turn your camera on, or {name} can end the match.', { name })
      : tr('{name} cannot see your board. Turn your camera on within {time}, or {name} can end the match.', { name, time }), showButtons())
      + refusedHtml();
  }
  if (now.kind === 'theirs') {
    if (!now.over) return line(tr("You cannot see {name}'s board: the camera is off. Waiting {time}", { name, time }));
    return line(compute(m).legsEnded > 0 ? tr("{name}'s camera is still off. End the match to win it, or play on without it.", { name })
      : tr("{name}'s camera is still off. End the match, and nobody wins, or play on without it.", { name }),
    `${button('end', tr('End match'), 'primary', here.busy)}${button('playon', tr('Play on without it'), '', here.busy)}`);
  }
  if (!now.over) return line(tr('The live view has dropped. Trying again, {time}', { time }));
  return line(now.answered ? tr('Waiting for {name} to answer.', { name }) : tr('The live view is not coming back'));
}

const showButtons = () => `${button('show', tr('Show your board'), 'primary')}${
  connected && cameraCount > 0 ? button('boardcams', tr('Use the board cameras')) : ''}`;
// The browser would not give the camera: its own line, and what to do.
const refusedHtml = () => (rtc.error && !rtc.localState.video ? `<p class="warn small" role="alert">${esc(rtc.error)}</p>
  <p class="muted small">${tr('Allow the camera for this site in your browser, then press Show your board again.')}</p>` : '');

// ---------- before the match ----------
const tile = (inner, label, cls = '') => `<div class="online-rtc-tile ${cls}">${inner}${label ? `<span class="online-rtc-tile-label">${esc(label)}</span>` : ''}</div>`;
const selfVideo = '<video data-rtc-self="1" autoplay playsinline muted></video>';

function checkHtml(room) {
  const said = room.league ?? {}, name = nameOf(room), mine = rtc.localState.video, me = myId();
  const other = otherSeat(room)?.controllerAccountId;
  if (!mine) {
    return `${tile(`<span>${tr('Your camera is off.')}</span>`, '', 'empty')}
      <div class="online-lobby-acts">${showButtons()}</div>${refusedHtml()}
      <p class="muted small">${esc(tr('Only {name} sees it, and nothing is recorded.', { name }))}</p>`;
  }
  const ownActs = `${rtc.localState.source === 'cam' && rtc.cameras > 1 ? button('other', tr('Other camera')) : ''}${button('stop', tr('Stop camera'))}`;
  if (!theirVideo(room)) {
    return `${tile(selfVideo, tr('Your board'))}
      <p>${tr('Turn the camera until the whole board is in the picture.')}</p>
      <div class="online-lobby-acts">${ownActs}</div>
      <p class="muted" role="status">${esc(tr("Waiting for {name}'s camera.", { name }))}</p>`;
  }
  const yes = (said.saidTheySee ?? []).includes(me), theySay = (said.saidTheySee ?? []).includes(other);
  const own = `<div class="cam-own">${tile(selfVideo, '', 'self')}<span><b>${esc(tr('{name} sees this', { name }))}</b><br>
    <span class="muted" role="status">${esc(theySay ? tr('{name} has confirmed it.', { name }) : tr('Not confirmed yet.'))}</span></span></div>
    <div class="online-lobby-acts">${ownActs}</div>`;
  const label = tr("{name}'s board", { name });
  if (here.seen === 'gone') {
    const waits = said.askedWithout === me;
    const refused = here.asked && !said.askedWithout;
    return `${tile(`<span>${esc(tr("{name}'s camera is on, but the picture does not arrive.", { name }))}</span>`, label, 'empty')}
      <div class="online-banner warn" role="status">${esc(waits ? tr('Waiting for {name} to answer.', { name })
        : refused ? tr('{name} wants the live view. Try again, or suggest another time.', { name })
          : tr('The live view is not getting through. It goes straight from one of you to the other, and your two networks do not allow that. Neither of you has done anything wrong.'))}</div>
      <p class="muted small">${tr('It may work if one of you changes network, for example from Wi-Fi to mobile data.')}</p>
      <div class="online-lobby-acts">${button('again', tr('Try again'), 'primary')}${
        waits ? '' : button('without', tr('Play without it'), '', here.busy)}${button('time', tr('Suggest another time'))}</div>${own}`;
  }
  return `${tile(`<video data-rtc-peer="${esc(other)}" autoplay playsinline muted></video>`, label)}
    <p><b>${esc(yes ? tr("You can see {name}'s board.", { name }) : tr("Can you see all of {name}'s board?", { name }))}</b></p>
    ${yes ? '' : `<div class="online-lobby-acts">${button('yes', tr('Yes, I can see it'), 'primary', here.busy)}</div>`}
    ${own}
    <p class="muted small">${esc(tr('The match starts when you have both said yes. If something is wrong with the picture, tell {name} in the chat.', { name }))}</p>`;
}

function voiceHtml() {
  if (!rtc.supported) return '';
  const { audio, muted } = rtc.localState, pill = (act, label, cls = '') =>
    `<button type="button" class="ghost online-rtc-pill ${cls}" data-act="online-rtc-${act}" ${connected ? '' : 'disabled'}>${label}</button>`;
  const heard = Object.values(rtc.peers).some(p => p.audio);
  return `<div class="online-rtc"><div class="online-rtc-bar">${audio
    ? `${pill('mute', muted ? tr('Mic muted') : tr('Mic on'), muted ? 'muted' : 'on')}${pill('mic', tr('Leave voice'))}` : pill('mic', tr('Voice chat'))}${
    heard ? pill('remote-mute', rtc.remoteAudioMuted ? tr('Unmute audio') : tr('Mute audio'), rtc.remoteAudioMuted ? 'muted' : '') : ''}</div>${
    rtc.autoplayBlocked ? `<button type="button" class="online-rtc-autoplay" data-act="online-rtc-unlock-audio">${tr('Tap to enable audio')}</button>` : ''}${
    rtc.error && rtc.localState.video ? `<p class="warn small" role="alert">${esc(rtc.error)}</p>` : ''}</div>`;
}

export function leagueLobbyHtml(room, chatHtml = '') {
  watch(room);
  const f = room.opts.fixture;
  return `<div class="online-lobby league-lobby">
    <div class="row under"><button class="ghost" data-act="league-back" data-id="${esc(f.ref)}">${tr('‹ Back')}</button>
      <h1 class="sub">${esc(tr('You v {name}', { name: nameOf(room) }))}</h1></div>
    <p class="muted">${esc([f.round ? tr('League match, round {n}', { n: f.round }) : tr('League match'), roomOptsSummary(room)].join(' · '))}</p>
    <div class="online-card cam-check"><h2>${tr('Both boards on camera')}</h2>${checkHtml(room)}${errorHtml()}</div>
    <div class="online-card">${voiceHtml()}${chatHtml}</div>
  </div>`;
}

// ---------- what the buttons do ----------
export async function leagueRoomAct(name) {
  const room = online.room;
  if (!isLeague(room)) return;
  const other = otherSeat(room)?.controllerAccountId, f = room.opts.fixture;
  switch (name.replace('league-room-', '')) {
    case 'show': if (!rtc.localState.video) await rtc.toggleCamera('cam', { rear: true }); break;
    case 'boardcams': if (!rtc.localState.video) await rtc.toggleCamera('multicam'); break;
    case 'other': picture.reset(); await rtc.otherCamera(); break;
    case 'stop': await rtc.toggleCamera(rtc.localState.source); break;
    case 'yes': await say('i_see_their_board'); break;
    case 'again':
      picture.reset();
      Object.assign(here, { seen: 'waiting', asked: false });
      rtc.retryPeer(other);
      break;
    case 'without': here.asked = await say('ask_without'); break;
    case 'time':
      await leagueAct('league-back', { id: f.ref });
      leagueView.ask = { kind: 'match', slot: f.slot };  // (drawn once the league is loaded; it has Suggest a time)
      return;
    case 'end': await say('end_for_camera'); break;
    case 'playon': await say('play_on'); break;
  }
  draw();
}

// ---------- after a match that ended early ----------
// title: what the room said by itself (online.js), used where the league has no words of its own.
export function leagueOver(ended, m, title = '') {
  const said = ended.league ?? {}, me = myId(), name = nameOf(ended);
  const seat = ended.seats?.findIndex(s => s.controllerAccountId === me) ?? -1;
  const legs = m && Array.isArray(compute(m).legs) ? compute(m).legs : [0, 0];
  if (said.endedBy === 'stopped') {
    const again = said.noAnswer
      ? said.stoppedBy === me ? tr('You did not answer. You can play it again, or the organiser settles it.')
        : said.stoppedBy ? tr('{name} did not answer. You can play it again, or the organiser settles it.', { name })
          : tr('Neither of you answered. You can play it again, or the organiser settles it.')
      : said.stoppedBy === me ? tr('You did not want to play on without the live view. You can play it again, or the organiser settles it.')
        : tr('{name} did not want to play on without the live view. You can play this match again, or the organiser settles it.', { name });
    return { title: tr('The match stopped at {a}–{b} in legs', { a: legs[seat] ?? 0, b: legs[1 - seat] ?? 0 }), line: again };
  }
  const won = ended.winnerSeat, full = ended.opts?.legs;
  const line = won == null ? tr('This match is still to be played.')
    : tr('The win counts in the table, {a}–{b} in legs.', { a: full, b: legs[1 - won] ?? 0 });
  if (said.endedBy === 'camera') {
    const mine = ended.leftBy === me;
    return { line, title: won == null
      ? mine ? tr('Your camera was off too long before Leg 1 ended, so nobody wins.') : tr("{name}'s camera stayed off before Leg 1 ended, so nobody wins.", { name })
      : mine ? tr('Your camera was off too long, so {name} ended the match and won.', { name }) : tr("{name}'s camera stayed off. You win.", { name }) };
  }
  return { title, line };
}
