// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Offline-first saving (web/sync.js) against a pretend server that can be switched off.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanBoard, cleanDetails, createSync, matchBody, matchSheet } from '../web/sync.js';
import { request } from '../web/api.js';
import { newMatch } from '../web/engine.js';
import { DEVICE_KEYS } from '../web/account.js';

// more: anything else createSync is to be given.
function rig(more = {}) {
  const kept = new Map();
  const store = {
    get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d,
    set: (k, v) => kept.set(k, JSON.stringify(v)),
  };
  const srv = { up: false, players: [], settings: {}, matches: new Map(), darts: new Map(), boards: new Map(), noBoards: false, tournaments: new Map(), noTournaments: false, calls: [], nextId: 1 };
  const refuse = (status, msg) => { throw Object.assign(new Error(msg), { status }); };
  async function api(path, method = 'GET', body) {
    if (!srv.up) throw new TypeError('Failed to fetch');
    srv.calls.push(`${method} ${path}`);
    srv.heard?.(`${method} ${path}`);  // something done here while the server is being asked
    const id = +path.split('/')[2];
    if (path === '/players' && method === 'GET') return srv.players.filter(p => !p.gone).map(({ gone, ...p }) => p)
      .sort((a, b) => a.name.localeCompare(b.name));
    if (path === '/players' && method === 'POST') {
      if (srv.noAdd?.includes(body.name)) refuse(422, 'the server will not take this player');
      const old = srv.players.find(p => p.name.toLowerCase() === body.name.toLowerCase());
      if (old && !old.gone) refuse(400, 'there is already a player called ' + old.name);
      if (old) { old.gone = false; return { id: old.id, name: old.name }; }
      srv.players.push({ id: srv.nextId++, name: body.name, ...(body.bot ? { bot: body.bot } : {}) });
      return { ...srv.players.at(-1) };
    }
    if (path.startsWith('/players/')) {
      const p = srv.players.find(o => o.id === id);
      if (!p) refuse(404, 'no such player');
      if (method === 'PATCH') p.name = body.name; else p.gone = true;
      return { id, name: p.name };
    }
    if (path === '/darts') return [...srv.darts.values()];
    if (path.startsWith('/darts/')) {
      if (!srv.players.some(p => p.id === body.player)) refuse(400, 'unknown player id');
      const key = path.split('/')[2], old = srv.darts.get(key);
      if (old && old.player !== body.player) refuse(400, 'those darts belong to another player');
      srv.darts.set(key, { id: key, ...body });
      return srv.darts.get(key);
    }
    if (path.startsWith('/boards')) {
      if (srv.noBoards) refuse(404, 'Not Found');
      const key = path.split('/')[2];
      if (!key) return [...srv.boards.values()];
      if (path.endsWith('/games')) {
        if (!srv.boards.has(key)) refuse(404, 'no such board');
        let moved = 0;
        for (const m of srv.matches.values()) {
          if ((body.start == null || m.started >= body.start) && (body.end == null || m.started < body.end)
            && (!body.only || body.only.includes(m.board ?? null)) && m.board !== key) { m.board = key; moved++; }
        }
        return { moved };
      }
      if (method === 'DELETE') {
        if ([...srv.matches.values()].some(m => m.board === key)) refuse(400, 'games were played on this board');
        srv.boards.delete(key); return null;
      }
      const placed = 'down' in body, was = srv.boards.get(key);
      if (placed && body.down == null) for (const b of srv.boards.values()) if (b.down == null && b.id !== key) b.down = body.up;
      srv.boards.set(key, { id: key, ...(placed ? {} : { up: was?.up ?? null, down: was?.down ?? 0 }), ...body });
      return srv.boards.get(key);
    }
    if (path.startsWith('/tournaments')) {
      const key = path.split('/')[2];
      // (a server from before tournaments, as it really answers: the list is not found, and a PUT to an
      // address it has never heard of falls to the app's own files, which take no PUT)
      if (srv.noTournaments) refuse(...(key ? [405, 'Method Not Allowed'] : [404, 'Not Found']));
      if (!key) return [...srv.tournaments.values()].sort((a, b) => (b?.created ?? 0) - (a?.created ?? 0));
      if (body.data.entrants.some(e => !srv.players.some(o => o.id === e.id))) refuse(400, 'unknown player id');
      if (!(srv.tournaments.get(key)?.seq >= body.seq)) srv.tournaments.set(key, { id: key, ...body });
      return { ok: true };
    }
    if (path === '/settings') return srv.rev == null ? srv.settings : { ...srv.settings, settings_rev: srv.rev };
    if (path.startsWith('/settings/')) {
      // (with srv.rev set, the server numbers the settings blob and refuses a save from before the latest, as data_api.py does)
      if (srv.rev != null && path === '/settings/settings') {
        if (body.rev != null && body.rev < srv.rev) refuse(409, 'settings changed elsewhere');
        srv.settings.settings = body.value; srv.rev++; return { ok: true, rev: srv.rev };
      }
      srv.settings[path.split('/')[2]] = body.value; return { ok: true };
    }
    if (path.startsWith('/matches?')) return [...srv.matches].filter(([, m]) => m.winner != null || m.finished)
      .map(([id, m]) => ({ id, game: m.game_name, when: 5, players: [], winner: m.winner != null ? 'x' : null, duration: m.duration }));
    if (path.startsWith('/matches/')) {
      const key = path.split('/')[2];
      if (method === 'DELETE') { srv.matches.delete(key); return { ok: true }; }
      if (body.players.some(p => !srv.players.some(o => o.id === p))) refuse(400, 'unknown player id');
      const was = srv.matches.get(key);
      if (!(was?.seq >= body.seq)) srv.matches.set(key, { ...body, board: was?.board ?? body.board });
      return { ok: true };
    }
    if (path === '/rooms/pending') refuse(404, 'Not Found');
    throw new Error('unexpected ' + path);
  }
  const reports = [];
  return { store, srv, reports, api, data: createSync({ store, api, changed: r => reports.push(r), ...more }) };
}
const D = (seg, mult = 1, ts = 1000) => ({ t: 'dart', seg, mult, ts });
function game(id, playerIds, names, log) {
  return { ...newMatch('x01', names, { start: 101, out: 'double' }), id, playerIds, seq: 1, log, started: 0 };
}

test('a computer player keeps its level through the server numbering it', async () => {
  const { store, srv, data } = rig();
  const sam = data.addPlayer('Sam'), bot = data.addPlayer('Bot 7', 7);
  assert.deepEqual(bot, { id: -2, name: 'Bot 7', bot: 7 });
  const m = { ...game('m1', [sam.id, bot.id], ['Sam', 'Bot 7'], [D(20, 3)]), bots: [null, 7] };
  store.set('match', m);
  data.saveMatch(m);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(srv.players, [{ id: 1, name: 'Sam' }, { id: 2, name: 'Bot 7', bot: 7 }]);
  assert.deepEqual(store.get('players'), [{ id: 2, name: 'Bot 7', bot: 7 }, { id: 1, name: 'Sam' }]);
  assert.deepEqual(store.get('match').playerIds, [1, 2]);
  assert.deepEqual(store.get('match').bots, [null, 7]);
  assert.deepEqual(srv.matches.get('m1').players, [1, 2]);
});

test('a game in progress hears of a player\'s new number at once: a dart thrown before the sync is over keeps it', async () => {
  // The app's own copy of the game in progress (app.js, `match`): saved whole after every dart
  // (queueSync), and picked up again from the store when sync says a player has been numbered.
  let mine;
  const { store, srv, data } = rig({ renumbered: () => { mine = store.get('match', null); } });
  const save = () => { mine.seq++; store.set('match', mine); data.saveMatch(mine); };
  const sam = data.addPlayer('Sam'), bot = data.addPlayer('Bot 7', 7);
  mine = { ...game('m1', [sam.id, bot.id], ['Sam', 'Bot 7'], [D(20, 3)]), bots: [null, 7] };
  save();
  srv.up = true;
  const syncing = data.sync(true);
  while (store.get('ops', []).length) await null;  // the server has numbered them both; the rest of the sync is still to come
  assert.deepEqual(store.get('match').playerIds, [1, 2]);
  mine.log.push(D(19));  // the next dart lands meanwhile
  save();
  await syncing;
  await data.sync();
  assert.deepEqual(store.get('match').playerIds, [1, 2], 'the old numbers are not put back');
  assert.equal(data.waiting(), 0, 'so the game is not left waiting for ever');
  assert.deepEqual([srv.matches.get('m1').players, srv.matches.get('m1').log.length], [[1, 2], 2], 'and the server has it, dart and all');
});

