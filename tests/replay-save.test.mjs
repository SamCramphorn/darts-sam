// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { replaySaveControls } from '../web/replay.js';

const clip = new File(['video bytes'], 'dartssam-180.mp4', { type: 'video/mp4' });

function controls(t, picker, nav = {}) {
  const nodes = {}, el = s => nodes[s] ??= { classList: { toggle() {} } };
  const downloads = [], timers = [], revoked = [];
  const document = { createElement: () => ({ click() {
    assert.equal(this.target, '_blank');
    assert.equal(this.rel, 'noopener');
    downloads.push([this.href, this.download]);
  } }) };
  t.mock.method(URL, 'createObjectURL', blob => {
    assert.equal(blob.type, 'application/octet-stream');
    assert.equal(blob.size, clip.size);
    return 'blob:video';
  });
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  t.mock.method(globalThis, 'setTimeout', fn => timers.push(fn));
  for (const [key, value] of Object.entries({ document, navigator: nav, showSaveFilePicker: picker })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  const controller = new AbortController();
  replaySaveControls(el, clip, controller.signal);
  return { el, downloads, controller, timers, revoked };
}

test('Save as prompts for an MP4 and closes the file after writing the video', async t => {
  let options, closed = false;
  const parts = [];
  const { el } = controls(t, async opts => {
    options = opts;
    return { createWritable: () => new WritableStream({
      write: chunk => parts.push(chunk), close: () => { closed = true; },
    }) };
  });
  assert.equal(el('.save-as').hidden, false);
  await el('.save-as').onclick();
  assert.equal(options.id, 'dartssam-replays');
  assert.equal(options.suggestedName, clip.name);
  assert.deepEqual(options.types[0].accept, { 'video/mp4': ['.mp4'] });
  assert.equal(await new Blob(parts).text(), 'video bytes');
  assert.ok(closed);
  assert.equal(el('p').textContent, 'Video saved.');
});

test('cancelling never downloads a second copy and write failures leave Save video available', async t => {
  let cancelled = true;
  const { el, downloads } = controls(t, async () => {
    if (cancelled) throw new DOMException('Cancelled', 'AbortError');
    return { createWritable: () => new WritableStream({ write() { throw new Error('Disk full'); } }) };
  });
  await el('.save-as').onclick();
  assert.equal(el('p').textContent, '');
  assert.equal(el('.save-as').disabled, false);
  cancelled = false;
  await el('.save-as').onclick();
  assert.match(el('p').textContent, /Try Save video/);
  assert.deepEqual(downloads, []);
  el('.save').onclick();
  assert.deepEqual(downloads, [['blob:video', clip.name]]);
});

test('a phone without a picker can choose a share destination for the selected file', async t => {
  let shared;
  const { el } = controls(t, undefined, {
    canShare: ({ files }) => files[0] === clip,
    share: async data => { shared = data; },
  });
  assert.ok(el('.save-as').hidden);
  assert.equal(el('.share').hidden, false);
  assert.match(el('p').textContent, /choose a folder/);
  await el('.share').onclick();
  assert.equal(shared.files[0], clip);
});

test('download gives the filename, keeps the game tab and survives closing the replay immediately', t => {
  const { el, downloads, controller, timers, revoked } = controls(t);
  assert.ok(el('.share').hidden && el('.save-as').hidden);
  assert.match(el('p').textContent, /download settings/);
  el('.save').onclick();
  assert.deepEqual(downloads, [['blob:video', clip.name]]);
  assert.match(el('p').textContent, /Download requested/);
  assert.ok(el('p').textContent.includes(clip.name));
  assert.equal(el('.save').textContent, 'Download again');
  controller.abort();
  assert.deepEqual(revoked, []);
  timers[0]();
  assert.deepEqual(revoked, ['blob:video']);
});
