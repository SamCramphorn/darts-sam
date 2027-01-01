// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Career Mode screen: per-player Pro Tour progression across 5 tiers,
// league fixtures, knockout cups, Order of Merit rankings, and trophy cabinet.

import { compute, newMatch } from '../engine.js';
import {
  PROS, TIERS, canPromote, careerMatchFits, careerMatchSummary, careerPlace, careerUndoKeep, cupRoundName, dropUnnumberedResets, formatCareerEvent, moveCareers, newCareer, nextCareerMatch,
  orderOfMerit, proById, recommendedTier, recordCareerResult, seasonComplete, seasonReview, selectCareerPlayer, startNextSeason, tierByIndex
} from '../career.js';
import { x01Stats } from '../stats.js';
import { banterClipUrl, careerIntensity, pickBanter, tierAtmosphere } from '../banter.js';
import { createOpponents, delivery, loadLines } from '../opponents.js';
import { starterCall } from '../voice.js';
import { renderLanding } from './landing.js';
import { confirmNewGame, renderGame } from './game.js';
import { switchRow } from './settings.js';
import {
  $app, account, atmosphereOn, botPlayer, careerOpt, connected, dartsFor, data, esc, flagHtmlFor, flagOf, gameEvent, loadStats, mark, match, nameOf,
  pageFoot, pageHead, players, refreshStatus, saveSettings, say, sayBanter, screen, setMatch, setScreen,
  settings, sfx, sfxOn, statsPath, store, keepFocus, setup, voice,
} from '../app.js';
import { getLang, t as tr, tp } from '../i18n.js';

export const careerView = {
  player: null,
  tab: 'tour',      // 'tour' | 'rankings' | 'trophies' | 'settings'
  pickTier: 0,      // starting tier chosen on the setup screen
  pickTierManual: false,  // true once the user clicks a tier card for the current player
  resetArmed: false,
};

// The career before the last recorded match, kept in the store so an undo still works after a reload.
// (made when asked: app.js, where the store is, imports this file before it has made it)
const undoKeep = () => careerUndoKeep(store);

// The opponents: what they say in a match and how long they take over a dart, for screens/game.js (through
// gated.js, so none of it is fetched with Career off).
let across = null;
const opponents = () => (across ??= createOpponents({ store, lang: getLang }));
export const opponentIntro = match => opponents().intro(match);
export const opponentReacts = (match, before, after) => opponents().react(match, before, after);
export const opponentSpoke = line => opponents().spoken(line);
export const opponentCough = match => opponents().cough(match);
export const opponentMayCough = (match, s, heard) => opponents().mayCough(match, s, heard);
export const opponentCoughed = (match, s) => opponents().coughed(match, s);
export const opponentGap = (match, s, held) => opponents().gap(match, s, held);

export function careerOf(playerId) {
  return playerId != null ? settings.careers?.[playerId] ?? null : null;
}

// The number a career match's player is kept under. Somebody who signs in, or who was added with no connection, can get
// their real one while they play. The match's own list of players has it at once; the one written in opts.career when the
// match began stays as it was, and is only where their career still is until that sync is over (careerRemapped).
const playerOf = m => {
  const now = m?.playerIds?.[0] ?? null, then = m?.opts?.career?.playerId;
  return !careerOf(now) && careerOf(then) ? then : now;
};

// Saved with the time it was saved (career.saved), so the newest copy wins when devices meet (sync.js);
// a reset (career null) is noted in settings.careerResets so an older copy elsewhere is not brought back.
// One that has come from an old number (moveCareers; saved 0: a version up to 2.12 moved it) stays marked as moved: played
// on before it has met what the server has, it is the newest, but still not to take the place of the account's own (mergeCareers).
// Gives back the career as saved.
function saveCareer(playerId, career) {
  const next = { ...(settings.careers ?? {}) }, was = next[playerId];
  const prevReset = settings.careerResets?.[playerId] ?? 0;
  const now = Math.max(Date.now(), (was?.saved ?? 0) + 1, prevReset + 1);
  if (career) next[playerId] = career = { ...career, ...((was?.moved || was?.saved === 0) && { moved: true }), saved: now };
  else {
    delete next[playerId];
    settings.careerResets = { ...(settings.careerResets ?? {}), [playerId]: now };
  }
  settings.careers = next;
  saveSettings();
  return career;
}

