// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { createOnlineClient } from '../web/online.js';

test('friends can exchange an invite without automatically joining or leaving a lobby', async () => {
  const calls = [], prompts = [];
  const room = { id: 'test1', status: 'lobby', code: 'ABC234', seats: [] };
  const client = createOnlineClient({
    api: async (...args) => { calls.push(args); return { room }; },
    onInvite: invite => prompts.push(invite),
  });
  const invite = { type: 'invite', roomId: room.id, code: room.code, from: { nickname: 'Friend' } };
  client.onWsMessage({ ...invite, code: 'bad' });
  client.onWsMessage(invite);
  assert.deepEqual(prompts, [{ code: room.code, name: 'Friend', roomId: 'test1' }]);
  assert.equal(await client.inviteFriend('alice'), false);
  assert.equal(calls.length, 0);
  await client.joinRoom({ code: prompts[0].code });
  client.onWsMessage(invite);
  assert.equal(prompts.length, 1);
  assert.equal(await client.inviteFriend('alice'), true);
  assert.deepEqual(calls.at(-1), ['/rooms/test1/invite', 'POST', { accountId: 'alice' }]);
});

test('declining posts to the room and the host hears who declined', async () => {
  const calls = [], declined = [];
  const client = createOnlineClient({
    api: async (...args) => { calls.push(args); return { ok: true }; },
    onInviteDeclined: d => declined.push(d),
  });
  assert.equal(await client.declineInvite(''), false);
  assert.equal(calls.length, 0);
  assert.equal(await client.declineInvite('r/1'), true);
  assert.deepEqual(calls[0], ['/rooms/r%2F1/invite/decline', 'POST']);
  client.onWsMessage({ type: 'invite-declined', from: { nickname: 'Bob' } });
  client.onWsMessage({ type: 'invite-declined', from: {} });
  assert.deepEqual(declined, [{ name: 'Bob' }]);
});

test('accepting an invite joins the room by its code', async () => {
  const calls = [];
  const room = { id: 'r1', status: 'lobby', code: 'ABC234', seats: [] };
  const client = createOnlineClient({ api: async (...args) => { calls.push(args); return { room }; } });
  await client.joinRoom({ code: 'ABC234' });
  assert.equal(calls[0][1], 'POST');
  assert.match(calls[0][0], /^\/rooms/);
  assert.equal(client.room.id, 'r1');
});

test('the bell holds the invites until they are answered or their room goes', async () => {
  const calls = [], counts = [];
  const waiting = [{ roomId: 'r1', code: 'ABC234', from: { nickname: 'Ann' } }, { roomId: 'r2', code: 'DEF567', from: { nickname: 'Cat' } }, { roomId: 'r3', code: 'bad' }];
  const client = createOnlineClient({
    api: async (path, method) => { calls.push([path, method]); return path === '/invites' ? { invites: waiting } : { ok: true }; },
    onInvites: () => counts.push(client.invites.filter(i => !i.gone).length),
  });
  await client.loadInvites();
  assert.deepEqual(client.invites.map(i => i.roomId), ['r1', 'r2']);
  client.onWsMessage({ type: 'invite-gone', roomId: 'r1', why: 'started' });
  assert.equal(client.invites[0].gone, 'started');  // kept, so an open list can say why
  await client.declineInvite('r2');
  assert.deepEqual(counts, [2, 1, 0]);
  const older = createOnlineClient({ api: async () => { throw Object.assign(new Error('Not Found'), { status: 404 }); } });
  await older.loadInvites();
  assert.deepEqual(older.invites, []);
});
