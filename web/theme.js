// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The look, before the first paint. Every page has this at the top of its <head>,
// ahead of its stylesheets. It puts the saved theme's class on <html> (app.js
// keeps it up to date from then on), and asks for that theme's lettering straight
// away instead of when the stylesheet first needs it, so the page spends as
// little time as it can drawn in a stand-in face.
// Only the files every screen of a theme uses are asked for here: themes.css
// names them all, and the rest are fetched when something is drawn in them.
(() => {
  // Share the same calibrated colour stops before first paint, in Settings and on TV.
  const stops = ['#ff8585', '#ffac65', '#ffdc65', '#bde665', '#68df88', '#40dfac',
    '#46dada', '#38bdf8', '#8ca9ff', '#b49bff', '#de90ff', '#ff88c2', '#ff8585'];
  const names = ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Mint', 'Turquoise',
    'Cyan', 'Blue', 'Violet', 'Magenta', 'Pink', 'Red'];
  const position = value => Number.isInteger(value) && value >= 0 && value <= 360 ? value : 210;
  const level = value => Number.isInteger(value) && value >= 0 && value <= 100 ? value : 50;
  function colour(value, vibrance) {
    const index = position(value) / 30;
    const i = Math.floor(index);
    const strength = (level(vibrance) - 50) / 50;
    return '#' + [1, 3, 5].map(offset => {
      const channel = n => parseInt(stops[n].slice(offset, offset + 2), 16);
      const base = channel(i) + (channel(Math.ceil(index)) - channel(i)) * (index - i);
      // Soften towards slate below Balanced, lift highlights gently above it.
      const delta = strength < 0 ? (base - (144 + offset * 10)) * .55 : base * .08;
      return Math.min(255, Math.round(base + strength * delta)).toString(16).padStart(2, '0');
    }).join('');
  }
  globalThis.midnight = {
    position, level, colour, gradient: stops.join(','),
    label: value => names[Math.round(position(value) / 30)],
    apply(value, vibrance, root = document.documentElement) {
      root?.style?.setProperty('--midnight', colour(value, vibrance));
      root?.style?.setProperty('--midnight-level', String(level(vibrance) / 100));
      const text = [28, 20, 12].map(n => 255 - Math.round(n * (1 - level(vibrance) / 100)));
      root?.style?.setProperty('--midnight-text', 'rgb(' + text.join(',') + ')');
    },
  };
  const FONTS = {
    chalk: ['playpen-sans-100-800', 'source-sans-3-200-900'],
    stage: ['playpen-sans-100-800', 'source-sans-3-200-900', 'barlow-condensed-600', 'barlow-condensed-700', 'anton-400'],
    arcade: ['playpen-sans-100-800', 'source-sans-3-200-900', 'russo-one-400'],
    sheet: ['playpen-sans-100-800', 'source-sans-3-200-900', 'rokkitt-500-800'],
    classic: ['playpen-sans-100-800', 'source-sans-3-200-900'],
    'dark-blue': ['source-sans-3-200-900'],
  };
  const COLORS = {
    chalk: '#2b1b11',
    stage: '#0a0a0c',
    arcade: '#1b1b1f',
    sheet: '#eadfc4',
    classic: '#111111',
    'dark-blue': '#0B0E14',
  };
  let theme = 'chalk';
  try {
    const saved = JSON.parse(localStorage.getItem('settings') || '{}');
    theme = saved.theme || theme;
    globalThis.midnight.apply(saved.midnightHue, saved.midnightVibrance);
  } catch { /* nothing saved: the usual look */ }
  if (!FONTS[theme]) theme = 'chalk';
  document.documentElement.className = 't-' + theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', COLORS[theme]);
  try {
    const saved = JSON.parse(localStorage.getItem('settings') || '{}').lang || localStorage.getItem('lang');
    if (['en', 'de', 'it', 'nl', 'ja'].includes(saved)) document.documentElement.lang = saved;
    // Its words are fetched on their own (i18n.js): asked for here, they come along with the app's own files.
    if (['de', 'it', 'nl', 'ja'].includes(saved)) {
      document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: `locales/${saved}.js` }));
    }
  } catch { /* ignore */ }
  for (const name of FONTS[theme]) {
    document.head.append(Object.assign(document.createElement('link'),
      { rel: 'preload', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous', href: `fonts/${name}.woff2` }));
  }
})();
