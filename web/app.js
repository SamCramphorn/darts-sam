// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { teamSlots, setTeamSlots, teamSetup, multiBots, supportsTeams, teamModes } from './teams.js';
import { GAMES } from './games/index.js';
import { gameById, compute, ghostDartsOn, pauseMatch, resumeMatch, selectSetupGame } from './engine.js';
import { createSync } from './sync.js';
import { createUpdater } from './update.js';
import { request } from './api.js';
import { createAccount } from './account.js';
import { adopt, countGuestGame, seatGuest } from './guestplay.js';
import { NEW_DEFAULTS, giveGuest, isNew, signedIn } from './newdefaults.js';
import { createTracker } from './track.js';
import { CALLER_PACKS, CALLER_PREFIX, createVoice } from './voice.js';
import { createSpeech } from './speech.js';
import { getLang, initLang, langPickerHtml, langReady, localeFor, onLangLoaded, setLang, speechLangFor, t, tp } from './i18n.js';
import { createSfx } from './sfx.js';
import { buildTvPayload, createCast } from './cast.js';
import { flagCodeFor, flagHtmlFor } from './flags.js';
import { dismissReplayOffer, missingClip, openReplay, saveReplayInBackground, stopReplay } from './replay.js';
import { saveCheckout, shareMatchCard } from './sharecard.js';
import { WARMUP_STEPS } from './routine.js';
import { botLevel } from './bot.js';
import { createPhoneUi } from './phoneui.js';
import { keepFocusIn } from './focus.js';
import { announce } from './announce.js';
import { camerasAligned, cameraRing, camChipLabel, camStatusSheet, closeViewSheet, openViewSheet, viewSheetTap } from './camchip.js';
import { omni, omniControl, omniLabel, omniLive, paintOmni } from './omni.js';
import { createBoardClaim } from './boardclaim.js';
import { knockHold } from './knockhold.js';
import { cupCodeIn, dropGoing, keepGoing, keepPairCode, keptGoing, keptPairCode, leagueCodeIn, pairCodeIn, roomCodeIn, tvScanIn } from './pairkeep.js';
import { deleteShared, loadShare, openDetail, setShare, share, sharing } from './screens/sharing.js';
import { accountDo, acct, emailPreferences, sendFeedback } from './screens/accountpanel.js';
import {
  addCamera, autoCalibrate, calibTap, camScreen, camStatus, alertKnock, cameraKnocked, cameraLineup, knockAlert, cameraLineupDone, changeCameras, checkKnocked, drawCameras, knocked, lineUpKnocked,
  cameraSettings, findAll, relineCameras, setAutoLowAcc, setAutoStart, nudgeCalibPoint, pairCameras, pairing, placeCamera, refreshCameras, renderCameras, resetCameraControls, resetDetection, saveManualCalib, selectCalibPoint, undoCalibPoint, unpairCameras, updateCameraControl, usbChosen
} from './screens/cameras.js';
import { askUnlink, linkHooks, linkPair, openChoice } from './screens/linkflow.js';
import { appleSignIn, facebookSignIn, landing, mailTo, renderLanding, sendCode, signIn } from './screens/landing.js';
import { approveTv } from './screens/tvlogin.js';
import {
  addDarts, addPlayer, changeDarts, nameGuest, removePlayer, renamePlayer, roster, saveDarts
} from './screens/playerspanel.js';
import { closeSection, listShown, openSection, renderSettings, sectShown, settingsView } from './screens/settings.js';
import { boardAct, openBoardCard, openWearNotice, wallBoardWear } from './screens/boardspanel.js';
import { loadRelease } from './screens/release.js';
import { deep, deleteMatchAct, drawPlayers, exportStatsCsv, renderPlayers, renderSheet, sheet, statsData, statsView } from './screens/stats.js';
import { avgAsked, careerEnabled, featureOn, findMatchEnabled, followSuggestion, limitLineup, loadAverages, loadRules, loadTotals, menu, cupsEnabled, onlineEnabled, onlineFeature, renderHome, switchHomeTab, tabOfGame, throwEnabled, warmupPlayer } from './screens/home.js';
import { closeHubSheet, hubAct, hubResetCache, renderHub } from './screens/hub.js';
import { createOnlineClient, isRandomMatch, parseOnlineHash } from './online.js';
import { createRtcManager } from './rtc.js';
import { closeLeft, leftOpen, openLeft } from './screens/leftask.js';
import { callNotice } from './screens/onlinenotice.js';
import {
  agreeRules, blockFoundButton, bulloffDart, bulloffEnd, bulloffHolding, bulloffLive, bulloffRefused, bulloffRoom, bulloffShowing, careerAct, careerRemapped, careerView, cupNews, cupReady, cupView, findAct, findConnected, findLine, findNews, findSignedOut, friendsChanged, giveStars, holdBullResult, inBull,
  closeBlock, closePlayerReport, closeSafety, inviteClosed, leagueAct, leagueEvent, leagueNews, leagueOver, leagueView, linkView, loadCupNews, loadLeagueNews, onlineAct, onlineKeydown, onlineView, onPart, openBlock, openCareer, openCups, openInvites, openLeagues, openOnline,
  openPlayerReport, openSafety, partHere, partsReady, randomOver, rateHtml, refreshCallStrip, refreshInvites, renderCareer, renderOnline, reportCheatingButton, reportEndedButton, roomEnded, searching, showInviteDeclined, showOnlineInvite
} from './gated.js';
import { slipTapped } from './screens/earned.js';
import {
  applyOnlineChat, applyOnlineCorrectReq, applyOnlineCorrectRes, applyOnlineDropped, applyOnlineError, applyOnlineEvent, applyOnlineReact, applyOnlineRematch, applyOnlineSnap, applyOnlineState,
  askQuit, botThrow, botTimer, botUp, bustVisit, cameraPhase, cameraReadiness, cameraRemoval, cameraWaitMessage, syncHelperReadiness, closeGameRules, closeQuit, confirmNewGame, dismissWearPrompt, endHold, finishWarmup, handleVoice, leaveQuit,
  isOnlineMatch, localEditing, localGameAct, micState, noScore, numPad, onBounce, onlineGameAct, onlineHolding, onlineWait, onTakeout, padCommit, padKey, padQuick,
  entryMode, gridDart, gridRing, overFresh, setEntry, startTurnNow, thirdFresh, usingPad,
  gameBoard, typeDart, typesDarts, startNextEnd, openGameRules, pullWaiting, push, renderGame, revealMentalMath, showCaption, showGameToast, toggleArcadeBoard, toggleMatchStats, toggleRealtime, toggleTv, undo, unmountArcade, viewOptions, viewTitle, canTv, tvCamOn, pauseSiege, toggleStreet3d
} from './screens/game.js';
import {
  askFirst, bull, bullDart, bullRandom, bullStart, closeBull, closeFirst, dropBull, homePlay, playRemapped, rematchPlay, renderBull, startMatch
} from './screens/start.js';
import { reportProblem } from './screens/report.js';
import { labEvent, renderAccuracy } from './screens/accuracy.js';
import { openTournament, renderTournament, tourAct, tourRemapped, tourView } from './screens/tournament.js';
import { onLiveSnapshot, publishLive, renderOverlay } from './screens/overlay.js';
import { challengePlay, challengeScore, demo, reminder, practicePlay, shareChallenge } from './practice.js';
import { featureTour, finishWelcome, nameDue, renderWelcome, welcomeDue, welcomeForm, welcomeNamed } from './screens/welcome.js';

