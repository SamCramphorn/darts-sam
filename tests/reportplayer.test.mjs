// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Reporting a player (web/screens/reportplayer.js) without a browser: who can be picked, what is
// sent, what is said when it is refused, and nothing at all while it is off. The app is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const S = globalThis.__report = { on: true, finds: false, chat: [], sent: [], fail: null };
const seat = (id, name, isGuest = false) => ({ controllerAccountId: id, displayName: name, isGuest });
S.room = { id: 'r1', seats: [seat('me', 'Ann'), seat('b', 'Bob')] };
const app = `const S = globalThis.__report;
export const account = { account: { id: 'me' } }, esc = s => String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const online = { get room() { return S.room; }, get chat() { return S.chat; } };
export const api = async (...a) => { S.sent.push(a); if (S.fail) throw S.fail; return { ok: true }; };
export let screen = 'online', match = null;
S.at = (s, m) => { screen = s; match = m; };`;
register('data:text/javascript,' + encodeURIComponent(`
const SWAP = { '../app.js': ${JSON.stringify(app)}, './home.js': 'export const playerReportsEnabled = () => globalThis.__report.on, findMatchEnabled = () => globalThis.__report.finds;' };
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
  assert.deepEqual([...page.sheet.innerHTML.matchAll(/<option value="(abuse|name|media|cheating|other)"/g)].map(m => m[1]), ['abuse', 'name', 'media', 'cheating', 'other'], 'in the order it always had');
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

// What goes with a report, in the words under the sheet (server/playerreports.py puts it together).
const GOES = {
  open: "This goes to the people who run the site, with the room's latest chat messages. Nobody in the room is told. It is deleted after 60 days.",
  closed: 'This goes to the people who run the site. The room has closed and its chat is gone, so write what happened. Nobody in the room is told. It is deleted after 60 days.',
  openMatch: "This goes to the people who run the site, with the room's latest chat messages and the match: every visit, how it was entered, and the players' averages. Nobody in the room is told. It is deleted after 60 days.",
  closedMatch: "This goes to the people who run the site, with the match: every visit, how it was entered, and the players' averages. The room has closed and its chat is gone, so write what happened. Nobody in the room is told. It is deleted after 60 days.",
};
const goes = () => page.sheet.innerHTML.match(/reportgoes">([^<]*)</)[1];
const two = [seat('me', 'Ann'), seat('b', 'Bob')];
// The sheet from a room of this game that is open (in its lobby, or in the match), and from one that has closed.
function said(gameId, scored) {
  const words = [];
  S.room = { id: 'r1', gameId, seats: two };
  R.openPlayerReport(from('b'));
  words.push(goes());
  S.at('game', { gameId, online: { roomId: 'r1', seats: two } });
  R.openPlayerReport(from('b'));
  words.push(goes());
  S.at('online', null);
  R.roomEnded('r1', two, false, scored);
  R.openPlayerReport({ dataset: { ended: '1' }, isConnected: true, focus() {} });
  words.push(goes());
  R.closePlayerReport();
  return words;
}

test('an X01 room, while finding a match is on: the small print says that the scores go too, open or closed', () => {
  S.finds = true;
  assert.deepEqual(said('x01', true), [GOES.openMatch, GOES.openMatch, GOES.closedMatch]);
  assert.equal(said('x01', false)[2], GOES.closed, 'closed before a dart: there is no match to go with it');
  S.finds = false;
});

test('another game, or finding a match off: the small print is as it was', () => {
  S.finds = true;
  assert.deepEqual(said('cricket', false), [GOES.open, GOES.open, GOES.closed]);
  S.finds = false;
  assert.deepEqual(said('x01', true), [GOES.open, GOES.open, GOES.closed]);
});

test('the room closes while the sheet is open: its small print follows', () => {
  for (const [finds, scored, words] of [[true, true, GOES.closedMatch], [true, false, GOES.closed], [false, true, GOES.closed]]) {
    S.finds = finds;
    S.room = { id: 'r1', gameId: 'x01', seats: two };
    R.openPlayerReport(from('b'));
    R.roomEnded('r1', two, false, scored);
    assert.equal($('.reportgoes').textContent, words);
    R.closePlayerReport();
  }
  S.finds = false;
});

test('two who were found for each other: the reason chosen, none about a camera, and who is not told by name', async () => {
  S.finds = true;
  S.sent.length = 0;
  const button = R.reportCheatingButton('r7', [seat('me', 'Ann'), seat('b', 'B<b>ob')]);
  assert.match(button, /data-why="cheating" data-room="r7" data-id="b" data-name="B&lt;b>ob">Report cheating</);
  assert.equal(R.reportCheatingButton('r7', [seat('me', 'Ann')]), '');
  S.room = null;  // yesterday's match: the button says which
  R.openPlayerReport({ dataset: { why: 'cheating', room: 'r7', id: 'b', name: 'Bob' }, isConnected: true, focus() {} });
  const values = [...page.sheet.innerHTML.matchAll(/<option value="(\w*)"( selected)?/g)].map(m => m[1] + (m[2] ?? ''));
  assert.deepEqual(values, ['', 'cheating selected', 'abuse', 'name', 'other']);
  assert.equal(goes(), 'This goes to the people who run the site, with the match: every visit, how it was entered, and both averages. A person reads it before anything is done. Bob is not told. It is deleted after 60 days.');
  $('#reportWhy').value = 'cheating';
  await submit();
  assert.deepEqual(S.sent, [['/rooms/r7/report', 'POST', { accountId: 'b', reason: 'cheating', text: null, messageId: null }]]);
  assert.match(page.sheet.innerHTML, /Report sent[^]*You won't be matched with Bob for 60 days\./);
  R.closePlayerReport();
  // the plain Report in such a match: the same words, with no reason chosen
  S.at('game', { gameId: 'x01', opts: { fixture: { kind: 'random' } }, online: { roomId: 'r8', seats: two } });
  R.openPlayerReport(from('b'));
  assert.doesNotMatch(page.sheet.innerHTML, / selected|value="media"/);
  assert.deepEqual([...page.sheet.innerHTML.matchAll(/<option value="(\w*)"/g)].map(m => m[1]), ['', 'cheating', 'abuse', 'name', 'other'], 'false scores first');
  assert.match(goes(), /A person reads it before anything is done/);
  R.closePlayerReport();
  S.at('online', null);
  S.finds = false;
});
