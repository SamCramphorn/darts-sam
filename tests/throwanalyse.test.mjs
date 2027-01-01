// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/throwanalyse.test.mjs
// The throw analyser's sums (web/throw/analyse.js) on made-up arms whose angles are known.
import test from 'node:test';
import assert from 'node:assert/strict';
import { angleAt, angles, byDart, cameraMoved, createGuide, createHeld, createSides, createSteady, createVisit, curveOf, framing, measure, pack, pathOf, pointsAt, rateOf, smooth, spread, tiltOf, unpack, usual } from '../web/throw/analyse.js';
import { follow } from '../web/throw/camera.js';

// A made-up arm: [ms, upper arm, forearm, how it gets there] in degrees up from the board's direction. One throw takes
// 2.2 s; the arm gathers speed from 800 ms until it lets go at 1000 and then slows, as an arm does. The elbow is
// 80 degrees at rest, 52 drawn back, 121 at the release and 174 at the end.
const faster = k => k * k, slower = k => 1 - (1 - k) ** 2;
const KEYS = [[0, 12, 112], [400, 12, 112], [800, 20, 148], [1000, 26, 85, faster], [1160, 30, 36, slower], [1500, 30, 36], [2100, 12, 112], [2200, 12, 112]];
const LONG = KEYS.at(-1)[0], RAD = Math.PI / 180;
const arm = (t, keys = KEYS) => {
  const i = Math.max(1, keys.findIndex(k => k[0] >= t)), a = keys[i - 1], b = keys[i], k = (b[3] ?? (x => x))((t - a[0]) / (b[0] - a[0]));
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
};
let seed = 1;
const noise = px => { seed = seed * 16807 % 2147483647; return (seed / 2147483647 - .5) * 2 * px; };
function body(u, f, { left = false, px = 0, x = 0, flat = 1, shoulders = .15, score = .95, hand = 'right' } = {}) {
  const way = left ? -1 : 1, at = (X, Y) => ({ x: 300 + x + way * X * flat + noise(px), y: 300 - Y + noise(px), score });
  const e = [80 * Math.cos(u * RAD), 80 * Math.sin(u * RAD)], w = [e[0] + 70 * Math.cos(f * RAD), e[1] + 70 * Math.sin(f * RAD)];
  const other = hand === 'right' ? 'left' : 'right';
  return { [hand + 'Shoulder']: at(0, 0), [hand + 'Elbow']: at(...e), [hand + 'Wrist']: at(...w), [hand + 'Hip']: at(0, -130),
    [hand + 'Index']: at(w[0] + 20 * Math.cos(f * RAD), w[1] + 20 * Math.sin(f * RAD)),
    [other + 'Shoulder']: at(-130 * shoulders, 0), [other + 'Elbow']: at(-150 * shoulders - 20, -75), [other + 'Wrist']: at(-150 * shoulders, -140), leftAnkle: at(-40, -310), rightAnkle: at(25, -310), nose: at(30, 60), [hand + 'Ear']: at(5, 62) };
}
// Throws one after another at `fps` pictures a second.
function play(visit, { fps = 60, throws = 1, from = 0, keys = KEYS, ...look } = {}) {
  for (let i = 0; i * 1000 / fps < throws * LONG; i++) visit.push(body(...arm(i * 1000 / fps % LONG, keys), look), from + i * 1000 / fps);
}
const near = (got, want, by, name) => assert.ok(Math.abs(got - want) <= by, `${name}: ${got}, not ${want}`);

test('the angle at a joint', () => {
  assert.equal(Math.round(angleAt({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 })), 180);
  assert.equal(Math.round(angleAt({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: -1 })), 90);
  assert.equal(Math.round(angleAt({ x: -1, y: .1 }, { x: 0, y: 0 }, { x: -1, y: -.1 })), 11);  // either side of the turn-over
});

