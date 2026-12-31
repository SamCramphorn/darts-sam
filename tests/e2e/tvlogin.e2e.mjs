// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { after, open, until } from './lib.mjs';

// Decode what is actually on the screen, including the QR's quiet zone, in a second browser profile.
test('TV opens on a scannable code and signs in only after approval and OK', async t => {
  const e = await open({ site: true, settings: { features: ['tvLogin'], home: 'https://home.example' } });
  t.after(async () => { try { await after(e, t); } finally { await e.close(); } });
  const tv = await e.page('/#/tv-login', { size: [1280, 720] });
  await tv.wait('.tv-code svg');
  const py = process.env.E2E_PYTHON || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3');
  const pixels = (await tv.send('Page.captureScreenshot', { format: 'png' })).data;
  const link = execFileSync(py, ['-c', 'import cv2, numpy, sys; print(cv2.QRCodeDetector().detectAndDecode(cv2.imdecode(numpy.frombuffer(sys.stdin.buffer.read(), numpy.uint8), 0))[0])'],
    { input: Buffer.from(pixels, 'base64'), encoding: 'utf8' }).trim();
  assert.ok(link.startsWith(e.base + '/#/tv-approve/'));
  if (process.env.E2E_SHOTS) await tv.shot(process.env.E2E_SHOTS + '/tv-login.png');
  const phone = await e.page(link.slice(e.base.length), { size: [390, 844] });
  await phone.click('[data-act="mail"]');
  await phone.fill('#mail-addr', 'player@example.com');
  await phone.click('[data-act="mail-send"]');
  await phone.fill('#mail-code', await until(() => e.log().match(/sign-in code is (\d{3} \d{3})/)?.[1], 'email code'));
  await phone.click('[data-act="mail-code"]');
  await phone.fill('#welcome-name', 'Jo');
  await phone.click('[data-act="welcome-name"]');
  await phone.wait('#tv-approve');
  assert.equal(await phone.text('.tv-number'), await tv.text('.tv-number'));
  assert.match(await phone.text('.tv-phone'), /Jo/);
  if (process.env.E2E_SHOTS) await phone.shot(process.env.E2E_SHOTS + '/phone.png');
  await phone.click('#tv-approve');
  await phone.waitText('.tv-phone', /Approved/);
  await tv.waitText('.tv-code', /Jo/);
  const who = page => page.ev(async () => (await (await fetch('/api/me')).json()).account);
  assert.equal(await who(tv), null);
  assert.equal(await tv.ev(() => document.activeElement.id), 'tv-next');
  for (const type of ['keyDown', 'keyUp']) await tv.send('Input.dispatchKeyEvent', { type, key: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : '' });
  await until(async () => (await who(tv))?.nickname === 'Jo', 'the TV session');
  await tv.wait('[data-nav="home"]');
  assert.deepEqual(await who(tv), await who(phone));
  await tv.goto('/#/tv-login');
  await tv.wait('[data-nav="home"]');
  assert.equal(await tv.has('.tv-login'), false);
});