export const $app = document.getElementById('app');
export const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Saved on this device. If the browser refuses to store something (storage
// full, private mode) it is kept in memory so the app carries on until closed.
const unsaved = new Map();
export const store = {
  get: (k, d) => { try { return JSON.parse(unsaved.get(k) ?? localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => {
    const text = JSON.stringify(v);
    try { localStorage.setItem(k, text); unsaved.delete(k); } catch { unsaved.set(k, text); }
  },
};
// This tab's own storage (what a pair link brought, pairkeep.js); none if the browser refuses it.
export const goStore = (() => { try { return localStorage; } catch { return { getItem: () => null, setItem() {}, removeItem() {} }; } })();
export const pairStore = (() => { try { return sessionStorage; } catch { return { getItem: () => null, setItem() {}, removeItem() {} }; } })();
navigator.storage?.persist?.().catch(() => {});  // ask the browser not to clear it when space runs short
// Scoring with this phone's own camera (Beta): its screen is a sheet of its own (phoneui.js).
// Once a game has a dart from this phone's camera, the trial is told (admin's Set-up).
let phoneGame = null;
function onPhoneEvent(ev) {
  if (ev.type === 'dart' && screen === 'game' && match && !botUp() && !onlineWait() && phoneGame !== match.id) {
    phoneGame = match.id;
    tracker.track('phone-game', { match: match.id, game: match.gameId });
  }
  onBoardEvent(ev);
}
export const phone = createPhoneUi({ onEvent: onPhoneEvent, onChange: refreshStatus, store,
  inGame: () => screen === 'game' && !!match && !botUp() && !onlineWait() && !pullWaiting(), say: text => say(text),
  note: (kind, detail) => tracker.track(kind, { match: match?.id, ...detail }), undoLast: () => undo(),
  dartCount: () => (match ? match.log.filter(e => e.t === 'dart').length : 0) });
phone.offered();  // is it offered here? (asked once, before the Cameras screen needs to know)


// ---------- saved data ----------
// Players, settings, finished games and every throw live in a database on the
// server (server/db.py), but the app never waits for it: every change is saved on
// this device first and sent to the server when it can be reached (see sync.js).
// So the whole app works with no server and no network, and catches up later.
// (api.js says what a refusal means to the queue of changes waiting to be sent.)
export const call = (url, method, body, timeout) => request((u, o) => fetch(u, o), url, method, body, timeout)
  .catch(e => { if (e.signedOut) account.expired(); throw e; });
export async function api(path, method = 'GET', body, timeout = 10000) {
  // Hosted and not signed in: there is no account to send to yet. Fail the way
  // an unreachable server does, so everything waits on this device. (Until the server has said
  // who is signed in this time, it goes by last time: see account.signedOut.)
  if (account.signedOut || (account.hosted && !account.account)) throw Object.assign(new Error('Sign in first.'), { signedOut: true });
  return call('/api' + path, method, body, timeout);
}
// The hosted version only (see account.js): who is signed in.
// Signed out there, the welcome page takes over; signed in from it, the app opens.
let rtcReady = false;
export const account = createAccount({ request: call, store, onClear: () => { match = null; }, onChange: () => {
  if (!account.account && rtcReady) { rtc.syncRoom(null); online.dropFind(); findSignedOut(); }
  // Signed in where they played as a guest: their "Guest" takes the account's name before anything is sent.
  if (account.account && adopt({ account, store, data })) loadPlayers();
  if (account.locked) { if (screen !== 'opening') redraw(renderLanding); } else if (screen === 'landing') begin();
  newHere();  // (on a slow line the app has opened by now, before it was known that this is a guest)
  refreshStatus();
} });
// The trial's notes on how the app is used (see track.js): the hosted version's
// go to the account, the server at home's are passed on by it while sharing is on.
export const tracker = createTracker({
  store, recording: () => account.hosted || !!share?.on, sending: () => account.hosted ? !!account.account : !!share?.on,
  send: batch => call(account.hosted ? '/api/events' : '/api/share/events', 'POST', { events: batch }),
});
setInterval(() => tracker.flush(), 60000);
// What the app calls the machine it talks to: at home the computer the cameras are on, hosted "the server".
export const machine = () => account.hosted ? 'the server' : 'the computer';
export const Machine = () => account.hosted ? 'The server' : 'The computer';

export let match = store.get('match', null);
// for screens/home.js, screens/game.js, screens/start.js. A game that is over and done with (or given up) leaves the streaming overlay too.
export const setMatch = v => { if (v && !isOnlineMatch(v)) online?.leaveEnded(); match = v; if (screen === 'game') keepOwn(); if (!v) { publishLive({ active: false }); publishTv(); } };
// The people who play: [{id, name}]. The computer's players are kept apart, so that no list of
// players has them in it: [{id, name, bot: its level}] (see "computer players" below).
export let players = [];
export let bots = [];
export function loadPlayers() {
  const all = store.get('players', []);
  players = all.filter(p => !p.bot);
  bots = all.filter(p => p.bot);
}
loadPlayers();
let darts = store.get('darts', []);  // every player's sets of darts: [{id, player, name, grams, created, retired}]
export const setDarts = v => { darts = v; };  // for screens/playerspanel.js
// The household's boards (see sync.js and screens/boardspanel.js), in the order they were added.
export let boards = store.get('boards', []);
let boardWearSnap = store.get('boardWear', {});
export const loadBoards = () => { boards = store.get('boards', []); boardWearSnap = store.get('boardWear', {}); };
// players: ids in throwing order. darts: {player id: the set of darts they are throwing}
export let setup = store.get('setup', { gameId: 'x01', players: [], opts: {} });
// Sound starts off; once on, the visit's total is called, and each dart only if asked for.
const STARTS = Object.freeze({ voice: false });  // until any are saved
export let settings = store.get('settings', { ...STARTS });
delete settings.board;  // (the one board there was, before boards had a list of their own: the server has made it the first)
initLang(settings.lang);
export let totals = store.get('totals', null);  // {darts, reports}: everything on the server, as it last said
export function setTotals(v) {  // for screens/home.js
  totals = v;
  store.set('totals', v);
  dartsHeard = true;
  newHere();
}
export let boardClaim = null;  // one board owner (boardclaim.js); made with the live line below
export let screen = match ? 'game' : 'home';  // ('opening' while the first one waits for something: nothing else draws until it is up)
// The match this window last had on its game screen, and whose device it was then: its own until it is over, on
// whatever screen the window is (savedMatch, below).
let own = null;
// The throw analyser (screens/throw.js), only loaded once it is opened: most never do, and it is behind a flag.
let thrower = null;
// What it kept on this device, for fn to see to. Asked of the browser itself: whoever only pressed Save has no setting of
// it to go by. Its code is only loaded where there is something.
export async function throwsKept(fn) {
  try {
    const all = await globalThis.indexedDB?.databases?.();
    if (all ? all.some(d => d.name === 'dartssam-throws') : store.get('throw', null)) await fn(await import('./throw/saved.js'));
  } catch { /* nothing can be kept here, then */ }
}
throwsKept(m => m.clean());  // film an earlier version may have kept
async function openThrow() {
  setScreen('throw');
  thrower ??= await import('./screens/throw.js');
  if (screen === 'throw') thrower.openThrow();
}
function keepOwn() { own = match && { id: match.id, owner: store.get('owner', null) }; }
keepOwn();
export const setScreen = v => {
  if (v !== screen) document.getElementById?.('online-incoming')?.remove();
  // Cameras opened from a game offers the way back to it (kept through the accuracy test, a step off Cameras).
  if (v === 'cameras' && screen === 'game' && match) camScreen.fromGame = { depth };
  else if (v !== 'cameras' && v !== 'accuracy') camScreen.fromGame = null;
  if (screen === 'cameras' && v !== 'cameras') camScreen.guided = false;
  screen = v;
  if (v === 'home' || v === 'online') online?.leaveEnded();
  else if (v === 'game') { online?.backToEnded(); keepOwn(); }
  if (v !== 'overlay') {
    document.documentElement?.classList?.remove('obs-overlay');
    document.body?.classList?.remove('obs-overlay');
  }
  if (v !== 'throw') thrower?.closeThrow();
  if (v !== 'game') boardClaim?.clearTaken();
  if (v !== 'game') { speech?.stop?.(); sfx?.ambienceStop?.(); voice?.stopBanter?.(); unmountArcade?.(); }
  syncMatchClock();
  counted();
  wakeCameras();
  syncBoardClaim();
  if (rtcReady) setTimeout(refreshCallStrip);  // (once the page is drawn)
};  // for screens/*.js: each sets its own
let elsewhere = null;  // the id of a match another window of this browser is playing: its clock is not this one's to stop
function syncMatchClock() {
  if (!match) return;
  if (screen === 'game') elsewhere = null;
  else if (match.id === elsewhere) return;
  if (screen === 'game' ? resumeMatch(match) : pauseMatch(match)) store.set('match', match);
}
// The cameras rest after a while unused (standby, on the Cameras screen). A game,
// or the Cameras screen, keeps them awake, and wakes them if they are resting.
let woke = 0;
function wakeCameras() {
  if (!(['game', 'bull', 'cameras', 'accuracy'].includes(screen) || (screen === 'online' && bulloffLive())) || Date.now() - woke < 50000) return;
  woke = Date.now();
  api('/cameras/wake', 'POST', undefined, 5000).catch(() => {});
}
setInterval(wakeCameras, 60000);
// Tell the hosted site's Google Analytics which screen is showing (web/consent.js,
// which counts it only for people who allowed it; elsewhere there is no such thing).
// Only what kind of screen it is: never whose stats or which game. It is told
// once the screen is drawn (a section is picked as Settings opens, say).
let toCount = null;
function counted() {
  if (!window.dartsCount || toCount) return;
  toCount = setTimeout(() => {
    toCount = null;
    const tab = (prefix, t, first) => t && t !== first ? `${prefix}/${t}` : prefix;
    try {
      window.dartsCount(screen === 'game' ? `/game/${match ? routeName(match.gameId, match.opts) : ''}`
        : screen === 'players' ? tab('/stats', statsView.tab, 'stats')
        : screen === 'settings' ? tab('/settings', settingsView.tab)
        : screen === 'online' ? '/online'
        : screen === 'tournament' && leagueView.on ? '/leagues'
        : ({ landing: '/', welcome: '/first-time', home: '/menu', sheet: '/scoresheet' })[screen] ?? `/${screen}`);
    } catch { /* counting never gets in the way */ }
  });
}
// Tell it when a game starts or ends (window.dartsEvent, web/consent.js: only for people who
// allowed it): which game, how many players, whether the computer played, how darts were
// scored, and whether it was finished or left. Never a name, an id or a score. Each is sent
// once per game, so an undone winning dart thrown again is not a second end.
// Whether it was an online match, and that one began or was closed, only where the site has 'featureCounts' on:
// asked of what the site said, not featureOn, so an admin's app sends no more than the privacy page shows (site-toc.js).
const eventsSent = new Set();
const tellsOnline = () => account.features.includes('featureCounts');
export function gameEvent(name, outcome) {
  if (!window.dartsEvent || !match) return;
  if (name === 'game_start' && match.online?.roomId && !tellsOnline()) return;
  const key = `${name === 'game_start' ? 'start' : 'end'}:${match.id}`;
  if (eventsSent.has(key)) return;
  eventsSent.add(key);
  try {
    window.dartsEvent(name, {
      game: routeName(match.gameId, match.opts),
      players: match.players.length,
      computer: match.bots?.some(b => b != null) ? 'yes' : 'no',
      scoring: boardScoring() ? 'cameras' : phone.scoring() ? 'phone' : 'typed',
      ...(tellsOnline() ? { online: match.online?.roomId ? 'yes' : 'no' } : {}),
      ...(outcome ? { outcome } : {}),
    });
  } catch { /* counting never gets in the way */ }
}
// Something went wrong here: the site is told in which part of the app, as one of a few fixed names
// and nothing else (server/featurecounts.py), only where it counts these and never for a guest, whom
// the privacy page promises less. Once each per visit.
const errorsSent = new Set();
export function countError(where) {
  if (!account.counting || !account.account) return;
  where ??= match?.online?.roomId || screen === 'online' ? 'online' : match?.opts?.career || screen === 'career' ? 'career'
    : match?.gameId === 'zombies' ? 'zombies' : 'other';
  if (errorsSent.has(where)) return;
  errorsSent.add(where);
  call('/api/count', 'POST', { what: `error.${where}` }).catch(() => {});
}
addEventListener('error', () => countError());
// (a refusal by the server, no network, or the browser not allowing sound or the like is no fault of the app's)
addEventListener('unhandledrejection', ({ reason: r }) => {
  if (r instanceof Error && r.name !== 'AbortError' && r.name !== 'NotAllowedError' && !r.status && !r.unreached
    && !/fetch|network|load failed/i.test(r.message)) countError();
});
export const MAX_PLAYERS = 6;

// ---------- themes ----------
// Each theme is a block of rules in themes.css under a .t-<id> class on <html>.
// The first is the one anybody who has not chosen gets (theme.js and manifest.json say the same).
export const THEMES = [
  { id: 'chalk', name: 'Chalk & Oche', blurb: 'The pub chalkboard beside the board.', bar: '#2b1b11' },
  { id: 'stage', name: 'Stage Night', blurb: 'Big-stage TV graphics under a spotlight.', bar: '#0a0a0c' },
  { id: 'arcade', name: 'Soft-tip Arcade', blurb: 'Glowing displays and chunky buttons.', bar: '#1b1b1f' },
  { id: 'sheet', name: 'League Scoresheet', blurb: 'A printed league-night scoresheet. Light.', bar: '#eadfc4' },
  { id: 'classic', name: 'Classic', blurb: 'Plain and dark, in the board\'s own colours.', bar: '#111111' },
  { id: 'dark-blue', name: 'Midnight', blurb: 'A low-glare scoreboard with your choice of accent colour.', bar: '#0B0E14' },
];
export function applyTheme() {
  const theme = THEMES.find(t => t.id === settings.theme) ?? THEMES[0];
  document.documentElement.className = 't-' + theme.id;
  globalThis.midnight?.apply(settings.midnightHue, settings.midnightVibrance);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.bar);
  publishTv();
  return theme;
}

// ---------- Chromecast / TV display ----------
function tvFlags(m) {
  if (!m) return [];
  return (m.players ?? []).map((_, i) => (m.opts?.career?.proCountry && i === 1
    ? m.opts.career.proCountry
    : m.opts?.career?.proFlag && i === 1 ? m.opts.career.proFlag : flagOf(m.playerIds?.[i])));
}
export function tvPayload(m = match) {
  return buildTvPayload({
    match: m,
    flags: tvFlags(m),
    theme: THEMES.find(th => th.id === settings.theme)?.id ?? THEMES[0].id,
    midnightHue: settings.midnightHue,
    midnightVibrance: settings.midnightVibrance,
    lang: getLang(),
    opts: {
      checkouts: settings.checkouts !== false,
      checkoutHighlight: settings.checkoutHighlight !== false,
      flight: settings.flight !== false,
      ghostDarts: !!m && ghostDartsOn(settings, m.gameId),
      tvCam: settings.tvCam !== false,
      endReviewed: !!m && gameBoard.reviewedEvent === m.log?.at(-1),
      holdingDarts: !!m && m === match && gameBoard.holdingDarts(),
      sportStats: !!m && gameBoard.statsToggled === m.id,
      simple: settings.simple === true,
      visitFlash: settings.visitFlash !== false,
      sfx: settings.sfx !== false,
      freeAvg: settings.freeAvg !== false,
    },
  });
}
export const cast = createCast({
  store,
  getPayload: () => tvPayload(),
  isLocal: () => typeof location !== 'undefined' && !!location.host && !account.hosted && !account.signedOut,
  onChange: () => {
    if (screen === 'game' && match) renderGame();
    else if (screen === 'hub') renderHub();
    else if (screen === 'home') renderHome();
    else if (screen === 'settings') renderSettings();
  },
});
export function publishTv(m = match) {
  cast?.publish?.(tvPayload(m));
}
export function castButtonHtml() {
  if (!cast?.available?.()) return '';
  const on = cast.connected();
  const busy = cast.connecting();
  const dev = cast.deviceName();
  const label = on ? (dev ? t('Casting to {name}', { name: dev }) : t('Stop casting'))
    : busy ? t('Connecting to TV…') : t('Cast to TV');
  const waves = on
    ? '<path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><path d="M5 7h14v10h-5.2A11 11 0 0 0 5 8.2z" fill="currentColor" stroke="none"/><circle cx="2" cy="20" r="1" fill="currentColor"/>'
    : '<path d="M2 16.1A5 5 0 0 1 5.9 20M2 12.05A9 9 0 0 1 9.95 20M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6"/><circle cx="2" cy="20" r="1" fill="currentColor"/>';
  return `<button class="ghost castbtn ${on ? 'on' : ''}${busy ? ' busy' : ''}" data-act="cast-toggle" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${on}">${icon(waves)}</button>`;
}
// ---------- computer players ----------
// A game that has a bot() can be played against the computer (bot.js has its levels and how it
// throws). On the menu the computer is one more player to tap, BOT in setup.players, at the level
// in setup.bot. A game needs a real player to keep its darts under, so each level is a player of
// its own on the server ("Bot 7"), made the first time that level is played and never listed with the
// people. In a game, match.bots says which seats the computer has: its level, or null for a person.
export const BOT = 0;  // (no player has this id: the server's start at 1, and one made offline is below zero)
export const botAt = () => botLevel(setup.bot ?? 5);
const botsPlay = () => !!gameById(setup.gameId)?.bot;
// Who is down to play, in throwing order: the computer only in a game it can play.
// Aussie Rules keeps each bot's chosen level in a distinct setup seat until the match starts.
const BOT_SEAT = /^bot-seat:(\d+):(\d+)$/;
export const botSeatInfo = id => {
  const found = typeof id === 'string' && BOT_SEAT.exec(id);
  return found ? { number: +found[1], level: botLevel(+found[2]).level } : null;
};
export const isBotSeat = id => botSeatInfo(id) != null;
export const botSeatName = id => {
  const seat = botSeatInfo(id);
  return seat ? `${t('Bot')} ${seat.number} (L${seat.level})` : null;
};
export function makeBotSeat(level) {
  const number = (Number.isSafeInteger(setup.botSeatSeq) ? setup.botSeatSeq : 0) + 1;
  setup.botSeatSeq = number;
  return `bot-seat:${number}:${botLevel(level).level}`;
}
export function stepBotSeat(id, delta) {
  const seat = botSeatInfo(id), at = setup.players.indexOf(id);
  if (!seat || at < 0) return null;
  const level = botLevel(seat.level + delta).level;
  if (level === seat.level) return id;
  const next = `bot-seat:${seat.number}:${level}`;
  setup.players[at] = next;
  return next;
}
export const seats = () => (setup.players ?? []).filter(id =>
  id === BOT ? botsPlay() : isBotSeat(id) ? multiBots(setup) : true);
export const nameOf = id => id === BOT ? `Bot ${botAt().level}` : (players.find(p => p.id === id) ?? bots.find(p => p.id === id))?.name ?? '?';
// Whether the computer throws for this seat: BOT on the menu, or a level's own player (a tournament's bots).
export const isBotId = id => id === BOT || isBotSeat(id) || bots.some(b => b.id === id);
// The level the computer throws at for this seat, or null for a person.
export const levelOf = id => botSeatInfo(id)?.level ?? (id === BOT ? botAt().level : bots.find(b => b.id === id)?.bot ?? null);
// The player that the computer's games at this level are kept under; instance distinguishes party-game bots.
export function botPlayer(level, instance) {
  if (instance == null) {
    const old = bots.find(b => b.bot === level);
    if (old) return old.id;
  }
  const names = instance == null
    ? [`Bot ${level}`, `Computer ${level}`, `CPU level ${level}`]
    : [`Bot ${instance} L${level}`, `CPU ${instance} L${level}`, `AI ${instance} L${level}`];
  if (instance != null) {
    const old = bots.find(b => b.bot === level && names.includes(b.name));
    if (old) return old.id;
  }
  for (const name of names) {  // (a person may have the name)
    try {
      const p = data.addPlayer(name, level);
      loadPlayers();
      return p.id;
    } catch { /* taken: the next name */ }
  }
  return null;
}
// ---------- darts ----------
// Each player can keep several sets of darts and say which they are throwing,
// the way a running app keeps a runner's shoes: every game remembers each
// player's set, and the stats can be seen set by set (and how much each is used).
export const setsOf = (id, all = false) => darts.filter(d => d.player === id && (all || !d.retired));
export const dartsName = id => darts.find(d => d.id === id)?.name ?? '?';
// The set a player is throwing: the one last chosen, or their first if that one is put away.
export function dartsFor(id) {
  const mine = setsOf(id), chosen = setup.darts?.[id];
  return mine.some(d => d.id === chosen) ? chosen : mine[0]?.id ?? null;
}
export const grams = g => g == null ? '' : `${+g.toFixed(1)}g`;

export function cleanSetup() {
  setup.players = limitLineup((setup.players ?? []).filter(id => id === BOT || isBotSeat(id) || players.some(p => p.id === id)));
  if (setup.first !== 'random' && setup.first !== 'bull') setup.first = null;  // (it was once a player)
}
// The players in the order they will throw: the order given (on the menu, the order they were tapped in),
// turned round to begin with any one of them (Random, when Start asks who throws first).
export function randomOrder(ids) {
  const at = Math.floor(Math.random() * ids.length);
  return [...ids.slice(at), ...ids.slice(0, at)];
}
// (renumbered: the game in progress is saved whole after every dart, queueSync below. When the server numbers one of
// its players, the saved copy has the new number at once and this one is picked up from it there and then, not
// when the sync is over: a dart thrown in between would save the old number back, and the game could never be sent.)
export const data = createSync({ store, api, changed: synced, starts: STARTS, renumbered: (old, id) => {
  match = savedMatch();
  if (match?.playerIds?.includes(old)) match.playerIds = match.playerIds.map(p => p === old ? id : p);
} });
// The match as saved on this device, which all windows of this browser share. One with an unfinished match of its own
// (own, above) keeps it, on any screen, when another has saved a different match since, or let go of one; and of the
// same match, it takes the copy with the latest dart. (Not once somebody else has signed in: it was not theirs.)
// A match that was quit, in whichever window, is nobody's: kept, its next dart would bring it back, on the server too.
export const markQuit = id => store.set('quitMatches', [...store.get('quitMatches', []).filter(x => x !== id), id].slice(-20));
const wasQuit = m => !!m && store.get('quitMatches', []).includes(m.id);
// The match here, quit in another window: let go of, and its game screen left as that window left it. (An online one
// is ended by the site.) Whether it was.
function dropQuit() {
  const was = match;
  if (was?.online || !wasQuit(was)) return false;
  if (store.get('match', null)?.id === was.id) store.set('match', null);
  match = null;
  match = savedMatch();  // (another started there since)
  elsewhere = match?.id ?? null;
  if (screen === 'game') leaveQuit(was); else drawMenu();
  return true;
}
// Asked before a dart is added or a match is saved, should this window not have heard. (Left a moment later: whoever
// asks may still be reading the match.)
export function quitElsewhere() {
  if (match?.online || !wasQuit(match)) return false;
  setTimeout(dropQuit);
  return true;
}
const unfinished = m => (m.online ? !['finished', 'disputed'].includes(m.online.status) : compute(m).winner == null);
function savedMatch() {
  const kept = store.get('match', null), saved = wasQuit(kept) ? null : kept;
  // (an online match changes only as the site says, and the one here knows what is not saved: a rematch asked for)
  if (match?.online && saved?.id === match.id) return match;
  const mine = match && own?.id === match.id && unfinished(match) && (own.owner == null || own.owner === store.get('owner', null))
    && !wasQuit(match);
  if (!match || (screen !== 'game' && !mine)) return saved;
  return saved?.id === match.id && (saved.seq ?? 0) >= (match.seq ?? 0) ? saved : match;
}
// Another window has saved a match, or let go of one: heard at once, so that a dart thrown here goes on top of its
// darts, and the menu and the bracket lead back to the match being played.
addEventListener('storage', e => {
  if (e.key !== 'match' && e.key !== 'quitMatches') return;
  if (screen === 'game' && dropQuit()) return;
  const was = match, now = savedMatch();
  if (screen === 'game' && was) {
    if (!now || was.online || now === was || (now.seq ?? 0) === (was.seq ?? 0)) return;
    match = now;
    // (not where drawing sets something going, a bot's throw or an arcade game's clock: the other window sees to those)
    if (!match.bots?.some(b => b != null) && gameById(match.gameId)?.kind !== 'arcade') renderGame();
    return;
  }
  if (was && now === was) return;  // this window's own match, kept
  match = now;
  elsewhere = match?.id ?? null;
  if (was?.id === match?.id || (match && compute(match).winner != null)) return;
  drawMenu();
});
// The screens that lead back to the match being played.
function drawMenu() {
  const draw = { home: renderHome, tournament: renderTournament }[screen];
  if (!draw) return;
  if (redrawHeld()) later = { screen, draw: () => redraw(draw) }; else redraw(draw);
}
export function saveSetup() {
  setup.players = limitLineup(setup.players ?? []);
  data.saveSetting('setup', setup);
  data.sync();
}
// Every country (ISO 3166-1, and Kosovo), as [code, flag, name] in order of name: the flag is made
// from the code's two letters, the name is the browser's own English one. England, Scotland,
// Wales and Northern Ireland are there too, as they play darts for themselves.
const REGIONS = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD',
  'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA',
  'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE',
  'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA',
  'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK',
  'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP',
  'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT',
  'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS',
  'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ',
  'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS',
  'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST',
  'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW',
  'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA',
  'ZM', 'ZW', 'XK'
];
const flagEmoji = c => String.fromCodePoint(...[...c].map(ch => 0x1F1E6 + ch.charCodeAt(0) - 65));
const UK_HOME = [['GB-ENG', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', 'England'], ['GB-SCT', '🏴󠁧󠁢󠁳󠁣󠁴󠁿', 'Scotland'], ['GB-WLS', '🏴󠁧󠁢󠁷󠁬󠁳󠁿', 'Wales'], ['GB-NIR', '🇬🇧', 'Northern Ireland']];
const TOP_COUNTRIES = ['GB', 'GB-ENG', 'GB-SCT', 'GB-WLS', 'GB-NIR', 'IE', 'NL', 'DK', 'AU'];
const countryCache = new Map();
export function countriesFor(lang = getLang()) {
  if (countryCache.has(lang)) return countryCache.get(lang);
  const loc = localeFor(lang);
  let regionName;
  try {
    const names = new Intl.DisplayNames([loc], { type: 'region' });
    regionName = c => names.of(c) ?? c;
  } catch {
    regionName = c => c;
  }
  const all = [
    ...UK_HOME.map(([c, f, name]) => [c, f, t(name)]),
    ...REGIONS.map(c => [c, flagEmoji(c), regionName(c)]),
  ];
  const byCode = new Map(all.map(entry => [entry[0], entry]));
  const pinned = TOP_COUNTRIES.map(c => byCode.get(c)).filter(Boolean);
  const pinnedSet = new Set(TOP_COUNTRIES);
  const rest = all.filter(([c]) => !pinnedSet.has(c)).sort((a, b) => a[2].localeCompare(b[2], loc));
  const list = [...pinned, ...rest];
  countryCache.set(lang, list);
  return list;
}
export const COUNTRIES = countriesFor('en');
export const flagCode = id => (id != null && settings.flags?.[id]) || '';
export const flagOf = id => COUNTRIES.find(([code]) => code === flagCode(id))?.[0] ?? '';
export const flagHtml = id => flagHtmlFor(flagOf(id));
export { flagHtmlFor };
export function setPlayerFlag(id, code) {
  const next = { ...(settings.flags ?? {}) };
  if (code) next[id] = code; else delete next[id];
  settings.flags = next;
  saveSettings();
  const assetCode = flagCodeFor(code);
  if (assetCode) {
    const url = new URL(`flags/4x3/${assetCode}.svg`, import.meta.url).href;
    globalThis.navigator?.serviceWorker?.controller?.postMessage({ cache: [url] });
  }
}
export const playerPref = id => settings.playerPrefs?.[id] ?? {};
export function setPlayerPref(id, patch) {
  const next = { ...(settings.playerPrefs ?? {}) };
  const cur = { ...(next[id] ?? {}), ...patch };
  if (!cur.favDouble) delete cur.favDouble;
  if (!cur.hand || cur.hand === 'right') delete cur.hand;
  if (Object.keys(cur).length) next[id] = cur;
  else delete next[id];
  settings.playerPrefs = next;
  saveSettings();
}
export function saveSettings() { data.saveSetting('settings', settings); data.sync(); }
// Somebody new starts with the TV view, Simple mode and each dart called (newdefaults.js). Asked again whenever what
// it goes by has just been heard: who is here, what is switched on, and what the server at home has.
let homeHeard = false;  // the server at home has said what is saved there
let dartsHeard = false;  // and, since then, how many darts are on record
function newHere() {
  if (!featureOn('newDefaults') || !isNew(store)) return;
  if (account.guest) settings = giveGuest(store);
  else if (account.known && !account.hosted && homeHeard && dartsHeard) { Object.assign(settings, NEW_DEFAULTS); saveSettings(); }
}
// For screens/landing.js: somebody has signed in here. fresh: to an account made just now.
export function newDefaultsSignedIn(fresh) {
  if (signedIn({ store, data, fresh, on: featureOn('newDefaults') })) settings = store.get('settings', { ...STARTS });
}
// Every change to a match is queued as a full copy of the match.
// A guest's game has been won: the site is told which game, how many legs and how many darts (guestplay.js).
export function guestGameWon(s) {
  countGuestGame({ account, store, match, s, send: body => call('/api/guest/game', 'POST', body).catch(() => {}) });
}
export function queueSync() {
  if (!match?.id || quitElsewhere()) return;
  match.seq = (match.seq || 0) + 1;
  store.set('match', match);
  if (match.online) return;
  data.saveMatch(match);
  data.sync();
}
// After each sync: pick up what it changed (the server's numbers for players made
// offline, the server's lists) and redraw if anything on screen is different.
let warmed = 0, liveAsked = false;  // liveAsked: the next pull was asked for by a `synced` message
function synced({ remapped, pulled, sent, tournaments }) {
  tracker.flush();  // the site was just reached: send the trial's notes too
  // (tournaments are read from the saved copy wherever they are drawn, and the sync has written that
  // already: it says itself whether one changed, as started or played on another screen)
  const shown = () => JSON.stringify([players, darts, boards, boardWearSnap, setup, settings]);
  const before = shown();
  loadPlayers();
  darts = store.get('darts', []);
  loadBoards();
  setup = store.get('setup', setup);
  const replayWasOn = settings.visitVideo !== false;
  settings = store.get('settings', settings);
  if (pulled) { homeHeard = true; dartsHeard = false; }  // (loadTotals, below)
  newHere();
  const replayChanged = replayWasOn !== (settings.visitVideo !== false);
  if (replayChanged && settings.visitVideo === false) {
    // A game defers redraws during sync. Honour a switch-off on another device immediately.
    stopReplay();
    for (const button of $app.querySelectorAll('[data-act="replay-video"], .replay-offer')) button.remove();
  }
  delete settings.board;
  initLang(settings.lang);
  voice?.setLang?.(getLang());
  speech?.setLang?.(speechLangFor(getLang()));
  match = savedMatch();
  for (const [old, id] of remapped) {
    for (const key of ['practiceResults', 'dailyDoubles']) {
      const results = store.get(key, []);
      if (results.some(r => r.pid === old)) store.set(key, results.map(r => r.pid === old ? { ...r, pid: id } : r));
    }
    if (statsView.player === old) statsView.player = id;
    if (settings.flags?.[old]) {
      settings.flags = { ...settings.flags, [id]: settings.flags[old] };
      delete settings.flags[old];
      saveSettings();
    }
    if (settings.playerPrefs?.[old]) {
      settings.playerPrefs = { ...settings.playerPrefs, [id]: settings.playerPrefs[old] };
      delete settings.playerPrefs[old];
      saveSettings();
    }
  }
  tourRemapped(remapped);
  careerRemapped(remapped);
  playRemapped(remapped);
  if (remapped.length) throwsKept(m => m.renumber(remapped));  // the throws they kept
  cleanSetup();
  // Someone who has just signed up has one player, themselves: ready to throw.
  if (landing.newcomer && pulled && players.length === 1) {
    landing.newcomer = false;
    setup.players = [players[0].id];
    data.saveSetting('setup', setup);
  }
  applyTheme();
  refreshStatus();
  if (pulled) loadTotals();
  if (pulled && (sent || Date.now() - warmed > 600000)) whenIdle(warmStats);
  if (sent) { avgAsked.clear(); hubResetCache(); if (screen === 'home') loadAverages(); }  // a game just went in: the averages may have moved
  const moved = shown() !== before;
  const games = pulled && liveAsked;  // a game may have come in from elsewhere: the stats and the games list are stale
  if (pulled) liveAsked = false;
  if (!moved && !tournaments && !(games && screen === 'players')) return;
  const draw = () => {
    if (moved || tournaments) {
      if (screen === 'hub') redraw(renderHub);
      if (screen === 'home') redraw(renderHome);  // (its line about the tournament going, too)
      if (screen === 'tournament') redraw(renderTournament);
    }
    if (screen === 'players' && games) redraw(renderPlayers);  // the stats and the games list: a game may have come in
    if (!moved) return;  // a tournament alone is on no other screen
    if (screen === 'players') redraw(renderPlayers);
    if (screen === 'career') redraw(renderCareer);  // a career played on another device, or the players it needs
    if (screen === 'settings' && (sectShown('players') || listShown() || (replayChanged && sectShown('game')))) redraw(renderSettings);
  };
  if (redrawHeld()) later = { screen, draw }; else { later = null; draw(); }
}
// The screen is not redrawn under someone's hands: while they type in a field, or score a game.
// Held, it is drawn once when the field loses focus (the data is read already; leaving the game draws a fresh screen).
let later = null;
export function redrawHeld(doc = typeof document === 'undefined' ? null : document, at = screen) {
  const el = doc?.activeElement;
  return at === 'game' || !!el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}
export function drawHeld() {
  const held = later;
  if (!held || held.screen !== screen || redrawHeld()) return;
  later = null;
  held.draw();
}
if (typeof document !== 'undefined') document.addEventListener('focusout', () => setTimeout(drawHeld, 0));
// Redraw without losing what is being typed.
export function redraw(draw) {
  const at = document.activeElement?.id, typed = at && document.activeElement.value;
  draw();
  const input = at && document.getElementById(at);
  if (input) { input.value = typed; input.focus(); }
}

// Fetches that only get things ready for later wait until the first screen is drawn.
function whenIdle(fn) {
  if (globalThis.requestIdleCallback) requestIdleCallback(() => fn(), { timeout: 4000 });
  else setTimeout(fn, 1000);
}

// Stats are worked out on the server. Each answer is kept on this device, so the
// last known stats can still be shown when the server can't be reached.
export const shelf = () => window.caches ? caches.open('dartssam-data') : Promise.reject();
export const statsPath = (id, game, set, board) => `/players/${id}/stats${
  game || set || board ? `?${new URLSearchParams({ ...(game && { game }), ...(set && { darts: set }), ...(board && { board }) })}` : ''}`;
async function freshStats(path, timeout) {
  const fresh = await api(path, 'GET', undefined, timeout);
  shelf().then(c => c.put('/api' + path, new Response(JSON.stringify({ ...fresh, saved: Date.now() })))).catch(() => {});
  return fresh;
}
export async function loadStats(path, timeout) {
  try { return await freshStats(path, timeout); } catch (e) {
    const kept = e.status ? null : await shelf().then(c => c.match('/api' + path)).catch(() => null);
    if (!kept) throw e;
    return kept.json();  // has .saved: when it was fetched
  }
}
// Fetch every player's stats pages in the background, ready for offline.
let warming = false;
async function warmStats() {
  if (warming || !window.caches) return;
  warming = true;
  warmed = Date.now();
  try {
    for (const p of players) for (const g of [null, ...GAMES]) if (p.id > 0) await freshStats(statsPath(p.id, g?.id));
  } catch { warmed = 0; }  // the server went away: try again after the next sync
  warming = false;
}

export let connected = false;
export let cameraCount = 0;
export const boardScoring = () => connected && (omni.ip ? omniLive() : cameraCount > 0);
export const setCameraCount = v => { cameraCount = v; };  // for screens/cameras.js
export let helperLinked = false;  // hosted: the person's cameras' computer is connected to the site

let helperReplay = false;
export function replayStatus() {
  if (!account.hosted) return 'ready';
  if (!helperLinked) return account.helper ? 'offline' : 'unlinked';
  return helperReplay ? 'ready' : 'update';
}

// ---------- new versions ----------
// When the app's files on the server change while the app is open, it reloads onto
// them, but never under a game: only on the menu, with no game in progress.
// Nobody is in the middle of anything: a reload or restart now interrupts no one.
export const idle = () => screen === 'landing' || ((screen === 'home' || screen === 'hub') && !match && !searching());
export const updater = createUpdater({
  reload: () => {
    navigator.serviceWorker?.controller?.postMessage({ fresh: true });  // sw.js: ask the server, not the saved copy
    location.reload();
  },
  idle,
  memory: {
    get: () => { try { return sessionStorage.getItem('reloadedFor'); } catch { return null; } },
    set: v => { try { sessionStorage.setItem('reloadedFor', v); } catch { /* private mode */ } },
  },
});
export let appVersion = null;
export let appBuild = null;  // {release, build, commit}: which code the server is running (server/build.py)
// The version this page's own files came with (from the saved copy when that is what loaded).
if (location.host) fetch('version.json').then(r => r.ok ? r.json() : null)
  .then(v => { appVersion = v?.version ?? null; appBuild = v?.release ? v : null; updater.running(v?.version); }).catch(() => {});

// Where anybody using the app can get its source (the AGPL asks for this).
export const SOURCE = 'https://github.com/SamCramphorn/darts-sam';

// ---------- link to the server ----------
export let liveLine = null;
export function wsSend(msg) {
  if (!liveLine || liveLine.readyState !== WebSocket.OPEN) return false;
  try {
    liveLine.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
    return true;
  } catch {
    return false;
  }
}
// The match stays behind the dialog, closed to darts, until one of its buttons is pressed. It is
// still the saved match, so a reload loads the room again and asks again.
let leftFound = null;  // what it was told, of a match between two who were found for each other
function showLeft(meta, waited = false) {
  const { roomId, notice, noticeVars, left, league, found, seats } = meta;
  bulloffEnd();
  const held = isOnlineMatch(match) && match.online.roomId === roomId;
  if (held) match.online.status = 'abandoned';
  const due = !waited && partsReady(['online']);  // (after a reload the room can be here before what goes in the dialog)
  if (due) return void due.then(() => showLeft(meta, true));
  if (leftOpen()) return;  // (a reconnect loads the room again: it is already asking)
  leftFound = found ? meta : null;
  if (league) {  // its league says what it means, and is the one way on
    const over = leagueOver(league, held ? match : null, t(notice, noticeVars));
    openLeft({ ...over, next: t('Back to the league'), only: true, report: reportEndedButton() }, {
      onReport: openPlayerReport,
      onNew: async () => {
        await onlineAct('online-back');
        openLeagues({ view: 'one', id: league.opts.fixture.ref });
        mark(true);
      },
    });
    return say(over.title);
  }
  const { gameId, opts } = left;
  const title = t(notice, noticeVars);
  const leave = async () => {
    await onlineAct('online-back');
    document.querySelector('.online-tabs [role="tab"]')?.focus();
  };
  if (found) {  // found for each other (screens/findmatch.js): stars for who left, and another match
    const other = seats?.find(s => s.controllerAccountId !== account.account?.id), finds = findMatchEnabled();
    const against = reportCheatingButton(roomId, seats) + blockFoundButton(roomId, seats);
    const barred = left.mine && !!account.account?.suspended, more = finds && !barred;  // barred: the site took them out of it, they pressed nothing
    const head = barred ? t('Suspended from online play') : title;
    openLeft({
      title: head, line: barred ? t('Your account is suspended from online play. You can still play on your own board.') : left.line ? t(left.line) : '',
      only: !more, next: more ? t('Find another match') : t('Back to Online'),
      rate: finds && !left.mine && other ? rateHtml(roomId, other.displayName) : '', still: finds,
      report: against && `<div class="mm-acts">${against}</div>`,
    }, { onReport: b => (b.dataset.act === 'online-block' ? openBlock(b) : openPlayerReport(b)), onStar: giveStars, onBack: leave, onNew: more ? () => findAct('find-another') : leave });
    return say(head);
  }
  const cup = opts?.fixture?.kind === 'tournament' ? opts.fixture.ref : null;
  openLeft({ title, line: left.line ? t(left.line, left.lineVars) : '', report: reportEndedButton(), ...(cup ? { next: t('Back to the tournament') } : {}) }, {
    onReport: openPlayerReport,
    onBack: leave,
    onNew: async () => {
      if (cup) {  // its players are set: the tournament says whether it is played again
        await onlineAct('online-back');
        openCups({ view: 'one', id: cup });
        return mark(true);
      }
      await leave();  // (it puts the wizard back to its first step, so the rules are filled in after)
      Object.assign(onlineView, { hubTab: 'create', wizardStep: 2, gameId, opts: { ...opts } });
      openOnline();
    },
  });
  say(title);
}
// The others are waiting on another screen's player: the throw-off or the match opens by itself, once.
// Whoever then walks away from it is left where they go. A game open at home is asked about first.
let called = '';
function calledTo(room, what, open) {
  if (called === what || ['landing', 'welcome', 'overlay'].includes(screen)) return;
  called = what;
  if (screen === 'online' || (screen === 'game' && isOnlineMatch(match))) return;
  const go = () => { if (online.room?.id === room.id) { open(); mark(true); } };
  if (match && !isOnlineMatch(match)) confirmNewGame(go);
  else go();
}
// A match under way in the room takes the place of what is on screen, but a game open at home is asked about first, once.
// Kept, it stays, and the Online page has the way back to the room.
function openRoomMatch(room, kind) {
  if (match && !isOnlineMatch(match) && compute(match).winner == null) {
    if (!['playing', 'confirming'].includes(room.status)) return data.sync(true);  // over without them: only the history's
    if (called === `${room.id}:start` || ['landing', 'welcome', 'overlay'].includes(screen)) return;
    called = `${room.id}:start`;
    return confirmNewGame(() => {
      if (online.room?.id !== room.id) return;
      applyOnlineState(online.room, 'load');
      renderGame();
      mark(true);
    });
  }
  applyOnlineState(room, kind);
  if (room.status === 'playing' && !room.log?.length) calledTo(room, `${room.id}:start`, renderGame);
}
// A tournament match became ready, or was played: the bell, Home and Play say what waits now.
async function cupsNow() {
  if (!await loadCupNews()) return;
  refreshBell();
  refreshInvites();
  if (screen === 'hub') renderHub();
  else if (screen === 'home' && !redrawHeld()) renderHome();
}
// Over, against somebody who was found: kept as the last match, to give them stars later (screens/findmatch.js).
const foundOver = room => { if (isRandomMatch(room) && ['confirming', 'finished', 'disputed'].includes(room.status)) randomOver(room.id, room.seats); };
export const online = createOnlineClient({
  api,
  wsSend,
  getAccountId: () => account.account?.id ?? null,
  tab: pairStore,
  onFind: (now, was) => findNews(now, was),
  onLeft: room => { if (isRandomMatch(room)) randomOver(room.id, room.seats, room.leftBy === account.account?.id); },  // (what the site made of it: who had gone first)
  onRoom: (room, meta) => {
    const thrown = !!meta?.abandoned && bulloffShowing(meta.roomId);  // (asked before the call ends: that draws the page again)
    if (rtcReady) rtc.syncRoom(meta?.abandoned ? null : room);
    if (!room) {  // over, or left
      onlineView.activeRoom = null;
      closeSafety();
      data.sync(true);  // into the history now, not at the next look
      cupsNow();
    }
    if (meta?.abandoned) {
      roomEnded(meta.roomId, meta.seats, meta.found, meta.scored);
      if (meta.found) randomOver(meta.roomId, meta.seats, meta.left?.mine);
      if (tellsOnline() && isOnlineMatch(match) && match.online.roomId === meta.roomId) gameEvent('game_end', 'left');  // (told once: not after its end)
      // Somebody left the match this device holds: keep the score on screen until they answer.
      // (settled by a tournament's organiser: those waiting in its room are told too)
      if ((meta.left || meta.league) && (thrown || (meta.closed && screen === 'online') || (isOnlineMatch(match) && match.online.roomId === meta.roomId))) return showLeft(meta);
      bulloffEnd();
      if (isOnlineMatch(match)) {
        if (store.get('match', null)?.id === match.id) store.set('match', null);  // (not another window's)
        setMatch(null);
      }
      onlineView.notice = meta.notice || 'This room has closed.';
      onlineView.noticeVars = meta.noticeVars;
      if (screen === 'online' || screen === 'game') { renderOnline(); mark(); }
      return;
    }
    if (!room) {
      if (screen === 'online') renderOnline();
      if (meta?.kind === 'over') findConnected();  // (their online average has that match in it now)
      return;
    }
    foundOver(room);
    if (room.status === 'playing' || room.status === 'confirming' || room.status === 'finished' || room.status === 'disputed') {
      if (bulloffHolding(room.id)) return;  // the throw-off's result is still up
      if (room.status === 'playing' && room.bull?.done && bulloffShowing(room.id)) {
        return holdBullResult(room, () => { if (online.room?.id === room.id) openRoomMatch(online.room); });
      }
      openRoomMatch(room, meta?.kind);
    } else {
      bulloffRoom(room);
      if (screen === 'online') renderOnline();
      if (inBull(room)) calledTo(room, `${room.id}:${room.bull.round}`, renderOnline);
    }
  },
  onEvent: (msg, room) => { foundOver(room); applyOnlineEvent(msg); },
  onDropped: evs => applyOnlineDropped(evs),
  onCorrectReq: msg => applyOnlineCorrectReq(msg),
  onCorrectRes: msg => applyOnlineCorrectRes(msg),
  onReact: msg => applyOnlineReact(msg),
  onChat: msg => {
    if (settings.muteReactions === true) {
      online.markChatRead();
      return;
    }
    const m = online.chat.at(-1);
    if (m && m.fromAccountId !== account.account?.id && (screen === 'online' || screen === 'game' && (settings.simple !== true || onlineFeature('onlineNotices')))) announce(`${m.fromName || t('Player')}: ${m.text}`);
    if (screen === 'online') renderOnline();
    else if (screen === 'game') applyOnlineChat(msg);
  },
  onRematch: msg => applyOnlineRematch(msg),
  onPresence: msg => {
    // somebody not on the list yet: they have just said yes
    if (online.friends && !online.friends.accepted?.some(f => f.accountId === msg?.accountId)) online.loadFriends().catch(() => {});
    if (screen === 'online') renderOnline();
  },
  onInvite: invite => showOnlineInvite(invite),
  onInvites: () => { refreshBell(); refreshInvites(); },
  onInviteDeclined: msg => showInviteDeclined(msg),
  onCupReady: msg => { cupReady(msg); cupsNow(); },
  onAccount: () => {
    account.load().then(() => {
      if (screen === 'online') renderOnline();
      if (leftOpen() && leftFound?.left.mine && account.account?.suspended) { closeLeft(); showLeft(leftFound); }  // (it was up before that was known)
    });
  },
  onFriends: () => {
    if (!friendsChanged()) return;
    if (bellShown()) online.loadInvites();  // (blocked or removed: their invite goes)
    if (screen === 'online') renderOnline();
  },
  onRtcState: msg => { if (rtcReady) rtc.handlePeerState(msg); },
  onRtcSignal: msg => { if (rtcReady) rtc.handleSignal(msg); },
  onSnap: msg => applyOnlineSnap(msg),
  onError: msg => {
    if (msg?.code === 'bull_dart') return bulloffRefused();
    if (screen === 'online') {
      onlineView.error = msg?.detail || '';
      renderOnline();
    } else if (screen === 'game') {
      applyOnlineError(msg);
    }
  },
});
export const rtc = createRtcManager({
  online,
  getAccountId: () => account.account?.id ?? null,
  getIceServers: () => account.iceServers,
  hasMultiCam: () => connected && !omni.ip && cameraCount > 0,
  onChange: () => {
    callNotice();
    if (screen === 'online') renderOnline();
    else if (screen === 'game' && match) renderGame();
    refreshCallStrip();
  },
  onSpeaking: () => rtc.syncSpeakingDom($app),
});
rtcReady = true;
// One board owner: this tab claims the board while a game (or the bull/accuracy screen) scores by camera (boardclaim.js).
boardClaim = createBoardClaim({
  send: msg => wsSend(msg),
  storage: (() => { try { return sessionStorage; } catch { return { getItem: () => null, setItem() {} }; } })(),
  onAsk: () => { if (screen === 'game' && match) renderGame(); },
  onTaken: () => { if (screen === 'game' && match) { setAutoScore(false); renderGame(); } },
  onDecline: () => { if (screen === 'game' && match) { setAutoScore(false); renderGame(); } },
});
export function syncBoardClaim() {
  const where = screen === 'game' ? !!match : screen === 'bull' ? !!bull : screen === 'online' ? bulloffLive() : screen === 'accuracy';
  boardClaim?.sync(where && boardScoring() && autoScoreOn());
  if (screen === 'game' && match && boardScoring()) {
    boardClaim?.matchState(String(match.id ?? match.started), compute(match).winner != null);
  }
}
function connect() {
  if (!location.host) return;
  // A camera newly flagged knocked/swapped: one short alert and a flash, in a game only (cameras.js: once per flag).
  knockAlert.on = () => { if (alertKnock({ inGame: screen === 'game' && !!match, soundOn: sfxOn(), sfx })) renderGame(); };
  linkHooks.redraw = () => {  // the online account changed (screens/linkflow.js)
    if (screen === 'settings') renderSettings();
    else if (screen === 'cameras' && !Object.keys(camScreen.calib).length && camScreen.autoCal == null) renderCameras();
  };
  // The hosted version with nobody signed in: the server has nothing to send them. Look again
  // in a while (they may have signed in), without knocking on its door every three seconds.
  if (account.signedOut || (account.hosted && !account.account)) return void setTimeout(connect, 3000);
  const ws = liveLine = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  let ping, pinged = Date.now(), asked = 0;  // when we last asked whether it is there; and first, of those with no answer yet
  let lastRx = Date.now();
  ws.onopen = () => {
    connected = true;
    lastRx = Date.now();
    boardClaim.reopened();
    ping = setInterval(() => {
      const now = Date.now();
      // Dead without a word. The browser says closed only once the other side has agreed, or a minute later: not waited for.
      // (Silence alone is no proof: in a tab behind others this comes round once a minute, and so do the answers.)
      // And in time: the site misses us after 20 to 40 seconds, and 20 later a random opponent may leave (server/rooms.py, FREE_MS).
      if (account.hosted && asked && now - asked >= 15000 && now - lastRx >= 30000) {
        ws.onclose = ws.onmessage = null;
        try { ws.close(); } catch { /* closing */ }
        return lost();
      }
      if (now - pinged < 14500 || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'ping' }));
      pinged = now;
      asked ||= now;
    }, 5000);
    refreshStatus();
    data.sync(true);
    online.onWsOpen();
    if (rtcReady) rtc.lineBack();
    if (bellShown()) online.loadInvites();
    loadLeagueNews();
    cupsNow();
    findConnected();
    if (isOnlineMatch(match) && !online.room) online.loadRoom(match.online.roomId).catch(() => {});
    if (screen === 'game' && isOnlineMatch(match)) renderGame();
  };
  const lost = ws.onclose = () => {
    const was = connected;
    connected = false;
    cameraReadiness('disconnect');
    helperLinked = helperReplay = false;
    if (account.hosted && screen === 'settings') renderSettings();
    clearInterval(ping);
    stopReplay();
    online.onWsClose();
    findConnected();
    refreshStatus();
    if (was && screen === 'game' && match) onTakeout();
    if (screen === 'game' && isOnlineMatch(match)) renderGame();
    setTimeout(connect, 3000);
  };
  ws.onmessage = e => {
    lastRx = Date.now();
    asked = 0;
    const ev = JSON.parse(e.data);
    if (ev.type === 'omni' || ev.type === 'hello') {
      const was = boardScoring();
      const previousReplay = replayStatus();
      if (ev.type === 'hello') {
        cameraCount = ev.cameras;
        helperLinked = !!ev.helper;
        helperReplay = ev.replay === true;
        if (screen === 'settings' && previousReplay !== replayStatus()) renderSettings();
      }
      Object.assign(omni, ev.type === 'hello' ? (ev.omni || { ip: '', phase: 'off' }) : ev);
      paintOmni();
      refreshStatus();
      syncBoardClaim();
      // A hosted helper can disappear while the browser socket stays open.
      if (ev.type === 'hello' && ev.helper != null) syncHelperReadiness(ev);
      if ((was !== boardScoring() || previousReplay !== replayStatus()) && screen === 'game' && match) renderGame();
      if (ev.type === 'hello') { checkKnocked().then(refreshStatus); updater.seen(ev.version); }
      return;
    }
    if (ev.type === 'camera_health') {
      cameraKnocked(ev);
      if (screen === 'game' && match) renderGame();
      if (screen === 'cameras' && !Object.keys(camScreen.calib).length && camScreen.autoCal == null) renderCameras();
      return;
    }
    if (ev.type === 'camera_hold') {
      // the camera may have moved (held darts wait) or reads still again (the last one letting go releases them)
      const allClear = knockHold.camera(ev.camera, !!ev.held);
      if (allClear && screen === 'game' && match) releaseHeldDarts();
      else if (screen === 'game' && match) renderGame();
      return;
    }
    if (ev.type === 'board_readiness') {
      if (!omni.ip) cameraReadiness(ev.state);
      return;
    }
    if (ev.type === 'camera_lineup') {
      cameraLineup(ev);
      if (ev.state === 'ok') checkKnocked().then(refreshStatus);
      if (ev.state === 'ok') setTimeout(() => { cameraLineupDone(); if (screen === 'game' && match) renderGame(); }, 4000);
      if (screen === 'game' && match) renderGame();
      if (screen === 'cameras' && !Object.keys(camScreen.calib).length && camScreen.autoCal == null) renderCameras();
      return;
    }
    if (ev.type === 'synced') { liveAsked = true; return void data.sync(true); }  // another of this account's places saved something (sync.js runs one at a time, one more queued)
    if (ev.type === 'replay-missing') {
      missingClip(ev.key);
      if (screen === 'game' && match) renderGame();
      return;
    }
    if (ev.type === 'board') {
      boardClaim.onMessage(ev);
      syncBoardClaim();
      if (ev.owner && settings.visitVideo !== false && screen === 'game' && match) renderGame();
      return;
    }
    if (ev.type === 'league') return leagueEvent(ev);
    if (ev.type === 'live') return onLiveSnapshot(ev.state);
    if (ev.type === 'takeout' && ev.low_agreement) {
      for (const cam of knocked.cams) cam.agreement = ev.low_agreement[cam.id];
      refreshStatus();
    }
    if (ev.type === 'pong' || ev.type === 'invite' || ev.type === 'invite-declined' || ev.type === 'invite-gone' || ev.type === 'presence' || ev.type === 'friends' || ev.type === 'cup-ready' || ev.type === 'account' || ev.type === 'matchmaking' || ev.type?.startsWith('room.')) {
      if (ev.type === 'invite' && bellShown()) online.loadInvites();
      return online.onWsMessage(ev);
    }
    onBoardEvent(ev);
  };
}
// Camera scoring can be paused for the game in progress (it is scored by hand
// meanwhile). The next game starts with it on again.
const gameKey = () => match && (match.id ?? match.started);  // which game it is: every one has a start time
export const autoScoreOn = () => !match || store.get('scoringPaused', null) !== gameKey();
const setAutoScore = on => { store.set('scoringPaused', on ? null : gameKey()); syncBoardClaim(); };
// What the cameras saw: from the cameras' computer (/ws) or this phone's own camera (phoneui.js).
function onBoardEvent(ev) {
  if (screen === 'accuracy') return labEvent(ev);
  if (screen === 'bull' && bull) { if (ev.type === 'dart') bullDart({ seg: ev.seg, mult: ev.mult, x: ev.x, y: ev.y }); return; }
  if (screen === 'online' && bulloffLive()) { if (ev.type === 'dart') bulloffDart({ seg: ev.seg, mult: ev.mult, x: ev.x, y: ev.y }); return; }
  if (screen !== 'game' || !match) return;
  if (!autoScoreOn()) return;  // auto-scoring paused by the player
  if (botUp() || onlineWait()) {
    // Pulling darts out after a human visit still clears the visit's score during the bot's wait.
    if (ev.type === 'takeout') cameraRemoval(true, ev.hand !== false);
    if (ev.type === 'removed') cameraRemoval(false);
    return;  // the computer or online opponent is throwing: nothing at the board is part of the game
  }
  if (ev.type === 'dart') {
    if (pullWaiting()) return;  // darts are still in the board: wait for takeout before scoring more
    const dart = { t: 'dart', seg: ev.seg, mult: ev.mult, x: ev.x, y: ev.y, src: 'cam' };
    if (ev.held) { knockHold.add(gameKey(), dart); return renderGame(); }  // a camera may have moved: aside, not in the log
    for (const d of knockHold.release(gameKey())) push(d);  // a dart read true: the held ones before it
    push(dart);
    if (ev.omniVisit != null && ev.omniIndex < 2 && (!match || pullWaiting() || compute(match).winner != null)) {
      api('/omni', 'POST', { action: 'finish', visit: ev.omniVisit }).catch(() => {});
    }
  }
  if (ev.type === 'bounce') return onBounce();
  if (ev.type === 'removed') return cameraRemoval(false);
  // A takeout with no darts thrown is just someone touching the board.
  if (ev.type === 'takeout') {
    const byHand = ev.hand !== false || !featureOn('pullOut');  // false: the last dart dropped out by itself (server/tracker.py)
    if (byHand && knockHold.list(gameKey()).length) { knockHold.deferTakeout(gameKey()); return renderGame(); }
    cameraRemoval(true, byHand);
  }
}
// The held darts count, in order, then a take-out that waited for them.
function releaseHeldDarts() { for (const d of knockHold.release(gameKey())) push(d, true); heldDone(); }
function heldDone() {
  if (knockHold.takeoutDue(gameKey())) cameraRemoval(true);
  else if (screen === 'game' && match) renderGame();
}
// What the game's camera chip and its status sheet show (camchip.js).
function camChipState() {
  const cams = connected && !omni.ip && !phone.scoring(), auto = boardScoring() || phone.scoring();
  const all = cams ? knocked.cams.map(c => ({ ...c, need: c.need || !!knocked.flags[c.id] })) : [];
  return { auto, omni: !!omni.ip, paused: auto && !autoScoreOn(), wait: cameraWaitMessage(),
    phase: cameraPhase(), adjusting: cams ? knocked.auto : null, cameras: all, lineup: all.filter(c => c.need) };
}
// The game's camera chip. Its words are its name too: on a short top bar only the pictures show.
const CAM_ICO = icon('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>');
const gameChip = (dot, words, n) => {
  n.setAttribute('aria-label', `${t('Camera status')}: ${words}. ${n.title}`);
  return `<span class="dot ${dot}"></span><span class="chip-ico">${CAM_ICO}</span><span class="chip-words">${esc(words)}</span>`;
};
export function refreshStatus() {
  document.querySelectorAll('.conn').forEach(n => {
    const cams = connected && !omni.ip && cameraCount > 0, auto = boardScoring() || phone.scoring(), owed = data.waiting();
    const active = auto && autoScoreOn(), paused = auto && !autoScoreOn();
    const status = !connected ? 'Offline' : paused ? 'Paused' : omniLabel();
    const full = (omni.ip ? 'Target Omni · ' + status
      : paused ? t('Auto-scoring paused · {source}', { source: cams ? tp(cameraCount, '{n} cam', '{n} cams') : t('Phone camera') })
      : cams ? t('Auto-scoring · {source}', { source: tp(cameraCount, '{n} cam', '{n} cams') })
      : phone.on() ? phone.statusText()
      : account.guest ? t('Not signed in · scoring by hand')
      : !connected ? t('Offline · manual scoring')
      : account.hosted ? (helperLinked ? t('Cameras linked · not calibrated') : t('Signed in · scoring by hand'))
      : t('No camera lined up · scoring by hand'))
      + (!owed || account.guest ? '' : connected ? t(' · syncing') : t(' · {n} to sync', { n: owed }))
      + (unsaved.size ? t(" · this device's storage is full") : '');
    // The game's top bar is short of room: it gets fewer words (the full ones are the tooltip).
    const brief = n.classList.contains('brief') && !auto;
    const chip = n.classList.contains('shell-cam');
    n.title = full;
    if (n.tagName === 'BUTTON') n.setAttribute('aria-pressed', String(active));
    if (chip) {
      const guest = !cams && account.guest && !omni.ip;  // (they never open the live line, so nothing of theirs is offline)
      const warn = !active && !guest && (!connected || helperLinked || !!omni.ip);
      n.classList.toggle('warn', warn);
      const mobText = active ? (cams ? tp(cameraCount, '{n} Cam', '{n} Cams') : t('Phone cam'))
        : guest ? t('Manual') : !connected ? t('Offline') : helperLinked ? t('Calib') : t('Manual');
      const deskText = active ? (cams ? tp(cameraCount, '{n} Cam Ready', '{n} Cams Ready') : t('Phone cam ready'))
        : guest ? t('Manual scoring') : !connected ? t('Cameras offline') : helperLinked ? t('Needs calibration') : t('Manual scoring');
      const mEl = n.querySelector('.cam-m');
      const dEl = n.querySelector('.cam-d');
      if (mEl) mEl.textContent = omni.ip ? 'Omni · ' + status : mobText;
      if (dEl) dEl.textContent = omni.ip ? 'Omni · ' + status : deskText;
      const pip = n.querySelector('.cam-pip');
      if (pip) pip.className = `cam-pip ${active ? 'ok' : warn ? 'warn' : ''}`;
      return;
    }
    if (n.classList.contains('camera-corner')) {
      if (n.hidden) return;
      const st = camChipState();
      const problems = st.cameras.filter(c => c.need || c.offline || c.agreement != null).map(c =>
        c.name + ' · ' + (c.offline ? t('Offline') : c.need ? t('Needs line-up') : t('{pct}% agree', { pct: c.agreement })));
      const phase = st.phase === 'remove' ? t('Remove darts') : st.phase === 'partial' ? t('Dart removed · Waiting for a clear board')
        : st.phase === 'clear' ? t('✓ Board clear') : '';
      n.title = [t('Cameras'), st.wait?.note || phase || full, ...problems].join(' · ');
      n.setAttribute('aria-label', n.title);
      n.removeAttribute('aria-pressed');
      const svg = cameraRing(st);
      if (n.lastRing !== svg) {
        n.innerHTML = svg;
        n.lastRing = svg;
      }
      return;
    }
    if (omni.ip && n.dataset.act === 'cam-quick') {
      n.innerHTML = gameChip(active ? 'ok' : 'warn', 'Omni · ' + status, n);
      return;
    }
    if (n.dataset.act === 'cam-quick' && auto) {  // the game's chip: scoring / paused / needs line-up
      const st = camChipState();
      if (st.wait) n.title = st.wait.note;
      const warn = st.wait || st.lineup.length || paused || st.cameras.some(c => c.agreement != null);
      n.innerHTML = gameChip(warn ? 'warn' : 'ok', camChipLabel(st), n);
      return;
    }
    const dot = active ? 'ok' : paused ? 'warn' : '';
    const words = brief ? (phone.on() ? t('Phone cam') : account.guest ? t('Manual') : !connected ? t('Offline') : t('Manual')) : paused ? t('Paused') : full;
    n.innerHTML = n.dataset.act === 'cam-quick' ? gameChip(dot, words, n) : `<span class="dot ${dot}"></span>${words}`;
  });
  fit();  // the new wording can wrap onto another line
}

// ---------- voice ----------
// The device's own voice, or the app's built-in one where it has none (voice.js).
// Which of the device's voices to use is kept on this device, not with the
// other settings: another device won't have the same voices.
export const speech = createSpeech({
  onResult: alts => handleVoice(alts),
  onState: st => micState(st),
});
export const sfx = createSfx();
// Built-in neural caller pack manifests (loaded lazily from web/audio/caller/<id>/manifest.json).
const callerManifests = new Map();
function loadCallerManifests() {
  if (typeof fetch !== 'function' || typeof location === 'undefined' || !Array.isArray(CALLER_PACKS)) return;
  for (const p of CALLER_PACKS) {
    fetch(`audio/caller/${p.id}/manifest.json`, { cache: 'no-cache' })
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (Array.isArray(data?.files) && data.files.length) {
          callerManifests.set(p.id, new Set(data.files));
          if (screen === 'settings') renderSettings();
        }
      })
      .catch(() => {});
  }
}
whenIdle(loadCallerManifests);
// Banter and caller clips play through the voice's queue, so they never talk over each other;
// the crowd is turned down while anyone speaks.
export const voice = createVoice({
  chosen: store.get('voiceName', ''),
  onSpeaking: busy => { speech.setMuted(busy); sfx.duck(busy); },
  clips: { ready: u => sfx.clipReady(u), play: (u, o, e) => sfx.playLoaded(u, o, e) },
  caller: {
    manifest: id => callerManifests.get(id) ?? null,
    ready: urls => sfx.clipsReady(urls),
    play: (urls, opts, end) => sfx.playSequence(urls, opts, end),
  },
});
export const sfxOn = () => settings.sfx !== false;
export const atmosphereOn = () => settings.atmosphere !== false;
export const careerOpt = key => atmosphereOn() && settings.careerOpts?.[key] !== false;
export function say(text, opts) {
  if (settings.captions && text) showCaption(text);
  if (settings.voice) voice.say(text, opts);
}
export function sayBanter(text, opts = {}) {
  if (!sfxOn() || !careerOpt('banter') || !careerOpt('banterVoice')) return;
  // A clip is played when nobody is speaking, or the line is said by the device's voice if it won't load.
  voice?.sayBanter?.(text, opts.clipUrl ? { ...opts, gain: 0.95 } : opts);
}
// Once nobody has spoken for a moment (voice.js): when a Career opponent has something to say.
export const whenQuiet = (...args) => voice.whenQuiet(...args);
export const speakingNow = () => voice.speaking();
addEventListener('click', () => { voice?.unlock?.(); sfx?.unlock?.(); }, { capture: true, once: true });
addEventListener('pointerdown', () => sfx?.unlock?.(), { capture: true });
addEventListener('keydown', () => sfx?.unlock?.(), { capture: true });

