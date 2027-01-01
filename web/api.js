// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { t } from './i18n.js';

// One request to the server, and what its answer means.
//
// sync.js tells two kinds of failure apart by whether the error has .status:
//   with .status     the server answered and said no: that change will never be
//                    accepted, so it is dropped from the queue
//   without .status  the server was not reached: keep the change and try later
// "You are not signed in" (401, hosted version only) must be the second kind:
// the games waiting on this device are fine, and go up after signing in.
//
// Not reached, the browser has only words of its own ("Failed to fetch"), so the app's are said instead. It stays a
// TypeError, as fetch's own is; .unreached tells it from a fault in the app (app.js counts those).
export async function request(fetchFn, url, method = 'GET', body, timeout = 10000) {
  let r;
  try {
    r = await fetchFn(url, {
      method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout?.(timeout),  // a server that is switched off can leave a request hanging
    });
  } catch (cause) {
    throw Object.assign(new TypeError(t("Couldn't reach Darts S.A.M. Check your connection and try again."), { cause }), { unreached: true });
  }
  if (r.ok) return r.status === 204 ? null : r.json();
  const said = await r.json().catch(() => ({}));
  const error = Object.assign(new Error(typeof said?.detail === 'string' ? said.detail : t("That didn't work. Try again.")), { body: said });  // (with what else it says)
  if (r.status === 401) error.signedOut = true; else error.status = r.status;
  throw error;
}
