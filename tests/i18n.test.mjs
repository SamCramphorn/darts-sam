// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { sportProgress } from '../web/games/sportProgress.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LANGUAGES, dateLocale, fmtNum, getLang, langInfo, langReady, loadLang, localeFor, normalizeLang, onLangLoaded, setLang,
  speechLangFor, t, tAchGroup, tAchHow, tAchName, tp, rulesHtml,
} from '../web/i18n.js';
import de from '../web/locales/de.js';
import it from '../web/locales/it.js';
import nl from '../web/locales/nl.js';
import ja from '../web/locales/ja.js';
import { GAMES, LISTED_GAMES } from '../web/games/index.js';
import { gameById, timeSpent } from '../web/engine.js';
import { ACHIEVEMENTS, byId as achById } from '../web/achievements.js';
import { TIERS, cupRoundName } from '../web/career.js';
import { ATMOSPHERE, BANTER_BANK } from '../web/banter.js';
import { X01_TILES } from '../web/stats.js';
import { WARMUP_STEPS } from '../web/routine.js';
import { dartLabel, label, spoken } from '../web/board.js';
import { boardName, boardState } from '../web/boards.js';
import { roundName, suggestName } from '../web/tournament.js';
import { question } from '../web/ask.js';
import { cameraForBed } from '../web/tv-camera.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DICTS = { de, it, nl, ja };

test('a language is fetched when it is first asked for: English until then, and whoever draws is told', async () => {
  const arrived = [];
  onLangLoaded(id => arrived.push(id));
  assert.equal(langReady('en'), null, 'nothing to wait for in English');
  try {
    setLang('de', { persist: false });
    assert.equal(t('Settings'), 'Settings');
    await langReady();
    assert.equal(t('Settings'), de.Settings);
    assert.equal(langReady(), null);
    assert.deepEqual(arrived, ['de']);
    await loadLang('it');
    assert.deepEqual(arrived, ['de'], 'one that is not in use changes nothing on screen');
    assert.equal(await loadLang('xx'), false);
  } finally { setLang('en', { persist: false }); }
  await Promise.all(Object.keys(DICTS).map(loadLang));  // the tests below switch between them in one go
});

function walkJs(dir) {
  let out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'locales') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out = out.concat(walkJs(p));
    else if (ent.name.endsWith('.js')) out.push(p);
  }
  return out;
}

test('LANGUAGES supports English, German, Italian, Dutch, and Japanese with locale mappings', () => {
  assert.deepEqual(LANGUAGES.map(l => l.id), ['en', 'de', 'it', 'nl', 'ja']);
  assert.equal(normalizeLang('de-AT'), 'de');
  assert.equal(normalizeLang('it_CH'), 'it');
  assert.equal(normalizeLang('nl-BE'), 'nl');
  assert.equal(normalizeLang('ja-JP'), 'ja');
  assert.equal(normalizeLang('en-US'), 'en');
  assert.equal(normalizeLang('fr-FR'), null);

  assert.equal(langInfo('de').native, 'Deutsch');
  assert.equal(langInfo('it').native, 'Italiano');
  assert.equal(langInfo('nl').native, 'Nederlands');
  assert.equal(langInfo('ja').native, '日本語');

  try {
    setLang('de', { persist: false });
    assert.equal(getLang(), 'de');
    assert.equal(localeFor(), 'de-DE');
    assert.equal(dateLocale(), 'de-DE');
    assert.equal(speechLangFor(), 'de-DE');

    setLang('ja', { persist: false });
    assert.equal(localeFor(), 'ja-JP');
    assert.equal(speechLangFor(), 'ja-JP');

    setLang('en', { persist: false });
    assert.equal(localeFor(), 'en-GB');
    assert.deepEqual(dateLocale(), []);
    assert.equal(speechLangFor(), 'en-GB');
  } finally {
    setLang('en', { persist: false });
  }
});

