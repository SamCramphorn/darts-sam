// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Speech-to-score: hands-free voice entry from the oche using the browser's
// Web Speech API (SpeechRecognition). Pure transcript parsing in parseSpeech(),
// continuous mic management with caller echo-avoidance in createSpeech().

import { getLang, speechLangFor, t } from './i18n.js';

const ONES = {
  // English
  zero: 0, oh: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, four: 4, for: 4, five: 5,
  six: 6, seven: 7, eight: 8, ate: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13,
  fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  // German
  null: 0, eins: 1, ein: 1, eine: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, 'fünf': 5, fuenf: 5,
  sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, 'zwölf': 12, zwoelf: 12,
  dreizehn: 13, vierzehn: 14, 'fünfzehn': 15, fuenfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19,
  // Italian
  uno: 1, una: 1, un: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9,
  dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16,
  diciassette: 17, diciotto: 18, diciannove: 19,
  // Dutch
  nul: 0, een: 1, 'één': 1, twee: 2, drie: 3, vijf: 5, zes: 6, zeven: 7, negen: 9, tien: 10,
  twaalf: 12, dertien: 13, veertien: 14, vijftien: 15, zestien: 16, zeventien: 17, achttien: 18, negentien: 19,
  // Japanese
  'ゼロ': 0, 'れい': 0, 'いち': 1, 'に': 2, 'さん': 3, 'し': 4, 'よん': 4, 'ご': 5,
  'ろく': 6, 'なな': 7, 'しち': 7, 'はち': 8, 'きゅう': 9, 'く': 9, 'じゅう': 10,
};

const TENS = {
  // English
  twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  // German
  zwanzig: 20, 'dreißig': 30, dreissig: 30, vierzig: 40, 'fünfzig': 50, fuenfzig: 50,
  sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90,
  // Italian
  venti: 20, trenta: 30, quaranta: 40, cinquanta: 50, sessanta: 60, settanta: 70, ottanta: 80, novanta: 90,
  // Dutch
  twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70, tachtig: 80, negentig: 90,
};

const ELIDED_TENS = {
  vent: 20, trent: 30, quarant: 40, cinquant: 50, sessant: 60, settant: 70, ottant: 80, novant: 90,
};

const SLANG_NUMS = {
  maximum: 180, max: 180, massimo: 180,
  'one eighty': 180, 'ton eighty': 180, 'einhundertachtzig': 180, 'hundertachtzig': 180,
  'centottanta': 180, 'centoottanta': 180, 'honderdtachtig': 180,
  'ワンエイティ': 180, 'マックス': 180, 'マキシマム': 180,
  ton: 100, 'a ton': 100, einhundert: 100, hundert: 100, cento: 100, honderd: 100, 'トン': 100,
  'bed and breakfast': 26, 'bag of nails': 26,
};

const KANJI_DIGITS = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

