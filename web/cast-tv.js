// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Full animated landscape TV view for Chromecast Custom Web Receiver (web/cast.html)
// and second-screen browser display.
// Reuses the app's own engine, SVG dartboard, tungsten dart flight animations,
// dynamic TV broadcast camera framing, themes, and sound effects.

import { won } from './teams.js';
import { botFocus, botLanding } from './games/botFocus.js';
import { HUMAN_LANDING_MS, sportSlot, turnSummary, sportFinishCard, sportAdvice, sportProgress, sportOutcome } from './games/sportProgress.js';
import { boardDarts, compute, gameById, ghostDarts, previousVisit } from './engine.js';
import { R, SEGMENTS, buildBoard, dartLabel, value } from './board.js';
import { sportCamera, cameraForBed, cameraForDart, dartInView } from './tv-camera.js';
import { matchSheet } from './sync.js';
import { matchSummary } from './stats.js';
import { createSfx } from './sfx.js';
import { onLangLoaded, setLang, t, tp } from './i18n.js';
import { CAST_NAMESPACE, TV_CHANNEL } from './cast.js';
import { flagHtmlFor } from './flags.js';

const THEMES = ['chalk', 'stage', 'arcade', 'sheet', 'classic', 'dark-blue'];
const FLASH_MS = 2600;
const TV_PEEK_MS = 1800;

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Deterministic board coordinates (mm, +y up) for darts without camera/tap x,y (e.g. voice input),
// so every dart still flies onto the animated TV board without stacking identically on one pixel.
export function dartCoords(d, idx = 0) {
  if (!d) return null;
  if (d.x != null && d.y != null) return { x: d.x, y: d.y };
  const spread = ((idx % 3) - 1) * 3.2;
  if (!d.mult) return { x: 184 + spread, y: -60 + spread };
  if (d.seg === 25) {
    const r = d.mult === 2 ? 2.2 : 11;
    const a = (idx * 2.1) + 0.5;
    return { x: r * Math.cos(a), y: r * Math.sin(a) };
  }
  const i = SEGMENTS.indexOf(d.seg);
  if (i < 0) return null;
  const r = d.mult === 3 ? (R.tIn + R.tOut) / 2
    : d.mult === 2 ? (R.dIn + R.dOut) / 2
    : (R.tOut + R.dIn) / 2;
  const deg = i * 18 + spread * 0.9;
  const rad = deg * Math.PI / 180;
  return { x: r * Math.sin(rad), y: r * Math.cos(rad) };
}

export function withBoardCoords(darts) {
  return (darts ?? []).map((d, i) => {
    if (d?.x != null && d?.y != null) return d;
    const c = dartCoords(d, i);
    return c ? { ...d, x: c.x, y: c.y } : d;
  });
}

function visitFlashFrom(game, before, after, flashEnabled) {
  if (!flashEnabled || game.showTotal === false || after.winner != null) return null;
  if (after.bust != null && before?.bust == null) return { player: after.bust, text: t('Bust'), bust: true };
  if (after.noOut != null && before?.noOut == null) return { player: after.noOut, text: t("Can't check out"), bust: true, noOut: true };
  if (after.lastVisit && after.lastVisit !== before?.lastVisit) {
    return { player: after.lastVisit.player, text: after.lastVisit.total, darts: after.lastVisit.darts ?? [] };
  }
  if (after.turnOver && !before?.turnOver) {
    return { player: after.current, text: after.turn.reduce((acc, d) => acc + value(d), 0), darts: after.turn };
  }
  return null;
}

function flagSpan(flags, i) {
  return flagHtmlFor(flags?.[i]);
}

