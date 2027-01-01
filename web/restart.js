// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Loads the page again when the app could not start.
// While a new version comes out, the worker (sw.js) can give a page some files of it and, for those that take too
// long, its saved copies of the version before. One then asks another for something it hasn't got, and nothing at all
// is drawn. Loading the page again puts that right: as soon as the new version's worker has taken over, or else after
// a few seconds. If it doesn't, each wait is longer than the last. A page with nothing on it has nothing to lose.
// Not a module, and nothing else is needed for it: it has to run when the app's modules can't.
(() => {
  const SOON = 5000, LATE = 20000, LONGEST = 300000;  // ms with nothing drawn: after an error, without one, and at most
  const LOADING = { de: 'Wird geladen…', it: 'Caricamento…', nl: 'Laden…', ja: '読み込み中…' };  // as in locales/, which are modules
  const empty = () => !document.getElementById('app')?.firstElementChild;

  // How often in a row, kept over the reload. After ten minutes without one, the app had started in between.
  const times = () => {
    try {
      const was = JSON.parse(sessionStorage.getItem('restarts') ?? '{}');
      return Date.now() - was.at < 600000 ? was.n : 0;
    } catch { return 6; }  // nowhere to keep it: the longest wait each time
  };
  function again() {
    if (!empty()) return;
    try { sessionStorage.setItem('restarts', JSON.stringify({ n: times() + 1, at: Date.now() })); } catch { /* as above */ }
    navigator.serviceWorker?.controller?.postMessage({ fresh: true });  // sw.js: ask the server, not the saved copy
    location.reload();
  }

  let failed = false;
  // (a script that can't be fetched tells only its own tag: heard here on the way down to it)
  addEventListener('error', e => { if (e.target === window || e.target?.tagName === 'SCRIPT') failed = true; }, true);
  addEventListener('unhandledrejection', () => { failed = true; });
  navigator.serviceWorker?.addEventListener('controllerchange', () => { if (failed) again(); });

  // Once everything has been fetched and run: looks every half second until something is drawn.
  function watch() {
    const from = Date.now(), wait = Math.min(SOON * 2 ** times(), LONGEST);
    let note = null;
    const timer = setInterval(() => {
      if (!empty()) { clearInterval(timer); note?.remove(); return; }
      if (failed && !note) {
        note = document.createElement('p');
        note.setAttribute('role', 'status');
        note.style.cssText = 'position:fixed;inset:45% 0 auto;margin:0;text-align:center';
        note.textContent = LOADING[document.documentElement.lang] ?? 'Loading…';
        document.body.append(note);
      }
      if (Date.now() - from < (failed ? wait : Math.max(wait, LATE))) return;
      clearInterval(timer);
      again();
    }, 500);
  }
  if (document.readyState === 'complete') watch(); else addEventListener('load', watch, { once: true });
})();