test('offline: players, settings and a whole game are kept, then reach the server in order', async () => {
  const { store, srv, data, reports } = rig();
  const sam = data.addPlayer('  Sam   C ');
  assert.deepEqual(sam, { id: -1, name: 'Sam C' });
  const alex = data.addPlayer('Alex');
  assert.equal(alex.id, -2);
  assert.throws(() => data.addPlayer('sam c'), /already a player/);
  assert.throws(() => data.addPlayer('x'.repeat(17)), /1 to 16/);
  data.renamePlayer(alex.id, 'Alexa');
  data.saveSetting('setup', { gameId: 'x01', players: [sam.id, alex.id], opts: {} });
  // Sam wins 101: T20, 9, D16
  const m = game('m1', [sam.id, alex.id], ['Sam C', 'Alexa'], [D(20, 3), D(9), D(16, 2, 61000)]);
  store.set('match', m);
  data.saveMatch(m);

  assert.equal(await data.sync(true), false);  // no server
  assert.equal(data.waiting(), 5);             // 3 player changes, the setup, the game
  assert.deepEqual(data.recent().map(r => [r.id, r.winner, r.duration, r.waiting]), [['m1', 'Sam C', 61000, true]]);
  assert.deepEqual(store.get('players').map(p => p.name), ['Alexa', 'Sam C']);

  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(data.waiting(), 0);
  assert.deepEqual(srv.players, [{ id: 1, name: 'Sam C' }, { id: 2, name: 'Alexa' }]);
  assert.deepEqual(srv.settings.setup.players, [1, 2]);  // the server's numbers, not the made-up ones
  assert.deepEqual(srv.matches.get('m1').players, [1, 2]);
  assert.equal(srv.matches.get('m1').winner, 0);
  assert.equal(srv.matches.get('m1').throws.length, 3);
  assert.deepEqual(store.get('players'), [{ id: 2, name: 'Alexa' }, { id: 1, name: 'Sam C' }]);
  assert.deepEqual(store.get('match').playerIds, [1, 2]);
  assert.deepEqual(reports.at(-1).remapped, [[-1, 1], [-2, 2]]);
  assert.deepEqual(data.recent().map(r => [r.id, !!r.waiting]), [['m1', false]]);  // now the server's own list
});

test('a name the server already has is adopted rather than refused', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 7, name: 'Sam' }, { id: 8, name: 'Old', gone: true });
  srv.nextId = 9;
  data.addPlayer('sam');
  data.addPlayer('Old');  // a removed player comes back with their history
  const m = game('m1', [-1], ['sam'], [D(20)]);
  data.saveMatch(m);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(srv.matches.get('m1').players, [7]);
  assert.deepEqual(store.get('players'), [{ id: 8, name: 'Old' }, { id: 7, name: 'Sam' }]);
});

// What the app keeps by a player's number outside the store's own lists (their country, their career) it moves when the
// sync that numbered them is over (app.js, synced).
test('the app closed while the server was numbering a player: the next sync still says who has which number', async () => {
  const { store, srv, api } = rig();
  let numbered;
  const reached = new Promise(done => { numbered = done; });
  const closed = createSync({ store, changed: () => assert.fail('that page has gone'), api: async (path, method, body) => {
    if (path !== '/players' || method !== 'POST') { numbered(); await new Promise(() => {}); }
    return api(path, method, body);
  } });
  closed.addPlayer('Sam');
  closed.saveSetting('settings', { flags: { '-1': 'GB' } });
  srv.up = true;
  closed.sync();
  await reached;
  assert.deepEqual(store.get('players'), [{ id: 1, name: 'Sam' }]);
  const reports = [], again = createSync({ store, api, changed: r => {
    reports.push(r);
    if (r.remapped.length) again.saveSetting('settings', { flags: { 1: 'GB' } });  // (as app.js does with them)
    if (reports.length === 1) again.sync();
  } });
  assert.equal(await again.sync(true), true);
  assert.deepEqual(reports[0].remapped, [[-1, 1]]);
  assert.equal(await again.sync(true), true);
  assert.deepEqual(reports.slice(1).flatMap(r => r.remapped), []);  // told once
  assert.deepEqual(blobOf(srv), { flags: { 1: 'GB' } });
});

test('a game begun, and darts added, while a sync is still going on by a player\'s old number are theirs all the same', async () => {
  const told = [];
  const { store, srv, data } = rig({ renumbered: (old, id) => told.push([old, id]) });
  const sam = data.addPlayer('Sam');
  srv.up = true;
  srv.heard = call => {
    if (call !== 'GET /players') return;
    srv.heard = null;  // (the app still has the old number: it takes in the new ones when the sync is over)
    const m = game('m1', [sam.id], ['Sam'], [D(20, 3)]);
    store.set('match', m);
    data.saveMatch(m);
    data.addDarts(sam.id, 'Brass', 22);
    data.renamePlayer(sam.id, 'Sammy');
  };
  assert.equal(await data.sync(true), true);
  assert.deepEqual(store.get('match').playerIds, [1]);
  assert.deepEqual(told, [[-1, 1], [-1, 1]]);  // (once more for the game in progress, which the app holds itself)
  assert.equal(await data.sync(true), true);
  assert.deepEqual(srv.matches.get('m1').players, [1]);
  assert.deepEqual([...srv.darts.values()].map(d => [d.player, d.name]), [[1, 'Brass']]);
  assert.deepEqual(srv.players, [{ id: 1, name: 'Sammy' }]);
  assert.equal(data.waiting(), 0);
});

test('a player added while another\'s new number is still being taken in is not given that one\'s old number', async () => {
  const { store, srv, data } = rig();
  data.addPlayer('Sam');
  srv.up = true;
  srv.heard = call => {
    if (call !== 'GET /players') return;
    srv.heard = null;
    assert.equal(data.addPlayer('Alex').id, -2);
  };
  assert.equal(await data.sync(true), true);
  assert.equal(await data.sync(true), true);
  assert.deepEqual(store.get('players'), [{ id: 2, name: 'Alex' }, { id: 1, name: 'Sam' }]);
});

test('the server going away half-way loses nothing and sends nothing twice', async () => {
  const { srv, data } = rig();
  data.addPlayer('Sam');
  data.addPlayer('Alex');
  srv.up = true;
  await data.sync();
  srv.up = false;
  data.removePlayer(2);
  data.renamePlayer(1, 'Sammy');
  assert.equal(await data.sync(), false);
  assert.equal(data.waiting(), 2);
  srv.up = true;
  srv.calls.length = 0;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(srv.calls.slice(0, 2), ['DELETE /players/2', 'PATCH /players/1']);
  assert.deepEqual(srv.players, [{ id: 1, name: 'Sammy' }, { id: 2, name: 'Alex', gone: true }]);
  srv.calls.length = 0;
  await data.sync();
  assert.deepEqual(srv.calls, []);  // nothing left to send
});

// The settings blob on the server, without the ids of its latest saves.
const blobOf = srv => { const { saves, ...blob } = srv.settings.settings; return blob; };
test('a settings save from before another device\'s change is refused, and only the key changed here is put on the new copy', async () => {
  const { store, srv, data } = rig();
  srv.rev = 1;
  srv.settings = { settings: { voice: true, flags: { 1: 'GB' } } };
  srv.up = true;
  await data.sync(true);  // this device has revision 1
  srv.settings.settings = { voice: true, flags: { 1: 'GB', 2: 'FR' } };  // another device sets a flag: revision 2
  srv.rev = 2;
  data.saveSetting('settings', { voice: false, flags: { 1: 'GB' } });  // here: voice off, from the copy before that
  await data.sync(true);
  assert.deepEqual(blobOf(srv), { voice: false, flags: { 1: 'GB', 2: 'FR' } });  // the flag is kept
  assert.deepEqual(store.get('settings'), { voice: false, flags: { 1: 'GB', 2: 'FR' } });
  assert.equal(srv.rev, 3);
  assert.equal(store.get('settingsRev'), 3);
  assert.deepEqual(srv.calls.filter(c => c === 'PUT /settings/settings').length, 2);  // refused once, then sent
  assert.deepEqual(store.get('dirty', {}), {});
});

// On the website, played on without signing in, then signed in to an account that has settings of its own.
test('a guest who changed a setting signs in to the account they had: its settings stay, with that one change on them', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false, view: 'tv' });  // (voice: false is what the app starts from)
  srv.rev = 7;
  srv.settings = { settings: { voice: true, theme: 'arcade', flags: { 3: 'GB' } } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  const want = { voice: true, theme: 'arcade', flags: { 3: 'GB' }, view: 'tv' };
  assert.deepEqual(blobOf(srv), want);
  assert.deepEqual(store.get('settings'), want);
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged')], [{}, []]);
});

