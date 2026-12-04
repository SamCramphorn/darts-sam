# Arcade Mode & Zombie Siege — Final Converged Proposal

**Date:** 2026-12-04 · **Status:** Converged after 3 rounds of codebase-verified review (AGY ↔ Claude) · **Ready for M1 sign-off**

> **Verification status:** Doc-only proposal; no project files have been modified yet. Every file path, line number, and engine/database contract below was verified against the live codebase (existing `sw`, `games`, and `i18n` suites pass 91/91). The Round 2 Monte Carlo balance run used `web/board.js` rings and `web/bot.js` spreads, but its script is not yet committed and no live-board or camera playtesting has taken place.

---

## 1. Executive Summary & Locked Decisions

We are adding **Arcade Mode** to `darts-sam` behind a feature flag, starting with one flagship wave-defence game: **Zombie Siege** (`web/games/zombies.js`). It is deterministic, Undo-safe, 100% hands-free for camera play, tappable without cameras, offline-first, and supports solo plus 2–4 player shared co-op.

Three rounds of review caught 14 real codebase, persistence, camera-UX, and test-suite traps before a line was written. The plan below is stripped down to a **lean M1** so Sam gets a playable, CI-green text-panel prototype on `server-sam` first, followed by the DOM/SVG battlefield (M2), original SVG art & Web Audio SFX (M3), and a staged hidden-release rollout ahead of public launch (M4).

