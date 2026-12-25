// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Pure, DOM-free online play client, route/code helpers, match mapping, and
// zero-dependency inline SVG QR code generator (ISO/IEC 18004, Byte mode,
// ECC Level M, Versions 1-8).

import { gameById } from './engine.js';

// ---------- constants & pure helpers ----------
export const ONLINE_VISIT_HOLD_MS = 5000;
export const CHAT_MAX_CHARS = 200;
export const CHAT_MAX_MESSAGES = 50;
export const REACTION_PILLS = [
  { code: 'nice', emoji: '👏', label: 'Nice' },
  { code: '180', emoji: '🔥', label: '180!' },
  { code: 'unlucky', emoji: '😬', label: 'Unlucky' },
  { code: 'gg', emoji: '🤝', label: 'GG' },
];

export function canOnlineUndo(room, myAccountId, logLen = null) {
  if (!room || myAccountId == null) return false;
  if (room.status !== 'playing') return false;
  if (room.pendingCorrection) return false;
  const seat = room.seats?.[room.turnSeat ?? 0];
  if (!seat || seat.controllerAccountId !== myAccountId) return false;
  const len = logLen ?? (Array.isArray(room.log) ? room.log.length : (room.logLen ?? 0));
  const visitStart = room.visitStart ?? len;
  return len > visitStart;
}

export function canRequestCorrection(room, myAccountId, logLen = null) {
  if (!room || myAccountId == null) return false;
  if (room.status !== 'playing') return false;
  if (room.pendingCorrection) return false;
  if (room.holdUntil && room.holdUntil > Date.now()) return false;
  const prev = room.prevVisit;
  if (!prev || prev.end <= prev.start) return false;
  const prevSeat = room.seats?.[prev.seat];
  if (!prevSeat || prevSeat.controllerAccountId !== myAccountId) return false;
  const turnSeat = room.seats?.[room.turnSeat ?? 0];
  if (turnSeat && turnSeat.controllerAccountId === myAccountId) return false;
  const len = logLen ?? (Array.isArray(room.log) ? room.log.length : (room.logLen ?? 0));
  const visitStart = room.visitStart ?? len;
  return len === visitStart;
}

export function shouldShowReactions({ isOnline = false, simple = false, muted = false, isMyTurn = false, finished = false } = {}) {
  return Boolean(isOnline && !simple && !muted && (!isMyTurn || finished));
}

export function cleanChatText(raw) {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(/[\r\n\t]+/g, ' ').replace(/[\x00-\x1f\x7f]/g, '').trim();
  if (!text) return '';
  return text.length > CHAT_MAX_CHARS ? text.slice(0, CHAT_MAX_CHARS).trimEnd() : text;
}

export function shouldShowChat({ isOnline = false, simple = false, tv = false, muted = false } = {}) {
  return Boolean(isOnline && !simple && !tv && !muted);
}

export function shouldShowRtc({ isOnline = false, simple = false, tv = false } = {}) {
  return Boolean(isOnline && !simple && !tv);
}

// ---------- 3-dart live camera close-up helpers (ONL-15) ----------
export const DART_SNAP_SLOTS = 3;
export const DART_SNAP_MAX_BYTES = 60 * 1024;

export function hasCameraSeat(room, { localCameraActive = false } = {}) {
  if (localCameraActive) return true;
  const seats = Array.isArray(room?.seats) ? room.seats : [];
  return seats.some(s => s?.inputMode === 'multi-cam');
}

export function shouldShowDartCams({
  isOnline = false,
  simple = false,
  arcade = false,
  enabled = null,
  hasCameras = false,
  pad = false,
  summary = false,
} = {}) {
  if (!isOnline || simple || arcade || pad || summary) return false;
  return enabled === null ? Boolean(hasCameras) : Boolean(enabled);
}

export function focusCropUrlFor(ev, radius = 45) {
  const seg = Number.isInteger(ev?.seg) ? ev.seg : 20;
  const mult = Number.isInteger(ev?.mult) ? ev.mult : 3;
  const rad = Math.max(25, Math.min(140, Number.isFinite(Number(radius)) ? Number(radius) : 45));
  const params = new URLSearchParams({
    seg: String(seg),
    mult: String(mult),
    radius: String(rad),
  });
  if (typeof ev?.x === 'number' && Number.isFinite(ev.x) && typeof ev?.y === 'number' && Number.isFinite(ev.y)) {
    const cx = Math.max(-230, Math.min(230, ev.x));
    const cy = Math.max(-230, Math.min(230, ev.y));
    params.set('x', String(+cx.toFixed(1)));
    params.set('y', String(+cy.toFixed(1)));
  }
  return `/api/cameras/focus.jpg?${params.toString()}`;
}

export function snapUrlFor(roomId, snapId) {
  return `/api/rooms/${encodeURIComponent(roomId)}/snap/${encodeURIComponent(snapId)}`;
}

export function emptyVisitSnaps() {
  return [null, null, null];
}

export function applyVisitSnap(slots, snap) {
  const base = Array.isArray(slots) && slots.length === DART_SNAP_SLOTS ? [...slots] : emptyVisitSnaps();
  if (!snap || !Number.isInteger(snap.slot) || snap.slot < 0 || snap.slot >= DART_SNAP_SLOTS) return base;
  base[snap.slot] = { ...snap };
  return base;
}

// ---------- room setup wizard helpers ----------
export const ONLINE_WIZARD_STEPS = ['game', 'rules', 'lobby'];
const ONLINE_HUB_TABS = new Set(['create', 'join', 'friends']);

export function resolveOnlineHubTab({ tab = 'create', hasJoinCode = false } = {}) {
  if (hasJoinCode) return 'join';
  return ONLINE_HUB_TABS.has(tab) ? tab : 'create';
}

export function resolveOnlineWizardStep({ hasRoom = false, step = 1 } = {}) {
  if (hasRoom) return 3;
  const n = Math.trunc(Number(step));
  if (!Number.isFinite(n) || n <= 1) return 1;
  return Math.min(2, n);
}

export function nextOnlineWizardStep(step, dir) {
  return Math.min(2, Math.max(1, (Number(step) || 1) + (Number(dir) || 0)));
}

export const SHOT_TIMER_CHOICES = [0, 20, 30, 45, 60];

