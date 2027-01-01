// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from '../web/api.js';
import { createAccount, DEVICE_KEYS } from '../web/account.js';

const reply = (status, json) => async () => ({ ok: status < 400, status, json: async () => json });

test('a 401 looks like "not reached", so nothing queued is dropped', async () => {
  const e = await request(reply(401, { detail: 'Sign in first.' }), '/api/players').catch(e => e);
  assert.equal(e.status, undefined);
  assert.equal(e.signedOut, true);
});
test('other refusals still carry their status and message', async () => {
  const e = await request(reply(400, { detail: 'That name is taken' }), '/api/players', 'POST', { name: 'x' }).catch(e => e);
  assert.equal(e.status, 400);
  assert.equal(e.message, 'That name is taken');
  // what else the answer says goes with it: of a search that has to wait, until when (web/online.js, findMatch)
  const wait = await request(reply(429, { detail: 'Wait.', code: 'pause', pausedUntil: 5 }), '/api/matchmaking', 'POST', {}).catch(e => e);
  assert.deepEqual([wait.message, wait.status, wait.body], ['Wait.', 429, { detail: 'Wait.', code: 'pause', pausedUntil: 5 }]);
  assert.deepEqual(await request(reply(200, [1]), '/api/players'), [1]);
});

function setup(routes) {
  const mem = new Map(Object.entries({ players: [{ id: 1, name: 'Ann' }], pending: { m1: {} }, theme: 'dark' }));
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  const calls = [];
  const request = async (path, method = 'GET', body) => {
    calls.push([method, path, body]);
    const r = routes[`${method} ${path}`];
    if (r instanceof Error) throw r;
    return r;
  };
  return { mem, calls, account: createAccount({ request, store, onChange() {} }) };
}
const empty = v => v == null || (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);

