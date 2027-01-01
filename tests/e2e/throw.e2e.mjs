// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw analyser, all the way through: set-up, live, a video, saving and looking back. The camera is a drawn
// picture and the engine that finds the body a stand-in that answers with a made-up arm whose angles are known
// (its files are big and not in git), so what is tried here is everything around the engine, not how well it sees.
import assert from 'node:assert/strict';
import { after as finish, afterEach, before, describe, test } from 'node:test';
import { after, open, until } from './lib.mjs';

// Runs in the page before the app. window.__pose: what the made-up player is doing ('hang', 'aim', 'reach', 'throw' or 'away');
// __slow: ms the engine takes for a picture; __from: when they began, in the engine's time; __left: with the left hand, seen from the other side.
const standIn = `(() => {
  const RAD = Math.PI / 180, W = 600, H = 660;
  const KEYS = [[0, 12, 112], [400, 12, 112], [800, 20, 148], [1000, 26, 85, k => k * k], [1160, 30, 36, k => 1 - (1 - k) ** 2], [1500, 30, 36], [2100, 12, 112], [2600, 12, 112]];
  const thrown = t => { t = ((t % 2600) + 2600) % 2600; const i = Math.max(1, KEYS.findIndex(k => k[0] >= t)), a = KEYS[i - 1], b = KEYS[i], k = (b[3] ?? (x => x))((t - a[0]) / (b[0] - a[0])); return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]; };
  Object.assign(window, { __pose: 'throw', __from: 0, __left: false });
  const marks = t => {
    if (__pose === 'away') return null;
    const past = t - __from, [u, f] = { hang: [-88, -86], aim: [12, 112], reach: [4, 2] }[__pose] ?? (past < 7800 ? thrown(past) : [12, 112]);
    const way = __left ? -1 : 1, near = __left ? 0 : 1, out = Array.from({ length: 33 }, () => [.5, .5, 0]);
    const put = (i, x, y) => { out[i] = [(300 + way * x) / W, (300 - y) / H, .95]; };
    const ex = 80 * Math.cos(u * RAD), ey = 80 * Math.sin(u * RAD), wx = ex + 70 * Math.cos(f * RAD), wy = ey + 70 * Math.sin(f * RAD);
    put(0, 30, 60); put(7, 5, 62); put(8, 5, 62);
    put(11 + near, 0, 0); put(13 + near, ex, ey); put(15 + near, wx, wy); put(19 + near, wx + 20 * Math.cos(f * RAD), wy + 20 * Math.sin(f * RAD)); put(23 + near, 0, -130);
    put(12 - near, -20, 0); put(14 - near, -40, -75); put(16 - near, -23, -140); put(24 - near, -10, -130);
    put(27, -40, -300); put(28, 25, -300);
    return out;
  };
  const Real = window.Worker;
  window.Worker = class { constructor(url, o) {
    if (!String(url).includes('pose-worker')) return new Real(url, o);
    this.postMessage = m => setTimeout(() => { m.image?.close(); this.onmessage?.({ data: { id: m.id, ok: true, marks: m.t === 'detect' ? marks(m.at) : undefined } }); }, window.__slow ?? 5);
    this.terminate = () => {};
  } };
  window.__film = () => {
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = c.getContext('2d');
    let n = 0;
    setInterval(() => { g.fillStyle = '#345'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; g.fillRect(n++ % W, 300, 20, 20); }, 25);
    return c.captureStream(40);
  };
  window.__tracks = [];
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { const s = __film(); __tracks.push(...s.getTracks()); return s; };
})();`;

