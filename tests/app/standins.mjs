// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What web/app.js is given in place of everything it imports but its own rules and the
// data layer (hooks.mjs). A name written out here is that; any other is made up as it
// is asked for: something that can be called, does nothing, and notes that it was.

// Everything a stand-in was asked to do, in order: [its name, ...what it was given].
export const calls = [];
// Those of them by one name: what each was given.
export const asked = name => calls.filter(c => c[0] === name).map(c => c.slice(1));
const kept = {};
export const made = name => (kept[name] ??= (...args) => { calls.push([name, ...args]); });

// ---------- the server ----------
// answer(path, method, body): what the server says. A test puts its own in; `down`, nothing is reached.
export const server = { down: false, answer: () => { throw new Error('no server'); }, calls: [] };
// (web/api.js) The app asks for '/api' + path.
export async function request(fetchFn, url, method = 'GET', body) {
  if (server.down) throw new TypeError('Failed to fetch');
  server.calls.push(`${method} ${url}`);
  return server.answer(url.replace(/^\/api/, ''), method, body);
}

// ---------- the app's other parts ----------
export const wired = {};  // what the app gave its account and its online client to call back
export const createAccount = given => { wired.account = given; return { hosted: false, account: null, known: true, features: [], setFeatures() {}, locked: false, undecided: false, load: async () => {}, expired() {} }; };
export const createTracker = () => ({ track() {}, flush() {} });
export const createUpdater = () => ({ running() {}, seen() {}, check() {} });
export const said = [];
export const createVoice = () => ({ say: text => { said.push(text); }, unlock() {}, choose() {}, setLang() {}, list: () => [] });
export const createSpeech = () => ({
  supported: () => false, active: () => false, listening: () => false,
  start: () => false, stop() {}, toggle: () => false, setMuted() {}, setLang() {},
});
export const createPhoneUi = () => ({ offered() {}, on: () => false, scoring: () => false, statusText: () => '' });

// ---------- what the screens keep, where the app reads or writes it ----------
export const statsView = { player: null, game: null, darts: null, board: null, tab: 'stats', drill: [] };
export const settingsView = { tab: 'players', open: false, fromList: false };
export const menu = {}, roster = {}, camScreen = {}, pairing = {}, sharing = {}, numPad = {};
export const landing = { newcomer: false };
export const avgAsked = new Set();
export const features = new Set();  // the unreleased ones that are on
export const featureOn = name => features.has(name), canTv = () => true;
export const zoomed = { on: false }, tvCamOn = () => zoomed.on;  // the TV view's zoom, as the game screen has it now
export const tourView = { id: null, setup: null, abandoning: false, past: false, wait: null };

// The test lineups fit within the normal player limit.
export const limitLineup = ids => ids;

// ---------- online play ----------
// isOnlineMatch, isRandomMatch and inBull are the screens' own rules, in short.
export const createOnlineClient = given => { wired.online = given; return { room: null, leaveEnded() {}, backToEnded() {}, onWsOpen() {}, onWsClose() {}, loadInvites() {}, dropFind: made('dropFind') }; };
export const createRtcManager = () => ({ syncRoom() {}, lineBack() {} });
export const createBoardClaim = () => ({ asking() {}, clearTaken() {}, matchState() {}, notNow() {}, onMessage() {}, reopened() {}, sync() {}, takeOver() {}, taken() {} });
export const isOnlineMatch = m => !!m?.online?.roomId;
export const isRandomMatch = m => m?.opts?.fixture?.kind === 'random';
export const finds = { on: false, looking: false };  // "Find a match": switched on, and a search is on
export const findMatchEnabled = () => finds.on, searching = () => finds.looking;
export const rateHtml = (room, name) => `stars for ${name} in ${room}`, reportCheatingButton = room => `report from ${room}`, blockFoundButton = room => `, block from ${room}`;
export const inBull = room => room?.status === 'lobby' && !!room.bull && !room.bull.done;
export const whoLeft = { asking: false };  // the dialog about who left a match is up
export const onlineFiles = { coming: null }, partsReady = () => onlineFiles.coming;  // (web/gated.js) null: they are here
export const leftOpen = () => whoLeft.asking, closeLeft = () => { whoLeft.asking = false; calls.push(['closeLeft']); };
export const throwOff = { showing: false };

// ---------- the darts on record ----------
// (web/screens/home.js) They are counted again after each sync that read the server's copy. done: a test's own answer.
export const counting = { done() {} };
export const loadTotals = () => { calls.push(['loadTotals']); counting.done(); };
export const bulloffShowing = () => throwOff.showing;
