// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Stand-in for web/screens/home.js: the menu is only said to be on screen.
import { account, setScreen } from './app.mjs';
export const renderHome = () => setScreen('home'), startOpts = () => ({});
export const onlineEnabled = () => false, cupsEnabled = () => false, onlineFeature = () => false, featureOn = name => !!account.features?.includes(name);
// What is on (server/features.py): the tests are of the new screens, unless one turns a name off.
export const flags = { easierStart: true, tournamentDesk: true };
export const easierStartEnabled = () => flags.easierStart, tournamentDeskEnabled = () => flags.tournamentDesk;
