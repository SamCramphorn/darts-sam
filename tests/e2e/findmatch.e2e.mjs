// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// "Find a match": two people who don't know each other look for one, each in a browser of their own, on a hosted site of
// our own. They are found for each other, play 501 to its end, give each other stars, and one reports the other.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, beforeEach, test } from 'node:test';
import { after, open, signIn, signInOn, until, visit } from './lib.mjs';

let e2e, ann, bob, pair = 0;

const FIND = '[data-act="online-tab"][data-tab="find"]';
// What the site has on: what Find a match needs, the rules for online play, and what there is to do in a friend's room but not in this one.
// (the last two: the phone layout that teams, sports and Career keep. The test of the search in the bar has both on.)
const ON = 'online, matchmaking, playerReports, playerBlock, accountSuspend, onlineRules, boardSnaps, bullOff, inviteBell, -phoneGame, -phoneScoring';
const RULES = '.online-notice [data-act="online-rules-agree"]';
const come = async (name, { agrees = true } = {}) => {
  const page = await signIn(e2e, name, `${name.toLowerCase()}${pair}@example.com`, { features: [] });
  if (agrees) {
    await page.go('[data-nav="online"]', RULES);
    await page.go(RULES, '.online-find');
  }
  // the cards and every button, where somebody new starts with the simple scoreboard and the TV view
  await page.ev(async () => { const app = await import('/app.js'); Object.assign(app.settings, { simple: false, view: 'cards' }); app.saveSettings(); });
  return page;
};
const both = fn => Promise.all([ann, bob].map(fn));
const site = (page, path) => page.ev(async p => (await fetch('/api' + p)).json(), path);
async function look(page) {
  await page.go('[data-nav="online"]', FIND);
  await page.go(FIND, '.online-find');
  await page.go('[data-act="find-go"]', '.mm-clock');
}
// Presses a button of the question. (It takes no answer in its first moments: it comes up where somebody may be tapping.)
const answer = (page, what, then) => until(async () => {
  if (await then()) return true;
  await page.click(`.mm-found [data-found="${what}"]`, { ms: 1000 });
  return until(then, 'an answer', 600);
}, `"${what}" to be taken`);
const play = page => answer(page, 'yes', async () => !await page.has('.mm-found') || /Ready/.test(await page.text('.mm-found [data-found="yes"]')));
// Both look, both press Play, and the match is on both screens.
async function meet() {
  await look(ann);
  await look(bob);
  await both(p => p.wait('.mm-found'));
  await play(ann);
  await play(bob);
  await both(p => until(async () => (await p.match())?.online, 'the match on screen', 15000));
}
const NINE = [['T20', 'T20', 'T20'], ['T20', 'T20', 'T20'], ['T20', 'T19', 'D12']];
// Legs of nine darts for one, while the other scores nothing. Who throws first is left to chance.
async function win(winner, loser, legs = 2) {
  const name = winner === ann ? 'Ann' : 'Bob';
  const theirs = async () => { const m = await winner.match(); return m.players[m.current] === name; };
  for (let leg = 0; leg < legs; leg++) {
    for (const darts of NINE) {
      if (!await theirs()) {
        await visit(loser);
        await loser.press('noscore');
        await until(theirs, `${name}'s throw`);
      }
      await visit(winner, ...darts);
      await until(async () => (await loser.match()).log === (await winner.match()).log, 'the visit on both screens');
    }
  }
}
const star = (page, n) => page.click(`.mm-stars [data-val="${n}"]`);
const key = async (page, k, code) => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, ...(k === 'Enter' && { text: '\r' }) }); };
const atHome = (page, from = 301) => page.ev(async start => {  // a game of 301 at home
  const [{ startMatch }, app] = await Promise.all([import('/screens/start.js'), import('/app.js')]);
  startMatch('start', { gameId: 'x01', opts: { start, legs: 1, sets: 1, in: 'straight', out: 'double', maxDarts: 0 }, ids: [app.players[0].id] }, [app.players[0].id]);
}, from);
const shape = async (page, [width, height], touch) => {
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: touch });
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: touch });
};
// The line to the site under the test's control, from the next look at the page on: line(page, false) closes it and refuses
// every new one and every request, as when somebody walks out of their Wi-Fi.
async function lined(page) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const Real = window.WebSocket, real = window.fetch.bind(window), up = new Set();
    let off = false;
    window.WebSocket = class extends Real { constructor(url, ...more) { super(off ? 'ws://127.0.0.1:1/' : url, ...more); up.add(this); } };
    window.fetch = (...a) => (off ? Promise.reject(new TypeError('Failed to fetch')) : real(...a));
    window.__line = on => { off = !on; if (off) { for (const s of up) s.close(); up.clear(); } };
  })()` });
  await page.reload();
}
const line = async (page, on) => {
  await page.ev(v => window.__line(v), on);
  await until(() => page.ev(async v => (await import('/app.js')).connected === v, on), `the line to be ${on ? 'back' : 'gone'}`, 30000);
};
// "Report or block" during a match: there in all four views, and nothing is sent by pressing it. Whoever opens it with the
// keyboard is back at it once it closes, also when a dart has drawn the screen again meanwhile. After a click they are
// not: Space ends the turn.
async function safety(page, name) {
  const FOOT = '.game .side > .tools > [data-act="online-safety"]';
  const draw = view => page.ev(async v => { const [{ settings }, { renderGame }] = await Promise.all([import('/app.js'), import('/screens/game.js')]); Object.assign(settings, v); renderGame(); }, view);
  const on = () => page.ev(() => { const { act, safety, block, report } = document.activeElement.dataset; return act ?? safety ?? block ?? report ?? null; });
  const gone = async where => {
    await until(async () => !await page.has('.reportsheet'), 'the sheet to go');
    assert.equal(await on(), where);
  };
  for (const view of [{ simple: true, view: 'cards' }, { simple: false, view: 'tv' }, { simple: true, view: 'tv' }, { simple: false, view: 'cards' }]) {
    await draw(view);
    assert.equal(await page.text(FOOT), 'Report or block', JSON.stringify(view));
    await page.click(FOOT);
    await page.wait('.reportsheet');
    assert.equal(await page.text('.reportsheet'), `Report or block ${name} The match goes on, and ${name} is not told. Report ${name} For cheating, abuse or an offensive name. A person reads it. Block ${name} You won't be matched again, and reactions between you stop. Keep playing`);
    assert.equal(await on(), 'close');
    await page.click('[data-safety="close"]');
    await gone(null);
    await page.ev(s => document.querySelector(s).focus(), FOOT);
    await key(page, 'Enter', 13);
    await page.wait('.reportsheet');
    await key(page, 'Enter', 13);  // (on Keep playing)
    await gone('online-safety');
    for (const [what, words] of [['report', `Report ${name} What is wrong?`], ['block', `Block ${name} You won't be matched with ${name} again.`]]) {
      await key(page, 'Enter', 13);
      await page.wait('.reportsheet');
      await page.ev(w => document.querySelector(`[data-safety="${w}"]`).focus(), what);
      await key(page, 'Enter', 13);
      await page.wait(`[data-${what}="close"]`);
      assert.ok((await page.text('.reportsheet')).startsWith(words), await page.text('.reportsheet'));
      await draw({});
      await key(page, 'Escape', 27);
      await gone('online-safety');
    }
  }
}

