// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Sticky "On this page" table of contents with scrollspy for documentation
// pages (.site). Shown as a right-hand rail on wide screens (>= 1020px) and
// as a sticky collapsible bar at the top of <main> on mobile and tablet.

(() => {
  const site = document.querySelector('.site');
  const main = site?.querySelector('main');
  if (!site || !main) return;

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
    const sr = site.getBoundingClientRect();
    const cutoff = sr.top + (innerWidth < 1020 ? 150 : 120);
    const atBottom = site.scrollTop + site.clientHeight >= site.scrollHeight - 24;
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
  site.addEventListener('scroll', () => {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; updateActive(); });
  }, { passive: true });
  addEventListener('resize', updateActive, { passive: true });
  addEventListener('hashchange', updateActive);
  updateActive();
})();
