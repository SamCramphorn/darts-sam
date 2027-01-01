// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Zombie Siege stage itself (web/arcade/zombies-stage.js) on a page of stand-ins: what it does while its files are still
// coming, as a siege ends, and where it puts the numbers. How it all fits on a screen is in e2e/siege.e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The 3D view is started by the test (start3d). Asked for as "?silent", the stage does not get its sounds.
register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec.startsWith('./zombies-3d.js')) return { url: 'data:text/javascript,export const createZombies3D = at => globalThis.start3d(at);', shortCircuit: true };
  if (spec === './sfx.js' && ctx.parentURL.endsWith('?silent')) throw new Error('404');
  return next(spec, ctx);
}`));

const part = () => {
  const parts = new Map(), classes = new Set(), on = {};
  return {
    on, classes, dataset: {}, style: { setProperty() {} }, offsetHeight: 0,
    classList: {
      add: (...c) => { for (const x of c) classes.add(x); }, remove: (...c) => { for (const x of c) classes.delete(x); },
      toggle: (c, want = !classes.has(c)) => { if (want) classes.add(c); else classes.delete(c); }, contains: c => classes.has(c),
    },
    querySelector: sel => parts.get(sel) ?? parts.set(sel, Object.assign(part(), { hidden: sel === '.zs-overlay' })).get(sel),
    addEventListener(type, fn) { (on[type] ??= []).push(fn); }, setAttribute() {}, appendChild() {}, remove() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }), getContext: () => null,
  };
};
globalThis.window = globalThis;
globalThis.document = { createElement: part };
globalThis.matchMedia = () => ({ matches: true });
globalThis.ResizeObserver = class { observe() {} disconnect() {} };
globalThis.cancelAnimationFrame = () => {};

const { createZombiesStage, spreadTags } = await import('../web/arcade/zombies-stage.js');
const { compute, newMatch } = await import('../web/engine.js');
const siege = (...log) => compute({ ...newMatch('zombies', ['Ann'], { pace: 'realtime', seed: 7 }), log });
const playing = siege(), fallen = siege(...Array.from({ length: 60 }, () => ({ t: 'tick', dt: 20 })));
const soon = async (fn, what) => {
  for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 5)); }
  assert.fail(`waited for ${what}`);
};

test('siege: with no room above the streak\'s pill, a number goes below it, and no two lie across each other', () => {
  const pill = { x: 300, y: 128, w: 110, h: 28 }, room = { wide: 360, top: 100, pill };
  const tag = (x, y, zIndex) => ({ x, y, zIndex, scale: 1, entry: { w: 36, h: 23, el: part() } });
  // At the far end, on a small phone: one behind the pill, one beside it, two in neighbouring lanes with the bar right over them
  const tags = [tag(300, 118, 12), tag(262, 124, 14), tag(120, 104, 10), tag(128, 106, 11)];
  spreadTags(tags, room);
  const boxes = [{ ...pill, name: 'the pill' }, ...tags.map(({ x, y }, i) => ({ x, y, w: 36, h: 23, name: `number ${i}` }))];
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || a.y <= b.y - b.h || b.y <= a.y - a.h, `${b.name} lies across ${a.name}: ${JSON.stringify([a, b])}`);
  }
  for (const { y } of tags) assert.ok(y - 23 >= room.top, `a number is under the bar: ${y}`);
  // With room, nothing has changed: each stays over its head
  const free = [tag(80, 200, 20), tag(180, 200, 20)];
  spreadTags(free, room);
  assert.deepEqual(free.map(({ x, y }) => [x, y]), [[80, 200], [180, 200]]);
});

test('siege: the end card takes no tap for its first 600 ms, however often it is drawn again, and then it does', t => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  globalThis.start3d = () => new Promise(() => {});
  const stage = createZombiesStage({ siegeModels: true }), page = part();
  stage.mount(page);
  const card = page.querySelector('.zs-overlay');
  const answers = () => {
    let stopped = false;
    for (const fn of card.on.click ?? []) fn({ stopPropagation() { stopped = true; } });
    return !stopped;
  };
  try {
    assert.equal(playing.winner, null);
    assert.notEqual(fallen.winner, null);
    stage.update(playing, {});
    assert.equal(card.hidden, true);
    now = 5000;
    stage.update(fallen, {});
    assert.equal(card.hidden, false);
    now = 5080;
    assert.equal(answers(), false, 'the tap that was meant for Miss');
    now = 5500;
    stage.update(fallen, {});
    assert.equal(answers(), false, 'drawn again, it still waits');
    now = 5610;
    assert.equal(answers(), true, 'and no longer than it would have');
    stage.update(playing, {});  // (taken back, and lost again)
    now = 9000;
    stage.update(fallen, {});
    assert.equal(answers(), false, 'a card that comes up later waits too');
  } finally { stage.unmount(); }
});

test('siege: the 3D street switched off and on again while it loads is one street, and leaving ends it', async () => {
  const asked = [], made = [];
  globalThis.start3d = () => new Promise((come, fail) => asked.push({ fail, come() {
    const view = { gone: false, whenReady: Promise.resolve(), syncState() {}, setCameraActive() {}, reframe() {}, destroy() { this.gone = true; } };
    made.push(view);
    come(view);
  } }));
  for (const siegeModels of [true, false]) {
    asked.length = made.length = 0;
    const stage = createZombiesStage({ siegeModels }), page = part(), button = page.querySelector('.gfx-btn');
    const press = () => button.on.click[0]();
    stage.mount(page);
    await soon(() => asked.length === 1, 'the first start');
    for (const n of [2, 3]) {
      press();
      press();
      await soon(() => asked.length === n, 'the next one');
    }
    asked[2].come();
    asked[0].come();
    asked[1].fail(new Error('404'));  // (one that is no longer wanted must not turn the street off, either)
    await soon(() => made.length === 2 && page.querySelector('.zs-arena').classes.has('has-3d'), 'the street');
    await new Promise(r => setTimeout(r, 5));
    assert.deepEqual(made.map(v => v.gone), [false, true], 'the first is still being drawn');
    assert.equal(button.textContent, '3D Ultra');
    stage.unmount();
    assert.deepEqual(made.map(v => v.gone), [true, true], 'after leaving');
  }
});

test('siege: without its sounds the stage plays on in silence', async () => {
  globalThis.start3d = () => new Promise(() => {});
  const silent = await import('../web/arcade/zombies-stage.js?silent'), stage = silent.createZombiesStage(), page = part();
  stage.mount(page);
  stage.update(playing, { sfxEnabled: true, getAudioCtx: () => null, rt: { running: true, active: true } });
  assert.match(page.querySelector('.zs-wave-txt').textContent, /1/);
  stage.unmount();
});