test('the local server has no /api/me: not hosted', async () => {
  const { account } = setup({ 'GET /api/me': Object.assign(new Error('Not Found'), { status: 404 }) });
  await account.load();
  assert.equal(account.hosted, false);
});
test('who is signed in is not known until the server has answered, and can be asked again', async () => {
  const routes = { 'GET /api/me': new Error('Failed to fetch') };
  const { account, mem } = setup(routes);
  mem.set('hosted', true); mem.set('owner', 'a1');
  await account.load();
  assert.equal(account.known, false);
  routes['GET /api/me'] = Object.assign(new Error('Bad Gateway'), { status: 502 });  // the site restarting
  await account.load();
  assert.deepEqual([account.known, mem.get('hosted')], [false, true]);
  routes['GET /api/me'] = { hosted: true, account: { id: 'a1', nickname: 'Ann' } };
  await account.load();
  assert.deepEqual([account.known, account.account.id], [true, 'a1']);
});
test('the first sign-in makes the account: no form in between', async () => {
  const { account, calls, mem } = setup({
    'GET /api/me': { hosted: true, google_client_id: 'c', apple_client_id: 'a', facebook_app_id: 'f', email: true, account: null },
    'POST /auth/email/start': { sent: true },
    'POST /auth/email': { account: { id: 'a1', nickname: 'Ann', admin: false }, new: false },
    'POST /auth/google': { account: { id: 'a1', nickname: 'Ann', admin: false }, new: true },
    'POST /auth/facebook': { account: { id: 'a1', nickname: 'Ann', admin: false }, new: false },
    'POST /auth/apple': { account: { id: 'a1', nickname: 'Ann', admin: false }, new: false },
  });
  await account.load();
  assert.equal(account.hosted, true);
  assert.equal(account.clientId, 'c');
  assert.equal(account.appleId, 'a');
  assert.equal(account.facebookId, 'f');
  assert.equal(account.email, true);
  assert.equal(await account.signIn('google', { credential: 'tok' }), 'new');
  assert.deepEqual(calls.at(-1), ['POST', '/auth/google', { credential: 'tok' }]);
  assert.equal(account.account.nickname, 'Ann');
  assert.equal(mem.get('owner'), 'a1');
  assert.equal(mem.get('players').length, 1);  // what was on the device goes up to them
  assert.equal(await account.signIn('apple', { credential: 'tok2', name: 'Ann' }), 'in');
  assert.deepEqual(calls.at(-1), ['POST', '/auth/apple', { credential: 'tok2', name: 'Ann' }]);
  assert.equal(await account.signIn('facebook', { credential: 'tok3' }), 'in');
  assert.deepEqual(calls.at(-1), ['POST', '/auth/facebook', { credential: 'tok3' }]);
  await account.sendCode('ann@example.com');
  assert.deepEqual(calls.at(-1), ['POST', '/auth/email/start', { email: 'ann@example.com' }]);
  assert.equal(await account.signIn('email', { email: 'ann@example.com', code: '123456' }), 'in');
  assert.deepEqual(calls.at(-1), ['POST', '/auth/email', { email: 'ann@example.com', code: '123456' }]);
});
test('someone new by email has no name until they give one', async () => {
  const { account, calls } = setup({
    'GET /api/me': { hosted: true, email: true, account: null },
    'POST /auth/email': { account: { id: 'a1', nickname: 'Player', admin: false }, new: true, named: false },
    'PATCH /api/me': { account: { id: 'a1', nickname: 'Eve', admin: false } },
  });
  await account.load();
  assert.equal(await account.signIn('email', { email: 'eve@example.com', code: '123456' }), 'unnamed');
  await account.rename('Eve', true);
  assert.deepEqual(calls.at(-1), ['PATCH', '/api/me', { nickname: 'Eve', player: true }]);
  assert.equal(account.account.nickname, 'Eve');
});
test('hosted and signed out is locked; the server at home never is', async () => {
  const hosted = setup({ 'GET /api/me': { hosted: true, google_client_id: 'c', account: null },
    'POST /auth/google': { account: { id: 'a1', nickname: 'Ann', admin: false } } });
  assert.equal(hosted.account.undecided, true);   // never been here: nothing to go by
  assert.equal(hosted.account.locked, false);
  await hosted.account.load();
  assert.equal(hosted.account.undecided, false);
  assert.equal(hosted.account.locked, true);
  await hosted.account.signIn('google', { credential: 'tok' });
  assert.equal(hosted.account.locked, false);
  hosted.account.expired();
  assert.equal(hosted.account.locked, true);

  const home = setup({ 'GET /api/me': Object.assign(new Error('Not Found'), { status: 404 }) });
  await home.account.load();
  assert.equal(home.account.undecided, false);
  assert.equal(home.account.locked, false);
  assert.equal(home.mem.get('hosted'), false);
});
test('opening again goes by last time until the server answers', async () => {
  const routes = { 'GET /api/me': new Error('offline') };
  // hosted, and nobody was signed in: the welcome page straight away
  const out = setup(routes);
  out.mem.set('hosted', true);
  const again = createAccount({ request: async () => { throw new Error('offline'); }, store: { get: (k, d) => out.mem.get(k) ?? d, set: (k, v) => out.mem.set(k, v) } });
  assert.equal(again.undecided, false);
  assert.equal(again.locked, true);
  // someone was: they play on with no network
  out.mem.set('owner', 'a1');
  await again.load();
  assert.equal(again.locked, false);
  assert.equal(out.mem.get('hosted'), true);  // not reaching the server changes nothing
});
test('signing out empties this device for the next person; other settings stay', async () => {
  const { account, mem } = setup({
    'GET /api/me': { hosted: true, google_client_id: 'c', account: { id: 'a1', nickname: 'Ann', admin: false } },
    'POST /auth/signout': { ok: true },
  });
  mem.set('owner', 'a1');
  await account.load();
  await account.signOut();
  assert.equal(account.account, null);
  for (const k of DEVICE_KEYS) assert.ok(empty(mem.get(k)), k);
  assert.equal(mem.get('owner'), null);
  assert.equal(mem.get('theme'), 'dark');
});
test('a different person signing in does not inherit the last one\'s games', async () => {
  const { account, mem } = setup({
    'GET /api/me': { hosted: true, google_client_id: 'c', account: null },
    'POST /auth/google': { account: { id: 'b2', nickname: 'Bob', admin: false } },
  });
  mem.set('owner', 'a1');
  await account.load();
  assert.equal(await account.signIn('google', { credential: 'tok' }), 'in');
  assert.ok(empty(mem.get('players')) && empty(mem.get('pending')));
  assert.equal(mem.get('owner'), 'b2');
});
test('the last match found and the tab last used on the Online page are the person\'s, not the device\'s', async () => {
  const kept = { owner: 'a1', lastRandom: { owner: 'a1', id: 'r1', seats: [{ displayName: 'Cat' }] }, onlineTab: 'friends' };
  const replies = {
    'GET /api/me': { hosted: true, google_client_id: 'c', account: null }, 'POST /auth/signout': { ok: true },
    'POST /auth/google': { account: { id: 'a1', nickname: 'Ann', admin: false } },
  };
  const here = () => { const d = setup(replies); for (const [k, v] of Object.entries(kept)) d.mem.set(k, v); return d; };
  const again = here();  // Ann, whose session had run out
  await again.account.load();
  await again.account.signIn('google', {});
  assert.deepEqual([again.mem.get('lastRandom').id, again.mem.get('onlineTab')], ['r1', 'friends']);
  await again.account.signOut();
  assert.deepEqual([again.mem.get('lastRandom'), again.mem.get('onlineTab')], [null, null]);
  replies['POST /auth/google'] = { account: { id: 'b2', nickname: 'Bob', admin: false } };
  const other = here();
  await other.account.load();
  await other.account.signIn('google', {});
  assert.deepEqual([other.mem.get('lastRandom'), other.mem.get('onlineTab')], [null, null]);
});
test('a failed sign-out or delete clears nothing', async () => {
  const { account, mem } = setup({
    'GET /api/me': { hosted: true, google_client_id: 'c', account: { id: 'a1', nickname: 'Ann', admin: false } },
    'POST /auth/signout': new Error('offline'),
    'DELETE /api/me': new Error('offline'),
  });
  await account.load();
  await assert.rejects(account.signOut());
  await assert.rejects(account.remove());
  assert.equal(mem.get('players').length, 1);
  assert.equal(account.account.id, 'a1');
});
test('a guest who signs in is not taken to have seen the account\'s settings, whatever an earlier sign-out left here', async () => {
  const { account, mem } = setup({ 'POST /auth/google': { account: { id: 'a1', nickname: 'Ann', admin: false }, new: false } });
  mem.delete('owner');
  mem.set('settingsRev', 7);
  await account.signIn('google', {});
  assert.equal(mem.get('settingsRev'), null);
  mem.set('settingsRev', 8);  // Ann again, once her session has run out: what this device has seen still counts
  await account.signIn('google', {});
  assert.equal(mem.get('settingsRev'), 8);
});

