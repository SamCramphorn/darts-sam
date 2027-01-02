// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHAT_MAX_CHARS,
  CHAT_MAX_MESSAGES,
  DART_SNAP_MAX_BYTES,
  DART_SNAP_SLOTS,
  ONLINE_VISIT_HOLD_MS,
  ONLINE_WIZARD_STEPS,
  PRESENCE_ORDER,
  REACTION_PILLS,
  applyPresenceUpdate,
  applyVisitSnap,
  canOnlineUndo,
  canRequestCorrection,
  cleanChatText,
  cleanRoomOpts,
  fixtureOf,
  createOnlineClient,
  emptyVisitSnaps,
  focusCropUrlFor,
  formatCode,
  groupSeatsByBoard,
  hasCameraSeat,
  nextOnlineWizardStep,
  normalizeCode,
  onlineOptionsForGame,
  parseOnlineHash,
  presenceLabel,
  qrMatrix,
  qrSvg,
  resolveOnlineHubTab,
  resolveOnlineWizardStep,
  roomToMatch,
  sanitizeEv,
  shouldShowChat,
  shouldShowDartCams,
  shouldShowReactions,
  shouldShowRtc,
  snapUrlFor,
  sortFriendsByPresence,
  syncOnlineGameOpts,
} from '../web/online.js';
import { DEFAULT_ICE_SERVERS, createRtcManager } from '../web/rtc.js';
import { compute, gameById } from '../web/engine.js';
import { GAMES } from '../web/games/index.js';
import { createSync } from '../web/sync.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseSvgModules(svg) {
  const vb = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
  assert.ok(vb, 'SVG has viewBox');
  assert.equal(vb[1], vb[2], 'QR viewBox is square');
  const N = Number(vb[1]);
  const d = svg.match(/<path d="([^"]*)" fill="#111111"/)?.[1];
  assert.ok(d && d.length > 0, 'SVG has #111111 module path');
  const dark = new Set();
  for (const m of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    dark.add(`${m[1]},${m[2]}`);
  }
  return { N, dark };
}

function assertFinderAt(dark, left, top) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const expect = dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
      const got = dark.has(`${left + dc},${top + dr}`);
      assert.equal(got, expect, `finder pixel (${left + dc},${top + dr}) expected ${expect}`);
    }
  }
}

test('qrSvg: generates valid high-contrast SVG with 4-module quiet zone and all 3 finder patterns', () => {
  const urls = [
    'http://localhost:8010/#/online/join/ABC123',
    'https://app.dartssam.co.uk/#/online/join/ABCDEF',
  ];
  for (const url of urls) {
    const svg = qrSvg(url, { label: 'Invite "A&B" <1>' });
    assert.ok(svg.startsWith('<svg '), 'starts with <svg>');
    assert.ok(svg.includes('fill="#ffffff"'), 'light quiet zone');
    assert.ok(svg.includes('fill="#111111"'), 'dark modules');
    assert.ok(svg.includes('aria-label="Invite &quot;A&amp;B&quot; &lt;1&gt;"'), 'escapes aria-label');
    assert.equal(svg, qrSvg(url, { label: 'Invite "A&B" <1>' }), 'deterministic output');

    const { N, dark } = parseSvgModules(svg);
    const { size } = qrMatrix(url);
    assert.equal(N, size + 8, '4-module quiet zone on each side');

    // Quiet zone border must have zero dark modules.
    for (let i = 0; i < N; i++) {
      for (let q = 0; q < 4; q++) {
        assert.equal(dark.has(`${i},${q}`), false);
        assert.equal(dark.has(`${i},${N - 1 - q}`), false);
        assert.equal(dark.has(`${q},${i}`), false);
        assert.equal(dark.has(`${N - 1 - q},${i}`), false);
      }
    }

    // All three 7x7 finder patterns at (4,4), (N-11,4), (4,N-11).
    assertFinderAt(dark, 4, 4);
    assertFinderAt(dark, N - 11, 4);
    assertFinderAt(dark, 4, N - 11);
  }

  // Supports up to 152 bytes (Version 8-M) and rejects >152 bytes.
  const v8 = qrMatrix('x'.repeat(140));
  assert.equal(v8.version, 8);
  assert.equal(v8.size, 49);
  assert.throws(() => qrMatrix('x'.repeat(153)), RangeError);
});

test('normalizeCode, formatCode, and parseOnlineHash handle 3-segment #/online routes', () => {
  assert.equal(normalizeCode('abc-123'), 'ABC123');
  assert.equal(normalizeCode('  a1b 2c3 '), 'A1B2C3');
  assert.equal(normalizeCode('abc12'), null);
  assert.equal(normalizeCode('abc1234'), null);
  assert.equal(normalizeCode('abc!23'), null);
  assert.equal(formatCode('ABC123'), 'ABC-123');
  assert.equal(formatCode('abc-123'), 'ABC-123');

  assert.equal(parseOnlineHash(['stats']), null);
  assert.deepEqual(parseOnlineHash(['online']), { screen: 'online' });
  assert.deepEqual(parseOnlineHash(['online', 'join', 'abc123']), { screen: 'online', joinCode: 'ABC123' });
  assert.deepEqual(parseOnlineHash(['online', 'join', 'bad']), { screen: 'online', invalidCode: true });
  assert.deepEqual(parseOnlineHash(['online', 'room', 'deadbeef01234567']), { screen: 'online', roomId: 'deadbeef01234567' });
  assert.deepEqual(parseOnlineHash(['online', 'unknown', 'foo']), { screen: 'online' });
});

test('roomToMatch maps 2P X01 room to engine.js match and sanitizeEv strips UI-only keys', () => {
  const room = {
    id: 'room-1',
    code: 'ABC123',
    hostId: 'acc-a',
    gameId: 'x01',
    opts: { start: 301, legs: 2, out: 'double' },
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    seq: 1,
    createdAt: 1700000000000,
    seats: [
      { seat: 0, controllerAccountId: 'acc-a', displayName: 'Alice', inputMode: 'multi-cam', ready: true, connected: true },
      { seat: 1, controllerAccountId: 'acc-b', displayName: 'Bob', inputMode: 'phone-beta', ready: true, connected: true },
    ],
    log: [{ t: 'dart', seg: 20, mult: 3, src: 'tap' }],
  };
  const m = roomToMatch(room, 'acc-a');
  assert.equal(m.id, 'room-1');
  assert.equal(m.gameId, 'x01');
  assert.deepEqual(m.players, ['Alice', 'Bob']);
  assert.equal(m.online.roomId, 'room-1');
  assert.equal(m.online.myAccountId, 'acc-a');
  assert.equal(m.online.seq, 1);

  const s = compute(m);
  assert.deepEqual(s.score, [241, 301]);
  assert.equal(s.current, 0);

  assert.deepEqual(
    sanitizeEv({ t: 'dart', seg: 20, mult: 3, x: 1.5, y: -2.5, ts: 12345, src: 'tap', _remote: true, extra: 'drop' }),
    { t: 'dart', seg: 20, mult: 3, x: 1.5, y: -2.5, ts: 12345, src: 'tap' },
  );
  assert.deepEqual(sanitizeEv({ t: 'next', force: true, _remote: true }), { t: 'next', force: true });
  assert.deepEqual(sanitizeEv({ t: 'bust', _remote: true }), { t: 'bust' });
  assert.deepEqual(sanitizeEv({ t: 'visit', total: 100, darts: 3, _remote: true }), { t: 'visit', total: 100, darts: 3 });
});

test('createOnlineClient lifecycle, inFlight recovery, sequence-gap resync, and host abandonment', async () => {
  const apiCalls = [];
  const wsSent = [];
  let wsOpen = true;
  const roomEvents = [];
  const appliedEvents = [];
  const errors = [];

  const baseRoom = {
    id: 'r1',
    code: 'XYZ789',
    hostId: 'acc-1',
    gameId: 'x01',
    opts: { start: 501, legs: 1, out: 'double' },
    status: 'lobby',
    turnSeat: 0,
    winnerSeat: null,
    seq: 0,
    seats: [{ seat: 0, controllerAccountId: 'acc-1', displayName: 'Alice', inputMode: 'manual', ready: false, connected: true }],
    log: [],
  };

  const client = createOnlineClient({
    api: async (path, method, body) => {
      apiCalls.push({ path, method, body });
      if (path === '/rooms' && method === 'POST') return { id: 'r1', code: 'XYZ789', room: { ...baseRoom } };
      if (path === '/rooms/join' && method === 'POST') return { room: { ...baseRoom, seats: [...baseRoom.seats, { seat: 1, controllerAccountId: 'acc-2', displayName: 'Bob', inputMode: 'manual', ready: false, connected: true }] } };
      if (path === '/rooms/r1/start' && method === 'POST') return { room: { ...baseRoom, status: 'playing' } };
      if (path === '/rooms/r1/leave' && method === 'POST') return { ok: true, room: { ...baseRoom, status: 'abandoned' } };
      if (path === '/rooms/r1' && method === 'GET') return { room: { ...baseRoom, status: 'playing', seq: 3 } };
      throw new Error(`unexpected ${method} ${path}`);
    },
    wsSend: msg => {
      if (!wsOpen) return false;
      wsSent.push(msg);
      return true;
    },
    getAccountId: () => 'acc-1',
    onRoom: (r, meta) => roomEvents.push({ r, meta }),
    onEvent: msg => appliedEvents.push(msg),
    onError: err => errors.push(err),
  });

  await client.createRoom({ opts: { start: 501, legs: 1, out: 'double' }, displayName: 'Alice', inputMode: 'manual' });
  assert.equal(apiCalls[0].path, '/rooms');
  assert.equal(wsSent[0].type, 'room.sub');
  assert.equal(client.room.id, 'r1');

  await client.startRoom();
  assert.equal(client.room.status, 'playing');

  // Reconnect auto-subscribes.
  wsSent.length = 0;
  client.onWsOpen();
  assert.equal(wsSent[0].type, 'room.sub');
  assert.equal(wsSent[0].roomId, 'r1');

  // sendAct when WS is closed returns false and never leaves inFlight stuck.
  wsOpen = false;
  assert.equal(client.sendAct({ baseSeq: 0, ev: { t: 'dart', seg: 20, mult: 3 } }), false);
  assert.equal(client.inFlight, false);

  // sendAct when WS is open sets inFlight and blocks concurrent sends until response.
  wsOpen = true;
  assert.equal(client.sendAct({ baseSeq: 0, ev: { t: 'dart', seg: 20, mult: 3, _remote: true } }), true);
  assert.equal(client.inFlight, true);
  assert.equal(client.sendAct({ baseSeq: 0, ev: { t: 'dart', seg: 20, mult: 1 } }), false);
  assert.equal('_remote' in wsSent.at(-1).ev, false);

  // onWsClose clears inFlight so thrower never deadlocks.
  client.onWsClose();
  assert.equal(client.inFlight, false);

  // Normal room.ev advances seq and clears inFlight.
  assert.equal(client.sendAct({ baseSeq: 0, ev: { t: 'dart', seg: 20, mult: 3 } }), true);
  client.onWsMessage({ type: 'room.ev', roomId: 'r1', seq: 1, ev: { t: 'dart', seg: 20, mult: 3 }, turnSeat: 0, status: 'playing', winnerSeat: null });
  assert.equal(client.inFlight, false);
  assert.equal(client.room.seq, 1);
  assert.equal(appliedEvents.length, 1);

  // Duplicate seq <= room.seq is ignored.
  client.onWsMessage({ type: 'room.ev', roomId: 'r1', seq: 1, ev: { t: 'dart', seg: 20, mult: 3 }, turnSeat: 0, status: 'playing', winnerSeat: null });
  assert.equal(appliedEvents.length, 1);

  // Sequence gap seq > room.seq + 1 triggers room.sub resync instead of applying out-of-order.
  wsSent.length = 0;
  client.onWsMessage({ type: 'room.ev', roomId: 'r1', seq: 3, ev: { t: 'dart', seg: 20, mult: 3 }, turnSeat: 1, status: 'playing', winnerSeat: null });
  assert.equal(appliedEvents.length, 1);
  assert.equal(wsSent[0].type, 'room.sub');
  assert.equal(wsSent[0].sinceSeq, 1);

  // room.err clears inFlight and notifies.
  assert.equal(client.sendAct({ baseSeq: 1, ev: { t: 'dart', seg: 20, mult: 1 } }), true);
  client.onWsMessage({ type: 'room.err', roomId: 'r1', code: 'not_your_turn', detail: 'It is not your turn.' });
  assert.equal(client.inFlight, false);
  assert.equal(errors.length, 1);

  // room.resync clears inFlight and updates room.
  assert.equal(client.sendAct({ baseSeq: 1, ev: { t: 'dart', seg: 20, mult: 1 } }), true);
  client.onWsMessage({ type: 'room.resync', room: { ...baseRoom, status: 'playing', seq: 2 } });
  assert.equal(client.inFlight, false);
  assert.equal(client.room.seq, 2);

  // Host abandonment clears active room and sets notice.
  client.onWsMessage({ type: 'room.state', room: { ...baseRoom, status: 'abandoned', code: null } });
  assert.equal(client.room, null);
  assert.equal(client.notice, 'This room has closed.');
  assert.equal(roomEvents.at(-1).meta.abandoned, true);

  // Join & leave work cleanly.
  await client.joinRoom({ code: 'xyz-789', displayName: 'Bob', inputMode: 'manual' });
  assert.equal(client.room.seats.length, 2);
  await client.leaveRoom();
  assert.equal(client.room, null);
});

