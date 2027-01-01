// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Every line Career's opponents say, for whoever records them: who says it, when, in what mood, the words, and
// the name its recording must have.
//
//   node tools/banter_manifest.mjs                 all of them, tab-separated (open it as a spreadsheet)
//   node tools/banter_manifest.mjs p10 viktor      only these opponents, by id or name
//   node tools/banter_manifest.mjs --missing       only the lines with no recording in web/ yet
//   node tools/banter_manifest.mjs --json          with who each opponent is: country, manner, pace
//
// The words are web/banterlines.js's, without the player's name: a recording can't say it. "Oche" is said "ockey".
// Until an opponent has a recording of every line, the device's voice reads all of theirs: two voices would not be
// one person. Once they have (--missing lists nothing for them), add them to RECORDED in web/opponents.js.
// tests/banter.test.mjs allows only the shared accents' folders in web/audio/banter/ so far: tell it about theirs.
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { OPPONENT_LINES } = await import('../web/banterlines.js');
const { lineClip, mannerOf, withName } = await import('../web/opponents.js');
const { PROS } = await import('../web/career.js');

const MOODS = { g: 'gloating', r: 'rueful', f: 'friendly', n: 'needled', i: 'impressed' };
const WEB = new URL('../web/', import.meta.url);

// who: ids or names, none for everybody. recorded(clip): whether there is one.
export function manifest({ who = [], missing = false, recorded = clip => existsSync(new URL(clip, WEB)) } = {}) {
  const asked = who.map(w => w.toLowerCase());
  const unknown = asked.filter(w => !PROS.some(p => [p.id, p.name.toLowerCase()].includes(w)));
  if (unknown.length) throw new Error(`no such opponent: ${unknown.join(', ')}`);
  return PROS.filter(p => !asked.length || asked.includes(p.id) || asked.includes(p.name.toLowerCase())).map(p => {
    const { pace, woman = false } = mannerOf(p.id), { style, lines } = OPPONENT_LINES[p.id];
    return {
      id: p.id, name: p.name, nick: p.nick, country: p.country, woman, pace, style,
      lines: Object.entries(lines).flatMap(([situation, list]) => list.map((line, i) => {
        const clip = lineClip(p.id, situation, i);
        return { situation, mood: MOODS[line[0]], text: withName(line.slice(3), ''), clip, recorded: recorded(clip) };
      })).filter(l => !missing || !l.recorded),
    };
  });
}
export const table = all => [['opponent', 'situation', 'mood', 'line', 'recording'],
  ...all.flatMap(o => o.lines.map(l => [`${o.id} ${o.name}`, l.situation, l.mood, l.text, l.clip]))].map(row => row.join('\t')).join('\n');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.on('error', e => { if (e.code !== 'EPIPE') throw e; });  // (what it was piped into has read enough)
  const args = process.argv.slice(2), odd = args.filter(a => a.startsWith('--') && !['--json', '--missing'].includes(a));
  try {
    if (odd.length) throw new Error(`no such option: ${odd.join(', ')}`);
    const all = manifest({ who: args.filter(a => !a.startsWith('--')), missing: args.includes('--missing') });
    process.stdout.write((args.includes('--json') ? JSON.stringify(all, null, 1) : table(all)) + '\n');
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
