// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw analyser's sums: the arm's angles, finding each throw in a run of body
// points, which darts make up a visit, and what can be measured of a throw. Pure: no
// page, no video. It is fed one set of points at a time, so the live camera and a
// video being replayed go through the same code.
//
// points: { rightWrist: {x, y, score}, ... } in the picture's pixels, y downwards
// (web/throw/pose.js). Times are in ms. Angles are as seen in the picture.

export const TUNING = {
  minScore: 0.4,        // a joint less sure than this is not used
  takebackFall: 10,     // degrees the elbow closes by before it counts as a take-back
  rest: 120, resting: 2,  // ms, and degrees: the elbow turning less than that in that time is at rest in the aim
  recent: 1500,         // ms the arm's most open angle is remembered for that
  forwardSpeed: 200,    // degrees a second the elbow opens at when the arm goes forward
  minOpen: 30,          // degrees it opens by, in all, for a throw
  minSpeed: 4,          // forearm lengths a second the wrist reaches, at its fastest
  slowed: 0.6,          // the arm is following through once the wrist is down to this share of that
  longestForward: 700,  // ms: slower than this is not a throw
  before: 1000, after: 700,  // ms kept of each throw, before and after the release
  apart: 500,           // ms between one release and the next, at least
  span: 40,             // ms a speed is measured over, at least: one picture to the next is mostly noise at 120 a second
  visit: 3,
  quiet: 8000,          // ms with no throw and the arm down: the visit is over
  gone: 1500,           // ms out of the picture: so it is
  lowest: -35,          // degrees below level the upper arm may point at the fastest: lower, the arm is being put down
  dropped: 25,          // and how far it may have come down since the take-back
  walked: 1,            // body lengths (shoulder to hip) the hips have moved: so it is
};
// The numbers shown. A joint less sure than showScore gets none. The points are steadied first and the angles worked
// out from those: `still` changes a second are let through while a joint rests, and `quick` more for each forearm
// length a second it moves at, so that a throw is not flattened. A gap longer than longestGap starts afresh. The wrist's
// angle hangs on a fingertip: only shown while that strays less than wristStray forearm lengths from its steadied place. No angle either from a
// limb shorter in the picture than `shortest` pixels or `foreshortened` of its length at the set-up, nor from a point
// that jumps `jump` forearms away and back.
export const SMOOTH = { showScore: 0.5, still: 2, quick: 2, longestGap: 100, wristStray: 0.03,
  shortest: 40, foreshortened: 0.7, jump: 0.5 };

// How square-on the camera is, 1 exactly and 0 from in front, from the upper arm: it points to the board, so what is
// level of it looks shorter the more the camera is turned, and what is upright of it does not. How long it really is
// comes from the forearm, which stands up as the player aims (UPPER times as long, near enough, on anybody). How wide
// the shoulders look says nothing: many players stand side-on to the board.
export const SQUARE = { good: 0.85, rough: 0.65 };
const UPPER = 1.15;
export function squareness(s, forearm = s.forearm) {
  const up = s.elbow.y - s.shoulder.y, real = (forearm * UPPER) ** 2 - up ** 2;
  return real > 0 ? Math.min(1, Math.abs(s.elbow.x - s.shoulder.x) / Math.sqrt(real)) : 1;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const middle = list => list.slice().sort((a, b) => a - b)[list.length >> 1];
// The angle at b, in degrees: 180 is a straight arm.
export function angleAt(a, b, c) {
  const d = Math.abs(Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x)) * 180 / Math.PI;
  return d > 180 ? 360 - d : d;
}