test('deterministic 2-client X01 leg replay produces identical state and clean turn handoffs', () => {
  const initialRoom = {
    id: 'x01-leg',
    code: 'LEG101',
    hostId: 'p0',
    gameId: 'x01',
    opts: { start: 101, legs: 1, sets: 1, in: 'straight', out: 'double', maxDarts: 0 },
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    seq: 0,
    seats: [
      { seat: 0, controllerAccountId: 'p0', displayName: 'Alice', inputMode: 'multi-cam', ready: true, connected: true },
      { seat: 1, controllerAccountId: 'p1', displayName: 'Bob', inputMode: 'manual', ready: true, connected: true },
    ],
    log: [],
  };

  const matchA = roomToMatch(initialRoom, 'p0');
  const matchB = roomToMatch(initialRoom, 'p1');

  // Seat 0 throws 20, 20, 20 (60 -> leaves 41, turn passes to Seat 1).
  // Seat 1 throws T20, 1, D20 (60 + 1 + 40 = 101 -> Seat 1 checks out and wins!).
  const sequence = [
    { seat: 0, ev: { t: 'dart', seg: 20, mult: 1 } },
    { seat: 0, ev: { t: 'dart', seg: 20, mult: 1 } },
    { seat: 0, ev: { t: 'dart', seg: 20, mult: 1 } },
    { seat: 1, ev: { t: 'dart', seg: 20, mult: 3 } },
    { seat: 1, ev: { t: 'dart', seg: 1, mult: 1 } },
    { seat: 1, ev: { t: 'dart', seg: 20, mult: 2 } },
  ];

  for (const step of sequence) {
    const beforeA = compute(matchA);
    const beforeB = compute(matchB);
    assert.equal(beforeA.current, step.seat);
    assert.equal(beforeB.current, step.seat);

    const clean = sanitizeEv(step.ev);
    matchA.log.push({ ...clean });
    matchB.log.push({ ...clean });

    const afterA = compute(matchA);
    const afterB = compute(matchB);
    assert.deepEqual(afterA.score, afterB.score);
    assert.equal(afterA.current, afterB.current);
    assert.equal(afterA.winner, afterB.winner);
    assert.equal(afterA.throws.length, afterB.throws.length);
  }

  const finalA = compute(matchA);
  const finalB = compute(matchB);
  assert.deepEqual(finalA.score, [41, 0]);
  assert.equal(finalA.winner, 1);
  assert.deepEqual(finalB.score, [41, 0]);
  assert.equal(finalB.winner, 1);
  assert.equal(finalA.throws.length, 6);
});

test('service worker FILES manifest includes online.js and screens/online.js', () => {
  const sw = readFileSync(join(ROOT, 'web/sw.js'), 'utf8');
  assert.ok(sw.includes("'online.js'"), 'sw.js lists online.js');
  assert.ok(sw.includes("'screens/online.js'"), 'sw.js lists screens/online.js');
});

test("a room's options are cleaned: no text of the host's reaches the page", () => {
  const html = '<img src=x onerror=alert(1)>';
  for (const game of GAMES) {
    for (const bad of [html, { toString: 1 }, [html], 1e9, -5, NaN]) {
      const opts = Object.fromEntries((game.options ?? []).map(o => [o.key, bad]));
      const room = { id: 'r', gameId: game.id, seats: [{ displayName: 'Ann' }, { displayName: 'Bob' }], log: [], created: 1,
        opts: { ...opts, seed: bad, first: bad, shotTimer: bad, rules: bad, playLimit: bad, quickBout: bad, teams: bad, tournament: { id: 1 }, career: { proCountry: html } } };
      const m = roomToMatch(room);
      assert.ok(!JSON.stringify(m.opts).includes('<'), `${game.id}: ${JSON.stringify(m.opts)}`);
      assert.deepEqual(['teams', 'tournament', 'career'].filter(k => k in m.opts), [], game.id);
      for (const o of game.options ?? []) {
        const v = m.opts[o.key];
        assert.ok(o.choices ? o.choices.some(c => c[0] === v) : v >= o.min && v <= o.max, `${game.id} ${o.key}: ${v}`);
      }
      compute(m);
    }
    // what the app's own setup sends comes through untouched
    const { opts: sent } = syncOnlineGameOpts(game.id, {}, { arcadeOn: true });
    const kept = cleanRoomOpts(game.id, { ...sent, seed: 7, first: 'bull' });
    assert.deepEqual([kept.seed, kept.first, kept.shotTimer], [7, 'bull', 0]);
    for (const o of game.options ?? []) assert.equal(kept[o.key], sent[o.key] ?? undefined, `${game.id} ${o.key}`);
  }
  assert.equal(cleanRoomOpts('x01', { start: 301, legs: 5, maxDarts: 45 }).maxDarts, 45);
  assert.deepEqual(cleanRoomOpts('x01', null), {});
});

test("a tournament's match keeps the way back to it, and nothing else the room says of it", () => {
  const room = fixture => ({ id: 'r', gameId: 'x01', seats: [{ displayName: 'Ann' }, { displayName: 'Bob' }], log: [], created: 1, opts: { start: 301, fixture } });
  const mark = { kind: 'tournament', ref: 'cup_1-a', slot: 2 };
  assert.deepEqual(roomToMatch(room({ ...mark, round: 0, rounds: 2, note: '<b>x</b>' })).opts.fixture, mark);
  for (const bad of [undefined, null, 'cup', { ...mark, kind: 'other' }, { ...mark, ref: '"><img src=x>' }, { ...mark, ref: 7 }, { ...mark, slot: '2' }]) {
    assert.ok(!('fixture' in roomToMatch(room(bad)).opts), JSON.stringify(bad));
  }
});

test('Zombie Siege is not offered for online play, even with the arcade switched on', () => {
  const src = readFileSync(join(ROOT, 'web/screens/online.js'), 'utf8');
  assert.doesNotMatch(src, /arcadeEnabled|g\.kind === 'arcade'/);
  assert.match(src, /arcadeOn: false/);
});

test('roomToMatch prefers room.created timestamp over createdAt', () => {
  const m = roomToMatch({ id: 'r-ts', gameId: 'x01', created: 1712345678901, createdAt: 1700000000000, seats: [], log: [] });
  assert.equal(m.started, 1712345678901);
});

