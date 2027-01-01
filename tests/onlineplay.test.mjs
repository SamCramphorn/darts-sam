// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The game screen and the online client together, against a small stand-in for the site that answers when told to.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { compute } from '../web/engine.js';
import { createOnlineClient, roomToMatch } from '../web/online.js';

const play = globalThis.__play = { settings: { entry: 'board' }, toasts: [], store: new Map(), online: null, finds: false, notAgain: null, over: [], said: [], cams: false };
globalThis.matchMedia = () => ({ matches: false });
globalThis.requestAnimationFrame = () => 0;
globalThis.setInterval = () => 0;
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => { const h = realTimeout(fn, ms, ...a); h.unref?.(); return h; };
const els = new Map();
const fakeEl = () => ({ innerHTML: '', textContent: '', hidden: false, style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, toggleAttribute() {}, addEventListener() {}, setAttribute() {}, removeAttribute() {}, querySelector: () => null, querySelectorAll: () => [], contains: () => false });
const el = sel => { if (!els.has(sel)) els.set(sel, fakeEl()); return els.get(sel); };
globalThis.document = {
  addEventListener() {}, body: fakeEl(), documentElement: fakeEl(), activeElement: null,
  querySelector: sel => (['.quitask, .firstask'].includes(sel) ? null : el(sel)), querySelectorAll: () => [], getElementById: id => el(`#${id}`),
};

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../engine.js', '../online.js', '../tv-camera.js', '../voice.js', '../speech.js', '../sync.js', '../bot.js', '../banter.js', '../routine.js', '../i18n.js', '../teams.js']);
export async function resolve(spec, ctx, next) {
  const parent = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/game\\.js$/.test(parent) && !REAL.has(spec)) return { url: 'play-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(parent), shortCircuit: true };
  if (/\\/tests\\/onlineplay\\.test\\.mjs$/.test(parent) && spec === '../web/app.js') {
    return { url: 'play-stub:///' + encodeURIComponent('../app.js') + '?from=' + encodeURIComponent(new URL('../web/screens/game.js', parent).href), shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('play-stub:///')) return next(url, ctx);
  const u = new URL(url), spec = decodeURIComponent(u.pathname.slice(1)), from = u.searchParams.get('from');
  if (spec === '../board.js') return { format: 'module', shortCircuit: true,
    source: 'export { dartLabel, label, spoken, value } from ' + JSON.stringify(new URL('../board.js', from).href) + '; export const buildBoard = () => ({ showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] });' };
  const m = [...readFileSync(fileURLToPath(from), 'utf8').matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [];
  const special = {
    account: '{ account: { id: "ann" } }', boardClaim: '{ asking: () => false, taken: () => false }', cameraCount: '3',
    announce: 'words => { globalThis.__play.said.push(words); }',
    data: '{ sync() {}, saveMatch() {} }', dartsName: '() => ""', esc: 's => String(s)',
    online: 'globalThis.__play.online', phone: '{ scoring: () => false }', rtc: '{ supported: true, localState: { audio: false, muted: false, video: false, source: null, speaking: false }, peers: {}, snapshot: () => ({}) }', screen: '"game"', setsOf: '() => []',
    settings: 'globalThis.__play.settings', speech: '{ active: () => false, supported: () => false, stop() {} }',
    sfx: 'new Proxy({}, { get: () => () => {} })', tracker: '{ entered() {}, moved() {}, undone() {} }',
    store: '{ get: (k, d) => globalThis.__play.store.get(k) ?? d, set: (k, v) => globalThis.__play.store.set(k, v) }',
    autoScoreOn: '() => globalThis.__play.cams', boardScoring: '() => globalThis.__play.cams', findMatchEnabled: '() => globalThis.__play.finds', findLine: 'on => (globalThis.__play.finds ? "<p>line on " + on + "</p>" : "")',
    notAgain: 'id => globalThis.__play.notAgain === id', randomOver: '(...args) => globalThis.__play.over.push(args)',
    rateHtml: '(id, name, more) => "<div class=mm-rate data-room=" + id + ">" + name + more + "</div>"',
    reportCheatingButton: 'id => "<button data-act=cheating data-room=" + id + "></button>"', reportPlayerButton: '() => "<button data-act=report></button>"', blockPlayerButton: '() => "<button data-act=block></button>"',
    safetyButton: '() => "<button data-act=safety></button>"', closeSafety: '() => { globalThis.__play.shut++; }',
    WARMUP_STEPS: '[]', menu: '{}', knockHold: '{ list: () => [] }', bases: 'null', photoAsk: 'null',
  };
  // (of web/gated.js, the names that draw something: '' until their part is loaded, as it says itself)
  const blank = spec === '../gated.js' ? [...readFileSync(new URL('../gated.js', from), 'utf8').matchAll(/(\\w+) = blank\\b/g)].map(m => m[1]) : [];
  const quiet = new Set(['icon', 'castButtonHtml', 'flagHtml', 'flagHtmlFor', 'boardAskBanner', 'knockedBanner', 'earnedLine', 'slipHtml', 'summaryHtml', 'quitTerms', 'resultHtml', ...blank]);
  const source = names.map(n => n === 'match' ? 'export let match = null;'
    : n === 'connected' ? 'export let connected = true; globalThis.__play.line = on => { connected = on; };'
    : n === 'setMatch' ? 'export const setMatch = m => { match = m; globalThis.__play.match = m; };'
      : 'export const ' + n + ' = ' + (special[n] ?? (quiet.has(n) ? '() => ""' : '() => {}')) + ';').join('\\n');
  return { format: 'module', source, shortCircuit: true };
}
`;
register('data:text/javascript,' + encodeURIComponent(loader));

const T20 = { seg: 20, mult: 3 }, S20 = { seg: 20, mult: 1 }, S5 = { seg: 5, mult: 1 }, S10 = { seg: 10, mult: 1 }, D20 = { seg: 20, mult: 2 };
let game, app;

// The site: what server/rooms.py does with a visit, a dart changed or taken back, held until answer() lets it out.
function site({ opts = { start: 501, legs: 1 }, log = [], turnSeat = 0, visitStart = log.length } = {}) {
  const queue = [], asked = [];
  const st = {
    room: {
      id: 'aaaabbbbccccdddd', code: null, hostId: 'ann', gameId: 'x01', opts, status: 'playing', log: [...log], seq: log.length, turnSeat, winnerSeat: null,
      visitStart, prevVisit: null, holdUntil: null, pendingCorrection: null,
      seats: [{ seat: 0, controllerAccountId: 'ann', displayName: 'Ann', connected: true }, { seat: 1, controllerAccountId: 'bob', displayName: 'Bob', connected: true }],
    },
    asked, open: true, posts: [],
  };
  const reply = m => queue.push(m);  // (never within the send itself, as on a real line)
  const endVisit = () => { const r = st.room; r.prevVisit = { seat: r.turnSeat, start: r.visitStart, end: r.log.length }; r.visitStart = r.log.length; };
  const state = () => ({ type: 'room.state', room: structuredClone(st.room) });
  st.carryOn = () => { const r = st.room; endVisit(); r.turnSeat = st.next; r.holdUntil = null; client.onWsMessage(state()); };
  st.answer = () => { while (queue.length) client.onWsMessage(queue.shift()); };
  st.lose = () => { queue.length = 0; };
  st.state = state;
  const client = createOnlineClient({
    api: async (path, method) => { if (method === 'POST') st.posts.push(path); return { room: structuredClone(st.room) }; },
    getAccountId: () => 'ann',
    onRoom: room => room && game.applyOnlineState(room),
    onEvent: msg => game.applyOnlineEvent(msg),
    onError: msg => game.applyOnlineError(msg),
    onDropped: evs => play.toasts.push(evs.length),
    onRematch: msg => game.applyOnlineRematch(msg),
    wsSend: m => {
      if (!st.open) return false;
      asked.push(m);
      const r = st.room;
      if (['room.act', 'room.undo', 'room.edit'].includes(m.type)) {
        if (m.baseSeq !== r.seq) { reply({ type: 'room.resync', room: structuredClone(r) }); return true; }
        r.seq++;
      }
      if (m.type === 'room.act') {
        r.log.push(m.ev);
        if (m.finished) { r.status = 'confirming'; r.winnerSeat = m.winnerSeat ?? null; }
        else if (m.turnEnd && m.holdMs) { r.holdUntil = Date.now() + m.holdMs; st.next = m.nextSeat; }
        else if (m.turnEnd) { endVisit(); r.turnSeat = m.nextSeat; }
        reply({ type: 'room.ev', roomId: r.id, seq: r.seq, ev: m.ev, fromSeat: 0, turnSeat: r.turnSeat, status: r.status, winnerSeat: r.winnerSeat, visitStart: r.visitStart, prevVisit: r.prevVisit, holdUntil: r.holdUntil });
      } else if (m.type === 'room.undo') {
        r.log.splice(m.index ?? r.log.length - 1, 1); r.holdUntil = null; r.status = 'playing'; r.winnerSeat = null; reply(state());
      } else if (m.type === 'room.edit') {
        r.log[m.index] = m.ev; if (m.cut) r.log.length = m.index + 1; r.holdUntil = m.turnEnd ? Date.now() + m.holdMs : null; st.next = m.nextSeat; reply(state());
      }
      return true;
    },
  });
  st.client = client;
  return st;
}
async function start(o) {
  const s = site(o);
  play.toasts.length = 0;
  Object.setPrototypeOf(shared, s.client);
  game.gameBoard.ui = { showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] };
  await s.client.loadRoom(s.room.id);
  s.asked.length = 0;
  return s;
}
// game.js holds one client for good, so each test's own is put behind the one it holds
const shared = {};
play.online = new Proxy(shared, { get: (_, k) => Reflect.get(Object.getPrototypeOf(shared), k) });
{
  const first = site();
  Object.setPrototypeOf(shared, first.client);
  app = await import('../web/app.js');
  game = await import('../web/screens/game.js');
}
const tap = d => game.push({ t: 'dart', ...d, src: 'tap' });

test('three darts tapped before the site answers the first all count, one act at a time', async () => {
  const s = await start();
  tap(T20); tap(T20); tap(T20);
  assert.equal(s.asked.length, 1);
  s.answer();
  assert.equal(s.room.log.length, 3);
  assert.equal(play.match.log.length, 3);
  assert.deepEqual(s.asked.map(m => m.turnEnd), [false, false, true]);
  assert.deepEqual(play.toasts, []);
});

test('a fourth dart tapped while the visit is still being sent is not the next player’s', async () => {
  const s = await start();
  tap(T20); tap(T20); tap(T20); tap(S5);
  s.answer();
  assert.equal(s.room.log.length, 3);
});

test('a visit spoken in one breath counts in full', async () => {
  const s = await start();
  game.handleVoice(['treble 20, single 20, single 5']);
  s.answer();
  assert.deepEqual(s.room.log.map(e => [e.seg, e.mult]), [[20, 3], [20, 1], [5, 1]]);
});

test('Undo while darts are being sent takes back the last one entered', async () => {
  const s = await start();
  tap(T20); tap(S5); game.undo(); tap(S20);  // S5 had not left yet
  s.answer();
  assert.deepEqual(s.room.log.map(e => e.seg * e.mult), [60, 20]);
  tap(S5); game.undo(); tap(S10);  // S5 had
  s.answer();
  assert.deepEqual(s.room.log.map(e => e.seg * e.mult), [60, 20, 10]);
});

test('darts entered on a line that then drops are sent when it is back, once', async () => {
  const s = await start();
  tap(T20); tap(S20);
  s.client.onWsClose();
  s.lose();
  s.client.onWsMessage(s.state());  // the first had arrived; its answer was lost
  s.answer();
  assert.deepEqual(s.room.log.map(e => e.seg * e.mult), [60, 20]);
  assert.equal(s.client.sending, false);
});

// 301: a leg that Ann, who starts it, wins.
const legOne = () => [T20, T20, T20, S5, S5, S5, T20, { seg: 11, mult: 3 }, { seg: 14, mult: 2 }].map(d => ({ t: 'dart', ...d }));

test('winning a leg ends the visit, also when the winner throws first in the next one', async () => {
  // Bob starts Leg 2, Ann wins it as its second thrower, and starts Leg 3
  const log = [...legOne(), ...[S5, S5, S5, T20, T20, T20, S5, S5, S5, T20].map(d => ({ t: 'dart', ...d })), { t: 'dart', seg: 11, mult: 3 }];
  const s = await start({ opts: { start: 301, legs: 3 }, log, turnSeat: 0, visitStart: log.length - 2 });
  assert.equal(compute(play.match).current, 0);
  tap({ seg: 14, mult: 2 });
  s.answer();
  assert.deepEqual([compute(play.match).legsEnded, compute(play.match).current], [2, 0]);
  assert.equal(s.asked.find(m => m.type === 'room.act').turnEnd, true);
  s.carryOn();
  assert.equal(play.match.online.visitStart, play.match.log.length);
  tap(T20);
  s.answer();
  game.undo(); s.answer();
  game.undo(); s.answer();  // nothing more of this visit: Leg 2 stays won
  assert.equal(compute(play.match).legsEnded, 2);
});

test('a dart changed into a bust takes the darts after it with it', async () => {
  const log = [T20, T20, T20, S5, S5, S5, T20, { seg: 11, mult: 1 }].map(d => ({ t: 'dart', ...d }));  // Ann: 301 - 180 - 71 = 50
  log.push({ t: 'next', force: true }, { t: 'dart', ...S5 }, { t: 'next', force: true });
  const s = await start({ opts: { start: 301, legs: 1 }, log });
  assert.equal(compute(play.match).current, 0);
  const bob = compute(play.match).score[1];
  tap(S10); tap(S10); s.answer();
  game.onlineGameAct('online-edit-slot', { idx: String(log.length), slot: '1' });
  game.commitOnlineBoardEdit(T20); s.answer();
  assert.equal(s.asked.at(-1).type, 'room.edit');
  const after = compute(play.match);
  assert.deepEqual([after.bust, after.current, after.score[1], after.turn.length], [0, 1, bob, 0]);
  assert.equal(s.room.log.length, log.length + 1);
});

test('the same at home', () => {
  const m = { id: 'home', gameId: 'x01', players: ['Ann', 'Cat'], opts: { start: 101, in: 'straight', out: 'double', legs: 1, sets: 1, maxDarts: 0 }, started: 1, log: [S20, S20, S20].map(d => ({ t: 'dart', ...d })) };
  m.log.push({ t: 'dart', ...S5 }, { t: 'next', force: true }, { t: 'dart', ...S10 }, { t: 'dart', ...S10 });
  const cat = compute(m).score[1];
  app.setMatch(m);
  game.localGameAct('local-edit-slot', { idx: '5', slot: '1' });
  game.commitLocalBoardEdit(T20);
  const after = compute(play.match);
  assert.deepEqual([after.bust, after.current, after.score[1], after.turn.length], [0, 1, cat, 0]);
});

test('going back from a finished match tells the site once, and a reconnect does not undo it', async () => {
  const s = await start();
  s.room.status = 'finished';
  s.client.onWsMessage(s.state());
  const n = s.posts.length;
  s.client.leaveEnded(); s.client.leaveEnded();
  assert.deepEqual(s.posts.slice(n), [`/rooms/${s.room.id}/leave`]);
  s.asked.length = 0;
  s.client.onWsOpen();
  assert.deepEqual(s.asked, []);
  s.client.backToEnded();
  assert.equal(s.asked[0].type, 'room.sub');
});

test('leaving before the result is confirmed: the end screen stays away, a match that goes on comes back', async () => {
  const s = await start({ opts: { start: 301, legs: 1 }, log: legOne().slice(0, -1), turnSeat: 0, visitStart: 6 });
  s.room.log.push(legOne().at(-1)); s.room.seq += 100;  // (its own number: a board agrees once per room and number)
  s.room.status = 'confirming'; s.room.winnerSeat = 0; s.room.turnSeat = 1;
  const waits = [], real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { waits.push([fn, ms]); return 0; };
  try { s.client.onWsMessage(s.state()); } finally { globalThis.setTimeout = real; }
  const agree = waits.find(w => w[1] >= 3000 && w[1] < 10000)[0];
  s.client.leaveEnded(); s.client.clear(); app.setMatch(null);
  s.asked.length = 0;
  agree();  // their board still agrees, for the match they left
  assert.deepEqual(s.asked.map(m => [m.type, m.roomId, m.seq]), [['room.confirm', s.room.id, s.room.seq]]);
  s.client.onWsMessage(s.state());
  assert.equal(s.client.room, null);
  const undone = s.state();
  s.client.onWsMessage({ ...undone, room: { ...undone.room, status: 'playing', winnerSeat: null, log: undone.room.log.slice(0, -1) } });
  assert.equal(s.client.room?.id, s.room.id);
  s.client.clear();
  const n = s.posts.length;
  s.client.onWsMessage({ ...undone, room: { ...undone.room, status: 'finished' } });
  assert.equal(s.client.room, null);
  assert.deepEqual(s.posts.slice(n), [`/rooms/${s.room.id}/leave`]);
});

test('a mis-tapped winning dart: the thrower has Undo, and the other board waits before it agrees', async () => {
  const s = await start({ opts: { start: 301, legs: 1 }, log: legOne().slice(0, -1), turnSeat: 0, visitStart: 6 });
  tap(legOne().at(-1)); s.answer();
  assert.equal(s.room.status, 'confirming');
  assert.ok(s.asked.some(m => m.type === 'room.confirm'));  // the winner's own board agrees at once
  game.undo(); s.answer();
  assert.deepEqual([s.room.status, play.match.online.status, compute(play.match).winner], ['playing', 'playing', null]);
  tap(legOne().at(-1)); s.answer();
  s.asked.length = 0;
  const waits = [], real = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { waits.push([fn, ms]); return 0; };
  try {
    s.room.seq++; s.room.turnSeat = 1;  // now as the other board sees such a match
    s.client.onWsMessage(s.state());
    assert.ok(!s.asked.some(m => m.type === 'room.confirm'));
    const [agree, ms] = waits.find(w => w[1] >= 3000 && w[1] < 10000);
    assert.ok(ms < 10000);
    agree();
    assert.ok(s.asked.some(m => m.type === 'room.confirm'));
  } finally { globalThis.setTimeout = real; }
});

test('a tap on a dart close-up opens the one tapped', async () => {
  await start();
  const asked = [], real = document.querySelector;
  document.querySelector = q => { asked.push(q); return null; };
  try { game.onlineGameAct('online-dart-zoom', { slot: '1' }); } finally { document.querySelector = real; }
  assert.deepEqual(asked, ['.dart-cam-card[data-slot="1"] img']);
});

test('leaving names a winner only when the site would: a leg the missing board never saw is not a win', async () => {
  const s = await start({ opts: { start: 301, legs: 3 }, log: legOne(), turnSeat: 1 });
  assert.equal(compute(play.match).legsEnded, 1);
  assert.match(game.leaveTerms(play.match), /^Bob wins/);
  s.room.seats[1].connected = false;
  for (const [legDone, says] of [[false, /^Nobody wins/], [true, /^Bob wins/]]) {
    s.room.legDone = legDone;
    s.client.onWsMessage(s.state());
    assert.match(game.leaveTerms(play.match), says);
  }
});

test('between two who were found for each other there is nothing to talk with but the reactions', async () => {
  const fixture = { kind: 'random', ref: '0123456789abcdef', slot: 0 };
  const acts = () => [...`${el('.side').innerHTML}${game.viewOptions()}`.matchAll(/data-act="(online-[\w-]+)"/g)].map(m => m[1]);
  const talk = /^online-(chat|rtc|dart)/;
  const seen = [];
  const { fetch: realFetch } = globalThis;
  globalThis.fetch = async url => { seen.push(url); throw new Error('no camera'); };
  try {
    for (const [opts, random] of [[{ start: 501, legs: 2 }, false], [{ start: 501, legs: 2, fixture }, true]]) {
      seen.length = 0;
      const s = await start({ opts });
      tap(T20); s.answer();
      game.renderGame();
      assert.equal(acts().some(a => talk.test(a)), !random, `my turn, random: ${random}`);
      assert.equal(seen.length > 0, !random, 'a close-up of my dart is taken only where it may be shown');
      s.room.turnSeat = 1;
      s.client.onWsMessage(s.state());
      game.renderGame();
      assert.equal(acts().filter(a => a === 'online-react').length, 4, 'the reactions stay');
      assert.equal(acts().some(a => talk.test(a)), !random);
      assert.match(el('.side').innerHTML, random ? />Hide reactions</ : />Hide chat</);
      play.settings.muteReactions = true;
      for (const seat of [1, 0]) {  // their turn, then mine: the way to have them back is there on both
        s.room.turnSeat = seat;
        s.client.onWsMessage(s.state());
        game.renderGame();
        assert.match(el('.side').innerHTML, random ? />Show reactions</ : />Show chat & reactions</);
      }
      delete play.settings.muteReactions;
    }
  } finally { globalThis.fetch = realFetch; delete play.settings.muteReactions; }
});

const FOUND = { kind: 'random', ref: '0123456789abcdef', slot: 0 };
test('"Hide reactions" against a stranger is for that match alone; in a friend\'s room it is the setting, as ever', async () => {
  const bar = () => (game.renderGame(), el('.side').innerHTML.match(/>(Hide|Show) (chat|reactions|chat & reactions)</)?.[0]);
  const hears = s => { s.client.onWsMessage({ type: 'room.react', roomId: s.room.id, code: 'nice', fromSeat: 1 }); game.applyOnlineReact({ roomId: s.room.id, code: 'nice', fromSeat: 1 }); return /class="banter online-react"/.test(el('.side').innerHTML); };
  try {
    let s = await start({ opts: { start: 501, legs: 2, fixture: FOUND }, turnSeat: 1 });
    assert.equal(bar(), '>Hide reactions<');
    assert.equal(hears(s), true);
    game.onlineGameAct('online-react-mute');
    assert.deepEqual([bar(), hears(s), play.settings.muteReactions], ['>Show reactions<', false, undefined]);
    s.room.turnSeat = 0;  // (my turn: the same button, by its other name)
    s.client.onWsMessage(s.state());
    assert.equal(bar(), '>Show reactions<');
    game.onlineGameAct('online-chat-mute');
    assert.equal(/class="banter online-react"/.test((game.renderGame(), el('.side').innerHTML)), false, 'nor what was sent meanwhile');
    s.room.turnSeat = 1;
    s.client.onWsMessage(s.state());
    assert.deepEqual([bar(), hears(s), play.settings.muteReactions], ['>Hide reactions<', true, undefined]);
    game.onlineGameAct('online-react-mute');
    s = await start({ opts: { start: 501, legs: 2 }, turnSeat: 1 });
    assert.equal(bar(), '>Hide chat<', 'a friend is heard');
    game.onlineGameAct('online-react-mute');
    assert.deepEqual([bar(), play.settings.muteReactions], ['>Show chat & reactions<', true]);
    await start({ opts: { start: 501, legs: 2, fixture: FOUND }, turnSeat: 1 });
    assert.equal(bar(), '>Show reactions<', 'hidden everywhere, so here too');
    game.onlineGameAct('online-react-mute');
    assert.deepEqual([bar(), play.settings.muteReactions], ['>Hide reactions<', true]);
  } finally { delete play.settings.muteReactions; }
});

// Ann's match with Bob, won by Ann, as the site has it once both boards agree. finds: "Find a match" is on.
async function won({ fixture = FOUND, finds = true, status = 'finished' } = {}) {
  Object.assign(play, { finds, notAgain: null, over: [] });
  const s = await start({ opts: { start: 301, legs: 1, ...(fixture && { fixture }) }, log: legOne().slice(0, -1), turnSeat: 0, visitStart: 6 });
  tap(legOne().at(-1)); s.answer();
  s.room.status = status;
  s.client.onWsMessage(s.state());
  game.renderGame();
  return s;
}
const buttons = () => [...el('.side').innerHTML.split('<div class="actions')[1].split('</div>')[0].matchAll(/<button ([^>]*)>/g)]
  .map(([, b]) => `${b.match(/data-act="([\w-]+)"/)[1]}${/class="primary"/.test(b) ? '!' : ''}${/disabled/.test(b) ? ' (off)' : ''}`).filter(b => !b.startsWith('undo'));
const stats = () => el('.matchstats').innerHTML;

test('two who were found for each other, at the end: the stars come first, then somebody else or the same two again', async () => {
  try {
    const agreed = await won({ status: 'confirming' });
    assert.match(stats(), new RegExp(`^<div class=mm-rate data-room=${agreed.room.id}>Bob<button data-act=cheating data-room=${agreed.room.id}></button><button data-act=block></button></div>`));
    assert.deepEqual(buttons(), ['find-another', 'online-rematch! (off)'], 'stars at once, a rematch once both boards agree');
    const s = await won();
    assert.deepEqual(buttons(), ['find-another', 'online-rematch!']);
    assert.doesNotMatch(el('.side').innerHTML, /data-act=(report|block)/, 'Report and Block are under the stars, not a second time');
    const vote = (votes, more = {}) => { s.client.onWsMessage({ type: 'room.rematch', roomId: s.room.id, votes, ...more }); game.renderGame(); };
    vote(['ann']);
    assert.deepEqual(buttons(), ['find-another', 'online-rematch-cancel!']);
    vote([], { declined: true, fromAccountId: 'ann' });
    assert.deepEqual(buttons(), ['find-another', 'online-rematch!'], 'I said no, and may think again');
    vote([], { declined: true, fromAccountId: 'bob' });
    assert.deepEqual(buttons(), ['find-another!'], 'they said no');
    vote([]);
    assert.deepEqual(buttons(), ['find-another', 'online-rematch!']);
    vote([], { gone: true });
    assert.deepEqual(buttons(), ['find-another!'], 'they have gone');
    vote([]);
    play.notAgain = s.room.id;  // one star
    game.renderGame();
    assert.deepEqual(buttons(), ['find-another!']);
  } finally { Object.assign(play, { finds: false, notAgain: null }); }
});

test('the end of any other match is as it was, and so is that of one between strangers once the feature is off', async () => {
  try {
    for (const [what, o] of [['a friend', { fixture: null }], ['off', { finds: false }]]) {
      await won(o);
      assert.deepEqual(buttons(), ['home', 'online-back', 'online-rematch!'], what);
      assert.doesNotMatch(stats(), /mm-rate/, what);
      assert.match(el('.side').innerHTML, /data-act=report/, what);
    }
  } finally { play.finds = false; }
});

// ---------- the other one of two who were found for each other has gone, or doesn't throw ----------
const strangers = (more = {}) => start({ opts: { start: 301, legs: 3, fixture: FOUND }, ...more });
const banner = () => (game.renderGame(), [...el('.side').innerHTML.matchAll(/<div class="online-banner[^]*?<\/div>/g)].map(m => m[0]).filter(b => !b.includes('Rematch declined')).join(''));  // (a toast of the test before)
const plainly = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

test('leaving once the other one has been gone for a while: it is said that it counts for nothing, and when waiting would win', async () => {
  const now = Date.now(), ends = [], free = "Bob has been gone for a while. If you leave now, it doesn't count as a match you left.";
  const usual = 'Nobody wins, and it counts as a match you left unfinished.', won = 'Bob wins, and it counts as a match you left unfinished.';
  play.finds = true;
  try {
    for (const [seat, legDone, says] of [
      [{ connected: false, graceUntil: now + 115000, leaveFreeAt: now + 15000 }, false, `${usual} Bob can still rate you.`],
      [{ connected: false, graceUntil: now + 80000, leaveFreeAt: now - 1000 }, false, free],
      [{ connected: false, graceUntil: now + 80000, leaveFreeAt: now - 1000 }, true, `${free} In 80 s you can end the match and win it.`],
      [{ connected: false, graceUntil: now - 1000, leaveFreeAt: now - 101000 }, true, 'Bob has not come back. End the match to win it.'],
      [{ connected: false, graceUntil: now - 1000, leaveFreeAt: now - 101000 }, false, free],
      [{ connected: true, graceUntil: null }, null, `${usual} Bob can still rate you.`],
    ]) {
      const s = await strangers();
      Object.assign(s.room.seats[1], seat);
      s.room.legDone = legDone;
      s.client.onWsMessage(s.state());
      ends.push([game.leaveTerms(play.match), says]);
    }
    for (const [got, says] of ends) assert.equal(got.replace(/In (79|80) s/, 'In 80 s'), says);
    // with no line from here, they may be back by now: what it costs at worst
    const s = await strangers();
    Object.assign(s.room.seats[1], { connected: false, graceUntil: now + 80000, leaveFreeAt: now - 1000 });
    s.client.onWsMessage(s.state());
    play.line(false);
    assert.equal(game.leaveTerms(play.match), `${usual} Bob can still rate you.`);
    play.line(true);
    // between friends nothing of it: the site sends no such time
    const f = await start({ opts: { start: 301, legs: 3 }, log: legOne(), turnSeat: 1 });
    Object.assign(f.room.seats[1], { connected: false, graceUntil: now + 80000 });
    f.room.legDone = true;
    f.client.onWsMessage(f.state());
    assert.equal(game.leaveTerms(play.match), won);
  } finally { play.finds = false; play.line(true); }
});

test('a turn that does not end: both are told from a minute before, and the one waiting can then end the match', async () => {
  const at = async (ms, turnSeat, change = () => {}) => {
    const s = await strangers({ turnSeat });
    s.room.stalledAt = Date.now() + ms;
    change(s.room);
    s.client.onWsMessage(s.state());
    return banner();
  };
  assert.equal(await at(61000, 1), '', 'nothing before');
  let html = await at(40000, 1);
  assert.match(html, /<b class="stall-sec">40<\/b>/);
  assert.equal(plainly(html), 'Waiting for Bob to throw. In 40 s you can end the match.');
  assert.doesNotMatch(html, /online-forfeit|role=/);
  html = await at(-1, 1);
  assert.equal(plainly(html), "Bob's turn has taken 3 minutes. End match");
  assert.match(html, /data-act="online-forfeit" data-id="aaaabbbbccccdddd"/);
  assert.equal(plainly(await at(40000, 0)), 'Bob is waiting. In 40 s they can end the match.');
  html = await at(-1, 0);
  assert.equal(plainly(html), 'Bob can end the match now.');
  assert.doesNotMatch(html, /online-forfeit/, 'not by the one who is to throw');
  // what else is going on comes first
  const pending = r => { r.pendingCorrection = { reqId: 'q', fromSeat: 0, index: 0, ev: null, oldEv: S20, expiresAt: Date.now() + 9000 }; };
  assert.doesNotMatch(await at(-1, 1, pending), /3 minutes|online-forfeit/, 'they are asked about a dart, and cannot throw');
  assert.equal(await at(-1, 1, r => { r.holdUntil = Date.now() + 2000; }), '', 'they have thrown, and it is being looked over');
  const gone = r => Object.assign(r.seats[1], { connected: false, graceUntil: Date.now() + 90000 });
  assert.match(plainly(await at(40000, 1, gone)), /^Bob disconnected · Waiting 1:(30|29) to rejoin$/);
  assert.match(plainly(await at(-1, 0, gone)), /^Bob disconnected/, 'nobody is waiting for this one');
  assert.equal(plainly(await at(-1, 1, gone)), "Bob's turn has taken 3 minutes. End match", 'their turn is over all the same');
  const long = r => Object.assign(r.seats[1], { connected: false, graceUntil: Date.now() - 1 });
  assert.match(plainly(await at(-1, 1, long)), /^Bob has not come back\. .* End match$/);
  play.line(false);
  try { assert.doesNotMatch(await at(-1, 1), /3 minutes/); } finally { play.line(true); }
});

test('the time a turn may take comes with every dart; a completed visit begins it anew', async () => {
  const s = await strangers({ turnSeat: 0 });
  s.room.stalledAt = Date.now() + 40000;
  s.client.onWsMessage(s.state());
  assert.match(banner(), /stall-sec/);
  const dart = more => s.client.onWsMessage({ type: 'room.ev', roomId: s.room.id, seq: ++s.room.seq, ev: { t: 'dart', ...S20 }, fromSeat: 0, turnSeat: 0, status: 'playing', ...more });
  dart({ stalledAt: s.room.stalledAt });
  assert.match(banner(), /stall-sec/);
  dart({ stalledAt: Date.now() + 180000 });
  assert.equal(banner(), '');
  dart();
  assert.equal(play.match.online.stalledAt, null);
});

test('the seconds go by in their place, and each stage is read out once', async t => {
  const s = await strangers({ turnSeat: 1 });
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  s.room.stalledAt = Date.now() + 62000;
  s.client.onWsMessage(s.state());
  play.said.length = 0;
  banner();
  assert.deepEqual(play.said, []);
  t.mock.timers.tick(2050);
  assert.deepEqual(play.said, ['Waiting for Bob to throw. In 60 s you can end the match.']);
  assert.match(el('.side').innerHTML, /stall-sec">60</);
  const secs = el('.online-banner .stall-sec');
  for (let n = 0; n < 20; n++) t.mock.timers.tick(500);
  assert.equal(secs.textContent, 50);
  assert.match(el('.side').innerHTML, /stall-sec">60</, 'the screen is not drawn for it');
  for (let n = 0; n < 101; n++) t.mock.timers.tick(500);
  assert.match(plainly(el('.side').innerHTML), /Bob's turn has taken 3 minutes\. End match/);
  assert.deepEqual(play.said.slice(1), ["Bob's turn has taken 3 minutes."]);
  game.renderGame();
  t.mock.timers.tick(5000);
  assert.equal(play.said.length, 2);
  s.room.turnSeat = 0;  // they have thrown after all
  s.room.stalledAt = Date.now() + 180000;
  s.client.onWsMessage(s.state());
  assert.equal(banner(), '');
  t.mock.timers.tick(120100);
  assert.deepEqual(play.said.slice(2), ['Bob is waiting. In 60 s they can end the match.'], 'and now it is this one who is waited for');
  play.line(false);
  try {
    game.renderGame();
    t.mock.timers.tick(61000);
    game.renderGame();
    assert.equal(play.said.length, 3, 'nothing is known without a line');
  } finally { play.line(true); }
});

test('the question before leaving says what is so now: they may go, or come back, while it is up', async () => {
  const ticks = [], real = globalThis.setInterval, realClear = globalThis.clearInterval;
  const line = { textContent: '' }, up = Object.assign(fakeEl(), { querySelector: sel => (sel === 'p' ? line : { focus() {} }), remove() {} });
  Object.assign(document, { createElement: () => up });
  document.body.appendChild = e => e;
  globalThis.setInterval = (fn, ms) => ticks.push({ fn, ms });
  globalThis.clearInterval = id => { if (ticks[id - 1]) ticks[id - 1] = null; };
  const tick = () => { for (const it of ticks) if (it?.ms === 1000) it.fn(); };
  try {
    const s = await strangers();
    ticks.length = 0;
    game.askQuit();
    assert.match(up.innerHTML, /<p class="muted">Nobody wins, and it counts as a match you left unfinished\./);
    Object.assign(s.room.seats[1], { connected: false, graceUntil: Date.now() + 80000, leaveFreeAt: Date.now() - 1 });
    s.client.onWsMessage(s.state());
    tick();
    assert.match(line.textContent, /^Bob has been gone for a while\./);
    Object.assign(s.room.seats[1], { connected: true, graceUntil: null, leaveFreeAt: undefined });
    s.client.onWsMessage(s.state());
    tick();
    assert.match(line.textContent, /^Nobody wins, and it counts/);
    game.closeQuit();
    assert.equal(ticks.filter(Boolean).length, 0);
    await start();  // a friend's room: as ever
    ticks.length = 0;
    game.askQuit();
    assert.equal(ticks.filter(it => it?.ms === 1000).length, 0);
    game.closeQuit();
  } finally { Object.assign(globalThis, { setInterval: real, clearInterval: realClear }); }
});

test('a correction asked for twice about the same visit: the app says it in its own words, as the site\'s are English only', async () => {
  const s = await strangers();
  s.client.onWsMessage({ type: 'room.err', roomId: s.room.id, code: 'correction_refused', detail: 'whatever the site says' });
  assert.match(banner(), /You have already asked about this visit\. It stays as it is\./);
});

test('Report or block is at the foot of a match between strangers, in every view, until it is won; a friend\'s has the two where they were', async () => {
  const foot = () => el('.side').innerHTML.split('<div class="tools">')[1].split('</div>')[0], both = '<button data-act=safety></button><button class="ghost" data-act="quit">Leave match</button>';
  try {
    for (const view of [{}, { simple: true }, { view: 'tv' }, { simple: true, view: 'tv' }]) {
      const about = JSON.stringify(view), usual = !view.simple && !view.view;
      Object.assign(play.settings, { simple: false, view: null, ...view });
      for (const [fixture, finds] of [[FOUND, true], [FOUND, false], [null, true]]) {
        Object.assign(play, { finds, shut: 0 });
        const s = await start({ opts: { start: 301, legs: 1, ...(fixture && { fixture }) }, log: legOne().slice(0, -1), turnSeat: 0, visitStart: 6 });
        game.renderGame();
        const here = !!fixture && finds;
        assert.equal(foot().endsWith(both), here, `${about} ${here}`);
        assert.equal(/data-act=report></.test(el('.side').innerHTML), usual && !here, `${about}: the row in the scores`);
        if (!here) continue;
        assert.equal(play.shut, 0, 'its sheet stays while the match is on');
        tap(legOne().at(-1)); s.answer();
        game.renderGame();
        assert.doesNotMatch(foot(), /safety/, `${about}: won`);
        assert.ok(play.shut > 0, 'and the sheet goes with the button');
        assert.match(stats(), /data-act=block/);
      }
    }
  } finally { play.finds = false; Object.assign(play.settings, { simple: false, view: null }); }
});

test('leaving somebody who was found: they can still give stars, and it is kept as the last match, left by me', async () => {
  try {
    for (const [fixture, finds, over] of [[FOUND, true, false], [FOUND, true, true], [FOUND, false, false], [null, true, false]]) {
      const mine = !!fixture && finds && !over, about = JSON.stringify({ found: !!fixture, finds, over });
      const s = over ? await won({ fixture, finds }) : await start({ opts: { start: 501, legs: 1, ...(fixture && { fixture }) } });
      Object.assign(play, { finds, over: [] });
      assert.equal(/Bob can still rate you\.$/.test(game.leaveTerms(play.match)), mine, about);
      game.quitGame(false);
      assert.deepEqual(play.over.map(([id, seats, left]) => [id, seats.map(x => x.displayName), left]), mine ? [[s.room.id, ['Ann', 'Bob'], true]] : [], about);
    }
  } finally { play.finds = false; }
});

test('the line about the search is on the game screen too', async () => {
  try {
    for (const finds of [true, false]) {
      play.finds = finds;
      await start();
      game.renderGame();
      assert.equal(/<p>line on game<\/p>/.test(el('.side').innerHTML), finds);
    }
  } finally { play.finds = false; }
});

// ---------- your own cameras in an online match ----------
const cam = (...darts) => { for (const d of darts) game.push({ t: 'dart', ...d, src: 'cam' }); };
// Bob's darts, scored by his cameras, as the site passes them on. at once: his app gives the turn away with his third.
function bob(s, darts, atOnce = false) {
  const r = s.room;
  for (const d of darts) {
    const ev = { t: 'dart', ...d, src: 'cam', ts: 1000 + r.log.length };
    r.log.push(ev); r.seq++;
    if (compute(play.match).turn.length === 2) {
      s.next = 0;
      if (atOnce) Object.assign(r, { prevVisit: { seat: 1, start: r.visitStart, end: r.log.length }, visitStart: r.log.length, turnSeat: 0 });
      else r.holdUntil = Date.now() + 3000;
    }
    s.client.onWsMessage({ type: 'room.ev', roomId: r.id, seq: r.seq, ev, fromSeat: 1, turnSeat: r.turnSeat, status: r.status, winnerSeat: null, visitStart: r.visitStart, prevVisit: r.prevVisit, holdUntil: r.holdUntil });
  }
}
const annThrew = () => [S5, S5, S5].map(d => ({ t: 'dart', ...d, src: 'cam' }));

test('the other player hands over with their last dart: this board does not wait for darts to be pulled, and the first one counts', async () => {
  play.cams = true;
  try {
    for (const atOnce of [true, false]) {
      const s = await start({ turnSeat: 1, log: annThrew() });
      bob(s, [T20, S20, S5], atOnce);
      assert.equal(game.pullWaiting(), false, `at once: ${atOnce}`);
      if (!atOnce) s.carryOn();
      cam(T20); s.answer();
      assert.deepEqual(s.room.log.slice(6).map(e => e.seg * e.mult), [60], `at once: ${atOnce}`);
    }
  } finally { play.cams = false; }
});

test('your own last dart, handed over at once: pulled out while the other player throws, your next visit still ends with a pull', async () => {
  play.cams = play.settings.advanceAfterThree = true;
  try {
    const s = await start();
    cam(T20, S20, S5); s.answer();
    assert.deepEqual([s.room.turnSeat, game.pullWaiting()], [1, false]);
    game.cameraRemoval(true); s.answer();
    assert.equal(s.room.log.length, 3, 'nothing is entered for the other player');
    bob(s, [S5, S5, S5], true);
    cam(T20); s.answer();
    game.cameraRemoval(true); s.answer();
    assert.deepEqual(s.room.log.slice(6).map(e => e.t), ['dart', 'next']);
  } finally { play.cams = false; delete play.settings.advanceAfterThree; }
});

test('the score of the other player\'s visit goes by itself, also when it was handed over at once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  play.cams = true;
  try {
    const s = await start({ turnSeat: 1, log: annThrew() });
    const up = () => (game.renderGame(), /class="vflash/.test(el('.side').innerHTML));
    bob(s, [T20, S20, S5], true);
    assert.equal(up(), true);
    t.mock.timers.tick(game.FLASH_MS + 100);
    assert.equal(up(), false);
  } finally { play.cams = false; }
});
