// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The phone camera's own screen (Beta): its picture, lining it up with the
// board, and what it is doing. It is a sheet over the app rather than one of
// app.js's screens, because the camera's <video> has to stay alive while the
// game is played on the screens underneath (a video taken out of the page
// stops). The scoring itself is phonecam.js.

import { createPhoneCam, screenPoint, videoNormPoint, videoPoint } from './phonecam.js';
import { choices, createQueue, question } from './ask.js';
import { t } from './i18n.js';

const KEY = 'phonecam';  // this phone's calibration: kept on this device only, as another device's camera is elsewhere
export const MOUNT_UNLOCK_MS = 1200;  // long-press duration to unlock Mount lock

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// [headline, words, buttons] for each state. Buttons: [action, label, primary?]
const SAY = {
  loading: d => [t('Getting ready…'), t('Loading the vision code (step {step} of 3). The first time this downloads about 27 MB; after that it starts in a few seconds.', { step: d.step || 1 }), [['off', t('Stop using the phone camera')]]],
  denied: () => [t("The camera isn't allowed"), t("Allow this site to use the camera in the browser's settings, then try again."), [['retry', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  'no-camera': () => [t('No camera found'), t("The browser can't find a camera on this device. Try another browser, or score by tapping the board."), [['retry', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  busy: () => [t('The camera is busy'), t('Another app is using the camera. Close it, then try again.'), [['retry', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  lost: () => [t('The camera stopped'), t('The phone stopped the camera, perhaps while the app was in the background. Press Try again to start it.'), [['retry', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  error: () => [t('Something went wrong'), t('The phone camera stopped working. Press Try again. You can still score by tapping the board.'), [['retry', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  aim: () => [t('Line it up with the board'),
    t("Stand the phone to one side of the board, about level with it, with the whole board in the picture. Straight in front hides the dart's point behind its flight. Take the darts out, then press <b>Find the board</b>."),
    [['find', t('Find the board'), true], ['off', t('Stop using the phone camera')]]],
  twenty: () => [t('Tap the 20'), t('Tap anywhere inside the <b>20</b> segment on the picture. That shows which way up the board is. The board must have <b>no darts in it</b>.'), [['aim', t('Cancel')]]],
  finding: () => [t('Looking for the board…'), t('This takes a few seconds.'), []],
  failed: d => [t("Couldn't find the board"), t('{reason} Check the whole board is in the picture and well lit, with no darts in it.', { reason: esc(d.reason) }),
    [['find', t('Try again'), true], ['off', t('Stop using the phone camera')]]],
  // Found, but the picture will cost darts (phonevision.checks): say what to change.
  check: d => [t('Found the board, but…'), `${(d.checks || []).map(c => esc(c.text)).join('<br><br>')}`,
    [['find', t('Find the board again'), true], ['use', t('Use it anyway')]]],
  watching: () => [t('Ready to score'),
    t("The green lines should sit on the board's wires. If they don't, or the phone gets moved, find the board again. When it isn't sure of a dart it asks you."),
    [['close', t('Done'), true], ['find', t('Find the board again')], ['off', t('Stop using the phone camera')]]],
  unsettled: () => [t("The picture won't settle"),
    t('Something in the picture keeps changing: a flickering light, the camera refocusing, or the phone moving. Steady the phone and check the light.'),
    [['close', t('Done'), true], ['find', t('Find the board again')], ['off', t('Stop using the phone camera')]]],
  realigning: () => [t('Phone moved — realigning…'),
    t('Scoring is paused while the camera lines back up with the empty board.'),
    [['find', t('Find the board again'), true], ['off', t('Stop using the phone camera')]]],
  knocked: () => [t('The phone has moved'), t("The board isn't where it was in the picture. Take the darts out and find the board again."),
    [['find', t('Find the board again'), true], ['off', t('Stop using the phone camera')]]],
};

// onEvent(ev): a dart, takeout or removed, ready for the game. onChange(): its
// state changed (for the status line). store: app.js's {get, set}. inGame():
// is a game being played here (so a dart is worth asking about)? say(text):
// the caller, if sound is on. note(kind, detail): the trial's notes
// (track.js). undoLast(): take the game's last dart back out. dartCount(): how
// many darts the game has, to see when one is tapped in by hand.
export function createPhoneUi({ onEvent = () => {}, onChange = () => {}, store, inGame = () => false, say = () => {},
  note = () => {}, undoLast = () => {}, dartCount = () => 0, doc = globalThis.document, fetchFn = globalThis.fetch,
  makeCam = opts => createPhoneCam(opts), mountUnlockMs = MOUNT_UNLOCK_MS }) {
  let cam = null, sheet = null, view = null, video = null, canvas = null, reticle = null, optics = null, guide = null;
  let panel = null, banner = null, mountLockEl = null;
  let toastTimer = 0, reticleTimer = 0, watchGame = 0, waitTap = 0, unlockTimer = 0, nudgeTimer = 0;
  let state = 'off', detail = {}, lines = null, offered = null, pending = null;  // pending: found, waiting on "Use it anyway"
  let bannerDismissed = false, mountLocked = false, guideOpen = false;
  const STOPPED = ['denied', 'no-camera', 'busy'];  // never got going: as good as off
  const LIVE_STATES = ['aim', 'watching', 'unsettled', 'realigning', 'failed', 'check', 'knocked'];
  const GUIDE_STATES = ['aim', 'failed', 'check', 'watching', 'unsettled', 'knocked'];
  const AUTO_UNLOCK_STATES = ['off', 'lost', 'error', 'denied', 'no-camera', 'busy'];
  // One saved before the board's picture was kept with it (anchor) can't be
  // lined up with, so a phone shaken on its stand would score in the wrong
  // place: the board is found again, once.
  let calibration = store.get(KEY, null)?.calibration ?? null;
  if (calibration && !calibration.anchor) calibration = null;

  const sheetOpen = () => Boolean(sheet && !sheet.classList.contains('tucked'));

  const set = (s, d = {}) => {
    const prev = state;
    state = s; detail = d;
    if (!GUIDE_STATES.includes(s)) guideOpen = false;
    if ((s === 'realigning' || s === 'knocked') && prev !== s) bannerDismissed = false;
    if (AUTO_UNLOCK_STATES.includes(s) && mountLocked) setMountLock(false);
    draw();
    syncBanner();
    onChange();
  };

  function build() {
    sheet = doc.createElement('div');
    sheet.className = 'phonesheet tucked';
    sheet.innerHTML = `<div class="ps-top"><b>${t('Phone camera')}</b><span class="beta" title="${esc(t('Still being tried out: it will get some darts wrong'))}">Beta</span>
        <button class="ghost" data-ps="close">${t('Close')}</button></div>
      <div class="ps-view"><video playsinline muted autoplay></video><canvas></canvas><div class="ps-reticle" hidden></div></div>
      <div class="ps-optics" hidden></div>
      <div class="ps-guide" hidden></div>
      <div class="ps-say"></div>`;
    doc.body.appendChild(sheet);
    view = sheet.querySelector('.ps-view');
    video = sheet.querySelector('video');
    canvas = sheet.querySelector('canvas');
    reticle = sheet.querySelector('.ps-reticle');
    optics = sheet.querySelector('.ps-optics');
    guide = sheet.querySelector('.ps-guide');
    sheet.addEventListener('click', e => {
      const b = e.target.closest('[data-ps]');
      if (b) return act(b.dataset.ps);
      if (e.target === canvas) {
        if (state === 'twenty') return tapped(e.clientX, e.clientY);
        if (LIVE_STATES.includes(state)) return focusTapped(e.clientX, e.clientY);
      }
    });
    globalThis.addEventListener?.('resize', drawLines);
    video.addEventListener('loadedmetadata', drawLines);
  }

  function draw() {
    if (!sheet) return;
    const [head, text, acts] = (SAY[state] || SAY.aim)(detail);
    sheet.querySelector('.ps-say').innerHTML = `<b class="ps-head">${head}</b><p class="dim">${text}</p>
      <div class="row">${acts.map(([a, l, p]) => `<button class="${p ? 'primary' : ''}" data-ps="${a}">${l}</button>`).join('')}</div>`;
    sheet.classList.toggle('tapping', state === 'twenty');
    if (!LIVE_STATES.includes(state)) hideReticle();
    drawOptics();
    drawGuide();
    drawLines();
    syncBanner();
  }

  function syncBanner() {
    const showIt = !sheetOpen() && (state === 'realigning' || state === 'knocked') && !bannerDismissed;
    if (!showIt) {
      if (banner) banner.hidden = true;
      return;
    }
    if (!banner) {
      banner = doc.createElement('div');
      banner.className = 'shiftbanner';
      doc.body.appendChild(banner);
      banner.addEventListener('click', e => {
        const b = e.target?.closest?.('[data-sb]');
        if (!b) return;
        if (b.dataset.sb === 'relineup') {
          if (mountLocked) setMountLock(false);
          show();
          act('find');
        } else if (b.dataset.sb === 'dismiss') {
          bannerDismissed = true;
          syncBanner();
        }
      });
    }
    banner.innerHTML = state === 'realigning'
      ? `<span class="beta">Beta</span><span>${t('Phone moved — realigning…')}</span><button data-sb="relineup">${t('Re-lineup')}</button>`
      : `<span class="beta">Beta</span><span>${t('Phone moved — scoring paused')}</span><button class="primary" data-sb="relineup">${t('Re-lineup')}</button><button class="ghost" data-sb="dismiss">${t('Dismiss')}</button>`;
    banner.hidden = false;
  }

  function setMountLock(on) {
    const want = Boolean(on);
    clearTimeout(unlockTimer); unlockTimer = 0;
    clearTimeout(nudgeTimer); nudgeTimer = 0;
    mountLocked = want;
    if (want) {
      tuck();
      if (!mountLockEl) {
        mountLockEl = doc.createElement('div');
        mountLockEl.className = 'mountlock';
        mountLockEl.innerHTML = `<div class="mountlock-pill"><span class="beta">Beta</span><span>${t('Mount lock on')}</span><button class="ml-unlock" data-ml="unlock">${t('Hold to unlock')}</button></div>`;
        doc.body.appendChild(mountLockEl);
        const pill = () => mountLockEl.querySelector('.mountlock-pill');
        const unlockBtn = () => mountLockEl.querySelector('[data-ml="unlock"]');
        const cancelHold = () => {
          if (unlockTimer) { clearTimeout(unlockTimer); unlockTimer = 0; }
          unlockBtn()?.classList?.remove('holding');
        };
        const startHold = e => {
          e.preventDefault?.();
          e.stopPropagation?.();
          clearTimeout(unlockTimer);
          unlockBtn()?.classList?.add('holding');
          unlockTimer = setTimeout(() => {
            unlockTimer = 0;
            setMountLock(false);
          }, mountUnlockMs);
        };
        const blockTap = e => {
          if (e.target?.closest?.('[data-ml="unlock"]')) return;
          e.preventDefault?.();
          e.stopPropagation?.();
          const p = pill();
          if (p) {
            p.classList.remove('ml-nudge');
            void p.offsetWidth;
            p.classList.add('ml-nudge');
            clearTimeout(nudgeTimer);
            nudgeTimer = setTimeout(() => p.classList.remove('ml-nudge'), 450);
          }
        };
        mountLockEl.addEventListener('contextmenu', e => e.preventDefault?.());
        mountLockEl.addEventListener('click', blockTap);
        for (const ev of ['pointerdown', 'touchstart', 'mousedown']) {
          mountLockEl.addEventListener(ev, e => {
            if (e.target?.closest?.('[data-ml="unlock"]')) startHold(e);
            else blockTap(e);
          });
        }
        for (const ev of ['pointerup', 'pointercancel', 'pointerleave', 'touchend', 'touchcancel', 'mouseup']) {
          mountLockEl.addEventListener(ev, cancelHold);
        }
      }
      mountLockEl.hidden = false;
    } else if (mountLockEl) {
      mountLockEl.hidden = true;
      mountLockEl.querySelector('[data-ml="unlock"]')?.classList?.remove('holding');
      mountLockEl.querySelector('.mountlock-pill')?.classList?.remove('ml-nudge');
    }
    drawOptics();
    onChange();
  }

  function hideReticle() {
    clearTimeout(reticleTimer);
    reticleTimer = 0;
    if (reticle) { reticle.hidden = true; reticle.classList.remove('active'); }
  }

  function drawOptics() {
    if (!optics) return;
    if (!LIVE_STATES.includes(state) || !cam?.capabilities) {
      optics.hidden = true;
      optics.innerHTML = '';
      return;
    }
    const caps = cam.capabilities();
    const parts = [];
    if (['watching', 'unsettled'].includes(state)) {
      parts.push(`<button class="ps-opt${mountLocked ? ' on' : ''}" data-ps="mount-lock" aria-pressed="${mountLocked}">${t('Mount lock')}</button>`);
    }
    if (caps.canFocusLock) {
      parts.push(`<button class="ps-opt${caps.focusLocked ? ' on' : ''}" data-ps="focus-lock" aria-pressed="${caps.focusLocked}">${t('Focus lock')}</button>`);
    }
    if (caps.canExposureLock) {
      parts.push(`<button class="ps-opt${caps.exposureLocked ? ' on' : ''}" data-ps="exposure-lock" aria-pressed="${caps.exposureLocked}">${t('Exposure lock')}</button>`);
    }
    if (caps.canTapFocus && ['aim', 'watching', 'unsettled'].includes(state)) {
      parts.push(`<span class="ps-opt-note">${t('Tap the board preview to focus')}</span>`);
    }
    if (!caps.canFocusLock && !caps.canExposureLock && !caps.canTapFocus) {
      parts.push(`<span class="ps-opt-note">${t('Focus and exposure lock are not available in this browser. Keep steady lighting and avoid moving in front of the lens.')}</span>`);
    } else if (!caps.canFocusLock && (caps.canExposureLock || caps.canTapFocus)) {
      parts.push(`<span class="ps-opt-note">${t('Focus lock is not available in this browser.')}</span>`);
    }
    optics.innerHTML = parts.join('');
    optics.hidden = parts.length === 0;
  }

  function drawGuide() {
    if (!guide) return;
    if (!GUIDE_STATES.includes(state)) {
      guide.hidden = true;
      guide.innerHTML = '';
      return;
    }
    guide.innerHTML = `<button class="ps-guide-toggle ghost" data-ps="guide" aria-expanded="${guideOpen}">${guideOpen ? t('Hide setup tips') : t('Mount & setup tips')}</button>
      <div class="ps-guide-body"${guideOpen ? '' : ' hidden'}>
        <b>${t('Stable phone setup')} <span class="beta">Beta</span></b>
        <ul>
          <li>${t('<b>Mount & angle:</b> Use a steady tripod, clamp, or shelf 1–1.5 m away, roughly level with the bull and 30–45° to one side so the whole double ring is visible.')}</li>
          <li>${t('<b>Lighting:</b> Light the board evenly with no flicker; avoid lamps or windows shining into the lens.')}</li>
          <li>${t('<b>Lock it in:</b> Tap the board preview to focus, enable <b>Focus lock</b> / <b>Exposure lock</b> if available, and use <b>Mount lock</b> once lined up.')}</li>
          <li>${t('<b>Stay hands-free:</b> Turn on <b>Mount lock</b>, switch on the <b>voice caller</b>, or cast scores to <b>TV view</b> on a second screen so you rarely need to touch the mounted phone. For a separate phone or tablet scoreboard at the oche with fixed cameras, use the desktop app on a computer.')}</li>
        </ul>
      </div>`;
    guide.hidden = false;
  }

  async function focusTapped(clientX, clientY) {
    const caps = cam?.capabilities?.();
    if (!caps?.canTapFocus || !canvas || !video?.videoWidth) return;
    const rect = canvas.getBoundingClientRect();
    const norm = videoNormPoint(rect, video.videoWidth, video.videoHeight, clientX, clientY);
    if (!norm) return;
    if (reticle) {
      const box = view?.getBoundingClientRect?.() || rect;
      reticle.style.left = `${Math.round(clientX - box.left)}px`;
      reticle.style.top = `${Math.round(clientY - box.top)}px`;
      reticle.hidden = false;
      reticle.classList.remove('active');
      void reticle.offsetWidth;
      reticle.classList.add('active');
      clearTimeout(reticleTimer);
      reticleTimer = setTimeout(hideReticle, 1200);
    }
    await cam.tapToFocus(norm[0], norm[1]);
    drawOptics();
  }

  // The found board's rings and wires over the picture, in green.
  function drawLines() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect(), dpr = globalThis.devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr); canvas.height = Math.round(rect.height * dpr);
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!lines || !calibration || !video.videoWidth || !['watching', 'unsettled'].includes(state)) return;
    const [cw] = calibration.size, k = video.videoWidth / cw;
    const box = { left: 0, top: 0, width: rect.width, height: rect.height };
    ctx.strokeStyle = '#3ddc84'; ctx.lineWidth = 1.5 * dpr;
    for (const line of lines) {
      ctx.beginPath();
      line.forEach(([x, y], i) => {
        const [sx, sy] = screenPoint(box, video.videoWidth, video.videoHeight, x * k, y * k);
        ctx[i ? 'lineTo' : 'moveTo'](sx * dpr, sy * dpr);
      });
      ctx.stroke();
    }
  }

  // ---------- asking which bed ----------
  const queue = createQueue({ onPass: passed, onAsk: ask });

  // What the camera saw. Outside a game nothing is asked (the bull-off goes by
  // where the dart is, not which bed).
  function seen(ev) {
    if (!queue.holding()) hideToast();
    if (!inGame()) { queue.clear(); hidePanel(); return onEvent(ev); }
    queue.add(ev);
  }

  function passed(ev) {
    onEvent(ev);
    if (ev.type === 'dart' && ev.odds && !ev.asked) showToast(ev);
  }

  function ask(ev) {
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'askpanel';
      doc.body.appendChild(panel);
      panel.addEventListener('click', e => {
        const b = e.target.closest('[data-pick]');
        if (b) picked(b.dataset.pick === 'else' ? null : choices(queue.current())[+b.dataset.pick]);
      });
    }
    panel.innerHTML = `<b class="ps-head">${t('Which bed?')}</b>
      <p class="dim">${t("The phone camera <span class=\"beta\">Beta</span> isn't sure where that dart landed.")}</p>
      <div class="row">${choices(ev).map((c, i) => `<button class="${i ? '' : 'primary'}" data-pick="${i}">${c.label}<span class="pct">${c.pct}%</span></button>`).join('')}
        <button class="ghost" data-pick="else">${t('Somewhere else')}</button></div>`;
    panel.hidden = false;
    say(question(ev));
    // Left the game with the question open: forget it.
    clearInterval(watchGame);
    watchGame = setInterval(() => { if (!inGame()) { queue.clear(); hidePanel(); } }, 1000);
  }

  function picked(choice) {
    const ev = queue.current();
    if (!ev) return hidePanel();
    note('asked', { odds: ev.odds, chose: choice && { seg: choice.seg, mult: choice.mult }, changed: !!ev.ask });
    hidePanel();
    if (choice) return queue.settle({ seg: choice.seg, mult: choice.mult, asked: true });
    // "Somewhere else": tapped in on the board, as without a camera. Darts the
    // camera saw after it wait until it is in, so the game keeps them in order.
    const had = dartCount();
    queue.settle(null);
    hint(t('Tap the board where that dart landed.'));
    clearInterval(waitTap);
    waitTap = setInterval(() => {
      if (!inGame()) { clearInterval(waitTap); hideToast(); return queue.clear(); }
      if (dartCount() > had) { clearInterval(waitTap); hideToast(); queue.release(); }
    }, 250);
  }

  function hidePanel() {
    clearInterval(watchGame);
    if (panel) panel.hidden = true;
  }

  // A dart it was sure of, for a few seconds: what it scored, and a way to change it.
  function showToast(ev) {
    let t = doc.querySelector('.asktoast');
    if (!t) {
      t = doc.createElement('div');
      t.className = 'asktoast';
      doc.body.appendChild(t);
      t.addEventListener('click', e => {
        if (!e.target.closest('[data-change]') || !t.dart) return;
        const d = t.dart;
        hideToast();
        undoLast();
        queue.add({ ...d, ask: true });
      });
    }
    t.dart = ev;
    t.hidden = false;
    if (!ev) return;
    const top = choices(ev)[0];
    toastEl.innerHTML = `<span class="beta">Beta</span><span>${top.label}<span class="pct">${top.pct}%</span></span><button data-change>${t('Change')}</button>`;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 6000);
  }
  // Words in the toast's place, with nothing to press, until hideToast().
  function hint(text) {
    showToast(null);
    const t = doc.querySelector('.asktoast');
    t.innerHTML = `<span class="beta">Beta</span><span>${esc(text)}</span>`;
    clearTimeout(toastTimer);
  }
  function hideToast() {
    clearTimeout(toastTimer);
    const t = doc.querySelector('.asktoast');
    if (t) { t.hidden = true; t.dart = null; }
  }

  async function begin() {
    if (!cam) cam = makeCam({
      onEvent: seen,
      onStatus: status,
      onRealigned({ calibration: cal, lines: newLines }) {
        calibration = cal;
        store.set(KEY, { calibration: cal, savedAt: Date.now() });
        lines = newLines;
        syncBanner();
        drawLines();
      },
    });
    try {
      await cam.open(video);
    } catch (e) {
      if (state !== 'denied' && state !== 'no-camera') { console.error('phone camera:', e); set('error'); }
      return;
    }
    if (calibration) return watch(calibration);
    set('aim');
  }

  async function watch(cal) {
    try {
      await cam.start(cal);
      lines = await cam.outline(cal);
      set('watching');
    } catch (e) { console.error('phone camera:', e); set('error'); }
  }

  function status(s, d) {
    if (['loading', 'denied', 'no-camera', 'busy', 'unsettled', 'realigning', 'knocked', 'lost', 'error'].includes(s)) set(s, d);
    else if (s === 'watching' && ['unsettled', 'watching', 'realigning'].includes(state)) set('watching');
  }

  async function tapped(x, y) {
    const pt = videoPoint(canvas.getBoundingClientRect(), video.videoWidth, video.videoHeight, x, y);
    if (!pt) return;
    set('finding');
    let r;
    try { r = await cam.calibrate(pt); } catch (e) { console.error('phone camera:', e); r = { ok: false, reason: '' }; }
    if (!r?.ok) {
      note('calibrated', { ok: false, how: 'phone', why: r?.reason ?? null });
      return set('failed', { reason: r?.reason });
    }
    if (r.checks?.length) {
      note('phone-check', { kinds: r.checks.map(c => c.kind) });
      pending = r.calibration;
      return set('check', { checks: r.checks });
    }
    use(r.calibration);
  }

  function use(cal) {
    pending = null;
    note('calibrated', { ok: true, how: 'phone' });
    calibration = cal;
    store.set(KEY, { calibration, savedAt: Date.now() });
    watch(calibration);
  }

  // Out of the way, not display:none: some phones stop a video that isn't drawn.
  function tuck() { guideOpen = false; hideReticle(); sheet?.classList.add('tucked'); syncBanner(); }

  function show() {
    if (!sheet) build();
    sheet.classList.remove('tucked');
    draw();
  }

  function act(a) {
    if (a === 'close') return tuck();
    if (a === 'guide') { guideOpen = !guideOpen; drawGuide(); return; }
    if (a === 'retry') { set('loading', { step: 1 }); return begin(); }
    if (a === 'find') { guideOpen = false; hideReticle(); cam?.pause(); return set('twenty'); }  // nothing scored while the board is found again
    if (a === 'aim') return calibration ? watch(calibration) : set('aim');
    if (a === 'use') return pending ? use(pending) : set('aim');
    if (a === 'mount-lock') { setMountLock(!mountLocked); return; }
    if (a === 'focus-lock') {
      const caps = cam?.capabilities?.();
      if (caps?.canFocusLock) cam.setFocusLock(!caps.focusLocked).then(drawOptics);
      return;
    }
    if (a === 'exposure-lock') {
      const caps = cam?.capabilities?.();
      if (caps?.canExposureLock) cam.setExposureLock(!caps.exposureLocked).then(drawOptics);
      return;
    }
    if (a === 'off') {
      guideOpen = false;
      hideReticle();
      cam?.stop();
      lines = null;
      tuck();
      set('off');
    }
  }

  // ---------- reporting a dart it got wrong ----------
  function reportBox(app) {
    const box = doc.body.appendChild(doc.createElement('div'));
    box.className = 'report';
    const show = html => { box.innerHTML = `<div class="report-in">${html}</div>`; };
    const close = `<div class="row"><button data-rep="close">${t('Close')}</button></div>`;
    show(`<h1>${t('Report a wrong score')} <span class="beta">Beta</span></h1>
      <p class="dim">${t("This sends the phone camera's last few pictures of the board to your account, to help put it right.")}</p>
      <label>${t('What should it have been?')} <input type="text" id="rep-expected" placeholder="${esc(t('T20, or: second dart not seen'))}" autocomplete="off"></label>
      <div class="row"><button class="primary" data-rep="send">${t('Send report')}</button><button data-rep="close">${t('Cancel')}</button></div>`);
    box.addEventListener('click', async e => {
      const b = e.target.closest('[data-rep]');
      if (!b) return;
      if (b.dataset.rep === 'close') return box.remove();
      const expected = box.querySelector('#rep-expected')?.value || '';
      show(`<p class="dim">${t('Sending…')}</p>`);
      try {
        const made = await cam.report(app, expected);
        const r = await fetchFn(new URL(`./api/phone/reports/${encodeURIComponent(made.id)}`, import.meta.url), {
          method: 'POST', body: made.zip, credentials: 'same-origin', headers: { 'Content-Type': 'application/zip' } });
        if (r.status === 413) return show(`<p class="warn">${t('There is no room left for reports.')}</p>${close}`);
        if (!r.ok) throw new Error(`the site said ${r.status}`);
        note('report', { phone: true });
        show(`<h1>${t('Report sent')}</h1><p class="dim">${t('Thank you: it helps make the phone camera better.')}</p>${close}`);
      } catch (err) {
        console.error('report:', err);
        show(`<p class="warn">${t("The report wasn't sent. Check your connection and report it again.")}</p>${close}`);
      }
    });
    box.querySelector('#rep-expected')?.focus();
  }

  return {
    // The camera's picture as it is now, while it is scoring: for a picture of the board
    // kept with an achievement (screens/earned.js). null when this phone's camera is not in use.
    video: () => (cam?.watching() && video?.videoWidth ? video : null),

    // A dart was scored wrongly: report what the camera saw (app: about the game).
    report: app => (cam?.watching() ? reportBox(app) : undefined),

    // Whether to offer it here: a browser that gives pages the camera, on a
    // secure page, with the vision code on the server (tools/fetch_pyodide.py).
    async offered() {
      if (offered !== null) return offered;
      if (!makeCam().supported()) return (offered = false);
      const url = new URL('./vision/pyodide/pyodide.mjs', import.meta.url);
      try { offered = (await fetchFn(url, { method: 'HEAD' })).ok; } catch { offered = false; }
      // Offline, but loaded before: the service worker kept it (sw.js).
      if (!offered) offered = !!(await globalThis.caches?.match(url).catch(() => null));
      return offered;
    },
    offeredNow: () => offered === true,

    // Open its screen, starting the camera the first time.
    open() {
      show();
      if (state === 'off' || STOPPED.includes(state) || state === 'lost' || state === 'error') { set('loading', { step: 1 }); begin(); }
    },

    on: () => state !== 'off' && !STOPPED.includes(state),
    scoring: () => state === 'watching' || state === 'unsettled',
    mountLocked: () => mountLocked,
    setMountLock,

    // For the status line, with the Beta label; '' when it isn't on.
    statusText() {
      if (state === 'off') return '';
      if (state === 'watching') return t('Auto-scoring · phone camera (Beta)');
      if (state === 'unsettled') return t("Phone camera (Beta) · picture won't settle");
      if (state === 'realigning') return t('Phone camera (Beta) · realigning…');
      if (state === 'knocked') return t('Phone camera (Beta) · find the board again');
      if (state === 'lost' || state === 'error') return t('Phone camera (Beta) · stopped: open it to start again');
      return t('Phone camera (Beta) · not lined up');
    },
  };
}
