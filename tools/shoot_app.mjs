// node tools/shoot_app.mjs <outdir> [themes] [sizes] [screens]
// App screenshots (cookbook C0001): its own throwaway server (data under <outdir>), raw Chrome DevTools, no dependency.
// themes: chalk,stage,arcade,sheet,classic (default all)  sizes: phone,ipad,ipad-land,desktop or WxH  screens: see SCREENS.
// Env: CHROME = the browser (default: the Playwright Chromium). Output: <outdir>/<screen>-<theme>-<size>.png
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/home/sam/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const THEMES = ['chalk', 'stage', 'arcade', 'sheet', 'classic'];
const SIZES = { phone: [390, 844], ipad: [768, 1024], 'ipad-land': [1024, 768], desktop: [1440, 900] };
const SCREENS = ['hub', 'play', 'game', 'bull-off', 'settings', 'about', 'help', 'whatsnew', 'updated', 'stats', 'cameras',
  // the dialogs
  'first', 'quit', 'view', 'boardask', 'camsheet', 'photos', 'share', 'hubsheet', 'abandon',
  // Settings > Online account (from a faked GET /api/link), and its row as Cameras draws it
  'online', 'online-code', 'online-choose', 'online-paired', 'online-sheet', 'online-sheet-old', 'online-disconnect', 'online-row'];
const [outA, themesA, sizesA, screensA] = process.argv.slice(2);
if (!outA) { console.error('usage: node tools/shoot_app.mjs <outdir> [themes] [sizes] [screens]'); process.exit(2); }
const out = path.resolve(outA);
const themes = themesA ? themesA.split(',') : THEMES;
const sizeNames = sizesA ? sizesA.split(',') : Object.keys(SIZES);
const screens = screensA ? screensA.split(',') : SCREENS;
const sizes = sizeNames.map(n => {
  if (SIZES[n]) return [n, ...SIZES[n]];
  const m = /^(\d+)x(\d+)$/.exec(n);
  if (!m) { console.error(`unknown size "${n}"; valid: ${Object.keys(SIZES).join(', ')} or WxH`); process.exit(2); }
  return [n, +m[1], +m[2]];
});
for (const t of themes) if (!THEMES.includes(t)) { console.error(`unknown theme "${t}"; valid: ${THEMES.join(', ')}`); process.exit(2); }
for (const s of screens) if (!SCREENS.includes(s)) { console.error(`unknown screen "${s}"; valid: ${SCREENS.join(', ')}`); process.exit(2); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
fs.mkdirSync(out, { recursive: true });
const srvDir = path.join(out, '.server'), home = path.join(out, '.server', 'home'), prof = path.join(out, '.chrome-profile');
fs.mkdirSync(home, { recursive: true });

// The server: HOME set before server.app is imported, so config.json and data/ stay out of the repo.
fs.writeFileSync(path.join(srvDir, 'launch.py'), `import sys
from pathlib import Path
sys.path.insert(0, ${JSON.stringify(ROOT)})
import server.paths as paths
paths.HOME = Path(${JSON.stringify(home)})
import server.app as app
sys.argv = ['server.app', '--no-cameras', '--port', sys.argv[1], '--bind', '127.0.0.1', '--db', ${JSON.stringify(path.join(home, 'shots.db'))}]
app.main()
`);
const port = await freePort(), cport = await freePort();
const BASE = `http://127.0.0.1:${port}`;
const srv = spawn(path.join(ROOT, '.venv/bin/python'), [path.join(srvDir, 'launch.py'), String(port)], { cwd: ROOT, stdio: ['ignore', fs.openSync(path.join(srvDir, 'server.log'), 'w'), fs.openSync(path.join(srvDir, 'server.err'), 'w')] });
let ch = null, ws = null;
const cleanup = () => {
  try { ws?.close(); } catch {}
  for (const p of [ch, srv]) { try { if (p?.pid) process.kill(p.pid); } catch {} }
  try { fs.rmSync(prof, { recursive: true, force: true }); fs.rmSync(srvDir, { recursive: true, force: true }); } catch {}
};
process.on('exit', cleanup);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(130));

const api = async (method, url, body) => {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${url} -> ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json().catch(() => null);
};

