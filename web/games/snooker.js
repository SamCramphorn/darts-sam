// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Snooker tracks which balls are left and lets a scoring break carry on across visits.
import { pairState, pairName, syncPairScores } from '../teams.js';
import { throwAt } from '../bot.js';
import { t, tp } from '../i18n.js';
import { advicePrompt, initPlayLimit, option, toggle, recap, visitFeedback, esc } from './sports.js';

const colours = ['Yellow', 'Green', 'Brown', 'Blue', 'Pink', 'Black'];
const redCount = s => s.opts.reds ?? 15;
const segment = (s, value) => s.opts.singleRed ? value : value === 7 ? 25 : value + 14;
const ball = (s, value) => t(colours[value - 2]) + ' · ' + (segment(s, value) === 25 ? t('Bull') : segment(s, value));
const colourTurn = s => s.on === 0;
const needsChoice = s => colourTurn(s) && s.opts.callColour && !s.called;
const required = s => s.on || s.called;
const points = n => tp(n, '{n} point', '{n} points');

// A tied black is re-spotted. A turn limit can also end a frame with balls left.
export const clearedBlack = (before, after) => before.on === 7 && after.pots?.at(-1) === 7
  && before.framesPlayed !== after.framesPlayed;

function rack(s) {
  s.frameTurns = 0;
  s.redsLeft = redCount(s);
  s.available = Array.from({ length: s.redsLeft }, (_, i) => i + 1);
  s.on = 1; // 1 = red, 0 = free colour, 2–7 = ordered clearance
  s.called = null;
  s.scores = [0, 0];
  syncPairScores(s, s.scores);
  s.breakDarts = 0;
  s.breakScore = 0;
}

function aim(s) {
  if (s.on === 1) return s.opts.singleRed ? t('Single 1') : t('Hit a highlighted red');
  if (needsChoice(s)) return t('Choose a colour');
  if (!required(s)) return t('Hit any colour');
  const value = required(s), n = segment(s, value);
  const bed = n === 25 ? (s.opts.blackInner ? t('Inner bull') : t('Either bull'))
    : s.opts.potSingles ? t('Single {n}', { n }) : t('Aim at {n}', { n });
  return bed + ' · ' + t(colours[value - 2]) + ' · ' + points(value);
}

function target(s) {
  if (s.on === 1) return { seg: s.opts.singleRed ? 1 : s.available[0], mult: 1 };
  if (!required(s)) return null;
  const seg = segment(s, required(s));
  return { seg, mult: seg === 25 ? 2 : 1 };
}

function endFrame(s, p, limited = false) {
  const tied = s.scores[0] === s.scores[1];
  if (tied && !limited) {
    s.on = 7;
    s.frameTurns++;
    s.passTo = 1 - p;
    recap(s, t('Tied frame'), t('Black decides'), false, s.players[s.rotation?.[1 - p] ?? (1 - p)]);
    s.breakScore = 0;
    s.breakDarts = 0;
    return;
  }
  s.frameLimited = limited;
  const won = +(s.scores[1] > s.scores[0]);
  if (!tied) s.frames[won]++;
  s.framesPlayed++;
  const remaining = (s.opts.bestOf ?? 1) - s.framesPlayed;
  const lead = s.frames[0] - s.frames[1];
  const done = remaining <= 0 || Math.abs(lead) > remaining;
  if (done) s.winner = lead === 0 ? -1 : lead > 0 ? 0 : 1;
  const max = s.breakScore === 147;
  const small = `${pairName(s, 0)} ${s.scores[0]} — ${s.scores[1]} ${pairName(s, 1)}`;
  s.passTo = s.framesPlayed % 2;
  const title = tied ? t('Frame drawn') : limited && !done ? t('{name} wins!', { name: pairName(s, won) })
    : max ? t('Maximum 147!') : t('Frame won');
  recap(s, title, small, !tied, s.players[s.rotation?.[s.passTo] ?? s.passTo] + ' · ' + t('Next frame'));
  if (done) s.recap.next = result(s);
  else rack(s);
}

function result(s) {
  if (s.winner < 0) return t('Match drawn.');
  const won = t('{name} wins!', { name: pairName(s, s.winner) });
  return s.opts.bestOf > 1 ? won + ' · ' + t('Frames') + ' ' + s.frames.join(' — ') : won;
}