test('somebody else signs in where a session ran out: all of the first one\'s goes, from the app\'s memory too, before it draws', async () => {
  const seen = [];
  const mem = new Map([['owner', 'a1'], ...DEVICE_KEYS.map(k => [k, 'Ann\'s'])]);
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  const account = createAccount({ store, request: async () => ({ account: { id: 'a2', nickname: 'Bob', admin: false } }),
    onClear: () => seen.push(`cleared, match ${mem.get('match')}`), onChange: () => seen.push(`drawn for ${account.account.nickname}`) });
  await account.signIn('google', {});
  assert.deepEqual(seen, ['cleared, match null', 'drawn for Bob']);
  for (const k of DEVICE_KEYS) assert.ok(empty(mem.get(k)), k);
  await account.signIn('google', {});  // Bob again: nothing of his goes
  assert.deepEqual(seen.slice(2), ['drawn for Bob']);
});
test('a session that ran out: signed out, nothing cleared', async () => {
  const { account, mem } = setup({ 'GET /api/me': { hosted: true, google_client_id: 'c', account: { id: 'a1', nickname: 'Ann', admin: false } } });
  await account.load();
  account.expired();
  assert.equal(account.account, null);
  assert.equal(mem.get('players').length, 1);
});
test('the paired cameras: known after load, kept up by refresh, nothing when signed out', async () => {
  const acc = { id: 'a1', nickname: 'Ann', admin: false };
  const routes = { 'GET /api/me': { hosted: true, google_client_id: 'c', account: acc, helper: null } };
  const { account } = setup(routes);
  await account.load();
  assert.equal(account.helper, null);
  routes['GET /api/me'] = { hosted: true, google_client_id: 'c', account: acc, helper: { connected: true, cameras: 3, platform: 'linux' } };
  await account.refresh();
  assert.deepEqual(account.helper, { connected: true, cameras: 3, platform: 'linux' });
  assert.equal(account.account.id, 'a1');
  account.expired();
  assert.equal(account.helper, null);
  routes['GET /api/me'] = new Error('offline');
  await assert.rejects(account.refresh());
});

