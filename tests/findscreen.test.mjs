// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The screens of "Find a match" (web/screens/findmatch.js) with the client behind them (web/online.js), without a browser
// or a server: its tab, the line on other screens, the question when somebody is found, and the stars afterwards.
// The site, the rest of the app and the time of day are stand-ins. (In a browser: tests/e2e/findmatch.e2e.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createOnlineClient } from '../web/online.js';
import { newMatch } from '../web/engine.js';

// ---------- the app around it ----------
const S = globalThis.__find = { on: true, sound: true, gate: '', mode: 'manual', kept: new Map(), said: [], did: [], account: { id: 'me', nickname: 'Ann' } };
const refused = (status, body = { detail: 'no' }) => Object.assign(new Error('no'), { status, body });
const me = { average: 41.2, darts: 312, stars: 4.4, ratings: 9, slow: false };
const IDLE = { state: 'idle', why: null };
// The site: what it says of the search, and how it answers. fail: thrown at the next request (of the kind in `only`, if it has one).
// late: {GET or POST: what its answer waits for on the way}
const site = { state: IDLE, asked: [], fail: null, room: null, left: [], late: {} };
let now = 1_800_000_000_000;
Date.now = () => now;
const told = () => ({ me, now, ...site.state });
S.online = createOnlineClient({
  getAccountId: () => S.account?.id ?? null,
  wsSend: () => true,
  api: async (path, method = 'GET', body) => {
    site.asked.push([method, path, ...(body === undefined ? [] : [body])]);
    if (site.fail && (site.fail.only ?? method) === method) { const e = site.fail; site.fail = null; throw e; }
    if (path === '/rooms/active') return { room: site.room };
    if (path.endsWith('/leave')) { site.left.push(path); site.room = null; return { ok: true }; }
    if (path.endsWith('/rating')) return { ok: true, stars: body.stars };
    if (path.startsWith('/rooms/')) return { room: site.room };
    if (path === '/matchmaking/cancel') site.state = { state: 'idle', why: 'stopped' };
    else if (path === '/matchmaking/answer') site.state = body.accept ? { ...site.state, you: true } : { state: 'idle', why: 'declined' };
    else if (method === 'POST') site.state = { state: 'searching', since: now, any: !!body.any, others: null, nearest: null, notice: null };
    const answer = told();
    await site.late[method];
    return answer;
  },
  onFind: (find, was) => F.findNews(find, was),
});
const push = async state => { now += 1; site.state = state; S.online.onWsMessage({ type: 'matchmaking', ...told() }); await settle(); };
const settle = async () => { for (let n = 0; n < 6; n++) await new Promise(done => setImmediate(done)); };

const app = `const S = globalThis.__find;
export let screen = 'online', match = null, connected = true;
S.put = o => { if ('screen' in o) screen = o.screen; if ('match' in o) match = o.match; if ('connected' in o) connected = o.connected; };
export const $app = S.app = { line: null, innerHTML: '', querySelector: s => (s === '.mm-line' ? S.app.line : s === '.view-sheet-back' ? S.app.sheet ?? null : s === '.page > .head' ? S.head : /^\\[data-act/.test(s) ? { focus: () => S.did.push('focus ' + s) } : null) };
export const account = { get account() { return S.account; }, get rulesDue() { return S.gate ? 'v2' : null; }, load: async () => { S.did.push('account'); } };
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
export const fit = () => {}, mark = () => {}, say = words => S.said.push('voice: ' + words), sfxOn = () => S.sound;
export const sfx = { unlock: () => S.did.push('unlock'), bell: () => S.did.push('bell') };
export const online = S.online;
S.tab = new Map();
export const pairStore = { getItem: k => S.tab.get(k) ?? null, setItem: (k, v) => S.tab.set(k, v), removeItem: k => S.tab.delete(k) };
export const store ={ get: (k, d) => (S.kept.has(k) ? JSON.parse(S.kept.get(k)) ?? d : d), set: (k, v) => S.kept.set(k, JSON.stringify(v)) };`;
const note = name => `${name} = (...args) => { globalThis.__find.did.push(['${name}', ...args.filter(a => typeof a !== 'function')].join(' ')); }`;
const SWAP = {
  '../app.js': app,
  '../announce.js': 'export const announce = words => { if (words) globalThis.__find.said.push(words); };',
  './game.js': `const S = globalThis.__find; export const isOnlineMatch = m => !!m?.online, thrown = m => m.log.length > 0;
    export const quitGame = (save, loser, done) => { S.did.push('quit ' + save); S.put({ match: null }); done?.(); }, ${['closeQuit', 'pauseSiege', 'renderGame', 'showGameToast'].map(note)};`,
  './home.js': 'export const findMatchEnabled = () => globalThis.__find.on;',
  './invites.js': `export const ${note('closeInvites')};`,
  './online.js': `const S = globalThis.__find; export const onlineView = S.view = { hubTab: 'find', activeRoom: null, error: '' };
    export const currentInputMode = () => S.mode, myDisplayName = () => 'Ann', inputBadgeLabel = m => (m === 'multi-cam' ? 'Multi-Cam' : 'Manual');
    export const onlineAct = async act => { S.did.push(act); }, openOnline = () => S.did.push('openOnline'), renderOnline = () => { S.did.push('page'); };`,
  './onlinesafety.js': `export const gateHtml = () => globalThis.__find.gate, onceAgreed = go => { globalThis.__find.next = go; }, ${note('closeBlock')}, ${note('closeSafety')},
    blockFoundButton = id => (globalThis.__find.blocked ? '' : '<button data-room="' + id + '">Block</button>');`,
  './reportplayer.js': `export const ${note('closePlayerReport')}, reportCheatingButton = id => '<button data-room="' + id + '">Report cheating</button>';`,
  './start.js': `export const ${['closeFirst', 'dropBull'].map(note)};`,
};
register('data:text/javascript,' + encodeURIComponent(`const SWAP = ${JSON.stringify(SWAP)};
export async function resolve(spec, ctx, next) {
  return /screens\\/findmatch\\.js(\\?.*)?$/.test(ctx.parentURL ?? '') && SWAP[spec]
    ? { url: 'data:text/javascript,' + encodeURIComponent(SWAP[spec]), shortCircuit: true } : next(spec, ctx);
}`));

// Enough of a page for the question: what is in it by selector, and where the keyboard is.
class Field {
  constructor(sel, text = '') { Object.assign(this, { sel, textContent: text, innerHTML: '', hidden: false, attrs: {}, firstChild: { textContent: text }, kids: new Map(), classes: new Set() }); }
  classList = { toggle: (c, on) => { on ? this.classes.add(c) : this.classes.delete(c); } };
  setAttribute(k, v) { this.attrs[k] = v; }
  querySelector(sel) { return this.kids.get(sel) ?? this.kids.set(sel, new Field(sel)).get(sel); }
  focus() { page.focused = this.sel; }
}
const page = { box: null, focused: null, ticks: new Set(), shown: null };
const plain = html => html.replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
class Box extends Field {
  dataset = {};
  get innerHTML() { return this.html; }
  set innerHTML(html) { this.html = html; this.kids?.clear(); }
  querySelector(sel) {
    if (!this.kids.has(sel)) this.kids.set(sel, new Field(sel, sel === '.mm-who' ? plain(this.html.match(/class="mm-who"[^>]*>([^<]*)/)?.[1] ?? '') : ''));
    return this.kids.get(sel);
  }
  querySelectorAll() { return ['[data-found="yes"]', '[data-found="no"]'].map(s => this.querySelector(s)); }
  remove() { page.box = null; }
}
globalThis.document = {
  title: 'Darts S.A.M', hidden: false, activeElement: null, left: [],
  addEventListener: (what, fn) => { page.shown = fn; }, createElement: () => new Box(), body: { appendChild: el => (page.box = el) },
  querySelectorAll: sel => (sel.startsWith('.leftask') ? document.left : sel === 'dialog[open]' ? document.windows : []),
  windows: [],  // the browser's own, over the page
};
globalThis.setInterval = fn => { page.ticks.add(fn); return fn; };
globalThis.clearInterval = fn => page.ticks.delete(fn);
const timers = new Map();  // what waits for its time: later() brings it
let timerId = 0;
globalThis.setTimeout = (fn, ms = 0) => { timers.set(++timerId, { fn, at: now + ms }); return timerId; };
globalThis.clearTimeout = id => timers.delete(id);
const F = await import('../web/screens/findmatch.js');

