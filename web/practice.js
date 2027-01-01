// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

import { buildBoard, dartLabel, value } from './board.js';
import { x01Stats } from './stats.js';
import { dayKey, daysInARow } from './routine.js';
import { t } from './i18n.js';

export function practicePlay(pid, practice = { rounds: 5 }) {
  if (practice.aim != null) {
    return { gameId: 'segment', ids: [pid], opts: { seg: practice.aim, counts: 'double', darts: 30, practice } };
  }
  return { gameId: 'countup', ids: [pid], opts: { rounds: practice.rounds, practice } };
}

// Start with the weakest double, then rotate on returning days. Keep the
// original checkout figures and drill scores separate from Count Up.
export function dailyDouble(store, pid, choices, date = new Date()) {
  const day = dayKey(date), rows = store.get('dailyDoubles', []);
  const last = rows.find(r => r.pid === pid);
  if (last?.day === day) return last;
  if (!choices?.length) return null;
  const next = (choices.findIndex(d => d.aim === last?.aim) + 1) % choices.length;
  const focus = { ...choices[next], pid, day, results: [] };
  store.set('dailyDoubles', [...rows.filter(r => r.pid !== pid), focus]);
  return focus;
}

// Keep the same target across retries. The last five sessions before today
// set the pace. Each weekday adds a different stretch to that baseline.
export function dailyGoal(history, pid, date = new Date()) {
  const day = dayKey(date);
  const mine = history.filter(r => r.pid === pid);
  const today = mine.filter(r => r.day === day);
  const previous = mine.filter(r => r.day < day).slice(-5);
  const pace = previous.length ? previous.reduce((n, r) => n + r.score, 0) / previous.length : 120;
  const target = today[0]?.target ?? Math.min(900, Math.round(pace) + [5, 10, 5, 15, 10, 20, 15][date.getDay()]);
  return { target, best: today.length ? Math.max(...today.map(r => r.score)) : null };
}

// Days in a row the day's own target was reached (each score is kept with it).
export function dailyBeaten(history, pid, date = new Date()) {
  return daysInARow(new Set(history.filter(r => r.pid === pid && r.score >= r.target).map(r => r.day)), date);
}

export function savePractice(store, match, state) {
  if (!match.opts?.practice) return;
  if (match.gameId === 'segment') {
    const rows = store.get('dailyDoubles', []);
    const focus = rows.find(r => r.pid === match.playerIds[0] && r.day === match.opts.practice.day && r.aim === match.opts.seg);
    if (!focus) return;
    focus.results = focus.results.filter(r => r.id !== match.id);
    if (state?.winner != null) focus.results.push({ id: match.id, hits: state.hits[0] });
    store.set('dailyDoubles', rows);
    return;
  }
  if (match.gameId !== 'countup') return;
  const history = store.get('practiceResults', []).filter(r => r.id !== match.id);
  if (state?.winner != null) {
    const pid = match.playerIds[0], date = new Date(match.log.at(-1).ts);
    const { target } = dailyGoal(history, pid, date);
    history.push({ pid, id: match.id, day: dayKey(date), score: state.total[0], target });
  }
  store.set('practiceResults', history.slice(-365));
}

export function resultHtml(match, state, store, sheet) {
  if (match.gameId === 'x01' && !match.online && !match.opts.tournament && !match.opts.career) {
    const human = sheet.bots.map((bot, i) => bot ? null : i).filter(i => i != null);
    if (human.length !== 1) return '';
    const stats = x01Stats([{ ...sheet, me: human[0] }]);
    if (stats?.average == null) return '';
    const target = Math.min(900, Math.round(stats.average * 5) + 5);
    return `<div class="practice-result">
      <b>${t('3-dart average')} · ${stats.average.toFixed(1)}</b>
      <p>${t('{n} points in 15 darts', { n: target })}</p>
      <button class="primary" data-act="practice-next" data-score="${target}" data-seat="${human[0]}">${t('Start 15-dart practice')}</button>
    </div>`;
  }
  if (match.gameId === 'segment' && match.opts?.practice) {
    const hits = state?.hits?.[0] ?? 0;
    const total = match.opts.darts ?? state?.thrown?.[0] ?? 30;
    const pct = total ? Math.round((hits / total) * 100) : 0;
    const aim = match.opts.seg;
    const target = aim === 25 ? t('Bull') : `D${aim}`;
    const rows = store?.get?.('dailyDoubles', []) ?? [];
    const focus = rows.find(r => r.pid === match.playerIds?.[0] && r.day === match.opts.practice.day && r.aim === aim);
    const best = Math.max(hits, ...(focus?.results?.map(r => r.hits) ?? []));
    const x01Rate = focus?.darts ? Math.round((focus.hit / focus.darts) * 100) : null;
    const diff = x01Rate != null ? pct - x01Rate : null;
    const x01Line = x01Rate != null
      ? `<p>${t('X01 on {target}: {pct}% ({hit}/{total})', { target, pct: x01Rate, hit: focus.hit, total: focus.darts })}${
          diff !== 0 ? ` · ${diff > 0 ? `+${diff}%` : `${diff}%`}` : ''}</p>`
      : '';
    return `<div class="practice-result">
      <b>${t('Daily focus · {target}', { target })} · ${t('{hits} of {total} hit', { hits, total })} (${pct}%)</b>
      <p>${t('Best today: {n}', { n: `${best}/${total}` })}</p>
      ${x01Line}
    </div>`;
  }
  if (!match.opts.practice || match.gameId !== 'countup') return '';
  const score = state.total[0], pid = match.playerIds[0];
  const history = store.get('practiceResults', []);
  const previous = history.filter(r => r.pid === pid && r.id !== match.id).at(-1);
  const target = match.opts.practice.target;
  const rival = match.opts.practice.opponent;
  const next = Math.min(900, score + 5);
  return `<div class="practice-result">
    <b>${t('{n} points in 15 darts', { n: score })}</b>
    <p>${t('Average per visit: {n}', { n: (score / 5).toFixed(1) })}
      ${previous ? ' · ' + t('Last score: {n}', { n: previous.score }) : ''}</p>
    ${Number.isInteger(target) ? `<p>${score >= target ? t('Goal reached!') : t('{n} points short', { n: target - score })} · ${t('Target {n}', { n: target })}</p>` : ''}
    ${Number.isInteger(rival) ? `<p>${score === rival ? t('Draw') : score > rival ? t('You won the challenge!') : t('Try again')}</p>` : ''}
    <button class="primary" data-act="practice-next" data-score="${next}">${score === 900 ? t('Repeat the perfect score') : t('Aim for {n} next', { n: next })}</button>
    <button class="ghost" data-act="practice-share" data-score="${score}">${t('Challenge a friend')}</button>
  </div>`;
}