export function syncOnlineGameOpts(gameId, currentOpts = {}, { arcadeOn = false } = {}) {
  let id = gameId;
  if (id === 'zombies' && !arcadeOn) id = 'x01';
  const game = gameById(id) ?? gameById('x01');
  const opts = { ...(currentOpts ?? {}) };
  game.restorePreset?.(opts);
  if (game.id === 'football-soccer' && !opts.goalMode && opts.goalDouble) opts.goalMode = 'fixed';
  for (const o of game.options ?? []) {
    const v = opts[o.key];
    const valid = o.choices
      ? o.choices.some(c => c[0] === v)
      : (Number.isInteger(v) && v >= o.min && v <= o.max);
    if (!valid) opts[o.key] = o.default;
  }
  // A room cannot pass control to the opponent to choose a jack mid-visit.
  if (game.id === 'petanque') opts.deadJack = false;
  // The room server only passes on throws, so a colour can't be named before one.
  if (game.id === 'snooker') opts.callColour = false;
  // A timed bout needs a single clock shared by both players.
  if (game.id === 'sumo') {
    opts.quickBout = false;
    if (opts.boutRounds === -1) opts.boutRounds = 8;
  }
  const st = Number(opts.shotTimer);
  opts.shotTimer = SHOT_TIMER_CHOICES.includes(st) ? st : 0;
  if (game.id === 'zombies') {
    opts.pace = 'turn';
    opts.run = 'random'; // Online matches and rematches get their seed from the room server.
    opts.rules = 1;
  }
  return { game, opts };
}

export function onlineOptionsForGame(game, opts = {}) {
  if (!game || !Array.isArray(game.options) || !game.options.length) return [];
  const out = [];
  for (const opt of game.options) {
    if (['football-soccer', 'english-cricket'].includes(game.id) && opt.visible && !opt.visible(opts)) continue;
    if (game.id === 'petanque' && opt.key === 'deadJack') continue;
    if (game.id === 'snooker' && opt.key === 'callColour') continue;
    if (game.id === 'sumo' && opt.key === 'boutRounds') {
      out.push({ opt: { ...opt, choices: opt.choices.filter(([n]) => n !== -1) }, locked: false });
      continue;
    }
    if (game.id === 'bullseye') {
      const mode = opts?.mode ?? 'darts';
      if (mode === 'darts' && opt.key === 'target') continue;
      if (mode === 'race' && opt.key === 'darts') continue;
    }
    if (game.id === 'zombies' && opt.key === 'run') continue;
    if (game.id === 'zombies' && opt.key === 'pace') {
      out.push({ opt, locked: true, lockedLabel: 'Turn-based' });
      continue;
    }
    out.push({ opt, locked: false });
  }
  return out;
}

// ---------- friends & real presence helpers ----------
// A missing metric means no sample yet. Keep real zeroes visible, even for
// someone whose only recorded result so far is a disconnect.
export function profileMetrics(profile) {
  const p = profile ?? {};
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const total = count(p.matches_done) && count(p.matches_dnf) ? p.matches_done + p.matches_dnf : 0;
  return {
    average: Number.isFinite(p.avg_3d) ? p.avg_3d.toFixed(2) : '—',
    completion: total ? Math.round(100 * p.matches_done / total) + '%' : '—',
    camera: Number.isFinite(p.cam_pct) ? Math.round(p.cam_pct) + '%' : '—',
    pace: Number.isFinite(p.turn_pace_s) ? Math.round(p.turn_pace_s) + ' s' : '—',
    tier: typeof p.career_tier === 'string' ? p.career_tier : null,
    wave: count(p.zombie_wave) ? p.zombie_wave : null,
    record: count(p.h2h?.won) && count(p.h2h?.lost) ? `${p.h2h.won}–${p.h2h.lost}` : '—',
  };
}

export const PRESENCE_ORDER = {
  in_lobby: 0,
  in_game: 1,
  online: 2,
  offline: 3,
};

export function presenceLabel(state) {
  if (state === 'in_lobby') return 'In Lobby';
  if (state === 'in_game') return 'In Match';
  if (state === 'online') return 'Online';
  return 'Offline';
}

export function sortFriendsByPresence(list = []) {
  const arr = Array.isArray(list) ? [...list] : [];
  return arr.sort((a, b) => {
    const oa = PRESENCE_ORDER[a?.presence] ?? PRESENCE_ORDER.offline;
    const ob = PRESENCE_ORDER[b?.presence] ?? PRESENCE_ORDER.offline;
    if (oa !== ob) return oa - ob;
    return String(a?.nickname || '').localeCompare(String(b?.nickname || ''), undefined, { sensitivity: 'base' });
  });
}

export function applyPresenceUpdate(friendsState, msg) {
  if (!friendsState || !Array.isArray(friendsState.accepted) || !msg?.accountId) return friendsState;
  const idx = friendsState.accepted.findIndex(f => f?.accountId === msg.accountId);
  if (idx === -1) return friendsState;
  const nextState = msg.state || 'offline';
  if (friendsState.accepted[idx].presence === nextState) return friendsState;
  const accepted = friendsState.accepted.map((f, i) => (i === idx ? { ...f, presence: nextState } : f));
  return { ...friendsState, accepted };
}

// ---------- invite codes & hash routes ----------
const CODE_RE = /^[A-Z0-9]{6}$/;
const ROOM_ID_RE = /^[\w-]{1,64}$/;

export function normalizeCode(raw) {
  const clean = String(raw ?? '').toUpperCase().replace(/[\s-]+/g, '');
  return CODE_RE.test(clean) ? clean : null;
}

export function formatCode(code) {
  const clean = normalizeCode(code);
  return clean ? `${clean.slice(0, 3)}-${clean.slice(3)}` : String(code ?? '');
}

// Parse 3-segment #/online hash parts (['online'], ['online', 'join', code],
// ['online', 'room', roomId]). Returns null if parts does not start with 'online'.
export function parseOnlineHash(parts) {
  if (!Array.isArray(parts) || parts[0] !== 'online') return null;
  if (parts.length === 1) return { screen: 'online' };
  if (parts[1] === 'join' && parts.length === 3) {
    const code = normalizeCode(parts[2]);
    return code ? { screen: 'online', joinCode: code } : { screen: 'online', invalidCode: true };
  }
  if (parts[1] === 'room' && parts.length === 3 && ROOM_ID_RE.test(parts[2])) {
    return { screen: 'online', roomId: parts[2] };
  }
  return { screen: 'online' };
}

// ---------- match mapping & event sanitisation ----------
// Group seats by controllerAccountId preserving first-seen board order.
export function groupSeatsByBoard(seats = []) {
  const list = Array.isArray(seats) ? seats : [];
  const byKey = new Map();
  const groups = [];
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    const cid = s?.controllerAccountId ?? `seat-${i}`;
    let group = byKey.get(cid);
    if (!group) {
      group = {
        controllerAccountId: s?.controllerAccountId ?? null,
        boardName: s?.displayName || 'Player',
        seats: [],
      };
      byKey.set(cid, group);
      groups.push(group);
    }
    if (!s?.isGuest && s?.displayName) group.boardName = s.displayName;
    group.seats.push(s);
  }
  return groups;
}