| Decision | Locked Recommendation | 1-Line Rationale |
| --- | --- | --- |
| **Flag scope** | `isLocalDev()` **plus `server-sam`** for arcade (`?arcade=1` or `dartssam.arcade=1`) | `isLocalDev()` misses `server-sam`, so Sam could not open the prototype there; keeps `app.dartssam.co.uk` clean until M4. |
| **Hidden-mode isolation** | Add `LISTED_GAMES` export alongside `GAMES` | Keeps `zombies` replayable in `GAMES` while hiding it from `landing.js`, `stats.js`, `rules.html` tests, and `"Been round the board"` achievements. |
| **M1 home tab** | Put the flagged card in **Practice** for M1; add dedicated **Arcade** tab in M2 | Avoids stranding the card (no `arcade` tab exists yet) and cuts M1 UI churn. |
| **Co-op scope** | Ship **1–4 player shared co-op in M1** with `coop: true` | Turn order, shared safehouse state, and team end-of-run shape the core state and persistence; retrofitting later is costly. |
| **Team end-of-run contract** | `s.winner = -1` inside `compute()` only; `winner: null, finished: true` over wire/DB | Prevents fake Player 1 wins, fake head-to-head records, and `db.py` rejecting `-1` while avoiding any schema migration. |
| **Stage technology** | **DOM + flat comic-retro SVG** outside `.side` (no `<canvas>`, no rain loop) | `.side.innerHTML` resets on every render; DOM/SVG needs no rAF loop for 6 enemies, scales to 4K TV, and respects all 5 themes (rule L3). |
| **Camera Dart 3 timing** | Keep wave advance in `turnStart(s)`; animate advance on takeout via `pullPreview` in M2 | Keeps rules pure and Undo-safe; M1 accepts early preview (explicitly flagged on Sam's test build). |
| **Audio & Caller** | Keep default core sounds/caller in M1; switch to shared `AudioContext` + `ownSfx` + `quietDarts` in M2 | Setting `ownSfx` before arcade SFX exist makes M1 silent; sharing `sfx`'s private context avoids iOS silent camera audio. |
| **Balance numbers** | Treat Round 2 numbers as **provisional v1**; commit the simulation script in M1 | Tune after real-board play on `server-sam`; lock `opts.rules` history preservation once real accounts save runs. |
| **Daily Run** | Defer to M2; stamp `YYYYMMDD` in `initOpts()` once; promise same enemy schedule **for the same player count** | `compute()` must never read `Date`; co-op round-based day/night phasing means 1P and 4P see different Midnight cadence. |
| **Throws in Stats** | Count arcade throws in dart totals & heat map; exclude from X01, wins, H2H, and (while hidden) achievements | They are real darts thrown at the board; `coop: true` and `LISTED_GAMES` keep competitive stats clean. |
| **Rollout order** | Ship hidden module in **release N**; flip `ARCADE_ON_MENU = true` in **release N+1** | Prevents older installed apps from failing when syncing a `zombies` match from a shared account. |
| **Collaborator terms** | Collaborator opens own PRs under `CONTRIBUTING.md` (AGPL v3 + relicensing grant); own work or CC0 assets only | Avoids licence conflicts with Sam's relicensing grant and keeps the app 100% free of CDNs or sponsor links (rule L4). |

*(Sam: reply with any single row you want flipped before M1 starts.)*

---

## 2. What the Claude ↔ AGY Review Caught & Fixed

| Area | Catch Found in Codebase Review | Resolution Locked in Final Spec |
| --- | --- | --- |
| **`server-sam` access** | `isLocalDev()` (`home.js:30`) only allows `localhost`, `192.168.*`, `10.*`, locking Sam out on `server-sam`. | `arcadeEnabled()` additionally allows `location.hostname === 'server-sam'`. |
| **CI blockers in M1** | Registering `zombies` in `GAMES` immediately fails `tests/sw.test.mjs:33`, `tests/games.test.mjs:760,1088,1114`, and `tests/i18n.test.mjs:93-132`. | Add `sw.js` entry + `help()` on options in M1; point `rules.html` and `i18n` `GAMES` checks at `LISTED_GAMES` with zero `t()` literals in hidden M1 so 4-locale translation waits until M3. |
| **Hidden-game leaks** | `GAMES` drives `"Been round the board"` (`achievements.js:113,125-126`, `tests/achievements.test.mjs:97,100`), `landing.js:196-200`, and `screens/stats.js:483`. | Export `LISTED_GAMES` for those consumers while `gameById()` / `compute()` stay on `GAMES`. |
| **Co-op false wins & server rejection** | `s.winner = 0` awards Player 1 wins + H2H (`stats.js:391`) + `sfx.win()` (`game.js:502`). Sending `-1` fails server validation (`sync.js` drops match); `MatchIn` (`data_api.py:67-80`) had no `finished` field, `export_match` (`db.py:646`) didn't return it, and SQL `SUM` (`db.py:1304,1332,1387`) returns `NULL` on all-NULL winners. | Keep `-1` inside `compute()` only; send `winner: null, finished: true`; add `finished` to `MatchIn`, `save_match`, `export_match`, `COALESCE(SUM(...), 0)`, and update the 7 client sites checking `winner != null`. |
| **Stage teardown in `.side`** | `renderGame()` overwrites `.side.innerHTML` (`game.js:1112`) and `fit()` scales `.side` down to `0.4`. | Mount `.arcade-stage` as a direct grid child of `.game`, keyed on `match.id + ':' + game.id`, with explicit teardown on screen/match change. |
| **Camera Dart 3 & `pullPreview`** | Generic preview showed the post-advance wave while Dart 3 was still in the board; returning `after` + snapshot dropped thrower/round/darts; mutating zombies corrupted shallow copies; `camEnded` (`game.js:452`) skips preview on fatal Dart 3. | Deep-copy `s.preAdvance` (with `advanceEvents: []`), merge via `Object.assign(preview, game.pullPreview(...))` after generic preview (M2), and document that fatal Dart 3 breaches show immediately. |
| **Camera UX & oche gaps** | 4s inter-player drop window (`game.js:401`) was invisible; Undo with hidden board forced extra taps; `canTv` (`game.js:834`) capped TV at 2 players; Simple mode hides `panel()` (`game.js:1137`). | Show turn-wait countdown on stage; auto-open board on Undo (M2); disable TV for arcade in M1 (team strip later); put active threats/items in `hint()` from M1. |
| **Audio, Caller & Highlights** | Second `AudioContext` stays silent on iOS camera events; `showTotal: false` makes caller read every dart (`game.js:454`); `call(s)` runs immediately (`game.js:483`) and could spoil advances; `showTarget` clears `aimAt` (`board.js:395`). | Expose context getter on `sfx` object (M2); add `quietDarts: true` + `ownSfx: true` in M2; `call(s)` reads `lastEvents` only; render multi-target highlights in a separate SVG group. |
| **Replay & Daily drift** | Reading `Date` inside `compute()` mutates history tomorrow; `rules: opts.rules ?? 1` locked new games to v1 forever; `nextId` shifted drops when the zombie cap skipped spawns; `End turn` pads 1–3 misses via `dart()`. | Stamp `opts.rules = CURRENT` and Daily `YYYYMMDD` once in `initOpts()`; key drop PRNG on `(wave, spawnIdx)`; trigger animations on `throws.length > prev` (not `=== prev + 1` or `log.length`). |
| **Gameplay & balance flaws** | 8 zombies + 6 items overcrowded the board and caused accidental Medkit waste; per-visit day cycle made Player 4 always face Midnight; fixed caps let strong players run forever; Round 2 balance summary overstated tightness and omitted weights. | Cap at **6 zombies / 4 items**; block no-op item triggers; advance day/night once per **full round**; add wave escalation; mark Round 2 table **provisional v1** and commit the simulation script in M1. |

---

## 3. Zombie Siege Game Design (Locked v1 Spec)

### Core Loop

1. **Setup:** Pick **Difficulty** (`Casual`, `Normal`, `Hardcore`) and 1–4 players (plus **Run**: `Random` or `Daily` from M2).
2. **Visit (1 Wave):** The active player throws 3 darts (or uses `End turn` / `No score`, which pad misses through `dart()`). Each dart immediately resolves against active zombies, backpack items, or bullseye specials.
3. **Wave Advance (end of visit, via `turnStart(s)`):**
   1. Surviving zombies advance toward the safehouse (unless `freeze > 0`, which decrements by 1).
   2. Any zombie reaching `y >= 100` hits `barricade` first, then `hp`, and is removed.
   3. Any Looter reaching `y >= 50` steals the oldest backpack item (`items[0]`) and flees. **If the backpack is empty, the Looter keeps marching to `y >= 100` and deals `1` breach damage.**
   4. If `hp <= 0`, the run ends (`s.winner = -1` inside `compute()`).
   5. Otherwise, `wave` increments (`+25` wave-clear bonus), the day/night phase updates, and the next wave spawns.
4. **Day / Night Cycle (Fair Co-op Pacing):**
   - `day = 1 + Math.floor((s.round - 1) / 4)`
   - `dayTime = ['Morning', 'Midday', 'Evening', 'Midnight'][(s.round - 1) % 4]`
   - Advances once per **full round of players**, so in 2–4 player co-op every player takes a turn in each phase rather than Player 4 permanently throwing Midnight.

### Board Mapping (100% Hands-Free, Zero Number Collisions)

Segments `1–20` are dynamically shared across at most **6 active zombies** and **4 backpack items** (never overlapping; a Boss holds 2–3 unique segments).

| Hit | Effect |
| --- | --- |
| **Zombie segment** (S / D / T) | Deals `1 / 2 / 3` base damage × **AP** (`3×`, consumes 1 AP dart) × **Freeze** (`2×` while frozen). Overkill awards damage points for actual HP removed only. |
| **Boss active sequence segment** (`seq[prog]`) | Advances `prog` by `1` regardless of multiplier (`+5` pts; `+20` pts on Treble). AP does not skip sequence steps; Freeze does not skip steps. Hitting another zombie's segment hits that zombie normally without resetting the Boss. |
| **Backpack item segment** (S / D / T) | Triggers and consumes the item scaled by multiplier (`1× / 2× / 3×`), **only if it has an effect** (see Safe Items below). |
| **Outer Bull (25) — Snap Shot** | Deals `2 × (ap ? 3 : 1) × (freeze ? 2 : 1)` to the closest zombie (tie-break: highest `y`, then highest `hp`, then lowest `seg`). If the Boss is closest, advances `prog` by `1`. Consumes 1 AP dart if active. |
| **Inner Bull (50) — Grenade** | Deals `2 × (freeze ? 2 : 1)` to **every** active zombie (and advances an active Boss's `prog` by `1`). Does not consume AP. |
| **Unassigned segment or Miss (0)** | Dry miss (does not consume AP). |

### Enemy Roster (Max 6 Active)

| Enemy | Unlock (C / N / H) | Base HP | Speed | Breach Dmg | Behaviour & Drop |
| --- | --- | --- | --- | --- | --- |
| **Walker** | W1 / W1 / W1 | `1 + floor(w/4) + escHp` | `step × escSpeed` | `1` | Standard shambler; 35% item drop on kill. |
| **Looter** | W5 / W3 / W2 | `1 + floor(escHp/3)` | `step × runnerMult × escSpeed` | `1` | Steals `items[0]` and flees at `y >= 50`, or marches to breach if backpack empty. **100% item drop on kill.** |
| **Tank** | W6 / W4 / W3 | `4 + floor(w/4) + escHp×2` | `step × 0.85 × escSpeed` | `2` | Armoured heavy; 35% item drop on kill. |
| **Runner** | W8 / W5 / W3 | `1 + floor(escHp/2)` | `step × runnerMult × escSpeed` | `1` | Fast sprinter forcing target priority; 35% item drop on kill. |
| **Abomination** (Boss) | W12 / W8 / W6 | Sequence of `2 / 2 / 3` segments | `step × 0.65 × escSpeed` | `3` | Max 1 active at once; `+150` pts + **100% item drop on kill**. |

### Backpack Items (Max 4 Slots — Safe Triggers)

If a stray dart hits an item that would do nothing (e.g. Medkit at full HP), **the item is NOT consumed** (treated as a safe no-op). If all 4 slots are full when a new drop occurs, **regular drops are skipped, while a guaranteed Boss/Looter drop replaces the oldest slot (`items[0]`)** so high-value drops are never lost to clutter.

| Item | Safe Guard (must hold to fire) | Effect (× dart mult `1 / 2 / 3`) | Cap | Drop Weight |
| --- | --- | --- | --- | --- |
| **Medkit** | `hp < maxHp` | `+1 × mult` Safehouse HP | `maxHp` | 25% |
| **AP Rounds** | `ap < 9` | `+2 × mult` AP darts (`3×` base dmg) | `9` | 30% |
| **Freeze** | `freeze < 3` | `+1 × mult` frozen turns (`2×` dmg taken) | `3` | 20% |
| **Barricade** | `barricade < 12` | `+3 × mult` gate HP (blocks breaches first) | `12` | 25% |

### Provisional v1 Balance Table (To Be Committed as Reproducible Script in M1)

> **Honesty note:** The numbers below come from Round 2's Monte Carlo runs (250 runs per cell against `web/board.js` rings and `web/bot.js` spreads), which exposed three things we will tune after Sam's first real-board sessions: (1) medians span 4.5–17 min across all 12 cells (target band: ~8–12 min on matched difficulty), (2) the post-`escWave` wall compresses Lvl 6 (23w) and Lvl 10 (24w) too tightly on Normal, and (3) multi-player co-op (where Midnight lasts `playerCount` waves) has not been simulated yet. These are **provisional v1 starting values**, not permanently frozen.

**Spawn & escalation formulas (v1):**
- **Wave spawn count:** `1 + floor((w - 1) / spawnDiv) + (dayTime === 'Midnight' && w >= 4 ? 1 : 0) + max(0, floor((w - escWave) / 5))`, capped so `zombies.length <= 6`.
- **Escalation (`w > escWave`):** `escHp = floor((w - escWave) / 2)`, `escSpeed = 1 + (w - escWave) * 0.025`.
- **Boss roll (first spawn slot only, if no Boss active and `w >= bossW`):** `35%` chance on `Midnight`, `12%` on other phases.
- **Regular type weights (among unlocked types):** Walker `45`, Runner `20`, Tank `20`, Looter `15` (normalised over unlocked pool).
- **Scoring:** `+2 × actualDmg` per hit, `+10 × maxHp` per regular kill, `+5` (`+20` Treble) per Boss step, `+150` per Boss kill, `+25` per wave survived.

| Difficulty | Start / Max HP | Base Step | Runner Mult | Unlocks (Looter / Tank / Runner / Boss) | Boss Seq | Escalates | Spawn Div |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Casual** | 7 / 9 | 14% | 1.5× | W5 / W6 / W8 / W12 | 2 | W14 | 6 |
| **Normal** | 5 / 8 | 18% | 1.75× | W3 / W4 / W5 / W8 | 2 | W10 | 5 |
| **Hardcore** | 3 / 6 | 22% | 2.0× | W2 / W3 / W3 / W6 | 3 | W8 | 4 |

| Skill (`bot.js` Level) | Casual (median / p90 / score) | Normal (median / p90 / score) | Hardcore (median / p90 / score) |
| --- | --- | --- | --- |
| **Lvl 2 (25 avg, beginner)** | 21w (~10.5m) · p90 25w · 639 | 13w (~6.5m) · p90 17w · 388 | 9w (~4.5m) · p90 12w · 245 |
| **Lvl 4 (38 avg, pub)** | 28w (~14.0m) · p90 34w · 1,178 | 19w (~9.5m) · p90 24w · 780 | 14w (~7.0m) · p90 18w · 566 |
| **Lvl 6 (51 avg, mid)** | 32w (~16.0m) · p90 37w · 1,646 | 23w (~11.5m) · p90 27w · 1,184 | 15w (~7.5m) · p90 19w · 729 |
| **Lvl 10 (77 avg, strong)** | 34w (~17.0m) · p90 39w · 2,083 | 24w (~12.0m) · p90 29w · 1,497 | 17w (~8.5m) · p90 21w · 1,006 |

*(Assuming ~30s/visit; `sim/zombies-sim.mjs` will be committed in M1 including 2P/4P co-op runs and documented aiming heuristics.)*

### Solo & 2–4 Player Co-op Rules

- Shared Safehouse `hp`, `barricade`, `ap`, `freeze`, `items`, `zombies`, `wave`, and team `score`.
- Players alternate 3-dart visits; `kills[i]` and `dmg[i]` track per-player contribution for `summary(s, i)` and `result(s)` (e.g. `"Survived to Day 4 (Wave 15) · Score 1,420 · Top: Sam (14 kills)"`).
- No AI bots (`game.bot` is omitted so the menu never offers computer players).

### Honest Daily Run Promise (Deferred to M2)

Because segment occupancy depends on what players kill and co-op `dayTime` advances per full round, Daily Run **never claims identical board layouts**. Menu/rules copy states clearly:
> *"Same daily enemy wave schedule for everyone playing today with the same player count."*

---

## 4. Final Technical Architecture & Exact Contracts

### A. Feature Flag (`arcadeEnabled()`) & `LISTED_GAMES`

- **`web/screens/home.js`**:
  ```js
  const ARCADE_ON_MENU = false;
  const isArcadeHost = () => isLocalDev()
    || (typeof location !== 'undefined' && location.hostname === 'server-sam');
  export const arcadeEnabled = () => ARCADE_ON_MENU
    || (isArcadeHost() && (
      new URLSearchParams(location.search).get('arcade') === '1'
      || (typeof localStorage !== 'undefined' && localStorage.getItem('dartssam.arcade') === '1')
    ));
  ```
  - **M1:** Show `zombies` inside the existing **Practice** tab when `arcadeEnabled()` is true (so `tabOfGame` does not strand the card). Fall back `setup.gameId` to `'x01'` if `!arcadeEnabled()` and a saved arcade ID is in `localStorage`.
  - **M2:** Add the fourth **Arcade** tab and update `tabOfGame(g)` for `g.kind === 'arcade'`.
- **`web/games/index.js`**:
  ```js
  export const GAMES = [...classicGames, zombies];
  export const LISTED_GAMES = GAMES.filter(g => g.kind !== 'arcade');
  ```
  *(At M4 launch, update `ARCADE_ON_MENU = true` and `LISTED_GAMES = GAMES` together in the same launch commit.)*
- **Consumers switched to `LISTED_GAMES`:**
  - `web/achievements.js:113,125-126` (both `every()` and target count stay 16) + `tests/achievements.test.mjs:97,100`.
  - `web/screens/landing.js:196-200` (`practiceList` filtered to `g.kind === 'training'`, counts use `LISTED_GAMES`).
  - `web/screens/stats.js:483` (`LISTED_GAMES` plus any `gameId` already present in the user's saved matches).
  - `tests/games.test.mjs:760-764,1114` and `tests/i18n.test.mjs:93-132` (assert `LISTED_GAMES` for rules/translations while `zombies` is hidden; keep `GAMES` for structural/replay checks).

### B. `coop: true` Persistence, Stats, Achievements, Sharecard & Overlay

**Rule:** `s.winner = -1` exists **only inside `compute()`**. `matchBody` sends `{ winner: null, finished: true }` over the wire, while `matchSheet` keeps its existing `finished` timestamp (`sync.js:120`) and sets only `winner: null` (never `-1`).

- **Server (`server/data_api.py` & `server/db.py`):**
  - `MatchIn` (`server/data_api.py:67-80`): add `finished: bool = False`.
  - `save_match` (`server/db.py:595-600`): accept `m.get("finished")` when `m["winner"] is None` to set `finished = (old and old["finished"]) or now_ms()` and persist `duration`, leaving `winner_id = NULL`.
  - `export_match` (`server/db.py:646`): include `"finished": bool(row["finished"])` so synced/shared copies arrive finished.
  - Win-count SQL (`server/db.py:1304,1332,1387`): wrap `SUM(...)` in `COALESCE(SUM(...), 0)` so all-NULL winners return `0`, never `NULL`.
- **Client (`web/sync.js`, `web/achievements.js`, `web/stats.js`, `web/screens/stats.js`, `web/screens/game.js`):**
  - `web/sync.js`: in `matchBody`, send `winner: s.winner >= 0 ? s.winner : null` and `finished: s.winner != null`; in `matchSheet`, keep its `finished` timestamp intact (`sync.js:120`) and set only `winner: s.winner >= 0 ? s.winner : null`. At `:343`, list finished co-op matches without indexing `players[-1]`; at `:523`, trigger re-pull on `body.winner != null || body.finished`.
  - Helper `isFinished(sheet)` (`sheet.winner != null || (gameById(sheet.game)?.coop && sheet.finished != null)`): apply in `web/stats.js:533` (CSV `"Finished"`) and `web/screens/stats.js:352,403,450`. Leave `web/achievements.js:56` unchanged while `zombies` is hidden (add `isFinished` there at M4 launch so hidden runs don't count toward "Finished games").
  - `web/screens/game.js`: at `:502`, skip `sfx.win()` when `after.winner < 0`; at `:912,1133`, omit `.win` card styling when `winner < 0`.
  - **Required:** `zombies.result(s)` **must** return a summary string when `s.winner != null` and `null` while active — this guarantees the end banner, caller, and `web/sharecard.js` never render `"undefined wins"`. Verified unaffected: `web/overlay.js`, `guestGameWon`, `elapsed`, `lastPlayer`, and head-to-head (automatically skipped when `winner` is `null`).

### C. Pure `web/games/zombies.js`, `initOpts()`, `opts.rules`, & Decoupled PRNG

- **`web/engine.js:71-76` (`newMatch()`):**
  ```js
  if (game?.initOpts) opts = { ...opts, ...game.initOpts(opts) };
  if (game?.seeded && opts.seed == null) opts = { ...opts, seed: Math.floor(Math.random() * 2 ** 32) };
  ```
- **`zombies.initOpts(opts)`:**
  - Always stamps `rules: CURRENT_RULES` (`1`) on new matches (`compute()` reads `opts.rules ?? 1` so future balance bumps can preserve old tables once real accounts hold runs).
  - In M2 (Daily): if `opts.run === 'daily'` and `opts.seed == null`, computes local `YYYYMMDD` integer once and writes it into `opts.seed`. `compute()` never calls `Date`. ("Play again" copies only option keys via `startOpts()`, so it cleanly picks a fresh seed/date.)
- **Decoupled PRNG (zero globals, zero DOM):**
  - Reuse `rng()` from `web/board.js:28` paired with an explicit local `mix32(...ints)` hash (Murmur3-style avalanche).
  - Three independent streams:
    1. `waveRng = rng(mix32(seed, 0x57415645, wave))` — enemy count, types, HP rolls, lanes.
    2. `segRng = rng(mix32(seed, 0x53454753, wave, spawnIdx))` — picks free segment from remaining unoccupied `1–20`.
    3. `dropRng = rng(mix32(seed, 0x44524F50, enemyWave, enemySpawnIdx))` — keyed on the enemy's immutable `(wave, spawnIdx)` tag rather than `nextId`, so skipping spawns at the 6-zombie cap never perturbs other enemies' drops.
- **M1 module exports:** `id: 'zombies'`, `kind: 'arcade'`, `coop: true`, `seeded: true`, `showTotal: false`, `minPlayers: 1`, `maxPlayers: 4`, `options` (with `brief()` and `help()`), `initOpts`, `init`, `turnStart`, `dart`, `summary`, `hint` (must list urgent threats + items for Simple mode), `result`, `panel`. No `t()` calls inside `zombies.js` while hidden in M1.

### D. Dart 3 `pullPreview`, Takeout, Undo, & `End turn`

- **M1 behaviour (known limitation):** Without `pullPreview`, camera play shows the post-advance wave while Dart 3 is still in the board (same as existing generic preview). We flag this clearly in Sam's M1 handoff.
- **M2 `pullPreview` contract:**
  - Inside `turnStart(s)` (for `wave >= 2`), immediately before advancing zombies, save a **deep copy** `s.preAdvance = structuredClone(...)` (or explicit deep map of `zombies`/`items`) with `advanceEvents: []`.
  - In `buildPullPreview()` (`game.js:123-125`), after building the generic preview, merge rather than replace:
    ```js
    if (game.pullPreview) Object.assign(preview, game.pullPreview(before, after, ev));
    ```
    This preserves the generic preview's `cur` thrower, `round`, and Dart 1–3 slots while showing the pre-advance battlefield and `lastEvents`. On `onTakeout()`, `renderGame()` switches to `s` and plays `advanceEvents`.
  - **Accepted v1 edge case:** If Dart 3 triggers a fatal breach (`after.winner != null`), `camEnded` (`game.js:452`) skips `pullWait`, so game-over renders immediately while darts are in the board.
- **Undo, `End turn`, and animations:**
  - Trigger stage shot animations on `s.throws.length > prevThrows` (not `=== prevThrows + 1` and not `match.log.length`), because `End turn` / `No score` pad 1–3 misses through `dart()` and an ignored `{t:'next'}` grows `match.log` without throwing.
  - Undo of Dart 3 (including after game over) replays cleanly to pre-advance state; in M2, Undo sets `arcadeShowBoard = true` so camera users can tap-correct immediately without extra clicks.
  - `game.call(s)` (added in M2) reads **`s.lastEvents` only** (never `advanceEvents`), because `game.js:483` speaks `call(s)` immediately on `after` and must not spoil an upcoming takeout advance.

### E. DOM/SVG Stage Hook Outside `.side` & Responsive Layouts (M2/M3)

- **Mount point:** `<div class="arcade-stage" hidden></div>` as a **direct grid child of `.game`** (sibling of `.side`, `.boardwrap`, `.tvbar`) — never inside `.side`.
- **Lifecycle:** Managed by `web/arcade/stages.js` (`createStage(gameId) -> { mount, update, unmount }`), keyed on `match.id + ':' + game.id`. Tear down on leaving the `'game'` screen or when `match.id` changes (including `"Play again"`).
- **Layouts (all tested in M2 across all 5 themes, rule L3):**
  - **Camera mode (`usingCamera` & `!arcadeShowBoard`):** `.arcade-stage` takes the hero area; `#board` hidden behind `"Show board"` in `.tools` (and auto-shown on Undo). Displays the 4s inter-player drop cooldown (`turnWaitLeft`) prominently.
  - **Desktop / Tablet tap mode:** `.arcade-stage` and `#board` side by side above/beside a compact `.side` controls bar.
  - **Phone portrait:** Default to `.arcade-stage` with cameras or `#board` (+ compact threat strip) when tapping, with a 1-tap `"Board / Street"` toggle.
  - **TV view:** In M1, `canTv` (`game.js:834`) returns `false` for `game.kind === 'arcade'` (1 line, prevents X01 table layout for 1–2P). In M3, widen `canTv` to allow 1–4P arcade using a single compact shared-safehouse `.tvbar` strip.
  - **Themes (rule L3):** Inherit `--bg`, `--ink`, `--accent`, and theme typography variables; never force VT323/Bungee over *Chalk & Oche*. Honour `prefers-reduced-motion: reduce`.

### F. Shared `AudioContext` SFX (M2/M3) & Multi-Target `board.js` Highlights (M2)

- **Audio:** In M1, leave `ownSfx` unset so core dart/miss clicks work. In M2/M3, add a context accessor method on the `sfx` object in `web/sfx.js` (exposing its private, gesture-unlocked `AudioContext` for iOS camera compatibility), wire `web/arcade/sfx.js` to it (respecting `sfxOn()`), and enable `ownSfx: true` + `quietDarts: true` on `zombies`.
- **Board highlights (`web/board.js`):** Add a **dedicated `<g class="highlights">` SVG group** separate from `aimAt` (since `showTarget()` clears `aimAt` at `board.js:395`), exposing `showHighlights(list)` for `[{ seg, tone: 'enemy'|'urgent'|'boss'|'item'|'bull' }]` driven by `game.highlights(s)`.

---

## 5. Lean Vertical-Slice Milestones & File-by-File Plan

Optimised to get Sam a **genuinely playable, CI-green copy on `server-sam` in M1** with minimum throwaway work.

### Milestone 1 — Playable Green-CI Prototype on `server-sam` (Fastest Path)
*What Sam gets:* A working solo & 1–4 player co-op **text-panel prototype** selectable under **Practice** on `server-sam` with `?arcade=1` (run against a separate throwaway data folder with sharing switched off so `share.py` does not upload test runs; camera Dart 3 preview advances early until M2; default dart sounds; no TV mode yet).

- **Create:**
  - `web/games/zombies.js` — pure engine (`initOpts`, `init`, `turnStart`, `dart`, `summary`, `hint`, `result`, `panel`, `coop: true`, `seeded: true`, `rules: 1`, decoupled PRNG, provisional v1 table).
  - `tests/zombies.test.mjs` — deterministic replay, Undo across wave advance & game over, safe items, co-op round phasing, Boss sequence, Looter empty-backpack breach, Bull specials, `result(s)` null/non-null contract.
  - `sim/zombies-sim.mjs` — reproducible Monte Carlo harness (solo + 2P/4P co-op using `board.js` + `bot.js`).
- **Edit:**
  - `web/engine.js` — `initOpts` hook in `newMatch()`.
  - `web/games/index.js` — register `zombies` in `GAMES`, export `LISTED_GAMES`.
  - `web/screens/home.js` — `arcadeEnabled()` (with `server-sam`), show flagged card in Practice tab, fallback if flag off.
  - `web/screens/landing.js`, `web/achievements.js`, `web/screens/stats.js` — switch visible lists/counts to `LISTED_GAMES`, add co-op `isFinished()` handling (`stats.js:533`, `screens/stats.js:352,403,450`; leave `achievements.js:56` until M4).
  - `web/screens/game.js` — `canTv` returns `false` for arcade; guard `winner < 0` at `:502,912,1133`.
  - `web/sync.js` — `matchBody` sends `winner: null, finished: true`; `matchSheet` keeps its `finished` timestamp with `winner: null`; fix `:343` and `:523`.
  - `server/data_api.py` (`MatchIn.finished`) & `server/db.py` (`save_match`, `export_match`, `COALESCE(SUM(...), 0)` at `:1304,1332,1387`).
  - `web/sw.js` — add `web/games/zombies.js` to `FILES`.
  - `tests/games.test.mjs`, `tests/i18n.test.mjs`, `tests/achievements.test.mjs` — align hidden-game assertions with `LISTED_GAMES`, add one server co-op persistence test and one sync test.

### Milestone 2 — DOM/SVG Stage, Camera Polish, Board Highlights & Arcade Tab
*What Sam gets:* Full playable arcade look on desktop, tablet, phone, and camera rig with takeout-timed wave advances and glowing board targets.

- **Create:** `web/arcade/stages.js`, `web/arcade/zombies-stage.js`.
- **Edit:**
  - `web/screens/game.js` & `web/style.css` — `.arcade-stage` sibling of `.side`, mount/teardown keyed on `match.id`, `Object.assign` `pullPreview` merge, `throws.length > prev` event trigger, 4s turn-wait countdown, auto-board on Undo, responsive layouts (camera / desktop / tablet / phone portrait).
  - `web/games/zombies.js` — deep-copied `preAdvance`, `pullPreview()`, `highlights()`, `call()` (`lastEvents` only), `Daily` run option.
  - `web/board.js` — separate `<g class="highlights">` group + `showHighlights()`.
  - `web/screens/home.js` — dedicated **Arcade** tab + `maxPlayers: 4` picker guard.
  - `web/sw.js` — add `web/arcade/stages.js`, `web/arcade/zombies-stage.js`.

### Milestone 3 — Original SVG Art, Web Audio SFX, TV Strip & Locales
*What Sam gets:* Ship-ready visuals, retro synth audio that works on iOS cameras, 1–4P TV co-op bar, all 5 themes verified, and full documentation/translations.

- **Create:** `web/arcade/art/*.svg` (5 enemies, safehouse gate, 4 item icons), `web/arcade/sfx.js`.
- **Edit:**
  - `web/sfx.js` — expose private `AudioContext` via method on `sfx`.
  - `web/games/zombies.js` — enable `ownSfx: true`, `quietDarts: true`, add `t()` strings.
  - `web/screens/game.js` — widen `canTv` for arcade + compact shared-safehouse `.tvbar` strip; wire `quietDarts` + `ownSfx`.
  - `web/rules.html`, `web/locales/{de,it,nl,ja}.js` — Zombie Siege rules section & complete translations.
  - `web/style.css` — 5-theme QA (including *Chalk & Oche*) and `prefers-reduced-motion` pass.
  - `web/sw.js` — cache art + SFX files.

### Milestone 4 — Real-Camera Playtest, Balance Lock & Two-Step Rollout
1. **Real-board playtest (solo + 2–4P co-op on cameras):** Verify takeout timing, misread Undo flow, phone/TV legibility from the oche (respect rule L2: ask before publishing any camera photos; keep tester details out of git).
2. **Tune & lock balance:** Adjust `zombies.js` using playtest feedback + `sim/zombies-sim.mjs` (fixing the Lvl 6–10 compression and 4P Midnight pacing); lock `rules: 1` for real saved runs.
3. **Release N (Hidden Rollout):** Ship the complete, tested `zombies` module in a release with `ARCADE_ON_MENU = false` (no `release.json` line per rule L1) so installed clients can replay synced `zombies` matches.
4. **Release N+1 (Public Launch):** Flip `ARCADE_ON_MENU = true`, include `zombies` in `LISTED_GAMES`, bump `web/sw.js` `CACHE`, and add the single `release.json` launch note (rule L1).

---

## 6. Collaborator Handoff Brief

*(Copy-pasteable brief Sam can send directly.)*

> ### Darts S.A.M — Arcade Mode (Zombie Siege) Collaborator Brief
>
> We are building **Zombie Siege**, the first game in Darts S.A.M's new Arcade Mode, behind a local/dev feature flag before public launch. The game is deterministic, 100% hands-free at the board (darts shoot zombies, trigger safe backpack items, and fire bull specials), supports solo and 2–4 player co-op, and runs completely offline.
>
> **How we are splitting the work (clean file boundaries, minimal merge conflicts):**
> - **Core (Sam / repo maintainers):** Feature flag, pure game engine (`web/games/zombies.js`), engine/co-op persistence & sync hooks (`engine.js`, `sync.js`, `server/db.py`, `data_api.py`), match screen stage hook (`web/screens/game.js`), and multi-target board highlights (`web/board.js`).
> - **Collaborator:**
>   1. **Art (`web/arcade/art/*.svg`):** Original flat comic-retro SVG sprites for the 5 enemies (Walker, Looter, Tank, Runner, Abomination Boss), safehouse gate/barricade, and 4 item icons (Medkit, AP Rounds, Freeze, Barricade). Must scale crisply from phones to 4K TVs and work cleanly across all 5 app themes (using theme CSS tokens where appropriate, without overriding theme fonts like *Chalk & Oche*).
>   2. **Battlefield visuals (`web/arcade/zombies-stage.js`):** DOM/SVG stage rendering, hit/kill/breach feedback, day/night atmosphere bands, and `prefers-reduced-motion` support (no `<canvas>` loop needed).
>   3. **SFX (`web/arcade/sfx.js`):** Pure Web Audio synth cues (shots, crits, kills, grenade, freeze chime, item pickup, breach alarm) sharing the app's existing `AudioContext` — zero external audio libraries or CDNs.
>   4. **Balance tuning:** Iterating on wave pacing and difficulty tables alongside `sim/zombies-sim.mjs` and real-board playtesting.
>
> **Licensing & asset rules (important — please read before committing):**
> - Darts S.A.M is licensed under **AGPL v3**, and `CONTRIBUTING.md` includes a **relicensing grant** to Sam. Please submit your own pull requests directly so your agreement to `CONTRIBUTING.md` is recorded before any code, art, or audio is merged.
> - **Assets must be 100% your own original work or verified CC0** (if CC0 third-party, list source & licence in `NOTICE`). Do not copy sprites, audio, or code from external sites (including `jackdart.neocities.org`) without explicit permission compatible with `CONTRIBUTING.md`.
> - **Offline-first & free:** Zero remote CDNs (no Google Fonts, no Tone.js CDN, no external image URLs). Everything is served locally and listed in `web/sw.js`. No shop or sponsor links anywhere in the app or credits.
>
> **Local dev & testing workflow:**
> 1. Run the app locally (or open on `server-sam`) and enable the flag via `?arcade=1` in the URL (or `localStorage.setItem('dartssam.arcade', '1')`).
> 2. Run the full test suite before opening a PR:
>    - `.venv/bin/python -m tests` (Python + server + sync tests)
>    - `node --test tests/*.mjs` (JS rules, service-worker cache manifest `sw.js`, i18n, and achievements tests)
> 3. Run `node sim/zombies-sim.mjs` whenever tweaking balance numbers so we can compare solo and co-op wave lengths objectively before playtesting at the oche.

---

## Claude Final Review & Sign-Off

# Claude Final Review & Sign-Off

**Verdict: Approved with minor caveats.** The design and the lean M1 can go ahead. Fix caveats 1 and 2 in the text before anyone builds from it.

I read code only: I ran no tests or simulation and edited nothing. The proposal's "91/91 pass" and its balance figures are unchecked.

## Verified

| Area | Result |
|---|---|
| **Server and co-op** | The gaps are real: `MatchIn` has no `finished`, `save_match` sets it only when there is a winner, `export_match` omits it, and `-1` is rejected. The proposed fix covers these, including the three `SUM` sites. |
| **Sharing** | The hosted site's install route also takes `MatchIn`, so the new field covers it once the site is updated. |
| **Undo and takeout** | Replay re-runs `turnStart`, and in solo play `round` rises each visit. The deep copy, merged preview and fatal dart 3 limit are handled in the spec. |
| **`LISTED_GAMES`** | The achievements, landing page, stats picker and test changes are covered. The home menu rightly stays on `GAMES`, but M1 must add the card explicitly, as Practice lists only `kind === 'training'`. |
| **Flag** | `server-sam` is the name `HOW_WE_WORK.md` says to use, so the hostname check fits. |
| **Balance edge cases** | The spec handles an empty-backpack Looter, no-op items and a Boss drop with full slots. At most 12 of the 20 segments are occupied. |

The `game.js` line references come from my Round 3 reading; I did not recheck them.

## Caveats and watch-outs

1. **Do not set `finished: true` in `matchSheet`.** Section 4B says to, but `finished` there is already a timestamp (`sync.js:120`), used for dates in stats and achievements.
   - `matchSheet`: keep the timestamp and change only `winner` to `null`.
   - `matchBody`: add the boolean and send `winner: null`.
   - `isFinished` should test `sheet.finished != null`.
2. **Achievements contradict each other.** Decision row 27 excludes hidden arcade games, but applying `isFinished` at `achievements.js:56` would count them under "Finished games". Leave that line alone until M4. Dart, bull and day counts would still include arcade throws unless filtered separately.
3. **"Throwaway data" needs to be enforced in M1.** If sharing is on for the test copy, `share.py` sends every saved match to the hosted site. Use a separate data folder with sharing off.
4. **Balance is still provisional.** Co-op has not been simulated, and run lengths miss the 8–12 minute target at both ends. Commit the simulation script before tuning.

## Suggested first step in the morning

Open section 1 of `.run/arcade-review/round-4-agy.md` (the decision table, lines 9–31) and reply **"go, with caveats 1 and 2"**, or name the one row you want changed. M1 can then be locked in as a batch.

Don't send the collaborator `docs/superpowers/specs/2026-12-04-arcade-zombie-siege-design.md` as it stands. It is out of date: it still says `s.winner = 0` and no database changes. The converged version sits only in `.run/`, which git ignores, so it should replace that spec once you approve.

---

_Full 5-round Claude ↔ AGY transcript saved in `.run/arcade-review/transcript.md`._
