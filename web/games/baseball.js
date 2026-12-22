// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A baseball match with repeat visits until three outs, or a one-visit option.
import { throwAt } from '../bot.js';
import { fullViewShot, tvCameraForTarget } from '../tv-camera.js';
import { t as tr } from '../i18n.js';

const esc = text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const inningTarget = s => ((s.inning - 1) % 9) + 1;

function endHalfInning(s) {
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
    return { runs: Array(n).fill(0), bases: [false, false, false], outs: 0, inning: 1, batting: 0, event: '' };
  },

  turnStart(s) {
    if (s.outs === 3) s.outs = 0;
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
      s.runs[p] += scored;
      s.event = tr(hit === 4 ? 'Home run!' : hit === 3 ? 'Triple!' : hit === 2 ? 'Double!' : 'Single!');
    } else if (s.opts.halfInning !== 'darts') {
      s.outs++;
      s.event = tr('Out!');
      if (s.outs === 3) {
        endHalfInning(s);
        s.turnOver = true;
      }
    }

    if (s.opts.halfInning === 'darts' && s.turn.length === 3) endHalfInning(s);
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
    if (s.winner < 0) return tr('Match drawn.');
    const name = s.players[s.winner], runs = s.runs[s.winner];
    return runs === 1 ? tr('{name} wins with one run.', { name })
      : tr('{name} wins with {n} runs.', { name, n: runs });
  },

  call(s) { return s.event; },

  hint(s) {
    return tr('Inning {inning}: hit {target} to advance; the bullseye is a home run.', {
      inning: s.inning,
      target: inningTarget(s),
    });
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
