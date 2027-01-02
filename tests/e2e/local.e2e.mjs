// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Played at home, on the server at home without cameras: a match with a dart put right, a tournament, a career match.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, test } from 'node:test';
import { after, open, startCareer, startLocal, startTournament, tournamentMatch, until } from './lib.mjs';

let e2e;
before(async () => { e2e = await open({ players: ['Ann', 'Bob', 'Cat'] }); }, { timeout: 120000 });
finish(() => e2e?.close());
afterEach(t => after(e2e, t));

test('"Fix last visit" puts a dart right, though a sync comes back meanwhile', async () => {
  const page = await e2e.page('/');
  await startLocal(page, ['Ann', 'Bob']);
  await page.synced();
  const { current: who } = await page.match();
  await page.slow(600);
  await page.throw('T20', 'T20', 'S5');  // the third was a treble 20 too
  await page.go('[data-act="local-fix-open"]', '.online-correct-banner [data-act="local-edit-slot"][data-slot="3"]');
  await page.click('.online-correct-banner [data-act="local-edit-slot"][data-slot="3"]');
  await page.waitText('.online-correct-banner', /Edit Dart 3/);
  await page.synced();
  await page.ev(async () => { (await import('/screens/game.js')).renderGame(); });  // (as any change does, such as the end of a pause)
  assert.match(await page.text('.online-correct-banner'), /Edit Dart 3/);  // (EDIT-LOST: gone, and the tap scored for the next player)
  await page.tap('T20');
  await until(async () => (await page.match()).score[who] === 501 - 180, 'the dart to be put right');
  const m = await page.match();
  assert.equal(m.score[1 - who], 501);
  assert.equal(m.log, 3);
  await page.slow(0);
  await page.synced();
  const saved = await e2e.api('GET', `/api/matches/${m.id}`);
  assert.deepEqual(saved.visits.map(v => v.at(-1)), [[203, 203, 203]]);  // (treble 20, three times)
});

test('a dart put right that makes a later one a bust: the darts after that are nobody\'s, and not the next player\'s', async () => {
  const page = await e2e.page('/');
  await startLocal(page, ['Ann', 'Bob']);
  await page.ev(async () => {
    const { newMatch } = await import('/engine.js'), app = await import('/app.js'), g = await import('/screens/game.js');
    const dart = (seg, mult) => ({ t: 'dart', seg, mult });
    app.setMatch({ ...newMatch('x01', ['Ann', 'Bob'], { start: 101, out: 'double' }), id: 'fix1', playerIds: app.match.playerIds, seq: 0,
      log: [dart(20, 3), dart(1, 1), dart(0, 0), dart(0, 0), dart(0, 0), dart(0, 0)] });
    g.renderGame();
  });
  const [ann, bob] = [0, 1], at = async () => { const { current, score, turn } = await page.match(); return { current, score, turn }; };
  assert.deepEqual(await at(), { current: ann, score: [40, 101], turn: [] });
  await page.throw('S1', 'S20', 'S5');
  assert.deepEqual(await at(), { current: bob, score: [14, 101], turn: [] });
  await page.go('[data-act="local-fix-open"]', '.online-correct-banner [data-act="local-edit-slot"][data-slot="1"]');
  await page.click('.online-correct-banner [data-act="local-edit-slot"][data-slot="1"]');
  await page.waitText('.online-correct-banner', /Edit Dart 1/);
  await page.tap('S20');  // 40, 20, 0 on a single: bust, and the 5 was never thrown
  await until(async () => (await at()).score[ann] === 40, 'the visit to be a bust');
  assert.deepEqual(await at(), { current: bob, score: [40, 101], turn: [] });
});

test('a tournament of three is played to its winner, and saved', async () => {
  const page = await e2e.page('/');
  await startTournament(page, 'Test Cup', ['Ann', 'Bob', 'Cat']);
  const names = [];
  for (const last of [false, true]) {
    await tournamentMatch(page);
    const m = await page.playOut(0);
    assert.equal(m.winner, 0);
    names.push(m.players);
    await page.go('.side [data-act="tour-back"]', '.tour-body .bracket');
    if (!last) await page.wait('.tour-foot [data-act="tour-play"]');
  }
  assert.ok(names[1].includes(names[0][0]), 'the winner of the first match is in the final');
  assert.equal(new Set(names.flat()).size, 3);
  await page.synced();
  const cup = (await e2e.api('GET', '/api/tournaments')).find(t => t.name === 'Test Cup');
  assert.ok(cup.finished);
  assert.equal(cup.data.entrants.find(p => p.id === cup.winner).name, names[1][0]);
});

