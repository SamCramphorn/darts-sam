// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Finds a body in a picture, off the page's own thread so that the camera's
// picture stays smooth (web/throw/pose.js talks to it). MediaPipe's Pose
// Landmarker, from our own server (tools/fetch_pose.py puts it there).
// Pictures come in, points go back; nothing is kept and nothing is sent on.
const FILES = '/vision/pose/';
let landmarker = null, last = 0, shift = 0;

async function load() {
  const { PoseLandmarker } = await import(FILES + 'vision_bundle.mjs');
  const files = {
    wasmLoaderPath: FILES + 'vision_wasm_module_internal.js',
    wasmBinaryPath: FILES + 'vision_wasm_module_internal.wasm',
  };
  // The library uses its loader up on the first try, and a module is only run once: kept for the second.
  await import(files.wasmLoaderPath);
  const loader = self.ModuleFactory;
  // Whether the graphics chip or the processor is quicker differs from phone to phone, so both are timed on the figure below
  // and the quicker one stays. Without WebGL it all loads, and then fails on the first picture (on the CPU too).
  let best = null, why = null;
  for (const delegate of ['CPU', 'GPU']) {
    let mine = null;
    try {
      self.ModuleFactory = loader;
      mine = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: FILES + 'pose_landmarker_lite.task', delegate },
        runningMode: 'VIDEO', numPoses: 1,
      });
      const { seen, ms } = time(mine, best);
      if (!best || (seen && (!best.seen || ms < best.ms))) { best?.mine.close(); best = { mine, delegate, seen, ms }; } else mine.close();
    } catch (e) {
      why ??= e;
      try { mine?.close(); } catch { /* it never started */ }
    }
  }
  if (!best) throw why;
  landmarker = best.mine;
  return { chip: best.delegate, ms: Math.round(best.ms) };
}
// How long one picture takes, at its quickest: the first is left out, when everything is still being set up. One that is
// already far behind is not timed any longer.
function time(mine, best) {
  const picture = figure();
  let seen = false, ms = Infinity;
  for (let i = 0; i < 4; i++) {
    const from = performance.now();
    seen = !!mine.detectForVideo(picture, last += 33).landmarks?.[0];
    const took = performance.now() - from;
    if (i) ms = Math.min(ms, took);
    if (i && best?.seen && took > best.ms * 3) break;
  }
  return { seen, ms };
}
// Somebody standing, drawn simply: with nobody in the picture only half of the work is done.
function figure() {
  const canvas = new OffscreenCanvas(256, 256), c = canvas.getContext('2d');
  const line = (colour, width, ...at) => { c.strokeStyle = colour; c.lineWidth = width; c.beginPath(); at.forEach(([x, y]) => c.lineTo(x, y)); c.stroke(); };
  const oval = (colour, ...at) => { c.fillStyle = colour; c.beginPath(); c.ellipse(...at, 0, 0, 7); c.fill(); };
  c.lineCap = c.lineJoin = 'round';
  c.fillStyle = '#ccd'; c.fillRect(0, 0, 256, 256);
  line('#223', 17, [118, 140], [114, 185], [112, 232]); line('#223', 17, [138, 140], [142, 185], [144, 232]);  // legs
  line('#a33', 34, [120, 84], [136, 84], [134, 134], [122, 134], [120, 84]);
  line('#c96', 11, [106, 82], [92, 112], [88, 142]); line('#c96', 11, [150, 82], [164, 112], [168, 142]);  // arms
  line('#c96', 13, [128, 62], [128, 70]);
  oval('#c96', 128, 44, 14, 18); oval('#321', 128, 32, 15, 9);
  c.fillRect(121, 42, 4, 3); c.fillRect(131, 42, 4, 3); c.fillRect(123, 53, 10, 2);
  return canvas;
}

self.onmessage = async ({ data: m }) => {
  try {
    if (m.t === 'load') {
      return self.postMessage({ id: m.id, ok: true, ...await load() });
    }
    // Each picture must be later than the one before. Back to an earlier place in the video, or on to another:
    // carry on a second later, so that it is not taken for the next moment of the same movement.
    let at = Math.round(m.at + shift);
    if (at <= last) { shift += last + 1000 - at; at = last + 1000; }
    last = at;
    let marks;
    try { marks = landmarker.detectForVideo(m.image, last).landmarks?.[0] ?? null; } finally { m.image.close(); }
    self.postMessage({ id: m.id, ok: true, marks: marks && marks.map(p => [p.x, p.y, p.visibility ?? 0]) });
  } catch (e) {
    self.postMessage({ id: m.id, ok: false, error: String(e?.message ?? e) });
  }
};
