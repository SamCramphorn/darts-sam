// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Cameras screen: the cameras at home (adding, removing, calibrating) and,
// on the hosted site, pairing with the computer they are plugged into.

import {
  $app, account, api, call, cameraCount, data, esc, fit, pageFoot, pageHead, phone, refreshStatus,
  pairStore, screen, setCameraCount, setScreen, settings, tracker
} from '../app.js';
import { camerasAligned } from '../camchip.js';
import { claimPairCode } from '../pairkeep.js';
import { switchRow } from './settings.js';
import { renderLanding } from './landing.js';
import { t, tp } from '../i18n.js';
import { guestWall } from './guest.js';
import { linkRow, refreshLink } from './linkflow.js';
import { omni, omniPanel, paintOmni } from '../omni.js';

// ---------- cameras & calibration ----------
// A screen of its own. First every camera side by side, each picture with its
// green lines, which camera goes in each place, and the settings they share
// (picture size, frames a second, standby). A tap on a picture opens that one
// by itself: its picture large, and beside it the one thing it needs next
// (lining up with the board, a tap on the picture, nothing: it is ready).
// Adding a camera is a step aside from both.
export const camScreen = {
  guided: false,  // connecting an auto-scorer from signup
  calib: {},  // camera id -> points tapped so far
  calibSel: null,  // selected point index during manual 4-point calibration
  autoCal: null,  // camera id waiting for a tap on the 20, for auto-calibration
  number: 20,  // ...or on this number, when that camera can't see the 20
  calibNote: '',  // how the last calibration went
  calibFailed: false,  // ...and whether that was badly
  shown: 0,  // the camera on screen
  one: false,  // that camera by itself; false: all of them side by side
  finding: null,  // the camera id finding the board, side by side
  adding: false,  // "Add a camera" is open
  first: false,  // ...opened by the desktop app's first screens: asked as if there were no camera yet
  note: '',  // why the cameras could not be changed
  step: '',  // adding one: '' which kind, then 'usb' or 'phone'
  controlsOpen: false,  // per-camera picture & crop controls panel
  fromGame: null,  // opened from a game: {depth} of its history entry (app.js)
};
let calibBusy = false;  // the server is looking for the board in a camera's picture
let camSearch = false;  // the server is looking for its cameras again
export let camStatus = null;  // what the server last said about its cameras
let camAddress = '';  // an address typed into "Add a phone", kept while it is refused
// The way back to the game Cameras was opened from (the guest's wall has it too).
const backToGame = () => camScreen.fromGame
  ? `<div class="row cams-back"><button class="primary" data-act="cam-back">‹ ${t('Back to game')}</button></div>` : '';
export async function renderCameras() {
  if (account.locked) return renderLanding();
  if (account.guest) return guestWall('cameras', backToGame);
  setScreen('cameras');
  if (!document.querySelector('.cams-page .camstage, .cams-page .camsetup')) drawCameras(undefined);  // something to look at meanwhile
  if (account.hosted && account.account) await account.refresh().catch(() => {});  // are their cameras connected?
  if (!account.hosted) await refreshLink();  // the helper's own page: its row (linkflow.js)
  let status = null;
  try { status = await api('/status', 'GET', undefined, 6000); } catch { /* no server, or no cameras connected */ }
  if (account.hosted) await phone.offered();
  if (screen !== 'cameras') return;
  drawCameras(status);
}
function setupGuide(status, cams) {
  if (!camScreen.guided || status === undefined) return '';
  const desktop = !account.hosted;
  const adding = camScreen.adding || !cams.length;
  const ready = !adding && camerasAligned(status);
  const step = !desktop && !status ? 1 : adding ? 2 : ready ? 4 : 3;
  const hint = [
    account.helper || pairWaiting ? t('Waiting for your cameras…') : t('Pair your computer using the code below.'),
    camScreen.step === 'usb' ? t('Plug in your USB camera') : t('Choose how your cameras connect.'),
    cams.some(c => !c.ok) ? t('No picture. Check it is plugged in.') : t('Clear the board. Open each camera and choose Find the board.'),
    t('Try a few darts and check the scores. Use Undo to correct a dart.'),
  ][step - 1];
  return `<div class="setup-guide">
    <div><b>${desktop ? t('Auto-scoring · {n} of 3', { n: step - 1 }) : t('Auto-scoring · {n} of 4', { n: step })}</b> · ${hint}</div>
    ${ready ? `<button class="primary" data-act="guided-practice">${t('Start 15-dart practice')}</button>` : ''}
    <button class="link" data-act="feature-tour">${t('Take a quick tour')}</button>
    ${desktop && !ready ? `<button class="link" data-act="guided-manual">${t('No camera: score by tapping the board')}</button>` : ''}
    <button class="link" data-act="home">${ready ? t('Done') : t('Not now')}</button>
  </div>`;
}

export function drawCameras(status) {
  const cams = status?.cameras ?? [];
  const cam = cams.find(c => c.id === camScreen.shown) ?? cams[0];
  const wait = text => `<p class="dim camwait">${text}</p>`;
  if (status) { camStatus = status; syncKnocked(status); }
  $app.innerHTML = `<div class="page cams-page">
    ${pageHead('cameras')}
    ${backToGame()}
    ${setupGuide(status, cams)}
    ${camSearch ? wait(t('Looking for cameras…'))
      : status === undefined ? wait(account.hosted ? t('Looking for your cameras…') : t('Looking for cameras…'))
      : account.hosted && !status ? hostedCameras()
      : !status ? `${wait(t("The cameras aren't answering. You can still score by tapping the board."))}
    <div class="row"><button data-act="pair-retry">${t('Try again')}</button></div>`
      : camScreen.adding || !cam || omni.ip ? camSetup(status, cam) : camScreen.one ? camPanel(status, cams, cam) : camGrid(status, cams)}
    ${pageFoot('cameras')}
  </div>`;
  refreshStatus();
  paintOmni();
  fit();
  watchUsb(status);
  liveTiles();
}

// Startup USB swap banner shown when any camera's picture matches another camera's saved anchor.
export function swapBanner(cams) {
  const swapped = (cams ?? []).filter(c => c.diagnostics?.swap);
  if (!swapped.length) return '';
  return `<div class="camswap"><p class="warn">${t('Some USB cameras appear swapped since their last line-up. Check each picture and line them up again if needed.')}</p></div>`;
}

// Compact per-camera diagnostic strip on grid tiles (FPS + dart agreement once warmed up).
export function camDiagStrip(c) {
  if (!c?.ok || !c.diagnostics) return '';
  const { fps, accuracy } = c.diagnostics;
  const parts = [];
  if (fps) {
    const cls = fps.status === 'bad' ? 'bad' : fps.status === 'warn' ? 'warn' : '';
    parts.push(`<span class="${cls}">${esc(t('{fps} fps', { fps: fps.actual }))}</span>`);
  }
  if (accuracy && accuracy.status !== 'warming') {
    const cls = accuracy.status === 'bad' ? 'bad' : accuracy.status === 'warn' ? 'warn' : '';
    const label = accuracy.agree_pct != null
      ? t('{pct}% agree', { pct: accuracy.agree_pct })
      : t('{pct}% seen', { pct: accuracy.seen_pct });
    parts.push(`<span class="${cls}">${esc(label)}</span>`);
  }
  return parts.length ? `<div class="camdiag">${parts.join('<span class="sep"> · </span>')}</div>` : '';
}

