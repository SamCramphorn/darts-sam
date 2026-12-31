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

// Where someone was going when they were asked to sign in, so that they get there whichever way they do it: an
// invite to an online room (#/online/join/<CODE>), a tournament's link (#/tournament/join/<CODE>), a league's (#/league/join/<CODE>), or the Online or
// Online tournaments page they pressed "Sign in" on. One at a time (the latest), for 10 minutes like the pair code,
// and dropped once they are there, signed in. In localStorage: the link in a sign-in email opens in a tab of its own.
const GOING_KEY = 'going';
export const tvScanIn = hash => /^#\/tv-approve\/([\w-]{32})$/.exec(hash)?.[1] ?? '';
export const cupCodeIn = hash => (/^#?\/tournament\/join\/([A-Za-z0-9]{6})\/?(?:\?.*)?$/.exec(hash ?? '')?.[1] ?? '').toUpperCase();
export const leagueCodeIn = hash => (/^#?\/league\/join\/([A-Za-z0-9]{6})\/?(?:\?.*)?$/.exec(hash ?? '')?.[1] ?? '').toUpperCase();
export const roomCodeIn = hash => (/^#?\/online\/join\/([A-Za-z0-9]{3}-?[A-Za-z0-9]{3})\/?(?:\?.*)?$/.exec(hash ?? '')?.[1] ?? '').replace('-', '').toUpperCase();
// The page an address asks for, of the two that need an account: 'online', 'cups' or ''.
export const pageIn = hash => (/^#?\/online\/?(?:\?.*)?$/.test(hash ?? '') ? 'online' : /^#?\/tournament\/online\b/.test(hash ?? '') ? 'cups' : '');
// to: {room: code}, {cup: code}, {league: code}, {page: 'online'} or {page: 'cups'}
export function keepGoing(storage, to, now) {
  try { storage.setItem(GOING_KEY, JSON.stringify({ ...to, at: now })); } catch { /* private mode: it lives in the address meanwhile */ }
}
// What was kept, as the app opens it ({screen, ...}), or null; one over 10 minutes old is dropped.
export function keptGoing(storage, now) {
  try {
    const k = JSON.parse(storage.getItem(GOING_KEY));
    if (k && now - k.at >= 0 && now - k.at < KEEP_MS) {
      if (typeof k.tv === 'string' && /^[\w-]{32}$/.test(k.tv)) return { screen: 'tvApproval', scan: k.tv };
      if (typeof k.room === 'string') return { screen: 'online', joinCode: k.room };
      if (typeof k.cup === 'string') return { screen: 'tournament', cup: { view: 'join', code: k.cup } };
      if (typeof k.league === 'string') return { screen: 'tournament', league: { view: 'join', code: k.league } };
      if (k.page === 'online') return { screen: 'online' };
      if (k.page === 'cups') return { screen: 'tournament', cup: { view: 'list' } };
    }
  } catch { /* nothing usable */ }
  dropGoing(storage);
  return null;
}
export function dropGoing(storage) {
  try { storage.removeItem(GOING_KEY); } catch { /* nothing to drop */ }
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
