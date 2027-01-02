// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Service worker: keeps a copy of the app's own files on the device so the
// app opens and runs with no server and no network at all.
// It still tries the server first, so editing files on the server updates the app; if
// the server doesn't answer quickly the saved copy is used instead.
// Browsers only run this over https or on localhost (see docs/setup.md).
const CACHE = 'dartssam-v35-361';
// Python for the browser, for the phone's camera (Beta): 27 MB that never
// change for a given version (tools/fetch_pyodide.py's VERSION), so they are
// kept apart, not thrown away with each new version of the app, and only
// fetched by phones that use the camera.
const VISION = 'dartssam-vision-314.0.7';
// What finds a body in a picture, for the throw analyser: 17 MB, kept apart in the
// same way (tools/fetch_pose.py's VERSION and MODEL), only fetched when it is used.
const POSE = 'dartssam-pose-0.10.35-lite-1';
// Arcade Mode (Zombie Siege): Three.js, 2D art, CC0 horror audio, and optional
// .glb models. Kept in its own versioned cache so X01/Cricket players download
// 0 bytes of Arcade, and regular CACHE bumps don't refetch Arcade assets.
const ARCADE = 'dartssam-arcade-v8';
// Pre-rendered voice caller and Career Mode banter audio packs: kept apart so
// regular app CACHE bumps don't re-download multi-megabyte voice packs.
const AUDIO = 'dartssam-audio-v1';
const DATA = 'dartssam-data';  // stats saved by app.js for showing offline
const WAIT = 2500;             // ms to give the server before using the saved copy

