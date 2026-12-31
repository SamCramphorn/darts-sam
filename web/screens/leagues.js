// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Online leagues (#/league), on the Tournament screen: the ones this account is in, making
// one, joining one by its code, and one league with its table, its matches and what to do
// next. The host owns all of it (server/leagues.py): this asks, draws what it is told, and
// asks again every few seconds. All of it is behind onlineFeature('onlineLeagues') (home.js),
// but for a link to one league. A match is played in an online room, whose own part (both
// boards on camera) is leagueroom.js beside this file. A player reads "match" and "to be
// played by", never "fixture".

import { dateLocale, localeFor, t as tr } from '../i18n.js';
import {
  MAX_PLAYERS, MIN_PLAYERS, isGoing, legsFor, lineState, nextThing, otherOf, roundCount, roundNow,
} from '../league.js';
import { formatCode, normalizeCode, qrSvg } from '../online.js';
import { dropGoing } from '../pairkeep.js';
import { onlineFeature } from './home.js';
import { leagueRoomAct } from './leagueroom.js';
import { gateHtml } from './onlinesafety.js';
import { openOnline } from './online.js';
import { calendarFile, cupView, linkView } from './onlinetour.js';
import { nth } from './start.js';
import {
  $app, account, api, cameraCount, connected, esc, fit, goStore, mark, online, pageFoot, pageHead, phone, redraw, refreshBell,
  refreshStatus, screen, setScreen, store,
} from '../app.js';

const API = '/leagues';  // (api() puts /api before it)
const POLL_MS = 4000;
const TIMES = 3;  // at most this many to choose from

// view: 'list', 'new', 'join' (a code from a link) or 'one'. data: what the host last said of
// the one shown, list and invites: of this account's. ask: the dialog that is open, {kind, slot,
// step, n}. times: the date boxes of a suggestion. asked: friends invited from this page.
let open = false;
export const leagueView = {
  get on() { return open && !cupView.on; },  // (the online tournaments, opened since, have the screen)
  view: 'list', id: null, code: '', data: null, list: null, invites: [], error: '', busy: false, ask: null, form: null,
  times: [], asked: new Set(), copied: '', how: false, skew: 0,
};
let timer = null;

const said = message => ({
  'No such league.': tr('No such league.'),
  'No league has that code.': tr('No league has that code.'),
  'No such invitation.': tr('No such invitation.'),
  'This league has already started.': tr('This league has already started.'),
  'This league is full.': tr('This league is full.'),
  'The organiser has taken you out of this league.': tr('The organiser has taken you out of this league.'),
  "Online leagues aren't open yet.": tr("Online leagues aren't open yet."),
  'You are in too many leagues.': tr('You are in too many leagues.'),
  'You have too many leagues open.': tr('You have too many leagues open.'),
  'This season is not over yet.': tr('This season is not over yet.'),
  'Three or more players are needed to start.': tr('Three or more players are needed to start.'),
  "That match isn't yours to play now.": tr("That match isn't yours to play now."),
  'Suggest one to three times in the future.': tr('Suggest one to three times in the future.'),
  'That time is no longer on offer.': tr('That time is no longer on offer.'),
  "That match can't be settled.": tr("That match can't be settled."),
  "That player can't be taken out.": tr("That player can't be taken out."),
  'Only the organiser can do that.': tr('Only the organiser can do that.'),
  "That number of players isn't possible.": tr("That number of players isn't possible."),
  "That length of round isn't possible.": tr("That length of round isn't possible."),
  "That time zone isn't known.": tr("That time zone isn't known."),
  "Those game options aren't possible.": tr("Those game options aren't possible."),
  'You can only invite accepted friends.': tr('You can only invite accepted friends.'),
  'Too many invitations are waiting.': tr('Too many invitations are waiting.'),
  'This league is over.': tr('This league is over.'),
  'To go yourself, leave the league.': tr('To go yourself, leave the league.'),
  "That player isn't in this match.": tr("That player isn't in this match."),
  "You can't give yourself the win.": tr("You can't give yourself the win."),
  'The season is over.': tr('The season is over.'),
  'You are already in another active room.': tr('You are already in another active room.'),
  'Your opponent is in another match.': tr('Your opponent is in another match.'),
  'Only invited players can make rooms for now. You can still join one with its code.': tr('Only invited players can make rooms for now. You can still join one with its code.'),
  'You are still playing this match.': tr('You are still playing this match.'),
  'There is already a new season of this league.': tr('There is already a new season of this league.'),
  'Too many tries. Wait a minute.': tr('Too many tries. Wait a minute.'),
}[message] ?? message);
const failed = e => (e.status ? said(e.message) : tr('Could not reach the server.'));

const signedIn = () => !!(account.hosted && account.account);
export const hostNow = () => Date.now() + leagueView.skew;

// ---------- days and times, in the reader's own zone ----------
const fmtDay = ts => new Date(ts).toLocaleDateString(dateLocale(), {
  weekday: 'short', day: 'numeric', month: 'short',
  ...(new Date(ts).getFullYear() !== new Date(hostNow()).getFullYear() && { year: 'numeric' }),
});
const clockOf = ts => new Date(ts).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
const when = ts => `${fmtDay(ts)}, ${clockOf(ts)}`;
// The day that ends at `due`, a midnight where the organiser is: elsewhere it has its time as well.
export function dueDay(due) {
  const d = new Date(due);
  return d.getHours() || d.getMinutes() ? when(due) : fmtDay(due - 1);
}
const zone = () => new Intl.DateTimeFormat(dateLocale(), { timeZoneName: 'short' })
  .formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value ?? '';
function until(ms) {
  if (ms < 60000) return '';
  const rel = new Intl.RelativeTimeFormat(localeFor(), { numeric: 'always' }), hours = ms / 3600000;
  return hours >= 24 ? rel.format(Math.round(hours / 24), 'day')
    : hours >= 1 ? rel.format(Math.round(hours), 'hour') : rel.format(Math.round(ms / 60000), 'minute');
}
const timeList = times => new Intl.ListFormat(localeFor(), { type: 'disjunction' }).format(times.map(when));

const inviteUrl = code => `${location.origin}${location.pathname}${location.search}#/league/join/${code}`;
const pageUrl = id => `${location.origin}${location.pathname}${location.search}#/league/${id}`;

// ---------- asking the host ----------
export function openLeagues({ view = 'list', id = null, code = '' } = {}) {
  cupView.on = false;
  open = true;
  Object.assign(leagueView, { view, id, code, data: null, error: '', ask: null, times: [], copied: '', asked: new Set() });
  renderLeagues();
  load();
  if (view === 'one' && signedIn()) online.loadFriends().then(() => redrawLeagues(), () => {});
}
export const closeLeagues = () => { open = false; };
// This device's own tournaments, the screen the leagues are reached from.
function toDevice() {
  closeLeagues();
  $app.querySelector('[data-nav="tournament"]')?.click();
}

