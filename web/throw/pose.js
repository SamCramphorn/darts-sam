// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw analyser's one way to a pose engine, so that it can be swapped, or
// stood in for in a test:
//   createPose() -> { ready, detect(source, tMs) -> { points: { name: {x, y, score} } } | null, close() }
// x and y are in the source's own pixels.
export const MARKS = { nose: 0, leftEar: 7, rightEar: 8, leftShoulder: 11, rightShoulder: 12, leftElbow: 13, rightElbow: 14,
  leftWrist: 15, rightWrist: 16, leftIndex: 19, rightIndex: 20, leftHip: 23, rightHip: 24, leftKnee: 25, rightKnee: 26,
  leftAnkle: 27, rightAnkle: 28 };
const LONG_SIDE = 512;  // the model looks at 256 x 256 of it: more only costs time

export const sizeOf = s => [s.videoWidth || s.naturalWidth || s.width || 0, s.videoHeight || s.naturalHeight || s.height || 0];

export function toPoints(marks, w, h) {
  if (!marks) return null;
  const points = {};
  for (const [name, i] of Object.entries(MARKS)) if (marks[i]) points[name] = { x: marks[i][0] * w, y: marks[i][1] * h, score: marks[i][2] };
  return { points };
}

export function createPose({ worker = () => new Worker('/throw/pose-worker.js', { type: 'module' }), bitmap = (...a) => createImageBitmap(...a) } = {}) {
  const w = worker(), waiting = new Map();
  let id = 0, dead = null;
  const fail = why => { dead ??= new Error(why); for (const p of waiting.values()) p.reject(dead); waiting.clear(); };
  w.onmessage = ({ data: m }) => {
    const p = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.ok) p?.resolve(m); else p?.reject(new Error(m.error));
  };
  w.onerror = e => { e.preventDefault?.(); fail(e.message || 'the worker did not start'); };
  const call = (m, move = []) => new Promise((resolve, reject) => {
    if (dead) return reject(dead);
    waiting.set(++id, { resolve, reject });
    w.postMessage({ ...m, id }, move);
  });
  const ready = call({ t: 'load' });
  ready.catch(() => {});  // whoever waits for it hears of it
  return {
    ready,
    async detect(source, tMs) {
      await ready;
      const [sw, sh] = sizeOf(source);
      if (!sw || !sh) return null;
      const k = Math.min(1, LONG_SIDE / Math.max(sw, sh));
      const image = await bitmap(source, { resizeWidth: Math.round(sw * k), resizeHeight: Math.round(sh * k), resizeQuality: 'low' });
      return toPoints((await call({ t: 'detect', image, at: tMs }, [image])).marks, sw, sh);
    },
    close() { fail('closed'); w.terminate(); },
  };
}
