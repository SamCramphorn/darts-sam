# Online Play & Social — Converged Product, UX & Architecture Spec

**Date:** 2026-12-07 · **Status:** Converged (Darts S.A.M Product Council — Competitive, Systems, UX, Product Lead) · **Target:** Online v1 (Private Links/QR + Friends) → v1.5 (Snapshots & Profiles) → v2 (Public Lobbies)

---

## 1. Executive Summary & Locked Decisions

Darts S.A.M's Online Play & Social system brings zero-paywall remote play, friends, real presence, and cross-board matches to the web app while keeping `server/host.py` lightweight, OpenCV-free, and strictly respectful of per-account database isolation and user privacy.

| Area | Locked Decision | Rationale |
| --- | --- | --- |
| **v1 Scope** | **Private Links/QR + Friends only** in v1; defer **Public Lobbies** to v2 | Prevents dead/empty public queues on day one and avoids importing public-lobby DNF/cheating moderation before player density exists. |
| **Day-1 Acquisition Wedge** | Discord/WhatsApp-native room links + inline SVG QR codes + zero paywalls | DartCounter/AutoDarts players already organize matches in Discord/Facebook leagues; a 1-click free room link converts them immediately. |
| **Scoring Boundary** | All camera vision (`app.py`, `phonevision.py`) stays **100% on-device**; `host.py` stays OpenCV-free | Zero server GPU/video cost; only ~120-byte dart events traverse `/ws`; deterministic `web/engine.js` replays all matches identically. |
| **Mode Compatibility** | **Career** stays 100% local; **Zombie Siege** & seeded games work online automatically | `engine.js` is pure given `{gameId, players, opts, log}` with `opts.seed` locked by host at match start. |
| **Navigation** | Keep `.home-tabs` at 3 tabs (`Matches \| Practice \| Modes`); add top-level **`Online`** to `pageHead`/`pageFoot` | Avoids 4-tab crowding on 360px phones; keeps Friends & Presence unified inside `#/online` instead of splitting across `Stats`. |
| **Anti-Cheat & Trust** | **v1:** Input-source badges (`Multi-Cam`, `Phone Cam (Beta)`, `Manual`) + cached objective reputation (`host.db`). **v1.5:** Opt-in ephemeral board snapshots (memory-only). | Delivers ~80% of the trust win in v1 with zero disk/TTL bloat; avoids DartCounter's freezing video streams and retaliatory 1-star ratings. |
| **Multi-Seat Schema** | `seats_json` stores `controllerAccountId`, `displayName`, `isGuest`, `inputMode` | Supports 1v1 now and living-room guests / cross-board 2v2 with zero v2 schema rewrite. |
| **Anti-Spoof (Thin Host)** | Dual-client `room.confirm` on `finished: true` (mismatch → `disputed`) | Prevents trivial DevTools win spoofing without porting `engine.js` to Python. |
| **Undo & Correction** | Pre-handoff (5s `visithold`): unilateral undo/edit. Post-handoff before opponent Dart #1: `Correction Request` (Accept/Reject). After opponent Dart #1: locked. | Eliminates mid-visit hijacking and rollback ambiguity while staying hands-free for camera misreads. |
| **History Durability** | 7-day retention in `host.db` + `GET /api/rooms/pending` pull on `sync.js` boot | Closing a tab on match dart never loses match history. |
| **DNF / Forfeit Rule** | Before Leg 1 finishes: void + quitter DNF hit. After ≥1 leg: staying player wins with **actually thrown** stats only + quitter DNF hit. | Protects staying players without enabling stat-farming collusion. |
| **Rollout** | Gated behind `ONLINE_ON_MENU = false` + `onlineEnabled()` (`?online=1` on `localhost`/`server-sam`); hidden release N, flip on release N+1 | Follows repo release policy (L1) and prevents older installed clients from choking on new match metadata. |

---

