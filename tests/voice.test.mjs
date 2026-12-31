// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoice, rank, resolveCallerClips, slugName, starterCall } from '../web/voice.js';
import { loadLang, setLang } from '../web/i18n.js';

await Promise.all(['de', 'it', 'nl', 'ja'].map(loadLang));  // fetched when asked for: here all are used at once

// Stand-ins for the browser's speech.
function fakes({ voices = [] } = {}) {
  const spoken = [];
  const synth = { getVoices: () => voices, speak: u => spoken.push(u), cancel() {} };
  class Utterance { constructor(text) { this.text = text; } }
  return { synth, Utterance, spoken };
}

test('a device with a voice of its own uses it', () => {
  const f = fakes({ voices: [{ name: 'Daniel' }] });
  const voice = createVoice(f);
  voice.say('Treble 20');
  assert.deepEqual(f.spoken.map(u => u.text), ['Treble 20']);
  assert.equal(voice.none(), false);
});

test('a device with no voice stays quiet', () => {
  const f = fakes();
  const voice = createVoice(f);
  assert.equal(voice.none(), true);
  voice.say('Treble 20');
  assert.equal(f.spoken.length, 0);
});

test('a browser with no speech at all does not break', () => {
  const voice = createVoice({ synth: undefined, Utterance: undefined });
  voice.unlock();
  voice.say(26);
  assert.equal(voice.none(), true);
});

test('a device voice that breaks is not asked again', () => {
  const f = fakes({ voices: [{ name: 'Broken' }] });
  const voice = createVoice(f);
  voice.say('Bust');
  f.spoken[0].onerror({ error: 'interrupted' });  // only cut off: still usable
  voice.say('Bust');
  assert.equal(f.spoken.length, 2);
  f.spoken[1].onerror({ error: 'synthesis-failed' });
  voice.say('Bust');
  assert.equal(f.spoken.length, 2);
  assert.equal(voice.none(), true);
});

test('the most natural-sounding English voice is picked, not the first listed', () => {
  const voices = [
    { name: 'Albert', lang: 'en-US', default: true },
    { name: 'Thomas', lang: 'fr-FR' },
    { name: 'Microsoft Hazel - English (United Kingdom)', lang: 'en-GB' },
    { name: 'Google UK English Male', lang: 'en-GB' },
    { name: 'Microsoft Ryan Online (Natural) - English (United Kingdom)', lang: 'en-GB' },
    { name: 'eSpeak English', lang: 'en' },
  ];
  assert.deepEqual(rank(voices).map(v => v.name), [
    'Microsoft Ryan Online (Natural) - English (United Kingdom)',
    'Google UK English Male',
    'Microsoft Hazel - English (United Kingdom)',
    'Albert',
    'eSpeak English',
  ]);
  assert.equal(rank([{ name: 'Samantha', lang: 'en-US' }, { name: 'Daniel', lang: 'en_GB' }])[0].name, 'Daniel');
});

test('any British English voice ranks above every American one, natural-sounding or not', () => {
  const voices = [
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', default: true },
    { name: 'Google US English', lang: 'en-US' },
    { name: 'Samantha (Premium)', lang: 'en-US' },
    { name: 'Daniel', lang: 'en-GB' },
    { name: 'eSpeak English (Great Britain)', lang: 'en-GB' },
  ];
  const names = rank(voices, 'en').map(v => v.name);
  assert.deepEqual(names.slice(0, 2), ['Daniel', 'eSpeak English (Great Britain)']);
  assert.ok(names.slice(2).every(n => voices.find(v => v.name === n).lang === 'en-US'));
});

