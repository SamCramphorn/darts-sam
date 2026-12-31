// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// On a phone, during a match: the buttons that score are in sight without scrolling, and nothing is cut off at the side.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, startCareer, startLocal, startTournament, tournamentMatch } from './lib.mjs';

// The scoring buttons with less than nine tenths of their height in sight, as the match comes up.
const hidden = page => page.ev(() => {
  const side = document.querySelector('.side');
  side.scrollTop = 0;
  const p = side.getBoundingClientRect();
  return ['undo', 'miss', 'next'].map(act => {
    const b = side.querySelector(`[data-act="${act}"]`)?.getBoundingClientRect();
    return [act, b ? Math.round(100 * Math.max(0, Math.min(b.bottom, p.bottom, innerHeight) - Math.max(b.top, p.top, 0)) / b.height) : 0];
  }).filter(([, seen]) => seen < 90).map(([act, seen]) => `${act} ${seen}%`);
});
const KINDS = {
  'a plain match': page => startLocal(page, ['Ann', 'Bob']),
  'a tournament match': async page => { await startTournament(page, 'Phone Cup', ['Ann', 'Bob', 'Cat']); await tournamentMatch(page); },
  'a career match': async page => { await startCareer(page); await page.go('[data-act="career-play"]', '.game .side'); },
};

for (const size of [[360, 640], [390, 844]]) describe(`${size.join('×')}`, () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob', 'Cat'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('nothing in a match is wider than the screen', async () => {
    const page = await e2e.page('/', { size });
    await startLocal(page, ['Ann', 'Bob']);
    await page.throw('T20');
    const wide = await page.ev(() => [...document.querySelectorAll('.game button')].filter(b => b.getClientRects().length)
      .filter(b => { const r = b.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).map(b => b.textContent.trim()));
    assert.deepEqual(wide, []);
    assert.ok(await page.ev(() => document.documentElement.scrollWidth <= innerWidth + 1), 'the page scrolls sideways');
  });
  for (const [kind, start] of Object.entries(KINDS)) {
    test(`Undo, Miss and End turn are in sight in ${kind}`, async () => {
      const page = await e2e.page('/?career=1', { size });
      await start(page);
      await page.throw('T20');
      const out = await hidden(page);
      assert.ok(!out.length, `how much of each is in sight: ${out.join(', ')}`);
    });
  }
});