// Drawn again only if the host says something new, so that a phone stays where it was scrolled to.
async function load() {
  const { view, id } = leagueView;
  if (!signedIn() || view === 'new' || view === 'join') return;
  const here = () => leagueView.view === view && leagueView.id === id;
  let got;
  try {
    got = await api(view === 'one' ? `${API}/${encodeURIComponent(id)}` : API);
  } catch (e) {
    if (!here() || (e.status !== 404 && (view === 'one' ? leagueView.data : leagueView.list))) return;  // the next one will get through
    Object.assign(leagueView, { error: failed(e), data: null });
    return redrawLeagues();
  }
  if (!here()) return;
  if (view === 'list') {
    const same = !leagueView.error && strip(leagueView.list) === strip(got.leagues) && strip(leagueView.invites) === strip(got.invites);
    leagueView.error = '';
    keepNews(got);
    if (!same) redrawLeagues();
  } else show(got.league);
}
const strip = data => JSON.stringify(data, (k, v) => (k === 'now' ? undefined : v));
function show(league) {
  const same = leagueView.data && strip(leagueView.data) === strip(league) && !leagueView.error;
  leagueView.skew = league.now - Date.now();
  leagueView.data = league;
  leagueView.error = '';
  sawArranged(league);
  if (!same) redrawLeagues();
}
const onScreen = () => screen === 'tournament' && leagueView.on;
// (somebody writing times in the dialog's boxes is not interrupted: it is drawn when they are done)
function redrawLeagues() { if (onScreen() && leagueView.ask?.step !== 'suggest') redraw(renderLeagues); }
function tick() {
  if (!onScreen()) { clearInterval(timer); timer = null; return; }
  if (renderLeagues.signed !== signedIn()) { redrawLeagues(); load(); }
  if (Date.now() - tick.at >= POLL_MS) { tick.at = Date.now(); load(); }
}
tick.at = 0;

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

// ---------- what waits for this player: under the bell, on the home card, and as it happens ----------
// The host's word on all of this account's leagues, kept from the last time it was asked.
function keepNews(got) {
  leagueView.list = got.leagues;
  leagueView.invites = got.invites;
  const now = got.leagues[0]?.now;
  if (now) leagueView.skew = now - Date.now();
  refreshBell();
}
export async function loadLeagueNews() {
  if (!onlineFeature('onlineLeagues') || !signedIn()) return;
  try { keepNews(await api(API)); } catch { /* the next event asks again */ }
}
const arrangedKey = (l, m) => `${l.id}:${m.slot}:${m.agreedAt}`;
// An arranged time is news until its league's page has been opened.
function sawArranged(league) {
  const seen = store.get('leagueSeen', []);
  const now = league.matches.filter(m => m.mine && m.agreedAt).map(m => arrangedKey(league, m)).filter(k => !seen.includes(k));
  if (now.length) { store.set('leagueSeen', [...seen, ...now].slice(-60)); }
}
// [{text, button, id, slot, act, invite}], the most pressing first.
export function leagueNews() {
  if (!onlineFeature('onlineLeagues') || !signedIn()) return [];
  const here = [], rest = [], seen = store.get('leagueSeen', []);
  for (const l of leagueView.list ?? []) {
    if (l.status !== 'running' || l.me == null) continue;
    for (const m of l.matches) {
      if (!m.mine || !m.canPlay) continue;
      const row = { id: l.id, slot: m.slot }, name = nameIn(l, otherOf(m, l.me));
      if (m.room?.status === 'lobby' && m.room.otherThere) {
        if (online.room?.id !== m.room.id) here.push({ ...row, act: 'play', text: tr('{name} is in the room for your league match.', { name }), button: tr('Go to your room') });
      } else if (m.offer && m.offer.by !== l.me) rest.push({ ...row, act: 'look', text: tr('{name} asks when you can play ({league}).', { name, league: l.name }), button: tr('Answer') });
      else if (m.agreedAt > hostNow() && !seen.includes(arrangedKey(l, m))) rest.push({ ...row, act: 'look', text: tr('{name} can play {time} ({league}).', { name, time: when(m.agreedAt), league: l.name }), button: tr('Look') });
    }
  }
  const invites = leagueView.invites.map(i => ({
    id: i.id, act: 'list', invite: true, button: tr('Look'),
    text: tr('{name} invites you to the league {league}.', { name: i.from ?? '', league: i.name }),
  }));
  return [...here, ...rest, ...invites];
}
export const leagueNewsHtml = () => leagueNews().map(n => `<li class="online-friend-row"><b class="online-wizard-summary-main">${esc(n.text)}</b>
  <div class="modal-actions"><button type="button" class="primary" data-league="${n.act}" data-id="${esc(n.id)}" data-slot="${n.slot ?? ''}">${esc(n.button)}</button>${
  n.invite ? `<button type="button" data-league="decline" data-id="${esc(n.id)}">${tr('Decline')}</button>` : ''}</div></li>`).join('');
export async function leagueNewsAct({ league: act, id, slot }) {
  if (act === 'decline') return answerInvite(id, false);
  if (act === 'list') return go('list');
  go('one', id);
  if (act === 'play') return play(+slot);
  leagueView.ask = { kind: 'match', slot: +slot };
}
// The home screen's card: a league only when it wants something today.
export function leagueCardHtml() {
  const news = leagueNews().find(n => !n.invite);
  const today = news ? null : (leagueView.list ?? []).map(l => ({ l, next: nextThing(l, hostNow()) })).find(x => onlineFeature('onlineLeagues') && x.next?.kind === 'today');
  if (!news && !today) return '';
  const league = today?.l ?? leagueView.list.find(l => l.id === news.id);
  const line = news?.text ?? tr('You play {name} today, {time}', { name: nameIn(league, otherOf(today.next.match, league.me)), time: clockOf(today.next.match.agreedAt) });
  return `<button class="hub-cup-card" data-act="league-open" data-id="${esc(league.id)}"><b>${esc(league.name)}</b><small>${esc(line)}</small></button>`;
}

// A live message (/ws): the page asks again at once; the other in the room, or a time to answer,
// is said on whatever screen the player is on. In a game nothing shows: it comes after.
let banner = null, bannerTimer = null;
export async function leagueEvent(msg) {
  if (onScreen()) load();
  if (!onlineFeature('onlineLeagues')) return;
  await loadLeagueNews();
  if (!['here', 'suggested', 'arranged'].includes(msg.event) || (onScreen() && leagueView.id === msg.leagueId)) return;
  banner = leagueNews().find(n => n.id === msg.leagueId && n.slot === msg.slot) ?? null;
  bannerTimer ??= setInterval(showBanner, 1000);
  showBanner();
}
function dropBanner() {
  banner = null;
  clearInterval(bannerTimer);
  bannerTimer = null;
  document.querySelector('#online-incoming [data-league-news]')?.closest('aside').remove();
}
function showBanner() {
  if (!banner || !signedIn() || (onScreen() && leagueView.id === banner.id)
    || !leagueNews().some(n => n.id === banner.id && n.slot === banner.slot)) return dropBanner();
  const up = document.getElementById('online-incoming');
  if (screen === 'game' || !$app.querySelector('header.head')) { if (up?.querySelector('[data-league-news]')) up.remove(); return; }
  if (up) return;
  const now = banner, box = document.createElement('aside');
  box.id = 'online-incoming';
  box.className = 'online-card';
  box.setAttribute('role', 'status');
  box.innerHTML = `<b data-league-news>${esc(now.text)}</b>
    <div class="row"><button class="primary" type="button">${esc(now.button)}</button><button type="button">${tr('Later')}</button></div>`;
  const [yes, later] = box.querySelectorAll('button');
  yes.onclick = () => { dropBanner(); leagueNewsAct({ league: now.act, id: now.id, slot: now.slot }); };
  later.onclick = dropBanner;  // (it stays under the bell)
  document.body.append(box);
}

