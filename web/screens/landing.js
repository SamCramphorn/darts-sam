// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The welcome page: the hosted version with nobody signed in, and signing in
// (Google, Apple, or a code sent by email).

import { GAMES } from '../games/index.js';
import { camScreen, pairing } from './cameras.js';
import { $app, SOURCE, THEMES, account, data, esc, liveLine, screen, setScreen, store, tracker } from '../app.js';
import { renderWelcome } from './welcome.js';

// ---------- the welcome page ----------
// The hosted version with nobody signed in (account.locked): what the app is,
// and the buttons to sign in with. There is no sign-up form: the first sign-in
// makes the account, called by the person's first name, with a player of that name.
// Kept in step with web/home.html: change one, change the other.

// A small number as it is written in a sentence: 8 -> "eight".
const inWords = n => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'][n] ?? String(n);
const APPLE_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>';
const MAIL_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

// Getting about before signing in: the name leads back here, then the questions, how it compares, the downloads,
// what is new and the source. The foot of the page has those and the rules of the games as well.
// The same lines are written out at the top and bottom of web/howto.html, web/faq.html, web/rules.html, web/download.html,
// web/releases.html, web/opensource.html, web/privacy.html, web/autoscoring.html, web/obs.html and web/compare.html: change one, change them all.
const SITE_PLACES = [
  ['./', 'Home'],
  ['download.html', 'Download', [['download.html', 'Download'], ['releases.html', "What's new"], ['opensource.html', 'Open source']]],
  ['howto.html', 'How to', [['howto.html', 'Guides'], ['rules.html', 'Rules'], ['faq.html', 'FAQ']]],
  ['compare.html', 'Compare'],
];
const NAV_CARET = '<svg class="nav-caret" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const FOOT_PLACES = [['howto.html', 'How to'], ['faq.html', 'FAQ'], ['rules.html', 'How to play'], ['autoscoring.html', 'How autoscoring works'],
  ['obs.html', 'OBS overlay'], ['compare.html', 'Compared with Autodarts and DartCounter'], ['download.html', 'Download'], ['releases.html', "What's new"], ['opensource.html', 'Open source']];
const BRAND = '<b class="wordmark">Darts S.A.M</b><span class="strap"><b>S</b>coring <b>A</b>ssisted <b>M</b>arker</span>';
const navItemHtml = ([href, name, sub], i) => sub
  ? `<div class="nav-group"><div class="nav-row"><a href="${href}" class="nav-parent">${name}</a><button type="button" class="nav-expand" aria-expanded="false" aria-label="${name} menu">${NAV_CARET}</button></div><div class="nav-sub">${sub.map(([h, l]) => `<a href="${h}">${l}</a>`).join('')}</div></div>`
  : `<a href="${href}"${i === 0 ? ' aria-current="page"' : ''}>${name}</a>`;
const siteHead = () => `<header class="site-head"><a class="brand" href="./" data-act="land-home">${BRAND}</a>
      <div class="site-head-actions"><a href="./" class="go" data-act="land-top">Sign in</a>
        <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="site-nav">Menu</button></div>
      <nav class="site-nav" id="site-nav" aria-label="Darts S.A.M">${SITE_PLACES.map(navItemHtml).join('')}</nav></header>`;
const siteFoot = () => `<footer class="site-foot">
      <p>Darts S.A.M is free software under the <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener">AGPL-3.0</a>.
        Copyright © 2026 Sam Cramphorn. <a href="${SOURCE}" target="_blank" rel="noopener">The source code is on GitHub</a>.</p>
      <p>${FOOT_PLACES.map(([href, name]) => `<a href="${href}">${name}</a>`).join(' · ')} · <a href="privacy.html">What is stored about you</a></p>
    </footer>`;

