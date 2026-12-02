// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The caller's voice: the device's own, picking its most natural-sounding
// voice for the active language rather than whatever comes first. A device with
// no voices of its own (a server, most Linux PCs) stays quiet; the scores are still on screen.

import { getLang, localeFor, t } from './i18n.js';

// The device's voice broke, rather than being cut off or not yet allowed to speak.
const BROKEN = ['synthesis-unavailable', 'synthesis-failed', 'voice-unavailable', 'language-unavailable'];

// Voices that sound like a robot (eSpeak, old Mac voices) or are a joke (Zarvox,
// Bubbles). A browser often lists one of these first, and left to itself uses it.
const ROBOTIC = /espeak|\b(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|eddy|flo|fred|good news|grandma|grandpa|hysterical|jester|junior|kathy|organ|pipe organ|princess|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;
// The device voices worth having, best first: the new natural-sounding kinds
// (Microsoft's "Natural" ones, Apple's "Premium"/"Enhanced" downloads, Siri,
// Google's in Chrome), then good older ones per language.
const NATURAL = [[/natural|neural/i, 60], [/premium/i, 55], [/siri/i, 50], [/enhanced/i, 45], [/\bonline\b/i, 40], [/google/i, 35]];
const KNOWN_NATURAL = {
  en: /\b(daniel|serena|kate|oliver|arthur|martha|stephen|jamie|libby|sonia|ryan|samantha|karen|moira|tessa)\b/i,
  de: /\b(anna|petra|markus|yannick|katja|conrad|amala|florian|marlene|hans|vicki|hedda|stefan)\b/i,
  it: /\b(alice|luca|federica|paola|elsa|diego|isabella|cosimo|giulia|bianca|carla|giorgio)\b/i,
  nl: /\b(xander|ellen|claire|fiona|colette|maarten|fenna|lotte|ruben|daan)\b/i,
  ja: /\b(kyoko|otoya|hattori|o-ren|nanami|keita|aoi|haruka|ayumi|ichiro|mizuki|takumi)\b/i,
};
const REGION_BONUS = {
  en: { 'en-gb': 10, 'en-ie': 6, 'en-au': 6, 'en-nz': 6, 'en-us': 4 },
  de: { 'de-de': 10, 'de-at': 6, 'de-ch': 6 },
  it: { 'it-it': 10, 'it-ch': 6 },
  nl: { 'nl-nl': 10, 'nl-be': 8 },
  ja: { 'ja-jp': 10 },
};

// How good a voice sounds for calling darts; below zero is not worth using.
export function score(v, targetLang = getLang()) {
  const lang = String(v.lang || '').replace('_', '-').toLowerCase();
  const name = String(v.name || '');
  const base = String(targetLang || 'en').toLowerCase().split('-')[0];
  if (lang && !lang.startsWith(base)) return -100;
  let n = ROBOTIC.test(name) ? -50 : 0;
  let matched = false;
  for (const [re, add] of NATURAL) if (re.test(name)) { n += add; matched = true; break; }
  if (!matched && KNOWN_NATURAL[base]?.test(name)) n += 15;
  n += REGION_BONUS[base]?.[lang] ?? 0;
  if (v.default) n += 1;
  return n;
}

// The voices for the active language the device has, best-sounding first.
export function rank(voices, targetLang = getLang()) {
  return [...voices].filter(v => score(v, targetLang) > -100).sort((a, b) => score(b, targetLang) - score(a, targetLang));
}

// How the caller announces the start of a match or a new leg/set.
export function starterCall(players, starter, { aim = '', leg = false, set = false } = {}) {
  const who = players.length > 1 ? players[starter] : '';
  if (leg) {
    const label = t(set ? 'Next set' : 'Next leg');
    return who ? t('{label}, {who} to throw first', { label, who }) : label;
  }
  if (aim) return who ? t('Game on. {who}, aim for {aim}', { who, aim }) : t('Game on. Aim for {aim}', { aim });
  return who ? t('Game on. {who} to throw first', { who }) : t('Game on');
}

export function createVoice({
  synth = globalThis.speechSynthesis,
  Utterance = globalThis.SpeechSynthesisUtterance,
  chosen = '',          // the name of the device voice picked in the settings; '' for the best one
  lang = null,          // fixed language override, or null to follow getLang()
  onSpeaking = () => {}, // notified (true/false) so speech-to-score pauses while the caller speaks
} = {}) {
  const activeLang = () => lang || getLang();
  let uttering = null;  // what the device is saying now; also keeps it from being dropped half-way
  let pendingBanter = null;  // queued opponent banter waiting for the caller to finish
  let broken = false;   // the device has voices but couldn't speak with them
  const failed = new Set();  // device voices that couldn't speak (an online one, offline)
  synth?.getVoices();   // some browsers only start listing their voices once asked
  const all = () => (synth && Utterance && !broken ? synth.getVoices() : []).filter(v => !failed.has(v.name));
  const hasOwn = () => all().length > 0;
  // The voice to speak with: the one picked (if it matches the active language), else the best-sounding.
  function pick() {
    const voices = all(), cur = activeLang();
    const picked = voices.find(v => v.name === chosen);
    if (picked && score(picked, cur) > -100) return picked;
    return rank(voices, cur)[0] ?? null;
  }

  // Pick a distinct voice for a Career Mode opponent when available, consistent per proId.
  function pickOpponent(proId = '') {
    const ranked = rank(all(), activeLang());
    if (!ranked.length) return null;
    const caller = pick();
    const others = ranked.filter(v => v !== caller && score(v, activeLang()) >= 0);
    const pool = others.length ? others : ranked;
    let h = 0;
    for (let i = 0; i < proId.length; i++) h = (h * 31 + proId.charCodeAt(i)) >>> 0;
    return pool[h % pool.length];
  }

  // Strip *stage directions* like "*COUGH!*" so TTS speaks only the actual words after the SFX.
  // "Oche" is said "ock-key"; speech voices read it as "osh", so it is spelt as it sounds.
  const spokenBanter = text => String(text || '').replace(/\*[^*]+\*/g, '').replace(/\boche\b/gi, 'ockey').replace(/\s+/g, ' ').trim();

  function finishUtterance(u) {
    if (uttering !== u) return;
    uttering = null;
    if (pendingBanter) {
      const next = pendingBanter;
      pendingBanter = null;
      speakBanterNow(next.text, next.opts);
      return;
    }
    onSpeaking(false);
  }

  function device(text) {
    pendingBanter = null;
    // Cut off a call still being spoken. Not done when nothing is: some browsers
    // lose a call made straight after a cancel.
    if (uttering) synth.cancel();
    const u = uttering = new Utterance(text);
    const v = pick();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = localeFor(activeLang()); }
    u.onend = () => finishUtterance(u);
    u.onerror = e => {
      if (uttering === u) { uttering = null; onSpeaking(false); }
      if (e?.error === 'network' && v) { failed.add(v.name); if (hasOwn()) device(text); return; }
      if (BROKEN.includes(e?.error)) broken = true;
    };
    onSpeaking(true);
    synth.speak(u);
  }

  function speakBanterNow(text, { intensity = 0, proId = '' } = {}) {
    const clean = spokenBanter(text);
    if (!clean || !hasOwn()) return;
    const u = uttering = new Utterance(clean);
    const v = pickOpponent(proId);
    const caller = pick();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = localeFor(activeLang()); }
    const lvl = Math.min(4, Math.max(0, intensity | 0));
    u.rate = 1.0 + lvl * 0.035;
    // Slight pitch offset if sharing the caller's voice so the opponent sounds distinct.
    if (!v || v === caller) u.pitch = 0.88;
    u.onend = () => finishUtterance(u);
    u.onerror = e => {
      if (uttering === u) { uttering = null; onSpeaking(false); }
      if (e?.error === 'network' && v) { failed.add(v.name); return; }
      if (BROKEN.includes(e?.error)) broken = true;
    };
    onSpeaking(true);
    synth.speak(u);
  }

  return {
    say(text) { if (hasOwn()) device(String(text)); },
    sayBanter(text, opts = {}) {
      const clean = spokenBanter(text);
      if (!clean || !hasOwn()) return;
      if (uttering) {
        // Let the score caller finish, then deliver the latest back-chat.
        pendingBanter = { text: clean, opts };
      } else {
        speakBanterNow(clean, opts);
      }
    },
    stopBanter() { pendingBanter = null; },
    // Browsers only let a page speak once it has made a sound in answer to a
    // tap. A dart the cameras saw is not a tap, so the first tap anywhere says
    // nothing, aloud.
    unlock() {
      if (!synth || !Utterance) return;
      const quiet = new Utterance(' ');
      quiet.volume = 0;
      synth.speak(quiet);
    },
    none: () => !hasOwn(),  // the device has no voice to call scores with
    voices: () => rank(all(), activeLang()).map(v => v.name),  // the device's voices for active language, best first
    voice: () => pick()?.name ?? '',             // the one the next call would use
    choose(name) { chosen = name || ''; },        // '' goes back to the best one
    setLang(next) { lang = next || null; },
  };
}
