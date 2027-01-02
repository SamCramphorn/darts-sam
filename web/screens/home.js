// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The menu (Play): the game, its options and who is playing, a step each, with
// How to play, the computer's level and everyone's 501 average.

import { sportIcon } from '../games/sportProgress.js';
import { sportRules, scoringGuide } from '../games/sportRules.js';
import { teamSlots, teamName, teamSetup, multiBots, supportsTeams, teamModes, teamRule } from '../teams.js';
import { GAMES } from '../games/index.js';
import { canStart, compute, gameById, needsMore, selectSetupGame } from '../engine.js';
import { LEVELS, levelFor } from '../bot.js';
import { x01Stats } from '../stats.js';
import { renderLanding } from './landing.js';
import { isGuestSelf, newPlayerRow, roster } from './playerspanel.js';
import { pct } from './stats.js';
import { currentTournament, onMatchWon, slotTitle, tourMarked } from './tournament.js';
import { tierByIndex } from '../career.js';
import { WARMUP_STEPS, practiceStreak } from '../routine.js';
import { getLang, localeFor, rulesHtml, t, tp } from '../i18n.js';
import { cupBarHtml, partHere } from '../gated.js';
import {
  $app, BOT, MAX_PLAYERS, account, api, botAt, botSeatInfo, botSeatName, cleanSetup, connected, countriesFor, dartsFor, esc,
  fit, flagCode, flagHtml, grams, isBotId, isBotSeat, loadStats, makeBotSeat, match, nameOf, pageFoot, pageHead, players,
  redraw, refreshStatus, screen, seats, setMatch, setScreen, setTotals, setsOf, settings,
  setup, statsPath, store, totals, updater
} from '../app.js';

// Whether "Tournament" is on the menu (a computer's line and a phone's). On since 1.8.
const TOURNAMENT_ON_MENU = true;
// Features with a name (server/features.py). One that is not released yet is off until the server says it is on,
// and always there for an admin. On this network's own addresses ?<key>=1, or localStorage
// 'dartssam.<key>' = '1', shows one too; the server may still refuse what it has off.
// (Career is held off since 2026-12-02: Sam heard the opponents' recorded voices and wants them redone first.)
const isLocalDev = () => typeof location !== 'undefined'
  && /^(localhost|127\.0\.0\.1|\[::1\]|192\.168\.|10\.)/.test(location.hostname);
const isArcadeHost = () => isLocalDev()
  || (typeof location !== 'undefined' && location.hostname === 'server-sam');
export const featureOn = (name, ...keys) => !!account.features?.includes(name)
  || !!account.account?.admin
  || (isArcadeHost() && [name, ...keys].some(key =>
    new URLSearchParams(location.search).get(key) === '1'
    || (typeof localStorage !== 'undefined' && localStorage.getItem('dartssam.' + key) === '1')));
// (Career and online play are fetched when they are on, gated.js: shown once they are here.)
export const careerEnabled = () => featureOn('career') && partHere('career');
export const arcadeEnabled = () => featureOn('zombies', 'arcade');
export const onlineEnabled = () => featureOn('online') && partHere('online');
// A part of online play with a name of its own (?online=1 shows them all).
export const onlineFeature = name => onlineEnabled() && featureOn(name, 'online');
export const cupsEnabled = () => onlineFeature('onlineTournaments');
// "Find a match": 501 against somebody new (screens/findmatch.js; server/matchmaking.py, which refuses it when off).
export const findMatchEnabled = () => onlineFeature('matchmaking');
// The throw analyser (screens/throw.js): all of it on the device, so there is nothing for the server to refuse.
export const throwEnabled = () => featureOn('throwAnalyser', 'throw');
// Reporting another player (server/playerreports.py, which refuses it when off).
export const playerReportsEnabled = () => featureOn('playerReports');
// Blocking another player from the room (server/onlinesafety.py, which refuses it when off).
export const playerBlockEnabled = () => featureOn('playerBlock');
// "Download my data" (server/dataexport.py, which refuses it when off).
export const dataExportEnabled = () => featureOn('dataExport');
// The switch over the board: Total, Each dart or Board (screens/game.js, entryMode).
export const phoneScoringEnabled = () => featureOn('phoneScoring');
// A game's own layout on a phone, with nothing that scrolls (screens/phonegame.js).
export const phoneGameEnabled = () => featureOn('phoneGame', 'phone');
// The quicker "Add a player" box, the shorter welcome page and a guest's own Home. Off: those screens as released before.
export const easierStartEnabled = () => featureOn('easierStart');
// A tournament on this device: a pasted list, "Not here?", the new set-up screen. Off: as released before.
export const tournamentDeskEnabled = () => featureOn('tournamentDesk');
// Home's daily challenge as a card like Play Now, with the tour, the demo and the reminder for new players only. Off: as released before.
export const dailyCardEnabled = () => featureOn('dailyCard');


// What is open on the menu. step: on a phone, the step that is open ('game', 'options' or
// 'players'), or null for none. Not chosen yet (undefined): none when somebody is down to
// play, so the menu opens as three lines and Start, and otherwise the players.
export const menu = {
  teamSlot: null,
  step: undefined,
  stepMoved: false,  // a step has just been opened: bring it into view
  tab: null,  // 'matches' | 'practice' | 'arcade' | 'modes' (null -> follows selected game's kind)
  gameGroup: null,  // collection opened in the game picker
  detailsOpen: false,  // whether secondary player/match details (warm-up darts, dart sets) are expanded
  optHelp: null,  // the option whose "?" is open: its line saying what the chosen setting means shows under it
  rulesOpen: false,  // How to play (see loadRules)
  rules: null,  // rules: {gameId: section html} once read, {} if it couldn't be
  rulesMoved: false,  // they have just been opened, or have just arrived: bring them into view
};

const PRACTICE_FAVS = new Set(['clock', 'bobs27', 'c121']);

