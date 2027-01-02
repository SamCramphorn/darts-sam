// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The logged-in Home hub: player summary, primary action (Resume or Play Now),
// secondary action (Find an Opponent / Quick Bot Match), recent matches, and
// tournaments & daily warm-up routine.

import { won as playerWon, supportsTeams } from '../teams.js';
import { challengePlay, challengeScore, dailyBeaten, dailyDouble, dailyGoal, practicePlay, weeklyScores } from '../practice.js';
import { compute, gameById, selectSetupGame } from '../engine.js';
import { levelFor } from '../bot.js';
import { x01HubSummary, x01Legs, x01Stats } from '../stats.js';
import { isRandomMatch } from '../online.js';
import { WARMUP_STEPS, dayKey, practiceStreak, warmupStepsToday } from '../routine.js';
import { localeFor, t } from '../i18n.js';
import { renderLanding } from './landing.js';
import { currentTournament, onMatchWon, slotTitle, tourMarked } from './tournament.js';
import { dailyCardEnabled, easierStartEnabled, findMatchEnabled, onlineEnabled } from './home.js';
import { cupCardHtml, leagueCardHtml } from '../gated.js';
import {
  $app, BOT, account, connected, data, dartsFor, esc, fit, loadStats, makeBotSeat, match, nameOf, pageFoot, pageHead,
  players, redraw, refreshStatus, screen, seats, setMatch, setScreen, setsOf, settings,
  setup, statsPath, store, updater,
} from '../app.js';

// Cached stats per player for the hub (refreshed when stale or after a game is saved).
const hubCache = new Map();  // playerId -> { at, x01, recent, all }
const HUB_FRESH = 60000;
let activeSheet = null;      // null | 'checkout'
let lastFocusSel = null;

export function hubResetCache() { hubCache.clear(); }

// A guest's Home of its own: their games, and no band of figures there are none of yet. (Off: Home as everyone has it.)
const guestHome = () => account.guest && easierStartEnabled();
const primaryPlayer = () => {
  // A guest is the player made for them (guestplay.js), or whoever they put first: never a name by its alphabet.
  if (guestHome()) {
    const kept = store.get('guestPlayer', null)?.id, first = seats().find(id => typeof id === 'number' && id !== BOT);
    return players.find(p => p.id === kept) ?? players.find(p => p.id === first) ?? null;
  }
  const seated = seats().find(id => id !== BOT && id > 0);
  if (seated != null) return players.find(p => p.id === seated) ?? players[0] ?? null;
  return players[0] ?? null;
};

const initialsOf = name => {
  const parts = String(name || 'S').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0]?.slice(0, 2) || 'S').toUpperCase();
};

const T20_ART = `<svg class="hub-play-art" viewBox="0 0 200 200" fill="none" aria-hidden="true">
  <g transform="translate(148 186)" stroke="#171d1a">
    <circle r="134" stroke-width="2" stroke-opacity="0.34"/>
    <path d="M-20.5,-123 A125,125 0 0,1 20.5,-123 L22,-132 A134,134 0 0,0 -22,-132 Z" fill="#163627" stroke="none"/>
    <path d="M-13,-78 A79,79 0 0,1 13,-78 L14.5,-88 A89,89 0 0,0 -14.5,-88 Z" fill="#163627" stroke="none"/>
    <line x1="0" y1="0" x2="-22" y2="-132" stroke-width="2" stroke-opacity="0.38"/>
    <line x1="0" y1="0" x2="22" y2="-132" stroke-width="2" stroke-opacity="0.38"/>
    <circle r="89" stroke-width="1.8" stroke-opacity="0.34"/>
    <circle r="79" stroke-width="1.8" stroke-opacity="0.34"/>
    <text x="0" y="-140" text-anchor="middle" fill="#171d1a" stroke="none" font-family="Source Sans 3, sans-serif" font-weight="800" font-size="15" opacity="0.65">20</text>
  </g>
</svg>`;

const CAM_MATCH_ART = `<svg class="hub-sec-art" viewBox="0 0 110 110" fill="none" stroke="#efeadb" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M16 32 V20 H28" stroke-opacity="0.55"/>
  <path d="M82 20 H94 V32" stroke-opacity="0.55"/>
  <path d="M16 78 V90 H28" stroke-opacity="0.55"/>
  <path d="M82 90 H94 V78" stroke-opacity="0.55"/>
  <circle cx="55" cy="55" r="18" stroke-opacity="0.85"/>
  <circle cx="55" cy="55" r="6" stroke-opacity="0.85"/>
</svg>`;

function relDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const dayMs = 86400000;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startThat = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startToday - startThat) / dayMs);
  if (diff <= 0) return t('Today');
  if (diff === 1) return t('Yesterday');
  if (diff < 7) return t('{n} days ago', { n: diff });
  return d.toLocaleDateString(localeFor(), { day: 'numeric', month: 'short' });
}

