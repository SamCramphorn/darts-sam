// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw analyser's screen (flag throwAnalyser): a video of the player's throw, or the
// camera live, with the body drawn on it, each dart's path in its own colour, the arm's
// angles in degrees and a slow replay. All of it on this device: no picture and no number
// leaves it. Loaded by app.js the first time it is opened; it sees to its own taps.
import { $app, cameraCount, esc, pageFoot, pageHead, players, refreshStatus, setScreen, setup, store } from '../app.js';
import { fmtDateTime, t, tp } from '../i18n.js';
import { angles, byDart, cameraMoved, createGuide, createHeld, createSides, createSteady, createVisit, lookOf, measure, pack, pathOf, pointsAt, rateOf, smooth, tiltOf, unpack, usual } from '../throw/analyse.js';
import { createCamera, follow } from '../throw/camera.js';
import { ALL, analyse, openVideo, seek, visitsIn } from '../throw/clip.js';
import { DARTS, GRAPH, degrees, drawBody, graphSvg, moveNow, overlaySvg, timeAt } from '../throw/draw.js';
import { createPose } from '../throw/pose.js';
import * as saved from '../throw/saved.js';

const LONGEST = 300, RECORD = 30;  // seconds of a video that is opened, and of one recorded here
const SLOWEST = 10;                // pictures looked at in a second: with fewer, angles are only shown of an arm held still
const view = { mode: 'start', error: '', note: '', armed: null, all: false, bare: false, angle: 'elbow', speed: .25 };
const kept = store.get('throw', {}) ?? {};
const isPlayer = id => players.some(p => p.id === id);
const player = () => (isPlayer(kept.player) ? kept.player : setup?.players?.find(isPlayer) ?? players[0]?.id ?? null);
const hand = () => (kept.hands?.[player()] === 'left' ? 'left' : 'right');
const keep = more => { Object.assign(kept, more); store.set('throw', kept); };
// What this player has kept: their set-up for this hand, their visits with it, and what those come to.
let own = { base: null, visits: [], usual: {}, best: null };
async function learn() {
  const id = player(), h = hand();
  const [base, visits] = id == null ? [null, []] : await Promise.all([saved.setupOf(id, h), saved.visitsOf(id)]).catch(() => [null, []]);
  if (id !== player() || h !== hand()) return;
  const same = visits.filter(v => v.hand === h).map(v => ({ ...v, darts: v.throws.map(th => unpack(th, th.from)) })), star = same.find(v => v.star != null);
  own = { base, visits: same, usual: usual(same.flatMap(v => v.darts)), best: star ? { id: star.id, thrown: star.darts[star.star] } : null };
}
// The set-up's part in the sums. The phone's tilt only decides whether it is level enough: which way it turns the
// picture has not been proved on real phones, and taken out the wrong way it would count twice.
const lookFrom = base => (base ? { ...lookOf(base), tilt: 0 } : null);
const baseFor = () => (own.base && String(own.base.size) === String(size()) ? own.base : null);  // another camera, or turned: not for this picture

const camera = createCamera();
let pose = null, clip = null, live = null, turn = 0;  // turn: goes up whenever what is on the stage is given up
// The picture and what is drawn on it stay the same two elements while the rest of the page is drawn anew.
const stage = document.createElement('div');
stage.className = 'ta-stage';
stage.innerHTML = '<video playsinline muted></video><canvas></canvas><p class="ta-rate" hidden></p>';
const [video, canvas, rateLine] = stage.children;
const size = () => [video.videoWidth, video.videoHeight];
// The stage takes the picture's own shape, so that none of a small screen goes to black bars.
const shape = () => { const [w, h] = clip?.saved ? clip.size : size(); if (w && h) stage.style.setProperty('--shape', w / h); };
for (const e of ['loadedmetadata', 'resize']) video.addEventListener(e, shape);

function engine() {
  if (!pose) {
    const mine = pose = createPose();
    mine.ready.catch(() => { if (pose === mine) pose = null; });  // tried afresh the next time
  }
  return pose;
}
// Why the engine did not start, in words. Asked only once it has failed.
async function engineWhy() {
  const there = await fetch('/vision/pose/vision_bundle.mjs', { method: 'HEAD' }).then(r => r.ok, () => false);
  return there ? t('This browser cannot run the throw analyser: it needs WebGL. Try another browser or device.')
    : t('The files that find your body in a picture are not on this server yet. Run tools/fetch_pose.py there once.');
}

// ---------- coming and going ----------
export function openThrow() { drawThrow(); learn().then(() => { if (view.mode === 'start' && $app.querySelector('.throw-wrap')) drawThrow(); }); }
// From app.js, when any other screen is drawn: the camera stops, and the video is let go of.
export function closeThrow() {
  drop();
  pose?.close();
  pose = null;
  Object.assign(view, { mode: 'start', error: '', note: '' });
}
function drop() {
  turn++;
  live?.stop();
  live = null;
  camera.close();
  video.pause();
  video.srcObject = null;
  if (clip?.url) { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(clip.url); }
  clip = null;
  tilt.stop();
  view.note = '';
  view.armed = null;
  rateLine.hidden = true;
  canvas.width = 0;
}
function start(error = '') {
  drop();
  Object.assign(view, { mode: 'start', error });
  drawThrow();
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (live) start(t('The camera was stopped because the page was hidden.')); else video.pause();
});
// The page closed or left for another: the browser may keep it as it was, to come back to, so the film goes now.
addEventListener('pagehide', () => { if (live || clip) start(); });
new ResizeObserver(() => { if (clip?.series) paint(); }).observe(stage);

