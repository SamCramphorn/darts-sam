// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A game being played: the board and the scores (or the number pad, or the TV
// view), every dart and Undo, the computer's throws, and quitting.

import { botFocus, botLanding } from '../games/botFocus.js';
import { HUMAN_LANDING_MS, sportIcon, sportSlot, turnSummary, sportFinishCard, sportAdvice, sportProgress, sportOutcome } from '../games/sportProgress.js';
import { sportRules } from '../games/sportRules.js';
import { teamName, won as playerWon } from '../teams.js';
import { boardDarts, clock, compute, elapsed, gameById, ghostDarts, ghostDartsOn, pauseMatch, previousVisit, resumeMatch } from '../engine.js';
import { buildBoard, dartLabel, label, spoken, value } from '../board.js';
import { announce, gameNews, tell } from '../announce.js';
import { typeKey, typedDart } from '../typedart.js';
import { getLang, rulesHtml, t, tp } from '../i18n.js';
import { clipsFor, followVisit, replayDart, replayOffer, stopReplay } from '../replay.js';
import { captureCheckout, checkoutFor } from '../sharecard.js';
import { sportCamera, cameraForBed, cameraForDart, dartInView } from '../tv-camera.js';
import { starterCall } from '../voice.js';
import { parseSpeech } from '../speech.js';
import { matchSheet } from '../sync.js';
import { botLevel } from '../bot.js';
import {
  CHAT_MAX_CHARS, DART_SNAP_MAX_BYTES, DART_SNAP_SLOTS, ONLINE_VISIT_HOLD_MS, REACTION_PILLS,
  canOnlineUndo, canRequestCorrection, cleanChatText, focusCropUrlFor, hasCameraSeat, isRandomMatch,
  roomToMatch, sanitizeEv, shouldShowChat, shouldShowDartCams, shouldShowReactions, shouldShowRtc, snapUrlFor,
} from '../online.js';
import { openViewSheet } from '../camchip.js';
import { renderLanding } from './landing.js';
import { knockFlashing, knockedBanner } from './cameras.js';
import { knockHold } from '../knockhold.js';
import { boardAskBanner } from '../boardclaim.js';
import { featureOn, findMatchEnabled, loadRules, menu, noRulesHtml, onlineFeature, phoneGameEnabled, phoneScoringEnabled, renderHome } from './home.js';
import { allowed, hideReaction, reactionFor, showReaction } from '../reactions.js';
import { wallBoardWear } from './boardspanel.js';
import { rotationAdviceText } from '../boards.js';
import { PHONE, onPhone, oneMessage, phoneFits, phoneMarks, phoneScores, zoomHtml } from './phonegame.js';
import { summaryHtml } from './stats.js';
import { onMatchQuit, onMatchUndone, onMatchWon, openTournament, quitTerms } from './tournament.js';
import {
  askStopCamera, blockPlayerButton, careerResultHtml, closeSafety, findLine, findPill, foundUp, inputBadgeLabel, leagueBannerHtml, leagueHolds, notAgain, onCareerUndone, onCareerWon, openCareer, openOnline, opponentCough,
  opponentCoughed, opponentGap, opponentIntro, opponentMayCough, opponentReacts, opponentSpoke, randomOver, rateHtml, reportCheatingButton, reportMessageButton, reportPlayerButton, safetyButton
} from '../gated.js';
import { chatButtonHtml, chatNotice, chatSheetAct, chatTucked, drawChatSheet, noticeHtml, reactionNotice } from './onlinenotice.js';
import { publishLive } from './overlay.js';
import { careerIntensity, coughPlan, tierAtmosphere } from '../banter.js';
import { resultHtml, savePractice } from '../practice.js';
import { WARMUP_STEPS, recordPracticeDay, recordWarmupStep, warmupDart, warmupNext, warmupUndo } from '../routine.js';
import {
  achieved, achievementsOn, askPhotos, bases, dropPictures, dropSlips, earnedLine, endedHere, forgetEnded,
  loadBases, photoAsk, photosOn, slipHtml
} from './earned.js';
import {
  $app, account, atmosphereOn, autoScoreOn, boardClaim, boardScoring, cameraCount, careerOpt, castButtonHtml, connected, countError, dartsName, data, esc, fit, flagHtml, flagHtmlFor, flagOf, gameEvent, goHome, guestGameWon, icon, mark, markQuit, match, online, phone, playerPref, publishTv, queueSync, quitElsewhere,
  wsSend, refreshStatus, replayStatus, rtc, saveSettings, say, sayBanter, screen, setMatch, setScreen, setsOf, settings, setup, sfx, sfxOn, speakingNow, speech, store, tracker, voice, whenQuiet
} from '../app.js';

// ---------- online match turn ownership & live sync ----------
let wearDismissedFor = null;
export function dismissWearPrompt() {
  wearDismissedFor = match?.id ?? true;
  renderGame();
}
function wearPostMatchBanner(s, warming, tv) {
  if (s.winner == null || warming || tv || wearDismissedFor === match?.id) return '';
  const info = wallBoardWear();
  if (!info?.summary?.due) return '';
  const advice = rotationAdviceText(info.summary.suggestion);
  return `<div class="wear-postmatch" role="status">
    <span><b>${t('Time to rotate your board')}</b>${advice ? ` · ${esc(advice)}` : ''}</span>
    <span class="row">
      <button class="ghost" data-act="wear-open-boards">${t('Board wear')}</button>
      <button class="link" data-act="wear-dismiss">${t('Dismiss')}</button>
    </span>
  </div>`;
}
export const isOnlineMatch = (m = match) => !!m?.online?.roomId;
export const onlineHolding = (m = match) => !!m?.online?.holdUntil && m.online.holdUntil > Date.now();
const onlineHoldLeft = (m = match) => (m?.online?.holdUntil ? Math.max(1, Math.ceil((m.online.holdUntil - Date.now()) / 1000)) : 0);
// Whether player i of an online match plays from this app.
function mySeat(i, m = match) {
  const seat = m.online.seats?.[i];
  const myId = m.online.myAccountId ?? account.account?.id ?? null;
  return !!seat && myId != null && seat.controllerAccountId === myId;
}
export function isMyOnlineTurn(m = match, s = m ? compute(m) : null) {
  return !isOnlineMatch(m) || mySeat(m.online.turnSeat ?? s?.current ?? 0, m);
}
export function onlineWait(m = match, s = m ? compute(m) : null) {
  if (!isOnlineMatch(m)) return false;
  const status = m.online?.status;
  if (!connected || status === 'confirming' || status === 'disputed' || status === 'abandoned') return true;
  if (m.online?.pendingCorrection) return true;
  if (onlineHolding(m) && !(m === match && online.undoing)) return true;  // (an undo on its way ends the pause)
  if (leagueHolds(m, s)) return true;
  return !!s && s.winner == null && !isMyOnlineTurn(m, s);
}
// The match as it will be once the site has answered everything entered here (online.js, enter).
const aheadMatch = () => (isOnlineMatch(match) && online.sending ? { ...match, log: online.aheadLog(match.log) } : match);
const canUndoSent = () => isOnlineMatch(match)
  && canOnlineUndo(match.online, match.online.myAccountId ?? account.account?.id ?? null, match.log.length);
const canEditSent = () => match.online?.status === 'playing' && canUndoSent();
const canUndoOnline = () => connected && (online.sending ? isMyOnlineTurn(match) : canUndoSent());
// The log with the dart at `idx` changed. If the visit ends sooner for it (a bust, a leg won), by that dart or by one after
// it, the visit's darts from there on were never thrown: they go, or the next player would have them.
// cut: the changed dart itself ends it, and there were darts after it (an online room then drops all that came after it).
function editedLog(m, idx, ev) {
  const log = [...m.log.slice(0, idx), ev, ...m.log.slice(idx + 1)], before = compute({ ...m, log: m.log.slice(0, idx) });
  const end = of => {  // where in a log this visit is over
    for (let n = idx + 1; n < of.length; n++) {
      const s = compute({ ...m, log: of.slice(0, n) });
      if (s.winner != null || s.turnOver || s.current !== before.current
        || s.visitStarts.length > before.visitStarts.length + (before.turnOver ? 1 : 0)) return n;
    }
    return of.length;
  };
  const now = end(log);
  if (now === log.length) return { cut: false, log };
  const cut = now === idx + 1 && log.slice(now).some(e => e.t === 'dart'), was = end(m.log);
  return { cut, log: log.filter((e, i) => e.t !== 'dart' || i < now || (!cut && i >= was)) };
}
const sameVisit = (a, b) => a.visitStarts.length === b.visitStarts.length && a.current === b.current;
// Send one dart (or typed visit) of mine, worked out against the match as it now stands. `at` is the match it was
// entered in: if that visit is over by now it is not sent (null), so it can never score for somebody else.
function sendOnlineEv(ev, at) {
  if (!connected) return false;
  if (!isOnlineMatch(match)) return null;
  const before = compute(match);
  if (before.winner != null || !sameVisit(before, at) || onlineWait(match, before)) return null;
  const tentative = compute({ ...match, log: [...match.log, ev] });
  // (the visit, not the thrower: whoever wins a leg may also start the next)
  const turnEnd = !sameVisit(tentative, before) || tentative.winner != null;
  const finished = tentative.winner != null;
  const camDarts = ev.t === 'dart' && (ev.src === 'cam' || before.turn.some(d => d.src === 'cam'));
  const advanceNow = settings.advanceAfterThree === true && camDarts && !before.turnOver && before.turn.length === 2 && usingCamera();
  return online.sendAct({
    baseSeq: match.online.seq ?? match.seq ?? 0,
    ev,
    turnEnd,
    nextSeat: tentative.current,
    finished,
    winnerSeat: finished && tentative.winner >= 0 ? tentative.winner : null,
    holdMs: turnEnd && !finished && !advanceNow ? ONLINE_VISIT_HOLD_MS : 0,
  });
}
// Say so when an answer is slow to come: what was entered is safe, and on its way.
const SENDING_AFTER_MS = 1500;
let sendingTimer = 0;
function watchSending() {
  clearTimeout(sendingTimer);
  if (!online.sending) return;
  sendingTimer = setTimeout(() => { if (screen === 'game' && isOnlineMatch(match) && online.sending) renderGame(); }, SENDING_AFTER_MS + 50);
}
export function applyOnlineDropped(evs) {
  if (isOnlineMatch(match)) showOnlineToast(t('Not counted, the visit had ended: {darts}', { darts: evs.map(formatEvLabel).join(' ') }), true);
}
const FINAL_UNDO_MS = 5000;  // shorter than the site's own wait (server/rooms.py CONFIRM_SECONDS)
let lastConfirmedKey = '';
let onlineGraceTick = 0;
let onlineHoldTick = 0;
let onlineCorrectTick = 0;
let onlineEdit = null; // { mode: 'edit' | 'correct', index: number | null, slotNum: number, ev: object | null }
let localEdit = null;  // { mode?: 'pick', darts?: Array, index?: number, slotNum?: number, ev?: object }
let bouncePrompt = null;  // { id, at, until } while asking whether a bounce-out should count as Miss
let onlineReaction = null; // { fromName, emoji, label, seq, until }, or { fromName, text, seq, until } for a message
let onlineReactionTimer = 0;
let onlineToast = null; // { text, bad, until }
let onlineToastTimer = 0;
let onlineChatDraft = '';
let localDartSnapUrls = [null, null, null];
let localDartSnapVisitKey = '';
function revokeLocalDartSnap(slot) {
  const prev = localDartSnapUrls[slot];
  if (prev) {
    try { URL.revokeObjectURL(prev); } catch { /* ignore */ }
    localDartSnapUrls[slot] = null;
  }
}
function revokeAllLocalDartSnaps() {
  for (let i = 0; i < DART_SNAP_SLOTS; i++) revokeLocalDartSnap(i);
  localDartSnapVisitKey = '';
}
async function reencodeSnapBlob(blob) {
  if (!blob || blob.size <= DART_SNAP_MAX_BYTES) return blob;
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  let bmp = null;
  try {
    bmp = await createImageBitmap(blob);
    const w = Math.min(360, bmp.width || 360);
    const h = Math.min(270, bmp.height || 270);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, w, h);
    const encode = q => new Promise(resolve => canvas.toBlob(b => resolve(b), 'image/jpeg', q));
    let out = await encode(0.72);
    if (out && out.size > DART_SNAP_MAX_BYTES) out = await encode(0.55);
    return out && out.size <= DART_SNAP_MAX_BYTES ? out : null;
  } catch {
    return null;
  } finally {
    try { bmp?.close?.(); } catch { /* ignore */ }
  }
}
async function captureAndUploadOnlineDartSnap(ev, slot, seq, visitKey) {
  if (!match || !isOnlineMatch(match)) return;
  const roomId = match.online.roomId;
  const url = focusCropUrlFor(ev, 45);
  let res;
  try {
    res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
  } catch {
    return;
  }
  if (!res?.ok) return;
  let blob;
  try {
    blob = await res.blob();
  } catch {
    return;
  }
  if (!blob || !(blob.size > 0)) return;
  if (blob.size > DART_SNAP_MAX_BYTES) {
    blob = await reencodeSnapBlob(blob);
    if (!blob) return;
  }
  if (!match || !isOnlineMatch(match) || match.online.roomId !== roomId) return;
  if (localDartSnapVisitKey && localDartSnapVisitKey !== visitKey) {
    revokeAllLocalDartSnaps();
  }
  localDartSnapVisitKey = visitKey;
  revokeLocalDartSnap(slot);
  try {
    localDartSnapUrls[slot] = URL.createObjectURL(blob);
  } catch {
    localDartSnapUrls[slot] = null;
  }
  if (screen === 'game' && match?.online?.roomId === roomId) renderGame();
  // ONL-06: nothing from this camera leaves the device unless its player has opted in
  if (settings.shareDartCams !== true || !onlineFeature('boardSnaps')) return;
  await online.uploadDartSnap({ slot, seq, ev, blob });
}
const SHOT_TIMER_BONUS_MS = 10_000;
let shotClockTick = 0;
let shotClock = { key: '', deadline: 0, totalMs: 0, pausedLeftMs: null, lastBeepSec: null, expiredKey: '', bonusUntil: 0 };
function clearShotClock() {
  clearInterval(shotClockTick);
  shotClockTick = 0;
}
function targetClockSecs(m = match) {
  if (m?.gameId !== 'random') return 0;
  const n = Number(m?.opts?.shotClock) || 0;
  return n > 0 ? n : 0;
}
function isTargetClock(m = match) {
  return targetClockSecs(m) > 0;
}
function shotTimerSecs(m = match) {
  const tc = targetClockSecs(m);
  if (tc > 0) return tc;
  const n = Number(m?.opts?.shotTimer) || 0;
  return n > 0 ? n : 0;
}
function shotTurnKey(m, s) {
  if (!m || !s) return '';
  if (isTargetClock(m)) return `${m.id}:${s.current}:${m.log?.length ?? 0}`;
  const visitStart = Math.max(0, (m.log?.length ?? 0) - (s.turn?.length ?? 0));
  return `${m.id}:${s.current}:${visitStart}`;
}
function shotClockActive(m = match, s = m ? compute(m) : null) {
  if (!m || !s || shotTimerSecs(m) <= 0) return false;
  if (warmupActive(m) || s.winner != null || isRealtimeGame(m)) return false;
  if (botUp(s)) return false;
  if (isOnlineMatch(m)) {
    if (m.online.status !== 'playing' || !connected) return false;
    if (!isMyOnlineTurn(m, s)) return false;
  }
  return true;
}
function shotClockPaused(m = match) {
  if (!m) return true;
  if (holding() || pullWaiting() || turnWaiting() || cameraWaiting() || foundUp()) return true;
  if (isOnlineMatch(m)) {
    if (onlineHolding(m) || m.online.pendingCorrection || disconnectedOpponentSeat(m)) return true;
  }
  return false;
}
// On one device the clock only says "Time!" when it runs out (the feature 'shotClock'). Off, the rest of the visit is misses.
const clockOnlySays = () => featureOn('shotClock') && !isOnlineMatch(match);
const shotClockText = (sec, ms = sec * 1000, targetMode = false) => {
  if (targetMode) return ms > 0 ? `${(ms / 1000).toFixed(1)}s` : t('Time!');
  return sec || !featureOn('shotClock') ? `${sec}s` : t('Time!');
};
function extendShotClock(secs = 10) {
  if (!match || shotTimerSecs(match) <= 0) return;
  const s = compute(match);
  if (!shotClockActive(match, s)) return;
  const addMs = Math.max(1, Number(secs) || 10) * 1000;
  const key = shotTurnKey(match, s);
  if (shotClock.key !== key) {
    const baseMs = shotTimerSecs(match) * 1000;
    shotClock = { key, deadline: Date.now() + baseMs + addMs, totalMs: baseMs + addMs, pausedLeftMs: null, lastBeepSec: null, expiredKey: '', bonusUntil: Date.now() + 2600 };
  } else if (shotClock.pausedLeftMs != null) {
    shotClock.pausedLeftMs += addMs;
    shotClock.totalMs = Math.max(shotClock.totalMs, shotClock.pausedLeftMs);
    shotClock.bonusUntil = Date.now() + 2600;
  } else {
    shotClock.deadline = Math.max(Date.now(), shotClock.deadline) + addMs;
    if (featureOn('shotClock')) shotClock.expiredKey = '';  // (it can run out again)
    shotClock.totalMs = Math.max(shotClock.totalMs, shotClock.deadline - Date.now());
    shotClock.bonusUntil = Date.now() + 2600;
  }
  updateShotClockDom();
}
function shotClockLeftMs() {
  if (shotClock.pausedLeftMs != null) return Math.max(0, shotClock.pausedLeftMs);
  return Math.max(0, shotClock.deadline - Date.now());
}
function updateShotClockDom() {
  const el = document.querySelector('.shot-clock');
  if (!el) return;
  const targetMode = isTargetClock(match);
  const ms = shotClockLeftMs();
  const sec = Math.ceil(ms / 1000);
  const paused = shotClock.pausedLeftMs != null;
  const bonus = Date.now() < shotClock.bonusUntil;
  el.classList.toggle('warn', !paused && (targetMode ? ms <= 2000 && ms > 1000 : sec <= 10 && sec > 5));
  el.classList.toggle('urgent', !paused && (targetMode ? ms <= 1000 : sec <= 5));
  el.classList.toggle('paused', paused);
  const val = el.querySelector('.shot-clock-sec');
  if (val) val.textContent = shotClockText(sec, ms, targetMode);
  const tag = el.querySelector('.shot-clock-bonus');
  if (tag) tag.hidden = !bonus;
}
function shotClockHtml(s) {
  if (!shotClockActive(match, s)) return '';
  const targetMode = isTargetClock(match);
  const ms = shotClockLeftMs();
  const sec = Math.ceil(ms / 1000);
  const paused = shotClock.pausedLeftMs != null;
  const bonus = Date.now() < shotClock.bonusUntil;
  const cls = ['shot-clock'];
  if (paused) cls.push('paused');
  else if (targetMode ? ms <= 1000 : sec <= 5) cls.push('urgent');
  else if (targetMode ? ms <= 2000 : sec <= 10) cls.push('warn');
  return `<div class="${cls.join(' ')}" role="timer" aria-live="off">
    <span class="shot-clock-label">${t('Shot clock')}</span>
    <b class="shot-clock-sec">${shotClockText(sec, ms, targetMode)}</b>
    <span class="shot-clock-bonus"${bonus ? '' : ' hidden'}>+10s</span>
    ${paused ? `<span class="shot-clock-state">${t('Paused')}</span>` : ''}
  </div>`;
}
function syncShotClock(s = match ? compute(match) : null) {
  clearShotClock();
  if (screen !== 'game' || !match || !s || !shotClockActive(match, s)) {
    shotClock.key = '';
    shotClock.pausedLeftMs = null;
    return;
  }
  const key = shotTurnKey(match, s);
  const baseMs = shotTimerSecs(match) * 1000;
  if (shotClock.key !== key) {
    shotClock = { key, deadline: Date.now() + baseMs, totalMs: baseMs, pausedLeftMs: null, lastBeepSec: null, expiredKey: '', bonusUntil: 0 };
  }
  if (shotClockPaused(match)) {
    if (shotClock.pausedLeftMs == null) shotClock.pausedLeftMs = Math.max(0, shotClock.deadline - Date.now());
    updateShotClockDom();
    return;
  }
  if (shotClock.pausedLeftMs != null) {
    shotClock.deadline = Date.now() + shotClock.pausedLeftMs;
    shotClock.pausedLeftMs = null;
  }
  updateShotClockDom();
  shotClockTick = setInterval(() => {
    if (screen !== 'game' || !match) {
      // Away on Cameras the clock waits, so nothing is missed into the match (not online: the others are waiting).
      if (screen === 'cameras' && match && !isOnlineMatch(match)) shotClock.pausedLeftMs ??= shotClockLeftMs();
      clearShotClock();
      return;
    }
    const cur = compute(match);
    if (!shotClockActive(match, cur) || shotTurnKey(match, cur) !== key) { clearShotClock(); return; }
    if (shotClockPaused(match)) {
      if (shotClock.pausedLeftMs == null) shotClock.pausedLeftMs = Math.max(0, shotClock.deadline - Date.now());
      updateShotClockDom();
      return;
    }
    if (shotClock.pausedLeftMs != null) {
      shotClock.deadline = Date.now() + shotClock.pausedLeftMs;
      shotClock.pausedLeftMs = null;
    }
    const ms = shotClockLeftMs();
    const sec = Math.ceil(ms / 1000);
    if (sec >= 1 && sec <= 5 && shotClock.lastBeepSec !== sec) {
      shotClock.lastBeepSec = sec;
      if (sfxOn()) sfx.shotTick();
    }
    updateShotClockDom();
    if (ms <= 0 && shotClock.expiredKey !== key) {
      shotClock.expiredKey = key;
      clearShotClock();
      if (sfxOn()) sfx.shotBuzzer();
      if (isTargetClock(match)) {
        showOnlineToast(t('Time! Missed target'), true);
        push({ t: 'dart', seg: 0, mult: 0, src: 'clock' });
        return;
      }
      // One device scoring for everyone: the darts may be in the board and not entered yet, so it says "Time!" and
      // records nothing. Online each player enters their own and the other is waiting: the rest are misses.
      if (clockOnlySays()) { updateShotClockDom(); return showOnlineToast(t('Time!'), true); }
      showOnlineToast(t("Time's up — remaining darts missed"), true);
      if (!isOnlineMatch(match) && usingPad(gameById(match.gameId)) && !cur.turn.length && !numPad.ask) padCommit(0, 3);
      else push({ t: 'next', force: true });
    }
  }, isTargetClock(match) ? 100 : 200);
}