const DB = 'dartssam-throws', kept = page => page.ev(async db => (await indexedDB.databases()).some(d => d.name === db), DB);
const records = page => page.ev(async name => {
  const db = await new Promise(r => { const o = indexedDB.open(name); o.onsuccess = () => r(o.result); });
  const all = store => new Promise(r => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => r(q.result); });
  const [visits, setups] = [await all('visits'), await all('setups')];
  db.close();
  return { visits: visits.map(v => ({ player: v.player, hand: v.hand, star: v.star, darts: v.throws.length, keys: Object.keys(v).sort(), base: !!v.base })), setups: setups.map(s => [s.player, s.hand]) };
}, DB);
const cell = (page, row, n) => page.ev((words, i) => { const tr = [...document.querySelectorAll('.ta-table tr')].find(r => r.cells[0]?.textContent === words); return tr?.cells[i]?.textContent; }, row, n);
const degreesIn = text => +(/-?\d+/.exec(text ?? '')?.[0] ?? NaN);
const near = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got}, not ${want} ±${by}`);

// Film or pictures in anything this browser keeps: its databases, caches, stores and private files. Files of the app's own are no matter.
const film = page => page.ev(async () => {
  const out = [], picture = /^data:(image|video)|[A-Za-z0-9+/]{2000,}/;
  const look = (v, where, seen = new Set()) => {
    if (typeof v === 'string') { if (picture.test(v)) out.push(`${where}: a picture as text`); return; }
    if (!v || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    if (v instanceof Blob || v instanceof ArrayBuffer || ArrayBuffer.isView(v) || v instanceof ImageData || v instanceof ImageBitmap) { out.push(`${where}: ${v.constructor.name} ${v.type ?? ''} ${v.size ?? v.byteLength ?? ''}`); return; }
    for (const [k, x] of Object.entries(v)) look(x, `${where}.${k}`, seen);
  };
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((yes, no) => { const o = indexedDB.open(name); o.onsuccess = () => yes(o.result); o.onerror = () => no(o.error); });
    for (const store of db.objectStoreNames) look(await new Promise(yes => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => yes(q.result); }), `${name}/${store}`);
    db.close();
  }
  for (const [name, store] of [['localStorage', localStorage], ['sessionStorage', sessionStorage]]) for (const k of Object.keys(store)) look(store.getItem(k), `${name}/${k}`);
  for (const name of await caches.keys()) for (const req of await (await caches.open(name)).keys()) {
    const res = await (await caches.open(name)).match(req), type = res.headers.get('content-type') ?? '', here = new URL(req.url);
    if (/^video|octet-stream/.test(type) && !here.pathname.startsWith('/vision/') || /^image/.test(type) && !/^\/(icon|shots\/|flags\/|audio\/)/.test(here.pathname) || here.protocol === 'blob:') out.push(`${name}: ${req.url} ${type}`);
  }
  for await (const [name] of await navigator.storage.getDirectory()) out.push(`private file ${name}`);
  return out;
});

describe('the throw analyser', () => {
  let e2e;
  before(async () => { e2e = await open({ players: ['Ann', 'Bob'] }); }, { timeout: 120000 });
  finish(() => e2e?.close());
  afterEach(t => after(e2e, t));

  // A page with the stand-ins, and every request it makes from now on.
  async function start({ url = '/?throw=1#/throw', size, films = false } = {}) {
    const page = await e2e.page('/?throw=1', { size }), asked = [];
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: standIn });
    e2e.browser.listen(page.session, (method, p) => {
      if (method === 'Runtime.exceptionThrown') page.errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
      if (method === 'Network.requestWillBeSent') asked.push({ method: p.request.method, url: p.request.url, body: p.request.postData ?? '' });
      if (method === 'Network.webSocketFrameSent') asked.push({ method: 'WS', url: '', body: p.response.payloadData });
    });
    await page.goto(url);
    if (films) await page.ev(async () => {  // a video of eight seconds, as a phone would give
      const r = new MediaRecorder(__film(), { mimeType: 'video/webm;codecs=vp8' }), parts = [];
      r.ondataavailable = e => parts.push(e.data);
      r.start();
      await new Promise(done => setTimeout(done, 8200));
      await new Promise(done => { r.onstop = done; r.stop(); });
      window.__file = new File(parts, 'throw.webm', { type: 'video/webm' });
    });
    return { page, asked };
  }
  const openFile = async page => {
    await page.wait('[data-ta="file"]');
    await page.ev(() => { const input = document.querySelector('.ta-file'), d = new DataTransfer(); d.items.add(window.__file); input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.wait('.ta-controls', 60000);
    await page.wait('.ta-darts button');
  };

  test('is nowhere while its flag is off', async () => {
    const page = await e2e.page('/#/throw');
    assert.equal(await page.has('.throw-wrap'), false);
    assert.equal(await page.has('[data-nav="throw"]'), false, 'and no tab leads to it');
    assert.equal(await page.ev(() => performance.getEntriesByType('resource').some(r => /screens\/throw\.js|throw\/\w+\.js|vision\/pose/.test(r.name))), false, 'and nothing of it is fetched');
    assert.equal(await kept(page), false, 'nor a database made for it');
  });

  for (const [where, size, tab, name] of [['at the side on a computer', [1280, 860], '.side-item', 'Throw analyser'], ['along the bottom of a phone', [360, 740], '.nav.foot button', 'Throw']]) {
    test(`is a tab of its own ${where}, and not one of the Modes`, async () => {
      const page = await e2e.page('/?throw=1', { size });
      await page.go(`${tab}[data-nav="throw"]`, '.throw-wrap');
      assert.equal(await page.ev(() => location.hash), '#/throw');
      assert.equal(await page.text(`${tab}[aria-current="page"]`), name, 'the tab you are on');
      await page.go(`${tab}[data-nav="home"]`, '.home-body');
      await page.go('[data-hometab="modes"]', '.modes-panel');
      assert.match(await page.text('.modes-panel'), /Tournament/);
      assert.doesNotMatch(await page.text('.modes-panel'), /throw analyser/i);
    });
  }

  test('a video: three darts, their angles, picture by picture, saved, compared and deleted', async () => {
    const { page, asked } = await start({ films: true });
    await openFile(page);
    assert.equal(await page.ev(() => document.querySelectorAll('[data-ta="dart"]').length), 3);
    for (const n of [1, 2, 3]) {
      near(degreesIn(await cell(page, 'Elbow drawn back', n)), 52, 5, `dart ${n} drawn back`);
      near(degreesIn(await cell(page, 'Elbow, follow-through', n)), 174, 4, `dart ${n} follow-through`);
    }
    const at = () => page.ev(() => +document.querySelector('.ta-time').value), was = await at();
    await page.click('[data-ta="step"][data-v="1"]');
    await until(async () => await at() === was + 1, 'the next picture');
    // Play pressed before the video has got to the next picture: the figures and the slider go along with it all the same
    await page.ev(() => { for (const b of ['[data-ta="step"][data-v="1"]', '[data-ta="play"]']) document.querySelector(b).click(); });
    await until(async () => await at() > was + 4, 'it to play');
    await page.click('[data-ta="play"]');
    assert.match(await page.text('.ta-now-tiles'), /\d+° Elbow \d+° Shoulder/);

    assert.equal(await kept(page), false, 'nothing is kept before Save');
    await page.click('[data-ta="save"]');
    await page.waitText('.ta-note', /Saved on this device/);
    const { visits, setups } = await records(page);
    assert.deepEqual([visits.length, visits[0].darts, setups.length], [1, 3, 0], 'one visit');
    assert.ok(await page.ev(() => localStorage.getItem('throw')), 'a sign of it for browsers that cannot list their databases');
    assert.deepEqual(visits[0].keys, ['at', 'base', 'fps', 'hand', 'id', 'player', 'size', 'slow', 'star', 'throws'], 'numbers, and nothing else');
    assert.deepEqual(await film(page), []);

    await page.click('[data-ta="save"]');
    await until(async () => (await records(page)).visits.length === 2, 'the second to be saved');

    await page.click('.side-item[data-nav="hub"]');
    await until(async () => !await page.has('.throw-wrap'), 'the screen to be left');
    await page.goto('/?throw=1#/throw');
    await page.click('[data-ta="saved"]');
    near(degreesIn(await page.ev(() => document.querySelector('.ta-table td').textContent)), 52, 5, 'the average drawn back');
    await page.click('.ta-kept:last-of-type [data-ta="open"], .ta-kept [data-ta="open"]');
    await page.wait('.ta-darts button');
    await page.click('[data-ta="star"][data-v="1"]');
    await until(async () => (await records(page)).visits.some(v => v.star === 1), 'the second dart to be the one compared with');
    await page.click('[data-ta="saved"]');
    await until(async () => { await page.ev(() => [...document.querySelectorAll('.ta-kept [data-ta="open"]')].at(-1)?.click()); return page.has('.ta-darts button'); }, 'the first visit to open');
    assert.ok(await page.ev(() => [...document.querySelectorAll('.ta-angle-graph svg text')].some(x => x.textContent === 'S')), 'the one compared with is in the graph');
    const from = await at();
    await page.click('[data-ta="play"]');
    await until(async () => await at() > from + 3, 'a visit without a video to play too');
    await page.click('[data-ta="saved"]');
    for (let i = 0; i < 2; i++) await page.click('[data-ta="mine"]');
    await until(async () => (await records(page)).visits.length === 0, 'all of it to be deleted');
    onlyOwn(asked);
  });

  for (const side of ['right', 'left']) test(`the set-up and the camera, ${side} hand`, async () => {
    const { page, asked } = await start();
    await page.click(`[data-ta="hand"][data-v="${side}"]`);
    await page.ev(left => { Object.assign(window, { __left: left, __pose: 'away' }); }, side === 'left');
    await page.click('[data-ta="live"]');
    await page.wait('.ta-place');
    assert.equal(await page.ev(() => __tracks.length), 0, 'where the phone goes is shown before the camera is on');
    await page.click('[data-ta="ready"]');
    await page.waitText('.ta-guide .warn', /Nobody is in the picture/);
    await page.ev(left => { Object.assign(window, { __left: !left, __pose: 'hang' }); }, side === 'left');
    await page.ev(() => { __pose = 'hang'; });
    for (const [pose, words] of [['hang', /arm hang/], ['aim', /Aim at the board/], ['reach', /Stretch your arm/]]) {
      if (pose === 'hang') await page.ev(left => { window.__left = left; }, side === 'left');
      await page.waitText('.ta-guide b', words, 8000);
      await page.ev(p => { window.__pose = p; }, pose);
    }
    await page.waitText('.ta-note', /Set-up done. Your aim: elbow 8\d°/, 8000);
    assert.deepEqual((await records(page)).setups.map(s => s[1]), [side]);
    await page.ev(() => { Object.assign(window, { __from: performance.now(), __pose: 'throw' }); });
    await until(() => page.ev(() => document.querySelectorAll('.ta-table thead .ta-dart').length === 3), 'three darts to be found live', 15000);
    for (const n of [1, 2, 3]) near(degreesIn(await cell(page, 'Elbow, follow-through', n)), 174, 6, `dart ${n} follow-through, live`);
    assert.doesNotMatch(await page.text('.ta-note'), /moved/);
    await page.click('[data-ta="undo"]');
    await until(() => page.ev(() => document.querySelectorAll('.ta-table thead .ta-dart').length === 2), 'the last to be taken away');
    // filmed for the replay: in memory, and gone with the screen
    await page.click('[data-ta="record"]');
    await page.waitText('.ta-side', /Recording into this device’s memory/);
    await new Promise(r => setTimeout(r, 5000));
    await page.ev(() => { window.__from = 0; });
    await page.click('[data-ta="record"]');
    await page.wait('.ta-darts button', 60000);
    const held = await page.ev(() => document.querySelector('.ta-stage video').src), there = () => page.ev(src => fetch(src).then(r => r.ok, () => false), held);
    assert.match(held, /^blob:/);
    assert.equal(await there(), true, 'the film is in memory for the replay');
    assert.deepEqual(await film(page), [], 'after filming');
    await page.click('[data-ta="save"]');
    await page.waitText('.ta-note', /Saved on this device/);
    assert.deepEqual(await film(page), [], 'after saving');
    await page.ev(() => { window.__video = document.querySelector('.ta-stage video'); });
    await page.click(':is(.side-item, .nav.foot button)[data-nav="players"]');
    await until(async () => !await page.has('.throw-wrap'), 'the screen to be left');
    assert.deepEqual([await there(), await page.ev(() => [__video.currentSrc && __video.readyState > 0, __video.srcObject])], [false, [false, null]], 'the film is gone once the screen is left');
    assert.deepEqual(await film(page), [], 'after leaving');
    await until(() => page.ev(() => __tracks.length > 0 && __tracks.every(x => x.readyState === 'ended')), 'the camera to stop');
    await page.goto('/?throw=1#/throw');
    assert.deepEqual(await film(page), [], 'after opening it again');
    await page.click('[data-ta="saved"]');
    for (let i = 0; i < 2; i++) await page.click('[data-ta="mine"]');
    await until(async () => { const { visits, setups } = await records(page); return !visits.length && !setups.length; }, 'the throws and the set-up to be deleted');
    onlyOwn(asked);
  });

  test('the film goes when the page is closed or left for another', async () => {
    const { page } = await start({ films: true });
    await openFile(page);
    const held = await page.ev(() => { const { src } = document.querySelector('.ta-stage video'); dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); return src; });
    assert.equal(await page.ev(src => fetch(src).then(r => r.ok, () => false), held), false);
    assert.equal(await page.has('.ta-stage'), false);
  });

  // Neither had to write anything else on the device before keeping film: a player who changed no hand, player or camera left only the database.
  for (const [version, stores] of [['the very first version', ['throws']], ['the version after it', ['setups', 'visits']]]) test(`film kept by ${version} is taken out as the app starts`, async () => {
    const { page } = await start({ url: '/' });
    await page.ev(async stores => {
      const db = await new Promise(yes => { const o = indexedDB.open('dartssam-throws', 1); o.onupgradeneeded = () => { for (const s of stores) o.result.createObjectStore(s, s === 'setups' ? { keyPath: ['player', 'hand'] } : { keyPath: 'id', autoIncrement: true }); }; o.onsuccess = () => yes(o.result); });
      const last = stores.at(-1), tx = db.transaction(last, 'readwrite'), film = new Blob([new Uint8Array(5000)], { type: 'video/webm' });
      if (last === 'throws') tx.objectStore(last).add({ at: 1, hand: 'right', blob: film, fps: 30, seconds: 5, series: [], releases: [] });
      else for (const video of [film, null]) tx.objectStore(last).add({ at: 1, player: 1, hand: 'right', throws: [{ hand: 'right', track: [] }], star: null, video });
      await new Promise(yes => { tx.oncomplete = yes; });
      db.close();
      localStorage.removeItem('throw');
    }, stores);
    assert.equal((await film(page)).length, 1, 'the search does find a film where there is one');
    await page.goto('/');  // not even to the analyser
    await until(async () => (await film(page)).length === 0, 'the film to be gone');
    const { visits, setups } = await records(page);
    assert.deepEqual(visits.map(v => [v.darts, v.keys.includes('video')]), stores.length > 1 ? [[1, false], [1, false]] : [], 'the angles stay where they say whose they are');
    assert.deepEqual(setups, []);
    assert.deepEqual(await page.ev(async () => { const db = await new Promise(yes => { const o = indexedDB.open('dartssam-throws'); o.onsuccess = () => yes(o.result); }), names = [...db.objectStoreNames]; db.close(); return names; }), ['setups', 'visits']);
  });

  test('on a device too slow to follow a throw it says so, and shows the angles of an arm held still', async () => {
    const { page } = await start();
    await page.ev(() => { Object.assign(window, { __slow: 220, __pose: 'aim' }); });
    await page.click('[data-ta="live"]');
    await page.click('[data-ta="skip"]');
    await page.waitText('.ta-rate', /^[345] pictures a second$/, 15000);
    await page.waitText('.ta-slow', /too slow to follow a throw live. Hold still to see your angles/);
    await until(async () => Math.abs(degreesIn(await page.text('[data-now="elbow"]')) - 80) <= 3, 'the angle in the aim');
    await page.ev(() => { Object.assign(window, { __pose: 'throw', __from: performance.now() - 500 }); });
    await until(async () => await page.text('[data-now="elbow"]') === '–', 'no angle while it moves');
    await page.ev(() => { window.__slow = 5; });
    await page.waitText('.ta-rate', /^\d\d pictures a second$/);
    await until(async () => !await page.has('.ta-slow'), 'that to go again');
  });

  test('a player who is given a new number keeps their throws, and one who is removed does not', async () => {
    const { page } = await start({ url: '/' });
    const id = await page.ev(async () => {
      const { players, throwsKept } = await import('/app.js'), saved = await import('/throw/saved.js'), { id } = players[0];
      await saved.save({ at: 1, player: -5, hand: 'right', throws: [] });
      await saved.keepSetup(-5, 'right', { size: [1, 1] });
      await throwsKept(m => m.renumber([[-5, id]]));
      return id;
    });
    const { visits, setups } = await records(page);
    assert.deepEqual([visits.map(v => v.player), setups], [[id], [[id, 'right']]]);
    await page.ev(async id => { const { removePlayer } = await import('/screens/playerspanel.js'); removePlayer(id); removePlayer(id); }, id);
    await until(async () => { const r = await records(page); return !r.visits.length && !r.setups.length; }, 'their throws and set-up to go with them');
  });

  test("saved throws belong to an account: the next one to sign in here doesn't see them, and they are there again for the first", async () => {
    const { page } = await start({ url: '/' });
    const got = await page.ev(async () => {
      const { store } = await import('/app.js'), saved = await import('/throw/saved.js'), was = store.get('owner', null), out = {};
      const as = owner => store.set('owner', owner), kept = async id => [(await saved.visitsOf(id)).map(v => v.at), !!await saved.setupOf(id, 'right')];
      const keep = async (id, at) => { await saved.save({ at, player: id, hand: 'right', throws: [] }); await saved.keepSetup(id, 'right', { size: [at, at] }); };
      as('first'); await keep(1, 10);  // (every account has a player 1)
      as('second'); out.next = await kept(1); await keep(1, 20); out.own = await kept(1);
      await saved.removeAll();  // "everybody's" is everybody's in this account
      out.gone = await kept(1);
      as('first'); out.back = await kept(1);
      as(null); out.guest = await kept(1); await keep(-3, 30);
      as('second'); await saved.renumber([[-3, 7]]); out.signedIn = await kept(7);  // a guest who signs in takes theirs along
      as(null); out.left = await kept(-3);
      as('first'); out.untouched = await kept(1);
      as(null); await saved.removeAll(null, 'first');  // that account is deleted (screens/accountpanel.js)
      as('first'); out.deleted = await kept(1);
      as('second'); out.others = await kept(7); await saved.removeAll();
      as(was);
      return out;
    });
    const none = [[], false];
    assert.deepEqual(got, { next: none, own: [[20], true], gone: none, back: [[10], true], guest: none, signedIn: [[30], true], left: none, untouched: [[10], true], deleted: none, others: [[30], true] });
  });

  test('looks right on a small phone in every theme', async () => {
    const { page } = await start({ films: true, size: [360, 640] });
    await openFile(page);
    for (const theme of await page.ev(async () => (await import('/app.js')).THEMES.map(x => x.id))) {
      await page.ev(async id => { const { settings, applyTheme } = await import('/app.js'); settings.theme = id; applyTheme(); }, theme);
      await new Promise(r => setTimeout(r, 300));
      const wide = await page.ev(() => [...document.querySelectorAll('.throw-wrap *')].filter(b => b.getClientRects().length && !b.closest('svg, .ta-stage')).filter(b => { const r = b.getBoundingClientRect(); return r.left < -1 || r.right > innerWidth + 1; }).map(b => `${b.tagName} ${b.textContent.trim().slice(0, 30)}`));
      assert.deepEqual(wide, [], `${theme}: wider than the screen`);
    }
    // on its side, as the set-up asks for: the picture and what goes with it beside each other
    await page.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true });
    const [stage, side, darts] = await page.ev(() => { document.querySelector('.throw-wrap').scrollTo(0, 0); return ['.ta-stage', '.ta-side', '.ta-darts'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }); });
    assert.ok(stage.right <= side.left && side.right <= 845, 'side by side');
    assert.ok(stage.bottom <= darts.top + 1 && darts.bottom <= 390, 'the three darts in sight under the picture');
    assert.deepEqual(page.errors, []);
  });

  // No picture and no figure leaves: nothing goes anywhere but to our own server, and what is sent there is small and says nothing of a throw.
  function onlyOwn(asked) {
    const out = asked.filter(a => /^(https?|wss?):/.test(a.url) && new URL(a.url).host !== new URL(e2e.base).host);
    assert.deepEqual(out, [], 'to another site');
    const sent = asked.filter(a => a.method !== 'GET' && a.method !== 'HEAD');
    assert.deepEqual(sent.filter(a => a.body.length > 2000 || /elbow|wrist|shoulder|release|takeback|image|video\//i.test(a.body)), [], 'something of the throw');
    assert.deepEqual(sent.filter(a => /throw/.test(a.url)), []);
    sentToo.push(...sent.map(a => `${a.method} ${a.url.replace(e2e.base, '')} ${a.body.slice(0, 120)}`));
  }
  const sentToo = [];
  finish(() => { if (process.env.E2E_SENT) console.log([...new Set(sentToo)].join('\n')); });
});
