---
name: guest-play
description: "Playing on the website without signing in: built 2026-11-30 on branch guest-play (not on main), how it works, what Sam decided, and what is left before it can come in"
metadata:
  node_type: memory
  type: project
  originSessionId: ed9281f1-6563-4aa0-9138-ab7131355226
  modified: 2026-11-30T21:59:13.761Z
---

Sam approved this on 2026-11-30 ("yes, this is good", then "Looks great, go ahead" to my plan), as the biggest lever for "what to do next" in his push to get the website to 9/10 (see [[ui-genuine-not-ai]]). **Built and committed on branch `guest-play`, not merged**: `8280946` (a separate fix, see below) and `0340f53`, on top of main's `a89c132`.

**What he agreed to (my three points, unchanged by him):** "Open the app" lands a signed-out visitor on the Play screen with "Sign in" in the header and a line saying games are kept on this device; a guest can add players and play any game by hand, while Stats, Cameras and Settings ask them to sign in; on signing in, their players and games go into the account.

**How it works, for whoever picks it up:**
- The app was already offline-first (sync.js) and already kept its queue when the server says "not signed in" (api.js). So a guest is someone playing offline who has not signed in. `account.js` gained `guest`, `signedOut`, `play()` and `ask()` beside `locked`. At the app's own address, when the home page is elsewhere (the live setup), a signed-out visitor is a guest at once; where home and app share an address the welcome page comes first until "Play without signing in" (remembered as `guest` on the device).
- `api()` and the live connection in app.js, and the live scoreboard in screens/overlay.js, send nothing while `account.signedOut`: that getter goes by last time until the server answers, which matters because the first run of the walk-through showed a queued player's name could otherwise be offered to the server on a return visit. The privacy page's sentence ("not sent to the site") depends on this.
- `screens/guest.js` is the page Stats, Cameras and Settings show a guest. The site's "Sign in" links go to `play#signin` (the sign-in page) and "Open the app" to `play`.
- Signing up by email with a name the guest already gave a player: the account takes the name alone and the nameless player that came with the account is removed (welcome.js). Google and Apple sign-ups merge by name already (sync.js pushPlayers).

**Checked:** 355 app tests (5 new in tests/account.test.mjs) and a headless walk-through at phone and desktop sizes on a copy with home and app at two addresses: guest play, a return visit (only `GET /api/me` goes out), the three walls, the sign-in page and back, email sign-in, players and the game arriving in the account. **Not checked:** a real phone, Google or Apple sign-in (email only, in dev mode), the shared-address setup in a browser (its rules are unit-tested), tournaments and career as a guest.

**Left before it comes into main:**
- Another session was adding translations to nearly every app file that evening (web/i18n.js, web/locales/de|it|ja|nl.js, `t()` round strings). The branch is on the code from before that, so it needs rebasing once that work is on main, the new strings wrapped and translated, and the app's own copy of the home page (screens/landing.js) given the new top that home.html has.
- `8280946` is a fix that belongs on main regardless: since 26 November (37c5e80, the country picker) the name field on the first-run "What's your name and country?" screen was 8px wide on phone and desktop. I told Sam; he had not said whether to bring it in on its own.

How to see it: a host server from the branch's folder with `"site"` and `"home"` at two addresses (see [[screenshots-recipe]]); email sign-in in dev mode prints "Your Darts S.A.M sign-in code is 123 456" to the server's output.
