// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Peer-to-peer WebRTC voice chat and optional live camera view sharing.
//
// Zero media ever touches the Darts S.A.M server: the host only relays tiny
// SDP/ICE signaling messages over /ws (server/rooms.py). Both microphone and
// camera are strictly opt-in, use Perfect Negotiation for glare-free signaling,
// and tear down cleanly when leaving a room, rematching, or signing out.

import { t } from './i18n.js';

export const DEFAULT_ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

const MULTICAM_POLL_MS = 1000;
const MULTICAM_MAX_FAILS = 3;
const SPEAKING_POLL_MS = 150;
const SPEAKING_RMS_THRESHOLD = 0.03;

function defaultNarrowPortrait() {
  const w = globalThis.innerWidth ?? 1024;
  const h = globalThis.innerHeight ?? 768;
  return w < 480 && h > w;
}

function mapMediaError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return t('Microphone or camera permission was denied. Allow it in your browser\'s settings, then press the button again.');
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return t('No microphone or camera was found on this device.');
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return t('The camera is already in use. Close the other app using it, then press the button again.');
  }
  return t('Could not access microphone or camera.');
}

function computeRms(analyser, buf) {
  analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const v = (buf[i] - 128) / 128;
    sum += v * v;
  }
  return Math.sqrt(sum / buf.length);
}