export function summarizeHubStats(allMatches, playerList = players) {
  const list = Array.isArray(allMatches) ? allMatches : [];
  // History arrives oldest first by start time. Resumed matches can finish out of order.
  const playedAt = m => m.finished ?? m.started;
  const finished = list.filter(m => m.finished != null || m.winner != null)
    .sort((a, b) => (playedAt(b) ?? 0) - (playedAt(a) ?? 0));
  const x01Matches = list.filter(m => m.game === 'x01')
    .sort((a, b) => (playedAt(b) ?? 0) - (playedAt(a) ?? 0));

  // Trend: last 10 X01 matches vs the 10 before them (if enough history)
  let delta = null;
  if (x01Matches.length >= 6) {
    const cut = Math.min(10, Math.floor(x01Matches.length / 2));
    const recentAvg = x01Stats(x01Matches.slice(0, cut))?.average;
    const prevAvg = x01Stats(x01Matches.slice(cut, cut * 2))?.average;
    if (recentAvg != null && prevAvg != null) delta = recentAvg - prevAvg;
  }

  // Win rate across finished 2+ player matches
  const vsMatches = finished.filter(m => (m.players?.length ?? 0) >= 2 && m.winner != null);
  const wins = vsMatches.filter(m => playerWon(m, m.me)).length;
  const losses = vsMatches.length - wins;
  const winRate = vsMatches.length ? Math.round((wins / vsMatches.length) * 100) : null;

  // Recent 3 matches
  const recent = finished.slice(0, 3).map(m => {
    const g = gameById(m.game);
    const teams = supportsTeams(m.game) && m.opts?.teams;
    const oppIdx = (m.players ?? []).findIndex((_, i) => teams ? teams[i] !== teams[m.me] : i !== m.me);
    const opp = oppIdx >= 0 ? m.players[oppIdx] : t('Solo');
    const oppBot = oppIdx >= 0 ? (m.bots?.[oppIdx] ?? null) : null;
    let oppId = oppIdx >= 0 ? (m.playerIds?.[oppIdx] ?? null) : null;
    if (oppId == null && oppIdx >= 0) {
      if (oppBot != null) {
        oppId = BOT;
      } else {
        const found = (playerList ?? []).find(p => p.name === opp)
          ?? (playerList ?? []).find(p => p.name?.toLowerCase() === String(opp).toLowerCase());
        oppId = found?.id ?? null;
      }
    }
    let score = '';
    if (m.me != null && oppIdx >= 0) {
      if (m.legs && m.legs.length >= 2) {
        score = `${m.legs[m.me]}–${m.legs[oppIdx]}`;
      } else if (m.game === 'x01') {
        const legs = x01Legs(m).filter(l => l.winner != null);
        if (legs.length) {
          const myLegs = legs.filter(l => l.winner === m.me).length;
          const oppLegs = legs.filter(l => l.winner === oppIdx).length;
          score = `${myLegs}–${oppLegs}`;
        }
      }
    }
    const won = m.winner != null && playerWon(m, m.me);
    const lost = m.winner != null && !won;
    const mAvg = m.game === 'x01' ? x01Stats([m])?.average : null;
    return {
      id: m.id,
      game: m.game,
      gameName: m.game === 'x01' ? `${m.opts?.start ?? 501}` : (g ? t(g.name) : m.game),
      opp: teams ? m.players.filter((_, i) => teams[i] !== teams[m.me]).join(' & ') : opp,
      ...(teams ? { doubles: m } : {}),
      oppId,
      oppBot,
      found: isRandomMatch(m),  // a stranger (screens/findmatch.js), who is not here to play again
      score,
      res: won ? 'W' : lost ? 'L' : '·',
      when: relDate(playedAt(m)),
      stat: mAvg != null ? t('{avg} avg', { avg: mAvg.toFixed(1) }) : '',
    };
  });

  const latest = finished.length && playedAt(finished[0]);
  const lastPlayed = latest ? new Date(latest).toLocaleDateString(localeFor(), {
    day: 'numeric', month: 'short', year: 'numeric',
  }) : '';
  return {
    count: finished.length,
    ...x01HubSummary(x01Matches),
    delta,
    winRate,
    wins,
    losses,
    lastPlayed,
    recent,
  };
}

