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
  blurb: 'Win possession at the bull. Score by hitting any double; tackle your opponent by hitting the bull. First to 5 or 10 goals wins.',
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  options: [
    { key: 'target', label: 'Goals to win', choices: [[5, '5 goals'], [10, '10 goals']], default: 5,
      brief: v => tr('First to {n} goals', { n: v }),
      help: v => tr('The first player to score {n} goals wins.', { n: v }) },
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
    if (d.seg === 25 && d.mult > 0) {
      if (s.possession !== p) {
        s.event = s.possession == null
          ? tr('{name} wins possession.', { name: s.players[p] })
          : tr('{name} tackles and takes possession.', { name: s.players[p] });
        s.possession = p;
      }
      return;
    }

    if (s.possession === p && d.seg >= 1 && d.seg <= 20 && d.mult === 2) {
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
    if (s.possession === s.current) return tr('{name} has possession: hit any double to score.', { name });
    if (s.possession == null) return tr('{name}: hit the bull to win possession.', { name });
    return tr('{name}: hit the bull to tackle {opponent} and take possession.', {
      name,
      opponent: s.players[s.possession],
    });
  },

  aim(s) {
    return s.possession === s.current ? tr('Any double to score') : tr('Bull to win possession');
  },

  target(s) {
    return s.winner == null && s.possession !== s.current ? { seg: 25, mult: 2 } : null;
  },

  bot(s, skill, random) {
    const aim = s.possession === s.current ? { seg: 20, mult: 2 } : { seg: 25, mult: 2 };
    return throwAt(aim, skill.finish, random);
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    return tvCameraForTarget(s.possession === s.current ? { seg: 20, mult: 2 } : { seg: 25, mult: 2 });
  },
};