// ---------- one screen, no scrolling ----------
// Temporary landing, recap and countdown controls share the last playing
// scale. A different viewport or a new scoreboard still needs a fresh fit.
const sportSizes = new WeakMap();
// Every view is laid out to fill the window. If one still doesn't fit (a small
// phone, six players of Cricket), it is shrunk until it does.
// Not the menu or the settings on a phone or a tablet, though: there the middle
// of the page scrolls instead (see STACKED and style.css), so nothing gets too
// small to read or to tap.
let sideRoom = '';  // the window the game's side was last scaled for
export function fit() {
  const side = $app.querySelector?.('.side');
  const shots = side?.querySelector?.('.sport-shots');
  const previous = side && sportSizes.get(side);
  const keepScale = shots?.hasAttribute('data-handoff') && previous &&
    previous.width === globalThis.innerWidth && previous.height === globalThis.innerHeight;
  // The card of a visit just over doesn't change the scale either, or the buttons would move under a finger.
  const room = `${globalThis.innerWidth}x${globalThis.innerHeight}`;
  const flashing = !!side?.closest?.('.game.flashing') && sideRoom === room;
  if (!flashing) sideRoom = room;
  for (const el of $app.querySelectorAll('.page, .side, .tvbar, .pick, .setup')) {
    if (el !== side || !(keepScale || flashing)) el.style.zoom = '';
  }
  const home = $app.querySelector?.('.home-body');
  const homeGrid = home && globalThis.getComputedStyle?.(home).overflowY !== 'auto';
  const els = homeGrid ? (home.querySelectorAll?.(':scope > .pick, :scope > .setup') ?? []) : $app.querySelectorAll('.page, .side, .tvbar');
  // a small screen's scoreboard scrolls instead of shrinking, so its buttons keep their 44px (style.css, T4.c1)
  const small = globalThis.matchMedia?.('(max-width: 600px), (max-height: 600px)').matches;
  // the Cameras page on a phone or tablet scrolls at full size too (style.css .cams-page, T20)
  const stacked = globalThis.matchMedia?.('(orientation: portrait), (max-width: 800px), (pointer: coarse)').matches;
  for (const el of els) {
    // Scrollable Play columns keep their full text size when house rules expand.
    if (homeGrid && globalThis.getComputedStyle?.(el).overflowY === 'auto') continue;
    if (el === side && keepScale) continue;
    if (small && el.matches?.('.side')) continue;
    if (stacked && el.matches?.('.cams-page')) continue;
    const spills = () => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
    for (let z = (Number(el.style.zoom) || 1) - 0.05; z >= 0.4 && spills(); z -= 0.05) el.style.zoom = z.toFixed(2);
  }
  if (shots && !keepScale) sportSizes.set(side, { width: globalThis.innerWidth, height: globalThis.innerHeight });
  else if (side && !shots) sportSizes.delete(side);
  fitTop();
  fitCam();
}
// The game's top bar: when the game's name or the camera chip would be cut short, or the last button
// would run off the edge, the chips give up their words and keep their pictures (style.css, .top.tight), so that the clock is always whole.
function fitTop() {
  for (const top of $app.querySelectorAll('.side > .top')) {
    top.classList?.remove('tight');
    const cut = [...top.querySelectorAll?.('.title b, .conn') ?? []].some(el => el.scrollWidth > el.clientWidth)
      || top.querySelector?.('.pg-find')?.clientWidth < 72;  // (the search for a match, with its time)
    if (cut || top.scrollWidth > top.clientWidth) top.classList.add('tight');
  }
}
// The camera picture in Settings: as big as the room left for it, in proportion.
function fitCam() {
  const img = document.querySelector('.camview img'), box = img?.closest('.camstage');
  if (!img?.naturalWidth) return;
  const k = Math.min(box.clientWidth / img.naturalWidth, box.clientHeight / img.naturalHeight);
  img.style.width = `${img.naturalWidth * k}px`;
  img.style.height = `${img.naturalHeight * k}px`;
}
addEventListener('resize', fit);
document.fonts?.addEventListener('loadingdone', fit);  // a theme's lettering arrives after the first paint