// Flags, and Ghost darts by game, are lists by name: a guest's first entry is one entry, not the list.
test('a guest\'s first flag goes beside the account\'s flags, and not in place of them', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false, flags: { 9: 'IE' } });
  data.saveSetting('settings', { voice: false, flags: { 9: 'IE' }, ghostDarts: { x01: true } });
  assert.deepEqual(store.get('settingsChanged'), [['flags', '9'], ['ghostDarts', 'x01']]);
  srv.rev = 7;
  srv.settings = { settings: { voice: true, flags: { 1: 'GB', 2: 'FR' }, ghostDarts: { cricket: true, x01: false } } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  const want = { voice: true, flags: { 1: 'GB', 2: 'FR', 9: 'IE' }, ghostDarts: { cricket: true, x01: true } };
  assert.deepEqual(blobOf(srv), want);
  assert.deepEqual(store.get('settings'), want);
});

test('the same when an earlier version of the app noted the whole list as changed', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false, flags: { 9: 'IE' } });
  store.set('settingsChanged', [['flags']]);
  store.set('settingsNoted', null);
  srv.rev = 7;
  srv.settings = { settings: { voice: true, flags: { 1: 'GB', 2: 'FR' } } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, flags: { 1: 'GB', 2: 'FR', 9: 'IE' } });
});

// Up to 2.12 the first setting saved on a device noted all that the app starts with as changed: the caller, off.
test('what an earlier version noted as changed, though it is as the app starts, is nobody\'s choice', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false, view: 'tv' });
  store.set('settingsChanged', [['voice'], ['view']]);
  store.set('settingsNoted', null);
  srv.rev = 7;
  srv.settings = { settings: { voice: true, theme: 'arcade' } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, theme: 'arcade', view: 'tv' });
  // From here on this device has seen the account's settings: the caller off is a choice now.
  data.saveSetting('settings', { ...store.get('settings'), voice: false });
  assert.equal(await data.sync(true), true);
  assert.equal(blobOf(srv).voice, false);
});

// 2.11 and before kept no list of what was changed: the settings were marked as still to send, and went up whole.
const unsentSince211 = (store, settings, more = {}) => {
  for (const [k, v] of Object.entries({ settings, dirty: { settings: true }, ...more })) store.set(k, v);
};
const career = (pid, saved) => ({ playerId: pid, saved });
test('settings still to send since 2.11 or before all go, and what only the server has stays', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  unsentSince211(store, { voice: false, theme: 'chalk', hints: false, flags: { 1: 'GB' }, saves: ['x'], careers: { 1: career(1, 200), 2: career(2, 10) } },
    { recent: [] });  // (it has had the server's copy: a guest never has)
  srv.rev = 9;
  srv.settings = { settings: { voice: true, theme: 'midnight', lang: 'de', flags: { 1: 'GB', 3: 'FR' }, careers: { 1: career(1, 100), 2: career(2, 50) }, saves: ['y'] } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  const want = { voice: false, theme: 'chalk', lang: 'de', flags: { 1: 'GB', 3: 'FR' }, careers: { 1: career(1, 200), 2: career(2, 50) }, hints: false };
  assert.deepEqual(blobOf(srv), want);
  assert.equal(srv.settings.settings.saves[0], 'y');
  assert.deepEqual(store.get('settings'), want);
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged')], [{}, []]);
});

test('the same with a setting changed after the update, before the first sync', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  unsentSince211(store, { voice: true, theme: 'chalk' }, { recent: [] });
  data.saveSetting('settings', { voice: true, theme: 'chalk', view: 'tv' });
  srv.rev = 9;
  srv.settings = { settings: { voice: true, theme: 'midnight', view: 'cards' } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, theme: 'chalk', view: 'tv' });
});

test('a guest of 2.11 or before signs in to the account they had: its settings stay, with theirs on them, and the caller on', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  unsentSince211(store, { voice: false, theme: 'chalk', flags: { '-1': 'IE' } });
  srv.rev = 9;
  srv.settings = { settings: { voice: true, theme: 'midnight', lang: 'de', view: 'tv', flags: { 1: 'GB' } } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, theme: 'chalk', lang: 'de', view: 'tv', flags: { 1: 'GB', '-1': 'IE' } });
});

test('nothing still to send since 2.11: the server\'s settings are taken as they are', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  unsentSince211(store, { voice: false, theme: 'chalk' }, { dirty: {}, recent: [] });
  srv.rev = 9;
  srv.settings = { settings: { voice: true, theme: 'midnight' } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual([store.get('settings'), blobOf(srv)], [{ voice: true, theme: 'midnight' }, { voice: true, theme: 'midnight' }]);
});

test('a guest who switched the caller on and off again has chosen: it is off on the account too', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: true });
  data.saveSetting('settings', { voice: false });
  srv.rev = 7;
  srv.settings = { settings: { voice: true, theme: 'arcade' } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: false, theme: 'arcade' });
  assert.deepEqual(store.get('settings'), { voice: false, theme: 'arcade' });
});

test('settings saved without a change, on a device that never saw the account\'s, do not take their place', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false });
  assert.deepEqual(store.get('settingsChanged', []), []);
  srv.rev = 7;
  srv.settings = { settings: { voice: true, theme: 'arcade', flags: { 3: 'GB' } } };
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, theme: 'arcade', flags: { 3: 'GB' } });
  assert.deepEqual(store.get('settings'), { voice: true, theme: 'arcade', flags: { 3: 'GB' } });
});

// The app has its own copy of the settings (app.js, `settings`), and takes in what a sync wrote only when it is over.
for (const [when, during] of [['the games are still going up', 'PUT /matches/m1'], ['the lists are coming down', 'GET /rooms/pending']]) {
  test(`a setting pressed while ${when} is one change: what the sync brought from other devices stays`, async () => {
    const { store, srv, data } = rig({ starts: { voice: false } });
    const settings = { voice: false, view: 'tv' };
    data.saveSetting('settings', settings);
    const ann = data.addPlayer('Ann');
    data.saveMatch(game('m1', [ann.id], ['Ann'], [D(20, 3)]));
    srv.rev = 7;
    srv.settings = { settings: { voice: true, theme: 'arcade', lang: 'de', flags: { 3: 'GB' } } };
    srv.up = true;
    srv.heard = asked => {
      if (asked !== during) return;
      srv.heard = null;
      settings.theme = 'neon'; data.saveSetting('settings', settings);
      settings.flags = { 9: 'IE' }; data.saveSetting('settings', settings);
    };
    assert.equal(await data.sync(true), true);
    assert.equal(srv.heard, null);
    assert.equal(await data.sync(true), true);
    const want = { voice: true, theme: 'neon', lang: 'de', flags: { 3: 'GB', 9: 'IE' }, view: 'tv' };
    assert.deepEqual(blobOf(srv), want);
    assert.deepEqual(store.get('settings'), want);
    // The app has them all now: from here on a change is what differs from those.
    data.saveSetting('settings', { ...want, view: 'cards' });
    assert.equal(await data.sync(true), true);
    assert.deepEqual(blobOf(srv), { ...want, view: 'cards' });
  });
}

test('the same for a guest on a device somebody signed out on: nothing of the last account\'s is gone by', async () => {
  const { store, srv, data } = rig({ starts: { voice: false } });
  srv.rev = 7;
  srv.settings = { settings: { voice: true, theme: 'arcade' } };
  srv.up = true;
  await data.sync(true);
  for (const k of DEVICE_KEYS) store.set(k, null);  // signed out (account.js)
  srv.up = false;
  data.saveSetting('settings', { voice: false, view: 'tv' });
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: true, theme: 'arcade', view: 'tv' });
});

test('a guest\'s settings go whole to an account made just now, which has none', async () => {
  const { srv, data } = rig({ starts: { voice: false } });
  data.saveSetting('settings', { voice: false, view: 'tv', lang: 'de' });
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: false, view: 'tv', lang: 'de' });
});

// The app closed after the server took a save, before its answer came: saved again when it is next opened.
async function answerLost(value) {
  const r = rig();
  r.srv.rev = 1;
  r.srv.settings = { settings: { voice: true, theme: 'stage' } };
  r.srv.up = true;
  await r.data.sync(true);
  let taken;
  const reached = new Promise(done => { taken = done; });
  const gone = createSync({ store: r.store, api: async (path, method, body) => {
    const reply = await r.api(path, method, body);
    if (method === 'PUT') { taken(); await new Promise(() => {}); }
    return reply;
  } });
  gone.saveSetting('settings', { ...r.store.get('settings'), ...value });
  gone.sync();
  await reached;
  const elsewhere = change => { r.srv.settings.settings = { ...r.srv.settings.settings, ...change }; r.srv.rev++; };
  return { ...r, elsewhere, again: createSync({ store: r.store, api: r.api }) };
}

