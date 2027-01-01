// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Career's opponents as people: when each one has something to say, which line it is, how long they
// wait before saying it, and how long they take over a dart. Loaded with the Career part only (gated.js);
// screens/game.js asks, and every other computer player throws as it always has.
// No DOM, and chance can be given (random), so all of it can be tested.
//
// In English each opponent has their own lines (banterlines.js, fetched when first needed). In the app's
// other languages they share the translated bank (banter.js), with the same manners: some talk a lot, some
// hardly speak, and nobody says a line again until the others have been said.
import { BANTER_BANK, accentFor, banterClipUrl, careerIntensity } from './banter.js';
import { checkout, doubleAttempt } from './games/x01.js';
import { value } from './board.js';

// chat: how talkative (1 is the usual, 1.2 speaks half as often again, 0.5 a third as often).
// pace: how long over a dart, and before a word (1 is the usual, 1.3 slower, 0.7 quicker).
const MANNERS = {
  p01: { chat: 1.2, pace: 1.1 }, p02: { chat: 1.1, pace: 1.05 }, p03: { chat: 0.95, pace: 1.1 },
  p04: { chat: 1.1, pace: 1 }, p05: { chat: 1.05, pace: 0.95 }, p06: { chat: 1, pace: 1.15 },
  p07: { chat: 1.15, pace: 1 }, p08: { chat: 1.05, pace: 1 }, p09: { chat: 1.05, pace: 0.9 },
  p10: { chat: 0.9, pace: 1.35 }, p11: { chat: 1.2, pace: 0.95 }, p12: { chat: 0.85, pace: 1.15 },
  p13: { chat: 0.95, pace: 1.1 }, p14: { chat: 0.9, pace: 1.3 }, p15: { chat: 1, pace: 1 },
  p16: { chat: 1.1, pace: 1.05 }, p17: { chat: 0.65, pace: 1.25, woman: true }, p18: { chat: 1.1, pace: 0.95 },
  p19: { chat: 1, pace: 0.95 }, p20: { chat: 0.95, pace: 0.95 }, p21: { chat: 1.25, pace: 0.8 },
  p22: { chat: 1.05, pace: 0.65 }, p23: { chat: 1.05, pace: 0.95 }, p24: { chat: 0.75, pace: 1.15 },
  p25: { chat: 1.05, pace: 1.05 }, p26: { chat: 1, pace: 1.05 }, p27: { chat: 0.85, pace: 1.1 },
  p28: { chat: 1.2, pace: 0.85 }, p29: { chat: 0.5, pace: 1.05 }, p30: { chat: 0.9, pace: 1.2 },
};
export const mannerOf = proId => MANNERS[proId] ?? { chat: 1, pace: 1 };

// ---------- what has just happened ----------
// The player is seat 0 and the opponent seat 1, in every career match.

// Darts thrown at a double in a visit that started on `start`. (A typed total says nothing about its darts.)
function atDoubles(start, darts) {
  let left = start, n = 0;
  (darts ?? []).forEach((d, k) => {
    if (!d.skipped && doubleAttempt(left, d, k)) n++;
    left -= value(d);
  });
  return n;
}

// before and after: the game either side of the latest throw (engine.js, compute). null while a visit is
// still going on; else {kind, seat, total}, kind being '' for a visit with nothing remarkable about it.
export function situation(before, after) {
  if (after.winner != null) return before.winner != null ? null : { kind: after.winner === 0 ? 'matchWin' : 'matchLoss', seat: after.winner };
  if (after.legWon) return { kind: after.legWon.cap ? '' : after.legWon.player === 0 ? 'playerCheckout' : 'botLeg', seat: after.legWon.player };
  if (after.bust != null) return { kind: after.bust === 0 ? 'playerBust' : 'botBust', seat: after.bust };
  const v = after.lastVisit;
  if (!v) return null;
  const mine = v.player === 1, start = before.turnStartScore;
  const kind = v.total === 180 ? (mine ? 'botBig' : 'playerMax')
    : atDoubles(start, v.darts) ? (mine ? 'botMissedDouble' : 'missedDouble')
    : v.total >= 100 ? (mine ? 'botBig' : 'playerGood')
    : v.total <= 26 && start > 100 ? (mine ? 'botMiss' : 'playerMiss') : '';
  return { kind, seat: v.player, total: v.total };
}