test('an opponent speaks in a voice of his country\'s language, his region first, else English', () => {
  const voices = [
    { name: 'Daniel', lang: 'en-GB' }, { name: 'Oliver', lang: 'en-GB' }, { name: 'Samantha', lang: 'en-US' },
    { name: 'Anna', lang: 'de-DE' }, { name: 'Ellen', lang: 'nl-BE' }, { name: 'Xander', lang: 'nl-NL' },
    { name: 'Kyoko', lang: 'ja-JP' },
  ];
  const spoken = (country, proId = 'p01', list = voices) => {
    const f = fakes({ voices: list });
    createVoice(f).sayBanter('Game on, mate.', { proId, country });
    return { voice: f.spoken[0].voice.name, lang: f.spoken[0].lang, text: f.spoken[0].text };
  };
  assert.deepEqual(spoken('DE'), { voice: 'Anna', lang: 'de-DE', text: 'Game on, mate.' });  // the English line, German voice
  assert.equal(spoken('AT').voice, 'Anna');      // no de-AT voice: German from Germany
  assert.equal(spoken('NL').voice, 'Xander');    // his own region before another Dutch one
  assert.equal(spoken('BE').voice, 'Ellen');
  assert.equal(spoken('JP').voice, 'Kyoko');
  assert.equal(spoken('US').voice, 'Samantha');
  assert.equal(spoken('GB-ENG').voice, 'Oliver'); // never the caller's (Daniel) while another is there
  for (const c of ['FR', 'PL', 'SE', 'ES', '']) assert.equal(spoken(c).voice, 'Oliver');  // none on the device: English
  assert.equal(spoken('DE', 'p01', [{ name: 'Daniel', lang: 'en-GB' }]).voice, 'Daniel');  // only the caller's: shared, pitched down
  assert.deepEqual(spoken('DE', 'p07'), spoken('DE', 'p07'));
});

test('in another language the translated line is spoken in that language, whatever the pro\'s country', () => {
  const voices = [{ name: 'Daniel', lang: 'en-GB' }, { name: 'Anna', lang: 'de-DE' }, { name: 'Markus', lang: 'de-AT' },
    { name: 'Kyoko', lang: 'ja-JP' }];
  const spoken = country => {
    const f = fakes({ voices });
    createVoice(f).sayBanter('Na, wer zahlt die Runde?', { proId: 'p01', country });
    return f.spoken[0]?.voice?.name ?? null;
  };
  setLang('de', { persist: false });
  try {
    assert.ok(['Anna', 'Markus'].includes(spoken('JP')));  // a German voice, not Kyoko
    assert.ok(['Anna', 'Markus'].includes(spoken('GB-ENG')));
    assert.equal(spoken('AT'), 'Markus');                  // his own region when it is the chosen language
    setLang('it', { persist: false });
    assert.equal(spoken('DE'), null);                       // no Italian voice: the device's own for it-IT, never German
  } finally { setLang('en', { persist: false }); }
});

test('the chosen voice is kept for the caller whatever the opponent speaks', () => {
  const f = fakes({ voices: [{ name: 'Daniel', lang: 'en-GB' }, { name: 'Anna', lang: 'de-DE' }, { name: 'Karen', lang: 'en-AU' }] });
  const voice = createVoice({ ...f, chosen: 'Karen' });
  voice.sayBanter('Nice darts.', { proId: 'p02', country: 'DE' });
  f.spoken[0].onend();
  voice.say('Bust');
  assert.deepEqual(f.spoken.map(u => u.voice.name), ['Anna', 'Karen']);
});

test('calls are spoken with the best voice, or the one chosen', async () => {
  const voices = [{ name: 'Albert', lang: 'en-US' }, { name: 'Daniel', lang: 'en-GB' }, { name: 'Karen', lang: 'en-AU' }];
  const f = fakes({ voices });
  const voice = createVoice(f);
  voice.say('Bust');
  assert.equal(f.spoken[0].voice.name, 'Daniel');
  assert.equal(f.spoken[0].lang, 'en-GB');
  voice.choose('Karen');
  voice.say('Bust');
  assert.equal(f.spoken[1].voice.name, 'Karen');
  voice.choose('Gone');  // a voice the device no longer has
  voice.say('Bust');
  assert.equal(f.spoken[2].voice.name, 'Daniel');
  assert.deepEqual(voice.voices(), ['Daniel', 'Karen', 'Albert']);
});

test('an online voice that cannot be reached hands over to the next best', async () => {
  const voices = [{ name: 'Google UK English Male', lang: 'en-GB' }, { name: 'Daniel', lang: 'en-GB' }];
  const f = fakes({ voices });
  const voice = createVoice(f);
  voice.say('Bust');
  f.spoken[0].onerror({ error: 'network' });
  assert.equal(f.spoken[1].voice.name, 'Daniel');
  assert.equal(voice.voice(), 'Daniel');
});

