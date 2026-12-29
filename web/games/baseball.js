// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A baseball match with repeat visits until three outs, or a one-visit option.
import { option, initPlayLimit } from './sports.js';
import { pairState, pairName, syncPairScores } from '../teams.js';
import { throwAt } from '../bot.js';
import { sportCamera } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const bullExtra = s => s.opts?.tie === 'bull' && s.inning > innings(s);
const direct = s => s.opts?.directRuns || bullExtra(s);
const fixedDarts = s => s.opts.halfInning === 'darts' || bullExtra(s);
const inningTarget = s => bullExtra(s) ? 25 : ((s.inning - 1) % 9) + 1;
const aimBed = s => ({ seg: inningTarget(s), mult: bullExtra(s) ? 2 : 3 });
const scoringTip = s => bullExtra(s) ? tr('Outer bull = 1 run, inner bull = 2.')
  : tr('Hit {n} for 1, 2 or 3 runs.', { n: inningTarget(s) }) + (s.opts.fourRunBull ? ' ' + tr('Inner bull = 4 runs.') : '');
const startingBases = (opts, extra = false) => [false, !opts.directRuns && extra && opts.tie === 'runner',
  !opts.directRuns && !(extra && opts.tie === 'bull') && opts.runnerOnThird === true];
const innings = s => s.opts.innings ?? 9;
const endsMatch = s => s.batting === 1 && s.inning >= innings(s)
  && (s.runs[0] !== s.runs[1] || s.opts.tie === 'draw' || (s.opts.playLimit && s.inning >= innings(s) + 2));
const inningLabel = s => s.inning <= innings(s)
  ? tr('Inning {n} of {total}', { n: s.inning, total: innings(s) })
  : tr('Extra inning {n}', { n: s.inning });

function resultText(s) {
  if (s.winner < 0) return tr('Match drawn.');
  const name = pairName(s, s.winner), runs = s.runs[s.winner];
  return runs === 1 ? tr('{name} wins with one run.', { name })
    : tr('{name} wins with {n} runs.', { name, n: runs });
}

function handoffCall(handoff) {
  if (handoff.final) return tr('Ballgame over.');
  if (handoff.limited) return tr('Visit limit reached');
  if (handoff.thirdOutOnThirdDart) return tr('Third out! Side retired.');
  if (handoff.threeUpThreeDown) return tr('Three up, three down. Side retired.');
  if (handoff.runs && handoff.runnersLeft) {
    return tr('{runs} runs in; {left} left stranded. Side retired.', { runs: handoff.runs, left: handoff.runnersLeft });
  }
  if (handoff.runs) return tr('{n} runs in. Side retired.', { n: handoff.runs });
  if (handoff.runnersLeft) return tr('{n} left stranded. Side retired.', { n: handoff.runnersLeft });
  return tr('Side retired.');
}

function handoffIsCurrent(s, handoff) {
  return s.pendingHalfInning || s.winner != null
    || (s.lastVisit?.auto && s.throws.length === handoff.throwCount);
}

function countText(n, one, many) {
  return tr(n === 1 ? one : many, { n });
}

function lights(kind, count, slots, label) {
  const dots = Array.from({ length: slots }, (_, i) => `<i${i < count ? ' class="lit"' : ''}></i>`).join('');
  return `<b class="baseball-${kind}" data-count="${count}"><span aria-hidden="true">${dots}</span>${label}</b>`;
}

function inningDisplay(s) {
  const runs = lights('runs', s.halfRuns, Math.min(5, s.halfRuns), countText(s.halfRuns, '{n} run', '{n} runs'));
  const outs = fixedDarts(s)
    ? countText(s.pendingHalfInning ? 0 : 3 - s.turn.length, '{n} dart left', '{n} darts left')
    : lights('outs', s.outs, 3, countText(s.outs, '{n} out', '{n} outs'));
  return `${runs}<span>${outs}</span>`;
}