// ---------- the angles, for showing ----------
const sure = p => p && p.score >= SMOOTH.showScore;
const turnedBy = (p, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), k = Math.sin(a); return { x: p.x * c - p.y * k, y: p.x * k + p.y * c, score: p.score }; };
// In degrees, null where a joint isn't seen well:
//   elbow      shoulder-elbow-wrist: 180 is a straight arm
//   shoulder   hip-shoulder-elbow: 90 is the upper arm square to the body
//   wrist      elbow-wrist-fingertip: 180 is a straight wrist
//   upperArm   above (+) or below (-) level
//   forearm    from upright: + when the hand is further back than the elbow, towards the player
//   lean       the body from upright: + towards the board
// look, from the set-up where there was one: { way: 1 or -1, where the board is in the picture; tilt: how far the
// picture must be turned clockwise to be level; upper, forearm: the arm's lengths in pixels }.
export function angles(points, hand = 'right', { way = 0, tilt = 0, upper = 0, forearm = 0 } = {}) {
  const p = name => { const q = points?.[hand + name]; return sure(q) ? (tilt ? { ...turnedBy(q, tilt), unsteady: q.unsteady } : q) : null; };
  const shoulder = p('Shoulder'), elbow = p('Elbow'), wrist = p('Wrist'), hip = p('Hip'), index = p('Index');
  const limb = (a, b, usual = 0) => !!a && !!b && dist(a, b) >= Math.max(SMOOTH.shortest, usual * SMOOTH.foreshortened);
  const arm = limb(shoulder, elbow, upper), fore = limb(elbow, wrist, forearm), body = limb(hip, shoulder);
  const to = way || (shoulder && elbow ? Math.sign(elbow.x - shoulder.x) || 1 : 1);  // with no set-up: where the elbow points
  const upright = (low, high, dir) => Math.atan2((high.x - low.x) * dir, low.y - high.y) * 180 / Math.PI;
  return {
    elbow: arm && fore ? angleAt(shoulder, elbow, wrist) : null,
    shoulder: body && arm ? angleAt(hip, shoulder, elbow) : null,
    wrist: fore && index && !index.unsteady ? angleAt(elbow, wrist, index) : null,
    upperArm: arm ? levelOf(shoulder, elbow) : null,
    forearm: fore ? upright(elbow, wrist, -to) : null,
    lean: body ? upright(hip, shoulder, to) : null,
  };
}
const levelOf = (shoulder, elbow) => Math.atan2(shoulder.y - elbow.y, Math.abs(elbow.x - shoulder.x)) * 180 / Math.PI;
// How far the picture must be turned clockwise to be level, in degrees, from the phone's own sense of which way is up
// (x, y of a DeviceMotionEvent, and the screen's turn), or null. The camera on the screen's side sees it the other way round.
export function tiltOf(x, y, turn = 0, front = false) {
  if (x == null || y == null || Math.hypot(x, y) < 4) return null;  // lying flat: it can't tell
  const a = turn * Math.PI / 180, sx = x * Math.cos(a) - y * Math.sin(a), sy = x * Math.sin(a) + y * Math.cos(a);
  return Math.atan(sx / (sy || 1e-9)) * 180 / Math.PI * (front ? 1 : -1);
}
// From the side the model can take one arm for the other. Told which is which once, by where each was the moment before:
// push(points, t) answers the points with left and right put back.
export function createSides() {
  let was = null, at = 0;
  const ARM = ['Shoulder', 'Elbow', 'Wrist'], both = p => ARM.every(j => sure(p?.['left' + j]) && sure(p?.['right' + j]));
  const swap = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k.replace(/^(left|right)/, side => (side === 'left' ? 'right' : 'left')), v]));
  const far = (a, b) => ARM.reduce((n, j) => n + dist(a['left' + j], b['left' + j]) + dist(a['right' + j], b['right' + j]), 0);
  return { push(points, t) {
    if (!both(points)) return points;
    let out = points;
    if (was && t - at < 300 && t > at) {
      const other = swap(points), here = far(points, was);
      // Only when it is plain: far nearer the other way round, and the arms well apart
      if (far(other, was) < here * .3 && here > far(points, other) * .5) out = other;
    }
    was = out;
    at = t;
    return out;
  } };
}
// Steadies points as they come in (a "one euro" filter on each: Casiez, Roussel and Vogel, 2012).
// push(points, t) answers the same points, steadied; `unsteady` marks a fingertip that jumps about.
export function createSteady(hand = 'right') {
  const kept = new Map();
  let unit = null;
  return { push(points, t) {
    if (!points) return null;
    const e = points[hand + 'Elbow'], w = points[hand + 'Wrist'], out = {};
    if (sure(e) && sure(w)) unit = unit == null ? dist(e, w) : unit + (dist(e, w) - unit) * .05;
    for (const [name, p] of Object.entries(points)) {
      const was = kept.get(name), dt = was ? (t - was.t) / 1000 : 0;
      if (!sure(p) || !unit) { out[name] = p; continue; }
      if (!was || dt <= 0 || dt * 1000 > SMOOTH.longestGap * (was.slow ? 3 : 1)) { kept.set(name, { t, x: p.x, y: p.y, vx: 0, vy: 0, stray: 0, slow: dt * 1000 > SMOOTH.longestGap }); out[name] = p; continue; }
      const share = hz => 1 / (1 + 1 / (2 * Math.PI * hz * dt)), v = share(4), n = { t, slow: was.slow };
      n.vx = was.vx + v * ((p.x - was.x) / dt - was.vx);
      n.vy = was.vy + v * ((p.y - was.y) / dt - was.vy);
      const k = share(SMOOTH.still + SMOOTH.quick * Math.hypot(n.vx, n.vy) / unit);
      n.x = was.x + k * (p.x - was.x);
      n.y = was.y + k * (p.y - was.y);
      n.stray = was.stray + share(1) * (Math.hypot(p.x - n.x, p.y - n.y) / unit - was.stray);
      kept.set(name, n);
      out[name] = { x: n.x, y: n.y, score: p.score, ...(n.stray > SMOOTH.wristStray && name === hand + 'Index' ? { unsteady: true } : {}) };
    }
    return out;
  } };
}
// Without the points that jump away for one picture and come back: they count as not seen.
function calm(series, hand) {
  const long = series.map(({ points: p }) => (sure(p?.[hand + 'Elbow']) && sure(p?.[hand + 'Wrist']) ? dist(p[hand + 'Elbow'], p[hand + 'Wrist']) : null)).filter(Boolean);
  if (!long.length) return series;
  const far = middle(long) * SMOOTH.jump;
  return series.map((s, i) => {
    const a = series[i - 1]?.points, b = series[i + 1]?.points;
    if (!s.points || !a || !b) return s;
    const bad = Object.keys(s.points).filter(k => a[k] && b[k] && dist(s.points[k], a[k]) > far && dist(s.points[k], b[k]) > far && dist(a[k], b[k]) < far / 2);
    return bad.length ? { ...s, points: { ...s.points, ...Object.fromEntries(bad.map(k => [k, { ...s.points[k], score: 0 }])) } } : s;
  });
}
// A whole run of points, [{t, points}]: steadied from both ends and averaged, so that nothing comes out late.
export function smooth(given, hand = 'right') {
  const series = calm(given, hand);
  const there = createSteady(hand), back = createSteady(hand), last = series.at(-1)?.t ?? 0;
  const a = series.map(s => there.push(s.points, s.t));
  const b = series.slice().reverse().map(s => back.push(s.points, last - s.t)).reverse();
  return series.map(({ t, points }, i) => ({ t, points: points && Object.fromEntries(Object.entries(points).map(([name, p]) => {
    const [q, r] = [a[i][name], b[i][name]];
    return [name, { x: (q.x + r.x) / 2, y: (q.y + r.y) / 2, score: p.score, ...(q.unsteady && r.unsteady ? { unsteady: true } : {}) }];
  })) }));
}

