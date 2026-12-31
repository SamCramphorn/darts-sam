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
