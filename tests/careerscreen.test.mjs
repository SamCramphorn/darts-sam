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
const REAL = new Set(['../engine.js', '../career.js', '../stats.js', '../voice.js', '../i18n.js']);
const APP = {
  $app: '{ innerHTML: "", querySelector: () => null, querySelectorAll: () => [] }',
  account: '{ hosted: false, account: null }',
  botPlayer: '() => 90',
  confirmNewGame: 'proceed => proceed()',
  data: '{ sync: async withPull => { if (withPull) { S.pulls++; S.pull?.(); } return true; }, wallBoard: () => null }',
  esc: 's => String(s)',
  keepFocus: 'draw => draw()',
  loadStats: 'async () => null',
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

const { careerAct, careerOf, careerResultHtml, careerView, onCareerWon, openCareer } = await import('../web/screens/career.js');
const { compute } = await import('../web/engine.js');
const { newCareer, recordCareerResult } = await import('../web/career.js');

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
