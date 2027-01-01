// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The parts of the app that are switched on by the server (screens/home.js, featureOn): online play
// with its tournaments and leagues, and Career. With them off nobody needs their code, so it is fetched
// only when the switch is on, or when an address, a link or a saved match asks for it (app.js, withParts).
// The always-loaded modules take these names from here, never from the screens themselves: an import
// of one of those screens in app.js, or in a module it starts with, would fetch the whole part again.
//
// Until its part is here, each name below is a stand-in: something to do fetches the part and
// then does it, something to draw is empty, and something to ask says no. Then it is the real one.
const PARTS = {
  online: () => Promise.all([
    import('./screens/online.js'), import('./screens/onlinetour.js'), import('./screens/leagues.js'), import('./screens/leagueroom.js'),
    import('./screens/invites.js'), import('./screens/reportplayer.js'), import('./screens/onlinesafety.js'), import('./screens/bulloff.js'), import('./screens/invited.js'), import('./screens/findmatch.js'),
  ]).then(([online, tour, leagues, leagueroom, invites, report, safety, bulloff, invited, find]) => {
    ({ friendsChanged, inputBadgeLabel, onlineAct, onlineKeydown, onlineView, openOnline, refreshCallStrip, renderOnline, showInviteDeclined, showOnlineInvite } = online);
    ({ cupAct, cupBarHtml, cupCardHtml, cupNews, cupReady, cupView, loadCupNews, openCups, renderCups } = tour);
    ({ closeLeagues, leagueAct, leagueCardHtml, leagueEvent, leagueNews, leagueView, loadLeagueNews, openLeagues, renderLeagues } = leagues);
    ({ askStopCamera, leagueBannerHtml, leagueHolds, leagueOver } = leagueroom);
    ({ openInvites, refreshInvites } = invites);
    ({ closePlayerReport, openPlayerReport, reportCheatingButton, reportEndedButton, reportMessageButton, reportPlayerButton, roomEnded } = report);
    ({ agreeRules, blockFoundButton, blockPlayerButton, closeBlock, closeSafety, openBlock, openSafety, safetyButton } = safety);
    ({ bulloffDart, bulloffEnd, bulloffHolding, bulloffLive, bulloffRefused, bulloffRoom, bulloffShowing, holdBullResult, inBull } = bulloff);
    ({ inviteClosed } = invited);
    ({ findAct, findConnected, findLine, findNews, findPill, findSignedOut, foundUp, giveStars, notAgain, randomOver, rateHtml, searching } = find);
  }),
  career: () => import('./screens/career.js').then(career => {
    ({
      careerAct, careerRemapped, careerResultHtml, careerView, onCareerUndone, onCareerWon, openCareer, renderCareer,
      opponentCough, opponentCoughed, opponentGap, opponentIntro, opponentMayCough, opponentReacts, opponentSpoke,
    } = career);
  }),
};
const here = new Set(), coming = {}, failed = {}, told = new Set();
const AGAIN = 10000;  // ms before a part that could not be fetched is asked for again by a screen being drawn

// Fetch a part. Resolves to whether it is here; one that could not be fetched is asked for again next time.
function loadPart(part) {
  if (here.has(part)) return Promise.resolve(true);
  return coming[part] ??= PARTS[part]().then(() => {
    here.add(part);
    for (const fn of told) fn(part);
    return true;
  }).catch(() => { failed[part] = Date.now(); return false; }).finally(() => { delete coming[part]; });
}
// Whether a part is here. Asked for one that isn't, it is fetched, and onPart says when it has come.
export function partHere(part) {
  if (!here.has(part) && !(Date.now() - failed[part] < AGAIN)) loadPart(part);
  return here.has(part);
}
// What to wait for before these parts can be used: null when they are here already.
export function partsReady(parts) {
  const due = parts.filter(part => !here.has(part));
  return due.length ? Promise.all(due.map(loadPart)).then(got => got.every(Boolean)) : null;
}
export const onPart = fn => { told.add(fn); };

const no = () => false, nothing = () => {}, blank = () => '';

