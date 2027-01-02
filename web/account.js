// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The hosted version: who is signed in on this device.
//
// The server at home has no accounts and no /api/me address; finding one is
// how the app knows it is the hosted version (hosted). There each person signs
// in with Google, Apple or a code sent by email and has their own players, games and stats.
// Someone who has not signed in can play all the same (guest): what they do stays on this
// device until they sign in. The welcome page (locked) is for the home page's own address,
// for someone who has not chosen yet, and for a guest who has asked to sign in.
//
// The site can keep its home page at one address and the app at another (home,
// app: "home" and "site" in the server's host.json). At the home page's address
// (front) nobody is ever signed in: it is always the welcome page, and signing in
// happens at the app's.
//
// One person's data is also kept on the device (see sync.js) so the app works
// offline. DEVICE_KEYS is that data: it is cleared when they sign out, so the
// next person to sign in here starts empty instead of inheriting it.
export const DEVICE_KEYS = ['players', 'ops', 'renumbered', 'pending', 'dirty', 'darts', 'dartsq', 'boards', 'boardsq', 'boardsup', 'boardWear', 'moves', 'settingsSent', 'settingsRev', 'settingsChanged', 'settingsNoted', 'recent', 'settings', 'newDefaults', 'setup', 'match', 'liveSnapshot', 'totals', 'events', 'tournaments', 'tournamentsq', 'tourSeen', 'careerUndo', 'practiceResults', 'dailyDoubles', 'practiceDays', 'onlinePlayers', 'banterSaid', 'lastRandom', 'onlineTab'];

// On for everybody (RELEASED in server/features.py, which has the same). It is here too for an app that opens before the
// server has answered, or with no network: a feature is not off meanwhile.
export const RELEASED = ['dailyCard', 'dataExport', 'easierStart', 'newDefaults', 'phoneGame', 'phoneScoring', 'pullOut', 'shotClock', 'tournamentDesk', 'typedDarts'];