export function careerRemapped(remapped) {
  if (!remapped.length) return;
  const next = moveCareers(settings.careers, remapped);
  for (const [old, id] of remapped) {
    if (careerView.player === old) careerView.player = id;
    undoKeep().moved(careerOf(old), next?.[id]);
  }
  const nextResets = dropUnnumberedResets(settings.careerResets, remapped);
  let changed = false;
  if (next !== settings.careers) { settings.careers = next; changed = true; }
  if (nextResets !== settings.careerResets) { settings.careerResets = nextResets; changed = true; }
  if (changed) saveSettings();
}

// Opened from the menu: the career of whoever is picked to play, as the menu's own row shows (home.js).
const pickedPlayer = () => setup?.players?.find?.(id => players.some(p => p.id === id)) ?? careerView.player;
export function openCareer(playerId = pickedPlayer()) {
  careerView.resetArmed = false;
  const nextPid = playerId != null && players.some(p => p.id === playerId)
    ? playerId
    : players.some(p => p.id === careerView.player) ? careerView.player : players[0]?.id ?? null;
  selectCareerPlayer(careerView, nextPid, avgByPlayer.get(nextPid) ?? null);
  renderCareer();
  data.sync(true);  // it may have been played on another device: drawn again if so (app.js, synced)
}

export function onCareerWon(m) {
  const info = m?.opts?.career;
  if (!info || undoKeep().find(m.id)) return;  // already recorded (and not undone since)
  const pid = playerOf(m), cur = careerOf(pid);
  if (!cur) return;
  const s = compute(m);
  if (s.winner == null || !careerMatchFits(cur, info)) return;  // (not for whichever match is next now)
  const won = s.winner === 0;
  const legs = (m.opts.sets ?? 1) > 1 ? [s.sets[0], s.sets[1]] : [s.legs[0], s.legs[1]];
  const avg = s.thrown[0] ? s.points[0] / s.thrown[0] * 3 : 0;
  const prev = structuredClone(cur);
  const after = saveCareer(pid, recordCareerResult(cur, { won, legs, avg, matchId: m.id }));
  undoKeep().record(m.id, pid, prev, after);
}

export function onCareerUndone(m) {
  if (!m?.opts?.career) return;
  const pid = playerOf(m), prev = undoKeep().take(m.id, careerOf(pid));
  if (prev) saveCareer(pid, prev);
}

// What a finished career match did to the career, for the game's end screen. Measured against the
// career before the match while that is still kept (until undone, the next career match, or the career
// moved on elsewhere); otherwise only the points of the last recorded match are known, so no promotion line.
export function careerResultHtml(m) {
  const cur = m?.opts?.career && careerOf(playerOf(m));
  if (!cur) return '';
  let sum;
  const snap = undoKeep().find(m.id), last = cur.history[0];
  // (a result from an earlier version doesn't say which game it was: the last one, if it is not older than this game)
  const mine = cur.history.find(h => h.match === m.id) ?? (last && last.match == null && last.date >= (m.log.at(-1)?.ts ?? 0) ? last : null);
  if (snap && snap.after?.saved === cur.saved) sum = careerMatchSummary(snap.prev, cur);
  else if (mine) sum = { ptsEarned: mine.ptsEarned, points: cur.points, promotedTo: null, cupWon: false, seasonOver: false };
  else return `<div class="earned career-result">${tr('This match is no longer the next one in the career, so it does not count.')}</div>`;
  const lines = [tp(sum.ptsEarned, '+{n} ranking point · {total} in all', '+{n} ranking points · {total} in all', { total: sum.points })];
  if (sum.cupWon) lines.push(tr('Champion! You won the {cup}!', { cup: esc(tr(tierByIndex(cur.tier).cupName)) }));
  if (sum.promotedTo != null) lines.push(tr('Promotion unlocked: {tier}', { tier: esc(tr(tierByIndex(sum.promotedTo).name)) }));
  if (sum.seasonOver) lines.push(tr('The season is over. Open Career to see what comes next.'));
  return `<div class="earned career-result">${lines.join('<br>')}</div>`;
}

