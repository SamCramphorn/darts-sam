// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A baseball match with repeat visits until three outs, or a one-visit option.
import { throwAt } from '../bot.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const inningTarget = s => ((s.inning - 1) % 9) + 1;
const endsMatch = s => s.batting === 1 && s.inning >= 9 && s.runs[0] !== s.runs[1];

function resultText(s) {
  if (s.winner < 0) return tr('Match drawn.');
  const name = s.players[s.winner], runs = s.runs[s.winner];
  return runs === 1 ? tr('{name} wins with one run.', { name })
    : tr('{name} wins with {n} runs.', { name, n: runs });
}

function handoffCall(handoff) {
  if (handoff.final) return tr('Ballgame over.');
  if (handoff.thirdOutOnThirdDart) return tr('Strike three! Side retired.');
  if (handoff.threeUpThreeDown) return tr('Three up, three down. Side retired.');
  if (handoff.runs && handoff.runnersLeft) {
    return tr('{runs} runs in; {left} left stranded. Side retired.', { runs: handoff.runs, left: handoff.runnersLeft });
  }
  if (handoff.runs) return tr('{n} runs in. Side retired.', { n: handoff.runs });
  if (handoff.runnersLeft) return tr('{n} left stranded. Side retired.', { n: handoff.runnersLeft });
  return tr('Side retired.');
}

function handoffSummary(s, handoff, visitSummary) {
  const parts = [];
  if (handoff.thirdOut && !handoff.threeUpThreeDown) parts.push(visitSummary);
  if (handoff.final) parts.push(tr('Ballgame over'));
  else if (handoff.threeUpThreeDown) parts.push(tr('3 up, 3 down'));
  else if (handoff.thirdOutOnThirdDart) parts.push(tr('Strike three! Side retired.'));
  else if (s.opts.halfInning !== 'darts') parts.push(tr('Side retired'));
  parts.push(tr(handoff.half === 'top' ? 'Middle of inning {n}' : 'End of inning {n}', { n: handoff.inning }));
  if (handoff.runs) parts.push(tr('{n} runs in', { n: handoff.runs }));
  if (handoff.runnersLeft) parts.push(tr('{n} left on base', { n: handoff.runnersLeft }));
  parts.push(handoff.final ? resultText(s) : tr('Remove darts · Switch players'));
  return parts.join(' · ');
}

function handoffIsCurrent(s, handoff) {
  return s.pendingHalfInning || s.winner != null
    || (s.lastVisit?.auto && s.throws.length === handoff.throwCount);
}

function countText(n, one, many) {
  return tr(n === 1 ? one : many, { n });
}

