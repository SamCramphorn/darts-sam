// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// A Career match on the game screen (web/screens/game.js) without a browser: when the opponent throws, what
// they say and when it is on the screen. Who says what is tested in opponents.test.mjs; here the opponent says
// what the test tells them to.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// One clock for the whole file, moved on by the tests: the page's own timers are on it too.
mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1e6 });
const pass = ms => { for (let k = 0; k < ms; k += 10) mock.timers.tick(10); };

const el = () => ({
  innerHTML: '', textContent: '', hidden: false, value: '', dataset: {}, style: {},
  classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
  toggleAttribute() {}, addEventListener() {}, setAttribute() {}, removeAttribute() {}, insertAdjacentHTML() {}, append() {}, focus() {},
  querySelector: () => el(), querySelectorAll: () => [],
});
const side = el(), S = globalThis.__careerMatch = {
  settings: { voice: false, sfx: false, entry: 'board', view: 'cards', turnHold: 0, visitFlash: false, flight: false }, atmosphere: true, banter: true,
  waiting: [],   // what the opponent is about to say: {pause, say, off}
  aloud: [], spoken: [], asked: [], talking: false, gap: () => 1700, late: 0,
};
// The side of the screen, and how often the whole of it was drawn. The places in it for the opponent's words can be drawn alone.
let page = '', drawn = 0;
Object.defineProperty(side, 'innerHTML', { get: () => page, set: html => { page = html; drawn++; } });
const PLACE = /<div class="(banter|said)[ "][^>]*data-words(?:[^>]*><p>[^]*?<\/p>|[^>]*>\s*<div class="banter-head">[^]*?<div class="banter-text">[^]*?<\/div>\s*|[^>]*>)<\/div>/g;
const places = () => [...page.matchAll(PLACE)].map(([, kind], nth) => ({
  classList: { contains: c => c === kind }, set outerHTML(html) { let n = 0; page = page.replace(PLACE, found => (n++ === nth ? html : found)); },
}));
globalThis.matchMedia = () => ({ matches: false });
globalThis.requestAnimationFrame = () => 0;
globalThis.document = {
  hidden: false, addEventListener() {}, body: { appendChild: x => x }, createElement: () => el(), getElementById: () => el(),
  querySelectorAll: sel => (sel === '.side [data-words]' ? places() : []),
  querySelector: sel => (sel === '.side' ? side : ['.quitask, .firstask', '.game-rules-host', '.bot-countdown b'].includes(sel) ? null : el()),
};