for (const [what, look] of [['60 a second', {}], ['a phone\'s live view, 12 a second', { fps: 12 }], ['240 a second', { fps: 240 }],
  ['shaky points', { px: 2 }], ['thrown to the left', { left: true }], ['the left hand', { hand: 'left' }]]) {
  test(`three throws are found, numbered and measured: ${what}`, () => {
    const visit = createVisit({ hand: look.hand });
    play(visit, { throws: 3, ...look });
    assert.equal(visit.throws.length, 3);
    assert.ok(visit.over, 'three darts end the visit');
    visit.throws.forEach((th, i) => {
      const slack = 45 + 1000 / (look.fps ?? 60);
      near(th.pull, i * LONG + 800, slack, 'the turn');
      near(th.release, i * LONG + 1000, 60 + slack, 'the release');
      assert.ok(th.takeback < th.pull && th.pull < th.release && th.release < th.end);
      const m = Object.fromEntries(measure(th).map(r => [r.id, r]));
      near(m.drawn.value, 52, look.fps === 12 ? 14 : 7, 'drawn back');
      near(m.through.value, 174, 7, 'follow-through');
      assert.equal(m.release.trust, look.fps === 12 ? 'none' : look.fps === 240 ? 'good' : 'rough', 'too few pictures a second say less');
      if (look.fps !== 12) assert.equal(m.release.value, Math.round(curveOf(th).find(c => c.t === 0).v), 'the graph and the number agree');
    });
  });
}

test('what is not a throw is not counted', () => {
  const count = (keys, look) => { const v = createVisit(); play(v, { throws: 3, keys, ...look }); return v.throws.length; };
  assert.equal(count([[0, 12, 112], [LONG, 12, 112]], { px: 3 }), 0, 'aiming');
  assert.equal(count([[0, 12, 112], [700, 20, 148], [1900, 30, 36], [LONG, 12, 112]]), 0, 'an arm stretched out slowly');
  assert.equal(count([[0, 12, 112], [500, 20, 140], [900, 14, 110], [1400, 20, 140], [LONG, 12, 112]]), 0, 'feathering');
  const nobody = createVisit();
  for (let t = 0; t < 5000; t += 16) assert.equal(nobody.push(null, t), null);
});

test('a new visit starts by itself, after three darts', () => {
  const visit = createVisit();
  play(visit, { throws: 3 });
  const first = visit.throws;
  play(visit, { throws: 1, from: 3 * LONG });
  assert.equal(visit.throws.length, 1);
  assert.ok(!first.includes(visit.throws[0]));
  assert.deepEqual([visit.number, visit.over], [2, false]);
});

test('a visit ends early when the player walks off, leaves the picture or stops', () => {
  const after = (fn, ms) => {
    const visit = createVisit();
    play(visit, { throws: 1 });
    assert.deepEqual([visit.throws.length, visit.over], [1, false]);
    let said = null;
    for (let t = LONG; t < LONG + ms && !said; t += 16) said = visit.push(fn(t - LONG), t);
    return [said, visit.throws.length];
  };
  assert.deepEqual(after(t => body(-80, -80, { x: t / 5 }), 1500), ['over', 1], 'the darts stay to be looked at');
  assert.deepEqual(after(() => null, 2500), ['over', 1]);
  assert.deepEqual(after(() => body(-80, -80), 9000), ['over', 1]);
  assert.deepEqual(after(() => body(-80, -80), 4000), [null, 1]);
  assert.deepEqual(after(() => body(12, 112), 12000), [null, 1], 'still aiming');
});

test('"Not a dart" takes the last one away, and the next has its number', () => {
  const visit = createVisit();
  play(visit, { throws: 3 });
  visit.drop();
  assert.deepEqual([visit.throws.length, visit.over], [2, false]);
  play(visit, { throws: 1, from: 3 * LONG });
  assert.deepEqual([visit.throws.length, visit.over, visit.number], [3, true, 1]);
  visit.fresh();
  assert.deepEqual([visit.throws.length, visit.number], [0, 2]);
});

