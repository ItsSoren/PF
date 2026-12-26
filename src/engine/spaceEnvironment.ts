import * as THREE from 'three';
import { type IntVec3 } from './coordinates';
import { hashIntegers, SeededRng } from './hash';
import type { SpaceTextureSet } from './textures';

export interface SpaceEnvironment {
  skyGroup: THREE.Group;
  dustLines: THREE.LineSegments;
  bakeIfNeeded: (renderer: THREE.WebGLRenderer) => void;
  invalidateSky: () => void;
  setHighQuality: (high: boolean, maxTextureSize?: number, low?: boolean) => void;
  setLowQuality: (low: boolean) => void;
  updateDust: (velocity: THREE.Vector3, dt: number, cruiseFactor: number) => void;
  setGalaxyOffset: (galaxy: IntVec3) => void;
  dispose: () => void;
}

const BAKE_QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const COSMIC_SKY_BAKE_FRAG = /* glsl */ `
uniform vec3 uSeedOff;
varying vec2 vUv;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.08 + vec3(11.3, -7.1, 5.7);
    a *= 0.5;
  }
  return v;
}

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += vnoise(p) * a;
    p = p * 2.09 + vec3(-6.4, 9.2, 4.1);
    a *= 0.5;
  }
  return v;
}

float ridgedFilament(vec3 p) {
  float v = 0.0;
  float a = 0.55;
  float norm = 0.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v += n * n * n * a;
    norm += a;
    p = p * 2.18 + vec3(-7.3, 10.9, -5.2);
    a *= 0.48;
  }
  return v / max(norm, 1e-4);
}

vec3 evalDistantGalaxy(vec3 dir, vec3 centerDir, vec3 axisHint, float scaleR, float tiltY, float rotAngle, vec3 coreCol, vec3 armCol, float noiseVal) {
  float dDot = dot(dir, centerDir);
  if (dDot < 0.86) return vec3(0.0);

  vec3 gU = normalize(cross(axisHint, centerDir));
  vec3 gV = cross(centerDir, gU);
  vec2 p0 = vec2(dot(dir, gU), dot(dir, gV)) / max(scaleR, 1e-4);

  float ca = cos(rotAngle);
  float sa = sin(rotAngle);
  vec2 p = vec2(p0.x * ca - p0.y * sa, (p0.x * sa + p0.y * ca) * tiltY);

  float r = length(p);
  if (r > 1.35) return vec3(0.0);

  float ang = atan(p.y, p.x);
  float spiral = 0.5 + 0.5 * cos(ang * 2.0 - log(max(r, 0.015)) * 4.4 + noiseVal * 1.1);
  float disk = exp(-r * r * 4.2);
  float core = exp(-r * r * 44.0);
  float halo = exp(-r * 2.6) * 0.22;

  return coreCol * (core * 1.15 + disk * 0.22) + armCol * (disk * pow(spiral, 1.55) * 0.68 + halo * 0.30);
}

void main() {
  float lon = (vUv.x - 0.5) * 6.28318530718;
  float latAngle = (vUv.y - 0.5) * 3.14159265359;
  float cosLat = cos(latAngle);
  vec3 dir = normalize(vec3(cosLat * cos(lon), sin(latAngle), cosLat * sin(lon)));

  // Orthonormal Milky Way galactic frame
  vec3 gUp = normalize(vec3(0.36, 0.88, -0.31));
  vec3 gCoreRaw = normalize(vec3(-0.70, 0.12, -0.70));
  vec3 gCore = normalize(gCoreRaw - gUp * dot(gCoreRaw, gUp));
  vec3 gRight = cross(gUp, gCore);

  vec3 gDir = vec3(dot(dir, gRight), dot(dir, gUp), dot(dir, gCore));
  float lat = abs(gDir.y);

  // Delicate wide glow + crisp narrow galactic plane
  float bandNarrow = exp(-lat * lat * 52.0);
  float bandMid = exp(-lat * lat * 16.0);
  float bandSoft = exp(-lat * lat * 4.5);

  // Smooth large-scale warp so galactic clouds and nebulae flow organically without grain
  vec3 warp = vec3(
    fbm3(gDir * 2.8 + uSeedOff),
    fbm3(gDir * 2.8 + uSeedOff + vec3(4.1, -2.7, 3.3)),
    fbm3(gDir * 2.8 + uSeedOff + vec3(-3.2, 5.1, -1.9))
  ) * 0.22;

  float macroCloud = fbm4(gDir * 3.2 + warp + uSeedOff);
  float midCloud = fbm4(gDir * 6.2 - warp * 1.1 + uSeedOff * 1.4);
  float softWisps = fbm3(gDir * 9.5 + warp * 1.4 - uSeedOff * 0.8) * 0.5 + 0.5;
  float dustNoise = fbm4(gDir * 7.8 + warp * 1.3 + uSeedOff * 1.7);

  // Gentle translucent dust lanes along the galactic plane (no noisy blotches or harsh rifts)
  float riftMask = smoothstep(0.44, 0.84, dustNoise * 0.72 + softWisps * 0.28);
  float dustExtinction = 1.0 - clamp(exp(-lat * lat * 120.0) * riftMask * 0.42, 0.0, 0.44);

  float bulge = pow(max(0.0, gDir.z), 4.6) * exp(-lat * lat * 16.0);
  float bulgeWide = pow(max(0.0, gDir.z), 2.1) * bandMid;

  // Deep clean indigo-obsidian cosmic background (zero noise grain, zero banding)
  vec3 col = vec3(0.022, 0.031, 0.057);

  // Soft layered Milky Way glow (smooth misty clouds, zero speckled noise)
  float cloudEnv = smoothstep(0.28, 0.86, macroCloud);
  float midEnv = smoothstep(0.30, 0.84, midCloud);
  vec3 armMist = vec3(0.032, 0.060, 0.132) * bandMid * (0.34 + 0.66 * cloudEnv);
  vec3 softVeil = vec3(0.015, 0.025, 0.056) * bandSoft * (0.28 + 0.72 * midEnv);
  vec3 coreGlow = vec3(0.28, 0.19, 0.105) * bulge + vec3(0.082, 0.078, 0.128) * bulgeWide;
  vec3 mistRibbon = mix(vec3(0.062, 0.118, 0.22), vec3(0.22, 0.155, 0.10), bulge * 0.75)
                  * bandNarrow * (0.45 * midEnv + 0.55 * softWisps * cloudEnv);
  vec3 starMist = mix(vec3(0.095, 0.142, 0.235), vec3(0.29, 0.22, 0.165), bulge * 0.72)
                * bandNarrow * (0.18 + 0.42 * cloudEnv);

  col += (armMist + softVeil + coreGlow + starMist + mistRibbon) * dustExtinction;

  // Soft, broad, dreamy emission nebulae (smooth fbm clouds + wide Gaussian envelopes)
  float veil1Dot = dot(dir, normalize(vec3(-0.56, 0.24, -0.79)));
  float veil1Env = exp(-(1.0 - max(veil1Dot, 0.0)) * 26.0) * smoothstep(0.76, 0.94, veil1Dot);
  float veil1Cloud = smoothstep(0.28, 0.88, macroCloud * 0.52 + midCloud * 0.48);
  col += mix(vec3(0.11, 0.038, 0.095), vec3(0.20, 0.10, 0.062), veil1Cloud) * veil1Env * (0.35 + 0.65 * veil1Cloud) * 0.62;

  float veil2Dot = dot(dir, normalize(vec3(0.68, -0.18, 0.71)));
  float veil2Env = exp(-(1.0 - max(veil2Dot, 0.0)) * 28.0) * smoothstep(0.78, 0.95, veil2Dot);
  float veil2Cloud = smoothstep(0.26, 0.88, midCloud * 0.58 + softWisps * 0.42);
  col += mix(vec3(0.022, 0.092, 0.165), vec3(0.065, 0.175, 0.23), veil2Cloud) * veil2Env * (0.35 + 0.65 * veil2Cloud) * 0.58;

  float veil3Dot = dot(dir, normalize(vec3(0.22, 0.64, -0.73)));
  float veil3Env = exp(-(1.0 - max(veil3Dot, 0.0)) * 32.0) * smoothstep(0.80, 0.95, veil3Dot);
  float veil3Cloud = smoothstep(0.30, 0.88, macroCloud * 0.46 + softWisps * 0.54);
  col += mix(vec3(0.068, 0.036, 0.135), vec3(0.145, 0.068, 0.125), veil3Cloud) * veil3Env * (0.35 + 0.65 * veil3Cloud) * 0.54;

  // Sample the fine dust just once when the sky atlas is baked. Direction-space
  // coordinates keep the filaments continuous across the panorama seam.
  float knots = vnoise(gDir*91.0 + warp*10.0 + uSeedOff);
  float density = 0.38*midCloud + 0.27*softWisps + 0.28*macroCloud + 0.07*knots;
  float spine = gDir.y + warp.x*1.35 + (dustNoise-0.46)*0.34;
  float stream = exp(-spine*spine*38.0);
  float filaments = smoothstep(0.39,0.68,density);
  vec3 gas = mix(vec3(0.085,0.155,0.26),vec3(0.226,0.146,0.312),smoothstep(0.3,0.64,macroCloud));
  col += gas*(0.24+stream*0.86+veil1Env*0.64+veil3Env*0.52)*filaments;
  col += vec3(0.21,0.24,0.29)*stream*filaments*filaments;
  col *= 1.0 - 0.68*stream*smoothstep(0.45,0.64,dustNoise+knots*0.065);

  // Distant spiral & edge-on galaxies (deep-field cosmic depth)
  col += evalDistantGalaxy(dir, normalize(vec3(0.42, 0.72, 0.55)), vec3(1.0, 0.0, 0.0), 0.056, 2.35, 0.48, vec3(0.95, 0.80, 0.58), vec3(0.42, 0.64, 0.96), midCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.74, -0.52, 0.42)), vec3(0.0, 1.0, 0.0), 0.040, 1.75, -0.62, vec3(0.92, 0.76, 0.52), vec3(0.55, 0.72, 0.98), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.28, -0.78, -0.56)), vec3(0.0, 0.0, 1.0), 0.032, 2.90, 1.05, vec3(0.95, 0.84, 0.68), vec3(0.68, 0.56, 0.90), midCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(0.84, 0.36, -0.40)), vec3(0.0, 1.0, 0.0), 0.028, 1.35, 0.15, vec3(0.96, 0.86, 0.72), vec3(0.75, 0.82, 0.95), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.46, 0.68, 0.56)), vec3(1.0, 0.0, 0.0), 0.026, 2.15, -1.12, vec3(0.90, 0.74, 0.56), vec3(0.46, 0.68, 0.94), softWisps);
  col += evalDistantGalaxy(dir, normalize(vec3(0.18, -0.44, 0.88)), vec3(1.0, 0.0, 0.0), 0.036, 3.80, 0.32, vec3(0.98, 0.84, 0.60), vec3(0.58, 0.74, 0.96), midCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.90, 0.28, -0.34)), vec3(0.0, 1.0, 0.0), 0.024, 1.65, 0.86, vec3(0.94, 0.78, 0.54), vec3(0.72, 0.54, 0.92), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(0.58, -0.70, -0.42)), vec3(0.0, 0.0, 1.0), 0.027, 3.10, -0.45, vec3(0.96, 0.88, 0.72), vec3(0.44, 0.78, 0.92), softWisps);

  // Convert sRGB-authored nebula/Milky Way palette to calibrated linear HDR and pack gamma-2.0 to avoid 8-bit dark banding
  vec3 linCol = pow(max(col, vec3(0.0)), vec3(2.2)) * 1.18;
  vec3 packed = sqrt(clamp(linCol * 0.25, 0.0, 1.0));
  packed += (hash31(dir * 513.7 + uSeedOff) - 0.5) * (0.6 / 255.0);

  gl_FragColor = vec4(clamp(packed, 0.0, 1.0), 1.0);
}
`;

