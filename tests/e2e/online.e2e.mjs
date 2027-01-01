// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Two people play each other online, each in a browser of their own, on a hosted site of our own:
// the throw for the bull, a match to its end, and a match one of them walks out of.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, beforeEach, test } from 'node:test';
import { after, open, signIn, until, visit } from './lib.mjs';

let e2e, ann, bob, pair = 0;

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
const both = (what, fn) => Promise.all([ann, bob].map(p => until(async () => fn(await p.match()), what)));
const history = page => page.ev(async () => (await fetch('/api/matches?limit=9')).json());

before(async () => { e2e = await open({ site: true }); }, { timeout: 120000 });
finish(() => e2e?.close());
// Two new people for each test: no match, room or history left over, and nobody near the site's 30 actions a minute.
beforeEach(async () => {
  if (++pair % 5 === 0) await e2e.restart();  // (it sends one address ten sign-in emails a minute, and counts them in its memory)
  [ann, bob] = await Promise.all(['Ann', 'Bob'].map(name => signIn(e2e, name, `${name.toLowerCase()}${pair}@example.com`)));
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

test('Simple mode and the TV view: what the other player sends comes up over the title row, and Chat opens all of it', async () => {
  await begin({ first: 'host' });
  await onBoard();
  await visit(ann, 'T20', 'S5');
  await bob.ev(async () => { const [{ settings }, g] = await Promise.all([import('/app.js'), import('/screens/game.js')]); Object.assign(settings, { simple: false, view: 'cards' }); g.renderGame(); });  // (who is new has Ann's two)
  const boxes = () => ann.ev(() => Object.fromEntries(['.top', '.simple-rem', '.simple-visit', '.actions', '[data-act="view-open"]', '[data-act="quit"]', '.boardwrap', '.tvbar', '.chat-notice'].map(q => {
    const b = [...document.querySelectorAll(`.game ${q}`)].find(e => e.getClientRects().length)?.getBoundingClientRect();
    return [q, b ? [b.left, b.top, b.right, b.bottom].map(Math.round) : null];
  })));
  const writes = async text => { await bob.fill('#online-chat-input', text); await bob.click('[data-act="online-chat-send"]'); };
  await bob.go('.game [data-act="online-chat-toggle"]', '#online-chat-input');
  const views = [['tv', 1280, 860], ['tv', 390, 844], ['cards', 844, 390]], bare = [];
  const see = async ([view, width, height]) => {
    await ann.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 900 });
    await ann.ev(async view => { const [{ settings }, g] = await Promise.all([import('/app.js'), import('/screens/game.js')]); Object.assign(settings, { simple: true, view }); g.renderGame(); }, view);
  };
  for (const v of views) { await see(v); bare.push(await boxes()); }
  for (const [i, v] of views.entries()) {
    const { '.chat-notice': none, ...before } = bare[i], at = v.join(' '), n = i + 1;
    assert.equal(none, null, at);
    await see(v);
    await writes(`Nice <i>darts</i> ${n}`);
    await ann.waitText('.chat-notice', new RegExp(`^Bob 💬 Nice <i>darts</i> ${n}$`));
    const { '.chat-notice': notice, ...after } = await boxes();
    assert.deepEqual(after, before, `${at}: something moved`);
    assert.ok(notice[1] <= before['.top'][1] && notice[3] >= before['.top'][3] && notice[3] <= before['.simple-rem'][1], `${at}: ${notice} is not over the title row alone, ${before['.top']}`);
    assert.equal(await ann.text('.tools .online-chat-badge'), String(n), at);
  }
  // answered from the sheet: the box stays the same one while the match goes on under it, and Escape closes it
  await ann.go('.tools [data-act="online-chat-sheet"]', '.chat-sheet .online-chat-input');
  await ann.waitText('.chat-sheet .online-chat-list', /Nice <i>darts<\/i> 3/);
  assert.equal(await ann.has('.online-chat-badge'), false, 'all of it is read');
  await ann.fill('.chat-sheet .online-chat-input', 'Thank');
  await ann.ev(async () => {  // (with Bob's camera on, and Bob speaking by turns)
    const [{ match, rtc }, g] = await Promise.all([import('/app.js'), import('/screens/game.js')]), { controllerAccountId: accountId } = match.online.seats[1], { peers } = rtc;
    const draw = (video, speaking) => { Object.defineProperty(rtc, 'peers', { configurable: true, get: () => (video ? { ...peers, [accountId]: { ...peers[accountId], accountId, video, speaking } } : peers) }); g.renderGame(); };
    draw(true, false);
    window.box = document.getElementById('online-chat-input');
    draw(true, true);
    window.same = window.box === document.getElementById('online-chat-input');
    draw(false);
    window.box = document.getElementById('online-chat-input');
    g.renderGame();
  });
  assert.equal(await ann.ev(() => window.same), true, 'the box is drawn anew because somebody speaks');
  await ann.send('Input.insertText', { text: ' you' });
  assert.deepEqual(await ann.ev(() => [window.box.isConnected, document.activeElement === window.box, window.box.value]), [true, true, 'Thank you']);
  await writes('Your throw');  // (a message that comes in meanwhile leaves what is typed alone)
  await ann.waitText('.chat-sheet .online-chat-list', /Your throw/);
  assert.deepEqual(await ann.ev(() => [document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]), ['online-chat-input', 'Thank you', 9]);
  await ann.click('.chat-sheet [data-act="online-chat-send"]');
  await bob.waitText('.online-chat-list', /Thank you/);
  await ann.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(async () => !await ann.has('.chat-sheet'), 'the sheet to close');
  assert.deepEqual(await ann.ev(async () => { const { settings: s } = await import('/app.js'); return [s.simple, s.view]; }), [true, 'cards'], 'the view is as it was');
  await bob.click('[data-act="online-react"][data-code="nice"]');
  await ann.waitText('.chat-notice', /^Bob 👏 Nice$/);
  // the notice opens it as well; a tap in it does nothing, one beside it closes it
  await ann.go('.chat-notice', '.chat-sheet .online-chat-mute');
  const tap = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await ann.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); };
  const [x, y] = await ann.ev(() => { const b = document.querySelector('.chat-sheet h3').getBoundingClientRect(); return [b.left + 5, b.top + 5]; });
  await tap(x, y);
  assert.equal(await ann.has('.chat-sheet'), true);
  await tap(8, 200);
  await until(async () => !await ann.has('.chat-sheet'), 'the sheet to close');
  // and with "Hide chat" there is none
  await ann.go('.tools [data-act="online-chat-sheet"]', '.chat-sheet .online-chat-mute');
  await ann.click('.chat-sheet .online-chat-mute');
  await until(async () => !await ann.has('.chat-sheet'), 'the sheet to close');
  await writes('Anybody there?');
  await until(() => ann.ev(async () => (await import('/app.js')).online.chat.at(-1).text === 'Anybody there?'), 'the message');
  assert.equal(await ann.has('.chat-notice, .online-chat-badge'), false);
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
