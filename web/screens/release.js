// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A newer desktop app, offered with what has changed in it (server/release.py),
// and Settings → About, which says which version this is.

import { renderSettings } from './settings.js';
import { SOURCE, api, appBuild, esc, idle, match, machine, saveSettings, screen, settings } from '../app.js';
import { switchRow } from './settings.js';
import { t } from '../i18n.js';

// ---------- a newer desktop app (server/release.py) ----------
// The desktop app asks the site once, when it starts, whether there is a newer
// version, and if there is it downloads it and puts it in place of itself, for
// next start ("installed"). With "Restart for updates between games" on, this
// restarts it onto the new one as soon as no game is going. Only where it can't
// replace itself ("downloaded", or it went wrong) is it offered here, with what
// has changed since this one. The server and the hosted version never have one.
let release = null;  // {version, new, checked, available, download, page} from the server at home
let releaseAsk = null;
let releaseDismissed = false;
let restartTimer = null;
export async function loadRelease(tries = 0) {
  try { release = await api('/update', 'GET', undefined, 4000); } catch { return; }  // a server from before this
  if (screen === 'settings') renderSettings();  // the version shows there, and the update's state
  if (tries === 0) showUpdated();
  const d = release.download?.state;
  // not asked yet, or (from the start) still downloading: look again in a while
  if ((!release.checked || (release.available && (d === 'idle' || d === 'downloading'))) && tries < 400) {
    return setTimeout(() => loadRelease(tries + 1), release.checked ? 3000 : 2500);
  }
  if (d === 'installed') return restartWhenFree();
  if (release.available && !releaseDismissed && !(screen === 'game' && match)) showRelease();
}

// Once the new version is in place: onto it, between games, unless the player switched that off.
function restartWhenFree() {
  clearTimeout(restartTimer);
  if (settings.restartForUpdate === false || release?.download?.state !== 'installed') return;
  if (!idle()) { restartTimer = setTimeout(restartWhenFree, 5000); return; }
  api('/update/restart', 'POST', undefined, 4000).catch(() => {});
}
export function setRestartForUpdate(on) {
  settings.restartForUpdate = on;
  saveSettings();
  restartWhenFree();
}

// A version's first three notes are its headlines (docs/releasing.md): shown first and emphasised,
// the rest folded away so the dialog's buttons stay in view.
function notesList(list) {
  const li = c => `<li>${esc(c)}</li>`;
  return `<div class="relnotes"><ul class="heads">${list.slice(0, 3).map(li).join('')}</ul>${list.length > 3
    ? `<details><summary>${t('More changes')}</summary><ul>${list.slice(3).map(li).join('')}</ul></details>` : ''}</div>`;
}
// Settings → What's new: this version's notes, or (hosted, no /api/update) the site's list.
export function whatsNewPanel() {
  const v = appRelease();
  return `<div class="settings">
    ${release?.new?.length ? `${v ? `<h3>${t("What's new in {v}", { v: esc(v) })}</h3>` : ''}${notesList(release.new)}` : ''}
    <p><a class="btn ghost" href="releases.html" target="_blank" rel="noopener">${t('All release notes')}</a></p></div>`;
}

