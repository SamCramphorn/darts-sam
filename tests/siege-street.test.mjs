// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node --test tests/
// The Zombie Siege street of the siegeModels feature (web/arcade/siege-street.js), as far as it can be checked with no
// graphics chip: where the zombies walk in the picture, what the files weigh, and that nothing of it loads without the feature.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import * as THREE from '../web/arcade/vendor/three.module.min.js';
import { createSiegeStreet, yToZ } from '../web/arcade/siege-street.js';
import { compute, newMatch } from '../web/engine.js';

const web = f => new URL('../web/' + f, import.meta.url);
const stage = f => web('arcade/models/stage/' + f);
// Stands in for three.js's renderer: it takes every call and draws nothing.
const noScreen = () => new Proxy({ xr: {}, domElement: new EventTarget(), capabilities: { getMaxAnisotropy: () => 1 } }, { get: (o, k) => (k in o ? o[k] : () => null) });

test('siege street: every zombie is wholly in the picture and in its own lane, on any screen, all the way down', () => {
  const camera = new THREE.PerspectiveCamera(), at = new THREE.Vector3();
  const street = createSiegeStreet({ THREE, renderer: noScreen(), scene: new THREE.Scene(), camera });
  // [width, height, what the bars cover above and below]: laptop, phone, small phone, phone on its side, whole screen, a sliver
  for (const [w, h, top, bottom] of [[744, 720, 50, 60], [390, 497, 78, 90], [360, 372, 78, 90], [490, 390, 78, 60], [1920, 1080, 50, 60], [300, 700, 78, 90]]) {
    street.frame(w, h, top, bottom);
    street.aim();
    camera.updateMatrixWorld();
    for (const [who, girth] of [['walker', 0.75], ['tank', 0.95], ['boss', 1.3]]) for (let y = 0; y <= 100; y += 5) {
      const z = yToZ(y), across = [0, 1, 2, 3, 4, 5].map(lane => street.laneToX(lane, z, girth)), where = `${who} at ${y} of 100, ${w}x${h}`;
      for (const x of across) for (const side of [-girth, girth]) assert.ok(Math.abs(at.set(x + side, 1, z).project(camera).x) < 0.95, where + ': cut off');
      for (let i = 1; i < 6; i++) assert.ok(across[i] - across[i - 1] > 0.7, where + ': lanes run together');
    }
  }
});

test('siege street: the files keep to their budgets', () => {
  const file = readFileSync(stage('stage.glb')), gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)));
  const parts = gltf.nodes.filter(n => n.mesh !== undefined).flatMap(n => gltf.meshes[n.mesh].primitives);
  assert.ok(parts.length <= 35, `${parts.length} draw calls`);
  assert.ok(parts.reduce((sum, p) => sum + gltf.accessors[p.indices].count / 3, 0) <= 60_000, 'triangles');
  const hours = ['morning', 'midday', 'evening', 'midnight'];
  const bytes = ['stage.glb', ...hours.flatMap(h => [`sky-${h}.webp`, `still-${h}.webp`])].reduce((sum, f) => sum + statSync(stage(f)).size, 0);
  assert.ok(bytes <= 2.5e6, `${bytes} bytes`);
});

test('siege street: every hour the game can name has its sky and its still picture', () => {
  const m = newMatch('zombies', ['Alex'], { diff: 'normal', pace: 'turn', seed: 6 }), hours = new Set();
  for (let i = 0; i < 90 && hours.size < 4; i++) {
    const s = compute(m), z = [...(s.zombies ?? [])].sort((a, b) => b.y - a.y)[0];
    hours.add(s.dayTime);
    m.log.push({ t: 'dart', seg: z ? (z.seq ? z.seq[z.prog] : z.seg) : 0, mult: z ? 3 : 0, ts: 1000 });
  }
  assert.equal(hours.size, 4, [...hours].join(' '));
  for (const h of hours) for (const kind of ['sky', 'still']) assert.ok(existsSync(stage(`${kind}-${h.toLowerCase()}.webp`)), `${kind} for ${h}`);
});

test('siege street: without the feature none of it is fetched', () => {
  const src = readFileSync(web('arcade/zombies-3d.js'), 'utf8');
  assert.doesNotMatch(src, /^\s*import[^(]*siege-street/m, 'not brought in at the start');
  const lines = src.split('\n').filter(l => /import\([^)]*siege-street/.test(l));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /siegeModels/);
});
