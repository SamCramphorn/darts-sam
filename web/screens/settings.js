// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Settings screen: its sections as tabs on a computer, as a list on a phone
// (each section opening by itself), and both side by side on a tablet on its side.
// Theme and In game are drawn here; the other sections have modules of their own.

import { share, sharePanel } from './sharing.js';
import { guestWall } from './guest.js';
import { accountPanel, feedbackBox } from './accountpanel.js';
import { renderLanding } from './landing.js';
import { playersPanel } from './playerspanel.js';
import { linkPanel, linkStatus, refreshLink } from './linkflow.js';
import { SWATCH } from './welcome.js';
import {
  $app, THEMES, account, applyTheme, cast, depth, esc, fit, icon, mark, pageFoot, pageHead, players, refreshStatus, replayStatus,
  screen, setScreen, settings, sfxOn, store, voice
} from '../app.js';
import { dailyCardEnabled, featureOn } from './home.js';
import { BOT_HOLD_MAX, BOT_HOLD_USUAL, TURN_HOLD_MAX, TURN_HOLD_USUAL, VISIT_HOLD_MAX, botHoldSecs, botPullWaitOn, flashHoldOn, flashOn, simpleOn, turnHoldSecs, visitHoldSecs } from './game.js';
import { achievementsOn, photosOn } from './earned.js';
import { aboutPanel, appRelease, whatsNewPanel } from './release.js';
import { boardsPanel, wallName } from './boardspanel.js';
import { LANGUAGES, getLang, langInfo, t, tp } from '../i18n.js';
import { CALLER_PREFIX } from '../voice.js';

// A phone or a tablet (anything held upright, narrow or worked by touch), as style.css has it:
// tabs along the bottom, and the settings as a list that opens a section at a time instead of tabs.
const STACKED = matchMedia('(orientation: portrait), (max-width: 800px), (pointer: coarse)');
// A tablet on its side has the room for both: the list down the left, the section beside it.
const SPLIT = matchMedia('(pointer: coarse) and (orientation: landscape) and (min-width: 900px)');
export const listShown = () => STACKED.matches && (SPLIT.matches || !settingsView.open);  // is the settings' list on screen?
export const sectShown = id => settingsView.tab === id && (!STACKED.matches || SPLIT.matches || settingsView.open);  // and this section of them?

// How long the remaining score and checkout hint stay hidden after a dart, for mental subtraction practice.
const MENTAL_MATH_CHOICES = [0, 3, 4, 5];
const mentalMathVal = () => {
  const n = Math.round(Number(settings.mentalMath ?? 0));
  return MENTAL_MATH_CHOICES.includes(n) ? n : 0;
};
function mentalMathPicker() {
  const now = mentalMathVal();
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Mental math pause')}</span><select data-mentalmath>
      ${MENTAL_MATH_CHOICES.map(n =>
    `<option value="${n}" ${n === now ? 'selected' : ''}>${n ? tp(n, '{n} second', '{n} seconds') : t('Off')}</option>`).join('')}</select></label></div>
    <p class="muted small">${t('Briefly hides the remaining score and checkout hint after each dart so you can work out the subtraction in your head (tap the score to reveal early).')}</p></div>`;
}
// How long a person's darts stay up after their visit, to be put right: a drop-down of seconds.
function visitHoldPicker() {
  const now = visitHoldSecs();
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Keep my darts up after a visit')}</span><select data-visithold>
      ${Array.from({ length: VISIT_HOLD_MAX + 1 }, (_, n) =>
    `<option value="${n}" ${n === now ? 'selected' : ''}>${n ? tp(n, '{n} second', '{n} seconds') : t('Off (clear at once)')}</option>`).join('')}</select></label></div>
    <p class="muted small">${t('Leaves your three darts on the board and in the slots so you can check and undo a misread dart; any new throw clears them early.')}</p></div>`;
}
// How long to wait between visits with two or more players, to stop double counting: a drop-down of seconds.
function turnHoldPicker() {
  const now = turnHoldSecs();
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Delay between turns (2+ players)')}</span><select data-turnhold>
      ${Array.from({ length: TURN_HOLD_MAX + 1 }, (_, n) =>
    `<option value="${n}" ${n === now ? 'selected' : ''}>${n ? tp(n, '{n} second', '{n} seconds') : t('No wait')}${n === TURN_HOLD_USUAL ? ` ${t('Default')}` : ''}</option>`).join('')}</select></label></div>
    <p class="muted small">${t('With two or more players, how long after a visit before the next player\'s throws count, to stop double counting.')}</p></div>`;
}
// How long the computer waits after a person's visit before it throws: a drop-down of seconds.
function botHoldPicker() {
  const now = botHoldSecs();
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Bot waits before it throws')}</span><select data-bothold>
      ${Array.from({ length: BOT_HOLD_MAX + 1 }, (_, n) =>
    `<option value="${n}" ${n === now ? 'selected' : ''}>${n ? tp(n, '{n} second', '{n} seconds') : t('No wait')}${n === BOT_HOLD_USUAL ? ` ${t('Default')}` : ''}</option>`).join('')}</select></label></div>
    <p class="muted small">${t('Against the computer, the time you have after your visit to undo a wrongly scored dart before it throws.')}</p></div>`;
}
// Voices can be listed a moment after the page loads: show them once they are.
globalThis.speechSynthesis?.addEventListener?.('voiceschanged', () => { if (screen === 'settings') renderSettings(); });

