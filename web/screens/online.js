// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Online Play hub (#/online), deep-link join (#/online/join/<CODE>), and
// waiting room (#/online/room/<ID>) with zero-dependency inline SVG QR.

import { roundName } from '../tournament.js';
import { GAMES } from '../games/index.js';
import { CURRENT_RULES } from '../games/zombies.js';
import { compute, gameById } from '../engine.js';
import {
  CHAT_MAX_CHARS, cleanChatText, cleanRoomOpts, formatCode, groupSeatsByBoard, isRandomMatch, nextOnlineWizardStep, normalizeCode,
  onlineOptionsForGame, presenceLabel, profileMetrics, qrSvg, resolveOnlineHubTab, resolveOnlineWizardStep,
  shouldShowChat, shouldShowRtc, sortFriendsByPresence, syncOnlineGameOpts,
} from '../online.js';
import { dropGoing } from '../pairkeep.js';
import { invitedHtml } from './invited.js';
import { localeFor, t, tp } from '../i18n.js';
import { roomNews, tell } from '../announce.js';
import { findMatchEnabled, onlineEnabled, onlineFeature } from './home.js';
import { renderLanding } from './landing.js';
import { reportEndedButton, reportMessageButton, reportPlayerButton } from './reportplayer.js';
import { blockPlayerButton, gateHtml } from './onlinesafety.js';
import { confirmNewGame, isOnlineMatch } from './game.js';
import { askLeaveBull, bulloffHolding, bulloffLive, bulloffUndo, inBull, renderBulloff } from './bulloff.js';
import { askStopCamera, leagueLobbyHtml } from './leagueroom.js';
import { averageLine, findHtml, findTab, lookAgain, randomOver, searching, starsLine } from './findmatch.js';
import {
  $app, account, cameraCount, connected, esc, fit, focusSelectorFor, mark, match, online, pageFoot, pageHead, goStore, phone, players,
  refreshStatus, rtc, saveSettings, screen, setMatch, setScreen, settings, store,
} from '../app.js';

export const onlineView = {
  hubTab: null,  // not chosen yet
  wizardStep: 1,
  showMoreGames: false,
  sportsOpen: false,  // the World of Sports card is opened
  gameId: 'x01',
  joinCode: null,
  roomId: null,  // the room an address asked for, until it is loaded (the address keeps it: app.js, place())
  codeInput: '',
  guestInput: '',
  friendCodeInput: '',
  opts: { start: 501, legs: 1, sets: 1, in: 'straight', out: 'double', maxDarts: 0 },
  busy: false,
  error: '',
  notice: '',
  copied: false,
  friendCopied: false,
  friendBusy: false,
  friendError: '',
  friendNotice: '',
  profile: null,
  showBlocked: false,
  chatDraft: '',
  activeRoom: null,
  armed: null,  // the button that asked for a second tap
  said: null,  // who was in the room when that was last read out (roomNews)
  focus: null,  // the selector of a button in use that is off just now (renderOnline)
};

const maxSeatsFor = gameId => gameById(gameId)?.maxPlayers ?? 8;

function syncOnlineOpts(gameId = onlineView.gameId) {
  const { game, opts } = syncOnlineGameOpts(gameId, onlineView.opts, { arcadeOn: false });
  onlineView.gameId = game.id;
  onlineView.opts = opts;
  return game;
}

function syncLiveInputs() {
  const codeEl = document.getElementById('online-code');
  if (codeEl) onlineView.codeInput = codeEl.value;
  const friendEl = document.getElementById('online-friend-code');
  if (friendEl) onlineView.friendCodeInput = friendEl.value;
  const guestEl = document.getElementById('online-guest-name');
  if (guestEl) onlineView.guestInput = guestEl.value;
  const chatEl = document.getElementById('online-chat-input');
  if (chatEl) onlineView.chatDraft = chatEl.value;
}

// What went wrong, in the app's words: a request that never got there has only the browser's own.
const why = (e, other) => e instanceof TypeError || ['TimeoutError', 'AbortError'].includes(e?.name)
  ? t('Could not reach the site. Try again.') : e?.message || other;

// While Friends is open the list is asked for again: somebody else's request, or their yes, comes with no message.
const FRIENDS_EVERY = 8000;
let friendsTimer = 0, friendsSeen = '';
export function friendsChanged() {
  const now = JSON.stringify(online.friends ?? null), changed = now !== friendsSeen;
  friendsSeen = now;
  return changed;
}
function watchFriends() {
  clearTimeout(friendsTimer);
  if (screen !== 'online' || onlineView.hubTab !== 'friends' || online.room || !account.hosted || !account.account) return;
  friendsTimer = setTimeout(() => {
    if (document.hidden || onlineView.friendBusy) return watchFriends();
    online.loadFriends().catch(() => {}).then(watchFriends);
  }, FRIENDS_EVERY);
}

// Buttons that can't be taken back ask for a second tap: which one is waiting for it.
const armKey = (act, id = '') => `${act} ${id}`;
const armed = (act, id) => onlineView.armed === armKey(act, id);

let copiedTimer = 0;
let friendCopiedTimer = 0;

function presenceText(state) {
  const label = presenceLabel(state);
  if (label === 'In Lobby') return t('In Lobby');
  if (label === 'In Match') return t('In Match');
  if (label === 'Online') return t('Online');
  return t('Offline');
}

export function inputBadgeLabel(mode) {
  if (mode === 'multi-cam') return t('Multi-Cam');
  if (mode === 'phone-beta') return t('Phone Cam (Beta)');
  return t('Manual');
}

export function currentInputMode() {
  if (connected && cameraCount > 0) return 'multi-cam';
  if (phone.scoring()) return 'phone-beta';
  return 'manual';
}

export function myDisplayName() {
  return account.account?.nickname || players[0]?.name || t('Player');
}

function inviteUrlFor(code) {
  return `${location.origin}${location.pathname}#/online/join/${code}`;
}

export function roomOptsSummary(room) {
  const game = gameById(room?.gameId);
  if (!game) return room?.gameId || 'X01';
  const o = cleanRoomOpts(room.gameId, room.opts);
  for (const opt of game.options) {
    if (o[opt.key] == null) o[opt.key] = opt.default;
  }
  if (game.id === 'zombies') o.pace = 'turn';
  const bits = game.options.map(opt => opt.brief?.(o[opt.key], o)).filter(Boolean);
  if (Number(o.shotTimer) > 0) bits.push(`${Number(o.shotTimer)}s ${t('shot clock')}`);
  return bits.length ? `${t(game.name)} · ${bits.join(' · ')}` : t(game.name);
}

export function openOnline(opts = {}) {
  onlineView.roomId = opts.roomId ?? null;
  onlineView.profile = null;
  if (opts.invalidCode) {
    onlineView.joinCode = null;
    onlineView.hubTab = 'join';
    onlineView.error = t("That isn't a room code. A code is 6 letters and numbers: check it with your friend.");
  } else if (opts.joinCode) {
    onlineView.joinCode = opts.joinCode;
    onlineView.codeInput = formatCode(opts.joinCode);
    onlineView.hubTab = resolveOnlineHubTab({ tab: onlineView.hubTab, hasJoinCode: true });
    onlineView.error = '';
  } else if (findTab()) {  // the tab they last used here, but always the search while one is on
    onlineView.hubTab = searching() ? 'find' : onlineView.hubTab ?? store.get('onlineTab', 'find');
  }
  lookAgain();
  if (account.hosted && account.account) {
    online.loadFriends().catch(() => {});
    // in a match, or a room, that is not on this page: the way back to it
    if (!opts.roomId) online.activeRoom().then(room => {
      onlineView.activeRoom = room && !(online.room?.id === room.id && room.status === 'lobby') ? room : null;
      if (screen === 'online') renderOnline();
    }).catch(() => {});
  }
  if (account.account) dropGoing(goStore);  // it is on screen now: no need to bring it back after signing in
  if (opts.roomId) {
    onlineView.joinCode = null;
    onlineView.error = '';
    if (account.hosted && account.account) {
      onlineView.busy = true;
      renderOnline();
      online.loadRoom(opts.roomId).then(() => {
        onlineView.busy = false;
        onlineView.roomId = null;
        if (screen === 'online') renderOnline();
      }, e => {
        onlineView.busy = false;
        onlineView.roomId = null;
        onlineView.error = why(e, t('Could not load room.'));
        if (screen === 'online') renderOnline();
      });
      return;
    }
  }
  renderOnline();
}

function localNoticeHtml() {
  return `<div class="online-card online-notice">
    <h2>${t('Online play')}</h2>
    <p>${t('Online play is on our website. Sign in there to play a friend.')}</p>
    <div class="row"><a class="linkopen primary" href="https://app.dartssam.co.uk/#/online" target="_blank" rel="noopener">${t('Open {site}', { site: 'app.dartssam.co.uk' })}</a></div>
  </div>`;
}

// The page can be drawn before the site has said who is signed in (a refresh, an invite link): not the home server's notice.
function pendingHtml() {
  return account.pending === 'asking' ? `<p class="muted" role="status">${t('Loading…')}</p>` : `<div class="online-card online-notice">
    <h2>${t('Online play')}</h2>
    <p role="alert">${t('Could not reach the site. Try again.')}</p>
    <div class="row"><button class="primary" data-act="online-reload">${t('Try again')}</button></div>
  </div>`;
}

