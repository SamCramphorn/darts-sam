// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What a screen reader is told, read out of the source.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const web = new URL('../web/', import.meta.url);
const sources = ['app.js', ...fs.readdirSync(new URL('screens/', web)).filter(f => f.endsWith('.js')).map(f => `screens/${f}`)]
  .map(f => [f, fs.readFileSync(new URL(f, web), 'utf8')]);

test('a button lit as the chosen one says so to a screen reader too', () => {
  const SAID_BY_ITS_WORDS = /data-act="(?:online-ready|sfx-toggle|mic-toggle)"/;  // (the label itself says what it is now)
  const silent = [];
  for (const [file, source] of sources) {
    for (const [tag] of source.matchAll(/<button [^\n]*?\? 'on' : ''\}[^\n]*/g)) {
      const own = tag.slice(tag.lastIndexOf('<button', tag.indexOf("? 'on' : ''}")), tag.indexOf("? 'on' : ''}") + 160);
      if (!/aria-(?:pressed|selected|checked|current)|role="tab"/.test(own) && !SAID_BY_ITS_WORDS.test(own)) silent.push(`${file}: ${own}`);
    }
  }
  assert.deepEqual(silent, []);
});

test('a stepper says what it changes, not only More or Fewer', () => {
  for (const [file, source] of sources) assert.doesNotMatch(source, /aria-label="\$\{esc\(tr?\('(?:More|Fewer|Increase|Decrease|Easier|Harder)'\)\)\}"/, file);
});
