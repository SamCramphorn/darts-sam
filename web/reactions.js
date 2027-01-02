// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Reaction clips: a short cartoon (web/clips/) after an X01 visit, behind the
// "reactionClips" feature and the setting of the same name, which is off until
// chosen. 'big' shows the moments worth cheering, 'all' the teasing ones too.
// Muted: the app's own sounds and caller do the talking.
import { value } from './board.js';

const BIG_SCORES = new Set([100, 120, 121, 135, 140, 150, 160, 162, 167, 170, 171, 174, 177, 180]);
const NICKNAMES = new Set([3, 11, 22, 26, 45, 57, 66, 88, 99, 111]);
const LEAVES = { 2: 'madhouse', 6: 'basement', 40: 'tops' };

// The clip for the visit that `ev` has just ended: {clip, big, player}, or null.
export function reactionFor(before, after, ev) {
  const p = before.current;
  const won = after.winner === p, leg = after.legWon?.player === p, bust = after.bust === p;
  const ended = won || leg || bust || (after.turnOver && !before.turnOver)
    || (!after.turn.length && !before.turnOver && (ev.t === 'dart' || ev.t === 'visit' || (ev.t === 'next' && before.turn.length > 0)));
  if (!ended || (after.winner != null && !won)) return null;
  const big = clip => ({ clip, big: true, player: p });
  const tease = clip => ({ clip, big: false, player: p });
  if (bust) return tease('bust');
  const typed = ev.t === 'visit';
  const darts = typed ? [] : after.throws.slice(before.throws.length - before.turn.length);
  const total = typed ? ev.total : darts.reduce((sum, d) => sum + value(d), 0);
  const start = before.score[p] + before.turn.reduce((sum, d) => sum + value(d), 0);
  if (won || leg) {
    const thrown = after.throws.slice(before.legStart).filter(d => d.player === p).length;
    if (thrown === 9 && Number(before.opts.start) === 501) return big('ninedarter');
    if (start === 170) return big('170');
    if (start >= 100) return big('highfinish');
    return big(won ? 'matchwon' : 'gameshot');
  }
  const three = darts.length === 3;
  const sameBed = three && darts.every(d => d.seg === darts[0].seg);
  if (sameBed && darts[0].seg && darts.map(d => d.mult).sort().join('') === '123') return big('shanghai');
  if (BIG_SCORES.has(total)) return big(String(total));
  if (total > 100) return big('tonplus');
  if (three && darts.every(d => !d.mult)) return tease('miss');
  if (sameBed && darts[0].mult === 3) return tease('threeinabed');
  if (three && darts.map(d => `${d.mult}x${d.seg}`).sort().join() === '3x1,3x20,3x5') return tease('champagne');
  if (NICKNAMES.has(total)) return tease(String(total));
  if (!typed && (before.opts.out ?? 'double') === 'double' && (start === 50 || (start <= 40 && start % 2 === 0))) return tease('double');
  if (LEAVES[start - total]) return tease(LEAVES[start - total]);
  const last = darts.at(-1);
  if (last?.seg === 25) return tease(last.mult === 2 ? 'bull' : '25');
  if (total < 20) return tease('low');
  return null;
}

// So the teasing ones stay funny: one a player a leg, and none twice in a match.
let told = { match: null, legs: new Set(), clips: new Set() };
export function allowed(reaction, mode, matchId, legStart) {
  if (!reaction || (mode !== 'big' && mode !== 'all')) return false;
  if (reaction.big) return true;
  if (mode !== 'all') return false;
  if (told.match !== matchId) told = { match: matchId, legs: new Set(), clips: new Set() };
  const key = `${reaction.player}:${legStart}`;
  if (told.legs.has(key) || told.clips.has(reaction.clip)) return false;
  told.legs.add(key);
  told.clips.add(reaction.clip);
  return true;
}

// The card takes no taps of its own, so nothing under it is blocked: a tap
// anywhere skips it, and still does what it was meant to do.
let card = null, timer = 0;
export function hideReaction() {
  if (!card) return;
  clearTimeout(timer);
  document.removeEventListener('pointerdown', hideReaction, true);
  card.remove();
  card = null;
}

export function showReaction(clip) {
  hideReaction();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  card = document.createElement('video');
  card.className = 'reaction-clip';
  card.muted = card.autoplay = card.playsInline = true;
  card.setAttribute('aria-hidden', 'true');  // the score itself is already said and shown
  card.src = `clips/${clip}.mp4`;
  card.defaultPlaybackRate = 1.4;  // 3 s of cartoon in about 2
  card.addEventListener('ended', hideReaction);
  card.addEventListener('error', hideReaction);  // (no connection: videos aren't kept for offline)
  document.body.append(card);
  document.addEventListener('pointerdown', hideReaction, true);
  timer = setTimeout(hideReaction, 4000);
}
