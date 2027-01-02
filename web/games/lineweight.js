// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Line & Weight: vertical (20–Bull–3) and diagonal (18–Bull–7 / 12–Bull–15)
// switching drill with horizontal (line) and vertical (weight) drift readout
// in millimetres when darts have board coordinates.

import { R, SEGMENTS } from '../board.js';
import { tvCameraForTarget } from '../tv-camera.js';
import { t as tr, tp } from '../i18n.js';

const TREBLE_R = (R.tIn + R.tOut) / 2;  // 103 mm

const SEQUENCES = {
  vertical: [
    [{ seg: 20, mult: 3 }, { seg: 25, mult: 2 }, { seg: 3, mult: 3 }],
  ],
  diagonal: [
    [{ seg: 18, mult: 3 }, { seg: 25, mult: 2 }, { seg: 7, mult: 3 }],
    [{ seg: 12, mult: 3 }, { seg: 25, mult: 2 }, { seg: 15, mult: 3 }],
  ],
  mixed: [
    [{ seg: 20, mult: 3 }, { seg: 25, mult: 2 }, { seg: 3, mult: 3 }],
    [{ seg: 18, mult: 3 }, { seg: 25, mult: 2 }, { seg: 7, mult: 3 }],
    [{ seg: 12, mult: 3 }, { seg: 25, mult: 2 }, { seg: 15, mult: 3 }],
  ],
};

// Target centre on the board in millimetres (origin at bull, +y up).
export function targetPoint(tgt) {
  if (!tgt || tgt.seg === 25) return { x: 0, y: 0 };
  const idx = SEGMENTS.indexOf(tgt.seg);
  if (idx < 0) return { x: 0, y: 0 };
  const rad = (idx * 18) * Math.PI / 180;
  return { x: TREBLE_R * Math.sin(rad), y: TREBLE_R * Math.cos(rad) };
}

export function sequenceFor(pattern, round) {
  const list = SEQUENCES[pattern] ?? SEQUENCES.vertical;
  return list[(Math.max(1, round) - 1) % list.length];
}

export function driftSummary(stat) {
  if (!stat || !stat.n) return null;
  const meanX = stat.dx / stat.n;
  const meanY = stat.dy / stat.n;
  const spreadX = Math.round(stat.absDx / stat.n);
  const spreadY = Math.round(stat.absDy / stat.n);
  const hBias = Math.round(Math.abs(meanX));
  const vBias = Math.round(Math.abs(meanY));
  const hDir = hBias < 2 ? 'center' : (meanX > 0 ? 'right' : 'left');
  const vDir = vBias < 2 ? 'center' : (meanY > 0 ? 'high' : 'low');
  return { meanX, meanY, spreadX, spreadY, hBias, vBias, hDir, vDir, n: stat.n };
}

function fmtDrift(stat) {
  const d = driftSummary(stat);
  if (!d) return '';
  const line = d.hDir === 'center'
    ? tr('Line: centred (±{s} mm)', { s: d.spreadX })
    : tr(d.hDir === 'right' ? 'Line: {n} mm right (±{s})' : 'Line: {n} mm left (±{s})', { n: d.hBias, s: d.spreadX });
  const weight = d.vDir === 'center'
    ? tr('Weight: level (±{s} mm)', { s: d.spreadY })
    : tr(d.vDir === 'high' ? 'Weight: {n} mm high (±{s})' : 'Weight: {n} mm low (±{s})', { n: d.vBias, s: d.spreadY });
  return `${line} · ${weight}`;
}