test('a player standing side-on to the board, shoulders wide to the camera, is measured like any other', () => {
  const visit = createVisit();
  play(visit, { shoulders: .9 });
  assert.equal(measure(visit.throws[0])[0].trust, 'good');
});

test('a camera that isn\'t square to the throw, or hardly sees the player, measures nothing', () => {
  for (const look of [{ flat: .6 }, { score: .45 }]) {
    const visit = createVisit();
    play(visit, look);
    assert.equal(visit.throws.length, 1);
    assert.ok(measure(visit.throws[0]).every(m => m.trust === 'none' && m.value === null));
  }
});

// ---------- the numbers at the joints ----------
const run = (look = {}, ms = LONG, fps = 60) => Array.from({ length: Math.floor(ms * fps / 1000) }, (_, i) => { const t = i * 1000 / fps; return { t, points: body(...arm(t), look) }; });
const true_ = t => { const [u, f] = arm(t); return 180 - Math.abs(f - u); };

const anglesOf = series => smooth(series).map(s => angles(s.points));
const liveAngles = series => { const live = createSteady(); return series.map(s => angles(live.push(s.points, s.t))); };

test('angles: each of them on an arm that is known', () => {
  const up = angles(body(20, 148)), left = angles(body(20, 148, { left: true }));
  for (const [id, want] of Object.entries({ elbow: 52, shoulder: 110, wrist: 180, upperArm: 20, forearm: 58, lean: 0 })) {
    near(up[id], want, .01, id);
    near(left[id], want, .01, `${id}, thrown to the left`);
  }
  near(angles(body(-10, 60)).upperArm, -10, .01, 'below level');
  near(angles(body(-10, 60)).forearm, -30, .01, 'leaning to the board');
});

test('angles: a still arm\'s number holds still, and a throw is not flattened or late', () => {
  const shaky = Array.from({ length: 120 }, (_, i) => ({ t: i * 1000 / 60, points: body(12, 112, { px: 2 }) }));
  const range = v => Math.max(...v) - Math.min(...v);
  assert.ok(range(anglesOf(shaky).slice(20, 100).map(a => a.elbow)) < range(shaky.map(s => angles(s.points).elbow)) / 2);
  const series = run({ px: 1 }), live = liveAngles(series);
  anglesOf(series).forEach((a, i) => near(a.elbow, true_(series[i].t), 8, `at ${Math.round(series[i].t)} ms`));
  live.forEach((a, i) => near(a.elbow, true_(series[i].t), 16, `live, at ${Math.round(series[i].t)} ms`));
  assert.ok(Math.max(...live.map(a => a.elbow)) > 168 && Math.min(...live.map(a => a.elbow)) < 58);
});

test('angles: no number for a joint that isn\'t seen well', () => {
  const points = body(12, 112);
  points.rightHip.score = .3;
  let a = angles(points);
  assert.deepEqual([a.shoulder, a.lean], [null, null]);
  near(a.elbow, 80, 1, 'the elbow needs no hip');
  points.rightWrist.score = .49;
  a = angles(points);
  assert.deepEqual([a.elbow, a.wrist, a.forearm], [null, null, null]);
  assert.ok(Object.values(angles(null)).every(v => v === null));
  assert.equal(anglesOf([{ t: 0, points: body(12, 112) }, { t: 16, points: null }, { t: 32, points: body(12, 112) }])[1].elbow, null, 'a gap stays a gap');
});

test('angles: the wrist only while its fingertip is steady', () => {
  const last = px => liveAngles(Array.from({ length: 90 }, (_, i) => {
    const points = body(12, 112);
    points.rightIndex.x += noise(px);
    points.rightIndex.y += noise(px);
    return { t: i * 1000 / 60, points };
  })).at(-1).wrist;
  near(last(.5), 180, 6, 'steady');
  assert.equal(last(15), null);
});

