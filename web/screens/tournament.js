// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Tournament screen: setting one up (name, players and bots, the game, how
// long each round's matches are), then the bracket, with the next match to play
// on the board, and when its final is won the winner's screen. Under either, the
// tournaments that are over. The rules of the bracket are in ../tournament.js; this screen only
// decides what to show and when to save. A match of the bracket is an ordinary
// match carrying opts.tournament = {id, slot}: the game screen tells this one when
// it is won, undone or quit (onMatchWon, onMatchUndone, onMatchQuit).

import { compute, gameById } from '../engine.js';
import { LEVELS } from '../bot.js';
import {
  boardSlots, botSlots, clearResult, defaultRounds, dropMatch, forfeit, freeLevel, makeDraw, nextSlot, pastedNames, playedMatch, reconcile,
  remapIds, roundName, seenResults, simulateMatch, startSlot, suggestName
} from '../tournament.js';
import { animate, drawBracket, showSlot, sizeBracket } from './bracket.js';
import { renderLanding } from './landing.js';
import { cupsEnabled, easierStartEnabled, featureOn, onlineFeature, tournamentDeskEnabled } from './home.js';
import { closeLeagues, cupAct, cupView, leagueView, openCups, renderCups, renderLeagues } from '../gated.js';
import { newPlayerRow, roster } from './playerspanel.js';
import { confirmNewGame, quitGame, thrown } from './game.js';
import { askFirst } from './start.js';
import {
  $app, account, bots, botPlayer, data, esc, fit, loadPlayers, mark, match, pageFoot, pageHead, players, redraw, refreshStatus,
  say, screen, setMatch, setScreen, store
} from '../app.js';
import { dateLocale, t as tr, tp } from '../i18n.js';

// What the screen shows. id: the tournament on screen (null: the one going, or a new one to set up).
// setup: the new tournament being set up, kept while the app is open:
//   {name, ids: people's ids, bots: [level], start, out, rounds: [{legs}], draw: the drawn record or null}.
// abandoning: "Abandon tournament" has been pressed once and is asking.
// past: the one on screen is over and was opened from the list of past tournaments: Back is the way out.
// keepDarts: the switch in that question: save what has been thrown in the match going.
// wait: Start, or a match's start, has just been put off because new players are still being saved: the
//   players it was for (see waitNote). null otherwise.
// absent: the slot whose "Not here?" is being asked about, or null.
// paste: with the "new player" box open, a list of names is being put in instead of one: {text, note}, or null.
export const tourView = { id: null, setup: null, abandoning: false, past: false, wait: null, keepDarts: true, paste: null, absent: null };

const MIN = 3, MAX = 16;
const x01 = () => gameById('x01');
const legsOpt = () => x01().options.find(o => o.key === 'legs');

// The tournament going: the newest that is neither finished nor abandoned.
export const currentTournament = () => data.tournaments().find(t => !t.finished && !t.abandoned) ?? null;

// A player of tournament t, by the name they go by now (or the one kept, for someone removed since).
const entrant = (t, id) => t.data.entrants.find(e => e.id === id);
export function tourName(t, id) {
  if (id === 'bye') return tr('bye');
  const p = players.find(p => p.id === id) ?? bots.find(p => p.id === id);
  return p?.name ?? entrant(t, id)?.name ?? '?';
}
const isBotIn = t => id => entrant(t, id)?.bot != null;
// "Sam v Jake": slot i's two players.
export const slotTitle = (t, i) => `${tourName(t, t.data.slots[i].a)} v ${tourName(t, t.data.slots[i].b)}`;
// The next match to play on the board, or null.
export const tourNext = t => nextSlot(t, isBotIn(t));
// Every match that can be played on the board now, in bracket order: the main button
// plays the first, and a tap on any of them in the bracket plays that one instead.
export const tourPlayable = t => (t.finished || t.abandoned ? [] : boardSlots(t, isBotIn(t)));
// The slot of t whose match is being played on this device, if one is and the bracket
// still waits for it (not one decided since on another screen, or of a tournament abandoned).
function slotInPlay(t) {
  const at = match && compute(match).winner == null ? match.opts?.tournament : null;
  return at?.id === t.id && tourPlayable(t).includes(at.slot) ? at.slot : null;
}
// The match the bracket marks, the main button is for and the menu names: the one being played
// here, or else the next to play. null when there is none (and for a tournament over or abandoned).
// One put off ("Play it later") comes after the others, and those put off in the order they were.
const later = [];  // ['tournament id:slot'], while the app is open
const putOff = (t, i) => later.indexOf(`${t.id}:${i}`);
export const tourMarked = t => slotInPlay(t) ?? tourPlayable(t).sort((a, b) => putOff(t, a) - putOff(t, b) || a - b)[0] ?? null;
// Whether a match asked for a while ago (start.js: "Who throws first?" and the bull are
// screens to sit on) is still the bracket's to play: its place still ready, for the same
// two. `play` is what tour-play asked for.
export function playStands(play) {
  const { id, slot } = play.tournament, t = data.tournament(id), s = t?.data.slots[slot];
  return !!s && tourPlayable(t).includes(slot) && [s.a, s.b].every(x => play.ids.includes(x));
}
// What a tap on a match of t's bracket does, by slot, as bracket.js makes buttons of
// them ({label, ...data- attributes for the app's click handling}): a ready match is
// played, and one that was played or simulated opens its scorecard, as a game in the
// stats does. A bye, bot against bot, and a match still waiting for a player have none.
// One match at a time on the board: while one is being played here it is the only ready
// one that is a button, the way back to it, so that a tap can't start another in its
// place. From the tournament's own record, so one that is over or abandoned still opens
// its matches.
export function tourTaps(t) {
  const taps = {}, playing = slotInPlay(t);
  if (playing != null) taps[playing] = { label: tr('Back to {match}', { match: slotTitle(t, playing) }), act: 'resume' };
  else for (const i of tourPlayable(t)) taps[i] = { label: tr('Play {match}', { match: slotTitle(t, i) }), act: 'tour-play', i };
  t.data.slots.forEach((s, i) => {
    const id = playedMatch(t, i);
    if (id != null) taps[i] = { label: tr('{a} {la}, {b} {lb}: see the scorecard', { a: tourName(t, s.a), la: s.legs?.[0] ?? 0, b: tourName(t, s.b), lb: s.legs?.[1] ?? 0 }), sheet: id };
  });
  return taps;
}

// A saved match by id: the one in progress, or one still waiting here to be sent.
const matchById = id => (match?.id === id ? match : store.get('pending', {})[id]?.m ?? null);
const save = t => { data.saveTournament(t); return data.tournament(t.id); };

