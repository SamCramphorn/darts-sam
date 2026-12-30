// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { inningsGuide } from './englishCricket.js';
import { wedge } from '../board.js';
import { getLang, t, tp } from '../i18n.js';
import { teamRule, teamName } from '../teams.js';
import { esc } from './sports.js';

function golfTurn(o) {
  if (o.golfAttempts === 1) return '';
  const keep = o.golfBest || o.teamMode === 'ambrose' ? t('Keep your best dart even if you miss afterwards.')
    : t('Each new dart replaces the previous score. Stop early to keep a good shot.');
  return t('Throw up to {n} darts per hole.', { n: o.golfAttempts ?? 3 }) + ' ' + keep;
}

// Keep the explanation independent of the current throw so it stays put while bots play.
export function scoringGuide(id, o = {}) {
  switch (id) {
    case 'aussie-rules': return t('A goal scores 6 and a behind scores 1. Doubles and trebles multiply the points. Targets change each quarter.');
    case 'football-soccer': {
      const bull = o.gainBall === 'inner' ? t('Inner bull') : o.gainBall === 'pair' ? t('Two outer bulls in one turn or one inner bull') : t('Either bull');
      const fixed = o.goalMode === 'fixed' || (!o.goalMode && o.goalDouble);
      const goal = fixed ? 'D' + (o.goalDouble ?? 20) : ['random', 'changing'].includes(o.goalMode)
        ? t('The double shown on the scoreboard') : t('A numbered double on the thin outer ring');
      const phrase = text => getLang() === 'en' ? text[0].toLowerCase() + text.slice(1) : text;
      return t('Hit {bull} to win or steal possession. With the ball, aim for {goal}. First to {n} goals wins.', { bull: phrase(bull), goal: (fixed ? goal : phrase(goal)) + (o.bullGoal ? ' / ' + t('Inner bull') : ''), n: o.target ?? 5 });
    }
    case 'english-cricket':
      return [
        o.cricketFormat && inningsGuide(o),
        o.allRuns ? t('Every point you throw while batting counts as a run.') : t('Each point above 40 in three darts scores one run. A total of 60 earns 20 runs.'),
        t('Take turns batting and bowling. The outer bull takes one wicket and the inner bull takes two. Swap roles at {n} wickets.', { n: o.wickets ?? 10 }),
        o.cricketFormat && t('The chase ends as soon as the batting side takes the lead in the final innings.'),
      ].filter(Boolean).join(' ');
    case 'baseball':
      return (o.directRuns ? t('Hit the inning number for 1 run with a single, 2 with a double or 3 with a treble.') : t('A single, double or treble moves runners 1, 2 or 3 bases. Each runner home scores one run. The inner bull brings everyone home, including you.'))
        + ' ' + (o.halfInning === 'darts' ? t('Switch sides after three darts, even if you hit every target.') : t('Keep batting until three misses. Each miss is an out.'));
    case 'golf': {
      const scoring = o.golfFlat ? t('Double 1 stroke, treble 2, either single 3, miss 5.') : t('Double 1 stroke, treble 2, inner single 3, outer single 4, miss 5.');
      return [golfTurn(o), scoring].filter(Boolean).join(' ');
    }
    case 'snooker':
      return (o.singleRed ? t('Hit single 1 for red, then 2–7 for yellow through black.')
        : t('Aim for a highlighted red, then 16–20 for yellow through pink or {black} for black.', { black: o.blackInner ? t('Inner bull') : t('Either bull') }))
        + ' ' + t('Each red scores 1. Colours from yellow to black score 2–7. After the last red, try one colour, then clear yellow to black in order.');
    case 'bowling':
      return (o.laneMode === 'dart' ? t('Throw to choose a lane') + '. ' : '')
        + t('Aim for your lane number. Outer single {outer}, inner single {inner}, double {double}, treble 10 pins.', { outer: 3, inner: o.easyPins ? 4 : 7, double: o.easyPins ? 6 : 9 })
        + (o.capPins ? '' : ' ' + t('If you hit more pins than remain, that dart scores zero.'))
        + (o.noBonus ? '' : ' ' + t('A strike adds the next two rolls. A spare adds the next roll.'));
    case 'curling':
      return t('Each round is called an end. Everyone throws three darts per end.') + ' ' + t('Closest first — inner bull, outer bull, inner single, treble. Other darts are out.') + ' '
        + t('Score one point for each stone closer than the other side’s best. A tie for closest scores nothing. Most points after {n} rounds wins.', { n: o.ends ?? 8 });
    case 'sumo': {
      const rounds = o.boutRounds ?? 8;
      const length = rounds === -1 ? t('After one minute, finish the round. The side ahead wins.')
        : t('Each side throws three darts per round. After {n} rounds the side ahead wins.', { n: rounds });
      const tie = t('If level, throw three darts each for points only. If still tied, compare points from the earlier rounds. An exact tie counts as a drawn bout.');
      return (o.contested ? t('Only hits on {n} count.', { n: o.contested }) + ' ' : '')
        + t(o.reachEdge === false ? 'Every {step} points in three darts pushes one step. Pass {edge} to win. Landing exactly on {edge} is safe.'
          : 'Every {step} points in three darts pushes one step. Reach {edge} steps from the centre to win.', { step: o.step ?? 20, edge: o.edge ?? 10 })
        + (o.legacyTimed ? ' ' + t('After a minute, finish both visits. Play another pair if tied.')
          : rounds ? ' ' + length + ' ' + tie : '');
    }
    case 'petanque':
      return (o.deadJack ? '' : t('If the jack misses or hits the bull, aim for 20.') + ' ')
        + t('Throw two more darts after placing the jack. Everyone else throws three. Finish the round, then the highest score of at least {n} wins. Play another round if tied.', { n: o.goalPoints ?? 13 });
    default: return '';
  }
}