// What else there might be to say once a visit is over: the player steps up with a finish on, or
// somebody is in front (in sets or legs, or by a good visit or two when those are level).
const WELL_AHEAD = 120;
export function asides(after, seat) {
  const out = [];
  if (after.winner != null) return out;
  if (seat === 1 && after.current === 0 && after.score[0] <= 100 && checkout(after.score[0], 3, 'double')) out.push('playerOnFinish');
  if (after.legWon) return out;
  const games = (after.sets[1] - after.sets[0]) * 100 + after.legs[1] - after.legs[0], points = after.score[0] - after.score[1];
  if (games > 0 ? points > -60 : !games && points >= WELL_AHEAD) out.push('leading');
  else if (games < 0 ? points < 60 : !games && points <= -WELL_AHEAD) out.push('trailing');
  return out;
}

// ---------- whether they speak ----------
// How often each situation gets a word from someone of the usual chattiness who has been quiet a while.
const OFTEN = {
  intro: 0.8, cough: 0.7, playerMax: 0.95, playerGood: 0.45, playerMiss: 0.3, playerBust: 0.5, missedDouble: 0.4,
  playerOnFinish: 0.3, playerCheckout: 0.6, botBig: 0.3, botMiss: 0.35, botBust: 0.5, botMissedDouble: 0.35,
  botLeg: 0.6, leading: 0.1, trailing: 0.1,
};
const MOMENTS = ['intro', 'playerMax', 'playerCheckout', 'botLeg', 'cough'];  // when even a quiet one may well say a word
const JUST_SPOKE = [0.2, 0.5, 0.8];  // how much of that is left 0, 1 and 2 visits after their last word
const LONG_QUIET = 8;  // visits, after which all but the quietest look for something to say
const COUGH_LEGS = 3;  // at least this many legs from one cough to the next
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

//   quiet  visits since they last said something    again  words on this same subject already this leg
//   total  what the visit scored                    usual  what that player usually scores in this match
//   left   what the player steps up to
// People remark on what is unusual: 100 from someone who scores 40 a visit, not from someone who scores 95.
export function chance(kind, { chat = 1, quiet = 9, again = 0, total = 0, usual = 45, left = 40 } = {}) {
  if (kind === 'matchWin' || kind === 'matchLoss') return 1;  // nobody leaves without a word
  const big = MOMENTS.includes(kind) || total === 180;
  let p = (OFTEN[kind] ?? 0) * chat ** (big ? 0.8 : 1.6);
  if (kind === 'playerGood' || kind === 'botBig') p *= total === 180 ? 2 : clamp((total - usual) / 45, 0.35, total >= 140 ? 1.5 : 1);
  if (kind === 'playerMiss' || kind === 'botMiss') p *= total ? clamp((usual - total) / (usual * 0.6), 0.2, 1) : 1.6;
  if (kind === 'playerOnFinish') p *= left <= 40 || left === 50 ? 1 : left <= 60 ? 0.6 : 0.25;
  p *= Math.max(big ? 0.7 : 0, JUST_SPOKE[quiet] ?? 1) * 0.6 ** again;
  if (chat >= 0.8 && quiet > LONG_QUIET) p *= Math.min(2, 1 + (quiet - LONG_QUIET) / 8);
  return clamp(p, 0, 0.97);
}

// ---------- which line ----------
// A list of n lines, those at the places in hobby being about what the opponent is known for. Everybody says an
// ordinary thing again some day, so the ordinary lines go round by themselves: none comes again until they have all
// been said, and then not the last one straight away. A joke comes again only once every other line has been said since.
// said: the places of the lines said, the latest last, with NEW_ROUND where the ordinary ones began again.
const NEW_ROUND = -1;
const ordinary = (n, hobby) => Array.from({ length: n }, (_, i) => i).filter(i => !hobby.includes(i));
const roundOf = (said, usual) => said.slice(said.lastIndexOf(NEW_ROUND) + 1).filter(i => usual.includes(i));