async function run() {
  for (let i = 0; i < 80; i++) { try { if ((await fetch(BASE + '/api/players')).ok) break; } catch {} await sleep(250); if (i === 79) throw new Error('server did not start'); }
  await api('PUT', '/api/share', { on: false });
  for (const name of ['Sam', 'Alex']) await api('POST', '/api/players', { name });
  const settingsNow = async () => (await api('GET', '/api/settings'))?.settings ?? {};  // the value saved under "settings"

  ch = spawn(CHROME, ['--headless=new', '--no-sandbox', '--user-data-dir=' + prof, '--remote-debugging-port=' + cport, '--hide-scrollbars', '--disable-features=Translate', 'about:blank'], { stdio: 'ignore' });
  let tabs;
  for (let i = 0; i < 60; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${cport}/json`)).json(); if (tabs.some(t => t.type === 'page')) break; } catch {} await sleep(250); }
  ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = {};
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) pend[m.id](m); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); }).then(m => { if (m.error) throw new Error(method + ': ' + m.error.message); return m.result; });
  const ev = async expr => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  let fakeUpdate = false, fakeShare = false, fakeLink = null;
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  // Nothing but the throwaway server is reached (fonts and pictures are all local).
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.method !== 'Fetch.requestPaused') return;
    const u = m.params.request.url;
    if (fakeShare && /\/api\/share$/.test(u) && m.params.request.method === 'GET') {  // the 'share' screen: a computer not yet asked
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"asked":false,"on":false,"paired":false}').toString('base64') }).catch(() => {});
      return;
    }
    if (fakeLink && /\/api\/link$/.test(u) && m.params.request.method === 'GET') {  // the 'online' screens: no server is paired
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(fakeLink)).toString('base64') }).catch(() => {});
      return;
    }
    if (fakeLink && /\/api\/link\/players$/.test(u) && m.params.request.method === 'GET') {  // the linking sheet: people here and on the account
      const home = ['Alex', 'bea', 'Cyd', 'Dee Dee'].map((name, i) => ({ uid: `h${i}`, id: i + 1, name, bot: null, archived: false }));
      const account = [{ id: 'a0', name: 'Alex', own: true }, { id: 'a1', name: 'Bea' }, { id: 'a2', name: 'Fran' }].map(a => ({ bot: null, archived: false, ...a }));
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify({ home, account })).toString('base64') }).catch(() => {});
      return;
    }
    if (fakeUpdate && /\/api\/update$/.test(u) && m.params.request.method === 'GET') {  // the 'updated' screen: a release with many notes
      const body = JSON.stringify({ version: '2.3', checked: true, available: null, download: { state: 'idle' },
        new: Array.from({ length: 9 }, (_, i) => `Note ${i + 1}: something a player would notice, said in one plain sentence that is long enough to wrap on a phone.`) });
      send('Fetch.fulfillRequest', { requestId: m.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(body).toString('base64') }).catch(() => {});
      return;
    }
    const ok = /^(http:\/\/127\.0\.0\.1|data:|blob:|about:)/.test(u);
    send(ok ? 'Fetch.continueRequest' : 'Fetch.failRequest', ok ? { requestId: m.params.requestId } : { requestId: m.params.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
  });

  // Waits for a selector (or false after ~6 s), a real click on the first visible match of a selector / button text.
  const waitFor = async (sel, ms = 6000) => { for (let t = 0; t < ms; t += 200) { if (await ev(`!!document.querySelector(${JSON.stringify(sel)})`)) return true; await sleep(200); } return false; };
  const clickSel = async sel => {
    const r = await ev(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.offsetParent!==null&&!e.disabled);if(!el)return null;el.scrollIntoView({block:'center'});const b=el.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
    if (!r) throw new Error('nothing to click: ' + sel);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(700);
  };
  const clickText = async (sel, text) => {
    const r = await ev(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.offsetParent!==null&&!e.disabled&&e.textContent.trim().toLowerCase().includes(${JSON.stringify(text.toLowerCase())}));if(!el)return null;el.scrollIntoView({block:'center'});const b=el.getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2]})()`);
    if (!r) throw new Error(`nothing to click: ${sel} "${text}"`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r[0], y: r[1], button: 'left', clickCount: 1 });
    await sleep(700);
  };
  const nav = async where => {  // the app's own navigation: the side or bottom bar
    await clickSel(`[data-nav="${where}"]`);
  };
  const load = async () => {  // a clean load of the app on the hub, past the welcome and the camera setup
    await send('Page.navigate', { url: BASE + '/' });
    await sleep(1500);
    await ev(`localStorage.setItem('welcomed', JSON.stringify({camera:false})); localStorage.setItem('installDismissed', '1'); localStorage.removeItem('match')`);
    await send('Page.reload');
    if (!await waitFor('[data-nav]', 10000)) throw new Error('app did not reach a screen with navigation');
    await sleep(1200);
  };
  const toPlay = async () => { await load(); await nav('home'); await waitFor('[data-act="start"]'); };
  // 501, Alex against the computer: leaves exactly those two chips on (a game played before may have left others on).
  const chipState = () => ev(`[...document.querySelectorAll('[data-pick]')].filter(e=>e.offsetParent!==null).map(e=>[e.textContent.replace(/[0-9]/g,'').trim(),e.classList.contains('on')])`);
  const vsBot = async (names = ['Alex', 'Bot']) => {
    if (!(await chipState()).length) await clickSel('[data-step="players"]');
    for (const want of [false, true]) for (const [name, on] of await chipState()) {
      const wanted = names.includes(name);
      if (on !== wanted && wanted === want) await clickText('[data-pick]', name);
    }
    const now = await chipState();
    if (now.filter(c => c[1]).map(c => c[0]).sort().join() !== [...names].sort().join()) throw new Error(`could not pick ${names.join(' and ')}: ` + JSON.stringify(now));
  };
  const throwDart = async (x, y) => {  // a real tap on the drawn board, at mm from the bull (y up)
    const [px, py] = await ev(`(()=>{const b=document.getElementById('board').getBoundingClientRect(),s=Math.min(b.width,b.height)/452;return [b.x+b.width/2+(${x})*s,b.y+b.height/2-(${y})*s]})()`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: px, y: py, button: 'left', clickCount: 1 });
    await sleep(500);
  };
  const toGame = async () => {
    await toPlay();
    await vsBot();
    await clickSel('[data-act="start"]');
    if (await waitFor('.firstask [data-first="random"]', 3000)) await clickSel('.firstask [data-first="random"]');
    if (!await waitFor('.game .side', 8000)) throw new Error('game did not open');
    await sleep(1500);
  };
  // Settings > Online account, the server saying `extra` of its pairing.
  const toOnline = async extra => {
    fakeLink = { host: 'https://app.dartssam.co.uk', paired: true, connected: true, code: null, url: null, holder: null, holder_name: null, chosen: false, everyone: false, needs_confirm: false, last_sync: null, ...extra };
    await load(); await clickSel('[data-nav="settings"]'); await waitFor('.setpage');
    await clickSel('[data-sopen="online"], [data-stab="online"]'); await sleep(800);
  };
  const syncing = async () => ({ chosen: true, everyone: true, holder: (await api('GET', '/api/players'))[0].id, holder_name: 'Alex', last_sync: Math.floor(Date.now() / 1000) - 90 });
  const reach = {
    online: () => toOnline({ paired: false, connected: false }),
    'online-code': () => toOnline({ paired: false, connected: false, code: 'ABC234', url: 'https://app.dartssam.co.uk/?pair=ABC234' }),
    'online-choose': () => toOnline({}),
    'online-paired': async () => toOnline(await syncing()),
    'online-sheet': async () => { await toOnline({}); await clickSel('.sect [data-act="link-choose"]'); await waitFor('.linkask'); },
    'online-sheet-old': async () => { await toOnline({ chosen: true, holder: 1, holder_name: 'Alex', needs_confirm: true }); await clickSel('.sect [data-act="link-choose"]'); await waitFor('.linkask'); },
    'online-disconnect': async () => { await toOnline(await syncing()); await clickSel('.sect [data-act="link-unpair"]'); await waitFor('.linkask'); },
    'online-row': async () => {  // the Cameras row shows with cameras: put under the screen as it is without
      await toOnline(await syncing());
      await clickSel('[data-nav="cameras"]'); await sleep(1500);
      await ev(`import('/screens/linkflow.js').then(m => document.querySelector('.cams-page .camwizard').insertAdjacentHTML('beforeend', m.linkRow()))`);
    },
    hub: async () => { await load(); },
    play: toPlay,
    game: toGame,
    'bull-off': async () => {  // two people, a dart each thrown: the 25 ring and well outside it
      await toPlay();
      await vsBot(['Sam', 'Alex']);
      await clickSel('[data-act="start"]');
      if (!await waitFor('.firstask [data-first="bull"]', 3000)) throw new Error('no "who throws first" question');
      await clickSel('.firstask [data-first="bull"]');
      if (!await waitFor('.bullup', 6000)) throw new Error('bull-off did not open');
      await sleep(800);
      await throwDart(0, 11);
      await throwDart(34, 46);  // the result is up for 4 s before the game starts: the picture is taken inside that
      if (!await waitFor('.bullup .pcard.win', 1000)) throw new Error('the two darts did not settle the bull-off');
    },
    settings: async () => { await load(); await clickSel('[data-nav="settings"]'); await waitFor('.setpage'); await sleep(600); },
    about: async () => {
      await load(); await clickSel('[data-nav="settings"]'); await waitFor('.setpage');
      await clickSel('[data-sopen="about"], [data-stab="about"]'); await sleep(800);
    },
    help: async () => { await load(); await clickSel('[data-nav="settings"]'); await waitFor('.setpage'); await clickSel('[data-sopen="help"], [data-stab="help"]'); await sleep(800); },
    whatsnew: async () => { await load(); await clickSel('[data-nav="settings"]'); await waitFor('.setpage'); await clickSel('[data-sopen="whatsnew"], [data-stab="whatsnew"]'); await sleep(800); },
    updated: async () => {  // the post-update dialog, from a faked /api/update
      fakeUpdate = true;
      await send('Page.navigate', { url: BASE + '/' }); await sleep(1500);
      await ev(`localStorage.setItem('welcomed', JSON.stringify({camera:false})); localStorage.setItem('installDismissed', '1'); localStorage.removeItem('match'); localStorage.setItem('releaseSeen', '2.2')`);
      await send('Page.reload');
      if (!await waitFor('.releaseask', 10000)) { fakeUpdate = false; throw new Error('no post-update dialog'); }
      fakeUpdate = false; await sleep(600);
    },
    stats: async () => { await load(); await nav('players'); await sleep(1500); },
    cameras: async () => { await load(); await clickSel('[data-nav="cameras"]'); await sleep(1500); },
    first: async () => { await toPlay(); await vsBot(['Sam', 'Alex']); await clickSel('[data-act="start"]'); await waitFor('.firstask'); },
    quit: async () => { await toGame(); await clickSel('.game [data-act="quit"]'); await waitFor('.quitask'); },
    view: async () => { await toGame(); await clickSel('.game [data-act="view-open"]'); await waitFor('.view-sheet'); },
    // The next two need a second device or cameras: the app's own markup is put where the app puts it.
    boardask: async () => {
      await toGame();
      await ev(`import('/boardclaim.js').then(m => document.querySelector('.game .side').insertAdjacentHTML('beforeend', m.boardAskBanner(true)))`);
    },
    camsheet: async () => {
      await toGame();
      await ev(`import('/camchip.js').then(m => document.getElementById('app').insertAdjacentHTML('beforeend', m.camStatusSheet({ auto: true, lineup: [{ id: 1 }], cameras: [{ id: 0, name: 'Camera 1' }, { id: 1, name: 'Camera 2' }] })))`);
    },
    photos: async () => { await load(); await ev(`import('/screens/earned.js').then(m => m.askPhotos())`); await waitFor('.photoask'); },
    share: async () => { fakeShare = true; await load(); fakeShare = false; if (!await waitFor('[data-share]', 3000)) throw new Error('no sharing question'); },
    hubsheet: async () => {  // the Online "In Beta" sheet, behind the strip a player on the launch list has
      await load();
      if (!await waitFor('[data-hub="online-beta"]', 1000)) await clickSel('[data-hub="online-notify"]');
      await clickSel('[data-hub="online-beta"]'); await waitFor('.hub-sheet');
    },
    abandon: async () => {  // a tournament of two, then "Abandon tournament" (kept, so later runs find it going)
      await load(); await nav('tournament');
      if (!await waitFor('[data-act="tour-abandon"]', 1000)) {
        for (const name of ['Sam', 'Alex']) await clickText('[data-act="tour-pick"]:not(.on)', name);
        await clickSel('[data-act="tour-bot"]');  // three: the fewest a tournament takes
        await clickSel('[data-act="tour-draw"]');
        await clickSel('[data-act="tour-start"]');
      }
      await clickSel('[data-act="tour-abandon"]');
      if (!await waitFor('.abandonask')) throw new Error('no abandon question');
    },
  };

  const total = themes.length * sizes.length * screens.length;
  let n = 0, failed = 0;
  for (const th of themes) {
    await api('PUT', '/api/settings/settings', { value: { ...(await settingsNow()), theme: th } });
    const back = (await settingsNow()).theme;
    if (back !== th) throw new Error(`theme not saved: wanted ${th}, server has ${back}`);
    for (const [sname, W, H] of sizes) {
      await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: W < 600 });
      for (const sc of screens) {
        n++;
        fakeLink = null;
        try {
          await reach[sc]();
          await sleep(500);
          const cls = await ev('document.documentElement.className');
          if (cls !== 't-' + th) throw new Error(`theme class is "${cls}", wanted t-${th}`);
          const s = await send('Page.captureScreenshot', { format: 'png' });
          fs.writeFileSync(path.join(out, `${sc}-${th}-${sname}.png`), Buffer.from(s.data, 'base64'));
        } catch (e) { failed++; console.error(`FAILED ${sc}-${th}-${sname}: ${e.message}`); }
        console.log(`PROGRESS: shots ${n}/${total}`);
      }
    }
  }
  return failed;
}

let code = 1;
try { code = (await run()) ? 1 : 0; } catch (e) { console.error('error: ' + e.message); }
cleanup();
process.exit(code);
