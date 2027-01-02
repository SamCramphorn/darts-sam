// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The welcome page: the hosted version with nobody signed in, and signing in
// (Google, Apple, or a code sent by email).

import { LISTED_GAMES } from '../games/index.js';
import { buildBoard } from '../board.js';
import { pairing } from './cameras.js';
import { $app, SOURCE, THEMES, account, data, esc, goStore, liveLine, newDefaultsSignedIn, screen, setScreen, store, tracker } from '../app.js';
import { keepGoing, keptGoing, pageIn } from '../pairkeep.js';
import { renderWelcome } from './welcome.js';
import { showTvLogin } from './tvlogin.js';
import { getLang, langPickerHtml, localeFor, t, tp } from '../i18n.js';

// ---------- the welcome page ----------
// The hosted version's welcome page (account.locked: see account.js for when): what the app is,
// and the buttons to sign in with. There is no sign-up form: the first sign-in
// makes the account, called by the person's first name, with a player of that name.
// Kept in step with web/home.html: change one, change the other.

// A small number as it is written in a sentence: 8 -> "eight".
const inWords = n => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'][n] ?? String(n);
const capsWords = n => inWords(n).replace(/^./, c => c.toUpperCase());
const FACEBOOK_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.69.24 2.69.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.88v2.26h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z"/></svg>';
const APPLE_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>';
const MAIL_LOGO = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

// Getting about before signing in: the name leads back here, then the downloads, how to use it
// and how it compares. The foot of the page has the questions, the rules, autoscoring, OBS,
// what is new, open source and what is stored about you.
// The same lines are written out at the top and bottom of web/howto.html, web/faq.html, web/rules.html, web/download.html,
// web/releases.html, web/opensource.html, web/privacy.html, web/autoscoring.html, web/obs.html, web/compare.html and web/about.html: change one, change them all.
const SITE_PLACES = [['./', 'Home'], ['download.html', 'Download'], ['howto.html', 'How to'], ['compare.html', 'Compare'], ['rules.html', 'Rules'], ['faq.html', 'FAQ']];
const FOOT_PLACES = [['about.html', 'About'], ['faq.html', 'FAQ'], ['rules.html', 'Rules'], ['free-darts-scorer.html', 'Free online darts scorer'], ['autoscoring.html', 'How autoscoring works'],
  ['obs.html', 'OBS overlay'], ['releases.html', "What's new"], ['opensource.html', 'Open source']];
const BRAND = '<b class="wordmark">Darts S.A.M</b><span class="strap"><b>S</b>coring <b>A</b>ssisted <b>M</b>arker</span>';
const NAV_ICONS = '<svg class="nav-ico-menu" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 5h14M3 10h14M3 15h14"/></svg><svg class="nav-ico-close" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5l10 10M15 5 5 15"/></svg>';
const siteHead = () => `<header class="site-head"><a class="brand" href="./" data-act="land-home">${BRAND}</a>
      <div class="site-head-actions">${langPickerHtml()}<a href="./" class="go" data-act="land-top">${t('Sign in')}</a>
        <button type="button" class="nav-toggle" aria-expanded="false" aria-controls="site-nav" aria-label="${esc(t('Menu'))}">${NAV_ICONS}</button></div>
      <nav class="site-nav" id="site-nav" aria-label="Darts S.A.M">${SITE_PLACES.map(([href, name], i) => `<a href="${href}"${i === 0 ? ' aria-current="page"' : ''}>${t(name)}</a>`).join('')}</nav></header>`;
const siteFoot = () => `<footer class="site-foot">
      <p>${t('Darts S.A.M is free software under the {license}. Copyright © 2026 Sam Cramphorn. {source}.', {
        license: '<a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener">AGPL-3.0</a>',
        source: `<a href="${SOURCE}" target="_blank" rel="noopener">${t('The source code is on GitHub')}</a>`,
      })}</p>
      <p>${FOOT_PLACES.map(([href, name]) => `<a href="${href}">${t(name)}</a>`).join(' · ')} · <a href="privacy.html">${t('What is stored about you')}</a></p>
    </footer>`;

