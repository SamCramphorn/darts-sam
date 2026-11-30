// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Internationalisation (i18n): active language state, locale-aware number/date
// formatting, and synchronous string/rules lookup. English (`en`) is the built-in
// base language so every module works with zero overhead or test breakage.

import de from './locales/de.js';
import it from './locales/it.js';
import nl from './locales/nl.js';
import ja from './locales/ja.js';

export const LANGUAGES = [
  { id: 'en', name: 'English', native: 'English', locale: 'en-GB', speech: 'en-GB' },
  { id: 'de', name: 'German', native: 'Deutsch', locale: 'de-DE', speech: 'de-DE' },
  { id: 'it', name: 'Italian', native: 'Italiano', locale: 'it-IT', speech: 'it-IT' },
  { id: 'nl', name: 'Dutch', native: 'Nederlands', locale: 'nl-NL', speech: 'nl-NL' },
  { id: 'ja', name: 'Japanese', native: '日本語', locale: 'ja-JP', speech: 'ja-JP' },
];

const DICTS = { de, it, nl, ja };
const IDS = new Set(LANGUAGES.map(l => l.id));

let currentLang = 'en';

export const getLang = () => currentLang;

export function normalizeLang(code) {
  if (!code) return null;
  const base = String(code).trim().toLowerCase().replace('_', '-').split('-')[0];
  return IDS.has(base) ? base : null;
}

export function detectBrowserLang() {
  const list = globalThis.navigator?.languages?.length ? globalThis.navigator.languages
    : globalThis.navigator?.language ? [globalThis.navigator.language] : [];
  for (const c of list) {
    const id = normalizeLang(c);
    if (id) return id;
  }
  return 'en';
}

export const langInfo = (id = currentLang) => LANGUAGES.find(l => l.id === id) ?? LANGUAGES[0];
export const localeFor = (id = currentLang) => langInfo(id).locale;
export const dateLocale = (id = currentLang) => (id === 'en' ? [] : localeFor(id));
export const speechLangFor = (id = currentLang) => langInfo(id).speech;

export function setLang(id, { persist = true } = {}) {
  currentLang = normalizeLang(id) ?? 'en';
  if (globalThis.document?.documentElement) {
    globalThis.document.documentElement.lang = currentLang;
  }
  if (persist) {
    try { globalThis.localStorage?.setItem('lang', currentLang); } catch { /* private mode */ }
  }
  return currentLang;
}

export function initLang(savedLang) {
  const fromSetting = normalizeLang(savedLang);
  if (fromSetting) return setLang(fromSetting, { persist: true });
  let fromStore = null;
  try { fromStore = normalizeLang(globalThis.localStorage?.getItem('lang')); } catch { /* ignore */ }
  if (fromStore) return setLang(fromStore, { persist: false });
  // Only auto-detect OS language in a real browser environment, keeping Node tests deterministic.
  const isBrowser = typeof window !== 'undefined' && typeof window.matchMedia === 'function';
  return setLang(isBrowser ? detectBrowserLang() : 'en', { persist: false });
}

function fmt(str, vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

export function t(key, vars) {
  const dict = DICTS[currentLang];
  const raw = (dict && Object.prototype.hasOwnProperty.call(dict, key)) ? dict[key] : key;
  return fmt(raw, vars);
}

export function tp(n, one, other, vars = {}) {
  return t(n === 1 ? one : other, { n, ...vars });
}

export const fmtDate = (ts, opts) => new Date(ts).toLocaleDateString(localeFor(), opts);
export const fmtTime = (ts, opts) => new Date(ts).toLocaleTimeString(localeFor(), opts);
export const fmtDateTime = (ts, opts) => new Date(ts).toLocaleString(localeFor(), opts);
export const fmtNum = (n, opts) => Number(n).toLocaleString(localeFor(), opts);

export function rulesHtml(gameId) {
  return DICTS[currentLang]?.__rules?.[gameId] ?? null;
}

// ---------- Achievement translation helpers ----------
// Keeps static ACHIEVEMENTS data unchanged in English for compatibility while
// rendering localized names, descriptions and groups in the UI and caller.
export function tAchGroup(group) {
  return t(group);
}

export function tAchName(a, games) {
  if (currentLang === 'en') return a.name;
  if (a.base.startsWith('first:')) {
    const id = a.base.slice(6);
    const g = games?.find(x => x.id === id);
    const gName = g ? t(g.name) : t(a.name.replace(/^First game of /, ''));
    return t('First game of {game}', { game: gName });
  }
  if (a.base === 'darts') return t('{n} darts thrown', { n: fmtNum(a.need) });
  if (a.base === 'played') return t('{n} games finished', { n: fmtNum(a.need) });
  if (a.base === 'days') return t('{n} days at the board', { n: fmtNum(a.need) });
  if (a.base === 'wins' && a.need === 1) return t('First win');
  if (a.steps && a.need > 1) {
    const baseName = a.name.replace(/\s×\d+$/, '');
    return `${t(baseName)} ×${a.need}`;
  }
  return t(a.name);
}

export function tAchHow(a, games, topBot = 15) {
  if (currentLang === 'en') return a.how;
  if (a.base.startsWith('first:')) {
    const id = a.base.slice(6);
    const g = games?.find(x => x.id === id);
    const gName = g ? t(g.name) : t(a.how.replace(/^Finish a game of /, ''));
    return t('Finish a game of {game}', { game: gName });
  }
  if (a.base === 'topbot') return t('Win against the computer at level {level}', { level: topBot });
  return t(a.how);
}

const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function langPickerHtml() {
  return `<span class="lang-pick"><svg class="lang-ico" viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="10" cy="10" r="7.5"/><ellipse cx="10" cy="10" rx="3.5" ry="7.5"/><path d="M2.8 10h14.4"/></svg><select data-choose-lang aria-label="${escAttr(t('Language'))}">${
    LANGUAGES.map(l => `<option value="${l.id}"${l.id === currentLang ? ' selected' : ''}>${escAttr(l.native)}</option>`).join('')
  }</select><svg class="lang-chev" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 4.5 3 3 3-3"/></svg></span>`;
}
