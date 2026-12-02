---
name: app-store-release-plan
description: "Plan to release the darts app on Google Play (Apple App Store on hold since 2026-12-02: too expensive) before the PDC World Darts Championship on TV (Christmas 2026), and the monetisation leanings so far"
metadata:
  node_type: memory
  type: project
  originSessionId: 66bd6672-001c-45ba-a156-3ea3567c06a8
  modified: 2026-11-25T00:16:07.013Z
---

The user plans to improve the app, get it working reliably, then release it on Google Play (Apple App Store on hold since 2026-12-02, see the end). Target: just before the "Xmas Darts comp" (stated 2026-11-11). Clarified 2026-11-24: this is the PDC World Darts Championship on TV (runs mid-December to early January), not a competition Sam runs himself; it matters as the season when people take up darts and search for apps.

**Decided 2026-11-19: the app will be completely free** (no paid unlock, no ads). Superseded monetisation notes from 2026-11-11:
- Freemium with a one-off paid unlock. The user proposed £1.99; I recommended £7.99–£9.99 for a camera-link unlock or £4.99 for stats only.
- Ads: the user would "rather not". My estimate was that ads earn little at ~100 weekly users.
- No use of Autodarts or Winmau software; the user was glad of that.

**Why:** release timed to the Christmas darts season; earlier side-income idea dropped on 2026-11-19 in favour of free + open source.

**2026-11-23: Sam created and paid for a personal Google Play developer account.** Next steps: Android build is a TWA (PWABuilder/Bubblewrap) of app.dartssam.co.uk, which needs /.well-known/assetlinks.json served (not built yet). Sam is unsure he can find 12 Android testers for the closed test.

**2026-11-23, later:** Play account verification pending (can't create the app yet). Commit accec98 (not pushed when noted): privacy page made Play-ready, host serves /.well-known/assetlinks.json from host.json "android" {package uk.co.dartssam.app, fingerprints}, docs/android.md (PWABuilder build, server step, all Play Console answers, listing text), docs/play (feature graphic, 4 phone screenshots 1080x2160). The auto-mode classifier refused downloading a JDK for Bubblewrap, so Sam builds the .aab himself via PWABuilder. Google sign-in inside the TWA is untested.

**How to apply:** weigh work against the pre-Christmas deadline. Store lead times matter (Apple on hold, so only Google applies for now): Google requires new personal accounts to run a 14-day closed test with 12 testers, and Apple review takes days. The repo name "dartsomni" clashes with Target's "Omni" auto-scoring product, so a new name is needed before publishing (my recommendation, not yet confirmed by the user).

**2026-11-23, build done:** PWABuilder package built (uk.co.dartssam.app, 1.0.0, code 1, notifications off, key country GB, key alias my-key-alias). Unzipped to ~/Downloads/DartsSAM-android-1.0.0 (.aab, .apk, signing.keystore, signing-key-info.txt). Upload-key SHA-256: A4:96:C1:D3:81:09:F4:03:B6:5E:00:22:E5:A2:E6:08:F7:CC:79:83:0A:CF:8B:0D:9A:DA:23:7B:4F:DD:D3:FD. Play Console still blocked: "Google is verifying your identity" + phone verification pending, so Create app not possible yet. Sam has 15 testers lined up.

**2026-11-23, account ready:** Sam's Play developer account is now set up (verification done). Next: Create app + Set up your app answers (docs/android.md step 4), closed test track with the .aab and 15 testers (step 5), then add Google's app-signing fingerprint to host.json "android" (step 3). /.well-known/assetlinks.json still 404 on the live site at this point.

**2026-11-23, reviewer sign-in:** Play's "Sign in details" says reviewers won't create accounts, and they can't receive the emailed code. Sam chose a fixed reviewer code: commit da2cac0 adds host.json "review" {"email", "code" (6 digits)}; that address signs in by email with the fixed code and gets no email. Play Console answers are in docs/android.md "App access". Pushed, live on the server (commit da2cac0) and Sam signed in with it on 2026-11-23. Never ask Sam to paste the code/address into the chat (company policy on credentials).

**2026-11-23, evening (Play Console via Chrome):** App created, all App content declarations done. Closed track "Closed testing - Alpha": all 178 countries, email list "Darts S.A.M testers" (5 so far, Sam adding more), feedback address set. Bundle library was EMPTY (the internal-testing draft never kept the .aab); this session can't read ~/Downloads, so Sam uploads the .aab himself, then I fill the release and wait for his yes before Send for review. Play shows THREE Google signing keys (classical 71:E8…, post-quantum C9:F6…, a "previous" one 7C:2A… from 17:56); all three plus upload key A4:96… are in the server's host.json "android" and live in assetlinks.json (Google's statements:list API confirms).

**2026-11-23, ~22:45: closed test SENT FOR REVIEW** (15 changes: release 1 (1.0.0) full rollout on "Closed testing - Alpha", all countries, store listing, app content, category Sports). Target audience in Play is 16+ (not 13+ as docs/android.md says). Tester list "Darts S.A.M testers" = 13 addresses (two non-Gmail: yahoo.fr, icloud.com — must be Google accounts); Sam will add more. The .aab was uploaded by copying it into the session scratchpad (Chrome file_upload refuses ~/Downloads). Next: when Google approves, copy the opt-in link from the track's Testers tab for Sam to send; the 14 days count from when 12+ are opted in; then Apply for production on the dashboard (needs notes on tester feedback).

**2026-11-23 ~23:10: closed test APPROVED and published** (Google approved within ~20 min). Opt-in link (web): https://play.google.com/apps/testing/uk.co.dartssam.app ; Play link: https://play.google.com/store/apps/details?id=uk.co.dartssam.app . Tester list now 14 (Mattntfc@gmail.com added). Next: Sam sends the link; 14 days with 12+ opted in; then Apply for production. Sam may have touched the (unneeded) internal testing track.

**2026-11-24 08:13:** Play dashboard shows 4 testers opted in (needs 12; 14-day clock not running yet). One person got in whose address Sam didn't knowingly add (likely a second Google account on their phone, or a Google Group). Earliest production apply if 12 reached 2026-11-24 is ~2026-12-08, then Google's production review.
2026-11-24: added D.logga77@gmail.com via Play Console (Closed testing - Alpha > Testers > edit list > Save changes > Save); "Darts S.A.M testers" list now 15.
2026-11-24: added gallagts@tcd.ie (non-Gmail, must be a Google account to work); list now 16. Play shows only opted-in COUNT, never names.
2026-11-24: added hofiudo@googlemail.com (googlemail = Gmail, fine); list now 17.
2026-11-24: added jlwiggy95@gmail.com; list now 18.
2026-11-24: added Chrissp27@gmail.com; list now 19 (sonicsamshop@gmail.com was already on it).

**2026-11-25 00:15: 12 testers opted in** (Sam's dashboard screenshot: "Publish a closed testing release" and "Have at least 12 testers opted-in" both ticked; "Run your closed test with at least 12 testers, for at least 14 days" still open, "Apply for production" greyed out). The 14-day clock is running; nothing to press. Earliest "Apply for production" is about 2026-12-09, provided the opted-in count stays at 12 or more throughout. Then Google's review of the application (my estimate: up to about a week), then the production release itself.

**2026-12-02: Apple App Store on hold.** Sam: "Im not sure i want to put it on Apple Store, its too expensive for now." Google Play only for the Christmas target; no Apple steps in plans until he raises it again.
