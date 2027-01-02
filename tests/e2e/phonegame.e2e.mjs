// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A game's own layout on a phone: everything in sight, nothing that scrolls, nothing that jumps, and a
// swipe that is never a dart.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, startTournament, tournamentMatch, until } from './lib.mjs';

const pause = ms => new Promise(done => setTimeout(done, ms));
// A match between all of them, Ann to throw first. (.side has no box of its own in this layout, so startLocal() would wait for it for ever.)
const start = (page, gameId = 'x01', opts = {}, players = 9) => page.ev(async (id, own, n) => {
  const app = await import('/app.js'), { startMatch } = await import('/screens/start.js'), { gameById } = await import('/engine.js');
  const ids = [...app.players].sort((a, b) => a.name.localeCompare(b.name)).map(p => p.id).slice(0, n);
  startMatch('start', { gameId: id, ids, opts: { ...Object.fromEntries((gameById(id).options ?? []).map(o => [o.key ?? o.id, o.default ?? o.def]).filter(([k, v]) => k && v !== undefined)), ...own } }, ids);
}, gameId, opts, players);
const phone = async (e2e, [width, height], gameId = 'x01', players = 2, opts = {}) => {
  const page = await e2e.page('/', { size: [width, height] });
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await until(() => page.ev(async n => (await import('/app.js')).players.length === n, players), 'the players');
  await page.ev(async () => { const app = await import('/app.js'); Object.assign(app.settings, { view: 'cards', tvCam: true, turnHold: 0 }); app.saveSettings(); });  // (a test before this one may have left TV view on, its close-up off, or the pause between turns)
  await start(page, gameId, opts);
  await page.wait('.game.phone .actions');
  return page;
};
const drag = async (page, from, to) => {
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= 6; i++) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * i / 6, y: from.y + (to.y - from.y) * i / 6 }] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
// Straight to a later point of the match: darts as [segment, multiple] ([0, 0] is a miss), saved as the app saves its own, for
// it takes up the saved match again when a page has just opened.
const thrown = (page, list) => page.ev(async list => {
  const [app, { compute }, { renderGame }] = await Promise.all([import('/app.js'), import('/engine.js'), import('/screens/game.js')]);
  const { match, store } = app;  // (and no waiting from here on: a sync that ends puts a fresh copy of the match in its place)
  for (const [seg, mult] of list) {
    match.log.push({ t: 'dart', seg, mult, src: 'tap' });
    if (compute(match).turnOver) match.log.push({ t: 'next' });
  }
  store.set('match', match);
  renderGame();
}, list);
// What everybody held before this match has arrived: until then nothing is shown as earned (earned.js).
const held = page => until(() => page.ev(async () => !!(await import('/screens/earned.js')).bases?.of.every(Boolean)), 'what they had earned before');
const darts = page => page.ev(async () => (await import('/app.js')).match.log.length);
const middle = (page, sel) => page.ev(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const tv = async page => {
  await page.ev(async () => { const app = await import('/app.js'); app.settings.view = 'tv'; app.saveSettings(); (await import('/screens/game.js')).renderGame(); });
  await page.wait('.game.phone.close');
};
// Everybody's lives in Killer as they can be read on the screen: "Ann 3 K", or what hides them.
const lives = page => page.ev(() => [...document.querySelectorAll('.pg-now, .pg-line, .pg-cell')].map(box => {
  const b = box.getBoundingClientRect(), seen = e => { const r = e.getBoundingClientRect(), on = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.width > 4 && r.top >= b.top && r.bottom <= b.bottom && r.left >= b.left && r.right <= b.right && !!on && box.contains(on); };
  const l = box.querySelector('.pg-lives'), k = box.querySelector('.pg-killer');
  return `${box.querySelector('.pg-name').textContent.trim()} ${l && seen(l) ? l.dataset.n ?? l.textContent : 'unseen'}${k ? (seen(k) ? ' K' : ' K unseen') : ''}`;
}).sort());
// Words that run out of their button, in every theme.
const cut = (page, sel) => page.ev(async sel => {
  const { THEMES } = await import('/app.js'), root = document.documentElement, was = root.className, out = [];
  for (const { id } of THEMES) {
    root.className = `t-${id}`;
    await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); await document.fonts.ready;
    for (const b of document.querySelectorAll(sel)) {
      const r = b.getBoundingClientRect(), words = new Range();
      words.selectNodeContents(b.lastChild);
      const w = words.getBoundingClientRect();
      if (w.left < r.left - .6 || w.right > r.right + .6 || r.right > innerWidth + .6) out.push(`${id}: ${b.textContent.trim()}`);
    }
  }
  root.className = was;
  return out;
}, sel);
const enlarged = page => page.ev(() => +new DOMMatrixReadOnly(getComputedStyle(document.getElementById('board')).transform).a.toFixed(2));  // 1: all of the board
// What is wrong with the screen as it stands: anything that scrolls, is off it, or lies under something else.
const wrong = page => page.ev(() => {
  const out = [], on = e => e.getClientRects().length > 0, name = e => e.className?.baseVal ?? (e.className || e.dataset.act);
  if (document.scrollingElement.scrollHeight > innerHeight + 1) out.push('the page scrolls');
  for (const e of document.querySelectorAll('.game *')) if (on(e) && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1) out.push(`${name(e)} scrolls`);
  const parts = ['.side > .top', '.pg-scores', '.boardwrap', '.side > .actions'].map(s => [s, document.querySelector(s).getBoundingClientRect()]);
  for (const [i, [a, r]] of parts.entries()) {
    if (r.top < -1 || r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) out.push(`${a} is off the screen`);
    for (const [b, q] of parts.slice(i + 1)) if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1) out.push(`${a} lies over ${b}`);
  }
  for (const e of document.querySelectorAll('.game .top button, .game .actions button, .pg-in .slot, .pg-big')) {
    const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!top || (!e.contains(top) && !top.contains(e))) out.push(`${name(e)} is covered`);
  }
  const boxes = [...document.querySelectorAll('.pg-in .slot:not(.total)')].map(e => e.getBoundingClientRect());
  if (boxes.length !== 3 || boxes.some(r => Math.abs(r.top - boxes[0].top) > 1 || Math.abs(r.width - boxes[0].width) > 1.5)) out.push('the three darts are not in line');
  for (const tr of document.querySelectorAll('.pg-marks tbody tr')) {  // Cricket: marks to be made out, each in its own row
    const row = tr.getBoundingClientRect(), n = tr.querySelector('.pg-name')?.textContent;
    for (const e of tr.querySelectorAll('.mark svg, .pts, .pg-name')) { const r = e.getBoundingClientRect(); if (r.top < row.top - 1 || r.bottom > row.bottom + 1) out.push(`${name(e) || 'a mark'} of ${n} is out of its row`); }
    if ([...tr.querySelectorAll('.mark svg')].some(e => e.getBoundingClientRect().width < 20)) out.push(`the marks of ${n} are too small`);
  }
  return out;
});
const places = page => page.ev(() => ['.boardwrap', '.side > .actions'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); }).join(' | '));

