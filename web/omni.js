// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SamCramphorn/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only
// The desktop server owns the connection. The browser receives ordinary dart events.
export const omni = { ip: '', phase: 'off', count: 0, owned: false };
export const omniLive = () => !!omni.ip && ['ready', 'remove', 'review'].includes(omni.phase);

const labels = {
  off: 'Not connected', connecting: 'Connecting…', checking: 'Checking board…', retry: 'Reconnecting…',
  idle: 'Connected · idle', starting: 'Starting…', ready: 'Live', remove: 'Clear board',
  review: 'Check score', setup: 'Setup needed',
};
export const omniLabel = () => labels[omni.phase] || 'Offline';

export function omniPanel(esc) {
  const ip = omni.ip || localStorage.getItem('omni-last-address') || '';
  return `<section class="omni-panel"><b class="camlead">Target Omni</b>
    <p class="dim">Connect to your board on the same network. No webcam or calibration needed.</p>
    <label for="omni-address">Omni IP address</label>
    <div class="row camadd"><input id="omni-address" type="text" inputmode="decimal"
      placeholder="192.168.0.123" autocomplete="off" spellcheck="false" value="${esc(ip)}">
      <button data-act="omni-find">Find board</button>
      <button class="primary" data-act="omni-connect">${omni.ip ? 'Reconnect' : 'Connect'}</button></div>
    <div class="omni-state" role="status"></div>
    <p class="warn" id="omni-error" role="alert"></p>
    <div class="row omni-actions"></div></section>`;
}

export function paintOmni() {
  const panel = document.querySelector('.omni-panel');
  if (!panel) return;
  const online = omniLive();
  panel.querySelector('[data-act="omni-connect"]').textContent = omni.ip ? 'Reconnect' : 'Connect';
  const back = panel.closest('.camsetup')?.querySelector('.ghost');
  if (back) {
    back.dataset.act = omni.ip ? 'home' : 'cam-step';
    back.textContent = omni.ip ? '‹ Play' : '‹ Back';
  }
  const hint = {
    off: 'Find your board or enter its address, then press Connect.',
    ready: 'Play a game to start counting throws. Remove your darts to change turns.',
    remove: 'Remove your darts. The next turn starts when the board confirms it is empty.',
    review: 'Check the last throw and correct it in the game if needed.',
    retry: 'Check the address and power. Reconnecting automatically. Manual scoring is available.',
    setup: 'Finish the board’s camera setup in DartCounter, then reconnect.',
    idle: 'The board is idle. Start scoring when the board is empty.',
  };
  panel.querySelector('.omni-state').innerHTML = `<b><i class="cam-pip ${online ? 'ok' : ''}"></i>
    ${omniLabel()}</b><p class="dim">${hint[omni.phase] || 'Waiting for the board to respond.'}</p>`;
  panel.querySelector('.omni-actions').innerHTML = `
    ${omni.ip ? '<button data-act="omni-disconnect">Disconnect</button>' : ''}
    ${omni.owned && online ? '<button data-act="omni-stop">Stop scoring</button>' : ''}
    ${omni.phase === 'idle' ? '<button class="primary" data-act="omni-start">Start scoring</button>' : ''}
    ${online ? '<button class="primary" data-act="home">Play →</button>' : ''}`;
}

export async function omniControl(action, api) {
  const input = document.getElementById('omni-address');
  if (!input) return;
  const error = document.getElementById('omni-error');
  const button = document.querySelector('[data-act="omni-' + action + '"]');
  if (button) button.disabled = true;
  error.textContent = '';
  try {
    if (action === 'find') {
      if (button) button.textContent = 'Finding…';
      const found = await api('/omni', 'POST', { action });
      if (input.isConnected) input.value = found.ip;
    } else {
      const state = await api('/omni', 'POST', { action, ip: input.value.trim() });
      if (state.ip) localStorage.setItem('omni-last-address', state.ip);
      return true;
    }
  } catch (e) {
    error.textContent = e.message;
  } finally {
    if (button) button.disabled = false;
    if (button && action === 'find') button.textContent = 'Find board';
  }
}
