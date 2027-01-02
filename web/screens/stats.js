// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Stats screen: one player's stats, a tab at a time, any figure opened up to
// what it was counted from, and one game's scoresheet.

import { winners } from '../teams.js';
import { GAMES, LISTED_GAMES } from '../games/index.js';
import { guestWall } from './guest.js';
import { clock, gameById, timeSpent } from '../engine.js';
import { buildBoard, label } from '../board.js';
import { ENOUGH, X01_TILES, boardsSideBySide, dartTable, doubleClockBreakdown, doubleForm, doubleIntentBreakdown, filterAimSamples, fitDispersion, headToHead, isFinished, matchSummary, optimalAim, rivalKey, setsSideBySide, statsCsv, targetAccuracyBreakdown, visitsOf, visitsWith, x01Brackets, x01Legs, x01PhaseSplit, x01Stats, x01Tile, x01Trend, x01Daily } from '../stats.js';
import { boardName } from '../boards.js';
import { renderLanding } from './landing.js';
import { achTab, achievementView, achievementsPane } from './achievements.js';
import { hubResetCache } from './hub.js';
import {
  $app, Machine, account, boards, connected, dartsName, data, esc, grams, loadStats, mark, nameOf, pageFoot, pageHead, machine,
  players, refreshStatus, screen, setScreen, setsOf, settings, setup, shelf, statsPath, store
} from '../app.js';
import { getLang, localeFor, t, tp } from '../i18n.js';

// How the stats board shows where darts landed: each dart as a dot, a heat map, or both.
const HEAT_MODES = [['dots', 'Darts'], ['both', 'Both'], ['heat', 'Heat map']];
const heatMode = () => HEAT_MODES.some(([id]) => id === settings.heatMode) ? settings.heatMode : 'dots';