test('all four locale dictionaries cover every web/ translation key, game rules HTML, and placeholders', () => {
  const keys = new Set();
  const tRe = /\b(?:t|tr)\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
  const tpRe = /\btp\(\s*[^,]+,\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")\s*,\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;
  const unquote = lit => Function('return ' + lit)();

  for (const file of walkJs(path.join(ROOT, 'web'))) {
    const src = fs.readFileSync(file, 'utf8');
    for (const m of src.matchAll(tRe)) keys.add(unquote(m[1]));
    for (const m of src.matchAll(tpRe)) {
      keys.add(unquote(m[1]));
      keys.add(unquote(m[2]));
    }
  }
  // GAMES, not only the listed ones: a game still off the menu is translated before it opens.
  for (const g of GAMES) {
    if (g.name) keys.add(g.name);
    if (g.blurb) keys.add(g.blurb);
    for (const o of (g.options || [])) {
      if (o.label) keys.add(o.label);
      if (o.zero) keys.add(o.zero);
      for (const c of (o.choices || [])) if (c.label) keys.add(c.label);
    }
  }
  for (const a of ACHIEVEMENTS) {
    keys.add(a.group);
    if (a.base.startsWith('first:')) {
      keys.add('First game of {game}');
      keys.add('Finish a game of {game}');
    } else {
      if (a.base === 'darts') keys.add('{n} darts thrown');
      else if (a.base === 'played') keys.add('{n} games finished');
      else if (a.base === 'days') keys.add('{n} days at the board');
      else if (a.base === 'wins' && a.need === 1) keys.add('First win');
      else if (a.steps && a.need > 1) keys.add(a.name.replace(/\s×\d+$/, ''));
      else keys.add(a.name);
      if (a.base === 'topbot') keys.add('Win against the computer at level {level}');
      else keys.add(a.how);
    }
  }
  for (const tier of TIERS) { keys.add(tier.name); keys.add(tier.cupName); keys.add(tier.blurb); }
  for (const atm of ATMOSPHERE) { keys.add(atm.venue); keys.add(atm.vibe); keys.add(atm.blurb); }
  // Banter lines are shown and spoken through t(variable), which the literal scan misses (C0007).
  for (const tiers of Object.values(BANTER_BANK)) for (const pool of tiers) for (const line of pool) keys.add(line);
  for (const g of X01_TILES) {
    if (g.group) keys.add('X01 ' + g.group);
    for (const tile of g.tiles) {
      if (tile.label) keys.add(tile.label);
    }
  }
  for (const step of WARMUP_STEPS) {
    if (step.short) keys.add(step.short);
  }
  // Dynamic headers/labels passed via t(variable) in stats.js and screens/stats.js
  for (const dyn of ['Against', 'Result', 'First 9', 'Goals', 'Behinds', 'Goals.Behinds']) keys.add(dyn);

  const varsOf = s => [...String(s).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]).sort();
  const validKeys = [...keys].filter(Boolean);

  for (const [lang, dict] of Object.entries(DICTS)) {
    const missing = validKeys.filter(k => !(k in dict));
    assert.deepEqual(missing, [], `${lang} is missing keys`);

    const missingRules = GAMES.map(g => g.id).filter(id => !dict.__rules?.[id]);
    assert.deepEqual(missingRules, [], `${lang} is missing __rules for games`);

    const badVars = validKeys.filter(k => JSON.stringify(varsOf(k)) !== JSON.stringify(varsOf(dict[k])));
    assert.deepEqual(badVars, [], `${lang} has mismatched placeholder vars`);
  }
});