test('paths laid over each other start from the shoulder', () => {
  const visit = createVisit();
  play(visit, { throws: 1 });
  play(visit, { throws: 1, from: LONG, x: 40 });  // the player shifted his feet
  const mid = (th, o) => { const p = pathOf(th, 'wrist', o); return p.reduce((a, b) => (Math.abs(b.t - (o ? 0 : th.release)) < Math.abs(a.t - (o ? 0 : th.release)) ? b : a)).x; };
  const [a, b] = visit.throws;
  near(mid(a, { relative: true }), mid(b, { relative: true }), .15, 'from the shoulder');
  assert.ok(mid(b) - mid(a) > 25);
  assert.equal(spread([50, null, 58, 52]), 8);
  assert.equal(spread([50, null]), null);
});

test('points between two pictures', () => {
  const p = x => ({ points: { nose: { x, y: 0, score: 1 } } }), series = [{ t: 0, ...p(0) }, { t: 100, ...p(10) }, { t: 900, ...p(50) }];
  assert.equal(pointsAt(series, 50).nose.x, 5);
  assert.equal(pointsAt(series, 200).nose.x, 10, 'too far apart to guess between');
  assert.equal(pointsAt(series, 900).nose.x, 50);
  assert.equal(pointsAt([], 5), null);
  assert.equal(Math.round(rateOf([0, 10, 20, 500].map(t => ({ t })))), 100);
});

test('shaky points at 30 and 60 a second: three of three in nearly every run, and an arm put down is no throw', () => {
  const lowered = [[0, 12, 112], [900, 12, 112], [1250, -80, -78], [LONG, -80, -78]], drink = [[0, -80, -60], [700, -20, 120], [1500, -20, 120], [2100, -80, -60], [LONG, -80, -60]];
  for (const fps of [30, 60]) {
    let three = 0, wrong = 0;
    for (let i = 0; i < 40; i++) {
      seed = 100 + i * 7919;
      const v = createVisit(), w = createVisit();
      play(v, { fps, throws: 3, px: 2.8 });  // up to 4% of the forearm
      play(w, { fps, throws: 2, px: 2.1, keys: i % 2 ? lowered : drink });
      three += v.throws.length === 3;
      wrong += w.throws.length;
    }
    assert.ok(three >= 37, `${three} of 40 at ${fps}`);
    assert.equal(wrong, 0);
  }
});

test('angles: the phone\'s tilt is taken out, a foreshortened limb gives none, and a point that jumps is left out', () => {
  const turn = (points, deg) => Object.fromEntries(Object.entries(points).map(([k, p]) => { const a = deg * RAD; return [k, { ...p, x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) }]; }));
  const crooked = turn(body(20, 148), -7), right = angles(crooked, 'right', { way: 1, tilt: 7 });
  near(angles(crooked).lean, -7, .1, 'as seen'); near(right.lean, 0, .1, 'levelled'); near(right.upperArm, 20, .1, 'levelled');
  near(right.elbow, 52, .1, 'the elbow needs no levelling');
  assert.equal(angles(body(20, 148), 'right', { upper: 130 }).elbow, null);
  near(angles(body(-85, -80), 'right', { way: 1 }).lean, 0, .1, 'an arm hanging down');
  near(tiltOf(0, 9.8), 0, .01, 'upright'); near(tiltOf(9.8, 0, 90), 0, .01, 'on its side'); near(tiltOf(0, -9.8), 0, .01, 'an iPhone\'s signs');
  near(tiltOf(-9.8 * Math.sin(5 * RAD), 9.8 * Math.cos(5 * RAD)), 5, .01, 'turned clockwise'); near(tiltOf(-9.8 * Math.sin(5 * RAD), 9.8 * Math.cos(5 * RAD), 0, true), -5, .01, 'and from the other side');
  assert.equal(tiltOf(0, 1), null, 'lying flat');
  const series = run({}, 500);
  series[10].points.rightWrist.x += 60;
  const a = smooth(series).map(s => angles(s.points).elbow);
  assert.equal(a[10], null);
  near(a[11], 80, 6, 'and the next is as it was');
});

