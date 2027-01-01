// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Shareable post-match scorecard PNG (1200x630), drawn on a <canvas> in the
// active theme's colours. Uses navigator.share({ files }) on mobile where
// supported, and falls back to downloading the PNG on desktop.

import { dartLabel, value } from './board.js';
import { focusCropUrlFor } from './online.js';
import { compute, gameById } from './engine.js';
import { matchSheet } from './sync.js';
import { matchSummary } from './stats.js';
import { localeFor, t } from './i18n.js';

function cssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export async function shareMatchCard(match) {
  if (!match) return;
  const s = compute(match);
  const game = gameById(match.gameId);
  const sheet = matchSheet(match);
  const { rows } = matchSummary(sheet);

  const W = 1200, H = 630;
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const bg = cssVar('--board', cssVar('--bg', '#1e2623'));
  const panel = cssVar('--raised', cssVar('--panel', '#2a3631'));
  const accent = cssVar('--accent', '#f2d16b');
  const gold = cssVar('--gold', '#f2d16b');
  const text = cssVar('--text', '#efeadb');
  const muted = cssVar('--muted', '#a9ab9f');
  const line = cssVar('--line', '#444');
  const frame = cssVar('--bg', '#111');

  // Outer frame + board surface
  ctx.fillStyle = frame;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = bg;
  ctx.fillRect(18, 18, W - 36, H - 36);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.strokeRect(18, 18, W - 36, H - 36);

  // Header
  ctx.fillStyle = accent;
  ctx.font = '700 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('Darts S.A.M', 56, 78);

  const sub = `${t(game.name)}${match.gameId === 'x01' ? ` ${match.opts?.start ?? 501}` : ''} · ${new Date().toLocaleDateString(localeFor(), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  ctx.fillStyle = muted;
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(sub, W - 56, 78);
  ctx.textAlign = 'left';

  // Winner / result headline
  const headline = game.result?.(s) ?? (s.winner != null ? t('{name} wins!', { name: s.players[s.winner] }) : t(game.name));
  ctx.fillStyle = gold;
  ctx.font = '800 54px system-ui, -apple-system, sans-serif';
  ctx.fillText(headline, 56, 154, W - 112);

  // Key stats table (up to 7 most informative rows)
  const keep = ['Sets won', 'Legs won', '3-dart average', 'First 9 average', 'Highest visit', '180s', '140+', '100+', 'Checkout rate', 'Highest checkout', 'Best leg (darts)', 'Darts thrown'];
  if (match.gameId === 'd99') keep.push('Hits', 'Points', 'Best run of hits');
  const picked = rows.filter(r => keep.includes(r.label)).slice(0, 7);
  const show = picked.length ? picked : rows.slice(0, 7);

  const cardY = 186, cardH = H - cardY - 82;
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.roundRect(56, cardY, W - 112, cardH, 14);
  ctx.fill();

  const players = sheet.players.slice(0, 4);
  const colW = players.length > 1 ? Math.min(200, (W - 460) / players.length) : 220;
  const colX = i => W - 88 - (players.length - 1 - i) * colW;

  // Player column headers
  let y = cardY + 42;
  if (players.length > 1) {
    ctx.font = '700 24px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    players.forEach((p, i) => {
      ctx.fillStyle = i === s.winner ? gold : text;
      ctx.fillText(p, colX(i), y, colW - 14);
    });
    ctx.textAlign = 'left';
    y += 18;
  }

  const rowH = Math.min(46, (cardH - (players.length > 1 ? 76 : 36)) / Math.max(1, show.length));
  show.forEach((r, idx) => {
    const ry = y + idx * rowH + 28;
    if (idx > 0 || players.length > 1) {
      ctx.strokeStyle = line;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(84, ry - 26);
      ctx.lineTo(W - 84, ry - 26);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = muted;
    ctx.font = '500 23px system-ui, -apple-system, sans-serif';
    ctx.fillText(t(r.label), 84, ry);

    ctx.textAlign = 'right';
    players.forEach((_, i) => {
      ctx.fillStyle = r.best === i ? gold : text;
      ctx.font = `${r.best === i ? '800' : '600'} 25px system-ui, -apple-system, sans-serif`;
      ctx.fillText(String(r.cells[i] ?? '–'), colX(i), ry, colW - 14);
    });
    ctx.textAlign = 'left';
  });

  // Footer
  ctx.fillStyle = muted;
  ctx.font = '500 20px system-ui, -apple-system, sans-serif';
  ctx.fillText(t('Scored free with Darts S.A.M'), 56, H - 36);
  ctx.fillStyle = accent;
  ctx.textAlign = 'right';
  ctx.fillText('dartssam.co.uk', W - 56, H - 36);

  await shareOrDownload(canvas, `dartssam-${match.gameId}.png`, `Darts S.A.M · ${headline}`);
}

async function shareOrDownload(canvas, filename, title) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return;
  const file = typeof File === 'function' ? new File([blob], filename, { type: 'image/png' }) : null;

  if (file && globalThis.navigator?.canShare?.({ files: [file] })) {
    try {
      await globalThis.navigator.share(title ? { title, files: [file] } : { files: [file] });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      /* share unavailable or failed: fall back to download */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  saidSaved();
}

// A download shows nothing by itself on a computer: say where the card went, for a few seconds.
function saidSaved() {
  document.querySelector('.savednote')?.remove();
  const note = Object.assign(document.createElement('div'), { className: 'savednote', textContent: t('Saved to Downloads') });
  note.setAttribute('role', 'status');
  document.body.appendChild(note);
  setTimeout(() => note.remove(), 4000);
}

// Keep only the current visit and the latest finish in memory. Sync can
// reload the log between darts, so compare the stored throw, not object identity.
let visit = [], latest = null, visitMatch;
const sameThrow = (a, b) => a === b || (a?.ts != null && a.ts === b?.ts
  && a.seg === b.seg && a.mult === b.mult && a.x === b.x && a.y === b.y && a.src === b.src);
function picture(ev) {
  const img = new Image();
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), 5000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = focusCropUrlFor(ev) + '&t=' + Date.now();
  });
}

export function captureCheckout(match, before, after) {
  const ev = match.log.at(-1);
  if (ev?.t !== 'dart' || ev.src !== 'cam') return;
  const p = before.current;
  const left = before.score?.[p] ?? before.left?.[p];
  if (left > 180 || left == null) return;
  const previous = before.turnOver ? [] : before.turn;
  if (visitMatch !== match.id) visit = [];
  visitMatch = match.id;
  visit = previous.map((dart, i) => sameThrow(dart, visit[i]?.dart) ? visit[i] : { dart, image: null });
  visit.push({ dart: ev, image: picture(ev) });
  const won = match.gameId === 'x01'
    ? (after.winner === p && !after.capWin) || (after.legWon?.player === p && !after.legWon.cap)
    : match.gameId === 'c121' ? after.checks[p] > before.checks[p] : after.made[p] > before.made[p];
  if (!won) return;
  latest = {
    id: match.id, slots: visit, name: match.players[p], end: match.log.length,
    total: visit.reduce((sum, { dart }) => sum + value(dart), 0),
  };
}

export function checkoutFor(match) {
  if (!latest || !match || latest.id !== match.id) return null;
  const { slots, end } = latest;
  return slots.every(({ dart }, i) => sameThrow(dart, match.log[end - slots.length + i])) ? latest : null;
}

export async function saveCheckout(match) {
  const card = checkoutFor(match);
  if (!card) return;
  const { slots, total, name } = card;
  const images = await Promise.all(slots.map(s => s.image));
  const canvas = document.createElement('canvas');
  const width = canvas.width = 40 + slots.length * 372;
  canvas.height = 456;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101821';
  ctx.fillRect(0, 0, width, 456);
  ctx.fillStyle = '#66e6bc';
  ctx.font = 'bold 30px system-ui';
  ctx.fillText(t('Checkout') + ' · ' + total, 26, 43, width - 52);
  ctx.fillStyle = '#fff';
  ctx.font = '20px system-ui';
  ctx.fillText(name, 26, 76, width - 210);
  ctx.textAlign = 'right';
  ctx.fillText('Darts S.A.M', width - 26, 76);
  ctx.textAlign = 'center';
  slots.forEach(({ dart }, i) => {
    const x = 26 + i * 372;
    if (images[i]) ctx.drawImage(images[i], x, 98, 360, 270);
    else {
      ctx.font = '20px system-ui';
      ctx.fillText(t('No camera snap'), x + 180, 240, 340);
    }
    ctx.font = 'bold 28px system-ui';
    ctx.fillText(dartLabel(dart) + '  ·  ' + value(dart), x + 180, 420);
  });
  await shareOrDownload(canvas, 'dartssam-checkout-' + total + '.png');
}
