// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A game being played: the board and the scores (or the number pad, or the TV
// view), every dart and Undo, the computer's throws, and quitting.

import { clock, compute, elapsed, gameById, previousVisit } from '../engine.js';
import { buildBoard, dartLabel, label, spoken, value } from '../board.js';
import { t, tp } from '../i18n.js';
import { cameraForBed, cameraForDart, dartInView } from '../tv-camera.js';
import { starterCall } from '../voice.js';
import { parseSpeech } from '../speech.js';
import { matchSheet } from '../sync.js';
import { botLevel } from '../bot.js';
import { renderLanding } from './landing.js';
import { menu, renderHome } from './home.js';
import { summaryHtml } from './stats.js';
import { onMatchQuit, onMatchUndone, onMatchWon, openTournament, quitTerms } from './tournament.js';
import { careerResultHtml, onCareerUndone, onCareerWon, openCareer } from './career.js';
import { publishLive } from './overlay.js';
import { accentFor, banterClipUrl, careerIntensity, coughPlan, pickBanterEntry, tierAtmosphere } from '../banter.js';
import { WARMUP_STEPS, recordPracticeDay, warmupDart, warmupNext, warmupUndo } from '../routine.js';
import {
  achieved, achievementsOn, askPhotos, bases, dropPictures, dropSlips, earnedLine, endedHere, forgetEnded,
  loadBases, photoAsk, photosOn, slipHtml
} from './earned.js';
import {
  $app, account, atmosphereOn, autoScoreOn, cameraCount, careerOpt, castButtonHtml, connected, dartsName, data, esc, fit, flagHtml, flagOf, gameEvent, goHome, guestGameWon, icon, mark, match, phone, publishTv, queueSync,
  refreshStatus, say, sayBanter, screen, setMatch, setScreen, setsOf, settings, sfx, sfxOn, speech, store, tracker
} from '../app.js';

// The level of the computer player whose throw it is in the game in progress, or null.
export const warmupActive = (m = match) => !!m?.warmup && !m.warmup.done;
export const botUp = (s = compute(match)) => warmupActive() ? null : s.winner == null ? match.bots?.[s.current] ?? null : null;
// The computer throws by itself, a dart at a time, whenever the game is on screen and it is its
// turn: renderGame() asks for the next dart each time it draws. Straight after a person's visit
// it holds off for a while, counting down on screen, so a wrongly scored dart can be put right
// (Undo) before it starts; "Throw now" skips the wait. The countdown is kept while the screen
// redraws, and starts again only when something new goes into the game.
// How long it holds off is a setting (Settings > In a game): 0 to 30 seconds, 8 unless
// changed. At 0 there is no wait and no countdown: it throws as it does after its own dart.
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
let botFlight = false;  // the dart about to be drawn is the computer's: show it landing
function botSoon() {
  clearTimeout(botTimer);
  clearInterval(botTick);
  if (screen !== 'game' || !match) return;
  const s = compute(match);
  if (!botUp(s)) { botHold = null; return; }
  if (!botHolds(s)) {
    botHold = null;
    botTimer = setTimeout(botThrow, s.turn.length ? BOT_PACE : BOT_WAIT);
    return;
  }
  if (botHold?.at !== match.log.length) botHold = { at: match.log.length, due: Date.now() + botHoldSecs() * 1000 };
  botTimer = setTimeout(botThrow, Math.max(0, botHold.due - Date.now()));
  botTick = setInterval(showBotHold, 250);
  showBotHold();
}
// Whether the computer's next dart waits on a person's visit just gone in.
const botHolds = s => botHoldSecs() > 0 && !!botUp(s) && !s.turn.length && match.log.length > 0 && match.log.at(-1).src !== 'bot';
const botHoldLeft = () => botHold ? Math.max(1, Math.ceil((botHold.due - Date.now()) / 1000)) : 0;
function showBotHold() {
  const el = document.querySelector('.botwait b');
  if (el) el.textContent = botHoldLeft();
}
export function botThrow() {
  clearInterval(botTick);
  botHold = null;
  if (screen !== 'game' || !match) return;
  if (quitAsk) return botSoon();  // being asked whether to quit: wait for the answer
  const s = compute(match), level = botUp(s), game = gameById(match.gameId);
  if (!level || !game.bot) return;
  botFlight = true;
  push({ t: 'dart', ...game.bot(s, botLevel(level), Math.random), src: 'bot' });
  botFlight = false;
}

// ---------- the visit's score, large ----------
// When a visit is over, what it scored (or Bust) takes over the players' scores for a couple of
// seconds, large, before they come back: easy to read from the oche when the voice can't be
// heard (a noisy pub). The player cards give way to one panel saying who threw and what it
// scored; in the TV view, the thrower's score on the scoreboard shows it instead. Games with no
// total (Cricket, Killer and the like) and the end of a game, which has its banner, don't.
// When using a camera, it can stay up until the person pulls their darts out (not for bots).
// Both are settings (Settings > In a game), on unless switched off.
export const FLASH_MS = 2200;
let flash = null;  // {id, player, text, bust, until, onPull} while it is showing
let flashTimer = 0;
let pullWait = null;  // {id, at, sayOnPull, preview} while darts are still in the board after a camera visit ends
export const flashOn = () => settings.visitFlash !== false;
export const flashHoldOn = () => settings.flashHold !== false;
export const simpleOn = () => settings.simple === true;
const usingCamera = () => autoScoreOn() && ((connected && cameraCount > 0) || phone.scoring());
export const pullWaiting = () => !!pullWait && pullWait.id === match?.id && pullWait.at === match?.log.length && usingCamera();
export function onTakeout({ render = true } = {}) {
  const hadFlash = !!flash?.onPull;
  const hadPull = !!pullWait && pullWait.id === match?.id;
  if (!hadFlash && !hadPull) return false;
  if (hadFlash) {
    flash = null;
    clearTimeout(flashTimer);
    flashTimer = 0;
  }
  const s = match ? compute(match) : null;
  const speech = hadPull && s && !s.turn.length && !s.turnOver ? pullWait.sayOnPull : '';
  pullWait = null;
  if (speech && screen === 'game' && match) say(speech);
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
  return preview;
}
function visitFlash(game, before, after) {
  if (!flashOn() || game.showTotal === false || after.winner != null) return null;
  if (after.bust != null) return { player: after.bust, text: t('Bust'), bust: true };
  if (after.noOut != null) return { player: after.noOut, text: t("Can't check out"), bust: true, noOut: true };
  if (after.lastVisit) return { player: after.lastVisit.player, text: after.lastVisit.total };
  if (after.turnOver && !before.turnOver) return { player: after.current, text: after.turn.reduce((t, d) => t + value(d), 0) };
  return null;
}
// What player i's score on the TV scoreboard shows just now: the visit's flash, or their score as usual.
const bigOf = (i, usual) => flash?.player === i
  ? `<span class="flash${flash.bust ? ' bust' : ''}${flash.noOut ? ' noout' : ''}">${flash.text}</span><span class="tv-usual">${usual}</span>` : usual;