test('createOnlineClient opId retry on reconnect, pendingAct clearing, sendConfirm, and room.dispute', async () => {
  const wsSent = [];
  const roomEvents = [];
  const baseRoom = {
    id: 'r2',
    code: 'ABC123',
    hostId: 'acc-1',
    gameId: 'x01',
    opts: { start: 501, legs: 1, out: 'double' },
    status: 'playing',
    turnSeat: 0,
    winnerSeat: null,
    seq: 2,
    seats: [
      { seat: 0, controllerAccountId: 'acc-1', displayName: 'Alice', inputMode: 'manual', ready: true, connected: true },
      { seat: 1, controllerAccountId: 'acc-2', displayName: 'Bob', inputMode: 'manual', ready: true, connected: true },
    ],
    log: [{ t: 'dart', seg: 20, mult: 1 }, { t: 'dart', seg: 20, mult: 1 }],
  };
  const client = createOnlineClient({
    api: async () => ({ room: { ...baseRoom } }),
    wsSend: msg => { wsSent.push(msg); return true; },
    getAccountId: () => 'acc-1',
    onRoom: (r, meta) => roomEvents.push({ r, meta }),
  });

  await client.loadRoom('r2');
  wsSent.length = 0;

  // sendAct attaches opId and saves pendingAct
  assert.equal(client.sendAct({ baseSeq: 2, ev: { t: 'dart', seg: 20, mult: 3 }, turnEnd: true, nextSeat: 1 }), true);
  const firstOpId = wsSent[0].opId;
  assert.equal(typeof firstOpId, 'string');
  assert.ok(firstOpId.length > 0 && firstOpId.length <= 64);
  assert.equal(client.pendingAct.opId, firstOpId);

  // WS drops before ack -> inFlight clears, pendingAct stays
  client.onWsClose();
  assert.equal(client.inFlight, false);
  assert.equal(client.pendingAct.opId, firstOpId);

  // Reconnect -> room.state arrives with same seq === baseSeq -> auto-retries with identical opId
  wsSent.length = 0;
  client.onWsOpen();
  assert.equal(wsSent[0].type, 'room.sub');
  client.onWsMessage({ type: 'room.state', room: { ...baseRoom, seq: 2 } });
  assert.equal(wsSent.length, 2);
  assert.equal(wsSent[1].type, 'room.act');
  assert.equal(wsSent[1].opId, firstOpId);
  assert.equal(client.inFlight, true);

  // room.ev with seq > baseSeq clears pendingAct
  client.onWsMessage({ type: 'room.ev', roomId: 'r2', seq: 3, ev: { t: 'dart', seg: 20, mult: 3 }, turnSeat: 1, status: 'playing', winnerSeat: null });
  assert.equal(client.pendingAct, null);
  assert.equal(client.inFlight, false);

  // If pendingAct was already applied on server, room.state with seq > baseSeq clears pendingAct without retrying
  wsSent.length = 0;
  assert.equal(client.sendAct({ baseSeq: 3, ev: { t: 'dart', seg: 19, mult: 1 } }), true);
  wsSent.length = 0;
  client.onWsClose();
  client.onWsMessage({ type: 'room.state', room: { ...baseRoom, seq: 4 } });
  assert.equal(client.pendingAct, null);
  assert.equal(wsSent.length, 0);

  // sendConfirm sends room.confirm payload
  assert.equal(client.sendConfirm({ seq: 4, winnerSeat: 0 }), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.confirm', roomId: 'r2', seq: 4, winnerSeat: 0 });

  // room.dispute marks room disputed and clears winnerSeat
  client.onWsMessage({ type: 'room.dispute', roomId: 'r2', seq: 4 });
  assert.equal(client.room.status, 'disputed');
  assert.equal(client.room.winnerSeat, null);
  assert.equal(roomEvents.at(-1).meta.kind, 'dispute');
});

test('a match against somebody who was found is filed with their name, and they are never one of the player\'s own players', async () => {
  const kept = new Map(), matches = new Map(), acked = [], settings = {}, asked = [];
  const store = { get: (k, d) => (kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d), set: (k, v) => kept.set(k, JSON.stringify(v)) };
  const people = [{ id: 1, name: 'Sam' }, { id: 2, name: 'Bob' }];  // me, and my brother
  let rooms = [], down = false;
  const api = async (path, method = 'GET', body) => {
    if (method !== 'GET') asked.push(`${method} ${path}`);
    if (path === '/me') return { hosted: true, account: { id: 'me', nickname: 'Sam' } };
    if (path === '/players' && method === 'GET') return people.filter(p => !p.gone).map(({ id, name }) => ({ id, name }));
    if (path === '/players') {  // (server/db.py: a name that was removed is brought back, history and all)
      const was = people.find(p => p.name === body.name);
      if (was && !was.gone) throw Object.assign(new Error('taken'), { status: 400 });
      if (was) was.gone = false; else people.push({ id: people.length + 1, name: body.name });
      return was ?? people.at(-1);
    }
    if (method === 'DELETE') { people.find(p => p.id === +path.split('/')[2]).gone = true; return { ok: true }; }
    if (path === '/settings') return { ...settings };
    if (path.startsWith('/settings/')) { settings[path.split('/')[2]] = body.value; return { ok: true }; }
    if (path === '/rooms/pending') return { rooms: rooms.filter(r => !acked.includes(r.id)) };
    if (path.startsWith('/matches/')) { if (down) throw new Error('offline'); matches.set(path.split('/')[2], body); return { ok: true }; }
    if (path.endsWith('/ack')) { acked.push(path.split('/')[2]); return { ok: true }; }
    return [];
  };
  const room = (id, found, ...seats) => ({
    id, gameId: 'x01', status: 'finished', opts: { start: 40, ...(found && { fixture: { kind: 'random', ref: '0123456789abcdef', slot: 0 } }) }, seq: 1, created: 1, winnerSeat: 0,
    log: [{ t: 'dart', seg: 20, mult: 2, ts: 2 }], seats: seats.map(([controllerAccountId, displayName], seat) => ({ seat, controllerAccountId, displayName, isGuest: false })),
  });
  const data = createSync({ store, api });
  const file = async (...r) => { rooms = r; await data.sync(true); return r.map(x => matches.get(x.id)?.players.map(id => people.find(p => p.id === id).name)); };
  const mine = () => store.get('players', []).map(p => p.name).sort();
  assert.deepEqual(await file(room('r1', true, ['me', 'Sam'], ['x1', 'xX_Rob_Xx'])), [['Sam', 'xX_Rob_Xx']]);
  assert.deepEqual([mine(), store.get('ops', []), settings.onlinePlayers], [['Bob', 'Sam'], [], undefined]);
  assert.ok(asked.indexOf('DELETE /players/3') < asked.indexOf('PUT /matches/r1'), 'not for a moment, on any device');
  // a namesake of my brother's, and the first one again: the same player, still not in the list
  assert.deepEqual(await file(room('r2', true, ['x2', 'Bob'], ['me', 'Sam']), room('r3', true, ['me', 'Sam'], ['x1', 'xX_Rob_Xx'])), [['Bob 2', 'Sam'], ['Sam', 'xX_Rob_Xx']]);
  assert.deepEqual([mine(), people.length], [['Bob', 'Sam'], 4]);
  // the line goes before the game is filed: the next time it is, and they are not in the list then either
  down = true;
  assert.deepEqual(await file(room('r4', true, ['me', 'Sam'], ['x4', 'Pim'])), [undefined]);
  down = false;
  assert.deepEqual(await file(room('r4', true, ['me', 'Sam'], ['x4', 'Pim'])), [['Sam', 'Pim']]);
  assert.deepEqual(mine(), ['Bob', 'Sam']);
  // a friend's room is as ever, also with somebody who was a stranger once
  assert.deepEqual(await file(room('r5', false, ['me', 'Sam'], ['x4', 'Pim'])), [['Sam', 'Pim']]);
  assert.deepEqual([mine(), settings.onlinePlayers], [['Bob', 'Pim', 'Sam'], { x4: 5 }]);
  assert.deepEqual(await file(room('r6', true, ['x4', 'Pim'], ['me', 'Sam'])), [['Pim', 'Sam']], 'found for each other later: still a friend');
  assert.deepEqual(mine(), ['Bob', 'Pim', 'Sam']);
  // somebody who has no players yet, not even themselves
  people.splice(0);
  assert.deepEqual(await file(room('r7', true, ['x7', 'Kit'], ['me', 'Sam'])), [['Kit', 'Sam']]);
  assert.deepEqual(mine(), ['Sam']);
});

test('an online game is filed by account: same names, a new name, and a namesake at home', async () => {
  const kept = new Map(), matches = new Map(), acked = [], settings = {};
  const store = { get: (k, d) => (kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d), set: (k, v) => kept.set(k, JSON.stringify(v)) };
  const people = [{ id: 1, name: 'Sam' }, { id: 2, name: 'Bob' }];  // me, and my brother
  let me = { id: 'me', nickname: 'Sam' }, rooms = [];
  const api = async (path, method = 'GET', body) => {
    if (path === '/me') return { hosted: true, account: me };
    if (path === '/players' && method === 'GET') return [...people];
    if (path === '/players') { people.push({ id: people.length + 1, name: body.name }); return people.at(-1); }
    if (path === '/settings') return { ...settings };
    if (path.startsWith('/settings/')) { settings[path.split('/')[2]] = body.value; return { ok: true }; }
    if (path === '/rooms/pending') return { rooms: rooms.filter(r => !acked.includes(r.id)) };
    if (path.startsWith('/matches/')) { matches.set(path.split('/')[2], body); return { ok: true }; }
    if (path.endsWith('/ack')) { acked.push(path.split('/')[2]); return { ok: true }; }
    return [];
  };
  const room = (id, ...seats) => ({
    id, gameId: 'x01', status: 'finished', opts: { start: 40 }, seq: 1, created: 1, winnerSeat: 0, log: [{ t: 'dart', seg: 20, mult: 2, ts: 2 }],
    seats: seats.map(([controllerAccountId, displayName, isGuest = false], seat) => ({ seat, controllerAccountId, displayName, isGuest })),
  });
  const data = createSync({ store, api });
  const file = async (...r) => { rooms = r; assert.equal(await data.sync(true), true); return r.map(x => matches.get(x.id).players); };
  // the host is another Sam: my own player is in my seat, the second
  assert.deepEqual(await file(room('r1', ['sam2', 'Sam'], ['me', 'Sam'])), [[3, 1]]);
  // a Bob met online is not my brother, and keeps his player when met again, whatever he is called then
  assert.deepEqual(await file(room('r2', ['me', 'Sam'], ['bob', 'Bob']), room('r3', ['bob', 'Bobby'], ['me', 'Sam'])), [[1, 4], [4, 1]]);
  // my brother beside me at my own board is himself
  assert.deepEqual(await file(room('r4', ['me', 'Sam'], ['me', 'Bob', true])), [[1, 2]]);
  // renamed since the app was opened: the room still has the old name
  people[0].name = 'Sammy'; me = { id: 'me', nickname: 'Sammy' };
  assert.deepEqual(await file(room('r5', ['me', 'Sam'], ['bob', 'Bob'])), [[1, 4]]);
  assert.deepEqual(settings.onlinePlayers, { sam2: 3, bob: 4 });
});

test('createSync pullOnlinePending hydrates players first, persists finished match, acks, refreshes recent, and handles 404', async () => {
  const kept = new Map();
  const store = {
    get: (k, d) => (kept.has(k) ? JSON.parse(kept.get(k)) ?? d : d),
    set: (k, v) => kept.set(k, JSON.stringify(v)),
  };
  const calls = [];
  const srvPlayers = [{ id: 1, name: 'Ann' }];
  const srvMatches = new Map();
  const acked = [];
  let nextPid = 2;
  const pendingRooms = [
    {
      id: 'room-fin-1',
      gameId: 'x01',
      status: 'finished',
      opts: { start: 101, legs: 1, sets: 1, in: 'straight', out: 'double' },
      seq: 3,
      created: 1710000000000,
      winnerSeat: 0,
      seats: [
        { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', inputMode: 'manual', isGuest: false },
        { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', inputMode: 'phone-beta', isGuest: false },
      ],
      log: [
        { t: 'dart', seg: 20, mult: 3, ts: 1710000001000 },
        { t: 'dart', seg: 1, mult: 1, ts: 1710000002000 },
        { t: 'dart', seg: 20, mult: 2, ts: 1710000003000 },
      ],
    },
    {
      id: 'room-empty-2',
      gameId: 'x01',
      status: 'abandoned',
      opts: { start: 501 },
      seq: 0,
      created: 1710000000000,
      seats: [],
      log: [],
    },
    {
      id: 'room-disp-3',
      gameId: 'x01',
      status: 'disputed',
      opts: { start: 501 },
      seq: 1,
      created: 1710000000000,
      seats: [],
      log: [{ t: 'dart', seg: 20, mult: 1 }],
    },
  ];

  const api = async (path, method = 'GET', body) => {
    calls.push(`${method} ${path}`);
    if (path === '/players' && method === 'GET') return [...srvPlayers];
    if (path === '/players' && method === 'POST') {
      const p = { id: nextPid++, name: body.name };
      srvPlayers.push(p);
      return p;
    }
    if (path === '/settings') return {};
    if (path === '/darts' || path === '/boards' || path === '/tournaments') return [];
    if (path === '/matches?limit=8') {
      return [...srvMatches.entries()].map(([id, m]) => ({ id, game: m.game_name, when: m.started, players: m.players, winner: 'Ann' }));
    }
    if (path === '/rooms/pending') return { rooms: pendingRooms.filter(r => !acked.includes(r.id)) };
    if (path.startsWith('/matches/') && method === 'PUT') {
      const id = path.split('/')[2];
      srvMatches.set(id, body);
      return { ok: true };
    }
    if (path.startsWith('/rooms/') && path.endsWith('/ack') && method === 'POST') {
      acked.push(path.split('/')[2]);
      return { ok: true };
    }
    throw Object.assign(new Error('Not Found'), { status: 404 });
  };

  const data = createSync({ store, api });
  assert.equal(await data.sync(true), true);

  // Ordering: /players hydrated before /rooms/pending; Bob created; match PUT before ack; recent refreshed after
  const idxPlayers = calls.indexOf('GET /players');
  const idxPending = calls.indexOf('GET /rooms/pending');
  const idxPostPlayer = calls.indexOf('POST /players');
  const idxPutMatch = calls.indexOf('PUT /matches/room-fin-1');
  const idxAckFin = calls.indexOf('POST /rooms/room-fin-1/ack');
  const lastRecent = calls.lastIndexOf('GET /matches?limit=8');
  assert.ok(idxPlayers >= 0 && idxPlayers < idxPending, 'pull() hydrates players before /rooms/pending');
  assert.ok(idxPending < idxPostPlayer && idxPostPlayer < idxPutMatch && idxPutMatch < idxAckFin);
  assert.ok(idxAckFin < lastRecent, 'refreshes recent after persisting online matches');

  // Finished room persisted with Ann=1, Bob=2 and online metadata; empty & disputed acked without persisting
  assert.equal(srvMatches.size, 1);
  const saved = srvMatches.get('room-fin-1');
  assert.deepEqual(saved.players, [1, 2]);
  assert.equal(saved.opts.onlineRoomId, 'room-fin-1');
  assert.equal(saved.opts.onlineSeats.length, 2);
  assert.deepEqual(acked, ['room-fin-1', 'room-empty-2', 'room-disp-3']);
  assert.equal(store.get('recent', []).some(m => m.id === 'room-fin-1'), true);

  // Home server 404 on /rooms/pending is ignored gracefully
  const homeData = createSync({
    store,
    api: async (path) => {
      if (path === '/players') return [];
      if (path === '/settings') return {};
      if (path === '/matches?limit=8' || path === '/darts' || path === '/boards' || path === '/tournaments') return [];
      throw Object.assign(new Error('Not Found'), { status: 404 });
    },
  });
  assert.equal(await homeData.sync(true), true);
});

test('roomToMatch preserves ONL-04 fields and pure helpers govern undo, correction, and reactions', () => {
  assert.equal(ONLINE_VISIT_HOLD_MS, 5000);
  assert.deepEqual(REACTION_PILLS.map(p => p.code), ['nice', '180', 'unlucky', 'gg']);

  const room = {
    id: 'r-onl04',
    gameId: 'x01',
    status: 'playing',
    turnSeat: 0,
    seq: 2,
    holdUntil: Date.now() + 4000,
    visitStart: 0,
    prevVisit: { seat: 1, start: 0, end: 0 },
    pendingCorrection: { reqId: 'q1', fromSeat: 1, index: 0, ev: { t: 'dart', seg: 20, mult: 3 }, oldEv: { t: 'dart', seg: 20, mult: 1 }, expiresAt: Date.now() + 10000 },
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', inputMode: 'multi-cam' },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', inputMode: 'phone-beta' },
    ],
    log: [{ t: 'dart', seg: 20, mult: 1 }, { t: 'dart', seg: 20, mult: 3 }],
  };
  const m = roomToMatch(room, 'a1');
  assert.equal(m.online.holdUntil, room.holdUntil);
  assert.equal(m.online.visitStart, 0);
  assert.deepEqual(m.online.prevVisit, { seat: 1, start: 0, end: 0 });
  assert.equal(m.online.pendingCorrection.reqId, 'q1');

  // canOnlineUndo: active thrower with darts in current visit, no pending correction
  const activeRoom = { ...room, pendingCorrection: null };
  assert.equal(canOnlineUndo(activeRoom, 'a1'), true);
  assert.equal(canOnlineUndo(activeRoom, 'a2'), false);
  assert.equal(canOnlineUndo(room, 'a1'), false); // blocked by pendingCorrection
  assert.equal(canOnlineUndo({ ...activeRoom, visitStart: 2 }, 'a1'), false); // no darts in visit

  // canRequestCorrection: previous thrower after handoff and before opponent throws Dart 1
  const handedOff = {
    ...activeRoom,
    turnSeat: 1,
    holdUntil: null,
    visitStart: 2,
    prevVisit: { seat: 0, start: 0, end: 2 },
  };
  assert.equal(canRequestCorrection(handedOff, 'a1'), true);
  assert.equal(canRequestCorrection(handedOff, 'a2'), false);
  assert.equal(canRequestCorrection({ ...handedOff, holdUntil: Date.now() + 3000 }, 'a1'), false);
  // Opponent throws Dart 1 -> log.length (3) > visitStart (2) -> Dart-1 Lock!
  assert.equal(canRequestCorrection({ ...handedOff, log: [...handedOff.log, { t: 'dart', seg: 19, mult: 1 }] }, 'a1'), false);

  // shouldShowReactions: opponent's turn or post-match, suppressed in Simple mode or muted
  assert.equal(shouldShowReactions({ isOnline: true, simple: false, muted: false, isMyTurn: false, finished: false }), true);
  assert.equal(shouldShowReactions({ isOnline: true, simple: false, muted: false, isMyTurn: true, finished: false }), false);
  assert.equal(shouldShowReactions({ isOnline: true, simple: false, muted: false, isMyTurn: true, finished: true }), true);
  assert.equal(shouldShowReactions({ isOnline: true, simple: true, muted: false, isMyTurn: false, finished: false }), false);
  assert.equal(shouldShowReactions({ isOnline: true, simple: false, muted: true, isMyTurn: false, finished: false }), false);
  assert.equal(shouldShowReactions({ isOnline: false, simple: false, muted: false, isMyTurn: false, finished: false }), false);
});

test('createOnlineClient supports ONL-04 undo/edit/handoff/correction/react/input protocol', async () => {
  const wsSent = [];
  const correctReqs = [];
  const correctRes = [];
  const reacts = [];
  const baseRoom = {
    id: 'r-proto',
    gameId: 'x01',
    status: 'playing',
    turnSeat: 0,
    seq: 2,
    visitStart: 0,
    prevVisit: null,
    holdUntil: null,
    pendingCorrection: null,
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', inputMode: 'manual' },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', inputMode: 'manual' },
    ],
    log: [{ t: 'dart', seg: 20, mult: 1 }, { t: 'dart', seg: 20, mult: 1 }],
  };
  const client = createOnlineClient({
    api: async () => ({ room: { ...baseRoom } }),
    wsSend: msg => { wsSent.push(msg); return true; },
    getAccountId: () => 'a1',
    onCorrectReq: msg => correctReqs.push(msg),
    onCorrectRes: msg => correctRes.push(msg),
    onReact: msg => reacts.push(msg),
  });
  await client.loadRoom('r-proto');
  wsSent.length = 0;

  // sendUndo uses inFlight + pendingAct + opId and forwards optional index
  assert.equal(client.sendUndo({ baseSeq: 2, index: 0 }), true);
  assert.equal(client.inFlight, true);
  assert.equal(client.pendingAct.type, 'room.undo');
  assert.equal(client.pendingAct.index, 0);
  assert.equal(typeof client.pendingAct.opId, 'string');
  assert.equal(client.sendUndo({ baseSeq: 2 }), false); // blocked while inFlight
  client.onWsMessage({ type: 'room.state', room: { ...baseRoom, seq: 3, log: [baseRoom.log[1]] } });
  assert.equal(client.inFlight, false);
  assert.equal(client.pendingAct, null);

  // sendEdit uses inFlight + pendingAct + opId + holdMs
  assert.equal(client.sendEdit({ baseSeq: 3, index: 0, ev: { t: 'dart', seg: 20, mult: 3 }, turnEnd: true, nextSeat: 1, holdMs: 5000 }), true);
  assert.equal(client.inFlight, true);
  assert.equal(wsSent.at(-1).type, 'room.edit');
  assert.equal(wsSent.at(-1).holdMs, 5000);
  client.onWsMessage({ type: 'room.state', room: { ...baseRoom, seq: 4, holdUntil: Date.now() + 5000 } });
  assert.equal(client.inFlight, false);

  // sendHandoff, sendInputMode, sendReact
  assert.equal(client.sendHandoff(), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.handoff', roomId: 'r-proto' });
  assert.equal(client.sendInputMode('phone-beta'), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.input', roomId: 'r-proto', inputMode: 'phone-beta' });
  assert.equal(client.sendReact('180'), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.react', roomId: 'r-proto', code: '180' });

  // room.ev updates holdUntil, visitStart, prevVisit
  client.onWsMessage({
    type: 'room.ev', roomId: 'r-proto', seq: 5, ev: { t: 'dart', seg: 20, mult: 1 },
    turnSeat: 1, status: 'playing', winnerSeat: null, holdUntil: null, visitStart: 3,
    prevVisit: { seat: 0, start: 0, end: 3 },
  });
  assert.equal(client.room.visitStart, 3);
  assert.deepEqual(client.room.prevVisit, { seat: 0, start: 0, end: 3 });
  assert.equal(client.room.holdUntil, null);

  // sendCorrectReq / sendCorrectRes and incoming room.correct.req / res / room.react
  assert.equal(client.sendCorrectReq({ index: 0, ev: { t: 'dart', seg: 20, mult: 3 }, nextSeat: 1 }), true);
  assert.equal(wsSent.at(-1).type, 'room.correct.req');
  client.onWsMessage({
    type: 'room.correct.req', roomId: 'r-proto', reqId: 'req-9', fromSeat: 0,
    index: 0, ev: { t: 'dart', seg: 20, mult: 3 }, oldEv: { t: 'dart', seg: 20, mult: 1 }, expiresAt: 999999,
  });
  assert.equal(correctReqs.length, 1);
  assert.equal(client.room.pendingCorrection.reqId, 'req-9');

  assert.equal(client.sendCorrectRes({ reqId: 'req-9', accept: true }), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.correct.res', roomId: 'r-proto', reqId: 'req-9', accept: true });
  client.onWsMessage({ type: 'room.correct.res', roomId: 'r-proto', reqId: 'req-9', accepted: true });
  assert.equal(correctRes.length, 1);
  assert.equal(client.room.pendingCorrection, null);

  client.onWsMessage({ type: 'room.react', roomId: 'r-proto', fromSeat: 1, code: 'nice' });
  assert.equal(reacts.length, 1);
  assert.equal(reacts[0].code, 'nice');
});

test('roomToMatch backfills multi-game options and groupSeatsByBoard groups 2v2 seats in board order', () => {
  const cricketMatch = roomToMatch({
    id: 'r-crk',
    gameId: 'cricket',
    opts: {},
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
    ],
    log: [],
  }, 'a1');
  assert.equal(cricketMatch.gameId, 'cricket');
  assert.deepEqual(cricketMatch.opts, { targets: 'standard', alternate: false });
  assert.equal(compute(cricketMatch).players.length, 2);

  const killerMatch = roomToMatch({
    id: 'r-kil',
    gameId: 'killer',
    opts: { seed: 424242 },
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
    ],
    log: [],
  }, 'a1');
  assert.equal(killerMatch.opts.seed, 424242);
  assert.equal(killerMatch.opts.lives, 5);
  assert.equal(killerMatch.opts.become, 'double');
  assert.equal(killerMatch.opts.kill, 'double');
  assert.equal(killerMatch.opts.mode, 'house');
  assert.equal(compute(killerMatch).players.length, 2);

  const shanghaiMatch = roomToMatch({
    id: 'r-sha',
    gameId: 'shanghai',
    opts: {},
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
    ],
    log: [],
  }, 'a1');
  assert.equal(shanghaiMatch.opts.rounds, 7);
  assert.equal(shanghaiMatch.opts.shanghai, 'yes');
  assert.equal(compute(shanghaiMatch).players.length, 2);

  const zombiesMatch = roomToMatch({
    id: 'r-zom',
    gameId: 'zombies',
    opts: { pace: 'realtime', seed: 987654 },
    rematch: { votes: ['a1'], needed: 2, declined: false, fromSeat: 0 },
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
      { seat: 1, controllerAccountId: 'a1', displayName: 'Ann Guest', isGuest: true },
      { seat: 2, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
      { seat: 3, controllerAccountId: 'a2', displayName: 'Bob Guest', isGuest: true },
    ],
    log: [],
  }, 'a1');
  assert.equal(zombiesMatch.opts.pace, 'turn');
  assert.equal(zombiesMatch.opts.rules, 1);
  assert.equal(zombiesMatch.opts.seed, 987654);
  assert.deepEqual(zombiesMatch.online.rematch.votes, ['a1']);

  const groups = groupSeatsByBoard(zombiesMatch.online.seats);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].controllerAccountId, 'a1');
  assert.equal(groups[0].boardName, 'Ann');
  assert.deepEqual(groups[0].seats.map(s => s.displayName), ['Ann', 'Ann Guest']);
  assert.equal(groups[1].controllerAccountId, 'a2');
  assert.equal(groups[1].boardName, 'Bob');
  assert.deepEqual(groups[1].seats.map(s => s.displayName), ['Bob', 'Bob Guest']);
});