const visibleOnMenu = g => g.kind !== 'arcade' || arcadeEnabled();
export const tabOfGame = game => game.kind === 'match' ? 'matches' : game.kind === 'arcade' ? 'arcade' : 'practice';
const defaultGameFor = tab => GAMES.find(g => visibleOnMenu(g) && tabOfGame(g) === tab)?.id ?? 'x01';

// Practice hides bots. Keep the people added there when restoring a match,
// retaining as many bots as fit in the original throwing order.
export function limitLineup(ids) {
  if (ids.length <= MAX_PLAYERS) return ids;
  let room = MAX_PLAYERS - ids.filter(id => !isBotId(id)).length;
  return ids.filter(id => !isBotId(id) || room-- > 0).slice(0, MAX_PLAYERS);
}

export const warmupPlayer = () => seats().find(id => !isBotId(id)) ?? players[0]?.id;

// Switch between the Play screen tabs, remembering and restoring the last game for each tab.
export function switchHomeTab(tab) {
  if (tab === 'arcade' && !arcadeEnabled()) return false;
  menu.tab = tab;
  menu.rulesOpen = false;
  menu.optHelp = null;
  if (tab !== 'matches' && tab !== 'practice' && tab !== 'arcade') return false;
  const cur = gameById(setup.gameId);
  const curTab = tabOfGame(cur);
  const lastGame = { ...setup.lastGame, [curTab]: cur.id };
  const want = lastGame[tab];
  const next = want && GAMES.some(g => g.id === want && visibleOnMenu(g) && tabOfGame(g) === tab) ? want : defaultGameFor(tab);
  const changed = setup.gameId !== next || setup.lastGame?.[curTab] !== cur.id;
  setup.lastGame = lastGame;
  selectSetupGame(setup, next);
  menu.gameGroup = null;
  return changed;
}

