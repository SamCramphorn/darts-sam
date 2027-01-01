// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Zombie Siege on its modelled street: nothing lies over a button or runs off the picture, whatever the screen and the
// language; the card at the end does not take a tap that was meant for the game; and what a player gets when a file is
// missing. The 3D scene is left out: it is slow to draw without a graphics card, and nothing here depends on it.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, until } from './lib.mjs';

const LANGS = ['en', 'de', 'it', 'nl', 'ja'];
const SIZES = [[320, 568], [360, 640], [390, 844], [640, 360], [667, 375], [844, 390], [768, 1024], [1280, 720], [1366, 768], [1440, 900], [1600, 900], [1920, 1080]];

let e2e;
before(async () => { e2e = await open({ players: ['Benjamin'] }); }, { timeout: 120000 });
finish(() => e2e?.close());
afterEach(t => after(e2e, t));

async function arcade(size, url = '/?arcade=1&siegeModels=1', without = [], opts = {}) {
  const page = await e2e.page(url, { size, ...opts });
  await page.send('Network.setBlockedURLs', { urls: ['*zombies-3d.js*', ...without] });
  return page;
}
// A siege in this language, as it would look at some moment: `now` is laid over the state that it starts from.
const siege = (page, now = {}, { lang = 'en', pace = 'realtime' } = {}) => page.ev(async (now, lang, pace) => {
  const [app, { renderGame }, { newMatch, gameById }] = await Promise.all([import('/app.js'), import('/screens/game.js'), import('/engine.js')]);
  await app.applyLang(lang, { render: false });
  const game = gameById('zombies'), own = game.own ??= game.init;
  game.init = (...a) => Object.assign(own(...a), now);
  const [who] = app.players;
  app.setMatch({ ...newMatch('zombies', [who.name], { pace, seed: 5 }), id: `siege-${Math.random()}`, playerIds: [who.id], seq: 0 });
  renderGame();
}, now, lang, pace);
// Another window: everything has found its place in it, in the app's own typefaces.
async function resize(page, [width, height]) {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await page.ev(async () => {
    const frame = () => new Promise(r => requestAnimationFrame(r));
    await frame();
    await document.fonts.ready;
    for (let i = 0; i < 3; i++) await frame();
  });
}