export default {
  id: 'snooker', name: 'Snooker', collection: 'world-of-sports', kind: 'match', minPlayers: 2, maxPlayers: 2, showTotal: false,
  blurb: 'Score the most points by hitting a red, then a colour. After a miss, the next turn starts on red while any remain.',
  intro: [
    'A 1972 British patent application showed a rectangular dartboard laid out like a snooker table. Here, numbered wedges stand in for the balls.',
    'Hit a red for one point, then choose a colour. Black is worth seven. Miss and your opponent takes over. Finish the frame with the most points.',
  ],
  options: [
    option('reds', 'Reds', [3, 6, 10, 15], 15, 'Start with fewer reds for a quicker frame.', false),
    option('bestOf', 'Best of', [1, 3, 5], 1, 'Win more than half the frames.', false),
    option('singleRed', 'Red targets', [[false, 'Numbered reds'], [true, 'Single 1']], false, 'Use each red number once or repeat single 1 with colours on 2 to 7.'),
    toggle('callColour', 'Nominate colour', 'Choose a colour before throwing. Only that colour can score on your next dart.'),
    { ...toggle('blackInner', 'Inner bull only', 'Only the centre bull pots black.'), visible: o => !o.singleRed },
    toggle('shortBreak', 'Three-dart limit', 'Pass play after three darts even if every dart scores.'),
    toggle('snookerFoul', 'Foul penalty', 'A wrong ball awards the opponent at least four points. A complete miss awards none.'),
    toggle('potSingles', 'Singles only', 'Doubles and trebles cannot pot numbered balls.'),
    option('playLimit', 'Turns per side per frame', [12, 24, 36, [0, 'Unlimited']], 36,
      'A turn includes the whole scoring break. After equal turns at the limit, the higher score wins. Tied frames count as draws.'),
  ],
  initOpts: initPlayLimit,
  init(n, opts = {}) {
    const state = { opts, ...pairState(opts), frames: [0, 0], framesPlayed: 0, passTo: 0 };
    rack(state);
    return state;
  },
  turnStart(s) {
    if (s.rotation) s.rotation[s.current % 2] = (s.current + 2) % 4;
    s.visitPoints = 0;
  },
  out: (s, i) => i !== (s.rotation?.[s.passTo] ?? s.passTo),
  nominate(s, seg) {
    if (colourTurn(s) && s.opts.callColour && Number.isInteger(seg) && seg >= 2 && seg <= 7) s.called = seg;
  },
  dart(s, d) {
    const p = s.current % 2;
    if (s.turn.length === 1) s.pots = [];
    s.breakDarts++;
    const red = s.on === 1;
    const numbered = d.mult > 0 && (!s.opts.potSingles || d.mult === 1);
    const isRed = s.opts.singleRed ? d.seg === 1 && d.mult === 1 : numbered && s.available.includes(d.seg);
    const value = s.opts.singleRed ? d.seg : d.seg === 25 ? 7 : d.seg - 14;
    const isColour = value >= 2 && value <= 7 && (d.seg === 25
      ? !s.opts.singleRed && (d.mult === 2 || (!s.opts.blackInner && d.mult === 1)) : numbered);
    if (needsChoice(s) && d.src === 'bot') s.called = 7;
    const pot = red ? isRed : isColour && !needsChoice(s) && (!required(s) || required(s) === value);
    let foul = 0;
    if (pot) {
      const gained = red ? 1 : value;
      s.pots.push(gained);
      s.scores[p] += gained;
      if (s.rotation) s.contributions[s.current] += gained;
      syncPairScores(s, s.scores);
      s.breakScore += gained;
      s.visitPoints += gained;
      if (red) {
        s.redsLeft--;
        s.available = s.available.filter(n => n !== d.seg);
        s.on = 0;
      } else if (colourTurn(s)) s.on = s.redsLeft ? 1 : 2;
      else if (s.on === 7) return endFrame(s, p, s.frameTurns + 1 === 2 * s.opts.playLimit);
      else s.on++;
    } else {
      if (s.opts.snookerFoul && d.mult && (isRed || isColour)) {
        foul = Math.max(4, required(s) || 0, isColour ? value : 1);
        s.scores[1 - p] += foul;
        syncPairScores(s, s.scores);
      }
      s.pots.push(-foul);
      if (colourTurn(s)) s.on = s.redsLeft ? 1 : 2;
    }
    s.called = null;
    if (!s.rotation && pot && s.turn.length < 3) return;
    const pass = !pot || (s.opts.shortBreak && s.breakDarts === 3);
    // A continuing break may span multiple three-dart visits or rotate partners.
    if (pass) {
      s.frameTurns++;
      if (s.frameTurns === 2 * s.opts.playLimit) return endFrame(s, p, true);
    }
    if (s.breakDarts === 3 || pass) s.breakDarts = 0;
    if (pass && colourTurn(s)) s.on = s.redsLeft ? 1 : 2;
    s.passTo = pass ? 1 - p : p;
    const prev = s.breakScore - s.visitPoints;
    const award = s.breakScore >= 100 && prev < 100 ? t('Century!') : s.breakScore >= 50 && prev < 50 ? t('50 break!') : '';
    const score = t('Break {n}', { n: s.breakScore });
    const title = !s.breakScore ? (foul ? t('Foul') : t('Miss')) : pass ? score : points(s.visitPoints);
    const detail = foul ? [s.breakScore && t('Foul'), pairName(s, 1 - p) + ' +' + foul].filter(Boolean).join(' · ')
      : !s.breakScore || !prev ? '' : pass ? points(s.visitPoints) : score;
    recap(s, title, [award, detail].filter(Boolean).join(' · '), !!award,
      (pass || s.rotation ? s.players[s.rotation?.[s.passTo] ?? s.passTo] : t('Continue')) + ' · ' + aim(s));
    if (pass) s.breakScore = 0;
  },
  visitLimit: s => s.rotation ? 1 : 3,
  shotLabel(s, dart, i) {
    const n = s.pots?.[i];
    if (!n) return t('Miss');
    if (n < 0) return t('Foul');
    return (n === 1 ? t('Red') : t(colours[n - 2])) + ' · +' + n;
  },
  landingState(before, dart, after) {
    // Keep the outgoing aim while the rack shows the result of this dart.
    return { pots: after.pots, lastVisitFeedback: after.recap,
      landedRack: before.framesPlayed === after.framesPlayed ? after : null,
      clearedBlack: clearedBlack(before, after) };
  },
  shotPrompt(s, { advice } = {}) {
    const prompt = advice ? advicePrompt(advice) : { headline: aim(s) };
    return { headline: prompt.headline, note: [s.breakScore && t('Break {n}', { n: s.breakScore }), prompt.note].filter(Boolean).join(' · ') };
  },
  result, visitFeedback, aim, needsChoice,
  advice(s) {
    if (s.on === 1 && !s.opts.singleRed && s.available.length)
      return { key: 'red', action: aim(s), route: [target(s)] };
    if (!colourTurn(s) || required(s) || needsChoice(s)) return null;
    const seg = segment(s, 7);
    return { key: 'colour', action: aim(s), context: t('Black') + ' (+7)',
      route: [{ seg, mult: seg === 25 && s.opts.blackInner ? 2 : 1 }] };
  },
  target: s => s.on === 1 && !s.opts.singleRed ? null : target(s),
  summary: (s, i) => ({ big: s.scores[i % 2], small: t('Frames') + ' · ' + s.frames[i % 2] }),
  hint: s => s.players[s.current] + ' · ' + aim(s),
  panel(s) {
    const rack = s.landedRack ?? s;
    const done = s.winner != null;
    const targetValue = required(rack);
    const reds = Array.from({ length: redCount(s) }, (_, i) => {
      const number = s.opts.singleRed ? 1 : i + 1;
      const gone = s.opts.singleRed ? i < redCount(s) - rack.redsLeft : !rack.available.includes(number);
      const label = t('Red') + ' · ' + number + (gone ? ' · ' + t('Potted') : '');
      return `<span class="snooker-ball red${gone ? ' potted' : !done && rack.on === 1 ? ' lit' : ''}" role="img" aria-label="${esc(label)}">${number}</span>`;
    });
    const balls = colours.map((c, i) => {
      const v = i + 2, seg = segment(s, v);
      const gone = s.clearedBlack || rack.on > v || (done && rack.on === 7 && rack.pots?.at(-1) === 7);
      const state = gone ? ' potted' : done ? '' : rack.called === v ? ' called' : !targetValue || targetValue === v ? ' lit' : '';
      const label = esc(ball(s, v) + ' · ' + points(v) + (gone ? ' · ' + t('Potted') : ''));
      const attrs = `class="snooker-colour ${c}${state}" aria-label="${label}" title="${label}"`;
      const content = `<span class="snooker-ball">${seg === 25 ? esc(t('Bull')) : seg}</span><small>+${v}</small>`;
      if (!done && colourTurn(rack) && s.opts.callColour && !s.landedRack)
        return `<button type="button" ${attrs} data-act="nominate" data-value="${v}" aria-pressed="${rack.called === v}">${content}</button>`;
      return `<span ${attrs} role="img">${content}</span>`;
    });
    return `<div class="snooker-rack"><div class="snooker-reds">${reds.join('')}</div>
      <div class="colour-balls">${balls.join('')}</div></div>`;
  },
  highlights(s) {
    if (s.on === 1) return (s.opts.singleRed ? [1] : s.available).map(seg => ({ seg, tone: 'Red', ...(s.opts.singleRed || s.opts.potSingles ? { mult: 1 } : {}) }));
    return colours.flatMap((tone, i) => {
      if (required(s) && required(s) !== i + 2) return [];
      const seg = segment(s, i + 2);
      const mult = seg === 25 ? (s.opts.blackInner ? 2 : 0) : (s.opts.potSingles ? 1 : 0);
      return [{ seg, tone, ...(mult ? { mult } : {}) }];
    });
  },
  bot(s, skill, random) {
    const bed = target(s) ?? { seg: segment(s, 7), mult: s.opts.singleRed ? 1 : 2 };
    return throwAt(bed, bed.seg === 25 ? skill.finish : skill.spread, random);
  },
};
