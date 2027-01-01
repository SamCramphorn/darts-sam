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
const S = globalThis.__safety = { on: true, reports: false, sent: [], left: 0, blocked: [], listed: [{ accountId: 'b' }], fail: null, drawn: 0, account: { account: { id: 'me' }, rulesDue: null, rulesAgreed() { this.rulesDue = null; } } };
S.room = { id: 'r1', status: 'lobby', opts: {}, seats: [seat('me', 'Ann'), seat('b', 'Bob <b>')] };
const app = `const S = globalThis.__safety;
export const account = S.account, esc = s => String(s).replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const online = { get room() { return S.room; }, get friends() { return { blocked: S.blocked }; }, loadFriends: async () => ({ blocked: S.listed }) };
export const api = async (...a) => { S.sent.push(a); if (S.fail) throw S.fail; return { ok: true }; };
export const screen = 'online', match = null;`;
register('data:text/javascript,' + encodeURIComponent(`
const SWAP = { '../app.js': ${JSON.stringify(app)}, './game.js': 'export const renderGame = () => {};', './tournament.js': 'export const renderTournament = () => {};',
  './home.js': 'export const playerBlockEnabled = () => globalThis.__safety.on, playerReportsEnabled = () => globalThis.__safety.reports, findMatchEnabled = () => false;',
  './online.js': 'export const renderOnline = () => { globalThis.__safety.drawn++; }, onlineAct = act => { if (act === "online-leave") globalThis.__safety.left++; };' };
export async function resolve(spec, ctx, next) {
  return /(onlinesafety|reportplayer)\\.js$/.test(ctx.parentURL ?? '') && SWAP[spec]
    ? { url: 'data:text/javascript,' + encodeURIComponent(SWAP[spec]), shortCircuit: true } : next(spec, ctx);
}`));
let sheet = null, focused = null;
globalThis.document = {
  dialog: [],  // the buttons of the dialog about who left
  querySelectorAll: sel => (sel === '.leftask [data-act="online-block"]' ? document.dialog : []),
  createElement: () => {
    const fields = new Map();
    return { innerHTML: '', remove() { sheet = null; }, querySelectorAll: () => [],
      querySelector(s) {
        if (s === 'select' && !this.innerHTML.includes('<select')) return null;
        return fields.get(s) ?? fields.set(s, { value: '', hidden: true, disabled: false, textContent: '', focus() { focused = s; } }).get(s);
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

test('somebody who was found for you: blocking says that you are not matched again and that reactions stop; in any other room, chat, voice and camera do', () => {
  Object.assign(S.room, { status: 'playing', opts: { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } } });
  B.openBlock(from('b'));
  assert.match(sheet.innerHTML, /You won't be matched with Bob &lt;b> again\.[^]* Reactions between you stop\./);
  assert.doesNotMatch(sheet.innerHTML, /You will leave this room|voice|camera/);
  B.closeBlock();
  for (const opts of [{}, { fixture: { kind: 'league', ref: '0123456789abcdef', slot: 0 } }]) {
    S.room.opts = opts;
    B.openBlock(from('b'));
    assert.match(sheet.innerHTML, /Chat, voice and camera between you stop\./);
    assert.doesNotMatch(sheet.innerHTML, /be matched|Reactions/);
    B.closeBlock();
  }
});

test('a match against somebody who was found that is over, or that they have left: Block says which match, as no room is open any more', async () => {
  const seats = [seat('me', 'Ann'), seat('b', 'Bob <b>')], button = B.blockFoundButton('r7', seats);
  assert.match(button, /data-act="online-block" data-room="r7" data-id="b" data-name="Bob &lt;b>" aria-label="Block Bob &lt;b>">Block</);
  const { room } = S;
  Object.assign(S, { room: null, sent: [], left: 0 });
  let gone = 0;
  document.dialog = [{ remove: () => { gone++; } }];
  B.openBlock({ dataset: { act: 'online-block', room: 'r7', id: 'b', name: 'Bob <b>' }, isConnected: true, focus() {} });
  assert.match(sheet.innerHTML, /<h1 id="blockTitle">Block Bob &lt;b><[^]*You won't be matched with Bob &lt;b> again\./);
  await submit();
  assert.deepEqual([S.sent, S.left, gone], [[['/rooms/r7/block', 'POST', { accountId: 'b' }]], 0, 1], 'and its button in the dialog goes');
  assert.match(sheet.innerHTML, /Bob &lt;b> is blocked/);
  B.closeBlock();
  document.dialog = [];
  S.fail = new Error('offline');
  B.openBlock({ dataset: { act: 'online-block', room: 'r7', id: 'b', name: 'Bob' }, isConnected: true, focus() {} });
  await submit();
  assert.match(sheet.querySelector('[role="alert"]').textContent, /Could not block the player/);
  B.closeBlock();
  S.fail = null;
  S.blocked = [{ accountId: 'b' }];
  assert.equal(B.blockFoundButton('r7', seats), '', 'not once blocked');
  S.blocked = [];
  assert.equal(B.blockFoundButton('r7', [seat('me', 'Ann')]), '');
  S.on = false;
  assert.equal(B.blockFoundButton('r7', seats), '');
  S.on = true;
  S.room = room;
});

test('they had blocked us first, which is never told: the site keeps no second block, but the button goes as for anybody else', async () => {
  const seats = [seat('me', 'Ann'), seat('c', 'Cat')], { room } = S;
  Object.assign(S, { room: null, sent: [], listed: [], drawn: 0 });
  B.openBlock({ dataset: { act: 'online-block', room: 'r8', id: 'c', name: 'Cat' }, isConnected: true, focus() {} });
  await submit();
  assert.match(sheet.innerHTML, /Cat is blocked/);
  assert.deepEqual([B.blockFoundButton('r8', seats), S.drawn], ['', 1], 'and the page is drawn without it');
  B.closeBlock();
  // whoever is on the list is told of by the list alone: unblocked there, they can be blocked again
  assert.match(B.blockFoundButton('r8', [seat('me', 'Ann'), seat('b', 'Bob')]), /Block Bob/);
  Object.assign(S, { room, listed: [{ accountId: 'b' }] });
});

// ---------- "Report or block", during a match between two who were found for each other ----------
const button = () => ({ dataset: { act: 'online-safety' }, isConnected: true, focus() { focused = this; } });
const pressed = what => sheet.onclick({ target: { closest: s => (s === '[data-safety]' ? { dataset: { safety: what } } : null) } });
const typed = key => sheet.onkeydown({ key, stopPropagation() {}, preventDefault() {} });
function strangers() {
  Object.assign(S, { reports: true, blocked: [], sent: [], room: { id: 'r1', status: 'playing', opts: { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } }, seats: [seat('me', 'Ann'), seat('b', 'Bob <b>')] } });
}

test('one button for both, while there is somebody to report or block', () => {
  strangers();
  assert.match(B.safetyButton(), /^<button type="button" class="ghost" data-act="online-safety" aria-haspopup="dialog" aria-label="Report or block Bob &lt;b>">Report or block<\/button>$/);
  S.blocked = [{ accountId: 'b' }];
  assert.match(B.safetyButton(), /Report or block/, 'blocked, they can still be reported');
  S.reports = false;
  assert.equal(B.safetyButton(), '');
  S.blocked = [];
  assert.match(B.safetyButton(), /Report or block/);
  S.on = false;
  assert.equal(B.safetyButton(), '');
  S.on = true;
  S.room.seats = [seat('me', 'Ann')];
  assert.equal(B.safetyButton(), '');
  B.openSafety(button());
  assert.equal(sheet, null);
});

test('its sheet sends nothing, and pressed by accident it is put away by Enter, Escape or a tap beside it', () => {
  strangers();
  const foot = button();
  for (const away of [() => pressed('close'), () => typed('Escape'), () => sheet.onclick({ target: sheet })]) {
    B.openSafety(foot);
    assert.equal(focused, '[data-safety="close"]', 'Enter goes on with the match');
    assert.match(sheet.innerHTML, /id="safetyTitle">Report or block Bob &lt;b><[^]*The match goes on, and Bob &lt;b> is not told\.[^]*data-safety="report">Report Bob &lt;b><[^]*data-safety="block">Block Bob &lt;b><[^]*data-safety="close">Keep playing</);
    sheet.onclick({ target: { closest: () => null } });  // on the card, beside its buttons
    assert.ok(sheet);
    away();
    assert.equal(sheet, null);
  }
  assert.deepEqual(S.sent, []);
  S.blocked = [{ accountId: 'b' }];
  B.openSafety(foot);
  assert.match(sheet.innerHTML, /<p class="muted">Bob &lt;b> is blocked<\/p>/);
  assert.doesNotMatch(sheet.innerHTML, /data-safety="block"/);
  B.closeSafety();
  B.closeSafety();
});

test('from it the sheet for a report or a block opens, about the same player', async () => {
  for (const [what, title, path] of [['report', /id="reportTitle">Report Bob/, '/rooms/r1/report'], ['block', /id="blockTitle">Block Bob/, '/rooms/r1/block']]) {
    strangers();
    const foot = button();
    B.openSafety(foot);
    focused = null;
    pressed(what);
    assert.match(sheet.innerHTML, title);
    assert.notEqual(focused, foot, 'the keyboard goes straight into the next sheet');
    if (what === 'report') sheet.querySelector('#reportWhy').value = 'cheating';
    await submit();
    assert.equal(S.sent[0][0], path);
    assert.equal(S.sent[0][2].accountId, 'b');
    sheet.onclick({ target: { closest: s => (s === `[data-${what}="close"]` ? {} : null) } });
    assert.equal(sheet, null);
    assert.equal(focused, foot);
  }
});

test('what stands in the way: nothing, the rules until agreed to, or a suspension', async () => {
  assert.equal(B.gateHtml(), '');
  S.account.rulesDue = 'v2';
  assert.match(B.gateHtml(), /href="terms.html".*online-rules-agree/s);
  S.sent = [];
  await B.agreeRules();
  assert.deepEqual(S.sent, [['/online-rules', 'POST', { version: 'v2' }]]);
  assert.equal(B.gateHtml(), '');
  // what they had pressed when they were asked goes on, once, and not before the site has their yes
  let gone = 0;
  B.onceAgreed(() => { gone++; });
  S.account.rulesDue = 'v3';
  S.fail = Object.assign(new Error('no'), { status: 500 });
  await B.agreeRules();
  assert.equal(gone, 0);
  S.fail = null;
  await B.agreeRules();
  S.account.rulesDue = 'v4';
  await B.agreeRules();
  assert.equal(gone, 1);
  S.account.account.suspended = true;
  assert.match(B.gateHtml(), /Suspended from online play/);
  assert.doesNotMatch(B.gateHtml(), /online-rules-agree/);
});