function loadHubData(player) {
  if (!player || player.id <= 0) return;
  const cached = hubCache.get(player.id);
  if (cached && Date.now() - cached.at < HUB_FRESH) return;
  hubCache.set(player.id, { ...(cached ?? {}), at: Date.now(), loading: true });
  loadStats(statsPath(player.id), connected ? 8000 : 2500).then(st => {
    const summary = summarizeHubStats(st?.matches ?? []);
    hubCache.set(player.id, { at: Date.now(), loading: false, summary });
    if (screen === 'hub') redraw(renderHub);
  }, () => {
    const cur = hubCache.get(player.id);
    if (cur) cur.loading = false;
  });
}

export function pausedSummary(m) {
  const g = gameById(m.gameId);
  const title = m.gameId === 'x01' ? `${m.opts?.start ?? 501}` : (g ? t(g.name) : m.gameId);
  const st = compute(m);
  const vals = m.players.length >= 2 && g?.summary
    ? m.players.map((_, i) => g.summary(st, i)?.big)
    : [];
  const scores = vals.length >= 2 && vals.every(v => v != null && v !== '')
    ? vals.join(' – ')
    : '';
  const legs = st.legs?.length >= 2 && (m.opts?.legs ?? 1) > 1
    ? ` · ${t('Legs')} ${st.legs.slice(0, m.players.length).join('–')}`
    : '';
  const vs = m.players.length === 2 ? `${m.players[0]} ${t('vs')} ${m.players[1]}` : m.players.join(', ');
  return { title, headline: scores ? `${scores}${legs}` : vs, sub: scores ? vs : '' };
}

function renderPlayerBand(player, st) {
  const name = player?.name ?? t('Player');
  const mono = initialsOf(name);
  const dartSets = player ? setsOf(player.id) : [];
  const activeId = player ? dartsFor(player.id) : null;
  const activeSet = dartSets.find(d => d.id === activeId) ?? dartSets[0];
  const dartLabel = activeSet ? `${esc(activeSet.name)}${activeSet.grams != null ? ` ${activeSet.grams}g` : ''}` : '';

  if (!st || st.count === 0) {
    return `<div class="hub-player-wrap">
      <div class="hub-player-row">
        <button class="hub-player-btn" data-nav="players" aria-label="${esc(t('Welcome, {name}. No matches yet. View stats.', { name }))}">
          <div class="hub-who-left">
            <div class="hub-monogram">${esc(mono)}</div>
            <div>
              <div class="hub-who-title"><h1>${esc(name)}</h1><span class="hub-cue">${t('Stats')} ›</span></div>
              <div class="hub-who-sub"><span>${t('Throw your first leg to start tracking averages')}</span></div>
            </div>
          </div>
          <div class="hub-stats-row">
            <div class="hub-stat lead"><span class="hub-stat-lbl">${t('3-Dart Avg')}</span><div class="hub-stat-val"><strong>—</strong></div><span class="hub-stat-meta hub-desk-meta">${t('After first 501')}</span></div>
            <div class="hub-stat"><span class="hub-stat-lbl">${t('Win Rate')}</span><div class="hub-stat-val"><strong>—</strong></div><span class="hub-stat-meta hub-desk-meta">${t('0 matches')}</span></div>
            <div class="hub-stat"><span class="hub-stat-lbl">${t('Checkout %')}</span><div class="hub-stat-val"><strong>—</strong></div><span class="hub-stat-meta hub-desk-meta">${t('Doubles hit')}</span></div>
          </div>
        </button>
      </div>
    </div>`;
  }

  const avgText = st.average != null ? st.average.toFixed(1) : '—';
  const winText = st.winRate != null ? `${st.winRate}%` : '—';
  const coText = st.coPct != null ? `${st.coPct}%` : '—';
  const deltaHtml = st.delta != null && Math.abs(st.delta) >= 0.1
    ? `<span class="hub-delta">${st.delta > 0 ? '↑' : '↓'} ${Math.abs(st.delta).toFixed(1)} <span class="hub-desk-meta">${t('vs last 10')}</span></span>`
    : '';
  const aria = `${name} — ${t('3-Dart Avg')} ${avgText}, ${t('Win Rate')} ${winText}, ${t('Checkout %')} ${coText}. ${t('Stats')}.`;
  const subParts = [
    dartLabel ? `<span>${dartLabel}</span>` : '',
    st.lastPlayed ? `<span>${t('Last played')} <b>${esc(st.lastPlayed)}</b></span>` : '',
    st.highOut ? `<span class="nb">${t('PB out')} <b>${st.highOut}</b></span>` : '',
    st.tons180 ? `<span class="nb"><b>${st.tons180} × 180</b></span>` : '',
  ].filter(Boolean).join('');

  return `<div class="hub-player-wrap">
    <div class="hub-player-row">
      <button class="hub-player-btn" data-nav="players" aria-label="${esc(aria)}">
        <div class="hub-who-left">
          <div class="hub-monogram">${esc(mono)}</div>
          <div>
            <div class="hub-who-title"><h1>${esc(name)}</h1><span class="hub-cue">${t('Stats')} ›</span></div>
            ${subParts ? `<div class="hub-who-sub">${subParts}</div>` : ''}
          </div>
        </div>
        <div class="hub-stats-row">
          <div class="hub-stat lead">
            <span class="hub-stat-lbl">${t('3-Dart Avg')}</span>
            <div class="hub-stat-val"><strong>${avgText}</strong>${deltaHtml}</div>
            <span class="hub-stat-meta hub-desk-meta">${st.bestLeg ? t('Best leg {n} darts', { n: st.bestLeg }) : t('X01 average')}</span>
          </div>
          <div class="hub-stat">
            <span class="hub-stat-lbl">${t('Win Rate')}</span>
            <div class="hub-stat-val"><strong>${winText}</strong></div>
            <span class="hub-stat-meta hub-desk-meta">${st.wins + st.losses > 0 ? t('{w}W – {l}L', { w: st.wins, l: st.losses }) : t('0 matches')}</span>
          </div>
          <div class="hub-stat checkout-cell">
            <span class="hub-stat-lbl">${t('Checkout %')}</span>
            <div class="hub-stat-val"><strong>${coText}</strong></div>
            <span class="hub-stat-meta hub-desk-meta">${t('Doubles hit')}</span>
          </div>
        </div>
      </button>
      <button class="hub-help-btn" data-hub="checkout-help" aria-label="${esc(t('How Checkout percentage is calculated'))}" title="${esc(t('How Checkout % is calculated'))}"><span>?</span></button>
    </div>
  </div>`;
}