// ---------- a video ----------
async function openClip(blob, base = null) {
  drop();
  const mine = turn;
  clip = { base, url: URL.createObjectURL(blob), slow: 1, frame: 0, visit: 0, dart: 0 };
  Object.assign(view, { mode: 'work', error: '' });
  drawThrow();
  let info;
  try { info = await openVideo(video, clip.url); } catch { /* said below */ }
  if (mine !== turn) return;
  if (!info || !video.videoWidth || !(info.seconds > 0)) return start(t('This browser cannot play that video. An MP4 (H.264) works nearly everywhere.'));
  if (info.seconds > LONGEST) return start(t('That video is too long. Trim it to under {n} minutes and open it again.', { n: LONGEST / 60 }));
  Object.assign(clip, info, { count: Math.max(1, Math.floor(info.seconds * info.fps)) });
  await look();
}
async function look() {
  const mine = turn;
  view.mode = 'work';
  drawThrow();
  const who = engine();
  try { await who.ready; } catch { const why = await engineWhy(); return mine === turn ? start(why) : undefined; }
  if (mine !== turn) return;
  try {
    const got = await analyse(video, clip, who, { hand: hand(), stopped: () => mine !== turn, progress });
    if (!got || mine !== turn) return;
    clip.found = got.series;
  } catch { return mine === turn ? start(t('Something went wrong while looking at the video. Try it again.')) : undefined; }
  view.mode = 'clip';
  find();
}
function progress(done, of) {
  const bar = $app.querySelector('.ta-work progress'), words = $app.querySelector('.ta-work output');
  if (bar) { bar.max = of; bar.value = done; }
  if (words) words.textContent = t('Picture {n} of {of}', { n: done, of });
}
// The throws in what was found, for the hand and the filming speed as they are set now.
function find() {
  clip.series = smooth(clip.found, hand());
  clip.visits = visitsIn(clip.found, hand(), lookFrom(clip.base)).filter(Boolean);
  clip.visit = clip.dart = 0;
  drawThrow();
  const first = throws()[0];
  go(first ? frameAt(first.takeback) : 0);
}
const throws = () => clip?.visits?.[clip.visit] ?? [];
const timeOf = frame => (frame + .5) / (clip.fps * clip.slow) * 1000;  // ms of the player's own time, which a slow-motion video stretches
const frameAt = ms => Math.max(0, Math.min(clip.count - 1, Math.floor(ms / 1000 * clip.fps * clip.slow)));

// Goes to a picture. Asked again before it is there (a finger on the slider), only the last one asked for is shown.
let wanted = null;
async function go(frame) {
  const mine = turn, busy = wanted != null;
  video.pause();
  clip.running = false;
  clip.frame = wanted = Math.max(0, Math.min(clip.count - 1, Math.round(frame)));
  paint();
  if (busy || !clip.url) { if (!clip.url) wanted = null; return; }
  try {
    for (let to = null; mine === turn && to !== wanted;) { to = wanted; await seek(video, (to + .5) / clip.fps); }
  } catch { /* the picture stays where it was; the figures are right all the same */ }
  wanted = null;
  if (mine === turn) paint();
}
let plays = 0;  // the last press of Play: only that one's pictures are followed
function play() {
  if (clip.running) { clip.running = false; return label(); }
  if (!video.paused) { video.pause(); return; }
  if (clip.frame >= clip.count - 1) { go(0).then(play); return; }
  if (!clip.url) return run();
  const mine = turn, press = ++plays;
  video.playbackRate = view.speed;
  video.play().catch(() => {});
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback((_, m) => tick(m.mediaTime + .001)) : requestAnimationFrame(() => tick(video.currentTime)));
  const tick = at => {
    if (mine !== turn || press !== plays) return;
    if (wanted == null) {  // (else Play was pressed before go() had got to its picture: wait for it, then follow)
      clip.frame = Math.max(0, Math.min(clip.count - 1, Math.floor(at * clip.fps)));
      paint();
    }
    if (!video.paused) next();
  };
  next();
}
// A saved visit has no video, and so a clock of its own.
function run() {
  const mine = clip, from = performance.now(), at = clip.frame;
  clip.running = true;
  label();
  const tick = now => {
    if (clip !== mine || !mine.running) return;
    mine.frame = Math.min(mine.count - 1, at + Math.floor(Math.max(0, now - from) / 1000 * mine.fps * view.speed));
    if (mine.frame >= mine.count - 1) mine.running = false;
    paint();
    if (mine.running) requestAnimationFrame(tick); else label();
  };
  requestAnimationFrame(tick);
}
function label() { const b = $app.querySelector('[data-ta="play"]'); if (b) b.textContent = video.paused && !clip?.running ? t('Play') : t('Pause'); }
for (const e of ['play', 'pause', 'ended']) video.addEventListener(e, label);