// ---------- home ----------
export function renderHome() {
  if (account.locked) return renderLanding();
  setScreen('home');
  // A game that is over has been looked at for the last time. (A tournament's match first gives its
  // bracket the result, if the bracket never heard of it: the app closed on the winning dart, say, and once
  // the game has been sent this is the only copy of it here. Otherwise that changes nothing.)
  if (match && compute(match).winner != null) {
    if (match.opts?.tournament) onMatchWon(match);
    if (store.get('match', null)?.id === match.id) store.set('match', null);  // (not another window's)
    setMatch(null);
  }
  updater.check();  // back on the menu with no game going: the moment to load a new version
  if (!arcadeEnabled() && gameById(setup.gameId)?.kind === 'arcade') selectSetupGame(setup, 'x01');
  const game = gameById(setup.gameId);
  const gameTab = tabOfGame(game);
  if (setup.lastGame?.[gameTab] !== game.id) setup.lastGame = { ...setup.lastGame, [gameTab]: game.id };
  if (game.id === 'sumo' && setup.opts.quickBout && setup.opts.boutRounds == null) setup.opts.boutRounds = -1;
  if (game.id === 'football-soccer' && !setup.opts.goalMode && setup.opts.goalDouble) setup.opts.goalMode = 'fixed';
  game.restorePreset?.(setup.opts);
  for (const o of game.options) {
    const v = setup.opts[o.key];
    if (o.allowed && !o.allowed(v, setup.opts)) setup.opts[o.key] = o.default;
    else if (o.choices ? !o.choices.some(c => c[0] === v) : !(Number.isInteger(v) && v >= o.min && v <= o.max)) setup.opts[o.key] = o.default;
  }
  cleanSetup();
  followSuggestion();
  if (multiBots(setup) && setup.players.includes(BOT)) {
    setup.players = setup.players.map(id => id === BOT ? makeBotSeat(botAt().level) : id);
  }
  store.set('setup', setup);
  const doubles = teamSetup(setup);
  const limit = doubles ? 4 : game.maxPlayers;
  const tooMany = limit != null && seats().length > limit;
  const enough = doubles ? seats().length === 4 : !tooMany && canStart(game, seats().length), people = seats().some(id => !isBotId(id));
  // Why Start can't be pressed, said beside it: on a phone the players' step may be shut. (Nobody
  // picked at all needs no saying: that step's own line says it.)
  const why = doubles && seats().length !== 4 ? t('Choose four players, two per team.')
    : needsMore(game, seats().length) ? t('{game} needs two or more players.', { game: t(game.name) })
    : tooMany ? t('{n} players at most.', { n: game.maxPlayers })
    : seats().length && !people ? t('Choose who plays the bot.') : '';
  const start = `${why ? `<p class="warn small startnote">${esc(why)}</p>` : ''}
    <button class="primary start" data-act="start" ${people && enough ? '' : 'disabled'}>${t('Start {game}', { game: t(game.name) })}</button>`;
  const scrolled = document.querySelector('.home-body')?.scrollTop ?? 0;  // a tap redraws the menu: stay where it was
  const hasModesTab = TOURNAMENT_ON_MENU || players.length > 0 || careerEnabled();
  if (!menu.tab || (menu.tab === 'modes' && !hasModesTab)
      || (menu.tab === 'arcade' && !arcadeEnabled())) menu.tab = gameTab;
  const activeTab = menu.tab;
  // Sports and Midnight have independently scrolling desktop columns.
  const list = activeTab === 'matches' && menu.gameGroup ? menu.gameGroup : activeTab;
  const scrollColumns = settings.theme === 'dark-blue' || list === 'world-of-sports';
  const previous = scrollColumns && document.querySelector('.home-body');
  const sameList = previous?.dataset?.list === list;
  const pickScroll = sameList && previous.querySelector('.pick')?.scrollTop;
  const setupScroll = sameList && previous.dataset.gameId === game.id && previous.querySelector('.setup')?.scrollTop;
  const modesTabLabel = TOURNAMENT_ON_MENU || careerEnabled() ? t('Modes') : t('Daily warm-up');

  const steps = [['game', t('Game'), esc(t(game.name))]];
  if (game.options.some(visibleOption)) steps.push(['options', t('Options'), esc(optsBrief(game))]);
  steps.push(['players', t('Players'), playersBrief(), averagesLine()]);
  if (menu.step === undefined) menu.step = seats().length ? null : 'players';
  if (!steps.some(s => s[0] === menu.step)) menu.step = null;
  // One step of the menu. On a phone it is a numbered line saying what is chosen, which opens
  // to change it; on a computer every step is open under its heading (see style.css).
  const step = (id, body, below = '') => {
    const n = steps.findIndex(s => s[0] === id), [, name, brief, note] = steps[n], open = menu.step === id;
    return `<section class="step ${open ? 'open' : ''}" data-is="${id}">
      <button class="step-head" data-step="${id}" aria-expanded="${open}"><i>${n + 1}</i><span><small>${name}</small><b>${brief}</b>${
        note ? `<small>${note}</small>` : ''}</span><u>${open ? t('Done') : t('Change')}</u></button>
      <div class="step-body"><h2>${name}</h2>${body}</div>${below}</section>`;
  };
  const after = id => steps[steps.findIndex(s => s[0] === id) + 1];
  // A tournament going: the way back to it, with the match being played, or else its next one.
  const cup = currentTournament(), cupNext = cup && tourMarked(cup);
  const going = [
    match ? `<div class="resume-slot"><button class="start resume" data-act="resume"><span class="resume-main"><span class="resume-top"><span class="resume-dot" aria-hidden="true"></span><b>${t('Resume game in progress')}</b></span><small>${esc(resumeSummary(match))}</small></span><span class="resume-go" aria-hidden="true">›</span></button><button class="resume-close" data-act="quit" aria-label="${t('Quit game')}" title="${t('Quit game')}">✕</button></div>` : '',
    cup ? `<button class="start" data-act="tournament">${t('Back to the tournament: {name}', { name: esc(cup.name) })}${cupNext != null ? `, ${esc(slotTitle(cup, cupNext))}` : ''}</button>` : '',
    cupBarHtml(),
  ].join('');
  const gameCard = g => `<button class="game-card ${g.id === game.id ? 'on' : ''}" aria-pressed="${g.id === game.id}" data-game="${g.id}">
      ${sportIcon(g.id)}<b>${t(g.name)}</b><span>${t(g.blurb)}</span></button>`;
  const sportsDescription = t('Darts games inspired by sports from around the world.');
  const matchGames = GAMES.filter(g => g.kind === 'match');
  const sportGames = matchGames.filter(g => g.collection === 'world-of-sports')
    .sort((a, b) => t(a.name).localeCompare(t(b.name), localeFor()));
  const matchesBody = menu.gameGroup === 'world-of-sports'
    ? `<div class="game-group-heading"><button class="link" data-groupback="true">${t('‹ Back')}</button><h3 class="group">${t('World of Sports')}</h3></div>
      <div class="games">${sportGames.map(gameCard).join('')}</div>`
    : `<h3 class="group">${t('Matches')}</h3>
      <div class="games">${matchGames.filter(g => !g.collection).map(gameCard).join('')}
        <button class="game-card world-sports-card ${game.collection === 'world-of-sports' ? 'on' : ''}" aria-pressed="${game.collection === 'world-of-sports'}" data-gamegroup="world-of-sports">
        ${sportIcon('world-of-sports')}<b>${t('World of Sports')}</b><span>${sportsDescription}</span></button>
      </div>`;
  const trainingGames = GAMES.filter(g => g.kind === 'training');
  const favGames = trainingGames.filter(g => PRACTICE_FAVS.has(g.id));
  const otherGames = trainingGames.filter(g => !PRACTICE_FAVS.has(g.id));
  const arcadeGames = arcadeEnabled() ? GAMES.filter(g => g.kind === 'arcade') : [];
  const arcadeSection = arcadeGames.length
    ? `<h3 class="group">${t('Arcade')}</h3><div class="games">${arcadeGames.map(gameCard).join('')}</div>` : '';
  const practiceBody = `<h3 class="group">${t('Favourites')}</h3>
    <div class="games">${favGames.map(gameCard).join('')}</div>
    <h3 class="group">${t('All drills')}</h3>
    <div class="games">${otherGames.map(gameCard).join('')}</div>`;
  const showGameDetails = menu.gameGroup !== 'world-of-sports' || game.collection === 'world-of-sports';
  const gameDescription = activeTab === 'matches' && menu.gameGroup !== 'world-of-sports' && game.collection === 'world-of-sports'
    ? sportsDescription : t(game.blurb);
  // Keep the introduction with the selected game when the phone closes the grid.
  const intro = activeTab === 'matches' && menu.gameGroup === 'world-of-sports' && game.intro;
  const details = !showGameDetails ? '' : (intro
    ? `<div class="sport-intro" aria-live="polite"><h3>${esc(t(game.name))}</h3><p>${esc(t(intro[0]))}</p><p>${esc(t(intro[1], game.introValues?.(setup.opts)))}</p></div>`
    : `<p class="blurb muted small">${gameDescription}</p>`) + howToPlay(game);
  const pickBody = activeTab === 'modes'
    ? `<div class="modes-panel">
        <h3 class="group">${t('Structured modes')}</h3>
        <div class="modes-list">${tourLine()}${warmupHtml()}${careerLine()}</div>
      </div>`
    : step('game', activeTab === 'matches' ? matchesBody : activeTab === 'arcade' ? arcadeSection : practiceBody, details);
  const hasDetails = settings.warmupDarts || setup.players.some(id => setsOf(id).length > 1);
  // The box for a new player and the chip that opens it: first in line, or (easierStart off) the last.
  const easier = easierStartEnabled();
  const addBox = roster.adding || !players.length ? newPlayerRow() : '';
  const addChip = players.length && !roster.adding ? `<button class="chip ghost" data-act="newplayer">${easier ? t('+ Add a player') : t('+ Local')}</button>` : '';
  $app.innerHTML = `<div class="page">
    ${pageHead('home')}
    ${account.guest ? `<p class="guestnote muted small">${t('Your games are kept on this device only. {signin} to keep them and see your stats.',
      { signin: `<button class="link" data-act="guest-signin">${t('Sign in')}</button>` })}</p>` : ''}
    <div class="home-body ${activeTab === 'modes' ? 'modes-active' : ''}" data-list="${esc(list)}" data-game-id="${game.id}"${scrollColumns ? ' data-scroll-columns' : ''}>
    ${going ? `<div class="inprogress-bar"><h2>${t('In progress')}</h2><div class="inprogress">${going}</div></div>` : ''}
    <div class="home-tabs" role="tablist" aria-label="${esc(t('Play modes'))}">
      <button role="tab" aria-selected="${activeTab === 'matches'}" class="${activeTab === 'matches' ? 'on' : ''}" data-hometab="matches">${t('Matches')}</button>
      <button role="tab" aria-selected="${activeTab === 'practice'}" class="${activeTab === 'practice' ? 'on' : ''}" data-hometab="practice">${t('Practice')}</button>
      ${arcadeGames.length ? `<button role="tab" aria-selected="${activeTab === 'arcade'}" class="${activeTab === 'arcade' ? 'on' : ''}" data-hometab="arcade">${t('Arcade')}</button>` : ''}
      ${hasModesTab ? `<button role="tab" aria-selected="${activeTab === 'modes'}" class="${activeTab === 'modes' ? 'on' : ''}" data-hometab="modes">${modesTabLabel}</button>` : ''}
    </div>
    <div class="pick ${menu.rulesOpen ? 'rules-on' : ''}">
      ${pickBody}
    </div>
    ${activeTab !== 'modes' && showGameDetails ? `<div class="setup">
    ${game.options.some(visibleOption) ? step('options', `${setupOptions(game)}
    <button class="step-next" data-step="${after('options')[0]}">${t('Next: {step}', { step: getLang() === 'en' ? after('options')[1].toLowerCase() : after('options')[1] })}</button>`) : ''}
    ${step('players', `${supportsTeams(game.id) ? `<div class="choices team-format">
      <button data-format="individual" aria-pressed="${!doubles}" class="${doubles ? '' : 'on'}">${t('Individual')}</button>
      <button data-format="teams" aria-pressed="${doubles}" class="${doubles ? 'on' : ''}">${t('Teams · 2 v 2')}</button></div>` : ''}
    ${easier ? addBox : ''}
    <div class="row player-add-row" ${doubles && seats().length === 4 ? 'hidden' : ''}>${easier ? addChip : ''}${players.filter(p => !seats().includes(p.id)).map(p =>
      `<button class="chip" data-pick="${p.id}" ${doubles && seats().length >= 4 ? 'disabled' : ''}>${flagHtml(p.id)}${esc(p.name)}</button>`).join('')}${
      multiBots(setup) ? multiBotChip() : game.bot && !seats().includes(BOT) ? botChip() : ''
    }${easier ? '' : addChip}</div>
    ${doubles ? teamPicker() : seats().length ? `<div class="picked-players">${seats().map((id, i) => pickedPlayer(id, i)).join('')}</div>`
      : `<p class="muted">${t('Add a player to get started.')}</p>`}
    ${botNote(game)}
    ${multiBots(setup) && !doubles ? `<p class="muted small">${t('Each bot has its own level. New bots start at level {level}.', { level: botAt().level })}</p>` : ''}
    ${!doubles && seats().length ? `<p class="muted small">${t('Tap who is playing, in throwing order. With two or more, Start asks who throws first.')}</p>` : ''}
    <button class="details-toggle" data-act="homedetails" aria-expanded="${menu.detailsOpen || hasDetails && menu.detailsOpen}">
      ${menu.detailsOpen ? '▾' : '▸'} ${t('Warm-up darts &amp; dart sets')}
    </button>
    ${menu.detailsOpen ? `<div class="details-panel">
      <button class="switchtick warmup-opt" role="switch" aria-checked="${!!settings.warmupDarts}" data-act="warmup-toggle"><span>${t('Throw 9 warm-up darts before the match')}</span><i class="switch"></i></button>
      ${dartsRows()}
    </div>` : ''}${easier ? '' : addBox}`)}
    ${howToPlay(game, 'how-phone')}
    <span class="spacer"></span>
    ${start}
    </div>` : ''}
    </div>
    ${activeTab !== 'modes' && showGameDetails ? `<div class="startbar">${start}</div>` : ''}
    ${pageFoot('home')}
  </div>`;
  document.querySelector('.home-body').scrollTop = scrolled;
  if (pickScroll) document.querySelector('.home-body > .pick').scrollTop = pickScroll;
  if (setupScroll && showGameDetails) document.querySelector('.home-body > .setup').scrollTop = setupScroll;
  if (menu.sportPicked && intro) {
    const story = document.querySelector('.sport-intro');
    if (document.querySelector('.pick .step-head')?.offsetParent) {
      const body = document.querySelector('.home-body');
      const selection = document.querySelector('.pick');
      (selection.offsetHeight <= body.clientHeight ? selection : story)?.scrollIntoView({ block: 'start' });
    }
  }
  else if (menu.stepMoved) document.querySelector('.step.open')?.scrollIntoView({ block: 'nearest' });
  menu.sportPicked = false;
  // The rules open at the foot of a phone's menu, which may be off the screen: up to their heading.
  const how = menu.rulesMoved && menu.rulesOpen && document.querySelector('.how-phone');
  if (how?.offsetParent) how.scrollIntoView({ block: 'start' });
  menu.stepMoved = menu.rulesMoved = false;
  refreshStatus();
  showTotals();
  loadTotals();
  loadAverages();
  fit();
  if (roster.adding) document.getElementById('newplayer')?.focus();
  if (roster.naming) document.getElementById('guestname')?.select();
}
// "How to play" the chosen game, opened on the menu like an option's "?". The rules are
// web/rules.html's section for the game (its id), read once and kept, so the page and the
// menu say the same thing and it works offline (sw.js keeps the page).
export function loadRules() {
  if (menu.rules) return;
  menu.rules = fetch('rules.html').then(r => (r.ok ? r.text() : Promise.reject())).then(html => {
    const doc = new DOMParser().parseFromString(html, 'text/html'), got = {};
    for (const sec of doc.querySelectorAll('main section[id]')) {
      sec.querySelector('h2')?.remove();  // the menu already names the game
      for (const a of sec.querySelectorAll('a')) a.replaceWith(...a.childNodes);  // nothing that leads off the menu
      got[sec.id] = sec.innerHTML;
    }
    return got;
  }, () => ({})).then(got => { menu.rules = got; if (screen === 'home' && menu.rulesOpen) { menu.rulesMoved = true; renderHome(); } });
}
// Only a page that didn't come is a matter of being online; a page without this game has no rules to wait for.
export const noRulesHtml = game => `<p class="muted">${Object.keys(menu.rules ?? {}).length
  ? t('There are no written rules for {game} yet.', { game: esc(t(game.name)) })
  : t('The rules couldn\'t be loaded. Try again when you are back online.')}</p>`;