// ---------- finding throws ----------
// One set of points as the throwing arm's own figures, or null when the arm can't be made out.
export function sampleOf(points, t, hand = 'right', minScore = TUNING.minScore) {
  const p = name => points?.[hand + name];
  const shoulder = p('Shoulder'), elbow = p('Elbow'), wrist = p('Wrist'), hip = p('Hip');
  if (![shoulder, elbow, wrist].every(q => q && q.score >= minScore)) return null;
  const torso = hip ? dist(shoulder, hip) : null;
  const ear = points[hand + 'Ear'], nose = points.nose;
  return {
    t, points, shoulder, elbow, wrist, hip: hip ?? null, index: p('Index') ?? null, torso,
    angle: angleAt(shoulder, elbow, wrist), forearm: dist(elbow, wrist), upper: dist(shoulder, elbow),
    score: Math.min(shoulder.score, elbow.score, wrist.score),
    facing: ear && nose && ear.score >= minScore && nose.score >= minScore ? Math.sign(nose.x - ear.x) : 0,
  };
}

// Finds throws. push(points, t) answers the throw that has just been completed, or null:
//   { hand, look, takeback, pull, release, end, samples }   (times in ms: the arm starts back, turns, lets go, comes to rest)
// look: what the set-up learned (angles, above), or null. Points are steadied first: shaky ones hide a throw.
export function createFinder({ hand = 'right', look = null, tuning = {} } = {}) {
  const T = { ...TUNING, ...tuning };
  let eye = createSteady(hand);
  let kept = [], phase = 'idle', at = null, lastRelease = -Infinity, forearm = null;
  const reset = () => { kept = []; phase = 'idle'; at = null; lastRelease = -Infinity; forearm = null; eye = createSteady(hand); };
  // The sample to measure a speed from: the newest one at least T.span older.
  const earlier = s => { for (let i = kept.length - 1; i >= 0; i--) if (s.t - kept[i].t >= T.span) return s.t - kept[i].t <= 250 ? kept[i] : null; return null; };
  function push(points, t) {
    if (kept.length && t < kept.at(-1).t) reset();  // another video, or the same one from its start
    const s = sampleOf(eye.push(points, t), t, hand, T.minScore);
    if (!s) return phase === 'follow' && t - at.release >= T.after ? finish() : null;
    s.points = points;  // as they came: a finished throw is steadied from both ends instead
    // The forearm's length hardly changes from the side: steadied, so that one bad point doesn't make a "speed"
    forearm = forearm == null ? s.forearm : forearm + (Math.max(s.forearm, forearm * .5) - forearm) * .1;
    const was = earlier(s), dt = was && (s.t - was.t) / 1000;
    s.opening = was ? (s.angle - was.angle) / dt : 0;
    s.speed = was && forearm ? dist(s.wrist, was.wrist) / forearm / dt : 0;
    s.speedAt = was ? (s.t + was.t) / 2 : s.t;  // it belongs to the middle of what it was measured over
    kept.push(s);
    while (kept[0].t < t - T.before - T.recent - T.longestForward - T.after) kept.shift();
    return step(s);
  }
  function step(s) {
    if (phase === 'idle') {
      if (s.t - lastRelease < T.apart) return null;
      let top = s;
      for (const k of kept) if (k.t >= s.t - T.recent && k.t > lastRelease + T.after && k.angle >= top.angle) top = k;
      if (top.angle - s.angle >= T.takebackFall && s.wrist.y < s.elbow.y) { phase = 'takeback'; at = { takeback: top.t, low: s }; }
      return null;
    }
    if (phase === 'takeback') {
      if (s.angle <= at.low.angle) at.low = s;
      const right = !s.facing || Math.sign(s.wrist.x - at.low.wrist.x) === s.facing;
      if (s.opening >= T.forwardSpeed && s !== at.low && right) { phase = 'forward'; at.pull = at.low.t; at.best = s; at.open = s.angle; return null; }
      if (s.wrist.y > s.elbow.y || s.t - at.low.t > 4000) phase = 'idle';  // the arm was put down, or is only being held up
      return null;
    }
    if (phase === 'forward') {
      if (s.speed > at.best.speed) at.best = s;
      at.open = Math.max(at.open, s.angle);
      const slow = s.t - at.pull > T.longestForward;
      if (slow || s.speed <= at.best.speed * T.slowed) {
        const level = levelOf(at.best.shoulder, at.best.elbow), down = level < T.lowest || levelOf(at.low.shoulder, at.low.elbow) - level > T.dropped;
        if (slow || down || at.open - at.low.angle < T.minOpen || at.best.speed < T.minSpeed) { phase = 'idle'; return null; }
        at.release = lastRelease = nearest(kept, at.best.speedAt).t;
        phase = 'follow';
      }
      return null;
    }
    return s.t - at.release >= T.after ? finish() : null;
  }
  function finish() {
    const { pull, release, low } = at, takeback = startOf(kept, low, at.takeback, T), samples = kept.filter(k => k.t >= Math.min(release - T.before, pull) && k.t <= release + T.after).map(k => ({ ...k }));
    const seen = { ...look, way: look?.way || Math.sign(low.elbow.x - low.shoulder.x) || 1 };
    phase = 'idle';
    at = null;
    show(samples, hand, seen);
    const exact = fastest(samples, release);
    return { hand, look: seen, takeback, pull, release: exact, end: restOf(samples, exact), samples };
  }
  return { push, reset, get phase() { return phase; }, get last() { return kept.at(-1) ?? null; },
    get going() { return phase === 'forward' || phase === 'follow' ? kept.filter(k => k.t >= at.takeback) : []; } };
}
// Each sample's points steadied from both ends (steady, and the arm's joints from them), and the angles of those (shown).
function show(samples, hand, look) {
  smooth(samples, hand).forEach(({ points }, i) => {
    Object.assign(samples[i], Object.fromEntries(['Shoulder', 'Elbow', 'Wrist', 'Hip', 'Index'].map(j => [j.toLowerCase(), points[hand + j] ?? null])),
      { steady: points, shown: angles(points, hand, look) });
  });
  return samples;
}
// The release again, now that what came after it is known too: the picture near it that the steadied wrist goes by
// fastest, from the one before to the one after. (As it happens, the speed is only known looking back, and comes early.)
function fastest(samples, release) {
  let best = 0, t = release;
  for (let i = 1; i < samples.length - 1; i++) {
    const [a, s, b] = [samples[i - 1], samples[i], samples[i + 1]];
    if (Math.abs(s.t - release) > 50 || !a.wrist || !b.wrist || b.t - a.t > 100) continue;
    const speed = dist(a.wrist, b.wrist) / (b.t - a.t);
    if (speed > best) { best = speed; t = s.t; }
  }
  return t;
}
// When the arm started back: the end of the last moment it rested in the aim before low, its furthest back. Without
// such a rest: top, when it was at its most open (which may still be the arm coming up, or the dart before).
function startOf(kept, low, top, T) {
  for (let i = kept.indexOf(low); i >= 0 && kept[i].t > top; i--) {
    if (kept[i].angle - low.angle < T.takebackFall) continue;
    const was = kept.slice(0, i).findLast(k => kept[i].t - k.t >= T.rest);
    if (was && Math.abs(was.angle - kept[i].angle) < T.resting) return kept[i].t;
  }
  return top;
}
export const nearest = (samples, t) => samples.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
// When the arm came to rest after the release: the wrist down to a tenth of its fastest.
function restOf(samples, release) {
  const top = Math.max(...samples.map(s => s.speed));
  return (samples.find(s => s.t > release && s.speed <= top * .1) ?? samples.at(-1)).t;
}