const COSMIC_SKY_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

// Ultra-lightweight 1-texture lookup per sky pixel (zero per-frame noise loops -> huge mobile battery/heat savings!)
const COSMIC_SKY_SAMPLE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uSkyMap;
varying vec3 vDir;

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vDir);
  float u = atan(d.z, d.x) * 0.159154943 + 0.5;
  float v = asin(clamp(d.y, -1.0, 1.0)) * 0.318309886 + 0.5;
  vec3 packed = texture2D(uSkyMap, vec2(u, v)).rgb;
  vec3 col = packed * packed * 4.0;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Creates the permanent deep-space Milky Way, nebula & distant galaxies skybox dome
 * baked once into a GPU equirectangular texture (zero runtime noise ALU cost -> stays cool on mobile!)
 * plus floating-origin velocity dust streaks around the ship.
 */
export function buildSpaceEnvironment(
  seed: number,
  _textures: SpaceTextureSet,
  isMobile: boolean,
): SpaceEnvironment {
  const skyGroup = new THREE.Group();
  skyGroup.name = 'SkyInfiniteGroup';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const skyRng = new SeededRng(hashIntegers(seed, 901));
  const initialSeedOff = new THREE.Vector3(
    skyRng.range(4, 24),
    skyRng.range(4, 24),
    skyRng.range(4, 24),
  );

  // Offscreen GPU skybox baker (runs once at boot, on extragalactic jumps, or quality tier change)
  const makeSkyTarget = (w: number, h: number) =>
    new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });

  let bakeW = isMobile ? 1024 : 2048;
  let bakeH = isMobile ? 512 : 1024;
  let skyTarget = makeSkyTarget(bakeW, bakeH);

  const bakeQuadGeo = trackGeo(new THREE.PlaneGeometry(2, 2));
  const bakeMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: BAKE_QUAD_VERT,
      fragmentShader: COSMIC_SKY_BAKE_FRAG,
      uniforms: {
        uSeedOff: { value: initialSeedOff.clone() },
      },
      depthTest: false,
      depthWrite: false,
    }),
  );
  const bakeScene = new THREE.Scene();
  bakeScene.add(new THREE.Mesh(bakeQuadGeo, bakeMat));
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let dirtyBake = true;

  // Runtime sky dome (1 fast texture sample per pixel)
  const domeGeo = trackGeo(new THREE.SphereGeometry(1.85e8, 22, 14));
  const domeMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: COSMIC_SKY_VERT,
      fragmentShader: COSMIC_SKY_SAMPLE_FRAG,
      uniforms: {
        uSkyMap: { value: skyTarget.texture },
      },
      side: THREE.BackSide,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    }),
  );
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  domeMesh.renderOrder = -1000;
  domeMesh.frustumCulled = false;
  skyGroup.add(domeMesh);

  // Subtle floating-origin space dust streaks around spacecraft (suppressed during Boost)
  const dustCount = isMobile ? 96 : 320;
  const dustBox = 240;
  const dustRng = new SeededRng(hashIntegers(seed, 4201));
  const dustBase = new Float32Array(dustCount * 3);
  const dustVerts = new Float32Array(dustCount * 2 * 3);
  const dustCols = new Float32Array(dustCount * 2 * 3);

  for (let i = 0; i < dustCount; i++) {
    const px = dustRng.range(-dustBox, dustBox);
    const py = dustRng.range(-dustBox, dustBox);
    const pz = dustRng.range(-dustBox, dustBox);
    dustBase[i * 3] = px;
    dustBase[i * 3 + 1] = py;
    dustBase[i * 3 + 2] = pz;

    const shade = dustRng.range(0.28, 0.72);
    dustCols[i * 6] = 0.72 * shade;
    dustCols[i * 6 + 1] = 0.84 * shade;
    dustCols[i * 6 + 2] = 0.96 * shade;
    dustCols[i * 6 + 3] = 0.16 * shade;
    dustCols[i * 6 + 4] = 0.28 * shade;
    dustCols[i * 6 + 5] = 0.42 * shade;
  }

  const dustGeo = trackGeo(new THREE.BufferGeometry());
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustVerts, 3));
  dustGeo.setAttribute('color', new THREE.BufferAttribute(dustCols, 3));
  const dustMat = trackMat(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    }),
  );
  const dustLines = new THREE.LineSegments(dustGeo, dustMat);
  dustLines.frustumCulled = false;
  skyGroup.add(dustLines);

  let lowQuality = isMobile;

  const bakeIfNeeded = (renderer: THREE.WebGLRenderer) => {
    if (!dirtyBake) return;
    dirtyBake = false;
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.setRenderTarget(skyTarget);
    renderer.autoClear = true;
    renderer.render(bakeScene, bakeCam);
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  };

  const updateDust = (velocity: THREE.Vector3, dt: number, cruiseFactor: number) => {
    const speed = velocity.length();
    if (lowQuality || speed < 4 || cruiseFactor > 0.35) {
      dustLines.visible = false;
      return;
    }
    dustLines.visible = true;
    const posAttr = dustGeo.attributes.position as THREE.BufferAttribute;
    const invSpeed = 1 / speed;
    const dirX = velocity.x * invSpeed;
    const dirY = velocity.y * invSpeed;
    const dirZ = velocity.z * invSpeed;
    const streakLen = Math.min(20, 0.3 + speed * 0.045);

    const span = dustBox * 2;
    const dx = velocity.x * dt;
    const dy = velocity.y * dt;
    const dz = velocity.z * dt;

    for (let i = 0; i < dustCount; i++) {
      const base = i * 3;
      let x = dustBase[base] - dx;
      let y = dustBase[base + 1] - dy;
      let z = dustBase[base + 2] - dz;
      if (x > dustBox) x -= span;
      else if (x < -dustBox) x += span;
      if (y > dustBox) y -= span;
      else if (y < -dustBox) y += span;
      if (z > dustBox) z -= span;
      else if (z < -dustBox) z += span;
      dustBase[base] = x;
      dustBase[base + 1] = y;
      dustBase[base + 2] = z;

      const idx = i * 2;
      posAttr.setXYZ(idx, x, y, z);
      posAttr.setXYZ(idx + 1, x - dirX * streakLen, y - dirY * streakLen, z - dirZ * streakLen);
    }
    posAttr.needsUpdate = true;
    dustMat.opacity = Math.min(0.4, (speed / 240) * 0.3) * (1 - cruiseFactor * 0.85);
  };

  const setGalaxyOffset = (galaxy: IntVec3) => {
    const gSeed = hashIntegers(seed, galaxy.x, galaxy.y, galaxy.z, 901);
    const rng = new SeededRng(gSeed);
    bakeMat.uniforms.uSeedOff.value.set(
      rng.range(4, 24),
      rng.range(4, 24),
      rng.range(4, 24),
    );
    dirtyBake = true;
  };

  const setHighQuality = (_high: boolean, maxTextureSize = 2048, low = false) => {
    const capW = Math.min(2048, Math.max(1024, maxTextureSize));
    const nextW = low ? 1024 : capW;
    const nextH = nextW >> 1;
    if (nextW === bakeW && nextH === bakeH) return;
    bakeW = nextW;
    bakeH = nextH;
    const prev = skyTarget;
    skyTarget = makeSkyTarget(bakeW, bakeH);
    domeMat.uniforms.uSkyMap.value = skyTarget.texture;
    prev.dispose();
    dirtyBake = true;
  };

  const setLowQuality = (low: boolean) => {
    lowQuality = low;
    if (low) {
      dustLines.visible = false;
    }
  };

  return {
    skyGroup,
    dustLines,
    bakeIfNeeded,
    invalidateSky: () => { dirtyBake = true; },
    setHighQuality,
    setLowQuality,
    updateDust,
    setGalaxyOffset,
    dispose: () => {
      skyTarget.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
