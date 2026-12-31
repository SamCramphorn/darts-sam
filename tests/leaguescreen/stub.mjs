// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Stand-in for the app, the menu, the game and the online screens, as the league screens see them.
export const flags = { leagues: true }, clicked = [], sent = [], rooms = [];
export const goStore = { getItem: () => null, setItem() {}, removeItem() {} };
export const gate = { html: '' }, gateHtml = () => gate.html;  // the rules to agree to, or a suspension
export const answers = {};  // what the server says to a path: the answer, or an Error
const mem = {};
export const store = { get: (k, f) => (k in mem ? mem[k] : f), set: (k, v) => { mem[k] = v; } };
export const $app = { innerHTML: '', contains: () => false, querySelector: q => (q === '[data-nav="tournament"]' ? { click: () => clicked.push(q) } : null), querySelectorAll: () => [] };
export const account = { hosted: true, account: { id: 'me', nickname: 'Ada' }, features: [] };
export async function api(path, method = 'GET', body) {
  sent.push([method, path, body]);
  const got = answers[path];
  if (got instanceof Error) throw got;
  return got ?? {};
}
export const online = { room: null, friends: null, loadFriends: async () => {}, loadRoom: async () => null, sendInputMode() {} };
export const rtc = { supported: true, peers: {}, localState: { audio: false, video: false, source: 'none' }, cameras: 1, error: '', toggled: [],
  toggleCamera(source) { this.toggled.push(source); }, framesFrom: async () => 0, retryPeer() {} };
export let screen = 'home', match = null;
export const setScreen = s => { screen = s; };
export const connected = true, cameraCount = 0, phone = { scoring: () => false };
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const fit = () => {}, mark = () => {}, pageFoot = () => '', pageHead = () => '', redraw = f => f();
export const refreshBell = () => {}, refreshStatus = () => {}, renderGame = () => {}, renderOnline = () => {}, showGameToast = () => {};
export const onlineFeature = name => name === 'onlineLeagues' && flags.leagues;
export const openOnline = at => { rooms.push(at); screen = 'online'; };
export const roomOptsSummary = () => '301', nth = n => `${n}.`, calendarFile = () => '';
export const cupView = { on: false }, linkView = view => view === 'join' || view === 'one';
