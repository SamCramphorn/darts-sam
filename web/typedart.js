// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A dart typed on a keyboard, for whoever can't tap the board: 20, T20, D16, 25, 50 or BULL, 0 for a miss.
const SO_FAR = /^(?:[TD]?\d{0,2}|B(?:U(?:LL?)?)?)$/;

// What is typed once this key is pressed too, or null when the key isn't part of a dart.
// Once a dart is begun every letter and number is: one that doesn't fit changes nothing.
export function typeKey(text, key, { bust = false } = {}) {
  if (!/^[a-z0-9]$/i.test(key)) return null;
  const next = text + key.toUpperCase();
  if (text) return SO_FAR.test(next) ? next : text;
  return /^[TD0-9]$/.test(next) || (next === 'B' && !bust) ? next : null;  // (B is Bust in the games that have one)
}

// The dart it says, or null when there is no such bed.
export function typedDart(text) {
  if (text === 'BULL' || text === '50') return { seg: 25, mult: 2 };
  const [, ring, digits] = /^([TD]?)(\d{1,2})$/.exec(text) ?? [];
  if (!digits) return null;
  const n = +digits, mult = ring === 'T' ? 3 : ring === 'D' ? 2 : 1;
  if (n === 0) return ring ? null : { seg: 0, mult: 0, src: 'miss' };
  if (n === 25) return mult === 3 ? null : { seg: 25, mult };
  return n <= 20 ? { seg: n, mult } : null;
}
