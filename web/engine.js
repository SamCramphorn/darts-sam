// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Match engine. A match is just {gameId, players, opts, log}; the current
// state is always recomputed by replaying the log, which makes undo trivial
// (drop the last entry) and keeps every game a small pure module.
//
// Log entries:  {t:'dart', seg, mult, x?, y?, ts?, src?}   or   {t:'next', force?}
//               ('next' before the third dart counts the rest as misses; play
//               moves on by itself after the third, so a 'next' straight after
//               that does nothing unless force: true, used by No score)
//          or   {t:'bust'}   ends the current visit as a bust (games with bust() only)
//          or   {t:'visit', total, darts?}   a whole visit typed in as one
//               number (games with visit() only); darts is how many it took,
//               which only differs from 3 on a finish.
//
// compute() also returns `throws`: one record per dart saying who threw it and
// in which round. That list is what the server stores for stats. A typed visit is
// stored as src 'visit': the first record carries the whole total and the rest
// score nothing, so the visit still adds up and counts the right number of
// darts. The server leaves those records out of per-dart stats.
//
// A game module provides:
//   id, name, blurb, options[]
//   init(playerCount, opts, pauses) -> game-specific state fields
//   dart(state, dart)         -> mutate state for one dart. Set visitComplete for an early automatic advance.
//                             nextThrower overrides the usual order for one visit.
//                             chooser names the seat picking a target before play resumes.
//   keep?(state)              -> bank a partial visit when the player presses End turn
//   nominate?(state, seg)     -> select a colour or jack without throwing a dart
//   visit?(state, total, n)   -> optional: mutate state for a typed visit total
//   visitDarts?(state, total) -> optional: null if total isn't a finish, else
//                                the dart counts it could have taken ([] = can't)
//   visitFeedback?(before, after) -> optional semantic recap; showOnFinish opts into showing after a win
//   turnStart?(state)         -> called when a new player's turn begins
//   endTurnLabel?(state)      -> optional translated label for the End turn action
//   summary(state, i)         -> {big, small} for player i's scoreboard card
//   panel?(state)             -> optional extra HTML (e.g. cricket marks)
//   simplePanel?(state, names, inBar) -> optional: what the card of Simple mode has of it (flag newDefaults).
//                                names: the players' names, as HTML; inBar: the TV view has the scores in its bar
//   hint?(state, {checkouts}) -> optional one-line tip for the current player;
//                                checkouts: false leaves out the checkout route
//   result?(state)            -> optional end-of-game line, for games with no real winner
//   out?(state, i)            -> optional: true if player i's turn is passed over
//   call?(state)              -> optional: something to say after the last dart
//   highlights?(state)        -> optional: [{seg, tone}] board segments to highlight
//   target?(state)            -> optional: the bed {seg, mult, part?} to light up on the board
//   aim?(state)               -> optional: that bed as the caller says it, called out when it changes
//                                and at the start of each visit; needs no target()
//   seeded                    -> optional: true to be given opts.seed (a random number)
//   bot?(state, skill, random) -> optional: the dart {seg, mult, x, y} a computer player of that
//                                skill throws now (see bot.js). A game with one can be played
//                                against the computer; the app enters the dart as src 'bot'.
//   summary() may also return out: true, to grey out a player's card
//   minPlayers                -> optional: 2 for a game that can't be played alone; the menu won't
//                                start it with fewer, and says so above Start
//
// An option is {key, label, default} with either choices: [[value, its name], ...] or min and
// max (a number, stepped up and down), and it says two things about a setting of itself:
//   brief(value, opts) -> a few words for the menu's summary of what is chosen ('' to leave it out)
//   help(value, opts)  -> a sentence saying what that setting means: shown under the option when
//                         its "?" is tapped, and over each choice as a tooltip. Every option has one.
//
// A match of several legs (X01): when a dart or visit wins a leg but not the
// match, the game resets its own scores and sets state.newLeg = {starter, set}:
// who throws first in the next leg, and whether the leg also won a set. Play
// moves straight on to that player, and state.legWon says what just happened.
import { GAMES } from './games/index.js';
import { value } from './board.js';
import { localeFor, t } from './i18n.js';

export const gameById = id => GAMES.find(g => g.id === id);

