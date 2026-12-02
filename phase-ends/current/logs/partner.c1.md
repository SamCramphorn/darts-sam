# partner.c1 — site review fixes (2026-12-02)

## Changed
1. Header nav: About link removed from `site-nav` in all 12 web/*.html (incl. about.html's aria-current one); footer About kept. `landing.js:31` SITE_PLACES drops about.html.
2. landing.js top: new `hero` (Open the app button `data-act="land-top"` + `Download for webcam scoring` link + home's small print). `account.front`: hero carries `id="signin"`, card = ''. Not front (app's own address, signed out): hero, then sign-in card below (`#signin` = card; land-top scrolls to it; googleButton needs `#gbtn`). Door page (`account.home && !account.front`) still renders card only, unchanged.
3. Tally in hero small print: `<span id="tally-hero" hidden>` in home.html + landing.js; filled by home.html inline script / landing.js `showTally()`; stays hidden when api/tally fails.
4. Under cameras.webp: verbatim autoscoring.html:75-76 sentence "Scoring real darts works, but wires, shadows and flights still fool it now and then, so expect to tune it for your own board."
5. `<p><a href="download.html">Download</a></p>` after camera steps (home + landing).
6. Games h2 wrapped in link to rules.html (home + landing).
7. "Tap any picture to enlarge." dropped from hero caption (home, landing, 4 locale keys+values).
8. style.css:1303 — selector is `.shot figcaption` (brief said `.site figcaption`): 14px -> 15px, `/* was 14px */`.
9. compare.html:83 webcam price line.
Locales de/it/nl/ja: unused 'Free to use, no adverts, open source under AGPL-3.0.' replaced by home's small-print key; added 'Download for webcam scoring', '{darts} darts thrown so far.', accuracy line.

## Commands
- `bash tools/run.sh web-tests -- .venv/bin/python -m tests` -> All passed (32 suites).
- nav grep: no about.html left in any `site-nav`.