// A guest's finished games, kept on this device until they sign in: who played, and who won.
function guestGames() {
  return data.waitingSheets().map(({ sheet }) => sheet).filter(m => m.finished != null)
    .sort((a, b) => b.finished - a.finished).slice(0, 3);
}
const guestGameRow = m => {
  const teams = supportsTeams(m.game) && m.opts?.teams;
  const won = m.winner == null ? '' : teams ? m.players.filter((_, i) => teams[i] === teams[m.winner]).join(' & ') : m.players[m.winner];
  const game = m.game === 'x01' ? `${m.opts?.start ?? 501}` : t(m.name);
  return `<div class="hub-recent-item"><button class="hub-recent-hit" data-hub="open-match" data-id="${esc(m.id)}" data-game="${esc(m.game)}">
      <div class="hub-recent-top"><b>${esc(m.players.length === 2 ? m.players.join(` ${t('vs')} `) : m.players.join(', '))}</b></div>
      <div class="hub-recent-meta">${[relDate(m.finished), game, m.players.length > 1 && won ? t('{name} won', { name: won }) : ''].filter(Boolean).map(esc).join(' · ')}</div>
    </button></div>`;
};

function renderSheet(st) {
  if (!activeSheet) return '';
  if (activeSheet === 'checkout') {
    const detail = st?.coAtt ? `${st.coHits} / ${st.coAtt} (${st.coPct}%)` : t('No attempts yet');
    return `<div class="modal hub-sheet-bg" data-hub="sheet-bg">
      <div class="modal-card hub-sheet" role="dialog" aria-modal="true" aria-labelledby="hubSheetTitle">
        <div class="hub-sheet-head">
          <h2 id="hubSheetTitle">${t('Checkout %')}</h2>
          <button class="hub-sheet-close" data-hub="sheet-close" aria-label="${esc(t('Close'))}">✕</button>
        </div>
        <p class="hub-sheet-copy">${t('Checkout percentage is your checkout success rate: doubles hit divided by total darts thrown at a finishing double.')}</p>
        <div class="hub-detail-row"><b>${t('Your record')}</b><span>${esc(detail)}</span></div>
      </div>
    </div>`;
  }
  return '';
}

function doubleSuggestion(focus) {
  if (!focus) return '';
  const target = focus.aim === 25 ? t('Bull') : 'D' + focus.aim;
  const best = focus.results.reduce((n, r) => Math.max(n, r.hits), -1);
  return `<div class="hub-warmup-top double-focus">
    <div><b>${best >= 0 ? '✓ ' : ''}${t('Daily focus · {target}', { target })}</b>
      <div class="small muted">${best >= 0 ? t('Best today: {n}', { n: best + '/30' })
        : t('You hit {hit} of {total} attempts at {target} in X01.', { hit: focus.hit, total: focus.darts, target })}</div>
    </div>
    <button class="ghost" data-hub="double-focus" data-target="${focus.aim}" data-day="${focus.day}">${t('Practise {target} · 30 darts', { target })}</button>
  </div>`;
}

