// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What an online match says of its chat, reactions and call in Simple mode and the TV view (screens/onlinenotice.js).
// How it looks, and that nothing moves for it, is in tests/e2e/online.e2e.mjs.

import test, { beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const said = [];
globalThis.document = { getElementById: id => (id === 'scoresay' ? { get textContent() { return ''; }, set textContent(v) { said.push(v); } } : null) };
const app = globalThis.__app = { settings: {}, chat: [], unread: 0, chatOpen: false, peers: {}, local: {}, draws: 0, flag: true, hides: true };
const stubs = {
  '../app.js': `const a = globalThis.__app;
    export const settings = a.settings, account = { account: { id: 'ann' } }, $app = { querySelector: () => null, insertAdjacentHTML() {} };
    export const esc = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
    export const online = { get chat() { return a.chat; }, get chatUnread() { return a.unread; }, get chatOpen() { return a.chatOpen; }, setChatOpen(v) { if (v) a.unread = 0; return a.chatOpen = v; } };
    export const rtc = { get peers() { return a.peers; }, get localState() { return a.local; } };
    export let match = null, screen = 'game';
    a.set = (m, s = 'game') => { match = m; screen = s; };`,
  './game.js': `const a = globalThis.__app;
    export const isOnlineMatch = m => !!m?.online?.roomId, viewHidesOnline = () => a.hides, reactionsHidden = () => a.settings.muteReactions === true, renderGame = () => { a.draws++; };`,
  './home.js': `export const onlineFeature = name => name === 'onlineNotices' && globalThis.__app.flag;`,
};
register('data:text/javascript,' + encodeURIComponent(`
const stubs = ${JSON.stringify(stubs)};
export async function resolve(spec, ctx, next) {
  return /onlinenotice\\.js$/.test(ctx.parentURL ?? '') && stubs[spec] ? { url: 'stub:' + spec, shortCircuit: true } : next(spec, ctx);
}
export async function load(url, ctx, next) {
  return url.startsWith('stub:') ? { format: 'module', source: stubs[url.slice(5)], shortCircuit: true } : next(url, ctx);
}`));
const N = await import('../web/screens/onlinenotice.js');

const room = (status = 'playing', id = 'm1') => ({ id, online: { roomId: 'r1', status, myAccountId: 'ann',
  seats: [{ controllerAccountId: 'ann', displayName: 'Ann' }, { controllerAccountId: 'bob', displayName: 'Bob' }] } });
const writes = (text, fromAccountId = 'bob', fromName = 'Bob') => { app.chat = [...app.chat, { id: `${app.chat.length}`, fromAccountId, fromName, text }]; if (fromAccountId !== 'ann') app.unread++; N.chatNotice(); };
const words = html => html.replace(/<[^>]+>/g, '');

mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
beforeEach(() => {
  mock.timers.tick(60000);  // (the notice of the test before is over)
  Object.assign(app, { chat: [], unread: 0, chatOpen: false, peers: {}, local: {}, flag: true, hides: true });
  delete app.settings.muteReactions;
  app.set(room());
  N.callNotice();
  said.length = 0;
});

test('only in an online match, with the flag on, in a view that hides the chat', () => {
  assert.equal(N.chatTucked(), true);
  assert.equal(N.chatTucked(false), false, 'the ordinary view shows the chat itself');
  app.hides = false;
  assert.equal(N.chatTucked(), false);
  assert.equal(N.chatTucked(true), true, 'renderGame already knows');
  app.flag = false;
  assert.equal(N.chatTucked(true), false);
  app.flag = true;
  for (const [m, on] of [[null, false], [{ id: 'home' }, false], [room('lobby'), false], [room('confirming'), true], [room('finished'), true], [room('disputed'), true]]) {
    app.set(m);
    assert.equal(N.chatTucked(true), on, m?.online?.status ?? 'no room');
  }
});

test("a message of the other player's comes up with who wrote it, for eight seconds", () => {
  writes('Nice <b>darts</b> & "all"');
  assert.match(N.noticeHtml(), /<b>Bob<\/b> 💬 Nice &#60;b&#62;darts&#60;\/b&#62; &#38; &#34;all&#34;/);
  mock.timers.tick(7900);
  assert.match(N.noticeHtml(), /--age:7900/, 'drawn anew, it goes on from where it was');
  const draws = app.draws;
  mock.timers.tick(200);
  assert.equal(N.noticeHtml(), '');
  assert.equal(app.draws, draws + 1, 'and the match is drawn without it');
});

test('not my own message, nor one that is read as it comes, nor any once the chat is hidden', () => {
  writes('Hello', 'ann', 'Ann');
  assert.equal(N.noticeHtml(), '');
  N.chatSheetAct('online-chat-sheet');
  writes('Hi Ann');
  assert.equal(N.noticeHtml(), '');
  N.chatSheetAct('online-chat-sheet-close');
  writes('Still there?');
  assert.notEqual(N.noticeHtml(), '');
  app.settings.muteReactions = true;
  assert.equal(N.noticeHtml(), '');
});

test('a reaction comes up for four seconds, and is read out; my own is no news', () => {
  N.reactionNotice({ name: 'Ann', id: 'ann' }, { emoji: '👏', label: 'Nice' });
  assert.equal(N.noticeHtml(), '');
  mock.timers.tick(100);
  said.length = 0;
  N.reactionNotice({ name: 'Bob', id: 'bob' }, { emoji: '👏', label: 'Nice' });
  assert.equal(words(N.noticeHtml()), 'Bob 👏 Nice');
  mock.timers.tick(100);
  assert.deepEqual(said, ['Bob: Nice']);
  mock.timers.tick(4000);
  assert.equal(N.noticeHtml(), '');
});

test('the other player turning on a microphone or a camera is said once, also with the chat hidden', () => {
  app.settings.muteReactions = true;
  app.peers = { bob: { accountId: 'bob', audio: true, video: false } };
  N.callNotice();
  assert.equal(words(N.noticeHtml()), 'Bob 🎤 Voice chat');
  mock.timers.tick(9000);
  N.callNotice();  // (somebody muted, or the line changed: the same people are on)
  assert.equal(N.noticeHtml(), '');
  app.peers = { bob: { accountId: 'bob', audio: true, video: true } };
  N.callNotice();
  assert.equal(words(N.noticeHtml()), 'Bob 📹 Video');
});

test('a call that was on in the room before the match is no news in it', () => {
  app.set(null, 'online');
  app.peers = { bob: { accountId: 'bob', audio: true, video: false } };
  N.callNotice();
  app.set(room());
  N.callNotice();
  assert.equal(N.noticeHtml(), '');
  assert.match(N.chatButtonHtml(), /micdot/, 'but the button shows that a call is on');
});

test('the button counts what is not read yet, and is always there, so nothing makes room for it', () => {
  assert.equal(words(N.chatButtonHtml()), 'Chat');
  writes('One');
  writes('Two');
  assert.match(N.chatButtonHtml(), /<span class="online-chat-badge">2<\/span>/);
  app.unread = 120;
  assert.match(N.chatButtonHtml(), />99\+</);
  app.unread = 0;
  app.local = { audio: true };
  assert.match(N.chatButtonHtml(), /micdot/);
});

test('against somebody found for them there are only reactions, and that is what the button says', () => {
  app.set({ ...room(), opts: { fixture: { kind: 'random' } } });
  assert.equal(words(N.chatButtonHtml()), 'Reactions');
  N.reactionNotice({ name: 'Bob', id: 'bob' }, { emoji: '👏', label: 'Nice' });
  assert.match(words(N.noticeHtml()), /Bob 👏 Nice/);
});

test('a notice goes with its match', () => {
  writes('Well played');
  assert.notEqual(N.noticeHtml(), '');
  app.set(room('playing', 'm2'));
  assert.equal(N.noticeHtml(), '');
});

test('a chat left open in the ordinary view is closed, so that what comes in counts', () => {
  app.chatOpen = true;
  N.drawChatSheet(() => '');
  assert.equal(app.chatOpen, false);
  app.chatOpen = true;
  N.drawChatSheet(null);
  assert.equal(app.chatOpen, true, 'in the ordinary view itself it stays as it is');
});