// Show the five outcomes in physical order, from outside the board to the bull.
function golfKey(opts) {
  const rows = [
    [t('Miss'), 5, 15],
    [t('Double'), 1, 43],
    [t('Outer single'), opts.golfFlat ? 3 : 4, 74],
    [t('Treble'), 2, 105],
    [t('Inner single'), 3, 138],
  ];
  const bands = [[144, 160, '#cf4647'], [98, 144, '#1b2530'], [82, 98, '#cf4647'], [14, 82, '#1b2530']];
  const key = rows.map(([label, n]) => `<div><span>${esc(label)}</span><b>${esc(tp(n, '{n} stroke', '{n} strokes'))}</b></div>`).join('');
  return `<div class="golf-key">
    <svg viewBox="0 0 106 212" aria-hidden="true">
      <g transform="translate(46 195)" stroke="#aab7bc" stroke-width="1.5">
        ${bands.map(([a, b, fill]) => `<path d="${wedge(a, b, -15, 15)}" fill="${fill}"/>`).join('')}
        <circle r="14" fill="#167957"/><circle r="6" fill="#cf4647"/>
      </g>
      ${rows.map(([, , y]) => `<path d="M46 ${y} H105" stroke="currentColor" stroke-width="1.5"/><circle cx="46" cy="${y}" r="4" fill="#ffd25d" stroke="#13232c"/>`).join('')}
    </svg>
    <div>${key}</div></div>`;
}

// These settings are already explained by the active scoring guide above.
const explained = new Set(['golfBest', 'golfFlat', 'golfAttempts', 'allRuns', 'easyPins', 'singleRed',
  'gainBall', 'goalDouble', 'contested']);

export function sportRules(game, opts, players, reference) {
  // Older saved matches predate the new rotation and edge defaults.
  if (players && game.id === 'sumo') opts = { ...opts, reachEdge: opts.reachEdge ?? false,
    boutRounds: opts.boutRounds ?? (opts.quickBout ? -1 : 0), legacyTimed: opts.boutRounds == null && opts.quickBout };
  if (players && game.id === 'aussie-rules' && !opts.teamMode) opts = { ...opts, teamMode: 'everyone' };
  const items = [];
  if (opts.teams) {
    const names = players ? [0, 1].map(side => {
      const members = players.filter((_, i) => opts.teams[i] === side);
      return `<p><b>${esc(teamName(side, opts))}</b> · ${esc(members.join(' & '))}</p>`;
    }).join('') : '';
    items.push(`<li><b>${t('Teams · 2 v 2')}</b><p>${esc(teamRule(game.id, opts.teamMode, opts.balancedAmbrose))}</p>${names}</li>`);
  }
  for (const o of game.options) {
    if (players && ['cricketFormat', 'cricketOvers'].includes(o.key) && !opts.cricketFormat) continue;
    const value = opts[o.key] ?? (players && o.key === 'playLimit' ? 0 : o.default);
    if (o.key === 'playLimit') {
      if (value) items.push(`<li><b>${esc(t(o.label))}: ${esc(value)}</b><p>${esc(o.help(value, opts))}</p></li>`);
      continue;
    }
    if ((o.visible && !o.visible(opts)) || (o.house && value === o.default && o.key !== 'goalDouble')) continue;
    const label = o.zero && !value ? o.zero : o.choices?.find(([v]) => v === value)?.[1];
    const help = o.house && !explained.has(o.key) && o.help?.(value, opts);
    items.push(`<li><b>${esc(t(o.label))}${o.label.endsWith('?') ? '' : ':'} ${esc(t(label ?? String(value)))}</b>${help ? `<p>${esc(help)}</p>` : ''}</li>`);
  }
  const guide = game.id === 'golf' ? golfTurn(opts) : scoringGuide(game.id, opts);
  return `<p><strong>${esc(t(game.blurb))}</strong></p>
    ${guide ? `<p>${esc(guide)}</p>` : ''}
    ${game.id === 'golf' ? golfKey(opts) : ''}
    ${items.length ? `<section class="game-rules-options"><h2>${t('Rules used in this match')}</h2><ul>${items.join('')}</ul></section>` : ''}
    <details class="rules-box"><summary>${t('Other ways to play')}</summary>
      <div class="game-rules-text">${reference}</div></details>`;
}
