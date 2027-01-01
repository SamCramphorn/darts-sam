// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// What somebody new starts with (web/newdefaults.js): who is new, and what becomes of a guest's when they sign in.
// (When the app asks is in app.test.mjs, the whole board and the caller's switch in flashhold.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { NEW_DEFAULTS, giveGuest, isNew, signedIn } from '../web/newdefaults.js';
import { DEVICE_KEYS } from '../web/account.js';
import { seatGuest } from '../web/guestplay.js';
import { createSync } from '../web/sync.js';

// A device, and the account signed in to on it (its settings as saved; none: null).
function rig(account = null) {
  const kept = new Map();
  const store = { get: (k, d) => kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d, set: (k, v) => kept.set(k, JSON.stringify(v)) };
  const srv = { up: false, rev: account ? 4 : 0, settings: account };
  const api = async (path, method = 'GET', body) => {
    if (!srv.up) throw new TypeError('Failed to fetch');
    if (path === '/settings') return structuredClone({ ...(srv.settings ? { settings: srv.settings } : {}), settings_rev: srv.rev });
    if (path === '/settings/settings') { srv.settings = body.value; return { ok: true, rev: ++srv.rev }; }
    if (path === '/players') return method === 'POST' ? { id: 1, ...body } : [{ id: 1, name: 'Ann' }];
    return [];
  };
  const data = createSync({ store, api, starts: { voice: false } });
  // Signs in, as screens/landing.js does, and gives back the settings the account has then, and this device.
  const signIn = async (fresh, on = true) => {
    const changed = signedIn({ store, data, fresh, on });
    srv.up = true;
    assert.equal(await data.sync(true), true);
    const { saves, ...there } = srv.settings ?? {};
    return { changed, there: srv.settings && there, here: store.get('settings', null) };
  };
  return { store, data, srv, signIn };
}
const guest = { guest: true, account: null };

test('new: no game played, nor begun, and none of them set', () => {
  const { store, data } = rig();
  assert.equal(isNew(store), true);
  seatGuest({ account: guest, players: [], setup: { players: [] }, data, store, name: 'Guest' });
  assert.equal(isNew(store), true, 'a guest who looked in before, and never played');
  store.set('settings', { voice: false, lang: 'de', theme: 'stage' });
  assert.equal(isNew(store), true, 'a language and a look are no reason against');
  store.set('totals', { darts: 0, reports: 0 });
  assert.equal(isNew(store), true, 'counted, and nobody has thrown a dart');
  for (const [key, value] of [['match', { id: 'm' }], ['pending', { m: { seq: 1 } }], ['recent', [{ id: 'm' }]], ['totals', { darts: 1, reports: 0 }],
    ['settings', { voice: true }], ['settings', { voice: false, view: 'cards' }], ['settings', { voice: false, simple: false }],
    ['settings', { voice: false, eachDart: false }], ['settings', { voice: false, tvCam: false }]]) {
    const was = store.get(key, null);
    store.set(key, value);
    assert.equal(isNew(store), false, `${key} ${JSON.stringify(value)}`);
    store.set(key, was);
  }
  assert.equal(isNew(store), true);
});

test('a guest is given them on the device only, once, and keeps what they had picked', () => {
  const { store } = rig();
  store.set('settings', { voice: false, lang: 'de' });
  assert.deepEqual(giveGuest(store), { lang: 'de', ...NEW_DEFAULTS });
  assert.deepEqual(store.get('settings'), { lang: 'de', ...NEW_DEFAULTS });
  assert.deepEqual([store.get('dirty', {}), store.get('settingsChanged', [])], [{}, []], 'nothing is waiting to be sent');
  assert.equal(isNew(store), false);
});

test('a guest who signs up takes them along, with what they changed', async () => {
  const { store, data, signIn } = rig();
  giveGuest(store);
  data.saveSetting('settings', { ...store.get('settings'), view: 'cards', theme: 'stage' });
  const want = { ...NEW_DEFAULTS, view: 'cards', theme: 'stage' };
  assert.deepEqual(await signIn(true), { changed: true, there: want, here: want });
});

test('signing up straight away gives them too, while the feature is on, unless somebody has played here', async () => {
  assert.deepEqual(await rig().signIn(true), { changed: true, there: { ...NEW_DEFAULTS }, here: { ...NEW_DEFAULTS } });
  assert.deepEqual(await rig().signIn(true, false), { changed: false, there: null, here: null });
  const played = rig();  // a guest from before there were any, with a game waiting to go up
  played.store.set('pending', { m1: { quit: true, seq: 2 } });
  assert.deepEqual(await played.signIn(true), { changed: false, there: null, here: null });
});

test('signing in to an account they had: its settings are as they were, and a guest\'s own change goes on them', async () => {
  const saved = { voice: false, theme: 'arcade', simple: false, flags: { 1: 'GB' } };
  const one = rig(saved);
  giveGuest(one.store);
  assert.deepEqual(await one.signIn(false), { changed: true, there: saved, here: saved });
  const two = rig(saved);
  giveGuest(two.store);
  two.data.saveSetting('settings', { ...two.store.get('settings'), view: 'cards' });
  const want = { ...saved, view: 'cards' };
  assert.deepEqual(await two.signIn(false), { changed: true, there: want, here: want });
});

test('an account from before that never changed a setting goes on as it was', async () => {
  const { store, signIn } = rig();
  giveGuest(store);
  assert.deepEqual(await signIn(false), { changed: true, there: null, here: null });
});

test('signing out leaves none of it for the next person', () => {
  const { store } = rig();
  giveGuest(store);
  for (const k of DEVICE_KEYS) store.set(k, null);
  assert.deepEqual([store.get('settings', null), store.get('newDefaults', null)], [null, null]);
  assert.equal(isNew(store), true);
});