test('caller announces who throws first at match start and on each new leg or set', () => {
  assert.equal(starterCall(['Sam'], 0), 'Game on');
  assert.equal(starterCall(['Sam', 'Alex'], 0), 'Game on. Sam to throw first');
  assert.equal(starterCall(['Sam', 'Alex'], 1, { aim: 'Treble 20' }), 'Game on. Alex, aim for Treble 20');
  assert.equal(starterCall(['Sam'], 0, { aim: '1' }), 'Game on. Aim for 1');
  assert.equal(starterCall(['Sam', 'Alex'], 1, { leg: true }), 'Next leg, Alex to throw first');
  assert.equal(starterCall(['Sam', 'Alex'], 0, { leg: true, set: true }), 'Next set, Sam to throw first');
  assert.equal(starterCall(['Sam'], 0, { leg: true }), 'Next leg');
  assert.equal(starterCall(['Sam'], 0, { leg: true, set: true }), 'Next set');
});

test('sayBanter speaks opponent back-chat aloud, strips stage directions, and queues behind caller', () => {
  const voices = [{ name: 'Daniel', lang: 'en-GB' }, { name: 'Oliver', lang: 'en-GB' }];
  const f = fakes({ voices });
  const voice = createVoice(f);
  // Caller speaks first; banter queues until caller finishes.
  voice.say('One hundred and forty');
  voice.sayBanter('*COUGH!* Sorry mate, dry pint.', { intensity: 3, proId: 'p01' });
  assert.equal(f.spoken.length, 1);
  f.spoken[0].onend();
  assert.equal(f.spoken.length, 2);
  assert.equal(f.spoken[1].text, 'Sorry mate, dry pint.');
  assert.equal(f.spoken[1].voice.name, 'Oliver');
  assert.ok(f.spoken[1].rate > 1.0);
});

// A stand-in for the pre-made banter clips: ready() resolves when the test says,
// play() records the call, keeps its onEnd and says the clip lasts 2 s.
function fakeClips({ length = 2 } = {}) {
  const played = [];
  const waiting = [];
  return {
    played, waiting,
    ready: url => new Promise(res => waiting.push({ url, res })),
    play: (url, opts, onEnd) => { played.push({ url, opts, onEnd }); return length; },
  };
}
const tick = () => new Promise(r => setImmediate(r));
const twoVoices = () => fakes({ voices: [{ name: 'Daniel', lang: 'en-GB' }, { name: 'Oliver', lang: 'en-GB' }] });

test('a banter clip asked while the caller speaks waits for the call to end', async () => {
  const f = twoVoices(), clips = fakeClips();
  const voice = createVoice({ ...f, clips });
  voice.say('One hundred');
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3' });
  clips.waiting[0].res(true);
  await tick();
  assert.equal(clips.played.length, 0);
  f.spoken[0].onend();
  assert.equal(clips.played.length, 1);
  assert.equal(clips.played[0].url, 'a.mp3');
  clips.played[0].onEnd();
});

test('a call made while a clip plays waits for its end, and only the latest is spoken', async () => {
  const f = twoVoices(), clips = fakeClips();
  const voice = createVoice({ ...f, clips });
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3' });
  clips.waiting[0].res(true);
  await tick();
  assert.equal(clips.played.length, 1);
  voice.say('Sixty');
  voice.say('Eighty');
  assert.equal(f.spoken.length, 0);
  clips.played[0].onEnd();
  assert.equal(f.spoken.length, 1);
  assert.equal(f.spoken[0].text, 'Eighty');
});

test('a waiting clip is dropped by a new call, and when older than 6 s', async () => {
  let t = 0;
  const f = twoVoices(), clips = fakeClips();
  const voice = createVoice({ ...f, clips, now: () => t });
  // A new call before the clip starts drops it.
  voice.say('One hundred');
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3' });
  clips.waiting[0].res(true);
  await tick();
  voice.say('Twenty');
  f.spoken[1].onend();
  assert.equal(clips.played.length, 0);
  // One still waiting after 6 s is dropped.
  voice.say('Forty');
  voice.sayBanter('Lucky', { clipUrl: 'b.mp3' });
  clips.waiting[1].res(true);
  await tick();
  t = 6001;
  f.spoken[2].onend();
  assert.equal(clips.played.length, 0);
});