// A player made on this device (a new bot, a new person) is given a number by the server in the first sync
// after. From that moment the saved lists, and any tournament they are in, go by the new number, but
// the app's own lists go by the old one until that sync is over (app.js, synced). In between, neither
// Start nor a match's start can be trusted with them, and both are put off (start, below; start.js).
// The player of that number, if it is caught in that moment (known to one list and not the other), or null.
function beingNumbered(id) {
  const saved = store.get('players', []).find(p => p.id === id), here = players.find(p => p.id === id) ?? bots.find(p => p.id === id);
  return !saved === !here ? null : saved ?? here;
}
// What the screen's status line says while something is put off for that (tourView.wait), or ''. It is
// worked out again each time the screen is drawn, so it goes when the sync is over: the button is then pressed again.
function waitNote() {
  const who = (tourView.wait ?? []).map(beingNumbered).filter(Boolean);
  if (!who.length) return '';
  return tr(who.every(p => p.bot) ? 'One moment: saving the new bots.' : 'One moment: saving the new players.');
}
// A match of the bracket that start.js was asked for and would not start (the bracket has moved on, or its
// players are being numbered): back to the bracket, which says so when it is the second.
export function playBounced(play) {
  openTournament(play.tournament.id, false, play.ids);
}

// ---------- the game screen tells us ----------
// Each finds the match's tournament and slot, and does nothing if the tournament has
// gone, is over, or has moved on from that slot (changed on another screen, say).
// A finished tournament still hears from its final's own match: its winning dart
// can be undone, and the final won again.
function slotOf(m) {
  const at = m?.opts?.tournament, t = at && data.tournament(at.id);
  if (!t || t.abandoned) return null;
  const s = t.data.slots[at.slot];
  if (!s || ![s.a, s.b].every(id => m.playerIds?.includes(id))) return null;
  if (t.finished && s.match !== m.id) return null;
  return { t, i: at.slot, s };
}
// A match of the bracket has started: the slot knows its match, so its result can be
// found again from the match alone (reconcile).
export function onMatchStarted(m) {
  const at = slotOf(m);
  if (at && at.s.winner == null) { save(startSlot(at.t, at.i, m.id)); data.sync(); }
}
// The winning dart: the result goes into the bracket at once, not when the screen is left.
export function onMatchWon(m) {
  const at = slotOf(m);
  if (!at || at.s.winner != null) return;
  save(reconcile(startSlot(at.t, at.i, m.id), id => (id === m.id ? m : null)));
  data.sync();
}
// The winning dart undone, still on that match's screen: the result is taken back.
export function onMatchUndone(m) {
  const at = slotOf(m);
  if (!at || at.s.match !== m.id) return;
  const t = clearResult(at.t, at.i);
  if (t !== at.t) { save(t); data.sync(); }
}
// Quitting a match of the bracket is giving it up. What the quit question needs to ask
// who: the tournament's name and, for each seat, the player's id and name, whether they
// are a bot (a bot never gives up), and the legs they have won. null if the bracket no
// longer waits for this match (then quitting it is an ordinary quit).
export function quitTerms(m) {
  const at = slotOf(m);
  if (!at || at.s.winner != null || at.s.match !== m.id) return null;
  const legs = compute(m).legs ?? [];
  return {
    name: at.t.name, full: at.t.data.rounds[at.s.round].legs,
    seats: m.playerIds.map((id, k) => ({ id, name: tourName(at.t, id), bot: m.bots?.[k] != null, legs: legs[k] ?? 0 })),
  };
}
// Quit, given up by player `loser`: the other goes through (forfeit). With no one
// named, the match is to be played again. kept: the quit match is saved, so the
// bracket can open its scorecard.
export function onMatchQuit(m, loser = null, kept = false) {
  const at = slotOf(m);
  if (!at || at.s.winner != null || at.s.match !== m.id) return;
  // (`loser` may come as text, from the button)
  loser = [at.s.a, at.s.b].find(id => loser != null && String(id) === String(loser));
  if (loser == null) save(dropMatch(at.t, at.i));
  else {
    const legs = compute(m).legs ?? [], had = [at.s.a, at.s.b].map(id => legs[m.playerIds.indexOf(id)] ?? 0);
    const t = forfeit(at.t, at.i, loser, had);
    if (!kept) t.data.slots[at.i].match = null;
    save(t);
  }
  data.sync();
}

// On opening a tournament: results of saved matches the bracket never heard of.
// (Bot against bot is played out on the bracket, where it can be watched: playOut.)
function catchUp(t) {
  const out = reconcile(t, matchById);
  if (out === t) return t;
  const saved = save(out);
  data.sync();
  return saved;
}
// The matches of t for the bracket to play out by itself: bot against bot, ready, in bracket order.
const tourBotSlots = t => (t.finished || t.abandoned ? [] : botSlots(t, isBotIn(t)));
// Slot i, bot against bot, played out and saved like any match. t: the tournament as it
// is saved at this moment (see playOut).
function simulateSlot(t, i) {
  const s = t.data.slots[i], ids = [s.a, s.b], levels = ids.map(id => entrant(t, id).bot);
  const m = {
    ...simulateMatch(t, i, ids, levels),
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    playerIds: ids, bots: levels, seq: 1, board: data.wallBoard(),
  };
  data.saveMatch(m);
  save(reconcile(startSlot(t, i, m.id), id => (id === m.id ? m : null)));
  data.sync();
}

// ---------- setting one up ----------
const newSetup = () => ({ name: suggestName(new Date()), ids: [], bots: [], start: 501, out: 'double', shotTimer: featureOn('shotClock') ? 0 /* was 30: one device scores for everyone, and darts not entered yet are not late */ : 30, rounds: defaultRounds(0), draw: null });
const cleanTourName = name => String(name).trim().split(/\s+/).join(' ');
const count = st => st.ids.length + st.bots.length;
// Why Draw can't be pressed, or ''.
function notReady(st) {
  if (!cleanTourName(st.name)) return tr('Give the tournament a name.');
  if (count(st) < MIN) return tr('A tournament needs {min} or more players.', { min: MIN });
  if (count(st) > MAX) return tr('{max} players at most.', { max: MAX });
  return '';
}
// Round lengths start again when the number of players changes the number of rounds.
function fitRounds(st) {
  const want = defaultRounds(Math.max(count(st), 2));
  if (st.rounds.length !== want.length) st.rounds = want;
}
// Bot k's − or +: the next level down or up that no other bot has, or null.
function levelStep(levels, k, by) {
  for (let l = levels[k] + by; l >= 1 && l <= LEVELS.length; l += by) if (!levels.includes(l)) return l;
  return null;
}
// A bracket of `n` rounds, for naming rounds before there is one.
const shape = n => ({ data: { slots: { length: 2 ** n - 1 } } });
const sizeOf = n => 2 ** Math.max(1, Math.ceil(Math.log2(n)));

