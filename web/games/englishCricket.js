// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// An over pairs a batting visit with a bowling visit. Saved games keep their original limits.
import { advicePrompt, esc, pointsRoute } from './sports.js';
import { pairState, pairName, syncPairScores } from '../teams.js';
import { half, value } from '../board.js';
import { throwAt } from '../bot.js';
import { sportCamera } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

function preset(format) {
  const quick = format === 'quick';
  return {
    cricketOvers: quick ? 5 : format === 't20' ? 20 : 0,
    batTwice: format === 'test', wickets: quick ? 3 : 10, allRuns: quick,
    batterBullOut: false, missOut: false, wides: false,
  };
}

export function inningsGuide(opts) {
  const overs = opts.cricketOvers ?? opts.playLimit ?? preset(opts.cricketFormat).cricketOvers;
  const twice = opts.batTwice ?? opts.cricketFormat === 'test';
  if (!overs) return formatGuide(twice ? 'test' : 'traditional');
  return tr(twice ? 'Bat twice each, up to {n} overs per innings. Add both innings together.'
    : 'Each side bats once for up to {n} overs.', { n: overs }) + ' ' +
    tr('An over is three batting darts and three bowling darts.');
}
const wicketLimit = s => s.opts?.wickets ?? 10;

const lastInnings = s => s.opts?.batTwice ? 4 : 2;
const chasing = s => s.opts.cricketFormat && s.innings === lastInnings(s);
const inningsRuns = s => s.runs[s.batter] - s.inningsStart;
const inningsWin = s => s.opts.cricketFormat && s.opts.batTwice && s.innings === 3 && s.runs[1] > s.runs[0];

export function formatGuide(format) {
  if (format === 'quick') return tr('Each side bats for five overs or until three wickets fall. Every point counts. Each over pairs three batting darts with three bowling darts. Outer bull takes one wicket, inner bull takes two.');
  if (format === 'test') return tr('Bat twice each with no over limit. Add both innings together.');
  if (format === 'traditional') return tr('Bat once each with no over limit. Play until all wickets fall.');
  return tr('Each side bats for up to 20 overs. An over is three batting darts and three bowling darts.');
}

function batterWickets(opts, d) {
  if (!d.mult || !d.seg) return opts.missOut ? 1 : 0;
  if (d.seg !== 25) return 0;
  return opts.batterBullOut === 'both' ? d.mult : opts.batterBullOut && d.mult === 2 ? 1 : 0;
}

function battingPoints(s) {
  return s.turn.reduce((sum, dart) => sum + (batterWickets(s.opts, dart) ? 0 : value(dart)), 0);
}
const earnedRuns = (s, points) => Math.max(0, points - (s.opts.allRuns ? 0 : 40));

function resultWinner(s) {
  return s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
}

function resultText(s, winner = s.winner) {
  if (winner < 0) return tr('Match tied');
  const name = pairName(s, winner);
  const runs = countText(Math.abs(s.runs[0] - s.runs[1]), '{n} run', '{n} runs');
  if (inningsWin(s)) return tr('{name} wins by an innings and {runs}', { name, runs });
  // Legacy matches play out both innings even when the target is passed.
  const margin = chasing(s) && winner === s.batter && s.wickets < wicketLimit(s)
    ? countText(wicketLimit(s) - s.wickets, '{n} wicket', '{n} wickets') : runs;
  return tr('{name} wins by {margin}', { name, margin });
}

function inningsEntry(s, index) {
  return index === s.innings - 1 ? { runs: inningsRuns(s), wickets: s.wickets } : s.inningsCard[index];
}

const inningsScore = entry => entry ? `${entry.runs}/${entry.wickets}` : '';

function inningsHandoffIsCurrent(s, handoff) {
  return s.throws.length === handoff.throwCount && (s.pendingInnings || s.winner != null || s.lastVisit?.auto);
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
  if (s.innings < lastInnings(s) && !s.inningsHandoff.final) {
    s.innings++;
    s.inningsVisits = 0;
    s.batter = 1 - s.batter;
    s.inningsStart = s.runs[s.batter];
    s.wickets = 0;
  } else {
    s.winner = s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
  }
  s.pendingInnings = false;
}

