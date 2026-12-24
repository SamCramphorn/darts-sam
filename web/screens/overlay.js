// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Live scoreboard overlay for OBS Browser Source and streaming (#/overlay).
// Transparent background by default; receives live match snapshots via /ws,
// GET /api/live, and BroadcastChannel('dartssam-live').
// Only the server at home (the desktop app) passes the game on to another
// browser, which is what OBS is. On the hosted site the overlay follows a game
// in another tab of the same browser and nothing more, so Settings doesn't
// offer it there.

import { $app, THEMES, account, call, esc, flagHtmlFor, screen, setScreen, store } from '../app.js';
import { t } from '../i18n.js';

const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dartssam-live') : null;
channel?.unref?.();  // Node's BroadcastChannel keeps test processes open otherwise
let liveState = null;
let overlayOpts = { pos: 'bottom', compact: false, idle: false, theme: '' };
let loadedInitial = false;

export function parseOverlayOpts(hash = location.hash) {
  const q = hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '';
  const p = new URLSearchParams(q);
  const pos = p.get('pos') === 'top' ? 'top' : 'bottom';
  const compact = p.get('compact') === '1';
  const idle = p.get('idle') === '1';
  const t = p.get('theme') || '';
  const theme = THEMES.some(x => x.id === t) ? t : '';
  return { pos, compact, idle, theme };
}

export function onLiveSnapshot(snap) {
  liveState = snap?.active ? snap : null;
  if (screen === 'overlay') drawOverlay();
}

let lastSent = '';  // what was last published, less its time: the game is drawn far more often than it changes
export function publishLive(snap) {
  const payload = snap?.active ? snap : { active: false, updated: Date.now() };
  const said = JSON.stringify({ ...payload, updated: 0 });
  if (said === lastSent) return;
  lastSent = said;
  try { store.set('liveSnapshot', payload); } catch { /* storage full */ }
  try { channel?.postMessage(payload); } catch { /* ignore */ }
  // (the server at home only: the hosted one has no such address, and what someone playing
  // there without an account does is not sent anywhere)
  if (typeof location !== 'undefined' && location.host && !account.hosted && !account.signedOut) {
    fetch('/api/live', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }
}

if (channel) {
  channel.addEventListener('message', e => onLiveSnapshot(e.data));
}
if (typeof addEventListener === 'function') {
  addEventListener('storage', e => {
    if (e.key === 'liveSnapshot' && e.newValue) {
      try { onLiveSnapshot(JSON.parse(e.newValue)); } catch { /* ignore */ }
    }
  });
}

export async function renderOverlay() {
  overlayOpts = parseOverlayOpts();
  setScreen('overlay');
  document.documentElement.classList.add('obs-overlay');
  document.body.classList.add('obs-overlay');
  if (overlayOpts.theme) {
    for (const t of THEMES) document.documentElement.classList.remove('t-' + t.id);
    document.documentElement.classList.add('t-' + overlayOpts.theme);
  }
  if (!loadedInitial) {
    loadedInitial = true;
    const cached = store.get('liveSnapshot', null);
    if (cached?.active) liveState = cached;
    if (typeof location !== 'undefined' && location.host && !account.hosted && !account.signedOut) {
      call('/api/live', 'GET', undefined, 3000).then(s => {
        if (s && screen === 'overlay') onLiveSnapshot(s);
      }).catch(() => {});
    }
  }
  drawOverlay();
}

export function drawOverlay() {
  if (screen !== 'overlay') return;
  const s = liveState;
  const cls = `obs-stage ${overlayOpts.pos}${overlayOpts.compact ? ' compact' : ''}`;
  if (!s?.active) {
    $app.innerHTML = overlayOpts.idle
      ? `<div class="${cls}"><div class="obs-wait"><span class="dot"></span>${t('Darts S.A.M · Waiting for match…')}</div></div>`
      : `<div class="${cls}"></div>`;
    return;
  }
  const players = s.players ?? [];
  const turn = s.turn ?? [];
  const slots = [0, 1, 2].map(i => turn[i]
    ? `<span class="obs-dart">${esc(turn[i].label)}</span>`
    : `<span class="obs-dart empty">–</span>`).join('');
  const visitBox = s.showTotal === false && !turn.length ? ''
    : `<div class="obs-visit">${slots}${s.showTotal !== false
      ? `<span class="obs-total">${esc(s.visitTotal ?? 0)}</span>` : ''}</div>`;
  const rows = players.map((p, i) => {
    const cur = s.winner == null && i === s.current;
    const win = s.winner === i || (s.winner != null && s.teams?.[i] != null && s.teams[i] === s.teams[s.winner]);
    const flag = flagHtmlFor(p.flag);
    const legs = p.legs != null ? `<span class="obs-legs">${p.sets != null ? `${p.sets}·` : ''}${p.legs}</span>` : '';
    const meta = [p.avg ? t('{avg} avg', { avg: p.avg }) : '', p.small ?? ''].filter(Boolean).join(' · ');
    return `<div class="obs-player ${win ? 'win' : cur ? 'cur' : ''}">
      <span class="obs-turn" aria-hidden="true">${cur ? '▸' : ''}</span>
      <span class="obs-name">${flag}<b>${esc(p.name)}</b>${meta && !overlayOpts.compact ? `<small>${esc(meta)}</small>` : ''}</span>
      ${legs}
      <span class="obs-score">${esc(p.score)}</span>
    </div>`;
  }).join('');
  const pill = s.banner ? `<span class="obs-pill win">${esc(s.banner)}</span>`
    : s.flash ? `<span class="obs-pill ${s.flash.bust ? 'bust' : ''}">${esc(s.flash.text)}</span>`
    : s.checkout ? `<span class="obs-pill co">${esc(s.checkout)}</span>` : '';
  $app.innerHTML = `<div class="${cls}">
    <div class="obs-card" role="region" aria-label="${esc(t('Live scoreboard'))}">
      <div class="obs-head">
        <span class="obs-title">${esc(s.title || s.game || 'Darts S.A.M')}</span>
        ${pill}
        ${visitBox}
      </div>
      <div class="obs-players cols-${Math.min(2, Math.max(1, players.length))}">${rows}</div>
    </div>
  </div>`;
}