test('a career match won counts, though the page is loaded again straight after it', async () => {
  const page = await e2e.page('/?career=1', { fast: 20 });
  await startCareer(page);
  await page.go('[data-act="career-play"]', '.game .side');
  await page.synced();
  await page.slow(300);
  assert.equal((await page.playOut(0)).winner, 0);
  await page.reload();  // (CAREER-LOST: the result was still on its way, and went missing)
  await page.slow(0);
  await page.synced();
  assert.match(await page.text('.career-result'), /^\+8 ranking points · 8 in all/);
  await page.go('.side [data-act="career-back"]', '.career-tiles');
  const [career] = Object.values((await e2e.api('GET', '/api/settings')).settings.careers);
  assert.deepEqual([career.points, career.stats.played, career.stats.won, career.fixtures[0].won], [8, 1, 1, true]);
});

test('a timed siege that is paused keeps the time that went by: the match as saved has it too', async () => {
  const page = await e2e.page('/');
  await page.ev(async () => {
    const [ann] = await (await fetch('/api/players')).json();
    localStorage.setItem('match', JSON.stringify({ id: 'siege1', gameId: 'zombies', players: [ann.name], playerIds: [ann.id], darts: [null], board: null, bots: [null], seq: 0, started: Date.now(),
      opts: { run: 'random', mode: 'versus', pace: 'realtime', diff: 'normal', goal: 'endless', rules: 4, seed: 7 }, log: [{ t: 'tick', dt: 3 }] }));
  });
  await page.goto('/');
  await page.go('[data-act="resume"]', '.zs-arena');
  const both = () => page.ev(async () => {
    const time = m => m.log.reduce((s, e) => s + (e.t === 'tick' ? e.dt : 0), 0);
    return [time((await import('/app.js')).match), time(JSON.parse(localStorage.getItem('match')))];
  });
  await page.throw('S1');  // the clock starts with the first dart
  await new Promise(r => setTimeout(r, 1500));
  const [before] = await both();
  await page.click('.game [data-act="rt-toggle"]');
  await until(async () => (await both())[0] > before, 'the time to be written down');
  const [now, saved] = await both();
  assert.equal(saved, now, 'the saved match has lost time');
});

test('the switches on Career\'s settings can be pressed', async () => {
  const page = await e2e.page('/?career=1');
  await startCareer(page);
  await page.go('[data-act="career-tab"][data-ctab="settings"]', '[data-act="career-opt"][data-key="coughing"]');
  const on = () => page.ev(() => document.querySelector('[data-act="career-opt"][data-key="coughing"]').getAttribute('aria-checked'));
  const was = await on();
  await page.click('[data-act="career-opt"][data-key="coughing"]');
  await until(async () => await on() !== was, 'the switch to turn');
});

test('on desktop TV view, "Fix last visit" sits below the visit box and right above the buttons', async () => {
  const page = await e2e.page('/', { size: [1920, 1080] });
  await startLocal(page, ['Ann', 'Bob']);
  await page.ev(async () => {
    const app = await import('/app.js'), g = await import('/screens/game.js');
    app.settings.view = 'tv';
    app.settings.simple = false;
    app.saveSettings();
    g.renderGame();
  });
  await page.throw('T20', 'S20', 'S5');
  await page.wait('.online-correct-prompt');
  for (const [width, height] of [[1920, 1080], [1280, 800], [1366, 650]]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await page.ev(async () => { (await import('/app.js')).fit(); });
    const pos = await page.ev(() => {
      const r = s => document.querySelector(s).getBoundingClientRect();
      const visit = r('.side > .visit'), prompt = r('.online-correct-prompt'), actions = r('.side > .actions');
      return { visitBottom: Math.round(visit.bottom), promptTop: Math.round(prompt.top), promptBottom: Math.round(prompt.bottom), actionsTop: Math.round(actions.top) };
    });
    assert.ok(pos.promptTop >= pos.visitBottom, `${width}x${height}: prompt overlaps visit (${JSON.stringify(pos)})`);
    assert.ok(pos.actionsTop >= pos.promptBottom && pos.actionsTop - pos.promptBottom <= 20, `${width}x${height}: prompt should sit right above actions (${JSON.stringify(pos)})`);
  }
});
