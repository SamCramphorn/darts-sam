// Contrast of every theme: the theme's own colours and the app shell's (--s-*) tokens, parsed from the CSS.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const themes = readFileSync(new URL('../web/themes.css', import.meta.url), 'utf8');
const style = readFileSync(new URL('../web/style.css', import.meta.url), 'utf8');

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