// ---------- addresses and the back button ----------
// Each screen has an address, so the browser's (or the phone's) back button
// goes back a screen instead of out of the app, and a reload stays put:
//   #/                 the menu
//   #/501/<match id>   one game: being played if it is the one in progress,
//                      otherwise its scoresheet. The first part only says what
//                      kind of game it is (an X01 game by its start score, the
//                      others by their id); the match id alone finds the game.
//   #/stats  #/cameras  #/settings  #/tournament
//   #/start            what the program on the cameras' computer opens: see begin()
// The detail of a screen (whose stats, how far a figure is opened up) is not
// in the address. It rides along in the browser's history entry instead (see
// place()), which is what back, forward and reload bring back.
export let depth = 0;  // how many history entries this screen is above the menu
const word = /^[\w-]+$/;
const routeName = (gameId, opts) => gameId === 'x01' ? String(opts?.start ?? 501) : gameId;
const gameUrl = (gameId, opts, id) => `#/${routeName(gameId, opts)}/${id}`;
// What is on screen now, as [what rides along, '', address] for the browser's history.
function place() {
  const at = { screen, depth };
  let url = '#/';
  if (screen === 'game') {
    if (match?.online?.roomId) { at.roomId = match.online.roomId; url = `#/online/room/${match.online.roomId}`; }
    else { at.id = match.id; url = gameUrl(match.gameId, match.opts, match.id); }
  }
  if (screen === 'online') {
    if (onlineView.joinCode) { at.joinCode = onlineView.joinCode; url = `#/online/join/${onlineView.joinCode}`; }
    else if (online.room?.id ?? onlineView.roomId) { at.roomId = online.room?.id ?? onlineView.roomId; url = `#/online/room/${at.roomId}`; }
    else url = '#/online';
  }
  if (screen === 'sheet') {
    Object.assign(at, { screen: 'game', id: sheet.id, name: sheet.name });
    url = sheet.m ? gameUrl(sheet.m.game, sheet.m.opts, sheet.id) : `#/${sheet.name}/${sheet.id}`;
  }
  if (screen === 'players') {
    Object.assign(at, { statsFor: statsView.player, statsGame: statsView.game, statsDarts: statsView.darts, statsBoard: statsView.board, statsTab: statsView.tab, drill: statsView.drill });
    // A scoresheet reached through the stats has the game's own address too.
    const top = statsView.drill.at(-1), m = top?.v === 'match' && statsData && deep(statsData).matches.find(m => m.id === top.id);
    url = m ? gameUrl(m.game, m.opts, m.id) : '#/stats';
  }
  if (screen === 'home') url = '#/play';
  if (screen === 'hub') url = challengeScore(location.hash) == null ? '#/' : location.hash;
  if (screen === 'settings') { Object.assign(at, { settingsTab: settingsView.tab, settingsOpen: settingsView.open, fromList: settingsView.fromList }); url = '#/settings'; }
  if (screen === 'cameras') url = '#/cameras';
  if (screen === 'accuracy') url = '#/accuracy';
  if (screen === 'tournament') { at.tourId = tourView.id; at.tourPast = tourView.past; url = '#/tournament'; }
  if (screen === 'tournament' && cupView.on) {
    at.cup = { view: cupView.view, id: cupView.id, code: cupView.code };
    url = cupView.view === 'join' ? `#/tournament/join/${cupView.code}` : `#/tournament/online${cupView.id ? `/${cupView.id}` : ''}`;
  }
  if (screen === 'tournament' && leagueView.on) {
    at.league = { view: leagueView.view, id: leagueView.id, code: leagueView.code };
    url = leagueView.view === 'join' ? `#/league/join/${leagueView.code}` : `#/league${leagueView.id ? `/${leagueView.id}` : ''}`;
  }
  if (screen === 'career') { at.careerPlayer = careerView.player; url = '#/career'; }
  if (screen === 'throw') url = '#/throw';
  if (screen === 'overlay') url = location.hash || '#/overlay';
  return [at, '', url];
}
// Note where the app is now: as a new history entry (push), or in place of the current one.
export function mark(push) {
  counted();  // a tab changed within the screen, say
  if (screen === 'landing') return;  // the welcome page has no address: the one asked for is kept for after signing in
  if (screen === 'welcome') return;  // nor has the desktop app's first screen: opened again, it asks again
  if (push) depth++;
  try { history[push ? 'pushState' : 'replaceState'](...place()); } catch { if (push) depth--; }  // refused: carry on without
}
// What an address on its own asks for.
function fromHash() {
  const clean = location.hash.slice(1).split('?')[0];
  const parts = clean.split('/').filter(Boolean);
  const [a, b] = parts;
  if (a === 'play' && !b) return { screen: 'home' };
  if (a === 'home' && !b) return { screen: 'home' };
  if (a === 'hub' && !b) return { screen: 'hub' };
  if (a === 'online') return parseOnlineHash(parts);
  if (a === 'overlay' && !b) return { screen: 'overlay' };
  if (a === 'stats' && !b) return { screen: 'players' };
  if (a === 'settings' && !b) return { screen: 'settings' };
  if (a === 'cameras' && !b) return { screen: 'cameras' };
  if (a === 'accuracy' && !b) return { screen: 'accuracy' };
  if (a === 'tournament' && !b) return { screen: 'tournament' };
  if (a === 'tournament' && b === 'online') return { screen: 'tournament', cup: { view: parts[2] ? 'one' : 'list', id: parts[2] ?? null } };
  if (a === 'tournament' && b === 'join' && /^[A-Za-z0-9]{6}$/.test(parts[2] ?? '')) return { screen: 'tournament', cup: { view: 'join', code: parts[2].toUpperCase() } };
  if (a === 'league' && b === 'join' && /^[A-Za-z0-9]{6}$/.test(parts[2] ?? '')) return { screen: 'tournament', league: { view: 'join', code: parts[2].toUpperCase() } };
  if (a === 'league') return { screen: 'tournament', league: { view: b && b !== 'join' ? 'one' : 'list', id: b && b !== 'join' ? b : null } };
  if (a === 'career' && !b) return { screen: 'career' };
  if (a === 'throw' && !b) return { screen: 'throw' };
  if (a === 'start' && !b) return { screen: 'start' };
  // the link the cameras' computer shows when pairing: Cameras with its code filled in
  if (a === 'pair' && pairCodeIn(location.hash)) { pairing.code = pairCodeIn(location.hash); keepPairCode(pairStore, pairing.code, Date.now()); return { screen: 'cameras' }; }
  if (word.test(a ?? '') && word.test(b ?? '')) return { screen: 'game', id: b, name: a };
  return { screen: 'hub' };
}
// Draw the screen a history entry (or an address) describes.
function show(at) {
  if (account.locked) return renderLanding();
  if (at.screen === 'game') {
    if (at.roomId) {
      if (match?.online?.roomId === at.roomId) { online.loadRoom(at.roomId).catch(() => {}); return renderGame(); }
      return openOnline({ roomId: at.roomId });
    }
    return match?.id === at.id ? renderGame() : renderSheet(at.id, at.name);
  }
  if (at.screen === 'online') return openOnline({ joinCode: at.joinCode ?? null, roomId: at.roomId ?? null, invalidCode: !!at.invalidCode });
  if (at.screen === 'players') {
    // (adding and editing players was once part of the stats: an entry from then finds them in the settings)
    if (at.editing || at.statsTab === 'edit') { settingsView.tab = 'players'; return renderSettings(true); }
    if ('statsFor' in at) { statsView.player = at.statsFor; statsView.game = at.statsGame; statsView.tab = at.statsTab; }
    statsView.darts = at.statsDarts ?? null;
    statsView.board = at.statsBoard ?? null;
    statsView.drill = (at.drill ?? []).map(level => ({ ...level }));
    return renderPlayers();
  }
  // (the cameras were once a tab of the settings: a history entry from then still finds them)
  if (at.screen === 'cameras' || (at.screen === 'settings' && at.settingsTab === 'cams')) return renderCameras();
  if (at.screen === 'accuracy') return renderAccuracy();
  if (at.screen === 'tournament' && at.cup && (cupsEnabled() || linkView(at.cup.view))) return openCups(at.cup);
  if (at.screen === 'tournament' && at.league && (onlineFeature('onlineLeagues') || linkView(at.league.view))) return openLeagues(at.league);
  if (at.screen === 'tournament') return openTournament(at.tourId ?? null, !!at.tourPast);
  if (at.screen === 'career') return careerEnabled() ? openCareer(at.careerPlayer ?? null) : renderHome();
  if (at.screen === 'throw') return throwEnabled() ? openThrow() : renderHome();
  if (at.screen === 'overlay') return renderOverlay();
  if (at.screen === 'settings') { settingsView.tab = at.settingsTab ?? settingsView.tab; settingsView.open = !!at.settingsOpen; settingsView.fromList = !!at.fromList; return renderSettings(); }
  if (at.screen === 'home') return renderHome();
  return renderHub();
}
// The app's own Menu and Back buttons take the same steps as the browser's.
export function goHome() {
  if (depth) return history.go(-depth);
  renderHub();
  mark();
}
function goBack() {
  if (depth) history.back(); else goHome();
}
addEventListener('popstate', e => {
  roster.removeArmed = roster.adding = roster.naming = false;
  roster.formError = '';
  roster.dartsForm = roster.dartsError = null;
  for (const close of [closeFirst, closeQuit, dropBull, closePlayerReport, closeBlock, closeSafety]) close();
  if (e.state?.screen) { depth = e.state.depth ?? 0; return withParts(e.state, show); }
  depth++;  // an address typed in by hand: a new entry with nothing riding along
  withParts(fromHash(), at => { show(at); mark(); });
});
// Starting up: carry on from the history entry if there is one (a reload).
// Opened afresh, the menu goes underneath whatever the address asks for, and
// with no address a game in progress is opened straight away.
// The program on the cameras' computer opens #/start: the cameras if none of
// them is lined up and ready to score, and otherwise as with no address.
// The first time, that program's owner is asked who they are and whether they
// have a camera (see "the first time the desktop app is opened"). Someone who
// has just signed up on the hosted site is asked about the camera too.
export function begin() {
  if (!pairing.code) pairing.code = keptPairCode(pairStore, Date.now());  // from a pair link before signing in
  // "Sign in" on the site's pages arrives as #signin: the sign-in page, for someone who would
  // otherwise be let straight in to play without an account.
  const tv = location.hash === '#/tv-login' && account.features.includes('tvLogin');
  if ((location.hash === '#signin' || tv) && account.guest && !account.locked) {
    if (!tv) try { history.replaceState(null, '', location.pathname + location.search); } catch { /* left as it is */ }
    account.ask();
    if (screen === 'opening') renderLanding();
    return;
  }
  if (account.locked) return renderLanding();
  newHere();
  // A guest with nobody on the list: "Guest" is there and picked, so the first game is one tap away.
  if (seatGuest({ account, players, setup, data, store, name: t('Guest') })) { loadPlayers(); saveSetup(); }
  // where they were going before they signed in (a friend's invite, a tournament's link): straight there, with no
  // question about cameras on the way. Only a name still owed comes first.
  const going = account.hosted && account.account && !nameDue() ? keptGoing(goStore, Date.now()) : null;
  if (going) {
    store.set('newcomer', null);
    dropGoing(goStore);
    if (going.screen === 'tvApproval' && account.features.includes('tvLogin')) return approveTv(going.scan);
    return open(going);
  }
  if (welcomeDue() || nameDue()) return renderWelcome();
  if (history.state?.screen) { depth = history.state.depth ?? 0; return withParts(history.state, show); }
  let want = fromHash();
  // a code kept from a pair link (signed in since, perhaps by a way that left the address): on to Cameras with it
  if (want.screen === 'hub' && account.hosted && pairing.code) want = { screen: 'cameras' };
  if (want.screen === 'cameras' && pairing.code) camScreen.guided = true;
  if (want.screen !== 'start') return open(want);
  beginDesktop();
}
async function beginDesktop() {
  // Has anyone played here, and has sharing been asked about? Wait for the answers, though not for long.
  await Promise.race([Promise.all([asked, data.sync(true)]).catch(() => {}), new Promise(done => setTimeout(done, 5000))]);
  if (account.locked) return renderLanding();
  if (!account.hosted && !players.length && !store.get('welcomed', null)) return renderWelcome();
  // Someone who said they have no camera is not sent to the cameras each time.
  if (store.get('welcomed', null)?.camera === false) return open({ screen: 'hub' });
  const ready = await camerasReady();
  camScreen.guided = !ready;
  open({ screen: ready ? 'hub' : 'cameras' });
}
const camerasReady = () => account.hosted ? Promise.resolve(true)
  : api('/status', 'GET', undefined, 3000).then(s => {
    if (s?.settings?.cast_app_id) cast.init(s.settings.cast_app_id);
    return camerasAligned(s);
  }, () => false);