// ---------- drawing ----------
const month = () => new Date().toLocaleDateString(localeFor(), { month: 'long' });
const newForm = () => ({ name: tr('League {month}', { month: month() }), start: 501, out: 'double', legs: 3, shotTimer: 0, maxPlayers: 8, roundDays: 14, playing: true });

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
function focusKey() {
  const el = document.activeElement;
  if (!el?.getAttribute || !$app.contains?.(el)) return null;
  if (el.tagName === 'H1') return 'h1';
  if (!el.dataset.act) return null;
  return `[data-act="${el.dataset.act}"]` + ['slot', 'n', 'field', 'val', 'by', 'id', 'time', 'ask', 'path']
    .map(k => (el.dataset[k] == null ? '' : `[data-${k}="${CSS.escape(el.dataset[k])}"]`)).join('');
}

export function renderLeagues() {
  if (!onlineFeature('onlineLeagues') && !linkView(leagueView.view)) { open = false; return false; }
  setScreen('tournament');
  timer ??= setInterval(tick, 1000);
  const { view, id, code, data: l } = leagueView;
  const key = `${view}:${id ?? code}`, same = renderLeagues.key === key;
  const was = same ? $app.querySelector('.tour-body')?.scrollTop ?? 0 : 0;
  const rounds = same && $app.querySelector('.league-rounds')?.open;
  const dialog = leagueView.ask ? JSON.stringify(leagueView.ask) : '';
  const focused = !same ? 'h1' : dialog === renderLeagues.dialog ? focusKey() : null;
  Object.assign(renderLeagues, { key, dialog, signed: signedIn() });
  $app.innerHTML = `<div class="page tourpage">
    ${pageHead('tournament')}
    ${pageHtml(l)}
    ${pageFoot('tournament')}
  </div>${dialogHtml(l)}`;
  refreshStatus();
  fit();
  if (rounds) $app.querySelector('.league-rounds').open = true;
  if (was) $app.querySelector('.tour-body').scrollTop = was;
  if (leagueView.ask) ($app.querySelector(focused || '.cupask [data-first]') ?? $app.querySelector('.cupask .modal-actions button'))?.focus?.();
  else if (focused) $app.querySelector(focused)?.focus?.({ preventScroll: true });
  const state = $app.querySelector('.cup-ready > span, .cup-say');
  say(state ? [...state.childNodes].map(n => n.textContent.trim()).filter(Boolean).join(' ') : '');
  return true;
}

const button = (act, label, { cls = '', off = false, ...data } = {}) => `<button class="${cls}" data-act="league-${act}"${
  Object.entries(data).map(([k, v]) => ` data-${k}="${esc(String(v))}"`).join('')} ${off || leagueView.busy ? 'disabled' : ''}>${label}</button>`;
const errorHtml = () => (leagueView.error ? `<p class="warn small" role="alert">${esc(leagueView.error)}</p>` : '');
const cameraRule = () => `<p>${tr('Both players need a camera on their board in every match: a live view the other can watch.')}</p>`;

function pageHtml(l) {
  const { view } = leagueView;
  let title = view === 'new' ? tr('New league') : view === 'join' ? tr('Join a league') : tr('Online leagues'), body, wide = false;
  if (!account.hosted) body = `<p class="muted">${tr('Online leagues run on the hosted Darts S.A.M site.')}</p>`;
  else if (!signedIn()) body = `<p class="muted">${tr('Sign in to make or join a league.')}</p>
    <div class="row tour-buttons"><button class="primary" data-act="guest-signin">${tr('Sign in')}</button></div>`;
  else if (gateHtml()) body = gateHtml();
  else if (view === 'new') body = formHtml(leagueView.form ??= newForm());
  else if (view === 'join') body = joinHtml();
  else if (view === 'list') body = listHtml();
  else if (!l) body = leagueView.error ? '' : `<p class="muted">${tr('Loading…')}</p>`;
  else {
    title = l.name;
    wide = true;
    body = l.status === 'open' ? openHtml(l) : l.status === 'cancelled' ? `<p class="muted cup-say">${tr('Cancelled by the organiser.')}</p>` : seasonHtml(l);
  }
  const won = view === 'one' && l?.status === 'finished' && l.winners.length;
  const back = `<button class="ghost" data-act="league-${view === 'list' || !onlineFeature('onlineLeagues') ? 'device' : 'list'}">${tr('‹ Back')}</button>`;
  return `<div class="tour-body fill cup ${wide ? 'open' : ''}"><div class="row under">${back}${
    won ? '' : `<h1 class="sub" tabindex="-1">${esc(title)}</h1>`}</div>${leagueView.ask ? '' : errorHtml()}${body}</div>`;
}

export const nameIn = (l, n) => {
  const p = l.players.find(p => p.id === n);
  return !p ? '?' : p.deleted ? tr('Deleted player') : p.name;
};
const versus = (l, m) => `${nameIn(l, m.a)} v ${nameIn(l, m.b)}`;
const optsLine = o => `${o.start} · ${o.out === 'straight' ? tr('straight out') : tr('double out')} · ${
  o.legs === 1 ? tr('one leg') : tr('first to {n} legs', { n: o.legs })}${o.shotTimer ? ` · ${o.shotTimer}s` : ''}`;
const joined = names => new Intl.ListFormat(localeFor(), { type: 'conjunction' }).format(names);

