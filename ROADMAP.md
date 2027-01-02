# Darts S.A.M — Master Product Roadmap

**Updated:** 2026-12-18 · **Maintainer:** Sam Cramphorn · **Execution Model:** Small, independently shippable vertical slices (1–4 hours each) built for autonomous overnight agent runs.

---

## Team handoff · 18 December

Apple App Store and Google Play work is paused. Online, Career and Arcade stay behind their existing flags. These assignments describe the work queue for each team member. They do not start scheduled jobs.

| Owner | Implemented locally | Next work |
| --- | --- | --- |
| Online backend | Cached completion and camera figures, new head-to-head results by account, 1v1 claims after disconnect, Career tier from hosted settings | Finish SOC-02 with three-dart averages, pace and preservation of actual darts in match history after forfeits. Cover direct home-server changes to Career and Zombie records. |
| Social and Career | Friend cards, accept and decline prompts, Career tier display, forfeit controls | Verify the full disconnect flow on two devices, finish the Career rules and language audit, prepare opponent voice choices for Sam. |
| Arcade | Local Daily runs, gated Arcade tab, TV scoreboard for up to four players | Complete ZMB-02 wave sync, then ZMB-03 rules, translations and co-op balance simulations. Sam tests on the board before rollout. |
| Integration and tournaments | Invite link previews, formatted sharing, local checks across clients and themes | Check ONL-06 against the existing ONL-15 close-ups. Verify launch readiness with Sam. After Online validation, implement shared QR brackets (UX-02), then scheduling and check-in (UX-03). |

Sam handles live operations, repository history changes, physical rig tests and release decisions. Confirm what is already complete before repeating any operations. Public challenges wait for enough active players.

## Overnight Autonomous Execution Protocol

When an autonomous agent picks up work from this roadmap:
1. **Pick the next slice:** Choose the highest-priority slice with status `[ ]`, `Autonomy: safe`, and all `Dependencies` marked `[x]` (or `None`). Follow the **Recommended Sequencing** below unless Sam specifies a track.
2. **Mark progress:** Set status to `[~]` when starting, `[x]` when all acceptance criteria pass, or `[!]` if a Sam-only blocker is discovered.
3. **Stay strictly local & safe:**
   - Never touch live production servers, DNS, credentials, OAuth apps, app-store submissions, or physical cameras (`Autonomy: needs-sam`).
   - Run local verification against a **throwaway data directory** with sharing/upload turned off.
   - Keep unfinished public features behind feature flags (`ONLINE_ON_MENU`, `CAREER_ON_MENU`, `ARCADE_ON_MENU`).
   - Register every new `web/` file in `web/sw.js` and verify all 5 themes (including *Chalk & Oche*).
4. **Verify before finishing:** Run `.venv/bin/python -m tests` and `node --test tests/*.mjs` (both must pass), perform the slice's local hand-try check, and do **not** push or deploy unless Sam explicitly asks.

**Status legend:** `[ ]` todo · `[~]` in progress · `[x]` done · `[!]` blocked on Sam

### Recommended Cross-Track Sequencing (First 8 Milestones)
1. **Camera Health Polish** (`CAM-02`, `CAM-03`; `CAM-01` needs Sam) — eliminates setup/knock churn before players invite friends.
2. **Online v1 Core** (`ONL-01` → `ONL-05`) — zero-paywall private link/QR rooms + hands-free camera oche flow.
3. **Social & Trust** (`SOC-01` → `SOC-03`) — friends, real presence, cached objective reputation, and DNF rules.
4. **Career Mode Launch** (`CAR-01`, `CAR-03`; `CAR-02`/`CAR-04` need Sam) — solo progression white space neither rival has.
5. **Zombie Siege Launch** (`ZMB-01` → `ZMB-03`; `ZMB-04`/`ZMB-05` need Sam) — high-shareability solo & online co-op arcade hook.
6. **Share Cards & Online v1.5** (`UX-01`, `ONL-06`) — Discord/WhatsApp invite cards + opt-in ephemeral board snapshots.
7. **Multi-Board QR & Scheduled Online Tournaments** (`UX-02`, `UX-03`) — extends live local tournaments (`TOURNAMENT_ON_MENU = true`) to multi-board pub/club nights and scheduled online brackets with check-in & auto-progression.
8. **Online v2 Public Lobbies** (`ONL-08`) — open-challenges board once organic player density is established.

---

## Track 1: Online Play & Social

**Design Spec:** [2026-12-07-online-play-and-social-design.md](docs/superpowers/specs/2026-12-07-online-play-and-social-design.md) · **Flag:** `ONLINE_ON_MENU = false` (`?online=1` on `localhost`/`server-sam`)

### `ONL-01` — Room Storage, HTTP API & WS Multiplex Hub
- **Status:** `[x]`
- **Goal & Player Value:** Lay the thin, OpenCV-free room backbone so two devices can create, join, and sync live dart events over the existing `/ws` connection with zero server video load.
- **Scope & Key Files:** `server/hoststore.py` (`online_matches` table with multi-seat `seats_json`), `server/rooms.py` (new in-memory hub), `server/host.py` (`/api/rooms`, `/api/rooms/join`, `/api/rooms/{id}`, `/start`, `/leave`, `/ws` room multiplex, `Tries` rate limits, 30m idle sweep), `tests/test_online.py`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` passes new `tests/test_online.py` covering room CRUD, CSRF/auth, turn authority rejection, `ev` validation, and live WS broadcast between two authenticated sockets.
  - Local hand-try: start `.venv/bin/python -m server.host` on throwaway data and verify two curl/WS clients create, join, start, and exchange dart events cleanly.
- **Dependencies:** None
- **Autonomy:** `safe`

### `ONL-02` — Private `#/online` Hub, Inline SVG QR, Invite Links & 2P X01 Live Sync
- **Status:** `[x]`
- **Goal & Player Value:** Deliver the 10-second friend-lobby wedge that beats DartCounter/AutoDarts: create a private room, scan an inline SVG QR code or tap a link (`#/online/join/ABC123`), and play a live 2-player X01 match.
- **Scope & Key Files:** `web/screens/home.js` (`ONLINE_ON_MENU`, `onlineEnabled()`), `web/app.js` (top-level `Online` nav item + `#/online` routes), `web/screens/online.js` (new hub + waiting room + zero-dep inline SVG QR), `web/online.js` (new WS room client), `web/screens/game.js` (turn ownership lock, live opponent dart animations), `web/style.css`, `web/sw.js`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass (including `sw.js` manifest and QR SVG tests).
  - Local hand-try: two browser profiles with `?online=1` create an X01 room, join via code/link, scan/inspect QR across all 5 themes, and play a full leg to completion.
- **Dependencies:** `ONL-01`
- **Autonomy:** `safe`

### `ONL-03` — Reconnect Grace, `opId` Dedupe, Dual-Client Anti-Spoof & 7-Day Pending Sync
- **Status:** `[x]`
- **Goal & Player Value:** Make online play rock-solid on flaky pub/home Wi-Fi: reloads auto-resync, retries never double-score, spoofed wins are caught without porting `engine.js` to Python, and closing a tab on match dart never loses history.
- **Scope & Key Files:** `server/rooms.py` (15s/45s heartbeats, 120s grace timer, 32-entry `opId` ring buffer, `sinceSeq` resync, `room.confirm`/`room.dispute`), `server/host.py` (`GET /api/rooms/pending`, `POST /api/rooms/{id}/ack`), `web/online.js`, `web/sync.js`, `web/screens/game.js` (reconnecting & opponent-disconnected banners), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify `opId` idempotency, stale `baseSeq` resync, `confirming` → `finished` vs. `disputed`, and 7-day pending sync pull + ack.
  - Local hand-try: reload one browser mid-leg and close the winner's tab immediately on match dart; verify clean resume and match persistence in both accounts' `darts.db`.
- **Dependencies:** `ONL-02`
- **Autonomy:** `safe`

### `ONL-04` — Unified Undo/Correction Protocol, Input Badges & Quick Reactions
- **Status:** `[x]`
- **Goal & Player Value:** Beat both rivals on hands-free camera ergonomics and zero-drama misread fixes: 5s `visithold` unilateral undo/edit, pre-Dart-1 `Correction Request` (Accept/Reject), server-verified `Multi-Cam` / `Phone Cam (Beta)` / `Manual` badges, and muteable 4-pill reactions.
- **Scope & Key Files:** `server/rooms.py` (`room.undo`, `room.edit`, `room.correct.req`/`res`, Dart-1 lock, `relay.cameras()` badge check, rate-limited `room.react`), `web/online.js`, `web/screens/game.js` (correction banner, input badges, 4-pill `.banter` reactions hidden in `Simple mode`), `tests/test_online.py`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Automated tests cover all 3 correction phases (pre-handoff, pre-Dart-1 Accept/Reject/15s timeout, locked post-Dart-1) and reaction allowlist/rate limit.
  - Local hand-try: fix a dart inside 5s `visithold`, send and accept/reject a post-handoff correction, confirm lock after opponent throws Dart #1, and test `Simple mode` reaction suppression.
