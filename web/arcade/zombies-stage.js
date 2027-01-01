// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Full-screen Path A renderer for Zombie Siege:
// Pre-rendered stylised 3D WebP street + character sprites (~184 KB total)
// paired with an ultra-light 2D Canvas FX layer (dart tracers, sparks, rain,
// explosions) and razor-sharp HTML oche number plates. Zero WebGL / Three.js
// overhead so cameras and older devices stay silky smooth.

import { dartLabel } from '../board.js';
import { waveGap } from '../games/zombies.js';
import { fmtNum, t } from '../i18n.js';

// The sounds join in when they have loaded. Without them a siege is played in silence.
let sounds = {};
import('./sfx.js').then(m => { sounds = m; }, () => {});

const MAX_ZOMBIES = 6;
const MAX_ITEMS = 4;

const SPRITE_SRC = {
  walker: 'arcade/art/walker.webp',
  runner: 'arcade/art/runner.webp',
  tank: 'arcade/art/tank.webp',
  looter: 'arcade/art/looter.webp',
  boss: 'arcade/art/boss.webp',
  barrel: 'arcade/art/barrel.webp',
};

// Words are looked up when drawn, so they follow the language chosen.
const itemMeta = type => ({
  medkit: () => ({ short: t('MEDKIT'), desc: t('+HP') }),
  ap: () => ({ short: t('AP AMMO'), desc: t('3× DMG') }),
  freeze: () => ({ short: t('FREEZE'), desc: t('ICE') }),
  barricade: () => ({ short: t('GATE'), desc: t('+SHIELD') }),
})[type]?.();

const ENEMY_LABEL = {
  walker: () => t('WALKER'),
  runner: () => t('RUNNER'),
  tank: () => t('TANK'),
  looter: () => t('LOOTER'),
  boss: () => t('ABOMINATION'),
};

const DAY_NAME = {
  Morning: () => t('MORNING'), Midday: () => t('MIDDAY'), Evening: () => t('EVENING'), Midnight: () => t('MIDNIGHT'),
};

// The siege bar's pictures, drawn in the button's own colour
const barSvg = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const BAR_SVG = { back: barSvg('M15 4 7 12l8 8'), undo: barSvg('M8 5 3.5 9.5 8 14M4 9.5h10a5.5 5.5 0 0 1 0 11H9'), pause: barSvg('M8.5 5v14M15.5 5v14'), go: barSvg('M8 5l11 7-11 7z') };
const ITEM_SVG = {
  medkit: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8.5v8M8 12.5h8" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  ap: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l5 8v11H7V10z" fill="currentColor"/><path d="M7 15h10" stroke="#0d1016" stroke-width="2"/></svg>',
  freeze: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2v20M2 12h20M5 5l14 14M19 5L5 19" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  barricade: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18M7 3v18M17 3v18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
};

// Perspective projection calibrated to web/arcade/art/street.webp:
// horizon fog at y=42% (road span 24%), foreground barricade at y=86% (road span 86%).
function perspectivePos(lane, yVal) {
  const t = Math.max(0, Math.min(1, yVal / 100));
  const p = Math.pow(t, 1.32); // true 3D foreshortening
  const laneNorm = (lane + 0.5) / MAX_ZOMBIES; // 0..1 across the 6 painted lanes
  const spread = 0.24 + p * 0.62;
  const leftPct = 50 + (laneNorm - 0.5) * spread * 100;
  const topPct = 42 + p * 44;
  const scale = 0.34 + p * 0.84;
  const haze = 0.58 + Math.min(1, t * 2.2) * 0.42;
  return {
    leftPct: +leftPct.toFixed(2),
    topPct: +topPct.toFixed(2),
    scale: +scale.toFixed(3),
    haze: +haze.toFixed(2),
    zIndex: 10 + Math.round(t * 90),
  };
}

function esc(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function itemUsable(s, type) {
  if (type === 'medkit') return s.hp < s.maxHp;
  if (type === 'ap') return s.ap < 9;
  if (type === 'freeze') return s.opts?.pace === 'turn' ? s.freeze < 3 : s.freezeSec < 18;
  if (type === 'barricade') return s.barricade < 12;
  return false;
}

// Lightweight 2D Canvas FX layer (dart tracers, sparks, shockwaves, Evening/Midnight rain).
// Auto-sleeps (0% CPU) whenever there are no active particles and rain is off.
function createFxCanvas(canvas) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const particles = [];
  const tracers = [];
  const rings = [];
  const drops = Array.from({ length: 75 }, () => ({
    x: Math.random(), y: Math.random(), len: 12 + Math.random() * 14, spd: 0.9 + Math.random() * 0.7,
  }));
  let rain = false;
  let rafId = 0;
  let lastT = 0;
  let w = 1, h = 1;

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    w = Math.max(1, Math.round(rect.width));
    h = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();

  function wake() {
    if (rafId || reduced || !ctx) return;
    lastT = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  function loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    ctx.clearRect(0, 0, w, h);

    if (rain) {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.24)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const d of drops) {
        d.y += dt * d.spd;
        d.x -= dt * 0.08;
        if (d.y > 1) { d.y = -0.05; d.x = Math.random(); }
        if (d.x < 0) d.x += 1;
        const px = d.x * w, py = d.y * h;
        ctx.moveTo(px, py);
        ctx.lineTo(px - 2.5, py + d.len);
      }
      ctx.stroke();
    }

    for (let i = tracers.length - 1; i >= 0; i--) {
      const tr = tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) { tracers.splice(i, 1); continue; }
      const a = tr.life / tr.maxLife;
      ctx.strokeStyle = tr.color;
      ctx.globalAlpha = a * 0.9;
      ctx.lineWidth = tr.width * a;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h * 0.95);
      ctx.lineTo(tr.tx * w, tr.ty * h);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    for (let i = rings.length - 1; i >= 0; i--) {
      const rg = rings[i];
      rg.life -= dt;
      if (rg.life <= 0) { rings.splice(i, 1); continue; }
      const k = 1 - rg.life / rg.maxLife;
      ctx.strokeStyle = rg.color;
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.lineWidth = 5 * (1 - k) + 1;
      ctx.beginPath();
      ctx.arc(rg.x * w, rg.y * h, 14 + k * rg.maxR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.vy += 420 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const a = p.life / p.maxLife;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = a;
      ctx.fillRect(p.x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      ctx.globalAlpha = 1;
    }

    if (rain || particles.length || tracers.length || rings.length) {
      rafId = requestAnimationFrame(loop);
    } else {
      rafId = 0;
    }
  }

  return {
    setRain(on) {
      rain = !!on && !reduced;
      if (rain) wake();
    },
    tracer(xPct, yPct, color = '#fef08a', width = 4) {
      if (reduced) return;
      tracers.push({ tx: xPct / 100, ty: yPct / 100, color, width, life: 0.16, maxLife: 0.16 });
      wake();
    },
    burst(xPct, yPct, { count = 16, color = '#ef4444', speed = 220, size = 5, life = 0.5 } = {}) {
      if (reduced) return;
      const ox = (xPct / 100) * w, oy = (yPct / 100) * h;
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = speed * (0.35 + Math.random() * 0.85);
        particles.push({
          x: ox, y: oy, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 90,
          color, size: size * (0.6 + Math.random() * 0.8), life, maxLife: life,
        });
      }
      wake();
    },
    ring(xPct, yPct, color = '#facc15', maxR = 220) {
      if (reduced) return;
      rings.push({ x: xPct / 100, y: yPct / 100, color, maxR, life: 0.45, maxLife: 0.45 });
      wake();
    },
    destroy() {
      cancelAnimationFrame(rafId);
      rafId = 0;
      ro.disconnect();
    },
  };
}

