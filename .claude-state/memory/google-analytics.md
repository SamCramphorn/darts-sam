---
name: google-analytics
description: "Google Analytics on the hosted site (commit ef48f2b, 2026-11-22): consent bar first, Sam's IP skipped server-side; what Sam chose and what is unconfirmed"
metadata:
  node_type: memory
  type: project
  originSessionId: e4678845-8d26-4652-a9ec-577e58aa1ef8
  modified: 2026-11-22T23:47:28.099Z
---

On 2026-11-22 Sam asked for Google Analytics on the app and home page, excluding his own IPs. He chose: GA with a cookie banner (Allow / No thanks, Google's script only fetched after Allow), and his IPs skipped by the server (pages sent to `"analytics_skip_ips"` carry neither GA nor Cloudflare's counter). Built in ef48f2b and pushed; setup steps in docs/hosting.md ("Google Analytics").

GA stream is `darts-sam` for https://dartssam.co.uk, ID starts `G-DL7X`. Sam's home IPv4 was 94.3.241.189 on 2026-11-22 (no IPv6; the site has no AAAA records, so only IPv4 matters). The privacy page promises 2-month GA retention and says the app sends only the kind of screen.

**Live 2026-11-22:** Sam added the keys and deployed; I confirmed the site runs ef48f2b and sends no counters to 94.3.241.189. Sam said "Done" to switching off "Page changes based on browser history events". Not yet confirmed: that the bar shows and Realtime counts a visit from another address (phone on mobile data).

**Why:** He wants to see what users view most, without his own visits.

**How to apply:** new app screens are counted through `counted()` in web/app.js; never send names/ids. Related: [[hosted-trial-go-live]], [[ui-genuine-not-ai]].