before(async () => { e2e = await open({ site: true, host: { features: ON } }); }, { timeout: 120000 });
finish(() => e2e?.close());
beforeEach(async () => {
  if (++pair % 2 === 0) await e2e.restart();  // (it sends one address ten sign-in emails a minute, and counts them in its memory)
  [ann, bob] = await Promise.all(['Ann', 'Bob'].map(come));
}, { timeout: 90000 });
afterEach(t => after(e2e, t));

test('two strangers: found for each other, 501 to its end, stars, a report, and never again', async () => {
  await ann.go('[data-nav="online"]', '.online-find');  // (the page opens at it)
  assert.match(await ann.text('.online-find'), /501 against somebody new .* Your first online 501 sets it.* They show a day or more after 3 players have rated you/);
  await ann.click('[data-act="find-go"]');
  await ann.waitText('.online-find', /Not many people are looking just now, so this can take a while\./);
  await ann.click('.online-find [data-nav="home"]');  // (Practise while you wait)
  await ann.waitText('.mm-line', /Looking for a match · 0:\d\d/);
  await look(bob);
  await both(p => p.wait('.mm-found'));
  assert.match(await ann.text('.mm-found'), /Match found Bob Manual \d+ seconds to press Play .*New Online average New Stars Play Not now/);
  assert.match(await bob.text('.mm-found'), /Match found Ann Manual/);
  await play(ann);
  assert.match(await ann.text('.mm-found'), /Waiting for Bob to press Play/);
  await bob.waitText('.mm-found', /Ann is ready\./);
  await play(bob);
  await both(p => until(async () => (await p.match())?.online, 'the match on screen', 15000));
  const m = await ann.match();
  assert.deepEqual([m.score, m.legs], [[501, 501], [0, 0]]);
  // strangers: nothing to talk, listen or look with; reporting and blocking are there, in every view
  for (const p of [ann, bob]) {
    assert.equal(await p.has('[data-act^="online-rtc"], [data-act="online-chat-send"], #online-chat, [data-act="online-snap"]'), false);
    assert.equal(await p.has('.game [data-act="online-report"], .game [data-act="online-block"]'), false);
  }
  await safety(ann, 'Bob');
  // away from the board and back, by the page that says so
  await ann.go('.game .top [data-act="home"]', '[data-nav="online"]');
  await ann.go('[data-nav="online"]', '.online-page');
  await ann.waitText('.online-page', /You are in a match against Bob\./);
  await ann.go('[data-act="online-active-rejoin"]', '.game .side');

  await win(ann, bob);
  await both(p => p.wait('.mm-rate'));
  assert.match(await ann.text('.mm-rate'), /How was playing Bob\?/);
  assert.equal(await ann.has('[data-act="online-safety"]'), false);
  assert.ok(await ann.has('.mm-rate [data-act="online-report"]') && await ann.has('.mm-rate [data-act="online-block"]'));
  await star(ann, 5);
  await ann.waitText('.mm-rate', /You gave 5 stars\. You can change it for 24 hours\./);
  assert.ok(await bob.has('.actions [data-act="online-rematch"]'));
  await star(bob, 1);
  await bob.waitText('.mm-rate', /You gave 1 star, so you won't be matched with Ann for a year\./);
  await until(async () => !await bob.has('.actions [data-act="online-rematch"]'), 'no rematch after one star');

  await ann.go('.mm-rate [data-act="online-report"]', '.reportsheet');
  assert.equal(await ann.ev(() => document.getElementById('reportWhy').value), 'cheating');
  assert.match(await ann.text('.reportsheet'), /with the match: every visit, how it was entered, and both averages\. A person reads it before anything is done\. Bob is not told\./);
  await ann.click('.reportsheet [type="submit"]');
  await ann.waitText('.reportsheet', /Report sent .* You won't be matched with Bob for 60 days\./);
  await ann.click('.reportsheet [data-report="close"]');

  // both look on: they are not found for each other, and neither is told that there is somebody
  for (const p of [ann, bob]) await p.go('[data-act="find-another"]', '.mm-clock');
  await new Promise(r => setTimeout(r, 4000));
  for (const p of [ann, bob]) {
    assert.equal(await p.has('.mm-found'), false);
    assert.match(await p.text('.online-find'), /Not many people are looking just now/);
  }
  for (const p of [ann, bob]) {
    await p.go('[data-act="find-stop"]', '[data-act="find-go"]');
  }
  // the match counts for the averages: 1002 in 18 darts; and one rating is nobody's stars yet
  const [a, b] = await both(p => site(p, '/matchmaking'));
  assert.deepEqual([Math.round(a.me.average), a.me.darts, a.me.stars, a.me.ratings], [167, 18, null, 0]);
  assert.deepEqual([b.me.average, b.me.stars, b.me.ratings, b.me.slow], [0, null, 0, false]);
  assert.match(await ann.text('.mm-last'), /Last match: Bob You gave 5 stars\. Change Report cheating Block$/);
  await ann.go('[data-act="find-last"]', '.mm-last .mm-stars');
  await star(ann, 3);
  await ann.waitText('.mm-last', /You gave 3 stars\. You can change it/);
  await until(async () => (await ann.ev(async () => (await import('/screens/findmatch.js')).lastMatch())).stars === 3, 'the site to have them');
});

test('the rules come first, whichever way somebody comes; then it goes on without another press', async () => {
  const cat = await come('Cat', { agrees: false });
  await cat.go('.side-brand', '.hub-actions');
  await cat.go('.hub-hero-sec[data-nav="online"]', RULES);  // (Home's card, "Play online")
  assert.match(await cat.text('.online-page'), /Rules for Online play Before you play other people, read the rules and agree to them\./);
  assert.equal(await cat.has('.online-tabs, [data-act="find-go"]'), false, 'and nothing else');
  const { rulesDue } = await site(cat, '/me');
  await cat.go(RULES, '.online-find [data-act="find-go"]');
  await cat.go('[data-act="find-go"]', '.mm-clock');
  assert.equal((await site(cat, '/matchmaking')).state, 'searching');
  await cat.go('[data-act="find-stop"]', '[data-act="find-go"]');

  // They had said yes before Find a match was on, so never saw its part of them: asked once more. Here by a page that
  // was open already, and has not heard of it when Find a match is pressed.
  assert.match(rulesDue, /\+random$/);
  const before = () => e2e.sql('UPDATE accounts SET rules = ? WHERE nickname = ?', rulesDue.replace('+random', ''), 'Cat');
  before();
  await cat.go('[data-act="find-go"]', RULES);
  assert.equal((await site(cat, '/me')).rulesDue, rulesDue);
  assert.equal(await cat.has('.mm-clock'), false);
  await cat.click(RULES);
  await cat.wait('.mm-clock');
  assert.equal((await site(cat, '/matchmaking')).state, 'searching');
  assert.equal(await cat.ev(() => document.activeElement.dataset.act), 'find-stop', 'the keyboard is where Stop is');
  await cat.go('[data-act="find-stop"]', '[data-act="find-go"]');

  // The same, but they turn away from the rules. Agreeing later starts nothing by itself.
  before();
  await cat.go('[data-act="find-go"]', RULES);
  await cat.go('[data-nav="home"]', '.home-body');
  await cat.go('[data-nav="online"]', RULES);
  await cat.go(RULES, '.online-find [data-act="find-go"]');
  await new Promise(r => setTimeout(r, 1000));
  assert.equal((await site(cat, '/matchmaking')).state, 'idle');

  // And opened afresh, from Home: asked there, once, and on to the search.
  before();
  await cat.goto('/#/');
  await cat.go('.hub-hero-sec[data-nav="online"]', RULES);
  await cat.go(RULES, '.online-find [data-act="find-go"]');
  await cat.go('[data-act="find-go"]', '.mm-clock');
  assert.equal((await site(cat, '/matchmaking')).state, 'searching');
  assert.equal((await site(cat, '/me')).rulesDue ?? null, null);
});

test('somebody is free but not close: Ann is told so and why, and can play them all the same', async () => {
  // What Ann throws is well known, and Bob is nearly new here: he would take her now, and she him after about 50 seconds.
  for (const [name, average, darts] of [['Ann', 51, 600], ['Bob', 12, 3]]) {
    e2e.sql(`INSERT OR REPLACE INTO account_profiles (account_id, avg_3d, avg_darts, updated) SELECT id, ${average}, ${darts}, 0 FROM accounts WHERE nickname = ?`, name);
  }
  await look(ann);
  assert.equal(await ann.has('[data-act="find-any"]'), false);
  await look(bob);
  await ann.waitText('.online-find .cup-ready', /Somebody is free now Online average 12 · Stars: new · Manual Their average is not close to yours, so the search goes on\. Or play them now\./);
  await bob.waitText('.online-find', /Not many people are looking just now, .* The longer you wait, the wider the search\./);
  assert.equal(await bob.has('[data-act="find-any"]'), false, 'she is not free for him yet');
  await ann.click('[data-act="find-any"]');
  await both(p => p.wait('.mm-found'));
  assert.match(await bob.text('.mm-found'), /51\.0 Online average/);
  await both(play);
  await both(p => until(async () => (await p.match())?.online, 'the match on screen', 15000));
});

test('not now, and nobody at the board: the other looks on, and is told why', async () => {
  await look(ann);
  await look(bob);
  await both(p => p.wait('.mm-found'));
  await answer(bob, 'no', async () => !await bob.has('.mm-found'));
  await ann.waitText('.online-find', /The last player said not now\. The time you have waited still counts\./);
  await bob.waitText('.online-find', /You said not now, so the search has stopped\./);
  assert.equal(await ann.has('.mm-found'), false);
  assert.ok(await ann.has('.mm-clock'));
  // they are not offered each other again just now: somebody else is, and does not come to the board
  const cat = await come('Cat');
  await look(cat);
  await Promise.all([ann, cat].map(p => p.wait('.mm-found')));
  await play(ann);
  await cat.waitText('.mm-found', /You missed a match Ann was found, but nobody pressed Play here/, 40000);
  await ann.waitText('.online-find', /The last player didn't press Play\. The time you have waited still counts\./);
  await cat.click('.mm-found [data-found="close"]');
  await until(async () => !await cat.has('.mm-found'), 'the message to go');
  assert.equal((await site(cat, '/matchmaking')).why, null);
});

test("in a phone's own layout of a game the search stands in the bar and covers no button, however the darts are entered", async () => {
  await look(ann);
  await ann.ev(() => { for (const k of ['phone', 'phoneScoring']) localStorage.setItem('dartssam.' + k, '1'); });
  try {
    for (const size of [[360, 640], [667, 375]]) for (const entry of ['board', 'darts', 'total']) {
      await shape(ann, size, true);
      await ann.ev(async e => { const { store } = await import('/app.js'); store.set('entryMode', e); store.set('boardTipSeen', true); }, entry);
      await atHome(ann);
      await ann.waitText('.game.phone .top .pg-find', /\d+:\d\d/);
      assert.deepEqual(await ann.ev(() => [...document.querySelectorAll('.game button')].filter(b => b.getClientRects().length).flatMap(b => {
        const r = b.getBoundingClientRect(), free = [.2, .5, .8].filter(at => b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * at)));
        return free.length < 3 ? [`${b.innerText}: ${free.length} of 3`] : [];
      })), [], `${size.join('x')}, ${entry}`);
    }
    await ann.go('.game.phone .pg-find', '.online-find .mm-clock');  // and leads to where it can be stopped
  } finally {
    await ann.ev(() => { for (const k of ['phone', 'phoneScoring']) localStorage.removeItem('dartssam.' + k); });
    await shape(ann, [1280, 860], false);
  }
});
test('a game at home goes on during the search, and ends only when the match is on', async () => {
  await look(ann);
  // On a phone on its side the line shares a row with the game's buttons: it lies over none, or a tap meant for one would
  // stop the search.
  await atHome(ann, 101);
  await ann.throw('T20', 'S1', 'D20');
  await ann.wait('.game .side > .tools > [data-act="matchstats"]');
  await shape(ann, [667, 375], true);
  await ann.wait('.game .mm-line');
  const hits = await ann.ev(() => [...document.querySelectorAll('.game .side > .tools > button')].map(b => {
    const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
    return b.contains(hit) || `${b.innerText}: ${hit?.className}`;
  }));
  assert.ok(hits.length > 1 && hits.every(h => h === true), hits.join(', '));
  // Held upright it pushes the scoreboard down: nothing of the game may come to lie over its buttons for that.
  await shape(ann, [390, 844], true);
  await atHome(ann);
  await ann.throw('T19', 'T20', 'S1');
  await ann.wait('.game .side:has(> .mm-line) [data-act="local-fix-open"]');
  assert.deepEqual(await ann.ev(() => [...document.querySelectorAll('.game .side button')].filter(b => b.getClientRects().length).flatMap(b => {
    const r = b.getBoundingClientRect(), free = [.2, .5, .8].filter(at => b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * at)));
    return free.length < 3 ? [`${b.innerText}: ${free.length} of 3`] : [];
  })), []);
  await shape(ann, [1280, 860], false);
  await atHome(ann);
  await ann.waitText('.game .mm-line', /Looking for a match · \d+:\d\d Stop/);
  await ann.throw('T20');
  await look(bob);
  await both(p => p.wait('.mm-found'));
  assert.match(await ann.text('.mm-found'), /When the match starts, your 301 at home ends\. The darts you threw are saved\./);
  await play(ann);
  assert.deepEqual([(await ann.match()).score, (await ann.match()).online], [[241], null], 'still there while the other has not answered');
  await play(bob);
  await both(p => until(async () => (await p.match())?.online, 'the match on screen', 15000));
  assert.deepEqual((await ann.match()).score, [501, 501]);
});

