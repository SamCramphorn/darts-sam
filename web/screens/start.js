// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Starting a game: with two or more playing, who throws first (at random, or by
// throwing for the bull, a screen of its own), and then the new match.
// Who plays is given as a "play": {gameId, ids, opts, tournament?: {id, slot}}. The menu
// passes its own (homePlay); a tournament passes a match of its bracket, and leaves setup alone.

import { teamSetup, doublesOrder, teamModes, teamRule } from '../teams.js';
import { compute, gameById, newMatch } from '../engine.js';
import { buildBoard, bullFar, bullUp } from '../board.js';
import { starterCall } from '../voice.js';
import { createWarmup } from '../routine.js';
import { botLevel, throwAt } from '../bot.js';
import { renderHome, startOpts } from './home.js';
import { BOT_WAIT, gameBoard, renderGame } from './game.js';
import { onMatchStarted, openTournament, playBounced, playStands, tourName } from './tournament.js';
import { getLang, t, tp } from '../i18n.js';
import {
  $app, BOT, botAt, botPlayer, botSeatInfo, botSeatName, bots, cleanSetup, dartsFor, data, esc, fit, isBotId, isBotSeat, levelOf, mark, match, nameOf, players,
  gameEvent, randomOrder, refreshStatus, saveSetup, say, screen, seats, setMatch, setScreen, settings, setup, store
} from '../app.js';

// The menu's game: its players (BOT for the computer, made its level's player at the start), game and options.
export function homePlay() {
  const opts = startOpts();
  if (teamSetup(setup)) {
    opts.teams = [0, 0, 1, 1];
    const modes = teamModes(setup.gameId);
    if (modes.length) opts.teamMode = setup.teamModes?.[setup.gameId] ?? modes[0][0];
    if (opts.teamMode === 'ambrose') {
      opts.golfBest = true;
      opts.balancedAmbrose = !!setup.balancedAmbrose;
    }
    if (setup.teamNames?.some(Boolean)) opts.teamNames = [...setup.teamNames];
  }
  return { gameId: setup.gameId, ids: seats(), opts };
}

// For Play again: same as homePlay(), except Alternate X01 & Cricket switches between the two.
export function rematchPlay() {
  const play = homePlay();
  if (!match?.opts?.alternate || (match.gameId !== 'x01' && match.gameId !== 'cricket')) return play;
  const nextId = match.gameId === 'x01' ? 'cricket' : 'x01';
  const nextGame = gameById(nextId);
  const saved = setup.gameOpts?.[nextId] ?? {};
  const opts = {};
  for (const o of nextGame.options) opts[o.key] = saved[o.key] ?? o.default;
  opts.alternate = true;
  if (play.opts.teams) {
    opts.teams = play.opts.teams;
    if (play.opts.teamNames) opts.teamNames = play.opts.teamNames;
  }
  return { ...play, gameId: nextId, opts };
}

// With two or more playing, Start asks how to settle who throws first: a dart each at
// the bull (see renderBull), or at random. Play again rotates the actual throwing
// order. Change still offers both ways of choosing a new starter.
function playerId(id) {
  const seat = botSeatInfo(id);
  return seat ? botPlayer(seat.level, seat.number) : id === BOT ? botPlayer(botAt().level) : id;
}

