// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// A game on a phone, behind phoneGame (server/features.py): the bar, the scores, the board and the buttons, each
// with a place of its own, and nothing that scrolls. phonegame.css lays it out and screens/game.js fills it.
// Without the TV view the board is as wide as the phone, to be tapped. With it (cameras scoring, the phone stood
// up) the scores take the room, to be read from the oche, and the board shows its close-up.
import { t } from '../i18n.js';

// A phone, either way up. A short window on a computer has a mouse, and keeps the layout it had.
export const PHONE = '(orientation: portrait) and (max-width: 600px), (orientation: landscape) and (max-height: 600px) and (pointer: coarse)';
export const onPhone = () => !!globalThis.matchMedia?.(PHONE).matches;

// The games there is a place for so far. One with a table of its own says what is needed of it on a line (phone), or has
// the table as its scores (simplePanel).
export const phoneFits = game => game.kind !== 'arcade' && game.collection !== 'world-of-sports' && !!(!game.panel || game.simplePanel || game.phone);

const PENCIL = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-5L16.5 3.5l4 4L9 19z M14 6l4 4"/></svg>';
const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21C5.5 15.4 2 12 2 8a5.3 5.3 0 0 1 10-2.5A5.3 5.3 0 0 1 22 8c0 4-3.5 7.4-10 13z"/></svg>';
// How much room a text takes, in letters. (A Japanese one is nearly as wide as two of ours.)
const letters = html => [...String(html).replace(/<[^>]*>/g, '').trim()].reduce((n, c) => n + (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uff60]/.test(c) ? 1.75 : 1), 0);

// What a player threw last: their darts and what they came to, or what became of the total (game.visitMark). Tapped, a
// wrong one can be put right (fix).
const lastHtml = ({ darts, total, bust, fix }) => {
  const inner = `<span class="pg-darts">${darts.join(' ')}</span><b${bust ? ' class="warn"' : ''}>${total}</b>`;
  return fix ? `<button type="button" class="pg-last" data-act="local-fix-open" title="${t('Fix last visit')}" aria-label="${`${t('Fix last visit')}: ${darts.join(' ')} ${total}`.trim()}">${inner}${PENCIL}</button>`
    : `<span class="pg-last">${inner}</span>`;
};

const won = (n, what, letter) => (n == null ? '' : `<i class="pg-legs" role="img" aria-label="${what}: ${n}" title="${what}">${letter}${n}</i>`);
const legsHtml = r => won(r.sets, t('Sets'), 'S') + won(r.legs, t('Legs'), r.sets == null ? '' : 'L');
// Killer (game.phoneLives): the lives, and who is a killer. In a small cell the word is its first letter.
const killerHtml = l => (l?.killer ? `<b class="pg-killer" role="img" aria-label="${t('KILLER')}">${t('KILLER')[0]}<span>${t('KILLER').slice(1)}</span></b>` : '');
const livesHtml = l => (l ? `<span class="pg-lives"${l.n ? ` role="img" aria-label="${t('Lives')}: ${l.n}" data-n="${l.n}"` : ''}>${HEART.repeat(l.n) || t('Out')}</span>` : '');
// Several things on one line: what there is no room for is left out whole ("target 12…" would be another target).
const partsHtml = small => String(small ?? '').split(' · ').map((s, i) => `<span>${i ? ' · ' : ''}${s}</span>`).join('');
const lineHtml = (r, slip) => `<div class="pg-line"><span class="pg-name">${r.name}</span>${legsHtml(r)}${killerHtml(r.lives)}${livesHtml(r.lives)}${
  r.last ? lastHtml(r.last) : `<span class="pg-small parts">${partsHtml(r.small)}</span>`}<b class="pg-left">${r.big}</b>${slip}</div>`;
// One player: their last visit has the line the other player's score would have.
const aloneHtml = (r, slip) => lineHtml({ name: t('Last visit'), big: r.last?.total ?? '', last: r.last && { ...r.last, total: '' } }, slip);

// What a dart is called is a longer word in some languages ("Daneben"): it is written smaller, to stay in its box.
const inBoxes = turn => turn.replace(/<b>([^<]{6,})<\/b>/g, '<b class="long">$1</b>');

