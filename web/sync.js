// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Saved data, offline first.
//
// Everything the app saves (players, settings, matches) is written to this
// device straight away and queued for the server. The queue is sent whenever the
// server can be reached, in the order it happened, and then the server's copy is
// fetched back. Nothing here waits for the network, so the app behaves the
// same with or without the server.
//
// Kept in the store (the browser's localStorage, see app.js):
//   players   [{id, name}]   a player made offline has a negative id until the
//                            server has given them a real one. A computer player
//                            also has bot: its level (see bot.js)
//   ops       [{n, op: 'add'|'rename'|'remove', id, name?, bot?}]  player changes to send
//   renumbered [[old id, new id]]  players the server has numbered, until the app has been told (changed, below)
//   darts     [{id, player, name, grams, created, retired, details}]  every player's sets of
//                            darts; the app makes up their ids, so none is renumbered.
//                            details: brand, barrel and so on (DARTS_DETAILS), or null
//   dartsq    [id]           sets added or changed here, to send
//   boards    [{id, brand, model, bought, notes, up, down, retired, created}]  the household's
//                            boards. The one with no `down` is on the wall; one with no
//                            `up` (and down 0) hasn't been put up yet. Ids made up here.
//   boardsq   [id]           boards added, changed or removed here, to send
//   boardsup  [id]           those of them put up, taken down or put away here: only these send their
//                            up and down, so details changed on a device that hasn't heard
//                            of a swap don't undo it
//   moves     [{n, id, start, end, only}]  games said to be on a board (see moveGames), to send
//   tournaments [{id, seq, name, data, created, finished, abandoned, winner}]  knockouts
//                            (see tournament.js), each saved whole with a seq that goes up
//   tournamentsq [id]        tournaments changed here, to send
//   dirty     {setup?, settings?}   settings changed here since they were last sent
//   settingsRev  the revision of the server's settings blob this device last took in or sent on (the server
//                refuses a save from an older one, 409); settingsChanged [[key] | [key, sub]] what was changed here
//                in the blob since it was last sent, to put on the server's copy again if it was refused;
//                settingsNoted: those of them that were not noted by a version up to 2.12 (see noted; up to 2.11
//                there was no list)
//   settingsSent {id, value}  the save of the blob on its way, until the server answers. The blob on the server lists
//                the ids of the latest saves in it (`saves`, taken off here), so one whose answer was lost is known
//   pending   {matchId: {seq, m: match} | {seq, quit: true}}  matches to send
//   recent    finished games as the server last listed them
import { winners } from './teams.js';
import { gameById, compute, elapsed, pausedBefore } from './engine.js';
import { mergeCareers, numbered, unnumbered } from './career.js';
import { remapIds } from './tournament.js';
import { isRandomMatch, onlineEnd, roomToMatch } from './online.js';

export const cleanName = name => String(name).trim().split(/\s+/).join(' ');

// What else can be said about a set of darts, every part of it optional: each
// field with either the choices it can take or, for words typed in, how long
// they can be. The same list is in server/db.py (DARTS_DETAILS), which checks
// the same way.
export const DARTS_DETAILS = {
  brand: 40,
  tungsten: [80, 85, 90, 95, 97],  // per cent
  shape: ['straight', 'torpedo', 'bomb', 'scalloped', 'other'],
  grip: ['smooth', 'light', 'medium', 'heavy'],
  shaft: ['short', 'inbetween', 'medium', 'long'],
  flight: ['standard', 'slim', 'kite', 'pear', 'small', 'other'],
  notes: 120,
};
// What can be said about a board (the same checks are in server/db.py, clean_board):
//   brand, model, notes   words typed in, at most BOARD_MAX[field] characters
//   bought                the year it was bought (a number), not after `year`
export const BOARD_MAX = { brand: 40, model: 40, notes: 120 };
export function cleanBoard(board, year = new Date().getFullYear()) {
  if (board == null) return null;
  const out = {};
  for (const [key, value] of Object.entries(board)) {
    if (value == null || value === '') continue;
    if (key === 'bought') {
      if (!Number.isInteger(value) || value < 1900 || value > year) throw new Error('the year it was bought is not one there has been');
      out.bought = value;
    } else if (key in BOARD_MAX) {
      const words = cleanName(value);
      if (words.length > BOARD_MAX[key]) throw new Error(`the ${key} can be at most ${BOARD_MAX[key]} characters`);
      if (words) out[key] = words;
    } else throw new Error(`a board has no detail called ${key}`);
  }
  return Object.keys(out).length ? out : null;
}

// A set's details checked and tidied: empty fields dropped, null if nothing is left.
// Throws on a field that isn't one, or a choice a field doesn't have.
export function cleanDetails(details) {
  if (details == null) return null;
  const out = {};
  for (const [key, value] of Object.entries(details)) {
    const rule = DARTS_DETAILS[key];
    if (rule === undefined) throw new Error(`darts have no detail called ${key}`);
    if (value == null || value === '') continue;
    if (typeof rule === 'number') {
      const words = cleanName(value);
      if (words.length > rule) throw new Error(`the ${key} can be at most ${rule} characters`);
      if (words) out[key] = words;
    } else if (rule.includes(value)) out[key] = value;
    else throw new Error(`${value} is not one of the choices for ${key}`);
  }
  return Object.keys(out).length ? out : null;
}
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const byName = list => list.sort((a, b) => a.name.localeCompare(b.name));
// The server answered and said no (as opposed to: the server could not be reached).
const refused = e => e.status >= 400 && e.status < 500;

// What the server stores for a match: the log, plus one record per dart for stats.
export function matchBody(m) {
  const s = compute(m);
  const lastTs = s.throws.at(-1)?.ts;
  return {
    seq: m.seq, game_id: m.gameId, game_name: gameById(m.gameId).name, opts: m.opts,
    log: m.log, started: m.started, players: m.playerIds, darts: m.darts ?? null, board: m.board ?? null,
    winner: s.winner != null && s.winner >= 0 ? s.winner : null,
    finished: s.winner != null,
    throws: s.throws,
    duration: s.winner != null ? elapsed(m, s) : null,  // how long the game took, once it is won
    paused_ms: lastTs != null ? pausedBefore(m, lastTs) : 0,
  };
}