let tally = null;
function showTally() {
  const el = document.getElementById('tally');
  if (!el || !tally?.darts) return;
  const loc = localeFor(), n = v => v.toLocaleString(loc);
  const by = tally.users ? ' ' + t('by {players} players', { players: n(tally.users) }) : '';
  el.innerHTML = t('<b>{darts} darts</b> thrown across {games}{by} so far. See how it works.', {
    darts: n(tally.darts),
    games: `${n(tally.games)} ${tally.games === 1 ? t('game') : t('games')}`,
    by,
  });
  el.hidden = false;
  const hero = document.getElementById('tally-hero');
  if (hero) { hero.textContent = ' ' + t('{darts} darts thrown so far.', { darts: n(tally.darts) }); hero.hidden = false; }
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
let extrasAbort = null;
// The home page's one dealt moment: the games grid deals in as it scrolls into view (the same as the script in web/home.html).
// The tiles are hidden only once this has run (style.css .deal-on), so with no IntersectionObserver or reduced motion they are simply there.
function dealGames() {
  const grid = document.querySelector('.games-grid');
  if (!grid || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  grid.classList.add('deal-on');
  let called = false;
  new IntersectionObserver((es, o) => { called = true; if (es.some(e => e.isIntersecting)) { grid.classList.add('dealt'); o.disconnect(); } }, { threshold: 0.2 }).observe(grid);
  setTimeout(() => { if (!called) grid.classList.add('dealt'); }, 3000);  // an observer that never answers must not leave the tiles hidden
}
// The score cartoons, one at a time (the same as the script in web/home.html).
function wireClips(signal) {
  const box = document.querySelector('.fun-carousel');
  if (box) {
    const clips = [...box.querySelectorAll('video')], still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let at = 0;
    const go = step => {
      at = (at + step + clips.length) % clips.length;
      clips[at].scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'nearest', inline: 'start' });
    };
    box.querySelector('.fun-prev').addEventListener('click', () => go(-1));
    box.querySelector('.fun-next').addEventListener('click', () => go(1));
    box.addEventListener('keydown', e => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step && e.target.tagName !== 'VIDEO') { e.preventDefault(); go(step); }
    });
    // Only the clip in view plays, and only while the carousel is on screen. Sound is on by default; a browser that
    // won't play sound before the visitor has done something gets it muted, and the first click or key turns it on.
    let shown = false, blocked = false;
    const play = () => clips.forEach((v, i) => {
      if (!shown || i !== at) return v.pause();
      if (!still) v.play().catch(e => {
        if (e.name !== 'NotAllowedError' || v.muted) return;
        blocked = v.muted = true;
        v.play().catch(() => {});
      });
    });
    const unblock = () => {
      if (!blocked) return;
      blocked = false;
      clips.forEach(v => { v.muted = false; });
      play();
    };
    ['pointerup', 'keydown'].forEach(type => document.addEventListener(type, unblock, { capture: true, signal }));
    const inView = (root, fn) => new IntersectionObserver(es => es.forEach(fn), { root, threshold: 0.6 });
    const slides = inView(box.querySelector('.fun-clips'), ({ target, isIntersecting }) => {
      if (isIntersecting) { at = clips.indexOf(target); play(); }
    });
    clips.forEach(v => slides.observe(v));
    inView(null, ({ isIntersecting }) => { shown = isIntersecting; play(); }).observe(box);
  }
}
function wireLandingExtras() {
  extrasAbort?.abort();
  extrasAbort = new AbortController();
  const { signal } = extrasAbort;
  wireClips(signal);
  const site = document.querySelector('.site');
  const siteHeadEl = site?.querySelector('.site-head');
  const navBtn = siteHeadEl?.querySelector('.nav-toggle');
  const navEl = siteHeadEl?.querySelector('.site-nav');
  if (site && navBtn && navEl) {
    const headGo = siteHeadEl.querySelector('a.go');
    if (!navEl.querySelector('.site-nav-foot')) {
      const foot = document.createElement('div');
      foot.className = 'site-nav-foot';
      if (headGo) {
        const go = document.createElement('a');
        go.className = 'site-nav-go';
        go.href = headGo.getAttribute('href') || './';
        if (headGo.dataset.act) go.dataset.act = headGo.dataset.act;
        go.textContent = headGo.textContent;
        foot.append(go);
      }
      foot.insertAdjacentHTML('beforeend', langPickerHtml());
      navEl.append(foot);
    }
    const setNavOpen = open => {
      navEl.classList.toggle('open', open);
      navBtn.setAttribute('aria-expanded', String(open));
      navBtn.setAttribute('aria-label', open ? t('Close') : t('Menu'));
    };
    navBtn.addEventListener('click', () => setNavOpen(!navEl.classList.contains('open')), { signal });
    navEl.addEventListener('click', e => { if (e.target.closest('a')) setNavOpen(false); }, { signal });
    document.addEventListener('click', e => {
      if (navEl.classList.contains('open') && !navEl.contains(e.target) && !navBtn.contains(e.target)) setNavOpen(false);
    }, { signal });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && navEl.classList.contains('open')) { setNavOpen(false); navBtn.focus(); }
    }, { signal });
    const updateNavPin = () => {
      if (!site.isConnected) { extrasAbort?.abort(); return; }
      const pin = innerWidth <= 760 && siteHeadEl.getBoundingClientRect().bottom <= 0;
      if (pin === site.classList.contains('nav-pinned')) return;
      siteHeadEl.style.minHeight = pin ? `${siteHeadEl.offsetHeight}px` : '';
      site.classList.toggle('nav-pinned', pin);
      if (navEl.classList.contains('open')) setNavOpen(false);
    };
    let navRaf = 0;
    const onNavScroll = () => {
      if (navRaf) return;
      navRaf = requestAnimationFrame(() => { navRaf = 0; updateNavPin(); });
    };
    addEventListener('scroll', onNavScroll, { passive: true, signal });
    site.addEventListener('scroll', onNavScroll, { passive: true, signal });
    addEventListener('resize', updateNavPin, { passive: true, signal });
    updateNavPin();
  }

  site?.addEventListener('click', e => {
    const img = e.target.closest('.shot img');
    if (!img) return;
    if (!zoomBox) {
      zoomBox = document.body.appendChild(document.createElement('div'));
      zoomBox.className = 'shot-zoom';
      zoomBox.setAttribute('role', 'dialog');
      zoomBox.setAttribute('aria-modal', 'true');
      zoomBox.innerHTML = `<button type="button" class="btn">${t('Close')}</button><img alt=""><p></p>`;
      zoomBox.addEventListener('keydown', ev => { if (ev.key === 'Escape') zoomBox.hidden = true; });
      zoomBox.addEventListener('click', ev => { if (ev.target === zoomBox || ev.target.closest('button')) zoomBox.hidden = true; });
    }
    const zImg = zoomBox.querySelector('img');
    zImg.src = img.currentSrc || img.src;
    zImg.alt = img.alt || '';
    zoomBox.querySelector('p').textContent = img.closest('figure')?.querySelector('figcaption')?.textContent || img.alt || '';
    zoomBox.hidden = false;
  }, { signal });

  const heroWrap = site?.querySelector('.hero-video');
  const heroVid = heroWrap?.querySelector('video'), heroBtn = heroWrap?.querySelector('.hero-play');
  if (heroVid && heroBtn) {
    heroVid.controls = false;
    heroBtn.addEventListener('click', async () => {
      heroVid.controls = true;
      if (heroVid.error) heroVid.load();
      try { await heroVid.play(); } catch { heroBtn.hidden = false; }
    }, { signal });
    heroVid.addEventListener('play', () => { heroBtn.hidden = true; heroVid.controls = true; }, { signal });
    heroVid.addEventListener('ended', () => { heroBtn.hidden = false; }, { signal });
  }
}

