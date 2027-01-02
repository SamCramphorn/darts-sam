// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What somebody new starts with (web/newdefaults.js): the TV view, Simple mode and a caller who says each dart. On a hosted
// site of our own, and at home. Whoever was here before the version that brought it keeps what they had: there it is the
// same server with the feature turned off, which then starts again without that.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, asGuest, open, signInNew, startLocal, until } from './lib.mjs';

const OFF = '-newDefaults';
const NEW = { view: 'tv', tvCam: 'cameras', phoneTv: 'cameras', simple: true, voice: true, eachDart: true };
// Of the settings, those that newcomers are given: as this device has them, and as the server does.
const some = s => Object.fromEntries(Object.keys(NEW).filter(k => s?.[k] !== undefined).map(k => [k, s[k]]));
const here = async page => some(await page.ev(async () => ({ ...(await import('/app.js')).settings })));
const saved = page => page.ev(async () => (await (await fetch('/api/settings')).json()).settings ?? {});
// How the switches in a match's View sheet stand.
const switches = async page => {
  await page.go('[data-act="view-open"]', '[data-act="caller-toggle"], [data-act="tv"]');
  return page.ev(() => Object.fromEntries(['tv', 'simple', 'caller-toggle'].map(act => [act, document.querySelector(`[data-act="${act}"][aria-pressed]`)?.getAttribute('aria-pressed') ?? null])));
};