// A match on this device as the server would send it back for a scoresheet: the
// same shape as an entry of a player's history (see _history() in
// server/db.py), so the app shows either the same way.
export function matchSheet(m) {
  const s = compute(m), visits = [];
  for (const [i, start] of s.visitStarts.entries()) {
    if (start < s.throws.length) visits.push(s.throws.slice(start, s.visitStarts[i + 1]));
  }
  return {
    id: m.id, game: m.gameId, name: gameById(m.gameId).name, opts: m.opts, started: m.started,
    finished: s.winner != null ? m.log.at(-1)?.ts ?? m.started : null,
    duration: s.winner != null ? elapsed(m, s) : null, players: m.players,
    winner: s.winner != null && s.winner >= 0 ? s.winner : null,
    bots: m.bots ?? m.players.map(() => null),  // which seats the computer had: its level, or null for a person
    visits: visits.map(v => [v[0].player, v[0].round, v.at(-1).ts, +v.some(t => t.bust),
      ...(v[0].src === 'visit' ? [null, v[0].seg, v.length] : [v.map(t => t.mult ? t.seg * 10 + t.mult : 0)])]),
  };
}

// store: {get(key, fallback), set(key, value)}
// api(path, method, body): resolves with the server's reply; rejects with an error
//   that has .status if the server refused, and no .status if it wasn't reached
// changed({remapped, pulled, sent, tournaments}): called after every sync attempt.
//   remapped: [[old id, new id]] for players the server has now numbered
//   tournaments: the server's list had a tournament this device did not have, or a different copy of
//     one (started or played on another screen). Not for one changed here: whoever changed it has
//     drawn it. By the time this is called the store already has the server's copy, so the app could
//     not tell by looking.
// renumbered(old id, new id): called the moment the server has numbered a player made
//   offline, part way through a sync that may run on for a while yet. For what is
//   held outside the store and saved back whole, like the game in progress: saved
//   again before the sync is over, it would put the old number back.
// starts: the settings the app goes by until some are saved. Nobody chose them, so they are not sent as changes.
export function createSync({ store, api, changed = () => {}, renumbered = () => {}, starts = null }) {
  const { get, set } = store;
  // Player ids in a queued match (entries queued by older versions keep them in .players).
  const idsOf = item => item.m?.playerIds ?? item.players ?? [];

  // ---------- changes made on this device ----------
  function checkName(name, except) {
    name = cleanName(name);
    if (name.length < 1 || name.length > 16) throw new Error('a name needs 1 to 16 characters');
    const clash = get('players', []).find(p => p.id !== except && same(p.name, name));
    if (clash) throw new Error(`there is already a player called ${clash.name}`);
    return name;
  }
  function queue(op) {
    const ops = get('ops', []);
    set('ops', [...ops, { ...op, n: Math.max(0, ...ops.map(o => o.n)) + 1 }]);
  }
  // bot: the level of a computer player; left out for a person.
  function addPlayer(name, bot) {
    name = checkName(name);
    const players = get('players', []);
    // (below every id still in use, so a new player is never taken for one that went)
    const id = Math.min(0, ...players.map(p => p.id), ...get('ops', []).map(o => o.id), ...get('renumbered', []).map(([old]) => old),
      ...tournaments().flatMap(t => t.data.entrants.map(e => e.id))) - 1;
    const p = bot ? { id, name, bot } : { id, name };
    set('players', byName([...players, p]));
    queue({ op: 'add', ...p });
    return p;
  }
  function renamePlayer(id, name) {
    name = checkName(name, id);
    set('players', byName(get('players', []).map(p => p.id === id ? { ...p, name } : p)));
    queue({ op: 'rename', id, name });
    return { id, name };
  }
  // A new name for a player the server has not been told of yet: the queued 'add' carries it
  // instead, so the server only ever hears the new one. False if that 'add' has already gone up.
  function renameUnsent(id, name) {
    const ops = get('ops', []);
    if (!ops.some(o => o.op === 'add' && o.id === id)) return false;
    name = checkName(name, id);
    set('ops', ops.map(o => o.op === 'add' && o.id === id ? { ...o, name } : o));
    set('players', byName(get('players', []).map(p => p.id === id ? { ...p, name } : p)));
    return true;
  }
  function removePlayer(id) {
    set('players', get('players', []).filter(p => p.id !== id));
    queue({ op: 'remove', id });
  }
  // ---------- darts ----------
  const DARTS_MAX = 24;
  function checkDarts(player, name, grams, except) {
    name = cleanName(name);
    if (name.length < 1 || name.length > DARTS_MAX) throw new Error(`a set of darts needs a name of 1 to ${DARTS_MAX} characters`);
    if (grams != null && !(grams >= 1 && grams <= 100)) throw new Error('darts weigh between 1 and 100 grams');
    const clash = get('darts', []).find(d => d.player === player && d.id !== except && same(d.name, name));
    if (clash) throw new Error(`there are already darts called ${clash.name}`);
    return name;
  }
  function queueDarts(d) {
    set('darts', [...get('darts', []).filter(o => o.id !== d.id), d]);
    set('dartsq', [...get('dartsq', []).filter(id => id !== d.id), d.id]);
  }
  // A new set of darts for a player. grams: their weight, or null. details: see DARTS_DETAILS.
  function addDarts(player, name, grams = null, details = null) {
    name = checkDarts(player, name, grams);
    details = cleanDetails(details);
    const d = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), player, name, grams, created: Date.now(), retired: false, details };
    queueDarts(d);
    return d;
  }
  // Change a set: {name?, grams?, retired?, details?}. Put away (retired), it is off the menu but kept in the stats.
  function changeDarts(id, changes) {
    const d = get('darts', []).find(o => o.id === id);
    if (!d) throw new Error('no such darts');
    const next = { ...d, ...changes };
    next.name = checkDarts(d.player, next.name, next.grams, id);
    next.details = cleanDetails(next.details);
    queueDarts(next);
    return next;
  }

  // ---------- boards ----------
  // The household's boards. One is on the wall, and a game takes that one when it starts
  // (match.board); the stats can then be seen board by board.
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const boardsNow = () => get('boards', []);
  function queueBoard(b, placed) {
    // Duplicate board names are numbered by position, including while offline.
    const list = boardsNow(), index = list.findIndex(o => o.id === b.id);
    list[index < 0 ? list.length : index] = b;
    set('boards', list);
    set('boardsq', [...get('boardsq', []).filter(id => id !== b.id), b.id]);
    if (placed && !get('boardsup', []).includes(b.id)) set('boardsup', [...get('boardsup', []), b.id]);
  }
  const wallBoard = () => boardsNow().find(b => b.down == null)?.id ?? null;
  // A new board: not up yet (see putUp). fields: brand, model, bought, notes.
  function addBoard(fields = {}) {
    const b = { id: newId(), brand: null, model: null, bought: null, notes: null, ...cleanBoard(fields), retired: false, up: null, down: 0, rotations: [], wear_limit: null, created: Date.now() };
    queueBoard(b, true);
    return b;
  }
  // Change a board's details (brand, model, bought, notes), wear settings, or its up and down.
  function changeBoard(id, changes) {
    const b = boardsNow().find(o => o.id === id);
    if (!b) throw new Error('no such board');
    const next = { ...b, ...changes };
    if (next.retired && next.down == null) {
      // Linking households can leave both boards on the wall. Keep one up for new games.
      if (!boardsNow().some(o => o.id !== id && o.down == null)) throw new Error('put another board up first');
      next.down = Date.now();
    }
    const details = cleanBoard({ brand: next.brand, model: next.model, bought: next.bought, notes: next.notes }) ?? {};
    for (const k of ['brand', 'model', 'bought', 'notes']) next[k] = details[k] ?? null;
    if ('wear_limit' in changes) {
      const lim = changes.wear_limit;
      if (lim == null || lim === '') next.wear_limit = null;
      else if (!Number.isInteger(lim) || lim < 100 || lim > 50000) throw new Error('wear threshold must be between 100 and 50000');
      else next.wear_limit = lim;
    }
    if ('rotations' in changes) {
      next.rotations = Array.isArray(changes.rotations) ? [...changes.rotations].sort((a, b) => a.at - b.at) : [];
    }
    // Only one board can be active on the wall at once: making this one active takes all others down.
    if ('down' in changes && next.down == null) {
      const at = next.up ?? Date.now();
      for (const other of boardsNow().filter(o => o.id !== id && o.down == null)) {
        const downChanges = other.up != null && other.up > at ? { up: null, down: 0 } : { down: at };
        queueBoard({ ...other, ...downChanges }, true);
      }
    }
    queueBoard(next, 'up' in changes || 'down' in changes || 'retired' in changes);
    return next;
  }
  // Record a physical rotation of a board (steps: clockwise wedges turned, -19..19, non-zero).
  function rotateBoard(id, steps, at = Date.now()) {
    const b = boardsNow().find(o => o.id === id);
    if (!b) throw new Error('no such board');
    if (!Number.isInteger(steps) || steps === 0 || steps < -19 || steps > 19) throw new Error('rotation steps must be between -19 and 19 (not 0)');
    const rotations = [...(b.rotations ?? []), { at: Math.round(at), steps }];
    return changeBoard(id, { rotations });
  }
  const boardWear = () => get('boardWear', {});
  // Throws from locally pending matches (not yet synced to the server) on `boardId`.
  function pendingBoardThrows(boardId) {
    if (!boardId) return [];
    const out = [];
    for (const item of Object.values(get('pending', {}))) {
      if (!item?.m || item.quit || item.m.board !== boardId) continue;
      for (const th of compute(item.m).throws) out.push(th);
    }
    return out;
  }
  function removeBoard(id) {
    const b = boardsNow().find(o => o.id === id);
    if (!b) return;
    if (b.down == null) throw new Error('the board on the wall can\'t be removed: put another one up first');
    const games = [...Object.values(get('pending', {})).map(i => i.m), get('match', null)];
    if (games.some(m => m?.board === id)) throw new Error('games were played on this board: it can be taken down, not removed');
    set('boards', boardsNow().filter(o => o.id !== id));
    set('boardsq', [...get('boardsq', []).filter(q => q !== id), id]);
  }
  // Games started from `start` up to `end` (ms; null: open) were on this board; with `only`,
  // just those on one of those boards (null: on none). The games waiting here change at once,
  // and the server is told to change its own.
  function moveGames(id, start, end, only = null) {
    const fits = m => m && (start == null || m.started >= start) && (end == null || m.started < end)
      && (!only || only.includes(m.board ?? null));
    const pending = get('pending', {});
    for (const item of Object.values(pending)) if (fits(item.m)) item.m.board = id;
    set('pending', pending);
    const match = get('match', null);
    if (fits(match)) set('match', { ...match, board: id });
    const moves = get('moves', []);
    set('moves', [...moves, { n: Math.max(0, ...moves.map(o => o.n)) + 1, id, start, end, only }]);
  }
  // This board goes on the wall from `since` (ms), or from now if null, and every board
  // currently up comes down at the same moment so only one board is active at once.
  // From a date, the games since then that were on the boards coming down (or on none) move to this one.
  // Calling putUp with a date on the board already on the wall backdates its start and carries every
  // game from that date onward across to it.
  function putUp(id, since = null) {
    const target = boardsNow().find(b => b.id === id);
    if (!target) throw new Error('no such board');
    const at = since ?? Date.now();
    const others = boardsNow().filter(b => b.id !== id && b.down == null);
    const alreadyWall = target.down == null;
    if (alreadyWall && !others.length && since == null) return;
    changeBoard(id, { up: since != null ? at : (alreadyWall && target.up != null ? target.up : at), down: null, retired: false });
    if (since != null) moveGames(id, since, null, alreadyWall ? null : [...others.map(o => o.id), null]);
  }
  // This board was the one played on before `until`: every game from before then moves to it.
  function playedBefore(id, until) {
    const b = boardsNow().find(o => o.id === id);
    if (!b) throw new Error('no such board');
    if (b.down === 0) changeBoard(id, { down: until });  // (never put up: it was played on until then)
    moveGames(id, null, until, null);
  }

  const plain = v => v && typeof v === 'object' && !Array.isArray(v);
  // What differs between two settings blobs: [key] or, inside a map such as flags, [key, entry] (its first ones too).
  function changedPaths(was, now) {
    const a = plain(was) ? was : {}, b = plain(now) ? now : {}, out = [];
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue;
      const before = a[k] ?? {};
      if (plain(before) && plain(b[k])) {
        for (const e of new Set([...Object.keys(before), ...Object.keys(b[k])])) {
          if (JSON.stringify(before[e]) !== JSON.stringify(b[k][e])) out.push([k, e]);
        }
      } else out.push([k]);
    }
    return out;
  }
  const addPaths = (list, more) => [...list, ...more.filter(m => !list.some(l => JSON.stringify(l) === JSON.stringify(m)))];
  // What was changed here (settingsChanged, above). What a version up to 2.12 noted is put right the first time it is read:
  // a device's first save noted all that the app starts with as well (the caller, off), which is nobody's choice where the
  // server's settings have not been seen yet; and it noted a map whole where one entry was new.
  // A device last used on 2.11 or before has no list at all: all it had still to send counts as changed there, as which part
  // of it was can't be told any more. (What only the server has stays. `recent` comes with the server's settings, only.)
  const note = list => { set('settingsChanged', list); set('settingsNoted', list); };
  function noted() {
    const mine = get('settings', starts) ?? {}, kept = get('settingsChanged', null);
    const list = kept ?? (get('dirty', {}).settings ? Object.keys(mine).filter(k => k !== 'saves').map(k => [k]) : []);
    const ours = new Set(get('settingsNoted', []).map(path => JSON.stringify(path)));
    if (list.every(path => ours.has(JSON.stringify(path)))) return list;
    const seen = get('settingsRev', null) != null || (!kept && get('recent', null) != null);
    note(list.flatMap(path => {
      const [k, entry] = path;
      if (entry !== undefined || ours.has(JSON.stringify(path))) return [path];
      if (!seen && k in (starts ?? {}) && JSON.stringify(mine[k]) === JSON.stringify(starts[k])) return [];
      return plain(mine[k]) ? Object.keys(mine[k]).map(e => [k, e]) : [path];
    }));
    return get('settingsChanged', []);
  }
  // `changes` (paths, with their values in `mine`), put on another copy of the settings.
  function putOn(blob, changes, mine) {
    for (const [k, sub] of changes) {
      if (sub === undefined) {
        if (k in mine) blob[k] = mine[k]; else delete blob[k];
        continue;
      }
      const map = plain(blob[k]) ? { ...blob[k] } : {};
      if (plain(mine[k]) && sub in mine[k]) map[sub] = mine[k][sub]; else delete map[sub];
      blob[k] = map;
    }
    return blob;
  }
  // The settings as the app still has them, once a sync going on has put the server's in the store: the app takes those
  // in when it is over (`changed`). Saved before that, its older copy is one change, not all that differs from the
  // server's: the rest of it would put back what other devices have changed.
  let older = null;
  const took = value => { older ??= get('settings', starts) ?? {}; set('settings', value); };
  function saveSetting(key, value) {
    if (key === 'settings') {
      const changes = changedPaths(older ?? get('settings', starts), value);
      note(addPaths(noted(), changes));
      if (older) {
        older = JSON.parse(JSON.stringify(value));  // (the app goes on changing the one it has)
        value = putOn({ ...get('settings', {}) }, changes, value);
      }
    }
    set(key, value);
    set('dirty', { ...get('dirty', {}), [key]: true });
  }
  function saveMatch(match) {
    set('pending', { ...get('pending', {}), [match.id]: { seq: match.seq, m: match } });
  }
  // A game that was quit: the server is told to forget it.
  function quitMatch(match) {
    const doubles = get('dailyDoubles', []);
    for (const focus of doubles) {
      if (focus.results.some(r => r.id === match.id)) {
        focus.results = focus.results.filter(r => r.id !== match.id);
        set('dailyDoubles', doubles);
      }
    }
    const results = get('practiceResults', []);
    if (results.some(r => r.id === match.id)) set('practiceResults', results.filter(r => r.id !== match.id));
    set('pending', { ...get('pending', {}), [match.id]: { seq: (match.seq || 0) + 1, quit: true } });
  }

  // ---------- tournaments ----------
  // Saved whole, with a seq one more than before, so the server keeps the newest copy.
  const byCreated = list => list.sort((a, b) => b.created - a.created || (a.id < b.id ? -1 : 1));
  // Whether a record is a tournament the app can read: every screen that lists them reads their players
  // and their matches. One without them (made by hand, or by a version still to come; the server refuses
  // them too, db.py) is left out here, where the app gets its tournaments, so it can never stop a screen
  // being drawn.
  const things = list => Array.isArray(list) && list.every(x => x && typeof x === 'object');
  const sound = t => !!t && typeof t === 'object' && things(t.data?.entrants) && things(t.data?.slots);
  const tournaments = () => get('tournaments', []).filter(sound);
  // A list of them written out the same whatever order each record's fields are in (the server's copy
  // has them in its own), to tell whether two lists are the same.
  const written = list => JSON.stringify(list, (key, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v));
  const tournament = id => tournaments().find(t => t.id === id) ?? null;
  function saveTournament(t) {
    const seq = Math.max(t.seq ?? 0, tournament(t.id)?.seq ?? 0) + 1;
    set('tournaments', byCreated([...tournaments().filter(o => o.id !== t.id), { ...t, seq }]));
    set('tournamentsq', [...get('tournamentsq', []).filter(id => id !== t.id), t.id]);
  }

  // How many changes have not reached the server yet, and how many of them are games.
  const waiting = () => get('ops', []).length + get('dartsq', []).length + get('boardsq', []).length + get('moves', []).length
    + get('tournamentsq', []).length
    + Object.keys(get('dirty', {})).length
    + Object.keys(get('pending', {})).length;
  const waitingGames = () => Object.values(get('pending', {})).filter(i => !i.quit).length;
  // Those games as history entries, each with its players' ids: what the server's history hasn't got
  // yet, for working out achievements (achievements.js).
  const waitingSheets = () => Object.values(get('pending', {})).filter(i => i.m)
    .map(i => ({ sheet: matchSheet(i.m), ids: i.m.playerIds }));

  // Finished games, newest first: the ones still waiting here, then the server's list.
  function recent(limit = 8) {
    const mine = Object.entries(get('pending', {})).flatMap(([id, item]) => {
      if (!item.m) return [];
      const s = compute(item.m);
      if (s.winner == null) return [];
      return [{
        id, game: gameById(item.m.gameId).name, when: item.m.log.at(-1)?.ts ?? item.m.started,
        players: item.m.players, winner: s.winner >= 0 ? winners(s) : null, duration: elapsed(item.m, s), waiting: true,
      }];
    });
    return [...mine, ...get('recent', []).filter(r => !mine.some(m => m.id === r.id))]
      .sort((a, b) => b.when - a.when).slice(0, limit);
  }

  // The scoresheet of a game still waiting here to be sent, or null.
  function sheet(id) {
    const item = get('pending', {})[id];
    return item?.m ? matchSheet(item.m) : null;
  }

  // ---------- sending to the server ----------
  // The server has numbered a player who was made offline: swap the number everywhere.
  function remap(old, id) {
    const mine = get('players', []).find(p => p.id === old);
    const others = get('players', []).filter(p => p.id !== old && p.id !== id);
    set('players', byName(mine ? [...others, { ...mine, id }] : others));
    remapKept(old, id);
  }
  // ... in all that is kept of theirs, but for the settings (the app does those: `remapped`, above).
  function remapKept(old, id) {
    const swap = ids => ids.map(i => i === old ? id : i);
    set('darts', get('darts', []).map(d => d.player === old ? { ...d, player: id } : d));
    const setup = get('setup', null);
    if (setup?.players?.includes(old) || setup?.darts?.[old]) {
      const darts = { ...setup.darts };
      if (old in darts) { darts[id] = darts[old]; delete darts[old]; }
      saveSetting('setup', { ...setup, players: swap(setup.players ?? []), darts });
    }
    const match = get('match', null);
    if (match?.playerIds?.includes(old)) set('match', { ...match, playerIds: swap(match.playerIds) });
    const pending = get('pending', {});
    for (const item of Object.values(pending)) {
      if (item.m) item.m.playerIds = swap(item.m.playerIds);
      else if (item.players) item.players = swap(item.players);
    }
    set('pending', pending);
    set('tournaments', tournaments().map(t => remapIds(t, old, id)));
    set('ops', get('ops', []).map(o => o.id === old ? { ...o, id } : o));
  }
  // The server will never accept this new player: drop them and what depends on them.
  function forget(id) {
    set('players', get('players', []).filter(p => p.id !== id));
    set('ops', get('ops', []).filter(o => o.id !== id));
    const theirs = get('darts', []).filter(d => d.player === id).map(d => d.id);
    set('darts', get('darts', []).filter(d => d.player !== id));
    set('dartsq', get('dartsq', []).filter(q => !theirs.includes(q)));
    const pending = get('pending', {});
    for (const [key, item] of Object.entries(pending)) if (idsOf(item).includes(id)) delete pending[key];
    set('pending', pending);
    // a tournament they are in can never be sent either, like their games
    const gone = tournaments().filter(t => t.data.entrants.some(e => e.id === id)).map(t => t.id);
    set('tournaments', tournaments().filter(t => !gone.includes(t.id)));
    set('tournamentsq', get('tournamentsq', []).filter(q => !gone.includes(q)));
  }

  async function pushPlayers(report) {
    for (;;) {
      const op = get('ops', [])[0];
      if (!op) return;
      try {
        if (op.op === 'add') {
          let p;
          try { p = await api('/players', 'POST', op.bot ? { name: op.name, bot: op.bot } : { name: op.name }); } catch (e) {
            // The name is already on the server (added from another device, or our
            // own earlier try got there but its reply didn't): use that player.
            if (e.status !== 400) throw e;
            p = (await api('/players')).find(o => same(o.name, op.name));
            if (!p) throw e;
          }
          remap(op.id, p.id);
          report.remapped.push([op.id, p.id]);
          set('renumbered', report.remapped);
          renumbered(op.id, p.id);
        } else if (op.id > 0) {
          const rename = op.op === 'rename';
          await api(`/players/${op.id}`, rename ? 'PATCH' : 'DELETE', rename ? { name: op.name } : undefined);
        }
      } catch (e) {
        if (!refused(e)) throw e;
        if (op.op === 'add') forget(op.id);  // other refusals: the server's list puts things right
      }
      set('ops', get('ops', []).filter(o => o.n !== op.n));
    }
  }

  async function pushDarts() {
    const now = id => get('darts', []).find(o => o.id === id);
    for (const id of get('dartsq', [])) {
      const d = now(id);
      if (d?.player < 0) continue;  // their player is still waiting for a number
      if (d) try {
        await api(`/darts/${id}`, 'PUT', { player: d.player, name: d.name, grams: d.grams, created: d.created, retired: d.retired, details: d.details ?? null });
      } catch (e) {
        if (!refused(e)) throw e;  // refused: the server's list puts it right
      }
      // Sent, unless it was changed again meanwhile: then it goes next time.
      if (JSON.stringify(now(id)) === JSON.stringify(d)) set('dartsq', get('dartsq', []).filter(o => o !== id));
    }
  }

  async function pushBoards() {
    const now = id => boardsNow().find(o => o.id === id);
    for (const id of get('boardsq', [])) {
      const b = now(id);
      try {
        const placed = get('boardsup', []).includes(id);
        if (b) await api(`/boards/${id}`, 'PUT', { brand: b.brand, model: b.model, bought: b.bought, notes: b.notes, created: b.created, rotations: b.rotations ?? [], wear_limit: b.wear_limit ?? null, ...(placed && { up: b.up, down: b.down, retired: !!b.retired }) });
        else await api(`/boards/${id}`, 'DELETE');
      } catch (e) {
        if (!refused(e)) throw e;  // refused: the server's list puts it right
      }
      if (JSON.stringify(now(id)) === JSON.stringify(b)) {
        set('boardsq', get('boardsq', []).filter(o => o !== id));
        set('boardsup', get('boardsup', []).filter(o => o !== id));
      }
    }
    for (;;) {
      const mv = get('moves', [])[0];
      if (!mv) return;
      try { await api(`/boards/${mv.id}/games`, 'POST', { start: mv.start, end: mv.end, only: mv.only }); } catch (e) {
        if (!refused(e)) throw e;
      }
      set('moves', get('moves', []).filter(o => o.n !== mv.n));
    }
  }

  // The settings as sent: without the careers (and resets) of players still waiting for a number (a
  // guest's, say), which mean nothing to the server. This device keeps them until they are moved to
  // the player's number (screens/career.js, careerRemapped), and a copy from the server keeps them too.
  const sendable = s => {
    if (!s || !(s.careers || s.careerResets)) return s;
    const out = { ...s };
    for (const k of ['careers', 'careerResets']) if (s[k]) out[k] = numbered(s[k]);
    return out;
  };
  const withUnsent = (s, local) => {
    const careers = unnumbered(local?.careers), careerResets = unnumbered(local?.careerResets);
    if (!Object.keys(careers).length && !Object.keys(careerResets).length) return s;
    return { ...s, careers: { ...s.careers, ...careers }, careerResets: { ...s.careerResets, ...careerResets } };
  };

  const SAVES = 50;  // how many ids of saves the blob keeps
  const unlisted = s => { if (!s?.saves) return s; const { saves, ...rest } = s; return rest; };
  // The save whose answer never came is in the server's copy: it got there, and any difference since is newer.
  const landed = theirs => { const sent = get('settingsSent', null); return !!sent && !!theirs?.saves?.includes?.(sent.id); };
  // Take the server's copy (its answer to GET /settings) and put on it only what was changed here: since the
  // save that landed, if one did, or else since the last one it answered.
  function rebase(now) {
    const local = get('settings', null) ?? {};
    const changes = landed(now?.settings) ? changedPaths(get('settingsSent').value, local) : noted();
    took(withUnsent(putOn(plain(now?.settings) ? { ...unlisted(now.settings) } : {}, changes, local), local));
    note(changes);
    set('settingsRev', now?.settings_rev ?? null);
    set('settingsSent', null);
  }

  async function pushSettings() {
    for (const key of Object.keys(get('dirty', {}))) {
      // Marked as changed here until the server has answered: the app can be closed or reloaded while this is
      // being sent, and the next load would otherwise take the server's old copy for the newest.
      let sending = null;  // the copy last sent, as text
      const answered = () => {
        const now = get(key, null);
        const more = JSON.stringify(now) !== sending;  // changed again meanwhile: that goes next time
        if (key === 'settings') set('settingsSent', null);
        if (key === 'settings') note(more ? changedPaths(JSON.parse(sending), now) : []);
        if (more) return;
        const dirty = get('dirty', {});
        delete dirty[key];
        set('dirty', dirty);
      };
      try {
        // Careers are not ours to overwrite whole: another device may have played on since this one
        // last heard (career.js, mergeCareers). The rest of the settings are this device's, as sent.
        const send = async () => {
          let theirs = null, heard = false;
          if (key === 'settings') {
            try {
              const now = await api('/settings');
              theirs = now?.settings ?? null;
              heard = true;
              // No revision: the server's copy has never been here. A guest, say, who has just signed in to the account
              // they had: what they changed goes on its settings, and not all of theirs in place of them.
              // (Nothing changed here, and nothing there yet: then this device's go up as they are.)
              const unseen = theirs && get('settingsRev', null) == null && (noted().length > 0 || Object.keys(unlisted(theirs)).length > 0);
              if (unseen || landed(theirs)) rebase(now);
            } catch (e) { if (!refused(e)) throw e; }
            const local = get(key, null);
            if (heard && local) {  // (none there yet: one that has moved is the player's own from here on, as well)
              const merged = mergeCareers(local, theirs);
              for (const k of Object.keys(merged)) if (!Object.keys(merged[k]).length && !(k in local)) delete merged[k];
              took({ ...local, ...merged });
            }
          }
          const rev = key === 'settings' ? get('settingsRev', null) : null;
          const value = get(key, null);
          sending = JSON.stringify(value);
          let body = value;
          if (key === 'settings' && value) {
            // (the same again, its answer still not in, goes under the same id)
            const last = get('settingsSent', null);
            const id = last && JSON.stringify(last.value) === sending ? last.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
            set('settingsSent', { id, value });
            body = { ...sendable(value), saves: [...(Array.isArray(theirs?.saves) ? theirs.saves : []).filter(o => o !== id), id].slice(-SAVES) };
          }
          const sent = await api(`/settings/${key}`, 'PUT', { value: body, ...(rev != null ? { rev } : {}) });
          if (key === 'settings' && sent?.rev != null) set('settingsRev', sent.rev);
        };
        try { await send(); } catch (e) {
          if (key !== 'settings' || e.status !== 409) throw e;
          // Saved from before another device's change (or a sync's): take the server's copy and put only
          // what was changed here on it, then send once more.
          rebase(await api('/settings'));
          await send();
        }
        answered();
      } catch (e) {
        if (!refused(e)) throw e;  // not reached: still to send
        if (key !== 'settings' || e.status !== 409) answered();  // refused: it never will be accepted
      }
    }
  }

  async function pushMatches(report) {
    for (const id of Object.keys(get('pending', {}))) {
      const item = get('pending', {})[id];
      if (!item) continue;
      const body = item.quit ? null : item.m ? matchBody(item.m) : item;
      if (body?.players.some(p => p < 0)) continue;  // a player still waiting for a number
      try { await api(`/matches/${id}`, body ? 'PUT' : 'DELETE', body ?? undefined); } catch (e) {
        if (!refused(e)) throw e;  // not reached: keep it. Refused: it never will be accepted.
      }
      report.sent++;
      if (!body || body.winner != null || body.finished) report.pull = true;  // the list of finished games changed
      const now = get('pending', {});
      if (now[id]?.seq === item.seq) { delete now[id]; set('pending', now); }  // unless it changed meanwhile
    }
  }

  async function pushTournaments() {
    for (const id of get('tournamentsq', [])) {
      const t = tournament(id);
      if (t?.data.entrants.some(e => e.id < 0)) continue;  // a player still waiting for a number
      if (t) try {
        const { seq, name, data, created, finished, abandoned, winner } = t;
        await api(`/tournaments/${id}`, 'PUT', { seq, name, data, created, finished, abandoned, winner });
      } catch (e) {
        if (!refused(e)) throw e;
        // A server too old to know them: kept to send once it does. (One still running the code from before
        // them answers 405: an address it has never heard of falls to the app's own files, which take no PUT.)
        if (e.status === 404 || e.status === 405) continue;
        // other refusals: it never will be accepted, and stays on this device only
      }
      // Sent, unless it was changed again meanwhile: then it goes next time.
      if (tournament(id)?.seq === t?.seq) set('tournamentsq', get('tournamentsq', []).filter(o => o !== id));
    }
  }

  // The server's copy replaces ours, except for anything changed here since we sent.
  // Gives back whether that changed the tournaments here (see `changed`, above).
  async function pull() {
    let cupsChanged = false;
    const older = e => { if (refused(e)) return null; throw e; };  // (a server too old to know them: keep ours)
    const [players, saved, games, darts, boards, cups, wear] = await Promise.all([api('/players'), api('/settings'), api('/matches?limit=8'),
      api('/darts').catch(older), api('/boards').catch(older), api('/tournaments').catch(older), api('/boards/wear').catch(() => null)]);
    if (wear && typeof wear === 'object') set('boardWear', wear);
    if (!get('ops', []).length) set('players', players);
    if (darts) {
      const q = get('dartsq', []), mine = get('darts', []).filter(d => q.includes(d.id));
      set('darts', [...darts.filter(d => !q.includes(d.id)), ...mine]);
    }
    if (boards) {
      const q = get('boardsq', []), mine = boardsNow().filter(b => q.includes(b.id));
      set('boards', [...boards.filter(b => !q.includes(b.id)), ...mine].sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1)));
    }
    if (cups) {
      // (none is ever deleted, so one the server hasn't got is kept: still to send, or refused. And one of
      // the server's that is no tournament, see `sound`, counts as one it hasn't got.)
      const theirs = cups.filter(sound);
      const q = get('tournamentsq', []), mine = tournaments().filter(t => q.includes(t.id) || !theirs.some(c => c.id === t.id));
      const was = tournaments(), now = byCreated([...theirs.filter(t => !mine.some(m => m.id === t.id)), ...mine]);
      cupsChanged = written(was) !== written(now);
      set('tournaments', now);
    }
    const dirty = get('dirty', {});
    for (const key of ['settings', 'setup']) if (saved[key] && !dirty[key]) {
      if (key === 'setup') { set(key, saved[key]); continue; }
      took(withUnsent(unlisted(saved[key]), get(key, null)));
      set('settingsRev', saved.settings_rev ?? null);
    }
    if (saved.onlinePlayers) set('onlinePlayers', saved.onlinePlayers);
    set('recent', games);
    return cupsChanged;
  }

  async function pullOnlinePending(report) {
    let res;
    try {
      res = await api('/rooms/pending');
    } catch (e) {
      if (refused(e)) return;  // home server or older host without online rooms
      throw e;
    }
    const list = Array.isArray(res?.rooms) ? res.rooms : [];
    if (!list.length) return;
    let persisted = 0;
    let createdAny = false;
    // Whose seat is whose goes by account, never by name: two people can share one. Mine is the player who is my
    // account (they are renamed together, server/host.py holder_of); the others are remembered in `onlinePlayers`,
    // {account id: player id}, so somebody met again keeps their player, and a namesake at home is left alone.
    let me = null;
    try { me = (await api('/me'))?.account ?? null; } catch (e) { if (!refused(e)) throw e; }
    const met = { ...get('onlinePlayers', {}) };
    for (const room of list) {
      if (!room?.id) continue;
      if (!Array.isArray(room.log) || room.log.length === 0 || room.status === 'disputed') {
        try { await api(`/rooms/${encodeURIComponent(room.id)}/ack`, 'POST'); } catch (e) { if (!refused(e)) throw e; }
        continue;
      }
      const seats = Array.isArray(room.seats) ? room.seats : [];
      const usedIds = new Set();
      const seatIds = [];
      let addedHere = false;
      const isMe = seat => !!me && seat?.controllerAccountId === me.id && !seat.isGuest;
      const people = () => get('players', []).filter(p => !p.bot);
      const metAs = seat => (!me || seat?.controllerAccountId === me.id || !seat?.controllerAccountId ? null
        : seat.isGuest ? `${seat.controllerAccountId}:${cleanName(seat.displayName ?? '').toLowerCase()}` : seat.controllerAccountId);
      if (seats.some(isMe)) {
        const mine = people().find(p => same(p.name, cleanName(me.nickname).slice(0, 16).trim()))
          ?? people().filter(p => p.id > 0).sort((a, b) => a.id - b.id)[0];
        if (mine) usedIds.add(mine.id);
      }
      const myPlayer = [...usedIds][0] ?? null;
      for (const seat of seats) {
        const known = isMe(seat) ? myPlayer : people().find(p => p.id === met[metAs(seat)])?.id;
        if (known != null) {
          usedIds.add(known);
          seatIds.push(known);
          continue;
        }
        const base = cleanName(seat?.displayName || 'Player').slice(0, 16) || 'Player';
        let chosenId = null;
        for (let n = 1; n <= 20; n++) {
          const suffix = n === 1 ? '' : ` ${n}`;
          const cand = `${base.slice(0, 16 - suffix.length).trim()}${suffix}`.trim() || `Player ${n}`;
          const existing = get('players', []).find(p => same(p.name, cand));
          if (existing) {
            if (!existing.bot && !usedIds.has(existing.id) && !metAs(seat)) {
              chosenId = existing.id;
              break;
            }
            continue;
          }
          const created = addPlayer(cand);
          // Somebody the site found for them ("Find a match") is in the game like a player who was removed since, by name,
          // and never one of their own: every such match brings another.
          if (metAs(seat) && isRandomMatch(room)) removePlayer(created.id);
          chosenId = created.id;
          addedHere = true;
          createdAny = true;
          break;
        }
        if (chosenId == null) break;
        usedIds.add(chosenId);
        seatIds.push(chosenId);
      }
      if (seatIds.length !== seats.length) continue;
      if (addedHere) await pushPlayers(report);
      const remapped = new Map(report.remapped);
      const resolvedIds = seatIds.map(id => {
        let cur = id;
        while (remapped.has(cur)) cur = remapped.get(cur);
        return cur;
      });
      if (resolvedIds.some(id => id < 0)) continue;
      const newlyMet = isRandomMatch(room) ? [] : seats.map((s, i) => [metAs(s), resolvedIds[i]]).filter(([key, id]) => key && met[key] !== id);
      if (newlyMet.length) {
        Object.assign(met, Object.fromEntries(newlyMet));
        set('onlinePlayers', met);
        try { await api('/settings/onlinePlayers', 'PUT', { value: met }); } catch (e) { if (!refused(e)) throw e; }
      }
      const m = roomToMatch(room);
      m.playerIds = resolvedIds;
      m.seq = Math.max(1, room.seq || 0);
      m.opts = {
        ...(m.opts ?? {}),
        onlineRoomId: room.id,
        onlineSeats: seats.map(s => ({
          seat: s.seat,
          displayName: s.displayName,
          inputMode: s.inputMode,
          isGuest: !!s.isGuest,
        })),
      };
      const end = onlineEnd(room);
      if (end) m.opts.onlineEnd = { how: end.how };
      const body = matchBody(m);
      if (end?.how === 'forfeit') { body.winner = end.winner; body.finished = true; }
      else if (end) body.winner = null;
      try {
        await api(`/matches/${encodeURIComponent(room.id)}`, 'PUT', body);
        persisted++;
        report.sent++;
      } catch (e) {
        if (!refused(e)) throw e;
      }
      try {
        await api(`/rooms/${encodeURIComponent(room.id)}/ack`, 'POST');
      } catch (e) {
        if (!refused(e)) throw e;
      }
    }
    if (persisted > 0) {
      set('recent', await api('/matches?limit=8'));
      if (createdAny && !get('ops', []).length) set('players', await api('/players'));
    }
  }

  // One sync runs at a time; asking again while one is running queues another
  // straight after it. Resolves true if the server was reached and took everything;
  // with withPull, not before the server's copy has been fetched as well.
  let running = null, pulling = false, again = false, wantPull = false;
  function sync(withPull = false) {
    wantPull ||= withPull;
    if (running) { again = true; return withPull && !pulling ? running.then(() => running) : running; }
    pulling = wantPull;
    // (renumbered: the app was closed before the sync that numbered them was over)
    const report = { remapped: get('renumbered', []), sent: 0, pull: wantPull, pulled: false, tournaments: false };
    wantPull = false;
    running = (async () => {
      try {
        await pushPlayers(report);
        await pushDarts();
        await pushBoards();
        await pushSettings();
        await pushMatches(report);
        await pushTournaments();
        if (report.pull) {
          report.tournaments = await pull();
          await pullOnlinePending(report);
          report.pulled = true;
        }
        return true;
      } catch {
        wantPull ||= report.pull;  // still owed, next time the server answers
        return false;
      } finally {
        running = older = null;
        // The app goes by the old numbers until now: what was begun by one meanwhile is that player's all the same.
        for (const [old, id] of report.remapped) { remapKept(old, id); renumbered(old, id); }
        if (report.remapped.length) set('renumbered', []);
        changed(report);
        if (again) { again = false; sync(); }
      }
    })();
    return running;
  }

  return { addPlayer, renamePlayer, renameUnsent, removePlayer, addDarts, changeDarts, addBoard, changeBoard, rotateBoard, boardWear, pendingBoardThrows, removeBoard, putUp, playedBefore, wallBoard, saveTournament, tournaments, tournament, saveSetting, saveMatch, quitMatch, waiting, waitingGames, waitingSheets, recent, sheet, sync };
}
