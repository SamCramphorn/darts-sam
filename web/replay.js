// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only


import { buildBoard, dartLabel, value } from './board.js';
import { targetPoints } from './games/darts99.js';
import { t, tp } from './i18n.js';
import { checkoutFor } from './sharecard.js';

let session, closePlayer;
export function stopReplay() {
  if (!session) return;
  closePlayer?.();
  session.saving?.abort();
  clearInterval(session.timer);
  session.send({ type: 'replay', stop: true });
  session = null;
}

export function followVisit(match, game, state, send, active) {
  if (session && session.id !== match.id) stopReplay();
  if (!session && !active) return;
  // Free Mode has no target. Centre on the bull as a fallback until the camera locates the dart.
  const bed = active && (game.id === 'free' ? { seg: 25, mult: 2 } : game.tvCamera(state)?.target);
  const aim = bed ? [bed.seg, bed.mult] : null;
  if (!session) {
    session = { id: match.id, send, clips: {}, best: [], timer: setInterval(() => {
      if (session.aim) send({ type: 'replay', aim: session.aim });
    }, 20000) };
  }
  const start = match.log.length - state.turn.length;
  const undone = match.log.length < session.length;
  const reset = session.start !== start || undone;
  session.start = start;
  session.length = match.log.length;
  if (!reset && String(session.aim) === String(aim)) return;
  session.aim = aim;
  const undo = undone && session.clips.last?.end > match.log.length ? session.clips.last.key : undefined;
  send({ type: 'replay', aim, reset, undo, keep: undone ? state.turn.length : 0 });
}

export function replayDart(match, before, after, earned, history, keepOffer = false) {
  const ev = match.log.at(-1);
  // Pulling darts can advance the turn. Keep asking until the next throw, or until the next clip when advancing automatically.
  if (!keepOffer && session?.id === match.id && ev.t !== 'next') session.offer = null;
  if (!session?.aim || session.id !== match.id || ev.t !== 'dart' || ev.src !== 'cam') return;
  const previous = before.turnOver ? [] : before.turn;
  if (previous.some(d => d.src !== 'cam')) return;
  const darts = [...previous, ev];
  if (!previous.length) session.doubleIn = before.opened?.[before.current] === false;
  const msg = { type: 'replay', index: previous.length, hit: [ev.seg, ev.mult] };
  if (Number.isFinite(ev.x) && Number.isFinite(ev.y)) msg.xy = [ev.x, ev.y];
  if (!after.turn.length || after.turnOver || after.winner != null) {
    const checkout = checkoutFor(match)?.end === match.log.length;
    const bust = after.bust != null;
    const target = match.gameId === 'd99' ? (match.opts.seg ?? 20) : null;
    const scores = target == null ? darts.map(value) : darts.map(d => targetPoints(target, d));
    if (session.doubleIn) {
      for (let i = 0; i < darts.length && darts[i].mult !== 2; i++) scores[i] = 0;
    }
    const total = bust ? 0 : scores.reduce((sum, n) => sum + n, 0);
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const clip = { key, end: match.log.length, darts, scores, checkout, bust, total, target,
      name: before.players[before.current], start: before.turnStartScore ?? before.turnStartLeft };
    session.clips.last = clip;
    session.offer = key;
    msg.finish = key;
    msg.total = total;
    msg.bust = bust;
    msg.checkout = checkout;
    const best = Math.max(session.best[before.current] ?? 0, history?.bestX01Visit ?? 0);
    const record = match.gameId === 'x01' && history != null && total > best;
    session.best[before.current] = Math.max(best, total);
    msg.highlight = checkout || total === 180 || (target != null && total === (target === 25 ? 6 : 9)) || record || earned;
    if (msg.highlight) session.clips.highlight = clip;
  }
  session.send(msg);
}

export function replayOffer(match) {
  const last = session?.clips.last;
  return last && session.offer === last.key && clipsFor(match).includes(last) ? last : null;
}