// The draw with the numbers its players go by now: a bot made at Draw may since have
// been numbered by the server (it is found again by its level). null if one of its people
// or bots has gone since (removed on another screen, say): the draw is out of date.
function currentDraw(d) {
  if (!d) return null;
  let out = d;
  for (const e of d.data.entrants) {
    const id = e.bot != null ? bots.find(b => b.bot === e.bot)?.id : players.find(p => p.id === e.id)?.id;
    if (id == null) return null;
    if (id !== e.id) out = remapIds(out, e.id, id);
  }
  return out;
}
// People who have gone since they were picked are dropped, and the draw with them.
function freshen(st) {
  st.ids = st.ids.filter(id => players.some(p => p.id === id));
  st.draw = currentDraw(st.draw);
}
// After a sync, players made offline go by the server's numbers (app.js passes [[old, new]]). The app's own lists
// have just caught up with them, so whatever was put off for that can go ahead: the screen stops saying
// "One moment" (waitNote). It is drawn again here, since the app does not do it for a bot's number alone.
export function tourRemapped(remapped) {
  const st = tourView.setup;
  for (const [old, id] of st ? remapped : []) {
    st.ids = st.ids.map(x => (x === old ? id : x));
    if (st.draw) st.draw = remapIds(st.draw, old, id);
  }
  if (tourView.wait && screen === 'tournament' && !waitNote()) redraw(renderTournament);
}

function setupHtml(st) {
  freshen(st);
  fitRounds(st);
  const n = count(st), why = notReady(st), byes = n >= MIN && n <= MAX ? sizeOf(n) - n : 0;
  const full = st.bots.length >= LEVELS.length || n >= MAX;
  const desk = tournamentDeskEnabled(), adding = roster.adding || !players.length;
  const botAdd = `<button class="chip ghost" data-act="tour-bot" ${full ? 'disabled' : ''}>${tr('+ Bot')}</button>`;
  // The Play screen's picker (screens/home.js): a chip for each player, "+ Add a player" and the box it opens.
  // (tournamentDesk off, as released before: every player has a chip, picked or not, "+ New" is the last and its box is under them.)
  const chips = !desk ? players.map(p => `<button class="chip ${st.ids.includes(p.id) ? 'on' : ''}" data-act="tour-pick" data-id="${p.id}" aria-pressed="${st.ids.includes(p.id)}">${esc(p.name)}</button>`)
    .concat(botAdd, adding ? [] : `<button class="chip ghost" data-act="tour-newplayer">${tr('+ New')}</button>`).join('')
    : (adding ? [] : [`<button class="chip ghost" data-act="tour-newplayer">${tr('+ Add a player')}</button>`]).concat(botAdd)
    .concat(players.filter(p => !st.ids.includes(p.id)).map(p => `<button class="chip" data-act="tour-pick" data-id="${p.id}">${esc(p.name)}</button>`)).join('');
  const stepTo = (k, d) => levelStep(st.bots, k, d);
  // Under them the ones picked, each named once: a person is a chip that takes them out again, a bot a row with its level.
  // (Off: a row for each.)
  const drop = (name, attr) => `<button class="tour-drop" ${attr} aria-label="${esc(tr('Remove {name}', { name }))}">×</button>`;
  const people = st.ids.map(id => players.find(p => p.id === id))
    .map(p => !desk ? `<li><span>${esc(p.name)}</span>${drop(p.name, `data-act="tour-pick" data-id="${p.id}"`)}</li>`
      : `<button class="chip on" data-act="tour-pick" data-id="${p.id}" aria-label="${esc(tr('Remove {name}', { name: p.name }))}">${esc(p.name)} <span aria-hidden="true">×</span></button>`).join('');
  const robots = st.bots.map((level, k) => `<li><span>${tr('Bot {level}', { level })}</span><div class="choices stepper">
      <button data-act="tour-botlevel" data-i="${k}" data-by="-1" aria-label="${esc(`${tr('Bot {level}', { level })}: ${tr('Easier')}`)}" ${stepTo(k, -1) == null ? 'disabled' : ''}>−</button>
      <b>${level}</b><button data-act="tour-botlevel" data-i="${k}" data-by="1" aria-label="${esc(`${tr('Bot {level}', { level })}: ${tr('Harder')}`)}" ${stepTo(k, 1) == null ? 'disabled' : ''}>+</button></div>${
      drop(tr('Bot {level}', { level }), `data-act="tour-botdrop" data-i="${k}"`)}</li>`).join('');
  const choices = (key, list) => `<div class="choices">${list.map(([v, label]) =>
    `<button class="${st[key] === v ? 'on' : ''}" aria-pressed="${st[key] === v}" data-act="tour-opt" data-field="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;
  const lo = legsOpt();
  const legsOf = (r, k, word) => `aria-label="${esc(`${roundName(shape(st.rounds.length), k)}, ${tp(r.legs, '{n} leg', '{n} legs')}: ${tr(word)}`)}"`;
  const rounds = st.rounds.map((r, k) => `<div class="opt"><span>${roundName(shape(st.rounds.length), k)}</span><div class="choices stepper">
      <button data-act="tour-legs" data-i="${k}" data-by="-1" ${legsOf(r, k, 'Fewer')} ${r.legs <= lo.min ? 'disabled' : ''}>−</button>
      <b>${r.legs}</b><button data-act="tour-legs" data-i="${k}" data-by="1" ${legsOf(r, k, 'More')} ${r.legs >= lo.max ? 'disabled' : ''}>+</button></div></div>`).join('');
  return `<h1 class="sub">${tr('New tournament')}</h1>
    <div class="opt"><span aria-hidden="true">${tr('Name')}</span><input type="text" id="tour-name" aria-label="${esc(tr('Name'))}" maxlength="40" value="${esc(st.name)}"></div>
    <div class="opt tour-who"><span>${tr('Players')}</span><div class="tour-players">${desk && adding ? addingHtml() : ''}<div class="row">${chips}</div>
      ${!desk && adding ? newPlayerRow() : ''}${desk && people ? `<div class="row tour-in">${people}</div>` : ''}
      ${robots || !desk && people ? `<ul class="tour-picked">${desk ? '' : people}${robots}</ul>` : ''}</div></div>
    <p class="muted small">${tp(n, '{n} player', '{n} players')}${byes ? `: ${tp(byes, '{n} bye in the first round', '{n} byes in the first round')}` : ''}.
      ${!desk || st.bots.length > 1 ? tr('Two bots drawn against each other play their match out by themselves.') : ''}</p>
    <h3 class="group">${tr('Game')}</h3>
    <div class="opt"><span>${tr('Start')}</span>${choices('start', x01().options.find(o => o.key === 'start').choices)}</div>
    <div class="opt"><span>${tr('Out')}</span>${choices('out', [['double', tr('Double out')], ['straight', tr('Straight out')]])}</div>
    <div class="opt"><span>${tr('Shot clock')}</span>${choices('shotTimer', [[0, tr('Off')], [20, '20s'], [30, '30s'], [45, '45s'], [60, '60s']])}</div>
    <h3 class="group">${tr('Matches: first to how many legs')}</h3>
    ${rounds}
    ${why ? `<p class="muted small tour-why">${esc(why)}</p>` : ''}
    ${st.draw && !why ? bracketHtml() : ''}
    <div class="row tour-buttons"><button class="${st.draw ? '' : 'primary'}" data-act="tour-draw" ${why ? 'disabled' : ''}>${tr(st.draw ? 'Redraw' : 'Draw')}</button>
      ${st.draw && !why ? `<button class="primary" data-act="tour-start">${tr('Start tournament')}</button>` : ''}${statusHtml()}</div>`;
}

