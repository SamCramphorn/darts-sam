---
name: search-engines
description: "SEO for dartssam.co.uk built 2026-11-23 (server/seo.py, home.html, compare.html, autoscoring.html, docs/search.md); Sam's goal is to rank for \"darts autoscorer\" against Autodarts and DartCounter; what is deployed/untried and the deferred minors"
metadata:
  node_type: memory
  type: project
  originSessionId: 354e562d-0545-4931-a01f-4584ffd073a8
  modified: 2026-11-23T08:25:16.094Z
---

Sam asked 2026-11-23 for SEO so Darts S.A.M "appears when someone puts in Darts AutoScorer in Google" and to "lead this and combat Dart Counter & AutoDarts". Built and pushed that day (commits f17de92, swept up by another session under a wrong title, and 6225275).

- At the home address `/` is now static `web/home.html` (a copy of renderLanding's welcome: change one, change the other). The app address gets `X-Robots-Tag: noindex`. Canonical, og: and JSON-LD come from the server (seo.py), with the address taken from settings.
- `compare.html`: facts about the rivals checked 2026-11-23 from their own sites. Autodarts has **Lens** (phone-camera autoscoring, free for 5 matches a month; Plus costs £5.99 a month). DartCounter has no camera scoring of its own (Target Omni partner). Re-check before changing any claim.
- JSON-LD won't give a "Free" rich result without ratings. Never invent ratings.
- Sam's own jobs (Search Console, Bing, store listing text, GitHub topics, r/Darts post) are in docs/search.md. None are done yet as far as I know.
- Not yet deployed or seen live as of 2026-11-23: needs the usual server pull.

**Deferred minors** (the reviewer's):
- `/index.html` at the home address still serves the app shell, with home.html's preview lines
- HEAD requests for robots.txt and sitemap.xml give 404
- old service workers on the home origin are never unregistered
- `#signin` is dropped by `/play`
- an empty description gives an empty og:description

**Why:** the app store launch before Christmas is when people will search. See [[app-store-release-plan]] and [[ui-genuine-not-ai]] (the copy keeps to that voice).