// Where the numbers go on the modelled street. The nearest zombie's stays over its head; one that would lie across it leans
// aside or moves up on its string, whichever is less. None lies under the bar or the pill that hangs from it: with no room
// above, a number goes below them. x and y are the middle of a number's foot in the picture's pixels, the pill's too.
export function spreadTags(tags, room) {
  const placed = room.pill ? [room.pill] : [];
  const clear = (x, y, w, h, down) => {
    for (let again = 0; again < 8; again++) {
      const over = placed.find(q => Math.abs(q.x - x) < (q.w + w) / 2 && y > q.y - q.h && y - h < q.y);
      if (!over) break;
      y = down ? over.y + h : over.y - over.h;
    }
    return y;
  };
  for (const tag of tags.sort((a, b) => b.zIndex - a.zIndex)) {
    const { entry } = tag, w = entry.w * tag.scale + 4, h = entry.h * tag.scale + 3;
    let best = null;
    for (const lean of [0, 0.22, -0.22, 0.42, -0.42]) {
      const x = tag.x + lean * w, up = clear(x, tag.y, w, h), fits = up - h >= room.top;
      const y = fits ? up : clear(x, Math.max(tag.y, room.top + h), w, h, true);
      const cost = Math.abs(tag.y - y) + (fits ? 0 : 40) + Math.abs(lean) * w * 0.4 + (x < w / 2 || x > room.wide - w / 2 ? 80 : 0) - (entry.lean === lean ? 6 : 0);
      if (!best || cost < best.cost) best = { x, y, w, h, lean, cost };
    }
    placed.push(best);
    entry.lean = best.lean;
    const go = (now, want) => now == null || Math.abs(want - now) < 0.5 ? want : now + (want - now) * 0.25;
    entry.lift = go(entry.lift, tag.y - best.y);
    entry.side = go(entry.side, best.x - tag.x);
    tag.y -= entry.lift;
    tag.x += entry.side;
    entry.el.style.setProperty('--string', `${(Math.max(0, entry.lift) / tag.scale).toFixed(1)}px`);
    entry.el.style.setProperty('--side', `${(-entry.side / tag.scale).toFixed(1)}px`);
  }
}