// Legacy setups only have one option bag. Keep its own game's keys on the first switch.
export function selectSetupGame(setup, id) {
  const game = gameById(id);
  if (id === setup.gameId || !game) return;
  const options = gameById(setup.gameId)?.options ?? [];
  const saved = Object.fromEntries(options.filter(o => Object.hasOwn(setup.opts, o.key))
    .map(o => [o.key, setup.opts[o.key]]));
  setup.gameOptions = { ...setup.gameOptions, [setup.gameId]: saved };
  setup.gameId = id;
  setup.opts = { ...Object.fromEntries((game.options ?? []).map(o => [o.key, o.default])),
    ...setup.gameOptions[id] };
}

// Can a match of this game start with this many players picked? (Gotcha needs two.)
export const canStart = (game, seatCount) => seatCount >= (game.minPlayers ?? 1);
// Is the game one that needs more than a lone player, with too few picked so far?
export const needsMore = (game, seatCount) => (game.minPlayers ?? 1) > 1 && !canStart(game, seatCount);

export function newMatch(gameId, players, opts) {
  const game = gameById(gameId);
  if (game?.initOpts) opts = { ...opts, ...game.initOpts(opts) };
  // A game that picks things at random gets a seed to pick them from, kept
  // with the match so that replaying the log always comes out the same.
  if (game?.seeded && opts.seed == null) opts = { ...opts, seed: Math.floor(Math.random() * 2 ** 32) };
  return { gameId, players, opts, log: [], started: Date.now() };
}

// Total ms the match was paused before `end` (completed pauses plus any pause still open).
export function pausedBefore(match, end) {
  let total = 0;
  if (match.pauses) {
    for (const [from, to] of match.pauses) {
      if (end > from) total += Math.max(0, Math.min(end, to) - from);
    }
  }
  if (match.pausedAt != null && end > match.pausedAt) total += end - match.pausedAt;
  return total;
}

// Freeze the match clock when leaving the game screen without quitting.
export function pauseMatch(match, now = Date.now()) {
  if (!match || match.online || match.pausedAt != null || compute(match).winner != null) return false;
  match.pausedAt = now;
  return true;
}

// Unfreeze the match clock on returning to the game screen, recording the pause interval.
export function resumeMatch(match, now = Date.now()) {
  if (!match || match.pausedAt == null) return false;
  if (now > match.pausedAt) (match.pauses ??= []).push([match.pausedAt, now]);
  delete match.pausedAt;
  return true;
}

// How long the match has been going, in ms. Once it is won the clock stops at
// the winning dart, so undoing that dart sets it running again. Time spent away
// from the game screen (paused) is left out.
export function elapsed(match, s = compute(match), now = Date.now()) {
  const end = s.winner != null ? match.log.at(-1)?.ts ?? now : now;
  return Math.max(0, end - match.started - pausedBefore(match, end));
}