test('one of them leaves: the other can give stars there and look for another; who left can only report', async () => {
  await meet();
  await bob.go('.game [data-act="quit"]', '.quitask');
  assert.match(await bob.text('.quitask'), /Ann can still rate you\./);
  await bob.click('.quitask [data-quit="yes"]');
  await ann.wait('.leftask');
  assert.match(await ann.text('.leftask'), /Bob left .* How was playing Bob\?/);
  await until(async () => {  // (nor does this one take an answer at once)
    await ann.click('.leftask [data-val="2"]', { ms: 1000 });
    return /You gave 2 stars\./.test(await ann.text('.leftask'));
  }, 'the stars to be taken');
  assert.ok(await ann.has('.leftask'), 'it stays until it is answered');
  // the room is over and he has gone: he can be blocked there all the same, and by the one who left as well
  await ann.go('.leftask [data-act="online-block"]', '.reportsheet');
  await ann.click('.reportsheet [type="submit"]');
  await ann.waitText('.reportsheet', /Bob is blocked/);
  await ann.click('.reportsheet [data-block="close"]');
  await until(async () => !await ann.has('.reportsheet, .leftask [data-act="online-block"]'), 'the sheet and the button to go');
  await ann.go('.leftask .primary', '.mm-clock');
  await bob.go('[data-nav="online"]', '.mm-last');
  assert.match(await bob.text('.mm-last'), /^Last match: Ann Report cheating Block$/);
  const room = await bob.ev(async () => (await import('/screens/findmatch.js')).lastMatch().id);
  assert.equal(await bob.ev(async id => (await fetch(`/api/rooms/${id}/rating`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"stars":5}' })).status, room), 409);
  await bob.go('.mm-last [data-act="online-report"]', '.reportsheet');
  await bob.click('.reportsheet [type="submit"]');
  await bob.waitText('.reportsheet', /Report sent/);
  await bob.click('.reportsheet [data-report="close"]');
  await bob.go('.mm-last [data-act="online-block"]', '.reportsheet');
  await bob.click('.reportsheet [type="submit"]');
  await bob.waitText('.reportsheet', /Ann is blocked/);
  await bob.click('.reportsheet [data-block="close"]');
  await bob.waitText('.mm-last', /^Last match: Ann Report cheating$/);
});

test('opened again with that question still to be answered: the stars and every button are there, however late their files come', async () => {
  await meet();
  await bob.go('.game [data-act="quit"]', '.quitask');
  await bob.click('.quitask [data-quit="yes"]');
  await ann.wait('.leftask .mm-stars');
  const asks = () => ann.text('.leftask button');
  const all = await asks();
  assert.match(all, /Find another match.*Back to Online.*Report cheating.*Block/);
  await ann.slow(150);  // (the files are fetched one after another; what the site says comes over the line that is open)
  for (let i = 0; i < 2; i++) {
    await ann.reload();
    await ann.wait('.leftask', 20000);
    assert.equal(await asks(), all, `time ${i + 1}`);
    assert.ok(await ann.has('.leftask .mm-stars'));
  }
});

test('the other one is gone for a while: leaving costs nothing then, it is they who left, and that a win is near is said', async () => {
  await lined(bob);
  await meet();
  const id = await ann.ev(async () => (await import('/app.js')).match.online.roomId);
  await win(ann, bob, 1);
  await line(bob, false);
  await ann.waitText('.game .online-banner', /Bob disconnected · Waiting \d:\d\d to rejoin/);
  await ann.go('.game [data-act="quit"]', '.quitask');
  assert.match(await ann.text('.quitask'), /Bob wins, and it counts as a match you left unfinished\. Bob can still rate you\./);
  await ann.waitText('.quitask', /Bob has been gone for a while\. If you leave now, it doesn't count as a match you left\. In \d+ s you can end the match and win it\./, 30000);
  await ann.click('.quitask [data-quit="yes"]');
  await ann.waitText('.mm-last', /^Last match: Bob No stars given yet\. Give stars Report cheating Block$/);
  await ann.go('[data-act="find-last"]', '.mm-last .mm-stars');
  await star(ann, 4);
  await ann.waitText('.mm-last', /You gave 4 stars\./);
  await until(async () => (await ann.ev(async () => (await import('/screens/findmatch.js')).lastMatch())).stars === 4, 'the site to have them');
  await line(bob, true);
  await bob.waitText('.leftask', /You were away too long and the match ended\. Nobody wins\. It counts as a match you left unfinished\./);
  assert.equal(await bob.has('.leftask .mm-stars'), false);
  const { room } = await site(ann, `/rooms/${id}`);
  assert.deepEqual([room.status, room.leftHow, room.leftBy, room.winnerSeat ?? null], ['abandoned', 'away', (await site(bob, '/me')).account.id, null]);
});

test('three times no within the hour: the page says until when to wait, and the site holds to it', async () => {
  const others = [bob, await come('Cat'), await come('Dan')];
  for (const other of others) {
    if (other === bob) {  // she takes the tour meanwhile, one of the windows that the browser lays over everything else
      await look(ann);
      await ann.ev(() => { location.hash = '#/'; });
      await ann.go('[data-act="feature-tour"]', '.feature-tour');
      await look(other);
    } else {
      await look(other);
      await look(ann);
    }
    await ann.wait('.mm-found');
    assert.equal(await ann.has('.feature-tour'), false);
    assert.equal(await ann.ev(() => document.activeElement.className), 'modal-card', 'the keyboard is in the question');
    await answer(ann, 'no', async () => !await ann.has('.mm-found'));
    await other.waitText('.online-find', /The last player said not now\./);
    await other.go('[data-act="find-stop"]', '[data-act="find-go"]');
  }
  await ann.waitText('.online-find', /You said not now, so the search has stopped\. .* You said no to three players or missed them\. You can look again at \d\d:\d\d\./);
  assert.equal(await ann.ev(() => document.querySelector('[data-act="find-go"]').disabled), true);
  const { status, code } = await ann.ev(async () => { const r = await fetch('/api/matchmaking', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return { status: r.status, code: (await r.json()).code }; });
  assert.deepEqual([status, code], [429, 'pause']);
  await ann.reload();
  await ann.waitText('.online-find', /You said no to three players or missed them\./);
});

test('loaded again after Play: the match opens there all the same. On another screen of hers, every page has the way in', async () => {
  await look(ann);
  await look(bob);
  await both(p => p.wait('.mm-found'));
  await play(ann);
  await ann.reload();
  await ann.waitText('.mm-found', /Waiting for Bob to press Play/);
  await play(bob);
  await both(p => until(async () => (await p.match())?.online, 'the match on screen', 15000));

  const phone = await e2e.page('/#/online');
  await signInOn(e2e, phone, `ann${pair}@example.com`);
  await phone.go('[data-nav="home"]', '.home-body');
  await phone.waitText('.mm-line', /You are in a match against Bob\. Open/);
  await atHome(phone);
  await phone.throw('T20');
  await phone.waitText('.game .mm-line', /You are in a match against Bob\. Open/);
  assert.equal((await phone.match()).score[0], 241, 'the game at home goes on beside it');
  await phone.go('.game .mm-line [data-act="online-active-rejoin"]', '.quitask');
  await phone.click('.quitask [data-quit="yes"]');
  await until(async () => (await phone.match())?.online, 'the match on that screen as well', 15000);
  assert.equal(await phone.has('.mm-line'), false);
});

test('somebody is found over a game at home: what was meant for the game says nothing, and with the line gone Not now gives it back', async () => {
  await lined(ann);
  await look(ann);
  await atHome(ann);
  await ann.throw('T20');
  await look(bob);
  await both(p => p.wait('.mm-found'));
  await new Promise(r => setTimeout(r, 900));  // (it takes nothing in its first moments anyway)
  for (const [k, code] of [[' ', 32], ['Enter', 13]]) await key(ann, k, code);
  assert.deepEqual([(await site(ann, '/matchmaking')).you, (await ann.match()).score[0]], [false, 241]);
  await line(ann, false);
  await ann.waitText('.mm-found', /Reconnecting…/);
  await ann.click('.mm-found [data-found="no"]');
  await until(async () => !await ann.has('.mm-found'), 'the question to go', 1000);
  await ann.throw('T20');
  assert.equal((await ann.match()).score[0], 181);
  await line(ann, true);
  await until(async () => (await site(ann, '/matchmaking')).state === 'idle', 'the site to hear of it');
  await bob.waitText('.online-find', /The time you have waited still counts\./);
  assert.equal((await ann.match()).score[0], 181);
});

test('the site is started again while they look: the search goes on by itself', async () => {
  await look(ann);
  await e2e.restart();
  await until(async () => (await site(ann, '/matchmaking')).state === 'searching', 'the search to be asked for again', 20000);
  assert.ok(await ann.has('.mm-clock'));
  await ann.reload();
  await ann.wait('.mm-clock');
  await look(bob);
  await both(p => p.wait('.mm-found'));
  assert.doesNotMatch(await ann.text('.mm-found'), /Press Play on the screen you score on/, 'loaded again, it is still the screen that began the search');
});

test("somebody else signs in on Ann's device: nothing is left there of her opponent or of where she was, nor of them for her", async () => {
  const left = page => page.ev(() => Object.entries(localStorage).filter(([k, v]) => /Bob|lastRandom|onlineTab/.test(k + v) && v !== 'null').map(([k, v]) => `${k}: ${v}`));
  const openAt = async page => { await page.go('[data-nav="online"]', '.online-tabs'); return page.ev(() => document.querySelector('.online-tabs [aria-selected="true"]').dataset.tab); };
  await meet();
  await bob.go('.game [data-act="quit"]', '.quitask');
  await bob.click('.quitask [data-quit="yes"]');
  await ann.wait('.leftask');
  await until(async () => {
    await ann.click('.leftask [data-val="4"]', { ms: 1000 });
    return /You gave 4 stars\./.test(await ann.text('.leftask'));
  }, 'the stars to be taken');
  await ann.go('.leftask [data-left="back"]', '.mm-last');
  assert.match(await ann.text('.mm-last'), /^Last match: Bob You gave 4 stars\. Change Report cheating Block$/);
  await ann.go('[data-act="online-tab"][data-tab="friends"]', '[data-tab="friends"][aria-selected="true"]');
  await ann.go('[data-nav="home"]', '.home-body');
  assert.equal(await openAt(ann), 'friends', 'hers to come back to while she is signed in');

  const signOut = async page => {
    await page.go('[data-nav="settings"]', '[data-act="acct-signout"]');
    await page.go('[data-act="acct-signout"]', '[data-act="acct-signout-yes"]');
    await page.click('[data-act="acct-signout-yes"]');
    await until(async () => !await page.has('[data-act="acct-signout-yes"]') && page.ev(async () => !(await import('/app.js')).account.account), 'to be signed out', 20000);
  };
  await signOut(ann);
  assert.deepEqual(await left(ann), []);
  await signInOn(e2e, ann, `cat${pair}@example.com`, 'Cat');
  await ann.go('[data-nav="online"]', RULES);  // (hers to agree to as well)
  await ann.go(RULES, '.online-tabs');
  assert.equal(await openAt(ann), 'find');
  await ann.waitText('.online-find', /Your first online 501 sets it/);
  assert.equal(await ann.has('.mm-last'), false);
  assert.doesNotMatch(await ann.text('.online-page'), /Bob/);
  await ann.go('[data-act="online-tab"][data-tab="join"]', '#online-code');

  // Cat's session runs out, which the app is not told. Then Ann signs in again, on the page as it is.
  await ann.ev(() => fetch('/auth/signout', { method: 'POST' }));
  await ann.ev(async () => (await import('/app.js')).account.load());
  await signInOn(e2e, ann, `ann${pair}@example.com`);
  assert.equal(await openAt(ann), 'find');
  assert.equal(await ann.has('.mm-last'), false);  // (kept only while she stays signed in)
  assert.deepEqual(await left(ann), []);
  assert.equal((await site(ann, '/me')).account.nickname, 'Ann');
});