// The box for more players: one name at a time (playerspanel.js), or the club's sign-up sheet, a name to a line.
function addingHtml() {
  const p = tourView.paste;
  if (!p) return `${newPlayerRow()}<button class="link tour-pasteopen" data-act="tour-paste">${tr('Paste a list')}</button>`;
  return `<div class="newplayer-box"><textarea id="tour-paste" rows="6" placeholder="${esc(tr('One name on each line'))}" aria-label="${esc(tr('Names, one on each line'))}" ${p.note ? 'aria-invalid="true" aria-describedby="tour-paste-error"' : ''}>${esc(p.text)}</textarea>
    ${p.note ? `<p class="warn" id="tour-paste-error" role="alert">${esc(p.note)}</p>` : ''}
    <div class="row"><button data-act="tour-paste-add">${tr('Add these players')}</button>
      <button class="link" data-act="tour-newplayer">${tr('One name at a time')}</button></div></div>`;
}
// The list put in: whoever is known already is picked, the rest are made and picked. What can't be stays in the box.
function addPasted() {
  const st = tourView.setup, left = [];
  let note = '';
  for (const name of pastedNames($app.querySelector('#tour-paste')?.value)) {
    const known = players.find(p => p.name.toLowerCase() === name.toLowerCase());
    if (known && st.ids.includes(known.id)) continue;
    try {
      if (count(st) >= MAX) throw new Error(tr('{max} players at most.', { max: MAX }));
      if (name.length > 16) throw new Error(tr('A name can have up to 16 letters.'));
      const p = known ?? data.addPlayer(name);
      loadPlayers();
      st.ids = [...st.ids, p.id];
    } catch (e) { left.push(name); note ||= e.message; }
  }
  roster.adding = !!left.length;
  tourView.paste = left.length ? { text: left.join('\n'), note } : null;
  data.sync();
  changed();
  if (left.length) $app.querySelector('#tour-paste')?.focus?.();
}

// The "new player" box on this screen (playerspanel.js): someone added in it is picked, while there is room.
const tournamentBox = {
  draw: () => renderTournament(),
  added(id) {
    const st = tourView.setup;
    if (count(st) < MAX) st.ids = [...st.ids, id];
    roster.adding = easierStartEnabled() && count(st) < MAX;  // (the box stays, for the next name)
    st.draw = null;
    tourView.wait = null;
  },
};
// Anything changed after the draw makes it out of date.
function changed() { tourView.setup.draw = null; tourView.wait = null; renderTournament(); }
function draw() {
  const st = tourView.setup;
  tourView.wait = null;
  if (notReady(st)) return renderTournament();
  const people = st.ids.map(id => ({ id, name: players.find(p => p.id === id).name }));
  const robots = st.bots.map(level => {
    const id = botPlayer(level);
    return { id, name: bots.find(b => b.id === id)?.name ?? `Bot ${level}`, bot: level };
  }).filter(e => e.id != null);
  st.draw = makeDraw({
    id: st.draw?.id ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    name: cleanTourName(st.name), entrants: [...people, ...robots],
    opts: { start: st.start, out: st.out, shotTimer: st.shotTimer }, rounds: st.rounds.map(r => ({ ...r })),
  });
  shown.reveal = true;  // the draw is under the form: it and Start are brought into view
  renderTournament();
}
function start() {
  const st = tourView.setup;
  if (st) freshen(st);
  if (!st?.draw || notReady(st)) return renderTournament();
  // Someone in the draw the server numbered a moment ago, in a sync still running: the saved
  // lists go by the new number, this screen by the old one until the sync is over (app.js,
  // synced; tourRemapped). Started now, the old number would be saved, which nobody has any
  // more. Not yet: the screen says so (waitNote), and Start is there to press again.
  const saved = store.get('players', []);
  if (!st.draw.data.entrants.every(e => saved.some(p => p.id === e.id))) {
    tourView.wait = st.draw.data.entrants.map(e => e.id);
    return renderTournament();
  }
  tourView.wait = null;
  const t = { ...st.draw, name: cleanTourName(st.name), created: Date.now() };
  save(t);
  setSeen(t.id, []);
  data.sync();
  tourView.id = t.id;
  tourView.setup = null;
  renderTournament();
}

// ---------- the bracket ----------
// Drawn by bracket.js into this, once the screen is up (mountBracket).
const bracketHtml = () => `<div class="bracket"><svg role="group" aria-label="${esc(tr('The tournament draw'))}"></svg></div>`;
// The screen's status line: what the bracket is doing by itself ("Simulating Bot 5 v Bot 9…", playOut), or
// why a button did nothing just now (waitNote). Empty, it takes no room.
const statusHtml = () => `<span class="tour-status" aria-live="polite">${esc(waitNote())}</span>`;