export function dismissReplayOffer() {
  if (session) session.offer = null;
}

export function missingClip(key) {
  if (!session) return;
  for (const name of Object.keys(session.clips)) {
    if (session.clips[name].key === key) delete session.clips[name];
  }
}

export function clipsFor(match) {
  if (!session || session.id !== match.id) return [];
  return [...new Set([session.clips.last, session.clips.highlight].filter(Boolean))].filter(clip => clip.darts.every((dart, i) => {
    const d = match.log[clip.end - clip.darts.length + i];
    return d?.ts === dart.ts && d?.seg === dart.seg && d?.mult === dart.mult && d?.src === 'cam';
  }));
}

// Rebuild just the game board at each hit. No screen capture permission or
// access to other tabs, notifications, menus or the rest of the display.
async function gameBoard(darts) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '560');
  svg.setAttribute('height', '560');
  const board = buildBoard(svg);
  board.showDarts(darts.filter(d => Number.isFinite(d.x) && Number.isFinite(d.y)), 9);
  const css = document.createElementNS(ns, 'style');
  css.textContent = `
    .b-surround { fill:#080e14;stroke:#506477;stroke-width:2 }
    .b-dark { fill:#171d22 } .b-light { fill:#f5e5c5 }
    .b-red { fill:#e13d4b } .b-green { fill:#239566 }
    path { stroke:#95a4a9;stroke-width:.7 }
    .b-num { fill:white;font:bold 25px sans-serif }
    .b-mark { fill:#59caff;stroke:#101821;stroke-width:3 }
    .b-mark.last { fill:#ffce45;stroke:white;stroke-width:3 }`;
  svg.append(css);
  const image = new Image();
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
  await image.decode();
  return image;
}

export function replayScores(clip, count) {
  const final = count === clip.darts.length;
  const total = final ? clip.total : clip.scores.slice(0, count).reduce((sum, score) => sum + score, 0);
  const label = final && clip.checkout ? t('Checkout') : final && clip.bust ? t('Bust') : clip.target != null ? t('Points') : t('Visit score');
  return { left: clip.start == null ? null : clip.start - total, total, label, landed: clip.darts.slice(0, count) };
}

// One panel before the visit and one after each dart. The encoder switches
// them at the same timestamps as the close-up footage.
export async function scorePanels(clip) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 420;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const panels = [];
  const text = (label, x, y, size, colour, width, align = 'left') => {
    c.textAlign = align;
    c.font = 'bold ' + size + 'px system-ui';
    c.fillStyle = colour;
    c.fillText(label, x, y, width);
  };
  for (let i = 0; i <= clip.darts.length; i++) {
    const { left, total, label, landed } = replayScores(clip, i);
    c.fillStyle = '#101821';
    c.fillRect(0, 0, 420, 420);
    text('DARTS S.A.M', 12, 19, 16, '#66e6bc', 215);
    text(clip.name, 10, 55, 32, '#fff', 242);
    if (clip.target != null) {
      const hits = clip.scores.slice(0, i).filter(Boolean).length;
      text(t('On {target}', { target: clip.target === 25 ? t('the bull') : clip.target }), 410, 19, 16, '#afc5d8', 140, 'right');
      text(tp(hits, '{n} hit', '{n} hits'), 410, 55, 32, '#fff', 145, 'right');
    } else if (left != null) {
      text(t('Remaining'), 410, 19, 16, '#afc5d8', 140, 'right');
      text(left, 410, 57, 43, '#fff', 145, 'right');
    } else text(t('Free Mode'), 410, 55, 24, '#afc5d8', 145, 'right');
    c.drawImage(await gameBoard(landed), 70, 65, 280, 280);
    for (let j = 0; j < 3; j++) {
      const x = 6 + j * 91;
      c.fillStyle = j === i - 1 ? '#21483f' : '#1b2937';
      c.fillRect(x, 355, 86, 62);
      text(landed[j] ? dartLabel(landed[j]) : '–', x + 43, 396, 29,
        j === i - 1 ? '#66e6bc' : '#fff', 78, 'center');
    }
    text(label, 348, 374, 16, '#afc5d8', 126, 'center');
    text(total, 348, 410, 36, '#66e6bc', 126, 'center');
    panels.push(c.getImageData(0, 0, 420, 420).data);
  }
  return new Blob(panels, { type: 'application/octet-stream' });
}

