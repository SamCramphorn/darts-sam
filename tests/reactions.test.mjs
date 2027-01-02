import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { compute } from '../web/engine.js';
import { allowed, reactionFor } from '../web/reactions.js';

const d = s => s === 'Miss' ? { t: 'dart', seg: 0, mult: 0 }
  : s === 'Bull' ? { t: 'dart', seg: 25, mult: 2 }
    : { t: 'dart', seg: Number(s.replace(/^[DT]/, '')), mult: s[0] === 'T' ? 3 : s[0] === 'D' ? 2 : 1 };
const game = (log, opts = {}) => compute({ id: 'm', gameId: 'x01', players: ['A', 'B'], opts: { start: 501, out: 'double', legs: 3, ...opts }, log });
// The reaction to the last of `events`, after the ones before it.
const react = (events, opts) => reactionFor(game(events.slice(0, -1), opts), game(events, opts), events.at(-1));
const clip = (darts, opts) => react(darts.split(' ').map(d), opts)?.clip ?? null;

test('reaction clips: the score of a finished visit picks the clip', () => {
  assert.equal(clip('T20 T20 T20'), '180');
  assert.equal(clip('T20 T20 D20'), '160');
  assert.equal(clip('20 5 1'), '26');
  assert.equal(clip('T20 1 5'), '66');
  assert.equal(clip('T20 T5 T1'), 'champagne');
  assert.equal(clip('Miss Miss Miss'), 'miss');
  assert.equal(clip('T20 D20 20'), 'shanghai');
  assert.equal(clip('T20 T20'), null, 'nothing until the visit is over');
  assert.equal(react([{ t: 'visit', total: 100 }])?.clip, '100');
});

test('reaction clips: finishes, busts and missed doubles', () => {
  assert.equal(clip('T20 T20 Bull', { start: 170 }), '170');
  assert.equal(clip('D20', { start: 40 }), 'gameshot');
  assert.equal(clip('D20', { start: 40, legs: 1 }), 'matchwon');
  assert.equal(clip('T20', { start: 40 }), 'bust');
  assert.equal(clip('20 10 Miss', { start: 40 }), 'double');
});

test('reaction clips: off shows nothing, and the teasing ones are rationed', () => {
  const big = { clip: '180', big: true, player: 0 }, tease = { clip: '26', big: false, player: 0 };
  assert.equal(allowed(big, undefined, 'a', 0), false);
  assert.equal(allowed(tease, 'big', 'a', 0), false);
  assert.equal(allowed(big, 'big', 'a', 0), true);
  assert.equal(allowed(tease, 'all', 'a', 0), true);
  assert.equal(allowed({ ...tease, clip: 'miss' }, 'all', 'a', 0), false, 'one a player a leg');
  assert.equal(allowed(tease, 'all', 'a', 12), false, 'not the same one twice in a match');
  assert.equal(allowed(tease, 'all', 'b', 0), true);
});

test('reaction clips: every clip the rules can pick is there', () => {
  const names = ['100', '120', '121', '135', '140', '150', '160', '162', '167', '170', '171', '174', '177', '180', '3', '11', '22', '26', '45', '57', '66', '88', '99', '111',
    'tonplus', 'champagne', 'ninedarter', 'highfinish', 'matchwon', 'gameshot', 'shanghai', 'bust', 'miss', 'threeinabed', 'double', 'madhouse', 'basement', 'tops', 'bull', '25', 'low'];
  for (const n of names) assert.ok(existsSync(new URL(`../web/clips/${n}.mp4`, import.meta.url)), n);
});