- **Dependencies:** `ONL-03`
- **Autonomy:** `safe`

### `ONL-05` — Multi-Game Unlock, Local Guests / Cross-Board 2v2, TV Parity & Rematch
- **Status:** `[x]`
- **Goal & Player Value:** Unlock every `engine.js` mode online (Cricket, Killer, Shanghai, seeded Zombie Siege), let two players share a living-room board against two remote friends, keep 10-foot TV/Cast broadcast-clean, and add 1-tap `Rematch`.
- **Scope & Key Files:** `server/host.py` (`/api/rooms/{id}/seats`), `server/rooms.py` (`room.rematch`, host-locked `opts.seed`), `web/screens/online.js` (`+ Add local player`, 10-foot TV QR split layout), `web/screens/game.js` (`tvRemainHtml` online strip, 1-tap `Rematch`), `tests/test_online.py`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Automated tests verify multi-seat authority (`controllerAccountId`), seeded Zombie Siege deterministic replay across 2 clients, and rematch room handoff.
  - Local hand-try: play a 2v2 cross-board match (2 seats per browser) and a seeded Cricket/Zombie Siege match, check TV landscape view, and trigger a 1-tap rematch.
- **Dependencies:** `ONL-04`
- **Autonomy:** `safe`

### `SOC-01` — Rotatable Friend Codes, Friendships, Block Controls & Real Presence
- **Status:** `[x]`
- **Goal & Player Value:** Turn one-off invite links into recurring play with privacy-first rotatable friend codes (zero email exposure), block controls, and honest friend-only presence (`Online`, `In Lobby`, `In Match`, `Offline`).
- **Scope & Key Files:** `server/hoststore.py` (`friend_codes`, `friendships`), `server/host.py` (`/api/friends*`), `server/rooms.py` (friend-only `presence` broadcasts, silent drop for blocked users), `web/screens/online.js` (Friends section inside `#/online`), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify code rotation, request/accept/decline/block, silent drop of blocked requests/invites, and presence privacy (non-friends never receive broadcasts).
  - Local hand-try: add a friend via 6-char code between two browser profiles, observe real-time presence transitions (`Online` → `In Lobby` → `In Match`), and test block/remove.
- **Dependencies:** `ONL-02`
- **Autonomy:** `safe`

### `SOC-02` — Cached `account_profiles`, Objective Reputation & DNF/Forfeit Rules
- **Status:** `[x]`
- **Goal & Player Value:** Replace DartCounter's toxic 1-star ratings with non-gameable objective trust metrics (3DA, completion %, camera-verified %, turn pace) and fair DNF protection when an opponent quits mid-match.
- **Scope & Key Files:** `server/hoststore.py` (`account_profiles`), `server/host.py` (lazy profile refresh on `PUT /api/matches/{id}`, `POST /api/rooms/{id}/forfeit`, `GET /api/profiles/{id}`), `server/rooms.py` (pre-Leg-1 void vs. post-Leg-1 forfeit accounting), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify zero cross-account `darts.db` reads, pre-Leg-1 void vs. post-Leg-1 win + actual-darts-only preservation, and `matches_dnf` increment on quitter only.
  - Local hand-try: disconnect one browser before Leg 1 ends and after Leg 1 ends, claim forfeit after grace (shortened in test), and verify profile stats update accurately.
- **Dependencies:** `ONL-03`, `SOC-01`
- **Autonomy:** `safe`

### `SOC-03` — Profile Cards, Online H2H & 1-Tap Friend Invites in `#/online`
- **Status:** `[x]`
- **Goal & Player Value:** Give players instant social context before throwing—1-tap friend invites with live toast accept/decline, compact profile cards (3DA, completion %, cam %, Career tier, Zombie wave), and local H2H drilldown keyed by `accountId`.
- **Scope & Key Files:** `web/screens/online.js` (1-tap invite chips, profile drawer), `web/online.js` (live invite toast banner), `web/stats.js` (`headToHead()` stable `accountId` matching), `web/screens/stats.js`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Automated tests verify H2H aggregation across nickname changes (via `accountId`) and profile card rendering with partial/null fields.
  - Local hand-try: send a 1-tap invite from `#/online`, accept from the opponent's toast banner, and open the friend's profile card + H2H history.
- **Dependencies:** `SOC-02`
- **Autonomy:** `safe`

### `ONL-06` — Ephemeral Board Snapshots (v1.5 Opt-In Verification)
- **Status:** `[~]`
- **Goal & Player Value:** Provide lightweight visual proof on 140+ visits, checkouts, or disputes without DartCounter's freezing video streams or any server disk bloat.
- **Scope & Key Files:** `server/rooms.py` (in-memory JPEG ring buffer ≤ 80 KB, max 12/room, 1/10s rate limit, 30m TTL / purge on end), `server/host.py` (`POST /api/rooms/{id}/snap`, `GET /api/rooms/{id}/snap/{snapId}`), `web/screens/game.js` (non-modal `📷` pill in `.lastvisit` + lightbox; suppressed in `Simple mode`), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify 80 KB size cap, 12-snap ring cap, non-member 403, and memory purge on room end.
  - Local hand-try: enable `Board snapshots` on a room, upload a test JPEG on a 140+ visit, open the lightbox on the opponent's screen, and confirm `Simple mode` suppresses thumbnails.
- **Dependencies:** `ONL-04`
- **Autonomy:** `safe`

### `ONL-07` — Live Host Deploy & Public Flip (`ONLINE_ON_MENU = true`)
- **Status:** `[ ]`
- **Goal & Player Value:** Launch Online Play v1 to all Darts S.A.M players via the two-step rollout (hidden release N, public flip + `release.json` note in release N+1).
- **Scope & Key Files:** `web/screens/home.js` (`ONLINE_ON_MENU = true`), `web/sw.js` (`CACHE` bump), `release.json`, live host deployment (`app.dartssam.co.uk`).
- **Acceptance Criteria:**
  - Release N deployed and verified live on `app.dartssam.co.uk` with `?online=1`; Release N+1 flips flag with single `release.json` line and passes smoke test across desktop + phone.
- **Dependencies:** `ONL-05`, `SOC-03`
- **Autonomy:** `needs-sam`

### `ONL-08` — Public Open-Challenges Lobby (v2, Post-Density)
- **Status:** `[ ]`
- **Goal & Player Value:** Once organic player density exists, let players post and accept open public challenges filtered by real 3DA and input badge (`Multi-Cam` / `Phone Cam (Beta)` / `Manual`) with honest empty states (never bot-padded).
- **Scope & Key Files:** `server/hoststore.py` (`visibility` column on `online_matches`), `server/host.py` (`GET /api/rooms/public`, host accept/decline), `web/screens/online.js` (Public tab + skill/badge filter + post-match `Add friend`), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify public listing filters, rate limits, host accept/decline, and blocked-user exclusion.
  - Local hand-try: host a public challenge in profile A, filter and request join from profile B, accept, and verify honest empty-state copy when no rooms are open.
- **Dependencies:** `ONL-06`, `ONL-07`
- **Autonomy:** `safe`

### `ONL-09` — 3-Step Room Setup Wizard & `#/online` Hub UX Declutter
- **Status:** `[x]`
- **Goal & Player Value:** Replace the cluttered single-screen room creation form on `#/online` with a fast, focused 3-step wizard so hosting or joining an online match feels effortless on both desktop and mobile across all 5 themes.
- **Scope & Key Files:** `web/screens/online.js` (progressive 3-step room wizard: Step 1 Pick Game with clean visual mode cards, Step 2 Rules & Options showing only settings relevant to the chosen mode, Step 3 Share & Ready lobby with prominent 6-char code, inline SVG QR, Copy/Share, seats, local guests & Ready; cleaner Create / Join / Friends hub hierarchy with Back/Next navigation), `web/style.css`, `web/themes.css`, `web/locales/{de,it,nl,ja}.js`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Room creation flows cleanly through Step 1 (Pick Game) → Step 2 (mode-specific Rules only, hiding irrelevant fields) → Step 3 (Lobby with code/QR/seats/Ready) with keyboard/touch Back & Next and zero regressions to invite links, 2v2 guests, or TV view.
  - All 5 themes and 360px mobile viewports render without overflow or clutter; `de/it/nl/ja` locales cover all new labels.
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass.
  - Local hand-try: create X01, Cricket, and Zombie Siege rooms through the wizard in two browser profiles and verify only mode-relevant rules appear at Step 2.