export function open(want) {
  if (account.locked) return renderLanding();
  if ((want.screen === 'hub' || want.screen === 'home') && match && challengeScore(location.hash) == null) want = { screen: 'game', id: match.id };
  return withParts(want, at => {
    screen = 'hub';
    mark();
    if (at.screen === 'hub') return renderHub();
    show(at);
    mark(true);
  });
}
// Go to a place once the parts of the app it needs are here (gated.js): those that are switched on, and those
// the place itself or the saved match asks for. An address inside a part that can't be had gives the home screen.
function withParts(at, go) {
  const inOnline = at.screen === 'online' || !!at.cup || !!at.league || !!at.roomId || isOnlineMatch(match), parts = [];
  if (inOnline || featureOn('online')) parts.push('online');
  if (featureOn('career') || match?.opts?.career || Object.keys(settings.careers ?? {}).length) parts.push('career');
  const due = partsReady(parts);
  if (!due) return go(at);
  if (!$app.innerHTML) screen = 'opening';
  const from = screen;
  due.then(() => {
    if (account.locked) return renderLanding();
    if (screen !== from) return;  // gone somewhere else meanwhile (someone who has just signed up is asked their name)
    if (inOnline && !partHere('online')) return renderHub();
    go(at);
  });
}
// A part that came later (a switch turned on since the app was opened): the menus show it.
onPart(part => {
  if (part === 'online' && connected) {  // what the line asks for as it opens, had this been here
    if (bellShown()) online.loadInvites();
    loadLeagueNews();
    cupsNow();
    findConnected();
  }
  if (screen === 'hub') redraw(renderHub); else if (screen === 'home') redraw(renderHome); else if (screen === 'tournament') redraw(renderTournament);
});

export function icon(d) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}
// ---------- getting about ----------
// The app's four places (with online play and the throw analyser, when they are on), a tap away from every screen but
// the game itself (and the pages before the app: signing in, the desktop app's first questions).
// They are drawn twice, and style.css shows one: along the top beside the name
// on a computer, as a bar of tabs along the bottom on a phone or tablet.
const PLACES = [  // [where, its name, its name where room is short, its picture]
  ['hub', 'Home', 'Home', icon('<path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5.5v-6h-5v6H4a1 1 0 0 1-1-1z"/>')],
  ['home', 'Play', 'Play', icon('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>')],
  ['tournament', 'Tournaments', 'Cups', icon('<path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>')],
  ['players', 'Stats', 'Stats', icon('<path d="M5 20V10M12 20V4M19 20v-7"/>')],
];
let langAsked = null;  // the language picked last: one picked before it that arrives later is not put on
export function applyLang(nextId, { persist = true, render = true } = {}) {
  // Not fetched yet: this screen stays as it is until it is here (or can't be had: onLangLoaded draws it when it can).
  langAsked = nextId;
  const words = langReady(nextId);
  if (words) return words.then(() => { if (langAsked === nextId) putLang(nextId, { persist, render }); });
  putLang(nextId, { persist, render });
}
function putLang(nextId, { persist, render }) {
  const next = setLang(nextId);
  voice?.setLang?.(next);
  speech?.setLang?.(speechLangFor(next));
  // Clear a chosen voice if it doesn't speak the newly selected language so the
  // ranker automatically picks the best voice for that language.
  const chosenName = store.get('voiceName', '');
  if (chosenName) {
    const v = voice?.list?.().find(x => x.name === chosenName);
    if (v && !v.lang.toLowerCase().startsWith(next)) {
      store.set('voiceName', '');
      voice?.choose?.('');
    }
  }
  if (persist && settings.lang !== next) {
    settings.lang = next;
    saveSettings();
  }
  publishTv();
  if (render) drawInLang();
}
// The screen that is up, drawn again in the language in use.
function drawInLang() {
  if (screen === 'settings') return renderSettings();
  if (screen === 'welcome') return renderWelcome();
  if (screen === 'landing') return renderLanding();
  if (screen === 'hub') return renderHub();
  if (screen === 'home') return renderHome();
  if (screen === 'players') return renderPlayers();
  if (screen === 'cameras') return renderCameras();
  if (screen === 'game') return renderGame();
  if (screen === 'tournament') return renderTournament();
  if (screen === 'career') return renderCareer();
  if (screen === 'throw') return thrower?.drawThrow();
  if (screen === 'online') return renderOnline();
  if (screen === 'overlay') return renderOverlay();
}

const ONLINE_PLACE = ['online', 'Online', 'Online', icon('<circle cx="9" cy="8" r="3"/><path d="M3 19a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M15.5 14.5a5 5 0 0 1 5.5 4.5"/>')];
const BRAND_DART = '<svg class="brand-dart" viewBox="0 0 58 22" fill="none" stroke="var(--accent-ink, var(--accent, #f2d16b))" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 11h8M10 11l10-3h14l4 3-4 3H20z M38 11h18"/><path d="M2 11L7 4h6l-3 7 3 7H7z" fill="var(--accent-ink, var(--accent, #f2d16b))" fill-opacity=".35"/></svg>';
const GEAR_ICO = icon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/>');
const THROW_PLACE = ['throw', 'Throw analyser', 'Throw', icon('<circle cx="6.5" cy="5" r="2.5"/><path d="M3.5 21l3-5.5v-5l6 2.5L15 7.5M6.5 15.5L10 21M18 6l4-1"/>')];
const navPlaces = () => [PLACES[0], PLACES[1], ...(onlineEnabled() ? [ONLINE_PLACE] : []), ...PLACES.slice(2), ...(throwEnabled() ? [THROW_PLACE] : [])];
const nav = (on, where) => `<nav class="nav ${where}" aria-label="Darts S.A.M">${navPlaces().map(([id, name, short, pic]) =>
  `<button class="${id === on ? 'on' : ''}" data-nav="${id}"${id === on ? ' aria-current="page"' : ''}>${pic}<span class="long">${t(name)}</span><span class="short">${t(onlineEnabled() || throwEnabled() ? short : name)}</span></button>`).join('')}</nav>`;
const userMono = () => {
  const n = account.account?.name || players[0]?.name || 'S';
  const parts = String(n).trim().split(/\s+/).filter(Boolean);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : (parts[0]?.slice(0, 2) || 'S').toUpperCase();
};
const sideNav = on => `<aside class="side-nav" aria-label="Darts S.A.M">
  <button class="side-brand" data-nav="hub" aria-label="${esc(t('Darts S.A.M Home'))}"><span class="brand-name"><span class="brand-text-full">Darts S.A.M</span>${BRAND_DART}</span></button>
  <div class="side-links">${navPlaces().map(([id, name, short, pic]) =>
    `<button class="side-item ${id === on ? 'on' : ''}" data-nav="${id}"${id === on ? ' aria-current="page"' : ''}>${pic}<span class="desk-lbl">${t(name)}</span><span class="tab-lbl">${t(name)}</span></button>`).join('')}</div>
  <div class="side-foot">
    ${bellHtml(true)}
    <button class="side-util cams conn shell-cam ${on === 'cameras' ? 'on' : ''}" data-nav="cameras"${on === 'cameras' ? ' aria-current="page"' : ''} aria-label="${esc(t('Cameras'))}">
      <span class="side-util-left"><span class="cam-pip" aria-hidden="true"></span><span class="desk-only cam-d">${t('Cameras')}</span><span class="tab-only cam-m">${t('Cams')}</span></span>
      <span class="desk-only" aria-hidden="true">›</span>
    </button>
    ${castButtonHtml()}
    <button class="side-util ${on === 'settings' ? 'on' : ''}" data-nav="settings"${on === 'settings' ? ' aria-current="page"' : ''} aria-label="${esc(t('Settings'))}">
      <span class="side-util-left">${GEAR_ICO}<span>${t('Settings')}</span></span>
    </button>
    ${account.guest ? `<button class="side-util guest-in" data-act="guest-signin"><span class="side-util-left"><span>${t('Sign in')}</span></span></button>` : ''}
  </div>
</aside>`;
// The top and the bottom of a screen: `on` is the place it belongs to.
// The bell: invites that can still be answered (hosted + inviteBell), plus board rotation reminders.
const onlineBellShown = () => onlineFeature('inviteBell') && !!account.hosted && !!account.account;
const wearBellCount = () => (wallBoardWear()?.summary?.due ? 1 : 0);
const bellShown = () => onlineBellShown() || wearBellCount() > 0;
const bellCount = () => (onlineBellShown() ? online.invites.filter(i => !i.gone).length + leagueNews().length + cupNews().length : 0) + wearBellCount();
const bellBadge = n => n ? `<span class="online-tab-badge" aria-hidden="true">${n > 9 ? '9+' : n}</span>` : '';
const BELL_ICO = icon('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>');
function bellHtml(side) {
  if (!bellShown()) return '';
  const n = bellCount(), onlineOn = onlineBellShown();
  const lbl = onlineOn ? t('Invites ({n})', { n }) : t('Notifications ({n})', { n });
  const text = onlineOn ? t('Invites') : t('Notifications');
  return `<button class="${side ? 'side-util' : 'shell-icon-btn'} bell-btn" data-act="online-bell" aria-label="${esc(lbl)}">${
    side ? `<span class="side-util-left">${BELL_ICO}<span>${text}</span></span>` : BELL_ICO}${bellBadge(n)}</button>`;
}
// Only the count changes: the screen is not drawn again for it.
export function refreshBell() {
  const n = bellCount(), onlineOn = onlineBellShown();
  const lbl = onlineOn ? t('Invites ({n})', { n }) : t('Notifications ({n})', { n });
  for (const el of $app.querySelectorAll?.('.bell-btn') ?? []) {
    el.setAttribute('aria-label', lbl);
    el.querySelector('.online-tab-badge')?.remove();
    el.insertAdjacentHTML('beforeend', bellBadge(n));
  }
}
export function openWallBoard() {
  const wall = boards.find(o => o.down == null && !o.retired);
  openBoardCard(wall?.id ?? null);
  openSection('players');
  mark(true);
}
export const pageHead = on => `${sideNav(on)}<header class="row head">
  <button class="brand-btn" data-nav="hub" aria-label="${esc(t('Darts S.A.M Home'))}"><span class="brand-name">Darts S.A.M${BRAND_DART}</span></button>
  <span class="spacer"></span>
  <div class="top-actions">
    <button class="cam-chip conn shell-cam ${on === 'cameras' ? 'on' : ''}" data-nav="cameras"${on === 'cameras' ? ' aria-current="page"' : ''} aria-label="${esc(t('Cameras'))}"><span class="cam-pip" aria-hidden="true"></span><span class="chip-ico">${CAM_ICO}</span><span class="cam-m">${t('Cams')}</span></button>
    ${bellHtml(false)}
    ${castButtonHtml()}
    <button class="shell-icon-btn ${on === 'settings' ? 'on' : ''}" data-nav="settings"${on === 'settings' ? ' aria-current="page"' : ''} aria-label="${esc(t('Settings'))}">${GEAR_ICO}</button>
    ${account.guest ? `<button class="primary guest-in" data-act="guest-signin">${t('Sign in')}</button>` : ''}
  </div>
</header>${findLine(on)}`;
export const pageFoot = on => nav(on, 'foot');
// One place to another.
function goTo(place) {
  if (place === 'hub') return goHome();
  menu.rulesOpen = false;
  const deep = screen === 'hub' || screen === 'home' || screen === 'sheet' || (screen === 'players' && statsView.drill.length > 0)
    || (screen === 'game' && place === 'cameras');  // Back from there returns to the game
  if (place === 'home') { menu.gameGroup = null; renderHome(); return mark(deep); }
  if (place === 'tournament') { openTournament(); return mark(deep); }
  if (place === 'online') openOnline();
  if (place === 'players') { statsView.drill = []; renderPlayers(); }
  if (place === 'throw') openThrow();
  if (place === 'cameras') { camScreen.adding = false; camScreen.step = camScreen.note = ''; renderCameras(); }
  if (place === 'settings') { settingsView.open = settingsView.fromList = false; renderSettings(); }
  mark(deep);
}

