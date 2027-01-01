// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// On a phone, during a match, in the layout that the sports, team games, online matches and Career have there: the buttons
// that score are in sight without scrolling, and nothing is cut off at the side. (Every other game has a layout of its own,
// phonegame.e2e.mjs. It is turned off here, so that a plain match can stand for all of those.)
// Held sideways, between matches: everything in the menu at the side can be reached.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, startCareer, startLocal, startTournament, tournamentMatch, until } from './lib.mjs';

process.env.DARTSSAM_FEATURES = '-phoneGame';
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
  test('one tap on the board is one dart: a button that opens under the finger as it scores is not pressed', async () => {
    const page = await e2e.page('/', { size });
    await startLocal(page, ['Ann', 'Bob']);
    const { log } = await page.match();
    const bull = await page.ev(() => {
      window.pressed = 0;
      // As the card at the end of a game does: there the moment the finger lifts.
      addEventListener('pointerup', () => {
        const b = document.body.appendChild(document.createElement('button'));
        b.id = 'under'; b.style.cssText = 'position:fixed; inset:0; z-index:99999';
        b.onclick = () => { window.pressed++; };
      }, { capture: true, once: true });
      const r = document.getElementById('board').getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    await page.touch(...bull);
    await until(async () => (await page.match()).log > log, 'the dart to count');
    await new Promise(r => setTimeout(r, 500));
    assert.equal(await page.ev(() => window.pressed), 0, 'the same tap pressed the button too');
    await page.touch(...bull);  // the button's own tap
    await until(() => page.ev(() => window.pressed === 1), 'the button to work');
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

describe('a phone on its side', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  for (const [what, url] of [['as released', '/'], ['with online play and the throw analyser on', '/?online=1&throw=1']]) {
    test(`every place is in sight at the side, and Cameras and Settings can be reached, ${what}`, async () => {
      const page = await e2e.page(url, { size: [740, 360] });
      await page.wait('.side-item');
      assert.deepEqual(await page.ev(() => [...document.querySelectorAll('.side-item')].filter(b => b.getBoundingClientRect().bottom > innerHeight).map(b => b.innerText)), []);
      await page.go('.side-util[data-nav="cameras"]', '.cams-page');
      await page.go('.side-util[data-nav="settings"]', '.setpage');
    });
  }
});

// Where the parts of the scoreboard are, in Simple mode.
const laid = page => page.ev(() => {
  const at = s => {
    const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length), b = e?.getBoundingClientRect();
    return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), left: Math.round(b.left), width: Math.round(b.width), words: (e.innerText ?? '').replace(/\s+/g, ' ').trim() } : null;
  };
  return { flashing: !!document.querySelector('.game.flashing'), card: at('.simple-rem'), figure: at('.simple-rem .big'), need: at('.simple-co'), visit: at('.simple-visit'), total: at('.vflash .big'),
    passing: [...document.querySelectorAll('.statusslot-in > *')].filter(e => e.getClientRects().length).map(e => e.className), slot: at('.statusslot-in'), buttons: at('.side .actions'), board: at('#board'), bar: at('.tvbar'), tall: innerHeight };
});
const place = ({ top, bottom, left, width }) => ({ top, bottom, left, width });
// Between these people, with a finish on in a match of several legs (the most there is to say): the score, this visit and
// the buttons are whole, and stay where they are from the last dart of a visit to the next player's turn.
async function visitStays(e2e, size, theme, people, words) {
  const page = await e2e.page('/', { size });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await startLocal(page, people);
  await page.ev(async (th, people) => {
    const [app, { renderGame }, { newMatch }] = await Promise.all([import('/app.js'), import('/screens/game.js'), import('/engine.js')]);
    app.settings.theme = th;
    app.saveSettings();
    app.applyTheme();
    app.setMatch({ ...newMatch('x01', people, { start: 170, out: 'double', legs: 3 }), id: 'phone1', playerIds: app.match.playerIds, seq: 0 });
    renderGame();
    await document.fonts.ready;
  }, theme, people);
  const was = await laid(page);
  assert.ok(was.figure.top >= was.card.top && was.figure.bottom <= was.card.bottom, `the figure is in its card: ${JSON.stringify(was)}`);
  assert.ok(was.card.bottom <= was.visit.top && was.visit.bottom <= was.buttons.top + 2 && was.buttons.bottom <= was.tall, `nothing lies over anything: ${JSON.stringify(was)}`);
  assert.match(was.card.words, words);
  assert.equal(was.bar, null);
  // (an achievement shows only once what they had before is known)
  await until(() => page.ev(async () => { const { bases } = await import('/screens/earned.js'); return bases?.id === 'phone1' && bases.of.every(Boolean); }), 'what they had earned');
  await page.throw('T20', 'S20', 'S20');
  // ("Fix last visit" as well where there is room for it: "tap to start now" is a button, and where it is narrow the other comes after it)
  const shown = (l, ...names) => names.every(n => l.passing.some(c => c.split(' ').includes(n)));
  const now = await until(async () => { const l = await laid(page); return l.flashing && l.total && shown(l, 'slip', 'turnwait') && l; }, 'the total, over an achievement and whose throw is next');
  assert.equal(now.total.words, '100');
  assert.ok(now.total.bottom <= now.slot.top, `the lines above the buttons are clear of it: ${JSON.stringify(now)}`);
  const then = await until(async () => { const l = await laid(page); return !l.flashing && l; }, 'the total to go');
  assert.match(then.need.words, /Checkout: T20 T20 Bull/i);
  assert.ok(then.passing.length && then.need.bottom <= then.slot.top + 2, `and of the score and its checkout: ${JSON.stringify(then)}`);
  const last = await until(async () => { const l = await laid(page); return shown(l, 'online-correct-prompt') && l; }, '"Fix last visit"');
  for (const l of [now, then, last]) assert.deepEqual([l.buttons, l.board].map(place), [was.buttons, was.board].map(place));
}

