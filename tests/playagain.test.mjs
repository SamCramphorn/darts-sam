// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// "Play again" goes by the last answer to "Who throws first?" (web/screens/start.js), and
// the game-over screen's "Change" asks again. Over the stand-ins in tests/tourscreen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./tourscreen/hooks.mjs', import.meta.url);
const listeners = {}, asked = [];
globalThis.document = {
  addEventListener(type, f) { (listeners[type] ??= []).push(f); },
  body: { appendChild: e => { asked.push(e); return e; } },
  createElement: () => ({ dataset: {}, remove() {}, querySelector: () => ({ focus() {} }) }),
  querySelector: () => null,
  getElementById: () => null,
};
const B = await import('../web/screens/start.js');
const app = await import('./tourscreen/app.mjs');

const click = (selector, dataset = {}) => listeners.click.forEach(f => f({ target: { closest: s => (s.includes(selector) ? { dataset } : null) } }));
const play = { gameId: 'x01', ids: [1, 2], opts: { start: 301, out: 'straight' } };
function ready(first) {
  app.store.set('players', [{ id: 1, name: 'Sam' }, { id: 2, name: 'Phil' }]);
  app.loadPlayers();
  app.setMatch(null);
  asked.length = 0;
  app.setup.first = first;
  app.setup.players = [1, 2];
}

test('Local rematches cycle the actual order, including a bot and a bull-off starter', () => {
  ready('bull');
  const game = { ...play, gameId: 'sumo', ids: [1, app.BOT], opts: {} };
  B.startMatch('start', game, [app.BOT, 1]);
  const bot = app.match.playerIds[0];
  B.askFirst('rematch', game);
  assert.deepEqual(app.match.playerIds, [1, bot]);
  B.askFirst('rematch', game);
  assert.deepEqual(app.match.playerIds, [bot, 1]);
  assert.equal(asked.length, 0);
});

test('Doubles rotate all four starters without swapping sides', () => {
  ready('random');
  app.store.set('players', [1, 2, 3, 4].map(id => ({ id, name: String(id) })));
  app.loadPlayers();
  const game = { gameId: 'golf', ids: [1, 2, 3, 4], opts: { teams: [0, 0, 1, 1] } };
  B.startMatch('start', game, [4, 2, 3, 1]);
  for (const first of [2, 3, 1, 4]) {
    B.askFirst('rematch', game);
    assert.equal(app.match.playerIds[0], first);
    assert.deepEqual(app.match.opts.teams, app.match.playerIds.map(id => Number(id > 2)));
  }
});

test('Play again starts by the remembered answer, without asking', () => {
  ready('random');
  B.askFirst('rematch', play);
  assert.equal(asked.length, 0, 'no question');
  assert.deepEqual(app.match.playerIds, [1, 2]);
});

test('Play again asks when nothing is remembered yet, and Start from the menu always asks', () => {
  ready(null);
  B.askFirst('rematch', play);
  assert.equal(asked.length, 1);
  assert.equal(app.match, null);
  B.closeFirst();
  ready('random');
  B.askFirst('start', play);
  assert.equal(asked.length, 1);
  B.closeFirst();
});

test('"Change" on the game-over screen asks again, and the answer is the next one remembered', () => {
  ready('bull');
  click('[data-act="rematch-ask"]');
  assert.equal(asked.length, 1, 'the question is up');
  assert.equal(asked[0].dataset.act, 'rematch', 'as a Play again, so that Back returns to the game');
  click('[data-first]', { first: 'random' });
  assert.equal(app.setup.first, 'random');
  assert.deepEqual(app.match.playerIds, [1, 2]);
});

test('"Change" with fewer than two seated on the menu starts, without a question or a bull', () => {
  ready('bull');
  app.setup.players = [1];
  click('[data-act="rematch-ask"]');
  assert.equal(asked.length, 0);
  assert.deepEqual(app.match.playerIds, [1]);
});