function clearOnlineGraceTimer() {
  clearInterval(onlineGraceTick);
  onlineGraceTick = 0;
}
function clearOnlineHoldTimer() {
  clearInterval(onlineHoldTick);
  onlineHoldTick = 0;
}
function clearOnlineCorrectTimer() {
  clearInterval(onlineCorrectTick);
  onlineCorrectTick = 0;
}
function clearOnlineReaction() {
  clearTimeout(onlineReactionTimer);
  onlineReactionTimer = 0;
  onlineReaction = null;
}
function clearOnlineToast() {
  clearTimeout(onlineToastTimer);
  onlineToastTimer = 0;
  onlineToast = null;
}
function showOnlineToast(text, bad = false) {
  onlineToast = { text, bad, until: Date.now() + 2600 };
  clearTimeout(onlineToastTimer);
  onlineToastTimer = setTimeout(() => {
    if (onlineToast && Date.now() >= onlineToast.until) onlineToast = null;
    if (screen === 'game' && match) renderGame();
  }, 2650);
  if (screen === 'game' && match) renderGame();
}
function fmtGrace(sec) {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
function formatEvLabel(ev) {
  if (ev == null) return t('Removed');
  if (ev.t === 'dart') return dartLabel(ev);
  if (ev.t === 'visit') return String(ev.total);
  if (ev.t === 'bust') return t('Bust');
  if (ev.t === 'next') return t('No score');
  return '–';
}
function maybeConfirmOnline(m) {
  if (!isOnlineMatch(m)) return;
  const seq = m.online.seq ?? m.seq ?? 0;
  if (m.online.status === 'playing' && m.online.seats?.length === 2) {
    online.sendLeg({ seq, legsEnded: compute(m).legsEnded });
    return;
  }
  if (m.online.status !== 'confirming') return;
  const key = `${m.online.roomId}:${seq}`;
  if (lastConfirmedKey === key) return;
  lastConfirmedKey = key;
  const s = compute(m);
  const winnerSeat = s.winner != null && s.winner >= 0 ? s.winner : null;
  if (isMyOnlineTurn(m, s)) return void online.sendConfirm({ seq, winnerSeat });
  // The other board agrees only after a pause: until it does, the winner can still undo a mis-tapped last dart.
  setTimeout(() => {
    const { roomId } = m.online;
    // (gone from the end screen, their board still agrees: the result need not wait for the site's own time-out)
    if (match?.online?.roomId === roomId ? match.online.status !== 'confirming' || (match.online.seq ?? match.seq) !== seq : online.leftConfirming !== roomId) return;
    if (!online.sendConfirm({ seq, winnerSeat, roomId })) lastConfirmedKey = '';  // (the line is down: asked again once back)
  }, FINAL_UNDO_MS);
}
function disconnectedOpponentSeat(m = match) {
  if (!isOnlineMatch(m)) return null;
  const myId = m.online.myAccountId ?? account.account?.id ?? null;
  // with several away, the one gone longest: the one "End match" is about (server/rooms.py claim_forfeit)
  return (m.online.seats ?? []).filter(s => s.controllerAccountId !== myId && s.connected === false)
    .sort((a, b) => (a.graceUntil ?? Infinity) - (b.graceUntil ?? Infinity))[0] ?? null;
}
// Between two who were found for each other a turn has an end: with no visit completed for three minutes, whoever waits can
// end the match (server/rooms.py, STALL_MS). Both are told from a minute before. mine: it is this player who is to throw;
// left: in how many seconds, 0 once it can be ended. (With the other one gone, how long they may be has its own words.)
const STALL_SOON_MS = 60000;
let stallTick = 0, stallSaid = '';
function stalling(m = match) {
  const at = m?.online?.stalledAt;
  if (!at || m.online.status !== 'playing' || !connected || m.online.pendingCorrection || onlineHolding(m)) return null;
  const ms = at - Date.now(), mine = isMyOnlineTurn(m);
  if (ms > STALL_SOON_MS || (disconnectedOpponentSeat(m) && (mine || ms > 0))) return null;
  return { mine, left: Math.max(0, Math.ceil(ms / 1000)) };
}
function stallWords({ mine, left }, name, n = left) {
  if (mine) return left ? t('{name} is waiting. In {n} s they can end the match.', { name, n }) : t('{name} can end the match now.', { name });
  return left ? t('Waiting for {name} to throw. In {n} s you can end the match.', { name, n }) : t("{name}'s turn has taken 3 minutes.", { name });
}
const rivalName = m => (m.online.seats ?? []).find(s => s.controllerAccountId !== (m.online.myAccountId ?? account.account?.id))?.displayName ?? t('Opponent');
// Read out once at each stage, never the seconds; the figure alone changes in between.
function syncOnlineStallTimer() {
  clearTimeout(stallTick);
  const now = screen === 'game' && isOnlineMatch(match) ? stalling() : null, stage = now ? `${now.mine} ${now.left > 0}` : '';
  if (now && stage !== stallSaid) announce(stallWords(now, rivalName(match)));
  stallSaid = stage;
  const ms = screen === 'game' && match?.online?.status === 'playing' && connected ? (match.online.stalledAt ?? 0) - Date.now() : 0;
  if (ms <= 0) return;
  stallTick = setTimeout(() => {
    if (screen !== 'game' || !match) return;
    const next = stalling(), secs = document.querySelector('.online-banner .stall-sec');
    if ((next ? `${next.mine} ${next.left > 0}` : '') !== stallSaid) return renderGame();
    if (secs && next) secs.textContent = next.left;
    syncOnlineStallTimer();
  }, (ms > STALL_SOON_MS ? ms - STALL_SOON_MS : ms % 1000) + 20);
}
function onlineBannerHtml(s) {
  if (!isOnlineMatch(match)) return '';
  const status = match.online.status;
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
  const parts = [];
  if (status === 'disputed') {
    parts.push(`<div class="online-banner bad" role="alert">${t("The two boards don't agree on the result, so this match isn't saved. Start a new one.")}</div>`);
  } else if (!connected && (status === 'playing' || status === 'confirming')) {
    parts.push(`<div class="online-banner warn" role="status">${t('Reconnecting… darts paused')}</div>`);
  } else if (status === 'confirming') {
    parts.push(`<div class="online-banner info" role="status">${t(canUndoOnline() ? 'Match won. If that dart was wrong, tap Undo now.' : 'Confirming match result…')}</div>`);
  } else if (status === 'finished') {
    const rematch = match.online.rematch;
    const votes = rematch?.votes ?? [];
    const iVoted = myId != null && votes.includes(myId);
    if (rematch?.gone) {
      const name = match.online.seats?.[rematch.fromSeat]?.displayName ?? t('Opponent');
      parts.push(`<div class="online-banner info" role="status">${t('No rematch: {name} has gone.', { name: esc(name) })}</div>`);
    }
    if (rematch && !rematch.declined && votes.length > 0 && !iVoted) {
      const reqSeat = rematch.fromSeat != null
        ? match.online.seats?.[rematch.fromSeat]
        : (match.online.seats ?? []).find(seat => votes.includes(seat.controllerAccountId));
      const reqName = reqSeat?.displayName ?? t('Opponent');
      parts.push(`<div class="online-banner info online-correct-banner" role="status">
        <span>${t('{name} wants a rematch', { name: esc(reqName) })}</span>
        <span class="online-correct-acts">
          <button class="primary" data-act="online-rematch" ${connected ? '' : 'disabled'}>${t('Accept')}</button>
          <button class="ghost" data-act="online-rematch-decline" ${connected ? '' : 'disabled'}>${t('Decline')}</button>
        </span>
      </div>`);
    }
  } else if (status === 'playing') {
    if (online.sendingSince && Date.now() - online.sendingSince >= SENDING_AFTER_MS) {
      parts.push(`<div class="online-banner info" role="status">${t('Slow connection. Sending your darts…')}</div>`);
    }
    const disc = disconnectedOpponentSeat(match), stall = stalling();
    const leftSec = disc?.graceUntil != null ? Math.ceil((disc.graceUntil - Date.now()) / 1000) : null;
    const claim = `<button class="ghost" data-act="online-forfeit" data-id="${esc(match.online.roomId)}">${t('End match')}</button>`;
    if (leftSec != null && (leftSec <= 0 || !stall)) {
      if (leftSec > 0) {
        parts.push(`<div class="online-banner warn" role="status">${t('{name} disconnected · Waiting {time} to rejoin', {
          name: esc(disc.displayName),
          time: `<b>${fmtGrace(leftSec)}</b>`,
        })}</div>`);
      } else {
        const winnable = match.online.seats.length === 2 && match.gameId !== 'zombies';
        const words = winnable && legCounts(match) ? '{name} has not come back. End the match to win it.'
          : '{name} has not come back. If you end it now, nobody wins.';
        parts.push(`<div class="online-banner warn" role="status">${esc(t(words, { name: disc.displayName }))} ${claim}</div>`);
      }
    } else if (stall) {
      const words = stallWords(stall, esc(rivalName(match)), `<b class="stall-sec">${stall.left}</b>`);
      parts.push(`<div class="online-banner ${stall.left && !stall.mine ? 'info' : 'warn'}">${words}${stall.left || stall.mine ? '' : ` ${claim}`}</div>`);
    }
    const pc = match.online.pendingCorrection;
    if (pc) {
      const sec = Math.max(0, Math.ceil((pc.expiresAt - Date.now()) / 1000));
      const fromSeat = match.online.seats?.[pc.fromSeat];
      const fromName = fromSeat?.displayName ?? match.players?.[pc.fromSeat] ?? t('Player');
      const isRequester = fromSeat?.controllerAccountId === myId;
      if (isRequester) {
        const oppSeat = match.online.seats?.[match.online.turnSeat ?? 0];
        const oppName = oppSeat?.displayName ?? t('Opponent');
        parts.push(`<div class="online-banner info" role="status">${t('Waiting for {name} to confirm ({s}s)…', {
          name: esc(oppName),
          s: `<b class="correct-sec">${sec}</b>`,
        })}</div>`);
      } else if (isMyOnlineTurn(match, s)) {
        const pct = Math.max(0, Math.min(100, Math.round(((pc.expiresAt - Date.now()) / 15000) * 100)));
        parts.push(`<div class="online-banner warn online-correct-banner online-correct-alert" role="alertdialog" aria-label="${esc(t('Correction request'))}">
          <div class="online-correct-head">
            <span class="online-correct-title"><span class="online-correct-bell" aria-hidden="true">🔔</span> ${t('Correction request')}</span>
            <b class="correct-sec">${sec}s</b>
          </div>
          <div class="online-correct-diff">${pc.ev == null ? t('{name} says {old} should not count.', {
            name: esc(fromName),
            old: `<b>${esc(formatEvLabel(pc.oldEv))}</b>`,
          }) : t('{name} says the dart was {new}, not {old}.', {
            name: esc(fromName),
            old: `<b>${esc(formatEvLabel(pc.oldEv))}</b>`,
            new: `<b>${esc(formatEvLabel(pc.ev))}</b>`,
          })}</div>
          <div class="online-correct-bar"><span style="width:${pct}%"></span></div>
          <span class="online-correct-acts">
            <button class="primary" data-act="online-correct-accept">${t('Accept')}</button>
            <button class="ghost" data-act="online-correct-reject">${t('Reject')}</button>
          </span>
        </div>`);
      }
    } else if (onlineEdit) {
      if (onlineEdit.mode === 'edit') {
        parts.push(`<div class="online-banner info online-correct-banner" role="status">
          <span>${t('Edit Dart {n} ({dart}): tap the board to replace', {
            n: onlineEdit.slotNum,
            dart: `<b>${esc(formatEvLabel(onlineEdit.ev))}</b>`,
          })}</span>
          <span class="online-correct-acts">
            <button class="ghost" data-act="online-edit-remove">${t('Remove')}</button>
            <button class="ghost" data-act="online-edit-cancel">${t('Cancel')}</button>
          </span>
        </div>`);
      } else if (onlineEdit.mode === 'correct') {
        const prev = match.online.prevVisit;
        if (onlineEdit.index == null && prev) {
          const btns = [];
          let dartNum = 0;
          for (let idx = prev.start; idx < prev.end && idx < match.log.length; idx++) {
            const ev = match.log[idx];
            if (ev?.t === 'dart') {
              dartNum++;
              btns.push(`<button class="ghost" data-act="online-correct-pick" data-idx="${idx}" data-slot="${dartNum}">${t('Dart {n}', { n: dartNum })}: ${esc(dartLabel(ev))}</button>`);
            } else if (ev) {
              btns.push(`<button class="ghost" data-act="online-correct-remove" data-idx="${idx}">${t('Remove visit')}</button>`);
            }
          }
          parts.push(`<div class="online-banner info online-correct-banner" role="status">
            <span>${t('Fix last visit:')}</span>
            <span class="online-correct-acts">${btns.join('')}<button class="ghost" data-act="online-edit-cancel">${t('Cancel')}</button></span>
          </div>`);
        } else if (onlineEdit.index != null) {
          parts.push(`<div class="online-banner info online-correct-banner" role="status">
            <span>${t('Fix Dart {n} ({dart}): tap the board to replace', {
              n: onlineEdit.slotNum,
              dart: `<b>${esc(formatEvLabel(onlineEdit.ev))}</b>`,
            })}</span>
            <span class="online-correct-acts">
              <button class="ghost" data-act="online-correct-remove" data-idx="${onlineEdit.index}">${t('Remove dart')}</button>
              <button class="ghost" data-act="online-edit-cancel">${t('Cancel')}</button>
            </span>
          </div>`);
        }
      }
    }
  }
  parts.push(leagueBannerHtml(match));
  if (onlineToast && Date.now() < onlineToast.until) {
    parts.push(`<div class="online-banner ${onlineToast.bad ? 'bad' : 'info'}" role="status">${esc(onlineToast.text)}</div>`);
  }
  return parts.join('');
}
function localEditBannerHtml(phoneUi) {
  if (!localEdit || !match || isOnlineMatch(match)) return '';
  if (localEdit.mode === 'pick') {
    const btns = (localEdit.darts || []).map((d, i) =>
      `<button class="ghost" data-act="local-edit-slot" data-idx="${d.idx}" data-slot="${i + 1}">${phoneUi ? `<span class="nth">${t('Dart {n}', { n: i + 1 })}: </span>` : `${t('Dart {n}', { n: i + 1 })}: `}${esc(dartLabel(d.ev))}</button>`
    ).join('');
    return `<div class="online-banner info online-correct-banner" role="status">
      <span>${t('Fix last visit:')}</span>
      <span class="online-correct-acts">${btns}<button class="ghost" data-act="local-edit-cancel">${t('Cancel')}</button></span>
    </div>`;
  }
  return `<div class="online-banner info online-correct-banner" role="status">
    <span>${t('Edit Dart {n} ({dart}): tap the board to replace', {
      n: localEdit.slotNum,
      dart: `<b>${esc(formatEvLabel(localEdit.ev))}</b>`,
    })}</span>
    <span class="online-correct-acts">
      <button class="ghost" data-act="local-edit-miss">${t('Miss')}</button>
      <button class="ghost" data-act="local-edit-remove">${t('Remove')}</button>
      <button class="ghost" data-act="local-edit-cancel">${t('Cancel')}</button>
    </span>
  </div>`;
}
const bounceAsking = () => !!bouncePrompt && bouncePrompt.id === match?.id && bouncePrompt.at === match.log.length && Date.now() < bouncePrompt.until;
function bounceBannerHtml() {
  if (!bounceAsking()) {
    bouncePrompt = null;
    return '';
  }
  return `<div class="online-banner warn online-correct-banner" role="status">
    <span>${t('Bounce-out?')}</span>
    <span class="online-correct-acts">
      <button class="primary" data-act="bounce-miss">${t('Count as Miss')}</button>
      <button class="ghost" data-act="bounce-ignore">${t('Ignore')}</button>
    </span>
  </div>`;
}
export function onBounce() {
  if (screen !== 'game' || !match || warmupActive(match) || pullWaiting() || botUp() || onlineWait()) return false;
  if (cameraWaiting() || turnWaiting() || (removal?.match === match && Date.now() < removal.until)) return false;
  const s = compute(match);
  if (s.winner != null || s.turnOver || s.turn.length >= 3) return false;
  bouncePrompt = { id: match.id, at: match.log.length, until: Date.now() + 12000 };
  renderGame();
  return true;
}
function localVisitDartsFor(m, count) {
  if (!m || isOnlineMatch(m) || !count) return [];
  const out = [];
  for (let idx = m.log.length - 1; idx >= 0 && out.length < count; idx--) {
    const ev = m.log[idx];
    if (ev?.t === 'tick') continue;
    if (ev?.t !== 'dart' || ev.src === 'bot') break;
    out.push({ idx, ev });
  }
  out.reverse();
  return out.length === count ? out : [];
}
function finishLocalEdit(prevWon, hadPull, hadHeld) {
  localEdit = null;
  flash = null;
  clearTurnWait();
  const game = gameById(match.gameId);
  const after = compute(match);
  if (after.winner == null && hadPull && (!after.turn.length || after.turnOver) && match.log.length > 0 && match.log.at(-1)?.t === 'dart') {
    const beforeLast = compute({ ...match, log: match.log.slice(0, -1) });
    pullWait = { ...pullWait, at: match.log.length, preview: buildPullPreview(game, beforeLast, after, match.log.at(-1)) };
  } else {
    pullWait = null;
  }
  if (after.winner == null && hadHeld && !after.turn.length && match.log.length > 0 && match.log.at(-1)?.t === 'dart') {
    const beforeLast = compute({ ...match, log: match.log.slice(0, -1) });
    const darts = [...beforeLast.turn, match.log.at(-1)];
    held = {
      at: match.log.length,
      player: beforeLast.current,
      darts,
      total: darts.reduce((sum, d) => sum + value(d), 0),
      bust: after.bust != null || after.noOut != null,
      until: Date.now() + Math.max(1, visitHoldSecs()) * 1000,
    };
  } else {
    held = null;
  }
  dropSlips();
  forgetEnded(match.id);
  dropPictures();
  if (after.winner != null) {
    gameEvent('game_end', 'finished');
    endedHere();
    recordPracticeDay(store);
    if (match.opts?.routine) recordWarmupStep(store, WARMUP_STEPS[match.opts.routine.step]?.gameId ?? match.gameId);
  }
  store.set('match', match);
  queueSync();
  savePractice(store, match, after);
  if (prevWon && after.winner == null) {
    if (match.opts?.tournament) onMatchUndone(match);
    if (match.opts?.career) onCareerUndone(match);
  } else if (!prevWon && after.winner != null) {
    if (match.opts?.tournament) onMatchWon(match);
    if (match.opts?.career) onCareerWon(match);
  }
  renderGame();
}
export function commitLocalBoardEdit(d) {
  if (!localEdit || localEdit.index == null || !match || isOnlineMatch(match)) return;
  const idx = localEdit.index;
  if (idx < 0 || idx >= match.log.length || match.log[idx]?.t !== 'dart') {
    localEdit = null;
    return renderGame();
  }
  const prevWon = compute(match).winner != null;
  const hadPull = pullWaiting();
  const hadHeld = holding();
  const oldEv = match.log[idx];
  const newEv = { t: 'dart', seg: d.seg, mult: d.mult, ts: oldEv.ts ?? Date.now(), src: d.src ?? 'tap' };
  if (d.x != null && d.y != null) { newEv.x = d.x; newEv.y = d.y; }
  match.log = editedLog(match, idx, newEv).log;
  tracker.undone(match.id, oldEv);
  tracker.entered(match.id, newEv);
  finishLocalEdit(prevWon, hadPull, hadHeld);
}
// The dart being put right is still the one in the log. (By what it is, not which object: a sync that ends meanwhile
// gives the app a fresh copy of the match, app.js synced.)
const stillThere = d => JSON.stringify(match.log[d.idx ?? d.index]) === JSON.stringify(d.ev);
export const localEditing = () => !!localEdit && localEdit.index != null && !!match && !isOnlineMatch(match);
export function localGameAct(act, dataset = {}) {
  if (act === 'bounce-miss') {
    bouncePrompt = null;
    if (!match || botUp() || onlineWait() || pullWaiting() || compute(match).turnOver) return renderGame();
    return push({ t: 'dart', seg: 0, mult: 0, src: 'miss' });
  }
  if (act === 'bounce-ignore') {
    bouncePrompt = null;
    return renderGame();
  }
  if (!match || isOnlineMatch(match)) return;
  bouncePrompt = null;
  if (act === 'local-fix-open') {
    const s = compute(match);
    const prev = previousVisit(s);
    const darts = prev && !prev.typed ? localVisitDartsFor(match, prev.darts.length) : [];
    if (!darts.length) return;
    localEdit = { mode: 'pick', darts };
    return renderGame();
  }
  if (act === 'local-edit-slot') {
    const idx = +dataset.idx;
    const slotNum = +dataset.slot || 1;
    const ev = match.log[idx];
    if (!ev || ev.t !== 'dart' || ev.src === 'bot') return;
    localEdit = localEdit && localEdit.index === idx ? null : { index: idx, slotNum, ev };
    return renderGame();
  }
  if (act === 'local-edit-cancel') {
    localEdit = null;
    return renderGame();
  }
  if (act === 'local-edit-miss') {
    if (!localEdit) return;
    return commitLocalBoardEdit({ seg: 0, mult: 0, src: 'miss' });
  }
  if (act === 'local-edit-remove') {
    const idx = localEdit?.index;
    if (!Number.isInteger(idx) || idx < 0 || idx >= match.log.length || match.log[idx]?.t !== 'dart') {
      localEdit = null;
      return renderGame();
    }
    const prevWon = compute(match).winner != null;
    const oldEv = match.log[idx];
    match.log.splice(idx, 1);
    tracker.undone(match.id, oldEv);
    return finishLocalEdit(prevWon, false, false);
  }
}
function syncOnlineGraceTimer() {
  clearOnlineGraceTimer();
  if (screen !== 'game' || !isOnlineMatch(match) || match.online.status !== 'playing' || !connected) return;
  const disc = disconnectedOpponentSeat(match);
  if (!disc || disc.graceUntil == null || disc.graceUntil <= Date.now()) return;
  const roomId = match.online.roomId;
  onlineGraceTick = setInterval(() => {
    if (screen !== 'game' || !isOnlineMatch(match) || match.online.roomId !== roomId || match.online.status !== 'playing' || !connected) {
      clearOnlineGraceTimer();
      return;
    }
    const cur = disconnectedOpponentSeat(match);
    if (!cur || cur.graceUntil == null) {
      clearOnlineGraceTimer();
      renderGame();
      return;
    }
    const leftSec = Math.ceil((cur.graceUntil - Date.now()) / 1000);
    if (leftSec <= 0) {
      clearOnlineGraceTimer();
      renderGame();
      return;
    }
    const el = document.querySelector('.online-banner b');
    if (el) el.textContent = fmtGrace(leftSec);
  }, 1000);
}
function syncOnlineHoldTimer() {
  clearOnlineHoldTimer();
  if (screen !== 'game' || !isOnlineMatch(match) || !onlineHolding(match)) return;
  const roomId = match.online.roomId;
  onlineHoldTick = setInterval(() => {
    if (screen !== 'game' || !isOnlineMatch(match) || match.online.roomId !== roomId || !onlineHolding(match)) {
      clearOnlineHoldTimer();
      if (screen === 'game' && match) renderGame();
      return;
    }
    const el = document.querySelector('.visithold b');
    if (el) el.textContent = onlineHoldLeft(match);
  }, 250);
}
function syncOnlineCorrectTimer() {
  clearOnlineCorrectTimer();
  if (screen !== 'game' || !isOnlineMatch(match) || !match.online.pendingCorrection) return;
  const roomId = match.online.roomId;
  onlineCorrectTick = setInterval(() => {
    const pc = match?.online?.pendingCorrection;
    if (screen !== 'game' || !isOnlineMatch(match) || match.online.roomId !== roomId || !pc) {
      clearOnlineCorrectTimer();
      return;
    }
    const sec = Math.max(0, Math.ceil((pc.expiresAt - Date.now()) / 1000));
    const el = document.querySelector('.online-banner .correct-sec');
    if (el) el.textContent = el.closest('.online-correct-alert') ? `${sec}s` : sec;
    const bar = document.querySelector('.online-correct-bar > span');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Math.round(((pc.expiresAt - Date.now()) / 15000) * 100)))}%`;
    if (sec <= 0) clearOnlineCorrectTimer();
  }, 250);
}
export function commitOnlineBoardEdit(d) {
  if (!onlineEdit || !isOnlineMatch(match) || onlineEdit.index == null) return;
  const idx = onlineEdit.index;
  if (idx < 0 || idx >= match.log.length) { onlineEdit = null; return renderGame(); }
  const newEv = sanitizeEv({ t: 'dart', seg: d.seg, mult: d.mult, x: d.x, y: d.y, ts: Date.now(), src: 'tap' });
  const outcome = () => {
    const { log, cut } = editedLog(match, idx, newEv);
    const tentative = compute({ ...match, log });
    const finished = tentative.winner != null;
    const start = Math.min(match.online.visitStart ?? 0, idx);
    const ended = !sameVisit(tentative, compute({ ...match, log: match.log.slice(0, start) }));
    return { cut, nextSeat: tentative.current, turnEnd: ended || finished, finished, winnerSeat: finished && tentative.winner >= 0 ? tentative.winner : null };
  };
  if (onlineEdit.mode === 'edit') {
    extendShotClock(10);
    online.enter('room.edit', { index: idx, ev: newEv, send: () => {
      if (!connected) return false;
      if (!canEditSent() || idx < (match.online.visitStart ?? 0) || match.log[idx]?.t !== 'dart') return null;
      const out = outcome();
      return online.sendEdit({
        baseSeq: match.online.seq ?? match.seq ?? 0,
        index: idx,
        ev: newEv,
        holdMs: out.turnEnd && !out.finished ? ONLINE_VISIT_HOLD_MS : 0,
        ...out,
      });
    } });
    watchSending();
  } else if (onlineEdit.mode === 'correct') {
    online.sendCorrectReq({ index: idx, ev: newEv, ...outcome() });
  }
  onlineEdit = null;
  renderGame();
}
export function onlineGameAct(act, dataset = {}) {
  if (!isOnlineMatch(match)) return;
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
  if (act === 'online-edit-slot') {
    if (!connected || !canEditSent()) return;
    const idx = +dataset.idx;
    const slotNum = +dataset.slot || 1;
    const ev = match.log[idx];
    if (!ev || ev.t !== 'dart') return;
    onlineEdit = onlineEdit?.mode === 'edit' && onlineEdit.index === idx ? null : { mode: 'edit', index: idx, slotNum, ev };
    return renderGame();
  }
  if (act === 'online-edit-cancel') {
    onlineEdit = null;
    return renderGame();
  }
  if (act === 'online-edit-remove') {
    const idx = onlineEdit?.index;
    onlineEdit = null;
    if (!connected || !canOnlineUndo(match.online, myId, match.log.length) || !Number.isInteger(idx)) {
      return renderGame();
    }
    enterOnlineUndo(idx);
    return renderGame();
  }
  if (act === 'online-correct-open') {
    if (!connected || !canRequestCorrection(match.online, myId, match.log.length)) return;
    onlineEdit = { mode: 'correct', index: null, slotNum: 0, ev: null };
    return renderGame();
  }
  if (act === 'online-correct-pick') {
    const idx = +dataset.idx;
    const slotNum = +dataset.slot || 1;
    const ev = match.log[idx];
    if (!ev || ev.t !== 'dart') return;
    onlineEdit = { mode: 'correct', index: idx, slotNum, ev };
    return renderGame();
  }
  if (act === 'online-correct-remove') {
    const idx = +dataset.idx;
    if (!Number.isInteger(idx) || idx < 0 || idx >= match.log.length) return;
    const tentativeLog = match.log.filter((_, i) => i !== idx);
    const tentative = compute({ ...match, log: tentativeLog });
    const nextSeat = match.online.prevVisit?.seat ?? tentative.current;
    online.sendCorrectReq({ index: idx, ev: null, nextSeat, finished: false, winnerSeat: null });
    onlineEdit = null;
    return renderGame();
  }
  if (act === 'online-correct-accept' || act === 'online-correct-reject') {
    const pc = match.online.pendingCorrection;
    if (!pc) return;
    online.sendCorrectRes({ reqId: pc.reqId, accept: act === 'online-correct-accept' });
    return;
  }
  if (act === 'online-react') {
    if (!connected) return;
    online.sendReact(dataset.code);
    return;
  }
  if (act === 'online-react-mute' || act === 'online-chat-mute') {
    if (isRandomMatch(match)) hiddenIn = { room: match.online.roomId, on: !reactionsHidden() };
    else {
      settings.muteReactions = !settings.muteReactions;
      saveSettings();
    }
    if (reactionsHidden()) {
      clearOnlineReaction();
      online.setChatOpen(false);
      online.markChatRead();
    }
    return renderGame();
  }
  if (act === 'online-rtc-mic') {
    rtc.toggleMic();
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
    rtc.retryAutoplay();
    return;
  }
  if (askStopCamera(act)) return;
  if (act === 'online-rtc-cam') {
    rtc.toggleCamera('cam');
    return;
  }
  if (act === 'online-rtc-multicam') {
    rtc.toggleCamera('multicam');
    return;
  }
  if (act === 'online-rtc-video-toggle') {
    rtc.toggleRemoteVideoCollapsed();
    return;
  }
  if (act.startsWith('online-chat-sheet')) return chatSheetAct(act);
  if (act === 'online-chat-toggle') {
    const input = document.getElementById('online-chat-input');
    if (input) onlineChatDraft = input.value;
    const nextOpen = online.setChatOpen(!online.chatOpen);
    renderGame();
    if (nextOpen) document.getElementById('online-chat-input')?.focus();
    return;
  }
  if (act === 'online-chat-send') {
    if (!connected) return;
    const input = document.getElementById('online-chat-input');
    const raw = input ? input.value : onlineChatDraft;
    onlineChatDraft = raw;
    const clean = cleanChatText(raw);
    if (!clean) return;
    if (online.sendChat(clean)) {
      onlineChatDraft = '';
      if (input) input.value = '';
      renderGame();
    }
    return;
  }
  if (act === 'online-rematch') {
    if (!connected || match.online.status !== 'finished') return;
    online.sendRematch(true);
    return;
  }
  if (act === 'online-rematch-cancel' || act === 'online-rematch-decline') {
    if (!connected || match.online.status !== 'finished') return;
    online.sendRematch(false);
    return;
  }
  if (act === 'online-dart-cams') {
    const hasCameras = hasCameraSeat(match.online, { localCameraActive: connected && cameraCount > 0 });
    const cur = settings.onlineDartCams == null ? hasCameras : Boolean(settings.onlineDartCams);
    settings.onlineDartCams = !cur;
    saveSettings();
    return renderGame();
  }
  if (act === 'online-dart-share') {
    settings.shareDartCams = settings.shareDartCams !== true;
    saveSettings();
    return renderGame();
  }
  if (act === 'online-dart-zoom') return zoomDartSnap(dataset.slot);
}
export function applyOnlineSnap(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg?.roomId && msg.roomId !== match.online.roomId) return;
  if (screen === 'game') renderGame();
}
// kind: why it came (online.js onRoom); 'load' when this player asked for the room.
export function applyOnlineState(room, kind = '') {
  if (!room || !gameById(room.gameId)) return;  // (a game newer than this app: every page of the match would fail)
  const myId = account.account?.id ?? online.getAccountId?.() ?? null;
  if (room.status === 'playing' || room.status === 'confirming' || room.status === 'finished' || room.status === 'disputed') {
    const switchedRoom = match?.online?.roomId && match.online.roomId !== room.id;
    const news = kind === 'load' || match?.online?.roomId !== room.id;
    onlineEdit = null;
    if (switchedRoom) {
      clearOnlineToast();
      clearOnlineReaction();
      revokeAllLocalDartSnaps();
      onlineChatDraft = '';
      lastConfirmedKey = '';
      gameBoard.statsToggled = null;
    } else if (room.status === 'finished' || room.status === 'disputed') {
      revokeAllLocalDartSnaps();
    } else {
      const dartCount = (room.log ?? []).slice(room.visitStart ?? 0).filter(e => e?.t === 'dart').length;
      if (dartCount === 0 && room.status !== 'confirming') revokeAllLocalDartSnaps();
      else {
        for (let i = dartCount; i < DART_SNAP_SLOTS; i++) revokeLocalDartSnap(i);
      }
    }
    const nextMatch = roomToMatch(room, myId);
    const begins = room.status === 'playing' && match?.online?.roomId !== room.id && !nextMatch.log.length;  // (not a reconnect)
    setMatch(nextMatch);
    if (begins) gameEvent('game_start');
    store.set('match', nextMatch);
    maybeConfirmOnline(nextMatch);
    if (room.status === 'finished') data.sync(true);
    if ((screen === 'online' && news) || screen === 'game') {  // (on any other page they are left where they are)
      const wasGame = screen === 'game';
      renderGame();
      mark(!wasGame);
    }
  }
}
export function applyOnlineEvent(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg.roomId && msg.roomId !== match.online.roomId) return;
  const prevTurnSeat = match.online.turnSeat ?? 0;
  const prevVisitStart = match.online.visitStart ?? match.log.length;
  // (A dart of the same visit, answered late, leaves the edit open: the next tap is still for it.)
  if (onlineEdit?.mode !== 'edit' || msg.turnSeat !== prevTurnSeat || msg.visitStart !== prevVisitStart || msg.status !== 'playing') onlineEdit = null;
  match.online.seq = msg.seq;
  if (msg.turnSeat != null) match.online.turnSeat = msg.turnSeat;
  if (msg.status != null) match.online.status = msg.status;
  if (msg.winnerSeat !== undefined) match.online.winnerSeat = msg.winnerSeat;
  if (msg.holdUntil !== undefined) match.online.holdUntil = msg.holdUntil;
  match.online.stalledAt = msg.stalledAt ?? null;
  if (msg.visitStart !== undefined) match.online.visitStart = msg.visitStart;
  if (msg.prevVisit !== undefined) match.online.prevVisit = msg.prevVisit ? { ...msg.prevVisit } : null;
  match.seq = msg.seq;
  push({ ...msg.ev, _remote: true });
  match.online.logLen = match.log.length;
  if (msg.ev?.t === 'dart') {
    const fromSeat = msg.fromSeat ?? prevTurnSeat;
    const dartVisitStart = (msg.turnSeat != null && msg.turnSeat !== prevTurnSeat && msg.prevVisit)
      ? msg.prevVisit.start
      : prevVisitStart;
    const visitKey = `${match.online.roomId}:${fromSeat}:${dartVisitStart}`;
    if (localDartSnapVisitKey && localDartSnapVisitKey !== visitKey) {
      revokeAllLocalDartSnaps();
    }
    const slot = match.log.slice(prevVisitStart).filter(e => e?.t === 'dart').length - 1;
    const myId = match.online.myAccountId ?? account.account?.id ?? null;
    if (
      slot >= 0 && slot < DART_SNAP_SLOTS && !isRandomMatch(match)
      && match.online.seats?.[fromSeat]?.controllerAccountId === myId
      && connected && cameraCount > 0
    ) {
      captureAndUploadOnlineDartSnap(msg.ev, slot, msg.seq, visitKey).catch(() => {});
    }
  } else if ((msg.ev?.t === 'next' || msg.ev?.t === 'bust') && msg.turnSeat != null && msg.turnSeat !== prevTurnSeat) {
    revokeAllLocalDartSnaps();
  }
  store.set('match', match);
  maybeConfirmOnline(match);
  if (match.online.status === 'finished') data.sync(true);
}
export function applyOnlineCorrectReq(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg.roomId && msg.roomId !== match.online.roomId) return;
  onlineEdit = null;
  match.online.pendingCorrection = {
    reqId: msg.reqId,
    fromSeat: msg.fromSeat,
    index: msg.index,
    ev: msg.ev,
    oldEv: msg.oldEv,
    expiresAt: msg.expiresAt,
  };
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
  const fromSeat = match.online.seats?.[msg.fromSeat];
  if (fromSeat?.controllerAccountId !== myId) {
    if (sfxOn()) sfx.bell();
    try { navigator.vibrate?.([120, 60, 120]); } catch { /* unsupported */ }
  }
  if (screen === 'game') renderGame();
}
export function applyOnlineCorrectRes(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg.roomId && msg.roomId !== match.online.roomId) return;
  match.online.pendingCorrection = null;
  onlineEdit = null;
  const text = msg.accepted
    ? t('Correction accepted')
    : msg.reason === 'timeout'
      ? t('Correction timed out')
      : t('Correction rejected');
  showOnlineToast(text, !msg.accepted);
}
// What the others send is hidden: a setting, for every room. Against somebody who was found for them it is for that match
// alone, as it would hide what friends write from then on.
let hiddenIn = { room: null, on: false };
export const reactionsHidden = () => (isRandomMatch(match) && hiddenIn.room === match.online.roomId ? hiddenIn.on : settings.muteReactions === true);
export function applyOnlineReact(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg.roomId && msg.roomId !== match.online.roomId) return;
  const tucked = chatTucked();
  if ((simpleOn() && !tucked) || reactionsHidden()) return;
  const pill = REACTION_PILLS.find(p => p.code === msg.code);
  if (!pill) return;
  const fromName = match.online.seats?.[msg.fromSeat]?.displayName ?? match.players?.[msg.fromSeat] ?? t('Player');
  if (tucked) return reactionNotice({ name: fromName, id: msg.fromAccountId ?? match.online.seats?.[msg.fromSeat]?.controllerAccountId }, pill);
  showOnlineSaid({ fromName, emoji: pill.emoji, label: pill.label }, 2500);
}
// What the other player has just sent, a reaction or a message, up for a moment over the scores.
function showOnlineSaid(said, ms) {
  onlineReaction = { ...said, seq: (onlineReaction?.seq ?? 0) + 1, until: Date.now() + ms };
  clearTimeout(onlineReactionTimer);
  onlineReactionTimer = setTimeout(() => {
    if (onlineReaction && Date.now() >= onlineReaction.until) onlineReaction = null;
    if (screen === 'game' && match) renderGame();
  }, ms + 50);
  if (screen === 'game') renderGame();
}
export function applyOnlineChat(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg?.roomId && msg.roomId !== match.online.roomId) return;
  if (reactionsHidden()) {
    online.markChatRead();
    return;
  }
  if (chatTucked()) return chatNotice();
  if (simpleOn()) return;
  if (screen === 'game') {
    const game = gameById(match.gameId);
    const s = compute(match);
    if (usingTv(game, s)) return;
    // Chat closed: on a phone its button is below the fold, so the message itself comes up.
    const said = online.chatOpen ? null : online.chat.at(-1);
    const myId = match.online.myAccountId ?? account.account?.id ?? null;
    if (said?.text && said.fromAccountId !== myId) return showOnlineSaid({ fromName: said.fromName || t('Player'), text: said.text }, 6000);
    renderGame();
  }
}
export function applyOnlineError(msg) {
  if (!match || !isOnlineMatch(match)) return;
  // (asked twice about the same visit of a match between strangers: the site takes that once)
  const text = msg?.code === 'correction_refused' ? t('You have already asked about this visit. It stays as it is.') : t(msg?.detail || msg?.code || '');
  if (text) showOnlineToast(text, true);
}
export function applyOnlineRematch(msg) {
  if (!match || !isOnlineMatch(match)) return;
  if (msg.roomId && msg.roomId !== match.online.roomId) return;
  match.online.rematch = {
    votes: Array.isArray(msg.votes) ? [...msg.votes] : [],
    needed: msg.needed ?? 2,
    declined: !!msg.declined,
    gone: !!msg.gone,
    fromSeat: msg.fromSeat ?? null,
    fromAccountId: msg.fromAccountId ?? null,
  };
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
  if (msg.declined && !msg.gone && msg.fromAccountId && msg.fromAccountId !== myId) {
    showOnlineToast(t('Rematch declined'), false);
    return;
  }
  if (screen === 'game') renderGame();
}
function onlineReactionToastHtml() {
  if (!isOnlineMatch(match) || simpleOn() || reactionsHidden()) return '';
  if (!onlineReaction || Date.now() >= onlineReaction.until || (onlineReaction.text && online.chatOpen)) return '';
  return `<div class="banter online-react${onlineReaction.text ? ' said' : ''}" data-seq="${onlineReaction.seq}" role="status">
    <div class="banter-head"><b>${esc(onlineReaction.fromName)}</b><span>${onlineReaction.text ? t('Chat') : t('Reaction')}</span></div>
    <div class="banter-text">${onlineReaction.text ? esc(onlineReaction.text) : `${onlineReaction.emoji} ${esc(t(onlineReaction.label))}`}</div>
  </div>`;
}
function onlineReactBarHtml(s, simple) {
  if (!isOnlineMatch(match) || simple) return '';
  const status = match.online.status;
  if (status !== 'playing' && status !== 'confirming' && status !== 'finished') return '';
  const isMyTurn = isMyOnlineTurn(match, s);
  const finished = s.winner != null || status === 'finished';
  if (!finished && isMyTurn) return '';
  const muted = reactionsHidden();
  const alone = isRandomMatch(match);  // (the reactions are all there is to talk with)
  if (!shouldShowReactions({ isOnline: true, simple, muted, isMyTurn, finished })) {
    return `<div class="online-react-bar muted"><button class="ghost online-react-mute" data-act="online-react-mute">${alone ? t('Show reactions') : t('Show chat & reactions')}</button></div>`;
  }
  const pills = REACTION_PILLS.map(p =>
    `<button class="online-react-pill" data-act="online-react" data-code="${p.code}" ${connected ? '' : 'disabled'}>${p.emoji} ${esc(t(p.label))}</button>`
  ).join('');
  return `<div class="online-react-bar">${pills}<button class="ghost online-react-mute" data-act="online-react-mute">${alone ? t('Hide reactions') : t('Hide chat')}</button></div>`;
}
// Against somebody found for them there is nothing else to open while they throw themselves; the button is there all the same.
const nothingToSend = s => `<p class="muted">${t('You can react while {name} throws.', { name: esc(s.players.find((_, i) => i !== s.current) ?? t('Player')) })}</p>`;
function onlineRtcHtml(simple, tv) {
  if (!isOnlineMatch(match) || isRandomMatch(match) || !shouldShowRtc({ isOnline: true, simple, tv }) || !rtc?.supported) return '';
  const status = match.online.status;
  if (status !== 'playing' && status !== 'confirming' && status !== 'finished') return '';
  const local = rtc.localState;
  const peers = rtc.peers;
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
  const remotePeers = Object.values(peers).filter(p => p.accountId !== myId);
  const hasRemoteAudio = remotePeers.some(p => p.audio);
  const videoPeers = remotePeers.filter(p => p.video);
  const hasAnyVideo = videoPeers.length > 0 || local.video;
  const hasMulti = connected && cameraCount > 0;
  const nameFor = aid => {
    const seat = (match.online.seats ?? []).find(s => s.controllerAccountId === aid && !s.isGuest)
      ?? (match.online.seats ?? []).find(s => s.controllerAccountId === aid);
    return seat?.displayName || t('Player');
  };

  const others = [...new Set((match.online.seats ?? []).map(s => s.controllerAccountId))].filter(aid => aid && aid !== myId);
  const only = others.length === 1 ? { name: esc(nameFor(others[0])) } : null;  // the one person this reaches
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

  return `<div class="online-rtc in-match">
    <div class="online-rtc-bar">${micPills}${remoteMutePill}${camPill}${multiPill}${videoTogglePill}</div>
    ${autoplayHtml}
    ${errHtml}
    ${tilesHtml}
  </div>`;
}
function onlineChatHtml(s, simple, tv) {
  if (!isOnlineMatch(match) || simple || tv) return '';
  const status = match.online.status;
  const report = foundHere() ? '' : reportPlayerButton() + blockPlayerButton();  // (there they are at the foot, in every view: safetyButton)
  const reportBar = report && `<div class="online-chat in-match muted"><div class="online-chat-bar">${report}</div></div>`;
  if (status === 'disputed') return reportBar;  // the chat is closed, but the scores may be what is wrong
  if (status !== 'playing' && status !== 'confirming' && status !== 'finished') return '';
  const muted = reactionsHidden();
  const isMyTurn = isMyOnlineTurn(match, s);
  const finished = s.winner != null || status === 'finished';
  const alone = isRandomMatch(match);
  if (finished && foundHere()) return '';  // (they are under the stars: foundRateHtml)
  if (alone || !shouldShowChat({ isOnline: true, simple, tv, muted })) {
    if (muted && !finished && isMyTurn) {
      return `<div class="online-chat in-match muted"><div class="online-chat-bar"><button type="button" class="ghost online-chat-mute" data-act="online-chat-mute">${alone ? t('Show reactions') : t('Show chat & reactions')}</button>${report}</div></div>`;
    }
    return reportBar;
  }
  const open = online.chatOpen;
  const unread = online.chatUnread;
  const msgs = online.chat;
  const myId = match.online.myAccountId ?? account.account?.id ?? null;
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
  return `<div class="online-chat in-match${open ? ' open' : ''}">
    <div class="online-chat-bar">
      <button type="button" class="ghost online-chat-toggle${open ? ' on' : ''}" data-act="online-chat-toggle" aria-expanded="${open}">${t('Chat')}${badge}</button>
      ${open && !finished && isMyTurn ? `<button type="button" class="ghost online-chat-mute" data-act="online-chat-mute">${t('Hide chat')}</button>` : ''}
      ${report}
    </div>
    ${open ? `<div class="online-chat-drawer">
      <div class="online-chat-list" role="log" aria-live="polite" aria-label="${esc(t('Room chat'))}">${listHtml}</div>
      <div class="online-chat-form">
        <input id="online-chat-input" class="online-chat-input" type="text" maxlength="${CHAT_MAX_CHARS}" autocomplete="off" placeholder="${esc(t('Send a message…'))}" value="${esc(onlineChatDraft)}" aria-label="${esc(t('Message'))}" ${connected ? '' : 'disabled'}>
        <button type="button" class="primary" data-act="online-chat-send" ${connected ? '' : 'disabled'}>${t('Send')}</button>
      </div>
    </div>` : ''}
  </div>`;
}
function onlineTurnPill(s) {
  if (!isOnlineMatch(match) || s.winner != null) return '';
  const status = match.online?.status;
  if (!connected || status === 'confirming' || status === 'disputed') return '';
  const curIdx = match.online.turnSeat ?? s.current;
  if (isMyOnlineTurn(match, s)) {
    const myId = match.online.myAccountId ?? account.account?.id ?? null;
    const mySeatCount = (match.online.seats ?? []).filter(seat => seat.controllerAccountId === myId).length;
    const label = mySeatCount > 1
      ? t('YOUR THROW · {name}', { name: esc(s.players[curIdx]) })
      : t('YOUR THROW');
    return `<span class="online-turn-pill mine">${label}</span>`;
  }
  return `<span class="online-turn-pill opp"><i class="online-pulse" aria-hidden="true"></i>${t('Throwing…')}</span>`;
}
function onlineSeatBadge(i) {
  const seat = match?.online?.seats?.[i];
  if (!seat) return '';
  const mode = seat.inputMode === 'multi-cam' ? 'multi-cam' : seat.inputMode === 'phone-beta' ? 'phone-beta' : 'manual';
  return ` <span class="online-badge ${mode}">${esc(inputBadgeLabel(mode))}</span>`;
}

// The level of the computer player whose throw it is in the game in progress, or null.
export const warmupActive = (m = match) => !!m?.warmup && !m.warmup.done;
export const botUp = (s = compute(match)) => warmupActive() ? null : s.winner == null ? match.bots?.[s.chooser ?? s.current] ?? null : null;
// The computer throws by itself, a dart at a time, whenever the game is on screen and it is its
// turn: renderGame() asks for the next dart each time it draws. Straight after a person's visit
// it holds off for a while, counting down on screen, so a wrongly scored dart can be put right
// (Undo) before it starts; "Throw now" skips the wait. The countdown is kept while the screen
// redraws, and starts again only when something new goes into the game.
// How long it holds off is a setting (Settings > In a game): 0 to 30 seconds, 8 unless
// changed. At 0 there is no wait and no countdown: it throws as it does after its own dart.
// A Career opponent takes up to a few seconds more, never the same: the setting is the least they wait.
export const BOT_WAIT = 2200;
const BOT_PACE = 1200;
export const BOT_HOLD_MAX = 30;  // seconds
export const BOT_HOLD_USUAL = 8;
export function botHoldSecs() {
  const n = Math.round(Number(settings.botHold ?? BOT_HOLD_USUAL));
  return Number.isFinite(n) ? Math.min(BOT_HOLD_MAX, Math.max(0, n)) : BOT_HOLD_USUAL;
}
export let botTimer = 0;
let botTick = 0;
let botHold = null;  // {at: match.log.length, due: time} while waiting after a person's visit
let focus = null;
let botDue = null;
let heldUp = null;  // { id, event, since }: a Career opponent ready to throw, and waiting for the caller
let landingWait = null;
let botFlight = false;  // the dart about to be drawn is the computer's: show it landing
export const botPullWaitOn = () => settings.botPullWait === true;
const botPullWaiting = (s = compute(match)) => botPullWaitOn() && !!botUp(s) && pullWaiting();
// Reviewing the end is local presentation only. The next dart can still be
// scored normally and undo never has to step over an acknowledgement.
function endReview(s) {
  if (isOnlineMatch(match) || warmupActive(match) || gameBoard.reviewedEvent === match.log.at(-1)) return null;
  return gameById(match.gameId).reviewBout?.(s);
}

export function startNextEnd() {
  if (!match || !endReview(compute(match))) return;
  gameBoard.reviewedEvent = match.log.at(-1);
  focus = null;
  clearTurnWait();
  endHold();
}

function botSoon() {
  clearTimeout(botTimer);
  clearInterval(botTick);
  if (screen !== 'game' || !match || cameraWaiting()) return;
  const s = compute(match);
  if (!botUp(s) || endReview(s)) { botHold = null; return; }
  if (botPullWaiting(s)) { botHold = null; return; }
  if (!botHolds(s)) {
    botHold = null;
    // A camera redraw must not restart the wait for the next bot dart.
    const delay = s.turn.length ? BOT_PACE : BOT_WAIT;
    const recapUntil = flash?.transition && flash.id === match.id ? flash.until : 0;
    // A Career opponent takes as long over each dart as a person would (opponents.js); every other one throws evenly.
    if (match.opts?.career && botDue?.event !== match.log.at(-1)) {
      botDue = null;
      const gap = opponentGap(match, s);
      if (gap) botDue = { event: match.log.at(-1), at: Math.max(Date.now() + gap, Math.max(focus?.until ?? 0, recapUntil || 0) + 340) };
    }
    if ((focus || recapUntil) && !botDue) botDue = { event: match.log.at(-1),
      at: Math.max(Date.now() + delay, Math.max(focus?.until ?? 0, recapUntil || 0) + 340) };
    const remaining = botDue && botDue.event === match.log.at(-1) ? botDue.at - Date.now() : delay;
    botTimer = setTimeout(botThrow, Math.max(0, remaining));
    return;
  }
  if (botHold?.at !== match.log.length) {
    const more = (match.opts?.career && opponentGap(match, s, true)) || 0;
    botHold = { at: match.log.length, due: Date.now() + botHoldSecs() * 1000 + more };
  }
  botTimer = setTimeout(botThrow, Math.max(0, botHold.due - Date.now()));
  botTick = setInterval(showBotHold, 250);
  showBotHold();
}
// Whether the computer's next dart waits on a person's visit just gone in.
const botHolds = s => botHoldSecs() > 0 && !!botUp(s) && !s.turn.length && match.log.length > 0
  && match.log.at(-1).src !== 'bot' && gameBoard.reviewedEvent !== match.log.at(-1) && !endReview(s);
const botHoldLeft = () => botHold ? Math.max(1, Math.ceil((botHold.due - Date.now()) / 1000)) : 0;
function showBotHold() {
  const el = document.querySelector('.bot-countdown b');
  if (el) el.textContent = botHoldLeft();
}
// Whether a Career opponent is letting the caller finish (not for ever: a voice can fail to say that it is done).
function callerSpeaking() {
  if (!match?.opts?.career || !speakingNow()) return false;
  const event = match.log.at(-1);
  if (heldUp?.id !== match.id || heldUp.event !== event) heldUp = { id: match.id, event, since: Date.now() };
  return Date.now() - heldUp.since < TALK_WAIT_MS;
}
// now: asked for ("Throw now"). Otherwise a Career opponent finishes what they are saying first, and lets the caller finish.
export function botThrow(now = false) {
  if (now !== true && (opponentTalking() || callerSpeaking())) {
    botTimer = setTimeout(botThrow, 150);
    return;
  }
  botDue = heldUp = null;
  clearInterval(botTick);
  botHold = null;
  if (screen !== 'game' || !match || cameraWaiting()) return;
  if (quitAsk || localEdit || botPullWaiting()) return botSoon();  // being asked whether to quit, editing, or waiting for pull-out
  const s = compute(match), level = botUp(s), game = gameById(match.gameId);
  if (!level || !game.bot || endReview(s)) return;
  botFlight = true;
  push({ t: 'dart', ...game.bot(s, botLevel(level), Math.random), src: 'bot' });
  botFlight = false;
}

// ---------- the visit's score, large ----------
// When a visit is over, what it scored (or Bust) takes over the players' scores for a couple of
// seconds, large, before they come back: easy to read from the oche when the voice can't be
// heard (a noisy pub). Games without a numeric total can provide a semantic recap instead.
// In the TV view, the thrower's score on the scoreboard shows it. End-of-game and phase banners
// take precedence unless a game opts its recap into displaying alongside a handoff.
// When using a camera, it can stay up until the person pulls their darts out (not for bots).
// Both are settings (Settings > In a game), on unless switched off.
export const FLASH_MS = 2200;
const flashDuration = f => f.duration ?? FLASH_MS;
let flash = null;  // {id, player, text, bust, until, onPull} while it is showing
let flashTimer = 0;
let pullWait = null;  // {id, at, sayOnPull, preview} while darts are still in the board after a camera visit ends
// A late empty-board event belongs to the completed visit. Never let it
// fill the new player's remaining slots with misses. Undo invalidates it.
let advancedVisit = null;
export const flashOn = () => settings.visitFlash !== false;
export const flashHoldOn = () => settings.flashHold !== false;
// The markup of the View sheet's options and what the sheet is called, from the latest render (app.js opens the sheet with them).
let viewOptsHtml = '', viewOptsTitle;
export const viewTitle = () => viewOptsTitle;
export const viewOptions = () => {
  if (isArcadeGame()) renderGame();  // the stage goes to 2D by itself where 3D fails: the switch must say so
  return viewOptsHtml;
};
export const simpleOn = () => settings.simple === true;
export const MENTAL_MATH_CHOICES = [0, 3, 4, 5];
export function mentalMathSecs() {
  const n = Math.round(Number(settings.mentalMath ?? 0));
  return MENTAL_MATH_CHOICES.includes(n) ? n : 0;
}
export const captionsOn = () => settings.captions === true;
export const learn501On = () => settings.learn501 === true;

let mathMask = null;  // {id, logLen, player, until}
let mathMaskTimer = 0;
function clearMentalMath() {
  clearTimeout(mathMaskTimer);
  mathMaskTimer = 0;
  mathMask = null;
}
let cancelTipVoice = null;
function clearTipVoice() {
  cancelTipVoice?.();
  cancelTipVoice = null;
}
export function revealMentalMath() {
  if (!mathMask) return;
  clearMentalMath();
  if (screen === 'game' && match) renderGame();
}
function startMentalMath(game, after, ev) {
  clearMentalMath();
  const secs = mentalMathSecs();
  if (!secs || !game?.left || after.winner != null || after.bust != null || after.noOut != null || after.legWon) return;
  if (ev.t !== 'dart' || ev.src === 'bot') return;
  if (!after.turn.length && after.players.length > 1) return;  // another player is up now
  mathMask = { id: match.id, logLen: match.log.length, player: after.current, until: Date.now() + secs * 1000 };
  mathMaskTimer = setTimeout(() => {
    mathMask = null;
    mathMaskTimer = 0;
    if (screen === 'game' && match) renderGame();
  }, secs * 1000);
}
const mathMaskActive = () => !!mathMask && mathMask.id === match?.id && mathMask.logLen === match?.log?.length && Date.now() < mathMask.until;

let voiceCaption = null;  // {text, until}
let voiceCaptionTimer = 0;
function updateCaptionDom() {
  const existing = document.querySelector('.caption-banner');
  if (!voiceCaption || Date.now() >= voiceCaption.until || !captionsOn() || screen !== 'game') {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.textContent = voiceCaption.text;
    return;
  }
  const host = document.querySelector('.side');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'caption-banner';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = voiceCaption.text;
  host.appendChild(el);
}
export function showCaption(text) {
  const clean = String(text ?? '').trim();
  if (!clean || !captionsOn()) return;
  clearTimeout(voiceCaptionTimer);
  voiceCaption = { text: clean, until: Date.now() + 3600 };
  updateCaptionDom();
  voiceCaptionTimer = setTimeout(() => {
    voiceCaption = null;
    voiceCaptionTimer = 0;
    updateCaptionDom();
  }, 3600);
}
const captionHtml = () => captionsOn() && voiceCaption && Date.now() < voiceCaption.until
  ? `<div class="caption-banner" role="status" aria-live="polite">${esc(voiceCaption.text)}</div>` : '';
const freeAvgOn = () => settings.freeAvg !== false;
// What summary() is told about how this viewer wants it (only Free Mode listens).
const summaryView = () => ({ average: freeAvgOn() });
const usingCamera = () => autoScoreOn() && (boardScoring() || phone.scoring());
export const pullWaiting = () => !!pullWait && pullWait.id === match?.id && pullWait.at === match?.log.length && usingCamera();
let calibration = null;
const cameraWaiting = () => !!calibration && calibration.match === match && usingCamera();
const waitTitle = () => calibration.state === 'clear_board' ? t('Remove darts') : t('Please wait');
const waitNote = () => calibration.state === 'clear_board'
  ? t('Early throw not scored. Clear the board.') : t('Calibrating cameras. Keep the board clear.');
export const cameraWaitMessage = () => cameraWaiting() ? { title: waitTitle(), note: waitNote() } : null;

export function syncHelperReadiness(hello) {
  if (!hello.helper || !hello.cameras) cameraReadiness('disconnect');
  else cameraReadiness(hello.board_readiness ?? 'ready');
}

export function cameraReadiness(state) {
  if (state === 'ready' || state === 'disconnect') {
    const pending = calibration;
    if (!pending) return;
    calibration = null;
    if (screen !== 'game' || match !== pending.match) return;
    if (pending.paused && match.pausedAt === pending.at && resumeMatch(match)) store.set('match', match);
    if (state === 'ready' && usingCamera() && !pullWaiting() && !botUp() && !onlineWait() && compute(match).winner == null) {
      removalNotice(t('✓ Ready to throw'));
      say(pending.speech || t('Ready to throw'));
    }
    renderGame();
    return;
  }
  if (!['waiting', 'clear_board'].includes(state) || screen !== 'game' || !match ||
      !autoScoreOn() || !boardScoring()) return;
  if (!cameraWaiting()) {
    const at = Date.now();
    calibration = { match, at, paused: pauseMatch(match, at), speech: '' };
    clearTurnWait();
  }
  calibration.state = state;
  renderGame();
}
// Keep a walk-up from generating a bounce prompt. Never suppress a scored dart.
// A keyboard handoff or a bot starting can release the visit before physical removal.
const awaitingClear = new WeakSet();
// The visit the cameras last saw a dart in: {match, start}, start being its first dart's place in throws.
// Kept apart from the log, where a camera dart put right by hand no longer says it was one.
let seenVisit = null;
const visitFrom = s => s.throws.length - (s.turnOver ? 0 : s.turn.length);
const cameraVisit = s => s.turn.some(d => d.src === 'cam') || (seenVisit?.match === match && seenVisit.start === visitFrom(s));
let removal = null;
export function cameraPhase() {
  if (cameraWaiting()) return calibration.state === 'clear_board' ? 'remove' : 'wait';
  if (removal?.match === match && removal.phase) return removal.phase;
  return pullWaiting() ? 'remove' : '';
}
function removalNotice(message, phase = '') {
  const notice = { match, message, phase, until: Date.now() + 2200 };
  removal = notice;
  setTimeout(() => {
    if (removal !== notice) return;
    removal = null;
    if (screen === 'game' && match) {
      showRemovalStatus(compute(match));
      if (phase) refreshStatus();
    }
  }, 2200);
  showRemovalStatus();
  if (phase) refreshStatus();
}
function showRemovalStatus(s) {
  const el = document.querySelector('.takeout-status');
  if (!el) return;
  const wait = document.querySelector('.camera-wait');
  if (wait) {
    wait.hidden = !cameraWaiting();
    const content = wait.hidden ? '' : `<strong>${esc(waitTitle())}</strong><span>${esc(waitNote())}</span>`;
    if (wait.innerHTML !== content) wait.innerHTML = content;
  }
  if (cameraWaiting()) { el.textContent = ''; return; }
  const notice = removal?.match === match ? removal.message : '';
  const keep = s?.winner == null && match?.gameId === 'golf' && !pullWaiting() && s?.turn.some(d => d.src === 'cam') && usingCamera();
  const said = flash?.onPull && !document.querySelector('.game.phone');  // by the flash's own panel, which a phone's layout has not
  el.textContent = notice || (pullWaiting() && !said ? t('Pull darts out to continue')
    : keep ? t('Pull darts to keep this shot') : '');
}

// Only a camera event can confirm a clear board. Space, a disconnect and
// the manual override also release holds, but are not physical takeouts.
// Pulling one or two darts ends the visit: the darts not seen count as misses,
// and Undo opens it again. byHand false: the last dart in the board dropped out
// by itself, so whoever is throwing still has darts to throw.
// With the feature 'pullOut' off it is as released: any takeout ends a visit with darts in it,
// tapped ones too, the warm-up takes no notice, and the notice says only that the board is clear.
export function cameraRemoval(clear, byHand = true) {
  if (!match || screen !== 'game') return;
  const pullOut = featureOn('pullOut');
  if (warmupActive(match)) {
    if (pullOut && clear && byHand && match.warmup.turn.some(d => d.src === 'cam')) push({ t: 'next' });
    return;
  }
  const ahead = aheadMatch(), s = compute(ahead);
  // A delayed removal from the previous visit must not end the next player's turn.
  const lateTakeout = advancedVisit && advancedVisit.id === match.id
    && match.log[advancedVisit.index]?.ts === advancedVisit.ts;
  const active = !lateTakeout && !botUp(s) && !onlineWait(match, s) && s.winner == null
    && (s.turnOver || (s.turn.length > 0 && (!pullOut || cameraVisit(s))));
  if (!active && !pullWaiting() && !onlineHolding(match) && !flash?.onPull && !awaitingClear.has(match)) return;
  const dismissBounce = !!bouncePrompt;
  bouncePrompt = null;
  if (!clear) {
    if (dismissBounce) renderGame();
    removalNotice(t('Dart removed · Waiting for a clear board'), 'partial');
    return;
  }
  if (pullOut && active && !s.turnOver && !byHand) {
    if (dismissBounce) renderGame();
    removalNotice(t('Dart dropped out · Keep throwing, or end the turn'));
    return;
  }
  // The misses the engine is about to fill the visit with (none in Golf, which keeps the shot).
  const missed = pullOut && active && !s.turnOver
    ? compute({ ...ahead, log: [...ahead.log, { t: 'next' }] }).throws.length - s.throws.length : 0;
  awaitingClear.delete(match);
  onTakeout({ render: false });
  if (active) push({ t: 'next' }, true);
  else renderGame();
  removalNotice(missed ? tp(missed, '✓ Board clear · {n} dart counted as a miss', '✓ Board clear · {n} darts counted as misses')
    : t('✓ Board clear'), 'clear');
}

export function onTakeout({ render = true } = {}) {
  advancedVisit = null;
  const hadOnlineHold = connected && isOnlineMatch(match) && onlineHolding(match) && isMyOnlineTurn(match);
  const hadFlash = !!flash?.onPull;
  const hadPull = !!pullWait && pullWait.id === match?.id;
  if (hadPull) removalNotice('');
  if (!hadFlash && !hadPull && !hadOnlineHold) return false;
  localEdit = null;
  bouncePrompt = null;
  if (hadFlash) {
    // A quick takeout can precede the recap. Still give it its normal reading time.
    flash = landingWait?.preview && landingWait.event === match.log.at(-1) && Date.now() < landingWait.until
      ? { ...flash, onPull: false, until: landingWait.until + flashDuration(flash) } : null;
    clearTimeout(flashTimer);
    flashTimer = 0;
  }
  const s = match ? compute(match) : null;
  const speech = hadPull && s && !s.turn.length && !s.turnOver ? pullWait.sayOnPull : '';
  pullWait = null;
  if (hadOnlineHold) online.sendHandoff();
  if (speech && cameraWaiting()) calibration.speech = speech;
  else if (speech && screen === 'game' && match) say(speech);
  if (render && screen === 'game' && match) renderGame();
  return true;
}
function buildPullPreview(game, before, after, ev) {
  const p = before.current;
  const bust = after.bust != null;
  const noOut = after.noOut != null;
  const preview = {
    ...after,
    current: p,
    round: before.round,
    turn: [...before.turn, ev],
    turnOver: true,
    note: bust ? 'BUST' : noOut ? 'NO_OUT' : '',
  };
  const keepTarget = keys => {
    const done = bust || noOut ? Math.ceil((before.used[p] + 1) / 3) * 3 : before.used[p] + 1;
    Object.assign(preview, {
      target: [...before.target],
      left: before.left.map((l, i) => (i === p ? (bust ? before.turnStartLeft : Math.max(0, l - value(ev))) : l)),
      used: before.used.map((u, i) => (i === p ? done : u)),
    });
    for (const k of keys) preview[k] = before[k];
  };
  if (game.id === 'c121' && (after.results[p].length > before.results[p].length || after.legsPlayed > before.legsPlayed)) {
    keepTarget(['results', 'checks', 'streak', 'bestStreak', 'highest', 'legs', 'legDone', 'legsPlayed', 'lastLeg']);
  } else if (game.id === 'rcheckout' && after.tried[p] > before.tried[p]) {
    keepTarget(['made', 'tried', 'dartsMade', 'last']);
  } else if (game.id === 'x01' && after.legWon) {
    Object.assign(preview, {
      score: before.score.map((sc, i) => (i === p ? 0 : sc)),
      legs: before.legs,
      sets: before.sets,
    });
  }
  const extra = game.pullPreview?.(before, after, ev);
  if (extra) Object.assign(preview, extra);
  return preview;
}
function visitFlash(game, before, after, outcome) {
  if (!flashOn()) return null;
  if (outcome) return outcome.flash && { ...outcome.flash, custom: true };
  const feedback = game.visitFeedback?.(before, after);
  if (after.winner != null && !feedback?.showOnFinish) return null;
  if (after.bust != null) return { player: after.bust, text: t('Bust'), bust: true, bustOne: after.bustReason === 'one' };
  if (after.noOut != null) return { player: after.noOut, text: t("Can't check out"), bust: true, noOut: true };
  if (feedback) return { ...feedback, custom: true, board: null, stage: null };
  if (after.lastVisit) {
    if (game.showTotal === false) return null;
    return { player: after.lastVisit.player, text: after.lastVisit.total };
  }
  if (game.showTotal === false) return null;
  if (after.turnOver && !before.turnOver) return { player: after.current, text: after.turn.reduce((t, d) => t + value(d), 0) };
  return null;
}
// What player i's score on the TV scoreboard shows just now: the visit's flash, or their score as usual.
const bigOf = (i, usual) => flash?.player === i
  ? `<span class="flash${flash.bust ? ' bust' : ''}${flash.noOut ? ' noout' : ''}">${esc(String(flash.text))}</span><span class="tv-usual">${usual}</span>` : usual;
// How wide a word is, in letters: a Japanese one takes the room of two.
const letters = text => [...String(text)].reduce((n, c) => n + (c > '\u2e80' ? 2 : 1), 0);
// The panel that stands in for the player cards while the flash is on.
const flashHtml = (s, game, darts = [], nextText = flash.next) => {
  const n = typeof flash.text === 'number' ? flash.text : 0;
  const cls = flash.custom ? (flash.celebrate ? 'sports-visit max' : 'sports-visit') : flash.bust ? `bust${flash.noOut ? ' noout' : ''}` : n >= 180 ? 'max' : n >= 100 ? 'ton' : '';
  const base = flash.custom ? flash.small : flash.noOut ? t('Not enough darts left')
    : flash.bustOne ? t('Left 1 — you cannot finish on a double from 1')
    : flash.bust ? t('Scores nothing')
    : n >= 180 ? t('Maximum!') : n >= 140 ? t('Ton forty!') : n >= 100 ? t('Ton+!') : n === 0 ? t('No score') : t('Scored this visit');
  const fresh = game.freshTarget?.(s);
  const sub = !base ? '' : flash.custom ? base : fresh ? `${base} · ${t('New target: {target}', { target: fresh.next })}` : base;
  const chips = darts.length ? `<div class="vflash-darts">${darts.map(d => `<span>${esc(dartLabel(d))}</span>`).join('')}</div>` : '';
  const next = nextText ? `<div class="vflash-next">${esc(nextText)}</div>` : '';
  const pull = flash.onPull ? `<div class="vflash-pull">${t('Pull darts out to continue')}</div>` : '';
  return `<div class="vflash ${cls}" style="--n:${letters(flash.text)}">
  ${s.players.length > 1 ? `<div class="name">${playerFlag(flash.player)}${esc(s.players[flash.player])}</div>` : ''}
  <div class="big">${esc(String(flash.text))}</div>${chips}${sub ? `<div class="small">${esc(String(sub))}</div>` : ''}${next}${pull}</div>`;
};
// Prominent remaining/target card for the current thrower in TV view, where player cards are along the bottom.
const tvRemainHtml = (game, s, hintText, coClass = '', masked = false) => {
  const sum = game.summary(s, s.current, summaryView());
  const head = [
    s.players.length > 1 ? `${playerFlag(s.current)}${esc(s.players[s.current])}` : '',
    game.left ? t('Remaining') : (s.players.length > 1 ? '' : esc(t(game.name))),
  ].filter(Boolean).join(' · ');
  const bigVal = masked ? `<button type="button" class="math-mask" data-act="math-reveal" title="${esc(t('Tap to reveal'))}">···</button>` : sum.big;
  const need = hintText ? `<div class="tvremain-need${coClass}">${esc(hintText)}</div>` : '';
  const showMeta = !masked && sum.small && (!hintText || game.id === 'c121' || game.id === 'rcheckout' || !game.left);
  const meta = showMeta ? `<div class="tvremain-meta">${esc(sum.small)}</div>` : '';
  const score = coClass && need
    ? `<div class="score-row"><div class="big">${bigVal}</div>${need}</div>`
    : `<div class="big">${bigVal}</div>${need}`;
  const tvOnlineStrip = isOnlineMatch(match)
    ? `<div class="tv-online-strip"><span class="tv-link-dot ${connected ? 'ok' : 'bad'}" aria-hidden="true"></span><span>${connected ? t('Online') : t('Reconnecting…')}</span>${onlineSeatBadge(onlineHolding(match) ? (match.online.turnSeat ?? s.current) : s.current)}</div>`
    : '';
  return `<div class="tvremain" role="status">
    ${head || isOnlineMatch(match) ? `<div class="name">${head}${onlineTurnPill(s)}</div>` : ''}
    ${tvOnlineStrip}
    ${score}${meta}
  </div>`;
};
// Simple mode: shows only what is remaining, potential checkout, and the score on this visit.
const simpleHtml = (game, s, { tv, pad, inSlots, total, noteText, hintText, coClass, left, renderTray, masked }) => {
  const sum = game.summary(s, s.current, summaryView());
  const bigVal = masked ? `<button type="button" class="math-mask" data-act="math-reveal" title="${esc(t('Tap to reveal'))}">···</button>` : sum.big;
  const head = [
    s.players.length > 1 ? `${playerFlag(s.current)}${esc(s.players[s.current])}` : '',
    game.left ? t('Remaining') : (s.players.length > 1 ? '' : esc(t(game.name))),
  ].filter(Boolean).join(' · ');
  const need = hintText ? `<div class="simple-co${coClass}">${esc(hintText)}</div>` : '';
  // What is left in Cricket is which numbers: the marks say so, with everybody's score at the end of their row.
  // (No flags: on a phone there would be room for one, or for the name.)
  const marks = featureOn('newDefaults') && game.simplePanel?.(s, s.players.map(esc), tv) || '';
  const showMeta = sum.small && !hintText && !marks && (game.id === 'c121' || game.id === 'rcheckout' || !game.left);
  const meta = showMeta || sum.detail ? `<div class="simple-meta">${esc(sum.detail ?? sum.small)}</div>` : '';
  // On a phone this card is laid out to be short (nobar, style.css). The TV view has the others' scores, and the legs, in
  // the bar under the board: a phone has no room for that bar, so there the card stands in for it. The sports have a
  // layout of their own for all that.
  const nobar = game.collection !== 'world-of-sports';
  const rows = tv && nobar && game.tv ? s.players.map((_, i) => game.tv(s, i)) : [];
  const curAvg = rows[s.current]?.average;
  const avgHtml = curAvg != null ? `<span class="in-bar simple-avg">${esc(t('avg {avg}', { avg: curAvg }))}</span>` : '';
  const won = (label, key) => `<span class="in-bar">${label}: ${rows.map((r, i) => `${esc(s.players[i])} <b>${r[key]}</b>`).join(', ')}</span>`;
  const sets = rows[0]?.sets != null, legs = rows.length > 0 && (sets || s.opts.legs > 1);
  const others = !marks && (!tv || nobar) && s.players.length > 1
    ? `<div class="simple-others${tv ? ' in-bar' : ''}">${s.players.map((p, i) => i === s.current ? ''
      : `<span>${playerFlag(i)}${esc(p)}: <b>${esc(game.summary(s, i).big)}</b></span>`).filter(Boolean).join('')}${sets ? won(t('Sets'), 'sets') : ''}${legs ? won(t('Legs'), 'legs') : ''}</div>`
    : '';
  const visitScore = noteText || (game.showTotal === false ? '' : total);
  const darts = [0, 1, 2].map(i => inSlots[i]
    ? `<span>${dartLabel(inSlots[i])}</span>`
    : `<span class="empty${i === s.turn.length && s.winner == null && !s.turnOver ? ' next' : ''}">–</span>`).join('');
  const visitBox = pad && !s.turn.length && !held ? '' : `<div class="simple-visit">
    <div class="simple-visit-head"><span>${t('This visit')}</span><span class="muted">${left}</span></div>
    <div class="simple-visit-main">
      ${visitScore === '' ? '' : `<div class="simple-visit-score${noteText ? ' bust' : ''}">${visitScore}</div>`}
      <div class="simple-visit-darts">${darts}</div>
    </div>
  </div>`;
  return `<div class="simple-board">
    <div class="simple-rem${nobar ? ' nobar' : ''}${marks ? ` marked" style="--rows:${s.players.length};--len:${Math.max(...s.players.map(p => p.length))}` : '" role="status'}">
      ${head || avgHtml || isOnlineMatch(match) ? `<div class="name">${head ? `<span class="simple-head">${head}</span>` : ''}${onlineTurnPill(s)}${avgHtml}</div>` : ''}
      <div class="big">${bigVal}</div>
      ${need}${meta}${others}${marks && `<div class="simple-marks">${marks}</div>`}
    </div>
    ${renderTray(visitBox)}
  </div>`;
};

// The TV view's close-up of a double takes in the numbers of the beds either side (197 mm out,
// board.js), so they read whole where the box it is shown in is wider than it is tall. A close-up
// already big enough keeps its size.
const withNeighbours = cam => {
  if (cam?.mode !== 'double') return cam;
  const [x, y, was] = cam.viewBox, mid = Math.atan2(x + was / 2, -(y + was / 2));
  const at = (r, step) => [r * Math.sin(mid + step * Math.PI / 10), -r * Math.cos(mid + step * Math.PI / 10)];
  const points = [at(197, -1), at(197, 0), at(197, 1), at(162, 0)];  // the three numbers, and the bed's inner wire
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  const lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)];
  const w = Math.max(was, hi[0] - lo[0] + 40, hi[1] - lo[1] + 40);  // 40: a number and room for the tag over the top
  const [vx, vy] = [0, 1].map(i => Math.min(230 - w, Math.max(-230, (lo[i] + hi[i]) / 2 - w / 2)));
  return { ...cam, viewBox: [vx, vy, w, w] };
};

// ---------- a visit kept up ----------
// After a person's visit, their darts can stay in the dart slots (and on the board) for a few
// seconds, counting down, so a wrongly scored dart is easy to see and put right with Undo before
// the next visit starts. Play has already moved on underneath: the next dart thrown, an Undo or
// "Carry on" ends it early. The large score (above) stays up for as long, when it is on.
// Not after the computer's darts, nor the last visit of a game (its banner stays anyway).
// A setting (Settings > In a game): 0 to 15 seconds, 0 unless changed (moves on at once).
export const VISIT_HOLD_MAX = 15;  // seconds
export function visitHoldSecs() {
  const n = Math.round(Number(settings.visitHold ?? 0));
  return Number.isFinite(n) ? Math.min(VISIT_HOLD_MAX, Math.max(0, n)) : 0;
}
let held = null;  // {at: match.log.length, player, darts, total, bust, until} while it is up
let heldTick = 0;
const holding = () => !!held && held.at === match?.log.length && (Date.now() < held.until || !!localEdit);
const heldLeft = () => Math.max(1, Math.ceil((held.until - Date.now()) / 1000));
export function endHold() { localEdit = null; held = null; onTakeout({ render: false }); flash = null; clearTimeout(flashTimer); flashTimer = 0; renderGame(); }
function holdVisit(before, after, ev) {
  held = null;
  const secs = visitHoldSecs();
  if (!secs || ev.t !== 'dart' || ev.src === 'bot' || after.winner != null) return;
  if (!after.lastVisit?.darts && after.bust == null && after.noOut == null) return;  // the visit isn't over
  const darts = [...before.turn, ev];
  held = { at: match.log.length, player: before.current, darts, total: darts.reduce((t, d) => t + value(d), 0),
    bust: after.bust != null || after.noOut != null, bustOne: after.bust != null && after.bustReason === 'one', until: Date.now() + secs * 1000 };
}

// ---------- delay between turns (2+ players) ----------
// With two or more players, hold off for a few seconds after a visit ends before
// accepting the next player's throws, so an accidental double-tap or camera
// bounce doesn't double-count onto the next player's turn.
// A setting (Settings > In game): 0 to 30 seconds, 4 unless changed.
export const TURN_HOLD_MAX = 30;  // seconds
export const TURN_HOLD_USUAL = 4;
export function turnHoldSecs() {
  const n = Math.round(Number(settings.turnHold ?? TURN_HOLD_USUAL));
  return Number.isFinite(n) ? Math.min(TURN_HOLD_MAX, Math.max(0, n)) : TURN_HOLD_USUAL;
}
let turnWait = null;  // {id, since, until} while waiting between players' turns
let turnWaitTimer = 0;
let turnWaitTick = 0;
const turnWaiting = () => !!turnWait && turnWait.id === match?.id && Date.now() < turnWait.until;
const turnWaitLeft = () => turnWait ? Math.max(1, Math.ceil((turnWait.until - Date.now()) / 1000)) : 0;
function clearTurnWait() {
  turnWait = null;
  clearTimeout(turnWaitTimer);
  clearInterval(turnWaitTick);
}
function startTurnWait() {
  clearTurnWait();
  const secs = turnHoldSecs();
  if (!secs || !match || match.players.length < 2) return;
  const ms = secs * 1000;
  turnWait = { id: match.id, since: Date.now(), until: Date.now() + ms };
  turnWaitTimer = setTimeout(() => {
    clearTurnWait();
    if (screen === 'game' && match) renderGame();
  }, ms);
  turnWaitTick = setInterval(() => {
    if (screen !== 'game' || !match || !turnWaiting()) {
      clearTurnWait();
      if (screen === 'game' && match) renderGame();
      return;
    }
    const el = document.querySelector('.turnwait b');
    if (el) el.textContent = turnWaitLeft();
  }, 250);
}

// With phoneScoring on, a press in the pause ends it and counts. Only the second tap of a double tap
// is still dropped, or the last player's score would be the next one's too.
const DOUBLE_TAP_MS = 400;
// On a phone "No score" and "End turn" take turns in one place (phoneGame): a press just after it changed, or after
// the turn passed, was meant for what stood there before.
let thirdWas = '', thirdAt = 0;
export const thirdFresh = () => Date.now() - thirdAt < DOUBLE_TAP_MS;
// And the second tap of a double tap on the winning dart is for none of the buttons that the end of the match brings up.
let overAt = 0;
export const overFresh = () => Date.now() - overAt < DOUBLE_TAP_MS;
function pauseHolds() {
  if (!turnWaiting()) return false;
  if (!phoneScoringEnabled() || Date.now() - turnWait.since < DOUBLE_TAP_MS) return true;
  clearTurnWait();
  return false;
}
// "tap to start now", and a press that has nothing to score: the pause ends, and that is all.
export function startTurnNow() {
  if (turnWaiting() && !pauseHolds()) renderGame();
}

// ---------- Career Mode atmosphere, banter & coughing ----------
let banter = null;      // what the opponent said last: { matchId, at, visit, text, kind, mine, intensity, seq, until }
let talk = null;        // { matchId, cancel, until } while they are about to say something
let introOf = null;     // the match whose opening words have been thought of, said or not
let coughTimer = 0;
let coughKey = '';      // visit key so we schedule at most one cough per human visit

const careerActive = (m = match) => !!m?.opts?.career && atmosphereOn();
// Its card line, 'legs 1 · 24 darts · avg 45.0', with the darts marked: a small phone has no room for them.
const thrownApart = small => {
  const parts = small.split(' · ');
  return parts.length < 3 ? small : `${parts.slice(0, -2).join(' · ')} · <span class="thrown">${parts.at(-2)} · </span>${parts.at(-1)}`;
};
const careerLvl = (m = match) => careerIntensity(m?.opts?.career);
const TALK_WAIT_MS = 10000;  // the longest the opponent's throw waits for somebody to have finished speaking

// Say this (from opponents.js; nothing, most of the time): once the score has been called and a moment has
// passed, on screen and aloud together. If something new happens in the match first, the moment has gone.
function opponentSays(line) {
  hush();
  if (!line || !careerActive(match) || !careerOpt('banter')) return;
  const id = match.id, at = match.log.length;
  const cancel = whenQuiet(line.pause, () => {
    talk = null;
    if (screen !== 'game' || match?.id !== id || match.log.length !== at || !careerActive(match) || !careerOpt('banter')) return;
    const text = line.mine ? line.text : t(line.text), intensity = careerLvl(match);
    banter = {
      matchId: id, at, visit: compute(match).visitStarts.length, text, kind: line.kind, mine: line.mine, intensity, seq: (banter?.seq ?? 0) + 1,
      until: Date.now() + 500 + text.length * 65 / (line.rate ?? 1),  // about as long as it takes to say, or to read
    };
    opponentSpoke(line);
    sayBanter(text, { ...line, intensity });
    drawWords();
  });
  talk = { matchId: id, cancel, until: Date.now() + TALK_WAIT_MS };
}
// They think better of it.
function hush() {
  talk?.cancel?.();
  talk = null;
}
// Speaking, or about to: nobody throws while they talk.
const opponentTalking = () => !!match?.opts?.career && [talk, banter].some(x => x?.matchId === match.id && Date.now() < x.until);

function clearCough() {
  clearTimeout(coughTimer);
  coughTimer = 0;
}

function syncAtmosphere(s) {
  if (screen !== 'game' || !match || !careerActive(match)) {
    clearCough();
    coughKey = '';
    sfx.ambienceStop();
    return;
  }
  const lvl = careerLvl(match);
  if (s.winner == null && sfxOn() && careerOpt('pubNoise')) sfx.ambienceStart(lvl, match.id);
  else sfx.ambienceStop();

  // Mid-throw coughing gamesmanship during the human player's visit.
  if (!careerOpt('coughing') || s.winner != null || warmupActive(match) || botUp(s) || quitAsk || s.turnOver) {
    clearCough();
    coughKey = '';
    return;
  }
  const key = `${match.id}:${s.throws.length}:${s.current}`;
  if (coughKey === key) return;
  clearCough();
  coughKey = key;
  const onFinish = !!gameById(match.gameId).left?.(s);
  const plan = coughPlan(lvl, { onFinish });
  if (!plan.willCough || !opponentMayCough(match, s, sfxOn())) return;
  const targetMatchId = match.id;
  coughTimer = setTimeout(() => {
    coughTimer = 0;
    if (screen !== 'game' || !match || match.id !== targetMatchId || quitAsk || !careerActive(match) || !careerOpt('coughing')) return;
    const cur = compute(match);
    if (cur.winner != null || botUp(cur) || cur.turnOver) return;
    if (sfxOn()) sfx.cough(lvl);
    opponentCoughed(match, cur);
    opponentSays(opponentCough(match));
  }, plan.delayMs);
}

// The opponent's place on the screen, there all match so that nothing moves when they speak. What they said
// goes once both have thrown again since: nobody's words hang in the air for a whole leg.
const lastWords = (s, visits = 3) => (banter?.matchId === match.id && s.visitStarts.length - banter.visit < visits ? banter : null);
const quoted = said => `“${esc(said.text.replace(/\*/g, ''))}”`;
function banterHtml(s) {
  if (!careerActive(match) || !careerOpt('banter')) return '';
  const c = match.opts.career, last = lastWords(s);
  // Their own lines suit who they are, not how high the stakes are: those go with the shared, fiercer ones.
  const own = last ? last.mine : getLang() === 'en', lvl = careerLvl(match), atm = tierAtmosphere(lvl);
  const cls = !last ? ' silent' : last.kind === 'cough' ? ' cough' : !own && lvl >= 3 ? ' hot' : '';
  return `<div class="banter${cls}" data-words data-seq="${banter?.seq ?? 0}" role="status">
    <div class="banter-head"><span>${flagHtmlFor(c.proCountry ?? c.proFlag)}<b>${esc(c.proName)}</b></span>
      ${own ? `<span class="banter-nick">${esc(c.proNick ?? '')}</span>` : `<span class="banter-heat" title="${esc(t(atm.venue))}">${atm.heat} ${esc(t(atm.vibe))}</span>`}</div>
    <div class="banter-text">${last ? quoted(last) : ''}</div>
  </div>`;
}
// Simple mode has no card for them, and on a phone on its side it would lie below the edge of the screen (style.css shows
// the one or the other): their words stand in the top bar, where there is nothing, until the visit they came before has
// been thrown.
function saidHtml(s) {
  if (!careerActive(match) || !careerOpt('banter')) return '';
  const c = match.opts.career, last = lastWords(s, 1);
  return `<div class="said" data-words role="status">${last
    ? `<p><span class="banter-text">${flagHtmlFor(c.proCountry ?? c.proFlag)}<b>${esc(c.proName)} </b>${quoted(last)}</span></p>` : ''}</div>`;
}
// As they speak only this is drawn anew: a button that is held down at that moment is still the same button.
function drawWords() {
  const s = compute(match);
  for (const box of document.querySelectorAll('.side [data-words]')) box.outerHTML = (box.classList.contains('said') ? saidHtml : banterHtml)(s);
}

// ---------- full-screen arcade stage (dynamically imported on demand) ----------
let arcadeMods = null;        // { createZombiesStage } once loaded
let arcadeSounds = {};        // { playArcadeEvents, playCountdownBeep } likewise: without them a siege is played in silence
let arcadeLoading = false;
let arcadeStage = null;
let arcadeKey = '';
let arcadeBoardOpen = null;   // null = auto (open without cameras, hidden with cameras)
// Fetches the stage, and waits a moment for its sounds. When it fails, or has not come in ten seconds, its place says so
// and leads back to the menu; the game asks for it again whenever it is drawn.
function loadArcade() {
  if (arcadeLoading) return;
  arcadeLoading = true;
  const wanted = () => screen === 'game' && isArcadeGame();
  const lost = () => {
    arcadeLoading = false;
    const el = document.querySelector('.arcade-stage');
    if (arcadeMods || !wanted() || !el || el.querySelector('.zs-overlay')) return;
    el.innerHTML = `<div class="zs-overlay"><div class="zs-endcard" role="alert"><h2>${t('Zombie Siege')}</h2>
      <p class="zs-end-sub">${t("The siege couldn't be loaded. Check your connection, then open it again from the menu.")}</p>
      <div class="zs-end-acts"><button class="zs-btn primary" data-act="home">${t('Menu')}</button></div></div></div>`;
  };
  const late = setTimeout(lost, 10000);
  const sounds = new Promise(ready => {
    const enough = setTimeout(ready, 2000);
    import('../arcade/sfx.js').then(m => { arcadeSounds = m; }, () => {}).then(() => { clearTimeout(enough); ready(); });
  });
  Promise.all([import('../arcade/zombies-stage.js'), sounds]).then(([stage]) => {
    clearTimeout(late);
    arcadeLoading = false;
    arcadeMods = stage;
    if (wanted()) renderGame();
  }, () => {
    clearTimeout(late);
    countError('zombies3d');
    lost();
  });
}
// View and Quit are in the scoreboard, which a siege hides: the stage's own bar gets them. The helicopter's banner
// goes in the bar as well, as its last row, for the bar wraps over a banner at a fixed height.
function dressStage(stageEl) {
  stageEl.querySelector('.zs-top-r')?.insertAdjacentHTML('beforeend',
    `<button class="zs-btn" data-act="view-open">${t('View')}</button><button class="zs-btn" data-act="quit">${t('Quit game')}</button>`);
  const banner = stageEl.querySelector('.zs-chopper-banner');
  const bar = stageEl.querySelector('.zs-top');
  if (banner) bar?.append(banner);
  // On a phone the street starts under the bar (style.css), whose height goes by language, players and buffs.
  if (bar && globalThis.ResizeObserver) new ResizeObserver(() => stageEl.style.setProperty('--zs-bar', `${bar.offsetHeight}px`)).observe(bar);
}
// The stage's own 2D/3D switch, which phones reach through the View sheet.
const gfxBtn = () => document.querySelector('.arcade-stage .gfx-btn');
const street3d = () => gfxBtn()?.textContent !== t('2D Lite');
export function toggleStreet3d() { gfxBtn()?.click(); renderGame(); }
export function unmountArcade() {
  stopRtCountdown();
  stopRtTimer();
  if (screen !== 'game') {
    revokeAllLocalDartSnaps(); stopReplay();
    saveSiegeClock();
    rt.id = null;  // come back to, a siege waits for Resume, as after a reload
  }
  if (arcadeStage) { arcadeStage.unmount(); arcadeStage = null; }
  arcadeKey = '';
}
export function toggleArcadeBoard() {
  const cur = arcadeBoardOpen == null ? !usingCamera() : arcadeBoardOpen;
  arcadeBoardOpen = !cur;
  if (screen === 'game' && match) renderGame();
}

// ---------- real-time arcade ticker & 3-2-1 start countdown ----------
// Accumulates visual elapsed time between darts without spamming match.log or sync.
// Commits {t:'tick', dt} to match.log only right before a dart/action or when an
// actual event happens (breach, steal, wave spawn, or game over).
const rt = { id: null, running: false, paused: false, countdown: 0, cdTimer: 0, goFlashUntil: 0, lastMs: 0, pendingSec: 0, timer: 0 };
const isRealtimeGame = (m = match) => !!m && !!gameById(m.gameId)?.realtime?.(m.opts);
// Without a camera nobody sees the darts come out, so the street waits this long after a visit. The next dart ends it.
// A guess from the simulation behind the real-time numbers (games/zombies.js).
const SIEGE_PULL_MS = 10000;
let siegePull = null;  // {id, at: match.log.length, until}
const siegePulling = () => !!siegePull && siegePull.id === match?.id && siegePull.at === match.log.length && Date.now() < siegePull.until;
const isArcadeGame = (m = match) => !!m && gameById(m.gameId)?.kind === 'arcade';
function stopRtTimer() {
  if (rt.timer) { clearInterval(rt.timer); rt.timer = 0; }
}
function stopRtCountdown() {
  if (rt.cdTimer) { clearInterval(rt.cdTimer); rt.cdTimer = 0; }
  rt.countdown = 0;
}
function startRtCountdown() {
  stopRtCountdown();
  if (!match || !isArcadeGame(match) || warmupActive(match) || screen !== 'game') return;
  const mid = match.id;
  rt.countdown = 3;
  rt.goFlashUntil = 0;
  if (sfxOn()) arcadeSounds.playCountdownBeep?.(() => sfx.context(), 3);
  rt.cdTimer = setInterval(() => {
    if (screen !== 'game' || !match || match.id !== mid || !isArcadeGame(match)) {
      stopRtCountdown();
      return;
    }
    if (cameraWaiting()) return;
    rt.countdown -= 1;
    if (rt.countdown > 0) {
      if (sfxOn()) arcadeSounds.playCountdownBeep?.(() => sfx.context(), rt.countdown);
      renderGame();
    } else {
      stopRtCountdown();
      rt.goFlashUntil = Date.now() + 900;
      if (isRealtimeGame(match)) {
        rt.running = true;
        rt.paused = false;
        rt.lastMs = Date.now();
      }
      if (sfxOn()) arcadeSounds.playCountdownBeep?.(() => sfx.context(), 0);
      renderGame();
      setTimeout(() => {
        if (screen === 'game' && match?.id === mid) renderGame();
      }, 920);
    }
  }, 1000);
}
function syncRtMatch() {
  if (!match || !isArcadeGame(match)) {
    stopRtCountdown();
    stopRtTimer();
    rt.id = null; rt.running = false; rt.paused = false; rt.goFlashUntil = 0; rt.pendingSec = 0;
    return;
  }
  if (rt.id !== match.id) {
    if (!arcadeMods) return;
    stopRtCountdown();
    stopRtTimer();
    const hadActivity = match.log.some(e => e.t === 'dart' || e.t === 'tick');
    rt.id = match.id;
    rt.running = hadActivity && isRealtimeGame(match);
    rt.paused = hadActivity && isRealtimeGame(match);  // resumed match starts paused until player hits Resume
    rt.goFlashUntil = 0;
    rt.pendingSec = 0;
    rt.lastMs = Date.now();
    if (!hadActivity && !warmupActive(match) && screen === 'game') startRtCountdown();
  }
}
function rtStatus(s) {
  const waiting = warmupActive(match) || pullWaiting() || siegePulling() || bounceAsking() || turnWaiting() || cameraWaiting();
  const active = isRealtimeGame(match) && s.winner == null && rt.running && !rt.paused && !waiting && rt.countdown === 0;
  return {
    running: rt.running,
    paused: rt.paused,
    waiting,
    asking: bounceAsking(),
    active,
    countdown: rt.countdown,
    goFlash: Date.now() < rt.goFlashUntil,
  };
}
function flushRtTick() {
  if (!match || !isRealtimeGame(match) || rt.pendingSec < 0.05) {
    rt.pendingSec = 0;
    rt.lastMs = Date.now();
    return;
  }
  const dt = +rt.pendingSec.toFixed(2);
  rt.pendingSec = 0;
  rt.lastMs = Date.now();
  match.log.push({ t: 'tick', dt, ts: Date.now() });
}
// The time since the last dart or wave is only in memory: written down when the page goes or the street is paused, or the
// next time the match is read back gives it back.
function saveSiegeClock() {
  if (!match || rt.id !== match.id || !isRealtimeGame(match) || rt.pendingSec < 0.05) return;
  flushRtTick();
  store.set('match', match);
  queueSync();
}
// The horde waits while a question or the View sheet covers it.
export function pauseSiege() {
  if (match && rt.id === match.id && isRealtimeGame(match) && (rt.countdown > 0 || (rt.running && !rt.paused))) {
    const starting = rt.countdown > 0;
    toggleRealtime();
    if (starting) toggleRealtime();
  }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSiegeClock(); });
globalThis.addEventListener?.('pagehide', saveSiegeClock);
export function toggleRealtime() {
  if (!match || !isRealtimeGame(match)) return;
  syncRtMatch();
  if (rt.countdown > 0) {
    stopRtCountdown();
    rt.running = true;
    rt.paused = false;
  } else if (!rt.running) {
    rt.running = true;
    rt.paused = false;
  } else {
    if (!rt.paused) saveSiegeClock();
    rt.paused = !rt.paused;
  }
  rt.lastMs = Date.now();
  renderGame();
}
function patchRealtimePanel(st) {
  if (arcadeStage) { arcadeStage.patchLive(st); return; }
  const panel = document.querySelector('.zombies-panel');
  if (!panel) return;
  for (const z of st.zombies) {
    const el = panel.querySelector(`.z-mob[data-zid="${z.id}"]`);
    if (!el) continue;
    const topPct = +(Math.max(6, Math.min(86, 6 + (z.y / 100) * 80))).toFixed(2);
    el.style.top = `${topPct}%`;
    const urgent = z.y >= 78 || (z.type === 'looter' && st.items.length > 0 && z.y >= 34);
    el.classList.toggle('urgent', urgent);
  }
  const nextEl = panel.querySelector('.z-next');
  if (nextEl) nextEl.textContent = `${Math.max(0, st.nextWaveIn).toFixed(1)}s`;
  const iceEl = panel.querySelector('.z-ice-left');
  if (iceEl) iceEl.textContent = `${Math.max(0, st.freezeSec).toFixed(1)}s`;
}
function syncRtLoop(game, s) {
  syncRtMatch();
  const st = rtStatus(s);
  if (!st.active || screen !== 'game') {
    stopRtTimer();
    return;
  }
  if (rt.timer) return;
  rt.lastMs = Date.now();
  rt.timer = setInterval(() => {
    if (screen !== 'game' || !match || match.id !== rt.id || !isRealtimeGame(match)) {
      stopRtTimer();
      return;
    }
    const now = Date.now();
    if (typeof document !== 'undefined' && document.hidden) {
      rt.lastMs = now;
      return;
    }
    const cur = compute(match);
    const curStatus = rtStatus(cur);
    if (!curStatus.active) {
      stopRtTimer();
      return;
    }
    const step = Math.min(0.5, Math.max(0, (now - rt.lastMs) / 1000));
    rt.lastMs = now;
    if (step <= 0) return;
    rt.pendingSec += step;
    const g = gameById(match.gameId);
    const res = g.previewTick?.(cur, rt.pendingSec);
    if (!res) return;
    if (res.significant) {
      flushRtTick();
      const after = compute(match);
      if (after.winner != null) {
        gameEvent('game_end', 'finished');
        endedHere();
        recordPracticeDay(store);
        guestGameWon(after);
        stopRtTimer();
      }
      store.set('match', match);
      queueSync();
      renderGame();
    } else {
      patchRealtimePanel(res.state);
    }
  }, 100);
}

// ---------- match actions ----------
export function finishWarmup() {
  if (!match || !match.warmup) return;
  match.warmup = null;
  match.started = Date.now();
  delete match.pauses;
  delete match.pausedAt;
  rt.id = null;
  store.set('match', match);
  const opening = compute(match), aim = gameById(match.gameId).aim?.(opening);
  say(starterCall(opening.players, opening.current, { aim }));
  renderGame();
}
export function push(ev, fromPreviousVisit = false) {
  if (quitElsewhere()) return;
  if (cameraWaiting() && !fromPreviousVisit && !ev._remote && ['dart', 'visit', 'next', 'bust'].includes(ev.t)) return;
  if (!ev._remote && ev.src !== 'bot' && turnWaiting()) {
    if (ev.src === 'cam' || ev.src === 'voice') return;  // not a press: darts being pulled out, people talking
    if (ev.t === 'next' && !ev.force) return startTurnNow();  // End turn again: never the next player's turn
    if (pauseHolds()) return;
  }
  if (!ev._remote && ev.src === 'cam' && pullWaiting()) return;
  if (warmupActive(match)) {
    const w = match.warmup;
    if (ev.t === 'dart') {
      if (sfxOn()) sfx.dart(ev);
      const res = warmupDart(w, ev);
      if (res.done) { clearTurnWait(); return finishWarmup(); }
      if (res.changed && match.players.length >= 2) startTurnWait();
      const parts = [settings.eachDart ? spoken(ev) : '', res.changed && match.players.length > 1 ? match.players[w.current] : ''].filter(Boolean);
      if (parts.length) say(parts.join('. '));
      store.set('match', match);
      return renderGame();
    }
    if (ev.t === 'next') {
      const res = warmupNext(w);
      if (res.done) { clearTurnWait(); return finishWarmup(); }
      if (res.changed && match.players.length >= 2) startTurnWait();
      if (res.changed && match.players.length > 1) say(match.players[w.current]);
      store.set('match', match);
      return renderGame();
    }
    return;
  }
  const entering = isOnlineMatch(match) && !ev._remote;
  const before = compute(entering ? aheadMatch() : match);
  if (before.winner != null || (before.chooser != null && ev.t !== 'nominate')) return;
  if (ev.t === 'next' && usingCamera() && !ev._remote && ev.src !== 'bot') removalNotice('');
  if (ev.t === 'dart' && ev.src !== 'bot') removal = null;
  if (ev.t === 'dart' && !ev._remote && (before.pendingHalfInning || before.pendingInnings)) return;
  if (ev.t === 'dart' && ev.src !== 'bot' && gameById(match.gameId).needsChoice?.(before)) return;
  // The engine already advances on dart three. Skip only the camera's wait
  // for an empty board, including when a manually entered miss finishes the visit.
  const camDarts = ev.t === 'dart' && ev.src !== 'bot' && (ev.src === 'cam' || before.turn.some(d => d.src === 'cam'));
  const advanceNow = settings.advanceAfterThree === true && camDarts && !before.turnOver && before.turn.length === 2 && usingCamera();
  if (ev.t === 'dart' && ev.src === 'cam' && !ev._remote) {
    awaitingClear.add(match);
    seenVisit = { match, start: visitFrom(before) };
  }
  localEdit = null;
  bouncePrompt = null;
  if (entering) {
    if (onlineWait(match, before)) return;
    if (ev.t === 'next' && !ev.force && before.lastVisit?.auto) return;
    if (online.sending) {  // still in the visit the site has open?
      const start = Math.min(match.online.visitStart ?? match.log.length, match.log.length);
      if (before.turnOver || !sameVisit(before, compute({ ...match, log: match.log.slice(0, start) }))) return;
    }
    const cleanEv = sanitizeEv({ ...ev, ts: Date.now() });
    if (!online.enter('room.act', { ev: cleanEv, send: () => sendOnlineEv(cleanEv, before) })) return;
    watchSending();
    return true;
  }
  syncRtMatch();
  if (rt.countdown > 0 && ev.t === 'dart') stopRtCountdown();
  if (isRealtimeGame(match)) {
    if (rt.running && !rt.paused) flushRtTick();
    if (ev.t === 'dart' && (!rt.running || rt.paused)) {  // or darts would count against a street that stands still
      rt.running = true;
      rt.paused = false;
      rt.lastMs = Date.now();
    }
  }
  const sheetBefore = achievementsOn() && bases?.id === match.id ? matchSheet(match) : null;
  if (ev.t === 'dart') tracker.entered(match.id, ev); else tracker.moved();
  const { _remote, ...logEv } = ev;
  match.log.push({ ...logEv, ts: logEv.ts ?? Date.now() });
  const after = compute(match);
  if (connected && cameraCount > 0 && !isOnlineMatch(match) && CHECKOUT_GAMES.includes(match.gameId)) {
    captureCheckout(match, before, after);
  }
  const earned = sheetBefore ? achieved(before, sheetBefore, after, ev.src === 'cam') : [];  // said after the score: "Sam, Maximum"
  replayDart(match, before, after, earned.length > 0, bases?.of?.[before.current], settings.advanceAfterThree === true);
  if (after.winner != null) {
    gameEvent('game_end', 'finished');
    endedHere();
    recordPracticeDay(store);
    if (match.opts?.routine) recordWarmupStep(store, WARMUP_STEPS[match.opts.routine.step]?.gameId ?? match.gameId);
    savePractice(store, match, after);
    const winId = match.playerIds?.[after.winner];
    if (winId != null && !match.bots?.[after.winner]) store.set('lastPlayer', winId);
    guestGameWon(after);
  }
  store.set('match', match);
  queueSync();
  if (after.winner != null && match.opts?.tournament) onMatchWon(match);  // the result counts from the winning dart
  if (after.winner != null && match.opts?.career) onCareerWon(match);
  // What the next thrower has left, once they are on a finish (X01, 170 or
  // below). Called once, at the start of the visit ("Sam, you require 121"),
  // not again after each dart.
  const left = gameById(match.gameId).left?.(after);
  // Each dart is called as it lands, ahead of anything else there is to say
  // (the visit's total, a bust, game shot), when that is asked for in the
  // settings. Games with no total to call (Cricket, Killer and the like) call
  // every dart regardless: there the dart is the score.
  const game = gameById(match.gameId);
  const outcome = sportOutcome(game, before, after);
  hideReaction();
  const clips = featureOn('reactionClips') ? settings.reactionClips : 'off';
  if (match.gameId === 'x01' && !isOnlineMatch(match) && !warmupActive(match) && !match.bots?.[before.current]) {
    const reaction = reactionFor(before, after, ev);
    if (allowed(reaction, clips, match.id, before.legStart)) showReaction(reaction.clip);
  }
  const mineHere = !isOnlineMatch(match) || mySeat(before.current);  // (the turn may have been handed on with this dart)
  const visitEnded = after.turnOver || !after.turn.length;
  const waitForPull = !advanceNow && mineHere && ev.t === 'dart' && ev.src === 'cam' && after.winner == null && visitEnded && usingCamera();
  const deferSay = (waitForPull || cameraWaiting()) && !botUp(after);
  const dart = ev.t === 'dart' && !game.silentDarts && (settings.eachDart || game.showTotal === false) ? spoken(ev) : '';
  const require = left && !after.turn.length
    ? (after.players.length > 1 ? t('{name}, you require {left}', { name: after.players[after.current], left }) : t('You require {left}', { left })) : '';
  const sayRequire = deferSay ? '' : require;
  const c121Out = game.id === 'c121' && after.checks[before.current] > before.checks[before.current]
    ? t('Check Out {n}', { n: after.lastVisit ? after.lastVisit.total : after.turn.reduce((t, d) => t + value(d), 0) })
    : '';
  let rest = [];
  if (outcome?.finish) rest = [outcome.finish];
  else if (after.winner != null) {
    const result = game.result?.(after);  // practice games have a result, not a winner
    rest = [c121Out, after.capWin
      ? t('Max darts hit. {name} wins', { name: after.players[after.winner] })
      : result ? t('Game over. {result}', { result }) : t('Game shot. {name} wins', { name: after.players[after.winner] })];
  } else if (game.id === 'sumo' && after.lastVisit && !after.visits) {
    rest = [after.recap?.text];
  } else if (after.legWon) {
    // Play has already moved on to whoever throws first in the next leg.
    const lead = t(after.legWon.cap ? 'Max darts hit,' : 'Game shot, and');
    rest = [c121Out, t('{lead} the {unit}, {name}', { lead, unit: t(after.legWon.set ? 'set' : 'leg'), name: after.players[after.legWon.player] }), sayRequire];
  } else if (after.bust != null) {
    rest = [t('Bust'), sayRequire];  // play has already moved on
  } else if (after.noOut != null) {
    rest = [t("Can't check out"), sayRequire];
  } else if (after.lastVisit) {
    // Play has already moved on. Games where the sum means nothing skip the total.
    rest = [c121Out || (game.showTotal === false ? '' : after.lastVisit.total === 0 ? t('No score') : after.lastVisit.total), sayRequire];
  } else if (after.turnOver && !before.turnOver) {
    const sum = after.turn.reduce((t, d) => t + value(d), 0);
    rest = [c121Out || (game.showTotal === false ? '' : sum === 0 ? t('No score') : sum)];
  } else rest = [sayRequire];
  // What the dart did, in games that have something to say about it (Killer).
  const call = ev.t === 'dart' && !outcome?.finish && !(after.pendingInnings && after.inningsHandoff?.final)
    ? game.call?.(after) ?? '' : '';
  // With two or more playing, whoever is up is called by name as their visit
  // begins. "You require" above already names them; a new leg announces who throws first.
  const legStart = after.legWon && game.id !== 'sumo' ? starterCall(after.players, after.current, { leg: true, set: after.legWon.set }) : '';
  const began = after.winner == null && !after.turn.length && !after.turnOver
    && (after.throws.length !== before.throws.length || after.current !== before.current || after.round !== before.round);
  const name = began && after.players.length > 1 && !require && !legStart ? after.players[after.current] : '';
  // What to aim at (Random Targets, Around the Clock) is called out last, when
  // it changes and at the start of every visit: "Next, Treble 16", or "Sam,
  // Treble 16" for the next thrower. Alone and still on the same one: "Aim for 5".
  const aimAt = t => (t.winner == null ? game.aim?.(t) ?? '' : '');
  const changed = aimAt(after) !== aimAt(before);
  const opportunity = sportAdvice(game, after, settings.checkouts !== false && !botUp(after));
  const announce = opportunity && (began || opportunity.key !== sportAdvice(game, before)?.key);
  const aim = announce ? opportunity.action : began || changed ? aimAt(after) : '';
  const next = legStart || (name ? (aim ? `${name}, ${aim}` : name) : announce ? aim : aim && (game.briefAim ? aim : `${t(changed ? 'Next,' : 'Aim for')} ${aim}`));
  const said = [dart, call, ...rest, ...earned, ...(deferSay ? [] : [next])].filter(x => x !== '');
  if (deferSay && cameraWaiting()) calibration.speech = [require, next].filter(Boolean).join('. ');
  const venue = careerActive(match) ? careerLvl(match) : 0;
  if (said.length) say(said.join('. '), { venue });
  clearTipVoice();
  const tipCall = ev.t === 'dart' && !outcome?.finish ? game.tipVoice?.(after) ?? '' : '';
  if (tipCall && (settings.voice || settings.captions)) {
    const mid = match.id, at = match.log.length;
    const stale = () => screen !== 'game' || match?.id !== mid || match.log.length !== at;
    cancelTipVoice = whenQuiet(0, () => {
      cancelTipVoice = null;
      if (stale()) return;
      document.querySelector('.tip-row')?.classList.add('tip-flash');
      say(t('Tip!'));
      cancelTipVoice = whenQuiet(300, () => {
        cancelTipVoice = null;
        if (stale()) return;
        say(tipCall);
      });
    });
  }
  const careerCrowd = careerActive(match) && careerOpt('crowdCheers');
  if (sfxOn() && !game.ownSfx) {
    const scored = after.lastVisit ? after.lastVisit.total
      : after.turnOver && !before.turnOver ? after.turn.reduce((t, d) => t + value(d), 0) : 0;
    const isWin = (after.winner != null && after.winner >= 0) || after.legWon;
    const isBust = after.bust != null || after.noOut != null;
    const isTon = game.showTotal !== false && scored >= 100;
    // In Career Mode with crowd cheers on, the Career crowd handler below owns win/bust/100+ reactions
    // so we don't double-play (or play a win cheer before a bot-win groan).
    if (isWin) { if (!careerCrowd) sfx.win(); }
    else if (isBust) { if (!careerCrowd) sfx.bust(); }
    else if (isTon) { if (!careerCrowd || (after.lastVisit?.player === 1 && scored < 180)) sfx.ton(scored); }
    else if (ev.t === 'dart') sfx.dart(ev);
    else if (ev.t === 'visit') sfx.dart(ev.total === 0 ? { seg: 0, mult: 0 } : { seg: 20, mult: ev.total >= 60 ? 3 : 1 });
    else if (ev.t === 'next' && ev.force) sfx.dart({ seg: 0, mult: 0 });
  }
  if (careerActive(match)) {
    const lvl = careerLvl(match);
    const byBot = ev.src === 'bot';
    const crowdOn = sfxOn() && careerOpt('crowdCheers');
    if (after.winner != null) {
      if (crowdOn) { if (after.winner === 0) sfx.cheer('big', lvl); else sfx.groan(lvl); }
    } else if (after.legWon) {
      if (crowdOn) { if (after.legWon.player === 0) sfx.cheer('big', lvl); else sfx.groan(lvl); }
    } else if (after.bust === 0 || after.noOut === 0) {
      if (crowdOn) sfx.groan(lvl);
    } else if (after.lastVisit) {
      const { player, total } = after.lastVisit;
      if (player === 0 && crowdOn) {
        if (total >= 100) sfx.cheer(total >= 180 ? 'big' : 'medium', lvl);
        else if (total === 0 || total === 26) sfx.groan(lvl);
      }
    } else if (ev.t === 'dart' && !byBot && crowdOn) {
      if ((ev.seg === 25 && ev.mult === 2) || (ev.mult === 3 && ev.seg >= 15)) sfx.cheer('small', lvl);
      else if (!ev.mult) sfx.groan(Math.max(0, lvl - 1));
    }
  }
  if (match.opts?.career && !ev._remote) opponentSays(opponentReacts(match, before, after));
  holdVisit(before, after, ev);
  startMentalMath(game, after, ev);
  botDue = null;
  focus = botFocus(game, before, after, ev);
  const review = endReview(after);
  const f = review ? null : visitFlash(game, before, after, outcome);
  // Keep the outgoing player's targets during the landing. The actual match
  // is already scored, so a correction or a new event cancels this preview.
  const preview = outcome && ev.t === 'dart' && ev.src !== 'bot' && (f || review || after.winner != null)
    ? { ...before, ...game.landingState?.(before, ev, after), throws: after.throws, turn: [...before.turn, ev], turnOver: true, lastVisit: null } : null;
  const notice = ev.t === 'dart' && !f && flashOn() && game.dartNotice?.(after);
  const delay = preview ? HUMAN_LANDING_MS
    : botFlight && settings.flight !== false && !usingPad(game) && game.kind !== 'arcade'
      ? botLanding(gameBoard.ui, before, after, ev, notice) : 0;
  landingWait = delay ? { event: match.log.at(-1), until: Date.now() + delay, preview } : null;
  if (focus) {
    focus.event = match.log.at(-1);
    focus.until += delay;
  }
  // Virtual darts cannot bounce. Human visits retain their normal input guard.
  if (after.winner != null || focus?.finished) clearTurnWait();
  else if (!cameraWaiting() && !isOnlineMatch(match) && match.players.length >= 2 && began && !botUp(after)) startTurnWait();
  if (f) {
    const onPull = !advanceNow && mineHere && camDarts && flashHoldOn() && usingCamera();
    flash = { ...f, id: match.id, onPull, until: onPull ? null : focus?.finished ? focus.until : Math.max(Date.now() + delay + flashDuration(f), held?.until ?? 0) };
  } else if (ev.t === 'dart' || ev.t === 'visit' || ev.t === 'next' || ev.t === 'bust') {
    flash = null;  // the next visit has begun
  }
  if (visitEnded && mineHere && ev.src !== 'bot') {
    advancedVisit = advanceNow ? { id: match.id, index: match.log.length - 1, ts: match.log.at(-1).ts } : null;
  }
  if (waitForPull) {
    pullWait = {
      id: match.id,
      at: match.log.length,
      sayOnPull: deferSay ? [require, next].filter(x => x !== '').join('. ') : '',
      preview: buildPullPreview(game, before, after, ev),
    };
  } else {
    pullWait = null;
  }
  const threw = ev.t === 'dart' || (ev.t === 'next' && before.turn.length > 0);
  siegePull = isRealtimeGame(match) && threw && visitEnded && after.winner == null && !waitForPull && !advanceNow
    && !fromPreviousVisit ? { id: match.id, at: match.log.length, until: Date.now() + SIEGE_PULL_MS } : null;
  if (!ev._remote || screen === 'game') renderGame();  // (the other player's darts don't fetch this one from another page)
}
// In a real-time siege Undo takes back the dart and leaves the clock alone, or it would send the horde back too.
// Only where that leaves the safehouse fallen does it go back to the moment of the dart (with none thrown: to the start).
const siegeDart = log => log.findLastIndex(e => e.t !== 'tick' && e.src !== 'bot');
const canUndoSiege = () => siegeDart(match.log) >= 0 || compute(match).winner != null;
function undoInSiege() {
  const at = siegeDart(match.log);
  const gone = match.log[at];
  const since = match.log.splice(Math.max(0, at)).filter(e => e.t === 'tick');
  if (gone && compute({ ...match, log: [...match.log, ...since] }).winner == null) match.log.push(...since);
  return gone;
}
function enterOnlineUndo(index = null) {
  online.enter('room.undo', { index, send: () => {
    if (!connected) return false;
    if (!canUndoSent()) return null;
    return online.sendUndo({ baseSeq: match.online.seq ?? match.seq ?? 0, index });
  } });
  watchSending();
}
export function undo() {
  clearMentalMath();
  clearTipVoice();
  if (isOnlineMatch(match)) {
    if (!canUndoOnline()) return;
    onlineEdit = null;
    extendShotClock(10);
    enterOnlineUndo();
    return;
  }
  const siege = isRealtimeGame(match) && !warmupActive(match);
  if (siege && !canUndoSiege()) return;
  clearTurnWait();
  if (isRealtimeGame(match)) {
    stopRtTimer();
    if (rt.running && !rt.paused) {
      flushRtTick();
      seen.len = match.log.length;  // or that tick would hide from the next render that a dart has gone
    }
    rt.pendingSec = 0;
    rt.paused = true;
    rt.lastMs = Date.now();
  }
  if (gameById(match?.gameId)?.kind === 'arcade' && usingCamera()) arcadeBoardOpen = true;
  if (warmupActive(match)) {
    if (warmupUndo(match.warmup)) { store.set('match', match); renderGame(); }
    return;
  }
  // Undo is for the people playing: the computer's darts since go with the dart being undone
  // (it throws again when its turn comes back round).
  const won = compute(match).winner != null;
  let gone;
  if (siege) gone = undoInSiege();
  else {
    while (match.log.at(-1)?.src === 'bot') match.log.pop();
    gone = match.log.pop();
  }
  hush();
  if (banter?.at > match.log.length) banter = null;  // (it was about something that didn't happen)
  flash = null;
  pullWait = null;
  held = null;
  localEdit = null;
  bouncePrompt = null;
  tracker.undone(match.id, gone?.t === 'dart' ? gone : undefined);  // a camera dart undone may be about to be put right
  // Whatever those darts earned goes with them: it is worked out again from the darts that are left.
  dropSlips();
  forgetEnded(match.id);
  dropPictures();
  store.set('match', match);
  queueSync();
  if (won) savePractice(store, match, null);
  if (won && match.opts?.tournament) onMatchUndone(match);  // the winning dart undone: so is the result
  if (won && match.opts?.career) onCareerUndone(match);
  if (gone) extendShotClock(10);
  renderGame();
}

// Quit the game in progress, once the player has said they are sure. Its results
// are saved unless they untick the box: the darts thrown so far stay in the stats,
// as an unfinished game. Unticked (or with nothing thrown yet), nothing from it is
// kept, here or on the server.
let quitAsk = null;  // the question, while it is on screen
let quitTick = 0;
let quitNext = null;  // what to do after quitting (e.g. starting a new game)
let quitAbout = '';  // the game it asks about, still open then: another window can put a different one here, or finish it
const quitKey = m => (m ? `${m.id} ${compute(m).winner == null}` : '');
export const thrown = m => m.log.some(e => e.t === 'dart' || e.t === 'visit' || e.t === 'bust' || (e.t === 'next' && e.force));
// Whether to keep what has been thrown: the settings' switch, on until it is turned off.
const saveSwitch = label => `<button class="switchtick quit-save" role="switch" aria-checked="true" data-quit="save"><span>${label}</span><i class="switch"></i></button>`;
// A match of a tournament's bracket is given up, not quit: whoever quits is out, and the
// other goes through (tournament.js, forfeit). Each person in it has a button saying so.
function forfeitHtml(terms, replacing = false) {
  const [a, b] = terms.seats, other = p => (p === a ? b : a);
  const quitters = terms.seats.filter(p => !p.bot);
  const line = p => t('{name} goes through {a}–{b}', { name: esc(other(p).name), a: terms.full, b: Math.min(p.legs, terms.full - 1) });
  return `<h1 id="quitTitle">${t(replacing ? 'You have a game open' : 'Give up the match?')}</h1>
    <p class="muted">${quitters.length > 1 ? t('Whoever gives up is') : t('{name} is', { name: esc(quitters[0].name) })}${t(' out of {name}', { name: esc(terms.name) })}${quitters.length > 1 ? t(', and the other goes through') : t(', and {line}', { line: line(quitters[0]) })}.</p>
    ${thrown(match) ? `${saveSwitch(t(replacing ? 'Save your stats' : 'Save your results?'))}
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, they are thrown away.')}</p>` : ''}
    <div class="row">${quitters.map(p => `<button class="danger" data-quit="yes" data-loser="${p.id}" title="${line(p)}">${t('{name} gives up', { name: esc(p.name) })}</button>`).join('')}
      <button class="primary" data-quit="no">${t(replacing ? 'Cancel' : 'Keep playing')}</button></div>`;
}
// Whether the match has a winner if it ends now: with somebody away the site says, as it may not have
// had their board's word that the leg ended.
const legCounts = m => ((m.online.seats ?? []).some(s => s.connected === false) && m.online.legDone != null
  ? m.online.legDone : compute(m).legsEnded > 0);
// What walking out of this online match costs, said before they do (server/rooms.py _abandon). Between two who were found
// for each other it costs nothing once the other one has had no line for a while (_long_gone); a win that is only a wait
// away is said too, or closing the app would be a way not to lose.
export function leaveTerms(m) {
  if (m.online.status !== 'playing') return t('You will leave this room and return to Online play.');
  const me = m.online.myAccountId ?? account.account?.id ?? null;
  const seats = m.online.seats ?? [];
  const other = seats.find(s => s.controllerAccountId !== me);
  const wins = seats.length === 2 && other && m.gameId !== 'zombies' && legCounts(m);
  if (connected && other?.connected === false && other.leaveFreeAt > 0 && other.leaveFreeAt <= Date.now()) {
    const name = other.displayName, n = Math.ceil(((other.graceUntil ?? 0) - Date.now()) / 1000);
    if (wins && n <= 0) return t('{name} has not come back. End the match to win it.', { name });
    const free = t("{name} has been gone for a while. If you leave now, it doesn't count as a match you left.", { name });
    return wins ? `${free} ${t('In {n} s you can end the match and win it.', { n })}` : free;
  }
  const terms = wins ? t('{name} wins, and it counts as a match you left unfinished.', { name: other.displayName })
    : t('Nobody wins, and it counts as a match you left unfinished.');
  return foundHere(m) && other ? `${terms} ${t('{name} can still rate you.', { name: other.displayName })}` : terms;
}
export function askQuit(onDone = null) {
  closeQuit();
  pauseSiege();
  quitNext = onDone;
  quitAbout = quitKey(match);
  const replacing = !!onDone;
  const terms = match.opts?.tournament ? quitTerms(match) : null;
  const careerNote = match.opts?.career ? `<p class="muted small">${t('Quit now and this career match will not count in your career.')}</p>` : '';
  quitAsk = document.body.appendChild(document.createElement('div'));
  quitAsk.className = 'modal quitask';
  quitAsk.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="quitTitle">${isOnlineMatch(match) ? `
    <h1 id="quitTitle">${t('Leave this online match?')}</h1>
    <p class="muted">${esc(leaveTerms(match))}</p>
    <div class="modal-actions"><button class="primary" data-quit="no">${t('Keep playing')}</button>
      <button class="danger" data-quit="yes">${t('Leave match')}</button></div>` : terms ? forfeitHtml(terms, replacing) : replacing ? `
    <h1 id="quitTitle">${t('You have a game open')}</h1>
    <p class="muted">${t(thrown(match) ? 'Do you want to quit and save your stats?' : 'Do you want to quit it and start a new game?')}</p>
    ${thrown(match) ? `${saveSwitch(t('Save your stats'))}
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, the game is thrown away, darts and all.')}</p>` : ''}
    ${careerNote}
    <div class="modal-actions"><button class="primary" data-quit="no">${t('Cancel')}</button>
      <button class="danger" data-quit="yes">${t('Quit & start new game')}</button></div>` : `
    <h1 id="quitTitle">${t('Are you sure?')}</h1>
    <p class="muted">${t('This game ends here and can\'t be picked up again.')}</p>
    ${thrown(match) ? `${saveSwitch(t('Save your results?'))}
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, the game is thrown away, darts and all.')}</p>` : ''}
    ${careerNote}
    <div class="modal-actions"><button class="primary" data-quit="no">${t('Keep playing')}</button>
      <button class="danger" data-quit="yes">${t('Quit game')}</button></div>`}</div>`;
  quitAsk.querySelector('.primary').focus();
  if (!isRandomMatch(match)) return;
  quitTick = setInterval(() => {  // the other one may go or come back while they think about it
    const line = quitAsk?.querySelector('p');
    if (!line || !match || quitKey(match) !== quitAbout) return;
    const words = leaveTerms(match);
    if (line.textContent !== words) line.textContent = words;
  }, 1000);
}
// Before starting a new game: if one is still open, ask whether to quit it (and save its stats) first.
export function confirmNewGame(proceed) {
  if (!match || compute(match).winner != null) return proceed();
  askQuit(proceed);
}
export function closeQuit() { clearInterval(quitTick); quitAsk?.remove(); quitAsk = null; quitNext = null; }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && quitAsk) { e.preventDefault(); closeQuit(); } });
document.addEventListener('click', e => {
  const button = e.target.closest('.quitask [data-quit]'), answer = button?.dataset.quit;
  if (!answer) return;
  // (the switch is turned where it is; it answers nothing)
  if (answer === 'save') return button.setAttribute('aria-checked', button.getAttribute('aria-checked') !== 'true');
  const save = quitAsk.querySelector('.quit-save')?.getAttribute('aria-checked') === 'true';
  const next = quitNext;
  closeQuit();
  if (answer === 'yes' && match && quitKey(match) === quitAbout) quitGame(save, button.dataset.loser ?? null, next);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeQuit(); });
