// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Unreleased features in the app: hidden until the server says they are on (web/screens/home.js, account.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createAccount } from '../web/account.js';

register('./tourscreen/hooks.mjs', import.meta.url);
globalThis.document = { addEventListener() {}, querySelector: () => null, getElementById: () => null };
const H = await import('../web/screens/home.js');
const { account } = await import('./tourscreen/app.mjs');
const shown = () => [H.onlineEnabled(), H.cupsEnabled(), H.onlineFeature('boardSnaps'), H.careerEnabled(), H.arcadeEnabled(), H.featureOn('siegeModels')];
const at = (hostname, search = '') => { globalThis.location = { hostname, search }; };

test('features: hidden by default, shown one by one, all for an admin', () => {
  at('app.example');
  assert.deepEqual(shown(), [false, false, false, false, false, false]);
  account.features = ['online', 'career'];
  assert.deepEqual(shown(), [true, false, false, true, false, false]);
  account.features = ['onlineTournaments', 'boardSnaps', 'zombies', 'siegeModels'];
  assert.deepEqual(shown(), [false, false, false, false, true, true], 'parts of online play need it');
  account.features = [];
  account.account = { admin: true };
  assert.ok(shown().every(Boolean));
  account.account = null;
});

test('features: ?online=1 and the like work on this network only', () => {
  at('app.example', '?online=1&career=1&arcade=1');
  assert.ok(!shown().some(Boolean));
  at('server-sam', '?online=1');
  assert.deepEqual(shown(), [true, true, true, false, false, false]);
  at('localhost', '?arcade=1&career=1');
  assert.deepEqual(shown(), [false, false, false, true, true, false]);
  at('localhost', '?siegeModels=1');
  assert.deepEqual(shown(), [false, false, false, false, false, true]);
});

test('account: what is on is kept on the device for next time', async () => {
  const mem = new Map();
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  const make = features => createAccount({ store, origin: 'https://a.example', request: async () => ({ hosted: true, account: null, features }) });
  const one = make(['career']);
  assert.deepEqual(one.features, []);
  await one.load();
  assert.deepEqual(one.features, ['career']);
  assert.deepEqual(make().features, ['career'], 'known before the server answers');
  assert.equal(one.setFeatures(['career']), false);
  assert.equal(one.setFeatures(undefined), true);
  assert.deepEqual(make().features, []);
});