// What a link opens, which needs no Online gate. (Asked before the part that draws it is fetched.)
export const linkView = view => view === 'join' || view === 'one';

// ---------- online play (screens/online.js, invites.js, invited.js, reportplayer.js, onlinesafety.js) ----------
export let onlineView = {};
export let openOnline = (...args) => loadPart('online').then(ok => ok && openOnline(...args));
export let renderOnline = () => loadPart('online').then(ok => ok && renderOnline());
export let onlineAct = (...args) => loadPart('online').then(ok => ok && onlineAct(...args));
export let onlineKeydown = nothing;
export let friendsChanged = no;
export let inputBadgeLabel = blank;
export let refreshCallStrip = nothing;
export let showOnlineInvite = invite => loadPart('online').then(ok => ok && showOnlineInvite(invite));
export let showInviteDeclined = nothing;
export let openInvites = from => loadPart('online').then(ok => ok && openInvites(from));
export let refreshInvites = nothing;
export let inviteClosed = no;
export let openPlayerReport = nothing, closePlayerReport = nothing, reportPlayerButton = blank, reportMessageButton = blank, reportEndedButton = blank, reportCheatingButton = blank;
export let roomEnded = (...args) => { loadPart('online').then(ok => ok && roomEnded(...args)); };
export let agreeRules = nothing, openBlock = nothing, closeBlock = nothing, blockPlayerButton = blank, blockFoundButton = blank;
export let openSafety = nothing, closeSafety = nothing, safetyButton = blank;

// ---------- find a match (screens/findmatch.js) ----------
export let findAct = nothing, findConnected = nothing, findNews = nothing, findSignedOut = nothing, giveStars = nothing, randomOver = nothing;
export let findLine = blank, findPill = blank, rateHtml = blank;
export let searching = no, foundUp = no, notAgain = no;

// ---------- the throw-off for the bull in a room (screens/bulloff.js) ----------
export let bulloffDart = nothing, bulloffEnd = nothing, bulloffRefused = nothing, bulloffRoom = nothing, holdBullResult = nothing;
export let bulloffHolding = no, bulloffLive = no, bulloffShowing = no;
export let inBull = no;

// ---------- online tournaments (screens/onlinetour.js) ----------
export let cupView = { on: false };
export let openCups = at => loadPart('online').then(ok => ok && openCups(at));
export let renderCups = no;
export let cupAct = nothing;
export let cupNews = () => [], loadCupNews = no;
export let cupBarHtml = blank, cupCardHtml = blank;
export let cupReady = msg => loadPart('online').then(ok => ok && cupReady(msg));

// ---------- online leagues (screens/leagues.js, leagueroom.js) ----------
export let leagueView = { on: false };
export let openLeagues = at => loadPart('online').then(ok => ok && openLeagues(at));
export let closeLeagues = nothing, loadLeagueNews = nothing, leagueEvent = nothing;
export let renderLeagues = no;
export let leagueAct = nothing;
export let leagueNews = () => [];
export let leagueCardHtml = blank, leagueBannerHtml = blank;
export let leagueHolds = no, askStopCamera = no;
export let leagueOver = () => ({});

// ---------- Career (screens/career.js) ----------
// (its results are kept whatever the switch says: a career match won before the part is here is recorded when it comes)
export let careerView = {};
export let openCareer = (...args) => loadPart('career').then(ok => ok && openCareer(...args));
export let renderCareer = () => loadPart('career').then(ok => ok && renderCareer());
export let careerAct = nothing;
export let careerRemapped = remapped => { if (remapped.length) loadPart('career').then(ok => ok && careerRemapped(remapped)); };
export let onCareerWon = match => loadPart('career').then(ok => ok && onCareerWon(match));
export let onCareerUndone = match => loadPart('career').then(ok => ok && onCareerUndone(match));
export let careerResultHtml = blank;
// ... and the opponent across the oche: what they say, and how long they take over a dart (opponents.js)
export let opponentCough = nothing, opponentCoughed = nothing, opponentGap = nothing, opponentIntro = nothing, opponentReacts = nothing, opponentSpoke = nothing;
export let opponentMayCough = no;