// On a computer it is under the game's blurb, and open it takes the place of the games (the menu
// there doesn't scroll, so they would squeeze it all smaller): the way back to them is beside its
// heading. On a phone, where the menu scrolls and the blurb is hidden, it is above Start.
function howToPlay(game, where = '') {
  const title = t('How to play {game}', { game: esc(t(game.name)) });
  if (!menu.rulesOpen) return `<div class="how ${where}"><button class="link" data-act="rules" aria-expanded="false">${title}</button></div>`;
  const reference = rulesHtml(game.id)
    ?? (menu.rules instanceof Promise ? `<p class="muted">${t('Loading the rules…')}</p>`
    : menu.rules?.[game.id] ?? noRulesHtml(game));
  const opts = teamSetup(setup) ? { ...startOpts(), teams: true, teamMode: setup.teamModes?.[game.id],
    balancedAmbrose: setup.balancedAmbrose } : setup.opts;
  const body = game.collection === 'world-of-sports' ? sportRules(game, opts, null, reference) : reference;
  return `<div class="how open ${where}"><div class="how-head"><h3>${title}</h3>
      <button class="link" data-act="rules" aria-expanded="true">${where ? t('Hide the rules') : t('Back to the games')}</button></div>
    <div class="rules-box">${body}</div></div>`;
}
// Tournament, which is not one of the games. On a computer it is at the end of the "Matches" line, in the room
// beside that heading: the menu there is laid out to fit one screen, and a line of its own would squeeze it all
// smaller (style.css, .pick .tourline). On a phone (where: 'tour-phone'), where the menu scrolls, it is a line
// of its own under the steps. Neither is drawn while TOURNAMENT_ON_MENU is off.
const tourLine = (where = '') => (TOURNAMENT_ON_MENU ? `<button class="tourline ${where}" data-act="tournament" title="${esc(t('A knockout for 3 to 16 players, people and bots'))}"><b>${t('Tournament')}</b>
  <span>${t('A knockout for 3 to 16 players, people and bots')}</span>${modeGo(t('Open'))}</button>` : '');