test('sharing turned off on another device stays off when the save that turned it on is sent again', async () => {
  const { store, srv, elsewhere, again } = await answerLost({ shareDartCams: true });
  elsewhere({ shareDartCams: false });
  assert.equal(await again.sync(true), true);
  assert.equal(srv.settings.settings.shareDartCams, false);
  assert.equal(store.get('settings').shareDartCams, false);
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged'), store.get('settingsSent', null)], [{}, [], null]);
});

test('a save sent again keeps a newer choice made elsewhere, and still sends what was changed here since', async () => {
  const { store, srv, elsewhere, again } = await answerLost({ theme: 'dark' });
  elsewhere({ theme: 'chalk' });
  again.saveSetting('settings', { ...store.get('settings'), voice: false });
  assert.equal(await again.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: false, theme: 'chalk' });
  assert.deepEqual(store.get('settings'), { voice: false, theme: 'chalk' });
});

test('a save that never got there still goes, though another device has changed something else meanwhile', async () => {
  const { store, srv, data, api } = rig();
  srv.rev = 1;
  srv.settings = { settings: { voice: true, theme: 'stage' } };
  srv.up = true;
  await data.sync(true);
  const lost = createSync({ store, api: async (path, method, body) => { if (method === 'PUT') throw new TypeError('Failed to fetch'); return api(path, method, body); } });
  lost.saveSetting('settings', { voice: true, theme: 'dark' });
  assert.equal(await lost.sync(), false);
  srv.settings.settings = { voice: false, theme: 'stage' };
  srv.rev = 2;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(blobOf(srv), { voice: false, theme: 'dark' });
  assert.deepEqual(store.get('settings'), { voice: false, theme: 'dark' });
});

// The app closed or reloaded while the settings were on their way: the save got nowhere, and nothing after it ran.
test('a career win is not lost when the page goes while it is being sent', async () => {
  const { store, srv, data, api } = rig();
  srv.rev = 1;
  srv.settings = { settings: { voice: true, careers: { 1: { points: 0, saved: 1 } } } };
  srv.up = true;
  await data.sync(true);
  let atServer;
  const reached = new Promise(done => { atServer = done; });
  const gone = createSync({ store, api: (path, method, body) => (method === 'PUT' ? (atServer(), new Promise(() => {})) : api(path, method, body)) });
  gone.saveSetting('settings', { voice: true, careers: { 1: { points: 8, saved: 2 } } });
  gone.sync();
  await reached;
  const reloaded = createSync({ store, api });
  assert.equal(await reloaded.sync(true), true);
  assert.equal(store.get('settings').careers[1].points, 8);
  assert.equal(srv.settings.settings.careers[1].points, 8);
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged')], [{}, []]);
});

test('a setting changed while the last one is being sent goes next, and only that one is marked as changed', async () => {
  const { store, srv, data, api } = rig();
  srv.rev = 1;
  srv.settings = { settings: { voice: true, theme: 'stage' } };
  srv.up = true;
  await data.sync(true);
  let meanwhile = () => slow.saveSetting('settings', { voice: false, theme: 'chalk' });
  const slow = createSync({ store, api: async (path, method, body) => {
    const reply = await api(path, method, body);
    if (method === 'PUT') { meanwhile(); meanwhile = () => {}; }
    return reply;
  } });
  slow.saveSetting('settings', { voice: false, theme: 'stage' });
  await slow.sync();
  assert.equal(srv.settings.settings.theme, 'stage');
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged')], [{ settings: true }, [['theme']]]);
  await slow.sync();
  assert.equal(srv.settings.settings.theme, 'chalk');
  assert.deepEqual([store.get('dirty'), store.get('settingsChanged')], [{}, []]);
});

test('asked for the server\'s copy while a sync that only sends is running: over once the copy is here', async () => {
  const { store, srv, data } = rig();
  srv.up = true;
  await data.sync(true);
  srv.settings = { settings: { careers: { 1: { points: 16, saved: 2 } } } };
  data.addPlayer('Sam');
  data.sync();
  assert.equal(await data.sync(true), true);
  assert.equal(store.get('settings').careers[1].points, 16);
});

test('settings changed here are not overwritten by the server before they are sent', async () => {
  const { store, srv, data } = rig();
  srv.settings = { settings: { voice: true, theme: 'stage' } };
  data.saveSetting('settings', { voice: false, theme: 'chalk' });
  srv.up = true;
  await data.sync(true);
  assert.deepEqual(blobOf(srv), { voice: false, theme: 'chalk' });
  assert.deepEqual(store.get('settings'), { voice: false, theme: 'chalk' });
  // with nothing changed here, the server's copy (changed on another device) wins
  srv.settings.settings = { voice: true, theme: 'sheet' };
  await data.sync(true);
  assert.deepEqual(store.get('settings'), { voice: true, theme: 'sheet' });
});

test('two devices playing career matches: after both sync, both hold every player\'s newest career', async () => {
  const a = rig();
  const b = { store: rig().store };
  b.data = createSync({ store: b.store, api: a.api });  // the same server
  a.srv.up = true;
  a.srv.players = [{ id: 1, name: 'Sam' }, { id: 2, name: 'Alex' }];
  a.srv.settings = { settings: { voice: true } };
  await a.data.sync(true);
  await b.data.sync(true);
  const c = (pid, saved) => ({ playerId: pid, saved });
  const play = (dev, pid, saved) => {
    const s = dev.store.get('settings');
    dev.data.saveSetting('settings', { ...s, careers: { ...s.careers, [pid]: c(pid, saved) } });
  };
  // different players, one on each device
  play(a, 1, 100);
  play(b, 2, 110);
  await a.data.sync(true);
  await b.data.sync(true);
  await a.data.sync(true);
  for (const dev of [a, b]) assert.deepEqual(dev.store.get('settings').careers, { 1: c(1, 100), 2: c(2, 110) });
  // the same player on both: the one played last wins, whichever sends first
  play(a, 1, 300);
  play(b, 1, 200);
  await a.data.sync(true);
  await b.data.sync(true);
  await a.data.sync(true);
  for (const dev of [a, b]) assert.deepEqual(dev.store.get('settings').careers, { 1: c(1, 300), 2: c(2, 110) });
  assert.deepEqual(blobOf(a.srv), { voice: true, careers: { 1: c(1, 300), 2: c(2, 110) } });
});

test('a game quit offline is forgotten by the server; a change made during a sync is sent after it', async () => {
  const { store, srv, data } = rig();
  srv.up = true;
  data.addPlayer('Sam');
  await data.sync();
  const m = game('m1', [1], ['Sam'], [D(20)]);
  data.saveMatch(m);
  const first = data.sync();
  const newer = { ...m, seq: 2, log: [D(20), D(5)] };
  data.saveMatch(newer);   // thrown while the first copy is on its way
  data.sync();
  await first;
  await data.sync();
  assert.equal(srv.matches.get('m1').seq, 2);
  assert.equal(data.waiting(), 0);
  srv.up = false;
  data.quitMatch(newer);
  await data.sync();
  assert.equal(srv.matches.has('m1'), true);
  srv.up = true;
  await data.sync();
  assert.equal(srv.matches.has('m1'), false);
  assert.deepEqual(store.get('pending'), {});
});

test('a game still waiting here can be shown as a scoresheet, in the shape the server sends', () => {
  const { data } = rig();
  const m = game('g1', [1, 2], ['Sam', 'Alex'], [
    D(20, 3, 10), D(0, 0, 11), { t: 'next', ts: 12 },  // Sam 60, and moves on a dart early
    { t: 'visit', total: 45, ts: 20 },                 // Alex types 45
    D(9, 1, 30), D(16, 2, 31)]);                       // Sam finishes 41
  data.saveMatch(m);
  const sheet = data.sheet('g1');
  assert.deepEqual(sheet.visits, [[0, 1, 12, 0, [203, 0, 0]], [1, 1, 20, 0, null, 45, 3], [0, 2, 31, 0, [91, 162]]]);
  assert.deepEqual([sheet.game, sheet.name, sheet.players, sheet.winner, sheet.finished, sheet.duration],
    ['x01', 'X01', ['Sam', 'Alex'], 0, 31, 31]);
  assert.equal(data.sheet('nope'), null);
  data.quitMatch(m);
  assert.equal(data.sheet('g1'), null);
});