const later = ms => {
  for (let n = 0; n < ms; n += 250) {
    now += 250;
    for (const tick of [...page.ticks]) tick();
    for (const [id, { fn, at }] of [...timers]) if (at <= now) { timers.delete(id); fn(); }
  }
};
const said = () => S.said.splice(0), did = what => S.did.splice(0).filter(d => !what || d.startsWith(what));
const asked = () => site.asked.splice(0);
const words = html => html.replace(/<svg.*?<\/svg>/g, '★').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const acts = html => [...html.matchAll(/data-act="([\w-]+)"/g)].map(m => m[1]);
const tapped = what => page.box.onclick({ target: { closest: () => ({ dataset: { found: what } }) } });
const line = (sel, key = 'textContent') => page.box.querySelector(sel)[key];
async function clean() {
  S.put({ screen: 'online', match: null, connected: true });
  Object.assign(S, { on: true, sound: true, gate: '', mode: 'manual', account: { id: 'me', nickname: 'Ann' } });
  Object.assign(S.view, { hubTab: 'find', activeRoom: null, error: '' });
  Object.assign(site, { state: IDLE, fail: null, room: null, left: [], late: {} });
  S.kept.clear();
  timers.clear();
  S.online.dropFind();
  F.findSignedOut();
  document.left = [];
  await F.ask();
  said(); did(); asked();
}
const SEARCH = (more = {}) => ({ state: 'searching', since: now, any: false, others: null, nearest: null, notice: null, ...more });
const bob = { name: 'B<b>ob', average: 48.9, darts: 300, stars: 4.6, ratings: 9, inputMode: 'multi-cam', done: 31, dnf: 2 };
const FOUND = (more = {}) => ({ state: 'found', offerId: 'o1', until: now + 30000, opponent: bob, you: false, they: false, ...more });
const WHY = [['average', 'Their average is not close to yours, so the search goes on. Or play them now.'], ['stars', 'Their stars are low, so the search goes on. Or play them now.'],
  ['again', 'You played them not long ago, so the search goes on. Or play them now.'], [undefined, 'Not a close match for you, so the search goes on. Or play them now.']];
const homeGame = (log = [{ t: 'dart', seg: 20, mult: 1 }], opts = {}) => Object.assign(newMatch('x01', [{ name: 'Ann' }], { start: 301, ...opts }), { log });
const go = async () => { F.findAct('find-go'); await settle(); };

// ---------- its tab ----------
test('before a search: who you are to others, and nothing made up while the site has not said', async () => {
  await clean();
  assert.match(words(F.findHtml()), /^501 against somebody new .* 41\.2 Your online average Over your last 312 darts in online 501 ★ 4\.4 Your stars From 9 players Find a match After a match/);
  assert.match(F.findHtml(), /aria-label="Your stars 4\.4 out of 5 stars, from 9 players"/);
  await push({ ...IDLE, me: { average: null, darts: 0, stars: null, ratings: 0, slow: false } });
  assert.match(words(F.findHtml()), /New Your online average Your first online 501 sets it\. Until then you count as a typical player\. New Your stars They show a day or more after 3 players have rated you\./);
  S.online.dropFind();
  assert.match(words(F.findHtml()), /… Your online average … Your stars Find a match/);
});

test('low stars: told as it is, and only to somebody whose stars show', async () => {
  await clean();
  const low = 'Your stars are low just now, so better rated players look for somebody else first, for up to three minutes. Good ratings from the players you meet next bring them back up, and ratings over a year old stop counting.';
  await push({ ...IDLE, me: { ...me, stars: 1.3, slow: true } });
  assert.ok(words(F.findHtml()).includes(low) && !F.findHtml().includes('Players with low stars'));
  await push({ ...IDLE, me: { ...me, stars: null, ratings: 0, slow: true } });
  assert.ok(!words(F.findHtml()).includes(low) && F.findHtml().includes('Players with low stars'));
});