// What tapping a row of the Modes tab does, said at its end.
const modeGo = label => `<em class="mode-go">${label} <i aria-hidden="true">›</i></em>`;
const careerLine = (where = '') => {
  if (!careerEnabled()) return '';
  const pid = setup.players?.[0] ?? players[0]?.id;
  const c = pid != null ? settings.careers?.[pid] : null;
  const sub = c ? t('{tier} · Season {season}', { tier: t(tierByIndex(c.tier).name), season: c.season }) : t('Climb 5 tiers against 30 AI pros');
  return `<button class="tourline careerlink ${where}" data-act="career" title="${esc(sub)}"><b>${t('Career')}</b><span>${esc(sub)}</span>${modeGo(t('Open'))}</button>`;
};
function warmupHtml() {
  if (!players.length) return '';
  const { days, doneToday } = practiceStreak(store);
  const badge = days ? `${t('{days}-day streak', { days })}${doneToday ? ' ✓' : ''}` : t('Start your streak');
  const chain = WARMUP_STEPS.map(s => t(s.short)).join(' → ');
  return `<button class="warmup" data-act="warmup">
    <span><b>${t('Daily warm-up')}</b><small>${chain}</small></span>
    <span class="streak ${days ? 'lit' : ''}">${badge}</span>
    ${modeGo(t('Start game'))}
  </button>`;
}
function visibleOption(o) {
  if (o.feature && !featureOn(o.feature)) return false;
  return !o.visible || o.visible(teamSetup(setup) && setup.gameId === 'golf'
    ? { ...setup.opts, teams: true, teamMode: setup.teamModes?.golf } : setup.opts);
}

