// Contrast of every theme: the theme's own colours and the app shell's (--s-*) tokens, parsed from the CSS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const themes = readFileSync(new URL('../web/themes.css', import.meta.url), 'utf8');
const style = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');
const themeJs = readFileSync(new URL('../web/theme.js', import.meta.url), 'utf8');
const appJs = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const homeHtml = readFileSync(new URL('../web/home.html', import.meta.url), 'utf8');
const obsHtml = readFileSync(new URL('../web/obs.html', import.meta.url), 'utf8');
const howtoHtml = readFileSync(new URL('../web/howto.html', import.meta.url), 'utf8');

// the declarations of the first block whose selector is exactly `sel`
function block(css, sel) {
  const at = css.search(new RegExp('(^|\\n)' + sel.replace(/[.]/g, '\\.') + '\\s*\\{'));
  assert.ok(at >= 0, `no block ${sel}`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}
function rgb(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `not a plain hex colour: ${hex}`);
  let h = m[1];
  if (h.length === 3) h = [...h].map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
}
function lum(hex) {
  const [r, g, b] = rgb(hex).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
// resolve `var(--x)` once against the same token set
function resolve(tokens, name) {
  let v = tokens[name];
  for (let i = 0; i < 4 && v && v.startsWith('var('); i++) v = tokens[v.slice(4, -1).trim()];
  return v;
}

const ids = ['chalk', 'stage', 'arcade', 'sheet', 'classic', 'dark-blue'];
const classicRoot = block(style, ':root');
const shellRoot = block(themes, ':root');

for (const id of ids) {
  const own = id === 'classic' ? classicRoot : { ...classicRoot, ...block(themes, '.t-' + id) };
  const shell = { ...shellRoot, ...(id === 'chalk' ? {} : block(themes, 'html.t-' + id)) };
  const t = n => resolve(shell, '--s-' + n);
  const check = (what, fg, bg, min) => {
    const r = ratio(fg, bg);
    assert.ok(r >= min, `${id}: ${what} ${fg} on ${bg} is ${r.toFixed(2)}, needs ${min}`);
  };

  test(`${id}: theme text, muted and on-accent`, () => {
    check('text/bg', own['--text'], own['--bg'], 4.5);
    check('muted/bg', own['--muted'], own['--bg'], 4.5);
    check('on-accent/accent', own['--on-accent'], own['--accent'], 4.5);
  });

  test(`${id}: shell tokens`, () => {
    for (const n of ['0', '1', '2']) {
      check(`cream/charcoal-${n}`, t('cream'), t('charcoal-' + n), 4.5);
      check(`muted/charcoal-${n}`, t('muted'), t('charcoal-' + n), 4.5);
    }
    check('subtle/charcoal-0', t('subtle'), t('charcoal-0'), 4.5);
    for (const f of ['forest-deep', 'forest-mid']) check(`on-forest/${f}`, t('on-forest'), t(f), 4.5);
    check('pick/forest-deep', t('pick'), t('forest-deep'), 4.5);
    check('on-yellow/yellow', t('on-yellow'), t('yellow'), 4.5);
    check('yellow/charcoal-0', t('yellow'), t('charcoal-0'), 3);
    if (t('yellow-ink')) for (const n of ['0', '1', '2', '3']) check(`yellow-ink/charcoal-${n}`, t('yellow-ink'), t('charcoal-' + n), 4.5);
    check('warn/charcoal-2 (a dialog\'s danger button)', own['--warn'], t('charcoal-2'), 4.5);
  });
}

// Parse plain property declarations inside the first block matching `sel`.
function ruleProps(css, sel) {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = css.search(new RegExp('(^|\\n)' + esc + '\\s*\\{'));
  assert.ok(at >= 0, `no rule ${sel}`);
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at)).replace(/\/\*[\s\S]*?\*\//g, '');
  const out = {};
  for (const m of body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)) out[m[1].trim()] = m[2].trim();
  return out;
}