test('left and right taken for each other for a while are put back', () => {
  const sides = createSides(), swapped = p => Object.fromEntries(Object.entries(p).map(([k, v]) => [k.replace(/^(left|right)/, s => (s === 'left' ? 'right' : 'left')), v]));
  for (let t = 0; t < 2000; t += 33) {
    const p = body(...arm(t)), out = sides.push(t > 500 && t < 1500 ? swapped(p) : p, t);
    near(out.rightWrist.x, p.rightWrist.x, .001, `at ${t}`);
  }
});

// ---------- the set-up, and what is kept ----------
const SIZE = [600, 700], HANG = [-88, -86], AIM = [12, 100], REACH = [2, 4];
const guide = (fn, { ms = 12000, hand = 'right', fps = 15, tilt = null } = {}) => {
  const g = createGuide(hand), steps = [];
  let last;
  for (let t = 0; t < ms; t += 1000 / fps) { last = g.push(fn(t), t, SIZE, tilt); if (steps.at(-1) !== last.step) steps.push(last.step); }
  return [steps, last];
};
const through = (look = {}, reach = {}) => t => (t < 4000 ? body(...HANG, look) : t < 8000 ? body(...AIM, look) : body(...REACH, { ...look, ...reach }));

for (const side of ['right', 'left']) test(`set-up: stand, aim, reach, and the player's own arm is known (${side})`, () => {
  const [steps, last] = guide(through({ px: 1, hand: side, left: side === 'left' }), { hand: side, tilt: 2 });
  assert.deepEqual(steps, ['frame', 'stand', 'aim', 'reach', 'done']);
  const b = last.base;
  near(b.upper, 80, 3, 'upper arm'); near(b.forearm, 70, 3, 'forearm'); near(b.torso, 130, 3, 'body');
  near(b.elbow, 92, 3, 'elbow'); near(b.lean, side === 'left' ? -2 : 2, 2, 'lean, levelled'); near(b.stance, 50, 3, 'stance');
  assert.equal(b.way, side === 'left' ? -1 : 1);
  assert.ok(b.noise >= 1 && b.noise <= 4, `good to about ${b.noise}`);
});

test('set-up: what is wrong is said', () => {
  assert.deepEqual(framing(null, 'right', SIZE), ['head', 'shoulder', 'elbow', 'hand', 'hips', 'feet']);
  const cut = body(12, 100);
  cut.nose.y = 5;
  assert.deepEqual(framing(cut, 'right', SIZE), ['head']);
  assert.deepEqual(framing(body(12, 100, { x: 180 }), 'right', SIZE), ['room'], 'none for the follow-through');
  assert.equal(guide(() => body(...HANG, { left: true }))[1].problem, 'side', 'the camera is on the other side');
  assert.equal(guide(() => body(...HANG), { tilt: 14 })[1].problem, 'level');
  assert.equal(createGuide().push(body(...HANG), 0, [600, 1400]).problem, 'small');
  const [steps, last] = guide(through({}, { flat: .8 }));
  assert.deepEqual([steps.at(-1), last.problem], ['reach', 'turned'], 'the arm looks shorter reaching than hanging');
  assert.equal(guide(t => (t < 4000 ? body(...HANG) : body(12, 100 + 25 * Math.sin(t / 150))))[1].step, 'aim', 'never still');
});

test('a camera that has been moved since the set-up is noticed', () => {
  const visit = createVisit(), { base } = guide(through())[1];
  play(visit, {});
  const [th] = visit.throws, m = Object.fromEntries(measure(th, base).map(r => [r.id, r.value]));
  assert.equal(cameraMoved(base, th, SIZE), false);
  assert.deepEqual([m.foot, m.head], [0, 0], 'standing where the set-up was');
  assert.equal(cameraMoved(base, th, [700, 600]), true);
  assert.equal(cameraMoved({ ...base, torso: 100 }, th, SIZE), true);
  const on = createVisit();
  play(on, { x: 26 });
  near(measure(on.throws[0], base).find(r => r.id === 'foot').value, 20, 1, 'a fifth of a body length nearer the board');
});

