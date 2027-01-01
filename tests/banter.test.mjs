// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { ACCENT_PACKS, ATMOSPHERE, COUNTRY_ACCENT, accentFor, banterClipUrl, careerIntensity, coughPlan, pickBanter, pickBanterEntry, tierAtmosphere } from '../web/banter.js';
import { PROS } from '../web/career.js';
import { createSfx } from '../web/sfx.js';

const seeded = (seed = 1) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };

test('banter: tierAtmosphere escalates across all 5 career tiers and clamps out-of-range', () => {
  assert.equal(ATMOSPHERE.length, 5);
  for (let i = 1; i < ATMOSPHERE.length; i++) {
    assert.ok(ATMOSPHERE[i].crowd > ATMOSPHERE[i - 1].crowd);
    assert.ok(ATMOSPHERE[i].heat.length > ATMOSPHERE[i - 1].heat.length);
  }
  assert.equal(tierAtmosphere(-2).tier, 0);
  assert.equal(tierAtmosphere(99).tier, 4);
});

test('banter: careerIntensity scales with tier, cup finals, and proLevel fallback', () => {
  assert.equal(careerIntensity({ tier: 0 }), 0);
  assert.equal(careerIntensity({ tier: 0, isFinal: true }), 1);
  assert.equal(careerIntensity({ tier: 4, isFinal: true }), 4);
  assert.equal(careerIntensity({ proLevel: 1 }), 0);
  assert.equal(careerIntensity({ proLevel: 15 }), 4);
});

test('banter: pickBanter returns non-empty lines for every event and intensity, avoiding immediate repeats', () => {
  const kinds = [
    'intro', 'cough', 'playerMiss', 'playerBust', 'playerGood',
    'playerOnFinish', 'playerCheckout', 'botBig', 'botLeg', 'matchWin', 'matchLoss',
  ];
  const rand = seeded(123);
  for (const kind of kinds) {
    for (let lvl = 0; lvl <= 4; lvl++) {
      const a = pickBanter(kind, lvl, { random: rand });
      assert.ok(typeof a === 'string' && a.length > 0, `expected line for ${kind} at intensity ${lvl}`);
      const b = pickBanter(kind, lvl, { lastText: a, random: rand });
      assert.notEqual(b, a, `expected non-repeating line for ${kind} at intensity ${lvl}`);
    }
  }
  assert.equal(pickBanter('nonexistent', 0), '');
});

test('banter: coughPlan becomes more likely and faster at higher intensities and on a finish', () => {
  const p0 = coughPlan(0, { onFinish: false, random: () => 0.5 });
  const p4 = coughPlan(4, { onFinish: false, random: () => 0.5 });
  const p4Fin = coughPlan(4, { onFinish: true, random: () => 0.5 });
  assert.ok(p4.prob > p0.prob);
  assert.ok(p4Fin.prob > p4.prob);
  assert.ok(p4.delayMs < p0.delayMs);
  assert.ok(p0.prob > 0 && p4Fin.prob < 0.12, 'people cough now and then, not every visit');
  assert.equal(coughPlan(0, { random: () => 0.99 }).willCough, false);
  assert.equal(coughPlan(4, { onFinish: true, random: () => 0.01 }).willCough, true);
});

test('sfx: ambience, cough, cheer and groan fail silently when Web Audio is unavailable', () => {
  const sfx = createSfx();
  assert.equal(sfx.ambienceActive(), false);
  assert.doesNotThrow(() => {
    sfx.ambienceStart(2);
    sfx.cough(3);
    sfx.cheer('small', 1);
    sfx.cheer('medium', 2);
    sfx.cheer('big', 4);
    sfx.groan(2);
    sfx.ambienceStop();
  });
  assert.equal(sfx.ambienceActive(), false);
});

test('sfx: every audio clip sfx.js plays exists on disk and is listed by sw.js, to be kept once it has been played', () => {
  const web = new URL('../web/', import.meta.url);
  const src = readFileSync(new URL('sfx.js', web), 'utf8');
  const sw = readFileSync(new URL('sw.js', web), 'utf8');
  const later = sw.match(/const LATER = \[([^]*?)\];/)[1];
  const clips = [...new Set(src.match(/audio\/[\w.-]+\.mp3/g))];
  assert.ok(clips.length >= 16, `expected the effect clips, found ${clips.length}`);
  for (const clip of clips) {
    assert.ok(existsSync(new URL(clip, web)), `${clip} missing from web/`);
    assert.ok(later.includes(`'${clip}'`), `${clip} missing from sw.js LATER`);
  }
});

test('banter: accentFor maps countries to regional packs and banterClipUrl formats clip paths', () => {
  for (const p of PROS) assert.ok(p.country in COUNTRY_ACCENT, `${p.id} ${p.country} has no accent pack`);
  for (const pack of ACCENT_PACKS) assert.ok(PROS.some(p => accentFor(p.country) === pack), `no pro uses ${pack}`);
  assert.equal(accentFor('GB-SCT'), 'english');
  assert.equal(accentFor('PH'), 'american');
  assert.equal(accentFor('FR'), 'french');
  assert.equal(accentFor('AT'), 'central_european');
  assert.equal(accentFor('PL'), 'eastern_european');
  assert.equal(accentFor('JP'), 'japanese');
  assert.equal(accentFor('XX'), 'english');
  const entry = pickBanterEntry('intro', 0, { random: () => 0 });
  assert.equal(entry.idx, 0);
  assert.ok(entry.text.length > 0);
  assert.equal(banterClipUrl('english', 'intro', 0, entry.idx), 'audio/banter/english/intro-0-0.mp3');
});

test('banter: web/audio/banter holds one folder per accent pack, and nothing else', async () => {
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../web/audio/banter/', import.meta.url);
  const folders = readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  assert.deepEqual(folders.sort(), [...ACCENT_PACKS].sort());
});

test('banter: every clip a career pro can need exists (same derivation as tools/gen_banter_audio.py --tiers auto)', async () => {
  const { TIERS } = await import('../web/career.js');
  const { BANTER_BANK } = await import('../web/banter.js');
  const web = new URL('../web/', import.meta.url);
  const need = new Map(ACCENT_PACKS.map(p => [p, new Set()]));
  for (const p of PROS) {
    const lv = need.get(accentFor(p.country));
    for (const t of TIERS) {
      if (p.level < t.levels[0] || p.level > t.levels[1]) continue;
      lv.add(careerIntensity({ tier: t.index }));
      lv.add(careerIntensity({ tier: t.index, isFinal: true }));
    }
    lv.add(careerIntensity({ proLevel: p.level }));
  }
  const missing = [];
  for (const [pack, levels] of need) {
    for (const [kind, tiers] of Object.entries(BANTER_BANK)) {
      for (const lvl of new Set([...levels, ...(kind === 'intro' ? [0] : [])])) {
        (tiers[lvl] ?? []).forEach((line, idx) => {
          const url = banterClipUrl(pack, kind, lvl, idx);
          if (line.replace(/\*[^*]+\*/g, '').trim() && !existsSync(new URL(url, web))) missing.push(url);
        });
      }
    }
  }
  assert.deepEqual(missing.slice(0, 10), [], `${missing.length} clips missing`);
});
