// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Settings → Account (the hosted version only, see account.js): signing out,
// deleting the account, and the feedback box.

import { account, appVersion, call, cameraCount, data, esc, fit, throwsKept } from '../app.js';
import { dataExportEnabled } from './home.js';
import { onAccountTab, renderSettings } from './settings.js';
import { t, tp } from '../i18n.js';

// ---------- account (the hosted version only, see account.js) ----------
export const acct = {
  note: '',  // what went wrong last
  signingOut: false,  // "Sign out" pressed once: asking if they are sure
  deleting: false,  // "Delete my account" pressed once: asking if they are sure
};
let fbNote = '';          // how sending feedback went
export async function sendFeedback() {
  const box = document.getElementById('fb-text'), text = box.value;
  try {
    await call(account.hosted ? '/api/feedback' : '/api/share/feedback', 'POST', { text, app: {
      version: appVersion, browser: navigator.userAgent, w: innerWidth, h: innerHeight, cameras: cameraCount,
    } });
    fbNote = t('Thanks, sent.');
  } catch (e) {
    fbNote = e.signedOut ? t('You are no longer signed in.') : e.status ? e.message : t('Not sent: no connection. Try again.');
    if (onAccountTab()) { renderSettings(); document.getElementById('fb-text').value = text; }  // keep what they typed
    return;
  }
  if (onAccountTab()) renderSettings();
}
export function accountPanel() {
  const note = acct.note ? `<p class="warn">${esc(acct.note)}</p>` : '';
  if (!account.account) return '';  // signed out is the welcome page's business
  return `<div class="settings">
    ${note}
    <button class="ghost" data-act="email-preferences">${t('Email preferences')}</button>
    ${acct.signingOut ? `<p>${t('Are you sure you want to sign out?')}</p>
    <div class="row"><button data-act="acct-signout-yes">${t('Sign out')}</button><button data-act="acct-signout-no">${t('Stay signed in')}</button></div>`
    : acct.deleting ? '' : `<div class="rows"><button class="srow" data-act="acct-signout"><span><b>${t('Sign out')}</b></span></button></div>`}
    <p class="muted small"><a href="privacy.html" target="_blank" rel="noopener">${t('What is stored about you')}</a>${
      account.account.admin ? ` · <a href="/admin">${t("The trial's admin pages")}</a> · <a href="#/accuracy">${t('Accuracy test')}</a>` : ''}</p>
    ${dataExportEnabled() ? `<div class="row"><a class="btn ghost" href="/api/me/export" download>${t('Download my data')}</a></div>
    <p class="muted small">${t('Your profile, games, stats, photos and settings in one zip file. It can take a minute to start.')}</p>` : ''}
    <div class="setend">${acct.deleting ? `<p>${t('This deletes your account, games and stats for good.')}</p>
    <div class="row"><button class="danger" data-act="acct-delete-yes">${t('Delete')}</button><button data-act="acct-delete-no">${t('Keep')}</button></div>`
    : `<button class="ghost danger" data-act="acct-delete">${t('Delete my account')}</button>`}</div></div>`;
}

export const feedbackBox = () => `<div class="feedback"><label for="fb-text">${t('Tell us what you think: what works, what doesn\'t, what\'s missing.')}</label>
      <textarea id="fb-text" rows="3" maxlength="2000"></textarea>
      <div class="row"><button data-act="feedback">${t('Send feedback')}</button><span class="muted">${esc(fbNote)}</span></div></div>`;

export async function accountDo(what) {
  acct.note = '';
  try {
    if (what === 'signout') {
      // Signing out empties this device, so anything not yet saved to the account would be lost.
      if (data.waiting() && !(await data.sync()) || data.waiting()) {
        throw new Error(tp(data.waiting(), "{n} change isn't saved to your account yet, so signing out would lose it. Check your connection and try again in a minute.", "{n} changes aren't saved to your account yet, so signing out would lose them. Check your connection and try again in a minute."));
      }
      await account.signOut();
    }
    if (what === 'delete') {
      const { id } = account.account ?? {};
      await account.remove();
      if (id != null) await throwsKept(m => m.removeAll(null, id));  // nobody else would ever be shown them
    }
    // this device's copy is gone: start again clean rather than show what is still in memory
    if (what !== 'rename') {
      await window.caches?.delete('dartssam-data').catch(() => {});  // their stats, kept for offline
      return location.reload();
    }
  } catch (e) {
    acct.note = e.signedOut ? t('You are no longer signed in.') : e.message;
  }
  acct.deleting = acct.signingOut = false;
  if (onAccountTab()) renderSettings();
}