// The darts of a visit. push(points, t) answers what happened: 'throw', 'over' or null. The three stay to be
// looked at once the visit is over, until the next one's first throw takes their place.
export function createVisit({ hand = 'right', look = null, tuning = {} } = {}) {
  const T = { ...TUNING, ...tuning }, finder = createFinder({ hand, look, tuning });
  let throws = [], over = false, seen = null, stood = null, number = 1;
  const fresh = () => { throws = []; over = false; stood = null; };
  return {
    get throws() { return throws; }, get over() { return over; }, get going() { return finder.going; }, get number() { return number; },
    push(points, t) {
      const got = finder.push(points, t), s = finder.last;
      if (s?.t === t || seen == null || t < seen) seen = t;
      if (got) {
        if (over) { fresh(); number++; }
        throws = [...throws, got];
        stood = s?.hip ? { x: s.hip.x, torso: s.torso } : null;
        over = throws.length >= T.visit;
        return 'throw';
      }
      if (!throws.length || over || !['idle', 'takeback'].includes(finder.phase)) return null;
      const walked = stood && s?.t === t && s.hip && Math.abs(s.hip.x - stood.x) > stood.torso * T.walked;
      const quiet = t - throws.at(-1).release > T.quiet && !(s && s.wrist.y < s.elbow.y);
      if (walked || quiet || t - seen > T.gone) { over = true; return 'over'; }
      return null;
    },
    // "Not a dart": the last one is taken away, and the next takes its number.
    drop() { throws = throws.slice(0, -1); over = false; },
    fresh() { if (throws.length) number++; fresh(); },
    reset() { finder.reset(); fresh(); seen = null; number = 1; },
  };
}