// The server, at home or hosted, is asked first (up to 3 s; offline it says so at once): another device may
// have played this career on since this one last heard, and the copy saved last wins (sync.js), so
// playing on an old copy here would drop that match.
let starting = false;
async function playCareerMatch() {
  if (starting) return;
  starting = true;
  const was = screen;  // (left while waiting: no game)
  try { await Promise.race([data.sync(true).catch(() => {}), new Promise(done => setTimeout(done, 3000))]); }
  finally { starting = false; }
  if (screen !== was) return;
  const pid = careerView.player;
  const cur = careerOf(pid);
  const up = nextCareerMatch(cur);
  if (!up || pid == null) return;
  const botId = botPlayer(up.pro.level);
  const proDisplay = up.pro.name;  // was with the nickname, which a phone cut short; the taunts and the draw still have it
  const isFinal = up.kind === 'cup' && cur.cup && up.slotIdx === cur.cup.slots.length - 1;
  const opts = {
    ...up.opts,
    career: {
      ...careerPlace(cur, up),
      playerId: pid,
      isFinal: !!isFinal,
      label: up.label,
      proName: up.pro.name,
      proNick: up.pro.nick,
      proCountry: up.pro.country,
      proLevel: up.pro.level,
    },
  };
  undoKeep().clear();
  setMatch({
    ...newMatch('x01', [nameOf(pid), proDisplay], opts),
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    playerIds: [pid, botId],
    darts: [dartsFor(pid), null],
    board: data.wallBoard(),
    bots: [null, up.pro.level],
    seq: 0,
  });
  store.set('match', match);
  gameEvent('game_start');
  say(starterCall(match.players, 0));
  renderGame();
  mark(true);
}

// One line in an accent, as a match has it: the recorded, shared bank; or in English, where opponents have
// their own words and those are not recorded, an opponent from there in the device's voice.
const ACCENT_PRO = { english: 'p01', american: 'p16', french: 'p27', spanish: 'p23', central_european: 'p07', eastern_european: 'p12', japanese: 'p19' };
async function previewVoice(accent) {
  await loadLines();
  const pro = proById(ACCENT_PRO[accent]), own = opponents().sample(pro.id);
  if (own) sayBanter(own, { own: true, proId: pro.id, country: pro.country, ...delivery(pro.id) });
  else sayBanter(tr("Pint's on the loser then, mate?"), { intensity: 0, proId: accent, clipUrl: banterClipUrl(accent, 'intro', 0, 0) });
}

export function careerAct(act, d) {
  const pid = careerView.player;
  switch (act) {
    case 'career-tab':
      careerView.tab = d.ctab || 'tour';
      careerView.resetArmed = false;
      return renderCareer();
    case 'career-picktier':
      careerView.pickTier = +d.tier || 0;
      careerView.pickTierManual = true;
      return renderCareer();
    case 'career-start':
      if (pid == null) return;
      saveCareer(pid, newCareer(pid, { startTier: careerView.pickTier }));
      careerView.tab = 'tour';
      return renderCareer();
    case 'career-play':
      return confirmNewGame(() => playCareerMatch());
    case 'career-promote': {
      const cur = careerOf(pid);
      if (!cur) return;
      const targetTier = d.tier != null ? +d.tier : Math.min(TIERS.length - 1, cur.tier + 1);
      saveCareer(pid, startNextSeason(cur, { tierIndex: targetTier }));
      return renderCareer();
    }
    case 'career-nextseason': {
      const cur = careerOf(pid);
      if (!cur) return;
      saveCareer(pid, startNextSeason(cur, { tierIndex: cur.tier }));
      return renderCareer();
    }
    case 'career-opt': {
      const key = d.key;
      if (!key) return;
      const next = !(settings.careerOpts?.[key] !== false);
      if (next && !atmosphereOn()) settings.atmosphere = true;
      settings.careerOpts = { ...(settings.careerOpts ?? {}), [key]: next };
      saveSettings();
      if (next && sfxOn()) {
        if (key === 'coughing') sfx.cough(2);
        else if (key === 'crowdCheers') sfx.cheer('small', 2);
        else if (key === 'banterVoice') previewVoice('english');
      }
      if (!next && key === 'pubNoise') sfx.ambienceStop();
      return renderCareer();
    }
    case 'career-preview': return previewVoice(d.accent || 'english');
    case 'career-reset':
      if (!careerView.resetArmed) { careerView.resetArmed = true; return renderCareer(); }
      careerView.resetArmed = false;
      saveCareer(pid, null);
      careerView.pickTierManual = false;
      careerView.pickTier = recommendedTier(avgByPlayer.get(pid) ?? 0);
      careerView.tab = 'tour';
      return renderCareer();
  }
}