test('why a search has stopped stays on the page; for one that was stopped here there is nothing to say', async () => {
  await clean();
  for (const [why, text] of [['missed', /You didn't press Play in time/], ['declined', /You said not now/], ['away', /The search stopped because the app was closed or offline/], ['stopped', null], ['busy', null], [null, null]]) {
    await push({ state: 'idle', why });
    if (text) assert.match(F.findHtml(), text); else assert.doesNotMatch(F.findHtml(), /online-banner/, String(why));
  }
});

test('looking: how many others there are, once the site says so', async () => {
  await clean();
  const says = async more => { await push(SEARCH(more)); return words(F.findHtml()); };
  assert.match(await says({ others: null }), /Not many people are looking just now, so this can take a while\. The longer you wait, the wider the search\./);
  assert.match(await says({ others: 5 }), /5 other players are looking\. The longer you wait, the wider the search\./);
  assert.match(await says({ notice: 'declined' }), /^The last player said not now\. The time you have waited still counts\. Looking for a player/);
  assert.match(await says({ notice: 'unanswered' }), /^The last player didn't press Play\./);
  assert.doesNotMatch(F.findHtml(), /find-any/);
  const near = { average: 71, stars: 4.3, inputMode: 'manual' };
  for (const [why, text] of WHY) {
    assert.ok((await says({ nearest: { ...near, why } })).includes(`Somebody is free now Online average 71 · ★ 4.3 · Manual ${text} Play them now`), why);
  }
  assert.match(F.findHtml(), /role="img" aria-label="Stars 4\.3"/);
  assert.match(await says({ nearest: { ...near, average: null, stars: null, why: 'average' } }), /Online average: new · Stars: new · Manual One of you has no online average yet, so the search goes on\. Or play them now\./, 'how close it is, nobody can say');
  assert.match(await says({ me: { ...me, average: null }, nearest: { ...near, why: 'average' } }), /Online average 71 .* One of you has no online average yet, so/);
  assert.match(await says({ nearest: { ...near, average: null, why: 'again' } }), /You played them not long ago/);
  assert.match(await says({ nearest: near, any: true }), /You now take anybody who is free, whatever their average\./);
  assert.doesNotMatch(F.findHtml(), /find-any|Somebody is free/);
  S.sound = false;
  assert.match(words(F.findHtml()), /your sound is off/);
  S.put({ connected: false });
  assert.match(words(F.findHtml()), /Reconnecting… The search stops if this takes more than 20 seconds\./);
});

test('Find a match, Play them now, Stop: what is asked, what is said, and where the keyboard goes', async () => {
  await clean();
  F.findAct('find-go');
  assert.match(F.findHtml(), /data-act="find-go" disabled>Looking…</);
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking', { inputMode: 'manual' }]]);
  assert.deepEqual(said(), ['Looking for a match.']);
  assert.ok(did('focus').at(-1).includes('find-stop'));
  later(68000);
  assert.match(F.findHtml(), /data-waited>1:08</);
  await push(SEARCH({ since: now - 68000, others: 6 }));
  await push(SEARCH({ since: now - 69000, others: 5, nearest: { average: 71, stars: null, inputMode: 'manual', why: 'average' } }));
  assert.deepEqual(said(), ['6 other players are looking. The longer you wait, the wider the search.', 'Somebody is free now. Their average is not close to yours, so the search goes on. Or play them now.']);
  later(31000);
  await push(SEARCH({ since: now - 100000, others: null, nearest: { average: 71, stars: null, inputMode: 'manual' } }));
  assert.deepEqual(said(), [], 'once, for as long as they are there');
  F.findAct('find-any');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking', { inputMode: 'manual', any: true }]]);
  F.findAct('find-stop');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking/cancel']]);
  assert.deepEqual(said(), ['The search has stopped.']);
  assert.ok(did('focus').at(-1).includes('find-go'));
  assert.equal(page.ticks.size, 0, 'nothing ticks once it is over');
});

test('pressed twice before the site has answered: asked once. An error is gone with the next news', async () => {
  await clean();
  F.findAct('find-go');
  F.findAct('find-go');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking', { inputMode: 'manual' }]]);
  assert.ok(did().includes('unlock'), 'the bell can ring later without a press');
  F.findAct('find-stop');
  F.findAct('find-stop');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking/cancel']]);
  site.fail = new Error('offline');
  await go();
  assert.match(F.findHtml(), /role="alert"/);
  await push(SEARCH());  // begun on another screen of theirs
  assert.doesNotMatch(F.findHtml(), /role="alert"/);
});

test('awake again: how the search stands is asked, as nothing was heard meanwhile', async () => {
  await clean();
  page.shown();
  assert.deepEqual(asked(), [], 'nobody is looking');
  await push(SEARCH());
  document.hidden = true;
  page.shown();
  assert.deepEqual(asked(), [], 'it falls asleep');
  document.hidden = false;
  page.shown();
  await settle();
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
});

test('somebody is free: why they are not a match is read out too', async () => {
  for (const [why, text] of WHY) {
    await clean();
    await push(SEARCH());
    said();
    later(31000);
    await push(SEARCH({ nearest: { average: 71, stars: 2, inputMode: 'manual', why } }));
    assert.deepEqual(said(), [`Somebody is free now. ${text}`]);
  }
});

test('pressed before the site has said how things stand: it is this screen that started the search all the same', async () => {
  for (const act of ['find-go', 'find-any']) {
    await clean();
    S.online.dropFind();
    const way = {};
    for (const method of ['GET', 'POST']) site.late[method] = new Promise(done => { way[method] = done; });
    F.lookAgain();  // the page has just been opened
    now += 1;
    F.findAct(act);
    await settle();
    way.GET();  // "idle", as it was before the press
    await settle();
    assert.equal(F.findView.mine, true, act);
    if (act === 'find-go') assert.match(F.findHtml(), /data-act="find-go" disabled>Looking…</);
    way.POST();
    await settle();
    assert.deepEqual([F.searching(), F.findView.mine], [true, true], act);
    await push(FOUND());
    assert.doesNotMatch(page.box.querySelector('.mm-notes').innerHTML, /the screen you score on/);
    await push(IDLE);
    assert.equal(F.findView.mine, false, 'and no longer once it is over');
  }
  await clean();
  site.fail = new Error('offline');
  await go();
  assert.equal(F.findView.mine, false, 'nor when it never began');
});

test('asked for the rules when Find a match is pressed: once they agree the search begins, without a second press', async () => {
  const ask = async act => {
    await clean();
    site.fail = refused(403);
    S.gate = '<p>THE RULES</p>';
    F.findAct(act);
    await settle();
    assert.equal(F.searching(), false);
    asked();
    S.gate = '';
    return S.next;
  };
  for (const [act, any] of [['find-go', undefined], ['find-any', true]]) {
    (await ask(act))();
    await settle();
    assert.deepEqual(asked(), [['POST', '/matchmaking', { inputMode: 'manual', ...(any && { any }) }]]);
    assert.ok(did('focus').at(-1).includes('find-stop'));
  }
  const go = await ask('find-go');  // they went elsewhere, and agree there
  S.put({ screen: 'tournament' });
  go();
  await settle();
  assert.deepEqual(asked(), []);
  await ask('find-go');  // or came back later, and are asked again before anything is pressed
  F.lookAgain();
  assert.equal(S.next, null);
  await clean();
  site.fail = refused(403);  // closed, and no rules to agree to
  F.findAct('find-go');
  await settle();
  assert.equal(S.next, null);
});

test('refused, or not reached: the reason in the app\'s own words', async () => {
  const reach = 'Could not reach the site. Try again.';
  for (const [fail, text] of [[new Error('offline'), reach], [refused(500), reach], [refused(502, {}), reach], [refused(503), reach],
    [refused(503, { code: 'busy' }), 'Too many players are looking just now. Try again in a minute.'],
    [refused(429), 'That was a lot of tries. Wait a minute, then try again.'], [refused(422), "That didn't work. Try again."]]) {
    await clean();
    site.fail = fail;
    await go();
    assert.match(F.findHtml(), new RegExp(`role="alert">${text.replace(/\./g, '\\.')}</p>\\s*<button type="button" class="primary online-create-btn" data-act="find-go" >Find a match<`));
    F.lookAgain();
    assert.deepEqual([F.findTab(), F.findView.shut], [true, false], `${fail.status}: it is still open, and so is its tab`);
  }
  await clean();
  site.fail = refused(403);  // closed since the page was opened
  await go();
  assert.match(F.findHtml(), /Finding a match isn't open just now\. You can still play a friend\./);
  assert.deepEqual(acts(F.findHtml()), []);
  assert.equal(F.findTab(), true);
  F.lookAgain();
  assert.equal(F.findTab(), false, 'its tab goes with the next visit');
  await clean();
  site.fail = refused(403);
  S.gate = '<p>THE RULES</p>';  // rules to agree to: the page has them
  await go();
  assert.deepEqual(did('account'), ['account']);
  assert.equal(F.findTab() && !F.findView.shut, true);
});

test('in another room: its banner says so, and a match that is being played is never left. One like these that is only waiting to be confirmed is, first', async () => {
  const random = { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } };
  for (const [status, opts] of [['lobby', {}], ['confirming', {}], ['playing', {}], ['playing', random]]) {  // (a friend's: theirs to end)
    await clean();
    site.fail = refused(409);
    site.room = { id: 'r5', status, opts };
    await go();
    assert.equal(S.view.activeRoom.id, 'r5');
    assert.match(F.findHtml(), /data-act="find-go" >/, 'they may have left it elsewhere by the next press: the site knows');
    assert.deepEqual(site.left, []);
    site.room = null;
    await go();
    assert.equal(F.searching(), true);
  }
  await clean();
  site.fail = refused(409);  // which room it is can't be told
  await go();
  assert.match(F.findHtml(), /role="alert">You are in another room\. Leave it first\.</);
  await clean();
  site.fail = refused(409);
  site.room = { id: 'r6', status: 'confirming', opts: random };
  await go();
  assert.deepEqual(site.left, ['/rooms/r6/leave']);
  assert.equal(F.searching(), true);
});

test('a tournament match at home: no search beside it, and one that is on stops', async () => {
  await clean();
  S.put({ match: homeGame([], { tournament: 7 }) });
  await go();
  assert.deepEqual(asked(), []);
  assert.match(F.findHtml(), /Finish your tournament match first\. Leaving it would knock somebody out of the tournament\./);
  S.put({ match: null });
  await go();
  asked(); did();
  S.put({ match: homeGame([], { tournament: 7 }), screen: 'game' });
  later(250);
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking/cancel']]);
  assert.deepEqual(did('showGameToast'), ['showGameToast The search has stopped.']);
  // somebody is found in that very moment: Not now
  await clean();
  await go();
  S.put({ match: homeGame([], { tournament: 7 }), screen: 'game' });
  asked();
  await push(FOUND());
  assert.deepEqual(asked(), [['POST', '/matchmaking/answer', { offerId: 'o1', accept: false, inputMode: undefined }]]);
  assert.equal(page.box, null);
});

test('a tournament match on another screen of theirs than the one that is looking: the search goes on, and it is just not asked there', async () => {
  await clean();
  S.put({ match: homeGame([], { tournament: 7 }), screen: 'game' });
  await push(SEARCH());
  later(1000);
  await settle();
  await push(FOUND());
  later(1000);
  await settle();
  assert.deepEqual([asked(), page.box, did('showGameToast'), F.searching()], [[], null, [], true]);
});

// ---------- everywhere else ----------
test('the line on other screens: Show and Stop, in a game only Stop, and none where the tab says it', async () => {
  await clean();
  assert.equal(F.findLine('home'), '');
  await push(SEARCH({ since: now - 42000 }));
  assert.match(words(F.findLine('home')), /^Looking for a match · 0:42 Show Stop$/);
  assert.match(F.findLine('home'), /data-nav="online" aria-label="Show the search".*data-act="find-stop" aria-label="Stop looking"/s);
  assert.match(words(F.findLine('game')), /^Looking for a match · 0:42 Stop$/);
  assert.equal(F.findLine('online'), '');
  S.view.hubTab = 'friends';
  assert.match(words(F.findLine('online')), /^Looking for a match/);
  S.put({ connected: false });
  assert.match(words(F.findLine('home')), /^Reconnecting…/);
});

test('the line changes by itself: the screen under it is not drawn again, except a game', async () => {
  await clean();
  S.put({ screen: 'settings' });
  const put = [];
  S.head = { insertAdjacentHTML: (where, html) => put.push([where, words(html)]) };
  await push(SEARCH());
  assert.deepEqual(put, [['afterend', 'Looking for a match · 0:00 Show Stop']]);
  let gone = 0;
  S.app.line = { remove: () => { gone++; }, set outerHTML(html) { put.push(words(html)); } };
  await push(SEARCH({ others: 2 }));
  assert.equal(put.at(-1), 'Looking for a match · 0:00 Show Stop');
  await push({ state: 'idle', why: 'stopped' });
  assert.equal(gone, 1);
  S.app.line = S.head = null;
  assert.deepEqual(did('page').concat(did('renderGame')), []);
  S.put({ screen: 'game', match: homeGame() });
  await push(SEARCH());
  assert.deepEqual(did('renderGame'), ['renderGame']);
});

test('making or joining a friend\'s room ends the search without a word; a suspension is on the page', async () => {
  await clean();
  await push(SEARCH());
  said();
  await push({ state: 'idle', why: 'busy' });
  assert.deepEqual(said(), []);
  await push(SEARCH());
  said(); did();
  await push({ state: 'idle', why: 'barred' });
  assert.deepEqual(did('account'), ['account']);
  assert.deepEqual(said(), ['The search has stopped.']);
});

test('a search that ends by itself is said where they are: once more in place of the line, until they go on, and by a message in a game', async () => {
  const LOST = 'The search stopped because the app was closed or offline.', LATE = "You didn't press Play in time, so the search has stopped.";
  await clean();
  S.put({ screen: 'settings' });
  await push(SEARCH());
  said(); did();
  await push({ state: 'idle', why: 'away' });
  assert.deepEqual([said(), words(F.findLine('settings'))], [[LOST], `${LOST} Find a match`]);
  assert.deepEqual(acts(F.findLine('settings')), ['find-go'], 'also when the page is drawn again');
  S.put({ screen: 'home' });
  assert.equal(F.findLine('home'), '');
  S.put({ screen: 'settings' });
  assert.equal(F.findLine('settings'), '', 'once');

  // asleep while somebody was found: there was no question, so nothing else says it
  await push(SEARCH());
  said();
  await push({ state: 'idle', why: 'missed' });
  assert.deepEqual([said(), words(F.findLine('settings'))], [[LATE], `${LATE} Find a match`]);
  await push(SEARCH());
  assert.match(words(F.findLine('settings')), /^Looking for a match · 0:00/);

  // in a game its message, and the first page after it
  S.put({ screen: 'game', match: homeGame() });
  did();
  await push({ state: 'idle', why: 'away' });
  assert.deepEqual([did('showGameToast'), F.findLine('game')], [[`showGameToast ${LOST}`], '']);
  S.put({ screen: 'home', match: null });
  assert.equal(words(F.findLine('home')), `${LOST} Find a match`);
  // its button: the tab, where whatever may be in the way is said, and the search
  asked(); did();
  F.findAct('find-go');
  assert.deepEqual([S.view.hubTab, did('openOnline')], ['find', ['openOnline']]);
  await settle();
  assert.deepEqual(asked().filter(([method]) => method === 'POST').map(([, path]) => path), ['/matchmaking']);
  await push({ state: 'idle', why: 'away' });
  S.put({ screen: 'online' });
  assert.equal(F.findLine('online'), '', 'the tab has it');
  S.put({ screen: 'home' });
  assert.equal(F.findLine('home'), '', 'and so it was said');

  // stopped here, or answered with "not now": there is nothing to say
  for (const why of ['stopped', 'declined']) {
    await push(SEARCH());
    await push({ state: 'idle', why: 'away' });  // (over with the next search)
    await push(SEARCH());
    await push({ state: 'idle', why });
    assert.equal(F.findLine('home'), '', why);
  }
  await push(SEARCH());
  await push({ state: 'idle', why: 'away' });
  S.on = false;
  assert.equal(F.findLine('home'), '', 'no way to look again once it is off');
  S.on = true;
  await push(SEARCH());
  await push({ state: 'idle', why: 'away' });
  F.findSignedOut();
  assert.equal(F.findLine('home'), '', "nothing of this one's for the next one here");
});

test('news of the search leaves the keyboard on the line where it was: in a game the next Space would end the turn', async () => {
  await clean();
  S.put({ screen: 'game', match: homeGame() });
  await push(SEARCH());
  did();
  S.app.line = { outerHTML: '' };
  const on = dataset => { document.activeElement = { dataset, closest: s => (s === '.mm-line' ? S.app.line : null) }; };
  try {
    for (const [dataset, sel] of [[{ act: 'find-stop' }, 'act="find-stop"'], [{ nav: 'online' }, 'nav="online"']]) {
      on(dataset);
      const asks = [], { querySelector } = S.app;
      S.app.querySelector = s => { asks.push(s); return s.startsWith('.mm-line [') ? { focus: how => asks.push(how) } : querySelector(s); };
      await push(SEARCH({ others: asks.length + 1 }));
      S.app.querySelector = querySelector;
      assert.deepEqual(asks.slice(-2), [`.mm-line [data-${sel}]`, { preventScroll: true }]);
    }
    document.activeElement = { dataset: { act: 'throw' }, closest: () => null };
    await push(SEARCH({ others: 3 }));
    assert.deepEqual(did('focus'), [], 'and takes it from nothing else');
  } finally { document.activeElement = null; S.app.line = null; }
});

// The site forgets who was looking when it is restarted.
test('the site is restarted while somebody is looking: the search is asked for again, if the line was away for less than it may be', async () => {
  const drop = async ms => {
    S.put({ connected: false });
    F.findConnected();
    now += ms - 10;
    F.findConnected();  // (each try to get back that fails)
    now += 10;
    site.state = IDLE;
    S.put({ connected: true });
    F.findConnected();
    await settle();
  };
  await clean();
  F.findAct('find-any');
  await settle();
  now += 60000;
  asked(); said();
  await drop(9000);
  assert.deepEqual(asked(), [['GET', '/matchmaking'], ['POST', '/matchmaking', { inputMode: 'manual', any: true }]]);
  assert.equal(F.searching(), true);
  assert.match(F.findHtml(), /data-waited>0:00</, 'the wait starts from nothing');
  assert.equal(F.findView.busy, '');
  asked(); said();
  await drop(21000);
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
  assert.match(F.findHtml(), /The search stopped because the app was closed or offline\./);
  assert.deepEqual(said(), ['The search stopped because the app was closed or offline.']);
  // begun on another screen of theirs: that one asks
  await clean();
  await push(SEARCH());
  asked();
  await drop(5000);
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
  // it is not taken: over, like any search that ends by itself
  await clean();
  await go();
  asked(); said();
  site.fail = Object.assign(new Error('offline'), { only: 'POST' });
  await drop(5000);
  assert.deepEqual(asked().map(a => a[0]), ['GET', 'POST']);
  assert.deepEqual([F.searching(), F.findView.mine, F.findView.busy, page.ticks.size], [false, false, '', 0]);
  assert.match(words(F.findHtml()), /^The search stopped because the app was closed or offline\. .*Could not reach the site\. Try again\. Find a match/);
  assert.deepEqual(said(), ['The search stopped because the app was closed or offline.']);
});

// ---------- somebody is found ----------
test('found: who, on what, and what Play does to the game at home; the keyboard is on the card, never on a button', async () => {
  await clean();
  await go();
  did(); said();
  await push(FOUND());
  const html = page.box.innerHTML;
  assert.match(words(html), /^Match found B&lt;b>ob Multi-Cam 30 seconds to press Play 48\.9 Online average ★ 4\.6 Stars From 9 players 94% Matches finished 2 matches left unfinished Play Not now$/);
  assert.match(html, /role="alertdialog" aria-modal="true" aria-labelledby="mmTitle"/);
  assert.equal(document.title, 'Match found · Darts S.A.M');
  assert.deepEqual(said(), ['voice: Match found. B<b>ob. Press Play.']);
  assert.equal(page.focused, '.modal-card', 'a space or Enter of somebody who is typing says nothing');
  assert.equal(line('.mm-notes', 'innerHTML'), '');
  await push(FOUND({ they: true }));
  assert.equal(line('.mm-notes', 'innerHTML'), '<p>B&lt;b>ob is ready.</p>');
  assert.deepEqual(said(), ['B<b>ob is ready.']);
  await push(SEARCH({ notice: 'declined' }));
  assert.equal(page.box, null);
  assert.equal(document.title, 'Darts S.A.M');
  assert.deepEqual(said(), ['The last player said not now. The time you have waited still counts.']);
  // a game at home, on another screen than the one that is looking, and somebody new
  await clean();
  S.put({ screen: 'game', match: homeGame() });
  await push(FOUND({ opponent: { ...bob, average: null, stars: null, ratings: 0, done: 0, dnf: 0 } }));
  assert.match(words(page.box.innerHTML), /New Online average New Stars Play Not now$/);
  assert.equal(line('.mm-notes', 'innerHTML'), '<p>When the match starts, your 301 at home ends. The darts you threw are saved.</p><p>Press Play on the screen you score on.</p>');
  assert.equal(page.focused, '.modal-card');
  await push(IDLE);
  S.put({ match: homeGame(undefined, { career: { id: 1 } }) });
  await push(FOUND({ offerId: 'o2' }));
  assert.match(line('.mm-notes', 'innerHTML'), /When the match starts, your career match ends\. It will not count in your career\./);
});

test('found: what is under the question waits, and a window of the browser goes, as nothing outside it could be pressed or read', async () => {
  await clean();
  await go();
  did();
  page.focused = null;
  const closed = [], tour = { close: () => closed.push(['the tour', page.focused]) };
  document.windows = [tour];
  await push(FOUND());
  document.windows = [];
  assert.deepEqual(closed, [['the tour', null]], 'before the keyboard goes to the card: it would take it along');
  assert.equal(page.focused, '.modal-card');
  assert.deepEqual(did('pauseSiege'), ['pauseSiege']);
  let kept = 0;
  page.box.onkeydown({ key: ' ', stopPropagation: () => { kept++; }, preventDefault() {} });
  assert.equal(kept, 1, 'its keys are not the game\'s');
  // the next one is found, and that the first had gone was not heard
  await push(FOUND({ offerId: 'o2', opponent: { ...bob, name: 'Cat' } }));
  assert.match(words(page.box.innerHTML), /^Match found Cat Multi-Cam/);
  // where nobody can answer yet it does not come up
  for (const screen of ['landing', 'welcome', 'overlay']) {
    await clean();
    S.put({ screen });
    await push(FOUND());
    assert.equal(page.box, null, screen);
  }
});

test('what came of the question was not heard: the site is asked, every two seconds', async () => {
  await clean();
  await go();
  await push(FOUND());
  asked();
  later(31750);
  await settle();
  assert.deepEqual(asked(), []);
  later(500);
  await settle();
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
  later(1750);
  assert.deepEqual(asked(), []);
  later(250);
  await settle();
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
});

test('the news that both have pressed Play was lost on the way: the match is looked for, and opened', async () => {
  for (const [opts, open] of [[{ fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } }, true], [{}, false]]) {  // (or it is a friend's room, joined meanwhile)
    await clean();
    await go();
    await push(FOUND());
    later(750);
    tapped('yes');
    await settle();
    asked(); did();
    site.room = { id: 'r1', status: 'playing', gameId: 'x01', seats: [], log: [], opts };
    await push({ state: 'idle', why: 'busy' });
    assert.equal(page.box, null);
    assert.deepEqual([asked(), did('renderGame')], [[['GET', '/rooms/active'], ...(open ? [['GET', '/rooms/r1']] : [])], open ? ['renderGame'] : []]);
    await S.online.leaveRoom().catch(() => {});
  }
});

test('the bell: at once and every five seconds until this side has answered, and not with the sound off', async () => {
  await clean();
  await go();
  did(); said();
  await push(FOUND());
  assert.equal(did('bell').length, 1);
  later(11000);
  assert.equal(did('bell').length, 2);
  assert.equal(page.box.querySelector('.mm-secs').querySelector('b').textContent, 19);
  later(9250);
  assert.ok(page.box.querySelector('.mm-secs').classes.has('late'));
  assert.deepEqual(said().filter(w => w.includes('seconds left')), ['10 seconds left.']);
  did();
  tapped('yes');
  await settle();
  later(6000);
  assert.deepEqual(did('bell'), []);
  assert.deepEqual(said(), []);
  await clean();
  S.sound = false;
  await push(FOUND({ offerId: 'o3' }));
  later(6000);
  assert.deepEqual(did('bell'), []);
});

test('Play: a press too soon counts for nothing, then this screen scores, and both ready opens the match', async () => {
  await clean();
  S.put({ screen: 'game', match: homeGame() });
  await go();
  await push(FOUND());
  asked(); did();
  tapped('yes');
  await settle();
  assert.deepEqual(asked(), []);
  later(750);
  S.mode = 'multi-cam';
  tapped('yes');
  assert.equal(line('[data-found="yes"]'), '✓ Ready');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking/answer', { offerId: 'o1', accept: true, inputMode: 'multi-cam' }]]);
  assert.equal(line('.mm-wait'), 'Waiting for B<b>ob to press Play…');
  assert.equal(line('[data-found="yes"]', 'attrs')['aria-disabled'], 'true');
  assert.equal(line('[data-found="no"]', 'attrs')['aria-disabled'], 'false');
  tapped('yes');
  await settle();
  assert.deepEqual(asked(), [], 'once is enough');
  assert.deepEqual(did('quit'), [], 'the game at home goes on until the match is on');
  await push(FOUND({ until: now + 20000, you: true, they: true }));
  assert.equal(line('.mm-wait'), 'You are both ready. Opening the match…');
  assert.equal(line('.mm-notes', 'innerHTML'), '<p>When the match starts, your 301 at home ends. The darts you threw are saved.</p>');
  site.room = { id: 'r1', status: 'playing', gameId: 'x01', seats: [], log: [], opts: { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } } };
  S.put({ screen: 'settings' });
  did();
  await push({ state: 'matched', roomId: 'r1' });
  assert.deepEqual(asked(), [['GET', '/rooms/r1']]);
  const done = did();
  assert.deepEqual(done.filter(d => /^(quit|renderGame)/.test(d)), ['quit true', 'renderGame']);
  for (const under of ['closeQuit', 'closePlayerReport', 'closeBlock', 'closeSafety']) assert.ok(done.includes(under), `${under}: what was open under the question goes`);
  assert.equal(page.box, null);
  assert.equal(S.online.room.id, 'r1');
  await push({ state: 'matched', roomId: 'r1' });  // (told twice: by the answer and on the socket)
  assert.deepEqual([asked(), did('renderGame')], [[], []]);
  S.online.dropRoom?.();
});

test('the match is opened by the screen that pressed Play alone; on another the question just goes', async () => {
  await clean();
  await push(FOUND());
  asked(); did();
  await push({ state: 'matched', roomId: 'r1' });
  assert.equal(page.box, null);
  assert.deepEqual(asked(), []);
  assert.deepEqual(did('renderGame'), []);
});

test('the match opens over a game at home whose View sheet is up: that goes too', async () => {
  await clean();
  S.put({ screen: 'game', match: homeGame() });
  await go();
  await push(FOUND());
  later(750);
  tapped('yes');
  await settle();
  site.room = { id: 'r1', status: 'playing', gameId: 'x01', seats: [], log: [], opts: { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } } };
  let gone = 0;
  S.app.sheet = { remove: () => { gone++; S.app.sheet = null; } };
  await push({ state: 'matched', roomId: 'r1' });
  assert.equal(gone, 1);
  await S.online.leaveRoom().catch(() => {});
});