test('a set\'s details are tidied, and refused when not one of the choices', () => {
  assert.equal(cleanDetails(null), null);
  assert.equal(cleanDetails({ brand: '  ', grip: '', notes: null }), null);
  assert.deepEqual(cleanDetails({ brand: ' Target  Power ', tungsten: 95, shaft: 'inbetween' }),
    { brand: 'Target Power', tungsten: 95, shaft: 'inbetween' });
  assert.throws(() => cleanDetails({ colour: 'red' }), /no detail called colour/);
  assert.throws(() => cleanDetails({ tungsten: '95' }), /not one of the choices/);  // a number, as the server wants
  assert.throws(() => cleanDetails({ shape: 'Torpedo' }), /not one of the choices/);
  assert.throws(() => cleanDetails({ notes: 'x'.repeat(121) }), /at most 120/);
});

test('the board\'s details are tidied, and refused when they can\'t be right', () => {
  assert.equal(cleanBoard(null), null);
  assert.equal(cleanBoard({ brand: ' ', model: '', bought: null, notes: '' }), null);
  assert.deepEqual(cleanBoard({ brand: ' Winmau ', model: 'Blade  6', bought: 2024, notes: 'turned in March' }, 2026),
    { brand: 'Winmau', model: 'Blade 6', bought: 2024, notes: 'turned in March' });
  assert.throws(() => cleanBoard({ bought: 2027 }, 2026), /year it was bought/);
  assert.throws(() => cleanBoard({ bought: '2024' }, 2026), /year it was bought/);
  assert.throws(() => cleanBoard({ colour: 'red' }), /no detail called colour/);
  assert.throws(() => cleanBoard({ model: 'x'.repeat(41) }), /at most 40/);
});

test('a set\'s details are kept offline and go to the server with it', async () => {
  const { store, srv, data } = rig();
  srv.up = true;
  const sam = data.addPlayer('Sam');
  await data.sync(true);
  const red = data.addDarts(1, 'Red', 23, { brand: 'Unicorn', grip: 'heavy', notes: '' });
  assert.deepEqual(red.details, { brand: 'Unicorn', grip: 'heavy' });
  assert.throws(() => data.addDarts(1, 'Blue', null, { grip: 'sticky' }), /not one of the choices/);
  assert.throws(() => data.changeDarts(red.id, { details: { grip: 'sticky' } }), /not one of the choices/);
  await data.sync(true);
  assert.deepEqual(srv.darts.get(red.id).details, { brand: 'Unicorn', grip: 'heavy' });
  srv.up = false;
  data.changeDarts(red.id, { details: { brand: '' } });  // all taken off: nothing to say
  assert.equal(store.get('darts')[0].details, null);
  srv.up = true;
  await data.sync(true);
  assert.equal(srv.darts.get(red.id).details, null);
  assert.equal(sam.id < 0, true);
});

test('darts made offline wait for their player\'s number, then go with the games thrown in them', async () => {
  const { store, srv, data } = rig();
  const sam = data.addPlayer('Sam');
  const red = data.addDarts(sam.id, ' Red ', 23);
  assert.equal(red.name, 'Red');
  assert.equal(red.player, -1);
  assert.throws(() => data.addDarts(sam.id, 'red'), /already darts called Red/);
  assert.throws(() => data.addDarts(sam.id, 'Lead', 400), /between 1 and 100 grams/);
  const blue = data.addDarts(sam.id, 'Blue');
  data.changeDarts(blue.id, { retired: true });
  assert.throws(() => data.changeDarts(blue.id, { name: 'RED' }), /already darts/);
  data.saveSetting('setup', { gameId: 'x01', players: [sam.id], opts: {}, darts: { [sam.id]: red.id } });
  const m = { ...game('m1', [sam.id], ['Sam'], [D(20, 3), D(9), D(16, 2)]), darts: [red.id] };
  data.saveMatch(m);
  assert.equal(data.waiting(), 5);  // the player, two sets, the setup, the game

  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(data.waiting(), 0);
  assert.deepEqual([...srv.darts.values()].map(d => [d.name, d.player, d.grams, d.retired, d.details]),
    [['Red', 1, 23, false, null], ['Blue', 1, null, true, null]]);
  assert.deepEqual(srv.matches.get('m1').darts, [red.id]);
  assert.deepEqual(srv.settings.setup.darts, { 1: red.id });  // filed under the server's number for Sam
  assert.deepEqual(store.get('darts').map(d => [d.name, d.player]), [['Red', 1], ['Blue', 1]]);

  // Another device renamed one; a change made here and not yet sent is kept over the server's copy.
  srv.darts.get(red.id).name = 'Red (old)';
  data.changeDarts(blue.id, { retired: false });
  srv.up = false;
  await data.sync(true);
  srv.up = true;
  await data.sync(true);
  assert.deepEqual(store.get('darts').map(d => [d.name, d.retired]), [['Red (old)', false], ['Blue', false]]);
});

// ---------- boards ----------
test('boards made offline reach the server, and one goes up taking the other down', async () => {
  const { store, srv, data } = rig();
  const old = data.addBoard({ brand: 'Winmau', model: 'Blade 6' });
  assert.equal(data.wallBoard(), null);  // added, not put up yet
  data.putUp(old.id, null);
  assert.equal(data.wallBoard(), old.id);
  const neu = data.addBoard({ brand: 'Unicorn', bought: 2026 });
  data.putUp(neu.id, null);
  assert.equal(data.wallBoard(), neu.id);
  const boards = store.get('boards');
  assert.equal(boards.filter(b => b.down == null).length, 1);
  assert.equal(boards.find(b => b.id === old.id).down, boards.find(b => b.id === neu.id).up);
  assert.throws(() => data.addBoard({ brand: 'x'.repeat(41) }), /at most 40/);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual([...srv.boards.keys()].sort(), [old.id, neu.id].sort());
  assert.equal(srv.boards.get(neu.id).down, null);
  assert.equal(srv.boards.get(neu.id).brand, 'Unicorn');
  assert.equal(data.waiting(), 0);
});

test('putting away a linked duplicate keeps a wall board and leaves earlier games alone', async () => {
  const { store, srv, data } = rig();
  for (const id of ['local', 'online']) srv.boards.set(id, { id, brand: 'Blade', up: 1, down: null, created: 1 });
  srv.up = true;
  await data.sync(true);
  srv.up = false;
  data.changeBoard('local', { retired: true });
  assert.equal(data.wallBoard(), 'online');
  assert.deepEqual(store.get('boards').map(b => b.id), ['local', 'online']);
  assert.throws(() => data.changeBoard('online', { retired: true }), /another board/);
  assert.deepEqual(store.get('moves', []), []);
  srv.up = true;
  await data.sync(true);
  const down = srv.boards.get('local').down;
  assert.ok(down > 0);
  assert.equal(srv.boards.get('local').retired, true);
  data.changeBoard('local', { retired: false });
  await data.sync(true);
  assert.equal(srv.boards.get('local').retired, false);
  assert.equal(srv.boards.get('local').down, down);
  assert.equal(data.wallBoard(), 'online');
});

test('adding a board and making it active turns all other active boards off so only one is on at once', async () => {
  const { store, srv, data } = rig();
  for (const id of ['b1', 'b2']) srv.boards.set(id, { id, brand: 'Blade', up: 100, down: null, created: 100 });
  srv.up = true;
  await data.sync(true);
  srv.up = false;

  // Adding a new board and putting it up takes down BOTH previously active boards
  const b3 = data.addBoard({ brand: 'Target', model: 'Tor' });
  data.putUp(b3.id, 500);
  const active = store.get('boards').filter(b => b.down == null);
  assert.deepEqual(active.map(b => b.id), [b3.id]);
  assert.equal(store.get('boards').find(b => b.id === 'b1').down, 500);
  assert.equal(store.get('boards').find(b => b.id === 'b2').down, 500);

  // Making an existing board active via changeBoard({ down: null }) also turns the current one off
  data.changeBoard('b1', { up: 900, down: null });
  const activeAfter = store.get('boards').filter(b => b.down == null);
  assert.deepEqual(activeAfter.map(b => b.id), ['b1']);
  assert.equal(store.get('boards').find(b => b.id === b3.id).down, 900);

  // Backdating the already-active board carries games from that start date across to it
  srv.players.push({ id: 1, name: 'Sam' });
  store.set('players', [{ id: 1, name: 'Sam' }]);
  srv.matches.set('past', { players: [1], seq: 1, started: 600, board: b3.id, winner: 0 });
  srv.matches.set('older', { players: [1], seq: 1, started: 200, board: 'b2', winner: 0 });
  data.putUp('b1', 500);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(srv.boards.get('b1').up, 500);
  assert.equal(srv.matches.get('past').board, 'b1');
  assert.equal(srv.matches.get('older').board, 'b2');
});