test('deterministic 2-client seeded Zombie Siege 2v2 replay matches exactly and diverges on different seed', () => {
  const seats = [
    { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
    { seat: 1, controllerAccountId: 'a1', displayName: 'Ann Guest', isGuest: true },
    { seat: 2, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
    { seat: 3, controllerAccountId: 'a2', displayName: 'Bob Guest', isGuest: true },
  ];
  const makeRoom = seed => ({
    id: 'r-z2v2',
    gameId: 'zombies',
    status: 'playing',
    opts: { diff: 'normal', mode: 'coop', goal: 'endless', pace: 'turn', rules: 1, seed },
    seats,
    log: [],
  });
  const mA = roomToMatch(makeRoom(123456789), 'a1');
  const mB = roomToMatch(makeRoom(123456789), 'a2');
  const mDiff = roomToMatch(makeRoom(987654321), 'a1');

  const script = [
    { t: 'dart', seg: 20, mult: 1 },
    { t: 'dart', seg: 25, mult: 1 },
    { t: 'dart', seg: 19, mult: 3 },
    { t: 'dart', seg: 1, mult: 1 },
    { t: 'next' },
    { t: 'dart', seg: 25, mult: 2 },
    { t: 'dart', seg: 18, mult: 2 },
    { t: 'dart', seg: 0, mult: 0 },
    { t: 'dart', seg: 5, mult: 1 },
    { t: 'dart', seg: 12, mult: 1 },
    { t: 'dart', seg: 7, mult: 1 },
  ];
  const snap = s => ({
    wave: s.wave,
    day: s.day,
    hp: s.hp,
    score: s.score,
    kills: s.kills,
    zombies: s.zombies,
    items: s.items,
    current: s.current,
  });

  for (const ev of script) {
    mA.log.push({ ...ev });
    mB.log.push({ ...ev });
    mDiff.log.push({ ...ev });
    assert.deepEqual(snap(compute(mA)), snap(compute(mB)));
  }
  assert.notDeepEqual(snap(compute(mA)), snap(compute(mDiff)));
});

test('createOnlineClient supports local seats, finished-room subscribe, and rematch handoff', async () => {
  const apiCalls = [];
  const wsSent = [];
  const roomsSeen = [];
  const rematchEvents = [];

  const finishedRoom = {
    id: 'r-fin-9',
    gameId: 'cricket',
    status: 'finished',
    seq: 12,
    turnSeat: 0,
    winnerSeat: 0,
    seats: [
      { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
      { seat: 1, controllerAccountId: 'a2', displayName: 'Bob', isGuest: false },
    ],
    log: [],
  };

  const client = createOnlineClient({
    api: async (path, method, body) => {
      apiCalls.push({ path, method, body });
      if (path === '/rooms/r-lobby/seats' && body.action === 'add_local') {
        return {
          room: {
            id: 'r-lobby',
            status: 'lobby',
            seq: 0,
            seats: [
              { seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false },
              { seat: 1, controllerAccountId: 'a1', displayName: body.displayName, isGuest: true },
            ],
          },
        };
      }
      if (path === '/rooms/r-lobby/seats' && body.action === 'remove_local') {
        return {
          room: {
            id: 'r-lobby',
            status: 'lobby',
            seq: 0,
            seats: [{ seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false }],
          },
        };
      }
      if (path === '/rooms/r-fin-9') return { room: finishedRoom };
      throw new Error(`Unexpected API call ${method} ${path}`);
    },
    wsSend: msg => { wsSent.push(msg); return true; },
    getAccountId: () => 'a1',
    onRoom: (r, meta) => roomsSeen.push({ r, meta }),
    onRematch: (msg, r) => rematchEvents.push({ msg, r }),
  });

  // Seed lobby room, then add and remove local seat
  client.onWsMessage({
    type: 'room.state',
    room: { id: 'r-lobby', status: 'lobby', seq: 0, seats: [{ seat: 0, controllerAccountId: 'a1', displayName: 'Ann', isGuest: false }] },
  });
  await client.addLocalSeat('Local Mate');
  assert.equal(apiCalls.at(-1).path, '/rooms/r-lobby/seats');
  assert.deepEqual(apiCalls.at(-1).body, { action: 'add_local', displayName: 'Local Mate' });
  assert.equal(client.room.seats.length, 2);

  await client.removeLocalSeat(1);
  assert.deepEqual(apiCalls.at(-1).body, { action: 'remove_local', seat: 1 });
  assert.equal(client.room.seats.length, 1);

  // Loading a finished room subscribes via room.sub (and onWsOpen re-subscribes)
  wsSent.length = 0;
  await client.loadRoom('r-fin-9');
  assert.deepEqual(wsSent.at(-1), { type: 'room.sub', roomId: 'r-fin-9', sinceSeq: 12 });
  wsSent.length = 0;
  client.onWsOpen();
  assert.deepEqual(wsSent.at(-1), { type: 'room.sub', roomId: 'r-fin-9', sinceSeq: 12 });

  // Send rematch vote & receive vote update + decline
  assert.equal(client.sendRematch(true), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.rematch', roomId: 'r-fin-9', accept: true });
  client.onWsMessage({
    type: 'room.rematch', roomId: 'r-fin-9', votes: ['a1'], needed: 2, declined: false, fromSeat: 0, fromAccountId: 'a1',
  });
  assert.equal(rematchEvents.length, 1);
  assert.deepEqual(client.room.rematch.votes, ['a1']);

  assert.equal(client.sendRematch(false), true);
  assert.deepEqual(wsSent.at(-1), { type: 'room.rematch', roomId: 'r-fin-9', accept: false });
  client.onWsMessage({
    type: 'room.rematch', roomId: 'r-fin-9', votes: [], needed: 2, declined: true, fromSeat: 1, fromAccountId: 'a2',
  });
  assert.equal(client.room.rematch.declined, true);

  // Seamless newRoom handoff
  const nextRoom = { ...finishedRoom, id: 'r-new-10', status: 'playing', seq: 0, winnerSeat: null };
  client.onWsMessage({ type: 'room.rematch', roomId: 'r-fin-9', newRoom: nextRoom });
  assert.equal(client.room.id, 'r-new-10');
  assert.equal(client.room.status, 'playing');
  assert.equal(roomsSeen.at(-1).meta.kind, 'rematch');
  assert.equal(roomsSeen.at(-1).meta.previousRoomId, 'r-fin-9');
});

test('SOC-01: sortFriendsByPresence, presenceLabel, and applyPresenceUpdate pure helpers', () => {
  assert.deepEqual(PRESENCE_ORDER, { in_lobby: 0, in_game: 1, online: 2, offline: 3 });
  assert.equal(presenceLabel('in_lobby'), 'In Lobby');
  assert.equal(presenceLabel('in_game'), 'In Match');
  assert.equal(presenceLabel('online'), 'Online');
  assert.equal(presenceLabel('offline'), 'Offline');
  assert.equal(presenceLabel('unknown'), 'Offline');

  const input = [
    { accountId: '1', nickname: 'Zed', presence: 'offline' },
    { accountId: '2', nickname: 'Bob', presence: 'online' },
    { accountId: '3', nickname: 'Ann', presence: 'online' },
    { accountId: '4', nickname: 'Dan', presence: 'in_game' },
    { accountId: '5', nickname: 'Cat', presence: 'in_lobby' },
    { accountId: '6', nickname: 'Amy', presence: 'in_lobby' },
    { accountId: '7', nickname: 'Ben', presence: 'offline' },
  ];
  const snapshot = input.map(x => ({ ...x }));
  const sorted = sortFriendsByPresence(input);
  assert.deepEqual(input, snapshot, 'sortFriendsByPresence does not mutate input');
  assert.deepEqual(
    sorted.map(x => `${x.nickname}:${x.presence}`),
    ['Amy:in_lobby', 'Cat:in_lobby', 'Dan:in_game', 'Ann:online', 'Bob:online', 'Ben:offline', 'Zed:offline'],
  );

  const friendsState = {
    code: 'ABCDEF',
    accepted: [
      { accountId: 'acc-bob', nickname: 'Bob', presence: 'offline' },
      { accountId: 'acc-cat', nickname: 'Cat', presence: 'online' },
    ],
    pendingIn: [],
    pendingOut: [],
    blocked: [],
  };
  const updated = applyPresenceUpdate(friendsState, { type: 'presence', accountId: 'acc-bob', state: 'in_lobby' });
  assert.notEqual(updated, friendsState, 'returns new state object');
  assert.notEqual(updated.accepted, friendsState.accepted, 'returns new accepted array');
  assert.equal(friendsState.accepted[0].presence, 'offline', 'does not mutate original friend');
  assert.equal(updated.accepted[0].presence, 'in_lobby');
  assert.equal(updated.accepted[1], friendsState.accepted[1], 'unchanged entries keep identity');

  // Unknown accountId and same-state updates are no-ops returning same reference
  assert.equal(applyPresenceUpdate(updated, { type: 'presence', accountId: 'unknown', state: 'online' }), updated);
  assert.equal(applyPresenceUpdate(updated, { type: 'presence', accountId: 'acc-bob', state: 'in_lobby' }), updated);
  assert.equal(applyPresenceUpdate(null, { type: 'presence', accountId: 'acc-bob', state: 'online' }), null);
});

test('SOC-01: createOnlineClient friend lifecycle and live presence WS updates', async () => {
  const apiCalls = [];
  const friendsEvents = [];
  const presenceEvents = [];
  let serverFriends = {
    code: 'AAA222',
    accepted: [{ accountId: 'acc-bob', nickname: 'Bob', updated: 100, presence: 'offline' }],
    pendingIn: [{ accountId: 'acc-cat', nickname: 'Cat', updated: 101 }],
    pendingOut: [],
    blocked: [],
  };

  const client = createOnlineClient({
    api: async (path, method, body) => {
      apiCalls.push({ path, method, body });
      if (path === '/friends' && method === 'GET') {
        return structuredClone(serverFriends);
      }
      if (path === '/friends/code/rotate' && method === 'POST') {
        serverFriends.code = 'BBB333';
        return { code: 'BBB333' };
      }
      if (path === '/friends/request' && method === 'POST') {
        serverFriends.pendingOut.push({ accountId: 'acc-dan', nickname: 'Dan', updated: 102 });
        return { ok: true, status: 'pending' };
      }
      if (path === '/friends/acc-cat/accept' && method === 'POST') {
        serverFriends.pendingIn = [];
        serverFriends.accepted.push({ accountId: 'acc-cat', nickname: 'Cat', updated: 103, presence: 'online' });
        return { ok: true };
      }
      if (path === '/friends/acc-dan/decline' && method === 'POST') {
        serverFriends.pendingOut = [];
        return { ok: true };
      }
      if (path === '/friends/acc-cat/block' && method === 'POST') {
        serverFriends.accepted = serverFriends.accepted.filter(f => f.accountId !== 'acc-cat');
        serverFriends.blocked.push({ accountId: 'acc-cat', nickname: 'Cat', updated: 104 });
        return { ok: true };
      }
      if (path === '/friends/acc-cat' && method === 'DELETE') {
        serverFriends.blocked = [];
        return { ok: true };
      }
      throw new Error(`unexpected ${method} ${path}`);
    },
    wsSend: () => true,
    getAccountId: () => 'acc-ann',
    onFriends: f => friendsEvents.push(f),
    onPresence: (msg, f) => presenceEvents.push({ msg, friends: f }),
  });

  await client.loadFriends();
  assert.equal(client.friends.code, 'AAA222');
  assert.equal(client.friends.accepted.length, 1);

  const rotated = await client.rotateFriendCode();
  assert.equal(rotated, 'BBB333');
  assert.equal(client.friends.code, 'BBB333');

  await assert.rejects(() => client.requestFriend('bad'), /6-character/);
  const reqRes = await client.requestFriend('ddd-444');
  assert.equal(reqRes.status, 'pending');
  assert.deepEqual(apiCalls.find(c => c.path === '/friends/request').body, { code: 'DDD444' });
  assert.equal(client.friends.pendingOut.length, 1);

  await client.acceptFriend('acc-cat');
  assert.equal(client.friends.accepted.length, 2);
  assert.equal(client.friends.pendingIn.length, 0);

  await client.declineFriend('acc-dan');
  assert.equal(client.friends.pendingOut.length, 0);

  // Live presence update via WS
  const handled = client.onWsMessage({ type: 'presence', accountId: 'acc-bob', state: 'in_game' });
  assert.equal(handled, true);
  assert.equal(presenceEvents.length, 1);
  assert.equal(client.friends.accepted.find(f => f.accountId === 'acc-bob').presence, 'in_game');

  // Room clear() keeps friends intact
  client.clear();
  assert.equal(client.friends.code, 'BBB333');
  assert.equal(client.friends.accepted.length, 2);

  await client.blockFriend('acc-cat');
  assert.equal(client.friends.blocked.length, 1);
  assert.equal(client.friends.accepted.length, 1);

  await client.removeFriend('acc-cat');
  assert.equal(client.friends.blocked.length, 0);
  assert.ok(friendsEvents.length >= 6);
});

test('ONL-09: onlineOptionsForGame filters mode-specific options accurately', () => {
  // X01: all 6 options, none locked, maxDarts.zero === 'Unlimited'
  assert.equal(syncOnlineGameOpts('sumo', { quickBout: true }).opts.quickBout, false);
  assert.equal(syncOnlineGameOpts('sumo', { boutRounds: -1 }).opts.boutRounds, 8);
  const length = onlineOptionsForGame(gameById('sumo')).find(({ opt }) => opt.key === 'boutRounds');
  assert.deepEqual(length.opt.choices.map(([n]) => n), [4, 8, 12, 0]);
  assert.ok(!onlineOptionsForGame(gameById('sumo')).some(({ opt }) => opt.key === 'quickBout'));
  assert.equal(syncOnlineGameOpts('petanque', { deadJack: true }).opts.deadJack, false);
  assert.ok(!onlineOptionsForGame(gameById('petanque')).some(({ opt }) => opt.key === 'deadJack'));
  // Snooker can't wait for a named colour online: not offered, switched off, and off in rooms already made.
  assert.ok(!onlineOptionsForGame(gameById('snooker')).some(({ opt }) => opt.key === 'callColour'));
  assert.equal(syncOnlineGameOpts('snooker', { callColour: true }).opts.callColour, false);
  const room = roomToMatch({ id: 'r', gameId: 'snooker', opts: { callColour: true }, log: [{ t: 'dart', seg: 1, mult: 1 }],
    seats: [{ displayName: 'Ann' }, { displayName: 'Ben' }] });
  assert.ok(!gameById('snooker').needsChoice(compute(room)), 'the next dart can be thrown');
  const x01 = onlineOptionsForGame(gameById('x01'), {});
  assert.deepEqual(x01.map(e => e.opt.key), ['start', 'legs', 'sets', 'in', 'out', 'maxDarts', 'equalDarts', 'bull', 'alternate']);
  assert.equal(x01.every(e => e.locked === false), true);
  assert.equal(x01.find(e => e.opt.key === 'maxDarts').opt.zero, 'Unlimited');

  // Cricket options
  assert.deepEqual(onlineOptionsForGame(gameById('cricket'), {}).map(e => e.opt.key), ['targets', 'alternate']);

  // Zero-option games return empty array
  for (const id of ['bermuda', 'free']) {
    assert.deepEqual(onlineOptionsForGame(gameById(id), {}), [], `${id} has no options`);
  }

  // Zombies: pace is locked to Turn-based; mode, diff, goal unlocked
  const zom = onlineOptionsForGame(gameById('zombies'), { pace: 'turn' });
  assert.ok(!zom.some(({ opt }) => opt.key === 'run'), 'online room seeds are server-assigned');
  assert.deepEqual(zom.map(e => e.opt.key), ['mode', 'pace', 'diff', 'goal']);
  const pace = zom.find(e => e.opt.key === 'pace');
  assert.equal(pace.locked, true);
  assert.equal(pace.lockedLabel, 'Turn-based');
  assert.equal(zom.filter(e => e.opt.key !== 'pace').every(e => e.locked === false), true);

  // Bullseye: darts mode omits target; race mode omits darts
  const bullDarts = onlineOptionsForGame(gameById('bullseye'), { mode: 'darts' });
  assert.deepEqual(bullDarts.map(e => e.opt.key), ['mode', 'darts']);
  const bullDefault = onlineOptionsForGame(gameById('bullseye'), {});
  assert.deepEqual(bullDefault.map(e => e.opt.key), ['mode', 'darts']);
  const bullRace = onlineOptionsForGame(gameById('bullseye'), { mode: 'race' });
  assert.deepEqual(bullRace.map(e => e.opt.key), ['mode', 'target']);

  // Killer & Shanghai return only their own options
  const killer = onlineOptionsForGame(gameById('killer'), {});
  assert.deepEqual(killer.map(e => e.opt.key), gameById('killer').options.map(o => o.key));
  assert.equal(killer.every(e => e.locked === false), true);
  const shanghai = onlineOptionsForGame(gameById('shanghai'), {});
  assert.deepEqual(shanghai.map(e => e.opt.key), gameById('shanghai').options.map(o => o.key));
  assert.equal(shanghai.every(e => e.locked === false), true);
});

test('ONL-09: syncOnlineGameOpts validates defaults, enforces zombies turn-based, and falls back when arcade is off', () => {
  // Invalid values reset to defaults; valid values preserved
  const x = syncOnlineGameOpts('x01', { start: 301, legs: 999, out: 'bogus', maxDarts: -5 });
  assert.equal(x.game.id, 'x01');
  assert.equal(x.opts.start, 301);
  assert.equal(x.opts.legs, 1);
  assert.equal(x.opts.sets, 1);
  assert.equal(x.opts.in, 'straight');
  assert.equal(x.opts.out, 'double');
  assert.equal(x.opts.maxDarts, 0);

  // Unknown game falls back to x01
  const unk = syncOnlineGameOpts('does-not-exist', {});
  assert.equal(unk.game.id, 'x01');
  assert.equal(unk.opts.start, 501);

  // Zombies falls back to x01 when arcadeOn is false
  const zOff = syncOnlineGameOpts('zombies', { pace: 'realtime' }, { arcadeOn: false });
  assert.equal(zOff.game.id, 'x01');

  // Zombies with arcadeOn forces pace: 'turn' and the current rules
  const zOn = syncOnlineGameOpts('zombies', { run: 'daily', pace: 'realtime', diff: 'hardcore' }, { arcadeOn: true });
  assert.equal(zOn.game.id, 'zombies');
  assert.equal(zOn.opts.pace, 'turn');
  assert.equal(zOn.opts.rules, 4);
  assert.equal(zOn.opts.diff, 'hardcore');
  assert.equal(zOn.opts.run, 'random');
});

test('ONL-09: wizard step transitions and hub tab resolution', () => {
  assert.deepEqual(ONLINE_WIZARD_STEPS, ['game', 'rules', 'lobby']);

  // resolveOnlineWizardStep clamps 1..2 and forces 3 when hasRoom is true
  assert.equal(resolveOnlineWizardStep(), 1);
  assert.equal(resolveOnlineWizardStep({ step: 0 }), 1);
  assert.equal(resolveOnlineWizardStep({ step: 1 }), 1);
  assert.equal(resolveOnlineWizardStep({ step: 2 }), 2);
  assert.equal(resolveOnlineWizardStep({ step: 5 }), 2);
  assert.equal(resolveOnlineWizardStep({ hasRoom: true, step: 1 }), 3);
  assert.equal(resolveOnlineWizardStep({ hasRoom: true, step: 2 }), 3);

  // nextOnlineWizardStep clamps transitions between 1 and 2
  assert.equal(nextOnlineWizardStep(1, 1), 2);
  assert.equal(nextOnlineWizardStep(2, 1), 2);
  assert.equal(nextOnlineWizardStep(2, -1), 1);
  assert.equal(nextOnlineWizardStep(1, -1), 1);

  // resolveOnlineHubTab handles deep-link join codes and invalid tabs
  assert.equal(resolveOnlineHubTab(), 'create');
  assert.equal(resolveOnlineHubTab({ tab: 'join' }), 'join');
  assert.equal(resolveOnlineHubTab({ tab: 'friends' }), 'friends');
  assert.equal(resolveOnlineHubTab({ tab: 'bogus' }), 'create');
  assert.equal(resolveOnlineHubTab({ tab: 'create', hasJoinCode: true }), 'join');
  assert.equal(resolveOnlineHubTab({ tab: 'friends', hasJoinCode: true }), 'join');
});

test('ONL-10: cleanChatText and shouldShowChat pure helpers', () => {
  assert.equal(CHAT_MAX_CHARS, 200);
  assert.equal(CHAT_MAX_MESSAGES, 50);

  assert.equal(cleanChatText('  Good darts!  '), 'Good darts!');
  assert.equal(cleanChatText('hi\r\n\tthere\x00!\x07'), 'hi there!');
  assert.equal(cleanChatText('   \n\t  '), '');
  assert.equal(cleanChatText(null), '');
  assert.equal(cleanChatText('a'.repeat(250)), 'a'.repeat(200));

  assert.equal(shouldShowChat({ isOnline: true, simple: false, tv: false, muted: false }), true);
  assert.equal(shouldShowChat({ isOnline: false, simple: false, tv: false, muted: false }), false);
  assert.equal(shouldShowChat({ isOnline: true, simple: true, tv: false, muted: false }), false);
  assert.equal(shouldShowChat({ isOnline: true, simple: false, tv: true, muted: false }), false);
  assert.equal(shouldShowChat({ isOnline: true, simple: false, tv: false, muted: true }), false);
});

test('ONL-10: createOnlineClient chat lifecycle, unread badge, ring cap, dedupe, and reset', async () => {
  const sent = [];
  const received = [];
  const baseRoom = {
    id: 'r-chat-1',
    code: 'ABC123',
    status: 'lobby',
    gameId: 'x01',
    opts: { start: 501 },
    seats: [
      { seat: 0, controllerAccountId: 'acc-1', displayName: 'Ann', ready: false, connected: true },
      { seat: 1, controllerAccountId: 'acc-2', displayName: 'Bob', ready: false, connected: true },
    ],
    log: [],
    seq: 0,
    chat: [
      { id: 'm0', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'Hi!', ts: 1000 },
    ],
  };

  const client = createOnlineClient({
    api: async (path) => {
      if (path === '/rooms/r-chat-1') return { room: baseRoom };
      if (path === '/rooms/r-chat-1/leave') return { ok: true };
      return {};
    },
    wsSend: (msg) => { sent.push(msg); return true; },
    getAccountId: () => 'acc-1',
    onChat: (msg) => received.push(msg),
  });

  // Load room hydrates initial chat history
  await client.loadRoom('r-chat-1');
  assert.equal(client.chat.length, 1);
  assert.equal(client.chat[0].id, 'm0');
  assert.equal(client.chatUnread, 0);
  assert.equal(client.chatOpen, false);

  // sendChat rejects empty and emits room.chat for valid text
  assert.equal(client.sendChat('  \n\t '), false);
  assert.equal(client.sendChat('  Good luck!\n'), true);
  assert.deepEqual(sent.at(-1), { type: 'room.chat', roomId: 'r-chat-1', text: 'Good luck!' });

  // Own echoed message does not increment chatUnread
  client.onWsMessage({
    type: 'room.chat',
    roomId: 'r-chat-1',
    msg: { id: 'm1', fromAccountId: 'acc-1', fromSeat: 0, fromName: 'Ann', text: 'Good luck!', ts: 1001 },
  });
  assert.equal(client.chat.length, 2);
  assert.equal(client.chatUnread, 0);
  assert.equal(received.length, 1);

  // Opponent message while collapsed increments chatUnread; duplicate id is ignored
  const oppMsg = { id: 'm2', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'You too!', ts: 1002 };
  client.onWsMessage({ type: 'room.chat', roomId: 'r-chat-1', msg: oppMsg });
  client.onWsMessage({ type: 'room.chat', roomId: 'r-chat-1', msg: oppMsg });
  assert.equal(client.chat.length, 3);
  assert.equal(client.chatUnread, 1);

  // Opening chat clears unread; opponent messages while open do not increment unread
  client.setChatOpen(true);
  assert.equal(client.chatOpen, true);
  assert.equal(client.chatUnread, 0);
  client.onWsMessage({
    type: 'room.chat',
    roomId: 'r-chat-1',
    msg: { id: 'm3', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'Game on', ts: 1003 },
  });
  assert.equal(client.chatUnread, 0);

  // Ring buffer caps at 50 messages
  for (let i = 4; i <= 60; i++) {
    client.onWsMessage({
      type: 'room.chat',
      roomId: 'r-chat-1',
      msg: { id: `m${i}`, fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: `msg-${i}`, ts: 1000 + i },
    });
  }
  assert.equal(client.chat.length, 50);
  assert.equal(client.chat[0].id, 'm11');
  assert.equal(client.chat.at(-1).id, 'm60');

  // room.resync hydrates without duplicates
  client.onWsMessage({
    type: 'room.resync',
    room: {
      ...baseRoom,
      chat: [
        { id: 'r1', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'Synced', ts: 2000 },
        { id: 'r1', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'Synced', ts: 2000 },
      ],
    },
  });
  assert.equal(client.chat.length, 1);
  assert.equal(client.chat[0].id, 'r1');

  // room.rematch with newRoom resets chat, chatUnread, and chatOpen
  client.setChatOpen(false);
  client.onWsMessage({
    type: 'room.chat',
    roomId: 'r-chat-1',
    msg: { id: 'r2', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'Rematch?', ts: 2001 },
  });
  assert.equal(client.chatUnread, 1);
  client.onWsMessage({
    type: 'room.rematch',
    roomId: 'r-chat-1',
    newRoom: { ...baseRoom, id: 'r-chat-2', status: 'playing', chat: [] },
  });
  assert.equal(client.chat.length, 0);
  assert.equal(client.chatUnread, 0);
  assert.equal(client.chatOpen, false);

  // leaveRoom resets chat state
  client.setChatOpen(true);
  client.onWsMessage({
    type: 'room.chat',
    roomId: 'r-chat-2',
    msg: { id: 'r3', fromAccountId: 'acc-2', fromSeat: 1, fromName: 'Bob', text: 'GG', ts: 2002 },
  });
  assert.equal(client.chat.length, 1);
  await client.leaveRoom().catch(() => {});
  assert.equal(client.chat.length, 0);
  assert.equal(client.chatUnread, 0);
  assert.equal(client.chatOpen, false);
});

test('shouldShowRtc and online client RTC signaling & state lifecycle', async () => {
  assert.equal(shouldShowRtc({ isOnline: true, simple: false, tv: false }), true);
  assert.equal(shouldShowRtc({ isOnline: false, simple: false, tv: false }), false);
  assert.equal(shouldShowRtc({ isOnline: true, simple: true, tv: false }), false);
  assert.equal(shouldShowRtc({ isOnline: true, simple: false, tv: true }), false);

  const sent = [];
  const rtcStates = [];
  const rtcSignals = [];
  const baseRoom = {
    id: 'r-rtc-1',
    code: 'RTC123',
    hostId: 'acc-1',
    gameId: 'x01',
    status: 'lobby',
    seq: 0,
    turnSeat: 0,
    opts: { start: 501 },
    log: [],
    seats: [
      { seat: 0, controllerAccountId: 'acc-1', displayName: 'Ann', isGuest: false, inputMode: 'manual', ready: false, connected: true },
      { seat: 1, controllerAccountId: 'acc-2', displayName: 'Bob', isGuest: false, inputMode: 'manual', ready: false, connected: true },
    ],
    rtcPeers: { 'acc-2': { audio: true, video: false, source: 'none' } },
  };
  const client = createOnlineClient({
    api: async (path) => (path.includes('/leave') ? { ok: true } : { room: baseRoom }),
    wsSend: m => { sent.push(m); return true; },
    getAccountId: () => 'acc-1',
    onRtcState: m => rtcStates.push(m),
    onRtcSignal: m => rtcSignals.push(m),
  });

  // Hydrates rtcPeers from room.state
  client.onWsMessage({ type: 'room.state', room: baseRoom });
  assert.deepEqual(client.rtcPeers, { 'acc-2': { audio: true, video: false, source: 'none' } });

  // Send helpers
  assert.equal(client.sendRtcState({ audio: true, video: true, source: 'cam' }), true);
  assert.equal(client.sendRtcOffer('acc-2', 'v=0-offer'), true);
  assert.equal(client.sendRtcAnswer('acc-2', 'v=0-answer'), true);
  assert.equal(client.sendRtcIce('acc-2', { candidate: 'cand:1', sdpMid: '0', sdpMLineIndex: 0 }), true);
  assert.deepEqual(sent.map(m => m.type), ['room.rtc.state', 'room.rtc.offer', 'room.rtc.answer', 'room.rtc.ice']);

  // Incoming state and signals
  client.onWsMessage({ type: 'room.rtc.state', roomId: 'r-rtc-1', fromAccountId: 'acc-2', audio: true, video: true, source: 'multicam' });
  assert.deepEqual(client.rtcPeers['acc-2'], { audio: true, video: true, source: 'multicam' });
  assert.equal(rtcStates.length, 1);

  client.onWsMessage({ type: 'room.rtc.offer', roomId: 'r-rtc-1', fromAccountId: 'acc-2', sdp: 'v=0' });
  client.onWsMessage({ type: 'room.rtc.answer', roomId: 'r-rtc-1', fromAccountId: 'acc-2', sdp: 'v=0' });
  client.onWsMessage({ type: 'room.rtc.ice', roomId: 'r-rtc-1', fromAccountId: 'acc-2', candidate: { candidate: 'c' } });
  assert.deepEqual(rtcSignals.map(m => m.type), ['room.rtc.offer', 'room.rtc.answer', 'room.rtc.ice']);

  // Rematch clears rtcPeers
  client.onWsMessage({ type: 'room.rematch', roomId: 'r-rtc-1', newRoom: { ...baseRoom, id: 'r-rtc-2', status: 'playing', rtcPeers: {} } });
  assert.deepEqual(client.rtcPeers, {});

  // Resync hydrates, leaveRoom & clear reset
  client.onWsMessage({ type: 'room.resync', room: { ...baseRoom, id: 'r-rtc-2', rtcPeers: { 'acc-2': { audio: true, video: false, source: 'none' } } } });
  assert.ok(client.rtcPeers['acc-2']);
  await client.leaveRoom();
  assert.deepEqual(client.rtcPeers, {});
  client.onWsMessage({ type: 'room.state', room: baseRoom });
  assert.ok(client.rtcPeers['acc-2']);
  client.clear();
  assert.deepEqual(client.rtcPeers, {});
});

test('createRtcManager: opt-in mic/cam, Perfect Negotiation glare, Multi-Cam fallback, autoplay, speaking DOM, and errors', async () => {
  function makeMockTrack(kind) {
    return { kind, enabled: true, stopped: false, stop() { this.stopped = true; } };
  }
  function makeMockStream(tracks) {
    return {
      _tracks: [...tracks],
      getTracks() { return this._tracks; },
      getAudioTracks() { return this._tracks.filter(t => t.kind === 'audio'); },
      getVideoTracks() { return this._tracks.filter(t => t.kind === 'video'); },
      addTrack(t) { this._tracks.push(t); },
    };
  }
  function makeMockDoc() {
    const listeners = new Map();
    const audioEls = [];
    const host = { id: 'rtc-audio-host', style: {}, setAttribute() {}, appendChild(el) { audioEls.push(el); } };
    return {
      hidden: false,
      audioEls,
      body: { appendChild() {} },
      getElementById(id) { return id === 'rtc-audio-host' ? host : null; },
      createElement(tag) {
        if (tag === 'audio') {
          const data = {};  // (as in a browser: dataset can be filled, never assigned)
          return {
            tagName: 'AUDIO', autoplay: false, playsInline: false, muted: false, srcObject: null,
            get dataset() { return data; }, paused: false, removed: false, playCalls: 0, shouldRejectPlay: false,
            play() { this.playCalls++; return this.shouldRejectPlay ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve(); },
            pause() { this.paused = true; },
            remove() { this.removed = true; },
          };
        }
        return { tagName: tag.toUpperCase(), style: {}, setAttribute() {} };
      },
      addEventListener(ev, fn) { listeners.set(ev, fn); },
      removeEventListener(ev, fn) { if (listeners.get(ev) === fn) listeners.delete(ev); },
      emit(ev) { listeners.get(ev)?.(); },
    };
  }
  class MockPC {
    static instances = [];
    constructor(cfg) {
      this.cfg = cfg;
      this.signalingState = 'stable';
      this.iceConnectionState = 'new';
      this.connectionState = 'new';
      this.localDescription = null;
      this.remoteDescription = null;
      this.senders = [];
      this.addedIce = [];
      this.rollbacks = 0;
      this.closed = false;
      MockPC.instances.push(this);
    }
    addTrack(track, stream) {
      const sender = { track, stream, replaced: [], async replaceTrack(t) { this.track = t; this.replaced.push(t); } };
      this.senders.push(sender);
      queueMicrotask(() => this.onnegotiationneeded?.());
      return sender;
    }
    removeTrack(sender) {
      this.senders = this.senders.filter(s => s !== sender);
    }
    async createOffer() { return { type: 'offer', sdp: 'v=0-mock-offer' }; }
    async createAnswer() { return { type: 'answer', sdp: 'v=0-mock-answer' }; }
    async setLocalDescription(desc) {
      if (!desc) {
        this.localDescription = this.signalingState === 'have-remote-offer'
          ? { type: 'answer', sdp: 'v=0-mock-answer' }
          : { type: 'offer', sdp: 'v=0-mock-offer' };
      } else if (desc.type === 'rollback') {
        this.rollbacks++;
        this.signalingState = 'stable';
        this.localDescription = null;
        return;
      } else {
        this.localDescription = desc;
      }
      this.signalingState = this.localDescription.type === 'offer' ? 'have-local-offer' : 'stable';
    }
    async setRemoteDescription(desc) {
      this.remoteDescription = desc;
      this.signalingState = desc.type === 'offer' ? 'have-remote-offer' : 'stable';
    }
    async addIceCandidate(c) { this.addedIce.push(c); }
    close() { this.closed = true; }
  }

  // 1. Opt-in mic & cam + offer/answer/ICE + glare rollback + syncRoom teardown
  MockPC.instances = [];
  const wsOut = [];
  const doc = makeMockDoc();
  let changes = 0;
  let speakingEvents = 0;
  let rmsLevel = 128; // silent
  class MockAudioCtx {
    state = 'running';
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() {
      return {
        fftSize: 8,
        getByteTimeDomainData(buf) { buf.fill(rmsLevel); },
      };
    }
  }
  const fakeOnline = {
    sendRtcState: st => wsOut.push({ type: 'room.rtc.state', ...st }),
    sendRtcOffer: (toAccountId, sdp) => wsOut.push({ type: 'room.rtc.offer', toAccountId, sdp }),
    sendRtcAnswer: (toAccountId, sdp) => wsOut.push({ type: 'room.rtc.answer', toAccountId, sdp }),
    sendRtcIce: (toAccountId, candidate) => wsOut.push({ type: 'room.rtc.ice', toAccountId, candidate }),
  };
  let nextAudioTrack, nextVideoTrack;
  const mediaDevices = {
    async getUserMedia(constraints) {
      if (constraints.audio) {
        nextAudioTrack = makeMockTrack('audio');
        return makeMockStream([nextAudioTrack]);
      }
      nextVideoTrack = makeMockTrack('video');
      return makeMockStream([nextVideoTrack]);
    },
  };
  const rtc = createRtcManager({
    online: fakeOnline,
    getAccountId: () => 'acc-1',
    getIceServers: () => [],
    hasMultiCam: () => true,
    onChange: () => { changes++; },
    onSpeaking: () => { speakingEvents++; },
    mediaDevices,
    RTCPeerConnectionCtor: MockPC,
    AudioContextCtor: MockAudioCtx,
    doc,
    speakingPollMs: 15,
  });

  rtc.syncRoom({
    id: 'r1',
    seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }],
    rtcPeers: {},
  });
  assert.equal(MockPC.instances.length, 0, 'lazy PC creation when neither peer has media');

  assert.equal(await rtc.toggleMic(), true);
  assert.equal(rtc.localState.audio, true);
  assert.equal(MockPC.instances.length, 1);
  assert.deepEqual(MockPC.instances[0].cfg.iceServers, DEFAULT_ICE_SERVERS);
  await new Promise(r => setTimeout(r, 10));
  assert.ok(wsOut.some(m => m.type === 'room.rtc.state' && m.audio === true));
  assert.ok(wsOut.some(m => m.type === 'room.rtc.offer' && m.toAccountId === 'acc-2'));

  // Glare collision: acc-1 < acc-2 is polite, so it rolls back local offer and answers acc-2's offer
  const pc = MockPC.instances[0];
  assert.equal(pc.signalingState, 'have-local-offer');
  // Queue ICE before remoteDescription is set
  await rtc.handleSignal({ type: 'room.rtc.ice', roomId: 'r1', fromAccountId: 'acc-2', candidate: { candidate: 'early-ice' } });
  assert.equal(pc.addedIce.length, 0);
  await rtc.handleSignal({ type: 'room.rtc.offer', roomId: 'r1', fromAccountId: 'acc-2', sdp: 'v=0-remote-offer' });
  assert.equal(pc.rollbacks, 1);
  assert.equal(pc.addedIce.length, 1);
  assert.equal(pc.addedIce[0].candidate, 'early-ice');
  assert.ok(wsOut.some(m => m.type === 'room.rtc.answer' && m.toAccountId === 'acc-2'));

  // Speaking-level ticks fire onSpeaking without firing onChange, and syncSpeakingDom toggles .speaking
  const changesBeforeSpeak = changes;
  rmsLevel = 220; // loud
  await new Promise(r => setTimeout(r, 40));
  assert.ok(speakingEvents >= 1, 'speaking event fired');
  assert.equal(changes, changesBeforeSpeak, 'speaking tick does not trigger structural onChange');
  const speakClasses = new Set();
  const fakeRoot = {
    querySelectorAll() {
      return [{ dataset: { rtcSpeak: 'acc-1' }, classList: { toggle(cls, on) { if (on) speakClasses.add(cls); else speakClasses.delete(cls); } } }];
    },
  };
  rtc.syncSpeakingDom(fakeRoot);
  assert.equal(speakClasses.has('speaking'), true);

  // Incoming remote audio track with autoplay rejection + retryAutoplay + mute
  const remoteStream = makeMockStream([makeMockTrack('audio')]);
  const origCreate = doc.createElement.bind(doc);
  doc.createElement = tag => {
    const el = origCreate(tag);
    if (tag === 'audio') el.shouldRejectPlay = true;
    return el;
  };
  pc.ontrack({ track: makeMockTrack('audio'), streams: [remoteStream] });
  await new Promise(r => setTimeout(r, 10));
  assert.equal(rtc.autoplayBlocked, true);
  assert.equal(rtc.toggleRemoteAudioMuted(), true);
  assert.equal(doc.audioEls[0].muted, true);
  doc.audioEls[0].shouldRejectPlay = false;
  assert.equal(await rtc.retryAutoplay(), true);
  assert.equal(rtc.autoplayBlocked, false);

  // ICE failed sets graceful network error
  pc.iceConnectionState = 'failed';
  pc.oniceconnectionstatechange();
  assert.equal(rtc.error, 'Couldn\'t connect voice and video. The match carries on.');

  // A block between the two: the call that is up closes at once, though our own mic is still on, and nothing opens it again
  const made = MockPC.instances.length;
  assert.equal(pc.closed, false);
  rtc.handlePeerState({ roomId: 'r1', fromAccountId: 'acc-2', audio: false, video: false, source: 'none', apart: true });
  assert.equal(pc.closed, true);
  assert.equal(rtc.localState.audio, true);
  const both = { id: 'r1', seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }] };
  rtc.syncRoom({ ...both, rtcPeers: {} });
  rtc.syncRoom({ ...both, rtcPeers: { 'acc-2': { audio: true, video: true, source: 'cam' } } });
  rtc.handlePeerState({ roomId: 'r1', fromAccountId: 'acc-2', audio: true, video: false, source: 'none' });
  await rtc.handleSignal({ type: 'room.rtc.offer', roomId: 'r1', fromAccountId: 'acc-2', sdp: 'v=0-late' });
  rtc.lineBack();
  rtc.retryPeer('acc-2');
  await rtc.toggleCamera('cam');
  assert.equal(MockPC.instances.length, made);

  // syncRoom(newRoom) tears down old tracks & PC
  rtc.syncRoom({ id: 'r2', seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }], rtcPeers: {} });
  assert.equal(nextAudioTrack.stopped, true);
  assert.equal(pc.closed, true);
  assert.equal(rtc.localState.audio, false);

  // 2. Multi-Cam canvas source: calls GET /api/status, polls snapshot.jpg, pauses on doc.hidden, auto-stops after 3 failures
  const fetched = [];
  let failSnaps = false;
  const mockCanvasTrack = makeMockTrack('video');
  const doc2 = makeMockDoc();
  const rtcMulti = createRtcManager({
    online: fakeOnline,
    getAccountId: () => 'acc-1',
    hasMultiCam: () => true,
    RTCPeerConnectionCtor: MockPC,
    doc: doc2,
    multicamPollMs: 15,
    createCanvas: (w, h) => ({
      width: w, height: h,
      getContext: () => ({ drawImage() {} }),
      captureStream: () => makeMockStream([mockCanvasTrack]),
    }),
    fetchFn: async url => {
      fetched.push(url);
      if (url === '/api/status') return { ok: true, json: async () => ({ cameras: [{ id: 2, ok: true }] }) };
      if (failSnaps) return { ok: false, status: 503 };
      return { ok: true };
    },
  });
  rtcMulti.syncRoom({ id: 'r-mc', seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }], rtcPeers: {} });
  assert.equal(await rtcMulti.toggleCamera('multicam'), true);
  assert.equal(rtcMulti.localState.video, true);
  assert.equal(rtcMulti.localState.source, 'multicam');
  assert.equal(fetched[0], '/api/status');
  await new Promise(r => setTimeout(r, 25));
  assert.ok(fetched.some(u => u.startsWith('/api/cameras/2/snapshot.jpg?overlay=0&t=')));

  // Pause while document.hidden
  doc2.hidden = true;
  doc2.emit('visibilitychange');
  const countWhileHidden = fetched.length;
  await new Promise(r => setTimeout(r, 40));
  assert.equal(fetched.length, countWhileHidden, 'polling pauses while tab is hidden');

  // Resume and trigger 3 consecutive 503s -> auto-stop with clear error
  failSnaps = true;
  doc2.hidden = false;
  doc2.emit('visibilitychange');
  await new Promise(r => setTimeout(r, 80));
  assert.equal(rtcMulti.localState.video, false);
  assert.equal(mockCanvasTrack.stopped, true);
  assert.equal(rtcMulti.error, 'The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
  rtcMulti.teardown();

  // 3. Graceful fallback error messages (HTTPS, NotAllowedError, NotFoundError, NotReadableError)
  const rtcInsecure = createRtcManager({
    online: fakeOnline, getAccountId: () => 'acc-1', RTCPeerConnectionCtor: MockPC,
    isSecureContext: false, mediaDevices: null, doc: makeMockDoc(),
  });
  rtcInsecure.syncRoom({ id: 'r-err', seats: [{ controllerAccountId: 'acc-1' }], rtcPeers: {} });
  assert.equal(await rtcInsecure.toggleMic(), false);
  assert.equal(rtcInsecure.error, 'Voice and camera require a secure (HTTPS) connection.');

  for (const [errName, expectedMsg] of [
    ['NotAllowedError', 'Microphone or camera permission was denied. Allow it in your browser\'s settings, then press the button again.'],
    ['NotFoundError', 'No microphone or camera was found on this device.'],
    ['NotReadableError', 'The camera is already in use. Close the other app using it, then press the button again.'],
  ]) {
    const rtcErr = createRtcManager({
      online: fakeOnline, getAccountId: () => 'acc-1', RTCPeerConnectionCtor: MockPC,
      isSecureContext: true, doc: makeMockDoc(),
      mediaDevices: { async getUserMedia() { throw Object.assign(new Error('fail'), { name: errName }); } },
    });
    rtcErr.syncRoom({ id: 'r-err', seats: [{ controllerAccountId: 'acc-1' }], rtcPeers: {} });
    assert.equal(await rtcErr.toggleCamera('cam'), false);
    assert.equal(rtcErr.error, expectedMsg);
  }

  // 4. Lobby join-after-mic/cam-on: peer joining after local media is active triggers PC + offer
  MockPC.instances = [];
  const lateWsOut = [];
  const rtcLate = createRtcManager({
    online: {
      sendRtcState: st => lateWsOut.push({ type: 'room.rtc.state', ...st }),
      sendRtcOffer: (toAccountId, sdp) => lateWsOut.push({ type: 'room.rtc.offer', toAccountId, sdp }),
      sendRtcAnswer: (toAccountId, sdp) => lateWsOut.push({ type: 'room.rtc.answer', toAccountId, sdp }),
      sendRtcIce: (toAccountId, candidate) => lateWsOut.push({ type: 'room.rtc.ice', toAccountId, candidate }),
    },
    getAccountId: () => 'acc-1',
    RTCPeerConnectionCtor: MockPC,
    mediaDevices,
    doc: makeMockDoc(),
  });
  // Player A is alone in lobby and turns on mic + camera before Player B joins
  rtcLate.syncRoom({ id: 'r-late', seats: [{ controllerAccountId: 'acc-1' }], rtcPeers: {} });
  assert.equal(await rtcLate.toggleMic(), true);
  assert.equal(await rtcLate.toggleCamera('cam'), true);
  assert.equal(MockPC.instances.length, 0);

  // Player B joins lobby (no rtcPeers entry for Player B)
  rtcLate.syncRoom({
    id: 'r-late',
    seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }],
    rtcPeers: {},
  });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(MockPC.instances.length, 1, 'PC created for newly joined peer');
  assert.equal(MockPC.instances[0].senders.length, 2, 'both audio and video tracks attached');
  assert.ok(lateWsOut.some(m => m.type === 'room.rtc.offer' && m.toAccountId === 'acc-2'), 'offer sent to newly joined peer');
  rtcLate.teardown();

  // 5. Teardown during pending getUserMedia stops late-resolving tracks and keeps localState false
  let resolveMic, resolveCam;
  const lateAudioTrack = makeMockTrack('audio');
  const lateVideoTrack = makeMockTrack('video');
  const rtcPending = createRtcManager({
    online: fakeOnline,
    getAccountId: () => 'acc-1',
    RTCPeerConnectionCtor: MockPC,
    doc: makeMockDoc(),
    mediaDevices: {
      getUserMedia(constraints) {
        if (constraints.audio) return new Promise(r => { resolveMic = () => r(makeMockStream([lateAudioTrack])); });
        return new Promise(r => { resolveCam = () => r(makeMockStream([lateVideoTrack])); });
      },
    },
  });
  rtcPending.syncRoom({ id: 'r-pend', seats: [{ controllerAccountId: 'acc-1' }, { controllerAccountId: 'acc-2' }], rtcPeers: {} });
  const micPromise = rtcPending.toggleMic();
  const camPromise = rtcPending.toggleCamera('cam');
  // User leaves room / teardown occurs while permission prompts are pending
  rtcPending.teardown();
  resolveMic();
  resolveCam();
  assert.equal(await micPromise, false);
  assert.equal(await camPromise, false);
  assert.equal(lateAudioTrack.stopped, true, 'late-resolving audio track is stopped');
  assert.equal(lateVideoTrack.stopped, true, 'late-resolving video track is stopped');
  assert.equal(rtcPending.localState.audio, false);
  assert.equal(rtcPending.localState.video, false);
});

