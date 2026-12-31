// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw-off for the bull on its own (web/screens/bulloff.js), with stand-ins for the app and the board around it.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const app = globalThis.__bull = { screen: 'online', liveLine: 'line 1', sent: [], room: null, rtc: { localState: {}, peers: {} } };
const parts = new Map();
const part = sel => {
  if (!parts.has(sel)) parts.set(sel, { innerHTML: '', hidden: false, classList: { toggle() {} } });
  return parts.get(sel);
};
let drawn = false;
app.$app = { set innerHTML(_) { drawn = true; }, querySelector: sel => (sel === '.bullup.online' ? (drawn ? part(sel) : null) : part(sel)) };
app.online = { get room() { return app.room; }, sendBullDart: ev => { app.sent.push(ev); return true; } };
const timers = new Map();
let nextTimer = 1;
globalThis.setInterval = fn => { timers.set(nextTimer, fn); return nextTimer++; };
globalThis.clearInterval = id => timers.delete(id);
const second = () => { for (const fn of [...timers.values()]) fn(); };
let asks = [];
globalThis.document = {
  createElement: () => {
    const buttons = [{ focus() {} }, {}];
    const el = { querySelectorAll: () => buttons, remove: () => { asks = asks.filter(a => a !== el); } };
    return el;
  },
  body: { appendChild: el => { asks.push(el); return el; } },
};

const stubs = {
  '../app.js': `const b = globalThis.__bull;
    export let screen = b.screen, liveLine = b.liveLine;
    b.sync = () => { screen = b.screen; liveLine = b.liveLine; };
    export const { $app, online, rtc } = b, connected = true, account = { account: { id: 'ann' } }, esc = String;
    export const setScreen = s => { screen = b.screen = s; };
    export const fit = () => {}, refreshStatus = () => {}, say = () => {};`,
  '../board.js': 'export const buildBoard = () => ({ showDarts() {}, showTarget() {} }), bullFar = () => ({ kind: "none" });',
  './online.js': 'export const callHtml = () => "call buttons";',
  './start.js': 'export const nth = String;',
};
register('data:text/javascript,' + encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export const resolve = (spec, ctx, next) => (/screens\\/bulloff\\.js$/.test(ctx.parentURL ?? '') && stubs[spec] ? { url: 'bull-stub:' + spec, shortCircuit: true } : next(spec, ctx));
export const load = (url, ctx, next) => (url.startsWith('bull-stub:') ? { format: 'module', source: stubs[url.slice(10)], shortCircuit: true } : next(url, ctx));`));
const bull = await import('../web/screens/bulloff.js');

const go = change => { Object.assign(app, change); app.sync(); };
function throwOff() {
  bull.bulloffEnd();
  asks = [];
  drawn = false;
  app.sent.length = 0;
  app.rtc.localState = {};
  app.room = { id: 'r1', status: 'lobby', bull: { round: 1, again: false, thrown: [], last: {} },
    seats: [{ controllerAccountId: 'ann', displayName: 'Ann', connected: true }, { controllerAccountId: 'bob', displayName: 'Bob', connected: true }] };
  go({ screen: 'online', liveLine: 'line 1' });
  bull.renderBulloff();
}
const dart = { seg: 20, mult: 1, x: 1, y: 2 };
const throwIt = () => { bull.bulloffDart(dart); second(); second(); second(); };

test('a dart lost with the connection is sent again on the new line, and one that arrived is not', () => {
  throwOff();
  throwIt();
  bull.bulloffRoom(app.room);  // the other's dart is in, say, and mine is still on its way
  assert.equal(app.sent.length, 1);
  go({ liveLine: 'line 2' });
  bull.bulloffRoom(app.room);
  bull.bulloffRoom(app.room);
  assert.deepEqual(app.sent, [{ t: 'dart', ...dart }, { t: 'dart', ...dart }]);
  app.room.bull.thrown = ['ann'];
  bull.bulloffRefused();  // "already in": the first one had arrived after all
  bull.renderBulloff();
  assert.match(part('.banner').innerHTML, /Waiting for Bob to throw/);
  go({ liveLine: 'line 3' });
  bull.bulloffRoom(app.room);
  assert.equal(app.sent.length, 2);
});

test('a refused dart can be thrown again', () => {
  throwOff();
  throwIt();
  bull.bulloffRefused();
  assert.match(part('.banner').innerHTML, /Throw again/);
  throwIt();
  assert.equal(app.sent.length, 2);
});

test('its clocks never pull back a player who has gone to another screen', () => {
  throwOff();
  app.room.seats[1].connected = false;
  app.room.seats[1].graceUntil = Date.now() + 60000;
  bull.renderBulloff();
  bull.bulloffDart(dart);
  go({ screen: 'settings' });
  for (let i = 0; i < 4; i++) second();
  assert.equal(app.screen, 'settings');
  assert.equal(app.sent.length, 1);  // the dart still goes
  assert.equal(timers.size, 0);
});

test('once it is decided there is no way to leave it as though nothing had begun', () => {
  throwOff();
  bull.askLeaveBull();
  assert.equal(asks.length, 1);
  assert.equal(part('[data-act="online-bull-back"]').hidden, false);
  app.room = { ...app.room, status: 'playing', bull: { round: 1, thrown: ['ann', 'bob'], last: { ann: dart, bob: dart }, done: true, winner: 'ann' } };
  bull.holdBullResult(app.room, () => {});
  assert.equal(asks.length, 0);
  assert.equal(part('[data-act="online-bull-back"]').hidden, true);
  bull.bulloffEnd();
});

test('a microphone left on in the lobby has its buttons here', () => {
  throwOff();
  assert.equal(part('.calls').innerHTML, '');
  app.rtc.localState = { audio: true };
  bull.renderBulloff();
  assert.equal(part('.calls').innerHTML, 'call buttons');
});
