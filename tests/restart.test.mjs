// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The app that could not start is loaded again (web/restart.js), and one that did start never is.
// (tests/e2e/update.e2e.mjs does it in a browser, with a real worker and files of two versions.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import vm from 'node:vm';

const web = new URL('../web/', import.meta.url);
const read = f => readFileSync(new URL(f, web), 'utf8');

// One tab: `load()` opens the page in it, as a reload does; its session storage and its clock carry on.
function tab({ storage = true, lang = 'en' } = {}) {
  const kept = new Map(), t = { now: 1e12, reloads: 0, told: [] };
  const sessionStorage = {
    getItem: k => { if (!storage) throw new Error('blocked'); return kept.get(k) ?? null; },
    setItem: (k, v) => { if (!storage) throw new Error('blocked'); kept.set(k, v); },
  };
  t.load = () => {
    const page = { drawn: false, notes: [], timers: new Map(), on: {}, worker: {} };
    const listen = to => (name, fn) => { (to[name] ??= []).push(fn); };
    const context = {
      sessionStorage, JSON, Math,
      Date: { now: () => t.now },
      document: {
        readyState: 'loading', documentElement: { lang },
        getElementById: id => (id === 'app' ? { firstElementChild: page.drawn ? {} : null } : null),
        createElement: () => ({ style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { page.notes.splice(page.notes.indexOf(this), 1); } }),
        body: { append: el => page.notes.push(el) },
      },
      navigator: { serviceWorker: { controller: { postMessage: m => t.told.push(m) }, addEventListener: listen(page.worker) } },
      location: { reload: () => { t.reloads++; } },
      addEventListener: listen(page.on),
      setInterval: (fn, ms) => { page.timers.set(fn, { ms, at: t.now + ms }); return fn; },
      clearInterval: id => page.timers.delete(id),
    };
    context.window = context;
    vm.runInNewContext(read('restart.js'), context);
    const own = vm.runInContext('window', context);  // (what the script itself sees as the window)
    page.fire = (name, e = { target: own }) => { for (const fn of page.on[name] ?? []) fn(e); };
    page.takeover = () => { for (const fn of page.worker.controllerchange ?? []) fn(); };
    // Time goes by: how long until the page is loaded again, or null if it isn't within `ms`.
    page.after = ms => {
      const from = t.now, was = t.reloads;
      while (t.now < from + ms) {
        t.now += 100;
        for (const [fn, timer] of [...page.timers]) if (t.now >= timer.at) { timer.at += timer.ms; fn(); }
        if (t.reloads > was) return t.now - from;
      }
      return null;
    };
    return page;
  };
  return t;
}
const MINUTE = 60000;

test('an app that has started is left alone, whatever goes wrong afterwards', () => {
  const t = tab(), page = t.load();
  page.drawn = true;
  page.fire('load');
  page.fire('error');
  page.fire('unhandledrejection');
  page.takeover();
  assert.equal(page.after(60 * MINUTE), null);
  assert.deepEqual([page.notes.length, page.timers.size], [0, 0]);
});

test('an error with nothing drawn: it says Loading, asks the server first and loads again, waiting longer each time', () => {
  const t = tab(), waits = [];
  for (let i = 0; i < 9; i++) {
    const page = t.load();
    page.fire('error');
    page.fire('load');
    waits.push(page.after(10 * MINUTE) / 1000);
    assert.deepEqual([page.notes.length, page.notes[0].textContent, page.notes[0].attrs.role], [1, 'Loading…', 'status']);
  }
  assert.deepEqual(waits, [5, 10, 20, 40, 80, 160, 300, 300, 300]);
  assert.deepEqual([t.told.length, t.told[0].fresh], [9, true]);
  t.now += 11 * MINUTE;  // it had started in between
  const later = t.load();
  later.fire('error');
  later.fire('load');
  assert.equal(later.after(MINUTE), 5000);
});

test('the new version’s worker taking over loads a page that failed at once, and no other', () => {
  const t = tab(), page = t.load();
  page.takeover();
  assert.equal(t.reloads, 0, 'still on its way');
  page.fire('error');
  page.fire('load');
  assert.equal(page.after(1000), null);
  page.takeover();
  assert.equal(t.reloads, 1);
});

test('a script that can’t be fetched and a promise that fails count, a picture doesn’t: that page is only slow', () => {
  for (const [name, e, seconds] of [['error', { target: { tagName: 'SCRIPT' } }, 5], ['unhandledrejection', {}, 5], ['error', { target: { tagName: 'IMG' } }, 20], ['error', { target: { tagName: 'LINK' } }, 20]]) {
    const page = tab().load();
    page.fire(name, e);
    page.fire('load');
    assert.equal(page.after(MINUTE), seconds * 1000, `${name} ${e.target?.tagName ?? ''}`);
    assert.equal(page.notes.length, seconds === 5 ? 1 : 0);
  }
});

test('nothing happens while files are still coming, and an app that starts late takes the word away', () => {
  const t = tab(), page = t.load();
  page.fire('error', { target: { tagName: 'SCRIPT' } });
  assert.equal(page.after(5 * MINUTE), null, 'before the page has loaded');
  page.fire('load');
  assert.equal(page.after(3000), null);
  assert.equal(page.notes.length, 1);
  page.drawn = true;
  assert.equal(page.after(5 * MINUTE), null);
  assert.deepEqual([page.notes.length, page.timers.size], [0, 0]);
});

test('where nothing can be kept, it is every five minutes', () => {
  const t = tab({ storage: false });
  for (let i = 0; i < 2; i++) {
    const page = t.load();
    page.fire('error');
    page.fire('load');
    assert.equal(page.after(10 * MINUTE), 5 * MINUTE);
  }
});

test('it says Loading in the words the app has for it', async () => {
  for (const lang of ['de', 'it', 'nl', 'ja']) {
    const page = tab({ lang }).load();
    page.fire('error');
    page.fire('load');
    page.after(1000);
    assert.equal(page.notes[0].textContent, read(`locales/${lang}.js`).match(/['"]Loading…['"]: ['"]([^'"]+)['"]/)[1], lang);
  }
});

test('only the app’s own page has it, and doesn’t wait for it', () => {
  const having = readdirSync(web).filter(f => f.endsWith('.html') && read(f).includes('restart.js'));
  assert.deepEqual(having, ['index.html']);
  assert.match(read('index.html'), /<script src="restart\.js" async><\/script>/);
});