test('ONL-15: hasCameraSeat, shouldShowDartCams, focusCropUrlFor, and snapUrlFor', () => {
  // hasCameraSeat: multi-cam true, phone-beta false, manual false, localCameraActive true
  assert.equal(hasCameraSeat({ seats: [{ inputMode: 'multi-cam' }, { inputMode: 'manual' }] }), true);
  assert.equal(hasCameraSeat({ seats: [{ inputMode: 'phone-beta' }, { inputMode: 'manual' }] }), false);
  assert.equal(hasCameraSeat({ seats: [{ inputMode: 'manual' }] }), false);
  assert.equal(hasCameraSeat({ seats: [{ inputMode: 'manual' }] }, { localCameraActive: true }), true);
  assert.equal(hasCameraSeat(null), false);

  // shouldShowDartCams matrix
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true }), true);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: false }), false);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: false, enabled: true }), true);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true, enabled: false }), false);
  assert.equal(shouldShowDartCams({ isOnline: false, hasCameras: true, enabled: true }), false);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true, enabled: true, simple: true }), false);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true, enabled: true, arcade: true }), false);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true, enabled: true, pad: true }), false);
  assert.equal(shouldShowDartCams({ isOnline: true, hasCameras: true, enabled: true, summary: true }), false);

  // focusCropUrlFor with clamped x/y vs fallback seg/mult
  assert.equal(
    focusCropUrlFor({ seg: 20, mult: 3, x: 12.34, y: -99.86 }, 45),
    '/api/cameras/focus.jpg?seg=20&mult=3&radius=45&x=12.3&y=-99.9',
  );
  assert.equal(
    focusCropUrlFor({ seg: 20, mult: 3, x: 999, y: -999 }, 45),
    '/api/cameras/focus.jpg?seg=20&mult=3&radius=45&x=230&y=-230',
  );
  assert.equal(
    focusCropUrlFor({ seg: 16, mult: 2 }),
    '/api/cameras/focus.jpg?seg=16&mult=2&radius=45',
  );
  assert.equal(snapUrlFor('room-1', 'abc123'), '/api/rooms/room-1/snap/abc123');
  assert.deepEqual(emptyVisitSnaps(), [null, null, null]);
  assert.equal(DART_SNAP_SLOTS, 3);
  assert.equal(DART_SNAP_MAX_BYTES, 60 * 1024);
  const s1 = applyVisitSnap(emptyVisitSnaps(), { slot: 1, snapId: 's1' });
  assert.equal(s1[0], null);
  assert.equal(s1[1].snapId, 's1');
  assert.equal(s1[2], null);
});