// ---------- the daily challenge as a card (dailyCard, server/features.py) ----------
// The board's double ring, its twenty beds filled as far as today's best has got towards the target, which is written
// where the bull would be. Beaten: all of them, and a tick.
function dailyArt({ target, best }) {
  const beaten = best >= target, lit = beaten ? 20 : Math.min(19, Math.floor((best ?? 0) / target * 20));
  const at = (r, deg) => [Math.sin(deg * Math.PI / 180), -Math.cos(deg * Math.PI / 180)].map(n => (n * r).toFixed(1)).join(',');
  const bed = i => `<path${i < lit ? ' class="lit"' : ''} d="M${at(58, i * 18 - 8)} A58,58 0 0,1 ${at(58, i * 18 + 8)} L${at(48, i * 18 + 8)} A48,48 0 0,0 ${at(48, i * 18 - 8)} Z"/>`;
  return `<svg class="hub-daily-art" viewBox="-60 -60 120 120" aria-hidden="true">${Array.from({ length: 20 }, (_, i) => bed(i)).join('')}
    <circle r="40"/>${beaten ? '<path class="tick" d="M-17,1 L-5,14 L18,-13"/>' : `<text y="11" text-anchor="middle">${target}</text>`}</svg>`;
}
// Of Play Now's make beside it, and quieter once it is beaten or while a match waits to be resumed.
function dailyCard(goal, days, quiet) {
  const beaten = goal.best >= goal.target;
  const said = beaten ? (days > 1 ? t('Beaten {n} days in a row', { n: days }) : t('Goal reached!'))
    : days ? t('Make it {n} days in a row', { n: days + 1 }) : t('New target every day');
  const best = [goal.best != null ? t('Best today: {n}', { n: goal.best }) : '',
    goal.best != null && !beaten ? t('{n} points short', { n: goal.target - goal.best }) : ''].filter(Boolean).map(said => `<span class="nb">${said}</span>`).join(' · ');
  return `<button class="${beaten || quiet ? 'hub-hero-sec' : 'hub-hero-primary'} hub-daily" data-hub="practice" data-target="${goal.target}">
    <span class="${beaten || quiet ? 'hub-sec-tag' : 'hub-kicker'}">${said}</span>
    ${dailyArt(goal)}
    <div class="hub-hero-body">
      <h2>${t('Daily Challenge')}</h2>
      <p>${t('{n} points in 15 darts', { n: goal.target })}</p>
      ${best ? `<span class="hub-hero-meta">${best}</span>` : ''}
    </div>
  </button>`;
}
// The tour, the demo and the reminder: for someone who has finished fewer than three games, for three days (account.js,
// newHere) or until they close it. They stay under Settings, Help.
const NEW_GAMES = 3;
function newHereHtml(st) {
  const played = account.guest ? guestGames().length : st?.count;
  if (played == null) return '';  // their games are still on the way
  if (played >= NEW_GAMES) { account.introOver(); return ''; }
  return account.newHere(dayKey()) ? `<div class="hub-new" role="group" aria-label="${esc(t('New here?'))}">
    <b>${t('New here?')}</b>
    <button class="link" data-act="feature-tour">${t('Take a quick tour')}</button>
    <button class="link" data-act="practice-demo">${t('Try the demo')}</button>
    <button class="link" data-act="practice-reminder">${t('Practice reminder')}</button>
    <button class="hub-new-close" data-hub="intro-close" aria-label="${esc(t('Close'))}">✕</button>
  </div>` : '';
}

