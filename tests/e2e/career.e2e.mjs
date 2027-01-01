// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Career mode, on the server at home and on the hosted site: the opponent's words on the screen, a press that is down when
// something new is drawn, and a match won by somebody who got their real number while they played it.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, asGuest, open, signInNew, startCareer, until } from './lib.mjs';

const SIZES = [[360, 640], [390, 844], [844, 390], [1280, 860]];
const resize = (page, [width, height]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
const settings = (page, now) => page.ev(async s => { const app = await import('/app.js'); Object.assign(app.settings, s); app.saveSettings(); }, now);
const mouse = (page, type, [x, y]) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
const middle = (page, sel) => page.ev(s => { const b = document.querySelector(s).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel);
// The career page of one of the people here, by name.
const careerOf = (page, name) => page.ev(async n => { const app = await import('/app.js'); (await import('/screens/career.js')).openCareer(app.players.find(p => p.name === n).id); }, name);
// ... and their next match in it, or the first of a new one.
const play = async (page, name) => {
  await careerOf(page, name);
  if (!await page.has('.career-tiles')) await page.go('[data-act="career-start"]', '.career-tiles');
  await page.go('[data-act="career-play"]', '.game .side');
};

describe('at home', () => {
  let e2e;
  // (the opponent waits half a minute with their throw, or for "Throw now": until then nothing is drawn but what they say)
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'], settings: { simple: true, botHold: 30, tvCam: 'cameras' } }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  // A match in which the opponent has something to say whenever they might (opponents.js, speaks).
  async function talkative() {
    const page = await e2e.page('/?career=1', { size: SIZES[1] });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const real = Math.random; Math.random = () => /\\bspeaks\\b/.test(new Error().stack ?? '') ? 0 : real(); }` });
    await page.reload();
    await page.ev(async () => (await import('/opponents.js')).loadLines());  // (what has not been fetched in time is not said)
    return page;
  }
  const words = page => page.ev(() => document.querySelector('.side [data-words] .banter-text')?.innerText.trim() ?? '');

  test('the opponent\'s words are in the top bar in Simple mode, and on a phone on its side: nothing moves or is covered as they come and go', async () => {
    const page = await talkative();
    await play(page, 'Ann');
    await page.throw('S1', 'S5', 'S1');
    await until(() => words(page), 'their words', 20000);
    const screens = [...SIZES.map(size => [true, size]), [false, [844, 390]], [false, [740, 360]], [false, [360, 600]]];  // (a low screen has them there in the ordinary view too)
    for (const view of ['tv', 'cards']) for (const [simple, size] of screens) {
      await resize(page, size);
      const seen = await page.ev(async (simple, view) => {
        const app = await import('/app.js');
        Object.assign(app.settings, { simple, view });
        (await import('/screens/game.js')).renderGame();
        const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        const shown = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
        const box = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); };
        // everything on the screen but the words themselves (and the seconds left, which are not all as wide)
        const all = () => new Map([...document.querySelectorAll('.game *')].filter(e => shown(e) && !e.closest('.said, svg *, .bot-countdown')).map(e => [e, box(e)]));
        const name = e => `${e.tagName}.${e.className.baseVal ?? e.className}`;
        await frame();
        const place = document.querySelector('.side .said'), said = place.innerHTML, with_ = all();
        const text = place.querySelector('.banter-text'), [l, t, r, b] = box(text);
        // (what holds the words is not under them)
        const under = [...with_].filter(([e, at]) => !e.contains(text) && at[0] < r - 1 && at[2] > l + 1 && at[1] < b - 1 && at[3] > t + 1).map(([e]) => name(e));
        const inSight = l >= 0 && t >= 0 && r <= innerWidth && b <= innerHeight && place.contains(document.elementFromPoint((l + r) / 2, (t + b) / 2));
        const cut = text.scrollHeight > text.clientHeight + 1;
        place.innerHTML = '';
        await frame();
        const without = all(), gone = place.getClientRects().length && getComputedStyle(place).borderStyle === 'none' && getComputedStyle(place).backgroundColor === 'rgba(0, 0, 0, 0)';
        place.innerHTML = said;
        // (on a narrow bar the game's name and the time make way for them)
        const moved = [...without].filter(([e, at]) => !(e.closest('.title') && !with_.has(e)) && `${with_.get(e)}` !== `${at}`).map(([e, at]) => `${name(e)} ${with_.get(e)} -> ${at}`);
        const once = [...document.querySelectorAll('.side [data-words]')].filter(shown).length === 1;
        return { under, inSight, cut, once, noEmptyBox: !!gone, moved };
      }, simple, view);
      assert.deepEqual(seen, { under: [], inSight: true, cut: false, once: true, noEmptyBox: true, moved: [] }, `${view}${simple ? ', Simple,' : ''} at ${size.join('x')}`);
    }
  });

  test('the opponent\'s card on an upright phone has room for a remark of two lines, in every theme: nothing moves for it', async () => {
    const page = await talkative();
    await settings(page, { simple: false, view: 'cards' });
    await play(page, 'Ann');
    for (const size of [[360, 640], [390, 844]]) {
      await resize(page, size);
      const seen = await page.ev(async () => {
        const app = await import('/app.js'), { renderGame } = await import('/screens/game.js');
        return app.THEMES.map(({ id }) => {
          app.settings.theme = id;
          app.applyTheme();
          renderGame();
          const card = document.querySelector('.side > .banter'), text = card.querySelector('.banter-text');
          const places = said => {
            card.classList.toggle('silent', !said);
            text.textContent = said;
            return [...document.querySelectorAll('.side > *')].map(e => { const b = e.getBoundingClientRect(); return `${e.classList[0]} ${b.top}-${b.bottom}`; });
          };
          const silent = places(''), spoken = places('“You wanted it more than I want my tea, and that’s saying something.”');
          return { id, lines: new Set([...text.getClientRects()].map(r => Math.round(r.top))).size, moved: silent.filter((at, i) => at !== spoken[i]) };
        });
      });
      for (const { id, lines, moved } of seen) assert.deepEqual([lines, moved], [2, []], `${id} at ${size.join('x')}`);
    }
  });

  test('a button that is held down while the opponent\'s words come still counts', async () => {
    for (const simple of [true, false]) {
      const page = await talkative();
      await settings(page, { simple, view: 'cards' });
      await play(page, 'Ann');
      for (const [act, more] of [['undo', false], ['botgo', true]]) {
        const sel = `.game [data-act="${act}"]`;
        // On a busy computer the words may be there before the press is: then once more, with the next visit.
        for (let k = 0; ; k++) {
          await until(async () => {
            const m = await page.match();
            if (m.current !== 0) { if (await page.has('.game [data-act="botgo"]')) await page.click('.game [data-act="botgo"]', { ms: 1000 }); return false; }
            if (m.turn.length) await page.throw('S1');
            return m.turn.length === 0;
          }, 'a new visit', 30000);
          await page.throw('S1', 'S5');
          const was = await words(page), spoken = async () => { const now = await words(page); return now !== '' && now !== was; };
          await page.throw('S1');
          const at = await middle(page, sel);
          await mouse(page, 'mousePressed', at);
          const { log } = await page.match(), early = await spoken();
          const came = !early && await until(spoken, 'their words', 6000).catch(() => false);
          await mouse(page, 'mouseReleased', at);
          if (!came && k < 4) continue;
          assert.ok(came, 'the words come during the press');
          await until(async () => { const now = (await page.match()).log; return more ? now > log : now < log; }, `"${act}" to count${simple ? ' in Simple mode' : ''}`, 2000);
          break;
        }
      }
    }
  });

  test('the average that comes with the setup page open marks a level and no more: Start, held down meanwhile, starts the one that was picked', async () => {
    const page = await e2e.page('/?career=1', { size: SIZES[0] });
    // Bob averages 70. The server's answer about him is held back until the test lets it go.
    const visits = [...Array(7)].map((_, i) => [0, 1, i, 0, [201, 251, 251]]);
    const stats = { matches: [1, 2].map(started => ({ game: 'x01', opts: { start: 501 }, players: ['Bob', 'Ann'], me: 0, started, visits })) };
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const real = window.fetch, held = window.__held = []; window.fetch = (u, ...a) => /players\\/\\d+\\/stats/.test(String(u?.url ?? u))
      ? new Promise(r => held.push(() => r(new Response(${JSON.stringify(JSON.stringify(stats))}, { headers: { 'content-type': 'application/json' } })))) : real(u, ...a); }` });
    await page.reload();
    await careerOf(page, 'Bob');
    await page.wait('.career-setup');
    const levels = () => page.ev(() => ({ picked: document.querySelector('.tier-card.on b').innerText, suggested: [...document.querySelectorAll('.tier-card')].filter(c => c.querySelector('.badge')?.getClientRects().length).map(c => c.querySelector('b').innerText) }));
    assert.deepEqual(await levels(), { picked: 'Pub League', suggested: [] });
    const start = '[data-act="career-start"]', at = await middle(page, start);
    await mouse(page, 'mousePressed', at);
    await page.ev(() => { for (const go of window.__held.splice(0)) go(); });
    await page.waitText('.career-setup', /Suggested from your X01 average of 70\.0/);
    assert.deepEqual(await levels(), { picked: 'Pub League', suggested: ['Challenge Tour'] });
    assert.deepEqual(await middle(page, start), at, 'and Start is where it was');
    await mouse(page, 'mouseReleased', at);
    await page.waitText('.career-tiles', /Pub League/);
  });

  test('a career match counts, once, for somebody added with no connection who gets their number during it', async () => {
    const page = await e2e.page('/?career=1', { fast: 20 });
    await settings(page, { botHold: 0 });
    await page.synced();
    const line = offline => page.send('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await line(true);
    await page.ev(async () => { const { data } = await import('/app.js'); data.addPlayer('Zed'); await data.sync(); });
    await play(page, 'Zed');
    await page.throw('T20', 'S5');
    const number = () => page.ev(async () => { const { match } = await import('/app.js'); return [match.playerIds[0], match.opts.career.playerId]; });
    const [mine, begun] = await number();
    assert.ok(mine < 0 && begun === mine, 'no number of their own yet');
    await line(false);
    await page.synced();
    await until(async () => (await number())[0] > 0, 'their number');
    assert.equal((await page.playOut(0)).winner, 0);
    for (const again of [false, true]) {
      if (again) await page.reload();
      await page.synced();
      assert.match(await page.text('.career-result'), /^\+8 ranking points · 8 in all/);
      const career = (await e2e.api('GET', '/api/settings')).settings.careers[(await number())[0]];
      assert.deepEqual([career.points, career.stats.played, career.stats.won, career.fixtures[0].won], [8, 1, 1, true]);
    }
    await page.go('.side [data-act="career-back"]', '.career-tiles');
    assert.match(await page.text('.career-tiles'), /1–0/, 'and it is their career that the button goes back to');
  });
});