function setupOptions(game) {
  const rows = options => options.map(o => `<div class="opt"><span>${o.help ? optLabelHelp(o) : t(o.label)}</span>${o.choices ? `<div class="choices" role="group" aria-label="${esc(t(o.label))}">${o.choices.filter(([v]) => !o.allowed || o.allowed(v, setup.opts)).map(([v, l]) =>
      `<button class="${setup.opts[o.key] === v ? 'on' : ''}" aria-pressed="${setup.opts[o.key] === v}" data-opt="${o.key}" data-val="${esc(JSON.stringify(v))}"${
        o.help ? ` title="${esc(o.help(v, { ...setup.opts, [o.key]: v }))}"` : ''}>${t(l)}</button>`).join('')}</div>`
      : stepper(o)}</div>`).join('');
  const options = game.options.filter(visibleOption);
  if (!game.options.some(o => o.house)) return rows(options);
  const house = options.filter(o => o.house);
  const preset = game.houseDefaults?.(setup.opts);
  const changed = house.filter(o => setup.opts[o.key] !== (preset?.[o.key] ?? o.default)).length;
  const open = menu.houseGame === game.id;
  const mode = teamSetup(setup) && setup.teamModes?.[game.id];
  const standard = (!mode || mode === teamModes(game.id)[0]?.[0]) && options.every(o => setup.opts[o.key] === o.default);
  const guide = game.setupGuide?.(setup.opts) ?? scoringGuide(game.id, { ...startOpts(), teamMode: mode });
  return `<div class="sports-options">
    <div class="sports-reset"><span role="status">${standard ? t('Default rules') : t('Custom rules')}</span>
      <button class="chip" data-act="reset-sport">${t('Reset defaults')}</button></div>
    <p class="muted">${esc(guide)}</p>
    ${rows(options.filter(o => !o.house))}
    ${house.length ? `<button class="chip" data-act="house-rules" aria-expanded="${open}">${open ? '▾' : '▸'} ${t('House rules')}${changed ? ' (' + changed + ')' : ''}</button>` : ''}
    ${house.length && open ? '<div class="house-options">' + rows(house) + '</div>' : ''}
  </div>`;
}