// ---------- landmarks ----------
// Each screen is one main landmark with one H1. #app is the landmark, except where a screen draws its own
// <main> (the welcome page); a screen with no title in sight gets one that only a screen reader hears.
const SCREEN_NAMES = { hub: 'Home', home: 'Play', settings: 'Settings', cameras: 'Cameras', players: 'Stats', tournament: 'Tournaments', online: 'Online', accuracy: 'Accuracy test', bull: 'Who throws first?' };
function landmarks() {
  if ($app.querySelector('main')) $app.removeAttribute('role'); else $app.setAttribute('role', 'main');
  const stabs = $app.querySelector?.('.stabs');
  if (stabs && !stabs.getAttribute?.('role')) {
    stabs.setAttribute('role', 'tablist');
    for (const btn of stabs.querySelectorAll('button')) {
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(btn.classList.contains('on')));
    }
  }
  if ($app.querySelector('h1')) return;
  const name = screen === 'game' ? gameById(match?.gameId)?.name : SCREEN_NAMES[screen];
  const h1 = `<h1 class="sr-only">${esc(name ? t(name) : 'Darts S.A.M')}</h1>`;
  const head = $app.querySelector('.page > header.head');  // after the menus: whoever is put on it (focus.js) goes on to what the screen has
  if (head?.insertAdjacentHTML) head.insertAdjacentHTML('afterend', h1); else $app.insertAdjacentHTML('afterbegin', h1);
}
if (globalThis.MutationObserver) {
  new MutationObserver(landmarks).observe($app, { childList: true });
  keepFocusIn($app, () => [screen, $app.querySelector('[data-view]')?.dataset.view]);  // (after the heading above is there)
}

// Preserve keyboard focus across full screen re-renders (Settings switches, radios, tabs, accordions).
const FOCUS_ATTRS = ['data-stab', 'data-hometab', 'data-tab', 'data-sopen', 'data-lang', 'data-theme', 'data-flag', 'data-set', 'data-ring', 'data-bed'];
const SWITCH_ATTRS = [
  'data-sfx', 'data-atmosphere', 'data-checkouts', 'data-checkouthighlight', 'data-achievements', 'data-photos',
  'data-advanceafterthree', 'data-visitflash', 'data-flashhold', 'data-simple', 'data-flight', 'data-botpullwait', 'data-voice',
  'data-visit-video', 'data-tvpip', 'data-eachdart', 'data-captions', 'data-learn501',
];
const ACT_ATTRS = ['data-game', 'data-dir', 'data-val', 'data-tier', 'data-step', 'data-name', 'data-seat', 'data-entry'];
const cssEsc = v => String(v).replace(/["\\]/g, '\\$&');
export function focusSelectorFor(el) {
  if (!el) return null;
  if (typeof el.getAttribute === 'function') {
    for (const attr of FOCUS_ATTRS) {
      const v = el.getAttribute(attr);
      if (v != null) return `[${attr}="${cssEsc(v)}"]`;
    }
    for (const attr of SWITCH_ATTRS) {
      if (el.hasAttribute(attr)) return `[${attr}]`;
    }
    const act = el.getAttribute('data-act');
    if (act != null) {
      const id = el.getAttribute('data-id');
      if (id != null) return `[data-act="${cssEsc(act)}"][data-id="${cssEsc(id)}"]`;
      const ctab = el.getAttribute('data-ctab');
      if (ctab != null) return `[data-act="${cssEsc(act)}"][data-ctab="${cssEsc(ctab)}"]`;
      const key = el.getAttribute('data-key');
      let sel = `[data-act="${cssEsc(act)}"]`;
      if (key != null) sel += `[data-key="${cssEsc(key)}"]`;
      for (const attr of ACT_ATTRS) {  // several buttons share the act (or the key) and differ in these
        const v = el.getAttribute(attr);
        if (v != null) sel += `[${attr}="${cssEsc(v)}"]`;
      }
      return sel;
    }
    const id = el.getAttribute('id');
    return id ? `#${cssEsc(id)}` : null;
  }
  const d = el.dataset;
  if (!d) return el.id ? `#${cssEsc(el.id)}` : null;
  for (const k of ['stab', 'hometab', 'tab', 'sopen', 'lang', 'theme', 'flag', 'set']) {
    if (d[k] !== undefined) return `[data-${k}="${cssEsc(d[k])}"]`;
  }
  if (d.visitVideo !== undefined) return '[data-visit-video]';
  for (const attr of SWITCH_ATTRS) {
    const prop = attr.slice(5);
    if (d[prop] !== undefined) return `[${attr}]`;
  }
  if (d.act !== undefined) {
    if (d.id !== undefined) return `[data-act="${cssEsc(d.act)}"][data-id="${cssEsc(d.id)}"]`;
    if (d.ctab !== undefined) return `[data-act="${cssEsc(d.act)}"][data-ctab="${cssEsc(d.ctab)}"]`;
    if (d.key !== undefined) return `[data-act="${cssEsc(d.act)}"][data-key="${cssEsc(d.key)}"]`;
    return `[data-act="${cssEsc(d.act)}"]`;
  }
  return el.id ? `#${cssEsc(el.id)}` : null;
}
export function keepFocus(renderFn, selector = focusSelectorFor(document.activeElement)) {
  const res = renderFn();
  if (selector) $app.querySelector(selector)?.focus?.({ preventScroll: true });
  return res;
}

export function addToLineup(id) {
  if (!teamSetup(setup)) {
    delete setup.teamPositions;
    setup.players.push(id);
    return;
  }
  const slots = teamSlots(setup);
  const at = menu.teamSlot != null && slots[menu.teamSlot] == null ? menu.teamSlot : slots.indexOf(null);
  if (at >= 0) {
    slots[at] = id;
    setTeamSlots(setup, slots);
  }
  menu.teamSlot = null;
}

function arrangeTeam(from, to) {
  const slots = teamSlots(setup);
  if (from === to) menu.teamSlot = null;
  else if (from == null || (slots[from] == null && slots[to] == null)) menu.teamSlot = to;
  else {
    [slots[from], slots[to]] = [slots[to], slots[from]];
    setTeamSlots(setup, slots);
    menu.teamSlot = null;
    saveSetup();
  }
  keepFocus(renderHome, `[data-team-slot="${to}"]`);
}

// Pointer capture keeps touch and mouse drags on the same path. Short taps
// and keyboard activation go through the regular click handler below.
$app.addEventListener('pointerdown', e => {
  const grip = e.target.closest('.team-grip');
  if (!grip || !e.isPrimary || e.button !== 0) return;
  grip.setPointerCapture(e.pointerId);
  let ghost, target;
  const move = ev => {
    if (ev.pointerId !== e.pointerId) return;
    if (!ghost) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 7) return;
      ghost = document.createElement('div');
      ghost.className = 'seat-ghost';
      ghost.textContent = grip.querySelector('b').textContent;
      document.body.appendChild(ghost);
    }
    ghost.style.transform = `translate(${ev.clientX + 8}px, ${ev.clientY + 8}px)`;
    target?.classList.remove('drop-here');
    target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.team-slot');
    target?.classList.add('drop-here');
  };
  const end = ev => {
    if (ev.pointerId !== e.pointerId) return;
    grip.removeEventListener('pointermove', move);
    grip.removeEventListener('pointerup', end);
    grip.removeEventListener('lostpointercapture', end);
    if (!ghost) return;
    ghost.remove();
    target?.classList.remove('drop-here');
    if (ev.type !== 'pointerup') return;
    // Suppress the click following a drag released outside a slot.
    const stop = click => click.stopPropagation();
    grip.addEventListener('click', stop, { once: true });
    setTimeout(() => grip.removeEventListener('click', stop), 0);
    if (target) arrangeTeam(+grip.dataset.teamSlot, +target.dataset.position);
  };
  grip.addEventListener('pointermove', move);
  grip.addEventListener('pointerup', end);
  grip.addEventListener('lostpointercapture', end);
});

