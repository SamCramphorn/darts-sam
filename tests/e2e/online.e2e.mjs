// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Two people play each other online, each in a browser of their own, on a hosted site of our own:
// the throw for the bull, a match to its end, and a match one of them walks out of.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, beforeEach, test } from 'node:test';
import { after, open, until } from './lib.mjs';

let e2e, ann, bob, pair = 0;

// Signs in by email through the screens a new person sees.
async function signIn(name) {
  const page = await e2e.page('/?online=1#/online'), email = `${name.toLowerCase()}${pair}@example.com`;
  await until(async () => {
    if (await page.has('#mail-addr')) return true;
    if (await page.has('[data-act="mail"]')) await page.click('[data-act="mail"]', { ms: 1000 });
    else await page.click('[data-act="guest-signin"]', { ms: 1000 });
    return false;
  }, 'the box for the address', 20000);
  await page.fill('#mail-addr', email);
  await page.click('[data-act="mail-send"]');
  await page.wait('#mail-code');
  await page.fill('#mail-code', await until(() => {
    const m = e2e.log().match(new RegExp(`--- email to ${email} ---\\s+Your Darts S\\.A\\.M sign-in code is (\\d{3}) (\\d{3})`));
    return m && m[1] + m[2];
  }, 'the code'));
  await page.click('[data-act="mail-code"]');
  await page.wait('#welcome-name', 20000);
  await page.fill('#welcome-name', name);
  await page.ev(() => { const f = document.getElementById('welcome-flag'); if (f) { f.value = [...f.options].find(o => o.value).value; f.dispatchEvent(new Event('change', { bubbles: true })); } });
  await page.click('[data-act="welcome-name"]');
  await until(async () => {
    if (await page.has('[data-act="welcome-nocam"]')) await page.click('[data-act="welcome-nocam"]', { ms: 1000 });
    return page.has('[data-nav="online"]');
  }, 'the app after signing in', 20000);
  await until(() => page.ev(async () => (await import('/app.js')).connected), 'the live line', 20000);
  return page;
}

// A room made through the wizard, joined with its code, and started. first: who throws first, as the wizard has it.
async function begin({ first, legs = 1 }) {
  await ann.go('[data-nav="online"]', '[data-act="online-tab"][data-tab="create"]');
  await ann.go('[data-act="online-tab"][data-tab="create"]', '[data-act="online-game"][data-game="x01"]');
  await ann.click('[data-act="online-game"][data-game="x01"]');
  await ann.go('[data-act="online-wiz-next"]', '[data-act="online-first"]');
  await ann.click(`[data-act="online-first"][data-val="${first}"]`);
  await ann.click('[data-act="online-opt"][data-key="start"][data-val="301"]');
  const shown = () => ann.ev(() => +document.querySelector('[data-act="online-step"][data-key="legs"]').parentElement.querySelector('.online-step-val').textContent);
  for (let n = await shown(); n !== legs; n++) {
    await ann.click('[data-act="online-step"][data-key="legs"][data-dir="1"]');
    await until(async () => await shown() === n + 1, 'one leg more');
  }
  await ann.go('[data-act="online-create"]', '.online-lobby');
  const code = await ann.ev(async () => (await import('/app.js')).online.room.code);
  await bob.go('[data-nav="online"]', '[data-act="online-tab"][data-tab="join"]');
  await bob.go('[data-act="online-tab"][data-tab="join"]', '#online-code');
  await bob.fill('#online-code', code);
  await bob.go('[data-act="online-join"]', '.online-lobby');
  await ann.click('[data-act="online-start"]');
}
const onBoard = () => Promise.all([ann, bob].map(p => until(async () => (await p.match())?.online, 'the match on screen', 15000)));
// Waits for the throw, then throws; after a whole visit, "Carry on" ends the pause that follows it.
async function visit(page, ...darts) {
  await until(() => page.ev(async () => { const g = await import('/screens/game.js'); return !g.onlineWait(); }), 'the throw', 12000);
  await page.throw(...darts);
  if (darts.length === 3) await until(async () => {
    if (!await page.ev(async () => { const g = await import('/screens/game.js'); return g.onlineHolding(); })) return true;
    await page.click('.visithold [data-act="holdgo"]', { ms: 1000 });
    return false;
  }, 'the pause to end');
}
const both = (what, fn) => Promise.all([ann, bob].map(p => until(async () => fn(await p.match()), what)));
const history = page => page.ev(async () => (await fetch('/api/matches?limit=9')).json());

