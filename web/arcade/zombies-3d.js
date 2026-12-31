// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// Gritty survival-horror 3D battlefield renderer for Zombie Siege (Three.js r168).
// Anti-"AI sheen" direction: desaturated film palette, restrained optical halation
// (no neon cyan/purple glow), wet rain-slicked asphalt puddles, drifting ground mist,
// abandoned police cruiser with flashing red/blue lightbar, smoking wrecked car,
// physical timber/sandbag safehouse barricade, and gritty articulated 3D zombies.

const MAX_ZOMBIES = 6;
const Z_FAR = -42;
const Z_GATE = 8.4;
const ROAD_HALF_W = 8.4;

// Desaturated survival-horror film lighting (28 Days Later / Left 4 Dead feel)
const PHASE_PALETTE = {
  morning: {
    skyTop: '#171c22', skyMid: '#2d3438', skyBot: '#5e564a',
    fog: 0x2a2d2f, fogDensity: 0.024,
    sun: 0xd9c2a3, sunInt: 1.5, sunPos: [20, 16, -26],
    hemiSky: 0x6f7b82, hemiGnd: 0x1b1a18, hemiInt: 0.78,
    lampInt: 3.2, coneOp: 0.06, rain: false, lightning: false,
  },
  midday: {
    skyTop: '#1a2126', skyMid: '#313a40', skyBot: '#4c5457',
    fog: 0x2c3236, fogDensity: 0.021,
    sun: 0xcbd5dc, sunInt: 1.65, sunPos: [14, 28, 8],
    hemiSky: 0x7d8b94, hemiGnd: 0x191b1d, hemiInt: 0.85,
    lampInt: 1.5, coneOp: 0.03, rain: false, lightning: false,
  },
  evening: {
    skyTop: '#121012', skyMid: '#331c18', skyBot: '#6b3520',
    fog: 0x261816, fogDensity: 0.027,
    sun: 0xd96b38, sunInt: 1.75, sunPos: [-26, 9, -30],
    hemiSky: 0x75453c, hemiGnd: 0x120e0d, hemiInt: 0.62,
    lampInt: 6.2, coneOp: 0.11, rain: true, lightning: false,
  },
  midnight: {
    skyTop: '#050608', skyMid: '#0b0e14', skyBot: '#151a22',
    fog: 0x090b0f, fogDensity: 0.032,
    sun: 0x7a8fa6, sunInt: 0.85, sunPos: [16, 22, -28],
    hemiSky: 0x2a3544, hemiGnd: 0x060708, hemiInt: 0.45,
    lampInt: 9.2, coneOp: 0.15, rain: true, lightning: true,
  },
};

function laneToX(lane) {
  const norm = ((lane + 0.5) / MAX_ZOMBIES) * 2 - 1;
  return norm * (ROAD_HALF_W * 0.9);
}

function yToZ(yVal) {
  const t = Math.max(0, Math.min(1.06, yVal / 100));
  return Z_FAR + t * (Z_GATE - Z_FAR);
}

// ---------- Procedural Gritty PBR Textures ----------
function makeRoadTextures(THREE) {
  const S = 1024;
  const cCol = document.createElement('canvas'); cCol.width = S; cCol.height = S;
  const cRough = document.createElement('canvas'); cRough.width = S; cRough.height = S;
  const cBump = document.createElement('canvas'); cBump.width = S; cBump.height = S;
  const gCol = cCol.getContext('2d');
  const gRough = cRough.getContext('2d');
  const gBump = cBump.getContext('2d');

  gCol.fillStyle = '#141619'; gCol.fillRect(0, 0, S, S);
  gRough.fillStyle = '#d4d4d4'; gRough.fillRect(0, 0, S, S);
  gBump.fillStyle = '#808080'; gBump.fillRect(0, 0, S, S);

  let seed = 4201;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // Coarse gritty tarmac aggregate & cracks
  for (let i = 0; i < 24000; i++) {
    const x = rnd() * S, y = rnd() * S, v = 13 + Math.floor(rnd() * 28);
    gCol.fillStyle = `rgb(${v},${v + 1},${v + 2})`;
    gCol.fillRect(x, y, 2, 2);
    const bv = 80 + Math.floor(rnd() * 90);
    gBump.fillStyle = `rgb(${bv},${bv},${bv})`;
    gBump.fillRect(x, y, 2, 2);
  }
  gCol.strokeStyle = 'rgba(5,6,8,0.65)';
  gCol.lineWidth = 2;
  for (let i = 0; i < 18; i++) {
    let cx = rnd() * S, cy = rnd() * S;
    gCol.beginPath(); gCol.moveTo(cx, cy);
    for (let k = 0; k < 6; k++) { cx += (rnd() - 0.5) * 90; cy += (rnd() - 0.5) * 90; gCol.lineTo(cx, cy); }
    gCol.stroke();
  }

  // Realistic glossy rain puddles reflecting emergency police strobes & streetlamps
  for (let i = 0; i < 32; i++) {
    const px = rnd() * S, py = rnd() * S;
    const rx = 35 + rnd() * 90, ry = 50 + rnd() * 145;
    const gradR = gRough.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
    gradR.addColorStop(0, 'rgba(14,14,14,0.96)');
    gradR.addColorStop(0.6, 'rgba(38,38,38,0.82)');
    gradR.addColorStop(1, 'rgba(212,212,212,0)');
    gRough.fillStyle = gradR;
    gRough.beginPath(); gRough.ellipse(px, py, rx, ry, rnd() * Math.PI, 0, Math.PI * 2); gRough.fill();

    const gradC = gCol.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
    gradC.addColorStop(0, 'rgba(6,8,10,0.62)');
    gradC.addColorStop(1, 'rgba(6,8,10,0)');
    gCol.fillStyle = gradC;
    gCol.beginPath(); gCol.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2); gCol.fill();
  }

  // Weathered chipped yellow double center line & faded lane dashes
  gCol.fillStyle = 'rgba(186, 152, 74, 0.46)';
  gCol.fillRect(S * 0.5 - 11, 0, 5, S);
  gCol.fillRect(S * 0.5 + 6, 0, 5, S);
  gCol.fillStyle = 'rgba(190, 192, 184, 0.24)';
  for (let lane = 1; lane < MAX_ZOMBIES; lane++) {
    if (lane === 3) continue;
    const lx = (lane / MAX_ZOMBIES) * S;
    for (let y = 24; y < S; y += 128) gCol.fillRect(lx - 3, y, 6, 52);
  }

  const wrap = tex => {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 3.8);
    tex.anisotropy = 8;
    return tex;
  };
  const map = wrap(new THREE.CanvasTexture(cCol));
  map.colorSpace = THREE.SRGBColorSpace;
  return {
    map,
    roughnessMap: wrap(new THREE.CanvasTexture(cRough)),
    bumpMap: wrap(new THREE.CanvasTexture(cBump)),
  };
}

function makeBuildingTextures(THREE) {
  const S = 512;
  const cCol = document.createElement('canvas'); cCol.width = S; cCol.height = S;
  const cEm = document.createElement('canvas'); cEm.width = S; cEm.height = S;
  const gCol = cCol.getContext('2d');
  const gEm = cEm.getContext('2d');

  gCol.fillStyle = '#1b1d20'; gCol.fillRect(0, 0, S, S);
  gEm.fillStyle = '#000000'; gEm.fillRect(0, 0, S, S);

  let seed = 8891;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  // Weathered dirty brick/concrete bands & rain-streaked soot
  for (let y = 0; y < S; y += 64) {
    gCol.fillStyle = 'rgba(255,255,255,0.03)'; gCol.fillRect(0, y, S, 3);
    gCol.fillStyle = 'rgba(0,0,0,0.34)'; gCol.fillRect(0, y + 3, S, 6);
  }
  for (let i = 0; i < 340; i++) {
    gCol.fillStyle = `rgba(4,5,6,${0.08 + rnd() * 0.22})`;
    gCol.fillRect(rnd() * S, rnd() * S, 6 + rnd() * 26, 22 + rnd() * 75);
  }

  // Boarded/broken windows, with rare dim warm survivor lights
  const cols = 6, rows = 8;
  const cw = S / cols, rh = S / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cw + 14, wy = r * rh + 12, ww = cw - 28, wh = rh - 24;
      gCol.fillStyle = '#08090b';
      gCol.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
      const roll = rnd();
      if (roll < 0.085) {
        const col = '#b8833e';
        gCol.fillStyle = col; gCol.fillRect(wx, wy, ww, wh);
        gEm.fillStyle = col; gEm.fillRect(wx, wy, ww, wh);
      } else {
        gCol.fillStyle = '#0f1216'; gCol.fillRect(wx, wy, ww, wh);
        if (roll < 0.28) {
          // Boarded wooden planks across broken window
          gCol.fillStyle = '#3b2b1e';
          gCol.fillRect(wx - 3, wy + wh * 0.22, ww + 6, 6);
          gCol.fillRect(wx - 3, wy + wh * 0.62, ww + 6, 6);
        }
      }
    }
  }
  const map = new THREE.CanvasTexture(cCol);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const emissiveMap = new THREE.CanvasTexture(cEm);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = emissiveMap.wrapT = THREE.RepeatWrapping;
  return { map, emissiveMap };
}

function makeFogPuffTexture(THREE) {
  const S = 128;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 4, S / 2, S / 2, S / 2);
  grad.addColorStop(0, 'rgba(180, 190, 196, 0.32)');
  grad.addColorStop(0.55, 'rgba(140, 152, 160, 0.12)');
  grad.addColorStop(1, 'rgba(120, 130, 140, 0)');
  g.fillStyle = grad; g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(c);
}

// One bank of mist: densest a little above the road and fading to nothing at its foot, so it never cuts the tarmac in a line.
function makeMistBankTexture(THREE) {
  const W = 128, H = 64;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  const ease = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let y = 0; y < H; y++) {
    const up = 1 - (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = ((x + 0.5) / W) * 2 - 1;
      const body = Math.exp(-2.6 * u * u) * ease(1, 0.72, Math.abs(u)) * ease(0, 0.24, up) * ease(1, 0.2, up);
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * 0.34 * body);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Lamp light hanging in damp air: left half the shaft under a lantern, right half the halo round it.
function makeLampGlowTexture(THREE) {
  const W = 256, H = 256;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      let a;
      if (x < W / 2) {
        const u = ((x + 0.5) / (W / 2)) * 2 - 1;
        const wide = 0.07 + 0.93 * v;
        a = 0.8 * Math.exp(-3.4 * (u / wide) ** 2) * Math.min(1, (1 - Math.abs(u)) * 5) * (1 - v) ** 1.5 * Math.min(1, v * 14) / (1 + 3.2 * v);
      } else {
        const r = Math.hypot(((x + 0.5 - W / 2) / (W / 2)) * 2 - 1, v * 2 - 1);
        a = 0.75 * Math.max(0, 1 - r) ** 2.8;
      }
      const i = (y * W + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(255 * Math.min(1, a));
    }
  }
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}

