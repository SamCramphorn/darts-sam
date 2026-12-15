// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The code that came with the link the cameras' computer shows (#/pair/<CODE>), kept in this
// tab's sessionStorage for 10 minutes so a person who is signed out can sign in (by any
// method, which may leave the page) and land back on Cameras with the code filled in.
// It is dropped once used or refused. The code alone never pairs: Connect does (screens/cameras.js).
// Pure, with the storage and the clock passed in. Tested in tests/pairlink.test.mjs.
export const KEEP_MS = 10 * 60 * 1000;
const KEY = 'pairCode';

// The code in an address's hash ('#/pair/abc234'), upper case, or ''.
export const pairCodeIn = hash => (/^#?\/pair\/([A-Za-z0-9]{6})\/?(?:\?.*)?$/.exec(hash ?? '')?.[1] ?? '').toUpperCase();

export function keepPairCode(storage, code, now) {
  try { storage.setItem(KEY, JSON.stringify({ code, at: now })); } catch { /* private mode: it lives in the address meanwhile */ }
}
// The kept code if it is under 10 minutes old; an older one is dropped.
export function keptPairCode(storage, now) {
  try {
    const k = JSON.parse(storage.getItem(KEY));
    if (k && typeof k.code === 'string' && now - k.at >= 0 && now - k.at < KEEP_MS) return k.code;
  } catch { /* nothing usable */ }
  dropPairCode(storage);
  return '';
}
export function dropPairCode(storage) {
  try { storage.removeItem(KEY); } catch { /* nothing to drop */ }
}

// Connect: the one place a code is claimed. call(path, method, body) is the app's; on success the kept
// code is used up, and on a 404 (wrong, or run out) it is dropped. Says what happened:
// {kind: 'ok'} | {kind: 'signedout'} | {kind: 'gone', message} | {kind: 'error', message}
export async function claimPairCode(call, storage, code) {
  try {
    await call('/api/pair/claim', 'POST', { code });
  } catch (e) {
    if (e.signedOut) return { kind: 'signedout' };
    if (e.status === 404) { dropPairCode(storage); return { kind: 'gone', message: e.message }; }
    return { kind: 'error', message: e.message };
  }
  dropPairCode(storage);
  return { kind: 'ok' };
}