// ---------- events ----------
$app.addEventListener('click', e => {
  const camview = e.target.closest('.camview');
  if (camview && e.target.tagName === 'IMG') return calibTap(+camview.dataset.cam, e.target, e);
  // tiles and lines can be tapped too, and so can the tournament's bracket and its matches
  const b = e.target.closest('button, a[data-act], .cam-sheet-back[data-act], .chat-sheet-back[data-act], .chat-sheet[data-act], .game-rules-back[data-act], .bracket [data-act], .bracket[data-act], [data-drill], [data-sort], [data-sheet], [data-gear], [data-onboard], [data-slip]');
  if (!b) return;
  if (b.tagName === 'A') e.preventDefault();  // a link that does something on this page instead (see siteHead)
  if (overFresh() && b.closest('.game.phone')) return;
  const d = b.dataset;
  if (d.act !== 'remove') roster.removeArmed = false;
  if (d.act !== 'addplayer' && d.act !== 'rename' && d.act !== 'remove') roster.formError = '';
  if (!/darts$/.test(d.act ?? '')) roster.dartsError = null;
  if (d.act !== 'addplayer') roster.adding = d.act === 'newplayer';
  if (d.act !== 'guest-name-save') roster.naming = d.act === 'guest-name';
  if (d.act?.startsWith('online-chat') || d.act?.startsWith('online-rtc')) {
    return screen === 'game' ? onlineGameAct(d.act, d) : onlineAct(d.act, d);
  }
  if (d.act?.startsWith('online-edit') || d.act?.startsWith('online-correct') || d.act?.startsWith('online-react') || d.act?.startsWith('online-rematch') || d.act?.startsWith('online-dart-')) {
    return onlineGameAct(d.act, d);
  }
  if (d.act?.startsWith('local-edit') || d.act === 'local-fix-open' || d.act === 'bounce-miss' || d.act === 'bounce-ignore') {
    return localGameAct(d.act, d);
  }
  if (d.act?.startsWith('match-del-')) {
    return deleteMatchAct(d.act, d.id);
  }
  if (d.act === 'replay-video' || d.act === 'save-checkout') closeViewSheet($app);  // (on a phone they are among the Options)
  if (d.hub) {
    return hubAct(d.hub, d, {
      confirmNewGame,
      startMatch,
      openSheet: (id, g) => { renderSheet(id, g); mark(true); },
      goPlay: () => { menu.gameGroup = null; renderHome(); mark(true); },
    });
  }
  if (d.act === 'online-bell') return onlineBellShown() ? openInvites(b) : openWearNotice(b, openWallBoard);
  if (d.act === 'online-report') return openPlayerReport(b);
  if (d.act === 'online-block') return openBlock(b);
  if (d.act === 'online-safety') return openSafety(b);
  if (d.act === 'online-rules-agree') return agreeRules();
  if (d.act?.startsWith('online-')) return onlineAct(d.act, d);
  if (d.act?.startsWith('find-')) return findAct(d.act, b);
  if (d.hometab) {
    if (switchHomeTab(d.hometab)) saveSetup();
    return keepFocus(renderHome, focusSelectorFor(b));
  }
  if (d.gamegroup) {
    menu.gameGroup = d.gamegroup === 'world-of-sports' ? d.gamegroup : null;
    menu.rulesOpen = false;
    return renderHome();
  }
  if (d.groupback !== undefined) {
    menu.gameGroup = null;
    return renderHome();
  }
  if (d.act === 'homedetails') {
    menu.detailsOpen = !menu.detailsOpen;
    return renderHome();
  }
  if (d.game) {
    // chosen: on to the next step, or to the players when nobody is down to play
    const g = gameById(d.game);
    const tab = tabOfGame(g);
    menu.teamSlot = null;
    if (!multiBots({ ...setup, gameId: d.game })) setup.players = setup.players.filter(id => !isBotSeat(id));
    selectSetupGame(setup, d.game);
    menu.sportPicked = g.collection === 'world-of-sports';
    menu.houseGame = null;
    menu.gameGroup = g.collection ?? null;
    setup.lastGame = { ...setup.lastGame, [tab]: d.game };
    menu.tab = tab;
    menu.optHelp = null;  // the "?" that was open belonged to the last game's options
    menu.step = g.options.length ? 'options' : seats().length ? null : 'players';
    menu.stepMoved = true;
    saveSetup();
    return renderHome();
  }
  if (d.act === 'reset-sport' || d.act === 'house-rules') {
    const game = gameById(setup.gameId);
    if (!game.options.some(o => o.house) && !(game.id === 'aussie-rules' && teamSetup(setup))) return;
    menu.optHelp = null;
    if (d.act === 'reset-sport') {
      for (const option of game.options) setup.opts[option.key] = option.default;
      if (game.id === 'golf') setup.balancedAmbrose = false;
      if (teamSetup(setup) && setup.teamModes) delete setup.teamModes[game.id];
      menu.houseGame = null;
      saveSetup();
    } else {
      menu.houseGame = menu.houseGame === game.id ? null : game.id;
    }
    renderHome();
    return $app.querySelector(`[data-act="${d.act}"]`)?.focus({ preventScroll: true });
  }
  if (d.act === 'rules') {
    menu.rulesOpen = menu.rulesMoved = !menu.rulesOpen;
    if (menu.rulesOpen) { if (menu.rules && !(menu.rules instanceof Promise) && !Object.keys(menu.rules).length) menu.rules = null; loadRules(); }
    return renderHome();
  }
  if (d.opthelp) {
    menu.optHelp = menu.optHelp === d.opthelp ? null : d.opthelp;
    renderHome();
    return $app.querySelector(`[data-opthelp="${d.opthelp}"]`)?.focus({ preventScroll: true });  // (drawn again: the keyboard stays on it)
  }
  if (d.botseatlevel && d.step) {
    const changed = stepBotSeat(d.botseatlevel, +d.step);
    if (changed && changed !== d.botseatlevel) { saveSetup(); renderHome(); }
    return;
  }
  if (d.ambroseBalance != null && teamSetup(setup) && setup.gameId === 'golf' && setup.teamModes?.golf === 'ambrose') {
    setup.balancedAmbrose = d.ambroseBalance === 'true';
    saveSetup();
    return renderHome();
  }
  if (d.teamMode && teamSetup(setup) && teamModes(setup.gameId).some(([v]) => v === d.teamMode)) {
    setup.teamModes = { ...setup.teamModes, [setup.gameId]: d.teamMode };
    saveSetup();
    return renderHome();
  }
  if (d.format && supportsTeams(setup.gameId)) {
    menu.teamSlot = null;
    if (d.format !== 'teams' || !setup.doubles) delete setup.teamPositions;
    setup.doubles = d.format === 'teams';
    if (!setup.doubles && !multiBots(setup)) {
      const bot = setup.players.find(isBotSeat);
      setup.players = setup.players.filter(id => !isBotSeat(id));
      if (bot && setup.players.length === 1) setup.players.push(BOT);
    }
    saveSetup();
    return renderHome();
  }
  if (teamSetup(setup) && d.teamSlot != null) return arrangeTeam(menu.teamSlot, +d.teamSlot);
  if (teamSetup(setup) && d.act === 'fill-team') {
    if (seats().length && seats().length < 4) {
      while (setup.players.length < 4) addToLineup(makeBotSeat(botAt().level));
      saveSetup();
    }
    return renderHome();
  }
  if (teamSetup(setup) && setup.players.length === 4 && d.act === 'shuffle-teams') {
    menu.teamSlot = null;
    const i = 2 + Math.floor(Math.random() * 2);
    [setup.players[1], setup.players[i]] = [setup.players[i], setup.players[1]];
    saveSetup();
    return renderHome();
  }
  if (d.act === 'addbot') {
    if (multiBots(setup) && seats().length < (teamSetup(setup) ? 4 : MAX_PLAYERS)) {
      addToLineup(makeBotSeat(botAt().level));
      saveSetup();
      renderHome();
    }
    return;
  }
  if (d.step && !d.opt) { menu.step = menu.step === d.step ? null : d.step; menu.stepMoved = true; return renderHome(); }
  if (d.step) {
    const o = gameById(setup.gameId).options.find(o => o.key === d.opt);
    setup.opts[d.opt] = Math.min(o.max, Math.max(o.min, setup.opts[d.opt] + +d.step));
    saveSetup();
    return renderHome();
  }
  if (d.opt) {
    const value = JSON.parse(d.val);
    setup.opts[d.opt] = value;
    Object.assign(setup.opts, gameById(setup.gameId).presetFor?.(d.opt, value));
    saveSetup();
    return renderHome();
  }
  if (d.usedarts) { setup.darts = { ...setup.darts, [d.usedarts]: d.set }; saveSetup(); return renderHome(); }
  if (d.gear !== undefined) { statsView.darts = d.gear || null; statsView.drill = []; statsView.tab = 'stats'; renderPlayers(); return mark(); }
  if (d.onboard !== undefined) { statsView.board = d.onboard || null; statsView.drill = []; statsView.tab = 'stats'; renderPlayers(); return mark(); }
  if (d.pick) {
    const id = isBotSeat(d.pick) ? d.pick : +d.pick, at = setup.players.indexOf(id);
    if (at >= 0 && at < 4 && teamSetup(setup) && setup.players.length <= 4) {
      const slots = teamSlots(setup);
      slots[slots.indexOf(id)] = null;
      setTeamSlots(setup, slots);
      menu.teamSlot = null;
    } else if (at >= 0) {
      delete setup.teamPositions;
      setup.players.splice(at, 1);
    } else if (seats().length < (teamSetup(setup) ? 4 : MAX_PLAYERS)) addToLineup(id);
    saveSetup();
    renderHome();
    // the Bot level row is drawn just under the chips: on a tablet the menu scrolls, so bring it into view
    if (id === BOT && at < 0) document.querySelector?.('.botrow')?.scrollIntoView?.({ block: 'nearest' });
    return;
  }
  // Going somewhere new adds a history entry (mark(true)); changing what a
  // screen shows only updates the entry it has.
  if (d.sheet) { renderSheet(d.sheet); return mark(true); }
  if (d.tab) { statsView.tab = d.tab; keepFocus(drawPlayers, focusSelectorFor(b)); return mark(); }
  if (d.heatmode) { settings.heatMode = d.heatmode; saveSettings(); return drawPlayers(); }
  if (d.aimrange) { statsView.aimRange = d.aimrange; return drawPlayers(); }
  if (d.trend) { statsView.trendBy = d.trend; drawPlayers(); return; }
  if (d.slip !== undefined) return slipTapped();
  if (d.drill) { statsView.drill.push(JSON.parse(d.drill)); drawPlayers(); return mark(true); }
  if (d.sort) {
    const top = statsView.drill.at(-1);
    top.desc = top.by === d.sort ? !top.desc : true;
    top.by = d.sort;
    drawPlayers();
    return mark();
  }
  if (d.nav) return goTo(d.nav);
  if (d.stab) { settingsView.tab = d.stab; keepFocus(renderSettings, focusSelectorFor(b)); return mark(); }
  if (d.sopen) {
    const sel = focusSelectorFor(b);
    const prev = document.activeElement;
    openSection(d.sopen);
    if (document.activeElement === prev || !document.activeElement || document.activeElement === document.body) {
      $app.querySelector(sel)?.focus?.({ preventScroll: true });
    }
    return;
  }
  if (d.camremove) return changeCameras('/cameras/remove', { name: d.camremove });
  if (d.camoff) return changeCameras('/cameras/enabled', { name: d.camoff, on: false });
  if (d.camon) return changeCameras('/cameras/enabled', { name: d.camon, on: true });
  if (d.showcam) { camScreen.shown = +d.showcam; camScreen.one = true; camScreen.adding = false; camScreen.calib = {}; camScreen.calibSel = null; camScreen.autoCal = null; camScreen.calibNote = camScreen.note = ''; camScreen.calibFailed = false; return renderCameras(); }
  if (d.key && !d.act) {  // the number pad's (a switch may have a key as well, beside its act)
    if (d.key !== 'cancel') return padKey(d.key);
    numPad.ask = null; numPad.value = '';
    return renderGame();
  }
  if (d.quick !== undefined) return padQuick(+d.quick);
  if (d.ring) return keepFocus(() => gridRing(+d.ring), focusSelectorFor(b));
  if (d.bed) return keepFocus(() => gridDart(+d.bed), focusSelectorFor(b));
  if (d.fin) return padCommit(numPad.ask.total, +d.fin);
  if (d.lang) {
    const heard = () => { say(t('One hundred and eighty')); mark(); };
    const words = keepFocus(() => applyLang(d.lang), focusSelectorFor(b));
    if (words) words.then(heard); else heard();
    return;
  }
  if (d.resetAccent !== undefined) {
    delete settings.midnightHue;
    delete settings.midnightVibrance;
    document.getElementById('midnight-hue').value = globalThis.midnight.position();
    document.getElementById('midnight-vibrance').value = globalThis.midnight.level();
    previewMidnight();
    saveSettings();
    return applyTheme();
  }
  if (d.theme) {
    settings.theme = d.theme;
    saveSettings();
    applyTheme();
    keepFocus(renderSettings, focusSelectorFor(b));
    if (d.theme === 'dark-blue') document.querySelector('.midnight-picker')?.scrollIntoView?.({ block: 'nearest' });
    return mark();
  }
  if (d.wtheme) { settings.theme = d.wtheme; saveSettings(); applyTheme(); return renderWelcome(); }
  if (d.sfx) {
    settings.sfx = d.sfx === 'on';
    saveSettings();
    if (settings.sfx) sfx.ton(180); else sfx.ambienceStop();
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.atmosphere) {
    settings.atmosphere = d.atmosphere === 'on';
    saveSettings();
    if (!settings.atmosphere) sfx.ambienceStop();
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.checkouts) { settings.checkouts = d.checkouts === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.checkouthighlight) { settings.checkoutHighlight = d.checkouthighlight === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.captions) { settings.captions = d.captions === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.learn501) { settings.learn501 = d.learn501 === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.achievements) { settings.achievements = d.achievements === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.photos) { settings.photos = d.photos === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.advanceafterthree) { settings.advanceAfterThree = d.advanceafterthree === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.visitflash) { settings.visitFlash = d.visitflash === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.flashhold) { settings.flashHold = d.flashhold === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.simple) { settings.simple = d.simple === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.flight) { settings.flight = d.flight === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.botpullwait) { settings.botPullWait = d.botpullwait === 'on'; saveSettings(); return keepFocus(renderSettings, focusSelectorFor(b)); }
  if (d.autostart) return setAutoStart(d.autostart === 'on');
  if (d.autolowacc) return setAutoLowAcc(d.autolowacc === 'on');
  if (d.botlevel) { setup.bot = botLevel(botAt().level + +d.botlevel).level; setup.botAuto = false; saveSetup(); return renderHome(); }
  if (d.act === 'botsuggest') { setup.botAuto = true; followSuggestion(); saveSetup(); return renderHome(); }
  if (d.act === 'voicetest') return voice.say(t('One hundred and eighty'));  // the chosen voice, Sound on or off
  if (d.voice) {
    settings.voice = d.voice === 'on';
    saveSettings();
    say(t('One hundred and eighty'));  // so the voice can be heard, and checked, from here
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.visitVideo) {
    settings.visitVideo = d.visitVideo === 'on';
    saveSettings();
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.tvpip) {
    settings.tvPip = d.tvpip === 'on';
    saveSettings();
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.eachdart) {
    settings.eachDart = d.eachdart === 'on';
    saveSettings();
    say(settings.eachDart ? t('Treble 20. Treble 20. Treble 20. One hundred and eighty') : t('One hundred and eighty'));
    return keepFocus(renderSettings, focusSelectorFor(b));
  }
  if (d.camctrlReset !== undefined) return resetCameraControls(+d.camctrlReset);
  if (d.calibPt !== undefined) return selectCalibPoint(camScreen.shown, +d.calibPt);
  if (d.calibNudge !== undefined) {
    const [dx, dy] = d.calibNudge.split(',').map(Number);
    return nudgeCalibPoint(camScreen.shown, dx, dy);
  }
  if (d.calib) {
    if (camScreen.calib[d.calib]) delete camScreen.calib[d.calib]; else camScreen.calib[d.calib] = [];
    camScreen.calibSel = null; camScreen.autoCal = null; camScreen.calibNote = ''; camScreen.calibFailed = false;
    return renderCameras();
  }
  if (d.autocal) {
    const id = +d.autocal;
    delete camScreen.calib[id];
    camScreen.calibSel = null;
    if (camScreen.autoCal === id) { camScreen.autoCal = null; return renderCameras(); }
    camScreen.shown = id;
    // A tap on its 20 first, on the picture large, even for a camera lined up before: found
    // without one, the old line-up says where the 20 is, and a wrong one would never come right.
    // (Finding the board on all, and as the app opens, go by the old line-up.)
    camScreen.one = true;
    camScreen.number = 20;  // "another number" is for one camera that can't see the 20, not the next
    camScreen.autoCal = id; camScreen.calibNote = ''; camScreen.calibFailed = false;
    return renderCameras();
  }
  switch (d.act) {
    case 'cam-omni':
      camScreen.step = 'omni'; camScreen.note = '';
      return renderCameras();
    case 'omni-connect': case 'omni-find': case 'omni-start': case 'omni-stop':
      return omniControl(d.act.slice(5), api);
    case 'omni-disconnect':
      return omniControl('disconnect', api).then(ok => {
        if (ok && screen === 'cameras') { camScreen.step = ''; return renderCameras(); }
      });
    case 'warmup-toggle':
      settings.warmupDarts = !settings.warmupDarts;
      saveSettings();
      renderHome();
      return $app.querySelector('[data-act="warmup-toggle"]')?.focus({ preventScroll: true });
    case 'addplayer': return addPlayer();
    case 'guest-name': return renderHome();
    case 'guest-name-save': return nameGuest();
    case 'newplayer':
      if (screen !== 'settings') { menu.step = 'players'; return renderHome(); }
      roster.open = roster.dartsForm = null;
      renderSettings();
      return document.getElementById('newplayer')?.focus();
    case 'openplayer': roster.open = roster.open === +d.id ? null : +d.id; roster.dartsForm = null; return keepFocus(renderSettings, focusSelectorFor(b));
    case 'editdarts': roster.dartsForm = d.id; roster.dartsError = null; renderSettings(); return document.getElementById('dname')?.focus();
    case 'newdarts': roster.dartsForm = 'new'; roster.dartsError = null; renderSettings(); return document.getElementById('dname')?.focus();
    case 'closedarts': roster.dartsForm = roster.dartsError = null; return keepFocus(renderSettings, '[data-act="newdarts"]');
    case 'rename': return renamePlayer(+d.id);
    case 'remove': return removePlayer(+d.id);
    // To the players' cards: with one player down to play theirs is open, and with nobody to list, the box for a name.
    case 'manageplayers':
      settingsView.tab = 'players';
      roster.open = seats().filter(id => !isBotId(id)).length === 1 ? seats().find(id => !isBotId(id)) : null;
      roster.dartsForm = null;
      roster.adding = !players.length;
      renderSettings(true);
      return mark(true);
    case 'adddarts': return addDarts(+d.id);
    case 'savedarts': return saveDarts(d.id);
    case 'retiredarts': return changeDarts(d.id, { retired: d.retired === 'yes' });
    case 'players': statsView.drill = []; renderPlayers(); return mark(true);
    case 'up': return goBack();
    case 'start':
    case 'rematch': {
      cleanSetup();
      const play = d.act === 'rematch' ? rematchPlay() : homePlay();
      return confirmNewGame(() => (seats().length > 1 ? askFirst(d.act, play) : startMatch(d.act, play)));
    }
    case 'practice-share':
      return shareChallenge(Number(d.score), account.hosted ? location.origin : 'https://app.dartssam.co.uk');
    case 'feature-tour': return featureTour();
    case 'guided-manual':
      if (!account.hosted) store.set('welcomed', { camera: false });
      return goHome();
    case 'guided-practice': {
      const pid = (account.hosted ? players.find(p => p.name === account.account?.nickname)
        : players.find(p => p.id === setup.players[0]))?.id ?? players[0]?.id;
      if (pid == null) return goHome();
      return confirmNewGame(() => startMatch('start', practicePlay(pid)));
    }
    case 'practice-demo': return demo();
    case 'practice-reminder': return reminder();
    case 'welcome-quick':
      return confirmNewGame(() => finishWelcome(false, () => {
        const pid = account.hosted ? players.find(p => p.name === account.account?.nickname)?.id ?? players[0]?.id : setup.players[0];
        if (pid == null) return open({ screen: 'home' });
        const score = challengeScore(location.hash);
        startMatch('start', score == null ? practicePlay(pid) : challengePlay(pid, score));
      }));
    case 'practice-next':
      if (match && compute(match).winner != null)
        return startMatch('rematch', practicePlay(match.playerIds[Number(d.seat ?? 0)], { rounds: 5, target: Number(d.score) }));
      return;
    case 'practice-again':
      if (match?.opts?.practice && compute(match).winner != null)
        return startMatch('rematch', practicePlay(match.playerIds[0], match.opts.practice));
      return;
    case 'warmup': {
      cleanSetup();
      const pid = warmupPlayer();
      if (pid == null) return;
      const step = WARMUP_STEPS[0];
      return confirmNewGame(() => startMatch('start', { gameId: step.gameId, ids: [pid], opts: { ...step.opts, routine: { step: 0, playerId: pid } } }));
    }
    case 'warmup-next': {
      const r = match?.opts?.routine;
      const next = r && WARMUP_STEPS[r.step + 1];
      if (!next) return goHome();
      return startMatch('rematch', { gameId: next.gameId, ids: [r.playerId], opts: { ...next.opts, routine: { step: r.step + 1, playerId: r.playerId } } });
    }
    case 'bull-cancel': return closeBull();
    case 'bull-undo':
      clearTimeout(bull.timer);
      while (bull.darts.at(-1)?.bot) bull.darts.pop();  // the computer's dart goes with the one before it
      bull.darts.pop();
      return renderBull();
    case 'bull-random': return bullRandom();
    case 'bull-start': return bullStart();
    case 'resume': renderGame(); return mark(true);
    case 'tournament': openTournament(); return mark(true);
    // A tournament's match is won: to its bracket, in place of the game (the result is in already).
    case 'tour-back': openTournament(match?.opts?.tournament?.id ?? null); return mark();
    case 'career': return careerEnabled() ? (openCareer(), mark(true)) : renderHome();
    case 'career-back': return careerEnabled() ? (openCareer(match?.playerIds?.[0] ?? null), mark()) : renderHome();
    case 'quit': return askQuit();
    case 'home': return goHome();
    case 'settings': settingsView.open = settingsView.fromList = false; renderSettings(); return mark(true);
    case 'cameras': camScreen.adding = false; camScreen.step = camScreen.note = ''; renderCameras(); return mark(true);
    case 'camadd': camScreen.adding = true; camScreen.first = false; camScreen.step = camScreen.note = ''; return renderCameras();
    case 'camadd-done': camScreen.adding = false; camScreen.step = camScreen.note = ''; return renderCameras();
    case 'cam-step': camScreen.step = camScreen.note = ''; return renderCameras();
    case 'cam-usb': return usbChosen();
    case 'camgrid': camScreen.one = false; camScreen.calib = {}; camScreen.calibSel = null; camScreen.autoCal = null; camScreen.calibNote = camScreen.note = ''; camScreen.calibFailed = false; return renderCameras();
    case 'findall': return findAll(!!d.ask);
    case 'welcome-name': return welcomeNamed();
    case 'welcome-back': welcomeForm.step = welcomeForm.note = ''; return renderWelcome();
    case 'welcome-phone':
      return finishWelcome(true, () => { camScreen.guided = false; open({ screen: 'hub' }); phone.open(); });
    case 'welcome-cam': return finishWelcome(true);
    case 'welcome-nocam': return finishWelcome(false);
    case 'cam-phone': camScreen.step = 'phone'; camScreen.note = ''; renderCameras().then(() => document.getElementById('cam-address')?.focus()); return;
    case 'undo': numPad.value = ''; numPad.ask = null; numPad.error = ''; return undo();
    case 'entry': return keepFocus(() => setEntry(d.entry ?? (entryMode() === 'total' ? 'board' : 'total')), focusSelectorFor(b));
    case 'turn-now': return startTurnNow();
    case 'matchstats': return toggleMatchStats();
    case 'export-csv': return exportStatsCsv();
    case 'skip-replay':
      dismissReplayOffer();
      return renderGame();
    case 'save-replay':
      if (settings.advanceAfterThree === true) return saveReplayInBackground(match, d.clip, showGameToast);
      // fall through to the replay player for the usual save and share controls
    case 'replay-video':
      openReplay(match, d.clip);
      $app.querySelector('.replay-offer')?.remove();
      return;
    case 'save-checkout': return saveCheckout(match);
    case 'sharecard': return shareMatchCard(match);
    case 'tv': {
      toggleTv();
      saveSettings();
      return renderGame();
    }
    case 'simple': settings.simple = settings.simple !== true; saveSettings(); return renderGame();
    case 'ghost-darts': {
      if (!match) return;
      const id = match.gameId;
      settings.ghostDarts = { ...settings.ghostDarts, [id]: !ghostDartsOn(settings, id) };
      saveSettings();
      return renderGame();
    }
    case 'free-avg': settings.freeAvg = settings.freeAvg === false; saveSettings(); return renderGame();
    case 'tvcam': settings.tvCam = !tvCamOn(); saveSettings(); return renderGame();
    case 'tvpip-off': settings.tvPip = false; saveSettings(); return renderGame();
    case 'board-takeover': boardClaim.takeOver(); return renderGame();
    case 'board-notnow': boardClaim.notNow(); return;
    case 'cam-toggle':
      setAutoScore(!autoScoreOn());
      return renderGame();
    case 'copy-overlay': {
      const url = `${location.origin}${location.pathname}#/overlay`, btn = e.target.closest('[data-act]');
      const said = text => { btn.textContent = text; setTimeout(() => { if (btn.isConnected) btn.textContent = t('Copy URL'); }, 2000); };
      if (!navigator.clipboard?.writeText) return said(t('Could not copy'));
      return navigator.clipboard.writeText(url).then(() => said(t('Copied')), () => said(t('Could not copy')));
    }
    case 'cam-sheet-cameras':  // the sheet's way to Cameras is the chip's own, below
      $app.querySelector('.cam-sheet-back')?.remove();
      // falls through
    case 'cam-quick':
      if (d.act === 'cam-quick' && (boardScoring() || phone.scoring())) {  // a status sheet: it never pauses by itself
        $app.querySelector('.cam-sheet-back')?.remove();
        $app.insertAdjacentHTML('beforeend', camStatusSheet(camChipState()));
        $app.querySelector('.cam-sheet [data-esc]')?.focus?.();
        return;
      }
      camScreen.adding = false; camScreen.step = camScreen.note = '';
      renderCameras();
      return mark(true);
    case 'cam-back': {  // from Cameras to the game it was opened from: the match never left memory
      const above = depth - (camScreen.fromGame?.depth ?? depth);
      if (above > 0) return history.go(-above);
      if (!match) return goHome();
      renderGame();
      return mark();
    }
    case 'view-open': pauseSiege(); return openViewSheet($app, viewOptions(), viewTitle());
    case 'view-close': return void viewSheetTap($app, e.target);
    case 'game-rules': return openGameRules();
    case 'game-rules-close': return closeGameRules(e.target);
    case 'cam-sheet-toggle':
      $app.querySelector('.cam-sheet-back')?.remove();
      setAutoScore(!autoScoreOn());
      return renderGame();
    case 'cam-sheet-close':
      if (e.target.closest('.cam-sheet') && !e.target.closest('button')) return;  // a tap inside the sheet is not on the backdrop
      return $app.querySelector('.cam-sheet-back')?.remove();
    case 'sfx-toggle':
      settings.sfx = !sfxOn();
      saveSettings();
      if (settings.sfx) sfx.dart({ seg: 20, mult: 3 }); else sfx.ambienceStop();
      return renderGame();
    case 'caller-toggle': settings.voice = !settings.voice; saveSettings(); return renderGame();
    case 'mic-toggle':
      speech.toggle();
      return renderGame();
    case 'cast-toggle':
      cast.toggle();
      return;
    case 'nominate':
      if (match && gameById(match.gameId)?.nominate && !botUp() && !onlineWait() && !pullWaiting()) {
        return push({ t: 'nominate', seg: Number(d.value) });
      }
      return;
    case 'miss': return localEditing() ? localGameAct('local-edit-miss') : botUp() || onlineWait() || pullWaiting() || compute(match).turnOver ? undefined : push({ t: 'dart', seg: 0, mult: 0, src: 'miss' });
    case 'warmup-skip': return finishWarmup();
    case 'noscore': return thirdFresh() ? undefined : noScore();
    case 'bust': closeViewSheet($app); return bustVisit();
    case 'holdgo': return isOnlineMatch(match) && onlineHolding(match) ? online.sendHandoff() : endHold();
    case 'math-reveal': return revealMentalMath();
    case 'learn501-off': settings.learn501 = false; saveSettings(); return renderGame();
    case 'rt-toggle': return toggleRealtime();
    case 'arcade-board': return toggleArcadeBoard();
    case 'arcade-gfx': return toggleStreet3d();
    case 'next-end': return startNextEnd();
    case 'botgo': return botUp() ? (clearTimeout(botTimer), onTakeout({ render: false }), botThrow(true)) : undefined;
    case 'next':
      if (onlineWait() || thirdFresh()) return;
      if (pullWaiting()) {
        const cur = compute(match);
        if (!cur.turn.length && !cur.turnOver) return onTakeout();
        onTakeout({ render: false });
        return push({ t: 'next' });
      }
      if (botUp()) return;
      if (gameById(match.gameId).canKeep?.(compute(match))) return push({ t: 'next', force: true });
      if (compute(match).lastVisit?.auto) {
        if (d.emptyVisit === String(match.log.length)) return noScore();
        return startTurnNow();
      }
      return push({ t: 'next' });
    case 'reset': return resetDetection();
    case 'refreshcams': return refreshCameras();
    case 'addcam': return addCamera();
    case 'report': return reportProblem();
    case 'knock-accept': { const dart = knockHold.accept(gameKey(), +d.i); if (dart) push(dart); return heldDone(); }
    case 'knock-drop': knockHold.drop(gameKey(), +d.i); return heldDone();
    case 'knocked-fix': return lineUpKnocked(+d.cam, () => { if (screen === 'game' && match) renderGame(); });
    case 'knocked-later': knocked.hidden[d.cam] = true; return renderGame();
    case 'knocked-cams': return goTo('cameras');
    case 'knocked-hand': camScreen.shown = +d.cam; camScreen.one = true; camScreen.adding = false; camScreen.calib = {}; camScreen.calibSel = null; camScreen.autoCal = null; camScreen.calibNote = camScreen.note = ''; camScreen.calibFailed = false; return goTo('cameras');
    case 'calib-undo': return undoCalibPoint(camScreen.shown);
    case 'calib-save': return saveManualCalib(camScreen.shown);
    case 'pair': return pairCameras();
    case 'pair-retry': pairing.note = ''; return renderCameras();
    case 'phonecam': return phone.open();
    case 'unpair': pairing.unpairAsk = true; return renderCameras();
    case 'unpair-no': pairing.unpairAsk = false; return renderCameras();
    case 'unpair-yes': return unpairCameras();
    case 'link-pair': return linkPair();
    case 'link-choose': return openChoice();
    case 'link-unpair': return askUnlink();
    case 'feedback': return sendFeedback();
    case 'apple': return appleSignIn();
    case 'facebook': return facebookSignIn();
    case 'download': return location.assign('download.html');
    case 'guest-play': return account.play();    // "Play without signing in", or back from the sign-in page
    case 'guest-signin': {   // a guest wants to sign in: the sign-in page, and back to where they asked
      const to = screen === 'online' ? (onlineView.joinCode && !inviteClosed('room', onlineView.joinCode) ? { room: onlineView.joinCode } : { page: 'online' })
        : screen === 'tournament' && cupView.on ? (cupView.view === 'join' && !inviteClosed('cup', cupView.code) ? { cup: cupView.code } : { page: 'cups' }) : null;
      if (to) keepGoing(goStore, to, Date.now());
      return account.ask();
    }
    case 'land-home': return scrollTo({ top: 0, behavior: 'smooth' });
    case 'land-top': if (account.front) return location.assign(account.app);  // signing in is at the app's address
      return document.getElementById('signin').scrollIntoView({ behavior: 'smooth', block: 'center' });
    case 'mail': landing.mailStep = 'ask'; landing.note = ''; renderLanding(); return document.getElementById('mail-addr').focus();
    case 'mail-send': return sendCode();
    case 'mail-code': return signIn('email', { email: mailTo, code: document.getElementById('mail-code').value });
    case 'mail-back': landing.mailStep = 'ask'; landing.note = ''; renderLanding(); return document.getElementById('mail-addr').focus();
    case 'sback': return closeSection();
    case 'openboard': return keepFocus(() => boardAct(d.act, d.id), focusSelectorFor(b));
    case 'newboard': case 'closeboard': case 'askputup': case 'askbefore': case 'closeask':
    case 'saveboard': case 'putup': case 'putupnow': case 'playedbefore': case 'retireboard': case 'restoreboard': case 'removeboard': return boardAct(d.act, d.id);
    case 'rotateboard': return boardAct('rotateboard', d.id, +d.steps);
    case 'rotatecustom': return boardAct('rotatecustom', d.id);
    case 'wear-reline': relineCameras(); return mark(true);
    case 'wear-open-boards': return openWallBoard();
    case 'wear-dismiss': return dismissWearPrompt();
    case 'email-preferences': return emailPreferences();
    case 'acct-signout': acct.signingOut = true; acct.note = ''; return keepFocus(renderSettings, '[data-act="acct-signout-no"]');
    case 'acct-signout-no': acct.signingOut = false; return keepFocus(renderSettings, '[data-act="acct-signout"]');
    case 'acct-signout-yes': return accountDo('signout');
    case 'acct-delete': acct.deleting = true; acct.signingOut = false; acct.note = ''; return keepFocus(renderSettings, '[data-act="acct-delete-no"]');
    case 'acct-delete-no': acct.deleting = false; return keepFocus(renderSettings, '[data-act="acct-delete"]');
    case 'acct-delete-yes': return accountDo('delete');
    case 'share-on': return setShare(true);
    case 'share-off': return setShare(false);
    case 'share-delete': sharing.deleting = true; sharing.note = ''; return keepFocus(renderSettings, '[data-act="share-delete-no"]');
    case 'share-delete-no': sharing.deleting = false; return keepFocus(renderSettings, '[data-act="share-delete"]');
    case 'share-delete-yes': return deleteShared();
  }
  if (d.act?.startsWith('league-')) return leagueAct(d.act, d);
  if (d.act?.startsWith('tour-')) return tourAct(d.act, d);
  if (d.act?.startsWith('career-')) return careerAct(d.act, d);
});
// The stats screen's drop-downs: whose stats, for which game, and with which darts.
function previewMidnight() {
  const hue = document.getElementById('midnight-hue');
  const vibrance = document.getElementById('midnight-vibrance');
  globalThis.midnight.apply(hue.valueAsNumber, vibrance.valueAsNumber);
  hue.setAttribute('aria-valuetext', t(globalThis.midnight.label(hue.valueAsNumber)));
  vibrance.setAttribute('aria-valuetext', vibrance.value + '%');
  document.getElementById('midnight-percent').value = vibrance.value + '%';
}
$app.addEventListener('input', e => {
  if (e.target.id === 'midnight-hue' || e.target.id === 'midnight-vibrance') previewMidnight();
});
$app.addEventListener('change', e => {
  if (e.target.id === 'midnight-hue' || e.target.id === 'midnight-vibrance') {
    if (e.target.id === 'midnight-hue') settings.midnightHue = globalThis.midnight.position(e.target.valueAsNumber);
    else settings.midnightVibrance = globalThis.midnight.level(e.target.valueAsNumber);
    saveSettings();
    return applyTheme();
  }
  if (teamSetup(setup) && ['0', '1'].includes(e.target.dataset?.teamName)) {
    const names = [...(setup.teamNames ?? ['', ''])];
    names[Number(e.target.dataset.teamName)] = e.target.value.trim().slice(0, 16);
    setup.teamNames = names;
    saveSetup();
    return;
  }
  if (e.target.dataset?.optnum) {
    const key = e.target.dataset.optnum;
    const o = gameById(setup.gameId).options.find(x => x.key === key);
    if (o) {
      const raw = e.target.value.trim();
      const n = raw === '' ? 0 : Math.round(Number(raw));
      setup.opts[key] = Number.isFinite(n) ? Math.min(o.max, Math.max(o.min, n)) : o.default;
      saveSetup();
      renderHome();
    }
    return;
  }
  if (e.target.dataset?.chooseLang !== undefined) {
    applyLang(e.target.value, { persist: screen !== 'landing' });
    return;
  }
  if (e.target.dataset?.voicename !== undefined) {
    store.set('voiceName', e.target.value);
    voice.choose(e.target.value);
    say(t('One hundred and eighty'));  // so it can be heard
    return;
  }
  if (e.target.dataset?.visithold !== undefined) {
    settings.visitHold = +e.target.value;
    saveSettings();
    return;
  }
  if (e.target.dataset?.mentalmath !== undefined) {
    settings.mentalMath = +e.target.value;
    saveSettings();
    return;
  }
  if (e.target.dataset?.reactionclips !== undefined) {
    settings.reactionClips = e.target.value;
    return void saveSettings();
  }
  if (e.target.dataset?.turnhold !== undefined) {
    settings.turnHold = +e.target.value;
    saveSettings();
    return;
  }
  if (e.target.dataset?.bothold !== undefined) {
    settings.botHold = +e.target.value;
    saveSettings();
    return;
  }
  if (e.target.dataset?.flag !== undefined) {
    setPlayerFlag(+e.target.dataset.flag, e.target.value);
    return keepFocus(renderSettings, focusSelectorFor(e.target));
  }
  if (e.target.dataset?.favdouble !== undefined) {
    setPlayerPref(+e.target.dataset.favdouble, { favDouble: e.target.value ? +e.target.value : null });
    return keepFocus(renderSettings, focusSelectorFor(e.target));
  }
  if (e.target.dataset?.hand !== undefined) {
    setPlayerPref(+e.target.dataset.hand, { hand: e.target.value });
    return keepFocus(renderSettings, focusSelectorFor(e.target));
  }
  if (e.target.dataset?.actLimit !== undefined) {
    return boardAct('wearlimit', e.target.dataset.actLimit, +e.target.value);
  }
  if (e.target.dataset?.tapnumber !== undefined) { camScreen.number = +e.target.value; return renderCameras(); }
  if (e.target.dataset?.place !== undefined) return placeCamera(+e.target.dataset.place, e.target.value);
  if (e.target.dataset?.camset !== undefined) return cameraSettings();
  if (e.target.dataset?.camctrl !== undefined) {
    return updateCameraControl(+e.target.dataset.camctrl, e.target.dataset.key, e.target.dataset.kind, e.target.value);
  }
  const choose = e.target.dataset?.choose;
  if (!choose) return;
  if (choose === 'career-player') { openCareer(+e.target.value); return; }
  statsView.drill = [];
  if (choose === 'game') statsView.game = e.target.value || null;
  if (choose === 'darts') statsView.darts = e.target.value || null;
  if (choose === 'board') statsView.board = e.target.value || null;
  if (choose === 'player') statsView.darts = null;  // sets belong to one player
  renderPlayers(choose === 'player' ? +e.target.value : statsView.player);
  mark();
});
$app.addEventListener('toggle', e => {
  // Drawn open, a <details> says so with a toggle of its own: only a change is news.
  if (e.target.matches?.('.camctrl') && camScreen.controlsOpen !== e.target.open) {
    camScreen.controlsOpen = e.target.open;
    if (screen === 'cameras') drawCameras(camStatus);
  }
}, true);
// The camera picture is sized once it has loaded ('load' doesn't bubble, hence the capture).
$app.addEventListener('load', e => { if (e.target.matches?.('.camview img')) fitCam(); }, true);
$app.addEventListener('keydown', e => {
  if (!e.ctrlKey && !e.metaKey && !e.altKey) {
    const tablist = e.target?.closest?.('[role="tablist"], .stabs');
    if (tablist && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const tabs = [...tablist.querySelectorAll('button:not([disabled]), [role="tab"]:not([disabled])')];
      const cur = e.target.closest('button, [role="tab"]');
      const i = tabs.indexOf(cur);
      if (i >= 0 && tabs.length > 1) {
        const nextIdx = e.key === 'ArrowRight' ? (i + 1) % tabs.length
          : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length
          : e.key === 'Home' ? 0 : tabs.length - 1;
        e.preventDefault();
        tabs[nextIdx].focus?.();
        tabs[nextIdx].click?.();
        return;
      }
    }
    const radiogroup = e.target?.closest?.('[role="radiogroup"]');
    if (radiogroup && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      const radios = [...radiogroup.querySelectorAll('[role="radio"]:not([disabled]), button:not([disabled])')];
      const cur = e.target.closest('[role="radio"], button');
      const i = radios.indexOf(cur);
      if (i >= 0 && radios.length > 1) {
        const nextIdx = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i + 1) % radios.length
          : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? (i - 1 + radios.length) % radios.length
          : e.key === 'Home' ? 0 : radios.length - 1;
        e.preventDefault();
        radios[nextIdx].focus?.();
        radios[nextIdx].click?.();
        return;
      }
    }
  }
  if (e.key !== 'Enter') return;
  if (e.target.id === 'newplayer') addPlayer();
  if (e.target.id === 'guestname') nameGuest();
  if (e.target.dataset.rename) renamePlayer(+e.target.dataset.rename);
  if (['dname', 'dgrams', 'dbrand', 'dnotes'].includes(e.target.id)) e.target.closest('.pform').querySelector('.primary').click();
  if (['bbrand', 'bmodel', 'bnotes'].includes(e.target.id)) boardAct('saveboard');
  if (e.target.id === 'cam-address') addCamera();
  if (e.target.id === 'welcome-name') welcomeNamed();
  if (e.target.id === 'pair-code') pairCameras();
  if (e.target.id === 'online-chat-input') {
    e.preventDefault();
    return screen === 'game' ? onlineGameAct('online-chat-send', {}) : onlineAct('online-chat-send', {});
  }
  if (e.target.id === 'online-code' || e.target.id === 'online-guest-name' || e.target.id === 'online-friend-code') return onlineKeydown(e);
  if (e.target.id === 'mail-addr') sendCode();
  if (e.target.id === 'mail-code') signIn('email', { email: mailTo, code: e.target.value });
});
// Desktop keyboard shortcuts during a match (ignored when typing in a field or dialog).
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && closeGameRules()) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Escape' && closeViewSheet($app)) {
    e.preventDefault();
    return;
  }
  // a dialog drawn in the screen itself (camera status, board take-over, abandon tournament): Escape is its safe button
  if (e.key === 'Escape' && !e.defaultPrevented) {
    const safe = $app.querySelector('[data-esc]');
    if (safe) { e.preventDefault(); return safe.click(); }
  }
  if (e.key === 'Escape' && screen === 'hub' && closeHubSheet()) {
    e.preventDefault();
    return;
  }
  if (e.key === 'Tab' && screen === 'hub') {
    const dlg = document.querySelector('.hub-sheet');
    if (dlg) {
      const f = [...dlg.querySelectorAll('button:not([disabled]), [href], input:not([disabled])')];
      if (f.length) {
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
      return;
    }
  }
  if (e.key === 'Escape' && online.chatOpen && (screen === 'online' || screen === 'game')) {
    e.preventDefault();
    online.setChatOpen(false);
    return screen === 'game' ? renderGame() : renderOnline();
  }
  if (screen === 'online' && (e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft'))) {
    if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return;
    return onlineKeydown(e);
  }
  if (screen === 'cameras' && camScreen.one && camScreen.calib[camScreen.shown]?.length) {
    if (!e.metaKey && !e.altKey && !e.ctrlKey && !e.target?.closest?.('input, textarea, select, [contenteditable]')) {
      const step = e.shiftKey ? 5 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (delta) { e.preventDefault(); return nudgeCalibPoint(camScreen.shown, delta[0], delta[1]); }
    }
  }
  if (screen !== 'game' || !match) return;
  if (e.metaKey || e.altKey) return;
  if (e.target?.closest?.('input, textarea, select, [contenteditable]')) return;
  // Space activates the focused choice (for example a nominated Snooker colour).
  if (e.key === ' ' && e.target?.closest?.('button, summary, [role="button"]')) return;
  if (document.querySelector('.modal')) return;  // a dialog is up: the game's keys wait
  const game = gameById(match.gameId);
  const s = compute(match);
  const pad = usingPad(game) && !typesDarts(game);
  const wait = botUp(s) || onlineWait(match, s);
  const k = e.key.toLowerCase();
  if (e.ctrlKey && k === 'z') { e.preventDefault(); return undo(); }
  if (e.ctrlKey) return;
  if (typeDart(e, s)) return e.preventDefault();
  if (pad && s.winner == null && !wait) {
    if (/^[0-9]$/.test(e.key) && !numPad.ask) { e.preventDefault(); return padKey(e.key); }
    if (e.key === 'Backspace' && !numPad.ask) { e.preventDefault(); return padKey('back'); }
    if (e.key === 'Enter' && !numPad.ask && numPad.value) { e.preventDefault(); return padKey('enter'); }
    if (e.key === 'Escape' && numPad.ask) { e.preventDefault(); numPad.ask = null; numPad.value = ''; return renderGame(); }
  }
  if (k === 'z' || (e.key === 'Backspace' && !pad)) {
    if (!match.log.length && !(match.warmup && !match.warmup.done && match.warmup.log?.length)) return;
    e.preventDefault();
    numPad.value = ''; numPad.ask = null; numPad.error = '';
    return undo();
  }
  if (k === 'm' && !pad && s.winner == null && !wait && !pullWaiting() && !s.turnOver) {
    e.preventDefault();
    return push({ t: 'dart', seg: 0, mult: 0, src: 'miss' });
  }
  if (k === 'n' && s.winner == null && !wait) {
    e.preventDefault();
    return noScore();
  }
  if (k === 'b' && s.winner == null && !wait) {
    e.preventDefault();
    return bustVisit();
  }
  if (e.key === ' ' && document.querySelector('[data-act="next-end"]')) {
    e.preventDefault();
    return startNextEnd();
  }
  if (e.key === ' ' && !pad && s.winner == null && !wait) {
    e.preventDefault();
    if (pullWaiting()) {
      if (!s.turn.length && !s.turnOver) return onTakeout();
      onTakeout({ render: false });
      return push({ t: 'next' });
    }
    if (gameById(match.gameId).canKeep?.(s)) return push({ t: 'next', force: true });
    if (!s.lastVisit?.auto) return push({ t: 'next' });
  }
  if (k === 't' && (e.shiftKey || pad || !featureOn('typedDarts')) && canTv(game, s)) {  // (T alone begins a treble: T20)
    e.preventDefault();
    toggleTv();
    saveSettings();
    return renderGame();
  }
  if (k === 'p' && game.visit) {
    e.preventDefault();
    return setEntry(entryMode() === 'total' ? 'board' : 'total');
  }
  if (k === 's') {
    e.preventDefault();
    settings.sfx = !sfxOn();
    saveSettings();
    if (settings.sfx) sfx.dart({ seg: 20, mult: 3 }); else sfx.ambienceStop();
    return renderGame();
  }
  if (k === 'v' && speech.supported() && s.winner == null) {
    e.preventDefault();
    speech.toggle();
    return renderGame();
  }
});