- **Dependencies:** `ONL-05`, `SOC-01`
- **Autonomy:** `safe`

### `ONL-10` — In-Room Text Chat (Lobby & In-Match)
- **Status:** `[x]`
- **Goal & Player Value:** Let online players chat in the lobby and during a match without leaving Darts S.A.M, with zero database bloat and zero clutter in Simple or TV mode.
- **Scope & Key Files:** `server/rooms.py` (ephemeral in-memory chat ring buffer, max 50 messages/room, max 200 chars/msg, per-account rate limit, purged on room close), `server/host.py` (`room.chat` WS message type over existing `/ws` multiplex, included in `room.state` / reconnect catch-up), `web/online.js` (chat state, unread counter, send/receive helpers), `web/screens/online.js` & `web/screens/game.js` (collapsible chat drawer / toggle pill with unread badge, respects existing reactions/chat Mute toggle, auto-suppressed in Simple mode & 10-foot TV view), `web/style.css`, `web/themes.css`, `web/locales/{de,it,nl,ja}.js`, `tests/test_online.py`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Server tests verify 200-char cap, 50-message ring cap, rate limit, non-member rejection, HTML-safe plain text handling, and memory purge on room close.
  - Client tests & UI verify real-time lobby + in-match chat, unread badge when collapsed, Mute suppression, and complete hiding in Simple mode and TV view.
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass.
  - Local hand-try: exchange messages in lobby and mid-leg between two browser profiles, reload one tab to confirm recent chat history restores, and verify Simple/TV modes hide chat.
- **Dependencies:** `ONL-09`
- **Autonomy:** `safe`

### `ONL-11` — Peer-to-Peer Voice Chat & Optional Live Camera View Sharing (WebRTC)
- **Status:** `[x]`
- **Goal & Player Value:** Let online players talk over voice and optionally share their live camera view (webcam, phone camera, or paired Multi-Cam board feed) directly peer-to-peer with zero media load on the `e2-micro` host VM.
- **Scope & Key Files:** `server/rooms.py` & `server/host.py` (lightweight JSON WebRTC signaling relay over `/ws`: `room.rtc.state`, `room.rtc.offer`, `room.rtc.answer`, `room.rtc.ice`, plus optional `ice_servers` config in `host.json` with public STUN default; strictly room-member-only and zero media bytes on server), `web/rtc.js` (new modular WebRTC P2P manager supporting opt-in Mic audio, opt-in Video from `getUserMedia` webcam/phone cam OR paired Multi-Cam board feed via canvas `captureStream()`, mute/unmute, speaking-level indicator, graceful HTTPS/permission/NAT fallback), `web/online.js`, `web/screens/online.js` & `web/screens/game.js` (opt-in Mic & Share Camera pills in lobby and match bar, collapsible opponent video tile that never obscures the scoreboard, hidden in Simple mode), `web/style.css`, `web/themes.css`, `web/locales/{de,it,nl,ja}.js`, `tests/test_online.py`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Server tests verify signaling messages (`offer`/`answer`/`ice`/`state`) relay only to targeted room members, reject non-members, enforce payload size/rate limits, and clean up peer media state on disconnect.
  - Client tests verify WebRTC signaling state machine, opt-in Mic/Camera toggle state, Multi-Cam canvas-stream fallback, and graceful messaging when mic/camera permissions or HTTPS are unavailable.
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass.
  - Local hand-try: toggle Mic and Camera sharing between two browser profiles in lobby and mid-match, verify collapsible opponent video tile and clean teardown on leave/rematch.
- **Dependencies:** `ONL-10`
- **Autonomy:** `safe`

