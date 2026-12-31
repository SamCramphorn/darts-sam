// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The home server's side of the online account, shared by Settings and Cameras:
// pairing by a code, the one sheet that says who is who (every player here syncs, so
// the sheet pairs the people here with the account's), and disconnecting. The hosted site pairs from the other end (cameras.js).

import { account, api, esc, screen } from '../app.js';
import { dateLocale, t } from '../i18n.js';

export const link = {
  info: null,  // GET /api/link; null: not asked yet, or no answer
  note: '',  // why the last step failed
};
export const linkHooks = { redraw: () => {} };  // app.js: draw the screen these steps are shown on again

let wanted = false;  // paired from here: show the sheet once the code is accepted
let dialog = null;  // the question on screen
let timer = null;

const site = () => esc(link.info.host.replace(/^https?:\/\//, ''));
const shown = () => screen === 'settings' || screen === 'cameras';

// What the server says now. Keeps the last answer if it gives none.
export async function refreshLink() {
  if (account.hosted) return false;
  const was = JSON.stringify(link.info);
  link.info = await api('/link', 'GET', undefined, 4000).catch(() => link.info);
  if (wanted && link.info?.paired) {
    wanted = false;
    if (!link.info.everyone && shown()) openChoice();
  }
  watchLink();
  return JSON.stringify(link.info) !== was;
}
// While a code waits to be typed on the site (or the two aren't connected yet), look
// every 2 s; once games are syncing, now and then, for the time of the last round.
export function watchLink() {
  clearTimeout(timer);
  const i = link.info;
  if (account.hosted || !i) return;
  const wait = i.code || (i.paired && !i.connected) ? 2000 : i.everyone && screen === 'settings' ? 30000 : 0;
  if (!wait) return;
  timer = setTimeout(async () => {
    if (!shown()) return;
    if (await refreshLink()) { if (shown()) linkHooks.redraw(); }
  }, wait);
}

export async function linkPair() {
  link.note = '';
  wanted = true;
  try {
    link.info = await api('/link/pair', 'POST', undefined, 20000);  // the server waits up to 12 s for the site's code
  } catch (e) {
    wanted = false;
    link.note = e.message;
  }
  watchLink();
  linkHooks.redraw();
}

// The people on both sides, as the sheet's rows: [{id, uid, name, pick}] for each person here, `pick` the
// account's uid they are the same as ('' : new on the account). Same names (any case) start paired, one to one.
// The holder's row is the account's own player. Computer players are not rows: botPairs() pairs them by level.
const norm = n => String(n ?? '').trim().toLowerCase();
export function sheetRows(data, holder) {
  const own = data.account.find(a => a.own);
  const used = new Set(own ? [own.id] : []);
  return data.home.filter(h => !h.bot && !h.archived).map(h => {
    const same = data.account.find(a => !a.bot && !a.own && !used.has(a.id) && norm(a.name) === norm(h.name));
    if (h.id === holder) return { id: h.id, uid: h.uid, name: h.name, pick: own?.id ?? '' };
    if (same) used.add(same.id);
    return { id: h.id, uid: h.uid, name: h.name, pick: same?.id ?? '' };
  });
}
// Home computer players paired with the account's of the same level, each once.
export function botPairs(data) {
  const left = data.account.filter(a => a.bot);
  const out = [];
  for (const h of data.home.filter(h => h.bot && !h.archived)) {
    const i = left.findIndex(a => a.bot === h.bot);
    if (i >= 0) out.push([h.uid, left.splice(i, 1)[0].id]);
  }
  return out;
}
// What Save sends: the holder (the id here) and the pairs [[uid here, uid there]]: the rows with a pick, then the
// bots. The holder is not a pair: the server ties them to the account's own player.
export function pairsBody(data, holder, picks) {
  const pairs = data.home.filter(h => !h.bot && !h.archived && h.id !== holder && picks[h.uid]).map(h => [h.uid, picks[h.uid]]);
  return { holder, pairs: [...pairs, ...botPairs(data)] };
}
export async function saveChoice(body) {
  link.info = await api('/link/players', 'POST', body);
  link.note = '';
  watchLink();
  linkHooks.redraw();
}
export async function unlink() {
  link.note = '';
  wanted = false;
  try { await api('/link', 'DELETE', undefined, 20000); } catch (e) { link.note = e.message; }  // it also tells the site
  await refreshLink();
  linkHooks.redraw();
}

// ---------- the two questions ----------
export function closeDialog() {
  dialog?.remove();
  dialog = null;
}
// A card over the screen (.modal). click(data-link's value): what each button does; 'close' is Escape too.
function openDialog(html, click, change) {
  closeDialog();
  dialog = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'modal linkask' }));
  dialog.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="linkTitle">${html}</div>`;
  dialog.addEventListener('click', e => {
    const what = e.target.closest?.('[data-link]')?.dataset.link;
    if (what === 'close') closeDialog();
    else if (what) click(what);
  });
  if (change) dialog.addEventListener('change', change);
}
globalThis.document?.addEventListener?.('keydown', e => {
  if (e.key !== 'Escape' || !dialog) return;
  e.preventDefault();
  closeDialog();
});

// The one sheet: what is copied where, then a row for each person here: the account holder (a radio) and
// who they are on the account. Same names start paired; any can be set to a new player on the account.
export async function openChoice() {
  const i = link.info;
  if (!i?.paired) return;
  let data;
  try {
    data = await api('/link/players');
  } catch (e) {
    link.note = e.message;
    linkHooks.redraw();
    return;
  }
  const own = data.account.find(a => a.own);
  const people = data.home.filter(h => !h.bot && !h.archived);
  const holder = people.find(h => i.holder != null && h.id === i.holder)?.id
    ?? people.find(h => own && norm(h.name) === norm(own.name))?.id ?? people[0]?.id;
  const option = (a, pick, mine) => `<option value="${esc(a.id)}" ${a.id === pick ? 'selected' : ''} ${a.own && !mine ? 'disabled' : ''}>${esc(a.name)}</option>`;
  const row = r => `<div class="linkrow"><span class="linkname">${esc(r.name)}</span>
      <label class="linkpick"><input type="radio" name="link-holder" value="${r.id}" ${r.id === holder ? 'checked' : ''}><span>${t('Account holder')}</span></label>
      <select class="plain" data-uid="${esc(r.uid)}" aria-label="${esc(t('{name} on the account', { name: r.name }))}" ${r.id === holder ? 'disabled' : ''}>
        <option value="">${t('New on the account')}</option>${data.account.filter(a => !a.bot).map(a => option(a, r.pick, r.id === holder)).join('')}</select></div>`;
  openDialog(`<h3 id="linkTitle">${t('Sync your players')}</h3>
    <p class="muted" id="link-notice">${t("Every player on this computer, with their names, games, darts, country flags and boards, is copied to your online account, and your account's players come here. If you disconnect, both copies stay.")}</p>
    <div class="linkrows" role="radiogroup" aria-labelledby="linkTitle">${sheetRows(data, holder).map(row).join('')}</div>
    <p class="warn small" id="link-error"></p>
    <div class="modal-actions"><button class="primary" data-link="save" ${holder == null ? 'disabled' : ''}>${t('Save')}</button><button data-link="close">${t('Not now')}</button></div>`,
  async () => {
    const picked = dialog.querySelector('input[name="link-holder"]:checked');
    if (!picked) return;
    const picks = Object.fromEntries([...dialog.querySelectorAll('select[data-uid]')].map(s => [s.dataset.uid, s.value]));
    try {
      await saveChoice(pairsBody(data, Number(picked.value), picks));
      closeDialog();
    } catch (e) {
      const line = dialog?.querySelector('#link-error');
      if (line) line.textContent = e.message;
    }
  },
  () => {  // another account holder: their row is fixed to the account's own player, and the last one's is free again
    const picked = dialog.querySelector('input[name="link-holder"]:checked');
    for (const sel of dialog.querySelectorAll('select[data-uid]')) {
      const mine = !!picked && sel.closest('.linkrow')?.querySelector('input')?.value === picked.value;
      if (mine && own) sel.value = own.id;
      else if (own && sel.value === own.id) sel.value = '';
      sel.disabled = mine;
      for (const o of sel.options) if (own && o.value === own.id) o.disabled = !mine;
    }
  });
  dialog.querySelector('input[name="link-holder"]:checked, input[name="link-holder"]')?.focus();
}
export function askUnlink() {
  openDialog(`<h3 id="linkTitle">${t('Disconnect from your online account?')}</h3>
    <p>${t('Both copies stay: your games and darts remain on this computer and online.')}</p>
    <div class="modal-actions"><button class="primary" data-link="close">${t('Stay connected')}</button><button class="danger" data-link="unlink">${t('Disconnect')}</button></div>`,
  () => { closeDialog(); return unlink(); });
  dialog.querySelector('[data-link="close"]')?.focus();  // the safe one
}

// ---------- what the screens draw ----------
const codeLine = i => `<a class="linkopen primary" href="${esc(i.url)}" target="_blank" rel="noopener">${t('Open {site}', { site: site() })}</a>
      <span>${t('Code: {code}', { code: `<b class="paircode">${esc(i.code.slice(0, 3))} ${esc(i.code.slice(3))}</b>` })}</span>
      <span class="dim">${t('Or type this code at {link} on another device. It works for 10 minutes.', {
        link: `<a href="${esc(i.url)}" target="_blank" rel="noopener">${site()}</a>`,
      })}</span>`;
const warn = () => link.note ? `<span class="warn">${esc(link.note)}</span>` : '';
const chooseButton = i => `<button class="${i.everyone ? '' : 'primary'}" data-act="link-choose">${t(i.everyone ? 'Change' : 'Choose who syncs')}</button>`;
const syncedWhen = i => i.last_sync ? t('Last synced {when}', { when: new Date(i.last_sync * 1000).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) }) : t('Not synced yet');
const unlinkButton = () => `<button data-act="link-unpair">${t('Disconnect')}</button>`;

// Settings' row for this section says how it stands.
export function linkStatus() {
  const i = link.info;
  if (!i) return '';
  if (!i.paired) return t('Not connected');
  return i.everyone ? t('All players') : t('Choose who syncs');
}
// Settings > Online account.
export function linkPanel() {
  const i = link.info;
  const box = body => `<div class="settings linkbox">${body}</div>`;
  if (!i) return box(`<p class="muted">${t('Loading…')}</p>`);
  if (!i.host) return box(`<p class="muted">${t('No address is set for the online site.')}</p>`);
  if (i.code) return box(codeLine(i));
  if (!i.paired) return box(`<p class="muted">${t('Connect this computer to your account at {site}: score from anywhere, and keep your games in both places.', { site: site() })}</p>
    <div class="row"><button class="primary" data-act="link-pair">${t('Connect to your account')}</button>${warn()}</div>`);
  const who = !i.everyone ? `<p><b>${t('Choose who syncs')}</b></p><p class="muted">${t('This computer is connected. Say who is who between the players here and your account, and every player will sync.')}</p>`
    : `<p><b>${t('Every player on this computer syncs with your account')}</b></p><p class="muted">${syncedWhen(i)}</p>`;
  return box(`${who}
    <p class="muted">${t(i.connected ? 'Connected to your online account' : 'Paired with your online account · not connected right now. Check this computer\'s internet connection; it reconnects by itself.')}</p>
    <div class="row">${chooseButton(i)}${unlinkButton()}${warn()}</div>`);
}
// The same steps on the Cameras screen, as one row under the cameras.
export function linkRow() {
  const i = link.info;
  if (account.hosted || !i?.host) return '';
  if (i.code) return `<div class="row camlink">${codeLine(i)}</div>`;
  if (!i.paired) return `<div class="row camlink"><span class="dim">${t('Use these cameras at {site}', { site: site() })}</span>
      <button data-act="link-pair">${t('Connect to your account')}</button>${warn()}</div>`;
  return `<div class="row camlink"><span class="dim">${t(i.connected ? 'Connected to your online account' : 'Paired with your online account · not connected right now. Check this computer\'s internet connection; it reconnects by itself.')}${i.everyone ? ` · ${t('Every player on this computer syncs with your account')} · ${syncedWhen(i)}` : ''}</span>
      <span class="row">${chooseButton(i)}${unlinkButton()}</span>${warn()}</div>`;
}