function pavilion(s) {
  const twice = s.opts.batTwice, done = s.winner != null;
  const headings = twice ? [tr('First innings'), tr('Second innings')] : [tr('Runs') + '/' + tr('Wickets lost')];
  const rows = s.runs.map((runs, side) => {
    const batting = side === s.batter;
    const active = !done && side === s.current % 2;
    const role = batting ? tr('Batter') : tr('Bowler');
    const icon = batting
      ? '<path d="M3 17 14 6l4 4L7 21zM16 7l5-5" fill="currentColor" stroke="currentColor" stroke-width="2"/>'
      : '<circle cx="12" cy="12" r="10" fill="#cf354b"/><path d="M5 5q10 4 14 14" fill="none" stroke="white" stroke-width="2" stroke-dasharray="2 1"/>';
    const cells = headings.map((_, i) => {
      const index = side + 2 * i;
      const current = index === s.innings - 1;
      const entry = inningsEntry(s, index);
      const classes = [!twice && 'sum', current && !done && 'current'].filter(Boolean).join(' ');
      const label = entry ? countText(entry.runs, '{n} run', '{n} runs') + ' · ' + countText(entry.wickets, '{n} wicket', '{n} wickets') : '';
      return `<td${classes ? ` class="${classes}"` : ''}${label ? ` title="${esc(label)}"` : ''}>${inningsScore(entry)}</td>`;
    });
    return `<tr class="${done && s.winner === side ? 'won' : active ? 'active' : ''}">
      <th scope="row">${esc(pairName(s, side))}</th>
      ${done ? '' : `<td class="cricket-role"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${esc(role)}</td>`}
      ${cells.join('')}${twice ? `<td class="sum">${runs}</td>` : ''}</tr>`;
  });
  const wickets = Array.from({ length: wicketLimit(s) }, (_, i) => `<i${i < s.wickets ? ' class="fallen"' : ''}></i>`);
  return `<div class="sport-table cricket-card"><table><thead><tr><th></th>${done ? '' : '<th></th>'}
    ${headings.map(label => `<th scope="col">${esc(label)}</th>`).join('')}${twice ? `<th scope="col">${esc(tr('Runs'))}</th>` : ''}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>
    ${done ? '' : `<div class="cricket-stumps" aria-hidden="true">${wickets.join('')}</div>`}`;
}

