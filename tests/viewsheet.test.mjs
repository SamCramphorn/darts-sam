// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/viewsheet.test.mjs
// The in-game View sheet (web/camchip.js): opening adds it; the backdrop, Close and Escape's closeViewSheet remove it.
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { openViewSheet, closeViewSheet, viewSheetTap } = await import('../web/camchip.js');

// a stand-in app element: one sheet at most, as insertAdjacentHTML puts it
const rootOf = () => {
  const root = { html: '', insertAdjacentHTML(_w, h) { root.html += h; }, querySelector: () => (root.html ? { remove() { root.html = ''; } } : null) };
  return root;
};
const target = (inside, close) => ({ closest: sel => (sel === '.view-sheet' ? inside : close ? {} : null) });

test('open adds the sheet with its options and a Close button', () => {
  const root = rootOf();
  openViewSheet(root, '<button data-act="tv">TV view: off</button>');
  assert.match(root.html, /view-sheet-back/);
  assert.match(root.html, /TV view: off/);
  assert.match(root.html, /data-act="view-close">Close</);
});
test('opening twice keeps one sheet', () => {
  const root = rootOf();
  openViewSheet(root, 'a'); openViewSheet(root, 'b');
  assert.equal(root.html.split('class="cam-sheet-back view-sheet-back modal"').length - 1, 1);
  assert.match(root.html, />b</);
  assert.doesNotMatch(root.html, />a</);
});
test('backdrop tap and Close close it; a tap inside the card does not', () => {
  const root = rootOf();
  openViewSheet(root, 'x');
  assert.equal(viewSheetTap(root, target(true, false)), false);
  assert.ok(root.html);
  assert.equal(viewSheetTap(root, target(true, true)), true);
  assert.equal(root.html, '');
  openViewSheet(root, 'x');
  assert.equal(viewSheetTap(root, target(false, false)), true);
  assert.equal(root.html, '');
});
test('Escape closes it (closeViewSheet) and says whether one was open', () => {
  const root = rootOf();
  assert.equal(closeViewSheet(root), false);
  openViewSheet(root, 'x');
  assert.equal(closeViewSheet(root), true);
  assert.equal(root.html, '');
});
