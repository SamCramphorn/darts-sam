// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAST_MAX_BYTES, CAST_NAMESPACE, buildTvPayload, cleanCastAppId, createCast, isCastOrigin, trimMatchForCast,
} from '../web/cast.js';
import { createTvReceiver, dartCoords, withBoardCoords } from '../web/cast-tv.js';
import { R } from '../web/board.js';
import { compute, newMatch } from '../web/engine.js';

describe('Chromecast sender helpers', () => {
  it('keeps a deliberately skipped visit after an automatic handoff', () => {
    const match = newMatch('football-soccer', ['A', 'B'], {});
    const dart = (seg, mult = 1) => ({ t: 'dart', seg, mult });
    match.log = [dart(25), dart(20, 2), dart(1), { t: 'next', force: true }, dart(20, 2)];
    const tv = compute(buildTvPayload({ match }).match);
    assert.deepEqual(tv.goals, [2, 0]);
    assert.equal(tv.current, 0);
  });

  it('counts pauses and expires timed Sumo on the same dart as the scorer', () => {
    const match = newMatch('sumo', ['A', 'B'], { quickBout: true });
    match.pauses = [[3500, 93500]];
    match.log = [1, 2, 3, 94, 95, 96].map((sec, i) =>
      ({ t: 'dart', seg: i < 3 ? 20 : 1, mult: 1, ts: sec * 1000 }));
    const tv = () => compute(buildTvPayload({ match }).match);
    assert.equal(tv().deadline, 151000);
    assert.equal(tv().winner, null);
    for (const sec of [100, 101, 102, 103, 104, 151])
      match.log.push({ t: 'dart', seg: 1, mult: 1, ts: sec * 1000 });
    assert.equal(tv().winner, 0);
  });

  it('sends the clock of a real-time siege, so the TV reaches the same wave and the same end', () => {
    const match = newMatch('zombies', ['A'], { pace: 'realtime', seed: 7 });
    match.log = [{ t: 'dart', seg: 25, mult: 1 }, { t: 'tick', dt: 12.34, ts: 1 }, { t: 'tick', dt: 9.87, ts: 2 }];
    const tv = () => compute(JSON.parse(JSON.stringify(buildTvPayload({ match }).match)));
    assert.ok(compute(match).wave > 1);
    assert.deepEqual(tv(), compute(match));
    while (compute(match).winner == null) match.log.push({ t: 'tick', dt: 5, ts: 3 });
    assert.equal(tv().winner, -1);
  });

  it('shares the accent only for Midnight, including on the idle screen', () => {
    const options = { theme: 'dark-blue', midnightHue: 0, midnightVibrance: 0 };
    assert.equal(buildTvPayload(options).midnightVibrance, 0);
    assert.equal(buildTvPayload({ ...options, theme: 'chalk' }).midnightVibrance, undefined);
    assert.equal(buildTvPayload(options).midnightHue, 0);
    assert.equal(buildTvPayload({ ...options, match: { players: [], log: [] } }).midnightHue, 0);
    assert.equal(buildTvPayload({ ...options, theme: 'chalk' }).midnightHue, undefined);
  });
  it('passes a board hold and its release without a change to the match log', () => {
    const match = { id: 'held', gameId: 'x01', players: ['Sam', 'Alex'], opts: {}, log: [] };
    assert.equal(buildTvPayload({ match, opts: { holdingDarts: true } }).opts.holdingDarts, true);
    assert.equal(buildTvPayload({ match }).opts.holdingDarts, false);
  });

  it('validates and normalizes 8-character hex Cast Application IDs', () => {
    assert.equal(cleanCastAppId('a1b2c3d4'), 'A1B2C3D4');
    assert.equal(cleanCastAppId(' 00FF1234 '), '00FF1234');
    assert.equal(cleanCastAppId(''), null);
    assert.equal(cleanCastAppId('ZZZZZZZZ'), null);
    assert.equal(cleanCastAppId('1234'), null);
  });

  it('allows Cast SDK on HTTPS and localhost origins only', () => {
    assert.equal(isCastOrigin({ protocol: 'https:', hostname: 'app.dartssam.co.uk' }), true);
    assert.equal(isCastOrigin({ protocol: 'http:', hostname: 'localhost' }), true);
    assert.equal(isCastOrigin({ protocol: 'http:', hostname: '127.0.0.1' }), true);
    assert.equal(isCastOrigin({ protocol: 'http:', hostname: '192.168.1.50' }), false);
    assert.equal(isCastOrigin({ protocol: 'http:', hostname: 'server-sam' }), false);
  });

  it('compacts match payloads and stays within Google Cast custom message size limits', () => {
    const hugeLog = Array.from({ length: 1800 }, (_, i) => ({
      t: 'dart', seg: 20, mult: 3, x: 1.23456, y: 103.98765, src: 'cam', extra: 'drop-me-' + i,
    }));
    const trimmed = trimMatchForCast({
      id: 'm1', gameId: 'x01', players: ['Sam', 'Alex'], opts: { start: 501 },
      log: hugeLog, photos: [{ big: 'ignored' }],
    });
    assert.ok(!('photos' in trimmed));
    assert.ok(JSON.stringify(trimmed).length <= CAST_MAX_BYTES);
    assert.equal(trimmed.log.at(-1).x, 1.2);
  });

  it('loads Cast SDK, reacts to device availability, and pushes payload on session start', async () => {
    const scripts = [];
    const listeners = {};
    const sent = [];
    let state = 'NO_DEVICES_AVAILABLE';
    let activeSession = null;
    const fakeWin = {
      location: { protocol: 'https:', hostname: 'app.dartssam.co.uk' },
      chrome: { cast: { AutoJoinPolicy: { ORIGIN_SCOPED: 'origin_scoped' } } },
      cast: {
        framework: {
          CastContextEventType: { CAST_STATE_CHANGED: 'cast', SESSION_STATE_CHANGED: 'session' },
          SessionState: { SESSION_STARTED: 'started', SESSION_RESUMED: 'resumed', SESSION_ENDED: 'ended' },
          CastContext: {
            getInstance: () => ({
              setOptions(opts) { this.opts = opts; },
              addEventListener(ev, fn) { listeners[ev] = fn; },
              getCastState: () => state,
              getCurrentSession: () => activeSession,
              requestSession: async () => true,
            }),
          },
        },
      },
    };
    const fakeDoc = {
      head: { appendChild: el => scripts.push(el) },
      createElement: tag => ({ tag }),
    };
    const posted = [];
    const chMsgs = [];
    let changes = 0;
    const current = buildTvPayload({
      match: { id: 'g1', gameId: 'x01', players: ['Sam', 'Alex'], opts: { start: 501 }, log: [] },
      flags: ['🏴󠁧󠁢󠁥󠁮󠁧󠁿', ''],
      theme: 'stage',
      lang: 'en',
    });

    const cast = createCast({
      win: fakeWin,
      doc: fakeDoc,
      onChange: () => { changes++; },
      getPayload: () => current,
      isLocal: () => true,
      fetchFn: async (url, init) => { posted.push([url, JSON.parse(init.body)]); return { ok: true }; },
      createChannel: () => ({ postMessage: m => chMsgs.push(m) }),
    });

    assert.equal(cast.init('a1b2c3d4'), true);
    assert.equal(cast.ready(), true);
    assert.equal(cast.available(), false);

    // Device appears on LAN
    state = 'NOT_CONNECTED';
    listeners.cast({ castState: 'NOT_CONNECTED' });
    assert.equal(cast.available(), true);
    assert.equal(cast.connected(), false);

    // User connects to Living Room TV
    state = 'CONNECTED';
    activeSession = {
      getCastDevice: () => ({ friendlyName: 'Living Room TV' }),
      sendMessage: (ns, msg) => { sent.push([ns, msg]); return Promise.resolve(); },
    };
    listeners.session({ sessionState: 'started' });
    assert.equal(cast.connected(), true);
    assert.equal(cast.deviceName(), 'Living Room TV');
    assert.equal(sent.length, 1);
    assert.equal(sent[0][0], CAST_NAMESPACE);
    assert.equal(sent[0][1].match.id, 'g1');

    // Publishing deduplicates identical state and forwards updates to Cast, BroadcastChannel, and /api/tv
    cast.publish(current);
    cast.publish(current);
    assert.equal(chMsgs.length, 1);
    assert.equal(posted.length, 1);
    assert.equal(posted[0][0], '/api/tv');
    assert.equal(sent.length, 2);
    assert.ok(changes >= 2);
  });
});

