// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The home server's pairing steps (web/screens/linkflow.js): the one sheet (notice, a row for each
// player here, what Save sends), the prompt for a link not yet confirmed, and disconnecting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const state = {
  account: { hosted: false },
  calls: [],
  info: null,  // what the server says
  players: [{ id: 1, name: 'Ann' }, { id: 2, name: '<Bea>' }],
  // GET /api/link/players: the people here (uid, id) and on the account (own: the account's own player)
  data: {
    home: [{ uid: 'h1', id: 1, name: 'Ann', bot: null, archived: false }, { uid: 'h2', id: 2, name: 'bea', bot: null, archived: false },
      { uid: 'h3', id: 3, name: 'Cy', bot: null, archived: false }, { uid: 'h4', id: 4, name: 'Bot 3', bot: 3, archived: false },
      { uid: 'h5', id: 5, name: 'Old', bot: null, archived: true }],
    account: [{ id: 'a1', name: 'Ann', bot: null, archived: false, own: true }, { id: 'a2', name: 'Bea', bot: null, archived: false },
      { id: 'a3', name: 'Zed', bot: null, archived: false }, { id: 'a4', name: 'Bot 3', bot: 3, archived: false },
      { id: 'a5', name: 'Bot 5', bot: 5, archived: false }],
  },
};
state.api = async (path, method = 'GET', body) => {
  state.calls.push(body === undefined ? [method, path] : [method, path, body]);
  if (path === '/link/players' && method === 'GET') return state.data;
  if (path === '/link/players') Object.assign(state.info, { chosen: true, holder: body.holder, everyone: true, needs_confirm: false });
  if (method === 'DELETE') state.info = paired({ paired: false });
  return { ...state.info };
};
globalThis.__linkState = state;

// A dialog as linkflow.js makes one: its markup, its buttons, and what is picked.
const made = [];
globalThis.document = {
  addEventListener: (type, fn) => { if (type === 'keydown') state.keydown = fn; },
  createElement: () => {
    const on = {}, parts = {};
    const el = {
      innerHTML: '', gone: false, on, picked: null,
      addEventListener: (type, fn) => { on[type] = fn; },
      remove: () => { el.gone = true; },
      querySelector: sel => sel.includes(':checked') && !sel.includes(',') ? el.picked
        : (parts[sel] ??= { focus: () => {}, textContent: '' }),
      // the sheet's selects, each as the markup has it (its selected option); a test sets .value
      querySelectorAll: () => el.selects ??= [...el.innerHTML.matchAll(/<select[^>]*data-uid="([^"]*)"[^>]*>([\s\S]*?)<\/select>/g)].map(m => ({
        dataset: { uid: m[1] }, value: /<option value="([^"]*)" selected/.exec(m[2])?.[1] ?? '', options: [], closest: () => null })),
    };
    made.push(el);
    return el;
  },
  body: { appendChild: el => el },
};
const press = (el, what) => el.on.click({ target: { closest: () => ({ dataset: { link: what } }) } });