test('a clip that finishes loading while the caller speaks still waits for the call to end', async () => {
  const f = twoVoices(), clips = fakeClips();
  const voice = createVoice({ ...f, clips });
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3' });
  voice.say('One hundred');  // the call drops banter not yet started...
  voice.sayBanter('Lucky again', { clipUrl: 'b.mp3' });  // ...so ask again while it speaks
  clips.waiting[1].res(true);
  await tick();
  assert.equal(clips.played.length, 0);
  f.spoken[0].onend();
  assert.deepEqual(clips.played.map(p => p.url), ['b.mp3']);
  clips.played[0].onEnd();
});

test('a clip that will not load is said by the device voice', async () => {
  const f = twoVoices(), clips = fakeClips();
  const voice = createVoice({ ...f, clips });
  voice.sayBanter('*COUGH!* Lucky', { clipUrl: 'a.mp3', proId: 'p01' });
  clips.waiting[0].res(false);
  await tick();
  assert.equal(clips.played.length, 0);
  assert.equal(f.spoken.length, 1);
  assert.equal(f.spoken[0].text, 'Lucky');
});

test('a clip plays on a device with no voice of its own', async () => {
  const f = fakes(), clips = fakeClips();
  const voice = createVoice({ ...f, clips });
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3', gain: 0.95, rate: 1.04 });
  clips.waiting[0].res(true);
  await tick();
  assert.equal(clips.played.length, 1);
  assert.deepEqual(clips.played[0].opts, { gain: 0.95, rate: 1.04 });
  clips.played[0].onEnd();
});

test('speech-to-score is paused while a clip plays and resumed after', async () => {
  const f = twoVoices(), clips = fakeClips();
  const busy = [];
  const voice = createVoice({ ...f, clips, onSpeaking: b => busy.push(b) });
  voice.sayBanter('Lucky', { clipUrl: 'a.mp3' });
  clips.waiting[0].res(true);
  await tick();
  assert.deepEqual(busy, [true]);
  clips.played[0].onEnd();
  clips.played[0].onEnd();  // ends once only
  assert.deepEqual(busy, [true, false]);
});

test('rank prefers matching natural voices for de, it, nl, and ja over English', () => {
  const voices = [
    { name: 'Daniel', lang: 'en-GB' },
    { name: 'Google Deutsch', lang: 'de-DE' },
    { name: 'Microsoft Katja Online (Natural) - German (Germany)', lang: 'de-DE' },
    { name: 'Google italiano', lang: 'it-IT' },
    { name: 'Google Nederlands', lang: 'nl-NL' },
    { name: 'Microsoft Nanami Online (Natural) - Japanese (Japan)', lang: 'ja-JP' },
  ];
  assert.equal(rank(voices, 'de')[0].name, 'Microsoft Katja Online (Natural) - German (Germany)');
  assert.equal(rank(voices, 'it')[0].name, 'Google italiano');
  assert.equal(rank(voices, 'nl')[0].name, 'Google Nederlands');
  assert.equal(rank(voices, 'ja')[0].name, 'Microsoft Nanami Online (Natural) - Japanese (Japan)');
});

test('createVoice.setLang switches voice selection and starterCall translates', () => {
  const voices = [
    { name: 'Daniel', lang: 'en-GB' },
    { name: 'Google Deutsch', lang: 'de-DE' },
    { name: 'Microsoft Nanami Online (Natural) - Japanese (Japan)', lang: 'ja-JP' },
  ];
  const f = fakes({ voices });
  const voice = createVoice({ ...f, lang: 'de' });
  voice.say('180');
  assert.equal(f.spoken[0].voice.name, 'Google Deutsch');
  assert.equal(f.spoken[0].lang, 'de-DE');

  voice.setLang('ja');
  voice.say('180');
  assert.equal(f.spoken[1].voice.name, 'Microsoft Nanami Online (Natural) - Japanese (Japan)');
  assert.equal(f.spoken[1].lang, 'ja-JP');

  try {
    setLang('de', { persist: false });
    assert.notEqual(starterCall(['Sam', 'Alex'], 0), 'Game on. Sam to throw first');
    setLang('it', { persist: false });
    assert.notEqual(starterCall(['Sam', 'Alex'], 0), 'Game on. Sam to throw first');
    setLang('nl', { persist: false });
    assert.notEqual(starterCall(['Sam', 'Alex'], 0), 'Game on. Sam to throw first');
    setLang('ja', { persist: false });
    assert.notEqual(starterCall(['Sam', 'Alex'], 0), 'Game on. Sam to throw first');
  } finally {
    setLang('en', { persist: false });
  }
});

