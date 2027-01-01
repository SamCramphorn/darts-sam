// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The Career screen (web/screens/career.js) without a browser: which copy of a career a match is
// played on, and which match a result counts for. The career's own rules, the engine and the
// texts are the real ones; the app and the other screens are stand-ins.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const state = globalThis.__careerState = { settings: {}, kept: new Map(), match: null, pull: null, pulls: 0 };
globalThis.document = { addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null };

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = new Set(['../engine.js', '../career.js', '../opponents.js', '../stats.js', '../voice.js', '../i18n.js']);
const APP = {
  $app: '(S.app = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] })',
  account: '{ hosted: false, account: null }',
  botPlayer: '() => 90',
  confirmNewGame: 'proceed => proceed()',
  data: '{ sync: async withPull => { if (withPull) { S.pulls++; S.pull?.(); } return true; }, wallBoard: () => null }',
  esc: 's => String(s)',
  keepFocus: 'draw => draw()',
  loadStats: 'async () => S.stats',
  nameOf: 'id => "P" + id',
  players: '[{ id: 1, name: "P1" }]',
  screen: '"career"',
  setMatch: 'm => { match = S.match = m; }',
  settings: 'S.settings',
  store: '{ get: (k, d) => S.kept.has(k) ? JSON.parse(S.kept.get(k)) ?? d : d, set: (k, v) => S.kept.set(k, JSON.stringify(v)) }',
};
export async function resolve(spec, ctx, next) {
  if (!/\\/web\\/screens\\/career\\.js$/.test(ctx.parentURL ?? '') || REAL.has(spec)) return next(spec, ctx);
  return { url: 'career-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(ctx.parentURL), shortCircuit: true };
}
export async function load(url, ctx, next) {
  if (!url.startsWith('career-stub:///')) return next(url, ctx);
  const u = new URL(url), spec = decodeURIComponent(u.pathname.slice(1));
  const src = readFileSync(fileURLToPath(u.searchParams.get('from')), 'utf8');
  const m = [...src.matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m[1].split(',').map(s => s.trim()).filter(Boolean);
  const source = 'const S = globalThis.__careerState;\\n' + names.map(n => n === 'match' ? 'export let match = null;' : 'export const ' + n + ' = ' + (APP[n] ?? '() => ""') + ';').join('\\n');
  return { format: 'module', source, shortCircuit: true };
}
`;
register('data:text/javascript,' + encodeURIComponent(loader));

const { careerAct, careerOf, careerRemapped, careerResultHtml, careerView, onCareerUndone, onCareerWon, openCareer } = await import('../web/screens/career.js');
const { compute } = await import('../web/engine.js');
const { mergeCareers, newCareer, recordCareerResult } = await import('../web/career.js');

state.page = () => state.app.innerHTML;
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(done => setImmediate(done)); };
function have(career) {
  state.settings.careers = { 1: { ...career, saved: 1000 } };
  state.settings.careerResets = {};
  state.kept.clear();
  Object.assign(state, { match: null, pull: null, pulls: 0 });
  Object.assign(careerView, { player: 1, tab: 'tour' });
}
const played = (career, n) => { for (let i = 0; i < n; i++) career = recordCareerResult(career, { won: true, legs: [2, 0], avg: 50 }); return career; };

test('career screen: on a home server too, opening it and starting a match ask the server for the latest copy first', async () => {
  const start = newCareer(1);
  have(start);
  openCareer(1);
  assert.equal(state.pulls, 1, 'asked when it is opened');
  state.pull = () => { state.settings.careers = { 1: { ...played(start, 2), saved: 2000 } }; };  // won on another device
  careerAct('career-play', {});
  await settle();
  assert.equal(state.match.opts.career.fixtureIdx, 2, 'the match is the one after those two');
});

// The match open now, won in straight legs by the player.
function win(m) {
  const T20 = { t: 'dart', seg: 20, mult: 3, ts: Date.now() };
  for (let k = 0; k < 400 && compute(m).winner == null; k++) {
    const s = compute(m), left = s.score[s.current];
    if (s.current !== 0) m.log.push({ ...T20, seg: 0, mult: 0 });
    else if (left > 60) m.log.push(T20);
    else if (left > 40 || left % 2) m.log.push({ ...T20, seg: left > 40 ? left - 40 > 20 ? 20 : left - 40 : 1, mult: 1 });
    else m.log.push({ ...T20, seg: left / 2, mult: 2 });
  }
  assert.equal(compute(m).winner, 0);
  onCareerWon(m);
}
async function play() { careerAct('career-play', {}); await settle(); return state.match; }

test('career screen: a match counts once, for its own fixture', async () => {
  have(newCareer(1));
  const m = await play();
  win(m);
  assert.deepEqual([careerOf(1).stats.played, careerOf(1).points], [1, 8]);
  assert.match(careerResultHtml(m), /8 ranking points/);
  onCareerWon(m);
  assert.equal(careerOf(1).stats.played, 1);
});

test('career screen: a match since played on another device does not count as the next one, and says so', async () => {
  const start = newCareer(1);
  have(start);
  const m = await play();
  state.settings.careers = { 1: { ...recordCareerResult(start, { won: false, legs: [0, 2], matchId: 'theirs' }), saved: 2000 } };
  win(m);
  assert.deepEqual([careerOf(1).stats.played, careerOf(1).stats.lost], [1, 1]);
  assert.match(careerResultHtml(m), /does not count/);
});

test('career screen: a match from before a reset does not count in the new career, whoever is first in it', async () => {
  const old = newCareer(1);
  have(old);
  const m = await play();
  state.settings.careers = { 1: { ...newCareer(1), fixtures: structuredClone(old.fixtures), saved: 2000 } };
  win(m);
  assert.equal(careerOf(1).stats.played, 0);
  assert.match(careerResultHtml(m), /does not count/);
});

test('career screen: a career and a match an earlier version left (no id, no season in the match) still count', async () => {
  const { id, ...old } = newCareer(1);
  have(old);
  const m = await play();
  delete m.opts.career.careerId;
  delete m.opts.career.season;
  win(m);
  assert.deepEqual([careerOf(1).stats.played, careerOf(1).points], [1, 8]);
});

// A match begun by somebody with no number of their own yet: a guest, or a player added with no connection. They get it
// (7) as a sync finds it out: the match has it at once, their career once that sync is over.
async function begunWithoutNumber() {
  have(newCareer(-1));
  state.settings.careers = { '-1': state.settings.careers[1] };
  careerView.player = -1;
  const m = await play();
  assert.deepEqual([m.playerIds[0], m.opts.career.playerId], [-1, -1]);
  return m;
}
const numbered = m => { m.playerIds = [7, 91]; };
const over = () => careerRemapped([[-1, 7], [90, 91]]);
const again = m => JSON.parse(JSON.stringify(m));  // the match after a reload
const unwin = m => { m.log.pop(); onCareerUndone(m); };

test('career screen: a match counts, once, when its player gets their real number during it', async () => {
  let m = await begunWithoutNumber();
  numbered(m);
  over();
  assert.deepEqual([careerOf(-1), careerView.player], [null, 7]);
  win(m = again(m));
  assert.deepEqual([careerOf(7).stats.played, careerOf(7).stats.won, careerOf(7).points], [1, 1, 8]);
  assert.match(careerResultHtml(m), /8 ranking points/);
  onCareerWon(m);
  onCareerWon(m = again(m));
  assert.equal(careerOf(7).stats.played, 1);
  // the winning dart undone, and thrown again
  unwin(m);
  assert.deepEqual([careerOf(7).stats.played, careerOf(7).points], [0, 0]);
  win(m);
  assert.deepEqual([careerOf(7).stats.played, careerOf(7).points], [1, 8]);
});

test('career screen: a match won while that sync is still going counts once too, and can still be undone after it', async () => {
  const m = await begunWithoutNumber();
  numbered(m);
  win(m);
  assert.match(careerResultHtml(m), /8 ranking points/);
  over();
  assert.deepEqual(Object.keys(state.settings.careers), ['7']);
  assert.deepEqual([careerOf(7).stats.played, careerOf(7).points], [1, 8]);
  assert.match(careerResultHtml(m), /8 ranking points/);
  onCareerWon(m);
  assert.equal(careerOf(7).stats.played, 1);
  unwin(m);
  assert.deepEqual([careerOf(7).stats.played, careerOf(7).playerId], [0, 7]);
  win(m);
  assert.equal(careerOf(7).stats.played, 1);
});

test('career screen: a guest signs in to an account with a career of its own: that one stays as it is, whenever the two meet', async () => {
  const own = { ...played(newCareer(7), 3), saved: 500 };
  // the account's has come by the end of the sync
  let m = await begunWithoutNumber();
  numbered(m);
  state.settings.careers[7] = own;
  over();
  win(m);
  assert.deepEqual(state.settings.careers, { 7: own });
  assert.match(careerResultHtml(m), /does not count/);
  // the connection went before it came, and the match is won before the next sync
  m = await begunWithoutNumber();
  numbered(m);
  over();
  win(m);
  assert.equal(careerOf(7).stats.won, 1);
  assert.deepEqual(mergeCareers(state.settings, { careers: { 7: own } }).careers, { 7: own });
  // (none there: the guest's it is, and from then on the one saved last)
  state.settings.careers = mergeCareers(state.settings, {}).careers;
  assert.equal(careerOf(7).stats.won, 1);
  assert.equal(mergeCareers(state.settings, { careers: { 7: own } }).careers[7].stats.won, 1);
});

test('career screen: an average that comes with the setup page open only marks its level: the pick and the page stay as they are', async () => {
  have(newCareer(1));
  state.settings.careers = {};
  // Two matches at 70 a visit. The answer to the question for them is held back.
  const visits = [...Array(7)].map((_, i) => [0, 1, i, 0, [201, 251, 251]]);
  let answer;
  state.stats = new Promise(done => { answer = () => done({ matches: [1, 2].map(started => ({ game: 'x01', opts: { start: 501 }, players: ['P1', 'P2'], me: 0, started, visits })) }); });
  const cards = () => [...state.page().matchAll(/class="tier-card (on)?"[^>]*data-tier="(\d)"[^]*?class="badge"( hidden)?/g)];
  const picked = () => cards().filter(c => c[1]).map(c => +c[2]), suggested = () => cards().filter(c => !c[3]).map(c => +c[2]);
  openCareer(1);
  await settle();
  assert.equal(cards().length, 5);
  assert.deepEqual([picked(), suggested()], [[0], []], 'no level is suggested before it is known');
  // what is on the page, to see what is done to it
  const drawn = state.page() + '<!-- as it was -->', why = { innerHTML: '' };
  const badges = [0, 1, 2, 3, 4].map(() => ({ hidden: true }));
  Object.assign(state.app, {
    innerHTML: drawn, querySelector: sel => (sel === '.career-suggested' ? why : null),
    querySelectorAll: () => badges.map((badge, tier) => ({ dataset: { tier: `${tier}` }, querySelector: () => badge })),
  });
  answer();
  await settle();
  assert.equal(state.page(), drawn, 'not drawn again, so a press that is down is not lost');
  assert.deepEqual(badges.map(b => !b.hidden), [false, false, true, false, false]);
  assert.equal(why.innerHTML, 'Suggested from your X01 average of 70.0: Challenge Tour');
  Object.assign(state.app, { querySelector: () => null, querySelectorAll: () => [] });
  careerAct('career-start', {});
  assert.equal(careerOf(1).tier, 0, 'the level the player saw picked');
  // With the average known as the page opens, that level is picked from the start.
  careerAct('career-reset', {});
  careerAct('career-reset', {});
  assert.deepEqual([picked(), suggested()], [[2], [2]]);
  assert.match(state.page(), />Suggested from your X01 average of 70\.0: Challenge Tour</);
  state.stats = null;
});

test('career screen: the next match shows the opponent\'s own words, and keeps them until it is played', async () => {
  const { OPPONENT_LINES } = await import('../web/banterlines.js');
  const start = newCareer(1), taunt = () => state.page().match(/career-taunt">(?:“([^”]*)”)?/)?.[1];
  have(start);
  openCareer(1);
  await settle();
  careerAct('career-tab', { ctab: 'tour' });
  const plain = l => l.slice(3).replace(', {name}', ''), of = id => OPPONENT_LINES[id].lines.intro.map(plain);
  const first = taunt();
  assert.ok(of(start.fixtures[0].proId).includes(first), first);
  careerAct('career-tab', { ctab: 'tour' });
  assert.equal(taunt(), first, 'drawn again, it is the same');
  const next = played(start, 1);
  state.settings.careers = { 1: { ...next, saved: 3000 } };
  careerAct('career-tab', { ctab: 'tour' });
  assert.ok(of(next.fixtures[1].proId).includes(taunt()), taunt());
});
