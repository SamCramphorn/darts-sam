// What web/consent.js counts: the front page at "/", and a link's campaign labels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../web/consent.js', import.meta.url), 'utf8');

function open(pathname, search, siteHead) {
  const window = {};
  const document = {
    currentScript: { dataset: { ga: 'G-TEST' } }, cookie: 'dartssam_analytics=yes', title: 't',
    readyState: 'complete', head: { append() {} }, body: { append() {} },
    createElement: () => ({}), addEventListener() {},
    querySelector: s => (s === '.site-head' && siteHead ? {} : null), querySelectorAll: () => [],
  };
  const location = { pathname, search, origin: 'https://example.test', hostname: 'example.test' };
  const context = { window, document, location, URLSearchParams };
  Object.defineProperty(context, 'dataLayer', { get: () => window.dataLayer });
  vm.runInNewContext(source, context);
  const views = () => Array.from(window.dataLayer || [], a => [...a])
    .filter(a => a[1] === 'page_view').map(a => a[2].page_location);
  return { window, views };
}

test('the front page at / is counted, with only its campaign labels', () => {
  const page = open('/', '?utm_source=reddit&code=ABC123&utm_campaign=launch', true);
  assert.deepEqual(page.views(), ['https://example.test/?utm_source=reddit&utm_campaign=launch']);
});

test('the app counts its screens, the labels going with the first only', () => {
  const page = open('/', '?utm_source=qr', false);
  assert.deepEqual(page.views(), []);
  page.window.dartsCount('/menu');
  page.window.dartsCount('/stats');
  assert.deepEqual(page.views(), ['https://example.test/menu?utm_source=qr', 'https://example.test/stats']);
});