function dialog(title, body) {
  const box = document.createElement('dialog');
  box.className = 'practice-dialog';
  box.setAttribute('aria-label', title);
  box.innerHTML = `<form method="dialog"><button class="ghost">${t('Close')}</button></form>
    <h2>${title}</h2>${body}`;
  document.body.append(box);
  box.addEventListener('close', () => box.remove(), { once: true });
  box.showModal();
  return box;
}

export function demo() {
  const box = dialog(t('Try three darts'), `<p>${t('Tap the board three times. Nothing here is saved.')}</p>
    <svg aria-label="${t('Dartboard')}"></svg>
    <output aria-live="polite">0 / 3</output>
    <button class="primary" data-reset>${t('Try again')}</button>`);
  const darts = [];
  const board = buildBoard(box.querySelector('svg'), d => {
    if (darts.length === 3) return;
    darts.push(d);
    board.showDarts(darts);
    box.querySelector('output').textContent = darts.map(dartLabel).join(' + ') + ' = ' +
      darts.reduce((sum, dart) => sum + value(dart), 0);
  });
  box.querySelector('[data-reset]').onclick = () => {
    darts.length = 0;
    board.showDarts([]);
    box.querySelector('output').textContent = '0 / 3';
  };
}

export function calendar(time, now = new Date()) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Invalid time');
  const start = new Date(now);
  const [hour, minute] = time.split(':').map(Number);
  start.setHours(hour, minute, 0, 0);
  if (start <= now) start.setDate(start.getDate() + 1);
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z/, 'Z');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Darts SAM//Practice//EN',
    'BEGIN:VEVENT', 'UID:' + stamp + '-practice@dartssam.co.uk', 'DTSTAMP:' + stamp,
    'DTSTART:' + dayKey(start).replaceAll('-', '') + 'T' + time.replace(':', '') + '00',
    'DURATION:PT10M', 'RRULE:FREQ=DAILY', 'SUMMARY:Darts S.A.M - 15 darts',
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0S', 'DESCRIPTION:Time for darts',
    'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

export function reminder() {
  const box = dialog(t('Practice reminder'), `<form>
    <label>${t('Daily at')} <input type="time" value="19:00" required></label>
    <p>${t('Import the downloaded event into your calendar. Change or remove it there at any time.')}</p>
    <button class="primary">${t('Download calendar event')}</button></form>`);
  box.querySelector('form:last-child').onsubmit = e => {
    e.preventDefault();
    const file = new Blob([calendar(box.querySelector('input').value)], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = 'darts-practice.ics';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    box.close();
  };
}

// A challenge includes only the score. No name, account or game identifier.
export function challengeScore(hash) {
  const m = /^#\/hub\?beat=(\d{1,3})$/.exec(hash);
  return m && Number(m[1]) <= 900 ? Number(m[1]) : null;
}

export function challengePlay(pid, score) {
  return practicePlay(pid, { rounds: 5, target: Math.min(900, score + 1), opponent: score });
}

export function shareChallenge(score, origin) {
  const url = new URL('/#/hub?beat=' + score, origin).href;
  const box = dialog(t('Challenge a friend'), `<p>${t('{n} points in 15 darts', { n: score })}</p>
    <input type="url" readonly aria-label="${t('Challenge link')}">
    <button class="primary">${t('Copy link')}</button>`);
  const input = box.querySelector('input'), button = box.querySelector('.primary');
  input.value = url;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(url);
      button.textContent = t('Copied!');
    } catch {
      input.focus();
      input.select();
      button.textContent = t('Copy the selected link');
    }
  };
}

export function weeklyScores(history, today = new Date()) {
  const start = new Date(today);
  start.setDate(start.getDate() - (start.getDay() + 6) % 7);
  const monday = dayKey(start), end = dayKey(today);
  const best = new Map();
  for (const r of history) {
    if (r.day >= monday && r.day <= end && r.score > (best.get(r.pid) ?? -1)) best.set(r.pid, r.score);
  }
  return [...best].sort((a, b) => b[1] - a[1]);
}
