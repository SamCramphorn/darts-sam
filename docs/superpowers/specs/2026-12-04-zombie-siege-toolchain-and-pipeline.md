# Zombie Siege — 3D & Audio Toolchain and Production Pipeline

*Converged from Claude Code + Antigravity review (2026-12-04) with web-verified licence checks. Doc-only guide — no runtime code changed.*

## 1. Biggest Visual Win (Order of Work)

Right now `web/arcade/models/` is empty and every zombie in `web/arcade/zombies-3d.js` is assembled from code primitives. Players stare at the zombies, not the skybox. Replacing procedural zombies with **real rigged, animated `.glb` meshes** is the single largest jump away from the "AI / programmer-art" look:

1. **One Walker `.glb`** with real skeletal `walk`, `hit`, and `death` clips — dropped into the game and judged on a real screen from the oche before committing to a pack.
2. **Remaining 4 enemy types** (`runner`, `tank`, `looter`, `boss`) matching the chosen style.
3. **Street & Safehouse environment** authored in Blender with baked ambient occlusion / lightmaps (so realistic shadows cost near-zero GPU at runtime).

> **Style check before committing:** Quaternius and Kenney CC0 packs are stylised low-poly. They look clean and cohesive, which fixes the "AI" look, though they lean stylised rather than gritty realistic horror. Test **one** Walker in-game first. If you want realistic gritty horror, expect either custom Blender sculpting/retexturing with Poly Haven / ambientCG PBR maps, or commissioned / bought assets with explicit written rights to redistribute in an open-source repository.

---

## 2. The 4-Tool Starter Stack

All four tools are **authoring-only** (run on your desktop or `server-sam`). Only their optimised `.glb` and `.mp3` outputs are committed to `web/arcade/`, preserving `darts-sam`'s "no packages, no build step" architecture.

| Need | Tool | Notes |
|---|---|---|
| Modelling, rigging, animation check, baked lighting, `.glb` export | **Blender** (free, open-source, desktop) | Export glTF Binary (`.glb`) with Y-up, applied scale, and embedded animations. |
| Mesh & texture compression (prune, resize, WebP, Meshopt) | **`gltf-transform` CLI** (`npm i -g @gltf-transform/cli`) | Vendoring the Meshopt decoder in `web/arcade/vendor/` unlocks `--compress meshopt`. Skip KTX2 and Draco until measurements justify extra decoders. |
| Audio trim, loudness normalisation, clean MP3/OGG encode | **`ffmpeg`** (desktop or `server-sam`) | Also fixes the current `web/arcade/audio/shot.mp3` (which is an AAC-LC `.m4a` container renamed `.mp3`). |
| Listening, trimming, finding exact seamless loop points | **Audacity** (free, open-source, desktop) | Inspect waveform zero-crossings before exporting BGM loops. |
| Runtime GPU profiling (draw calls, triangles, frame time) | `renderer.info`, Chrome DevTools Performance, **Spector.js** | Measure with cameras active on your weakest target device. |

### Realistic Size Expectations
- Expect **1–3 MB** for a full textured, animated 5-enemy `.glb` set using Meshopt + WebP textures (not 300 KB).
- Cap total `web/arcade/` size at **~10–15 MB** so the desktop PyInstaller bundle (`tools/build_exe.py`, currently ~16 MB total for `web/`) stays reasonable and offline-ready.

### Audio Mastering Commands
- **Music & ambience (EBU R128 loudness):**
  ```bash
  ffmpeg -i in.wav -af loudnorm=I=-18:TP=-1.5:LRA=11 -b:a 128k out.mp3
  ```
- **Short SFX (gunshots, hits, groans):** Normalise by **peak level** rather than `loudnorm` (which mis-measures sub-second clips), and trim leading silence cleanly.
- **Seamless music loops:** MP3 encoder delay adds a tiny gap at file boundaries. In Web Audio (`web/arcade/sfx.js`), either set `src.loopStart` / `src.loopEnd` past the encoder padding or encode loops to `.ogg` (Opus/Vorbis) with `.mp3` fallback.

---

## 3. Verified Asset Licences (AGPL-3.0 Public Repo + UK Jurisdiction)

`darts-sam` is a public AGPL-3.0 GitHub repository with a `CONTRIBUTING.md` grant. Third-party assets must allow **redistribution of the raw asset files in a public open-source repo**, and must be listed in `NOTICE` with source URL, author, licence, and download date.

