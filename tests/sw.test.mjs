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

test('service worker: skips caching 206 audio, returns Response.error() offline, and tolerates malformed cache URLs', async () => {
  const { runInNewContext } = await import('node:vm');
  const handlers = {};
  const location = new URL('https://example.org/sw.js');
  const buckets = new Map();
  const puts = [];
  const added = [];
  const caches = {
    open: async name => {
      if (!buckets.has(name)) {
        buckets.set(name, {
          match: async () => undefined,
          put: async (req, res) => { puts.push({ name, url: req.url, status: res.status }); },
          add: async req => { added.push({ name, url: req.url }); },
        });
      }
      return buckets.get(name);
    },
    match: async () => undefined,
  };
  let nextFetch = async () => { throw new TypeError('offline'); };
  class SwRequest extends Request {
    constructor(input, init) { super(typeof input === 'string' ? new URL(input, location.href).href : input, init); }
  }
  runInNewContext(read('sw.js'), {
    URL,
    Request: SwRequest,
    Response,
    location,
    caches,
    fetch: req => nextFetch(req),
    self: { addEventListener: (name, fn) => { handlers[name] = fn; } },
  });

  // 1. 206 partial audio response must be returned without calling cache.put()
  nextFetch = async () => new Response('part', { status: 206 });
  let pending;
  handlers.fetch({
    request: { url: 'https://example.org/audio/caller/british/score-180.mp3', method: 'GET', destination: 'audio' },
    respondWith: p => { pending = p; },
    waitUntil: () => {},
  });
  const partial = await pending;
  assert.equal(partial.status, 206);
  assert.equal(puts.length, 0);

  // 2. Offline uncached fetch in VISION, ARCADE vendor, and AUDIO returns Response.error()
  nextFetch = async () => { throw new TypeError('Failed to fetch'); };
  for (const path of [
    '/vision/pyodide/pyodide.js',
    '/arcade/vendor/three.module.min.js',
    '/audio/banter/pro-1.mp3',
  ]) {
    let resPromise;
    handlers.fetch({
      request: { url: new URL(path, location).href, method: 'GET', destination: '' },
      respondWith: p => { resPromise = p; },
      waitUntil: () => {},
    });
    const res = await resPromise;
    assert.equal(res.type, 'error', `${path} should resolve to Response.error() offline`);
  }

  // 3. Malformed cache message entries do not throw and valid entries still cache into the right buckets
  let waited;
  handlers.message({
    data: { cache: ['app.js', 'http://[bad', null, 42, 'shots/live-checkout.mp4', 'arcade/sfx.js'] },
    waitUntil: p => { waited = p; },
  });
  await waited;
  assert.deepEqual(
    added.map(a => [a.name.startsWith('dartssam-arcade') ? 'ARCADE' : 'CACHE', new URL(a.url).pathname]),
    [['CACHE', '/app.js'], ['ARCADE', '/arcade/sfx.js']],
  );
});
