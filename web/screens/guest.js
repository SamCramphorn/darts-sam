// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Playing without an account (see account.js): the places that need one say so, and offer to
// sign in. Everything else works as it does offline, kept on this device.
import { $app, pageFoot, pageHead, refreshStatus, setScreen } from '../app.js';
import { t } from '../i18n.js';

// place: [its heading, what signing in gets them, why it needs an account] (keys for t())
const WALLS = {
  players: ['Stats', 'Sign in to see your stats.', 'The games you have played on this device are saved to your account when you do.'],
  cameras: ['Cameras', 'Sign in to connect your cameras.', 'The computer by your board joins your account, so it knows whose game it is scoring.'],
  settings: ['Settings', 'Sign in to change the settings.', 'They are kept with your account, so every device you play on has them.'],
};
export function guestWall(place, top = () => '') {  // top: read after setScreen, which decides it
  setScreen(place);
  const [title, lead, why] = WALLS[place];
  $app.innerHTML = `<div class="page">
    ${pageHead(place)}
    ${top()}
    <div class="guestwall"><h2>${t(title)}</h2>
      <p>${t(lead)}</p>
      <p class="muted">${t(why)}</p>
      <p><button class="primary" data-act="guest-signin">${t('Sign in')}</button></p></div>
    ${pageFoot(place)}
  </div>`;
  refreshStatus();
}