// Everything the app needs to start, whatever it is set to. Files not listed here (a new game
// module, say) are still saved the first time they are loaded.
const FILES = [
  './', 'index.html', 'version.json', 'app.js', 'api.js', 'account.js', 'guestplay.js', 'newdefaults.js', 'reactions.js', 'track.js', 'typedart.js', 'focus.js', 'announce.js', 'update.js', 'restart.js', 'sync.js', 'stats.js', 'achievements.js', 'engine.js', 'teams.js', 'board.js', 'tv-camera.js', 'boards.js', 'bot.js', 'tournament.js', 'league.js', 'career.js', 'banter.js', 'install.js', 'voice.js', 'speech.js', 'sfx.js', 'cast.js', 'cast-tv.js', 'sharecard.js', 'replay.js', 'routine.js', 'practice.js', 'theme.js', 'i18n.js', 'gated.js', 'online.js', 'rtc.js', 'camchip.js', 'boardclaim.js', 'knockhold.js', 'pairkeep.js',
  'omni.js', 'flags.js', 'flags/flag-icons.min.css',
  'phoneui.js', 'phonecam.js', 'ask.js', 'phonecam.css', 'phonegame.css', 'screens/phonegame.js',
  'throw/analyse.js', 'throw/pose.js', 'throw/pose-worker.js', 'throw/camera.js', 'throw/clip.js', 'throw/draw.js', 'throw/saved.js', 'throw/throw.css', 'screens/throw.js',
  'screens/sharing.js', 'screens/accountpanel.js', 'screens/cameras.js', 'screens/linkflow.js', 'screens/landing.js', 'screens/tvlogin.js', 'screens/invited.js', 'screens/achievements.js',
  'screens/home.js', 'screens/hub.js', 'screens/start.js', 'screens/game.js', 'screens/earned.js', 'screens/report.js', 'screens/stats.js',
  'screens/settings.js', 'screens/playerspanel.js', 'screens/boardspanel.js', 'screens/release.js', 'screens/welcome.js', 'screens/compare.js', 'screens/guest.js',
  'screens/tournament.js', 'screens/onlinetour.js', 'screens/leagues.js', 'screens/leagueroom.js', 'screens/bracket.js', 'screens/career.js', 'opponents.js', 'screens/accuracy.js', 'screens/overlay.js', 'screens/online.js', 'screens/leftask.js', 'screens/onlinenotice.js', 'screens/bulloff.js', 'screens/invites.js', 'screens/reportplayer.js', 'screens/onlinesafety.js', 'screens/findmatch.js',
  'games/index.js', 'games/x01.js', 'games/cricket.js', 'games/clock.js', 'games/bobs27.js', 'games/shanghai.js', 'games/bermuda.js', 'games/segment.js', 'games/darts99.js', 'games/bullseye.js', 'games/rcheckout.js', 'games/countup.js', 'games/c121.js', 'games/random.js', 'games/lineweight.js', 'games/killer.js', 'games/gotcha.js', 'games/aussieRules.js', 'games/football.js', 'games/englishCricket.js', 'games/baseball.js', 'games/sports.js', 'games/sportRules.js', 'games/sportProgress.js', 'games/botFocus.js', 'games/golf.js', 'games/snooker.js', 'games/bowling.js', 'games/curling.js', 'games/sumo.js', 'games/petanque.js', 'games/free.js', 'games/zombies.js',
  'style.css', 'themes.css', 'cast.css', 'cast.html', 'manifest.json', 'home.html', 'about.html', 'privacy.html', 'terms.html', 'faq.html', 'rules.html', 'howto.html', 'obs.html', 'download.html', 'opensource.html', 'releases.html', 'compare.html', 'free-darts-scorer.html', 'site-toc.js',
  'icon.png', 'icon-192.png',
  'fonts/playpen-sans-100-800.woff2', 'fonts/source-sans-3-200-900.woff2',  // in nearly every theme (theme.js)
];
// Kept once they have been used (the fetch handler saves them), not fetched ahead: nearly 3 MB of which anyone
// uses a part. The other languages, what Career's opponents say, the other themes' lettering, the sounds (off until
// turned on), the pictures of the welcome page and the first questions, and the icons a phone takes when it installs the app.
// A new version of this worker brings along those the one before it had.
const LATER = [
  'locales/de.js', 'locales/it.js', 'locales/nl.js', 'locales/ja.js',
  'banterlines.js',
  'shots/cameras.webp', 'shots/game.webp', 'shots/stats.webp', 'icon-512.png', 'icon-maskable-512.png',
  'fonts/anton-400.woff2', 'fonts/barlow-500.woff2', 'fonts/barlow-500-ext.woff2',
  'fonts/barlow-600.woff2', 'fonts/barlow-600-ext.woff2', 'fonts/barlow-700.woff2', 'fonts/barlow-700-ext.woff2',
  'fonts/barlow-condensed-600.woff2', 'fonts/barlow-condensed-600-ext.woff2',
  'fonts/barlow-condensed-700.woff2', 'fonts/barlow-condensed-700-ext.woff2',
  'fonts/barlow-condensed-800.woff2', 'fonts/barlow-condensed-800-ext.woff2',
  'fonts/OFL-Barlow.txt', 'fonts/OFL-Barlow-Condensed.txt',
  'fonts/bungee-400.woff2',
  'fonts/rokkitt-500-800.woff2', 'fonts/russo-one-400.woff2', 'fonts/special-elite-400.woff2',
  'fonts/vt323-400.woff2',
  'audio/pub.mp3', 'audio/pub-cafe.mp3', 'audio/pub-lively.mp3', 'audio/pub-crowd.mp3',
  'audio/cheer.mp3', 'audio/cheer-2.mp3', 'audio/cheer-3.mp3', 'audio/cough.mp3', 'audio/cough-2.mp3', 'audio/cough-3.mp3',
  'audio/dart-1.mp3', 'audio/dart-2.mp3', 'audio/dart-3.mp3', 'audio/bust.mp3', 'audio/ton180.mp3', 'audio/win.mp3',
];
// Cached on demand the first time a player opens an Arcade game (never on install).
// No 3D models: which pack is used is the player's choice, and the fetch handler below keeps the models a siege really loads.
const ARCADE_FILES = [
  'arcade/sfx.js', 'arcade/zombies-stage.js', 'arcade/zombies-3d.js', 'arcade/siege-street.js',
  'arcade/vendor/three.module.min.js', 'arcade/vendor/BufferGeometryUtils.js', 'arcade/vendor/CopyShader.js',
  'arcade/vendor/EffectComposer.js', 'arcade/vendor/GLTFLoader.js', 'arcade/vendor/LuminosityHighPassShader.js',
  'arcade/vendor/MaskPass.js', 'arcade/vendor/OutputPass.js', 'arcade/vendor/OutputShader.js',
  'arcade/vendor/Pass.js', 'arcade/vendor/RenderPass.js', 'arcade/vendor/ShaderPass.js',
  'arcade/vendor/SkeletonUtils.js', 'arcade/vendor/UnrealBloomPass.js', 'arcade/vendor/meshopt_decoder.module.js',
  'arcade/art/street.webp', 'arcade/art/walker.webp', 'arcade/art/runner.webp', 'arcade/art/tank.webp', 'arcade/art/looter.webp', 'arcade/art/boss.webp', 'arcade/art/barrel.webp',
  'arcade/audio/bgm-horror.mp3', 'arcade/audio/boss-roar.mp3', 'arcade/audio/breach.mp3', 'arcade/audio/explosion.mp3', 'arcade/audio/shot.mp3',
  'arcade/audio/zombie-1.mp3', 'arcade/audio/zombie-2.mp3', 'arcade/audio/zombie-3.mp3', 'arcade/audio/zombie-4.mp3', 'arcade/audio/zombie-pain.mp3',
];
// 'no-cache': the browser asks the server whether the copy it has is still the right one, and only
// downloads the file if not. (With 'reload' everything the page had just loaded came down a second time.)
const save = (cache, url) => cache.add(new Request(url, { cache: 'no-cache' })).then(() => true, () => false);
// One of LATER that an earlier version kept: this version's, or that same copy if the server can't be reached.
const bringAlong = async (cache, url) => {
  const old = await caches.match(url);
  if (old && !await save(cache, url)) await cache.put(url, old).catch(() => {});
};
// Video streams use byte ranges. Cache.put rejects 206 and a cached whole
// response cannot satisfy a seek. Leave playback to the browser.
const parseUrl = u => { try { return new URL(u, location.href); } catch { return null; } };
const isVideo = url => /\.(mp4|webm)$/i.test(url.pathname);
const isArcadeUrl = u => !!parseUrl(u)?.pathname.startsWith('/arcade/');
const cacheFirst = (bucket, req) => caches.open(bucket).then(async c => (await c.match(req)) || fetch(req).then(res => {
  if (res.ok && res.status !== 206) { const put = c.put(req, res.clone()); put?.catch?.(() => {}); }
  return res;
}).catch(() => Response.error()));