// siegeModels: our own Blender-made zombies and street (the unreleased feature of that name, screens/home.js featureOn)
export function createZombiesStage({ siegeModels = false } = {}) {
  let root = null;
  let els = {};
  let fx2d = null;
  let gl = null;
  let use3d = true;
  let cameraActiveNow = false;
  let mounted = false;
  let latestArgs = null;
  const mobEls = new Map(); // id -> { el, type, lastHp, lastMax, lastProg }
  let barrelEl = null;
  let barrelId = null;
  let lastWave = 0;
  let endedAt = 0; // when the end card came up
  let bars = null; // watches the height of the two bars, which the siege street is composed between

  const PACKS = [
    ...(siegeModels ? [{ id: 'siege', label: t('Pack: Siege'), title: t('Our own zombies, made in Blender — click to try another 3D style') }] : []),
    { id: 'realistic', label: t('Pack: Realistic'), title: t('High-detail CC-BY 4.0 horror zombies — click to try another 3D style') },
    { id: 'zombies', label: t('Pack: Zombies'), title: t('Quaternius CC0 Zombies + Demon Boss — click to try another 3D style') },
    { id: 'undead', label: t('Pack: Undead'), title: t('KayKit CC0 Skeletons + Orc Skull Boss — click to try another 3D style') },
    { id: 'mini', label: t('Pack: Mini'), title: t('Kenney CC0 Mini Characters — click to try another 3D style') },
    { id: 'procedural', label: t('Pack: Synth'), title: t('Procedural 3D Horror Rigs — click to switch back to rigged .glb packs') },
  ];
  // With the switch on the choice is remembered apart, so a pack picked before does not hide the new walker
  const packKey = siegeModels ? 'zs_model_pack_siege' : 'zs_model_pack_v2';
  let modelPack = (() => {
    try {
      const saved = localStorage.getItem(packKey);
      return PACKS.some(p => p.id === saved) ? saved : PACKS[0].id;
    } catch { return PACKS[0].id; }
  })();

  function syncPackBtn() {
    if (!els.packBtn) return;
    const p = PACKS.find(x => x.id === modelPack) ?? PACKS[0];
    els.packBtn.textContent = p.label;
    els.packBtn.title = p.title;
    els.packBtn.hidden = !use3d;
  }

  function cycleModelPack() {
    const idx = PACKS.findIndex(p => p.id === modelPack);
    modelPack = PACKS[(idx + 1) % PACKS.length].id;
    try { localStorage.setItem(packKey, modelPack); } catch { /* private mode */ }
    syncPackBtn();
    gl?.setModelPack?.(modelPack);
  }

  function syncGfxBtn() {
    if (!els.gfxBtn) return;
    if (!use3d) {
      els.gfxBtn.textContent = t('2D Lite');
      els.gfxBtn.title = t('Switch to 3D GPU mode');
    } else if (cameraActiveNow) {
      els.gfxBtn.textContent = t('3D Eco');
      els.gfxBtn.title = t('Camera-safe 3D (30 fps, bloom off, DPR 1) — click for 2D Lite');
    } else {
      els.gfxBtn.textContent = t('3D Ultra');
      els.gfxBtn.title = t('Switch 3D GPU / 2D Lite');
    }
    syncPackBtn();
  }

  // How much of the 3D picture the bars cover, top and bottom. What has been picked up may lie over the sandbags.
  function insets() {
    const pic = els.glWrap?.getBoundingClientRect(), top = els.top?.getBoundingClientRect(), darts = els.darts?.getBoundingClientRect();
    return pic && top && darts ? { top: Math.max(0, top.bottom - pic.top), bottom: Math.max(0, pic.bottom - darts.top + 6) } : {};
  }

  // What the numbers must keep clear of: the picture's edges, the bar (and the helicopter's banner under it), and the streak's pill
  const room = { wide: 1e4, top: 0, pill: null };
  function measureRoom() {
    const pic = els.glWrap?.getBoundingClientRect(), pill = els.buffs?.childElementCount ? els.buffs.getBoundingClientRect() : null;
    if (!pic) return;
    const { top = 0 } = insets(), banner = els.chopperBanner?.getBoundingClientRect();          // hidden, it measures nothing
    Object.assign(room, { wide: pic.width, top: Math.max(top, (banner?.bottom ?? 0) - pic.top), pill: pill && { x: (pill.left + pill.right) / 2 - pic.left, y: pill.bottom - pic.top + 2, w: pill.width + 6, h: pill.height + 4 } });
  }

  // The modelled street takes a moment to load: until it is whole a soft still of the same street stands in for it.
  // On a slow line the numbers come through after four seconds, and after fifteen the painted street takes over.
  let curtainTimers = [];
  function curtain(up) {
    if (!siegeModels) return;
    curtainTimers.forEach(clearTimeout);
    curtainTimers = up ? [setTimeout(() => els.arena?.classList.add('late'), 4000), setTimeout(curtain, 15000, false)] : [];
    els.arena?.classList.remove('late');
    els.arena?.classList.toggle('curtain', up);
  }

  // Switched off and on again while it loads, the 3D view is started twice: only the last start is kept.
  let starts = 0;
  function boot3d() {
    if (gl || !mounted || !els.glWrap || !use3d) return;
    const mine = ++starts, wanted = () => mine === starts && mounted && use3d;
    curtain(true);
    import('./zombies-3d.js?v=4').then(({ createZombies3D }) => {
      if (!wanted()) return;
      return createZombies3D(els.glWrap, {
        cameraActive: cameraActiveNow,
        modelPack,
        siegeModels,
        insets,
        onProject(projected, barrelProj) {
          if (siegeModels) {
            const tags = projected.filter(pt => pt.visible && mobEls.has(pt.id)).map(pt => Object.assign(pt, { entry: mobEls.get(pt.id) }));
            if (barrelEl?.tag && barrelProj?.visible) tags.push(Object.assign(barrelProj, { entry: barrelEl.tag }));
            for (const { entry } of tags) if (!entry.w) Object.assign(entry, { w: entry.el.offsetWidth, h: entry.el.offsetHeight });
            spreadTags(tags, room);
          }
          for (const pt of projected) {
            const entry = mobEls.get(pt.id);
            if (!entry) continue;
            entry.el.style.left = `${pt.x.toFixed(1)}px`;
            entry.el.style.top = `${pt.y.toFixed(1)}px`;
            entry.el.style.zIndex = String(pt.zIndex);
            entry.el.style.setProperty('--zscale', pt.scale.toFixed(3));
            entry.el.style.visibility = pt.visible ? '' : 'hidden';
          }
          if (barrelEl && barrelProj) {
            barrelEl.style.left = `${barrelProj.x.toFixed(1)}px`;
            barrelEl.style.top = `${barrelProj.y.toFixed(1)}px`;
            barrelEl.style.zIndex = String(barrelProj.zIndex);
            barrelEl.style.setProperty('--zscale', barrelProj.scale.toFixed(3));
            barrelEl.style.visibility = barrelProj.visible ? '' : 'hidden';
          }
        },
      });
    }).then(inst => {
      if (!inst) return;
      if (!wanted()) { inst.destroy(); return; }
      gl = inst;
      gl.whenReady.then(() => { if (gl === inst) curtain(false); });
      if (siegeModels) fx2d?.setRain(false);                         // the modelled street has its own
      gl.setCameraActive(cameraActiveNow);
      els.arena?.classList.add('has-3d');
      syncGfxBtn();
      if (latestArgs) gl.syncState(latestArgs.s, latestArgs.meta);
    }).catch(() => {
      if (!wanted()) return;
      use3d = false;
      curtain(false);
      els.arena?.classList.remove('has-3d');
      syncGfxBtn();
    });
  }

  function toggle3dMode() {
    use3d = !use3d;
    if (use3d) {
      syncGfxBtn();
      boot3d();
    } else {
      if (gl) { gl.destroy(); gl = null; }
      curtain(false);
      els.arena?.classList.remove('has-3d');
      syncGfxBtn();
      if (latestArgs) {
        for (const z of latestArgs.s.zombies) {
          const entry = mobEls.get(z.id);
          if (entry) {
            entry.el.style.visibility = '';
            updateMobNode(entry, z, latestArgs.s);
          }
        }
        if (barrelEl && latestArgs.s.barrel) {
          const bp = perspectivePos(latestArgs.s.barrel.lane, latestArgs.s.barrel.y);
          barrelEl.style.visibility = '';
          barrelEl.style.left = `${bp.leftPct}%`;
          barrelEl.style.top = `${bp.topPct}%`;
          barrelEl.style.zIndex = String(bp.zIndex);
          barrelEl.style.setProperty('--zscale', String(bp.scale));
        }
      }
    }
  }

  function spawnFloat(lane, yVal, text, cls = '') {
    if (!els.fx) return;
    const p = perspectivePos(lane, yVal);
    const at = siegeModels && gl?.place(lane, yVal);
    const div = document.createElement('div');
    div.className = `zs-float ${cls}`;
    div.style.left = at ? `${at.x.toFixed(0)}px` : `${p.leftPct}%`;
    div.style.top = at ? `${Math.max(60, at.y).toFixed(0)}px` : `${Math.max(14, p.topPct - 18)}%`;
    div.textContent = text;
    els.fx.appendChild(div);
    setTimeout(() => div.remove(), 950);
  }

  function showCallout(text, cls = '') {
    if (!els.callout) return;
    els.callout.textContent = text;
    els.callout.className = `zs-callout show ${cls}`;
    clearTimeout(els.callout._t);
    els.callout._t = setTimeout(() => {
      if (els.callout) els.callout.className = 'zs-callout';
    }, 1500);
  }

  function flashDamage() {
    if (!els.arena) return;
    els.arena.classList.remove('breach-flash');
    void els.arena.offsetWidth;
    els.arena.classList.add('breach-flash');
  }

  function createMobNode(z) {
    const el = document.createElement('div');
    el.className = `zs-mob zm-${z.type}`;
    el.dataset.zid = String(z.id);
    // Offset gait animation phase per zombie so a group never marches in robotic lockstep
    const delay = -((z.id * 0.23) % 1.1).toFixed(2);
    el.innerHTML = `
      <div class="zm-plate"></div>
      <div class="zm-pips"></div>
      <div class="zm-sprite-wrap" style="animation-delay:${delay}s">
        <img class="zm-img" src="${SPRITE_SRC[z.type] ?? SPRITE_SRC.walker}" alt="${ENEMY_LABEL[z.type]?.() ?? t('Zombie')}" draggable="false">
      </div>
      <div class="zm-ground-shadow"></div>
      <div class="zm-tag">${ENEMY_LABEL[z.type]?.() ?? ''}</div>
    `;
    return el;
  }

  function updateMobNode(entry, z, s) {
    const { el } = entry;
    if (!gl) {
      const p = perspectivePos(z.lane, z.y);
      el.style.left = `${p.leftPct}%`;
      el.style.top = `${p.topPct}%`;
      el.style.zIndex = String(p.zIndex);
      el.style.setProperty('--zscale', String(p.scale));
      el.style.setProperty('--zhaze', String(p.haze));
    }

    const rtMode = (s.opts?.pace ?? 'realtime') === 'realtime';
    const urgent = rtMode
      ? (z.y >= 72 || (z.type === 'looter' && s.items.length > 0 && z.y >= 32))
      : (z.y + z.speed >= 100 || (z.type === 'looter' && s.items.length > 0 && z.y + z.speed >= 50));
    el.classList.toggle('urgent', urgent);

    const plate = el.querySelector('.zm-plate');
    const pips = el.querySelector('.zm-pips');
    if (z.type === 'boss') {
      if (entry.lastProg !== z.prog) {
        plate.innerHTML = z.seq.map((seg, idx) =>
          `<span class="zm-step ${idx < z.prog ? 'done' : idx === z.prog ? 'now' : ''}">${seg}</span>`).join('');
        pips.innerHTML = '';
        entry.lastProg = z.prog;
        entry.w = 0;
      }
    } else if (entry.lastHp !== z.hp || entry.lastMax !== z.maxHp) {
      plate.textContent = String(z.seg);
      entry.w = 0;
      const count = Math.min(8, z.maxHp);
      // one bar, cut into as many pieces as the zombie takes hits while they can still be counted
      if (siegeModels) pips.innerHTML = `<i class="zm-bar" style="--hp:${(z.hp / z.maxHp).toFixed(3)};--cut:${z.maxHp <= 8 ? z.maxHp : 1}"></i>`;
      else pips.innerHTML = z.maxHp <= 8
        ? Array.from({ length: count }, (_, i) => `<i class="${i < z.hp ? 'on' : ''}"></i>`).join('')
        : `<span class="zm-hp-txt">${z.hp}/${z.maxHp} HP</span>`;
      entry.lastHp = z.hp;
      entry.lastMax = z.maxHp;
    }
  }

  function renderLedger(s) {
    if (!els.overlay) return;
    if (s.winner == null) {
      els.overlay.hidden = true;
      return;
    }
    const totalShots = s.shots.reduce((a, b) => a + b, 0);
    const totalHits = s.hits.reduce((a, b) => a + b, 0);
    const totalHs = s.headshots.reduce((a, b) => a + b, 0);
    const bestStreak = Math.max(0, ...s.bestStreak);
    const hitPct = totalShots ? Math.round((totalHits / totalShots) * 100) : 0;
    const dpm = s.clock >= 5 ? ((totalShots / s.clock) * 60).toFixed(1) : '—';
    const versus = s.players.length > 1 && (s.opts?.mode ?? 'versus') === 'versus';
    const ranked = s.players.map((name, i) => ({
      i, name,
      kills: s.kills[i] ?? 0,
      headshots: s.headshots[i] ?? 0,
      dmg: s.dmg[i] ?? 0,
      bestStreak: s.bestStreak[i] ?? 0,
      shots: s.shots[i] ?? 0,
      hits: s.hits[i] ?? 0,
    })).sort((a, b) =>
      (b.kills - a.kills) || (b.headshots - a.headshots) || (b.dmg - a.dmg) || (b.bestStreak - a.bestStreak) || (a.i - b.i));

    const won = versus ? s.winner >= 0 : !!s.extracted;
    const champ = versus && s.winner >= 0 ? ranked.find(r => r.i === s.winner) ?? ranked[0] : null;
    const kicker = versus
      ? (champ ? (s.extracted ? t('EXTRACTED · MOST KILLS CHAMPION') : t('MOST KILLS CHAMPION')) : t('DEAD HEAT · DRAW'))
      : (s.extracted ? t('EXTRACTION COMPLETE') : t('SAFEHOUSE BREACHED'));
    const headline = versus
      ? (champ ? t('{name} WINS!', { name: esc(champ.name).toUpperCase() }) : t('DRAW!'))
      : (s.extracted ? t('YOU MADE IT OUT!') : t('GAME OVER'));

    const coopRows = s.players.length > 1
      ? `<div class="zs-coop-list">${ranked.map((r, pos) => {
          const acc = r.shots ? Math.round((r.hits / r.shots) * 100) : 0;
          const isWin = versus && s.winner === r.i;
          return `<div class="zs-coop-row${isWin ? ' champ' : ''}">
            <b>${versus ? `#${pos + 1} ` : ''}${esc(r.name)}</b>
            <span><b>${t('{n} kills', { n: r.kills })}</b> · ${t('{n} HS', { n: r.headshots })} · ${acc}% · ${t('Streak {n}', { n: r.bestStreak })}</span>
          </div>`;
        }).join('')}</div>` : '';

    if (els.overlay.hidden) endedAt = performance.now();
    els.overlay.hidden = false;
    els.overlay.innerHTML = `<div class="zs-endcard ${won ? 'win' : 'fall'}">
      <div class="zs-end-kicker">${kicker}</div>
      <h2>${headline}</h2>
      <p class="zs-end-sub">${t('Day {day} ({time})', { day: s.day, time: DAY_NAME[s.dayTime]() })} · ${t('Wave {wave}', { wave: s.wave })} · ${t('Score {score}', { score: `<b>${fmtNum(s.score)}</b>` })}</p>
      <div class="zs-ledger">
        <div class="zs-stat"><span>${t('Darts / min')}</span><b>${dpm}</b></div>
        <div class="zs-stat"><span>${t('Accuracy')}</span><b>${hitPct}%</b></div>
        <div class="zs-stat"><span>${t('Best streak')}</span><b>${bestStreak}</b></div>
        <div class="zs-stat"><span>${t('Headshots')}</span><b>${totalHs}</b></div>
      </div>
      ${coopRows}
      <div class="zs-end-acts">
        <button class="zs-btn" data-act="undo">${t('Undo last dart')}</button>
        <button class="zs-btn" data-act="home">${t('Menu')}</button>
        <button class="zs-btn primary" data-act="rematch">${t('Play again')}</button>
      </div>
    </div>`;
  }

  return {
    mount(container) {
      root = container;
      mounted = true;
      mobEls.clear();
      barrelEl = null;
      barrelId = null;
      lastWave = 0;
      root.innerHTML = `<div class="zs-arena phase-morning${siegeModels ? ' siege' : ''}">
        <div class="zs-3d-wrap"></div>
        <img class="zs-backdrop" src="arcade/art/street.webp" alt="" draggable="false">${siegeModels ? `
        <img class="zs-still" alt="" draggable="false">` : ''}
        <div class="zs-grade"></div>
        <div class="zs-chopper-cone"></div>
        <div class="zs-mid-stripe" aria-hidden="true"><span>${t('50% LOOTER LINE')}</span></div>
        <div class="zs-mobs"></div>
        <div class="zs-barricade-glow" aria-hidden="true"></div>
        <canvas class="zs-fx-canvas" aria-hidden="true"></canvas>
        <div class="zs-fx"></div>
        <div class="zs-film-grain"></div>
        <div class="zs-frost-veil"></div>
        <div class="zs-vignette"></div>
        <div class="zs-callout"></div>
        <div class="zs-countdown" hidden></div>

        <header class="zs-top">
          <div class="zs-top-l">
            <button class="zs-btn ghost" data-act="home">${t('‹ Menu')}</button>
            <div class="zs-hpbox">
              <div class="zs-hp-row"><span class="zs-hp-lbl">${t('SAFEHOUSE')}</span><b class="zs-hp-num">5/8</b></div>
              <div class="zs-hp-track"><i class="zs-hp-fill"></i></div>
            </div>
            <div class="zs-gatebox">
              <div class="zs-hp-row"><span class="zs-hp-lbl">${t('GATE')}</span><b class="zs-gate-num">0/12</b></div>
              <div class="zs-hp-track"><i class="zs-gate-fill"></i></div>
            </div>
          </div>

          <div class="zs-top-c">
            <div class="zs-wave-pill">
              <span class="zs-day-txt"></span>
              <b class="zs-wave-txt"></b>
              <span class="zs-spd-txt">1.00×</span>
            </div>
            <div class="zs-rt-strip">
              <span class="zs-rt-badge">${t('STARTS ON DART 1')}</span>
              <div class="zs-next-bar"><i class="zs-next-fill"></i></div>
              <b class="zs-next-txt">9.5s</b>
            </div>
          </div>

          <div class="zs-top-r">
            <div class="zs-scorebox">
              <span class="zs-score-lbl">${t('SCORE')}</span>
              <b class="zs-score-num">0</b>
            </div>
            <div class="zs-buffs"></div>
            <button class="zs-btn rt-btn" data-act="rt-toggle">${t('Go now')}</button>
            <button class="zs-btn" data-act="undo">${t('Undo')}</button>
            <button class="zs-btn gfx-btn" type="button" title="${t('Switch 3D GPU / 2D Lite')}">${t('3D Ultra')}</button>
            <button class="zs-btn pack-btn" type="button" title="${t('Cycle 3D zombie model pack')}">${t('Pack: Realistic')}</button>
            <button class="zs-btn sound-btn" data-act="sfx-toggle" title="${t('Toggle sound')}">${t('SFX')}</button>
            <button class="zs-btn board-btn" data-act="arcade-board">${t('Board')}</button>
          </div>
          <div class="zs-killrace" hidden></div>
        </header>

        <div class="zs-chopper-banner" hidden>
          <span>${t('HELICOPTER OVERHEAD — HIT <b>25</b> OR <b>BULL</b> TO EXTRACT!')}</span>
        </div>

        <footer class="zs-dock">
          <div class="zs-visit-box">
            <div class="zs-player-tag"></div>
            <div class="zs-darts"></div>
            <div class="zs-quick">
              <button class="zs-btn mini" data-act="miss">${t('Miss')}</button>
              <button class="zs-btn mini" data-act="next">${t('End turn')}</button>
            </div>
          </div>
          <div class="zs-pack"></div>
          <div class="zs-bull-legend">
            <div><b>25</b><span>${t('Snap Shot')}</span></div>
            <div><b>${t('BULL')}</b><span>${t('Grenade')}</span></div>
          </div>
        </footer>

        <div class="zs-overlay" hidden></div>
      </div>`;

      els = {
        arena: root.querySelector('.zs-arena'),
        top: root.querySelector('.zs-top'),
        dock: root.querySelector('.zs-dock'),
        glWrap: root.querySelector('.zs-3d-wrap'),
        mobs: root.querySelector('.zs-mobs'),
        fxCanvas: root.querySelector('.zs-fx-canvas'),
        fx: root.querySelector('.zs-fx'),
        callout: root.querySelector('.zs-callout'),
        countdown: root.querySelector('.zs-countdown'),
        killrace: root.querySelector('.zs-killrace'),
        hpNum: root.querySelector('.zs-hp-num'),
        hpFill: root.querySelector('.zs-hp-fill'),
        gateNum: root.querySelector('.zs-gate-num'),
        gateFill: root.querySelector('.zs-gate-fill'),
        dayTxt: root.querySelector('.zs-day-txt'),
        waveTxt: root.querySelector('.zs-wave-txt'),
        spdTxt: root.querySelector('.zs-spd-txt'),
        rtStrip: root.querySelector('.zs-rt-strip'),
        rtBadge: root.querySelector('.zs-rt-badge'),
        nextFill: root.querySelector('.zs-next-fill'),
        nextTxt: root.querySelector('.zs-next-txt'),
        rtBtn: root.querySelector('.rt-btn'),
        undoBtn: root.querySelector('[data-act="undo"]'),
        gfxBtn: root.querySelector('.gfx-btn'),
        packBtn: root.querySelector('.pack-btn'),
        soundBtn: root.querySelector('.sound-btn'),
        boardBtn: root.querySelector('.board-btn'),
        scoreNum: root.querySelector('.zs-score-num'),
        buffs: root.querySelector('.zs-buffs'),
        still: root.querySelector('.zs-still'),
        chopperBanner: root.querySelector('.zs-chopper-banner'),
        playerTag: root.querySelector('.zs-player-tag'),
        darts: root.querySelector('.zs-darts'),
        pack: root.querySelector('.zs-pack'),
        bullLegend: root.querySelector('.zs-bull-legend'),
        overlay: root.querySelector('.zs-overlay'),
      };
      if (siegeModels) {
        // One bar on every screen: Menu and Undo are pictures with their names beside them where there is room.
        // The 3D switch, the sound and the board are in the View sheet.
        const named = (btn, svg, name) => { btn.innerHTML = `${svg}<span class="zs-lbl">${name}</span>`; btn.setAttribute('aria-label', name); btn.title = name; };
        named(root.querySelector('.zs-top [data-act="home"]'), BAR_SVG.back, t('Menu'));
        named(els.undoBtn, BAR_SVG.undo, t('Undo'));
        if (globalThis.ResizeObserver) {
          bars = new ResizeObserver(() => {
            // The pills hang under the helicopter's banner, however many lines that takes (style.css)
            const banner = els.chopperBanner.offsetHeight;
            els.arena.style.setProperty('--zs-banner', `${banner && banner + 4}px`);
            gl?.reframe();
            measureRoom();
          });
          for (const bar of [els.top, els.dock, els.buffs, els.chopperBanner]) if (bar) bars.observe(bar);
        }
      }
      // The clock can end a siege as a finger comes down on Miss or the board, and that tap is not meant for the card that is
      // suddenly there: its buttons wait a moment, however often it is drawn again in that time.
      els.overlay.addEventListener('click', e => { if (performance.now() - endedAt < 600) e.stopPropagation(); }, true);
      els.gfxBtn?.addEventListener('click', toggle3dMode);
      els.packBtn?.addEventListener('click', cycleModelPack);
      syncGfxBtn();
      fx2d = createFxCanvas(els.fxCanvas);
      // Warm the lazy ARCADE service-worker cache only for players who actually open Arcade.
      navigator.serviceWorker?.controller?.postMessage({ cacheArcade: true });
      boot3d();
    },

    update(s, { match, rt, boardOpen, cameraActive = false, sfxEnabled, getAudioCtx, grew, shrank, newEvents = [] } = {}) {
      if (!root || !els.arena) return;
      if (!!cameraActive !== cameraActiveNow) {
        cameraActiveNow = !!cameraActive;
        gl?.setCameraActive?.(cameraActiveNow);
        syncGfxBtn();
      }
      const rtMode = (s.opts?.pace ?? 'realtime') === 'realtime';
      const frozen = rtMode ? s.freezeSec > 0 : s.freeze > 0;
      const moving = rtMode ? !!rt?.active && !frozen : !frozen;
      const phase = s.dayTime.toLowerCase();

      // Drive scary background horror music & ambient zombie groans when live and sound is on
      if (getAudioCtx) {
        if (sfxEnabled) sounds.preloadArcadeAudio?.(getAudioCtx);
        const musicOn = !!sfxEnabled && s.winner == null && (!rtMode || (rt?.running && !rt?.paused));
        const intense = s.hp <= 2 || phase === 'midnight' || s.zombies.some(z => z.type === 'boss' || z.y >= 72);
        sounds.syncArcadeMusic?.(getAudioCtx, { on: musicOn, intense, zombies: s.zombies });
      }

      els.arena.classList.remove('phase-morning', 'phase-midday', 'phase-evening', 'phase-midnight');
      els.arena.classList.add(`phase-${phase}`);
      els.arena.classList.toggle('is-frozen', frozen);
      els.arena.classList.toggle('is-moving', moving);
      els.arena.classList.toggle('is-chopper', !!s.chopper);
      els.arena.classList.toggle('has-barricade', s.barricade > 0);
      els.arena.classList.toggle('low-hp', s.hp <= 2 && s.winner == null);
      fx2d?.setRain(!gl && !(siegeModels && use3d) && (phase === 'evening' || phase === 'midnight'));
      if (els.still && els.arena.classList.contains('curtain') && els.still.dataset.phase !== phase) {
        els.still.dataset.phase = phase;
        els.still.src = `arcade/models/stage/still-${phase}.webp`;
      }

      // Top HUD
      els.hpNum.textContent = `${s.hp}/${s.maxHp}`;
      els.hpFill.style.width = `${Math.max(0, Math.min(100, (s.hp / s.maxHp) * 100))}%`;
      els.gateNum.textContent = `${s.barricade}/12`;
      els.gateFill.style.width = `${Math.max(0, Math.min(100, (s.barricade / 12) * 100))}%`;
      els.dayTxt.textContent = `${t('DAY {day}', { day: s.day })} · ${DAY_NAME[s.dayTime]()}`;
      els.waveTxt.textContent = t('WAVE {wave}', { wave: s.wave });
      els.spdTxt.textContent = rtMode ? `${s.speedMult.toFixed(2)}×` : t('TURN');
      els.scoreNum.textContent = fmtNum(s.score);

      els.rtStrip.hidden = !rtMode || s.winner != null;
      els.rtBtn.hidden = !rtMode || s.winner != null;
      if (rtMode && s.winner == null) {
        els.rtBadge.textContent = rt?.countdown > 0 ? t('STARTING IN {n}', { n: rt.countdown }) : rt?.waiting && !rt.asking ? t('PULL DARTS · PAUSED') : rt?.paused || rt?.asking ? t('PAUSED') : rt?.running ? t('LIVE') : t('READY');
        els.rtBadge.classList.toggle('live', !!rt?.active);
        els.rtStrip.classList.toggle('hold', !!(rt?.waiting || rt?.paused));
        els.rtBtn.textContent = rt?.countdown > 0 ? t('Skip') : rt?.running && !rt?.paused ? t('Pause') : rt?.running ? t('Resume') : t('Go now');
        els.nextTxt.textContent = `${Math.max(0, s.nextWaveIn).toFixed(1)}s`;
        els.nextFill.style.width = `${Math.max(0, Math.min(100, (1 - s.nextWaveIn / waveGap(s)) * 100))}%`;
      }

      // Dramatic 3-2-1-DEFEND! start countdown overlay
      if (els.countdown) {
        const cd = rt?.countdown ?? 0;
        const go = !!rt?.goFlash && cd === 0;
        const showCd = (cd > 0 || go) && s.winner == null;
        els.countdown.hidden = !showCd;
        if (showCd) {
          const cdKey = go ? 'go' : String(cd);
          if (els.countdown.dataset.step !== cdKey) {
            els.countdown.dataset.step = cdKey;
            const versus = s.players.length > 1 && (s.opts?.mode ?? 'versus') === 'versus';
            const firstUp = s.players[s.current] ?? t('Player');
            const sub = go
              ? (versus ? t('WIPE OUT THE MOST ZOMBIES!') : t('HOLD THE SAFEHOUSE!'))
              : (versus ? t('MOST KILLS · {name} UP FIRST', { name: esc(firstUp).toUpperCase() }) : t('GET READY · {name}', { name: esc(firstUp).toUpperCase() }));
            els.countdown.className = `zs-countdown${go ? ' go' : ''}`;
            els.countdown.innerHTML = `<div class="zs-cd-num">${go ? t('DEFEND!') : cd}</div><div class="zs-cd-sub">${sub}</div>`;
          }
        } else {
          els.countdown.dataset.step = '';
        }
      }

      // Live multiplayer Kill Race scoreboard (2-4 players)
      if (els.killrace) {
        const multi = s.players.length > 1 && s.winner == null;
        els.killrace.hidden = !multi;
        if (multi) {
          const versus = (s.opts?.mode ?? 'versus') === 'versus';
          const maxKills = Math.max(0, ...s.kills);
          const leaderCount = maxKills > 0 ? s.kills.filter(k => k === maxKills).length : 0;
          const badge = versus ? `<span class="zs-kr-mode">${t('MOST KILLS')}</span>` : `<span class="zs-kr-mode coop">${t('CO-OP')}</span>`;
          els.killrace.innerHTML = badge + s.players.map((name, i) => {
            const k = s.kills[i] ?? 0;
            const hs = s.headshots[i] ?? 0;
            const isLead = maxKills > 0 && k === maxKills && leaderCount === 1;
            const isUp = i === s.current;
            return `<div class="zs-kr-pill${isUp ? ' up' : ''}${isLead ? ' lead' : ''}">
              ${isLead ? `<span class="zs-kr-crown" aria-label="${t('Leader')}">★</span>` : ''}
              <span class="zs-kr-name">${esc(name)}</span>
              <b class="zs-kr-kills">${k}</b>
              <small>${hs > 0 ? t('{n} HS', { n: hs }) : t('KILLS')}</small>
            </div>`;
          }).join('');
        }
      }

      if (siegeModels && rtMode) {                         // the clock's own button is a picture too, and says which
        const name = els.rtBtn.textContent;
        if (els.rtBtn.dataset.says !== name) {
          els.rtBtn.dataset.says = name;
          els.rtBtn.setAttribute('aria-label', name);
          els.rtBtn.title = name;
        }
        els.rtBtn.innerHTML = `${rt?.running && !rt?.paused && !(rt?.countdown > 0) ? BAR_SVG.pause : BAR_SVG.go}<span class="zs-lbl">${name}</span>`;
      }
      els.undoBtn.disabled = !match?.log?.length;
      els.soundBtn.classList.toggle('on', !!sfxEnabled);
      els.soundBtn.textContent = sfxEnabled ? t('SFX On') : t('SFX Off');
      els.boardBtn.classList.toggle('on', !!boardOpen);
      els.boardBtn.textContent = boardOpen ? t('Full screen') : t('Show board');
      els.chopperBanner.hidden = !s.chopper || s.winner != null;

      // Active buffs
      const p = s.current;
      const st = s.streak[p] ?? 0;
      const buffs = [];
      if (st >= 2) buffs.push(`<span class="zs-buff streak">${t('STREAK {n}', { n: st })}${st >= 3 ? ` · ${st >= 10 ? '3×' : st >= 6 ? '2×' : '1.5×'}` : ''}</span>`);
      if (s.ap > 0) buffs.push(`<span class="zs-buff ap">${t('AP ×{n}', { n: s.ap })}</span>`);
      if (frozen) buffs.push(`<span class="zs-buff ice">${t('FROZEN')} <b class="zs-ice-left">${rtMode ? `${s.freezeSec.toFixed(1)}s` : `${s.freeze}t`}</b></span>`);
      els.buffs.innerHTML = buffs.join('');

      // Persistent zombie reconciliation
      const aliveIds = new Set(s.zombies.map(z => z.id));
      for (const [id, entry] of mobEls.entries()) {
        if (!aliveIds.has(id)) {
          if (grew && !shrank) {
            entry.el.classList.add('dying');
            setTimeout(() => entry.el.remove(), 360);
          } else {
            entry.el.remove();
          }
          mobEls.delete(id);
        }
      }
      for (const z of s.zombies) {
        let entry = mobEls.get(z.id);
        if (!entry) {
          const el = createMobNode(z);
          els.mobs.appendChild(el);
          entry = { el, type: z.type, lastHp: null, lastMax: null, lastProg: null };
          mobEls.set(z.id, entry);
        }
        updateMobNode(entry, z, s);
      }

      // Explosive barrel reconciliation
      if (s.barrel) {
        if (!barrelEl || barrelId !== s.barrel.id) {
          barrelEl?.remove();
          barrelEl = document.createElement('div');
          barrelEl.className = 'zs-barrel';
          barrelEl.innerHTML = `<div class="zb-plate">${s.barrel.seg}</div>
            <img class="zb-img" src="${SPRITE_SRC.barrel}" alt="${t('Explosive barrel')}" draggable="false">
            <div class="zm-ground-shadow"></div>`;
          els.mobs.appendChild(barrelEl);
          barrelEl.tag = { el: barrelEl };
          barrelId = s.barrel.id;
        }
        if (!gl) {
          const bp = perspectivePos(s.barrel.lane, s.barrel.y);
          barrelEl.style.left = `${bp.leftPct}%`;
          barrelEl.style.top = `${bp.topPct}%`;
          barrelEl.style.zIndex = String(bp.zIndex);
          barrelEl.style.setProperty('--zscale', String(bp.scale));
        }
      } else if (barrelEl) {
        barrelEl.remove();
        barrelEl = null;
        barrelId = null;
      }

      const glMeta = { moving, frozen, grew, shrank, newEvents };
      latestArgs = { s, meta: glMeta };
      if (gl) gl.syncState(s, glMeta);

      // Crisp 2D Canvas FX & floating pops on new events (the siege street in 3D has its own, in their right places)
      const fx = siegeModels && gl ? null : fx2d;
      if (grew && !shrank && newEvents.length) {
        for (const ev of newEvents) {
          if (ev.type === 'hit') {
            const target = mobEls.get(ev.id);
            if (target) {
              target.el.classList.remove('hit');
              void target.el.offsetWidth;
              target.el.classList.add('hit');
            }
            if (ev.lane != null) {
              const pos = perspectivePos(ev.lane, ev.y ?? 50);
              const aimY = Math.max(18, pos.topPct - 10 * pos.scale);
              fx?.tracer(pos.leftPct, aimY, ev.headshot ? '#facc15' : '#f87171', ev.headshot ? 5 : 3);
              fx?.burst(pos.leftPct, aimY, {
                count: ev.headshot ? 20 : 10,
                color: ev.headshot ? '#facc15' : '#ef4444',
                speed: ev.headshot ? 280 : 180,
              });
              spawnFloat(ev.lane, ev.y ?? 50, ev.headshot ? t('HEADSHOT -{n}!', { n: ev.dmg }) : `-${ev.dmg}`, ev.headshot ? 'hs' : ev.crit ? 'crit' : '');
            }
          } else if (ev.type === 'kill') {
            if (ev.lane != null) {
              const pos = perspectivePos(ev.lane, ev.y ?? 50);
              fx?.burst(pos.leftPct, Math.max(20, pos.topPct - 8), {
                count: ev.headshot ? 28 : 18,
                color: ev.headshot ? '#facc15' : '#dc2626',
                speed: 260,
                size: 6,
                life: 0.6,
              });
              spawnFloat(ev.lane, Math.max(8, (ev.y ?? 50) - 6), `+${ev.points}`, ev.headshot ? 'hs' : 'kill');
            }
          } else if (ev.type === 'barrel-blast') {
            const pos = perspectivePos(ev.lane, ev.y);
            fx?.tracer(pos.leftPct, pos.topPct - 6, '#f97316', 5);
            fx?.burst(pos.leftPct, pos.topPct - 6, { count: 36, color: '#f97316', speed: 340, size: 8, life: 0.65 });
            fx?.burst(pos.leftPct, pos.topPct - 6, { count: 20, color: '#fef08a', speed: 220, size: 6, life: 0.45 });
            fx?.ring(pos.leftPct, pos.topPct - 4, '#f97316', 240);
            showCallout(t('BOOM! BARREL HIT {n}', { n: ev.targets }), 'fire');
          } else if (ev.type === 'bull-grenade') {
            fx?.ring(50, 62, '#facc15', 380);
            fx?.burst(50, 62, { count: 32, color: '#facc15', speed: 320, size: 7, life: 0.6 });
            showCallout(t('GRENADE! {n} HIT', { n: ev.targets }), 'fire');
          } else if (ev.type === 'streak-ap') {
            showCallout(t('{n} STREAK · +1 AP!', { n: ev.streak }), 'gold');
          } else if (ev.type === 'speed-clear') {
            showCallout(t('STREET CLEAR +15!'), 'good');
          } else if (ev.type === 'breach') {
            flashDamage();
            if (ev.lane != null) {
              const pos = perspectivePos(ev.lane, 95);
              fx?.burst(pos.leftPct, 82, { count: 18, color: ev.dmg > 0 ? '#ef4444' : '#38bdf8', speed: 240 });
            }
            if (ev.dmg > 0) showCallout(t('BREACH! -{n} HP', { n: ev.dmg }), 'warn');
            else showCallout(t('GATE BLOCKED ({n})', { n: ev.blocked }), 'good');
          } else if (ev.type === 'steal') {
            showCallout(t('LOOTER STOLE ITEM!'), 'warn');
          } else if (ev.type === 'chopper-arrived') {
            showCallout(t('CHOPPER ARRIVED — HIT BULL!'), 'gold');
          } else if (ev.type === 'item-use') {
            const label = itemMeta(ev.item)?.short ?? ev.item;
            showCallout(`${label} +${ev.val}${ev.item === 'freeze' && rtMode ? 's' : ''}`, ev.item === 'freeze' ? 'ice' : 'good');
          }
        }
      }
      if (s.wave > lastWave && lastWave > 0 && grew) {
        if (s.zombies.some(z => z.type === 'boss' && z.wave === s.wave)) {
          showCallout(t('ABOMINATION BOSS INCOMING!'), 'boss');
          if (sfxEnabled && getAudioCtx) sounds.playBossRoar?.(getAudioCtx);
        } else if (s.dayTime === 'Midnight') {
          showCallout(`${t('WAVE {wave}', { wave: s.wave })} · ${t('MIDNIGHT')}`, 'boss');
        }
      }
      lastWave = s.wave;

      // Bottom dock
      const who = s.players[s.current] ?? t('Player');
      els.playerTag.innerHTML = s.players.length > 1
        ? `<span>${t('THROWING')}</span><b>${esc(who)}</b>`
        : `<span>${t('VISIT')}</span><b>${esc(who)}</b>`;
      els.darts.innerHTML = [0, 1, 2].map(i => {
        const d = s.turn[i];
        return d
          ? `<div class="zs-dart hit">${esc(dartLabel(d))}</div>`
          : `<div class="zs-dart${i === s.turn.length && s.winner == null ? ' next' : ''}">–</div>`;
      }).join('');

      els.pack.innerHTML = Array.from({ length: MAX_ITEMS }, (_, idx) => {
        const it = s.items[idx];
        if (!it) return `<div class="zs-item empty"><span>${t('EMPTY')}</span></div>`;
        const usable = itemUsable(s, it.type);
        const meta = itemMeta(it.type);
        return `<div class="zs-item it-${it.type}${usable ? '' : ' capped'}">
          <div class="zs-it-seg">${it.seg}</div>
          <div class="zs-it-ico">${ITEM_SVG[it.type]}</div>
          <div class="zs-it-txt"><b>${meta.short}</b><small>${usable ? meta.desc : t('MAX (SAFE)')}</small></div>
        </div>`;
      }).join('');

      els.bullLegend.classList.toggle('extract', !!s.chopper);
      els.bullLegend.innerHTML = s.chopper
        ? `<div class="extract-call"><b>25 / ${t('BULL')}</b><span>${t('BOARD CHOPPER!')}</span></div>`
        : `<div><b>25</b><span>${t('Snap Shot')}</span></div><div><b>${t('BULL')}</b><span>${t('Grenade')}</span></div>`;

      renderLedger(s);
    },

    patchLive(st) {
      if (!els.arena) return;
      const rtMode = (st.opts?.pace ?? 'realtime') === 'realtime';
      if (gl) {
        gl.patchLive(st);
        for (const z of st.zombies) {
          const entry = mobEls.get(z.id);
          if (!entry) continue;
          const urgent = z.y >= 72 || (z.type === 'looter' && st.items.length > 0 && z.y >= 32);
          entry.el.classList.toggle('urgent', urgent);
        }
      } else {
        for (const z of st.zombies) {
          const entry = mobEls.get(z.id);
          if (!entry) continue;
          const p = perspectivePos(z.lane, z.y);
          entry.el.style.left = `${p.leftPct}%`;
          entry.el.style.top = `${p.topPct}%`;
          entry.el.style.zIndex = String(p.zIndex);
          entry.el.style.setProperty('--zscale', String(p.scale));
          entry.el.style.setProperty('--zhaze', String(p.haze));
          const urgent = z.y >= 72 || (z.type === 'looter' && st.items.length > 0 && z.y >= 32);
          entry.el.classList.toggle('urgent', urgent);
        }
      }
      if (rtMode && els.nextTxt) {
        els.nextTxt.textContent = `${Math.max(0, st.nextWaveIn).toFixed(1)}s`;
        els.nextFill.style.width = `${Math.max(0, Math.min(100, (1 - st.nextWaveIn / waveGap(st)) * 100))}%`;
      }
      const iceEl = els.buffs?.querySelector('.zs-ice-left');
      if (iceEl) iceEl.textContent = `${Math.max(0, st.freezeSec).toFixed(1)}s`;
    },

    unmount() {
      sounds.stopArcadeMusic?.();
      mounted = false;
      latestArgs = null;
      curtain(false);
      if (gl) { gl.destroy(); gl = null; }
      fx2d?.destroy();
      fx2d = null;
      bars?.disconnect();
      bars = null;
      mobEls.clear();
      barrelEl = null;
      barrelId = null;
      if (root) root.innerHTML = '';
      root = null;
      els = {};
    },
  };
}