// ----- the list -----
function lineOf(l) {
  if (l.status === 'open') return [tr('{n} of {max} players', { n: l.players.length, max: l.maxPlayers })];
  if (l.status === 'cancelled') return [tr('cancelled')];
  if (l.status === 'finished') {
    return [l.winners.length ? tr('won by {name}', { name: joined(l.winners.map(n => nameIn(l, n))) }) : tr('no winner'), l.lastDay ? fmtDay(new Date(`${l.lastDay}T12:00`).getTime()) : ''];
  }
  const row = l.table.find(r => r.n === l.me), next = nextThing(l, hostNow());
  const name = next?.match ? nameIn(l, otherOf(next.match, l.me)) : '';
  const waits = { here: () => tr('{name} is in the room', { name }), going: () => tr('Your match is being played'),
    today: () => tr('You play {name} today, {time}', { name, time: clockOf(next.match.agreedAt) }),
    answer: () => tr('When can you play {name}?', { name }), overdue: () => tr('Your match against {name} is overdue', { name }) }[next?.kind]?.();
  return [row ? tr('{place} of {n}', { place: nth(row.place), n: l.table.length }) : '', waits ?? ''];
}
function listHtml() {
  const all = leagueView.list ?? [];
  const invites = leagueView.invites.map(i => `<li><span>${esc(tr('{name} invites you to the league {league}.', { name: i.from ?? '', league: i.name }))}
      <span class="muted small cup-line">${esc(optsLine(i.opts))} · ${esc(tr('{n} of {max} players', { n: i.players, max: i.maxPlayers }))}</span></span>
    <span class="row">${button('accept', tr('Join'), { cls: 'primary', id: i.id })}${button('decline', tr('Decline'), { id: i.id })}</span></li>`).join('');
  const groups = [[tr('Under way'), ['running']], [tr('Coming up'), ['open']], [tr('Over'), ['finished', 'cancelled']]]
    .map(([title, states]) => [title, all.filter(l => states.includes(l.status))]).filter(([, list]) => list.length)
    .map(([title, list]) => `<h3 class="group">${title}</h3><div class="tour-past">${list.map(l =>
      `<button class="tourline" data-act="league-open" data-id="${esc(l.id)}"><b>${esc(l.name)}</b>${lineOf(l).filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('')}</button>`).join('')}</div>`).join('');
  return `<div class="opt"><span>${tr('Join by code')}</span><div class="row cup-join">
      <input type="text" id="league-code" maxlength="7" autocomplete="off" autocapitalize="characters" value="${esc(leagueView.code)}" aria-label="${esc(tr('League code'))}">
      ${button('join', tr('Join'))}</div></div>
    ${invites ? `${cameraRule()}<ul class="tour-picked league-invites">${invites}</ul>` : ''}
    ${leagueView.list == null ? (leagueView.error ? '' : `<p class="muted">${tr('Loading…')}</p>`) : groups || (invites ? '' : `<p class="muted">${tr('You are not in any league yet.')}</p>`)}
    <div class="row tour-buttons">${button('new', tr('New league'), { cls: 'primary' })}</div>`;
}

const joinHtml = () => `<p>${esc(tr('League code: {code}', { code: formatCode(leagueView.code) }))}</p>${cameraRule()}
  <div class="row tour-buttons">${button('join', tr('Join'), { cls: 'primary' })}</div>
  <p class="muted small">${tr('The others in it will see your nickname.')}</p>`;

// ----- the form -----
const LIMITS = { legs: [1, 11], maxPlayers: [MIN_PLAYERS, MAX_PLAYERS] };
function formHtml(f) {
  const row = (label, html) => `<div class="opt"><span>${label}</span>${html}</div>`;
  const choices = (key, list) => `<div class="choices">${list.map(([v, label]) =>
    `<button class="${f[key] === v ? 'on' : ''}" aria-pressed="${f[key] === v}" data-act="league-set" data-field="${key}" data-val="${v}">${label}</button>`).join('')}</div>`;
  const stepper = (label, key) => `<div class="choices stepper"><button data-act="league-step" data-field="${key}" data-by="-1" aria-label="${esc(`${label}, ${f[key]}: ${tr('Fewer')}`)}" ${f[key] <= LIMITS[key][0] ? 'disabled' : ''}>−</button>
    <b>${f[key]}</b><button data-act="league-step" data-field="${key}" data-by="1" aria-label="${esc(`${label}, ${f[key]}: ${tr('More')}`)}" ${f[key] >= LIMITS[key][1] ? 'disabled' : ''}>+</button></div>`;
  const rounds = roundCount(f.maxPlayers), last = new Date(hostNow());
  last.setDate(last.getDate() + rounds * f.roundDays);
  return `${row(tr('Name'), `<input type="text" id="league-name" maxlength="40" value="${esc(f.name)}">`)}
    ${row(tr('Start'), choices('start', [[301, '301'], [501, '501'], [701, '701']]))}
    ${row(tr('Out'), choices('out', [['double', tr('Double out')], ['straight', tr('Straight out')]]))}
    ${row(tr('First to how many legs'), stepper(tr('First to how many legs'), 'legs'))}
    ${row(tr('Shot clock'), choices('shotTimer', [[0, tr('Off')], [20, '20s'], [30, '30s'], [45, '45s'], [60, '60s']]))}
    ${row(tr('Most players'), stepper(tr('Most players'), 'maxPlayers'))}
    ${row(tr('One round every'), choices('roundDays', [[7, tr('Week')], [14, tr('Two weeks')]]))}
    ${row(tr("I'm playing"), choices('playing', [[true, tr('Yes')], [false, tr('No')]]))}
    <p class="muted small">${esc(tr('If it starts today with {n} players: {r} rounds, the last to be played by {day}.', { n: f.maxPlayers, r: rounds, day: fmtDay(last.getTime()) }))}</p>
    ${cameraRule()}
    <p class="warn small tour-why" role="status">${f.name.trim() ? '' : tr('Give the league a name.')}</p>
    <div class="row tour-buttons">${button('create', tr('Create league'), { cls: 'primary', off: !f.name.trim() })}</div>`;
}

// ----- before the start -----
function openHtml(l) {
  const names = new Set(l.players.map(p => p.name.toLowerCase())), full = l.players.length >= l.maxPlayers;
  const friends = l.organiser && !full ? (online.friends?.accepted ?? []).filter(f => !names.has(f.nickname.toLowerCase())) : [];
  const list = l.players.map(p => `<li><span>${esc(nameIn(l, p.id))}${p.id === l.me ? ` <span class="muted small">(${tr('You')})</span>` : ''}</span>
    ${l.organiser && p.id !== l.me ? `<button class="tour-drop" data-act="league-remove" data-n="${p.id}" aria-label="${esc(tr('Remove {name}', { name: p.name }))}">×</button>` : ''}</li>`).join('');
  const invite = l.code ? `<div class="cup-invite">
      <div class="online-qr">${qrSvg(inviteUrl(l.code), { label: tr('QR code to join this league') })}</div>
      <div class="online-code-big" aria-label="${esc(tr('League code'))}">${esc(formatCode(l.code))}</div>
      <p class="muted small">${tr('Only people with the code can join. Nobody else can see the league.')}</p>
      ${button('share', leagueView.copied === 'code' ? tr('Link copied') : tr('Share / Copy link'))}
      ${friends.map(f => (leagueView.asked.has(f.accountId) ? `<span class="muted small">${esc(f.nickname)} · ${tr('Invitation sent.')}</span>`
    : button('invite', esc(tr('Invite {name}', { name: f.nickname })), { account: f.accountId }))).join('')}</div>` : '';
  const few = l.players.length < MIN_PLAYERS;
  return `<p class="muted tour-opts">${esc(optsLine(l.opts))}</p>${cameraRule()}
    <div class="${invite ? 'cup-open' : ''}">${invite}<div>
      <h3 class="group">${tr('Players ({n}/{max})', { n: l.players.length, max: l.maxPlayers })}</h3>
      ${list ? `<ul class="tour-picked">${list}</ul>` : `<p class="muted">${tr('No one has joined yet.')}</p>`}
      ${l.organiser ? (few ? `<p class="muted small">${tr('Three or more players are needed to start.')}</p>` : '') : `<p class="muted cup-say">${tr('The organiser starts the season.')}</p>`}
      <div class="row tour-buttons">${l.organiser ? button('ask', tr('Start the season'), { cls: 'primary', off: few, ask: 'start' }) : ''}
        ${l.me == null ? (full ? '' : button('post', tr('Join'), { path: 'register' })) : button('ask', tr('Leave league'), { ask: 'leave' })}</div>
      ${cancelHtml(l)}</div></div>${howHtml()}`;
}
const cancelHtml = l => (l.organiser && (l.status === 'open' || l.status === 'running')
  ? `<div class="row tour-buttons cup-cancel">${button('ask', tr('Cancel league'), { cls: 'danger ghost', ask: 'cancel' })}</div>` : '');

