// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The dialog when the other player has left (web/screens/leftask.js), without a browser: what its buttons do and when,
// with and without stars to give (screens/findmatch.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(spec, ctx, next) {
  return /leftask\\.js$/.test(ctx.parentURL ?? '') && spec === '../app.js'
    ? { url: 'data:text/javascript,' + encodeURIComponent("export const esc = s => String(s).replace(/</g, '&lt;');"), shortCircuit: true } : next(spec, ctx);
}`));

// Enough of a page: the dialog's buttons, in their order, and which has the keyboard.
let now = 1000, shown = null;
Date.now = () => now;
const inStars = new Set();
class Box {
  set innerHTML(html) {
    this.html = html;
    const stars = html.match(/<div class="mm-stars">.*?<\/div>/s)?.[0] ?? '';
    this.buttons = [...html.matchAll(/<button([^>]*)>([^<]*)/g)].map(([whole, attrs, text]) => {
      const b = { attrs, text, disabled: false, focus() { document.activeElement = b; } };
      if (stars.includes(whole)) inStars.add(b);
      return b;
    });
  }
  querySelector() { return (this.card ??= { card: this.html.match(/<div class="modal-card"[^>]*>/)[0], focus() { document.activeElement = this; } }); }
  querySelectorAll(sel) {
    return this.buttons.filter(b => (sel === '[data-left]' ? b.attrs.includes('data-left') : sel === '.mm-stars button' ? inStars.has(b) : true));
  }
  remove() { shown = null; }
}
globalThis.document = { activeElement: null, querySelector: () => null, createElement: () => new Box(), body: { insertBefore: el => (shown = el) } };
const { leftOpen, openLeft } = await import('../web/screens/leftask.js');

const STARS = '<div class="mm-stars"><button data-val="1">1</button><button data-val="2">2</button></div>';
function open(what = {}) {
  now += 5000;
  const did = [];
  openLeft({ title: 'Bob left', line: 'Nobody wins.', ...what }, { onNew: () => did.push('new'), onBack: () => did.push('back'), onReport: b => did.push(`report ${b.text}`), onStar: b => did.push(`star ${b.text}`) });
  const at = text => shown.buttons.find(b => b.text === text);
  const key = (k, shiftKey = false) => shown.onkeydown({ key: k, shiftKey, stopPropagation() {}, preventDefault() {} });
  return { did, at, key, order: shown.buttons.map(b => b.text) };
}

test('a star is taken where it is pressed, and the dialog stays; not in its first moments, when somebody is tapping the board', () => {
  const d = open({ next: 'Find another match', rate: STARS, report: '<button data-act="online-report">Report cheating</button>' });
  assert.deepEqual(d.order, ['1', '2', 'Find another match', 'Back to Online', 'Report cheating']);
  assert.equal(document.activeElement, d.at('Find another match'));
  d.at('1').onclick();
  assert.deepEqual(d.did, []);
  now += 400;
  d.at('2').onclick();
  d.at('1').onclick();
  assert.deepEqual([d.did, leftOpen()], [['star 2', 'star 1'], true]);
  d.at('Report cheating').onclick();
  assert.deepEqual([d.did.at(-1), leftOpen()], ['report Report cheating', true]);
  d.at('Find another match').onclick();
  assert.deepEqual([d.did.at(-1), leftOpen()], ['new', false]);
});

test('after a match between strangers the keyboard waits on the dialog: a score that is still being typed starts no search', () => {
  const d = open({ next: 'Find another match', still: true, report: '<button data-act="online-report">Report cheating</button><button data-act="online-block">Block</button>' });
  const { card } = document.activeElement;
  assert.match(card, /role="alertdialog".*tabindex="-1"/);
  d.key('Tab');
  assert.equal(document.activeElement.text, 'Find another match');
  shown.querySelector().focus();
  d.key('Tab', true);
  assert.equal(document.activeElement.text, 'Block');
  now += 400;
  d.at('Block').onclick();
  assert.deepEqual([d.did, leftOpen()], [['report Block'], true]);
  d.at('Block').isConnected = false;  // blocked: the button has gone
  d.at('Report cheating').focus();
  d.key('Tab');
  assert.equal(document.activeElement.text, 'Find another match');
  open();
  assert.equal(document.activeElement.text, 'New match', 'in a friend\'s room as ever');
  assert.doesNotMatch(shown.html, /tabindex/);
});

test('the Tab key goes round the buttons that can be pressed: not to the stars while they are being saved', () => {
  const d = open({ rate: STARS });
  const seen = [];
  for (const b of [d.at('1'), d.at('2')]) b.disabled = true;
  for (let i = 0; i < 3; i++) { d.key('Tab'); seen.push(document.activeElement.text); }
  assert.deepEqual(seen, ['Back to Online', 'New match', 'Back to Online']);
  for (const b of [d.at('1'), d.at('2')]) b.disabled = false;
  d.at('New match').focus();
  d.key('Tab', true);
  assert.equal(document.activeElement.text, '2');
});

test('without stars it is the dialog it was', () => {
  const d = open();
  assert.deepEqual(d.order, ['New match', 'Back to Online']);
  assert.match(shown.html, /<p class="muted" id="leftText">Nobody wins\.<\/p>\n {4}<div class="modal-actions">/);
  now += 400;
  d.key('Escape');
  assert.deepEqual([d.did, leftOpen()], [['back'], false]);
});