test('in a match that is not on this screen: every screen says so, with the way in, for as long as it is on', async () => {
  const room = { id: 'r1', status: 'playing', gameId: 'x01', log: [], opts: { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } },
    seats: [{ controllerAccountId: 'me', displayName: 'Ann' }, { controllerAccountId: 'bob', displayName: 'B<b>ob' }] };
  const matched = { state: 'matched', roomId: 'r1' }, says = 'You are in a match against B&lt;b>ob . Open';
  await clean();
  S.put({ screen: 'hub' });
  const put = [];
  S.head = { insertAdjacentHTML: (where, html) => put.push(words(html)) };
  site.room = room;
  await push(matched);
  assert.deepEqual([put, said()], [[says], ['You are in a match against B<b>ob.']]);
  assert.match(F.findLine('hub'), /data-act="online-active-rejoin"/);
  assert.equal(words(F.findLine('game')), says);
  assert.equal(F.findLine('online'), '', 'the banner over its tabs says it there');
  assert.equal(S.view.activeRoom.id, 'r1');
  let gone = 0;
  S.app.line = { remove: () => { gone++; }, set outerHTML(html) { put.push(words(html)); } };
  // nobody says when it is over, so it is asked
  asked();
  later(20000);
  await settle();
  assert.deepEqual([asked(), said(), put, gone], [[['GET', '/matchmaking']], [], [says, says], 0], 'read out once');
  site.state = IDLE;
  site.room = null;
  later(20000);
  await settle();
  assert.deepEqual([gone, F.findLine('hub'), S.view.activeRoom, said()], [1, '', null, []]);
  asked();
  later(60000);
  await settle();
  assert.deepEqual(asked(), [], 'and no more is asked');
  S.app.line = S.head = null;
  // on the Online page the banner comes up by itself
  await clean();
  S.view.hubTab = 'create';
  site.room = room;
  did();
  await push(matched);
  assert.deepEqual(did('page'), ['page']);
  // not where it is open, nor once it is over and only waits to be confirmed
  for (const [game, status] of [[{ id: 'm', online: { roomId: 'r1' } }, 'playing'], [null, 'confirming']]) {
    await clean();
    S.put({ screen: 'hub', match: game });
    site.room = { ...room, status };
    await push(matched);
    assert.equal(F.findLine('hub'), '', status);
    S.view.activeRoom = site.room;  // (the Online page was looked at meanwhile)
    assert.equal(F.findLine('hub'), '', status);
  }
  // the site can't be reached for its name: asked again
  await clean();
  S.put({ screen: 'hub' });
  site.fail = new Error('offline');
  site.room = room;
  await push(matched);
  assert.equal(F.findLine('hub'), '');
  later(20000);
  await settle();
  assert.equal(words(F.findLine('hub')), says);
});