test('a game carries the board it was played on', () => {
  const { data } = rig();
  const m = { ...game('m1', [1], ['Sam'], [D(20)]), board: 'b1' };
  assert.equal(matchBody(m).board, 'b1');
  assert.equal(matchBody(game('m2', [1], ['Sam'], [])).board, null);
  assert.ok(data);
});

test('putting a board up from a date moves the games since then, here and on the server', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'Sam' });
  store.set('players', [{ id: 1, name: 'Sam' }]);
  const old = data.addBoard({ brand: 'Old' });
  data.putUp(old.id, 100);
  srv.up = true;
  await data.sync(true);
  // one game already on the server, one waiting here, both on the old board; one from before the date
  srv.matches.set('sent', { players: [1], seq: 1, started: 2000, board: old.id, winner: 0 });
  srv.matches.set('before', { players: [1], seq: 1, started: 500, board: old.id, winner: 0 });
  srv.up = false;
  const waiting = { ...game('waiting', [1], ['Sam'], [D(20)]), started: 3000, board: old.id };
  data.saveMatch(waiting);
  const neu = data.addBoard({ brand: 'New' });
  data.putUp(neu.id, 1000);
  assert.equal(store.get('pending').waiting.m.board, neu.id);  // moved here at once
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(srv.matches.get('sent').board, neu.id);
  assert.equal(srv.matches.get('waiting').board, neu.id);
  assert.equal(srv.matches.get('before').board, old.id);
  assert.equal(srv.boards.get(old.id).down, 1000);
});

test('games before a date can be put on an older board', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'Sam' });
  store.set('players', [{ id: 1, name: 'Sam' }]);
  const wall = data.addBoard({ brand: 'Wall' });
  data.putUp(wall.id, null);
  const older = data.addBoard({ brand: 'Older' });
  data.playedBefore(older.id, 1000);
  assert.equal(store.get('boards').find(b => b.id === older.id).down, 1000);
  assert.equal(data.wallBoard(), wall.id);
  srv.matches.set('a', { players: [1], seq: 1, started: 500, board: wall.id, winner: 0 });
  srv.matches.set('b', { players: [1], seq: 1, started: 1500, board: wall.id, winner: 0 });
  srv.up = true;
  await data.sync(true);
  assert.equal(srv.matches.get('a').board, older.id);
  assert.equal(srv.matches.get('b').board, wall.id);
});

test('the board on the wall, or one a waiting game was played on, can\'t be removed', async () => {
  const { store, srv, data } = rig();
  const wall = data.addBoard({});
  data.putUp(wall.id, null);
  assert.throws(() => data.removeBoard(wall.id), /on the wall/);
  const spare = data.addBoard({ brand: 'Spare' });
  data.saveMatch({ ...game('m', [1], ['Sam'], []), board: spare.id });
  assert.throws(() => data.removeBoard(spare.id), /played on/);
  store.set('pending', {});
  srv.up = true;
  await data.sync(true);
  assert.ok(srv.boards.has(spare.id));
  data.removeBoard(spare.id);
  assert.ok(!store.get('boards').some(b => b.id === spare.id));
  await data.sync(true);
  assert.ok(!srv.boards.has(spare.id));
});

test('a server that doesn\'t know boards leaves ours alone', async () => {
  const { store, srv, data } = rig();
  srv.noBoards = true;
  const b = data.addBoard({ brand: 'Mine' });
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(store.get('boards').map(o => o.id), [b.id]);
});

test('the server\'s boards come back, except ones changed here and not yet sent', async () => {
  const { store, srv, data } = rig();
  srv.boards.set('pb', { id: 'pb', brand: 'On the server', up: 1, down: null, created: 1 });
  srv.up = true;
  await data.sync(true);
  assert.equal(data.wallBoard(), 'pb');
  srv.up = false;
  data.changeBoard('pb', { notes: 'turned' });
  srv.boards.get('pb').notes = 'old';
  assert.equal(store.get('boards')[0].notes, 'turned');
});

test('a board put up from before the one on the wall went up leaves that one never put up', () => {
  const { store, data } = rig();
  const first = data.addBoard({});
  data.putUp(first.id, 5000);
  const neu = data.addBoard({ brand: 'New' });
  data.putUp(neu.id, 1000);
  const was = store.get('boards').find(b => b.id === first.id);
  assert.deepEqual([was.up, was.down], [null, 0]);
});

test('changing a board\'s details from a device that hasn\'t heard of a swap doesn\'t undo it', async () => {
  const { store, srv, data } = rig();
  srv.boards.set('old', { id: 'old', brand: 'Old', up: 1, down: null, created: 1 });
  srv.up = true;
  await data.sync(true);
  // another device puts a new board up; this one hasn't synced since
  srv.boards.get('old').down = 500;
  srv.boards.set('new', { id: 'new', brand: 'New', up: 500, down: null, created: 2 });
  data.changeBoard('old', { notes: 'turned twice' });
  await data.sync(true);
  assert.equal(srv.boards.get('new').down, null);
  assert.equal(srv.boards.get('old').down, 500);
  assert.equal(srv.boards.get('old').notes, 'turned twice');
  assert.equal(data.wallBoard(), 'new');
});

test('saying an older board was played on before a date keeps the dates it already has', () => {
  const { store, data } = rig();
  const a = data.addBoard({ brand: 'A' });
  data.putUp(a.id, 1000);
  const b = data.addBoard({ brand: 'B' });
  data.putUp(b.id, 3000);
  data.playedBefore(a.id, 2000);
  const now = store.get('boards').find(o => o.id === a.id);
  assert.deepEqual([now.up, now.down], [1000, 3000]);
});

// ---------- tournaments ----------
const cup = (id, ids, created = 1) => ({
  id, name: 'Tournament 24 Nov', created, finished: null, abandoned: false, winner: null,
  data: {
    opts: { start: 501, out: 'double' }, rounds: [{ legs: 2 }, { legs: 3 }],
    entrants: ids.map(i => ({ id: i, name: 'P' + i })),
    slots: [{ round: 0, a: ids[0], b: ids[1], match: null, winner: null, legs: [0, 0], how: null },
      { round: 0, a: ids[2], b: 'bye', match: null, winner: ids[2], legs: [0, 0], how: 'bye' },
      { round: 1, a: null, b: ids[2], match: null, winner: null, legs: [0, 0], how: null }],
  },
});

test('a tournament saved here goes to the server with its seq', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  data.saveTournament(cup('t1', [1, 2, 3]));
  assert.equal(data.tournament('t1').seq, 1);
  assert.equal(data.waiting(), 1);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.ok(srv.calls.includes('PUT /tournaments/t1'));
  assert.equal(srv.tournaments.get('t1').seq, 1);
  assert.equal(srv.tournaments.get('t1').name, 'Tournament 24 Nov');
  assert.deepEqual(store.get('tournamentsq'), []);
  assert.equal(data.waiting(), 0);
});

test('a tournament with a player made offline waits for their number, then goes with it', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 3, name: 'P3' });
  srv.nextId = 6;
  data.addPlayer('Newbie');
  const other = data.addPlayer('Other');
  assert.equal(other.id, -2);
  data.saveTournament(cup('t1', [1, -2, 3]));
  // the server can't be reached, so the player has no number yet: the tournament stays here
  assert.equal(await data.sync(true), false);
  assert.equal(srv.tournaments.size, 0);
  assert.deepEqual(store.get('tournamentsq'), ['t1']);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  const sent = srv.tournaments.get('t1');
  assert.deepEqual(sent.data.entrants.map(e => e.id), [1, 7, 3]);
  assert.deepEqual(sent.data.slots[0].b, 7);
  assert.deepEqual(data.tournament('t1').data.slots[0].b, 7);
  assert.deepEqual(store.get('tournamentsq'), []);
});