// Everything that goes with the picture being shown: the body, the paths so far, the figures and the graph's line.
function paint() {
  if (view.mode !== 'clip' || !clip?.series) return;
  const now = timeOf(clip.frame), points = pointsAt(clip.series, now, 120), list = throws();
  const at = list.findLastIndex(th => now >= th.takeback - 200);
  if (at >= 0) clip.dart = at;
  const th = list[clip.dart], seen = angles(points, hand(), th?.look ?? {});
  const paths = list.map((d, i) => ({ n: i + 1, path: pathOf(d, 'wrist', view.all ? {} : { to: Math.min(now, d.end) }) }));
  stage.classList.toggle('bare', view.bare || !clip.url);
  drawBody(canvas, clip.url ? size() : clip.size, { points, hand: hand(), angles: seen, paths });
  figures(seen);
  for (const b of $app.querySelectorAll('[data-ta="dart"]')) b.classList.toggle('on', +b.dataset.n === clip.dart);
  const slider = $app.querySelector('.ta-time'), words = $app.querySelector('.ta-at');
  if (slider) slider.value = clip.frame;
  if (words) words.textContent = t('Picture {n} of {of}', { n: clip.frame + 1, of: clip.count }) + (th ? ` · ${((now - th.release) / 1000).toFixed(2)} s` : '');
  moveNow($app.querySelector('.ta-angle-graph svg'), th ? now - th.release : null);
}
function figures(seen) {
  for (const id of ['elbow', 'shoulder']) { const b = $app.querySelector(`[data-now="${id}"]`); if (b) b.textContent = degrees(seen?.[id]); }
}

// ---------- the camera, live ----------
async function openLive(id = kept.camera ?? null, mode = 'live') {
  drop();
  const mine = turn;
  tilt.start();
  Object.assign(view, { mode, error: '' });
  live = { stop() {}, cameras: [], rate: 0, recording: null };
  drawThrow();
  rateLine.hidden = false;
  rateLine.textContent = t('Getting ready…');
  try { if (await camera.open(video, id, () => start(t('The camera has gone. Is it still plugged in?'))) === false) return; } catch (e) {
    if (mine !== turn) return;
    if (id && e.why === 'none') { keep({ camera: null }); return openLive(null, mode); }  // the one used last time is not here
    return start(e.why === 'denied' ? t('The browser was not allowed to use the camera. Tap the sign beside the page’s address, allow the camera and press Use a camera again. Opening a video works without it.')
      : e.why === 'busy' ? t('Another program is using that camera.') : t('No camera was found.'));
  }
  if (mine !== turn) return;
  live.cameras = await camera.list();
  if (mine !== turn) return;
  drawThrow();
  const who = engine();
  try { await who.ready; } catch { const why = await engineWhy(); return mine === turn ? start(why) : undefined; }
  if (mine !== turn) return;
  if (mode === 'setup') teach(who); else watch(who);
}
// Which way up the phone is held, from its own sense of it; none on a computer.
const tilt = {
  now: null,
  hear(e) { const g = e.accelerationIncludingGravity; tilt.now = g ? tiltOf(g.x, g.y, screen.orientation?.angle ?? 0, camera.front) : null; },
  start() { tilt.now = null; addEventListener('devicemotion', tilt.hear); },
  stop() { removeEventListener('devicemotion', tilt.hear); tilt.now = null; },
};
// An iPhone only tells after asking, and only asks on a tap.
const askTilt = () => { try { globalThis.DeviceMotionEvent?.requestPermission?.().catch(() => {}); } catch { /* it can do without */ } };
// A short sound, for a player who stands too far away to read the screen.
let sound = null;
function beep(high = false) {
  try {
    sound ??= new AudioContext();
    sound.resume();
    const o = sound.createOscillator(), g = sound.createGain(), now = sound.currentTime;
    o.frequency.value = high ? 880 : 587;
    g.gain.setValueAtTime(.2, now);
    g.gain.exponentialRampToValueAtTime(.001, now + .25);
    o.connect(g).connect(sound.destination);
    o.start(now);
    o.stop(now + .25);
  } catch { /* no sound here */ }
}
// The guided set-up: each step goes by itself once the player holds still.
function teach(who) {
  const guide = createGuide(hand()), steady = createSteady(hand());
  let step = 'frame';
  live.stop = follow(video, who, (points, now) => {
    const said = guide.push(points, now, size(), tilt.now);
    drawBody(canvas, size(), { points: steady.push(points, now), hand: hand(), angles: null });
    if (said.step !== step) { step = said.step; beep(step === 'done'); }
    if (step !== 'done') return guideWords(said);
    live.stop();
    own.base = said.base;
    if (player() != null) { keep({}); saved.keepSetup(player(), hand(), said.base).catch(() => {}); }  // keep: app.js goes by this setting where a browser can't say what databases it has
    view.mode = 'live';
    view.note = t('Set-up done. Your aim: elbow {elbow}°, lean {lean}°. Figures here are good to about ±{noise}°.', { elbow: said.base.elbow ?? '–', lean: said.base.lean ?? '–', noise: said.base.noise });
    drawThrow();
    watch(who);
  }, { onError: () => start(t('Something went wrong while looking at the video. Try it again.')) });
}
const STEPS = ['frame', 'stand', 'aim', 'reach'];
const STEP = {
  frame: () => t('Stand where you throw from, with all of you in the picture.'), stand: () => t('Let your throwing arm hang down and keep still.'),
  aim: () => t('Aim at the board as you always do, and hold it.'), reach: () => t('Stretch your arm straight out to the board and hold it.'),
};
const PARTS = { head: () => t('head'), shoulder: () => t('shoulder'), elbow: () => t('elbow'), hand: () => t('hand'), hips: () => t('hips'), feet: () => t('feet'), room: () => t('room in front for your arm') };
const WRONG = {
  small: () => t('You are too small in the picture. Bring the camera nearer.'), side: () => t('The camera is on the wrong side, or the wrong hand is chosen. It goes on the side of your throwing arm.'),
  level: () => t('The phone is not level. Straighten it.'), turned: () => t('Your arm looks short: the camera is not square to your throw, or your arm is bent. Turn the camera and stretch out again.'),
};
function guideWords({ step, missing, problem, held }) {
  const box = $app.querySelector('.ta-guide');
  if (!box) return;
  const words = missing.length >= Object.keys(PARTS).length - 1 ? t('Nobody is in the picture.') : missing.length ? t('Not in the picture yet: {what}', { what: missing.map(m => PARTS[m]()).join(', ') }) : problem ? WRONG[problem]() : '';
  box.querySelector('b').textContent = STEP[step]();
  box.querySelector('small').textContent = t('Step {n} of {of}', { n: STEPS.indexOf(step) + 1, of: STEPS.length });
  box.querySelector('progress').value = held;
  box.querySelector('.warn').textContent = words;
  rateLine.hidden = true;
}
function watch(who) {
  const base = baseFor(), look = lookFrom(base), visit = createVisit({ hand: hand(), look }), steady = createSteady(hand()), held = createHeld(hand()), sides = base ? createSides() : null, times = [];
  Object.assign(live, { visit, base });
  rateLine.hidden = false;
  live.stop = follow(video, who, (found, now) => {
    const points = sides ? sides.push(found, now) : found;
    times.push(now);
    while (now - times[0] > 2000) times.shift();
    live.rate = times.length > 3 ? (times.length - 1) / (now - times[0]) * 1000 : 0;
    const what = visit.push(points, now), shown = steady.push(points, now), slow = live.rate < SLOWEST, still = held.push(points, now);
    const seen = slow && !still ? {} : angles(shown, hand(), look ?? visit.throws.at(-1)?.look ?? {});
    const paths = visit.throws.map((d, i) => ({ n: i + 1, path: pathOf(d) })), going = visit.going.filter(s => s.wrist);
    if (going.length > 1) paths.push({ n: visit.over || paths.length > 2 ? 1 : paths.length + 1, path: going.map(s => s.wrist) });
    drawBody(canvas, size(), { points: shown, hand: hand(), angles: seen, paths });
    figures(seen);
    rateLine.textContent = !points ? t('Nobody is in the picture.') : t('{n} pictures a second', { n: Math.round(live.rate) });
    const p = $app.querySelector('.ta-slow');
    if (p) p.hidden = !points || !slow || times.length < 4;
    if (what === 'throw') {
      results(visit.throws);
      if (base && cameraMoved(base, visit.throws.at(-1), size())) note(t('The camera seems to have been moved since the set-up. Do the set-up again for figures you can trust.'));
    }
  }, { onError: () => start(t('Something went wrong while looking at the video. Try it again.')) });
}
async function record() {
  if (!live.recording) {
    const mine = turn;
    try { live.recording = camera.record(); } catch { live.recording = null; rateLine.textContent = t('This browser cannot record the camera.'); return; }
    drawThrow();
    setTimeout(() => { if (mine === turn && live?.recording) record(); }, RECORD * 1000);
    return;
  }
  const mine = turn, base = live.base, blob = await live.recording.stop();
  if (mine === turn) openClip(blob, base);
}

