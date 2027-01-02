// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The first time the desktop app is opened (their name, then whether they have a
// camera), and the hosted site's camera question for someone who has just signed up.

import { challengeScore } from '../practice.js';
import { shareAsk } from './sharing.js';
import { camScreen } from './cameras.js';
import { signupEmailPreferences } from './accountpanel.js';
import { $app, THEMES, account, applyTheme, begin, countriesFor, data, esc, fit, loadPlayers, open, phone, players, saveSetup, screen, setPlayerFlag, setScreen, setup, store } from '../app.js';
import { easierStartEnabled } from './home.js';
import { langPickerHtml, t } from '../i18n.js';

// Visual swatch colours for the live theme picker on the welcome screen.
export const SWATCH = {
  chalk: ['#1e2623', '#f2d16b', '#efeadb'],
  stage: ['#0a0a0c', '#d3252b', '#ffd21f'],
  classic: ['#111111', '#23804a', '#e9dfc3'],
  arcade: ['#050505', '#38f26b', '#ffb21a'],
  sheet: ['#eadfc4', '#17693b', '#17130f'],
  'dark-blue': ['#0B0E14', 'var(--midnight, #38BDF8)', '#F1F5F9'],
};
function themePickerHtml() {
  const cur = applyTheme().id;
  return `<div class="wthemes" role="radiogroup" aria-label="${esc(t('Choose a look'))}">
    <p class="dim">${t('Pick your look (change any time in Settings)')}</p>
    <div class="wtheme-row">${THEMES.map(th => {
      const [bg, ac, tx] = SWATCH[th.id] ?? ['#111', '#fff', '#fff'];
      const on = th.id === cur;
      return `<button class="wtheme ${on ? 'on' : ''}" data-wtheme="${th.id}" role="radio" aria-checked="${on}">
        <span class="wswatch" style="--sw-bg:${bg};--sw-ac:${ac};--sw-tx:${tx}"><i></i><b></b></span>
        <span>${esc(t(th.name))}</span>
      </button>`;
    }).join('')}</div></div>`;
}