test('the server\'s tournaments come back, except ones changed here and not yet sent', async () => {
  const { srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  srv.up = true;
  data.saveTournament(cup('old', [1, 2, 3], 1));
  data.saveTournament(cup('mine', [1, 2, 3], 2));
  await data.sync(true);
  srv.tournaments.get('old').name = 'Renamed elsewhere';
  srv.tournaments.get('old').seq = 5;
  srv.tournaments.get('mine').name = 'Theirs';
  // changed here, with a player who has no number yet, so it stays queued through the pull below
  const mine = data.tournament('mine');
  data.saveTournament({ ...mine, name: 'Mine', data: { ...mine.data, entrants: [...mine.data.entrants, { id: -9, name: 'New' }] } });
  assert.equal(await data.sync(true), true);
  assert.equal(data.tournament('old').name, 'Renamed elsewhere');
  assert.equal(data.tournament('mine').name, 'Mine');
  assert.equal(srv.tournaments.get('mine').name, 'Theirs');  // not sent
  assert.deepEqual(data.tournaments().map(t => t.id), ['mine', 'old']);  // newest first
  assert.equal(data.tournament('nope'), null);
});

test('a sync says when its pull brought a tournament changed somewhere else, and not for one changed here', async () => {
  // (what the app goes by to draw the bracket, or the menu's line about it, again: app.js, synced)
  const { srv, reports, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  srv.up = true;
  const last = () => reports.at(-1).tournaments;
  await data.sync(true);
  assert.equal(last(), false, 'none anywhere');
  // Made here, sent, and read back: the same tournament, though the server writes its fields in an order of its own.
  data.saveTournament(cup('t1', [1, 2, 3]));
  await data.sync(true);
  const { id, seq, data: bracket, ...rest } = srv.tournaments.get('t1');
  srv.tournaments.set('t1', { data: bracket, ...rest, seq, id });
  assert.equal(last(), false, 'ours, as we sent it');
  await data.sync(true);
  assert.equal(last(), false, 'nor is the server\'s own copy of it a change');
  await data.sync();
  assert.equal(last(), false, 'and a sync that fetches nothing has nothing to say');
  // Another screen plays its first match: the server's copy is newer.
  const theirs = structuredClone(srv.tournaments.get('t1'));
  Object.assign(theirs.data.slots[0], { winner: 1, how: 'played', legs: [2, 0] });
  theirs.data.slots[2].a = 1;
  srv.tournaments.set('t1', { ...theirs, seq: 2 });
  await data.sync(true);
  assert.equal(last(), true);
  assert.equal(data.tournament('t1').data.slots[0].winner, 1);
  await data.sync(true);
  assert.equal(last(), false, 'said the once');
  // One started on another screen.
  srv.tournaments.set('t2', { ...cup('t2', [1, 2, 3], 2), seq: 1 });
  await data.sync(true);
  assert.equal(last(), true);
  // Changed here while the server's copy is older, or can't be had: nothing has come from anywhere else.
  data.saveTournament({ ...data.tournament('t2'), name: 'Renamed' });
  srv.up = false;
  await data.sync(true);
  assert.equal(last(), false);
  srv.up = true;
  await data.sync(true);
  assert.equal(last(), false);
  assert.equal(srv.tournaments.get('t2').name, 'Renamed');
});

test('a server that doesn\'t know tournaments yet leaves ours alone, and is sent them once it does', async () => {
  // The app's files are new and the server is still running the code from before them (it has not been
  // started again yet): it answers the list with 404 and the PUT with 405.
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  srv.noTournaments = true;
  data.saveTournament(cup('t1', [1, 2, 3]));
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.ok(srv.calls.includes('PUT /tournaments/t1') && srv.calls.includes('GET /tournaments'), 'both were asked, and refused');
  assert.deepEqual(data.tournaments().map(t => t.id), ['t1']);
  // not taken, so still to send: once the server is updated, it goes and is kept
  assert.deepEqual(store.get('tournamentsq'), ['t1']);
  assert.equal(data.waiting(), 1);
  srv.noTournaments = false;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(data.tournaments().map(t => t.id), ['t1']);
  assert.equal(srv.tournaments.get('t1').seq, 1);
  assert.equal(data.waiting(), 0);
});

test('a tournament that is not a bracket never reaches the app, from the server or from what was kept here', async () => {
  // (a record made by hand, or by a version of the app still to come: every screen that lists
  // tournaments reads their players and their matches, and one without them would stop it being drawn)
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  srv.up = true;
  data.saveTournament(cup('good', [1, 2, 3], 5));
  assert.equal(await data.sync(true), true);
  const whole = cup('x', [1, 2, 3]).data;
  const odd = (id, d, created) => srv.tournaments.set(id, { id, seq: 1, name: 'Odd', data: d, created, finished: null, abandoned: false, winner: null });
  odd('empty', {}, 9);
  odd('none', null, 8);
  odd('noslots', { ...whole, slots: undefined }, 7);
  odd('noplayers', { ...whole, entrants: 'three' }, 6);
  odd('holes', { ...whole, entrants: [null], slots: [null] }, 4);
  srv.tournaments.set('nothing', null);
  // and one this device has a good copy of, gone bad on the server: ours is kept
  srv.tournaments.set('good', { ...srv.tournaments.get('good'), seq: 9, data: {} });
  assert.equal(await data.sync(true), true);
  assert.deepEqual(data.tournaments().map(t => t.id), ['good']);
  assert.deepEqual(store.get('tournaments').map(t => t.id), ['good'], 'nor is it kept');
  assert.ok(data.tournament('good').data.slots.length, 'our own copy, not the server\'s');
  assert.equal(data.tournament('empty'), null);

  // One that got in before this was checked (the menu then never drew): left out, and it gets in nobody's way.
  store.set('tournaments', [{ id: 'old', seq: 1, name: 'Odd', data: {}, created: 99 }, ...store.get('tournaments')]);
  assert.deepEqual(data.tournaments().map(t => t.id), ['good']);
  assert.equal(data.tournament('old'), null);
  assert.equal(data.addPlayer('Newcomer').id, -1);
  data.saveTournament({ ...data.tournament('good'), name: 'Renamed' });
  assert.deepEqual(store.get('tournaments').map(t => [t.id, t.name]), [['good', 'Renamed']]);
});

test('a tournament the server refuses stays on this device', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' });
  data.saveTournament(cup('t1', [1, 2, 9]));  // 9: a player this server has never had
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(srv.tournaments.size, 0);
  assert.deepEqual(store.get('tournamentsq'), []);
  assert.deepEqual(data.tournaments().map(t => t.id), ['t1']);
});

test('a player the server will never take goes, and so do the tournaments they are in', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 3, name: 'P3' });
  srv.nextId = 7;
  srv.noAdd = ['Bad'];
  const bad = data.addPlayer('Bad');
  data.saveTournament(cup('t1', [1, bad.id, 3]));
  data.saveTournament(cup('t2', [1, 3, 1]));
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.deepEqual(data.tournaments().map(t => t.id), ['t2']);
  assert.deepEqual(store.get('tournamentsq'), []);
  assert.equal(data.waiting(), 0);
  // the next new player is not mistaken for the one that went
  data.addPlayer('Newcomer');
  assert.equal(await data.sync(true), true);
  assert.deepEqual(data.tournaments().map(t => t.id), ['t2']);
  assert.deepEqual([...srv.tournaments.keys()], ['t2']);
});

test('a new player is never given an id a stored tournament still uses', () => {
  const { data } = rig();
  data.saveTournament(cup('t1', [1, -5, 3]));
  assert.equal(data.addPlayer('Newcomer').id, -6);
});

test('signing out leaves no tournaments for the next person to sign in here', async () => {
  // the hosted site: each account has its own players, numbered from 1 again
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'P1' }, { id: 2, name: 'P2' }, { id: 3, name: 'P3' });
  srv.up = true;
  data.saveTournament(cup('t1', [1, 2, 3]));
  data.saveTournament(cup('t2', [1, 2, 9]));  // refused: kept on this device only
  assert.equal(await data.sync(true), true);
  // sign out (account.js clears DEVICE_KEYS), then someone else signs in
  for (const k of DEVICE_KEYS) store.set(k, null);
  srv.players = [{ id: 1, name: 'B1' }, { id: 2, name: 'B2' }, { id: 3, name: 'B3' }];
  srv.tournaments = new Map();
  assert.equal(await data.sync(true), true);
  assert.deepEqual(data.tournaments(), []);
  assert.deepEqual(store.get('tournamentsq', []), []);
  assert.equal(srv.tournaments.size, 0);
});

test('darts and boards one person had not sent yet are never the next person\'s', async () => {
  const { store, srv, data } = rig();
  srv.players.push({ id: 1, name: 'Ann' });
  srv.up = true;
  assert.equal(await data.sync(true), true);
  srv.up = false;  // their session runs out, or the line goes
  data.addDarts(1, 'Ann\'s own', 23);
  data.playedBefore(data.addBoard({ brand: 'Winmau', notes: 'in the shed' }).id, 9);
  assert.ok(data.waiting() >= 3);
  for (const k of DEVICE_KEYS) store.set(k, null);  // somebody else signs in here (account.js)
  assert.equal(data.waiting(), 0);
  assert.deepEqual([store.get('darts', []), store.get('boards', [])], [[], []]);
  srv.players = [{ id: 1, name: 'Bob' }];
  srv.up = true;
  srv.calls.length = 0;
  assert.equal(await data.sync(true), true);
  assert.deepEqual([srv.darts.size, srv.boards.size, srv.calls.filter(c => !c.startsWith('GET'))], [0, 0, []]);
});

