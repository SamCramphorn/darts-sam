// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Blocking a player from the room, and what stands in place of online play (web/screens/onlinesafety.js),
// without a browser: the app is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const seat = (id, name) => ({ controllerAccountId: id, displayName: name });
const S = globalThis.__safety = { on: true, sent: [], left: 0, blocked: [], fail: null, account: { account: { id: 'me' }, rulesDue: null, rulesAgreed() { this.rulesDue = null; } } };
S.room = { id: 'r1', status: 'lobby', opts: {}, seats: [seat('me', 'Ann'), seat('b', 'Bob <b>')] };
const app = `const S = globalThis.__safety;
export const account = S.account, esc = s => String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const online = { get room() { return S.room; }, get friends() { return { blocked: S.blocked }; }, loadFriends: async () => {} };
export const api = async (...a) => { S.sent.push(a); if (S.fail) throw S.fail; return { ok: true }; };
export const screen = 'online', match = null;`;
register('data:text/javascript,' + encodeURIComponent(`
const SWAP = { '../app.js': ${JSON.stringify(app)}, './game.js': 'export const renderGame = () => {};', './tournament.js': 'export const renderTournament = () => {};',
  './home.js': 'export const playerBlockEnabled = () => globalThis.__safety.on, playerReportsEnabled = () => false;',
  './online.js': 'export const renderOnline = () => {}, onlineAct = act => { if (act === "online-leave") globalThis.__safety.left++; };' };
export async function resolve(spec, ctx, next) {
  return /(onlinesafety|reportplayer)\\.js$/.test(ctx.parentURL ?? '') && SWAP[spec]
    ? { url: 'data:text/javascript,' + encodeURIComponent(SWAP[spec]), shortCircuit: true } : next(spec, ctx);
}`));
let sheet = null;
globalThis.document = {
  createElement: () => {
    const fields = new Map();
    return { innerHTML: '', remove() { sheet = null; }, querySelectorAll: () => [],
      querySelector(s) {
        if (s === 'select' && !this.innerHTML.includes('<select')) return null;
        return fields.get(s) ?? fields.set(s, { value: '', hidden: true, disabled: false, textContent: '', focus() {} }).get(s);
      } };
  },
  body: { appendChild: el => (sheet = el) },
};
const B = await import('../web/screens/onlinesafety.js');
const from = id => ({ dataset: { id }, isConnected: true, focus() {} });
const submit = async () => { sheet.onsubmit({ preventDefault() {} }); await new Promise(done => setImmediate(done)); };

test('the button: on others, not on yourself, not once blocked, and not while it is off', () => {
  assert.match(B.blockPlayerButton('b'), /data-act="online-block" data-id="b" aria-label="Block Bob &lt;b>"/);
  assert.equal(B.blockPlayerButton('me'), '');
  S.blocked = [{ accountId: 'b' }];
  assert.equal(B.blockPlayerButton('b') + B.blockPlayerButton(), '');
  S.blocked = [];
  S.on = false;
  assert.equal(B.blockPlayerButton('b'), '');
  B.openBlock(from('b'));
  assert.equal(sheet, null);
  S.on = true;
});

test('a block is sent once asked for, and an open lobby is left; a match or a fixture is not', async () => {
  for (const [room, left] of [[{ status: 'lobby', opts: {} }, 1], [{ status: 'playing', opts: {} }, 0], [{ status: 'lobby', opts: { fixture: { kind: 'league' } } }, 0]]) {
    Object.assign(S, { sent: [], left: 0 });
    Object.assign(S.room, room);
    B.openBlock(from('b'));
    assert.equal(/You will leave this room/.test(sheet.innerHTML), !!left);
    assert.equal(S.sent.length, 0);
    await submit();
    assert.deepEqual(S.sent, [['/rooms/r1/block', 'POST', { accountId: 'b' }]]);
    assert.equal(S.left, left);
    assert.match(sheet.innerHTML, /Bob &lt;b> is blocked/);
    B.closeBlock();
  }
  S.fail = Object.assign(new Error('x'), { status: 404 });
  B.openBlock(from('b'));
  await submit();
  assert.equal(sheet.querySelector('[role="alert"]').textContent, 'This player can no longer be blocked from here.');
  B.closeBlock();
  S.fail = null;
});

test('what stands in the way: nothing, the rules until agreed to, or a suspension', async () => {
  assert.equal(B.gateHtml(), '');
  S.account.rulesDue = 'v2';
  assert.match(B.gateHtml(), /href="terms.html".*online-rules-agree/s);
  S.sent = [];
  await B.agreeRules();
  assert.deepEqual(S.sent, [['/online-rules', 'POST', { version: 'v2' }]]);
  assert.equal(B.gateHtml(), '');
  S.account.account.suspended = true;
  assert.match(B.gateHtml(), /Suspended from online play/);
  assert.doesNotMatch(B.gateHtml(), /online-rules-agree/);
});
