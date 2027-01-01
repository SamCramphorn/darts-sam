// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The last step of the Zombie Siege street: Blender's plain shapes and the painted pictures become one small .glb.
//   node tools/arcade_models/stage_pack.mjs --work <folder stage_build.py wrote> --out <file.glb> --tools <folder>
// <tools> is any folder where `npm install @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions
// meshoptimizer sharp` has been run (or set GLTF_TOOLS). Meshopt for the shapes, WebP for the pictures.
import { existsSync, readFileSync, statSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const arg = name => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : null; };
const work = arg('work'), out = arg('out'), tools = arg('tools') || process.env.GLTF_TOOLS;
if (!work || !out || !tools || !existsSync(path.join(tools, 'node_modules'))) {
  console.error('usage: node stage_pack.mjs --work <folder> --out <file.glb> --tools <folder with node_modules>\n'
    + 'No tools folder yet? In an empty one: npm install @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp');
  process.exit(2);
}
const need = createRequire(path.join(path.resolve(tools), 'x.js'));
const load = async name => import(pathToFileURL(need.resolve(name)));
const { NodeIO, TextureInfo } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } = await load('@gltf-transform/extensions');
const { dedup, prune, quantize, reorder, weld } = await load('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder } = await load('meshoptimizer');
const sharp = (await load('sharp')).default;
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;

// Which pictures dress which material: q is the WebP quality, scale how much smaller than painted.
const PICTURES = {
  street_colour: { q: 86 }, street_normal: { q: 80 }, street_orm: { q: 78, scale: 0.5 }, grime: { q: 86 },
  ground_colour: { q: 82 }, ground_normal: { q: 86, scale: 0.75 }, ground_orm: { q: 82, scale: 0.5 }, ground_wet: { q: 76 },
  gate_colour: { q: 88 }, gate_normal: { q: 86 }, gate_orm: { q: 78, scale: 0.5 },
};
const DRESS = {
  street: { colour: 'street_colour', normal: 'street_normal', orm: 'street_orm', second: 'grime' },
  props: { colour: 'street_colour', normal: 'street_normal', orm: 'street_orm' },
  lit: { colour: 'street_colour', glow: 'street_colour' },
  ground: { colour: 'ground_colour', normal: 'ground_normal', orm: 'ground_orm', second: 'ground_wet' },
  gate: { colour: 'gate_colour', normal: 'gate_normal', orm: 'gate_orm' },
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(path.join(work, 'stage_plain.glb'));
doc.createExtension(EXTTextureWebP).setRequired(true);
const made = new Map(), sizes = {};
async function picture(name) {
  if (made.has(name)) return made.get(name);
  const { q, scale = 1 } = PICTURES[name];
  const file = path.join(work, 'tex', name + '.png');
  let img = sharp(readFileSync(file)).removeAlpha();
  const { width, height } = await img.metadata();
  if (scale !== 1) img = img.resize(Math.round(width * scale), Math.round(height * scale), { kernel: 'mitchell' });
  const data = await img.webp({ quality: q, effort: 6, smartSubsample: /normal/.test(name) }).toBuffer();
  sizes[name] = [Math.round(width * scale) + 'x' + Math.round(height * scale), data.length];
  const t = doc.createTexture(name).setMimeType('image/webp').setImage(new Uint8Array(data));
  made.set(name, t);
  return t;
}

for (const m of doc.getRoot().listMaterials()) {
  if (m.getName() === 'shade') { m.setBaseColorFactor([0, 0, 0, 1]); continue; }   // only ever throws a shadow
  const d = DRESS[m.getName()];
  if (!d) throw new Error(`no pictures are listed for the material "${m.getName()}"`);
  m.setBaseColorFactor([1, 1, 1, 1]).setBaseColorTexture(await picture(d.colour)).setAlphaMode('OPAQUE').setDoubleSided(false);
  if (d.normal) m.setNormalTexture(await picture(d.normal));
  if (d.orm) m.setMetallicRoughnessTexture(await picture(d.orm)).setMetallicFactor(1).setRoughnessFactor(1);
  else m.setMetallicFactor(0).setRoughnessFactor(0.6);
  if (d.glow) m.setEmissiveTexture(await picture(d.glow)).setEmissiveFactor([1, 1, 1]);
  if (d.second) { m.setOcclusionTexture(await picture(d.second)); m.getOcclusionTextureInfo().setTexCoord(1); }
  for (const info of [m.getBaseColorTextureInfo(), m.getNormalTextureInfo(), m.getMetallicRoughnessTextureInfo(), m.getOcclusionTextureInfo()]) {
    info?.setWrapS(TextureInfo.WrapMode.REPEAT).setWrapT(TextureInfo.WrapMode.CLAMP_TO_EDGE);
  }
}

// Only what each material reads is kept on its corners.
let triangles = 0;
const rows = [];
for (const node of doc.getRoot().listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  for (const p of mesh.listPrimitives()) {
    const d = DRESS[p.getMaterial().getName()] || {};
    if (p.getMaterial().getName() === 'shade') for (const name of ['TEXCOORD_0', 'COLOR_0', 'NORMAL']) p.setAttribute(name, null);
    if (!d.second) p.setAttribute('TEXCOORD_1', null);
    if (p.getMaterial().getName() === 'ground' || p.getMaterial().getName() === 'lit') p.setAttribute('COLOR_0', null);
    for (const name of p.listSemantics()) if (/^_|TEXCOORD_[2-9]|COLOR_[1-9]|TANGENT/.test(name)) p.setAttribute(name, null);
    const n = p.getIndices().getCount() / 3;
    triangles += n;
    rows.push(`${node.getName().padEnd(18)} ${String(n).padStart(6)} triangles`);
  }
}

await doc.transform(weld(), dedup(), prune({ keepAttributes: true }), reorder({ encoder: MeshoptEncoder, target: 'size' }),
  quantize({ quantizePosition: 16, quantizeNormal: 8, quantizeTexcoord: 16, quantizeColor: 8 }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
await io.write(out, doc);

const total = statSync(out).size, pics = Object.values(sizes).reduce((a, [, n]) => a + n, 0);
console.log(rows.join('\n'));
for (const [name, [wh, n]] of Object.entries(sizes)) console.log(`${name.padEnd(18)} ${wh.padStart(10)} ${(n / 1024).toFixed(0).padStart(5)} KB`);
console.log(`triangles ${triangles}; pictures ${(pics / 1024).toFixed(0)} KB, shapes ${((total - pics) / 1024).toFixed(0)} KB, file ${(total / 1024).toFixed(0)} KB`);
