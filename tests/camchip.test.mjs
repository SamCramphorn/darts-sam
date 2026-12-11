// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/camchip.test.mjs
// The game's camera chip label, its status sheet, and that the chip alone never pauses (web/camchip.js, web/app.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { camChipLabel, camStatusSheet } = await import('../web/camchip.js');

const cams = [{ id: 0, name: 'Left' }, { id: 1, name: 'Right' }];
const on = { auto: true, paused: false, cameras: cams, lineup: [] };

test('chip label per state', () => {
  assert.equal(camChipLabel(on), 'Scoring');
  assert.equal(camChipLabel({ ...on, paused: true }), 'Paused');
  assert.equal(camChipLabel({ ...on, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ ...on, paused: true, lineup: [cams[1]] }), 'Needs line-up');
  assert.equal(camChipLabel({ auto: false }), null);
});

test('sheet has a labelled pause or resume button, close, and per-camera line-up need', () => {
  const html = camStatusSheet({ ...on, lineup: [cams[1]] });
  assert.match(html, /data-act="cam-sheet-toggle">Pause scoring</);
  assert.match(html, /data-act="cam-sheet-close">Close</);
  assert.match(html, /<li class="ok">.*Left.*Lined up/);
  assert.match(html, /<li class="warn">.*Right.*Needs line-up/);
  assert.match(camStatusSheet({ ...on, paused: true }), /data-act="cam-sheet-toggle">Resume scoring</);
});

test('the chip action alone never pauses; only the sheet button does', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const quick = src.slice(src.indexOf("case 'cam-quick':"), src.indexOf("case 'cam-sheet-toggle':"));
  assert.ok(quick.includes('camStatusSheet'));
  assert.ok(!/setAutoScore|scoringPaused/.test(quick.slice(0, quick.indexOf('camScreen.adding'))));
  assert.match(src.slice(src.indexOf("case 'cam-sheet-toggle':"), src.indexOf("case 'cam-sheet-close':")), /setAutoScore\(!autoScoreOn\(\)\)/);
});