test('ONL-15: createOnlineClient visitSnaps hydration, visit reset, holdMs=0 preservation, and uploadDartSnap guard', async () => {
  const snapsReceived = [];
  const uploads = [];
  const client = createOnlineClient({
    api: async (path) => {
      if (path.endsWith('/leave')) return { ok: true };
      return {};
    },
    wsSend: () => true,
    getAccountId: () => 'acc-1',
    uploadFetch: async (url, init) => {
      uploads.push({ url, init });
      return { ok: true, json: async () => ({ snap: { snapId: 'up1', slot: 0 } }) };
    },
    onSnap: msg => snapsReceived.push(msg),
  });

  // Hydrate from room.state: only snaps matching current (turnSeat, visitStart) & slot < dartCount are kept
  client.onWsMessage({
    type: 'room.state',
    room: {
      id: 'r1',
      status: 'playing',
      seq: 2,
      turnSeat: 0,
      visitStart: 0,
      seats: [
        { seat: 0, controllerAccountId: 'acc-1', inputMode: 'multi-cam' },
        { seat: 1, controllerAccountId: 'acc-2', inputMode: 'manual' },
      ],
      log: [
        { t: 'dart', seg: 20, mult: 3 },
        { t: 'dart', seg: 20, mult: 3 },
      ],
      snaps: [
        { snapId: 's0', slot: 0, fromSeat: 0, visitStart: 0, seg: 20, mult: 3 },
        { snapId: 's1', slot: 1, fromSeat: 0, visitStart: 0, seg: 20, mult: 3 },
        { snapId: 's2-stale', slot: 2, fromSeat: 0, visitStart: 0, seg: 20, mult: 3 },
        { snapId: 'prev-visit', slot: 0, fromSeat: 1, visitStart: 99, seg: 19, mult: 3 },
      ],
    },
  });
  assert.equal(client.visitSnaps[0]?.snapId, 's0');
  assert.equal(client.visitSnaps[1]?.snapId, 's1');
  assert.equal(client.visitSnaps[2], null);

  // holdMs == 0 third dart advances turnSeat immediately, preserving slots 0..2 until next visit
  client.onWsMessage({
    type: 'room.ev',
    roomId: 'r1',
    seq: 3,
    fromSeat: 0,
    turnSeat: 1,
    visitStart: 3,
    prevVisit: { seat: 0, start: 0, end: 3 },
    ev: { t: 'dart', seg: 20, mult: 3 },
  });
  client.onWsMessage({
    type: 'room.snap',
    roomId: 'r1',
    snapId: 's2',
    slot: 2,
    fromSeat: 0,
    visitStart: 0,
    seg: 20,
    mult: 3,
  });
  assert.equal(client.visitSnaps[0]?.snapId, 's0');
  assert.equal(client.visitSnaps[1]?.snapId, 's1');
  assert.equal(client.visitSnaps[2]?.snapId, 's2');
  assert.equal(snapsReceived.length, 1);

  // Next visit's first dart auto-resets visitSnaps
  client.onWsMessage({
    type: 'room.ev',
    roomId: 'r1',
    seq: 4,
    fromSeat: 1,
    turnSeat: 1,
    visitStart: 3,
    ev: { t: 'dart', seg: 19, mult: 3 },
  });
  assert.deepEqual(client.visitSnaps, [null, null, null]);

  // Undo shrink via room.state clears undone slot
  client.onWsMessage({
    type: 'room.snap',
    roomId: 'r1',
    snapId: 'b0',
    slot: 0,
    fromSeat: 1,
    visitStart: 3,
    seg: 19,
    mult: 3,
  });
  assert.equal(client.visitSnaps[0]?.snapId, 'b0');
  client.onWsMessage({
    type: 'room.state',
    room: {
      id: 'r1',
      status: 'playing',
      seq: 5,
      turnSeat: 1,
      visitStart: 3,
      seats: [
        { seat: 0, controllerAccountId: 'acc-1', inputMode: 'multi-cam' },
        { seat: 1, controllerAccountId: 'acc-2', inputMode: 'manual' },
      ],
      log: [
        { t: 'dart', seg: 20, mult: 3 },
        { t: 'dart', seg: 20, mult: 3 },
        { t: 'dart', seg: 20, mult: 3 },
      ],
      snaps: [],
    },
  });
  assert.deepEqual(client.visitSnaps, [null, null, null]);

  // uploadDartSnap size guard (> 60 KB skipped, <= 60 KB sent)
  const tooBig = { size: DART_SNAP_MAX_BYTES + 1 };
  assert.equal(await client.uploadDartSnap({ slot: 0, seq: 1, ev: { seg: 20, mult: 3 }, blob: tooBig }), null);
  assert.equal(uploads.length, 0);
  const okBlob = { size: 1024 };
  const upRes = await client.uploadDartSnap({ slot: 0, seq: 6, ev: { seg: 20, mult: 3, x: 1.2, y: 100.4 }, blob: okBlob });
  assert.equal(upRes?.snap?.snapId, 'up1');
  assert.equal(uploads.length, 1);
  assert.match(uploads[0].url, /\/api\/rooms\/r1\/snap\?.*slot=0.*seq=6.*seg=20.*mult=3.*x=1\.2.*y=100\.4/);

  // Rematch resets visitSnaps
  client.onWsMessage({
    type: 'room.snap',
    roomId: 'r1',
    snapId: 'x0',
    slot: 0,
    fromSeat: 1,
    visitStart: 3,
  });
  client.onWsMessage({
    type: 'room.rematch',
    roomId: 'r1',
    newRoom: { id: 'r2', status: 'playing', seq: 0, turnSeat: 0, visitStart: 0, seats: [], log: [], snaps: [] },
  });
  assert.deepEqual(client.visitSnaps, [null, null, null]);

  // Leave resets visitSnaps
  client.onWsMessage({
    type: 'room.snap',
    roomId: 'r2',
    snapId: 'y0',
    slot: 0,
    fromSeat: 0,
    visitStart: 0,
  });
  await client.leaveRoom();
  assert.deepEqual(client.visitSnaps, [null, null, null]);
});