test('the match does not load: the page has the way back into it', async () => {
  await clean();
  await go();
  await push(FOUND());
  later(750);
  tapped('yes');
  await settle();
  site.fail = new Error('offline');
  did();
  await push({ state: 'matched', roomId: 'r1' });
  assert.equal(S.view.error, 'Could not load room.');
  assert.ok(did('openOnline').length);
  assert.equal(page.box, null);
});

test('Not now, and Escape, stop the search; a refusal is shown in the question', async () => {
  for (const no of [() => tapped('no'), () => page.box.onkeydown({ key: 'Escape', stopPropagation() {}, preventDefault() {} })]) {
    await clean();
    await go();
    await push(FOUND());
    later(750);
    asked(); said();
    no();
    await settle();
    assert.deepEqual(asked(), [['POST', '/matchmaking/answer', { offerId: 'o1', accept: false, inputMode: 'manual' }]]);
    assert.equal(page.box, null);
    assert.deepEqual(said(), ['You said not now, so the search has stopped.']);
  }
  await clean();
  await go();
  await push(FOUND());
  later(750);
  site.fail = new Error('offline');
  tapped('yes');
  await settle();
  assert.equal(line('.mm-fault'), 'Could not reach the site. Try again.');
  assert.equal(line('[data-found="yes"]'), 'Play');
  asked();
  site.fail = refused(409);  // that offer is over: what is so now is asked for
  site.state = SEARCH({ notice: 'unanswered' });
  tapped('yes');
  await settle();
  assert.deepEqual(asked().map(a => a.slice(0, 2)), [['POST', '/matchmaking/answer'], ['GET', '/matchmaking']]);
  assert.equal(page.box, null);
});