function replayFilename(clip, portrait) {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const tag = (clip.key || Math.random().toString(16).slice(2)).slice(0, 4);
  return `dartssam-${clip.total}${portrait ? '-portrait' : ''}-${stamp}-${tag}.mp4`;
}

async function replayFile(clip, portrait, signal) {
  const response = await fetch('/api/replay/' + clip.key + '?portrait=' + portrait,
    { method: 'POST', body: await scorePanels(clip), signal });
  if (!response.ok) {
    if (!signal.aborted && response.status === 404) missingClip(clip.key);
    throw Object.assign(new Error(), { status: response.status });
  }
  return new File([await response.blob()], replayFilename(clip, portrait), { type: 'video/mp4' });
}

const replayError = err => err?.status === 409
  ? t('Another video is being prepared. Try again in a moment.')
  : t('No video for that visit. You can save the next one.');

function downloadFile(file) {
  // Keep the playable URL out of the download path. Even if the browser ignores
  // download, opening the file must never replace the game in this tab.
  const href = URL.createObjectURL(file.slice(0, file.size, 'application/octet-stream'));
  const link = Object.assign(document.createElement('a'), { href, download: file.name, target: '_blank', rel: 'noopener' });
  link.click();
  // Closing the preview immediately must not cancel a pending download.
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

// Capture the offered visit before any async work. Neither a new throw nor
// a new offer should change which MP4 is downloaded or dismiss the new offer.
export async function saveReplayInBackground(match, key, notify) {
  const clip = replayOffer(match);
  if (!clip || clip.key !== key) return;
  if (session.saving) return notify(t('Another video is being prepared. Try again in a moment.'), true);
  const controller = session.saving = new AbortController();
  dismissReplayOffer();
  notify(t('Loading…'));
  try {
    const file = await replayFile(clip, false, controller.signal);
    if (controller.signal.aborted) return;
    downloadFile(file);
    notify(t('Download requested. Check your browser’s downloads.'));
  } catch (err) {
    if (controller.signal.aborted) return;
    if (session.clips.last === clip && !session.offer) session.offer = key;
    notify(replayError(err), true);
  } finally {
    if (session?.saving === controller) session.saving = null;
  }
}

export function openReplay(match, downloadKey = null) {
  const clips = clipsFor(match);
  const initial = downloadKey ? clips.find(c => c.key === downloadKey) : clips[0];
  if (!initial) return;
  dismissReplayOffer();
  closePlayer?.();
  const opener = document.activeElement;
  const box = document.createElement('div');
  box.className = 'modal replay-player';
  box.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-label="${t('Video replay')}">
    <div class="replay-preview">
      <h3></h3>
      <video muted playsinline controls></video>
      <div class="modal-actions choices"></div>
      <div class="modal-actions">
        <button class="save-as" hidden>${t('Save as…')}</button>
        <button class="share" hidden>${t('Share video')}</button>
        <button class="format"></button>
      </div>
    </div>
    <p role="status" class="small"></p>
    <div class="modal-actions replay-actions">
      <button class="save"></button>
      <button class="close" data-esc>${t('Back to game')}</button>
    </div></div>`;
  document.body.appendChild(box);
  const el = s => box.querySelector(s);
  const video = el('video'), format = el('.format');
  let url, clip = initial, portrait = false, request;
  const release = () => {
    request?.abort();
    if (url) URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  };
  const escape = e => { if (e.key === 'Escape') { e.stopPropagation(); closePlayer(); } };
  document.addEventListener('keydown', escape, true);
  closePlayer = el('.close').onclick = () => {
    document.removeEventListener('keydown', escape, true);
    release();
    box.remove();
    closePlayer = null;
    if (opener?.isConnected !== false) opener?.focus?.();
  };
  box.onclick = e => { if (e.target === box) closePlayer?.(); };
  const load = async (download = false) => {
    release();
    const controller = request = new AbortController();
    el('h3').textContent = clip.name + ' · ' + (clip.checkout ? t('Checkout') : t('Visit score')) + ' ' + clip.total;
    el('p').textContent = t('Loading…');
    replayActions(el, false);
    el('.save').disabled = format.disabled = true;
    el('.save-as').hidden = el('.share').hidden = video.hidden = true;
    format.textContent = portrait ? '16:9' : '9:16';
    for (const b of el('.choices').children) b.disabled = true;
    try {
      const file = await replayFile(clip, portrait, controller.signal);
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(file);
      video.src = url;
      video.hidden = false;
      if (!download) video.play().catch(() => {});
      replaySaveControls(el, file, controller.signal);
      if (download) el('.save').click();
    } catch (err) {
      if (!controller.signal.aborted) {
        el('p').textContent = replayError(err);
      }
    } finally {
      format.disabled = false;
      for (const b of el('.choices').children) b.disabled = false;
    }
  };
  const choiceButtons = [];
  const syncChoices = () => {
    for (const [b, item] of choiceButtons) {
      const on = item === clip;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  };
  if (clips.length > 1) {
    for (const item of clips) {
      const b = document.createElement('button');
      b.textContent = item.name + ' · ' + item.total;
      b.onclick = () => { clip = item; syncChoices(); load(); };
      choiceButtons.push([b, item]);
      el('.choices').appendChild(b);
    }
    syncChoices();
  }
  format.onclick = () => { portrait = !portrait; load(); };
  el('.close').focus();
  load(!!downloadKey);
}

function replayActions(el, requested) {
  el('.save').textContent = requested ? t('Download again') : t('Save video');
  el('.save').classList.toggle('primary', !requested);
  el('.close').classList.toggle('primary', requested);
}

// Capture the selected MP4 so a format change while the picker is open cannot replace it.
export function replaySaveControls(el, file, signal) {
  const save = el('.save'), saveAs = el('.save-as'), share = el('.share'), status = el('p');
  save.disabled = saveAs.disabled = false;
  save.onclick = () => {
    downloadFile(file);
    status.textContent = t('Download requested. Check your browser’s downloads.') + '\n' + file.name;
    replayActions(el, true);
  };
  saveAs.hidden = typeof globalThis.showSaveFilePicker !== 'function';
  share.hidden = !navigator.canShare?.({ files: [file] });
  status.textContent = !saveAs.hidden ? '' : !share.hidden
    ? t('Tap Share video to choose a folder if your device offers one.')
    : t('Save video uses your browser’s download settings.');
  share.onclick = () => navigator.share({ files: [file] }).catch(err => {
    if (!signal.aborted && err.name !== 'AbortError') status.textContent = t('Could not share the video. Try Save video.');
  });
  saveAs.onclick = async () => {
    saveAs.disabled = true;
    try {
      const handle = await globalThis.showSaveFilePicker({
        id: 'dartssam-replays', suggestedName: file.name,
        types: [{ description: 'MP4', accept: { 'video/mp4': ['.mp4'] } }],
      });
      await file.stream().pipeTo(await handle.createWritable());
      if (!signal.aborted) {
        status.textContent = t('Video saved.');
        replayActions(el, true);
      }
    } catch (err) {
      if (!signal.aborted && err.name !== 'AbortError') status.textContent = t('Could not save there. Try Save video.');
    } finally {
      if (!signal.aborted) saveAs.disabled = false;
    }
  };
}