export function quitGame(save, loser = null, onDone = null) {
  const wasOnline = isOnlineMatch(match);
  if (compute(match).winner == null) gameEvent('game_end', 'left');
  if (wasOnline) {
    if (foundHere() && match.online.status === 'playing') randomOver(match.online.roomId, match.online.seats, true);
    online.leaveRoom().catch(() => {});
  } else {
    if (save) data.saveMatch(match);  // as it stands: every dart of it is already queued
    else data.quitMatch(match);
  }
  const ofTournament = match.opts?.tournament?.id;
  const ofCareer = careerOwner(match);
  if (ofTournament) onMatchQuit(match, loser, save);  // given up: the other goes through
  markQuit(match.id);  // (first: another window hears of the next line at once)
  if (store.get('match', null)?.id === match.id) store.set('match', null);  // (not another window's)
  setMatch(null);
  publishLive({ active: false });
  publishTv(null);
  clearGame();
  if (!wasOnline) data.sync();
  if (onDone) {
    if (screen === 'home') renderHome();
    return onDone();
  }
  if (wasOnline) { openOnline(); return mark(); }
  leaveTo(ofCareer, ofTournament);
}
// The match `was`, on this window's game screen, was quit in another window (app.js, dropQuit): that one has told the
// server, the bracket and the big screen, so this one only leaves.
export function leaveQuit(was) {
  closeQuit();
  clearGame();
  leaveTo(careerOwner(was), was.opts?.tournament?.id);
}
// Whose career a match is of, by the number they have now (the one in opts.career is from when it began).
const careerOwner = m => (m.opts?.career ? m.playerIds?.[0] : null);
function leaveTo(career, tournament) {
  if (career != null) { openCareer(career); return mark(); }
  if (!tournament) return goHome();
  openTournament(tournament);
  mark();
}
// What the game screen held of the match just let go of.
function clearGame() {
  flash = null;
  pullWait = null;
  clearTimeout(flashTimer);
  flashTimer = 0;
  held = null;
  clearInterval(heldTick);
  heldTick = 0;
  clearTimeout(stallTick);
  clearOnlineGraceTimer();
  clearOnlineHoldTimer();
  clearOnlineCorrectTimer();
  clearShotClock();
  clearOnlineReaction();
  clearOnlineToast();
  revokeAllLocalDartSnaps();
  onlineChatDraft = '';
  onlineEdit = null;
  lastConfirmedKey = '';
  clearTurnWait();
  clearCough();
  hush();
  coughKey = '';
  banter = introOf = null;
  sfx.ambienceStop();
  speech.stop();
  numPad.value = ''; numPad.ask = null; numPad.error = '';
}