function makeSkyTexture(THREE, p) {
  const c = document.createElement('canvas'); c.width = 32; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, p.skyTop);
  grad.addColorStop(0.46, p.skyMid);
  grad.addColorStop(0.62, p.skyBot);
  grad.addColorStop(1, '#07080a');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeGrimeTexture(THREE) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#888888'; g.fillRect(0, 0, 256, 256);
  let s = 919;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 2400; i++) {
    const v = 50 + Math.floor(r() * 140);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(r() * 256, r() * 256, 2 + r() * 8, 2 + r() * 10);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ---------- Abandoned Crashed Street Vehicles (Environmental Storytelling!) ----------
function buildPoliceCruiser(THREE) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.55, metalness: 0.45 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.65, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.25, metalness: 0.6 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.92 });

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.78, 4.7), bodyMat);
  chassis.position.y = 0.62;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);

  const doors = new THREE.Mesh(new THREE.BoxGeometry(2.18, 0.66, 1.95), doorMat);
  doors.position.set(0, 0.64, -0.05);
  g.add(doors);

  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.64, 2.2), bodyMat);
  cabin.position.set(0, 1.26, -0.15);
  cabin.castShadow = true;
  g.add(cabin);

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.76, 0.52, 2.24), glassMat);
  windshield.position.set(0, 1.26, -0.15);
  g.add(windshield);

  for (const [wx, wz] of [[-1.06, 1.38], [1.06, 1.38], [-1.06, -1.38], [1.06, -1.38]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12), wheelMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, 0.36, wz);
    g.add(w);
  }

  // Flashing Red & Blue Emergency Roof Lightbar (real survival-horror atmosphere!)
  const barBase = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.1, 0.28), wheelMat);
  barBase.position.set(0, 1.63, -0.1);
  g.add(barBase);
  const redMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0xef4444, emissiveIntensity: 3.5 });
  const blueMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, emissive: 0x3b82f6, emissiveIntensity: 3.5 });
  const redBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.24), redMat);
  redBar.position.set(-0.32, 1.71, -0.1);
  const blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 0.24), blueMat);
  blueBar.position.set(0.32, 1.71, -0.1);
  g.add(redBar, blueBar);

  const redLight = new THREE.PointLight(0xef4444, 0, 18, 1.6);
  redLight.position.set(-0.5, 2.2, -0.1);
  const blueLight = new THREE.PointLight(0x3b82f6, 0, 18, 1.6);
  blueLight.position.set(0.5, 2.2, -0.1);
  g.add(redLight, blueLight);

  return { group: g, redMat, blueMat, redLight, blueLight };
}

function buildWreckedCar(THREE) {
  const g = new THREE.Group();
  const rustMat = new THREE.MeshStandardMaterial({ color: 0x382822, roughness: 0.88, metalness: 0.28 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.92 });
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.72, 4.3), rustMat);
  chassis.position.y = 0.56;
  chassis.castShadow = true;
  g.add(chassis);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.58, 1.95), rustMat);
  cabin.position.set(0, 1.15, -0.2);
  g.add(cabin);
  for (const [wx, wz] of [[-1.0, 1.25], [1.0, 1.25], [-1.0, -1.25], [1.0, -1.25]]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10), darkMat);
    w.rotation.z = Math.PI / 2;
    w.position.set(wx, 0.34, wz);
    g.add(w);
  }
  // Single dim broken headlight cutting into the fog
  const bulb = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.16, 0.08),
    new THREE.MeshStandardMaterial({ color: 0xfde68a, emissive: 0xd99b43, emissiveIntensity: 2.5 })
  );
  bulb.position.set(-0.65, 0.62, 2.16);
  g.add(bulb);
  const headLight = new THREE.PointLight(0xd99b43, 3.2, 13, 1.7);
  headLight.position.set(-0.65, 0.7, 2.5);
  g.add(headLight);
  return g;
}

// ---------- Gritty Survival-Horror Articulated 3D Zombie Rigs ----------
function buildHorrorZombieRig(THREE, type, grimeBump) {
  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  root.add(pelvis);

  const scale = type === 'boss' ? 1.8 : type === 'tank' ? 1.3 : type === 'runner' ? 0.95 : 1.02;

  // Muted, grounded, dirty horror palettes (NO pastel/neon cartoon glow)
  const palettes = {
    walker: { skin: 0x5c6654, cloth: 0x2e2a26, pants: 0x1d2126, eye: 0xc2382b, eyeInt: 1.4 },
    runner: { skin: 0x576154, cloth: 0x4f1c18, pants: 0x1a1e22, eye: 0xd98a2b, eyeInt: 1.9 },
    tank: { skin: 0x525c54, cloth: 0x1d2630, pants: 0x151b22, eye: 0x7cb8cc, eyeInt: 1.8 },
    looter: { skin: 0x555c52, cloth: 0x22252a, pants: 0x181b1f, eye: 0xc2a238, eyeInt: 1.7 },
    boss: { skin: 0x2d2430, cloth: 0x1c151f, pants: 0x141016, eye: 0xd94626, eyeInt: 2.8 },
  };
  const pal = palettes[type] ?? palettes.walker;

  const skinMat = new THREE.MeshStandardMaterial({
    color: pal.skin, roughness: 0.85, metalness: 0.04, bumpMap: grimeBump, bumpScale: 0.06,
  });
  const clothMat = new THREE.MeshStandardMaterial({
    color: pal.cloth, roughness: 0.92, metalness: type === 'tank' ? 0.45 : 0.05, bumpMap: grimeBump, bumpScale: 0.05,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: pal.pants, roughness: 0.94, metalness: 0.04, bumpMap: grimeBump, bumpScale: 0.04,
  });
  const bloodMat = new THREE.MeshStandardMaterial({ color: 0x450d0d, roughness: 0.45, metalness: 0.1 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.82, metalness: 0.12 });
  const eyeMat = new THREE.MeshStandardMaterial({
    color: pal.eye, emissive: pal.eye, emissiveIntensity: pal.eyeInt, roughness: 0.2,
  });
  const flashMats = [skinMat, clothMat, pantsMat];

  const legThick = type === 'boss' || type === 'tank' ? 0.155 : 0.11;
  const hipW = type === 'boss' || type === 'tank' ? 0.28 : 0.185;

  function makeLeg(sideX) {
    const hip = new THREE.Group();
    hip.position.set(sideX, 0.96, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(legThick, 0.34, 5, 8), pantsMat);
    thigh.position.y = -0.24;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.47, 0);
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(legThick * 0.86, 0.34, 5, 8), pantsMat);
    shin.position.y = -0.24;
    shin.castShadow = true;
    knee.add(shin);

    const boot = new THREE.Mesh(new THREE.CapsuleGeometry(legThick * 0.94, 0.16, 4, 7), bootMat);
    boot.rotation.x = Math.PI / 2;
    boot.position.set(0, -0.44, 0.09);
    boot.castShadow = true;
    knee.add(boot);

    hip.add(knee);
    pelvis.add(hip);
    return { hip, knee };
  }

  const legL = makeLeg(-hipW);
  const legR = makeLeg(hipW);

  const spine = new THREE.Group();
  spine.position.set(0, 0.98, 0);
  pelvis.add(spine);

  const waist = new THREE.Mesh(new THREE.CylinderGeometry(hipW * 1.32, hipW * 1.15, 0.32, 9), pantsMat);
  waist.position.y = 0.14;
  waist.castShadow = true;
  spine.add(waist);

  const chestW = type === 'tank' || type === 'boss' ? 0.56 : type === 'runner' ? 0.35 : 0.39;
  const chest = new THREE.Mesh(new THREE.CapsuleGeometry(chestW, 0.36, 6, 10), clothMat);
  chest.scale.set(1.04, 1.0, 0.66);
  chest.position.set(0, 0.58, 0.02);
  chest.castShadow = true;
  chest.receiveShadow = true;
  spine.add(chest);

  // Dried bloodstain splatter patch on Walker / Runner chest
  if (type === 'walker' || type === 'runner') {
    const stain = new THREE.Mesh(new THREE.SphereGeometry(0.22, 7, 6), bloodMat);
    stain.scale.set(1.1, 1.3, 0.25);
    stain.position.set(0.05, 0.62, 0.24);
    spine.add(stain);
  }

  if (type === 'tank') {
    const armourMat = new THREE.MeshStandardMaterial({ color: 0x202830, roughness: 0.52, metalness: 0.62, flatShading: true });
    flashMats.push(armourMat);
    const vest = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.48, 0.68, 8), armourMat);
    vest.scale.set(1.04, 1, 0.72);
    vest.position.set(0, 0.56, 0.05);
    vest.castShadow = true;
    spine.add(vest);
    for (const sx of [-1, 1]) {
      const pauldron = new THREE.Mesh(new THREE.DodecahedronGeometry(0.27, 0), armourMat);
      pauldron.position.set(sx * 0.58, 0.84, 0.02);
      pauldron.castShadow = true;
      spine.add(pauldron);
    }
  }

  // Boss: jagged bone/iron shoulder spikes + smoldering ember wounds (NO neon purple disco ring!)
  if (type === 'boss') {
    const boneMat = new THREE.MeshStandardMaterial({ color: 0x786d5f, roughness: 0.82, flatShading: true });
    const emberMat = new THREE.MeshStandardMaterial({ color: 0xd94626, emissive: 0xb91c1c, emissiveIntensity: 2.2, roughness: 0.3 });
    for (const sx of [-1, 1]) {
      for (let k = 0; k < 2; k++) {
        const sp = new THREE.Mesh(new THREE.ConeGeometry(0.11 - k * 0.02, 0.56 - k * 0.1, 5), boneMat);
        sp.position.set(sx * (0.48 + k * 0.16), 0.98 - k * 0.1, -0.04);
        sp.rotation.z = -sx * (0.44 + k * 0.34);
        spine.add(sp);
      }
    }
    const scar = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.14, 0.08), emberMat);
    scar.position.set(0, 0.62, 0.36);
    scar.rotation.z = 0.25;
    spine.add(scar);
  }

  if (type === 'looter') {
    const sackMat = new THREE.MeshStandardMaterial({ color: 0x6b5338, roughness: 0.92, bumpMap: grimeBump, bumpScale: 0.06 });
    const sack = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 1), sackMat);
    sack.scale.set(0.92, 1.24, 0.84);
    sack.position.set(0.36, 0.82, -0.26);
    sack.rotation.z = -0.34;
    sack.castShadow = true;
    spine.add(sack);
  }

  // Sculpted gaunt head with sunken dark eye sockets + subtle pinprick glints
  const head = new THREE.Group();
  head.position.set(0, 1.12, 0.06);
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.16, 7), skinMat);
  neck.position.y = -0.04;
  head.add(neck);

  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.25, 10, 8), skinMat);
  cranium.scale.set(0.9, 1.08, 0.96);
  cranium.position.y = 0.14;
  cranium.castShadow = true;
  head.add(cranium);

  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.14, 0.22), skinMat);
  jaw.position.set(0, 0.01, 0.07);
  head.add(jaw);

  if (type === 'tank') {
    const helm = new THREE.Mesh(
      new THREE.SphereGeometry(0.31, 9, 7, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.MeshStandardMaterial({ color: 0x182028, roughness: 0.48, metalness: 0.58, flatShading: true })
    );
    helm.position.y = 0.16;
    head.add(helm);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.07, 0.1), eyeMat);
    visor.position.set(0, 0.15, 0.24);
    head.add(visor);
  } else {
    const sockMat = new THREE.MeshStandardMaterial({ color: 0x090a0c, roughness: 0.95 });
    for (const ex of [-0.085, 0.085]) {
      const sock = new THREE.Mesh(new THREE.SphereGeometry(0.052, 6, 5), sockMat);
      sock.position.set(ex, 0.155, 0.205);
      head.add(sock);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 5), eyeMat);
      eye.position.set(ex, 0.155, 0.238);
      head.add(eye);
    }
    if (type === 'looter') {
      const hood = new THREE.Mesh(new THREE.SphereGeometry(0.31, 9, 7), clothMat);
      hood.scale.set(1.02, 1.1, 1.06);
      hood.position.set(0, 0.18, -0.06);
      head.add(hood);
    } else if (type === 'boss') {
      const hornMat = new THREE.MeshStandardMaterial({ color: 0x1b1714, roughness: 0.65, flatShading: true });
      for (const sx of [-1, 1]) {
        const h1 = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.45, 5), hornMat);
        h1.position.set(sx * 0.24, 0.36, 0);
        h1.rotation.z = -sx * 0.52;
        head.add(h1);
      }
    }
  }
  spine.add(head);

  const armThick = type === 'boss' || type === 'tank' ? 0.13 : 0.085;
  function makeArm(sideX) {
    const sh = new THREE.Group();
    sh.position.set(sideX, 0.84, 0.02);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(armThick, 0.26, 5, 8), clothMat);
    upper.position.y = -0.18;
    upper.castShadow = true;
    sh.add(upper);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.36, 0);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(armThick * 0.82, 0.26, 5, 8), skinMat);
    fore.position.y = -0.18;
    fore.castShadow = true;
    elbow.add(fore);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(armThick * 0.92, 6, 5), skinMat);
    hand.position.y = -0.36;
    elbow.add(hand);

    sh.add(elbow);
    spine.add(sh);
    return { sh, elbow };
  }

  const armL = makeArm(-(chestW + 0.11));
  const armR = makeArm(chestW + 0.11);

  if (type === 'tank') {
    const shieldMat = new THREE.MeshStandardMaterial({ color: 0x1d242c, roughness: 0.45, metalness: 0.68, flatShading: true });
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.48, 0.1), shieldMat);
    shield.position.set(0.18, -0.12, 0.36);
    shield.rotation.y = -0.22;
    shield.castShadow = true;
    armR.elbow.add(shield);
  }

  // Subtle frosted rime crust shown when Frozen
  const iceShell = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.26, 0),
    new THREE.MeshStandardMaterial({
      color: 0xa5d8f3, emissive: 0x0c4a6e, emissiveIntensity: 0.35,
      transparent: true, opacity: 0.32, roughness: 0.18, flatShading: true,
    })
  );
  iceShell.position.y = 1.25;
  iceShell.scale.set(0.8, 1.18, 0.8);
  iceShell.visible = false;
  root.add(iceShell);

  pelvis.scale.setScalar(scale);
  const headHeight = (type === 'boss' ? 2.55 : 2.48) * scale;

  return {
    root, pelvis, spine, head, legL, legR, armL, armR, iceShell, flashMats,
    headHeight, type,
    phase: Math.random() * Math.PI * 2,
    hitFlash: 0,
    recoil: 0,
    dying: false,
    dieT: 0,
    targetX: 0,
    targetZ: Z_FAR,
  };
}