export function renderLanding() {
  setScreen('landing');
  if (!account.front && location.hash === '#/tv-login' && account.features.includes('tvLogin')) {
    return showTvLogin(signIn, landing.note);
  }
  const pic = (file, alt, w, h, lazy = true, id = '') =>
    `<img${id ? ` id="${id}"` : ''} src="shots/${file}" alt="${alt}" width="${w}" height="${h}"${lazy ? ' loading="lazy"' : ''}>`;
  // The home page at an address of its own (account.front) has no signing in: it sends people to the app's.
  document.documentElement.toggleAttribute('data-front', account.front);  // no "Install" bar there either (style.css)
  if (account.front && location.hash === '#signin') return location.replace(account.app + '/#signin');
  // The top of the page, as on web/home.html. On the app's own address only the sign-in card shows: signing in happens there.
  const hero = `<div class="acts"${account.front ? ' id="signin"' : ''}>
        <button class="btn primary" data-act="land-top">${t('Open the app')}</button>
      <button class="ghost" data-act="practice-demo">${t('No board? Try the demo')}</button>
        <a class="btn" href="download.html">${t('Download for webcam scoring')}</a>
      </div>
      <p class="muted small">${t('Phone camera scoring is in Beta.')} ${t('Free, no adverts, open source. Open the app and play straight away; sign in with Google, Apple or an email code to keep your games and stats.')}
        <a href="privacy.html">${t('What is stored about you')}</a>.<span id="tally-hero" hidden></span></p>`;
  const card = account.front ? ''
    : `<div class="signin-box" id="signin">
      <h2>${t('Sign in to keep your games and stats. It\'s free.')}</h2>
      <div class="signin">
        <div id="gbtn"></div>
        ${account.facebookId ? `<button class="facebook" data-act="facebook">${FACEBOOK_LOGO}<span>${t('Continue with Facebook')}</span></button>` : ''}
        ${account.appleId ? `<button class="apple" data-act="apple">${APPLE_LOGO}<span>${t('Continue with Apple')}</span></button>` : ''}
        ${!account.email ? '' : landing.mailStep === 'ask' ? `<div class="mailbox">
            <input type="email" id="mail-addr" placeholder="${esc(t('Your email address'))}" autocomplete="email" maxlength="254" value="${esc(mailTo)}">
            <button class="primary" data-act="mail-send">${t('Email me a code')}</button></div>`
          : landing.mailStep === 'sent' ? `<div class="mailbox">
            <p>${t('We\'ve emailed a code to {addr}. Type it here, or open the link in the email.', { addr: `<b>${esc(mailTo)}</b>` })}</p>
            <input type="text" id="mail-code" placeholder="${esc(t('6-digit code'))}" inputmode="numeric" autocomplete="one-time-code" maxlength="7">
            <button class="primary" data-act="mail-code">${t('Sign in')}</button>
            <button class="ghost" data-act="mail-back">${t('Use a different address')}</button></div>`
          : `<button class="mail" data-act="mail">${MAIL_LOGO}<span>${t('Continue with email')}</span></button>`}
      </div>
      ${landing.note ? `<p class="warn">${esc(landing.note)}</p>` : ''}
      <button class="ghost" data-act="practice-demo">${t('No board? Try the demo')}</button>
      <p class="guest-go"><button class="ghost" data-act="guest-play">${account.guest && (store.get('players', []).length || store.get('match', null)) ? t('Carry on without signing in') : t('Play without signing in')}</button></p>
      <p class="muted small">${t('No forms to fill in. Your games and stats, and any problem reports you choose to send, are stored for this trial. Without signing in, your games stay on this device.')} <a href="privacy.html" target="_blank" rel="noopener">${t('What is stored about you')}</a></p>
    </div>`;
  // The app's own address, when the home page is elsewhere: signing in and nothing else.
  if (account.home && !account.front) {
    $app.innerHTML = `<div class="site door">
      <header class="site-head"><span class="brand">${BRAND}</span>
        <div class="site-head-actions">${langPickerHtml()}</div>
        <nav class="site-nav"><a href="${esc(account.home)}/">${t('About Darts S.A.M')}</a></nav></header>
      <main><h1>${t('Game on')}</h1>${card}</main>
    </div>`;
    googleButton();
    appleReady();
    facebookReady();
    return;
  }
  // The games, in the order of web/home.html's grid; each tile goes to its rules (the anchors there are the game ids).
  const GRID_ORDER = ['x01', 'cricket', 'killer', 'gotcha', 'aussie-rules', 'football-soccer', 'english-cricket', 'baseball', 'golf', 'snooker', 'bowling', 'curling', 'sumo', 'petanque', 'clock', 'bobs27', 'c121', 'shanghai', 'bermuda', 'rcheckout', 'segment', 'd99', 'bullseye', 'countup', 'random', 'free'];
  const gameTiles = GRID_ORDER.map(id => LISTED_GAMES.find(g => g.id === id)).filter(Boolean).map((g, i) =>
    `<a class="gt${g.kind === 'match' ? ' m' : ''}" href="rules.html#${g.id}" style="--i:${i}"><i>${String(i + 1).padStart(2, '0')}</i>${g.id === 'x01' ? 'X01 (301 / 501 / 701)' : t(g.name)}</a>`).join('');
  const themesNum = getLang() === 'en' ? capsWords(THEMES.length) : THEMES.length;
  const gamesNumCap = getLang() === 'en' ? capsWords(LISTED_GAMES.length) : LISTED_GAMES.length;
  const gamesNumLow = getLang() === 'en' ? inWords(LISTED_GAMES.length) : LISTED_GAMES.length;
  $app.innerHTML = `<div class="site">
    ${siteHead()}
    <main>
    <section class="hero-a">
      <div class="hero-copy">
        <h1 class="hero-title">${t('Free darts scorer, in your browser')}</h1>
        <p class="lead">${t('Tap the board where each dart landed, or switch on webcam scoring with two or three ordinary webcams and let it call the score. {n} games, no adverts, open source.', { n: gamesNumCap })}</p>
        ${account.front ? hero : ''}
        ${card}
      </div>
      <figure class="hero-media">
        <div class="hero-video">
          <video poster="shots/live-checkout-poster.webp" width="1260" height="960" controls playsinline preload="metadata" aria-label="${esc(t('Video of a real three-camera 121 checkout on Darts S.A.M: real dartboard on the left, iPad on the right scoring each dart automatically with checkout zoom and a live camera close-up'))}">
            <source src="shots/live-checkout.webm" type='video/webm; codecs="vp9, opus"' media="(max-width: 900px)">
            <source src="shots/live-checkout.mp4" type="video/mp4">
          </video>
          <button type="button" class="hero-play" aria-label="${esc(t('Play 3-camera 121 checkout video'))}"><svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true"><path d="M7.5 4.2v15.6a1 1 0 0 0 1.52.85l12.2-7.8a1 1 0 0 0 0-1.7L9.02 3.35A1 1 0 0 0 7.5 4.2Z" fill="currentColor"/></svg></button>
        </div>
        <figcaption>${t('Real 3-camera 121 checkout — or tap the board with no cameras.')}</figcaption>
      </figure>
    </section>

    <a class="tally" id="tally" href="faq.html#numbers" hidden></a>

    <section id="ways" class="scr">
      <div class="scr-head"><h2>${t('Two ways to play')}</h2>
      <p class="lead">${t('Start with taps. Add cameras when you want your hands free.')}</p></div>
      <div class="ways-a">
        <div class="way-card">
          ${pic('game.webp', esc(t('The score screen of Darts S.A.M on a computer: a 501 game with the dartboard beside it, ready to tap where each dart landed')), 1800, 1125)}
          <h3>${t('Tap the board')}</h3>
          <p>${t('Any phone, tablet, laptop or browser, with nothing to install. Tap where each dart landed, type scores on the keypad, or speak them. Everything stays synced across your devices.')}</p>
          <button class="btn primary" data-act="land-top">${t('Open the app')}</button>
        </div>
        <div class="way-card">
          ${pic('camera.webp', esc(t("One webcam's picture of a dartboard, with the wires it found drawn in green. Wires, shadows and flights still fool it now and then, so expect to tune it for your own board.")), 1280, 720)}
          <h3>${t('Add webcams')}</h3>
          <p>${t('Two or three USB webcams plugged into a Mac, Windows or Linux PC by the board. Darts are detected automatically and called out as they land, and the scoreboard shows on any phone, tablet or TV signed in with the same account.')}</p>
          <button class="btn" data-act="download">${t('Download for webcam scoring')}</button>
        </div>
      </div>
      <h3 class="steps-h">${t('Setting up the cameras')}</h3>
      <ol class="steps-a">
        <li>${t('Open <b>Cameras</b> with two or three webcams plugged in.')}</li>
        <li>${t('Take the darts out of the board.')}</li>
        <li>${t('Press <b>Find the board</b> for each camera.')}</li>
        <li>${t('Tap anywhere in the <b>20</b> so Darts S.A.M fits every wire.')}</li>
      </ol>
      <p class="steps-note">${t('Scoring real darts works, but wires, shadows and flights still fool it now and then, so expect to tune it for your own board.')} <a href="download.html">${t('Download for Mac, Windows and Linux')}</a> · <a href="autoscoring.html">${t('How autoscoring works')}</a></p>
    </section>

    <section id="fun" class="scr">
      <div class="scr-head"><h2>${t('Hit a ton, get a show')}</h2>
      <p class="lead">${t('Coming soon, including bowling-like animations: a short cartoon after a big score. It stays off unless you switch it on.')}</p></div>
      <div class="fun-carousel">
      <button type="button" class="btn fun-prev" aria-label="${esc(t('Previous clip'))}">&#8249;</button>
      <div class="fun-clips" tabindex="0">
      <video src="shots/clip-100.mp4" poster="shots/clip-100.png" width="640" height="360" loop playsinline controls preload="none" aria-label="${esc(t('Cartoon of a dart lifting a barbell weighted with two tons, for a score of 100'))}"></video>
      <video src="shots/clip-150.mp4" poster="shots/clip-150.png" width="640" height="360" loop playsinline controls preload="none" aria-label="${esc(t('Cartoon of three bulls charging in, for a score of 150'))}"></video>
      <video src="shots/clip-170.mp4" poster="shots/clip-170.png" width="640" height="360" loop playsinline controls preload="none" aria-label="${esc(t('Cartoon of a dart in a boat reeling in a huge fish, for a score of 170'))}"></video>
      <video src="shots/clip-180.mp4" poster="shots/clip-180.png" width="640" height="360" loop playsinline controls preload="none" aria-label="${esc(t('Cartoon of three darts dancing under confetti, for a score of 180'))}"></video>
      </div>
      <button type="button" class="btn fun-next" aria-label="${esc(t('Next clip'))}">&#8250;</button>
    </div>
    </section>

    <section id="live" class="scr scr-split">
      <div class="scr-text">
        <h2>${t('Live on your phone too')}</h2>
        <p class="lead">${t('Every phone or tablet signed into your account follows the same match in real time.')}</p>
        <ul class="notes">
          <li>${t('<b>Always in sync.</b> Throw on cameras or tap on one device and watch the score update on every screen in the room.')}</li>
          <li>${t('<b>Match stats at the finish.</b> Leg summary with achievements earned, three-dart and first-nine averages, and checkout rate.')}</li>
        </ul>
      </div>
      <div class="shot-phones">
        ${pic('live-win.webp', esc(t('Darts S.A.M on a phone at the end of a leg, showing the win banner, achievement earned and full match stats')), 860, 1930)}
      </div>
    </section>

    <section id="looks" class="scr scr-split">
      <div class="scr-text">
        <h2>${t('{n} themes and a TV view', { n: themesNum })}</h2>
        <p class="lead">${t('{n} themes restyle the whole app, alongside a full-screen TV view for a monitor or wall screen.', { n: themesNum })}</p>
        <ul class="notes">
          <li>${t('<b>Soft-tip Arcade · TV view.</b> Big leg and visit numbers sized for a screen across the room.')}</li>
          <li>${t('<b>Stage Night.</b> High-contrast scores, dart slots and checkout prompts.')}</li>
          <li>${t('<b>League Scoresheet · Stats.</b> Three-dart averages by leg and by day, trebles and doubles, and where every dart landed.')}</li>
          <li>${t('<b>Classic · on a phone.</b> A game of Cricket laid out for one-hand scoring.')}</li>
        </ul>
      </div>
      <div class="looks-grid">
        ${pic('tv.webp', esc(t('TV view in the Soft-tip Arcade theme, showing the board above the scoreboard strip')), 1800, 1125).replace('<img', '<img class="lg-tv"')}
        ${pic('stage.webp', esc(t('501 on a finish in the Stage Night theme')), 1800, 1125).replace('<img', '<img class="lg-stage"')}
        ${pic('stats.webp', esc(t('Player averages by leg and by day, trebles and doubles, and where every dart landed in the League Scoresheet theme')), 1800, 1125).replace('<img', '<img class="lg-stats"')}
        ${pic('game-phone.webp', esc(t('Cricket on a phone in the Classic theme')), 780, 1560).replace('<img', '<img class="lg-phone"')}
      </div>
    </section>

    <section id="games" class="scr">
      <div class="scr-head"><h2>${t('{n} games ready to play', { n: gamesNumCap })}</h2>
      <p class="keys"><span class="key m">${t('Matches')}</span> <span class="key">${t('Practice &amp; training')}</span></p></div>
      <div class="games-grid">${gameTiles}</div>
      <p class="games-note"><a href="rules.html">${t('Rules for all {n} games', { n: gamesNumLow })}</a> · ${t('Includes a dartbot opponent and local knockouts.')}</p>
    </section>

    <section id="maker" class="scr scr-split scr-maker">
      <div class="scr-text">
        <h2>${t('Who made it')}</h2>
        <p class="maker-line">${t('Built by Sam Cramphorn, a 40 average home casual darts player who is sick of paying for subscriptions!')}</p>
        <p>${t('The code is open source under AGPL-3.0, and {repo}. See {compare}.', {
          repo: `<a href="${SOURCE}" target="_blank" rel="noopener">${t('the repository is on GitHub')}</a>`,
          compare: `<a href="compare.html">${t('how it compares with other darts scorers')}</a>`,
        })}</p>
      </div>
      <figure class="maker-photo"><img src="shots/sam.webp" alt="" width="900" height="1200" loading="lazy"></figure>
    </section>
    </main>
    ${siteFoot()}
  </div>`;
  wireLandingExtras();
  const heroBoard = document.getElementById('hero-board');
  if (heroBoard) buildBoard(heroBoard);  // display only: no onHit
  dealGames();
  if (!account.front) { googleButton(); appleReady(); facebookReady(); }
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
// The maker's code didn't come: no connection, or something on this device (a blocker) stops it.
const noScript = () => t('That sign-in button didn\'t load. Check your connection or ad blocker, or use Continue with email.');
// Google draws its own button.
function googleButton() {
  const box = document.getElementById('gbtn');
  const say = words => { if (box.isConnected) box.innerHTML = `<p class="muted">${words}</p>`; };
  if (!account.clientId) return navigator.onLine ? null : say(t('Signing in needs the internet.'));  // the server has not said yet: drawn again when it has
  script('https://accounts.google.com/gsi/client').then(() => {
    if (!box.isConnected) return;
    window.google.accounts.id.initialize({ client_id: account.clientId, callback: r => signIn('google', { credential: r.credential }) });
    window.google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'continue_with', width: 280 });
  }, () => say(noScript()));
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
    landing.note = window.AppleID ? t('Apple sign-in did not finish. Try again.') : noScript();
    return renderLanding();
  }
  // Apple says the person's name only the first time they sign in to a site, and only to the page.
  signIn('apple', { credential: r.authorization.id_token, name: r.user?.name?.firstName ?? null });
}
// Facebook's login window is opened by the press, so its code is fetched and set up ahead, as Apple's is.
function facebookReady() {
  if (!account.facebookId) return;
  script('https://connect.facebook.net/en_US/sdk.js').then(() =>
    window.FB.init({ appId: account.facebookId, version: 'v21.0', cookie: false, xfbml: false }), () => {});
}
export async function facebookSignIn() {
  let r;
  try {
    r = await new Promise(done => window.FB.login(done, { scope: 'public_profile' }));
  } catch (e) {
    landing.note = noScript();  // the SDK never loaded
    return renderLanding();
  }
  if (!r?.authResponse?.accessToken) {
    if (r?.status === 'not_authorized' || !r?.status || r.status === 'unknown') return;  // they closed it or said no
    landing.note = t('Facebook sign-in did not finish. Try again.');
    return renderLanding();
  }
  signIn('facebook', { credential: r.authResponse.accessToken });
}
// Opened at Online's address, or the tournaments', and asked to sign in first: that is where they were going.
function noteGoing() {
  const page = pageIn(location.hash);
  if (page && !keptGoing(goStore, Date.now())) keepGoing(goStore, { page }, Date.now());
}
// By email: they give their address, are sent a code and a link, and type the
// code here (the link does the same on whatever device it is opened on: see the end of this file).
export async function sendCode() {
  noteGoing();
  mailTo = document.getElementById('mail-addr').value.trim();
  if (!mailTo) return;
  landing.note = '';
  document.querySelector('[data-act="mail-send"]').disabled = true;  // one press, one email
  try {
    await account.sendCode(mailTo);
    landing.mailStep = 'sent';
  } catch (e) {
    landing.note = e.status ? e.message : t('Could not reach the site. Try again.');
  }
  if (screen !== 'landing') return;
  renderLanding();
  document.getElementById(landing.mailStep === 'sent' ? 'mail-code' : 'mail-addr')?.focus();
}
export async function signIn(provider, details) {
  landing.note = '';
  try {
    const had = store.get('owner', null);
    noteGoing();
    const going = !!keptGoing(goStore, Date.now()), was = goStore.getItem('going');  // now: signed in, the app opens and uses it up
    const how = await account.signIn(provider, details);
    landing.newcomer = how !== 'in';
    newDefaultsSignedIn(landing.newcomer);
    landing.mailStep = mailTo = '';  // the app opens: see createAccount above
    // New here: ask about a camera before the menu (see renderWelcome). Not when they came by
    // the link their cameras' computer showed: that has answered it, and opens the cameras.
    // Signed up without a name (by email): their name is asked first, whichever way they came.
    // Nor when they were on their way somewhere (a friend's invite, a tournament): a name, and they are there.
    if (how === 'unnamed') { store.set('unnamed', account.account.id); if (going) goStore.setItem('going', was); }
    const askCamera = landing.newcomer && !pairing.code && !going;
    if (askCamera) store.set('newcomer', account.account.id);
    // someone else's games were cleared from this device: start again from what is saved (a question still to be
    // answered is asked then: begin, app.js)
    if (had && had !== account.account.id) {
      await window.caches?.delete('dartssam-data').catch(() => {});  // their stats, kept for offline
      return location.reload();
    }
    if (how === 'unnamed' || askCamera) renderWelcome();
    liveLine?.close();  // it reconnects, now as this person: their cameras' darts come down it
    data.sync(true);
    tracker.flush();
  } catch (e) {
    landing.note = e.status || e.signedOut ? e.message : t('Could not reach the site. Try again.');  // refused, or not reached
    if (screen === 'landing') renderLanding();
  }
}
addEventListener('online', () => { if (screen === 'landing') account.load(); });  // the buttons can be drawn now