test('slugName and resolveCallerClips map scores, phrases, and player names all-or-nothing', () => {
  assert.equal(slugName('Sam'), 'sam');
  assert.equal(slugName('Davey "The Pint"'), 'davey');
  assert.equal(slugName('Liam "The Belfast Kid"'), 'liam');
  const available = new Set([
    'score-180.mp3', 'score-100.mp3', 'score-40.mp3', 'req-40.mp3',
    'phrase-gameon.mp3', 'phrase-tothrowfirst.mp3', 'phrase-gameshot-leg.mp3',
    'phrase-yourequire.mp3', 'names/sam-lead.mp3', 'names/sam-tail.mp3', 'names/davey-lead.mp3',
  ]);
  assert.deepEqual(
    resolveCallerClips('One hundred and eighty', { pack: 'british', available }),
    ['audio/caller/british/score-180.mp3'],
  );
  assert.deepEqual(
    resolveCallerClips('100. Sam, you require 40', { pack: 'british', available }),
    ['audio/caller/british/score-100.mp3', 'audio/caller/british/names/sam-lead.mp3', 'audio/caller/british/req-40.mp3'],
  );
  assert.deepEqual(
    resolveCallerClips('Game shot, and the leg, Sam', { pack: 'british', available }),
    ['audio/caller/british/phrase-gameshot-leg.mp3', 'audio/caller/british/names/sam-tail.mp3'],
  );
  assert.deepEqual(
    resolveCallerClips('Game on. Davey "The Pint" to throw first', { pack: 'british', available }),
    ['audio/caller/british/phrase-gameon.mp3', 'audio/caller/british/names/davey-lead.mp3', 'audio/caller/british/phrase-tothrowfirst.mp3'],
  );
  // Missing player name falls back for the whole sentence (never mixes two voices mid-sentence)
  assert.equal(resolveCallerClips('UnknownPlayer, you require 40', { pack: 'british', available }), null);
});

test('createVoice plays built-in caller pack even on a device with no voices, and falls back when uncovered', async () => {
  const played = [];
  const available = new Set(['score-180.mp3']);
  const f = fakes({ voices: [] });
  const speaking = [];
  const voice = createVoice({
    ...f,
    onSpeaking: b => speaking.push(b),
    caller: {
      manifest: id => (id === 'british' ? available : null),
      ready: async () => true,
      play: (urls, opts, onEnd) => { played.push({ urls, opts }); onEnd(); return { secs: 1.5, stop() {} }; },
    },
  });
  assert.equal(voice.none(), false);
  assert.equal(voice.voice(), 'caller:british');
  voice.say('One hundred and eighty', { venue: 4 });
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(played[0].urls, ['audio/caller/british/score-180.mp3']);
  assert.equal(played[0].opts.venue, 4);
  assert.equal(speaking.at(-1), false);
});

test('createVoice emits onSpeaking(false) when active caller playback is cancelled and next ready() fails or rejects with no device voices', async () => {
  const available = new Set(['score-180.mp3', 'score-100.mp3']);
  for (const mode of ['false', 'reject']) {
    let callIdx = 0;
    const stopped = [];
    const speaking = [];
    const f = fakes({ voices: [] });
    const voice = createVoice({
      ...f,
      onSpeaking: b => speaking.push(b),
      caller: {
        manifest: id => (id === 'british' ? available : null),
        ready: () => {
          callIdx++;
          if (callIdx === 1) return Promise.resolve(true);
          return mode === 'false' ? Promise.resolve(false) : Promise.reject(new Error('offline'));
        },
        play: (urls, _opts, _onEnd) => ({ secs: 5, stop: () => stopped.push(urls) }),
      },
    });

    voice.say('One hundred and eighty');
    await tick();
    assert.deepEqual(speaking, [true], `mode=${mode}: first call starts speaking`);

    // Interrupt active playback with a second call whose ready() fails/rejects
    voice.say('100');
    await tick();
    assert.equal(stopped.length, 1, `mode=${mode}: first playback was stopped`);
    assert.deepEqual(speaking, [true, false], `mode=${mode}: onSpeaking(false) emitted so mic is not stuck muted`);
  }
});