function formatOpts(opts) {
  if ((opts.sets ?? 1) > 1) return `${opts.start} · ${tr('First to {n} sets ({legs} legs)', { n: opts.sets, legs: opts.legs })}`;
  return `${opts.start} · ${tr('Best of {n} legs', { n: opts.legs * 2 - 1 })}`;
}

// Each player's X01 average, asked for once while the app is open (null: none, or no answer).
const avgByPlayer = new Map();
function loadAvg(pid) {
  if (avgByPlayer.has(pid) || !(pid > 0)) return;
  avgByPlayer.set(pid, undefined);
  loadStats(statsPath(pid, 'x01'), connected ? 10000 : 2500)
    .then(st => x01Stats(st.matches ?? [])?.average ?? null, () => null)
    .then(avg => {
      avgByPlayer.set(pid, avg);
      if (screen === 'career' && careerView.player === pid) markSuggested(pid);
    });
}
// The tier to suggest to them: none yet while their average is still on its way.
const suggestedTier = pid => (pid > 0 && avgByPlayer.get(pid) === undefined ? null : recommendedTier(avgByPlayer.get(pid) ?? 0));
// ... and why, beside Start: that is always in sight, and the tier itself may be further down.
const suggestedFrom = pid => {
  const avg = avgByPlayer.get(pid);
  return avg == null ? '' : `${tr('Suggested from your X01 average of {avg}', { avg: avg.toFixed(1) })}: ${esc(tr(tierByIndex(suggestedTier(pid)).name))}`;
};
// The average has come with the page open: that tier is marked, and no more. Were the page drawn again, a press that is
// down would be lost; were the pick moved, the career would start on another tier than the one the player saw picked.
function markSuggested(pid) {
  const from = $app.querySelector('.career-suggested');
  if (from) from.innerHTML = suggestedFrom(pid);
  for (const card of $app.querySelectorAll('.tier-card')) card.querySelector('.badge').hidden = +card.dataset.tier !== suggestedTier(pid);
}

function setupHtml(pid) {
  const name = esc(nameOf(pid));
  loadAvg(pid);
  const rec = suggestedTier(pid);
  return `<div class="career-setup">
    <h2>${tr("Start {name}'s pro career", { name })}</h2>
    <p class="muted">${tr('Climb 5 tiers from the Pub League to the World Championship against 30 named AI pros. Earn Order of Merit points and trophies in league fixtures and knockout cups.')}</p>
    <h3>${tr('Choose your starting tier')}</h3>
    <div class="tier-list">${TIERS.map(t => {
      const atm = tierAtmosphere(t.index);
      return `<button class="tier-card ${careerView.pickTier === t.index ? 'on' : ''}" aria-pressed="${careerView.pickTier === t.index}" data-act="career-picktier" data-tier="${t.index}">
      <div class="tier-head"><span><b>${esc(tr(t.name))}</b> <small class="badge"${t.index === rec ? '' : ' hidden'}>${tr('Suggested')}</small></span>
        <span class="muted small">${tr('Levels {lo}–{hi}', { lo: t.levels[0], hi: t.levels[1] })}</span></div>
      <div class="muted small">${esc(tr(t.blurb))}</div>
      <div class="career-atm small"><span>${esc(tr(atm.vibe))}</span> · <span class="muted">${esc(tr(atm.venue))}</span></div>
    </button>`;
    }).join('')}</div>
    <div class="row career-startbar"><button class="primary" data-act="career-start">${tr('Start career')}</button>
      <span class="career-suggested muted small" role="status">${suggestedFrom(pid)}</span></div>
  </div>`;
}

