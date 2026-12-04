# Arcade Mode & Zombie Siege — Design & Architecture (Initial Draft — Superseded)

> **Superseded:** Do not share this initial draft. Use the converged, Claude-reviewed proposal in [`2026-12-04-arcade-zombie-siege-proposal.md`](2026-12-04-arcade-zombie-siege-proposal.md), which fixes co-op persistence, `LISTED_GAMES` isolation, stage placement outside `.side`, and `server-sam` flag access.

Date: 2026-12-04 · Status: Superseded by `2026-12-04-arcade-zombie-siege-proposal.md`

## Why

Darts S.A.M currently ships 16 classic match and practice games (`X01`, `Cricket`, `Killer`, `Gotcha`, and 12 training drills). Adding a **wave-defense arcade game**—inspired by the *Zombie Siege* / *Zombie Escape* prototypes at `jackdart.neocities.org`—brings something genuinely different:

- Makes solo throwing feel like a roguelike arcade run rather than a drill.
- Turns a multi-player living-room or pub session into a **co-op TV game** where everyone defends the same safehouse together.
- Gives camera-scoring users a high-energy, visual mode that works completely hands-free at the oche.

To keep the main app clean while we build, iterate, and playtest, Arcade Mode will live behind a **feature flag** following the same pattern as Career Mode (`careerEnabled()` in `web/screens/home.js`).

---

## Goals

- **One polished flagship game first: Zombie Siege (`zombies`).** Prove the architecture, feel, and balance on one game before adding a second (such as *Station Siege*).
- **Hidden behind `arcadeEnabled()`** until ready to promote (`ARCADE_ON_MENU = false`). Zero visible footprint for regular players while off.
- **100% camera-first and hands-free.** Every action (shooting zombies, activating backpack items, bullseye specials) is triggered by throwing darts—no clicking items or keyboard shortcuts required. Still fully playable by tapping the board when no cameras are connected.
- **Deterministic & Undo-safe.** Rules live in a pure, `seeded: true` game module replayed by `web/engine.js`, so Undo (essential when a camera misreads a dart), save/resume, offline sync, and sharing seeds all work out of the box.
- **Solo and 2–4 player Co-op.** Works seamlessly for one player or a team rotating 3-dart visits to defend one shared safehouse.
- **Offline-first, zero external dependencies.** No remote CDNs (no Tone.js CDN, no Google Fonts CDN, no remote image URLs). All art, fonts, and Web Audio SFX are local and cached by `web/sw.js`.
- **Clean contributor boundary.** Rules, stage visuals, art, and SFX are decoupled so two people can iterate in parallel without merge conflicts.

## Non-goals (for v1)

- Building *Station Siege* or a multi-theme reskin engine up front (the stage hook will be game-agnostic so adding *Station Siege* later is easy, but v1 ships Zombie Siege only).
- AI bot teammates or opponents in Zombie Siege.
- Typing a visit as a single total (`game.visit` / number pad) — every dart targets a specific bed.
- Online leaderboards or backend database schema changes (existing match storage handles arcade games unchanged).

---

## Feature Flag & Menu Integration

### Flag (`web/screens/home.js`)

Mirror `careerEnabled()` directly:

```js
const ARCADE_ON_MENU = false;
export const arcadeEnabled = () => ARCADE_ON_MENU
  || (isLocalDev() && (
    new URLSearchParams(location.search).get('arcade') === '1'
    || (typeof localStorage !== 'undefined' && localStorage.getItem('dartssam.arcade') === '1')
  ));
```

> **Decision to confirm:** Should `?arcade=1` / `dartssam.arcade` stay restricted to `isLocalDev()` (identical to Career), or also work on `dartssam.co.uk` so collaborators and invited testers can try hosted builds via a private link without running Python locally?

### Menu & Public-Page Isolation

- Give arcade games `kind: 'arcade'`.
- **`web/screens/home.js`**:
  - Show a fourth **Arcade** tab alongside `Matches`, `Practice`, and `Modes` only when `arcadeEnabled()` is true.
  - Extend `tabOfGame(game)` to map `game.kind === 'arcade'` → `'arcade'`.
  - If `arcadeEnabled()` is false and `setup.gameId` points to an arcade game (e.g. saved in `localStorage` from a dev session), fall back cleanly to `'x01'`.
  - Reuse the existing `Options`, `Players`, `How to play`, and `Start` steps unchanged.
