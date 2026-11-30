import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import x01 from '../web/games/x01.js';
import clock from '../web/games/clock.js';
import bobs27 from '../web/games/bobs27.js';
import shanghai from '../web/games/shanghai.js';
import bermuda from '../web/games/bermuda.js';
import segment from '../web/games/segment.js';
import d99 from '../web/games/darts99.js';
import bullseye from '../web/games/bullseye.js';
import random from '../web/games/random.js';
import rcheckout from '../web/games/rcheckout.js';
import c121 from '../web/games/c121.js';
import cricket from '../web/games/cricket.js';
import { compute, newMatch } from '../web/engine.js';
import { FULL_VIEW, TOP_20_VIEW, cameraForDart, isBlockingTreble, neighborsOf, pointInView } from '../web/tv-camera.js';

function play(start, darts = []) {
  const m = newMatch('x01', ['Sam', 'Bot'], { start, legs: 1, sets: 1, in: 'straight', out: 'double' });
  for (const d of darts) m.log.push({ t: 'dart', ...d });
  return compute(m);
}

describe('TV broadcast camera (X01)', () => {
  it('frames top 20s (12 / 5 / 20 / 1 / 18) when scoring above 170', () => {
    const cam = x01.tvCamera(play(501));
    assert.equal(cam.mode, 'scoring');
    assert.deepEqual(cam.viewBox, TOP_20_VIEW);
    assert.deepEqual(cam.neighbors, [12, 5, 20, 1, 18]);
  });

  it('tracks 170: top 20s for T20, top 20s for second T20, then zooms to Bull', () => {
    const s0 = play(170);
    assert.equal(x01.tvCamera(s0).mode, 'scoring');

    const s1 = play(170, [{ seg: 20, mult: 3 }]);
    assert.equal(s1.score[0], 110);
    assert.equal(x01.tvCamera(s1).mode, 'scoring');

    const s2 = play(170, [{ seg: 20, mult: 3 }, { seg: 20, mult: 3 }]);
    assert.equal(s2.score[0], 50);
    const cam = x01.tvCamera(s2);
    assert.equal(cam.mode, 'bull');
    assert.equal(cam.camTag, 'Bullseye');
    assert.ok(cam.viewBox[2] <= 150);
  });

  it('zooms tightly to D16 (7 · 16 · 8) on 32, and pans to D8 (16 · 8 · 11) after S16', () => {
    const cam32 = x01.tvCamera(play(32));
    assert.equal(cam32.mode, 'double');
    assert.equal(cam32.finishing, true);
    assert.equal(cam32.camTag, 'Double 16');
    assert.ok(cam32.viewBox[2] <= 120);
    assert.deepEqual(cam32.neighbors, [7, 16, 8]);
    assert.deepEqual(neighborsOf(16), [7, 16, 8]);

    const cam16 = x01.tvCamera(play(32, [{ seg: 16, mult: 1 }]));
    assert.equal(cam16.mode, 'double');
    assert.equal(cam16.finishing, true);
    assert.equal(cam16.camTag, 'Double 8');
    assert.ok(cam16.viewBox[2] <= 120);
    assert.deepEqual(cam16.neighbors, [16, 8, 11]);
  });

  it('switches to T19 (3 · 19 · 7) on 167 after hitting T20', () => {
    const cam = x01.tvCamera(play(167, [{ seg: 20, mult: 3 }]));
    assert.equal(cam.mode, 'treble');
    assert.equal(cam.camTag, 'Treble 19');
    assert.deepEqual(cam.neighbors, [3, 19, 7]);
  });

  it('zooms back out to full board when the leg is won', () => {
    const s = play(32, [{ seg: 16, mult: 2 }]);
    assert.equal(s.winner, 0);
    assert.deepEqual(x01.tvCamera(s).viewBox, FULL_VIEW);
  });

  it('detects out-of-frame darts on lower beds and zooms to show them', () => {
    // T20, Bull, 5, 1, 18 are comfortably inside TOP_20_VIEW (no peek needed)
    assert.equal(pointInView(0, 103, TOP_20_VIEW), true);       // T20
    assert.equal(pointInView(0, 0, TOP_20_VIEW), true);         // Bull
    assert.equal(pointInView(80, 108, TOP_20_VIEW), true);      // S18
    // Edge of frame (within 6mm) or lower bed (T19) triggers peek
    assert.equal(pointInView(124, 100, TOP_20_VIEW), false);    // right on the edge
    assert.equal(pointInView(-32, -98, TOP_20_VIEW), false);    // T19 is out of view
    const peek = cameraForDart({ seg: 19, mult: 3, x: -32, y: -98 });
    assert.equal(peek.camTag, 'Treble 19');
    assert.deepEqual(peek.neighbors, [3, 19, 7]);
    assert.equal(pointInView(-32, -98, peek.viewBox), true);
  });

  it('moves to T19 when T20 is blocked just below the wire, and to T18 when T19 is also blocked', () => {
    const blockT20 = { seg: 20, mult: 1, x: 0, y: 97.5 };   // 1.5 mm below T20 inner wire (r = 99)
    const blockT19 = { seg: 19, mult: 1, x: -33.1, y: -103.3 }; // ~1.5 mm below T19 outer wire (r = 107)

    const cam19 = x01.tvCamera(play(501, [blockT20]));
    assert.equal(cam19.mode, 'treble');
    assert.equal(cam19.camTag, 'Treble 19');
    assert.deepEqual(cam19.neighbors, [3, 19, 7]);

    const cam18 = x01.tvCamera(play(501, [blockT20, blockT19]));
    assert.equal(cam18.mode, 'treble');
    assert.equal(cam18.camTag, 'Treble 18');
    assert.deepEqual(cam18.neighbors, [1, 18, 4]);

    // Visit ends after 3rd dart -> next player returns to Top 20s
    const nextTurn = x01.tvCamera(play(501, [blockT20, blockT19, { seg: 18, mult: 3, x: 60.5, y: 83.3 }]));
    assert.equal(nextTurn.mode, 'scoring');
    assert.deepEqual(nextTurn.viewBox, TOP_20_VIEW);
  });

  it('only treats darts just below the treble bed (not in it, far below, above, or without coords) as blocking', () => {
    assert.equal(isBlockingTreble({ seg: 20, mult: 1, x: 0, y: 97.5 }, 20), true);
    assert.equal(isBlockingTreble({ seg: 20, mult: 3, x: 0, y: 103 }, 20), false);   // in T20
    assert.equal(isBlockingTreble({ seg: 20, mult: 1, x: 0, y: 85 }, 20), false);    // 14 mm below T20
    assert.equal(isBlockingTreble({ seg: 20, mult: 1, x: 0, y: 110 }, 20), false);   // above T20
    assert.equal(isBlockingTreble({ seg: 20, mult: 1 }, 20), false);                 // no coordinates

    assert.equal(isBlockingTreble({ seg: 19, mult: 1, x: -33.1, y: -103.3 }, 19), true);
    assert.equal(isBlockingTreble({ seg: 19, mult: 1, x: -30, y: -92 }, 19), false);   // above T19 (inner)
    assert.equal(isBlockingTreble({ seg: 19, mult: 1, x: -37, y: -114 }, 19), false);  // far below T19

    // A non-blocking S20 leaves the camera on Top 20s
    assert.equal(x01.tvCamera(play(501, [{ seg: 20, mult: 1, x: 0, y: 80 }])).mode, 'scoring');
  });

  it('switches on 3-dart setup shots but stays on T20 for a live 2-dart finish', () => {
    // 167 -> S20 blocking T20 leaves 147 (no 2-dart finish, setting up): move to T19
    const setupCam = x01.tvCamera(play(167, [{ seg: 20, mult: 1, x: 0, y: 97.5 }]));
    assert.equal(setupCam.camTag, 'Treble 19');

    // 120 -> S20 blocking T20 leaves 100 (live T20 D20 finish in hand): stay on Top 20s
    const finishCam = x01.tvCamera(play(120, [{ seg: 20, mult: 1, x: 0, y: 97.5 }]));
    assert.equal(finishCam.mode, 'scoring');
  });
});