// How an abandoned room ended, for the saved copy of it: a forfeit (the stayer won, as an index into
// room.seats), a void (nobody won), or null when the room did not end by abandonment.
export function onlineEnd(room) {
  if (room?.status !== 'abandoned') return null;
  const seats = Array.isArray(room.seats) ? room.seats : [];
  const winner = seats.findIndex(s => s?.seat === room.winnerSeat);
  return room.winnerSeat != null && winner >= 0 ? { how: 'forfeit', winner } : { how: 'void' };
}

// Convert a server/rooms.py room snapshot into an engine.js-compatible match.
export function roomToMatch(room, myAccountId = null) {
  const seats = Array.isArray(room?.seats) ? room.seats : [];
  const gameId = room?.gameId || 'x01';
  const game = gameById(gameId);
  const opts = { ...(room?.opts ?? {}) };
  if (gameId === 'football-soccer') {
    if (!opts.goalMode && opts.goalDouble) opts.goalMode = 'fixed';
    // Both clients must draw the same doubles, including after a reconnect.
    if (opts.seed == null && ['random', 'changing'].includes(opts.goalMode)) {
      opts.seed = [...String(room.id)].reduce((n, c) => (31 * n + c.charCodeAt(0)) >>> 0, 0);
    }
  }
  // A room made while this could still be switched on would wait for a colour nobody can name.
  if (gameId === 'snooker') opts.callColour = false;
  // Existing rooms were created without a round limit.
  if (gameId === 'sumo' && opts.boutRounds == null) opts.boutRounds = 0;
  game?.restorePreset?.(opts);
  if (game?.options) {
    for (const o of game.options) {
      if (['cricketFormat', 'cricketOvers'].includes(o.key) && !opts.cricketFormat) continue;
      if (opts[o.key] == null) opts[o.key] = o.key === 'playLimit' ? 0 : o.default;
    }
  }
  if (gameId === 'english-cricket') {
    // Rebuild the engine limit from the room’s selected overs.
    if (opts.cricketFormat) Object.assign(opts, game.initOpts(opts));
  } else if (game?.initOpts) {
    const extra = game.initOpts(opts) || {};
    for (const [k, v] of Object.entries(extra)) {
      if (opts[k] == null) opts[k] = v;
    }
  }
  if (gameId === 'zombies') {
    opts.pace = 'turn';
    if (opts.rules == null) opts.rules = 1;
  }
  const log = Array.isArray(room.log) ? room.log.map(ev => ({ ...ev })) : [];
  return {
    id: room.id,
    gameId,
    players: seats.map(s => s.displayName || 'Player'),
    playerIds: seats.map((_, i) => i + 1),
    bots: seats.map(() => null),
    darts: seats.map(() => null),
    opts,
    log,
    started: room.created ?? room.createdAt ?? Date.now(),
    seq: room.seq ?? 0,
    online: {
      roomId: room.id,
      code: room.code ?? null,
      hostId: room.hostId ?? null,
      seats: seats.map(s => ({ ...s })),
      turnSeat: room.turnSeat ?? 0,
      status: room.status ?? 'lobby',
      winnerSeat: room.winnerSeat ?? null,
      myAccountId: myAccountId ?? null,
      seq: room.seq ?? 0,
      logLen: log.length,
      holdUntil: room.holdUntil ?? null,
      visitStart: room.visitStart ?? log.length,
      prevVisit: room.prevVisit ? { ...room.prevVisit } : null,
      pendingCorrection: room.pendingCorrection ? { ...room.pendingCorrection } : null,
      rematch: room.rematch ? { ...room.rematch, votes: [...(room.rematch.votes ?? [])] } : null,
    },
  };
}

// Strip UI-only keys (e.g. _remote) so events match server/rooms.py validate_ev().
export function sanitizeEv(ev) {
  if (!ev || typeof ev !== 'object') throw new Error('Event must be an object.');
  const kind = ev.t;
  if (kind === 'dart') {
    const out = { t: 'dart', seg: ev.seg, mult: ev.mult };
    if (typeof ev.x === 'number' && Number.isFinite(ev.x)) out.x = ev.x;
    if (typeof ev.y === 'number' && Number.isFinite(ev.y)) out.y = ev.y;
    if (Number.isInteger(ev.ts) && ev.ts >= 0) out.ts = ev.ts;
    if (typeof ev.src === 'string' && ev.src.length <= 16) out.src = ev.src;
    return out;
  }
  if (kind === 'next') {
    const out = { t: 'next' };
    if (typeof ev.force === 'boolean') out.force = ev.force;
    return out;
  }
  if (kind === 'bust') return { t: 'bust' };
  if (kind === 'visit') {
    const out = { t: 'visit', total: ev.total };
    if (Number.isInteger(ev.darts)) out.darts = ev.darts;
    return out;
  }
  throw new Error('Unknown event type.');
}

// ---------- zero-dependency QR Code (Byte mode, ECC M, Versions 1-8) ----------
// [version, dataCodewords, blocks: [[count, dataPerBlock, ecPerBlock], ...], alignCenters]
const QR_VERSIONS_M = [
  [1, 16, [[1, 16, 10]], []],
  [2, 28, [[1, 28, 16]], [6, 18]],
  [3, 44, [[1, 44, 26]], [6, 22]],
  [4, 64, [[2, 32, 18]], [6, 26]],
  [5, 86, [[2, 43, 24]], [6, 30]],
  [6, 108, [[4, 27, 16]], [6, 34]],
  [7, 124, [[4, 31, 18]], [6, 22, 38]],
  [8, 154, [[2, 38, 22], [2, 39, 22]], [6, 24, 42]],
];

// GF(256) tables with primitive polynomial 0x11D.
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]]);

function rsGenerator(ecCount) {
  let poly = [1];
  for (let i = 0; i < ecCount; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecCount) {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j++) rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
}

function bchFormatM(mask) {
  // ECC level M = 00 (2 bits), mask = 0..7 (3 bits).
  const data = mask & 7;
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersion(ver) {
  let rem = ver << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
  }
  return (ver << 12) | rem;
}