// 65000 -> "1:05", 3723000 -> "1:02:03"
export function clock(ms) {
  const t = Math.floor(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
  const ss = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// A length of time added up over many games: 2700000 -> "45 min", 12000000 -> "3 h 20 min"
export function timeSpent(ms) {
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60);
  return h ? t('{h} h {m} min', { h: h.toLocaleString(localeFor()), m: m % 60 }) : m ? t('{m} min', { m }) : t('under a minute');
}

// The visit before the one being thrown now: {player, darts, bust, typed}, or
// null if there hasn't been one. darts are that visit's records from s.throws;
// typed means it was entered as one number, so there are no single darts.
export function previousVisit(s) {
  const end = s.throws.length - s.turn.length;
  const last = s.throws[end - 1];
  if (!last) return null;
  // The final bowling frame can span two visits from the same player.
  const i = s.visitStarts.at(-1) === end ? s.visitStarts.at(-2) : s.visitStarts.at(-1);
  return { player: last.player, darts: s.throws.slice(i, end), bust: last.bust, typed: last.src === 'visit' };
}

// History belongs on the scorecard. Only a handoff or match result can keep
// the previous visit on the board once the engine has started a fresh turn.
export function boardDarts(s, previous, holding = false) {
  if (s.turn.length || (!holding && s.winner == null)) return s.turn;
  return s.lastVisit?.darts ?? (s.bust != null || s.noOut != null || s.winner != null ? previous?.darts : null) ?? [];
}

// A viewing preference, independent of the match options and the score.
export function ghostDartsOn(settings, id) {
  return settings.ghostDarts?.[id] ?? (id === 'golf' || id === 'curling');
}

// Only compare real positions. A fresh turn must always start with a clear board.
export function ghostDarts(id, s, previous) {
  if (!previous || previous.typed || !s.turn.length || s.winner != null || s.turnOver) return [];
  if (s.legStart === s.throws.length - s.turn.length) return [];
  const sameRound = id === 'golf' || id === 'curling' || id === 'shanghai';
  return previous.darts.filter(d => Number.isFinite(d.x) && Number.isFinite(d.y) &&
    (!sameRound || d.round === s.round));
}

// Who throws after the current player. Games where players drop out (Killer)
// say who with out(), and those are passed over.
export function nextPlayer(game, s) {
  // A change of lead can give the last thrower the first visit of the next end.
  if (s.nextThrower != null) return s.nextThrower;
  const n = s.players.length;
  let i = s.current;
  for (let k = 0; k < n; k++) {
    i = (i + 1) % n;
    if (!game.out?.(s, i)) break;
  }
  return i;
}

function advance(game, s) {
  if (s.newLeg) {
    // A new leg always starts a new round, even if the winner starts.
    s.current = s.newLeg.starter;
    s.round++;
    s.newLeg = null;
    s.legsEnded++;
    s.legStart = s.throws.length;
  } else {
    const next = nextPlayer(game, s);
    if (next <= s.current) s.round++;  // back round to the top of the order
    s.current = next;
    if (s.nextThrower != null) s.nextThrower = null;
  }
  if (s.visitStarts.at(-1) !== s.throws.length) s.visitStarts.push(s.throws.length);
  s.turn = [];
  s.turnOver = false;
  if (s.visitComplete) s.visitComplete = false;
  s.note = '';
  game.turnStart?.(s);
}

// One dart for the current player. Returns true if play has moved on to the
// next player: the dart went bust, or it was the third of the visit.
function throwDart(game, s, ev) {
  s.turn.push(ev);
  s.throws.push({
    player: s.current, round: s.round, seg: ev.seg, mult: ev.mult,
    x: ev.x ?? null, y: ev.y ?? null, src: ev.src ?? null, ts: ev.ts ?? null, bust: false,
  });
  game.dart(s, ev);
  if (s.note === 'BUST') {
    // A bust ends the visit there and then: play moves straight on rather
    // than waiting for the remaining darts or a takeout.
    for (const t of s.throws.slice(-s.turn.length)) t.bust = true;
    const who = s.current, leg = s.winner == null && s.newLeg;
    if (s.winner == null) advance(game, s);
    s.bust = who;
    if (leg && !leg.draw) s.legWon = { player: leg.winner ?? who, set: leg.set, ...(leg.cap ? { cap: true } : {}) };
    return true;
  }
  if (s.note === 'NO_OUT') {
    // The darts in hand can't finish what is left (121 Checkout): the visit
    // ends there like a bust, but what was thrown still counts.
    const who = s.current;
    advance(game, s);
    s.noOut = who;
    return true;
  }
  if (s.newLeg && s.winner == null) {
    // The leg is won but not the match: straight on to whoever starts the
    // next leg. The winning darts stay on show as the last visit.
    const who = s.current, darts = s.turn, leg = s.newLeg;
    advance(game, s);
    if (!leg.draw) s.legWon = { player: leg.winner ?? who, set: leg.set, ...(leg.cap ? { cap: true } : {}) };
    s.lastVisit = { player: who, total: darts.reduce((t, d) => t + value(d), 0), darts, auto: true };
    return true;
  }
  if ((s.turn.length >= 3 || s.visitComplete) && s.winner == null) {
    // A full visit or an early finish (for example a strike) advances immediately.
    const who = s.current, darts = s.turn;
    advance(game, s);
    s.lastVisit = { player: who, total: darts.reduce((t, d) => t + value(d), 0), darts, auto: true };
    return true;
  }
  return false;
}

export function compute(match) {
  const game = gameById(match.gameId);
  const s = {
    players: match.players, opts: match.opts,
    current: 0, round: 1, turn: [], turnOver: false, winner: null, note: '', throws: [], visitStarts: [0],
    bust: null,  // who just went bust, while that is still the last thing that happened
    noOut: null, // who just couldn't check out with the darts left (121 Checkout), likewise
    // {player, total} of a typed visit, or {player, total, darts, auto} of three
    // darts, while that is still the last thing. auto: play moved on by itself.
    lastVisit: null,
    newLeg: null,  // set by the game when a leg is won: {starter, set}
    legWon: null,  // {player, set} while winning a leg is still the last thing that happened
    legsEnded: 0,  // legs won (or drawn) that did not end the match: the one being played is legsEnded + 1
    ...game.init(match.players.length, match.opts, match.pauses),
  };
  game.turnStart?.(s);
  for (const ev of match.log) {
    if (s.winner != null) break;
    const movedOn = s.lastVisit?.auto;
    const justBusted = s.bust != null;
    s.bust = null;
    s.noOut = null;
    s.lastVisit = null;
    s.legWon = null;
    if (ev.t === 'nominate') {
      game.nominate?.(s, ev.seg);
      continue;
    }
    if (s.chooser != null) continue;
    if (ev.t === 'tick') {
      game.tick?.(s, ev.dt);
      continue;
    }
    if (ev.t === 'next') {
      if (movedOn && !ev.force) continue;  // the third dart already moved play on
      // Golf can bank an actual throw without inventing misses.
      if (game.keep && (s.turn.length || game.canKeep?.(s))) {
        const player = s.current, darts = s.turn;
        game.keep(s);
        if (s.winner == null) advance(game, s);
        s.lastVisit = { player, darts, total: darts.reduce((n, d) => n + value(d), 0), auto: false };
        continue;
      }
      // Moving on early: any darts not entered count as misses, so the visit
      // is still three darts and scores nothing for the ones left out.
      let moved = false;
      while (!moved && !s.turnOver && s.winner == null && s.turn.length < 3) {
        moved = throwDart(game, s, { t: 'dart', seg: 0, mult: 0, src: 'miss', ts: ev.ts, skipped: true });
      }
      if (!moved && s.winner == null) advance(game, s);
      if (s.lastVisit) s.lastVisit.auto = false;  // asked for: another 'next' skips a player
      continue;
    }
    if (ev.t === 'bust') {
      if (ev.replay && justBusted) continue;  // replay of a visit whose dart already busted
      if (!game.bust) continue;
      const who = s.current;
      if (s.turn.length) {
        for (const t of s.throws.slice(-s.turn.length)) t.bust = true;
      } else {
        for (let i = 0; i < 3; i++) s.throws.push({
          player: who, round: s.round, seg: 0, mult: i ? 0 : 1,
          x: null, y: null, src: 'visit', ts: ev.ts ?? null, bust: true,
        });
      }
      game.bust(s);
      const leg = s.winner == null && s.newLeg;
      if (s.winner == null) advance(game, s);
      s.bust = who;
      if (leg && !leg.draw) s.legWon = { player: leg.winner ?? who, set: leg.set, ...(leg.cap ? { cap: true } : {}) };
      continue;
    }
    if (s.turnOver) advance(game, s);
    if (s.winner != null) break;
    if (ev.t === 'visit') {
      // Only at the start of a visit: a total can't be mixed with single darts.
      if (!game.visit || s.turn.length) continue;
      const n = ev.darts ?? 3, who = s.current, first = s.throws.length;
      for (let i = 0; i < n; i++) s.throws.push({
        player: who, round: s.round, seg: i ? 0 : ev.total, mult: i ? 0 : 1,
        x: null, y: null, src: 'visit', ts: ev.ts ?? null, bust: false,
      });
      game.visit(s, ev.total, n);
      if (s.note === 'BUST') for (const t of s.throws.slice(first)) t.bust = true;
      const bust = s.note === 'BUST', leg = s.winner == null && s.newLeg;
      if (s.winner == null) advance(game, s);  // nothing to pull: straight on
      if (bust) s.bust = who; else s.lastVisit = { player: who, total: ev.total };
      if (leg && !leg.draw) s.legWon = { player: leg.winner ?? who, set: leg.set, ...(leg.cap ? { cap: true } : {}) };
      continue;
    }
    throwDart(game, s, ev);
  }
  return s;
}
