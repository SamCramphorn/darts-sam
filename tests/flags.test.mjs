// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { flagCodeFor, flagHtmlFor } from '../web/flags.js';

test('flag icons use country codes and the flag-icons CSS classes', () => {
  assert.equal(flagCodeFor('AU'), 'au');
  assert.equal(flagHtmlFor('AU'), '<span class="flag fi fi-au" aria-hidden="true"></span>');
  assert.equal(flagHtmlFor('gb-eng'), '<span class="flag fi fi-gb-eng" aria-hidden="true"></span>');
  assert.equal(flagHtmlFor('gb-nir'), '<span class="flag fi fi-gb-nir" aria-hidden="true"></span>');
  assert.equal(flagHtmlFor('gb-sct'), '<span class="flag fi fi-gb-sct" aria-hidden="true"></span>');
  assert.equal(flagHtmlFor('gb-wls'), '<span class="flag fi fi-gb-wls" aria-hidden="true"></span>');
});

test('legacy saved emoji flags resolve to SVG flag classes', () => {
  assert.equal(flagCodeFor('🇳🇱'), 'nl');
  assert.equal(flagCodeFor('🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}'), 'gb-eng');
  assert.equal(flagHtmlFor('🇬🇧'), '<span class="flag fi fi-gb" aria-hidden="true"></span>');
});

test('empty or invalid flags render nothing', () => {
  assert.equal(flagCodeFor(''), '');
  assert.equal(flagHtmlFor('<img src=x onerror=alert(1)>'), '');
});