function encodeCodewords(bytes, dataCodewords, blockSpec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8); // 8-bit count for Versions 1-9
  for (const b of bytes) pushBits(b, 8);
  const capBits = dataCodewords * 8;
  const term = Math.min(4, capBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const data = new Uint8Array(dataCodewords);
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    data[i >> 3] = v;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length >> 3, p = 0; i < dataCodewords; i++, p ^= 1) data[i] = pads[p];

  // Split into RS blocks and interleave data + EC codewords.
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  let maxData = 0;
  let ecLen = 0;
  for (const [count, dLen, eLen] of blockSpec) {
    ecLen = eLen;
    if (dLen > maxData) maxData = dLen;
    for (let b = 0; b < count; b++) {
      const slice = data.subarray(offset, offset + dLen);
      offset += dLen;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, eLen));
    }
  }
  const out = [];
  for (let i = 0; i < maxData; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const blk of ecBlocks) out.push(blk[i]);
  }
  return out;
}

const MASK_FNS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(grid, size) {
  let score = 0;
  // N1: 5+ consecutive same-colour modules in rows and columns.
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) run++;
      else { if (run >= 5) score += 3 + (run - 5); run = 1; }
    }
    if (run >= 5) score += 3 + (run - 5);
  }
  // N2: 2x2 blocks of same colour.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }
  // N3: finder-like 1:1:3:1:1 patterns with 4-module light margin.
  const matchP = (get, len) => {
    for (let i = 0; i <= len - 11; i++) {
      const a = get(i), b = get(i + 1), c = get(i + 2), d = get(i + 3), e = get(i + 4),
        f = get(i + 5), g = get(i + 6), h = get(i + 7), k = get(i + 8), l = get(i + 9), m = get(i + 10);
      if ((a && !b && c && d && e && !f && g && !h && !k && !l && !m)
        || (!a && !b && !c && !d && e && !f && g && h && k && !l && m)) score += 40;
    }
  };
  for (let r = 0; r < size; r++) matchP(i => grid[r][i], size);
  for (let c = 0; c < size; c++) matchP(i => grid[i][c], size);
  // N4: dark module ratio deviation from 50%.
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (grid[r][c]) dark++;
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function qrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  const entry = QR_VERSIONS_M.find(([, dataCw]) => bytes.length <= dataCw - 2);
  if (!entry) throw new RangeError('QR payload exceeds 152 bytes.');
  const [version, dataCw, blockSpec, align] = entry;
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = v ? 1 : 0;
      isFunc[r][c] = 1;
    }
  };

  // Finder patterns + 1-module white separators.
  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr, c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const on = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6
          && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, on ? 1 : 0);
      }
    }
  };
  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  // Timing patterns.
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, (i & 1) === 0 ? 1 : 0);
    setFunc(i, 6, (i & 1) === 0 ? 1 : 0);
  }

  // Alignment patterns.
  for (const r of align) {
    for (const c of align) {
      if (isFunc[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const on = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
          setFunc(r + dr, c + dc, on ? 1 : 0);
        }
      }
    }
  }

  // Reserve format info strips + fixed dark module.
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) { setFunc(8, i, 0); setFunc(i, 8, 0); }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, 0);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, 0);
  setFunc(size - 8, 8, 1);

  // Version info blocks for Versions 7 & 8.
  if (version >= 7) {
    const vb = bchVersion(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vb >> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(b, a, bit);
      setFunc(a, b, bit);
    }
  }

  // Place interleaved codewords in zigzag columns.
  const codewords = encodeCodewords(bytes, dataCw, blockSpec);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (isFunc[r][c]) continue;
        const bit = bitIdx < totalBits ? (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1 : 0;
        grid[r][c] = bit;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  const writeFormat = (mat, mask) => {
    const fmt = bchFormatM(mask);
    const tl = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
    ];
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >> (14 - i)) & 1;
      const [r, c] = tl[i];
      mat[r][c] = bit;
      if (i < 7) mat[size - 1 - i][8] = bit;
      else mat[8][size - 15 + i] = bit;
    }
    mat[size - 8][8] = 1;
  };

  // Pick the mask with the lowest ISO penalty.
  let best = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const fn = MASK_FNS[m];
    const cand = grid.map((row, r) => {
      const copy = new Uint8Array(row);
      for (let c = 0; c < size; c++) if (!isFunc[r][c] && fn(r, c)) copy[c] ^= 1;
      return copy;
    });
    writeFormat(cand, m);
    const sc = penalty(cand, size);
    if (sc < bestScore) { bestScore = sc; best = cand; }
  }

  return { size, version, modules: best.map(row => Array.from(row, v => v === 1)) };
}

