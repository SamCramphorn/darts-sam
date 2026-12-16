// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only


import { dartLabel, value } from './board.js';
import { t } from './i18n.js';
import { checkoutFor } from './sharecard.js';

let session, closePlayer;
export function stopReplay() {
  if (!session) return;
  closePlayer?.();
  clearInterval(session.timer);
  session.send({ type: 'replay', stop: true });
  session = null;
}

export function followVisit(match, game, state, send, active) {
  if (session && session.id !== match.id) stopReplay();
  if (!session && !active) return;
  const bed = active && game.tvCamera(state)?.target;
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

export function replayDart(match, before, after, earned, history) {
  const ev = match.log.at(-1);
  if (!session?.aim || session.id !== match.id || ev.t !== 'dart' || ev.src !== 'cam') return;
  const previous = before.turnOver ? [] : before.turn;
  if (previous.some(d => d.src !== 'cam')) return;
  const darts = [...previous, ev];
  if (!previous.length) session.doubleIn = before.opened?.[before.current] === false;
  const msg = { type: 'replay', index: previous.length };
  if (!after.turn.length || after.turnOver || after.winner != null) {
    const checkout = checkoutFor(match)?.end === match.log.length;
    const bust = after.bust != null;
    const scores = darts.map(value);
    if (session.doubleIn) {
      for (let i = 0; i < darts.length && darts[i].mult !== 2; i++) scores[i] = 0;
    }
    const total = bust ? 0 : scores.reduce((sum, n) => sum + n, 0);
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
    const clip = { key, end: match.log.length, darts, scores, checkout, bust, total,
      name: before.players[before.current], start: before.turnStartScore ?? before.turnStartLeft };
    session.clips.last = clip;
    msg.finish = key;
    const best = Math.max(session.best[before.current] ?? 0, history?.bestX01Visit ?? 0);
    const record = match.gameId === 'x01' && history != null && total > best;
    session.best[before.current] = Math.max(best, total);
    msg.highlight = checkout || total === 180 || record || earned;
    if (msg.highlight) session.clips.highlight = clip;
  }
  session.send(msg);
}

export function missingClip(key) {
  if (!session) return;
  for (const name of Object.keys(session.clips)) {
    if (session.clips[name].key === key) delete session.clips[name];
  }
}

export function clipsFor(match) {
  if (!session || session.id !== match.id) return [];
  return [...new Set(Object.values(session.clips))].filter(clip => clip.darts.every((dart, i) => {
    const d = match.log[clip.end - clip.darts.length + i];
    return d?.ts === dart.ts && d?.seg === dart.seg && d?.mult === dart.mult && d?.src === 'cam';
  }));
}

// One fixed-size RGBA panel for each score change. Sending pixels lets the
// local encoder use the browser's fonts for every language and player name.
export function scorePanels(clip) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 420;
  const c = canvas.getContext('2d', { willReadFrequently: true });
  const panels = [];
  const text = (label, y, size, colour) => {
    c.font = 'bold ' + size + 'px system-ui';
    c.fillStyle = colour;
    c.fillText(label, 210, y, 390);
  };
  c.textAlign = 'center';
  let left = clip.start;
  for (let i = 0; i <= clip.darts.length; i++) {
    const final = i === clip.darts.length;
    if (i) left -= clip.scores[i - 1];
    c.fillStyle = '#101821';
    c.fillRect(0, 0, 420, 420);
    text('DARTS S.A.M', 42, 21, '#66e6bc');
    text(clip.name, 111, 38, '#fff');
    text(final ? clip.checkout ? t('Checkout') : clip.bust ? t('Bust') : t('Visit score') : t('Remaining'), 169, 26, '#afc5d8');
    text(final ? clip.total : left, 295, 132, final ? '#66e6bc' : '#fff');
    text(clip.darts.slice(0, i).map(dartLabel).join('  ·  '), 377, 33, '#fff');
    panels.push(c.getImageData(0, 0, 420, 420).data);
  }
  return new Blob(panels, { type: 'application/octet-stream' });
}

export function openReplay(match) {
  const clips = clipsFor(match);
  if (!clips.length) return;
  closePlayer?.();
  const box = document.createElement('div');
  box.className = 'modal shareask';
  box.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-label="${t('Video replay')}">
    <h3></h3><div class="modal-actions choices"></div>
    <video muted playsinline controls style="width:100%;max-height:48vh"></video>
    <p role="status"></p><div class="modal-actions">
    <button class="primary save">${t('Save video')}</button><button class="share">${t('Share video')}</button>
    <button class="format"></button><button class="ghost close" data-esc>${t('Close')}</button></div></div>`;
  document.body.appendChild(box);
  const el = s => box.querySelector(s);
  const video = el('video'), save = el('.save'), share = el('.share'), format = el('.format');
  let url, file, clip = clips[0], portrait = false, request;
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
  };
  const load = async () => {
    release();
    const controller = request = new AbortController();
    el('h3').textContent = clip.name + ' · ' + (clip.checkout ? t('Checkout') : t('Visit score')) + ' ' + clip.total;
    el('p').textContent = t('Loading…');
    save.disabled = format.disabled = true;
    share.hidden = video.hidden = true;
    format.textContent = portrait ? '16:9' : '9:16';
    for (const b of el('.choices').children) b.disabled = true;
    try {
      const response = await fetch('/api/replay/' + clip.key + '?portrait=' + portrait,
        { method: 'POST', body: scorePanels(clip), signal: controller.signal });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      file = new File([blob], 'dartssam-' + clip.total + '.mp4', { type: 'video/mp4' });
      url = URL.createObjectURL(file);
      video.src = url;
      video.hidden = false;
      video.play().catch(() => {});
      el('p').textContent = '';
      save.disabled = false;
      share.hidden = !navigator.canShare?.({ files: [file] });
    } catch {
      if (!controller.signal.aborted) el('p').textContent = t('Video unavailable');
    } finally {
      format.disabled = false;
      for (const b of el('.choices').children) b.disabled = false;
    }
  };
  if (clips.length > 1) for (const item of clips) {
    const b = document.createElement('button');
    b.textContent = item.name + ' · ' + item.total;
    b.onclick = () => { clip = item; load(); };
    el('.choices').appendChild(b);
  }
  format.onclick = () => { portrait = !portrait; load(); };
  save.onclick = () => Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
  share.onclick = () => navigator.share({ files: [file] }).catch(() => {});
  el('.close').focus();
  load();
}