// request(path, method, body): resolves with the server's reply or rejects.
// store: {get(key, fallback), set(key, value)}.  onChange(): signed in or out.
// onClear(): somebody's data has just gone from the device, so what the app holds of it goes too.
// origin: the address the page is at.
export function createAccount({ request, store, onChange = () => {}, onClear = () => {}, origin = globalThis.location?.origin }) {
  let hosted = false, account = null, clientId = null, appleId = null, facebookId = null, email = false, helper = null, castAppId = null, iceServers = [], counting = false;
  let home = store.get('home', null);  // kept from last time, like the rest
  let app = store.get('front', null);  // kept from last time at the home page's address: where the app is
  let front = !!app;
  let rulesDue = null;  // the version of the rules for online play still to be agreed to (server/onlinesafety.py)
  // The features that are on here (server/features.py): those released, and what was on when last told.
  let features = [...new Set([...RELEASED, ...(store.get('features', null) ?? [])])].sort();
  // Has the server said, this time, whether it is the hosted version and who is
  // signed in? Until it has, the app goes by what it found last time ('hosted'
  // and 'owner' on the device), so it opens on the right page straight away.
  let known = false;
  // Each tab counts once, even across reloads. A fresh sign-in starts a new visit.
  // Keep only the capped count across sign-outs so returning users stay past the intro.
  const introKey = id => 'hubIntro:' + id;
  const introHere = () => introKey(account?.id ?? (out() ? 'guest' : store.get('owner', null) ?? 'local'));
  const tabVisits = new Map();
  function showHubIntro() {
    const key = introHere();
    if (!tabVisits.has(key)) {
      let visit;
      try { visit = Number(sessionStorage.getItem(key)); } catch { /* storage unavailable */ }
      if (!visit) {
        visit = Math.min(4, store.get(key, 0) + 1);
        store.set(key, visit);
        try { sessionStorage.setItem(key, String(visit)); } catch { /* use memory */ }
      }
      tabVisits.set(key, visit);
    }
    return tabVisits.get(key) <= 3;
  }
  // dailyCard (server/features.py): the same three, counted by the day. An app left open on a tablet by the board is one
  // visit that never ends, so there the intro never went. today: its day key.
  function newHere(today) {
    const key = introHere();
    if (store.get(key + ':day', null) !== today) {
      store.set(key + ':day', today);
      store.set(key, Math.min(4, store.get(key, 0) + 1));
    }
    return store.get(key, 0) <= 3;
  }
  const introOver = () => store.set(introHere(), 4);  // closed, or they have played: not shown here again

  const before = store.get('hosted', null);  // null: this device has never been told
  let tried = false;  // load() has been answered, or has failed
  const sure = is => { hosted = is; known = true; store.set('hosted', is); };
  const clear = () => { for (const k of DEVICE_KEYS) store.set(k, null); onClear(); };
  // Playing without an account (the hosted version, nobody signed in). The app opens all the
  // same: everything is kept on this device as it always is (sync.js), nothing is sent, and it
  // all goes to the account of whoever signs in here next. Where the home page has an address
  // of its own, opening the app's is already asking to play. Where they share an address the
  // welcome page comes first, until "Play without signing in" is pressed there (play): 'guest'
  // on the device remembers that it was.
  let asking = false;  // a guest has asked for the sign-in page (ask); play() goes back to the game
  const out = () => !front && (known ? hosted && !account : before === true && !store.get('owner', null));
  const entered = () => !!home || !!store.get('guest', null);
  function now(acc) {
    account = acc;
    if (!acc) { iceServers = []; rulesDue = null; }
    if (acc) asking = false;
    onChange();
  }

  return {
    showHubIntro, newHere, introOver,
    get hosted() { return hosted; },
    get account() { return account; },
    get clientId() { return clientId; },
    get facebookId() { return facebookId; },  // null: no "Continue with Facebook" on this site
    get appleId() { return appleId; },  // null: no "Sign in with Apple" on this site
    get castAppId() { return castAppId; },  // null: no Google Cast receiver configured
    get counting() { return counting; },  // the site counts what goes wrong (countError in app.js)
    get iceServers() { return account ? iceServers : []; },  // STUN/TURN servers for online WebRTC (signed-in only)
    get rulesDue() { return account ? rulesDue : null; },
    rulesAgreed() { rulesDue = null; },
    get features() { return features; },
    // What the server says is on. Whether that is news.
    setFeatures(names) {
      const was = features.join();
      features = Array.isArray(names) ? names : [];
      if (features.join() !== was) store.set('features', features);
      return features.join() !== was;
    },
    get email() { return email; },      // false: no signing in by email on this site
    get home() { return home; },        // the home page's address, when it is not the app's (else null)
    get app() { return app; },          // and the app's (null too when they are the same)
    get front() { return front; },      // this is the home page's address: the welcome page, whoever they are
    get known() { return known; },      // the server has said, this time, who is signed in (else: ask again)
    // Nothing to go by yet, from the server or from last time: wait for load() before drawing anything.
    get undecided() { return !known && before === null; },
    // Not known yet whether this is the hosted version: 'asking' until load() is through, 'unreached' when it
    // failed where the hosted version was found last time. '' once known (or a home server, by last time).
    get pending() { return known || before === false ? '' : !tried ? 'asking' : before ? 'unreached' : ''; },
    // The welcome page, and nothing else: always at the home page's own address; and, with nobody
    // signed in on the hosted version, until they choose to play without an account or while they
    // are signing in. With no network, whoever was last signed in on this device plays on.
    get locked() { return front || (out() && (asking || !entered())); },
    // The hosted version with nobody signed in, as far as is known: by the server's word this
    // time, and until it has answered by how things stood here last time. Nothing is sent to
    // the server meanwhile (app.js): what a guest has made is not offered to it.
    get signedOut() { return out(); },
    // Nobody is signed in on the hosted version, and they are playing all the same (see above).
    // True on the sign-in page too, for a guest who asked for it: it is who they are, not where.
    get guest() { return out() && entered(); },
    // "Play without signing in", or back from the sign-in page: the app, on this device alone.
    play() { asking = false; store.set('guest', true); onChange(); },
    // A guest asks to sign in: the sign-in page, until they have or they go back (play).
    ask() { asking = true; onChange(); },
    // The computer the person's cameras are plugged into, once paired:
    // {connected, cameras, platform}. null: none paired, or signed out.
    get helper() { return account ? helper : null; },

    async load() {
      let me;
      try { me = await request('/api/me', 'GET', undefined, 15000); } catch (e) {
        tried = true;
        if (e.status && e.status < 500) sure(false);  // answered, with no such address: the server at home
        return;                     // no network, or the site is just restarting: as last known, until asked again
      }
      tried = true;
      sure(!!me.hosted);
      clientId = me.google_client_id ?? null;
      appleId = me.apple_client_id ?? null;
      facebookId = me.facebook_app_id ?? null;
      castAppId = me.cast_app_id ?? null;
      counting = me.counting === true;
      iceServers = Array.isArray(me.ice_servers) ? me.ice_servers : [];
      email = !!me.email;
      this.setFeatures(me.features);
      rulesDue = me.rulesDue ?? null;
      helper = me.helper ?? null;
      home = me.home ?? null;
      store.set('home', home);
      app = me.app ?? null;
      front = !!home && !!app && origin === home;
      store.set('front', front ? app : null);
      now(front ? null : me.account ?? null);
    },
    // Ask again (has the helper connected yet?). Rejects if the server can't be reached.
    async refresh() {
      const me = await request('/api/me');
      if (front) return;
      helper = me.helper ?? null;
      iceServers = Array.isArray(me.ice_servers) ? me.ice_servers : [];
      if ((me.account?.id ?? null) !== (account?.id ?? null)) now(me.account ?? null);
    },
    // The server said "not signed in" to something: the session has run out.
    // (If the app opened with no network it has not asked who is signed in yet: now it can.)
    expired() {
      if (account) now(null); else if (!known) return this.load();
    },

    // Signing in by email, step one: have a code and a link sent to the address.
    async sendCode(address) {
      await request('/auth/email/start', 'POST', { email: address });
    },
    // provider and what it needs to be told:
    //   'google', 'apple', 'facebook'  {credential} what its button gave the page (and from
    //                      Apple, the first time only, {name}: the person's first name)
    //   'email'            {email, code}: the code they were sent, typed in
    //   'email/link'       {token}: from the link in the email
    // Someone new to the site gets an account there and then, and 'new' back ('unnamed' when the
    // sign-in said no name, as by email: the account and its player are "Player" until they give one);
    // anyone else 'in'.
    async signIn(provider, details) {
      const r = await request(`/auth/${provider}`, 'POST', details);
      const owner = store.get('owner', null);
      if (owner && owner !== r.account.id) clear();  // someone else's, left by a session that ran out
      if (!owner) store.set('settingsRev', null);  // a guest has seen no account's settings (signing out used to leave this behind)
      const key = introKey(r.account.id);
      tabVisits.delete(key);
      try { sessionStorage.removeItem(key); } catch { /* storage unavailable */ }
      store.set('owner', r.account.id);
      rulesDue = r.rulesDue ?? null;
      now(r.account);
      return r.new ? (r.named === false ? 'unnamed' : 'new') : 'in';
    },
    // Change the account's name; with player, their player of the old name takes it too.
    async rename(nickname, player = false) {
      const r = await request('/api/me', 'PATCH', { nickname, player });
      now(r.account);
    },
    async signOut() {
      await request('/auth/signout', 'POST');
      clear();
      store.set('owner', null);
      store.set('guest', null);  // the next person here chooses for themselves
      now(null);
    },
    // Delete the account and everything saved in it.
    async remove() {
      await request('/api/me', 'DELETE');
      if (account) for (const k of ['', ':day']) store.set(introKey(account.id) + k, null);
      clear();
      store.set('owner', null);
      store.set('guest', null);
      now(null);
    },
  };
}