test('Play is answered by a site that is being started again: that is said, and gone again once it turns out to have arrived', async () => {
  await clean();
  await go();
  await push(FOUND());
  later(750);
  site.fail = refused(502, {});
  tapped('yes');
  await settle();
  assert.equal(line('.mm-fault'), 'Could not reach the site. Try again.');
  assert.equal(line('[data-found="yes"]'), 'Play');
  await push(FOUND({ you: true }));
  assert.deepEqual([line('.mm-fault'), line('[data-found="yes"]')], ['', '✓ Ready']);
});

test('the line goes while somebody is found: Not now and Escape close the question all the same, and the site is told when it can be', async () => {
  for (const no of [() => tapped('no'), () => page.box.onkeydown({ key: 'Escape', stopPropagation() {}, preventDefault() {} })]) {
    await clean();
    S.put({ screen: 'game', match: homeGame() });
    await go();
    await push(FOUND());
    later(750);
    S.put({ connected: false });
    F.findConnected();
    assert.equal(line('[data-found="yes"]', 'attrs')['aria-disabled'], 'true');
    assert.equal(line('[data-found="no"]', 'attrs')['aria-disabled'], 'false');
    asked(); said();
    tapped('yes');
    assert.deepEqual([asked(), line('[data-found="yes"]')], [[], 'Play'], 'Play does need it');
    site.fail = new Error('offline');
    no();
    assert.equal(page.box, null, 'at once');
    assert.deepEqual(said(), ['You said not now, so the search has stopped.']);
    await settle();
    asked();
    S.put({ connected: true });
    F.findConnected();
    await settle();
    assert.deepEqual([F.searching(), page.box, asked().filter(a => a[1] === '/matchmaking/cancel').length > 0 || site.state.state === 'idle'], [false, null, true]);
    assert.deepEqual(did('quit'), [], 'the game at home was never touched');
  }
  // Not now right after Play, whose answer is still on its way: it does not bring the question back
  await clean();
  await go();
  await push(FOUND());
  later(750);
  const way = {};
  site.late.POST = new Promise(done => { way.go = done; });
  tapped('yes');
  tapped('no');
  assert.equal(page.box, null);
  const rang = did('bell').length;
  way.go();
  await settle();
  assert.deepEqual([page.box, F.searching(), did('bell').length], [null, false, 0], `it rang ${rang} time`);
});

