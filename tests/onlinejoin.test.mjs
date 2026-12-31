// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Online page's own buttons with a game open at home: the match would take its place, so it is asked about first.
// Every other screen is a stand-in that draws nothing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const page = globalThis.__page = { calls: [], ask: null, room: null };
globalThis.document = { getElementById: () => null, querySelector: () => null, activeElement: null };

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../tournament.js', '../games/index.js', '../games/zombies.js', '../engine.js', '../online.js', '../i18n.js']);
export async function resolve(spec, ctx, next) {
  const from = ctx.parentURL ?? '';
  if (/\\/web\\/screens\\/online\\.js$/.test(from) && !REAL.has(spec)) return { url: 'join-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(from), shortCircuit: true };
  if (/\\/tests\\/onlinejoin\\.test\\.mjs$/.test(from) && spec === '../web/app.js') {
    return { url: 'join-stub:///' + encodeURIComponent('../app.js') + '?from=' + encodeURIComponent(new URL('../web/screens/online.js', from).href), shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (!url.startsWith('join-stub:///')) return next(url, ctx);
  const u = new URL(url), spec = decodeURIComponent(u.pathname.slice(1));
  const found = [...readFileSync(fileURLToPath(u.searchParams.get('from')), 'utf8').matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(m => m[2] === spec);
  const special = {
    account: '{ account: { id: "ann", nickname: "Ann" }, hosted: true }', connected: 'true', screen: '"elsewhere"', settings: '{}', players: '[]', cameraCount: '0',
    store: '{ get: (k, d) => d, set() {} }', phone: '{ scoring: () => false }', $app: '{}',
    isOnlineMatch: 'm => !!m?.online?.roomId', confirmNewGame: 'go => { globalThis.__page.ask = go; }',
    online: '{ get room() { return globalThis.__page.room; }, clearNotice() {}, activeRoom: async () => null, inviteFriend: async () => true, '
      + ['createRoom', 'joinRoom', 'loadRoom'].map(f => f + ': async a => { globalThis.__page.calls.push(["' + f + '", a?.code ?? a?.gameId ?? a]); return true; }').join(', ') + ' }',
  };
  const names = found[1].split(',').map(n => n.trim()).filter(Boolean);
  return { format: 'module', shortCircuit: true, source: names.map(n => n === 'match' ? 'export let match = null;'
    : n === 'setMatch' ? 'export const setMatch = m => { match = m; };'
      : 'export const ' + n + ' = ' + (special[n] ?? '() => {}') + ';').join('\\n') };
}
`;
register('data:text/javascript,' + encodeURIComponent(loader));
const { setMatch } = await import('../web/app.js');
const { onlineAct, onlineView } = await import('../web/screens/online.js');

const home = (log = []) => ({ id: 'h1', gameId: 'x01', opts: { start: 101, legs: 1, out: 'straight' }, players: ['Ann', 'Bob'], playerIds: [1, 2], log });
const T20 = { t: 'dart', seg: 20, mult: 3 };
const ways = [
  ['online-join', { code: 'ABC234' }, ['joinRoom', 'ABC234']],
  ['online-create', {}, ['createRoom', 'x01']],
  ['online-friend-invite', { id: 'bob' }, ['createRoom', 'x01']],
  ['online-active-rejoin', {}, ['loadRoom', 'r1']],
];

for (const [act, given, call] of ways) {
  test(`${act}: a game open at home is asked about before the room is entered`, async () => {
    const press = async () => { Object.assign(page, { calls: [], ask: null }); onlineView.activeRoom = { id: 'r1' }; await onlineAct(act, given); };
    setMatch(home([T20]));
    await press();
    assert.deepEqual(page.calls, []);
    assert.equal(typeof page.ask, 'function');
    setMatch(null);  // quit it, they said
    await page.ask();
    assert.deepEqual(page.calls, [call]);

    for (const none of [null, home([T20, { t: 'dart', seg: 20, mult: 2 }, { t: 'dart', seg: 1, mult: 1 }]), { ...home(), online: { roomId: 'r9' } }]) {  // no game, one that is won, one of a room's
      setMatch(none);
      await press();
      assert.equal(page.ask, null);
      assert.deepEqual(page.calls, [call]);
    }
  });
}

test('a code that is no code is said to be, with nothing asked about the game', async () => {
  Object.assign(page, { calls: [], ask: null });
  setMatch(home([T20]));
  await onlineAct('online-join', { code: 'A' });
  assert.equal(page.ask, null);
  assert.deepEqual(page.calls, []);
});