test('dark-blue: crisp --line, readable inactive .pcard (>= 4.5:1), checkout score box & 3+ player layout', () => {
  const db = block(themes, '.t-dark-blue');
  assert.match(db['--line'], /^#[0-9a-f]{6}$/i, 'dark-blue --line should be an opaque crisp hex border');
  assert.ok(ratio(db['--line'], db['--bg']) >= 1.5, 'dark-blue --line should stand out against --bg');
  assert.ok(ratio(db['--line'], db['--panel']) >= 1.4, 'dark-blue --line should stand out against --panel');

  const pcard = ruleProps(themes, '.t-dark-blue .pcard');
  assert.equal(pcard.opacity, '1', 'inactive dark-blue pcard must not be washed out with low opacity');
  assert.ok(!pcard.filter || pcard.filter === 'none', 'inactive dark-blue pcard must not use grayscale filter');

  const name = ruleProps(themes, '.t-dark-blue .pcard .name');
  const big = ruleProps(themes, '.t-dark-blue .pcard .big');
  assert.ok(ratio(name.color, db['--panel']) >= 4.5, `inactive pcard name ${name.color} on ${db['--panel']} must pass AA`);
  assert.ok(ratio(big.color, db['--panel']) >= 4.5, `inactive pcard score ${big.color} on ${db['--panel']} must pass AA`);
  assert.ok(ratio(db['--muted'], db['--panel']) >= 4.5, `inactive pcard stats ${db['--muted']} on ${db['--panel']} must pass AA`);

  assert.ok(!/\.t-dark-blue\s+\.pcard\s*>\s*\.big/.test(themes), 'solo checkout .score-row .big must inherit .pcard .big box');
  assert.match(themes, /\.t-dark-blue\s+\.players:has\(\.pcard:nth-child\(3\)\)\s*\{\s*grid-template-columns:\s*1fr 1fr;/);
  assert.match(themes, /\.t-dark-blue\s+#app\s+\.game\s+\.players\s*>\s*\.pcard:only-child\s*\{[^}]*min-height:/);
  assert.match(style, /#app \.game \.tools \.replay-offer\s*\{[^}]*min-height:\s*48px;[^}]*padding:\s*4px 0;/);
});

test('docs sync: obs.html and howto.html list every theme ID, and home.html reflects six themes', () => {
  for (const id of ids) {
    assert.ok(obsHtml.includes(`<code>${id}</code>`), `obs.html should list theme ${id}`);
    assert.ok(howtoHtml.includes(`<code>${id}</code>`), `howto.html should list theme ${id}`);
  }
  assert.ok(!/five themes/i.test(homeHtml), 'home.html must not say "Five themes"');
  assert.ok(/six themes/i.test(homeHtml), 'home.html should say "Six themes"');
});

test('theme.js: pre-paint script syncs html class and <meta name="theme-color"> for all 6 themes', () => {
  const barById = {};
  for (const m of appJs.matchAll(/\{\s*id:\s*'([\w-]+)'[^}]*bar:\s*'(#[0-9a-fA-F]{6})'/g)) {
    barById[m[1]] = m[2];
  }
  assert.deepEqual(Object.keys(barById).sort(), [...ids].sort());

  for (const id of ids) {
    let metaColor = null;
    const links = [];
    const doc = {
      documentElement: { className: '', lang: 'en' },
      head: { append: el => links.push(el) },
      createElement: tag => ({ tag }),
      querySelector: sel => (sel === 'meta[name="theme-color"]' ? { setAttribute: (k, v) => { if (k === 'content') metaColor = v; } } : null),
    };
    const sandbox = {
      document: doc,
      localStorage: { getItem: k => (k === 'settings' ? JSON.stringify({ theme: id }) : null) },
    };
    vm.runInNewContext(themeJs, sandbox);
    assert.equal(doc.documentElement.className, 't-' + id);
    assert.equal(metaColor, barById[id], `theme.js meta theme-color for ${id}`);
    assert.ok(links.length > 0, `theme.js preloads fonts for ${id}`);
  }
});
