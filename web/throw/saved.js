// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What the throw analyser keeps, on this device only (the browser's own database): each
// player's set-up, and the visits they chose to save by pressing Save. Numbers only: angles are worked out
// from the body's points. Never film or a picture: a recording lives in memory, for the replay (screens/throw.js).
//   setups: { player, hand, at, base }      base: createGuide's, analyse.js
//   visits: { id, at, player, hand, fps, slow, size, base, throws: [{ from, ...pack() }], star }
//           star: which of its darts (0 to 2) the player's others are laid over, or null
//   player: their number, with the account in front of it where somebody is signed in (whose)
import { store } from '../app.js';

const DB = 'dartssam-throws';
// Several people may sign in on one device, and every account has a player 1: nobody is shown another account's.
const owner = () => store.get('owner', null);
const whose = (player, of = owner()) => (of == null ? player : `${of}/${player}`);
const within = (v, of) => (of == null ? typeof v.player === 'number' : String(v.player).startsWith(`${of}/`));

const asked = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
async function use(mode, fn) {
  const open = indexedDB.open(DB, 2);
  open.onupgradeneeded = () => {
    const { objectStoreNames: had } = open.result;
    if (had.contains('throws')) open.result.deleteObjectStore('throws');  // the very first version's: film, and not whose it was
    if (had.contains('visits')) {  // the version after it could keep the film with a visit: taken out of every one
      const all = open.transaction.objectStore('visits').openCursor();
      all.onsuccess = () => {
        const at = all.result;
        if (!at) return;
        const { video, ...rest } = at.value;
        if (video !== undefined) at.update(rest);
        at.continue();
      };
      return;
    }
    open.result.createObjectStore('setups', { keyPath: ['player', 'hand'] });
    open.result.createObjectStore('visits', { keyPath: 'id', autoIncrement: true });
  };
  const db = await asked(open);
  try {
    const tx = db.transaction(['setups', 'visits'], mode), end = new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = tx.onabort = () => reject(tx.error); });
    const got = await fn(tx.objectStore('visits'), tx.objectStore('setups'));
    await end;
    return got;
  } finally { db.close(); }
}
// Looking is not keeping: where there is no database none is made.
const there = async () => (indexedDB.databases ? (await indexedDB.databases()).some(d => d.name === DB) : new Promise(resolve => {
  const open = indexedDB.open(DB);  // an older browser doesn't list them: one that would be new is given up again
  open.onupgradeneeded = () => open.transaction.abort();
  open.onsuccess = () => { open.result.close(); resolve(true); };
  open.onerror = () => resolve(false);
}));
const look = async (fn, none) => (await there() ? use('readonly', fn) : none);
const change = async fn => { if (await there()) await use('readwrite', fn); };

// Film kept by an earlier version is taken out (above) as soon as the database is opened: app.js asks for it at the start.
export const clean = () => change(async () => {});

export const keepSetup = (player, hand, base) => use('readwrite', (_, setups) => asked(setups.put({ player: whose(player), hand, at: Date.now(), base })));
export const setupOf = async (player, hand) => (await look((_, setups) => asked(setups.get([whose(player), hand])), null))?.base ?? null;
// Only what is named here is written, whatever it is given.
export const save = ({ at, player, hand, fps, slow, size, base, throws, star = null }) => use('readwrite', visits => asked(visits.add({ at, player: whose(player), hand, fps, slow, size, base, throws, star })));
// A player's visits, the newest first.
export const visitsOf = async player => (await look(visits => asked(visits.getAll()), [])).filter(v => v.player === whose(player)).reverse();
export const remove = id => change(visits => asked(visits.delete(id)));
// Every visit and set-up of one player, or (no player given) of everybody in this account, or in the one named.
export const removeAll = (player = null, of = owner()) => change(async (visits, setups) => {
  for (const kept of [visits, setups]) for (const v of await asked(kept.getAll())) {
    if (player == null ? within(v, of) : v.player === whose(player, of)) kept.delete(v.id ?? [v.player, v.hand]);
  }
});
// dart: which one of that visit the others are laid over from now on, in place of any other of that player and hand.
export const star = (id, dart) => change(async visits => {
  const all = await asked(visits.getAll()), mine = all.find(v => v.id === id);
  for (const v of all) {
    const now = v.id === id ? dart : null;
    if (mine && v.player === mine.player && v.hand === mine.hand && v.star !== now) visits.put({ ...v, star: now });
  }
});
// A player made while offline gets another number from the server (app.js, synced), and a guest's, once they have signed in,
// goes into their account. pairs: [[old, new]].
export const renumber = pairs => change(async (visits, setups) => {
  const to = new Map(pairs.flatMap(([old, id]) => [[old, whose(id)], [whose(old), whose(id)]])), moved = [];
  for (const kept of [visits, setups]) for (const v of await asked(kept.getAll())) if (to.has(v.player)) moved.push([kept, v]);
  for (const [kept, v] of moved) if (kept === setups) kept.delete([v.player, v.hand]);
  for (const [kept, v] of moved) kept.put({ ...v, player: to.get(v.player) });
});
