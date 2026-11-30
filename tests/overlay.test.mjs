// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./app/hooks.mjs', import.meta.url);

Object.assign(globalThis, {
  window: globalThis,
  history: { state: null, pushState() {}, replaceState() {}, go() {}, back() {} },
  addEventListener() {},
  location: { host: '', hash: '#/', protocol: 'http:', origin: '', pathname: '/' },
  localStorage: { getItem: () => null, setItem() {} },
  document: {
    getElementById: () => ({ innerHTML: '', addEventListener() {}, querySelectorAll: () => [], querySelector: () => null }),
    querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
    documentElement: {}, body: {}, hidden: false, activeElement: null,
  },
  setInterval: () => 0,
});
globalThis.navigator ??= {};

const { parseOverlayOpts } = await import('../web/screens/overlay.js');

describe('OBS live scoreboard overlay', () => {
  it('parses position, compact, idle, and theme options from hash query string', () => {
    assert.deepEqual(parseOverlayOpts('#/overlay'), { pos: 'bottom', compact: false, idle: false, theme: '' });
    assert.deepEqual(parseOverlayOpts('#/overlay?pos=top&compact=1&idle=1&theme=stage'), {
      pos: 'top', compact: true, idle: true, theme: 'stage',
    });
    assert.deepEqual(parseOverlayOpts('#/overlay?pos=left&theme=unknown'), {
      pos: 'bottom', compact: false, idle: false, theme: '',
    });
  });
});