for (const size of [[360, 640], [390, 844], [844, 390]]) describe(`the phone layout, ${size.join('×')}`, () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('the shot clock is in the bar, and nothing gives way to it', async () => {
    const page = await phone(e2e, size), without = await places(page);
    await start(page, 'x01', { shotTimer: 20 });
    await page.wait('.game.phone .shot-clock');
    assert.deepEqual(await wrong(page), []);
    assert.equal(await places(page), without);
    const [clock, bar] = await page.ev(() => ['.shot-clock', '.side > .top'].map(s => { const r = document.querySelector(s).getBoundingClientRect(); return [r.top, r.bottom].map(Math.round); }));
    assert.ok(clock[0] >= bar[0] && clock[1] <= bar[1], `${clock} is not in the bar, ${bar}`);
  });

  for (const [gameId, ...beds] of [['x01', 'T20', 'S20', 'S5'], ['cricket', 'S20', 'S5', 'S1']]) for (const view of ['the board', 'TV view']) test(`${gameId}, ${view}: all of it is in sight, and stays where it is through a visit`, async () => {
    const page = await phone(e2e, size, gameId);
    if (view === 'TV view') await tv(page);
    const at = await places(page);
    for (const bed of beds) {
      assert.deepEqual(await wrong(page), []);
      await page.throw(bed);
      assert.equal(await places(page), at, `the board or the buttons moved at ${bed}`);
    }
    await until(() => page.ev(() => document.querySelector('.pg-now .pg-name, .pg-marks .cur .pg-name').textContent.includes('Bob')), "Bob's turn");
    assert.deepEqual(await wrong(page), []);
    assert.equal(await places(page), at, 'the board or the buttons moved for the next player');
  });
});