// ---------- number entry ----------
// Instead of tapping each dart on the board, the whole visit can be typed in
// as one number (games with visit() only: X01, Count Up and 121 Checkout).
export const numPad = {
  value: '',
  ask: null,
  error: '',
};
// How darts are entered: 'total' (the number pad), 'darts' (each on a grid of numbers) or 'board'. With
// phoneScoring on (server/features.py) the switch over the input says, kept on this device only. Off, it is
// the setting "entry" ('pad' or 'board'), which the switch never changes.
export function entryMode() {
  const setting = settings.entry === 'pad' ? 'total' : 'board';
  const kept = phoneScoringEnabled() ? store.get('entryMode', null) : null;
  return ['total', 'darts', 'board'].includes(kept) ? kept : setting;
}
export function setEntry(mode) {
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  dartGrid.mult = 1;
  if (phoneScoringEnabled()) store.set('entryMode', mode);
  else {
    settings.entry = mode === 'total' ? 'pad' : 'board';
    saveSettings();
  }
  renderGame();
}
export const usingPad = game => !!game.visit && entryMode() === 'total';
const hasSwitch = game => phoneScoringEnabled() && game.kind !== 'arcade' && game.collection !== 'world-of-sports' && !game.boardOnly;
const usingGrid = game => hasSwitch(game) && entryMode() === 'darts';
// Totals up to 180 that no three darts can make (the highest three-dart scores skip these).
const IMPOSSIBLE_TOTALS = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179]);
export function padKey(key) {
  if (botUp() || onlineWait()) return;
  if (numPad.error && /^\d$/.test(key)) numPad.value = '';  // a total just refused: a digit begins the next one
  numPad.error = '';
  if (key === 'enter' && !numPad.value && turnWaiting()) return startTurnNow();  // nothing typed: not a score of 0
  if (key === 'back') numPad.value = numPad.value.slice(0, -1);
  else if (key === 'enter') return padEnter();
  else if (numPad.value.length < 3) numPad.value = String(+(numPad.value + key));
  renderGame();
}
function padEnter() {
  const game = gameById(match.gameId), s = compute(match), total = +numPad.value;
  const finish = game.visitDarts?.(s, total);  // null unless this total wins the leg
  if (total > 180) numPad.error = t('180 is the most three darts can score');
  else if (IMPOSSIBLE_TOTALS.has(total)) numPad.error = t("{total} can't be scored with three darts.", { total });
  else if (finish && !finish.length) numPad.error = t("{total} can't be finished from here", { total });
  else if (finish && finish.length > 1) numPad.ask = { total, darts: finish };
  else return padCommit(total, finish ? finish[0] : 3);
  renderGame();
}
export function padQuick(total) {
  if (botUp() || onlineWait() || pauseHolds()) return;
  numPad.error = '';
  numPad.value = String(total);
  padEnter();
}
const QUICK_SCORES = [26, 41, 45, 60, 81, 85, 100];
export function padCommit(total, darts) {
  if (onlineWait() || pauseHolds()) return;
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  push({ t: 'visit', total, darts });
}
export function noScore() {
  if (!match) return;
  const game = gameById(match.gameId), s = compute(match);
  if (s.winner != null || botUp(s) || onlineWait(match, s) || s.turn.length || s.turnOver || pauseHolds()) return;
  if (usingPad(game)) {
    if (numPad.ask) return;
    return padCommit(0, 3);
  }
  push({ t: 'next', force: true });
}
export function bustVisit() {
  if (!match) return;
  const game = gameById(match.gameId), s = compute(match);
  if (s.winner != null || botUp(s) || onlineWait(match, s) || s.turnOver || !game.bust || !game.canBust?.(s) || pauseHolds()) return;
  if (usingPad(game) && (s.turn.length || numPad.ask)) return;
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  push({ t: 'bust' });
}