function buildBarrelMesh(THREE) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x8f1d1d, roughness: 0.55, metalness: 0.42 });
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.56, 0.56, 1.48, 14), bodyMat);
  drum.position.y = 0.74;
  drum.castShadow = true;
  g.add(drum);

  const band = new THREE.Mesh(
    new THREE.CylinderGeometry(0.58, 0.58, 0.24, 14),
    new THREE.MeshStandardMaterial({ color: 0xc29329, roughness: 0.5, metalness: 0.2 })
  );
  band.position.y = 0.74;
  g.add(band);

  for (const ry of [0.22, 1.26]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.57, 0.04, 6, 14), new THREE.MeshStandardMaterial({ color: 0x2b0b0b, metalness: 0.65, roughness: 0.45 }));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = ry;
    g.add(rim);
  }
  return g;
}

function buildChopperMesh(THREE) {
  const g = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: 0x242a2e, metalness: 0.5, roughness: 0.48 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e2c38, roughness: 0.18, metalness: 0.7 });

  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(1.05, 2.2, 6, 12), hullMat);
  hull.rotation.x = Math.PI / 2;
  g.add(hull);
  const cockpit = new THREE.Mesh(new THREE.SphereGeometry(0.95, 10, 8), glassMat);
  cockpit.scale.set(0.98, 0.72, 1.1);
  cockpit.position.set(0, 0.05, 1.4);
  g.add(cockpit);
  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.36, 4.4, 8), hullMat);
  tail.rotation.x = Math.PI / 2;
  tail.position.set(0, 0.25, -3.4);
  g.add(tail);

  const rotor = new THREE.Group();
  rotor.position.set(0, 1.18, 0);
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x0f1216, metalness: 0.55, roughness: 0.4 });
  rotor.add(
    new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.06, 0.32), bladeMat),
    new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 9.4), bladeMat)
  );
  g.add(rotor);

  const strobeL = new THREE.Mesh(new THREE.SphereGeometry(0.14, 7, 6), new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 4 }));
  strobeL.position.set(-1.35, 0, 0.2);
  const strobeR = new THREE.Mesh(new THREE.SphereGeometry(0.14, 7, 6), new THREE.MeshStandardMaterial({ color: 0x22c55e, emissive: 0x22c55e, emissiveIntensity: 4 }));
  strobeR.position.set(1.35, 0, 0.2);
  g.add(strobeL, strobeR);

  const cone = new THREE.Mesh(
    new THREE.ConeGeometry(6.2, 18, 24, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfff3c4, transparent: true, opacity: 0.14,
      side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
    })
  );
  cone.position.set(0, -9.2, 1.6);
  g.add(cone);

  const spot = new THREE.PointLight(0xfff3c4, 14, 30);
  spot.position.set(0, -1.6, 1.6);
  g.add(spot);

  g.position.set(0, 12, -5);
  g.visible = false;
  return { group: g, rotor, strobeL, strobeR };
}