function guestPromptHtml() {
  if (onlineView.joinCode) return invitedHtml('room', onlineView.joinCode, () => { if (screen === 'online') renderOnline(); });
  return `<div class="online-card online-notice">
    <h2>${t('Online play')}</h2>
    <p class="muted">${findMatchEnabled() ? t('Sign in to find a match, or to play a friend with a 6-character code.') : t('Sign in to create a private room or join a friend with a 6-character code.')}</p>
    <div class="row"><button class="primary" data-act="guest-signin">${t('Sign in')}</button></div>
  </div>`;
}

function wizardStepperHtml(activeStep, { inLobby = false } = {}) {
  const steps = [
    { n: 1, label: t('Game') },
    { n: 2, label: t('Rules') },
    { n: 3, label: t('Lobby') },
  ];
  const items = steps.map(({ n, label }) => {
    const isCur = n === activeStep;
    const isDone = n < activeStep;
    const cls = `online-step${isCur ? ' cur' : ''}${isDone ? ' done' : ''}`;
    const curAttr = isCur ? ' aria-current="step"' : '';
    const inner = `<span class="online-step-num">${n}</span><span class="online-step-label">${esc(label)}</span>`;
    if (!inLobby && n <= 2) {
      return `<button type="button" class="${cls}" data-act="online-wiz-step" data-step="${n}"${curAttr}${onlineView.busy ? ' disabled' : ''}>${inner}</button>`;
    }
    return `<span class="${cls}"${curAttr}>${inner}</span>`;
  }).join('');
  return `<nav class="online-stepper" aria-label="${esc(t('Room setup steps'))}">${items}</nav>`;
}

function lobbyChatHtml() {
  const muted = settings.muteReactions === true;
  if (!shouldShowChat({ isOnline: true, simple: false, tv: false, muted })) {
    return `<div class="online-chat muted">
      <div class="online-chat-bar">
        <button type="button" class="ghost online-chat-mute" data-act="online-chat-mute">${t('Show chat')}</button>
      </div>
    </div>`;
  }
  const open = online.chatOpen;
  const unread = online.chatUnread;
  const msgs = online.chat;
  const myId = account.account?.id ?? null;
  const badge = !open && unread > 0 ? ` <span class="online-chat-badge">${unread > 99 ? '99+' : unread}</span>` : '';
  const listHtml = msgs.length
    ? msgs.map(m => {
      const mine = myId != null && m.fromAccountId === myId;
      return `<div class="online-chat-msg ${mine ? 'mine' : 'other'}">
        <span class="online-chat-sender">${esc(m.fromName || t('Player'))}</span>
        <span class="online-chat-text">${esc(m.text || '')}</span>${mine ? '' : reportMessageButton(m)}
      </div>`;
    }).join('')
    : `<p class="online-chat-empty muted small">${t('No messages yet.')}</p>`;
  return `<div class="online-chat${open ? ' open' : ''}">
    <div class="online-chat-bar">
      <button type="button" class="ghost online-chat-toggle${open ? ' on' : ''}" data-act="online-chat-toggle" aria-expanded="${open}">${t('Chat')}${badge}</button>
      ${open ? `<button type="button" class="ghost online-chat-mute" data-act="online-chat-mute">${t('Hide chat')}</button>` : ''}
    </div>
    ${open ? `<div class="online-chat-drawer">
      <div class="online-chat-list" role="log" aria-live="polite" aria-label="${esc(t('Room chat'))}">${listHtml}</div>
      <div class="online-chat-form">
        <input id="online-chat-input" class="online-chat-input" type="text" maxlength="${CHAT_MAX_CHARS}" autocomplete="off" placeholder="${esc(t('Send a message…'))}" value="${esc(onlineView.chatDraft)}" aria-label="${esc(t('Message'))}" ${connected ? '' : 'disabled'}>
        <button type="button" class="primary" data-act="online-chat-send" ${connected ? '' : 'disabled'}>${t('Send')}</button>
      </div>
    </div>` : ''}
  </div>`;
}

// The call's buttons, for the throw-off's screen (bulloff.js).
export const callHtml = room => lobbyRtcHtml(room, groupSeatsByBoard(room.seats ?? []));
function lobbyRtcHtml(room, groups) {
  if (!shouldShowRtc({ isOnline: true, simple: false, tv: false }) || !rtc?.supported) return '';
  const local = rtc.localState;
  const peers = rtc.peers;
  const myId = account.account?.id ?? null;
  const remotePeers = Object.values(peers).filter(p => p.accountId !== myId);
  const hasRemoteAudio = remotePeers.some(p => p.audio);
  const videoPeers = remotePeers.filter(p => p.video);
  const hasAnyVideo = videoPeers.length > 0 || local.video;
  const hasMulti = connected && cameraCount > 0;
  const nameFor = aid => groups.find(g => g.controllerAccountId === aid)?.boardName || t('Player');
  const others = groups.filter(g => g.controllerAccountId !== myId);
  const only = others.length === 1 ? { name: esc(others[0].boardName || t('Player')) } : null;  // the one person this reaches

  const micPills = local.audio
    ? `<button type="button" class="ghost online-rtc-pill ${local.muted ? 'muted' : 'on'}" data-act="online-rtc-mute">${local.muted ? t('Unmute my mic') : t('Mute my mic')}</button>
       <button type="button" class="ghost online-rtc-pill" data-act="online-rtc-mic">${t('Leave voice')}</button>`
    : `<button type="button" class="ghost online-rtc-pill" data-act="online-rtc-mic" ${connected ? '' : 'disabled'}>${only ? t('Talk to {name}', only) : t('Voice chat')}</button>`;
  const remoteMutePill = hasRemoteAudio
    ? `<button type="button" class="ghost online-rtc-pill${rtc.remoteAudioMuted ? ' muted' : ''}" data-act="online-rtc-remote-mute">${rtc.remoteAudioMuted ? (only ? t('Unmute {name}', only) : t('Unmute audio')) : (only ? t('Mute {name}', only) : t('Mute audio'))}</button>`
    : '';
  const camPill = `<button type="button" class="ghost online-rtc-pill${local.video && local.source === 'cam' ? ' on' : ''}" data-act="online-rtc-cam" aria-pressed="${local.video && local.source === 'cam'}" ${connected ? '' : 'disabled'}>${local.video && local.source === 'cam' ? t('Stop camera') : t('Share camera')}</button>`;
  const multiPill = hasMulti
    ? `<button type="button" class="ghost online-rtc-pill${local.video && local.source === 'multicam' ? ' on' : ''}" data-act="online-rtc-multicam" aria-pressed="${local.video && local.source === 'multicam'}">${local.video && local.source === 'multicam' ? t('Stop board cam') : t('Board cam')}</button>`
    : '';
  const videoTogglePill = hasAnyVideo
    ? `<button type="button" class="ghost online-rtc-pill${!rtc.remoteVideoCollapsed ? ' on' : ''}" data-act="online-rtc-video-toggle" aria-expanded="${!rtc.remoteVideoCollapsed}">${t('Video')}</button>`
    : '';

  const autoplayHtml = rtc.autoplayBlocked
    ? `<button type="button" class="online-rtc-autoplay" data-act="online-rtc-unlock-audio">${t('Tap to enable audio')}</button>`
    : '';
  const errHtml = rtc.error ? `<p class="warn small online-rtc-err" role="alert">${esc(rtc.error)}</p>` : '';

  let tilesHtml = '';
  if (hasAnyVideo && !rtc.remoteVideoCollapsed) {
    const remoteTiles = videoPeers.map(p => `<div class="online-rtc-tile${p.speaking ? ' speaking' : ''}" data-rtc-speak="${esc(p.accountId)}">
      <video data-rtc-peer="${esc(p.accountId)}" autoplay playsinline muted></video>
      <span class="online-rtc-tile-label">${esc(nameFor(p.accountId))}</span>
    </div>`).join('');
    const selfTile = local.video
      ? `<div class="online-rtc-tile self">
        <video data-rtc-self="1" autoplay playsinline muted></video>
        <span class="online-rtc-tile-label">${t('You')}</span>
      </div>`
      : '';
    tilesHtml = `<div class="online-rtc-tiles">${remoteTiles}${selfTile}</div>`;
  }

  return `<div class="online-rtc">
    <div class="online-rtc-bar">${micPills}${remoteMutePill}${camPill}${multiPill}${videoTogglePill}</div>
    ${autoplayHtml}
    ${errHtml}
    ${tilesHtml}
  </div>`;
}

// Create a private room from the wizard's current game and options.
// Who throws first: what this device chose last, closest to the bull the first time.
const FIRST_CHOICES = [['bull', 'Closest to bull'], ['random', 'Random'], ['host', 'Host']];
const FIRST_HELP = {
  bull: 'You each throw one dart at the bull on your own board. The nearest throws first.',
  random: 'One of you is picked when the match starts.',
  host: 'The host throws the first dart.',
};
const firstChoices = () => FIRST_CHOICES.filter(([v]) => v !== 'bull' || onlineFeature('bullOff'));
const firstChoice = () => firstChoices().find(([v]) => v === store.get('onlineFirst', 'bull'))?.[0] ?? (onlineFeature('bullOff') ? 'bull' : 'host');