test('t, tp, achievements, rulesHtml, board, games, and helpers translate into de, it, nl, and ja', () => {
  const firstX01 = achById('first:x01');
  const max10 = achById('max:10');
  const topbot = ACHIEVEMENTS.find(a => a.base === 'topbot');
  const x01 = gameById('x01');
  const x01Cfg = Object.fromEntries(x01.options.map(o => [o.key, o.default]));
  setLang('en', { persist: false });
  const enHelp = x01.options[0].help(x01Cfg.start);
  const enLegs = x01.options[1].help(2, x01Cfg);
  const enTime = timeSpent(1000);
  const enCamTag = cameraForBed(null).camTag;
  const enQuestion = question({ odds: [{ seg: 20, mult: 3, p: 0.6 }, { seg: 20, mult: 1, p: 0.3 }] });

  try {
    for (const lang of ['de', 'it', 'nl', 'ja']) {
      setLang(lang, { persist: false });

      assert.notEqual(t('Settings'), 'Settings');
      assert.notEqual(t('Mount & setup tips'), 'Mount & setup tips');
      assert.notEqual(t('Hide setup tips'), 'Hide setup tips');
      assert.notEqual(t('Stable phone setup'), 'Stable phone setup');
      assert.notEqual(t('Rules used in this match'), 'Rules used in this match');
      assert.notEqual(t('Out {n} of 3!', { n: 1 }), 'Out 1 of 3!');
      assert.notEqual(t('Third out! Switch sides: {name} bats next.', { name: 'Sam' }), 'Third out! Switch sides: Sam bats next.');
      assert.notEqual(t('New half-inning: {name} batting.', { name: 'Sam' }), 'New half-inning: Sam batting.');
      assert.notEqual(t('Change sides'), 'Change sides');
      assert.notEqual(t('Change innings'), 'Change innings');
      assert.notEqual(t('{name}: hit the bull to tackle {opponent} and take possession.', { name: 'Jack', opponent: 'Sam' }), 'Jack: hit the bull to tackle Sam and take possession.');
      assert.notEqual(t('{name} batting: score more than 40 this visit.', { name: 'Jack' }), 'Jack batting: score more than 40 this visit.');
      assert.notEqual(t('{name} bowling to {batter}: hit the bull to take wickets.', { name: 'Sam', batter: 'Jack' }), 'Sam bowling to Jack: hit the bull to take wickets.');
      assert.notEqual(t('{name} batting · Inning {inning}: hit {target} to advance runners; the inner bull is a home run.', { name: 'Jack', inning: 1, target: 1 }), 'Jack batting · Inning 1: hit 1 to advance runners; the inner bull is a home run.');
      assert.notEqual(t('{name} · {q}: hit {goal} for a goal or {first}/{second} for a behind.', { name: 'Jack', q: 'Quarter 1', goal: 20, first: 5, second: 1 }), 'Jack · Quarter 1: hit 20 for a goal or 5/1 for a behind.');
      assert.notEqual(tp(1, '{n} dart', '{n} darts'), '1 dart');
      assert.notEqual(tp(3, '{n} dart', '{n} darts'), '3 darts');
      assert.ok(rulesHtml('x01')?.includes('<p>'));

      // Achievements stay untranslated in raw data but translate via helpers
      assert.equal(firstX01.name, 'First game of X01');
      assert.notEqual(tAchGroup(firstX01.group), firstX01.group);
      assert.notEqual(tAchName(firstX01, LISTED_GAMES), firstX01.name);
      assert.notEqual(tAchHow(firstX01, LISTED_GAMES), firstX01.how);
      assert.ok(tAchName(max10, LISTED_GAMES).includes('×10'));
      assert.ok(tAchHow(topbot, LISTED_GAMES, 15).includes('15'));

      // Board CSV label() stays 'Miss' while display dartLabel() & spoken() localize
      assert.equal(label({ seg: 0, mult: 0 }), 'Miss');
      assert.notEqual(dartLabel({ seg: 0, mult: 0 }), 'Miss');
      assert.notEqual(spoken({ seg: 20, mult: 3 }), 'Treble 20');
      assert.notEqual(spoken({ seg: 0, mult: 0 }), 'Miss');

      // Boards, tournament, career, engine, camera, ask, and game helpers localize cleanly
      if (lang !== 'de') assert.notEqual(boardName({ id: 1 }, [{ id: 1 }]), 'Board 1');
      assert.notEqual(boardState({ id: 1 }, d => String(d)), 'Not put up yet');
      assert.notEqual(roundName({ data: { slots: [0, 0, 0] } }, 0), 'Semi-finals');
      assert.notEqual(suggestName(new Date('2026-11-24T12:00:00Z')), 'Tournament 24 Nov');
      assert.notEqual(cupRoundName({ rounds: 3 }, 0), 'Quarter-final');
      assert.notEqual(cupRoundName({ rounds: 3 }, 1), 'Semi-final');
      assert.notEqual(cupRoundName({ rounds: 3 }, 2), 'Final');
      assert.notEqual(timeSpent(1000), enTime);
      assert.notEqual(question({ odds: [{ seg: 20, mult: 3, p: 0.6 }, { seg: 20, mult: 1, p: 0.3 }] }), enQuestion);
      assert.notEqual(cameraForBed(null).camTag, enCamTag);
      assert.notEqual(x01.options[0].help(x01Cfg.start), enHelp);
      assert.notEqual(x01.options[1].help(2, x01Cfg), enLegs);
      assert.ok(fmtNum(1000).length > 0);
    }
  } finally {
    setLang('en', { persist: false });
  }
});

test('Aussie Rules translates the throw hint and keeps the quarter in the progress strip', () => {
  const game = gameById('aussie-rules');
  const state = { ...game.init(1), players: ['Sam'], current: 0, round: 3 };
  const previous = getLang();
  try {
    for (const lang of Object.keys(DICTS)) {
      setLang(lang, { persist: false });
      const quarter = t('Quarter {n}', { n: 3 });
      assert.notEqual(quarter, 'Quarter 3');
      assert.ok(!game.hint(state).includes(quarter));
      assert.ok(!game.hint(state).includes('for a goal'));
      assert.ok(sportProgress('aussie-rules', state).includes(quarter));
    }
  } finally {
    setLang(previous, { persist: false });
  }
});
