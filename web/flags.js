// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

const CODE = /^[a-z]{2}(?:-(?:eng|nir|sct|wls))?$/i;
const REGIONAL_INDICATOR = 0x1f1e6;

export function flagCodeFor(value) {
  const raw = String(value ?? '');
  if (CODE.test(raw)) return raw.toLowerCase();

  const points = [...raw].map(char => char.codePointAt(0));
  if (points.length === 2 && points.every(point => point >= REGIONAL_INDICATOR && point <= REGIONAL_INDICATOR + 25)) {
    return String.fromCodePoint(...points.map(point => point - REGIONAL_INDICATOR + 97));
  }
  if (points[0] === 0x1f3f4 && points.at(-1) === 0xe007f) {
    const tag = points.slice(1, -1).map(point => String.fromCharCode(point - 0xe0000)).join('');
    if (/^gb(?:eng|nir|sct|wls)$/.test(tag)) return `gb-${tag.slice(2)}`;
  }
  return '';
}

export function flagHtmlFor(value) {
  const code = flagCodeFor(value);
  return code ? `<span class="flag fi fi-${code}" aria-hidden="true"></span>` : '';
}