test('everything a sync keeps on the device is one person\'s, and goes when they do', () => {
  const kept = [...fs.readFileSync(new URL('../web/sync.js', import.meta.url), 'utf8').matchAll(/\bset\('([A-Za-z]+)'/g)].map(m => m[1]);
  assert.ok(kept.length > 20);
  assert.deepEqual([...new Set(kept)].filter(k => !DEVICE_KEYS.includes(k)), []);
});

test('finished co-op match sends winner: null + finished: true and keeps sheet finished timestamp', async () => {
  const { srv, data, reports } = rig();
  srv.players.push({ id: 1, name: 'Sam' }, { id: 2, name: 'Alex' });
  const m = { ...newMatch('zombies', ['Sam', 'Alex'], { diff: 'hardcore', pace: 'realtime', seed: 42 }), id: 'z1', playerIds: [1, 2], seq: 1, started: 100 };
  // Real-time ticks + darts until safehouse falls
  m.log.push(D(0, 0, 1000));
  for (let i = 0; i < 30; i++) m.log.push({ t: 'tick', dt: 5, ts: 2000 + i * 5000 });
  const body = matchBody(m);
  const sheet = matchSheet(m);
  assert.equal(body.winner, null);
  assert.equal(body.finished, true);
  assert.ok(body.duration != null);
  assert.equal(sheet.winner, null);
  assert.equal(typeof sheet.finished, 'number');
  data.saveMatch(m);
  assert.equal(data.recent()[0].winner, null);
  srv.up = true;
  assert.equal(await data.sync(true), true);
  assert.equal(srv.matches.get('z1').winner, null);
  assert.equal(srv.matches.get('z1').finished, true);
  assert.ok(reports.at(-1).pulled);
});

test('two devices: career reset on device A beats an older offline career on device B, while a newer career started after the reset survives', async () => {
  const a = rig();
  const b = { store: rig().store };
  b.data = createSync({ store: b.store, api: a.api });
  a.srv.up = true;
  a.srv.players = [{ id: 1, name: 'Sam' }];
  a.srv.settings = { settings: { voice: true, careers: { 1: { playerId: 1, season: 1, points: 10, saved: 100 } } } };
  await a.data.sync(true);
  await b.data.sync(true);

  // Device A resets player 1 at t=200; Device B plays offline at t=150
  const sa = a.store.get('settings');
  a.data.saveSetting('settings', { ...sa, careers: {}, careerResets: { 1: 200 } });
  const sb = b.store.get('settings');
  b.data.saveSetting('settings', { ...sb, careers: { 1: { playerId: 1, season: 1, points: 18, saved: 150 } } });

  await a.data.sync(true);
  await b.data.sync(true);
  await a.data.sync(true);
  for (const dev of [a, b]) {
    assert.deepEqual(dev.store.get('settings').careers, {});
    assert.deepEqual(dev.store.get('settings').careerResets, { 1: 200 });
  }
  assert.deepEqual(a.srv.settings.settings.careers, {});
  assert.deepEqual(a.srv.settings.settings.careerResets, { 1: 200 });

  // Device B starts a fresh career after the reset (t=250) -> survives on both devices and server
  const sb2 = b.store.get('settings');
  const fresh = { playerId: 1, season: 1, points: 0, saved: 250 };
  b.data.saveSetting('settings', { ...sb2, careers: { 1: fresh } });
  await b.data.sync(true);
  await a.data.sync(true);
  for (const dev of [a, b]) assert.deepEqual(dev.store.get('settings').careers, { 1: fresh });
  assert.deepEqual(a.srv.settings.settings.careers, { 1: fresh });
});

test('two devices: undoing a synced career match with a monotonic saved timestamp propagates the undo to the server and second device', async () => {
  const a = rig();
  const b = { store: rig().store };
  b.data = createSync({ store: b.store, api: a.api });
  a.srv.up = true;
  a.srv.players = [{ id: 1, name: 'Sam' }];
  const before = { playerId: 1, season: 1, points: 8, saved: 100 };
  const after = { playerId: 1, season: 1, points: 16, saved: 200 };
  a.srv.settings = { settings: { careers: { 1: after } } };
  await a.data.sync(true);
  await b.data.sync(true);
  assert.deepEqual(b.store.get('settings').careers[1], after);

  // Device A undoes the match, stamping a strictly newer monotonic saved timestamp (201 > 200)
  const undone = { ...before, saved: 201 };
  a.data.saveSetting('settings', { ...a.store.get('settings'), careers: { 1: undone } });
  await a.data.sync(true);
  await b.data.sync(true);
  assert.deepEqual(a.srv.settings.settings.careers[1], undone);
  assert.deepEqual(b.store.get('settings').careers[1], undone);
});

test('guest unnumbered career & reset stay local on sync and never leak to server settings', async () => {
  const { store, srv, data } = rig();
  srv.up = true;
  srv.players = [{ id: 1, name: 'Sam' }];
  srv.settings = { settings: { voice: true, careers: { 1: { playerId: 1, saved: 50 } } } };

  const guestCareer = { playerId: -1, season: 1, points: 8, saved: 90 };
  data.saveSetting('settings', {
    voice: true,
    careers: { 1: { playerId: 1, saved: 60 }, '-1': guestCareer },
    careerResets: { '-2': 75 },
  });
  assert.equal(await data.sync(true), true);

  // Server never receives negative guest IDs in careers or careerResets
  assert.deepEqual(srv.settings.settings.careers, { 1: { playerId: 1, saved: 60 } });
  assert.deepEqual(srv.settings.settings.careerResets, {});
  // Local device still retains its unnumbered guest career and reset after pull()
  assert.deepEqual(store.get('settings').careers['-1'], guestCareer);
  assert.equal(store.get('settings').careerResets['-2'], 75);

  // Subsequent pull-only sync with updated server settings still preserves local unnumbered entries
  srv.settings.settings = { voice: false, careers: { 1: { playerId: 1, saved: 80 } } };
  assert.equal(await data.sync(true), true);
  assert.equal(store.get('settings').voice, false);
  assert.deepEqual(store.get('settings').careers, { 1: { playerId: 1, saved: 80 }, '-1': guestCareer });
  assert.deepEqual(store.get('settings').careerResets, { '-2': 75 });
});

test('request() handles 204 No Content and removeBoard() syncs cleanly in one pass', async () => {
  const empty204 = await request(async () => new Response(null, { status: 204 }), '/api/boards/b1', 'DELETE');
  assert.equal(empty204, null);

  const kept = new Map();
  const store = {
    get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d,
    set: (k, v) => kept.set(k, JSON.stringify(v)),
  };
  const srv = { boards: new Map(), settings: {}, calls: [] };
  const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = async (url, init = {}) => {
    const method = init.method || 'GET';
    const path = url.replace(/^\/api/, '');
    const body = init.body ? JSON.parse(init.body) : undefined;
    srv.calls.push(`${method} ${path}`);
    if (path === '/players') return json([]);
    if (path === '/darts') return json([]);
    if (path === '/tournaments') return json([]);
    if (path === '/rooms/pending') return new Response(JSON.stringify({ detail: 'Not Found' }), { status: 404 });
    if (path.startsWith('/matches?')) return json([]);
    if (path === '/settings') return json(srv.settings);
    if (path.startsWith('/settings/')) { srv.settings[path.split('/')[2]] = body.value; return json({ ok: true }); }
    if (path === '/boards') return json([...srv.boards.values()]);
    if (path.startsWith('/boards/')) {
      const id = path.split('/')[2];
      if (method === 'DELETE') {
        srv.boards.delete(id);
        return new Response(null, { status: 204 });
      }
      srv.boards.set(id, { id, ...body });
      return json(srv.boards.get(id));
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const api = (path, method = 'GET', body) => request(fetchFn, '/api' + path, method, body);
  const data = createSync({ store, api });

  const wall = data.addBoard({ brand: 'Winmau' });
  data.putUp(wall.id, null);
  const spare = data.addBoard({ brand: 'Spare' });
  assert.equal(await data.sync(true), true);
  assert.ok(srv.boards.has(spare.id));

  // Queue a board deletion (204 response) plus a setting update and sync in one pass.
  srv.calls.length = 0;
  data.removeBoard(spare.id);
  data.saveSetting('settings', { voice: false });
  assert.equal(await data.sync(true), true);
  assert.equal(data.waiting(), 0);
  assert.ok(!srv.boards.has(spare.id));
  assert.deepEqual(blobOf(srv), { voice: false });
  assert.ok(srv.calls.includes(`DELETE /boards/${spare.id}`));
  assert.ok(srv.calls.includes('PUT /settings/settings'));
});