| Source | Verdict | Why (Verified) |
|---|---|---|
| **Quaternius** (CC0 packs: *Zombie Apocalypse Kit*, *Ultimate Monsters*, *Universal Animation Library*) | **Safe (CC0)** | Public domain CC0; verify per pack if using any paid/Patreon tier. |
| **Kenney** (CC0 packs) | **Safe (CC0)** | Public domain CC0; commercial & open-source redistribution allowed. |
| **Poly Haven** (HDRIs, PBR textures, models) | **Safe (CC0)** | Public domain CC0. Great for gritty wet asphalt, brick, wood, and moody night HDRI lighting. |
| **ambientCG** (PBR textures) | **Safe (CC0)** | Public domain CC0. |
| **OpenGameArt / Freesound** | **Safe — CC0 filter only** | Check each individual file's licence before downloading; record URL + author + date in `NOTICE`. |
| **Sketchfab** | **Per-model caution** | Prefer CC0. CC BY requires attribution and app-store check. **Never** use NC, ND, SA, or Sketchfab Store licences. |
| **Mixamo (Adobe)** | **AVOID** | Adobe ToS allows shipping in a compiled game but **forbids redistributing raw Mixamo character/animation files in a public GitHub repo**. |
| **Hunyuan3D (Tencent)** | **AVOID** | Tencent's Community License **explicitly excludes the UK, EU, and South Korea**. |
| **BBC Sound Effects (RemArc)** | **AVOID** | Personal, educational, and research use only — not compatible with open-source public redistribution. |
| **Meshy / Tripo (AI 3D)** | **AVOID free tiers** | Free tiers restrict reuse/redistribution; paid output still carries weak copyright clarity and messy auto-topology for animation. |

---

## 4. Codebase & Hosting Traps to Fix Before Scaling Assets

1. **Lazy `ARCADE` cache in `web/sw.js` (0-byte impact on X01 players):**
   - Right now `web/sw.js` pre-caches `1.3 MB` of `arcade/audio/*.mp3` and `arcade/art/*.webp` inside `FILES` for *every* user on every `CACHE` bump, while `web/arcade/vendor/` (Three.js) isn't listed in `FILES` at all.
   - **Fix:** Give `/arcade/` its own versioned `ARCADE` cache (just like `VISION`), route the page's "files I loaded" cache message for `/arcade/` paths into `ARCADE`, keep `ARCADE` in the `activate` allowlist, and include `arcade/vendor/` in the offline arcade prefetch.
2. **Dynamic `import()` in `web/screens/game.js`:**
   - Lines 22–23 statically import `createZombiesStage` and `playArcadeEvents`. Switch both to dynamic `import(...)` inside the Zombie Siege branch so X01/Cricket/ATC players download **0 bytes** of Arcade JS, 3D, or audio.
3. **Desktop vs Android packaging:**
   - `tools/build_exe.py` bundles all of `web/` (~16 MB today). Staying under ~15 MB for `web/arcade/` keeps desktop offline-ready without bloating installers.
   - Android uses a Trusted Web Activity (`docs/android.md`), not Capacitor, so lazy-fetched `/arcade/` assets do not enlarge the Play Store download.
4. **Git binary hygiene:**
   - Every binary revision stays in `.git` history forever. Never commit `.blend` source files, raw WAVs, or trial exports — keep source files outside git (or in a separate asset folder) and commit only the final optimised `.glb` / `.mp3`.
5. **Camera-tracking coexistence & GPU budgets:**
   - Starting runtime budgets for `3D Ultra`: **< 100 draw calls**, **< 200k triangles**, **DPR 1–1.5**, **1 shadow-casting light**.
   - When dartboard cameras are active, **cap 3D at 30 fps** and **drop `UnrealBloomPass` first** so WebGL never starves camera dart detection.
   - Real acceptance test: measure detection latency and missed darts with Zombie Siege running vs off on the weakest target phone/PC.

---

## 5. One-Hour Starter Workflow (First Real 3D Zombie)

Before downloading packs or modelling a street, prove the entire pipeline with **one** zombie in ~1 hour:

1. **10 min — Pick 1 pre-animated CC0 zombie:** Download a single CC0 zombie `.glb`/`.fbx` that already includes `Walk`, `Attack`/`Hit`, and `Death` animations (retargeting a separate animation pack can eat an evening, so skip retargeting for test #1). Save the source URL and licence for `NOTICE`.
2. **20 min — Inspect & export in Blender:** Open the file, check upright height (~1.8 m, facing `+Z` or consistent forward axis, origin at feet `y = 0`), note the exact animation clip names, and export as `.glb`.
3. **10 min — Optimise with `gltf-transform`:**
   ```bash
   gltf-transform optimize in.glb web/arcade/models/walker.glb \
     --compress meshopt \
     --texture-compress webp \
     --texture-size 1024
   ```
   Verify in Blender or a local glTF viewer that the skeleton and clips still play cleanly.
4. **15 min — Wire into `zombies-3d.js`:** Load `web/arcade/models/walker.glb` via the already-vendored `GLTFLoader` + `SkeletonUtils.clone()` + vendored `MeshoptDecoder` + `THREE.AnimationMixer` (falling back to the existing procedural mesh if the file isn't present).
5. **5 min — Judge from the oche:** Compare visual feel, file size, and `renderer.info.render.calls` against the procedural Walker, then decide whether Quaternius-style low-poly hits the mark or whether gritty PBR/commissioned horror models are needed.

*(Audio mastering — re-encoding `shot.mp3` and normalising the BGM/zombie stems with `ffmpeg` + Audacity — sits cleanly in a second short session.)*
