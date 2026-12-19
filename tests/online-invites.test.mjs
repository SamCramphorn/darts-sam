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
  const invite = { type: 'invite', code: room.code, from: { nickname: 'Friend' } };
  client.onWsMessage({ ...invite, code: 'bad' });
  client.onWsMessage(invite);
  assert.deepEqual(prompts, [{ code: room.code, name: 'Friend' }]);
  assert.equal(await client.inviteFriend('alice'), false);
  assert.equal(calls.length, 0);
  await client.joinRoom({ code: prompts[0].code });
  client.onWsMessage(invite);
  assert.equal(prompts.length, 1);
  assert.equal(await client.inviteFriend('alice'), true);
  assert.deepEqual(calls.at(-1), ['/rooms/test1/invite', 'POST', { accountId: 'alice' }]);
});