// Results already shown moving on, on this device: {[tournament id]: [slot index]}.
const seenOf = id => store.get('tourSeen', {})[id];
function setSeen(id, slots) {
  const all = store.get('tourSeen', {}), kept = {};
  for (const t of data.tournaments()) if (all[t.id]) kept[t.id] = all[t.id];
  store.set('tourSeen', { ...kept, [id]: slots });
}
// Results still to be shown moving on, in bracket order (seenResults has the rules). A
// tournament first opened on this device has none, however far it has got: only what is
// decided after that is shown. (The device it is started on begins with an empty list.)
function unseen(t) {
  if (t.abandoned) return [];
  const was = seenOf(t.id), now = seenResults(t, was);
  if (now.seen.length !== was?.length) setSeen(t.id, now.seen);  // (a result taken back is to be shown again)
  return now.unseen;
}

// The final's place in the bracket, and whether its result has been shown moving into the
// Winner's box on this device: only then is the winner's screen up (goingHtml, playOut).
const finalOf = t => t.data.slots.length - 1;
const finalSeen = t => !seenResults(t, seenOf(t.id)).unseen.includes(finalOf(t));

// A tournament whose ending this device still has to show: the newest that was won, if this device had
// it open while it was going and has not shown its final's result moving on. That is the one won here
// and left by "Menu", not "Back to the tournament". Only the newest: an older one's ending is old news.
// null where it has been shown, and where it was never open while it was going: a device that keeps no
// list for a tournament has seen all of it (seenResults), its final too.
function endToShow() {
  const t = data.tournaments().find(t => t.finished && !t.abandoned);
  return t && !finalSeen(t) ? t : null;
}

const wait = (ms, skip) => new Promise(done => {
  const end = Date.now() + ms, tick = () => (skip() || Date.now() >= end ? done() : setTimeout(tick, 50));
  tick();
});
// The bracket on screen. drawn: which drawing is the latest. watch: what resizes it.
// run: results being shown moving on (playOut), null with the bracket at rest;
// its skip is set by a tap on the bracket, to go straight to the end. quiet: until when
// (ms) the bracket takes no tap on a match, after a run that was skipped.
const bracketView = { drawn: 0, watch: null, run: null, quiet: 0 };
const QUIET = 400;  // ms: a tap that skips is often the first of two
// The match of t to have in sight where the bracket is wider than its box (a phone): the
// one marked, or once it is won the final, with the Winner's box beside it. `next`: the one marked.
const inSight = (t, next) => next ?? (t.finished ? finalOf(t) : null);
// Tournament t's bracket as it stands, nothing moving: the match to play marked, and
// (unless taps is false) its matches there to be tapped. Gives back the slot to have in sight.
function drawAtRest(svg, t, taps = true) {
  const next = tourMarked(t);
  drawBracket(svg, t, { next, playing: slotInPlay(t) != null, taps: taps ? tourTaps(t) : {}, nameOf: id => tourName(t, id) });
  return inSight(t, next);
}
// The bracket on the screen just drawn: the draw being set up, or tournament t, with
// its results not yet seen here moving on one by one (playOut).
function mountBracket(t) {
  const view = bracketView;
  view.watch?.disconnect();
  view.watch = view.run = null;
  const me = ++view.drawn, box = $app.querySelector('.bracket'), svg = box?.querySelector('svg');
  if (!svg) return;
  const fill = box.closest('.going') != null, nameOf = id => tourName(t, id);
  const live = () => me === view.drawn && svg.isConnected;
  const hidden = fill ? unseen(t) : [];
  const next = fill ? tourMarked(t) : null;
  drawBracket(svg, t, { hide: new Set(hidden), next: hidden.length ? null : next, playing: fill && slotInPlay(t) != null, nameOf });
  const roomy = tournamentDeskEnabled();
  sizeBracket(box, svg, { fill, roomy });
  showSlot(box, svg, t, hidden[0] ?? (fill ? inSight(t, next) : null));
  // Where it is wider than the screen (a phone) whole rounds show, so nothing looks cut off: a line says there is more.
  const swipe = $app.querySelector('.tour-swipe');
  const more = () => {
    if (!swipe) return;
    swipe.hidden = box.scrollWidth <= box.clientWidth + 8;
    swipe.classList.toggle('seen', box.scrollLeft + box.clientWidth >= box.scrollWidth - 8);
  };
  more();
  if (swipe) box.addEventListener('scroll', more, { passive: true });
  view.watch = new ResizeObserver(() => { sizeBracket(box, svg, { fill, roomy }); more(); });
  view.watch.observe(box);
  // A long name is cut to fit as it measures, and until the theme's lettering has arrived
  // that is in a stand-in face: drawn again once it has, unless a result is moving on
  // (which is drawn again when it gets there anyway). As it is by then, not as it was (t).
  if (document.fonts?.status === 'loading') {
    document.fonts.ready.then(() => {
      if (!live() || view.run) return;
      const now = fill ? data.tournament(t.id) : tourView.setup?.draw;
      if (!now) return;
      if (fill) drawAtRest(svg, now); else drawBracket(svg, now, { nameOf: id => tourName(now, id) });
    });
  }
  if (fill) playOut(t.id, box, svg, live);
}
// Shows each result not yet seen moving on, in bracket order; plays out any bot
// against bot ("Simulating Bot 5 v Bot 9…", then its result moves on); then draws
// the bracket as it stands. When one of those results is the final's, the winner's
// screen comes up after it, and score calling says who won: once, here, since the
// device has then seen it (a redraw, a reload or another day finds nothing left to show).
// Until then a tap anywhere on the bracket skips to the end
// (the box's own data-act, tour-skip) and does nothing else: its matches are not drawn
// as buttons until it is at rest, nor for a moment after a tap that skipped (QUIET), so
// that the second tap of two does not land on a match. Stops if the screen is drawn
// again (live() false).
// The tournament is read again after every wait, and never used from before one: it
// can change while this waits. The sync that Start sets going gives its new bots the
// server's numbers while "Simulating…" is up (sync.js, remap), and a copy from before that,
// saved back with a result, would put back numbers that no player has any more.
async function playOut(id, box, svg, live) {
  const view = bracketView, run = view.run = { skip: false }, skip = () => run.skip;
  const now = () => (live() ? data.tournament(id) : null);
  let simulated = false, won = false, t;
  box.dataset.act = 'tour-skip';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const status = $app.querySelector('.tour-status');
  for (;;) {
    t = now();
    if (!t) return;
    const nameOf = x => tourName(t, x), hidden = unseen(t);
    if (hidden.length) {
      drawBracket(svg, t, { hide: new Set(hidden), next: null, nameOf });
      showSlot(box, svg, t, hidden[0]);
      await animate(svg, t, hidden[0], { nameOf, reduced, skip });
      if (!live()) return;
      setSeen(id, [...(seenOf(id) ?? []), hidden[0]]);
      won ||= hidden[0] === finalOf(t);
      continue;
    }
    const bb = tourBotSlots(t)[0];
    if (bb == null) break;
    status.textContent = tr('Simulating {match}…', { match: slotTitle(t, bb) });
    await wait(reduced ? 0 : 700, skip);
    t = now();
    if (!t) return;
    status.textContent = waitNote();
    // (only if it is still theirs to play: not decided meanwhile, on another screen say)
    if (tourBotSlots(t).includes(bb)) { simulateSlot(t, bb); simulated = true; }
  }
  if (run.skip) view.quiet = Date.now() + QUIET;
  if (won && t.finished) say(tr('{name} wins {tournament}', { name: tourName(t, t.winner), tournament: t.name }));
  // what the bots decided can change the next match, and so the buttons; and the final,
  // now shown, brings up the winner's screen
  if (simulated || won) return renderTournament();
  if (view.quiet > Date.now()) {
    showSlot(box, svg, t, drawAtRest(svg, t, false));
    await wait(view.quiet - Date.now(), () => false);
    t = now();
    if (!t) return;
  }
  view.run = null;
  delete box.dataset.act;
  showSlot(box, svg, t, drawAtRest(svg, t));
}
// The tournament's own match still open on this device (one not yet won), or null.
const openMatchOf = t => (match && match.opts?.tournament?.id === t.id && compute(match).winner == null ? match : null);
const optsLine = t => `${t.data.opts.start} · ${tr(t.data.opts.out === 'straight' ? 'straight out' : 'double out')}${t.data.opts.shotTimer ? ` · ${t.data.opts.shotTimer}s` : ''}`;