function cupBracketHtml(cup, playerName, playerFlag) {
  const labelOf = id => {
    if (!id) return `<span class="muted">${tr('TBD')}</span>`;
    if (id === 'YOU') return `<b>${flagHtmlFor(playerFlag)}${esc(playerName)}</b>`;
    const p = proById(id);
    return `${flagHtmlFor(p.country)}${esc(p.name)} <small class="muted">${tr('L{n}', { n: p.level })}</small>`;
  };
  const cols = [];
  for (let r = 0; r < cup.rounds; r++) {
    const slots = cup.slots.filter(s => s.round === r);
    cols.push(`<div class="cup-col"><h4>${esc(cupRoundName(cup, r))}</h4>${slots.map(s => {
      const aWin = s.winner && s.winner === s.a, bWin = s.winner && s.winner === s.b;
      return `<div class="cup-slot ${s.a === 'YOU' || s.b === 'YOU' ? 'mine' : ''}">
        <div class="${aWin ? 'win' : ''}"><span>${labelOf(s.a)}</span><b>${s.score ? s.score[0] : ''}</b></div>
        <div class="${bWin ? 'win' : ''}"><span>${labelOf(s.b)}</span><b>${s.score ? s.score[1] : ''}</b></div>
      </div>`;
    }).join('')}</div>`);
  }
  return `<div class="cup-grid">${cols.join('')}</div>`;
}

function tourPane(career, playerName, playerFlag) {
  const tier = tierByIndex(career.tier);
  const up = nextCareerMatch(career);
  const done = seasonComplete(career);
  const promote = canPromote(career);
  const nextTier = career.tier < TIERS.length - 1 ? TIERS[career.tier + 1] : null;
  const pct = tier.promotePts ? Math.min(100, Math.round((career.points / tier.promotePts) * 100)) : 100;

  let actionCard = '';
  if (up) {
    const isFinal = up.kind === 'cup' && career.cup && up.slotIdx === career.cup.slots.length - 1;
    const lvl = careerIntensity({ tier: career.tier, proLevel: up.pro.level, isFinal });
    const atm = tierAtmosphere(lvl);
    // In English their own words, which the match then doesn't open with again; else the shared bank's.
    const place = careerPlace(career, up), seed = (up.pro.level * 17 + career.season * 7 + (up.fixtureIdx ?? up.slotIdx ?? 0) * 3) % 100 / 100;
    if (opponents().waiting()) loadLines().then(() => { if (screen === 'career') renderCareer(); });
    const taunt = opponents().waiting() ? '' : opponents().card({ ...place, proCountry: up.pro.country }, Object.values(place).join(':')) ?? tr(pickBanter('intro', lvl, { random: () => seed }));
    actionCard = `<div class="career-next">
      <div class="career-next-top">
        <span class="muted small">${esc(up.label)} · ${esc(formatOpts(up.opts))}</span>
        <span class="career-atm small">${esc(tr(atm.vibe))} · ${esc(tr(atm.venue))}</span>
      </div>
      <div class="career-vs">
        ${flagHtmlFor(up.pro.country)}
        <div><b>${esc(up.pro.name)} "${esc(up.pro.nick)}"</b>
          <div class="muted small">${tr('Level {n}', { n: up.pro.level })} · ${tr('~{avg} avg', { avg: up.pro.average })}</div></div>
      </div>
      <div class="career-taunt">${taunt ? `“${esc(taunt)}”` : '&nbsp;'}</div>
      <button class="primary start" data-act="career-play">${tr('Play match')}</button>
    </div>`;
  } else if (done) {
    const wonCup = career.cup?.winner === 'YOU';
    const cupWinner = wonCup ? playerName : proById(career.cup.winner).name;
    const rev = seasonReview(career);
    const cupLine = rev.cupWon ? tr('Cup: champion.')
      : rev.outRound ? tr('Cup: out in the {round} to {pro}.', { round: esc(rev.outRound), pro: esc(proById(rev.outTo).name) }) : '';
    const nextLine = rev.promoteTo != null
      ? tr('Next: promotion to {tier}, season {n}.', { tier: esc(tr(tierByIndex(rev.promoteTo).name)), n: rev.nextSeason })
      : tr('Next: season {n} again at {tier}.', { n: rev.nextSeason, tier: esc(tr(tier.name)) });
    actionCard = `<div class="career-next ${wonCup ? 'won' : ''}">
      <div class="career-banner">${wonCup ? tr('Champion! You won the {cup}!', { cup: esc(tr(tier.cupName)) }) : tr('{cup} complete — won by {winner}', { cup: esc(tr(tier.cupName)), winner: esc(cupWinner) })}</div>
      <p class="small">${tr('League: {won}–{lost}.', { won: rev.won, lost: rev.lost })}${cupLine ? ` ${cupLine}` : ''}<br><span class="muted">${nextLine}</span></p>
      <div class="row">
        ${promote && nextTier ? `<button class="primary" data-act="career-promote" data-tier="${nextTier.index}">${tr('Promote to {tier} ›', { tier: esc(tr(nextTier.name)) })}</button>` : ''}
        <button class="${promote && nextTier ? '' : 'primary'}" data-act="career-nextseason">${tr('Start season {season} ({tier})', { season: career.season + 1, tier: esc(tr(tier.name)) })}</button>
      </div>
    </div>`;
  }

  const schedule = career.stage === 'cup' && career.cup
    ? `<h3>${esc(tr(career.cup.name))}</h3>${cupBracketHtml(career.cup, playerName, playerFlag)}`
    : `<h3>${tr('{tier} fixtures', { tier: esc(tr(tier.name)) })}</h3><div class="fixture-list">${career.fixtures.map((f, i) => {
      const p = proById(f.proId);
      const cls = f.played ? (f.won ? 'won' : 'lost') : (up?.fixtureIdx === i ? 'next' : '');
      const status = f.played ? `<b>${f.won ? tr('W') : tr('L')} ${f.score[0]}–${f.score[1]}</b>` : (up?.fixtureIdx === i ? `<span class="muted">${tr('Up next')}</span>` : `<span class="muted">${tr('Pending')}</span>`);
      return `<div class="fixture ${cls}"><span>${flagHtmlFor(p.country)}<b>${esc(p.name)}</b> <small class="muted">"${esc(p.nick)}" · ${tr('L{n}', { n: p.level })}</small></span><span>${status}</span></div>`;
    }).join('')}</div>`;

  const earned = promote && nextTier && !done
    ? `<p class="career-earned"><b>${tr('Promotion to {tier} earned. Finish the season to move up.', { tier: esc(tr(nextTier.name)) })}</b></p>` : '';
  return `${earned}${tier.promotePts ? `<div class="career-prog">
      <div class="row"><span>${tr('Promotion to {tier}', { tier: esc(tr(nextTier.name)) })}</span><b>${tr('{have} / {need} pts', { have: career.points, need: tier.promotePts })}</b></div>
      <div class="h2h-bar"><i style="width:${pct}%"></i></div>
    </div>` : ''}
    ${actionCard}
    ${schedule}`;
}

