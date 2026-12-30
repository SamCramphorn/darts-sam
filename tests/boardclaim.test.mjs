// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/boardclaim.test.mjs
// One board owner in the app: the claim, the question, take over, not now, taken (web/boardclaim.js).
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = { getItem: () => null, setItem() {} };
const { createBoardClaim, boardAskBanner } = await import('../web/boardclaim.js');

function make() {
  const kept = new Map(), sent = [], calls = { ask: 0, taken: 0, decline: 0 };
  const c = createBoardClaim({
    send: m => { sent.push(m); return true; },
    storage: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) },
    onAsk: () => calls.ask++, onTaken: () => calls.taken++, onDecline: () => calls.decline++,
  });
  return { c, sent, calls, kept };
}

test('claims once when scoring starts, releases when it ends, token is random per tab and kept', () => {
  const { c, sent, kept } = make();
  c.sync(true); c.sync(true);
  assert.equal(sent.length, 1);
  assert.deepEqual({ ...sent[0], token: 0 }, { type: 'claim', token: 0, force: false });
  assert.match(sent[0].token, /^[0-9a-f]{32}$/);
  assert.equal(kept.get('boardToken'), sent[0].token);
  c.sync(false);
  assert.deepEqual(sent[1], { type: 'release', token: sent[0].token });
  c.sync(false);
  assert.equal(sent.length, 2);
  assert.notEqual(make().c.token(), c.token());
});

test('only the scoring tab sends match changes and repeats the state on reconnect', () => {
  const { c, sent } = make();
  c.matchState('one', false);
  assert.equal(sent.length, 0);
  c.sync(true);
  c.matchState('one', false);
  c.matchState('one', false);
  c.matchState('one', true);
  c.reopened();
  c.matchState('one', true);
  c.matchState('two', false);
  c.sync(false);
  assert.deepEqual(sent.filter(m => m.type === 'board_match').map(m => [m.id, m.finished]),
    [['one', false], ['one', true], ['one', true], ['two', false], [null, false]]);
});

test('busy asks; Take over claims by force; Not now declines and does not ask again', () => {
  const { c, sent, calls } = make();
  c.sync(true);
  c.onMessage({ type: 'board', owner: false, busy: true });
  assert.equal(c.asking(), true);
  assert.match(boardAskBanner(c.asking()), /Another device is scoring this board\. Take over\?.*board-takeover.*board-notnow/s);
  c.takeOver();
  assert.deepEqual(sent.at(-1), { type: 'claim', token: c.token(), force: true });
  assert.equal(c.asking(), false);
  c.onMessage({ type: 'board', owner: true });

  const n = make();
  n.c.sync(true);
  n.c.onMessage({ type: 'board', owner: false, busy: true });
  n.c.notNow();
  assert.equal(n.calls.decline, 1);
  n.c.sync(true);
  assert.equal(n.sent.length, 1);  // not asked again while declined
  n.c.sync(false);  // the game was paused/left: next time it claims afresh
  n.c.sync(true);
  assert.equal(n.sent.filter(m => m.type === 'claim').length, 2);
});

test('takeover claims the board before the redraw starts replay', () => {
  const sent = [];
  const c = createBoardClaim({
    send: m => sent.push(m),
    onAsk: () => { if (!c.asking()) sent.push({ type: 'replay' }); },
  });
  c.sync(true);
  c.onMessage({ type: 'board', busy: true });
  c.takeOver();
  assert.deepEqual(sent.slice(-2), [{ type: 'claim', token: c.token(), force: true }, { type: 'replay' }]);
});

test('taken pauses this game and shows a notice until the next claim', () => {
  const { c, calls } = make();
  c.sync(true);
  c.onMessage({ type: 'board', owner: true });
  c.onMessage({ type: 'board', owner: false, taken: true });
  assert.equal(calls.taken, 1);
  assert.match(boardAskBanner(c.asking(), c.taken()), /took over this board/);
  c.sync(false);
  assert.equal(c.taken(), true);  // the notice outlives the pause
  c.sync(true);
  assert.equal(c.taken(), false);
  assert.equal(boardAskBanner(false, false), '');
});

test('a reopened live line claims again only if this tab held the board', () => {
  const { c, sent } = make();
  c.reopened();
  assert.equal(sent.length, 0);
  c.sync(true);
  c.reopened();
  assert.equal(sent.length, 2);
});
