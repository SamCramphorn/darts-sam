// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Sticky "On this page" table of contents with scrollspy for documentation
// pages (.site). Shown on the right side from the start on wide screens (where
// any inline .jump bar is hidden), while .jump remains inline on smaller screens.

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
  const toc = document.createElement('aside');
  toc.className = 'site-toc';
  toc.setAttribute('aria-label', head);
  toc.innerHTML = `<div class="site-toc-head">${head}</div><nav>${entries.map(e =>
    `<a href="${e.href}">${e.label.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</a>`).join('')}</nav>`;
  main.append(toc);
  site.classList.add('has-toc');

  const tocLinks = [...toc.querySelectorAll('a')];
  let activeId = '';

  function updateActive() {
    const sr = site.getBoundingClientRect();
    const cutoff = sr.top + 120;
    const atBottom = site.scrollTop + site.clientHeight >= site.scrollHeight - 24;
    let current = entries[0].id;
    if (atBottom) {
      current = entries[entries.length - 1].id;
    } else {
      for (const e of entries) {
        if (e.target.getBoundingClientRect().top <= cutoff) current = e.id;
      }
    }
    if (current === activeId) return;
    activeId = current;
    tocLinks.forEach((a, i) => {
      const on = entries[i].id === current;
      a.classList.toggle('on', on);
      if (on) {
        a.setAttribute('aria-current', 'location');
        if (toc.scrollHeight > toc.clientHeight) a.scrollIntoView({ block: 'nearest' });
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