// The winner's screen is the finished tournament's own, headed with who won it: their name,
// "wins Christmas 2026", and the final's score (its two players in the bracket's order).
function winnerHtml(t) {
  const s = t.data.slots[finalOf(t)], name = id => esc(tourName(t, id));
  return `<h1 class="tour-champ">${name(t.winner)}</h1><p class="tour-wins">${tr('wins {tournament}', { tournament: esc(t.name) })}</p>
    ${s.legs ? `<p class="muted tour-final">${tr('Final: {a} {la} – {lb} {b}', { a: name(s.a), la: s.legs[0], lb: s.legs[1], b: name(s.b) })}</p>` : ''}`;
}

// "Not here?" pressed: who is missing from the next match. The other one goes through (a bot is always here), or
// it waits while the others are played.
const canWait = t => tourPlayable(t).length > 1;
function absentHtml(t) {
  const s = t.data.slots[tourView.absent];
  const lines = [[s.a, s.b], [s.b, s.a]].filter(([id]) => !isBotIn(t)(id)).map(([id, other]) =>
    `<button data-act="tour-absent-yes" data-id="${id}">${tr('{name} is not here: {other} goes through', { name: esc(tourName(t, id)), other: esc(tourName(t, other)) })}</button>`);
  return `<div class="modal absentask"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="absentTitle">
    <h2 id="absentTitle">${tr('Who is missing?')}</h2>
    <div class="modal-actions">${lines.join('')}
      ${canWait(t) ? `<button data-act="tour-absent-later">${tr('Play it later')}</button>` : ''}
      <button class="primary" data-esc data-act="tour-absent-no">${tr('Cancel')}</button></div></div></div>`;
}

// "Abandon tournament" pressed: are they sure? Over the screen, outside .page.
function abandonHtml(t) {
  return `<div class="modal abandonask"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="abandonTitle">
    <p id="abandonTitle">${tr('Abandon {name}? The matches already played stay in the stats.', { name: esc(t.name) })}</p>
    ${openMatchOf(t) && thrown(match) ? `<button class="switchtick abandon-save" role="switch" aria-checked="${tourView.keepDarts}" data-act="tour-abandon-save"><span>${tr('Save your results?')}</span><i class="switch"></i></button>
      <p class="muted small">${tr('Saved, the darts thrown in this game count in your stats. Unticked, the game is thrown away, darts and all.')}</p>` : ''}
    <div class="modal-actions"><button class="primary" data-esc data-act="tour-abandon-no">${tr('Keep playing')}</button>
      <button class="danger" data-act="tour-abandon-yes">${tr('Abandon tournament')}</button></div></div></div>`;
}

// listed: the list of past tournaments is under this one's screen.
function goingHtml(t, listed) {
  // The main button: back to the match being played here, whichever it is, or else the next one to play.
  const playing = slotInPlay(t) != null, next = tourMarked(t);
  // Under one that is over, the way on. Opened from the list of past ones, that is Back. Otherwise
  // a new one (or, come back to through the history while another is going, that one).
  const going = currentTournament();
  const away = `<div class="row tour-buttons">${tourView.past ? `<button class="primary" data-act="up">${tr('Back')}</button>`
    : going ? `<button class="primary" data-act="tour-current">${tr('Back to {name}', { name: esc(going.name) })}</button>`
    : `<button class="primary" data-act="tour-new">${tr('New tournament')}</button>`}<button data-act="home">${tr('Menu')}</button></div>`;
  // Its name and its game on one line; while there is something to say (statusHtml) that is said in the game's place.
  const desk = tournamentDeskEnabled(), abandon = tr('Abandon tournament');
  let head = `<h1 class="sub">${esc(t.name)}</h1><p class="tour-meta"><span class="muted tour-opts">${optsLine(t)}</span>${statusHtml()}${
    // (up here, and not beside the button that plays the next match)
    !desk || t.finished || t.abandoned ? '' : ` <button class="link tour-quit" data-act="tour-abandon">${abandon}</button>`}</p>`;
  let buttons = '', won = false;
  // Won, but the final's result is still to be shown moving on: who won is not said before it has (playOut).
  if (t.finished && !finalSeen(t)) buttons = '';
  else if (t.finished) { head = `${winnerHtml(t)}${statusHtml()}`; buttons = away; won = true; }
  else if (t.abandoned) buttons = `<p class="muted">${tr('Abandoned.')}</p>${away}`;
  else buttons = `<div class="row tour-buttons">
      ${next == null ? '' : playing ? `<button class="primary" data-act="resume">${tr('Back to {match}', { match: esc(slotTitle(t, next)) })}</button>`
        : `<button class="primary" data-act="tour-play" data-i="${next}">${tr('Play {match}', { match: esc(slotTitle(t, next)) })}</button>
          ${desk ? `<button data-act="tour-absent" data-i="${next}">${tr('Not here?')}</button>` : ''}`}${
        desk ? '' : `<span class="spacer"></span><button data-act="tour-abandon">${abandon}</button>`}</div>`;
  // The heading, then what can be pressed, then the bracket: on a wide screen the first two are one line over
  // the bracket, which has the rest of the screen; on a phone the buttons go under it (style.css, .tour-bar).
  // On that line too, where it is one, the way to the list of past ones: a phone shows the list's heading at
  // the foot of the screen instead, and a wide screen gives those lines to the bracket.
  const toPast = listed ? `<button class="link tour-pastlink" data-act="tour-past">${tr('Past tournaments')}</button>` : '';
  const toOnline = cupsEnabled() ? `<button class="link" data-act="tour-cups">${tr('Online tournaments')}</button>` : '';
  return `<div class="tour-bar"><div class="tour-head ${won ? 'won' : ''}">${head}</div>${toOnline}${toPast}<div class="tour-foot">${buttons}</div></div>
    ${bracketHtml()}${desk ? `<p class="tour-swipe muted small" hidden>${tr('Swipe for later rounds')} ›</p>` : ''}`;
}