function rankingsPane(career, playerName, playerFlag) {
  const rows = orderOfMerit(career, playerName, playerFlag);
  return `<h3>${tr('Order of Merit')}</h3>
    <div class="career-table-wrap"><table class="plain career-rank"><tr><th>#</th><th>${tr('Player')}</th><th>${tr('Level')}</th><th class="num">${tr('Points')}</th></tr>
    ${rows.map(r => `<tr class="${r.isYou ? 'at' : ''}">
      <td><b>${r.rank}</b></td>
      <td>${flagHtmlFor(r.flag)}<b>${esc(r.name)}</b> <small class="muted">${r.isYou ? esc(tr(r.nick)) : `"${esc(r.nick)}"`}</small></td>
      <td>${r.level ? tr('L{n}', { n: r.level }) : tr('You')}</td>
      <td class="num"><b>${r.points}</b></td>
    </tr>`).join('')}</table></div>`;
}

function trophiesPane(career) {
  const earnedByTier = new Map();
  for (const t of career.trophies) earnedByTier.set(t.tier, (earnedByTier.get(t.tier) ?? 0) + 1);
  const cabinet = `<div class="tiles">${TIERS.map(t => {
    const count = earnedByTier.get(t.index) ?? 0;
    const label = [tr(t.cupName), ...(t.name !== t.cupName ? [tr(t.name)] : []), ...(t.index > career.unlockedTier ? [tr('Locked')] : [])];
    return `<div class="tile"><b>${count}</b><span>${esc(label.join(' · '))}</span></div>`;
  }).join('')}</div>`;
  const hist = career.history.length
    ? `<h3>${tr('Recent career matches')}</h3><div class="career-table-wrap"><table class="plain"><tr><th>${tr('Event')}</th><th>${tr('Opponent')}</th><th>${tr('Score')}</th><th class="num">${tr('Avg')}</th><th class="num">${tr('Pts')}</th></tr>
      ${career.history.slice(0, 20).map(h => `<tr>
        <td>${esc(formatCareerEvent(h))}</td>
        <td>${flagHtmlFor(h.oppFlag)}${esc(h.opponent)}</td>
        <td><b class="${h.won ? '' : 'warn'}">${h.won ? tr('W') : tr('L')} ${esc(h.score)}</b></td>
        <td class="num">${h.avg ? h.avg.toFixed(1) : '–'}</td>
        <td class="num">+${h.ptsEarned}</td>
      </tr>`).join('')}</table></div>`
    : `<p class="muted">${tr('No career matches played yet.')}</p>`;
  return `<h3>${tr('Trophy cabinet')}</h3>${cabinet}${hist}`;
}

