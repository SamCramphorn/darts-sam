// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A new version comes out while one of its files is slow to arrive: the worker (web/sw.js) gives the page its saved copy
// of that file, from the version before, and the app can't start. The page puts itself right (web/restart.js).
import assert from 'node:assert/strict';
import http from 'node:http';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, until } from './lib.mjs';

const pause = ms => new Promise(r => setTimeout(r, ms));

// The server as a device sees it. changed: file -> what the new version makes of its text; late: file -> ms it is held back.
async function line(base) {
  const it = { changed: {}, late: {} };
  const server = http.createServer(async (req, res) => {
    const file = new URL(req.url, base).pathname;
    if (it.late[file]) await pause(it.late[file]);
    if (it.changed[file]) {
      const r = await fetch(base + req.url).catch(() => null), text = await r?.text().catch(() => null);
      if (text == null) return res.destroy();  // (the test is over: the server has gone)
      res.writeHead(200, { 'content-type': r.headers.get('content-type'), 'cache-control': 'no-cache' });
      return res.end(it.changed[file](text));
    }
    const up = http.request(base + req.url, { method: req.method, headers: { ...req.headers, host: new URL(base).host } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => res.destroy());
    req.pipe(up);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  it.base = `http://localhost:${server.address().port}`;
  it.close = () => { server.closeAllConnections(); server.close(); };
  return it;
}

describe('a new version, one file of it slow', () => {
  let e2e, net;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); net = await line(e2e.base); }, { timeout: 120000 });
  finish(async () => { net?.close(); await e2e?.close(); });
  afterEach(t => after(e2e, t));

  for (const [what, worker] of [['with a new worker, as every release has', true], ['with the same worker', false]]) {
    test(`the app comes up empty, and starts by itself, ${what}`, async () => {
      Object.assign(net, { changed: {}, late: {} });
      const page = await e2e.page('/');
      await page.send('Network.setBypassServiceWorker', { bypass: false });  // this one time, the worker is what is tried
      const go = async () => { for (const url of ['about:blank', `${net.base}/`]) await page.send('Page.navigate', { url }); };
      await go();
      await page.loaded();
      await until(() => page.ev(async () => {
        const mine = (await caches.keys()).find(k => /^dartssam-v/.test(k));
        return !!navigator.serviceWorker.controller && !!mine && (await (await caches.open(mine)).keys()).length > 130;
      }), 'the worker to have kept the app', 30000);

      // app.js of the new version needs something that only the new home.js has, and home.js takes longer than the worker waits
      net.changed['/screens/home.js'] = s => `${s}\nexport const onlyInTheNew = 1;`;
      net.changed['/app.js'] = s => `import { onlyInTheNew } from './screens/home.js';\n${s}`;
      if (worker) net.changed['/sw.js'] = s => s.replace(/const CACHE = '[^']+'/, "const CACHE = 'dartssam-v0-next'");
      net.late['/screens/home.js'] = 4000;
      await go();
      await until(() => page.errors.some(e => /onlyInTheNew/.test(e)), 'the files of two versions to meet', 15000);
      assert.equal(await page.has('#app *'), false, 'nothing is drawn');
      await page.waitText('p[role="status"]', /^Loading…$/);

      await until(() => page.has('#app .side-item, #app .nav').catch(() => false), 'the app to start by itself', 30000);
      assert.equal(await page.ev(async () => (await import('/screens/home.js')).onlyInTheNew), 1, 'the new version');
      assert.equal(await page.has('p[role="status"]'), false);
      page.errors = page.errors.filter(e => !/onlyInTheNew/.test(e));
      await page.send('Network.setBypassServiceWorker', { bypass: true });
    });
  }
});