function buildEnvironment(THREE, scene) {
  const roadTex = makeRoadTextures(THREE);
  const bldgTex = makeBuildingTextures(THREE);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(160, 160),
    new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.94 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.04;
  ground.receiveShadow = true;
  scene.add(ground);

  // Wet rain-slicked PBR asphalt
  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF_W * 2, 74),
    new THREE.MeshStandardMaterial({
      map: roadTex.map,
      roughnessMap: roadTex.roughnessMap,
      bumpMap: roadTex.bumpMap,
      bumpScale: 0.09,
      roughness: 1.0,
      metalness: 0.18,
    })
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0, -18);
  road.receiveShadow = true;
  scene.add(road);

  const walkMat = new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.88, metalness: 0.06 });
  for (const side of [-1, 1]) {
    const walk = new THREE.Mesh(new THREE.BoxGeometry(6, 0.34, 74), walkMat);
    walk.position.set(side * (ROAD_HALF_W + 3), 0.17, -18);
    walk.receiveShadow = true;
    scene.add(walk);
  }

  // Subtle painted caution line on the tarmac for 50% Looter steal line (NO sci-fi green laser!)
  const midLine = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF_W * 1.92, 0.24),
    new THREE.MeshStandardMaterial({ color: 0x8f7a42, roughness: 0.9, transparent: true, opacity: 0.42 })
  );
  midLine.rotation.x = -Math.PI / 2;
  midLine.position.set(0, 0.02, yToZ(50));
  scene.add(midLine);

  // Gritty abandoned apartment blocks lining both sides
  const bldgMat = new THREE.MeshStandardMaterial({
    map: bldgTex.map,
    emissive: 0xffffff,
    emissiveMap: bldgTex.emissiveMap,
    emissiveIntensity: 1.15,
    roughness: 0.9,
    metalness: 0.06,
  });

  let seed = 2026;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  for (const side of [-1, 1]) {
    for (let z = -48; z <= 8; z += 7.2) {
      const w = 5.2 + rand() * 3.5;
      const h = 8 + rand() * 15;
      const d = 6 + rand() * 2.4;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldgMat);
      b.position.set(side * (ROAD_HALF_W + 4.8 + w * 0.45), h * 0.5, z + (rand() - 0.5) * 1.4);
      b.receiveShadow = true;
      scene.add(b);
    }
  }

  const farMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.96 });
  for (let x = -34; x <= 34; x += 6.2) {
    const h = 11 + rand() * 20;
    const fb = new THREE.Mesh(new THREE.BoxGeometry(5.6, h, 4.5), farMat);
    fb.position.set(x, h * 0.5, -58 - rand() * 10);
    scene.add(fb);
  }

  // Roadside Abandoned Police Cruiser (left curb, angled into street) + Wrecked Car (right curb)
  const cruiser = buildPoliceCruiser(THREE);
  cruiser.group.position.set(-ROAD_HALF_W - 0.8, 0.16, -9.5);
  cruiser.group.rotation.y = 0.46;
  scene.add(cruiser.group);

  const wreck = buildWreckedCar(THREE);
  wreck.position.set(ROAD_HALF_W + 0.9, 0.16, -21);
  wreck.rotation.y = -0.35;
  scene.add(wreck);

  // Warm sodium-vapour streetlamps with subtle volumetric mist cones
  const lampLights = [];
  const lampCones = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x262a30, metalness: 0.6, roughness: 0.5 });
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xffdca8, emissive: 0xe69535, emissiveIntensity: 3.0 });
  const coneGeo = new THREE.ConeGeometry(3.8, 7.6, 18, 1, true);

  for (const z of [-28, -12, 3]) {
    for (const side of [-1, 1]) {
      const px = side * (ROAD_HALF_W + 0.7);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 7.6, 8), poleMat);
      pole.position.set(px, 3.8, z);
      scene.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.12), poleMat);
      arm.position.set(px - side * 1.0, 7.5, z);
      scene.add(arm);

      const lx = px - side * 1.85;
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.34), bulbMat);
      bulb.position.set(lx, 7.38, z);
      scene.add(bulb);

      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xe8a44a, transparent: true, opacity: 0.08,
        side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lx, 3.6, z);
      scene.add(cone);
      lampCones.push(coneMat);

      const pl = new THREE.PointLight(0xe69535, 3.2, 22, 1.65);
      pl.position.set(lx, 6.6, z);
      scene.add(pl);
      lampLights.push(pl);
    }
  }

  // Physical Safehouse Gate: concrete Jersey barriers, sandbags & REAL stacked timber barricade planks!
  const gateZ = Z_GATE + 0.9;
  const gateGroup = new THREE.Group();
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x292b2e, roughness: 0.92, metalness: 0.05 });
  const steelMat = new THREE.MeshStandardMaterial({ color: 0x2e3338, roughness: 0.55, metalness: 0.65 });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0x5c5342, roughness: 0.95 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x523924, roughness: 0.9 });

  for (let bx = -6.8; bx <= 6.81; bx += 3.4) {
    const blk = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.86, 0.95), concreteMat);
    blk.position.set(bx, 0.43, gateZ);
    blk.castShadow = true;
    blk.receiveShadow = true;
    gateGroup.add(blk);

    // Sandbag clusters stacked along the concrete barrier
    for (let sb = -1; sb <= 1; sb++) {
      const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.55, 4, 7), sandMat);
      bag.rotation.z = Math.PI / 2;
      bag.position.set(bx + sb * 0.92, 0.96, gateZ - 0.15);
      bag.castShadow = true;
      gateGroup.add(bag);
    }
  }
  for (let bx = -8.2; bx <= 8.21; bx += 3.28) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.85, 0.3), steelMat);
    post.position.set(bx, 0.92, gateZ);
    post.castShadow = true;
    gateGroup.add(post);
  }

  // Physical timber barricade planks that visibly build up as barricade HP increases (NO sci-fi cyan shield!)
  const barricadePlanks = [];
  for (let row = 0; row < 4; row++) {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF_W * 2.02, 0.24, 0.12), woodMat);
    plank.position.set(0, 1.05 + row * 0.28, gateZ - 0.18);
    plank.rotation.z = (row % 2 === 0 ? 1 : -1) * 0.008;
    plank.castShadow = true;
    plank.visible = false;
    gateGroup.add(plank);
    barricadePlanks.push(plank);
  }
  scene.add(gateGroup);

  // Drifting Low-Lying 3D Ground Mist Billboards crawling across the road
  const mistTex = makeFogPuffTexture(THREE);
  const mistSprites = [];
  for (let i = 0; i < 16; i++) {
    const mat = new THREE.SpriteMaterial({ map: mistTex, transparent: true, opacity: 0.24, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    const sz = 9 + rand() * 10;
    sp.scale.set(sz * 1.6, sz * 0.55, 1);
    sp.position.set((rand() - 0.5) * 20, 0.9 + rand() * 1.1, Z_FAR + 4 + rand() * (Z_GATE - Z_FAR - 6));
    scene.add(sp);
    mistSprites.push({ sp, speed: 0.45 + rand() * 0.7 });
  }

  // 500-drop 3D Slanted Rain
  const rainCount = 500;
  const rainPos = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPos[i * 3] = (Math.random() - 0.5) * 30;
    rainPos[i * 3 + 1] = Math.random() * 20;
    rainPos[i * 3 + 2] = Z_FAR + Math.random() * (Z_GATE - Z_FAR + 8);
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainPoints = new THREE.Points(
    rainGeo,
    new THREE.PointsMaterial({ color: 0xb0c4d4, size: 0.13, transparent: true, opacity: 0.42 })
  );
  rainPoints.visible = false;
  scene.add(rainPoints);

  return { cruiser, lampLights, lampCones, barricadePlanks, mistSprites, rainPoints, rainPos };
}

// Today's street, with what the day and the clock change about it put in the same shape as the Blender-made street's
// (buildSiegeStreet), so the rest of the view treats the two alike.
function todaysStreet(THREE, scene) {
  const env = buildEnvironment(THREE, scene);
  return {
    ...env,
    setPhase(name) {
      const p = PHASE_PALETTE[name] ?? PHASE_PALETTE.morning;
      for (const pl of env.lampLights) pl.intensity = p.lampInt;
      for (const cm of env.lampCones) cm.opacity = p.coneOp;
    },
    drift(dt) {
      for (const m of env.mistSprites) {
        m.sp.position.x += dt * m.speed;
        if (m.sp.position.x > 13) m.sp.position.x = -13;
      }
    },
    flicker(k, p) { env.lampLights[2].intensity = Math.max(1.2, p.lampInt * k); },
    rain(dt) {
      if (!env.rainPoints.visible) return;
      const pos = env.rainPos;
      for (let i = 0; i < pos.length; i += 3) {
        pos[i + 1] -= dt * 26;
        pos[i] -= dt * 2.2;
        if (pos[i + 1] < 0) {
          pos[i + 1] = 18 + Math.random() * 3;
          pos[i] = (Math.random() - 0.5) * 30;
        }
      }
      env.rainPoints.geometry.attributes.position.needsUpdate = true;
    },
  };
}

// ---------- The Blender-made street (only with the siegeModels feature on) ----------
// The place itself is modelled in Blender by our own scripts (tools/arcade_models/stage_*.py) and comes as one file whose
// parts are found by name. Lights, light shafts, mist and rain stay here, because the day phases drive them. If the file
// does not load, the code-made shapes in STAND_INS take the place of the parts that are missing.
const STAGE_MODEL = 'arcade/models/stage/stage.glb';
const LAMP_ROWS = [-28, -12, 3];
const LAMP_X = ROAD_HALF_W + 0.7;      // the column; the lantern hangs 1.85 m further in over the road
const FLICKER_LAMP = 2;                // the one with the bad ballast (left side, middle row)

const STAND_INS = {
  ground(THREE, group) {
    const roadTex = makeRoadTextures(THREE);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(160, 160),
      new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.94 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.04;
    ground.receiveShadow = true;
    group.add(ground);

    // Wet rain-slicked PBR asphalt
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF_W * 2, 74),
      new THREE.MeshStandardMaterial({
        map: roadTex.map,
        roughnessMap: roadTex.roughnessMap,
        bumpMap: roadTex.bumpMap,
        bumpScale: 0.09,
        roughness: 1.0,
        metalness: 0.18,
      })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -18);
    road.receiveShadow = true;
    group.add(road);

    const walkMat = new THREE.MeshStandardMaterial({ color: 0x202328, roughness: 0.88, metalness: 0.06 });
    for (const side of [-1, 1]) {
      const walk = new THREE.Mesh(new THREE.BoxGeometry(6, 0.34, 74), walkMat);
      walk.position.set(side * (ROAD_HALF_W + 3), 0.17, -18);
      walk.receiveShadow = true;
      group.add(walk);
    }

    // Subtle painted caution line on the tarmac for 50% Looter steal line (NO sci-fi green laser!)
    const midLine = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF_W * 1.92, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x8f7a42, roughness: 0.9, transparent: true, opacity: 0.42 })
    );
    midLine.rotation.x = -Math.PI / 2;
    midLine.position.set(0, 0.02, yToZ(50));
    group.add(midLine);
  },

  lamps(THREE, group, { glow }) {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x262a30, metalness: 0.6, roughness: 0.5 });
    const mats = [0, 1].map(() => new THREE.MeshStandardMaterial({ color: 0xffdca8, emissive: 0xe69535, emissiveIntensity: 3.0 }));
    glow.steady.push(mats[0]);
    glow.flicker.push(mats[1]);
    LAMP_ROWS.forEach((z, row) => [-1, 1].forEach((side, k) => {
      const px = side * LAMP_X;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 7.6, 8), poleMat);
      pole.position.set(px, 3.8, z);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.12), poleMat);
      arm.position.set(px - side * 1.0, 7.5, z);
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.14, 0.34), mats[row * 2 + k === FLICKER_LAMP ? 1 : 0]);
      bulb.position.set(px - side * 1.85, 7.38, z);
      group.add(pole, arm, bulb);
    }));
  },

  // Physical Safehouse Gate: concrete Jersey barriers, sandbags & REAL stacked timber barricade planks!
  gate(THREE, group, { barricadePlanks }) {
    const gateZ = Z_GATE + 0.9;
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x292b2e, roughness: 0.92, metalness: 0.05 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x2e3338, roughness: 0.55, metalness: 0.65 });
    const sandMat = new THREE.MeshStandardMaterial({ color: 0x5c5342, roughness: 0.95 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x523924, roughness: 0.9 });

    for (let bx = -6.8; bx <= 6.81; bx += 3.4) {
      const blk = new THREE.Mesh(new THREE.BoxGeometry(3.15, 0.86, 0.95), concreteMat);
      blk.position.set(bx, 0.43, gateZ);
      blk.castShadow = true;
      blk.receiveShadow = true;
      group.add(blk);

      // Sandbag clusters stacked along the concrete barrier
      for (let sb = -1; sb <= 1; sb++) {
        const bag = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.55, 4, 7), sandMat);
        bag.rotation.z = Math.PI / 2;
        bag.position.set(bx + sb * 0.92, 0.96, gateZ - 0.15);
        bag.castShadow = true;
        group.add(bag);
      }
    }
    for (let bx = -8.2; bx <= 8.21; bx += 3.28) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 1.85, 0.3), steelMat);
      post.position.set(bx, 0.92, gateZ);
      post.castShadow = true;
      group.add(post);
    }
    barricadePlanks.forEach((row, i) => {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF_W * 2.02, 0.24, 0.12), woodMat);
      plank.position.set(0, 1.05 + i * 0.28, gateZ - 0.18);
      plank.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.008;
      plank.castShadow = true;
      row.add(plank);
    });
  },
};

// How much of the sky each part of the model gathers. The sky here is far darker than the eye expects of a night street,
// so walls, road and barricade are given more of it than the zombies are, which keeps the zombies reading as figures.
const STAGE_FILL = { street: 8, props: 6, ground: 1.6, gate: 4.5, lit: 1 };
const PHASE_FILL = { morning: 1, midday: 1.35, evening: 0.85, midnight: 0.55 };
// The lamp over the safehouse door, behind the player: it is what lights the near side of the barricade
const PHASE_DOOR_LAMP = { morning: 9, midday: 7, evening: 15, midnight: 17 };
// The air is thinner than in today's street, so the far zombies keep their shape (see moonEdge for the zombies' own part)
const FOG_THIN = 0.72;

