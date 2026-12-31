// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { announce, gameNews, roomNews } from '../web/announce.js';
import { compute, newMatch } from '../web/engine.js';

const match = { ...newMatch('x01', ['Alex', 'Jo'], { start: 301 }), id: 'm1' };
const throws = (...darts) => { for (const [mult, seg] of darts) match.log.push({ t: 'dart', seg, mult }); };
let said = null;
const news = () => {
  const view = compute(match);
  const got = gameNews(said, { id: match.id, view, at: match.log.length, scores: view.players.map((p, i) => `${p} ${view.score[i]}`), result: 'Alex wins!' });
  said = got.now;
  return got.news;
};

test('announce: a match says its scores, whose throw it is, a bust and the winner, each once', () => {
  assert.equal(news(), 'Alex 301, Jo 301. Alex to throw');
  throws([3, 20], [3, 20]);
  assert.equal(news(), 'Alex 181');
  assert.equal(news(), '');  // drawn again: nothing new
  throws([3, 20]);
  assert.equal(news(), 'One hundred and eighty. Alex 121. Jo to throw');
  throws([1, 1], [1, 1], [1, 1]);
  assert.match(news(), /^Jo 298\. Alex to throw$/);
  throws([3, 20]);
  assert.equal(news(), 'Alex 61');
  throws([3, 20]);
  assert.match(news(), /^Alex busted\..*Jo to throw$/);
  throws([0, 0], [0, 0], [0, 0]);
  assert.equal(news(), 'Alex to throw');
  throws([3, 20], [3, 7], [2, 20]);
  assert.match(news(), /^Alex wins!/);
  assert.equal(news(), '');
});

test('announce: a room says who came, who is ready and who left, never the player at this device', () => {
  const seat = (id, name, ready = false) => ({ controllerAccountId: id, displayName: name, ready });
  const mine = s => s.controllerAccountId === 1;
  let was = roomNews(null, { id: 'r', seats: [seat(1, 'Alex')] }, mine);
  assert.equal(was.news, '');
  was = roomNews(was.now, { id: 'r', seats: [seat(1, 'Alex', true), seat(2, 'Jo')] }, mine);
  assert.equal(was.news, 'Jo has joined the room.');
  was = roomNews(was.now, { id: 'r', seats: [seat(1, 'Alex', true), seat(2, 'Jo', true)] }, mine);
  assert.equal(was.news, 'Jo: Ready');
  was = roomNews(was.now, { id: 'r', seats: [seat(1, 'Alex', true)] }, mine);
  assert.equal(was.news, 'Jo has left the room.');
});

test('announce: one redraw is one message, and the same words twice are still a change', async t => {
  const el = { textContent: '' };
  globalThis.document = { getElementById: () => el };
  t.after(() => { delete globalThis.document; });
  const said = async () => { await new Promise(r => setTimeout(r, 45)); return el.textContent; };
  announce('Jo 121'); announce('Treble 20', true);
  assert.equal(await said(), 'Treble 20, Jo 121');
  announce('Miss');
  assert.equal(await said(), 'Miss');
  announce('Miss');
  assert.equal(await said(), 'Miss\u00a0');
});