function nextOrder(play) {
  const previous = match?.playerIds;
  const sameSeries = match && (match.gameId === play.gameId || (match.opts?.alternate && play.opts?.alternate));
  if (!previous || !sameSeries || previous.length !== play.ids.length ||
      match.online || play.tournament || play.opts.practice || play.opts.career) return null;
  // Map saved bot players back to menu seats before doublesOrder checks partners.
  const seatsById = new Map(play.ids.map(id => [playerId(id), id]));
  if (seatsById.size !== previous.length || !previous.every(id => seatsById.has(id))) return null;
  return [...previous.slice(1), previous[0]].map(id => seatsById.get(id));
}
let firstAsk = null;  // the question, while it is on screen
let firstPlay = null;  // who it is for
export function askFirst(act, play) {
  closeFirst();
  if (act === 'rematch') {
    const order = nextOrder(play);
    if (order) return startMatch(act, play, order);
    if (setup.first) return settleFirst(setup.first, act, play);
  }
  if (act === 'rematch-ask') act = 'rematch';
  firstPlay = play;
  firstAsk = document.body.appendChild(document.createElement('div'));
  firstAsk.className = 'modal firstask';
  firstAsk.dataset.act = act;
  firstAsk.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="firstTitle">
    <h1 id="firstTitle">${t('Who throws first?')}</h1>
    <div class="modal-actions"><button class="${setup.first === 'random' ? '' : 'primary'}" data-first="bull">${t('Closest to bull')}</button>
      <button class="${setup.first === 'random' ? 'primary' : ''}" data-first="random">${t('Random')}</button>
      <button data-first="cancel">${t('Cancel')}</button></div>
    ${play.opts?.teams ? '<p class="muted small">' + esc(teamRule(play.gameId, play.opts.teamMode, play.opts.balancedAmbrose)) + '</p>' : `<p class="muted small"><b>${t('Closest to bull:')}</b> ${t('everyone throws one dart at the bull, taking it out before the next player throws. The nearest throws first and the rest follow, nearest first.')}<br><b>${t('Random:')}</b> ${t('one of you is picked to throw first, and the rest follow in the order they were picked on the menu.')}</p>`}</div>`;
  firstAsk.querySelector('.primary').focus();
}
export function closeFirst() { firstAsk?.remove(); firstAsk = null; firstPlay = null; }
// The question and the bull are screens to sit on, and who they are for can change while
// they are up. A tournament's match may have been decided meanwhile (on another screen,
// say): then it is not this one's to play any more, and it is back to the bracket
// (playBounced, which says why when new players being saved are the reason).
const moved = play => !!play.tournament && !playStands(play);
// And after a sync, players made offline go by the server's numbers (app.js passes [[old, new]]):
// so do the ones the question or the bull is for. Otherwise the game would start without
// them, and a tournament's new bot, under a number no longer its own, would be taken for a
// person: left for someone to throw its dart at the bull, and its match not started at all.
export function playRemapped(remapped) {
  if (!remapped.length) return;
  const renumber = play => ({ ...play, ids: play.ids.map(id => remapped.find(([old]) => old === id)?.[1] ?? id) });
  if (firstPlay) firstPlay = renumber(firstPlay);
  if (!bull) return;
  bull.play = renumber(bull.play);
  bull.ids = bull.play.ids;
  if (screen === 'bull') renderBull();  // (the computer's dart, waiting under the old number, is set going again)
}
document.addEventListener('click', e => {
  const first = e.target.closest('.firstask [data-first]')?.dataset.first;
  if (!first) return;
  const act = firstAsk.dataset.act, play = firstPlay;
  closeFirst();
  if (first === 'cancel') return;
  setup.first = first;
  saveSetup();
  settleFirst(first, act, play);
});
function settleFirst(first, act, play) {
  if (moved(play)) return playBounced(play);
  if (first === 'bull') return openBull(act, play);
  startMatch(act, play, randomOrder(play.ids));
}
document.addEventListener('click', e => {
  if (!e.target.closest('[data-act="rematch-ask"]')) return;
  cleanSetup();
  const play = homePlay();
  // (fewer than two seated on the menu, as for "Play again" in app.js: nothing to ask, and no bull for nobody)
  if (play.ids.length > 1) askFirst('rematch-ask', play);
  else startMatch('rematch', play);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeFirst(); });

// Throwing for the bull: the players throw one dart each, in the order they were picked,
// on the board (tapped, or seen by the cameras) and the game then starts in the order
// that gives (bullUp in board.js has the rules). It has no address of its own: going back
// leaves it, for the menu or the game just finished.
export let bull = null;  // {act: 'start' or 'rematch', play, ids: the players, darts: each dart thrown, timer: the game about to start}
const BULL_PAUSE = 4000;  // ms the result stays up before the game starts by itself
// What a player throwing for the bull is called. In a tournament's match that is the name the tournament
// knows them by: a new bot the server numbered a moment ago is not yet in the app's own lists under that number
// (they catch up when the sync is over), and would be "?" for that moment.
function bullName(id) {
  const t = bull?.play.tournament && data.tournament(bull.play.tournament.id);
  return t ? tourName(t, id) : botSeatName(id) ?? nameOf(id);
}
export function openBull(act, play) {
  bull = { act, play, ids: play.ids, darts: [], timer: 0, botTimer: 0 };
  say(t('Closest to the bull. {name} to throw', { name: bullName(bull.ids[0]) }));
  renderBull();
}
export function closeBull() {
  if (!bull) return;
  clearTimeout(bull.timer);
  clearTimeout(bull.botTimer);
  const { act, play } = bull;
  bull = null;
  if (screen !== 'bull') return;
  if (act === 'rematch' && match) renderGame();
  else if (play.tournament) openTournament(play.tournament.id);
  else renderHome();
}
// Left by Back: no game starts from it.
export function dropBull() { if (bull) { clearTimeout(bull.timer); bull = null; } }
// "Random instead": the game starts at once, in a random order.
export function bullRandom() { const { act, play } = bull; clearTimeout(bull.timer); bull = null; return startMatch(act, play, randomOrder(play.ids)); }
// bot: the dart is the computer's own. While it is the computer's throw, no other dart counts.
export function bullDart(d, bot = false) {
  const now = bullUp(bull.ids, bull.darts);
  if (now.order) return;  // settled: a dart now is not part of it
  if (isBotId(now.next) !== bot) return;
  bull.darts.push(bot ? { ...d, bot } : d);
  const b = bullUp(bull.ids, bull.darts);
  if (b.order) {
    say(t('{name} is closest', { name: bullName(b.order[0]) }));
    bull.timer = setTimeout(bullStart, BULL_PAUSE);
  } else if (b.again && !b.thrown) say(t('Level. {names} throw again. {next} to throw', { names: b.round.map(bullName).join(t(' and ')), next: bullName(b.next) }));
  else say(t('{name} to throw', { name: bullName(b.next) }));
  renderBull();
}
export function bullStart() {
  if (screen !== 'bull' || !bull) return;
  const { act, play, ids, darts } = bull, { order } = bullUp(ids, darts);
  if (!order) return;
  clearTimeout(bull.timer);
  bull = null;
  startMatch(act, play, order);
}
// The computer's dart at the bull, a moment after its turn comes, at that seat's own level.
function bullBot() {
  const mine = bull, next = bullUp(mine.ids, mine.darts).next;
  clearTimeout(mine.botTimer);
  if (!isBotId(next)) return;
  mine.botTimer = setTimeout(() => {
    if (bull === mine && screen === 'bull') bullDart(throwAt({ seg: 25, mult: 2 }, botLevel(levelOf(next)).spread), true);
  }, BOT_WAIT);
}
export const nth = n => (getLang() === 'en'
  ? `${n}${['th', 'st', 'nd', 'rd'][n % 10 < 4 && (n % 100 - n % 10 !== 10) ? n % 10 : 0]}`
  : getLang() === 'de' ? `${n}.` : String(n));
export function renderBull() {
  if (screen !== 'bull' || !document.querySelector('.bullup')) {
    setScreen('bull');
    $app.innerHTML = `<div class="game bullup"><div class="side"></div><div class="boardwrap"><svg id="board"></svg></div></div>`;
    gameBoard.ui = buildBoard(document.getElementById('board'), d => bullDart(d));
  }
  const b = bullUp(bull.ids, bull.darts), name = id => esc(bullName(id));
  const far = d => {
    const f = bullFar(d);
    if (f.kind === 'none') return '–';
    if (f.kind === 'mm') return `${f.mm}<small> mm</small>`;
    return `<span class="word">${{ bull: t('In the bull'), miss: t('Miss'), ring: t('Outer bull') }[f.kind]}</span>`;
  };
  const teams = bull.play.opts?.teams;
  const order = teams && b.order ? doublesOrder(bull.ids, b.order, teams)?.ids : b.order;
  const place = id => {
    const at = (order ?? [...b.round, ...b.tail]).indexOf(id);
    if (!b.order && teams && !b.round.includes(id)) return t('thrown');
    if (b.order || !b.round.includes(id)) return t('throws {nth}', { nth: nth(at + 1) });
    if (id === b.next) return b.again ? t('to throw again') : t('to throw');
    return b.round.indexOf(id) < b.thrown ? t('thrown') : b.again ? t('level: throws again') : '';
  };
  const banner = b.order ? `<div class="banner win">${t('{name} is closest and throws first', { name: name(b.order[0]) })}</div>`
    : `<div class="banner">${b.again && !b.thrown ? t('Level! {names} throw again. ', { names: b.round.map(name).join(t(' and ')) }) : ''}${
      t('{name}: one dart at the bull', { name: name(b.next) })}${bull.darts.length ? t(', once the last dart is out') : ''}</div>`;
  document.querySelector('.side').innerHTML = `
    <div class="top"><button class="ghost" data-act="bull-cancel">${t('‹ Back')}</button><b>${t('Closest to the bull')}</b>
      <span class="spacer"></span><span class="conn brief muted"></span></div>
    <div class="players">${bull.ids.map(id => `<div class="pcard ${b.order?.[0] === id ? 'win' : id === b.next ? 'cur' : ''}">
      <div class="name">${name(id)}</div><div class="big">${far(b.last[id])}</div><div class="small">${place(id)}</div></div>`).join('')}</div>
    ${banner}
    <div class="actions">
      <button data-act="bull-undo" ${bull.darts.length ? '' : 'disabled'}>${t('Undo')}</button>
      <button data-act="bull-random">${t('Random instead')}</button>
      <button class="primary" data-act="bull-start" ${b.order ? '' : 'disabled'}>${t('Start game')}</button>
    </div>`;
  // Each player throws at a clear bull. Compare the final round once play stops.
  gameBoard.ui.showDarts(b.order ? bull.darts.slice(-b.thrown) : []);
  gameBoard.ui.showTarget(null);
  refreshStatus();
  fit();
  bullBot();
}
// A new game with the players in `play`, throwing in `order` (as given, when there is none): from Start on the
// menu, "Play again" at the end of a game (which takes that game's place in the history), or a tournament's match.
export function startMatch(act, play, order) {
  // (the order settled a moment ago, less anyone removed since, on another device say)
  const here = id => id === BOT || isBotSeat(id) || players.some(p => p.id === id) || bots.some(b => b.id === id);
  let seated = (order ?? play.ids).filter(id => play.ids.includes(id) && here(id));
  if (play.opts?.teams) {
    const lineup = doublesOrder(play.ids, seated, play.opts.teams);
    if (!lineup) return renderHome();
    seated = lineup.ids;
    play = { ...play, opts: { ...play.opts, teams: lineup.teams } };
  }
  // A tournament's match is played by both its players or not at all, and only while the
  // bracket still waits for it: back to the bracket.
  if (play.tournament && (seated.length !== play.ids.length || moved(play))) return playBounced(play);
  if (!seated.some(id => !isBotId(id))) return renderHome();
  // The computer takes its seat as the player its level's games are kept under.
  const ids = seated.map(playerId).filter(id => id != null);
  if (ids.length !== seated.length) {
    say(t('Could not create all bot players. Check for conflicting player names and try again.'));
    return renderHome();
  }
  const pickedHuman = play.ids.find(pid => pid !== BOT && !isBotId(pid) && here(pid));
  if (pickedHuman != null) store.set('lastPlayer', pickedHuman);
  const opts = play.tournament ? { ...play.opts, tournament: play.tournament } : play.opts;
  const botLevels = ids.map(levelOf);
  const warmup = settings.warmupDarts && !opts.routine && !opts.practice ? createWarmup(botLevels) : null;
  setMatch({
    ...newMatch(play.gameId, ids.map(nameOf), opts),
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    playerIds: ids, darts: ids.map(dartsFor), board: data.wallBoard(), bots: botLevels, seq: 0,
    ...(warmup ? { warmup } : {}),
  });
  store.set('match', match);
  gameEvent('game_start');
  if (play.tournament) onMatchStarted(match);
  if (warmup) {
    say(t('Warm-up darts. {name} to throw', { name: match.players[warmup.current] }));
  } else {
    const opening = compute(match), aim = gameById(match.gameId).aim?.(opening);  // the first thing to aim at (Random Targets, Around the Clock)
    say(starterCall(opening.players, opening.current, { aim }));
  }
  renderGame();
  mark(act === 'start');
}