// The lobby's line about it (a room made before the setting is the host's).
function firstLine(room) {
  if (room.gameId === 'zombies') return '';
  const first = room.opts?.first ?? 'host';
  const seats = room.seats ?? [];
  const pair = seats.length === 2 && new Set(seats.map(s => s.controllerAccountId)).size === 2;
  return first === 'bull' && seats.length >= 2 && !pair
    ? t('Closest to bull is for two players on two boards. This match starts at random.')
    : `${t('Who throws first?')} ${t(FIRST_CHOICES.find(([v]) => v === first)?.[1] ?? 'Host')}`;
}

async function createWizardRoom() {
  const game = syncOnlineOpts(onlineView.gameId);
  const opts = {};
  for (const opt of game.options) opts[opt.key] = onlineView.opts[opt.key] ?? opt.default;
  if (Number(onlineView.opts.shotTimer) > 0) opts.shotTimer = Number(onlineView.opts.shotTimer);
  if (game.id !== 'zombies') opts.first = firstChoice();
  if (game.id === 'zombies') {
    opts.pace = 'turn';
    opts.rules = CURRENT_RULES; // new rooms get the current balance
  }
  await online.createRoom({
    gameId: game.id,
    opts,
    displayName: myDisplayName(),
    inputMode: currentInputMode(),
  });
}

// Join from the bell's list: as the banner's Accept, but a refusal is the caller's to show.
export async function acceptInvite(code) {
  await online.joinRoom({ code, displayName: myDisplayName(), inputMode: currentInputMode() });
  onlineView.error = '';
  openOnline();
  mark();
}

// What the sender is told: somebody who can't see the invite now still gets it.
function inviteSent(accountId) {
  const friend = online.friends?.accepted?.find(f => f.accountId === accountId);
  const name = friend?.nickname;
  if (friend?.presence === 'in_game') return t('{name} is in a match. The invite waits until your room closes.', { name });
  if (friend && (friend.presence ?? 'offline') === 'offline') return t('{name} is offline. The invite waits until your room closes.', { name });
  return t('Invitation sent.');
}

export function showInviteDeclined({ name }) {
  onlineView.inviteStatus = t('{name} declined your invite.', { name });
  onlineView.inviteRoom = online.room?.id ?? null;
  if (screen === 'online') renderOnline();
}

export function showOnlineInvite({ name, code, roomId }) {
  const viewer = account.account?.id;
  const available = () => viewer && viewer === account.account?.id && !match && !onlineView.busy && !bulloffLive()
    && ['online', 'home', 'hub'].includes(screen) && (screen === 'online' || onlineEnabled());
  if (!available()) return;
  // Keep the prompt outside the lobby so presence changes do not steal focus.
  document.getElementById('online-incoming')?.remove();
  const prompt = document.createElement('aside');
  prompt.id = 'online-incoming';
  prompt.className = 'online-card';
  prompt.setAttribute('role', 'status');
  prompt.innerHTML = `<b>${esc(t('{name} invited you to play.', { name }))}</b>
    <div class="row"><button class="primary" type="button">${t('Accept')}</button>
    <button type="button">${t('Decline')}</button></div>`;
  const [accept, decline] = prompt.querySelectorAll('button');
  decline.onclick = () => {
    prompt.remove();
    if (roomId) online.declineInvite(roomId).catch(() => {});
  };
  accept.onclick = () => {
    prompt.remove();
    if (!available() || online.room?.status === 'lobby') return;
    openOnline({ joinCode: code });
    onlineAct('online-join', { code });
  };
  document.body.append(prompt);
  setTimeout(() => prompt.remove(), 30000);
}

// The microphone and camera stay on when a player looks at another page: there a strip says so, with the way to stop
// them. A page with the call's own buttons (the room, the throw-off, the match) needs none.
export function refreshCallStrip() {
  const { audio, muted, video, source } = rtc.localState;
  let strip = document.getElementById('call-strip');
  const own = screen === 'game' ? !!match?.online : !!$app.querySelector('[data-act^="online-rtc-"]');
  if (!(audio || video) || own || screen === 'overlay') return strip?.remove();
  const me = account.account?.id;
  const others = [...new Set((online.room?.seats ?? []).filter(s => s.controllerAccountId !== me && !s.isGuest).map(s => s.displayName))];
  const button = (act, words) => `<button type="button" data-act="${act}">${words}</button>`;
  const html = `<span><i class="micdot" aria-hidden="true"></i>${others.length ? t("You're on a call with {name}", { name: esc(others.join(', ')) }) : t('Voice chat')}</span>
    ${audio ? button('online-rtc-mute', muted ? t('Unmute my mic') : t('Mute my mic')) + button('online-rtc-mic', t('Leave voice')) : ''}
    ${video ? button(source === 'multicam' ? 'online-rtc-multicam' : 'online-rtc-cam', source === 'multicam' ? t('Stop board cam') : t('Stop camera')) : ''}`;
  if (!strip) {
    strip = document.createElement('aside');
    strip.id = 'call-strip';
    strip.setAttribute('role', 'status');
    strip.onclick = e => { const act = e.target.closest('button')?.dataset.act; if (act) onlineAct(act); };
    document.body.append(strip);
  }
  if (strip.shown === html) return;
  const held = strip.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  strip.innerHTML = strip.shown = html;
  if (held) (strip.querySelector(`[data-act="${held}"]`) ?? strip.querySelector('button'))?.focus();
}

