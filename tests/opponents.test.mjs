// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// Career's opponents: their lines (web/banterlines.js), and who says what, when, and how long they
// take over a dart (web/opponents.js). The matches here are real ones, worked out by the engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { OPPONENT_LINES } = await import('../web/banterlines.js');
const { asides, beat, calledBy, chance, createOpponents, dartGap, delivery, mannerOf, pickLine, remember, situation, withName } = await import('../web/opponents.js');
const { BANTER_BANK } = await import('../web/banter.js');
const { PROS, TIERS } = await import('../web/career.js');
const { compute, gameById, newMatch } = await import('../web/engine.js');
const { botLevel } = await import('../web/bot.js');

const seeded = (seed = 1) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const always = () => 0, never = () => 0.999999;
const KINDS = ['intro', 'playerMax', 'playerGood', 'playerMiss', 'playerBust', 'missedDouble', 'playerOnFinish', 'playerCheckout', 'botBig', 'botMiss',
  'botBust', 'botMissedDouble', 'botLeg', 'leading', 'trailing', 'matchWin', 'matchLoss', 'cough'];
const memory = () => { const kept = {}; return { kept, get: (k, d) => kept[k] ?? d, set: (k, v) => { kept[k] = v; } }; };
const talkers = (over = {}) => createOpponents({ store: memory(), lines: () => OPPONENT_LINES, failed: () => false, ...over });

// ---------- a match, and darts thrown in it ----------
let ids = 0;
const career = (proId = 'p01', over = {}) => {
  const pro = PROS.find(p => p.id === proId);
  return { ...newMatch('x01', ['Sam', pro.name], { start: 501, legs: 3, sets: 1, out: 'double', career: { proId, proCountry: pro.country, proLevel: pro.level, tier: 0 }, ...over }), id: `m${++ids}`, log: [] };
};
const dart = name => {
  if (name === 'miss') return { t: 'dart', seg: 0, mult: 0 };
  if (name === 'bull') return { t: 'dart', seg: 25, mult: 2 };
  return { t: 'dart', seg: +name.slice(1), mult: { S: 1, D: 2, T: 3 }[name[0]] };
};
// Throw these and give back the game either side of the last one.
function thrown(m, ...names) {
  let before;
  for (const n of names) { before = compute(m); m.log.push(typeof n === 'object' ? n : dart(n)); }
  return [before, compute(m)];
}
// Play the match to its end, both sides thrown by a computer level; after(before, after) hears of every dart.
function playOut(m, level, random, each) {
  let s = compute(m);
  while (s.winner == null && m.log.length < 5000) {
    const before = s;
    m.log.push({ t: 'dart', ...gameById('x01').bot(s, botLevel(level), random) });
    each(before, s = compute(m));
  }
  return s;
}
const sixty = ['T20', 'miss', 'miss'], happened = (m, ...names) => situation(...thrown(m, ...names));

