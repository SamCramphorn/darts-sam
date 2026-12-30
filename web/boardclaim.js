// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// One board owner: this tab claims the board while it scores by camera, and the server sends darts to the owner only
// (server/boardowner.py). Pure logic and markup, so node can test it (tests/boardclaim.test.mjs).
//   send(msg): put a message on the live line (false when it is not open)
//   storage: sessionStorage-like; the random per-tab token lives there and goes nowhere but to the server
//   onAsk(): the question appeared or went; onTaken(): another device took the board; onDecline(): "Not now"
import { t } from './i18n.js';

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createBoardClaim({ send, storage, onAsk = () => {}, onTaken = () => {}, onDecline = () => {} }) {
  let token = null, claimed = false, asking = false, declined = false, taken = false;
  let lastMatch = null;
  const getToken = () => {
    if (token) return token;
    try { token = storage.getItem('boardToken'); } catch { /* private mode */ }
    if (!token) {
      const b = new Uint8Array(16);
      globalThis.crypto.getRandomValues(b);
      token = Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
      try { storage.setItem('boardToken', token); } catch { /* private mode */ }
    }
    return token;
  };
  const setAsking = v => { if (asking !== v) { asking = v; onAsk(); } };
  return {
    token: getToken,
    asking: () => asking,
    taken: () => taken,
    clearTaken() { taken = false; },
    // Only the scoring tab reports match boundaries. No scores or player names.
    matchState(id, finished) {
      if (!claimed) return;
      const key = JSON.stringify([id, finished]);
      if (lastMatch !== key && send({ type: 'board_match', id, finished })) lastMatch = key;
    },
    // want: this tab should be scoring the board now (a game or the bull/accuracy screen on camera scoring)
    sync(want) {
      if (want && !claimed && !asking && !declined) { claimed = true; taken = false; send({ type: 'claim', token: getToken(), force: false }); }
      else if (!want) {
        if (claimed && lastMatch) send({ type: 'board_match', id: null, finished: false });
        lastMatch = null;
        if (claimed || asking) send({ type: 'release', token: getToken() });
        claimed = false; declined = false; setAsking(false);
      }
    },
    // the live line opened again: a claim made before has to be made again (the server held it for a grace)
    reopened() { lastMatch = null; if (claimed) send({ type: 'claim', token: getToken(), force: false }); },
    onMessage(ev) {
      if (ev.type !== 'board') return;
      if (ev.busy) { claimed = false; lastMatch = null; setAsking(true); }
      else if (ev.taken) { claimed = false; lastMatch = null; taken = true; setAsking(false); onTaken(); }
      else if (ev.owner) { claimed = true; setAsking(false); }
    },
    takeOver() {
      claimed = true;
      send({ type: 'claim', token: getToken(), force: true });
      setAsking(false);  // redraw can immediately send a replay command, which requires ownership
    },
    notNow() { declined = true; setAsking(false); onDecline(); },
  };
}

// The question shown in the game while another device is scoring this board, or the notice that one took it over.
export function boardAskBanner(asking, taken = false) {
  if (taken) return `<div class="knocked"><p class="warn">${esc(t('Another device took over this board. Camera scoring is paused for this game.'))}</p></div>`;
  if (!asking) return '';
  return `<div class="modal boardask"><div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="boardAskTitle">`
    + `<p class="warn" id="boardAskTitle">${esc(t('Another device is scoring this board. Take over?'))}</p><div class="modal-actions">`
    + `<button class="primary" data-act="board-takeover">${esc(t('Take over'))}</button>`
    + `<button class="ghost" data-esc data-act="board-notnow">${esc(t('Not now'))}</button></div></div></div>`;
}
