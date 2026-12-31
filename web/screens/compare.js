// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Short version of web/compare.html. Check the makers’ pages linked there and
// update both copies and their dates together. The public table works without JavaScript.

import { t as tr } from '../i18n.js';

const HEADINGS = ['Feature', 'Darts S.A.M', 'Scolia', 'Autodarts', 'DartCounter', 'Dartsmind'];
const ROWS = [
  ['Auto scoring', 'USB webcams, Target Omni, phone camera (beta), voice input and hands-free voice activation*', 'Home 2 or Flex camera kit', 'Phone, DIY cameras or Autodarts X', 'Target Omni', 'One or two phones or tablets'],
  ['Games beyond 501', 'Cricket, Killer, 10 sports games and Zombie Siege (arcade)*', 'Hidden Cricket and Shanghai', 'Cricket and Shanghai', 'Cricket and Halve-It', 'Cut-throat Cricket and Killer'],
  ['Career Mode', 'Climb five tiers from Pub League to World Championship*', 'Not listed', 'Not listed', 'Not listed', 'Not listed'],
  ['Practice', 'Daily warm-up and 15 bot levels', 'A bot that matches your average', 'Segment drills and random checkouts', 'Doubles drills and a custom bot', 'X01 and Cricket bots'],
  ['Training feedback', '30-dart drills for weaker doubles, with hit rates compared to X01', 'Virtual Coach via GoDartsPro', 'Live hit rate for your target segment', 'Practice averages and trends over time', 'Stats for each practice game'],
  ['Stats and replays', 'Heat maps, webcam replays and account data export*', 'Heat maps and checkout rates', 'Averages and match history', 'Doubles stats and action replays', 'Automatic X01 highlight clips'],
  ['Online play', 'Coming soon · Private rooms, leagues and tournaments', 'Lobby and hourly tournaments', 'Matchmaking and tournaments', 'Lobby and ranked matches', 'Lobby with optional video'],
];

export function compareTable() {
  const headings = [tr(HEADINGS[0]), ...HEADINGS.slice(1)];
  return `<table class="scorers">
    <thead><tr>${headings.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${ROWS.map(([feature, ...cells]) => `<tr><th scope="row">${tr(feature)}</th>${cells.map((cell, i) =>
      `<td data-label="${headings[i + 1]}">${tr(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>
  <p class="compare-note">* Coming soon to Darts S.A.M.</p>`;
}

export const COMPARE_CHECKED = '31 December 2026';
