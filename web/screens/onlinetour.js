// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Online tournaments, on the Tournament screen (#/tournament/online): the ones
// this account is in, making one, joining one by its code or QR, and one
// tournament with its bracket. The host owns all of it (server/tournaments.py):
// this asks, draws what it is told, and asks again every few seconds. Making and
// listing them are behind the Online gate; a link or code to one is not, as with
// a room's. A match is played in an online room. The tournaments kept on this
// device are tournament.js beside this file, and need none of this.

import { dateLocale, localeFor, t as tr } from '../i18n.js';
import { formatCode, normalizeCode, qrSvg } from '../online.js';
import { dropGoing } from '../pairkeep.js';
import { roundName, suggestName } from '../tournament.js';
import { animate, drawBracket, showSlot, sizeBracket } from './bracket.js';
import { cupsEnabled } from './home.js';
import { linkView } from '../gated.js';
import { gateHtml } from './onlinesafety.js';
import { invitedHtml } from './invited.js';
import { openOnline } from './online.js';
import {
  $app, account, api, cameraCount, connected, esc, fit, goStore, mark, online, pageFoot, pageHead, phone, redraw, refreshStatus,
  screen, setScreen, store
} from '../app.js';

const API = '/online-tournaments';  // (api() puts /api before it)
const POLL_MS = 4000;
const JOIN_POLL_MS = 20000;  // (looking a code up is rate limited)

// view: 'list', 'new', 'join' (a code from a link) or 'one'. data: what the host
// last said of the one shown (for 'join', of the code), list: of this account's.
// ask: the action waiting in a dialog, 'withdraw' or the organiser's 'cancel' or 'award-<slot>'.
// skew: the host's clock less this device's. moving: slots decided since the
// bracket was last drawn, to be shown moving on. note: who went through last.
export const cupView = {
  on: false, view: 'list', id: null, code: '', data: null, list: null, error: '', busy: false, ask: null, form: null,
  skew: 0, copied: false, moving: [], note: '',
};
let timer = null;

// What the host says when it refuses, in the player's language.
const said = message => ({
  'No such tournament.': tr('No such tournament.'),
  'No tournament has that code.': tr('No tournament has that code.'),
  'This tournament has already started.': tr('This tournament has already started.'),
  'This tournament is full.': tr('This tournament is full.'),
  'The organiser has taken you out of this tournament.': tr('The organiser has taken you out of this tournament.'),
  'You have too many tournaments open.': tr('You have too many tournaments open.'),
  'The start time has to be in the future.': tr('The start time has to be in the future.'),
  "Check-in isn't open.": tr("Check-in isn't open."),
  'Two or more players are needed to start.': tr('Two or more players are needed to start.'),
  "That match can't be awarded.": tr("That match can't be awarded."),
  "That match isn't yours to play now.": tr("That match isn't yours to play now."),
  'You have no match left to play in this tournament.': tr('You have no match left to play in this tournament.'),
  'Finish your match or leave it first.': tr('Finish your match or leave it first.'),
  'You are already in another active room.': tr('You are already in another active room.'),
  'Your opponent is in another match.': tr('Your opponent is in another match.'),
  'Only invited players can make rooms for now. You can still join one with its code.': tr('Only invited players can make rooms for now. You can still join one with its code.'),
  'Too many tries. Wait a minute.': tr('Too many tries. Wait a minute.'),
}[message] ?? message);

const signedIn = () => !!(account.hosted && account.account);
const who = () => `${account.pending ?? ''}:${signedIn()}`;  // (a link can be opened before the site has said who is signed in)
const hostNow = () => Date.now() + cupView.skew;
export { linkView };

