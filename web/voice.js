// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The caller's voice: the device's own, picking its most natural-sounding
// voice for the active language rather than whatever comes first. A device with
// no voices of its own (a server, most Linux PCs) stays quiet; the scores are still on screen.

import { getLang, localeFor, t } from './i18n.js';

// The device's voice broke, rather than being cut off or not yet allowed to speak.
const BROKEN = ['synthesis-unavailable', 'synthesis-failed', 'voice-unavailable', 'language-unavailable'];
// Banter still waiting after this long is about an old throw: it is dropped, not said late.
const STALE_MS = 6000;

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
  // British English first: any en-GB voice, natural-sounding or not, above every
  // other English one (the top a US voice can reach is 60 + 4 + 1).
  en: { 'en-gb': 120, 'en-ie': 6, 'en-au': 6, 'en-nz': 6, 'en-us': 4 },  // en-gb was 10
  de: { 'de-de': 10, 'de-at': 6, 'de-ch': 6 },
  it: { 'it-it': 10, 'it-ch': 6 },
  nl: { 'nl-nl': 10, 'nl-be': 8 },
  ja: { 'ja-jp': 10 },
};

// The language a Career pro's country speaks (countries as in banter.js
// COUNTRY_ACCENT): his back-chat is read, still in English, by a device voice in
// that language, so it carries his accent. Unknown countries get English.
export const COUNTRY_LOCALE = {
  'GB-ENG': 'en-GB', 'GB-WLS': 'en-GB', 'GB-SCT': 'en-GB', 'GB-NIR': 'en-GB', IE: 'en-IE', AU: 'en-AU',
  US: 'en-US', CA: 'en-CA', PH: 'en-PH',
  FR: 'fr-FR', ES: 'es-ES', DE: 'de-DE', AT: 'de-AT', NL: 'nl-NL', BE: 'nl-BE', SE: 'sv-SE', PL: 'pl-PL', JP: 'ja-JP',
};
export const localeForCountry = country => COUNTRY_LOCALE[String(country || '').toUpperCase()] ?? 'en-GB';

// Voices whose names say whether they are a woman's or a man's, where a device has a choice of them: an
// opponent called Davey should not sound like Samantha.
const WOMAN = /\b(female|samantha|karen|moira|tessa|serena|kate|martha|libby|sonia|maisie|hazel|susan|zira|jenny|aria|michelle|emma|natasha|clara|emily|heather|anna|petra|katja|hedda|amala|marlene|vicki|seraphina|ingrid|ellen|claire|fiona|colette|fenna|lotte|dena|sofie|hedvig|alva|klara|am[eé]lie|audrey|aur[eé]lie|denise|hortense|julie|eloise|m[oó]nica|helena|laura|elvira|zosia|ewa|paulina|zofia|agnieszka|kyoko|o-ren|nanami|aoi|haruka|ayumi|mizuki|sayaka)\b/i;
const MAN = /\b(male|daniel|oliver|arthur|stephen|jamie|ryan|thomas|george|david|mark|guy|eric|roger|christopher|alex|aaron|tom|rishi|william|liam|connor|james|markus|yannick|conrad|florian|hans|stefan|killian|jonas|xander|maarten|ruben|daan|arnaud|frank|oskar|mattias|bengt|nicolas|henri|paul|claude|jorge|juan|diego|pablo|alvaro|krzysztof|adam|marek|otoya|hattori|keita|ichiro|takumi)\b/i;

// Built-in neural score caller packs (web/audio/caller/<id>/).
export const CALLER_PACKS = [
  { id: 'british', name: 'Master Caller (British)', lang: 'en' },
];
export const CALLER_PREFIX = 'caller:';