// ---------- past tournaments ----------
// The day one was played, as the stats write a day: "24 Dec 26".
const dayOf = ts => new Date(ts).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: '2-digit' });
// Under the screen, the tournaments that are over, newest first, a line each: its name, the
// day, and who won it or "abandoned". A line opens that tournament's bracket. `on`: the one
// on screen, which is not in its own list. Nothing at all when there are none.
function pastHtml(on) {
  const past = data.tournaments().filter(t => (t.finished || t.abandoned) && t.id !== on?.id);
  if (!past.length) return '';
  return `<h3 class="group tour-pasthead">${tr('Past tournaments')}</h3><div class="tour-past">${past.map(t => {
    const day = dayOf(t.finished || t.created), winner = t.finished ? tourName(t, t.winner) : null;
    return `<button class="tourline" data-act="tour-open" data-id="${esc(t.id)}" aria-label="${esc(`${t.name}, ${day}, ${winner ? tr('won by {name}', { name: winner }) : tr('abandoned')}: ${tr('see the bracket')}`)}">
      <b>${esc(t.name)}</b><span class="nb">${day}</span><span>${winner ? esc(winner) : tr('abandoned')}</span></button>`;
  }).join('')}</div>`;
}

// ---------- the screen ----------
// What the screen was last drawn for ('setup', or a tournament's id), to know whether it is being drawn again
// or is another screen now. reveal: a draw has just been made, and is to be brought into view.
const shown = { key: null, reveal: false };
export function renderTournament() {
  if (account.locked) return renderLanding();
  if (cupView.on && renderCups()) return;  // the online ones (onlinetour.js)
  if (leagueView.on && renderLeagues()) return;
  setScreen('tournament');
  // (registered here, not as this file loads: it and playerspanel.js import each other by way of the app)
  roster.tournament = tournamentBox;
  let t = tourView.id ? data.tournament(tourView.id) : currentTournament();
  if (t && !t.finished && !t.abandoned) t = catchUp(t);
  // A match that is over has been looked at for the last time: its result stands. (Let go of only after
  // the catching up: once it has been sent, the won game still on this device is the only copy here.)
  if (match && compute(match).winner != null) {
    if (store.get('match', null)?.id === match.id) store.set('match', null);  // (not another window's)
    setMatch(null);
  }
  if (!t) tourView.setup ??= newSetup();
  tourView.id = t?.id ?? null;
  const over = !!t && (!!t.finished || !!t.abandoned);
  if (!t || over) tourView.abandoning = false;
  // (that match has been started or settled meanwhile, on another screen say: nothing left to ask)
  if (tourView.absent != null && (!t || over || slotInPlay(t) != null || !tourPlayable(t).includes(tourView.absent))) tourView.absent = null;
  tourView.past &&= over;
  // One opened from the list is looked up, not watched: whatever of it was never shown moving on
  // here is not shown now, and its win is not called.
  if (tourView.past && seenResults(t, seenOf(t.id)).unseen.length) setSeen(t.id, seenResults(t).seen);
  // The list of past ones is under the screen it is opened from, not under one opened from it. Under
  // a bracket (which fills the screen) only its heading shows until the screen is scrolled (.peek).
  const past = tourView.past ? '' : pastHtml(t);
  if (tourView.wait && !waitNote()) tourView.wait = null;  // (whatever was waiting to be saved has been)
  // A tap, or a sync, draws the screen again: it stays where it was scrolled to (down the form, or at the
  // list of past ones), as the menu does. Another tournament, or the form after one, starts at its top.
  const key = t ? t.id : 'setup', was = shown.key === key ? $app.querySelector('.tour-body')?.scrollTop ?? 0 : 0;
  shown.key = key;
  $app.innerHTML = `<div class="page tourpage ${t ? 'wide' : ''}">
    ${pageHead('tournament')}
    <div class="tour-body fill ${t ? 'going' : ''}">${!t && cupsEnabled() ? `<button class="tourline" data-act="tour-cups">${tr('Online tournaments')}</button>` : ''}${!t && onlineFeature('onlineLeagues') ? `<button class="tourline" data-act="league-list">${tr('Online leagues')}</button>` : ''}${t ? `<div class="tour-main ${past ? 'peek' : ''}">${goingHtml(t, !!past)}</div>` : setupHtml(tourView.setup)}${past}</div>
    ${pageFoot('tournament')}
  </div>${t && tourView.abandoning ? abandonHtml(t) : t && tourView.absent != null ? absentHtml(t) : ''}`;
  mountBracket(t ?? tourView.setup.draw);
  refreshStatus();
  fit();
  // (once everything has its size: the bracket is part of what scrolls, and on a phone the line saying how the
  // board is linked, which refreshStatus writes under the app's name, takes its height from the screen's)
  const body = $app.querySelector('.tour-body');
  if (body && was) body.scrollTop = was;
  // A draw just made is under the form, with Redraw and Start under it: scrolled to, so far as it has to be.
  if (shown.reveal && !t) $app.querySelector('.tour-buttons')?.scrollIntoView?.({ block: 'nearest' });
  shown.reveal = false;
  if (t && tourView.abandoning) $app.querySelector('.abandonask [data-esc]')?.focus?.();
  else if (t && tourView.absent != null) $app.querySelector('.absentask [data-esc]')?.focus?.();
}
// The way in: tournament `id` (from one of its matches), or from the menu (no id) the
// tournament going, or setting up a new one. past: `id` is one that is over, opened
// from the list of past tournaments (or come back to, having been). wait: the players of
// a match that was not started just now, for the screen to say why if it knows (playBounced).
// From the menu with none going, one whose ending is still to be shown here comes before a new
// one (endToShow): its final's result moves into the Winner's box, the winner's screen comes up
// and the win is called, as "Back to the tournament" would have had it (playOut). Once: after
// that it is a past tournament like any other.
export function openTournament(id = null, past = false, wait = null) {
  cupView.on = false;
  closeLeagues();
  tourView.past = past && id != null;
  tourView.id = id ?? (currentTournament() ? null : endToShow()?.id ?? null);
  tourView.abandoning = false;
  tourView.absent = null;
  tourView.wait = wait;
  renderTournament();
}

