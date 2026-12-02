// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Playing on the website without signing in (account.guest, see account.js), the parts that
// are rules and not screens: kept here, with nothing from app.js, so the tests can try them.
//
// A guest with nobody on the list starts with a player called "Guest" already seated, so a game
// is one tap away. The device remembers that player ('guestPlayer'), and when they sign in it
// takes their account's name, so its games go into the account's own player (see adopt).
// Each game a guest finishes sends the site one count (gameCount), and nothing else.

// account: as createAccount makes it. players: the people on the list (no computer players).
// data: as createSync makes it. setup: the menu's {players} picked. name: t('Guest').
// Returns the player made, or null when there was no need for one.
export function seatGuest({ account, players, setup, data, store, name }) {
  if (!account.guest || players.length) return null;
  const p = data.addPlayer(name);
  setup.players = [p.id];
  store.set('guestPlayer', { id: p.id, name: p.name });
  return p;
}

// Just signed in, on a device where a guest played: the "Guest" player made for them is given
// the account's name, as if it had been called that all along. The server has not heard of it
// yet (nothing is sent while signed out), so its queued 'add' goes up under the new name and is
// put together with the account's own player of that name (sync.js, pushPlayers). Left alone if
// the guest renamed it, it has gone, or another player here already has the account's name.
// Returns whether it was renamed.
export function adopt({ account, store, data }) {
  const kept = store.get('guestPlayer', null);
  if (!account.account || !kept) return false;
  store.set('guestPlayer', null);
  const nick = account.account.nickname, all = store.get('players', []);
  const p = all.find(o => o.id === kept.id);
  if (!p || p.name !== kept.name || all.some(o => o.id !== p.id && o.name.toLowerCase() === nick.toLowerCase())) return false;
  try { return data.renameUnsent(p.id, nick); } catch { return false; }  // a name the app would not take
}

// What the site is told of a finished game: which game, how many legs, how many darts. The darts
// are counted as the server counts everyone's (db.total_darts): a visit typed as one number has
// no single darts, and a computer player's were never thrown.
export function gameCount(match, s) {
  return {
    game: match.gameId,
    legs: s.legsEnded + 1,
    darts: s.throws.filter(t => t.src !== 'visit' && t.src !== 'bot').length,
  };
}

// A guest's game has been won (s: compute(match) after the winning dart): send its count, once
// per game, however often it is won again after an undo. send(body) does the sending.
export function countGuestGame({ account, store, match, s, send }) {
  if (!account.guest || s.winner == null || !match?.id) return false;
  const sent = store.get('guestCounted', []);
  if (sent.includes(match.id)) return false;
  store.set('guestCounted', [...sent, match.id].slice(-20));
  send(gameCount(match, s));
  return true;
}
