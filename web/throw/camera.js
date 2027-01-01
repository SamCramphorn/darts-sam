// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The throw analyser's own camera: chosen for it, never one the board uses. The picture
// goes to a <video> on the page and to the pose worker, and nowhere else.

const why = e => (e?.name === 'NotAllowedError' || e?.name === 'SecurityError' ? 'denied' : e?.name === 'NotReadableError' || e?.name === 'AbortError' ? 'busy' : 'none');

export function createCamera({ nav = globalThis.navigator, secure = globalThis.isSecureContext } = {}) {
  let stream = null, recorder = null, lock = null, turn = 0;
  const camera = {
    possible: () => !!(secure && nav?.mediaDevices?.getUserMedia),
    get on() { return !!stream; },
    get recording() { return recorder?.state === 'recording'; },
    get id() { return stream?.getVideoTracks()[0]?.getSettings?.().deviceId ?? null; },
    get front() { return stream?.getVideoTracks()[0]?.getSettings?.().facingMode === 'user'; },
    // [{id, label}]; the browser gives no labels until one camera has been allowed.
    async list() {
      const all = await nav.mediaDevices.enumerateDevices().catch(() => []);
      return all.filter(d => d.kind === 'videoinput').map(d => ({ id: d.deviceId, label: d.label }));
    },
    // id: the one chosen, or null for the back camera. Throws an error whose `why` is 'denied', 'busy' or 'none'.
    async open(video, id = null, onLost = () => {}) {
      camera.close();
      const mine = ++turn;
      const want = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
      let got;
      try {
        got = await nav.mediaDevices.getUserMedia({ audio: false, video: id ? { ...want, deviceId: { exact: id } } : { ...want, facingMode: { ideal: 'environment' } } });
      } catch (e) { throw Object.assign(new Error('camera'), { why: why(e) }); }
      if (mine !== turn) { for (const t of got.getTracks()) t.stop(); return false; }  // closed again, or another chosen, meanwhile
      stream = got;
      got.getVideoTracks()[0]?.addEventListener('ended', () => { if (stream === got) { camera.close(); onLost(); } });
      video.srcObject = got;
      await video.play().catch(() => {});
      nav.wakeLock?.request('screen').then(l => { if (stream === got) lock = l; else l.release(); }).catch(() => {});
      return true;
    },
    // Held in memory by whoever stops it, and nowhere else.
    record() {
      const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => globalThis.MediaRecorder?.isTypeSupported(t));
      const parts = [], r = recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 5e6 });  // was 8e6: small enough for a browser to hold in memory
      r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
      r.start(1000);
      return { stop: () => new Promise(resolve => {
        const end = () => resolve(new Blob(parts, { type: (r.mimeType || 'video/webm').split(';')[0] }));
        if (r.state === 'inactive') return end();
        r.onstop = end;
        r.stop();
      }) };
    },
    close() {
      turn++;
      if (recorder?.state === 'recording') recorder.stop();
      recorder = null;
      for (const t of stream?.getTracks() ?? []) t.stop();
      stream = null;
      lock?.release().catch(() => {});
      lock = null;
    },
  };
  return camera;
}

// Follows a <video> that is playing: hands `pose` one picture at a time. Of those that come meanwhile the newest is taken
// as soon as it is done, not the next one to come: on a phone that needs a little over one picture's time for each, that
// is nearly twice as many a second. onPoints(points, t) for each. Answers a function that stops it.
export function follow(video, pose, onPoints, { now = () => performance.now(), onError = () => {} } = {}) {
  let on = true, busy = false, waiting = null, taken = -Infinity;
  const next = () => (video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick));
  function tick(_, shown) {
    if (!on) return;
    next();
    if (!video.videoWidth || shown?.presentationTime <= taken) return;  // on screen before the last one was taken: it was that one
    if (busy) waiting = now(); else look(now());
  }
  function look(t) {
    busy = true;
    waiting = null;
    taken = performance.now();
    pose.detect(video, t).then(r => { if (on) onPoints(r?.points ?? null, t); }, e => { if (on) { on = false; onError(e); } }).finally(() => { busy = false; if (on && waiting != null) look(waiting); });
  }
  next();
  return () => { on = false; };
}
