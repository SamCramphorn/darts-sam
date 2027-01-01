// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The app's live line to the server (web/app.js, connect): what comes in on it and is for the online client gets there.
// All else is stand-ins (tests/app/). In a file of its own: the app opens its line as it is loaded, if it has a host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./app/hooks.mjs', import.meta.url);

const lines = [];
const kept = new Map();
const $app = { innerHTML: '', addEventListener() {}, querySelectorAll: () => [], querySelector: () => null };
Object.assign(globalThis, {
  window: globalThis, addEventListener() {},
  history: { state: null, pushState() {}, replaceState() {}, go() {}, back() {} },
  location: { host: 'localhost', hash: '#/', protocol: 'http:' },
  localStorage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } },
  document: {
    getElementById: id => (id === 'app' ? $app : null), querySelector: () => null, querySelectorAll: () => [],
    addEventListener() {}, documentElement: {}, hidden: false, activeElement: null,
  },
  setInterval: () => 0,  // (the app's own timers would keep the test from ending)
  fetch: async () => ({ ok: false }),
  WebSocket: class { static OPEN = 1; readyState = 1; sent = []; constructor(url) { this.url = url; lines.push(this); } send(m) { this.sent.push(JSON.parse(m).type); } close() { this.closed = true; } },
});
globalThis.navigator ??= {};
const app = await import('../web/app.js');

test('app: what the site says of rooms, friends, invitations and the search for a match goes on to the online client', () => {
  assert.deepEqual(lines.map(l => l.url), ['ws://localhost/ws']);
  const got = [];
  app.online.onWsMessage = ev => { got.push(ev); return true; };
  const news = [{ type: 'matchmaking', state: 'found', offerId: 'o1' }, ...['room.state', 'room.ev', 'invite', 'invite-declined', 'invite-gone', 'presence', 'friends', 'cup-ready', 'account', 'pong'].map(type => ({ type }))];
  for (const ev of news) lines[0].onmessage({ data: JSON.stringify(ev) });
  assert.deepEqual(got, news);
});

test('app: a line that died without a word is given up after 30 seconds and made anew; the browser would take another minute', t => {
  const real = { setInterval, clearInterval, setTimeout }, clock = Date.now, later = [];
  let now = clock(), beat = null, answers = true;
  Object.assign(globalThis, { setInterval: fn => { beat = fn; return 1; }, clearInterval: () => { beat = null; }, setTimeout: (fn, ms) => { later.push([fn, ms]); return 0; } });
  Date.now = () => now;
  t.after(() => { Object.assign(globalThis, real); Date.now = clock; Object.assign(app.account, { hosted: false, account: null }); });
  Object.assign(app.account, { hosted: true, account: { id: 'ann' } });
  const line = lines.at(-1);
  const wait = (seconds, every = 5) => {
    for (let s = 0; s < seconds && beat; s += every) {
      now += every * 1000;
      const asked = line.sent.length;
      beat();
      if (answers && line.sent.length > asked) line.onmessage({ data: '{"type":"pong"}' });
    }
  };
  line.onopen();
  wait(120);
  assert.deepEqual([app.connected, line.closed, line.sent.length], [true, undefined, 8], 'asked every 15 seconds, and it answers');
  wait(600, 60);
  assert.deepEqual([app.connected, line.closed], [true, undefined], 'in a tab behind others the timers come round once a minute: no reason to give it up');
  answers = false;
  wait(25);
  assert.deepEqual([app.connected, line.closed], [true, undefined]);
  later.length = 0;
  wait(5);
  assert.deepEqual([app.connected, line.closed, line.onclose, line.onmessage, beat], [false, true, null, null, null], 'nothing more is heard of the old one');
  const [again, ms] = later.at(-1), before = lines.length;
  assert.equal(ms, 3000);
  again();
  assert.equal(lines.length, before + 1);
});