export default {
  id: 'english-cricket',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'English Cricket',
  blurb: 'Score the most runs. Throw high scores when batting and aim at the bull when bowling.',
  intro: [
    'British darts players brought cricket indoors by turning the bull into a wicket. In the classic rules, only points above 40 in three darts count. Score 60 and you earn 20 runs.',
    'Batting? Aim high to build a lead. Bowling? Aim for the bull to take wickets and cut the innings short. When you swap roles, the chase is on.',
  ],
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  options: [
    { key: 'cricketFormat', label: 'Match format', default: 't20',
      choices: [['quick', 'Quick'], ['t20', 'Twenty20'], ['traditional', 'Traditional'], ['test', 'Test Match']], help: formatGuide },
    { key: 'cricketOvers', house: true, label: 'Overs per innings', default: 20,
      choices: [[5, '5'], [10, '10'], [20, '20'], [50, '50'], [0, 'Unlimited']],
      help: () => tr('An over is three batting darts and three bowling darts.') },
    { key: 'batTwice', house: true, label: 'Innings per side', default: false,
      choices: [[false, '1'], [true, '2']], help: (batTwice, opts) => inningsGuide({ ...opts, batTwice }) },
    { key: 'wickets', house: true, label: 'Wickets per innings', choices: [[3, '3'], [5, '5'], [10, '10'], [11, '11']], default: 10,
      help: () => tr('Choose 3 wickets for a shorter game.') },
    { key: 'allRuns', house: true, label: 'Batting score', choices: [[false, 'Above 40'], [true, 'All runs']], default: false,
      help: () => tr('A turn worth 45 scores 5 runs above 40 or 45 with all runs.') },
    { key: 'batterBullOut', house: true, label: 'Batter bull dismissal', choices: [[false, 'Off'], [true, 'Inner bull'], ['both', 'Both bulls']], default: false,
      help: v => v === 'both' ? tr('The batter loses one wicket for outer bull or two for inner bull.') : tr(v
        ? 'An inner bull by the batter costs one wicket instead of scoring its 50 points.'
        : 'An inner bull by the batter scores its normal 50 points.') },
    { key: 'wides', house: true, label: 'Wides', choices: [[false, 'Off'], [true, 'On']], default: false,
      help: () => tr('A double or outer single while bowling gives the other side the number in runs. Double 5 gives away 5 runs.') },
    { key: 'missOut', house: true, label: 'Miss costs a wicket', choices: [[false, 'Off'], [true, 'On']], default: false,
      help: () => tr('When enabled, each missed or skipped batting dart costs one wicket.') },
  ],
  restorePreset(opts) {
    if (!opts.cricketFormat || opts.cricketOvers != null) return;
    const defaults = preset(opts.cricketFormat);
    if (opts.cricketFormat === 'quick') Object.assign(opts, defaults);
    else Object.assign(opts, { cricketOvers: defaults.cricketOvers, batTwice: defaults.batTwice });
  },
  houseDefaults(opts) { return preset(opts.cricketFormat); },
  presetFor(key, value) {
    if (key === 'cricketFormat') return preset(value);
  },
  setupGuide(opts) {
    const runs = opts.allRuns ? tr('All runs') : tr('Above 40');
    return inningsGuide(opts) + ' ' + [tr('Batting score'), runs, tr('Bull for wickets'),
      countText(opts.wickets ?? 10, '{n} wicket', '{n} wickets')].join(' · ');
  },
  initOpts(opts = {}) {
    // Earlier matches stored the number of innings and the limit independently.
    if (!opts.cricketFormat && (opts.playLimit != null || opts.batTwice != null)) return {};
    const cricketFormat = opts.cricketFormat ?? 't20';
    const defaults = preset(cricketFormat);
    // Older Quick setups stored inactive house rules. Only new setups have editable overs.
    if (opts.cricketOvers == null && cricketFormat === 'quick') {
      return { cricketFormat, ...defaults, playLimit: defaults.cricketOvers };
    }
    return { cricketFormat, playLimit: opts.cricketOvers ?? defaults.cricketOvers,
      batTwice: opts.cricketOvers == null ? defaults.batTwice : opts.batTwice ?? defaults.batTwice };
  },
  init(n, opts = {}) {
    return {
      ...pairState(opts), ...(opts.teams && { wicketsTaken: Array(n).fill(0) }), runs: [0, 0], batter: 0, innings: 1, inningsStart: 0, inningsVisits: 0, wickets: 0,
      inningsCard: [], pendingInnings: false, inningsHandoff: null, visitStart: null, lastVisitFeedback: null, event: '',
    };
  },

  out(s, i) {
    if (s.rotation) {
      const next = s.pendingInnings ? 1 - s.batter : 1 - s.current % 2;
      return i !== s.rotation[next];
    }
    // A single bowling visit can take all 3 or 5 wickets. Let both batters open.
    return (s.opts.cricketFormat || s.inningsHandoff?.limited || wicketLimit(s) < 10 || s.opts.batTwice) && s.pendingInnings && s.innings < lastInnings(s) && i === s.batter;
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
    if (s.turn.length === 1) s.shots = [];
    const wicketsBefore = s.wickets, runsBefore = s.runs[s.batter];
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

    s.shots.push({ wickets: s.wickets - wicketsBefore, wide: s.runs[s.batter] - runsBefore, batting });
    let points = 0;
    if (batting) {
      points = battingPoints(s);
      const scored = earnedRuns(s, points);
      // Runs are banked once, at visit end or on the exact dart that wins the chase.
      if (s.turn.length < 3 && s.wickets < wicketLimit(s)
          && !(chasing(s) && s.runs[s.batter] + scored > s.runs[1 - s.batter])) return;
      s.runs[s.batter] += scored;
      if (s.rotation) s.contributions[p] += scored;
      if (scored) s.event = scored === 1
        ? tr('{name} scores one run.', { name: s.players[p] })
        : tr('{name} scores {runs} runs.', { name: s.players[p], runs: scored });
    }

    syncPairScores(s, s.runs);
    if (chasing(s) && resultWinner(s) === s.batter) {
      s.winner = s.batter;
      captureVisitFeedback(s, p, points);
      s.event = tr('Match over. {result}', { result: resultText(s) });
      return;
    }
    // A completed over contains two visits.
    if (s.turn.length === 3) s.inningsVisits++;
    const limited = s.wickets < wicketLimit(s) && s.inningsVisits === 2 * s.opts.playLimit && !!s.opts.playLimit;
    if ((limited || s.wickets >= wicketLimit(s)) && !s.pendingInnings) {
      s.pendingInnings = true;
      s.visitComplete = true;
      s.inningsCard.push({ runs: inningsRuns(s), wickets: s.wickets });
      s.inningsHandoff = {
        limited, wickets: s.wickets, final: s.innings === lastInnings(s) || inningsWin(s),
        innings: s.innings,
        batter: s.batter,
        runs: inningsRuns(s),
        throwCount: s.throws.length,
      };
      s.event = limited ? tr('Innings complete') : !s.inningsHandoff.final ? tr('All out! Innings complete.') : tr('All out! Match over.');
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
    const name = pairName(s, s.batter);
    const batting = !s.pendingInnings && !s.landed && s.winner == null && s.current % 2 === s.batter && s.turn.length > 0;
    const pending = batting ? earnedRuns(s, battingPoints(s)) : 0;
    const preview = pending ? '+' + countText(pending, '{n} run', '{n} runs') + ' · ' + tr('This visit') : '';
    const needed = s.runs[bowler] - s.runs[s.batter] - pending + 1;
    const overs = s.opts.playLimit - Math.ceil(s.inningsVisits / 2);
    const chase = chasing(s) && !s.pendingInnings && s.winner == null && needed > 0
      ? tr(needed === 1 ? '{name} needs one run to win' : '{name} needs {n} runs to win', { name, n: needed })
        + (overs > 0 ? ' · ' + countText(overs, '{n} over left', '{n} overs left') : '') : '';
    return pavilion(s) + (s.winner != null ? '' : `<div class="cricket-chase">
      ${preview ? `<span>${esc(preview)}</span>` : ''}
      ${chase ? `<strong>${esc(tr('Target'))} ${s.runs[bowler] + 1} · ${esc(chase)}</strong>` : ''}</div>`);
  },

  result(s) {
    return resultText(s);
  },

  finishReport(s, rows) {
    // The pavilion shows individual innings. Keep aggregate runs for two-innings matches.
    return { result: resultText(s), scores: rows.map(row => s.opts.batTwice
      ? row.total : inningsScore(inningsEntry(s, row.seat % 2))) };
  },

  call(s) {
    const handoff = s.inningsHandoff;
    if (!handoff || !inningsHandoffIsCurrent(s, handoff)) return s.event;
    if (!handoff.final) {
      if (handoff.limited) return tr('Innings complete') + ' · ' + tr('{name} bats next', { name: pairName(s, 1 - handoff.batter) });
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
    if (!handoff && after.winner != null) return { ...visit, next: resultText(after), showOnFinish: true };
    if (!handoff && after.rotation) visit.next = tr('{name} to throw', { name: after.players[after.current] });
    if (!handoff) return visit;
    const final = handoff.final;
    const batter = handoff.batter;
    const score = handoff.runs === 1 ? tr('{name} scores one run.', { name: pairName(after, batter) })
      : tr('{name} scored {n} runs', { name: pairName(after, batter), n: handoff.runs });
    const next = final ? resultText(after, after.winner ?? resultWinner(after))
      : tr('{batter} bats · {bowler} bowls next', { batter: pairName(after, 1 - batter), bowler: pairName(after, batter) });
    const small = [award, score, tr('{n} of {limit} wickets taken', {
      n: handoff.wickets, limit: wicketLimit(after),
    })].filter(Boolean).join(' · ');
    return { ...visit, text: handoff.limited ? tr('Innings complete') : tr('All out!'), small, next, ...(final ? { showOnFinish: true } : {}) };
  },

  shotLabel(s, d, i) {
    const shot = s.shots?.[i];
    if (!shot) return '';
    if (shot.wickets) return shot.batting ? tr('Out') : countText(shot.wickets, '{n} wicket', '{n} wickets');
    if (shot.wide) return tr('Wide · {n} runs', { n: shot.wide });
    if (!shot.batting) return tr('No wickets');
    return s.opts.allRuns ? countText(value(d), '{n} run', '{n} runs') : countText(value(d), '{n} point', '{n} points');
  },
  landingState(before, dart, after) {
    const ended = after.inningsHandoff?.throwCount === after.throws.length;
    return { shots: after.shots, lastVisitFeedback: after.lastVisitFeedback, landed: true,
      runs: after.runs, wickets: ended ? after.inningsHandoff.wickets : after.wickets, pendingInnings: ended };
  },
  shotPrompt(s, { advice } = {}) {
    if (advice) return advicePrompt(advice);
    if (s.current % 2 !== s.batter) return { headline: tr('Either bull'),
      note: tr('Wickets to end innings · {n}', { n: wicketLimit(s) - s.wickets }) };
    if (s.opts.allRuns) return { headline: tr('Score high'), note: tr('All runs') };
    const points = battingPoints(s);
    return { headline: !s.turn.length ? tr('Score over 40 this visit') : points < 40
      ? tr('{n} more points for the first run', { n: 41 - points }) : tr('Every extra point adds a run'),
      note: s.turn.length ? countText(points, '{n} point', '{n} points') : tr('Batting') };
  },
  prompt(s) {
    if (s.pendingInnings || s.current % 2 === s.batter) return { action: this.hint(s) };
    return { action: s.players[s.current] + ' · ' + tr('Either bull'),
      note: tr('Wickets to end innings · {n}', { n: wicketLimit(s) - s.wickets }) };
  },

  hint(s) {
    if (s.pendingInnings) return tr('Innings complete');
    const name = s.players[s.current];
    if (s.current % 2 === s.batter && !s.opts?.allRuns && s.turn?.length) {
      const points = battingPoints(s);
      return name + ' · ' + (points < 40
        ? tr('{n} more points for the first run', { n: 41 - points })
        : tr('Every extra point adds a run'));
    }
    if (s.current % 2 === s.batter && s.opts?.allRuns) return name + ' · ' + tr('Score high') + ' · ' + tr('All runs');
    return s.current % 2 === s.batter
      ? tr('{name} batting: score more than 40 this visit.', { name })
      : tr('{name} bowling to {batter}: hit the bull to take wickets.', { name, batter: pairName(s, s.batter) });
  },

  advice(s, darts) {
    if (s.current % 2 !== s.batter) {
      const left = wicketLimit(s) - s.wickets;
      if (left <= 0 || left > darts * 2) return null;
      const route = Array.from({ length: Math.ceil(left / 2) }, (_, i) =>
        ({ seg: 25, mult: Math.min(2, left - i * 2) }));
      return { key: 'wickets', targetFirst: true, action: tr('Wickets to end innings · {n}', { n: left }), route };
    }
    if (!chasing(s)) return null;
    const runs = s.runs[1 - s.batter] + 1 - s.runs[s.batter];
    const n = runs + (s.opts.allRuns ? 0 : 40) - battingPoints(s);
    const route = pointsRoute(n, darts, 20, 20, !s.opts.batterBullOut);
    return route && { key: 'win', action: tr('Score {n}+ to win', { n }), route };
  },

  aim(s) {
    if (s.current % 2 === s.batter && s.opts?.allRuns) return tr('All runs');
    if (s.current % 2 === s.batter && s.turn?.length && battingPoints(s) >= 40)
      return tr('Every extra point adds a run');
    return s.current % 2 === s.batter ? tr('Score over 40 this visit') : tr('Bull for wickets');
  },

  highlights(s) {
    return s.winner == null && s.current % 2 !== s.batter ? [{ seg: 25, mult: 1, tone: 'goal' }] : [];
  },

  target(s) {
    return s.winner == null && s.current % 2 !== s.batter ? { seg: 25, mult: 2 } : null;
  },

  bot(s, skill, random) {
    if (s.turnOver) return { t: 'next' };
    const aim = s.current % 2 === s.batter ? { seg: 20, mult: 3 } : { seg: 25, mult: 2 };
    return throwAt(aim, s.current % 2 === s.batter ? skill.spread : skill.finish, random);
  },

  tvCamera(s) { return sportCamera(this, s); },
};