// ---------- keeping ----------
function note(words) {
  view.note = words;
  const p = $app.querySelector('.ta-note:not(.ta-slow)');
  if (p) { p.textContent = words; p.hidden = !words; }
}
async function save() {
  const list = view.mode === 'live' ? live.visit?.throws ?? [] : throws(), id = player();
  if (!list.length || id == null) return;
  const base = (view.mode === 'live' ? live : clip).base ?? null;
  const visit = { at: Date.now(), player: id, hand: hand(), size: size(), base, star: null, fps: clip?.fps ?? rateOf(list[0].samples), slow: clip?.slow ?? 1,
    throws: list.map(th => ({ from: th.samples[0].t, ...pack(th) })) };
  const mine = turn;
  keep({});  // as at the set-up
  try { await saved.save(visit); } catch { return note(t('It could not be saved: this browser has no room for it, or keeps nothing.')); }
  navigator.storage?.persist?.().catch(() => {});
  await learn();
  if (mine !== turn) return;
  view.note = t('Saved on this device.');
  drawThrow();
}
function openSaved(id) {
  const v = own.visits.find(x => x.id === id);
  if (!v) return;
  drop();
  // The darts are played one after the other: what was between them isn't kept.
  let at = 0;
  const darts = v.throws.map(th => { const d = unpack(th, at); at = d.samples.at(-1).t + 300; return d; });
  clip = { saved: v, base: v.base, size: v.size, slow: 1, fps: Math.max(10, Math.min(120, v.fps * v.slow || 30)), frame: 0, visit: 0, dart: 0, visits: [darts] };
  clip.count = Math.max(1, Math.ceil(at / 1000 * clip.fps));
  view.error = '';
  clip.series = clip.visits[0].flatMap(d => d.samples.map(s => ({ t: s.t, points: s.steady }))).sort((a, b) => a.t - b.t);
  view.mode = 'clip';
  drawThrow();
  go(frameAt(throws()[0].takeback));
}
async function changeSaved(what) {
  view.armed = null;
  await what.catch(() => {});
  await learn();
  drawThrow();
}

