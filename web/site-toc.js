// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Shared helpers for the public site pages (.site):
// 1. Mobile navigation drawer (.nav-toggle + .site-nav)
// 2. Click-to-enlarge lightbox on screenshots (.shot img)
// 3. Sticky "On this page" / "Versions" table of contents with scrollspy
//    (shown on the right rail >= 1020px and as a sticky bar < 1020px).

(() => {
  const site = document.querySelector('.site');
  const main = site?.querySelector('main');
  if (!site || !main) return;

  // 1. Mobile nav drawer + sub menus for "How to" and "Download"
  const SUBMENUS = {
    'howto.html': [['howto.html', 'Guides'], ['rules.html', 'Rules'], ['faq.html', 'FAQ']],
    'download.html': [['download.html', 'Download'], ['releases.html', "What's new"], ['opensource.html', 'Open source']],
  };
  const pageName = location.pathname.split('/').pop() || 'home.html';
  const navCaret = '<svg class="nav-caret" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const navBtn = document.querySelector('.nav-toggle');
  const navEl = document.querySelector('.site-nav');
  if (navEl) {
    for (const a of [...navEl.children]) {
      const items = SUBMENUS[a.getAttribute('href')];
      if (!items) continue;
      const curGroup = a.hasAttribute('aria-current') || items.some(([h]) => h === pageName);
      const wrap = document.createElement('div');
      wrap.className = 'nav-group';
      const label = a.textContent.trim();
      const href = a.getAttribute('href');
      wrap.innerHTML = `<div class="nav-row"><a href="${href}" class="nav-parent"${curGroup ? ' aria-current="true"' : ''}>${label}</a>`
        + `<button type="button" class="nav-expand" aria-expanded="false" aria-label="${label} menu">${navCaret}</button></div>`
        + `<div class="nav-sub">${items.map(([h, l]) => `<a href="${h}"${h === pageName ? ' aria-current="page"' : ''}>${l}</a>`).join('')}</div>`;
      a.replaceWith(wrap);
    }

    const closeGroups = except => {
      navEl.querySelectorAll('.nav-group.open').forEach(g => {
        if (g === except) return;
        g.classList.remove('open');
        g.querySelector('.nav-expand')?.setAttribute('aria-expanded', 'false');
      });
    };

    navEl.addEventListener('click', e => {
      const trig = e.target.closest('.nav-expand');
      if (!trig) return;
      const g = trig.closest('.nav-group');
      const next = !g.classList.contains('open');
      if (window.innerWidth > 760) closeGroups(g);
      g.classList.toggle('open', next);
      trig.setAttribute('aria-expanded', String(next));
    });

    document.addEventListener('click', e => {
      if (!e.target.closest('.site-nav, .nav-toggle')) closeGroups();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeGroups();
    });
  }
  if (navBtn && navEl) {
    navBtn.addEventListener('click', () => {
      const open = navEl.classList.toggle('open');
      navBtn.setAttribute('aria-expanded', String(open));
      navBtn.textContent = open ? 'Close' : 'Menu';
      if (open && window.innerWidth <= 760) {
        navEl.querySelectorAll('.nav-group').forEach(g => {
          const isCur = !!g.querySelector('.nav-parent[aria-current]');
          g.classList.toggle('open', isCur);
          g.querySelector('.nav-expand')?.setAttribute('aria-expanded', String(isCur));
        });
      }
    });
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
  if (document.body.hasAttribute('data-front')) return;
  const jump = main.querySelector('.jump');
  let entries;
  if (jump) {
    entries = [...jump.querySelectorAll('a[href^="#"]')].map(a => {
      const id = a.getAttribute('href').slice(1);
      const target = id ? document.getElementById(id) : null;
      return target ? { id, label: a.textContent.trim(), href: '#' + id, target } : null;
    }).filter(Boolean);
  } else {
    const used = new Set([...document.querySelectorAll('[id]')].map(el => el.id));
    entries = [...main.querySelectorAll('h2')].filter(h => !h.closest('#signin')).map(h => {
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
