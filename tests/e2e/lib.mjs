// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What the browser tests share: a throwaway server (the one at home, or the hosted site), a headless Chromium
// driven over Chrome DevTools, and the few things a player does (a dart is a real click on the drawn board).
// No packages: Node 22 is enough. CONTRIBUTING.md says how to run them.
//
//   E2E_PYTHON  the Python with the server's packages (default: this copy's .venv, else python3)
//   CHROME      the Chromium to use (default: the newest one Playwright has fetched, else one on the PATH)
//   E2E_PORTS   the ports that may be used (default 8830-8849; the first free one is taken)
//   E2E_SHOTS   a folder for a picture of every open page when a test fails (default: none)
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const web = file => import(pathToFileURL(path.join(ROOT, 'web', file)).href);  // one of the app's modules, in Node
const pause = ms => new Promise(r => setTimeout(r, ms));

// Waits until fn() gives something true, and gives it back. What it throws meanwhile counts as "not yet".
export async function until(fn, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    let got, why = '';
    try { got = await fn(); } catch (e) { why = ` (${e.message})`; }
    if (got) return got;
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}${why}`);
    await pause(50);
  }
}

// A test of a fault that is known and not fixed yet; id: its name in the testers' reports. Only a failed assertion is
// the fault: anything else that goes wrong on the way fails the run as usual. Once it passes, it says so.
export function known(id, name, fn) {
  test(name, async t => {
    try { await fn(t); } catch (e) {
      if (!(e instanceof assert.AssertionError)) throw e;
      return t.todo(`expected to fail until ${id} is fixed: ${e.message.split('\n')[0]}`);
    }
    t.diagnostic(`${id} IS FIXED: make this an ordinary test`);
  });
}

// ---------- the servers ----------
function python() {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON;
  const own = ['.venv/bin/python', '.venv/Scripts/python.exe'].map(p => path.join(ROOT, p)).find(p => fs.existsSync(p));
  return own ?? (process.platform === 'win32' ? 'python' : 'python3');
}
async function freePort() {
  const [from, to] = (process.env.E2E_PORTS || '8830-8849').split('-').map(Number);
  for (let port = from; port <= (to || from); port++) {
    if (await new Promise(r => { const s = net.createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))); })) return port;
  }
  throw new Error(`no free port in ${from}-${to || from} (E2E_PORTS)`);
}
const ended = p => p.exitCode != null || p.signalCode != null;
async function stopProcess(p) {
  if (ended(p)) return;
  const gone = new Promise(r => p.once('exit', r));
  p.kill();
  const hard = setTimeout(() => p.kill('SIGKILL'), 5000);
  await gone;
  clearTimeout(hard);
}

// Everything one test file uses: call open() first and close() last.
//   site: true for the hosted site (accounts, online play), else the server at home, without cameras.
//   host, or settings with site: more for the hosted site's settings file, such as the features it has on (else it has them all, as a site being worked on).
export async function open({ site = false, players = [], settings = {}, host = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dartssam-e2e-')), logFile = path.join(dir, 'server.log');
  const port = await freePort(), base = `http://localhost:${port}`;
  let args = ['-u', '-m', 'server.app', '--no-cameras', '--bind', '127.0.0.1', '--port', String(port)];
  const file = path.join(dir, 'host.json');
  // "dev": sign-in codes are printed instead of sent by email
  const setUp = more => fs.writeFileSync(file, JSON.stringify({ dev: true, google_client_id: 'x.apps.googleusercontent.com', site: base, home: '', ...settings, ...host, ...more }));
  if (site) {
    setUp({});
    args = ['-u', '-m', 'server.host', '--port', String(port), '--data', path.join(dir, 'data'), '--settings', file];
  }
  let server, failed = null;
  const start = () => {
    const out = fs.openSync(logFile, 'a');
    server = spawn(python(), args, { cwd: ROOT, stdio: ['ignore', out, out],
      env: { ...process.env, DARTSSAM_HOME: dir, DARTSSAM_UPDATES: '', PYTHONDONTWRITEBYTECODE: '1' } });
    fs.closeSync(out);
    server.once('error', e => { failed = e; });
  };
  const answers = async () => {
    await until(async () => {
      if (failed || ended(server)) return true;
      return (await fetch(`${base}/`)).status > 0;
    }, 'the server to answer', 60000);
    if (failed || ended(server)) throw new Error(`the server did not start (E2E_PYTHON?): ${failed?.message ?? log().slice(-1500)}`);
  };
  const log = () => fs.readFileSync(logFile, 'utf8');
  start();
  const e2e = {
    base, log, pages: [],
    async api(method, url, body) {
      const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (!r.ok) throw new Error(`${method} ${url}: ${r.status} ${await r.text()}`);
      return r.json().catch(() => null);
    },
    // A new browser profile with one page in it. size: [width, height]; fast: how much quicker its clock runs.
    async page(url, { size = [1280, 860], fast = 1 } = {}) {
      const { browserContextId } = await e2e.browser.send('Target.createBrowserContext');
      const page = new Page(e2e, browserContextId);
      e2e.pages.push(page);
      await page.open(size, fast);
      await page.goto(url);
      return page;
    },
    // Something in the hosted site's own data, set by hand while it runs.
    sql(text, ...values) {
      execFileSync(python(), ['-c', 'import sqlite3, sys\nwith sqlite3.connect(sys.argv[1]) as c: c.execute(sys.argv[2], sys.argv[3:])', path.join(dir, 'data', 'host.db'), text, ...values]);
    },
    // The server stops and starts again, as for a new version: what it only had in memory is gone. more: what else is in
    // the hosted site's settings file from now on.
    async restart(more) {
      await stopProcess(server);
      if (more) setUp(more);
      start();
      await answers();
    },
    async close() {
      await e2e.browser?.stop();
      await stopProcess(server);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });  // (the browser's helpers may still be closing)
    },
  };
  process.once('exit', () => { for (const p of [server, e2e.browser?.process]) if (p && !ended(p)) p.kill('SIGKILL'); });
  try {
    await answers();
    if (!site) {
      await e2e.api('PUT', '/api/share', { on: false });  // nothing is ever sent to the real site
      for (const name of players) await e2e.api('POST', '/api/players', { name });
      await e2e.api('PUT', '/api/settings/settings', { value: { turnHold: 0, botHold: 0, visitFlash: false, sfx: false, visitVideo: false, photos: false, view: 'cards', lang: 'en', ...settings } });
    }
    e2e.browser = await startBrowser(path.join(dir, 'profile'));
  } catch (e) { await e2e.close(); throw e; }
  return e2e;
}