// ---------- drawing the page ----------
const NAMES = {
  drawn: () => t('Elbow drawn back'), release: () => t('Elbow at release'), through: () => t('Elbow, follow-through'), upperArm: () => t('Upper arm at release'),
  takebackTime: () => t('Time going back'), forwardTime: () => t('Time coming forward'), elbowDrift: () => t('Elbow movement'),
  lean: () => t('Body lean'), leanChange: () => t('Change in lean'), headMove: () => t('Head movement'),
  stance: () => t('Width of your stance'), foot: () => t('Front foot against your set-up'), head: () => t('Head against your set-up'),
};
const UNIT = { deg: v => `${v}°`, ms: v => `${(v / 1000).toFixed(2)} s`, pct: v => `${v}%` };
const chip = i => `<span class="ta-dart" style="background:${DARTS[i].colour}">${i + 1}</span>`;
const pick = (what, now, list) => `<div class="row tabs">${list.map(([id, words]) => `<button class="${String(id) === String(now) ? 'on' : ''}" aria-pressed="${String(id) === String(now)}" data-ta="${what}" data-v="${id}">${words}</button>`).join('')}</div>`;
const hands = () => pick('hand', hand(), [['left', t('Left hand')], ['right', t('Right hand')]]);
const angleNow = () => `<div class="tiles ta-now-tiles"><div class="tile"><b data-now="elbow">–</b><span>${t('Elbow')}</span></div><div class="tile"><b data-now="shoulder">–</b><span>${t('Shoulder')}</span></div></div>`;

function resultsHtml(list) {
  if (!list.length) return '';
  const base = (view.mode === 'live' ? live : clip)?.base ?? null, rows = list.map(th => measure(th, base)), { usual: often } = own;
  const best = own.best && own.best.id !== clip?.saved?.id ? own.best.thrown : null, any = own.visits.length > 0;
  return `<div class="ta-angle-graph">${pick('angle', view.angle, [['elbow', t('Elbow')], ['shoulder', t('Shoulder')]])}
      ${graphSvg(list, view.angle, { label: esc(view.angle === 'elbow' ? t('Elbow angle') : t('Shoulder angle')), release: esc(t('release')) }, best)}</div>
    ${best ? `<p class="muted small">${t('S, in white, is the saved throw you compare with.')}</p>` : ''}
    <table class="ta-table"><thead><tr><th></th>${list.map((_, i) => `<th scope="col">${chip(i)}</th>`).join('')}${any ? `<th scope="col">${t('Usually')}</th>` : ''}</tr></thead>
      <tbody>${rows[0].filter(r => NAMES[r.id]).map(({ id }) => `<tr><th scope="row">${NAMES[id]()}</th>${rows.map(r => r.find(m => m.id === id)).map(m =>
        `<td class="${m.trust}">${m.value == null ? '–' : (m.trust === 'rough' ? '≈ ' : '') + UNIT[m.unit](m.value)}</td>`).join('')}${any ? `<td class="rough">${often[id] ? UNIT[rows[0].find(m => m.id === id).unit](often[id].value) : '–'}</td>` : ''}</tr>`).join('')}</tbody></table>
    <p class="muted small">${t('≈ is a rough figure and – means it can’t be told from this video. The angles are as one camera sees them from the side, and the release is taken to be when the hand is fastest.')}</p>
    ${list.length > 1 || best ? `<h2>${t('The darts laid over each other')}</h2>${overlaySvg(list, esc(t('The darts laid over each other')), best)}` : ''}`;
}
function results(list) {
  const box = $app.querySelector('.ta-results');
  if (box) box.innerHTML = resultsHtml(list);
}

