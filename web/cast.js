// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Chromecast Web Sender and live TV display bridge.
// Loads Google's Cast Web Sender SDK lazily when a Cast Application ID is
// configured on an HTTPS (or localhost) origin, and sends the current match
// over a custom Cast channel to web/cast.html (the full animated landscape TV
// receiver). Also mirrors the same payload to BroadcastChannel('dartssam-tv')
// and, on the home server, POST /api/tv so a second monitor or LAN TV browser
// can open /cast.html directly with zero setup.

export const CAST_NAMESPACE = 'urn:x-cast:uk.co.dartssam.tv';
export const TV_CHANNEL = 'dartssam-tv';
export const CAST_SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
export const CAST_MAX_BYTES = 58000;

const APP_ID_RE = /^[0-9A-F]{8}$/;

export function cleanCastAppId(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  return APP_ID_RE.test(s) ? s : null;
}

export function isCastOrigin(loc = globalThis.location) {
  if (!loc) return false;
  if (loc.protocol === 'https:') return true;
  const host = String(loc.hostname || '').toLowerCase();
  return loc.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]');
}

const round1 = n => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 10) / 10 : n);

function compactEntry(e) {
  if (!e || typeof e !== 'object') return e;
  const out = { t: e.t };
  if (e.force) out.force = true;
  if (e.seg != null) out.seg = e.seg;
  if (e.mult != null) out.mult = e.mult;
  if (e.x != null) out.x = round1(e.x);
  if (e.y != null) out.y = round1(e.y);
  if (e.dt != null) out.dt = e.dt;  // a real-time siege's clock: without it no time passes on the TV
  if (e.total != null) out.total = e.total;
  if (e.score != null) out.score = e.score;
  if (e.value != null) out.value = e.value;
  if (e.darts != null) out.darts = e.darts;
  if (e.n != null) out.n = e.n;
  if (e.p != null) out.p = e.p;
  if (e.player != null) out.player = e.player;
  if (e.from != null) out.from = e.from;
  if (e.to != null) out.to = e.to;
  if (e.src != null) out.src = e.src;
  if (e.bot) out.bot = true;
  if (e.bust) out.bust = true;
  if (e.noOut) out.noOut = true;
  if (e.auto) out.auto = true;
  return out;
}

export function trimMatchForCast(match) {
  if (!match) return null;
  // Only timed bouts need the original throw times to replay the same result.
  const timed = match.gameId === 'sumo' && match.opts?.quickBout;
  const entry = e => timed && Number.isFinite(e?.ts) ? { ...compactEntry(e), ts: e.ts } : compactEntry(e);
  const base = {
    ...(timed && match.pauses && { pauses: match.pauses }),
    id: match.id,
    gameId: match.gameId,
    players: Array.isArray(match.players) ? match.players.slice() : [],
    opts: match.opts ?? {},
    log: Array.isArray(match.log) ? match.log.map(entry) : [],
    started: match.started ?? null,
    bots: Array.isArray(match.bots) ? match.bots.slice() : undefined,
    warmup: match.warmup ? {
      darts: match.warmup.darts,
      current: match.warmup.current,
      thrown: Array.isArray(match.warmup.thrown) ? match.warmup.thrown.slice() : [],
      turn: Array.isArray(match.warmup.turn) ? match.warmup.turn.map(compactEntry) : [],
    } : undefined,
  };
  if (JSON.stringify(base).length <= CAST_MAX_BYTES) return base;
  // Rare marathon session (e.g. thousands of darts in Free Mode): strip coordinates from older entries first.
  const stripped = {
    ...base,
    log: base.log.map((e, i) => (i < base.log.length - 12 ? { ...e, x: undefined, y: undefined } : e)),
  };
  if (JSON.stringify(stripped).length <= CAST_MAX_BYTES) return stripped;
  return { ...stripped, log: stripped.log.slice(-600) };
}

export function buildTvPayload({ match, flags = [], theme = 'chalk', midnightHue, midnightVibrance, lang = 'en', opts = {} } = {}) {
  const accent = {};
  if (theme === 'dark-blue') {
    if (Number.isInteger(midnightHue)) accent.midnightHue = midnightHue;
    if (Number.isInteger(midnightVibrance)) accent.midnightVibrance = midnightVibrance;
  }
  if (!match) {
    return { active: false, theme, ...accent, lang, updated: Date.now() };
  }
  return {
    active: true,
    match: trimMatchForCast(match),
    flags: Array.isArray(flags) ? flags.slice() : [],
    theme,
    ...accent,
    lang,
    opts: {
      checkouts: opts.checkouts !== false,
      checkoutHighlight: opts.checkoutHighlight !== false,
      flight: opts.flight !== false,
      ghostDarts: !!opts.ghostDarts,
      tvCam: opts.tvCam !== false,
      sportStats: !!opts.sportStats,
      endReviewed: !!opts.endReviewed,
      holdingDarts: !!opts.holdingDarts,
      simple: !!opts.simple,
      visitFlash: opts.visitFlash !== false,
      sfx: opts.sfx !== false,
      freeAvg: opts.freeAvg !== false,
    },
    updated: Date.now(),
  };
}

