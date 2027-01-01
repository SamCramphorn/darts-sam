// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// tools/banter_manifest.mjs: the list of lines for whoever records Career's opponents.
import test from 'node:test';
import assert from 'node:assert/strict';
import { manifest, table } from '../tools/banter_manifest.mjs';

const { OPPONENT_LINES } = await import('../web/banterlines.js');
const { createOpponents, lineClip } = await import('../web/opponents.js');
const none = () => false;

test('the manifest has every line of every opponent once, with its mood, its words and its own file', () => {
  const all = manifest({ recorded: none }), lines = all.flatMap(o => o.lines);
  assert.equal(all.length, 30);
  assert.equal(lines.length, Object.values(OPPONENT_LINES).flatMap(o => Object.values(o.lines).flat()).length);
  assert.equal(new Set(lines.map(l => l.clip)).size, lines.length, 'no two lines share a file');
  for (const l of lines) {
    assert.match(l.clip, /^audio\/banter\/p\d\d\/[a-zA-Z]+-\d+\.mp3$/);
    assert.match(l.mood, /^(gloating|rueful|friendly|needled|impressed)$/);
    assert.doesNotMatch(l.text, /[{}\t\n]|^[grfni][:*] /, l.text);
  }
});

test('a line in the manifest is the one the app plays that file for', () => {
  const o = createOpponents({ store: { get: (k, d) => d, set() {} }, lines: () => OPPONENT_LINES, failed: none }), wim = manifest({ who: ['Wim'], recorded: none })[0];
  assert.equal(wim.id, 'p10');
  const { list } = o.lines({ proId: 'p10' }, 'botBust');
  assert.deepEqual(wim.lines.filter(l => l.situation === 'botBust').map(l => [l.text, l.clip]), list.map((text, i) => [text.replace(', {name}', ''), lineClip('p10', 'botBust', i)]));
});

test('it can list only some opponents, and only what is not recorded yet', () => {
  assert.deepEqual(manifest({ who: ['p29', 'arthur'], recorded: none }).map(o => o.name), ['Viktor', 'Arthur']);
  assert.throws(() => manifest({ who: ['nobody'] }), /no such opponent: nobody/);
  const left = manifest({ who: ['p29'], missing: true, recorded: clip => !clip.endsWith('/intro-0.mp3') });
  assert.deepEqual(left[0].lines.map(l => l.clip), ['audio/banter/p29/intro-0.mp3']);
  const rows = table(left).split('\n').map(r => r.split('\t'));
  assert.deepEqual(rows, [['opponent', 'situation', 'mood', 'line', 'recording'], ['p29 Viktor', 'intro', 'friendly', 'You first.', 'audio/banter/p29/intro-0.mp3']]);
});