function lobbyHtml(room) {
  const myId = account.account?.id ?? null;
  const isHost = myId != null && room.hostId === myId;
  const mySeat = (room.seats ?? []).find(s => s.controllerAccountId === myId);
  const ready = !!mySeat?.ready;
  const seats = room.seats ?? [];
  const maxSeats = room.opts?.fixture ? 2 : maxSeatsFor(room.gameId);
  const formatted = formatCode(room.code);
  const url = inviteUrlFor(room.code);
  const qr = room.code ? qrSvg(url, { label: t('Invite QR code for room {code}', { code: formatted }) }) : '';
  const invitees = seats.length >= maxSeats ? [] : (online.friends?.accepted ?? []).filter(f =>
    f.presence === 'online' && !seats.some(s => s.controllerAccountId === f.accountId));
  // A tournament's match has its players seated for them: it starts once both are really there.
  const waiting = seats.length < 2 || (!!room.opts?.fixture && seats.some(s => !s.connected));
  const missing = room.opts?.fixture ? seats.find(s => !s.connected && s.controllerAccountId !== myId) : null;
  const canStart = isHost && !waiting && seats.length <= maxSeats && !onlineView.busy;
  const err = onlineView.error || online.error;

  const groups = groupSeatsByBoard(seats);
  const rtcLocal = rtc?.localState ?? { audio: false, muted: false, video: false, source: 'none', speaking: false };
  const rtcPeers = rtc?.peers ?? {};
  const boardGroupsHtml = groups.map(group => {
    const cid = group.controllerAccountId;
    const isMe = cid != null && cid === myId;
    const peerInfo = isMe ? rtcLocal : (cid ? (rtcPeers[cid] ?? online.rtcPeers?.[cid] ?? null) : null);
    const hasAudio = !!peerInfo?.audio;
    const hasVideo = !!peerInfo?.video;
    const isMuted = isMe && rtcLocal.muted;
    const isSpeaking = isMe ? rtcLocal.speaking : !!peerInfo?.speaking;
    const rtcBadge = cid && (hasAudio || hasVideo)
      ? `<span class="online-rtc-speaking${isSpeaking ? ' speaking' : ''}" data-rtc-speak="${esc(cid)}">${hasAudio ? (isMuted ? t('Mic muted') : t('Mic on')) : ''}${hasAudio && hasVideo ? ' · ' : ''}${hasVideo ? t('Cam') : ''}</span>`
      : '';
    const rows = group.seats.map(s => {
      const hostTag = !s.isGuest && s.controllerAccountId === room.hostId ? ` <span class="online-host">${t('Host')}</span>` : '';
      const guestTag = s.isGuest ? ` <span class="online-guest-tag">${t('Guest')}</span>` : '';
      const youTag = !s.isGuest && s.controllerAccountId === myId ? ` <span class="muted small">(${t('You')})</span>` : '';
      const stateLabel = s.ready ? t('Ready') : t('Not ready');
      const mode = s.inputMode === 'multi-cam' ? 'multi-cam' : s.inputMode === 'phone-beta' ? 'phone-beta' : 'manual';
      const removeBtn = s.isGuest && s.controllerAccountId === myId
        ? `<button class="ghost online-seat-rm" data-act="online-seat-remove" data-seat="${s.seat}" title="${esc(t('Remove local player'))}" aria-label="${esc(t('Remove local player'))}" ${onlineView.busy ? 'disabled' : ''}>×</button>`
        : '';
      return `<li class="online-seat">
        <span class="dot ${s.connected ? 'ok' : ''}" title="${esc(s.connected ? t('Connected') : t('Connecting…'))}"></span>
        <span class="online-seat-main">
          <b>${esc(s.displayName)}${hostTag}${guestTag}${youTag}</b>
          <span class="online-badge ${mode}">${esc(inputBadgeLabel(mode))}</span>
        </span>
        <span class="online-ready-tag ${s.ready ? 'on' : ''}">${stateLabel}</span>
        ${removeBtn}
      </li>`;
    }).join('');
    return `<div class="online-board-group">
      <div class="online-board-head"><span>${t("{name}'s board", { name: esc(group.boardName) })}</span>${rtcBadge}${isMe ? '' : `<span class="online-about">${reportPlayerButton(cid)}${blockPlayerButton(cid)}</span>`}</div>
      <ul class="online-seats">${rows}</ul>
    </div>`;
  }).join('');

  // Not somebody already in the room, nor a friend: they play from their own board (a past opponent is in the players' list).
  const mySeatedNames = new Set([...seats.map(s => s.displayName), ...(online.friends?.accepted ?? []).map(f => f.nickname)]
    .map(n => String(n || '').trim().toLowerCase()).flatMap(n => [n, n.slice(0, 16).trim()]));  // (a player's name here is an account's, cut to 16)
  const rosterChips = players
    .filter(p => !mySeatedNames.has(String(p.name || '').trim().toLowerCase()))
    .slice(0, 6)
    .map(p => `<button class="chip ghost" data-act="online-seat-add" data-name="${esc(p.name)}" ${onlineView.busy ? 'disabled' : ''}>+ ${esc(p.name)}</button>`)
    .join('');
  const addLocalHtml = seats.length < maxSeats ? `<div class="online-add-local">
    <div class="online-add-head">${t('Add local player')}</div>
    ${rosterChips ? `<div class="online-roster-chips">${rosterChips}</div>` : ''}
    <div class="online-guest-row">
      <input id="online-guest-name" class="online-guest-input" type="text" maxlength="24" autocomplete="off" placeholder="${esc(t('Guest name'))}" value="${esc(onlineView.guestInput)}" aria-label="${esc(t('Local player name'))}">
      <button data-act="online-seat-add-input" ${onlineView.busy ? 'disabled' : ''}>${t('Add')}</button>
    </div>
  </div>` : '';

  // A tournament's match: its two players are set, so there is nothing to set up or to invite anyone to.
  const fixture = room.opts?.fixture;
  const full = seats.length >= 2;  // somebody has come: the players, and Start, before the invitation
  const hostName = seats.find(s => s.controllerAccountId === room.hostId)?.displayName || t('Host');
  return `${isHost && !fixture ? wizardStepperHtml(3, { inLobby: true }) : ''}
    <div class="online-lobby${full && !fixture ? ' full' : ''}">
    ${fixture ? `<div class="online-card online-invite">
      <h2>${t('Tournament match')}</h2>
      <p>${esc([fixture.rounds ? roundName({ data: { slots: { length: 2 ** fixture.rounds - 1 } } }, fixture.round) : '',
        seats.length === 2 ? seats.map(s => s.displayName).join(' v ') : ''].filter(Boolean).join(' · '))}</p>
      <p class="muted small">${esc(roomOptsSummary(room))}</p>
      <div class="row online-invite-acts"><button data-act="tour-cup-back" data-id="${esc(fixture.ref)}">${t('Back to the tournament')}</button></div>
    </div>` : `<div class="online-card online-invite">
      <h2>${t('Private room')}</h2>
      <p class="muted small">${esc(roomOptsSummary(room))}</p>
      ${firstLine(room) ? `<p class="muted small">${esc(firstLine(room))}</p>` : ''}
      ${isHost ? `${qr ? `<div class="online-qr">${qr}</div>` : ''}
      <div class="online-code-big" aria-label="${esc(t('Room code'))}">${esc(formatted)}</div>
      <div class="row online-invite-acts">
        <button class="primary" data-act="online-share">${onlineView.copied ? t('Link copied') : t('Share / Copy link')}</button>
      </div>
      <p class="muted small">${t('Scan the QR code or share the code with your opponent.')}</p>` : ''}
      ${invitees.length ? `<div class="row online-invite-acts">${invitees.map(f =>
        `<button class="ghost" data-act="online-invite" data-id="${esc(f.accountId)}">${esc(t('Invite {name}', { name: f.nickname }))}</button>`).join('')}</div>` : ''}
      ${onlineView.inviteRoom === room.id ? `<p role="status">${esc(onlineView.inviteStatus)}</p>` : ''}
    </div>`}
    <div class="online-card online-players-card">
      <h2>${fixture ? t('Players') : t('Players ({n}/{max})', { n: seats.length, max: maxSeats })}</h2>
      ${boardGroupsHtml}
      ${fixture ? '' : addLocalHtml}
      ${waiting ? `<p class="muted small">${missing ? t('Waiting for {name} to come in…', { name: esc(missing.displayName) }) : t('Waiting for another player to join…')}</p>` : ''}
      ${full && !isHost ? `<p role="status">${t('Waiting for {name} to start the match.', { name: esc(hostName) })}</p>` : ''}
      ${err ? `<p class="warn small">${esc(t(err))}</p>` : ''}
      <div class="online-lobby-acts">
        <button class="${ready ? 'on' : ''}" data-act="online-ready" aria-pressed="${!!ready}" ${onlineView.busy ? 'disabled' : ''}>${ready ? '<span aria-hidden="true">✓</span> ' : ''}${t('Ready')}</button>
        ${isHost ? `<button class="primary" data-act="online-start" ${canStart ? '' : 'disabled'}>${t('Start match')}</button>` : ''}
        ${fixture ? '' : `<button class="danger ghost" data-act="online-leave" ${onlineView.busy ? 'disabled' : ''}>${t('Leave room')}</button>`}
      </div>
      ${lobbyRtcHtml(room, groups)}
      ${lobbyChatHtml()}
    </div>
  </div>`;
}

function createWizardHtml() {
  const game = syncOnlineOpts(onlineView.gameId);
  const o = onlineView.opts;
  const step = resolveOnlineWizardStep({ hasRoom: false, step: onlineView.wizardStep });
  onlineView.wizardStep = step;

  const primaryGames = [
    ...GAMES.filter(g => g.kind === 'match' && !g.collection),
    // DISABLED: Zombie Siege online — 30 Dec 2026, 2.4. Original intent: turn-based sieges in online rooms.
    // Why disabled: whoever waits isn't told to, and a partner who drops out stops the game without a word.
    // Re-enable (here and in syncOnlineOpts) if the stage shows Online's banners, whose turn it is, and Leave match.
  ];
  const sportGames = GAMES.filter(g => g.kind === 'match' && g.collection === 'world-of-sports')
    .sort((a, b) => t(a.name).localeCompare(t(b.name), localeFor()));
  const moreGames = GAMES.filter(g => g.kind === 'training');
  const moreOpen = onlineView.showMoreGames;
  const cardHtml = g => `<button type="button" class="game-card ${g.id === game.id ? 'on' : ''}" data-act="online-game" data-game="${g.id}" aria-pressed="${g.id === game.id}">
    <b>${esc(t(g.name))}</b>
    <span>${esc(t(g.blurb))}</span>
  </button>`;

  let stepBody = '';
  if (step === 1) {
    // The sports share one card, as on Play (screens/home.js).
    stepBody = onlineView.sportsOpen ? `<div class="game-group-heading"><button type="button" class="link" data-act="online-sports">${t('‹ Back')}</button><h3 class="group">${t('World of Sports')}</h3></div>
      <div class="online-mode-grid">${sportGames.map(cardHtml).join('')}</div>`
      : `<div class="online-mode-grid">${primaryGames.map(cardHtml).join('')}
        <button type="button" class="game-card ${game.collection === 'world-of-sports' ? 'on' : ''}" aria-pressed="${game.collection === 'world-of-sports'}" data-act="online-sports">
          <b>${t('World of Sports')}</b>
          <span>${t('Darts games inspired by sports from around the world.')}</span>
        </button></div>
      <div class="online-more-wrap">
        <button type="button" class="ghost online-more-toggle" data-act="online-more-toggle" aria-expanded="${moreOpen}">
          ${moreOpen ? t('Hide practice & party') : t('Practice & party')} (${moreGames.length})
        </button>
        ${moreOpen ? `<div class="online-mode-grid online-mode-grid-more">${moreGames.map(cardHtml).join('')}</div>` : ''}
      </div>`;
    stepBody += `<div class="online-wizard-nav">
        <span class="online-wizard-sel muted small">${t('Selected: {game}', { game: `<b>${esc(t(game.name))}</b>` })}</span>
        <button type="button" class="primary" data-act="online-wiz-next" ${onlineView.busy ? 'disabled' : ''}>${t('Next: Rules')}</button>
      </div>`;
  } else {
    const entries = onlineOptionsForGame(game, o);
    const optsHtml = entries.length ? entries.map(({ opt, locked, lockedLabel }) => {
      if (locked) {
        return `<div class="opt"><span>${t(opt.label)}</span><div class="choices"><span class="online-opt-locked">${t(lockedLabel || 'Turn-based')}</span></div></div>`;
      }
      if (opt.choices) {
        const wide = opt.choices.length >= 4 ? ' opt-wide' : '';
        return `<div class="opt${wide}"><span>${t(opt.label)}</span><div class="choices" role="group" aria-label="${esc(t(opt.label))}">${opt.choices.map(([v, l]) =>
          `<button type="button" class="${o[opt.key] === v ? 'on' : ''}" aria-pressed="${o[opt.key] === v}" data-act="online-opt" data-key="${opt.key}" data-val="${esc(JSON.stringify(v))}">${t(l)}</button>`
        ).join('')}</div></div>`;
      }
      const val = o[opt.key] ?? opt.default;
      const atMin = val <= opt.min;
      const atMax = val >= opt.max;
      const displayVal = opt.zero && val === 0 ? t(opt.zero) : val;
      return `<div class="opt opt-compact"><span>${t(opt.label)}</span><div class="stepper">
        <button type="button" data-act="online-step" data-key="${opt.key}" data-dir="-1" ${atMin ? 'disabled' : ''} aria-label="${esc(`${t(opt.label)}, ${displayVal}: ${t('Decrease')}`)}">−</button>
        <span class="online-step-val">${esc(displayVal)}</span>
        <button type="button" data-act="online-step" data-key="${opt.key}" data-dir="1" ${atMax ? 'disabled' : ''} aria-label="${esc(`${t(opt.label)}, ${displayVal}: ${t('Increase')}`)}">+</button>
      </div></div>`;
    }).join('') : `<p class="online-no-opts muted">${t('Standard {game} rules — no extra options to set.', { game: esc(t(game.name)) })}</p>`;

    stepBody = `<div class="online-wizard-summary">
        <div class="online-wizard-summary-main">
          <b>${esc(t(game.name))}</b>
          <span class="muted small">${esc(t(game.blurb))}</span>
        </div>
        <button type="button" class="ghost small" data-act="online-wiz-back" ${onlineView.busy ? 'disabled' : ''}>${t('Change')}</button>
      </div>
      <div class="online-wizard-opts">${optsHtml}
        <div class="opt opt-wide"><span>${t('Shot clock')}</span><div class="choices" role="group" aria-label="${esc(t('Shot clock'))}">${[[0, t('Off')], [20, '20s'], [30, '30s'], [45, '45s'], [60, '60s']].map(([v, l]) =>
          `<button type="button" class="${(Number(o.shotTimer) || 0) === v ? 'on' : ''}" aria-pressed="${(Number(o.shotTimer) || 0) === v}" data-act="online-opt" data-key="shotTimer" data-val="${v}">${l}</button>`
        ).join('')}</div></div>
        ${game.id === 'zombies' ? '' : `<div class="opt opt-wide opt-first"><span>${t('Who throws first?')}</span><div class="choices">${firstChoices().map(([v, l]) =>
          `<button type="button" aria-pressed="${firstChoice() === v}" class="${firstChoice() === v ? 'on' : ''}" data-act="online-first" data-val="${v}">${t(l)}</button>`
        ).join('')}</div></div>
        <p class="muted small online-first-help">${t(FIRST_HELP[firstChoice()])}</p>`}
      </div>
      <div class="online-wizard-nav">
        <button type="button" class="ghost" data-act="online-wiz-back" ${onlineView.busy ? 'disabled' : ''}>${t('Back')}</button>
        <button type="button" class="primary" data-act="online-create" ${onlineView.busy ? 'disabled' : ''}>${t('Create room')}</button>
      </div>`;
  }

  return `<section class="online-card online-wizard-card">
    ${wizardStepperHtml(step)}
    ${stepBody}
  </section>`;
}