// Plain-English coaching cue from horizontal (line) and vertical (weight) drift.
// Waits for at least 3 measured darts so one stray throw doesn't trigger advice.
export function coachingCue(stat) {
  const d = driftSummary(stat);
  if (!d || d.n < 3) return null;
  if (d.hBias >= 6 && d.hBias >= d.vBias) {
    return d.hDir === 'left'
      ? { short: tr('Drifting left'), full: tr('Drifting left — check your stance alignment and follow straight through.') }
      : { short: tr('Drifting right'), full: tr('Drifting right — line up slightly left and keep your elbow still.') };
  }
  if (d.vBias >= 6) {
    return d.vDir === 'low'
      ? { short: tr('Dropping low'), full: tr('Dropping low — release a touch earlier or follow through higher.') }
      : { short: tr('Running high'), full: tr('Running high — hold your release a fraction longer and stay relaxed.') };
  }
  if (d.spreadX <= 12 && d.spreadY <= 12) {
    return { short: tr('Dialled in'), full: tr('Dialled in — tight line and steady weight.') };
  }
  if (d.spreadX >= 18 && d.spreadX > d.spreadY + 5) {
    return { short: tr('Line wandering'), full: tr('Height is steady, line is wandering — keep your elbow still through release.') };
  }
  if (d.spreadY >= 18 && d.spreadY > d.spreadX + 5) {
    return { short: tr('Height varying'), full: tr('Line is straight, height is varying — focus on a consistent release point.') };
  }
  if (d.spreadX > 22 && d.spreadY > 22) {
    return { short: tr('Wide grouping'), full: tr('Wide grouping — slow your tempo and aim for under ±15 mm.') };
  }
  return { short: tr('Steady'), full: tr('Steady grouping — keep working both spreads under ±15 mm.') };
}

const tgtName = tgt => (tgt.seg === 25 ? tr('Bull') : String(tgt.seg));
const tgtSaid = tgt => (tgt.seg === 25 ? tr('Bullseye') : String(tgt.seg));

function hitPoints(d, tgt) {
  if (!d || !tgt || !d.mult) return 0;
  if (tgt.seg === 25) return d.seg === 25 ? (d.mult === 2 ? 2 : 1) : 0;
  if (d.seg !== tgt.seg) return 0;
  return d.mult === 3 ? 2 : 1;
}

function finish(s) {
  let best = 0;
  for (let i = 1; i < s.players.length; i++) {
    const score = j => s.points[j] * 1e4 + s.hits[j];
    if (score(i) > score(best)) best = i;
  }
  s.winner = best;
}