// ---------- the browser ----------
function chromium() {
  if (process.env.CHROME) return process.env.CHROME;
  const store = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(os.homedir(), { darwin: 'Library/Caches', win32: 'AppData/Local' }[process.platform] ?? '.cache', 'ms-playwright');
  const inside = ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'];
  const fetched = fs.existsSync(store) ? fs.readdirSync(store).filter(d => /^chromium-\d+$/.test(d)).sort((a, b) => b.split('-')[1] - a.split('-')[1]) : [];
  const onPath = (process.env.PATH ?? '').split(path.delimiter).flatMap(d => ['chromium', 'chromium-browser', 'google-chrome'].map(n => path.join(d, n)));
  const found = [...fetched.flatMap(d => inside.map(f => path.join(store, d, f))), ...onPath].find(f => fs.existsSync(f));
  if (!found) throw new Error('no Chromium found: set CHROME=/path/to/chrome');
  return found;
}
export async function startBrowser(profile) {
  const p = spawn(chromium(), ['--headless=new', '--no-sandbox', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-features=Translate,MediaRouter', '--disable-crash-reporter',
    // nothing but this machine can be reached, whatever a page asks for
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE 127.0.0.1',
    // a page behind another keeps its timers, as a second player's screen would
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map(), listeners = new Map();
  let id = 0, text = '';
  const lost = why => { for (const w of waiting.values()) w.reject(new Error(`${w.method}: ${why}`)); waiting.clear(); };
  p.once('error', e => lost(e.message));
  p.once('exit', () => lost('the browser has gone'));
  p.stdio[3].on('error', () => {});
  p.stdio[4].setEncoding('utf8').on('data', d => {
    text += d;
    for (let i; (i = text.indexOf('\0')) >= 0;) {
      const m = JSON.parse(text.slice(0, i));
      text = text.slice(i + 1);
      if (!m.id) { listeners.get(m.sessionId)?.(m.method, m.params); continue; }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) w?.reject(new Error(`${w.method}: ${m.error.message}`)); else w?.resolve(m.result);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (ended(p)) return reject(new Error(`${method}: the browser has gone`));
    waiting.set(++id, { resolve, reject, method });
    p.stdio[3].write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  await send('Browser.getVersion');
  return { process: p, send, listen: (sessionId, fn) => listeners.set(sessionId, fn), async stop() {
    const gone = new Promise(r => p.once('exit', r));
    if (!ended(p)) { send('Browser.close').catch(() => {}); await Promise.race([gone, pause(5000)]); }  // (asked to, it clears up after itself)
    await stopProcess(p);
  } };
}

// A clock that runs k times as fast, put into a page before any of its own code: the computer's throwing pace and the
// like go by quicker, and the app is not changed. It carries on over a reload, so time never runs back.
const fastClock = k => `(() => {
  const K = window.__fast = ${k}, D = Date, now = D.now.bind(D), p0 = performance.now.bind(performance), t0 = now(), q0 = p0();
  let from = t0; try { from = Math.max(t0, +localStorage.getItem('__clock') || 0); } catch {}
  const fnow = () => Math.round(from + (now() - t0) * K);
  window.Date = class Date extends D { constructor(...a) { if (a.length) super(...a); else super(fnow()); } static now() { return fnow(); } };
  performance.now = () => q0 + (p0() - q0) * K;
  const st = window.setTimeout.bind(window), si = window.setInterval.bind(window), raf = window.requestAnimationFrame.bind(window);
  window.setTimeout = (f, ms = 0, ...a) => st(f, (ms || 0) / K, ...a);
  window.setInterval = (f, ms = 0, ...a) => si(f, Math.max(1, (ms || 0) / K), ...a);
  window.requestAnimationFrame = f => raf(t => f(q0 + (t - q0) * K));
  addEventListener('pagehide', () => { try { localStorage.setItem('__clock', String(fnow())); } catch {} });
})();`;

const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
// 'T20' 'D16' 'S5' '25' 'BULL' 'MISS': where on the board, in mm from the middle (y up)
function bed(name) {
  if (name === 'MISS') return [0, 212];
  if (name === 'BULL') return [0, 0];
  if (name === '25') return [0, 11];
  const a = ORDER.indexOf(+name.slice(1)) * Math.PI / 10, r = { T: 103, D: 166, S: 134 }[name[0]];
  return [r * Math.sin(a), r * Math.cos(a)];
}

class Page {
  constructor(e2e, context) { Object.assign(this, { e2e, context, errors: [] }); }
  send(method, params) { return this.e2e.browser.send(method, params, this.session); }
  async open([width, height], fast) {
    const { browser } = this.e2e;
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId: this.context, newWindow: true });
    this.session = (await browser.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    browser.listen(this.session, (method, p) => {
      if (method === 'Runtime.exceptionThrown') this.errors.push(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text);
    });
    for (const d of ['Page', 'Runtime', 'Network']) await this.send(`${d}.enable`);
    await this.send('Network.setBypassServiceWorker', { bypass: true });  // always the files on disk, never a saved copy
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await this.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    // past the first-run question (this computer has no camera), and the bar that offers to install the app put away
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `${fast > 1 ? fastClock(fast) : ''}
      try { localStorage.getItem('welcomed') ?? localStorage.setItem('welcomed', JSON.stringify({ camera: false })); localStorage.setItem('installDismissed', '1'); } catch {}` });
  }
  // Opens an address (by way of a blank page: the same one but for its # would not load again) and waits for the app and its
  // first sync, which draws the screen anew.
  async goto(url) {
    await this.send('Page.navigate', { url: 'about:blank' });
    await this.send('Page.navigate', { url: this.e2e.base + url });
    await this.loaded();
  }
  async reload() {
    await this.ev(() => { window.__old = true; });
    await this.send('Page.reload');
    await until(() => this.ev(() => !window.__old), 'the page to load again', 15000);
    await this.loaded();
  }
  async loaded() {
    await until(() => this.ev(() => location.href !== 'about:blank' && document.readyState === 'complete' && !!document.querySelector('#app *')), 'the app to draw', 30000);
    await this.ev(async () => { const { data } = await import('/app.js'); await data.sync(); });
  }
  // Runs a function in the page, with JSON arguments, and gives back what it returns.
  async ev(fn, ...args) {
    const r = await this.send('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`in the page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }
  has(sel) { return this.ev(s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length > 0), sel); }
  wait(sel, ms) { return until(() => this.has(sel), `${sel} to be on screen`, ms); }
  // The words of everything on screen that fits.
  text(sel) { return this.ev(s => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length > 0).map(e => e.innerText.replace(/\s+/g, ' ').trim()).join(' | '), sel); }
  waitText(sel, words, ms) { return until(async () => words.test(await this.text(sel)), `${words} in ${sel}`, ms); }
  async mouse(x, y) {
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
  // A real click on the first visible, enabled element that fits, once nothing lies over it and it has stopped moving.
  // A finger's tap: the browser sends its click afterwards, to whatever is there by then.
  async touch(x, y) {
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  async click(sel, { text = null, ms } = {}) {
    let was = null;
    const at = await until(async () => {
      const now = await this.ev((s, words) => {
        const el = [...document.querySelectorAll(s)].find(e => e.getClientRects().length > 0 && !e.disabled && (words == null || e.textContent.toLowerCase().includes(words.toLowerCase())));
        if (!el) return null;
        const look = () => { const b = el.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, on = document.elementFromPoint(x, y); return on && el.contains(on) ? [x, y] : null; };
        const seen = look();
        if (seen) return seen;
        el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
        return look();
      }, sel, text);
      const still = now && was && Math.abs(now[0] - was[0]) < 1 && Math.abs(now[1] - was[1]) < 1;
      was = now;
      return still && now;
    }, `${sel}${text ? ` "${text}"` : ''} to be there to click`, ms);
    await this.mouse(...at);
  }
  // A click that leads somewhere: made again if that does not come (the screen was drawn anew under the press).
  async go(sel, then, opts) {
    await until(async () => {
      if (await this.has(then)) return true;
      await this.click(sel, { ms: 2000, ...opts });
      return until(() => this.has(then), then, 2500);
    }, `${sel} to lead to ${then}`, 15000);
  }
  async fill(sel, value) {
    await this.wait(sel);
    await this.ev(s => { const e = document.querySelector(s); e.focus(); e.select(); }, sel);
    await this.send('Input.insertText', { text: value });
  }
  // The match on screen as the app has it, or null.
  match() {
    return this.ev(async () => {
      const [{ match: m }, { compute }] = await Promise.all([import('/app.js'), import('/engine.js')]);
      if (!m) return null;
      const s = compute(m);
      return { id: m.id, log: m.log.length, bots: m.bots, players: m.players, current: s.current, score: s.score, legs: s.legs, winner: s.winner, turn: s.turn.map(d => [d.seg, d.mult]),
        online: m.online ? { status: m.online.status } : null };
    });
  }
  async tap(name) {
    const at = await this.ev((x, y) => {
      const svg = document.getElementById('board'), b = svg.getBoundingClientRect(), k = Math.min(b.width, b.height) / 452;
      const px = b.x + b.width / 2 + x * k, py = b.y + b.height / 2 - y * k, on = document.elementFromPoint(px, py);
      return svg.contains(on) ? [px, py] : `${on?.tagName}.${on?.className?.baseVal ?? on?.className}`;
    }, ...bed(name));
    if (typeof at === 'string') throw new Error(`the board is covered at ${name} by ${at}`);
    await this.mouse(...at);
  }
  // Darts, one at a time, each once the one before has counted.
  async throw(...names) {
    for (const name of names) {
      const { log } = await this.match();
      await this.tap(name);
      await until(async () => (await this.match())?.log > log, `the dart at ${name} to count`);
    }
  }
  // A button of the game that adds to its log ("No score", "End turn").
  async press(act) {
    const { log } = await this.match();
    await until(async () => {
      if ((await this.match()).log !== log) return true;
      await this.click(`.game [data-act="${act}"]`, { ms: 2000 });
      return until(async () => (await this.match()).log !== log, act, 700);
    }, `"${act}" to count`);
  }
  // Plays the X01 match on screen to its end: `winner` (a seat) throws perfect darts, the other person nothing.
  async playOut(winner) {
    await until(async () => {
      const m = await this.match();
      if (m.winner != null) return true;
      if (m.bots?.[m.current] != null) return false;  // the computer's own throw
      if (m.current !== winner) await this.press(m.turn.length ? 'next' : 'noscore');
      else await this.throw(await this.ev(async () => {
        const [app, { compute }, { checkout }] = await Promise.all([import('/app.js'), import('/engine.js'), import('/games/x01.js')]);
        const s = compute(app.match), n = s.score[s.current];
        const d = checkout(n, 3 - s.turn.length, 'double')?.[0] ?? (n <= 180 && checkout(n, 3, 'double')?.[0]) ?? null;
        return !d ? 'T20' : d.seg === 25 ? (d.mult === 2 ? 'BULL' : '25') : ' SDT'[d.mult] + d.seg;
      }));
      return false;
    }, 'the match to be won', 90000);
    return this.match();
  }
  // Everything waiting in this browser has reached the server.
  synced() { return until(() => this.ev(async () => { const { data } = await import('/app.js'); await data.sync(); return data.waiting() === 0; }), 'everything to be sent', 20000); }
  // A slower line to the server, in ms each way and back; 0: as it was.
  slow(latency) { return this.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 }); }
  async shot(file) { fs.writeFileSync(file, Buffer.from((await this.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
}

// After a test: pictures if it failed and they are wanted; its pages are closed; no error may have been thrown in any of them.
export async function after(e2e, t) {
  const dir = process.env.E2E_SHOTS;
  if (dir && t.passed === false) {
    fs.mkdirSync(dir, { recursive: true });
    for (const [i, p] of e2e.pages.entries()) await p.shot(path.join(dir, `${t.name.replace(/\W+/g, '-').slice(0, 60)}-${i}.png`)).catch(() => {});
  }
  const pages = e2e.pages.splice(0), errors = pages.flatMap(p => p.errors);
  for (const p of pages) await e2e.browser.send('Target.disposeBrowserContext', { browserContextId: p.context });
  assert.deepEqual(errors, [], 'errors in the browser');
}

// ---------- online, on the hosted site ----------
// Signs in by email through the screens a new person sees. features: those to see, which a site of our own does not list.
export async function signIn(e2e, name, email, { features = ['online'], ...opts } = {}) {
  const page = await e2e.page(`/?${features.map(f => `${f}=1`).join('&')}#/online`, opts);
  await signInOn(e2e, page, email, name);
  return page;
}
// The same on a page where nobody is signed in (any more). name: for somebody new, who is asked for it.
export async function signInOn(e2e, page, email, name = null) {
  await until(async () => {
    if (await page.has('#mail-addr')) return true;
    if (await page.has('[data-act="mail"]')) await page.click('[data-act="mail"]', { ms: 1000 });
    else await page.click('[data-act="guest-signin"]', { ms: 1000 });
    return false;
  }, 'the box for the address', 20000);
  const codes = () => [...e2e.log().matchAll(new RegExp(`--- email to ${email} ---\\s+Your Darts S\\.A\\.M sign-in code is (\\d{3}) (\\d{3})`, 'g'))];
  const sent = codes().length;
  await page.fill('#mail-addr', email);
  await until(async () => {  // (within a minute of the last one to this address, the site says to wait)
    if (await page.has('#mail-code')) return true;
    await page.click('[data-act="mail-send"]', { ms: 1000 });
    return until(() => page.has('#mail-code'), 'the box for the code', 3000);
  }, 'the email', 70000);
  await page.fill('#mail-code', await until(() => codes()[sent]?.slice(1).join(''), 'the code'));
  await page.click('[data-act="mail-code"]');
  if (name) {
    await page.wait('#welcome-name', 20000);
    await page.fill('#welcome-name', name);
    await page.ev(() => { const f = document.getElementById('welcome-flag'); if (f) { f.value = [...f.options].find(o => o.value).value; f.dispatchEvent(new Event('change', { bubbles: true })); } });
    await page.click('[data-act="welcome-name"]');
  }
  await until(async () => {
    if (await page.has('[data-act="welcome-nocam"]')) await page.click('[data-act="welcome-nocam"]', { ms: 1000 });
    return page.has('[data-nav="online"]');
  }, 'the app after signing in', 20000);
  await until(() => page.ev(async () => (await import('/app.js')).connected), 'the live line', 20000);
}

// Waits for the throw, then throws; after a whole visit, "Carry on" ends the pause that follows it.
export async function visit(page, ...darts) {
  await until(() => page.ev(async () => { const g = await import('/screens/game.js'); return !g.onlineWait(); }), 'the throw', 12000);
  await page.throw(...darts);
  if (darts.length === 3) await until(async () => {
    if (!await page.ev(async () => { const g = await import('/screens/game.js'); return g.onlineHolding(); })) return true;
    await page.click('.visithold [data-act="holdgo"]', { ms: 1000 });
    return false;
  }, 'the pause to end');
}

// ---------- at home ----------
// From the Play screen to a match between these people, on the board.
export async function startLocal(page, names) {
  await page.go('[data-nav="home"]', '.home-body');
  if (!await page.has('.player-add-row [data-pick], .picked-player')) await page.go('[data-step="players"]', '.player-add-row [data-pick]');
  const picked = () => page.ev(() => document.querySelectorAll('.picked-remove').length);
  await until(async () => {  // (pressed again if nothing comes of it, as in go())
    const n = await picked();
    if (!n) return true;
    await page.click('.picked-remove', { ms: 2000 });
    await until(async () => await picked() < n, 'a player to be taken off', 2500);
    return false;
  }, 'everybody to be taken off', 30000);
  for (const [i, name] of names.entries()) {
    await page.click('.player-add-row .chip', { text: name });
    await until(() => page.ev(k => document.querySelectorAll('.picked-player').length > k, i), `${name} to be picked`);
  }
  await page.go('[data-act="start"]', '.firstask');
  await throwsFirst(page);
}
export const throwsFirst = page => page.go('.firstask [data-first="random"]', '.game .side, .game.phone .actions');  // (.side has no box of its own in a phone's layout)
// A knockout between these people: drawn, started, and its first match offered.
export async function startTournament(page, name, people) {
  await page.go('[data-nav="tournament"]', '.tourpage');
  await page.wait('[data-act="tour-pick"].chip');
  await page.fill('#tour-name', name);
  for (const p of people) await page.click('[data-act="tour-pick"].chip', { text: p });
  await page.click('[data-act="tour-opt"][data-field="start"][data-val="301"]');
  await page.go('[data-act="tour-draw"]', '[data-act="tour-start"]');
  await page.go('[data-act="tour-start"]', '.tour-body.going');
}
export async function tournamentMatch(page) {
  await page.go('.tour-foot [data-act="tour-play"]', '.firstask');
  await throwsFirst(page);
}
// The first career of the only player, and its first match.
export async function startCareer(page) {
  await page.go('[data-nav="home"]', '.home-body');
  if (!await page.has('[data-act="career"]')) await page.go('[data-hometab="modes"]', '[data-act="career"]');
  await page.go('[data-act="career"]', '.career-setup, .career-tiles');
  if (!await page.has('.career-setup')) return;  // (one is going already)
  await page.click('[data-act="career-picktier"][data-tier="0"]');
  await page.go('[data-act="career-start"]', '.career-tiles');
}

// ---------- on the site ----------
// Somebody who plays without an account, in a browser that is new here.
export async function asGuest(e2e, url, opts) {
  const page = await e2e.page(url, opts);
  await page.click('[data-act="guest-play"]', { ms: 20000 });
  await until(() => page.ev(async () => (await import('/app.js')).players.length > 0), 'the guest to be seated');
  return page;
}
// Signs in by email, from the welcome page or as a guest. name: for an account that is made by it.
export async function signInNew(page, email, name, { stayOnWelcome = false } = {}) {
  const codes = () => [...page.e2e.log().matchAll(/--- email to \S+ ---\s+Your Darts S\.A\.M sign-in code is (\d{3}) (\d{3})/g)].map(m => m[1] + m[2]);
  await until(async () => {
    if (await page.has('#mail-addr')) return true;
    if (await page.has('[data-act="mail"]')) await page.click('[data-act="mail"]', { ms: 1000 });
    else await page.click('[data-act="guest-signin"]', { ms: 1000 });
    return false;
  }, 'the box for the address', 20000);
  await page.fill('#mail-addr', email);
  const had = codes().length;
  await page.click('[data-act="mail-send"]');
  await page.wait('#mail-code');
  await page.fill('#mail-code', await until(() => codes()[had], 'the code'));
  await page.click('[data-act="mail-code"]');
  if (name) {
    await page.wait('#welcome-name', 20000);
    await page.fill('#welcome-name', name);
    await page.ev(() => { const f = document.getElementById('welcome-flag'); if (f) { f.value = [...f.options].find(o => o.value).value; f.dispatchEvent(new Event('change', { bubbles: true })); } });
    await page.click('[data-act="welcome-name"]');
  }
  if (stayOnWelcome) {
    await page.wait('[data-act="welcome-nocam"]', 20000);
    return;
  }
  // (no box for a name any more is not enough: the question about cameras may be about to come, and the name comes with a sync)
  await until(async () => {
    if (await page.has('[data-act="welcome-nocam"]')) await page.click('[data-act="welcome-nocam"]', { ms: 1000 });
    return page.ev(async name => {
      const { account, players, screen } = await import('/app.js');
      return !!account.account && !['landing', 'welcome'].includes(screen) && (!name || players.some(p => p.name === name));
    }, name ?? null);
  }, 'the app after signing in', 20000);
  await page.synced();
}