function visitText(hits, runs, outs) {
  const parts = [
    hits ? countText(hits, '{n} hit', '{n} hits') : '',
    runs ? countText(runs, '{n} run', '{n} runs') : '',
    outs ? countText(outs, '{n} out', '{n} outs') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : tr('No score');
}

function captureVisitFeedback(s, player, handoff = null) {
  const start = s.visitStart;
  if (!start || start.player !== player) return;
  const visitSummary = visitText(
    s.halfHits - start.hits,
    s.halfRuns - start.runs,
    s.outs - start.outs,
  );
  s.lastVisitFeedback = {
    player,
    text: handoff?.thirdOut ? tr('Out {n} of 3!', { n: 3 }) : visitSummary,
    visitSummary,
    small: tr('Inning {n} of 9', { n: s.inning }),
    throwCount: s.throws.length,
  };
}

function endHalfInning(s) {
  const handoff = {
    inning: s.inning,
    half: s.batting === 0 ? 'top' : 'bottom',
    throwCount: s.throws.length,
    runs: s.halfRuns,
    runnersLeft: s.bases.filter(Boolean).length,
    threeUpThreeDown: s.opts.halfInning !== 'darts' && s.halfHits === 0,
    thirdOutOnThirdDart: s.opts.halfInning !== 'darts' && s.turn.length === 3,
    thirdOut: s.opts.halfInning !== 'darts',
    final: endsMatch(s),
  };
  handoff.call = handoffCall(handoff);
  s.handoff = handoff;
  captureVisitFeedback(s, s.current, handoff);
  s.halfRuns = 0;
  s.halfHits = 0;
  s.bases = [false, false, false];
  if (s.batting === 0) {
    s.batting = 1;
  } else {
    s.batting = 0;
    if (s.inning >= 9 && s.runs[0] !== s.runs[1]) {
      s.winner = s.runs[0] > s.runs[1] ? 0 : 1;
    } else {
      s.inning++;
    }
  }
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
  blurb: 'Play nine innings, targeting the inning number. Singles, doubles and trebles advance runners; the inner bull is a home run.',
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
  ],

  init(n) {
    return {
      runs: Array(n).fill(0), bases: [false, false, false], outs: 0, inning: 1, batting: 0,
      halfHits: 0, halfRuns: 0, pendingHalfInning: false,
      visitStart: null, lastVisitFeedback: null, event: '',
    };
  },

  turnStart(s) {
    if (s.pendingHalfInning) {
      s.pendingHalfInning = false;
      s.outs = 0;
      if (s.winner == null) s.event = tr('New half-inning: {name} batting.', { name: s.players[s.batting] });
      else s.event = tr('Game over.');
    }
    s.visitStart = { player: s.current, runs: s.halfRuns, hits: s.halfHits, outs: s.outs };
  },

  out(s, i) {
    return s.winner != null || i !== s.batting;
  },

  dart(s, d) {
    const p = s.current;
    const target = inningTarget(s);
    s.event = '';

    let hit = 0;
    if (d.seg === target && d.mult > 0) hit = d.mult;
    else if (d.seg === 25 && d.mult === 2) hit = 4;

    if (hit) {
      const scored = advanceRunners(s, hit);
      s.halfHits++;
      s.halfRuns += scored;
      s.runs[p] += scored;
      s.event = tr(hit === 4 ? 'Home run!' : hit === 3 ? 'Triple!' : hit === 2 ? 'Double!' : 'Single!');
    } else if (s.opts.halfInning !== 'darts') {
      s.outs++;
      s.event = tr('Out {n} of 3!', { n: s.outs });
      if (s.outs === 3) {
        s.pendingHalfInning = true;
        s.turnOver = true;
        s.event = endsMatch(s)
          ? tr('Third out! Game over.')
          : tr('Third out! Switch sides: {name} bats next.', { name: s.players[1 - s.batting] });
        endHalfInning(s);
      }
    }

    if (s.opts.halfInning === 'darts' && s.turn.length === 3) {
      endHalfInning(s);
      s.event = s.winner == null
        ? tr('Half-inning complete: {name} batting next.', { name: s.players[s.batting] })
        : tr('Game over.');
    }

    const inningEnded = s.handoff?.throwCount === s.throws.length;
    if (s.turn.length === 3 && !inningEnded && s.winner == null && s.visitStart?.player === p) {
      captureVisitFeedback(s, p);
    }
  },

  summary(s, i) {
    return { big: s.runs[i], small: i === s.batting ? tr('Batting') : '' };
  },

  panel(s) {
    const target = inningTarget(s);
    const inning = s.inning <= 9
      ? tr('Inning {n} of 9', { n: s.inning })
      : tr('Extra inning {n}', { n: s.inning });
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
    const count = s.opts.halfInning === 'darts'
      ? tr('{n} darts this half-inning', { n: s.turn.length })
      : tr('{n} outs', { n: s.outs });

    return `<div class="baseball-panel">
      <div class="baseball-heading"><strong>${inning}</strong><span>${tr('Target {n}', { n: target })}</span></div>
      <div class="baseball-body">
        <div class="baseball-diamond" role="img" aria-label="${tr('Baseball diamond')}">${bases}</div>
        <div class="baseball-status">
          <strong>${tr('{name} batting', { name: esc(s.players[s.batting]) })}</strong>
          <span>${count}</span>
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
    return after.throws.length > before.throws.length && summary?.throwCount === after.throws.length
      ? {
          player: summary.player,
          text: summary.text,
          small: after.handoff?.throwCount === summary.throwCount
            ? handoffSummary(after, after.handoff, summary.visitSummary) : summary.small,
          ...(after.handoff?.final ? { showOnFinish: true } : {}),
        } : null;
  },

  hint(s) {
    if (s.pendingHalfInning) {
      return s.winner != null
        ? s.event
        : tr('{event} Tap Change sides to continue.', { event: s.event });
    }
    const tip = tr('{name} batting · Inning {inning}: hit {target} to advance runners; the inner bull is a home run.', {
      name: s.players[s.current],
      inning: s.inning,
      target: inningTarget(s),
    });
    return s.event ? `${s.event} · ${tip}` : tip;
  },

  endTurnLabel(s) {
    if (!s.pendingHalfInning) return tr('End turn');
    return tr('Change sides');
  },

  aim(s) {
    return tr('Hit {target} for bases or the bullseye for a home run', { target: inningTarget(s) });
  },

  target(s) {
    return s.winner == null ? { seg: inningTarget(s), mult: 3 } : null;
  },

  highlights(s) {
    return s.winner == null ? [{ seg: inningTarget(s), tone: 'goal' }] : [];
  },

  bot(s, skill, random) {
    return throwAt({ seg: inningTarget(s), mult: 3 }, skill.spread, random);
  },

  tvCamera(s) {
    if (s.winner != null) return fullViewShot();
    return tvCameraForTarget({ seg: inningTarget(s), mult: 3 });
  },
};