function settingsPane() {
  const pubNoise = careerOpt('pubNoise');
  const crowdCheers = careerOpt('crowdCheers');
  const banter = careerOpt('banter');
  const banterVoice = careerOpt('banterVoice');
  const coughing = careerOpt('coughing');
  // Their own words, in English, are said by the device's voice: without one worth hearing there is nothing to try.
  const mute = getLang() === 'en' && !voice.opponentVoice('p01', 'GB-ENG');
  return `<h3>${tr('Career atmosphere and audio')}</h3>
    <div class="settings"><div class="rows">
      ${switchRow(tr('Pub & crowd background noise'), pubNoise, 'data-act="career-opt" data-key="pubNoise"', tr('Background pub murmur, clinking pint glasses, and arena hum that builds with each tier.'))}
      ${switchRow(tr('Crowd cheering & groans'), crowdCheers, 'data-act="career-opt" data-key="crowdCheers"', tr('Cheers on trebles, bulls, tons and checkouts; groans on busts and misses.'))}
      ${switchRow(tr('Opponent back-chat'), banter, 'data-act="career-opt" data-key="banter"', tr('What opponents say about your throws and their own. Some talk a lot, some hardly speak.'))}
      ${banter ? switchRow(tr('Speak banter aloud'), banterVoice, 'data-act="career-opt" data-key="banterVoice"', tr('Opponents deliver their back-chat aloud in regional accents between score calls.')) : ''}
      ${switchRow(tr('Mid-throw coughing'), coughing, 'data-act="career-opt" data-key="coughing"', tr('Opponents may cough during your visit to try to put you off, especially on a finish.'))}
    </div></div>
    ${banter && banterVoice && mute ? `<p class="muted small">${tr('This device has no voice for them, so what they say is only on screen.')}</p>` : ''}
    ${banter && banterVoice && !mute ? `<div class="row" style="flex-wrap:wrap;gap:6px">
      <span class="muted small" style="width:100%">${tr('Preview accent voices:')}</span>
      <button class="ghost" data-act="career-preview" data-accent="english">${tr('English')}</button>
      <button class="ghost" data-act="career-preview" data-accent="american">${tr('American')}</button>
      <button class="ghost" data-act="career-preview" data-accent="french">${tr('French')}</button>
      <button class="ghost" data-act="career-preview" data-accent="spanish">${tr('Spanish')}</button>
      <button class="ghost" data-act="career-preview" data-accent="central_european">${tr('Central European')}</button>
      <button class="ghost" data-act="career-preview" data-accent="eastern_european">${tr('Eastern European')}</button>
      <button class="ghost" data-act="career-preview" data-accent="japanese">${tr('Japanese')}</button>
    </div>` : ''}
    ${!sfxOn() ? `<p class="muted small">${tr('Sound effects are currently muted — unmute them in game or in Settings to hear career audio.')}</p>` : ''}
    ${careerView.resetArmed ? `<p class="warn small">${tp(careerOf(careerView.player)?.trophies.length ?? 0,
      'Resetting deletes this career for good: its {n} trophy and its match history.',
      'Resetting deletes this career for good: its {n} trophies and its match history.')}</p>` : ''}
    <div class="who-end"><button class="ghost danger" data-act="career-reset">${careerView.resetArmed ? tr('Tap again to reset career') : tr('Reset career')}</button></div>`;
}

