// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Settings → Players and darts: a card for each player (their name, their sets
// of darts, removing them), and the box for a new player, which the menu has too.

import {
  account, addToLineup, MAX_PLAYERS, cleanSetup, countriesFor, data, esc, flagCode, flagHtml, grams, loadPlayers, nameOf, playerPref, players, saveSetup, screen, seats, setDarts,
  setPlayerFlag, setsOf, setup, store, throwsKept
} from '../app.js';
import { DARTS_DETAILS } from '../sync.js';
import { teamSetup } from '../teams.js';
import { stillIn } from '../tournament.js';
import { easierStartEnabled, renderHome } from './home.js';
import { renderSettings } from './settings.js';
import { t } from '../i18n.js';

export const roster = {
  formError: '',  // shown under the "new player" box
  invalid: 'name',  // and which of its two fields that is about: 'name' or 'flag' (easierStart off: a country is needed)
  tournament: null,  // {added(id), draw()}: the box on the Tournament screen (set by screens/tournament.js)
  adding: false,  // home: the "new player" box is out of sight until asked for
  naming: false,  // home: a guest's own name is being changed where it stands ("you · tap to rename")
  draftName: '',  // kept if adding is refused (e.g. a name already taken, or no country picked yet)
  draftFlag: '',
  removeArmed: false,  // the id of the player whose Remove has been tapped once
  renameFailed: null,  // the id of the player whose new name was refused (formError says why)
  refused: null,  // the id of the player whose Remove was refused (formError says why)
  open: null,  // the id of the player whose card is open
  dartsForm: null,  // in that card: the id of the set being changed, 'new' for one being added, or null
  dartsError: null,  // {at: a set's id or a player's id (adding), text}
};

// The choices of each detail of a set, as the form and the card say them.
const CHOICES = {
  tungsten: [['Tungsten', ''], ...DARTS_DETAILS.tungsten.map(t => [`${t}%`, t])],
  shape: [['Barrel shape', ''], ['Straight', 'straight'], ['Torpedo', 'torpedo'], ['Bomb', 'bomb'], ['Scalloped', 'scalloped'], ['Other', 'other']],
  grip: [['Grip', ''], ['Smooth', 'smooth'], ['Light grip', 'light'], ['Medium grip', 'medium'], ['Heavy grip', 'heavy']],
  shaft: [['Shaft', ''], ['Short shaft', 'short'], ['In-between shaft', 'inbetween'], ['Medium shaft', 'medium'], ['Long shaft', 'long']],
  flight: [['Flight', ''], ['Standard flight', 'standard'], ['Slim flight', 'slim'], ['Kite flight', 'kite'], ['Pear flight', 'pear'],
    ['Small flight', 'small'], ['Other flight', 'other']],
};
const PICKED = ['tungsten', 'shape', 'grip', 'shaft', 'flight'];
const FAV_DOUBLES = [
  ['', 'Standard (PDC)'], [16, 'D16'], [20, 'D20'], [18, 'D18'], [12, 'D12'],
  [10, 'D10'], [8, 'D8'], [14, 'D14'], [6, 'D6'], [4, 'D4'], [25, 'Bull'],
];
const HANDS = [['right', 'Right-handed'], ['left', 'Left-handed']];
const choiceText = (key, v) => {
  const found = CHOICES[key].find(([, value]) => value === v)?.[0] ?? '';
  return found ? (key === 'tungsten' ? found : t(found)) : '';
};
// What a set's details say, in one short line: "Target · 95% · Straight · Medium grip".
export const detailsLine = d => d?.details
  ? [d.details.brand, ...PICKED.map(k => d.details[k] != null && choiceText(k, d.details[k]))].filter(Boolean).join(' · ') : '';

