// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Football-inspired match: win possession at the bull, then score on doubles.
import { option, initPlayLimit, shuffled, esc } from './sports.js';
import { teamName } from '../teams.js';
import { throwAt } from '../bot.js';
import { sportCamera } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const goalTarget = s => s.opts.target ?? 5;

const sideOf = (s, i) => s.opts?.teams?.[i] ?? i;
const sideName = (s, side) => s.opts?.teams ? teamName(side, s.opts) : s.players[side];

function scoreline(s) {
  // Older online rooms could admit extra seats. Keep their original full-time
  // dart count so a completed replay stays complete, but include every score.
  if (s.goals.length > 2) return s.goals.map((n, side) => sideName(s, side) + ' ' + n).join(', ');
  return tr('{first} {firstGoals}, {second} {secondGoals}', {
    first: sideName(s, 0),
    firstGoals: s.goals[0],
    second: sideName(s, 1),
    secondGoals: s.goals[1],
  });
}

// The thrower and the side in possession can be different. Only the latter
// carries the ball, even while the other side is trying to tackle.
export function footballCard(s) {
  const done = s.winner != null;
  const sides = s.goals.map((goals, side) => {
    const name = sideName(s, side);
    const active = !done && sideOf(s, s.current) === side;
    const won = done && s.winner >= 0 && sideOf(s, s.winner) === side;
    const owner = !done && s.possession === side;
    const possession = owner ? esc(tr('Ball with {name}', { name })) : '';
    const start = s.visitStart?.goals[side] ?? goals;
    const marks = Array.from({ length: goalTarget(s) }, (_, i) => {
      if (i >= goals) return '<i></i>';
      return `<i class="filled${i >= start ? ' scored' : ''}">⚽</i>`;
    });
    return `<div class="football-side side-${side}${won ? ' won' : active ? ' active' : ''}">
      <strong${owner ? ` title="${possession}"` : ''}>${owner ? `<span class="football-owner" role="img" aria-label="${possession}">⚽</span> ` : ''}${esc(name)}</strong>
      <b>${goals}</b><div class="football-goals" aria-hidden="true">${marks.join('')}</div></div>`;
  });
  return `<div class="football-card">${sides.join('<span aria-hidden="true">–</span>')}</div>`;
}