// The street's second picture holds what is unique to each wall and stretch of road: grime, corner shadow and, on the
// ground (red shade, green water), the puddles. three.js alone would only use it to dim ambient light.
function dressStageMaterial(mat, envMap) {
  mat.envMap = envMap;                          // its own copy of the scene's, so its strength can be set by itself
  const wet = mat.name === 'ground';
  if (!mat.aoMap) return;
  mat.aoMapIntensity = 0.5;
  mat.onBeforeCompile = shader => {
    const add = (chunk, code) => { shader.fragmentShader = shader.fragmentShader.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`); };
    if (!wet) {
      add('map_fragment', 'diffuseColor.rgb *= texture2D( aoMap, vAoMapUv ).rgb;');
      return;
    }
    add('map_fragment', `vec3 stageGrime = texture2D( aoMap, vAoMapUv ).rgb;
      float stagePool = smoothstep( 0.30, 0.62, stageGrime.g );
      diffuseColor.rgb *= stageGrime.r * mix( 1.0, 0.5, stagePool );`);
    add('roughnessmap_fragment', 'roughnessFactor = mix( roughnessFactor, 0.25, stagePool );');
    add('normal_fragment_maps', 'normal = normalize( mix( normal, nonPerturbedNormal, stagePool * 0.94 ) );');
    // Standing water mirrors the pale mist at the end of the street, more the flatter it is looked at
    add('emissivemap_fragment', `#ifdef USE_FOG
      totalEmissiveRadiance += fogColor * stagePool * ( 0.04 + 1.5 * pow( 1.0 - saturate( dot( normalize( vViewPosition ), nonPerturbedNormal ) ), 4.0 ) );
      #endif`);
  };
  mat.customProgramCacheKey = () => `stage-${wet ? 'ground' : 'grime'}`;
}

function buildSiegeStreet(THREE, scene) {
  const bldgTex = makeBuildingTextures(THREE);

  // Gritty abandoned apartment blocks lining both sides
  const bldgMat = new THREE.MeshStandardMaterial({
    map: bldgTex.map,
    emissive: 0xffffff,
    emissiveMap: bldgTex.emissiveMap,
    emissiveIntensity: 1.15,
    roughness: 0.9,
    metalness: 0.06,
  });

  let seed = 2026;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const blocks = [];
  for (const side of [-1, 1]) {
    for (let z = -48; z <= 8; z += 7.2) {
      const w = 5.2 + rand() * 3.5;
      const h = 8 + rand() * 15;
      const d = 6 + rand() * 2.4;
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bldgMat);
      b.position.set(side * (ROAD_HALF_W + 4.8 + w * 0.45), h * 0.5, z + (rand() - 0.5) * 1.4);
      b.receiveShadow = true;
      scene.add(b);
      blocks.push(b);
    }
  }

  const farMat = new THREE.MeshStandardMaterial({ color: 0x0b0d10, roughness: 0.96 });
  for (let x = -34; x <= 34; x += 6.2) {
    const h = 11 + rand() * 20;
    const fb = new THREE.Mesh(new THREE.BoxGeometry(5.6, h, 4.5), farMat);
    fb.position.set(x, h * 0.5, -58 - rand() * 10);
    scene.add(fb);
  }

  // Roadside Abandoned Police Cruiser (left curb, angled into street) + Wrecked Car (right curb)
  const cruiser = buildPoliceCruiser(THREE);
  cruiser.group.position.set(-ROAD_HALF_W - 0.8, 0.16, -9.5);
  cruiser.group.rotation.y = 0.46;
  scene.add(cruiser.group);

  const wreck = buildWreckedCar(THREE);
  wreck.position.set(ROAD_HALF_W + 0.9, 0.16, -21);
  wreck.rotation.y = -0.35;
  scene.add(wreck);

  // Warm sodium-vapour streetlamps: a light each, and the shaft and halo it throws in the mist (drawn in two goes, so
  // the bad one can flicker by itself)
  const lampLights = [];
  const glow = { steady: [], flicker: [] };   // the materials of the lit lanterns
  const glowTex = makeLampGlowTexture(THREE);
  const shafts = [[], []];
  LAMP_ROWS.forEach((z, row) => [-1, 1].forEach((side, k) => {
    const lx = side * (LAMP_X - 1.85);
    const pl = new THREE.PointLight(0xe69535, 3.2, 22, 1.65);
    pl.position.set(lx, 6.6, z);
    scene.add(pl);
    lampLights.push(pl);
    shafts[row * 2 + k === FLICKER_LAMP ? 1 : 0].push({ lx, z, dim: [0.42, 0.72, 1][row] });
  }));
  const lampCones = shafts.map(list => {
    const pos = [], uv = [], col = [], idx = [];
    for (const { lx, z, dim } of list) {
      for (const [x0, x1, y0, y1, u0, u1] of [[lx - 4.6, lx + 4.6, 0.15, 7.32, 0, 0.5], [lx - 1.7, lx + 1.7, 5.62, 9.02, 0.5, 1]]) {
        const n = pos.length / 3;
        pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
        uv.push(u0, 0, u1, 0, u1, 1, u0, 1);
        for (let i = 0; i < 4; i++) col.push(dim, dim, dim);
        idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    const mat = new THREE.MeshBasicMaterial({
      map: glowTex, color: new THREE.Color(0xe8a44a).multiplyScalar(4), vertexColors: true, transparent: true, opacity: 0.06,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
    });
    scene.add(new THREE.Mesh(geo, mat));
    return mat;
  });

  const doorLamp = new THREE.PointLight(0xffb978, PHASE_DOOR_LAMP.morning, 15, 1.5);
  doorLamp.position.set(1.6, 5.4, 12.6);
  scene.add(doorLamp);

  // The four rows of boards, shown one after another as the barricade gets stronger: empty until the model (or its
  // stand-in) puts something in them
  const barricadePlanks = [0, 1, 2, 3].map(() => {
    const row = new THREE.Group();
    row.visible = false;
    scene.add(row);
    return row;
  });

  // Drifting low-lying mist banks crawling across the road, all in one draw. They keep to the far end: the zombies stand
  // in front of them and show as dark shapes, and the near road stays dark behind the ones that are close
  const mistMat = new THREE.MeshBasicMaterial({ map: makeMistBankTexture(THREE), color: 0x9aa4aa, transparent: true, opacity: 0.8, depthWrite: false });
  const puffGeo = new THREE.PlaneGeometry(1, 1);
  puffGeo.translate(0, 0.5, 0);
  const mist = new THREE.InstancedMesh(puffGeo, mistMat, 16);
  mist.frustumCulled = false;
  const puffs = [];
  for (let i = 0; i < 16; i++) {
    const sz = 9 + rand() * 10;
    puffs.push({ x: (rand() - 0.5) * 20, z: Z_FAR - 1 + rand() * 15, w: sz * 1.6, h: sz * (0.18 + rand() * 0.3), speed: 0.45 + rand() * 0.7 });
  }
  puffs.sort((a, b) => a.z - b.z);             // far ones first, so near ones lie over them
  const puffM = new THREE.Matrix4();
  function drift(dt) {
    puffs.forEach((p, i) => {
      p.x += dt * p.speed;
      if (p.x > 15) p.x = -15;
      mist.setMatrixAt(i, puffM.makeScale(p.w, p.h, 1).setPosition(p.x, 0.02, p.z));
    });
    mist.instanceMatrix.needsUpdate = true;
  }
  drift(0);
  scene.add(mist);

  // 500-drop 3D Slanted Rain, each drop a short streak along its own fall
  const RAIN = 500, FALL = 26, SLANT = 2.2;
  const rainPos = new Float32Array(RAIN * 6);
  const dropRain = (i, y) => {
    const x = (Math.random() - 0.5) * 30;
    const z = Z_FAR + Math.random() * (Z_GATE - Z_FAR + 8);
    const long = 0.35 + Math.random() * 0.35;
    rainPos.set([x, y, z, x + long * SLANT / FALL, y + long, z], i * 6);
  };
  for (let i = 0; i < RAIN; i++) dropRain(i, Math.random() * 20);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainPoints = new THREE.LineSegments(
    rainGeo,
    new THREE.LineBasicMaterial({ color: 0xb0c4d4, transparent: true, opacity: 0.3, depthWrite: false })
  );
  rainPoints.frustumCulled = false;
  rainPoints.visible = false;
  scene.add(rainPoints);
  function rain(dt) {
    if (!rainPoints.visible) return;
    for (let i = 0; i < RAIN; i++) {
      const k = i * 6;
      if (rainPos[k + 1] < 0) { dropRain(i, 18 + Math.random() * 3); continue; }
      rainPos[k] -= dt * SLANT; rainPos[k + 3] -= dt * SLANT;
      rainPos[k + 1] -= dt * FALL; rainPos[k + 4] -= dt * FALL;
    }
    rainGeo.attributes.position.needsUpdate = true;
  }

  // ----- the model, or what stands in for it -----
  const standing = {};                          // part name -> its code-made group, while one is up
  let modelled = {};                            // part name -> true once the file has brought it
  const stageMats = new Set();
  let phase = 'morning';

  function standIn() {
    for (const [name, build] of Object.entries(STAND_INS)) {
      if (modelled[name] || standing[name]) continue;
      const group = new THREE.Group();
      build(THREE, group, { glow, barricadePlanks });
      scene.add(group);
      standing[name] = group;
    }
    setPhase(phase);
  }

  function useModels(gltf) {
    const parts = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => { if (o.isMesh) parts.push(o); });
    const names = new Set(parts.map(o => o.name));
    modelled = { ground: names.has('ground'), lamps: names.has('lamps'), gate: names.has('gate') };
    for (const name of Object.keys(standing)) {
      if (!modelled[name]) continue;
      scene.remove(standing[name]);
      delete standing[name];
      if (name === 'gate') for (const row of barricadePlanks) row.clear();
      if (name === 'lamps') glow.steady.length = glow.flicker.length = 0;
    }
    for (const o of parts) {
      o.receiveShadow = true;
      o.castShadow = o.material.name === 'gate' || o.material.name === 'props';
      if (!stageMats.has(o.material)) dressStageMaterial(o.material, scene.environment);
      stageMats.add(o.material);
      // The ground the model covers: code-made blocks standing there make way for it
      for (const [x0, x1, z0, z1] of o.userData.clears ?? []) {
        for (const b of blocks) if (b.position.x > x0 && b.position.x < x1 && b.position.z > z0 && b.position.z < z1) scene.remove(b);
      }
      const board = /^board_([1-4])$/.exec(o.name);
      if (o.name === 'lit_flicker') glow.flicker.push(o.material = o.material.clone());
      else if (o.material.name === 'lit') glow.steady.push(o.material);
      (board ? barricadePlanks[board[1] - 1] : scene).attach(o);
    }
    setPhase(phase);
    if (names.size === 0) standIn();
  }

  // What the time of day changes about the place, besides the sun and sky
  function setPhase(name) {
    phase = name in PHASE_PALETTE ? name : 'morning';
    const p = PHASE_PALETTE[phase];
    doorLamp.intensity = PHASE_DOOR_LAMP[phase];
    scene.fog.density = p.fogDensity * FOG_THIN;
    for (const m of stageMats) m.envMapIntensity = (STAGE_FILL[m.name] ?? 1) * PHASE_FILL[phase];
    for (const pl of lampLights) pl.intensity = p.lampInt;
    for (const cm of lampCones) cm.opacity = p.coneOp;
    for (const m of [...glow.steady, ...glow.flicker]) m.emissiveIntensity = 0.55 + p.lampInt * 0.24;
    mistMat.color.setHex(p.fog).lerp(new THREE.Color(0x9aa4aa), 0.42);
  }

  // The bad lamp: its light, shaft and lantern go together (k = 1 is steady)
  function flicker(k, p) {
    lampLights[FLICKER_LAMP].intensity = Math.max(1.2, p.lampInt * k);
    lampCones[1].opacity = p.coneOp * Math.max(0.15, k);
    for (const m of glow.flicker) m.emissiveIntensity = (0.55 + p.lampInt * 0.24) * Math.max(0.12, k);
  }

  return { cruiser, barricadePlanks, rainPoints, drift, rain, setPhase, flicker, useModels, standIn };
}

const ENEMY_TYPES = ['walker', 'runner', 'tank', 'looter', 'boss'];
const TARGET_HEIGHT = { walker: 2.3, runner: 2.2, looter: 2.25, tank: 2.85, boss: 3.9 };
const MODEL_PACK_BASE = {
  siege: 'arcade/models/siege',
  realistic: 'arcade/models/realistic-v2',
  zombies: 'arcade/models',
  undead: 'arcade/models/undead',
  mini: 'arcade/models/mini',
};
// Our own set ('siege') is made one character at a time: a type it has not got yet, or whose file fails to load, is
// shown from the realistic pack instead.
const SIEGE_TYPES = ['walker', 'runner', 'looter', 'tank', 'boss'];

function findClip(clips, patterns) {
  if (!clips?.length) return null;
  for (const re of patterns) {
    const hit = clips.find(c => re.test(c.name || ''));
    if (hit) return hit;
  }
  return null;
}

function makeIceShell(THREE, height) {
  const iceShell = new THREE.Mesh(
    new THREE.OctahedronGeometry(1.15, 0),
    new THREE.MeshStandardMaterial({
      color: 0xa5d8f3, emissive: 0x0c4a6e, emissiveIntensity: 0.35,
      transparent: true, opacity: 0.32, roughness: 0.18, flatShading: true,
    })
  );
  const s = height / 2.2;
  iceShell.position.y = height * 0.52;
  iceShell.scale.set(0.8 * s, 1.15 * s, 0.8 * s);
  iceShell.visible = false;
  return iceShell;
}

function makeEnvironmentMap(THREE, renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  // Moody overcast/night sky dome + warm sodium streetlamp key & cool moonlight rim
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(20, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0x26313c, side: THREE.BackSide })
  );
  envScene.add(sky);
  const gnd = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshBasicMaterial({ color: 0x101215, side: THREE.DoubleSide })
  );
  gnd.rotation.x = -Math.PI / 2;
  gnd.position.y = -4;
  envScene.add(gnd);
  const lamp1 = new THREE.Mesh(new THREE.SphereGeometry(2.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffc67a }));
  lamp1.position.set(10, 8, 8);
  const lamp2 = new THREE.Mesh(new THREE.SphereGeometry(2.0, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffb35c }));
  lamp2.position.set(-10, 7, 6);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0x9ec0e6 }));
  moon.position.set(0, 12, -10);
  envScene.add(lamp1, lamp2, moon);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt.texture;
}

