// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Features with a name in the app: hidden until the server says they are on, but for the released ones (web/screens/home.js, account.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { createAccount, RELEASED } from '../web/account.js';

register('./tourscreen/hooks.mjs', import.meta.url);
globalThis.document = { addEventListener() {}, querySelector: () => null, getElementById: () => null };
const H = await import('../web/screens/home.js');
const { account } = await import('./tourscreen/app.mjs');
const shown = () => [H.onlineEnabled(), H.cupsEnabled(), H.onlineFeature('boardSnaps'), H.careerEnabled(), H.arcadeEnabled(), H.featureOn('siegeModels')];
const at = (hostname, search = '') => { globalThis.location = { hostname, search }; };

test('features: hidden by default, shown one by one, all for an admin', () => {
  at('app.example');
  assert.deepEqual(shown(), [false, false, false, false, false, false]);
  account.features = ['online', 'career'];
  assert.deepEqual(shown(), [true, false, false, true, false, false]);
  account.features = ['onlineTournaments', 'boardSnaps', 'zombies', 'siegeModels'];
  assert.deepEqual(shown(), [false, false, false, false, true, true], 'parts of online play need it');
  account.features = [];
  account.account = { admin: true };
  assert.ok(shown().every(Boolean));
  account.account = null;
});

test('features: ?online=1 and the like work on this network only', () => {
  at('app.example', '?online=1&career=1&arcade=1');
  assert.ok(!shown().some(Boolean));
  at('server-sam', '?online=1');
  assert.deepEqual(shown(), [true, true, true, false, false, false]);
  at('localhost', '?arcade=1&career=1');
  assert.deepEqual(shown(), [false, false, false, true, true, false]);
  at('localhost', '?siegeModels=1');
  assert.deepEqual(shown(), [false, false, false, false, false, true]);
});

test('account: what is on is kept on the device for next time', async () => {
  const mem = new Map();
  const store = { get: (k, d) => mem.get(k) ?? d, set: (k, v) => mem.set(k, v) };
  const make = features => createAccount({ store, origin: 'https://a.example', request: async () => ({ hosted: true, account: null, features }) });
  const all = [...RELEASED, 'career'].sort();
  const one = make(all);
  assert.deepEqual(one.features, RELEASED, 'a released one is on from the first moment, with no word from the server');
  await one.load();
  assert.deepEqual(one.features, all);
  assert.deepEqual(make().features, all, 'known before the server answers');
  assert.equal(one.setFeatures(all), false);
  assert.equal(one.setFeatures(['career']), true, 'the server can turn a released one off');
  assert.deepEqual(one.features, ['career']);
  assert.equal(one.setFeatures(undefined), true);
  assert.deepEqual(make().features, RELEASED);
  mem.set('features', ['career']);  // (as a version from before kept it, which had none of the released ones on)
  assert.deepEqual(make().features, all);
});

// ---------- what the site's pages say about them ----------
// The words of a page that show with these features on, by the rule of web/site-toc.js: a part with data-feature is
// hidden as it is written, and shown once its feature is on. Anything else marked hidden stays hidden.
function words(page, on) {
  const html = readFileSync(new URL(`../web/${page}`, import.meta.url), 'utf8').replace(/<!--[^]*?-->/g, '');
  const open = [];
  let out = '';
  for (const [, tag, text] of html.slice(html.indexOf('<main'), html.indexOf('</main>')).matchAll(/(<[^>]+>)|([^<]+)/g)) {
    if (text) { if (!open.some(o => o.hidden)) out += text; continue; }
    const [, end, name] = /^<(\/?)([\w-]+)/.exec(tag);
    if (end) { while (open.length && open.pop().name !== name); continue; }
    if (/^(br|img|input|hr|meta|link)$/.test(name)) continue;
    const feature = /data-feature="(\w+)"/.exec(tag)?.[1], hidden = /\shidden[\s>]/.test(tag);
    if (feature) assert.ok(hidden, `${tag} is hidden until the page's script has run`);
    open.push({ name, hidden: feature ? !on.includes(feature) : hidden });
  }
  return out.replace(/\s+/g, ' ');
}
const DRAFTS = [
  ['featureCounts', /Daily counts/], ['featureCounts', /whether it was an online match/],
  ['online', /Talking and showing your board/], ['online', /Chat messages/],
  ['throwAnalyser', /The throw analyser finds your body's points .* are not sent to the site\. Film is never saved\./],
  ['matchmaking', /What your online average is worked out from\./], ['matchmaking', /Stars, only when a player gives them\./],
  ['matchmaking', /The match, when someone reports a player from it\./], ['matchmaking', /used to choose who plays whom in Find a match/],
  ['matchmaking', /Stars are deleted after a year/], ['matchmaking', /Before either of you plays, they see your nickname/],
];
test('privacy page: what is about an unreleased feature shows only once that feature is on', () => {
  for (const [name, said] of DRAFTS) {
    assert.doesNotMatch(words('privacy.html', []), said, `${name} is off`);
    assert.match(words('privacy.html', [name]), said, `${name} is on`);
  }
  assert.doesNotMatch(words('privacy.html', ['online']), /Dart close-ups/);
  assert.match(words('privacy.html', ['online', 'boardSnaps']), /Dart close-ups/);
  assert.match(words('privacy.html', []), /how it was scored and whether it was finished, but never names/);
  for (const said of [/Voice scoring/, /Download my data/]) assert.match(words('privacy.html', []), said, 'what is released is said to everybody');
});

test('what the pages say about Find a match shows only once it is on, whatever else is', () => {
  const others = ['online', 'featureCounts', 'boardSnaps', 'throwAnalyser', 'playerReports', 'playerBlock', 'accountSuspend', 'onlineRules'];
  const about = /Find a match|\bstars?\b|searches|cheat/i;
  for (const [page, ...said] of [
    ['privacy.html', /The stars you were given are in it as others see them/, /, searches for a match, Career/, /Find a match has none of this/],
    ['faq.html', /On this page: .* · Find a match · Your data/, /Who will I play\?/, /What if the other player disappears/, /How do I report cheating\?/, /visit by visit/, /Nobody else\. The people you play online see/],
    // what a player is asked to agree to: fair play, honest stars, answering, a turn's end, and how to report, block and leave
    ['terms.html', /Everyone has to agree to them before they can look for one/, /Never enter a dart you didn't throw/, /Give stars honestly/, /Low stars mean a longer wait/,
      /Answer when Find a match finds someone/, /Keep the match going/, /press Report or block, next to Leave match\. After it, Report cheating and Block are under the stars/, /You can leave a room at any time/, /Cheating breaks them/],
  ]) {
    assert.doesNotMatch(words(page, others), about, page);
    for (const s of said) assert.match(words(page, [...others, 'matchmaking']), s);
  }
});

test('privacy page: the list of headings leaves out a part that is hidden', () => {
  const toc = readFileSync(new URL('../web/site-toc.js', import.meta.url), 'utf8');
  assert.ok(toc.indexOf("'[data-feature]'") < toc.indexOf("querySelectorAll('h2')"), 'what is on is shown first');
  assert.match(toc, /querySelectorAll\('h2'\)\]\.filter\(h => !h\.closest\('#signin, \[hidden\]'\)\)/);
});