// The place of one of them, at random. not: ruled out besides. joke: whether it may be one about their hobby.
// -1 when there is none to say.
export function pickLine(n, said = [], { hobby = [], joke = true, not = [], random = Math.random } = {}) {
  const usual = ordinary(n, hobby), round = roundOf(said, usual), over = round.length === usual.length;
  const gone = usual.length === 1 ? [] : over ? round.slice(-1) : round;
  const sinceAll = i => ordinary(n, [i]).every(x => said.lastIndexOf(x) > said.lastIndexOf(i));
  const plain = usual.filter(i => !gone.includes(i) && !not.includes(i));
  const jokes = hobby.filter(i => joke && !not.includes(i) && (!said.includes(i) || sinceAll(i)));
  const from = jokes.length && (!plain.length || random() < hobby.length / n) ? jokes : plain;
  return from.length ? from[Math.floor(random() * from.length)] : -1;
}
// said, once the line at i has been said too.
export function remember(said, i, n, hobby = []) {
  const kept = said.filter(x => x < n && x !== i), usual = ordinary(n, hobby);
  if (hobby.includes(i) || roundOf(said, usual).length < usual.length) return [...kept, i];
  return [...kept.filter(x => x !== NEW_ROUND), NEW_ROUND, i];
}

// A line with the player's name in it, or without: ", {name}" goes, comma and all.
export const withName = (text, name) => name ? text.replace('{name}', () => name) : text.replace(', {name}', '');
// What an opponent would call the player: a short first name, or nothing if it doesn't look like one ("Player 1", "Big Al").
const NOT_A_NAME = /^(the|player|guest|you|me|mr|mrs|ms|dr|sir|lady|lord|king|queen|big|old|little|young|uncle|aunt|auntie|captain|team|test)$/i;
export function calledBy(full) {
  const first = String(full ?? '').trim().split(/\s+/)[0] ?? '';
  if (!/^\p{L}[\p{L}'’-]{1,11}$/u.test(first) || NOT_A_NAME.test(first)) return '';
  return first.length > 2 && first === first.toUpperCase() && first !== first.toLowerCase() ? first[0] + first.slice(1).toLowerCase() : first;
}

// ---------- how long ----------
// Around 1, now and then nearer 0.7 or 1.4: how evenly people do anything.
const human = random => Math.exp((random() + random() + random() - 1.5) * 0.45);

// ms from the end of the score call to the opponent's first word: at once when something surprises
// them, a while longer when it is only an aside.
const QUICK = ['playerMax', 'botBig', 'botMiss', 'botBust', 'botMissedDouble', 'missedDouble', 'cough'];
const SLOW = ['leading', 'trailing', 'intro'];
export const beat = (kind, pace = 1, random = Math.random) =>
  Math.round((QUICK.includes(kind) ? 450 : SLOW.includes(kind) ? 1300 : 800) * Math.sqrt(pace) * human(random) * (0.8 + random() * 0.5));

// ms before the opponent's next dart; s: the game, with them to throw. tempo: this visit's, around 1.
// The first of a visit is a walk to the oche, and longer when they have just won a leg (won): their darts are
// still in the board. A dart at a double takes longer, and so does one after a dart that changed the way out.
const QUICKEST = 1400;  // the least anybody takes to step up
export function dartGap(s, pace = 1, { tempo = 1, won = false, random = Math.random } = {}) {
  const k = s.turn.length, left = s.score[s.current], darts = 3 - k;
  if (!k) return Math.round(won ? clamp(6500 * Math.sqrt(pace) * human(random), 4500, 9500) : clamp(2300 * Math.sqrt(pace) * human(random), QUICKEST, 4500));
  let ms = 1500 * pace * tempo * human(random);
  const out = checkout(left, darts, 'double');
  if (out?.length === 1) ms *= 1.25 + random() * 0.35;
  else if (out) {
    const planned = checkout(left + value(s.turn.at(-1)), darts + 1, 'double')?.[1];
    if (planned && (planned.seg !== out[0].seg || planned.mult !== out[0].mult)) ms += 350 + random() * 900;
  }
  return Math.round(clamp(ms, 650, 6500));
}

// ---------- recordings ----------
// None yet. A recording is named by its line's place in the list (tools/banter_manifest.mjs writes them out).
// An opponent goes in here once every one of their lines has one: a voice is never mixed with another.
export const RECORDED = new Set();
export const lineClip = (proId, kind, i) => `audio/banter/${proId}/${kind}-${i}.mp3`;

// How a device voice should say it: a little quicker or slower, higher or lower, always the same for one opponent.
export function delivery(proId) {
  const n = +String(proId).replace(/\D/g, '') || 0, { pace, woman = false } = mannerOf(proId);
  return { rate: +(1 / pace ** 0.33).toFixed(2), pitch: [1, 0.94, 1.05, 0.9, 1.08][n % 5], woman };
}

// ---------- their own lines ----------
let own = null, coming = null, missing = false;
// Fetched once. Resolves when they are here, or can't be had (then it's the shared bank).
export function loadLines() {
  if (own) return Promise.resolve();
  return coming ??= import('./banterlines.js').then(m => { own = m.OPPONENT_LINES; missing = false; }, () => { missing = true; })
    .finally(() => { coming = null; });
}

// ---------- an opponent, through a match ----------
// store: where what has been said is kept, {get, set}. lang(): the app's language.
export function createOpponents({ store, lang = () => 'en', random = Math.random, lines = () => own, failed = () => missing }) {
  const KEY = 'banterSaid';  // {opponent: {situation: [places of the lines said, in order]}}
  let now = null;  // the match being played
  const waiting = () => lang() === 'en' && !lines() && !failed();  // for their own lines
  function matchOf(match) {
    if (now?.id === match.id) return now;
    if (waiting()) loadLines();
    return now = { id: match.id, said: {}, quiet: LONG_QUIET, leg: 0, subjects: {}, names: 0, unnamed: 9, ordinary: 9, coughed: -COUGH_LEGS, tempo: null };
  }

  // The lines a situation has for this opponent: {who, at, list, mood(i), hobby, clip(i)}, hobby being the places of
  // those about what they are known for; null when there is nothing they could say.
  function linesFor(career, kind) {
    const { proId } = career;
    if (lang() === 'en') {
      const mine = lines()?.[proId]?.lines[kind];
      if (mine) return { who: proId, at: kind, list: mine.map(l => l.slice(3)), mood: i => mine[i][0], hobby: mine.flatMap((l, i) => (l[1] === '*' ? [i] : [])),
        clip: i => (RECORDED.has(proId) ? lineClip(proId, kind, i) : undefined) };
      if (lines()?.[proId]) return null;
      if (waiting()) { loadLines(); return null; }
    }
    const lvl = careerIntensity(career), shared = kind === 'playerMax' ? 'playerGood' : kind, list = BANTER_BANK[shared]?.[lvl];
    return list ? { who: 'all', at: shared + lvl, list, mood: () => '', hobby: [], clip: i => banterClipUrl(accentFor(career.proCountry), shared, lvl, i) } : null;
  }

  const draw = (from, opts) => pickLine(from.list.length, store.get(KEY, null)?.[from.who]?.[from.at], { hobby: from.hobby, random, ...opts });
  function choose(match, kind) {
    const m = matchOf(match), career = match.opts.career, from = linesFor(career, kind);
    if (!from) return null;
    // Two ordinary remarks at least between two about their hobby: nobody is one long joke.
    const i = draw(from, { joke: m.ordinary >= 2, not: m.said[from.at] });
    if (i < 0) return null;
    const mine = from.who !== 'all', name = mine && m.names < 2 && m.unnamed >= 3 && !RECORDED.has(from.who) ? calledBy(match.players[0]) : '';
    const text = withName(from.list[i], name), { pace } = mannerOf(career.proId);
    return {
      kind, mine, text, mood: from.mood(i), named: !!name && from.list[i].includes('{name}'), pause: beat(kind, pace, random), clipUrl: from.clip(i),
      proId: career.proId, country: career.proCountry, from, i, match: match.id,
      ...(mine && { own: true, ...delivery(career.proId) }),
    };
  }
  const speaks = (kind, facts) => random() < chance(kind, facts);
  // The line has really been said (one that came too late is still to come another time).
  function spoken(line) {
    if (now && now.id === line.match) {
      (now.said[line.from.at] ??= []).push(line.i);
      now.quiet = 0;
      if (line.leg === now.leg) now.subjects[line.kind] = (now.subjects[line.kind] ?? 0) + 1;
      now.unnamed = line.named ? 0 : now.unnamed + 1;
      now.ordinary = line.from.hobby.includes(line.i) ? 0 : now.ordinary + 1;
      now.names += line.named;
    }
    const { who, at, list, hobby } = line.from, all = { ...store.get(KEY, null) }, mine = { ...all[who] };
    mine[at] = remember(mine[at] ?? [], line.i, list.length, hobby);
    store.set(KEY, { ...all, [who]: mine });
  }

  return {
    // The first words of a match, or null.
    intro(match) {
      return speaks('intro', mannerOf(match.opts.career.proId)) ? choose(match, 'intro') : null;
    },
    // What they say about what just happened, or null, which is most of the time. Call it for every throw.
    react(match, before, after) {
      const it = situation(before, after);
      if (!it) return null;
      const m = matchOf(match), { chat } = mannerOf(match.opts.career.proId);
      const visits = before.throws.reduce((n, d) => n + (d.player === it.seat), 0) / 3;
      const facts = kind => ({ chat, quiet: m.quiet, again: m.subjects[kind] ?? 0, total: it.total, left: after.score[0], usual: visits >= 3 ? before.points[it.seat] / visits : 45 });
      const kinds = it.kind ? [it.kind] : [];
      for (const kind of asides(after, it.seat)) if (!m.subjects[kind] && (kind === 'playerOnFinish' || m.quiet >= 3)) kinds.push(kind);  // once a leg
      let line = null;
      for (const kind of kinds) if (speaks(kind, facts(kind)) && (line = choose(match, kind))) break;
      if (line) line.leg = m.leg;
      m.quiet++;
      if (after.legsEnded !== m.leg) { m.leg = after.legsEnded; m.subjects = {}; }
      return line;
    },
    // They have just coughed: what they say about it, or null.
    cough(match) {
      return speaks('cough', { ...mannerOf(match.opts.career.proId), quiet: Math.min(LONG_QUIET, matchOf(match).quiet + 1) }) ? choose(match, 'cough') : null;
    },
    // Whether they may cough now: once in three legs at most, never straight after a word, and not when nobody
    // would hear it (the shared bank writes the cough out).
    mayCough(match, s, heard = true) {
      const m = matchOf(match);
      return s.legsEnded >= m.coughed + COUGH_LEGS && m.quiet >= 2 && (heard || lang() !== 'en');
    },
    coughed(match, s) { matchOf(match).coughed = s.legsEnded; },
    spoken,
    // ms before their next dart. held: the player has set how long a computer waits after their visit, and this is
    // what a person takes on top of it: nobody starts on the dot every time.
    gap(match, s, held = false) {
      const m = matchOf(match), visit = s.throws.length - s.turn.length;
      if (m.tempo?.visit !== visit) m.tempo = { visit, x: human(random) };
      const won = s.legsEnded > 0 && s.score.every(left => left === match.opts.start) && match.log.at(-1)?.src === 'bot';
      return dartGap(s, mannerOf(match.opts.career.proId).pace, { tempo: m.tempo.x, won, random }) - (held ? QUICKEST : 0);
    },
    waiting,
    // What they say on the card of the next match, the same until that match (key) is over; the match then
    // opens with another. null: nothing yet (waiting), or the shared bank (in the app's other languages).
    card(career, key) {
      const from = linesFor(career, 'intro');
      if (!from || from.who === 'all') return null;
      const was = store.get(KEY, null)?.card;
      if (was?.key === key && was.i < from.list.length) return withName(from.list[was.i], '');
      const i = draw(from);
      spoken({ from, i });
      store.set(KEY, { ...store.get(KEY, null), card: { key, i } });
      return withName(from.list[i], '');
    },
    // A line of theirs to try a voice with. null in the app's other languages.
    sample(proId) {
      const from = linesFor({ proId }, 'intro'), plain = from?.who === proId ? from.list.filter(l => !l.includes('{name}')) : [];
      return plain.length ? plain[Math.floor(random() * plain.length)] : null;
    },
    lines: linesFor,
  };
}