export function renderHub() {
  if (account.locked) return renderLanding();
  setScreen('hub');
  if (match && compute(match).winner != null) {
    if (match.opts?.tournament) onMatchWon(match);
    if (store.get('match', null)?.id === match.id) store.set('match', null);  // (not another window's)
    setMatch(null);
  }
  updater.check();

  const player = primaryPlayer();
  if (player) loadHubData(player);
  const st = player ? hubCache.get(player.id)?.summary ?? null : null;
  const { days, doneToday } = practiceStreak(store);
  const stepsDone = new Set(warmupStepsToday(store));
  const scores = store.get('practiceResults', []);
  const goal = dailyGoal(scores, player?.id);
  const challenge = challengeScore(location.hash);
  const ranks = weeklyScores(scores).filter(([pid]) => players.some(p => p.id === pid));
  const card = !!player && dailyCardEnabled();
  const cup = currentTournament();
  const cupNext = cup && tourMarked(cup);
  const botLvl = st?.average != null ? levelFor(st.average).level : (setup.bot ?? 4);

  // Primary Hero: Resume when a match is in progress; otherwise Play Now
  let primaryHero;
  if (match) {
    const p = pausedSummary(match);
    primaryHero = `<button class="hub-hero-primary" data-act="resume">
      <span class="hub-kicker">${t('Match in progress')}</span>
      ${T20_ART}
      <div class="hub-hero-body">
        <h2>${t('Resume {game}', { game: esc(p.title) })}</h2>
        <p>${esc(p.headline)}</p>
        ${p.sub ? `<span class="hub-hero-meta">${esc(p.sub)}</span>` : ''}
      </div>
    </button>`;
  } else {
    primaryHero = `<button class="hub-hero-primary" data-nav="home">
      <span class="hub-kicker">${t('Local & Bot Matches')}</span>
      ${T20_ART}
      <div class="hub-hero-body">
        <h2>${t('Play Now')}</h2>
        <p>${t('501, Cricket, or practice drills — solo, vs a friend, or vs a bot.')}</p>
      </div>
    </button>`;
  }

  // Secondary Hero:
  // - Match paused -> Play Now (opens setup; starting confirms replacing paused match)
  // - Online live -> Play a friend online
  // - Otherwise -> Quick Bot Match (1-tap start matched to average)
  let secondaryHero;
  if (match) {
    secondaryHero = `<button class="hub-hero-sec" data-nav="home">
      <span class="hub-sec-tag">${t('New match')}</span>
      <div class="hub-hero-body">
        <h2>${t('Play Now')}</h2>
        <p>${t('Set up a new 501, Cricket, or practice session.')}</p>
      </div>
    </button>`;
  } else if (onlineEnabled()) {
    secondaryHero = `<button class="hub-hero-sec" data-nav="online">
      <span class="hub-sec-tag"><span class="hub-live-dot"></span> ${t('Online Play')}</span>
      ${CAM_MATCH_ART}
      <div class="hub-hero-body">
        <h2>${findMatchEnabled() ? t('Play online') : t('Play a friend online')}</h2>
        <p>${findMatchEnabled() ? t('Find a match, or send a friend a link.') : t('Send a link, or join with their code.')}</p>
      </div>
    </button>`;
  } else {
    secondaryHero = `<button class="hub-hero-sec" data-hub="quick-bot" data-level="${botLvl}">
      <span class="hub-sec-tag">${t('Matched to your avg')}</span>
      <div class="hub-hero-body">
        <h2>${t('Quick Bot Match')}</h2>
        <p>${t('501 · Best of 3 vs Bot Lvl {level}', { level: botLvl })}</p>
      </div>
    </button>`;
  }

  // Recent Matches
  const kept = guestHome() ? guestGames() : [];
  const recentHtml = kept.length ? `<div class="hub-recent-list">${kept.map(guestGameRow).join('')}</div>` : st?.recent?.length
    ? `<div class="hub-recent-list">${st.recent.map(m => `
        <div class="hub-recent-item">
          <button class="hub-recent-hit" data-hub="open-match" data-id="${esc(m.id)}" data-game="${esc(m.game)}">
            <div class="hub-recent-top">
              <span class="hub-res${m.res === 'W' ? ' w' : m.res === 'L' ? ' l' : ' d'}">${m.res === 'W' ? t('W') : m.res === 'L' ? t('L') : '·'}</span>
              <b>${m.opp === t('Solo') ? esc(m.gameName) : t('vs {name}', { name: esc(m.opp) })}</b>
              ${m.score ? `<span class="hub-score">${esc(m.score)}</span>` : ''}
            </div>
            <div class="hub-recent-meta">${[m.when, m.gameName, m.stat].filter(Boolean).map(esc).join(' · ')}</div>
          </button>
          ${m.found ? '' : `<button class="hub-rematch-btn" data-hub="rematch" data-game="${esc(m.game)}" ${m.doubles ? `data-doubles="${esc(m.id)}"` : ''} data-opp="${esc(m.oppId ?? '')}" data-opp-name="${esc(m.opp !== t('Solo') ? m.opp : '')}" data-opp-bot="${esc(m.oppBot ?? '')}">${t('Rematch')}</button>`}
        </div>`).join('')}</div>`
    : `<div class="hub-empty">
        <b>${t('No recent matches')}</b>
        <p>${t('Your finished matches, averages, and quick rematches will appear here once you play your first leg.')}</p>
        <button class="hub-rematch-btn" data-nav="home">${t('Start first match')} ›</button>
      </div>`;

  // Tournament card
  const cupCard = cup
    ? `<button class="hub-cup-card" data-act="tournament">
        <div class="hub-cup-meta"><span>${t('IN PROGRESS')}</span><span class="hub-cup-avail">${t('Resume bracket')}</span></div>
        <b>${esc(cup.name)}</b>
        <small>${cupNext != null ? esc(slotTitle(cup, cupNext)) : t('Tap to view bracket')}</small>
      </button>`
    : `<button class="hub-cup-card" data-act="tournament">
        <div class="hub-cup-meta"><span>${t('LOCAL KNOCKOUT')}</span><span class="hub-cup-avail">${t('3–16 players')}</span></div>
        <b>${t('Tournaments')}</b>
        <small>${t('Set up a bracket for people and bots.')}</small>
      </button>`;

  const streakLabel = days ? `${t('{days}-day streak', { days })}${doneToday ? ' ✓' : ''}` : t('Start streak');
  const warmupBox = players.length ? `<div class="hub-warmup-box">
    <div class="hub-warmup-top">
      <b>${t('Daily Warm-Up')}</b>
      <span class="hub-streak-tag">${esc(streakLabel)}</span>
    </div>
    <div class="hub-warmup-steps">
      ${WARMUP_STEPS.map((step, idx) => {
        const done = stepsDone.has(step.gameId);
        return `<button class="hub-wstep${done ? ' done' : ''}" data-hub="warmup-step" data-step="${idx}">${done ? '✓ ' : ''}${esc(t(step.short))}</button>`;
      }).join('')}
    </div>
  </div>` : '';

  // The daily double and the week's best scores: in a box with the challenge, or (dailyCard) with the rest of the routine.
  const leaderboard = ranks.length ? `<details><summary>${t('Weekly leaderboard on this device')}</summary>
          ${ranks.map(([pid, points]) => `<div class="hub-warmup-top"><b>${esc(nameOf(pid))} · ${points}</b>
            <button class="link" data-act="practice-share" data-score="${points}">${t('Challenge a friend')}</button></div>`).join('')}
        </details>` : '';
  const double = player ? doubleSuggestion(dailyDouble(store, player.id, st?.practiceDoubles)) : '';

  $app.innerHTML = `<div class="page hub-page">
    ${pageHead('hub')}
    <div class="hub-scroll">
      ${account.guest ? `<p class="guestnote muted small">${t('Your games are kept on this device only. {signin} to keep them and see your stats.',
        { signin: `<button class="link" data-act="guest-signin">${t('Sign in')}</button>` })}</p>` : ''}
      ${player && challenge != null ? `<button class="primary" data-hub="challenge">${t('Challenge · {n} points in 15 darts', { n: challenge })}</button>` : ''}
      ${guestHome() ? '' : renderPlayerBand(player, st)}
      <section class="hub-actions${card ? ' with-daily' : ''}" aria-label="${esc(t('Primary actions'))}">
        ${primaryHero}
        ${match ? `<button class="resume-close" data-act="quit" aria-label="${t('Quit game')}" title="${t('Quit game')}">✕</button>` : ''}
        ${card ? dailyCard(goal, dailyBeaten(scores, player.id), !!match) : ''}
        ${secondaryHero}
      </section>
      ${card ? newHereHtml(st) : ''}
      ${player && !card ? `<div class="hub-warmup-box practice-box">
        <div class="hub-warmup-top">
          <b>${goal.best >= goal.target ? '✓ ' : ''}${t('Daily challenge · {n} points in 15 darts', { n: goal.target })}</b>
          ${goal.best != null ? `<span class="hub-streak-tag">${t('Best today: {n}', { n: goal.best })}</span>` : ''}
        </div>
        <button data-hub="practice" data-target="${goal.target}">${t('Start 15-dart practice')}</button>
        ${leaderboard}
        ${double}
        <div class="practice-links">
          ${account.showHubIntro() ? `<button class="ghost" data-act="feature-tour">${t('Take a quick tour')}</button>
            <button class="ghost" data-act="practice-demo">${t('Try the demo')}</button>` : ''}
          <button class="ghost" data-act="practice-reminder">${t('Practice reminder')}</button>
        </div>
      </div>` : ''}
      <section class="hub-lower">
        <div>
          <div class="hub-sec-head">
            <h3>${t('Recent Matches')}</h3>
            ${st?.recent?.length ? `<button class="hub-sec-link" data-nav="players">${t('Full history')} ›</button>` : ''}
          </div>
          ${recentHtml}
        </div>
        <div>
          <div class="hub-sec-head">
            <h3>${t('Tournaments & Routine')}</h3>
            <button class="hub-sec-link" data-act="tournament">${t('All tournaments')} ›</button>
          </div>
          <div class="hub-modes-stack">
            ${cupCardHtml()}${leagueCardHtml()}${cupCard}
            ${warmupBox}
            ${card && (double || leaderboard) ? `<div class="hub-warmup-box hub-more">${double}${leaderboard}</div>` : ''}
          </div>
        </div>
      </section>
    </div>
    ${pageFoot('hub')}
    ${renderSheet(st)}
  </div>`;

  if (activeSheet) {
    $app.querySelector('.hub-sheet-close')?.focus();
  }
  refreshStatus();
  fit();
}

