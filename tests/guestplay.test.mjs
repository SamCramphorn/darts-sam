// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Playing on the website without signing in (web/guestplay.js): the "Guest" player, what
// happens to it on signing in, and the one count a finished game sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { adopt, countGuestGame, gameCount, seatGuest } from '../web/guestplay.js';
import { createSync } from '../web/sync.js';
import { compute, newMatch } from '../web/engine.js';

function rig() {
  const kept = new Map();
  const store = {
    get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d,
    set: (k, v) => kept.set(k, JSON.stringify(v)),
  };
  const data = createSync({ store, api: async () => { throw new TypeError('Failed to fetch'); } });
  return { store, data };
}
const guest = { guest: true, account: null };
const people = store => store.get('players', []).filter(p => !p.bot);

test('a guest with nobody on the list gets "Guest", already picked', () => {
  const { store, data } = rig();
  const setup = { gameId: 'x01', players: [], opts: {} };
  const p = seatGuest({ account: guest, players: people(store), setup, data, store, name: 'Guest' });
  assert.deepEqual(people(store).map(o => o.name), ['Guest']);  // someone on the list: the menu has no name row to fill
  assert.deepEqual(setup.players, [p.id]);
  assert.deepEqual(store.get('guestPlayer', null), { id: p.id, name: 'Guest' });
  // once there is a player, never another
  assert.equal(seatGuest({ account: guest, players: people(store), setup, data, store, name: 'Guest' }), null);
  assert.equal(people(store).length, 1);
});

test('not a guest (the desktop app, or signed in): nothing is made', () => {
  for (const account of [{ guest: false, account: null }, { guest: false, account: { nickname: 'Ann' } }]) {
    const { store, data } = rig();
    const setup = { players: [] };
    assert.equal(seatGuest({ account, players: [], setup, data, store, name: 'Guest' }), null);
    assert.deepEqual(people(store), []);
    assert.deepEqual(setup.players, []);
    assert.equal(store.get('guestPlayer', null), null);
  }
});

test('signing in: "Guest" goes up under the account\'s name, unless the guest renamed it or the name is taken', () => {
  const seated = () => {
    const r = rig();
    const p = seatGuest({ account: guest, players: [], setup: { players: [] }, data: r.data, store: r.store, name: 'Guest' });
    return { ...r, p };
  };
  // still waiting to go up: its queued 'add' is the account's name, and no rename is queued
  let { store, data, p } = seated();
  assert.equal(adopt({ account: { account: { nickname: 'Ann' } }, store, data }), true);
  assert.deepEqual(store.get('ops', []).map(o => [o.op, o.id, o.name]), [['add', p.id, 'Ann']]);
  assert.deepEqual(people(store).map(o => o.name), ['Ann']);
  assert.equal(store.get('guestPlayer', null), null);
  assert.equal(adopt({ account: { account: { nickname: 'Bob' } }, store, data }), false);  // once only
  // not signed in yet: nothing changes
  ({ store, data, p } = seated());
  assert.equal(adopt({ account: guest, store, data }), false);
  assert.deepEqual(store.get('guestPlayer', null), { id: p.id, name: 'Guest' });
  // renamed by the guest: left as it is
  ({ store, data, p } = seated());
  data.renamePlayer(p.id, 'Dazza');
  assert.equal(adopt({ account: { account: { nickname: 'Ann' } }, store, data }), false);
  assert.deepEqual(people(store).map(o => o.name), ['Dazza']);
  assert.equal(store.get('guestPlayer', null), null);
  // another player here already has the account's name
  ({ store, data, p } = seated());
  data.addPlayer('ann');
  assert.equal(adopt({ account: { account: { nickname: 'Ann' } }, store, data }), false);
  assert.deepEqual(people(store).map(o => o.name).sort(), ['Guest', 'ann']);
});

test('a finished guest game sends which game, how many legs and how many darts: nothing else, once', () => {
  const { store } = rig();
  const m = newMatch('x01', ['Guest'], { start: 101, legs: 2, out: 'straight' });
  m.id = 'm1';
  const dart = (seg, mult) => m.log.push({ t: 'dart', seg, mult, src: 'tap', ts: 1 });
  for (let leg = 0; leg < 2; leg++) { dart(20, 3); dart(1, 1); dart(20, 1); m.log.push({ t: 'visit', total: 0 }); dart(0, 0); dart(20, 1); }
  const s = compute(m);
  assert.notEqual(s.winner, null);
  const sent = [];
  const send = body => sent.push(body);
  assert.equal(countGuestGame({ account: guest, store, match: m, s, send }), true);
  assert.deepEqual(Object.keys(sent[0]).sort(), ['darts', 'game', 'legs']);
  assert.deepEqual(sent[0], { game: 'x01', legs: 2, darts: 10 });  // the typed visits' darts are not counted
  assert.equal(countGuestGame({ account: guest, store, match: m, s, send }), false);  // won again after an undo
  assert.equal(countGuestGame({ account: { guest: false }, store, match: { ...m, id: 'm2' }, s, send }), false);
  assert.equal(countGuestGame({ account: guest, store, match: { ...m, id: 'm3' }, s: { ...s, winner: null }, send }), false);
  assert.equal(sent.length, 1);
  assert.deepEqual(gameCount(m, compute({ ...m, log: m.log.slice(0, 3) })), { game: 'x01', legs: 1, darts: 3 });
});
