// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createOnlineClient, profileMetrics, roomToMatch } from '../web/online.js';
import { compute } from '../web/engine.js';
import { t } from '../web/i18n.js';

test('profile distinguishes missing measurements from genuine zeroes', () => {
  assert.deepEqual(profileMetrics(null), {
    average: '—', completion: '—', unfinished: '—', camera: '—', record: '—', pace: '—', tier: null, wave: null,
  });
  assert.deepEqual(profileMetrics({
    avg_3d: 0, matches_done: 0, matches_dnf: 2, cam_pct: 0, career_tier: 'Pub League',
    zombie_wave: 3, h2h: { won: 0, lost: 1 },
  }), {
    average: '0.00', completion: '0%', unfinished: 2, camera: '0%', record: '0–1', pace: '—', tier: 'Pub League', wave: 3,
  });
  assert.equal(profileMetrics({ matches_done: 2, matches_dnf: 1 }).completion, '67%');
});

test('your own card says who can see it: friends, and anyone in a room with you (hoststore.py online_profile)', () => {
  const page = readFileSync(new URL('../web/screens/online.js', import.meta.url), 'utf8');
  assert.match(page, /t\('Your friends see this card, and so can anyone in a room with you\. /);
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

test('the one who stays is told who left and whether anybody wins', async () => {
  const seats = [{ controllerAccountId: 'me', displayName: 'Ann' }, { controllerAccountId: 'other', displayName: 'Bob' }];
  const live = { ...room, seats };
  const told = (end, me = 'me') => {
    let meta;
    const client = createOnlineClient({ getAccountId: () => me, onRoom: (_, m) => { meta = m; } });
    client.onWsMessage({ type: 'room.state', room: live });
    client.onWsMessage({ type: 'room.state', room: { ...live, status: 'abandoned', ...end } });
    assert.deepEqual(meta.noticeVars, client.noticeVars);
    return t(client.notice, client.noticeVars);
  };
  const left = { leftBy: 'other', leftHow: 'left' };
  assert.equal(told({ ...left, winnerSeat: 0 }), 'Bob left the match. You win.');
  assert.equal(told({ ...left, winnerSeat: null }), 'Bob left before Leg 1 ended, so nobody wins.');
  const gone = { leftBy: 'other', leftHow: 'timeout' };
  assert.equal(told({ ...gone, winnerSeat: 0 }), 'Bob did not come back. You win.');
  assert.equal(told({ ...gone, winnerSeat: null }), 'Bob did not come back before Leg 1 ended, so nobody wins.');
  // the one who was away, back later
  assert.equal(told({ ...gone, winnerSeat: 0 }, 'other'), 'You were away too long, so Ann ended the match and won.');
  assert.equal(told({ ...left, winnerSeat: null }, 'other'), 'You left before Leg 1 ended, so nobody wins.');
  // three players: nobody can win by one leaving
  const three = [...seats, { controllerAccountId: 'cat', displayName: 'Cat' }];
  assert.equal(told({ ...left, winnerSeat: null, seats: three }), 'Bob left the match, so it ended. Nobody wins.');
});

test('loading a void match later says it was void, not that the host closed it', async () => {
  const client = createOnlineClient({ getAccountId: () => 'me', api: async () => ({ room: { ...room, status: 'abandoned', winnerSeat: null } }) });
  await client.loadRoom('a');
  assert.equal(client.notice, 'Match void');
});

test('only a game with legs speaks of Leg 1, and the line under the title says what counts', () => {
  const seats = [{ controllerAccountId: 'me', displayName: 'Ann' }, { controllerAccountId: 'other', displayName: 'Bob' }];
  const told = (gameId, end, me = 'me') => {
    let meta;
    const client = createOnlineClient({ getAccountId: () => me, onRoom: (_, m) => { meta = m; } });
    client.onWsMessage({ type: 'room.state', room: { ...room, gameId, seats } });
    client.onWsMessage({ type: 'room.state', room: { ...room, gameId, seats, status: 'abandoned', leftBy: 'other', leftHow: 'left', ...end } });
    return [meta.notice, meta.left.line];
  };
  const one = [{ type: 'dart', seg: 20, mult: 1 }];
  assert.deepEqual(told('cricket', { winnerSeat: null, log: one }), ['{name} left the match, so it ended. Nobody wins.', 'The darts you threw still count in your stats.']);
  assert.deepEqual(told('cricket', { winnerSeat: null, log: [] }), ['{name} left the match, so it ended. Nobody wins.', ''], 'nobody had thrown one');
  assert.deepEqual(told('x01', { winnerSeat: 0 }), ['{name} left the match. You win.', 'The win counts, and so do the darts you threw.']);
  assert.equal(told('cricket', { winnerSeat: null, leftHow: 'timeout' }, 'other')[0], 'You were away too long and the match ended. Nobody wins.');
  assert.equal(told('x01', { winnerSeat: 0 }, 'other')[1], 'It counts as a match you left unfinished.');
});

test('the throw-off for the bull: one dart goes to the server, and leaving it counts for nothing', async () => {
  const sent = [];
  let meta;
  const throwing = {
    ...room, status: 'lobby', log: [], seats: [{ controllerAccountId: 'me', displayName: 'Ann' }, { controllerAccountId: 'other', displayName: 'Bob' }],
    bull: { round: 2, again: true, last: {}, thrown: [] },
  };
  const client = createOnlineClient({
    getAccountId: () => 'me', wsSend: m => { sent.push(m); return true; }, onRoom: (_, m) => { meta = m; },
    api: async path => { sent.push(path); return { room: { ...throwing, status: 'abandoned', leftBy: 'other', leftHow: 'timeout' } }; },
  });
  client.onWsMessage({ type: 'room.state', room: throwing });
  sent.length = 0;
  assert.equal(client.sendBullDart({ t: 'dart', seg: 25, mult: 1 }), true);
  assert.deepEqual(sent, [{ type: 'room.bull.dart', roomId: 'a', round: 2, ev: { t: 'dart', seg: 25, mult: 1 } }]);
  await client.claimForfeit('a');
  assert.equal(sent.at(-1), '/rooms/a/forfeit');
  assert.equal(meta.notice, '{name} did not come back before Leg 1 ended, so nobody wins.');
  assert.equal(meta.left.line, 'No match dart was thrown, so nothing counts.');
});