// Which voice calls the scores: the device's voices to choose from, or a word
// on why it is quiet where the device has none.
function voicePicker() {
  if (voice.none()) return `<p class="muted small">${t('This device has no voices of its own, so scores are not called aloud. Voices can be added in your device\'s speech settings.')}</p>`;
  const packs = voice.callerPacks?.() ?? [];
  const names = voice.voices();
  if (!packs.length && !names.length) return '';
  const chosen = store.get('voiceName', '');
  const bestLabel = packs.length ? packs[0].name : names[0];
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Voice')}</span><select data-voicename>
      <option value="" ${chosen ? '' : 'selected'}>${t('Best available ({name})', { name: esc(bestLabel) })}</option>
      ${packs.map(p => `<option value="${esc(CALLER_PREFIX + p.id)}" ${chosen === CALLER_PREFIX + p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      ${names.map(n => `<option value="${esc(n)}" ${n === chosen ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label><button data-act="voicetest">${t('Test this voice')}</button></div>
    <p class="muted small">${t('Missing a voice? Natural-sounding ones can be added in your device\'s speech settings.')}</p></div>`;
}

// ---------- settings ----------
// The settings are a handful of sections (SECTIONS below), all drawn every time;
// style.css shows what belongs (as with the app's four places, see nav()):
//  - on a computer, a row of tabs with one section on screen at a time;
//  - on a phone, a list of the sections, each line saying how it is set. A tap
//    opens that section by itself, with a way back to the list above it;
//  - on a tablet on its side, the list down the left and the section beside it.
// Every section is made of the same few parts: a line that opens something
// (setRow), a switch for on or off (switchRow) and one of several to choose
// (pickRow), each a whole line to tap.
export const settingsView = {
  tab: '',  // the section on screen; '' until opened, then the first
  open: false,  // on a phone: a section is open, not the list
  fromList: false,  // and it was opened from the list, which is the history entry under this one
};
const chevron = icon('<path d="M9 5l7 7-7 7"/>'), tickMark = icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>');
const setRow = (id, name, value) => `<button class="srow ${settingsView.tab === id ? 'cur' : ''}" data-sopen="${id}">
    <span><b>${name}</b>${value ? `<small>${value}</small>` : ''}</span><u>${chevron}</u></button>`;
// attr: what a tap does (the data- attribute read by the click handler), written for the way it is not now.
export const switchRow = (name, on, attr, hint = '') => `<button class="srow switchrow" role="switch" aria-checked="${!!on}" ${attr}>
    <span><b>${name}</b>${hint ? `<small>${hint}</small>` : ''}</span><i class="switch"></i></button>`;
const pickRow = (name, on, attr, hint = '', lead = '') => `<button class="srow pickrow ${on ? 'on' : ''}" role="radio" aria-checked="${!!on}" ${attr}>
    ${lead}<span><b>${name}</b>${hint ? `<small>${hint}</small>` : ''}</span><u>${on ? tickMark : ''}</u></button>`;
const canFeedBack = () => account.hosted ? !!account.account : !!share?.on;
// A theme's colours in small (the welcome screen's swatch): its background, accent and lettering.
const swatch = id => {
  const [bg, ac, tx] = SWATCH?.[id] ?? [];
  return bg ? `<i class="wswatch" aria-hidden="true" style="--sw-bg:${bg};--sw-ac:${ac};--sw-tx:${tx}"><i></i><b></b></i>` : '';
};
function replaySetting() {
  const status = replayStatus();
  if (status === 'unlinked') return '';
  const hint = status === 'update' ? t('Update Darts S.A.M on your linked computer to enable video replay.')
    : status === 'offline' ? t('Connect your linked computer to enable video replay.')
    : account.hosted
    ? t('Your linked computer keeps the latest visit and a highlight in memory for local X01, 121, Random Checkout, 99 Darts and Free Mode games. Opening a replay sends the video through the site to this device.')
    : t('Keep the latest visit and highlight in memory during local X01, 121, Random Checkout, 99 Darts and Free Mode games. Camera scoring required. Long pauses are trimmed.');
  return switchRow(t('Video replay'), settings.visitVideo !== false, `data-visit-video="${settings.visitVideo !== false ? 'off' : 'on'}"`, hint);
}

// jump: open the section asked for, for someone sent to it from elsewhere.
function reactionPicker() {
  const now = settings.reactionClips ?? 'off';
  return `<div class="setfield"><div class="picks"><label class="pick"><span>${t('Reaction clips after an X01 visit')}</span><select data-reactionclips>
    ${[['off', t('Off')], ['big', t('Big moments')], ['all', t('Everything')]].map(([v, name]) => `<option value="${v}" ${v === now ? 'selected' : ''}>${name}</option>`).join('')}</select></label></div></div>`;
}

export function renderSettings(jump) {
  if (account.locked) return renderLanding();
  if (account.guest) return guestWall('settings');
  if (jump) { settingsView.open = true; settingsView.fromList = false; }
  const was = screen === 'settings' ? document.querySelector('.setbody') : null;
  setScreen('settings');
  const theme = applyTheme();
  const curLang = getLang();
  const langSec = `<div class="settings"><div class="rows" role="radiogroup" aria-label="${esc(t('Language'))}">${LANGUAGES.map(l =>
    pickRow(l.native, l.id === curLang, `data-lang="${l.id}"`, l.name === l.native ? '' : t(l.name))).join('')}</div></div>`;
  const vibrance = globalThis.midnight?.level(settings.midnightVibrance);
  const accent = theme.id === 'dark-blue' ? `<div class="midnight-picker">
    <div class="midnight-row">
    <label for="midnight-hue">${t('Accent colour')}</label>
    <input id="midnight-hue" type="range" min="0" max="360" value="${globalThis.midnight.position(settings.midnightHue)}"
      aria-valuetext="${esc(t(globalThis.midnight.label(settings.midnightHue)))}"
      style="--spectrum:linear-gradient(to right,${globalThis.midnight.gradient})">
    <button class="ghost" data-reset-accent aria-label="${esc(t('Reset theme colours'))}">${t('Reset')}</button>
    </div>
    <div class="midnight-row">
      <label for="midnight-vibrance">${t('Vibrance')}</label>
      <output id="midnight-percent" for="midnight-vibrance">${vibrance}%</output>
    </div>
    <input id="midnight-vibrance" type="range" min="0" max="100" step="1" value="${vibrance}"
      aria-valuetext="${vibrance}%" aria-describedby="midnight-scale">
    <div id="midnight-scale"><span>${t('Board Focus')}</span><span>${t('Balanced')}</span><span>${t('Broadcast')}</span></div>
  </div>` : '';
  const look = `<div class="settings"><div class="rows" role="radiogroup" aria-label="${esc(t('Theme'))}">${THEMES.map(th =>
    pickRow(t(th.name), th.id === theme.id, `data-theme="${th.id}"`, t(th.blurb), swatch(th.id))).join('')}</div>${accent}</div>`;
  const hints = settings.checkouts !== false;
  const setGroup = (title, body) => `<section class="setgroup" aria-label="${esc(title)}">
    <h3 class="setgroup-head">${title}</h3>
    <div class="rows">${body}</div>
  </section>`;
  const game = `<div class="settings setgroups">
    ${setGroup(t('Sound and voice'), `
      ${switchRow(t('Sound effects'), sfxOn(), `data-sfx="${sfxOn() ? 'off' : 'on'}"`, t('Dart thuds, bust buzzes, and fanfares on 100+, 140+, 180 and checkouts.'))}
      ${switchRow(t('Voice caller'), settings.voice, `data-voice="${settings.voice ? 'off' : 'on'}"`, t('Calls each visit\'s total, busts, what you require and game shot.'))}
      ${settings.voice ? `<div class="setsub">
        ${switchRow(t('Call each dart'), !!settings.eachDart, `data-eachdart="${settings.eachDart ? 'off' : 'on'}"`, t('Say every dart as it lands too, not just the total. Cricket, Killer and the practice games call each dart anyway.'))}
        ${voicePicker()}
      </div>` : ''}
      ${switchRow(t('Visual callout captions'), settings.captions === true, `data-captions="${settings.captions === true ? 'off' : 'on'}"`, t('Show an on-screen caption banner for caller announcements, helpful in noisy rooms or with sound off.'))}`)}
    ${setGroup(t('Visits and turns'), `
      ${switchRow(t('Advance after three darts'), settings.advanceAfterThree === true, `data-advanceafterthree="${settings.advanceAfterThree === true ? 'off' : 'on'}"`, t('With camera scoring, start the next turn without waiting for dart removal. You can save the replay while play continues.'))}
      ${switchRow(t('Show each visit\'s score large'), flashOn(), `data-visitflash="${flashOn() ? 'off' : 'on'}"`, t('For a couple of seconds after a visit, what it scored takes over the scores, for when the voice can\'t be heard.'))}
      ${flashOn() ? `<div class="setsub">
        ${switchRow(t('Keep score up until darts are pulled'), flashHoldOn(), `data-flashhold="${flashHoldOn() ? 'off' : 'on'}"`, t('When using a camera, keep the visit\'s score on screen until you pull your darts out (not for bots).'))}
      </div>` : ''}
      ${featureOn('reactionClips') ? reactionPicker() : ''}
      ${visitHoldPicker()}
      ${turnHoldPicker()}
      ${mentalMathPicker()}
      ${switchRow(t('Simple mode'), simpleOn(), `data-simple="${simpleOn() ? 'off' : 'on'}"`, t('Show only your visit score, what is remaining, and checkout hints. Off uses Detailed mode with full stats.'))}`)}
    ${setGroup(t('Checkouts'), `
      ${switchRow(t('Checkout hints'), hints, `data-checkouts="${hints ? 'off' : 'on'}"`, t('Show checkout routes and suggested shots in supported World of Sports games.'))}
      ${hints ? `<div class="setsub">
        ${switchRow(t('Highlight checkout bed on the board'), settings.checkoutHighlight !== false, `data-checkouthighlight="${settings.checkoutHighlight !== false ? 'off' : 'on'}"`, t('Pulse the next suggested target on the board.'))}
      </div>` : ''}
      ${switchRow(t('Guided Learn 501 hints'), settings.learn501 === true, `data-learn501="${settings.learn501 === true ? 'off' : 'on'}"`, t('Show step-by-step beginner tips during X01 matches for scoring, doubling out, bogey numbers and busts.'))}`)}
    ${setGroup(t('Against the computer'), `
      ${switchRow(t('Show the bot\'s darts landing'), settings.flight !== false, `data-flight="${settings.flight !== false ? 'off' : 'on'}"`, t('Against the computer, each of its darts flies in to where it lands on the board.'))}
      ${switchRow(t('Wait for darts to be pulled'), botPullWaitOn(), `data-botpullwait="${botPullWaitOn() ? 'off' : 'on'}"`, t('When using a camera, wait until you pull your darts out before the bot throws.'))}
      ${botHoldPicker()}`)}
    ${setGroup(t('Achievements'), `
      ${switchRow(t('Show achievements as they are earned'), achievementsOn(), `data-achievements="${achievementsOn() ? 'off' : 'on'}"`, t('A first 180, a big finish and the like are shown, and called, as they happen. Off, they are still kept on the Stats page.'))}
      ${switchRow(t('Keep a picture of the board with an achievement'), photosOn() === true, `data-photos="${photosOn() === true ? 'off' : 'on'}"`, t('When a camera scores the dart that earns one. Kept with your games and nowhere else, and deleted with the game.'))}`)}
    ${setGroup(account.hosted ? t('TV view') : t('TV view and streaming'), `
      ${replaySetting()}
      ${switchRow(t('Camera close-up in TV view'), settings.tvPip !== false, `data-tvpip="${settings.tvPip !== false ? 'off' : 'on'}"`, t('When cameras are connected, show a zoomed live camera picture in TV view on a checkout or 180.'))}
      <div class="srow obsrow"><span><b>${t('TV display and Chromecast')}</b><small>${cast?.connected?.()
        ? t('Casting to {name}', { name: cast.deviceName?.() || 'TV' })
        : t('Full animated landscape TV view for a Chromecast, Google TV, or second screen.')}</small></span>
        <span class="row">${cast?.available?.() ? `<button class="${cast.connected?.() ? 'primary' : ''}" data-act="cast-toggle">${cast.connected?.() ? t('Stop casting') : t('Cast to TV')}</button>` : ''}<a class="btn ghost" href="cast.html" target="_blank" rel="noopener">${t('Open TV view')}</a></span></div>
      ${account.hosted ? '' : `<div class="srow obsrow"><span><b>${t('OBS live scoreboard overlay')}</b><small>${esc((typeof location !== 'undefined' && location.origin ? location.origin + location.pathname : '') + '#/overlay')}: ${t('a transparent scoreboard for an OBS Browser Source (add ?pos=top, ?compact=1 or ?idle=1)')}</small></span>
        <span class="row"><button data-act="copy-overlay">${t('Copy URL')}</button><a class="btn ghost" href="#/overlay" target="_blank" rel="noopener">${t('Open')}</a><a class="btn ghost" href="howto.html#obs" target="_blank" rel="noopener">${t('Guide')}</a></span></div>`}`)}
  </div>`;
  const soundStatus = `${settings.voice && !voice.none() ? (settings.eachDart ? t('Sound on, each dart') : t('Sound on')) : t('Sound off')} · ${hints ? t('checkout hints on') : t('checkout hints off')}`;
  // [id, its name, its name on a tab, how it is set (the list says), the section]: in the list's groups
  const inGame = ['game', t('In game'), t('In game'), soundStatus, game];
  const gameFirst = featureOn('gameSettingsFirst');  // then it leads, and so is the one Settings opens on
  const groups = [
    gameFirst ? [inGame] : [],
    account.hosted && account.account ? [['acct', t('Account'), t('Account'), esc(account.account.nickname ?? ''), accountPanel()]] : [],
    [['players', t('Players, darts and boards'), t('Players'), esc([players.map(p => p.name).join(', ') || t('Nobody yet'), wallName()].filter(Boolean).join(' · ')),
      playersPanel() + boardsPanel()]],
    [['look', t('Theme'), t('Theme'), t(theme.name), look],
      ['lang', t('Language'), t('Language'), langInfo().native, langSec],
      ...(gameFirst ? [] : [inGame])],
    [...(account.hosted ? [] : [['online', t('Online account'), t('Online account'), linkStatus(), linkPanel()]]),
      ...(!account.hosted && share ? [['share', t('Sharing'), t('Sharing'), share.on ? t('On') : t('Off'), sharePanel()]] : []),
      ...(canFeedBack() ? [['feedback', t('Send feedback'), t('Feedback'), '', `<div class="settings">${feedbackBox()}</div>`]] : []),
      ['help', t('Help'), t('Help'), '', `<div class="settings"><div class="row"><a class="btn ghost" href="howto.html" target="_blank" rel="noopener">${t('How to')}</a><a class="btn ghost" href="faq.html" target="_blank" rel="noopener">${t('FAQ')}</a></div>${dailyCardEnabled() ? `
        <div class="row"><button data-act="feature-tour">${t('Take a quick tour')}</button><button data-act="practice-demo">${t('Try the demo')}</button><button data-act="practice-reminder">${t('Practice reminder')}</button></div>` : ''}</div>`],
      ['whatsnew', t("What's new"), t("What's new"), '', whatsNewPanel()],
      ['about', t('About'), t('About'), appRelease() && t('Version {v}', { v: esc(appRelease()) }), aboutPanel()]],
  ].filter(g => g.length);
  const tabs = groups.flat();
  if (settingsView.tab === 'darts' || settingsView.tab === 'board') settingsView.tab = 'players';  // once tabs of their own
  if (settingsView.tab === 'sound' || settingsView.tab === 'play') settingsView.tab = 'game';  // and these two, one each
  if (!tabs.some(t => t[0] === settingsView.tab)) { settingsView.tab = tabs[0][0]; settingsView.open = false; }
  const view = settingsView.open ? settingsView.tab : '';
  $app.innerHTML = `<div class="page setpage ${settingsView.open ? 'insect' : 'atlist'}">
    ${pageHead('settings')}
    <div class="row tabs stabs" role="tablist" aria-label="${esc(t('Settings'))}">${tabs.map(([id, , name]) => {
      const active = settingsView.tab === id;
      return `<button id="stab-${id}" class="${active ? 'on' : ''}" role="tab" aria-selected="${active}" aria-controls="sect-${id}" tabindex="${active ? '0' : '-1'}" data-stab="${id}">${name}</button>`;
    }).join('')}</div>
    <div class="sethead"><button class="ghost sback" data-act="sback">${icon('<path d="M15 5l-7 7 7 7"/>')}${t('Settings')}</button></div>
    <div class="fill setbody" data-view="${view}">
      <nav class="setlist" aria-label="${esc(t('Settings'))}">${groups.map(g =>
        `<div class="rows">${g.map(([id, name, , value]) => setRow(id, name, value)).join('')}</div>`).join('')}</nav>
      <div class="setsects">${tabs.map(([id, name, , , html]) => {
        const active = settingsView.tab === id;
        return `<section class="sect ${active ? 'on' : ''}" id="sect-${id}"${active ? ` role="tabpanel" aria-labelledby="stab-${id}"` : ''}><h2>${name}</h2>${html}</section>`;
      }).join('')}</div>
    </div>
    ${pageFoot('settings')}
  </div>`;
  const stabs = document.querySelector('.stabs');
  if (stabs) {
    stabs.onkeydown = e => {
      const idx = tabs.findIndex(([id]) => id === settingsView.tab);
      let next = -1;
      if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      e.preventDefault();
      settingsView.tab = tabs[next][0];
      renderSettings();
      mark();
      document.querySelector(`[data-stab="${settingsView.tab}"]`)?.focus?.();
    };
  }
  if (was?.dataset.view === view) document.querySelector('.setbody').scrollTop = was.scrollTop;  // a tap redraws: stay where it was
  refreshStatus();
  fit();
  // the server is asked about the online account as Settings opens, and the screen drawn again if it says otherwise
  if (!was && !account.hosted) refreshLink().then(changed => { if (changed && screen === 'settings') renderSettings(); });
}
// A section opened from the list (on a phone, a step that Back undoes), and the way back to the list.
export function openSection(id) {
  const step = STACKED.matches && !SPLIT.matches && !settingsView.open;
  settingsView.tab = id;
  settingsView.open = true;
  if (step) settingsView.fromList = true;
  renderSettings();
  mark(step);
  if (step) document.querySelector('.sback')?.focus();
}
export function closeSection() {
  if (settingsView.fromList && depth) return history.back();
  settingsView.open = false;
  renderSettings();
  mark();
}

export const onAccountTab = () => screen === 'settings' && (sectShown('acct') || sectShown('share') || sectShown('feedback') || listShown());