// The panel that stands in for the player cards while the flash is on.
const flashHtml = (s, game, darts = []) => {
  const n = typeof flash.text === 'number' ? flash.text : 0;
  const cls = flash.bust ? `bust${flash.noOut ? ' noout' : ''}` : n >= 180 ? 'max' : n >= 100 ? 'ton' : '';
  const base = flash.noOut ? t('Not enough darts left') : flash.bust ? t('Scores nothing')
    : n >= 180 ? t('Maximum!') : n >= 140 ? t('Ton forty!') : n >= 100 ? t('Ton+!') : n === 0 ? t('No score') : t('Scored this visit');
  const fresh = game.freshTarget?.(s);
  const sub = fresh ? `${base} · ${t('New target: {target}', { target: fresh.next })}` : base;
  const chips = darts.length ? `<div class="vflash-darts">${darts.map(d => `<span>${esc(dartLabel(d))}</span>`).join('')}</div>` : '';
  const pull = flash.onPull ? `<div class="vflash-pull">${t('Pull darts out to continue')}</div>` : '';
  return `<div class="vflash ${cls}" role="status">
  ${s.players.length > 1 ? `<div class="name">${playerFlag(flash.player)}${esc(s.players[flash.player])}</div>` : ''}
  <div class="big">${flash.text}</div>${chips}<div class="small">${sub}</div>${pull}</div>`;
};
// Prominent remaining/target card for the current thrower in TV view, where player cards are along the bottom.
const tvRemainHtml = (game, s, hintText, coClass = '') => {
  const sum = game.summary(s, s.current);
  const head = [
    s.players.length > 1 ? `${playerFlag(s.current)}${esc(s.players[s.current])}` : '',
    game.left ? t('Remaining') : (s.players.length > 1 ? '' : esc(t(game.name))),
  ].filter(Boolean).join(' · ');
  const need = hintText ? `<div class="tvremain-need${coClass}">${esc(hintText)}</div>` : '';
  const showMeta = sum.small && (!hintText || game.id === 'c121' || game.id === 'rcheckout' || !game.left);
  const meta = showMeta ? `<div class="tvremain-meta">${esc(sum.small)}</div>` : '';
  const score = coClass && need
    ? `<div class="score-row"><div class="big">${sum.big}</div>${need}</div>`
    : `<div class="big">${sum.big}</div>${need}`;
  return `<div class="tvremain" role="status">
    ${head ? `<div class="name">${head}</div>` : ''}
    ${score}${meta}
  </div>`;
};
// Simple mode: shows only what is remaining, potential checkout, and the score on this visit.
const simpleHtml = (game, s, { tv, pad, inSlots, total, noteText, hintText, coClass, left }) => {
  const sum = game.summary(s, s.current);
  const head = [
    s.players.length > 1 ? `${playerFlag(s.current)}${esc(s.players[s.current])}` : '',
    game.left ? t('Remaining') : (s.players.length > 1 ? '' : esc(t(game.name))),
  ].filter(Boolean).join(' · ');
  const need = hintText ? `<div class="simple-co${coClass}">${esc(hintText)}</div>` : '';
  const showMeta = sum.small && !hintText && (game.id === 'c121' || game.id === 'rcheckout' || !game.left);
  const meta = showMeta ? `<div class="simple-meta">${esc(sum.small)}</div>` : '';
  const others = !tv && s.players.length > 1
    ? `<div class="simple-others">${s.players.map((p, i) => i === s.current ? ''
      : `<span>${playerFlag(i)}${esc(p)}: <b>${esc(game.summary(s, i).big)}</b></span>`).filter(Boolean).join('')}</div>`
    : '';
  const visitScore = noteText || (game.showTotal === false ? '–' : total);
  const darts = [0, 1, 2].map(i => inSlots[i]
    ? `<span>${dartLabel(inSlots[i])}</span>`
    : `<span class="empty${i === s.turn.length && s.winner == null && !s.turnOver ? ' next' : ''}">–</span>`).join('');
  const visitBox = pad && !s.turn.length && !held ? '' : `<div class="simple-visit">
    <div class="simple-visit-head"><span>${t('This visit')}</span><span class="muted">${left}</span></div>
    <div class="simple-visit-main">
      <div class="simple-visit-score${noteText ? ' bust' : ''}">${visitScore}</div>
      <div class="simple-visit-darts">${darts}</div>
    </div>
  </div>`;
  return `<div class="simple-board">
    <div class="simple-rem" role="status">
      ${head ? `<div class="name">${head}</div>` : ''}
      <div class="big">${sum.big}</div>
      ${need}${meta}${others}
    </div>
    ${visitBox}
  </div>`;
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
const holding = () => !!held && held.at === match?.log.length && Date.now() < held.until;
const heldLeft = () => Math.max(1, Math.ceil((held.until - Date.now()) / 1000));
export function endHold() { held = null; onTakeout({ render: false }); flash = null; clearTimeout(flashTimer); flashTimer = 0; renderGame(); }
function holdVisit(before, after, ev) {
  held = null;
  const secs = visitHoldSecs();
  if (!secs || ev.t !== 'dart' || ev.src === 'bot' || after.winner != null) return;
  if (!after.lastVisit?.darts && after.bust == null && after.noOut == null) return;  // the visit isn't over
  const darts = [...before.turn, ev];
  held = { at: match.log.length, player: before.current, darts, total: darts.reduce((t, d) => t + value(d), 0),
    bust: after.bust != null || after.noOut != null, until: Date.now() + secs * 1000 };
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
let turnWait = null;  // {id, until} while waiting between players' turns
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
  turnWait = { id: match.id, until: Date.now() + ms };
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

// ---------- Career Mode atmosphere, banter & coughing ----------
let banter = null;      // { matchId, text, kind, intensity, seq }
let banterSpeakTimer = 0;
let coughTimer = 0;
let coughKey = '';      // visit key so we schedule at most one cough per human visit

const careerActive = (m = match) => !!m?.opts?.career && atmosphereOn();
const careerLvl = (m = match) => careerIntensity(m?.opts?.career);

function setBanter(kind, intensity, m = match, { delayMs = 0 } = {}) {
  if (!careerActive(m) || !careerOpt('banter')) return;
  const { text, idx } = pickBanterEntry(kind, intensity, { lastText: banter?.text || '' });
  if (!text) return;
  banter = { matchId: m.id, text, kind, intensity, seq: (banter?.seq ?? 0) + 1 };
  const c = m.opts.career || {};
  const proId = c.proId || '';
  const accent = accentFor(c.proCountry);
  const clipUrl = banterClipUrl(accent, kind, intensity, idx);
  // The English accent clip plays when there is one; without it the device speaks the line in the chosen language.
  const said = t(text);
  clearTimeout(banterSpeakTimer);
  if (delayMs > 0) {
    const mid = m.id;
    banterSpeakTimer = setTimeout(() => {
      if (screen === 'game' && match?.id === mid && careerActive(match)) {
        sayBanter(said, { intensity, proId, country: c.proCountry, clipUrl });
      }
    }, delayMs);
  } else {
    sayBanter(said, { intensity, proId, country: c.proCountry, clipUrl });
  }
}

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
  if (!plan.willCough) return;
  const targetMatchId = match.id;
  coughTimer = setTimeout(() => {
    coughTimer = 0;
    if (screen !== 'game' || !match || match.id !== targetMatchId || quitAsk || !careerActive(match) || !careerOpt('coughing')) return;
    const cur = compute(match);
    if (cur.winner != null || botUp(cur) || cur.turnOver) return;
    if (sfxOn()) sfx.cough(lvl);
    setBanter('cough', lvl, match, { delayMs: 360 });
    renderGame();
  }, plan.delayMs);
}

function banterHtml() {
  if (!careerActive(match) || !careerOpt('banter') || !banter || banter.matchId !== match.id) return '';
  const c = match.opts.career;
  const atm = tierAtmosphere(banter.intensity);
  const cls = banter.kind === 'cough' ? ' cough' : banter.intensity >= 3 ? ' hot' : '';
  return `<div class="banter${cls}" data-seq="${banter.seq}" role="status">
    <div class="banter-head"><span>${c.proFlag ? `<span class="flag">${c.proFlag}</span>` : ''}<b>${esc(c.proName)}</b></span>
      <span class="banter-heat" title="${esc(t(atm.venue))}">${atm.heat} ${esc(t(atm.vibe))}</span></div>
    <div class="banter-text">“${esc(t(banter.text))}”</div>
  </div>`;
}

// ---------- full-screen arcade stage (dynamically imported on demand) ----------
let arcadeMods = null;        // { createZombiesStage, playArcadeEvents } once loaded
let arcadeModsLoading = null; // in-flight import promise
let arcadeStage = null;
let arcadeKey = '';
let arcadeBoardOpen = null;   // null = auto (open without cameras, hidden with cameras)
function loadArcadeMods() {
  if (arcadeMods) return Promise.resolve(arcadeMods);
  arcadeModsLoading ??= Promise.all([
    import('../arcade/zombies-stage.js'),
    import('../arcade/sfx.js'),
  ]).then(([stageMod, sfxMod]) => {
    arcadeMods = {
      createZombiesStage: stageMod.createZombiesStage,
      playArcadeEvents: sfxMod.playArcadeEvents,
      playCountdownBeep: sfxMod.playCountdownBeep,
    };
    return arcadeMods;
  }).catch(err => {
    arcadeModsLoading = null;
    throw err;
  });
  return arcadeModsLoading;
}
export function unmountArcade() {
  stopRtCountdown();
  stopRtTimer();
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
  if (sfxOn()) arcadeMods?.playCountdownBeep?.(() => sfx.context(), 3);
  rt.cdTimer = setInterval(() => {
    if (screen !== 'game' || !match || match.id !== mid || !isArcadeGame(match)) {
      stopRtCountdown();
      return;
    }
    rt.countdown -= 1;
    if (rt.countdown > 0) {
      if (sfxOn()) arcadeMods?.playCountdownBeep?.(() => sfx.context(), rt.countdown);
      renderGame();
    } else {
      stopRtCountdown();
      rt.goFlashUntil = Date.now() + 900;
      if (isRealtimeGame(match)) {
        rt.running = true;
        rt.paused = false;
        rt.lastMs = Date.now();
      }
      if (sfxOn()) arcadeMods?.playCountdownBeep?.(() => sfx.context(), 0);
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
  const waiting = warmupActive(match) || pullWaiting() || turnWaiting();
  const active = isRealtimeGame(match) && s.winner == null && rt.running && !rt.paused && !waiting && rt.countdown === 0;
  return {
    running: rt.running,
    paused: rt.paused,
    waiting,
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
    if (!rt.paused) flushRtTick();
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
  rt.id = null;
  store.set('match', match);
  const opening = compute(match), aim = gameById(match.gameId).aim?.(opening);
  say(starterCall(opening.players, opening.current, { aim }));
  renderGame();
}
export function push(ev) {
  if (ev.src !== 'bot' && turnWaiting()) return;
  if (ev.src === 'cam' && pullWaiting()) return;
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
  const before = compute(match);
  if (before.winner != null) return;
  syncRtMatch();
  if (rt.countdown > 0 && ev.t === 'dart') stopRtCountdown();
  if (isRealtimeGame(match)) {
    if (rt.running && !rt.paused) flushRtTick();
    if (ev.t === 'dart' && !rt.running) {
      rt.running = true;
      rt.paused = false;
      rt.lastMs = Date.now();
    }
  }
  const sheetBefore = achievementsOn() && bases?.id === match.id ? matchSheet(match) : null;
  if (ev.t === 'dart') tracker.entered(match.id, ev); else tracker.moved();
  match.log.push({ ...ev, ts: Date.now() });
  const after = compute(match);
  const earned = sheetBefore ? achieved(before, sheetBefore, after, ev.src === 'cam') : [];  // said after the score: "Sam, Maximum"
  if (after.winner != null) {
    gameEvent('game_end', 'finished');
    endedHere();
    recordPracticeDay(store);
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
  const camEnded = ev.t === 'dart' && ev.src === 'cam' && after.winner == null && (after.turnOver || !after.turn.length) && usingCamera();
  const deferSay = camEnded && !botUp(after);
  const dart = ev.t === 'dart' && !game.silentDarts && (settings.eachDart || game.showTotal === false) ? spoken(ev) : '';
  const require = left && !after.turn.length
    ? (after.players.length > 1 ? t('{name}, you require {left}', { name: after.players[after.current], left }) : t('You require {left}', { left })) : '';
  const sayRequire = deferSay ? '' : require;
  const c121Out = game.id === 'c121' && after.checks[before.current] > before.checks[before.current]
    ? t('Check Out {n}', { n: after.lastVisit ? after.lastVisit.total : after.turn.reduce((t, d) => t + value(d), 0) })
    : '';
  let rest = [];
  if (after.winner != null) {
    const result = game.result?.(after);  // practice games have a result, not a winner
    rest = [c121Out, after.capWin
      ? t('Max darts hit. {name} wins', { name: after.players[after.winner] })
      : result ? t('Game over. {result}', { result }) : t('Game shot. {name} wins', { name: after.players[after.winner] })];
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
  const call = ev.t === 'dart' ? game.call?.(after) ?? '' : '';
  // With two or more playing, whoever is up is called by name as their visit
  // begins. "You require" above already names them; a new leg announces who throws first.
  const legStart = after.legWon ? starterCall(after.players, after.current, { leg: true, set: after.legWon.set }) : '';
  const began = after.winner == null && !after.turn.length && !after.turnOver
    && (after.throws.length !== before.throws.length || after.current !== before.current || after.round !== before.round);
  const name = began && after.players.length > 1 && !require && !legStart ? after.players[after.current] : '';
  // What to aim at (Random Targets, Around the Clock) is called out last, when
  // it changes and at the start of every visit: "Next, Treble 16", or "Sam,
  // Treble 16" for the next thrower. Alone and still on the same one: "Aim for 5".
  const aimAt = t => (t.winner == null ? game.aim?.(t) ?? '' : '');
  const changed = aimAt(after) !== aimAt(before);
  const aim = began || changed ? aimAt(after) : '';
  const next = legStart || (name ? (aim ? `${name}, ${aim}` : name) : aim && `${t(changed ? 'Next,' : 'Aim for')} ${aim}`);
  const said = [dart, call, ...rest, ...earned, ...(deferSay ? [] : [next])].filter(x => x !== '');
  const venue = careerActive(match) ? careerLvl(match) : 0;
  if (said.length) say(said.join('. '), { venue });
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
      setBanter(after.winner === 0 ? 'matchWin' : 'matchLoss', lvl);
    } else if (after.legWon) {
      if (crowdOn) { if (after.legWon.player === 0) sfx.cheer('big', lvl); else sfx.groan(lvl); }
      setBanter(after.legWon.player === 0 ? 'playerCheckout' : 'botLeg', lvl);
    } else if (after.bust === 0 || after.noOut === 0) {
      if (crowdOn) sfx.groan(lvl);
      setBanter('playerBust', lvl);
    } else if (after.lastVisit) {
      const { player, total } = after.lastVisit;
      if (player === 0) {
        if (total >= 180) { if (crowdOn) sfx.cheer('big', lvl); setBanter('playerGood', lvl); }
        else if (total >= 100) { if (crowdOn) sfx.cheer('medium', lvl); setBanter('playerGood', lvl); }
        else if (total <= 26) { if (crowdOn && (total === 0 || total === 26)) sfx.groan(lvl); setBanter('playerMiss', lvl); }
      } else if (player === 1) {
        if (total >= 100) setBanter('botBig', lvl);
        else if (left && after.current === 0) setBanter('playerOnFinish', lvl);
      }
    } else if (ev.t === 'dart' && !byBot) {
      if ((ev.seg === 25 && ev.mult === 2) || (ev.mult === 3 && ev.seg >= 15)) {
        if (crowdOn) sfx.cheer('small', lvl);
        if (Math.random() < 0.55) setBanter('playerGood', lvl);
      } else if (!ev.mult) {
        if (crowdOn) sfx.groan(Math.max(0, lvl - 1));
      }
    }
  }
  holdVisit(before, after, ev);
  if (after.winner != null) clearTurnWait();
  else if (match.players.length >= 2 && began && !botUp(after)) startTurnWait();
  const f = visitFlash(game, before, after);
  if (f) {
    const camDarts = ev.t === 'dart' && ev.src !== 'bot' && [...before.turn, ev].some(d => d.src === 'cam');
    const onPull = camDarts && flashHoldOn() && usingCamera();
    flash = { ...f, id: match.id, onPull, until: onPull ? null : Date.now() + Math.max(FLASH_MS, held ? held.until - Date.now() : 0) };
  } else if (ev.t === 'dart' || ev.t === 'visit' || ev.t === 'next' || ev.t === 'bust') {
    flash = null;  // the next visit has begun
  }
  if (camEnded) {
    pullWait = {
      id: match.id,
      at: match.log.length,
      sayOnPull: deferSay ? [require, next].filter(x => x !== '').join('. ') : '',
      preview: buildPullPreview(game, before, after, ev),
    };
  } else {
    pullWait = null;
  }
  renderGame();
}
export function undo() {
  clearTurnWait();
  if (isRealtimeGame(match)) {
    stopRtTimer();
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
  while (match.log.at(-1)?.src === 'bot' || match.log.at(-1)?.t === 'tick') match.log.pop();
  const gone = match.log.pop();
  while (match.log.at(-1)?.t === 'tick') match.log.pop();
  flash = null;
  pullWait = null;
  held = null;
  tracker.undone(match.id, gone?.t === 'dart' ? gone : undefined);  // a camera dart undone may be about to be put right
  // Whatever those darts earned goes with them: it is worked out again from the darts that are left.
  dropSlips();
  forgetEnded(match.id);
  dropPictures();
  store.set('match', match);
  queueSync();
  if (won && match.opts?.tournament) onMatchUndone(match);  // the winning dart undone: so is the result
  if (won && match.opts?.career) onCareerUndone(match);
  renderGame();
}

// Quit the game in progress, once the player has said they are sure. Its results
// are saved unless they untick the box: the darts thrown so far stay in the stats,
// as an unfinished game. Unticked (or with nothing thrown yet), nothing from it is
// kept, here or on the server.
let quitAsk = null;  // the question, while it is on screen
let quitNext = null;  // what to do after quitting (e.g. starting a new game)
const thrown = m => m.log.some(e => e.t === 'dart' || e.t === 'visit' || e.t === 'bust' || (e.t === 'next' && e.force));
// A match of a tournament's bracket is given up, not quit: whoever quits is out, and the
// other goes through (tournament.js, forfeit). Each person in it has a button saying so.
function forfeitHtml(terms, replacing = false) {
  const [a, b] = terms.seats, other = p => (p === a ? b : a);
  const quitters = terms.seats.filter(p => !p.bot);
  const line = p => t('{name} goes through {a}–{b}', { name: esc(other(p).name), a: terms.full, b: Math.min(p.legs, terms.full - 1) });
  return `<h1>${t(replacing ? 'You have a game open' : 'Give up the match?')}</h1>
    <p class="muted">${quitters.length > 1 ? t('Whoever gives up is') : t('{name} is', { name: esc(quitters[0].name) })}${t(' out of {name}', { name: esc(terms.name) })}${quitters.length > 1 ? t(', and the other goes through') : t(', and {line}', { line: line(quitters[0]) })}.</p>
    ${thrown(match) ? `<label class="tick"><input type="checkbox" checked> ${t(replacing ? 'Save your stats' : 'Save your results?')}</label>
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, they are thrown away.')}</p>` : ''}
    <div class="row">${quitters.map(p => `<button class="danger" data-quit="yes" data-loser="${p.id}" title="${line(p)}">${t('{name} gives up', { name: esc(p.name) })}</button>`).join('')}
      <button class="primary" data-quit="no">${t(replacing ? 'Cancel' : 'Keep playing')}</button></div>`;
}
export function askQuit(onDone = null) {
  closeQuit();
  quitNext = onDone;
  const replacing = !!onDone;
  const terms = match.opts?.tournament ? quitTerms(match) : null;
  const careerNote = match.opts?.career ? `<p class="muted small">${t('Quit now and this career match will not count in your career.')}</p>` : '';
  quitAsk = document.body.appendChild(document.createElement('div'));
  quitAsk.className = 'report shareask quitask';
  quitAsk.innerHTML = `<div class="report-in">${terms ? forfeitHtml(terms, replacing) : replacing ? `
    <h1>${t('You have a game open')}</h1>
    <p class="muted">${t(thrown(match) ? 'Do you want to quit and save your stats?' : 'Do you want to quit it and start a new game?')}</p>
    ${thrown(match) ? `<label class="tick"><input type="checkbox" checked> ${t('Save your stats')}</label>
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, the game is thrown away, darts and all.')}</p>` : ''}
    ${careerNote}
    <div class="row"><button class="danger" data-quit="yes">${t('Quit & start new game')}</button>
      <button class="primary" data-quit="no">${t('Cancel')}</button></div>` : `
    <h1>${t('Are you sure?')}</h1>
    <p class="muted">${t('This game ends here and can\'t be picked up again.')}</p>
    ${thrown(match) ? `<label class="tick"><input type="checkbox" checked> ${t('Save your results?')}</label>
      <p class="muted small">${t('Saved, the darts thrown in this game count in your stats. Unticked, the game is thrown away, darts and all.')}</p>` : ''}
    ${careerNote}
    <div class="row"><button class="danger" data-quit="yes">${t('Quit game')}</button>
      <button class="primary" data-quit="no">${t('Keep playing')}</button></div>`}</div>`;
  quitAsk.querySelector('.primary').focus();
}
// Before starting a new game: if one is still open, ask whether to quit it (and save its stats) first.
export function confirmNewGame(proceed) {
  if (!match || compute(match).winner != null) return proceed();
  askQuit(proceed);
}
export function closeQuit() { quitAsk?.remove(); quitAsk = null; quitNext = null; }
document.addEventListener('click', e => {
  const button = e.target.closest('.quitask [data-quit]'), answer = button?.dataset.quit;
  if (!answer) return;
  const save = !!quitAsk.querySelector('input')?.checked;
  const next = quitNext;
  closeQuit();
  if (answer === 'yes' && match) quitGame(save, button.dataset.loser ?? null, next);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeQuit(); });
function quitGame(save, loser = null, onDone = null) {
  if (compute(match).winner == null) gameEvent('game_end', 'left');
  if (save) data.saveMatch(match);  // as it stands: every dart of it is already queued
  else data.quitMatch(match);
  const ofTournament = match.opts?.tournament?.id;
  const ofCareer = match.opts?.career?.playerId;
  if (ofTournament) onMatchQuit(match, loser, save);  // given up: the other goes through
  setMatch(null);
  store.set('match', null);
  publishLive({ active: false });
  publishTv(null);
  flash = null;
  pullWait = null;
  clearTimeout(flashTimer);
  flashTimer = 0;
  held = null;
  clearInterval(heldTick);
  heldTick = 0;
  clearTurnWait();
  clearCough();
  clearTimeout(banterSpeakTimer);
  coughKey = '';
  banter = null;
  sfx.ambienceStop();
  speech.stop();
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  data.sync();
  if (onDone) {
    if (screen === 'home') renderHome();
    return onDone();
  }
  if (ofCareer != null) { openCareer(ofCareer); return mark(); }
  if (!ofTournament) return goHome();
  openTournament(ofTournament);
  mark();
}

// ---------- number entry ----------
// Instead of tapping each dart on the board, the whole visit can be typed in
// as one number (games with visit() only: X01, Count Up and 121 Checkout).
export const numPad = {
  value: '',
  ask: null,
  error: '',
};
const usingPad = game => !!game.visit && settings.entry === 'pad';
export function padKey(key) {
  if (botUp()) return;
  numPad.error = '';
  if (key === 'back') numPad.value = numPad.value.slice(0, -1);
  else if (key === 'enter') return padEnter();
  else if (numPad.value.length < 3) numPad.value = String(+(numPad.value + key));
  renderGame();
}
function padEnter() {
  const game = gameById(match.gameId), s = compute(match), total = +numPad.value;
  const finish = game.visitDarts?.(s, total);  // null unless this total wins the leg
  if (total > 180) numPad.error = t('180 is the most three darts can score');
  else if (finish && !finish.length) numPad.error = t("{total} can't be finished from here", { total });
  else if (finish && finish.length > 1) numPad.ask = { total, darts: finish };
  else return padCommit(total, finish ? finish[0] : 3);
  renderGame();
}
export function padQuick(total) {
  if (botUp() || turnWaiting()) return;
  numPad.error = '';
  numPad.value = String(total);
  padEnter();
}
const QUICK_SCORES = [26, 41, 45, 60, 81, 85, 100];
export function padCommit(total, darts) {
  if (turnWaiting()) return;
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  push({ t: 'visit', total, darts });
}
export function noScore() {
  if (!match) return;
  const game = gameById(match.gameId), s = compute(match);
  if (s.winner != null || botUp(s) || turnWaiting() || s.turn.length || s.turnOver) return;
  if (usingPad(game)) {
    if (numPad.ask) return;
    return padCommit(0, 3);
  }
  push({ t: 'next', force: true });
}
export function bustVisit() {
  if (!match) return;
  const game = gameById(match.gameId), s = compute(match);
  if (s.winner != null || botUp(s) || turnWaiting() || s.turnOver || !game.bust || !game.canBust?.(s)) return;
  if (usingPad(game) && (s.turn.length || numPad.ask)) return;
  numPad.value = ''; numPad.ask = null; numPad.error = '';
  push({ t: 'bust' });
}

// ---------- speech-to-score (voice input) ----------
let micToast = null;  // {text, bad, until}
let micToastTimer = 0;
function showMicToast(text, bad = false) {
  micToast = { text, bad, until: Date.now() + 2600 };
  clearTimeout(micToastTimer);
  micToastTimer = setTimeout(() => {
    if (micToast && Date.now() >= micToast.until) micToast = null;
    if (screen === 'game' && match) renderGame();
  }, 2650);
  if (screen === 'game' && match) renderGame();
}
export function micState(st) {
  if (st.error) showMicToast(st.error, true);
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
    if (heard.trim()) showMicToast(t('Didn\'t catch "{heard}"', { heard: heard.trim() }), true);
    return;
  }
  if (parsed.kind === 'cmd' && parsed.cmd === 'undo') {
    if (!match.log.length) return;
    numPad.value = ''; numPad.ask = null; numPad.error = '';
    undo();
    return showMicToast(t('"{heard}" → Undo', { heard }));
  }
  if (s.winner != null || botUp(s) || turnWaiting()) return;
  if (parsed.kind === 'cmd') {
    if (parsed.cmd === 'bust') { bustVisit(); return showMicToast(t('"{heard}" → Bust', { heard })); }
    if (parsed.cmd === 'noscore') { noScore(); return showMicToast(t('"{heard}" → No score', { heard })); }
    if (parsed.cmd === 'next' && !pad && !s.lastVisit?.auto) { push({ t: 'next' }); return showMicToast(t('"{heard}" → End turn', { heard })); }
    return;
  }
  if (parsed.kind === 'fin' && pad && numPad.ask) {
    if (!numPad.ask.darts.includes(parsed.darts)) return showMicToast(t("Can't finish in {n}", { n: parsed.darts }), true);
    padCommit(numPad.ask.total, parsed.darts);
    return showMicToast(tp(parsed.darts, '"{heard}" → {n} dart', '"{heard}" → {n} darts', { heard }));
  }
  if (parsed.kind === 'visit' && pad) {
    padQuick(parsed.total);
    return showMicToast(`"${heard}" → ${parsed.total}`);
  }
  if (parsed.kind === 'darts' && !pad) {
    const entered = [];
    for (const d of parsed.darts) {
      const cur = compute(match);
      if (cur.winner != null || botUp(cur)) break;
      push({ t: 'dart', ...d, src: 'voice' });
      entered.push(dartLabel(d));
    }
    if (entered.length) showMicToast(`"${heard}" → ${entered.join(' ')}`);
  }
}
function padHtml(s) {
  const game = gameById(match.gameId);
  const midVisit = s.turn.length && !s.turnOver;
  const bot = botUp(s);
  const msg = numPad.error || (bot ? t('{name} is throwing', { name: esc(s.players[s.current]) }) : midVisit ? t('Finish this visit on the board, or undo those darts')
    : numPad.ask ? t('{total} to finish. How many darts?', { total: numPad.ask.total })
    : s.legWon ? t('{name} won the {unit}', { name: esc(s.players[s.legWon.player]), unit: t(s.legWon.set ? 'set' : 'leg') })
    : s.bust != null ? t('{name} busted', { name: esc(s.players[s.bust]) })
    : s.lastVisit ? t('{name} scored {total}', { name: esc(s.players[s.lastVisit.player]), total: s.lastVisit.total }) : t('Type the visit total'));
  const off = bot || midVisit || s.winner != null ? 'disabled' : '';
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

// ---------- TV view ----------
// Another way to see a game (for one or two players): the board gets the screen
// and the scores go in one scoreboard along the bottom, a line per player, the
// way a match is shown on television.
const canTv = (game, s) => game.kind !== 'arcade' && s.players.length <= 2;
const usingTv = (game, s) => canTv(game, s) && settings.view === 'tv';
const tvCamOn = () => settings.tvCam !== false;
const tvPipOn = () => settings.tvPip !== false;
const CHECKOUT_GAMES = ['x01', 'c121', 'rcheckout'];  // a last dart at a double (or the bull) is a checkout in these only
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
  if (game.tv) {
    const rows = s.players.map((p, i) => ({ p, i, ...game.tv(s, i) }));
    const sets = rows[0].sets != null;
    return `<table class="tv"><thead><tr><th class="title">${esc(game.tvTitle(s))}</th>
      ${sets ? `<th>${t('Sets')}</th>` : ''}<th>${t('Legs')}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td>
      <th>${t('100+')}</th><th>${t('140+')}</th><th>${t('180s')}</th><th>${t('Average')}</th>`}</tr></thead>
      ${rows.map(r => `<tr class="${s.winner === r.i ? 'win' : s.winner == null && r.i === s.current ? 'cur' : ''}">
        <td class="name">${playerFlag(r.i)}${esc(r.p)}</td>${sets ? `<td>${r.sets}</td>` : ''}<td>${r.legs}</td><td class="score">${bigOf(r.i, r.score)}</td>
        ${simple ? '' : `<td class="gap"></td><td>${r.t100}</td><td>${r.t140}</td><td>${r.t180}</td><td class="avg">${r.average}</td>`}</tr>`).join('')}
    </table>`;
  }
  const title = game.tvTitle?.(s) ?? t(game.name);
  return `<table class="tv"><thead><tr><th class="title">${esc(title)}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td><th>${t('Progress')}</th>`}</tr></thead>
    ${s.players.map((p, i) => {
      const v = game.summary(s, i);
      return `<tr class="${s.winner != null && s.winner >= 0 && s.winner === i ? 'win' : s.winner == null && i === s.current ? 'cur' : ''}">
        <td class="name">${playerFlag(i)}${esc(p)}</td><td class="score">${bigOf(i, v.big)}</td>
        ${simple ? '' : `<td class="gap"></td><td class="avg">${esc(v.small ?? '')}</td>`}</tr>`;
    }).join('')}
  </table>`;
}

// ---------- game ----------
export const gameBoard = {
  ui: null,
  boardBack: null,  // the id of a won game whose board has been asked back in place of its match stats
};
// Once a game is won its match stats take the board's place, until the board is asked back.
const statsUp = s => s.winner != null && gameBoard.boardBack !== match.id;
export function toggleMatchStats() {
  gameBoard.boardBack = gameBoard.boardBack === match.id ? null : match.id;
  renderGame();
}
// The country flag for player i, if set on their profile (or for a Career Mode AI pro).
const playerFlag = i => {
  const cf = match?.opts?.career?.proFlag;
  if (cf && i === 1) return `<span class="flag" aria-hidden="true">${cf}</span>`;
  return flagHtml(match?.playerIds?.[i]);
};
// The darts a player is throwing in this game, said beside their name once they have more than one set.
function playingWith(i) {
  const set = match.darts?.[i], id = match.playerIds?.[i];
  return set && setsOf(id, true).length > 1 ? ` <span class="muted small">· ${esc(dartsName(set))}</span>` : '';
}
// What the last render showed, so that what changed since can move: a dart that has just come
// into its slot, a score counting down, the next player's card coming up (moved() below).
const seen = { id: null, len: 0, turn: 0, current: null, targetKey: null, bigs: [] };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export function renderGame() {
  if (account.locked) return renderLanding();
  menu.rulesOpen = false;  // the menu, when it is next seen, starts from its games
  if (screen !== 'game' || !document.querySelector('.game')) {
    setScreen('game');
    $app.innerHTML = `<div class="game"><div class="arcade-stage" hidden></div><div class="side"></div>
      <div class="boardwrap"><div class="tvcam-tag" hidden></div><div class="tvpip" hidden><div class="tvpip-head"><span class="dot"></span><b>${t('Camera')}</b><button class="ghost" data-act="tvpip-off" title="${esc(t('Hide camera preview'))}" aria-label="${esc(t('Hide camera preview'))}">×</button></div><img alt="${esc(t('Live camera close-up'))}"></div><svg id="board"></svg><div class="pad"></div><div class="matchstats" hidden></div></div><div class="tvbar"></div></div>`;
    unmountArcade();
    const onPan = () => {
      tvPanned = true;
      tvPeek = null;
      clearTimeout(tvPeekTimer);
      const tag = document.querySelector('.tvcam-tag');
      if (tag && !tag.hidden) {
        tag.classList.add('panned');
        tag.innerHTML = `<span class="dot"></span><b>${t('Manual view')}</b><span class="muted"> · ${t('Reset')}</span>`;
      }
    };
    document.querySelector('.tvcam-tag')?.addEventListener('click', () => {
      if (!tvPanned) return;
      tvPanned = false;
      renderGame();
    });
    gameBoard.ui = buildBoard(document.getElementById('board'), d => { if (!botUp()) push({ t: 'dart', ...d, src: 'tap' }); }, { onPan });
  }
  const game = gameById(match.gameId);
  const s = compute(match);
  if (careerActive(match) && banter?.matchId !== match.id) setBanter('intro', careerLvl(match), match);
  loadBases();  // (once a game: what everyone held before it)
  if (s.winner != null && photoAsk && photosOn() === null) askPhotos();
  if (flash && flash.onPull && (!usingCamera() || !flashHoldOn())) {
    flash = { ...flash, onPull: false, until: Date.now() + FLASH_MS };
  }
  if (flash && (flash.id !== match.id || (flash.until != null && Date.now() >= flash.until))) flash = null;
  if (pullWait && (pullWait.id !== match.id || pullWait.at !== match.log.length || !usingCamera())) pullWait = null;
  clearTimeout(flashTimer);
  if (flash && flash.until != null) flashTimer = setTimeout(() => { if (screen === 'game' && match) renderGame(); }, flash.until - Date.now());
  if (held && !holding()) held = null;
  clearInterval(heldTick);
  if (held) heldTick = setInterval(() => {
    if (screen !== 'game' || !match || !holding()) { clearInterval(heldTick); if (screen === 'game' && match) renderGame(); return; }
    const el = document.querySelector('.visithold b');
    if (el) el.textContent = heldLeft();
  }, 250);
  const warming = warmupActive(match);
  const w = warming ? match.warmup : null;
  const view = !warming && pullWaiting() ? pullWait.preview : s;
  const pad = !warming && usingPad(game);
  // The TV view: the player cards give way to one scoreboard along the bottom.
  const tv = !warming && usingTv(game, s);
  const simple = !warming && simpleOn();
  const flashing = !warming && !!flash;
  const arcade = !warming && game.kind === 'arcade';
  const boardOpen = arcade ? (arcadeBoardOpen == null ? !usingCamera() : arcadeBoardOpen) : true;
  const gameEl = document.querySelector('.game');
  gameEl.classList.toggle('arcade-full', arcade);
  gameEl.classList.toggle('arcade-board-open', arcade && boardOpen && s.winner == null);
  gameEl.classList.toggle('tv', tv);
  gameEl.classList.toggle('simple', simple);
  gameEl.classList.toggle('flashing', flashing);
  const stageEl = document.querySelector('.arcade-stage');
  if (stageEl) stageEl.toggleAttribute('hidden', !arcade);
  if (!arcade) unmountArcade();
  const tvBar = document.querySelector('.tvbar');
  tvBar.toggleAttribute('hidden', !tv);
  tvBar.innerHTML = tv ? tvHtml(game, view, simple) : '';
  const summary = !arcade && statsUp(s);
  document.getElementById('board').toggleAttribute('hidden', pad || summary);
  const padBox = document.querySelector('.pad');
  padBox.toggleAttribute('hidden', !pad || summary);
  padBox.innerHTML = pad && !summary ? padHtml(view) : '';
  const statsBox = document.querySelector('.matchstats');
  statsBox.toggleAttribute('hidden', !summary);
  statsBox.innerHTML = summary ? `<h2>${t('Match stats')}</h2>${summaryHtml(matchSheet(match))}` : '';
  // Play moves on with the third dart. The dart slots start again empty for the
  // new visit; the board keeps the old darts marked until the next one lands,
  // and the old visit is listed in small print under the slots.
  // While a visit is kept up (above), its darts stay in the slots instead.
  const prev = previousVisit(view);
  const inSlots = warming ? w.turn : held ? held.darts : view.turn;
  const shown = warming ? w.turn : held ? held.darts : view.turn.length ? view.turn : view.lastVisit?.darts ?? (view.bust != null ? prev?.darts : null) ?? view.turn;
  const total = inSlots.reduce((t, d) => t + value(d), 0);
  const same = seen.id === match.id, grew = same && match.log.length > seen.len, shrank = same && match.log.length < seen.len;
  // a dart that has just come into its slot drops in; one an Undo has given back fades back in
  const came = i => (grew || shrank) && i >= seen.turn ? (grew ? ' pop' : ' back') : '';
  const slots = [0, 1, 2].map(i => inSlots[i]
    ? `<div class="slot${held ? '' : came(i)}"><b>${dartLabel(inSlots[i])}</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`
    : `<div class="slot empty${!held && i === view.turn.length && view.winner == null && !view.turnOver ? ' next' : ''}"><b>–</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`).join('');
  // A typed visit has no single darts to list (the number pad says what it scored).
  // The last visit: who threw it and its darts, small, on the left; what it scored, large, on the right.
  // A bust says so in place of the score; a game that keeps no totals has no score.
  const lastDarts = prev && prev.darts.map(dartLabel).join('<i> · </i>');
  const lastScore = prev && (prev.bust ? `<b class="warn">${t('Bust')}</b>`
    : game.showTotal === false ? '' : `<b>${prev.darts.reduce((t, d) => t + value(d), 0)}</b>`);
  const last = prev && !prev.typed && !held ? `<div class="lastvisit"><div><span>${t('Last visit')}${
    s.players.length > 1 ? ` · ${esc(s.players[prev.player])}` : ''}</span><span class="lastdarts">${lastDarts}</span></div>${lastScore}</div>` : '';
  const routine = match.opts?.routine;
  const nextWarmup = routine && WARMUP_STEPS[routine.step + 1];
  const routineTag = routine ? ` <span class="rtag">${t('Warm-up {a}/{b}', { a: routine.step + 1, b: WARMUP_STEPS.length })}</span>` : '';
  const freshTarget = !warming && s.winner == null ? game.freshTarget?.(view) ?? null : null;
  const targetKey = view.results ? `${view.legsPlayed ?? 0}:${view.results[view.current]?.length ?? 0}`
    : view.tried ? String(view.tried[view.current] ?? 0) : '';
  let banner = '';
  if (warming) banner = `<div class="banner">${tp(w.darts - w.thrown[w.current], 'Warm-up · {name} · {n} dart left', 'Warm-up · {name} · {n} darts left', { name: esc(s.players[w.current]) })}</div>`;
  else if (s.winner != null) banner = `<div class="banner ${s.winner >= 0 ? 'win' : 'over'}">${routine && !nextWarmup ? t('Warm-up complete! ') : ''}${esc(s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] }))}</div>`;
  else if (view.legWon) banner = `<div class="banner win">${view.legWon.cap ? t('Max darts hit — ') : ''}${t('{unit} to {name}!', { unit: t(view.legWon.set ? 'Set' : 'Leg'), name: esc(s.players[view.legWon.player]) })}${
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
  const tools = simple ? [
    s.winner != null && `<button class="ghost" data-act="matchstats">${statsUp(s) ? t('Show the board') : t('Match stats')}</button>`,
    s.winner != null && `<button class="ghost" data-act="sharecard">${t('Share card')}</button>`,
    `<button class="ghost" data-act="simple">${t('Detailed mode')}</button>`,
    canTv(game, s) && `<button class="ghost" data-act="tv">${tv ? t('Card view') : t('TV view')}</button>`,
    tv && !pad && !summary && (game.tvCamera || game.target) && `<button class="ghost" data-act="tvcam">${tvCamOn() ? t('Full board') : t('TV camera')}</button>`,
    ((connected && cameraCount > 0) || phone.scoring()) && `<button class="ghost" data-act="report" title="${esc(t('A dart was scored wrongly: save what the cameras saw'))}">${t('Report a dart')}</button>`,
    s.winner == null && `<button class="ghost" data-act="quit">${t('Quit game')}</button>`,
  ].filter(Boolean).join('') : [
    s.winner != null && `<button class="ghost" data-act="matchstats">${statsUp(s) ? t('Show the board') : t('Match stats')}</button>`,
    s.winner != null && `<button class="ghost" data-act="sharecard">${t('Share card')}</button>`,
    `<button class="ghost" data-act="simple">${t('Simple mode')}</button>`,
    canTv(game, s) && `<button class="ghost" data-act="tv">${tv ? t('Card view') : t('TV view')}</button>`,
    tv && !pad && !summary && (game.tvCamera || game.target) && `<button class="ghost" data-act="tvcam">${tvCamOn() ? t('Full board') : t('TV camera')}</button>`,
    game.visit && `<button class="ghost" data-act="entry">${pad ? t('Use board') : t('Type scores')}</button>`,
    ((connected && cameraCount > 0) || phone.scoring()) && `<button class="ghost" data-act="cam-toggle">${autoScoreOn() ? t('Pause camera scoring') : t('Resume camera scoring')}</button>`,
    ((connected && cameraCount > 0) || phone.scoring()) && `<button class="ghost" data-act="report" title="${esc(t('A dart was scored wrongly: save what the cameras saw'))}">${t('Report a dart')}</button>`,
    s.winner == null && `<button class="ghost" data-act="quit">${t('Quit game')}</button>`,
  ].filter(Boolean).join('');
  const left = held || view.winner != null || view.turnOver ? '' : tp(3 - view.turn.length, '{n} dart to throw', '{n} darts to throw');
  const noteText = view.note === 'BUST' ? t('Bust') : view.note === 'NO_OUT' ? t("Can't check out") : view.note;
  const visit = `<div class="visit${grew && view.bust != null ? ' busted' : ''}">
      ${pad && !view.turn.length && !held ? '' : `<div class="visit-head"><span>${s.players.length > 1 && view.winner == null ? t("{name}'s visit", { name: esc(s.players[held ? held.player : view.current]) }) : t('This visit')}</span><span class="muted">${left}</span></div>
      <div class="turn">${slots}<div class="slot total ${held?.bust || !held && view.note ? 'bust' : ''}"><b>${held ? (held.bust ? t('Bust') : game.showTotal === false ? '' : total)
        : noteText || (game.showTotal === false ? '' : total)}</b><small>${!held && view.note || held?.bust ? '' : t('Total')}</small></div></div>`}
      ${last}</div>`;
  const sfxIcon = sfxOn()
    ? icon('<path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>')
    : icon('<path d="M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6"/>');
  const micOn = speech.active();
  if (s.winner != null && micOn) speech.stop();
  const micIcon = icon('<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3M8 22h8"/>');
  const micBtn = speech.supported() && s.winner == null
    ? `<button class="micbtn ${micOn ? 'on' : ''}" data-act="mic-toggle" title="${esc(t(micOn ? 'Stop voice scoring (V)' : 'Hands-free voice scoring (V)'))}" aria-label="${esc(t(micOn ? 'Stop voice scoring' : 'Start voice scoring'))}" aria-pressed="${micOn}">${micOn ? '<i class="micdot"></i>' : ''}${micIcon}<span>${micOn ? (speech.listening() ? t('Listening') : t('Paused')) : t('Voice')}</span></button>` : '';
  if (micToast && Date.now() >= micToast.until) micToast = null;
  const micBar = micToast
    ? `<div class="micbar ${micToast.bad ? 'bad' : 'ok'}" role="status">${esc(micToast.text)}</div>`
    : micOn ? `<div class="micbar live" role="status"><i class="micdot"></i>${speech.listening() ? (pad ? t('Listening… say a score, "no score", "bust" or "undo"') : t('Listening… say a bed (e.g. "treble 20"), "miss", "bust" or "undo"')) : t('Paused while caller speaks…')}</div>` : '';
  const coHints = settings.checkouts !== false;
  const hintText = !warming && view.winner == null && game.hint ? game.hint(view, { checkouts: coHints }) : '';
  const onFinish = !warming && view.winner == null && !!game.checkoutRoute?.(view, { checkouts: coHints });
  const onSetup = !warming && view.winner == null && !onFinish && !!game.setupTarget?.(view, { checkouts: coHints });
  const coClass = onFinish ? ' checkout-on' : onSetup ? ' checkout-on setup-on' : '';  // checkout or setup suggestion: made to stand out
  const showTvRemain = !simple && tv && !warming && !flashing && view.winner == null;
  const inlineCardCo = !simple && !tv && !warming && !flashing && (onFinish || onSetup) && s.players.length === 1;
  document.querySelector('.side').innerHTML = `
    <div class="top"><button class="ghost" data-act="home">${t('‹ Menu')}</button>
      <span class="title"><b>${t(game.name)}</b>${routineTag} <span class="clock" title="${esc(t('Match time'))}">${clock(elapsed(match, s))}</span></span>
      <span class="spacer"></span><button class="ghost conn brief" data-act="cam-quick" title="${esc(t('Camera status'))}"></button>
      ${micBtn}
      ${castButtonHtml()}
      <button class="ghost soundbtn ${sfxOn() ? 'on' : ''}" data-act="sfx-toggle" title="${esc(t(sfxOn() ? 'Mute sound effects' : 'Turn on sound effects'))}" aria-label="${esc(t(sfxOn() ? 'Mute sound effects' : 'Turn on sound effects'))}">${sfxIcon}</button></div>
    ${micBar}
    ${!warming && s.winner == null && !autoScoreOn() && ((connected && cameraCount > 0) || phone.scoring())
      ? `<div class="micbar bad pausedbar" role="status">${t('Camera scoring is paused for this game.')}<button data-act="cam-toggle">${t('Resume')}</button></div>` : ''}
    ${flashing ? `<div class="players${tv ? ' tv-flash' : ''}">${flashHtml(view, game, shown)}</div>`
      : simple ? (view.winner == null ? simpleHtml(game, view, { tv, pad, inSlots, total, noteText, hintText, coClass, left }) : '')
      : showTvRemain ? tvRemainHtml(game, view, hintText, coClass)
      : tv ? ''
      : `<div class="players">${s.players.map((p, i) => {
      const v = warming
        ? { big: w.thrown[i] >= w.darts ? t('Ready') : w.darts - w.thrown[i], small: w.thrown[i] >= w.darts ? t('warm-up done') : t('warm-up darts left') }
        : game.summary(view, i);
      const cur = warming ? i === w.current : view.winner == null && i === view.current;
      const big = inlineCardCo && cur
        ? `<div class="score-row"><div class="big">${v.big}</div><div class="pcard-co${coClass}">${esc(hintText)}</div></div>`
        : `<div class="big">${v.big}</div>`;
      return `<div class="pcard ${!warming && view.winner != null && view.winner >= 0 && view.winner === i ? 'win' : cur ? 'cur' : ''}${v.out ? ' out' : ''}${warming ? '' : moved(i)}">
        <div class="name">${playerFlag(i)}${esc(p)}${playingWith(i)}</div>${big}<div class="small">${v.small}</div></div>`;
    }).join('')}</div>`}
    ${simple ? '' : banterHtml()}
    ${simple ? '' : (game.panel ? game.panel(view, isRealtimeGame(match) ? rtStatus(s) : null) : '')}
    ${simple ? '' : visit}
    ${!simple && game.hint && !showTvRemain && !inlineCardCo && !(s.players.length === 1 && game.checkoutRoute && !hintText)
      ? `<div class="hint${coClass}">${esc(hintText)}</div>` : ''}
    ${slipHtml()}
    ${banner}${s.winner != null && match.opts?.career ? careerResultHtml(match) : ''}${s.winner != null ? earnedLine() : ''}
    ${held ? `<div class="botwait visithold"><span>${t('{who} stay up for {s}s. Score wrong? Undo it now.', {
      who: s.players.length > 1 ? t("{name}'s darts", { name: esc(s.players[held.player]) }) : t('Your darts'),
      s: `<b>${heldLeft()}</b>`,
    })}</span>
      <button data-act="holdgo">${t('Carry on')}</button></div>` : ''}
    ${turnWaiting() ? `<div class="botwait turnwait"><span>${t('{name} throws in {s}s.', { name: esc(s.players[s.current]), s: `<b>${turnWaitLeft()}</b>` })}</span></div>` : ''}
    ${botHolds(s) ? `<div class="botwait"><span>${t('{name} throws in {s}s. Score wrong? Undo it now.', {
      name: esc(s.players[s.current]),
      s: `<b>${botHold?.at === match.log.length ? botHoldLeft() : botHoldSecs()}</b>`,
    })}</span>
      <button data-act="botgo">${t('Throw now')}</button></div>` : ''}
    <div class="actions ${pad && s.winner == null ? 'solo' : ''}">
      <button data-act="undo" ${(warming ? w.log.length : match.log.length) ? '' : 'disabled'}>${t('Undo')}</button>
      ${warming
        ? `<button data-act="miss">${t('Miss')}</button><button class="primary" data-act="warmup-skip">${t('Start match')}</button>`
        : s.winner != null
          ? `<button data-act="home">${t('Menu')}</button>${match.opts?.tournament
            ? `<button class="primary" data-act="tour-back">${t('Back to the tournament')}</button>`
            : match.opts?.career
              ? `<button class="primary" data-act="career-back">${t('Back to Career')}</button>`
              : nextWarmup
                ? `<button class="primary" data-act="warmup-next">${t('Next: {name} ›', { name: esc(t(nextWarmup.short)) })}</button>`
                : `<button class="primary" data-act="rematch">${t('Play again')}</button>`}`
          : pad ? '' : `<button data-act="miss" ${botUp(s) || view.turnOver ? 'disabled' : ''}>${t('Miss')}</button>
             <button class="${view.turnOver ? 'primary ready ' : ''}end" data-act="next" ${botUp(s) ? 'disabled' : ''}>${t('End turn')}</button>`}
    </div>
    ${!simple && !warming && s.winner == null && !pad ? `<div class="quick-acts${game.bust ? '' : ' solo'}">
      <button data-act="noscore" ${botUp(s) || view.turn.length || view.turnOver ? 'disabled' : ''}>${t('No score')}</button>${
      game.bust ? `<button class="bust-btn" data-act="bust" ${botUp(s) || view.turnOver || !game.canBust?.(view) ? 'disabled' : ''}>${t('Bust')}</button>` : ''}
    </div>` : ''}
    ${tools ? `<div class="tools">${tools}</div>` : ''}
    ${!simple && s.winner == null ? `<div class="kbd-hint">${pad
      ? t('Keys: 0–9 type · Enter submit · N no score{bust} · P board · Z undo{voice}', { bust: game.bust ? t(' · B bust') : '', voice: speech.supported() ? t(' · V voice') : '' })
      : t('Keys: M miss · N no score{bust} · Space end turn · Z undo · T TV · P keypad{voice}', { bust: game.bust ? t(' · B bust') : '', voice: speech.supported() ? t(' · V voice') : '' })}</div>` : ''}`;
  // A score that has changed counts down (or up) to its new figure.
  const cards = [...document.querySelectorAll('.side .pcard .big')];
  if (cards.length) {
    const now = cards.map(el => el.textContent.trim());
    cards.forEach((el, i) => {
      const from = same ? seen.bigs[i] : undefined, to = now[i];
      if (still() || from == null || from === to || !/^\d+$/.test(from) || !/^\d+$/.test(to)) return;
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
  if (arcade && stageEl) {
    if (!arcadeMods) {
      loadArcadeMods().then(() => {
        if (screen === 'game' && match && gameById(match.gameId)?.kind === 'arcade') renderGame();
      }).catch(() => {});
    } else {
      const key = `${match.id}:${game.id}`;
      if (arcadeKey !== key) {
        unmountArcade();
        arcadeBoardOpen = null;
        arcadeStage = arcadeMods.createZombiesStage();
        arcadeStage.mount(stageEl);
        arcadeKey = key;
      }
      const lastEv = match.log.at(-1);
      const rtMode = isRealtimeGame(match);
      const newEvents = !grew || shrank ? []
        : lastEv?.t === 'tick' ? (view.advanceEvents ?? [])
        : rtMode ? (view.lastEvents ?? [])
        : !view.turn.length ? [...(view.lastEvents ?? []), ...(view.advanceEvents ?? [])]
        : (view.lastEvents ?? []);
      if (grew && !shrank && sfxOn() && newEvents.length) arcadeMods.playArcadeEvents(() => sfx.context(), newEvents);
      const camActive = usingCamera();
      const openNow = arcadeBoardOpen == null ? !camActive : arcadeBoardOpen;
      gameEl.classList.toggle('arcade-board-open', openNow && s.winner == null);
      syncRtMatch();
      arcadeStage.update(view, {
        match, rt: rtStatus(s), boardOpen: openNow, cameraActive: camActive,
        sfxEnabled: sfxOn(), getAudioCtx: () => sfx.context(), grew, shrank, newEvents,
      });
    }
  }
  Object.assign(seen, { id: match.id, len: match.log.length, turn: view.turn.length, current: view.current, targetKey: targetKey || null });
  gameBoard.ui.showDarts(shown, 5, botFlight && settings.flight !== false && !pad, fresh && !pad);
  gameBoard.ui.showHighlights?.(arcade && s.winner == null ? (game.highlights?.(view) ?? []) : []);
  const target = game.target?.(view) ?? null;
  const coOn = settings.checkouts !== false && settings.checkoutHighlight !== false;
  const coTarget = !target && !botUp(s) ? game.checkoutTarget?.(view, { checkouts: coOn }) ?? null : null;
  let tvCam = tv && !pad && !summary && tvCamOn() ? (game.tvCamera?.(view) ?? (target ? cameraForBed(target) : null)) : null;
  const autoCamKey = tvCam ? tvCam.viewBox.map(n => Math.round(n)).join(',') : '';
  if (!tvCam || view.winner != null || arrive || ((grew || shrank) && !view.turn.length) || autoCamKey !== lastAutoCamKey) tvPanned = false;
  lastAutoCamKey = autoCamKey;
  if (tvPeek && (tvPeek.at !== match.log.length || Date.now() >= tvPeek.until || !tvCam)) {
    tvPeek = null;
    clearTimeout(tvPeekTimer);
  }
  if (fresh && tvCam && view.winner == null) {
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
  }
  const on180 = !pad && !summary && view.winner == null && game.id === 'x01'
    && ((view.turn.length === 2 && view.turn.every(d => d.seg === 20 && d.mult === 3))
      || ((view.turn.length === 0 || view.turnOver) && view.lastVisit?.total === 180));
  const onCheckout = !pad && !summary && view.winner == null && !view.turnOver && CHECKOUT_GAMES.includes(game.id) && !!tvCam?.finishing && !!tvCam?.target;
  if (tv && tvCamOn() && tvPipOn() && connected && cameraCount > 0 && (on180 || onCheckout)) {
    const pipBed = on180 ? { seg: 20, mult: 3 } : tvCam.target;
    const pipTitle = on180 ? (view.lastVisit?.total === 180 ? '180!' : t('On 180 · T20')) : t('Checkout · {tag}', { tag: tvCam.camTag });
    syncTvPip(pipBed, pipTitle);
  } else {
    syncTvPip(null, '');
  }
  const activeView = tvPanned && tvCam ? (gameBoard.ui.viewBox?.() ?? tvCam.viewBox) : (tvCam?.viewBox ?? null);
  gameBoard.ui.showTarget(target ?? coTarget, { zoom: !!target && !tvCam, viewBox: activeView, glideMs: tvPeek ? 260 : tvCam?.finishing ? 520 : 340 });
  refreshStatus();
  fit();
  botSoon();
  syncRtLoop(game, s);
  syncAtmosphere(s);
  publishLive(buildLiveSnapshot(game, view, { flash, tvCam, warming, w, banner }));
  publishTv(match);
}

export function buildLiveSnapshot(game, s, { flash: fl = null, tvCam = null, warming = false, w = null, banner = '' } = {}) {
  const title = game.tvTitle?.(s) ?? t(game.name);
  const inSlots = warming && w ? w.turn : s.turn;
  const turn = inSlots.map(d => ({ label: dartLabel(d), seg: d.seg, mult: d.mult }));
  const visitTotal = game.showTotal === false ? null : inSlots.reduce((t, d) => t + value(d), 0);
  const players = s.players.map((p, i) => {
    const tvRow = game.tv?.(s, i);
    const sum = game.summary(s, i);
    return {
      name: p,
      flag: match?.opts?.career?.proFlag && i === 1 ? match.opts.career.proFlag : flagOf(match?.playerIds?.[i]),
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
    banner: s.winner != null ? (s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] })) : (s.legWon ? t('{unit} to {name}!', { unit: t(s.legWon.set ? 'Set' : 'Leg'), name: s.players[s.legWon.player] }) : ''),
    checkout: co,
    flash: fl ? { text: fl.bust ? t('Bust') : String(fl.text), bust: !!fl.bust } : null,
    updated: Date.now(),
  };
}

// The match clock in the top bar ticks between renders.
setInterval(() => {
  const el = screen === 'game' && match && document.querySelector('.clock');
  if (el) el.textContent = clock(elapsed(match));
}, 1000);
