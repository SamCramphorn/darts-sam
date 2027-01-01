// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// node tools/arcade_models/pack_zombies.mjs <name[,name]> [outdir]
// Shrinks the .glb files from build_zombies.py for the game: WebP textures, Meshopt geometry and movement.
// Reads <work>/<name>/<name>-raw.glb and writes <outdir>/<name>.glb (default web/arcade/models/siege).
// Env: WORK = the build's --out folder; GLTF_OPT = a folder with gltf-transform, meshoptimizer and sharp installed.
import { createRequire } from 'node:module';
import { mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECKOUT = fileURLToPath(new URL('../..', import.meta.url));
const WORK = process.env.WORK || path.join(CHECKOUT, '.run/2.4/art/zombies');
const TOOLS = process.env.GLTF_OPT || path.join(CHECKOUT, '.run/gltf-opt');
const req = createRequire(path.join(TOOLS, 'package.json'));
const load = name => import(pathToFileURL(req.resolve(name)).href);
const { NodeIO, PropertyType } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = await load('@gltf-transform/extensions');
const { dedup, prune, quantize, reorder, resample, textureCompress } = await load('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = await load('meshoptimizer');
const sharp = (await load('sharp')).default;

const [namesA, outA] = process.argv.slice(2);
if (!namesA) { console.error('usage: node tools/arcade_models/pack_zombies.mjs <name[,name]> [outdir]'); process.exit(2); }
const out = path.resolve(outA || path.join(ROOT, 'web/arcade/models/siege'));
mkdirSync(out, { recursive: true });
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const LIMIT = { boss: [20000, 850], default: [12000, 550] };

for (const name of namesA.split(',')) {
  const doc = await io.read(path.join(WORK, name, `${name}-raw.glb`));
  const root = doc.getRoot();
  for (const m of root.listMaterials()) {
    m.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(1);
    if (m.getMetallicRoughnessTexture()) m.setOcclusionTexture(m.getMetallicRoughnessTexture());   // red channel: contact shadow
  }
  await doc.transform(
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE] }), resample({ tolerance: 2e-4 }), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^baseColorTexture$/, quality: 84, effort: 6 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^normalTexture$/, quality: 74, effort: 6 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', slots: /^(occlusion|metallicRoughness)Texture$/, resize: [512, 512], quality: 78, effort: 6 }),
    reorder({ encoder: MeshoptEncoder }),
    // Positions stay as they are: quantising them moves the skinned mesh's node, and the game measures and clones that.
    quantize({ pattern: /^(NORMAL|TEXCOORD|JOINTS|WEIGHTS)(_\d+)?$/, quantizeNormal: 10, quantizeTexcoord: 14, quantizeWeight: 8 }),
    prune(),
  );
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  const file = path.join(out, `${name}.glb`);
  await io.write(file, doc);
  const tris = root.listMeshes().flatMap(m => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  const verts = root.listMeshes().flatMap(m => m.listPrimitives()).reduce((n, p) => n + p.getAttribute('POSITION').getCount(), 0);
  const bones = root.listSkins()[0]?.listJoints().length ?? 0;
  const kb = statSync(file).size / 1024;
  const [maxT, maxK] = LIMIT[name] ?? LIMIT.default;
  console.log(`${file}\n  ${kb.toFixed(0)} KB of ${maxK}, ${tris} triangles of ${maxT}, ${verts} points, ${bones} bones of 45, `
    + root.listTextures().map(t => `${t.getName()} ${t.getSize()?.join('x')} ${(t.getImage().byteLength / 1024).toFixed(0)} KB`).join(', ')
    + '\n  ' + root.listAnimations().map(a => `${a.getName()} ${Math.max(...a.listSamplers().map(s => s.getInput().getMax([])[0])).toFixed(2)} s`).join(', '));
  if (kb > maxK || tris > maxT || bones > 45) { console.error('  over the limit'); process.exitCode = 1; }
}
