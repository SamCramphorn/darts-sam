// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A two-innings batting and bowling match, with runs scored over 40 per visit.
import { value } from '../board.js';
import { throwAt } from '../bot.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

function resultWinner(s) {
  return s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
}

function resultText(s, winner = s.winner) {
  if (winner < 0) return tr('Match drawn.');
  const name = s.players[winner], runs = s.runs[winner];
  return runs === 1 ? tr('{name} wins with one run.', { name })
    : tr('{name} wins with {n} runs.', { name, n: runs });
}

function inningsHandoffIsCurrent(s, handoff) {
  return s.pendingInnings || s.winner != null
    || (s.lastVisit?.auto && s.throws?.length === handoff.throwCount);
}

function finishInnings(s) {
  if (s.innings === 1) {
    s.innings = 2;
    s.batter = 1 - s.batter;
    s.wickets = 0;
  } else {
    s.winner = s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
  }
  s.pendingInnings = false;
}

export default {
  id: 'english-cricket',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'English Cricket',
  blurb: 'Take turns batting and bowling. Score only the points above 40 in a visit; the bowler takes wickets at the bull. Roles swap at 10 wickets.',
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  options: [
    { key: 'batterBullOut', label: 'Batter out on inner bull', choices: [[false, 'Off'], [true, 'On']], default: false,
      brief: v => tr('Batter bull dismissal: {rule}', { rule: tr(v ? 'On' : 'Off') }),
      help: v => tr(v
        ? 'An inner bull by the batter costs one wicket instead of scoring its 50 points.'
        : 'An inner bull by the batter scores its normal 50 points.') },
  ],

  init(n) {
    return {
      runs: Array(n).fill(0), batter: 0, innings: 1, wickets: 0,
      pendingInnings: false, inningsHandoff: null, event: '',
    };
  },

  turnStart(s) {
    if (s.pendingInnings) {
      finishInnings(s);
      s.event = s.winner == null ? tr('The roles have swapped.') : tr('The match is over.');
    }
  },

  dart(s, d) {
    const p = s.current;
    const batting = p === s.batter;
    const selfDismiss = batting && s.opts.batterBullOut === true && d.seg === 25 && d.mult === 2;
    s.event = '';

    if (!batting && d.seg === 25 && d.mult > 0) {
      s.wickets = Math.min(10, s.wickets + (d.mult === 2 ? 2 : 1));
      s.event = d.mult === 2 ? tr('The bull takes two wickets.') : tr('Outer bull takes one wicket.');
    } else if (selfDismiss) {
      s.wickets = Math.min(10, s.wickets + 1);
      s.event = tr('The batter is out.');
    }

    if (batting && s.turn.length === 3) {
      const points = s.turn.reduce((sum, dart) =>
        sum + (s.opts.batterBullOut === true && dart.seg === 25 && dart.mult === 2 ? 0 : value(dart)), 0);
      const scored = Math.max(0, points - 40);
      s.runs[p] += scored;
      if (scored) s.event = scored === 1
        ? tr('{name} scores one run.', { name: s.players[p] })
        : tr('{name} scores {runs} runs.', { name: s.players[p], runs: scored });
    }

    if (s.wickets >= 10 && !s.pendingInnings) {
      s.wickets = 10;
      s.pendingInnings = true;
      s.turnOver = true;
      s.inningsHandoff = {
        innings: s.innings,
        batter: s.batter,
        runs: s.runs[s.batter],
        throwCount: s.throws.length,
      };
      s.event = s.innings === 1 ? tr('All out! Innings complete.') : tr('All out! Match over.');
    }
  },

  summary(s, i) {
    return { big: s.runs[i], small: i === s.batter ? tr('Batter') : tr('Bowler') };
  },

  panel(s) {
    const bowler = 1 - s.batter;
    return `<div class="english-cricket-panel">
      <strong>${tr('Innings {n} · {name} batting', { n: s.innings, name: esc(s.players[s.batter]) })}</strong>
      <span>${tr('{n}/10 wickets · {name} bowling', { n: s.wickets, name: esc(s.players[bowler]) })}</span>
    </div>`;
  },

  result(s) {
    return resultText(s);
  },

  call(s) {
    const handoff = s.inningsHandoff;
    if (!handoff || !inningsHandoffIsCurrent(s, handoff)) return s.event;
    if (handoff.innings === 1) {
      return tr('All out. {name} scored {n} runs; {next} bats next.', {
        name: s.players[handoff.batter],
        n: handoff.runs,
        next: s.players[1 - handoff.batter],
      });
    }
    return tr('Match over. {result}', { result: resultText(s, s.winner ?? resultWinner(s)) });
  },

  transition(s) {
    const handoff = s.inningsHandoff;
    if (!handoff || !inningsHandoffIsCurrent(s, handoff)) return null;
    const final = handoff.innings === 2;
    const scores = tr('{first}: {firstRuns} runs · {second}: {secondRuns} runs', {
      first: s.players[0],
      firstRuns: s.runs[0],
      second: s.players[1],
      secondRuns: s.runs[1],
    });
    return {
      title: tr(final ? 'Match over' : 'Innings complete'),
      period: tr(final ? 'Second innings complete' : 'First innings complete'),
      detail: final
        ? scores
        : tr('{name} scored {n} runs', { name: s.players[handoff.batter], n: handoff.runs }),
      prompt: final
        ? resultText(s, s.winner ?? resultWinner(s))
        : tr('Remove darts · Swap batter and bowler'),
    };
  },

  hint(s) {
    if (s.pendingInnings) {
      return s.innings === 1
        ? tr('Ten wickets! Change innings: {name} bats next.', { name: s.players[1 - s.batter] })
        : tr('Ten wickets! Confirm to finish the match.');
    }
    const name = s.players[s.current];
    return s.current === s.batter
      ? tr('{name} batting: score more than 40 this visit.', { name })
      : tr('{name} bowling to {batter}: hit the bull to take wickets.', { name, batter: s.players[s.batter] });
  },

  endTurnLabel(s) {
    if (!s.pendingInnings) return tr('End turn');
    return s.innings === 1 ? tr('Change innings') : tr('Finish match');
  },

  aim(s) {
    return s.current === s.batter ? tr('Score over 40 this visit') : tr('Bull for wickets');
  },

  target(s) {
    return s.winner == null && s.current !== s.batter ? { seg: 25, mult: 2 } : null;
  },

  bot(s, skill, random) {
    const aim = s.current === s.batter ? { seg: 20, mult: 3 } : { seg: 25, mult: 2 };
    return throwAt(aim, s.current === s.batter ? skill.spread : skill.finish, random);
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    return tvCameraForTarget(s.current === s.batter ? { seg: 20, mult: 3 } : { seg: 25, mult: 2 });
  },
};