function joinCardHtml() {
  const codeVal = onlineView.codeInput || (onlineView.joinCode ? formatCode(onlineView.joinCode) : '');
  return `<section class="online-card online-join-card">
    <h2>${t('Join a room')}</h2>
    <p class="muted small">${t('Enter the 6-character code from your opponent.')}</p>
    <div class="online-join-row">
      <input id="online-code" class="online-code-input" type="text" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC-123" value="${esc(codeVal)}" aria-label="${esc(t('Room code'))}">
      <button type="button" class="primary" data-act="online-join" ${onlineView.busy ? 'disabled' : ''}>${t('Join')}</button>
    </div>
  </section>`;
}

function hubHtml() {
  const err = onlineView.error || online.error;
  const notice = onlineView.notice || online.notice;
  const noticeVars = onlineView.notice ? onlineView.noticeVars : online.noticeVars;
  const canCreate = onlineEnabled(), finds = findTab();
  let tab = resolveOnlineHubTab({ tab: onlineView.hubTab ?? (finds ? 'find' : null), finds });
  if (!canCreate && tab === 'create') tab = 'join';
  onlineView.hubTab = tab;
  const pendingCount = online.friends?.pendingIn?.length ?? 0;

  const panel = tab === 'find' ? findHtml()
    : tab === 'join' ? joinCardHtml()
    : tab === 'friends' ? friendsHtml()
    : createWizardHtml();
  const ar = onlineView.activeRoom;
  const over = ar?.status === 'confirming';  // the last match: it has no code, and is over by itself in a moment
  const found = isRandomMatch(ar), rival = found && ar.seats?.find(s => s.controllerAccountId !== account.account?.id)?.displayName;
  const activeBanner = ar && !(found && over) ? `<div class="online-banner warn online-correct-banner" role="alert">
    <span>${over ? t('Confirming match result…') : found ? t('You are in a match against {name}.', { name: `<b>${esc(rival || t('Opponent'))}</b>` })
      : t("You're already in room {code}", { code: `<b>${esc(formatCode(ar.code || ''))}</b>` })}</span>
    <span class="online-correct-acts">
      <button type="button" class="primary" data-act="online-active-rejoin" ${onlineView.busy ? 'disabled' : ''}>${t('Rejoin')}</button>
      ${over ? '' : `<button type="button" class="ghost" data-act="online-active-leave" ${onlineView.busy ? 'disabled' : ''}>${!found ? t('Leave room') : armed('online-active-leave') ? t('Tap again to leave') : t('Leave match')}</button>`}
    </span>
  </div>` : '';

  return `<p class="online-lead muted">${finds ? t('Play somebody new, or a friend, each at your own board.') : t('Play a friend over the internet, each at your own board.')}</p>
    ${notice ? `<div class="banner" role="status">${esc(t(notice, noticeVars))}${onlineView.notice ? reportEndedButton() : ''}</div>` : ''}
    ${activeBanner}
    <div class="online-tabs${finds ? ' four' : ''}" role="tablist">
      ${finds ? `<button type="button" role="tab" aria-selected="${tab === 'find'}" class="${tab === 'find' ? 'on' : ''}" data-act="online-tab" data-tab="find">${t('Find a match')}</button>` : ''}
      ${canCreate ? `<button type="button" role="tab" aria-selected="${tab === 'create'}" class="${tab === 'create' ? 'on' : ''}" data-act="online-tab" data-tab="create">${t('Create room')}</button>` : ''}
      <button type="button" role="tab" aria-selected="${tab === 'join'}" class="${tab === 'join' ? 'on' : ''}" data-act="online-tab" data-tab="join">${t('Join')}</button>
      <button type="button" role="tab" aria-selected="${tab === 'friends'}" class="${tab === 'friends' ? 'on' : ''}" data-act="online-tab" data-tab="friends">${t('Friends')}${pendingCount ? ` <span class="online-tab-badge">${pendingCount}</span>` : ''}</button>
    </div>
    ${err ? `<p class="warn small online-err" role="alert">${esc(t(err))}</p>` : ''}
    <div class="online-panel">${panel}</div>`;
}

// Only what is known gets a line. How many were left unfinished is read with the completion
// figure it explains.
function profileHtml(view) {
  if (view.loading) return `<span role="status">${t('Loading…')}</span>`;
  if (!view.data) return `<span role="alert">${t('Profile unavailable')}</span>`;
  const own = view.id === view.viewer;
  const stats = profileMetrics(view.data);
  const finds = findMatchEnabled() && view.data.ratings != null;  // (stars, and what the average is made of, come with Find a match)
  const n = stats.unfinished;
  const why = n === '—' ? '' : n ? tp(n, '{n} match left unfinished', '{n} matches left unfinished') : t('Every match finished');
  const rows = [
    // head-to-head means nothing on one's own card
    ...(own ? [] : [[t('Head-to-head') + ' · ' + t('Won–lost'), stats.record]]),
    [t('Matches finished'), stats.completion, why],
    [t('Camera scoring'), stats.camera],
    ...(finds ? [] : [[t('3-dart average'), stats.average]]),
    [t('Turn pace'), stats.pace],
    [t('Career'), stats.tier && t(stats.tier), '', ' tile-name'],
    [t('Best wave'), stats.wave],
  ].filter(([, value]) => value != null && value !== '—');
  const none = !view.data.matches_done && !view.data.matches_dnf;
  const first = finds ? starsLine(t('Stars'), view.data, own ? t('They show a day or more after 3 players have rated you.') : t('Shown a day or more after 3 players have rated them.'))
    + (view.data.avg_3d == null ? '' : averageLine(t('Online average'), view.data.avg_3d, view.data.online_darts ? t('Over the last {n} darts in online 501', { n: view.data.online_darts }) : '')) : '';
  return `<div class="tiles" aria-live="polite">${first}${rows.map(([label, value, small, cls = '']) =>
    `<div class="tile${cls}" role="img" aria-label="${esc(`${label} ${value}${small ? `, ${small}` : ''}`)}"><b>${esc(String(value))}</b><span>${esc(label)}${small ? `<small class="muted">${esc(small)}</small>` : ''}</span></div>`).join('')}</div>
    ${none ? `<p class="muted small">${t('No online matches finished yet.')}</p>` : ''}
    ${own ? `<p class="muted small">${finds ? t('Your friends see this card, and so can anyone in a room with you or matched with you. Unfinished means you left the match, or kept the other player waiting so long that they ended it.')
    : t('Your friends see this card, and so can anyone in a room with you. Unfinished means you left the match, or were away over 2 minutes and the other player ended it.')}</p>` : ''}`;
}