export const renderCareer = () => keepFocus(drawCareer);
function drawCareer() {
  if (account.locked) return renderLanding();
  setScreen('career');
  if (!players.length) {
    $app.innerHTML = `<div class="page">${pageHead('home')}
      <div class="fill noplayers"><p class="muted">${tr('Add a player first to start a Career.')}</p>
        <button data-act="manageplayers">${tr('Add a player')}</button></div>${pageFoot('home')}</div>`;
    return refreshStatus();
  }
  if (!players.some(p => p.id === careerView.player)) selectCareerPlayer(careerView, players[0].id, avgByPlayer.get(players[0].id) ?? null);
  const pid = careerView.player;
  const career = careerOf(pid);
  const pName = nameOf(pid), pFlag = flagOf(pid);

  const playerPick = players.length > 1
    ? `<div class="picks"><label class="pick"><span>${tr('Player')}</span><select data-choose="career-player">${players.map(p =>
      `<option value="${p.id}" ${p.id === pid ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label></div>` : '';

  let body = '';
  if (!career) {
    body = setupHtml(pid);
  } else {
    const tier = tierByIndex(career.tier);
    const rank = orderOfMerit(career, pName, pFlag).find(r => r.isYou)?.rank ?? 31;
    const summary = `<div class="tiles career-tiles">
      <div class="tile tile-name"><b>${esc(tr(tier.name))}</b><span>${tr('Season {season}', { season: career.season })}</span></div>
      <div class="tile"><b>#${rank}</b><span>${tr('Order of Merit')}</span></div>
      <div class="tile"><b>${career.points}</b><span>${tr('Ranking points')}</span></div>
      <div class="tile"><b>${career.stats.won}–${career.stats.lost}</b><span>${tp(career.trophies.length, 'Record ({n} trophy)', 'Record ({n} trophies)')}</span></div>
    </div>`;
    const tabs = `<div class="row tabs">
      <button class="${careerView.tab === 'tour' ? 'on' : ''}" aria-pressed="${careerView.tab === 'tour'}" data-act="career-tab" data-ctab="tour">${tr('Tour')}</button>
      <button class="${careerView.tab === 'rankings' ? 'on' : ''}" aria-pressed="${careerView.tab === 'rankings'}" data-act="career-tab" data-ctab="rankings">${tr('Rankings')}</button>
      <button class="${careerView.tab === 'trophies' ? 'on' : ''}" aria-pressed="${careerView.tab === 'trophies'}" data-act="career-tab" data-ctab="trophies">${tr('Trophies')}</button>
      <button class="${careerView.tab === 'settings' ? 'on' : ''}" aria-pressed="${careerView.tab === 'settings'}" data-act="career-tab" data-ctab="settings">${tr('Settings')}</button>
    </div>`;
    const pane = careerView.tab === 'rankings' ? rankingsPane(career, pName, pFlag)
      : careerView.tab === 'trophies' ? trophiesPane(career)
      : careerView.tab === 'settings' ? settingsPane()
      : tourPane(career, pName, pFlag);
    body = `${summary}${tabs}<div class="career-pane">${pane}</div>`;
  }

  // A tap draws the page again: stay where it was, unless it is another player or tab now.
  const view = `${pid} ${career ? careerView.tab : 'new'}`;
  const old = document.querySelector('.career-wrap');
  const scrolled = old?.dataset?.view === view ? old.scrollTop : 0;
  $app.innerHTML = `<div class="page">
    ${pageHead('home')}
    <div class="row under"><button class="ghost" data-act="home">${tr('‹ Menu')}</button><h1 class="sub">${tr('Career mode')}</h1></div>
    ${playerPick}
    <div class="fill career-wrap" data-view="${esc(view)}">${body}</div>
    ${pageFoot('home')}
  </div>`;
  if (scrolled) document.querySelector('.career-wrap').scrollTop = scrolled;
  refreshStatus();
}