const escAttr = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function qrSvg(text, { label = 'QR code' } = {}) {
  const { size, modules } = qrMatrix(text);
  const quiet = 4;
  const total = size + quiet * 2;
  const parts = [];
  for (let r = 0; r < size; r++) {
    const y = r + quiet;
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) parts.push(`M${c + quiet} ${y}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${escAttr(label)}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${parts.join('')}" fill="#111111"/></svg>`;
}

// ---------- stateful online room client ----------
const SUB_STATUSES = new Set(['lobby', 'playing', 'confirming', 'finished']);

export function createOnlineClient({ api, wsSend, getAccountId, uploadFetch, onRoom, onEvent, onError, onCorrectReq, onCorrectRes, onReact, onChat, onRematch, onPresence, onFriends, onInvite, onInviteDeclined, onRtcState, onRtcSignal, onSnap } = {}) {
  let room = null;
  let friends = null;
  let inFlight = false;
  let pendingAct = null;
  let opSeq = 0;
  let error = '';
  let notice = '';
  let chat = [];
  let chatRoomId = null;
  let chatUnread = 0;
  let chatOpen = false;
  let rtcPeers = {};
  let visitSnaps = emptyVisitSnaps();
  let snapVisitKey = '';

  const resetVisitSnaps = () => {
    visitSnaps = emptyVisitSnaps();
    snapVisitKey = '';
  };

  const syncSnapsFromRoom = (r) => {
    if (!r) {
      resetVisitSnaps();
      return;
    }
    const log = Array.isArray(r.log) ? r.log : [];
    const visitStart = r.visitStart ?? log.length;
    const dartCount = log.slice(visitStart).filter(e => e?.t === 'dart').length;
    if (dartCount === 0 && r.status !== 'confirming') {
      resetVisitSnaps();
      return;
    }
    let targetSeat = r.turnSeat ?? 0;
    let targetStart = visitStart;
    let maxSlot = dartCount;
    if (r.status === 'confirming') {
      if (dartCount > 0) {
        targetSeat = r.winnerSeat != null ? r.winnerSeat : (r.turnSeat ?? 0);
        targetStart = visitStart;
        maxSlot = dartCount;
      } else if (r.prevVisit) {
        targetSeat = r.prevVisit.seat;
        targetStart = r.prevVisit.start;
        maxSlot = DART_SNAP_SLOTS;
      } else {
        resetVisitSnaps();
        return;
      }
    }
    const key = `${r.id}:${targetSeat}:${targetStart}`;
    if (Array.isArray(r.snaps)) {
      let next = emptyVisitSnaps();
      for (const sn of r.snaps) {
        if (
          sn && Number.isInteger(sn.slot) && sn.slot >= 0 && sn.slot < maxSlot
          && sn.fromSeat === targetSeat && sn.visitStart === targetStart
        ) {
          next = applyVisitSnap(next, sn);
        }
      }
      visitSnaps = next;
      snapVisitKey = key;
    } else if (snapVisitKey === key) {
      const next = [...visitSnaps];
      for (let i = maxSlot; i < DART_SNAP_SLOTS; i++) next[i] = null;
      visitSnaps = next;
    } else {
      visitSnaps = emptyVisitSnaps();
      snapVisitKey = key;
    }
  };

  const resetChat = (nextRoomId = null) => {
    chat = [];
    chatUnread = 0;
    chatOpen = false;
    chatRoomId = nextRoomId;
  };

  const resetRtcPeers = () => {
    rtcPeers = {};
  };

  const syncRtcFromRoom = (r) => {
    if (!r) {
      resetRtcPeers();
      return;
    }
    if (r.rtcPeers && typeof r.rtcPeers === 'object') {
      const next = {};
      for (const [aid, st] of Object.entries(r.rtcPeers)) {
        if (st && typeof st === 'object') {
          next[aid] = { audio: !!st.audio, video: !!st.video, source: st.video ? (st.source || 'cam') : 'none' };
        }
      }
      rtcPeers = next;
    } else if (r.id !== chatRoomId) {
      resetRtcPeers();
    }
  };

  const syncChatFromRoom = (r) => {
    if (!r) {
      resetChat(null);
      return;
    }
    if (r.id !== chatRoomId) {
      resetChat(r.id);
    }
    if (!Array.isArray(r.chat)) return;
    const seen = new Set();
    const next = [];
    for (const m of r.chat) {
      if (!m || typeof m !== 'object' || !m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      next.push(m);
    }
    chat = next.slice(-CHAT_MAX_MESSAGES);
  };

  const makeOpId = () => `${Date.now().toString(36)}-${(++opSeq).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const subscribe = (r = room) => {
    if (!r || !SUB_STATUSES.has(r.status)) return false;
    return !!wsSend?.({ type: 'room.sub', roomId: r.id, sinceSeq: r.seq ?? 0 });
  };

  const reconcilePending = () => {
    if (!pendingAct) return;
    if (!room || pendingAct.roomId !== room.id) {
      pendingAct = null;
      return;
    }
    const seq = room.seq ?? 0;
    if (seq > pendingAct.baseSeq || room.status !== 'playing') {
      pendingAct = null;
      return;
    }
    if (seq === pendingAct.baseSeq) {
      const sent = !!wsSend?.(pendingAct);
      if (sent) inFlight = true;
    }
  };

  async function createRoom({ gameId = 'x01', opts = {}, displayName, inputMode } = {}) {
    error = '';
    notice = '';
    const res = await api('/rooms', 'POST', { gameId, opts, displayName, inputMode });
    room = res.room ?? null;
    inFlight = false;
    pendingAct = null;
    syncRtcFromRoom(room);
    syncChatFromRoom(room);
    syncSnapsFromRoom(room);
    subscribe(room);
    onRoom?.(room, { kind: 'create' });
    return room;
  }

  async function joinRoom({ code, displayName, inputMode } = {}) {
    const clean = normalizeCode(code);
    if (!clean) throw new Error('Enter a 6-character room code.');
    error = '';
    notice = '';
    const res = await api('/rooms/join', 'POST', { code: clean, displayName, inputMode });
    room = res.room ?? null;
    inFlight = false;
    pendingAct = null;
    syncRtcFromRoom(room);
    syncChatFromRoom(room);
    syncSnapsFromRoom(room);
    subscribe(room);
    onRoom?.(room, { kind: 'join' });
    return room;
  }

  async function activeRoom() {
    const res = await api('/rooms/active', 'GET');
    return res?.room ?? null;
  }

  async function leaveRoomById(roomId) {
    if (!roomId) return null;
    error = '';
    const res = await api(`/rooms/${encodeURIComponent(roomId)}/leave`, 'POST');
    if (room?.id === roomId) {
      room = null;
      inFlight = false;
      pendingAct = null;
      resetChat(null);
      resetRtcPeers();
      resetVisitSnaps();
      onRoom?.(null, { kind: 'leave', roomId });
    }
    return res;
  }

  function abandonedNotice(ended, previous) {
    const winner = ended.seats?.[ended.winnerSeat]?.controllerAccountId;
    if (winner && winner === getAccountId?.()) return 'Won by forfeit';
    if (ended.winnerSeat == null && previous?.seats?.length === 2 && previous.gameId !== 'zombies'
        && ['playing', 'confirming'].includes(previous.status)) return 'Match void';
    return 'The host closed the room.';
  }

  async function loadRoom(roomId) {
    error = '';
    const res = await api(`/rooms/${encodeURIComponent(roomId)}`, 'GET');
    room = res.room ?? null;
    inFlight = false;
    pendingAct = null;
    if (room?.status === 'abandoned') {
      notice = abandonedNotice(room);
      room = null;
      resetChat(null);
      resetRtcPeers();
      resetVisitSnaps();
      onRoom?.(null, { abandoned: true, roomId, notice });
      return null;
    }
    syncRtcFromRoom(room);
    syncChatFromRoom(room);
    syncSnapsFromRoom(room);
    subscribe(room);
    onRoom?.(room, { kind: 'load' });
    return room;
  }

  async function startRoom() {
    if (!room) return null;
    error = '';
    const res = await api(`/rooms/${encodeURIComponent(room.id)}/start`, 'POST');
    room = res.room ?? room;
    inFlight = false;
    pendingAct = null;
    onRoom?.(room, { kind: 'start' });
    return room;
  }

  async function addLocalSeat(displayName) {
    if (!room) return null;
    error = '';
    const res = await api(`/rooms/${encodeURIComponent(room.id)}/seats`, 'POST', { action: 'add_local', displayName });
    room = res.room ?? room;
    onRoom?.(room, { kind: 'seats' });
    return room;
  }

  async function removeLocalSeat(seat = null) {
    if (!room) return null;
    error = '';
    const body = seat != null ? { action: 'remove_local', seat } : { action: 'remove_local' };
    const res = await api(`/rooms/${encodeURIComponent(room.id)}/seats`, 'POST', body);
    room = res.room ?? room;
    onRoom?.(room, { kind: 'seats' });
    return room;
  }

  async function leaveRoom() {
    if (!room) return null;
    const id = room.id;
    error = '';
    try {
      const res = await api(`/rooms/${encodeURIComponent(id)}/leave`, 'POST');
      room = null;
      inFlight = false;
      pendingAct = null;
      resetChat(null);
      resetRtcPeers();
      resetVisitSnaps();
      onRoom?.(null, { kind: 'leave', roomId: id });
      return res;
    } catch (e) {
      room = null;
      inFlight = false;
      pendingAct = null;
      resetChat(null);
      resetRtcPeers();
      resetVisitSnaps();
      onRoom?.(null, { kind: 'leave', roomId: id });
      throw e;
    }
  }

  function setReady(ready) {
    if (!room) return false;
    return !!wsSend?.({ type: 'room.ready', roomId: room.id, ready: !!ready });
  }

  function sendAct({ baseSeq, ev, turnEnd = false, nextSeat = null, finished = false, winnerSeat = null, holdMs = 0 } = {}) {
    if (!room || inFlight) return false;
    const cleanEv = sanitizeEv(ev);
    const payload = {
      type: 'room.act',
      roomId: room.id,
      opId: makeOpId(),
      baseSeq: baseSeq ?? room.seq ?? 0,
      ev: cleanEv,
      turnEnd: !!turnEnd,
      finished: !!finished,
    };
    if (nextSeat != null) payload.nextSeat = nextSeat;
    if (winnerSeat != null) payload.winnerSeat = winnerSeat;
    if (holdMs > 0) payload.holdMs = holdMs;
    const sent = !!wsSend?.(payload);
    if (!sent) return false;
    inFlight = true;
    pendingAct = payload;
    return true;
  }

  function sendUndo({ baseSeq, index = null } = {}) {
    if (!room || inFlight) return false;
    const payload = {
      type: 'room.undo',
      roomId: room.id,
      opId: makeOpId(),
      baseSeq: baseSeq ?? room.seq ?? 0,
    };
    if (index != null) payload.index = index;
    const sent = !!wsSend?.(payload);
    if (!sent) return false;
    inFlight = true;
    pendingAct = payload;
    return true;
  }

  function sendEdit({ baseSeq, index, ev, turnEnd, nextSeat = null, finished = false, winnerSeat = null, holdMs = 0 } = {}) {
    if (!room || inFlight) return false;
    const cleanEv = sanitizeEv(ev);
    const payload = {
      type: 'room.edit',
      roomId: room.id,
      opId: makeOpId(),
      baseSeq: baseSeq ?? room.seq ?? 0,
      index,
      ev: cleanEv,
    };
    if (typeof turnEnd === 'boolean') payload.turnEnd = turnEnd;
    if (nextSeat != null) payload.nextSeat = nextSeat;
    if (finished) payload.finished = true;
    if (winnerSeat != null) payload.winnerSeat = winnerSeat;
    if (holdMs > 0) payload.holdMs = holdMs;
    const sent = !!wsSend?.(payload);
    if (!sent) return false;
    inFlight = true;
    pendingAct = payload;
    return true;
  }

  function sendHandoff() {
    if (!room) return false;
    return !!wsSend?.({ type: 'room.handoff', roomId: room.id });
  }

  function sendCorrectReq({ index, ev, nextSeat = null, finished = false, winnerSeat = null } = {}) {
    if (!room) return false;
    const payload = {
      type: 'room.correct.req',
      roomId: room.id,
      reqId: makeOpId(),
      index,
      ev: ev == null ? null : sanitizeEv(ev),
    };
    if (nextSeat != null) payload.nextSeat = nextSeat;
    if (finished) payload.finished = true;
    if (winnerSeat != null) payload.winnerSeat = winnerSeat;
    return !!wsSend?.(payload);
  }

  function sendCorrectRes({ reqId, accept } = {}) {
    if (!room || !reqId) return false;
    return !!wsSend?.({
      type: 'room.correct.res',
      roomId: room.id,
      reqId,
      accept: !!accept,
    });
  }

  function sendReact(code) {
    if (!room || !code) return false;
    return !!wsSend?.({ type: 'room.react', roomId: room.id, code });
  }

  function sendChat(rawText) {
    if (!room) return false;
    const text = cleanChatText(rawText);
    if (!text) return false;
    return !!wsSend?.({ type: 'room.chat', roomId: room.id, text });
  }

  function setChatOpen(open) {
    chatOpen = !!open;
    if (chatOpen) chatUnread = 0;
    return chatOpen;
  }

  function markChatRead() {
    chatUnread = 0;
  }

  function sendInputMode(inputMode) {
    if (!room || !inputMode) return false;
    return !!wsSend?.({ type: 'room.input', roomId: room.id, inputMode });
  }

  function sendLeg({ seq, legsEnded }) {
    if (!room || room.status !== 'playing' || seq !== room.seq || !(legsEnded > 0)
        || room.gameId === 'zombies' || room.seats?.length !== 2
        || room.seats[0].controllerAccountId === room.seats[1].controllerAccountId) return false;
    return !!wsSend?.({ type: 'room.leg', roomId: room.id, seq });
  }

  let claiming = null;
  async function claimForfeit(roomId) {
    if (!roomId || room?.id !== roomId || room.status !== 'playing' || claiming === roomId) return;
    claiming = roomId;
    try {
      const res = await api(`/rooms/${encodeURIComponent(roomId)}/forfeit`, 'POST');
      // The broadcast normally arrives first. Only apply the HTTP fallback
      // if still in that room, never over a new room or a different game.
      if (room?.id === roomId && res?.room?.status === 'abandoned') {
        onWsMessage({ type: 'room.state', room: res.room });
      }
    } catch {
      if (room?.id === roomId) onError?.({ detail: 'Could not end match' });
    } finally {
      if (claiming === roomId) claiming = null;
    }
  }

  function sendConfirm({ seq, winnerSeat = null } = {}) {
    if (!room) return false;
    return !!wsSend?.({
      type: 'room.confirm',
      roomId: room.id,
      seq: seq ?? room.seq ?? 0,
      winnerSeat: winnerSeat ?? null,
    });
  }

  function sendRematch(accept = true) {
    if (!room) return false;
    return !!wsSend?.({ type: 'room.rematch', roomId: room.id, accept: !!accept });
  }

  function sendRtcState({ audio = false, video = false, source = 'none' } = {}) {
    if (!room) return false;
    return !!wsSend?.({
      type: 'room.rtc.state',
      roomId: room.id,
      audio: !!audio,
      video: !!video,
      source: video ? (source || 'cam') : 'none',
    });
  }

  function sendRtcOffer(toAccountId, sdp) {
    if (!room || !toAccountId || typeof sdp !== 'string' || !sdp) return false;
    return !!wsSend?.({ type: 'room.rtc.offer', roomId: room.id, toAccountId, sdp });
  }

  function sendRtcAnswer(toAccountId, sdp) {
    if (!room || !toAccountId || typeof sdp !== 'string' || !sdp) return false;
    return !!wsSend?.({ type: 'room.rtc.answer', roomId: room.id, toAccountId, sdp });
  }

  function sendRtcIce(toAccountId, candidate) {
    if (!room || !toAccountId || !candidate || typeof candidate !== 'object') return false;
    return !!wsSend?.({ type: 'room.rtc.ice', roomId: room.id, toAccountId, candidate });
  }

  async function uploadDartSnap({ slot, seq = null, ev = null, blob } = {}) {
    if (!room || !Number.isInteger(slot) || slot < 0 || slot >= DART_SNAP_SLOTS) return null;
    if (!blob || !(blob.size > 0) || blob.size > DART_SNAP_MAX_BYTES) return null;
    const doFetch = uploadFetch ?? globalThis.fetch;
    if (typeof doFetch !== 'function') return null;
    const params = new URLSearchParams({ slot: String(slot) });
    if (Number.isInteger(seq) && seq >= 0) params.set('seq', String(seq));
    if (Number.isInteger(ev?.seg)) params.set('seg', String(ev.seg));
    if (Number.isInteger(ev?.mult)) params.set('mult', String(ev.mult));
    if (typeof ev?.x === 'number' && Number.isFinite(ev.x)) params.set('x', String(+ev.x.toFixed(1)));
    if (typeof ev?.y === 'number' && Number.isFinite(ev.y)) params.set('y', String(+ev.y.toFixed(1)));
    try {
      const res = await doFetch(`/api/rooms/${encodeURIComponent(room.id)}/snap?${params.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: blob,
        credentials: 'same-origin',
      });
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  async function inviteFriend(accountId) {
    if (room?.status !== 'lobby' || !accountId) return false;
    await api(`/rooms/${encodeURIComponent(room.id)}/invite`, 'POST', { accountId });
    return true;
  }

  async function declineInvite(roomId) {
    if (!roomId) return false;
    await api(`/rooms/${encodeURIComponent(roomId)}/invite/decline`, 'POST');
    return true;
  }

  async function loadProfile(accountId) {
    const profile = await api(`/profiles/${encodeURIComponent(accountId)}`, 'GET');
    if (profile?.account_id !== accountId) throw new Error('Profile unavailable');
    return profile;
  }

  async function loadFriends() {
    const res = await api('/friends', 'GET');
    friends = res ?? null;
    onFriends?.(friends);
    return friends;
  }

  async function rotateFriendCode() {
    const res = await api('/friends/code/rotate', 'POST');
    const code = res?.code ?? '';
    friends = friends
      ? { ...friends, code }
      : { code, accepted: [], pendingIn: [], pendingOut: [], blocked: [] };
    onFriends?.(friends);
    return code;
  }

  async function requestFriend(code) {
    const clean = normalizeCode(code);
    if (!clean) throw new Error('Enter a 6-character friend code.');
    const res = await api('/friends/request', 'POST', { code: clean });
    await loadFriends();
    return res;
  }

  async function acceptFriend(otherId) {
    const res = await api(`/friends/${encodeURIComponent(otherId)}/accept`, 'POST');
    await loadFriends();
    return res;
  }

  async function declineFriend(otherId) {
    const res = await api(`/friends/${encodeURIComponent(otherId)}/decline`, 'POST');
    await loadFriends();
    return res;
  }

  async function blockFriend(otherId) {
    const res = await api(`/friends/${encodeURIComponent(otherId)}/block`, 'POST');
    await loadFriends();
    return res;
  }

  async function removeFriend(otherId) {
    const res = await api(`/friends/${encodeURIComponent(otherId)}`, 'DELETE');
    await loadFriends();
    return res;
  }

  function onWsOpen() {
    if (room) subscribe(room);
  }

  function onWsClose() {
    inFlight = false;
  }

  function onWsMessage(msg) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'pong') return true;
    if (msg.type === 'invite') {
      const code = normalizeCode(msg.code);
      if (code && msg.from?.nickname && (!room || !['lobby', 'playing', 'confirming'].includes(room.status))) {
        onInvite?.({ code, name: msg.from.nickname, roomId: msg.roomId });
      }
      return true;
    }
    if (msg.type === 'invite-declined') {
      if (msg.from?.nickname) onInviteDeclined?.({ name: msg.from.nickname });
      return true;
    }
    if (msg.type === 'presence') {
      const next = applyPresenceUpdate(friends, msg);
      if (next !== friends) friends = next;
      onPresence?.(msg, friends);
      return true;
    }
    if (msg.type === 'room.state') {
      inFlight = false;
      if (msg.room?.status === 'abandoned') {
        if (!room || msg.room.id !== room.id) return true;
        const wasId = room.id;
        notice = abandonedNotice(msg.room, room);
        room = null;
        pendingAct = null;
        resetChat(null);
        resetRtcPeers();
        resetVisitSnaps();
        onRoom?.(null, { abandoned: true, roomId: wasId, notice });
        return true;
      }
      room = msg.room ?? null;
      syncRtcFromRoom(room);
      syncChatFromRoom(room);
      syncSnapsFromRoom(room);
      reconcilePending();
      onRoom?.(room, { kind: 'state' });
      return true;
    }
    if (msg.type === 'room.resync') {
      inFlight = false;
      room = msg.room ?? null;
      syncRtcFromRoom(room);
      syncChatFromRoom(room);
      syncSnapsFromRoom(room);
      reconcilePending();
      onRoom?.(room, { kind: 'resync' });
      return true;
    }
    if (msg.type === 'room.ev') {
      inFlight = false;
      if (!room || (msg.roomId && msg.roomId !== room.id)) return true;
      if (pendingAct && pendingAct.roomId === room.id && msg.seq > pendingAct.baseSeq) {
        pendingAct = null;
      }
      const curSeq = room.seq ?? 0;
      if (msg.seq <= curSeq) {
        if (pendingAct && pendingAct.roomId === room.id && curSeq > pendingAct.baseSeq) pendingAct = null;
        return true;
      }
      if (msg.seq > curSeq + 1) {
        const sent = subscribe(room);
        if (!sent && api) loadRoom(room.id).catch(() => {});
        return true;
      }
      const prevTurnSeat = room.turnSeat ?? 0;
      const prevVisitStart = room.visitStart ?? (room.log?.length ?? 0);
      room = {
        ...room,
        seq: msg.seq,
        turnSeat: msg.turnSeat ?? room.turnSeat,
        status: msg.status ?? room.status,
        winnerSeat: msg.winnerSeat !== undefined ? msg.winnerSeat : room.winnerSeat,
        holdUntil: msg.holdUntil !== undefined ? msg.holdUntil : room.holdUntil,
        visitStart: msg.visitStart !== undefined ? msg.visitStart : room.visitStart,
        prevVisit: msg.prevVisit !== undefined ? msg.prevVisit : room.prevVisit,
        log: [...(room.log ?? []), msg.ev],
      };
      if (msg.ev?.t === 'dart') {
        const fromSeat = msg.fromSeat ?? prevTurnSeat;
        const dartVisitStart = (msg.turnSeat != null && msg.turnSeat !== prevTurnSeat && msg.prevVisit)
          ? msg.prevVisit.start
          : prevVisitStart;
        const key = `${room.id}:${fromSeat}:${dartVisitStart}`;
        if (snapVisitKey !== key) {
          visitSnaps = emptyVisitSnaps();
          snapVisitKey = key;
        }
      } else if ((msg.ev?.t === 'next' || msg.ev?.t === 'bust') && msg.turnSeat != null && msg.turnSeat !== prevTurnSeat) {
        resetVisitSnaps();
      }
      if (pendingAct && pendingAct.roomId === room.id && (room.seq ?? 0) > pendingAct.baseSeq) {
        pendingAct = null;
      }
      onEvent?.(msg, room);
      return true;
    }
    if (msg.type === 'room.snap') {
      if (
        room && msg.roomId === room.id
        && Number.isInteger(msg.slot) && msg.slot >= 0 && msg.slot < DART_SNAP_SLOTS
      ) {
        if (msg.visitStart != null && msg.fromSeat != null) {
          const key = `${room.id}:${msg.fromSeat}:${msg.visitStart}`;
          if (snapVisitKey !== key) {
            visitSnaps = emptyVisitSnaps();
            snapVisitKey = key;
          }
        }
        visitSnaps = applyVisitSnap(visitSnaps, msg);
        onSnap?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.correct.req') {
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        room = {
          ...room,
          pendingCorrection: {
            reqId: msg.reqId,
            fromSeat: msg.fromSeat,
            index: msg.index,
            ev: msg.ev,
            oldEv: msg.oldEv,
            expiresAt: msg.expiresAt,
          },
        };
        onCorrectReq?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.correct.res') {
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        room = { ...room, pendingCorrection: null };
        onCorrectRes?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.react') {
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        onReact?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.chat') {
      if (room && (!msg.roomId || msg.roomId === room.id) && msg.msg && typeof msg.msg === 'object') {
        const entry = msg.msg;
        if (!entry.id || !chat.some(m => m.id === entry.id)) {
          chat = [...chat, entry].slice(-CHAT_MAX_MESSAGES);
          const myId = getAccountId?.() ?? null;
          if (!chatOpen && (myId == null || entry.fromAccountId !== myId)) {
            chatUnread += 1;
          }
          onChat?.(msg, room);
        }
      }
      return true;
    }
    if (msg.type === 'room.rematch') {
      if (msg.newRoom) {
        room = msg.newRoom;
        inFlight = false;
        pendingAct = null;
        resetRtcPeers();
        syncRtcFromRoom(room);
        syncChatFromRoom(room);
        syncSnapsFromRoom(room);
        onRoom?.(room, { kind: 'rematch', previousRoomId: msg.roomId });
        return true;
      }
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        room = {
          ...room,
          rematch: {
            votes: Array.isArray(msg.votes) ? [...msg.votes] : [],
            needed: msg.needed ?? 2,
            declined: !!msg.declined,
            fromSeat: msg.fromSeat ?? null,
            fromAccountId: msg.fromAccountId ?? null,
          },
        };
        onRematch?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.dispute') {
      inFlight = false;
      pendingAct = null;
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        room = { ...room, status: 'disputed', winnerSeat: null };
        onRoom?.(room, { kind: 'dispute' });
      }
      return true;
    }
    if (msg.type === 'room.rtc.state') {
      if (room && (!msg.roomId || msg.roomId === room.id) && msg.fromAccountId) {
        const next = { ...rtcPeers };
        if (!msg.audio && !msg.video) {
          delete next[msg.fromAccountId];
        } else {
          next[msg.fromAccountId] = {
            audio: !!msg.audio,
            video: !!msg.video,
            source: msg.video ? (msg.source || 'cam') : 'none',
          };
        }
        rtcPeers = next;
        onRtcState?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.rtc.offer' || msg.type === 'room.rtc.answer' || msg.type === 'room.rtc.ice') {
      if (room && (!msg.roomId || msg.roomId === room.id)) {
        onRtcSignal?.(msg, room);
      }
      return true;
    }
    if (msg.type === 'room.err') {
      inFlight = false;
      pendingAct = null;
      error = msg.detail || msg.code || 'Room error';
      onError?.(msg);
      return true;
    }
    return false;
  }

  function clear() {
    room = null;
    inFlight = false;
    pendingAct = null;
    error = '';
    notice = '';
    resetChat(null);
    resetRtcPeers();
    resetVisitSnaps();
  }

  return {
    get room() { return room; },
    get friends() { return friends; },
    get inFlight() { return inFlight; },
    get pendingAct() { return pendingAct; },
    get error() { return error; },
    get notice() { return notice; },
    get chat() { return chat; },
    get chatUnread() { return chatUnread; },
    get chatOpen() { return chatOpen; },
    get rtcPeers() { return rtcPeers; },
    get visitSnaps() { return visitSnaps; },
    getAccountId: () => getAccountId?.() ?? null,
    clearNotice() { notice = ''; },
    clearError() { error = ''; },
    clearVisitSnaps() { resetVisitSnaps(); },
    createRoom,
    joinRoom,
    activeRoom,
    loadRoom,
    startRoom,
    leaveRoom,
    leaveRoomById,
    addLocalSeat,
    removeLocalSeat,
    setReady,
    sendAct,
    sendUndo,
    sendEdit,
    sendHandoff,
    sendCorrectReq,
    sendCorrectRes,
    sendReact,
    sendChat,
    setChatOpen,
    markChatRead,
    sendInputMode,
    sendLeg,
    claimForfeit,
    sendConfirm,
    sendRematch,
    sendRtcState,
    sendRtcOffer,
    sendRtcAnswer,
    sendRtcIce,
    uploadDartSnap,
    inviteFriend,
    declineInvite,
    loadProfile,
    loadFriends,
    rotateFriendCode,
    requestFriend,
    acceptFriend,
    declineFriend,
    blockFriend,
    removeFriend,
    onWsOpen,
    onWsClose,
    onWsMessage,
    clear,
  };
}
