// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// easierStart (server/features.py), on and off: the box for a new player on the menu and the welcome page.
// (A guest's Home is in hub.test.mjs, the box on the Tournament screen in tourscreen.test.mjs.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// welcome.js over stand-ins of its own, put before those of the Tournament screen's tests.
register('./tourscreen/hooks.mjs', import.meta.url);
register('data:text/javascript,' + encodeURIComponent(`
const made = { '../app.js': 'export const { $app, THEMES, account, applyTheme, begin, countriesFor, data, esc, fit, loadPlayers, open, phone, players, saveSetup, screen, setPlayerFlag, setScreen, setup, store } = globalThis.__welcome;',
  './home.js': 'export const easierStartEnabled = () => globalThis.__welcome.easier;', './sharing.js': 'export const shareAsk = null;', './cameras.js': 'export const camScreen = {};', './accountpanel.js': 'export const signupEmailPreferences = () => {};' };
export const resolve = (spec, ctx, next) => (/screens\\/welcome\\.js$/.test(ctx.parentURL ?? '') && made[spec]
  ? { url: 'data:text/javascript,' + encodeURIComponent(made[spec]), shortCircuit: true } : next(spec, ctx));`));

const fields = {}, focused = [];
globalThis.location = { hash: '', hostname: 'app.example', search: '' };
globalThis.document = { addEventListener() {}, querySelector: () => null,
  getElementById: id => (id in fields ? { value: fields[id], focus: () => focused.push(id), scrollIntoView() {} } : null) };
globalThis.matchMedia = () => ({ matches: false });
const opened = [], kept = {}, made = [];
const world = globalThis.__welcome = {
  easier: true, $app: { innerHTML: '', querySelector: () => null }, THEMES: [], account: { hosted: false, account: null }, applyTheme: () => ({ id: 'chalk' }), begin() {},
  countriesFor: () => [['GB', '', 'United Kingdom']], data: { addPlayer: name => { made.push(name); return { id: 7, name }; }, sync() {} }, esc: String, fit() {},
  loadPlayers() {}, open: at => opened.push(at.screen), phone: { offeredNow: () => false }, players: [], saveSetup() {}, screen: 'welcome', setPlayerFlag() {}, setScreen() {},
  setup: { players: [] }, store: { get: (k, d) => kept[k] ?? d, set: (k, v) => { kept[k] = v; } },
};
const W = await import('../web/screens/welcome.js');
const acts = html => [...html.matchAll(/data-act="([\w-]+)"/g)].map(m => m[1]);
const welcome = easier => { world.easier = easier; W.renderWelcome(); return world.$app.innerHTML; };

test('welcome: scoring by hand opens Home with it on, and starts 15 darts with it off', () => {
  W.welcomeForm.step = 'camera';
  assert.deepEqual(acts(welcome(true)).slice(1, 4), ['welcome-nocam', 'welcome-cam', 'welcome-quick']);
  assert.match(world.$app.innerHTML, /How will you score\?/);
  assert.deepEqual(acts(welcome(false)).slice(1, 4), ['welcome-cam', 'welcome-quick', 'welcome-nocam']);
  assert.match(world.$app.innerHTML, /Ready to play\?[\s\S]*Start 15-dart practice[\s\S]*Choose a game/);
  assert.doesNotMatch(world.$app.innerHTML, /How will you score/);
  // the same question on the hosted site, for somebody who has just signed up
  Object.assign(world.account, { hosted: true, account: { id: 1 } });
  kept.newcomer = 1;
  assert.match(welcome(false), /connect your auto-scorer\?[\s\S]*welcome-cam[\s\S]*score by hand[\s\S]*Choose a game/);
  assert.match(welcome(true), /How will you score\?[\s\S]*welcome-nocam[\s\S]*Warm up: 15 darts/);
  // signed up by email, a name is still owed: no country is asked for either way, as none is kept
  kept.unnamed = 1;
  for (const easier of [false, true]) assert.doesNotMatch(welcome(easier), /welcome-flag|country/);
  Object.assign(world.account, { hosted: false, account: null });
});

test('welcome: a country is needed only with it off', () => {
  W.welcomeForm.step = '';
  Object.assign(fields, { 'welcome-name': 'Ann', 'welcome-flag': '' });
  world.easier = false;
  W.welcomeNamed();
  assert.equal(W.welcomeForm.step, '');
  assert.match(world.$app.innerHTML, /name and country\?[\s\S]*Pick your country\./);
  assert.equal(focused.at(-1), 'welcome-flag');
  world.easier = true;
  W.welcomeNamed();
  assert.equal(W.welcomeForm.step, 'camera');
});

const app = await import('./tourscreen/app.mjs');
const { flags } = await import('./tourscreen/home.mjs');
const P = await import('../web/screens/playerspanel.js');

test('the box for a new player: as released with it off, name and country both needed, and it closes', () => {
  const was = app.screen;
  app.setScreen('home');
  try {
    flags.easierStart = false;
    assert.match(P.newPlayerRow(), /newplayer-row wide[\s\S]*newplayer-flag[\s\S]*addplayer/);
    assert.doesNotMatch(P.newPlayerRow(), /optional/);
    P.roster.adding = true;
    Object.assign(fields, { newplayer: 'Bea', 'newplayer-flag': '' });
    P.addPlayer();
    assert.deepEqual([P.roster.formError, P.roster.invalid, focused.at(-1)], ['Pick a country.', 'flag', 'newplayer-flag']);
    assert.match(P.newPlayerRow(), /id="newplayer-flag"[^>]*aria-invalid="true"/, 'the field it is about is marked');
    assert.equal(app.store.get('players', []).length, 0);
    fields['newplayer-flag'] = 'GB';
    P.addPlayer();
    assert.deepEqual([app.players.at(-1).name, P.roster.adding, P.roster.formError], ['Bea', false, '']);
    flags.easierStart = true;
    assert.match(P.newPlayerRow(), /newplayer-box[\s\S]*Country \(optional\)/);
    Object.assign(fields, { newplayer: 'Cal', 'newplayer-flag': '' });
    P.addPlayer();
    assert.deepEqual([app.players.at(-1).name, P.roster.adding], ['Cal', true], 'no country, and the box stays for the next name');
  } finally {
    flags.easierStart = true;
    Object.assign(P.roster, { adding: false, formError: '', draftName: '', draftFlag: '' });
    app.setScreen(was);
  }
});

test('a guest renames their own player on the menu only with it on', () => {
  app.account.guest = true;
  app.store.set('guestPlayer', { id: 5, name: 'Guest' });
  try {
    assert.equal(P.isGuestSelf(5), true);
    flags.easierStart = false;
    assert.equal(P.isGuestSelf(5), false);
  } finally { flags.easierStart = true; delete app.account.guest; }
});