// ---------- the first time the desktop app is opened ----------
// After the question about sharing (askShare(), which lies over this until it
// is answered), one question to a screen: their name, which makes the first
// player, then whether they have a camera. With one they go on to choose which
// kind (the cameras' own first step); without, to the menu.
// The hosted site asks the second question only, of someone who has just signed
// up (signing up gave their name and made their player): with a camera they go
// on to connect the computer it is plugged into (hostedCameras()), and from
// there to the same choice of which kind. Until it is answered it is asked
// again each time the app is opened on this device. Signing up by email gives
// no name: then their name is asked first (nameDue), and the account and its
// player take it. Only their name: nameAccount() keeps no country, so none is asked.
export const welcomeDue = () => account.hosted && !!account.account && store.get('newcomer', null) === account.account.id;
// (An account without a name is called "Player", server/syncdata.py. It may have been given one in Settings since.)
export const nameDue = () => account.hosted && account.account?.nickname === 'Player' && store.get('unnamed', null) === account.account.id;
export const welcomeForm = {
  name: '',  // their name, once given
  flag: '',  // their country code
  note: '',  // why it was refused
  step: '',  // '' their name, then 'camera'
};
export function renderWelcome() {
  setScreen('welcome');
  const hosted = welcomeDue();
  const score = challengeScore(location.hash);
  const countries = countriesFor();
  const easier = easierStartEnabled();
  const note = welcomeForm.note ? `<p class="warn">${esc(welcomeForm.note)}</p>` : '';
  // easierStart: neither answer starts a game, both cards lead into the app, and a warm-up is a button of its own.
  const ask = `<b class="camlead">${t('How will you score?')}</b>
    <p class="dim">${t('You can change this at any time.')}</p>
    <div class="camkinds">
      <button class="game-card" data-act="welcome-nocam"><b>${t('By hand')}</b><span>${t('Tap the board or type your scores')}</span></button>
      <button class="game-card" data-act="welcome-cam"><b>${t('With cameras')}</b><span>${t('Walk me through setup')}</span></button>
    </div>
    ${note}`;
  const warmup = `<p><button class="ghost" data-act="welcome-quick">${score == null ? t('Warm up: 15 darts') : t('Challenge · {n} points in 15 darts', { n: score })}</button></p>`;
  // Off, the welcome page as released before: scoring by hand starts 15-dart practice.
  const chooseGame = `<p><button class="ghost" data-act="welcome-nocam">${t('Choose a game')}</button></p>`;
  const step = hosted && !nameDue() ? `${easier ? ask : `<b class="camlead">${t('Do you want to connect your auto-scorer?')}</b>
    <p class="dim">${t('Connect the computer running Darts S.A.M by your board, or try the device camera where available.')}</p>
    <div class="camkinds">
      <button class="game-card" data-act="welcome-cam"><b>${t('Yes, connect my auto-scorer')}</b><span>${t('Walk me through setup')}</span></button>
      <button class="game-card" data-act="welcome-quick"><b>${t('No, I’ll score by hand')}</b><span>${score == null ? t('Start 15-dart practice') : t('Challenge · {n} points in 15 darts', { n: score })}</span></button>
    </div>
    ${note}`}
    ${phone.offeredNow() ? `<p><button class="ghost" data-act="welcome-phone">${t('Use this Device Camera')} · Beta</button></p>` : ''}
    ${easier ? warmup : chooseGame}
    <section class="email-options" data-signup-email aria-label="${esc(t('Email preferences'))}"><p role="status"></p></section>
    <p class="practice-links"><button class="link" data-act="feature-tour">${t('Take a quick tour')}</button>
      <button class="link" data-act="practice-demo">${t('No board? Try the demo')}</button></p>`
    : !nameDue() && welcomeForm.step === 'camera' ? `${easier ? `${ask}
    ${warmup}` : `<b class="camlead">${t('Ready to play?')}</b>

    <p class="dim">${t('Start with 15 darts. Tap the board to score, or set up a camera for automatic scoring.')}</p>
    ${note}
    <div class="camkinds">
      <button class="game-card" data-act="welcome-cam"><b>${t('Set up a camera')}</b><span>${t('Walk me through setup')}</span></button>
      <button class="game-card" data-act="welcome-quick"><b>${t('Start 15-dart practice')}</b><span>${t('No camera: score by tapping the board')}</span></button>
    </div>
    ${chooseGame}`}
    <p><button class="link" data-act="feature-tour">${t('Take a quick tour')}</button></p>
    <p><button class="ghost" data-act="practice-demo">${t('No board? Try the demo')}</button></p>`
    : `<b class="camlead">${t('Welcome to Darts S.A.M')}</b>
    <p class="dim"><label for="welcome-name">${easier || nameDue() ? t('What\'s your name?') : t('What\'s your name and country?')}</label></p>
    <div class="row camadd"><input type="text" id="welcome-name" placeholder="${esc(t('Your name'))}" maxlength="16" autocomplete="off" value="${esc(welcomeForm.name)}">
      ${nameDue() ? '' : `<select class="plain" id="welcome-flag" aria-label="${esc(t('Country'))}">
        <option value="">${easier ? t('Country (optional)') : t('Country…')}</option>
        ${countries.map(([code, , name]) => `<option value="${code}" ${code === welcomeForm.flag ? 'selected' : ''}>${esc(name)}</option>`).join('')}
      </select>`}
      <button class="primary" data-act="welcome-name">${t('Continue')}</button></div>
    ${note}`;
  $app.innerHTML = `<div class="page"><div class="camsetup fill">
    <div class="row">${welcomeForm.step && !hosted ? `<button class="ghost" data-act="welcome-back">${t('‹ Back')}</button>` : ''}<span class="spacer"></span>${langPickerHtml()}</div>
    <div class="camwizard">${step}${hosted ? '' : themePickerHtml()}</div></div></div>`;
  const email = $app.querySelector('[data-signup-email]');
  if (email) void signupEmailPreferences(email);
  fit();
  if (!shareAsk) document.getElementById('welcome-name')?.focus();
}
export function welcomeNamed() {
  welcomeForm.name = document.getElementById('welcome-name').value.trim();
  welcomeForm.flag = document.getElementById('welcome-flag')?.value ?? '';
  if (!welcomeForm.name) { welcomeForm.note = t('Type your name first.'); return renderWelcome(); }
  if (!easierStartEnabled() && !nameDue() && !welcomeForm.flag) {  // (nameDue: no country is asked for, none would be kept)
    welcomeForm.note = t('Pick your country.');
    renderWelcome();
    document.getElementById('welcome-flag')?.focus();
    return;
  }
  welcomeForm.note = '';
  if (nameDue()) return nameAccount();
  welcomeForm.step = 'camera';
  renderWelcome();
}
// Hosted, signed up by email: the account and its player take the name given.
async function nameAccount() {
  document.querySelector('[data-act="welcome-name"]').disabled = true;
  const was = account.account.nickname, called = name => p => p.name.toLowerCase() === name.toLowerCase();
  try {
    await account.rename(welcomeForm.name, true);
  } catch (e) {
    // The name is taken, by a player of their own: they played here before signing in, as
    // themselves. That player is theirs already, so the account takes the name by itself, and
    // the nameless player that came with the account a moment ago, never used, goes.
    const theirs = e.status === 400 && players.find(called(welcomeForm.name));
    let failed = theirs ? null : e;
    if (theirs) try {
      await account.rename(welcomeForm.name, false);
      const spare = players.find(p => p.id !== theirs.id && called(was)(p));
      if (spare) { data.removePlayer(spare.id); loadPlayers(); }
    } catch (again) { failed = again; }
    if (failed) {
      welcomeForm.note = failed.status ? failed.message : t('Could not reach the site. Try again.');
      return renderWelcome();
    }
  }
  store.set('unnamed', null);
  welcomeForm.name = '';
  data.sync(true);  // their player's new name comes down
  begin();          // the camera question, or the cameras when they came by their link
}
export async function finishWelcome(camera, play) {
  // A quick tap can beat the initial roster pull on a slow connection.
  if (play && !camera && welcomeDue() && !players.length) {
    const button = document.querySelector('[data-act="welcome-quick"]');
    if (button) button.disabled = true;
    await data.sync(true);
    if (screen !== 'welcome' || !welcomeDue()) return;
    if (!players.length) {
      welcomeForm.note = t('Could not reach the site. Try again.');
      return renderWelcome();
    }
  }
  welcomeForm.note = '';
  if (welcomeDue()) store.set('newcomer', null);  // answered; their player came with the account (see synced())
  else try {
    const p = data.addPlayer(welcomeForm.name);
    loadPlayers();
    if (welcomeForm.flag) setPlayerFlag(p.id, welcomeForm.flag);
    setup.players = [p.id];  // ready to throw
    saveSetup();
  } catch (e) {
    welcomeForm.note = e.message;
    return renderWelcome();
  }
  if (!account.hosted) store.set('welcomed', { camera });
  // Paired computers keep their existing setup. Desktop users choose a camera type.
  camScreen.guided = camera;
  camScreen.adding = camScreen.first = camera && !account.hosted;
  camScreen.step = camScreen.note = '';
  if (play) return play();
  open({ screen: camera ? 'cameras' : easierStartEnabled() ? 'hub' : 'home' });
}