// Brief feedback for voice scoring and replay downloads.
let gameToast = null;  // {text, bad, until}
let gameToastTimer = 0;
export function showGameToast(text, bad = false) {
  gameToast = { text, bad, until: Date.now() + 2600 };
  clearTimeout(gameToastTimer);
  gameToastTimer = setTimeout(() => {
    if (gameToast && Date.now() >= gameToast.until) gameToast = null;
    if (screen === 'game' && match) renderGame();
  }, 2650);
  if (screen === 'game' && match) renderGame();
}

// ---------- speech-to-score (voice input) ----------
export function micState(st) {
  if (st.error) showGameToast(st.error, true);
  else if (screen === 'game' && match) renderGame();
}
export function handleVoice(alts) {
  if (screen !== 'game' || !match) return;
  if (document.querySelector('.quitask, .firstask')) return;
  const game = gameById(match.gameId), s = compute(match), pad = usingPad(game);
  const opts = { mode: pad ? 'pad' : 'board', askingFinish: pad && !!numPad.ask };
  let parsed = null, heard = alts[0] ?? '';
  for (const alt of alts) {
    const p = parseSpeech(alt, opts);
    if (p) { parsed = p; heard = alt.trim(); break; }
  }
  if (!parsed) {
    if (heard.trim()) showGameToast(t('Didn\'t catch "{heard}"', { heard: heard.trim() }), true);
    return;
  }
  if (parsed.kind === 'cmd' && parsed.cmd === 'undo') {
    if (isOnlineMatch(match)) {
      if (!canUndoOnline()) {
        return showGameToast(t('Undo is only available before your turn ends.'), true);
      }
      numPad.value = ''; numPad.ask = null; numPad.error = '';
      undo();
      return showGameToast(t('"{heard}" → Undo', { heard }));
    }
    if (!match.log.length) return;
    numPad.value = ''; numPad.ask = null; numPad.error = '';
    undo();
    return showGameToast(t('"{heard}" → Undo', { heard }));
  }
  if (s.winner != null || botUp(s) || onlineWait(match, s) || turnWaiting()) return;
  if (parsed.kind === 'cmd') {
    if (parsed.cmd === 'bust') { bustVisit(); return showGameToast(t('"{heard}" → Bust', { heard })); }
    if (parsed.cmd === 'noscore') { noScore(); return showGameToast(t('"{heard}" → No score', { heard })); }
    if (parsed.cmd === 'next' && !pad && !s.lastVisit?.auto) { push({ t: 'next' }); return showGameToast(t('"{heard}" → End turn', { heard })); }
    return;
  }
  if (parsed.kind === 'fin' && pad && numPad.ask) {
    if (!numPad.ask.darts.includes(parsed.darts)) return showGameToast(t("Can't finish in {n}", { n: parsed.darts }), true);
    padCommit(numPad.ask.total, parsed.darts);
    return showGameToast(tp(parsed.darts, '"{heard}" → {n} dart', '"{heard}" → {n} darts', { heard }));
  }
  if (parsed.kind === 'visit' && pad) {
    padQuick(parsed.total);
    return showGameToast(`"${heard}" → ${parsed.total}`);
  }
  if (parsed.kind === 'darts' && !pad) {
    const entered = [];
    const warmup = warmupActive(match) ? match.warmup : null;
    const log = warmup?.log ?? match.log;
    for (const d of parsed.darts) {
      const cur = compute(aheadMatch());
      // A transcript belongs to one physical visit, even when the same player goes again.
      if (cur.winner != null || cur.turnOver || cur.current !== s.current ||
          cur.visitStarts.length !== s.visitStarts.length || cur.chooser != null ||
          game.needsChoice?.(cur) || botUp(cur) || onlineWait(match, cur) || turnWaiting()) break;
      const count = log.length;
      const sent = push({ t: 'dart', ...d, src: 'voice' });
      // Online the log grows when the server answers. Never acknowledge a dart that was neither recorded nor sent.
      if (log.length === count && !sent) break;
      entered.push(dartLabel(d));
      if (warmup && (warmup.done || !warmup.turn.length)) break;
    }
    if (entered.length) showGameToast(`"${heard}" → ${entered.join(' ')}`);
  }
}
function padHtml(s) {
  const game = gameById(match.gameId);
  const midVisit = s.turn.length && !s.turnOver;
  const waiting = botUp(s) || onlineWait(match, s);
  const msg = numPad.error || (waiting ? t('{name} is throwing', { name: esc(s.players[s.current]) }) : midVisit ? t('Finish this visit on the board, or undo those darts')
    : numPad.ask ? t('{total} to finish. How many darts?', { total: numPad.ask.total })
    : s.legWon ? t('{name} won the {unit}', { name: esc(s.players[s.legWon.player]), unit: t(s.legWon.set ? 'set' : 'leg') })
    : s.bust != null ? t('{name} busted', { name: esc(s.players[s.bust]) })
    : s.lastVisit ? t('{name} scored {total}', { name: esc(s.players[s.lastVisit.player]), total: s.lastVisit.total }) : t('Type the visit total'));
  const off = waiting || midVisit || s.winner != null ? 'disabled' : '';
  const bustOff = off || !game.canBust?.(s) ? 'disabled' : '';
  const quick = numPad.ask ? ''
    : `<div class="pad-quick">${QUICK_SCORES.map(n => `<button data-quick="${n}" ${off}>${n}</button>`).join('')}</div>
       <div class="pad-fast${game.bust ? '' : ' solo'}"><button data-act="noscore" ${off}>${t('No score')}</button>${
         game.bust ? `<button class="bust-btn" data-act="bust" ${bustOff}>${t('Bust')}</button>` : ''}</div>`;
  const keys = numPad.ask
    ? numPad.ask.darts.map(n => `<button class="primary" data-fin="${n}">${tp(n, '{n} dart', '{n} darts')}</button>`).join('')
      + `<button class="wide" data-key="cancel">${t('Cancel')}</button>`
    : [7, 8, 9, 4, 5, 6, 1, 2, 3].map(n => `<button data-key="${n}" ${off}>${n}</button>`).join('')
      + `<button data-key="back" ${off} aria-label="${esc(t('Delete'))}">⌫</button><button data-key="0" ${off}>0</button>
         <button class="primary" data-key="enter" ${off}>${t('Enter')}</button>`;
  return `<div class="pad-out ${numPad.error ? 'bad' : ''}">${numPad.ask ? numPad.ask.total : numPad.value || '0'}</div>
    <div class="pad-msg ${numPad.error ? 'warn' : ''}">${msg}</div>${quick}<div class="pad-keys">${keys}</div>`;
}