// Keep address and code out of local storage, game sync, history and analytics.
export async function emailPreferences() {
  const owner = account.account?.id;
  if (!owner) return;
  const box = document.body.appendChild(document.createElement('dialog'));
  box.className = 'practice-dialog email-options';
  box.setAttribute('aria-label', t('Email preferences'));
  box.innerHTML = `<form method="dialog"><button class="ghost">${t('Close')}</button></form>
    <h2>${t('Email preferences')}</h2><p role="status">${t('Loading…')}</p>`;
  box.onclose = () => box.remove();
  box.showModal();
  await renderEmailChoices(box, owner);
}

export function signupEmailPreferences(box) {
  return renderEmailChoices(box, account.account?.id, true);
}

async function renderEmailChoices(box, owner, signup = false) {
  const url = '/api/email-preferences', note = box.querySelector('[role=status]');
  const active = () => box.isConnected && owner === account.account?.id && (signup || box.open);
  const error = e => { note.textContent = e.status ? e.message : t('Could not reach the site. Try again.'); };
  let state;
  try { state = await call(url); } catch (e) { return error(e); }
  if (!active()) return;
  const form = document.createElement('form');
  form.innerHTML = `${signup ? '' : `<p>${t('Optional. We only keep a contact address for the emails you choose. Site admins can view it. Turn both off to remove it.')}</p>`}
    <label><input type="checkbox" name="updates"> ${t('Email me about new Darts S.A.M features and improvements.')}</label>
    ${signup ? '' : `<label><input type="checkbox" name="practice"> ${t('Email me practice reminders and personal progress updates.')}</label>`}
    <div data-email-fields>
    <p><a href="privacy.html#optional-email" target="_blank" rel="noopener">${t('What is stored about you')}</a></p>
    ${state.address ? `<p>${esc(state.address)}</p>` :
      `<label>${t('Your email address')} <input name="address" type="email" maxlength="254" autocomplete="email" required></label>
       <label hidden>${t('Confirmation code')} <input name="code" inputmode="numeric" pattern="[0-9]{8}" maxlength="8" autocomplete="one-time-code" disabled required></label>`}
    <button class="primary" type="submit">${state.address ? t('Save') : t('Email me a code')}</button></div>`;
  box.insertBefore(form, note);
  note.textContent = '';
  const { updates, practice, address, code } = form.elements;
  const save = form.querySelector('.primary');
  const fields = form.querySelector('[data-email-fields]');
  updates.checked = state.updates;
  if (practice) practice.checked = state.practice;
  function reset() {
    if (code) {
      code.disabled = true;
      code.value = '';
      code.parentElement.hidden = true;
      save.textContent = t('Email me a code');
    }
    save.disabled = !state.address && !updates.checked && !practice?.checked;
    fields.hidden = signup && save.disabled;
    if (signup) fit();
  }
  reset();
  form.oninput = e => { if (e.target !== code) reset(); };
  form.onsubmit = async e => {
    e.preventDefault();
    if (!active()) return;
    const body = { updates: updates.checked, practice: practice?.checked ?? state.practice, revision: state.revision,
      address: address?.value.trim() ?? '', code: code?.value ?? '' };
    save.disabled = true;
    try {
      const result = await call(url, 'POST', body);
      if (!active()) return;
      if (result.pending) {
        code.disabled = false;
        code.parentElement.hidden = false;
        save.textContent = t('Save');
        note.textContent = t('Enter the eight-digit code we sent. It expires in 15 minutes.');
        if (signup) fit();
        code.focus();
      } else {
        form.remove();
        note.textContent = t('Email preferences saved.');
        if (signup) fit();
      }
    } catch (err) { error(err); }
    finally { if (active()) save.disabled = !state.address && !updates.checked && !practice?.checked; }
  };
}