// The box: a name and Add side by side, what was wrong right under them, and the country, which nobody has to give.
// (easierStart off: the box as released before, name, country and Add in one row, the country needed.)
export function newPlayerRow() {
  const error = roster.formError && roster.renameFailed == null && roster.refused == null && !roster.naming ? roster.formError : '';
  if (!easierStartEnabled()) {
    const bad = field => (error && roster.invalid === field ? 'aria-invalid="true" aria-describedby="newplayer-error"' : '');
    return `<div class="player-row newplayer-row wide"><input type="text" id="newplayer" placeholder="${esc(t('New player name'))}" aria-label="${esc(t('New player name'))}" maxlength="16" value="${esc(roster.draftName)}" ${bad('name')}>
    <select class="plain" id="newplayer-flag" aria-label="${esc(t('Country'))}" ${bad('flag')}>
      <option value="">${t('Country…')}</option>
      ${countriesFor().map(([code, , name]) => `<option value="${code}" ${code === roster.draftFlag ? 'selected' : ''}>${esc(name)}</option>`).join('')}
    </select>
    <button data-act="addplayer">${t('Add')}</button></div>
    ${error ? `<p class="warn" id="newplayer-error" role="alert">${esc(error)}</p>` : ''}`;
  }
  return `<div class="newplayer-box"><div class="player-row newplayer-row"><input type="text" id="newplayer" placeholder="${esc(t('New player name'))}" aria-label="${esc(t('New player name'))}" maxlength="16" autocomplete="off" enterkeyhint="done" value="${esc(roster.draftName)}" ${error ? 'aria-invalid="true" aria-describedby="newplayer-error"' : ''}>
    <button data-act="addplayer">${t('Add')}</button></div>
    ${error ? `<p class="warn" id="newplayer-error" role="alert">${esc(error)}</p>` : ''}
    <details class="dmore" ${roster.draftFlag ? 'open' : ''}><summary>${t('+ Country (optional)')}</summary>
      <select class="plain" id="newplayer-flag" aria-label="${esc(t('Country'))}">
        <option value="">${t('Country…')}</option>
        ${countriesFor().map(([code, , name]) => `<option value="${code}" ${code === roster.draftFlag ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select></details></div>`;
}
// The screen the box is on, drawn again.
function redrawBox() {
  if (screen === 'settings') return renderSettings();
  if (screen === 'tournament') return roster.tournament.draw();
  renderHome();
}
// The box's answer to what can't be added: said under it, with the field it is about marked and focused, and both in sight.
function refuse(message, field = 'name') {
  roster.invalid = field;
  roster.formError = message;
  redrawBox();
  document.getElementById(field === 'flag' ? 'newplayer-flag' : 'newplayer')?.focus();
  document.getElementById('newplayer-error')?.scrollIntoView?.({ block: 'nearest' });
}
export function addPlayer() {
  const input = document.getElementById('newplayer');
  const flagEl = document.getElementById('newplayer-flag');
  roster.renameFailed = roster.refused = null;
  const name = input.value.trim();
  const flag = flagEl?.value ?? '';
  roster.draftName = name;
  roster.draftFlag = flag;
  if (!name) return refuse(t('Type a name.'));
  const same = store.get('players', []).find(p => p.name.toLowerCase() === name.replace(/\s+/g, ' ').toLowerCase());
  if (same) return refuse(t('There is already a player called {name}.', { name: same.name }));
  const easier = easierStartEnabled();
  if (!easier && !flag) return refuse(t('Pick a country.'), 'flag');
  try {
    const p = data.addPlayer(name);
    loadPlayers();
    if (flag) setPlayerFlag(p.id, flag);
    roster.formError = '';
    roster.draftName = '';
    roster.draftFlag = '';
    // Added on the menu, they are playing, and the box stays for the next name while there is room (easierStart);
    // added in the settings, they are only on the list and their card opens, ready for their darts.
    const room = () => seats().length < (teamSetup(setup) ? 4 : MAX_PLAYERS);
    if (screen === 'home' && room()) { addToLineup(p.id); saveSetup(); }
    roster.adding = easier && screen === 'home' && room();
    if (screen === 'settings') { roster.open = p.id; roster.dartsForm = null; }
    if (screen === 'tournament') roster.tournament.added(p.id);  // added there, they are in it
    data.sync();
  } catch (e) {
    return refuse(e.message);
  }
  redrawBox();
  if (roster.adding) document.getElementById('newplayer')?.focus();
}

// A guest's own player ("Guest", guestplay.js), renamed where it stands on the menu. It is still the one
// that takes the account's name if they sign in, so its new name is noted there too.
export const isGuestSelf = id => easierStartEnabled() && !!account.guest && store.get('guestPlayer', null)?.id === id;
export function nameGuest() {
  const kept = store.get('guestPlayer', null), name = document.getElementById('guestname')?.value.trim();
  try {
    if (kept && name && name !== nameOf(kept.id)) {
      if (!data.renameUnsent(kept.id, name)) data.renamePlayer(kept.id, name);
      loadPlayers();
      store.set('guestPlayer', { ...kept, name: nameOf(kept.id) });
    }
    roster.naming = false;
    roster.formError = '';
  } catch (e) { roster.formError = e.message; }
  renderHome();
}

// The settings' Players tab: a card for each player, saying who they are and what they throw.
// One card opens at a time, and everything about that player is in it: their name, their
// sets of darts (to name, weigh, put away and bring back) and removing them. A new player
// goes underneath.
export function playersPanel() {
  if (!players.some(p => p.id === roster.open)) roster.open = roster.dartsForm = null;
  const said = d => `${esc(d.name)}${d.grams != null ? ` ${grams(d.grams)}` : ''}`;
  // A set's name and weight, to fill in: a new set (d not given) or one being changed. The rest
  // of what can be said about it is folded away under "More details", open if any is given.
  const countries = countriesFor();
  const pick = (key, det) => `<label class="pick"><select class="plain" id="d${key}" aria-label="${esc(t(CHOICES[key][0][0]))}">${CHOICES[key].map(([text, v]) =>
    `<option value="${v}" ${v === (det[key] ?? '') ? 'selected' : ''}>${key === 'tungsten' && v !== '' ? text : t(text)}</option>`).join('')}</select></label>`;
  const form = (p, d, det = d?.details ?? {}) => `<div class="pform">
      <div class="player-row"><input type="text" id="dname" value="${esc(d?.name ?? '')}" placeholder="${esc(t('Name, e.g. Red tungsten'))}" maxlength="24" aria-label="${esc(t('Name of the darts'))}">
        <input type="number" inputmode="decimal" id="dgrams" value="${d?.grams ?? ''}" min="1" max="100" step="0.5" placeholder="${esc(t('Grams'))}" aria-label="${esc(t('Weight in grams'))}"></div>
      <details class="dmore" ${d?.details ? 'open' : ''}><summary>${t('More details')}</summary>
        <input type="text" id="dbrand" value="${esc(det.brand ?? '')}" placeholder="${esc(t('Brand'))}" maxlength="${DARTS_DETAILS.brand}" aria-label="${esc(t('Brand'))}">
        <div class="picks">${PICKED.map(k => pick(k, det)).join('')}</div>
        <input type="text" id="dnotes" value="${esc(det.notes ?? '')}" placeholder="${esc(t('Notes, e.g. new points in March'))}" maxlength="${DARTS_DETAILS.notes}" aria-label="${esc(t('Notes'))}">
      </details>
      ${roster.dartsError?.at === (d?.id ?? p.id) ? `<p class="warn" role="alert">${esc(roster.dartsError.text)}</p>` : ''}
      <div class="row"><button class="primary" data-act="${d ? 'savedarts' : 'adddarts'}" data-id="${d ? esc(d.id) : p.id}">${d ? t('Save') : t('Add')}</button>
        ${d ? `<button data-act="retiredarts" data-id="${esc(d.id)}" data-retired="${d.retired ? 'no' : 'yes'}">${d.retired ? t('Bring back') : t('Put away')}</button>` : ''}
        <button class="ghost" data-act="closedarts">${t('Cancel')}</button></div>
      ${d && !d.retired ? `<p class="muted small">${t('Put away darts you no longer throw: they leave the Play screen, and their stats are kept.')}</p>` : ''}</div>`;
  const body = p => {
    const sets = setsOf(p.id, true).sort((a, b) => a.retired - b.retired);
    return `<div class="who-body">
      <h3>${t('Name')}</h3>
      <div class="player-row"><input type="text" id="pname" data-rename="${p.id}" value="${esc(p.name)}" maxlength="16" aria-label="${esc(t('Name of {name}', { name: p.name }))}">
        <button data-act="rename" data-id="${p.id}">${t('Save')}</button></div>
      ${roster.formError && roster.renameFailed === p.id ? `<p class="warn" role="alert">${esc(roster.formError)}</p>` : ''}
      <h3>${t('Country flag')}</h3>
      <select class="plain" data-flag="${p.id}" aria-label="${esc(t('Country flag for {name}', { name: p.name }))}">
        <option value="">${t('None')}</option>
        ${countries.map(([code, , name]) => `<option value="${code}" ${code === flagCode(p.id) ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select>
      <h3>${t('Checkout preferences')}</h3>
      <div class="picks">
        <label class="pick"><select class="plain" data-favdouble="${p.id}" aria-label="${esc(t('Favourite double for {name}', { name: p.name }))}">
          ${FAV_DOUBLES.map(([v, lbl]) => `<option value="${v}" ${(playerPref(p.id)?.favDouble ?? '') === v ? 'selected' : ''}>${v === '' || v === 25 ? t(lbl) : lbl}</option>`).join('')}
        </select></label>
        <label class="pick"><select class="plain" data-hand="${p.id}" aria-label="${esc(t('Handedness for {name}', { name: p.name }))}">
          ${HANDS.map(([v, lbl]) => `<option value="${v}" ${(playerPref(p.id)?.hand ?? 'right') === v ? 'selected' : ''}>${t(lbl)}</option>`).join('')}
        </select></label>
      </div>
      <h3>${t('Darts')}</h3>
      ${sets.length || roster.dartsForm === 'new' ? '' : `<p class="muted small">${t('Add the darts they throw to see stats for each set.')}</p>`}
      ${sets.map(d => roster.dartsForm === d.id ? form(p, d) : `<button class="pline ${d.retired ? 'away' : ''}" data-act="editdarts" data-id="${esc(d.id)}">
        <span>${said(d)}${d.retired ? ` <small>· ${t('put away')}</small>` : ''}${detailsLine(d) ? `<small class="dline">${esc(detailsLine(d))}</small>` : ''}</span><u>${t('Change')}</u></button>`).join('')}
      ${roster.dartsForm === 'new' ? form(p) : `<button class="chip ghost" data-act="newdarts">${t('+ Add darts')}</button>`}
      <div class="who-end"><button class="ghost danger" data-act="remove" data-id="${p.id}">${roster.removeArmed === p.id ? t('Tap again to remove') : t('Remove {name}', { name: esc(p.name) })}</button>
        ${roster.removeArmed === p.id ? `<p class="muted small" role="status">${t('They leave the lists. Their throws are kept, and adding the same name again brings them back.')}</p>` : ''}
        ${roster.formError && roster.refused === p.id ? `<p class="warn" role="alert">${esc(roster.formError)}</p>` : ''}</div>
    </div>`;
  };
  return `<div class="editplayers">
      ${players.map(p => {
        const open = p.id === roster.open;
        return `<section class="who ${open ? 'open' : ''}">
          <button class="who-head" data-act="openplayer" data-id="${p.id}" aria-expanded="${open}"><span><b>${flagHtml(p.id)}${esc(p.name)}</b>
            <small>${setsOf(p.id).map(said).join(' · ') || t('No darts added')}</small></span><u>${open ? t('Done') : t('Edit')}</u></button>
          ${open ? body(p) : ''}</section>`;
      }).join('')}
      ${roster.adding || !players.length ? newPlayerRow() : `<button class="chip ghost" data-act="newplayer">${t('+ Add a player')}</button>`}
    </div>`;
}
export function renamePlayer(id) {
  const name = document.querySelector(`[data-rename="${id}"]`).value.trim();
  if (!name || name === nameOf(id)) return;
  roster.refused = null;
  try {
    data.renamePlayer(id, name);
    loadPlayers();
    roster.formError = '';
    roster.renameFailed = null;
    data.sync();
  } catch (e) {
    roster.formError = e.message;
    roster.renameFailed = id;
  }
  renderSettings();
}
// Remove, tapped: once to ask, again to do it. Not for someone still in a tournament that is
// going, though (knocked out or not): the app drops a removed player from its lists, and the
// tournament could no longer be played or saved. Said under their Remove, before anything is asked.
export function removePlayer(id) {
  const cup = stillIn(data.tournaments(), id);
  if (cup) {
    roster.removeArmed = false;
    roster.renameFailed = null;
    roster.refused = id;
    roster.formError = t('{player} is still in {tournament}. Finish or abandon it first.', { player: nameOf(id), tournament: cup.name });
    return renderSettings();
  }
  if (roster.refused != null) { roster.refused = null; roster.formError = ''; }  // (refused a moment ago, and over since)
  if (roster.removeArmed !== id) { roster.removeArmed = id; return renderSettings(); }
  roster.removeArmed = false;
  data.removePlayer(id);
  throwsKept(m => m.removeAll(id));  // and the throws they kept
  loadPlayers();
  cleanSetup();
  saveSetup();
  roster.formError = '';
  renderSettings();
}
// A set of darts in the open card: added, changed, put away or brought back. Done, its form closes;
// refused (a name already taken, a weight no dart has), the form stays and says why.
const gramsIn = el => el?.value.trim() ? +el.value : null;
function dartsDone(fn, at) {
  try { fn(); setDarts(store.get('darts', [])); roster.dartsError = null; roster.dartsForm = null; data.sync(); } catch (e) { roster.dartsError = { at, text: e.message }; }
  renderSettings();
}
const typed = id => document.getElementById(id)?.value ?? '';
const dartsTyped = () => ({
  name: typed('dname').trim(), grams: gramsIn(document.getElementById('dgrams')),
  details: {
    brand: typed('dbrand'), notes: typed('dnotes'),
    ...Object.fromEntries(PICKED.map(k => [k, k === 'tungsten' && typed('dtungsten') ? +typed('dtungsten') : typed(`d${k}`)])),
  },
});
export function addDarts(player) {
  const { name, grams, details } = dartsTyped();
  if (!name) return document.getElementById('dname').focus();
  dartsDone(() => {
    const first = setsOf(player).length === 0, d = data.addDarts(player, name, grams, details);
    // Their first set: what they are throwing from now on.
    if (first) { setup.darts = { ...setup.darts, [player]: d.id }; saveSetup(); }
  }, player);
}
export const saveDarts = id => dartsDone(() => data.changeDarts(id, dartsTyped()), id);
export const changeDarts = (id, changes) => dartsDone(() => data.changeDarts(id, changes), id);