const loader = `
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const REAL = ['../engine.js', '../typedart.js', '../tv-camera.js', '../voice.js', '../speech.js', '../sync.js', '../bot.js', '../banter.js', '../routine.js', '../i18n.js', '../teams.js',
  '../games/sportRules.js', '../games/sportProgress.js', '../games/botFocus.js', '../replay.js', '../announce.js'];
const APP = {
  $app: '{ innerHTML: "", querySelector: () => null, querySelectorAll: () => [] }', account: '{}', atmosphereOn: '() => S.atmosphere', autoScoreOn: '() => false',
  boardClaim: '{ asking: () => false, taken: () => false }', boardScoring: '() => false', cameraCount: '0', connected: 'false', careerOpt: 'key => S.atmosphere && (key !== "banter" || S.banter)',
  dartsName: '() => ""', data: '{ saveMatch() {}, sync() {}, quitMatch() {} }', esc: 's => String(s)', flagHtml: '() => ""', flagHtmlFor: '() => ""', icon: '() => ""',
  match: 'null', online: '{}', rtc: '{}', say: '() => {}', sayBanter: '(text, opts) => S.aloud.push({ text, opts })', screen: '"game"', setsOf: '() => []', settings: 'S.settings', setup: '{}',
  setMatch: 'm => { match = m; }', sfx: '{ dart() {}, win() {}, bust() {}, ton() {}, cheer() {}, groan() {}, cough() {}, ambienceStart() {}, ambienceStop() {}, context: () => null }', sfxOn: '() => false',
  speech: '{ active: () => false, supported: () => false, stop() {} }', store: '{ get: (k, d) => d, set() {} }', tracker: '{ entered() {}, moved() {}, undone() {} }',
  speakingNow: '() => S.talking', whenQuiet: '(pause, say) => { const w = { pause, say, off: false }; S.waiting.push(w); return () => { w.off = true; }; }',
};
const GATED = {
  opponentGap: '(m, s, held) => { S.asked.push(s.turn.length); return held ? S.late : S.gap(m, s); }', opponentIntro: '() => S.intro?.()', opponentReacts: '(...a) => S.reacts?.(...a)',
  opponentSpoke: 'line => S.spoken.push(line)', opponentMayCough: '() => false',
};
const OTHER = {
  featureOn: '() => false', WARMUP_STEPS: '[]', menu: '{}', knockHold: '{ list: () => [] }', bases: 'null', photoAsk: 'null', achievementsOn: '() => false', photosOn: '() => false',
  earnedLine: '() => ""', slipHtml: '() => ""', summaryHtml: '() => ""', quitTerms: '() => ""', careerResultHtml: '() => ""', leagueBannerHtml: '() => ""', inputBadgeLabel: '() => ""',
  phone: '{ scoring: () => false }', roomToMatch: '() => null',
  sanitizeEv: 'ev => ev', ONLINE_VISIT_HOLD_MS: '5000',
};
export async function resolve(spec, ctx, next) {
  const from = ctx.parentURL ?? '';
  if (/\\/tests\\/careermatch\\.test\\.mjs$/.test(from) && spec === '../web/app.js') {
    return { url: 'match-stub:///' + encodeURIComponent('../app.js') + '?from=' + encodeURIComponent(new URL('../web/screens/game.js', from).href), shortCircuit: true };
  }
  if (!/\\/web\\/screens\\/game\\.js$/.test(from) || REAL.includes(spec)) return next(spec, ctx);
  return { url: 'match-stub:///' + encodeURIComponent(spec) + '?from=' + encodeURIComponent(from), shortCircuit: true };
}
export async function load(url, ctx, next) {
  if (!url.startsWith('match-stub:///')) return next(url, ctx);
  const u = new URL(url), spec = decodeURIComponent(u.pathname.slice(1)), from = u.searchParams.get('from');
  const m = [...readFileSync(fileURLToPath(from), 'utf8').matchAll(/^import\\s*\\{([^}]*)\\}\\s*from\\s*'([^']+)';/gm)].find(x => x[2] === spec);
  const names = m ? m[1].split(',').map(s => s.trim()).filter(Boolean) : [], real = spec === '../board.js' ? ['dartLabel', 'label', 'spoken', 'value'] : [];
  const source = 'const S = globalThis.__careerMatch;\\n' + (real.length ? 'export { ' + real + ' } from ' + JSON.stringify(new URL('../board.js', from).href) + ';\\n' : '')
    + names.filter(n => !real.includes(n)).map(n => 'export ' + (n === 'match' ? 'let ' : 'const ') + n + ' = ' + (((spec === '../app.js' ? APP : spec === '../gated.js' ? GATED : {})[n] ?? OTHER[n]) ?? '() => {}') + ';').join('\\n');
  return { format: 'module', source, shortCircuit: true };
}
`;
register('data:text/javascript,' + encodeURIComponent(loader));

const app = await import('../web/app.js');
const { compute, newMatch } = await import('../web/engine.js');
const game = await import('../web/screens/game.js');