// ---------- measuring a throw ----------
// Pictures a second.
export function rateOf(samples) {
  const gaps = samples.slice(1).map((s, i) => s.t - samples[i].t).filter(g => g > 0);
  return gaps.length ? 1000 / middle(gaps) : 0;
}
const worst = (...t) => (t.includes('none') ? 'none' : t.includes('rough') ? 'rough' : 'good');
const grade = (v, good, rough) => (v >= good ? 'good' : v >= rough ? 'rough' : 'none');
// What can be said of one throw. Each: { id, value, unit, trust }, trust 'good', 'rough' or 'none' ("can't tell from
// this video", value null). One camera sees a flat picture: from the side the angles are near the truth, and the more
// the player is turned the less they are; and a quick arm needs many pictures a second. base: the player's own set-up
// (createGuide, below), for where the feet and head are beside it. Shares ('pct') are of the body's length, shoulder to
// hip, and the elbow's of the forearm's.
export function measure(thrown, base = null) {
  const { samples, takeback, pull, release, end, hand, look } = thrown;
  const rate = rateOf(samples), at = t => nearest(samples, t), aim = at(takeback), low = at(pull), letGo = at(release), last = at(end);
  const swing = samples.filter(s => s.t >= pull && s.t <= release), later = samples.filter(s => s.t > release && s.t <= end && s.shown.elbow != null);
  const fore = middle(samples.map(s => s.forearm)), torso = middle(samples.map(s => s.torso).filter(Boolean)) || null, tall = high(samples.map(s => s.forearm));
  const square = grade(swing.length ? middle(swing.map(s => squareness(s, tall))) : 0, SQUARE.good, SQUARE.rough);
  const view = worst(grade(Math.min(low.score, letGo.score), .8, .5), square);
  const still = worst(view, grade(rate, 24, 10)), slower = worst(view, grade(rate, 50, 15)), quick = worst(view, grade(rate, 100, 24));
  const strays = (name, to, unit) => {
    const from = low.steady[name], p = samples.filter(s => s.t >= pull && s.t <= to).map(s => s.steady[name]).filter(sure);
    return sure(from) && p.length && unit ? Math.max(...p.map(q => dist(q, from))) / unit * 100 : null;
  };
  const beside = (p, was) => (base && torso && sure(p) && was != null && !cameraMoved(base, thrown) ? (p.x - was) * look.way / torso * 100 : null);
  const less = (a, b) => (a == null || b == null ? null : a - b);
  const rows = [
    ['drawn', low.shown.elbow, 'deg', still],
    ['release', letGo.shown.elbow, 'deg', quick],
    ['through', later.length ? Math.max(...later.map(s => s.shown.elbow)) : null, 'deg', still],
    ['upperArm', letGo.shown.upperArm, 'deg', slower],
    ['takebackTime', Math.max(0, pull - takeback), 'ms', slower],
    ['forwardTime', Math.max(0, release - pull), 'ms', quick],
    ['elbowDrift', strays(hand + 'Elbow', release, fore), 'pct', slower],
    ['lean', aim.shown.lean, 'deg', still],
    ['leanChange', less(last.shown.lean, aim.shown.lean), 'deg', still],
    ['headMove', strays('nose', end, torso), 'pct', slower],
    ['stance', stanceOf(aim.steady, hand), 'pct', worst(view, 'rough')],
    ...(base ? [['foot', beside(frontFoot(aim.steady, look.way), base.foot), 'pct', worst(view, 'rough')], ['head', beside(aim.steady.nose, base.head), 'pct', worst(view, 'rough')]] : []),
  ];
  return rows.map(([id, value, unit, trust]) => (value == null || trust === 'none' ? { id, unit, trust: 'none', value: null } : { id, unit, trust, value: Math.round(value) }));
}
const high = list => list.slice().sort((a, b) => a - b)[Math.floor(list.length * .9)];
// How far apart the feet look, in hundredths of the body's length; and the one nearer the board.
function stanceOf(points, hand) {
  const [a, b, s, h] = ['leftAnkle', 'rightAnkle', hand + 'Shoulder', hand + 'Hip'].map(n => points?.[n]);
  return [a, b, s, h].every(sure) ? Math.abs(a.x - b.x) / dist(s, h) * 100 : null;
}
function frontFoot(points, way) {
  const { leftAnkle: a, rightAnkle: b } = points ?? {};
  return sure(a) && sure(b) ? (a.x * way > b.x * way ? a : b) : null;
}