// A modal leaves the current setup step (including a partly typed code) intact.
export function featureTour() {
  const slides = [
    ['cameras', t('Auto-scoring'), t('Connect your cameras once. Line up the empty board in each view, then throw to score automatically.')],
    ['game', t('Start 15-dart practice'), t('Tap where each dart landed or let your cameras score. Use Undo if a score needs changing.')],
    ['stats', t('Stats'), t('Open Stats to explore your averages and heat maps. Come back to Home for a daily target or challenge a friend.')],
  ];
  const box = document.body.appendChild(document.createElement('dialog'));
  box.className = 'practice-dialog feature-tour';
  box.setAttribute('aria-label', t('Take a quick tour'));
  box.innerHTML = `<form method="dialog"><button class="ghost">${t('Close')}</button></form>
    <section aria-live="polite"></section>
    <div class="practice-links"><button class="ghost" data-prev>${t('‹ Back')}</button>
      <button class="primary" data-next></button></div>`;
  const prev = box.querySelector('[data-prev]'), next = box.querySelector('[data-next]');
  let index = 0;
  function draw() {
    const [image, title, body] = slides[index];
    box.querySelector('section').innerHTML = `<h2>${index + 1} / ${slides.length}</h2>
      <img src="shots/${image}.webp" alt=""><h3>${title}</h3><p>${body}</p>`;
    prev.disabled = index === 0;
    next.textContent = index === slides.length - 1 ? t('Done') : t('Next');
  }
  prev.onclick = () => { index--; draw(); };
  next.onclick = () => { if (++index === slides.length) box.close(); else draw(); };
  box.addEventListener('close', () => box.remove(), { once: true });
  draw();
  box.showModal();
  next.focus();
}
