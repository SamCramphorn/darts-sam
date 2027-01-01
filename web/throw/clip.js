// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A video in the throw analyser: getting it ready, stepping through its pictures and
// finding the body in each. It plays from the device's own memory; nothing is sent.
import { createVisit } from './analyse.js';

const once = (el, ok, ms = 8000) => new Promise((resolve, reject) => {
  const done = (f, v) => { clearTimeout(timer); el.removeEventListener(ok, yes); el.removeEventListener('error', no); f(v); };
  const yes = () => done(resolve), no = () => done(reject, new Error('video')), timer = setTimeout(no, ms);
  el.addEventListener(ok, yes);
  el.addEventListener('error', no);
});

export async function seek(video, seconds) {
  if (Math.abs(video.currentTime - seconds) < 1e-4 && !video.seeking) return;
  const there = once(video, 'seeked');
  video.currentTime = seconds;
  await there;
}

// Ready to step through: { fps, seconds }.
export async function openVideo(video, url) {
  const there = once(video, 'loadeddata', 20000);
  Object.assign(video, { muted: true, playsInline: true, preload: 'auto', src: url });
  await there;
  if (!Number.isFinite(video.duration)) {  // what a browser has recorded doesn't say how long it is until its end is looked for
    const known = once(video, 'durationchange').catch(() => {});
    video.currentTime = 1e7;
    await known;
    await seek(video, 0);
  }
  return { seconds: video.duration, fps: await rate(video) };
}
// Pictures a second. No browser says, so it is played slowly for a moment and the pictures' own times are read.
async function rate(video) {
  if (!video.requestVideoFrameCallback) return 30;
  const times = [];
  let on = true;
  const next = () => video.requestVideoFrameCallback((_, m) => { times.push(m.mediaTime); if (on) next(); });
  next();
  video.playbackRate = .25;
  try {
    await video.play();
    await new Promise(r => setTimeout(r, 1200));
  } catch { /* it isn't allowed to play by itself: guessed below */ }
  on = false;
  video.pause();
  video.playbackRate = 1;
  await seek(video, 0);
  return rateFrom(times);
}
export function rateFrom(times) {
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter(g => g > .002).sort((a, b) => a - b);
  if (gaps.length < 3) return 30;
  const fps = 1 / gaps[gaps.length >> 2], usual = [24, 25, 30, 50, 60, 100, 120, 240].find(f => Math.abs(f - fps) / f < .06);
  return usual ?? Math.max(5, Math.min(240, fps));
}

// Which pictures to look at, by number. A short video: all. A long or fast one: some, and then all those
// around each throw found in them (throws: [{pull, release}] in ms).
export const ALL = 600, LOOK = 20;
export function firstLook(count, fps) {
  const by = count <= ALL ? 1 : Math.max(1, Math.floor(fps / LOOK));
  return Array.from({ length: Math.ceil(count / by) }, (_, i) => i * by);
}
export function closerLook(count, fps, throws, seen) {
  const had = new Set(seen), out = [];
  for (const th of throws) {
    const from = Math.max(0, Math.floor((th.pull - 500) / 1000 * fps)), to = Math.min(count - 1, Math.ceil((th.release + 700) / 1000 * fps));
    for (let i = from; i <= to; i++) if (!had.has(i)) { had.add(i); out.push(i); }
  }
  return out;
}

// The visits in a run of points: [[throw, throw, throw], [throw]].
export function visitsIn(series, hand, look = null) {
  const visit = createVisit({ hand, look }), found = [];
  for (const s of series) if (visit.push(s.points, s.t) === 'throw') found[visit.number - 1] = visit.throws;
  return found;
}

// Finds the body all through the video: { series: [{t, points}], visits }. slow: how many times slower than life it
// was filmed; t is in the player's own time. progress(done, of) as it goes, and
// stopped() is asked before each picture. Answers null when it was stopped.
export async function analyse(video, { fps, seconds, slow = 1 }, pose, { hand, progress = () => {}, stopped = () => false }) {
  const count = Math.max(1, Math.floor(seconds * fps)), series = [];
  let done = 0, of = 0;
  const look = async list => {
    of += list.length;
    for (const i of list) {
      if (stopped()) return false;
      const at = (i + .5) / fps, t = at / slow;  // the middle of the picture: its very start may still show the one before
      await seek(video, Math.min(at, seconds));
      series.push({ t: t * 1000, points: (await pose.detect(video, t * 1000))?.points ?? null });
      progress(++done, of);
    }
    series.sort((a, b) => a.t - b.t);
    return true;
  };
  const first = firstLook(count, fps * slow);
  if (!await look(first)) return null;
  if (first.length < count && !await look(closerLook(count, fps * slow, visitsIn(series, hand).flat(), first))) return null;
  return { series, visits: visitsIn(series, hand) };
}
