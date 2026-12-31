// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The code from a pair link (web/pairkeep.js): read from the address, kept ten minutes across a
// reload and a sign-in, and only ever claimed by Connect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP_MS, claimPairCode, cupCodeIn, dropGoing, dropPairCode, keepGoing, keepPairCode, keptGoing, keptPairCode, leagueCodeIn, pageIn, pairCodeIn, roomCodeIn } from '../web/pairkeep.js';

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), m }; };
const T0 = 1_000_000;

test('the code is read from #/pair/<6 letters or digits> and nothing else', () => {
  assert.equal(pairCodeIn('#/pair/abc234'), 'ABC234');
  assert.equal(pairCodeIn('#/pair/ABC234/'), 'ABC234');
  for (const bad of ['#/pair/ABC23', '#/pair/ABC2345', '#/pair/AB-234', '#/cameras', '', undefined]) assert.equal(pairCodeIn(bad), '');
});

test('signed out: the code survives a reload and comes back after sign-in', () => {
  const tab = memory();  // sessionStorage lives as long as the tab
  keepPairCode(tab, 'ABC234', T0);
  assert.equal(keptPairCode(tab, T0 + 5 * 60 * 1000), 'ABC234', 'restored at start-up, five minutes later');
  assert.equal(keptPairCode(tab, T0 + 9 * 60 * 1000), 'ABC234', 'and still there after the sign-in');
});

test('a code older than 10 minutes is dropped, and so is one dated in the future', () => {
  const tab = memory();
  keepPairCode(tab, 'ABC234', T0);
  assert.equal(keptPairCode(tab, T0 + KEEP_MS), '');
  assert.equal(tab.m.size, 0);
  keepPairCode(tab, 'ABC234', T0 + 1000);
  assert.equal(keptPairCode(tab, T0), '');
  assert.equal(keptPairCode(memory(), T0), '', 'nothing kept');
});

test('storage that refuses is no failure', () => {
  const refuses = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem: () => { throw new Error('no'); } };
  keepPairCode(refuses, 'ABC234', T0);
  assert.equal(keptPairCode(refuses, T0), '');
  dropPairCode(refuses);
});

test('Connect claims once, and uses the kept code up', async () => {
  const tab = memory(), calls = [];
  keepPairCode(tab, 'ABC234', T0);
  const r = await claimPairCode(async (...a) => { calls.push(a); return { ok: true }; }, tab, 'ABC234');
  assert.deepEqual(r, { kind: 'ok' });
  assert.deepEqual(calls, [['/api/pair/claim', 'POST', { code: 'ABC234' }]]);
  assert.equal(keptPairCode(tab, T0), '');
});

test('an expired or wrong code (404) gives the server message and clears the kept code', async () => {
  const tab = memory();
  keepPairCode(tab, 'ABC234', T0);
  const r = await claimPairCode(async () => { throw Object.assign(new Error("That code isn't right, or it has run out."), { status: 404 }); }, tab, 'ABC234');
  assert.deepEqual(r, { kind: 'gone', message: "That code isn't right, or it has run out." });
  assert.equal(keptPairCode(tab, T0), '');
});

test('signed out or a network failure keeps the code for another try', async () => {
  const tab = memory();
  keepPairCode(tab, 'ABC234', T0);
  assert.deepEqual(await claimPairCode(async () => { throw Object.assign(new Error('x'), { signedOut: true }); }, tab, 'ABC234'), { kind: 'signedout' });
  assert.equal((await claimPairCode(async () => { throw new Error('offline'); }, tab, 'ABC234')).kind, 'error');
  assert.equal(keptPairCode(tab, T0), 'ABC234');
});

test('opening a link never claims: only pairkeep.js names the claim route, and only Connect calls it', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const files = ['web/app.js', ...readdirSync('web/screens').map(f => 'web/screens/' + f), 'web/pairkeep.js'];
  const named = files.filter(f => readFileSync(f, 'utf8').includes('/api/pair/claim'));
  assert.deepEqual(named, ['web/pairkeep.js']);
  const cams = readFileSync('web/screens/cameras.js', 'utf8');
  assert.equal(cams.match(/claimPairCode\(/g).length, 1, 'one caller');
  assert.match(cams.match(/export async function pairCameras[\s\S]*?claimPairCode\(/)[0], /pairCameras/);
});

test('where they were going is kept through signing up, apart from a pair code', () => {
  assert.equal(roomCodeIn('#/online/join/spm-qm5'), 'SPMQM5');
  assert.equal(roomCodeIn('#/online/join/SPMQM5'), 'SPMQM5');
  for (const bad of ['#/online', '#/online/room/SPMQM5', '#/online/join/SPM', undefined]) assert.equal(roomCodeIn(bad), '');
  const tab = memory();
  keepPairCode(tab, 'ABC234', T0);
  assert.equal(cupCodeIn('#/tournament/join/abc234'), 'ABC234');
  keepGoing(tab, { cup: 'ABC234' }, T0);
  assert.deepEqual(keptGoing(tab, T0), { screen: 'tournament', cup: { view: 'join', code: 'ABC234' } });
  keepGoing(tab, { league: leagueCodeIn('#/league/join/abc234') }, T0);
  assert.deepEqual(keptGoing(tab, T0), { screen: 'tournament', league: { view: 'join', code: 'ABC234' } });
  keepGoing(tab, { page: 'cups' }, T0);
  assert.deepEqual(keptGoing(tab, T0), { screen: 'tournament', cup: { view: 'list' } });
  keepGoing(tab, { room: 'SPMQM5' }, T0);  // the latest is the one
  assert.deepEqual(keptGoing(tab, T0 + 5 * 60 * 1000), { screen: 'online', joinCode: 'SPMQM5' });
  assert.equal(keptGoing(tab, T0 + KEEP_MS), null, 'only for so long');
  assert.deepEqual(['#/online', '#/tournament/online', '#/tournament/online/7', '#/online/join/SPMQM5', '#/tournament', ''].map(pageIn), ['online', 'cups', 'cups', '', '', '']);
  keepGoing(tab, { page: 'online' }, T0);
  assert.deepEqual(keptGoing(tab, T0), { screen: 'online' });
  dropGoing(tab);
  assert.equal(keptGoing(tab, T0), null);
  assert.equal(keptPairCode(tab, T0), 'ABC234');
});
