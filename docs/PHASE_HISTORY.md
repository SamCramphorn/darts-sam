# Phase history

Built by `tools/phaseend_index.py history` from the PhaseEnds and rebuilt at each close; never edited by hand. Each phase's PhaseEnd holds the rest.

## Phases

- 1.1 | 2026-12-02 | Ready for the PDC Worlds | Phase 1.1 Ready for the PDC Worlds.

## This generation's recaps (1, newest first)

### 1.1: Ready for the PDC Worlds (2026-12-02)

Phase 1.1 Ready for the PDC Worlds. Live on app.dartssam.co.uk (2c3d82f): guest play (play without signing in; a ready 'Guest' player, no name prompt; signing in adopts Guest and merges its games; each finished guest game sends one anonymous {game, legs, darts} count shown in admin "Games played" and /api/tally; privacy page says so; headless walk-through passed phone and desktop, one picture-upload leak closed); phone camera scoring (Beta) fixed (since 2.0 it never counted a dart: the phone loaded detect_nn it is never sent; now use_nn=False, test failed before and passes after; not yet tried on a real phone); first-run name box fixed; compare page facts re-checked 2 Dec 2026. T13 (not yet pushed): four phone setup-check tests now run in the gate; tournament bracket on a 390px phone shows whole rounds; guests' tournament hint points to the Play screen. Decided: PA3 notes stay committed on this Mac only; GitHub gets a code-only export (tools/public_export.py then git push origin; a pre-push hook refuses main). Play "Apply for production" notes paste-ready in docs/android.md step 5 (~9 Dec; three Sam: lines). Server safety checks written as 7 blocks in docs/ops/hosted-trial-go-live.md. Sam confirmed the milestone. Open: Sam's checks later (guest Google sign-in, phone camera, server blocks incl. GitHub token ~19 Dec, Play lines, backup bucket); 2.0.2 not released (Sam's call); guest-play translations unchecked by a speaker; another session has uncommitted edits in server/*.py. Next: Career Mode polish (flow, points rule, real sound effects, seven nationality accents incl. oche said ock-key, L3 look, translations, sync), then switch Career on; then the GitHub history clean-up (phase 1.2, shrunk).