// An option's name with its "?" after it, kept on a line with the name's last word. Open, the "?" has
// a small popover under the name saying what the chosen setting means.
function optLabelHelp(o) {
  const lbl = t(o.label);
  const cut = lbl.lastIndexOf(' ') + 1;
  const open = menu.optHelp === o.key;
  return `${lbl.slice(0, cut)}<span class="nowrap">${lbl.slice(cut)}<button class="opt-q"
    data-opthelp="${o.key}" aria-label="${esc(t('What does {label} mean?', { label: lbl }))}" aria-expanded="${open}" ${open ? 'aria-describedby="opt-pop"' : ''}>?</button></span>${
    open ? `<span class="opt-help opt-pop" role="tooltip" id="opt-pop">${esc(o.help(setup.opts[o.key], setup.opts))}</span>` : ''}`;
}
// The popover goes on Escape or a tap anywhere else (a second tap on its "?" is app.js's). Taken off the
// page where it is, not by drawing the menu again, so that whatever was tapped is left to act. Returns its "?".
function closeHelp() {
  menu.optHelp = null;
  const q = document.querySelector('.opt-q[aria-expanded="true"]');
  document.querySelector('.opt-pop')?.remove();
  q?.setAttribute('aria-expanded', 'false');
  q?.removeAttribute('aria-describedby');
  return q;
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && menu.optHelp && screen === 'home') { e.preventDefault(); closeHelp()?.focus(); }
});
document.addEventListener('click', e => {
  if (menu.optHelp && !e.target.closest?.('.opt-pop, [data-opthelp]')) closeHelp();
});
// A step's line on a phone: what is chosen in it, in a few words.
// An option says its own with `brief` (nothing at all, to be left out); one that doesn't is
// its name and what is chosen.
function optsBrief(game) {
  return game.options.map(o => {
    const v = setup.opts[o.key];
    if (!visibleOption(o) || (o.house && v === o.default)) return null;
    if (o.brief) return o.brief(v, setup.opts);
    return `${t(o.label)}: ${o.choices ? t(o.choices.find(c => c[0] === v)[1]) : v}`;
  }).filter(Boolean).join(' · ');
}
// Who is playing, in the order they will throw.
function playersBrief() {
  if (!seats().length) return players.length ? t('Choose who is playing') : t('Add a player');
  const names = seats().map(id => botSeatName(id) ?? nameOf(id));
  if (teamSetup(setup) && names.length === 4) return esc(names.slice(0, 2).join(' & ') + ' v ' + names.slice(2).join(' & '));
  return esc(names.join(', '));
}
function teamPicker() {
  const ids = seats();
  const slots = teamSlots(setup);
  const sides = [0, 1].map(side => {
    const start = side * 2;
    const members = slots.slice(start, start + 2).map((id, i) => {
      const pos = start + i;
      return `<div class="team-slot" data-position="${pos}">${id == null
        ? `<button class="empty-seat" data-team-slot="${pos}" aria-pressed="${menu.teamSlot === pos}">+ ${t('Empty slot')}</button>`
        : pickedPlayer(id, pos, true)}</div>`;
    });
    return `<section class="team-box side-${side}" aria-label="${esc(teamName(side, setup))}"><input class="team-title" data-team-name="${side}" maxlength="16" aria-label="${esc(teamName(side))}"
        value="${esc(setup.teamNames?.[side] ?? '')}" placeholder="${esc(teamName(side))}">
      <div class="picked-players">${members.join('')}</div></section>`;
  }).join('');
  const shuffle = ids.length === 4 ? `<button class="chip ghost" data-act="shuffle-teams">${t('Shuffle teams')}</button>` : '';
  const hint = menu.teamSlot != null && slots[menu.teamSlot] == null
    ? t('Choose a player or add a bot for this spot.')
    : t('Drag a player or tap two positions to move or swap.');
  const fill = ids.length && ids.length < 4 ? `<button class="chip" data-act="fill-team">${t('Fill empty places with bots')}</button>` : '';
  const modes = teamModes(setup.gameId);
  const mode = setup.teamModes?.[setup.gameId] ?? modes[0]?.[0];
  const choices = modes.length ? `<div class="choices team-modes">${modes.map(([value, label]) =>
    `<button data-team-mode="${value}" class="${mode === value ? 'on' : ''}" aria-pressed="${mode === value}">${label}</button>`).join('')}</div>` : '';
  const balance = mode === 'ambrose' ? `<div class="small">${t('Minimum contributions')}</div>
    <div class="choices team-modes">${[false, true].map(value =>
      `<button data-ambrose-balance="${value}" class="${!!setup.balancedAmbrose === value ? 'on' : ''}" aria-pressed="${!!setup.balancedAmbrose === value}">${value ? t('Balanced') : t('Off')}</button>`).join('')}</div>` : '';
  const reset = setup.gameId === 'aussie-rules' && mode !== 'alternate'
    ? `<button class="chip" data-act="reset-sport">${t('Reset defaults')}</button>` : '';
  return `${choices}${reset}${balance}<p class="muted small">${esc(teamRule(setup.gameId, mode, setup.balancedAmbrose))}</p>
    <p class="small muted" role="status">${hint}</p><div class="team-pairs">${sides}</div>${fill}${shuffle}${ids.slice(4).map((id, i) => pickedPlayer(id, i)).join('')}`;
}
function multiBotChip() {
  return `<button class="chip ghost" data-act="addbot" ${seats().length >= (teamSetup(setup) ? 4 : MAX_PLAYERS) ? 'disabled' : ''}>${t('+ Bot')}</button>`;
}
// The computer, among the players to tap (in a game it can play), and once it is playing, how good it is.
function botChip() {
  return `<button class="chip ghost" data-pick="${BOT}" title="${esc(t('Play against the computer'))}">${t('+ Bot')}</button>`;
}
function pickedPlayer(id, i, team = false) {
  const bot = isBotId(id), name = botSeatName(id) ?? nameOf(id);
  const country = !bot && countriesFor().find(([code]) => code === flagCode(id));
  const average = !bot && onX01() ? averages[id] : null;
  const self = !team && isGuestSelf(id);
  if (self && roster.naming) return `<div class="picked-player"><div class="guest-name"><div class="player-row">
      <input type="text" id="guestname" value="${esc(name)}" maxlength="16" autocomplete="off" enterkeyhint="done" aria-label="${esc(t('Your name'))}" ${roster.formError ? 'aria-invalid="true" aria-describedby="guestname-error"' : ''}>
      <button data-act="guest-name-save">${t('Save')}</button></div>
    ${roster.formError ? `<p class="warn" id="guestname-error" role="alert">${esc(roster.formError)}</p>` : ''}</div></div>`;
  const meta = [
    self ? t('you, tap to rename') : '',
    country ? esc(country[2]) : '',
    average == null ? '' : `${t('501 average')}: ${average.toFixed(1)}`,
  ].filter(Boolean);
  const details = meta.length ? `<small class="picked-player-meta">${meta.join('<span aria-hidden="true"> · </span>')}</small>` : '';
  const controls = isBotSeat(id) ? botControls(id) : id === BOT ? botControls(id) : '';
  const content = `<span><b>${bot ? '' : flagHtml(id)}${esc(name)}</b>${details}</span>`;
  return `<div class="picked-player">
    ${team
      ? `<button class="picked-player-main team-grip" data-team-slot="${i}" aria-pressed="${menu.teamSlot === i}"><span aria-hidden="true">⠿</span>${content}</button>`
      : self ? `<button class="picked-player-main guest-self" data-act="guest-name"><i class="picked-order">${i + 1}</i>${content}</button>`
      : `<div class="picked-player-main"><i class="picked-order">${i + 1}</i>${content}</div>`}
    <div class="picked-player-actions">${controls}<button class="picked-remove ghost" data-pick="${esc(id)}"
      aria-label="${esc(t('Remove {name}', { name }))}" title="${esc(t('Remove {name}', { name }))}">×</button></div>
  </div>`;
}
function botControls(id) {
  if (isBotSeat(id)) {
    const { level } = botSeatInfo(id);
    return `<div class="choices stepper picked-level">
      <button data-botseatlevel="${esc(id)}" data-step="-1" aria-label="${esc(`${t('Bot {level}', { level })}: ${t('Easier')}`)}" ${level <= 1 ? 'disabled' : ''}>−</button>
      <b>${level}</b><button data-botseatlevel="${esc(id)}" data-step="1" aria-label="${esc(`${t('Bot {level}', { level })}: ${t('Harder')}`)}" ${level >= LEVELS.length ? 'disabled' : ''}>+</button></div>`;
  }
  if (id !== BOT) return '';
  const b = botAt();
  return `<div class="choices stepper picked-level">
      <button data-botlevel="-1" aria-label="${esc(`${t('Bot {level}', { level: b.level })}: ${t('Easier')}`)}" ${b.level <= 1 ? 'disabled' : ''}>−</button>
      <b>${b.level}</b><button data-botlevel="1" aria-label="${esc(`${t('Bot {level}', { level: b.level })}: ${t('Harder')}`)}" ${b.level >= LEVELS.length ? 'disabled' : ''}>+</button></div>`;
}
function botNote(game) {
  if (multiBots(setup)) return '';
  if (!seats().includes(BOT)) return '';
  const b = botAt();
  return `<p class="muted small">${t('Level {level} of {total}: the computer averages about {avg} and hits about {pct}% of its darts at a double.', {
      level: b.level, total: LEVELS.length, avg: b.average, pct: Math.round(b.checkout * 100),
    })}${suggestionNote(b)}</p>`;
}
// Each player's 501 average, so it can identify their skill in any game. {player id: three-dart
// average, or null with no 501 legs}, from the same history and calculation as stats.js, asked for
// when the menu is drawn and again once a game has gone in. Kept only while the app is open.
let averages = {};
export const avgAsked = new Map();  // player id -> when theirs was last asked for
const AVG_FRESH = 60000;
const onX01 = () => setup.gameId === 'x01';
export function loadAverages() {
  for (const id of seats()) {
    if (typeof id !== 'number' || id <= 0 || isBotId(id) || Date.now() - (avgAsked.get(id) ?? 0) < AVG_FRESH) continue;
    avgAsked.set(id, Date.now());
    loadStats(statsPath(id, 'x01'), connected ? 10000 : 2500).then(st => {
      const average = x01Stats(st.matches ?? [], 501)?.average ?? null;
      if (averages[id] === average) return;
      averages = { ...averages, [id]: average };
      if (screen === 'home') redraw(renderHome);
    }, () => { avgAsked.delete(id); });  // no answer and no copy: ask again the next time
  }
}
// The people down to play whose average is known: [[name, average]].
const averaged = () => onX01() ? seats().filter(id => id !== BOT && averages[id] != null).map(id => [nameOf(id), averages[id]]) : [];
// Said quietly under the players (and on a phone, on the players' line of the menu).
function averagesLine() {
  const got = averaged();
  if (!got.length) return '';
  return got.length === 1 ? t("{name}'s 501 average: {avg}", { name: esc(got[0][0]), avg: got[0][1].toFixed(1) })
    : t('501 averages: {list}', { list: got.map(([name, a]) => `${esc(name)} ${a.toFixed(1)}`).join(' · ') });
}
// The level that suits who is playing: {level, average, whose}, or null when nobody's average is
// known. With more than one person playing it goes by their averages taken together.
function botSuggestion() {
  const got = averaged();
  if (!got.length) return null;
  const average = got.reduce((t, [, a]) => t + a, 0) / got.length;
  const whose = got.length === 1
    ? t("{name}'s 501 average of {avg}", { name: esc(got[0][0]), avg: average.toFixed(1) })
    : t("the players' 501 average of {avg}", { avg: average.toFixed(1) });
  return { level: levelFor(average).level, average, whose };
}
// The bot's level follows the suggestion (setup.botAuto) until the level is set by hand, and
// again once the suggestion is taken up. A level chosen before there were suggestions was
// chosen by hand; someone who has never set one starts off following.
const botFollows = () => setup.botAuto ?? setup.bot == null;
export function followSuggestion() {
  const s = botSuggestion();
  if (s && botFollows()) { setup.bot = s.level; setup.botAuto = true; }
}
function suggestionNote(b) {
  const s = botSuggestion();
  if (!s) return '';
  if (s.level === b.level) return t(botFollows() ? ' Picked to suit {whose}.' : ' It is the level to suit {whose}.', { whose: s.whose });
  return `${t(' Level {level} would suit {whose}.', { level: s.level, whose: s.whose })} <button class="link" data-act="botsuggest">${t('Use level {level}', { level: s.level })}</button>`;
}