describe('on the site', () => {
  let e2e;
  before(async () => { e2e = await open({ site: true }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('a career match a guest began counts, once, when they sign in during it and then win it', async () => {
    const page = await asGuest(e2e, '/?career=1', { fast: 4 });
    await settings(page, { turnHold: 0, botHold: 0, visitFlash: false });
    await startCareer(page);
    await page.go('[data-act="career-play"]', '.game .side');
    await page.throw('T20', 'S5');
    await page.go('.game [data-act="home"]', '[data-act="guest-signin"]');
    await signInNew(page, 'nell@example.com', 'Nell');
    await page.wait('.game .side', 20000);  // (back in the match)
    assert.deepEqual(await page.ev(async () => { const { match } = await import('/app.js'); return [match.playerIds[0] > 0, match.opts.career.playerId < 0]; }), [true, true]);
    assert.equal((await page.playOut(0)).winner, 0);
    for (const again of [false, true]) {
      if (again) await page.reload();
      await page.synced();
      assert.match(await page.text('.career-result'), /^\+8 ranking points · 8 in all/);
      const careers = await page.ev(async () => (await (await fetch('/api/settings')).json()).settings.careers);
      assert.deepEqual(Object.values(careers).map(c => [c.points, c.stats.played, c.stats.won]), [[8, 1, 1]]);
      assert.ok(Object.keys(careers).every(id => +id > 0));
    }
  });
});