function normalizeText(raw, keepApos = false) {
  const half = String(raw || '').replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).toLowerCase();
  const re = keepApos ? /[^\p{L}\p{N}'\s-]/gu : /[^\p{L}\p{N}\s-]/gu;
  return half.replace(re, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseKanjiNum(s) {
  if (!/^[〇零一二三四五六七八九十百0-9]+$/.test(s)) return null;
  if (/^\d+$/.test(s)) {
    const n = +s;
    return n >= 0 && n <= 180 ? n : null;
  }
  let idx = 0;
  let total = 0;
  const readDigit = () => {
    if (idx >= s.length) return null;
    const ch = s[idx];
    if (ch in KANJI_DIGITS) { idx++; return KANJI_DIGITS[ch]; }
    if (/\d/.test(ch)) {
      let buf = '';
      while (idx < s.length && /\d/.test(s[idx])) buf += s[idx++];
      return +buf;
    }
    return null;
  };
  if (s.includes('百')) {
    const pos = s.indexOf('百');
    if (pos === 0) {
      total = 100;
    } else if (pos === 1 && (s[0] === '一' || s[0] === '1')) {
      total = 100;
    } else {
      return null;
    }
    idx = pos + 1;
  }
  if (idx < s.length) {
    const tenPos = s.indexOf('十', idx);
    if (tenPos !== -1) {
      const lead = tenPos === idx ? 1 : readDigit();
      if (lead == null || lead < 1 || lead > 9 || idx !== tenPos) return null;
      total += lead * 10;
      idx = tenPos + 1;
    }
  }
  if (idx < s.length) {
    const ones = readDigit();
    if (ones == null || idx !== s.length) return null;
    total += ones;
  }
  return total >= 0 && total <= 180 ? total : null;
}

function parseCompoundToken(w) {
  if (/^\d+$/.test(w)) {
    const n = +w;
    return n >= 0 && n <= 180 ? n : null;
  }
  if (w in SLANG_NUMS) return SLANG_NUMS[w];
  if (w in TENS) return TENS[w];
  if (w in ONES) return ONES[w];
  const kanji = parseKanjiNum(w);
  if (kanji != null) return kanji;

  // German / Dutch 100+ compound: einhundert..., hundert..., honderd...
  for (const pre of ['einhundert', 'hundert', 'honderd']) {
    if (w.startsWith(pre) && w.length > pre.length) {
      const rest = parseCompoundToken(w.slice(pre.length));
      if (rest != null && rest >= 1 && rest <= 80) return 100 + rest;
    }
  }
  // Italian 100+ compound: cento... / cent... (centottanta)
  if (w.startsWith('cento') && w.length > 5) {
    const rest = parseCompoundToken(w.slice(5));
    if (rest != null && rest >= 1 && rest <= 80) return 100 + rest;
  }
  if (w.startsWith('cent') && w.length > 4) {
    const tail = w.slice(4);
    if (/^(ott|un)/.test(tail)) {
      const rest = parseCompoundToken(tail);
      if (rest != null && rest >= 1 && rest <= 80) return 100 + rest;
    }
  }
  // German / Dutch unit + und/en/ën + ten (einundzwanzig, vijfenveertig, tweeëntwintig)
  const deNl = w.match(/^(.+?)(?:und|ën|en)(.+)$/);
  if (deNl) {
    const u = ONES[deNl[1]];
    const ten = TENS[deNl[2]];
    if (u >= 1 && u <= 9 && ten != null) return ten + u;
  }
  // Italian ten + unit (ventuno, ventotto, quarantacinque)
  for (const [prefix, val] of Object.entries(TENS)) {
    if (w.startsWith(prefix) && w.length > prefix.length) {
      const u = ONES[w.slice(prefix.length)];
      if (u >= 1 && u <= 9) return val + u;
    }
  }
  for (const [prefix, val] of Object.entries(ELIDED_TENS)) {
    if (w.startsWith(prefix) && w.length > prefix.length) {
      const u = ONES[w.slice(prefix.length)];
      if (u === 1 || u === 8) return val + u;
    }
  }
  return null;
}

// Parse a spoken number (0..180) in English, German, Italian, Dutch, or Japanese,
// including digits and darts slang ("ton", "ton forty", "maximum").
// Returns null if the phrase isn't a valid number in 0..180.
export function parseNumber(raw) {
  const s = normalizeText(raw);
  if (!s) return null;
  if (s in SLANG_NUMS) return SLANG_NUMS[s];
  const single = parseCompoundToken(s);
  if (single != null) return single;

  const words = s.split(' ').filter(w => w !== 'and' && w !== 'a' && w !== 'und' && w !== 'en' && w !== 'e');
  if (!words.length) return null;
  if (words.length === 1) return parseCompoundToken(words[0]);

  // "ton forty" / "ton 40" / "ton twenty one"
  if (words[0] === 'ton' && words.length > 1) {
    const rest = parseNumber(words.slice(1).join(' '));
    return rest != null && rest >= 1 && rest <= 80 ? 100 + rest : null;
  }
  // "one eighty", "one forty five", "one 40"
  if ((words[0] === 'one' || words[0] === '1') && words.length >= 2 && words[1] !== 'hundred') {
    const rest = parseNumber(words.slice(1).join(' '));
    if (rest != null && rest >= 10 && rest <= 80) return 100 + rest;
  }
  let total = 0, i = 0;
  if ((words[0] === 'one' || words[0] === '1') && words[1] === 'hundred') {
    total = 100;
    i = 2;
  } else if (words[0] === 'hundred' || words[0] === 'hundert' || words[0] === 'einhundert' || words[0] === 'cento' || words[0] === 'honderd') {
    total = 100;
    i = 1;
  }
  if (i < words.length) {
    const w = words[i];
    if (/^\d+$/.test(w) && i === words.length - 1) {
      total += +w;
      i++;
    } else if (w in TENS) {
      total += TENS[w];
      i++;
      if (i < words.length && words[i] in ONES && ONES[words[i]] >= 1 && ONES[words[i]] <= 9) {
        total += ONES[words[i]];
        i++;
      }
    } else if (w in ONES && ONES[w] >= 1 && ONES[w] <= 9 && i + 1 < words.length && words[i + 1] in TENS) {
      // Spaced unit + ten (Dutch "vijf twintig" / German "fünf zwanzig" after connector stripping)
      total += ONES[w] + TENS[words[i + 1]];
      i += 2;
    } else {
      const tok = parseCompoundToken(w);
      if (tok != null && tok <= 99) {
        total += tok;
        i++;
      } else {
        return null;
      }
    }
  }
  if (i !== words.length) return null;
  return total >= 0 && total <= 180 ? total : null;
}

const SKIP_TOKENS = new Set(['and', 'then', 'und', 'dann', 'e', 'poi', 'en', 'dan', 'と', 'から']);
const MISS_TOKENS = new Set([
  'miss', 'missed', 'zero', 'daneben', 'vorbei', 'null', 'mancato', 'fuori',
  'gemist', 'mis', 'nul', 'ミス', 'はずれ', '外れ', 'ゼロ', '零',
]);
const BULL_TOKENS = new Set([
  'bullseye', 'bull', 'bulls', 'doppelbull', 'doppiobull', 'dubbelbull', 'centro',
  'ブルズアイ', 'ブル', 'インナーブル', 'ダブルブル',
]);
const OUTER_TOKENS = new Set([
  'outerbull', 'outer', 'halbesbull', 'singlebull', 'singolobull', 'einfachbull', 'enkelbull',
  'アウターブル', 'シングルブル',
]);
const MULT_TOKENS = {
  3: new Set(['treble', 'triple', 't', 'dreifach', 'triplo', 'tripel', 'drievoudig', 'トリプル', '3倍', 'さんばい']),
  2: new Set(['double', 'd', 'doppel', 'doppio', 'dubbel', 'ダブル', '2倍', 'にばい']),
  1: new Set(['single', 's', 'einfach', 'singolo', 'enkel', 'シングル']),
};

function tokenizeDarts(text) {
  const norm = text
    .replace(/\bbull'?s?\s*eye\b/g, 'bullseye')
    .replace(/\binner\s+bull\b/g, 'bullseye')
    .replace(/\bouter\s+bull\b/g, 'outerbull')
    .replace(/\b(äußeres|ausseres|halbes|einfach|buitenste|enkel|singolo|single)\s+bull\b/g, 'outerbull')
    .replace(/\b(doppel|doppio|dubbel)\s+bull\b/g, 'bullseye')
    .replace(/(トリプル|ダブル|シングル|ブルズアイ|アウターブル|インナーブル|ブル|ミス|はずれ|外れ)/g, ' $1 ')
    .replace(/([a-z0-9])([\u3040-\u30ff\u4e00-\u9fff])/g, '$1 $2')
    .replace(/([\u3040-\u30ff\u4e00-\u9fff])([a-z0-9])/g, '$1 $2')
    .replace(/\b([tds])(\d{1,2})\b/g, '$1 $2');
  return norm.split(' ').filter(Boolean);
}

// Parse one or more dart beds from a normalized transcript (e.g. "treble 20 double 16 bull").
// Returns an array of up to 3 {seg, mult} darts, or null if tokens don't cleanly parse as darts.
function parseDarts(text) {
  const tokens = tokenizeDarts(text);
  if (!tokens.length) return null;
  const darts = [];
  let i = 0;
  while (i < tokens.length && darts.length < 3) {
    const tok = tokens[i];
    if (SKIP_TOKENS.has(tok)) { i++; continue; }
    if (MISS_TOKENS.has(tok)) { darts.push({ seg: 0, mult: 0 }); i++; continue; }
    if (BULL_TOKENS.has(tok)) { darts.push({ seg: 25, mult: 2 }); i++; continue; }
    if (OUTER_TOKENS.has(tok)) { darts.push({ seg: 25, mult: 1 }); i++; continue; }
    if (tok === 'tops') { darts.push({ seg: 20, mult: 2 }); i++; continue; }
    if (tok === 'madhouse') { darts.push({ seg: 1, mult: 2 }); i++; continue; }

    let mult = 1;
    let explicit = false;
    if (MULT_TOKENS[3].has(tok)) { mult = 3; explicit = true; i++; }
    else if (MULT_TOKENS[2].has(tok)) { mult = 2; explicit = true; i++; }
    else if (MULT_TOKENS[1].has(tok)) { mult = 1; explicit = true; i++; }
    if (i >= tokens.length) return null;

    if (explicit && mult === 2 && tokens[i] === 'tops') { darts.push({ seg: 20, mult: 2 }); i++; continue; }
    if (explicit && mult === 2 && BULL_TOKENS.has(tokens[i])) { darts.push({ seg: 25, mult: 2 }); i++; continue; }
    if (explicit && mult === 1 && (tokens[i] === 'bull' || tokens[i] === 'bullseye')) { darts.push({ seg: 25, mult: 1 }); i++; continue; }

    // Try 2-word number ("twenty five", "venti cinque") then 1-token number.
    let seg = null, step = 1;
    if (i + 1 < tokens.length) {
      const two = parseNumber(`${tokens[i]} ${tokens[i + 1]}`);
      if (two === 25 || (two >= 1 && two <= 20)) {
        // Avoid consuming two adjacent separate single darts like "20 5" or "twenty five" unless compound 21..25
        const singleFirst = parseNumber(tokens[i]);
        const singleSecond = parseNumber(tokens[i + 1]);
        if (two === 25 && singleFirst === 20 && singleSecond === 5) {
          seg = 25; step = 2;
        }
      }
    }
    if (seg == null) seg = parseCompoundToken(tokens[i]);
    if (seg == null) return null;
    if (!explicit && seg === 50) { darts.push({ seg: 25, mult: 2 }); i += step; continue; }
    if (!explicit && seg === 25) { darts.push({ seg: 25, mult: 1 }); i += step; continue; }
    if (seg === 25 && mult <= 2) { darts.push({ seg: 25, mult }); i += step; continue; }
    if (seg >= 1 && seg <= 20) { darts.push({ seg, mult }); i += step; continue; }
    return null;
  }
  return i === tokens.length && darts.length ? darts : null;
}

const UNDO_RE = /^(undo|take back|go back|cancel|rückgängig|rueckgaengig|zurück|zurueck|abbrechen|annulla|indietro|torna indietro|ongedaan|ongedaan maken|terug|annuleren|もどる|戻る|とりけし|取り消し|キャンセル)$/;
const BUST_RE = /^(bust|busted|überworfen|ueberworfen|sballato|dood|kapot|バースト)$/;
const NOSCORE_RE = /^(no score|noscore|nothing|none|keine punkte|kein score|nichts|null punkte|nessun punto|niente|zero punti|geen score|niets|niks|nul punten|ノーカウント|ノースコア|なし)$/;
const NEXT_RE = /^(end turn|next|next player|done|weiter|nächster|naechster|nächster spieler|naechster spieler|zug beenden|fertig|avanti|prossimo|prossimo giocatore|fine turno|fatto|volgende|volgende speler|beurt beëindigen|beurt beeindigen|klaar|つぎ|次|次のプレイヤー|終了|完了)$/;
const FIN1_RE = /^(1|one|first|ein|eins|erster?|uno|una|primo|een|één|eerste|一|いち|1\s*本|一本)(\s+(dart|pfeil|freccia|pijl|本目?))?$/;
const FIN2_RE = /^(2|two|to|too|second|zwei|zwo|zweiter?|due|secondo|twee|tweede|二|に|2\s*本|二本)(\s+(darts?|pfeile?|frecce|pijlen|本目?))?$/;
const FIN3_RE = /^(3|three|third|drei|dritter?|tre|terzo|drie|derde|三|さん|3\s*本|三本)(\s+(darts?|pfeile?|frecce|pijlen|本目?))?$/;

// Parse a speech transcript into a game action:
//   { kind: 'cmd', cmd: 'undo' | 'bust' | 'noscore' | 'next' }
//   { kind: 'fin', darts: 1 | 2 | 3 }     (answering "How many darts?" on checkout)
//   { kind: 'visit', total: 0..180 }     (in keypad mode)
//   { kind: 'darts', darts: [{seg, mult}, ...] } (in board mode)
// Returns null if the phrase is not a recognized darts command or score.
export function parseSpeech(transcript, { mode = 'board', askingFinish = false } = {}) {
  const s = normalizeText(transcript, true);
  if (!s) return null;
  if (UNDO_RE.test(s)) return { kind: 'cmd', cmd: 'undo' };
  if (askingFinish) {
    if (FIN1_RE.test(s)) return { kind: 'fin', darts: 1 };
    if (FIN2_RE.test(s)) return { kind: 'fin', darts: 2 };
    if (FIN3_RE.test(s)) return { kind: 'fin', darts: 3 };
    return null;
  }
  if (BUST_RE.test(s)) return { kind: 'cmd', cmd: 'bust' };
  if (NOSCORE_RE.test(s)) return { kind: 'cmd', cmd: 'noscore' };
  if (NEXT_RE.test(s)) return { kind: 'cmd', cmd: 'next' };
  if (mode === 'pad') {
    if (MISS_TOKENS.has(s) && s !== 'zero' && s !== 'null' && s !== 'nul' && s !== 'ゼロ' && s !== '零') {
      return { kind: 'cmd', cmd: 'noscore' };
    }
    const n = parseNumber(s);
    if (n != null) return { kind: 'visit', total: n };
    return null;
  }
  const darts = parseDarts(s);
  if (darts) return { kind: 'darts', darts };
  return null;
}

// Browser Web Speech API wrapper with continuous listening and caller echo-avoidance.
export function createSpeech({
  Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition,
  onResult = () => {},
  onState = () => {},
  lang,
  resumeDelay = 350,
} = {}) {
  const resolveLang = l => (l ? (l.includes('-') ? l : speechLangFor(l)) : speechLangFor(getLang()));
  let recLang = resolveLang(lang);
  let active = false;
  let muted = false;
  let running = false;
  let rec = null;
  let restartTimer = 0;
  let lastError = '';

  const supported = () => typeof Recognition === 'function';
  const emit = () => onState({ active, listening: active && !muted && running, muted, error: lastError });

  function launch() {
    clearTimeout(restartTimer);
    if (!active || muted || running || !supported()) return;
    try {
      const r = rec = new Recognition();
      r.lang = recLang;
      r.continuous = true;
      r.interimResults = false;
      r.maxAlternatives = 3;
      r.onstart = () => {
        if (rec !== r) return;
        running = true; lastError = ''; emit();
      };
      r.onresult = e => {
        if (rec !== r || !active || muted) return;
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const res = e.results[i];
          if (!res.isFinal) continue;
          const alts = [];
          for (let j = 0; j < res.length; j++) alts.push(res[j].transcript);
          onResult(alts);
        }
      };
      r.onerror = e => {
        if (rec !== r) return;
        const err = e?.error || '';
        if (err === 'not-allowed' || err === 'service-not-allowed') {
          lastError = t('The microphone is blocked. Allow it for this site in your browser\'s settings, then turn voice scoring on again.');
          active = false;
          running = false;
          emit();
        } else if (err === 'audio-capture') {
          lastError = t('No microphone found. Plug one in or choose one in your device\'s settings.');
          active = false;
          running = false;
          emit();
        }
      };
      r.onend = () => {
        if (rec !== r) return;
        running = false;
        emit();
        if (active && !muted) restartTimer = setTimeout(launch, 250);
      };
      r.start();
    } catch {
      rec = null;
      running = false;
      emit();
    }
  }

  function halt() {
    clearTimeout(restartTimer);
    if (rec) {
      const r = rec;
      rec = null;
      try { r.abort(); } catch { /* already stopped */ }
    }
    running = false;
    emit();
  }

  return {
    supported,
    active: () => active,
    listening: () => active && !muted && running,
    error: () => lastError,
    lang: () => recLang,
    setLang(next) {
      const target = resolveLang(next);
      if (target === recLang) return;
      recLang = target;
      if (active && !muted) {
        halt();
        launch();
      }
    },
    start() {
      if (!supported()) return false;
      lastError = '';
      active = true;
      if (!muted) launch();
      emit();
      return true;
    },
    stop() {
      active = false;
      lastError = '';
      halt();
    },
    toggle() {
      if (active) { this.stop(); return false; }
      return this.start();
    },
    // Called by voice.js while the caller is speaking so the mic doesn't hear itself.
    setMuted(busy) {
      if (muted === !!busy) return;
      muted = !!busy;
      if (muted) {
        halt();
      } else if (active) {
        clearTimeout(restartTimer);
        restartTimer = setTimeout(launch, resumeDelay);
        emit();
      }
    },
  };
}