before(async () => { e2e = await open({ site: true }); }, { timeout: 120000 });
finish(() => e2e?.close());
// Two new people for each test: no match, room or history left over, and nobody near the site's 30 actions a minute.
beforeEach(async () => {
  pair++;
  [ann, bob] = await Promise.all([signIn('Ann'), signIn('Bob')]);
}, { timeout: 90000 });
afterEach(t => after(e2e, t));

test('a bull-off: the nearer dart throws first, and neither sees the other until both are in', async () => {
  await begin({ first: 'bull' });
  for (const p of [ann, bob]) await p.wait('.bullup.online');
  await ann.tap('S20');
  await bob.waitText('.bullup .pcard', /thrown, hidden until you throw/);
  assert.doesNotMatch(await bob.text('.bullup .pcard .big'), /mm/, 'how far Ann was is not said yet');
  await bob.tap('BULL');
  for (const p of [ann, bob]) await p.waitText('.bullup .banner', /Bob is closest and throws first/);
  await onBoard();
  for (const p of [ann, bob]) {
    const m = await p.match();
    assert.equal(m.players[m.current], 'Bob');
  }
});

test('a two-player match, first to 2 legs, ends the same on both screens and in both histories', async () => {
  await begin({ first: 'host', legs: 2 });
  await onBoard();
  await visit(ann, 'T20', 'T20', 'T20');
  await visit(bob, 'T20', 'S5', 'S1');
  await both('the same score on both screens', m => m.score.join() === '121,235');
  await visit(ann, 'T20', 'S11', 'BULL');
  await both('the first leg to Ann', m => m.legs.join() === '1,0');
  await visit(bob, 'S1', 'S1', 'S1');  // (the other throws first in the second leg)
  await visit(ann, 'T20', 'T20', 'T20');
  await visit(bob, 'S1', 'S1', 'S1');
  await visit(ann, 'T20', 'S11', 'BULL');
  await both('the match finished', m => m.winner === 0 && m.online.status === 'finished');
  for (const p of [ann, bob]) {
    const list = await until(async () => { const l = await history(p); return l.length && l; }, 'the match in the history', 15000);
    assert.equal(list.length, 1);
    assert.equal(list[0].winner, 'Ann');
  }
});

test('a mis-tapped winning dart can be taken back', async () => {
  await begin({ first: 'host' });
  await onBoard();
  await visit(ann, 'T20', 'T20', 'T20');
  await visit(bob, 'S1', 'S1', 'S1');
  await visit(ann, 'T20', 'S11', 'S10');
  await visit(bob, 'S1', 'S1', 'S1');
  await visit(ann, 'D20');
  await both('the winning dart on both screens', m => m.winner === 0);
  const undo = await until(() => ann.has('.actions [data-act="undo"]:not([disabled]), [data-act="online-correct-open"]'), 'Undo', 3000).catch(() => false);
  assert.ok(undo, 'there is no Undo after the winning dart');
});

test('a match left early: the one who stays is told, and nobody wins it', async () => {
  await begin({ first: 'host' });
  await onBoard();
  await visit(ann, 'S20', 'S5', 'S1');
  await visit(bob, 'S20');
  await bob.go('.game [data-act="quit"]', '.quitask');
  assert.match(await bob.text('.quitask'), /Nobody wins, and it counts as a match you left unfinished/);
  await bob.click('.quitask [data-quit="yes"]');
  await bob.wait('.online-page');
  await ann.wait('.leftask');
  assert.match(await ann.text('.leftask'), /Bob left/);
  await until(async () => {  // (it takes no answer in its first moments: it came up where she was tapping)
    if (!await ann.has('.leftask')) return true;
    await ann.click('.leftask [data-left="back"]', { ms: 1000 });
    return false;
  }, 'the question to go');
  await ann.wait('.online-page');
  assert.equal(await ann.match(), null);
  await ann.synced();
  assert.deepEqual(await history(ann), [], 'it is not in her history as a finished game');
});

test('a win because the other left is in the history without loading the app again', async () => {
  await begin({ first: 'host', legs: 2 });
  await onBoard();
  await visit(ann, 'T20', 'T20', 'T20');
  await visit(bob, 'S1', 'S1', 'S1');
  await visit(ann, 'T20', 'S11', 'BULL');
  await both('the first leg to Ann', m => m.legs.join() === '1,0');
  await bob.go('.game [data-act="quit"]', '.quitask');
  await bob.click('.quitask [data-quit="yes"]');
  await ann.wait('.leftask');
  const there = await until(async () => (await history(ann)).length, 'the win', 8000).catch(() => false);
  assert.ok(there, 'the win is not in her history 8 s later');
});