function tvTableHtml(game, s, flags, simple, view) {
  if (game.tv) {
    const rows = s.players.map((p, i) => ({ p, i, ...game.tv(s, i) }));
    const sets = rows[0].sets != null;
    return `<table class="tv"><thead><tr><th class="title">${esc(game.tvTitle(s))}</th>
      ${sets ? `<th>${t('Sets')}</th>` : ''}<th>${t('Legs')}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td>
      <th>${t('100+')}</th><th>${t('140+')}</th><th>${t('180s')}</th><th>${t('Average')}</th>`}</tr></thead>
      ${rows.map(r => `<tr class="${won(s, r.i) ? 'win' : s.winner == null && r.i === s.current ? 'cur' : ''}">
        <td class="name">${flagSpan(flags, r.i)}${esc(r.p)}</td>${sets ? `<td>${r.sets}</td>` : ''}<td>${r.legs}</td><td class="score">${esc(r.score)}</td>
        ${simple ? '' : `<td class="gap"></td><td>${r.t100}</td><td>${r.t140}</td><td>${r.t180}</td><td class="avg">${esc(r.average)}</td>`}</tr>`).join('')}
    </table>`;
  }
  const title = game.tvTitle?.(s) ?? t(game.name);
  return `<table class="tv"><thead><tr><th class="title">${esc(title)}</th><th>${t('Score')}</th>${simple ? '' : `<td class="gap"></td><th>${t('Progress')}</th>`}</tr></thead>
    ${s.players.map((p, i) => {
      const v = game.summary(s, i, view);
      return `<tr class="${s.winner != null && s.winner >= 0 && won(s, i) ? 'win' : s.winner == null && i === s.current ? 'cur' : ''}">
        <td class="name">${flagSpan(flags, i)}${esc(p)}</td><td class="score">${esc(v.big)}</td>
        ${simple ? '' : `<td class="gap"></td><td class="avg">${esc(v.small ?? '')}</td>`}</tr>`;
    }).join('')}
  </table>`;
}

function sportVisit(game, stage, darts, flags, options) {
  const shots = Array.from({ length: Math.max(darts.length, game.visitLimit?.(stage) ?? 3) }, (_, i) =>
    sportSlot(game, stage, darts[i], i, !options.complete && !options.landing && i === darts.length));
  return `<div class="turn nototal sport-shots">${shots.join('')}</div>
    ${turnSummary(game, stage, flagSpan(flags, stage.current), options)}`;
}

function flashPanelHtml(flash, s, game, flags, fallbackDarts) {
  const n = typeof flash.text === 'number' ? flash.text : 0;
  const cls = flash.bust ? `bust${flash.noOut ? ' noout' : ''}` : n >= 180 ? 'max' : n >= 100 ? 'ton' : '';
  const base = flash.small ?? (flash.noOut ? t('Not enough darts left') : flash.bust ? t('Scores nothing')
    : n >= 180 ? t('Maximum!') : n >= 140 ? t('Ton forty!') : n >= 100 ? t('Ton+!') : n === 0 ? t('No score') : t('Scored this visit'));
  const fresh = game.freshTarget?.(s);
  const sub = fresh ? `${base} · ${t('New target: {target}', { target: fresh.next })}` : base;
  const darts = flash.darts?.length ? flash.darts : fallbackDarts;
  const chips = darts?.length
    ? `<div class="cast-flash-darts">${darts.map(d => `<span>${esc(dartLabel(d))}</span>`).join('')}</div>`
    : '';
  return `<div class="cast-flash ${cls}" role="status">
    ${s.players.length > 1 ? `<div class="cast-flash-name">${flagSpan(flags, flash.player)}${esc(s.players[flash.player])}</div>` : ''}
    <div class="cast-flash-big">${esc(flash.text)}</div>
    ${chips}
    ${sub ? `<div class="cast-flash-sub">${esc(sub)}</div>` : ''}
    ${flash.next ? `<div class="cast-flash-sub">${esc(flash.next)}</div>` : ''}
  </div>`;
}

function matchSummaryHtml(match, flags) {
  const sum = matchSummary(matchSheet(match));
  if (!sum?.rows?.length) return '';
  return `<div class="cast-summary">
    <h2>${t('Match stats')}</h2>
    <table>
      <thead><tr><th></th>${match.players.map((p, i) => `<th>${flagSpan(flags, i)}${esc(p)}</th>`).join('')}</tr></thead>
      <tbody>${sum.rows.map(r => `<tr>
        <td>${esc(r.label)}</td>
        ${r.cells.map((v, i) => `<td class="${r.best === i ? 'best' : ''}">${esc(v)}</td>`).join('')}
      </tr>`).join('')}</tbody>
    </table>
  </div>`;
}

function standbyHtml() {
  return `<div class="cast-idle">
    <svg class="cast-idle-ring" viewBox="-226 -226 452 452" fill="none" stroke="currentColor" aria-hidden="true">
      <circle cx="0" cy="0" r="218" stroke-width="6"/>
      <circle cx="0" cy="0" r="170" stroke-width="3"/>
      <circle cx="0" cy="0" r="162" stroke-width="2"/>
      <circle cx="0" cy="0" r="107" stroke-width="2"/>
      <circle cx="0" cy="0" r="99" stroke-width="2"/>
      <circle cx="0" cy="0" r="15.9" stroke-width="2"/>
      <circle cx="0" cy="0" r="6.35" stroke-width="2"/>
      ${SEGMENTS.map((_, i) => {
        const a = (i * 18 - 9) * Math.PI / 180;
        return `<line x1="${(15.9 * Math.sin(a)).toFixed(1)}" y1="${(-15.9 * Math.cos(a)).toFixed(1)}" x2="${(170 * Math.sin(a)).toFixed(1)}" y2="${(-170 * Math.cos(a)).toFixed(1)}" stroke-width="2"/>`;
      }).join('')}
    </svg>
    <div class="cast-idle-brand">
      <h1>Darts S.A.M</h1>
      <div class="cast-idle-strap"><b>S</b>coring <b>A</b>ssisted <b>M</b>arker</div>
    </div>
    <div class="cast-idle-pill"><span class="cast-dot"></span><span>${t('Ready · Start a game on your device')}</span></div>
  </div>`;
}

export function createTvReceiver({
  root,
  doc = globalThis.document,
  win = globalThis.window,
  playAudio = false,
  sfx = null,
} = {}) {
  let payload = null;
  let boardUi = null;
  let prevState = null;
  let landingWait = null;
  let focus = null;
  let focusTimer = null;
  let flash = null;
  let flashTimer = null;
  let tvPeek = null;
  let tvPeekTimer = null;
  let lastTvCam = null;
  let lastHeroBig = null;
  const seen = { id: null, len: 0, turn: 0, current: null };

  const reducedMotion = () => !!win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

  function applyThemeAndLang(theme, lang) {
    const id = THEMES.includes(theme) ? theme : 'chalk';
    if (doc?.documentElement) {
      for (const th of THEMES) doc.documentElement.classList?.remove('t-' + th);
      doc.documentElement.classList?.add('t-' + id);
    }
    if (lang) setLang(lang, { persist: false });
  }

  function clearTimers() {
    clearTimeout(focusTimer);
    landingWait = null;
    focus = null;
    clearTimeout(flashTimer);
    clearTimeout(tvPeekTimer);
    flashTimer = null;
    tvPeekTimer = null;
  }

  function ensureStage() {
    if (root.querySelector('.cast-stage') && boardUi) return;
    root.innerHTML = `<div class="cast-stage">
      <div class="cast-left"></div>
      <div class="cast-boardwrap">
        <div class="cast-camtag" hidden></div>
        <svg id="cast-board"></svg>
        <div class="cast-summary-wrap" hidden></div>
      </div>
      <div class="cast-tvbar"></div>
    </div>`;
    const svg = root.querySelector('#cast-board');
    boardUi = svg ? buildBoard(svg, () => {}) : null;
  }

  function animateScore(el, fromText, toText) {
    if (!el || reducedMotion() || fromText == null || fromText === toText) return;
    if (!/^\d+$/.test(fromText) || !/^\d+$/.test(toText)) return;
    const a = +fromText, b = +toText, t0 = performance.now(), MS = 450;
    el.textContent = String(a);
    const step = now => {
      const k = Math.min(1, (now - t0) / MS);
      const e = 1 - (1 - k) ** 3;
      if (!el.isConnected) return;
      el.textContent = k < 1 ? String(Math.round(a + (b - a) * e)) : toText;
      if (k < 1 && typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
  }

  function playEffects(game, before, after, freshDart) {
    if (!playAudio || !sfx || payload?.opts?.sfx === false) return;
    try {
      if (after.winner != null && before?.winner == null) {
        sfx.matchWon?.();
      } else if (after.legWon && !before?.legWon) {
        sfx.legWon?.();
      } else if ((after.bust != null && before?.bust == null) || (after.noOut != null && before?.noOut == null)) {
        sfx.bust?.();
      } else if (after.lastVisit && after.lastVisit !== before?.lastVisit && after.lastVisit.total >= 100) {
        sfx.ton?.(after.lastVisit.total);
      } else if (freshDart) {
        sfx.dart?.(freshDart);
      }
    } catch { /* audio never blocks rendering */ }
  }

  function render() {
    if (!root) return;
    if (!payload?.active || !payload.match) {
      clearTimers();
      boardUi = null;
      prevState = null;
      flash = null;
      tvPeek = null;
      lastTvCam = null;
      lastHeroBig = null;
      seen.id = null;
      seen.len = 0;
      root.innerHTML = standbyHtml();
      return;
    }

    const match = payload.match;
    const flags = payload.flags ?? [];
    const opts = payload.opts ?? {};
    const game = gameById(match.gameId);
    if (!game) {
      root.innerHTML = standbyHtml();
      return;
    }

    ensureStage();
    const s = compute(match);
    const warming = !!match.warmup;
    const w = warming ? match.warmup : null;
    const review = !warming && !opts.endReviewed && game.reviewBout?.(s);
    const same = seen.id === match.id;
    const logLen = match.log?.length ?? 0;
    const grew = same && logLen > seen.len;
    const shrank = same && logLen < seen.len;
    const lastEv = match.log?.at(-1);
    const landed = landingWait && landingWait.id === match.id && landingWait.len === logLen;
    if (landed && Date.now() < landingWait.until) return;
    landingWait = null;
    const fresh = grew && lastEv?.t === 'dart';
    const notice = fresh && !warming && opts.visitFlash !== false && game.dartNotice?.(s);
    if (!landed && fresh && logLen === seen.len + 1 && !warming && game.kind !== 'arcade') {
      const human = game.collection === 'world-of-sports' && lastEv.src !== 'bot' && prevState &&
        (s.winner != null || review || (opts.visitFlash !== false && sportOutcome(game, prevState, s)?.flash));
      const delay = human ? HUMAN_LANDING_MS
        : opts.flight !== false ? botLanding(boardUi, prevState, s, lastEv, notice) : 0;
      if (human) boardUi?.showDarts(withBoardCoords([...prevState.turn, lastEv]), 5, false, true);
      if (human) {
        const tray = root.querySelector('.cast-sport-visit');
        const turn = [...prevState.turn, lastEv];
        if (tray) tray.innerHTML = sportVisit(game, { ...prevState, ...game.landingState?.(prevState, lastEv, s), turn }, turn, flags, { landing: true, after: s });
      }
      if (delay) {
        landingWait = { id: match.id, len: logLen, until: Date.now() + delay };
        clearTimeout(focusTimer);
        focusTimer = setTimeout(render, delay);
        return;
      }
    }

    if (flash && (flash.id !== match.id || Date.now() >= flash.until)) flash = null;
    if (!same || grew || shrank || warming) {
      clearTimeout(focusTimer);
      focus = grew && logLen === seen.len + 1 && !warming ? botFocus(game, prevState, s, lastEv) : null;
      if (focus) focusTimer = setTimeout(() => { focus = null; render(); }, focus.until - Date.now());
    }
    if (grew && !warming) {
      const recap = prevState && opts.visitFlash !== false && sportOutcome(game, prevState, s)?.flash;
      const nextFlash = recap || visitFlashFrom(game, prevState, s, opts.visitFlash !== false);
      flash = null;
      clearTimeout(flashTimer);
      if (nextFlash && !review) {
        const duration = recap?.duration ?? FLASH_MS;
        const until = focus?.finished ? focus.until : Date.now() + duration;
        flash = { ...nextFlash, id: match.id, until };
        flashTimer = setTimeout(() => { flash = null; render(); }, until - Date.now());
      }
      playEffects(game, prevState, s, fresh ? lastEv : null);
    } else if (shrank || !same) {
      flash = null;
      clearTimeout(flashTimer);
    }

    const prev = previousVisit(s);
    const inSlots = warming && w ? w.turn : s.turn;
    const shownRaw = warming && w ? w.turn : boardDarts(s, prev, flash || review || opts.holdingDarts);
    const shown = opts.endReviewed ? [] : withBoardCoords(shownRaw);
    const total = inSlots.reduce((acc, d) => acc + value(d), 0);
    const left = s.winner != null || s.turnOver ? '' : tp(3 - s.turn.length, '{n} dart to throw', '{n} darts to throw');
    const noteText = s.note === 'BUST' ? t('Bust') : s.note === 'NO_OUT' ? t("Can't check out") : s.note;
    const came = i => (grew || shrank) && i >= seen.turn ? ' pop' : '';
    const slots = [0, 1, 2].map(i => inSlots[i]
      ? `<div class="cast-slot${came(i)}"><b>${esc(dartLabel(inSlots[i]))}</b><small>${esc(t('Dart {n}', { n: i + 1 }))}</small></div>`
      : `<div class="cast-slot empty${i === inSlots.length && s.winner == null && !s.turnOver ? ' next' : ''}"><b>–</b><small>${t('Dart {n}', { n: i + 1 })}</small></div>`).join('');

    const lastDarts = prev && prev.darts.map(dartLabel).join(' · ');
    const lastScore = prev && (prev.bust ? `<b class="warn">${t('Bust')}</b>`
      : game.showTotal === false ? '' : `<b>${prev.darts.reduce((acc, d) => acc + value(d), 0)}</b>`);
    const lastHtml = prev && !prev.typed
      ? `<div class="cast-lastvisit"><span>${t('Last visit')}${s.players.length > 1 ? ` · ${esc(s.players[prev.player])}` : ''}${lastDarts ? ` · ${esc(lastDarts)}` : ''}</span>${lastScore}</div>`
      : '';

    const coHints = opts.checkouts !== false;
    const hintText = !warming && s.winner == null && game.hint ? game.hint(s, { checkouts: coHints }) : '';
    const onFinish = !warming && s.winner == null && !!game.checkoutRoute?.(s, { checkouts: coHints });
    const onSetup = !warming && s.winner == null && !onFinish && !!game.setupTarget?.(s, { checkouts: coHints });
    const coClass = onFinish ? ' checkout-on' : onSetup ? ' checkout-on setup-on' : '';

    const arrive = same && seen.current != null && s.current !== seen.current && s.winner == null;
    const curIdx = warming && w ? w.current : s.current;
    const curSum = warming && w
      ? { big: Math.max(0, w.darts - (w.thrown[w.current] ?? 0)), small: t('Warm-up') }
      : game.summary(s, curIdx, { average: opts.freeAvg !== false });
    const heroHead = [
      s.players.length > 1 ? `${flagSpan(flags, curIdx)}${esc(s.players[curIdx])}` : (flagSpan(flags, 0) + esc(s.players[0] || '')),
      game.left && !warming ? t('Remaining') : '',
    ].filter(Boolean).join(' · ');
    const heroNeed = hintText ? `<div class="cast-hero-need${coClass}">${esc(hintText)}</div>` : '';
    const showMeta = curSum.small && (!hintText || game.id === 'c121' || game.id === 'rcheckout' || !game.left);

    let banner = '';
    if (warming && w) {
      banner = `<div class="cast-banner">${tp(Math.max(0, w.darts - (w.thrown[w.current] ?? 0)), 'Warm-up · {name} · {n} dart left', 'Warm-up · {name} · {n} darts left', { name: esc(s.players[w.current]) })}</div>`;
    } else if (s.winner != null) {
      banner = `<div class="cast-banner win">${esc(s.capWin ? t('Max darts hit — {name} wins!', { name: s.players[s.winner] }) : game.result?.(s) ?? t('{name} wins!', { name: s.players[s.winner] }))}</div>`;
    } else if (s.legWon && game.id !== 'sumo') {
      banner = `<div class="cast-banner win">${t('{unit} to {name}!', { unit: t(s.legWon.set ? 'Set' : 'Leg'), name: esc(s.players[s.legWon.player]) })}</div>`;
    } else if (s.bust != null) {
      banner = `<div class="cast-banner bust">${t('Bust!')}</div>`;
    } else if (s.noOut != null) {
      banner = `<div class="cast-banner bust">${t("Can't check out!")}</div>`;
    }

    const titleText = game.tvTitle?.(s) ?? t(game.name);
    const sportCard = !warming && game.collection === 'world-of-sports';
    const advice = sportAdvice(game, s, sportCard && coHints && !review && !flash && !focus && !match.bots?.[s.current]);
    const suggested = opts.checkoutHighlight !== false ? advice?.target : null;
    const panelHtml = !sportCard && !warming && !flash && game.panel ? `<div class="cast-panel">${game.panel(review || s, null)}</div>` : '';

    const splitVisit = sportCard && s.winner == null && !review;
    const visitHtml = splitVisit ? `<div class="cast-sport-visit">${sportVisit(game, flash?.stage ?? s, flash ? shownRaw : s.turn, flags,
      { complete: !!flash, next: flash?.next, after: s, recap: flash, advice })}</div>` : `<div class="cast-visit">
      <div class="cast-visit-head"><span>${s.players.length > 1 && s.winner == null ? t("{name}'s visit", { name: esc(s.players[curIdx]) }) : t('This visit')}</span><span>${esc(left)}</span></div>
      <div class="cast-turn">${slots}<div class="cast-slot total${s.note ? ' bust' : ''}"><b>${esc(noteText || (game.showTotal === false ? '' : total))}</b><small>${s.note ? '' : t('Total')}</small></div></div>
      ${lastHtml}
    </div>`;

    const leftEl = root.querySelector('.cast-left');
    if (leftEl) {
      leftEl.innerHTML = `
        <div class="cast-head">
          <span class="cast-brand">Darts S.A.M</span>
          <span class="cast-game-tag">· ${esc(titleText)}</span>
          <span class="cast-live-badge"><span class="cast-dot"></span>LIVE</span>
        </div>
        ${sportCard ? sportProgress(game.id, review || flash?.stage || s, { game, advice, flashing: !!flash, inlineRecap: !!flash, guidanceInTray: !review && s.winner == null }) : ''}
        ${review ? panelHtml : flash && !splitVisit ? flashPanelHtml(flash, s, game, flags, shownRaw) : sportCard ? (s.winner == null ? visitHtml : '') : `
          <div class="cast-hero${arrive ? ' arrive' : ''}${s.winner != null ? ' checkout-win' : ''}">
            ${heroHead ? `<div class="cast-hero-name">${heroHead}</div>` : ''}
            <div class="cast-hero-main">
              <div class="cast-hero-big">${esc(curSum.big)}</div>
              ${heroNeed}
            </div>
            ${showMeta ? `<div class="cast-hero-meta">${esc(curSum.small)}</div>` : ''}
          </div>
          ${panelHtml}
          ${s.winner == null ? visitHtml : ''}
        `}
        ${sportCard && s.winner != null ? sportFinishCard(game, s, shownRaw, grew) : banner}
      `;
      const bigEl = leftEl.querySelector('.cast-hero-big');
      const nowBig = bigEl ? bigEl.textContent.trim() : null;
      if (same && !arrive && lastHeroBig != null && nowBig != null) {
        animateScore(bigEl, lastHeroBig, nowBig);
      }
      lastHeroBig = nowBig;
    }

    // Bottom broadcast scoreboard bar
    const tvBar = root.querySelector('.cast-tvbar');
    if (tvBar) tvBar.innerHTML = tvTableHtml(game, s, flags, !!opts.simple, { average: opts.freeAvg !== false });

    // Right side: animated zooming SVG dartboard (or match summary on win)
    const sports = game.collection === 'world-of-sports';
    const won = !warming && s.winner != null;
    const summary = won && (!sports || opts.sportStats);
    const svgEl = root.querySelector('#cast-board');
    const sumWrap = root.querySelector('.cast-summary-wrap');
    if (svgEl) svgEl.toggleAttribute('hidden', summary);
    if (sumWrap) {
      sumWrap.toggleAttribute('hidden', !summary);
      sumWrap.innerHTML = summary ? matchSummaryHtml(match, flags) : '';
    }

    const camTagEl = root.querySelector('.cast-camtag');
    if (boardUi && !summary) {
      const fly = opts.flight !== false && fresh && !landed;
      const boardState = focus?.before ?? flash?.board ?? s;
      const comparison = opts.ghostDarts && !warming && !focus && !flash && !review && !opts.holdingDarts
        ? ghostDarts(game.id, s, prev) : [];
      boardUi.showDarts(focus && !opts.endReviewed ? withBoardCoords(focus.darts) : shown, won ? 8 : 5.5,
        fly, fresh && !landed, comparison);
      boardUi.showHighlights?.(won ? [] : game.highlights?.(boardState) ?? []);

      const target = won ? null : game.target?.(boardState) ?? null;
      const coOn = coHints && opts.checkoutHighlight !== false;
      const coTarget = !target ? game.checkoutTarget?.(s, { checkouts: coOn }) ?? null : null;
      const useCam = opts.tvCam !== false;
      let tvCam = !warming && useCam ? (sports ? sportCamera(game, boardState, suggested) : game.tvCamera?.(boardState) ?? (target ? cameraForBed(target) : null)) : null;

      if (tvPeek && (tvPeek.at !== logLen || Date.now() >= tvPeek.until || !tvCam)) {
        tvPeek = null;
        clearTimeout(tvPeekTimer);
      }
      if (fresh && !focus && !won && tvCam && (!sports || tvCam.mode !== 'full')) {
        const seenBox = lastTvCam?.viewBox ?? tvCam.viewBox;
        const bullHit = lastEv.seg === 25 && tvCam.mode !== 'bull';
        const outOfSeen = !dartInView(lastEv, seenBox);
        const leavingDart = !s.turn.length && !dartInView(lastEv, tvCam.viewBox);
        if (bullHit || outOfSeen || leavingDart) {
          const cam = (bullHit || outOfSeen) ? cameraForDart(lastEv) : (lastTvCam ?? cameraForDart(lastEv));
          tvPeek = { at: logLen, cam, until: Date.now() + TV_PEEK_MS };
          clearTimeout(tvPeekTimer);
          tvPeekTimer = setTimeout(() => { tvPeek = null; render(); }, TV_PEEK_MS);
        }
      }
      if (tvPeek && tvCam) tvCam = tvPeek.cam;
      const landing = focus?.darts.at(-1);
      if (tvCam && landing?.x != null && !dartInView(landing, tvCam.viewBox)) tvCam = cameraForDart(landing);
      lastTvCam = tvCam;

      if (camTagEl) {
        const rem = tvCam && game.left ? game.summary(s, s.current).big : 0;
        camTagEl.toggleAttribute('hidden', !tvCam);
        camTagEl.classList.toggle('finish', !!tvCam?.finishing);
        camTagEl.innerHTML = tvCam
          ? `<span class="dot"></span><b>${esc(tvCam.camTag)}</b>${tvCam.subtitle ? `<span class="muted">· ${esc(tvCam.subtitle)}</span>` : ''}${rem > 0 ? `<span class="rem">${t('{n} left', { n: rem })}</span>` : ''}`
          : '';
      }

      boardUi.showTarget(suggested ?? target ?? coTarget, {
        zoom: !!target && !tvCam && !sports,
        viewBox: tvCam?.viewBox ?? null,
        glideMs: tvPeek ? 280 : tvCam?.finishing ? 540 : 380,
      });
    } else if (camTagEl) {
      camTagEl.hidden = true;
    }

    prevState = s;
    seen.id = match.id;
    seen.len = logLen;
    seen.turn = inSlots.length;
    seen.current = curIdx;
  }

  onLangLoaded(() => { if (payload) render(); });  // the match's language, fetched when it is first asked for

  return {
    applyPayload(next) {
      if (!next || typeof next !== 'object') return;
      payload = next;
      applyThemeAndLang(next.theme, next.lang);
      globalThis.midnight?.apply(next.midnightHue, next.midnightVibrance, doc?.documentElement);
      render();
    },
    destroy() {
      clearTimers();
    },
  };
}

// Auto-boot when loaded in web/cast.html (skipped when imported directly in Node unit tests).
function boot() {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('cast-root');
  if (!root) return;
  const isCastDevice = /CrKey/i.test(navigator.userAgent || '');
  if (!isCastDevice) document.body.classList.add('cast-preview');
  const sfx = isCastDevice ? createSfx() : null;
  const receiver = createTvReceiver({ root, playAudio: isCastDevice, sfx });
  receiver.applyPayload({ active: false });

  // 1. Google Cast Receiver SDK (Chromecast / Google TV hardware)
  if (isCastDevice && window.cast?.framework?.CastReceiverContext) {
    try {
      const ctx = window.cast.framework.CastReceiverContext.getInstance();
      ctx.addCustomMessageListener(CAST_NAMESPACE, event => {
        const msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        receiver.applyPayload(msg);
      });
      const opts = new window.cast.framework.CastReceiverOptions();
      opts.disableIdleTimeout = true;
      opts.customNamespaces = { [CAST_NAMESPACE]: window.cast.framework.system.MessageType.JSON };
      ctx.start(opts);
      return;
    } catch { /* fall through to browser preview transport */ }
  }

  // 2. Same-browser second window / preview via localStorage + BroadcastChannel
  try {
    const saved = JSON.parse(localStorage.getItem('tvSnapshot') || 'null');
    if (saved) receiver.applyPayload(saved);
  } catch { /* ignore */ }
  if (typeof BroadcastChannel === 'function') {
    const ch = new BroadcastChannel(TV_CHANNEL);
    ch.addEventListener('message', e => receiver.applyPayload(e.data));
  }
  window.addEventListener('storage', e => {
    if (e.key === 'tvSnapshot' && e.newValue) {
      try { receiver.applyPayload(JSON.parse(e.newValue)); } catch { /* ignore */ }
    }
  });

  // 3. Home network second screen via local server /api/tv + /ws
  if (location.host) {
    fetch('/api/tv').then(r => (r.ok ? r.json() : null)).then(s => {
      if (s?.active) receiver.applyPayload(s);
    }).catch(() => {});
    const connectWs = () => {
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
      ws.onmessage = e => {
        try {
          const ev = JSON.parse(e.data);
          if (ev.type === 'tv' && ev.state) receiver.applyPayload(ev.state);
        } catch { /* ignore */ }
      };
      ws.onclose = () => setTimeout(connectWs, 3000);
    };
    connectWs();
  }
}

boot();
