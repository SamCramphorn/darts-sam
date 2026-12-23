// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A two-innings batting and bowling match, with runs scored over 40 per visit.
import { pairState, pairName, syncPairScores } from '../teams.js';
import { half, value } from '../board.js';
import { throwAt } from '../bot.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);

const wicketLimit = s => s.opts?.wickets ?? 10;

const lastInnings = s => s.opts?.batTwice ? 4 : 2;
function batterWickets(opts, d) {
  if (!d.mult || !d.seg) return opts.missOut ? 1 : 0;
  if (d.seg !== 25) return 0;
  return opts.batterBullOut === 'both' ? d.mult : opts.batterBullOut && d.mult === 2 ? 1 : 0;
}

function resultWinner(s) {
  return s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
}

function resultText(s, winner = s.winner) {
  if (winner < 0) return tr('Match drawn.');
  const name = pairName(s, winner), runs = s.runs[winner];
  return runs === 1 ? tr('{name} wins with one run.', { name })
    : tr('{name} wins with {n} runs.', { name, n: runs });
}

function inningsHandoffIsCurrent(s, handoff) {
  return s.pendingInnings || s.winner != null
    || (s.lastVisit?.auto && s.throws?.length === handoff.throwCount);
}

function countText(n, one, many) {
  return tr(n === 1 ? one : many, { n });
}

function captureVisitFeedback(s, player, points = 0) {
  const start = s.visitStart;
  if (!start || start.player !== player) return;
  const wickets = s.wickets - start.wickets;
  const runs = s.runs[start.batter] - start.battingRuns;
  const progress = tr('{n} of {limit} wickets taken', { n: s.wickets, limit: wicketLimit(s) });
  const details = [];
  let text, award;
  if (player % 2 === start.batter) {
    text = runs ? countText(runs, '{n} run', '{n} runs') : tr('No runs');
    if (runs >= 100) award = tr('Century!');
    if (wickets) details.push(tr('Out'), progress);
    else if (!s.opts.allRuns) details.push(runs
      ? tr('{n} scored · 40 deducted', { n: points })
      : tr('Scored {n} · Need over 40', { n: points }));
  } else {
    text = wickets ? countText(wickets, '{n} wicket', '{n} wickets') : tr('No wickets');
    if (s.turn.length === 3 && s.turn.every(d => d.seg === 25 && d.mult === 1)) award = tr('Hat-trick!');
    details.push(progress);
    if (runs) details.push(tr('Wide · {n} runs', { n: runs }));
  }
  s.lastVisitFeedback = {
    player, text, small: [award, ...details].filter(Boolean).join(' · '),
    ...(award ? { celebrate: true, award } : {}),
    throwCount: s.throws.length,
  };
}