test('at the home page\'s own address it is always the welcome page, and the app\'s address is remembered', async () => {
  const me = { hosted: true, google_client_id: 'c', home: 'https://darts.example', app: 'https://app.darts.example', account: { id: 'a1', nickname: 'Ann' } };
  const mem = new Map();
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  const at = origin => createAccount({ request: async () => me, store, origin });
  const front = at('https://darts.example');
  await front.load();
  assert.equal(front.front, true);
  assert.equal(front.locked, true);   // signed in or not
  assert.equal(front.account, null);
  assert.equal(front.app, 'https://app.darts.example');
  const again = at('https://darts.example');  // opened again, before the server has answered
  assert.equal(again.locked, true);
  assert.equal(again.app, 'https://app.darts.example');
  const app = at('https://app.darts.example');
  await app.load();
  assert.equal(app.front, false);
  assert.equal(app.locked, false);
  assert.equal(app.account.id, 'a1');
  assert.equal(app.home, 'https://darts.example');
  assert.equal(mem.get('front'), null);
});

// ---------- playing without an account ----------
const SPLIT = { hosted: true, google_client_id: 'c', home: 'https://darts.example', app: 'https://app.darts.example', account: null };
function device(me, origin, start = {}) {
  const mem = new Map(Object.entries(start));
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  let changes = 0;
  const routes = { 'GET /api/me': me, 'POST /auth/google': { account: { id: 'a1', nickname: 'Ann', admin: false } }, 'POST /auth/signout': { ok: true } };
  const request = async (path, method = 'GET') => { const r = routes[`${method} ${path}`]; if (r instanceof Error) throw r; return r; };
  return { mem, store, changes: () => changes, account: createAccount({ request, store, origin, onChange() { changes++; } }) };
}
test('with the home page at an address of its own, the app\'s address opens for someone not signed in', async () => {
  const { account, mem } = device(SPLIT, 'https://app.darts.example');
  await account.load();
  assert.equal(account.locked, false);  // the app, not the sign-in page
  assert.equal(account.guest, true);
  assert.equal(mem.get('guest') ?? null, null);  // nothing to remember: the address says it
  // the home page's own address is the welcome page still, and nobody is a guest there
  const front = device(SPLIT, 'https://darts.example');
  await front.account.load();
  assert.equal(front.account.locked, true);
  assert.equal(front.account.guest, false);
});
test('a guest gets the sign-in page when they ask for it, and can go back', async () => {
  const d = device(SPLIT, 'https://app.darts.example');
  await d.account.load();
  const before = d.changes();
  d.account.ask();
  assert.equal(d.account.locked, true);   // the sign-in page
  assert.equal(d.account.guest, true);    // still who they are
  assert.equal(d.changes(), before + 1);  // the app is told, to draw it
  d.account.play();
  assert.equal(d.account.locked, false);
  assert.equal(d.account.guest, true);
  d.account.ask();
  await d.account.signIn('google', { credential: 'tok' });
  assert.equal(d.account.locked, false);
  assert.equal(d.account.guest, false);
  d.account.expired();                    // their session runs out: a guest again, not sent to the sign-in page
  assert.equal(d.account.locked, false);
  assert.equal(d.account.guest, true);
});
test('where the home page and the app share an address, the welcome page comes first until they choose to play', async () => {
  const d = device({ hosted: true, google_client_id: 'c', account: null }, 'https://darts.example');
  await d.account.load();
  assert.equal(d.account.locked, true);
  assert.equal(d.account.guest, false);
  d.account.play();
  assert.equal(d.account.locked, false);
  assert.equal(d.account.guest, true);
  assert.equal(d.mem.get('guest'), true);
  // opened again, before the server has answered and after: straight to the app
  const again = createAccount({ request: async () => { throw new Error('offline'); }, store: d.store, origin: 'https://darts.example' });
  assert.equal(again.undecided, false);
  assert.equal(again.locked, false);
  assert.equal(again.guest, true);
});
test('what a guest made on this device is still there when they sign in, and gone for the next person when they sign out', async () => {
  const d = device(SPLIT, 'https://app.darts.example', { players: [{ id: -1, name: 'Ann' }], pending: { m1: {} }, theme: 'dark' });
  await d.account.load();
  assert.equal(d.account.guest, true);
  await d.account.signIn('google', { credential: 'tok' });
  assert.equal(d.mem.get('players').length, 1);        // theirs: it goes to the account (sync.js sends it)
  assert.ok(d.mem.get('pending').m1);
  assert.equal(d.mem.get('owner'), 'a1');
  await d.account.signOut();
  for (const k of DEVICE_KEYS) assert.ok(empty(d.mem.get(k)), k);
  assert.equal(d.mem.get('guest'), null);
  assert.equal(d.mem.get('theme'), 'dark');
  assert.equal(d.account.guest, true);                 // (at the app's own address the next person can play too)
});
test('a guest plays on with no network; the server at home has no guests', async () => {
  const d = device(SPLIT, 'https://app.darts.example');
  assert.equal(d.account.signedOut, false);  // never been here: nothing is known, and nothing is queued
  await d.account.load();
  assert.equal(d.account.signedOut, true);
  const offline = createAccount({ request: async () => { throw new Error('offline'); }, store: d.store, origin: 'https://app.darts.example' });
  assert.equal(offline.signedOut, true);     // opened again: known from last time, before the server answers
  assert.equal(offline.locked, false);
  assert.equal(offline.guest, true);
  await offline.load();
  assert.equal(offline.guest, true);
  const home = device(Object.assign(new Error('Not Found'), { status: 404 }), 'http://192.168.1.20:8000');
  await home.account.load();
  assert.equal(home.account.signedOut, false);
  assert.equal(home.account.guest, false);
  assert.equal(home.account.locked, false);
});