// Ledger-style per-camera health block in single-camera view.
export function camHealthPanel(cam, cams) {
  if (!cam?.ok) return '';
  const d = cam.diagnostics ?? {};
  const multi = (cams ?? []).filter(c => c.points).length >= 2;
  // Frame rate
  let fpsVal = t('Measuring…'), fpsCls = '', fpsHint = '';
  if (d.fps) {
    fpsVal = t('{actual} / {target} fps', { actual: d.fps.actual, target: d.fps.target });
    fpsCls = d.fps.status === 'ok' ? 'ok' : d.fps.status;
    if (d.fps.status === 'bad' && d.fps.reason === 'usb_bandwidth') {
      fpsHint = t('Too slow for reliable scoring. Try plugging cameras into separate USB ports instead of one hub.');
    } else if (d.fps.status === 'bad' || d.fps.status === 'warn') {
      fpsHint = t('Frame rate is below target. Check lighting or USB connection.');
    }
  }
  // Dart agreement
  let accVal = t('Not enough darts yet'), accCls = '', accHint = '';
  if (!multi) {
    accVal = t('Needs 2+ cameras');
  } else if (d.accuracy) {
    if (d.accuracy.status === 'warming') {
      accVal = t('Not enough darts yet ({n}/5)', { n: d.accuracy.darts });
    } else {
      accVal = d.accuracy.agree_pct != null
        ? t('{agree}% agree · {seen}% seen', { agree: d.accuracy.agree_pct, seen: d.accuracy.seen_pct })
        : t('{seen}% seen', { seen: d.accuracy.seen_pct });
      if (d.accuracy.mean_err_mm != null) accVal += ` (${t('{mm} mm avg', { mm: d.accuracy.mean_err_mm })})`;
      accCls = d.accuracy.status === 'ok' ? 'ok' : d.accuracy.status;
      if (d.accuracy.status === 'bad' || d.accuracy.status === 'warn') {
        accHint = t('This camera often disagrees with the others. Check focus, lighting, or line it up again.');
      }
    }
  }
  // Alignment
  let alignVal = t('Not lined up'), alignCls = '', alignHint = '';
  if (d.swap) {
    alignVal = t('Swapped');
    alignCls = 'bad';
    alignHint = t('Matches {other} from the last line-up.', { other: d.swap.matched_label || d.swap.matched_name });
  } else if (cam.health) {
    alignVal = cam.health.reason === 'moved_far' ? t('Moved far') : t('Knocked');
    alignCls = 'bad';
    if (cam.health.shift_mm != null) alignHint = t('Shifted about {mm} mm.', { mm: cam.health.shift_mm });
  } else if (cam.needs_lineup) {
    alignVal = t('Needs check');
    alignCls = 'warn';
  } else if (cam.points) {
    alignVal = t('Steady');
    alignCls = 'ok';
  }
  const row = (label, val, cls, hint) => `<div class="camhealth-row">
    <div class="camhealth-line"><span class="dim">${esc(label)}</span><b class="${cls}">${esc(val)}</b></div>
    ${hint ? `<p class="camhealth-hint ${cls}">${esc(hint)}</p>` : ''}
  </div>`;
  return `<div class="camhealth">
    ${row(t('Frame rate'), fpsVal, fpsCls, fpsHint)}
    ${row(t('Dart agreement'), accVal, accCls, accHint)}
    ${row(t('Alignment'), alignVal, alignCls, alignHint)}
  </div>`;
}

