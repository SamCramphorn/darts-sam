// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// What someone who is not signed in sees at an invite's address, a room's (screens/online.js) or a
// tournament's (screens/onlinetour.js): what it is, whether it is still open, and what they need. The site is
// asked with the code alone (GET /api/invited/<kind>/<code>) and never says who made it or who is in it.

import { gameById } from '../engine.js';
import { t, tp } from '../i18n.js';
import { formatCode } from '../online.js';
import { dropGoing } from '../pairkeep.js';
import { call, esc, goStore } from '../app.js';

const FRESH = 20000;  // ms an answer stands: drawn again after that, it is asked again
// The last one looked up. found: what the site said; null: not answered yet, or it could not say.
const last = { key: '', at: 0, asking: false, found: null };

// Has the site said that this invite leads nowhere? (Signing in then has no reason to come back to it.)
export const inviteClosed = (kind, code) => last.key === `${kind}:${code}` && last.found?.open === false;

function look(kind, code, draw) {
  const key = `${kind}:${code}`;
  if (last.key === key && (last.asking || Date.now() - last.at < FRESH)) return;
  if (last.key !== key) last.found = null;
  Object.assign(last, { key, asking: true });
  const done = found => {
    if (last.key !== key) return;
    const news = JSON.stringify(found) !== JSON.stringify(last.found);
    Object.assign(last, { at: Date.now(), asking: false, found });
    if (found?.open === false) dropGoing(goStore);
    if (news) draw();
  };
  // refused (asked too often) or not reached: the page says what it can without it
  call(`/api/invited/${kind}/${encodeURIComponent(code)}`).then(done, () => done(last.found));
}

function gameLine({ game, opts = {} }) {
  const g = gameById(game);
  return [opts.start || (g ? t(g.name) : t('Online darts')), opts.legs && tp(opts.legs, '{n} leg', '{n} legs'),
    opts.sets > 1 && tp(opts.sets, '{n} set', '{n} sets'), opts.out === 'straight' && t('straight out'), opts.out === 'double' && t('double out')]
    .filter(Boolean).join(' · ');
}

// kind: 'room' or 'cup'. draw: draws the page again once the site has answered. when: a start time, in words.
export function invitedHtml(kind, code, draw, when = () => '') {
  look(kind, code, draw);
  const found = last.found, room = kind === 'room';
  if (found?.open === false) return `<div class="online-card online-notice invited">
    <h2>${room ? t('This match is not open any more') : t('This tournament is not open any more')}</h2>
    <p>${room ? t('It may have started, or closed after 30 minutes with nobody in it. Ask whoever invited you for a new link.')
      : t('It may have started or been cancelled. Ask whoever invited you.')}</p>
    <div class="row"><button class="primary" data-nav="home">${t('Score a game here now')}</button>
      <button data-act="guest-signin">${t('Sign in anyway')}</button></div></div>`;
  const places = found?.players != null ? t('{n} of {max} places taken', { n: found.players, max: found.maxPlayers }) : '';
  return `<div class="online-card online-notice invited">
    <h2>${room ? t("You're invited to a darts match") : t("You're invited to a tournament")}</h2>
    ${found ? `<p class="invited-game"><b>${esc(gameLine(found))}</b><span>${[t('Open now'), places].filter(Boolean).join(' · ')}</span></p>` : ''}
    ${!room && found ? `<p>${found.startsAt ? esc(when(found.startsAt)) : t('The organiser starts it.')}</p>` : ''}
    <p>${t('You need a dartboard, but no camera: tap where your darts land.')}</p>
    <div class="row"><button class="primary" data-act="guest-signin">${t('Sign in to join')}</button></div>
    <p class="muted small">${t('It is free. New here? Signing up takes about a minute.')} ${t('Code: {code}', { code: esc(formatCode(code)) })}</p>
    <p class="small"><a href="about.html">${t('What is Darts S.A.M?')}</a></p></div>`;
}
