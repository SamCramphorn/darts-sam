// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Settings → Players, darts and boards: the boards, under the players. A board belongs to
// the household, not to a player. One is on the wall, and every game started is played on
// it, so the stats can be seen board by board. Swapping boards is putting the new one up:
// from a date, the games since then move to it.

import { boards, cameraCount, data, esc, loadBoards, refreshBell } from '../app.js';
import { BOARD_MAX } from '../sync.js';
import { WEAR_DEFAULT, boardName, boardState, dayStart, mergeLocalWear, rotationAdviceText, wearRingSvg, wearSummary } from '../boards.js';
import { renderSettings } from './settings.js';
import { localeFor, t, tp } from '../i18n.js';

export const bench = {
  open: null,  // the id of the board whose card is open, or 'new' for the form of a new one
  ask: null,  // in that card: 'putup' or 'before', while it asks for a date
  error: null,  // why the last change was refused
  note: null,  // what the last change did
  justRotated: null,  // board id that was just rotated, to offer 1-tap camera re-lineup
};

const WEAR_LIMITS = [500, 1000, 1500, 2000, 3000, 5000];
const ROTATE_STEPS = [2, 4, 6, 8, 10, -2, -4, -6, -8];

const day = ts => new Date(ts).toLocaleDateString(localeFor(), { day: 'numeric', month: 'short', year: 'numeric' });
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const wallName = () => { const b = boards.find(o => o.down == null); return b ? boardName(b, boards) : ''; };

export function openBoardCard(id) {
  Object.assign(bench, { open: id ?? null, ask: null, error: null, note: null, justRotated: null });
}
export function wallBoardWear() {
  const b = boards.find(o => o.down == null && !o.retired);
  if (!b) return null;
  const server = data.boardWear?.()[b.id] ?? null;
  const local = data.pendingBoardThrows?.(b.id) ?? [];
  return { board: b, summary: wearSummary(b, mergeLocalWear(b, server, local)) };
}

export function wearBellHtml() {
  const info = wallBoardWear();
  if (!info?.summary?.due) return '';
  const advice = rotationAdviceText(info.summary.suggestion);
  return `<li class="online-friend-row"><span class="online-wizard-summary-main"><b>${t('Time to rotate your board')}</b>
    <span class="muted small">${esc(boardName(info.board, boards))}${advice ? ` · ${esc(advice)}` : ''}</span></span>
    <div class="modal-actions"><button type="button" class="primary" data-wear-open="1">${t('Board wear')}</button></div></li>`;
}

