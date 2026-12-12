// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Darts the cameras saw while a camera may have been knocked (the server tags them `held`, camhealth.py):
// kept aside for the current match, not in its log, until the player counts or removes each one, or the camera
// reads still again (release). A take-out that comes meanwhile is deferred until the list is empty.
// Pure: web/app.js does the pushing, web/screens/game.js the drawing. Tested in tests/knockhold.test.mjs.
export function createKnockHold() {
  let matchKey = null, darts = [], cams = new Set(), takeout = false;
  const forMatch = key => { if (key !== matchKey) { matchKey = key; darts = []; cams = new Set(); takeout = false; } };
  return {
    // the held darts of this match, in the order seen (a different match starts the list afresh)
    list(key) { forMatch(key); return darts.slice(); },
    add(key, dart) { forMatch(key); darts.push(dart); },
    // the i-th dart, taken out to be counted (the caller pushes it)
    accept(key, i) { forMatch(key); return i >= 0 && i < darts.length ? darts.splice(i, 1)[0] : null; },
    drop(key, i) { forMatch(key); if (i >= 0 && i < darts.length) darts.splice(i, 1); },
    // all of them, in order, and the list is empty
    release(key) { forMatch(key); const all = darts; darts = []; return all; },
    // cameras that are holding: camera_hold held:true adds one, held:false takes it away; true when none are left
    camera(id, held) { if (held) cams.add(id); else cams.delete(id); return cams.size === 0; },
    deferTakeout(key) { forMatch(key); takeout = true; },
    // a deferred take-out is due once the list is empty: true once, then not again
    takeoutDue(key) { forMatch(key); if (takeout && !darts.length) { takeout = false; return true; } return false; },
  };
}
export const knockHold = createKnockHold();
