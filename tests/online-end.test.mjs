// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// How an abandoned online room is saved on a device: a forfeit keeps the stayer as the winner, a void has none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onlineEnd } from '../web/online.js';
import { createSync } from '../web/sync.js';

const seats = [
  { seat: 0, displayName: 'Ann', inputMode: 'manual' },
  { seat: 1, displayName: 'Bob', inputMode: 'manual' },
];
const darts = [{ t: 'dart', seg: 20, mult: 1, ts: 1000 }, { t: 'dart', seg: 5, mult: 1, ts: 1001 }];

test('onlineEnd names how an abandoned room ended', () => {
  assert.deepEqual(onlineEnd({ status: 'abandoned', winnerSeat: 1, seats }), { how: 'forfeit', winner: 1 });
  assert.deepEqual(onlineEnd({ status: 'abandoned', winnerSeat: null, seats }), { how: 'void' });
  assert.deepEqual(onlineEnd({ status: 'abandoned', winnerSeat: 7, seats }), { how: 'void' });
  assert.equal(onlineEnd({ status: 'finished', winnerSeat: 0, seats }), null);
  assert.equal(onlineEnd(null), null);
});

async function pulled(room) {
  const kept = new Map(), puts = [], acks = [];
  const store = { get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d, set: (k, v) => kept.set(k, JSON.stringify(v)) };
  let next = 1;
  const players = [];
  const api = async (path, method = 'GET', body) => {
    if (path === '/rooms/pending') return { rooms: [room] };
    if (path.endsWith('/ack')) { acks.push(path); return { ok: true }; }
    if (path === '/players' && method === 'POST') { players.push({ id: next, name: body.name }); return { id: next++, name: body.name }; }
    if (path === '/players') return players;
    if (path.startsWith('/matches/')) { puts.push(body); return { ok: true }; }
    if (path.startsWith('/matches?')) return [];
    if (path === '/settings') return { settings: null };
    throw Object.assign(new Error('Not Found'), { status: 404 });
  };
  const data = createSync({ store, api });
  assert.equal(await data.sync(true), true);
  return { puts, acks };
}

test('a pulled forfeit is saved with the stayer as winner and the darts thrown; a void has no winner', async () => {
  const forfeit = await pulled({ id: 'r1', status: 'abandoned', winnerSeat: 1, seats, log: darts, seq: 1, gameId: 'x01', opts: { start: 501 } });
  assert.equal(forfeit.puts.length, 1);
  const f = forfeit.puts[0];
  assert.equal(f.winner, 1);
  assert.equal(f.finished, true);
  assert.deepEqual(f.opts.onlineEnd, { how: 'forfeit' });
  assert.equal(f.throws.length, darts.length);
  assert.equal(forfeit.acks.length, 1);

  const voided = await pulled({ id: 'r2', status: 'abandoned', winnerSeat: null, seats, log: darts, seq: 1, gameId: 'x01', opts: { start: 501 } });
  const v = voided.puts[0];
  assert.equal(v.winner, null);
  assert.equal(v.finished, false);
  assert.deepEqual(v.opts.onlineEnd, { how: 'void' });
  assert.equal(v.throws.length, darts.length);
});