// Which darts each player is throwing: a line for each one playing who has more than one set
// (with one set, or none, there is nothing to choose). Then the way to the players' cards in
// the settings, where names and darts are changed.
function dartsRows() {
  return `${setup.players.filter(id => setsOf(id).length > 1).map(id => `<div class="opt"><span>${t("{name}'s darts", { name: esc(nameOf(id)) })}</span>
    <div class="row">${setsOf(id).map(d => `<button class="chip ${dartsFor(id) === d.id ? 'on' : ''}" aria-pressed="${dartsFor(id) === d.id}" data-usedarts="${id}" data-set="${esc(d.id)}">${
      esc(d.name)}${d.grams != null ? ` <span class="muted">${grams(d.grams)}</span>` : ''}</button>`).join('')}</div></div>`).join('')}
    <p class="muted small"><button class="link" data-act="manageplayers">${t('Edit players and darts')}</button></p>`;
}
// An option that is a number rather than one of a few choices: − and + either side of it.
// When `zero` is set (e.g. 'Unlimited'), the middle is an editable number field so any figure can be typed.
function stepper(o) {
  const v = setup.opts[o.key], by = o.step ?? 1;
  const zeroLbl = o.zero ? t(o.zero) : '';
  const mid = o.zero
    ? `<input class="opt-num" type="number" inputmode="numeric" min="${o.min}" max="${o.max}" placeholder="${esc(zeroLbl)}" value="${v || ''}" data-optnum="${o.key}" aria-label="${esc(t(o.label))}">`
    : `<b>${v}</b>`;
  return `<div class="choices stepper"><button data-opt="${o.key}" data-step="${-by}" aria-label="${esc(`${t(o.label)}, ${v || zeroLbl || v}: ${t('Fewer')}`)}" ${v <= o.min ? 'disabled' : ''}>−</button>
    ${mid}<button data-opt="${o.key}" data-step="${by}" aria-label="${esc(`${t(o.label)}, ${v || zeroLbl || v}: ${t('More')}`)}" ${v >= o.max ? 'disabled' : ''}>+</button></div>`;
}
// Only the chosen game's own options go into a match, not ones left over from another game.
export const startOpts = () => Object.fromEntries(gameById(setup.gameId).options.map(o => [o.key, !visibleOption(o) ? o.default : setup.opts[o.key]]));
function resumeSummary(m) {
  const g = gameById(m.gameId);
  const title = m.gameId === 'x01' ? `${m.opts?.start ?? 501}` : (g ? t(g.name) : m.gameId);
  const sep = m.players.length === 2 ? ' v ' : ', ';
  return `${title} · ${m.players.join(sep)}`;
}
// The corner of the menu, the way an app shows its version number: every dart on record, and how many
// problem reports have been saved (with what share of the darts that is).
function showTotals() {
  const box = document.getElementById('totals');
  if (!box || screen !== 'home') return;
  const n = v => v.toLocaleString(localeFor());
  const { darts, reports } = totals ?? {};
  box.textContent = totals ? `${tp(darts, '{n} dart thrown', '{n} darts thrown', { n: n(darts) })} · ${tp(reports, '{n} report', '{n} reports', { n: n(reports) })}${
    darts ? ` (${pct(reports, darts)})` : ''}` : '';
}
let totalsAsked = 0;
export async function loadTotals() {
  const asked = ++totalsAsked;
  try {
    const t = await api('/totals', 'GET', undefined, 4000);
    if (asked !== totalsAsked) return;
    setTotals(t);
    showTotals();
  } catch { /* no server: the last figures stay */ }
}