function friendsHtml() {
  const data = online.friends;
  const code = data?.code ? formatCode(data.code) : '…';
  const accepted = sortFriendsByPresence(data?.accepted ?? []);
  const pendingIn = data?.pendingIn ?? [];
  const pendingOut = data?.pendingOut ?? [];
  const blocked = data?.blocked ?? [];
  const busy = onlineView.friendBusy ? 'disabled' : '';
  const myId = account.account?.id;
  const own = onlineView.profile?.id === myId && onlineView.profile?.viewer === myId ? onlineView.profile : null;

  const incomingHtml = pendingIn.length ? `<div class="online-friends-sec">
    <div class="online-friends-sub">${t('Incoming requests')}</div>
    <ul class="online-friends-list">${pendingIn.map(f => `<li class="online-friend-row">
      <span class="online-friend-name"><b>${esc(f.nickname)}</b></span>
      <span class="online-friend-acts">
        <button class="primary" data-act="online-friend-accept" data-id="${esc(f.accountId)}" ${busy}>${t('Accept')}</button>
        <button class="ghost" data-act="online-friend-decline" data-id="${esc(f.accountId)}" ${busy}>${t('Decline')}</button>
        <button class="ghost danger" data-act="online-friend-block" data-id="${esc(f.accountId)}" ${busy}>${armed('online-friend-block', f.accountId) ? t('Tap again to block') : t('Block')}</button>
      </span>
    </li>`).join('')}</ul>
  </div>` : '';

  const outgoingHtml = pendingOut.length ? `<div class="online-friends-sec">
    <div class="online-friends-sub">${t('Sent requests')}</div>
    <ul class="online-friends-list">${pendingOut.map(f => `<li class="online-friend-row">
      <span class="online-friend-name"><b>${esc(f.nickname)}</b> <span class="online-friend-tag">${t('Pending')}</span></span>
      <span class="online-friend-acts">
        <button class="ghost" data-act="online-friend-decline" data-id="${esc(f.accountId)}" ${busy}>${t('Cancel')}</button>
      </span>
    </li>`).join('')}</ul>
  </div>` : '';

  const acceptedHtml = accepted.length
    ? `<ul class="online-friends-list">${accepted.map(f => {
      const st = f.presence || 'offline';
      const profile = onlineView.profile;
      const expanded = profile?.id === f.accountId && profile.viewer === account.account?.id;
      const dotCls = st === 'in_lobby' || st === 'in_game' || st === 'online' ? st : 'offline';
      return `<li class="online-friend-row">
        <span class="online-friend-main">
          <span class="online-presence-dot ${dotCls}" aria-hidden="true"></span>
          <span class="online-friend-name"><b>${esc(f.nickname)}</b></span>
          <span class="online-presence-label ${dotCls}">${esc(presenceText(st))}</span>
        </span>
        <span class="online-friend-acts">
          ${st === 'online' || st === 'in_lobby' ? `<button class="primary" data-act="online-friend-invite" data-id="${esc(f.accountId)}" ${busy}>${t('Invite')}</button>` : ''}
          <button class="ghost" data-act="online-friend-profile" aria-expanded="${expanded}" data-id="${esc(f.accountId)}" ${busy}>${t('Profile')}</button>
          <button class="ghost" data-act="online-friend-remove" data-id="${esc(f.accountId)}" ${busy}>${armed('online-friend-remove', f.accountId) ? t('Tap again to remove') : t('Remove')}</button>
          <button class="ghost danger" data-act="online-friend-block" data-id="${esc(f.accountId)}" ${busy}>${armed('online-friend-block', f.accountId) ? t('Tap again to block') : t('Block')}</button>
        </span>
        ${expanded ? profileHtml(profile) : ''}
      </li>`;
    }).join('')}</ul>`
    : `<p class="muted small">${t("No friends yet. Share your friend code or enter a friend's code above.")}</p>`;

  const blockedHtml = blocked.length ? `<div class="online-friends-sec">
    <button class="ghost small online-blocked-toggle" data-act="online-blocked-toggle">${onlineView.showBlocked ? t('Hide blocked ({n})', { n: blocked.length }) : t('Blocked ({n})', { n: blocked.length })}</button>
    ${onlineView.showBlocked ? `<ul class="online-friends-list online-blocked-list">${blocked.map(f => `<li class="online-friend-row">
      <span class="online-friend-name"><b>${esc(f.nickname)}</b></span>
      <span class="online-friend-acts">
        <button class="ghost" data-act="online-friend-unblock" data-id="${esc(f.accountId)}" ${busy}>${t('Unblock')}</button>
      </span>
    </li>`).join('')}</ul>` : ''}
  </div>` : '';

  return `<section class="online-card online-friends">
    <h2>${t('Friends')}</h2>
    ${onlineView.friendNotice ? `<p class="online-friend-notice small" role="status">${esc(onlineView.friendNotice)}</p>` : ''}
    ${onlineView.friendError ? `<p class="warn small" role="alert">${esc(onlineView.friendError)}</p>` : ''}
    <div class="online-friend-code-strip">
      <div class="online-friend-code-meta">
        <span class="muted small">${t('Your friend code')}</span>
        <span class="online-friend-code-val" aria-label="${esc(t('Your friend code'))}">${esc(code)}</span>
      </div>
      <div class="online-friend-code-acts">
        <button class="ghost" data-act="online-friend-copy" ${data?.code ? '' : 'disabled'}>${onlineView.friendCopied ? t('Copied') : t('Copy')}</button>
        <button class="ghost" data-act="online-friend-rotate" ${busy}>${armed('online-friend-rotate') ? t('Tap again: the old code stops working') : t('New code')}</button>
        <button class="ghost" data-act="online-friend-profile" data-id="${esc(myId)}" aria-expanded="${!!own}" ${busy}>${t('My profile')}</button>
      </div>
    </div>
    ${own ? `<div class="online-friend-row">${profileHtml(own)}</div>` : ''}
    <div class="online-join-row online-friend-add-row">
      <input id="online-friend-code" class="online-code-input" type="text" maxlength="7" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABC-123" value="${esc(onlineView.friendCodeInput)}" aria-label="${esc(t('Friend code'))}">
      <button class="primary" data-act="online-friend-add" ${busy}>${t('Add')}</button>
    </div>
    ${incomingHtml}
    ${outgoingHtml}
    <div class="online-friends-sec">${acceptedHtml}</div>
    ${blockedHtml}
  </section>`;
}

export function renderOnline() {
  if (account.locked) return renderLanding();
  const prevChatInput = document.getElementById('online-chat-input');
  const chatWasFocused = !!prevChatInput && document.activeElement === prevChatInput;
  const chatSelStart = chatWasFocused ? prevChatInput.selectionStart : null;
  const chatSelEnd = chatWasFocused ? prevChatInput.selectionEnd : null;
  if (prevChatInput) onlineView.chatDraft = prevChatInput.value;

  setScreen('online');
  const room = online.room;
  if (account.account && room && (inBull(room) || bulloffHolding(room.id))) return renderBulloff();
  const body = account.pending ? pendingHtml()
    : !account.hosted ? localNoticeHtml()
    : !account.account ? guestPromptHtml()
    : room?.status === 'lobby' && room.opts?.fixture?.kind === 'league' ? leagueLobbyHtml(room, lobbyChatHtml())
    : room && room.status === 'lobby' ? lobbyHtml(room)
    : gateHtml() || hubHtml();
  if (room?.status === 'lobby') {
    onlineView.said = tell(roomNews, onlineView.said, room, s => s.controllerAccountId === account.account?.id);
  }

  // A tap, or a friend's news, draws the page again: stay where it was, unless it is another view now.
  const view = room?.status === 'lobby' ? `lobby ${room.id}`
    : [onlineView.hubTab, onlineView.hubTab === 'create' ? `${onlineView.wizardStep} ${onlineView.sportsOpen}` : onlineView.hubTab === 'find' ? searching() : ''].join(' ');
  const old = document.querySelector('.online-page');
  const scrolled = old?.dataset?.view === view ? old.scrollTop : 0;
  // The button in use keeps the focus; one that is off while it works gets it back once it is on again.
  const active = document.activeElement;
  if (active && active !== document.body) onlineView.focus = $app.contains?.(active) ? focusSelectorFor(active) : null;

  // Half-typed text stays, unless what the box is given to show has changed.
  const typed = ['online-code', 'online-friend-code', 'online-guest-name'].map(id => document.getElementById(id)).filter(Boolean)
    .map(el => ({ id: el.id, given: el.defaultValue, value: el.value, at: el === active ? el.selectionStart : null }));

  $app.innerHTML = `<div class="page">
    ${pageHead('online')}
    <div class="online-page fill" data-view="${esc(view)}">${body}</div>
    ${pageFoot('online')}
  </div>`;
  const pageEl = document.querySelector('.online-page');
  if (pageEl && scrolled) pageEl.scrollTop = scrolled;
  const again = onlineView.focus && !chatWasFocused ? $app.querySelector?.(onlineView.focus) : null;
  again?.focus?.({ preventScroll: true });
  if (!again?.disabled) onlineView.focus = null;
  for (const was of typed) {
    const el = document.getElementById(was.id);
    if (!el || el.defaultValue !== was.given) continue;
    el.value = was.value;
    if (was.at != null) el.setSelectionRange?.(was.at, was.at);
  }
  watchFriends();
  const chatList = document.querySelector('.online-chat-list');
  if (chatList) chatList.scrollTop = chatList.scrollHeight;
  if (chatWasFocused) {
    const nextChatInput = document.getElementById('online-chat-input');
    if (nextChatInput && !nextChatInput.disabled) {
      nextChatInput.focus();
      if (chatSelStart != null && chatSelEnd != null) {
        try { nextChatInput.setSelectionRange(chatSelStart, chatSelEnd); } catch { /* ignore */ }
      }
    }
  }
  refreshStatus();
  rtc?.attachVideos?.($app);
  rtc?.syncSpeakingDom?.($app);
  fit();
}

