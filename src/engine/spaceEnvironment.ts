import * as THREE from 'three';
import { type IntVec3 } from './coordinates';
import { hashIntegers, SeededRng } from './hash';
import type { SpaceTextureSet } from './textures';

export interface SpaceEnvironment {
  skyGroup: THREE.Group;
  dustLines: THREE.LineSegments;
  bakeIfNeeded: (renderer: THREE.WebGLRenderer) => void;
  setHighQuality: (high: boolean, maxTextureSize?: number) => void;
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

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.08 + vec3(11.3, -7.1, 5.7);
    a *= 0.5;
  }
  return v;
}

float fbm5(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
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

  // Fine curl-like multi-scale warp (smaller amplitude so structure stays crisp, never smeared)
  vec3 warp = vec3(
    fbm4(gDir * 3.8 + uSeedOff),
    fbm4(gDir * 3.8 + uSeedOff + vec3(4.1, -2.7, 3.3)),
    fbm4(gDir * 3.8 + uSeedOff + vec3(-3.2, 5.1, -1.9))
  ) * 0.16;

  float macroCloud = fbm5(gDir * 4.2 + warp + uSeedOff);
  float fineFilaments = ridgedFilament(gDir * 10.5 - warp * 1.9 + uSeedOff * 1.4);
  float ultraWisps = ridgedFilament(gDir * 24.0 + warp * 2.6 - uSeedOff * 0.9);
  float lacyDust = fbm5(gDir * 14.0 + warp * 2.2 + uSeedOff * 1.7);

  // Subtle lacy dark dust lanes (NO heavy muddy black blotches!)
  float riftMask = smoothstep(0.46, 0.86, lacyDust * 0.62 + ultraWisps * 0.38);
  float dustExtinction = 1.0 - clamp(exp(-lat * lat * 155.0) * riftMask * 0.46, 0.0, 0.48);

  // Crisp pinpoint unresolved starlight dust baked into the Milky Way band
  float starDustA = pow(clamp(vnoise(gDir * 185.0 + warp * 2.5), 0.0, 1.0), 4.6);
  float starDustB = pow(clamp(vnoise(gDir * 390.0 - warp * 1.8), 0.0, 1.0), 6.2);
  float starDustC = pow(clamp(vnoise(gDir * 680.0 + uSeedOff * 3.1), 0.0, 1.0), 9.0);
  float microStars = (starDustA * 0.42 + starDustB * 0.68 + starDustC * 1.15) * (0.28 + 0.72 * bandMid);

  // Subtle crisp background deep-space stars outside the galactic plane
  float bgStars = pow(clamp(vnoise(dir * 420.0 + uSeedOff * 1.7), 0.0, 1.0), 16.0) * 0.72
                + pow(clamp(vnoise(dir * 690.0 - uSeedOff * 2.3), 0.0, 1.0), 22.0) * 0.95;

  float bulge = pow(max(0.0, gDir.z), 5.0) * exp(-lat * lat * 20.0);
  float bulgeWide = pow(max(0.0, gDir.z), 2.3) * bandMid;

  // Deep clean indigo-obsidian cosmic background (zero flat grey haze, zero banding)
  vec3 col = vec3(0.0032, 0.0052, 0.0110);

  // Refined layered galactic arm mist + crisp gossamer filament highlights
  vec3 armMist = vec3(0.036, 0.068, 0.145) * bandMid * (0.35 + 0.65 * smoothstep(0.32, 0.85, macroCloud));
  vec3 softVeil = vec3(0.014, 0.024, 0.056) * bandSoft * smoothstep(0.30, 0.82, fineFilaments);
  vec3 coreGlow = vec3(0.30, 0.20, 0.11) * bulge + vec3(0.09, 0.085, 0.14) * bulgeWide;
  vec3 silkThreads = mix(vec3(0.075, 0.145, 0.26), vec3(0.24, 0.17, 0.11), bulge * 0.8)
                   * bandNarrow * (fineFilaments * 0.65 + ultraWisps * 0.55);
  vec3 starMist = mix(vec3(0.11, 0.16, 0.26), vec3(0.32, 0.25, 0.19), bulge * 0.72)
                * bandNarrow * (0.20 + 0.45 * macroCloud);

  col += (armMist + softVeil + coreGlow + starMist + silkThreads) * dustExtinction;
  col += vec3(0.76, 0.84, 0.98) * microStars * (0.72 + 0.28 * dustExtinction);
  col += vec3(0.82, 0.89, 1.0) * bgStars * (0.6 + 0.4 * hash31(dir * 920.0));

  // Fine filamentary gossamer emission veils (subtle, razor-detailed, NEVER big blurry blobs!)
  float veil1Env = smoothstep(0.88, 0.992, dot(dir, normalize(vec3(-0.56, 0.24, -0.79))));
  float veil1Thread = smoothstep(0.42, 0.92, ultraWisps * 0.62 + fineFilaments * 0.38);
  col += mix(vec3(0.14, 0.045, 0.11), vec3(0.26, 0.13, 0.075), veil1Thread) * veil1Env * veil1Thread * 0.72;

  float veil2Env = smoothstep(0.89, 0.994, dot(dir, normalize(vec3(0.68, -0.18, 0.71))));
  float veil2Thread = smoothstep(0.44, 0.92, fineFilaments * 0.55 + ultraWisps * 0.45);
  col += mix(vec3(0.025, 0.115, 0.195), vec3(0.085, 0.22, 0.28), veil2Thread) * veil2Env * veil2Thread * 0.68;

  float veil3Env = smoothstep(0.91, 0.995, dot(dir, normalize(vec3(0.22, 0.64, -0.73))));
  float veil3Thread = smoothstep(0.48, 0.93, ultraWisps * 0.70 + fineFilaments * 0.30);
  col += mix(vec3(0.085, 0.045, 0.165), vec3(0.19, 0.085, 0.155), veil3Thread) * veil3Env * veil3Thread * 0.62;

  // Distant spiral & edge-on galaxies (deep-field cosmic depth)
  col += evalDistantGalaxy(dir, normalize(vec3(0.42, 0.72, 0.55)), vec3(1.0, 0.0, 0.0), 0.056, 2.35, 0.48, vec3(0.95, 0.80, 0.58), vec3(0.42, 0.64, 0.96), fineFilaments);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.74, -0.52, 0.42)), vec3(0.0, 1.0, 0.0), 0.040, 1.75, -0.62, vec3(0.92, 0.76, 0.52), vec3(0.55, 0.72, 0.98), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.28, -0.78, -0.56)), vec3(0.0, 0.0, 1.0), 0.032, 2.90, 1.05, vec3(0.95, 0.84, 0.68), vec3(0.68, 0.56, 0.90), fineFilaments);
  col += evalDistantGalaxy(dir, normalize(vec3(0.84, 0.36, -0.40)), vec3(0.0, 1.0, 0.0), 0.028, 1.35, 0.15, vec3(0.96, 0.86, 0.72), vec3(0.75, 0.82, 0.95), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.46, 0.68, 0.56)), vec3(1.0, 0.0, 0.0), 0.026, 2.15, -1.12, vec3(0.90, 0.74, 0.56), vec3(0.46, 0.68, 0.94), ultraWisps);
  col += evalDistantGalaxy(dir, normalize(vec3(0.18, -0.44, 0.88)), vec3(1.0, 0.0, 0.0), 0.036, 3.80, 0.32, vec3(0.98, 0.84, 0.60), vec3(0.58, 0.74, 0.96), fineFilaments);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.90, 0.28, -0.34)), vec3(0.0, 1.0, 0.0), 0.024, 1.65, 0.86, vec3(0.94, 0.78, 0.54), vec3(0.72, 0.54, 0.92), macroCloud);
  col += evalDistantGalaxy(dir, normalize(vec3(0.58, -0.70, -0.42)), vec3(0.0, 0.0, 1.0), 0.027, 3.10, -0.45, vec3(0.96, 0.88, 0.72), vec3(0.44, 0.78, 0.92), ultraWisps);

  // Subtle 8-bit dither eliminates gradient banding in dark space voids
  col += (hash31(dir * 513.7 + uSeedOff) - 0.5) * (1.2 / 255.0);

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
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
  gl_FragColor = texture2D(uSkyMap, vec2(u, v));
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

  let bakeW = isMobile ? 2048 : 4096;
  let bakeH = isMobile ? 1024 : 2048;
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
  const domeGeo = trackGeo(new THREE.SphereGeometry(1.85e8, 40, 28));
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
      toneMapped: false,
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
    if (speed < 4 || cruiseFactor > 0.35) {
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

  const setHighQuality = (high: boolean, maxTextureSize = 4096) => {
    const capW = Math.min(4096, Math.max(1024, maxTextureSize));
    const nextW = high ? capW : Math.min(2048, capW);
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

  return {
    skyGroup,
    dustLines,
    bakeIfNeeded,
    setHighQuality,
    updateDust,
    setGalaxyOffset,
    dispose: () => {
      skyTarget.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
