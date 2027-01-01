// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Shared helpers for the public site pages (.site):
// 1. Discreet language picker (.lang-pick) in header and mobile drawer
// 2. Mobile navigation drawer (.nav-toggle + .site-nav), pinned top-right on scroll
// 3. Click-to-enlarge lightbox on screenshots (.shot img)
// 4. Sticky "On this page" / "Versions" table of contents with scrollspy
//    (shown on the right rail >= 1020px and as a sticky bar < 1020px).

(() => {
  const site = document.querySelector('.site');
  const main = site?.querySelector('main');
  if (!site || !main) return;

  // 0. What is about an unreleased feature shows once the app here was told it is on (account.js, 'features')
  try {
    const on = JSON.parse(localStorage.getItem('features')) ?? [];
    for (const el of main.querySelectorAll('[data-feature]')) el.hidden = !on.includes(el.dataset.feature);
  } catch { /* they stay hidden */ }

  // 1. Discreet language picker (.lang-pick)
  const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['it', 'Italiano'], ['nl', 'Nederlands'], ['ja', '日本語']];
  const LANG_IDS = new Set(LANGS.map(([id]) => id));
  const normLang = code => {
    if (!code) return null;
    const base = String(code).trim().toLowerCase().replace('_', '-').split('-')[0];
    return LANG_IDS.has(base) ? base : null;
  };
  let activeLang = (() => {
    try {
      const s = JSON.parse(localStorage.getItem('settings'));
      const fromSet = normLang(s?.lang);
      if (fromSet) return fromSet;
    } catch { /* ignore */ }
    try {
      const fromStore = normLang(localStorage.getItem('lang'));
      if (fromStore) return fromStore;
    } catch { /* ignore */ }
    const list = navigator.languages?.length ? navigator.languages : (navigator.language ? [navigator.language] : []);
    for (const c of list) { const id = normLang(c); if (id) return id; }
    return 'en';
  })();
  document.documentElement.lang = activeLang;
  const makeLangPick = () => {
    const wrap = document.createElement('span');
    wrap.className = 'lang-pick';
    wrap.innerHTML = `<svg class="lang-ico" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="7.5"/><ellipse cx="10" cy="10" rx="3.5" ry="7.5"/><path d="M2.8 10h14.4"/></svg><select data-choose-lang aria-label="Language">${
      LANGS.map(([id, label]) => `<option value="${id}"${id === activeLang ? ' selected' : ''}>${label}</option>`).join('')
    }</select><svg class="lang-chev" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 4.5 3 3 3-3"/></svg>`;
    return wrap;
  };
  const siteHead = site.querySelector('.site-head');
  const headActions = siteHead?.querySelector('.site-head-actions');
  if (headActions && !headActions.querySelector('.lang-pick')) {
    const headGo = headActions.querySelector('a.go');
    if (headGo) headGo.before(makeLangPick());
    else headActions.prepend(makeLangPick());
  }
  let i18nMod = null;
  const translateChrome = async lang => {
    if (lang === 'en' && !i18nMod) return;
    if (!i18nMod) i18nMod = await import('./i18n.js').catch(() => null);
    if (!i18nMod) return;
    await i18nMod.loadLang(lang);
    if (lang !== activeLang) return;  // another was picked while this one was fetched
    i18nMod.setLang(lang, { persist: false });
    const tr = el => {
      if (!el.dataset.en) el.dataset.en = el.textContent;
      el.textContent = lang === 'en' ? el.dataset.en : i18nMod.t(el.dataset.en);
    };
    site.querySelectorAll('.site-nav a, .site-head a.go, .site-subtabs a, .site-foot a').forEach(tr);
    site.querySelectorAll('[data-choose-lang]').forEach(sel => sel.setAttribute('aria-label', i18nMod.t('Language')));
    const tocHead = site.querySelector('.site-toc-head');
    if (tocHead) tr(tocHead);
    const tocKicker = site.querySelector('.site-toc-kicker');
    if (tocKicker) tr(tocKicker);
  };
  const setSiteLang = lang => {
    activeLang = normLang(lang) || 'en';
    document.documentElement.lang = activeLang;
    try { localStorage.setItem('lang', activeLang); } catch { /* ignore */ }
    try {
      const raw = localStorage.getItem('settings');
      if (raw) {
        const s = JSON.parse(raw);
        if (s && typeof s === 'object' && s.lang !== activeLang) {
          s.lang = activeLang;
          localStorage.setItem('settings', JSON.stringify(s));
        }
      }
    } catch { /* ignore */ }
    site.querySelectorAll('[data-choose-lang]').forEach(sel => { sel.value = activeLang; });
    translateChrome(activeLang);
  };
  site.addEventListener('change', e => {
    if (e.target.dataset?.chooseLang !== undefined) setSiteLang(e.target.value);
  });
  if (activeLang !== 'en') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => translateChrome(activeLang));
    else queueMicrotask(() => translateChrome(activeLang));
  }

  // 2. Mobile nav drawer (.nav-toggle + .site-nav), pinned top-right on scroll
  const navBtn = document.querySelector('.nav-toggle');
  const navEl = document.querySelector('.site-nav');
  let setNavOpen = () => {};
  if (navBtn && navEl) {
    if (!navBtn.querySelector('svg')) {
      navBtn.setAttribute('aria-label', navBtn.textContent.trim() || 'Menu');
      navBtn.innerHTML = '<svg class="nav-ico-menu" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 5h14M3 10h14M3 15h14"/></svg><svg class="nav-ico-close" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 5l10 10M15 5 5 15"/></svg>';
    }
    const subtabs = main.querySelector('.site-subtabs');
    const curParent = navEl.querySelector('a[aria-current]');
    if (subtabs && curParent) {
      const subWrap = document.createElement('div');
      subWrap.className = 'site-nav-sub';
      // a sub-page that the drawer already lists (Rules, FAQ) is not repeated; its own link is marked as the current one instead
      const have = new Map([...navEl.querySelectorAll('a')].map(a => [a.getAttribute('href'), a]));
      for (const a of subtabs.querySelectorAll('a')) {
        const dup = have.get(a.getAttribute('href'));
        if (!dup) subWrap.append(a.cloneNode(true));
        else if (a.hasAttribute('aria-current') && dup !== curParent) { curParent.removeAttribute('aria-current'); dup.setAttribute('aria-current', 'page'); }
      }
      if (subWrap.children.length) curParent.after(subWrap);
    }
    const headGo = siteHead?.querySelector('a.go');
    let navGo = null;
    if (!navEl.querySelector('.site-nav-foot')) {
      const foot = document.createElement('div');
      foot.className = 'site-nav-foot';
      if (headGo) {
        navGo = document.createElement('a');
        navGo.className = 'site-nav-go';
        foot.append(navGo);
      }
      foot.append(makeLangPick());
      navEl.append(foot);
    }
    const syncGo = () => {
      if (!navGo || !headGo) return;
      navGo.href = headGo.getAttribute('href') || './';
      if (headGo.dataset.en) navGo.dataset.en = headGo.dataset.en;
      navGo.textContent = headGo.textContent;
    };
    syncGo();
    setNavOpen = open => {
      if (open) syncGo();
      navEl.classList.toggle('open', open);
      navBtn.setAttribute('aria-expanded', String(open));
      navBtn.setAttribute('aria-label', open ? 'Close' : 'Menu');
      if (open) {
        const openToc = site.querySelector('.site-toc.open');
        if (openToc) {
          openToc.classList.remove('open');
          openToc.querySelector('.site-toc-btn')?.setAttribute('aria-expanded', 'false');
        }
      }
    };
    navBtn.addEventListener('click', () => setNavOpen(!navEl.classList.contains('open')));
    navEl.addEventListener('click', e => { if (e.target.closest('a')) setNavOpen(false); });
    document.addEventListener('click', e => {
      if (navEl.classList.contains('open') && !navEl.contains(e.target) && !navBtn.contains(e.target)) setNavOpen(false);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && navEl.classList.contains('open')) { setNavOpen(false); navBtn.focus(); }
    });
    const updateNavPin = () => {
      const pin = innerWidth <= 760 && !!siteHead && siteHead.getBoundingClientRect().bottom <= 0;
      if (pin === site.classList.contains('nav-pinned')) return;
      if (siteHead) siteHead.style.minHeight = pin ? `${siteHead.offsetHeight}px` : '';
      site.classList.toggle('nav-pinned', pin);
      if (navEl.classList.contains('open')) setNavOpen(false);
    };
    let navRaf = 0;
    const onNavScroll = () => {
      if (navRaf) return;
      navRaf = requestAnimationFrame(() => { navRaf = 0; updateNavPin(); });
    };
    addEventListener('scroll', onNavScroll, { passive: true });
    site.addEventListener('scroll', onNavScroll, { passive: true });
    addEventListener('resize', updateNavPin, { passive: true });
    updateNavPin();
  }

  // 2. Click-to-enlarge screenshot lightbox
  let zoomBox = null;
  const closeZoom = () => {
    if (!zoomBox) return;
    zoomBox.hidden = true;
    zoomBox.querySelector('img').src = '';
  };
  site.addEventListener('click', e => {
    const img = e.target.closest('.shot img');
    if (!img) return;
    if (!zoomBox) {
      zoomBox = document.body.appendChild(document.createElement('div'));
      zoomBox.className = 'shot-zoom';
      zoomBox.setAttribute('role', 'dialog');
      zoomBox.setAttribute('aria-modal', 'true');
      zoomBox.innerHTML = '<button type="button" class="btn">Close</button><img alt=""><p></p>';
      zoomBox.addEventListener('click', ev => { if (ev.target === zoomBox || ev.target.closest('button')) closeZoom(); });
      document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeZoom(); });
    }
    const zImg = zoomBox.querySelector('img');
    zImg.src = img.currentSrc || img.src;
    zImg.alt = img.alt || '';
    zoomBox.querySelector('p').textContent = img.closest('figure')?.querySelector('figcaption')?.textContent || img.alt || '';
    zoomBox.hidden = false;
  });

  // 3. Table of contents (skip on the front/home page)
  if (document.body.hasAttribute('data-front') || main.hasAttribute('data-no-toc')) return;
  const jump = main.querySelector('.jump');
  let entries;
  if (jump) {
    entries = [...jump.querySelectorAll('a[href^="#"]')].filter(a => !a.closest('[hidden]')).map(a => {
      const id = a.getAttribute('href').slice(1);
      const target = id ? document.getElementById(id) : null;
      return target ? { id, label: a.textContent.trim(), href: '#' + id, target } : null;
    }).filter(Boolean);
  } else {
    const used = new Set([...document.querySelectorAll('[id]')].map(el => el.id));
    entries = [...main.querySelectorAll('h2')].filter(h => !h.closest('#signin, [hidden]')).map(h => {
      const target = h.closest('section') || h;
      const label = h.textContent.trim();
      let id = target.id || h.id;
      if (!id) {
        const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
        id = base;
        for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
        target.id = id;
        used.add(id);
      }
      return { id, label, href: '#' + id, target };
    });
  }
  if (entries.length < 2) return;

  const head = jump?.textContent.includes('Versions:') ? 'Versions' : 'On this page';
  const navId = 'site-toc-nav';
  const escHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const toc = document.createElement('aside');
  toc.className = 'site-toc';
  toc.setAttribute('aria-label', head);
  toc.innerHTML = `<button type="button" class="site-toc-btn" aria-expanded="false" aria-controls="${navId}">
      <span class="site-toc-kicker">${head}</span>
      <span class="site-toc-cur">${escHtml(entries[0].label)}</span>
      <svg class="site-toc-chev" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>
    </button>
    <div class="site-toc-head">${head}</div>
    <nav id="${navId}">${entries.map(e => `<a href="${e.href}">${escHtml(e.label)}</a>`).join('')}</nav>`;

  const anchor = jump || main.querySelector('.lead') || main.querySelector('h1');
  if (anchor) anchor.after(toc);
  else main.prepend(toc);
  site.classList.add('has-toc');

  const btn = toc.querySelector('.site-toc-btn');
  const curEl = toc.querySelector('.site-toc-cur');
  const nav = toc.querySelector('nav');
  const tocLinks = [...nav.querySelectorAll('a')];
  let activeId = '';

  const setOpen = open => {
    if (open) setNavOpen(false);
    toc.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open && nav.scrollHeight > nav.clientHeight) {
      tocLinks.find(a => a.classList.contains('on'))?.scrollIntoView({ block: 'nearest' });
    }
  };
  btn.addEventListener('click', () => setOpen(!toc.classList.contains('open')));
  toc.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('click', e => { if (toc.classList.contains('open') && !toc.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && toc.classList.contains('open')) { setOpen(false); btn.focus(); } });

  function updateActive() {
    const docScroll = getComputedStyle(site).overflowY === 'visible';
    const topBase = docScroll ? 0 : site.getBoundingClientRect().top;
    const cutoff = topBase + (innerWidth < 1020 ? 150 : 120);
    const atBottom = docScroll
      ? (scrollY + innerHeight >= document.documentElement.scrollHeight - 24)
      : (site.scrollTop + site.clientHeight >= site.scrollHeight - 24);
    let current = entries[0];
    if (atBottom) {
      current = entries[entries.length - 1];
    } else {
      for (const e of entries) {
        if (e.target.getBoundingClientRect().top <= cutoff) current = e;
      }
    }
    if (current.id === activeId) return;
    activeId = current.id;
    curEl.textContent = current.label;
    tocLinks.forEach((a, i) => {
      const on = entries[i].id === current.id;
      a.classList.toggle('on', on);
      if (on) {
        a.setAttribute('aria-current', 'location');
        if (innerWidth >= 1020 && toc.scrollHeight > toc.clientHeight) a.scrollIntoView({ block: 'nearest' });
        else if (toc.classList.contains('open') && nav.scrollHeight > nav.clientHeight) a.scrollIntoView({ block: 'nearest' });
      } else {
        a.removeAttribute('aria-current');
      }
    });
  }

  let raf = 0;
  const onScroll = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; updateActive(); });
  };
  addEventListener('scroll', onScroll, { passive: true });
  site.addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', updateActive, { passive: true });
  addEventListener('hashchange', updateActive);
  updateActive();
})();