// ----- the season -----
function blockHtml(l) {
  const next = nextThing(l, hostNow());
  if (!next) return '';
  if (next.kind === 'done') return `<p class="tour-status cup-say">${tr('You have played all your matches.')}</p>`;
  const m = next.match, name = nameIn(l, otherOf(m, l.me)), by = tr('to be played by {day}', { day: dueDay(m.due) });
  const play = label => button('play', label, { cls: 'primary', slot: m.slot });
  const look = label => button('match', label, { cls: 'primary', slot: m.slot });
  const more = (m.offer?.times.length ?? 1) - 1, first = m.offer ? when(m.offer.times[0]) : '';
  const [title, line, act] = {
    here: () => [tr('{name} is in the room', { name }), `${tr('Round {n} of {m}', { n: m.round, m: l.rounds })}, ${by}`, play(tr('Go to your room'))],
    going: () => [tr('Your match is being played'), versus(l, m), play(tr('Back to your match'))],
    today: () => [tr('You play {name} today, {time}', { name, time: clockOf(m.agreedAt) }), until(m.agreedAt - hostNow()) || by, play(tr('Go to your room'))],
    answer: () => [tr('When can you play {name}?', { name }), more === 0 ? tr('{name} suggests {time}.', { name, time: first })
      : more === 1 ? tr('{name} suggests {time}, or one other time.', { name, time: first }) : tr('{name} suggests {time}, or {n} other times.', { name, time: first, n: more }), look(tr('Answer'))],
    overdue: () => [tr('Your match against {name} is overdue', { name }), tr('It was to be played by {day}. You can still play it.', { day: dueDay(m.due) }), look(tr('Arrange it'))],
    next: () => [tr('Your next match: {name}', { name }), by, look(tr('Arrange it'))],
    later: () => [tr('You play {name} on {time}', { name, time: when(m.agreedAt) }), by, look(tr('Look'))],
    waiting: () => [tr('Waiting for {name} to answer', { name }), by, look(tr('Look'))],
  }[next.kind]();
  return `<div class="cup-ready"><span><b>${esc(title)}</b><span class="cup-line">${esc(line)}</span></span>${act}</div>`;
}

const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
function tableHtml(l) {
  const head = (short, long) => `<th class="num" scope="col" aria-label="${esc(long)}">${short}</th>`;
  const gone = l.players.filter(p => p.gone).map(p => (p.struck
    ? tr('{name} has left. None of those matches count.', { name: nameIn(l, p.id) })
    : tr('{name} has left. The matches not played count as 3–0 wins.', { name: nameIn(l, p.id) }).replace('3–0', `${l.opts.legs}–0`)));
  return `<div class="career-table-wrap"><table class="plain career-rank"><caption class="cup-sr">${tr('Table')}</caption>
    <thead><tr><th scope="col">#</th><th scope="col">${tr('Player')}</th>${head(tr('Pl'), tr('Played'))}${head(tr('W'), tr('Won'))}${head(tr('L'), tr('Lost'))}${
  head('+/−', tr('Leg difference'))}${head(tr('Pts'), tr('Points'))}</tr></thead>
    <tbody>${l.table.map(r => `<tr class="${r.n === l.me ? 'at' : ''}"><td>${r.shared ? `${r.place}=` : r.place}</td><td class="league-name"><b>${esc(nameIn(l, r.n))}</b></td>
      <td class="num">${r.played}</td><td class="num">${r.won}</td><td class="num">${r.lost}</td><td class="num">${signed(r.diff)}</td><td class="num"><b>${r.points}</b></td></tr>`).join('')}</tbody></table></div>
    <p class="muted small">${tr('A win is 2 points. Level on points: leg difference, then legs won, then the match between them.')}</p>
    ${gone.map(x => `<p class="muted small">${esc(x)}</p>`).join('')}`;
}

const score = (m, n = null) => legsFor(m, n)?.join('–') ?? '';
function ownLine(l, m) {
  const state = lineState(m, l.me, hostNow()), name = nameIn(l, otherOf(m, l.me)), by = tr('by {day}', { day: dueDay(m.due) });
  const how = m.how === 'settled' ? tr('settled by the organiser') : m.withoutView ? tr('played without live view') : tr('Round {n} of {m}', { n: m.round, m: l.rounds });
  if (m.how) {
    const won = m.winner === l.me, points = m.winner != null && m.how !== 'void';
    return `<div class="fixture ${!points ? '' : won ? 'won' : 'lost'}"><span><b>${esc(name)}</b><small class="muted">${esc(how)}</small></span>
      <span>${points ? `<b>${won ? tr('W') : tr('L')} ${score(m, l.me)}</b>` : `<span class="muted">${tr('no points')}</span>`}</span></div>`;
  }
  const small = { answer: `${tr('Waiting for your answer')} · ${by}`, waiting: `${tr('Waiting for {name} to answer', { name })} · ${by}`,
    arranged: `${when(m.agreedAt)} · ${by}`, stopped: stoppedLine(m), held: tr('to be settled') }[state] ?? (m.overdue ? tr('It was to be played by {day}.', { day: dueDay(m.due) }) : tr('By {day}', { day: dueDay(m.due) }));
  const right = isGoing(m) ? tr('playing') : { answer: tr('Answer'), waiting: tr('Look'), arranged: tr('Arranged'), held: tr('Look') }[state] ?? tr('Arrange');
  return `<button class="fixture ${state === 'answer' ? 'next' : ''}" data-act="league-match" data-slot="${m.slot}"><span><b>${esc(name)}</b><small class="muted">${esc(small)}</small></span><span>${right}</span></button>`;
}
const stoppedLine = m => (m.stopped?.legs ? tr('stopped at {a}–{b}, to be settled', { a: m.stopped.legs[0], b: m.stopped.legs[1] }) : tr('stopped, to be settled'));
function anyLine(l, m, action = '') {
  const state = lineState(m, l.me, hostNow());
  const bold = n => (m.winner === n && m.how !== 'void' ? `<b>${esc(nameIn(l, n))}</b>` : esc(nameIn(l, n)));
  const small = { settled: tr('settled by the organiser'), stopped: stoppedLine(m), held: tr('to be settled') }[state]
    ?? (m.how === 'settled' ? tr('settled by the organiser') : m.how && m.withoutView ? tr('played without live view') : '');
  const right = { settled: score(m), played: score(m), nopoints: tr('no points'), void: tr('no points'), overdue: tr('overdue') }[state] ?? (isGoing(m) ? tr('playing') : tr('to play'));
  return `<div class="fixture"><span>${bold(m.a)} v ${bold(m.b)}${small ? `<small class="muted">${esc(small)}</small>` : ''}</span><span>${right}${action}</span></div>`;
}
const settleButton = (l, m, label) => button('settle', label, { slot: m.slot }).replace('<button', `<button aria-label="${esc(`${label}: ${versus(l, m)}`)}"`);