// A game open at home would be replaced by the room's match when it starts: asked about first, as the bell does.
function homeGameAsked(then) {
  if (!match || isOnlineMatch(match) || compute(match).winner != null) return false;
  syncLiveInputs();
  confirmNewGame(then);
  return true;
}
export async function onlineAct(act, dataset = {}) {
  if ((['online-friend-rotate', 'online-friend-remove', 'online-friend-block'].includes(act) && !onlineView.friendBusy
      || (act === 'online-active-leave' && isRandomMatch(onlineView.activeRoom) && !onlineView.busy)) && !armed(act, dataset.id)) {
    onlineView.armed = armKey(act, dataset.id);
    return renderOnline();
  }
  onlineView.armed = null;
  if (act === 'online-reload') return location.reload();
  if (act === 'online-forfeit') return online.claimForfeit(dataset.id);
  if (act === 'online-bull-undo') return bulloffUndo();
  if (act === 'online-bull-back') return askLeaveBull();
  if (act === 'online-first') {
    syncLiveInputs();
    store.set('onlineFirst', dataset.val);
    return renderOnline();
  }
  if (act === 'online-tab') {
    if (onlineView.busy) return;
    syncLiveInputs();
    onlineView.hubTab = resolveOnlineHubTab({ tab: dataset.tab, finds: findTab() });
    if (findTab()) store.set('onlineTab', onlineView.hubTab);
    onlineView.profile = null;
    onlineView.error = '';
    if (onlineView.hubTab === 'friends') online.loadFriends().catch(() => {});
    return renderOnline();
  }
  if (act === 'online-game') {
    if (onlineView.busy) return;
    onlineView.gameId = dataset.game || 'x01';
    onlineView.opts = {};
    syncOnlineOpts(onlineView.gameId);
    onlineView.error = '';
    return renderOnline();
  }
  if (act === 'online-wiz-next') {
    if (onlineView.busy) return;
    syncOnlineOpts(onlineView.gameId);
    onlineView.wizardStep = nextOnlineWizardStep(onlineView.wizardStep, 1);
    onlineView.error = '';
    return renderOnline();
  }
  if (act === 'online-wiz-back') {
    if (onlineView.busy) return;
    onlineView.wizardStep = nextOnlineWizardStep(onlineView.wizardStep, -1);
    onlineView.error = '';
    return renderOnline();
  }
  if (act === 'online-wiz-step') {
    if (onlineView.busy) return;
    if (online.room?.status === 'lobby') return;
    syncOnlineOpts(onlineView.gameId);
    onlineView.wizardStep = resolveOnlineWizardStep({ hasRoom: false, step: dataset.step });
    onlineView.error = '';
    return renderOnline();
  }
  if (act === 'online-sports') {
    onlineView.sportsOpen = !onlineView.sportsOpen;
    return renderOnline();
  }
  if (act === 'online-more-toggle') {
    onlineView.showMoreGames = !onlineView.showMoreGames;
    return renderOnline();
  }
  if (act === 'online-opt') {
    if (onlineView.busy) return;
    const value = JSON.parse(dataset.val);
    onlineView.opts = { ...onlineView.opts, [dataset.key]: value,
      ...gameById(onlineView.gameId).presetFor?.(dataset.key, value) };
    if (onlineView.gameId === 'zombies') onlineView.opts.pace = 'turn';
    return renderOnline();
  }
  if (act === 'online-step') {
    if (onlineView.busy) return;
    const game = syncOnlineOpts(onlineView.gameId);
    const opt = game.options.find(x => x.key === dataset.key);
    if (opt) {
      const dir = Number(dataset.dir) || 0;
      const step = opt.step ?? 1;
      const cur = onlineView.opts[opt.key] ?? opt.default;
      onlineView.opts = {
        ...onlineView.opts,
        [opt.key]: Math.min(opt.max, Math.max(opt.min, cur + dir * step)),
      };
    }
    return renderOnline();
  }
  if (act === 'online-seat-add' || act === 'online-seat-add-input') {
    if (onlineView.busy) return;
    const input = document.getElementById('online-guest-name');
    const raw = act === 'online-seat-add' ? (dataset.name || '') : (input ? input.value : onlineView.guestInput);
    const clean = String(raw || '').trim();
    if (!clean) {
      onlineView.error = t('Enter a player name.');
      return renderOnline();
    }
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      await online.addLocalSeat(clean);
      onlineView.guestInput = '';
    } catch (e) {
      onlineView.error = why(e, t('Could not add local player.'));
    } finally {
      onlineView.busy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-seat-remove') {
    if (onlineView.busy) return;
    const seatIdx = dataset.seat != null ? Number(dataset.seat) : null;
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      await online.removeLocalSeat(Number.isInteger(seatIdx) ? seatIdx : null);
    } catch (e) {
      onlineView.error = why(e, t('Could not remove local player.'));
    } finally {
      onlineView.busy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-back') {
    if (store.get('match', null)?.id === match?.id) store.set('match', null);  // (not another window's)
    setMatch(null);
    online.leaveEnded();
    online.clear();
    rtc.syncRoom(null);
    onlineView.wizardStep = 1;
    onlineView.joinCode = null;
    onlineView.codeInput = '';
    onlineView.guestInput = '';
    onlineView.chatDraft = '';
    onlineView.error = '';
    onlineView.notice = '';
    renderOnline();
    lookAgain();  // (their average and stars after that match)
    return mark();
  }
  if (act === 'online-create') {
    if (onlineView.busy || homeGameAsked(() => onlineAct(act, dataset))) return;
    onlineView.busy = true;
    onlineView.error = '';
    onlineView.notice = '';
    online.clearNotice();
    renderOnline();
    try {
      await createWizardRoom();
      onlineView.activeRoom = null;
      onlineView.joinCode = null;
      onlineView.codeInput = '';
      onlineView.guestInput = '';
      onlineView.chatDraft = '';
    } catch (e) {
      onlineView.error = why(e, t('Could not create room.'));
      if (e?.status === 409) {
        try { onlineView.activeRoom = await online.activeRoom(); } catch { /* ignore */ }
        if (onlineView.activeRoom) onlineView.error = '';  // the banner says it, with the way back
      }
    } finally {
      onlineView.busy = false;
      if (screen === 'online') { renderOnline(); mark(); }
    }
    return;
  }
  if (act === 'online-active-rejoin') {
    const ar = onlineView.activeRoom;
    if (onlineView.busy || !ar?.id || homeGameAsked(() => onlineAct(act, dataset))) return;
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      const loaded = await online.loadRoom(ar.id);
      onlineView.activeRoom = null;
      if (!loaded) onlineView.error = t('That room is no longer active.');
    } catch (e) {
      onlineView.error = why(e, t('Could not rejoin room.'));
      onlineView.activeRoom = null;
    } finally {
      onlineView.busy = false;
      if (screen === 'online') { renderOnline(); mark(); }
    }
    return;
  }
  if (act === 'online-active-leave') {
    const ar = onlineView.activeRoom;
    if (onlineView.busy || !ar?.id) return;
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      await online.leaveRoomById(ar.id);
      onlineView.activeRoom = null;
      if (isRandomMatch(ar)) randomOver(ar.id, ar.seats, true);
    } catch (e) {
      onlineView.error = why(e, t('Could not leave room.'));
    } finally {
      onlineView.busy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-join') {
    if (onlineView.busy) return;
    const input = document.getElementById('online-code');
    const raw = dataset.code || (input ? input.value : (onlineView.codeInput || onlineView.joinCode || ''));
    onlineView.codeInput = raw;
    const clean = normalizeCode(raw);
    if (!clean) {
      onlineView.error = t('Enter a 6-character room code.');
      return renderOnline();
    }
    if (homeGameAsked(() => onlineAct(act, { code: clean }))) return;
    onlineView.busy = true;
    onlineView.error = '';
    onlineView.notice = '';
    online.clearNotice();
    renderOnline();
    try {
      await online.joinRoom({
        code: clean,
        displayName: myDisplayName(),
        inputMode: currentInputMode(),
      });
      onlineView.activeRoom = null;
      onlineView.joinCode = null;
      onlineView.codeInput = '';
    } catch (e) {
      onlineView.error = why(e, t('Could not join room.'));
      if (e?.status === 409) {
        try { onlineView.activeRoom = await online.activeRoom(); } catch { /* ignore */ }
        if (onlineView.activeRoom) onlineView.error = '';  // the banner says it, with the way back
      }
    } finally {
      onlineView.busy = false;
      if (screen === 'online') { renderOnline(); mark(); }
    }
    return;
  }
  if (act === 'online-ready') {
    const room = online.room;
    const myId = account.account?.id ?? null;
    const seat = room?.seats?.find(s => s.controllerAccountId === myId);
    if (seat) online.setReady(!seat.ready);
    return;
  }
  if (act === 'online-start') {
    if (onlineView.busy) return;
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      await online.startRoom();
    } catch (e) {
      onlineView.error = why(e, t('Could not start match.'));
    } finally {
      onlineView.busy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-leave') {
    if (onlineView.busy) return;
    onlineView.busy = true;
    onlineView.error = '';
    renderOnline();
    try {
      await online.leaveRoom();
    } catch (e) {
      onlineView.error = why(e, '');
    } finally {
      onlineView.busy = false;
      onlineView.wizardStep = 1;
      onlineView.joinCode = null;
      onlineView.codeInput = '';
      onlineView.chatDraft = '';
      if (screen === 'online') { renderOnline(); mark(); }
    }
    return;
  }
  if (act === 'online-invite') {
    const roomId = online.room?.id;
    if (!roomId || onlineView.busy) return;
    syncLiveInputs();
    onlineView.busy = true;
    try {
      if (await online.inviteFriend(dataset.id)) onlineView.inviteStatus = inviteSent(dataset.id);
    } catch {
      onlineView.inviteStatus = t('Could not send invitation.');
    } finally {
      onlineView.inviteRoom = roomId;
      onlineView.busy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-friend-invite') {
    if (onlineView.busy || !dataset.id) return;
    if (online.room?.status !== 'lobby' && homeGameAsked(() => onlineAct(act, dataset))) return;
    syncLiveInputs();
    onlineView.busy = true;
    onlineView.error = '';
    let roomId = online.room?.status === 'lobby' ? online.room.id : null;
    try {
      if (!roomId) {
        await createWizardRoom();
        roomId = online.room?.id;
      }
      onlineView.inviteStatus = roomId && await online.inviteFriend(dataset.id)
        ? inviteSent(dataset.id) : t('Could not send invitation.');
    } catch (e) {
      onlineView.inviteStatus = roomId ? t('Could not send invitation.') : '';
      onlineView.error = roomId ? '' : (why(e, t('Could not create room.')));
    } finally {
      onlineView.inviteRoom = roomId ?? null;
      onlineView.busy = false;
      if (screen === 'online') { renderOnline(); mark(); }
    }
    return;
  }
  if (act === 'online-share') {
    const code = online.room?.code;
    if (!code) return;
    const url = onlineFeature('invitePreviews') ? `${location.origin}/invite/${code}` : inviteUrlFor(code);
    const intro = t('Join my Darts S.A.M room: {code}', { code: formatCode(code) });
    const host = online.room.seats.find(s => s.controllerAccountId === online.room.hostId);
    const text = `${intro} · ${roomOptsSummary(online.room)} · ${inputBadgeLabel(host?.inputMode)}`;
    const showCopied = () => {
      onlineView.copied = true;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => {
        onlineView.copied = false;
        if (screen === 'online') renderOnline();
      }, 2200);
      renderOnline();
    };
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'Darts S.A.M',
          text,
          url,
        });
        return;
      } catch (e) {
        if (e?.name === 'AbortError') return;
      }
    }
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        showCopied();
      } catch {
        onlineView.error = t('Could not copy');
        renderOnline();
      }
    }
    return;
  }
  if (act === 'online-rtc-mic') {
    await rtc.toggleMic();
    return;
  }
  if (act === 'online-rtc-mute') {
    rtc.toggleMute();
    return;
  }
  if (act === 'online-rtc-remote-mute') {
    rtc.toggleRemoteAudioMuted();
    return;
  }
  if (act === 'online-rtc-unlock-audio') {
    await rtc.retryAutoplay();
    return;
  }
  if (askStopCamera(act)) return;
  if (act === 'online-rtc-cam') {
    await rtc.toggleCamera('cam');
    return;
  }
  if (act === 'online-rtc-multicam') {
    await rtc.toggleCamera('multicam');
    return;
  }
  if (act === 'online-rtc-video-toggle') {
    rtc.toggleRemoteVideoCollapsed();
    return;
  }
  if (act === 'online-chat-toggle') {
    syncLiveInputs();
    const nextOpen = online.setChatOpen(!online.chatOpen);
    renderOnline();
    if (nextOpen) document.getElementById('online-chat-input')?.focus();
    return;
  }
  if (act === 'online-chat-send') {
    if (!connected) return;
    const input = document.getElementById('online-chat-input');
    const raw = input ? input.value : onlineView.chatDraft;
    onlineView.chatDraft = raw;
    const clean = cleanChatText(raw);
    if (!clean) return;
    if (online.sendChat(clean)) {
      onlineView.chatDraft = '';
      if (input) input.value = '';
      renderOnline();
    }
    return;
  }
  if (act === 'online-chat-mute') {
    settings.muteReactions = !settings.muteReactions;
    saveSettings();
    if (settings.muteReactions) {
      online.setChatOpen(false);
      online.markChatRead();
    }
    return renderOnline();
  }
  if (act === 'online-blocked-toggle') {
    onlineView.showBlocked = !onlineView.showBlocked;
    return renderOnline();
  }
  if (act === 'online-friend-profile') {
    const id = dataset.id, viewer = account.account?.id;
    if (!viewer || (id !== viewer && !online.friends?.accepted?.some(f => f.accountId === id))) return;
    syncLiveInputs();
    if (onlineView.profile?.id === id && onlineView.profile.viewer === viewer) {
      onlineView.profile = null;
      return renderOnline();
    }
    const view = { id, viewer, loading: true };
    onlineView.profile = view;
    // drawing the page again drops the focus: it stays on the button that was pressed
    const refocus = () => [...document.querySelectorAll('[data-act="online-friend-profile"]')].find(b => b.dataset.id === id)?.focus();
    renderOnline();
    refocus();
    try { view.data = await online.loadProfile(id); }
    catch { view.data = null; }
    view.loading = false;
    if (onlineView.profile === view && screen === 'online' && account.account?.id === viewer) {
      syncLiveInputs();
      renderOnline();
      refocus();
    }
    return;
  }
  if (act === 'online-friend-copy') {
    const code = online.friends?.code;
    if (!code) return;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(formatCode(code));
        onlineView.friendCopied = true;
        onlineView.friendError = '';
        clearTimeout(friendCopiedTimer);
        friendCopiedTimer = setTimeout(() => {
          onlineView.friendCopied = false;
          if (screen === 'online') renderOnline();
        }, 2200);
        renderOnline();
      } catch {
        onlineView.friendError = t('Could not copy');
        renderOnline();
      }
    }
    return;
  }
  if (act === 'online-friend-rotate') {
    if (onlineView.friendBusy) return;
    onlineView.friendBusy = true;
    onlineView.friendError = '';
    onlineView.friendNotice = '';
    renderOnline();
    try {
      await online.rotateFriendCode();
      onlineView.friendNotice = t('You have a new friend code.');
    } catch (e) {
      onlineView.friendError = why(e, t('Could not rotate friend code.'));
    } finally {
      onlineView.friendBusy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-friend-add') {
    if (onlineView.friendBusy) return;
    const input = document.getElementById('online-friend-code');
    const raw = input ? input.value : onlineView.friendCodeInput;
    onlineView.friendCodeInput = raw;
    const clean = normalizeCode(raw);
    if (!clean) {
      onlineView.friendError = t('Enter a 6-character friend code.');
      return renderOnline();
    }
    onlineView.friendBusy = true;
    onlineView.friendError = '';
    onlineView.friendNotice = '';
    renderOnline();
    try {
      const res = await online.requestFriend(clean);
      onlineView.friendCodeInput = '';
      onlineView.friendNotice = res?.status === 'accepted' ? t('You are now friends.') : t('Friend request sent.');
    } catch (e) {
      onlineView.friendError = why(e, t('Could not send friend request.'));
    } finally {
      onlineView.friendBusy = false;
      if (screen === 'online') renderOnline();
    }
    return;
  }
  if (act === 'online-friend-accept' || act === 'online-friend-decline'
      || act === 'online-friend-remove' || act === 'online-friend-block'
      || act === 'online-friend-unblock') {
    if (onlineView.friendBusy || !dataset.id) return;
    onlineView.friendBusy = true;
    onlineView.friendError = '';
    onlineView.friendNotice = '';
    renderOnline();
    try {
      if (act === 'online-friend-accept') await online.acceptFriend(dataset.id);
      else if (act === 'online-friend-decline') await online.declineFriend(dataset.id);
      else if (act === 'online-friend-block') await online.blockFriend(dataset.id);
      else await online.removeFriend(dataset.id);
    } catch (e) {
      onlineView.friendError = why(e, t('Could not update friend.'));
    } finally {
      onlineView.friendBusy = false;
      if (screen === 'online') renderOnline();
    }
  }
}

export function onlineKeydown(e) {
  if (e.key === 'Enter' && e.target?.id === 'online-code') {
    e.preventDefault();
    onlineAct('online-join', {});
  } else if (e.key === 'Enter' && e.target?.id === 'online-guest-name') {
    e.preventDefault();
    onlineAct('online-seat-add-input', {});
  } else if (e.key === 'Enter' && e.target?.id === 'online-friend-code') {
    e.preventDefault();
    onlineAct('online-friend-add', {});
  } else if (e.key === 'Enter' && e.target?.id === 'online-chat-input') {
    e.preventDefault();
    onlineAct('online-chat-send', {});
  } else if (e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft')) {
    if (onlineView.busy) return;
    if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    if (online.room?.status === 'lobby') return;
    if (onlineView.hubTab === 'create' && onlineView.wizardStep === 2) {
      e.preventDefault();
      onlineAct('online-wiz-back', {});
    }
  }
}