function startHtml() {
  const can = camera.possible(), n = own.visits.length;
  return `<div class="ta-start">
    ${view.error ? `<p class="warn" role="alert">${esc(view.error)}</p>` : ''}
    <p>${t('Film your throw from the side, with your throwing arm nearest the camera and your whole body in the picture.')}</p>
    ${players.length > 1 ? `<div class="picks"><label class="pick"><span>${t('Player')}</span><select data-ta-pick="player">${players.map(p => `<option value="${p.id}" ${p.id === player() ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div>` : ''}
    <h2>${t('Which hand do you throw with?')}</h2>${hands()}
    <div class="row ta-open"><button class="primary" data-ta="file">${t('Open a video')}</button>
      ${can ? `<button data-ta="live">${t('Use a camera')}</button>` : ''}
      ${n || own.base ? `<button data-ta="saved">${n ? `${t('Saved visits')} (${n})` : t('Saved on this device')}</button>` : ''}</div>
    ${can && own.base ? `<p class="muted small">${t('Your set-up for this hand is kept on this device.')}</p>` : ''}
    ${can ? '' : `<p class="muted small">${t('A live camera needs a secure (https) address or this computer’s own. Opening a video works here.')}</p>`}
    <p class="muted small">${t('Film and pictures are never saved or sent anywhere. A recording is only held on this device for the replay, and is dropped when you leave this screen or close it.')}</p>
    <p class="muted small">${t('Kept in this browser until you delete it: your set-up’s measurements and, if you press Save, the angles and skeleton points of your throws.')}</p></div>`;
}
const workHtml = () => `<div class="ta-work"><p>${t('Looking for your arm in each picture. This can take a minute or two.')}</p>
  <progress max="1" value="0"></progress><p class="row"><output class="muted">${t('Getting ready…')}</output><span class="spacer"></span><button data-ta="stop">${t('Cancel')}</button></p></div>`;
function clipHtml() {
  const list = throws(), on = v => (v ? 'on' : '');
  return `<div class="ta-controls">
      <div class="row ta-darts">${list.map((_, i) => `<button data-ta="dart" data-n="${i}">${chip(i)} ${t('Dart {n}', { n: i + 1 })}</button>`).join('')}</div>
      <input class="ta-time" type="range" min="0" max="${clip.count - 1}" value="${clip.frame}" aria-label="${esc(t('Place in the video'))}">
      <div class="row"><button data-ta="step" data-v="-1" aria-label="${esc(t('One picture back'))}">‹</button><button class="primary" data-ta="play">${t('Play')}</button><button data-ta="step" data-v="1" aria-label="${esc(t('One picture on'))}">›</button>
        <span class="ta-at muted small"></span></div>
      ${pick('speed', view.speed, [[.1, '0.1×'], [.25, '0.25×'], [.5, '0.5×'], [1, '1×']])}
      <div class="row tabs"><button class="${on(view.all)}" aria-pressed="${view.all}" data-ta="all">${t('Whole paths')}</button><button class="${on(view.bare)}" aria-pressed="${view.bare}" data-ta="bare">${t('Skeleton only')}</button></div>
    </div>`;
}
const noteHtml = () => `<p class="ta-note" role="status" ${view.note ? '' : 'hidden'}>${esc(view.note)}</p>`;
const saveHtml = () => (player() == null ? `<p class="muted small">${t('Add a player first to save throws.')}</p>` : `<div class="row ta-open"><button data-ta="save">${t('Save this visit')}</button></div>`);
function clipSide() {
  const list = throws();
  if (clip.saved) {
    const n = clip.dart, now = own.visits.find(v => v.id === clip.saved.id)?.star;
    return `${angleNow()}${noteHtml()}<p class="muted small">${fmtDateTime(clip.saved.at)}</p>
      <div class="ta-results">${resultsHtml(list)}</div>
      <h2>${t('Compare your other throws with')}</h2>${pick('star', now ?? 'none', [...list.map((_, i) => [i, t('Dart {n}', { n: i + 1 })]), ['none', t('None')]])}
      <div class="row ta-open"><button data-ta="saved">${t('Saved visits')}</button></div>`;
  }
  return `${angleNow()}${noteHtml()}
    ${clip.visits.length > 1 ? pick('visit', clip.visit, clip.visits.map((_, i) => [i, t('Visit {n}', { n: i + 1 })])) : ''}
    ${list.length ? '' : `<p class="warn">${t('No throw was found. Check the hand and the filming speed below. You can still go through the video picture by picture.')}</p>`}
    <div class="ta-results">${resultsHtml(list)}</div>
    ${list.length ? `${saveHtml()}<p class="muted small">${t('Save keeps the angles and skeleton points, never the film.')}</p>` : ''}
    <h2>${t('Throwing hand')}</h2>${hands()}
    <h2>${t('Was it filmed in slow motion?')}</h2>${pick('slow', clip.slow, [[1, t('No')], [2, '2×'], [4, '4×'], [8, '8×']])}
    <div class="row ta-open"><button data-ta="file">${t('Open another video')}</button></div>`;
}
function liveSide() {
  const { cameras, recording } = live;
  return `${angleNow()}<p class="ta-note ta-slow" role="status" hidden>${t('This device is too slow to follow a throw live. Hold still to see your angles, or press Record for replay and throw.')}</p>${noteHtml()}
    <div class="row ta-open"><button class="primary" data-ta="record">${recording ? t('Stop and replay') : t('Record for replay')}</button><button data-ta="fresh">${t('New visit')}</button><button data-ta="undo">${t('Not a dart')}</button><button data-ta="stop">${t('Stop camera')}</button></div>
    <div class="row"><button data-ta="save" ${player() == null ? 'disabled' : ''}>${t('Save this visit')}</button><button data-ta="setup">${own.base ? t('Do the set-up again') : t('Set-up')}</button></div>
    ${live.visit && own.base && !live.base ? `<p class="muted small">${t('Your set-up was made with another camera or picture shape, so it is not used here.')}</p>` : ''}
    ${recording ? `<p class="muted small">${t('Recording into this device’s memory. It stops by itself after {n} seconds.', { n: RECORD })}</p>` : ''}
    <div class="ta-results">${resultsHtml(live.visit?.throws ?? [])}</div>
    ${cameraPick(cameras)}`;
}
const cameraPick = cameras => (cameras.length > 1 ? `<div class="picks"><label class="pick"><span>${t('Camera')}</span><select data-ta-pick="camera">${cameras.map((c, i) =>
      `<option value="${esc(c.id)}" ${c.id === camera.id ? 'selected' : ''}>${esc(c.label || t('Camera {n}', { n: i + 1 }))}</option>`).join('')}</select></label></div>` : '');
const setupSide = () => `<div class="ta-guide"><small class="muted">${t('Step {n} of {of}', { n: 1, of: STEPS.length })}</small><b>${STEP.frame()}</b><progress max="1" value="0"></progress><p class="warn"></p></div>
  <p class="muted small">${t('Stand the phone on your throwing-arm side, about 2.5 m away and level with your chest. Point it straight across the throw, not toward the board. A sound tells you when each step is done.')}</p>
  <p class="muted small">${t('What it learns about your arm and stance is kept on this device, so you need not do this each time.')}</p>
  ${cameraPick(live.cameras)}
  <div class="row ta-open"><button data-ta="skip">${t('Skip the set-up')}</button><button data-ta="stop">${t('Stop camera')}</button></div>`;
function savedHtml() {
  const by = byDart(own.visits.map(v => v.darts)), sure = (id, words) => `<button class="danger" data-ta="${id}">${view.armed === id ? t('Tap again to delete') : words}</button>`;
  return `<div class="ta-start">${own.visits.length ? `
    <h2>${t('Average and spread by dart')}</h2>
    <table class="ta-table"><thead><tr><th></th>${by.map((_, i) => `<th scope="col">${chip(i)}</th>`).join('')}</tr></thead><tbody>${['drawn', 'release', 'through'].map(id =>
    `<tr><th scope="row">${NAMES[id]()}</th>${by.map(d => `<td>${d[id] ? `${d[id].mean}° ±${d[id].off}` : '–'}</td>`).join('')}</tr>`).join('')}</tbody></table>
    <h2>${t('Saved visits')}</h2>${own.visits.map(v => `<div class="row ta-kept"><button data-ta="open" data-v="${v.id}">${fmtDateTime(v.at)} <small class="muted">${tp(v.darts.length, '{n} dart', '{n} darts')}${v.star != null ? ' · S' : ''}</small></button>
      <button class="danger" data-ta="delete" data-v="${v.id}">${view.armed === `visit ${v.id}` ? t('Tap again to delete') : t('Delete')}</button></div>`).join('')}` : `<p class="muted">${t('Nothing is saved for this hand.')}</p>`}
    <div class="row ta-open"><button data-ta="stop">${t('Back')}</button>${sure('mine', t('Delete this player’s throws and set-up'))}${sure('everyone', t('Delete every saved throw and set-up on this device'))}</div></div>`;
}
// Before the camera's first set-up: where it goes, seen from above. A left-hander throws the other way in it, so that
// the phone is always at the bottom, on the side of the throwing arm.
const placeHtml = () => {
  const x = v => (hand() === 'left' ? 320 - v : v), words = (at, y, text) => `<text x="${x(at)}" y="${y}" text-anchor="middle">${esc(text)}</text>`;
  return `<div class="ta-start ta-put"><h2>${t('Where the phone goes')}</h2>
    <svg class="ta-place" viewBox="0 0 320 212" role="img" aria-label="${esc(t('Seen from above: the phone stands beside you, square to your throw.'))}">
      <path class="sees" d="M${x(100)} 172L${x(28)} 40H${x(172)}Z"/>
      <path class="thin" d="M${x(142)} 66H${x(286)}"/><path class="thin" d="M${x(100)} 166V94M${x(100)} 106H${x(112)}V94"/>
      <path class="thick" d="M${x(292)} 38V94"/><path class="arm" d="M${x(100)} 82L${x(138)} 66"/>
      <ellipse class="you" cx="${x(98)}" cy="62" rx="12" ry="25"/><circle class="head" cx="${x(101)}" cy="62" r="10"/>
      <rect class="phone" x="${x(100) - 21}" y="170" width="42" height="8" rx="3"/>
      ${words(98, 26, t('You'))}${words(286, 26, t('Board'))}${words(100, 200, t('Phone'))}${words(136, 146, t('2.5 m'))}</svg>
    <p>${t('Stand the phone on your throwing-arm side, about 2.5 m away and level with your chest. Point it straight across the throw, not toward the board. A sound tells you when each step is done.')}</p>
    <p>${t('Turn it on its side, so that all of you and your stretched arm fit in. A plain wall behind you and good light help.')}</p>
    <div class="row ta-open"><button class="primary" data-ta="ready">${t('Start the camera')}</button><button data-ta="skip">${t('Skip the set-up')}</button><button data-ta="stop">${t('Cancel')}</button></div></div>`;
};
// On the computer the board's cameras are plugged into, any camera may be one of those: the player picks first.
async function pickCamera() {
  askTilt();
  const mode = own.base || view.skipped ? 'live' : 'setup';
  if (!cameraCount || kept.camera) return openLive(kept.camera ?? null, mode);
  const mine = turn, cameras = await camera.list();
  if (mine !== turn) return;
  view.cameras = cameras;
  view.mode = 'pick';
  drawThrow();
}
const pickHtml = () => `<div class="ta-start"><p>${t('Choose a camera that is not one of the board’s.')}</p>
  ${view.cameras.length ? view.cameras.map((c, i) => `<button class="ta-cam" data-ta="camera" data-v="${esc(c.id)}">${esc(c.label || t('Camera {n}', { n: i + 1 }))}</button>`).join('') : `<p class="warn">${t('No camera was found.')}</p>`}
  <div class="row ta-open"><button data-ta="stop">${t('Cancel')}</button></div></div>`;

export function drawThrow() {
  setScreen('throw');
  const old = $app.querySelector('.throw-wrap'), scrolled = old?.dataset.mode === view.mode ? old.scrollTop : 0;
  const { mode } = view, withStage = ['work', 'clip', 'live', 'setup'].includes(mode);
  $app.innerHTML = `<div class="page">${pageHead('throw')}
    <div class="under"><h1 class="sub">${t('Throw analyser')}</h1></div>
    <div class="fill throw-wrap" data-mode="${mode}">
      ${withStage ? `<div class="ta-left"><div class="ta-here"></div>${mode === 'clip' ? clipHtml() : ''}${mode === 'work' ? workHtml() : ''}</div>
        <div class="ta-side">${mode === 'clip' ? clipSide() : mode === 'live' ? liveSide() : mode === 'setup' ? setupSide() : ''}</div>` : mode === 'place' ? placeHtml() : mode === 'pick' ? pickHtml() : mode === 'saved' ? savedHtml() : startHtml()}
      <input class="ta-file" type="file" accept="video/*" hidden>
    </div>${pageFoot('throw')}</div>`;
  const wrap = $app.querySelector('.throw-wrap');
  if (withStage) { wrap.querySelector('.ta-here').replaceWith(stage); shape(); }
  if (camera.on && video.paused) video.play().catch(() => {});  // taken off the page and put back, it stops
  wrap.addEventListener('click', tapped);
  wrap.addEventListener('input', e => { if (e.target.matches('.ta-time')) go(+e.target.value); });
  wrap.addEventListener('change', changed);
  wrap.scrollTop = scrolled;
  refreshStatus();
  if (mode === 'clip') paint();
}

// ---------- taps ----------
function changed(e) {
  if (e.target.matches('.ta-file')) { const [file] = e.target.files; if (file) openClip(file); }
  const { taPick } = e.target.dataset;
  if (taPick === 'camera') { keep({ camera: e.target.value }); openLive(e.target.value, view.mode); }
  if (taPick === 'player') { keep({ player: +e.target.value }); learn().then(drawThrow); }
}
function tapped(e) {
  const graph = e.target.closest('.ta-angle-graph svg'), th = throws()[clip?.dart];
  if (graph && th && view.mode === 'clip') {
    const box = graph.getBoundingClientRect();
    return go(frameAt(th.release + timeAt((e.clientX - box.left) / box.width * GRAPH.w)));
  }
  const b = e.target.closest('[data-ta]');
  if (!b) return;
  const { ta, v, n } = b.dataset;
  if (ta === 'file') return $app.querySelector('.ta-file').click();
  if (ta === 'live' && !own.base && !view.skipped) { view.mode = 'place'; view.error = ''; return drawThrow(); }
  if (ta === 'live' || ta === 'ready') return pickCamera();
  if (ta === 'camera') { keep({ camera: v }); return openLive(v, own.base || view.skipped ? 'live' : 'setup'); }
  if (ta === 'stop') return start();
  if (ta === 'hand') {
    keep({ hands: { ...kept.hands, [player()]: v } });
    if (clip) clip.base = null;  // the set-up was for the other one
    learn().then(() => (view.mode === 'clip' ? find() : live ? openLive(camera.id, view.mode) : drawThrow()));
    return;
  }
  if (ta === 'setup') { askTilt(); return openLive(camera.id ?? kept.camera ?? null, 'setup'); }
  if (ta === 'skip') { view.skipped = true; return view.mode === 'place' ? pickCamera() : openLive(camera.id ?? kept.camera ?? null); }
  if (ta === 'save') return save();
  if (ta === 'saved') { drop(); view.mode = 'saved'; view.error = ''; return drawThrow(); }
  if (ta === 'open') return openSaved(+v);
  if (ta === 'star') return changeSaved(saved.star(clip.saved.id, v === 'none' ? null : +v));
  if (ta === 'delete' || ta === 'mine' || ta === 'everyone') {
    const which = ta === 'delete' ? `visit ${v}` : ta;
    if (view.armed !== which) { view.armed = which; return drawThrow(); }
    return changeSaved(ta === 'delete' ? saved.remove(+v) : saved.removeAll(ta === 'mine' ? player() : null));
  }
  if (ta === 'angle') { view.angle = v; if (view.mode === 'live') return results(live.visit?.throws ?? []); }
  if (ta === 'record') return record();
  if (ta === 'fresh') { live.visit?.fresh(); return results([]); }
  if (ta === 'undo') { live.visit?.drop(); return results(live.visit?.throws ?? []); }
  if (ta === 'play') return play();
  if (ta === 'step') return go(clip.frame + +v);
  if (ta === 'dart') { clip.dart = +n; return go(frameAt(throws()[+n].takeback)); }
  if (ta === 'visit') { clip.visit = +v; clip.dart = 0; drawThrow(); return go(frameAt(throws()[0].takeback)); }
  if (ta === 'speed') { view.speed = +v; video.playbackRate = view.speed; }
  if (ta === 'all' || ta === 'bare') view[ta] = !view[ta];
  if (ta === 'slow' && +v !== clip.slow) {
    const k = clip.slow / +v;
    clip.slow = +v;
    if (clip.count > ALL) return look();  // only some pictures were looked at, chosen by the speed
    clip.found = clip.found.map(s => ({ ...s, t: s.t * k }));
    return find();
  }
  drawThrow();
}