### `ONL-17` — Closest to the Bull for the First Throw in Online Matches
- **Status:** `[~]`
- **Goal & Player Value:** Online, the first seat always throws first. Let the players settle it with a bull-off, as local games do (Sam's 2.4 hand-try, 2026-12-30).
- **Scope & Key Files:** `server/rooms.py` (`start_room` sets `turn_seat=0`; a bull-off step refereed by the server), `web/screens/online.js` (choice in the room setup: first seat, random or closest to the bull), `web/online.js`, reuse of the local bull-off (`web/screens/start.js`, `web/board.js`), translations, `tests/test_online.py`.
- **Acceptance Criteria:** tests cover each choice, a tie thrown again, a disconnect during the bull-off, and typed as well as camera darts; both players see who won it and that player throws first.
- **Dependencies:** `ONL-05`
- **Autonomy:** `safe`

### `ONL-18` — Bell Icon and Missed Invites
- **Status:** `[~]`
- **Goal & Player Value:** An invite is a 30-second banner on the home and Online screens only; anywhere else it is lost. A bell in the app keeps it until it expires (Sam's 2.4 hand-try, 2026-12-30).
- **Scope & Key Files:** `server/rooms.py`, `server/host.py` (pending invites a signed-in player can fetch), `web/online.js`, `web/screens/online.js`, `web/app.js` (bell with a count, behind the Online gate), translations, `tests/test_online.py`.
- **Left for later:** alerts while the app is closed (needs a push service).
- **Acceptance Criteria:** tests show an invite sent during a match or while away waits under the bell, goes when the room closes, starts or it is answered, and never shows a blocked player's invite.
- **Dependencies:** `SOC-03`
- **Autonomy:** `safe`

### `ONL-15` — 3-Dart Live Camera Close-Up View (Hero Stage + Compact Board)
- **Status:** `[x]`
- **Goal & Player Value:** Give online players with cameras a TV-broadcast 3-dart close-up view showing all 3 darts of the current visit zoomed directly onto their actual `(x, y)` camera positions on the board, taking visual precedence over a compact reference dartboard, and shared live with the opponent.
- **Scope & Key Files:** `server/rooms.py` (ephemeral in-memory dart-closeup JPEG ring buffer, max 12/room, ≤ 60 KB/snap, 1/sec rate limit, purged on room close, indexed by room/seq), `server/host.py` (`POST /api/rooms/{id}/snap`, `GET /api/rooms/{id}/snap/{snapId}`, `room.snap` WS broadcast), `web/online.js` (snap state per visit slot `[0, 1, 2]`, upload helper, clear on visit change), `web/screens/game.js` (3-panel **Dart 1 | Dart 2 | Dart 3** hero close-up strip cropped around each landed dart's `(x, y)` board position via the existing `tvpip` / camera crop pipeline + compact secondary SVG board + toggle pill **"Dart cams"** enabled by default when playing online with cameras, hidden in Simple mode), `web/style.css`, `web/themes.css`, `web/locales/{de,it,nl,ja}.js`, `tests/test_online.py`, `tests/online.test.mjs`.
- **Acceptance Criteria:**
  - Server tests verify 60 KB JPEG cap, 12-snap ring buffer cap, non-member 403, `room.snap` broadcast, and memory purge on room end/abandon.
  - Client tests verify 3-slot visit crop mapping (Dart 1/2/3), automatic reset on next visit/takeout, compact board layout class, toggle pill, and Simple mode suppression.
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass (all 5 themes + 4 locales).
  - Local hand-try: play an online match with cameras (or simulated dart snaps), verify the 3 dart close-up panels take precedence above/beside a compact board and update live on both clients.
- **Dependencies:** `ONL-11`
- **Autonomy:** `safe`

---

## Track 2: Career Mode Polish & Launch

**Current State:** `web/career.js` and `web/screens/career.js` are built and wired behind `CAREER_ON_MENU = false` in `web/screens/home.js` (held off 2026-12-02 while Sam re-records opponent voices).

### `CAR-01` — Career QA, Multi-Device Sync Hardening & 5-Theme Polish
- **Status:** `[x]`
- **Goal & Player Value:** Ensure Career Mode's 5-tier Pro Tour, knockout cups, Undo recovery, and multi-device sync are airtight before public launch—giving solo players a sticky daily hook neither DartCounter nor AutoDarts offers.
- **Scope & Key Files:** `web/career.js`, `web/screens/career.js`, `web/sync.js`, `web/style.css`, `tests/career.test.mjs`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass with expanded tests covering season rollover, cup promotion, match Undo after reload (`careerUndoKeep`), and reset conflict resolution (`careerResets`).
  - Local hand-try: enable `?career=1`, play through a fixture + Undo + cup match across all 5 themes on desktop and 360px mobile.
- **Dependencies:** None
- **Autonomy:** `safe`

### `CAR-02` — Opponent Voice Re-Recording & Audio Pack Swap
- **Status:** `[!]` waits on Sam picking voices by ear. `tools/gen_career_qwen.py` makes 14 synthetic regional voices on this machine (weights tagged Apache-2.0, research R2.4-007)
- **Goal & Player Value:** Replace the placeholder opponent banter recordings with Sam's redone voice clips so Career matches feel authentic and broadcast-grade.
- **Scope & Key Files:** `web/banter.js`, opponent audio asset directory, `web/sw.js` (if filenames change).
- **Acceptance Criteria:**
  - Sam records/approves replacement voice clips, verifies playback volume and timing on desktop + mobile, and confirms no broken clip URLs.
- **Dependencies:** `CAR-01`
- **Autonomy:** `needs-sam`

### `CAR-03` — Career Profile Badge Bridge & Pre-Launch Docs/i18n Audit
- **Status:** `[~]`
- **Goal & Player Value:** Surface a player's Career tier badge on their online profile card (`account_profiles.career_tier`) and ensure all Career UI strings and rules are complete across locales.
- **Scope & Key Files:** `server/host.py` (bounded settings sync → `account_profiles.career_tier`), `web/locales/{de,it,nl,ja}.js`, `web/rules.html`, `tests/i18n.test.mjs`.
- **Acceptance Criteria:**
  - `node --test tests/*.mjs` and `.venv/bin/python -m tests` pass with zero missing Career i18n keys and verified `career_tier` update on settings sync.
  - Local hand-try: open `#/online` profile card after advancing a Career tier locally and verify the tier emblem renders cleanly.
- **Dependencies:** `CAR-01`, `SOC-02`
- **Autonomy:** `safe`

### `CAR-04` — Career Mode Public Launch Flip (`CAREER_ON_MENU = true`)
- **Status:** `[ ]`
- **Goal & Player Value:** Ship Career Mode to all users once voices are approved.
- **Scope & Key Files:** `web/screens/home.js` (`CAREER_ON_MENU = true`), `web/sw.js` (`CACHE` bump), `release.json`.
- **Acceptance Criteria:**
  - Sam signs off on voices and live smoke test; `CAREER_ON_MENU = true` ships with a single `release.json` note.
- **Dependencies:** `CAR-02`, `CAR-03`
- **Autonomy:** `needs-sam`

---

## Track 3: Arcade — Zombie Siege

**Design Spec:** [2026-12-04-arcade-zombie-siege-proposal.md](docs/superpowers/specs/2026-12-04-arcade-zombie-siege-proposal.md) · **Current State:** Core engine (`web/games/zombies.js`), stages (`web/arcade/zombies-stage.js`, `zombies-3d.js`), SFX (`web/arcade/sfx.js`), art/models, `sim/zombies-sim.mjs`, and `tests/zombies.test.mjs` are already built behind `ARCADE_ON_MENU = false`.

### `ZMB-01` — Co-op Persistence, `pullPreview` Takeout Timing & Multi-Target Highlights Audit
- **Status:** `[x]`
- **Goal & Player Value:** Close any remaining M1/M2 spec caveats so co-op runs save cleanly with zero fake Player 1 wins, Dart 3 waits for takeout before advancing waves on cameras, and active targets glow clearly on `#board`.
- **Scope & Key Files:** `server/data_api.py` (`MatchIn.finished`), `server/db.py` (`save_match`, `export_match`, `COALESCE(SUM(...), 0)`), `web/sync.js` (`matchBody`/`matchSheet` caveat #1), `web/games/zombies.js` (`preAdvance`, `pullPreview`, `highlights`), `web/board.js` (`<g class="highlights">`), `web/screens/game.js`, `tests/zombies.test.mjs`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` and `node --test tests/*.mjs` pass including server co-op persistence, `matchSheet` timestamp preservation, and `pullPreview` deep-copy tests.
  - Local hand-try: play a 2P co-op game with `?arcade=1` to game over, reload, confirm it saves as finished with `winner: null`, and verify Undo across wave advance.
- **Dependencies:** None
- **Autonomy:** `safe`

### `ZMB-02` — Daily Run Seed, TV Co-op Strip, Arcade Tab & 5-Theme Polish
- **Status:** `[~]`
- **Goal & Player Value:** Add the dedicated `Arcade` tab (when flagged), honest `Daily` seed option (`YYYYMMDD` stamped in `initOpts`), compact 1–4P TV safehouse bar, and `account_profiles.zombie_wave` sync.
- **Scope & Key Files:** `web/games/zombies.js` (`Daily` option), `web/screens/home.js` (`Arcade` tab when `arcadeEnabled()`), `web/screens/game.js` (`canTv` + compact `.tvbar` safehouse strip), `web/style.css` (5-theme + `prefers-reduced-motion` QA), `web/sw.js`.
- **Acceptance Criteria:**
  - `node --test tests/*.mjs` passes Daily seed determinism tests (never reads `Date` in `compute()`) and `sw.js` cache check.
  - Local hand-try: launch a Daily run on desktop, phone portrait, and landscape TV view across all 5 themes (including *Chalk & Oche*) and with `prefers-reduced-motion: reduce`.
- **Dependencies:** `ZMB-01`
- **Autonomy:** `safe`

### `ZMB-03` — Rules Page, 4-Locale Translations & Co-op Balance Sim Tuning
- **Status:** `[~]`
- **Goal & Player Value:** Complete Zombie Siege rules documentation and translations (`de`, `it`, `nl`, `ja`) and tune the provisional v1 wave/escalation curve using `sim/zombies-sim.mjs` (fixing Lvl 6–10 compression and 4P Midnight pacing).
- **Scope & Key Files:** `sim/zombies-sim.mjs` (add 2P/4P co-op simulation), `web/games/zombies.js` (`t()` strings + tuned balance table), `web/rules.html`, `web/locales/{de,it,nl,ja}.js`, `tests/i18n.test.mjs`, `tests/games.test.mjs`.
- **Acceptance Criteria:**
  - `node sim/zombies-sim.mjs` hits ~8–12 min median target band across matched difficulties for solo and co-op; `node --test tests/*.mjs` passes all `i18n` and `rules.html` checks.
  - Local hand-try: switch locales (`de`, `it`, `nl`, `ja`) with `?arcade=1` and verify zero untranslated strings in setup, HUD, and How to Play.
- **Dependencies:** `ZMB-02`
- **Autonomy:** `safe`

### `ZMB-04` — Real-Board Camera Playtest & Balance Sign-Off
- **Status:** `[ ]`
- **Goal & Player Value:** Validate takeout timing, Undo recovery, audio volume on iOS/desktop cameras, and real-board fun factor on `server-sam` before freezing `rules: 1`.
- **Scope & Key Files:** Physical camera rig on `server-sam` (throwaway data folder, sharing off), final balance tweaks in `web/games/zombies.js`.
- **Acceptance Criteria:**
  - Sam completes solo + co-op sessions at the board and signs off on takeout feel, legibility from the oche, and `rules: 1` lock.
- **Dependencies:** `ZMB-03`
- **Autonomy:** `needs-sam`

### `ZMB-05` — Zombie Siege Two-Step Rollout (`ARCADE_ON_MENU = true`)
- **Status:** `[ ]`
- **Goal & Player Value:** Ship hidden `zombies` module in release N, then enable `ARCADE_ON_MENU = true` and `LISTED_GAMES = GAMES` in release N+1 with zero sync breakage for older installs.
- **Scope & Key Files:** `web/screens/home.js` (`ARCADE_ON_MENU = true`), `web/games/index.js` (`LISTED_GAMES = GAMES`), `web/achievements.js` (`isFinished` unlock), `web/sw.js` (`CACHE` bump), `release.json`.
- **Acceptance Criteria:**
  - Release N ships hidden; Release N+1 flips flag cleanly with single `release.json` note and green CI.
- **Dependencies:** `ZMB-04`
- **Autonomy:** `needs-sam`

---

## Track 4: Core UX & Competitive Differentiators

**Current State:** Local Tournaments are already live (`TOURNAMENT_ON_MENU = true`). Camera Health Steps 1 & 2 (`server/camhealth.py`, commits `048b1aa`–`e46810d`) are built and running on port 8001; remaining items come from `phase-ends/current/INBOX.md` and competitive gaps.

### World of Sports and Midnight

See the [collection roadmap and design checks](docs/world-of-sports-roadmap.md) for the 30 December review, including the Midnight mockup comparison, real-board checks, playing-time estimates, named bots, Shuffle Play and World Tour. M9 navigation is deferred. Keep [regional game research](docs/regional-darts-roadmap.md) separate until a candidate is ready.

### `WOS-01` — Next for World of Sports · Trial ghost markers

- [ ] Playtest whether seeing the previous player's hits helps players compare their throws without obscuring the target.
- Keep the board empty at handoff. In the trial, show the previous player's darts only after the new player's first dart lands.
- Start with unlabelled grey markers at half size and 30% opacity. Keep current darts and target highlights prominent.
- Compare the trial with a clear board in Golf and Curling. Clear comparisons when the hole, end or target changes. Check undo, bot turns and TV views before deciding whether to offer the feature.

### `CAM-01` — Real-Board Camera Knock Test & Threshold Tuning
- **Status:** `[!]` waits on Sam: the knock tests were skipped on 2026-12-09 (phase 2.1), so the thresholds are still the first guesses
- **Goal & Player Value:** Calibrate `MOVED_FRAC` / `MOVED_DEG` against real camera knocks (empty board + darts in/out) so knocked cameras are caught reliably without false alarms.
- **Scope & Key Files:** `server/camhealth.py` (`MOVED_FRAC`, `MOVED_DEG`), `~/darts-server.log` (`grep -a 'camera health'`).
- **Acceptance Criteria:**
  - Sam runs physical knock test on the board, tunes thresholds from logged readings, and decides whether a single off-check should hold dart events before the 15s flag.
- **Dependencies:** None
- **Autonomy:** `needs-sam`

---

## Track 5: Phone Camera (Beta) Stability, Focus & Anti-Movement

**Separate Work Stream** — Dedicated to making Phone Cam (Beta) reliable on real phone mounts/tripods by solving autofocus hunting and touch/mount movement. Always labelled **Beta** wherever shown (`HOW_WE_WORK.md`).

### `PHN-01` — Tap-to-Focus, Focus Lock & Exposure Lock (Phone Cam Beta)
- **Status:** `[x]`
- **Goal & Player Value:** Stop phone cameras from hunting/losing focus when darts fly in or hands pull darts out, and let players tap the dartboard preview to focus and lock focus/exposure where supported by the browser/device.
- **Scope & Key Files:** `web/phonecam.js` (probe `MediaTrackCapabilities` for `focusMode`, `focusDistance`, `exposureMode`, `pointsOfInterest`; `tapToFocus(nx, ny)`, `setFocusLock(on)`, `setExposureLock(on)` with honest capability reporting for iOS Safari / Android Chrome), `web/phoneui.js` (tap-to-focus reticle overlay on live preview, Focus Lock & Exposure Lock toggles, honest unsupported-browser note), `web/style.css`, `web/locales/{de,it,nl,ja}.js`, `tests/phonecam.test.mjs`.
- **Acceptance Criteria:**
  - Unit tests cover capability detection, `pointsOfInterest` / `single-shot` → `manual` focus-lock constraint application, and graceful no-op fallback when a browser (e.g. iOS Safari) doesn't expose `focusDistance`.
  - Local hand-try on a phone over HTTPS: tap the board preview to see the focus reticle, toggle Focus Lock, and confirm focus stops hunting when waving a hand in front of the lens (on Android Chrome) or displays a clear tip where OS-restricted.
- **Dependencies:** None
- **Autonomy:** `safe`

### `PHN-02` — Touch-Vibration Guard, Mount Lock & Auto-Realign on Phone Shift (Phone Cam Beta)
- **Status:** `[x]`
- **Goal & Player Value:** Eliminate phantom darts and lost calibration when a mounted phone vibrates from screen taps or gets bumped mid-match.
- **Scope & Key Files:** `web/phonecam.js` (1.5s post-touch settle guard suppressing frame-diff triggers immediately after any pointer/touch event on the mounted phone; Screen Wake Lock API so the phone stays awake hands-free), `web/vision-worker.js` (lightweight calm-board anchor drift/knock check ported from `server/camhealth.py`: detects phone shift, pauses scoring before phantom darts fire, and triggers automatic re-homography on the next calm empty board), `web/phoneui.js` ("Mount Lock" hands-free mode preventing accidental taps + non-blocking "Phone moved — realigning…" / 1-tap Re-lineup banner), `web/style.css`, `web/locales/{de,it,nl,ja}.js`, `tests/phonecam.test.mjs`.
- **Acceptance Criteria:**
  - Unit tests verify the post-touch settle guard suppresses frames within the settle window, anchor drift detection triggers pause + realign state on shift, and Mount Lock prevents accidental taps until long-press unlock.
  - Local hand-try on a mounted phone: tap the screen during play to verify zero phantom darts, nudge the tripod slightly, and confirm the app pauses, shows "Phone moved — realigning…", and recovers cleanly without ruining the leg.
- **Dependencies:** `PHN-01`
- **Autonomy:** `safe`

### `PHN-03` — Phone Cam (Beta) Mount Setup Guide & Companion Remote Tips
- **Status:** `[x]`
- **Goal & Player Value:** Help players set up a rock-steady phone camera on the first try (mount height, distance, lighting, and using a second phone/laptop/TV to control the match so they never have to touch the mounted phone).
- **Scope & Key Files:** `web/phoneui.js` (compact pre-flight stability checklist + optional "Control from another device" tip), `docs/setup.md`, `web/locales/{de,it,nl,ja}.js`, `tests/i18n.test.mjs`.
- **Acceptance Criteria:**
  - All 5 themes, 360px mobile layout, and `de/it/nl/ja` locales pass; Phone Cam remains clearly labelled **Beta** everywhere.
- **Dependencies:** `PHN-02`
- **Autonomy:** `safe`

### `CAM-02` — Per-Camera Accuracy Diagnostics & Startup Swap Warning (Step 3)
- **Status:** `[x]` (replay-checked: `python -m server.replay` prints `agree:` per camera)
- **Goal & Player Value:** Directly solve AutoDarts' #1 churn point: surface per-camera agreement/accuracy health, low-FPS/USB-bandwidth warnings, and startup USB swap diagnostics in the Cameras screen.
- **Scope & Key Files:** `server/camhealth.py` (per-camera accuracy metrics), `server/app.py` (health status payload), `web/screens/cameras.js` (per-camera health cards + manual point-nudge polish), `tests/test_camhealth.py`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` passes new per-camera accuracy and swap-detection unit tests.
  - Local hand-try: open `#/cameras` with mock/recorded health payload and verify clear per-camera accuracy/swap indicators across all 5 themes.
- **Dependencies:** None
- **Autonomy:** `safe`

### `CAM-03` — In-Game Camera Health Banner & Auto Line-Up at Next Takeout (Step 4)
- **Status:** `[x]` (local server, UI banner, takeout re-line-up & hosted relay forwarding verified by automated tests)
- **Goal & Player Value:** When a camera gets bumped mid-match, alert the player without ruining the leg and automatically trigger re-line-up on the next takeout.
- **Scope & Key Files:** `web/screens/game.js` (non-blocking camera health banner + takeout re-line-up trigger), `server/app.py` / `server/camhealth.py`, `web/style.css`, `tests/test_camhealth.py`.
- **Acceptance Criteria:**
  - Automated tests verify `needs_lineup` event propagation and takeout trigger guard (never fires while darts are in the board).
  - Local hand-try: trigger a simulated `needs_lineup` WS event mid-game, confirm the banner renders cleanly on phone + TV, and verify auto line-up fires cleanly on takeout.
- **Dependencies:** `CAM-02`
- **Autonomy:** `safe`

### `CAM-04` — Windows/Mac Stable USB Camera Identity Selection
- **Status:** `[~]` built and tested here first; Sam then tries it on a real Windows PC and Mac. The library is already chosen and shipped on Windows
- **Goal & Player Value:** Prevent USB camera order swaps on Windows and macOS installs (matching Linux port/identity stability).
- **Scope & Key Files:** `server/camhealth.py`, `requirements*.txt` (`cv2-enumerate-cameras` selected by Sam 2026-12-08 for Windows/Mac USB camera identity).
- **Acceptance Criteria:**
  - Sam selects the preferred Windows/Mac USB identity library and validates on target OS hardware.
- **Dependencies:** `CAM-01`
- **Autonomy:** `needs-sam`

### `UX-01` — Discord/WhatsApp Share Cards & OpenGraph Invite Previews
- **Status:** `[~]`
- **Goal & Player Value:** Make every shared room link (`#/online/join/ABC123`) look crisp in Discord/WhatsApp/iMessage with format, legs, and input badge—turning league chats into our #1 organic growth loop.
- **Scope & Key Files:** `server/host.py` (lightweight OpenGraph meta tags for invite links without leaking private names/emails), `web/screens/online.js` (formatted clipboard/Web Share text), `tests/test_online.py`.
- **Acceptance Criteria:**
  - `.venv/bin/python -m tests` verifies OG meta tags render cleanly for valid active room codes and return generic tags for invalid/expired codes (no info leak).
  - Local hand-try: curl an active invite URL and inspect OG tags + copy-link share text.
- **Dependencies:** `ONL-02`
- **Autonomy:** `safe`

### `UX-02` — Multi-Board QR & Online Bracket Sync for Tournaments
- **Status:** `[~]`
- **Goal & Player Value:** Undercut AutoDarts Plus (paywalled private tournaments) and match DartCounter's best pub feature: let multiple boards join a shared tournament bracket via QR code and auto-report match results.
- **Scope & Key Files:** `server/hoststore.py` (`online_tournaments`), `server/host.py` (`/api/tournaments/*`), `web/screens/tournament.js` (QR join + live bracket sync + launch match into Online room), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify bracket creation, QR code join, concurrent match result reporting without race conditions, and bracket progression.
  - Local hand-try: create a 4-player bracket in profile A, join from profile B via QR/code, complete a match, and verify both brackets advance automatically.
- **Dependencies:** `ONL-05`
- **Autonomy:** `safe`

### `UX-03` — Scheduled Online Tournaments (Registration, Check-In & Auto-Progression)
- **Status:** `[ ]`
- **Goal & Player Value:** Let leagues, pub groups, and friends schedule recurring or one-off online tournaments in advance (start time, registration cap, 15-minute check-in window, automatic no-show byes, and auto-created match rooms per round) — completely free, beating DartCounter/AutoDarts' paid tournament tiers.
- **Scope & Key Files:** `server/hoststore.py` (scheduled fields on `online_tournaments`: `starts_at`, `checkin_opens_at`, `max_players`, `registration_status`), `server/host.py` (`/api/tournaments/scheduled`, register/unregister, check-in, background start/no-show sweep), `web/screens/online.js` & `web/screens/tournament.js` (upcoming tournament cards, countdown, 1-tap register & check-in, auto-launch into assigned round room), `tests/test_online.py`.
- **Acceptance Criteria:**
  - Automated tests verify scheduling, registration cap enforcement, check-in window validation, no-show bye assignment on start, and automatic round room creation.
  - Local hand-try: schedule a 4-player tournament starting 2 minutes out on throwaway host data, register + check in two profiles, let the start timer fire, and confirm bracket generation + room assignment.
- **Dependencies:** `UX-02`
- **Autonomy:** `safe`

### `SYNC-01` — Account Sync Between a Paired Home Server and the Hosted Account
- **Status:** `[x]` closed as phase 2.10 on 2026-12-15, widened by Sam to every household player
- **Goal & Player Value:** One set of stats and gear for a player who uses both the home server (desktop app) and app.dartssam.co.uk. Pairing links the two.
- **Scope & Key Files:** `server/link.py`, `server/host.py`, `server/hoststore.py`, `server/db.py`, `web/sync.js`, `web/screens/cameras.js`, `web/privacy.html`, `docs/setup.md`.
- **Decisions:** at pairing, ask which local player is the account holder and whether to upload games already played; sync that player's matches and gear both ways, offline first; other household players stay local; disconnecting keeps both copies.
- **Acceptance Criteria:**
  - Automated tests verify no match is counted twice after a re-pair or offline catch-up, and no other household player's name or games reach the account.
  - Local hand-try: pair a home server to a throwaway account on a local host and see the same stats and gear on both.
- **Dependencies:** None
- **Autonomy:** `needs-sam` (planned as generation phase 2.10, not for overnight pickup)

### `OPS-01` — Release operations (from `INBOX.md`)
- **Status:** `[ ]`
- **Goal & Player Value:** Complete pending production ops items so Facebook login, desktop installers and analytics are live.
- **Scope & Key Files:** Meta App `4525356034402935` → Live; `fetch_apps` on VM; GA custom dimensions (`game`, `players`, `computer`, `scoring`, `outcome`); optional `cast_app_id` in live `host.json`; cleanup `.claude/worktrees/agent-a5c9006b03cb4aa54`.
- **Acceptance Criteria:**
  - Sam verifies each live service item and clears `phase-ends/current/INBOX.md`.
- **Dependencies:** None
- **Autonomy:** `needs-sam`

---

## Play Pro

### `PRO-01` — Play Pro: Play Against Famous Pro Matches Dart for Dart
- **Status:** `[!]` waits on Sam: no open source of dart-by-dart records was found (research R2.4-009, 2026-12-30). Records start in 2024 at the earliest in the one source checked, so older famous matches are not covered. Real throws need a licence or written permission
- **Goal & Player Value:** Pick a famous match (e.g. Taylor v van Barneveld, 2007 PDC World Final) and play it against a pro who throws the same darts they threw that day.
- **Scope:** results and match data for the top 16 players in the world over the past 20 or so years of PDC play; a match picker; an opponent that replays the recorded darts.
- **Research first (not yet checked):** which matches have dart-by-dart or visit-by-visit records, and from what source; whether that data, player names and likenesses may be used in a free app. Full dart-by-dart records are expected to be missing for many matches, especially older ones. Decide then what to do for those (visit totals only, hand transcription from footage, or leave the match out). Never present invented darts as the real ones (rule L3).
- **Dependencies:** None
- **Autonomy:** `needs-sam`

---

## Online Leagues

### `LEA-01` — Online Leagues: Fixtures, Tables and a Season Winner
- **Status:** `[ ]` draft scope, not in a phase. Sam decided (2026-12-30): any player can run a league, private and invite-only
- **Goal & Player Value:** A season of online matches from your own board, with fixtures, a table and a winner. Free, with no entry fee (rule L4).
- **Proposed first version:** any signed-in player creates a private league and invites others by link or friend code; X01 singles, one format per league; everyone plays everyone once; each fixture has a date to be played by and is played in an online room, which records the result by itself; table from points, then leg difference; a walkout counts under the phase 2.4 forfeit rules; the organiser can settle an unplayed fixture.
- **Left for later:** public site-run divisions with promotion and relegation, play-offs, teams and doubles, typed-in results from matches played elsewhere.
- **Scope & Key Files:** `server/hoststore.py` (leagues, members, fixtures), `server/host.py` (`/api/leagues/*`), `server/rooms.py` (a room tied to a fixture reports once), a league screen in `web/screens/`, `tests/test_online.py`; rules page, privacy page and translations.
- **Acceptance Criteria:**
  - Automated tests verify fixture generation, one result per fixture, forfeit and unplayed handling, and table order including ties.
  - Local hand-try: a 4-player league on throwaway host data, played to a winner from two devices.
- **Anti-cheating (Sam, 2026-12-30):** league matches require a camera setup on both boards. A match cannot start without it.
- **Camera setup (Sam, 2026-12-30):** a live view of the board that the opponent can watch. Camera auto-scoring is not required.
- **To check when planned:** the live view connects players directly (STUN only, `web/rtc.js`), so some networks may fail to connect; what happens if the view drops mid-match.
- **Dependencies:** `ONL-07` (Online switched on for everyone), `SOC-02`, `SOC-03`
- **Autonomy:** `needs-sam`

---

## Scoring Fixes

### `CAM-05` — Pulling the Darts Out Ends the Turn
- **Status:** `[ ]` asked for by Sam (2026-12-30), being built on `swarm/pull-out`
- **Goal & Player Value:** Throw one or two darts, pull them out, and the turn is over. It covers bounce-outs, which the cameras often miss.
- **Scope:** camera scoring; darts not scored in the visit count as misses and can be corrected or undone. A dart dropping out by itself, or a partial pull, does not end the turn.
- **Acceptance Criteria:** replayed against `data/reports/`, a test with recorded frames for new dart versus pull-out, and Sam's try at the board.
- **Dependencies:** None
- **Autonomy:** `safe` to build; `needs-sam` for the board try

---

## Money

### `MON-02` — Paid Features (Later)
- **Status:** `[ ]` idea only, not in a phase. Sam (2026-12-30): the app will need some paid features in time; which ones is not decided (rule L6).
- **Candidates:** the throw analyser (`THR-01`) and online play, about £2.99 a month.
- **Decide before Online is switched on:** whether online play will be paid, so that nothing given free is taken away.
- **To check when planned:** Google Play billing inside the Android app, card payments on the web, what the open-source home server gives for free, and terms, refunds and privacy wording.
- **Promises to reword first:** published pages say there is "no paid plan" or "no subscriptions" (`web/about.html`, `web/compare.html`, `web/screens/compare.js`, `web/free-darts-scorer.html`), and the Play listing says "nothing to buy".
- **Licence note:** `models/dart-pose.onnx` carries Ultralytics AGPL-3.0 terms. Charging is allowed with the source published; bundling closed code with it is the problem.
- **Autonomy:** `needs-sam`

---

### `MON-01` — Adverts Review: Options, Least Disruption and an Earnings Forecast
- **Status:** `[~]` parked by Sam (2026-12-30): not worth it at about 20 players a day. Review and prototype only; nothing goes into the app. Unfinished notes are in `.run/2.4/squad/admob/`.
- **Goal:** Know what Google adverts (AdMob) could earn, what they would cost players and what adding them would take, before deciding.
- **Scope:** how AdMob or web adverts could fit (the Android app is a Trusted Web Activity with no code of its own); placements that never interrupt a match; consent, Google Play and privacy obligations; whether a closed ad library can ship in an AGPL app; low, middle and high forecasts with their assumptions; mock screens with placeholder ad boxes.
- **Conflicts with:** rule L6 (no adverts), and the store answers and privacy page, which say there are none. Sam would have to change these before anything ships.
- **Acceptance Criteria:** a written review, a forecast whose numbers can be changed, and a prototype to look at. No ad library, ad account or ad request in the product.
- **Autonomy:** `needs-sam` for anything beyond the review.

---

## Throw Analyser

### `THR-01` — Throw Analyser: See Your Throw from the Side
- **Status:** `[ ]` draft scope, not in a phase. Asked for by Sam (2026-12-30); research and a first version behind the `throwAnalyser` flag (off) are on `swarm/throw-analyser`
- **Goal & Player Value:** Film your throw from the side, replay it slowly and see what your arm and dart did, so you can build an action you can repeat.
- **Examples Sam pointed to:** <https://www.youtube.com/shorts/NgURXYj-BVY> and <https://play.google.com/store/apps/details?id=com.takeapps88.PoseAndTrackingForDarts>. Our own design: no code, names or art copied.
- **Camera:** built for a phone first, but any camera works. It faces the thrower and is separate from the board cameras.
- **Proposed first version:** the arm and body traced live on the camera view, found on the device; record or open a video of a throw; slow-motion, frame-by-frame replay with the skeleton drawn; elbow angle, release and follow-through; compare throws. Each dart of a visit is traced in its own colour (and numbered), so the three can be compared. The arm's angles are shown as numbers in degrees all through the throw, live and on replay, with a graph of the three darts in their colours. The dart's flight path only if the camera's frame rate proves good enough.
- **Feature target (Sam, 2026-12-30):** something similar to the example app, with our own code, design and name.
- **Set-up first (Sam, 2026-12-30):** choose the throwing hand (left or right), place the camera on that side, check the whole arm is in view and the camera is square-on, then hold a pose so the app learns the player's own arm and stance.
- **Save and review (Sam, 2026-12-30):** players save throws and review them against their own body and their own saved throws, covering stance, lean and head movement as well as the arm.
- **Where it lives (Sam, 2026-12-30):** a side tab of its own (along the bottom on a phone), not under Modes.
- **Privacy (Sam, 2026-12-30: GDPR):** film and pictures are never stored or sent anywhere; video is processed on the device and held in memory only for replay. Saved throws hold only angles and skeleton points, on that device, and can be deleted.
- **Acceptance Criteria:**
  - Works on a phone and a computer against a local host, and is off by default.
  - No video or picture leaves the device, checked by a test.
  - Every measurement says how far it can be trusted from one side camera.
  - Sam tries it on real throws before it is switched on.
- **Dependencies:** None
- **Autonomy:** `safe` to build behind the flag; `needs-sam` for real-throw testing, privacy wording and switching it on

---

## Track 5: Phone Camera (Beta) Stability, Focus & Anti-Movement

**Separate Work Stream** — Dedicated to making Phone Cam (Beta) reliable on real phone mounts/tripods by solving autofocus hunting and touch/mount movement. Always labelled **Beta** wherever shown (`HOW_WE_WORK.md`).

### `PHN-01` — Tap-to-Focus, Focus Lock & Exposure Lock (Phone Cam Beta)
- **Status:** `[x]`
- **Goal & Player Value:** Stop phone cameras from hunting/losing focus when darts fly in or hands pull darts out, and let players tap the dartboard preview to focus and lock focus/exposure where supported by the browser/device.
- **Scope & Key Files:** `web/phonecam.js` (probe `MediaTrackCapabilities` for `focusMode`, `focusDistance`, `exposureMode`, `pointsOfInterest`; `tapToFocus(nx, ny)`, `setFocusLock(on)`, `setExposureLock(on)` with honest capability reporting for iOS Safari / Android Chrome), `web/phoneui.js` (tap-to-focus reticle overlay on live preview, Focus Lock & Exposure Lock toggles, honest unsupported-browser note), `web/style.css`, `web/locales/{de,it,nl,ja}.js`, `tests/phonecam.test.mjs`.
- **Acceptance Criteria:**
  - Unit tests cover capability detection, `pointsOfInterest` / `single-shot` → `manual` focus-lock constraint application, and graceful no-op fallback when a browser (e.g. iOS Safari) doesn't expose `focusDistance`.
  - Local hand-try on a phone over HTTPS: tap the board preview to see the focus reticle, toggle Focus Lock, and confirm focus stops hunting when waving a hand in front of the lens (on Android Chrome) or displays a clear tip where OS-restricted.
- **Dependencies:** None
- **Autonomy:** `safe`

### `PHN-02` — Touch-Vibration Guard, Mount Lock & Auto-Realign on Phone Shift (Phone Cam Beta)
- **Status:** `[x]`
- **Goal & Player Value:** Eliminate phantom darts and lost calibration when a mounted phone vibrates from screen taps or gets bumped mid-match.
- **Scope & Key Files:** `web/phonecam.js` (1.5s post-touch settle guard suppressing frame-diff triggers immediately after any pointer/touch event on the mounted phone; Screen Wake Lock API so the phone stays awake hands-free), `web/vision-worker.js` (lightweight calm-board anchor drift/knock check ported from `server/camhealth.py`: detects phone shift, pauses scoring before phantom darts fire, and triggers automatic re-homography on the next calm empty board), `web/phoneui.js` ("Mount Lock" hands-free mode preventing accidental taps + non-blocking "Phone moved — realigning…" / 1-tap Re-lineup banner), `web/style.css`, `web/locales/{de,it,nl,ja}.js`, `tests/phonecam.test.mjs`.
- **Acceptance Criteria:**
  - Unit tests verify the post-touch settle guard suppresses frames within the settle window, anchor drift detection triggers pause + realign state on shift, and Mount Lock prevents accidental taps until long-press unlock.
  - Local hand-try on a mounted phone: tap the screen during play to verify zero phantom darts, nudge the tripod slightly, and confirm the app pauses, shows "Phone moved — realigning…", and recovers cleanly without ruining the leg.
- **Dependencies:** `PHN-01`
- **Autonomy:** `safe`

### `PHN-03` — Phone Cam (Beta) Mount Setup Guide & Companion Remote Tips
- **Status:** `[x]`
- **Goal & Player Value:** Help players set up a rock-steady phone camera on the first try (mount height, distance, lighting, and using a second phone/laptop/TV to control the match so they never have to touch the mounted phone).
- **Scope & Key Files:** `web/phoneui.js` (compact pre-flight stability checklist + optional "Control from another device" tip), `docs/setup.md`, `web/locales/{de,it,nl,ja}.js`, `tests/i18n.test.mjs`.
- **Acceptance Criteria:**
  - All 5 themes, 360px mobile layout, and `de/it/nl/ja` locales pass; Phone Cam remains clearly labelled **Beta** everywhere.
- **Dependencies:** `PHN-02`
- **Autonomy:** `safe`

---

## Track 6: Camera-Unlocked Boards, Analytics & Training

**Source:** Ideas distilled from Stand-up Maths' *"I asked a darts pro what they hate. Then I built it."* community comments (2027-01-02), scoped with Sam.  
**Priority Order (Sam, 2027-01-02):** `BRD-01` → `GME-01` → `CHK-01` → `TRN-01` → `ANA-01` → `VBD-01` (quick wins first).

### `BRD-01` — Physical Board Wear Tracker & Rotation Reminder
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** Track cumulative dart hits per physical wedge on the active wall board, show a wear-ring visual on the Boards card, alert players when a bed reaches a wear threshold so they rotate their sisal board evenly, and guide them to their freshest black bed with a 1-tap camera re-lineup flow.
- **Decisions (Sam, 2027-01-02):**
  - **Wear model:** Track per-physical-sector wear (`0–19`) + current rotation offset per board, preserving true lifetime wear across rotations and identifying the freshest black bed.
  - **Reminders & UI:** Wear-ring heatmap visual on the Boards card + calm badge on the Boards card + subtle post-match prompt (never mid-leg) at a configurable threshold (default ~1,500 hits on hottest wedge). Suggest exact rotation direction (e.g. *"Turn 2 wedges clockwise to your freshest black bed"*) with a 1-tap camera re-lineup prompt.
  - **Rotation scope:** Physical rotation only (player moves the wire number ring back to 20); virtual-ring remapping stays in `VBD-01`.
- **Scope & Key Files:** `web/boards.js`, `web/screens/boardspanel.js`, `web/stats.js` / `server/db.py` (physical-wedge hit counters + rotation log), `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** None
- **Autonomy:** `safe` to build once scheduled

### `GME-01` — Quick Game Mode Variants
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** High-value options for existing games that add variety and pub-night fairness without cluttering the main menu.
- **Decisions (Sam, 2027-01-02):**
  - **Included variants:**
    - **Random Cricket** (option inside Cricket: 6 random targets instead of 15–20).
    - **Equalizer / "Equal Darts"** (X01 option: trailing player gets one final visit to steal the leg in fewer total darts).
    - **Spatial Around the World** (option inside Around the Clock: clockwise around the board instead of `1→20`).
    - **Custom Bullseye house rules** in X01 (`50/100` Bull, `75` Triple Bull, or Bull-Out Only).
    - **Alternate X01 & Cricket** (simple toggle inside Match setup).
  - **Stats rule:** Standard career stats only count standard rules (`25/50` Bull, normal Cricket `15–20`); **Equal Darts** still counts for standard X01 stats since every dart and checkout is standard.
- **Scope & Key Files:** `web/games/cricket.js`, `web/games/x01.js`, `web/games/clock.js`, `web/screens/start.js`, `web/stats.js`, `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** None
- **Autonomy:** `safe` to build once scheduled

### `CHK-01` — Upgraded Checkout & Setup Advisor
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** Upgrade X01 checkout guidance with a dynamic solver for custom/remapped boards, per-player favourite double & handedness preferences (e.g., D16 vs. D20 vs. D10, 1D vs. 2D travel), setup-phase advice to dodge bogey numbers (169, 168, 166, 165, 163, 162, 159), and miss-safe / border-aiming tips.
- **Decisions (Sam, 2027-01-02):**
  - **Favourite Double & Handedness:** Stored per player in `Settings → Players` (so two players at the same board can prefer different doubles).
  - **Setup Phase / Bogey avoidance:** Shown in **both Simple and Detailed mode** whenever a bogey number is in play (171–350 setup range).
  - **Miss-safe / border-aiming tips:** Primary route stays clean; subtle secondary line or tap-to-expand `"Safe / alt"` in Detailed mode (e.g., `8/16` border on 48/44).
  - **Dynamic solver:** Keep the curated PDC / favourite-double table on Standard boards; switch seamlessly to the dynamic solver whenever a remapped `VBD-01` board layout is active.
- **Scope & Key Files:** `web/games/x01.js`, `web/screens/game.js`, `web/screens/playerspanel.js`, `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** None (`VBD-01` uses the dynamic solver)
- **Autonomy:** `safe` to build once scheduled

### `TRN-01` — Training Drills & Accessibility Toggles
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** Help players sharpen mental arithmetic, reaction speed, and throw consistency while making 501 clearer for beginners and muted/hard-of-hearing rooms.
- **Decisions (Sam, 2027-01-02):**
  - **Mental Math Pause:** `Settings → In a game` toggle that hides the remaining score and checkout hint for 3–5 seconds (or until tap/next dart) so camera-scoring players keep doing subtraction in their head.
  - **Drills:** Add **Shot-Clock** (1.5–5s target timer) as an option inside `Random Targets`, and build **Line & Weight** (vertical `20–Bull–3` vs. diagonal switching with horizontal/vertical drift readout) as a dedicated new Training drill.
  - **Terminology:** Keep UK darts terminology everywhere (no US toggle).
  - **Clarity & Accessibility:** Inline *"Why is 1 a bust?"* brief explanation when a double-out visit leaves 1, on-screen visual captions/banner for voice callouts, and toggleable Guided *"Learn 501"* first-match hints for beginners.
- **Scope & Key Files:** `web/games/random.js`, new `web/games/lineweight.js`, `web/screens/game.js`, `web/screens/settings.js`, `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** None
- **Autonomy:** `safe` to build once scheduled

### `ANA-01` — 2D Shot-Dispersion Analytics & Personal Optimal Aim Advisor
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** Turn raw camera `(x, y)` dart coordinates into actionable coaching: fit each player's 2D Gaussian dispersion in millimetres (horizontal "line" spread $\sigma_x$ vs. vertical "weight/gravity" spread $\sigma_y$ and directional bias), recommend their statistically highest-EV aim point (Tibshirani model), group double hit rates by clock orientation (vertical vs. horizontal vs. diagonal), split Scoring Phase (>170) vs. Checkout Phase (≤170), and distinguish intentional doubles from "missed-inside save" doubles.
- **Decisions (Sam, 2027-01-02):**
  - **Intended target source:** Both explicit-target training games (99 Darts, Segment, Bullseye, Clock) and clear-intent X01 shots (e.g. double attempts).
  - **Where it lives:** Stats screen only (dedicated "Grouping & Aim" card with ellipse + EV heatmap — keeps the game screen calm).
  - **Data gate:** Honest `ENOUGH` gate of ~60 camera-scored darts at known targets (with progress indicator until ready); **camera `(x, y)` darts only** for dispersion math (exclude tapped darts).
  - **Included supporting stats:** Scoring Phase (>170) vs. Checkout Phase (≤170) 3DA split, clock-angle double hit rate (vertical D20/D3 vs. horizontal D11/D6 vs. diagonals), and intentional vs. "missed-inside save" double breakdown (D16/D20 vs. rescue D8/D4/D2).
- **Scope & Key Files:** `web/stats.js`, `web/screens/stats.js`, `web/board.js` (dispersion ellipse & EV overlay), `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** None
- **Autonomy:** `safe` to build once scheduled

### `VBD-01` — Virtual Board Remapping (Board Layouts & Darts 960)
- **Status:** `[ ]` scoped with Sam (2027-01-02), not in a phase yet
- **Goal & Player Value:** Let players throw on a standard physical board while the app scores a remapped number ring using camera `(x, y)` coordinates or the interactive SVG board — unlocking Parker, Percy, Singmaster, Pi, Easy/Beginner ("Speed"), Bottom-Lock, Lefty-Mirrored, whole-wedge rotations, and Chess960-style randomized rings ("Darts 960") with shareable seeds.
- **Decisions (Sam, 2027-01-02):**
  - **v1 scope:** Number-ring remapping only (presets + Darts 960 + whole-wedge rotations/mirroring) so physical wires still match segments. Virtual ring-geometry scaling, 9° half-wedge rotation, and concentric archery are deferred to a follow-up (`VBD-02`).
  - **Where it lives:** Per-game `"Board layout"` option in Start/Setup (e.g. X01 & Cricket, defaulting to Standard).
  - **Stats:** Excluded from standard X01/Cricket career stats; tagged by layout and viewable in match history.
  - **At-the-oche aids:** High-contrast remapped SVG board + target highlight on screen/TV, printable paper/velcro number-ring PDF export, and voice caller announcing the virtual score and target bed.
- **Scope & Key Files:** `web/board.js` (ring-mapping layer + remapped SVG rendering), `web/games/x01.js`, `web/games/cricket.js`, `web/screens/start.js`, `web/screens/game.js`, printable PDF ring generator, `web/locales/{de,it,nl,ja}.js`, tests.
- **Dependencies:** `CHK-01` (dynamic checkout solver for remapped layouts)
- **Autonomy:** `safe` to build once scheduled; `needs-sam` for real-board try
