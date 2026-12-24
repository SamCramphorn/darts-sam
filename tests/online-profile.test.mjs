// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineClient, profileMetrics, roomToMatch } from '../web/online.js';
import { compute } from '../web/engine.js';

test('profile distinguishes missing measurements from genuine zeroes', () => {
  assert.deepEqual(profileMetrics(null), {
    average: '—', completion: '—', camera: '—', record: '—', pace: '—', tier: null, wave: null,
  });
  assert.deepEqual(profileMetrics({
    avg_3d: 0, matches_done: 0, matches_dnf: 2, cam_pct: 0, career_tier: 'Pub League',
    zombie_wave: 3, h2h: { won: 0, lost: 1 },
  }), {
    average: '0.00', completion: '0%', camera: '0%', record: '0–1', pace: '—', tier: 'Pub League', wave: 3,
  });
  assert.equal(profileMetrics({ matches_done: 2, matches_dnf: 1 }).completion, '67%');
});

test('profile shows turn pace and keeps null or partial figures as dashes', () => {
  assert.equal(profileMetrics({ turn_pace_s: 17.6 }).pace, '18 s');
  assert.equal(profileMetrics({ turn_pace_s: null }).pace, '—');
  const part = profileMetrics({ avg_3d: null, turn_pace_s: null, zombie_wave: null, matches_done: 1 });
  assert.deepEqual([part.average, part.pace, part.wave, part.completion], ['—', '—', null, '—']);
});

test('profile and head-to-head follow account IDs across nickname changes', async () => {
  const client = createOnlineClient({ api: async (path, method) => {
    assert.equal(path, '/profiles/same%2Fid');
    assert.equal(method, 'GET');
    return { account_id: 'same/id', h2h: { won: 3, lost: 2 } };
  } });
  for (const friend of ['Before', 'After'].map(nickname => ({ accountId: 'same/id', nickname }))) {
    assert.equal(profileMetrics(await client.loadProfile(friend.accountId)).record, '3–2');
  }
  const wrong = createOnlineClient({ api: async () => ({ account_id: 'different' }) });
  await assert.rejects(wrong.loadProfile('same/id'), /unavailable/);
});

const room = {
  id: 'a', status: 'playing', gameId: 'x01', seq: 7,
  seats: [{ controllerAccountId: 'me' }, { controllerAccountId: 'other', connected: false }],
  opts: { start: 40, legs: 2, sets: 1, out: 'double' },
  log: [{ t: 'dart', seg: 20, mult: 2 }],
};

test('leg reports require a completed leg and the current room sequence', () => {
  const sent = [];
  const client = createOnlineClient({ wsSend: msg => sent.push(msg) });
  client.onWsMessage({ type: 'room.state', room });
  const { legsEnded } = compute(roomToMatch(room));
  assert.equal(legsEnded, 1);
  assert.equal(client.sendLeg({ seq: 7, legsEnded: 0 }), false);
  assert.equal(client.sendLeg({ seq: 6, legsEnded }), false);
  assert.equal(client.sendLeg({ seq: 7, legsEnded }), true);
  assert.deepEqual(sent, [{ type: 'room.leg', roomId: 'a', seq: 7 }]);
});

test('a forfeit clears the game and tells the remaining player if it was void', async () => {
  for (const winnerSeat of [0, null]) {
    const client = createOnlineClient({
      getAccountId: () => 'me',
      api: async (path, method) => {
        assert.equal(path, '/rooms/a/forfeit');
        assert.equal(method, 'POST');
        return { room: { ...room, status: 'abandoned', winnerSeat } };
      },
    });
    client.onWsMessage({ type: 'room.state', room });
    await client.claimForfeit('a');
    assert.equal(client.room, null);
    assert.equal(client.notice, winnerSeat === 0 ? 'Won by forfeit' : 'Match void');
  }
});

test('a voluntary leave can award the other player a win without a disconnect', () => {
  const client = createOnlineClient({ getAccountId: () => 'other' });
  const live = { ...room, seats: room.seats.map(s => ({ ...s, connected: true })) };
  client.onWsMessage({ type: 'room.state', room: live });
  client.onWsMessage({ type: 'room.state', room: { ...live, status: 'abandoned', winnerSeat: 1 } });
  assert.equal(client.notice, 'Won by forfeit');
});

test('grace conflicts permit a retry and duplicate clicks and broadcasts have no effect', async () => {
  let attempts = 0, ended = 0;
  const done = { ...room, status: 'abandoned', winnerSeat: 0 };
  const client = createOnlineClient({
    getAccountId: () => 'me',
    api: async () => {
      if (++attempts === 1) throw new Error('Still in grace');
      return { room: done };
    },
    onRoom: (_, meta) => { if (meta.abandoned) ended++; },
  });
  client.onWsMessage({ type: 'room.state', room });
  await client.claimForfeit('a');
  assert.equal(client.room.id, 'a');
  await Promise.all([client.claimForfeit('a'), client.claimForfeit('a')]);
  client.onWsMessage({ type: 'room.state', room: done });
  assert.equal(attempts, 2);
  assert.equal(ended, 1);
  assert.equal(client.notice, 'Won by forfeit');
});
