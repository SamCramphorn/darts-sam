// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Real sampled CC0 horror music & zombie audio engine for Zombie Siege.
// Loads real CC0 recordings from web/arcade/audio/*.mp3 (credited in NOTICE)
// through the app's gesture-unlocked AudioContext, with Web Audio synth backup
// for offline-before-cache or instant freeze/streak chimes.

const CLIPS = {
  bgm: 'arcade/audio/bgm-horror.mp3',
  z1: 'arcade/audio/zombie-1.mp3',
  z2: 'arcade/audio/zombie-2.mp3',
  z3: 'arcade/audio/zombie-3.mp3',
  z4: 'arcade/audio/zombie-4.mp3',
  pain: 'arcade/audio/zombie-pain.mp3',
  boss: 'arcade/audio/boss-roar.mp3',
  shot: 'arcade/audio/shot.mp3',
  explosion: 'arcade/audio/explosion.mp3',
  breach: 'arcade/audio/breach.mp3',
};
const ZOMBIE_MOANS = ['z1', 'z2', 'z3', 'z4'];

const buffers = new Map();
const loading = new Map();
let lastMoan = -1;

// Active background horror music state
let bgmNode = null;
let bgmGain = null;
let bgmWanted = false;
let bgmTargetGain = 0.28;
let bgmCtxGetter = null;

// Periodic ambient zombie groan timer (runs only while match is live & sound is on)
let ambientTimer = 0;

function loadClip(ctx, key) {
  if (buffers.has(key)) return Promise.resolve(buffers.get(key));
  if (loading.has(key)) return loading.get(key);
  const url = CLIPS[key];
  if (!url || typeof fetch !== 'function') return Promise.resolve(null);
  const p = fetch(url)
    .then(r => (r.ok ? r.arrayBuffer() : null))
    .then(ab => (ab ? ctx.decodeAudioData(ab) : null))
    .then(buf => { if (buf) buffers.set(key, buf); return buf; })
    .catch(() => null)
    .finally(() => loading.delete(key));
  loading.set(key, p);
  return p;
}

export function preloadArcadeAudio(getCtx) {
  const ctx = getCtx?.();
  if (!ctx) return;
  for (const key of Object.keys(CLIPS)) loadClip(ctx, key);
}

function playBuf(ctx, key, { gain = 0.7, rate = 1, start = 0, duration = null } = {}) {
  const buf = buffers.get(key);
  if (!buf) {
    loadClip(ctx, key);
    return false;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate;
  const g = ctx.createGain();
  const t0 = ctx.currentTime + start;
  g.gain.setValueAtTime(gain, t0);
  if (duration != null && duration < buf.duration / rate) {
    g.gain.setValueAtTime(gain, t0 + Math.max(0.05, duration - 0.12));
    g.gain.linearRampToValueAtTime(0.0001, t0 + duration);
  }
  src.connect(g).connect(ctx.destination);
  src.start(t0);
  if (duration != null) src.stop(t0 + duration + 0.03);
  return true;
}

function pickMoanKey() {
  let idx = Math.floor(Math.random() * ZOMBIE_MOANS.length);
  if (idx === lastMoan) idx = (idx + 1) % ZOMBIE_MOANS.length;
  lastMoan = idx;
  return ZOMBIE_MOANS[idx];
}

function rateForZombie(type) {
  if (type === 'boss') return 0.62;
  if (type === 'tank') return 0.76 + Math.random() * 0.08;
  if (type === 'runner') return 1.18 + Math.random() * 0.14;
  if (type === 'looter') return 1.08 + Math.random() * 0.12;
  return 0.9 + Math.random() * 0.18;
}

// ---------- Horror Background Music Loop & Ambient Zombie Moans ----------
function startBgmNow(ctx, buf) {
  if (!bgmWanted || bgmNode) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  const g = ctx.createGain();
  const now = ctx.currentTime;
  g.gain.setValueAtTime(0.0001, now);
  g.gain.linearRampToValueAtTime(bgmTargetGain, now + 1.2);
  src.connect(g).connect(ctx.destination);
  src.start(now);
  bgmNode = src;
  bgmGain = g;
}

export function syncArcadeMusic(getCtx, { on = false, intense = false, zombies = [] } = {}) {
  bgmCtxGetter = getCtx;
  bgmWanted = !!on;
  bgmTargetGain = intense ? 0.36 : 0.24;

  const ctx = getCtx?.();
  if (!bgmWanted || !ctx) {
    stopArcadeMusic();
    return;
  }

  preloadArcadeAudio(getCtx);

  if (bgmNode && bgmGain) {
    const now = ctx.currentTime;
    bgmGain.gain.cancelScheduledValues(now);
    bgmGain.gain.setTargetAtTime(bgmTargetGain, now, 0.45);
  } else {
    const buf = buffers.get('bgm');
    if (buf) startBgmNow(ctx, buf);
    else loadClip(ctx, 'bgm').then(b => { if (b && bgmWanted) startBgmNow(ctx, b); });
  }

  // Schedule occasional scary ambient zombie groans while zombies are stalking down the street
  if (!ambientTimer && zombies.length) {
    const delay = 4500 + Math.random() * 5500;
    ambientTimer = setTimeout(() => {
      ambientTimer = 0;
      if (!bgmWanted) return;
      const c = bgmCtxGetter?.();
      if (!c) return;
      const z = zombies[Math.floor(Math.random() * zombies.length)];
      if (z) {
        const key = z.type === 'boss' ? 'boss' : pickMoanKey();
        playBuf(c, key, { gain: z.type === 'boss' ? 0.45 : 0.32, rate: rateForZombie(z.type), duration: z.type === 'boss' ? 2.4 : 1.8 });
      }
    }, delay);
  }
}

export function stopArcadeMusic() {
  bgmWanted = false;
  if (ambientTimer) { clearTimeout(ambientTimer); ambientTimer = 0; }
  if (bgmNode && bgmGain) {
    const node = bgmNode;
    const g = bgmGain;
    bgmNode = null;
    bgmGain = null;
    try {
      const now = g.context.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0.0001, now + 0.35);
      node.stop(now + 0.4);
    } catch {}
  }
}

