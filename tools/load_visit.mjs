// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// For tools/load_test.py: opens the app twice in a real browser (a new device, then the same one again), so that the
// throwaway server's log holds what an opening asks for. A request for /__mark_<name> goes before each part.
// usage: node tools/load_visit.mjs <http://127.0.0.1:port> <session token> <folder for the browser's profile>
import { startBrowser } from '../tests/e2e/lib.mjs';

const [base, token, profile] = process.argv.slice(2);
const pause = ms => new Promise(r => setTimeout(r, ms));
const browser = await startBrowser(profile);
try {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  const mark = name => fetch(`${base}/__mark_${name}`);
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setCookie', { name: 'ds_session', value: token, url: base });
  await mark('first');
  await send('Page.navigate', { url: base + '/' });
  await pause(20000);  // the worker keeps the whole app once the page is idle
  await mark('again');
  await send('Page.reload');
  await pause(12000);
  await mark('end');
} finally { await browser.stop(); }
process.exit(0);
