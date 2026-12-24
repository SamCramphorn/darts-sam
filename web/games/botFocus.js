// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Only the board looks back. Scoring and controls always use the live match.
export function botFocus(game, before, after, event) {
  if (game.collection !== 'world-of-sports' || event?.src !== 'bot' || !before || after.winner != null) return null;
  const finished = !!after.lastVisit || after.turnOver;
  if (event.t !== 'dart' && !(event.t === 'next' && finished && before.turn.length)) return null;
  if (!finished) {
    // Most darts leave the aim unchanged. Avoid a needless timer and redraw.
    const aim = s => JSON.stringify([game.target?.(s), game.highlights?.(s)]);
    if (aim(before) === aim(after)) return null;
  }
  const darts = event.t === 'dart' ? [...before.turn, event] : before.turn;
  return { before, darts, finished, until: Date.now() + (finished ? 2500 : 800) };
}