describe('at every size and in every language', () => {
  const PACKS = [['medkit', 'medkit', 'medkit', 'barricade'], ['ap', 'ap', 'barricade', 'freeze'], ['barricade', 'barricade', 'freeze', 'ap']];
  for (const lang of LANGS) {
    test(`${lang}: what has been picked up lies over no button and stays in the picture`, async () => {
      const page = await arcade([1440, 900]), wrong = [];
      for (const pack of PACKS) {
        await siege(page, { items: pack.map((type, i) => ({ id: 90 + i, type, seg: 17 + i })) }, { lang, pace: 'turn' });
        await page.wait('.zs-dock .zs-item');
        for (const size of SIZES) {
          await resize(page, size);
          const { miss, next, off, items } = await page.ev(() => {
            const dock = document.querySelector('.zs-dock'), pic = dock.closest('.zs-arena').getBoundingClientRect();
            const free = act => {  // how much of a button answers, but for its rounded corners
              const b = dock.querySelector(`[data-act="${act}"]`), r = b.getBoundingClientRect(), hits = [];
              for (let x = r.left + 5; x <= r.right - 5; x += 4) for (let y = r.top + 5; y <= r.bottom - 5; y += 4) hits.push(b.contains(document.elementFromPoint(x, y)));
              return Math.round(100 * hits.filter(Boolean).length / hits.length);
            };
            const items = [...dock.querySelectorAll('.zs-item')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
            return { miss: free('miss'), next: free('next'), items: items.length, off: Math.max(...items.map(r => Math.max(pic.left - r.left, r.right - pic.right))) };
          });
          assert.equal(items, 4, 'all four are shown');
          if (miss < 100 || next < 100 || off > 0.5) wrong.push(`${size.join('x')}, ${pack.join(' ')}: ${miss}% of Miss and ${next}% of End turn answer, ${Math.max(0, Math.round(off))} px off the picture`);
        }
      }
      assert.deepEqual(wrong, []);
    });
    test(`${lang}: the bar is one line, and the helicopter's banner hides neither streak nor ammunition nor ice`, async () => {
      const page = await arcade([1440, 900]), wrong = [];
      for (const size of SIZES) {
        // the most there is to say: the clock about to start, a long score, and everything that hangs under the bar
        await siege(page, { wave: 12, day: 3, score: 123450, streak: [12], ap: 7, freezeSec: 11, chopper: true }, { lang });
        await page.wait('.zs-chopper-banner');
        await resize(page, size);
        const { bar, wide, off, hidden, pills } = await page.ev(() => {
          const arena = document.querySelector('.zs-arena'), pic = arena.getBoundingClientRect(), box = s => [...arena.querySelectorAll(s)].filter(e => e.getClientRects().length).map(e => ({ e, r: e.getBoundingClientRect() }));
          const [banner] = box('.zs-chopper-banner'), pills = box('.zs-buff');
          return { bar: arena.querySelector('.zs-top').offsetHeight, wide: pic.width >= 720, pills: pills.length,
            off: box('.zs-top .zs-btn, .zs-top-c, .zs-scorebox, .zs-buff, .zs-chopper-banner').filter(({ r }) => r.left < pic.left - .5 || r.right > pic.right + .5).map(({ e }) => e.className),
            hidden: pills.filter(({ r }) => r.top < banner.r.bottom && r.bottom > banner.r.top && r.left < banner.r.right && r.right > banner.r.left).map(({ e }) => e.innerText) };
        });
        assert.equal(pills, 3, 'the three pills are shown');
        // on a narrow street the gauges are a thin line of their own under it
        if (bar > (wide ? 60 : 88) || off.length || hidden.length) wrong.push(`${size.join('x')}: the bar is ${bar} px high; hidden: ${hidden.join(', ') || 'nothing'}; off the picture: ${off.join(', ') || 'nothing'}`);
      }
      assert.deepEqual(wrong, []);
    });
  }
});

test('the clock ends a siege as the player taps Miss: the loss stands, and Undo works a moment later', async () => {
  const page = await arcade([844, 390]);
  await siege(page);
  await page.wait('.zs-dock [data-act="miss"]');
  await page.throw('T20');
  const log = () => page.ev(async () => { const [{ match }, { compute }] = await Promise.all([import('/app.js'), import('/engine.js')]); return { darts: match.log.filter(e => e.t === 'dart').length, over: compute(match).winner != null }; });
  const { darts } = await log();
  assert.ok(darts, 'a dart to take back');
  const under = await page.ev(async () => {
    const [{ match, store }, { compute }, { renderGame }] = await Promise.all([import('/app.js'), import('/engine.js'), import('/screens/game.js')]);
    const r = document.querySelector('.zs-dock [data-act="miss"]').getBoundingClientRect(), at = [r.x + r.width / 2, r.y + r.height / 2], got = [];
    for (let i = 0; i < 99 && compute(match).winner == null; i++) match.log.push({ t: 'tick', dt: 20, ts: Date.now() });
    store.set('match', match);  // as the app does with them: a sync that ends now reads the match back
    for (let i = 0; i < 2; i++) {  // as the card comes up, and when it is drawn again at once
      renderGame();
      const e = document.elementFromPoint(...at);
      got.push(e.closest('[data-act]')?.dataset.act ?? e.className);
      e.click();
      document.querySelector('.zs-endcard [data-act="undo"]').click();
    }
    return got;
  });
  assert.deepEqual(await log(), { darts, over: true }, `the tap was taken by "${under}" of the card`);
  await new Promise(r => setTimeout(r, 700));
  await page.click('.zs-endcard [data-act="undo"]');
  await until(async () => { const s = await log(); return !s.over && s.darts === darts - 1; }, 'the last dart to be taken back');
});

describe('a file that does not come', () => {
  for (const [version, url] of [['the modelled street', '/?arcade=1&siegeModels=1'], ['the street before it', '/?arcade=1']]) {
    test(`${version}: without the stage a message leads to the menu, and the siege opens once the file is there`, async () => {
      const page = await arcade([844, 390], url, ['*zombies-stage.js*']);
      await siege(page);
      await page.waitText('.arcade-stage [role="alert"]', /couldn't be loaded/);
      await page.click('.arcade-stage [data-act="home"]', { text: 'Menu' });
      await until(async () => !await page.has('.game'), 'the menu');
      await page.send('Network.setBlockedURLs', { urls: ['*zombies-3d.js*'] });
      await siege(page);
      await page.wait('.zs-arena .zs-dock');
    });
    test(`${version}: without its sounds the siege plays on`, async () => {
      const page = await arcade([844, 390], url, ['*arcade/sfx.js*']);
      await page.ev(async () => { (await import('/app.js')).settings.sfx = true; });
      await siege(page);
      await page.wait('.zs-arena .zs-dock');
      await page.throw('T20', 'S5');
      assert.ok((await page.match()).score > 0, 'the zombie at 20 was hit');
    });
  }
  test('a stage that never answers: the message comes after ten seconds, and the siege takes its place when it does', async () => {
    const page = await arcade([1280, 720], undefined, [], { fast: 8 });
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*zombies-stage.js*' }] });  // held back, not refused
    await siege(page);
    await page.waitText('.arcade-stage [role="alert"]', /couldn't be loaded/);
    await page.send('Fetch.disable');
    await page.wait('.zs-arena .zs-dock');
    assert.ok(!await page.has('.arcade-stage [role="alert"]'), 'the message has gone');
  });
});
