// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node tools/arcade_models/shoot_siege.mjs <outdir> <what> [pack[,pack]] [port]
// Pictures of the Zombie Siege zombies in the app's own renderer, from a throwaway server and headless Chromium
// (raw DevTools, as tools/shoot_app.mjs). WebGL runs in software, so it needs no graphics card.
//   what = phases   one picture per day phase and pack: the same zombies near, middle and far
//          near     midday, close to the barricade, every type the pack has
//          game     the real game, started through the menu
//          stats    triangles and draw calls sent to the graphics card in one frame, shadows included, as JSON
// Uses <port> for the server (default 8670) and <port>+1 for the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECKOUT = fileURLToPath(new URL('../..', import.meta.url));
const CHROME = process.env.CHROME || path.join(process.env.HOME || '', '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome');
const PYTHON = process.env.PYTHON || path.join(CHECKOUT, '.venv/bin/python');
const [outA, what = 'phases', packsA = 'siege,realistic', portA = '8670'] = process.argv.slice(2);
if (!outA) { console.error('usage: node tools/arcade_models/shoot_siege.mjs <outdir> <phases|near|game|stats> [packs] [port]'); process.exit(2); }
const out = path.resolve(outA), port = +portA, cport = port + 1;
const packs = packsA.split(',');
const W = +(process.env.W || 1280), H = +(process.env.H || 720);
const BASE = `http://127.0.0.1:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(out, { recursive: true });
const home = path.join(out, '.home'), prof = path.join(out, '.chrome');
fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(prof, { recursive: true, force: true });
fs.mkdirSync(home, { recursive: true });

const srv = spawn(PYTHON, ['-m', 'server.app', '--no-cameras', '--bind', '127.0.0.1', '--port', String(port)],
  { cwd: ROOT, env: { ...process.env, DARTSSAM_HOME: home, DARTSSAM_UPDATES: '' }, stdio: ['ignore', 'ignore', fs.openSync(path.join(out, 'server.err'), 'w')] });
let ch = null, ws = null;
const cleanup = () => {
  try { ws?.close(); } catch {}
  for (const p of [ch, srv]) { try { if (p?.pid) process.kill(p.pid); } catch {} }
  setTimeout(() => { for (const d of [prof, home]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } }, 300);
};
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { cleanup(); setTimeout(() => process.exit(130), 500); });

async function browser() {
  for (let i = 0; i < 120; i++) { try { if ((await fetch(BASE + '/api/players')).ok) break; } catch {} await sleep(250); if (i === 119) throw new Error('server did not start'); }
  await fetch(BASE + '/api/share', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"on":false}' });
  await fetch(BASE + '/api/players', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Alex"}' });
  ch = spawn(CHROME, ['--headless=new', '--no-sandbox', '--user-data-dir=' + prof, '--remote-debugging-port=' + cport, '--hide-scrollbars',
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', `--window-size=${W},${H}`,
    '--renderer-process-limit=2', 'about:blank'], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 80; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${cport}/json`)).json(); if (tabs.some(t => t.type === 'page')) break; } catch {} await sleep(250); }
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = {};
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend[m.id]) pend[m.id](m);
    if (m.method === 'Runtime.exceptionThrown') console.error('page error:', m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') console.error('console:', m.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 300));
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); }).then(m => { if (m.error) throw new Error(method + ': ' + m.error.message); return m.result; });
  const ev = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  // Counts what really goes to the graphics card, shadow passes and all.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const g = window.__gpu = { calls: 0, tris: 0 }, P = WebGL2RenderingContext.prototype;
    for (const [f, n] of [['drawElements', a => a[1]], ['drawArrays', a => a[2]], ['drawElementsInstanced', a => a[1] * a[4]], ['drawArraysInstanced', a => a[2] * a[3]]]) {
      const o = P[f]; P[f] = function (...a) { g.calls++; if (a[0] === 4) g.tris += n(a) / 3; return o.apply(this, a); }; } })()` });
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const shot = async name => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(out, name + '.png');
    fs.writeFileSync(f, Buffer.from(s.data, 'base64'));
    console.log(f);
  };
  const open = async () => {
    await send('Page.navigate', { url: BASE + '/?arcade=1' }); await sleep(1500);
    await ev(`localStorage.setItem('welcomed', JSON.stringify({camera:false})); localStorage.setItem('installDismissed','1'); localStorage.removeItem('match')`);
    await send('Page.navigate', { url: BASE + '/?arcade=1' });
    for (let i = 0; i < 60 && !await ev(`!!document.querySelector('[data-nav]')`); i++) await sleep(200);
    await sleep(800);
  };
  return { send, ev, shot, open };
}

// The app's renderer on its own, given a made-up state: exact places, types and phases.
const mountStage = (b, pack) => b.ev(`(async () => {
  window.__gl?.destroy(); document.getElementById('zstest')?.remove();
  const div = document.createElement('div'); div.id = 'zstest';
  div.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#000';
  document.body.appendChild(div);
  const { createZombies3D } = await import('/arcade/zombies-3d.js?v=4');
  window.__gl = await createZombies3D(div, { modelPack: ${JSON.stringify(pack)} });
  return true; })()`);
const setState = (b, phase, zombies, extra = {}) => b.ev(`window.__gl.syncState(${JSON.stringify({ dayTime: phase, barricade: 6, barrel: null, chopper: false, hp: 5, zombies, ...extra })}, { moving: true })`);
const loaded = async (b, pack, types) => {
  for (let i = 0; i < 100; i++) {
    const have = await b.ev('window.__gl.getStats().modelsLoaded');
    if (types.every(t => have.includes(`${pack}:${t}`))) return true;
    await sleep(300);
  }
  return false;
};

const run = {
  async phases(b) {
    const only = process.env.TYPES?.split(',') ?? ['walker'];
    for (const pack of packs) {
      await b.open(); await mountStage(b, pack); await loaded(b, pack, only);
      for (const phase of ['Morning', 'Midday', 'Evening', 'Midnight']) {
        const z = [[1, 96], [4, 88], [3, 74], [0, 60], [5, 45], [2, 25]].map(([lane, y], i) => ({ id: i + 1, type: only[i % only.length], lane, y }));
        await setState(b, phase, z); await sleep(+(process.env.SETTLE || 3500));
        await b.shot(`${pack}-${phase.toLowerCase()}`);
      }
      console.log(pack, JSON.stringify(await b.ev('window.__gl.getStats()')));
    }
  },
  async near(b) {
    const types = process.env.TYPES?.split(',') ?? ['walker'];
    for (const pack of packs) {
      await b.open(); await mountStage(b, pack); await loaded(b, pack, types);
      const lanes = [1, 3, 4, 2, 5, 0];
      await setState(b, process.env.PHASE || 'Midday', types.map((type, i) => ({ id: i + 1, type, lane: lanes[i], y: 97 })));
      for (let k = 0; k < +(process.env.N || 3); k++) { await sleep(2200); await b.shot(`${pack}-near-${k}`); }
    }
  },
  async stats(b) {
    for (const pack of packs) {
      await b.open(); await mountStage(b, pack);
      const types = process.env.TYPES?.split(',') ?? ['walker'];
      await loaded(b, pack, types);
      const frame = () => b.ev(`new Promise(r => requestAnimationFrame(() => { __gpu.calls = __gpu.tris = 0; requestAnimationFrame(() => r({ calls: __gpu.calls, triangles: Math.round(__gpu.tris) })); }))`);
      await setState(b, 'Midday', []); await sleep(2500);
      const empty = await frame();
      const row = { pack, street: empty };
      for (const type of types) {
        await setState(b, 'Midday', [{ id: 1, type, lane: 2, y: 80 }]); await sleep(2500);
        const one = await frame();
        row[type] = { calls: one.calls - empty.calls, triangles: one.triangles - empty.triangles };
        await setState(b, 'Midday', []); await sleep(500);
      }
      await setState(b, 'Midday', [0, 1, 2, 3, 4, 5].map(i => ({ id: 10 + i, type: types[i % types.length], lane: i, y: 80 }))); await sleep(3000);
      row.six = await frame();
      console.log(JSON.stringify(row));
    }
  },
  async game(b) {
    for (const pack of packs) {
      await b.open();
      await b.ev(`localStorage.setItem('zs_model_pack_v2', ${JSON.stringify(pack)})`);
      const click = async (sel, text) => {
        const r = await b.ev(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.offsetParent!==null&&!e.disabled&&(!${JSON.stringify(text || '')}||e.textContent.toLowerCase().includes(${JSON.stringify((text || '').toLowerCase())})));if(!el)return null;el.scrollIntoView({block:'center'});const b=el.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
        if (!r) throw new Error(`nothing to click: ${sel} ${text || ''}`);
        for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
        await sleep(900);
      };
      await click('[data-nav="home"]');
      await click('[data-hometab="arcade"]');
      await sleep(500);
      if (await b.ev(`![...document.querySelectorAll('.picked-players *')].some(e=>/Alex/.test(e.textContent))`)) await click('[data-pick]', 'Alex').catch(() => {});
      await b.shot(`${pack}-menu`);
      await click('[data-act="start"]');
      for (const t of (process.env.AT || '9,14,19').split(',').map(Number)) { await sleep(t * 1000 - (run.last || 0)); run.last = t * 1000; await b.shot(`${pack}-game-${t}s`); }
      run.last = 0;
    }
  },
};

let code = 1;
try { const b = await browser(); await run[what](b); code = 0; } catch (e) { console.error('error:', e.stack || e.message); }
cleanup();
setTimeout(() => process.exit(code), 700);
