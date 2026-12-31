// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Loads web/screens/leagues.js and leagueroom.js without a browser: whatever they take from
// the app and the other screens is the one stand-in beside this file. They import each other as they are.
const stub = new URL('./stub.mjs', import.meta.url).href;
const swapped = ['../app.js', './home.js', './game.js', './online.js', './onlinesafety.js', './onlinetour.js', './start.js'];
export async function resolve(spec, ctx, next) {
  return /\/web\/screens\/league(s|room)\.js$/.test(ctx.parentURL ?? '') && swapped.includes(spec)
    ? { url: stub, shortCircuit: true } : next(spec, ctx);
}
