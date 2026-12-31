// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { $app, begin, call, esc, setScreen } from '../app.js';
import { t } from '../i18n.js';
import { qrSvg } from '../online.js';

const number = digits => `<strong class="tv-number">${digits.slice(0, 3)} ${digits.slice(3)}</strong>`;
const expired = () => t('This code has expired or been cancelled. Get a new one on the TV.');
const brand = '<div class="tv-brand"><img src="icon-192.png" alt="">Darts S.A.M</div>';

// The launcher stays one Back press away. Only this page holds the TV secret.
export async function showTvLogin(signIn, note) {
  if ($app.querySelector('.tv-login') && !note) return;
  $app.innerHTML = `<main class="tv-login">
    <div class="tv-steps">${brand}
      <h1>${t('Sign in on your TV')}</h1>
      <ol>
        <li>${t('Install Darts S.A.M on your phone and sign in first.')} <b>${esc(location.host)}</b></li>
        <li>${t('Scan this QR code with your phone camera.')}</li>
        <li>${t('Check the numbers match and approve on your phone.')}</li>
      </ol>
      <div class="tv-buttons"><button id="tv-back">${t('More options')}</button></div>
    </div>
    <div class="tv-code" role="status">${t('Loading…')}</div>
  </main>`;
  const page = $app.firstElementChild, code = page.querySelector('.tv-code');
  const back = page.querySelector('#tv-back');
  let secret, timer, expiry;
  function stop() {
    clearTimeout(timer);
    clearTimeout(expiry);
    if (secret) call('/auth/tv/cancel', 'POST', { secret }).catch(() => {});
    secret = null;
  }
  back.onclick = () => {
    stop();
    if (history.length > 1) history.back();
    else location.replace('/#signin');
  };
  back.focus();
  page.onkeydown = e => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    (e.target === back ? page.querySelector('#tv-next') ?? back : back).focus();
  };
  function action(label, click) {
    const button = document.createElement('button');
    button.id = 'tv-next';
    button.textContent = label;
    button.onclick = click;
    back.before(button);
    button.focus();
  }
  function failed(message) {
    stop();
    code.textContent = message;
    page.querySelector('#tv-next')?.remove();
    action(t('Get a new code'), () => location.reload());
  }
  if (note) return failed(note);
  async function poll() {
    if (!page.isConnected || !secret) return stop();
    try {
      const status = await call('/auth/tv/status', 'POST', { secret });
      if (!page.isConnected || !secret) return stop();
      if (status.nickname) {
        code.innerHTML = `<p>${t('Sign in as {name}?', { name: `<b>${esc(status.nickname)}</b>` })}</p>
          <p>${t('Guest games on this TV will go to this account.')}</p>`;
        action(t('Sign in'), () => {
          clearTimeout(expiry);
          page.querySelectorAll('button').forEach(b => { b.disabled = true; });
          return signIn('tv/collect', { secret });
        });
        return;
      }
    } catch (e) {
      if (e.status) return failed(e.status === 410 ? expired() : e.message);
      timer = setTimeout(poll, 6000);
      return;
    }
    timer = setTimeout(poll, 2500);
  }
  try {
    const ticket = await call('/auth/tv/start', 'POST');
    secret = ticket.secret;
    if (!page.isConnected) return stop();
    const url = location.origin + '/#/tv-approve/' + ticket.scan;
    code.innerHTML = qrSvg(url, { label: t('Scan this QR code with your phone camera.') })
      + number(ticket.number) + `<small>${t('Valid for 10 minutes')}</small>`;
    expiry = setTimeout(() => failed(expired()), ticket.seconds * 1000);
    timer = setTimeout(poll, 2500);
  } catch (e) { failed(e.message); }
}

// On the phone, after ordinary sign-in. Opening the link only displays a question.
export async function approveTv(scan) {
  setScreen('tvApproval');
  $app.innerHTML = `<main class="tv-phone"><section>${brand}
    <h1>${t('Sign in on your TV')}</h1>
    <div role="status">${t('Loading…')}</div>
    <button id="tv-close">${t('Cancel')}</button>
  </section></main>`;
  const status = $app.querySelector('[role="status"]'), close = $app.querySelector('#tv-close');
  close.onclick = () => begin();
  function done(message) {
    status.textContent = message;
    close.disabled = false;
    close.textContent = t('Done');
    close.focus();
  }
  const error = e => done(e.status === 410 ? expired() : e.message);
  try {
    const info = await call('/auth/tv/check', 'POST', { scan });
    if (!status.isConnected) return;
    status.innerHTML = `<p>${t('Sign in as {name}?', { name: `<b>${esc(info.nickname)}</b>` })}</p>
      ${number(info.number)}
      <p>${t('Only approve if you can see this number on your TV. Anyone using that TV will have access to your account.')}</p>
      <button class="primary" id="tv-approve">${t('Approve TV')}</button>`;
    const approve = status.querySelector('button');
    approve.onclick = async () => {
      approve.disabled = close.disabled = true;
      try {
        await call('/auth/tv/approve', 'POST', { scan, number: info.number, account: info.account });
        done(t('Approved. Press OK on your TV to finish signing in.'));
      } catch (e) { error(e); }
    };
  } catch (e) { error(e); }
}