// After an update: what is new in the version that has just started, once.
function showUpdated() {
  const v = release?.version;
  if (!v) return;
  let before = null;
  try { before = localStorage.getItem('releaseSeen'); localStorage.setItem('releaseSeen', v); } catch { return; }
  if (!before || before === v || !release.new?.length) return;
  releaseAsk ??= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'modal shareask releaseask' }));
  releaseAsk.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="relTitle">
    <h1 id="relTitle">${t('Darts S.A.M is now version {v}', { v: esc(v) })}</h1>
    <h3>${t("What's new")}</h3>
    ${notesList(release.new)}
    <div class="modal-actions"><button class="primary" data-release="later">${t('OK')}</button></div></div>`;
  releaseAsk.querySelector?.('[data-release="later"]')?.focus();
}

// Settings → About: "Darts S.A.M version 1.2 (build 61, a140399)", and where the source is.
export const appRelease = () => appBuild?.release ?? release?.version ?? '';
export function aboutPanel() {
  const v = appRelease();
  const installed = release?.download?.state === 'installed' && release.available;
  const extra = [appBuild?.build != null && t('build {n}', { n: appBuild.build }), appBuild?.commit].filter(Boolean).join(', ');
  return `<div class="settings">
    ${v ? `<p>${t('Darts S.A.M version {v}', { v: esc(v) })}${extra ? ` <span class="muted">(${esc(extra)})</span>` : ''}</p>` : ''}
    ${installed ? `<p>${t('Version {v} is installed and starts the next time you open Darts S.A.M.', { v: esc(release.available.version) })}</p>
      <div class="row"><button class="primary" data-release="restart">${t('Restart now')}</button></div>` : ''}
    ${release?.checked ? switchRow(t('Restart for updates between games'), settings.restartForUpdate !== false,
      `data-release="${settings.restartForUpdate !== false ? 'restartoff' : 'restarton'}"`,
      t('New versions are always installed by themselves. On, Darts S.A.M also restarts onto one straight away, when no game is going; off, it waits until you next open it.')) : ''}
    <p class="muted small">${t('Free software under the {license}: {source}.', {
      license: '<a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener">AGPL-3.0</a>',
      source: `<a href="${SOURCE}" target="_blank" rel="noopener">${t('source code')}</a>`,
    })}</p>
    <p class="muted small"><a href="privacy.html" target="_blank" rel="noopener">${t('Privacy')}</a></p></div>`;
}
const MB = n => `${Math.round(n / 1e6)} MB`;
function releaseDone(d) {
  if (d.next === 'quit') return navigator.platform.startsWith('Mac')
    ? t('Downloaded. It is opening now: drag Darts S.A.M into Applications (choose Replace), then open it again. This one closes by itself.')
    : t('Downloaded. The new version is starting, and this one closes by itself.');
  return t('Downloaded to {path}. Unpack it and run <b>install.sh</b> in it, as the first time, then start Darts S.A.M again.', { path: esc(d.path) });
}
function showRelease() {
  const a = release.available, d = release.download || {};
  releaseAsk ??= document.body.appendChild(Object.assign(document.createElement('div'), { className: 'modal shareask releaseask' }));
  const busy = d.state === 'downloading' || d.state === 'ready' || d.state === 'installed';
  releaseAsk.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="relTitle">
    <h1 id="relTitle">${t('Darts S.A.M {v} is ready', { v: esc(a.version) })}</h1>
    <p class="muted">${t('You have version {v}.', { v: esc(release.version) })}${a.size ? ' ' + t('The download is {size}.', { size: MB(a.size) }) : ''}</p>
    ${a.changes.map(v => `<h3>${t("What's new in {v}", { v: esc(v.version) })}</h3>
      ${notesList(v.changes)}`).join('') || `<p>${t('Fixes and improvements.')}</p>`}
    ${d.state === 'downloading' ? `<p>${t('Downloading… {progress}', { progress: d.total ? `${Math.floor(100 * d.done / d.total)}%` : MB(d.done) })}</p>` : ''}
    ${d.state === 'ready' ? `<p>${releaseDone(d)}</p>` : ''}
    ${d.state === 'installed' ? `<p>${t('Installed. It starts the next time you open Darts S.A.M.')}</p>` : ''}
    ${d.state === 'failed' ? `<p class="warn">${t("The download didn't work ({err}). You can get the new version from {link} instead.", {
      err: esc(d.error || t('no answer')),
      link: release.page ? `<a href="${esc(release.page)}" target="_blank" rel="noopener">${esc(release.page)}</a>` : t('the Darts S.A.M site'),
    })}</p>` : ''}
    <div class="modal-actions">${busy ? '' : `<button class="primary" data-release="update">${t(d.state === 'failed' ? 'Try again' : 'Update')}</button>`}
      ${d.state === 'installed' ? `<button class="primary" data-release="restart">${t('Restart now')}</button>` : ''}
      ${d.state === 'ready' && d.next === 'quit' ? '' : `<button data-release="later">${t(d.state === 'ready' ? 'Close' : 'Not now')}</button>`}</div></div>`;
  (releaseAsk.querySelector?.('[data-release="later"]') ?? releaseAsk.querySelector?.('.primary'))?.focus();
}
// Escape is "Not now".
function releaseLater() { releaseDismissed = true; releaseAsk?.remove(); releaseAsk = null; }
document.addEventListener('keydown', e => { if (e.key === 'Escape' && releaseAsk) { e.preventDefault(); releaseLater(); } });
async function followDownload() {
  try { release = await api('/update', 'GET', undefined, 4000); } catch { /* asked again below */ }
  if (!releaseAsk) return;
  showRelease();
  if (release.download?.state === 'downloading') setTimeout(followDownload, 700);
}
document.addEventListener('click', async e => {
  const set = e.target.closest('.settings [data-release]')?.dataset.release;
  if (set === 'restarton' || set === 'restartoff') { setRestartForUpdate(set === 'restarton'); return renderSettings(); }
  if (set === 'restart') { api('/update/restart', 'POST', undefined, 4000).catch(() => {}); return; }
  const act = e.target.closest('.releaseask [data-release]')?.dataset.release;
  if (act === 'restart') { api('/update/restart', 'POST', undefined, 4000).catch(() => {}); return; }
  if (act === 'later') releaseLater();
  if (act === 'update') {
    try { release = await api('/update', 'POST', undefined, 10000); } catch (err) {
      release.download = { state: 'failed', error: err.status ? err.message : t('{machine} did not answer', { machine: machine() }) };
    }
    showRelease();
    followDownload();
  }
});