describe('a phone with Simple on', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Benjamin', 'Cat'], settings: { view: 'tv', simple: true, visitFlash: true, turnHold: 4 } }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  // In the TV view there is no room for the bar of scores under the board as well, so the card says what it would.
  // (Arcade has the tallest buttons and the widest letters)
  for (const [theme, ...size] of [['chalk', 390, 844], ['chalk', 390, 664], ['chalk', 360, 640], ['chalk', 844, 390], ['arcade', 390, 664], ['arcade', 844, 390]]) {
    test(`${size.join('×')}, ${theme}, TV view: the score, this visit and the buttons are whole, and nothing moves as a visit ends`, () =>
      visitStays(e2e, size, theme, ['Ann', 'Benjamin'], /170.*Checkout: T20 T20 Bull.*Benjamin: 170.*Legs: Ann 0, Benjamin 0/i));
  }
  for (const [theme, ...size] of [['chalk', 390, 664], ['chalk', 844, 390], ['arcade', 667, 375]]) {
    test(`${size.join('×')}, ${theme}, three playing (they have no TV view): the same`, () =>
      visitStays(e2e, size, theme, ['Ann', 'Benjamin', 'Cat'], /170.*Checkout: T20 T20 Bull.*Benjamin: 170.*Cat: 170/i));
  }
});