function howHtml() {
  const on = leagueView.how;
  return `<div class="how"><button class="link" data-act="league-how" aria-expanded="${on}">${tr('How the league works')}</button>${on ? `<div class="rules-box">
    <p>${tr('Everyone plays everyone once. A win is 2 points. Level on points, leg difference decides, then legs won, then the match between the two. Players who are still level share the place.')}</p>
    <p>${tr('Every match has a day to be played by. You can play it earlier. After that day you can still play it until the organiser settles it.')}</p>
    <p>${tr('Both boards need a camera: a live view the other player can watch. If your two networks do not let it through, you can agree to play without it, and the match is marked.')}</p>
    <p>${tr('Leave a match after Leg 1 and you lose it. Leave before that and it is played again. A camera switched off for 2 minutes is the same as leaving.')}</p>
    <p>${tr('Leave the league before you have played half your matches and none of them count. Leave later and the rest count as lost, 3–0.').replace('3–0', leagueView.data ? `${leagueView.data.opts.legs}–0` : '3–0')}</p></div>` : ''}</div>`;
}

function seasonHtml(l) {
  const over = l.status === 'finished', now = hostNow();
  const own = l.matches.filter(m => m.mine).sort((a, b) => !!a.how - !!b.how || a.due - b.due || a.slot - b.slot);
  const settle = l.organiser && !over ? l.matches.filter(m => m.toSettle && m.canSettle) : [];
  const rounds = [...new Set(l.matches.map(m => m.round))].sort((a, b) => a - b).map(r => {
    const list = l.matches.filter(m => m.round === r);
    return `<h3 class="group">${esc(tr('Round {n}, by {day}', { n: r, day: dueDay(list[0].due) }))}</h3><div class="fixture-list">${list.map(m =>
      anyLine(l, m, m.canSettle && m.how === 'settled' ? ` ${settleButton(l, m, tr('Change'))}` : '')).join('')}</div>`;
  }).join('');
  let top = '';
  if (over && l.winners.length) {
    const names = joined(l.winners.map(n => nameIn(l, n))), row = l.table.find(r => r.n === l.winners[0]);
    top = `<h1 class="tour-champ" tabindex="-1">${esc(names)}</h1><p class="tour-wins cup-say">${esc(l.winners.length > 1
      ? tr('share {league}, level on everything', { league: l.name }) : tr('wins {tournament}', { tournament: l.name }))}</p>
      <p class="muted tour-final">${esc(tr('{n} points from {m} matches', { n: row.points, m: row.played }))}</p>`;
  } else if (over) top = `<p class="cup-say">${l.reason === 'too_few' ? tr('The season ended: too few players.') : tr('The season ended without a winner.')}</p>`;
  else {
    const last = Math.max(0, ...l.matches.map(m => m.due));
    top = `<p class="muted tour-opts">${esc(`${tr('Round {n} of {m}', { n: roundNow(l, now), m: l.rounds })} · ${optsLine(l.opts)}`)}</p>${blockHtml(l)}${
      now >= last ? `<p>${esc(tr('What is not played or settled by {day} counts as no points for either, and the season ends.', { day: dueDay(l.endsAt) }))}</p>` : ''}`;
  }
  const others = l.organiser && !over ? l.players.filter(p => !p.gone && p.id !== l.me) : [];
  return `${top}<div class="league-cols"><section><h3 class="group">${over ? tr('Final table') : tr('Table')}</h3>${tableHtml(l)}</section>
    <section>${own.length ? `<h3 class="group">${tr('Your matches')}</h3><div class="fixture-list">${own.map(m => ownLine(l, m)).join('')}</div>` : ''}
      ${settle.length ? `<h3 class="group">${tr('To settle')}</h3><div class="fixture-list">${settle.map(m => anyLine(l, m, ` ${settleButton(l, m, tr('Settle'))}`)).join('')}</div>` : ''}
      <details class="league-rounds"><summary>${tr('All matches')}</summary>${rounds}</details></section></div>
    ${howHtml()}
    ${others.length ? `<details class="league-rounds league-people"><summary>${tr('Players')}</summary><ul class="tour-picked">${others.map(p =>
    `<li><span>${esc(nameIn(l, p.id))}</span><button class="tour-drop" data-act="league-ask" data-ask="remove" data-n="${p.id}" aria-label="${esc(tr('Remove {name}', { name: nameIn(l, p.id) }))}">×</button></li>`).join('')}</ul></details>` : ''}
    <div class="row tour-buttons">${over ? (l.organiser ? button('again', tr('New season'), { cls: 'primary' }) : '')
    : l.me != null ? button('ask', tr('Leave league'), { ask: 'leave' }) : ''}</div>${cancelHtml(l)}`;
}

// ---------- dialogs ----------
// (the app's Escape is the dialog's data-esc button)
function dialogHtml(l) {
  const ask = leagueView.ask;
  if (!ask || !l || leagueView.view !== 'one') return '';
  const m = ask.slot == null ? null : l.matches.find(m => m.slot === ask.slot);
  const box = (title, body, buttons) => `<div class="modal cupask"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="leagueAsk">
    <h1 id="leagueAsk">${esc(title)}</h1>${body}${errorHtml()}<div class="modal-actions">${buttons}</div></div></div>`;
  const p = text => `<p class="muted">${esc(text)}</p>`;
  const close = (label = tr('Close'), cls = '') => `<button class="${cls}" data-esc data-act="league-close">${label}</button>`;
  if (ask.kind === 'match') return m ? matchDialog(l, m, ask.step, { box, p, close }) : '';
  if (ask.kind === 'settle') {
    if (!m?.canSettle) return '';
    const full = l.opts.legs, notes = notesHtml(l, m);
    const wins = n => (n === l.me ? '' : button('do', esc(tr('{name} wins {a}–{b}', { name: nameIn(l, n), a: full, b: 0 })), { path: 'settle', slot: m.slot, winner: n }));
    return box(versus(l, m), `${p(tr('It was to be played by {day}.', { day: dueDay(m.due) }))}${notes}<h3>${tr('How does it count?')}</h3>`,
      `${wins(m.a)}${wins(m.b)}${button('do', tr('No points for either'), { path: 'settle', slot: m.slot, winner: '' })}${close(tr('Not now'), 'primary')}`);
  }
  if (ask.kind === 'start') {
    if (l.status !== 'open' || !l.preview) return '';
    return box(tr('Start the season with {n} players?', { n: l.players.length }), p(tr('{r} rounds. The first is to be played by {day}, the last by {last}. After this nobody can join.',
      { r: l.preview.rounds, day: dueDay(l.preview.firstDue), last: dueDay(l.preview.lastDue) })),
    `${button('do', tr('Start the season'), { cls: 'primary', path: 'start' })}${close(tr('Not yet'))}`);
  }
  if (ask.kind === 'cancel') {
    return box(tr('Cancel {name} for everyone?', { name: l.name }), p(tr('The matches already played stay in the stats.')),
      `${close(tr('Keep it'), 'primary')}${button('do', tr('Cancel league'), { cls: 'danger', path: 'cancel' })}`);
  }
  const who = ask.kind === 'leave' ? l.me : ask.n, name = nameIn(l, who);
  const theirs = l.matches.filter(x => (x.a === who || x.b === who) && x.how !== 'void');
  const n = theirs.filter(x => x.how === 'played' || x.how === 'forfeit' || x.held).length, few = 2 * n < theirs.length, legs = `${l.opts.legs}–0`;
  if (ask.kind === 'leave') {
    const text = l.status === 'open' ? tr('It has not started, so nothing changes for the others.') : few
      ? tr('You have played {n} of your {m} matches. That is fewer than half, so none of them will count for anybody. You cannot come back this season.', { n, m: theirs.length })
      : tr('You have played {n} of your {m} matches. The others will count as {score} wins for your opponents. You cannot come back this season.', { n, m: theirs.length, score: legs });
    return box(tr('Leave {league}?', { league: l.name }), p(text), `${close(tr('Stay'), 'primary')}${button('do', tr('Leave league'), { cls: 'danger', path: 'leave' })}`);
  }
  const text = few ? tr('{name} has played {n} of {m} matches. That is fewer than half, so none of them will count for anybody.', { name, n, m: theirs.length })
    : tr('{name} has played {n} of {m} matches. The others will count as {score} wins for the opponents.', { name, n, m: theirs.length, score: legs });
  return box(tr('Take {name} out of the league?', { name }), p(text),
    `${close(esc(tr('Keep {name}', { name })), 'primary')}${button('do', tr('Take out'), { cls: 'danger', path: 'remove', n: who })}`);
}