function measureSkinnedBox(THREE, obj) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  obj.traverse(o => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) o.skeleton.update();
    const pos = o.geometry?.attributes?.position;
    if (!pos) return;
    const step = Math.max(1, Math.floor(pos.count / 250));
    for (let i = 0; i < pos.count; i += step) {
      o.getVertexPosition(i, v);
      v.applyMatrix4(o.matrixWorld);
      if (Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z)) {
        box.expandByPoint(v);
      }
    }
  });
  return box;
}

// Our own zombies are told apart two ways: far off they are dark shapes against the mist, and as they near the barricade
// they pick up a little light of their own and a thin cool edge, as from the moon, against the dark road.
function moonEdge(mat) {
  mat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float zombieNear = 1.0 - smoothstep(26.0, 40.0, length(vViewPosition));   // metres from the camera
      diffuseColor.rgb *= 0.3 + 0.7 * zombieNear;
      totalEmissiveRadiance += zombieNear * (diffuseColor.rgb * 0.24
        + vec3(0.08, 0.10, 0.14) * pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 3.0));`);
  };
  mat.customProgramCacheKey = () => 'zombie-edge';
}

function buildGlbZombieRig(THREE, cloneSkinned, tpl, type) {
  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  root.add(pelvis);

  tpl.scene.updateMatrixWorld(true);
  const model = cloneSkinned(tpl.scene);
  const desiredH = TARGET_HEIGHT[type] ?? TARGET_HEIGHT.walker;
  const box = measureSkinnedBox(THREE, model);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const rawScale = size.y > 0.001 ? desiredH / size.y : 1;
  const scale = Math.max(0.001, Math.min(25, rawScale));
  model.scale.multiplyScalar(scale);
  model.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale);
  pelvis.add(model);

  // Our own models say how fast their walk covers the ground (m/s at life size), so the feet can keep pace with the road.
  let pace = 0;
  model.traverse(node => { pace ||= node.userData?.pace ?? 0; });

  const flashMats = [];
  const ownedMats = [];
  model.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false;
    const cloneOne = m => {
      if (!m?.clone) return m;
      const cm = m.clone();
      if ('envMapIntensity' in cm) cm.envMapIntensity = 0.9;
      if (pace) moonEdge(cm);
      ownedMats.push(cm);
      if (cm.emissive) {
        flashMats.push({
          mat: cm,
          baseHex: cm.emissive.getHex(),
          baseInt: cm.emissiveIntensity ?? 0,
        });
      }
      return cm;
    };
    node.material = Array.isArray(node.material) ? node.material.map(cloneOne) : cloneOne(node.material);
  });

  const mixer = new THREE.AnimationMixer(model);
  const clips = tpl.animations ?? [];
  const walkPatterns = type === 'runner' || type === 'looter'
    ? [/run|sprint|charge|fast/i, /walk|shamble|crawl|move|locomotion/i]
    : [/walk|shamble|crawl|move|locomotion/i, /run|sprint/i];
  const walkClip = findClip(clips, walkPatterns) ?? clips[0] ?? null;
  const hitClip = findClip(clips, [/hit|hurt|damage|react|flinch|stagger/i]);
  const deathClip = findClip(clips, [/death|die|dead|fall|collapse/i]);

  let walkAction = null;
  if (walkClip) {
    walkAction = mixer.clipAction(walkClip);
    walkAction.timeScale = pace ? 1 : type === 'runner' ? 1.35 : type === 'looter' ? 1.15 : type === 'tank' || type === 'boss' ? 0.85 : 1.0;
    walkAction.play();
    if (walkClip.duration > 0.05) walkAction.time = Math.random() * walkClip.duration;
  }
  const hitAction = hitClip ? mixer.clipAction(hitClip) : null;
  if (hitAction) {
    hitAction.setLoop(THREE.LoopOnce, 1);
    hitAction.clampWhenFinished = false;
  }
  const deathAction = deathClip ? mixer.clipAction(deathClip) : null;
  if (deathAction) {
    deathAction.setLoop(THREE.LoopOnce, 1);
    deathAction.clampWhenFinished = true;
  }

  const iceShell = makeIceShell(THREE, desiredH);
  root.add(iceShell);

  return {
    isGlb: true,
    pace: pace * scale,
    groundSpeed: 0,
    root, pelvis, iceShell, flashMats, ownedMats,
    mixer, walkAction, hitAction, deathAction,
    deathDur: deathClip ? Math.min(1.8, Math.max(0.75, deathClip.duration + 0.2)) : 0,
    headHeight: pace ? desiredH * 0.92 : desiredH + 0.2,   // ours walk bent over: the number sits nearer the head
    type,
    phase: Math.random() * Math.PI * 2,
    hitFlash: 0,
    recoil: 0,
    dying: false,
    dieT: 0,
    targetX: 0,
    targetZ: Z_FAR,
  };
}

function disposeRig(rig) {
  rig.mixer?.stopAllAction?.();
  if (rig.ownedMats) {
    for (const m of rig.ownedMats) m.dispose?.();
  }
}

export async function createZombies3D(container, { onProject, cameraActive = false, modelPack = 'realistic', siegeModels = false } = {}) {
  const [
    THREE,
    { EffectComposer },
    { RenderPass },
    { UnrealBloomPass },
    { OutputPass },
    { GLTFLoader },
    { clone: cloneSkinned },
    { MeshoptDecoder },
  ] = await Promise.all([
    import('./vendor/three.module.min.js'),
    import('./vendor/EffectComposer.js'),
    import('./vendor/RenderPass.js'),
    import('./vendor/UnrealBloomPass.js'),
    import('./vendor/OutputPass.js'),
    import('./vendor/GLTFLoader.js'),
    import('./vendor/SkeletonUtils.js'),
    import('./vendor/meshopt_decoder.module.js'),
  ]);

  const reducedMotion = matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let cameraGuard = !!cameraActive;

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const targetDpr = () => cameraGuard ? 1 : Math.min(window.devicePixelRatio || 1, 1.5);
  renderer.setPixelRatio(targetDpr());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'zs-webgl';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = makeSkyTexture(THREE, PHASE_PALETTE.morning);
  scene.fog = new THREE.FogExp2(PHASE_PALETTE.morning.fog, PHASE_PALETTE.morning.fogDensity);
  const envTex = makeEnvironmentMap(THREE, renderer);
  scene.environment = envTex;

  const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.5, 130);
  const baseCamPos = new THREE.Vector3(0, 6.0, 16.0);
  const lookTarget = new THREE.Vector3(0, 1.8, -12);
  camera.position.copy(baseCamPos);
  camera.lookAt(lookTarget);

  // Subtle realistic optical halation (disabled automatically when cameras are active)
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.28, 0.38, 0.90);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  bloomPass.enabled = !cameraGuard;

  // Optional rigged .glb loader (supports live switching across CC0 model packs)
  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  const templateCache = new Map(); // `${pack}:${type}` -> gltf
  const loadingKeys = new Set();
  const lost = new Set();           // siege types whose file did not load
  let curPack = modelPack in MODEL_PACK_BASE || modelPack === 'procedural' ? modelPack : 'realistic';
  let destroyed = false;

  const hemi = new THREE.HemisphereLight(0x6f7b82, 0x1b1a18, 0.78);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xd9c2a3, 1.5);
  sun.position.set(20, 16, -26);
  sun.castShadow = true;
  sun.shadow.mapSize.set(cameraGuard ? 1024 : 2048, cameraGuard ? 1024 : 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 85;
  sun.shadow.camera.left = -18;
  sun.shadow.camera.right = 18;
  sun.shadow.camera.top = 20;
  sun.shadow.camera.bottom = -20;
  scene.add(sun);

  const lightningLight = new THREE.DirectionalLight(0xcbd5e1, 0);
  lightningLight.position.set(-10, 35, -30);
  scene.add(lightningLight);

  const flashLights = [];
  for (let i = 0; i < 3; i++) {
    const fl = new THREE.PointLight(0xff7b29, 0, 28, 1.4);
    scene.add(fl);
    flashLights.push({ light: fl, life: 0, maxLife: 0.4, peak: 20 });
  }

  const grimeBump = makeGrimeTexture(THREE);
  const env = siegeModels ? buildSiegeStreet(THREE, scene) : todaysStreet(THREE, scene);
  if (siegeModels) {
    // The street's model file; its stand-in goes up if it fails, or meanwhile if it is slow to come
    const slowStage = setTimeout(() => { if (!destroyed) env.standIn(); }, 2500);
    gltfLoader.loadAsync(STAGE_MODEL)
      .then(gltf => { if (!destroyed) env.useModels(gltf); })
      .catch(() => { if (!destroyed) env.standIn(); })
      .finally(() => clearTimeout(slowStage));
  }
  const chopper = buildChopperMesh(THREE);
  scene.add(chopper.group);

  const rigs = new Map();
  const dyingRigs = [];
  const particles = [];
  const tracers = [];
  let barrelMesh = null;
  let barrelState = null;

  let curPhase = 'morning';
  let frozen = false;
  let moving = true;
  let shake = 0;
  let fovKick = 0;
  let lightningTimer = 7;
  let lightningVal = 0;
  let clockT = 0;
  let rafId = 0;
  let lastFrame = performance.now();
  let lastRender = 0;
  let width = 1, height = 1;

  // Which pack's file shows this type when `pack` is the one chosen
  const sourcePack = (pack, type) => (pack === 'siege' && (!SIEGE_TYPES.includes(type) || lost.has(type)) ? 'realistic' : pack);

  function makeZombieRig(type) {
    const tpl = curPack === 'procedural' ? null : templateCache.get(`${sourcePack(curPack, type)}:${type}`);
    return tpl
      ? buildGlbZombieRig(THREE, cloneSkinned, tpl, type)
      : buildHorrorZombieRig(THREE, type, grimeBump);
  }

  function swapLiveRigs(filterType = null) {
    if (destroyed) return;
    for (const [id, oldRig] of rigs.entries()) {
      if (filterType && oldRig.type !== filterType) continue;
      const wantGlb = curPack !== 'procedural' && templateCache.has(`${sourcePack(curPack, oldRig.type)}:${oldRig.type}`);
      if (filterType && wantGlb && oldRig.isGlb && oldRig.pack === curPack) continue;
      const freshRig = makeZombieRig(oldRig.type);
      freshRig.pack = curPack;
      freshRig.targetX = oldRig.targetX;
      freshRig.targetZ = oldRig.targetZ;
      freshRig.root.position.copy(oldRig.root.position);
      freshRig.iceShell.visible = oldRig.iceShell.visible;
      scene.remove(oldRig.root);
      disposeRig(oldRig);
      scene.add(freshRig.root);
      rigs.set(id, freshRig);
    }
  }

  function loadModel(pack, type) {
    const from = sourcePack(pack, type);
    const key = `${from}:${type}`;
    if (templateCache.has(key) || loadingKeys.has(key)) return;
    loadingKeys.add(key);
    gltfLoader.loadAsync(`${MODEL_PACK_BASE[from]}/${type}.glb`).then(gltf => {
      loadingKeys.delete(key);
      if (destroyed || !gltf?.scene) return;
      templateCache.set(key, gltf);
      if (sourcePack(curPack, type) === from) swapLiveRigs(type);
    }).catch(() => {
      loadingKeys.delete(key);
      if (destroyed || from !== 'siege') return;
      lost.add(type);
      loadModel(pack, type);
    });
  }

  function loadPack(pack) {
    if (!MODEL_PACK_BASE[pack]) return;
    for (const type of ENEMY_TYPES) loadModel(pack, type);
  }

  function setModelPack(pack) {
    const next = pack in MODEL_PACK_BASE || pack === 'procedural' ? pack : 'realistic';
    if (next === curPack) return;
    curPack = next;
    swapLiveRigs();
    loadPack(curPack);
  }

  loadPack(curPack);

  function setCameraActive(on) {
    const next = !!on;
    if (next === cameraGuard) return;
    cameraGuard = next;
    bloomPass.enabled = !cameraGuard;
    renderer.setPixelRatio(targetDpr());
    resize();
  }

  function resize() {
    const rect = container.getBoundingClientRect();
    width = Math.max(1, Math.round(rect.width));
    height = Math.max(1, Math.round(rect.height));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    bloomPass.resolution.set(width, height);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const tmpV = new THREE.Vector3();
  function projectPoint(x, y, z) {
    tmpV.set(x, y, z).project(camera);
    return {
      x: (tmpV.x * 0.5 + 0.5) * width,
      y: (-tmpV.y * 0.5 + 0.5) * height,
      visible: tmpV.z > -1 && tmpV.z < 1,
    };
  }

  function triggerDynamicLight(x, y, z, color, peak = 22, dur = 0.4) {
    const slot = flashLights.find(f => f.life <= 0) ?? flashLights[0];
    slot.light.color.setHex(color);
    slot.light.position.set(x, y, z);
    slot.peak = peak;
    slot.life = dur;
    slot.maxLife = dur;
  }

  const partGeo = new THREE.DodecahedronGeometry(1, 0);
  function spawnParticles(x, y, z, { count = 18, color = 0x991b1b, emissive = false, speed = 7, size = 0.18, life = 0.6 } = {}) {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const mat = emissive
        ? new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.6, transparent: true, opacity: 1 })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.7, transparent: true, opacity: 1 });
      const m = new THREE.Mesh(partGeo, mat);
      const sz = size * (0.55 + Math.random() * 0.9);
      m.scale.setScalar(sz);
      m.position.set(x, y, z);
      scene.add(m);
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.9);
      particles.push({
        mesh: m, baseSize: sz,
        vx: Math.cos(a) * spd,
        vy: 2.4 + Math.random() * speed * 0.85,
        vz: Math.sin(a) * spd,
        life, maxLife: life,
        rot: (Math.random() - 0.5) * 12,
      });
    }
  }

  function spawnShockwave(x, z, color = 0xf59e0b, maxRadius = 12) {
    if (reducedMotion) return;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.9, 32),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, 0.14, z);
    scene.add(ring);
    particles.push({ mesh: ring, ring: true, maxRadius, life: 0.48, maxLife: 0.48 });
  }

  function spawnTracer(tx, ty, tz, color = 0xfde68a) {
    if (reducedMotion) return;
    const from = new THREE.Vector3(0, 3.8, 13.8);
    const to = new THREE.Vector3(tx, ty, tz);
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.06, len, 6),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending })
    );
    beam.position.copy(from).addScaledVector(dir, 0.5);
    beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    scene.add(beam);
    tracers.push({ mesh: beam, life: 0.14, maxLife: 0.14 });
  }

  function applyPhase(phaseName) {
    if (phaseName === curPhase) return;
    curPhase = phaseName;
    const p = PHASE_PALETTE[phaseName] ?? PHASE_PALETTE.morning;
    if (scene.background?.dispose) scene.background.dispose();
    scene.background = makeSkyTexture(THREE, p);
    scene.fog.color.setHex(p.fog);
    scene.fog.density = p.fogDensity;
    sun.color.setHex(p.sun);
    sun.intensity = p.sunInt;
    sun.position.set(...p.sunPos);
    hemi.color.setHex(p.hemiSky);
    hemi.groundColor.setHex(p.hemiGnd);
    hemi.intensity = p.hemiInt;
    env.setPhase(phaseName);
    env.rainPoints.visible = !!p.rain && !reducedMotion;
  }

  function syncState(s, { moving: isMoving = true, frozen: isFrozen = false, grew = false, shrank = false, newEvents = [] } = {}) {
    moving = isMoving;
    frozen = isFrozen;
    applyPhase((s.dayTime ?? 'Morning').toLowerCase());

    // Physical timber planks stack visibly based on barricade strength (1..12 -> 1..4 planks)
    const plankCount = s.barricade > 0 ? Math.min(4, Math.ceil(s.barricade / 3)) : 0;
    env.barricadePlanks.forEach((p, idx) => { p.visible = idx < plankCount; });
    chopper.group.visible = !!s.chopper;

    const aliveIds = new Set(s.zombies.map(z => z.id));
    for (const [id, rig] of rigs.entries()) {
      if (!aliveIds.has(id)) {
        rigs.delete(id);
        if (grew && !shrank && !reducedMotion) {
          rig.dying = true;
          rig.dieT = 0;
          if (rig.isGlb && rig.deathAction) {
            rig.walkAction?.fadeOut?.(0.12);
            rig.hitAction?.stop?.();
            rig.deathAction.reset().play();
          }
          dyingRigs.push(rig);
        } else {
          scene.remove(rig.root);
          disposeRig(rig);
        }
      }
    }
    for (const z of s.zombies) {
      let rig = rigs.get(z.id);
      if (!rig) {
        rig = makeZombieRig(z.type);
        rig.pack = curPack;
        rig.targetX = laneToX(z.lane);
        rig.targetZ = yToZ(z.y);
        rig.root.position.set(rig.targetX, 0, rig.targetZ);
        scene.add(rig.root);
        rigs.set(z.id, rig);
      }
      rig.targetX = laneToX(z.lane);
      rig.targetZ = yToZ(z.y);
      rig.iceShell.visible = frozen;
    }

    if (s.barrel) {
      if (!barrelMesh) {
        barrelMesh = buildBarrelMesh(THREE);
        scene.add(barrelMesh);
      }
      barrelMesh.position.set(laneToX(s.barrel.lane), 0, yToZ(s.barrel.y));
      barrelMesh.visible = true;
      barrelState = s.barrel;
    } else {
      if (barrelMesh) barrelMesh.visible = false;
      barrelState = null;
    }

    if (grew && !shrank && newEvents.length) {
      for (const ev of newEvents) {
        if (ev.type === 'hit') {
          const rig = rigs.get(ev.id);
          const x = rig ? rig.root.position.x : laneToX(ev.lane ?? 2);
          const z = rig ? rig.root.position.z : yToZ(ev.y ?? 50);
          spawnTracer(x, ev.headshot ? 2.15 : 1.35, z, ev.headshot ? 0xfde68a : 0xd97706);
          spawnParticles(x, ev.headshot ? 2.15 : 1.35, z, {
            count: ev.headshot ? 24 : 12,
            color: ev.headshot ? 0xd97706 : 0x7f1d1d,
            emissive: !!ev.headshot,
            speed: ev.headshot ? 8.5 : 5.5,
          });
          triggerDynamicLight(x, 1.8, z, ev.headshot ? 0xf59e0b : 0xb91c1c, ev.headshot ? 12 : 5, 0.18);
          if (rig) {
            rig.hitFlash = 0.2;
            rig.recoil = ev.headshot ? 1.2 : 0.7;
            if (rig.isGlb && rig.hitAction) {
              rig.hitAction.reset().setEffectiveWeight(rig.pace ? 6 : 1).play();  // ours moves only the upper body: let it win over the walk
            }
          }
          if (ev.headshot) { shake = Math.max(shake, 0.34); fovKick = Math.max(fovKick, 2.0); }
        } else if (ev.type === 'kill') {
          const x = laneToX(ev.lane ?? 2);
          const z = yToZ(ev.y ?? 50);
          spawnParticles(x, 1.5, z, {
            count: ev.headshot ? 28 : 18,
            color: 0x7f1d1d,
            emissive: false,
            speed: 8, size: 0.22, life: 0.7,
          });
          shake = Math.max(shake, ev.headshot ? 0.36 : 0.2);
        } else if (ev.type === 'barrel-blast') {
          const x = laneToX(ev.lane ?? 2);
          const z = yToZ(ev.y ?? 45);
          spawnTracer(x, 0.8, z, 0xf97316);
          spawnParticles(x, 1.1, z, { count: 44, color: 0xea580c, emissive: true, speed: 13, size: 0.32, life: 0.8 });
          spawnParticles(x, 1.5, z, { count: 24, color: 0xfef08a, emissive: true, speed: 9, size: 0.24, life: 0.55 });
          spawnShockwave(x, z, 0xf97316, 12);
          triggerDynamicLight(x, 2.5, z, 0xff6b1a, 34, 0.55);
          shake = Math.max(shake, 0.85);
          fovKick = Math.max(fovKick, 3.6);
        } else if (ev.type === 'bull-grenade') {
          const z = yToZ(52);
          spawnShockwave(0, z, 0xf59e0b, 17);
          spawnParticles(0, 1.2, z, { count: 38, color: 0xf59e0b, emissive: true, speed: 12, size: 0.28, life: 0.72 });
          triggerDynamicLight(0, 3.5, z, 0xf59e0b, 30, 0.5);
          shake = Math.max(shake, 0.72);
          fovKick = Math.max(fovKick, 3.2);
        } else if (ev.type === 'breach') {
          const x = laneToX(ev.lane ?? 2);
          spawnParticles(x, 1.2, Z_GATE, { count: 22, color: ev.dmg > 0 ? 0x991b1b : 0x78563a, speed: 7 });
          triggerDynamicLight(x, 1.8, Z_GATE, 0xb91c1c, 16, 0.32);
          shake = Math.max(shake, ev.dmg > 0 ? 0.7 : 0.32);
        }
      }
    }
  }

  function patchLive(st) {
    for (const z of st.zombies) {
      const rig = rigs.get(z.id);
      if (!rig) continue;
      rig.targetX = laneToX(z.lane);
      rig.targetZ = yToZ(z.y);
    }
  }

  function animate(now) {
    if (!container.isConnected) { destroy(); return; }
    rafId = requestAnimationFrame(animate);
    // Cap at 30 fps when dartboard cameras are active so WebGL never starves detection
    if (cameraGuard && lastRender && (now - lastRender) < 32) return;
    lastRender = now;
    const dt = Math.min(0.06, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    clockT += dt;

    if (!reducedMotion) {
      const swayX = Math.sin(clockT * 0.48) * 0.14;
      const swayY = Math.cos(clockT * 0.36) * 0.08;
      const sx = shake > 0 ? (Math.random() - 0.5) * shake * 0.95 : 0;
      const sy = shake > 0 ? (Math.random() - 0.5) * shake * 0.75 : 0;
      camera.position.set(baseCamPos.x + swayX + sx, baseCamPos.y + swayY + sy, baseCamPos.z);
      camera.lookAt(lookTarget);
      shake = Math.max(0, shake - dt * 2.5);
      if (fovKick > 0.01) {
        fovKick = Math.max(0, fovKick - dt * 10);
        camera.fov = 46 + fovKick;
        camera.updateProjectionMatrix();
      } else if (camera.fov !== 46) {
        camera.fov = 46;
        camera.updateProjectionMatrix();
      }

      // Alternating Police Cruiser Emergency Red/Blue Strobe Lights reflecting off wet puddles!
      const strobePhase = Math.floor(clockT * 5.2) % 4;
      const redOn = strobePhase === 0 || strobePhase === 1;
      const pulse = 0.6 + 0.4 * Math.sin(clockT * 32);
      env.cruiser.redMat.emissiveIntensity = redOn ? 4.2 * pulse : 0.15;
      env.cruiser.blueMat.emissiveIntensity = !redOn ? 4.2 * pulse : 0.15;
      env.cruiser.redLight.intensity = redOn ? 8.5 * pulse : 0;
      env.cruiser.blueLight.intensity = !redOn ? 8.5 * pulse : 0;

      env.drift(dt);
    }

    for (const fl of flashLights) {
      if (fl.life > 0) {
        fl.life = Math.max(0, fl.life - dt);
        fl.light.intensity = (fl.life / fl.maxLife) * fl.peak;
      }
    }

    const pal = PHASE_PALETTE[curPhase] ?? PHASE_PALETTE.morning;
    if (curPhase === 'midnight') {
      env.flicker(0.88 + Math.sin(clockT * 19) * 0.1 + (Math.sin(clockT * 3.1) > 0.93 ? -0.58 : 0), pal);
    }
    if (pal.lightning && !reducedMotion) {
      lightningTimer -= dt;
      if (lightningTimer <= 0) {
        lightningVal = 4.6;
        lightningTimer = 7 + Math.random() * 11;
      }
    }
    if (lightningVal > 0) {
      lightningVal = Math.max(0, lightningVal - dt * 16);
      lightningLight.intensity = lightningVal;
    }

    env.rain(dt);

    if (chopper.group.visible) {
      chopper.rotor.rotation.y += dt * 20;
      chopper.group.position.x = Math.sin(clockT * 0.72) * 2.8;
      chopper.group.position.y = 11.6 + Math.sin(clockT * 2.2) * 0.35;
      chopper.group.rotation.z = -Math.cos(clockT * 0.72) * 0.09;
      const blink = Math.sin(clockT * 10) > 0 ? 4.8 : 0.3;
      chopper.strobeL.material.emissiveIntensity = blink;
      chopper.strobeR.material.emissiveIntensity = 5.1 - blink;
    }

    const projected = [];
    for (const [id, rig] of rigs.entries()) {
      rig.root.position.x += (rig.targetX - rig.root.position.x) * Math.min(1, dt * 12);
      const dz = (rig.targetZ - rig.root.position.z) * Math.min(1, dt * 10);
      rig.root.position.z += dz;

      if (rig.isGlb) {
        if (rig.pace && rig.walkAction) {
          rig.groundSpeed += (dz / dt - rig.groundSpeed) * Math.min(1, dt * 5);
          const rate = rig.groundSpeed / rig.pace;
          rig.walkAction.timeScale = rate > 0.08 ? Math.min(2.6, Math.max(0.45, rate)) : 1;
        }
        if (rig.mixer) {
          rig.mixer.timeScale = (moving && !frozen && !reducedMotion) ? 1 : 0;
          rig.mixer.update(dt);
        }
      } else if (moving && !frozen && !reducedMotion) {
        const rate = rig.type === 'runner' ? 12.2 : rig.type === 'looter' ? 10.0 : rig.type === 'tank' || rig.type === 'boss' ? 4.6 : 6.2;
        rig.phase += dt * rate;
        const s1 = Math.sin(rig.phase);
        const c1 = Math.cos(rig.phase);
        const amp = rig.type === 'runner' ? 0.82 : rig.type === 'tank' || rig.type === 'boss' ? 0.38 : 0.54;

        rig.legL.hip.rotation.x = s1 * amp;
        rig.legL.knee.rotation.x = Math.max(0, -c1 * amp * 1.1);
        rig.legR.hip.rotation.x = -s1 * amp;
        rig.legR.knee.rotation.x = Math.max(0, c1 * amp * 1.1);

        if (rig.type === 'walker') {
          rig.armL.sh.rotation.x = -1.15 + s1 * 0.16;
          rig.armL.elbow.rotation.x = -0.35;
          rig.armR.sh.rotation.x = -1.02 - s1 * 0.16;
          rig.armR.elbow.rotation.x = -0.45;
          rig.spine.rotation.x = 0.24;
          rig.spine.rotation.z = s1 * 0.13;
        } else if (rig.type === 'runner') {
          rig.armL.sh.rotation.x = -s1 * 0.95;
          rig.armL.elbow.rotation.x = -1.05;
          rig.armR.sh.rotation.x = s1 * 0.95;
          rig.armR.elbow.rotation.x = -1.05;
          rig.spine.rotation.x = 0.38;
          rig.spine.rotation.z = s1 * 0.06;
        } else if (rig.type === 'looter') {
          rig.armL.sh.rotation.x = -s1 * 0.7;
          rig.armL.elbow.rotation.x = -0.6;
          rig.armR.sh.rotation.x = -0.95;
          rig.armR.elbow.rotation.x = -1.2;
          rig.spine.rotation.x = 0.28;
          rig.spine.rotation.z = s1 * 0.08;
        } else {
          rig.armL.sh.rotation.x = -s1 * 0.42;
          rig.armL.elbow.rotation.x = -0.35;
          rig.armR.sh.rotation.x = rig.type === 'tank' ? -0.48 : s1 * 0.42;
          rig.armR.elbow.rotation.x = -0.4;
          rig.spine.rotation.x = 0.12;
          rig.spine.rotation.z = s1 * 0.05;
        }
        rig.pelvis.position.y = Math.abs(s1) * (rig.type === 'runner' ? 0.22 : 0.1);
        rig.head.rotation.z = -s1 * 0.08;
      }

      if (rig.hitFlash > 0) {
        rig.hitFlash = Math.max(0, rig.hitFlash - dt);
        const on = rig.hitFlash > 0;
        for (const entry of rig.flashMats) {
          if (entry.mat) {
            entry.mat.emissive.setHex(on ? 0xffdddd : entry.baseHex);
            entry.mat.emissiveIntensity = on ? Math.max(entry.baseInt, rig.hitFlash * 3.5) : entry.baseInt;
          } else {
            entry.emissive.setHex(on ? 0xffdddd : 0x000000);
            entry.emissiveIntensity = on ? rig.hitFlash * 3.5 : 0;
          }
        }
      }
      if (rig.recoil > 0) {
        rig.recoil = Math.max(0, rig.recoil - dt * 5.2);
        rig.pelvis.rotation.x = -rig.recoil * 0.45;
      } else {
        rig.pelvis.rotation.x = 0;
      }

      const pt = projectPoint(rig.root.position.x, rig.headHeight + 0.45, rig.root.position.z);
      const distNorm = Math.max(0, Math.min(1, (rig.root.position.z - Z_FAR) / (Z_GATE - Z_FAR)));
      projected.push({
        id, x: pt.x, y: pt.y, visible: pt.visible,
        scale: 0.64 + distNorm * 0.52,
        zIndex: 10 + Math.round(distNorm * 90),
      });
    }

    for (let i = dyingRigs.length - 1; i >= 0; i--) {
      const rig = dyingRigs[i];
      if (rig.isGlb && rig.deathAction) {
        rig.dieT += dt;
        rig.mixer.timeScale = 1;
        rig.mixer.update(dt);
        if (rig.dieT >= rig.deathDur) {
          scene.remove(rig.root);
          disposeRig(rig);
          dyingRigs.splice(i, 1);
        }
      } else {
        rig.dieT += dt * 2.8;
        rig.pelvis.rotation.x = -Math.min(Math.PI * 0.52, rig.dieT * Math.PI * 0.65);
        rig.pelvis.position.y = Math.max(-0.35, (1 - rig.dieT) * 0.25);
        rig.root.position.z -= dt * 2.6;
        if (rig.dieT >= 1.15) {
          scene.remove(rig.root);
          disposeRig(rig);
          dyingRigs.splice(i, 1);
        }
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        scene.remove(p.mesh);
        p.mesh.material.dispose();
        particles.splice(i, 1);
        continue;
      }
      const k = p.life / p.maxLife;
      if (p.ring) {
        const s = 1 + (1 - k) * p.maxRadius;
        p.mesh.scale.set(s, s, 1);
        p.mesh.material.opacity = k * 0.82;
      } else {
        p.vy -= 20 * dt;
        p.mesh.position.x += p.vx * dt;
        p.mesh.position.y += p.vy * dt;
        p.mesh.position.z += p.vz * dt;
        if (p.mesh.position.y < 0.08) {
          p.mesh.position.y = 0.08;
          p.vy = Math.abs(p.vy) * 0.35;
          p.vx *= 0.72;
          p.vz *= 0.72;
        }
        p.mesh.rotation.x += p.rot * dt;
        p.mesh.rotation.y += p.rot * dt;
        p.mesh.scale.setScalar(Math.max(0.03, p.baseSize * k));
        p.mesh.material.opacity = k;
      }
    }

    for (let i = tracers.length - 1; i >= 0; i--) {
      const tr = tracers[i];
      tr.life -= dt;
      if (tr.life <= 0) {
        scene.remove(tr.mesh);
        tr.mesh.geometry.dispose();
        tr.mesh.material.dispose();
        tracers.splice(i, 1);
      } else {
        tr.mesh.material.opacity = tr.life / tr.maxLife;
      }
    }

    let barrelProj = null;
    if (barrelMesh && barrelMesh.visible && barrelState) {
      const bp = projectPoint(barrelMesh.position.x, 2.05, barrelMesh.position.z);
      const distNorm = Math.max(0, Math.min(1, (barrelMesh.position.z - Z_FAR) / (Z_GATE - Z_FAR)));
      barrelProj = {
        id: barrelState.id, x: bp.x, y: bp.y, visible: bp.visible,
        scale: 0.68 + distNorm * 0.44,
        zIndex: 10 + Math.round(distNorm * 90),
      };
    }

    onProject?.(projected, barrelProj);
    if (cameraGuard) renderer.render(scene, camera);
    else composer.render();
  }

  function destroy() {
    destroyed = true;
    cancelAnimationFrame(rafId);
    ro.disconnect();
    for (const rig of rigs.values()) disposeRig(rig);
    for (const rig of dyingRigs) disposeRig(rig);
    rigs.clear();
    dyingRigs.length = 0;
    envTex?.dispose?.();
    composer.dispose();
    renderer.dispose();
    renderer.forceContextLoss();   // dispose() keeps the context and its memory: without this every siege left its pictures on the graphics card
    renderer.domElement.remove();
  }

  rafId = requestAnimationFrame(animate);

  return {
    syncState,
    patchLive,
    setCameraActive,
    setModelPack,
    getStats: () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      modelPack: curPack,
      modelsLoaded: [...templateCache.keys()],
      cameraGuard,
    }),
    destroy,
  };
}