// ---------- times, in the reader's own zone and clock ----------
const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
function dayOf(ts) {
  const d = new Date(ts), now = new Date(hostNow()), days = Math.round((dayStart(d) - dayStart(now)) / 86400000);
  if (days === 0) return tr('Today');
  if (days === 1) return tr('Tomorrow');
  return d.toLocaleDateString(dateLocale(), {
    weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}
const clockOf = (ts, zone = false) => new Date(ts).toLocaleTimeString(dateLocale(), {
  hour: '2-digit', minute: '2-digit', ...(zone && { timeZoneName: 'short' }),
});
const when = (ts, zone = false) => `${dayOf(ts)}, ${clockOf(ts, zone)}`;
const zoneName = ts => new Intl.DateTimeFormat(dateLocale(), { timeZoneName: 'short' })
  .formatToParts(new Date(ts)).find(p => p.type === 'timeZoneName')?.value ?? '';
// "in 2 days", "in 5 hours", and under an hour "in 8:57".
function until(ms) {
  if (ms >= 3600000) {
    const rel = new Intl.RelativeTimeFormat(localeFor(), { numeric: 'always' }), hours = ms / 3600000;
    return hours >= 24 ? rel.format(Math.round(hours / 24), 'day') : rel.format(Math.round(hours), 'hour');
  }
  const s = Math.max(0, Math.round(ms / 1000));
  return tr('in {time}', { time: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` });
}
const countdown = ts => `<b class="cup-countdown nb" aria-hidden="true">${esc(until(ts - hostNow()))}</b>`;
const inviteUrl = code => `${location.origin}${location.pathname}${location.search}#/tournament/join/${code}`;

// ---------- asking the host ----------
// The way in: from the screen's button, an address, or a scanned code.
export function openCups({ view = 'list', id = null, code = '' } = {}) {
  Object.assign(cupView, { on: true, view, id, code, data: null, error: '', ask: null, copied: false, moving: [], note: '' });
  renderCups();
  load();
}

// Asks the host for what is on screen. Drawn again only if it says something new,
// so that a phone stays where it was scrolled to.
async function load() {
  const { view, id, code } = cupView;
  if (!signedIn() || view === 'new') return;
  const here = () => cupView.view === view && cupView.id === id && cupView.code === code;
  let got;
  try {
    got = await api(view === 'one' ? `${API}/${id}` : view === 'join' ? `${API}/code/${encodeURIComponent(code)}` : API);
  } catch (e) {
    if (!here()) return;
    if (e.status !== 404 && cupView.data) return;  // a poll that didn't get through: the next one will
    cupView.error = e.status ? said(e.message) : tr('Could not reach the server.');
    cupView.data = null;
    return redrawCups();
  }
  if (!here()) return;
  if (view === 'list') {
    const same = !cupView.error && JSON.stringify(strip(cupView.list)) === JSON.stringify(strip(got.tournaments));
    cupView.list = got.tournaments;
    cupView.error = '';
    if (!same) redrawCups();
  } else if (view === 'join') {
    if (!onScreen()) return;  // (their name is being asked for first: see signIn, landing.js)
    dropGoing(goStore);  // arrived, signed in: the code has done its work
    const t = got.tournament;
    if (t.id) { openCups({ view: 'one', id: t.id }); return mark(); }  // already in it
    show(t);
  } else show(got.tournament);
}
const strip = data => JSON.stringify(data, (k, v) => (k === 'now' ? undefined : v));
function show(t) {
  const was = cupView.data;
  const same = was && strip(was) === strip(t) && !cupView.error;
  cupView.skew = (t.now ?? hostNow()) - Date.now();
  // results that have come in while this tournament was on screen
  const before = was?.bracket?.data.slots;
  if (before && t.bracket) {
    t.bracket.data.slots.forEach((s, i) => {
      if (s.winner != null && before[i].winner == null && s.how !== 'bye') cupView.moving.push(i);
    });
  }
  cupView.data = t;
  cupView.error = '';
  if (cupView.view === 'one') autoOpen(t);
  if (!same) redrawCups();
}
const onScreen = () => screen === 'tournament' && cupView.on;
function redrawCups() { if (onScreen()) redraw(renderCups); }
// Where a scheduled one stands: what the page offers changes with it.
const phaseOf = t => (t?.status !== 'open' || !t.startsAt ? ''
  : hostNow() >= t.startsAt ? 'starting' : hostNow() >= t.checkinOpensAt ? 'checkin' : 'before');
function tick() {
  if (!onScreen()) { clearInterval(timer); timer = null; return; }
  const t = cupView.view === 'one' ? cupView.data : null;
  const starts = cupView.data?.startsAt;
  const el = starts && $app.querySelector('.cup-countdown');
  if (el) el.textContent = until(starts - hostNow());
  if (phaseOf(t) !== renderCups.phase) redrawCups();  // check-in has just opened, or the time has come
  if (renderCups.who !== who()) { redrawCups(); load(); }  // signed in (or out) since it was drawn
  if (Date.now() - tick.at >= (cupView.view === 'join' ? JOIN_POLL_MS : POLL_MS)) { tick.at = Date.now(); load(); }
}
tick.at = 0;

// A scheduled tournament takes its players to their match's room as it is made.
// Once for each room: come back from it and this screen stays.
function autoOpen(t) {
  const room = t.startsAt && t.matches.find(m => m.mine)?.room;
  if (!room?.id || room.status !== 'lobby' || !onScreen() || store.get('cupOpened', '') === room.id) return;
  store.set('cupOpened', room.id);
  openRoom(room.id);
}
async function openRoom(roomId) {
  try {
    const room = await online.loadRoom(roomId);
    const seat = room?.seats?.find(s => s.controllerAccountId === account.account?.id);
    const mode = connected && cameraCount > 0 ? 'multi-cam' : phone.scoring() ? 'phone-beta' : 'manual';
    if (seat && seat.inputMode !== mode) online.sendInputMode(mode);
  } catch { /* the Online screen says why */ }
  openOnline({ roomId });
  mark(true);
}

// ---------- "your match is ready", on whatever screen the player is (the host says so) ----------
let ready = null, readyTimer = null;
const readyKey = m => `${m.id}:${m.slot}:${m.roomId}`;
export function cupReady(msg) {
  if (store.get('cupLater', []).includes(readyKey(msg))) return;  // answered "Later"
  ready = msg;
  document.getElementById('online-incoming')?.querySelector('[data-cup]')?.closest('aside').remove();
  readyTimer ??= setInterval(showReady, 1000);
  showReady();
}
function dropReady() {
  ready = null;
  clearInterval(readyTimer);
  readyTimer = null;
  document.querySelector('#online-incoming [data-cup]')?.closest('aside').remove();
}
// Up until it is answered, on each screen with the header. In a game nothing shows: it comes after.
function showReady() {
  if (!ready || !signedIn()) return dropReady();
  // already in that room, or looking at that tournament, whose page says it
  if ((ready.roomId && online.room?.id === ready.roomId) || (onScreen() && cupView.id === ready.id)) return dropReady();
  const up = document.getElementById('online-incoming');
  if (screen === 'game' || !$app.querySelector('header.head')) { if (up?.querySelector('[data-cup]')) up.remove(); return; }
  if (up) return;  // this one, or a friend's invitation: that first
  const { id, slot } = ready;  // ("Later" leaves it under the bell, on Home and in Play: cupNews)
  const banner = document.createElement('aside');
  banner.id = 'online-incoming';
  banner.className = 'online-card';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `<b data-cup>${esc(tr('{tournament}: your match against {name} is ready.', { tournament: ready.name, name: ready.opponent }))}</b>
    <div class="row"><button class="primary" type="button">${tr('Go to your room')}</button><button type="button">${tr('Later')}</button></div>`;
  const [go, later] = banner.querySelectorAll('button');
  later.onclick = () => {
    store.set('cupLater', [...store.get('cupLater', []), readyKey(ready)].slice(-20));
    dropReady();
  };
  go.onclick = () => {
    dropReady();
    toMatch(id, slot);
  };
  document.body.append(banner);
}
function toMatch(id, slot) {
  go('one', id);
  return play(slot);
}

// ---------- the same match while it waits: under the bell, on the home card and in Play's bar ----------
// Whether what waits has changed since the last time it was asked.
export async function loadCupNews() {
  if (!cupsEnabled() || !signedIn()) return false;
  const was = JSON.stringify(cupNews());
  try { cupView.list = (await api(API)).tournaments; } catch { return false; }  // (the next event asks again)
  return JSON.stringify(cupNews()) !== was;
}
// [{id, slot, name, line, text}]: matches this player can go to now, but for the room they are in.
export function cupNews() {
  if (!cupsEnabled() || !signedIn()) return [];
  // (by its place in the draw: the room can be newer than the list)
  const at = online.room?.opts?.fixture, here = (t, m) => at?.kind === 'tournament' && at.ref === t.id && at.slot === m.slot;
  return (cupView.list ?? []).filter(t => t.status === 'running').flatMap(t => t.matches
    .filter(m => m.mine && (!m.room || m.room.status === 'lobby') && !here(t, m)).map(m => {
      const s = t.bracket.data.slots[m.slot];
      return {
        id: t.id, slot: m.slot, name: t.name, line: `${roundName(t.bracket, s.round)} · ${versus(t, s)}`,
        text: tr('{tournament}: your match against {name} is ready.', { tournament: t.name, name: nameIn(t, s.a === t.me ? s.b : s.a) }),
      };
    }));
}
export const cupNewsHtml = () => cupNews().map(n => `<li class="online-friend-row"><b class="online-wizard-summary-main">${esc(n.text)}</b>
  <div class="modal-actions"><button type="button" class="primary" data-cup="${esc(n.id)}" data-slot="${n.slot}">${tr('Go to your room')}</button></div></li>`).join('');
export const cupCardHtml = () => cupNews().slice(0, 1).map(n => `<button class="hub-cup-card" data-act="tour-cup-ready" data-id="${esc(n.id)}" data-slot="${n.slot}">
  <div class="hub-cup-meta"><span>${tr('Your match is ready')}</span><span class="hub-cup-avail">${tr('Go to your room')}</span></div>
  <b>${esc(n.name)}</b><small>${esc(n.line)}</small></button>`).join('');
export const cupBarHtml = () => cupNews().map(n =>
  `<button class="start" data-act="tour-cup-ready" data-id="${esc(n.id)}" data-slot="${n.slot}">${esc(n.text)}</button>`).join('');

// ---------- drawing ----------
const newForm = () => ({ name: suggestName(new Date()), start: 501, out: 'double', legs: 2, finalLegs: 3, shotTimer: 30, maxPlayers: 8, timed: false, at: '', playing: true });

// One live region, kept across redraws, so that a change of state is read out once.
let live = null;
function say(text) {
  if (!live) {
    live = document.createElement('p');
    live.className = 'cup-sr';
    live.setAttribute('role', 'status');
    document.body.append(live);
  }
  if (live.textContent !== text) live.textContent = text;
}

// The control the keyboard is on, to put it back after a redraw.
function focusKey() {
  const el = document.activeElement;
  if (!el?.getAttribute || !$app.contains?.(el)) return null;
  if (el.tagName === 'H1') return 'h1';
  if (!el.dataset.act) return null;
  return `[data-act="${el.dataset.act}"]` + ['slot', 'path', 'winner', 'n', 'field', 'val', 'by', 'ask', 'id']
    .map(k => (el.dataset[k] == null ? '' : `[data-${k}="${CSS.escape(el.dataset[k])}"]`)).join('');
}

export function renderCups() {
  if (!cupsEnabled() && !linkView(cupView.view)) { cupView.on = false; return false; }
  setScreen('tournament');
  timer ??= setInterval(tick, 1000);
  const t = cupView.data, one = cupView.view === 'one' && t;
  const key = `${cupView.view}:${cupView.id ?? cupView.code}`, same = renderCups.key === key;
  const was = same ? $app.querySelector('.tour-body')?.scrollTop ?? 0 : 0;
  const across = same ? $app.querySelector('.bracket')?.scrollLeft : null;
  const focused = same ? focusKey() : 'h1';
  renderCups.key = key;
  renderCups.who = who();
  renderCups.phase = phaseOf(one || null);
  const drawn = !!(one && t.bracket);  // running or over: the bracket has the screen
  $app.innerHTML = `<div class="page tourpage ${drawn ? 'wide' : ''}">
    ${pageHead('tournament')}
    ${drawn ? bracketPage(t) : plainPage(t)}
    ${pageFoot('tournament')}
  </div>${askHtml()}`;
  if (drawn) mountBracket(t);
  refreshStatus();
  fit();
  if (was) $app.querySelector('.tour-body').scrollTop = was;
  if (across != null && drawn && !cupView.moving.length) $app.querySelector('.bracket').scrollLeft = across;
  if (cupView.ask && $app.querySelector('.cupask')) $app.querySelector('.cupask [data-esc]')?.focus?.();
  else if (focused) $app.querySelector(focused)?.focus?.({ preventScroll: true });
  const state = $app.querySelector('.cup-ready > span, .cup-say');
  say(state ? [...state.childNodes].map(n => n.textContent.trim()).filter(Boolean).join(' ') : '');
  return true;
}

// The way back: to the list, or for someone without the gate (who has none) to this device's own.
const backButton = () => `<button class="ghost" data-act="${cupView.view === 'list' || !cupsEnabled() ? 'tour-cup-local' : 'tour-cup-list'}">${tr('‹ Back')}</button>`;
const errorHtml = () => (cupView.error ? `<p class="warn small" role="alert">${esc(cupView.error)}</p>` : '');

function plainPage(t) {
  let body, title = cupView.view === 'new' ? tr('New online tournament') : tr('Online tournaments');
  if (account.pending) body = `<p class="muted" role="status">${account.pending === 'asking' ? tr('Loading…') : tr('Could not reach the site. Try again.')}</p>`;
  else if (!account.hosted) body = `<p class="muted">${tr('Online tournaments run on the hosted Darts S.A.M site.')}</p>`;
  else if (!signedIn() && cupView.view === 'join') body = invitedHtml('cup', cupView.code, redrawCups, ts => when(ts, true));
  else if (!signedIn()) body = `<p class="muted">${tr('Sign in to make or join a tournament.')}</p>
    <div class="row tour-buttons"><button class="primary" data-act="guest-signin">${tr('Sign in')}</button></div>`;
  else if (gateHtml()) body = gateHtml();
  else if (cupView.view === 'new') body = formHtml(cupView.form ??= newForm());
  else if (cupView.view === 'list') body = listHtml();
  else if (!t) body = cupView.error ? '' : `<p class="muted">${tr('Loading…')}</p>`;
  else {
    title = t.name ?? title;
    body = cupView.view === 'join' ? joinHtml(t) : oneHtml(t);
  }
  const open = cupView.view === 'one' && t?.status === 'open';
  return `<div class="tour-body fill cup ${open ? 'open' : ''}"><div class="row under">${backButton()}<h1 class="sub" tabindex="-1">${esc(title)}</h1></div>
    ${errorHtml()}${body}</div>`;
}

const nameIn = (t, n) => {
  const e = t.entrants.find(e => e.id === n);
  return !e ? '?' : e.gone ? tr('Deleted player') : e.name;
};
const versus = (t, s) => `${nameIn(t, s.a)} v ${nameIn(t, s.b)}`;

// ----- the list -----
function lineOf(t) {
  if (t.status === 'running') return [t.matches.some(m => m.mine) ? tr('your match is ready') : tr('under way')];
  if (t.status !== 'open') {
    return [dayOf(t.startsAt ?? t.created), t.status === 'finished' ? tr('won by {name}', { name: nameIn(t, t.bracket?.winner) }) : tr('cancelled')];
  }
  if (!t.startsAt) return [tr('waiting to start')];
  const me = t.entrants.find(e => e.id === t.me), checking = hostNow() >= t.checkinOpensAt;
  return [when(t.startsAt), checking && me ? (me.checkedIn ? tr('you are checked in') : tr('check in now'))
    : tr('{n} of {max} players', { n: t.entrants.length, max: t.maxPlayers })];
}
function listHtml() {
  const all = cupView.list ?? [], mine = t => t.matches.some(m => m.mine);
  const groups = [
    [tr('Under way'), all.filter(t => t.status === 'running').sort((a, b) => mine(b) - mine(a))],
    [tr('Coming up'), all.filter(t => t.status === 'open').sort((a, b) => (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity))],
    [tr('Over'), all.filter(t => t.status === 'finished' || t.status === 'cancelled')],
  ].filter(([, list]) => list.length).map(([title, list]) => `<h3 class="group">${title}</h3><div class="tour-past">${list.map(t =>
    `<button class="tourline" data-act="tour-cup-open" data-id="${esc(t.id)}"><b>${esc(t.name)}</b>${lineOf(t).map(x => `<span>${esc(x)}</span>`).join('')}</button>`).join('')}</div>`).join('');
  return `<div class="opt"><span>${tr('Join by code')}</span><div class="row cup-join">
      <input type="text" id="cup-code" maxlength="7" autocomplete="off" autocapitalize="characters" value="${esc(cupView.code)}" aria-label="${esc(tr('Tournament code'))}">
      <button data-act="tour-cup-join">${tr('Join')}</button></div></div>
    ${cupView.list == null ? `<p class="muted">${tr('Loading…')}</p>` : groups || `<p class="muted">${tr('You are not in any online tournament yet.')}</p>`}
    <div class="row tour-buttons"><button class="primary" data-act="tour-cup-new">${tr('New online tournament')}</button>
      <button data-act="tour-cup-local">${tr('Tournaments on this device')}</button></div>`;
}

// ----- joining from a link or a code -----
const optsLine = o => `${o.start} · ${tr(o.out === 'straight' ? 'straight out' : 'double out')}${o.shotTimer ? ` · ${o.shotTimer}s` : ''}`;
function joinHtml(t) {
  if (t.status !== 'open') return `<p class="muted cup-say">${tr('This tournament has already started.')}</p>`;
  return `<p>${t.startsAt ? `${esc(when(t.startsAt, true))} · ${countdown(t.startsAt)}` : tr('The organiser starts it.')}</p>
    <p class="muted">${esc(optsLine(t.opts))} · ${esc(tr('{n} of {max} players', { n: t.players, max: t.maxPlayers }))}${
      t.organiser ? ` · ${esc(tr('organised by {name}', { name: t.organiser }))}` : ''}</p>
    ${t.players >= t.maxPlayers ? `<p class="cup-say">${tr('This tournament is full.')}</p>`
      : `<div class="row tour-buttons"><button class="primary" data-act="tour-cup-join" ${cupView.busy ? 'disabled' : ''}>${tr('Join')}</button></div>
    <p class="muted small">${tr('The others in it will see your nickname.')}</p>`}`;
}

// ----- the form -----
const choices = (f, key, list) => `<div class="choices">${list.map(([v, label]) =>
  `<button class="${f[key] === v ? 'on' : ''}" aria-pressed="${f[key] === v}" data-act="tour-cup-set" data-field="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;
const stepper = (label, f, key, low, high) => `<div class="choices stepper">
  <button data-act="tour-cup-step" data-field="${key}" data-by="-1" aria-label="${esc(`${label}, ${f[key]}: ${tr('Fewer')}`)}" ${f[key] <= low ? 'disabled' : ''}>−</button>
  <b>${f[key]}</b><button data-act="tour-cup-step" data-field="${key}" data-by="1" aria-label="${esc(`${label}, ${f[key]}: ${tr('More')}`)}" ${f[key] >= high ? 'disabled' : ''}>+</button></div>`;
const LIMITS = { legs: [1, 11], finalLegs: [1, 11], maxPlayers: [2, 16] };

// Why Create is off, or ''.
const whyNot = f => (!f.name.trim() ? tr('Give the tournament a name.')
  : !f.timed ? ''
    : !f.at ? tr('Choose the date and time.')
      : new Date(f.at).getTime() <= hostNow() ? tr('The start time has to be in the future.') : '');

function formHtml(f) {
  const row = (label, html) => `<div class="opt"><span>${label}</span>${html}</div>`, why = whyNot(f);
  return `${row(tr('Name'), `<input type="text" id="cup-name" maxlength="40" value="${esc(f.name)}">`)}
    ${row(tr('Start'), choices(f, 'start', [[301, '301'], [501, '501'], [701, '701']]))}
    ${row(tr('Out'), choices(f, 'out', [['double', tr('Double out')], ['straight', tr('Straight out')]]))}
    ${row(tr('Shot clock'), choices(f, 'shotTimer', [[0, tr('Off')], [20, '20s'], [30, '30s'], [45, '45s'], [60, '60s']]))}
    ${row(tr('First to how many legs'), stepper(tr('First to how many legs'), f, 'legs', ...LIMITS.legs))}
    ${row(tr('Final'), stepper(tr('Final'), f, 'finalLegs', ...LIMITS.finalLegs))}
    ${row(tr('Most players'), stepper(tr('Most players'), f, 'maxPlayers', ...LIMITS.maxPlayers))}
    ${row(tr('Starts'), choices(f, 'timed', [[false, tr('When I start it')], [true, tr('At a set time')]]))}
    ${f.timed ? `${row(tr('Date and time'), `<input type="datetime-local" id="cup-at" value="${esc(f.at)}">`)}
      <p class="muted small">${esc(tr('Your time ({zone}). Everyone else sees it in theirs.', { zone: zoneName(f.at ? new Date(f.at).getTime() : Date.now()) }))} ${
        tr('Players check in during the 15 minutes before the start. Anyone who hasn\'t is left out of the draw.')}</p>` : ''}
    ${row(tr('I\'m playing'), choices(f, 'playing', [[true, tr('Yes')], [false, tr('No')]]))}
    <p class="warn small tour-why" role="status">${esc(why)}</p>
    <div class="row tour-buttons"><button class="primary" data-act="tour-cup-create" ${cupView.busy || why ? 'disabled' : ''}>${tr('Create tournament')}</button></div>`;
}

// The one block that asks for something: your match, or check-in.
const block = (title, lines, button = '') => `<div class="cup-ready"><span><b>${esc(title)}</b>${lines.map(x => `<span class="cup-line">${x}</span>`).join('')}</span>${button}</div>`;

// ----- before the start -----
function oneHtml(t) {
  const body = t.status === 'open' ? openHtml(t)
    : `<p class="muted cup-say">${t.reason === 'too_few' ? tr('Cancelled: too few players checked in.') : tr('Cancelled by the organiser.')}</p>`;
  return `<p class="muted tour-opts">${esc(optsLine(t.opts))}</p>${body}`;
}

function openHtml(t) {
  const me = t.entrants.find(e => e.id === t.me), phase = phaseOf(t), full = t.entrants.length >= t.maxPlayers;
  const post = (path, label, cls = '') => `<button class="${cls}" data-act="tour-cup-post" data-path="${path}" ${cupView.busy ? 'disabled' : ''}>${label}</button>`;
  let top = !t.startsAt
    ? `<p class="muted cup-say">${t.organiser ? tr('Start it when everyone is in.') : tr('The organiser starts it.')}</p>`
    : `<p>${esc(when(t.startsAt, true))} · ${countdown(t.startsAt)}</p>`;
  if (phase === 'starting') top = block(tr('Starting…'), []);
  else if (phase && me?.checkedIn) top = block(tr('You are checked in'), [esc(tr('Your room opens here at {time}. Keep the app open.', { time: clockOf(t.startsAt) }))]);
  else if (phase === 'checkin' && me) {
    top = block(tr('Check in now'), [`${esc(tr('Starts {time}', { time: clockOf(t.startsAt, true) }))} · ${countdown(t.startsAt)}`],
      post('checkin', tr('Check in'), 'primary'));
  } else if (phase === 'before' && me) {
    top += `<p class="muted small">${esc(tr('Check in between {from} and {to} that day, or you are left out of the draw.', { from: clockOf(t.checkinOpensAt), to: clockOf(t.startsAt) }))}</p>`;
  }
  const checked = t.entrants.filter(e => e.checkedIn).length;
  const list = t.entrants.map(e => `<li><span>${esc(e.name)}${e.id === t.me ? ` <span class="muted small">(${tr('You')})</span>` : ''}</span>
    ${t.startsAt && e.checkedIn ? `<span class="muted small">${tr('checked in')}</span>` : ''}
    ${t.organiser && e.id !== t.me ? `<button class="tour-drop" data-act="tour-cup-remove" data-n="${e.id}" aria-label="${esc(tr('Remove {name}', { name: e.name }))}">×</button>` : ''}</li>`).join('');
  const starter = t.organiser && !t.startsAt;
  const buttons = phase === 'starting' ? '' : `
      ${starter ? `<button class="primary" data-act="tour-cup-post" data-path="start" ${t.entrants.length < 2 || cupView.busy ? 'disabled' : ''}>${tr('Start tournament')}</button>` : ''}
      ${!me ? (full ? '' : post('register', tr('Join')))
        : `${t.startsAt && phase === 'before' ? `<button data-act="tour-cup-calendar">${tr('Add to calendar')}</button>` : ''}
          ${post('unregister', tr('Leave tournament'))}`}`;
  return `${top}<div class="cup-open">
    <div class="cup-invite">
      <div class="online-qr">${qrSvg(inviteUrl(t.code), { label: tr('QR code to join this tournament') })}</div>
      <div class="online-code-big" aria-label="${esc(tr('Tournament code'))}">${esc(formatCode(t.code))}</div>
      <p class="muted small">${tr('Scan the code, or type it under Tournaments, Online.')}</p>
      <button data-act="tour-cup-share">${cupView.copied ? tr('Link copied') : tr('Share / Copy link')}</button></div>
    <div>
      <h3 class="group">${tr('Players ({n}/{max})', { n: t.entrants.length, max: t.maxPlayers })}${phase === 'checkin' ? `, ${tr('{n} checked in', { n: checked })}` : ''}</h3>
      ${list ? `<ul class="tour-picked">${list}</ul>` : `<p class="muted">${tr('No one has joined yet.')}</p>`}
      ${!me && full ? `<p>${tr('This tournament is full.')}</p>` : ''}
      ${starter && t.entrants.length < 2 ? `<p class="muted small">${tr('Two or more players are needed to start.')}</p>` : ''}
      <div class="row tour-buttons">${buttons}</div>
      ${cancelHtml(t)}
    </div></div>`;
}

const cancelHtml = t => (t.organiser && (t.status === 'open' || t.status === 'running')
  ? `<div class="row tour-buttons cup-cancel"><button class="danger ghost" data-act="tour-cup-ask" data-ask="cancel">${tr('Cancel tournament')}</button></div>` : '');

// Out of one under way: for a player with a match to come, unless they are playing it now.
const withdrawHtml = t => (t.status === 'running' && t.me != null && !t.entrants.find(e => e.id === t.me)?.withdrew
  && t.bracket.data.slots.some(s => s.winner == null && (s.a === t.me || s.b === t.me))
  && !t.matches.some(m => m.mine && (m.room?.status === 'playing' || m.room?.status === 'confirming'))
  ? `<div class="row tour-buttons cup-cancel"><button class="ghost" data-act="tour-cup-ask" data-ask="withdraw">${tr('Withdraw')}</button></div>` : '');

// ----- running and over -----
// What the player is told of their own place in it: the block for a match to play, else a line.
function standing(t) {
  if (t.status === 'cancelled') return { line: t.reason === 'too_few' ? tr('Cancelled: too few players checked in.') : tr('Cancelled by the organiser.') };
  if (t.status !== 'running' || t.me == null) return { line: cupView.note };
  if (t.entrants.find(e => e.id === t.me)?.withdrew) return { line: tr('You have withdrawn. You can follow the rest here.') };
  const { slots } = t.bracket.data, m = t.matches.find(m => m.mine);
  if (m) {
    const s = slots[m.slot], other = nameIn(t, s.a === t.me ? s.b : s.a);
    const going = m.room?.status === 'playing' || m.room?.status === 'confirming';
    const lines = [esc(`${roundName(t.bracket, s.round)} · ${versus(t, s)}`)];
    if (!going && m.replay) lines.unshift(tr('The last one ended before anyone won.'));
    if (!going && m.there) lines.push(esc(tr('{name} is in the room.', { name: other })));
    const title = going ? tr('Your match is being played') : m.replay ? tr('Play your match again') : tr('Your match is ready');
    return {
      block: block(title, lines, `<button class="primary" data-act="tour-cup-play" data-slot="${m.slot}" ${cupView.busy ? 'disabled' : ''}>${
        going ? tr('Back to your match') : tr('Go to your room')}</button>`)
        + (m.busy && !going ? `<p class="warn small" role="alert">${tr('Your opponent is in another match.')}</p>` : ''),
    };
  }
  const has = s => s.a === t.me || s.b === t.me;
  if (slots.some(s => has(s) && s.winner != null && s.winner !== t.me)) return { line: tr('You are out. You can follow the rest here.') };
  const at = slots.findLastIndex(has);
  if (at < 0) return { line: t.startsAt ? tr('You did not check in, so you are not in the draw.') : cupView.note };
  // the match that will give the other one: the one before this, on the side not yet filled
  const s = slots[at], first = r => slots.findIndex(x => x.round === r);
  const next = s.winner === t.me ? { round: s.round + 1, j: Math.floor((at - first(s.round)) / 2) } : { round: s.round, j: at - first(s.round) };
  const target = slots[first(next.round) + next.j];
  const feeder = target && next.round > 0 ? slots[first(next.round - 1) + 2 * next.j + (target.a === t.me ? 1 : 0)] : null;
  if (!feeder) return { line: cupView.note };
  const match = feeder.a != null && feeder.b != null ? versus(t, feeder) : roundName(t.bracket, feeder.round);
  const waiting = tr('Waiting for the winner of {match}', { match });
  const bye = slots.some(x => x.round === 0 && has(x) && x.how === 'bye');
  return { line: bye && next.round === 1 ? `${tr('You have a bye in the first round.')} ${waiting}` : waiting };
}

function bracketPage(t) {
  const { block: own = '', line = '' } = standing(t);
  const won = t.status === 'finished';
  const list = t.organiser && t.status === 'running' ? t.matches : [];
  const rows = list.map(m => `<li class="cup-match"><span>${esc(versus(t, m))}<span class="muted small cup-line">${
    m.room?.status === 'playing' || m.room?.status === 'confirming' ? tr('playing') : m.room ? tr('in the room') : tr('not started')}</span></span>
    <button data-act="tour-cup-ask" data-ask="award-${m.slot}" aria-label="${esc(`${tr('Award')}: ${versus(t, m)}`)}">${tr('Award')}</button></li>`).join('');
  const drawn = new Set(t.bracket.data.slots.flatMap(s => [s.a, s.b]));
  const missed = t.organiser && t.startsAt ? t.entrants.filter(e => !e.checkedIn && !e.gone && !drawn.has(e.id)) : [];
  const head = won
    ? `<h1 class="tour-champ" tabindex="-1">${esc(nameIn(t, t.bracket.winner))}</h1><p class="tour-wins">${esc(tr('wins {tournament}', { tournament: t.name }))}</p>`
    : `<h1 class="sub" tabindex="-1">${esc(t.name)}</h1><p class="tour-meta"><span class="muted tour-opts">${esc(optsLine(t.opts))}</span><span class="tour-status cup-say">${esc(line)}</span></p>`;
  const foot = won ? `<div class="row tour-buttons">${backButton()}<button data-act="home">${tr('Menu')}</button></div>` : '';
  return `<div class="tour-body fill cup going"><div class="tour-main ${rows ? 'peek' : ''}">
      <div class="tour-bar"><div class="tour-head ${won ? 'won' : ''}">${won ? '' : backButton()}${head}</div><div class="tour-foot">${foot}</div></div>
      ${errorHtml()}${own}
      <div class="bracket"><svg role="group" aria-label="${esc(tr('The tournament draw'))}"></svg></div>
    </div>
    ${missed.length ? `<p class="muted small">${esc(tr('Did not check in: {names}', { names: missed.map(e => e.name).join(', ') }))}</p>` : ''}
    ${rows ? `<h3 class="group tour-pasthead">${tr('Matches to play')}</h3><ul class="tour-picked">${rows}</ul>` : ''}
    ${withdrawHtml(t)}${cancelHtml(t)}</div>`;
}

let watch = null;
// The bracket takes the screen, and what is under it is scrolled to. On an upright tablet it leaves much of that empty:
// there it is as tall as it is drawn, and the organiser's matches to play come right under it.
function fitBracket(box, svg) {
  const main = box.closest('.tour-main.peek');
  box.style.flex = '';
  if (main) main.style.flex = '';  // (measured in all the room there is)
  sizeBracket(box, svg, { fill: true });
  if (!main || innerWidth <= 600 || innerHeight <= innerWidth) return;
  const tall = svg.getBoundingClientRect().height + box.offsetHeight - box.clientHeight;
  if (tall >= box.offsetHeight) return;
  box.style.flex = `0 0 ${Math.ceil(tall)}px`;
  main.style.flex = '0 0 auto';
}
// The bracket, with any result that has just come in moving on into its place.
async function mountBracket(t) {
  watch?.disconnect();
  const box = $app.querySelector('.bracket'), svg = box?.querySelector('svg');
  if (!svg) return;
  const nameOf = id => nameIn(t, id), mine = t.matches.find(m => m.mine);
  const moving = cupView.moving, final = t.bracket.data.slots.length - 1;
  cupView.moving = [];
  const draw = hide => drawBracket(svg, t.bracket, {
    hide, next: hide.size ? null : mine?.slot ?? null, playing: mine?.room?.status === 'playing', nameOf,
  });
  draw(new Set(moving));
  fitBracket(box, svg);
  showSlot(box, svg, t.bracket, moving[0] ?? mine?.slot ?? (t.status === 'finished' ? final : null));
  watch = new ResizeObserver(() => fitBracket(box, svg));
  watch.observe(box);
  if (!moving.length) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, left = new Set(moving);
  for (const i of moving) {
    await animate(svg, t.bracket, i, { nameOf, reduced, skip: () => !svg.isConnected });
    if (!svg.isConnected) return;  // drawn again meanwhile, as it now is
    left.delete(i);
    draw(new Set(left));
    cupView.note = tr('{name} goes through.', { name: nameOf(t.bracket.data.slots[i].winner) });
    const status = $app.querySelector('.tour-status');
    if (status && !status.textContent) status.textContent = cupView.note;
    say(cupView.note);
  }
}

// ----- what is asked before it is done -----
// (the app's Escape is the dialog's data-esc button)
function askHtml() {
  const t = cupView.view === 'one' && cupView.data;
  if (!t || !cupView.ask) return '';
  const dialog = (title, lines, buttons) => `<div class="modal cupask"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="cupAskTitle">
    <h1 id="cupAskTitle">${esc(title)}</h1>${lines.map(x => `<p class="muted">${esc(x)}</p>`).join('')}
    <div class="modal-actions">${buttons}</div></div></div>`;
  if (cupView.ask === 'cancel') {
    if (t.status !== 'open' && t.status !== 'running') return '';
    return dialog(tr('Cancel {name} for everyone?', { name: t.name }), [tr('The matches already played stay in the stats.')],
      `<button class="primary" data-esc data-act="tour-cup-ask">${tr('Keep it')}</button>
      <button class="danger" data-act="tour-cup-do" data-path="cancel">${tr('Cancel tournament')}</button>`);
  }
  if (cupView.ask === 'withdraw') {
    if (!withdrawHtml(t)) return '';
    return dialog(tr('Withdraw from {name}?', { name: t.name }), [tr("Your opponent goes through. You can't come back in.")],
      `<button class="primary" data-esc data-act="tour-cup-ask">${tr('Stay in')}</button>
      <button class="danger" data-act="tour-cup-do" data-path="withdraw">${tr('Withdraw')}</button>`);
  }
  const m = t.matches.find(m => `award-${m.slot}` === cupView.ask);
  if (!m) return '';
  const playing = m.room?.status === 'playing' || m.room?.status === 'confirming';
  return dialog(tr('Who goes through?'), [tr("For a match that can't be played. It counts as a forfeit."),
    ...(playing ? [tr('They are playing now. This ends their match.')] : [])],
  `${[m.a, m.b].map(n => `<button data-act="tour-cup-do" data-path="award" data-slot="${m.slot}" data-winner="${n}">${esc(nameIn(t, n))}</button>`).join('')}
    <button class="primary" data-esc data-act="tour-cup-ask">${tr('Cancel')}</button>`);
}

// ---------- what the buttons do (tournament.js passes on "tour-cup-…") ----------
async function post(path, body) {
  if (cupView.busy) return;
  cupView.busy = true;
  cupView.ask = null;
  cupView.error = '';
  try {
    return await api(path, 'POST', body);
  } catch (e) {
    cupView.error = e.status ? said(e.message) : tr('Could not reach the server.');
  } finally {
    cupView.busy = false;
  }
}
async function act(path, body) {
  const id = cupView.id, got = await post(`${API}/${id}/${path}`, body);
  if (cupView.id !== id) return;
  if (got?.tournament === null) return cupsEnabled() ? go('list') : backToDevice();  // left it
  if (got) show(got.tournament);
  redrawCups();
}
function go(view, id = null) {
  openCups({ view, id });
  mark(true);
}
// Someone without the gate has no list to go back to: the Tournament screen's own.
function backToDevice() {
  cupView.on = false;
  $app.querySelector('[data-nav="tournament"]')?.click();
}
async function join() {
  const code = normalizeCode(cupView.code);
  if (!code) return;
  const got = await post(`${API}/join`, { code });
  if (!got) return redrawCups();
  cupView.code = '';
  openCups({ view: 'one', id: got.tournament.id });
  mark();
}
async function create() {
  const f = cupView.form;
  if (whyNot(f)) return redrawCups();
  const got = await post(API, {
    name: f.name, start: f.start, out: f.out, legs: f.legs, finalLegs: f.finalLegs, shotTimer: f.shotTimer,
    maxPlayers: f.maxPlayers, playing: f.playing, startsAt: f.timed ? new Date(f.at).getTime() : null,  // UTC
  });
  if (!got) return redrawCups();
  cupView.form = null;
  openCups({ view: 'one', id: got.tournament.id });
  mark();
}
async function play(slot) {
  const id = cupView.id, got = await post(`${API}/${id}/play`, { slot });
  if (!got) return redrawCups();
  store.set('cupOpened', got.roomId);
  return openRoom(got.roomId);
}
// Out of a match's lobby (which stays, for the other one and for coming back), to its tournament.
async function backToCup(id) {
  if (online.room?.status === 'lobby' && online.room.opts?.fixture) await online.leaveRoom()?.catch?.(() => {});
  go('one', id);
}
async function share(t) {
  const url = inviteUrl(t.code);
  const text = [tr('Join my Darts S.A.M tournament: {name} · {code}', { name: t.name, code: formatCode(t.code) }),
    ...(t.startsAt ? [when(t.startsAt, true)] : [])].join('\n');
  try {
    if (navigator.share) return await navigator.share({ text, url });
    await navigator.clipboard.writeText(`${text}\n${url}`);
    cupView.copied = true;
    redrawCups();
  } catch { /* shut without sharing, or no clipboard: the code is on screen */ }
}
// The app shut cannot call anyone, so the start goes in their calendar, with an alarm before it.
export function calendarFile(t, url, now = new Date()) {
  const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z');
  const text = s => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Darts SAM//Tournament//EN',
    'BEGIN:VEVENT', `UID:${t.id}@dartssam.co.uk`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(new Date(t.startsAt))}`,
    'DURATION:PT1H', `SUMMARY:${text(t.name)}`, `DESCRIPTION:${text(url)}`, `URL:${url}`,
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', `DESCRIPTION:${text(t.name)}`,
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
function addToCalendar(t) {
  const file = new Blob([calendarFile(t, `${location.origin}${location.pathname}#/tournament/online/${t.id}`)], { type: 'text/calendar' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = 'darts-tournament.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function cupAct(name, d) {
  switch (name) {
    case 'tour-cup-list': return go('list');
    case 'tour-cup-new': cupView.form = newForm(); return go('new');
    case 'tour-cup-open': return go('one', d.id);
    case 'tour-cup-back': return backToCup(d.id);  // from a match's room, or its finished game
    case 'tour-cup-join': return join();
    case 'tour-cup-set': {
      const v = d.val;
      cupView.form[d.field] = v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? +v : v;
      return renderCups();
    }
    case 'tour-cup-step': {
      const [low, high] = LIMITS[d.field];
      cupView.form[d.field] = Math.min(high, Math.max(low, cupView.form[d.field] + +d.by));
      return renderCups();
    }
    case 'tour-cup-create': return create();
    case 'tour-cup-post': return act(d.path);
    case 'tour-cup-remove': return act('remove', { n: +d.n });
    case 'tour-cup-ask': cupView.ask = d.ask || null; return renderCups();
    case 'tour-cup-do': return act(d.path, d.path === 'award' ? { slot: +d.slot, winner: +d.winner } : undefined);
    case 'tour-cup-share': return share(cupView.data);
    case 'tour-cup-calendar': return addToCalendar(cupView.data);
    case 'tour-cup-play': return play(+d.slot);
    case 'tour-cup-ready': return toMatch(d.id, +d.slot);
  }
}

document.addEventListener('input', e => {
  if (screen !== 'tournament' || !cupView.on) return;
  if (e.target.id === 'cup-code') cupView.code = e.target.value;
  const f = cupView.form, key = { 'cup-name': 'name', 'cup-at': 'at' }[e.target.id];
  if (!f || !key) return;
  f[key] = e.target.value;
  const button = $app.querySelector('[data-act="tour-cup-create"]'), why = $app.querySelector('.tour-why');
  if (button) button.disabled = !!whyNot(f);
  if (why) why.textContent = whyNot(f);
});