const stub = `
export const account = globalThis.__linkState.account;
export const api = (...a) => globalThis.__linkState.api(...a);
export const players = globalThis.__linkState.players;
export const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const screen = 'settings';
`;
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === '../app.js' && ctx.parentURL?.endsWith('/web/screens/linkflow.js')) {
    return { url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(stub)}`)}, shortCircuit: true };
  }
  return next(spec, ctx);
}`)}`, import.meta.url);

const flow = await import('../web/screens/linkflow.js');
const { link, linkPanel, linkRow, linkStatus, openChoice, askUnlink } = flow;

function paired(extra = {}) {
  return { host: 'https://darts.example', paired: true, connected: true, code: null, url: null,
    holder: null, holder_name: null, chosen: false, everyone: false, needs_confirm: false, last_sync: null, ...extra };
}
function reset(extra) {
  state.info = paired(extra);
  link.info = { ...state.info };
  link.note = '';
  state.calls.length = 0;
}
test.after(() => { link.info = null; flow.watchLink(); });  // no timer left waiting

test('a link not confirmed yet is asked to choose, in Settings and on Cameras', () => {
  reset();
  assert.equal(linkStatus(), 'Choose who syncs');
  assert.match(linkPanel(), /data-act="link-choose">Choose who syncs<\/button>/);
  assert.match(linkRow(), /data-act="link-choose">Choose who syncs<\/button>/);
  assert.equal(state.calls.length, 0, 'nothing is chosen by itself');
});

test('not paired offers to connect; confirmed says every player syncs, and the last sync', () => {
  reset({ paired: false });
  assert.match(linkPanel(), /data-act="link-pair"/);
  reset({ chosen: true, holder: 1, holder_name: 'Ann', everyone: true, last_sync: 1_790_000_000 });
  assert.match(linkPanel(), /Every player on this computer syncs with your account[\s\S]*Last synced [^<]*2026[\s\S]*>Change<[\s\S]*data-act="link-unpair"/);
  assert.match(linkRow(), /Every player on this computer syncs with your account · Last synced [^<]*2026/);
  assert.equal(linkStatus(), 'All players');
  assert.doesNotMatch(linkPanel(), /Cameras only|Account holder:/);
});

test('the sheet shows the notice and a row for each player here: holder radio and who they are there', async () => {
  reset();
  await openChoice();
  const html = made.at(-1).innerHTML;
  assert.match(html, /role="dialog"[\s\S]*Every player on this computer, with their names, games, darts, country flags and boards, is copied to your online account, and your account's players come here\. If you disconnect, both copies stay\./);
  assert.deepEqual(state.calls, [['GET', '/link/players']]);
  assert.equal([...html.matchAll(/name="link-holder"/g)].length, 3, 'not the computer player, not the removed one');
  assert.doesNotMatch(html, /Upload games already played|Bot 3|Old/);
  assert.match(html, /value="1" checked[\s\S]*data-uid="h1"[^>]*disabled[\s\S]*<option value="a1" selected[\s\S]*value="2" >/);  // the holder is the account's own player
  assert.match(html, /data-uid="h2"[\s\S]*<option value="a2" selected/);  // same name, any case
  assert.match(html, /data-uid="h3"[^>]*>\s*<option value="">New on the account<\/option>(?:(?!selected)[\s\S])*<\/select>/);
  assert.match(html, /data-link="save" >/);
  made.at(-1).remove();
});

test('Save sends the holder, the same-name pair and the computer player by level', async () => {
  reset();
  await openChoice();
  const sheet = made.at(-1);
  sheet.picked = { value: '1' };
  await press(sheet, 'save');
  await new Promise(done => setImmediate(done));
  assert.deepEqual(state.calls.at(-1), ['POST', '/link/players', { holder: 1, pairs: [['h2', 'a2'], ['h4', 'a4']] }]);
  assert.ok(sheet.gone);
  assert.equal(link.info.everyone, true);
});

test('setting a same-name pair to new sends no pair for it', async () => {
  reset();
  await openChoice();
  const sheet = made.at(-1);
  sheet.querySelectorAll().find(x => x.dataset.uid === 'h2').value = '';
  sheet.picked = { value: '1' };
  await press(sheet, 'save');
  await new Promise(done => setImmediate(done));
  assert.deepEqual(state.calls.at(-1), ['POST', '/link/players', { holder: 1, pairs: [['h4', 'a4']] }]);
});

test('an old link opens the same notice and list, and nothing is sent until Save', async () => {
  reset({ chosen: true, holder: 2, holder_name: 'bea', needs_confirm: true });
  assert.match(linkPanel(), /data-act="link-choose">Choose who syncs<\/button>/);
  await openChoice();
  const html = made.at(-1).innerHTML;
  assert.match(html, /copied to your online account/);
  assert.match(html, /value="2" checked/);  // the holder already chosen stays
  assert.deepEqual(state.calls, [['GET', '/link/players']]);
  made.at(-1).remove();
});

test('Escape and Not now close the sheet and send nothing', async () => {
  reset();
  await openChoice();
  state.keydown({ key: 'Escape', preventDefault: () => {} });
  assert.ok(made.at(-1).gone);
  await openChoice();
  press(made.at(-1), 'close');
  assert.ok(made.at(-1).gone);
  assert.deepEqual(state.calls, [['GET', '/link/players'], ['GET', '/link/players']]);
});

test('disconnect asks first, saying both copies stay, then deletes the link', async () => {
  reset({ chosen: true, holder: 1, holder_name: 'Ann', everyone: true });
  askUnlink();
  const ask = made.at(-1);
  assert.match(ask.innerHTML, /Both copies stay: your games and darts remain on this computer and online\./);
  assert.equal(state.calls.length, 0);
  press(ask, 'unlink');
  await new Promise(done => setImmediate(done));
  assert.deepEqual(state.calls, [['DELETE', '/link'], ['GET', '/link']]);
  assert.ok(ask.gone);
  assert.equal(linkStatus(), 'Not connected');
});

test('a waiting code has an Open button to the site link, the code, and the type-it alternative', () => {
  reset({ paired: false, connected: false, code: 'ABC234', url: 'https://darts.example/#/pair/ABC234' });
  for (const html of [linkPanel(), linkRow()]) {
    assert.match(html, /<a class="linkopen primary" href="https:\/\/darts\.example\/#\/pair\/ABC234" target="_blank" rel="noopener">Open darts\.example<\/a>/);
    assert.match(html, /<b class="paircode">ABC 234<\/b>/);
    assert.match(html, /Or type this code at <a [^>]*>darts\.example<\/a> on another device/);
  }
  assert.equal(state.calls.length, 0);
});