test('Football rooms share changing doubles and preserve older fixed targets', () => {
  const room = { id: 'pitch-1', gameId: 'football-soccer', seats: [], log: [], opts: { goalMode: 'changing' } };
  const a = roomToMatch(room, 'p0'), b = roomToMatch(room, 'p1');
  assert.equal(a.opts.playLimit, 0, 'an existing football room has no limit');
  assert.equal(syncOnlineGameOpts(room.gameId, room.opts).opts.playLimit, 12);
  assert.equal(roomToMatch({ ...room, opts: { playLimit: 20 } }).opts.playLimit, 20);
  assert.ok(Number.isInteger(a.opts.seed));
  assert.equal(a.opts.seed, b.opts.seed);
  assert.equal(roomToMatch({ ...room, opts: { goalDouble: 7 } }).opts.goalMode, 'fixed');
  const { game, opts } = syncOnlineGameOpts(room.gameId, room.opts);
  assert.ok(!onlineOptionsForGame(game, opts).some(({ opt }) => opt.key === 'goalDouble'));
  assert.ok(onlineOptionsForGame(game, { goalMode: 'fixed' }).some(({ opt }) => opt.key === 'goalDouble'));
});

test('English Cricket rooms share format settings and preserve old innings rules', () => {
  const gameId = 'english-cricket';
  const room = opts => roomToMatch({ id: 'overs', gameId, seats: [], log: [], opts }).opts;
  const setup = syncOnlineGameOpts(gameId).opts;
  assert.equal(setup.cricketFormat, 't20');
  const quick = room({ cricketFormat: 'quick' });
  const custom = room({ ...quick, cricketOvers: 50, wickets: 5, allRuns: false, batTwice: true });
  assert.deepEqual([custom.playLimit, custom.wickets, custom.allRuns, custom.batTwice], [50, 5, false, true]);
  assert.deepEqual([quick.playLimit, quick.wickets, quick.allRuns], [5, 3, true]);
  assert.equal(room({ ...setup, playLimit: 12 }).playLimit, 20);
  assert.equal(room({ cricketFormat: 'test', batTwice: false }).batTwice, true);
  assert.equal(room({ cricketFormat: 'traditional' }).playLimit, 0);
  assert.equal(room({ batTwice: true }).cricketFormat, undefined);
  assert.equal(room({ batTwice: true }).batTwice, true);
});