// The player's own usual figure for each measurement: the middle one of the throws they have saved.
// { release: { value, of } }, without those that no saved throw could tell.
export function usual(throws) {
  const all = throws.map(th => measure(th)), out = {};
  for (const [i, { id }] of (all[0] ?? []).entries()) {
    const v = all.map(a => a[i].value).filter(x => x != null);
    if (v.length) out[id] = { value: middle(v), of: v.length };
  }
  return out;
}
// The same by the dart's place in its visit: [{ drawn: { mean, off, of }, release, through }] for darts 1, 2 and 3; off:
// how far one of them usually is from the mean (the standard deviation). visits: [[throw, throw, throw]].
export function byDart(visits) {
  return [0, 1, 2].map(n => {
    const all = visits.map(v => v[n]).filter(Boolean).map(th => measure(th));
    return Object.fromEntries(['drawn', 'release', 'through'].map(id => {
      const v = all.map(a => a.find(m => m.id === id).value).filter(x => x != null), mean = v.reduce((a, b) => a + b, 0) / v.length;
      return [id, v.length ? { mean: Math.round(mean), off: Math.round(Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length)), of: v.length } : null];
    }));
  });
}

// A throw as it is kept: its moments and the points, to a tenth of a pixel; no picture. And back.
export function pack({ hand, look, takeback, pull, release, end, samples }) {
  const zero = samples[0].t, ms = t => Math.round((t - zero) * 10) / 10, r = (v, n) => Math.round(v * n) / n;
  return { hand, look, takeback: ms(takeback), pull: ms(pull), release: ms(release), end: ms(end),
    track: samples.map(s => ({ t: ms(s.t), points: Object.fromEntries(Object.entries(s.points).map(([k, p]) => [k, [r(p.x, 10), r(p.y, 10), r(p.score, 100)]])) })) };
}
export function unpack({ track, hand, look, ...moments }, from = 0) {
  const samples = track.map(({ t, points }) => sampleOf(Object.fromEntries(Object.entries(points).map(([k, [x, y, score]]) => [k, { x, y, score }])), t + from, hand, 0));
  return { hand, look, samples: show(samples, hand, look), ...Object.fromEntries(['takeback', 'pull', 'release', 'end'].map(k => [k, moments[k] + from])) };
}

