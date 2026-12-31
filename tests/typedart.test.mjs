// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { typeKey, typedDart } from '../web/typedart.js';

const type = (keys, opts) => [...keys].reduce((text, key) => typeKey(text, key, opts) ?? text, '');

test('typedart: a bed is typed with the keys a player would use', () => {
  assert.deepEqual(typedDart(type('20')), { seg: 20, mult: 1 });
  assert.deepEqual(typedDart(type('t20')), { seg: 20, mult: 3 });
  assert.deepEqual(typedDart(type('D16')), { seg: 16, mult: 2 });
  assert.deepEqual(typedDart(type('25')), { seg: 25, mult: 1 });
  assert.deepEqual(typedDart(type('d25')), { seg: 25, mult: 2 });
  assert.deepEqual(typedDart(type('50')), { seg: 25, mult: 2 });
  assert.deepEqual(typedDart(type('bull')), { seg: 25, mult: 2 });
  assert.deepEqual(typedDart(type('0')), { seg: 0, mult: 0, src: 'miss' });
});

test('typedart: what is not on the board is not a dart', () => {
  for (const text of ['', 'T', 'D', 'B', 'BUL', '21', '99', 'T25', 'D50', 'T0']) assert.equal(typedDart(text), null, text);
});

test('typedart: other shortcuts are left alone until a dart is begun, and wait once it is', () => {
  for (const key of ['m', 'n', 'z', 'p', 's', 'v', ' ', 'Enter', 'Backspace', 'Tab', 'ArrowUp']) assert.equal(typeKey('', key), null, key);
  assert.equal(typeKey('', 'b', { bust: true }), null);  // Bust
  assert.equal(typeKey('', 'b'), 'B');
  assert.equal(typeKey('2', 'm'), '2');
  assert.equal(typeKey('20', '5'), '20');
  assert.equal(typeKey('2', 'Enter'), null);
});