describe('the phone layout under a finger', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  test('a swipe over the board is not a dart, and a tap is', async () => {
    const page = await phone(e2e, [360, 640]), c = await middle(page, '#board');
    await drag(page, { x: c.x, y: c.y + 90 }, { x: c.x, y: c.y - 60 });
    await pause(300);
    assert.equal(await darts(page), 0);
    await drag(page, { x: c.x, y: c.y - 60 }, { x: c.x, y: c.y - 60 });
    await until(async () => await darts(page) === 1, 'the tap to count');
  });

  test('in TV view, dragging the zoomed-in board pans it and Reset snaps it back', async () => {
    const page = await phone(e2e, [360, 640]);
    await tv(page);
    await until(async () => await enlarged(page) > 1.5, 'the TV close-up');
    const c = await middle(page, '#board');
    const before = await page.ev(() => document.querySelector('#board').style.transform);
    await drag(page, { x: c.x, y: c.y }, { x: c.x - 60, y: c.y + 60 });
    await pause(150);
    const afterPan = await page.ev(() => document.querySelector('#board').style.transform);
    assert.notEqual(afterPan, before, 'dragging pans the zoomed-in TV view board');
    assert.equal(await darts(page), 0, 'dragging does not score a dart');
    assert.equal(await page.has('.tvcam-tag .pg-zoom.panned'), true, 'Reset button appears when panned');
    await page.click('.tvcam-tag .pg-zoom.panned');
    await until(async () => !(await page.has('.tvcam-tag .pg-zoom.panned')), 'Reset clears manual view');
  });

  test('End turn tapped twice ends one turn', async () => {
    const page = await phone(e2e, [360, 640]);
    await page.throw('T20');
    await pause(500);
    const b = await middle(page, '.side > .actions > :last-child'), was = await darts(page);
    await drag(page, b, b);
    await drag(page, b, b);
    await pause(400);
    assert.equal(await darts(page), was + 1);
  });

  test('a dart is put right without the board moving', async () => {
    const page = await phone(e2e, [360, 640]);
    await page.throw('T20');
    const at = await page.ev(() => document.querySelector('#board').getBoundingClientRect().top);
    await page.click('.pg-in [data-act="local-edit-slot"]');
    await page.wait('.online-correct-acts');
    assert.equal(await page.ev(() => document.querySelector('#board').getBoundingClientRect().top), at);
    await page.ev(() => document.querySelector('.online-correct-acts [data-act="local-edit-miss"]').click());
    await until(() => page.ev(() => document.querySelector('.pg-big').textContent.trim() === '501'), 'the score to be put right');
  });

  test('an achievement is in the way of neither the next dart nor the score', async () => {
    const page = await phone(e2e, [390, 664]);
    await tv(page);
    await held(page);
    await page.throw('BULL');
    await page.wait('.pg-line .slip');
    await pause(1500);  // the close-up is back from the bull
    assert.deepEqual(await wrong(page), []);
    assert.deepEqual(await page.ev(async () => {  // (the panels of Score sheet are see-through)
      const { THEMES } = await import('/app.js'), root = document.documentElement, was = root.className, out = [];
      for (const { id } of THEMES) {
        root.className = `t-${id}`;
        const behind = getComputedStyle(document.querySelector('.pg-line .slip')).backgroundColor;
        if (/^rgba|transparent/.test(behind)) out.push(`${id}: ${behind}`);
      }
      root.className = was;
      return out;
    }), [], 'what it lies over shows through it');
    await page.throw('BULL');  // (it says so when anything lies over the bed)
    assert.equal(await page.ev(() => !!document.querySelector('.pg-line .slip')), true, 'the achievement was still up');
    assert.match(await page.ev(() => document.querySelector('.pg-big').textContent), /401/);
  });

  test('an achievement leaves the visit just thrown to be put right', async () => {
    const page = await phone(e2e, [360, 640]);
    await held(page);
    await page.throw('T20', 'S20', 'T20');
    await page.wait('.pg-line .slip');
    await pause(400);
    assert.deepEqual(await page.ev(() => {
      const fix = document.querySelector('.pg-line [data-act="local-fix-open"]').getBoundingClientRect(), left = document.querySelector('.pg-line .pg-left');
      return { hit: !!document.elementFromPoint(fix.left + fix.width / 2, fix.top + fix.height / 2)?.closest('[data-act="local-fix-open"]'), size: fix.width >= 44 && fix.height >= 44, left: left.textContent };
    }), { hit: true, size: true, left: '361' });
    await page.click('.pg-line [data-act="local-fix-open"]');
    await page.wait('.online-correct-acts');
  });

  // (phoneScoring's switch: Total, Each dart or Board. The grid takes most of a small phone, and the line about the next turn takes a row too.)
  test('with the grid of darts up, the line between two turns leaves the score box whole', async () => {
    const page = await phone(e2e, [360, 640]);
    try {
      await page.ev(async () => { localStorage.setItem('dartssam.phoneScoring', '1'); const app = await import('/app.js'); app.settings.turnHold = 4; app.saveSettings(); });
      await page.throw('T20', 'S20', 'S5');
      await page.ev(async () => (await import('/screens/game.js')).setEntry('darts'));
      await page.wait('.game.phone.asks .dartgrid:not([hidden])');
      assert.deepEqual(await page.ev(() => {
        const box = document.querySelector('.pg-now').getBoundingClientRect();
        return [...document.querySelectorAll('.pg-in > *, .pg-in .slot')].filter(e => e.getClientRects().length)
          .filter(e => { const r = e.getBoundingClientRect(); return r.top < box.top - 1 || r.bottom > box.bottom + 1; }).map(e => e.className);
      }), []);
      assert.match(await page.ev(() => document.querySelector('.pg-in').innerText), /Bob[^]*501/);
    } finally { await page.ev(() => localStorage.removeItem('dartssam.phoneScoring')); }
  });

  // (its box was once given the Play screen's place for a class of the same name)
  test('a dart suggested to set up a finish is in line with the two thrown', async () => {
    const page = await phone(e2e, [360, 640], 'c121');
    await page.throw('T20', 'S19');
    await page.wait('.pg-in .slot.sets-up');
    assert.deepEqual(await wrong(page), []);
    assert.match(await page.ev(() => document.querySelector('.pg-now .pg-small').textContent), /^2 of 9 thrown · target 121/);
  });

  test('what a table game leaves out is behind ⋯, from its top, with Close in reach', async () => {
    const page = await phone(e2e, [360, 640], 'c121');
    assert.equal(await page.has('.side table'), false);
    await page.click('.game [data-act="view-open"]');
    await page.wait('.view-sheet .pg-more-table');
    const seen = () => page.ev(() => {
      const on = s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; };
      return { title: on('.view-sheet h3'), firstRow: on('.pg-more-table tr'), close: on('.view-sheet .modal-actions button'), whole: (t => t.scrollHeight <= t.clientHeight + 1)(document.querySelector('.pg-more-table')) };
    });
    assert.deepEqual(await seen(), { title: true, firstRow: true, close: true, whole: true });
    const at = await page.ev(() => { const o = document.querySelector('.view-opts'); o.scrollTop = 60; return o.scrollTop; });
    await page.ev(() => document.querySelector('.view-opts [data-act="ghost-darts"]').click());
    await pause(200);
    assert.equal(await page.ev(() => document.querySelector('.view-opts').scrollTop), at, 'an option changed: the sheet is where it was');
  });

  // (these games had a close-up of their own under the TV view's, so "Full board" was another close-up)
  for (const view of ['the board', 'TV view']) test(`a game after one bed, ${view}: Full board is all of it, and the bed is still lit`, async () => {
    const page = await phone(e2e, [360, 640], 'bobs27');
    if (view === 'TV view') await tv(page);
    const button = () => page.ev(() => document.querySelector('.pg-zoom').textContent.trim());
    await until(async () => await enlarged(page) > 1.5, 'the close-up');
    assert.equal(await button(), 'Full board');
    await page.click('.pg-zoom');
    await until(async () => await enlarged(page) === 1, 'the whole board');
    assert.deepEqual([await button(), await page.has('#board .b-target')], ['Close-up', true]);
    assert.deepEqual(await wrong(page), []);
    await page.throw('S6');
    assert.equal(await darts(page), 1, 'a bed far from the lit one can be tapped');
  });

  test('a dart is put right on the whole board, in a game after one bed too', async () => {
    const page = await phone(e2e, [360, 640], 'bobs27');
    await page.click('.game [data-act="miss"]');
    await page.click('.pg-in [data-act="local-edit-slot"]');
    await page.wait('.online-correct-acts');
    await until(async () => await enlarged(page) === 1, 'the whole board');
    await page.tap('D1');
    await until(() => page.ev(() => !document.querySelector('.online-correct-acts') && document.querySelector('.pg-in .slot b').textContent === 'D1'), 'the dart to be put right');
  });

  test('who wins a leg and starts the next can still put that visit right', async () => {
    const page = await phone(e2e, [360, 640], 'x01', 2, { start: 101, legs: 2 });
    await thrown(page, [[0, 0], [0, 0], [0, 0], [17, 3], [25, 2]]);  // Ann misses, Bob goes out with two darts
    await page.wait('.pg-now .pg-last');
    assert.deepEqual(await page.ev(() => {
      const b = document.querySelector('.pg-now [data-act="local-fix-open"]'), r = b.getBoundingClientRect(), x = r.left + r.width / 2;
      let high = 0; for (let y = r.top; y < r.bottom; y++) if (b.contains(document.elementFromPoint(x, y))) high++;
      return { name: document.querySelector('.pg-now .pg-name').textContent.trim(), says: b.textContent.replace(/\s+/g, ' ').trim(), size: r.width >= 44 && high >= 43 };
    }), { name: 'Bob', says: 'T17 Bull101', size: true });
    assert.deepEqual(await wrong(page), []);
    await page.click('.pg-now [data-act="local-fix-open"]');
    await page.wait('.online-correct-acts');
  });

  test('99 Darts keeps hits, points and best streak in view on a small phone', async () => {
    const page = await phone(e2e, [360, 640], 'd99');
    await thrown(page, [...Array(192).fill([20, 3]), [1, 1], [20, 2]]);
    assert.deepEqual(await page.ev(() => {
      const line = document.querySelector('.pg-now .pg-small');
      const visible = [...line.children].filter(el => el.getBoundingClientRect().bottom <= line.getBoundingClientRect().bottom);
      return [document.querySelector('.pg-now .pg-big').textContent, ...visible.slice(0, 3).map(el => el.textContent)];
    }), ['97', '98 of 99 thrown', ' · 290 points', ' · Best streak 96']);
    assert.deepEqual(await wrong(page), []);
  });

  // (most games end on "Ann wins!"; 99 Darts says how, in a sentence, which was once a line of tiny letters)
  test('how a match ended can be read, also when it takes a sentence', async () => {
    const page = await phone(e2e, [360, 640], 'd99');
    await thrown(page, Array.from({ length: 197 }, (_, k) => [k % 6 < 3 ? 20 : 5, 1]));  // all but the last: Ann hits the 20, Bob the 5
    assert.match(await page.ev(() => document.querySelector('.pg-now .pg-small').textContent), /^98 of 99 thrown/);
    await page.click('.game [data-act="miss"]');
    await page.wait('.game.phone.over .pg-now.long');
    assert.deepEqual(await page.ev(() => {
      const box = document.querySelector('.pg-now').getBoundingClientRect(), e = document.querySelector('.pg-big'), words = new Range();
      words.selectNodeContents(e);
      const r = words.getBoundingClientRect();
      return { says: e.textContent.trim(), large: parseFloat(getComputedStyle(e).fontSize) >= 15, inside: r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right };
    }), { says: 'Ann wins with 99 of 99 in the 20 (100%).', large: true, inside: true });
  });

  // (a rule for the layout before this one kept 106 px free under them, and a small phone had no room left for the stats)
  test('after a match with a video of it, the buttons still stand at the foot', async () => {
    const page = await phone(e2e, [360, 640], 'x01', 2, { start: 101 }), foot = () => page.ev(() => Math.round(innerHeight - document.querySelector('.game.phone.over .side > .actions').getBoundingClientRect().bottom));
    await page.throw('T20', 'S1', 'D20');
    await page.wait('.game.phone.over .side > .tools [data-act="matchstats"]');
    const was = await foot();
    assert.ok(was <= 12, `${was} px under them`);
    await page.ev(() => document.querySelector('.game .side > .tools').insertAdjacentHTML('afterbegin', '<button class="ghost" data-act="replay-video">Video replay</button>'));  // (it takes cameras to have one)
    assert.equal(await foot(), was);
  });

  test('Killer: everybody\'s lives, and who is a killer, are in sight all the time', async () => {
    const page = await phone(e2e, [360, 640], 'killer', 2, { lives: 3, mode: 'classic' });
    const at = await places(page);
    await page.throw('S20');
    await until(async () => (await lives(page)).join() === 'Ann 3,Bob 3', 'Bob to throw for a number');
    await page.throw('S5');
    await page.throw('D20', 'D5');
    assert.deepEqual(await lives(page), ['Ann 3 K', 'Bob 2']);
    await page.throw('D5');
    await until(() => page.ev(() => document.querySelector('.pg-now .pg-name').textContent.includes('Bob')), "Bob's turn");
    assert.deepEqual(await lives(page), ['Ann 3 K', 'Bob 1']);
    assert.deepEqual(await wrong(page), []);
    await page.throw('D5');  // Bob's own: he is a killer now
    assert.deepEqual(await lives(page), ['Ann 3 K', 'Bob 1 K']);
    assert.equal(await places(page), at, 'the board or the buttons moved');
  });

  // (what they had earned stood beside it, and took all the height there was)
  test('on its side, who won a first match can be read, whatever they earned', async () => {
    const page = await phone(e2e, [640, 360], 'x01', 2, { start: 301 });
    await held(page);
    await thrown(page, [[20, 3], [20, 3], [20, 3], [20, 3], [20, 3], [20, 3], [20, 3], [11, 3]]);
    await page.throw('D14');
    await page.wait('.game.phone.over .side > .earned > b:nth-of-type(3)');
    assert.deepEqual(await page.ev(() => {
      const R = s => document.querySelector(s).getBoundingClientRect(), box = R('.pg-now'), big = document.querySelector('.pg-big'), b = big.getBoundingClientRect(), earned = R('.side > .earned'), stats = R('.matchstats');
      return { says: big.textContent.trim(), large: parseFloat(getComputedStyle(big).fontSize) >= 20, inside: b.top >= box.top && b.bottom <= box.bottom && b.right <= box.right,
        seen: big.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)), earned: earned.height >= 30 && earned.bottom <= innerHeight, apart: earned.top >= stats.bottom - 1 };
    }), { says: 'Ann wins!', large: true, inside: true, seen: true, earned: true, apart: true });
  });

  // (the figure is the next target by then: it once said "122 left")
  test('a finish: what came of it is said, and which is next', async () => {
    const page = await phone(e2e, [360, 640]), note = () => page.ev(() => document.querySelector('.pg-now.flash .pg-small, .pg-now.ton .pg-small, .pg-now.bust .pg-small')?.textContent ?? '');
    try {
      await page.ev(async () => { const app = await import('/app.js'); app.settings.visitFlash = true; app.saveSettings(); });
      await start(page, 'c121', {}, 1);
      await page.wait('.game.phone .actions');
      await page.throw('T20', 'T11', 'D14');
      await until(async () => await note() === 'Checked out 121 in 3, now 122', 'what the finish came to');
      await start(page, 'rcheckout', { darts: 3 });
      await until(() => page.ev(async () => (await import('/app.js')).match.gameId === 'rcheckout'), 'the other game');
      const [was, next] = await page.ev(async () => { const { match } = await import('/app.js'), { compute } = await import('/engine.js'); return compute(match).list; });
      for (let i = 0; i < 3; i++) { await page.click('.game [data-act="miss"]'); await until(async () => await darts(page) > i, 'the miss to count'); }
      await until(async () => await note() === `Missed ${was}, now ${next}`, 'what the misses came to');
    } finally { await page.ev(async () => { const app = await import('/app.js'); app.settings.visitFlash = false; app.saveSettings(); }); }
  });

  // (the corners of its square lie right over Undo and End turn)
  test('beside the round board there is nothing to hit, on its numbers a miss', async () => {
    const page = await phone(e2e, [360, 640]), b = await page.ev(() => { const r = document.querySelector('#board').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }; });
    for (const [x, y] of [[.03, .97], [.97, .97], [.1, .93], [.03, .03]]) { const p = { x: b.x + b.w * x, y: b.y + b.w * y }; await drag(page, p, p); }
    await pause(300);
    assert.equal(await darts(page), 0);
    const three = { x: b.x + b.w / 2, y: b.y + b.w * .97 };
    await drag(page, three, three);
    await until(async () => await darts(page) === 1, 'the miss to count');
    assert.equal(await page.ev(() => document.querySelector('.pg-in .slot b').textContent), 'Miss');
  });

  test('the winning dart tapped twice presses nothing that came up under it', async () => {
    const page = await phone(e2e, [360, 640], 'x01', 2, { start: 101 });
    await page.throw('T20', 'S9');
    const a = 13 * Math.PI / 10, at = await page.ev((x, y) => { const r = document.querySelector('#board').getBoundingClientRect(), k = r.width / 452; return { x: r.left + r.width / 2 + x * k, y: r.top + r.height / 2 - y * k }; }, 166 * Math.sin(a), 166 * Math.cos(a));  // D16
    await drag(page, at, at);
    await page.wait('.game.phone.over .tools button');
    const under = await page.ev(() => { const b = document.querySelector('.game.over .tools button').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await drag(page, under, under);  // (straight after it: the second tap, on the first button there is)
    await pause(300);
    assert.equal(await page.ev(() => document.querySelector('.game').matches('.over') && !document.querySelector('.matchstats').hidden && !document.querySelector('.modal-back')), true);
    await pause(400);
    await page.click('.game.over .tools button');
    await until(() => page.ev(() => document.querySelector('.matchstats').hidden), 'the board to come back');
  });

  for (const lang of ['de', 'nl']) test(`${lang}: while a dart is put right every word is inside its button, in every theme`, async () => {
    const page = await phone(e2e, [320, 568]);
    await page.ev(async lang => { const i = await import('/i18n.js'); await i.loadLang(lang); i.setLang(lang, { persist: false }); }, lang);
    await page.throw('T20', 'S20', 'S19');
    for (const pick of ['.pg-line [data-act="local-fix-open"]', '.online-correct-acts [data-act="local-edit-slot"]']) {
      await page.click(pick);
      await page.wait('.online-correct-acts');
      assert.deepEqual(await cut(page, '.online-correct-acts button'), []);
    }
  });

  test("on its side, a table game's options are beside its table", async () => {
    const page = await phone(e2e, [640, 360], 'c121');
    await page.click('.game [data-act="view-open"]');
    await page.wait('.view-sheet .pg-more-table');
    assert.deepEqual(await page.ev(() => {
      const o = document.querySelector('.view-opts').getBoundingClientRect(), t = document.querySelector('.pg-more-table').getBoundingClientRect(), b = [...document.querySelectorAll('.view-opts > :not(.pg-more-table)')].map(e => e.getBoundingClientRect());
      return { firstTwo: b.slice(0, 2).every(r => r.top >= o.top - 1 && r.bottom <= o.bottom + 1), beside: b.every(r => r.left >= t.right) };
    }), { firstTwo: true, beside: true });
  });

  test('a sport keeps the layout it had', async () => {
    const page = await phone(e2e, [360, 640]);
    await start(page, 'bowling');
    await until(() => page.ev(async () => (await import('/app.js')).match.gameId === 'bowling' && !document.querySelector('.game.phone')), 'the other layout');
  });
});