// ---------- a dart entered by hand ----------
// On the board, or typed: it puts right the dart being corrected, or it is the next one.
function enterDart(d) {
  if (onlineEdit && onlineEdit.index != null && isOnlineMatch(match)) return commitOnlineBoardEdit(d);
  if (localEdit && localEdit.index != null && !isOnlineMatch(match)) return commitLocalBoardEdit(d);
  if (!botUp() && !onlineWait()) return push({ t: 'dart', src: 'tap', ...d });
}
// Typed on a keyboard (typedart.js): 20, T20, D16, 25, 50, then Enter.
let typed = { text: '', bad: false, id: null, at: 0 };
const typedText = () => (typed.id === match?.id && typed.at === entered() ? typed.text : '');  // (another dart since: it was for that one)
const entered = () => match.log.length + (match.warmup?.log?.length ?? 0);
const correcting = () => (isOnlineMatch(match) ? onlineEdit?.index != null : localEdit?.index != null);
// Whether numbers typed now are darts, not the total of a visit. (Never with the feature 'typedDarts' off: T is the TV view then.)
export const typesDarts = game => featureOn('typedDarts') && (!usingPad(game) || warmupActive(match) || correcting());
function setTyped(text, bad = false) {
  typed = { text, bad, id: match.id, at: entered() };
  announce(bad ? t("{dart} isn't on the board.", { dart: text }) : text);
  renderGame();
}
// True if the key was for a dart being typed.
export function typeDart(e, s) {
  const game = gameById(match.gameId), text = typedText();
  if (!typesDarts(game) || (!correcting() && (s.winner != null || s.chooser != null || botUp(s) || onlineWait(match, s)))) return false;
  if (!text && e.shiftKey && /^[a-z]$/i.test(e.key)) return false;  // Shift+T is the TV view
  const next = typeKey(text, e.key, { bust: !!game.bust });
  if (next != null) { if (next !== text || typed.bad) setTyped(next); return true; }
  if (!text) return false;
  if (e.key === 'Backspace') { setTyped(text.slice(0, -1)); return true; }
  if (e.key === 'Escape') { setTyped(''); return true; }
  if (e.key === ' ') return true;  // End turn, with a dart half typed: finish it or take it back first
  if (e.key !== 'Enter') return false;
  const dart = typedDart(text);
  if (!dart) { setTyped(text, true); return true; }
  const was = typed, n = entered(), fixing = correcting();
  typed = { ...was, text: '' };
  const sent = enterDart(dart);
  if (sent || fixing || entered() !== n) announce(spoken(dart), true);
  else typed = was;  // not taken (the pause between turns): it stays typed
  return true;
}
const typedHtml = () => (typedText() ? `<div class="micbar ${typed.bad ? 'bad' : 'ok'} typed-dart"><b>${esc(typedText())}</b> ${typed.bad
  ? t("{dart} isn't on the board.", { dart: esc(typedText()) }) : t('Enter scores this dart, Backspace takes it back.')}</div>` : '');

// ---------- each dart on a grid of numbers ----------
const GRID = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];  // round the board from the top
const dartGrid = { mult: 1 };  // Single, Double or Treble, for the next dart only
export function gridRing(mult) {
  dartGrid.mult = mult;
  renderGame();
}
export function gridDart(bed) {  // 1 to 20, 25, or 50 for the bull
  if (!match || botUp() || onlineWait()) return;
  const mult = dartGrid.mult, log = () => match.log.length + (match.warmup?.log?.length ?? 0), was = log();
  const dart = bed === 50 ? { seg: 25, mult: 2 } : { seg: bed, mult: bed === 25 ? 1 : mult };
  dartGrid.mult = 1;  // back to Single: a Treble left on would score the next dart wrong
  const sent = push({ t: 'dart', ...dart, src: 'tap' });
  if (!sent && log() === was) dartGrid.mult = mult;  // not taken: the screen still says Treble
}
function gridHtml(s) {
  const off = botUp(s) || onlineWait(match, s) || s.winner != null || s.chooser != null ? 'disabled' : '';
  const rings = [[1, t('Single')], [2, t('Double')], [3, t('Treble')]].map(([m, name]) =>
    `<button class="${m === dartGrid.mult ? 'on' : ''}" data-ring="${m}" aria-pressed="${m === dartGrid.mult}" ${off}>${name}</button>`).join('');
  const beds = GRID.map(n => `<button data-bed="${n}" ${off}>${dartLabel({ seg: n, mult: dartGrid.mult })}</button>`).join('');
  return `<div class="grid-rings" role="group">${rings}</div><div class="grid-beds">${beds}</div>
    <div class="grid-bulls"><button data-bed="25" ${off}>25</button><button data-bed="50" ${off}>${t('Bull')}</button></div>`;
}
// One line for somebody's first visit on the board.
function boardTip(game, warming) {
  if (!hasSwitch(game) || usingGrid(game) || (usingPad(game) && !warming) || usingCamera() || store.get('boardTipSeen', false)) return '';
  if (!warming && match.log.length >= 3) { store.set('boardTipSeen', true); return ''; }
  return `<p class="entry-tip">${t('Tap where each dart landed. Hold to zoom.')}</p>`;
}
// The switch over the input. It is made when it is first wanted: with the flag off the page is as it was.
function drawEntrySwitch(game, shown, warming) {
  const wrap = document.querySelector('.boardwrap');
  let box = wrap?.querySelector?.('.entry-switch');
  if (!shown) return box?.remove();
  if (!box) {
    box = document.createElement('div');
    box.className = 'entry-switch';
    box.setAttribute('role', 'group');
    wrap.prepend(box);
  }
  box.setAttribute('aria-label', t('How to enter scores'));
  box.innerHTML = entrySwitchHtml(game, warming);
}
function entrySwitchHtml(game, warming) {
  const total = !!game.visit && !warming;
  const now = usingGrid(game) ? 'darts' : total && usingPad(game) ? 'total' : 'board';
  return `${[total && ['total', t('Total')], ['darts', t('Each dart')], ['board', t('Board')]]
    .filter(Boolean).map(([mode, name]) => `<button class="${mode === now ? 'on' : ''}" data-act="entry" data-entry="${mode}" aria-pressed="${mode === now}">${name}</button>`).join('')}`;
}

// ---------- TV view ----------
// Another way to see a game (for one or two players): the board gets the screen
// and the scores go in one scoreboard along the bottom, a line per player, the
// way a match is shown on television.
export const canTv = (game, s) => game.id === 'zombies' ? s.players.length <= 4 : game.kind !== 'arcade' && s.players.length <= 2;
const autoTv = () => settings.view == null && entryMode() === 'board' && (boardScoring() || phone.scoring());
// What somebody new was given waits for the cameras on a phone (phoneTv, newdefaults.js), until they turn it on there themselves.
const tvWaits = () => settings.phoneTv === 'cameras' && phoneGameEnabled() && onPhone() && !(autoScoreOn() && (boardScoring() || phone.scoring()));
const usingTv = (game, s) => canTv(game, s) && ((settings.view === 'tv' && !tvWaits()) || autoTv());
// The switch in View, and Shift+T.
export function toggleTv() {
  const on = (settings.view === 'tv' && !tvWaits()) || autoTv();
  if (!on && settings.view === 'tv') settings.phoneTv = true;
  settings.view = on ? 'cards' : 'tv';
}
export const viewHidesOnline = () => simpleOn() || usingTv(gameById(match.gameId), compute(match));  // its chat, reactions and call
// Zoomed in on what to aim at: on, off, or (somebody new's, newdefaults.js) only while cameras score, and in the sports,
// which are framed like that in every view.
export const tvCamOn = () => (settings.tvCam === 'cameras'
  ? boardScoring() || phone.scoring() || gameById(match?.gameId)?.collection === 'world-of-sports' : settings.tvCam !== false);
const tvPipOn = () => settings.tvPip !== false;
const CHECKOUT_GAMES = ['x01', 'c121', 'rcheckout'];  // a last dart at a double (or the bull) is a checkout in these only
const REPLAY_GAMES = [...CHECKOUT_GAMES, 'd99', 'free'];
const TV_PEEK_MS = 900;
let tvPeek = null;  // {at: match.log.length, cam, until} briefly follows a dart outside the current frame
let tvPeekTimer = 0;
let lastTvCam = null;  // the TV camera shot on screen before the latest dart landed
let tvPanned = false;  // true while the player has manually dragged the zoomed-in board
let lastAutoCamKey = '';
// The camera close-up in the corner (a checkout, a 180): a new picture of the
// bed a little under once a second, for as long as that bed is the one to watch.
let tvPipTimer = 0;
let tvPipKey = '';   // the bed being followed; '' while the close-up is off
let tvPipWrap = null;  // ...and the box it is shown in (the game screen is built afresh each time it opens)
let tvPipRun = 0;    // every start and stop moves this on, so a picture that arrives late belongs to nothing
function stopTvPip() {
  clearTimeout(tvPipTimer);
  tvPipTimer = 0;
  tvPipKey = '';
  tvPipWrap = null;
  tvPipRun++;
}
function syncTvPip(bed, title) {
  const wrap = document.querySelector('.tvpip');
  if (!wrap || !bed) {
    stopTvPip();
    if (wrap) wrap.hidden = true;
    return;
  }
  const rad = bed.seg === 25 ? 40 : bed.mult === 2 ? 48 : 55;
  const key = `${bed.seg}x${bed.mult}`;
  const labelEl = wrap.querySelector('.tvpip-head b');
  if (labelEl) labelEl.textContent = title;
  if (key === tvPipKey && wrap === tvPipWrap) return;  // already following it, a picture on its way or due
  stopTvPip();
  tvPipKey = key;
  tvPipWrap = wrap;
  const run = tvPipRun, img = wrap.querySelector('img');
  // Still the close-up that is wanted? If its screen has gone, it ends (and can be started again).
  const wanted = () => {
    if (run !== tvPipRun) return false;
    if (screen === 'game' && match && wrap.isConnected) return true;
    stopTvPip();
    return false;
  };
  const tick = () => {
    if (!wanted()) return;
    const next = new Image();
    const arrived = (shown, wait) => () => {
      if (!wanted()) return;
      if (shown && img) img.src = next.src;
      wrap.hidden = !shown;
      tvPipTimer = setTimeout(tick, wait);
    };
    next.onload = arrived(true, 700);
    next.onerror = arrived(false, 2000);  // no camera sees that bed just now: look again in a while
    next.src = `/api/cameras/focus.jpg?seg=${bed.seg}&mult=${bed.mult}&radius=${rad}&t=${Date.now()}`;
  };
  tick();
}
function tvHtml(game, s, simple = false) {
  const disputed = isOnlineMatch(match) && match.online.status === 'disputed';
  const curSeat = isOnlineMatch(match) && onlineHolding(match) ? (match.online.turnSeat ?? s.current) : s.current;
  if (game.id === 'zombies') {
    return `<div class="siege-tv">
      <div><span>${t('Safehouse')} <b>${s.hp}/${s.maxHp}</b></span>
        <span>${t('Wave')} <b>${s.wave}</b></span><span>${t('Score')} <b>${s.score}</b></span></div>
      <div>${s.players.map((name, i) =>
        `<span${s.winner == null && i === curSeat ? ' aria-current="true"' : ''}><strong>${esc(name)}</strong> ${t('Kills')} <b>${s.kills[i]}</b></span>`).join('')}</div>
    </div>`;
  }
  if (game.tv) {
    const rows = s.players.map((p, i) => ({ p, i, ...game.tv(s, i) }));
    const sets = rows[0].sets != null;
    return `<table class="tv"><thead><tr><th class="title">${esc(game.tvTitle(s))}</th>
      ${sets ? `<th>${t('Sets')}</th>` : ''}<th>${t('Legs')}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td>
      <th>${t('100+')}</th><th>${t('140+')}</th><th>${t('180s')}</th><th>${t('Average')}</th>`}</tr></thead>
      ${rows.map(r => `<tr class="${!disputed && playerWon(s, r.i) ? 'win' : s.winner == null && r.i === curSeat ? 'cur' : ''}">
        <td class="name">${playerFlag(r.i)}${esc(r.p)}${onlineSeatBadge(r.i)}</td>${sets ? `<td>${r.sets}</td>` : ''}<td>${r.legs}</td><td class="score">${bigOf(r.i, r.score)}</td>
        ${simple ? '' : `<td class="gap"></td><td>${r.t100}</td><td>${r.t140}</td><td>${r.t180}</td><td class="avg">${r.average}</td>`}</tr>`).join('')}
    </table>`;
  }
  const title = game.tvTitle?.(s) ?? t(game.name);
  return `<table class="tv"><thead><tr><th class="title">${esc(title)}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td><th>${t('Progress')}</th>`}</tr></thead>
    ${s.players.map((p, i) => {
      const v = game.summary(s, i, summaryView());
      return `<tr class="${!disputed && s.winner != null && s.winner >= 0 && playerWon(s, i) ? 'win' : s.winner == null && i === curSeat ? 'cur' : ''}">
        <td class="name">${playerFlag(i)}${esc(p)}${onlineSeatBadge(i)}</td><td class="score">${bigOf(i, v.big)}</td>
        ${simple ? '' : `<td class="gap"></td><td class="avg">${esc(v.small ?? '')}</td>`}</tr>`;
    }).join('')}
  </table>`;
}

// ---------- game ----------
// A window drawn narrower, or wider again, changes between the phone's layout and the other.
globalThis.matchMedia?.(PHONE)?.addEventListener?.('change', () => { if (screen === 'game' && match && phoneGameEnabled()) renderGame(); });
export const gameBoard = {
  ui: null,
  holdingDarts: () => holding() || pullWaiting() || turnWaiting() || (isOnlineMatch(match) && onlineHolding(match)),
  reviewedEvent: null,
  statsToggled: null,  // match where the player switched away from the default finish view
};
// Leave the last visit visible in sports until someone asks for the stats.
const statsUp = s => s.winner != null && (gameById(match.gameId).collection === 'world-of-sports'
  ? gameBoard.statsToggled === match.id : gameBoard.statsToggled !== match.id);
export function toggleMatchStats() {
  gameBoard.statsToggled = gameBoard.statsToggled === match.id ? null : match.id;
  renderGame();
}
// A match against somebody who was found (screens/findmatch.js), once it is over: the stars for them, over the match's
// own figures, and the way on. The same two again is the main one while they are there: few people may be looking.
const foundHere = (m = match) => isRandomMatch(m) && findMatchEnabled();
function foundRateHtml() {
  const { roomId, seats, status } = match.online;
  const other = seats?.find(s => s.controllerAccountId !== (match.online.myAccountId ?? account.account?.id));
  return other && status !== 'playing' ? rateHtml(roomId, other.displayName, reportCheatingButton(roomId, seats) + blockPlayerButton()) : '';
}
function foundEndHtml(myId) {
  const { rematch, roomId, status } = match.online;
  const alone = rematch?.gone || (rematch?.declined && rematch.fromAccountId !== myId) || notAgain(roomId);
  const another = `<button ${alone ? 'class="primary" ' : ''}data-act="find-another">${t('Find another match')}</button>`;
  if (alone) return another;
  const off = status === 'finished' && connected ? '' : 'disabled';
  return another + ((rematch?.votes ?? []).includes(myId) ? `<button class="primary" data-act="online-rematch-cancel" ${off}>${t('Waiting for rematch…')}</button>`
    : `<button class="primary" data-act="online-rematch" ${off}>${t('Rematch')}</button>`);
}
// The country flag for player i, if set on their profile (or for a Career Mode AI pro).
const playerFlag = i => {
  const cf = match?.opts?.career?.proCountry ?? match?.opts?.career?.proFlag;
  if (cf && i === 1) return flagHtmlFor(cf);
  return flagHtml(match?.playerIds?.[i]);
};
// The darts a player is throwing in this game, said beside their name once they have more than one set.
function playingWith(i) {
  const set = match.darts?.[i], id = match.playerIds?.[i];
  return set && setsOf(id, true).length > 1 ? ` <span class="muted small">· ${esc(dartsName(set))}</span>` : '';
}
// What the last render showed, so that what changed since can move: a dart that has just come
// into its slot, a score counting down, the next player's card coming up (moved() below).
const seen = { id: null, len: 0, throws: 0, turn: 0, current: null, targetKey: null, bigs: [], pulling: false };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function dartCamsStageHtml(inSlots, roomId, visitKey) {
  const snaps = online.visitSnaps ?? [null, null, null];
  const entries = [0, 1, 2].map(i => {
    const snap = snaps[i] ?? null;
    const localUrl = localDartSnapUrls[i] && (!localDartSnapVisitKey || !visitKey || localDartSnapVisitKey === visitKey)
      ? localDartSnapUrls[i]
      : null;
    const dartEv = inSlots[i] ?? (snap && snap.seg != null && snap.mult != null ? { seg: snap.seg, mult: snap.mult } : null);
    const imgSrc = snap?.snapId ? snapUrlFor(roomId, snap.snapId) : localUrl;
    return { i, dartEv, imgSrc };
  });
  let latestIdx = -1;
  for (let i = 2; i >= 0; i--) {
    if (entries[i].dartEv || entries[i].imgSrc) { latestIdx = i; break; }
  }
  return entries.map(({ i, dartEv, imgSrc }) => {
    const bed = dartEv ? dartLabel(dartEv) : '—';
    const cls = ['dart-cam-card'];
    if (i === latestIdx) cls.push('latest');
    if (dartEv || imgSrc) cls.push('landed');
    const body = imgSrc
      ? `<button type="button" class="dart-cam-zoom" data-act="online-dart-zoom" data-slot="${i}"><img src="${esc(imgSrc)}" alt="${esc(t('Dart {n}', { n: i + 1 }))}: ${esc(bed)}" loading="eager"></button>`
      : `<div class="dart-cam-empty"><span>${esc(dartEv ? t('No camera snap') : t('Waiting for dart'))}</span></div>`;
    return `<div class="${cls.join(' ')}" data-slot="${i}">
      <div class="dart-cam-head"><span class="dart-cam-slot">${t('Dart {n}', { n: i + 1 })}</span><b class="dart-cam-bed">${esc(bed)}</b></div>
      <div class="dart-cam-media">${body}</div>
    </div>`;
  }).join('');
}

// The lightbox: one close-up, large, until tapped or Escape. It is on the body, so scoring that redraws the
// cards leaves it up.
function zoomDartSnap(slot) {
  const img = document.querySelector(`.dart-cam-card[data-slot="${Number(slot)}"] img`);
  if (!img) return;
  const box = document.createElement('dialog');
  box.className = 'dart-zoom';
  const big = document.createElement('img');
  big.src = img.src;
  big.alt = img.alt;
  const shut = document.createElement('button');
  shut.className = 'ghost';
  shut.textContent = t('Close');
  box.append(big, shut);
  box.addEventListener('click', () => box.close());
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
}

let said = null;  // the match as last read out (gameNews)
// Keep the dialog outside .side so scoring and timers never replace the reader's DOM.
function ruleText(game) {
  return rulesHtml(game.id)
    ?? (menu.rules instanceof Promise ? `<p class="muted">${t('Loading the rules…')}</p>`
    : menu.rules?.[game.id] ?? noRulesHtml(game));
}
function gameRulesHtml(game) {
  return `<div class="modal game-rules-back" data-act="game-rules-close">
    <section class="modal-card game-rules-card" role="dialog" aria-modal="true" aria-labelledby="gameRulesTitle">
      <h1 id="gameRulesTitle">${t('How to play {game}', { game: esc(t(game.name)) })}</h1>
      <div class="game-rules-content rules-box">${sportRules(game, match.opts ?? {}, match.players, ruleText(game))}</div>
      <div class="modal-actions"><button class="primary game-rules-dismiss" data-act="game-rules-close">${t('Close')}</button></div>
    </section>
  </div>`;
}
export function openGameRules() {
  const host = document.querySelector('.game-rules-host');
  if (!match || !host || host.dataset.matchId != null) return;
  const game = gameById(match.gameId);
  if (game.collection !== 'world-of-sports') return;
  host.dataset.matchId = match.id;
  if (!rulesHtml(game.id)) {
    if (!menu.rules || (!(menu.rules instanceof Promise) && !Object.keys(menu.rules).length)) {
      menu.rules = null;
      loadRules();
    }
  }
  host.innerHTML = gameRulesHtml(game);
  if (menu.rules instanceof Promise) {
    const body = host.querySelector('.game-rules-text');
    const loaded = () => {
      if (body?.isConnected) body.innerHTML = ruleText(game);
    };
    menu.rules.then(loaded, loaded);
  }
  $app.querySelector?.('.game-rules-dismiss')?.focus?.();
}
export function closeGameRules(target) {
  const host = document.querySelector('.game-rules-host');
  if (host?.dataset?.matchId == null) return false;
  if (target?.closest?.('.game-rules-card') && !target.closest('.game-rules-dismiss')) return false;
  delete host.dataset.matchId;
  host.innerHTML = '';
  $app.querySelector?.('[data-act="game-rules"]')?.focus?.();
  return true;
}
function teamCards(s, current) {
  return '<div class="players">' + [0, 1].map(side => {
    const active = s.winner == null && s.opts.teams[current] === side;
    const won = s.winner != null && s.opts.teams[s.winner] === side;
    const members = s.players.map((name, i) => {
      if (s.opts.teams[i] !== side) return '';
      const up = active && i === current;
      let contribution = s.contributions?.[i] ?? s.scorers?.[i];
      if (s.wicketsTaken && i % 2 !== s.batter) contribution = tp(s.wicketsTaken[i], '{n} wicket', '{n} wickets');
      if (s.nextSeat && s.balance != null) contribution = t('Steps') + ' ' + contribution;
      return `<div class="team-member${up ? ' up' : ''}">${up ? '▶ ' : ''}${esc(name)}${contribution != null ? ' · ' + esc(contribution) + (s.opts.balancedAmbrose ? '/2' : '') : ''}</div>`;
    }).join('');
    return `<div class="pcard side-${side} ${won ? 'win' : active ? 'cur' : ''}">
      <div class="name">${esc(teamName(side, s.opts))}</div><div class="big">${(s.teamScores ?? s.goals)[side]}</div>${s.frames && s.opts.bestOf > 1 ? t('Frames') + ' · ' + s.frames[s.opts.teams.indexOf(side)] : ''}${members}</div>`;
  }).join('') + '</div>';
}

