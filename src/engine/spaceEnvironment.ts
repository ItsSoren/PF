import * as THREE from 'three';
import { type IntVec3 } from './coordinates';
import { hashIntegers, SeededRng } from './hash';
import type { SpaceTextureSet } from './textures';

export interface SpaceEnvironment {
  skyGroup: THREE.Group;
  dustLines: THREE.LineSegments;
  bakeIfNeeded: (renderer: THREE.WebGLRenderer) => void;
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
  float spiral = 0.5 + 0.5 * cos(ang * 2.0 - log(max(r, 0.015)) * 4.2 + noiseVal * 1.4);
  float disk = exp(-r * r * 3.8);
  float core = exp(-r * r * 38.0);
  float halo = exp(-r * 2.2) * 0.25;

  return coreCol * (core * 1.15 + disk * 0.22) + armCol * (disk * pow(spiral, 1.35) * 0.65 + halo * 0.35);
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

  float bandNarrow = exp(-lat * lat * 38.0);
  float bandMid = exp(-lat * lat * 12.5);

  vec3 warp = vec3(
    fbm4(gDir * 2.4 + uSeedOff),
    fbm4(gDir * 2.4 + uSeedOff + vec3(4.1, -2.7, 3.3)),
    fbm4(gDir * 2.4 + uSeedOff + vec3(-3.2, 5.1, -1.9))
  ) * 0.24;

  float cloudMacro = fbm5(gDir * 3.0 + warp + uSeedOff);
  float cloudFine = fbm5(gDir * 7.8 - warp * 1.4 + uSeedOff * 1.4);
  float softGas = smoothstep(0.32, 0.84, cloudMacro * 0.6 + cloudFine * 0.4);

  float riftNoise = smoothstep(0.32, 0.70, cloudFine * 0.65 + cloudMacro * 0.35);
  float bokGlobule = smoothstep(0.62, 0.88, vnoise(gDir * 22.0 + warp * 2.4)) * exp(-lat * lat * 95.0);
  float dustExtinction = 1.0 - clamp(exp(-lat * lat * 120.0) * riftNoise * 0.88 + bokGlobule * 0.42, 0.0, 0.94);

  float microDust = pow(clamp(vnoise(gDir * 220.0 + warp * 5.0), 0.0, 1.0), 3.6);
  float bulge = pow(max(0.0, gDir.z), 4.6) * exp(-lat * lat * 15.0);
  float bulgeWide = pow(max(0.0, gDir.z), 2.1) * bandMid;

  // Deep pitch-black cosmic void across ~75% of the sky
  vec3 col = vec3(0.0022, 0.0038, 0.0082);

  vec3 armMist = vec3(0.046, 0.082, 0.168) * bandMid * smoothstep(0.34, 0.82, cloudMacro);
  vec3 coreGlow = vec3(0.36, 0.22, 0.12) * bulge + vec3(0.12, 0.10, 0.16) * bulgeWide;
  vec3 goldFilament = vec3(0.28, 0.17, 0.08) * bandNarrow * smoothstep(0.45, 0.82, cloudFine) * (1.0 - dustExtinction) * 0.85;
  vec3 starMist = mix(vec3(0.072, 0.115, 0.21), vec3(0.28, 0.22, 0.16), bulge * 0.75)
                * bandNarrow * (0.28 + 0.64 * cloudMacro + microDust * 0.85);

  col += (armMist + coreGlow + starMist) * dustExtinction + goldFilament;

  // Tightly localized emission & reflection nebulae
  float n1Prox = smoothstep(0.84, 0.985, dot(dir, normalize(vec3(-0.56, 0.24, -0.79))));
  float n1Mask = smoothstep(0.38, 0.82, cloudFine * 0.55 + cloudMacro * 0.45);
  col += mix(vec3(0.18, 0.045, 0.11), vec3(0.30, 0.14, 0.065), softGas) * n1Prox * n1Mask * (0.6 + 0.4 * dustExtinction);

  float n2Prox = smoothstep(0.85, 0.988, dot(dir, normalize(vec3(0.68, -0.18, 0.71))));
  float n2Mask = smoothstep(0.40, 0.84, cloudMacro * 0.65 + cloudFine * 0.35);
  col += mix(vec3(0.03, 0.13, 0.22), vec3(0.08, 0.22, 0.28), softGas) * n2Prox * n2Mask;

  float n3Prox = smoothstep(0.88, 0.99, dot(dir, normalize(vec3(0.22, 0.64, -0.73))));
  float n3Mask = smoothstep(0.44, 0.86, cloudFine * 0.7 + cloudMacro * 0.3);
  col += mix(vec3(0.10, 0.045, 0.19), vec3(0.21, 0.08, 0.16), softGas) * n3Prox * n3Mask;

  // Distant spiral & edge-on galaxies (deep-field cosmic depth)
  col += evalDistantGalaxy(dir, normalize(vec3(0.42, 0.72, 0.55)), vec3(1.0, 0.0, 0.0), 0.062, 2.35, 0.48, vec3(0.95, 0.80, 0.58), vec3(0.42, 0.64, 0.96), cloudFine);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.74, -0.52, 0.42)), vec3(0.0, 1.0, 0.0), 0.044, 1.75, -0.62, vec3(0.92, 0.76, 0.52), vec3(0.55, 0.72, 0.98), cloudMacro);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.28, -0.78, -0.56)), vec3(0.0, 0.0, 1.0), 0.036, 2.90, 1.05, vec3(0.95, 0.84, 0.68), vec3(0.68, 0.56, 0.90), cloudFine);
  col += evalDistantGalaxy(dir, normalize(vec3(0.84, 0.36, -0.40)), vec3(0.0, 1.0, 0.0), 0.032, 1.35, 0.15, vec3(0.96, 0.86, 0.72), vec3(0.75, 0.82, 0.95), cloudMacro);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.46, 0.68, 0.56)), vec3(1.0, 0.0, 0.0), 0.028, 2.15, -1.12, vec3(0.90, 0.74, 0.56), vec3(0.46, 0.68, 0.94), cloudFine);
  col += evalDistantGalaxy(dir, normalize(vec3(0.18, -0.44, 0.88)), vec3(1.0, 0.0, 0.0), 0.040, 3.80, 0.32, vec3(0.98, 0.84, 0.60), vec3(0.58, 0.74, 0.96), cloudFine);
  col += evalDistantGalaxy(dir, normalize(vec3(-0.90, 0.28, -0.34)), vec3(0.0, 1.0, 0.0), 0.026, 1.65, 0.86, vec3(0.94, 0.78, 0.54), vec3(0.72, 0.54, 0.92), cloudMacro);
  col += evalDistantGalaxy(dir, normalize(vec3(0.58, -0.70, -0.42)), vec3(0.0, 0.0, 1.0), 0.030, 3.10, -0.45, vec3(0.96, 0.88, 0.72), vec3(0.44, 0.78, 0.92), cloudFine);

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

  // Offscreen GPU skybox baker (runs once at boot & only on extragalactic jumps)
  const bakeW = isMobile ? 1024 : 2048;
  const bakeH = isMobile ? 512 : 1024;
  const skyTarget = new THREE.WebGLRenderTarget(bakeW, bakeH, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  });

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

  return {
    skyGroup,
    dustLines,
    bakeIfNeeded,
    updateDust,
    setGalaxyOffset,
    dispose: () => {
      skyTarget.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
