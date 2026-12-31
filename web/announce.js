// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What a screen reader says without being asked: the scores, a bust, whose throw it is, who has come into a room.
// It is all written into the one live region of index.html, which is never drawn again: one that arrives with its
// words already in it is mostly not read out.

import { t } from './i18n.js';

let waiting = [];
export function announce(text, first = false) {
  if (!text) return;
  waiting[first ? 'unshift' : 'push'](String(text));
  if (waiting.length === 1) setTimeout(flush, 30);  // (the rest of this redraw's news goes with it)
}
function flush() {
  const line = waiting.join(', ');
  waiting = [];
  const el = globalThis.document?.getElementById?.('scoresay');
  if (el) el.textContent = el.textContent === line ? line + '\u00a0' : line;  // the same words again are only read if the text changes
}

// Says what is new since `was`, and gives what to pass as `was` the next time.
export function tell(newsOf, was, ...args) {
  const { now, news } = newsOf(was, ...args);
  announce(news);
  return now;
}

// The news since a match was last drawn. was: what this gave as `now` then, or null. view: the match as it is shown;
// at: how many entries of its log have been thrown; scores: a line for each player.
export function gameNews(was, { id, view, at, scores, result }) {
  const [what, words] = view.winner != null ? ['won', result]
    : view.legWon ? ['leg', t('{name} won the {unit}', { name: view.players[view.legWon.player], unit: t(view.legWon.set ? 'set' : 'leg') })]
    : view.bust != null ? ['bust', t('{name} busted', { name: view.players[view.bust] })]
    : view.noOut != null ? ['noout', t("Can't check out")]
    : view.lastVisit?.total === 180 && !view.turn.length ? ['max', t('One hundred and eighty')] : ['', ''];
  const now = { id, scores, what: what && `${what} ${at}`, up: view.winner == null && view.players.length > 1 ? view.current : null };
  const same = was?.id === id ? was : null;
  const news = [
    now.what && now.what !== same?.what && (same || view.winner == null) ? words : '',
    scores.filter((line, i) => line !== same?.scores[i]).join(', '),
    now.up != null && now.up !== same?.up ? t('{name} to throw', { name: view.players[now.up] }) : '',
  ].filter(Boolean).join('. ');
  return { now, news };
}

// The news of a room since its lobby was last drawn: who has come, gone, or got ready. was and now: {id, seats}.
export function roomNews(was, room, isMine) {
  const now = { id: room.id, seats: new Map((room.seats ?? []).map(s => [s.isGuest ? `guest ${s.displayName}` : s.controllerAccountId, { name: s.displayName, ready: !!s.ready, mine: isMine(s) }])) };
  if (was?.id !== room.id) return { now, news: '' };
  const news = [];
  for (const [key, s] of now.seats) {
    if (s.mine) continue;
    const before = was.seats.get(key);
    if (!before) news.push(t('{name} has joined the room.', { name: s.name }));
    if (s.ready !== !!before?.ready) news.push(`${s.name}: ${t(s.ready ? 'Ready' : 'Not ready')}`);
  }
  for (const [key, s] of was.seats) if (!s.mine && !now.seats.has(key)) news.push(t('{name} has left the room.', { name: s.name }));
  return { now, news: news.join(' ') };
}