let ids = 0;
function start({ career = true, hold = 0, simple = false } = {}) {
  Object.assign(S, { atmosphere: true, banter: true, waiting: [], aloud: [], spoken: [], asked: [], talking: false, gap: () => 1700, late: 0, intro: null, reacts: null });
  Object.assign(S.settings, { botHold: hold, simple });
  const m = { ...newMatch('x01', ['Sam', 'Davey'], { start: 501, legs: 3, sets: 1, out: 'double', ...(career && { career: { proId: 'p01', proName: 'Davey', proNick: 'The Pint', proCountry: 'GB-ENG', proLevel: 1, tier: 0 } }) }),
    id: `cm${++ids}`, playerIds: [1, -1], bots: [null, 1], log: [] };
  app.setMatch(m);
  game.gameBoard.ui = { showDarts() {}, showTarget() {}, viewBox: () => [0, 0, 100, 100] };
  game.renderGame();
  return m;
}
const visit = () => { for (let k = 0; k < 3; k++) game.push({ t: 'dart', seg: 1, mult: 1 }); };
const line = (text, over = {}) => ({ text, mine: true, own: true, kind: 'playerMiss', pause: 700, rate: 1, proId: 'p01', country: 'GB-ENG', ...over });
const card = () => side.innerHTML.match(/<div class="banter[ "][^]*?<div class="banter-text">([^]*?)<\/div>/)?.[1] ?? null;
// What stands in the top bar, '' for nothing, null when there is no place for it. (Out of Simple mode it is seen on a phone
// on its side only, in place of the card.)
const bar = () => side.innerHTML.match(/<div class="said"[^>]*>([^]*?)<\/div>/)?.[1].replace(/<b>[^<]*<\/b>|<[^>]*>/g, '') ?? null;

test('a Career opponent throws one dart at a time, in their own time, whatever is redrawn meanwhile', () => {
  const m = start(), gaps = [2500, 1300, 1900];
  S.gap = (_m, s) => gaps[s.turn.length];
  visit();
  pass(2000);
  game.renderGame();  // a camera, a camera's battery, a score sent: anything draws the page again
  pass(490);
  assert.equal(m.log.length, 3);
  pass(20);
  assert.equal(m.log.length, 4, 'the first dart after 2.5 s, not 2.5 s after the redraw');
  pass(1270);
  assert.equal(m.log.length, 4);
  pass(40);
  assert.equal(m.log.length, 5);
  pass(1850);
  assert.equal(m.log.length, 5);
  pass(60);
  assert.equal(m.log.length, 6);
  assert.equal(compute(m).current, 0);
});

test('any other computer player throws as evenly as ever', () => {
  const m = start({ career: false });
  visit();
  pass(game.BOT_WAIT - 10);
  assert.equal(m.log.length, 3);
  pass(10);
  assert.equal(m.log.length, 4);
  pass(1200);
  assert.equal(m.log.length, 5);
  pass(1200);
  assert.equal(m.log.length, 6);
  assert.deepEqual(S.asked, [], 'nobody asked how long this one takes');
  assert.equal(card(), null, 'and there is nothing on the screen about them');
});

test('the player\'s own wait before the computer throws is kept to, and so is Throw now', () => {
  const m = start({ hold: 5 });
  visit();
  pass(4980);
  assert.equal(m.log.length, 3);
  assert.match(side.innerHTML, /Throw now/);
  pass(40);
  assert.equal(m.log.length, 4, 'after 5 s');
  pass(1650);
  assert.equal(m.log.length, 4);
  pass(60);
  assert.equal(m.log.length, 5, 'and then at their own pace');
  const m2 = start({ hold: 20 });
  visit();
  game.botThrow(true);
  assert.equal(m2.log.length, 4);
});

test('that wait is the least a Career opponent takes: they add a moment of their own, and the countdown says so', () => {
  const m = start({ hold: 5 });
  S.late = 1600;
  visit();
  assert.match(side.innerHTML, /<b>[57]<\/b>/);
  pass(3000);
  S.late = 200;       // (asked once a visit, whatever is redrawn)
  game.renderGame();
  assert.match(side.innerHTML, /<b>4<\/b>/, '3.6 s to go');
  pass(3580);
  assert.equal(m.log.length, 3);
  pass(40);
  assert.equal(m.log.length, 4, 'after 6.6 s');

  const other = start({ career: false, hold: 5 });
  S.late = 1600;
  visit();
  pass(4980);
  assert.equal(other.log.length, 3);
  pass(40);
  assert.equal(other.log.length, 4, 'any other computer player starts on the dot, as ever');
  assert.deepEqual(S.asked, []);
});

