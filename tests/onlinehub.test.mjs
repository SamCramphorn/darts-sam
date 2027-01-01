// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The Online page (web/screens/online.js) with "Find a match" on and off: which tab it opens at, the way back into such a
// match, and the stars on the profile card. Off, it is the page it was. Every other screen is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const page = globalThis.__hub = { finds: false, searching: false, app: { innerHTML: '' }, kept: new Map(), calls: [], account: { id: 'ann', nickname: 'Ann' }, active: null };
globalThis.document = { getElementById: () => null, querySelector: () => null, activeElement: null };
const { setTimeout: later } = globalThis;
globalThis.setTimeout = (...args) => later(...args).unref();  // (the friends tab asks again every so often: not a reason to wait here)
const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../tournament.js', '../games/index.js', '../games/zombies.js', '../engine.js', '../online.js', '../i18n.js']);
export async function resolve(spec, ctx, next) {
  const from = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/online\\.js$/.test(from) && !REAL.has(spec)) return { url: 'hub-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(from), shortCircuit: true };
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('hub-stub:///')) return next(url, ctx);
  const u = new URL(url), spec = decodeURIComponent(u.pathname.slice(1)), P = 'globalThis.__hub';
  const found = [...readFileSync(fileURLToPath(u.searchParams.get('from')), 'utf8').matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(m => m[2] === spec);
  const special = {
    account: '{ hosted: true, get account() { return ' + P + '.account; } }', connected: 'true', screen: '"online"', settings: '{}', players: '[]', cameraCount: '0', match: 'null',
    store: '{ get: (k, d) => ' + P + '.kept.has(k) ? ' + P + '.kept.get(k) : d, set: (k, v) => ' + P + '.kept.set(k, v) }', phone: '{ scoring: () => false }', $app: P + '.app',
    esc: "s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\\"/g, '&quot;')", pageHead: "() => ''", pageFoot: "() => ''", gateHtml: "() => ''", reportEndedButton: "() => ''",
    onlineEnabled: '() => true', onlineFeature: '() => false', findMatchEnabled: '() => ' + P + '.finds', findTab: '() => ' + P + '.finds', searching: '() => ' + P + '.searching',
    setMatch: '() => {}', rtc: '{ syncRoom() {} }', findHtml: "() => '<i>FIND</i>'", lookAgain: '() => ' + P + '.calls.push(["look"])', randomOver: '(...a) => ' + P + '.calls.push(["over", ...a])',
    starsLine: "(label, d, none) => '[' + [label, d.stars, d.ratings, none].join('|') + ']'", averageLine: "(...a) => '[' + a.join('|') + ']'",
    online: '{ room: null, friends: { code: "ABC234", accepted: [], pendingIn: [], pendingOut: [], blocked: [] }, loadFriends: async () => {}, clearNotice() {}, activeRoom: async () => ' + P + '.active, leaveEnded() {}, clear() {},'
      + ' leaveRoomById: async id => { ' + P + '.calls.push(["leave", id]); } }',
  };
  const names = found[1].split(',').map(n => n.trim()).filter(Boolean);
  return { format: 'module', shortCircuit: true, source: names.map(n => 'export const ' + n + ' = ' + (special[n] ?? '() => {}') + ';').join('\\n') };
}
`;
register('data:text/javascript,' + encodeURIComponent(loader));
const { onlineAct, onlineView, openOnline, renderOnline } = await import('../web/screens/online.js');

const html = () => page.app.innerHTML, words = () => html().replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const tabs = () => [...html().matchAll(/role="tab" aria-selected="(true|false)"[^>]*data-tab="(\w+)"/g)].map(m => (m[1] === 'true' ? '*' : '') + m[2]);
const settle = () => new Promise(done => setImmediate(done));
function fresh(finds, more = {}) {
  Object.assign(page, { finds, searching: false, calls: [], account: { id: 'ann', nickname: 'Ann' }, active: null, ...more });
  page.kept.clear();
  Object.assign(onlineView, { hubTab: null, joinCode: null, activeRoom: null, armed: null, error: '', notice: '', profile: null, busy: false });
}

test('off: the three tabs there were, opened at Create room, the words of before, and nothing kept on the device', async () => {
  fresh(false);
  openOnline();
  assert.deepEqual(tabs(), ['*create', 'join', 'friends']);
  assert.match(html(), /<div class="online-tabs" role="tablist">/);
  assert.match(words(), /Play a friend over the internet, each at your own board\./);
  await onlineAct('online-tab', { tab: 'find' });
  assert.deepEqual(tabs(), ['*create', 'join', 'friends']);
  await onlineAct('online-tab', { tab: 'friends' });
  assert.deepEqual(tabs(), ['create', 'join', '*friends']);
  openOnline();
  assert.deepEqual(tabs(), ['create', 'join', '*friends'], 'the tab last used, until the app is opened again');
  assert.equal(page.kept.size, 0);
  page.account = null;
  renderOnline();
  assert.match(words(), /Sign in to create a private room or join a friend with a 6-character code\./);
});

test('on: it opens at Find a match, then at the tab last used here, and always at the search while one is on', async () => {
  fresh(true);
  openOnline();
  assert.deepEqual(tabs(), ['*find', 'create', 'join', 'friends']);
  assert.match(html(), /<div class="online-tabs four" role="tablist">[^]*<i>FIND<\/i>/);
  assert.match(words(), /Play somebody new, or a friend, each at your own board\./);
  assert.deepEqual(page.calls, [['look']]);
  await onlineAct('online-tab', { tab: 'join' });
  onlineView.hubTab = null;  // (the app is opened again)
  openOnline();
  assert.deepEqual(tabs(), ['find', 'create', '*join', 'friends']);
  page.searching = true;
  openOnline();
  assert.deepEqual(tabs(), ['*find', 'create', 'join', 'friends']);
  openOnline({ joinCode: 'ABC234' });
  assert.deepEqual(tabs(), ['find', 'create', '*join', 'friends'], "a friend's link comes first");
  page.finds = false;  // switched off since
  onlineView.hubTab = 'find';
  openOnline();
  assert.deepEqual(tabs(), ['*create', 'join', 'friends']);
  page.finds = true;
  page.account = onlineView.joinCode = null;
  renderOnline();
  assert.match(words(), /Sign in to find a match, or to play a friend with a 6-character code\./);
});

const seats = [{ controllerAccountId: 'ann', displayName: 'Ann' }, { controllerAccountId: 'bob', displayName: 'B<b>ob' }];
const room = (status, kind) => ({ id: 'r1', code: kind ? null : 'ABC234', status, seats, opts: kind ? { fixture: { kind, ref: '0123456789abcdef', slot: 0 } } : {} });

test('in a match against somebody who was found: the way back names them, and leaving it takes a second tap', async () => {
  fresh(true, { active: room('playing', 'random') });
  openOnline();
  await settle();
  assert.match(words(), /You are in a match against B&lt;b>ob ?\. Rejoin Leave match /);
  assert.doesNotMatch(words(), /already in room/);
  page.calls = [];
  await onlineAct('online-active-leave');
  assert.match(words(), /Rejoin Tap again to leave /);
  assert.deepEqual(page.calls, []);
  await onlineAct('online-active-leave');
  assert.deepEqual(page.calls, [['leave', 'r1'], ['over', 'r1', seats, true]]);
  assert.doesNotMatch(words(), /Rejoin/);
  onlineView.activeRoom = room('confirming', 'random');  // over: nothing to go back to, and no reason not to look again
  renderOnline();
  assert.doesNotMatch(html(), /online-active|Confirming match result/);
});

test("a friend's room: its banner is as it was, and leaves at the first tap", async () => {
  for (const finds of [false, true]) {
    fresh(finds, { active: room('playing') });
    openOnline();
    await settle();
    assert.match(words(), /You're already in room ABC-?234 Rejoin Leave room /);
    page.calls = [];
    await onlineAct('online-active-leave');
    assert.deepEqual(page.calls, [['leave', 'r1']]);
    onlineView.activeRoom = room('confirming');
    renderOnline();
    assert.match(words(), /Confirming match result… Rejoin/);
  }
});

test('back from a match: the page asks again, for the average and the stars after it', async () => {
  fresh(true);
  onlineView.hubTab = 'find';
  await onlineAct('online-back');
  assert.deepEqual([tabs(), page.calls], [['*find', 'create', 'join', 'friends'], [['look']]]);
});

test('the profile card: stars and the online average first, where the site gives them; else the card of before', () => {
  const card = (finds, id, data) => {
    fresh(finds);
    onlineView.hubTab = 'friends';
    onlineView.profile = { id, viewer: 'ann', data: { account_id: id, matches_done: 4, matches_dnf: 0, avg_3d: 48.91, ...data } };
    renderOnline();
    return words();
  };
  const own = card(true, 'ann', { stars: 4.3, ratings: 12, online_darts: 512 });
  assert.match(own, /\[Stars\|4\.3\|12\|They show a day or more after 3 players have rated you\.\]\[Online average\|48\.91\|Over the last 512 darts in online 501\]/);
  assert.match(own, /so can anyone in a room with you or matched with you\./);
  assert.doesNotMatch(own, /3-dart average/);
  assert.match(card(true, 'ann', { stars: null, ratings: 0, avg_3d: null, online_darts: 0 }), /\[Stars\|\|0\|They show a day or more after 3 players have rated you\.\] /);
  for (const before of [card(false, 'ann', {}), card(true, 'ann', {}), card(false, 'ann', { stars: 4.3, ratings: 12, online_darts: 512 })]) {
    assert.match(before, /3-dart average/);
    assert.match(before, /so can anyone in a room with you\. Unfinished/);
    assert.doesNotMatch(before, /Stars|Online average/);
  }
});