test('hub tour and demo last three visits per account, including repeat sign-ins', async () => {
  const login = { account: { id: 'a' } };
  const { account } = setup({ 'POST /auth/google': login });
  for (const visible of [true, true, true, false, false]) {
    await account.signIn('google', {});
    assert.equal(account.showHubIntro(), visible);
    assert.equal(account.showHubIntro(), visible);
    await account.signOut();
  }
  login.account = { id: 'b' };
  await account.signIn('google', {});
  assert.equal(account.showHubIntro(), true);
});

test('reloading the hub in the same tab preserves the third visit', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const tab = new Map(), device = new Map();
  const store = { get: (k, d) => device.get(k) ?? d, set: (k, v) => device.set(k, v) };
  const openHub = () => createAccount({ store }).showHubIntro();
  try {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
      getItem: k => tab.get(k) ?? null, setItem: (k, v) => tab.set(k, v),
    } });
    for (const visible of [true, true, true, false]) {
      tab.clear();
      assert.equal(openHub(), visible);
      assert.equal(openHub(), visible);
    }
  } finally {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous);
    else delete globalThis.sessionStorage;
  }
});

test('dailyCard: "New here?" goes after three days, though the app is never closed, or for good once it is over', async () => {
  const login = { account: { id: 'a' } };
  const { account, mem } = setup({ 'POST /auth/google': login, 'DELETE /api/me': {} });
  await account.signIn('google', {});
  for (const [day, visible] of [['d1', true], ['d1', true], ['d2', true], ['d3', true], ['d3', true], ['d4', false], ['d9', false]]) {
    assert.equal(account.newHere(day), visible, day);
  }
  login.account = { id: 'b' };
  await account.signIn('google', {});
  assert.equal(account.newHere('d9'), true, 'someone else here is new');
  account.introOver();
  assert.equal(account.newHere('d9'), false);
  assert.equal(account.newHere('d10'), false);
  assert.equal(account.showHubIntro(), false, 'and stays gone if dailyCard is turned off again');
  await account.remove();
  assert.deepEqual([mem.get('hubIntro:b'), mem.get('hubIntro:b:day')], [null, null], 'nothing is left of a deleted account');
});
