// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// An online tournament match that waits for its player: what the bell, Home and Play's bar are given
// (web/screens/onlinetour.js, cupNews). The app is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const S = globalThis.__cups = { on: true, room: null, list: [], asked: 0, account: { id: 'me' } };
const app = `const S = globalThis.__cups;
export const account = { hosted: true, get account() { return S.account; } }, online = { get room() { return S.room; } };
export const api = async () => { S.asked++; if (S.fail) throw new Error('offline'); return { tournaments: S.list }; };
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const screen = 'hub', $app = null, cameraCount = 0, connected = true, goStore = null, phone = {}, store = { get: (k, d) => d };
export const fit = null, mark = null, pageFoot = null, pageHead = null, redraw = null, refreshStatus = null, setScreen = null;`;
register('data:text/javascript,' + encodeURIComponent(`
const SWAP = { '../app.js': ${JSON.stringify(app)}, './home.js': 'export const cupsEnabled = () => globalThis.__cups.on;',
  './onlinesafety.js': 'export const gateHtml = null;', './invited.js': 'export const invitedHtml = null;', './online.js': 'export const openOnline = null;',
  './bracket.js': 'export const animate = null, drawBracket = null, showSlot = null, sizeBracket = null;' };
export async function resolve(spec, ctx, next) {
  return /screens\\/onlinetour\\.js$/.test(ctx.parentURL ?? '') && SWAP[spec]
    ? { url: 'data:text/javascript,' + encodeURIComponent(SWAP[spec]), shortCircuit: true } : next(spec, ctx);
}`));
globalThis.document = { addEventListener() {} };
globalThis.addEventListener = () => {};
const C = await import('../web/screens/onlinetour.js');

const cup = (match, more = {}) => ({
  id: 't1', name: 'Friday <Cup>', status: 'running', me: 1, entrants: [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob' }],
  matches: [{ slot: 0, a: 1, b: 2, mine: true, room: null, ...match }],
  bracket: { data: { slots: [{ round: 0, a: 1, b: 2, winner: null }], rounds: [{ legs: 1 }] } }, ...more,
});

test('a match that can be played waits in all three places, by name, until it is played', async () => {
  S.list = [cup()];
  assert.equal(await C.loadCupNews(), true);
  assert.equal(await C.loadCupNews(), false, 'nothing new: nothing is drawn again');
  assert.deepEqual(C.cupNews().map(n => [n.id, n.slot]), [['t1', 0]]);
  for (const html of [C.cupNewsHtml(), C.cupCardHtml(), C.cupBarHtml()]) {
    assert.match(html, /Friday &lt;Cup>/);
    assert.match(html, /Bob/);
    assert.match(html, /data-slot="0"/);
  }
  S.list = [cup({ room: { id: 'r1', status: 'lobby' } })];
  await C.loadCupNews();
  assert.equal(C.cupNews().length, 1);
  S.room = { id: 'r1', opts: { fixture: { kind: 'tournament', ref: 't1', slot: 0 } } };
  assert.equal(C.cupNews().length, 0, 'not while they are in its room');
  S.room = null;
  for (const t of [cup({ room: { id: 'r1', status: 'playing' } }), cup({ mine: false }), cup({}, { status: 'finished' }), cup({}, { status: 'open', matches: [] })]) {
    S.list = [t];
    await C.loadCupNews();
    assert.equal(C.cupNews().length, 0, JSON.stringify(t));
  }
});

test('nothing with the feature off or nobody signed in, and the site is not asked; no answer keeps what was known', async () => {
  S.list = [cup()];
  await C.loadCupNews();
  S.fail = true;
  assert.equal(await C.loadCupNews(), false);
  assert.equal(C.cupNews().length, 1);
  S.fail = false;
  const before = S.asked;
  S.on = false;
  assert.equal(await C.loadCupNews(), false);
  assert.equal(C.cupNewsHtml() + C.cupCardHtml() + C.cupBarHtml(), '');
  S.on = true;
  S.account = null;
  assert.equal(await C.loadCupNews(), false);
  assert.equal(C.cupNews().length, 0);
  assert.equal(S.asked, before);
});
