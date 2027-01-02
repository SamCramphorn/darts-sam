// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// A game's own layout on a phone (web/screens/phonegame.js): who is where in the scores, and which message is shown.
// How it fits a screen is in tests/e2e/phonegame.e2e.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { oneMessage, phoneFits, phoneMarks, phoneScores, zoomHtml } from '../web/screens/phonegame.js';
import { compute, gameById } from '../web/engine.js';
import x01 from '../web/games/x01.js';

const order = html => [...html.matchAll(/class="pg-(line|now|cell)[^"]*"[\s\S]*?class="pg-name">([^<]*)</g)].map(m => `${m[1]} ${m[2]}`);
const player = (name, big, more = {}) => ({ name, big, small: '9 darts', ...more });

test('phone game: the games there is a place for', () => {
  const fits = ['x01', 'clock', 'killer', 'cricket', 'bermuda', 'random', 'c121', 'rcheckout', 'd99', 'bowling', 'zombies'].filter(id => phoneFits(gameById(id)));
  assert.deepEqual(fits, ['x01', 'clock', 'killer', 'cricket', 'bermuda', 'random', 'c121', 'rcheckout', 'd99'], 'a sport or an arcade game keeps the layout it had');
  assert.equal(phoneFits({ panel: () => '<table></table>' }), false, 'and so does a table that nothing is said of on a line');
});

// Cricket for these players, after these visits ('T20 19 -'), and whose turn it is then.
const cricket = (players, ...visits) => {
  const log = visits.flatMap(v => [...v.split(' ').map(d => ({ t: 'dart', seg: d === '-' ? 0 : +d.replace(/\D/g, ''), mult: d === '-' ? 0 : d[0] === 'T' ? 3 : 1 })), { t: 'next' }]);
  const s = compute({ id: 'm', gameId: 'cricket', players, playerIds: players.map((_, i) => i + 1), opts: {}, log, seed: 1, startedAt: 1 });
  return { s, table: names => gameById('cricket').simplePanel(s, names, false) };
};

test('phone game: Cricket has a row of marks and points for each player, in their seats, and the last to throw can be put right', () => {
  const { s, table } = cricket(['Ann', 'Bob', 'Cat'], 'T20 T20 19'), last = { darts: ['T20', 'T20', '19'], total: 0, fix: true };
  assert.equal(s.current, 1);
  const html = phoneMarks({ rows: [player('Ann', 60, { last }), player('Bob', 0, { now: true }), player('Cat', 0)], table, turn: '<div class="turn"></div>' });
  assert.deepEqual([...html.matchAll(/class="pg-name">([^<]*)</g)].map(m => m[1]), ['Ann', 'Bob', 'Cat']);
  assert.match(html, /<th [^>]*class="who"><button [^>]*data-act="local-fix-open"[^>]*aria-label="Fix last visit: T20 T20 19"[^>]*><span class="pg-name">Ann</);
  assert.equal(html.match(/local-fix-open/g).length, 1);
  assert.match(html, /<tr role="row" class="cur" aria-current="true"><th scope="row" role="rowheader" class="who"><span class="pg-name">Bob</);
  assert.deepEqual([...html.matchAll(/class="pts">(\d+)</g)].map(m => m[1]), ['60', '0', '0']);
  assert.match(html, /class="turn"/);
  assert.doesNotMatch(phoneMarks({ rows: [player('Ann', 60, { last: { ...last, fix: false } }), player('Bob', 0, { now: true }), player('Cat', 0)], table }), /local-fix-open/);
});

test('phone game: Cricket is still a table to a screen reader, though it is not laid out as one', () => {
  const html = phoneMarks({ rows: [player('Ann', 0, { now: true }), player('Bob', 0)], table: cricket(['Ann', 'Bob']).table });
  for (const [tag, role] of [['table', 'table'], ['thead', 'rowgroup'], ['tbody', 'rowgroup'], ['tr', 'row'], ['td', 'cell'], ['th', '(?:column|row)header']]) {
    const all = html.match(new RegExp(`<${tag}[ >][^>]*`, 'g'));
    assert.ok(all.length && all.every(t => new RegExp(` role="${role}"`).test(t)), `${tag}: ${all.find(t => !new RegExp(` role="${role}"`).test(t))}`);
  }
});

test('phone game: in Cricket an achievement goes on the marks of whoever waits, and alone on the last visit', () => {
  const slip = '<div class="slip">Bullseye</div>', two = cricket(['Ann', 'Bob']).table;
  const rowOf = html => html.split('<tr').find(r => r.includes('Bullseye'))?.match(/pg-name">([^<]*)</)[1];
  assert.equal(rowOf(phoneMarks({ rows: [player('Ann', 0, { now: true }), player('Bob', 0)], table: two, slip })), 'Bob');
  assert.equal(rowOf(phoneMarks({ rows: [player('Ann', 0), player('Bob', 0, { now: true })], table: two, slip })), 'Ann');
  const alone = phoneMarks({ rows: [player('Ann', 0, { now: true, last: { darts: ['20'], total: 20, fix: true } })], table: cricket(['Ann']).table, slip });
  assert.deepEqual(order(alone), ['line Last visit']);
  assert.match(alone, /pg-line[^]*local-fix-open[^]*Bullseye[^]*pg-marks/);
  assert.equal(alone.split('Bullseye').length, 2);
});

test('phone game: a table game says what the thrower needs of its table on one line, and less of it for who waits', () => {
  const lines = (gameId, names, darts = []) => {
    const game = gameById(gameId), opts = Object.fromEntries((game.options ?? []).map(o => [o.key, o.default]));
    const s = compute({ id: 'm', gameId, players: names, playerIds: names.map((_, i) => i + 1), opts, log: darts.map(([seg, mult]) => ({ t: 'dart', seg, mult })), seed: 7, startedAt: 1 });
    return names.map((_, i) => game.phone(s, i));
  };
  assert.deepEqual(lines('c121', ['Ann', 'Bob'], [[20, 3], [19, 1]]), ['2 of 9 thrown · target 121 · round 1/10', 'target 121']);
  assert.deepEqual(lines('bermuda', ['Ann', 'Bob']), ['Aim for 12 · round 1/13', 'round 1/13']);
  assert.deepEqual(lines('d99', ['Ann', 'Bob'], [[20, 1], [20, 3]]), ['2 of 99 thrown · 4 points · Best streak 2 · S 1  D 0  T 1', '0 points · Best streak 0']);
  assert.match(lines('random', ['Ann', 'Bob'])[0], /^Aim for (Single|Double|Treble|Outer|Bull).* · Go 1\/20$/);
  assert.equal(lines('random', ['Ann', 'Bob'])[1], '');
  assert.deepEqual(lines('rcheckout', ['Ann', 'Bob']), ['0 of 6 thrown · Finish 1/10', '0 of 0 out']);
});

test('phone game: two players keep their places, whoever throws', () => {
  assert.deepEqual(order(phoneScores({ rows: [player('Ann', 421, { now: true }), player('Bob', 501)] })), ['now Ann', 'line Bob']);
  assert.deepEqual(order(phoneScores({ rows: [player('Ann', 421), player('Bob', 501, { now: true })] })), ['line Ann', 'now Bob']);
});

test('phone game: with more, the next to throw is first and the last to have thrown can be put right', () => {
  const last = { darts: ['T20', '5', '1'], total: 66, fix: true };
  const html = phoneScores({ rows: [player('Ann', 435, { last }), player('Bob', 501, { now: true }), player('Cat', 501), player('Dan', 501)] });
  assert.deepEqual(order(html), ['cell Cat', 'cell Dan', 'cell Ann', 'now Bob']);
  assert.match(html, /<button type="button" class="pg-cell" data-act="local-fix-open"[^>]*T20 5 1/);
  assert.equal(html.match(/local-fix-open/g).length, 1);
});

test('phone game: the last visit stands by who threw it, and on its own line for one player', () => {
  const last = { darts: ['T20', '5', '1'], total: 66, fix: true };
  assert.match(phoneScores({ rows: [player('Ann', 435, { last }), player('Bob', 501, { now: true })] }), /pg-line[\s\S]*Ann[\s\S]*local-fix-open[\s\S]*T20 5 1[\s\S]*66[\s\S]*435/);
  assert.doesNotMatch(phoneScores({ rows: [player('Ann', 435, { last: { ...last, fix: false } }), player('Bob', 501, { now: true })] }), /local-fix-open/);
  assert.deepEqual(order(phoneScores({ rows: [player('Ann', 435, { now: true, last })] })), ['line Last visit', 'now Ann']);
});

test('phone game: the figure is sized by how many characters it has, markup left out', () => {
  const n = big => +phoneScores({ rows: [player('Ann', big, { now: true })] }).match(/--n:(\d+)/)[1];
  assert.deepEqual([n(7), n(501), n('Bust'), n('<b>1001</b>')], [3, 3, 4, 4]);
});

test('phone game: a Japanese letter takes the room of nearly two', () => {
  const n = big => +phoneScores({ rows: [player('Ann', big, { now: true })], state: 'win' }).match(/--n:([\d.]+)/)[1];
  assert.equal(n('Ann wins!'), 9);
  assert.equal(n('Annの勝利！'), 10);
});

test('phone game: in Killer everybody has their lives beside their name, and a killer says so', () => {
  const s = compute({ id: 'm', gameId: 'killer', players: ['Ann', 'Bob', 'Cat'], playerIds: [1, 2, 3], opts: { lives: 3, become: 'double', kill: 'double', mode: 'classic' }, seed: 1, startedAt: 1,
    log: [[20, 1], null, [5, 1], null, [9, 1], null, [20, 2], [5, 2], [9, 2], null].map(d => (d ? { t: 'dart', seg: d[0], mult: d[1] } : { t: 'next' })) });
  const killer = gameById('killer'), rows = s.players.map((p, i) => player(p, killer.summary(s, i).big, { lives: killer.phoneLives(s, i), now: i === s.current }));
  assert.deepEqual(rows.map(r => r.lives), [{ n: 3, killer: true }, { n: 2, killer: false }, { n: 2, killer: false }]);
  for (const n of [2, 3]) {
    const html = phoneScores({ rows: rows.slice(0, n) });
    assert.equal([...html.matchAll(/class="pg-lives" role="img" aria-label="Lives: (\d)"[^>]*>(.*?)<\/span>/g)].map(m => (m[2].match(/<svg/g).length === +m[1] ? m[1] : 'other hearts')).sort().join(), n === 2 ? '2,3' : '2,2,3');
    assert.equal(html.match(/aria-label="KILLER"/g).length, 1);
  }
  assert.match(phoneScores({ rows: [player('Ann', 20, { now: true, lives: { n: 1, killer: false } }), player('Bob', 5, { out: true, lives: { n: 0, killer: false } })] }), /<span class="pg-lives">Out</);
});

// (a hook of the engine's of the same name once had End turn do something else)
test('phone game: Killer plays the same with its lives on a phone: End turn is three misses', () => {
  const s = compute({ id: 'm', gameId: 'killer', players: ['Ann', 'Bob'], playerIds: [1, 2], opts: { lives: 3 }, seed: 1, startedAt: 1,
    log: [{ t: 'dart', seg: 20, mult: 1 }, { t: 'next' }, { t: 'dart', seg: 5, mult: 1 }, { t: 'next' }, { t: 'dart', seg: 20, mult: 2 }, { t: 'next' }] });
  assert.deepEqual([s.current, s.killer, s.throws.length], [1, [true, false], 5]);
});

test('phone game: what a visit did to a total is said beside its darts (Bermuda halves it)', () => {
  const D = seg => ({ t: 'dart', seg, mult: seg ? 1 : 0 }), bermuda = gameById('bermuda');
  const after = log => { const s = compute({ id: 'm', gameId: 'bermuda', players: ['Ann'], playerIds: [1], opts: {}, seed: 1, startedAt: 1, log }); return [s.total[0], bermuda.visitMark(s, 0)]; };
  assert.deepEqual(after([D(0), D(0), D(0)]), [0, ''], 'nothing has no half');
  assert.deepEqual(after([D(12), D(12), D(0)]), [24, '']);
  assert.deepEqual(after([D(12), D(12), D(0), D(1), D(1), D(1)]), [12, '÷2']);
  assert.deepEqual(after([D(12), D(12), D(0), D(1), D(1), D(1), D(14), D(0), D(0)]), [26, '']);
  const last = { darts: ['1', '1', '1'], total: '÷2', mark: '÷2', bust: true, fix: true };
  assert.match(phoneScores({ rows: [player('Ann', 12, { last }), player('Bob', 24, { now: true })] }), /aria-label="Fix last visit: 1 1 1 ÷2"[^]*<b class="warn">÷2</);
  assert.match(phoneScores({ rows: [player('Ann', 12, { last }), player('Bob', 24, { now: true }), player('Cat', 9)] }), /<b class="pg-mark">÷2<[^]*>12</);
});

test('phone game: who threw last and is up again finds that visit beside their name, until their first dart', () => {
  const last = fix => ({ darts: ['T17', 'Bull'], total: 101, bust: false, fix });
  const box = (fix, state) => phoneScores({ rows: [player('Ann', 101), player('Bob', 101, { now: true, small: '0 darts', last: last(fix) })], state }).split('class="pg-now')[1];
  assert.match(box(true), /data-act="local-fix-open"[^>]*aria-label="Fix last visit: T17 Bull 101"/);
  assert.match(box(false), /<span class="pg-small parts"><span>0 darts</);
  assert.doesNotMatch(box(true, 'flash'), /local-fix-open/);
});

test('phone game: a result that is a sentence has the box to itself, not a line of tiny letters', () => {
  const box = (big, state) => phoneScores({ rows: [player('Ann', big, { now: true }), player('Bob', 30)], state }).match(/class="(pg-now[^"]*)"/)[1];
  assert.equal(box('Ann wins!', 'win'), 'pg-now win');
  assert.equal(box('Ann wins with 84 of 99 in the 20 (85%).', 'win'), 'pg-now win long');
});

test('phone game: of a line of several things each is whole or left out, and a long name gives way to it', () => {
  const head = (name, small) => phoneScores({ rows: [player(name, 61, { now: true, small }), player('Bob', 121, { small: 'target 121' })] }).match(/<div class="pg-head[^]*?<\/div>/)[0];
  assert.match(head('Ann', '1 of 9 thrown · target 121'), /class="pg-head">[^]*<span>1 of 9 thrown<\/span><span> · target 121<\/span>/);
  assert.match(head('Wilhelmina Moore', '1 of 9 thrown · target 121'), /class="pg-head tight"/);
  assert.match(head('Wilhelmina Moore', '6 darts · avg 60.5'), /class="pg-head"/);
});

test('phone game: a dart with a long name is written smaller, to stay in its box', () => {
  const html = phoneScores({ rows: [player('Ann', 301, { now: true })], turn: '<div class="turn"><div class="slot"><b>Daneben</b></div><div class="slot"><b>T20</b></div></div>' });
  assert.match(html, /<b class="long">Daneben<\/b>/);
  assert.match(html, /<b>T20<\/b>/);
});

test('phone game: legs, and sets when a match has them, are said once', () => {
  assert.match(phoneScores({ rows: [player('Ann', 501, { now: true, legs: 2 })] }), /aria-label="Legs: 2"[^>]*>2</);
  assert.match(phoneScores({ rows: [player('Ann', 501, { now: true, sets: 1, legs: 2 })] }), /aria-label="Sets: 1"[^>]*>S1<[\s\S]*aria-label="Legs: 2"[^>]*>L2</);
  const s = { opts: { legs: 3, sets: 1 }, thrown: [3], points: [60], legThrown: [3], score: [441], legs: [2], sets: [0] };
  assert.match(x01.summary(s, 0).small, /legs 2/);
  assert.doesNotMatch(x01.summary(s, 0, { tally: false }).small, /legs/);
});

test('phone game: an achievement is said on the line of whoever waits, not over the board or the score', () => {
  const slip = '<div class="slip">Bullseye</div>', of = (...rows) => phoneScores({ rows, slip });
  const inside = (html, kind) => new RegExp(`class="pg-${kind}">(?:(?!class="pg-now)[\\s\\S])*Bullseye`).test(html) && html.split('Bullseye').length === 2;
  assert.ok(inside(of(player('Ann', 451, { now: true })), 'line'), 'one player: on the last visit');
  assert.ok(inside(of(player('Ann', 451), player('Bob', 501, { now: true })), 'line'), 'two: on the other one, above');
  const below = of(player('Ann', 451, { now: true }), player('Bob', 501));
  assert.ok(below.indexOf('Bullseye') > below.indexOf('>Bob<') && below.split('Bullseye').length === 2, 'and below');
  assert.ok(inside(of(player('Ann', 451, { now: true }), player('Bob', 501), player('Cat', 501)), 'others'), 'more: on their row');
});

test('phone game: one message at a time, what waits for an answer first', () => {
  const el = (kind, button) => ({ kind, hidden: false, matches: s => s === '.' + kind, querySelector: () => (button ? {} : null) });
  const shown = (...children) => { const asks = oneMessage({ children }); return [children.filter(c => !c.hidden).map(c => c.kind).join(), asks]; };
  assert.deepEqual(shown(el('paused', true), el('banner'), el('turnwait')), ['paused', true]);
  assert.deepEqual(shown(el('tip'), el('turnwait')), ['turnwait', false]);
  assert.deepEqual(shown(el('banner'), el('modal', true)), ['banner,modal', false], 'a question over everything is left alone');
  assert.deepEqual(shown(), ['', false]);
  assert.equal(oneMessage(null), false);
});

test('phone game: zoomHtml shows a Reset button when the close-up has been panned', () => {
  assert.doesNotMatch(zoomHtml(true, false), /pg-zoom panned/);
  assert.match(zoomHtml(true, false, true), /<button type="button" class="pg-zoom panned">Reset<\/button>/);
});