// Normalize a player or Career pro display name ('Davey "The Pint"' -> 'davey') to a clip slug.
export function slugName(raw) {
  const noNick = String(raw || '').replace(/"[^"]*"/g, '').trim();
  const base = noNick.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Resolve a spoken English call (e.g. "100. Sam, you require 40") into ordered caller clip paths.
// Returns null if any part is missing from `available` (a Set of relative clip names like 'score-180.mp3'),
// so the caller never mixes recorded clips and browser TTS inside the same utterance.
export function resolveCallerClips(text, { pack = 'british', available = null } = {}) {
  if (!available || !available.size) return null;
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const parts = raw.split(/\.\s+/).map(s => s.replace(/[.!?]+$/g, '').trim()).filter(Boolean);
  if (!parts.length) return null;

  const has = f => available.has(f);
  const pickReq = n => (has(`req-${n}.mp3`) ? [`req-${n}.mp3`]
    : (has('phrase-yourequire.mp3') && has(`score-${n}.mp3`)) ? ['phrase-yourequire.mp3', `score-${n}.mp3`] : null);
  const pickName = (who, role = 'lead') => {
    const slug = slugName(who);
    if (!slug) return null;
    const primary = `names/${slug}-${role}.mp3`;
    const alt = `names/${slug}-${role === 'lead' ? 'tail' : 'lead'}.mp3`;
    return has(primary) ? primary : has(alt) ? alt : null;
  };

  const files = [];
  for (const part of parts) {
    const low = part.toLowerCase();
    let m;
    if (low === 'one hundred and eighty') {
      if (!has('score-180.mp3')) return null;
      files.push('score-180.mp3');
    } else if (/^\d{1,3}$/.test(low) && +low <= 180) {
      const f = `score-${+low}.mp3`;
      if (!has(f)) return null;
      files.push(f);
    } else if (low === 'no score') {
      if (!has('phrase-noscore.mp3')) return null;
      files.push('phrase-noscore.mp3');
    } else if (low === 'bust') {
      if (!has('phrase-bust.mp3')) return null;
      files.push('phrase-bust.mp3');
    } else if (low === "can't check out") {
      if (!has('phrase-noout.mp3')) return null;
      files.push('phrase-noout.mp3');
    } else if (low === 'game on') {
      if (!has('phrase-gameon.mp3')) return null;
      files.push('phrase-gameon.mp3');
    } else if (low === 'game shot') {
      if (!has('phrase-gameshot.mp3')) return null;
      files.push('phrase-gameshot.mp3');
    } else if (low === 'next leg') {
      if (!has('phrase-nextleg.mp3')) return null;
      files.push('phrase-nextleg.mp3');
    } else if (low === 'next set') {
      if (!has('phrase-nextset.mp3')) return null;
      files.push('phrase-nextset.mp3');
    } else if (low === 'miss') {
      if (!has('bed-0-0.mp3')) return null;
      files.push('bed-0-0.mp3');
    } else if (low === 'bull' || low === 'bullseye') {
      if (!has('bed-25-2.mp3')) return null;
      files.push('bed-25-2.mp3');
    } else if (low === 'outer bull') {
      if (!has('bed-25-1.mp3')) return null;
      files.push('bed-25-1.mp3');
    } else if ((m = low.match(/^(treble|triple|double|single)\s+(\d{1,2})$/))) {
      const mult = m[1] === 'double' ? 2 : m[1] === 'single' ? 1 : 3;
      const seg = +m[2];
      const f = `bed-${seg}-${mult}.mp3`;
      if (seg < 1 || seg > 20 || !has(f)) return null;
      files.push(f);
    } else if ((m = part.match(/^you require (\d{1,3})$/i))) {
      const req = pickReq(+m[1]);
      if (!req) return null;
      files.push(...req);
    } else if ((m = part.match(/^(.+?),\s*you require (\d{1,3})$/i))) {
      const nf = pickName(m[1], 'lead');
      const req = pickReq(+m[2]);
      if (!nf || !req) return null;
      files.push(nf, ...req);
    } else if ((m = part.match(/^game shot,\s*and the (leg|set),\s*(.+)$/i))) {
      const lead = m[1].toLowerCase() === 'set' ? 'phrase-gameshot-set.mp3' : 'phrase-gameshot-leg.mp3';
      const nf = pickName(m[2], 'tail');
      if (!has(lead) || !nf) return null;
      files.push(lead, nf);
    } else if ((m = part.match(/^game shot,\s*and the (leg|set)$/i))) {
      const lead = m[1].toLowerCase() === 'set' ? 'phrase-gameshot-set.mp3' : 'phrase-gameshot-leg.mp3';
      if (!has(lead)) return null;
      files.push(lead);
    } else if ((m = part.match(/^(.+?)\s+wins$/i))) {
      const nf = pickName(m[1], 'lead');
      if (!nf || !has('phrase-wins.mp3')) return null;
      files.push(nf, 'phrase-wins.mp3');
    } else if ((m = part.match(/^(next (?:leg|set)),\s*(.+?)\s+to throw first$/i))) {
      const head = m[1].toLowerCase().includes('set') ? 'phrase-nextset.mp3' : 'phrase-nextleg.mp3';
      const nf = pickName(m[2], 'lead');
      if (!has(head) || !nf || !has('phrase-tothrowfirst.mp3')) return null;
      files.push(head, nf, 'phrase-tothrowfirst.mp3');
    } else if ((m = part.match(/^(.+?)\s+to throw first$/i))) {
      const nf = pickName(m[1], 'lead');
      if (!nf || !has('phrase-tothrowfirst.mp3')) return null;
      files.push(nf, 'phrase-tothrowfirst.mp3');
    } else {
      const nf = pickName(part, 'lead');
      if (!nf) return null;
      files.push(nf);
    }
  }
  const prefix = `audio/caller/${pack}/`;
  return files.map(f => prefix + f);
}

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

// About how many letters there are to say: a number is said in words, and a Japanese character is two sounds or so.
const lettersOf = text => String(text ?? '').replace(/\d+/g, n => 'x'.repeat([0, 6, 12, 27][n.length] ?? 40)).replace(/[\u3040-\u30ff\u3400-\u9fff]/g, 'xx').length;

// What there are recordings of in a call that they can't say whole: its numbers, if not the name beside them.
export const resolveSomeClips = (text, opts) => String(text ?? '').split(/\.\s+/).flatMap(part =>
  resolveCallerClips(part, opts)
  ?? resolveCallerClips(part.replace(/^[^,]+,\s*/, ''), opts)   // "Sam, you require 40"
  ?? resolveCallerClips(part.replace(/,[^,]+$/, ''), opts)       // "Game shot, and the leg, Sam"
  ?? []);

export function createVoice({
  synth = globalThis.speechSynthesis,
  Utterance = globalThis.SpeechSynthesisUtterance,
  chosen = '',          // the name of the device voice picked in the settings; '' for the best one (or 'caller:british')
  lang = null,          // fixed language override, or null to follow getLang()
  onSpeaking = () => {}, // notified (true/false) so speech-to-score pauses while the caller speaks
  clips = null,         // pre-made banter clips: { ready(url) -> Promise<bool>, play(url, {gain, rate}, onEnd) -> seconds (0 = not played) }
  caller = null,        // pre-made neural caller packs: { manifest(pack) -> Set|null, ready(urls) -> Promise<bool>, play(urls, opts, onEnd) -> {secs, stop}|null }
  now = () => Date.now(),
} = {}) {
  const activeLang = () => lang || getLang();
  let uttering = null;  // what the device is saying now; also keeps it from being dropped half-way
  let overdue = 0;      // the timer for a voice that never says it has finished
  let callerPlay = null; // active caller clip playback handle { stop, timer }
  let callerSeq = 0;    // guards against stale async clip loads cutting in late
  let cancelledSpeaking = false;  // active playback was cut off while waiting for the next caller clip
  let pendingBanter = null;  // queued opponent banter waiting for the caller to finish
  let clipPlaying = false;  // a banter clip is playing; calls wait for it
  let queuedCall = null;    // { text, opts } waiting for an opponent's line to end
  let bantering = null;     // what the device voice is saying, while that is an opponent's line; calls wait for it too
  let callComing = false;   // the clips of a call are loading: it is about to be heard
  let cast = { match: null, as: null };  // the opponent's voice in this match: 'clips', or a device voice's name ('' its default)
  let broken = false;   // the device has voices but couldn't speak with them
  const failed = new Set();  // device voices that couldn't speak (an online one, offline)
  synth?.getVoices();   // some browsers only start listing their voices once asked
  const all = () => (synth && Utterance && !broken ? synth.getVoices() : []).filter(v => !failed.has(v.name));
  const activeCallerPack = () => {
    if (!caller) return null;
    const base = String(activeLang() || 'en').toLowerCase().split('-')[0];
    if (chosen.startsWith(CALLER_PREFIX)) {
      const id = chosen.slice(CALLER_PREFIX.length);
      const p = CALLER_PACKS.find(x => x.id === id);
      return p && caller.manifest(p.id)?.size ? p : null;
    }
    if (!chosen) {
      const p = CALLER_PACKS.find(x => x.lang === base && caller.manifest(x.id)?.size);
      return p ?? null;
    }
    return null;
  };
  const hasOwn = () => all().length > 0;
  const hasAny = () => hasOwn() || !!activeCallerPack();
  const speaking = () => !!uttering || !!callerPlay || clipPlaying || callComing;
  // The voice to speak with: the one picked (if it matches the active language), else the best-sounding.
  function pick() {
    const voices = all(), cur = activeLang();
    const picked = voices.find(v => v.name === chosen);
    if (picked && score(picked, cur) > -100) return picked;
    return rank(voices, cur)[0] ?? null;
  }

  // A Career opponent's voice, the same one each time for a proId: one in his
  // country's language where the device has it (his own region first), else an
  // English one; never the caller's voice while there is another to use. own: one of the opponent's own
  // lines, which a voice that sounds like a robot would spoil: with no better one there is none (null).
  // A recorded caller has the device read only the few calls it has no recording of, so then the right accent,
  // and a man's or a woman's voice, come first, and the caller's is only the last choice of those that fit.
  function pickOpponent(proId = '', country = '', { own: natural = false, woman = null } = {}) {
    const voices = all(), caller = pick(), recorded = !!activeCallerPack();
    const rankedFor = b => rank(voices, b).filter(v => !natural || !ROBOTIC.test(v.name));
    // In another language than English the line is translated, so it is spoken in that language.
    const cur = activeLang(), own = cur === 'en' ? localeForCountry(country) : localeFor(cur);
    let locale = own.toLowerCase(), base = locale.split('-')[0];
    if (cur !== 'en' && base === localeForCountry(country).toLowerCase().split('-')[0]) locale = localeForCountry(country).toLowerCase();
    let ranked = rankedFor(base).filter(v => v.lang);  // a voice with no language can't be told apart
    if (!ranked.length && cur === 'en') { locale = 'en-gb'; base = 'en'; ranked = rankedFor(base); }  // British English, as the caller
    const region = v => String(v.lang || '').replace('_', '-').toLowerCase() === locale;
    if (!ranked.length) return null;
    const good = ranked.filter(v => (recorded || v !== caller) && score(v, base) >= 0);
    let pool = good.filter(region).length ? good.filter(region) : good.length ? good : ranked;
    const alike = woman == null ? [] : pool.filter(v => (woman ? WOMAN : MAN).test(v.name));
    if (alike.length) pool = alike;
    if (pool.length > 1) pool = pool.filter(v => v !== caller);
    let h = 0;
    for (let i = 0; i < proId.length; i++) h = (h * 31 + proId.charCodeAt(i)) >>> 0;
    return pool[h % pool.length];
  }

  // Strip *stage directions* like "*COUGH!*" so TTS speaks only the actual words after the SFX.
  // "Oche" is said "ock-key"; speech voices read it as "osh", so it is spelt as it sounds.
  const spokenBanter = text => String(text || '').replace(/\*[^*]+\*/g, '').replace(/\boche\b/gi, 'ockey').replace(/\s+/g, ' ').trim();

  // Start the waiting banter, if it is ready and not stale. True if something now speaks.
  function deliverBanter() {
    const next = pendingBanter;
    if (!next || (next.clip && !next.ready)) return false;  // a clip still loading starts when it is ready
    pendingBanter = null;
    if (now() - next.at > STALE_MS) return false;  // a line about an old throw is dropped
    if (next.clip) { startClip(next); return true; }
    speakBanterNow(next.text, next.opts);
    return !!uttering;
  }

  function finishUtterance(u) {
    if (uttering !== u) return;
    uttering = null;
    clearTimeout(overdue);
    if (bantering === u) {
      bantering = null;
      if (callQueued()) return;
    }
    if (deliverBanter()) return;
    onSpeaking(false);
  }

  // Some browsers now and then forget to say that a voice has finished, and some voices never do. Nobody waits for it for
  // ever: it counts as finished once a voice at half the usual speed (16 letters a second) would be, with 2.5 s to spare.
  function speakUntilDue(u) {
    clearTimeout(overdue);
    overdue = setTimeout(() => {
      if (uttering !== u) return;
      u.onerror = null;  // (it is not cut off, it is over)
      synth.cancel();
      finishUtterance(u);
    }, 2500 + lettersOf(u.text) * 125 / (u.rate || 1));
    synth.speak(u);
  }

  // The call that waited for an opponent's line to end, now. False if there was none.
  function callQueued() {
    if (queuedCall == null) return false;
    const { text, opts } = queuedCall;
    queuedCall = null;
    cancelledSpeaking = true;  // still marked as speaking, until the call is over or can't be made
    speakCall(text, opts);
    return true;
  }

  function stopCallerPlay() {
    if (!callerPlay) return;
    const cur = callerPlay;
    callerPlay = null;
    clearTimeout(cur.timer);
    cur.stop?.();
  }

  function finishCaller(handle) {
    if (callerPlay !== handle) return;
    callerPlay = null;
    clearTimeout(handle.timer);
    if (deliverBanter()) return;
    onSpeaking(false);
  }

  // Play a banter clip. It ends on the clip's own end or a safety timer, whichever is first;
  // then the call that waited for it is spoken, or the banter that did.
  function startClip(entry) {
    const { clipUrl, gain = 0.95, rate = 1 } = entry.opts;
    let done = false, timer = null;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clipPlaying = false;
      if (callQueued()) return;
      if (!uttering && !callerPlay && deliverBanter()) return;
      onSpeaking(false);
    };
    clipPlaying = true;
    const part = partOf(entry.opts);
    const secs = clips.play(clipUrl, { gain, rate }, end);
    if (!secs) {
      // Not played after all: the device voice says it, if there is one.
      done = true;
      clipPlaying = false;
      if (hasOwn()) speakBanterNow(entry.text, entry.opts);
      if (!uttering) onSpeaking(false);
      return;
    }
    if (part) part.as = 'clips';
    if (!done) { cancelledSpeaking = false; onSpeaking(true); }
    timer = setTimeout(end, secs * 1000 + 500);
  }

  // Opponent banter in the device's voice, waiting while the caller or a clip speaks.
  function deviceBanter(text, opts, at = now()) {
    if (!hasOwn()) return;
    if (speaking()) {
      // Let the score caller finish, then deliver the latest back-chat.
      pendingBanter = { text, opts, at };
    } else {
      speakBanterNow(text, opts);
    }
  }

  function speakCall(text, opts = {}) {
    pendingBanter = null;
    callComing = false;
    callerSeq++;
    const pack = activeCallerPack();
    const known = pack && { pack: pack.id, available: caller.manifest(pack.id) };
    let urls = pack ? resolveCallerClips(text, known) : null;
    // A name there is no recording of is for the device to say, and the rest of the call with it. With no voice of its
    // own, it still calls the rest: that is the last dart of a visit and what the visit scored, with two or more playing.
    if (pack && !urls && !hasOwn()) urls = resolveSomeClips(text, known);
    if (urls?.length) {
      const seq = callerSeq;
      if (uttering || callerPlay) cancelledSpeaking = true;
      if (uttering) { uttering = null; synth.cancel(); }
      stopCallerPlay();
      const fail = () => {
        if (seq !== callerSeq) return;
        callComing = false;
        if (clipPlaying) return;
        if (hasOwn()) { device(text); return; }
        if (deliverBanter()) return;
        if (cancelledSpeaking) { cancelledSpeaking = false; onSpeaking(false); }
      };
      callComing = true;
      Promise.resolve(caller.ready(urls)).then(ok => {
        if (seq !== callerSeq) return;
        callComing = false;
        if (!ok || clipPlaying) {
          if (!ok) fail();
          return;
        }
        const handle = { stop: null, timer: null };
        callerPlay = handle;
        const played = caller.play(urls, { gain: 0.96, gapMs: 80, venue: opts.venue ?? 0 }, () => finishCaller(handle));
        if (!played) {
          callerPlay = null;
          fail();
          return;
        }
        handle.stop = played.stop;
        if (callerPlay === handle) { cancelledSpeaking = false; onSpeaking(true); }
        handle.timer = setTimeout(() => finishCaller(handle), played.secs * 1000 + 500);
      }, fail);
      return;
    }
    if (hasOwn()) device(text);
    else if (cancelledSpeaking) { cancelledSpeaking = false; onSpeaking(false); }
  }

  function device(text) {
    stopCallerPlay();
    // Cut off a call still being spoken. Not done when nothing is: some browsers
    // lose a call made straight after a cancel.
    if (uttering) synth.cancel();
    const u = uttering = new Utterance(text);
    const v = pick();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = localeFor(activeLang()); }
    u.onend = () => finishUtterance(u);
    u.onerror = e => {
      if (uttering === u) { uttering = null; clearTimeout(overdue); onSpeaking(false); }
      if (e?.error === 'network' && v) { failed.add(v.name); if (hasOwn()) device(text); return; }
      if (BROKEN.includes(e?.error)) broken = true;
    };
    cancelledSpeaking = false;
    onSpeaking(true);
    speakUntilDue(u);
  }

  // An opponent keeps one voice for a whole match (opts.match): whatever said their first line says the
  // rest, or nobody does and the lines are only on screen. Two voices would not be one person.
  function partOf({ match = null } = {}) {
    if (match == null) return null;
    return cast.match === match ? cast : (cast = { match, as: null });
  }

  function speakBanterNow(text, opts = {}) {
    const { intensity = 0, proId = '', country = '', own = false, rate, pitch } = opts;
    const clean = spokenBanter(text), part = partOf(opts);
    if (!clean || !hasOwn() || part?.as === 'clips') return;
    const v = part?.as ? all().find(x => x.name === part.as) : pickOpponent(proId, country, opts);
    if (!v && (part?.as || own)) return;  // their voice has gone, or the device has none worth hearing
    if (part) part.as = v?.name ?? '';
    const u = uttering = new Utterance(clean);
    const caller = pick();
    if (v) { u.voice = v; u.lang = v.lang; } else { u.lang = localeFor(activeLang()); }
    const lvl = Math.min(4, Math.max(0, intensity | 0));
    u.rate = rate ?? 1.0 + lvl * 0.035;
    if (pitch) u.pitch = pitch;
    // Slight pitch offset if sharing the caller's voice so the opponent sounds distinct.
    if (!v || v === caller) u.pitch = 0.88;
    u.onend = () => finishUtterance(u);
    u.onerror = e => {
      const bad = e?.error === 'network' || BROKEN.includes(e?.error);
      if (bad && v) failed.add(v.name);  // this voice only: the caller has their own
      else if (BROKEN.includes(e?.error)) broken = true;
      finishUtterance(u);
    };
    bantering = u;
    cancelledSpeaking = false;
    onSpeaking(true);
    speakUntilDue(u);
  }

  return {
    say(text, opts = {}) {
      if (!hasAny()) return;
      if (clipPlaying || bantering) {
        // Never over an opponent's line: the latest call is spoken when it ends.
        pendingBanter = null;
        queuedCall = { text: String(text), opts };
        return;
      }
      speakCall(String(text), opts);
    },
    sayBanter(text, opts = {}) {
      const clean = spokenBanter(text);
      if (!clean) return;
      const as = partOf(opts)?.as;
      if (opts.clipUrl && clips && (as == null || as === 'clips')) {
        // A pre-made clip: it plays once it has loaded and nobody is speaking.
        // It needs no device voice; one that won't load falls back to the device voice.
        const entry = pendingBanter = { text: clean, opts, clip: true, at: now(), ready: false };
        const loaded = ok => {
          if (pendingBanter !== entry) return;  // dropped or replaced meanwhile
          if (!ok) { pendingBanter = null; deviceBanter(clean, opts, entry.at); return; }
          if (speaking()) { entry.ready = true; return; }
          pendingBanter = null;
          if (now() - entry.at > STALE_MS) return;
          startClip(entry);
        };
        Promise.resolve(clips.ready(opts.clipUrl)).then(loaded, () => loaded(false));
        return;
      }
      deviceBanter(clean, opts);
    },
    stopBanter() { pendingBanter = null; queuedCall = null; },
    // Do this once nobody has spoken for `pause` ms, the caller above all: an opponent waits for the score
    // like anybody else. Gives back what calls it off; it calls itself off when it would take over `within` ms.
    whenQuiet(pause, fn, within = 10000) {
      const from = now();
      let quiet = speaking() ? null : from, timer = 0;
      const look = () => {
        const t = now();
        if (speaking()) quiet = null; else quiet ??= t;
        if (quiet != null && t - quiet >= pause) return fn();
        if (t - from <= within) timer = setTimeout(look, quiet == null ? 100 : Math.max(10, Math.min(100, pause - (t - quiet))));
      };
      timer = setTimeout(look, quiet == null ? 100 : Math.min(100, pause));
      return () => clearTimeout(timer);
    },
    speaking,
    // The device voice that would say an opponent's own lines, by name; '' when there is none worth hearing.
    opponentVoice: (proId, country, opts = {}) => (hasOwn() ? pickOpponent(proId, country, { ...opts, own: true })?.name : '') ?? '',
    // Browsers only let a page speak once it has made a sound in answer to a
    // tap. A dart the cameras saw is not a tap, so the first tap anywhere says
    // nothing, aloud.
    unlock() {
      if (!synth || !Utterance) return;
      const quiet = new Utterance(' ');
      quiet.volume = 0;
      synth.speak(quiet);
    },
    none: () => !hasAny(),  // the device has no voice and no caller pack to call scores with
    callerPacks: () => {
      if (!caller) return [];
      const base = String(activeLang() || 'en').toLowerCase().split('-')[0];
      return CALLER_PACKS.filter(p => p.lang === base && caller.manifest(p.id)?.size);
    },
    voices: () => rank(all(), activeLang()).map(v => v.name),  // the device's voices for active language, best first
    voice: () => activeCallerPack() ? `${CALLER_PREFIX}${activeCallerPack().id}` : (pick()?.name ?? ''),  // the one the next call would use
    choose(name) { chosen = name || ''; },        // '' goes back to the best one
    setLang(next) { lang = next || null; },
  };
}