export function renderGame() {
  if (account.locked) return renderLanding();
  menu.rulesOpen = false;  // the menu, when it is next seen, starts from its games
  if (screen !== 'game' || !document.querySelector('.game')) {
    setScreen('game');
    $app.innerHTML = `<div class="game"><div class="arcade-stage" hidden></div><div class="arcade-asks" hidden></div><div class="side"></div>
      <div class="boardwrap"><button class="conn camera-corner" data-act="cam-quick" aria-haspopup="dialog"></button><div class="camera-wait" role="alert" hidden></div><div class="takeout-status" role="status"></div><div class="dart-cams-stage" hidden></div><div class="board-stage"><div class="tvcam-tag" hidden></div><div class="tvpip" hidden><div class="tvpip-head"><span class="dot"></span><b>${t('Camera')}</b><button class="ghost" data-act="tvpip-off" title="${esc(t('Hide camera preview'))}" aria-label="${esc(t('Hide camera preview'))}">×</button></div><img alt="${esc(t('Live camera close-up'))}"></div><svg id="board"></svg><div class="pad"></div><div class="matchstats" hidden></div></div></div><div class="tvbar"></div></div><div class="game-rules-host"></div>`;
    unmountArcade();
    const onPan = () => {
      tvPanned = true;
      tvPeek = null;
      clearTimeout(tvPeekTimer);
      const tag = document.querySelector('.tvcam-tag');
      if (tag && !tag.hidden) {
        tag.classList.add('panned');
        if (document.querySelector('.game.phone')) {
          if (!tag.querySelector('.pg-zoom.panned')) {
            tag.insertAdjacentHTML('beforeend', `<button type="button" class="pg-zoom panned">${t('Reset')}</button>`);
          }
        } else {
          tag.innerHTML = `<span class="dot"></span><b>${t('Manual view')}</b><span class="muted"> · ${t('Reset')}</span>`;
        }
      }
    };
    document.querySelector('.tvcam-tag')?.addEventListener('click', () => {
      if (!tvPanned) return;
      tvPanned = false;
      renderGame();
    });
    gameBoard.ui = buildBoard(document.getElementById('board'), d => {
      enterDart(d);
    }, { onPan, still: () => !!document.querySelector('.game.phone') });
  }
  const game = gameById(match.gameId);
  const landed = landingWait && landingWait.event === match.log.at(-1);
  const waiting = landed && Date.now() < landingWait.until;
  const landingPreview = waiting && landingWait.preview;
  if (waiting && !landingPreview) {
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => { if (screen === 'game' && match) renderGame(); }, landingWait.until - Date.now());
    publishTv(match);
    return;
  }
  if (!waiting) landingWait = null;
  const rulesHost = document.querySelector('.game-rules-host');
  if (rulesHost?.dataset?.matchId != null && rulesHost.dataset.matchId !== String(match.id)) closeGameRules();
  const s = landingPreview || compute(match);
  if (!landingPreview && boardScoring()) boardClaim.matchState?.(String(match.id ?? match.started), s.winner != null);
  if (match.opts?.career && introOf !== match.id && !warmupActive(match)) {
    introOf = match.id;
    if (!match.log.length) opponentSays(opponentIntro(match));  // (not when a match is opened again half way)
  }
  loadBases();  // (once a game: what everyone held before it)
  if (s.winner != null && photoAsk && photosOn() === null) askPhotos();
  if (flash && flash.onPull && (!usingCamera() || !flashHoldOn())) {
    flash = { ...flash, onPull: false, until: Date.now() + flashDuration(flash) };
  }
  if (flash && (flash.id !== match.id || (flash.until != null && Date.now() >= flash.until))) flash = null;
  if (pullWait && (pullWait.id !== match.id || pullWait.at !== match.log.length || !usingCamera())) pullWait = null;
  clearTimeout(flashTimer);
  flashTimer = 0;
  if (focus && (focus.event !== match.log.at(-1) || Date.now() >= focus.until)) focus = null;
  const refreshAt = Math.min(flash?.until ?? Infinity, focus?.until ?? Infinity, landingWait?.until ?? Infinity,
    siegePulling() ? siegePull.until : Infinity, bounceAsking() ? bouncePrompt.until : Infinity);
  if (Number.isFinite(refreshAt)) flashTimer = setTimeout(() => { if (screen === 'game' && match) renderGame(); }, refreshAt - Date.now());
  if (held && !holding()) held = null;
  clearInterval(heldTick);
  if (held) heldTick = setInterval(() => {
    if (screen !== 'game' || !match || !holding()) { clearInterval(heldTick); if (screen === 'game' && match) renderGame(); return; }
    const el = document.querySelector('.visithold b');
    if (el) el.textContent = heldLeft();
  }, 250);
  const warming = warmupActive(match);
  const w = warming ? match.warmup : null;
  const pulling = !warming && pullWaiting();
  const review = endReview(s);
  const newEnd = game.reviewBout && gameBoard.reviewedEvent === match.log.at(-1);
  const view = landingPreview || (pulling && s.winner == null ? pullWait.preview : s);
  // Scores, busts, wins and whose throw it is are read out (announce.js).
  if (!warming) {
    said = tell(gameNews, said, {
      id: match.id, view, at: match.log.findLastIndex(e => e.t !== 'next' || e.force) + 1,
      scores: view.players.map((p, i) => `${p} ${String(game.summary(view, i).big).replace(/<[^>]*>/g, ' ')}`),
      result: s.winner == null ? '' : s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] }),
    });
  } else if (said?.id !== match.id || said.up !== w.current) {
    said = { id: match.id, scores: [], what: '', up: w.current };
    if (s.players.length > 1) announce(t('{name} to throw', { name: s.players[w.current] }));
  }
  const pad = !warming && usingPad(game);
  const grid = usingGrid(game);
  // The TV view: the player cards give way to one scoreboard along the bottom.
  const tv = !warming && usingTv(game, s);
  // A phone's own layout (phonegame.js), behind phoneGame. What it has no place for yet keeps the one it had.
  const phoneUi = phoneGameEnabled() && onPhone() && phoneFits(game) && !isOnlineMatch(match) && !match.opts?.career && !match.opts?.teams;
  const simple = !warming && !phoneUi && simpleOn();
  const flashing = !warming && !landingPreview && !!flash;
  const arcade = !warming && game.kind === 'arcade';
  const boardOpen = arcade ? (arcadeBoardOpen == null ? !usingCamera() : arcadeBoardOpen) : true;
  const gameEl = document.querySelector('.game');
  gameEl.classList.toggle('arcade-full', arcade);
  gameEl.classList.toggle('arcade-board-open', arcade && boardOpen && s.winner == null);
  gameEl.classList.toggle('tv', tv && !phoneUi);
  gameEl.classList.toggle('phone', phoneUi);
  gameEl.classList.toggle('close', phoneUi && tv);
  gameEl.classList.toggle('over', phoneUi && !warming && s.winner != null);
  gameEl.classList.toggle('simple', simple);
  const inlineRecap = flashing && game.collection === 'world-of-sports' && s.winner == null;
  const overlay = flashing && !inlineRecap && !phoneUi;  // (a phone says it in the thrower's own box)
  gameEl.classList.toggle('flashing', overlay);
  const stageEl = document.querySelector('.arcade-stage');
  if (stageEl) stageEl.toggleAttribute('hidden', !arcade);
  if (!arcade) unmountArcade();
  // What the hidden scoreboard would ask or say, over the street.
  const asksEl = document.querySelector('.arcade-asks');
  if (asksEl) {
    asksEl.innerHTML = arcade ? onlineBannerHtml(s) + bounceBannerHtml() + typedHtml() : '';
    asksEl.toggleAttribute('hidden', !asksEl.innerHTML);
  }
  const tvBar = document.querySelector('.tvbar');
  tvBar.toggleAttribute('hidden', !tv || phoneUi);
  tvBar.innerHTML = tv && !phoneUi ? tvHtml(game, view, simple) : '';
  if (s.winner == null) gameBoard.statsToggled = null;
  const sports = game.collection === 'world-of-sports';
  const sportCard = sports && !warming;
  const sportFinish = sports && s.winner != null && !warming;
  const summary = !arcade && statsUp(s);
  const isOnline = isOnlineMatch(match);
  const hasCameras = isOnline && hasCameraSeat(match.online, { localCameraActive: connected && cameraCount > 0 });
  const closeUps = isOnline && !isRandomMatch(match);  // (none between strangers)
  const dartCamsOn = !warming && shouldShowDartCams({
    isOnline: closeUps,
    simple,
    arcade,
    enabled: settings.onlineDartCams ?? null,
    hasCameras,
    pad: pad || grid,
    summary,
  });
  if (localEdit && (isOnlineMatch(match)
      || (localEdit.mode === 'pick'
        ? !(localEdit.darts?.length && localEdit.darts.every(stillThere))
        : (localEdit.index < 0 || localEdit.index >= match.log.length || !stillThere(localEdit))))) {
    localEdit = null;
  }
  const forceBoardForEdit = ((isOnline && !!onlineEdit && onlineEdit.index != null && onlineEdit.ev?.t === 'dart')
    || (!isOnline && !!localEdit && localEdit.index != null)) && !summary;
  document.getElementById('board').toggleAttribute('hidden', ((pad || grid) && !forceBoardForEdit) || summary);
  const padBox = document.querySelector('.pad');
  padBox.toggleAttribute('hidden', !(pad || grid) || forceBoardForEdit || summary);
  padBox.classList.toggle('dartgrid', grid);
  padBox.innerHTML = forceBoardForEdit || summary ? '' : pad ? padHtml(view) : grid ? gridHtml(view) : '';
  // While a dart is put right there is nothing to choose. A phone's own layout keeps the room for it, so that the board stays put.
  if (phoneScoringEnabled()) drawEntrySwitch(game, hasSwitch(game) && s.winner == null && (phoneUi || !forceBoardForEdit), warming);
  const statsBox = document.querySelector('.matchstats');
  statsBox.toggleAttribute('hidden', !summary);
  if (summary) {
    const sheet = matchSheet(match);
    statsBox.innerHTML = `${foundHere() ? foundRateHtml() : ''}${resultHtml(match, s, store, sheet)}<h2>${t('Match stats')}</h2>${summaryHtml(sheet)}`;
  } else statsBox.innerHTML = '';
  // The handoff keeps the outgoing visit visible. The next turn starts clear.
  const myId = match?.online?.myAccountId ?? account.account?.id ?? null;
  const onHold = isOnlineMatch(match) && onlineHolding(match);
  const onHoldMine = onHold && isMyOnlineTurn(match, s);
  const curSeat = onHold ? (match.online.turnSeat ?? view.current) : view.current;
  const visitStart = isOnlineMatch(match) ? (match.online.visitStart ?? match.log.length) : 0;
  const onlineVisitDarts = [];
  if (isOnlineMatch(match)) {
    for (let idx = visitStart; idx < match.log.length; idx++) {
      if (match.log[idx]?.t === 'dart') onlineVisitDarts.push({ idx, ev: match.log[idx] });
    }
  }
  const prev = previousVisit(view);
  const heldOnlineDarts = !onHold ? null : onlineVisitDarts.length && !featureOn('pullOut') ? onlineVisitDarts.map(x => x.ev)
    : [...onlineVisitDarts.map(x => x.ev), ...(prev?.darts.slice(onlineVisitDarts.length) ?? [])];  // with the misses of a visit ended early
  const inSlots = warming ? w.turn : held ? held.darts : onHold ? heldOnlineDarts : view.turn;
  const finalDarts = sportFinish ? (s.turn.length ? s.turn : s.lastVisit?.darts ?? prev?.darts ?? []) : [];
  const shown = sportFinish ? finalDarts : newEnd ? [] : warming || held || onHold ? inSlots
    : boardDarts(view, prev, flashing || review || turnWaiting());
  const boardWrap = document.querySelector('.boardwrap');
  const dartCamsEl = document.querySelector('.dart-cams-stage');
  if (boardWrap) boardWrap.classList.toggle('dart-cams-on', dartCamsOn);
  const ringOnBoard = !arcade && !summary && !dartCamsOn && (!(pad || grid) || forceBoardForEdit);
  document.querySelector('.camera-corner')?.toggleAttribute('hidden', !ringOnBoard);
  showRemovalStatus(s);
  if (dartCamsEl) {
    dartCamsEl.toggleAttribute('hidden', !dartCamsOn);
    if (dartCamsOn) {
      const snapSeat = onlineVisitDarts.length === 0 && match.online.prevVisit ? match.online.prevVisit.seat : curSeat;
      const snapStart = onlineVisitDarts.length === 0 && match.online.prevVisit ? match.online.prevVisit.start : visitStart;
      const snapKey = `${match.online.roomId}:${snapSeat}:${snapStart}`;
      const cards = dartCamsStageHtml(inSlots, match.online.roomId, snapKey);
      // redrawn only when changed: the pictures are not cached (no-store), so new <img>s would ask again
      if (dartCamsEl.cards !== cards) dartCamsEl.innerHTML = dartCamsEl.cards = cards;
    } else {
      dartCamsEl.innerHTML = dartCamsEl.cards = '';
    }
  }
  const total = inSlots.reduce((t, d) => t + value(d), 0);
  const same = seen.id === match.id, grew = same && match.log.length > seen.len, shrank = same && match.log.length < seen.len;
  const pullDone = same && seen.pulling && !pulling && match.log.length === seen.len;
  const threw = same && s.throws.length > seen.throws;
  // a dart that has just come into its slot drops in; one an Undo has given back fades back in
  const came = i => (grew || shrank) && i >= seen.turn ? (grew ? ' pop' : ' back') : '';
  const canEditOnlineSlots = isOnlineMatch(match) && connected && canEditSent() && onlineVisitDarts.length > 0;
  const localVisitDarts = !isOnline && !warming ? localVisitDartsFor(match, inSlots.length) : [];
  const canEditLocalSlots = localVisitDarts.length > 0;
  const localPrevDarts = !isOnline && !warming && !held && !pulling && !inSlots.length && view.winner == null && !botUp(s) && prev && !prev.typed
    ? localVisitDartsFor(match, prev.darts.length) : [];
  // darts a possibly moved camera saw (knockhold.js): greyed, in the empty slots after the visit's own, to count or remove
  const knockDarts = warming || held || onHold ? [] : knockHold.list(match.id ?? match.started);
  // Keep individual shots visible as the instruction becomes a recap.
  const splitVisit = sportCard && !sportFinish && !review;
  const handoff = splitVisit && same && (landingPreview || flashing || pulling || held || onHold ||
    turnWaiting() || botHolds(s) || botPullWaiting(s));
  // Only the displayed incoming visit can be deliberately ended without a dart.
  // A click from the previous visit must never force the next player to miss.
  const emptyVisit = splitVisit && !landingPreview && !flashing && !pulling && !held && !onHold &&
    !turnWaiting() && !view.turn.length && !view.turnOver && view.lastVisit?.auto;
  const slotStage = splitVisit && inlineRecap ? flash.stage : view;
  // On a phone the finish is in the boxes of the darts still in hand; the bed that leaves one, where there is none yet.
  const curPrefs = st => { const pid = match?.playerIds?.[st.current]; return pid != null ? playerPref(pid) : null; };
  const coOpts = { checkouts: settings.checkouts !== false, prefs: curPrefs(view) };
  const aiming = phoneUi && !warming && !held && !pulling && !flashing && view.winner == null && settings.checkouts !== false;
  const route = (aiming && game.checkoutRoute?.(view, coOpts)) || [];
  const leave = aiming && !route.length ? game.setupTarget?.(view, coOpts) ?? null : null;
  const slots = [0, 1, 2].slice(0, Math.max(splitVisit && inlineRecap ? shown.length : inSlots.length, game.visitLimit?.(slotStage) ?? 3)).map(i => {
    if (splitVisit && inlineRecap) return sportSlot(game, flash.stage, shown[i], i);
    const k = i - inSlots.length;
    if (!inSlots[i] && k >= 0 && knockDarts[k]) {
      return `<div class="slot knock-held"><b>${dartLabel(knockDarts[k])}</b><span class="knock-btns"><button type="button" data-act="knock-accept" data-i="${k}">${t('Count')}</button><button type="button" data-act="knock-drop" data-i="${k}">${t('Remove')}</button></span></div>`;
    }
    if (inSlots[i]) {
      const label = splitVisit ? game.shotLabel(view, inSlots[i], i) : t('Dart {n}', { n: i + 1 });
      if (canEditOnlineSlots && onlineVisitDarts[i]) {
        const logIdx = onlineVisitDarts[i].idx;
        const editing = onlineEdit?.mode === 'edit' && onlineEdit.index === logIdx;
        return `<button type="button" class="slot editable${editing ? ' editing' : ''}${held || onHold ? '' : came(i)}" data-act="online-edit-slot" data-idx="${logIdx}" data-slot="${i + 1}" title="${esc(t('Tap to edit dart'))}"><b>${dartLabel(inSlots[i])}</b><small>${esc(label)}</small></button>`;
      }
      if (canEditLocalSlots && localVisitDarts[i]) {
        const logIdx = localVisitDarts[i].idx;
        const editing = localEdit?.index === logIdx;
        return `<button type="button" class="slot editable${editing ? ' editing' : ''}${held || onHold ? '' : came(i)}" data-act="local-edit-slot" data-idx="${logIdx}" data-slot="${i + 1}" title="${esc(t('Tap to edit dart'))}"><b>${dartLabel(inSlots[i])}</b><small>${esc(label)}</small></button>`;
      }
      return `<div class="slot${held || onHold ? '' : came(i)}"><b>${dartLabel(inSlots[i])}</b><small>${esc(label)}</small></div>`;
    }
    const next = !held && !onHold && i === view.turn.length && view.winner == null && !view.turnOver ? ' next' : '';
    const bed = route[k] ?? (leave && k === 0 ? dartLabel(leave) : '');
    if (bed) return `<div class="slot empty aim${leave ? ' sets-up' : ''}${next}"><b>${bed}</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`;
    return `<div class="slot empty${next}"><b>–</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`;
  }).join('');
  // A typed visit has no single darts to list (the number pad says what it scored).
  // The last visit: who threw it and its darts, small, on the left; what it scored, large, on the right.
  // A bust says so in place of the score; a game that keeps no totals has no score.
  const lastDarts = prev && prev.darts.map(dartLabel).join('<i> · </i>');
  const lastScore = prev && (prev.bust ? `<b class="warn">${t('Bust')}</b>`
    : game.showTotal === false ? '' : `<b>${prev.darts.reduce((t, d) => t + value(d), 0)}</b>`);
  const last = prev && !prev.typed && !held && !onHold ? `<div class="lastvisit"><div><span>${t('Last visit')}${
    s.players.length > 1 ? ` · ${esc(s.players[prev.player])}` : ''}</span><span class="lastdarts">${lastDarts}</span></div>${lastScore}</div>`
    : `<div class="lastvisit none" aria-hidden="true"><div><span>&nbsp;</span><span class="lastdarts">&nbsp;</span></div></div>`;  // unseen, holding its place
  const routine = match.opts?.routine;
  const nextWarmup = routine && WARMUP_STEPS[routine.step + 1];
  const routineTag = routine ? ` <span class="rtag">${t('Warm-up {a}/{b}', { a: routine.step + 1, b: WARMUP_STEPS.length })}</span>` : '';
  const freshTarget = !warming && s.winner == null ? game.freshTarget?.(view) ?? null : null;
  const targetKey = view.results ? `${view.legsPlayed ?? 0}:${view.results[view.current]?.length ?? 0}`
    : view.tried ? String(view.tried[view.current] ?? 0) : '';
  const onlineDisputed = isOnlineMatch(match) && match.online.status === 'disputed';
  let banner = '';
  if (warming) banner = `<div class="banner">${tp(w.darts - w.thrown[w.current], 'Warm-up · {name} · {n} dart left', 'Warm-up · {name} · {n} darts left', { name: esc(s.players[w.current]) })}</div>`;
  else if (s.winner != null && !onlineDisputed) banner = `<div class="banner ${s.winner >= 0 ? 'win' : 'over'}">${routine && !nextWarmup ? t('Warm-up complete! ') : ''}${esc(s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] }))}</div>`;
  else if (view.legWon && game.id !== 'sumo') banner = `<div class="banner win">${view.legWon.cap ? t('Max darts hit — ') : ''}${t('{unit} to {name}!', { unit: t(view.legWon.set ? 'Set' : 'Leg'), name: esc(s.players[view.legWon.player]) })}${
    freshTarget ? ` · ${t('New target: {target}', { target: freshTarget.next })}` : ''}${
    s.players.length > 1 ? t(' {name} throws first', { name: esc(s.players[s.current]) }) : ''}</div>`;
  else if (view.bust != null) banner = `<div class="banner bust">${t('Bust!')}${
    freshTarget ? ` ${freshTarget.prev !== freshTarget.next ? `${t('Missed {target}', { target: freshTarget.prev })} · ` : ''}${t('New target: {target}', { target: freshTarget.next })}` : ''}${
    s.players.length > 1 ? t(' {name} to throw', { name: esc(s.players[s.current]) }) : ''}</div>`;
  else if (view.noOut != null) banner = `<div class="banner bust">${t("Can't check out!")}${
    freshTarget ? ` ${freshTarget.prev !== freshTarget.next ? `${t('Missed {target}', { target: freshTarget.prev })} · ` : ''}${t('New target: {target}', { target: freshTarget.next })}` : ''}${
    s.players.length > 1 ? t(' {name} to throw', { name: esc(s.players[s.current]) }) : ''}</div>`;
  else if (freshTarget) {
    const msg = freshTarget.ok
      ? `${t('Checked out {target} in {darts}', { target: freshTarget.prev, darts: freshTarget.darts })} · ${t('New target: {target}', { target: freshTarget.next })}`
      : `${freshTarget.prev !== freshTarget.next ? `${t('Missed {target}', { target: freshTarget.prev })} · ` : ''}${t('New target: {target}', { target: freshTarget.next })}`;
    const starter = s.players.length > 1 ? t(' {name} throws first', { name: esc(s.players[s.current]) }) : '';
    banner = `<div class="banner ${freshTarget.ok ? 'win' : 'target'}">${esc(msg)}${starter}</div>`;
  }

  // The moment a visit ends: a bust goes red on the card of the player who bust, a leg or the
  // match won goes gold, and the next player's card comes up.
  const ended = grew && view.bust != null ? view.bust : null;
  const won = grew ? view.winner ?? view.legWon?.player ?? null : null;
  const targetArrived = same && targetKey !== '' && seen.targetKey !== null && targetKey !== seen.targetKey && view.winner == null;
  const arrive = (same && seen.current != null && view.current !== seen.current && view.winner == null) || targetArrived;
  const moved = i => i === won ? ' checkout' : i === ended ? ' busted' : arrive && i === view.current ? ' arrive' : '';
  // the rest of the game's controls, out of the way under the buttons that score
  const camsOn = boardScoring() || phone.scoring();
  const reportDart = camsOn ? `<button class="ghost" data-act="report" aria-label="${esc(t('Report a dart'))}" title="${esc(t('A dart was scored wrongly: save what the cameras saw'))}">${t('Report')}</button>` : '';
  const onOff = (label, on) => `${label}: ${on ? t('on') : t('off')}`;
  const recording = settings.visitVideo !== false && !isOnline && connected && cameraCount > 0 &&
    replayStatus() === 'ready' && autoScoreOn() && !boardClaim.asking() && REPLAY_GAMES.includes(game.id);
  if (recording) {
    followVisit(match, game, s, wsSend, !warming && !botUp(s) && !s.turnOver && s.winner == null);
  } else stopReplay();
  const savedFinish = checkoutFor(match);
  const offer = recording && replayOffer(match);
  const matchTools = [
    recording && clipsFor(match).length > 0 && `<button class="ghost" data-act="replay-video">${t('Video replay')}</button>`,
    savedFinish && `<button class="ghost" data-act="save-checkout">${t('Save checkout')} · ${savedFinish.total}</button>`,
    s.winner != null && `<button class="ghost" data-act="matchstats">${statsUp(s) ? t('Show the board') : t('Match stats')}</button>`,
    s.winner != null && `<button class="ghost" data-act="sharecard">${t('Share card')}</button>`,
  ];
  const quitTool = s.winner == null && `<button class="ghost" data-act="quit">${isOnlineMatch(match) ? t('Leave match') : t('Quit game')}</button>`;
  const safetyTool = foundHere() && s.winner == null && safetyButton();  // (afterwards both are under the stars)
  // The second seat starts the rematch unless the players choose Change.
  const againLine = !warming && s.winner != null && !isOnlineMatch(match) && !match.opts?.tournament && !match.opts?.career && !nextWarmup
    && s.players.length > 1 && !match.opts.practice
    ? `<p class="first-again muted small"><span>${t('Who throws first: {how}', { how: esc(s.players[1]) })}</span> <button class="link" data-act="rematch-ask">${t('Change')}</button></p>` : '';
  // the view options live in one "View" sheet: each says what it does, with its state after it
  const ghosts = ghostDartsOn(settings, game.id);
  const viewOpts = [
    ...(phoneUi && s.winner == null ? matchTools.slice(0, 2) : []),  // (a phone has no row for the video and the finish until the match is over)
    !arcade && !phoneUi && `<button class="ghost" data-act="simple" aria-pressed="${simple}">${onOff(t('Simple scoreboard'), simple)}</button>`,
    game.id === 'free' && `<button class="ghost" data-act="free-avg" aria-pressed="${freeAvgOn()}">${onOff(t('3-dart average'), freeAvgOn())}</button>`,
    canTv(game, s) && `<button class="ghost" data-act="tv" aria-pressed="${tv}">${onOff(t('TV view'), tv)}</button>`,
    `<button class="ghost" data-act="ghost-darts" aria-pressed="${ghosts}">${onOff(t('Ghost darts'), ghosts)}<small>${t('After your first dart, show the previous visit in grey. Saved for this game.')}</small></button>`,
    tv && !pad && !grid && !summary && (game.tvCamera || game.target) && `<button class="ghost" data-act="tvcam" aria-pressed="${tvCamOn()}">${onOff(t('TV camera zoom'), tvCamOn())}</button>`,
    // (somebody new starts with the caller on, and a guest has no Settings to turn it off in)
    featureOn('newDefaults') && !voice.none() && `<button class="ghost" data-act="caller-toggle" aria-pressed="${!!settings.voice}">${onOff(t('Voice caller'), settings.voice)}</button>`,
    arcade && s.winner == null && `<button class="ghost" data-act="arcade-board" aria-pressed="${boardOpen}">${onOff(t('Board'), boardOpen)}</button>`,
    arcade && arcadeStage && `<button class="ghost" data-act="arcade-gfx" aria-pressed="${street3d()}">${onOff(t('3D street'), street3d())}</button>`,
    (arcade || phoneUi) && `<button class="ghost" data-act="sfx-toggle" aria-pressed="${sfxOn()}">${onOff(t('Sound effects'), sfxOn())}</button>`,
    !simple && closeUps && !arcade && `<button class="ghost${dartCamsOn ? ' on' : ''}" data-act="online-dart-cams" aria-pressed="${dartCamsOn}">${onOff(t('Dart cams'), dartCamsOn)}</button>`,
    // (shown in Simple mode too: sending goes on there, so it must be possible to stop it)
    closeUps && !arcade && connected && cameraCount > 0 && onlineFeature('boardSnaps') && `<button class="ghost" data-act="online-dart-share" aria-pressed="${settings.shareDartCams === true}">${onOff(t('Share my dart close-ups'), settings.shareDartCams === true)}<small>${t('Sends a close-up of each of your darts to the others in every online room you play in, from any of your devices, until you turn it off. Kept in memory only, and gone when the match ends.')}</small></button>`,
    !simple && game.visit && !hasSwitch(game) && `<button class="ghost" data-act="entry" aria-pressed="${!!pad}">${onOff(t('Type scores instead of keypad'), pad)}</button>`,
    !simple && camsOn && `<button class="ghost" data-act="cam-toggle" aria-pressed="${autoScoreOn()}">${onOff(t('Camera scoring'), autoScoreOn())}</button>`,
    phoneUi && !warming && !pad && s.winner == null && game.bust && `<button class="ghost" data-act="bust" ${botUp(s) || view.turnOver || !game.canBust?.(view) ? 'disabled' : ''}>${t('Bust')}<small>${t('Scores nothing')}</small></button>`,
    (arcade || phoneUi) && quitTool,
  ].filter(Boolean).join('');
  // What a table game's one line on a phone leaves out. (A table of a single row leaves out nothing.)
  const table = phoneUi && game.phone && !warming && view.winner == null ? game.panel(view) : '';
  viewOptsHtml = (table.split('<tr').length > 2 ? `<div class="pg-more-table">${table}</div>` : '') + viewOpts;
  viewOptsTitle = phoneUi ? t('Options') : undefined;
  const rulesTool = game.collection === 'world-of-sports'
    ? `<button class="ghost" data-act="game-rules">${t('Rules')}</button>` : '';
  const shortcuts = splitVisit && !simple && !pad && settings.theme === 'dark-blue';
  const keyHint = !review && !simple && s.winner == null ? (pad
    ? t('Keys: 0–9 type · Enter submit · N no score{bust} · P board · Z undo{voice}', { bust: game.bust ? t(' · B bust') : '', voice: speech.supported() ? t(' · V voice') : '' })
    : !featureOn('typedDarts') ? t('Keys: M miss · N no score{bust} · Space end turn · Z undo · T TV · P keypad{voice}', { bust: game.bust ? t(' · B bust') : '', voice: speech.supported() ? t(' · V voice') : '' })
    : t('Keys: 20, T20, D16, 25 or 50, then Enter: a dart · M miss · N no score{bust} · Space end turn · Z undo · Shift+T TV · P keypad{voice}', { bust: game.bust ? t(' · B bust') : '', voice: speech.supported() ? t(' · V voice') : '' })) : '';
  const chatPanels = () => onlineChatHtml(s, false, false) + onlineReactBarHtml(s, false) + onlineRtcHtml(false, false)
    || (isRandomMatch(match) && match.online.status === 'playing' ? nothingToSend(s) : '');
  const tucked = chatTucked(simple || tv) && !!chatPanels();
  const tools = [...matchTools, rulesTool, `<button class="ghost" data-act="view-open">${t('View')}</button>`, tucked && chatButtonHtml(),
    shortcuts && `<details class="sport-keys"><summary>${t('Shortcuts')}</summary>${keyHint}</details>`, safetyTool, quitTool,
    offer && `<div class="replay-offer">
      <strong role="status">${t('Save this replay?')} · ${offer.total}</strong>
      <button data-act="save-replay" data-clip="${offer.key}">${t('Save')}</button>
      <button data-act="skip-replay">${t('Not now')}</button>
    </div>`,
  ].filter(Boolean).join('');
  const left = held || onHold || view.winner != null || view.turnOver ? '' : tp((game.visitLimit?.(view) ?? 3) - view.turn.length, '{n} dart to throw', '{n} darts to throw');
  const noteText = view.note === 'BUST' ? t('Bust') : view.note === 'NO_OUT' ? t("Can't check out") : view.note;
  const onHoldBust = onHold && (view.bust != null || view.noOut != null);
  // Where the sum of a visit means nothing (showTotal) there is no Total box: only one for a note or a bust.
  const totalBox = game.showTotal !== false || !!held?.bust || onHoldBust || (!held && !onHold && !!noteText);
  const boxes = `<div class="turn${totalBox ? '' : ' nototal'}">${slots}${totalBox ? `<div class="slot total ${held?.bust || onHoldBust || (!held && !onHold && view.note) ? 'bust' : ''}"><b>${held ? (held.bust ? t('Bust') : total)
        : onHold ? (onHoldBust ? t('Bust') : total)
        : noteText || total}</b><small>${(!held && !onHold && view.note) || held?.bust || onHoldBust ? '' : t('Total')}</small></div>` : ''}</div>`;
  const visit = `<div class="visit${grew && view.bust != null ? ' busted' : ''}">
      ${pad && !view.turn.length && !held && !onHold && !knockDarts.length ? '' : `<div class="visit-head"><span>${s.players.length > 1 && view.winner == null ? t("{name}'s visit", { name: esc(s.players[held ? held.player : curSeat]) }) : t('This visit')}</span><span class="muted">${left}</span></div>
      ${boxes}`}
      ${last}</div>`;
  const sfxIcon = sfxOn()
    ? icon('<path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>')
    : icon('<path d="M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6"/>');
  const micOn = speech.active();
  if (s.winner != null && micOn) speech.stop();
  const micIcon = icon('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8"/>');
  const micBtn = speech.supported() && s.winner == null
    ? `<button class="micbtn ${micOn ? 'on' : ''}" data-act="mic-toggle" title="${esc(t(micOn ? 'Stop voice scoring (V)' : 'Hands-free voice scoring (V)'))}" aria-label="${esc(t(micOn ? 'Stop voice scoring' : 'Start voice scoring'))}" aria-pressed="${micOn}">${micOn ? '<i class="micdot"></i>' : ''}${micIcon}<span>${micOn ? (speech.listening() ? t('Listening') : t('Paused')) : t('Voice')}</span></button>` : '';
  if (gameToast && Date.now() >= gameToast.until) gameToast = null;
  const micBar = gameToast
    ? `<div class="micbar ${gameToast.bad ? 'bad' : 'ok'}" role="status">${esc(gameToast.text)}</div>`
    : micOn ? `<div class="micbar live" role="status"><i class="micdot"></i>${speech.listening() ? (pad ? t('Listening… say a score, "no score", "bust" or "undo"') : t('Listening… say a bed (e.g. "treble 20"), "miss", "bust" or "undo"')) : t('Paused while caller speaks…')}</div>` : '';
  const coHints = settings.checkouts !== false;
  const advice = sportAdvice(game, view, sportCard && coHints && !pulling && !review && !flashing && !focus && !botUp(s));
  const suggested = settings.checkoutHighlight !== false ? advice?.target : null;
  const integratedScores = sportCard && !simple && !overlay && !tv;
  const renderTray = tray => {
    if (!splitVisit) return tray;
    if (cameraWaiting()) return `<div class="sport-tray live turn-summary"><div class="sport-action">${esc(waitTitle())}</div><div class="sport-note">${esc(waitNote())}</div></div>`;
    return turnSummary(game, slotStage, playerFlag(slotStage.current), {
      after: s, advice, recap: inlineRecap ? flash : null,
      landing: !!landingPreview, complete: inlineRecap || (pulling && !landingPreview),
      next: inlineRecap ? flash.next : '', pull: !landingPreview && (pulling || flash?.onPull),
    });
  };
  const mathHidden = !warming && view.winner == null && mathMaskActive();
  const hintOpts = { checkouts: coHints && !mathHidden, prefs: curPrefs(view) };
  const hintText = !mathHidden && !sportCard && !warming && view.winner == null && game.hint && !cameraWaiting() ? game.hint(view, hintOpts) : '';
  const safeAlt = !mathHidden && !simple && !sportCard && !warming && view.winner == null && !cameraWaiting() ? (game.safeHint?.(view, hintOpts) ?? '') : '';
  const onFinish = !mathHidden && !warming && view.winner == null && !!game.checkoutRoute?.(view, hintOpts);
  const onSetup = !mathHidden && !warming && view.winner == null && !onFinish && !!game.setupTarget?.(view, hintOpts);
  const bustOneExplain = !warming && ((view.bust != null && view.bustReason === 'one') || !!held?.bustOne || (flashing && !!flash?.bustOne));
  const learnTip = learn501On() && !warming && view.winner == null && !mathHidden && game.learnHint ? game.learnHint(view) : '';
  const coClass = onFinish ? ' checkout-on' : onSetup ? ' checkout-on setup-on' : '';  // checkout or setup suggestion: made to stand out
  const showTvRemain = !simple && tv && !phoneUi && !sports && !warming && !flashing && view.winner == null;
  const inlineCardCo = !simple && !tv && !warming && !flashing && (onFinish || onSetup) && s.players.length === 1;
  const prevChatInput = document.getElementById('online-chat-input');
  const chatWasFocused = !!prevChatInput && document.activeElement === prevChatInput;
  const chatSelStart = chatWasFocused ? prevChatInput.selectionStart : null;
  const chatSelEnd = chatWasFocused ? prevChatInput.selectionEnd : null;
  if (prevChatInput) onlineChatDraft = prevChatInput.value;
  const finalCard = sportFinish && !onlineDisputed && sportFinishCard(game, s, finalDarts, grew || !!landed);
  const phoneHtml = () => {
    const won = !warming && view.winner != null, seat = warming ? w.current : flashing ? flash.player : won && view.winner >= 0 ? view.winner : curSeat;
    const lost = flashing && flash.bust, sets = !warming && view.opts.sets > 1, legs = sets || (!warming && (view.opts.legs > 1 || (game.id === 'c121' && s.players.length > 1 && !won)));
    const rows = s.players.map((p, i) => {
      const v = warming ? { big: Math.max(0, w.darts - w.thrown[i]), small: t('warm-up darts left') } : game.summary(view, i, { ...summaryView(), tally: !legs });
      const mark = game.visitMark?.(view, i) ?? '';
      const thrown = !warming && !flashing && prev?.player === i ? { darts: prev.typed ? [] : prev.darts.map(dartLabel), bust: prev.bust || !!mark, mark, fix: localPrevDarts.length > 0,
        total: prev.bust ? t('Bust') : game.showTotal === false ? mark : prev.darts.reduce((n, d) => n + value(d), 0) } : null;
      const rawSmall = (!warming && !won && game.phone?.(view, i)) || v.small;
      const smallParts = typeof rawSmall === 'string' ? rawSmall.split(' · ') : [];
      const small = !warming && !won && smallParts.length > 1 && (game.tv || (game.id === 'free' && freeAvgOn()))
        ? [smallParts.at(-1), ...smallParts.slice(0, -1)].join(' · ') : rawSmall;
      const maskedHere = mathHidden && i === curSeat;
      return { name: `${playerFlag(i)}${esc(p)}${playingWith(i)}`, big: maskedHere ? `<button type="button" class="math-mask" data-act="math-reveal" title="${esc(t('Tap to reveal'))}">···</button>` : v.big, small: maskedHere ? t('Tap score to reveal') : small, detail: maskedHere ? '' : v.detail, out: v.out, lives: warming ? null : game.phoneLives?.(view, i), sets: sets ? view.sets?.[i] : null, legs: legs ? view.legs?.[i] : null, now: i === seat, last: thrown };
    });
    // The visit took a target out, or used up its darts: what came of it, and the next one, which the figure is by now.
    const next = flashing && !view.legWon ? game.freshTarget?.({ ...view, current: seat, turn: [], turnOver: false }) : null;
    const me = rows[seat], hintNow = !warming && !won && !route.length && !leave && !flashing && (!game.phone || (game.freshTarget && view.turnOver)) ? hintText : '';
    let note = hintNow ? esc(hintNow) : '';
    const legWon = flashing && !flash.bust && view.legWon?.player === seat;
    if (flashing) {
      note = next ? (next.ok ? t('Checked out {target} in {darts}', { target: next.prev, darts: next.darts }) : t('Missed {target}', { target: next.prev })) + (next.next && next.next !== next.prev ? t(', now {target}', { target: next.next }) : '')
        : flash.noOut ? t('Not enough darts left') : flash.bustOne ? t('Left 1 — you cannot finish on a double from 1') : flash.bust ? t('Scores nothing')
        : legWon ? t('{unit} to {name}!', { unit: t(view.legWon.set ? 'Set' : 'Leg'), name: esc(s.players[seat]) })
        : game.left ? t('{n} left', { n: me.big }) : t('Scored this visit');
      me.big = esc(String(flash.text));
    }
    else if (won) me.big = banner.replace(/<[^>]*>/g, '');
    if (me.detail) note = [esc(me.detail), note].filter(Boolean).join(' · ');
    if (game.simplePanel && !warming && !won) return phoneMarks({ rows, turn: boxes, slip: slipHtml(), table: names => game.simplePanel(view, names, false) });
    return phoneScores({ rows, note, arrive: arrive && !flashing, slip: slipHtml(),
      state: warming ? 'warm' : lost ? 'bust' : legWon || (flashing && flash.text >= 100) ? 'ton' : flashing ? 'flash' : won ? 'win' : '',
      sum: !flashing && !won && !warming && inSlots.length && game.showTotal !== false ? noteText || total : '',
      turn: won || (pad && !view.turn.length && !held && !flashing) ? '' : flashing ? `<div class="turn nototal">${(inSlots.length ? inSlots : shown).slice(0, 3).map(d => `<div class="slot"><b>${dartLabel(d)}</b></div>`).join('')}</div>` : boxes });
  };
  // A visit's score is laid over the players' cards, which keep their room, so that nothing moves. The TV view clears the
  // side for it instead, but not with Simple on: its card is the scoreboard on a phone (nobar, simpleHtml).
  const flashAlone = overlay && tv && !(simple && !sports && view.winner == null);
  const playerHtml = phoneUi ? phoneHtml() : finalCard || splitVisit || integratedScores || review || flashAlone ? '' : simple && !sportFinish ? (view.winner == null ? simpleHtml(game, view, { renderTray, tv, pad, inSlots, total, noteText, hintText, coClass, left, masked: mathHidden }) : '')
      : showTvRemain ? tvRemainHtml(game, view, hintText, coClass, mathHidden)
      : tv ? ''
      : !warming && view.opts.teams ? teamCards(view, curSeat)
      : `<div class="players">${s.players.map((p, i) => {
      const v = warming
        ? { big: w.thrown[i] >= w.darts ? t('Ready') : w.darts - w.thrown[i], small: w.thrown[i] >= w.darts ? t('warm-up done') : t('warm-up darts left') }
        : game.summary(view, i, summaryView());
      const cur = warming ? i === w.current : view.winner == null && i === curSeat;
      const bigVal = mathHidden && cur
        ? `<button type="button" class="math-mask" data-act="math-reveal" title="${esc(t('Tap to reveal'))}">···</button>`
        : v.big;
      const big = inlineCardCo && cur
        ? `<div class="score-row"><div class="big">${bigVal}</div><div class="pcard-co${coClass}">${esc(hintText)}${safeAlt ? `<details class="safe-alt"><summary>${t('Safe / alt')}</summary><span>${esc(safeAlt)}</span></details>` : ''}</div></div>`
        : `<div class="big">${bigVal}</div>`;
      return `<div class="pcard ${!warming && !onlineDisputed && view.winner != null && view.winner >= 0 && view.winner === i ? 'win' : cur ? 'cur' : ''}${v.out ? ' out' : ''}${warming ? '' : moved(i)}">
        <div class="name">${playerFlag(i)}${esc(p)}${playingWith(i)}${onlineSeatBadge(i)}</div>${cur && !warming ? onlineTurnPill(view) : ''}${big}<div class="small${game.id === 'free' && freeAvgOn() ? ' twoline' : ''}">${careerActive() ? thrownApart(v.small) : v.small}</div></div>`;
    }).join('')}</div>`;
  const cardSelector = '.quarter-scores, .sport-table:has(.bowl-frame), .sport-golf .sport-table, .baseball-card';
  const oldQuarters = same ? document.querySelector(cardSelector) : null;
  const oldBaseball = same && game.id === 'baseball' ? document.querySelector('.side .baseball-status') : null;
  const seeks = phoneUi && findPill();
  const phoneTop = phoneUi && `<div class="top"><button class="ghost" data-act="home">${t('‹ Menu')}</button>${seeks}
      <span class="title">${esc(game.tvTitle?.(s) ?? t(game.name)).split(' · ').map((part, i) => `<b>${i ? ' · ' : ''}${part}</b>`).join('')}${routineTag} <span class="clock" title="${esc(t('Match time'))}">${clock(elapsed(match, s))}</span></span>${shotClockHtml(s)}
      ${ringOnBoard ? '' : `<button class="ghost conn brief${knockFlashing() ? ' alert' : ''}" data-act="cam-quick" title="${esc(t('Cameras'))}"></button>`}${reportDart}${micBtn}${castButtonHtml()}
      <button class="ghost pg-more" data-act="view-open" aria-haspopup="dialog" title="${esc(t('Options'))}" aria-label="${esc(t('Options'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg></button></div>`;
  // What the third button does: before the first dart of a visit there is no turn to end, only one to pass.
  const third = phoneUi && !view.turn.length && !view.turnOver && !flashing && !pulling && !held && !turnWaiting() ? 'noscore' : 'next';
  if (phoneUi && thirdWas && (arrive || third !== thirdWas)) thirdAt = Date.now();
  thirdWas = phoneUi ? third : '';
  if (phoneUi && grew && view.winner != null) overAt = Date.now();
  const title = `<span class="title">${sportIcon(game.id)}<b>${t(game.name)}</b>${routineTag} <span class="clock" title="${esc(t('Match time'))}">${clock(elapsed(match, s))}</span></span>`;
  const saidIn = saidHtml(s);
  document.querySelector('.side').innerHTML = `
    ${phoneTop || `<div class="top"><button class="ghost" data-act="home">${t('‹ Menu')}</button>
      ${saidIn ? `<div class="title-said${simple ? '' : ' aside'}">${title}${saidIn}</div>` : title}
      ${saidIn && simple ? '' : '<span class="spacer"></span>'}${ringOnBoard ? '' : `<button class="ghost conn brief${knockFlashing() ? ' alert' : ''}" data-act="cam-quick" title="${esc(t('Cameras'))}"></button>`}
      ${reportDart}
      ${micBtn}
      ${castButtonHtml()}
      <button class="ghost soundbtn ${sfxOn() ? 'on' : ''}" data-act="sfx-toggle" title="${esc(t(sfxOn() ? 'Mute sound effects' : 'Turn on sound effects'))}" aria-label="${esc(t(sfxOn() ? 'Mute sound effects' : 'Turn on sound effects'))}">${sfxIcon}</button>${tucked ? noticeHtml() : ''}</div>`}
    ${sportCard ? sportProgress(game.id, review ?? (landingPreview ? view : flash?.stage ?? view), {
      game, advice, simple: simple && !splitVisit, flashing, inlineRecap, guidanceInTray: splitVisit,
    }) : ''}
    ${splitVisit ? `<div class="turn nototal sport-shots"${handoff ? ' data-handoff' : ''}>${slots}</div>` : ''}
    ${finalCard || (sportFinish && !flash?.next ? banner : '')}
    ${sportFinish && !finalCard && !flashing && finalDarts.length ? `<div class="sport-last">
      <span>${esc(s.players[s.throws.at(-1)?.player] ?? t('Last visit'))}</span>
      ${finalDarts.map(d => '<b>' + esc(dartLabel(d)) + '</b>').join('')}</div>` : ''}
    ${onlineBannerHtml(s)}
    ${arcade || phoneUi ? '' : findLine('game')}
    ${localEditBannerHtml(phoneUi)}
    ${bounceBannerHtml()}
    ${phoneUi ? '' : shotClockHtml(s)}
    ${flashAlone ? `<div class="players tv-flash">${flashHtml(view, game, shown)}</div>` : ''}
    ${overlay && !flashAlone ? '<div class="flashwrap"><div class="underflash" aria-hidden="true">' : ''}
    ${playerHtml}
    ${overlay && !flashAlone ? `</div><div class="players">${flashHtml(view, game, shown)}</div></div>` : ''}
    ${simple ? '' : banterHtml(s)}
    ${simple || tv ? '' : onlineReactionToastHtml()}
    ${!sports && !phoneUi && (!simple || game.needsChoice?.(view)) && game.panel ? game.panel(review ?? view, isRealtimeGame(match) ? rtStatus(s) : null) : ''}
    ${(simple && !splitVisit) || sportFinish || review || phoneUi || game.noVisitBox ? '' : renderTray(visit)}
    ${!sports && !simple && !phoneUi && game.hint && !(view.opts.teams && view.winner != null) && !showTvRemain && !inlineCardCo && !(s.players.length === 1 && game.checkoutRoute && !hintText)
      ? `<div class="hint${coClass}${hintText.length > 32 ? ' long' : ''}">${esc(hintText)}${safeAlt ? `<details class="safe-alt"><summary>${t('Safe / alt')}</summary><span>${esc(safeAlt)}</span></details>` : ''}</div>` : ''}
    ${!phoneUi && bustOneExplain ? `<div class="bust-why" role="status">${t('Why is 1 a bust? In Double Out every leg must end on a double, so 1 cannot be checked out.')}</div>` : ''}
    ${!phoneUi && learnTip ? `<div class="learn-501-tip" role="note"><span><b>${t('Learn 501')}:</b> ${esc(learnTip)}</span><button class="ghost" data-act="learn501-off">${t('Hide')}</button></div>` : ''}
    ${captionHtml()}
    ${s.winner != null && match.opts?.career ? careerResultHtml(match) : ''}${s.winner != null ? earnedLine() : ''}
    <div class="statusslot${s.winner != null && banner && !sportFinish && !phoneUi ? ' won' : ''}"><div class="statusslot-in">
    ${phoneUi && !seeks ? findLine('game') : ''}
    ${boardTip(game, warming)}
    ${phoneUi && learnTip && !bustOneExplain ? `<div class="learn-501-tip" role="note"><span><b>${t('Learn 501')}:</b> ${esc(learnTip)}</span><button class="ghost" data-act="learn501-off">${t('Hide')}</button></div>` : ''}
    ${micBar}${arcade ? '' : typedHtml()}
    ${!warming && s.winner == null && !autoScoreOn() && (boardScoring() || phone.scoring())
      ? `<div class="micbar bad pausedbar" role="status">${t('Camera scoring is paused for this game.')}<button data-act="cam-toggle">${t('Resume')}</button></div>` : ''}
    ${knockDarts.length ? `<div class="knock-note">${t('Camera may have moved: darts held until it reads still')}</div>` : ''}
    ${phoneUi ? '' : slipHtml()}
    ${sportFinish || (phoneUi && (flashing || warming || s.winner != null)) ? '' : banner}
    ${phoneUi && offer ? `<div class="botwait"><span role="status">${t('Save this replay?')} · ${offer.total}</span><button data-act="save-replay" data-clip="${offer.key}">${t('Save')}</button><button data-act="skip-replay">${t('Not now')}</button></div>` : ''}
    ${held && !review ? `<div class="botwait visithold"><span>${t('{who} stay up for {s}s. Score wrong? Undo it now.', {
      who: s.players.length > 1 ? t("{name}'s darts", { name: esc(s.players[held.player]) }) : t('Your darts'),
      s: `<b>${heldLeft()}</b>`,
    })}</span>
      <button data-act="holdgo">${t('Carry on')}</button></div>` : ''}
    ${onHoldMine ? `<div class="botwait visithold"><span>${t('{who} stay up for {s}s. Score wrong? Undo it now.', {
      who: t('Your darts'),
      s: `<b>${onlineHoldLeft(match)}</b>`,
    })}</span>
      <button data-act="holdgo">${t('Carry on')}</button></div>` : ''}
    ${isOnlineMatch(match) && connected && !onlineEdit && canRequestCorrection(match.online, myId, match.log.length)
      ? `<div class="botwait online-correct-prompt"><span>${t('Spotted a wrong dart?')}</span><button data-act="online-correct-open">${t('Fix last visit')}</button></div>` : ''}
    ${!isOnline && !phoneUi && !localEdit && !game.noFixLast && localPrevDarts.length > 0
      ? `<div class="botwait online-correct-prompt"><span>${t('Spotted a wrong dart?')}</span><button data-act="local-fix-open">${t('Fix last visit')}</button></div>` : ''}
    ${turnWaiting() && phoneScoringEnabled() ? `<div class="botwait turnwait"><button data-act="turn-now">${t("{name}'s turn starts in {s}, tap to start now", { name: esc(s.players[s.current]), s: `<b>${turnWaitLeft()}</b>` })}</button></div>`
      : turnWaiting() ? `<div class="botwait turnwait"><span>${t('{name} throws in {s}s.', { name: esc(s.players[s.current]), s: `<b>${turnWaitLeft()}</b>` })}</span></div>` : ''}
    ${phoneUi && bustOneExplain ? `<div class="bust-why" role="status">${t('Why is 1 a bust? In Double Out every leg must end on a double, so 1 cannot be checked out.')}</div>` : ''}
    ${!review && botPullWaiting(s) ? `<div class="botwait"><span>${t('{name} is waiting for you to pull your darts.', {
      name: esc(s.players[s.current]),
    })}</span>
      <button data-act="botgo">${t('Throw now')}</button></div>`
      : botHolds(s) ? `<div class="botwait bot-countdown"><span>${t('{name} throws in {s}s. Score wrong? Undo it now.', {
      name: esc(s.players[s.current]),
      s: `<b>${botHold?.at === match.log.length ? botHoldLeft() : botHoldSecs()}</b>`,
    })}</span>
      <button data-act="botgo">${t('Throw now')}</button></div>` : ''}
    ${boardAskBanner(boardClaim.asking(), boardClaim.taken())}
    ${cameraWaiting() ? '' : knockedBanner(view.turn.length > 0)}
    </div></div>
    ${onlineRtcHtml(simple, tv)}
    ${tv ? '' : onlineChatHtml(s, simple, tv)}
    ${tv ? '' : onlineReactBarHtml(s, simple)}
    <div class="actions ${pad && !phoneUi && s.winner == null ? 'solo' : ''}">
      ${s.winner != null && isOnlineMatch(match) && !canUndoOnline() ? '' : `<button data-act="undo" ${(isOnlineMatch(match) ? !canUndoOnline() : !(warming ? w.log.length : match.log.length)) ? 'disabled' : ''}>${t('Undo')}</button>`}
      ${warming
        ? `<button data-act="miss">${t('Miss')}</button><button class="primary" data-act="warmup-skip">${t('Start match')}</button>`
        : s.winner != null
          ? foundHere() ? foundEndHtml(myId)
          : `<button data-act="home">${t('Menu')}</button>${isOnlineMatch(match) && match.opts?.fixture && !isRandomMatch(match)
            ? match.opts.fixture.kind === 'league'
              ? `<button class="primary" data-act="league-back" data-id="${esc(match.opts.fixture.ref)}">${t('Back to the league')}</button>`
              : `<button class="primary" data-act="tour-cup-back" data-id="${esc(match.opts.fixture.ref)}">${t('Back to the tournament')}</button>`
            : isOnlineMatch(match)
            ? (() => {
              const rematch = match.online.rematch;
              const iVoted = myId != null && (rematch?.votes ?? []).includes(myId);
              const canRematch = match.online.status === 'finished' && connected;
              return `<button data-act="online-back">${t('Back to Online')}</button>${iVoted
                ? `<button class="primary" data-act="online-rematch-cancel" ${canRematch ? '' : 'disabled'}>${t('Waiting for rematch…')}</button>`
                : `<button class="primary" data-act="online-rematch" ${canRematch ? '' : 'disabled'}>${t('Rematch')}</button>`}`;
            })()
            : match.opts?.tournament
              ? `<button class="primary" data-act="tour-back">${t('Back to the tournament')}</button>`
              : match.opts?.career
                ? `<button class="primary" data-act="career-back">${t('Back to Career')}</button>`
                : nextWarmup
                  ? `<button class="primary" data-act="warmup-next">${t('Next: {name} ›', { name: esc(t(nextWarmup.short)) })}</button>`
                  : `<button class="primary" data-act="${match.opts.practice ? 'practice-again' : 'rematch'}">${match.opts?.alternate && (match.gameId === 'x01' || match.gameId === 'cricket')
                    ? t('Next: {name}', { name: match.gameId === 'x01' ? t('Cricket') : t('X01') })
                    : t('Play again')}</button>`}`
          : review ? `<button class="primary" data-act="next-end">${game.nextLabel(s)}</button>`
          : pad && phoneUi ? (() => {
            const off = botUp(s) || (view.turn.length && !view.turnOver) || numPad.ask;
            return `<button data-act="noscore" ${off ? 'disabled' : ''}>${t('No score')}</button>${game.bust ? `<button data-act="bust" ${off || !game.canBust?.(view) ? 'disabled' : ''}>${t('Bust')}</button>` : ''}`;
          })()
          : pad ? '' : `<button data-act="miss" ${botUp(s) || onlineWait(match, s) || s.chooser != null || view.turnOver ? 'disabled' : ''}>${t('Miss')}</button>
             ${third === 'noscore' ? `<button data-act="noscore" ${botUp(s) || s.chooser != null ? 'disabled' : ''}>${t('No score')}</button>` : `<button class="${view.turnOver || (game.keep && (view.turn.length || game.canKeep?.(view))) ? 'primary ready ' : ''}end" data-act="next"${emptyVisit ? ` data-empty-visit="${match.log.length}"` : ''} ${botUp(s) || onlineWait(match, s) || s.chooser != null ? 'disabled' : ''}>${game.endTurnLabel?.(view) ?? t('End turn')}</button>`}`}
    </div>
    ${againLine}
    ${wearPostMatchBanner(s, warming, tv)}
    ${!sports && !phoneUi && !review && !simple && !warming && s.winner == null && !pad && !game.noQuickActs ? `<div class="quick-acts${game.bust ? '' : ' solo'}">
      <button data-act="noscore" ${botUp(s) || onlineWait(match, s) || view.turn.length || view.turnOver ? 'disabled' : ''}>${t('No score')}</button>${
      game.bust ? `<button class="bust-btn" data-act="bust" ${botUp(s) || onlineWait(match, s) || view.turnOver || !game.canBust?.(view) ? 'disabled' : ''}>${t('Bust')}</button>` : ''}
    </div>` : ''}
    ${phoneUi ? (s.winner != null && matchTools.some(Boolean) ? `<div class="tools">${matchTools.filter(Boolean).join('')}</div>` : '') : tools ? `<div class="tools">${tools}</div>` : ''}
    ${keyHint && !shortcuts && !phoneUi ? `<div class="kbd-hint">${keyHint}</div>` : ''}`;
  gameEl.classList.toggle('asks', phoneUi && oneMessage(document.querySelector('.statusslot-in')));
  if (cameraWaiting()) {
    for (const action of ['miss', 'next', 'noscore', 'bust', 'botgo', 'rematch', 'practice-again']) {
      for (const button of document.querySelectorAll(`.game [data-act="${action}"]`)) button.disabled = true;
    }
  }
  if (document.querySelector('.view-sheet-back')) openViewSheet($app, viewOptsHtml, viewOptsTitle);  // an open View sheet shows the new states
  drawChatSheet(tucked ? chatPanels : null);  // (built now, with what has been typed since)
  if (!safetyTool) closeSafety();  // the match is over: its sheet goes with the button
  if (boardClaim.asking()) $app.querySelector('.boardask [data-esc]')?.focus?.();  // the take-over question: on "Not now"
  const chatList = document.querySelector('.game .online-chat-list');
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
  const quarterCard = document.querySelector(cardSelector);
  if (quarterCard && quarterCard.scrollWidth > quarterCard.clientWidth) {
    // Preserve manual scrolling between darts. Bring a new thrower into view
    // when the turn changes, allowing for the sticky quarter labels.
    quarterCard.scrollLeft = oldQuarters?.scrollLeft ?? 0;
    const current = 'thead .cur, thead .won, thead [aria-current="step"]';
    const active = quarterCard.querySelector(current);
    if (active && active.cellIndex !== oldQuarters?.querySelector(current)?.cellIndex) {
      const labels = active.parentElement.firstElementChild.offsetWidth;
      if (active.hasAttribute('aria-current')) {
        const available = quarterCard.clientWidth - active.parentElement.lastElementChild.offsetWidth;
        const left = active.offsetLeft - quarterCard.scrollLeft;
        if (left < labels) quarterCard.scrollLeft += left - labels;
        else if (left + active.offsetWidth > available) quarterCard.scrollLeft += left + active.offsetWidth - available;
      } else quarterCard.scrollLeft = active.offsetLeft - labels;
    }
  }
  // A score that has changed counts down (or up) to its new figure.
  const cards = [...document.querySelectorAll('.side .pcard .big')].filter(el => !el.closest?.('.underflash'));
  if (cards.length) {
    const now = cards.map(el => el.textContent.trim());
    cards.forEach((el, i) => {
      const from = same ? seen.bigs[i] : undefined, to = now[i];
      if (sportFinish || still() || from == null || from === to || !/^\d+$/.test(from) || !/^\d+$/.test(to)) return;
      const a = +from, b = +to, t0 = performance.now(), MS = 450;
      el.textContent = a;
      const step = now => {
        const k = Math.min(1, (now - t0) / MS), e = 1 - (1 - k) ** 3;
        if (!el.isConnected) return;
        el.textContent = k < 1 ? Math.round(a + (b - a) * e) : to;
        if (k < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    seen.bigs = now;
  }
  const fresh = grew && match.log.at(-1)?.t === 'dart';
  if (fresh && game.id === 'football-soccer' && ['possession', 'tackle'].includes(view.plays?.at(-1))) {
    document.querySelector('.side .football-owner')?.classList.add('new-possession');
  }
  if (fresh && game.id === 'football-soccer' && view.plays?.at(-1) === 'goal') {
    document.querySelector('.side .football-goals .scored:not(:has(~ .scored))')?.classList.add('new-goal');
  }
  if (fresh && game.id === 'baseball') {
    for (const row of document.querySelectorAll('.side .baseball-status b[data-count]')) {
      const prior = Number(oldBaseball?.querySelector('.' + row.className)?.dataset.count ?? 0);
      const lights = row.querySelectorAll('.lit');
      // Once five dots are visible, pulse the last one for each further score.
      if (Number(row.dataset.count) > prior) {
        for (let i = Math.min(prior, lights.length - 1); i < lights.length; i++) lights[i].classList.add('new-light');
      }
    }
  }
  if (arcade && stageEl) {
    if (!arcadeMods) {
      loadArcade();
    } else {
      const key = `${match.id}:${game.id}`;
      if (arcadeKey !== key) {
        unmountArcade();
        arcadeBoardOpen = null;
        arcadeStage = arcadeMods.createZombiesStage({ siegeModels: featureOn('siegeModels') });
        arcadeStage.mount(stageEl);
        dressStage(stageEl);
        arcadeKey = key;
      }
      const lastEv = match.log.at(-1);
      const rtMode = isRealtimeGame(match);
      const newEvents = shrank ? []
        : pullDone ? (view.advanceEvents ?? [])
        : grew && lastEv?.t === 'tick' ? (view.advanceEvents ?? [])
        : threw ? (rtMode ? (view.lastEvents ?? [])
          : !view.turn.length ? [...(view.lastEvents ?? []), ...(view.advanceEvents ?? [])]
          : (view.lastEvents ?? []))
        : [];
      if ((grew || pullDone) && !shrank && sfxOn() && newEvents.length) arcadeSounds.playArcadeEvents?.(() => sfx.context(), newEvents);
      const camActive = usingCamera();
      const openNow = cameraWaiting() || (arcadeBoardOpen == null ? !camActive : arcadeBoardOpen);
      gameEl.classList.toggle('arcade-board-open', openNow && s.winner == null);
      syncRtMatch();
      arcadeStage.update(view, {
        match, rt: rtStatus(s), boardOpen: openNow, cameraActive: camActive,
        sfxEnabled: sfxOn(), getAudioCtx: () => sfx.context(), grew: grew || pullDone, shrank, newEvents,
      });
      // The stage turns Undo on as soon as anything is logged, and the clock alone is nothing to undo.
      const undoBtn = rtMode && stageEl.querySelector('.zs-top [data-act="undo"]');
      if (undoBtn) undoBtn.disabled = !canUndoSiege();
      stageEl.querySelector('.zs-top [data-act="quit"]')?.toggleAttribute('hidden', s.winner != null);
    }
  }
  Object.assign(seen, { id: match.id, len: match.log.length, throws: s.throws.length, turn: view.turn.length, current: view.current, targetKey: targetKey || null, pulling });
  const boardState = focus?.before ?? flash?.board ?? view;
  const comparison = ghosts && !warming && !held && !onHold && !focus && !review && !flashing && !newEnd && !pad
    ? ghostDarts(game.id, view, prev) : [];
  gameBoard.ui.showDarts(focus?.darts ?? shown, sportFinish ? 8 : 5, botFlight && settings.flight !== false && !pad && !grid,
    fresh && !pad && !grid && (!landed || !!landingPreview), comparison);
  gameBoard.ui.showHighlights?.(s.winner == null ? (game.highlights?.(boardState) ?? []) : []);
  const target = sportFinish ? null : game.target?.(boardState) ?? null;
  const framing = sports && !warming && !pad && !grid && !summary && (!tv || tvCamOn()) ? sportCamera(game, boardState, suggested) : null;
  const coOn = settings.checkouts !== false && settings.checkoutHighlight !== false && !mathHidden;
  const coTarget = !target && !botUp(s) ? game.checkoutTarget?.(view, { checkouts: coOn, prefs: curPrefs(view) }) ?? null : null;
  // On a phone's own layout "Full board" is all of it, in either view, and so is the board a dart is put right on: a finger doesn't drag it there.
  const wholeBoard = phoneUi && (localEdit?.index != null || !tvCamOn());
  let tvCam = tv && !pad && !grid && !summary && tvCamOn() && !wholeBoard ? framing ?? withNeighbours(game.tvCamera?.(boardState, { prefs: curPrefs(boardState) }) ?? (target ? cameraForBed(target) : null)) : null;
  const autoCamKey = tvCam ? tvCam.viewBox.map(n => Math.round(n)).join(',') : '';
  if (!tvCam || view.winner != null || arrive || ((grew || shrank) && !view.turn.length) || autoCamKey !== lastAutoCamKey) tvPanned = false;
  lastAutoCamKey = autoCamKey;
  if (tvPeek && (tvPeek.at !== match.log.length || Date.now() >= tvPeek.until || !tvCam)) {
    tvPeek = null;
    clearTimeout(tvPeekTimer);
  }
  if (fresh && !focus && tvCam && (!sports || tvCam.mode !== 'full') && view.winner == null) {
    const lastDart = match.log.at(-1);
    const seenBox = tvPanned ? (gameBoard.ui.viewBox?.() ?? tvCam.viewBox) : (lastTvCam?.viewBox ?? tvCam.viewBox);
    const bullHit = lastDart?.seg === 25 && tvCam.mode !== 'bull';
    const outOfSeen = lastDart && !dartInView(lastDart, seenBox);
    // If a visit just ended (Dart 3 or Bust) and the camera is about to pan away
    // from where the missed dart went (e.g. missed D16 or Bull), hold briefly to show it.
    const leavingDart = !view.turn.length && lastDart && !dartInView(lastDart, tvCam.viewBox);
    if (lastDart && ((!tvPanned && bullHit) || outOfSeen || leavingDart)) {
      const cam = (bullHit || outOfSeen) ? cameraForDart(lastDart) : (lastTvCam ?? cameraForDart(lastDart));
      tvPeek = { at: match.log.length, cam, until: Date.now() + TV_PEEK_MS };
      clearTimeout(tvPeekTimer);
      tvPeekTimer = setTimeout(() => {
        tvPeek = null;
        if (screen === 'game' && match) renderGame();
      }, TV_PEEK_MS);
    }
  }
  if (tvPeek && tvCam) tvCam = tvPeek.cam;
  const landing = focus?.darts.at(-1);
  if (tvCam && landing?.x != null && !dartInView(landing, tvCam.viewBox)) tvCam = cameraForDart(landing);
  lastTvCam = tvCam;
  const camTag = document.querySelector('.tvcam-tag');
  if (camTag) {
    const camLeft = tvCam && !tvPanned && game.left && view.winner == null ? game.summary(view, view.current).big : 0;
    const leftBadge = camLeft > 0 ? `<span class="tvcam-rem">${t('{n} left', { n: camLeft })}</span>` : '';
    camTag.toggleAttribute('hidden', !tvCam);
    camTag.classList.toggle('panned', !!tvCam && tvPanned);
    camTag.classList.toggle('finish', !!tvCam && !tvPanned && !!tvCam.finishing);
    camTag.innerHTML = !tvCam ? ''
      : tvPanned ? `<span class="dot"></span><b>${t('Manual view')}</b><span class="muted"> · ${t('Reset')}</span>`
      : `<span class="dot"></span><b>${esc(tvCam.camTag)}</b>${tvCam.subtitle ? `<span class="muted"> · ${esc(tvCam.subtitle)}</span>` : ''}${leftBadge}`;
    if (phoneUi) {  // (what it is framing can be read off the board: the tag is the way to the rest of it)
      const zoom = !pad && !grid && !summary && localEdit?.index == null && !!(tv ? game.tvCamera || game.target : target);
      camTag.toggleAttribute('hidden', !zoom);
      camTag.innerHTML = zoom ? zoomHtml(tvCamOn(), !!tvCam?.finishing, !!tvCam && tvPanned) : '';
    }
  }
  const on180 = !pad && !grid && !summary && view.winner == null && game.id === 'x01'
    && ((view.turn.length === 2 && view.turn.every(d => d.seg === 20 && d.mult === 3))
      || ((view.turn.length === 0 || view.turnOver) && view.lastVisit?.total === 180));
  const onCheckout = !pad && !grid && !summary && view.winner == null && !view.turnOver && CHECKOUT_GAMES.includes(game.id) && !!tvCam?.finishing && !!tvCam?.target;
  if (!dartCamsOn && tv && tvCamOn() && tvPipOn() && connected && cameraCount > 0 && (on180 || onCheckout)) {
    const pipBed = on180 ? { seg: 20, mult: 3 } : tvCam.target;
    const pipTitle = on180 ? (view.lastVisit?.total === 180 ? '180!' : t('On 180 · T20')) : t('Checkout · {tag}', { tag: tvCam.camTag });
    syncTvPip(pipBed, pipTitle);
  } else {
    syncTvPip(null, '');
  }
  const activeView = tvPanned && tvCam ? (gameBoard.ui.viewBox?.() ?? tvCam.viewBox) : (tvCam?.viewBox ?? null);
  gameBoard.ui.showTarget(phoneUi && localEdit?.index != null ? null : suggested ?? target ?? coTarget, { zoom: !!target && !tvCam && !sports && !wholeBoard, viewBox: activeView ?? framing?.viewBox, glideMs: tvPeek ? 260 : tvCam?.finishing ? 520 : 340 });
  refreshStatus();
  rtc?.attachVideos?.($app);
  rtc?.syncSpeakingDom?.($app);
  fit();
  if (match.opts?.quickBout) updateBoutClock();
  if (!landingPreview) botSoon();
  syncOnlineGraceTimer();
  syncOnlineHoldTimer();
  syncOnlineCorrectTimer();
  syncOnlineStallTimer();
  syncShotClock(s);
  syncRtLoop(game, s);
  syncAtmosphere(s);
  publishLive(buildLiveSnapshot(game, view, { flash: flashing ? flash : null, tvCam, warming, w, banner }));
  publishTv(match);
}

export function buildLiveSnapshot(game, s, { flash: fl = null, tvCam = null, warming = false, w = null, banner = '' } = {}) {
  const title = game.tvTitle?.(s) ?? t(game.name);
  const inSlots = warming && w ? w.turn : s.turn;
  const turn = inSlots.map(d => ({ label: dartLabel(d), seg: d.seg, mult: d.mult }));
  const visitTotal = game.showTotal === false ? null : inSlots.reduce((t, d) => t + value(d), 0);
  const players = s.players.map((p, i) => {
    const tvRow = game.tv?.(s, i);
    const sum = game.summary(s, i, summaryView());
    return {
      name: p,
      flag: (match?.opts?.career?.proCountry ?? match?.opts?.career?.proFlag) && i === 1
        ? (match.opts.career.proCountry ?? match.opts.career.proFlag) : flagOf(match?.playerIds?.[i]),
      score: tvRow ? tvRow.score : sum.big,
      small: tvRow ? '' : (sum.small ?? ''),
      legs: tvRow?.legs ?? null,
      sets: tvRow?.sets ?? null,
      avg: tvRow?.average ?? '',
    };
  });
  const co = game.id === 'x01' && s.winner == null && tvCam?.finishing && tvCam?.camTag ? t('Checkout · {tag}', { tag: tvCam.camTag }) : '';
  return {
    active: true,
    game: game.id,
    title,
    players,
    current: warming && w ? w.current : s.current,
    turn,
    visitTotal,
    showTotal: game.showTotal !== false,
    winner: s.winner ?? null,
    ...(s.opts?.teams ? { teams: s.opts.teams } : {}),
    banner: s.winner != null ? (s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] })) : (s.legWon ? t('{unit} to {name}!', { unit: t(s.legWon.set ? 'Set' : 'Leg'), name: s.players[s.legWon.player] }) : ''),
    checkout: co,
    flash: fl ? { text: fl.bust ? t('Bust') : String(fl.text), bust: !!fl.bust } : null,
    updated: Date.now(),
  };
}

// The optional bout clock starts on the first dart, separately from match time.
function updateBoutClock() {
  const timer = document.querySelector('time[data-bout-end]');
  if (timer?.dataset.boutEnd) {
    const left = Number(timer.dataset.boutEnd) - (match?.pausedAt ?? Date.now());
    timer.textContent = left > 0 ? clock(Math.ceil(left / 1000) * 1000) : t('Finish the round');
  }
}

// The match clock in the top bar ticks between renders.
setInterval(() => {
  const el = screen === 'game' && match && document.querySelector('.clock');
  if (el) {
    el.textContent = clock(elapsed(match));
    if (match.opts?.quickBout) updateBoutClock();
  }
}, 1000);