// rows: every player in their seat's order, {name, big, small, sets, legs, lives, now, out, last}; name and big are HTML.
// state: what has just happened to the one in the box: '', 'flash', 'ton', 'bust', 'win' or 'warm'.
// note: said beside the name in place of `small`. sum: what this visit comes to. turn: the dart boxes (game.js).
// slip: an achievement just earned. It lies over whoever waits, for its few seconds: never over the board or the score.
export function phoneScores({ rows, state = '', note = '', sum = '', turn = '', arrive = false, slip = '' }) {
  const at = Math.max(0, rows.findIndex(r => r.now)), now = rows[at], n = Math.max(3, letters(now.big));
  // Who threw last can be up again (a leg's winner starts the next): until their first dart, that visit is beside their name, to be put right.
  const lives = state === 'win' ? null : now.lives;  // (then the line beside the name says it)
  const again = rows.length > 1 && !state && now.last?.fix, tight = letters(now.name) > 9 && letters(note || now.small || '') > 24;
  // (a result that is a sentence, "Ann wins with 84 of 99 in the 20 (85%).", has the box to itself, on two lines)
  const box = `<div class="pg-now ${state}${state === 'win' && n > 14 ? ' long' : ''}${arrive ? ' arrive' : ''}"><div class="pg-in" style="--n:${n}">
      <div class="pg-head${tight ? ' tight' : ''}"><span class="pg-name">${now.name}</span>${legsHtml(now)}${killerHtml(lives)}${again ? lastHtml(now.last) : note ? `<span class="pg-small">${note}</span>` : `<span class="pg-small parts">${partsHtml(now.small)}</span>`}${
        sum === '' ? '' : `<b class="pg-sum">${sum}</b>`}</div>
      <div class="pg-big">${now.big}</div>${livesHtml(lives)}
      ${inBoxes(turn)}
    </div></div>`;
  if (rows.length === 1) return `<div class="pg-scores">${aloneHtml(now, slip)}${box}</div>`;
  // Two keep their places, so where the big figure is says whose throw it is. More: the others wait in a row, the next one first.
  if (rows.length === 2) return `<div class="pg-scores">${rows.map(r => (r === now ? box : lineHtml(r, slip))).join('')}</div>`;
  const others = [...rows.slice(at + 1), ...rows.slice(0, at)];
  const cell = r => {
    const inner = `<span class="pg-name">${r.name}</span>${legsHtml(r)}${r.last?.mark ? `<b class="pg-mark">${r.last.mark}</b>` : ''}<b class="pg-left">${r.big}</b>${livesHtml(r.lives)}${killerHtml(r.lives)}`;
    return r.last?.fix ? `<button type="button" class="pg-cell" data-act="local-fix-open" title="${t('Fix last visit')}: ${r.last.darts.join(' ')}">${PENCIL}${inner}</button>`
      : `<div class="pg-cell${r.out ? ' out' : ''}">${inner}</div>`;
  };
  return `<div class="pg-scores many"><div class="pg-others">${others.map(cell).join('')}${slip}</div>${box}</div>`;
}

// Cricket: which numbers a player still has to close is their score as much as their points are, so everybody's marks are
// shown, a row to each player (game.simplePanel), with the darts under them. In TV view two players have the numbers
// between them, as on a slate turned on its side (phonegame.css).
// table: makes that table from everybody's name. The name of who threw last is the button that puts it right.
const ROLES = { table: 'table', thead: 'rowgroup', tbody: 'rowgroup', tr: 'row', td: 'cell', 'th scope="col"': 'columnheader', 'th scope="row"': 'rowheader' };
export function phoneMarks({ rows, table, turn = '', slip = '' }) {
  const waits = rows.findIndex(r => !r.now);  // whose marks the achievement lies over
  const names = rows.map((r, i) => (r.last?.fix && rows.length > 1
    ? `<button type="button" class="pg-fix" data-act="local-fix-open" title="${t('Fix last visit')}" aria-label="${t('Fix last visit')}: ${r.last.darts.join(' ')}"><span class="pg-name">${r.name}</span><span class="pg-darts">${r.last.darts.join(' ')}</span>${PENCIL}</button>`
    : `<span class="pg-name">${r.name}</span>`) + (i === waits ? slip : ''));
  // (laid out by the style sheet, which some screen readers take to mean that it is no table: so it says what it is)
  const html = table(names).replace(/<(table|thead|tbody|tr|td|th scope="(?:col|row)")(?=[ >])/g, (tag, is) => `${tag} role="${ROLES[is]}"`);
  return `<div class="pg-scores">${rows.length === 1 ? aloneHtml(rows[0], slip) : ''}<div class="pg-marks n${rows.length}"><div class="pg-table">${html}</div><div class="pg-in">${inBoxes(turn)}</div></div></div>`;
}

// There is room for one message at a time at the foot of the board: one that waits for an answer first, then the latest.
// Gives back whether the one shown waits for an answer.
export function oneMessage(slot) {
  const all = [...slot?.children ?? []].filter(e => !e.matches('.modal') && !e.matches('.bust-why'));
  const show = all.filter(e => e.querySelector('button')).at(-1) ?? all.at(-1);
  for (const e of all) e.hidden = e !== show;
  for (const e of slot?.querySelectorAll?.(':scope > .bust-why') ?? []) e.hidden = false;
  return !!show?.querySelector('button');
}

// The button on the board where it has a close-up (TV view, and a game after one bed): between that and all of it.
export const zoomHtml = (on, finish, panned = false) => `<button type="button" class="pg-zoom${finish ? ' finish' : ''}" data-act="tvcam" aria-pressed="${on}">
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21${on ? '' : 'M10.5 7.5v6'}M7.5 10.5h6"/></svg>${on ? t('Full board') : t('Close-up')}</button>${
    panned ? `<button type="button" class="pg-zoom panned">${t('Reset')}</button>` : ''}`;