// ---------- Fallback / Accent Web Audio Synth ----------
function noise(ctx, { start = 0, dur = 0.14, freq = 1000, toFreq = null, q = 1, gain = 0.25, type = 'bandpass' }) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const flt = ctx.createBiquadFilter();
  flt.type = type;
  const t0 = ctx.currentTime + start;
  flt.frequency.setValueAtTime(freq, t0);
  if (toFreq != null) flt.frequency.exponentialRampToValueAtTime(Math.max(30, toFreq), t0 + dur);
  flt.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(flt).connect(g).connect(ctx.destination);
  src.start(t0);
  src.stop(t0 + dur + 0.03);
}

function osc(ctx, { freq = 220, to = null, type = 'sawtooth', start = 0, dur = 0.14, gain = 0.18 }) {
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (to != null) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.03);
}

export function playBossRoar(getCtx) {
  const ctx = getCtx?.();
  if (!ctx) return;
  if (!playBuf(ctx, 'boss', { gain: 0.72, rate: 0.72, duration: 2.6 })) {
    osc(ctx, { freq: 92, to: 44, type: 'sawtooth', dur: 0.7, gain: 0.25 });
  }
}

export function playArcadeEvents(getCtx, events = []) {
  if (!events.length) return;
  const ctx = getCtx?.();
  if (!ctx) return;

  const has = type => events.some(e => e.type === type);

  if (has('extracted')) {
    stopArcadeMusic();
    [440, 554, 659, 880, 1108].forEach((f, i) => osc(ctx, { freq: f, type: 'triangle', start: i * 0.075, dur: 0.34, gain: 0.18 }));
    return;
  }
  if (has('game-over')) {
    stopArcadeMusic();
    playBuf(ctx, 'boss', { gain: 0.7, rate: 0.65, duration: 2.4 });
    osc(ctx, { freq: 72, to: 32, type: 'sine', start: 0.08, dur: 0.85, gain: 0.3 });
    return;
  }
  if (has('barrel-blast') || has('bull-grenade')) {
    if (!playBuf(ctx, 'explosion', { gain: 0.82, rate: 0.92 + Math.random() * 0.14 })) {
      osc(ctx, { freq: 95, to: 26, type: 'sine', dur: 0.55, gain: 0.42 });
      noise(ctx, { dur: 0.62, freq: 720, toFreq: 110, q: 0.65, gain: 0.42, type: 'lowpass' });
    }
    // Layered zombie death scream on explosion kills
    if (has('kill')) playBuf(ctx, 'pain', { gain: 0.48, rate: 0.85, start: 0.12, duration: 1.4 });
  }
  if (has('breach')) {
    if (!playBuf(ctx, 'breach', { gain: 0.85, rate: 0.9 })) {
      osc(ctx, { freq: 110, to: 42, type: 'sine', dur: 0.28, gain: 0.32 });
    }
    playBuf(ctx, pickMoanKey(), { gain: 0.58, rate: 0.82, start: 0.06, duration: 1.5 });
  }
  if (has('item-use')) {
    const it = events.find(e => e.type === 'item-use');
    if (it?.item === 'freeze') {
      noise(ctx, { dur: 0.28, freq: 4800, toFreq: 1800, q: 2.2, gain: 0.18 });
      [1046, 1318, 1568, 2093].forEach((f, i) => osc(ctx, { freq: f, type: 'sine', start: i * 0.045, dur: 0.25, gain: 0.11 }));
    } else {
      osc(ctx, { freq: 392, to: 784, type: 'triangle', dur: 0.14, gain: 0.15 });
      osc(ctx, { freq: 587, to: 1175, type: 'sine', start: 0.05, dur: 0.16, gain: 0.11 });
    }
  }
  if (has('kill')) {
    const kEv = events.find(e => e.type === 'kill');
    const hs = events.some(e => e.type === 'kill' && e.headshot);
    if (!has('barrel-blast') && !has('bull-grenade')) {
      if (!playBuf(ctx, 'shot', { gain: hs ? 0.72 : 0.58, rate: hs ? 1.15 : 0.98 })) {
        noise(ctx, { dur: 0.09, freq: 2400, toFreq: 600, q: 1.2, gain: 0.26 });
      }
      playBuf(ctx, 'pain', { gain: 0.58, rate: rateForZombie(kEv?.zombieType), start: 0.05, duration: 1.3 });
    }
    if (hs) {
      // Crisp headshot crunch + metallic ping on top of real gunshot & zombie groan
      noise(ctx, { dur: 0.08, freq: 3200, toFreq: 900, q: 1.4, gain: 0.24 });
      osc(ctx, { freq: 880, to: 1320, type: 'triangle', start: 0.02, dur: 0.16, gain: 0.14 });
    }
  } else if (has('hit')) {
    const hEv = events.find(e => e.type === 'hit');
    const hs = events.some(e => e.type === 'hit' && e.headshot);
    if (!playBuf(ctx, 'shot', { gain: 0.55, rate: hs ? 1.12 : 1.0 })) {
      noise(ctx, { dur: 0.07, freq: 1600, toFreq: 600, q: 1.4, gain: 0.2 });
    }
    playBuf(ctx, pickMoanKey(), { gain: 0.45, rate: rateForZombie(hEv?.zombieType), start: 0.04, duration: 1.1 });
    if (hs) osc(ctx, { freq: 740, to: 1110, type: 'triangle', dur: 0.12, gain: 0.12 });
  } else if (has('miss')) {
    noise(ctx, { dur: 0.05, freq: 480, q: 2.0, gain: 0.08 });
    osc(ctx, { freq: 130, to: 80, type: 'sine', dur: 0.07, gain: 0.08 });
  }
  if (has('streak-ap')) {
    [587, 740, 880].forEach((f, i) => osc(ctx, { freq: f, type: 'triangle', start: 0.04 + i * 0.055, dur: 0.14, gain: 0.13 }));
  }
  if (has('wave-advance')) {
    // Subtle eerie zombie groan when a fresh wave shambles out of the fog
    playBuf(ctx, pickMoanKey(), { gain: 0.36, rate: 0.88 + Math.random() * 0.2, start: 0.12, duration: 1.5 });
  }
}

export function playCountdownBeep(getCtx, step) {
  const ctx = getCtx?.();
  if (!ctx) return;
  if (step > 0) {
    const freq = step === 3 ? 294 : step === 2 ? 349 : 440;
    osc(ctx, { freq, to: freq * 0.96, type: 'triangle', dur: 0.19, gain: 0.22 });
    osc(ctx, { freq: freq * 0.5, type: 'sine', dur: 0.22, gain: 0.18 });
  } else {
    // Dramatic start horn + distant zombie groan as the horde unleashes!
    osc(ctx, { freq: 220, to: 215, type: 'sawtooth', dur: 0.48, gain: 0.15 });
    osc(ctx, { freq: 330, to: 325, type: 'triangle', dur: 0.45, gain: 0.16 });
    osc(ctx, { freq: 587, to: 587, type: 'triangle', dur: 0.38, gain: 0.14 });
    playBuf(ctx, pickMoanKey(), { gain: 0.42, rate: 0.85, start: 0.08, duration: 1.4 });
  }
}