// ---------- the lines ----------
test('every opponent has their own lines for every situation, and no line belongs to two of them', () => {
  assert.deepEqual(Object.keys(OPPONENT_LINES).sort(), PROS.map(p => p.id).sort());
  const heard = new Map(), plain = s => s.slice(3).replace(', {name}', '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim();
  for (const [id, who] of Object.entries(OPPONENT_LINES)) {
    assert.ok(who.style.length > 20, `${id} says who they are`);
    assert.deepEqual(Object.keys(who.lines).sort(), [...KINDS].sort(), id);
    for (const [kind, lines] of Object.entries(who.lines)) {
      assert.ok(lines.length >= 2, `${id} ${kind}`);
      for (const line of lines) {
        assert.match(line, /^[grfni][:*] \S/, `${id} ${kind}: the mood comes first: ${line}`);
        assert.ok(!heard.has(plain(line)), `${id} ${kind} says what ${heard.get(plain(line))} says: ${line}`);
        heard.set(plain(line), `${id} ${kind}`);
      }
    }
  }
});

test('lines can be read out by a device voice, and said with or without the name', () => {
  for (const [id, who] of Object.entries(OPPONENT_LINES)) for (const line of Object.values(who.lines).flat()) {
    const text = line.slice(3);
    assert.ok(text.length <= 72, `${id}, too long to say between two visits: ${text}`);
    assert.doesNotMatch(text, /[*_“”’—–…\d]|\b(hmm|shh|psst|pfft|argh)\b/i, `${id}: ${text}`);
    assert.equal(text.split('{').length - 1, text.split(', {name}').length - 1, `${id}, the name is always ", {name}": ${text}`);
    assert.doesNotMatch(withName(text, ''), /\{|\s,|,,|^,|^\s/, `${id}: ${text}`);
    assert.doesNotMatch(text, /\b(damn|hell|bloody|crap|sod|git|idiot|stupid|moron|dumb|fat|loser)\b/i, `${id}: ${text}`);
  }
  assert.equal(withName('Nice and steady, {name}.', 'Sam'), 'Nice and steady, Sam.');
  assert.equal(withName('Nice and steady, {name}.', ''), 'Nice and steady.');
  assert.equal(withName('Evening, {name}! After you.', '$&'), 'Evening, $&! After you.');
});

// ---------- the picker ----------
test('an ordinary line comes again once the ordinary ones have all been said, a joke only once every other line has', () => {
  const random = seeded(7);
  for (const [n, hobby] of [[2, []], [5, []], [3, [1]], [5, [0, 4]], [6, [1, 2, 3, 5]], [2, [0]], [4, [1, 2, 3]]]) {
    const usual = Array.from({ length: n }, (_, i) => i).filter(i => !hobby.includes(i)), heard = [];
    let said = [];
    for (let k = 0; k < 200; k++) {
      const i = pickLine(n, said, { hobby, random });
      assert.ok(i >= 0 && i < n, `there is always something to say (${n} lines, ${hobby.length} of them jokes)`);
      heard.push(i);
      said = remember(said, i, n, hobby);
    }
    if (usual.length > 1) for (let k = 1; k < heard.length; k++) assert.notEqual(heard[k], heard[k - 1], 'the same line twice running');
    const rounds = heard.filter(i => usual.includes(i));
    for (let k = 0; k + usual.length <= rounds.length; k += usual.length) assert.equal(new Set(rounds.slice(k, k + usual.length)).size, usual.length, `${rounds}`);
    heard.forEach((i, k) => {
      const next = heard.indexOf(i, k + 1);
      if (hobby.includes(i) && next > 0) assert.equal(new Set(heard.slice(k, next)).size, n, `the joke ${i} again before the rest: ${heard.slice(k, next + 1)}`);
    });
    assert.ok(hobby.every(i => heard.filter(x => x === i).length > 2), 'and jokes do come again');
  }
});

test('which line comes next is chance, not the order they are written in', () => {
  const firsts = new Set(), random = seeded(3);
  for (let k = 0; k < 60; k++) firsts.add(pickLine(5, [], { random }));
  assert.equal(firsts.size, 5);
  assert.equal(pickLine(3, [0, 1], { random }), 2);
  assert.equal(pickLine(3, [0, 1], { not: [2], random }), -1, 'nothing left to say: nothing is said');
  assert.equal(pickLine(3, [0], { hobby: [1, 2], joke: false, not: [0], random }), -1, 'and no joke where one is not wanted');
  assert.equal(pickLine(3, [9, 1], { random: always }), 0, 'a place from a longer, older list is no trouble');
});

test('what an opponent has said is remembered in the next match and after a reload', () => {
  const store = memory(), all = OPPONENT_LINES.p10.lines.playerBust.length, heard = [];
  for (let k = 0; k < all; k++) {
    const o = talkers({ store, random: always }), m = career('p10');  // a new page and a new match each time
    const line = o.react(m, ...thrown(m, ...Array(3).fill(['T20', 'T20', 'T20', 'miss', 'miss', 'miss']).flat().slice(0, 12), 'T20', 'T20', 'T20'));
    assert.equal(line.kind, 'playerBust');
    heard.push(line.text);
    o.spoken(line);
  }
  assert.equal(new Set(heard).size, all);
});

test('nobody is one long joke: ordinary remarks come between two about what they are known for', () => {
  for (const proId of ['p08', 'p10', 'p11', 'p19', 'p25']) {
    const store = memory(), random = seeded(21), throws = seeded(4), jokes = new Set(Object.values(OPPONENT_LINES[proId].lines).flat().filter(l => l[1] === '*').map(l => withName(l.slice(3), '')));
    let said = 0, joked = 0;
    for (let k = 0; k < 12; k++) {
      const o = talkers({ store, random }), m = career(proId);
      let since = 9;
      const each = line => {
        if (!line) return;
        const joke = jokes.has(line.text.replace(', Sam', ''));
        if (joke) assert.ok(since >= 2, `${proId}: ${line.text}`);
        since = joke ? 0 : since + 1;
        said++; joked += joke;
        o.spoken(line);
      };
      each(o.intro(m));
      playOut(m, 8, throws, (b, a) => each(o.react(m, b, a)));
    }
    assert.ok(joked && joked / said < 0.4, `${proId}: ${joked} of ${said}`);
    assert.ok(said > 40, `${proId} does not run out of things to say: ${said}`);
  }
});

test('every situation has an ordinary line, and two where it has four or more', () => {
  for (const [id, who] of Object.entries(OPPONENT_LINES)) for (const [kind, lines] of Object.entries(who.lines)) {
    const usual = lines.filter(l => l[1] === ':').length;
    assert.ok(usual >= (lines.length >= 4 ? 2 : 1), `${id} ${kind}: ${usual} of ${lines.length}`);
  }
});

test('nobody says the same thing twice in one match, however long it is', () => {
  const o = talkers({ random: seeded(5) }), m = career('p30', { legs: 14 }), heard = [];
  playOut(m, 13, seeded(9), (b, a) => { const line = o.react(m, b, a); if (line) { heard.push(line.text); o.spoken(line); } });
  assert.ok(heard.length > 15, `${heard.length} lines`);
  assert.equal(new Set(heard).size, heard.length, heard.join(' | '));
});

test('a line that came too late to be said is not used up', () => {
  const store = memory(), o = talkers({ store, random: always }), m = career();
  assert.ok(o.intro(m));
  assert.equal(store.kept.banterSaid, undefined);
  o.spoken(o.intro(m));
  assert.equal(store.kept.banterSaid.p01.intro.length, 1);
});

// ---------- reacting to what happened ----------
test('what they talk about is what really happened, on both sides', () => {
  const m = career();
  const [b, a] = thrown(m, 'T20', 'T20');
  assert.equal(situation(b, a), null, 'nothing is said half way through a visit');
  assert.deepEqual(happened(m, 'T20'), { kind: 'playerMax', seat: 0, total: 180 });
  assert.deepEqual(happened(m, 'T20', 'T20', 'T20'), { kind: 'botBig', seat: 1, total: 180 });
  assert.equal(happened(m, 'T20', 'S20', 'S20').kind, 'playerGood');        // 221 left
  assert.equal(happened(m, 'S1', 'S5', 'S20').kind, 'botMiss');             // 295 left
  assert.equal(happened(m, 'S1', 'S5', 'miss').kind, 'playerMiss');         // 215 left
  assert.equal(happened(m, 'S20', 'S20', 'S20').kind, '');                  // an ordinary 60 is nothing to talk about
  assert.equal(happened(m, 'T20', 'T20', 'T19').kind, 'playerGood');        // 38 left
  assert.equal(happened(m, 'T20', 'T20', 'S20').kind, 'botBig');            // 95 left
  assert.equal(happened(m, 'miss', 'S6', 'miss').kind, 'missedDouble');     // aimed at double 19, then double 16
  assert.equal(happened(m, 'T20', 'T20').kind, 'botBust');
  assert.equal(happened(m, 'S20', 'S20').kind, 'playerBust');
  assert.equal(happened(m, 'S5', 'S5', 'S5').kind, '', '15 with 95 to finish is not a poor scoring visit');
  assert.equal(happened(m, 'D16').kind, 'playerCheckout');
});

test('a double somebody aimed at and missed counts, a dart nobody threw does not', () => {
  const at40 = () => { const m = career(); thrown(m, 'T20', 'T20', 'T20', ...sixty, 'T20', 'T20', 'T20', ...sixty, 'T19', 'T8', 'miss'); return m; };  // 60 left
  const m = at40(); thrown(m, ...sixty, 'S20', 'miss');
  assert.equal(happened(m, 'miss').kind, 'missedDouble');                   // single 20, then twice at tops
  const early = at40(); thrown(early, ...sixty, 'S20');
  assert.equal(happened(early, { t: 'next', force: true }).kind, '', 'the visit ended early: no dart was thrown at the double');
  const typed = at40(); thrown(typed, ...sixty);
  assert.equal(happened(typed, { t: 'visit', total: 20 }).kind, '', 'a typed total does not say what was aimed at');
});

test('the end of the match is seen from the opponent\'s side', () => {
  const win = career('p01', { start: 101, legs: 1 });
  thrown(win, 'T20', 'S1');
  assert.equal(happened(win, 'D20').kind, 'matchWin');
  const loss = career('p01', { start: 101, legs: 1 });
  thrown(loss, ...sixty, 'T20', 'S1');
  assert.equal(happened(loss, 'D20').kind, 'matchLoss');
  assert.equal(chance('matchLoss', { chat: 0.5, quiet: 0 }), 1, 'even the quietest says something at the end');
});

test('being in front, or behind, is only mentioned when it is so', () => {
  const m = career();
  assert.deepEqual(asides(thrown(m, ...sixty)[1], 0), []);
  assert.deepEqual(asides(thrown(m, 'T20', 'T20', 'T20')[1], 1), ['leading']);                      // 441 against 321
  assert.deepEqual(asides(thrown(m, 'T20', 'T20', 'T20', ...sixty, 'T20', 'T20', 'T20')[1], 0), ['trailing']);  // 81 against 261
  assert.deepEqual(asides(thrown(m, ...sixty)[1], 1), ['playerOnFinish', 'trailing'], 'the player steps up with 81 left, against 201');
  const legs = career(); thrown(legs, 'T20', 'T20', 'T20', ...sixty, 'T20', 'T20', 'T20', ...sixty, 'T20', 'T19');
  assert.deepEqual(asides(thrown(legs, 'D12')[1], 0), [], 'the leg itself is what they talk about when it ends');
  assert.deepEqual(asides(thrown(legs, ...sixty)[1], 1), [], 'a leg down, but in front in this one: neither');
  assert.deepEqual(asides(thrown(legs, ...sixty)[1], 0), ['trailing'], 'a leg down, and level in this one');
});

// ---------- silence ----------
test('most of the time they say nothing: how much depends on who it is', () => {
  const random = seeded(11);
  const share = (proId, matches = 25) => {  // of the visits, how many they had a word about
    const o = talkers({ random });
    let words = 0, visits = 0;
    for (let k = 0; k < matches; k++) {
      const m = career(proId);
      playOut(m, 8, random, (b, a) => { visits += !!situation(b, a); const line = o.react(m, b, a); if (line) { words++; o.spoken(line); } });
    }
    return words / visits;
  };
  const quiet = share('p29'), usual = share('p19'), chatty = share('p21');
  assert.ok(quiet < usual && usual < chatty, `${quiet} < ${usual} < ${chatty}`);
  assert.ok(chatty < 0.33, `the most talkative speaks after ${chatty} of the visits`);
  assert.ok(quiet > 0.03 && quiet < 0.16, `the quietest speaks after ${quiet} of the visits`);
});

test('they hold their tongue just after speaking, and do not harp on one subject', () => {
  const p = (quiet, again = 0) => chance('playerBust', { quiet, again });
  assert.ok(p(0) < p(1) && p(1) < p(2) && p(2) < p(3));
  assert.equal(p(3), p(8));
  const after = (quiet, chat) => chance('playerBust', { quiet, chat });
  for (const chat of [1.2, 0.85]) assert.ok(after(16, chat) > 1.3 * after(8, chat), 'most look for something to say after a long silence');
  assert.equal(after(16, 0.5), after(8, 0.5), 'the quietest are happy with it');
  assert.ok(p(5, 1) < p(5) && p(5, 2) < p(5, 1));
  assert.ok(chance('playerMax', { quiet: 0 }) > 0.5, 'a 180 gets a word all the same');
  assert.equal(chance('nonsense'), 0);
});

test('a quiet opponent has little to say, but a big moment still gets a word', () => {
  const quiet = mannerOf('p29'), talker = mannerOf('p21');
  assert.ok(chance('playerMax', quiet) > 0.45);
  for (const kind of ['playerBust', 'playerOnFinish', 'botBust']) assert.ok(chance(kind, quiet) < 0.3 * chance(kind, talker), kind);
});

test('it is the unusual that gets a remark: a good visit from someone who rarely has one', () => {
  assert.ok(chance('playerGood', { total: 100, usual: 40 }) > 2 * chance('playerGood', { total: 100, usual: 95 }));
  assert.ok(chance('botMiss', { total: 20, usual: 60 }) > 2 * chance('botMiss', { total: 20, usual: 22 }));
  assert.ok(chance('botBig', { total: 180, usual: 90 }) > chance('botBig', { total: 140, usual: 90 }));
  assert.ok(chance('playerOnFinish', { left: 32 }) > chance('playerOnFinish', { left: 81 }));
});

test('a visit with nothing in it is passed over in silence', () => {
  const o = talkers({ random: always }), m = career();
  assert.equal(o.react(m, ...thrown(m, 'S20', 'S20', 'S5')), null);
  const o2 = talkers({ random: never }), m2 = career();
  assert.equal(o2.intro(m2), null);
  assert.equal(o2.react(m2, ...thrown(m2, 'T20', 'T20', 'T20')), null, 'even a 180, now and then');
});

// ---------- the player's name ----------
test('the player\'s name comes up now and then, never often, and only if it is one', () => {
  const o = talkers({ random: seeded(21) }), random = seeded(4);
  let lines = 0, named = 0, most = 0;
  for (let k = 0; k < 40; k++) {
    const m = career(PROS[k % 30].id);
    let here = 0;
    const say = line => { if (line) { lines++; here += /\bSam\b/.test(line.text); o.spoken(line); assert.doesNotMatch(line.text, /[{}]/); } };
    say(o.intro(m));
    playOut(m, 9, random, (b, a) => say(o.react(m, b, a)));
    named += here; most = Math.max(most, here);
  }
  assert.ok(named > 5 && named / lines < 0.15, `${named} of ${lines}`);
  assert.ok(most <= 2);
  assert.deepEqual(['Sam', 'Zoë Smith', 'SAM', "D'Arcy", 'Player 1', 'The Hammer', 'Big Al', 'x', '180king', 'Guest', '', null].map(calledBy),
    ['Sam', 'Zoë', 'Sam', "D'Arcy", '', '', '', '', '', '', '', '']);
});

test('a cough is rare: once in three legs, never straight after a word, and not when nobody would hear it', () => {
  const o = talkers({ random: always }), m = career('p01'), leg = n => ({ ...compute(m), legsEnded: n });
  assert.ok(o.mayCough(m, leg(0)));
  assert.ok(!o.mayCough(m, leg(0), false), 'with the sound off');
  o.coughed(m, leg(0));
  assert.deepEqual([0, 1, 2, 3].map(n => o.mayCough(m, leg(n))), [false, false, false, true]);
  const line = o.cough(m);
  assert.equal(line.kind, 'cough');
  o.spoken(line);
  assert.ok(!o.mayCough(m, leg(9)), 'they have only just spoken');
});

// ---------- how long they take ----------
test('on top of the wait the player has set they take a moment of their own, never the same, by their pace', () => {
  const o = talkers({ random: seeded(5) }), late = proId => Array.from({ length: 300 }, (_, k) => {
    const m = { ...career(proId), id: `h${proId}${k}`, log: [] };
    thrown(m, 'S20', 'S1', 'S5');
    return o.gap(m, compute(m), true);
  });
  const mean = list => list.reduce((a, b) => a + b, 0) / list.length, quick = late('p22'), slow = late('p10');
  for (const list of [quick, slow]) assert.ok(Math.min(...list) >= 0 && Math.max(...list) <= 3100 && new Set(list).size > 100, `${Math.min(...list)} ${Math.max(...list)}`);
  assert.ok(mean(quick) < 700 && mean(slow) > 1100, `${mean(quick)} ${mean(slow)}`);
});

test('after winning a leg they fetch their darts before they start the next', () => {
  const o = talkers({ random: seeded(8) }), m = career('p01', { start: 101 }), won = [], walk = [];
  for (let k = 0; k < 40; k++) {
    const next = { ...m, id: `w${k}`, log: [] };
    thrown(next, 'miss', 'miss', 'miss');
    walk.push(o.gap(next, compute(next)));
    thrown(next, ...['T17', 'bull'].map(n => ({ ...dart(n), src: 'bot' })));
    const s = compute(next);
    assert.deepEqual([s.legsEnded, s.current], [1, 1], 'their leg, and their throw');
    won.push(o.gap(next, s));
  }
  assert.ok(Math.min(...won) >= 4500 && Math.max(...won) <= 9500 && Math.max(...walk) <= 4500, `${Math.min(...won)} ${Math.max(...walk)}`);
});

test('no two darts take quite the same time, and each opponent has their own pace', () => {
  const s = compute(career()); s.current = 1; s.turn = [{ seg: 20, mult: 1 }];
  const gaps = (pace, seed = 2) => { const random = seeded(seed); return Array.from({ length: 200 }, () => dartGap(s, pace, { random })); };
  const mean = list => list.reduce((a, b) => a + b) / list.length;
  const quick = gaps(mannerOf('p22').pace), usual = gaps(1), slow = gaps(mannerOf('p10').pace);
  assert.ok(mean(quick) < 0.75 * mean(usual) && mean(slow) > 1.25 * mean(usual), `${mean(quick)} ${mean(usual)} ${mean(slow)}`);
  assert.ok(new Set(usual).size > 150);
  const sd = Math.sqrt(mean(usual.map(g => (g - mean(usual)) ** 2)));
  assert.ok(sd / mean(usual) > 0.12 && sd / mean(usual) < 0.4, `spread ${sd / mean(usual)}`);
  assert.ok(Math.min(...quick) >= 650 && Math.max(...slow) <= 6500);
});

test('a dart at a double takes a little longer, and so does a change of plan', () => {
  const s = compute(career()); s.current = 1;
  const mean = (left, last) => { const random = seeded(6); s.score[1] = left; s.turn = [last]; let sum = 0; for (let k = 0; k < 300; k++) sum += dartGap(s, 1, { random }); return sum / 300; };
  const scoring = mean(301, { seg: 20, mult: 3 });
  assert.ok(mean(40, { seg: 20, mult: 1 }) > 1.2 * scoring);
  assert.ok(mean(40, { seg: 20, mult: 1 }) < 1.8 * scoring);
  assert.ok(mean(81, { seg: 20, mult: 1 }) > 1.2 * scoring, '101 left, aimed at the treble 17, hit a single 20: now what?');
});

test('the wait before a word is never the same either, and a surprise comes out sooner than an aside', () => {
  const waits = (kind, pace) => { const random = seeded(8); return Array.from({ length: 100 }, () => beat(kind, pace, random)); };
  const mean = list => list.reduce((a, b) => a + b) / list.length;
  assert.ok(mean(waits('playerMax')) < mean(waits('playerCheckout')) && mean(waits('playerCheckout')) < mean(waits('leading')));
  assert.ok(mean(waits('playerGood', 0.65)) < mean(waits('playerGood', 1.35)));
  assert.ok(new Set(waits('playerGood')).size > 80);
  assert.ok(Math.min(...waits('playerMax')) >= 150 && Math.max(...waits('leading', 1.35)) <= 4000);
});

test('each opponent speaks at their own speed and pitch, always the same', () => {
  for (const { id } of PROS) {
    const { rate, pitch } = delivery(id);
    assert.ok(rate >= 0.9 && rate <= 1.16 && pitch >= 0.9 && pitch <= 1.08, id);
    assert.deepEqual(delivery(id), delivery(id));
    assert.ok(mannerOf(id).chat >= 0.5 && mannerOf(id).chat <= 1.25);
  }
});

// ---------- the app's other languages ----------
test('in another language they draw on the shared, translated bank, with the same manners', () => {
  const o = talkers({ lang: () => 'de', random: always }), m = career('p07'), heard = new Set();
  const line = o.intro(m);
  assert.ok(BANTER_BANK.intro[0].includes(line.text) && !line.mine);
  assert.equal(line.clipUrl, 'audio/banter/central_european/intro-0-0.mp3', 'with its recording, as before');
  assert.ok(BANTER_BANK.playerGood[0].includes(o.react(m, ...thrown(m, 'T20', 'T20', 'T20')).text), 'a 180 is a good visit there');
  assert.equal(o.react(m, ...thrown(m, 'S1', 'S5', 'S1')), null, 'nothing in the bank about their own poor visit');
  for (let k = 0; k < BANTER_BANK.intro[0].length; k++) { const l = o.intro(career('p07')); heard.add(l.text); o.spoken(l); }
  assert.equal(heard.size, BANTER_BANK.intro[0].length, 'no repeat until they have all been said');
});

test('while their own lines are on the way they say nothing; if those can\'t be had, the shared bank does', () => {
  const m = career();
  assert.equal(talkers({ lines: () => null, random: always }).intro(m), null);
  assert.ok(BANTER_BANK.intro[0].includes(talkers({ lines: () => null, failed: () => true, random: always }).intro(m).text));
});

test('the card of the next match keeps its line, and the match opens with another', () => {
  const store = memory(), o = talkers({ store, random: always });
  const { career: info } = career('p05').opts, first = o.card(info, 'c1:1:0:0');
  assert.equal(o.card(info, 'c1:1:0:0'), first);
  assert.equal(talkers({ store }).card(info, 'c1:1:0:0'), first, 'after a reload too');
  assert.notEqual(o.intro(career('p05')).text, first);
  assert.notEqual(o.card(info, 'c1:1:0:1'), first);
  assert.equal(talkers({ lang: () => 'nl' }).card(info, 'x'), null, 'the shared bank writes its own card');
});

// ---------- Career off ----------
test('with Career off none of this is fetched, and the lines only when somebody is about to speak', () => {
  const web = resolve(dirname(fileURLToPath(import.meta.url)), '../web'), read = f => readFileSync(resolve(web, f), 'utf8');
  const fixed = src => [...src.matchAll(/^\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm)].map(m => m[1]);
  const todo = ['app.js'], seen = new Set();
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const spec of fixed(read(f))) todo.push(relative(web, resolve(web, dirname(f), spec)).split(sep).join('/'));
  }
  assert.ok(seen.has('screens/game.js') && !seen.has('opponents.js') && !seen.has('banterlines.js'));
  assert.ok(!fixed(read('opponents.js')).includes('./banterlines.js'), 'fetched when first needed, not with the module');
  const list = name => read('sw.js').match(new RegExp(`const ${name} = \\[([^]*?)\\];`))[1];
  assert.ok(list('FILES').includes("'opponents.js'") && list('LATER').includes("'banterlines.js'"), 'kept for offline once used, never fetched ahead');
});