function finishInnings(s) {
  if (s.innings < lastInnings(s)) {
    s.innings++;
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
  blurb: 'Score the most runs. Throw high scores when batting and aim at the bull when bowling.',
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  options: [
    { key: 'batterBullOut', house: true, label: 'Batter bull dismissal', choices: [[false, 'Off'], [true, 'Inner bull'], ['both', 'Both bulls']], default: false,
      help: v => v === 'both' ? tr('The batter loses one wicket for outer bull or two for inner bull.') : tr(v
        ? 'An inner bull by the batter costs one wicket instead of scoring its 50 points.'
        : 'An inner bull by the batter scores its normal 50 points.') },
    { key: 'wickets', label: 'Wickets per innings', choices: [[3, '3'], [5, '5'], [10, '10'], [11, '11']], default: 10,
      help: () => tr('Choose 3 wickets for a shorter game.') },
    { key: 'batTwice', house: true, label: 'Innings per player', choices: [[false, '1'], [true, '2']], default: false,
      help: () => tr('Each player bats once or twice. Add the runs from both innings.') },
    { key: 'allRuns', house: true, label: 'Batting score', choices: [[false, 'Above 40'], [true, 'All runs']], default: false,
      help: () => tr('A turn worth 45 scores 5 runs above 40 or 45 with all runs.') },
    { key: 'wides', house: true, label: 'Wides', choices: [[false, 'Off'], [true, 'On']], default: false,
      help: () => tr('A double or outer single while bowling gives the other side the number in runs. Double 5 gives away 5 runs.') },
    { key: 'missOut', house: true, label: 'Miss costs a wicket', choices: [[false, 'Off'], [true, 'On']], default: false,
      help: () => tr('When enabled, each missed or skipped batting dart costs one wicket.') },
  ],

  init(n, opts = {}) {
    return {
      ...pairState(opts), ...(opts.teams && { wicketsTaken: Array(n).fill(0) }), runs: [0, 0], batter: 0, innings: 1, wickets: 0,
      pendingInnings: false, inningsHandoff: null, visitStart: null, lastVisitFeedback: null, event: '',
    };
  },

  out(s, i) {
    if (s.rotation) {
      const next = s.pendingInnings ? 1 - s.batter : 1 - s.current % 2;
      return i !== s.rotation[next];
    }
    // A single bowling visit can take all 3 or 5 wickets. Let both batters open.
    return (wicketLimit(s) < 10 || s.opts.batTwice) && s.pendingInnings && s.innings < lastInnings(s) && i === s.batter;
  },

  turnStart(s) {
    if (s.rotation) s.rotation[s.current % 2] = (s.current + 2) % 4;
    if (s.pendingInnings) {
      finishInnings(s);
      s.event = s.winner == null ? tr('The roles have swapped.') : tr('The match is over.');
    }
    s.visitStart = {
      player: s.current,
      batter: s.batter,
      innings: s.innings,
      runs: s.runs[s.current % 2],
      wickets: s.wickets,
      battingRuns: s.runs[s.batter],
    };
  },

  dart(s, d) {
    const p = s.current;
    const batting = p % 2 === s.batter;
    const lost = batting ? batterWickets(s.opts, d) : 0;
    s.event = '';

    if (!batting && d.seg === 25 && d.mult > 0) {
      const before = s.wickets;
      s.wickets = Math.min(wicketLimit(s), s.wickets + (d.mult === 2 ? 2 : 1));
      if (s.wicketsTaken) s.wicketsTaken[p] += s.wickets - before;
      s.event = d.mult === 2 ? tr('The bull takes two wickets.') : tr('Outer bull takes one wicket.');
    } else if (!batting && s.opts.wides && d.seg >= 1 && d.seg <= 20 && (d.mult === 2 || half(d) === 'out')) {
      s.runs[s.batter] += d.seg;
      s.event = tr('Wide · {n} runs', { n: d.seg });
    } else if (lost) {
      s.wickets = Math.min(wicketLimit(s), s.wickets + lost);
      s.event = tr('The batter is out.');
    }

    let points = 0;
    if (batting && (s.turn.length === 3 || s.wickets >= wicketLimit(s))) {
      points = s.turn.reduce((sum, dart) =>
        sum + (batterWickets(s.opts, dart) ? 0 : value(dart)), 0);
      const scored = Math.max(0, points - (s.opts.allRuns ? 0 : 40));
      s.runs[s.batter] += scored;
      if (s.rotation) s.contributions[p] += scored;
      if (scored) s.event = scored === 1
        ? tr('{name} scores one run.', { name: s.players[p] })
        : tr('{name} scores {runs} runs.', { name: s.players[p], runs: scored });
    }

    syncPairScores(s, s.runs);
    if (s.wickets >= wicketLimit(s) && !s.pendingInnings) {
      s.pendingInnings = true;
      s.turnOver = true;
      s.inningsHandoff = {
        innings: s.innings,
        batter: s.batter,
        runs: s.runs[s.batter],
        throwCount: s.throws.length,
      };
      s.event = s.innings < lastInnings(s) ? tr('All out! Innings complete.') : tr('All out! Match over.');
      captureVisitFeedback(s, p, points);
    }

    if (s.turn.length === 3 && !s.pendingInnings && s.winner == null && s.visitStart?.player === p) {
      captureVisitFeedback(s, p, points);
    }
  },

  summary(s, i) {
    return { big: s.runs[i % 2], small: i % 2 === s.batter ? tr('Batter') : tr('Bowler') };
  },

  panel(s) {
    const bowler = 1 - s.batter;
    return `<div class="english-cricket-panel">
      <strong>${tr('Innings {n} · {name} batting', { n: s.innings, name: esc(pairName(s, s.batter)) })}</strong>
      <span>${tr('{n}/{limit} wickets · {name} bowling', { limit: wicketLimit(s), n: s.wickets, name: esc(pairName(s, bowler)) })}</span>
    </div>`;
  },

  result(s) {
    return resultText(s);
  },

  call(s) {
    const handoff = s.inningsHandoff;
    if (!handoff || !inningsHandoffIsCurrent(s, handoff)) return s.event;
    if (handoff.innings < lastInnings(s)) {
      return tr('All out. {name} scored {n} runs; {next} bats next.', {
        name: pairName(s, handoff.batter),
        n: handoff.runs,
        next: pairName(s, 1 - handoff.batter),
      });
    }
    return tr('Match over. {result}', { result: resultText(s, s.winner ?? resultWinner(s)) });
  },

  visitFeedback(before, after) {
    const summary = after.lastVisitFeedback;
    if (!summary || after.throws.length <= before.throws.length
      || summary.throwCount !== after.throws.length) return null;
    const handoff = after.inningsHandoff?.throwCount === summary.throwCount
      && inningsHandoffIsCurrent(after, after.inningsHandoff)
      ? after.inningsHandoff : null;
    const { throwCount, award, ...visit } = summary;
    if (!handoff && after.rotation) visit.next = tr('{name} to throw', { name: after.players[after.current] });
    if (!handoff) return visit;
    const final = handoff.innings === lastInnings(after);
    const batter = handoff.batter;
    const score = handoff.runs === 1 ? tr('{name} scores one run.', { name: pairName(after, batter) })
      : tr('{name} scored {n} runs', { name: pairName(after, batter), n: handoff.runs });
    const next = final ? resultText(after, after.winner ?? resultWinner(after))
      : tr('{batter} bats · {bowler} bowls next', { batter: pairName(after, 1 - batter), bowler: pairName(after, batter) });
    const small = [award, score, tr('{n} of {limit} wickets taken', {
      n: wicketLimit(after), limit: wicketLimit(after),
    })].filter(Boolean).join(' · ');
    return { ...visit, text: tr('All out!'), small, next, ...(final ? { showOnFinish: true } : {}) };
  },

  hint(s) {
    if (s.pendingInnings) {
      return s.innings < lastInnings(s)
        ? tr('{n} wickets! Change innings: {name} bats next.', { n: wicketLimit(s), name: pairName(s, 1 - s.batter) })
        : tr('{n} wickets! Confirm to finish the match.', { n: wicketLimit(s) });
    }
    const name = s.players[s.current];
    if (s.current % 2 === s.batter && s.opts?.allRuns) return name + ' · ' + tr('All runs');
    return s.current % 2 === s.batter
      ? tr('{name} batting: score more than 40 this visit.', { name })
      : tr('{name} bowling to {batter}: hit the bull to take wickets.', { name, batter: pairName(s, s.batter) });
  },

  endTurnLabel(s) {
    if (!s.pendingInnings) return tr('End turn');
    return s.innings < lastInnings(s) ? tr('Change innings') : tr('Finish match');
  },

  aim(s) {
    if (s.current % 2 === s.batter && s.opts?.allRuns) return tr('All runs');
    return s.current % 2 === s.batter ? tr('Score over 40 this visit') : tr('Bull for wickets');
  },

  highlights(s) {
    return s.winner == null && s.current % 2 !== s.batter ? [{ seg: 25, mult: 1, tone: 'goal' }] : [];
  },

  target(s) {
    return s.winner == null && s.current % 2 !== s.batter ? { seg: 25, mult: 2 } : null;
  },

  bot(s, skill, random) {
    if (s.rotation && s.turnOver) return { t: 'next' };
    const aim = s.current % 2 === s.batter ? { seg: 20, mult: 3 } : { seg: 25, mult: 2 };
    return throwAt(aim, s.current % 2 === s.batter ? skill.spread : skill.finish, random);
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    return tvCameraForTarget(s.current % 2 === s.batter ? { seg: 20, mult: 3 } : { seg: 25, mult: 2 });
  },
};