test('no line, or no answer, and the time to answer is over: the question closes by itself and says why', async () => {
  for (const [without, ms] of [[() => { S.put({ connected: false }); F.findConnected(); }, 32250], [() => { S.online.loadFind = async () => null; }, 42250]]) {
    const { loadFind } = S.online;
    await clean();
    S.put({ screen: 'game', match: homeGame() });
    await go();
    await push(FOUND());
    did(); said();
    without();
    later(ms - 500);
    await settle();
    assert.ok(page.box, 'not before');
    later(500);
    assert.equal(page.box, null);
    S.online.loadFind = loadFind;
    const why = 'The search stopped because the app was closed or offline.';
    assert.deepEqual([said().at(-1), did('showGameToast'), did('quit')], [why, ['showGameToast ' + why], []]);
    assert.ok(words(F.findHtml()).startsWith(why));
    assert.equal(page.ticks.size, 0);
  }
});

test('a third no within the hour: until when they are to wait is on the page in place of the hint, and then it works again', async () => {
  const until = 1_800_000_000_000 + 24 * 3600_000 * 40 + 10 * 60_000 + 5000;  // (five seconds past a full minute)
  now = until - 300_000;
  const text = `You said no to three players or missed them. You can look again at ${new Date(until + 55_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`;
  const waits = html => [words(html).includes(text), /data-act="find-go" disabled>Find a match</.test(html), html.includes('Players with low stars')];
  await clean();
  await go();
  await push(FOUND());
  later(750);
  now = until - 300_000;
  said();
  await push({ state: 'idle', why: 'declined', pausedUntil: until });
  assert.deepEqual(waits(F.findHtml()), [true, true, false]);
  assert.deepEqual(said(), [`You said not now, so the search has stopped. ${text}`]);
  asked();
  await go();
  assert.deepEqual(asked(), [], 'and nothing is asked before');
  did();
  now = until;
  later(250);
  assert.deepEqual(did('page'), ['page'], 'drawn again when it is over');
  assert.deepEqual(waits(F.findHtml()), [false, false, true]);
  await go();
  assert.equal(F.searching(), true);
  // begun on another screen of theirs, so this one only learns of it from the site's answer
  await clean();
  now = until - 300_000;
  site.fail = refused(429, { ...told(), state: 'idle', why: 'declined', pausedUntil: until, code: 'pause', detail: 'no' });
  await go();
  assert.deepEqual([waits(F.findHtml()), F.findView.error, said()], [[true, true, false], '', [text]]);
  // missed, as the third: there it says so instead of offering the next search
  await clean();
  await go();
  now = until - 330_000;
  await push(FOUND());
  now = until - 300_000;
  said();
  await push({ state: 'idle', why: 'missed', pausedUntil: until });
  assert.ok(words(page.box.innerHTML).endsWith(`the search has stopped. ${text} Close`));
  assert.equal(said().length, 1);
  tapped('close');
  await settle();
  assert.equal(page.box, null);
  now = 1_800_000_000_000 + 24 * 3600_000 * 41;
});

test('the site does not say how things stand (asked too often, or being started again): as last told, and asked again', async () => {
  await clean();
  await push(SEARCH());
  asked();
  site.fail = refused(429);
  F.lookAgain();
  await settle();
  assert.deepEqual([F.searching(), F.findTab(), F.findView.shut], [true, true, false]);
  asked();
  later(5000);
  await settle();
  assert.deepEqual(asked(), [['GET', '/matchmaking']]);
  later(60000);
  await settle();
  assert.deepEqual(asked(), [], 'answered: not again');
});

test('nobody pressed Play here: that stays on screen, with the way to look again', async () => {
  await clean();
  await go();
  await push(FOUND());
  said();
  await push({ state: 'idle', why: 'missed' });
  assert.match(words(page.box.innerHTML), /^You missed a match B&lt;b>ob was found, but nobody pressed Play here, so the search has stopped\. Find a match Close$/);
  assert.equal(document.title, 'Darts S.A.M');
  assert.equal(page.focused, '.modal-card');
  assert.equal(said().length, 1);
  assert.equal(did('bell').length, 1, 'no bell for it');
  asked();
  tapped('again');
  await settle();
  assert.deepEqual(asked().map(a => a.slice(0, 2)), [['POST', '/matchmaking']]);
  assert.equal(page.box, null);
  await push(FOUND({ offerId: 'o2' }));
  await push({ state: 'idle', why: 'missed' });
  asked();
  tapped('close');
  assert.equal(page.box, null, 'before the site has answered');
  await settle();
  assert.deepEqual(asked(), [['POST', '/matchmaking/cancel']]);
  // in another room by now: its banner is on the page, at this tab whichever was open last
  S.view.hubTab = 'friends';
  await push(FOUND({ offerId: 'o3' }));
  await push({ state: 'idle', why: 'missed' });
  site.fail = refused(409);
  site.room = { id: 'r5', status: 'playing', opts: {} };
  did();
  tapped('again');
  await settle();
  assert.deepEqual([page.box, S.view.hubTab, did('openOnline')], [null, 'find', ['openOnline']]);
});

// ---------- the stars ----------
const ref = '0123456789abcdef';
const seats = [{ controllerAccountId: 'me', displayName: 'Ann' }, { controllerAccountId: 'bob', displayName: 'B<b>ob' }];
const press = (n, room = 'r1') => F.giveStars({ dataset: { val: String(n) }, closest: () => ({ dataset: { room, name: 'Bob' } }) });
const pressed = html => [...html.matchAll(/data-val="(\d)" aria-pressed="true"/g)].map(m => +m[1]);
const filled = html => (html.match(/class="star on"/g) ?? []).length;

