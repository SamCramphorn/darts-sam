// Darts S.A.M. Copyright (C) 2026 Sam Cramphorn. Free software under the GNU
// AGPL v3: see LICENSE and NOTICE, or https://github.com/SonicSamShop/darts-sam
// SPDX-License-Identifier: AGPL-3.0-only

// The Zombie Siege street with the siegeModels feature on: a run-down British high street at four times of day.
// The shapes come from Blender (tools/arcade_models/stage_*.py, one file, parts found by name). This module is everything
// that changes with the hour or the screen: the lens, the sky, sun and lamps, the haze, the wet road and the rain.
// zombies-3d.js runs the game's side of it; without the feature none of this is loaded.

const STAGE_MODEL = 'arcade/models/stage/stage.glb';
const SKIES = 'arcade/models/stage/sky-';                 // + phase + .webp
const SKY_LOW = -1, SKY_HIGH = 36.5;                      // degrees up; it is 96 across. The same numbers as in tools/arcade_models/stage_sky.py

// ---------- where things are (metres: x right, y up, z towards the player) ----------
export const Z_FAR = -7.6, Z_GATE = 6.0;                  // the zombies' walk, up to the boards; the looters' line painted half way is stage_road.py's STEAL_Z
const EYE = [0, 4.8, 17], PITCH = 0.080;                  // the lens looks this much (a tangent) below level
const LENS = Math.tan(16 * Math.PI / 180);                // half the clear height of the picture, seen from one metre
const NARROW = 0.335;                                     // but never less than this to each side
const LAMPS = 12, BEACON = 10, FLOOD = 11;                // lights worked out in the shaders: ten street lamps, the police car, the barricade's own
const FEET = 7;                                           // figures the wet road may have to show
const FLICKER = 2;                                        // the lamp with the bad ballast (left, middle row)
const LANTERNS = [-3, -17, -31].flatMap(z => [-5.25, 7.3, z, 5.25, 7.3, z]);   // until the file says where they hang

export const yToZ = y => Z_FAR + Math.max(0, Math.min(1, y / 100)) * (Z_GATE - Z_FAR);

// ---------- the four times of day ----------
// Light is linear and may pass 1; `expose` brings it to the screen. [colour, strength] throughout.
//   sun: degrees right of the street's end and up; picture: the light its sky picture stands for (these, and low, mid, top
//   and glow, are the same numbers as in tools/arcade_models/stage_sky.py); key: the light that throws shadows, and from where
//   above/below: light from the sky and off the ground; air: haze [colour, towards the sun, starts at m, per m, thins per m up, share that does not]
//   lamps, flood, windows: how far they are switched on; wet: [film on the tarmac, how full the puddles are]
//   walls: how much the painted walls are lifted; paint: how bright the paint of cars and drums is; fill: light the zombies carry with them, so they read; rim: what catches their shoulders
const PHASES = {
  morning: {
    expose: 0.95, sun: [6.5, 8], picture: 2.4, low: [0xf4cd98, 0.98], mid: [0xbcc6cc, 0.70], top: [0x6f96ba, 0.52], glow: [0xffc27a, 1.7],
    key: [0xffc98a, 5.6, [0.40, 0.42, -0.66]], above: [0xa6bfe6, 2.5], below: [0x7d7264, 2.2], env: 0.95,
    air: [[0xcfcbc2, 0.70], [0xffbe74, 0.70], 30, 0.0040, 0.045, 0.40], lamps: 0, flood: 0, windows: 0.2, wet: [0.24, 0.32], rain: 0, walls: 1.9, paint: 0.95, fill: 0.32, rim: [0xffd3a0, 1.3],
  },
  midday: {
    expose: 0.95, sun: [70, 50], picture: 1.8, low: [0xd5e0e6, 0.95], mid: [0x93b9db, 0.78], top: [0x3c78b8, 0.58], glow: [0xfff6e0, 0.25],
    key: [0xfff2dc, 7.6, [0.44, 0.82, 0.42]], above: [0xc6dbf2, 3.9], below: [0x8d8474, 3.6], env: 1.1,
    air: [[0xb4cadd, 0.62], [0x000000, 0], 34, 0.0030, 0.02, 0.6], lamps: 0, flood: 0, windows: 0, wet: [0, 0.08], rain: 0, walls: 2.0, paint: 0.78, fill: 0.62, rim: [0xe8f1fb, 0.4],
  },
  evening: {
    expose: 1.0, sun: [-5.5, 5.6], picture: 2.4, low: [0xffa65a, 1.25], mid: [0xa88496, 0.56], top: [0x2f4472, 0.40], glow: [0xff9a48, 2.2],
    key: [0xff9148, 5.0, [-0.34, 0.36, -0.80]], above: [0x7c93d6, 2.7], below: [0x55505e, 1.7], env: 0.95,
    air: [[0x7c7494, 0.52], [0xff9a50, 0.72], 30, 0.0038, 0.04, 0.40], lamps: 0.7, flood: 0.35, windows: 0.8, wet: [0.40, 0.50], rain: 0, walls: 1.8, paint: 1, fill: 0.14, rim: [0xffa866, 1.8],
  },
  midnight: {
    expose: 1.1, sun: [-6.5, 9.5], picture: 0.9, low: [0x33475f, 0.62], mid: [0x1b2a44, 0.60], top: [0x0a1224, 0.60], glow: [0x9fbce4, 0.16],
    key: [0x9dbcec, 1.0, [-0.30, 0.62, -0.72]], above: [0x5470a0, 0.75], below: [0x22262f, 0.60], env: 0.7,
    air: [[0x2b4058, 0.85], [0x5c7ca6, 0.18], 26, 0.0100, 0.05, 0.35], lamps: 1, flood: 1, windows: 1, wet: [1, 0.95], rain: 1, walls: 1.3, paint: 1, fill: 0.04, rim: [0x9fc0ee, 1.1],
  },
};
const LAMP_COLOUR = 0xffa348, FLOOD_COLOUR = 0xfff0d6, BEACON_COLOUR = 0x2f6bff;

// ---------- small pictures made here ----------
// Cloudy noise that repeats without a seam: red and green two different fields, blue a fine one, alpha white.
function noiseTexture(THREE, S = 256) {
  let seed = 77;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const field = (first, octaves) => {
    const out = new Float32Array(S * S);
    for (let o = 0, amp = 1; o < octaves; o++, amp *= 0.55) {
      const n = first << o, grid = Float32Array.from({ length: n * n }, rnd);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const gx = x / S * n, gy = y / S * n, x0 = gx | 0, y0 = gy | 0, fx = gx - x0, fy = gy - y0;
        const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy), x1 = (x0 + 1) % n, y1 = (y0 + 1) % n;
        out[y * S + x] += amp * ((grid[y0 * n + x0] * (1 - sx) + grid[y0 * n + x1] * sx) * (1 - sy) + (grid[y1 * n + x0] * (1 - sx) + grid[y1 * n + x1] * sx) * sy);
      }
    }
    let lo = 1e9, hi = -1e9;
    for (const v of out) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return out.map(v => (v - lo) / (hi - lo));
  };
  const a = field(4, 6), b = field(5, 6), c = field(32, 3), data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) data.set([a[i] * 255, b[i] * 255, c[i] * 255, 255], i * 4);
  const t = new THREE.DataTexture(data, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = t.needsUpdate = true;
  return t;
}

// ---------- shader parts every surface of the street shares ----------
const SHARED = `
  uniform mat4 sgCamera; uniform vec4 sgLampAt[ ${LAMPS} ]; uniform vec4 sgLampColour[ ${LAMPS} ]; uniform vec3 sgUp; uniform int sgFirst;
  uniform vec4 sgAirShape; uniform vec3 sgAirColour, sgAirSun, sgSunAt, sgRound[ 6 ];
  // The street lamps, the beacon and the floodlight, by plain cosine and distance: a dozen of three's own lights would be
  // too many for a phone. By day the street lamps are skipped.
  vec3 sgLamps( vec3 p, vec3 n, float wrap ) {
    vec3 sum = vec3( 0.0 );
    for ( int i = sgFirst; i < ${LAMPS}; i ++ ) {
      vec3 d = sgLampAt[ i ].xyz - p;
      float q = dot( d, d ), near = 1.0 - q * 0.0015 * sgLampColour[ i ].w;      // a street lamp reaches 26 m, and the rest need no sums
      if ( near <= 0.0 ) continue;
      vec3 l = d * inversesqrt( q );
      float below = mix( 1.0, smoothstep( 0.05, 0.75, dot( l, sgUp ) ), sgLampColour[ i ].w );
      sum += sgLampColour[ i ].rgb * max( ( dot( n, l ) + wrap ) / ( 1.0 + wrap ), 0.0 ) * below * near / ( 1.0 + q * sgLampAt[ i ].w );
    }
    return sum;
  }
  // The light from all round, as it would fall on the six sides of a box: a lookup in three's own blurred sky costs ten times
  // this, and brick, tarmac and cloth look the same without. n is in the world's own directions.
  vec3 sgAround( vec3 n ) {
    vec3 s = n * n;
    return s.x * ( n.x > 0.0 ? sgRound[ 0 ] : sgRound[ 1 ] ) + s.y * ( n.y > 0.0 ? sgRound[ 2 ] : sgRound[ 3 ] ) + s.z * ( n.z > 0.0 ? sgRound[ 4 ] : sgRound[ 5 ] );
  }
  // Haze: none before sgAirShape.x metres, so it never lies over the zombies; thicker near the ground; brighter towards the sun.
  vec3 sgAir( vec3 c, vec3 p ) {
    float d = length( p ), y = ( sgCamera * vec4( p, 1.0 ) ).y;
    float f = 1.0 - exp( - max( d - sgAirShape.x, 0.0 ) * sgAirShape.y );
    f *= mix( 1.0, exp( - max( y, 0.0 ) * sgAirShape.z ), 1.0 - sgAirShape.w );
    return mix( c, sgAirColour + sgAirSun * pow( max( dot( p / d, sgSunAt ), 0.0 ), 12.0 ), f );
  }
`;