test('a kept throw comes back the same, and has no picture in it', () => {
  const visit = createVisit({ look: { way: 1, tilt: 1, upper: 80, forearm: 70 } });
  play(visit, { throws: 2, px: 1 });
  const kept = JSON.parse(JSON.stringify(visit.throws.map(pack))), back = kept.map(k => unpack(k, 500));
  back.forEach((th, i) => measure(th).forEach((m, j) => { const was = measure(visit.throws[i])[j]; assert.equal(m.trust, was.trust, m.id); near(m.value, was.value, 1, m.id); }));
  assert.deepEqual(Object.keys(kept[0]).sort(), ['end', 'hand', 'look', 'pull', 'release', 'takeback', 'track']);
  assert.ok(JSON.stringify(kept[0]).length < 60000);
});

test('stance, lean and head are measured, against the player\'s own usual', () => {
  const visit = createVisit();
  play(visit, { throws: 3 });
  const m = Object.fromEntries(measure(visit.throws[0]).map(r => [r.id, r]));
  near(m.lean.value, 0, 2, 'lean'); near(m.leanChange.value, 0, 2, 'its change'); near(m.stance.value, 50, 2, 'stance'); near(m.headMove.value, 0, 2, 'head');
  const own = usual(visit.throws);
  assert.equal(own.release.of, 3);
  near(own.release.value, m.release.value, 4, 'the middle one');
  assert.deepEqual(usual([]), {});
  const [one, , three] = byDart([visit.throws, visit.throws.slice(0, 1)]);
  assert.deepEqual([one.drawn.of, three.drawn.of, one.drawn.off], [2, 1, 0]);
});

test('at a few pictures a second, only an arm held still has an angle', () => {
  for (const fps of [4, 7]) {
    const held = createHeld(), said = [];
    for (let t = 0; t < 3000; t += 1000 / fps) said.push(held.push(body(12, 112, { px: 1 }), t));
    assert.ok(said.slice(4).every(Boolean), `${fps} a second, in the aim`);
    let wrong = 0;
    const thrown = createHeld();
    for (let t = 0; t < 3 * LONG; t += 1000 / fps) { const at = t % LONG; if (thrown.push(body(...arm(at)), t) && at > 500 && at < 1160) wrong++; }
    assert.equal(wrong, 0, `${fps} a second, never while it throws`);
  }
  const gone = createHeld();
  for (let t = 0; t < 1000; t += 200) gone.push(body(12, 112), t);
  assert.equal(gone.push(null, 1000), false);
  assert.equal(gone.push(body(12, 112), 1200), false, 'and it starts afresh after it was out of sight');
});

test('the camera is followed with the newest picture, as soon as the one before is done', async () => {
  let call = null, at = 0;
  const video = { videoWidth: 640, requestVideoFrameCallback: f => { call = f; } }, asked = [], got = [];
  let done = null;
  const stop = follow(video, { detect: (_, t) => { asked.push(t); return new Promise(r => { done = () => r({ points: {} }); }); } }, (_, t) => got.push(t), { now: () => at });
  const comes = t => { at = t; call(t, { presentationTime: performance.now() + 1 }); }, settle = () => new Promise(r => setTimeout(r));
  comes(0); comes(33); comes(66);
  assert.deepEqual(asked, [0], 'one at a time');
  done(); await settle();
  assert.deepEqual([asked, got], [[0, 66], [0]], 'the newest of those that came meanwhile, and at once');
  done(); await settle();
  assert.deepEqual(asked, [0, 66], 'none came since: the next one is waited for');
  call(0, { presentationTime: 0 });
  assert.deepEqual(asked, [0, 66], 'the picture already looked at is not looked at again');
  comes(99);
  stop(); done(); await settle();
  assert.deepEqual([asked, got], [[0, 66, 99], [0, 66]], 'and nothing once it is stopped');
});