## 2. Competitive Edge vs. DartCounter & AutoDarts

1. **Free Forever, Zero Hardware Lock-In:** Unlimited online matches, full history/stats/heatmaps, Killer/121, and unlimited Phone Cam (Beta) — directly undercutting DartCounter Ultimate (~$40/yr, 3 free online matches/wk) and AutoDarts Plus (~$6/mo, paywalled Lens/Killer/121/private tournaments).
2. **10-Second Discord/QR Friend Lobbies:** Native inline SVG QR codes + 1-tap share links with format/legs/input-badge preview text + native cross-board 2v2 / local guests — beating AutoDarts' reliance on third-party browser extensions (*Tools for Autodarts*).
3. **Hands-Free Camera Oche Flow:** Takeout-triggered commit + 5s `visithold` + voice `"Undo"` + 1-tap `Correction Request` eliminates walking back to the screen to click "Next" or arguing in chat over misreads.
4. **Objective Trust Without Freezing Video:** Server-verified `Multi-Cam` badge (via `relay.cameras(accountId) > 0`), `Phone Cam (Beta)`, and `Manual` labels paired with objective completion %, camera-verified %, and turn pace — zero abusable star ratings and zero heavy video relays.
5. **10-Foot TV / Cast Craft:** High-contrast broadcast scoreboard (`tvRemainHtml`) + `Simple mode` without UI clutter or fake online presence.

---

## 3. Local-First Architecture & Protocols

### 3.1 Scoring & Sync Data Flow
1. Camera darts flow `server/app.py` → `server/link.py` → `server/relay.py` → the thrower's browser via `/ws` (or locally via `web/phonevision.py` / manual tap).
2. During an online match, only the active seat's controller browser emits validated dart events (~120 bytes JSON) to `server/host.py` over the existing authenticated `/ws` connection.
3. `server/rooms.py` (in-memory hub inside `host.py`) checks turn authority, sequences the event, persists `log_json` to `host.db`, and broadcasts to room subscribers.
4. Every client replays `{gameId, players, opts, log}` locally through `web/engine.js` (`compute(match)`).

### 3.2 SQLite Schema (`host.db` in `server/hoststore.py`)
Per-account `accounts/<id>/darts.db` files remain strictly isolated (zero cross-account joins; `delete_account` still removes the row + folder). Add four tables to `host.db` (WAL mode, `ON DELETE CASCADE`):

```sql
CREATE TABLE friend_codes (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  code       TEXT NOT NULL UNIQUE            -- 6-char hoststore.CODE_LETTERS, rotatable
);

CREATE TABLE friendships (
  a_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, -- invariant: a_id < b_id
  b_id         TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  requester_id TEXT NOT NULL,
  status       TEXT NOT NULL,                -- 'pending' | 'accepted' | 'blocked'
  updated      INTEGER NOT NULL,
  PRIMARY KEY (a_id, b_id)
);

CREATE TABLE online_matches (
  id                   TEXT PRIMARY KEY,     -- 16-hex
  code                 TEXT UNIQUE,          -- 6-char invite code (NULL once finished/abandoned)
  host_id              TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  status               TEXT NOT NULL,        -- 'lobby' | 'playing' | 'confirming' | 'finished' | 'abandoned' | 'disputed'
  game_id              TEXT NOT NULL,
  opts_json            TEXT NOT NULL,        -- includes locked seed for seeded games + snapshots bool
  seats_json           TEXT NOT NULL,        -- [{seat, controllerAccountId, displayName, isGuest, inputMode, ready, connected}]
  log_json             TEXT NOT NULL,        -- engine.js log array (max 64 KB)
  seq                  INTEGER NOT NULL DEFAULT 0,
  turn_seat            INTEGER NOT NULL DEFAULT 0,
  winner_seat          INTEGER,              -- NULL if void/coop/in-progress
  synced_accounts_json TEXT NOT NULL DEFAULT '[]',
  created              INTEGER NOT NULL,
  updated              INTEGER NOT NULL
);

CREATE TABLE account_profiles (
  account_id   TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  avg_3d       REAL,
  matches_done INTEGER NOT NULL DEFAULT 0,
  matches_dnf  INTEGER NOT NULL DEFAULT 0,
  cam_pct      REAL,
  turn_pace_s  REAL,
  career_tier  TEXT,
  zombie_wave  INTEGER,
  updated      INTEGER NOT NULL
);
```