let wearSheet = null;
export function openWearNotice(from, onOpen) {
  if (wearSheet) { wearSheet.remove(); wearSheet = null; }
  const opener = from ?? null;
  const close = () => { if (!wearSheet) return; wearSheet.remove(); wearSheet = null; opener?.focus?.(); };
  const row = wearBellHtml();
  wearSheet = document.body.appendChild(document.createElement('div'));
  wearSheet.className = 'modal invitesheet';
  wearSheet.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="wearNotifTitle">
    <h1 id="wearNotifTitle">${t('Notifications')}</h1>
    ${row ? `<ul class="online-friends-list">${row}</ul>` : `<p class="muted">${t('No notifications.')}</p>`}
    <div class="modal-actions"><button type="button" data-wear-close="1">${t('Close')}</button></div></div>`;
  wearSheet.onclick = e => {
    if (e.target === wearSheet) return close();
    const btn = e.target.closest?.('button');
    if (btn?.dataset.wearOpen) { close(); return onOpen?.(); }
    if (btn?.dataset.wearClose) return close();
  };
  wearSheet.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  (wearSheet.querySelector('[data-wear-open]') ?? wearSheet.querySelector('[data-wear-close]'))?.focus();
}

function boardWearFor(b) {
  const server = data.boardWear?.()[b.id] ?? null;
  const local = data.pendingBoardThrows?.(b.id) ?? [];
  return wearSummary(b, mergeLocalWear(b, server, local));
}

function wearSection(b) {
  const summary = boardWearFor(b);
  const wall = b.down == null;
  const sug = summary.suggestion;
  const advice = rotationAdviceText(sug);
  const limitChoices = WEAR_LIMITS.includes(summary.limit) ? WEAR_LIMITS : [...WEAR_LIMITS, summary.limit].sort((a, c) => a - c);
  const justTurned = bench.justRotated === b.id;
  const statusLine = summary.rotations
    ? tp(summary.rotations, '{total} lifetime hits · turned {n} time', '{total} lifetime hits · turned {n} times', { total: summary.total, n: summary.rotations })
    : t('{total} lifetime hits · not turned yet', { total: summary.total });
  return `<div class="wear-card">
    <div class="wear-visual">${wearRingSvg(summary, { size: 152 })}</div>
    <div class="wear-info">
      <div class="wear-head">
        <b>${t('Board wear')}</b>
        ${summary.due ? `<span class="wear-badge">${t('Rotate soon')}</span>` : ''}
      </div>
      <p class="muted small">${t('Hottest wedge ({seg}): {hits} of {limit} hits since last turn.', { seg: summary.hottestSinceSeg, hits: summary.hottestSince, limit: summary.limit })}</p>
      <p class="muted small">${esc(statusLine)}${summary.lastRotated ? ` · ${t('last turned {date}', { date: day(summary.lastRotated) })}` : ''}</p>
      ${advice && wall ? `<p class="wear-advice">${esc(advice)}</p>` : ''}
      ${wall && sug ? `<div class="row wear-acts">
        <button class="${summary.due ? 'primary' : ''}" data-act="rotateboard" data-id="${esc(b.id)}" data-steps="${sug.steps}">${t('I rotated the board')}</button>
        ${justTurned ? `<button class="primary" data-act="wear-reline">${t('Line up cameras')}</button>` : ''}
      </div>` : ''}
      ${justTurned ? `<p class="muted small wear-reline-note" role="status">${cameraCount > 0
        ? t('Board turned. Move the wire ring back to 20, then tap Line up cameras.')
        : t('Board turned. Move the wire ring back to 20 so the numbers match.')}</p>` : ''}
      ${wall ? `<details class="dmore wear-more"><summary>${t('Rotation options')}</summary>
        <div class="wear-opts">
          <label class="pick"><span>${t('Remind after')}</span>
            <select class="plain" id="bwearlimit" data-act-limit="${esc(b.id)}" aria-label="${esc(t('Rotation reminder threshold'))}">
              ${limitChoices.map(v => `<option value="${v}" ${v === summary.limit ? 'selected' : ''}>${v === WEAR_DEFAULT ? t('{n} hits (default)', { n: v }) : t('{n} hits', { n: v })}</option>`).join('')}
            </select></label>
          <div class="row wear-custom">
            <select class="plain" id="bcustomsteps" aria-label="${esc(t('Custom rotation'))}">
              ${ROTATE_STEPS.map(st => `<option value="${st}">${st > 0
                ? tp(st, '{n} wedge clockwise', '{n} wedges clockwise', { n: st })
                : tp(-st, '{n} wedge anticlockwise', '{n} wedges anticlockwise', { n: -st })}</option>`).join('')}
            </select>
            <button class="ghost" data-act="rotatecustom" data-id="${esc(b.id)}">${t('Log turn')}</button>
          </div>
        </div>
      </details>` : ''}
    </div>
  </div>`;
}

function form(b) {
  const now = new Date().getFullYear(), years = Array.from({ length: 16 }, (_, i) => now - i);
  if (b?.bought && !years.includes(b.bought)) years.push(b.bought);
  return `<div class="pform boardform">
    <div class="player-row"><input type="text" id="bbrand" value="${esc(b?.brand ?? '')}" placeholder="${esc(t('Brand'))}" maxlength="${BOARD_MAX.brand}" aria-label="${esc(t('Brand'))}">
      <input type="text" id="bmodel" value="${esc(b?.model ?? '')}" placeholder="${esc(t('Model'))}" maxlength="${BOARD_MAX.model}" aria-label="${esc(t('Model'))}"></div>
    <div class="picks"><label class="pick"><select class="plain" id="bbought" aria-label="${esc(t('Year bought'))}">${[[t('Year bought'), ''], ...years.map(y => [t('Bought in {year}', { year: y }), y])].map(([lbl, v]) =>
      `<option value="${v}" ${v === (b?.bought ?? '') ? 'selected' : ''}>${lbl}</option>`).join('')}</select></label></div>
    <input type="text" id="bnotes" value="${esc(b?.notes ?? '')}" placeholder="${esc(t('Notes, e.g. turned in March'))}" maxlength="${BOARD_MAX.notes}" aria-label="${esc(t('Notes'))}">
    ${bench.error ? `<p class="warn" role="alert">${esc(bench.error)}</p>` : ''}
    <div class="row"><button class="primary" data-act="saveboard">${b ? t('Save') : t('Add')}</button>
      ${b ? '' : `<button class="ghost" data-act="closeboard">${t('Cancel')}</button>`}</div></div>`;
}
// Asking for the day a board went up, or the day it was last played on.
function askDate(b) {
  const putup = bench.ask === 'putup', was = wallName(), alreadyWall = b.down == null;
  const initDate = putup && b.up != null ? (() => {
    const d = new Date(b.up);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })() : today();
  return `<div class="pform">
    <label class="dateask"><span>${t(putup ? 'It went up on' : 'Played on it until')}</span>
      <input type="date" id="bdate" value="${initDate}" max="${today()}"></label>
    <p class="muted small">${putup
      ? (alreadyWall
        ? t('Every game from that day on moves to {board}, and its stats and wear carry across.', { board: esc(boardName(b, boards)) })
        : t('Games from that day on{was} move to {board}.', { was: was ? t(' that were on {board}', { board: esc(was) }) : '', board: esc(boardName(b, boards)) }))
      : t('Every game from before that day moves to {board}, whichever board it was on.', { board: esc(boardName(b, boards)) })}</p>
    <div class="row"><button class="primary" data-act="${putup ? 'putup' : 'playedbefore'}" data-id="${esc(b.id)}">${t(putup ? 'Put it up' : 'Move those games')}</button>
      <button class="ghost" data-act="closeask">${t('Cancel')}</button></div></div>`;
}
function body(b) {
  const wall = b.down == null, fresh = b.up == null && b.down === 0;
  const otherWall = boards.some(o => o.id !== b.id && o.down == null);
  return `<div class="who-body">
    ${wearSection(b)}
    ${form(b)}
    ${bench.note ? `<p class="muted small" role="status">${esc(bench.note)}</p>` : ''}
    ${bench.ask ? askDate(b) : wall ? `<div class="row">
      ${otherWall ? `<button class="primary" data-act="putupnow" data-id="${esc(b.id)}">${t('Make this the only active board')}</button>` : ''}
      <button class="ghost" data-act="askputup">${t('Change start date')}</button></div>
      <p class="muted small">${t('This is the board on the wall: every game started is played on it.')}</p>` : `<div class="row">
      <button data-act="askputup">${t('Put on the wall')}</button>
      <button class="ghost" data-act="askbefore">${t('Played on it before a date')}</button></div>`}
    ${!bench.ask && (!wall || otherWall) ? `<div class="who-end">
      <button data-act="retireboard" data-id="${esc(b.id)}">${t('Put away')}</button></div>
      <p class="muted small">${t('Past games and stats stay with this board.')}</p>` : ''}
    ${fresh ? `<div class="who-end"><button class="ghost danger" data-act="removeboard" data-id="${esc(b.id)}">${t('Remove this board')}</button></div>` : ''}
  </div>`;
}
export function boardsPanel() {
  if (bench.open !== 'new' && !boards.some(b => b.id === bench.open && !b.retired)) Object.assign(bench, { open: null, ask: null });
  const away = boards.filter(b => b.retired);
  const order = boards.filter(b => !b.retired).sort((a, b) =>
    Number(b.down == null) - Number(a.down == null) || (b.up ?? b.down ?? 0) - (a.up ?? a.down ?? 0));
  return `<div class="editplayers boards">
    <h3 class="sethead3">${t('Boards')}</h3>
    <p class="muted small">${t('The board on the wall is the one each new game is played on, so your stats can be seen board by board.')}</p>
    ${order.map(b => {
      const open = b.id === bench.open;
      const due = b.down == null && boardWearFor(b).due;
      return `<section class="who ${open ? 'open' : ''}">
        <button class="who-head" data-act="openboard" data-id="${esc(b.id)}" aria-expanded="${open}"><span><b>${esc(boardName(b, boards))}${due ? ` <span class="wear-badge">${t('Rotate soon')}</span>` : ''}</b>
          <small>${esc(boardState(b, day))}</small></span><u>${open ? t('Done') : t('Edit')}</u></button>
        ${open ? body(b) : ''}</section>`;
    }).join('')}
    ${away.length ? `<details class="dmore"><summary>${t('Boards put away')} (${away.length})</summary>
      ${away.map(b => `<button class="who-head" data-act="restoreboard" data-id="${esc(b.id)}">
        <span><b>${esc(boardName(b, boards))}</b><small>${esc(boardState(b, day))}</small></span>
        <u>${t('Bring back')}</u></button>`).join('')}</details>` : ''}
    ${bench.open === 'new' ? form(null) : `<button class="chip ghost" data-act="newboard">${t('+ Add a board')}</button>`}
  </div>`;
}

const typed = id => document.getElementById(id)?.value ?? '';
const fields = () => ({ brand: typed('bbrand'), model: typed('bmodel'), notes: typed('bnotes'), bought: typed('bbought') ? +typed('bbought') : null });
function done(fn) {
  try {
    const note = fn();
    loadBoards();
    Object.assign(bench, { error: null, note: note ?? null });
    refreshBell?.();
    data.sync(true);
  } catch (e) {
    bench.error = e.message;
  }
  renderSettings();
}
export function boardAct(act, id, extra) {
  switch (act) {
    case 'openboard': Object.assign(bench, { open: bench.open === id ? null : id, ask: null, error: null, note: null, justRotated: null }); return renderSettings();
    case 'newboard': Object.assign(bench, { open: 'new', ask: null, error: null, note: null, justRotated: null }); renderSettings(); return document.getElementById('bbrand')?.focus();
    case 'closeboard': Object.assign(bench, { open: null, ask: null, error: null, justRotated: null }); return renderSettings();
    case 'askputup': Object.assign(bench, { ask: 'putup', note: null }); return renderSettings();
    case 'askbefore': Object.assign(bench, { ask: 'before', note: null }); return renderSettings();
    case 'closeask': bench.ask = null; return renderSettings();
    case 'saveboard': return done(() => {
      if (bench.open === 'new') {
        // Added, its card opens asking when it went up: a new board is usually a swap.
        const b = data.addBoard(fields());
        Object.assign(bench, { open: b.id, ask: 'putup' });
        return null;
      }
      data.changeBoard(bench.open, fields());
      return t('Saved.');
    });
    case 'rotateboard': return done(() => {
      const steps = Number(extra);
      data.rotateBoard(id, steps);
      bench.justRotated = id;
      return null;
    });
    case 'rotatecustom': return done(() => {
      const steps = Number(typed('bcustomsteps'));
      data.rotateBoard(id, steps);
      bench.justRotated = id;
      return null;
    });
    case 'wearlimit': return done(() => {
      const val = Number(extra);
      data.changeBoard(id, { wear_limit: val === WEAR_DEFAULT ? null : val });
      return t('Saved.');
    });
    case 'putup': return done(() => {
      const since = dayStart(typed('bdate'));
      data.putUp(id, since);
      bench.ask = null;
      return t('Up on the wall from {date}. Games since then are moved to it.', { date: day(since ?? Date.now()) });
    });
    case 'putupnow': return done(() => {
      data.putUp(id, null);
      bench.ask = null;
      return t('Now the only board on the wall.');
    });
    case 'playedbefore': return done(() => {
      const until = dayStart(typed('bdate'));
      if (until == null) throw new Error(t('pick the day it was last played on'));
      data.playedBefore(id, until);
      bench.ask = null;
      return t('Games from before {date} are moved to it.', { date: day(until) });
    });
    case 'retireboard': case 'restoreboard': return done(() => {
      data.changeBoard(id, { retired: act === 'retireboard' });
      Object.assign(bench, { open: act === 'restoreboard' ? id : null, ask: null, justRotated: null });
    });
    case 'removeboard': return done(() => { data.removeBoard(id); bench.open = null; return null; });
  }
}