describe('TV broadcast camera (other games)', () => {
  it('frames the active target bed in Clock, Bob\'s 27, Shanghai, Bermuda, Segment, 99 Darts, Bullseye, Random, Cricket', () => {
    const sClock = compute(newMatch('clock', ['Sam'], { hit: 'double', skip: 'no' }));
    assert.equal(clock.tvCamera(sClock).camTag, 'Double 1');

    const sBob = compute(newMatch('bobs27', ['Sam'], {}));
    assert.equal(bobs27.tvCamera(sBob).camTag, 'Double 1');

    const sShang = compute(newMatch('shanghai', ['Sam'], {}));
    assert.equal(shanghai.tvCamera(sShang).camTag, 'Single 1');

    const sBerm = compute(newMatch('bermuda', ['Sam'], {}));
    assert.equal(bermuda.tvCamera(sBerm).camTag, 'Single 12');

    const sSeg = compute(newMatch('segment', ['Sam'], { seg: 19, counts: 'treble', darts: 60 }));
    assert.equal(segment.tvCamera(sSeg).camTag, 'Treble 19');

    const s99 = compute(newMatch('d99', ['Sam'], { seg: 20, darts: 99 }));
    assert.equal(d99.tvCamera(s99).camTag, 'Top 20s');

    const sBull = compute(newMatch('bullseye', ['Sam'], { mode: 'darts', darts: 30 }));
    assert.equal(bullseye.tvCamera(sBull).camTag, 'Bullseye');

    const sRand = compute(newMatch('random', ['Sam'], { doubles: 'yes', trebles: 'yes', hard: 'no', goes: 20 }));
    assert.ok(sRand.seq?.[0]);
    assert.ok(random.tvCamera(sRand).viewBox[2] < 452);

    const sCrick = compute(newMatch('cricket', ['Sam', 'Pat'], {}));
    assert.equal(cricket.tvCamera(sCrick).camTag, 'Top 20s');
  });

  it('frames checkout route targets in 121 Checkout and Random Checkout', () => {
    const m121 = newMatch('c121', ['Sam'], { start: 121, darts: 9, inc: 1, dec: 1, rounds: 10 });
    m121.log.push({ t: 'dart', seg: 20, mult: 3 }, { t: 'dart', seg: 11, mult: 1 });  // 121 - 71 = 50 (Bull finish)
    const cam121 = c121.tvCamera(compute(m121));
    assert.equal(cam121.mode, 'bull');
    assert.equal(cam121.finishing, true);

    const mRc = newMatch('rcheckout', ['Sam'], { range: 'low', darts: 6, count: 10, seed: 7 });
    const sRc = compute(mRc);
    const camRc = rcheckout.tvCamera(sRc);
    assert.ok(['double', 'bull', 'setup'].includes(camRc.mode));
    assert.ok(camRc.viewBox[2] < 452);
  });
});