- **`account_profiles` refresh:** Lazily updated on `PUT /api/matches/{id}` (reading only that account's own `darts.db`), on room finish/forfeit (`matches_done`/`matches_dnf`), and via bounded settings sync for `career_tier`/`zombie_wave`. Lobby previews and profile cards read solely from `host.db`.
- **`inputMode` values:** `'multi-cam' | 'phone-beta' | 'manual'`. Server verifies `'multi-cam'` via `relay.cameras(accountId) > 0`; otherwise downgrades to `'manual'` or `'phone-beta'`.

### 3.3 HTTP Endpoints (`server/host.py`, cookie-auth + `same_origin` CSRF)
- **Rooms:**
  - `POST /api/rooms {gameId, opts, seats?}` → `{id, code, room}`
  - `POST /api/rooms/join {code, displayName?, inputMode?}` → `{room}`
  - `GET /api/rooms/{id}` → full room snapshot (cold-load / reconnect)
  - `POST /api/rooms/{id}/seats {action: 'add_local'|'remove_local', displayName?}` → multi-seat guest / 2v2 management while `status == 'lobby'`
  - `POST /api/rooms/{id}/invite {accountId}` → accepted friends only
  - `POST /api/rooms/{id}/start` → host starts match (locks `opts.seed` for seeded games)
  - `POST /api/rooms/{id}/leave` → leave lobby or disconnect cleanly
  - `POST /api/rooms/{id}/forfeit` → claim win/void after 120s opponent disconnect grace window
  - `GET /api/rooms/pending` → finished/abandoned rooms from last 7 days not yet in `synced_accounts_json`
  - `POST /api/rooms/{id}/ack` → mark current account synced
- **Friends & Profiles:**
  - `GET /api/friends` → `{code, accepted, pendingIn, pendingOut}` (with cached `account_profiles` + live presence)
  - `POST /api/friends/code/rotate` → `{code}`
  - `POST /api/friends/request {code}`
  - `POST /api/friends/{id}/{accept|decline|block}`
  - `DELETE /api/friends/{id}`
  - `GET /api/profiles/{id}` → cached `account_profiles` (self, accepted friends, or current room co-participants only)
- **Ephemeral Board Snapshots (v1.5, opt-in via `opts.snapshots: true`):**
  - `POST /api/rooms/{id}/snap` → JPEG ≤ 80 KB, max 12 per room, rate-limited 1 per 10s; stored **in-memory only** in `server/rooms.py` (never written to disk; purged on room end or 30 min TTL).
  - `GET /api/rooms/{id}/snap/{snapId}` → room members only.

### 3.4 WebSocket Protocol (Multiplexed on existing `/ws`)
Reuse the single authenticated `/ws` socket per tab via `server/rooms.py` alongside `server/relay.py`:

- **Client → Host:**
  - `{"type":"ping"}`
  - `{"type":"room.sub","roomId","sinceSeq"}`
  - `{"type":"room.ready","roomId","ready":true}`
  - `{"type":"room.act","roomId","baseSeq","opId","ev":{...},"turnEnd":bool,"nextSeat":int,"finished":bool,"winnerSeat":int|null}`
  - `{"type":"room.undo","roomId","baseSeq","opId"}` *(pre-handoff only)*
  - `{"type":"room.edit","roomId","baseSeq","opId","index":int,"ev":{...}}` *(pre-handoff only)*
  - `{"type":"room.correct.req","roomId","reqId","index":int,"ev":{...}|null}` *(post-handoff, before opponent Dart #1)*
  - `{"type":"room.correct.res","roomId","reqId","accept":bool}`
  - `{"type":"room.confirm","roomId","seq":int,"winnerSeat":int|null}`
  - `{"type":"room.react","roomId","code":"nice"|"180"|"gg"|"unlucky"}`
  - `{"type":"room.rematch","roomId","accept":bool}`
- **Host → Client:**
  - `{"type":"pong"}`
  - `{"type":"presence","accountId","state":"online"|"in_lobby"|"in_game"|"offline"}` *(accepted friends only)*
  - `{"type":"invite","roomId","code","from","gameId","optsBrief"}`
  - `{"type":"room.state","room":{...}}`
  - `{"type":"room.ev","roomId","seq","ev","turnSeat","status"}`
  - `{"type":"room.resync","room":{...}}`
  - `{"type":"room.correct.req","roomId","reqId","fromSeat","index","ev"}`
  - `{"type":"room.correct.res","roomId","reqId","accepted":bool}`
  - `{"type":"room.dispute","roomId","seq"}`
  - `{"type":"room.react","roomId","fromSeat","code"}`
  - `{"type":"room.snap","roomId","seq","snapId","fromSeat"}` *(v1.5)*

---

## 4. Failure Modes, Turn Authority, Anti-Spoof & Load Protection

1. **Heartbeats & Reconnect Grace:** Client sends `ping` every 15s; 45s silence closes the socket and sets `connected: false` on seats owned by that account, starting a **120s reconnect grace window**. On reconnect, client sends `room.sub {roomId, sinceSeq}` and receives missed events or full `room.state`, restoring exact scores and RNG state via `engine.compute()`.
2. **Turn Authority & Idempotent Retries:** Server rejects `room.act` unless `sender == seats[turn_seat].controllerAccountId`, validates `ev` schema (`t` in `dart|next|bust|visit`, `seg` 0–25, `mult` 0–3), and caches the last 32 `opId`s per room so Wi-Fi retries return idempotent acks instead of double-scoring. Stale `baseSeq` returns `room.resync`.
3. **Dual-Client Match-End Confirmation (Thin Anti-Spoof):** When `room.act` asserts `finished: true`, the room transitions to `confirming` (10s timeout) until the opposing controller sends `room.confirm {roomId, seq, winnerSeat}` computed from its own `engine.compute()`. If both agree (or opponent is disconnected past grace), status becomes `finished`. If they disagree, status becomes `disputed` and no win is credited.
4. **Zero-Drama Misread Correction State Machine:**
   - *Phase 1 — Active visit & 5s `visithold` (before handoff):* active controller may send unilateral `room.undo` or `room.edit`. Works hands-free via voice `"Undo"`.
   - *Phase 2 — Post-handoff, before opponent throws Dart #1:* previous thrower sends `room.correct.req`. Server pauses input and prompts opponent (`15s` timeout = auto-reject). On accept, server mutates `log_json`, increments `seq`, and broadcasts `room.state`.
   - *Phase 3 — Opponent has thrown Dart #1:* server rejects correction (`locked_opponent_throwing`). Prevents mid-visit hijacking and rollback ambiguity.
5. **Non-Abusable DNF / Forfeit Rule:** After 120s disconnect grace, the staying controller may call `POST /api/rooms/{id}/forfeit`:
   - *Before Leg 1 completes:* room is `abandoned` with `winner_seat = NULL` (void match). Disconnected controller gets `matches_dnf += 1`. Staying player keeps raw thrown dart stats only.
   - *After ≥1 leg completes:* room is `abandoned` with `winner_seat = stayingSeat`. Disconnected controller gets Loss + `matches_dnf += 1`. Staying player gets the Win and keeps all **actually thrown** stats (3DA, First-9, checkout %, achievements) with zero synthetic leg/checkout padding.
6. **Guaranteed Post-Match Persistence:** `online_matches` rows stay in `host.db` for **7 days** after `finished`/`abandoned`. On boot or reconnect, `web/sync.js` calls `GET /api/rooms/pending`, persists any un-synced match via `PUT /api/matches/{id}`, and acknowledges via `POST /api/rooms/{id}/ack`.
7. **Server Strain & Abuse Limits:** Reuse `host.py`'s `Tries`: 10 room creates/min, 20 joins/min, 10 friend requests/min, 30 WS actions/min, 1 reaction per 3s per account. Max 1 active room per account; max 64 KB `log_json`; `blocked` friendships silently drop requests/invites; background sweep expires idle lobbies (30 min) and finished/abandoned rooms (7 days).

---

## 5. UX / UI Flows

### 5.1 Unified `#/online` Hub & Navigation
- **Top-level nav:** Keep `.home-tabs` at 3 tabs (`Matches | Practice | Modes`) and add **`Online`** to `pageHead`/`pageFoot` (`Play | Online | Stats | Settings`). Signed-out guests see a clean sign-in prompt (no paywall nags).
- **Single `#/online` screen (mobile stacked `.step` cards; desktop 2-column grid):**
  1. **Join by Code:** Compact 6-char input (`ABC-123`) + `Join`. Deep links (`#/online/join/ABC123`) open a lobby preview showing game, rules, input badges, and host's cached 3DA before joining.
  2. **Create Private Room:** Reuses existing game + option chips (`X01`, `Cricket`, `Killer`, `Shanghai`, seeded `Zombie Siege` when arcade is enabled).
  3. **Friends & Real Presence:** Compact `My Friend Code · Copy / Rotate` strip, friend request input, and live friend list (`In Lobby`, `In Match`, `Online`, `Offline` — **never simulated**) with 1-tap `Invite`, `Profile/H2H` (v1.5), and `Remove/Block`.
- **Waiting Room:**
  - Renders a **zero-dependency inline SVG QR code** (theme-aware high contrast) next to the 6-char room code and 1-tap `Share / Copy link` (Web Share API with clipboard fallback and Discord/WhatsApp-ready invite summary).
  - **10-foot TV / landscape:** Auto-scales QR + room code large on the left and seated players on the right for across-the-room scanning.
  - **Local guests & cross-board 2v2:** `+ Add local player` lets any connected device claim extra seats from their local roster or a guest name, grouped cleanly by board (`Sam's board: Sam + Alex` vs. `Jamie's board: Jamie + Pat`).

### 5.2 In-Match Online UX (`web/screens/game.js` & `web/cast.js`)
- **Turn Ownership:** Active player's `.pcard.cur` glows in theme accent + `YOUR THROW` pill; opponent's turn locks local input, pulses opponent's card, and shows `{Name} throwing…` with live dart-by-dart animations (`pop` in `.turn` + dart marker on `#board`).
- **Input Badges:** Every seat displays its verified badge (`Multi-Cam`, `Phone Cam (Beta)`, or `Manual`).
- **Camera Hands-Free Flow:** Extends `visitFlash` (`vflash`) and `pullWait`: 3rd dart holds for 5s `visithold` (voice `"Undo"` or tap-edit) and auto-commits on takeout. Post-handoff pre-dart-1 correction shows a non-blocking banner (`Sam: T20 → S20 · Accept / Reject`).
- **Connection States:** Header `.conn` pill shows degraded RTT only when needed; local drop shows non-destructive `Reconnecting… darts paused`; opponent drop shows `{Name} disconnected · Waiting 2:00 to rejoin` with live countdown and post-grace `Keep waiting` / `Claim win (or End & save stats)`.
- **Quick Reactions:** 4-pill bar on opponent's turn (`👏 Nice`, `🔥 180!`, `🎯 Good out`, `🤝 GG`) floating a 2.5s toast in `.banter`; auto-hidden in `Simple mode` and 1-tap muteable.
- **TV / Cast & Post-Match:** `tvRemainHtml` shows broadcast-clean scores, averages, input badges, and a subtle link dot (no chat/controls). Post-match reuses `.banner.win` + `summaryHtml()` + `Share card` + 1-tap `Rematch`.

### 5.3 v1.5 UX Additions (Deferred from v1)
- **Snapshot Verification:** Non-modal `📷` thumbnail pill inside `.lastvisit` and post-match scoresheet; tapping opens a lightweight lightbox (crop + input badge). Suppressed in `Simple mode`; TV shows only a subtle `📷` icon.
- **Profile Cards & Online H2H:** Compact drawer reading `account_profiles` (3DA, completion %, cam %, Career tier, Zombie high wave) + local H2H drilldown keyed on stable `accountId`.
- **Waiting-Room Warm-up Darts:** Purely client-local throw practice while `status == 'lobby'`.

---

## 6. Feature Flags, Privacy & Repo Rules

- **Feature Flag (`web/screens/home.js`):**
  ```js
  const ONLINE_ON_MENU = false;
  export const onlineEnabled = () => ONLINE_ON_MENU
    || (isArcadeHost() && (
      new URLSearchParams(location.search).get('online') === '1'
      || (typeof localStorage !== 'undefined' && localStorage.getItem('dartssam.online') === '1')
    ));
  ```
- **Two-Step Rollout (L1):** Ship complete hidden code in release N (no `release.json` entry); flip `ONLINE_ON_MENU = true`, bump `web/sw.js` `CACHE`, and add the single launch note in release N+1.
- **Privacy (L2):** Friend discovery uses rotatable 6-char codes only (never emails); presence is broadcast strictly to accepted friends; snapshots are opt-in and memory-only; `counted()` screen analytics log counts only (never account IDs, names, or room codes).
- **Honesty & Accessibility (L3/L4):** Zero fake presence, zero bot-padded lobbies, Phone Camera always labelled `Beta`, all 5 themes (including *Chalk & Oche*) + `prefers-reduced-motion` verified, zero external CDNs or third-party assets, all new web modules listed in `web/sw.js`.

---

## 7. Testing & Verification Strategy

- **Python / Server (`tests/test_online.py` via `.venv/bin/python -m tests`):**
  - Room lifecycle (create, join, multi-seat local guest, start, leave), cookie auth + `same_origin` CSRF.
  - Turn authority rejection, `ev` schema validation, `opId` retry deduplication, stale `baseSeq` → `room.resync`.
  - Heartbeat timeout, 120s grace window, `sinceSeq` reconnect replay, pre-Leg-1 void vs. post-Leg-1 forfeit & DNF accounting.
  - Dual-client `room.confirm` match completion and mismatch → `disputed`.
  - Unified correction state machine (unilateral pre-handoff, Accept/Reject pre-Dart-1, locked post-Dart-1).
  - 7-day `GET /api/rooms/pending` + `POST /api/rooms/{id}/ack`.
  - Friends CRUD, rotatable codes, silent block drops, friend-only presence, `Tries` rate limits, ephemeral snapshot memory cap & TTL (v1.5).
- **Frontend / Rules (`tests/online.test.mjs` via `node --test tests/*.mjs`):**
  - Deterministic log replay across two simulated clients (X01, Cricket, seeded Zombie Siege), inline SVG QR generator output, `sw.js` cache manifest parity, i18n keys.
- **Local Hand-Try Check:**
  - Start `.venv/bin/python -m server.host` against a throwaway data directory (`sharing` off), open two browser profiles (or desktop + phone on LAN) at `?online=1`, create a room, scan QR / join by code, play a full leg including undo/correction and simulated tab reload, and confirm match history lands in both accounts' `darts.db`.
