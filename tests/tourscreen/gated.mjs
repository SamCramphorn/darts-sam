// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Stand-in for web/gated.js (online tournaments and leagues): these tests are of the tournaments kept on the device.
export const cupView = { on: false };
export const openCups = () => {};
export const renderCups = () => false;
export const cupAct = () => {};
export const cupBarHtml = () => '', cupCardHtml = () => '';

export const leagueView = { on: false };
export const renderLeagues = () => false;
export const closeLeagues = () => {};
export const partHere = () => true;