test('they finish what they are saying before they throw, unless told to throw now', () => {
  const m = start();
  S.gap = () => 1000;
  S.reacts = (_m, _b, after) => (after.lastVisit?.player === 0 ? line('Never mind. Have another go in a minute.') : null);
  visit();
  pass(1500);
  assert.equal(m.log.length, 3, 'about to speak: no dart yet');
  S.waiting.at(-1).say();
  assert.equal(card(), '“Never mind. Have another go in a minute.”');
  pass(2500);
  assert.equal(m.log.length, 3, 'still speaking');
  pass(1200);
  assert.equal(m.log.length, 4);

  const m2 = start();
  S.reacts = () => line('Hold on.');
  visit();
  game.botThrow(true);
  assert.equal(m2.log.length, 4);
});

test('they let the caller finish before they step up, but not for ever', () => {
  const m = start();
  S.gap = () => 1000;
  S.talking = true;
  visit();
  pass(5000);
  assert.equal(m.log.length, 3, 'the caller is still speaking');
  S.talking = false;
  pass(200);
  assert.equal(m.log.length, 4);

  const stuck = start();
  S.gap = () => 1000;
  S.talking = true;  // a voice that never says it has finished
  visit();
  pass(10500);
  assert.equal(stuck.log.length, 3);
  pass(1000);
  assert.equal(stuck.log.length, 4);

  // Taken back while they were waiting, and thrown again a good while later: they wait for the caller afresh.
  const again = start();
  S.gap = () => 1000;
  S.talking = true;
  visit();
  pass(3000);
  game.undo();
  S.talking = false;
  pass(20000);
  assert.equal(again.log.length, 2);
  S.talking = true;
  game.push({ t: 'dart', seg: 1, mult: 1 });
  pass(5000);
  assert.equal(again.log.length, 3, 'the caller is speaking again');
  S.talking = false;
  pass(200);
  assert.equal(again.log.length, 4);

  const other = start({ career: false });
  S.talking = true;
  visit();
  pass(game.BOT_WAIT);
  assert.equal(other.log.length, 4, 'any other computer player throws when it always did');
});

test('the words come on the screen and aloud together, once the score has been called', () => {
  start();
  S.reacts = (_m, _b, after) => (after.lastVisit ? line('Not much from you there.') : null);
  visit();
  assert.equal(S.waiting.length, 1);
  assert.equal(S.waiting[0].pause, 700);
  assert.equal(card(), '', 'their place is there, with nothing in it');
  assert.deepEqual([S.aloud.length, S.spoken.length], [0, 0]);
  S.waiting[0].say();
  assert.equal(card(), '“Not much from you there.”');
  assert.equal(S.aloud[0].text, 'Not much from you there.');
  assert.equal(S.aloud[0].opts.country, 'GB-ENG');
  assert.equal(S.spoken.length, 1);
});

test('a new dart, or taking one back, and the moment for a word has gone', () => {
  const m = start();
  S.gap = () => 60000;
  S.reacts = (_m, _b, after) => (after.lastVisit ? line('Too slow.') : null);
  visit();
  game.botThrow(true);
  assert.ok(S.waiting[0].off, 'a dart was thrown first');
  S.waiting[0].say();
  assert.equal(S.spoken.length, 0, 'and it was not used up');
  assert.equal(card(), '');
  game.undo();  // the computer's dart, and the player's third
  assert.equal(m.log.length, 2);
  game.push({ t: 'dart', seg: 1, mult: 1 });
  S.waiting.at(-1).say();
  assert.equal(card(), '“Too slow.”');
  game.undo();
  assert.equal(card(), '', 'nothing stays on the screen about a visit that did not happen');
});