// Rows follow batting order, even when the first team is Gold. During the
// handoff the engine has advanced but the outgoing half still owns the card.
export function lineScore(s) {
  const done = s.winner != null;
  const handoff = (s.pendingHalfInning || done) && s.handoff;
  const inning = handoff ? handoff.inning : s.inning;
  const batting = handoff ? Number(handoff.half === 'bottom') : s.batting;
  const columns = Array.from({ length: Math.max(innings(s), inning) }, (_, i) => i + 1);
  const headings = columns.map(n => `<th scope="col"${!done && n === inning ? ' aria-current="step"' : ''}>${n}</th>`);
  const rows = s.inningRuns.map((runs, side) => {
    const active = !done && side === batting;
    const cells = columns.map(n => {
      const current = active && n === inning;
      const value = runs[n - 1] ?? (current ? s.halfRuns : '');
      const halved = n === 7 && s.opts.stretch && runs[6] === 0;
      const penalty = halved ? `<small title="${esc(tr('Score halved'))}" aria-label="${esc(tr('Score halved'))}">½</small>` : '';
      return `<td${current ? ' class="current"' : ''}>${value}${penalty}</td>`;
    });
    const won = done && s.winner >= 0 && s.winner % 2 === side;
    return `<tr class="${won ? 'won' : active ? 'active' : ''}"><th scope="row">${esc(pairName(s, side))}</th>${cells.join('')}<td class="sum">${s.runs[side]}</td></tr>`;
  });
  return `<div class="sport-table baseball-card"><table><thead><tr><th></th>${headings.join('')}<th scope="col">${esc(tr('Runs'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function captureVisitFeedback(s, player, handoff = null) {
  const start = s.visitStart;
  if (!start || start.player !== player) return;
  const hits = s.halfHits - start.hits;
  const runs = s.halfRuns - start.runs;
  const hitText = countText(hits, '{n} hit', '{n} hits');
  const runText = countText(runs, '{n} run', '{n} runs');
  const perfect = direct(s) && s.turn.length === 3 && s.turn.every(d => d.mult === 3 && d.seg === inningTarget(s));
  const award = start.slam ? tr('Grand slam!') : start.homer ? tr('Home run!') : perfect ? tr('Perfect inning!') : '';
  let text;
  const details = [];
  if (handoff?.thirdOut) {
    text = tr('Side retired!');
    details.push(tr('{n} outs', { n: 3 }), handoff.runs ? countText(handoff.runs, '{n} run', '{n} runs') : tr('No runs'));
  } else {
    const outHeadline = !handoff && !runs && s.outs > start.outs;
    if (outHeadline) {
      text = tr(s.outs === 1 ? '1st out!' : '2nd out!');
      details.push(tr(s.outs === 1 ? '2 outs remaining' : '1 out remaining'));
    } else {
      text = award || (runs ? runText : hits ? hitText : tr('No runs'));
      if (award) details.push(runText);
      else if (direct(s)) details.push(inningLabel(s));
      else if (runs) details.push(hitText);
      if (!handoff && s.outs) details.push(countText(s.outs, '{n} out', '{n} outs'));
    }
    if (!direct(s) && !handoff && s.bases.some(Boolean)) {
      const bases = [tr('First'), tr('Second'), tr('Third')].filter((_, i) => s.bases[i]);
      details.push(bases.length === 1 ? tr('Runner on {base}', { base: bases[0] })
        : tr('Runners on {bases}', { bases: bases.join(', ') }));
    }
  }
  if (handoff?.limited) {
    text = tr('Visit limit reached');
    details.splice(0, details.length, countText(handoff.runs, '{n} run', '{n} runs'));
  }
  if (handoff?.halved) details.push(tr('Score halved'));
  s.lastVisitFeedback = {
    player, text, small: details.join(' · '), throwCount: s.throws.length,
    ...(award ? { celebrate: true } : {}),
    ...(handoff && !handoff.final ? { next: tr('{name} bats next', { name: s.players[s.rotation?.[1 - player % 2] ?? (1 - player)] }) } : {}),
  };
}

function endHalfInning(s) {
  s.inningRuns[s.batting].push(s.halfRuns);
  const halved = s.opts.stretch && innings(s) >= 7 && s.inning === 7 && !s.halfRuns;
  if (halved) s.runs[s.batting] = Math.floor(s.runs[s.batting] / 2);
  const handoff = {
    halved, outs: s.outs,
    inning: s.inning,
    half: s.batting === 0 ? 'top' : 'bottom',
    throwCount: s.throws.length,
    runs: s.halfRuns,
    bases: s.bases,
    runnersLeft: s.bases.filter(Boolean).length,
    threeUpThreeDown: !fixedDarts(s) && s.halfHits === 0,
    thirdOutOnThirdDart: s.outs === 3 && s.turn.length === 3,
    thirdOut: s.outs === 3,
    limited: !fixedDarts(s) && s.outs < 3,
    final: endsMatch(s),
  };
  handoff.call = (halved ? tr('Score halved') + '. ' : '') + handoffCall(handoff);
  s.handoff = handoff;
  captureVisitFeedback(s, s.current, handoff);
  s.halfVisits = 0;
  s.halfRuns = 0;
  s.halfHits = 0;
  if (s.batting === 0) {
    s.batting = 1;
  } else {
    s.batting = 0;
    if (handoff.final) {
      s.winner = s.runs[0] === s.runs[1] ? -1 : s.runs[0] > s.runs[1] ? 0 : 1;
    } else {
      s.inning++;
    }
  }
  s.bases = handoff.final ? [false, false, false] : startingBases(s.opts, s.inning > innings(s));
}

function advanceRunners(s, hit) {
  if (hit === 4) {
    const runs = 1 + s.bases.filter(Boolean).length;
    s.bases = [false, false, false];
    return runs;
  }

  const next = [false, false, false];
  let runs = 0;
  for (let base = 2; base >= 0; base--) {
    if (!s.bases[base]) continue;
    const destination = base + hit;
    if (destination >= 3) runs++;
    else next[destination] = true;
  }
  next[hit - 1] = true;
  s.bases = next;
  return runs;
}

export default {
  id: 'baseball',
  kind: 'match',
  collection: 'world-of-sports',
  name: 'Baseball / Dartball',
  blurb: 'Score the most runs. Aim for 1 in the first inning, 2 in the second and so on.',
  intro: [
    'In 1923, a Pennsylvania ladder maker put a baseball diamond on a Dartball board. Dartball soon found a home in American church leagues. Here you play on a standard board.',
    'Aim for 1 in the first inning, 2 in the second and so on. Both sides bat each inning. Score the most runs to win.',
  ],
  minPlayers: 2,
  maxPlayers: 2,
  bot: true,
  showTotal: false,
  options: [
    { key: 'halfInning', label: 'Half-inning ends', choices: [['outs', 'Three outs'], ['darts', 'Three darts']], default: 'outs',
      brief: v => tr('Half-inning ends after {rule}', { rule: tr(v === 'outs' ? 'Three outs' : 'Three darts') }),
      help: v => tr(v === 'outs'
        ? 'A miss is an out. Keep batting across visits until you make three outs.'
        : 'Each player gets one three-dart visit per half-inning; misses are not outs.') },
    { key: 'innings', label: 'Innings', choices: [[3, '3'], [5, '5'], [7, '7'], [9, '9']], default: 9,
      help: () => tr('For a shorter game choose three innings. Each side bats once per inning.') },
    { key: 'directRuns', label: 'Scoring system', default: false, choices: [[false, 'Base runners'], [true, 'Direct runs']],
      help: () => tr('Move runners around the bases or score 1, 2 or 3 runs immediately for a single, double or treble.') },
    { key: 'fourRunBull', house: true, visible: opts => opts.directRuns, label: 'Four-run home run', default: false,
      choices: [[false, 'Off'], [true, 'On']], help: () => tr('When enabled, the inner bull scores four direct runs.') },
    { key: 'stretch', house: true, visible: opts => (opts.innings ?? 9) >= 7, label: 'Seventh-inning stretch', default: false,
      choices: [[false, 'Off'], [true, 'On']], help: () => tr('Score no runs in inning 7 and your total is halved, rounded down.') },
    { key: 'tie', house: true, allowed: (v, opts) => v !== 'runner' || !opts.directRuns, label: 'If tied', default: 'extra',
      choices: [['extra', 'Extra innings'], ['runner', 'Runner on second'], ['draw', 'Allow a draw'], ['bull', 'Bullseye innings']],
      help: v => v === 'bull' ? tr('Each player gets three darts at the bull per extra inning. Outer scores one, inner scores two.') : tr(v === 'draw' ? 'Finish level without extra innings.'
        : v === 'runner' ? 'Each player starts each extra inning with a runner on second base.'
        : 'Play extra innings until one player leads after both have batted.') },
    { key: 'runnerOnThird', house: true, visible: opts => !opts.directRuns, label: 'Start with a runner on third', choices: [[false, 'Off'], [true, 'On']], default: false,
      help: () => tr('Start each half-inning with a runner on third so a single scores a run.') },
    option('playLimit', 'Visits per half-inning', [2, 4, [0, 'Unlimited']], 4,
      'In three-out play, switch sides at this visit limit. Allow at most two extra innings before a draw.'),
  ],
  initOpts: initPlayLimit,
  init(n, opts = {}) {
    return {
      ...pairState(opts), runs: [0, 0], inningRuns: [[], []], bases: startingBases(opts), outs: 0, inning: 1, batting: 0,
      halfHits: 0, halfRuns: 0, halfVisits: 0, pendingHalfInning: false,
      visitStart: null, lastVisitFeedback: null, event: '',
    };
  },

  turnStart(s) {
    if (s.rotation) s.rotation[s.current % 2] = (s.current + 2) % 4;
    if (s.pendingHalfInning) {
      s.pendingHalfInning = false;
      s.outs = 0;
      if (s.winner == null) s.event = tr('New half-inning: {name} batting.', { name: pairName(s, s.batting) });
      else s.event = tr('Game over.');
    }
    s.visitStart = { player: s.current, outs: s.outs, runs: s.halfRuns, hits: s.halfHits, homer: false, slam: false };
  },

  out(s, i) {
    return s.winner != null || i !== (s.rotation?.[s.batting] ?? s.batting);
  },

  dart(s, d) {
    const p = s.current;
    const fixed = fixedDarts(s);
    if (s.turn.length === 1) s.plays = [];
    const target = inningTarget(s);
    s.event = '';

    let hit = 0;
    if (d.seg === target && d.mult > 0) hit = d.mult;
    else if (d.seg === 25 && d.mult === 2 && (!direct(s) || s.opts.fourRunBull)) hit = 4;

    const play = { hit, runs: 0, out: 0 };
    s.plays.push(play);
    if (hit) {
      if (hit === 4) {
        play.slam = !direct(s) && s.bases.every(Boolean);
        s.visitStart.homer = true;
        if (play.slam) s.visitStart.slam = true;
      }
      const scored = direct(s) ? hit : advanceRunners(s, hit);
      play.runs = scored;
      s.halfHits++;
      s.halfRuns += scored;
      s.runs[s.batting] += scored;
      if (s.rotation) s.contributions[p] += scored;
      s.event = tr(hit === 4 ? 'Home run!' : hit === 3 ? 'Triple!' : hit === 2 ? 'Double!' : 'Single!');
    } else if (!fixed) {
      s.outs++;
      play.out = s.outs;
      s.event = tr('Out {n} of 3!', { n: s.outs });
      if (s.outs === 3) {
        s.pendingHalfInning = true;
        // An early third out completes the visit just like a third dart.
        s.visitComplete = true;
        endHalfInning(s);
        s.event = s.handoff.final
          ? tr('Third out! Game over.')
          : tr('Third out! Switch sides: {name} bats next.', { name: pairName(s, s.batting) });
      }
    }

    const completedVisit = s.turn.length === 3 && !s.pendingHalfInning;
    if (completedVisit) s.halfVisits++;
    if (completedVisit && (fixed || s.halfVisits === s.opts.playLimit)) {
      endHalfInning(s);
      s.outs = 0;
      s.event = s.winner == null
        ? tr('Half-inning complete: {name} batting next.', { name: pairName(s, s.batting) })
        : tr('Game over.');
    }

    syncPairScores(s, s.runs);
    const inningEnded = s.handoff?.throwCount === s.throws.length;
    if (s.turn.length === 3 && !inningEnded && s.winner == null && s.visitStart?.player === p) {
      captureVisitFeedback(s, p);
    }
  },

  summary(s, i) {
    return { big: s.runs[i % 2], small: !s.pendingHalfInning && s.winner == null && i % 2 === s.batting ? tr('Batting') : '' };
  },

  landingState(before, dart, after) {
    const ended = after.handoff?.throwCount === after.throws.length;
    const state = ended ? after.handoff : after;
    return { outs: state.outs, bases: state.bases, halfRuns: ended ? state.runs : after.halfRuns,
      plays: after.plays, runs: after.runs, inningRuns: after.inningRuns, lastVisitFeedback: after.lastVisitFeedback };
  },

  panel(s) {
    // The engine may already be on the next inning while the old side is on screen.
    if (s.pendingHalfInning) {
      const { inning, half, runs, bases } = s.handoff;
      s = { ...s, inning, batting: half === 'top' ? 0 : 1, halfRuns: runs, bases };
    }
    const count = inningDisplay(s);
    const target = inningTarget(s);
    const bases = [
      ['third', 2, 'Third base'],
      ['second', 1, 'Second base'],
      ['first', 0, 'First base'],
    ].map(([position, index, label]) =>
      `<span class="baseball-base ${position}${s.bases[index] ? ' occupied' : ''}" aria-label="${tr(s.bases[index] ? 'Runner on {base}' : '{base} empty', { base: tr(label) })}"></span>`
    ).join('');
    const runners = [
      s.bases[0] && tr('First'),
      s.bases[1] && tr('Second'),
      s.bases[2] && tr('Third'),
    ].filter(Boolean);

    if (direct(s)) return `<div class="baseball-panel">
      <div class="baseball-status">${count}</div></div>`;
    return `<div class="baseball-panel">
      <div class="baseball-heading"><span>${tr('Target {n}', { n: target })}</span></div>
      <div class="baseball-body">
        <div class="baseball-diamond" role="img" aria-label="${tr('Baseball diamond')}">${bases}</div>
        <div class="baseball-status">
          <strong>${tr('{name} batting', { name: esc(pairName(s, s.batting)) })}</strong>
          ${count}
          <span>${runners.length ? tr('Runners on {bases}', { bases: runners.join(', ') }) : tr('Bases empty')}</span>
        </div>
      </div>
    </div>`;
  },

  result(s) {
    return resultText(s);
  },

  call(s) {
    return s.handoff && handoffIsCurrent(s, s.handoff)
      ? s.handoff.call : s.event;
  },

  visitFeedback(before, after) {
    const summary = after.lastVisitFeedback;
    if (after.throws.length <= before.throws.length || summary?.throwCount !== after.throws.length) return null;
    const { throwCount, ...visit } = summary;
    if (after.rotation && !after.handoff?.final) {
      visit.next = tr('{name} bats next', { name: after.players[after.pendingHalfInning ? after.rotation[after.batting] : after.current] });
    }
    if (!after.handoff?.final) return visit;
    return { ...visit, next: tr('Ballgame over') + ' · ' + resultText(after), showOnFinish: true };
  },

  advice(s) {
    if (s.pendingHalfInning || direct(s) || !s.bases.some(Boolean)) return null;
    // Advance the furthest runner home with the smallest qualifying hit.
    const mult = 3 - s.bases.lastIndexOf(true);
    return { key: 'runner', action: tr('Bring a runner home'),
      context: s.turn.length ? s.event : '', route: [{ seg: inningTarget(s), mult }] };
  },

  shotLabel(s, dart, i) {
    const play = s.plays?.[i];
    if (!play) return tr('Miss');
    if (play.out) return tr('Out {n} of 3!', { n: play.out });
    if (play.slam) return tr('Grand slam!');
    if (play.hit === 4) return tr('Home run!');
    if (play.runs) return countText(play.runs, '{n} run', '{n} runs');
    return tr(play.hit === 3 ? 'Triple!' : play.hit === 2 ? 'Double!' : play.hit ? 'Single!' : 'Miss');
  },

  dartNotice(s) {
    if (!s.turn.length || s.winner != null) return '';
    const play = s.plays?.at(-1);
    if (play?.out) return tr(play.out === 1 ? '1st out!' : '2nd out!');
    return this.shotLabel(s, null, s.turn.length - 1);
  },

  shotPrompt(s, { advice } = {}) {
    const headline = this.dartNotice(s) || (bullExtra(s) ? tr('Either bull') : tr('Aim at {n}', { n: inningTarget(s) }));
    const note = advice ? [advice.action, advice.tip].join(' · ') : this.aim(s);
    return { headline, note };
  },

  prompt(s) {
    if (s.pendingHalfInning) return { action: this.hint(s) };
    return { action: s.players[s.current] + ' · ' + this.aim(s), note: s.turn.length ? s.event : '' };
  },
  hint(s) {
    if (s.pendingHalfInning) return s.event;
    const tip = direct(s) ? scoringTip(s)
      : tr('Hit {target} to advance runners. Inner bull for a home run.', { target: inningTarget(s) });
    return [s.players[s.current], tip, s.event].filter(Boolean).join(' · ');
  },

  aim(s) {
    if (direct(s)) return scoringTip(s);
    return tr('Hit {target} for bases or the bullseye for a home run', { target: inningTarget(s) });
  },

  target(s) {
    return s.winner == null ? aimBed(s) : null;
  },

  highlights(s) {
    if (s.winner != null) return [];
    const hits = [{ seg: inningTarget(s), tone: 'goal' }];
    if (!bullExtra(s) && (!direct(s) || s.opts.fourRunBull)) hits.push({ seg: 25, mult: 2, tone: 'hint' });
    return hits;
  },

  bot(s, skill, random) {
    return throwAt(aimBed(s), bullExtra(s) ? skill.finish : skill.spread, random);
  },

  tvCamera(s) { return sportCamera(this, s); },
};