const GROUND = `
  uniform sampler2D sgMirror, sgNoise; uniform vec4 sgMirrorLens; uniform vec2 sgWet; uniform float sgTime, sgRain; uniform vec4 sgFeet[ ${FEET} ];
  // What the wet road shows of the street above it: a still picture of it taken from under the road, smeared the way rough
  // tarmac smears, clear in the puddles. The zombies are not in that picture: they stand in it as dark shapes, worked out here.
  vec3 sgReflection( vec3 at, vec2 stir, float rough ) {
    float far = ${EYE[2].toFixed(1)} - at.z;
    vec2 uv = vec2( 0.5 + 0.5 * at.x / far / sgMirrorLens.x, ( ( at.y + ${EYE[1].toFixed(1)} ) / far - sgMirrorLens.y ) / ( sgMirrorLens.z - sgMirrorLens.y ) );
    uv += stir;
    float spread = rough * 0.16;
    vec3 sum = textureLod( sgMirror, uv, rough * 4.0 ).rgb * 0.34;
    sum += textureLod( sgMirror, uv + vec2( stir.y, spread * 0.45 ), rough * 5.0 ).rgb * 0.26;
    sum += textureLod( sgMirror, uv + vec2( - stir.x, spread ), rough * 5.0 ).rgb * 0.18;
    sum += textureLod( sgMirror, uv - vec2( stir.x, spread * 0.5 ), rough * 5.0 ).rgb * 0.22;
    float dark = 0.0, soft = 0.12 + rough * 0.5;
    for ( int i = 0; i < ${FEET}; i ++ ) {
      vec4 f = sgFeet[ i ];                                  // x, z, half its width, its height
      float back = at.z - f.y, k = back / far;
      float inside = smoothstep( f.z + soft * 0.5, f.z - soft * 0.5, abs( ( at.x + stir.x * 9.0 ) * ( 1.0 + k ) - f.x ) );
      if ( f.w > 0.01 ) dark = max( dark, inside * smoothstep( - 0.05, 0.10, back ) * smoothstep( f.w, f.w * ( 0.9 - rough * 0.4 ), ${EYE[1].toFixed(1)} * k ) );
    }
    return sum * ( 1.0 - 0.82 * dark );
  }
  // The long bright streaks lamps leave on wet tarmac
  vec3 sgGlints( vec3 p, vec3 n, float rough ) {
    vec3 sum = vec3( 0.0 ), v = normalize( - p ), back = reflect( - v, n );
    float a = rough * rough, a2 = a * a;
    for ( int i = sgFirst; i < ${LAMPS - 1}; i ++ ) {
      vec3 d = sgLampAt[ i ].xyz - p;
      float q = dot( d, d ), along = dot( back, d );
      if ( along < 0.0 || along * along < 0.42 * q ) continue;             // too far from where this bit of road looks
      vec3 l = d * inversesqrt( q ), h = normalize( l + v );
      float nh = saturate( dot( n, h ) ), t = nh * nh * ( a2 - 1.0 ) + 1.0;
      sum += sgLampColour[ i ].rgb * ( a2 * a2 / ( t * t ) ) * ( 0.03 + 0.97 * pow( 1.0 - saturate( dot( v, h ) ), 5.0 ) ) * saturate( dot( n, l ) * 4.0 ) / ( 1.0 + q * sgLampAt[ i ].w * 0.35 );
    }
    return sum * 3.2;
  }
`;

