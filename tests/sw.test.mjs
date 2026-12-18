// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The service worker's list of files to keep (web/sw.js, FILES): every module the app
// loads as it starts has to be in it, or an installed app opened with no network, before
// it has ever loaded that module, has a hole in it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '../web');
const read = f => readFileSync(join(web, f), 'utf8');
// What a module imports as it loads: import ... from './x.js', import './x.js', export ... from './x.js'.
const imports = src => [...src.matchAll(/^\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm)].map(m => m[1]);

// Every module reached from the page's own scripts (index.html), by path from web/.
function loaded() {
  const todo = [...read('index.html').matchAll(/<script[^>]*\ssrc="([^"]+\.js)"/g)].map(m => m[1]), seen = new Set();
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    // With / between folders on every computer: Windows' own paths have \, and sw.js's list doesn't.
    for (const spec of imports(read(f))) todo.push(relative(web, resolve(web, dirname(f), spec)).split(sep).join('/'));
  }
  return [...seen].sort();
}

test('service worker: every module the app starts with is kept for when there is no network', () => {
  const kept = new Set([...read('sw.js').match(/const FILES = \[([^]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]));
  const all = loaded();
  assert.ok(all.includes('screens/tournament.js') && all.includes('games/x01.js'), 'the walk finds the app\'s modules');
  assert.deepEqual(all.filter(f => !kept.has(f)), []);
  assert.ok(kept.has('flags/flag-icons.min.css'), 'the local flag stylesheet is available offline');
  assert.deepEqual([...kept].filter(f => f.startsWith('arcade/')), [], 'arcade assets stay out of the main pre-cache');
  assert.deepEqual(all.filter(f => f.startsWith('arcade/')), [], 'arcade modules are loaded lazily, not statically at start');
});

test('service worker: lazy ARCADE_FILES covers every arcade script and vendored 3D module', () => {
  const arcadeKept = new Set([...read('sw.js').match(/const ARCADE_FILES = \[([^]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]));
  const vendor = readdirSync(join(web, 'arcade/vendor')).filter(f => f.endsWith('.js')).map(f => `arcade/vendor/${f}`);
  const scripts = readdirSync(join(web, 'arcade')).filter(f => f.endsWith('.js')).map(f => `arcade/${f}`);
  assert.deepEqual([...scripts, ...vendor].filter(f => !arcadeKept.has(f)), []);
});

test('checkout video streams bypass the service worker cache on playback and seek', async () => {
  const { runInNewContext } = await import('node:vm');
  const handlers = {};
  const location = new URL('https://example.org/sw.js');
  runInNewContext(read('sw.js'), {
    URL, location, self: { addEventListener: (name, fn) => { handlers[name] = fn; } },
  });
  for (const ext of ['mp4', 'webm']) {
    const path = 'shots/live-checkout.' + ext;
    for (const page of ['home.html', 'screens/landing.js']) assert.ok(read(page).includes(path));
    assert.ok(readFileSync(join(web, path)).length > 0);
    for (const destination of ['video', '']) {
      const request = { url: new URL(path, location).href, method: 'GET', destination };
      handlers.fetch({ request, respondWith: assert.fail, waitUntil: assert.fail });
    }
  }
});