describe('TV receiver helpers and rendering', () => {
  it('synthesizes deterministic board coordinates inside the target bed when x,y are missing', () => {
    const t20 = dartCoords({ seg: 20, mult: 3 }, 1);
    const r = Math.hypot(t20.x, t20.y);
    assert.ok(r >= R.tIn && r <= R.tOut, `expected treble radius, got ${r}`);
    assert.ok(t20.y > 0, '20 segment is at top (+y)');

    const bull = dartCoords({ seg: 25, mult: 2 }, 0);
    assert.ok(Math.hypot(bull.x, bull.y) <= R.bull);

    const preserved = withBoardCoords([{ seg: 20, mult: 3, x: 4.5, y: 101.2 }])[0];
    assert.equal(preserved.x, 4.5);
    assert.equal(preserved.y, 101.2);
  });

  it('renders standby when idle and active TV view when a match payload arrives', t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    const classSet = new Set();
    const doc = {
      documentElement: {
        classList: {
          add: c => classSet.add(c),
          remove: c => classSet.delete(c),
        },
      },
    };
    const parts = {
      '.cast-stage': null,
      '.cast-left': { innerHTML: '', querySelector: () => null },
      '.cast-tvbar': { innerHTML: '' },
      '.cast-camtag': { hidden: true, innerHTML: '', classList: { toggle() {} }, toggleAttribute() {} },
      '.cast-summary-wrap': { hidden: true, innerHTML: '', toggleAttribute() {} },
      '#cast-board': null,
    };
    let rootHtml = '';
    const root = {
      get innerHTML() { return rootHtml; },
      set innerHTML(v) {
        rootHtml = v;
        parts['.cast-stage'] = v.includes('cast-stage') ? {} : null;
      },
      querySelector: sel => parts[sel] ?? null,
    };

    const receiver = createTvReceiver({ root, doc, win: {} });
    receiver.applyPayload({ active: false, theme: 'stage', lang: 'en' });
    assert.ok(root.innerHTML.includes('cast-idle'));
    assert.ok(classSet.has('t-stage'));

    receiver.applyPayload(buildTvPayload({
      match: {
        id: 'm42',
        gameId: 'x01',
        players: ['Sam', 'Alex'],
        opts: { start: 501, legs: 3 },
        log: [
          { t: 'dart', seg: 20, mult: 3, x: 0, y: 103 },
          { t: 'dart', seg: 20, mult: 3, x: 1, y: 102 },
        ],
      },
      flags: ['🏴󠁧󠁢󠁥󠁮󠁧󠁿', ''],
      theme: 'stage',
      lang: 'en',
    }));

    assert.ok(parts['.cast-left'].innerHTML.includes('381'), 'shows active remaining score 501 - 120 = 381');
    assert.ok(parts['.cast-left'].innerHTML.includes('T20'), 'shows thrown dart slots');
    assert.ok(parts['.cast-tvbar'].innerHTML.includes('Sam') && parts['.cast-tvbar'].innerHTML.includes('Alex'));
    assert.ok(parts['.cast-tvbar'].innerHTML.includes('381'));
    const golf = { id: 'golfBot', gameId: 'golf', players: ['Sam', 'Bot'], opts: { holes: 9 },
      log: [{ t: 'dart', seg: 1, mult: 2 }] };
    receiver.applyPayload(buildTvPayload({ match: golf }));
    golf.log.push({ t: 'dart', seg: 1, mult: 2, src: 'bot' });
    receiver.applyPayload(buildTvPayload({ match: golf }));
    assert.match(parts['.cast-left'].innerHTML, /sport-shots[\s\S]*Hole-in-one![\s\S]*turn-summary[\s\S]*Score recorded/);
    assert.match(parts['.cast-left'].innerHTML, /Sam · Hole 2 · Aim at 2/);
    assert.match(parts['.cast-left'].innerHTML, /Hole 1 \/ 9.*Target 1/);
    for (let hole = 2; hole <= 9; hole++) {
      golf.log.push({ t: 'dart', seg: hole, mult: 2 }, { t: 'dart', seg: hole, mult: 2, src: 'bot' });
    }
    receiver.applyPayload(buildTvPayload({ match: golf }));
    assert.equal(parts['.cast-summary-wrap'].innerHTML, '');
    receiver.applyPayload(buildTvPayload({ match: golf, opts: { sportStats: true } }));
    assert.match(parts['.cast-summary-wrap'].innerHTML, /Match stats/);
    const footy = { id: 'quarter', gameId: 'aussie-rules', players: ['Sam', 'Alex'], opts: {},
      log: Array(5).fill({ t: 'dart', seg: 0, mult: 0 }) };
    receiver.applyPayload(buildTvPayload({ match: footy }));
    footy.log.push({ t: 'dart', seg: 20, mult: 1 });
    receiver.applyPayload(buildTvPayload({ match: footy }));
    assert.doesNotMatch(parts['.cast-left'].innerHTML, /Quarter time/);
    t.mock.timers.tick(1000);
    assert.match(parts['.cast-left'].innerHTML, /Quarter 1 \/ 4[\s\S]*Quarter time[\s\S]*Quarter 2 starts/);
    const sumo = { id: 'bout', gameId: 'sumo', players: ['Jess', 'Sofia'], opts: { boutRounds: 8 },
      log: Array(5).fill({ t: 'dart', seg: 20, mult: 1 }) };
    receiver.applyPayload(buildTvPayload({ match: sumo }));
    sumo.log.push({ t: 'dart', seg: 20, mult: 1 });
    receiver.applyPayload(buildTvPayload({ match: sumo }));
    t.mock.timers.tick(1000);
    assert.match(parts['.cast-left'].innerHTML, /Round 1 \/ 8[\s\S]*60 · Steps \+3/);
    assert.doesNotMatch(parts['.cast-left'].innerHTML, /This visit · 0 points/);
    const push = { ...sumo, id: 'push', log: [{ t: 'dart', seg: 19, mult: 1 }] };
    receiver.applyPayload(buildTvPayload({ match: push }));
    assert.match(parts['.cast-left'].innerHTML, /Score 1\+ for next step[\s\S]*Try Single 20/);
    receiver.applyPayload(buildTvPayload({ match: push, opts: { checkouts: false } }));
    assert.doesNotMatch(parts['.cast-left'].innerHTML, /Try Single/);
    const curling = { id: 'ice', gameId: 'curling', players: ['Jack', 'Jill'], opts: { ends: 8 },
      log: Array(5).fill({ t: 'dart', seg: 0, mult: 0 }) };
    receiver.applyPayload(buildTvPayload({ match: curling }));
    curling.log.push({ t: 'dart', seg: 0, mult: 0 });
    receiver.applyPayload(buildTvPayload({ match: curling }));
    t.mock.timers.tick(1000);
    assert.match(parts['.cast-left'].innerHTML, /End 1 \/ 8.*End complete/);
    assert.match(parts['.cast-left'].innerHTML, /Blank end/);
    t.mock.timers.tick(3500);
    assert.match(parts['.cast-left'].innerHTML, /End 2 \/ 8.*6 stones left/);
    receiver.destroy();
  });
});