// ---------- the guided set-up ----------
export const GUIDE = { edge: 0.01, tall: 0.45, ready: 700, still: 0.12, forget: 400, stand: 2000, aim: 3000, reach: 2000, square: 0.88, moved: 0.1, level: 5 };  // level: was 10, with the tilt taken out of the angles; not until its sign is proved on real phones (screens/throw.js)
const NEEDS = [['head', () => 'nose'], ['shoulder', h => h + 'Shoulder'], ['elbow', h => h + 'Elbow'], ['hand', h => h + 'Wrist'], ['hips', h => h + 'Hip'], ['feet', () => 'leftAnkle'], ['feet', () => 'rightAnkle']];
// What of the player isn't in the picture, [w, h] pixels big: names of NEEDS, and 'room' when the arm would leave it
// stretched out to the board.
export function framing(points, hand, [w, h]) {
  const inside = p => p.x > w * GUIDE.edge && p.x < w * (1 - GUIDE.edge) && p.y > h * GUIDE.edge && p.y < h * (1 - GUIDE.edge);
  const out = [...new Set(NEEDS.filter(([, name]) => { const p = points?.[name(hand)]; return !sure(p) || !inside(p); }).map(([id]) => id))];
  const s = out.length ? null : sampleOf(points, 0, hand);
  if (s) {
    const x = s.shoulder.x + (s.facing || (hand === 'right' ? 1 : -1)) * (s.upper + s.forearm);
    if (x < 0 || x > w) out.push('room');
  }
  return out;
}
// Takes the player through it, each step by itself once they hold still. push(points, t, size, tilt) answers
//   { step: 'frame' | 'stand' | 'aim' | 'reach' | 'done', missing, problem, held: 0 to 1, base }
// frame: all of them in the picture (missing), big enough (problem 'small'), the camera on the throwing arm's side
// ('side') and level ('level'); stand: that arm hanging, for its true lengths; aim: as before a throw; reach: the arm
// straight at the board, which looks shorter than it hung when the camera isn't square to the throw ('turned').
// base, once done: { hand, size, way, tilt, upper, forearm, torso, hip, foot, head } in pixels, and the player's own
// aim { elbow, shoulder, upperArm, lean, stance }, and noise: how many degrees the elbow's figure wanders by itself.
export function createGuide(hand = 'right') {
  const steady = createSteady(hand), got = {};
  let step = 'frame', since = null, seen = null, kept = [], done = null;
  const LONG = { stand: GUIDE.stand, aim: GUIDE.aim, reach: GUIDE.reach }, NEXT = { stand: 'aim', aim: 'reach', reach: 'done' };
  return { push(raw, t, size, tilt = null) {
    if (done) return done;
    const say = more => ({ step, missing: [], problem: null, held: kept.length ? Math.min(1, (t - kept[0].t) / LONG[step]) : 0, base: null, ...more });
    const wrong = more => { kept = []; if (step === 'frame') since = null; return say(more); };
    const points = steady.push(raw, t), missing = framing(points, hand, size);
    if (missing.length) {
      if (step !== 'frame' && seen != null && t - seen < GUIDE.forget) return say();  // a blink of the model's
      if (step !== 'reach' || !missing.every(m => m === 'room')) step = 'frame';
      return wrong({ missing });
    }
    seen = t;
    const s = sampleOf(points, t, hand);
    if (step === 'frame') {
      if (Math.max(points.leftAnkle.y, points.rightAnkle.y) - points.nose.y < size[1] * GUIDE.tall) return wrong({ problem: 'small' });
      if (s.facing && s.facing !== (hand === 'right' ? 1 : -1)) return wrong({ problem: 'side' });
      if (tilt != null && Math.abs(tilt) > GUIDE.level) return wrong({ problem: 'level' });
      since ??= t;
      if (t - since < GUIDE.ready) return say();
      step = 'stand';
    }
    const level = levelOf(s.shoulder, s.elbow);
    const posed = step === 'stand' ? level < -50 && s.wrist.y > s.elbow.y && s.angle > 140
      : step === 'aim' ? level > -40 && s.wrist.y < s.elbow.y && s.angle < 140 : s.angle > 150 && Math.abs(level) < 35;
    if (!posed) return wrong();
    if (kept.length && dist(s.wrist, kept[0].wrist) > s.forearm * GUIDE.still) kept = [];  // moved: from the start again
    kept.push(s);
    const hold = say();
    if (hold.held < 1) return hold;
    got[step] = kept;
    if (step === 'reach' && middle(kept.map(k => dist(k.shoulder, k.wrist))) < middle(got.stand.map(k => k.upper + k.forearm)) * GUIDE.square) return { ...hold, held: 0, problem: 'turned' };
    kept = [];
    step = NEXT[step];
    if (step === 'done') done = { ...say(), step, held: 1, base: learned(got, size, tilt) };
    return done ?? say();
  } };
  function learned({ stand, aim, reach }, size, tilt) {
    const mid = (list, f) => { const v = list.map(f).filter(x => x != null); return v.length ? middle(v) : null; }, whole = v => (v == null ? null : Math.round(v));
    const way = Math.sign(mid(reach, k => k.wrist.x - k.shoulder.x)) || 1, upper = mid(stand, k => k.upper), forearm = mid(stand, k => k.forearm);
    const seen = aim.map(k => angles(k.points, hand, { way, tilt: tilt ?? 0 })), angle = id => whole(mid(seen, a => a[id]));
    const elbow = seen.map(a => a.elbow).filter(x => x != null), mean = elbow.reduce((a, b) => a + b, 0) / elbow.length;
    return { hand, size: [...size], way, tilt: tilt == null ? null : Math.round(tilt * 10) / 10, upper: whole(upper), forearm: whole(forearm), torso: whole(mid(stand, k => k.torso)),
      hip: whole(mid(aim, k => k.hip.x)), foot: whole(mid(aim, k => frontFoot(k.points, way)?.x)), head: whole(mid(aim, k => k.points.nose.x)),
      elbow: angle('elbow'), shoulder: angle('shoulder'), upperArm: angle('upperArm'), lean: angle('lean'), stance: whole(mid(aim, k => stanceOf(k.points, hand))),
      noise: Math.max(1, Math.ceil(2 * Math.sqrt(elbow.reduce((a, b) => a + (b - mean) ** 2, 0) / elbow.length))) };
  }
}
export const lookOf = base => (base ? { way: base.way, tilt: base.tilt ?? 0, upper: base.upper, forearm: base.forearm } : null);
// Whether the camera seems to have been moved since the set-up: the player looks bigger or smaller, stands somewhere
// else in the picture altogether, or the picture is another shape (size, where it is known).
export function cameraMoved(base, thrown, size = base.size) {
  if (base.size[0] !== size[0] || base.size[1] !== size[1]) return true;
  const torso = middle(thrown.samples.map(s => s.torso).filter(Boolean)), foot = frontFoot(nearest(thrown.samples, thrown.takeback).steady, base.way);
  return (!!torso && Math.abs(torso / base.torso - 1) > GUIDE.moved) || (!!foot && base.foot != null && Math.abs(foot.x - base.foot) > base.torso);
}