// What Simple mode shows in Cricket is the marks: on a phone they are the whole card, and on
// a computer they are under the score.
describe('Cricket with Simple on', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Benjamin', 'Cat'], settings: { view: 'tv', tvCam: 'cameras', simple: true, voice: false } }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  // scores: whether they are at the end of the rows (the TV view has them in its bar, where there is room for that)
  for (const [theme, n, scores, ...size] of [['chalk', 2, true, 390, 664], ['arcade', 3, true, 360, 640], ['chalk', 3, true, 844, 390], ['arcade', 2, true, 667, 375], ['chalk', 2, false, 1280, 800], ['arcade', 3, true, 1280, 800]]) {
    test(`${size.join('×')}, ${theme}, ${n} playing: everybody's marks are in the card, whole and big enough to see`, async () => {
      const page = await e2e.page('/', { size });
      await startLocal(page, ['Ann', 'Benjamin', 'Cat'].slice(0, n));
      const people = ['<i>Ann', 'Benjamin', 'Cat'].slice(0, n);  // (a name is only ever text)
      await page.ev(async (th, people) => {
        const [app, { renderGame }, { newMatch }] = await Promise.all([import('/app.js'), import('/screens/game.js'), import('/engine.js')]);
        app.settings.theme = th;
        app.saveSettings();
        app.applyTheme();
        app.setMatch({ ...newMatch('cricket', people, {}), id: `marks${th}${innerWidth}`, playerIds: app.match.playerIds, seq: 0 });
        renderGame();
        await document.fonts.ready;
      }, theme, people);
      await page.throw('T20', 'S19');
      const now = await until(() => page.ev(() => {
        const seen = e => e.getClientRects().length > 0, box = e => e.getBoundingClientRect(), card = document.querySelector('.simple-rem.marked');
        if (!card || document.querySelectorAll('.simple-marks svg').length < 2) return null;
        const c = box(card), cells = [...card.querySelectorAll('.simple-marks :is(th, td)')].filter(seen);
        return {
          rows: [...card.querySelectorAll('tr')].map(tr => [...tr.cells].filter(seen).map(td => (td.getAttribute('aria-label') ?? td.innerText).trim().toLowerCase())),
          out: cells.filter(e => { const b = box(e); return b.left < c.left || b.right > c.right || b.top < c.top || b.bottom > c.bottom || (!e.matches('.who') && e.scrollWidth > e.clientWidth + 1); }).map(e => `${e.className} ${e.innerText}`),
          short: [...card.querySelectorAll('.who')].filter(e => e.scrollWidth > e.clientWidth).map(e => e.innerText),
          mark: Math.min(...[...card.querySelectorAll('svg')].map(e => box(e).width)), figure: seen(card.querySelector('.big')),
          under: c.bottom <= box(document.querySelector('.simple-visit')).top, buttons: box(document.querySelector('.side .actions')).bottom <= innerHeight,
        };
      }), 'both marks');
      const row = (first, last, ...marks) => [first, ...Array.from({ length: 7 }, (_, i) => marks[i] ?? ''), ...(scores ? [last] : [])];
      assert.deepEqual(now.rows, [row('', 'score', '20', '19', '18', '17', '16', '15', 'bull'), row('<i>ann', '0', 'closed', 'one mark'), row('benjamin', '0'), row('cat', '0')].slice(0, n + 1));
      assert.deepEqual([now.out, now.under, now.buttons], [[], true, true], JSON.stringify(now));
      assert.ok(now.mark >= 14, `the marks are ${now.mark} px wide`);
      if (theme === 'chalk') assert.deepEqual(now.short, []);  // no name is cut short (Arcade's letters are too wide to promise that)
      assert.equal(now.figure, size[0] === 1280);
    });
  }
});

// (here for its phone, though the big screens are the ones most often used for the TV view)
describe('a match won, in the TV view', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('who won, the achievements and an award have a place each, and nothing moves as the award goes', async () => {
    const page = await e2e.page('/');
    await startLocal(page, ['Ann', 'Bob']);
    await page.ev(() => { const later = window.setTimeout; window.setTimeout = (f, ms, ...a) => (ms === 6000 ? 0 : later(f, ms, ...a)); });  // (an award stays up)
    await page.playOut(0);
    await page.wait('.slip');
    for (const [width, height, views] of [[1920, 1080, [true, false]], [1280, 800, [true, false]], [820, 1180, [true, false]], [390, 844, [true]]]) for (const simple of views) {
      await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      const [up, gone] = await page.ev(async simple => {
        const [{ settings }, { renderGame }] = await Promise.all([import('/app.js'), import('/screens/game.js')]);
        const boxes = () => Object.fromEntries(['top', 'slip', 'earned', 'win', 'actions'].map(c => {
          const b = document.querySelector(`.game .side .${c}`)?.getBoundingClientRect();
          return [c, b && [b.top, b.bottom].map(Math.round)];
        }));
        Object.assign(settings, { view: 'tv', simple });
        renderGame();
        const up = boxes();
        document.querySelector('.slip').remove();
        return [up, boxes()];
      }, simple);
      const at = `${width}×${height}${simple ? ', Simple' : ''}`, inOrder = (...boxes) => boxes.every((b, i) => !i || boxes[i - 1][1] <= b[0] + 1);
      assert.ok(inOrder(up.top, up.slip, up.win, up.actions), `${at}: with the award, ${JSON.stringify(up)}`);
      assert.ok(inOrder(gone.top, gone.earned, gone.win, gone.actions), `${at}: without it, ${JSON.stringify(gone)}`);
      assert.deepEqual([gone.top, gone.win, gone.actions], [up.top, up.win, up.actions], `${at}: something moved`);
    }
  });
});