// ---------- stats ----------
// One player at a time, one tab at a time. Each game type has its own page of
// stats, next to one for all games together. Any figure with a › can be tapped
// to see what it was counted from (see "opening up the stats" below).
// A big screen has room for the stats and the board side by side (see .panes in style.css).
const BIG = typeof matchMedia === 'function' ? matchMedia('(min-width: 1100px) and (min-height: 750px)') : { matches: false };
const STAT_TABS = [['stats', 'Stats'], ['games', 'Games'], ['board', 'Board'], ['aim', 'Aim'], ['achievements', 'Achievements']];
const AIM_RANGES = [['all', 'All time', 'All time'], ['30d', '30 days', 'Last 30 days'], ['90d', '3 months', 'Last 3 months'], ['1000', '1,000 darts', 'Last 1,000 darts']];
export const statsView = {
  player: null,
  game: null,  // a game id, or null for all games together
  darts: null,  // one of the player's sets of darts, or null for all of them
  aimRange: 'all',
  board: null,  // one of the boards, or null for all of them
  x01Start: null,  // X01 start-score filter (e.g. 301, 501, 701), or null for all
  tab: 'stats',
  trendBy: 'legs',
  drill: [],
};
export let statsData = null;
let statsFailed = false;
let matchDelArmed = null;
let matchDelBusy = false;
// (The list of players, to add to, rename and remove from, and their darts, is a tab of the settings: see playersPanel().)
// Each game's own figures, in the order shown: [label, field in the server's reply, unit].
// (X01's are worked out here instead, from the history the server sends: see stats.js.)
const coNote = d => d.co_darts ? t(' ({hit} of {total} darts)', { hit: d.co_hit, total: d.co_darts }).trim() : '';
const GAME_TILES = {
  cricket: [['Marks per round', 'mpr'], ['Best round (marks)', 'best_round'], ['Rounds of 5+ marks', 'big_rounds'],
    ['Marks scored', 'marks']],
  clock: [['Hit rate', 'hit_rate', '%'], ['Average darts to finish', 'avg_finish'], ['Fewest darts to finish', 'best_finish'],
    ['Best run of hits', 'best_run']],
  countup: [['3-dart average', 'average'], ['Highest visit', 'highest'], ['Visits of 100+', 't100'],
    ['Average game total', 'avg_total'], ['Best game total', 'best_total']],
  bobs27: [['Average score', 'avg_score'], ['Best score', 'best_score'], ['Doubles hit', 'double_rate', '%'],
    ['Games above zero', 'above_zero']],
  shanghai: [['Average total', 'avg_total'], ['Best total', 'best_total'], ['Shanghais', 'shanghais'],
    ['Hit rate on the number', 'hit_rate', '%']],
  bermuda: [['Average total', 'avg_total'], ['Best total', 'best_total'], ['Rounds halved per game', 'avg_halved'],
    ['Hit rate', 'hit_rate', '%']],
  segment: [['Hit rate', 'hit_rate', '%'], ['Hits', 'hits'], ['Points', 'points'], ['Best run of hits', 'best_run'],
    ['Points per dart', 'points_per_dart'], ['Best session', 'best_points']],
  d99: [['Hit rate', 'hit_rate', '%'], ['Hits', 'hits'], ['Points', 'points'], ['Best run of hits', 'best_run'],
    ['Singles', 'single_rate', '%'], ['Doubles', 'double_rate', '%'], ['Trebles', 'treble_rate', '%'],
    ['Best game (hit rate)', 'best_rate', '%'], ['Best score', 'best_points'], ['Darts thrown', 'darts']],
  bullseye: [['Hit rate', 'hit_rate', '%'], ['Hits', 'hits'], ['Points', 'points'], ['Best run of hits', 'best_run'],
    ['Inner bulls', 'bulls'], ['Outer bulls', 'outer'], ['Points per dart', 'points_per_dart'], ['Best session', 'best_points']],
  gotcha: [['Games won', 'won'], ['3-dart average', 'average']],
  rcheckout: [['Checkout rate', 'rate', '%', coNote], ['Checkouts hit', 'made'], ['Average darts per checkout', 'avg_darts']],
  c121: [['Checkout rate', 'rate', '%', coNote], ['Checkouts hit', 'made'], ['Highest checkout', 'highest'],
    ['Average darts per checkout', 'avg_darts']],
  'aussie-rules': [['Average score', 'avg_total'], ['Best score', 'best_total'],
    ['Goals', 'goals'], ['Behinds', 'behinds'], ['Hit rate', 'hit_rate', '%']],
};
export function exportStatsCsv() {
  if (!statsData) return;
  const matches = deep(statsData).matches;
  if (!matches.length) return;
  const csv = statsCsv(matches);
  const slug = s => String(s || 'all').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'stats';
  const name = `darts-sam-${slug(statsData.player?.name)}-${slug(statsView.game ?? 'all')}.csv`;
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function renderPlayers(id = statsView.player) {
  if (account.locked) return renderLanding();
  if (account.guest) return guestWall('players');
  setScreen('players');
  const prevPlayer = statsView.player;
  const last = store.get('lastPlayer', null);
  const fallback = [last, ...(setup.order ?? [])].find(pid => players.some(p => p.id === pid)) ?? players[0]?.id ?? null;
  if (id != null && players.some(p => p.id === id)) {
    statsView.player = id;
    store.set('lastPlayer', id);
  } else {
    statsView.player = fallback;
  }
  if (statsView.player !== prevPlayer) statsView.x01Start = null;
  achTab.all = null;  // (asked for again if the Achievements tab needs it)
  // The stats the side-by-side tables need besides these (see alsoStats): asked for again, but
  // starting from the stats that were showing.
  also.clear();
  if (statsData) also.set(statsPath(statsData.player.id, statsData.game, statsData.set, statsData.board), statsData);
  if (!setsOf(statsView.player, true).some(d => d.id === statsView.darts)) statsView.darts = null;
  if (!boards.some(b => b.id === statsView.board)) statsView.board = null;
  if (statsData?.player.id !== statsView.player || statsData.game !== statsView.game || (statsData.set ?? null) !== statsView.darts
    || (statsData.board ?? null) !== statsView.board) statsData = null;
  statsFailed = false;
  drawPlayers();
  if (statsView.player == null) return;
  const wanted = statsView.player, game = statsView.game, set = statsView.darts, board = statsView.board;
  let data = null;
  // A player made offline has no stats on the server yet. With no link to the server, don't wait long for it.
  if (wanted > 0) try {
    data = await loadStats(statsPath(wanted, game, set, board), connected ? 10000 : 2500);
  } catch { /* shown as unavailable */ }
  if (screen !== 'players' || statsView.player !== wanted || statsView.game !== game || statsView.darts !== set || statsView.board !== board) return;
  statsData = data;
  statsFailed = !data;
  drawPlayers();
  if (data) mark();  // a scoresheet's address can be told now (and never before the caller's own mark)
}
export const pct = (n, of) => of ? (n / of * 100).toFixed(1) + '%' : '–';
// A tile with somewhere to go (`to`, a level of `drill`) can be tapped.
export const opens = to => to ? ` data-drill="${esc(JSON.stringify(to))}"` : '';
// ...and by the keyboard. A line of a table or a list is tapped anywhere, but the button (for the keyboard and a
// screen reader) is what its first cell says: a line that was one itself would no longer be a line of a table.
export const KEYS = ' role="button" tabindex="0"';
export const opener = (attrs, html) => attrs ? `<span${KEYS}${attrs}>${html}</span>` : html;
const tile = (label, value, to) =>
  `<div class="tile ${to ? 'tap' : ''}"${opens(to)}${to ? KEYS : ''}><b>${value ?? '–'}</b><span>${label}</span></div>`;
const gameTiles = (id, d, to) => (GAME_TILES[id] ?? []).map(([name, key, unit = '', note]) => {
  const extra = note?.(d);
  return tile(t(name) + (extra ? ` <span class="nb">${extra}</span>` : ''), d[key] == null ? null : d[key] + unit, to);
}).join('');
// The X01 tiles: all of them under their headings, or just the ones named.
const X01_HEADLINES = ['average', 'first9', 'checkout', 'bestCheckout', 't180', 't140', 'won', 'bestLeg'];
const TREND_SCALES = [['legs', 'Legs'], ['days', 'Days'], ['weeks', 'Weeks'], ['months', 'Months'], ['years', 'Years']];
// Visual X01 dashboard cards: 3-dart average trend line + score bracket bars.
function x01ChartsHtml(x) {
  if (!x) return '';
  const by = statsView.trendBy || 'legs';
  const trend = x01Trend(x, { by, limit: by === 'legs' ? 20 : 24 }) ?? (by !== 'legs' ? x01Trend(x, 20) : null);
  const brackets = x01Brackets(x);
  let trendCard = '';
  if (trend) {
    const W = 320, H = 104, padX = 10, padY = 12;
    const ptsList = trend.points;
    const lo = Math.max(0, Math.floor((trend.min - 5) / 5) * 5);
    const hi = Math.max(lo + 10, Math.ceil((trend.max + 5) / 5) * 5);
    const px = i => ptsList.length === 1 ? W / 2 : padX + (i / (ptsList.length - 1)) * (W - padX * 2);
    const py = v => H - padY - ((v - lo) / (hi - lo)) * (H - padY * 2);
    const pts = ptsList.map((p, i) => [px(i), py(p.avg), p]);
    const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const area = `${pts[0][0].toFixed(1)},${H - padY} ${line} ${pts.at(-1)[0].toFixed(1)},${H - padY}`;
    const refY = py(trend.overall).toFixed(1);
    const sign = trend.delta >= 0.05 ? '+' : '';
    const dCls = trend.delta >= 0.5 ? 'up' : trend.delta <= -0.5 ? 'down' : '';
    const scope = trend.by === 'legs' ? t('last {n} legs', { n: ptsList.length })
      : ptsList.length === 1 ? ptsList[0].label : t(`last {n} ${trend.by}`, { n: ptsList.length });
    trendCard = `<div class="chart-card">
      <div class="chart-head"><span>${t('3-dart average · {scope}', { scope })}</span>
        <b class="chart-delta ${dCls}" title="${esc(t('The later half of these figures against the earlier half'))}"><small>${t('Trend')}</small> ${ptsList.length >= 2 ? `${sign}${trend.delta.toFixed(1)}` : '–'}</b></div>
      <div class="trend-scales" role="group" aria-label="${esc(t('3-dart average grouping'))}">${TREND_SCALES.map(([id, name]) =>
        `<button type="button" class="${trend.by === id ? 'on' : ''}" aria-pressed="${trend.by === id}" data-trend="${id}">${t(name)}</button>`).join('')}</div>
      <div class="trend-wrap">
        <svg class="trend-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(t('3-dart average trend'))}">
          <line class="trend-ref" x1="${padX}" y1="${refY}" x2="${W - padX}" y2="${refY}"/>
          <line class="trend-guide" y1="${padY}" y2="${H - padY}" style="display:none"/>
          ${pts.length >= 2 ? `<polygon class="trend-area" points="${area}"/><polyline class="trend-line" points="${line}"/>` : ''}
          ${pts.map(([cx, cy, p]) => {
            const meta = trend.by === 'legs' ? t('{n} darts', { n: p.darts }) : `${tp(p.count, '{n} leg', '{n} legs')}, ${t('{n} darts', { n: p.darts })}`;
            return `<circle class="trend-dot ${p.won ? 'won' : ''}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.2" data-tip="${esc(p.title)}" data-label="${esc(p.label)}" data-val="${p.avg.toFixed(1)}" data-meta="${esc(meta)}"><title>${esc(p.title)}</title></circle>`;
          }).join('')}
        </svg>
        <div class="chart-tip" hidden></div>
      </div>
      ${trend.by !== 'legs' && ptsList.length >= 2 ? `<div class="trend-range"><span>${esc(ptsList[0].label)}</span><span>${esc(ptsList.at(-1).label)}</span></div>` : ''}
      <div class="chart-foot"><span>${t('Low {v}', { v: trend.min.toFixed(1) })}</span><span>${t('Avg {v}', { v: trend.overall.toFixed(1) })}</span><span>${t('High {v}', { v: trend.max.toFixed(1) })}</span></div>
    </div>`;
  }
  const visitCount = x.visits.filter(v => !v.bust).length;
  const barsCard = brackets.length ? `<div class="chart-card">
    <div class="chart-head"><span>${t('Visit scoring breakdown')}</span><span class="muted small">${tp(visitCount, '{n} visit', '{n} visits')}</span></div>
    <div class="bars">${brackets.map(b => {
      const to = b.key && b.count ? { v: 'tile', key: b.key } : null;
      return `<div class="barrow ${to ? 'tap' : ''}"${opens(to)}${to ? KEYS : ''}>
        <span class="barlbl">${b.label}</span>
        <span class="bartrack"><i class="barfill ${b.tone}" style="width:${b.count ? Math.max(4, b.width).toFixed(1) : 0}%"></i></span>
        <span class="barval"><b>${b.count}</b> <small>${b.pct.toFixed(0)}%</small></span>
      </div>`;
    }).join('')}</div>
  </div>` : '';
  const dayCard = dayChart(x);
  const charts = trendCard || barsCard || dayCard ? `<div class="charts">${trendCard}${dayCard}${barsCard}</div>` : '';
  return charts + doublesHtml(x);
}

function doublesHtml(x) {
  if (!x.coDarts) return '';
  const { favourites, practise } = doubleForm(x);
  const group = (title, rows, tone) => `<div class="chart-card">
    <b>${title}</b>
    ${rows.map(d => `<button class="barrow tap double-rate" ${opens({ v: 'double', aim: d.aim })}>
      <b>${d.aim === 25 ? t('Bull') : label({ seg: d.aim, mult: 2 })}</b>
      <span class="bartrack"><i class="barfill ${tone}" style="width:${pct(d.hit, d.darts)}"></i></span>
      <span class="barval"><small>${d.hit}/${d.darts}</small> <b>${pct(d.hit, d.darts)}</b></span>
    </button>`).join('')}
  </div>`;
  return `<div class="row"><h2>${t('Finishing doubles')}</h2>
    <button class="link" ${opens({ v: 'tile', key: 'checkout', by: 'rate', desc: true })}>${t('All doubles')} ›</button></div>
    <p class="small muted">${t('We compare doubles with at least 6 attempts against your average for those doubles. Tap a double to see your visits.')}</p>
    <div class="charts">${favourites.length
      ? group(t('Favourite doubles'), favourites, '') + group(t('Doubles to practise'), practise, 'gold')
      : group(t('Hits / attempts'), x.doubles.slice(0, 3), '')}</div>`;
}

// The three-dart average day by day (the last 60 days played), with the
// overall average as a dashed line: is it going up over the weeks?
function dayChart(x) {
  const days = x01Daily(x).filter(d => d.avg != null).slice(-60);
  if (days.length < 2) return '';
  const W = 320, H = 104, L = 28, R = 6, T = 8, B = 8;
  const avgs = days.map(d => d.avg), all = x.average ?? 0;
  let lo = Math.floor(Math.min(...avgs, all) / 10) * 10, hi = Math.ceil(Math.max(...avgs, all) / 10) * 10;
  if (hi === lo) hi = lo + 10;
  const px = i => L + i * (W - L - R) / (days.length - 1), py = v => T + (hi - v) * (H - T - B) / (hi - lo);
  const line = days.map((d, i) => `${px(i).toFixed(1)},${py(d.avg).toFixed(1)}`).join(' ');
  const loc = localeFor();
  const short = day => new Date(day + 'T12:00:00').toLocaleDateString(loc, { day: 'numeric', month: 'short' });
  return `<div class="chart-card">
    <div class="chart-head"><span>${t('3-dart average · by day')}</span><span class="muted small">${t('{n} days', { n: days.length })}</span></div>
    <div class="trend-wrap">
      <svg class="trend-svg daytrend" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Three-dart average by day, from {a} to {b}', { a: days[0].avg.toFixed(1), b: days.at(-1).avg.toFixed(1) }))}">
        ${[lo, hi].map(v => `<text x="${L - 4}" y="${py(v) + 3}" text-anchor="end">${v}</text>`).join('')}
        <line class="trend-ref" x1="${L}" y1="${py(all).toFixed(1)}" x2="${W - R}" y2="${py(all).toFixed(1)}"/>
        <line class="trend-guide" y1="${T}" y2="${H - B}" style="display:none"/>
        <polyline class="trend-line" points="${line}"/>
        ${days.map((d, i) => {
          const lbl = short(d.day);
          const tip = `${lbl}: ${d.avg.toFixed(1)} (${t('{n} darts', { n: d.darts })})`;
          return `<circle class="trend-dot" cx="${px(i).toFixed(1)}" cy="${py(d.avg).toFixed(1)}" r="3.2" data-tip="${esc(tip)}" data-label="${esc(lbl)}" data-val="${d.avg.toFixed(1)}" data-meta="${esc(t('{n} darts', { n: d.darts }))}"><title>${esc(tip)}</title></circle>`;
        }).join('')}
      </svg>
      <div class="chart-tip" hidden></div>
    </div>
    <div class="chart-foot"><span>${short(days[0].day)}</span><span>${t('Avg {v}', { v: all.toFixed(1) })}</span><span>${short(days.at(-1).day)}</span></div>
  </div>`;
}

function x01StartFilterHtml(starts, active) {
  if (starts.length <= 1) return '';
  const opts = [[null, t('All')], ...starts.map(n => [n, String(n)])];
  return `<div class="trend-scales x01-start-filter" role="group" aria-label="${esc(t('X01 start score'))}">${opts.map(([val, lbl]) =>
    `<button type="button" class="${active === val ? 'on' : ''}" aria-pressed="${active === val}" data-x01start="${val == null ? '' : esc(val)}">${esc(lbl)}</button>`).join('')}</div>`;
}

function h2hHtml(matches) {
  const rows = headToHead(matches);
  if (!rows.length) return '';
  return `<h2>${t('Head-to-head')}</h2><div class="h2h">${rows.slice(0, 6).map(r => {
    const avg = r.myAvg != null ? `<span>${t('Avg {a} vs {b}', { a: `<b>${r.myAvg.toFixed(1)}</b>`, b: r.oppAvg != null ? r.oppAvg.toFixed(1) : '–' })}</span>` : '';
    const co = r.bestCheckout ? `<span>${t('Best out {v}', { v: `<b>${r.bestCheckout}</b>` })}</span>` : '';
    const rec = r.draws > 0
      ? `<small class="muted">${t('W–D–L')}</small> <b class="w">${r.won}</b>–<b class="d">${r.draws}</b>–<b class="l">${r.lost}</b>`
      : `<small class="muted">${t('Won–lost')}</small> <b class="w">${r.won}</b>–<b class="l">${r.lost}</b>`;
    return `<button type="button" class="h2h-row tap" style="display:block;width:100%;text-align:left;font-weight:400;text-transform:none;letter-spacing:normal" ${opens({ v: 'rival', key: r.key, opponent: r.opponent })}>
      <div class="h2h-top"><b>${t('vs {name}', { name: esc(r.opponent) })}</b><span class="h2h-rec">${rec}</span></div>
      <div class="h2h-bar"><i style="width:${r.winPct.toFixed(1)}%"></i></div>
      <div class="h2h-meta"><span>${tp(r.played, '{n} match', '{n} matches')} · ${t('{pct}% won', { pct: r.winPct.toFixed(0) })}</span>${avg}${co}</div>
    </button>`;
  }).join('')}</div>`;
}

function x01Tiles(s, only) {
  const draw = tileDef => {
    const rows = tileDef.rows(s);
    const note = tileDef.note?.(s).trim();  // "(20 of 41 darts)": kept in one piece, so a narrow line breaks before it
    return tile(t(tileDef.label) + (note ? ` <span class="nb">${note}</span>` : ''), tileDef.value ? tileDef.value(s, rows) : rows.length,
      rows.length ? { v: 'tile', key: tileDef.key, ...tileDef.sort } : null);
  };
  if (only) return only.map(key => draw(x01Tile(key))).join('');
  return X01_TILES.map(g => `<h2>${t('X01 ' + g.group)}</h2><div class="tiles">${g.tiles.map(draw).join('')}</div>`).join('');
}

// ---------- opening up the stats ----------
// Tapping a figure shows what it was counted from, and tapping a line of that
// goes further: 140+ -> every visit of 140 or more and when it was thrown ->
// the scoresheet of the leg it was thrown in. `statsView.drill` is how far
// down the screen is: one entry per level, the last one being what is shown.
//   {v: 'tile', key}       an X01 tile's visits, legs or doubles
//   {v: 'double', aim}     the visits with a dart at one double
//   {v: 'numbers'}         how often each number was hit
//   {v: 'number', seg}     the visits with a dart in one number
//   {v: 'matches', name}   the finished games of one game type
//   {v: 'match', id, at}   one game's scoresheet (at: the visit to point out)
// A list's entry also holds how it is sorted: {by: a column, desc}.
const DEEP = new WeakMap();  // what is worked out from a reply of the server's, kept while that reply is
function x01StartsOf(matches) {
  const set = new Set();
  for (const m of matches ?? []) {
    if (m.game === 'x01' && x01Legs(m).some(l => l.mine.length)) set.add(m.opts?.start ?? 501);
  }
  return [...set].sort((a, b) => a - b);
}
export function deep(st) {
  if (!DEEP.has(st)) {
    const matches = st.matches ?? [];  // stats saved by an older version have no history
    DEEP.set(st, {
      matches,
      x01: x01Stats(matches),
      x01Starts: x01StartsOf(matches),
      mine: matches.flatMap(m => visitsOf(m).filter(v => v.p === m.me)),
    });
  }
  return DEEP.get(st);
}
function x01ForView(st) {
  const d = deep(st);
  const starts = d.x01Starts;
  const active = statsView.x01Start != null && starts.includes(statsView.x01Start) ? statsView.x01Start : null;
  return { starts, active, x: active == null ? d.x01 : x01Stats(d.matches, active) };
}
// When something happened: "19 Nov 26, 00:44". Where there is no room for it on one line (a list on a
// phone) it breaks after the day, never in the middle of it.
const when = ts => {
  const d = new Date(ts), nb = x => `<span class="nb">${x}</span>`, loc = localeFor();
  return `${nb(d.toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }))}, ${
    nb(d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }))}`;
};
const num = n => n == null ? '–' : n.toFixed(1);
const dartsText = v => v.darts ? v.darts.map(d => d.mult ? label(d) : t('Miss')).join(' ') : `<span class="muted">${t('typed')}</span>`;
const others = m => m.players.filter((_, i) => i !== m.me).map(esc).join(', ');
const against = m => m.players.length > 1 ? `v ${others(m)}` : t('solo');
const scoredText = (v, n) => v.bust ? `<span class="warn">${t('Bust')}</span>` : `<b>${n}</b>`;
const toMatch = v => ({ v: 'match', id: v.m.id, at: v.i });
const myDarts = m => visitsOf(m).reduce((n, v) => n + (v.p === m.me ? v.n : 0), 0);
// What each kind of list shows: [column, heading, cell, value to sort by (if it can be), class].
// Columns marked 'wide' are left out on a narrow screen.
const LISTS = {
  visits: { open: toMatch, cols: [
    ['when', 'When', v => when(v.ts), v => v.ts],
    ['score', 'Scored', v => scoredText(v, v.score), v => v.score],
    ['darts', 'Darts', dartsText],
    ['left', 'Left', v => esc(`${v.before} → ${v.after}`), v => v.before],
    ['leg', 'Leg', v => `${esc(v.m.opts.start ?? 501)} ${against(v.m)}`, null, 'wide'],
  ] },
  legs: { open: l => ({ v: 'match', id: l.m.id, leg: l.n }), cols: [
    ['when', 'When', l => when(l.when), l => l.when],
    ['game', 'Game', l => `${esc(l.start)} ${t(l.dbl ? 'double' : 'straight')} out${l.of > 1 ? ` · ${t('leg {n} of {of}', { n: l.n, of: l.of })}` : ''}`, null, 'wide'],
    ['vs', 'Against', l => l.solo ? t('Solo') : others(l.m)],
    ['result', 'Result', l => !l.finished ? `<span class="muted">${t('Not finished')}</span>` : l.won ? `<b>${t('Won')}</b>` : t('Lost')],
    ['darts', 'Darts', l => l.darts, l => l.darts],
    ['avg', 'Average', l => num(l.avg), l => l.avg ?? -1],
    ['first9', 'First 9', l => num(l.first9), l => l.first9 ?? -1, 'wide'],
    ['checkout', 'Checkout', l => l.checkout ?? '–', l => l.checkout ?? -1],
  ] },
  doubles: { sort: 'darts', open: d => ({ v: 'double', aim: d.aim }), cols: [
    ['aim', 'Double', d => label({ seg: d.aim, mult: 2 }), d => d.aim],
    ['hit', 'Hit', d => d.hit, d => d.hit],
    ['darts', 'Darts at it', d => d.darts, d => d.darts],
    ['rate', 'Rate', d => pct(d.hit, d.darts), d => d.hit / d.darts],
  ] },
  numbers: { sort: 'n', open: r => ({ v: 'number', seg: r.seg }), cols: [
    ['seg', 'Number', r => r.seg === 25 ? t('Bull and 25') : r.seg || t('Miss'), r => r.seg],
    ['s', 'Singles', r => r.seg ? r.by[1] : '–', r => r.by[1]],
    ['d', 'Doubles', r => r.seg ? r.by[2] : '–', r => r.by[2]],
    ['t', 'Trebles', r => r.seg && r.seg !== 25 ? r.by[3] : '–', r => r.by[3]],
    ['n', 'All darts', r => r.n, r => r.n],
    ['share', 'Share', r => (r.share * 100).toFixed(1) + '%', r => r.n],
  ] },
  throws: { open: toMatch, cols: [
    ['when', 'When', v => when(v.ts), v => v.ts],
    ['darts', 'Darts', dartsText],
    ['total', 'Scored', v => scoredText(v, v.total), v => v.total],
    ['game', 'Game', v => `${esc(t(v.m.name))} ${against(v.m)}`],
  ] },
  matches: { open: m => ({ v: 'match', id: m.id }), cols: [
    ['when', 'When', m => when(m.finished ?? m.started), m => m.finished ?? m.started],
    ['players', 'Players', m => m.players.map(esc).join(', ')],
    ['winner', 'Winner', m => m.players.length > 1
      ? (m.winner != null ? `<b>${esc(winners(m))}</b>` : (isFinished(m) && !gameById(m.game)?.coop ? t('Draw') : '–'))
      : '–'],
    ['darts', 'Your darts', myDarts, myDarts],
    ['time', 'Time', m => m.duration != null ? clock(m.duration) : '–', m => m.duration ?? -1],
  ] },
  rival: { open: m => ({ v: 'match', id: m.id }), cols: [
    ['when', 'When', m => when(m.finished ?? m.started), m => m.finished ?? m.started],
    ['game', 'Game', m => matchTitle(m)],
    ['winner', 'Winner', m => m.winner != null ? `<b>${esc(winners(m))}</b>` : (isFinished(m) && !gameById(m.game)?.coop ? t('Draw') : '–')],
    ['darts', 'Your darts', myDarts, myDarts],
    ['time', 'Time', m => m.duration != null ? clock(m.duration) : '–', m => m.duration ?? -1],
  ] },
};
const MOST = 500;  // lines shown of a list
function listHtml(kind, rows, top) {
  const { cols, open, sort = 'when' } = LISTS[kind];
  const by = cols.find(c => c[0] === top.by && c[3]) ? top.by : sort, desc = top.desc ?? true;
  const order = id => { const f = cols.find(c => c[0] === id)[3]; return (a, b) => f(b) - f(a); };
  Object.assign(top, { by, desc });  // so that tapping a heading knows what it is changing
  rows = [...rows].sort(order(sort));  // lines that tie stay newest (or biggest) first
  if (by !== sort || !desc) rows.sort((a, b) => order(by)(a, b) * (desc ? 1 : -1));
  return `<table class="plain"><thead><tr>${cols.map(([id, name, , sorts, cls = '']) =>
    `<th class="sorts ${cls} ${id === by ? 'sorted' : ''}"${sorts ? ` data-sort="${id}"` : ''}${id === by ? ` aria-sort="${desc ? 'descending' : 'ascending'}"` : ''}>${
      opener(sorts ? ` data-sort="${id}"` : '', `${t(name)}${id === by ? `<span aria-hidden="true">${desc ? ' ↓' : ' ↑'}</span>` : ''}`)}</th>`).join('')}</tr></thead>
    ${rows.slice(0, MOST).map(r => `<tr${opens(open(r))}>${cols.map(([, , cell, , cls = ''], i) =>
      `<td class="${cls}">${i ? cell(r) : opener(opens(open(r)), cell(r))}</td>`).join('')}</tr>`).join('')}</table>
    ${rows.length > MOST ? `<p class="muted small">${t('The first {most} of {total} are shown.', { most: MOST, total: rows.length })}</p>` : ''}`;
}
// One game, visit by visit: a line per round, everyone side by side. An X01
// match is shown leg by leg, with what each visit left. top: its level of
// `drill`, which may name a visit (at) or a leg to point out.
function deleteMatchHtml(id) {
  if (!id || store.get('match', null)?.id === id) return '';
  if (matchDelArmed === id) {
    return `<div class="row match-del"><span class="muted small">${t('Delete this game and its stats?')}</span>
      <button class="danger" data-act="match-del-go" data-id="${esc(id)}" ${matchDelBusy ? 'disabled' : ''}>${t('Delete')}</button>
      <button class="ghost" data-act="match-del-cancel" ${matchDelBusy ? 'disabled' : ''}>${t('Cancel')}</button></div>`;
  }
  return `<div class="row match-del"><button class="ghost" data-act="match-del-arm" data-id="${esc(id)}">${t('Delete game')}</button></div>`;
}
function savedGamesHtml(matches) {
  if (!matches.length) return '';
  const activeId = store.get('match', null)?.id;
  const rows = [...matches].sort((a, b) => (b.finished ?? b.started ?? 0) - (a.finished ?? a.started ?? 0)).slice(0, 50);
  return `<h2 class="saved-games-head">${t('Saved games')}</h2>
    <table class="plain saved-games"><thead><tr><th>${t('When')}</th><th>${t('Game')}</th><th>${t('Your darts')}</th><th></th></tr></thead>
    ${rows.map(m => {
      const canDel = m.id && m.id !== activeId;
      const act = !canDel ? '' : matchDelArmed === m.id
        ? `<button class="danger" data-act="match-del-go" data-id="${esc(m.id)}" ${matchDelBusy ? 'disabled' : ''}>${t('Delete')}</button> <button class="ghost" data-act="match-del-cancel" ${matchDelBusy ? 'disabled' : ''}>${t('Cancel')}</button>`
        : `<button class="ghost" data-act="match-del-arm" data-id="${esc(m.id)}">${t('Delete')}</button>`;
      return `<tr${opens({ v: 'match', id: m.id })}>
        <td>${opener(opens({ v: 'match', id: m.id }), when(m.finished ?? m.started))}</td>
        <td>${matchTitle(m)}${!isFinished(m) ? ` <span class="muted small">· ${t('not finished')}</span>` : ''}</td>
        <td>${myDarts(m)}</td>
        <td class="num match-del-cell">${act}</td>
      </tr>`;
    }).join('')}</table>`;
}
export async function deleteMatchAct(act, id) {
  const redraw = () => {
    if (screen === 'sheet' && sheet) drawSheet();
    else if (screen === 'players') drawPlayers();
  };
  if (act === 'match-del-arm') { matchDelArmed = id || null; return redraw(); }
  if (act === 'match-del-cancel') { matchDelArmed = null; return redraw(); }
  if (act !== 'match-del-go' || !id || matchDelBusy) return;
  matchDelBusy = true;
  redraw();
  try {
    data.quitMatch({ id, seq: 0 });
    await data.sync(true).catch(() => {});
    statsData = null;
    also.clear();
    hubResetCache();
  } finally {
    matchDelArmed = null;
    matchDelBusy = false;
  }
  if (screen === 'sheet') {
    sheet = null;
    await renderPlayers();
    mark();
    return;
  }
  if (screen === 'players') {
    if (statsView.drill.at(-1)?.v === 'match' && statsView.drill.at(-1)?.id === id) statsView.drill.pop();
    await renderPlayers();
  }
}
function matchHtml(m, top) {
  const legs = m.game === 'x01' ? x01Legs(m) : null, game = gameById(m.game), wide = legs ? 2 : 1;
  const facts = [when(m.started), ...(legs ? [t(m.opts.out === 'straight' ? 'straight out' : 'double out')] : []),
    !isFinished(m) ? t('not finished')
      : m.winner != null && m.players.length > 1 ? t('{name} won', { name: esc(winners(m)) })
      : m.winner == null && m.players.length > 1 && !game?.coop ? t('Draw')
      : t('finished'),
    ...(m.duration != null ? [clock(m.duration)] : []),
    ...(boards.length > 1 && boards.some(b => b.id === m.board) ? [t('on {board}', { board: esc(boardName(boards.find(b => b.id === m.board), boards)) })] : [])];
  const cell = v => {
    if (!v) return `<td colspan="${wide}"></td>`;
    const cls = v.i === top.at ? 'at' : '';
    if (legs) return `<td class="${cls}">${scoredText(v, v.score)} <span class="muted small">${dartsText(v)}</span></td>
      <td class="${cls} ${v.checkout ? 'out' : ''}">${esc(v.after)}</td>`;
    const total = game?.showTotal === false ? '' : ` <span class="muted small">${v.bust ? t('bust') : `= ${v.total}`}</span>`;
    return `<td class="${cls}">${v.darts ? dartsText(v) + total : `<b>${v.total}</b> <span class="muted small">${t('typed')}</span>`}</td>`;
  };
  const rounds = visits => [...new Set(visits.map(v => v.round))].map((round, n) =>
    `<tr><td class="muted">${n + 1}</td>${m.players.map((_, p) => cell(visits.find(v => v.round === round && v.p === p))).join('')}</tr>`).join('');
  return `<p class="muted facts">${facts.join(' · ')}</p>
    ${summaryHtml(m)}
    <table class="plain sheet"><thead><tr><th>${t('Round')}</th>${m.players.map(p => `<th colspan="${wide}">${esc(p)}</th>`).join('')}</tr></thead>
    ${!legs ? rounds(visitsOf(m)) : legs.map(l => `${legs.length > 1 ? `<tr class="legrow"><td colspan="${1 + 2 * m.players.length}" class="${
      l.n === top.leg && top.at == null ? 'at' : ''}">${t('Leg {n}', { n: l.n })} · ${l.winner == null ? t('not finished')
      : t('{name} in {darts} darts', { name: esc(m.players[l.winner]), darts: l.sides[l.winner].darts })}</td></tr>` : ''}${rounds(l.visits)}`).join('')}</table>
    ${m.id && !m.saved ? deleteMatchHtml(m.id) : ''}`;
}
// The match player by player (matchSummary in stats.js): a column each, the best
// figure on a line in bold, and for X01 a line per leg with each player's average.
// Shown when a game is over (Match stats) and at the top of its scoresheet.
export function summaryHtml(m) {
  const { rows, legs } = matchSummary(m), many = m.players.length > 1;
  const head = first => `<thead><tr><th>${first}</th>${m.players.map(p => `<th class="num">${many ? esc(p) : ''}</th>`).join('')}</tr></thead>`;
  const sets = (m.opts?.sets ?? 1) > 1;
  return `<table class="plain summary">${head('')}
    ${rows.map(r => `<tr><td>${t(r.label)}</td>${r.cells.map((c, p) => `<td class="num">${p === r.best ? `<b>${c}</b>` : c}</td>`).join('')}</tr>`).join('')}</table>
    ${legs?.length > 1 ? `<h3 class="sumhead">${t('Average by leg')}</h3><table class="plain summary">${head(t('Leg'))}
    ${legs.map(l => `<tr><td>${sets ? t('Set {set}, leg {leg}', { set: l.set, leg: l.n }) : l.n}${l.winner == null ? ` <span class="muted small">${t('not finished')}</span>` : ''}</td>${l.cells.map((c, p) =>
      `<td class="num">${c.avg == null ? '–' : p === l.winner ? `<b>${c.avg}</b>` : c.avg} <span class="muted small">${t('{n} darts', { n: c.darts })}${
        p === l.winner && many ? t(', won') : ''}</span></td>`).join('')}</tr>`).join('')}</table>` : ''}`;
}
// One level of `drill` as {title, html()}, or null if the stats no longer have it.
function drillView(st, top) {
  const d = deep(st), x = x01ForView(st).x, list = (title, kind, rows) => ({ title, html: () => listHtml(kind, rows, top) });
  const some = (title, kind, rows) => rows.length ? list(`${title} (${rows.length})`, kind, rows) : null;
  if (top.v === 'tile') {
    const tileDef = x01Tile(top.key);
    if (!tileDef || !x) return null;
    const rows = tileDef.rows(x);
    const kindWord = tileDef.kind === 'doubles' ? t('by double') : `(${rows.length} ${t(rows.length === 1 ? tileDef.kind.slice(0, -1) : tileDef.kind)})`;
    const lbl = getLang() === 'en' ? tileDef.label.toLowerCase() : t(tileDef.label);
    return rows.length ? list(`X01 ${lbl} ${kindWord}`, tileDef.kind, rows) : null;
  }
  if (top.v === 'double') return x && some(t('Visits with a dart at {double}', { double: label({ seg: top.aim, mult: 2 }) }), 'visits',
    x.visits.filter(v => v.atDouble.some(a => a.aim === top.aim)));
  if (top.v === 'numbers') return d.mine.some(v => v.darts) ? list(t('Darts by number'), 'numbers', dartTable(d.mine)) : null;
  if (top.v === 'number') return some(top.seg === 25 ? t('Visits with a bull or 25') : top.seg ? t('Visits with a {seg}', { seg: top.seg }) : t('Visits with a miss'),
    'throws', visitsWith(d.mine, top.seg));
  if (top.v === 'matches') return some(t('{name} games', { name: esc(t(top.name)) }), 'matches', d.matches.filter(m => m.name === top.name && isFinished(m)));
  if (top.v === 'rival') return some(t('vs {name}', { name: esc(top.opponent) }), 'rival',
    d.matches.filter(m => m.players?.length === 2 && isFinished(m) && !gameById(m.game)?.coop && !m.standin?.[1 - (m.me ?? 0)] && rivalKey(m) === top.key));
  if (top.v === 'achievement') return achievementView(top.id, d);
  const m = top.v === 'match' && d.matches.find(m => m.id === top.id);
  return m ? { title: matchTitle(m), html: () => matchHtml(m, top) } : null;
}

const matchTitle = m => `${esc(t(m.name))}${m.game === 'x01' ? ` ${esc(m.opts.start ?? 501)}` : ''}`;
function drawDrill(st, old) {
  let views;
  // Whatever can no longer be found (the stats changed underneath) is left behind.
  while (statsView.drill.length && (views = statsView.drill.map(level => drillView(st, level))).some(v => !v)) statsView.drill.pop();
  if (!statsView.drill.length) return false;
  const game = statsView.game && gameById(statsView.game);
  $app.innerHTML = `<div class="page">
    ${pageHead('players')}
    <div class="row under"><button class="ghost" data-act="up">${t('‹ Back')}</button><h1 class="sub">${views.at(-1).title}</h1></div>
    <p class="muted small crumbs">${[esc(nameOf(statsView.player)), game ? t(game.name) : t('All games'),
      ...(statsView.darts ? [esc(dartsName(statsView.darts))] : []), ...(statsView.board ? [esc(boardName(boards.find(b => b.id === statsView.board), boards))] : []), ...views.slice(0, -1).map(v => v.title)].join(' › ')}
      ${['match', 'achievement'].includes(statsView.drill.at(-1).v) ? '' : t(' · tap a line for more, a heading to sort')}</p>
    ${old}<div class="fill drill">${views.at(-1).html()}</div>
    ${pageFoot('players')}
  </div>`;
  document.querySelector('.drill .at')?.scrollIntoView({ block: 'center' });
  refreshStatus();
  return true;
}

const fmtRate = b => b?.darts ? `${b.rate.toFixed(0)}% (${b.hit}/${b.darts})` : null;

function x01BreakdownsHtml(x) {
  if (!x) return '';
  const phase = x01PhaseSplit(x);
  const clockB = doubleClockBreakdown(x);
  const intent = doubleIntentBreakdown(x);
  const hasPhase = phase && (phase.scoring.darts || phase.checkout.darts);
  const hasDoubles = x.coDarts > 0;
  if (!hasPhase && !hasDoubles) return '';
  return `<div class="ana-breakdowns">
    ${hasPhase ? `<h3>${t('Scoring vs. checkout phase')}</h3>
    <p class="muted small ana-note">${t('Your 3-dart average while scoring down (>170) compared with setting up and finishing (≤170).')}</p>
    <div class="tiles">
      ${tile(t('Scoring phase (>170)'), phase.scoring.avg != null ? phase.scoring.avg.toFixed(1) : null)}
      ${tile(t('Checkout phase (≤170)'), phase.checkout.avg != null ? phase.checkout.avg.toFixed(1) : null)}
    </div>` : ''}
    ${hasDoubles ? `<h3>${t('Doubles by board orientation')}</h3>
    <p class="muted small ana-note">${t('Whether you finish more cleanly at the top and bottom (D20/D3), the sides (D11/D6), or the diagonals.')}</p>
    <div class="tiles">
      ${tile(t('Vertical (D20 / D3)'), fmtRate(clockB.vertical))}
      ${tile(t('Horizontal (D11 / D6)'), fmtRate(clockB.horizontal))}
      ${tile(t('Diagonals'), fmtRate(clockB.diagonal))}
      ${clockB.bull.darts ? tile(t('Bull'), fmtRate(clockB.bull)) : ''}
    </div>
    <h3>${t('Intentional vs. rescue doubles')}</h3>
    <p class="muted small ana-note">${t('Doubles you aimed for first vs. save doubles after missing inside (e.g. hitting 16 and dropping to D8).')}</p>
    <div class="tiles">
      ${tile(t('Intentional doubles'), fmtRate(intent.intentional))}
      ${tile(t('Missed-inside saves'), fmtRate(intent.rescue))}
    </div>` : ''}
  </div>`;
}

// The games whose camera darts have a known target (server/db.py _camera_aim_samples).
const AIM_GAMES = ['lineweight', 'd99', 'segment', 'bullseye', 'clock', 'x01'];
const aimRow = (name, val, note = '') => `<div class="aim-row"><span>${name}${note ? `<small>${note}</small>` : ''}</span><b>${val}</b></div>`;
const aimBar = (name, val, width, tone = '') => `<div class="barrow aim-bar"><b>${name}</b>
  <span class="bartrack"><i class="barfill ${tone}" style="width:${Math.max(2, width).toFixed(1)}%"></i></span><span class="barval">${val}</span></div>`;

// The darts themselves round the spot they were thrown at (a treble 20, for size), and their middle.
function groupPlot(samples, disp) {
  const reach = Math.min(120, Math.max(40, Math.ceil((2.6 * disp.major + Math.hypot(disp.meanX, disp.meanY)) / 10) * 10));
  const n = v => v.toFixed(1), arm = reach * .06;
  const dots = samples.slice(0, 300).filter(([dx, dy]) => Math.hypot(dx, dy) < reach * .97)
    .map(([dx, dy]) => `<circle cx="${n(dx)}" cy="${n(-dy)}" r="${n(reach * .015)}"/>`).join('');
  return `<svg viewBox="${-reach} ${-reach} ${2 * reach} ${2 * reach}" role="img" aria-label="${esc(t('Your darts around the target'))}">
    <circle class="g-ground" r="${n(reach - .5)}"/><g class="g-dots">${dots}</g>
    <rect class="g-bed" x="-16" y="-4" width="32" height="8"/>
    <path class="g-mid" d="M${n(disp.meanX - arm)} ${n(-disp.meanY)}h${n(2 * arm)}M${n(disp.meanX)} ${n(-disp.meanY - arm)}v${n(2 * arm)}"/>
  </svg>`;
}

function groupingAimCard(st) {
  const range = AIM_RANGES.some(([id]) => id === statsView.aimRange) ? statsView.aimRange : 'all';
  const samples = filterAimSamples(st.camAim, range), disp = fitDispersion(samples), need = ENOUGH.dispersion;
  const all = st.camAim?.length ?? 0;
  const head = `<div class="aim-head"><h2>${t('Grouping & Aim')}</h2>${disp.ready ? `<span class="muted small">${t('{n} camera darts', { n: disp.n })}</span>` : ''}
    ${all >= need ? `<div class="row heatmode aim-ranges">${AIM_RANGES.map(([id, name, long]) =>
      `<button class="${range === id ? 'on' : ''}" aria-pressed="${range === id}" aria-label="${esc(t(long))}" data-aimrange="${id}">${t(name)}</button>`).join('')}</div>` : ''}</div>`;
  if (!disp.ready) {
    if (all >= need) return { disp, opt: null, html: `<section class="aim-card">${head}
      <p>${t('Not enough darts in this time: {n} of the {need} needed. Choose a longer one.', { n: disp.n, need })}</p></section>` };
    return { disp, opt: null, html: `<section class="aim-card aim-few">${head}
      <p>${t('After {need} camera darts at a known target, this page shows how your darts group and the best spot for you to aim at.', { need })}</p>
      <div class="aim-count"><b>${t('{n} of {need} darts', { n: disp.n, need })}</b>
        <span class="bartrack" role="progressbar" aria-label="${esc(t('Darts that count'))}" aria-valuemin="0" aria-valuenow="${disp.n}" aria-valuemax="${need}"><i class="barfill" style="width:${(disp.n / need * 100).toFixed(1)}%"></i></span></div>
      <h3>${t('Darts that count')}</h3>
      ${AIM_GAMES.map(id => gameById(id)).filter(Boolean).map(g => aimRow(t(g.name), g.id === 'x01' ? t('Darts at a double') : t('Every dart'))).join('')}
      <p class="muted small">${t('Only darts the cameras scored: a tapped dart has no exact place on the board.')}</p>
    </section>` };
  }
  const opt = optimalAim(disp), best = opt.best;
  const bx = Math.round(Math.abs(disp.meanX)), by = Math.round(Math.abs(disp.meanY)), drift = [];
  if (bx >= 2) drift.push(t(disp.meanX > 0 ? '{n} mm right' : '{n} mm left', { n: bx }));
  if (by >= 2) drift.push(t(disp.meanY > 0 ? '{n} mm high' : '{n} mm low', { n: by }));
  const acc = targetAccuracyBreakdown(samples), far = Math.max(...acc.rows.map(r => r.avgMm));
  const targets = (title, rows, tone) => `<div class="chart-card"><h3>${title}</h3>${
    rows.map(r => aimBar(t(r.label), `${Math.round(r.avgMm)} mm`, r.avgMm / far * 100, tone)).join('')}</div>`;
  return {
    disp, opt,
    html: `<section class="aim-card">${head}
      <div class="aim-pair">
        <div class="chart-card aim-main">
          <h3>${t('Where to aim')}</h3>
          <p class="aim-lead"><b>${best.label}</b></p>
          <p>${best.label !== 'T20' ? t('Scores you about {n} a dart, against {t20} at treble 20.', { n: best.ev.toFixed(1), t20: opt.t20Ev.toFixed(1) })
            : t('Scores you about {n} a dart. Treble 19 or 18 would be no better.', { n: best.ev.toFixed(1) })}</p>
          <div class="aim-pic"><svg id="aimboard" role="img" aria-label="${esc(`${t('Best spot to aim')}: ${best.label}`)}"></svg></div>
          <p class="muted small">${t('Aim at the +. Most of your darts should then land inside the ring.')}</p>
        </div>
        <div class="chart-card aim-main">
          <h3>${t('Where your darts land')}</h3>
          <p class="aim-lead"><b>${drift.join(' · ') || t('Centred')}</b></p>
          <p>${esc(t(disp.cue))}</p>
          <div class="aim-pic">${groupPlot(samples, disp)}</div>
          <p class="muted small">${t('Each dot is one of your darts. The box is the target, and + is the middle of your darts.')}</p>
        </div>
      </div>
      ${acc.best.length && acc.worst.length ? `<h2>${t('How far you miss by')}</h2>
      <div class="aim-pair">${targets(t('Sharpest targets'), acc.best, '')}${targets(t('Needs practice'), acc.worst, 'gold')}</div>` : ''}
      <details class="aim-help">
        <summary>${t('Show the numbers')}</summary>
        ${aimRow(t('Side-to-side spread'), `±${disp.sigmaX.toFixed(1)} mm`, t('Your line: stance and elbow. Under 15 mm is tight.'))}
        ${aimRow(t('Up-and-down spread'), `±${disp.sigmaY.toFixed(1)} mm`, t('Your weight: when you let go. Under 15 mm is tight.'))}
        ${opt.spots.map(s => aimRow(t('Aiming at {target}', { target: s.label }), t('{n} a dart', { n: s.ev.toFixed(1) }))).join('')}
        <p class="small">${t('We pick from treble 20, 19 and 18, by your spread alone. If your darts also drift to one side, put that right first.')}</p>
        <p class="small">${t('Why not always treble 20? It sits between 5 and 1. If your darts spread wider, treble 19 or 18 can score you more.')}</p>
      </details>
    </section>`,
  };
}

export function drawPlayers() {
  const st = statsData;
  const xView = st ? x01ForView(st) : { starts: [], active: null, x: null };
  const x = xView.x;
  const game = statsView.game && gameById(statsView.game);  // the one game this page is about, if any
  if (statsView.player == null) return drawNoPlayers();
  const tab = statsView.tab;
  const loc = localeFor();
  const wait = statsFailed ? `<p class="muted">${t('No stats saved on this device{player} yet. Stats are worked out on {machine} and kept here once it has been reached.', {
    player: statsView.player < 0 ? t(' for this player') : '', machine: machine(),
  })}</p>`
    : !st ? `<p class="muted">${t('Loading…')}</p>` : '';
  const none = wait || (st.darts || st.detail || x ? '' : `<p class="muted">${game ? t('No throws recorded yet in {game}.', { game: t(game.name) }) : t('No throws recorded yet.')}</p>`);
  const message = tab === 'games' || tab === 'achievements' || tab === 'aim' ? wait : none;
  const owed = data.waitingGames();
  const old = st?.saved ? `<p class="muted small stale">${t("{Machine} can't be reached: these are the stats from {date}{owed}.", {
    Machine: Machine(),
    date: new Date(st.saved).toLocaleString(loc, { dateStyle: 'medium', timeStyle: 'short' }),
    owed: owed ? t(', without the {n} waiting to sync', { n: tp(owed, 'game', '{n} games') }) : '',
  })}</p>` : '';
  // Where a tile leads: the darts tiles to the numbers hit, a game's own tiles to its games.
  const numbers = st?.darts && deep(st).mine.some(v => v.darts) ? { v: 'numbers' } : null;
  const gamesOf = name => deep(st).matches.some(m => m.name === name && isFinished(m)) ? { v: 'matches', name } : null;
  const aimCard = st && tab === 'aim' ? groupingAimCard(st) : null;
  const panes = () => `<div class="p-stats">
    ${game?.id === 'x01' ? (x ? `${x01StartFilterHtml(xView.starts, xView.active)}${x01ChartsHtml(x)}${x01Tiles(x)}${x01BreakdownsHtml(x)}` : '')
      : game && st.detail ? `<h2>${t('{game} averages', { game: t(game.name) })}</h2><div class="tiles">${gameTiles(game.id, st.detail, gamesOf(game.name))}</div>` : ''}
    <h2>${game ? t('{game} darts', { game: t(game.name) }) : t('All games')}${st.since ? ` · ${t('since {date}', { date: new Date(st.since).toLocaleDateString(loc, { day: 'numeric', month: 'short', year: 'numeric' }) })}` : ''}</h2>
    <div class="tiles">${tile(t('Darts thrown'), st.darts, numbers)}${tile(t('Time played'), st.played_ms ? timeSpent(st.played_ms) : null)}${tile(t('Trebles'), pct(st.trebles, st.darts), numbers)}
      ${tile(t('Doubles'), pct(st.doubles, st.darts), numbers)}${tile(t('Bulls and 25s'), st.bulls, numbers)}${tile(t('Misses'), pct(st.misses, st.darts), numbers)}
      ${tile(t('Most hit'), st.segments.slice(0, 3).map(g => g.seg === 25 ? t('Bull') : g.seg).join(', ') || null, numbers)}</div>
    <p class="muted small stat-hint">${t('Dart figures count each dart thrown, in unfinished games too; a visit typed as one total has no darts to count. Finished games leaves unfinished games out.')}</p>
    ${x && !game ? `<h2>X01</h2>${x01StartFilterHtml(xView.starts, xView.active)}${x01ChartsHtml(x)}<div class="tiles">${x01Tiles(x, X01_HEADLINES)}</div>${x01BreakdownsHtml(x)}` : ''}
    ${h2hHtml(deep(st).matches)}</div>
    <div class="p-games">${st.games.length ? `<div class="row games-head"><h2>${t('Finished games')}</h2>${deep(st).matches.length ? `<button class="ghost export-csv" data-act="export-csv" title="${esc(t('Download filtered visit history as CSV'))}">${t('Export CSV')}</button>` : ''}</div>
    <table class="plain"><tr><th>${t('Game')}</th><th>${t('Played')}</th><th>${t('Won (2+ players)')}</th><th>${t('Average time')}</th><th>${t('Quickest')}</th><th class="wide">${t('Total time')}</th></tr>${st.games.map(g =>
      `<tr${opens(gamesOf(g.game))}><td>${opener(opens(gamesOf(g.game)), esc(t(g.game)))}</td><td>${g.played}</td><td>${g.won}</td>
       <td>${g.avg_ms != null ? clock(g.avg_ms) : '–'}</td><td>${g.best_ms != null ? clock(g.best_ms) : '–'}</td>
       <td class="wide">${g.total_ms ? timeSpent(g.total_ms) : '–'}</td></tr>`).join('')}</table>`
      : `<p class="muted">${t('No finished games yet.')}</p>`}${savedGamesHtml(deep(st).matches)}${gearHtml(st, game)}${boardsHtml(st, game, !!gearHtml(st, game))}</div>
    <div class="p-board">${st.recent.length ? `<h2>${t('Heat map')} · ${game ? `${t(game.name)}, ` : ''}${
      st.recent.length === 1 ? t('1 dart') : st.recent.length < 5000 ? t('{n} darts', { n: st.recent.length }) : t('last {n} darts', { n: st.recent.length })}</h2>
    <div class="row heatmode">${HEAT_MODES.map(([id, name]) =>
      `<button class="${heatMode() === id ? 'on' : ''}" aria-pressed="${heatMode() === id}" data-heatmode="${id}">${t(name)}</button>`).join('')}</div>
    <div class="statboard"><svg id="statboard"></svg></div>
    ${heatMode() === 'dots' ? `<div class="heatkey"><span>${t('Each dot is one dart')}</span></div>`
      : `<div class="heatkey"><span>${t('Fewer darts')}</span><i></i><span>${t('More')}</span></div>`}`
      : `<p class="muted">${game ? t('No dart positions recorded yet in {game}.', { game: t(game.name) }) : t('No dart positions recorded yet.')}</p>`}</div>
    <div class="p-aim">${aimCard ? aimCard.html : ''}</div>
    ${tab === 'achievements' ? achievementsPane(game) : ''}`;
  const lit = id => id === tab || (id === 'stats' && tab === 'board' && BIG.matches);
  if (statsFailed) statsView.drill = [];
  if (statsView.drill.length && st && drawDrill(st, old)) return;  // (still loading: the opened-up figure is drawn once the stats are here)
  $app.innerHTML = `<div class="page">
    ${pageHead('players')}
    <div class="picks">
      <label class="pick"><span>${t('Player')}</span><select data-choose="player">${players.map(p =>
        `<option value="${p.id}" ${p.id === statsView.player ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="pick"><span>${t('Game')}</span><select data-choose="game">${[{ id: '', name: t('All games') }, ...GAMES.filter(g => LISTED_GAMES.includes(g) || g.id === statsView.game || (st?.matches ?? []).some(m => m.game === g.id))].map(g =>
        `<option value="${g.id}" ${g.id === (statsView.game ?? '') ? 'selected' : ''}>${t(g.name)}</option>`).join('')}</select></label>
      ${setsOf(statsView.player, true).length ? `<label class="pick"><span>${t('Darts')}</span><select data-choose="darts">${[{ id: '', name: t('All darts') },
        ...setsOf(statsView.player, true)].map(d => `<option value="${esc(d.id)}" ${d.id === (statsView.darts ?? '') ? 'selected' : ''}>${
        esc(d.name)}${d.retired ? ` ${t('(put away)')}` : ''}</option>`).join('')}</select></label>` : ''}
      ${boards.length > 1 ? `<label class="pick"><span>${t('Board')}</span><select data-choose="board">${[['', t('All boards')],
        ...boards.map(b => [b.id, b.retired ? t('{name} (put away)', { name: boardName(b, boards) }) : boardName(b, boards)])].map(([id, name]) => `<option value="${esc(id)}" ${id === (statsView.board ?? '') ? 'selected' : ''}>${
        esc(name)}</option>`).join('')}</select></label>` : ''}</div>
    <div class="row tabs">${STAT_TABS.map(([id, name]) =>
      `<button class="${lit(id) ? 'on' : ''}" aria-pressed="${lit(id)}" data-tab="${id}">${t(name)}</button>`).join('')}</div>
    ${old}<div class="fill panes tab-${tab}">${message || panes()}</div>
    ${pageFoot('players')}
  </div>`;
  const svg = document.getElementById('statboard');
  if (svg) buildBoard(svg).showHeat(st.recent, heatMode());
  const aimSvg = document.getElementById('aimboard');
  if (aimSvg && aimCard?.disp?.ready && aimCard.opt) buildBoard(aimSvg).showDispersion(aimCard.disp, aimCard.opt);
  wireChartTips();
  wireStartFilter();
  refreshStatus();
}

function wireStartFilter() {
  for (const btn of $app.querySelectorAll?.('[data-x01start]') ?? []) {
    btn.addEventListener('click', () => {
      const v = btn.dataset.x01start;
      statsView.x01Start = v ? Number(v) : null;
      drawPlayers();
    });
  }
}

// Show the hovered/tapped point's value immediately above the trend chart.
let outsideTipHandler = null;
function wireChartTips() {
  if (outsideTipHandler) {
    document.removeEventListener('pointerdown', outsideTipHandler);
    outsideTipHandler = null;
  }
  const hiders = [];
  for (const wrap of document.querySelectorAll('.trend-wrap')) {
    const svg = wrap.querySelector('.trend-svg');
    const tip = wrap.querySelector('.chart-tip');
    const guide = wrap.querySelector('.trend-guide');
    const dots = [...wrap.querySelectorAll('.trend-dot')];
    if (!svg || !tip || !dots.length) continue;
    const vbW = svg.viewBox?.baseVal?.width || 320;
    const hide = () => {
      for (const d of dots) d.classList.remove('active');
      if (guide) guide.style.display = 'none';
      tip.hidden = true;
    };
    hiders.push([wrap, hide]);
    const show = e => {
      for (const [other, hideOther] of hiders) if (other !== wrap) hideOther();
      const rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      const x = ((e.clientX - rect.left) / rect.width) * vbW;
      let best = dots[0], bestDist = Infinity;
      for (const d of dots) {
        const dist = Math.abs(parseFloat(d.getAttribute('cx')) - x);
        if (dist < bestDist) { best = d; bestDist = dist; }
      }
      if (e.type === 'pointerdown' && e.pointerType !== 'mouse' && best.classList.contains('active') && !tip.hidden) {
        hide();
        return;
      }
      for (const d of dots) d.classList.toggle('active', d === best);
      const cx = best.getAttribute('cx');
      if (guide) { guide.setAttribute('x1', cx); guide.setAttribute('x2', cx); guide.style.display = ''; }
      if (best.dataset.val) {
        tip.innerHTML = `<span class="tip-lbl">${esc(best.dataset.label || '')}</span>`
          + ` <b class="tip-val${best.classList.contains('won') ? ' won' : ''}">${esc(best.dataset.val)}</b>`
          + (best.dataset.meta ? ` <span class="tip-meta">${esc(best.dataset.meta)}</span>` : '');
      } else {
        tip.textContent = best.dataset.tip || '';
      }
      tip.hidden = false;
      const px = (parseFloat(cx) / vbW) * rect.width;
      const left = Math.max(0, Math.min(wrap.clientWidth - tip.offsetWidth, px - tip.offsetWidth / 2));
      tip.style.left = `${left.toFixed(1)}px`;
    };
    wrap.addEventListener('pointermove', show);
    wrap.addEventListener('pointerdown', show);
    wrap.addEventListener('pointerleave', hide);
  }
  if (hiders.length) {
    outsideTipHandler = e => {
      for (const [wrap, hide] of hiders) if (!wrap.contains(e.target)) hide();
    };
    document.addEventListener('pointerdown', outsideTipHandler);
  }
}
// Putting the sets side by side needs the games of every set, on the board picked; putting the
// boards side by side needs the games on every board, with the darts picked. When the page is
// limited to one set (or one board), those other stats are asked for as well, and kept while the
// page shows the same player and game.
const also = new Map();  // stats path -> the stats (null: they can't be had)
const alsoLoading = new Set();
function alsoStats(st, set, board) {
  if ((st.set ?? null) === set && (st.board ?? null) === board) return st;
  const path = statsPath(statsView.player, statsView.game, set, board);
  if (also.has(path)) return also.get(path);
  if (!alsoLoading.has(path)) loadAlso(path);
  return undefined;  // still coming
}
async function loadAlso(path) {
  alsoLoading.add(path);
  let st = null;
  try { st = await loadStats(path, connected ? 10000 : 2500); } catch { /* shown as unavailable */ }
  alsoLoading.delete(path);
  also.set(path, st);
  if (screen === 'players') drawPlayers();
}
const day = ts => ts ? new Date(ts).toLocaleDateString(localeFor(), { day: 'numeric', month: 'short', year: 'numeric' }) : '–';
// A table of things side by side (sets of darts, or boards): how much each was used, and how the
// player throws with each. A figure waits until there are ENOUGH darts behind it, and nothing says
// which is best: a small gap can be a good or bad week. A line can be tapped to see its stats alone.
//   rows    [{id, label: html, darts, games, won, first, last}]
//   side    the stats the figures are worked out from (undefined: still coming, null: can't be had)
//   group   boardsSideBySide or setsSideBySide
//   what    'set' or 'board', for the notes
//   brief   the rule for "not yet" was said by a table above: just say what a tap does
function sideTable({ title, head, rows, side, group, at, attr, what, game, brief }) {
  const cmp = side ? group(deep(side).matches) : null;
  const x01 = !game || game.id === 'x01';  // the average and checkout rate come from X01 only
  // [heading, figure, darts it is counted from, how it is written]
  const figs = [
    ...(x01 ? [['Average', 'average', 'x01Darts', n => n.toFixed(1)], ['Checkout', 'checkout', 'coDarts', n => `${n.toFixed(1)}%`]] : []),
    ['Trebles', 'trebles', 'singles', n => `${n.toFixed(1)}%`],
  ];
  const cell = (r, [, key, from, write]) => {
    if (!cmp) return side === undefined ? '<span class="muted">…</span>' : '–';
    const c = cmp.get(r.id ?? null);
    if (!c?.[from]) return '–';
    return c[key] == null ? `<span class="muted small" title="${esc(t('Not enough darts yet'))}">${t('not yet')}</span>` : write(c[key]);
  };
  // How far each is from the figures it can't show yet.
  const more = { average: n => t('{n} more X01 darts for its average', { n }), checkout: n => t('{n} more darts at a double for its checkout rate', { n }),
    trebles: n => t('{n} more darts for its trebles', { n }) };
  const short = !cmp ? [] : rows.filter(r => r.id && r.short !== false).map(r => {
    const c = cmp.get(r.id);
    const parts = figs.filter(([, key, from]) => c?.[from] && c[key] == null).map(([, key]) => more[key](c.need[key]));
    return parts.length ? `${r.plain}: ${parts.join(', ')}.` : '';
  }).filter(Boolean);
  const loc = localeFor();
  return `<h2>${title}${game ? ` · ${t(game.name)}` : ''}</h2>
    <table class="plain"><tr><th>${head}</th><th>${t('Darts thrown')}</th><th>${t('Games')}</th>${figs.map(([h]) => `<th>${t(h)}</th>`).join('')}<th class="wide">${t('Won (2+ players)')}</th>
      <th class="wide">${t('First used')}</th><th class="wide">${t('Last used')}</th></tr>${rows.map(r =>
      `<tr${r.id ? ` ${attr}="${esc(r.id)}"` : ''} class="${r.id && r.id === at ? 'at' : ''}"><td>${opener(r.id ? ` ${attr}="${esc(r.id)}" aria-pressed="${r.id === at}"` : '', r.label)}</td><td>${r.darts.toLocaleString(loc)}</td><td>${r.games}</td>${figs.map(f => `<td>${cell(r, f)}</td>`).join('')}
       <td class="wide">${r.won}</td><td class="wide">${day(r.first)}</td><td class="wide">${day(r.last)}</td></tr>`).join('')}</table>
    ${short.length ? `<p class="muted small">${short.join(' ')}</p>` : ''}
    ${brief ? `<p class="muted small">${what === 'board' ? t('"Not yet" as for the darts above. Tap a board to see its stats on their own.') : t('"Not yet" as for the darts above. Tap a set to see its stats on their own.')}</p>` : `<p class="muted small">${what === 'board'
      ? t('Every dart counts towards the darts thrown, typed scores too. A figure shows (in place of "not yet") once a board has enough darts behind it ({avg} for the average, {co} at a double for checkouts). Form changes from week to week, so a small gap between two boards may be nothing. Tap a board to see its stats on their own.', { avg: ENOUGH.average, co: ENOUGH.checkout })
      : t('Every dart counts towards the darts thrown, typed scores too. A figure shows (in place of "not yet") once a set has enough darts behind it ({avg} for the average, {co} at a double for checkouts). Form changes from week to week, so a small gap between two sets may be nothing. Tap a set to see its stats on their own.', { avg: ENOUGH.average, co: ENOUGH.checkout })}</p>`}`;
}
// How much each set of darts has been thrown, like the miles on a runner's shoes (on the board picked).
function gearHtml(st, game) {
  const gear = (st.gear ?? []).filter(g => g.games || g.id);
  if (!gear.some(g => g.id)) return '';
  return sideTable({
    title: statsView.board ? t('Darts on {board}', { board: esc(boardName(boards.find(b => b.id === statsView.board), boards)) }) : t('Darts'), head: t('Darts'), what: 'set', game,
    side: alsoStats(st, null, statsView.board), group: setsSideBySide, at: statsView.darts, attr: 'data-gear',
    rows: gear.map(g => ({ ...g, plain: esc(g.name ?? ''), short: !g.retired, label: g.id ? `<b>${esc(g.name)}</b>${
      g.grams != null ? ` <span class="muted small">${grams(g.grams)}</span>` : ''}${g.retired ? ` <span class="muted small">${t('put away')}</span>` : ''}`
      : `<span class="muted">${t('Not named')}</span>` })),
  });
}
// How the player throws on each board (with the darts picked): shown once there are two boards.
function boardsHtml(st, game, brief) {
  const list = st.boards ?? [];
  if (list.length < 2) return '';
  return sideTable({
    title: statsView.darts ? t('Boards with {darts}', { darts: esc(dartsName(statsView.darts)) }) : t('Boards'), head: t('Board'), what: 'board', game,
    brief, side: alsoStats(st, statsView.darts, null), group: boardsSideBySide, at: statsView.board, attr: 'data-onboard',
    rows: list.map(b => ({ ...b, plain: esc(boardName(b, list)), short: b.games > 0, label: `<b>${esc(boardName(b, list))}</b>${
      b.retired || b.down == null ? ` <span class="muted small">${b.retired ? t('put away') : t('on the wall')}</span>` : ''}` })),
  });
}
// Nobody to show stats for yet: say where players are made.
function drawNoPlayers() {
  statsView.drill = [];
  $app.innerHTML = `<div class="page">
    ${pageHead('players')}
    <div class="fill noplayers"><p class="muted">${t('No players yet. Add one and their stats will show here.')}</p>
      <button data-act="manageplayers">${t('Add a player')}</button></div>
    ${pageFoot('players')}
  </div>`;
  refreshStatus();
}
// ---------- one game's scoresheet ----------
// A game that is over, opened by its own address: by a link to it, or
// by back, forward or a reload landing on a game that has since finished. It
// is looked for among the games waiting here to be sent, then on the server, then
// in the stats kept on this device.
export let sheet = null;  // {id, name: the first part of its address, m: the match once found, gone: why it wasn't}
export async function renderSheet(id, name = 'game') {
  if (account.locked) return renderLanding();
  setScreen('sheet');
  if (sheet?.id !== id) sheet = { id, name, m: data.sheet(id) };
  const want = sheet;
  want.gone = null;
  drawSheet();
  if (want.m) return;
  try {
    want.m = await loadStats(`/matches/${encodeURIComponent(id)}`, connected ? 10000 : 2500);
  } catch (e) {
    want.m = e.status ? null : await shelved(id).catch(() => null);
    want.gone = e.status ? t('This game is no longer saved.')
      : t("{Machine} can't be reached, and this game isn't among the stats kept on this device.", { Machine: Machine() });
  }
  if (screen !== 'sheet' || sheet !== want) return;
  drawSheet();
  mark();  // the address now says what kind of game it is
}
// A player's saved all-games stats list every game they played in.
async function shelved(id) {
  const kept = await shelf();
  for (const req of await kept.keys()) {
    if (!req.url.endsWith('/stats')) continue;
    const st = await (await kept.match(req)).json();
    const m = st.matches?.find(m => m.id === id);
    if (m) return { ...m, saved: st.saved };
  }
  return null;
}
function drawSheet() {
  const m = sheet.m;
  $app.innerHTML = `<div class="page">
    ${pageHead('players')}
    <div class="row under"><button class="ghost" data-act="up">${t('‹ Back')}</button><h1 class="sub">${m ? matchTitle(m) : t('Game')}</h1></div>
    ${m?.saved ? `<p class="muted small stale">${t("{Machine} can't be reached: this is the copy from {date}.", {
      Machine: Machine(),
      date: new Date(m.saved).toLocaleString(localeFor(), { dateStyle: 'medium', timeStyle: 'short' }),
    })}</p>` : ''}
    <div class="fill drill">${m ? matchHtml(m, {}) : `<p class="muted">${sheet.gone ?? t('Loading…')}</p>`}</div>
    ${pageFoot('players')}
  </div>`;
  refreshStatus();
}