export function createCast({
  onChange = () => {},
  getPayload = () => null,
  isLocal = () => false,
  store = null,
  win = globalThis.window,
  doc = globalThis.document,
  fetchFn = globalThis.fetch,
  createChannel = typeof BroadcastChannel === 'function' ? name => new BroadcastChannel(name) : null,
} = {}) {
  let appId = null;
  let sdkLoaded = false;
  let sdkReady = false;
  let castState = 'NO_DEVICES_AVAILABLE';
  let lastKey = '';
  let lastPayload = null;
  let channel = null;

  try {
    channel = createChannel ? createChannel(TV_CHANNEL) : null;
    channel?.unref?.();
  } catch {
    channel = null;
  }

  function context() {
    return win?.cast?.framework?.CastContext?.getInstance?.() ?? null;
  }

  function session() {
    return context()?.getCurrentSession?.() ?? null;
  }

  function sendToSession(payload) {
    const s = session();
    if (!s || !payload) return false;
    try {
      const p = s.sendMessage(CAST_NAMESPACE, payload);
      if (p?.catch) p.catch(() => {});
      return true;
    } catch {
      return false;
    }
  }

  function syncStateFromContext() {
    const ctx = context();
    if (!ctx) return;
    const prev = castState;
    castState = ctx.getCastState?.() || 'NO_DEVICES_AVAILABLE';
    if (castState !== prev) onChange();
  }

  function configureSdk() {
    if (!appId || sdkReady) return;
    const fw = win?.cast?.framework;
    const cc = win?.chrome?.cast;
    if (!fw || !cc) return;
    const ctx = fw.CastContext.getInstance();
    ctx.setOptions({
      receiverApplicationId: appId,
      autoJoinPolicy: cc.AutoJoinPolicy?.ORIGIN_SCOPED ?? 'origin_scoped',
    });
    ctx.addEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, e => {
      castState = e?.castState || ctx.getCastState?.() || 'NO_DEVICES_AVAILABLE';
      onChange();
    });
    ctx.addEventListener(fw.CastContextEventType.SESSION_STATE_CHANGED, e => {
      const st = e?.sessionState;
      const S = fw.SessionState;
      if (st === S.SESSION_STARTED || st === S.SESSION_RESUMED) {
        const fresh = getPayload?.() || lastPayload;
        if (fresh) sendToSession(fresh);
      }
      syncStateFromContext();
      onChange();
    });
    sdkReady = true;
    syncStateFromContext();
    onChange();
  }

  function loadSdk() {
    if (sdkLoaded || !appId || !win || !doc?.head) return;
    if (!isCastOrigin(win.location)) return;
    sdkLoaded = true;
    const prevHook = win.__onGCastApiAvailable;
    win.__onGCastApiAvailable = isAvailable => {
      try { prevHook?.(isAvailable); } catch { /* ignore */ }
      if (isAvailable) configureSdk();
    };
    if (win.cast?.framework && win.chrome?.cast) {
      configureSdk();
      return;
    }
    const el = doc.createElement('script');
    el.src = CAST_SDK_URL;
    el.async = true;
    el.onerror = () => { sdkLoaded = false; };
    doc.head.appendChild(el);
  }

  return {
    init(id) {
      const clean = cleanCastAppId(id);
      if (!clean || clean === appId) return !!appId;
      appId = clean;
      loadSdk();
      return true;
    },
    appId: () => appId,
    ready: () => sdkReady,
    available: () => sdkReady && castState !== 'NO_DEVICES_AVAILABLE',
    connected: () => sdkReady && (castState === 'CONNECTED' || !!session()),
    connecting: () => sdkReady && castState === 'CONNECTING',
    deviceName: () => session()?.getCastDevice?.()?.friendlyName || '',
    async toggle() {
      const ctx = context();
      if (!ctx) return false;
      try {
        await ctx.requestSession();
        return true;
      } catch {
        return false;  // user cancelled picker or closed session
      }
    },
    publish(payload) {
      if (!payload) return;
      const key = JSON.stringify({ ...payload, updated: 0 });
      if (key === lastKey) return;
      lastKey = key;
      lastPayload = payload;
      try { store?.set?.('tvSnapshot', payload); } catch { /* storage full */ }
      try { channel?.postMessage?.(payload); } catch { /* ignore */ }
      sendToSession(payload);
      if (isLocal?.() && typeof fetchFn === 'function') {
        try {
          fetchFn('/api/tv', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }).catch(() => {});
        } catch { /* ignore */ }
      }
    },
  };
}