test('what they said is gone once both have thrown again', () => {
  start();
  S.gap = () => 60000;
  S.reacts = (_m, _b, after) => (after.lastVisit && after.throws.length === 3 ? line('Lovely.') : null);
  visit();
  S.waiting.at(-1).say();
  const theirs = () => { for (let k = 0; k < 3; k++) game.botThrow(true); };
  theirs();
  assert.equal(card(), '“Lovely.”');
  visit();
  assert.equal(card(), '“Lovely.”');
  theirs();
  assert.equal(card(), '');
});

test('the first words come before the first dart, and only once', () => {
  let asked = 0;
  const opening = () => { asked++; return line('After you.', { kind: 'intro' }); };
  const m = start();  // (this one opened in silence)
  assert.equal(asked, 0);
  S.intro = opening;
  app.setMatch({ ...m, id: 'another' });
  game.renderGame();
  game.renderGame();
  assert.equal(asked, 1);
  const half = { ...m, id: 'half-way', log: [{ t: 'dart', seg: 20, mult: 1 }] };
  app.setMatch(half);
  game.renderGame();
  assert.equal(asked, 1, 'a match opened again half way does not start with a greeting');
});

test('with the back-chat off they are silent and still throw like a person', () => {
  const m = start();
  S.banter = false;
  S.reacts = () => line('Nobody hears this.');
  visit();
  assert.equal(S.waiting.length, 0);
  assert.equal(card(), null, 'and their place on the screen is gone');
  pass(1710);
  assert.equal(m.log.length, 4);
  assert.deepEqual(S.asked.slice(0, 1), [0]);
});

test('as they speak only their own words are drawn, so a button that is held down then still works', () => {
  for (const [simple, says] of [[false, card], [false, bar], [true, bar]]) {
    const m = start({ simple });
    S.reacts = (_m, _b, after) => (after.lastVisit ? line('Not much from you there.') : null);
    visit();
    const before = drawn, buttons = () => side.innerHTML.slice(side.innerHTML.indexOf('class="actions'));
    const under = buttons();
    S.waiting.at(-1).say();
    assert.equal(says(), '“Not much from you there.”');
    assert.equal(drawn, before, 'the rest of the screen is as it was');
    assert.equal(buttons(), under);
    game.renderGame();
    assert.equal(says(), '“Not much from you there.”', 'and whatever is drawn next has them too');
    game.undo();
    assert.equal(m.log.length, 2);
    assert.equal(says(), '');
  }
});

test('in Simple mode their words are on the screen as well, in the top bar, until the next visit has been thrown', () => {
  start();
  assert.match(side.innerHTML, /<div class="title-said aside">[^]*<span class="spacer"><\/span>/, 'otherwise that place is one to be shown where the card is out of sight');
  start({ simple: true });
  S.gap = () => 60000;
  S.reacts = (_m, _b, after) => (after.lastVisit && after.throws.length === 3 ? line('Lovely.') : null);
  assert.equal(card(), null, 'no card');
  assert.equal(bar(), '', 'and nothing to be seen where the words will be');
  visit();
  S.waiting.at(-1).say();
  assert.equal(bar(), '“Lovely.”');
  assert.match(side.innerHTML, /<div class="said"[^>]*role="status"><p>.*<b>Davey <\/b>/, 'read out with who says it');
  game.botThrow(true);
  game.botThrow(true);
  assert.equal(bar(), '“Lovely.”');
  game.botThrow(true);
  assert.equal(bar(), '', 'gone with their visit');

  start({ simple: true });
  S.banter = false;
  game.renderGame();
  assert.equal(bar(), null, 'with the back-chat off the bar is as it always was');
  start({ simple: true, career: false });
  assert.equal(bar(), null, 'as with any other computer player');
  assert.match(side.innerHTML, /<\/span>\s*<span class="spacer"><\/span>/);
});