describe('on the site', () => {
  let e2e;
  before(async () => { e2e = await open({ site: true }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('a guest starts with them, and so does the account they make', async () => {
    const page = await asGuest(e2e, '/');
    assert.deepEqual(await here(page), NEW);
    await page.go('[data-nav="home"]', '.home-body');
    await page.go('[data-act="start"]', '.game .side');
    assert.ok(await page.has('.game.tv.simple'));
    assert.deepEqual(await switches(page), { tv: 'true', simple: 'true', 'caller-toggle': 'true' });
    await page.goto('/');  // (the match carries on)
    await page.go('.game [data-act="home"]', '[data-act="guest-signin"]');
    await signInNew(page, 'new@example.com', 'Nell');
    assert.deepEqual([await here(page), some(await saved(page))], [NEW, NEW]);
    // on another device: they are the account's own now
    const other = await e2e.page('/');
    await signInNew(other, 'new@example.com');
    assert.deepEqual(await here(other), NEW);
  });

  test('an account made straight away, with no game as a guest first, starts with them too', async () => {
    const page = await e2e.page('/');
    await signInNew(page, 'straight@example.com', 'Stan');
    assert.deepEqual([await here(page), some(await saved(page))], [NEW, NEW]);
  });

  test('registration offers release emails and activates them only after confirmation', async () => {
    const page = await e2e.page('/');
    await signInNew(page, 'signup@example.com', 'Sam', { stayOnWelcome: true });
    const option = '[data-signup-email] [name=updates]';
    await page.wait(option);
    const choices = () => page.ev(async () => (await fetch('/api/email-preferences')).json());
    assert.equal(await page.ev(selector => document.querySelector(selector).checked, option), false);
    assert.equal((await choices()).address, '');
    await page.click(option);
    await page.fill('[data-signup-email] [name=address]', 'release-choice@example.com');
    await page.click('[data-signup-email] button[type=submit]');
    await page.wait('[data-signup-email] [name=code]:enabled');
    assert.equal((await choices()).updates, false);
    const code = await until(() => e2e.log().match(/email to release-choice@example\.com ---\s+Enter (\d{8})/)?.[1],
                             'the release email confirmation code');
    await page.fill('[data-signup-email] [name=code]', code);
    await page.click('[data-signup-email] button[type=submit]');
    await until(async () => (await choices()).updates, 'the confirmed release choice');
    assert.equal((await choices()).practice, false);
  });

  test('an account from before keeps its settings when its owner plays here as a guest first', async () => {
    await e2e.restart({ features: OFF });
    const old = await e2e.page('/');
    await signInNew(old, 'old@example.com', 'Olive');
    await old.ev(async () => { const app = await import('/app.js'); app.settings.theme = 'sheet'; app.settings.checkouts = false; app.saveSettings(); });
    await old.synced();
    const had = await saved(old);
    assert.deepEqual([had.theme, some(had)], ['sheet', { voice: false }]);
    await e2e.restart({});
    await old.goto('/');  // the new version, where they were signed in already
    await old.synced();
    assert.deepEqual([await here(old), await saved(old)], [{ voice: false }, had]);
    const page = await asGuest(e2e, '/');
    assert.deepEqual(await here(page), NEW);
    await signInNew(page, 'old@example.com');
    assert.deepEqual(await here(page), { voice: false });
    const { saves: _, ...now } = await saved(page), { saves: __, ...then } = had;
    assert.deepEqual(now, then);
  });

  test('somebody new, where another person\'s session ran out: they are asked their name, and nothing here is of the other one\'s', async () => {
    const page = await e2e.page('/');
    await signInNew(page, 'first@example.com', 'Olga');
    await page.go('[data-nav="home"]', '.home-body');
    if (!await page.has('.picked-player')) await page.click('.player-add-row .chip', { text: 'Olga' });
    await page.go('[data-act="start"]', '.game .side');
    await page.throw('T20');  // a match half played
    const holds = () => page.ev(() => Object.entries(localStorage).filter(([, v]) => v.includes('Olga')).map(([k]) => k));
    assert.ok((await holds()).includes('match'));
    await page.send('Network.clearBrowserCookies');  // her session is over
    await page.goto('/');
    await signInNew(page, 'second@example.com', 'Nina');
    assert.deepEqual(await page.ev(async () => { const { account, players } = await import('/app.js'); return [account.account.nickname, players.map(p => p.name)]; }), ['Nina', ['Nina']]);
    assert.deepEqual(await holds(), []);
  });

  test('with the feature turned off, nobody is given anything', async () => {
    await e2e.restart({ features: OFF });
    const page = await asGuest(e2e, '/');
    assert.deepEqual(await here(page), { voice: false });
    await signInNew(page, 'off@example.com', 'Otto');
    assert.deepEqual([await here(page), some(await saved(page)).view], [{ voice: false }, undefined]);
    await e2e.restart({});
  });
});

test('at home: a new server starts with them, and one where a game has been played does not', async () => {
  // (undefined: open() would save the cards view, which counts as somebody's choice)
  process.env.DARTSSAM_FEATURES = OFF;
  const e2e = await open({ players: ['Ann', 'Bob'], settings: { view: undefined } });
  delete process.env.DARTSSAM_FEATURES;
  try {
    const off = await e2e.page('/');
    await startLocal(off, ['Ann', 'Bob']);
    await off.throw('T20');
    await off.synced();
    await e2e.restart();
    const during = await e2e.page('/');  // another device, while the first game ever is still going
    await until(() => during.ev(async () => (await import('/app.js')).totals?.darts === 1), 'the darts to be counted');
    assert.deepEqual([await here(during), some(await saved(during))], [{}, {}]);
    await off.ev(async () => { const { newMatch } = await import('/engine.js'), app = await import('/app.js'), g = await import('/screens/game.js'); app.setMatch({ ...newMatch('x01', ['Ann', 'Bob'], { start: 101, out: 'double' }), id: 'home1', playerIds: app.match.playerIds, seq: 0 }); g.renderGame(); });
    await off.playOut(0);
    await off.synced();
    const played = await e2e.page('/');
    assert.equal((await here(played)).view, undefined);
    assert.equal((await saved(played)).view, undefined);
  } finally { await after(e2e, { name: 'home', passed: true }); await e2e.close(); }
  const fresh = await open({ players: ['Ann', 'Bob'], settings: { view: undefined } });
  try {
    const page = await fresh.page('/');
    await until(async () => (await here(page)).view === 'tv', 'the new settings');
    await page.synced();
    assert.deepEqual([await here(page), some(await saved(page))], [NEW, NEW]);
    // anybody else at home has them from the server
    assert.deepEqual(await here(await fresh.page('/')), NEW);
  } finally { await after(fresh, { name: 'home', passed: true }); await fresh.close(); }
});

// What somebody new looks at after every visit. The lines under the card ("Fix last visit", an award, who throws next) lay
// over the score on a laptop, and the buttons could move under a finger.
test('in the TV view with Simple the score of a visit is whole, and no button moves', async () => {
  const e2e = await open({ players: ['Ann', 'Bob'], settings: { view: 'tv', simple: true, tvCam: 'cameras', turnHold: undefined, visitFlash: undefined } });
  const undo = page => page.ev(() => Math.round(document.querySelector('.side [data-act="undo"]').getBoundingClientRect().top));
  try {
    const page = await e2e.page('/', { size: [1280, 800] });
    await startLocal(page, ['Ann', 'Bob']);
    for (const [width, height] of [[1366, 650], [1280, 800], [820, 1180]]) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      for (const [start, darts, says] of [[501, ['T20', 'T20', 'T20'], '180'], [101, ['T20', 'T20'], 'Bust']]) {
        await page.ev(async start => { const { newMatch } = await import('/engine.js'), app = await import('/app.js'), g = await import('/screens/game.js'); app.setMatch({ ...newMatch('x01', ['Ann', 'Bob'], { start, out: 'double' }), id: `card${innerWidth}-${start}`, playerIds: app.match.playerIds, seq: 0 }); g.renderGame(); }, start);
        const at = `${says} at ${width}x${height}`, before = await undo(page);
        await page.throw(...darts);
        await page.wait('.vflash');
        await page.wait('.statusslot [data-act="turn-now"]');
        await until(() => page.ev(() => document.querySelector('.vflash').getAnimations().every(a => a.playState === 'finished')), 'the card to stand still');
        const covered = await page.ev(() => ['.name', '.big', '.vflash-darts', '.small'].filter(part => {
          const e = document.querySelector(`.vflash ${part}`), b = e.getBoundingClientRect();
          return [.1, .5, .9].some(y => !document.elementFromPoint(b.x + b.width / 2, b.y + b.height * y)?.closest('.vflash'));
        }));
        assert.deepEqual([await page.text('.vflash .big'), covered], [says, []], at);
        assert.equal(await undo(page), before, at);
        await page.ev(() => document.querySelector('[data-act="turn-now"]').click());
        await until(() => page.ev(() => !document.querySelector('.vflash')), 'the card to go');
      }
    }
  } finally { await after(e2e, { name: 'the card of a visit', passed: true }); await e2e.close(); }
});

// The TV view makes a phone's board small, and messages lay over its doubles. Somebody new gets it there once cameras score.
test('on a phone somebody new has the whole board and its switch, until they turn the TV view on', async () => {
  const e2e = await open({ players: ['Ann', 'Bob'], settings: NEW });
  try {
    const page = await e2e.page('/', { size: [360, 640] });
    await startLocal(page, ['Ann', 'Bob']);
    const looks = () => page.ev(() => ({ tv: document.querySelector('.game.phone').classList.contains('close'), entry: !!document.querySelector('.entry-switch')?.getClientRects().length,
      board: Math.round(document.querySelector('#board').getBoundingClientRect().width) }));
    const whole = await looks();
    assert.deepEqual([whole.tv, whole.entry], [false, true]);
    assert.deepEqual((await switches(page)).tv, 'false');
    await page.go('.modal [data-act="tv"]', '.modal [data-act="tv"][aria-pressed="true"]');
    await until(async () => (await looks()).tv, 'the TV view');
    assert.ok((await looks()).board < whole.board);
    // turned on here, it stays on, here and on a big screen; and off again is off
    await page.reload();
    await page.wait('.game.phone');
    assert.equal((await looks()).tv, true);
    assert.equal((await switches(page)).tv, 'true');
    await page.go('.modal [data-act="tv"]', '.modal [data-act="tv"][aria-pressed="false"]');
    await until(async () => !(await looks()).tv, 'the whole board');
    assert.equal(await page.ev(async () => (await import('/app.js')).settings.view), 'cards');
  } finally { await after(e2e, { name: 'new on a phone', passed: true }); await e2e.close(); }
});
