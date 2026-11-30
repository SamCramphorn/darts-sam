// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Settings → Account (the hosted version only, see account.js): signing out,
// deleting the account, and the feedback box.

import { account, appVersion, call, cameraCount, data, esc } from '../app.js';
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
    ${acct.signingOut ? `<p>${t('Are you sure you want to sign out?')}</p>
    <div class="row"><button data-act="acct-signout-yes">${t('Sign out')}</button><button data-act="acct-signout-no">${t('Stay signed in')}</button></div>`
    : acct.deleting ? '' : `<div class="rows"><button class="srow" data-act="acct-signout"><span><b>${t('Sign out')}</b></span></button></div>`}
    <p class="muted small"><a href="privacy.html" target="_blank" rel="noopener">${t('What is stored about you')}</a>${
      account.account.admin ? ` · <a href="/admin">${t("The trial's admin pages")}</a> · <a href="#/accuracy">${t('Accuracy test')}</a>` : ''}</p>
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
        throw new Error(tp(data.waiting(), "{n} change hasn't been saved yet. Connect to the internet and try again.", "{n} changes haven't been saved yet. Connect to the internet and try again."));
      }
      await account.signOut();
    }
    if (what === 'delete') await account.remove();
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