// How far apart the visit's throws were on one measurement (biggest less smallest), or null.
export function spread(values) {
  const v = values.filter(x => x != null);
  return v.length > 1 ? Math.max(...v) - Math.min(...v) : null;
}

// Whether the arm is being held still, for a camera too slow to follow a throw: the angle of an arm at rest is as good
// there as anywhere. push(points, t) -> true once the elbow has stayed within `still` degrees for `ms`, seen at least three times.
export function createHeld(hand = 'right', { still = 6, ms = 500, gap = 500 } = {}) {
  let kept = [];
  return { push(points, t) {
    const [a, b, c] = ['Shoulder', 'Elbow', 'Wrist'].map(j => points?.[hand + j]);
    if (![a, b, c].every(p => p && p.score >= SMOOTH.showScore)) { kept = []; return false; }
    if (kept.length && t - kept.at(-1).t > gap) kept = [];
    kept.push({ t, v: angleAt(a, b, c) });
    while (kept.length > 3 && t - kept[1].t >= ms) kept.shift();
    const all = kept.map(k => k.v);
    return kept.length >= 3 && t - kept[0].t >= ms && Math.max(...all) - Math.min(...all) <= still;
  } };
}

// An angle over a throw, for the graph: [{t, v}], t in ms from the release, v null where it isn't seen well.
export const curveOf = (thrown, id = 'elbow') => thrown.samples.map(s => ({ t: s.t - thrown.release, v: s.shown[id] }));

// A joint's path in a throw, from its take-back on: [{x, y, t}] in the picture's pixels, or, for laying throws
// over each other whatever the player did between them, in forearm lengths from where the shoulder was at the release.
export function pathOf(thrown, joint = 'wrist', { from = thrown.takeback, to = thrown.end, relative = false } = {}) {
  const rows = thrown.samples.filter(s => s.t >= from && s.t <= to && s[joint]);
  if (!relative) return rows.map(s => ({ x: s[joint].x, y: s[joint].y, t: s.t }));
  const zero = nearest(thrown.samples, thrown.release).shoulder, unit = middle(thrown.samples.map(s => s.forearm)) || 1;
  return rows.map(s => ({ x: (s[joint].x - zero.x) / unit, y: (s[joint].y - zero.y) / unit, t: s.t - thrown.release }));
}

// The points between two moments they were found at (series: [{t, points}] in order), for a picture in between.
export function pointsAt(series, t, longest = 200) {
  let lo = 0, hi = series.length - 1;
  if (hi < 0) return null;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (series[m].t <= t) lo = m; else hi = m - 1; }
  const a = series[lo], b = series[lo + 1];
  if (!b || a.t >= t) return Math.abs(a.t - t) <= longest ? a.points : null;
  if (b.t - a.t > longest || !a.points || !b.points) return (t - a.t < b.t - t ? a : b).points;
  const k = (t - a.t) / (b.t - a.t), out = {};
  for (const [name, p] of Object.entries(a.points)) {
    const q = b.points[name];
    if (q) out[name] = { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, score: Math.min(p.score, q.score) };
  }
  return out;
}
