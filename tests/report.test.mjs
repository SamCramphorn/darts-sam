// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// What a problem report says of the game (web/screens/report.js): never who is playing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const NAMES = /Ann|Zoë/;
const game = { gameId: 'x01', id: 'm1', players: ['Ann', 'Zoë'], opts: { start: 501, out: 'double', legs: 1, sets: 1, teamNames: ['Annie\'s lot', ''] },
  log: [{ t: 'dart', seg: 20, mult: 3 }] };
const S = globalThis.__report = { match: game, byPhone: false, app: null };
const box = { dataset: {}, remove() {}, querySelector: () => null };
globalThis.document = { addEventListener() {}, createElement: () => box, body: { appendChild: b => b } };

// The engine and the board are the real ones; the app is a stand-in that keeps what it is asked to send.
const APP = `const S = globalThis.__report;
  export const match = S.match, account = {}, connected = true, cameraCount = 0, esc = String, machine = () => 'server';
  export const tracker = { track() {}, flush() {} };
  export const phone = { scoring: () => S.byPhone, report: app => { S.app = app; } };
  export const api = async (path, method, body) => { S.app = body.app; return { id: 'r1', looks: [], now: { cameras: {} } }; };`;
const loader = `
const STANDINS = ${JSON.stringify({ '../app.js': APP, './sharing.js': 'export const share = null;' })};
export async function resolve(spec, ctx, next) {
  if (!/\\/screens\\/report\\.js$/.test(ctx.parentURL ?? '') || !STANDINS[spec]) return next(spec, ctx);
  return { url: 'data:text/javascript,' + encodeURIComponent(STANDINS[spec]), shortCircuit: true };
}`;
register('data:text/javascript,' + encodeURIComponent(loader));
const { reportProblem } = await import('../web/screens/report.js');

for (const byPhone of [true, false]) {
  test(`a report made with ${byPhone ? "this phone's camera" : 'the cameras'} says nobody's name`, async () => {
    Object.assign(S, { byPhone, app: null });
    await reportProblem();
    assert.deepEqual(S.app.players, ['Player 1', 'Player 2']);
    assert.doesNotMatch(JSON.stringify(S.app), NAMES);
    assert.deepEqual([S.app.match, S.app.game, S.app.opts.start, S.app.throwing, S.app.log.length], ['m1', 'x01', 501, 0, 1]);
    assert.equal(game.opts.teamNames[0], "Annie's lot", 'the game itself keeps them');
  });
}