// The screen's buttons (app.js passes on every data-act that starts "tour-").
export function tourAct(act, d) {
  const st = tourView.setup, t = tourView.id && data.tournament(tourView.id);
  if (act.startsWith('tour-cup-') && act !== 'tour-cup-local') return cupAct(act, d);
  switch (act) {
    case 'tour-cups': openCups(); return mark(true);
    case 'tour-cup-local': openTournament(); return mark();
    case 'tour-pick': {
      const id = +d.id;
      st.ids = st.ids.includes(id) ? st.ids.filter(x => x !== id) : [...st.ids, id];
      return changed();
    }
    case 'tour-paste':
      roster.adding = true;
      tourView.paste = { text: '', note: '' };
      renderTournament();
      return $app.querySelector('#tour-paste')?.focus?.();
    case 'tour-paste-add': return addPasted();
    case 'tour-newplayer':
      roster.adding = true;
      tourView.paste = null;
      roster.formError = '';
      renderTournament();
      return $app.querySelector('#newplayer')?.focus?.();
    case 'tour-bot': {
      const level = freeLevel(st.bots.at(-1) ?? 5, st.bots);
      if (level != null && count(st) < MAX) st.bots = [...st.bots, level];
      return changed();
    }
    case 'tour-botdrop': st.bots = st.bots.filter((_, k) => k !== +d.i); return changed();
    case 'tour-botlevel': {
      const k = +d.i, level = levelStep(st.bots, k, +d.by);
      if (level != null) st.bots = st.bots.map((b, j) => (j === k ? level : b));
      return changed();
    }
    case 'tour-opt': st[d.field] = (d.field === 'start' || d.field === 'shotTimer') ? +d.val : d.val; return changed();
    case 'tour-legs': {
      const lo = legsOpt(), r = st.rounds[+d.i];
      r.legs = Math.min(lo.max, Math.max(lo.min, r.legs + +d.by));
      return changed();
    }
    case 'tour-draw': return draw();
    case 'tour-start': start(); return mark();  // (the screen's place in the history is this tournament's now)
    // The main button, for the next match, or a tap on any ready match of the bracket.
    case 'tour-play': {
      if (!t) return renderTournament();
      const i = +d.i, s = t.data.slots[i];
      // (it changed under the button: no longer ready, or a match of the bracket is being played here, which this would replace)
      if (!tourPlayable(t).includes(i) || slotInPlay(t) != null) return renderTournament();
      return confirmNewGame(() => askFirst('start', {
        gameId: 'x01', ids: [s.a, s.b],
        opts: { start: t.data.opts.start, out: t.data.opts.out, legs: t.data.rounds[s.round].legs, sets: 1, shotTimer: t.data.opts.shotTimer || 0 },
        tournament: { id: t.id, slot: i },
      }));
    }
    case 'tour-absent': tourView.absent = +d.i; return renderTournament();
    case 'tour-absent-no': tourView.absent = null; return renderTournament();
    // (each only while that match is still there to be settled: see renderTournament)
    case 'tour-absent-yes': case 'tour-absent-later': {
      const i = tourView.absent;
      tourView.absent = null;
      if (!t || i == null || slotInPlay(t) != null || !tourPlayable(t).includes(i)) return renderTournament();
      if (act === 'tour-absent-later') {
        const key = `${t.id}:${i}`;
        if (later.includes(key)) later.splice(later.indexOf(key), 1);
        later.push(key);
      } else {
        const s = t.data.slots[i], loser = [s.a, s.b].find(id => String(id) === d.id);
        if (loser != null) { save(forfeit(t, i, loser)); data.sync(); }
      }
      return renderTournament();
    }
    case 'tour-abandon': tourView.abandoning = true; tourView.keepDarts = true; return renderTournament();
    // (turned where it is: drawn again, the focus would go back to "Keep playing")
    case 'tour-abandon-save':
      tourView.keepDarts = !tourView.keepDarts;
      return $app.querySelector('.abandon-save')?.setAttribute('aria-checked', tourView.keepDarts);
    case 'tour-abandon-no': tourView.abandoning = false; return renderTournament();
    case 'tour-abandon-yes':
      if (t) {
        // Its open match ends with it, or Home would still offer to resume it: saved or thrown away as chosen.
        const open = openMatchOf(t), keep = !!open && !!thrown(match) && tourView.keepDarts;
        save({ ...t, abandoned: true }); data.sync();
        tourView.abandoning = false;
        if (open) return quitGame(keep);  // (ends on the abandoned tournament's own screen)
      }
      tourView.abandoning = false;
      return renderTournament();
    case 'tour-new': tourView.id = null; tourView.past = false; tourView.wait = null; tourView.setup = newSetup(); renderTournament(); return mark();
    // From one that is over, come back to while another is going: to the one going.
    case 'tour-current': openTournament(); return mark();
    // A line of "Past tournaments": that tournament's bracket, a step on from this screen, which Back
    // comes back to. (One that has gone since the list was drawn: the screen as it now is.)
    case 'tour-open':
      if (!data.tournament(d.id)) return renderTournament();
      openTournament(d.id, true);
      return mark(true);
    // "Past tournaments", over a bracket: down to their list, which is under it.
    case 'tour-past':
      return $app.querySelector('.tour-pasthead')?.scrollIntoView?.({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    // A tap on the bracket while results are moving on it.
    case 'tour-skip': if (bracketView.run) bracketView.run.skip = true; return;
  }
}

// The name, as it is typed: kept without drawing the screen again, unless that changes
// whether Draw can be pressed.
document.addEventListener('input', e => {
  if (e.target.id !== 'tour-name' || screen !== 'tournament' || !tourView.setup) return;
  const before = notReady(tourView.setup);
  tourView.setup.name = e.target.value;
  if (notReady(tourView.setup) !== before) redraw(renderTournament);
});
