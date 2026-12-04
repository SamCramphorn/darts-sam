# Zombie Siege — Real-Time Expansion & Graphics Generation Plan

**Date:** 2026-12-04 · **Status:** Converged (AGY ↔ Claude, 2 rounds) · **Verification:** Doc-only plan; M1 prototype exists in working tree (unit-tested only).

---

## 1. Fix These First (Prerequisites Before Expanding Art or Mechanics)

Before adding more mechanics or sprites, four physical oche & rendering gaps in the M1 prototype must be fixed:

1. **Oche legibility (~60px number plates):** M1 puts zombie numbers at `17px` inside a `156px` street in `.side` (~3–4 mm on a 24" 1080p display — too small at 2.4 m). Move the street to a dedicated `.arcade-stage` outside `.side` with solid high-contrast number plates (`44–52px` in desktop tap split, `64–84px` in camera/TV hero mode, `32–40px` in phone portrait urgency strip).
2. **Persistent DOM stage (one node per zombie ID):** M1 rebuilds `.side.innerHTML` on every dart and significant tick, which resets CSS walk animations and causes killed zombies to vanish without playing death effects. Build a persistent `.arcade-stage` keyed by zombie ID before wiring sprites.
3. **Safe dart-pulling in solo tap mode:** Right now `pullWaiting()` requires cameras and `turnWaiting()` requires 2+ players, so solo tap play keeps ticking while you walk to pull darts. Pause the clock automatically after Dart 3, then resume via **Go** + `3-2-1`.
4. **Safe walk-back in camera mode (including partial visits):** `onTakeout()` currently resumes immediately while you are still at the board. Add a configurable `3-2-1` walk-back countdown after takeout (default `3s`; `0s` for fast tap-testing), and pause cleanly on partial 2-dart visits when moving on early.

### Responsive Layouts
- **Desktop / landscape tablet (tap mode):** `.arcade-stage` on the left (compact 1-row HUD + tall ~550px street, `44–52px` plates) alongside full-size tappable `#board` on the right, plus new M2 `showHighlights()` board glow on zombie/boss/item/barrel segments.
- **Camera / TV mode (`usingCamera`):** `.arcade-stage` takes hero width (`64–84px` plates); `#board` tucks behind `"Show board"` (auto-opening on Undo).
- **Phone portrait (tap mode):** Tappable `#board` stays large (bottom ~55%) with a compact urgency lane strip on top (~35%, `32–40px` badges) and a 1-tap toggle to full Street view.

---

## 2. Expanding Real-Time Zombie Siege (Locked Priority Order)

1. **Real-time sim first (`sim/zombies-sim.mjs`):** Extend the Monte Carlo harness to model real-time pace with configurable seconds-per-dart plus pull-darts/walk-back time *before* adding Streak and Headshot, so balance changes are measured objectively.
2. **Streak (speed vs accuracy tension):**
   - Consecutive hits build a score multiplier (`1× → 1.5× → 2× → 3×`), and every **5th** consecutive hit loads `+1 AP`.
   - **Exact rules:** Damaging a zombie or activating an item increments streak; hitting a capped (safe no-op) item is **neutral**; a miss resets streak; in co-op, **each player keeps their own streak**.
3. **Headshot (`Treble = 2× crit` = `6` base dmg):**
   - One-shots Walkers cleanly through Wave 15 on Normal (Wave 13 on Hardcore) and all Runners/Looters with a distinct splat/cue, creating a fast-vs-safe gamble against Streak without trivialising late-game HP scaling (e.g. Wave 25 Walkers at 14 HP) or Tanks.
4. **Explosive Barrel:**
   - Spawns periodically on 1 unused segment; shooting it blasts zombies in neighbouring lanes — a genuine tactical choice under clock pressure.
5. **Extraction Mode (win condition alongside Endless):**
   - Survive through **Day 3** or **Day 5** (menu option; **Endless** kept as an option), then a rescue chopper arrives.
   - **Bull rule:** While the chopper is waiting, **either Bull (25 or 50) boards it** (dealing no weapon damage) and wins the run.
6. **End-of-Run Speed Ledger:**
   - Displays **Darts/min (live clock)**, **Hit %**, **Best Streak**, **Headshots**, and **Wave/Score** — letting players track their own throwing speed improving across sessions. *(Note: Undo rewinds clock time along with the dart for fair camera corrections; keep in mind when comparing personal bests.)*
7. **Audio Urgency Pulse (M3):**
   - Subtle rising tempo pulse when any zombie crosses `75%` depth so players feel urgency without pulling eyes off the dartboard.
8. **Screamer (Phase 2 enemy):**
   - Speeds up nearby zombies until killed, forcing immediate target priority switches.

### Explicitly Cut (Keep the Screen Razor-Sharp)
- No blackout or flashlight cone obscuring numbers (Midnight darkens scenery only, never target plates).
- No extra item bloat (flares, airstrikes) or separate Adrenaline meter.
- No Crawlers or charging bosses yet.
- No heavy screen shake, floating damage spam, or relying on a text feed as a primary channel.

---

## 3. Graphics Generation Pipelines (Anti-"AI Slop", Rule L3)

Darts S.A.M ships **5 distinct themes** (`Classic`, `Stage Night`, `Chalk & Oche`, `Soft-tip Arcade`, `League Scoresheet`), caches everything offline in `web/sw.js`, and follows **rule L3** (genuine, readable, zero generic glossy AI look).

| Pipeline | How It's Made | Strengths | Trade-offs / Risks |
| --- | --- | --- | --- |
| **1. Modular SVG Puppets (Recommended)** | 5–6 part SVG rigs (`#head`, `#torso`, `#arm-l`, `#arm-r`, `#leg-l`, `#leg-r` + type prop) in a locked `64×64` viewBox, drawn from scratch (by us or a collaborator in Inkscape/Figma) as bold silhouettes. Animated via CSS transforms (walk, recoil, splat, frost). | `<2 KB`/enemy; razor sharp on phones to 4K TVs; adapts natively to all 5 themes via CSS tokens (pre-drawn wobbly chalk strokes + Playpen Sans in *Chalk & Oche*, crisp woodcut ink in *League Scoresheet*, neon rim in *Soft-tip Arcade*); cleanest AGPL/relicensing provenance. | Needs careful silhouette craft so code-drawn paths don't look like clip art; if they do, commission/collaborate on a human-drawn silhouette set. |
| **2. AI Linocut / Stencil + Processing Script** | Prompt an image model for strict **2-tone flat linocut/stencil** sprites on solid chroma (never glossy 3D/painterly), then run a script (`tools/gen_sprites.py`) for background removal + either `potrace`/`vtracer` + SVGO (1–2-tone SVGs) or downscale + 4-colour theme-palette quantisation into a `<20 KB` WebP sheet. | Fast visual exploration without needing an illustrator; avoids glossy "AI slop" sheen if strictly 2-tone. | Traced SVGs are messy to limb-rig without hand cleanup; raster sheets clash across 5 themes unless palette-masked; weaker copyright/provenance under `CONTRIBUTING.md` relicensing grant. *(Not previewed in spike unless Sam approves generating a sample.)* |
| **3. Palette-Indexed 32×32 Pixel Art** | Compact 4-colour grid templates (authored in code/JSON or Aseprite), rendered with `image-rendering: pixelated`, dynamically recoloured per active theme. | Tiny (`~5 KB` total); trivial 2-frame walk & death animations; iconic arcade feel in *Soft-tip Arcade* and *Classic*. | Can clash aesthetically with *Chalk & Oche* and *League Scoresheet*; still requires real pixel-art craft. |

### Shared Art-Direction Rules (Regardless of Style)
- **Read by outline alone:** Walker upright/hunched, Runner leaning forward, Tank wide/armoured, Looter carrying a sack, Boss towering.
- **Number plate separated from art:** The target number sits on a clean solid plate, never overlaid on busy artwork. HP is crisp pips; danger is plate colour + gate line.
- **No live SVG turbulence filters on moving figures** (keeps frame rates smooth on low-end phones/tablets; *Chalk & Oche* uses pre-drawn wobbly paths instead).
- **Minimal, meaningful FX:** Hit flash, recoil, death splat, frost overlay — every mark communicates game state (rule L3).

---

## 4. Recommended Next Step: Uncommitted Oche Visual Spike

Build one uncommitted standalone preview page (**`web/arcade-spike.html`** on `server-sam:8001`) showing **three looks side-by-side** under real game conditions:
- **Look A:** Bold Ink Silhouette SVG Puppet (modular limb rig)
- **Look B:** Chalk / Woodcut Line SVG Puppet (wobbly hand-drawn stroke feel)
- **Look C:** 32×32 Theme-Palette Pixel Sprite
- *(Pipeline 2 — AI linocut + processing script — is **not previewed** in this spike unless you want us to generate a sample.)*

All three show Walker, Runner, and Tank moving at live game speed (6 enemies active) with walk, hit, and death states, final **~60px oche number plates**, a **5-theme switcher**, and a **phone portrait preview toggle** — so Sam can stand at his real oche, test legibility in 30 seconds, and pick the winning look before we build M2.

---

### Full Convergence Order
1. **Checkpoint M1:** Run full gate and commit current M1 + real-time work (if approved).
2. **Build uncommitted Visual Spike (`arcade-spike.html`)** -> Sam picks the winning look from the oche.
3. **Prerequisites:** Persistent `.arcade-stage`, 3 responsive layouts, safe Dart-3 tap pause, camera `3-2-1` walk-back countdown.
4. **Extend `sim/zombies-sim.mjs`** to real-time pace.
5. **Gameplay expansion:** Streak → Headshot (`2×` crit) → Barrel → Extraction (Day 3/5 + Endless) → Speed Ledger → Audio Pulse → Screamer.
6. **Art production** using the chosen look and workflow.