// Side by side: every camera's picture, kept fresh while it shows.
function camGrid(status, cams) {
  const all = [...cams.map(c => ({ name: c.name, label: c.label })), ...(status.off ?? [])];
  const place = c => status.fixed ? `<b>${esc(c.label)}</b>`
    : `<label class="pick"><select class="plain" data-place="${c.id}" aria-label="${esc(t('Camera in this place'))}">
      ${all.map(o => `<option value="${esc(o.name)}" ${o.name === c.name ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      <option value="">${t('None (switch it off)')}</option></select></label>`;
  const tile = c => {
    const busy = camScreen.finding === c.id;
    const sw = c.diagnostics?.swap;
    const fpsBad = c.diagnostics?.fps?.status === 'bad';
    const [look, text] = !c.ok ? ['bad', status.resting ? t('Resting. Waking up…') : t('No picture. Check it is plugged in.')]
      : busy ? ['', t('Looking for the board…')]
      : sw ? ['bad', t('Looks swapped with {other}', { other: esc(sw.matched_label || sw.matched_name) })]
      : c.health ? ['bad', c.health.reason === 'moved_far' ? t('Moved a long way: line it up again') : t('Looks knocked: line it up again')]
      : c.points && c.needs_lineup ? ['now', t('Line it up again: tap the 20')]
      : fpsBad ? ['bad', c.diagnostics.fps.reason === 'usb_bandwidth' ? t('Very low frame rate — check USB hub') : t('Very low frame rate')]
      : c.points ? ['ok', t('Ready to score')] : ['now', t('Not lined up yet: tap the picture')];
    return `<div class="camtile ${look}">
      <button class="camshot" data-showcam="${c.id}" title="${esc(t('Open this camera by itself'))}">${c.ok
        ? `<img data-live="${c.id}" src="/api/cameras/${c.id}/snapshot.jpg?overlay=1&t=${Date.now()}" alt="${esc(c.label)}">`
        : `<span class="dim">${t('No picture')}</span>`}</button>
      <div class="camtilebar">${place(c)}${c.ok && !calibBusy ? `<button data-autocal="${c.id}">${t('Find the board')}</button>` : ''}</div>
      <p class="dim">${text}</p>${camDiagStrip(c)}</div>`;
  };
  const set = status.settings, ch = status.choices;
  const pick = (label, key, options) => `<label class="pick"><span>${label}</span><select data-camset="${key}">${options}</select></label>`;
  const opt = (value, text, on) => `<option value="${value}" ${on ? 'selected' : ''}>${text}</option>`;
  const detectorNames = { classic: t('Classic (fixed)'), nn: t('Trained model (Beta)') };
  const settingsRow = !set ? '' : `<div class="picks camset">
      ${pick(t('Picture size'), 'size', ch.sizes.map(([w, h]) => opt(`${w}x${h}`, `${w} × ${h}`, w === set.width && h === set.height)).join(''))}
      ${pick(t('Frames a second'), 'fps', ch.rates.map(r => opt(r, r, r === set.fps)).join(''))}
      ${pick(t('Rest the cameras after'), 'standby', ch.standby.map(m => opt(m, m ? t('{m} minutes unused', { m }) : t('Never'), m === set.standby)).join(''))}
      ${(ch.detectors?.length ?? 0) > 1 ? pick(t('Dart detection'), 'detector', ch.detectors.map(d => opt(d, detectorNames[d] ?? d, d === set.detector)).join('')) : ''}
    </div>`;
  const lined = cams.filter(c => c.ok && c.points).length;
  return `
    ${swapBanner(cams)}
    ${camScreen.note ? `<p class="warn">${esc(camScreen.note)}</p>` : ''}
    <div class="camgrid">${cams.map(tile).join('')}</div>
    ${camScreen.calibNote ? `<p class="${camScreen.calibFailed ? 'warn' : 'dim'} camgridnote">${esc(camScreen.calibNote)}</p>` : ''}
    ${settingsRow}
    <div class="row camgridacts">
      ${lined > 1 ? (cams.some(c => c.needs_lineup || c.health)
        ? `<button class="primary" data-act="findall" ${calibBusy ? 'disabled' : ''}>${t('Find the board on all')}</button>`
        : `<button class="ghost" data-act="findall" data-ask="1" ${calibBusy ? 'disabled' : ''}>${t('Recalibrate all cameras')}</button>`) : ''}
      ${cams.some(c => c.points) && cams.some(c => c.ok) ? `<button data-act="reset">${t('Board is empty now')}</button>` : ''}
      ${status.fixed ? '' : `<button class="ghost camnew" data-act="camadd">${t('+ Add a camera')}</button>`}
    </div>
    ${cams.some(c => c.points) ? `<div class="camextra">${switchRow(t('Auto-calibrate on start'), autoStart(),
      `data-autostart="${autoStart() ? 'off' : 'on'}"`, t('Every camera finds the board again each time the app opens.'))}
      ${switchRow(t('Smart camera recalibration'), autoLowAcc(),
        `data-autolowacc="${autoLowAcc() ? 'off' : 'on'}"`, t('Cameras with persistent disagreement are adjusted after a match. Severe, consistent drift can trigger an earlier check. Moved cameras are always checked.'))}</div>` : ''}
    ${linkRow()}${account.hosted && account.helper ? `<div class="camextra">${unpairButton()}</div>` : ''}`;
}
// Each picture side by side is fetched again about once a second, the new one
// swapped in once it has loaded so nothing flickers.
let liveTimer = null;
function liveTiles() {
  clearTimeout(liveTimer);
  if (!document.querySelector('img[data-live]')) return;
  liveTimer = setTimeout(() => {
    if (!onCamerasTab()) return;
    for (const img of document.querySelectorAll('img[data-live]')) {
      const next = new Image();
      next.onload = () => { if (img.isConnected) img.src = next.src; };
      next.src = `/api/cameras/${img.dataset.live}/snapshot.jpg?overlay=1&t=${Date.now()}`;
    }
    liveTiles();
  }, 1000);
}
// The server's setting: each camera finds the board again as the server starts, if its board is empty.
function autoStart() { return camStatus?.settings?.auto_calibrate_on_start !== false; }
export async function setAutoStart(on) {
  await api('/cameras/auto-calibrate-on-start', 'POST', { on }).catch(() => {});
  drawCameras(await api('/status', 'GET', undefined, 4000).catch(() => camStatus));
}
function autoLowAcc() { return camStatus?.settings?.auto_calibrate_low_accuracy !== false; }
export async function setAutoLowAcc(on) {
  await api('/cameras/auto-calibrate-low-accuracy', 'POST', { on }).catch(() => {});
  drawCameras(await api('/status', 'GET', undefined, 4000).catch(() => camStatus));
}
// "Find the board on all": each camera that has been lined up finds it again,
// one after another (one never lined up needs a tap on its 20 first). `ask`: confirm first.
export async function findAll(ask) {
  if (ask && !confirm(t('Recalibrate all cameras?'))) return;
  const todo = (camStatus?.cameras ?? []).filter(c => c.ok && c.points);
  if (calibBusy || !todo.length) return;
  calibBusy = true; camScreen.calibNote = ''; camScreen.calibFailed = false;
  const missed = [];
  for (const cam of todo) {
    camScreen.finding = cam.id;
    if (onCamerasTab()) drawCameras(camStatus);
    try {
      const r = await api(`/cameras/${cam.id}/autocalibration`, 'POST', {}, 30000);
      tracker.track('calibrated', { ok: true, how: 'all', joins: r.joins, rms_px: r.rms_px, tapped: false });
    } catch (err) {
      missed.push(cam.label);
      tracker.track('calibrated', { ok: false, how: 'all', why: err.message, tapped: false });
    }
  }
  calibBusy = false; camScreen.finding = null;
  const n = todo.length - missed.length;
  camScreen.calibFailed = missed.length > 0;
  camScreen.calibNote = !missed.length ? t('Board found on {cams}.', { cams: n === 2 ? t('both cameras') : t('all {n} cameras', { n }) })
    : t(missed.length > 1
      ? "Couldn't find the board on {cams}, so they keep the line-up from before. Open it to try again or mark it by hand."
      : "Couldn't find the board on {cams}, so it keeps the line-up from before. Open it to try again or mark it by hand.", { cams: missed.join(', ') });
  if (onCamerasTab()) renderCameras();
}
// 1-tap camera re-lineup after physically rotating the board: opens Cameras and
// runs Find the board on all already-aligned cameras.
export async function relineCameras() {
  camScreen.one = false;
  camScreen.adding = false;
  camScreen.step = '';
  camScreen.note = '';
  await renderCameras();
  if (screen === 'cameras' && (camStatus?.cameras ?? []).some(c => c.ok && c.points)) {
    await findAll(false);
  }
}
// A camera chosen for a place side by side, or the picture size, rate or standby changed.
export function placeCamera(place, name) {
  return changeCameras('/cameras/place', { place, name: name || null });
}
export function cameraSettings() {
  const v = key => document.querySelector(`select[data-camset="${key}"]`)?.value;
  const [width, height] = (v('size') ?? '1280x720').split('x').map(Number);
  const detector = v('detector');
  return changeCameras('/cameras/settings', {
    width, height, fps: +v('fps'), standby: +v('standby'),
    ...(detector ? { detector } : {}),
  });
}

// What the server calls each picture setting, as the screen says it.
const CONTROL_WORDS = {
  auto_exposure: 'exposure', exposure: 'exposure level', auto_focus: 'focus', focus: 'focus distance',
  auto_wb: 'white balance', wb_temp: 'colour temperature', brightness: 'brightness', contrast: 'contrast', gain: 'gain',
};
function camControlsPanel(status, cam) {
  const ctrl = status.controls?.[cam.name] ?? {};
  const [expMin, expMax, expStep] = status.choices?.exposure ?? [-13, -1, 1];  // counted differently on each system
  const refused = (status.refused?.[cam.name] ?? []).map(k => CONTROL_WORDS[k] ? t(CONTROL_WORDS[k]) : k);
  const modePick = (label, key, val) => {
    const cur = val === true ? 'auto' : val === false ? 'manual' : 'default';
    return `<label class="pick"><span>${label}</span><select data-camctrl="${cam.id}" data-key="${key}" data-kind="tri">
      <option value="default" ${cur === 'default' ? 'selected' : ''}>${t('Camera default')}</option>
      <option value="auto" ${cur === 'auto' ? 'selected' : ''}>${t('Auto')}</option>
      <option value="manual" ${cur === 'manual' ? 'selected' : ''}>${t('Manual')}</option>
    </select></label>`;
  };
  const rangeRow = (label, key, min, max, step, val, unit = '') => {
    const shown = val == null ? t('Default') : `${val}${unit}`;
    return `<label class="camrange"><span>${label} <b class="muted">${shown}</b></span>
      <input type="range" min="${min}" max="${max}" step="${step}" value="${val ?? min}" data-camctrl="${cam.id}" data-key="${key}" data-kind="num"></label>`;
  };
  const usb = cam.kind === 'usb' ? `
    ${modePick(t('Exposure'), 'auto_exposure', ctrl.auto_exposure)}
    ${ctrl.auto_exposure === false ? rangeRow(t('Exposure level'), 'exposure', expMin, expMax, expStep, ctrl.exposure ?? Math.round((expMin + expMax) / 2)) : ''}
    ${modePick(t('Focus'), 'auto_focus', ctrl.auto_focus)}
    ${ctrl.auto_focus === false ? rangeRow(t('Focus distance'), 'focus', 0, 255, 5, ctrl.focus ?? 0) : ''}
    ${modePick(t('White balance'), 'auto_wb', ctrl.auto_wb)}
    ${ctrl.auto_wb === false ? rangeRow(t('Colour temp'), 'wb_temp', 2800, 6500, 100, ctrl.wb_temp ?? 4600, 'K') : ''}
    ${rangeRow(t('Brightness'), 'brightness', 0, 255, 5, ctrl.brightness)}
    ${rangeRow(t('Contrast'), 'contrast', 0, 255, 5, ctrl.contrast)}
    ${rangeRow(t('Gain'), 'gain', 0, 255, 5, ctrl.gain)}` : '';
  return `<details class="camctrl" data-camctrl-box="${cam.id}" ${camScreen.controlsOpen ? 'open' : ''}>
    <summary>${t('Picture & crop settings')}</summary>
    <div class="camctrl-body">
      ${usb}
      ${refused.length ? `<p class="warn small">${t('This camera did not take: {list}. Not every camera can be set from here.', { list: esc(refused.join(', ')) })}</p>` : ''}
      ${rangeRow(t('Digital zoom'), 'zoom', 1, 3, 0.1, Number(ctrl.zoom ?? 1).toFixed(1), '×')}
      ${Number(ctrl.zoom ?? 1) > 1.01 ? `
        ${rangeRow(t('Crop horizontal'), 'pan_x', 0, 1, 0.05, ctrl.pan_x ?? 0.5)}
        ${rangeRow(t('Crop vertical'), 'pan_y', 0, 1, 0.05, ctrl.pan_y ?? 0.5)}` : ''}
      <p class="dim">${t('Zoom and crop move the board in the picture, so the board is found again after each change.')}</p>
      <div class="row"><button data-camctrl-reset="${cam.id}">${t('Reset to defaults')}</button></div>
    </div>
  </details>`;
}

// Send one change to a camera's picture settings (or `reset` them all) and show what came of it.
async function sendControls(camId, body) {
  camScreen.note = '';
  try {
    const res = await api(`/cameras/${camId}/controls`, 'POST', body, 8000);
    const cam = camStatus?.cameras?.find(c => c.id === camId);
    if (cam && camStatus) {
      camStatus.controls = { ...camStatus.controls, [cam.name]: res.controls };
      camStatus.refused = { ...camStatus.refused, [cam.name]: res.refused ?? [] };
    }
    // Zoom or crop moved the board in the picture, and its old line-up was put
    // aside: find the board again, starting from where the 20 has moved to.
    if (res.refind) return autoCalibrate(camId, res.refind.twenty, 20);
  } catch (err) {
    camScreen.note = err.message;
  }
  if (onCamerasTab()) drawCameras(camStatus);
}

export function updateCameraControl(camId, key, kind, rawValue) {
  let value = rawValue;
  if (kind === 'tri') value = rawValue === 'auto' ? true : rawValue === 'manual' ? false : null;
  else if (kind === 'num') value = Number(rawValue);
  return sendControls(camId, { [key]: value });
}

export const resetCameraControls = camId => sendControls(camId, { reset: true });

// One camera: which one, its picture, and what to do about it.
function camPanel(status, cams, cam) {
  const pts = camScreen.calib[cam.id];
  const sel = pts?.length ? (camScreen.calibSel != null && camScreen.calibSel < pts.length ? camScreen.calibSel : pts.length - 1) : null;
  const wantTwenty = camScreen.autoCal === cam.id;
  const lined = !!cam.points;
  const another = cams.find(c => c.id !== cam.id && c.ok && !c.points);  // one still to be lined up
  const auto = (label, cls = '') => `<button class="${cls}" data-autocal="${cam.id}">${label}</button>`;
  const byHand = `<button data-calib="${cam.id}">${t('Mark it by hand')}</button>`;
  const nudgeRow = pts?.length ? `<div class="camnudge">
    <span class="dim">${t('Nudge point {n}', { n: sel + 1 })}</span>
    <div class="camnudge-btns">
      <button type="button" data-calib-nudge="-1,0" aria-label="${esc(t('Nudge left'))}">←</button>
      <button type="button" data-calib-nudge="0,-1" aria-label="${esc(t('Nudge up'))}">↑</button>
      <button type="button" data-calib-nudge="0,1" aria-label="${esc(t('Nudge down'))}">↓</button>
      <button type="button" data-calib-nudge="1,0" aria-label="${esc(t('Nudge right'))}">→</button>
    </div>
  </div>` : '';
  const sw = cam.diagnostics?.swap;
  // [how it looks, the headline, what to do, the buttons]: the first that applies
  const [look, head, text, acts] =
    !cam.ok ? ['bad', t('No picture'), cam.kind === 'added'
        ? t("Can't reach this camera. Check the address and that the phone app is running.")
        : t('Check the camera is plugged in, then look again.'),
      `<button class="primary" data-act="refreshcams">${t('Look again')}</button>`]
    : calibBusy ? ['', t('Looking for the board…'), t('This takes a few seconds.'), '']
    : wantTwenty ? ['now', t('Tap the {n}', { n: camScreen.number }), `${t('Tap anywhere inside the <b>{n}</b> segment on the picture. That shows which way up the board is.', { n: camScreen.number })}
        <label class="pick tapnumber"><span>${t("Can't see the 20? Tap another number")}</span><select data-tapnumber>
        ${[20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5].map(n =>
          `<option value="${n}" ${n === camScreen.number ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`,
      `<button data-autocal="${cam.id}">${t('Cancel')}</button>`]
    : pts && pts.length === 4 ? ['now', t('All 4 points placed'),
      `${t('Tap a point to select it and nudge with the arrows, or press Save line-up.')}${nudgeRow}`,
      `<button class="primary" data-act="calib-save">${t('Save line-up')}</button><button data-act="calib-undo">${t('Undo point')}</button><button data-calib="${cam.id}">${t('Cancel')}</button>`]
    : pts ? ['now', t('Point {n} of 4', { n: pts.length + 1 }),
      `${t('Tap the picture where the <b>outer double wire</b> meets the wire between <b>{pair}</b>.', { pair: esc(status.targets[pts.length]) })}${nudgeRow}`,
      `${pts.length ? `<button data-act="calib-undo">${t('Undo point')}</button>` : ''}<button data-calib="${cam.id}">${t('Cancel')}</button>`]
    : camScreen.calibFailed ? ['bad', t("Couldn't find the board"), `${esc(camScreen.calibNote)} ${t('Check the whole board is in the picture and well lit, with no darts in it.')}`,
      auto(t('Try again'), 'primary') + byHand]
    : !lined ? ['now', t('Line it up with the board'), t('Point the camera so the whole board is in the picture. Take the darts out, then press <b>Find the board</b>.'),
      auto(t('Find the board'), 'primary') + byHand]
    : cam.needs_lineup ? ['now', t('Line it up again'), t('Cameras are now told apart in a new way, so please check this one: press <b>Line it up again</b> and tap the 20. It keeps scoring until you do.'),
      auto(t('Line it up again'), 'primary') + byHand]
    : sw ? ['bad', t('Camera looks swapped'), t('This picture matches {other} from the last line-up. Check the USB cables or tap <b>Find the board</b> to line it up again.', { other: esc(sw.matched_label || sw.matched_name) }),
      auto(t('Find the board'), 'primary') + byHand]
    : cam.health ? ['bad', cam.health.reason === 'moved_far' ? t('Camera moved a long way') : t('Camera looks knocked'),
      t('The board has shifted since this camera was lined up. Take the darts out, then line it up again.'),
      auto(t('Line it up again'), 'primary') + byHand]
    : ['ok', t('Ready to score'), t("The green lines should sit on the board's wires, with the green 20 in the 20. If they don't, find the board again."),
      (another ? `<button class="primary" data-showcam="${another.id}">${t('Next camera')}</button>` : `<button class="primary" data-act="home">${t('Done')}</button>`)
        + auto(t('Find the board again')) + byHand];
  const quiet = pts || wantTwenty || calibBusy;  // in the middle of lining up: nothing else to look at
  const extra = (txt, buttons) => `<div class="camextra"><span class="dim">${txt}</span>${buttons}</div>`;
  return `
    <div class="row camtabs"><button class="ghost" data-act="camgrid">${t('‹ All cameras')}</button>${cams.map(c => `<button class="${c.id === cam.id ? 'on' : ''}" aria-pressed="${c.id === cam.id}" data-showcam="${c.id}"
        title="${esc(t(!c.ok ? 'No picture' : c.points ? 'Ready to score' : 'Not lined up yet'))}"><span class="dot ${c.ok && c.points ? 'ok' : ''}"></span>${esc(c.label)}</button>`).join('')}
      ${status.fixed ? '' : `<button class="ghost camnew" data-act="camadd">${t('+ Add a camera')}</button>`}</div>
    ${swapBanner(cams)}
    ${camScreen.note ? `<p class="warn">${esc(camScreen.note)}</p>` : ''}
    <div class="cambody fill">
      <div class="camstage">${cam.ok ? `<div class="camview ${(pts && pts.length < 4) || wantTwenty ? 'tapping' : ''}" data-cam="${cam.id}">
        <img ${!quiet && camScreen.controlsOpen && !pts && !wantTwenty ? `data-live="${cam.id}"` : ''} src="/api/cameras/${cam.id}/snapshot.jpg?overlay=${pts || wantTwenty ? 0 : 1}&t=${Date.now()}" alt="">
        ${(pts ?? []).map((p, i) => `<button type="button" class="campt ${i === sel ? 'sel' : ''}" data-calib-pt="${i}" style="left:${p.fx * 100}%;top:${p.fy * 100}%" aria-label="${esc(t('Point {n}', { n: i + 1 }))}">${i + 1}</button>`).join('')}
      </div>` : `<span class="dim">${t('No picture')}</span>`}</div>
      <div class="camside">
        <div class="camstate ${look}"><b>${head}</b><p>${text}</p>
          ${acts ? `<div class="row">${acts}</div>` : ''}
          ${camScreen.calibNote && !camScreen.calibFailed && look === 'ok' ? `<p class="dim">${esc(camScreen.calibNote)}</p>` : ''}</div>
        ${quiet ? '' : `${cam.ok ? camHealthPanel(cam, cams) : ''}
        ${lined && cam.ok ? extra(t('Scoring stuck, or darts missed? Take the darts out, then press:'), `<button data-act="reset">${t('Board is empty now')}</button>`) : ''}
        ${cam.ok ? camControlsPanel(status, cam) : ''}
        ${status.fixed ? '' : extra(t(cam.kind === 'added' ? 'Not using this camera any more?' : "Not for the board (a laptop's own webcam, say)?"),
          `<button data-camoff="${esc(cam.name)}">${t('Switch off')}</button>${cam.kind === 'added' ? `<button class="danger" data-camremove="${esc(cam.name)}">${t('Remove')}</button>` : ''}`)}
        ${cams.some(c => c.points) ? `<div class="camextra">${switchRow(t('Auto-calibrate on start'), autoStart(),
          `data-autostart="${autoStart() ? 'off' : 'on'}"`, t('Every camera finds the board again each time the app opens.'))}
          ${switchRow(t('Smart camera recalibration'), autoLowAcc(),
            `data-autolowacc="${autoLowAcc() ? 'off' : 'on'}"`, t('Cameras with persistent disagreement are adjusted after a match. Severe, consistent drift can trigger an earlier check. Moved cameras are always checked.'))}</div>` : ''}
        ${linkRow()}${account.hosted && account.helper ? `<div class="camextra">${unpairButton()}</div>` : ''}`}
      </div>
    </div>`;
}

// No cameras yet, or "Add a camera": one question at a time. Which kind of
// camera; then for a USB one nothing to press (it is looked for until it turns
// up), and for a phone its address. Nothing can be added when the cameras were
// named on the command line.
function camSetup(status, cam) {
  const local = !account.hosted && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (local && (camScreen.step === 'omni' || omni.ip)) {
    return `<div class="camsetup fill"><div class="row"><button class="ghost" data-act="${omni.ip ? 'home' : 'cam-step'}">${omni.ip ? '‹ Play' : '‹ Back'}</button></div>
      <div class="camwizard">${omniPanel(esc)}</div></div>`;
  }
  if (camScreen.first) cam = null;
  const off = kind => (status.off ?? []).filter(o => (o.kind === 'added') === (kind === 'added'));
  const offRows = kind => off(kind).map(o => `<div class="camoff"><span><b>${esc(o.label)}</b> ${t('is switched off')}</span>
      <button class="primary" data-camon="${esc(o.name)}">${t('Use this camera')}</button></div>`).join('');
  const back = camScreen.step ? `<button class="ghost" data-act="cam-step">${t('‹ Back')}</button>`
    : cam ? `<button class="ghost" data-act="camadd-done">${t('‹ Back to the cameras')}</button>` : '';
  const note = camScreen.note ? `<p class="warn">${esc(camScreen.note)}</p>` : '';
  const step = camScreen.step === 'usb' ? `<b class="camlead">${t('Plug in your USB camera')}</b>
      <p class="dim">${t(account.hosted ? 'Plug it into the computer by your board and point it at the board. There is nothing to press: it shows up here by itself.' : 'Plug it into this computer and point it at the board. There is nothing to press: it shows up here by itself.')}</p>
      ${note}${offRows('usb')}
      <p class="camseek dim"><span class="dot"></span>${t(off('usb').length ? 'Looking for another camera…' : 'Looking for a camera…')}</p>`
    : camScreen.step === 'phone' ? `<b class="camlead">${t('Use a phone or network camera')}</b>
      <ol><li>${t('On the phone, install an IP-webcam app and start it.')}</li>
        <li>${t('Stand the phone where it sees the whole board.')}</li>
        <li>${t('Type the address the app shows:')}</li></ol>
      <div class="row camadd"><input type="text" id="cam-address" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false"
        placeholder="http://192.168.1.50:8080/video" aria-label="${esc(t("The camera's address"))}" value="${esc(camAddress)}">
        <button class="primary" data-act="addcam">${t('Add camera')}</button></div>
      ${note}${offRows('added')}`
    : `<b class="camlead">${local ? 'How will you score?' : t(cam ? 'Add a camera' : 'Which camera will you use?')}</b>
      <p class="dim">${local ? 'Choose a camera or connect your Target Omni for automatic scoring.' : t(cam ? 'Which kind is it?' : 'Darts S.A.M scores by itself with a camera pointed at the board.')}</p>
      ${note}
      <div class="camkinds">
        <button class="game-card" data-act="cam-usb"><b>${t('USB camera')}</b><span>${t('A webcam plugged in by the board. What most people use.')}</span></button>
        ${status.fixed ? '' : `<button class="game-card" data-act="cam-phone"><b>${t('Phone or network camera')}</b><span>${t('A phone running an IP-webcam app, on the same Wi-Fi.')}</span></button>`}
        ${local ? '<button class="game-card" data-act="cam-omni"><b>Target Omni</b><span>Live scores from your Omni over Wi‑Fi.</span></button>' : ''}
      </div>
      ${cam ? `${offRows('usb')}${offRows('added')}` : ''}
      ${cam || (camScreen.guided && !account.hosted) ? '' : `<p class="camskip"><button class="ghost" data-act="home">${t('No camera: score by tapping the board')}</button></p>`}
      ${!cam && account.hosted && account.helper ? `<div class="row camlink">${unpairButton()}</div>` : ''}`;
  return `<div class="camsetup fill">${back ? `<div class="row">${back}</div>` : ''}<div class="camwizard">${step}</div></div>`;
}
// The USB step with no camera running: look again every few seconds until one is there.
let usbWatch = null;
function watchUsb(status) {
  clearTimeout(usbWatch);
  const here = () => onCamerasTab() && camScreen.step === 'usb' && !camSearch;
  if (!here() || !status || status.cameras.length) return;
  usbWatch = setTimeout(async () => {
    if (!here()) return;
    const now = await api('/cameras/refresh', 'POST', undefined, 30000).catch(() => null);
    if (!here()) return;
    if (now?.cameras.length) { setCameraCount(now.scoring); camScreen.step = ''; camScreen.adding = false; camScreen.shown = now.cameras[0].id; return drawCameras(now); }
    if (now && JSON.stringify(now.off) !== JSON.stringify(status.off)) return drawCameras(now);
    watchUsb(now ?? status);
  }, 3000);
}
// "USB camera" chosen. With none running the step itself keeps looking; with
// some, look once and go back to them, saying so if there is nothing new.
export async function usbChosen() {
  const had = camStatus?.cameras.length ?? 0;
  camScreen.note = '';
  if (!had) { camScreen.step = 'usb'; return renderCameras(); }
  // Asked first of all, with a camera here already: that may well be the one they mean. Show what there is.
  if (camScreen.first) { camScreen.first = false; return void changeCameras('/cameras/refresh'); }
  const now = await changeCameras('/cameras/refresh');
  if (now && now.cameras.length <= had && onCamerasTab()) {
    // A camera that was switched off isn't new: stay on Add a camera, which lists them to switch back on.
    const off = (now.off ?? []).some(o => o.kind !== 'added');
    camScreen.adding = off;
    camScreen.note = t(off ? 'No new camera found. Is it one you switched off? Press Use this camera to have it back.'
      : 'No new camera found. Check it is plugged in, then try Add a camera again.');
    drawCameras(now);
  }
}

// ---------- cameras and the hosted site ----------
// The cameras are plugged into a computer at home running this same server
// (the "helper"). It is paired once with the person's account by a code it
// shows, and from then on the hosted app reaches the cameras through the site.
export const pairing = {
  code: '',  // hosted: the code being typed (or come with the link the helper showed)
  note: '',  // hosted: what went wrong
  again: false,  // hosted: the code was refused as wrong or run out: say where to get a new one
  unpairAsk: false,  // hosted: "Disconnect cameras" pressed once
};
let pairWaiting = false;  // hosted: code accepted, waiting for the helper to connect
// Hosted, and the cameras can't be asked anything: say why, and what to do.
function hostedCameras() {
  const note = (pairing.note ? `<p class="warn">${esc(pairing.note)}</p>` : '') + (pairing.again ? `<p class="dim">${t('Get a new code on your computer')}</p>` : '');
  if (!account.account) return `<p class="dim">${t(pairing.code ? 'Sign in, then press Connect.' : 'Sign in to connect your cameras.')}</p>
    <div class="row"><button data-stab="acct">${t('Sign in')}</button></div>`;
  if (pairWaiting) return `<p class="dim">${t('Waiting for your cameras…')}</p>`;
  // one step of the cameras' wizard, as camSetup()'s are: once connected, that asks which kind of camera
  if (!account.helper) return `<div class="camsetup fill"><div class="camwizard pairing">
    <b class="camlead">${t('Connect your cameras')}</b>
    <p class="dim">${t('The cameras plug into a computer by your board. Darts S.A.M runs on it and sends each dart here.')}</p>
    <ol><li>${t('On that computer, start Darts S.A.M.')}
        <a href="download.html" target="_blank" rel="noopener">${t('Download it for Mac, Windows or Linux')}</a></li>
      <li>${t('In its window, open <b>Settings › Online account</b> and press <b>Connect to your account</b>. It shows a 6-letter code.')}</li>
      <li>${t('Type the code here:')}</li></ol>
    <p class="dim">${t('This computer and your account will share all their players, games and darts.')}</p>
    <p><b>${t('Only continue if you started this on your own computer.')}</b></p>
    <div class="row camadd"><input type="text" id="pair-code" maxlength="12" autocapitalize="characters" autocomplete="off"
        spellcheck="false" placeholder="ABC234" aria-label="${esc(t('The code'))}" value="${esc(pairing.code)}"><button class="primary" data-act="pair">${t('Connect')}</button></div>
    ${note}
    <p class="camskip"><button class="ghost" data-act="home">${t('No camera: score by tapping the board')}</button></p></div>${phoneOffer()}</div>`;
  return `<p class="dim">${t(account.helper.connected ? "Your cameras' computer didn't answer."
      : "Your cameras' computer isn't connected. Check it is switched on and Darts S.A.M is running.")}</p>
    ${note}<div class="row"><button data-act="pair-retry">${t('Try again')}</button>${unpairButton()}</div>${phoneOffer()}`;
}
// This phone's own camera instead of a computer's (phoneui.js), where it can be used.
function phoneOffer() {
  if (!phone.offeredNow()) return '';
  return `<div class="camwizard phoneoffer"><b class="camlead">${t('Or use this Device Camera')} <span class="beta">Beta</span></b>
    <p class="dim">${phone.on() ? esc(phone.statusText())
      : t("No computer needed: stand this device beside the board and it scores by itself. It is new, so it gets some darts wrong, and asks when it isn't sure.")}</p>
    <div class="row"><button class="primary" data-act="phonecam">${t(phone.on() ? 'Open the Device Camera' : 'Use this Device Camera')}</button></div></div>`;
}
function unpairButton() {
  if (!account.hosted || !account.helper) return '';
  return pairing.unpairAsk ? `<span class="dim">${t('Disconnect them from your account?')}</span><button class="danger" data-act="unpair-yes">${t('Disconnect')}</button><button data-act="unpair-no">${t('Keep')}</button>`
    : `<button data-act="unpair" title="${esc(t('Stop using these cameras with your account'))}">${t('Disconnect cameras')}</button>`;
}
export async function pairCameras() {
  pairing.code = document.getElementById('pair-code').value;
  pairing.note = '';
  pairing.again = false;
  const r = await claimPairCode(call, pairStore, pairing.code);
  if (r.kind !== 'ok') {
    if (r.kind === 'gone') { pairing.code = ''; pairing.again = true; }
    pairing.note = r.kind === 'signedout' ? t('You are no longer signed in.') : r.message;
    return renderCameras();
  }
  pairing.code = '';
  pairWaiting = true;
  if (onCamerasTab()) drawCameras(null);
  // the helper asks the site every couple of seconds whether its code was typed, then connects
  for (let i = 0; i < 15 && !account.helper?.connected; i++) {
    await new Promise(done => setTimeout(done, 2000));
    await account.refresh().catch(() => {});
  }
  pairWaiting = false;
  if (onCamerasTab()) renderCameras();
}
export async function unpairCameras() {
  pairing.unpairAsk = false;
  try { await call('/api/helper', 'DELETE'); } catch (e) { pairing.note = e.message; }
  if (onCamerasTab()) renderCameras();
}
const onCamerasTab = () => screen === 'cameras';

// Have the server look for its cameras again, as restarting it would: for one plugged
// in late, or one that came back under another number. With a path and body,
// first change which cameras it uses (add, remove, switch off or on).
export const refreshCameras = () => changeCameras('/cameras/refresh');
export async function changeCameras(path, body) {
  if (camSearch) return;
  // camera numbers are about to change: drop anything that refers to them
  camSearch = true; camScreen.calib = {}; camScreen.calibSel = null; camScreen.autoCal = null; camScreen.calibNote = camScreen.note = ''; camScreen.calibFailed = false; camScreen.shown = 0;
  camAddress = body?.address ?? '';
  drawCameras(null);
  let status = null;
  try {
    status = await api(path, 'POST', body, 30000);
    setCameraCount(status.scoring);
    camScreen.adding = false; camScreen.step = '';
    if (body?.address) { camAddress = ''; camScreen.shown = status.cameras.at(-1)?.id ?? 0; }  // show the one just added
    else camScreen.shown = (status.cameras.find(c => c.ok && !c.points) ?? status.cameras[0])?.id ?? 0;  // or the first with something to do
  } catch (err) {
    camScreen.note = err.message;
  }
  camSearch = false;
  if (screen !== 'cameras') return refreshStatus();
  status ? drawCameras(status) : renderCameras();
  return status;
}

export function addCamera() {
  return changeCameras('/cameras', { address: document.getElementById('cam-address').value });
}

// ---------- a camera that looks knocked ----------
// The server says so (camhealth.py: an "camera_health" event, and "health" in /api/status) once a
// still, empty board shows a camera has moved since it was lined up. The game offers to line it up
// again (knockedBanner), after the visit and never in the middle of one. Nothing is corrected
// meanwhile: the camera keeps scoring as it was lined up.
export const knocked = {
  flags: {},  // camera id -> {reason: 'moved' | 'moved_far', shift_mm, rotation_deg}
  busy: null,  // the camera id being lined up
  note: '',  // what went wrong with the last try
  failed: false,  // ...and it is not the darts: the board could not be found
  hidden: {},  // camera id -> the player said "not now"
  cams: [],  // every camera the status listed: { id, name, need } (need: line-up wanted); the game's camera chip sheet reads it
  auto: null,  // the camera id the server is finding the board for by itself (camera_lineup 'started')
  autoReason: null,  // 'moved' | 'low_accuracy'
  found: false,  // the server just found the board again (camera_lineup 'ok'): a short note, cleared by cameraLineupDone
  alerted: {},  // camera id -> true while its flag has already raised the alert; dropped when that flag clears
  flashUntil: 0,  // Date.now() until which the game's camera chip and banner flash (a new flag)
};
// A flag that first appears (event or status) raises the alert once; a repeat of the same flag does not.
// app.js sets the handler (alertKnock, in a game only); the alerted set is kept in every screen.
export const knockAlert = { on: null };
export const KNOCK_FLASH_MS = 5000;
export function newKnockFlags(flags, alerted) { return Object.keys(flags).filter(id => !alerted[id]); }
function trackKnocked() {
  for (const id of Object.keys(knocked.alerted)) if (!knocked.flags[id]) delete knocked.alerted[id];
  const fresh = newKnockFlags(knocked.flags, knocked.alerted);
  for (const id of fresh) knocked.alerted[id] = true;
  if (fresh.length) knockAlert.on?.(fresh);
}
// The alert itself: a short sound (only if sound is on) and the flash window; nothing outside a game.
export function alertKnock({ inGame, soundOn, sfx, now = Date.now() }) {
  if (!inGame) return false;
  knocked.flashUntil = now + KNOCK_FLASH_MS;
  if (soundOn) sfx.camAlert();
  return true;
}
export const knockFlashing = () => Date.now() < knocked.flashUntil;
export function cameraKnocked(ev) {
  knocked.flags[ev.camera] = ev; knocked.hidden[ev.camera] = false; knocked.note = ''; knocked.failed = false;
  trackKnocked();
}
// The server's own line-up after a take-out (camera_lineup: started | ok | failed). A failure leaves the
// knocked banner with its buttons, so the player can line it up again or mark the board by hand.
export function cameraLineup(ev) {
  if (ev.state === 'started') { knocked.auto = ev.camera; knocked.autoReason = ev.reason || null; knocked.found = false; return; }
  knocked.auto = null;
  knocked.autoReason = null;
  if (ev.state === 'ok') {
    const cam = knocked.cams.find(c => c.id === ev.camera);
    if (cam) delete cam.agreement;
    delete knocked.flags[ev.camera]; knocked.found = true; trackKnocked(); return;
  }
  if (ev.reason === 'low_accuracy') return;
  knocked.flags[ev.camera] ??= { reason: 'moved', camera: ev.camera };
  knocked.hidden[ev.camera] = false; knocked.failed = true; knocked.note = t("Couldn't find the board");
  trackKnocked();
}
export const cameraLineupDone = () => { knocked.found = false; };
// What /api/status says: the cameras that look swapped or knocked. Without a status, nothing changes.
export function syncKnocked(status) {
  if (!status?.cameras) return;
  knocked.cams = status.cameras.map(c => ({ id: c.id, name: c.label || c.name || `#${c.id}`,
    need: !!c.needs_lineup || c.points === null, offline: c.ok === false,
    bearing: c.diagnostics?.bearing, agreement: c.diagnostics?.low_agreement }));
  knocked.flags = Object.fromEntries(
    status.cameras
      .filter(c => c.diagnostics?.swap || c.health)
      .map(c => {
        const flag = c.diagnostics?.swap ?? c.health;
        return [c.id, { ...flag, camera: c.id }];
      })
  );
  trackKnocked();
}
export async function checkKnocked() {
  syncKnocked(await api('/status', 'GET', undefined, 6000).catch(() => null));
}
// The banner for a game's side panel: '' when no camera looks knocked/swapped, or darts are in this visit.
export function knockedBanner(visitStarted) {
  if (knocked.auto !== null) {
    const msg = knocked.autoReason === 'low_accuracy' ? t('Calibrating, please wait…') : t('Finding the board again…');
    return `<div class="knocked"><p class="warn">${esc(msg)}</p></div>`;
  }
  if (knocked.found) return `<div class="knocked"><p>${esc(t('Board found again'))}</p></div>`;
  const id = Object.keys(knocked.flags).find(k => !knocked.hidden[k]);
  if (id === undefined || visitStarted) return '';
  const flag = knocked.flags[id], n = +id + 1, hot = knockFlashing() ? ' alert' : '';
  if (flag.reason === 'swapped') {
    const other = flag.matched_label || flag.matched_name || t('another camera');
    const text = t('Camera {n} looks swapped with {other}', { n, other });
    const buttons = `<button class="primary" data-act="knocked-cams">${t('Check cameras')}</button>`
      + `<button class="ghost" data-act="knocked-later" data-cam="${id}">${t('Not now')}</button>`;
    return `<div class="knocked${hot}"><p class="warn">${esc(text)}</p><div class="row">${buttons}</div></div>`;
  }
  const far = flag.reason === 'moved_far';
  const text = knocked.busy !== null ? t('Finding the board again…')
    : knocked.note || (far ? t('Camera {n} has moved a long way', { n }) : t('Camera {n} looks knocked', { n }));
  const buttons = knocked.busy !== null ? ''
    : (knocked.failed ? `<button data-act="knocked-hand" data-cam="${id}">${t('Mark it by hand')}</button>` : '')
      + `<button class="primary" data-act="knocked-fix" data-cam="${id}">${t('Line it up again')}</button>`
      + `<button class="ghost" data-act="knocked-later" data-cam="${id}">${t('Not now')}</button>`;
  return `<div class="knocked${hot}"><p class="warn">${esc(text)}</p><div class="row">${buttons}</div></div>`;
}
// Empty board needed (the server says 409 otherwise); it finds the board where the old line-up's 20 was.
export async function lineUpKnocked(camId, redraw) {
  knocked.busy = camId; knocked.note = ''; knocked.failed = false;
  redraw();
  try {
    const r = await api(`/cameras/${camId}/autocalibration`, 'POST', { idle: true }, 30000);
    delete knocked.flags[camId]; trackKnocked();
    tracker.track('calibrated', { ok: true, how: 'knocked', joins: r.joins, rms_px: r.rms_px, tapped: false });
  } catch (err) {
    knocked.failed = err.status !== 409;
    knocked.note = err.status === 409 ? t('Take the darts out of the board first, then try again.') : t("Couldn't find the board");
    if (err.status !== 409) tracker.track('calibrated', { ok: false, how: 'knocked', why: err.message, tapped: false });
  }
  knocked.busy = null;
  redraw();
}

// Auto-calibrate one camera. `twenty` is a tapped pixel in the 20 segment; left
// out, the server uses the camera's existing calibration to know which way is up.
export async function autoCalibrate(camId, twenty, number = camScreen.number) {
  camScreen.autoCal = null; camScreen.finding = camId;
  calibBusy = true; camScreen.calibNote = ''; camScreen.calibFailed = false;
  drawCameras(await api('/status', 'GET', undefined, 4000).catch(() => null));
  try {
    const r = await api(`/cameras/${camId}/autocalibration`, 'POST', twenty ? { twenty, number } : {});
    camScreen.calibNote = t('Board found: {joins} of 40 points, within {rms} px.', { joins: r.joins, rms: r.rms_px });
    setCameraCount(Math.max(cameraCount, 1));
    tracker.track('calibrated', { ok: true, how: 'auto', joins: r.joins, rms_px: r.rms_px, tapped: !!twenty });
  } catch (err) {
    camScreen.calibNote = err.message; camScreen.calibFailed = true;
    tracker.track('calibrated', { ok: false, how: 'auto', why: err.message, tapped: !!twenty });
  }
  calibBusy = false; camScreen.finding = null;
  if (onCamerasTab()) renderCameras();
}

export async function calibTap(camId, img, e) {
  const pts = camScreen.calib[camId];
  const r = img.getBoundingClientRect();
  const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
  if (camScreen.autoCal === camId) return autoCalibrate(camId, [fx * img.naturalWidth, fy * img.naturalHeight]);
  if (!pts || pts.length >= 4) return;
  const w = img.naturalWidth || 1280, h = img.naturalHeight || 720;
  const x = Math.min(w - 1, Math.max(0, fx * w)), y = Math.min(h - 1, Math.max(0, fy * h));
  pts.push({ fx: x / w, fy: y / h, x, y, w, h });
  camScreen.calibSel = pts.length - 1;
  if (onCamerasTab()) (camStatus ? drawCameras(camStatus) : renderCameras());
}

export function selectCalibPoint(camId, idx) {
  const pts = camScreen.calib[camId];
  if (!pts || idx < 0 || idx >= pts.length) return false;
  camScreen.calibSel = idx;
  if (onCamerasTab() && camStatus) drawCameras(camStatus);
  return true;
}

export function nudgeCalibPoint(camId, dx, dy) {
  const pts = camScreen.calib[camId];
  if (!pts?.length) return false;
  const idx = camScreen.calibSel != null && camScreen.calibSel < pts.length ? camScreen.calibSel : pts.length - 1;
  camScreen.calibSel = idx;
  const p = pts[idx];
  const w = p.w || 1280, h = p.h || 720;
  p.x = Math.min(w - 1, Math.max(0, p.x + dx));
  p.y = Math.min(h - 1, Math.max(0, p.y + dy));
  p.fx = p.x / w;
  p.fy = p.y / h;
  if (onCamerasTab() && camStatus) drawCameras(camStatus);
  return true;
}

export function undoCalibPoint(camId) {
  const pts = camScreen.calib[camId];
  if (!pts?.length) return false;
  pts.pop();
  camScreen.calibSel = pts.length ? Math.min(camScreen.calibSel ?? pts.length - 1, pts.length - 1) : null;
  if (onCamerasTab() && camStatus) drawCameras(camStatus);
  return true;
}

export async function saveManualCalib(camId) {
  const pts = camScreen.calib[camId];
  if (!pts || pts.length !== 4) return;
  delete camScreen.calib[camId];
  camScreen.calibSel = null;
  try {
    await api(`/cameras/${camId}/calibration`, 'POST', { points: pts.map(p => [p.x, p.y]) });
    setCameraCount(Math.max(cameraCount, 1));
    camScreen.calibNote = ''; camScreen.calibFailed = false;
    tracker.track('calibrated', { ok: true, how: 'manual' });
  } catch (err) {
    camScreen.calibNote = err.message; camScreen.calibFailed = true;
  }
  if (onCamerasTab()) renderCameras();
}

// The tracker is told the board is empty as it stands: what it takes to be darts is forgotten.
export async function resetDetection() {
  camScreen.calibFailed = false;
  camScreen.calibNote = await fetch('/api/reset', { method: 'POST' }).then(r => r.ok, () => false)
    ? t('Done: the board is taken as empty.') : t("That didn't reach the cameras. Try again.");
  if (onCamerasTab()) renderCameras();
}
