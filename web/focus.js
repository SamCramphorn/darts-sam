// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Where the keyboard is. The screens are drawn by replacing their HTML, which takes the focused control away with it and
// leaves the keyboard at the top of the page. This gives it back: to the same control, to the nearest of its neighbours
// still there, or, on another screen, to that screen's heading. A screen that sets the focus itself is left to it.
// While a dialog is up (aria-modal="true", wherever it is drawn) the keyboard stays in it: what is behind can't be
// reached, and whatever opened it has the keyboard again once it closes.

const CONTROLS = 'button, a[href], input, select, textarea, summary, [tabindex]';
const quoted = v => `"${String(v).replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
const STATES = /^(?:on|off|true|false)$/;  // a switch says what pressing it does next: another value after every press

// The control as a selector: its tag, id and data. Loose: whatever its switches say. null when it has nothing to go by.
export function signature(el, loose = false) {
  let own = el.id ? `[id=${quoted(el.id)}]` : '';
  for (const { name, value } of el.attributes) {
    if (name.startsWith('data-')) own += loose && STATES.test(value) ? `[${name}]` : `[${name}=${quoted(value)}]`;
  }
  return own ? el.tagName.toLowerCase() + own : null;
}

const kind = el => (el?.getAttribute('class') ?? '').trim().split(/\s+/)[0];
const usable = el => !el.disabled && el.getClientRects().length > 0;
const controlsIn = nodes => nodes.flatMap(n => (n.nodeType !== 1 ? [] : [...(n.matches(CONTROLS) ? [n] : []), ...n.querySelectorAll(CONTROLS)]));

const DIALOG = '[aria-modal="true"]';
const LIVE = '[aria-live], [role="status"], [role="alert"], [role="log"], script, style';  // (what is inert isn't read out either)

// root: the element the screens are drawn in. placeOf(): [the screen, which of its views].
export function keepFocusIn(root, placeOf) {
  let last = null;  // {el, screen, view}: the control of the screen that has the focus, or had it when it was taken away
  let inside = null;  // the same for the dialog that is up: just the control
  let pointed = false;  // the last thing done was a tap or a click, not a key
  document.addEventListener('focusin', e => {
    const el = e.target;
    if (el.closest?.(DIALOG)) inside = el;
    else if (root.contains(el)) { const [screen, view] = placeOf(); last = { el, screen, view }; }
  });
  document.addEventListener('pointerdown', e => {  // (what is pressed takes the focus after this)
    pointed = true;
    if (!e.target.closest?.(DIALOG)) last = null;
  }, true);
  document.addEventListener('keydown', () => { pointed = false; }, true);

  // Something drawn as a button that isn't a <button> (a match of the bracket, a figure or a line of the stats) is
  // pressed from the keyboard as any button is, by Enter, or by Space as it comes up: it becomes a tap, for the
  // app's own click handling.
  const pressed = e => (e.key === 'Enter' || e.key === ' ') && root.contains(e.target) ? e.target.closest('[role="button"]:not(button)') : null;
  const tap = b => b.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  document.addEventListener('keydown', e => {
    const b = pressed(e);
    if (!b) return;
    e.preventDefault();  // (Space would scroll the page instead)
    if (e.key === 'Enter' && !e.repeat) tap(b);
  });
  document.addEventListener('keyup', e => {
    const b = e.key === ' ' && pressed(e);
    if (b) tap(b);
  });

  const lost = () => !document.activeElement || document.activeElement === document.body;
  const give = el => {
    if (!el || (el.matches('input, textarea') && globalThis.matchMedia?.('(pointer: coarse)').matches)) return false;  // (a phone's keyboard would come up)
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  };
  // The same control as it is drawn now. old: the ones that went with it, to tell which it was of several alike.
  const same = (box, el, old = []) => {
    for (const loose of [false, true]) {
      const sel = signature(el, loose);
      const found = sel ? [...box.querySelectorAll(sel)].filter(o => kind(o.parentElement) === kind(el.parentElement)) : [];  // (a player's Add is not their Remove)
      if (found.length) return found[Math.min(old.filter(o => o.matches(sel)).indexOf(el), found.length - 1)] ?? found[0];
    }
    return null;
  };
  const giveHeading = () => {
    const h1 = [...root.querySelectorAll('h1')].find(h => h.getClientRects().length > 0);
    if (h1 && !h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1');
    return give(h1);
  };

  let here = null;
  const giveBack = records => {
    const [screen, view] = placeOf(), before = here;
    here = screen;
    if (!lost()) return;
    if (last ? last.screen !== screen : before != null && before !== screen) { last = null; giveHeading(); return; }
    if (!last) return;
    if (pointed && screen === 'game') return;  // Space ends the turn there: not whatever was clicked last
    const { el } = last;
    if (el.isConnected) { if (records.closed) give(el); return; }
    if (el.tagName === 'H1') { giveHeading(); return; }
    // (none: it went some redraws ago, and was switched off or behind a dialog in the ones since)
    const gone = records.map(r => [...r.removedNodes]).find(nodes => nodes.some(n => n.contains(el))) ?? [];
    const old = controlsIn(gone), twin = same(root, el, old);
    if (twin?.disabled && screen === 'online') return;  // (off while it works: that screen gives it back itself)
    if (twin && usable(twin) && give(twin)) return;
    if (last.view === view && gone.length) {
      // the ones it stood with: those after it, then those before
      const group = [el.parentElement, el.parentElement?.parentElement].map(box => old.filter(o => o !== el && (box ? box.contains(o) : false)));
      if (gone.includes(el)) group[0] = old;
      for (const beside of group) {
        const at = old.indexOf(el);
        for (const near of [...beside.filter(o => old.indexOf(o) > at), ...beside.filter(o => old.indexOf(o) < at).reverse()]) {
          const next = signature(near) && same(root, near, old);
          if (next && usable(next) && give(next)) return;
        }
      }
    }
    giveHeading();
  };

  const behind = new Set();  // what the dialog has made inert
  let up = false;
  const keepIn = dialog => {
    const now = new Set();
    for (let el = dialog; el && el !== document.body; el = el.parentElement) {
      const beside = el.parentElement === document.body ? (el === root ? [] : [root]) : [...(el.parentElement?.children ?? [])];
      for (const o of beside) if (o !== el && !o.matches(LIVE)) now.add(o);
    }
    for (const el of behind) if (!now.has(el)) { el.inert = false; behind.delete(el); }
    for (const el of now) if (!el.inert) { el.inert = true; behind.add(el); }
  };
  new MutationObserver(records => {
    const dialog = [...document.querySelectorAll(DIALOG)].filter(d => d.getClientRects().length > 0).at(-1) ?? null;
    if (dialog || up) keepIn(dialog);
    if (!dialog) {
      records.closed = up;
      up = false;
      inside = null;
      return giveBack(records);
    }
    up = true;
    if (dialog.contains(document.activeElement)) return;
    const twin = inside && !inside.isConnected ? same(dialog, inside) : null;
    if (twin && give(twin)) return;
    if (give([...dialog.querySelectorAll('[data-esc], .primary')].find(usable) ?? controlsIn([...dialog.children]).find(usable))) return;
    dialog.setAttribute('tabindex', '-1');
    give(dialog);
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
}