self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => Promise.all([...FILES.map(f => save(c, f)), ...LATER.map(f => bringAlong(c, f))])).then(() => self.skipWaiting())
));
self.addEventListener('activate', e => e.waitUntil(
  // drop caches left over from earlier versions and the app's earlier names
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== DATA && k !== VISION && k !== POSE && k !== ARCADE && k !== AUDIO).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));

// The page sends the list of files it loaded before this worker took over.
// Before it reloads onto a new version it asks for the server to be tried first again.
self.addEventListener('message', e => {
  if (e.data?.fresh) slowUntil = 0;
  if (e.data?.cacheArcade) {
    e.waitUntil(caches.open(ARCADE).then(async c => {
      await Promise.all(ARCADE_FILES.map(async f => (await c.match(f)) || save(c, f)));
    }));
  }
  if (!Array.isArray(e.data?.cache)) return;
  const validUrls = e.data.cache.filter(u => typeof u === 'string' && parseUrl(u));
  const appUrls = validUrls.filter(u => !isArcadeUrl(u) && !isVideo(parseUrl(u)));
  const arcadeUrls = validUrls.filter(isArcadeUrl);
  e.waitUntil(Promise.all([
    appUrls.length ? caches.open(CACHE).then(c => Promise.all(appUrls.map(u => save(c, u)))) : null,
    arcadeUrls.length ? caches.open(ARCADE).then(c => Promise.all(arcadeUrls.map(u => save(c, u)))) : null,
  ]));
});

let slowUntil = 0;  // the server didn't answer in time: don't keep the app waiting for a while
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/invite/') || url.pathname.startsWith('/api/') || url.pathname.startsWith('/admin')
      || url.pathname.startsWith('/downloads/')) return;  // the apps to download are far too big to keep a copy of
  if (e.request.destination === 'video' || isVideo(url)) return;
  if (url.pathname.startsWith('/vision/pyodide/')) {  // fixed files: the saved copy first
    e.respondWith(cacheFirst(VISION, e.request));
    return;
  }
  if (url.pathname.startsWith('/vision/pose/')) {
    e.respondWith(cacheFirst(POSE, e.request));
    return;
  }
  if (url.pathname.startsWith('/arcade/vendor/')) {  // versioned 3D engine files: saved copy first
    e.respondWith(cacheFirst(ARCADE, e.request));
    return;
  }
  if (url.pathname.startsWith('/audio/banter/') || url.pathname.startsWith('/audio/caller/')) {
    // Manifest refreshes over network; individual MP3 voice clips are served cache-first.
    if (!url.pathname.endsWith('.json')) {
      e.respondWith(cacheFirst(AUDIO, e.request));
      return;
    }
  }
  const bucket = url.pathname.startsWith('/arcade/') ? ARCADE : CACHE;
  const fresh = fetch(e.request).then(res => {
    if (res.ok && res.status !== 206) { const copy = res.clone(); return caches.open(bucket).then(c => c.put(e.request, copy)).then(() => res); }
    return res;
  });
  e.waitUntil(fresh.catch(() => {}));  // a slow answer is still saved for next time
  e.respondWith((async () => {
    const saved = await caches.match(e.request, { ignoreSearch: true });
    if (!saved) return fresh.catch(() => Response.error());
    if (Date.now() < slowUntil) return saved;
    const res = await Promise.race([fresh.catch(() => null), new Promise(done => setTimeout(done, WAIT, 'slow'))]);
    if (res === 'slow') slowUntil = Date.now() + 30000;
    return res && res !== 'slow' ? res : saved;
  })());
});