export default {
  id: 'lineweight',
  kind: 'training',
  name: 'Line & Weight',
  blurb: 'Practise holding your line and adjusting weight across the board: throw 20–Bull–3 vertically or switch diagonals, with horizontal and vertical drift readout.',
  showTotal: false,
  boardOnly: true,
  noVisitBox: true,
  noQuickActs: true,
  noFixLast: true,
  briefAim: true,
  options: [
    { key: 'pattern', label: 'Pattern', choices: [
      ['vertical', 'Vertical (20–Bull–3)'],
      ['diagonal', 'Diagonal (18–Bull–7 / 12–Bull–15)'],
      ['mixed', 'Mixed'],
    ], default: 'vertical',
      brief: v => v === 'diagonal' ? tr('Diagonal') : v === 'mixed' ? tr('Mixed') : tr('Vertical'),
      help: v => v === 'diagonal'
        ? tr('Alternates 18–Bull–7 and 12–Bull–15 each round to practise diagonal switching.')
        : v === 'mixed'
        ? tr('Cycles vertical (20–Bull–3) and both diagonals round by round.')
        : tr('Throw 20, then Bull, then 3 on every visit to keep your line dead straight while changing height.') },
    { key: 'goes', label: 'Goes', min: 5, max: 30, default: 10,
      brief: v => tr('{n} goes', { n: v }),
      help: v => tr('{n} visits each. 2 points for the treble or inner bull, 1 point for the segment or outer bull.', { n: v }) },
  ],

  init(n) {
    return {
      points: Array(n).fill(0),
      hits: Array(n).fill(0),
      thrown: Array(n).fill(0),
      drift: Array.from({ length: n }, () => ({ dx: 0, dy: 0, absDx: 0, absDy: 0, n: 0 })),
    };
  },

  turnStart(s) {
    if (s.round > s.opts.goes) finish(s);
  },

  dart(s, d) {
    const p = s.current;
    const seq = sequenceFor(s.opts.pattern, s.round);
    const tgt = seq[Math.min(Math.max(0, s.turn.length - 1), seq.length - 1)];
    s.thrown[p]++;
    const pts = hitPoints(d, tgt);
    if (pts > 0) {
      s.hits[p]++;
      s.points[p] += pts;
    }
    if (tgt && d.x != null && d.y != null && Number.isFinite(d.x) && Number.isFinite(d.y)) {
      const pt = targetPoint(tgt);
      const dx = d.x - pt.x;
      const dy = d.y - pt.y;
      const st = s.drift[p];
      st.dx += dx;
      st.dy += dy;
      st.absDx += Math.abs(dx);
      st.absDy += Math.abs(dy);
      st.n++;
    }
    const lastTurn = s.round === s.opts.goes && p === s.players.length - 1;
    if (lastTurn && s.turn.length === 3) finish(s);
  },

  target(s) {
    if (s.winner != null || s.round > s.opts.goes) return null;
    const seq = sequenceFor(s.opts.pattern, s.round);
    return seq[Math.min(s.turn.length, seq.length - 1)];
  },

  aim(s) {
    const tgt = this.target(s);
    return tgt ? tgtSaid(tgt) : '';
  },

  // Spoken after a 1s pause at the end of each 3-dart visit (handled in screens/game.js).
  tipVoice(s) {
    if (s.winner != null || !s.lastVisit) return '';
    return coachingCue(s.drift[s.lastVisit.player])?.full ?? '';
  },

  summary(s, i) {
    const n = s.thrown[i];
    const drift = fmtDrift(s.drift[i]);
    const base = n ? `${s.hits[i]}/${n} ${tr('hits')}` : '';
    return {
      big: s.points[i],
      small: [base, drift].filter(Boolean).join(' · '),
    };
  },

  // Uses the full panel view on mobile (no phone() summary) so Go, Drift and the
  // coaching Tip stay visible on screen rather than tucked into the Options sheet.
  panel(s) {
    const seq = sequenceFor(s.opts.pattern, Math.min(s.round, s.opts.goes));
    const route = seq.map((tgt, idx) => {
      const active = s.winner == null && !s.turnOver && idx === s.turn.length;
      return active ? `<b>${tgtName(tgt)}</b>` : tgtName(tgt);
    }).join(' → ');
    const stat = s.drift[s.current];
    const drift = fmtDrift(stat) || tr('Tap the board or use a camera to measure line & weight drift');
    const cue = coachingCue(stat)?.full || tr('Throw at least 3 darts for a coaching tip.');
    return `<table class="cricket">
      <tr><td>${tr('Go')}</td><td>${Math.min(s.round, s.opts.goes)} / ${s.opts.goes} · ${route}</td></tr>
      <tr><td>${tr('Drift')}</td><td>${drift}</td></tr>
      <tr class="tip-row"><td>${tr('Tip')}</td><td>${cue}</td></tr>
    </table>`;
  },

  hint(s) {
    const tgt = this.target(s);
    if (!tgt) return '';
    return tr('Aim for {target} (2 pts treble/bull, 1 pt segment)', { target: tgtName(tgt) });
  },

  result(s) {
    const w = s.winner;
    const drift = fmtDrift(s.drift[w]);
    const cue = coachingCue(s.drift[w])?.full;
    const tail = [drift, cue].filter(Boolean).map(x => ` · ${x}`).join('');
    if (s.players.length > 1) {
      return tr('{name} wins with {pts} points ({hits}/{darts} hits).', {
        name: s.players[w], pts: s.points[w], hits: s.hits[w], darts: s.thrown[w],
      }) + tail;
    }
    return tr('You scored {pts} points ({hits} in {darts}).', {
      pts: s.points[0],
      hits: tp(s.hits[0], '{n} hit', '{n} hits'),
      darts: tr('{n} darts', { n: s.thrown[0] }),
    }) + tail;
  },

  tvCamera(s) { return tvCameraForTarget(this.target(s)); },
};