test("a room's match keeps which tournament or league it is for, and nothing else unknown", () => {
  const seats = [{ controllerAccountId: 'a', displayName: 'Ada' }, { controllerAccountId: 'b', displayName: 'Bob' }];
  const optsOf = opts => roomToMatch({ id: 'r1', gameId: 'x01', opts: { start: 301, ...opts }, seats, log: [] }, 'a').opts;
  const fixture = { kind: 'league', ref: 'l_1', slot: 3 };
  assert.deepEqual(optsOf({ fixture: { ...fixture, round: 2, extra: '<b>' } }).fixture, fixture);
  assert.equal(optsOf({ tournament: { id: 1 } }).tournament, undefined);
  for (const bad of [null, 'x', { ...fixture, kind: 'career' }, { ...fixture, ref: '"><b>' }, { ...fixture, slot: '3' }]) {
    assert.equal(fixtureOf({ fixture: bad }), null);
    assert.equal(optsOf({ fixture: bad }).fixture, undefined);
  }
});
test("the site's times are read by this device's clock, however wrong it is", async () => {
  const site = Date.now() + 180000;  // three minutes ahead of us
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1000, `${a - b} ms out`);
  const seats = [{ seat: 0, controllerAccountId: 'a1' }, { seat: 1, controllerAccountId: 'a2', connected: false, graceUntil: site + 120000 }];
  const room = { id: 'r1', status: 'playing', seq: 0, log: [], seats, turnSeat: 0, holdUntil: site + 5000 };
  const client = createOnlineClient({ api: async () => ({ room, now: site }), wsSend: () => true, getAccountId: () => 'a1' });
  await client.loadRoom('r1');
  near(client.room.seats[1].graceUntil, Date.now() + 120000);
  near(client.room.holdUntil, Date.now() + 5000);
  client.onWsMessage({ type: 'room.ev', roomId: 'r1', seq: 1, ev: { t: 'next' }, turnSeat: 1, holdUntil: site + 3000, now: site });
  near(client.room.holdUntil, Date.now() + 3000);
  client.onWsMessage({ type: 'room.correct.req', roomId: 'r1', reqId: 'q', index: 0, expiresAt: site + 15000, now: site });
  near(client.room.pendingCorrection.expiresAt, Date.now() + 15000);
  assert.equal(room.holdUntil, site + 5000);  // (what came in is left as it was)
});
test('a leave the site has not heard is asked for again, and the room stays left meanwhile', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const room = { id: 'r1', status: 'playing', seq: 0, log: [], seats: [], turnSeat: 0 };
  let down = false, asked = 0, me = 'a1';
  const client = createOnlineClient({
    api: async url => {
      if (!url.endsWith('/leave')) return { room };
      asked += 1;
      if (down) throw new Error('Failed to fetch');
      return { room: { ...room, status: 'abandoned' } };
    },
    wsSend: () => true, getAccountId: () => me,
  });
  const tick = async () => { t.mock.timers.tick(3000); for (let i = 0; i < 5; i++) await Promise.resolve(); };
  await client.loadRoom('r1');
  down = true;
  await assert.rejects(client.leaveRoom());
  client.onWsMessage({ type: 'room.state', room });
  assert.equal(client.room, null);
  await tick();
  down = false;
  await tick();
  assert.equal(asked, 3);
  await tick();
  assert.equal(asked, 3);  // answered: that is the end of it
  // nor is it asked for in somebody else's name
  await client.loadRoom('r1');
  down = true;
  await assert.rejects(client.leaveRoom());
  me = 'a2';
  await tick();
  assert.equal(asked, 4);
});