export function closeHubSheet() {
  if (!activeSheet) return false;
  activeSheet = null;
  renderHub();
  if (lastFocusSel) {
    $app.querySelector(lastFocusSel)?.focus();
    lastFocusSel = null;
  }
  return true;
}

export function hubAct(act, d, { confirmNewGame, startMatch, openSheet, goPlay }) {
  switch (act) {
    case 'checkout-help':
      lastFocusSel = '[data-hub="checkout-help"]';
      activeSheet = 'checkout';
      renderHub();
      return true;
    case 'sheet-close':
    case 'sheet-bg':
      closeHubSheet();
      return true;
    case 'intro-close':
      account.introOver();
      renderHub();
      $app.querySelector('.hub-daily')?.focus();  // (the button that was pressed has gone)
      return true;
    case 'quick-bot': {
      const pid = primaryPlayer()?.id;
      if (pid == null) { goPlay(); return true; }
      const lvl = Math.max(1, Math.min(15, Number(d.level) || setup.bot || 4));
      selectSetupGame(setup, 'x01');
      setup.players = [pid, BOT];
      setup.bot = lvl;
      setup.opts = { ...setup.opts, start: 501, out: 'double', legs: 2, sets: 1 };
      confirmNewGame(() => startMatch('start', { gameId: 'x01', ids: [pid, BOT], opts: { start: 501, out: 'double', legs: 2, sets: 1 } }));
      return true;
    }
    case 'challenge': {
      const pid = primaryPlayer()?.id, score = challengeScore(location.hash);
      if (pid != null && score != null) confirmNewGame(() => startMatch('start', challengePlay(pid, score)));
      return true;
    }
    case 'double-focus': {
      const pid = primaryPlayer()?.id;
      if (pid != null) confirmNewGame(() => startMatch('start', practicePlay(pid, { aim: Number(d.target), day: d.day })));
      return true;
    }
    case 'practice': {
      const pid = primaryPlayer()?.id;
      if (pid != null) confirmNewGame(() => startMatch('start', practicePlay(pid, { rounds: 5, target: Number(d.target) })));
      return true;
    }
    case 'warmup-step': {
      const pid = primaryPlayer()?.id;
      const idx = Number(d.step) || 0;
      const step = WARMUP_STEPS[idx] ?? WARMUP_STEPS[0];
      if (pid == null) { goPlay(); return true; }
      confirmNewGame(() => startMatch('start', { gameId: step.gameId, ids: [pid], opts: { ...step.opts, routine: { step: idx, playerId: pid } } }));
      return true;
    }
    case 'open-match':
      if (d.id) openSheet(d.id, d.game || 'x01');
      return true;
    case 'rematch': {
      const pid = primaryPlayer()?.id;
      if (d.game) selectSetupGame(setup, d.game);
      if (supportsTeams(d.game)) {
        setup.doubles = !!d.doubles;
        if (d.doubles) {
          const sheet = hubCache.get(pid)?.summary?.recent.find(m => m.id === d.doubles)?.doubles;
          if (sheet) {
            const { teams, teamNames, teamMode, balancedAmbrose, ...rules } = sheet.opts;
            if (d.game === 'golf') setup.balancedAmbrose = !!balancedAmbrose;
            setup.teamModes = { ...setup.teamModes, [d.game]: teamMode };
            setup.teamNames = teamNames ?? ['', ''];
            setup.opts = { ...setup.opts, ...rules };
            setup.players = [0, 1].flatMap(side => sheet.players.flatMap((name, i) => {
              if (teams[i] !== side) return [];
              const id = sheet.bots?.[i] ? makeBotSeat(sheet.bots[i]) : players.find(p => p.name === name)?.id;
              return id == null ? [] : [id];
            }));
          }
          goPlay();
          return true;
        }
      }
      const oppBot = d.oppBot !== '' && d.oppBot != null ? Number(d.oppBot) : null;
      let oppId = d.opp !== '' && d.opp != null ? Number(d.opp) : null;
      if (Number.isNaN(oppId)) oppId = null;
      if (oppId == null && oppBot != null && !Number.isNaN(oppBot)) {
        oppId = BOT;
      }
      if (oppId == null && d.oppName) {
        const found = players.find(p => p.name === d.oppName)
          ?? players.find(p => p.name?.toLowerCase() === d.oppName.toLowerCase());
        oppId = found?.id ?? null;
      }
      if (oppBot != null && !Number.isNaN(oppBot)) {
        setup.bot = Math.max(1, Math.min(15, oppBot));
      }
      if (pid != null) setup.players = oppId != null && oppId !== pid ? [pid, oppId] : [pid];
      goPlay();
      return true;
    }
    default:
      return false;
  }
}