- **`web/screens/landing.js`**:
  - Tighten `practiceList` from `g.kind !== 'match'` to `g.kind === 'training'` so flagged arcade games never appear on the public welcome page.
- **`web/games/index.js`**:
  - Keep `zombies` registered in `GAMES` even while flagged off. That guarantees any saved arcade match in a player's history still replays cleanly in `web/stats.js` and `web/achievements.js` (`compute()`) without errors.
- **`tests/games.test.mjs`**:
  - Update the `kind` assertion to accept `'match' | 'training' | 'arcade'`.

---

## Game Design: Zombie Siege

### Core Loop

1. **Setup**: Choose Difficulty and Seed mode (Random or Daily), pick 1–4 players, and press Start.
2. **Each Visit (1 Wave / Phase)**:
   - The current player throws 3 darts (or ends turn early; unthrown darts count as misses).
   - Each dart immediately resolves against active zombies, backpack items, or bullseye specials.
   - When the 3rd dart lands (or the visit ends):
     1. Surviving zombies advance toward the safehouse (unless Frozen).
     2. Zombies that cross the safehouse line (`y >= 100`) hit the Barricade first, then damage Safehouse HP, and are removed.
     3. Looters that reach halfway (`y >= 50`) steal the oldest backpack item and flee.
     4. If Safehouse HP `<= 0`, the run ends.
     5. Otherwise, the wave increments, the day/night phase advances, and new zombies spawn.
3. **Day / Night Cycle**: 4 waves = 1 Day (`Morning` → `Midday` → `Evening` → `Midnight`).
   - Visual atmosphere shifts per phase (ambient tint + rain particles at Evening/Midnight).
   - Midnight waves carry a slightly higher spawn weight and boss chance.
4. **Co-op (2–4 Players)**:
   - Shared Safehouse HP, shared Barricade, shared Backpack, shared Wave, shared Team Score.
   - Players alternate 3-dart visits. Individual kills and damage are tracked per player so the end-of-run summary highlights everyone's contribution.

### Board Mapping (Zero-Click Controls)

The 20 dartboard segments (`1–20`) are shared dynamically between active zombies and backpack items with **no number collisions**:

| Hit | Effect |
| --- | --- |
| **Zombie's number** (Single / Double / Treble) | Deals `1 / 2 / 3` base damage. Multiplied by **AP Rounds** (`×3` base, consuming 1 AP dart) and **Freeze** (`×2` while frozen). |
| **Boss's active sequence number** | Advances the Abomination's hit sequence by 1 (Singles, Doubles, and Trebles all advance; Treble gives bonus score). Hitting another zombie's number still damages that zombie normally—no accidental sequence wipe. |
| **Backpack item's number** (Single / Double / Treble) | Activates and consumes that item, scaled by the dart's multiplier (`1× / 2× / 3×`). |
| **Outer Bull (25) — Snap Shot** | Deals `2` damage (× Freeze/AP) to the closest zombie (tie-break: highest HP, then lowest number). Emergency panic button. |
| **Inner Bull (50) — Grenade** | Deals `2` damage to **every** active zombie on screen (and advances an Abomination's sequence by 1). |
| **Unassigned number or Miss (0)** | Wasted shot (plays a dry miss/ricochet cue). |

### Enemy Roster

Max 8 active zombies on screen at once; each holds a unique number (or 2–3 numbers for a Boss).

| Type | Unlocks | Speed (per wave) | Base HP | Behaviour |
| --- | --- | --- | --- | --- |
| **Walker** | Wave 1 | 1 step (`+16%`) | `1` to `1 + floor(wave/6)` | Standard shambler; deals `1` HP on breach. |
| **Looter** | Wave 3 | 2 steps (`+32%`) | `1` | Fast thief; steals 1 backpack item at `50%` depth and flees. Guaranteed item drop if killed. |
| **Tank** | Wave 4 | 1 step (`+16%`) | `4 + floor(wave/6)` | Heavy armoured threat; deals `2` HP on breach. |
| **Runner** | Wave 5 | 2 steps (`+32%`) | `1` (or `2` late game) | Sprint threat; forces immediate prioritisation. |
| **Abomination** (Boss) | Wave 8 (and Midnight) | 0.5 step (`+10%`) | 2-number sequence (3 on Hard) | Must hit its numbers in order; deals `3` HP on breach; huge score + guaranteed item drop on kill. |

### Backpack Items

Max 4–6 slots; dropped on zombie kills (~45% chance on regular kills, 100% on Looters and Abominations) and assigned an unused segment `1–20`.

| Item | Effect (× dart multiplier `1 / 2 / 3`) | Notes |
| --- | --- | --- |
| **Medkit** | Restores `+1` Safehouse HP (capped at max HP, e.g. `8`) | Keeps long runs alive. |
| **AP Rounds** | Loads `+2` armour-piercing darts (`3×` base damage) | Consumed on zombie/bull hits only (misses don't waste AP). |
| **Freeze** | Freezes all zombies for `+1` wave turn; frozen zombies take `2×` damage | Stacks cleanly; visual ice overlay. |
| **Barricade** | Adds `+3` strength to the **Safehouse Gate** | **Improvement over prototype:** protects the whole gate rather than a random X coordinate that zombies could walk past. |

### Game Options (Standard Menu Step)

| Option | Choices / Range | Default | Purpose |
| --- | --- | --- | --- |
| **Difficulty** | `Casual`, `Normal`, `Hardcore` | `Normal` | Tunes starting HP (`7 / 5 / 3`), spawn rate, and boss sequence length (`2 / 2 / 3`). |
| **Run** | `Random`, `Daily` | `Random` | `Random` uses `engine.js`'s per-match seed; `Daily` derives a deterministic seed from today's local date (`YYYYMMDD`) so friends can compete on the exact same waves. |

### Scoring & End of Run

- Kills award `maxHp × 10` (Bosses `150`), plus small damage points (`+2` per hit) and wave-clear bonus (`+25` per wave survived).
- When `hp <= 0`, `s.winner = 0` ends the match cleanly in `engine.js`.
- `game.result(s)` reports the team/solo outcome, e.g.:
  `"Survived to Day 4 (Wave 15) · Score 1,420"` (plus top contributor in co-op).

---

## Architecture

### System Boundary: Pure Rules vs Browser Stage

Darts S.A.M's test suite (`node --test tests/*.mjs`) imports `GAMES` in Node.js with **no DOM, Canvas, or Web Audio**. Therefore the game is strictly split into two layers:

```
web/games/zombies.js              (Pure JS, zero DOM — imported by engine.js & Node tests)
   │  computes ground-truth state `s` + `s.lastEvents[]` by replaying `match.log`
   ▼
web/screens/game.js               (Existing match screen — adds one small optional stage hook)
   │  lazily mounts/updates/unmounts stage for `game.kind === 'arcade'`
   ▼
web/arcade/
  ├── stages.js                   (Registry: gameId -> stage factory)
  ├── zombies-stage.js            (Canvas/DOM battlefield, animations, particles, HUD)
  ├── sfx.js                      (Pure Web Audio arcade synth, respects sfxOn())
  └── art/                        (Local SVG sprites / pixel sheets, CC0 or original)
```

### 1. Deterministic Engine & Undo-Safe Events (`web/games/zombies.js`)

Because `web/engine.js` recomputes state from scratch on every dart and every Undo:

- **PRNG**: Use deterministic PRNG streams seeded from `opts.seed` (or `YYYYMMDD` in Daily mode) using `rng()` from `web/board.js`. **Important:** because `compute(match)` replays from the beginning on every render, the PRNG state must be stored inside `s` (or stepped deterministically from `s.prngStep` / `s.wave` / `s.nextId`)—never in a module-level global variable.
- **Turn Transition Timing**:
  - In `web/engine.js`, after the 3rd dart of a visit, `throwDart()` calls `advance(game, s)`, which invokes `game.turnStart(s)`.
  - Putting the **wave advance + breach check + new wave spawn** inside `turnStart(s)` (skipped on the initial call at wave 1 before any dart is thrown) means:
    - Dart 1 & Dart 2 only shoot/activate items.
    - Dart 3 (or clicking `End turn`) resolves the shot, then immediately advances zombies, applies breach damage, checks game over (`s.winner = 0`), and spawns the next wave.
    - **Undo on Dart 3** drops the last log entry, replays to after Dart 2, and restores the exact pre-advance wave state with zero desync.
- **One-Shot Animation & Audio Feed (`s.lastEvents`)**:
  - At the start of every `dart()` call, `s.lastEvents = []`.
  - Every interesting occurrence appends a plain data event:
    - `{ type: 'hit', id, seg, mult, dmg, crit }`
    - `{ type: 'kill', id, zombieType, x, y, points }`
    - `{ type: 'miss', seg }`
    - `{ type: 'bull-snap', id, dmg }` / `{ type: 'bull-grenade', targets, dmg }`
    - `{ type: 'item-drop', item }` / `{ type: 'item-use', item, mult, val }`
    - `{ type: 'wave-advance', wave, day, dayTime, frozen }`
    - `{ type: 'breach', id, dmg, blocked }` / `{ type: 'steal', item }`
    - `{ type: 'game-over', score, wave }`
  - In `game.js`, the stage renderer receives `{ grew, shrank }`:
    - **`grew` (new dart landed):** animate projectiles, damage popups, particles, screen shake, and trigger arcade SFX from `s.lastEvents`.
    - **`shrank` (Undo) or initial mount:** snap visuals directly to the replayed snapshot `s`—no stale animations or phantom enemies.

### 2. Minimal Host Hooks in `web/screens/game.js` & `web/board.js`

To keep core changes tiny and non-invasive:

1. **Stage container in `web/screens/game.js`**:
   - Add `<div class="arcade-stage" hidden></div>` inside `.game`.
   - When `game.kind === 'arcade'`:
     - **With cameras connected or in TV view**: `.arcade-stage` takes the primary hero area (where `#board` normally sits), with a `"Show board"` / `"Show game"` toggle button in `.tools` so a player can still tap a manual correction at any time.
     - **Without cameras (tap-to-score on tablet/desktop)**: split view — `.arcade-stage` sits in `.side` above the compact visit slots & Undo/Miss/End turn bar, while the tappable `#board` stays visible beside it.
     - **On phone portrait**: compact stage above the tappable board (or toggleable).
   - Lifecycle:
     - Mount the stage once when entering a matching arcade match (`stage.mount(el)`).
     - Call `stage.update(view, { grew, shrank, reducedMotion: still(), sfxOn: sfxOn() })` on each `renderGame()`.
     - Call `stage.unmount()` when leaving the game screen or switching matches (cleans up `requestAnimationFrame` loops and resize observers).
2. **Multi-target highlights in `web/board.js`** (optional, high-impact enhancement):
   - Today `board.js` highlights one `target` bed via `showTarget()`.
   - Adding an optional `game.highlights?.(state)` returning `[{ seg, tone: 'enemy' | 'urgent' | 'boss' | 'item' | 'bull' }]` lets the tappable SVG dartboard glow red on zombie numbers, bright pulsing red on imminent breaches, purple on the boss's next number, and green on backpack items.
3. **Audio integration**:
   - `web/arcade/sfx.js` creates its own lazy `AudioContext` (or shares `sfx`'s mute state `sfxOn()`), synthesizing crisp retro/arcade hits, explosions, freeze chimes, item pickups, and alarms using Web Audio oscillators + filtered noise bursts.
   - Respects `sfxOn()` and the top-bar mute button automatically; no external audio libraries.
4. **Caller (`voice.js`)**:
   - Provide `game.call(s)` for dramatic optional voice callouts (e.g. `"Boss incoming!"`, `"Grenade!"`, `"Wave cleared"`) when Voice Caller is enabled, while keeping `showTotal: false` so standard visit-total score flashes don't obscure the battlefield.

### 3. Assets, Offline Caching & Licence

- **Fonts**: Reuse the locally bundled fonts already in `web/fonts/` (`vt323-400.woff2` for retro pixel-style HUD, `bungee-400.woff2` or `russo-one-400.woff2` for arcade banners). No Google Fonts requests.
- **Artwork**: Store original SVG or compact sprite-sheet PNG/WebP files in `web/arcade/art/`. Must be original work or CC0/compatible and listed in `NOTICE` if third-party, compliant with AGPL v3 + the contribution terms in `CONTRIBUTING.md`.
- **Service Worker (`web/sw.js`)**: Add the new `web/games/zombies.js`, `web/arcade/*` files to `FILES` and bump `CACHE` when promoting out of the flag (before promotion, `sw.js`'s fetch handler still caches them on first load).
- **Accessibility**: Honour `prefers-reduced-motion: reduce` (skip screen shake, rain loop, and projectile travel animations; keep instant state transitions).

### 4. Stats & Persistence Impact

- **Server (`server/db.py`, `server/data_api.py`, `server/host.py`)**: Zero changes needed. Matches save and sync identically to all other games.
- **Stats (`web/stats.js`)**:
  - `x01Stats` ignores non-X01 games, so averages and checkouts remain untouched.
  - Personal bests (highest score / highest wave per difficulty, plus Daily best) can be derived from saved `zombies` matches client-side—no separate `localStorage` high-score store required (and they automatically sync across devices for signed-in users!).

---

## Collaboration Split & Milestones

To make working together smooth and avoid stepping on each other's files:

| Milestone | Scope | Primary Files | Owner Suggestion |
| --- | --- | --- | --- |
| **M1 — Flag & Pure Rules** | `arcadeEnabled()` flag, `Arcade` menu tab, `zombies.js` deterministic engine (waves, 5 enemies, 4 items, bull specials, co-op, Daily seed), unit tests, basic text `panel()` fallback. | `web/screens/home.js`, `web/screens/landing.js`, `web/games/zombies.js`, `web/games/index.js`, `tests/zombies.test.mjs`, `tests/games.test.mjs` | Core + Collaborator (agree balance numbers) |
| **M2 — Stage Hook & Battlefield** | Stage mount/update/unmount hook in `game.js`, camera/TV hero layout vs tap split layout, `zombies-stage.js` canvas + particle/projectile animations, multi-target board highlights in `board.js`. | `web/screens/game.js`, `web/board.js`, `web/style.css`, `web/arcade/stages.js`, `web/arcade/zombies-stage.js` | Core (hooks) + Collaborator (stage visuals) |
| **M3 — Art, SFX & Polish** | Original local SVG/pixel art for all 5 zombies + lane backdrop, `web/arcade/sfx.js` Web Audio synth, responsive phone/tablet/TV pass, `prefers-reduced-motion`, rules entry in `web/rules.html`. | `web/arcade/art/*`, `web/arcade/sfx.js`, `web/rules.html`, `web/sw.js` | Collaborator (art/SFX/feel) + Core (polish) |
| **M4 — Real-Board Playtest & Launch** | Test solo & co-op on real cameras (including Undo on misreads and takeout timing), tune wave pacing, flip `ARCADE_ON_MENU = true`, add `release.json` note. | `web/screens/home.js`, `release.json` | Together |

---

## Open Questions Before Starting M1

1. **Flag scope**: Should `?arcade=1` / `localStorage` only work on `isLocalDev()` (like Career), or also on `dartssam.co.uk` so you can share a live preview link with your collaborator?
2. **Co-op in M1 or M2**: Supporting 1–4 player shared co-op from day one in `zombies.js` is trivial (literally tracking `kills[]` per player while sharing safehouse state)—keep it in M1?
3. **Art direction**: Crisp local vector/SVG comic-retro art (scales cleanly to 4K TVs, tiny file size) or chunky pixel-art sprites?
4. **Throws in general stats**: Should darts thrown in Arcade games count toward a player's overall dart count / heat map on the Stats screen, or be excluded from general accuracy stats?