// A shadow does not need a figure's ten thousand triangles: its points are gathered on a coarse grid (a hand's width) and what
// collapses is left out. Only the list of triangles is new; the points and the bones that move them stay the model's own.
const coarse = new WeakMap();                              // geometry -> its short list
export function plainShadow(THREE, mesh, cells = 38) {
  const g = mesh.geometry, at = g?.attributes.position, full = g?.index;
  if (!at || !full || full.count < 9000) return;
  if (!coarse.has(g)) {
    if (!g.boundingBox) g.computeBoundingBox();
    const { min, max } = g.boundingBox, cell = Math.max(max.x - min.x, max.y - min.y, max.z - min.z) / cells;
    const first = new Map(), stands = new Uint32Array(at.count), out = [], seen = new Set();
    for (let i = 0; i < at.count; i++) {
      const k = (Math.floor((at.getX(i) - min.x) / cell) * 1024 + Math.floor((at.getY(i) - min.y) / cell)) * 1024 + Math.floor((at.getZ(i) - min.z) / cell);
      if (!first.has(k)) first.set(k, i);
      stands[i] = first.get(k);
    }
    for (let i = 0; i < full.count; i += 3) {
      const a = stands[full.getX(i)], b = stands[full.getX(i + 1)], c = stands[full.getX(i + 2)];
      if (a === b || b === c || a === c) continue;
      const [p, q, r] = [a, b, c].sort((x, y) => x - y), key = (p * 65536 + q) * 65536 + r;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(a, b, c);
    }
    coarse.set(g, new THREE.BufferAttribute(at.count > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
  }
  const short = coarse.get(g);
  mesh.onBeforeShadow = () => { g.index = short; };
  mesh.onAfterShadow = () => { g.index = full; };
}

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createSiegeStreet({ THREE, renderer, scene, camera, still = false }) {
  const noise = noiseTexture(THREE);
  const view = { width: 1, height: 1, focal: 1, tanX: 0.4, axis: 0.5 };
  let phase = 'morning', P = PHASES.morning, time = 0, stale = true, gone = false;
  const colour = (hex, strength = 1) => new THREE.Color(hex).multiplyScalar(strength);
  const vec = a => new THREE.Vector3(...a);

  // ---------- the lens ----------
  // `top` and `bottom` are the pixels the game's own bars cover: the picture is composed for the clear part between them
  // and simply carries on beneath. The horizon sits a little above the middle of that; tall screens get more sky, and short
  // ones (a small phone, a phone on its side) give some of it up for bigger zombies.
  function frame(width, height, top = 0, bottom = 0) {
    const clear = Math.max(height * 0.4, height - top - bottom);
    const focal = Math.min(clear / 2 / LENS * (1 + 0.1 * smooth(320, 220, clear)), width / 2 / NARROW);
    const spare = Math.max(0, clear - 2 * LENS * focal);
    const wide = width / 2 / focal;
    if (Math.abs(wide - view.tanX) > 1e-3) stale = true;              // the road's mirror picture is as wide as the view
    Object.assign(view, { width, height, focal, tanX: wide, axis: height - bottom - LENS * focal - spare * 0.25 });
    drops.geometry.instanceCount = Math.max(900, Math.min(DROPS, Math.round(width * clear * 0.0052)));
    lens(0);
  }
  function lens(kick) {
    const f = view.focal / (1 + kick * 0.022), near = 0.5, far = 420;
    camera.near = near; camera.far = far;
    camera.projectionMatrix.makePerspective(-view.width / 2 / f * near, view.width / 2 / f * near, view.axis / f * near, -(view.height - view.axis) / f * near, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  const ahead = new THREE.Vector3();
  function aim(dx = 0, dy = 0) {
    camera.position.set(EYE[0] + dx, EYE[1] + dy, EYE[2]);
    camera.lookAt(ahead.set(0, EYE[1] - PITCH * 40, EYE[2] - 40));
  }

  // A lane's place across the road. Everyone who is on the street is in the picture, however narrow it is, and nobody
  // walks through the police car: so the lanes draw together as they near the barricade.
  function laneToX(lane, z, girth = 0.75) {
    const n = ((lane + 0.5) / 6 * 2 - 1) * 1.2;
    const seen = view.tanX * (EYE[2] - z) * 0.9 - girth;
    const right = Math.min(5.2, seen), left = Math.min(4.9 - 1.3 * smooth(-2.5, -7.5, z), seen);
    return (right - left) / 2 + n * (right + left) / 2;
  }

  // ---------- light ----------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x555555, 1);
  const key = new THREE.DirectionalLight(0xffffff, 1);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.035;
  scene.add(hemi, key, key.target);

  // The shadow map is fitted round the street itself, whatever the hour.
  function fitShadow() {
    const dir = vec(P.key[2]).normalize(), c = key.shadow.camera;
    key.target.position.set(0, 0, -14);
    key.position.copy(key.target.position).addScaledVector(dir, 60);
    c.position.copy(key.position);
    c.lookAt(key.target.position);
    c.updateMatrixWorld();
    const toLight = c.matrixWorld.clone().invert(), box = new THREE.Box3(), p = new THREE.Vector3();
    for (const x of [-9.4, 9.4]) for (const y of [0, 7]) for (const z of [-46, 11]) box.expandByPoint(p.set(x, y, z).applyMatrix4(toLight));
    Object.assign(c, { left: box.min.x, right: box.max.x, bottom: box.min.y, top: box.max.y, near: 1, far: -box.min.z + 6 });
    c.updateProjectionMatrix();
  }

  const lampWorld = Array.from({ length: LAMPS }, () => new THREE.Vector4(0, -50, 0, 1));    // place, and how fast it falls off
  const u = {
    sgCamera: { value: new THREE.Matrix4() },
    sgLampAt: { value: lampWorld.map(v => v.clone()) },
    sgLampColour: { value: lampWorld.map(() => new THREE.Vector4()) },
    sgUp: { value: new THREE.Vector3() }, sgSunAt: { value: new THREE.Vector3() },
    sgAirShape: { value: new THREE.Vector4() }, sgAirColour: { value: colour(0) }, sgAirSun: { value: colour(0) },
    sgMirror: { value: null }, sgMirrorLens: { value: new THREE.Vector4(0.4, -0.03, 0.62, 0) }, sgNoise: { value: noise },
    sgWet: { value: new THREE.Vector2() }, sgTime: { value: 0 }, sgRain: { value: 0 },
    sgRound: { value: Array.from({ length: 6 }, () => colour(0)) }, sgWalls: { value: 1 }, sgRim: { value: colour(0) }, sgFill: { value: 0 }, sgFrost: { value: 0 }, sgFirst: { value: 0 },
    sgBack: { value: new THREE.Vector3() }, sgFeet: { value: Array.from({ length: FEET }, () => new THREE.Vector4(0, 0, 1, 0)) },
  };
  const sunWorld = new THREE.Vector3(0, 1, 0), backWorld = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();
  // The shared numbers are kept as the camera sees them: call before drawing with another camera.
  function seenBy(cam) {
    cam.updateMatrixWorld();
    const m = cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    u.sgCamera.value.copy(cam.matrixWorld);
    u.sgUp.value.set(0, 1, 0).transformDirection(m);
    u.sgSunAt.value.copy(sunWorld).transformDirection(m);
    u.sgBack.value.copy(backWorld).transformDirection(m);
    lampWorld.forEach((w, i) => { tmp.set(w.x, w.y, w.z).applyMatrix4(m); u.sgLampAt.value[i].set(tmp.x, tmp.y, tmp.z, w.w); });
  }

  // ---------- surfaces ----------
  const dressed = new Map();                               // material -> what it is
  // Gives one of three's standard materials the street's lamps and haze. kind: street, props, gate, lit, ground, zombie
  function dress(mat, kind) {
    if (dressed.has(mat)) return mat;
    dressed.set(mat, kind);
    if (kind === 'props') { mat.envMap = sheen; mat.envMapIntensity = ENV.props * P.env; }      // only paint and glass mirror the sky
    if (kind === 'lit') mat.toneMapped = true;
    mat.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, u);
      const add = (chunk, code) => { shader.fragmentShader = shader.fragmentShader.replace(`#include <${chunk}>`, `#include <${chunk}>\n${code}`); };
      add('common', SHARED + (kind === 'ground' ? GROUND : '') + (kind === 'street' ? 'uniform float sgWalls;' : '') + (kind === 'zombie' ? 'uniform vec3 sgRim, sgBack; uniform float sgFill, sgFrost;' : ''));
      if (kind === 'street') add('map_fragment', `diffuseColor.rgb *= sgWalls${mat.aoMap ? ' * texture2D( aoMap, vAoMapUv ).rgb' : ''};`);
      if (kind === 'ground' && mat.aoMap) {
        add('map_fragment', `
          vec3 sgAt = ( sgCamera * vec4( - vViewPosition, 1.0 ) ).xyz;
          vec2 sgGrime = texture2D( aoMap, vAoMapUv ).rg;                 // red: grime and shadow; green: where water lies
          float sgSoft = ( texture2D( sgNoise, sgAt.xz * 0.21 ).b - 0.5 ) * 0.22 + ( texture2D( sgNoise, sgAt.xz * 1.63 ).b - 0.5 ) * 0.30;   // stones stand out of the shallows
          float sgNear = smoothstep( - 34.0, - 20.0, sgAt.z );                 // up the hill the road is wet, without puddles
          float sgPool = smoothstep( 0.95 - sgWet.y * 0.62, 1.17 - sgWet.y * 0.62, sgGrime.g + sgSoft ) * sgNear;
          float sgDamp = max( smoothstep( 0.55 - sgWet.y * 0.6, 1.05 - sgWet.y * 0.6, sgGrime.g + sgSoft ) * 0.8 * sgNear, sgWet.x );
          diffuseColor.rgb *= sgGrime.r * mix( 2.5, 0.9, max( sgDamp, sgPool ) );`);
        add('roughnessmap_fragment', 'roughnessFactor = mix( mix( roughnessFactor, 0.42, sgDamp ), 0.08, sgPool );');
        add('normal_fragment_maps', `
          vec3 sgBump = inverseTransformDirection( normal, viewMatrix );
          normal = normalize( mix( normal, nonPerturbedNormal, sgPool * 0.92 ) );`);
        add('lights_fragment_end', 'reflectedLight.directSpecular += sgGlints( - vViewPosition, normal, mix( 0.31, 0.15 + 0.11 * sgRain, sgPool ) ) * sgDamp * sgFlat * sgGrime.r;');
        add('emissivemap_fragment', `
          float sgGraze = pow( 1.0 - saturate( dot( normalize( vViewPosition ), nonPerturbedNormal ) ), 4.0 );
          float sgFlat = smoothstep( 0.5, 0.15, abs( sgAt.y ) ) * smoothstep( 9.6, 8.6, abs( sgAt.x ) );
          float sgShine = sgFlat * max( sgPool * ( 0.10 + 0.07 * sgRain + 0.62 * sgGraze ), sgDamp * ( 0.03 + 0.56 * sgGraze ) );
          vec2 sgStir = sgBump.xz * mix( 0.030, 0.0, sgPool );
          vec2 sgRing = texture2D( sgNoise, sgAt.xz * 0.9 + sgTime * vec2( 0.31, 0.17 ) ).bg - texture2D( sgNoise, sgAt.xz * 1.1 - sgTime * vec2( 0.23, 0.29 ) ).bg;
          sgStir += sgRing * sgPool * ( 0.003 + 0.020 * sgRain );
          totalEmissiveRadiance += sgReflection( sgAt, sgStir, mix( 0.62, 0.06 + 0.20 * sgRain, sgPool ) ) * sgShine;
          float sgUnder = 0.0;
          for ( int i = 0; i < ${FEET}; i ++ ) { vec2 q = ( sgAt.xz - sgFeet[ i ].xy ) / ( sgFeet[ i ].z * vec2( 1.5, 1.1 ) ); sgUnder = max( sgUnder, step( 0.01, sgFeet[ i ].w ) - 0.4 * dot( q, q ) ); }
          sgUnder *= sgUnder;
          diffuseColor.rgb *= ( 1.0 - 0.7 * sgShine ) * ( 1.0 - 0.62 * sgUnder );`);
      }
      if (kind === 'zombie') {
        // frozen: rime over all of them, thickest where it would settle
        add('normal_fragment_maps', `
          float sgRime = sgFrost * clamp( 0.40 + 0.45 * dot( normal, sgUp ), 0.12, 0.80 );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.17, 0.31, 0.42 ) + 0.5 * diffuseColor.rgb, sgRime );
          roughnessFactor = mix( roughnessFactor, 0.35, sgRime );`);
        add('emissivemap_fragment', `
          float sgEdge = 1.0 - saturate( dot( normalize( vViewPosition ), normal ) );
          totalEmissiveRadiance += diffuseColor.rgb * sgFill + ( 0.15 + diffuseColor.rgb ) * sgRim * smoothstep( 0.05, 0.85, dot( normal, sgBack ) ) * pow( sgEdge, 2.0 );`);
      }
      if (ENV[kind] && kind !== 'props') add('lights_fragment_end', `reflectedLight.indirectDiffuse += sgAround( inverseTransformDirection( normal, viewMatrix ) ) * ${ENV[kind].toFixed(2)} * material.diffuseColor;`);
      add('lights_fragment_end', `reflectedLight.directDiffuse += sgLamps( - vViewPosition, normal, ${kind === 'zombie' ? '0.35' : '0.0'} ) * material.diffuseColor;`);
      add('opaque_fragment', 'gl_FragColor.rgb = sgAir( gl_FragColor.rgb, - vViewPosition );');
    };
    mat.customProgramCacheKey = () => `siege-${kind}-${mat.aoMap ? 1 : 0}`;
    return mat;
  }
  const undress = mat => dressed.delete(mat);
  let sheen = null;                                        // the sky as paint and glass mirror it
  const ENV = { street: 0.55, props: 0.9, gate: 0.6, ground: 0.35, lit: 0, zombie: 0.75 };

  // ---------- the sky ----------
  // A dome with a rendered panorama of the hour round the end of the street (tools/arcade_models/stage_sky.py), over the same
  // gradient the panorama was painted on; until the picture has come, or if it never does, the gradient is the sky.
  const skyU = {
    top: { value: colour(0) }, mid: { value: colour(0) }, low: { value: colour(0) }, glow: { value: colour(0) },
    sun: { value: sunWorld }, picture: { value: noise }, gain: { value: 0 }, drift: { value: 0 },
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyU, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 vDir; void main() { vDir = position; vec4 p = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 ); gl_Position = p.xyww; }`,
    fragmentShader: `
      varying vec3 vDir; uniform vec3 top, mid, low, glow, sun; uniform float gain, drift; uniform sampler2D picture;
      void main() {
        vec3 d = normalize( vDir );
        float up = degrees( asin( clamp( d.y, - 1.0, 1.0 ) ) ), across = degrees( atan( d.x, - d.z ) ) + drift;
        vec3 c = mix( low, mid, smoothstep( - 2.0, 11.0, up ) );
        c = mix( c, top, smoothstep( 6.0, 40.0, up ) );
        float s = max( dot( d, sun ), 0.0 );
        c += glow * ( 0.22 * pow( s, 9.0 ) * ( 0.35 + 0.65 * exp( - max( up, 0.0 ) / 9.0 ) ) + 0.30 * pow( s, 70.0 ) );
        float inside = step( 0.001, gain ) * smoothstep( 48.0, 42.0, abs( across ) ) * smoothstep( ${SKY_HIGH.toFixed(1)}, 31.0, up ) * smoothstep( ${SKY_LOW.toFixed(1)}, 0.0, up );
        c = mix( c, texture2D( picture, vec2( across / 96.0 + 0.5, ( up - ( ${SKY_LOW.toFixed(1)} ) ) / ${(SKY_HIGH - SKY_LOW).toFixed(1)} ) ).rgb * gain, inside );
        gl_FragColor = vec4( c, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), skyMat);
  dome.frustumCulled = false;
  dome.renderOrder = 10;                                   // after the houses, so only the open sky is worked out
  scene.add(dome);
  const skies = {}, loader = new THREE.TextureLoader();
  function skyPicture(name) {                              // fetched once, a phase ahead of need
    if (skies[name]) return;
    skies[name] = { map: null };
    loader.loadAsync(`${SKIES}${name}.webp`).then(t => {
      if (gone) { t.dispose(); return; }
      t.colorSpace = THREE.SRGBColorSpace;
      t.generateMipmaps = false;
      t.minFilter = THREE.LinearFilter;
      skies[name].map = t;
      envs[name]?.dispose();
      delete envs[name];
      if (name === phase) setPhase(phase);
    }).catch(() => { /* the gradient stays */ });
  }

  // What shines back from glass, paint and wet stone: the same sky with dark house fronts round it, once for each hour.
  const pmrem = new THREE.PMREMGenerator(renderer), envs = {};
  function environment() {
    if (envs[phase]) return envs[phase];
    const s = new THREE.Scene(), g = new THREE.SphereGeometry(20, 24, 12);
    s.add(new THREE.Mesh(g, skyMat));
    const wall = new THREE.MeshBasicMaterial({ color: colour(...P.low).multiplyScalar(0.16), side: THREE.DoubleSide });
    const floor = new THREE.MeshBasicMaterial({ color: colour(P.below[0], P.below[1] * 0.12), side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(36, 7), wall);
      w.position.set(side * 8, 0, 0);
      w.rotation.y = Math.PI / 2;
      s.add(w);
    }
    const f = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), floor);
    f.position.y = -3;
    f.rotation.x = -Math.PI / 2;
    s.add(f);
    const rt = pmrem.fromScene(s, 0.02, 0.1, 100);
    envs[phase] = rt.texture;
    for (const o of [wall, floor, g]) o.dispose();
    return rt.texture;
  }

  // The same sky, walls and road as six plain colours (sgAround), added up over directions spread evenly all round
  function surround() {
    const sums = u.sgRound.value, whole = new Float32Array(6), d = new THREE.Vector3(), c = new THREE.Color(), N = 900;
    for (const s of sums) s.setRGB(0, 0, 0);
    for (let i = 0; i < N; i++) {
      const y = 1 - 2 * (i + 0.5) / N, r = Math.sqrt(1 - y * y), turn = i * 2.39996323;
      d.set(Math.cos(turn) * r, y, Math.sin(turn) * r);
      const up = Math.asin(y) * 180 / Math.PI, wall = 8 / Math.max(1e-4, Math.abs(d.x));
      if (y < 0 && 3 / -y < wall) c.copy(colour(P.below[0], P.below[1] * 0.12));
      else if (Math.abs(y * wall) < 3.5 && Math.abs(d.z * wall) < 18) c.copy(colour(...P.low)).multiplyScalar(0.16);
      else {
        const s = Math.max(d.dot(sunWorld), 0);
        c.copy(skyU.low.value).lerp(skyU.mid.value, smooth(-2, 11, up)).lerp(skyU.top.value, smooth(6, 40, up));
        c.add(skyU.glow.value.clone().multiplyScalar(0.22 * s ** 9 * (0.35 + 0.65 * Math.exp(-Math.max(up, 0) / 9)) + 0.30 * s ** 70));
      }
      [d.x, -d.x, d.y, -d.y, d.z, -d.z].forEach((k, side) => { if (k > 0) { sums[side].r += c.r * k; sums[side].g += c.g * k; sums[side].b += c.b * k; whole[side] += k; } });
    }
    sums.forEach((s, side) => s.multiplyScalar(1.16 * P.env / whole[side]));      // a touch over, for the gleam that brick gives back
  }

  // ---------- the wet road's mirror ----------
  const mirror = new THREE.WebGLRenderTarget(512, 384, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const under = new THREE.PerspectiveCamera();
  under.matrixAutoUpdate = true;
  u.sgMirror.value = mirror.texture;
  const hidden = [];                                       // what must not be in the picture: the road itself, rain, the barricade
  function reflect() {
    stale = false;
    const lensOf = u.sgMirrorLens.value.set(Math.min(1.1, view.tanX * 1.06), -0.02, 0.62, 0), n = 0.5;
    under.position.set(EYE[0], -EYE[1], EYE[2]);
    under.near = n; under.far = 420;
    under.projectionMatrix.makePerspective(-lensOf.x * n, lensOf.x * n, lensOf.z * n, lensOf.y * n, n, 420);
    under.projectionMatrixInverse.copy(under.projectionMatrix).invert();
    // a still picture: whoever is walking about must not be in it (sgReflection mirrors them by sgFeet)
    const away = [...hidden, ...scene.children.filter(o => o.userData.walks)], was = away.map(o => o.visible);
    for (const o of away) o.visible = false;
    seenBy(under);
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(mirror);
    renderer.clear();
    renderer.render(scene, under);
    renderer.setRenderTarget(target);
    away.forEach((o, i) => { o.visible = was[i]; });
  }

  // ---------- light in the damp air: a halo round each lantern, and the cone under it ----------
  const airU = { time: { value: 0 }, power: { value: 0 }, bad: { value: 1 }, tint: { value: colour(LAMP_COLOUR) } };
  const airMat = new THREE.ShaderMaterial({
    uniforms: airU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute vec4 spot; attribute float flick; varying vec2 vUv; varying float vWhat, vGlow; uniform float bad;
      void main() {
        vUv = uv; vWhat = spot.w; vGlow = mix( 1.0, bad, flick );
        vec4 p = viewMatrix * vec4( spot.xyz, 1.0 );
        p.xy += position.xy;
        gl_Position = projectionMatrix * p;
        vGlow *= 1.0 / ( 1.0 + dot( p.xyz, p.xyz ) * 0.0003 );
      }`,
    fragmentShader: `varying vec2 vUv; varying float vWhat, vGlow; uniform float power; uniform vec3 tint;
      void main() {
        float a;
        if ( vWhat < 0.5 ) { float r = length( vUv * 2.0 - 1.0 ); a = pow( max( 1.0 - r, 0.0 ), 3.0 ) * 0.85 + exp( - r * r * 90.0 ) * 1.6; }
        else { float v = 1.0 - vUv.y, x = ( vUv.x * 2.0 - 1.0 ) / ( 0.10 + 0.90 * v ); a = exp( - x * x * 3.2 ) * pow( 1.0 - v, 1.6 ) * 0.13 * smoothstep( 0.0, 0.05, v ) * step( abs( x ), 1.6 ); }
        gl_FragColor = vec4( tint * a * vGlow * power, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  let air = null;
  function hang(lanterns) {                                // puts the lamps where the file says they are
    const pos = [], uv = [], spot = [], flick = [], idx = [];
    for (let i = 0; i < 10; i++) {
      const at = lanterns.slice(i * 3, i * 3 + 3);
      if (at.length < 3) { lampWorld[i].set(0, -50, 0, 1); continue; }
      lampWorld[i].set(at[0], at[1] - 0.1, at[2], 0.055);
      for (const [w, y0, y1, what] of [[1.5, -1.5, 1.5, 0], [3.6, -at[1] + 0.2, 0.1, 1]]) {
        const n = pos.length / 3;
        pos.push(-w, y0, 0, w, y0, 0, w, y1, 0, -w, y1, 0);
        uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        for (let k = 0; k < 4; k++) { spot.push(at[0], at[1], at[2], what); flick.push(i === FLICKER ? 1 : 0); }
        idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('spot', new THREE.Float32BufferAttribute(spot, 4));
    g.setAttribute('flick', new THREE.Float32BufferAttribute(flick, 1));
    g.setIndex(idx);
    if (air) { air.geometry.dispose(); air.geometry = g; return; }
    air = new THREE.Mesh(g, airMat);
    air.frustumCulled = false;
    air.renderOrder = 20;
    scene.add(air);
  }

  // ---------- rain ----------
  // Each drop is a fine streak a hand or two long, blown the same way as its neighbours, thinner and fainter the farther off
  // it is, and bright only where a lamp catches it. The whole fall is worked out on the graphics card.
  const DROPS = 3200, SPLASHES = 260;                      // the most there are: a small picture gets fewer
  const rainU = { time: { value: 0 }, screen: { value: new THREE.Vector2(1, 1) }, tanX: { value: 0.4 }, wind: { value: 0.20 }, plain: { value: colour(0) }, lamp: { value: colour(0) }, at: { value: lampWorld }, flood: { value: 0 } };
  const RAIN_LIGHT = `uniform vec3 plain, lamp; uniform vec4 at[ ${LAMPS} ]; uniform float flood;
    vec3 caught( vec3 p ) {
      vec3 c = plain;
      for ( int i = 0; i < 6; i ++ ) { vec3 d = at[ i ].xyz - p; c += lamp * smoothstep( - 0.1, 0.6, d.y * inversesqrt( dot( d, d ) ) ) / ( 1.0 + dot( d, d ) * 0.22 ); }
      return c + vec3( 1.0, 0.95, 0.86 ) * flood * smoothstep( 9.0, 2.0, abs( p.z - 1.0 ) ) * smoothstep( 7.0, 2.0, p.y );
    }`;
  const seeds = (n, k) => { let s = 9001 + k; return Float32Array.from({ length: n * 4 }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }); };
  const instanced = (n, k) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds(n, k), 4));
    g.instanceCount = n;
    return g;
  };
  const wetMat = (vertexShader, fragmentShader) => new THREE.ShaderMaterial({ uniforms: rainU, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const drops = new THREE.Mesh(instanced(DROPS, 1), wetMat(`
    attribute vec4 seed; uniform float time, tanX, wind; uniform vec2 screen; varying vec3 vColour; varying vec2 vAt;
    ${RAIN_LIGHT}
    void main() {
      float z = mix( 12.5, - 26.0, pow( seed.z, 0.72 ) ), away = ${EYE[2].toFixed(1)} - z;
      float high = 13.0, fall = 9.0 + 4.0 * seed.w;
      float y = mod( seed.y * high - time * fall, high ) - 0.2;
      float gust = wind * ( 1.0 + 0.25 * sin( time * 0.6 + z * 0.1 ) );
      vec3 foot = vec3( ( seed.x * 2.0 - 1.0 ) * ( tanX * away * 1.1 + 1.5 ) + y * gust, y, z );
      vec3 head = foot + vec3( gust, 1.0, 0.0 ) * ( 0.26 + 0.34 * seed.w );
      vec4 a = projectionMatrix * viewMatrix * vec4( foot, 1.0 ), b = projectionMatrix * viewMatrix * vec4( head, 1.0 );
      vec2 along = normalize( ( b.xy / b.w - a.xy / a.w ) * screen + 1e-5 );
      float fine = clamp( screen.y * 0.0075 / away, 0.25, 1.3 ), px = max( fine, 0.95 );     // half its width; under a pixel it gets fainter, not thinner
      vec4 p = mix( a, b, position.y );
      p.xy += vec2( along.y, - along.x ) * position.x * px / screen * 2.0 * p.w;
      gl_Position = p;
      vAt = position.xy;
      vColour = caught( foot ) * ( 0.25 + 0.75 * seed.w * seed.w ) * smoothstep( 3.0, 9.0, away ) * ( fine / px );
    }`, `
    varying vec3 vColour; varying vec2 vAt;
    void main() {
      float a = max( 1.0 - vAt.x * vAt.x, 0.0 ) * smoothstep( 0.0, 0.3, vAt.y ) * smoothstep( 1.0, 0.3, vAt.y );
      gl_FragColor = vec4( vColour * a, 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`));
  const splashes = new THREE.Mesh(instanced(SPLASHES, 2), wetMat(`
    attribute vec4 seed; uniform float time, tanX; uniform vec2 screen; varying vec3 vColour; varying vec2 vAt; varying float vAge;
    ${RAIN_LIGHT}
    void main() {
      float beat = time * ( 2.6 + seed.w ) + seed.x * 17.0, turn = floor( beat );
      vAge = fract( beat );
      vec2 h = fract( sin( vec2( turn * 12.9898 + seed.x * 78.233, turn * 39.346 + seed.y * 11.135 ) ) * 43758.5453 );
      float z = mix( 7.0, - 15.0, pow( h.y, 0.8 ) ), away = ${EYE[2].toFixed(1)} - z;
      vec3 at0 = vec3( ( h.x * 2.0 - 1.0 ) * min( 6.3, tanX * away ), 0.0, z );
      vec4 p = viewMatrix * vec4( at0, 1.0 );
      float big = 0.045 + 0.055 * seed.z;
      p.xy += position.xy * vec2( big, big * 1.5 );
      gl_Position = projectionMatrix * p;
      vAt = position.xy;
      vColour = caught( at0 + vec3( 0.0, 0.1, 0.0 ) ) * ( 1.0 - vAge * vAge ) * 0.75;
    }`, `
    varying vec3 vColour; varying vec2 vAt; varying float vAge;
    void main() {
      // the ring spreading flat on the water, and the bead thrown straight up out of it
      float r = length( vec2( vAt.x, ( vAt.y - 0.16 ) * 5.5 ) ), wide = 0.25 + 0.65 * vAge;
      float ring = smoothstep( 0.22, 0.0, abs( r - wide ) ) * ( 1.0 - vAge );
      float top = 0.16 + 3.0 * vAge * ( 1.0 - vAge );
      float bead = smoothstep( 0.13, 0.0, abs( vAt.x ) ) * smoothstep( top, top - 0.30, vAt.y ) * smoothstep( 0.10, 0.20, vAt.y ) * step( vAge, 0.75 );
      gl_FragColor = vec4( vColour * ( ring * 0.55 + bead * 0.8 ), 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`));
  for (const o of [drops, splashes]) { o.frustumCulled = false; o.visible = false; o.renderOrder = 30; scene.add(o); hidden.push(o); }

  // ---------- hits, blasts and breakage ----------
  // Everything that lasts a moment, in one draw: a grain knows where and when it began and how it flies, and the graphics card
  // does the rest. what: 0 a drop or a splinter, 1 a spark, 2 a puff of dust (2.2 smoke, which hangs about), 3 flame.
  const GRAINS = 320;
  const grainU = { time: { value: 0 }, noise: { value: noise }, light: { value: colour(0) } };
  const grainGeo = new THREE.InstancedBufferGeometry(), grain = {};
  grainGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  grainGeo.setIndex([0, 1, 2, 0, 2, 3]);
  for (const k of ['start', 'push', 'look', 'size']) {
    grain[k] = new THREE.InstancedBufferAttribute(new Float32Array(GRAINS * 4).fill(k === 'start' ? -99 : 1), 4);
    grain[k].setUsage(THREE.DynamicDrawUsage);
    grainGeo.setAttribute(k, grain[k]);
  }
  grainGeo.instanceCount = GRAINS;
  const grains = new THREE.Mesh(grainGeo, new THREE.ShaderMaterial({
    uniforms: grainU, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,      // light adds, dust covers
    vertexShader: `attribute vec4 start, push, look, size; uniform float time; varying vec2 vAt; varying vec4 vLook; varying vec2 vLife;
      void main() {
        float t = time - start.w, drag = look.w > 1.5 ? 2.6 : 0.6, keep = exp( - drag * max( t, 0.0 ) );
        vAt = position.xy; vLook = look; vLife = vec2( t / push.w, size.w );
        if ( vLife.x < 0.0 || vLife.x >= 1.0 ) { gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 ); return; }
        vec3 v = push.xyz * keep + vec3( 0.0, size.z * t, 0.0 );
        vec3 p = start.xyz + push.xyz * ( 1.0 - keep ) / drag + vec3( 0.0, size.z * t * t * 0.5, 0.0 );
        p.y = max( p.y, 0.02 );
        float s = mix( size.x, size.y, sqrt( vLife.x ) );
        vec4 c = viewMatrix * vec4( p, 1.0 );
        if ( look.w < 1.5 ) {                                  // drawn out along its way
          vec4 d = viewMatrix * vec4( v, 0.0 );
          vec2 along = normalize( d.xy + 1e-4 );
          c.xy += along * position.y * ( s + length( d.xy ) * ( look.w > 0.5 ? 0.022 : 0.008 ) ) + vec2( along.y, - along.x ) * position.x * s;
        } else {
          float a = size.w * 6.28 + ( size.w - 0.5 ) * 1.6 * t;
          c.xy += mat2( cos( a ), sin( a ), - sin( a ), cos( a ) ) * position.xy * s;
          c.z += s * 0.6;                                      // in front of what it comes out of
        }
        gl_Position = projectionMatrix * c;
      }`,
    fragmentShader: `uniform sampler2D noise; uniform vec3 light; varying vec2 vAt; varying vec4 vLook; varying vec2 vLife;
      void main() {
        float r = length( vAt ), left = 1.0 - vLife.x, what = vLook.w, a, rim = smoothstep( 1.0, 0.65, r );
        float n = texture2D( noise, vAt * 0.17 + vLife.y * vec2( 7.3, 3.1 ) - vec2( 0.0, vLife.x * 0.06 ) ).r - 0.5, fine = texture2D( noise, vAt * 0.43 - vLife.y * vec2( 3.7, 9.1 ) ).g - 0.5;
        if ( what < 0.5 ) { a = smoothstep( 1.0, 0.6, r ) * smoothstep( 0.0, 0.25, left ); gl_FragColor = vec4( vLook.rgb * light * a, a ); }
        else if ( what < 1.5 ) { a = exp( - vAt.x * vAt.x * 5.0 ) * smoothstep( 1.0, 0.1, abs( vAt.y ) ) * left; gl_FragColor = vec4( vLook.rgb * a * 7.0, a * 0.2 ); }
        else if ( what < 2.5 ) {
          a = rim * smoothstep( 1.0, 0.2, r + ( n + 0.6 * fine ) * 1.1 ) * min( vLife.x * 14.0, 1.0 ) * ( what > 2.1 ? smoothstep( 0.0, 0.8, left ) * 0.72 : left * sqrt( left ) * 0.62 );
          gl_FragColor = vec4( vLook.rgb * light * ( 1.0 + 1.7 * fine + 0.6 * n ) * a, a );
        } else {
          n += 0.7 * fine;
          float k = rim * smoothstep( 1.0, 0.0, r + n * 1.3 ), heat = k * mix( 0.25, 1.25, left );
          a = smoothstep( 0.0, 0.45, k ) * smoothstep( 0.0, 0.4, left ) * 0.94;                         // it covers more than it adds, so many at once stay fire
          gl_FragColor = vec4( ( heat * vec3( 1.7, 0.42, 0.06 ) + heat * heat * heat * vec3( 2.1, 1.45, 0.50 ) ) * a, a );
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  grains.frustumCulled = grains.visible = false;
  grains.renderOrder = 28;
  scene.add(grains);
  hidden.push(grains);
  let nextGrain = 0, busyUntil = 0;
  const any = (a, b) => a + Math.random() * (b - a);
  // n grains from [x, y, z] (each up to `about` metres off); go: how fast outwards; up: [least, most]; after: seconds to wait
  function throwOut(n, what, hex, [x, y, z], { about = 0.1, go = 3, least = 0.35, up = [1, 4], fall = -13, from = 0.03, to = from, life = [0.3, 0.6], after = 0, towards = 0 }) {
    const c = new THREE.Color(hex);
    for (let i = 0; i < n; i++) {
      const at = nextGrain, turn = Math.random() * 6.283, speed = go * any(least, 1), lasts = any(...life), shade = any(0.75, 1.2);
      nextGrain = (nextGrain + 1) % GRAINS;
      grain.start.setXYZW(at, x + any(-about, about), y + any(-about, about), z + any(-about, about), time + after + any(0, 0.03));
      grain.push.setXYZW(at, Math.cos(turn) * speed, any(...up), Math.sin(turn) * speed + towards, lasts);
      grain.look.setXYZW(at, c.r * shade, c.g * shade, c.b * shade, what);
      grain.size.setXYZW(at, from * shade, to * shade, fall, Math.random());
      busyUntil = Math.max(busyUntil, time + after + lasts + 0.05);
    }
    for (const a of Object.values(grain)) a.needsUpdate = true;
    grains.visible = true;
  }
  const DUST = 0x6e6558, BLOOD = 0x3f0f0c, SMOKE = 0x35302b;
  const happen = still ? { dart() {}, hit() {}, fall() {}, blast() {}, breach() {} } : {
    // the dart itself: one thin streak from beside the player to where it lands
    dart(x, y, z, bright) {
      const lasts = 0.09, from = [0.9, 3.6, 13.6], at = nextGrain, c = new THREE.Color(bright ? 0xffd890 : 0xffe9c8).multiplyScalar(bright ? 0.5 : 0.28);
      nextGrain = (nextGrain + 1) % GRAINS;
      grain.start.setXYZW(at, ...from, time);
      grain.push.setXYZW(at, (x - from[0]) / lasts, (y - from[1]) / lasts, (z - from[2]) / lasts, lasts);
      grain.look.setXYZW(at, c.r, c.g, c.b, 1);
      grain.size.setXYZW(at, 0.02, 0.02, 0, 0);
      busyUntil = Math.max(busyUntil, time + 0.2);
      for (const a of Object.values(grain)) a.needsUpdate = true;
      grains.visible = true;
    },
    hit(x, y, z, bright) {
      const p = [x, y, z + 0.25];
      throwOut(bright ? 4 : 3, 2, DUST, p, { go: 0.9, up: [0.1, 0.9], fall: 0.4, from: 0.14, to: bright ? 0.8 : 0.55, life: [0.35, 0.6], after: 0.07 });
      throwOut(bright ? 16 : 10, 0, BLOOD, p, { go: 2.8, up: [0.6, 3.4], from: 0.028, to: 0.014, life: [0.35, 0.65], after: 0.07, towards: 0.8 });
      if (bright) throwOut(12, 1, 0xffc060, p, { go: 5, up: [0, 5], from: 0.016, life: [0.18, 0.4], after: 0.07 });
    },
    fall(x, z) {
      throwOut(5, 2, DUST, [x, 1.3, z], { about: 0.4, go: 1.3, up: [0.1, 1.0], fall: 0.3, from: 0.3, to: 1.1, life: [0.5, 0.9], after: 0.07 });
      throwOut(16, 0, BLOOD, [x, 1.5, z], { about: 0.25, go: 3.2, up: [0.8, 4.2], from: 0.032, to: 0.016, life: [0.4, 0.75], after: 0.07 });
      throwOut(7, 2, DUST, [x, 0.1, z], { about: 0.6, go: 1.6, up: [0.0, 0.3], fall: 0.1, from: 0.25, to: 1.1, life: [0.5, 0.9], after: 0.75 });      // when it meets the road
    },
    blast(x, z, big = 1) {
      const p = [x, 0.8, z];
      if (nextGrain + 110 * big > GRAINS) nextGrain = 0;     // they are drawn in this order: the fire in front of its own smoke
      throwOut(Math.round(12 * big), 2, DUST, [x, 0.15, z], { about: 0.5, go: 11, up: [0, 0.4], fall: 0.2, from: 0.4, to: 1.5, life: [0.5, 0.9] });     // the ring along the ground
      throwOut(Math.round(16 * big), 2.2, SMOKE, [x, 1.5, z], { about: 0.7, go: 2.6, least: 0.1, up: [2.5, 7], fall: 0.8, from: 0.6, to: 2.3, life: [1.2, 2.4], after: 0.24 });
      throwOut(Math.round(20 * big), 3, 0xffffff, p, { about: 0.4, go: 5, least: 0, up: [0.5, 6.5], fall: 1.5, from: 0.45, to: 1.7, life: [0.3, 0.8] });
      throwOut(Math.round(8 * big), 3, 0xffffff, [x, 1.1, z], { about: 0.5, go: 1.6, least: 0, up: [0.8, 3.4], fall: 1.2, from: 0.5, to: 1.5, life: [0.45, 0.85] });   // its heart
      throwOut(Math.round(30 * big), 1, 0xff9a3c, p, { about: 0.3, go: 13, up: [2, 11], fall: -11, from: 0.024, to: 0.012, life: [0.4, 1.0] });
      throwOut(Math.round(9 * big), 0, 0x2b211d, p, { about: 0.3, go: 8, up: [3, 10], fall: -14, from: 0.05, to: 0.045, life: [0.7, 1.2] });
    },
    breach(x, z, through) {
      throwOut(16, 0, 0x8a6a44, [x, 1.3, z + 0.7], { about: 0.5, go: 3.4, up: [1.5, 5.5], from: 0.05, to: 0.045, life: [0.5, 0.9], towards: 2.2 });
      throwOut(5, 2, DUST, [x, 1.1, z + 0.7], { about: 0.5, go: 1.4, up: [0.2, 1.2], fall: 0.2, from: 0.3, to: 1.1, life: [0.5, 0.9] });
      if (through) throwOut(8, 0, BLOOD, [x, 1.4, z + 0.7], { go: 2.5, up: [1, 3.5], from: 0.03, to: 0.015, life: [0.4, 0.7] });
    },
  };

  // ---------- the parts of the model ----------
  const boards = [0, 1, 2, 3].map(() => { const g = new THREE.Group(); g.visible = false; scene.add(g); return g; });
  const loose = { barrel: new THREE.Group(), helicopter: new THREE.Group(), rotor: new THREE.Group() };
  loose.helicopter.add(loose.rotor);
  for (const g of [loose.barrel, loose.helicopter]) { g.visible = false; scene.add(g); hidden.push(g); }
  for (const g of boards) hidden.push(g);
  // Its blades turn too fast to see: two faint discs, over the cabin and at the tail, with the ghosts of the blades going round.
  const bladeU = { turn: { value: 0 }, tint: { value: colour(0) } };
  const blades = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: bladeU, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vAt; void main() { vAt = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }',
    fragmentShader: `varying vec2 vAt; uniform float turn; uniform vec3 tint;
      void main() {
        float r = length( vAt ), k = sin( 2.0 * ( atan( vAt.y, vAt.x ) - turn ) ) * r * 5.0, tip = smoothstep( 0.93, 0.95, r );
        float a = smoothstep( 1.0, 0.985, r ) * smoothstep( 0.08, 0.16, r ) * ( 0.13 + 0.34 * exp( - k * k ) + 0.05 * tip );
        gl_FragColor = vec4( mix( tint, vec3( 0.42, 0.33, 0.10 ) * ( 0.2 + tint * 8.0 ), tip * 0.6 ), a );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  {
    const R = 4.9, r = 0.85, y = 1.84, corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    blades.geometry.setAttribute('position', new THREE.Float32BufferAttribute([...corners.flatMap(([a, b]) => [a * R, y, b * R]), ...corners.flatMap(([a, b]) => [0.24, 1.55 + a * r, -6.35 + b * r])], 3));
    blades.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([...corners, ...corners].flat(), 2));
    blades.geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
    blades.frustumCulled = false;
    blades.renderOrder = 15;
    loose.helicopter.add(blades);
  }
  // And its searchlight, looking for the way in: the beam in the wet air and the patch it makes on the road. Only in the dark.
  const beamU = { from: { value: new THREE.Vector3() }, to: { value: new THREE.Vector3() }, tint: { value: colour(0) } };
  const beam = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: beamU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform vec3 from, to; varying vec3 vAt;
      void main() {
        vAt = position;                                        // across, along, and which: the beam or its patch
        vec4 a = viewMatrix * vec4( from, 1.0 ), b = viewMatrix * vec4( to, 1.0 ), p = mix( a, b, position.y );
        vec2 along = normalize( a.xy / a.z - b.xy / b.z + 1e-5 );
        p.xy += vec2( along.y, - along.x ) * position.x * mix( 0.14, 1.9, position.y );
        if ( position.z > 0.5 ) p = viewMatrix * vec4( to + vec3( position.x * 2.0, 0.04, ( position.y * 2.0 - 1.0 ) * - 2.6 ), 1.0 );
        gl_Position = projectionMatrix * p;
      }`,
    fragmentShader: `uniform vec3 tint; varying vec3 vAt;
      void main() {
        float e = max( 1.0 - vAt.x * vAt.x, 0.0 ), r = length( vec2( vAt.x, vAt.y * 2.0 - 1.0 ) );
        float a = vAt.z > 0.5 ? smoothstep( 1.0, 0.0, r ) * smoothstep( 1.0, 0.7, r ) * 0.17 : e * e * ( pow( 1.0 - vAt.y, 1.6 ) * 0.26 + 0.02 * smoothstep( 1.0, 0.8, vAt.y ) );
        gl_FragColor = vec4( tint * a, 1.0 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  beam.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 1].flatMap(k => [-1, 0, k, 1, 0, k, 1, 1, k, -1, 1, k]), 3));
  beam.geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  beam.frustumCulled = beam.visible = false;
  beam.renderOrder = 25;
  scene.add(beam);
  hidden.push(beam);
  const lit = { steady: [], bad: [] }, beacons = [];
  let modelled = false, spare = null;

  // If the file does not come, plain shapes hold the place: road, pavements, lamps and boards that still show the gate's strength.
  function standIn() {
    if (modelled || spare) return;
    spare = new THREE.Group();
    const plain = (hex, rough = 0.9) => dress(new THREE.MeshStandardMaterial({ color: hex, roughness: rough }), 'props');
    const put = (parent, geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.receiveShadow = m.castShadow = true; parent.add(m); return m; };
    put(spare, new THREE.BoxGeometry(12.8, 0.1, 110), plain(0x232528, 0.7), 0, -0.05, -35).castShadow = false;
    const pave = plain(0x55575a), brick = plain(0x4b2f28), wood = plain(0x523924), steel = plain(0x3a4042, 0.5);
    for (const side of [-1, 1]) {
      put(spare, new THREE.BoxGeometry(20, 0.3, 110), pave, side * 16.4, 0, -35);
      for (let z = 6, i = 0; z > -60; z -= 5.2, i++) put(spare, new THREE.BoxGeometry(8, 6 + (i * 7 % 5) * 0.8, 5.1), brick, side * 13.2, 3, z);
    }
    for (let i = 0; i < LANTERNS.length; i += 3) {
      const [x, y, z] = LANTERNS.slice(i, i + 3), side = Math.sign(x);
      put(spare, new THREE.CylinderGeometry(0.06, 0.09, y, 8), steel, side * 7.1, y / 2, z);
      put(spare, new THREE.BoxGeometry(1.9, 0.08, 0.08), steel, side * 6.2, y, z);
    }
    put(spare, new THREE.BoxGeometry(20, 0.92, 0.6), pave, 0, 0.46, 8.1);
    put(loose.barrel, new THREE.CylinderGeometry(0.42, 0.42, 1.25, 16), plain(0x8e1f16, 0.5), 0, 0.63, 0);
    boards.forEach((row, i) => { put(row, new THREE.BoxGeometry(17, 0.23, 0.06), wood, 0, 1.28 + i * 0.277, 7.5).rotation.z = (i % 2 ? -1 : 1) * 0.008; });
    scene.add(spare);
    stale = true;
  }

  function useModels(gltf) {
    const parts = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse(o => { if (o.isMesh) parts.push(o); });
    if (!parts.some(o => o.name === 'ground')) { standIn(); return; }
    modelled = true;
    if (spare) { scene.remove(spare); for (const g of [...boards, loose.barrel]) g.clear(); spare = null; }
    for (const o of parts) {
      const kind = o.material.name, board = /^board_([1-4])$/.exec(o.name);
      if (kind === 'shade') {                              // the houses' plain shapes: they throw the shadow the houses themselves do not
        o.material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
        o.castShadow = true;
        o.renderOrder = -1;
        scene.attach(o);
        continue;
      }
      if (o.name === 'lit_flicker') { o.material = o.material.clone(); lit.bad.push(o.material); } else if (kind === 'lit' && !lit.steady.includes(o.material)) lit.steady.push(o.material);
      if (/^beacon/.test(o.name)) {
        o.material = new THREE.MeshStandardMaterial({ color: 0x0d2f8f, roughness: 0.18, emissive: BEACON_COLOUR, emissiveIntensity: 0 });
        beacons.push(o);
      }
      dress(o.material, /^beacon/.test(o.name) ? 'props' : kind);
      o.receiveShadow = kind !== 'lit';
      o.castShadow = kind === 'props' || kind === 'gate';
      if (o.castShadow) o.material.shadowSide = THREE.DoubleSide;     // faces the camera cannot see are not in the file
      if (loose[o.name]) loose[o.name].add(o);             // these keep the file's own scale and offset inside a group the game moves
      else if (board) boards[board[1] - 1].attach(o);
      else scene.attach(o);
      if (kind === 'ground' || kind === 'gate') hidden.push(o);
      if (o.userData.lanterns) hang(o.userData.lanterns);
      if (o.name === 'police') lampWorld[BEACON].copy(new THREE.Vector4(-6.3, 2.3, -8.7, 0.05));
    }
    loose.rotor.position.y = 1.82;
    setPhase(phase);
  }

  // ---------- the hour ----------
  function setPhase(name) {
    phase = name in PHASES ? name : 'morning';
    P = PHASES[phase];
    renderer.toneMappingExposure = P.expose;
    key.color.set(P.key[0]); key.intensity = P.key[1];
    hemi.color.set(P.above[0]).multiplyScalar(P.above[1]); hemi.groundColor.set(P.below[0]).multiplyScalar(P.below[1]);
    fitShadow();
    for (const k of ['top', 'mid', 'low', 'glow']) skyU[k].value.copy(colour(...P[k]));
    const [across, up] = P.sun.map(d => d * Math.PI / 180), after = Object.keys(PHASES);
    sunWorld.set(Math.sin(across) * Math.cos(up), Math.sin(up), -Math.cos(across) * Math.cos(up));
    backWorld.set(P.key[2][0], 0.62, -0.62).normalize();
    skyPicture(phase); skyPicture(after[(after.indexOf(phase) + 1) % 4]);
    const map = skies[phase].map;
    skyU.picture.value = map ?? noise; skyU.gain.value = map ? P.picture : 0;
    u.sgAirColour.value.copy(colour(...P.air[0])); u.sgAirSun.value.copy(colour(...P.air[1]));
    u.sgAirShape.value.set(P.air[2], P.air[3], P.air[4], P.air[5]);
    u.sgWet.value.set(...P.wet); u.sgRain.value = P.rain;
    u.sgWalls.value = P.walls;
    u.sgRim.value.set(P.rim[0]).multiplyScalar(P.rim[1]);
    u.sgFill.value = P.fill;
    u.sgFirst.value = P.lamps ? 0 : BEACON;
    airU.power.value = P.lamps * 0.75;
    rainU.plain.value.copy(colour(0x9fb4cc, 0.26 * P.rain));
    rainU.lamp.value.copy(colour(LAMP_COLOUR, P.lamps * 2.6));
    rainU.flood.value = P.flood * 0.16;
    drops.visible = splashes.visible = P.rain > 0 && !still;
    lampWorld[FLOOD].set(0.6, 5.6, 13.2, 0.012);
    beamU.tint.value.copy(colour(0xe6eefc, P.lamps));
    grainU.light.value.copy(colour(P.above[0], P.above[1] * 0.26)).add(colour(P.key[0], P.key[1] * 0.07)).add(colour(LAMP_COLOUR, P.lamps * 0.22));
    bladeU.tint.value.copy(colour(...P.mid)).multiplyScalar(0.18);
    lights(1);
    sheen = environment();
    surround();
    for (const [m, kind] of dressed) if (kind === 'props') {
      m.envMap = sheen; m.envMapIntensity = ENV.props * P.env;
      if (m.map) m.color.setScalar(P.paint);                         // the white car would burn out at noon
    }
    stale = true;
  }
  const lampRgb = colour(LAMP_COLOUR), floodRgb = colour(FLOOD_COLOUR), beaconRgb = colour(BEACON_COLOUR);
  function lights(bad, pulse = 0) {
    const c = u.sgLampColour.value;
    for (let i = 0; i < 10; i++) { const k = P.lamps * 2.6 * (i === FLICKER ? bad : 1); c[i].set(lampRgb.r * k, lampRgb.g * k, lampRgb.b * k, 1); }
    c[BEACON].set(beaconRgb.r * pulse, beaconRgb.g * pulse, beaconRgb.b * pulse, 0);
    c[FLOOD].set(floodRgb.r * P.flood * 3.0, floodRgb.g * P.flood * 3.0, floodRgb.b * P.flood * 3.0, 0);
    airU.bad.value = bad;
    for (const m of lit.steady) m.emissiveIntensity = P.windows * 1.5;
    for (const m of lit.bad) m.emissiveIntensity = P.windows * 1.5 * bad;
    for (const m of [...lit.steady, ...lit.bad]) m.color.setScalar(0.12 + 0.2 * P.windows);
  }

  // ---------- every frame ----------
  function update(dt) {
    if (!still) time += dt;
    u.sgTime.value = rainU.time.value = grainU.time.value = time;
    u.sgFrost.value += (frost - u.sgFrost.value) * Math.min(1, dt * 5);
    if (grains.visible && time > busyUntil) grains.visible = false;
    skyU.drift.value = Math.sin(time * 0.0025) * 4;            // the clouds move, slowly
    // the bad lamp stutters now and then; the police car's two lenses take turns, two flashes each
    const bad = P.lamps && !still ? (Math.sin(time * 3.1) > 0.90 ? 0.25 + 0.5 * Math.abs(Math.sin(time * 41)) : 0.94 + 0.06 * Math.sin(time * 19)) : 1;
    const beat = time * 1.7 % 1, side = beat < 0.5 ? 0 : 1, blink = still ? 0.4 : Math.max(0, Math.sin((beat % 0.5) * 2 * Math.PI * 2)) ** 2;
    const strength = phase === 'midday' ? 0.5 : 1;
    beacons.forEach((o, i) => { o.material.emissiveIntensity = 0.12 + (i === side ? 7 * blink * strength : 0); });
    lampWorld[BEACON].x = -6.3 + (side ? 0.3 : -0.3);
    lights(bad, (phase === 'midday' ? 0.8 : phase === 'morning' ? 1.6 : 5.0) * blink);
    if (loose.helicopter.visible) {
      const h = loose.helicopter;
      loose.rotor.rotation.y += dt * 24;
      bladeU.turn.value = still ? 0.4 : time * 5.3;
      h.position.set(Math.sin(time * 0.62) * 1.5 - 0.6, 7.9 + Math.sin(time * 1.7) * 0.2, -18);       // over the lamps, under the game's own bar
      h.rotation.set(0.10, 0.42 + Math.sin(time * 0.31) * 0.12, -Math.cos(time * 0.62) * 0.07);
      h.updateMatrixWorld();
      beamU.from.value.set(0, -0.98, 1.56).applyMatrix4(h.matrixWorld);
      beamU.to.value.set(Math.sin(time * 0.43) * 3.6, 0, -4 + Math.cos(time * 0.31) * 3.5);
    }
    beam.visible = loose.helicopter.visible && P.lamps > 0;
    if (stale) reflect();
    dome.position.copy(camera.position);
    renderer.getDrawingBufferSize(rainU.screen.value);
    rainU.tanX.value = view.tanX;
    seenBy(camera);
  }

  let frost = 0;
  function freeze(on) { frost = on ? 1 : 0; if (still) u.sgFrost.value = frost; }

  // Where everyone stands: [x, z, half its width, its height] each. The road darkens under them and mirrors them.
  function stand(list) { u.sgFeet.value.forEach((f, i) => { if (list[i]) f.set(...list[i]); else f.w = 0; }); }

  hang(LANTERNS);
  setPhase('morning');
  // A phone may take the graphics chip away while another app is open. three.js brings everything back but what the chip drew
  // itself: the sheen and the road's mirror are drawn again.
  renderer.domElement.addEventListener('webglcontextrestored', () => { if (gone) return; for (const k of Object.keys(envs)) delete envs[k]; setPhase(phase); });

  return {
    file: STAGE_MODEL, view, frame, lens, aim, laneToX, yToZ, dress, undress, boards, barrel: loose.barrel, helicopter: loose.helicopter, useModels, standIn, setPhase, stand, freeze, happen, update,
    get stormy() { return P.rain > 0; },
    dispose() { gone = true; for (const t of [mirror, noise, pmrem, ...Object.values(envs), ...Object.values(skies).map(k => k.map)]) t?.dispose(); },
  };
}