applyTheme();
cleanSetup();
connect();
// Opened by the link in a sign-in email (#/in/<what the link carries>): it is
// used once the server has said nobody is signed in here, and is not left in the address.
// A pair link's code is kept for 10 minutes (pairkeep.js), so signing in, which may leave the page, doesn't lose it.
const linkedCode = pairCodeIn(location.hash);
if (linkedCode) keepPairCode(pairStore, linkedCode, Date.now());
const linkedCup = cupCodeIn(location.hash);
if (linkedCup) keepGoing(goStore, { cup: linkedCup }, Date.now());
const linkedLeague = leagueCodeIn(location.hash);
if (linkedLeague) keepGoing(goStore, { league: linkedLeague }, Date.now());
const linkedRoom = roomCodeIn(location.hash);
if (linkedRoom) keepGoing(goStore, { room: linkedRoom }, Date.now());
const tvScan = tvScanIn(location.hash);
if (tvScan) {
  keepGoing(goStore, { tv: tvScan }, Date.now());
  history.replaceState(null, '', '#signin');
}
const mailLink = location.hash.match(/^#\/in\/([\w-]+)$/)?.[1];
if (mailLink) try { history.replaceState(null, '', '#/'); } catch { location.hash = '#/'; }
// Is this the hosted version, and is anyone signed in? (The server at home has no such thing.)
const known = account.features.join();
// What is on has changed since last time: the menus drawn meanwhile show it.
const featuresKnown = () => {
  if (account.features.join() === known) return;
  if (screen === 'hub') redraw(renderHub); else if (screen === 'home') redraw(renderHome);
};
// The question can be lost on the way: it is asked again until it is answered.
const askWho = first => account.load().then(() => {
  if (!account.known) setTimeout(askWho, 3000);
  if (!first && !account.known) return;
  // Online was drawn before the answer: its address again, now that who is signed in is known.
  if (screen === 'online' && !account.locked) show(history.state?.screen === 'online' ? history.state : fromHash());
  // the match was opened as nobody's, and took no darts
  if (!first && account.account && isOnlineMatch(match)) online.loadRoom(match.online.roomId).catch(() => {});
  if (!account.hosted) {
    loadRelease();
    call('/api/status', 'GET', undefined, 3000).then(s => { account.setFeatures(s?.features); newHere(); featuresKnown(); if (s?.settings?.cast_app_id) cast.init(s.settings.cast_app_id); }).catch(() => {});
    return loadShare();
  }
  featuresKnown();
  if (account.castAppId) cast.init(account.castAppId);
  tracker.track('open', openDetail());
  tracker.flush();
  if (account.account) data.sync(true);
  if (screen === 'settings') renderSettings();  // the Account tab appears
  if (screen === 'cameras') renderCameras();   // theirs are reached through the site
  if (mailLink && !account.account) signIn('email/link', { token: mailLink });
});
const asked = askWho(true);
// The very first time at an address there is nothing to say whether it opens on
// the welcome page or the menu: wait for the answer, though not for long. The same where somebody
// who signed up here still has a question to answer (welcome.js): it is asked once it is known who this is.
// A language other than English is waited for too (i18n.js), so that the app doesn't open in English first.
onLangLoaded(() => { redraw(drawInLang); publishTv(); });
const words = langReady();
const within = (what, ms) => what && Promise.race([what, new Promise(done => setTimeout(done, ms))]);
const owed = store.get('unnamed', null) ?? store.get('newcomer', null);
// Even returning devices need the current session and feature list before showing a QR or approving one.
const tvLink = tvScan || location.hash === '#/tv-login' || keptGoing(goStore, Date.now())?.screen === 'tvApproval';
const waits = [tvLink ? asked : within((account.undecided || owed) && asked, 1500), within(words, 4000)].filter(Boolean);
if (waits.length) { screen = 'opening'; Promise.all(waits).then(begin); }
else begin();

// Sync on opening, whenever the server or the network comes back, and when the
// app is brought to the front. Anything still queued is retried every so often.
data.sync(true);
addEventListener('online', () => data.sync(true));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  dropQuit();  // (a browser may put a window out of sight to sleep: what happened meanwhile was not heard)
  data.sync(true);
});

// ---------- keep the screen on ----------
// A phone or tablet scoring a game shouldn't dim and lock between throws. The
// browser lets go of this whenever the app is hidden (switched away from, the
// phone locked by hand), so ask again each time it is back. Safari may want a
// tap first, so a tap asks too. Where the browser can't, the screen sleeps as usual.
let wakeLock = null;
async function keepScreenOn() {
  if (wakeLock || document.hidden || !navigator.wakeLock) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { wakeLock = null; }  // low battery mode, or not allowed yet: the next tap or return tries again
}
keepScreenOn();
document.addEventListener('visibilitychange', keepScreenOn);
addEventListener('click', keepScreenOn, { capture: true });
setInterval(() => { if (data.waiting()) data.sync(); }, 30000);
