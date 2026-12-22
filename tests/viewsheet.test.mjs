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

test('View sheet restores focus to opener on close and keeps option focus when re-invoked', t => {
  let active = null;
  const focusLog = [];
  const doc = {
    get activeElement() { return active; },
    set activeElement(v) { active = v; },
  };
  const oldDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true });
  t.after(() => oldDoc ? Object.defineProperty(globalThis, 'document', oldDoc) : delete globalThis.document);

  const makeBtn = (name, act = null, inside = false) => ({
    name,
    isConnected: true,
    getAttribute: k => (k === 'data-act' ? act : null),
    closest: sel => (sel === '.view-sheet' && inside ? {} : null),
    focus() { focusLog.push(this.name); active = this; },
  });

  const opener = makeBtn('view-open', 'view-open', false);
  let sheetOpen = false;
  let sheetBtns = {};
  const root = {
    insertAdjacentHTML(_w, h) {
      sheetOpen = true;
      sheetBtns = { close: makeBtn('close', 'view-close', true) };
      for (const m of h.matchAll(/data-act="([^"]+)"/g)) {
        if (m[1] !== 'view-close') sheetBtns[m[1]] = makeBtn(m[1], m[1], true);
      }
    },
    querySelector(sel) {
      if (!sheetOpen) return null;
      if (sel === '.view-sheet-back') return { remove() { sheetOpen = false; sheetBtns = {}; } };
      if (sel === '.view-sheet .modal-actions button') return sheetBtns.close;
      const m = sel.match(/\[data-act="([^"]+)"\]/);
      return m ? sheetBtns[m[1]] ?? null : null;
    },
  };

  // Focus starts on opener; opening moves focus to Close
  active = opener;
  openViewSheet(root, '<button data-act="tv">TV view: off</button><button data-act="simple">Simple: off</button>');
  assert.equal(focusLog.at(-1), 'close');

  // User activates an option inside the sheet; re-invoking openViewSheet keeps focus on that [data-act]
  sheetBtns.tv.focus();
  openViewSheet(root, '<button data-act="tv">TV view: on</button><button data-act="simple">Simple: off</button>');
  assert.equal(focusLog.at(-1), 'tv');
  assert.equal(active, sheetBtns.tv);

  // Closing restores focus to original opener
  assert.equal(closeViewSheet(root), true);
  assert.equal(focusLog.at(-1), 'view-open');
  assert.equal(active, opener);

  // If opener was detached before closing, do not focus it
  focusLog.length = 0;
  const detachedOpener = makeBtn('detached', 'view-open', false);
  active = detachedOpener;
  openViewSheet(root, '<button data-act="tv">TV view: off</button>');
  detachedOpener.isConnected = false;
  assert.equal(closeViewSheet(root), true);
  assert.deepEqual(focusLog, ['close']);
});