let tally = null;
function showTally() {
  const el = document.getElementById('tally');
  if (!el || !tally?.darts) return;
  const n = v => v.toLocaleString();
  el.innerHTML = `<b>${n(tally.darts)} darts</b> thrown across ${n(tally.games)} ${tally.games === 1 ? 'game' : 'games'}${tally.users ? ` by ${n(tally.users)} players` : ''} so far. See how it works.`;
  el.hidden = false;
}
const askTally = () => tally ? showTally() : fetch('api/tally').then(r => r.ok ? r.json() : null)
  .then(t => { tally = t; showTally(); }, () => {});  // no answer: the page does without

export const landing = {
  note: '',  // why the last try at signing in came to nothing
  mailStep: '',  // signing in by email: '' not begun, 'ask' for the address, 'sent' the code is on its way
  newcomer: false,  // they signed up just now (see synced())
};
export let mailTo = '';       // the address it went to

let zoomBox = null;
let navDocWired = false;
function wireLandingExtras() {
  const navBtn = document.querySelector('.site-head .nav-toggle');
  const navEl = document.querySelector('.site-nav');
  const closeGroups = except => {
    document.querySelectorAll('.site-nav .nav-group.open').forEach(g => {
      if (g === except) return;
      g.classList.remove('open');
      g.querySelector('.nav-expand')?.setAttribute('aria-expanded', 'false');
    });
  };
  navEl?.addEventListener('click', e => {
    const trig = e.target.closest('.nav-expand');
    if (!trig) return;
    const g = trig.closest('.nav-group');
    const next = !g.classList.contains('open');
    if (window.innerWidth > 760) closeGroups(g);
    g.classList.toggle('open', next);
    trig.setAttribute('aria-expanded', String(next));
  });
  if (!navDocWired) {
    navDocWired = true;
    document.addEventListener('click', e => { if (!e.target.closest('.site-nav, .nav-toggle')) closeGroups(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeGroups(); });
  }
  navBtn?.addEventListener('click', () => {
    const open = navEl.classList.toggle('open');
    navBtn.setAttribute('aria-expanded', String(open));
    navBtn.textContent = open ? 'Close' : 'Menu';
  });

  document.querySelectorAll('[data-set-theme]').forEach(btn => {
    const cur = document.documentElement.className.replace(/^t-/, '') || 'chalk';
    btn.classList.toggle('on', btn.dataset.setTheme === cur);
    btn.addEventListener('click', () => {
      document.documentElement.className = 't-' + btn.dataset.setTheme;
      document.querySelectorAll('[data-set-theme]').forEach(b => b.classList.toggle('on', b === btn));
    });
  });

  document.querySelector('.site')?.addEventListener('click', e => {
    const img = e.target.closest('.shot img');
    if (!img) return;
    if (!zoomBox) {
      zoomBox = document.body.appendChild(document.createElement('div'));
      zoomBox.className = 'shot-zoom';
      zoomBox.setAttribute('role', 'dialog');
      zoomBox.setAttribute('aria-modal', 'true');
      zoomBox.innerHTML = '<button type="button" class="btn">Close</button><img alt=""><p></p>';
      zoomBox.addEventListener('click', ev => { if (ev.target === zoomBox || ev.target.closest('button')) zoomBox.hidden = true; });
    }
    const zImg = zoomBox.querySelector('img');
    zImg.src = img.currentSrc || img.src;
    zImg.alt = img.alt || '';
    zoomBox.querySelector('p').textContent = img.closest('figure')?.querySelector('figcaption')?.textContent || img.alt || '';
    zoomBox.hidden = false;
  });
}

export function renderLanding() {
  setScreen('landing');
  const pic = (file, alt, w, h, lazy = true, id = '') =>
    `<img${id ? ` id="${id}"` : ''} src="shots/${file}" alt="${alt}" width="${w}" height="${h}"${lazy ? ' loading="lazy"' : ''}>`;
  // The home page at an address of its own (account.front) has no signing in: it sends people to the app's.
  document.documentElement.toggleAttribute('data-front', account.front);  // no "Install" bar there either (style.css)
  if (account.front && location.hash === '#signin') return location.replace(account.app + '/#signin');
  const card = account.front ? `<div class="acts" id="signin">
        <button class="primary" data-act="land-top">Open the app</button>
        <a href="autoscoring.html">How camera scoring works</a>
      </div>
      <p class="muted small">Free to use, no adverts, open source under AGPL-3.0.
        <a href="privacy.html" target="_blank" rel="noopener">What is stored about you</a>.</p>`
    : `<div class="signin-box" id="signin">
      <h2>Sign in to play. It's free.</h2>
      <div class="signin">
        <div id="gbtn"></div>
        ${account.appleId ? `<button class="apple" data-act="apple">${APPLE_LOGO}<span>Continue with Apple</span></button>` : ''}
        ${!account.email ? '' : landing.mailStep === 'ask' ? `<div class="mailbox">
            <input type="email" id="mail-addr" placeholder="Your email address" autocomplete="email" maxlength="254" value="${esc(mailTo)}">
            <button class="primary" data-act="mail-send">Email me a code</button></div>`
          : landing.mailStep === 'sent' ? `<div class="mailbox">
            <p>We've emailed a code to <b>${esc(mailTo)}</b>. Type it here, or open the link in the email.</p>
            <input type="text" id="mail-code" placeholder="6-digit code" inputmode="numeric" autocomplete="one-time-code" maxlength="7">
            <button class="primary" data-act="mail-code">Sign in</button>
            <button class="ghost" data-act="mail-back">Use a different address</button></div>`
          : `<button class="mail" data-act="mail">${MAIL_LOGO}<span>Continue with email</span></button>`}
      </div>
      ${landing.note ? `<p class="warn">${esc(landing.note)}</p>` : ''}
      <p class="muted small">No forms to fill in. Your games and stats, and any problem reports you choose to send,
        are stored for this trial. <a href="privacy.html" target="_blank" rel="noopener">What is stored about you</a></p>
    </div>`;
  // The app's own address, when the home page is elsewhere: signing in and nothing else.
  if (account.home && !account.front) {
    $app.innerHTML = `<div class="site door">
      <header class="site-head"><span class="brand">${BRAND}</span>
        <nav class="site-nav"><a href="${esc(account.home)}/">About Darts S.A.M</a></nav></header>
      <main><h1>Game on</h1>${card}</main>
    </div>`;
    googleButton();
    appleReady();
    return;
  }
  const gamesTitle = inWords(GAMES.length).replace(/^./, c => c.toUpperCase());
  $app.innerHTML = `<div class="site">
    ${siteHead()}
    <main>
    <div class="intro">
      <div>
        <h1>Every dart, scored by itself.</h1>
        <p class="lead">Point two or three ordinary webcams at the board and Darts S.A.M sees where each dart lands.
          No cameras? Tap the board or type your score on any phone, tablet or laptop.</p>
        ${card}
      </div>
      <figure class="shot">
        ${pic('game.webp', 'A game of 501 in Darts S.A.M: the scores beside the board', 1800, 1125, false, 'hero-shot')}
        <figcaption><b>Chalk &amp; Oche.</b> Each dart marked on the board with visit totals and checkout hints. Tap any picture to enlarge.</figcaption>
      </figure>
    </div>

    <a class="tally" id="tally" href="faq.html#numbers" hidden></a>

    <section id="ways">
      <h2>Two ways to play</h2>
      <table class="ways">
        <thead><tr><th></th><th>With webcams</th><th>Without cameras</th></tr></thead>
        <tbody>
          <tr><th>What you need</th><td>2 or 3 USB webcams plugged into a Mac, Windows or Linux PC by the board</td><td>Any phone, tablet, laptop or browser</td></tr>
          <tr><th>How you score</th><td>Darts are detected automatically and called out as they land</td><td>Tap the board where the dart landed, type scores on the keypad, or speak them</td></tr>
          <tr><th>Cost</th><td>Free, including all ${inWords(GAMES.length)} games and stats</td><td>Free, including all ${inWords(GAMES.length)} games and stats</td></tr>
          <tr><th>Screens</th><td>Show the scoreboard on any phone, tablet or TV signed in with the same account</td><td>Everything stays synced across your devices</td></tr>
        </tbody>
      </table>
      <p><button class="primary" data-act="download">Download for Mac, Windows or Linux</button> or read <a href="howto.html">how to get started</a> and <a href="autoscoring.html">how camera scoring works</a>.</p>
      <figure class="shot">${pic('cameras.webp', "Two webcams' pictures of a dartboard from either side, each with the wires it found drawn in green", 1600, 468)}
        <figcaption>Two webcams, one each side of the board, with the wires each one found drawn in green.</figcaption></figure>
    </section>

    <section id="looks">
      <h2>Made to read from the oche</h2>
      <p>${capsWords(THEMES.length)} board looks switch the whole app, plus full-screen Stage and TV views for a monitor or wall screen.</p>
      <div class="wthemes" role="group" aria-label="Preview theme">
        ${THEMES.map(t => `<button type="button" data-set-theme="${t.id}">${esc(t.name)}</button>`).join('')}
      </div>
      <div class="site-gallery">
        <figure class="shot">${pic('tv.webp', 'TV scoreboard view for a wall monitor', 1800, 1125)}
          <figcaption><b>TV view.</b> Big leg and visit numbers sized for a screen across the room.</figcaption></figure>
        <figure class="shot">${pic('stage.webp', 'Stage scoreboard layout', 1800, 1125)}
          <figcaption><b>Stage view.</b> Tournament strip with dart slots, averages and finish prompts.</figcaption></figure>
        <div class="shot wide">
          <figure class="shot">${pic('stats.webp', 'Player averages and match history chart', 1800, 1125)}
            <figcaption><b>Stats.</b> Three-dart averages, doubles percentage, checkouts and session trends.</figcaption></figure>
          <figure class="shot">${pic('game-phone.webp', 'Darts S.A.M keypad and scoreboard on a phone', 780, 1688)}
            <figcaption><b>On a phone.</b> One-hand scoring keypad and full board view.</figcaption></figure>
        </div>
      </div>
    </section>

    <section id="games">
      <h2>${gamesTitle} games ready to play</h2>
      <div class="site-glist">
        <div>
          <h3>Matches</h3>
          <p><a href="rules.html#x01">X01 (301 / 501 / 701)</a> · <a href="rules.html#cricket">Cricket</a> · <a href="rules.html#killer">Killer</a> · <a href="rules.html#gotcha">Gotcha</a></p>
        </div>
        <div>
          <h3>Practice &amp; training</h3>
          <p><a href="rules.html#clock">Around the Clock</a> · <a href="rules.html#bobs27">Bob's 27</a> · <a href="rules.html#c121">121 Checkout</a> · <a href="rules.html#shanghai">Shanghai</a> · <a href="rules.html#bermuda">Bermuda</a> · <a href="rules.html#rcheckout">Random Checkout</a> · <a href="rules.html#segment">Segment Training</a> · <a href="rules.html#d99">99 Darts</a> · <a href="rules.html#bullseye">Bullseye</a> · <a href="rules.html#countup">Count Up</a> · <a href="rules.html#random">Random Targets</a> · <a href="rules.html#free">Free Mode</a></p>
        </div>
      </div>
      <p><a href="rules.html">Rules for all ${inWords(GAMES.length)} games</a> · Includes a dartbot opponent, Career ladder and local knockouts.</p>
    </section>

    <section id="maker">
      <h2>Built by one player</h2>
      <p>I built Darts S.A.M in the UK to score games on my own board with spare webcams instead of paying a monthly subscription.
        It is <a href="opensource.html">open source under AGPL-3.0</a>, and you can read <a href="compare.html">how it compares with Autodarts and DartCounter</a>.</p>
      <p>Ready to throw? <button class="link" data-act="land-top">Sign in to play</button> or <a href="obs.html">set up an OBS stream overlay</a>.</p>
    </section>
    </main>
    ${siteFoot()}
  </div>`;
  wireLandingExtras();
  if (!account.front) { googleButton(); appleReady(); }
  askTally();
  // "Sign in" on the questions and the downloads leads here (./#signin): straight to the buttons
  if (location.hash === '#signin') document.getElementById('signin').scrollIntoView({ block: 'center' });
}
// Google's and Apple's own sign-in code, fetched from them only when the welcome page is shown.
const scripts = {};
const script = src => scripts[src] ??= new Promise((done, fail) => {
  const tag = document.createElement('script');
  tag.src = src;
  tag.onload = done;
  tag.onerror = () => { delete scripts[src]; tag.remove(); fail(); };
  document.head.append(tag);
});
// Google draws its own button.
function googleButton() {
  const box = document.getElementById('gbtn');
  const offline = () => { if (box.isConnected) box.innerHTML = '<p class="muted">Signing in needs the internet.</p>'; };
  if (!account.clientId) return navigator.onLine ? null : offline();  // the server has not said yet: drawn again when it has
  script('https://accounts.google.com/gsi/client').then(() => {
    if (!box.isConnected) return;
    window.google.accounts.id.initialize({ client_id: account.clientId, callback: r => signIn('google', { credential: r.credential }) });
    window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'continue_with', width: 280 });
  }, offline);
}
// Apple's opens a window of its own when the button is pressed, so it has to be ready before then.
function appleReady() {
  if (!account.appleId) return;
  script('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js').then(() =>
    window.AppleID.auth.init({ clientId: account.appleId, scope: 'name', redirectURI: location.origin, usePopup: true }), () => {});
}
export async function appleSignIn() {
  let r;
  try {
    r = await window.AppleID.auth.signIn();
  } catch (e) {
    if (e?.error === 'popup_closed_by_user') return;  // they changed their mind
    landing.note = window.AppleID ? 'Apple sign-in did not finish. Try again.' : 'Signing in needs the internet.';
    return renderLanding();
  }
  // Apple says the person's name only the first time they sign in to a site, and only to the page.
  signIn('apple', { credential: r.authorization.id_token, name: r.user?.name?.firstName ?? null });
}
// By email: they give their address, are sent a code and a link, and type the
// code here (the link does the same on whatever device it is opened on: see the end of this file).
export async function sendCode() {
  mailTo = document.getElementById('mail-addr').value.trim();
  if (!mailTo) return;
  landing.note = '';
  document.querySelector('[data-act="mail-send"]').disabled = true;  // one press, one email
  try {
    await account.sendCode(mailTo);
    landing.mailStep = 'sent';
  } catch (e) {
    landing.note = e.status ? e.message : 'Could not reach the site. Try again.';
  }
  if (screen !== 'landing') return;
  renderLanding();
  document.getElementById(landing.mailStep === 'sent' ? 'mail-code' : 'mail-addr')?.focus();
}
export async function signIn(provider, details) {
  landing.note = '';
  try {
    const had = store.get('owner', null);
    const how = await account.signIn(provider, details);
    landing.newcomer = how !== 'in';
    landing.mailStep = mailTo = '';  // the app opens: see createAccount above
    // New here: ask about a camera before the menu (see renderWelcome). Not when they came by
    // the link their cameras' computer showed: that has answered it, and opens the cameras.
    // Signed up without a name (by email): their name is asked first, whichever way they came.
    if (how === 'unnamed') store.set('unnamed', account.account.id);
    if (landing.newcomer && !pairing.code) store.set('newcomer', account.account.id);
    if (how === 'unnamed' || (landing.newcomer && !pairing.code)) renderWelcome();
    // someone else's games were cleared from this device: start again from what is saved
    if (had && had !== account.account.id) return location.reload();
    camScreen.startCal = '';  // signed in: their cameras find the board again (calibrateOnStart)
    liveLine?.close();  // it reconnects, now as this person: their cameras' darts come down it
    data.sync(true);
    tracker.flush();
  } catch (e) {
    landing.note = e.status || e.signedOut ? e.message : 'Could not reach the site. Try again.';  // refused, or not reached
    if (screen === 'landing') renderLanding();
  }
}
addEventListener('online', () => { if (screen === 'landing') account.load(); });  // the buttons can be drawn now