export function createRtcManager({
  online,
  getAccountId = () => null,
  getIceServers = () => DEFAULT_ICE_SERVERS,
  hasMultiCam = () => false,
  onChange = () => {},
  onSpeaking = () => {},
  mediaDevices = globalThis.navigator?.mediaDevices ?? null,
  RTCPeerConnectionCtor = globalThis.RTCPeerConnection ?? null,
  AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext ?? null,
  fetchFn = globalThis.fetch ? (...a) => globalThis.fetch(...a) : null,
  createCanvas = null,
  isSecureContext = globalThis.isSecureContext ?? true,
  doc = globalThis.document ?? null,
  multicamPollMs = MULTICAM_POLL_MS,
  speakingPollMs = SPEAKING_POLL_MS,
} = {}) {
  let activeRoomId = null;
  let roomMemberIds = new Set();
  let awayIds = new Set();  // members whose line is down: nothing sent now would reach them
  let apartIds = new Set();  // members with a block between us (rooms.blocked): no connection to them again in this room

  let localAudioStream = null;
  let localAudioTrack = null;
  let localAudio = false;
  let localMuted = false;
  let localSpeaking = false;

  let localVideoStream = null;
  let localVideoTrack = null;
  let localVideo = false;
  let localSource = 'none'; // 'none' | 'cam' | 'multicam'
  let camWanted = null;  // which camera to open: {facingMode} or {deviceId} (null: the browser's choice)
  let camCount = 0;  // cameras on this device, known once one has been allowed

  let remoteAudioMuted = false;
  let autoplayBlocked = false;
  let remoteVideoCollapsed = defaultNarrowPortrait();
  let error = '';

  const peers = new Map(); // accountId -> peer record

  // Multi-Cam canvas polling state
  let multicamRun = 0;
  let multicamTimer = 0;
  let multicamVisHandler = null;
  let multicamCamId = null;
  let multicamCanvas = null;
  let multicamCtx = null;
  let multicamFails = 0;

  // Speaking-level audio analysis
  let audioCtx = null;
  let localAnalyser = null;
  let localAnalyserSource = null;
  let speakingTimer = 0;

  const isSupported = () => typeof RTCPeerConnectionCtor === 'function';

  function notifyChange() {
    onChange?.();
  }

  function iceServersList() {
    const configured = getIceServers?.();
    return Array.isArray(configured) && configured.length ? configured : DEFAULT_ICE_SERVERS;
  }

  function ensureAudioHost() {
    if (!doc?.body) return null;
    let host = doc.getElementById?.('rtc-audio-host') ?? null;
    if (!host && doc.createElement) {
      host = doc.createElement('div');
      host.id = 'rtc-audio-host';
      host.setAttribute?.('aria-hidden', 'true');
      if (host.style) host.style.display = 'none';
      doc.body.appendChild?.(host);
    }
    return host;
  }

  function ensureAudioContext() {
    if (!AudioContextCtor) return null;
    if (!audioCtx) {
      try {
        audioCtx = new AudioContextCtor();
      } catch {
        audioCtx = null;
      }
    }
    if (audioCtx?.state === 'suspended') {
      try { audioCtx.resume?.()?.catch?.(() => {}); } catch { /* ignore */ }
    }
    return audioCtx;
  }

  function attachAnalyser(stream) {
    if (!stream) return null;
    const ctx = ensureAudioContext();
    if (!ctx || typeof ctx.createMediaStreamSource !== 'function' || typeof ctx.createAnalyser !== 'function') return null;
    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      return { source, analyser, buf: new Uint8Array(analyser.fftSize) };
    } catch {
      return null;
    }
  }

  function detachLocalAnalyser() {
    try { localAnalyserSource?.disconnect?.(); } catch { /* ignore */ }
    localAnalyserSource = null;
    localAnalyser = null;
    localSpeaking = false;
  }

  function syncSpeakingLoop() {
    const needLocal = localAudio && !localMuted && !!localAnalyser;
    let needRemote = false;
    for (const p of peers.values()) {
      if (p.analyser) { needRemote = true; break; }
    }
    if (!needLocal && !needRemote) {
      if (speakingTimer) {
        clearInterval(speakingTimer);
        speakingTimer = 0;
      }
      return;
    }
    if (speakingTimer) return;
    speakingTimer = setInterval(() => {
      let changed = false;
      const nextLocal = localAudio && !localMuted && localAnalyser
        ? computeRms(localAnalyser.analyser, localAnalyser.buf) > SPEAKING_RMS_THRESHOLD
        : false;
      if (nextLocal !== localSpeaking) {
        localSpeaking = nextLocal;
        changed = true;
      }
      for (const p of peers.values()) {
        const nextPeer = p.audio && p.analyser
          ? computeRms(p.analyser.analyser, p.analyser.buf) > SPEAKING_RMS_THRESHOLD
          : false;
        if (nextPeer !== p.speaking) {
          p.speaking = nextPeer;
          changed = true;
        }
      }
      if (changed) onSpeaking?.();
    }, speakingPollMs);
  }

  function emitLocalState() {
    if (!activeRoomId) return;
    online?.sendRtcState?.({
      audio: localAudio,
      video: localVideo,
      source: localVideo ? localSource : 'none',
    });
  }

  function ensurePeer(peerId) {
    let p = peers.get(peerId);
    if (!p) {
      const myId = getAccountId?.() ?? '';
      p = {
        accountId: peerId,
        audio: false,
        video: false,
        source: 'none',
        speaking: false,
        connectionState: 'new',
        pc: null,
        polite: String(myId) < String(peerId),
        makingOffer: false,
        ignoreOffer: false,
        isSettingRemoteAnswerPending: false,
        pendingCandidates: [],
        remoteStream: null,
        audioEl: null,
        audioSender: null,
        videoSender: null,
        analyser: null,
      };
      peers.set(peerId, p);
    }
    return p;
  }

  function shouldConnectPeer(p) {
    if (!activeRoomId || !isSupported() || awayIds.has(p.accountId) || apartIds.has(p.accountId)) return false;
    return !!(localAudio || localVideo || p.audio || p.video);
  }

  function closePeerConnection(p) {
    if (p.analyser) {
      try { p.analyser.source?.disconnect?.(); } catch { /* ignore */ }
      p.analyser = null;
    }
    p.speaking = false;
    if (p.audioEl) {
      try {
        p.audioEl.pause?.();
        p.audioEl.srcObject = null;
        p.audioEl.remove?.();
      } catch { /* ignore */ }
      p.audioEl = null;
    }
    if (p.pc) {
      try {
        p.pc.onicecandidate = null;
        p.pc.onnegotiationneeded = null;
        p.pc.ontrack = null;
        p.pc.oniceconnectionstatechange = null;
        p.pc.onconnectionstatechange = null;
        p.pc.close?.();
      } catch { /* ignore */ }
      p.pc = null;
    }
    p.audioSender = null;
    p.videoSender = null;
    p.remoteStream = null;
    p.pendingCandidates = [];
    p.makingOffer = false;
    p.ignoreOffer = false;
    p.isSettingRemoteAnswerPending = false;
    p.connectionState = 'new';
    syncSpeakingLoop();
  }

  function attachRemoteAudio(p, stream) {
    const host = ensureAudioHost();
    if (!p.audioEl && doc?.createElement) {
      const el = doc.createElement('audio');
      el.autoplay = true;
      el.playsInline = true;
      el.muted = remoteAudioMuted;
      el.dataset.rtcAudioPeer = p.accountId;
      host?.appendChild?.(el);
      p.audioEl = el;
    }
    if (p.audioEl) {
      p.audioEl.muted = remoteAudioMuted;
      if (p.audioEl.srcObject !== stream) p.audioEl.srcObject = stream;
      const playRes = p.audioEl.play?.();
      if (playRes && typeof playRes.catch === 'function') {
        playRes.then(() => {
          if (autoplayBlocked) {
            autoplayBlocked = false;
            notifyChange();
          }
        }).catch(() => {
          autoplayBlocked = true;
          notifyChange();
        });
      }
    }
    if (!p.analyser) {
      p.analyser = attachAnalyser(stream);
      syncSpeakingLoop();
    }
  }

  async function sendOfferForPeer(p) {
    if (!p.pc) return;
    try {
      p.makingOffer = true;
      if (typeof p.pc.createOffer === 'function' && p.pc.setLocalDescription.length > 0) {
        const offer = await p.pc.createOffer();
        await p.pc.setLocalDescription(offer);
      } else {
        await p.pc.setLocalDescription();
      }
      if (p.pc?.localDescription?.sdp) {
        online?.sendRtcOffer?.(p.accountId, p.pc.localDescription.sdp);
      }
    } catch {
      // Negotiation errors are handled on state changes
    } finally {
      p.makingOffer = false;
    }
  }

  function ensurePeerConnection(peerId) {
    const p = ensurePeer(peerId);
    if (p.pc || !isSupported() || !activeRoomId || apartIds.has(peerId)) return p.pc;
    const myId = getAccountId?.() ?? '';
    p.polite = String(myId) < String(peerId);

    const pc = new RTCPeerConnectionCtor({ iceServers: iceServersList() });
    p.pc = pc;

    pc.onicecandidate = e => {
      if (!e?.candidate || !activeRoomId) return;
      online?.sendRtcIce?.(peerId, {
        candidate: e.candidate.candidate ?? '',
        sdpMid: e.candidate.sdpMid ?? null,
        sdpMLineIndex: e.candidate.sdpMLineIndex ?? null,
      });
    };

    pc.onnegotiationneeded = () => {
      sendOfferForPeer(p);
    };

    pc.ontrack = e => {
      const stream = e.streams?.[0] ?? p.remoteStream ?? (globalThis.MediaStream ? new globalThis.MediaStream() : { tracks: [] });
      if (!e.streams?.[0] && e.track && typeof stream.addTrack === 'function') {
        stream.addTrack(e.track);
      }
      p.remoteStream = stream;
      if (e.track?.kind === 'audio') {
        attachRemoteAudio(p, stream);
      }
      notifyChange();
    };

    const onConnState = () => {
      p.connectionState = pc.connectionState || pc.iceConnectionState || 'new';
      if (pc.iceConnectionState === 'failed' || pc.connectionState === 'failed') {
        error = t('Couldn\'t connect voice and video. The match carries on.');
      }
      notifyChange();
    };
    pc.oniceconnectionstatechange = onConnState;
    pc.onconnectionstatechange = onConnState;

    if (localAudioTrack && localAudioStream) {
      p.audioSender = pc.addTrack(localAudioTrack, localAudioStream);
    }
    if (localVideoTrack && localVideoStream) {
      p.videoSender = pc.addTrack(localVideoTrack, localVideoStream);
    }
    return pc;
  }

  async function flushPendingCandidates(p) {
    if (!p.pc || !p.pendingCandidates.length) return;
    const queued = p.pendingCandidates.splice(0);
    for (const c of queued) {
      try {
        await p.pc.addIceCandidate(c);
      } catch {
        // Ignore stale candidates after renegotiation
      }
    }
  }

  function syncLocalTracksToPeers() {
    for (const peerId of roomMemberIds) {
      const p = ensurePeer(peerId);
      if (!shouldConnectPeer(p)) {
        if (p.pc) closePeerConnection(p);
        continue;
      }
      const pc = ensurePeerConnection(peerId);
      if (!pc) continue;

      // Audio track sync
      if (localAudioTrack && localAudioStream) {
        if (p.audioSender) {
          p.audioSender.replaceTrack?.(localAudioTrack)?.catch?.(() => {});
        } else {
          p.audioSender = pc.addTrack(localAudioTrack, localAudioStream);
        }
      } else if (p.audioSender) {
        try { pc.removeTrack?.(p.audioSender); } catch { /* ignore */ }
        p.audioSender = null;
      }

      // Video track sync
      if (localVideoTrack && localVideoStream) {
        if (p.videoSender) {
          p.videoSender.replaceTrack?.(localVideoTrack)?.catch?.(() => {});
        } else {
          p.videoSender = pc.addTrack(localVideoTrack, localVideoStream);
        }
      } else if (p.videoSender) {
        try { pc.removeTrack?.(p.videoSender); } catch { /* ignore */ }
        p.videoSender = null;
      }
    }
  }

  function stopMultiCamLoop() {
    multicamRun += 1;
    if (multicamTimer) {
      clearTimeout(multicamTimer);
      multicamTimer = 0;
    }
    if (multicamVisHandler && doc?.removeEventListener) {
      doc.removeEventListener('visibilitychange', multicamVisHandler);
    }
    multicamVisHandler = null;
    multicamCamId = null;
    multicamCanvas = null;
    multicamCtx = null;
    multicamFails = 0;
  }

  function stopStreamTracks(stream, track = null) {
    if (track) {
      try { track.stop?.(); } catch { /* ignore */ }
    }
    for (const tr of stream?.getTracks?.() ?? []) {
      try { tr.stop?.(); } catch { /* ignore */ }
    }
  }

  function stopLocalAudio({ emit = true } = {}) {
    detachLocalAnalyser();
    stopStreamTracks(localAudioStream, localAudioTrack);
    localAudioTrack = null;
    localAudioStream = null;
    localAudio = false;
    localMuted = false;
    syncLocalTracksToPeers();
    syncSpeakingLoop();
    if (emit) emitLocalState();
  }

  function stopLocalVideo({ emit = true, errorMsg = null } = {}) {
    stopMultiCamLoop();
    stopStreamTracks(localVideoStream, localVideoTrack);
    localVideoTrack = null;
    localVideoStream = null;
    localVideo = false;
    localSource = 'none';
    if (errorMsg != null) error = errorMsg;
    syncLocalTracksToPeers();
    if (emit) emitLocalState();
  }

  async function drawSnapshotToCanvas(res, ctx, width, height) {
    if (!ctx || typeof ctx.drawImage !== 'function') return;
    if (typeof res.blob !== 'function') return;
    const blob = await res.blob();
    if (!blob) return;
    if (typeof globalThis.createImageBitmap === 'function') {
      const bmp = await globalThis.createImageBitmap(blob);
      try {
        ctx.drawImage(bmp, 0, 0, width, height);
      } finally {
        bmp.close?.();
      }
      return;
    }
    if (typeof globalThis.Image === 'function' && globalThis.URL?.createObjectURL) {
      const url = globalThis.URL.createObjectURL(blob);
      try {
        await new Promise((resolve, reject) => {
          const img = new globalThis.Image();
          img.onload = () => { ctx.drawImage(img, 0, 0, width, height); resolve(); };
          img.onerror = reject;
          img.src = url;
        });
      } finally {
        globalThis.URL.revokeObjectURL(url);
      }
    }
  }

  function scheduleMultiCamTick(run) {
    if (run !== multicamRun) return;
    if (doc?.hidden) return;
    multicamTimer = setTimeout(() => pollMultiCamFrame(run), multicamPollMs);
  }

  async function pollMultiCamFrame(run) {
    if (run !== multicamRun) return;
    if (doc?.hidden) return;
    try {
      const url = `/api/cameras/${encodeURIComponent(multicamCamId)}/snapshot.jpg?overlay=0&t=${Date.now()}`;
      const res = await fetchFn(url, { cache: 'no-store' });
      if (run !== multicamRun) return;
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? 0}`);
      multicamFails = 0;
      await drawSnapshotToCanvas(res, multicamCtx, multicamCanvas.width, multicamCanvas.height);
      if (run !== multicamRun) return;
      scheduleMultiCamTick(run);
    } catch {
      if (run !== multicamRun) return;
      multicamFails += 1;
      if (multicamFails >= MULTICAM_MAX_FAILS) {
        stopLocalVideo({ emit: true, errorMsg: t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.') });
        notifyChange();
        return;
      }
      scheduleMultiCamTick(run);
    }
  }

  async function acquireMultiCamStream() {
    if (!hasMultiCam?.() || typeof fetchFn !== 'function') {
      error = t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
      return null;
    }
    let status;
    try {
      const res = await fetchFn('/api/status', { cache: 'no-store' });
      if (!res?.ok) throw new Error('status failed');
      status = await res.json();
    } catch {
      error = t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
      return null;
    }
    const cams = Array.isArray(status?.cameras) ? status.cameras : [];
    const chosen = cams.find(c => c?.ok) ?? cams[0] ?? null;
    const camId = chosen?.id ?? chosen?.index ?? (chosen != null ? 0 : null);
    if (chosen == null || camId == null) {
      error = t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
      return null;
    }
    const canvas = createCanvas
      ? createCanvas(640, 360)
      : (() => {
        if (!doc?.createElement) return null;
        const c = doc.createElement('canvas');
        c.width = 640;
        c.height = 360;
        return c;
      })();
    if (!canvas || typeof canvas.captureStream !== 'function') {
      error = t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
      return null;
    }
    const stream = canvas.captureStream(1);
    const track = stream?.getVideoTracks?.()?.[0] ?? null;
    if (!track) {
      error = t('The board camera\'s picture isn\'t available. Check it on the Cameras screen, then press the button again.');
      return null;
    }
    stopMultiCamLoop();
    const run = multicamRun;
    multicamCamId = camId;
    multicamCanvas = canvas;
    multicamCtx = canvas.getContext?.('2d') ?? null;
    multicamFails = 0;
    if (doc?.addEventListener) {
      multicamVisHandler = () => {
        if (run !== multicamRun) return;
        if (doc.hidden) {
          if (multicamTimer) { clearTimeout(multicamTimer); multicamTimer = 0; }
        } else if (!multicamTimer) {
          pollMultiCamFrame(run);
        }
      };
      doc.addEventListener('visibilitychange', multicamVisHandler);
    }
    // Kick off first frame immediately (if visible)
    if (!doc?.hidden) pollMultiCamFrame(run);
    return { stream, track };
  }

  async function acquireWebcamStream() {
    if (!isSecureContext || typeof mediaDevices?.getUserMedia !== 'function') {
      error = t('Voice and camera require a secure (HTTPS) connection.');
      return null;
    }
    try {
      const stream = await mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 15, max: 24 }, ...camWanted },
      });
      const track = stream?.getVideoTracks?.()?.[0] ?? null;
      if (!track) {
        error = t('No microphone or camera was found on this device.');
        return null;
      }
      try { camCount = (await mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').length; } catch { camCount = 1; }
      return { stream, track };
    } catch (err) {
      error = mapMediaError(err);
      return null;
    }
  }

  async function toggleMic() {
    error = '';
    if (localAudio) {
      stopLocalAudio({ emit: true });
      notifyChange();
      return false;
    }
    const startRoomId = activeRoomId;
    if (!startRoomId) return false;
    if (!isSupported()) {
      error = t('Voice and camera require a secure (HTTPS) connection.');
      notifyChange();
      return false;
    }
    if (!isSecureContext || typeof mediaDevices?.getUserMedia !== 'function') {
      error = t('Voice and camera require a secure (HTTPS) connection.');
      notifyChange();
      return false;
    }
    try {
      const stream = await mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const track = stream?.getAudioTracks?.()?.[0] ?? null;
      if (!activeRoomId || activeRoomId !== startRoomId) {
        stopStreamTracks(stream, track);
        return false;
      }
      if (!track) {
        stopStreamTracks(stream);
        error = t('No microphone or camera was found on this device.');
        notifyChange();
        return false;
      }
      localAudioStream = stream;
      localAudioTrack = track;
      localAudio = true;
      localMuted = false;
      localAnalyser = attachAnalyser(stream);
      localAnalyserSource = localAnalyser?.source ?? null;
      syncLocalTracksToPeers();
      syncSpeakingLoop();
      emitLocalState();
      notifyChange();
      return true;
    } catch (err) {
      if (!activeRoomId || activeRoomId !== startRoomId) return false;
      error = mapMediaError(err);
      notifyChange();
      return false;
    }
  }

  function toggleMute() {
    if (!localAudio || !localAudioTrack) return false;
    localMuted = !localMuted;
    localAudioTrack.enabled = !localMuted;
    if (localMuted) localSpeaking = false;
    syncSpeakingLoop();
    notifyChange();
    return localMuted;
  }

  function toggleRemoteAudioMuted() {
    remoteAudioMuted = !remoteAudioMuted;
    for (const p of peers.values()) {
      if (p.audioEl) p.audioEl.muted = remoteAudioMuted;
    }
    notifyChange();
    return remoteAudioMuted;
  }

  async function retryAutoplay() {
    let anyBlocked = false;
    for (const p of peers.values()) {
      if (!p.audioEl) continue;
      p.audioEl.muted = remoteAudioMuted;
      try {
        await p.audioEl.play?.();
      } catch {
        anyBlocked = true;
      }
    }
    autoplayBlocked = anyBlocked;
    notifyChange();
    return !anyBlocked;
  }

  // The next of this device's cameras. The one in use is stopped first: a phone rarely opens two.
  async function otherCamera() {
    if (!localVideo || localSource !== 'cam') return false;
    const now = localVideoTrack?.getSettings?.().deviceId;
    const all = (await mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
    if (all.length < 2) return false;
    const next = all[(all.findIndex(d => d.deviceId === now) + 1) % all.length];
    stopLocalVideo({ emit: true });
    camWanted = { deviceId: { exact: next.deviceId } };
    return toggleCamera('cam');
  }

  // Pictures received from a member so far. Standing still, nothing arrives, whatever the connection says of itself.
  async function framesFrom(peerId) {
    const pc = peers.get(peerId)?.pc;
    if (!pc?.getStats) return 0;
    let frames = 0;
    try {
      (await pc.getStats()).forEach(s => { if (s.type === 'inbound-rtp' && s.kind === 'video') frames += s.framesReceived ?? 0; });
    } catch { /* just closed */ }
    return frames;
  }

  // Look for another way through to a member, on the connection there is.
  function retryPeer(peerId) {
    error = '';
    const pc = peers.get(peerId)?.pc;
    if (pc) { try { pc.restartIce?.(); } catch { /* closed */ } } else if (roomMemberIds.has(peerId)) syncLocalTracksToPeers();
    notifyChange();
  }

  // This device's own line to the server came back: the server has forgotten what is on here, and what was
  // said between the two devices meanwhile is lost.
  function lineBack() {
    if (!activeRoomId) return;
    for (const p of peers.values()) closePeerConnection(p);
    if (localAudio || localVideo) emitLocalState();
    syncLocalTracksToPeers();
  }

  // rear: for a board, ask for the camera on a phone's back
  async function toggleCamera(preferredSource = 'cam', { rear = false } = {}) {
    error = '';
    if (rear) camWanted ??= { facingMode: { ideal: 'environment' } };
    const target = preferredSource === 'multicam' ? 'multicam' : 'cam';
    if (localVideo && localSource === target) {
      stopLocalVideo({ emit: true });
      notifyChange();
      return false;
    }
    if (localVideo && localSource !== target) {
      return switchCameraSource(target);
    }
    const startRoomId = activeRoomId;
    if (!startRoomId) return false;
    if (!isSupported()) {
      error = t('Voice and camera require a secure (HTTPS) connection.');
      notifyChange();
      return false;
    }
    const acquired = target === 'multicam' ? await acquireMultiCamStream() : await acquireWebcamStream();
    if (!activeRoomId || activeRoomId !== startRoomId) {
      if (target === 'multicam') stopMultiCamLoop();
      if (acquired) stopStreamTracks(acquired.stream, acquired.track);
      error = '';
      return false;
    }
    if (!acquired) {
      notifyChange();
      return false;
    }
    localVideoStream = acquired.stream;
    localVideoTrack = acquired.track;
    localVideo = true;
    localSource = target;
    syncLocalTracksToPeers();
    emitLocalState();
    notifyChange();
    return true;
  }

  async function switchCameraSource(source) {
    error = '';
    const target = source === 'multicam' ? 'multicam' : 'cam';
    if (!localVideo) return toggleCamera(target);
    if (localSource === target) return true;
    const startRoomId = activeRoomId;
    if (!startRoomId) return false;
    const acquired = target === 'multicam' ? await acquireMultiCamStream() : await acquireWebcamStream();
    if (!activeRoomId || activeRoomId !== startRoomId) {
      if (target === 'multicam') stopMultiCamLoop();
      if (acquired) stopStreamTracks(acquired.stream, acquired.track);
      error = '';
      return false;
    }
    if (!acquired) {
      notifyChange();
      return false;
    }
    if (localSource === 'multicam' && target !== 'multicam') {
      stopMultiCamLoop();
    }
    const oldTrack = localVideoTrack;
    const oldStream = localVideoStream;
    localVideoStream = acquired.stream;
    localVideoTrack = acquired.track;
    localSource = target;
    for (const p of peers.values()) {
      if (p.videoSender && typeof p.videoSender.replaceTrack === 'function') {
        try { await p.videoSender.replaceTrack(localVideoTrack); } catch { /* ignore */ }
      } else if (p.pc && shouldConnectPeer(p)) {
        p.videoSender = p.pc.addTrack(localVideoTrack, localVideoStream);
      }
    }
    stopStreamTracks(oldStream, oldTrack);
    emitLocalState();
    notifyChange();
    return true;
  }

  function toggleRemoteVideoCollapsed() {
    remoteVideoCollapsed = !remoteVideoCollapsed;
    notifyChange();
    return remoteVideoCollapsed;
  }

  function handlePeerState(msg) {
    if (!msg || !activeRoomId) return;
    if (msg.roomId && msg.roomId !== activeRoomId) return;
    const fromId = msg.fromAccountId;
    const myId = getAccountId?.() ?? null;
    if (!fromId || fromId === myId) return;
    roomMemberIds.add(fromId);
    if (msg.apart) apartIds.add(fromId);  // what is up goes straight from device to device: only closing it here stops it
    const p = ensurePeer(fromId);
    p.audio = !!msg.audio;
    p.video = !!msg.video;
    p.source = msg.video ? (msg.source || 'cam') : 'none';
    if (!p.audio) p.speaking = false;
    if (shouldConnectPeer(p)) {
      ensurePeerConnection(fromId);
    } else if (p.pc) {
      closePeerConnection(p);
    }
    notifyChange();
  }

  async function handleSignal(msg) {
    if (!msg || !activeRoomId || !isSupported()) return;
    if (msg.roomId && msg.roomId !== activeRoomId) return;
    const fromId = msg.fromAccountId;
    const myId = getAccountId?.() ?? null;
    if (!fromId || fromId === myId) return;
    roomMemberIds.add(fromId);
    const p = ensurePeer(fromId);
    let pc = ensurePeerConnection(fromId);
    if (!pc) return;

    if (msg.type === 'room.rtc.offer' || msg.type === 'room.rtc.answer') {
      const description = {
        type: msg.type === 'room.rtc.offer' ? 'offer' : 'answer',
        sdp: msg.sdp,
      };
      const readyForOffer = !p.makingOffer && (pc.signalingState === 'stable' || p.isSettingRemoteAnswerPending);
      const offerCollision = description.type === 'offer' && !readyForOffer;
      p.ignoreOffer = !p.polite && offerCollision;
      if (p.ignoreOffer) return;

      p.isSettingRemoteAnswerPending = description.type === 'answer';
      try {
        if (offerCollision && p.polite && pc.signalingState !== 'stable') {
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription(description);
      } catch (e) {
        // The other app was opened again: its offer doesn't fit the old connection, so a new one takes it.
        if (description.type !== 'offer' || p.pc !== pc) throw e;
        closePeerConnection(p);
        pc = ensurePeerConnection(fromId);
        await pc.setRemoteDescription(description);
      } finally {
        p.isSettingRemoteAnswerPending = false;
      }
      await flushPendingCandidates(p);
      if (description.type === 'offer') {
        if (typeof pc.createAnswer === 'function' && pc.setLocalDescription.length > 0) {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
        } else {
          await pc.setLocalDescription();
        }
        if (pc.localDescription?.sdp) {
          online?.sendRtcAnswer?.(fromId, pc.localDescription.sdp);
        }
      }
      return;
    }

    if (msg.type === 'room.rtc.ice') {
      if (p.ignoreOffer) return;
      if (!pc.remoteDescription) {
        p.pendingCandidates.push(msg.candidate);
        return;
      }
      try {
        await pc.addIceCandidate(msg.candidate);
      } catch {
        // Ignore late ICE candidates
      }
    }
  }

  function syncRoom(room) {
    if (!room || !room.id) {
      if (activeRoomId !== null || localAudio || localVideo || peers.size > 0) {
        teardown();
      }
      activeRoomId = null;
      roomMemberIds = new Set();
      awayIds = new Set();
      apartIds = new Set();
      camWanted = null;
      return;
    }
    if (activeRoomId !== null && activeRoomId !== room.id) {
      teardown();
      apartIds = new Set();
    }
    activeRoomId = room.id;
    const myId = getAccountId?.() ?? null;
    const nextMembers = new Set();
    for (const seat of room.seats ?? []) {
      const cid = seat?.controllerAccountId;
      if (cid && cid !== myId) nextMembers.add(cid);
    }
    roomMemberIds = nextMembers;
    awayIds = new Set((room.seats ?? []).filter(s => s?.connected === false).map(s => s.controllerAccountId));
    for (const p of peers.values()) if (awayIds.has(p.accountId) && p.pc) closePeerConnection(p);

    // Remove peers who left the room
    for (const [aid, p] of listEntries(peers)) {
      if (!nextMembers.has(aid)) {
        closePeerConnection(p);
        peers.delete(aid);
      }
    }

    // Hydrate from room.rtcPeers snapshot and connect newly joined members when local media is active
    const snapshot = room.rtcPeers && typeof room.rtcPeers === 'object' ? room.rtcPeers : {};
    for (const aid of nextMembers) {
      const st = snapshot[aid];
      if (st) {
        const p = ensurePeer(aid);
        p.audio = !!st.audio;
        p.video = !!st.video;
        p.source = st.video ? (st.source || 'cam') : 'none';
        if (shouldConnectPeer(p)) ensurePeerConnection(aid);
      } else if (peers.has(aid)) {
        const p = peers.get(aid);
        p.audio = false;
        p.video = false;
        p.source = 'none';
        if (shouldConnectPeer(p)) ensurePeerConnection(aid);
        else if (p.pc) closePeerConnection(p);
      } else if (localAudio || localVideo) {
        const p = ensurePeer(aid);
        if (shouldConnectPeer(p)) ensurePeerConnection(aid);
      }
    }
  }

  function teardown() {
    stopLocalAudio({ emit: false });
    stopLocalVideo({ emit: false });
    if (speakingTimer) {
      clearInterval(speakingTimer);
      speakingTimer = 0;
    }
    for (const p of peers.values()) {
      closePeerConnection(p);
    }
    peers.clear();
    autoplayBlocked = false;
    error = '';
    activeRoomId = null;
    roomMemberIds = new Set();
    notifyChange();
  }

  function attachVideos(rootEl) {
    if (!rootEl?.querySelectorAll) return;
    const remoteEls = rootEl.querySelectorAll('video[data-rtc-peer]');
    for (const el of remoteEls) {
      const peerId = el.dataset?.rtcPeer;
      const p = peerId ? peers.get(peerId) : null;
      const stream = p?.remoteStream ?? null;
      el.muted = true; // Audio is routed through #rtc-audio-host
      el.playsInline = true;
      if (el.srcObject !== stream) el.srcObject = stream;
      if (stream) el.play?.()?.catch?.(() => {});
    }
    const selfEls = rootEl.querySelectorAll('video[data-rtc-self]');
    for (const el of selfEls) {
      el.muted = true;
      el.playsInline = true;
      if (el.srcObject !== localVideoStream) el.srcObject = localVideoStream;
      if (localVideoStream) el.play?.()?.catch?.(() => {});
    }
  }

  function syncSpeakingDom(rootEl) {
    if (!rootEl?.querySelectorAll) return;
    const myId = getAccountId?.() ?? null;
    const nodes = rootEl.querySelectorAll('[data-rtc-speak]');
    for (const el of nodes) {
      const aid = el.dataset?.rtcSpeak;
      const active = aid && aid === myId
        ? (localAudio && !localMuted && localSpeaking)
        : !!(aid && peers.get(aid)?.speaking);
      el.classList?.toggle?.('speaking', active);
    }
  }

  function clearError() {
    error = '';
    notifyChange();
  }

  return {
    get supported() { return isSupported(); },
    get localState() {
      return {
        audio: localAudio,
        muted: localMuted,
        video: localVideo,
        source: localSource,
        speaking: localAudio && !localMuted && localSpeaking,
      };
    },
    get peers() {
      const out = {};
      for (const [aid, p] of peers.entries()) {
        out[aid] = {
          accountId: aid,
          audio: p.audio,
          video: p.video,
          source: p.source,
          speaking: p.speaking,
          connectionState: p.connectionState,
          hasStream: !!p.remoteStream,
        };
      }
      return out;
    },
    get remoteAudioMuted() { return remoteAudioMuted; },
    get autoplayBlocked() { return autoplayBlocked; },
    get remoteVideoCollapsed() { return remoteVideoCollapsed; },
    get error() { return error; },
    toggleMic,
    toggleMute,
    toggleRemoteAudioMuted,
    retryAutoplay,
    get cameras() { return camCount; },
    toggleCamera,
    otherCamera,
    framesFrom,
    retryPeer,
    lineBack,
    switchCameraSource,
    toggleRemoteVideoCollapsed,
    handleSignal,
    handlePeerState,
    syncRoom,
    attachVideos,
    syncSpeakingDom,
    clearError,
    teardown,
  };
}

function listEntries(map) {
  return [...map.entries()];
}