describe('a phone with six players', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Wilhelmina Moore'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  for (const size of [[320, 568], [360, 560]]) test(`${size.join('×')}, 501: there is room for the darts of this visit`, async () => {
    const page = await phone(e2e, size, 'x01', 6);
    assert.deepEqual(await wrong(page), []);
    await page.throw('T20', 'S5');
    assert.deepEqual(await wrong(page), []);
    assert.equal(await page.ev(() => [...document.querySelectorAll('.pg-in .slot:not(.total) b')].map(e => e.textContent).join(' ')), 'T20 5 –');
  });

  test('a tournament is set up and played on a phone, to its winner', async () => {
    const page = await e2e.page('/', { size: [390, 844] });
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await until(() => page.ev(async () => (await import('/app.js')).players.length === 6), 'the players');
    await page.ev(async () => { const app = await import('/app.js'); Object.assign(app.settings, { view: 'cards', turnHold: 0 }); app.saveSettings(); });
    await startTournament(page, 'Phone Cup', ['Ann', 'Bob', 'Cat']);
    for (const last of [false, true]) {
      await tournamentMatch(page);
      await page.wait('.game.phone .actions');
      assert.deepEqual(await wrong(page), []);
      assert.equal((await page.playOut(0)).winner, 0);
      await page.wait('.game.phone.over');
      const back = await page.ev(() => { const b = document.querySelector('.game.over [data-act="tour-back"]').getBoundingClientRect(); return b.width > 0 && b.top >= 0 && b.bottom <= innerHeight + 1; });
      assert.ok(back, 'the way back to the bracket is in sight');
      await page.go('.game.over [data-act="tour-back"]', '.tour-body .bracket');
      if (!last) await page.wait('.tour-foot [data-act="tour-play"]');
    }
  });

  for (const [n, ...size] of [[6, 360, 640], [6, 750, 342], [4, 320, 568], [4, 360, 640]]) test(`${n} players, ${size.join('×')}, 501 over legs: a short name is whole, its score in its cell, and the cell with the pencil in line with the others, in every theme`, async () => {
    const page = await phone(e2e, size, 'x01', 6, { legs: 3 });
    if (n < 6) { await start(page, 'x01', { legs: 3 }, n); await page.wait(`.pg-cell:nth-child(${n - 1}):last-child`); }
    await page.throw('T20', 'S5', 'S1');
    await page.wait('.pg-cell[data-act="local-fix-open"]');
    assert.deepEqual(await page.ev(async () => {
      const { THEMES } = await import('/app.js'), root = document.documentElement, was = root.className, bad = [];
      const frame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      for (const { id } of THEMES) {
        root.className = `t-${id}`; await frame(); await document.fonts.ready; await frame();
        const cells = [...document.querySelectorAll('.pg-cell')], pencil = cells.find(c => c.matches('button'));
        for (const n of document.querySelectorAll('.pg-cell .pg-name')) if (n.textContent.trim().length < 4 && n.scrollWidth > n.clientWidth) bad.push(`${id}: ${n.textContent.trim()} is cut`);
        for (const c of cells) if (c.scrollWidth > c.clientWidth + 1) bad.push(`${id}: ${c.textContent.trim()} runs out of its cell`);
        const middle = c => { const r = c.querySelector('.pg-left').getBoundingClientRect(); return r.top + r.height / 2; };
        const beside = cells.find(c => c !== pencil && Math.abs(c.getBoundingClientRect().top - pencil.getBoundingClientRect().top) < 1);
        if (!beside || Math.abs(middle(pencil) - middle(beside)) > 1) bad.push(`${id}: the cell with the pencil is out of line`);
      }
      root.className = was;
      return bad;
    }), []);
  });

  for (const size of [[320, 568], [568, 320]]) test(`Killer, ${size.join('×')}: everybody's lives are in sight, before and after a visit`, async () => {
    const page = await phone(e2e, size, 'killer', 6, { lives: 3, mode: 'classic' });
    await thrown(page, [[20, 1], [5, 1], [9, 1], [12, 1], [17, 1], [3, 1]]);
    await page.throw('D20', 'D5');
    const all = bob => ['Ann 3 K', `Bob ${bob}`, 'Cat 3', 'Dan 3', 'Eve 3', 'Wilhelmina Moore 3'];
    assert.deepEqual(await lives(page), all(2));
    await page.throw('D5');
    await page.wait('.pg-cell[data-act="local-fix-open"]');
    assert.deepEqual(await lives(page), all(1));
    assert.deepEqual(await wrong(page), []);
  });

  for (const size of [[360, 640], [750, 342]]) test(`Cricket, ${size.join('×')}: every mark can be made out, and the last visit put right`, async () => {
    const page = await phone(e2e, size, 'cricket', 6);
    await page.throw('T20', 'S19', 'S5');
    await until(() => page.ev(() => document.querySelector('.pg-marks .cur .pg-name').textContent.includes('Bob')), "Bob's turn");
    await pause(300);
    assert.deepEqual(await wrong(page), []);
    assert.deepEqual(await page.ev(() => {  // how far up and down from its middle a finger finds the button
      const b = document.querySelector('.pg-marks [data-act="local-fix-open"]'), r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      const far = by => { let n = 0; while (n < 40 && b.contains(document.elementFromPoint(x, y + by * (n + 1)))) n++; return n; };
      return { name: b.innerText.trim(), high: far(1) + far(-1) + 1 >= 43 };
    }), { name: 'Ann', high: true });
    await page.click('.pg-marks [data-act="local-fix-open"]');
    await page.wait('.online-correct-acts');
  });
});
