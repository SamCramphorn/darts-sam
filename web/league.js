// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Online leagues, the parts with no screen in them: what a member should do next, what
// a match's line says, which round it is, and when a board's picture has stopped arriving.
// `league` is what the host says of one (server/leagues.py, view). The host owns the
// fixtures, the table and the results: nothing here decides any of them.

export const MIN_PLAYERS = 3, MAX_PLAYERS = 16;

// Everyone meets everyone once: an even number takes one round fewer than players, an odd
// one as many rounds as players, one sitting out each.
export const roundCount = players => (players % 2 ? players : players - 1);

// The round being played: the first whose day has not passed, or the last.
export function roundNow(league, now) {
  const ahead = league.matches.filter(m => m.due > now).map(m => m.round);
  return ahead.length ? Math.min(...ahead) : league.rounds;
}

export const otherOf = (m, me) => (m.a === me ? m.b : m.a);
export const isGoing = m => m.room?.status === 'playing' || m.room?.status === 'confirming';

const day = ts => new Date(ts).toDateString();  // (the reader's own day)

// The one thing to do now: {kind, match}, the first of these that is true.
//   here: the other is in the room · going: it is being played · today: arranged for today ·
//   answer: times to answer · overdue · next: nothing arranged · later: arranged for a later day ·
//   waiting: my times are not answered yet · done: nothing left to play
export function nextThing(league, now) {
  if (league.status !== 'running' || league.me == null) return null;
  const mine = league.matches.filter(m => m.mine && m.canPlay).sort((a, b) => a.due - b.due || a.slot - b.slot);
  if (!mine.length) return { kind: 'done' };
  const arranged = m => m.agreedAt != null && (m.agreedAt > now || day(m.agreedAt) === day(now));
  const asked = m => m.offer && m.offer.by === league.me;
  const byTime = mine.filter(arranged).sort((a, b) => a.agreedAt - b.agreedAt);
  const first = [
    ['here', mine.find(m => m.room?.status === 'lobby' && m.room.otherThere)],
    ['going', mine.find(isGoing)],
    ['today', byTime.find(m => day(m.agreedAt) === day(now))],
    ['answer', mine.find(m => m.offer && m.offer.by !== league.me)],
    ['overdue', mine.find(m => m.overdue && !arranged(m) && !asked(m))],
    ['next', mine.find(m => !arranged(m) && !asked(m))],
    ['later', byTime[0]],
    ['waiting', mine.find(asked)],
  ].find(([, m]) => m);
  return { kind: first[0], match: first[1] };
}

// What a match's line says, by name (the screen has the words):
//   played, settled, void, open, arranged, answer, waiting, overdue, stopped, held
export function lineState(m, me, now) {
  if (m.how === 'settled' || m.how === 'expired') return m.winner == null ? 'nopoints' : 'settled';
  if (m.how === 'void') return 'void';
  if (m.how != null) return 'played';  // on the board, a walkout after Leg 1, or its player has left the league
  if (m.held) return 'held';
  if (m.stopped) return 'stopped';
  if (m.mine) {
    if (m.offer) return m.offer.by === me ? 'waiting' : 'answer';
    if (m.agreedAt != null && m.agreedAt > now) return 'arranged';
  }
  return m.overdue ? 'overdue' : 'open';
}

// The legs of a match as player n sees them, or in its own order (n left out).
export const legsFor = (m, n = null) => (!m.legs ? null : n === m.b ? [m.legs[1], m.legs[0]] : m.legs);

export const wasLeft = m => m.how === 'left' || m.how === 'forfeit';

// Is the other's picture arriving? Fed the count of pictures received so far, now and then.
//   'waiting' at first, 'here' while the count grows, 'gone' once it has stood still for quietMs.
// (A connection that never comes up says so nowhere else: see specs, section 7.)
export function pictureWatch(quietMs = 20000) {
  let frames = 0, since = null, seen = false;
  return {
    feed(count, now) {
      since ??= now;
      if (count > frames) { seen = true; since = now; }
      frames = count;  // (a new connection counts from nought again)
      return this.state(now);
    },
    state: now => (since != null && now - since >= quietMs ? 'gone' : seen ? 'here' : 'waiting'),
    // start over: a camera was switched, or somebody pressed Try again
    reset() { frames = 0; since = null; seen = false; },
  };
}

// While a match waits for the live view, whose turn it is to say what: from the room's own
// word on it (room.league), for the player `me`. null: nothing holds the match.
//   mine: my camera is off · theirs: the other's is · lost: both on, nothing gets through.
//   over: the wait is up, so there is something to choose.
export function viewTrouble(said, me, now) {
  if (!said || said.withoutView || said.endedBy) return null;
  const off = said.cameraOffSince ?? {}, other = Object.keys(off).find(id => id !== me);
  const kind = off[me] != null ? 'mine' : other ? 'theirs' : said.pictureLostAt != null ? 'lost' : null;
  if (!kind) return null;
  const since = kind === 'mine' ? off[me] : kind === 'theirs' ? off[other] : said.pictureLostAt;
  const left = Math.max(0, since + said.waitMs - now);
  return { kind, left, over: left === 0, answered: (said.saidPlayOn ?? []).includes(me) };
}