export default {
  id: 'football-soccer',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'Football (Soccer)',
  blurb: 'Win the ball at the bull, then hit a double to score a goal.',
  intro: [
    'A British patent published in 1941 paired a dartboard with a chart to track the ball. Here, win possession at the bull and shoot for goal on the doubles.',
    'Win the ball with your first dart and you have two shots at goal. Lose it to a tackle and you’ll have to win it back before you can score.',
  ],
  minPlayers: 2,
  maxPlayers: 2,
  bot: true, seeded: true,
  showTotal: false,
  options: [
    { key: 'target', label: 'Goals to win', choices: [[3, '3 goals'], [5, '5 goals'], [10, '10 goals']], default: 5,
      brief: v => tr('First to {n} goals', { n: v }),
      help: (v, opts) => opts?.teams ? tr('First to {n} goals', { n: v }) : tr('The first player to score {n} goals wins.', { n: v }) },
    { key: 'gainBall', house: true, label: 'Gain possession', default: 'either',
      choices: [['either', 'Either bull'], ['inner', 'Inner bull'], ['pair', 'Two outer or one inner']],
      help: () => tr('Hit the selected bull to take the ball. Two outer bulls must be in one turn.') },
    { key: 'loseBall', house: true, label: 'Lose possession', default: false,
      choices: [[false, 'Only when tackled'], [true, 'After a goalless turn']],
      help: () => tr('A goalless turn costs you the ball only if you started with it.') },
    { key: 'bullGoal', house: true, label: 'Bullseye goals', default: false,
      choices: [[false, 'Off'], [true, 'On']],
      help: () => tr('With the ball, the inner bull also scores a goal when enabled.') },
    { key: 'goalMode', house: true, label: 'Scoring double', default: 'any',
      choices: [['any', 'Any double'], ['fixed', 'Fixed'], ['random', 'Random'], ['changing', 'After each goal']],
      help: () => tr('Random picks one double for the whole match. After each goal draws a new double for both sides.') },
    { key: 'goalDouble', house: true, label: 'Double number', default: 20, min: 1, max: 20,
      visible: o => o.goalMode === 'fixed' || (!o.goalMode && !!o.goalDouble),
      help: () => tr('Choose any numbered double or require the same double for every goal, for example D16.') },
    option('playLimit', 'Round limit', [12, 20, [0, 'Unlimited']], 12,
      'Each side gets one visit per round. Reach the goal target first or lead after the last round. A tie is a draw.'),
  ],
  initOpts: initPlayLimit,
  init(n, opts = {}) {
    // A ten-goal match lasts at most 19 goals. One shuffled board covers it.
    const draw = ['random', 'changing'].includes(opts.goalMode) ? shuffled(20, opts.seed) : null;
    const selected = opts.goalMode === 'any' ? 0 : opts.goalDouble ?? (opts.goalMode === 'fixed' ? 20 : 0);
    return {
      draw, scoringDouble: draw?.[0] ?? selected,
      goals: Array(opts.teams ? 2 : n).fill(0), scorers: Array(n).fill(0), possession: null, event: '',
      visitStart: null, lastVisitFeedback: null,
    };
  },

  turnStart(s) {
    s.visitStart = { player: s.current, goals: [...s.goals], possession: s.possession };
  },

  dart(s, d) {
    // Keep the completed visit's labels through the landing and camera takeout.
    if (s.turn.length === 1) s.plays = [];
    const p = s.current, side = sideOf(s, p);
    s.event = '';
    const hasBall = s.possession === side;
    const bull = d.seg === 25 && d.mult > 0;
    let play = hasBall ? 'shot-missed' : 'miss';
    if (!hasBall && bull) {
      if (s.opts.gainBall === 'pair') play = 'outer';
      const pair = s.turn.filter(dart => dart.seg === 25 && dart.mult === 1).length >= 2;
      if (d.mult === 2 || (s.opts.gainBall === 'pair' ? pair : s.opts.gainBall !== 'inner')) {
        s.event = s.possession == null
          ? tr('{name} wins possession.', { name: s.players[p] })
          : tr('{name} tackles and takes possession.', { name: s.players[p] });
        play = s.possession == null ? 'possession' : 'tackle';
        s.possession = side;
      }
    }

    const numbered = d.seg >= 1 && d.seg <= 20 && (!s.scoringDouble || s.scoringDouble === d.seg);
    if (hasBall && d.mult === 2 && (numbered || (bull && s.opts.bullGoal))) {
      play = 'goal';
      s.goals[side]++;
      s.scorers[p]++;
      if (s.goals[side] >= goalTarget(s)) s.winner = p;
      else if (s.opts.goalMode === 'changing') s.scoringDouble = s.draw[s.goals[0] + s.goals[1]];
      s.event = s.winner === p
        ? tr('Full time! {name} wins. Final score: {score}.', { name: sideName(s, side), score: scoreline(s) })
        : tr('{name} scores! Current score: {score}.', { name: s.players[p], score: scoreline(s) });
    }

    s.plays.push(play);

    if ((s.winner === p || s.turn.length === 3) && s.visitStart?.player === p) {
      const scored = s.goals[side] - s.visitStart.goals[side];
      let text, small;
      if (scored) {
        text = scored === 1 ? tr('Goal!') : tr('{n} goals', { n: scored }) + '!';
        small = s.goals.length > 2 ? scoreline(s) : `${sideName(s, 0)} ${s.goals[0]} — ${s.goals[1]} ${sideName(s, 1)}`;
        if (scored === 3) small = tr('Hat-trick!') + ' · ' + small;
      } else if (s.opts.loseBall && s.visitStart.possession === side) {
        s.possession = null;
        text = tr('No goal');
        small = tr('No possession');
        s.event = small;
      } else if (s.possession !== s.visitStart.possession) {
        text = tr(s.visitStart.possession == null ? 'Possession won' : 'Tackle won');
        small = tr('Ball with {name}', { name: sideName(s, s.possession) });
      } else {
        text = s.possession != null && s.possession !== side ? tr('No tackle') : tr('No goal');
        small = s.possession == null ? tr('No possession')
          : tr('Ball with {name}', { name: sideName(s, s.possession) });
      }
      const fullTime = s.winner == null && s.throws.length === 6 * s.opts.playLimit;
      if (fullTime) {
        const high = Math.max(...s.goals);
        const leader = s.goals.indexOf(high);
        s.winner = leader !== s.goals.lastIndexOf(high) ? -1 : s.opts.teams?.indexOf(leader) ?? leader;
        s.event = tr('Full time') + ' · ' + this.result(s);
        text = tr('Full time');
        small = scoreline(s);
      }
      let next = s.opts.teams ? tr('{name} to throw', { name: s.players[(p + 1) % 4] }) : '';
      if (s.winner != null) {
        next = s.winner < 0 ? tr('Match drawn.') : tr('{name} wins!', { name: sideName(s, sideOf(s, s.winner)) });
        if (!fullTime) next = tr('Full time') + ' · ' + next;
      }
      s.lastVisitFeedback = {
        player: p, text, small, throwCount: s.throws.length,
        ...(next ? { next } : {}),
        ...(scored === 3 ? { celebrate: true } : {}),
        ...(s.winner != null ? { showOnFinish: true } : {}),
      };
    }
  },

  landingState(before, dart, after) {
    return { plays: after.plays, possession: after.possession, goals: after.goals, lastVisitFeedback: after.lastVisitFeedback };
  },

  shotLabel(s, dart, i) {
    switch (s.plays?.[i]) {
      case 'possession': return tr('Possession');
      case 'tackle': return tr('Tackle');
      case 'goal': return tr('Goal!');
      case 'outer': return tr('Outer bull');
      case 'shot-missed': return tr('No goal');
      case 'miss': return tr('Miss');
    }
  },

  dartNotice(s) {
    if (!s.turn.length || s.turn.length >= 3 || s.winner != null || s.turnOver) return '';
    switch (s.plays?.at(-1)) {
      case 'possession': return tr('Possession won');
      case 'tackle': return tr('Tackle won');
      case 'goal': {
        const side = sideOf(s, s.current);
        const n = s.goals[side] - s.visitStart.goals[side];
        return n === 1 ? tr('Goal!') : tr('{n} goals', { n }) + '!';
      }
      default: return '';
    }
  },

  shotPrompt(s, { advice } = {}) {
    const owns = s.possession === sideOf(s, s.current);
    const play = s.turn.length && s.plays?.at(-1);
    const target = !owns && (s.opts.gainBall ?? 'either') === 'either' ? tr('Either bull') : this.aim(s, !play);
    if (!play) {
      const action = owns ? tr('Shoot for goal') : s.possession == null ? tr('Win possession') : tr('Tackle to win possession');
      return { headline: target, note: [action, advice?.context].filter(Boolean).join(' · ') };
    }
    const headline = this.dartNotice(s) || this.shotLabel(s, null, s.turn.length - 1);
    const note = [target, advice?.context].filter(Boolean).join(' · ');
    return { headline, note };
  },

  summary(s, i) {
    const side = sideOf(s, i);
    return { big: s.goals[side], small: [s.opts?.teams ? teamName(side, s.opts) : '', s.winner == null && s.possession === side ? tr('Possession') : ''].filter(Boolean).join(' · ') };
  },


  result(s) {
    if (s.winner < 0) return tr('Match drawn.');
    const side = sideOf(s, s.winner);
    const name = sideName(s, side), n = s.goals[side];
    if (n === 1) return tr('{name} wins!', { name }) + ' · ' + tr('{n} goal', { n });
    return tr('{name} wins with {n} goals.', { name, n });
  },

  call(s) { return s.event; },

  visitFeedback(before, after) {
    const summary = after.lastVisitFeedback;
    if (after.throws.length <= before.throws.length || summary?.throwCount !== after.throws.length) return null;
    const { throwCount, ...visit } = summary;
    return visit;
  },

  advice(s, darts) {
    const side = sideOf(s, s.current);
    const hasBall = s.possession === side;
    const finalVisit = s.throws.length + darts === 6 * s.opts.playLimit;
    const needed = goalTarget(s) - s.goals[side];
    const rival = Math.max(...s.goals.filter((_, i) => i !== side));
    const goals = finalVisit ? Math.min(needed, rival + 1 - s.goals[side]) : needed;
    if (goals <= 0) return null;
    if (goals > darts - Number(!hasBall)) return null;
    const route = [];
    if (!hasBall) {
      const inner = s.opts.gainBall === 'inner' || (s.opts.gainBall === 'pair' &&
        !s.turn.some(d => d.seg === 25 && d.mult === 1));
      route.push({ seg: 25, mult: inner ? 2 : 1 });
    }
    for (let i = 0; i < goals; i++) {
      const seg = i && s.opts.goalMode === 'changing' ? s.draw[s.goals[0] + s.goals[1] + i] : s.scoringDouble;
      route.push({ seg: seg || 20, mult: 2 });
    }
    return { key: hasBall ? 'shoot' : 'tackle', action: this.aim(s),
      context: tr('Goals to win · {n}', { n: goals }), route };
  },

  prompt(s) {
    return { action: s.players[s.current] + ' · ' + this.aim(s) };
  },
  hint(s) {
    const name = s.players[s.current];
    if (s.possession === sideOf(s, s.current) ? s.scoringDouble || s.opts?.bullGoal : ['inner', 'pair'].includes(s.opts?.gainBall))
      return name + ' · ' + this.aim(s);
    if (s.possession === sideOf(s, s.current)) return tr('{name} has possession: hit any double to score.', { name });
    if (s.possession == null) return tr('{name}: hit the bull to win possession.', { name });
    return tr('{name}: hit the bull to tackle {opponent} and take possession.', {
      name,
      opponent: sideName(s, s.possession),
    });
  },

  aim(s, targetOnly = false) {
    if (s.possession === sideOf(s, s.current)) {
      const target = s.scoringDouble ? tr('Double {n}', { n: s.scoringDouble })
        : targetOnly ? tr('Any double') : tr('Any double to score');
      return s.opts.bullGoal ? target + ' / ' + tr('Inner bull') : target;
    }
    if (s.opts.gainBall === 'inner') return tr('Inner bull');
    if (s.opts.gainBall === 'pair') return s.turn.some(d => d.seg === 25 && d.mult === 1)
      ? tr('Either bull') : tr('Two outer or one inner');
    return tr('Bull to win possession');
  },

  highlights(s) {
    if (s.winner != null) return [];
    if (s.possession !== sideOf(s, s.current)) {
      if (s.opts.gainBall === 'inner') return [];
      const first = s.opts.gainBall === 'pair' && !s.turn.some(d => d.seg === 25 && d.mult === 1);
      return [{ seg: 25, mult: 1, tone: first ? 'hint' : 'goal' }];
    }
    const goals = s.scoringDouble ? [] : Array.from({ length: 20 }, (_, i) => ({ seg: i + 1, mult: 2, tone: 'goal' }));
    if (s.opts.bullGoal) goals.push({ seg: 25, mult: 2, tone: 'goal' });
    return goals;
  },

  target(s) {
    if (s.winner != null) return null;
    if (s.possession !== sideOf(s, s.current)) return { seg: 25, mult: 2 };
    return s.scoringDouble ? { seg: s.scoringDouble, mult: 2 } : null;
  },

  bot(s, skill, random) {
    const aim = s.possession === sideOf(s, s.current) ? { seg: s.scoringDouble || 20, mult: 2 } : { seg: 25, mult: 2 };
    return throwAt(aim, skill.finish, random);
  },

  tvCamera(s) { return sportCamera(this, s); },
};
