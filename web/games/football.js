// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Football-inspired match: win possession at the bull, then score on doubles.
import { throwAt } from '../bot.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const goalTarget = s => s.opts.target ?? 5;
const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

function scoreline(s) {
  return tr('{first} {firstGoals}, {second} {secondGoals}', {
    first: s.players[0],
    firstGoals: s.goals[0],
    second: s.players[1],
    secondGoals: s.goals[1],
  });
}

export default {
  id: 'football-soccer',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'Football (Soccer)',
  blurb: 'Win possession at the bull. Score by hitting any double; tackle your opponent by hitting the bull. First to 3, 5 or 10 goals wins.',
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  guide: () => tr('Hit either centre circle to get the ball. Then hit the thin outer ring to score. First to five wins.'),
  options: [
    { key: 'target', label: 'Goals to win', choices: [[3, '3 goals'], [5, '5 goals'], [10, '10 goals']], default: 5,
      brief: v => tr('First to {n} goals', { n: v }),
      help: v => tr('The first player to score {n} goals wins.', { n: v }) },
    { key: 'gainBall', house: true, label: 'Gain possession', default: 'either',
      choices: [['either', 'Either bull'], ['inner', 'Inner bull'], ['pair', 'Two outer or one inner']],
      help: () => tr('Hit the selected bull to take the ball. Two outer bulls must be in one turn.') },
    { key: 'loseBall', house: true, label: 'Lose possession', default: false,
      choices: [[false, 'Only when tackled'], [true, 'After a goalless turn']],
      help: () => tr('A goalless turn costs you the ball only if you started with it.') },
    { key: 'bullGoal', house: true, label: 'Bullseye goals', default: false,
      choices: [[false, 'Off'], [true, 'On']],
      help: () => tr('With the ball, the inner bull also scores a goal when enabled.') },
    { key: 'goalDouble', house: true, label: 'Scoring double', default: 0, min: 0, max: 20, zero: 'Any double',
      help: () => tr('Leave blank for any numbered double or choose one from 1 to 20.') },
  ],

  init(n) {
    return {
      goals: Array(n).fill(0), possession: null, event: '',
      visitStart: null, lastVisitFeedback: null,
    };
  },

  turnStart(s) {
    s.visitStart = { player: s.current, goals: [...s.goals], possession: s.possession };
  },

  dart(s, d) {
    const p = s.current;
    s.event = '';
    const hasBall = s.possession === p;
    const bull = d.seg === 25 && d.mult > 0;
    if (!hasBall && bull) {
      const pair = s.turn.filter(dart => dart.seg === 25 && dart.mult === 1).length >= 2;
      if (d.mult === 2 || (s.opts.gainBall === 'pair' ? pair : s.opts.gainBall !== 'inner')) {
        s.event = s.possession == null
          ? tr('{name} wins possession.', { name: s.players[p] })
          : tr('{name} tackles and takes possession.', { name: s.players[p] });
        s.possession = p;
      }
    }

    const numbered = d.seg >= 1 && d.seg <= 20 && (!s.opts.goalDouble || s.opts.goalDouble === d.seg);
    if (hasBall && d.mult === 2 && (numbered || (bull && s.opts.bullGoal))) {
      s.goals[p]++;
      if (s.goals[p] >= goalTarget(s)) s.winner = p;
      s.event = s.winner === p
        ? tr('Full time! {name} wins. Final score: {score}.', { name: s.players[p], score: scoreline(s) })
        : tr('{name} scores! Current score: {score}.', { name: s.players[p], score: scoreline(s) });
    }

    if (s.winner === p && s.visitStart?.player === p) {
      s.lastVisitFeedback = {
        player: p,
        text: tr('Full time'),
        small: [tr('Goal!'), tr('Final score'), scoreline(s)].join(' · '),
        throwCount: s.throws.length,
        showOnFinish: true,
      };
    } else if (s.turn.length === 3 && s.visitStart?.player === p) {
      const scored = s.goals[p] - s.visitStart.goals[p];
      let text, small;
      if (scored) {
        text = tr('Goal!');
        small = tr('Current score: {score}', { score: scoreline(s) });
      } else if (s.opts.loseBall && s.visitStart.possession === p) {
        s.possession = null;
        text = tr('No goal');
        small = tr('No possession');
        s.event = small;
      } else if (s.possession !== s.visitStart.possession) {
        text = tr(s.visitStart.possession == null ? 'Possession won' : 'Tackle won');
        small = tr('Ball with {name}', { name: s.players[s.possession] });
      } else {
        text = tr('No goal');
        small = s.possession == null
          ? tr('No possession')
          : tr('Possession retained by {name}', { name: s.players[s.possession] });
      }
      s.lastVisitFeedback = { player: p, text, small, throwCount: s.throws.length };
    }
  },

  summary(s, i) {
    return { big: s.goals[i], small: s.possession === i ? tr('Possession') : '' };
  },

  panel(s) {
    const ball = s.possession == null
      ? tr('No possession')
      : tr('Ball with {name}', { name: esc(s.players[s.possession]) });
    return `<div class="football-panel"><strong>${ball}</strong><span>${tr('First to {n} goals', { n: goalTarget(s) })}</span></div>`;
  },

  result(s) {
    return tr('{name} wins with {n} goals.', { name: s.players[s.winner], n: s.goals[s.winner] });
  },

  call(s) { return s.event; },

  visitFeedback(before, after) {
    const summary = after.lastVisitFeedback;
    return after.throws.length > before.throws.length && summary?.throwCount === after.throws.length
      ? {
          player: summary.player,
          text: summary.text,
          small: summary.small,
          ...(summary.showOnFinish ? { showOnFinish: true } : {}),
        } : null;
  },

  hint(s) {
    const name = s.players[s.current];
    if (s.possession === s.current ? s.opts?.goalDouble || s.opts?.bullGoal : ['inner', 'pair'].includes(s.opts?.gainBall))
      return name + ' · ' + this.aim(s);
    if (s.possession === s.current) return tr('{name} has possession: hit any double to score.', { name });
    if (s.possession == null) return tr('{name}: hit the bull to win possession.', { name });
    return tr('{name}: hit the bull to tackle {opponent} and take possession.', {
      name,
      opponent: s.players[s.possession],
    });
  },

  aim(s) {
    if (s.possession === s.current) {
      const target = s.opts.goalDouble ? 'D' + s.opts.goalDouble : tr('Any double to score');
      return s.opts.bullGoal ? target + ' / ' + tr('Inner bull') : target;
    }
    if (s.opts.gainBall === 'inner') return tr('Inner bull');
    if (s.opts.gainBall === 'pair') return s.turn.some(d => d.seg === 25 && d.mult === 1)
      ? tr('Either bull') : tr('Two outer or one inner');
    return tr('Bull to win possession');
  },

  target(s) {
    if (s.winner != null) return null;
    if (s.possession !== s.current) return { seg: 25, mult: 2 };
    return s.opts.goalDouble ? { seg: s.opts.goalDouble, mult: 2 } : null;
  },

  bot(s, skill, random) {
    const aim = s.possession === s.current ? { seg: s.opts.goalDouble || 20, mult: 2 } : { seg: 25, mult: 2 };
    return throwAt(aim, skill.finish, random);
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    return tvCameraForTarget(s.possession === s.current ? { seg: s.opts.goalDouble || 20, mult: 2 } : { seg: 25, mult: 2 });
  },
};