test('stars: five buttons with words, changeable, the newest one last, and 1 means not again', async () => {
  await clean();
  F.randomOver('r1', seats);
  let html = F.rateHtml('r1', 'B<b>ob', '<i>more</i>');
  assert.match(html, /<b>How was playing B&lt;b>ob\?<\/b>/, 'a stranger\'s name is never HTML');
  assert.match(html, /role="group" aria-label="Stars for B&lt;b>ob"/);
  assert.deepEqual([...html.matchAll(/data-val="\d" aria-pressed="false" aria-label="([^"]*)"/g)].map(m => m[1]), ['1 star: not again', '2 stars: poor', '3 stars: all right', '4 stars: good', '5 stars: great']);
  assert.match(words(html), /Optional\. 1 is &quot;not again&quot;, 5 is &quot;great&quot;\. B&lt;b>ob is not told what you gave\. more$/);
  asked();
  await Promise.all([press(4), press(2), press(5)]);
  assert.deepEqual(asked(), [['POST', '/rooms/r1/rating', { stars: 4 }], ['POST', '/rooms/r1/rating', { stars: 5 }]]);
  html = F.rateHtml('r1', 'Bob');
  assert.deepEqual([pressed(html), filled(html), F.notAgain('r1')], [[5], 5, false]);
  assert.match(html, /You gave 5 stars\. You can change it for 24 hours\./);
  assert.deepEqual(said(), ['You gave 5 stars. You can change it for 24 hours.']);
  await press(5);
  assert.deepEqual([asked(), said()], [[], []], 'the same again is nothing new');
  await press(1);
  assert.equal(F.notAgain('r1'), true);
  assert.match(F.rateHtml('r1', 'Bob'), /You gave 1 star, so you won't be matched with Bob for a year\. You can change that for 24 hours\./);
});

test('stars that did not arrive go back to those the site has; too late, and the buttons go off', async () => {
  await clean();
  F.randomOver('r2', seats);
  await press(3, 'r2');
  site.fail = new Error('offline');
  await press(5, 'r2');
  let html = F.rateHtml('r2', 'Bob');
  assert.deepEqual([pressed(html), filled(html)], [[3], 3]);
  assert.match(html, /Your stars were not saved\. Check your connection and tap again\./);
  asked();
  site.fail = new Error('offline');  // another star is pressed before that is known: it is the one that counts
  await Promise.all([press(4, 'r2'), press(2, 'r2')]);
  assert.deepEqual(asked().map(a => a[2].stars), [4, 2]);
  assert.match(F.rateHtml('r2', 'Bob'), /You gave 2 stars\./);
  await press(3, 'r2');
  site.fail = new Error('offline');
  await press(5, 'r2');
  asked();
  await press(3, 'r2');  // (tapping the one they have clears it: there is nothing to send)
  assert.deepEqual(asked(), []);
  assert.match(F.rateHtml('r2', 'Bob'), /You gave 3 stars\./);
  site.fail = refused(409);
  await press(4, 'r2');
  html = F.rateHtml('r2', 'Bob');
  assert.match(html, /This match can no longer be rated\./);
  assert.equal((html.match(/ disabled>/g) ?? []).length, 5);
  asked();
  await press(2, 'r2');
  assert.deepEqual(asked(), []);
});

test('stars in the dialog about who left are changed where they stand: nothing else draws it', async () => {
  await clean();
  F.randomOver('r3', seats);
  const stars = [1, 2, 3, 4, 5].map(n => Object.assign(new Field('star' + n), { dataset: { val: String(n) }, firstElementChild: new Field('svg') }));
  const words = new Field('p');
  document.left = [{ dataset: { name: 'Bob' }, querySelectorAll: () => stars, querySelector: () => words }];
  did();
  await press(2, 'r3');
  assert.deepEqual(stars.map(b => b.attrs['aria-pressed']), ['false', 'true', 'false', 'false', 'false']);
  assert.deepEqual(stars.map(b => b.firstElementChild.classes.has('on')), [true, true, false, false, false]);
  assert.equal(words.textContent, 'You gave 2 stars. You can change it for 24 hours.');
  assert.deepEqual(did(), []);
});

test('signed out: neither the search nor the stars of the one before are there for the next person', async () => {
  await clean();
  await push(SEARCH({ since: now - 90_000 }));
  F.randomOver('r7', seats);
  await press(4, 'r7');
  S.online.dropFind();
  F.findSignedOut();
  S.kept.clear();
  S.account = null;
  asked();
  await F.ask();
  assert.deepEqual(asked(), [], 'and nothing is asked while nobody is signed in');
  S.account = { id: 'cat' };
  await push(FOUND());
  assert.match(F.findHtml(), /data-waited>0:00</);
  assert.deepEqual(pressed(F.rateHtml('r7', 'Bob')), []);
});

test('the last match stays for a day, for whoever played it: its stars and its report, and only the report for who left it', async () => {
  await clean();
  assert.equal(F.lastMatch(), null);
  F.randomOver('r4', seats);
  assert.match(words(F.findHtml()), /Last match: B&lt;b>ob No stars given yet\. Give stars Report cheating Block$/);
  S.blocked = true;
  assert.match(words(F.findHtml()), /Give stars Report cheating$/);
  S.blocked = false;
  F.findAct('find-last');
  assert.match(F.findHtml(), /data-act="find-last" aria-expanded="true".*class="online-card mm-rate" data-room="r4"/s);
  await press(4, 'r4');
  const { at } = F.lastMatch();
  now += 3600_000;
  F.randomOver('r4', seats);  // (told of its end again, as the page is opened again)
  assert.deepEqual([F.lastMatch().at, F.lastMatch().stars], [at, 4]);
  assert.match(words(F.findHtml()), /You gave 4 stars\. Change Report cheating Block/);
  S.account = { id: 'cat' };
  assert.equal(F.lastMatch(), null, "not another person's on the same device");
  S.account = { id: 'me' };
  now += 24 * 3600_000;
  assert.equal(F.lastMatch(), null);
  F.randomOver('r5', seats, true);
  assert.match(words(F.findHtml()), /Last match: B&lt;b>ob Report cheating Block$/);
  assert.doesNotMatch(F.findHtml(), /find-last/);
  F.randomOver('r5', seats, false);  // the site: the other one had been gone, and this one left it for nothing
  assert.match(words(F.findHtml()), /No stars given yet\. Give stars Report cheating Block$/);
  F.randomOver('r5', seats, true);
  F.findSignedOut();
  S.account = null;
  assert.equal(F.lastMatch(), null, 'nor anybody\'s while nobody is signed in');
  S.account = { id: 'me' };
  assert.equal(F.lastMatch().id, 'r5', 'signed in again after the session had run out');
  S.kept.clear();  // signed out by hand, or somebody else signed in (account.js)
  assert.equal(F.lastMatch(), null);
  S.on = false;
  F.randomOver('r6', seats);
  assert.equal(S.kept.get('lastRandom'), undefined, 'nothing is kept while it is off');
});

test('Find another match: out of the one that is over, and looking', async () => {
  await clean();
  site.room = { id: 'r7', status: 'confirming', gameId: 'x01', seats, log: [], opts: { fixture: { kind: 'random', ref, slot: 0 } } };
  await S.online.loadRoom('r7');
  asked(); did();
  F.findAct('find-another');
  await settle();
  assert.deepEqual(asked().map(a => a.slice(0, 2)), [['POST', '/rooms/r7/leave'], ['POST', '/matchmaking']]);
  assert.ok(did('online-back').length);
  assert.equal(F.searching(), true);
});

test('off: no tab, and the site is not even asked', async () => {
  await clean();
  S.on = false;
  asked();
  assert.equal(F.findTab(), false);
  F.lookAgain();
  F.findConnected();
  await settle();
  assert.deepEqual(asked(), []);
  assert.equal(F.findLine('home'), '');
});

// (last in this file: each time it is loaded again it listens to the page as well)
test('which screen began the search is kept with its tab: loaded again it is still that one, until the search is over or they sign out', async () => {
  let loads = 0;
  const again = async () => (await import(`../web/screens/findmatch.js?${++loads}`)).findView.mine;
  await clean();
  assert.equal(await again(), false);
  await push(SEARCH());
  assert.equal(await again(), false, 'begun on another screen of theirs');
  for (const over of [() => F.findAct('find-stop'), () => push({ state: 'idle', why: 'away' }), () => F.findSignedOut()]) {
    await clean();
    await go();
    assert.equal(await again(), true);
    await over();
    await settle();
    assert.deepEqual([await again(), S.tab.size], [false, 0]);
  }
});