// What is known of a match, for its two players and the organiser, in the same words.
function notesHtml(l, m) {
  const line = x => {
    const time = when(x.at), name = x.n == null ? '' : nameIn(l, x.n);
    if (x.kind === 'arranged') {
      const missing = [m.a, m.b].filter(n => !x.there.includes(n)).map(n => nameIn(l, n));
      return `${tr('Arranged for {time}.', { time })} ${missing.length === 2 ? tr('Nobody came.') : missing.length
        ? tr('{name} was there, {other} was not.', { name: nameIn(l, x.there[0]), other: missing[0] }) : tr('Both were there.')}`;
    }
    if (x.kind === 'stopped') {
      const silent = m.stopped?.at === x.at && m.stopped.noAnswer;
      return `${x.legs ? tr('{time}: stopped at {a}–{b}.', { time, a: x.legs[0], b: x.legs[1] }) : tr('{time}: stopped.', { time })}${
        !name ? '' : ` ${silent ? tr('{name} did not answer.', { name }) : tr('{name} did not want to play on without the live view.', { name })}`}`;
    }
    return {
      no_picture: () => tr('{time}: the live view did not get through.', { time }),
      not_all_in_view: () => tr("{time}: {name} could not see all of {other}'s board.", { time, name, other: nameIn(l, x.n === m.a ? m.b : m.a) }),
      left_early: () => tr('{time}: {name} left before Leg 1 ended.', { time, name }),
      camera: () => tr("{time}: {name}'s camera stayed off.", { time, name }),
      disputed: () => tr('{time}: the two scores did not match.', { time }),
      no_score: () => tr('{time}: the score did not come from both boards.', { time }),
    }[x.kind]?.() ?? '';
  };
  const lines = (m.notes ?? []).map(line).filter(Boolean);
  return lines.length ? `<ul class="league-facts muted">${lines.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
}

function matchDialog(l, m, step, { box, p, close }) {
  const name = nameIn(l, otherOf(m, l.me)), day = dueDay(m.due), state = lineState(m, l.me, hostNow());
  const facts = tr('Round {n}, to be played by {day}.', { n: m.round, day }), yours = tr('Your time ({zone}).', { zone: zone() });
  const title = tr('You v {name}', { name }), notes = notesHtml(l, m);
  const room = (cls = '') => button('play', isGoing(m) ? tr('Back to your match') : tr('Go to your room'), { cls, slot: m.slot });
  const suggest = (label, cls = '') => button('suggest', label, { cls });
  if (!m.canPlay) return box(title, `${p(m.held ? tr('The organiser settles this match.') : facts)}${notes}`, close());
  if (step === 'suggest') {
    const boxes = leagueView.times.map((v, i) => `<input type="datetime-local" id="league-time-${i}" value="${esc(v)}" ${i ? '' : 'data-first'} aria-label="${esc(tr('Time {n}', { n: i + 1 }))}">`).join('');
    const why = timesWhy(m);
    return box(tr('When could you play {name}?', { name }), `${p(`${tr('Give {name} up to three times to choose from. The match is to be played by {day}.', { name, day })} ${yours}`)}
      ${boxes}${leagueView.times.length < TIMES ? button('moretime', tr('Add another time'), { cls: 'ghost' }) : ''}<p class="muted small league-late" role="status">${why.note}</p>`,
    `${button('send', tr('Send'), { cls: 'primary', slot: m.slot, off: why.off })}<button data-esc data-act="league-match" data-slot="${m.slot}">${tr('Back')}</button>`);
  }
  if (step === 'sent') {
    return box(tr('Sent to {name}', { name }), p(tr('{name} sees it on next opening the app. The app cannot alert anyone while it is closed, so if it is soon, tell {name} yourself as well.', { name })),
      `${button('sharetimes', leagueView.copied === 'times' ? tr('Link copied') : tr('Share / Copy link'), { cls: 'primary', slot: m.slot })}${close()}`);
  }
  if (state === 'answer') {
    return box(tr('When can you play {name}?', { name }), p(`${facts} ${yours}`),
      `${m.offer.times.map((ts, i) => button('accept-time', esc(when(ts)), { cls: i ? '' : 'primary', slot: m.slot, time: ts })).join('')}${suggest(tr('Suggest others'))}${close()}`);
  }
  if (state === 'waiting') {
    return box(title, `${p(tr('You suggested {times}. Waiting for {name} to answer.', { times: timeList(m.offer.times), name }))}${notes}`, `${room('primary')}${suggest(tr('Suggest others'))}${close()}`);
  }
  if (state === 'arranged') {
    return box(title, `${p(`${when(m.agreedAt)} (${zone()}), ${until(m.agreedAt - hostNow())}`)}${notes}`,
      `${room('primary')}${button('calendar', tr('Add to calendar'), { slot: m.slot })}${suggest(tr('Suggest others'))}${close()}`);
  }
  return box(title, `${p(`${m.overdue ? tr('It was to be played by {day}. You can still play it.', { day }) : facts} ${tr('Nothing is arranged yet.')}`)}${notes}`,
    `${suggest(tr('Suggest times'), 'primary')}${room()}${close()}`);
}
const stamps = () => leagueView.times.filter(Boolean).map(v => new Date(v).getTime());
function timesWhy(m) {
  const times = stamps(), past = times.some(ts => !(ts > hostNow()));
  return { off: !times.length || past, note: past ? tr('Suggest one to three times in the future.')
    : times.some(ts => ts > m.due) ? tr('That is after the day it is due. The organiser may settle it before then.') : '' };
}

// ---------- what the buttons do ----------
async function post(path, body) {
  if (leagueView.busy) return;
  Object.assign(leagueView, { busy: true, error: '' });
  try {
    return await api(path, 'POST', body);
  } catch (e) {
    leagueView.error = failed(e);
  } finally {
    leagueView.busy = false;
  }
}
// Something done to the league on screen. The dialog stays, with what went wrong in it, unless it is done.
async function act(path, body, after = null) {
  const id = leagueView.id, got = await post(`${API}/${id}/${path}`, body);
  if (leagueView.id !== id) return false;
  if (got) leagueView.ask = after;
  if (got?.league === null) {  // left it
    if (onlineFeature('onlineLeagues')) go('list'); else toDevice();
    return true;
  }
  if (got?.league) show(got.league);
  if (onScreen()) redraw(renderLeagues);
  return !!got;
}
function go(view, id = null) {
  openLeagues({ view, id });
  mark(true);
}
async function join() {
  const code = normalizeCode(leagueView.code);
  if (!code) return;
  const got = await post(`${API}/join`, { code });
  if (!got) return redrawLeagues();
  dropGoing(goStore);
  openLeagues({ view: 'one', id: got.league.id });
  mark();
}
async function answerInvite(id, yes) {
  const got = await post(`${API}/${id}/${yes ? 'accept' : 'decline'}`);
  leagueView.invites = leagueView.invites.filter(i => i.id !== id || !got);
  refreshBell();
  if (got && yes) return go('one', id);
  redrawLeagues();
}
async function create() {
  const f = leagueView.form;
  if (!f?.name.trim()) return;
  const got = await post(API, { ...f, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' });
  if (!got) return redrawLeagues();
  leagueView.form = null;
  openLeagues({ view: 'one', id: got.league.id });
  mark();
}
async function play(slot) {
  const got = await post(`${API}/${leagueView.id}/matches/${slot}/play`);
  if (!got) return redrawLeagues();
  leagueView.ask = null;
  return openRoom(got.roomId);
}
// From a match's room (whose lobby stays, for the other one and for coming back) or its finished game.
async function backToLeague(id) {
  if (online.room?.status === 'lobby' && online.room.opts?.fixture) await online.leaveRoom()?.catch?.(() => {});
  go('one', id);
}
async function shareText(text, url, what) {
  try {
    if (navigator.share) return await navigator.share({ text, url });
    await navigator.clipboard.writeText(`${text}\n${url}`);
    leagueView.copied = what;
    redrawLeagues();
  } catch { /* shut without sharing, or no clipboard */ }
}
function addToCalendar(l, m) {
  const t = { id: `${l.id}-${m.slot}`, startsAt: m.agreedAt, name: `${l.name}: ${versus(l, m)}` };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([calendarFile(t, pageUrl(l.id))], { type: 'text/calendar' }));
  a.download = 'darts-league.ics';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export async function leagueAct(name, d) {
  if (name.startsWith('league-room-')) return leagueRoomAct(name, d);
  const l = leagueView.data, m = l?.matches.find(m => m.slot === +d.slot);
  const ask = next => { Object.assign(leagueView, { ask: next, error: '', copied: '' }); renderLeagues(); };
  switch (name) {
    case 'league-list': return go('list');
    case 'league-device': return toDevice();
    case 'league-new': leagueView.form = newForm(); return go('new');
    case 'league-open': return go('one', d.id);
    case 'league-back': return backToLeague(d.id);
    case 'league-join': return join();
    case 'league-accept': return answerInvite(d.id, true);
    case 'league-decline': return answerInvite(d.id, false);
    case 'league-set': leagueView.form[d.field] = d.val === 'true' ? true : d.val === 'false' ? false : /^\d+$/.test(d.val) ? +d.val : d.val; return renderLeagues();
    case 'league-step': {
      const [low, high] = LIMITS[d.field];
      leagueView.form[d.field] = Math.min(high, Math.max(low, leagueView.form[d.field] + +d.by));
      return renderLeagues();
    }
    case 'league-create': return create();
    case 'league-post': return act(d.path);
    case 'league-remove': return act('remove', { n: +d.n });  // (before the start nothing hangs on it)
    case 'league-invite': {
      if (await post(`${API}/${l.id}/invite`, { accountId: d.account })) leagueView.asked.add(d.account);
      return redrawLeagues();
    }
    case 'league-how': leagueView.how = !leagueView.how; return renderLeagues();
    case 'league-ask': return ask({ kind: d.ask, ...(d.n && { n: +d.n }) });
    case 'league-close': return ask(null);
    case 'league-match': return ask({ kind: 'match', slot: +d.slot });
    case 'league-settle': return ask({ kind: 'settle', slot: +d.slot });
    case 'league-do':
      if (d.path === 'settle') return act(`matches/${d.slot}/settle`, { winner: d.winner ? +d.winner : null });
      return act(d.path, d.path === 'remove' ? { n: +d.n } : undefined);
    case 'league-suggest': leagueView.times = ['', '']; return ask({ ...leagueView.ask, step: 'suggest' });
    case 'league-moretime': leagueView.times.push(''); return renderLeagues();
    case 'league-send': return act(`matches/${d.slot}/suggest`, { times: stamps() }, { kind: 'match', slot: +d.slot, step: 'sent' });
    case 'league-accept-time': return act(`matches/${d.slot}/accept`, { time: +d.time }, { kind: 'match', slot: +d.slot });
    case 'league-play': return play(+d.slot);
    case 'league-calendar': return addToCalendar(l, m);
    case 'league-share': return shareText(tr('Join my Darts S.A.M league: {name} · {code}', { name: l.name, code: formatCode(l.code) }), inviteUrl(l.code), 'code');
    case 'league-sharetimes': return shareText(tr('Our match in {league}: I can play {times}.', { league: l.name, times: timeList(m.offer?.times ?? stamps()) }), pageUrl(l.id), 'times');
    case 'league-again': {
      const got = await post(`${API}/${l.id}/again`);
      return got ? go('one', got.league.id) : redrawLeagues();
    }
  }
}

document.addEventListener('input', e => {
  if (!onScreen()) return;
  const id = e.target.id ?? '';
  if (id === 'league-code') leagueView.code = e.target.value;
  if (id === 'league-name' && leagueView.form) {
    leagueView.form.name = e.target.value;
    const none = !e.target.value.trim(), make = $app.querySelector('[data-act="league-create"]'), why = $app.querySelector('.tour-why');
    if (make) make.disabled = none;
    if (why) why.textContent = none ? tr('Give the league a name.') : '';
  }
  const at = /^league-time-(\d)$/.exec(id)?.[1], m = leagueView.data?.matches.find(m => m.slot === leagueView.ask?.slot);
  if (at == null || !m) return;
  leagueView.times[at] = e.target.value;
  const { off, note } = timesWhy(m), send = $app.querySelector('[data-act="league-send"]'), late = $app.querySelector('.league-late');
  if (send) send.disabled = off;
  if (late) late.textContent = note;
});
