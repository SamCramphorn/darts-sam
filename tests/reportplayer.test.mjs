// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Reporting a player (web/screens/reportplayer.js) without a browser: who can be picked, what is
// sent, what is said when it is refused, and nothing at all while it is off. The app is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const S = globalThis.__report = { on: true, chat: [], sent: [], fail: null };
const seat = (id, name, isGuest = false) => ({ controllerAccountId: id, displayName: name, isGuest });
S.room = { id: 'r1', seats: [seat('me', 'Ann'), seat('b', 'Bob')] };
const app = `const S = globalThis.__report;
export const account = { account: { id: 'me' } }, esc = s => String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const online = { get room() { return S.room; }, get chat() { return S.chat; } };
export const api = async (...a) => { S.sent.push(a); if (S.fail) throw S.fail; return { ok: true }; };
export const screen = 'online', match = null;`;
register('data:text/javascript,' + encodeURIComponent(`
const SWAP = { '../app.js': ${JSON.stringify(app)}, './home.js': 'export const playerReportsEnabled = () => globalThis.__report.on;' };
export async function resolve(spec, ctx, next) {
  return /reportplayer\\.js$/.test(ctx.parentURL ?? '') && SWAP[spec]
    ? { url: 'data:text/javascript,' + encodeURIComponent(SWAP[spec]), shortCircuit: true } : next(spec, ctx);
}`));

// Enough of a page for the one sheet: its fields by selector.
const field = () => ({ value: '', hidden: true, disabled: false, textContent: '', focus() { page.focused = this; } });
const page = { sheet: null, focused: null, counted: [] };
globalThis.window = { dartsCount: path => page.counted.push(path) };
globalThis.document = {
  querySelectorAll: () => [],
  createElement: () => {
    const fields = new Map();
    return { innerHTML: '', remove() { page.sheet = null; }, querySelectorAll: () => [],
      querySelector: s => fields.get(s) ?? fields.set(s, field()).get(s) };
  },
  body: { appendChild: el => (page.sheet = el) },
};
const R = await import('../web/screens/reportplayer.js');
const from = (id, msg) => ({ dataset: { id, msg }, isConnected: true, focus() { page.focused = this; } });
const submit = async () => { page.sheet.onsubmit({ preventDefault() {} }); await new Promise(done => setImmediate(done)); };
const $ = s => page.sheet.querySelector(s);

test('others in the room: each account once, never yourself, by their own name', () => {
  const seats = [seat('me', 'Ann'), seat('b', 'Bob'), seat('b', 'Mate', true), seat('c', 'Cat'), seat(null, 'Bot')];
  assert.deepEqual(R.othersIn(seats, 'me'), [{ id: 'b', name: 'Bob' }, { id: 'c', name: 'Cat' }]);
  assert.deepEqual(R.othersIn(null, 'me'), []);
});

test('off: no button and no sheet', () => {
  S.on = false;
  assert.equal(R.reportPlayerButton(), '');
  assert.equal(R.reportMessageButton({ id: 'm1', fromAccountId: 'b', fromName: 'Bob' }), '');
  R.openPlayerReport(from('b'));
  assert.equal(page.sheet, null);
  S.on = true;
});

test('buttons: on the others and their messages, not on your own', () => {
  assert.match(R.reportPlayerButton('b'), /data-act="online-report" data-id="b" aria-label="Report Bob"/);
  assert.equal(R.reportPlayerButton('me'), '');
  assert.equal(R.reportMessageButton({ id: 'm1', fromAccountId: 'me', fromName: 'Ann' }), '');
  assert.match(R.reportMessageButton({ id: 'm1', fromAccountId: 'b', fromName: '"<b>' }), /data-msg="m1" aria-label="Report this message from &quot;&lt;b>"/);
});

test('a message is sent with its reason and words, and only its kind of screen is counted', async () => {
  S.chat = [{ id: 'm1', fromAccountId: 'b', fromName: 'Bob', text: '<i>rude' }];
  const button = from('b', 'm1');
  R.openPlayerReport(button);
  assert.match(page.sheet.innerHTML, /&lt;i>rude/);
  await submit();
  assert.equal(S.sent.length, 0, 'a reason is needed');
  assert.equal($('[role="alert"]').textContent, 'Choose what is wrong.');
  $('#reportWhy').value = 'abuse';
  $('#reportText').value = '  he said it twice ';
  await submit();
  assert.deepEqual(S.sent, [['/rooms/r1/report', 'POST', { accountId: 'b', reason: 'abuse', text: 'he said it twice', messageId: 'm1' }]]);
  assert.match(page.sheet.innerHTML, /Report sent/);
  R.closePlayerReport();
  assert.equal(page.sheet, null);
  assert.equal(page.focused, button);
  assert.deepEqual(page.counted, ['/report-player']);
});

test('several others: it asks who; a refusal says why and keeps the sheet', async () => {
  S.room = { id: 'r1', seats: [seat('me', 'Ann'), seat('b', 'Bob'), seat('c', 'Cat')] };
  S.sent.length = 0;
  R.openPlayerReport(from());
  $('#reportWhy').value = 'cheating';
  await submit();
  assert.equal($('[role="alert"]').textContent, 'Choose a player.');
  $('#reportWho').value = 'c';
  S.fail = Object.assign(new Error('no'), { status: 429 });
  await submit();
  assert.equal(S.sent[0][2].accountId, 'c');
  assert.equal($('[role="alert"]').textContent, 'You have sent several reports. Try again later.');
  assert.equal($('[type="submit"]').disabled, false);
  R.closePlayerReport();
});

test('somebody who wrote and left can still be reported', () => {
  S.room = { id: 'r1', seats: [seat('me', 'Ann')] };
  R.openPlayerReport(from('b', 'm1'));
  assert.match(page.sheet.innerHTML, /Report Bob/);
  R.closePlayerReport();
});

test('a room that has closed: who was in it can be reported, and the sheet says the chat is gone', async () => {
  S.room = null;
  S.fail = null;
  S.sent.length = 0;
  R.roomEnded('r9', [seat('me', 'Ann')]);
  assert.equal(R.reportEndedButton(), '', 'nobody else was in it');
  R.roomEnded('r9', [seat('me', 'Ann'), seat('b', 'Bob')]);
  assert.match(R.reportEndedButton(), /data-ended="1">Report Bob</);
  R.openPlayerReport({ dataset: { ended: '1' }, isConnected: true, focus() {} });
  assert.match(page.sheet.innerHTML, /its chat is gone/);
  $('#reportWhy').value = 'abuse';
  await submit();
  assert.deepEqual(S.sent.map(s => [s[0], s[2].accountId]), [['/rooms/r9/report', 'b']]);
  R.closePlayerReport();
  S.on = false;
  assert.equal(R.reportEndedButton(), '');
  S.on = true;
});
