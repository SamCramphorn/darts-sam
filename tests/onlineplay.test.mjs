// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The game screen and the online client together, against a small stand-in for the site that answers when told to.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

import { compute } from '../web/engine.js';
import { createOnlineClient, roomToMatch } from '../web/online.js';

const play = globalThis.__play = { settings: { entry: 'board' }, toasts: [], store: new Map(), online: null };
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
    account: '{ account: { id: "ann" } }', boardClaim: '{ asking: () => false, taken: () => false }', cameraCount: '0',
    connected: 'true', data: '{ sync() {}, saveMatch() {} }', dartsName: '() => ""', esc: 's => String(s)',
    online: 'globalThis.__play.online', phone: '{ scoring: () => false }', rtc: '{ snapshot: () => ({}) }', screen: '"game"', setsOf: '() => []',
    settings: 'globalThis.__play.settings', speech: '{ active: () => false, supported: () => false, stop() {} }',
    sfx: 'new Proxy({}, { get: () => () => {} })', tracker: '{ entered() {}, moved() {}, undone() {} }',
    store: '{ get: (k, d) => globalThis.__play.store.get(k) ?? d, set: (k, v) => globalThis.__play.store.set(k, v) }',
    WARMUP_STEPS: '[]', menu: '{}', knockHold: '{ list: () => [] }', bases: 'null', photoAsk: 'null',
  };
  const quiet = new Set(['icon', 'castButtonHtml', 'flagHtml', 'flagHtmlFor', 'boardAskBanner', 'knockedBanner', 'earnedLine', 'slipHtml', 'summaryHtml', 'quitTerms', 'inputBadgeLabel', 'resultHtml']);
  const source = names.map(n => n === 'match' ? 'export let match = null;'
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
