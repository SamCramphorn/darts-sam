// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What somebody new starts with while the feature newDefaults is on (server/features.py): the TV view, Simple mode,
// and a caller who says each dart. The rules only, with nothing from app.js, so the tests can try them.
//
// They are saved as the settings of whoever is new. A setting nobody touched goes on meaning what it always has, so
// nothing changes for those who play here already. New is where no game has been played or begun, and none of these was set:
//   a guest's device on the website. Theirs stay on the device, not queued for the server: they may turn out to
//     have an account with settings of its own (signedIn, below);
//   an account made a moment ago, on such a device;
//   the server at home (app.js, newHere).

// tvCam 'cameras': the TV view zooms in only while cameras score. Tapping darts in by hand takes the whole board.
// (Not so in the sports, and the drills with one bed to aim at: they are framed in every view.)
// phoneTv 'cameras': on a phone the TV view itself waits for them. It makes the board small there, and people tap it.
export const NEW_DEFAULTS = Object.freeze({ view: 'tv', tvCam: 'cameras', phoneTv: 'cameras', simple: true, voice: true, eachDart: true });

// (every saved copy has voice, off unless it was switched on: only on is it somebody's choice)
const untouched = s => !s?.voice && Object.keys(NEW_DEFAULTS).every(k => k === 'voice' || s?.[k] === undefined);
// (recent: the finished games. One still going on another device is known by the darts on record.)
export const isNew = store => !store.get('match', null) && !store.get('recent', []).length && !store.get('totals', null)?.darts
  && !Object.keys(store.get('pending', {})).length && untouched(store.get('settings', null));

// A new guest is given them. Returns their settings from now on.
export function giveGuest(store) {
  const settings = { ...store.get('settings', null), ...NEW_DEFAULTS };
  store.set('settings', settings);
  store.set('newDefaults', true);  // given, not chosen
  return settings;
}

// Somebody has signed in here. fresh: to an account made just now. It takes what the guest was given, and all they
// changed, or is given them now (on: the feature is). An account from before has its own settings, or never changed
// any: what the guest was given goes, and what they changed themselves is put on the account's (sync.js).
// Returns whether the settings on this device are different now.
export function signedIn({ store, data, fresh, on }) {
  const given = store.get('newDefaults', false), settings = store.get('settings', null);
  store.set('newDefaults', null);
  if (fresh) {
    if (!given && !(on && isNew(store))) return false;
    store.set('settings', null);  // so that every one of them counts as changed here, and is sent
    data.saveSetting('settings', given ? settings : { ...settings, ...NEW_DEFAULTS });
    return true;
  }
  if (!given) return false;
  const chosen = store.get('settingsChanged', []).map(([k]) => k);
  const own = Object.entries(settings ?? {}).filter(([k]) => !(k in NEW_DEFAULTS) || chosen.includes(k));
  store.set('settings', own.length ? Object.fromEntries(own) : null);
  return true;
}
