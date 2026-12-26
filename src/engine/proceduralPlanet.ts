import * as THREE from 'three';
import {
  diffMeters,
  type FloatVec3,
  type HierarchicalCoords,
} from './coordinates';
import {
  samplePlanetTerrain,
  sampleSurfaceHeightOnly,
  type PlanetBiomeId,
  type PlanetParams,
} from './planetNoise';
import {
  ORBITAL_PLANET_FRAG,
  createCloudShaderMaterial,
  createGasCloudLayerMaterial,
  createOrbitalPlanetMaterial,
  createTerrainPatchMaterial,
} from './gpuPlanetShader';
import { orbitalLight } from './orbitalLight';
import {
  cubeFaceToUnitSphere,
  type PatchRequest,
  type PatchResult,
} from './planetPatchBuilder';
import type { PlanetTextureSet } from './planetTextures';
import { hashIntegers, SeededRng } from './hash';

export interface PlanetWorkerPool {
  enqueue: (
    ownerId: string,
    req: PatchRequest,
    priority: number,
    onResult: (res: PatchResult) => void,
    onCancel?: () => void,
  ) => void;
  clearOwner: (ownerId: string) => void;
}

interface QuadNode {
  key: string;
  face: number;
  level: number;
  x: number;
  y: number;
  centerUnit: THREE.Vector3;
  centerMeters: THREE.Vector3;
  chordSize: number;
  mesh: THREE.Mesh | null;
  children: QuadNode[] | null;
  pending: boolean;
  childrenReadyCount: number;
}

export interface PlanetAltitudeInfo {
  distanceToCenter: number;
  altitudeAboveSurface: number;
  surfaceNormal: THREE.Vector3;
  inAtmosphere: boolean;
  activePatches: number;
  maxActiveLod: number;
}

const FAR_SHELL_RADIUS = 1.35e8; // 135,000 km inside camera.far = 250,000 km

const _diff: FloatVec3 = { x: 0, y: 0, z: 0 };
const _relCam = new THREE.Vector3();
const _relShip = new THREE.Vector3();
const _tmpDir = new THREE.Vector3();
const _tmpNormal = new THREE.Vector3();
const _cullSphere = new THREE.Sphere();

function makeRadialRingGeometry(innerR: number, outerR: number, segments = 96): THREE.RingGeometry {
  const geo = new THREE.RingGeometry(innerR, outerR, segments, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  const span = outerR - innerR;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    const u = Math.max(0, Math.min(1, (r - innerR) / span));
    const v = Math.atan2(y, x) / (Math.PI * 2) + 0.5;
    uv.setXY(i, u, v);
  }
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/**
 * Deterministic 3D scalar noise for sculpting smooth organic asteroid silhouettes
 * (zero flat-shaded crumpled triangles, zero Math.random).
 */
function astHash3(ix: number, iy: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 2147483647) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function astNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);
  const c000 = astHash3(ix, iy, iz, seed);
  const c100 = astHash3(ix + 1, iy, iz, seed);
  const c010 = astHash3(ix, iy + 1, iz, seed);
  const c110 = astHash3(ix + 1, iy + 1, iz, seed);
  const c001 = astHash3(ix, iy, iz + 1, seed);
  const c101 = astHash3(ix + 1, iy, iz + 1, seed);
  const c011 = astHash3(ix, iy + 1, iz + 1, seed);
  const c111 = astHash3(ix + 1, iy + 1, iz + 1, seed);
  const x00 = c000 + (c100 - c000) * ux;
  const x10 = c010 + (c110 - c010) * ux;
  const x01 = c001 + (c101 - c001) * ux;
  const x11 = c011 + (c111 - c011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return (y0 + (y1 - y0) * uz) * 2 - 1;
}

/**
 * Builds 3 distinct smooth-normal indexed asteroid archetypes:
 * 0 = elongated fractured slab, 1 = cratered potato monolith, 2 = angular icy shard
 */
function createSculptedAsteroidGeo(variant: 0 | 1 | 2, seed: number, isMobile: boolean): THREE.BufferGeometry {
  const segW = isMobile ? 7 : 9;
  const segH = isMobile ? 6 : 7;
  const geo = new THREE.SphereGeometry(1, segW, segH);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const s = seed + variant * 131 + 17;

  // Deterministic cleavage planes and impact craters
  const craters: Array<{ x: number; y: number; z: number; r: number; depth: number }> = [];
  const crRng = new SeededRng(hashIntegers(s, 441));
  for (let c = 0; c < 4; c++) {
    const th = crRng.range(0, Math.PI * 2);
    const cz = crRng.range(-0.85, 0.85);
    const sr = Math.sqrt(1 - cz * cz);
    craters.push({
      x: Math.cos(th) * sr,
      y: cz,
      z: Math.sin(th) * sr,
      r: crRng.range(0.32, 0.56),
      depth: crRng.range(0.11, 0.22),
    });
  }

  const planes: Array<{ nx: number; ny: number; nz: number; d: number }> = [];
  const plCount = variant === 2 ? 3 : 2;
  for (let p = 0; p < plCount; p++) {
    const th = crRng.range(0, Math.PI * 2);
    const nz = crRng.range(-0.8, 0.8);
    const sr = Math.sqrt(1 - nz * nz);
    planes.push({
      nx: Math.cos(th) * sr,
      ny: nz,
      nz: Math.sin(th) * sr,
      d: crRng.range(0.68, 0.88),
    });
  }

  const sx = variant === 0 ? 1.42 : variant === 1 ? 1.12 : 1.24;
  const sy = variant === 0 ? 0.68 : variant === 1 ? 0.88 : 0.72;
  const sz = variant === 0 ? 0.94 : variant === 1 ? 0.98 : 0.66;

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);

    let r =
      0.92 +
      0.16 * astNoise3(vx * 1.45, vy * 1.45, vz * 1.45, s) +
      0.08 * astNoise3(vx * 3.1, vy * 3.1, vz * 3.1, s + 37);

    // Carve concave crater depressions
    for (let c = 0; c < craters.length; c++) {
      const cr = craters[c];
      const dot = vx * cr.x + vy * cr.y + vz * cr.z;
      const dist = Math.sqrt(Math.max(0, 2 - 2 * dot));
      if (dist < cr.r) {
        const t = dist / cr.r;
        r -= cr.depth * (1 - t * t);
      } else if (dist < cr.r * 1.22) {
        const u = (dist - cr.r) / (cr.r * 0.22);
        r += cr.depth * 0.16 * (1 - u) * (1 - u);
      }
    }

    let px = vx * r;
    let py = vy * r;
    let pz = vz * r;

    // Soft bevelled cleavage flattening (avoids inflated balloons without raw low-poly origami edges)
    for (let p = 0; p < planes.length; p++) {
      const pl = planes[p];
      const proj = px * pl.nx + py * pl.ny + pz * pl.nz;
      if (proj > pl.d) {
        const excess = proj - pl.d;
        const push = excess * 0.78;
        px -= pl.nx * push;
        py -= pl.ny * push;
        pz -= pl.nz * push;
      }
    }

    pos.setXYZ(i, px * sx, py * sy, pz * sz);
  }

  geo.computeVertexNormals();
  return geo;
}

/** Gap-aware radial ring coordinate matching the 2048px ring texture (avoids major dark divisions) */
function sampleGapAwareRingT(rng: SeededRng): number {
  const roll = rng.nextFloat();
  if (roll < 0.56) {
    // B-ring (densest zone)
    return rng.range(0.228, 0.522);
  }
  if (roll < 0.91) {
    // A-ring skipping dark voids at 0.742 & 0.858
    let t = rng.range(0.602, 0.912);
    if (Math.abs(t - 0.742) < 0.018) t = t < 0.742 ? 0.715 : 0.768;
    if (Math.abs(t - 0.858) < 0.016) t = t < 0.858 ? 0.834 : 0.882;
    return t;
  }
  if (roll < 0.97) {
    // Sparse dusty inner zone
    return rng.range(0.085, 0.184);
  }
  // Thin outer strand
  return rng.range(0.946, 0.972);
}

const ATMO_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const ATMO_OUTER_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uSunsetColor;
uniform vec3 uSunDir;
uniform float uIntensity;
uniform float uLimbEdge;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  float edge = clamp(-dot(N, V), 0.0, 1.0);
  float limb = clamp(edge / max(uLimbEdge, 1e-4), 0.0, 1.0);
  // Smooth exponential scale-height falloff (razor-thin seamless rim, zero banding!)
  float rayleigh = pow(limb, 4.2);
  float mieGlare = pow(max(0.0, dot(-V, L)), 6.0) * 0.42;

  float sunDot = dot(N, L);
  float day = smoothstep(-0.22, 0.36, sunDot);
  float dusk = (sunDot + 0.03) * 4.5;
  float twilight = exp(-dusk * dusk);

  vec3 air = mix(uColor, vec3(0.18,0.52,1.0), 0.32);
  vec3 col = mix(air, uSunsetColor, clamp(twilight * 0.76 + mieGlare * 0.28, 0.0, 1.0));
  col += vec3(0.38,0.57,0.68)*smoothstep(0.85,1.0,limb)*day;
  float alpha = rayleigh * (0.018 + 0.982 * day + mieGlare * 0.22) * uIntensity;
  // Subtle dither removes 8-bit gradient banding along thin atmospheric horizon
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * (0.5 / 255.0);
  gl_FragColor = vec4(max(vec3(0.0), col + vec3(dither)), max(0.0, alpha));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ATMO_INNER_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uSunsetColor;
uniform vec3 uSunDir;
uniform float uIntensity;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  #include <logdepthbuf_fragment>
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 4.8);

  float sunDot = dot(N, normalize(uSunDir));
  float day = smoothstep(-0.20, 0.40, sunDot);
  float dusk = (sunDot + 0.02) * 4.6;
  float twilight = exp(-dusk * dusk);

  vec3 col = mix(uColor, uSunsetColor, twilight * 0.38);
  float alpha = fresnel * (0.015 + 0.985 * day) * uIntensity;
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * (0.45 / 255.0);
  gl_FragColor = vec4(max(vec3(0.0), col + vec3(dither)), max(0.0, alpha));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Analytic planetary shadow (umbra + penumbra) + aperiodic anti-aliased rings
const RING_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vPlanetRelPos;
varying vec3 vViewDir;
varying float vCamDist;
void main() {
  vUv = uv;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec4 planetCenter = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vPlanetRelPos = worldPos.xyz - planetCenter.xyz;
  vec3 toCam = cameraPosition - worldPos.xyz;
  vCamDist = length(toCam);
  vViewDir = toCam / max(vCamDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const RING_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uRingMap;
uniform vec3 uRingAxis;
uniform vec3 uSunDir;
uniform float uPlanetRadius;
uniform float uInnerRadius;
uniform float uOuterRadius;
uniform float uOpacity;
uniform float uTime;
varying vec2 vUv;
varying vec3 vPlanetRelPos;
varying vec3 vViewDir;
varying float vCamDist;

float ringHash(float n) {
  return fract(sin(n) * 43758.5453123);
}

// Smooth aperiodic 1D noise (zero repetitive sine moiré!)
float ringNoise(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(ringHash(i), ringHash(i + 1.0), f);
}

void main() {
  #include <logdepthbuf_fragment>
  float dist = length(vPlanetRelPos);
  float span = max(1.0, uOuterRadius - uInnerRadius);
  // Exact circular radial coordinate computed per-pixel (eliminates polygon UV warping!)
  float t = clamp((dist - uInnerRadius) / span, 0.0, 1.0);
  vec4 tex = texture2D(uRingMap, vec2(t, 0.5));
  if (tex.a < 0.008) discard;

  vec3 sunDir = normalize(uSunDir);
  vec3 viewDir = normalize(vViewDir);

  // Analytic distance + grazing-angle anti-aliasing: fades fine sub-bands out cleanly before moiré can appear
  float incidence = abs(dot(viewDir,uRingAxis));
  float viewGrazing = max(0.08, incidence);
  float radialPerPx = (vCamDist * 0.0018) / (span * viewGrazing);
  float detailFade = 1.0 - smoothstep(0.00055, 0.0038, radialPerPx);
  float fineA = 0.86 + 0.28 * ringNoise(t * 210.0 + 3.7);
  float fineB = 0.90 + 0.20 * ringNoise(t * 520.0 - 11.2);
  float bandMod = mix(1.0, fineA * fineB, detailFade * 0.72);

  // Analytic conical umbra + soft penumbra cast by the planet onto its rings
  float proj = dot(vPlanetRelPos, sunDir);
  float perpDist = sqrt(max(0.0, dist * dist - proj * proj));
  float penumbra = uPlanetRadius * 0.042;
  float shadow = proj < 0.0
    ? smoothstep(uPlanetRadius - penumbra, uPlanetRadius + penumbra, perpDist)
    : 1.0;

  // Delicate forward Mie ice scatter toward the star
  float viewSun = max(0.0, dot(-viewDir, sunDir));
  float forwardMie = pow(viewSun, 5.5) * 0.34 + pow(viewSun, 18.0) * 0.24;
  vec3 sunTint = mix(vec3(1.0), vec3(1.06, 0.96, 0.86), forwardMie * 0.45);
  // Very dark shadowed ring face in calibrated linear space with whisper of planetshine
  float innerBounce = 1.0-smoothstep(uPlanetRadius * 1.15, uPlanetRadius * 2.2, dist);
  vec3 shadowTint = vec3(0.0035, 0.0055, 0.011) + vec3(0.007, 0.011, 0.020) * innerBounce * 0.65;

  // Smooth fade when edge-on through ring plane so zero aliasing line appears
  float planeFade = smoothstep(0.0, 0.030, incidence + 0.006);

  vec3 col = mix(tex.rgb * shadowTint, tex.rgb * sunTint * (1.38 + forwardMie * 1.25), shadow) * bandMod;
  float alpha = clamp(tex.a * uOpacity * mix(0.92, 1.08, bandMod) * planeFade, 0.0, 0.92);
  if (alpha < 0.006) discard;
  gl_FragColor = vec4(max(vec3(0.0), col), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const RING_DUST_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
uniform float uPixelRatio;
uniform float uFade;
varying vec3 vColor;
varying float vFade;
void main() {
  vColor = color;
  vFade = uFade;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPixelRatio * (180000.0 / max(-mvPos.z, 12000.0)), 1.0, 4.2);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}
`;

const RING_DUST_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vColor;
varying float vFade;
void main() {
  #include <logdepthbuf_fragment>
  vec2 uv = gl_PointCoord - vec2(0.5);
  float r2 = dot(uv, uv) * 4.0;
  if (r2 > 1.0) discard;
  float alpha = pow(1.0 - r2, 2.2) * vFade * 0.72;
  gl_FragColor = vec4(vColor * alpha, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Dynamic shimmering polar aurora borealis/australis curtains on magnetized ocean & icy worlds
const AURORA_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
varying vec3 vWorldNormal;
void main() {
  vDir = normalize(position);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const AURORA_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunDir;
uniform float uTime;
uniform float uSeed;
uniform float uOpacity;
varying vec3 vDir;
varying vec3 vWorldNormal;
void main() {
  #include <logdepthbuf_fragment>
  float lat = abs(vDir.y);
  // Restrict to auroral oval (64° .. 84°)
  float oval = smoothstep(0.76, 0.87, lat) * smoothstep(0.985, 0.90, lat);
  if (oval < 0.01) discard;

  // Visible strictly on the night & deep twilight hemisphere
  float sunDot = dot(normalize(vWorldNormal), normalize(uSunDir));
  float nightMask = smoothstep(0.10, -0.26, sunDot);
  if (nightMask < 0.01) discard;

  float lon = atan(vDir.z, vDir.x);
  float waveA = sin(lon * 5.0 + uTime * 0.42 + uSeed);
  float waveB = sin(lon * 11.0 - uTime * 0.68 + lat * 26.0);
  float waveC = sin(lon * 19.0 + uTime * 1.05 - lat * 18.0 + uSeed * 0.5);
  // Crisp vertical ionized magnetic curtain rays rippling around the auroral oval
  float rays = 0.62 + 0.38 * sin(lon * 48.0 + uTime * 1.85 + waveA * 2.2);
  float ribbon = smoothstep(0.14, 0.90, (waveA * 0.44 + waveB * 0.34 + waveC * 0.24) * 0.5 + 0.5) * rays;

  // Soft natural emerald-cyan night aurora in calibrated linear space
  float heightBand = smoothstep(0.78, 0.96, lat);
  vec3 green = vec3(0.020, 0.44, 0.19);
  vec3 cyan = vec3(0.026, 0.28, 0.50);
  vec3 col = mix(green, cyan, heightBand * 0.55);

  float alpha = oval * nightMask * ribbon * uOpacity * 0.52;
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(col * alpha, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Subtle golden orbital colony & city lights sparkling exclusively on the night side of habitable worlds
const NIGHT_LIGHTS_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
varying vec3 vWorldNormal;
void main() {
  vDir = normalize(position);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const NIGHT_LIGHTS_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uSunDir;
uniform float uSeed;
uniform float uOpacity;
varying vec3 vDir;
varying vec3 vWorldNormal;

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
    mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

void main() {
  #include <logdepthbuf_fragment>
  float sunDot = dot(normalize(vWorldNormal), normalize(uSunDir));
  float nightMask = smoothstep(0.02, -0.22, sunDot);
  if (nightMask < 0.01) discard;

  vec3 s = vDir + vec3(uSeed * 0.013, -uSeed * 0.009, uSeed * 0.017);
  // Cluster belts near temperate latitudes, avoiding poles
  float latMask = smoothstep(0.76, 0.35, abs(vDir.y));
  float macro = vnoise(s * 6.5);
  float cityHub = smoothstep(0.64, 0.85, macro);
  float cluster = vnoise(s * 34.0) * vnoise(s * 78.0);
  float lights = smoothstep(0.24, 0.56, cluster) * cityHub * latMask;

  // Delicate glowing transit filaments linking neighboring orbital city hubs
  float webNoise = 1.0 - abs(vnoise(s * 26.0) * 2.0 - 1.0);
  float corridors = pow(webNoise, 10.0) * smoothstep(0.54, 0.74, macro) * latMask * 0.38;

  float spark = smoothstep(0.62, 0.9, vnoise(s * 140.0));
  float intensity = (lights * 0.88 + lights * spark * 1.45 + corridors) * nightMask * uOpacity;
  if (intensity < 0.01) discard;

  vec3 warmGold = mix(vec3(0.95, 0.38, 0.065), vec3(1.0, 0.76, 0.34), spark);
  gl_FragColor = vec4(warmGold * intensity * 1.35, intensity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;


export class ProceduralPlanet {
  public readonly params: PlanetParams;
  public readonly coords: HierarchicalCoords;
  public readonly group: THREE.Group;
  public readonly atmosphereThickness: number;
  public readonly hasAtmosphere: boolean;
  public readonly gasDeckStep: number;

  private readonly isMobile: boolean;
  private readonly maxLevel: number;
  private readonly patchResolution: number;
  private readonly maxActiveLeaves: number;
  private readonly workerPool: PlanetWorkerPool;

  // Tier 1: Active Cube-Sphere Quadtree LOD (100% async lazy-allocated via Web Workers -> ZERO lag!)
  private terrainGroup: THREE.Group;
  private terrainMat: THREE.ShaderMaterial;
  private lodInitialized = false;
  private lodReadyForDisplay = false;

  // Tier 2: Pure GPU 3D procedural orbital sphere (zero CPU baking, zero VRAM bloat, infinite resolution)
  private simplifiedMesh: THREE.Mesh;
  private orbitalMat: THREE.ShaderMaterial;

  // Concentric multi-layer diveable cloud decks for gas giants (zero cost from orbit!)
  private gasCloudLayers: Array<{
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    radiusOffset: number;
    baseOpacity: number;
    rotSpeed: number;
  }> = [];

  // Precision-safe quantized 4096m lattice anchor for world-meter close-up detail
  private detailAnchorTile = new THREE.Vector3();
  private detailAnchorWorld = new THREE.Vector3();

  // Shared planetary atmosphere (continuous Rayleigh Fresnel shader), GPU 3D clouds, night lights, and shadowed rings
  private cloudMesh: THREE.Mesh | null = null;
  private cloudMat: THREE.ShaderMaterial | null = null;
  private cloudAltitude = 0;
  private planetCenterUniform = { value: new THREE.Vector3() };
  private atmoOuterMesh: THREE.Mesh | null = null;
  private atmoOuterMat: THREE.ShaderMaterial | null = null;
  private atmoInnerMesh: THREE.Mesh | null = null;
  private atmoInnerMat: THREE.ShaderMaterial | null = null;
  private atmoBaseOuterIntensity = 0;
  private atmoBaseInnerIntensity = 0;
  private nightLightsMesh: THREE.Mesh | null = null;
  private nightLightsMat: THREE.ShaderMaterial | null = null;
  private auroraMesh: THREE.Mesh | null = null;
  private auroraMat: THREE.ShaderMaterial | null = null;
  private ringMesh: THREE.Mesh | null = null;
  private ringMat: THREE.ShaderMaterial | null = null;
  private ringAsteroidMeshes: THREE.InstancedMesh[] = [];
  private ringAsteroidMaxCounts: number[] = [];
  private ringDustPoints: THREE.Points | null = null;
  private ringDustMat: THREE.ShaderMaterial | null = null;
  private dynamicQuality = 1.0;

  // Tier 3: Permanent distant luminous point sprite (never disappears!)
  private pointSprite: THREE.Sprite;
  private pointMat: THREE.SpriteMaterial;

  private roots: QuadNode[] = [];
  private nodeMap = new Map<string, QuadNode>();

  private activePatches = 0;
  private maxActiveLod = 0;
  private lastLodEvalTime = 0;
  private updateTick = 0;
  private lastAltValid = false;
  private lastAltOx = 0;
  private lastAltOy = 0;
  private lastAltOz = 0;
  private lastAltLx = 0;
  private lastAltLy = 0;
  private lastAltLz = 0;
  private lastAltPx = 0;
  private lastAltPy = 0;
  private lastAltPz = 0;
  private disposed = false;
  private altInfo: PlanetAltitudeInfo = {
    distanceToCenter: 0,
    altitudeAboveSurface: 0,
    surfaceNormal: new THREE.Vector3(0, 1, 0),
    inAtmosphere: false,
    activePatches: 0,
    maxActiveLod: 0,
  };

  private geometriesToDispose: THREE.BufferGeometry[] = [];
  private materialsToDispose: THREE.Material[] = [];

  constructor(
    params: PlanetParams,
    coords: HierarchicalCoords,
    isMobile: boolean,
    _maxAnisotropy: number,
    sharedTextures: PlanetTextureSet,
    workerPool: PlanetWorkerPool,
    sunColorHex = 0xfff3dd,
    rockAlbedoTex?: THREE.Texture,
    rockBumpTex?: THREE.Texture,
  ) {
    this.params = params;
    this.coords = coords;
    this.isMobile = isMobile;
    this.dynamicQuality = isMobile ? 0.55 : 0.88;
    this.workerPool = workerPool;
    const idealLeafChord = isMobile ? 1200 : 720;
    const targetLevels = Math.ceil(
      Math.log2(Math.max(1, (Math.PI * 0.5 * params.radius) / idealLeafChord)),
    );
    this.maxLevel = Math.min(isMobile ? 10 : 12, Math.max(params.isMoon ? 7 : 8, targetLevels));
    this.patchResolution = isMobile ? 14 : 18;
    this.maxActiveLeaves = isMobile ? 38 : 92;

    this.group = new THREE.Group();
    this.group.name = `Body_${params.id}`;

    this.terrainGroup = new THREE.Group();
    this.terrainGroup.visible = false;
    this.group.add(this.terrainGroup);

    // 1. Infinite-resolution GPU 3D procedural terrain patch shader (matches orbital shader 1:1!)
    this.terrainMat = createTerrainPatchMaterial(params, sunColorHex, this.planetCenterUniform, isMobile);
    this.materialsToDispose.push(this.terrainMat);

    // 2. Tier 2 Pure GPU 3D Procedural Orbital Sphere (zero CPU baking, zero VRAM bloat, infinite resolution)
    // Shared angular grid keeps thin shells from cutting through the surface.
    const slices = isMobile ? 40 : 64;
    const stacks = isMobile ? 26 : 40;
    const simpGeo = new THREE.SphereGeometry(
      params.radius, slices, stacks,
    );
    this.geometriesToDispose.push(simpGeo);
    this.orbitalMat = createOrbitalPlanetMaterial(params, sunColorHex, isMobile);
    this.materialsToDispose.push(this.orbitalMat);
    const ringAxis = new THREE.Vector3(0,1,0).applyEuler(new THREE.Euler(0.14,0,params.ringTiltRad || 0));
    const ringBounds = params.hasRings ? new THREE.Vector2(params.ringInnerRatio,params.ringOuterRatio) : new THREE.Vector2();
    for (const mat of [this.orbitalMat, this.terrainMat]) {
      mat.uniforms.uField = { value: sharedTextures.field };
      mat.uniforms.uRingProfile = { value: sharedTextures.rings };
      mat.uniforms.uRingAxis = { value: ringAxis };
      mat.uniforms.uRingBounds = { value: ringBounds };
      mat.fragmentShader = orbitalLight;
    }
    this.simplifiedMesh = new THREE.Mesh(simpGeo, this.orbitalMat);
    this.simplifiedMesh.renderOrder = 0;
    this.group.add(this.simplifiedMesh);

    // 2b. Multi-layer concentric diveable cloud decks for gas giants (stay hidden from orbit -> 0 FPS overhead!)
    this.gasDeckStep =
      params.biome === 'gas-giant'
        ? Math.max(28_000, Math.min(48_000, params.radius * 0.0022))
        : 0;
    if (params.biome === 'gas-giant' && this.gasDeckStep > 0) {
      const deckSpecs: Array<{
        layerIndex: 0 | 1 | 2;
        offsetMult: number;
        baseOpacity: number;
        rotSpeed: number;
        renderOrder: number;
      }> = [
        // Upper ammonia cirrus veil above main cloud tops
        { layerIndex: 0, offsetMult: 0.72, baseOpacity: 0.56, rotSpeed: 0.0052, renderOrder: 2 },
        // Mid-troposphere towering cumulus deck below main tops
        { layerIndex: 1, offsetMult: -1.0, baseOpacity: 0.86, rotSpeed: -0.0034, renderOrder: 1 },
        // Deep abyssal storm & lightning deck
        { layerIndex: 2, offsetMult: -2.25, baseOpacity: 0.94, rotSpeed: 0.0022, renderOrder: 1 },
      ];
      for (const spec of deckSpecs) {
        const radiusOffset = this.gasDeckStep * spec.offsetMult;
        const deckGeo = new THREE.SphereGeometry(
          params.radius + radiusOffset,
          isMobile ? 20 : 32,
          isMobile ? 14 : 22,
        );
        this.geometriesToDispose.push(deckGeo);
        const deckMat = createGasCloudLayerMaterial(params, spec.layerIndex, sunColorHex);
        this.materialsToDispose.push(deckMat);
        const deckMesh = new THREE.Mesh(deckGeo, deckMat);
        deckMesh.renderOrder = spec.renderOrder;
        deckMesh.visible = false;
        this.group.add(deckMesh);
        this.gasCloudLayers.push({
          mesh: deckMesh,
          mat: deckMat,
          radiusOffset,
          baseOpacity: spec.baseOpacity,
          rotSpeed: spec.rotSpeed,
        });
      }
    }

    // 3. Night-side golden colony/outpost lights on oceanic habitable worlds
    if (params.biome === 'temperate-ocean') {
      const nlGeo = new THREE.SphereGeometry(params.radius * 1.0014, slices, stacks);
      this.geometriesToDispose.push(nlGeo);
      this.nightLightsMat = new THREE.ShaderMaterial({
        vertexShader: NIGHT_LIGHTS_VERT,
        fragmentShader: NIGHT_LIGHTS_FRAG,
        uniforms: {
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uSeed: { value: (params.seed % 997) + 1 },
          uOpacity: { value: 0.85 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: true,
      });
      this.materialsToDispose.push(this.nightLightsMat);
      this.nightLightsMesh = new THREE.Mesh(nlGeo, this.nightLightsMat);
      this.nightLightsMesh.renderOrder = 1;
      this.group.add(this.nightLightsMesh);
    }

    // 3b. Subtle polar aurorae strictly on habitable ocean worlds (removed rainbow streak from icy worlds!)
    if (params.biome === 'temperate-ocean' && !params.isMoon) {
      const aurGeo = new THREE.SphereGeometry(
        params.radius * 1.018,
        isMobile ? 20 : 32,
        isMobile ? 14 : 22,
      );
      this.geometriesToDispose.push(aurGeo);
      this.auroraMat = new THREE.ShaderMaterial({
        vertexShader: AURORA_VERT,
        fragmentShader: AURORA_FRAG,
        uniforms: {
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uTime: { value: 0 },
          uSeed: { value: (params.seed % 313) * 0.17 },
          uOpacity: { value: 0.72 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: true,
      });
      this.materialsToDispose.push(this.auroraMat);
      this.auroraMesh = new THREE.Mesh(aurGeo, this.auroraMat);
      this.auroraMesh.renderOrder = 3;
      this.group.add(this.auroraMesh);
    }

    // 4. Thin separated GPU 3D procedural cloud deck (strictly on solid worlds; gas giants already render turbulent cloud bands!)
    if (params.biome !== 'gas-giant' && params.cloudOpacity > 0.02) {
      const clearance = Math.min(64_000, Math.max(18_000, params.radius * 0.0085));
      this.cloudAltitude = params.heightScale * 1.2 + clearance;
      const cloudRadius = params.radius + this.cloudAltitude;
      const cloudGeo = new THREE.SphereGeometry(
        cloudRadius,
        slices, stacks,
      );
      this.geometriesToDispose.push(cloudGeo);
      this.cloudMat = createCloudShaderMaterial(params, sunColorHex, isMobile);
      this.materialsToDispose.push(this.cloudMat);
      this.cloudMesh = new THREE.Mesh(cloudGeo, this.cloudMat);
      this.cloudMesh.renderOrder = 2;
      this.group.add(this.cloudMesh);
    }

    // 5. Thin Rayleigh Fresnel atmospheric scattering strictly on planets that actually have an atmosphere
    const isGasGiant = params.biome === 'gas-giant';
    const isDesert = params.biome === 'desert-world';
    const isIcyAtmo = params.biome === 'icy-world' && !params.isMoon && params.cloudOpacity > 0.05;
    const hasAtmo = params.biome === 'temperate-ocean' || isGasGiant || isDesert || isIcyAtmo;
    this.hasAtmosphere = hasAtmo;
    this.atmosphereThickness = !hasAtmo
      ? 0
      : isGasGiant
        ? params.radius * 0.032
        : isDesert
          ? Math.max(20_000, params.radius * 0.012)
          : isIcyAtmo
            ? Math.max(16_000, params.radius * 0.010)
            : Math.max(28_000, params.radius * 0.018);

    if (hasAtmo) {
      const outerScale = 1 + this.atmosphereThickness / Math.max(1, params.radius);
      const limbEdge = Math.sqrt(Math.max(0.02, 1 - 1 / (outerScale * outerScale)));
      const atmoColor = new THREE.Color(params.atmosphereColor);
      const sunsetColor = new THREE.Color(
        isDesert
          ? 0xf29a58
          : isIcyAtmo
            ? 0xa4dcff
            : isGasGiant
              ? params.atmosphereColor
              : 0xff8d4d,
      );

      this.atmoBaseOuterIntensity = isGasGiant ? 0.22 : isDesert ? 0.20 : isIcyAtmo ? 0.16 : 0.36;
      this.atmoBaseInnerIntensity = isGasGiant ? 0.11 : isDesert ? 0.10 : isIcyAtmo ? 0.08 : 0.20;

      const outerGeo = new THREE.SphereGeometry(
        params.radius * outerScale,
        slices, stacks,
      );
      this.geometriesToDispose.push(outerGeo);

      this.atmoOuterMat = new THREE.ShaderMaterial({
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_OUTER_FRAG,
        uniforms: {
          uColor: { value: atmoColor },
          uSunsetColor: { value: sunsetColor },
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uIntensity: { value: this.atmoBaseOuterIntensity },
          uLimbEdge: { value: limbEdge },
        },
        side: THREE.BackSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.materialsToDispose.push(this.atmoOuterMat);
      this.atmoOuterMesh = new THREE.Mesh(outerGeo, this.atmoOuterMat);
      this.atmoOuterMesh.renderOrder = 5;
      this.group.add(this.atmoOuterMesh);

      const innerGeo = new THREE.SphereGeometry(
        params.radius * 1.0045,
        slices, stacks,
      );
      this.geometriesToDispose.push(innerGeo);

      this.atmoInnerMat = new THREE.ShaderMaterial({
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_INNER_FRAG,
        uniforms: {
          uColor: { value: atmoColor.clone() },
          uSunsetColor: { value: sunsetColor.clone() },
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uIntensity: { value: this.atmoBaseInnerIntensity },
        },
        side: THREE.FrontSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.materialsToDispose.push(this.atmoInnerMat);
      this.atmoInnerMesh = new THREE.Mesh(innerGeo, this.atmoInnerMat);
      this.atmoInnerMesh.renderOrder = 4;
      this.group.add(this.atmoInnerMesh);
    }

    // 6. Real-time planet-shadowed icy ring system + lightweight instanced ring asteroid boulders
    if (params.hasRings) {
      const innerR = params.radius * params.ringInnerRatio;
      const outerR = params.radius * params.ringOuterRatio;
      const ringGeo = makeRadialRingGeometry(innerR, outerR, isMobile ? 72 : 112);
      this.geometriesToDispose.push(ringGeo);
      this.ringMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uRingMap: { value: sharedTextures.rings },
          uRingAxis: { value: ringAxis },
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uPlanetRadius: { value: params.radius },
          uInnerRadius: { value: innerR },
          uOuterRadius: { value: outerR },
          uOpacity: { value: 0.88 },
          uTime: { value: 0 },
        },
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.materialsToDispose.push(this.ringMat);
      this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
      this.ringMesh.rotation.z = params.ringTiltRad;
      this.ringMesh.rotation.x = 0.14;
      this.ringMesh.renderOrder = 3;
      this.group.add(this.ringMesh);

      // 3 distinct sculpted matte asteroid archetypes placed inside active ring lanes (lightweight poly budget)
      const totalRocks = isMobile ? 84 : 150;
      const perVariant = Math.floor(totalRocks / 3);
      const rockMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: rockAlbedoTex ?? null,
        bumpMap: rockBumpTex ?? sharedTextures.rockDetailBump,
        bumpScale: 0.48,
        roughness: 0.90,
        metalness: 0.08,
        envMapIntensity: 0.30,
      });
      this.materialsToDispose.push(rockMat);

      const rng = new SeededRng(hashIntegers(params.seed, 9123));
      const dummy = new THREE.Object3D();
      const tintColor = new THREE.Color();
      const baseScale = Math.max(10, params.radius * 0.0014);
      const ringSpan = outerR - innerR;

      for (let v = 0; v < 3; v++) {
        const rockGeo = createSculptedAsteroidGeo(v as 0 | 1 | 2, params.seed, isMobile);
        this.geometriesToDispose.push(rockGeo);
        const count = v === 2 ? totalRocks - perVariant * 2 : perVariant;
        const inst = new THREE.InstancedMesh(rockGeo, rockMat, count);

        for (let i = 0; i < count; i++) {
          const ang = rng.range(0, Math.PI * 2);
          const t = sampleGapAwareRingT(rng);
          const rad = innerR + ringSpan * t;
          const thick = rng.range(-params.radius * 0.0045, params.radius * 0.0045);
          dummy.position.set(Math.cos(ang) * rad, thick, Math.sin(ang) * rad);
          dummy.rotation.set(rng.range(0, 6.28), rng.range(0, 6.28), rng.range(0, 6.28));

          const sizeRoll = Math.pow(rng.nextFloat(), 2.2);
          const sc = baseScale * (0.28 + sizeRoll * 1.65);
          dummy.scale.set(sc * rng.range(0.84, 1.24), sc * rng.range(0.72, 1.1), sc * rng.range(0.84, 1.24));
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);

          const icy = t > 0.66 ? rng.nextFloat() < 0.62 : rng.nextFloat() < 0.44;
          if (icy) {
            const g = rng.range(0.42, 0.64);
            tintColor.setRGB(g * 0.94, g * 0.99, Math.min(0.72, g * 1.07));
          } else {
            const d = rng.range(0.24, 0.44);
            tintColor.setRGB(d * 1.06, d * 0.96, d * 0.88);
          }
          inst.setColorAt(i, tintColor);
        }

        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        inst.computeBoundingSphere();
        inst.rotation.z = params.ringTiltRad;
        inst.rotation.x = 0.14;
        inst.visible = false;
        this.ringAsteroidMeshes.push(inst);
        this.ringAsteroidMaxCounts.push(count);
        this.group.add(inst);
      }

      // Single-draw-call fine icy dust shimmer layer across ring lanes
      const dustCount = isMobile ? 280 : 520;
      const dPos = new Float32Array(dustCount * 3);
      const dCol = new Float32Array(dustCount * 3);
      const dSize = new Float32Array(dustCount);
      for (let i = 0; i < dustCount; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const t = sampleGapAwareRingT(rng);
        const rad = innerR + ringSpan * t;
        const thick = rng.range(-params.radius * 0.006, params.radius * 0.006);
        dPos[i * 3] = Math.cos(ang) * rad;
        dPos[i * 3 + 1] = thick;
        dPos[i * 3 + 2] = Math.sin(ang) * rad;

        const warm = t < 0.56 ? 0.88 : 0.72;
        const lum = rng.range(0.45, 0.82);
        dCol[i * 3] = lum * (0.9 + warm * 0.12);
        dCol[i * 3 + 1] = lum * 0.92;
        dCol[i * 3 + 2] = lum * (t < 0.56 ? 0.82 : 1.02);
        dSize[i] = rng.range(0.85, 2.25);
      }
      const dustGeo = new THREE.BufferGeometry();
      dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
      dustGeo.setAttribute('color', new THREE.BufferAttribute(dCol, 3));
      dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dSize, 1));
      dustGeo.computeBoundingSphere();
      this.geometriesToDispose.push(dustGeo);

      this.ringDustMat = new THREE.ShaderMaterial({
        vertexShader: RING_DUST_VERT,
        fragmentShader: RING_DUST_FRAG,
        uniforms: {
          uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
          uFade: { value: 0.48 },
        },
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      this.materialsToDispose.push(this.ringDustMat);
      this.ringDustPoints = new THREE.Points(dustGeo, this.ringDustMat);
      this.ringDustPoints.rotation.z = params.ringTiltRad;
      this.ringDustPoints.rotation.x = 0.14;
      this.ringDustPoints.renderOrder = 3;
      this.ringDustPoints.visible = false;
      this.group.add(this.ringDustPoints);
    }

    // 7. Tier 3 Distant Luminous Point Sprite (guarantees the planet NEVER disappears)
    this.pointMat = new THREE.SpriteMaterial({
      map: sharedTextures.pointGlow,
      color: params.pointColor,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.materialsToDispose.push(this.pointMat);
    this.pointSprite = new THREE.Sprite(this.pointMat);
    this.pointSprite.renderOrder = 8;
    this.pointSprite.visible = false;
    this.group.add(this.pointSprite);
  }

  private nodeKey(face: number, level: number, x: number, y: number): string {
    return `${face}:${level}:${x}:${y}`;
  }

  private createNode(face: number, level: number, x: number, y: number): QuadNode {
    const key = this.nodeKey(face, level, x, y);
    const patchesPerAxis = 1 << level;
    const span = 2 / patchesPerAxis;
    const u = -1 + (x + 0.5) * span;
    const v = -1 + (y + 0.5) * span;
    const dirArr: [number, number, number] = [0, 0, 0];
    cubeFaceToUnitSphere(face, u, v, dirArr);
    const centerUnit = new THREE.Vector3(dirArr[0], dirArr[1], dirArr[2]);
    const centerMeters = centerUnit.clone().multiplyScalar(this.params.radius);
    const chordSize = (Math.PI * 0.5 * this.params.radius) / patchesPerAxis;

    const node: QuadNode = {
      key,
      face,
      level,
      x,
      y,
      centerUnit,
      centerMeters,
      chordSize,
      mesh: null,
      children: null,
      pending: false,
      childrenReadyCount: 0,
    };
    this.nodeMap.set(key, node);
    return node;
  }

  private makePatchRequest(node: QuadNode): PatchRequest {
    return {
      key: node.key,
      face: node.face,
      level: node.level,
      x: node.x,
      y: node.y,
      resolution: this.patchResolution,
      seed: this.params.seed,
      radius: this.params.radius,
      heightScale: this.params.heightScale,
      biome: this.params.biome as PlanetBiomeId,
    };
  }

  private ensureLodInitialized(): void {
    if (this.lodInitialized || this.params.biome === 'gas-giant') return;
    this.lodInitialized = true;
    this.lodReadyForDisplay = false;
    // 100% asynchronous worker initialization => ZERO main-thread freeze when approaching a planet!
    for (let face = 0; face < 6; face++) {
      const root = this.createNode(face, 0, 0, 0);
      this.roots.push(root);
      root.pending = true;
      this.workerPool.enqueue(
        this.params.id,
        this.makePatchRequest(root),
        -1000 + face,
        this.applyPatchResult,
        () => {
          root.pending = false;
        },
      );
    }
  }

  public releaseLod(): void {
    if (!this.lodInitialized) return;
    this.workerPool.clearOwner(this.params.id);
    for (const root of this.roots) {
      this.disposeSubtree(root);
    }
    this.roots.length = 0;
    this.nodeMap.clear();
    this.lodInitialized = false;
    this.lodReadyForDisplay = false;
    this.activePatches = 0;
    this.maxActiveLod = 0;
    this.terrainGroup.visible = false;
  }

  private applyPatchResult = (result: PatchResult): void => {
    if (this.disposed) return;
    const node = this.nodeMap.get(result.key);
    if (!node) return;
    node.pending = false;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(result.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(result.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(result.colors, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(result.uvs, 2));
    geo.setIndex(new THREE.BufferAttribute(result.indices, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), result.boundRadius);

    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.position.set(result.center[0], result.center[1], result.center[2]);
    mesh.receiveShadow = false;
    mesh.castShadow = false;

    if (node.mesh) {
      this.terrainGroup.remove(node.mesh);
      node.mesh.geometry.dispose();
    }
    node.mesh = mesh;
    this.terrainGroup.add(mesh);

    if (node.level >= 2 && this.roots.length === 6 && this.roots.every((rt) => rt.mesh !== null)) {
      this.lodReadyForDisplay = true;
    }

    if (node.level > 0) {
      mesh.visible = false;
      const parentKey = this.nodeKey(node.face, node.level - 1, node.x >> 1, node.y >> 1);
      const parent = this.nodeMap.get(parentKey);
      if (parent && parent.children) {
        let ready = 0;
        for (let i = 0; i < 4; i++) {
          if (parent.children[i].mesh) ready++;
        }
        parent.childrenReadyCount = ready;
        if (ready === 4 && parent.mesh) {
          parent.mesh.visible = false;
          for (const child of parent.children) if (child.mesh) child.mesh.visible = true;
        }
      }
    }
  };

  private disposeSubtree(node: QuadNode): void {
    if (node.children) {
      for (const ch of node.children) {
        this.disposeSubtree(ch);
      }
      node.children = null;
    }
    if (node.mesh) {
      this.terrainGroup.remove(node.mesh);
      node.mesh.geometry.dispose();
      node.mesh = null;
    }
    this.nodeMap.delete(node.key);
  }

  private collapseChildren(node: QuadNode): void {
    if (!node.children) return;
    for (const ch of node.children) {
      this.disposeSubtree(ch);
    }
    node.children = null;
    node.childrenReadyCount = 0;
    if (node.mesh) {
      node.mesh.visible = true;
    }
  }

  public forceLodUpdate(): void {
    this.lastLodEvalTime = 0;
  }

  /**
   * Updates position, 3-tier visibility (zero-pop Quadtree LOD -> PBR orbital sphere -> luminous point),
   * sub-2km rock micro-grain, cloud elevation fade, and Quadtree subdivision.
   */
  public update(
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3,
    shipLocalPos: THREE.Vector3,
    elapsed: number,
    allowQuadtreeLod: boolean,
    sunDir: THREE.Vector3,
    frustum?: THREE.Frustum,
  ): number {
    this.updateTick = (this.updateTick + 1) | 0;
    diffMeters(this.coords, origin, _diff);
    const realDist = Math.hypot(_diff.x, _diff.y, _diff.z);

    let renderDist = realDist;
    let shellScale = 1;
    if (realDist > FAR_SHELL_RADIUS) {
      shellScale = FAR_SHELL_RADIUS / realDist;
      this.group.position.set(_diff.x * shellScale, _diff.y * shellScale, _diff.z * shellScale);
      renderDist = FAR_SHELL_RADIUS;
    } else {
      this.group.position.set(_diff.x, _diff.y, _diff.z);
    }

    const r = this.params.radius;
    const isSolid = this.params.biome !== 'gas-giant';

    // Progressive distance streaming: start async worker warm-up cleanly below 3.4 R,
    // display Tier 1 Quadtree below 2.05 R once fine patches are ready => ZERO hitch and ZERO pop!
    const isEcoQuality = this.dynamicQuality <= 0.25;
    const useQuadtree = allowQuadtreeLod && isSolid && realDist < r * 3.4;
    const usePointOnly = realDist > r * (isEcoQuality ? 75 : 145);
    const showPointGlow = realDist > r * (isEcoQuality ? 28 : 42);
    const showBodyGlobe = !usePointOnly;

    // Early fast exit for distant point-only planets (zero extra uniform updates or LOD checks)
    if (usePointOnly) {
      if (this.lodInitialized) this.releaseLod();
      this.group.scale.setScalar(1);
      this.terrainGroup.visible = false;
      this.simplifiedMesh.visible = false;
      for (let i = 0; i < this.gasCloudLayers.length; i++) {
        this.gasCloudLayers[i].mesh.visible = false;
      }
      if (this.cloudMesh) this.cloudMesh.visible = false;
      if (this.atmoOuterMesh) this.atmoOuterMesh.visible = false;
      if (this.atmoInnerMesh) this.atmoInnerMesh.visible = false;
      if (this.ringMesh) this.ringMesh.visible = false;
      for (let i = 0; i < this.ringAsteroidMeshes.length; i++) {
        this.ringAsteroidMeshes[i].visible = false;
      }
      if (this.ringDustPoints) this.ringDustPoints.visible = false;
      if (this.nightLightsMesh) this.nightLightsMesh.visible = false;
      if (this.auroraMesh) this.auroraMesh.visible = false;

      this.pointSprite.visible = true;
      const spriteSize = renderDist * (this.params.isMoon ? 0.0065 : 0.0115);
      this.pointSprite.scale.setScalar(spriteSize);
      this.pointMat.opacity = this.params.isMoon ? 0.72 : 0.92;
      return realDist;
    }

    // Frustum culling for off-screen planets/moons beyond immediate near clearance
    if (frustum && !useQuadtree && realDist > r * 2.5) {
      const boundR = (this.params.hasRings ? r * this.params.ringOuterRatio : r * 1.15) * shellScale;
      _cullSphere.center.copy(this.group.position);
      _cullSphere.radius = boundR;
      if (!frustum.intersectsSphere(_cullSphere)) {
        this.simplifiedMesh.visible = false;
        this.terrainGroup.visible = false;
        for (let i = 0; i < this.gasCloudLayers.length; i++) {
          this.gasCloudLayers[i].mesh.visible = false;
        }
        if (this.cloudMesh) this.cloudMesh.visible = false;
        if (this.atmoOuterMesh) this.atmoOuterMesh.visible = false;
        if (this.atmoInnerMesh) this.atmoInnerMesh.visible = false;
        if (this.ringMesh) this.ringMesh.visible = false;
        for (let i = 0; i < this.ringAsteroidMeshes.length; i++) {
          this.ringAsteroidMeshes[i].visible = false;
        }
        if (this.ringDustPoints) this.ringDustPoints.visible = false;
        if (this.nightLightsMesh) this.nightLightsMesh.visible = false;
        if (this.auroraMesh) this.auroraMesh.visible = false;
        this.pointSprite.visible = false;
        return realDist;
      }
    }

    this.group.scale.setScalar(shellScale);

    if (useQuadtree) {
      this.ensureLodInitialized();
      const showQuadtreeNow = this.lodReadyForDisplay && realDist < r * 2.05;
      this.terrainGroup.visible = showQuadtreeNow;
      this.simplifiedMesh.visible = !showQuadtreeNow;
    } else {
      if (this.lodInitialized && realDist > r * 4.6) {
        this.releaseLod();
      }
      this.terrainGroup.visible = false;
      this.simplifiedMesh.visible = showBodyGlobe;
    }

    // Throttle non-critical distant uniform/animation churn (zero visual difference beyond 12 R)
    const syncHeavy = realDist < r * 12 || (this.updateTick & 3) === 0;

    // Relative camera altitude & precision-safe quantized 4096m lattice anchor for world-meter close-up detail
    _relCam.set(
      cameraLocalPos.x - _diff.x,
      cameraLocalPos.y - _diff.y,
      cameraLocalPos.z - _diff.z,
    );
    const camDist = _relCam.length();
    const camAlt = camDist - r;
    const anchorTx = Math.floor(_relCam.x / 4096);
    const anchorTy = Math.floor(_relCam.y / 4096);
    const anchorTz = Math.floor(_relCam.z / 4096);
    this.detailAnchorTile.set(anchorTx, anchorTy, anchorTz);
    this.detailAnchorWorld.set(
      this.group.position.x + anchorTx * 4096 * shellScale,
      this.group.position.y + anchorTy * 4096 * shellScale,
      this.group.position.z + anchorTz * 4096 * shellScale,
    );

    // Keep continuous planet center, detail anchor, sun lighting, and ocean shimmer synced across BOTH Tier 1 & Tier 2 shaders
    this.planetCenterUniform.value.copy(this.group.position);
    if (this.simplifiedMesh.visible) {
      (this.orbitalMat.uniforms.uDetailAnchorTile.value as THREE.Vector3).copy(this.detailAnchorTile);
      (this.orbitalMat.uniforms.uDetailAnchorWorld.value as THREE.Vector3).copy(this.detailAnchorWorld);
      if (syncHeavy) {
        (this.orbitalMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.orbitalMat.uniforms.uTime.value = elapsed;
      }
    }
    if (this.terrainGroup.visible) {
      (this.terrainMat.uniforms.uDetailAnchorTile.value as THREE.Vector3).copy(this.detailAnchorTile);
      (this.terrainMat.uniforms.uDetailAnchorWorld.value as THREE.Vector3).copy(this.detailAnchorWorld);
      (this.terrainMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      this.terrainMat.uniforms.uTime.value = elapsed;
    }

    // Tier 3 luminous point sprite (always legible across millions of km, compensating for shellScale)
    this.pointSprite.visible = showPointGlow;
    if (showPointGlow) {
      const pointT = THREE.MathUtils.clamp((realDist - r * 42) / (r * 90), 0, 1);
      const spriteSize = renderDist * (this.params.isMoon ? 0.0065 : 0.0115);
      this.pointSprite.scale.setScalar(spriteSize / shellScale);
      this.pointMat.opacity = (this.params.isMoon ? 0.72 : 0.92) * (0.35 + 0.65 * pointT);
    }

    // Subtle rotation for gas giants, shadowed rings, and night lights
    if (this.params.biome === 'gas-giant' && showBodyGlobe && syncHeavy) {
      this.simplifiedMesh.rotation.y = elapsed * 0.004;
    }
    if (this.ringMesh && this.ringMat) {
      this.ringMesh.visible = showBodyGlobe;
      if (showBodyGlobe && syncHeavy) {
        (this.ringMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.ringMat.uniforms.uTime.value = elapsed;
      }
    }
    const rockMaxRatio = 2.6 + this.dynamicQuality * 1.4;
    const showRocks = !isEcoQuality && showBodyGlobe && realDist < r * rockMaxRatio;
    if (this.ringAsteroidMeshes.length > 0) {
      for (let i = 0; i < this.ringAsteroidMeshes.length; i++) {
        const inst = this.ringAsteroidMeshes[i];
        inst.visible = showRocks;
        if (showRocks) {
          inst.rotation.y = elapsed * (0.002 + i * 0.00025);
        }
      }
    }
    if (this.ringDustPoints && this.ringDustMat) {
      const dustMaxRatio = 4.0 + this.dynamicQuality * 1.8;
      const showDust = !isEcoQuality && showBodyGlobe && realDist < r * dustMaxRatio;
      this.ringDustPoints.visible = showDust;
      if (showDust) {
        this.ringDustPoints.rotation.y = elapsed * 0.0018;
        this.ringDustMat.uniforms.uFade.value =
          0.46 * THREE.MathUtils.clamp((r * dustMaxRatio - realDist) / (r * 2.4), 0, 1);
      }
    }
    if (this.nightLightsMesh && this.nightLightsMat) {
      const nlVisible = showBodyGlobe && this.dynamicQuality > 0.25 && realDist > r * 1.18 && realDist < r * 42;
      this.nightLightsMesh.visible = nlVisible;
      if (nlVisible && syncHeavy) {
        (this.nightLightsMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        const fade = THREE.MathUtils.clamp((realDist - r * 1.18) / (r * 0.45), 0, 1);
        this.nightLightsMat.uniforms.uOpacity.value = 0.82 * fade;
      }
    }
    if (this.auroraMesh && this.auroraMat) {
      const aurVisible = showBodyGlobe && this.dynamicQuality > 0.35 && realDist > r * 1.06 && realDist < r * 42;
      this.auroraMesh.visible = aurVisible;
      if (aurVisible && syncHeavy) {
        (this.auroraMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.auroraMat.uniforms.uTime.value = elapsed;
        const fade = THREE.MathUtils.clamp((realDist - r * 1.06) / (r * 0.3), 0, 1);
        this.auroraMat.uniforms.uOpacity.value = 0.68 * fade;
      }
    }

    // Gas giants: stay opaque (early-Z!) from orbit, then seamlessly transition into diveable multi-layer cloud strata
    if (!isSolid) {
      const step = Math.max(28_000, this.gasDeckStep);
      const divingZone = camAlt < step * 0.92;
      let mainFade = 1.0;
      if (divingZone) {
        // Smoothly parts right as the ship punches through the main cloud tops (alt ~ 0),
        // then stays visible overhead (DoubleSide!) as a towering ceiling until deep below
        const punchThrough = THREE.MathUtils.clamp((Math.abs(camAlt) - 700) / 5_400, 0.24, 1.0);
        const ceilingFade =
          camAlt < -step * 1.15
            ? THREE.MathUtils.clamp(1 - (-camAlt - step * 1.15) / (step * 1.05), 0, 1)
            : 1.0;
        const entrySoften = THREE.MathUtils.clamp((camAlt - step * 0.25) / (step * 0.67), 0, 1);
        mainFade = THREE.MathUtils.lerp(0.84 * punchThrough * ceilingFade, 1.0, entrySoften);
      }
      this.orbitalMat.uniforms.uGasDiveFade.value = mainFade;
      const needAlpha = divingZone;
      const targetSide = divingZone ? THREE.DoubleSide : THREE.FrontSide;
      if (
        this.orbitalMat.transparent !== needAlpha ||
        this.orbitalMat.side !== targetSide ||
        this.orbitalMat.depthWrite !== !needAlpha
      ) {
        this.orbitalMat.transparent = needAlpha;
        this.orbitalMat.side = targetSide;
        this.orbitalMat.depthWrite = !needAlpha;
        this.orbitalMat.needsUpdate = true;
      }
      this.simplifiedMesh.visible = showBodyGlobe && mainFade > 0.015;

      // Concentric multi-layer cloud decks: completely disabled from orbit, progressively revealed when diving
      const showCloudDecks = showBodyGlobe && camAlt < step * 3.2;
      for (let i = 0; i < this.gasCloudLayers.length; i++) {
        const layer = this.gasCloudLayers[i];
        if (!showCloudDecks) {
          layer.mesh.visible = false;
          continue;
        }
        const layerDist = Math.abs(camAlt - layer.radiusOffset);
        // Upper cirrus veil fades in as you approach; inner decks reveal as you descend near the cloud tops
        const approachGate =
          i === 0
            ? THREE.MathUtils.clamp((step * 3.1 - camAlt) / (step * 1.45), 0, 1)
            : i === 1
              ? THREE.MathUtils.clamp((step * 1.35 - camAlt) / (step * 1.15), 0, 1)
              : THREE.MathUtils.clamp((step * 0.25 - camAlt) / (step * 1.15), 0, 1);
        const spanFade = THREE.MathUtils.clamp(1 - layerDist / (step * 2.15), 0, 1);
        const layerOpacity = layer.baseOpacity * approachGate * (0.25 + 0.75 * spanFade);
        layer.mesh.visible = layerOpacity > 0.015;
        if (layer.mesh.visible) {
          layer.mesh.rotation.y = elapsed * layer.rotSpeed;
          (layer.mat.uniforms.uDetailAnchorTile.value as THREE.Vector3).copy(this.detailAnchorTile);
          (layer.mat.uniforms.uDetailAnchorWorld.value as THREE.Vector3).copy(this.detailAnchorWorld);
          (layer.mat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
          layer.mat.uniforms.uTime.value = elapsed;
          layer.mat.uniforms.uOpacity.value = layerOpacity;
        }
      }
    }

    // Smooth GPU 3D cloud deck fade (dissolves cleanly before camera enters deck during rapid descent)
    if (this.cloudMat && this.cloudMesh) {
      const fadeBand = Math.max(18000, this.cloudAltitude * 0.85);
      const approachFade = THREE.MathUtils.clamp(
        (camAlt - this.cloudAltitude * 1.15) / fadeBand,
        0,
        1,
      );
      const farCloudFade = THREE.MathUtils.clamp((r * 44 - realDist) / (r * 12), 0, 1);
      this.cloudMesh.visible = !isEcoQuality && showBodyGlobe && approachFade > 0.02 && farCloudFade > 0.02;
      if (this.cloudMesh.visible) {
        this.cloudMesh.rotation.y = elapsed * 0.0045;
        (this.cloudMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.cloudMat.uniforms.uTime.value = elapsed;
        this.cloudMat.uniforms.uOpacity.value = this.params.cloudOpacity * approachFade * farCloudFade;
      }
    }

    // Update continuous Rayleigh Fresnel atmospheric scattering (handoffs smoothly to sky dome inside atmosphere!)
    const distFade = showBodyGlobe
      ? THREE.MathUtils.clamp((r * (isEcoQuality ? 75 : 145) - realDist) / (r * 24), 0, 1)
      : 0;
    const atmoH = Math.max(1, this.atmosphereThickness);
    const outerAltFade = THREE.MathUtils.clamp((camAlt - atmoH * 0.45) / (atmoH * 0.65), 0, 1);

    if (this.atmoOuterMesh && this.atmoOuterMat) {
      this.atmoOuterMesh.visible =
        showBodyGlobe &&
        (!isEcoQuality || realDist < r * 6) &&
        distFade > 0.01 &&
        outerAltFade > 0.01;
      if (this.atmoOuterMesh.visible) {
        (this.atmoOuterMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.atmoOuterMat.uniforms.uIntensity.value = this.atmoBaseOuterIntensity * distFade * outerAltFade;
      }
    }
    if (this.atmoInnerMesh && this.atmoInnerMat) {
      const innerAltFade = THREE.MathUtils.clamp((camAlt - atmoH * 0.55) / (atmoH * 0.75), 0, 1);
      // Skip inner additive atmosphere pass at low quality tiers to cut full-screen overdraw in half
      this.atmoInnerMesh.visible =
        this.dynamicQuality >= 0.42 && showBodyGlobe && distFade > 0.01 && innerAltFade > 0.01;
      if (this.atmoInnerMesh.visible) {
        (this.atmoInnerMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.atmoInnerMat.uniforms.uIntensity.value =
          this.atmoBaseInnerIntensity * distFade * innerAltFade;
      }
    }

    // Active Quadtree LOD subdivision (progressive altitude-gated depth + quality-scaled budget)
    if (!useQuadtree) return realDist;

    const now = performance.now();
    const evalInterval = this.isMobile || this.dynamicQuality < 0.5 ? 240 : 120;
    if (now - this.lastLodEvalTime < evalInterval) return realDist;
    this.lastLodEvalTime = now;

    _relShip.set(
      shipLocalPos.x - _diff.x,
      shipLocalPos.y - _diff.y,
      shipLocalPos.z - _diff.z,
    );
    const camDirLen = camDist || 1;
    _tmpDir.copy(_relCam).divideScalar(camDirLen);

    const altitudeRatio = Math.max(0, (camDist - r) / Math.max(1, r));
    const qualityMaxCap =
      this.dynamicQuality < 0.35
        ? Math.max(5, this.maxLevel - 2)
        : this.dynamicQuality < 0.65
          ? Math.max(6, this.maxLevel - 1)
          : this.maxLevel;
    const progressiveLevelCap =
      altitudeRatio > 1.2
        ? Math.min(qualityMaxCap, 3)
        : altitudeRatio > 0.45
          ? Math.min(qualityMaxCap, 5)
          : altitudeRatio > 0.16
            ? Math.min(qualityMaxCap, 7)
            : altitudeRatio > 0.045
              ? Math.min(qualityMaxCap, 9)
              : qualityMaxCap;

    const activeLeafBudget = Math.max(
      20,
      Math.round(this.maxActiveLeaves * (0.38 + 0.62 * this.dynamicQuality)),
    );

    const splitRatio = this.isMobile || this.dynamicQuality < 0.5 ? 0.90 : 0.74;
    const mergeRatio = splitRatio / 1.44;

    // Each split replaces a single leaf with four. Count pending nodes too.
    let splitsLeft = this.isMobile ? 2 : 4;
    const maxNodes = this.roots.length + 4 * Math.floor((activeLeafBudget - this.roots.length) / 3);
    let leafCount = 0;
    let maxLod = 0;

    this.workerPool.clearOwner(this.params.id);

    const visit = (node: QuadNode) => {
      const distCam = _relCam.distanceTo(node.centerMeters);
      const distShip = _relShip.distanceTo(node.centerMeters);
      const effDist = Math.max(8, Math.min(distCam, distShip) - node.chordSize * 0.52);

      const dotHorizon = node.centerUnit.dot(_tmpDir);
      const minHorizonDot = node.level === 0 ? -1 : -0.14 - Math.min(0.65, node.chordSize / r);
      const facingCamera = dotHorizon > minHorizonDot || effDist < node.chordSize * 1.85;

      const withinBudget = !!node.children ||
        (splitsLeft > 0 && this.nodeMap.size + 4 <= maxNodes && !!node.mesh);

      const wantSplit =
        facingCamera &&
        node.level < progressiveLevelCap &&
        node.chordSize / effDist > splitRatio &&
        withinBudget;

      const wantMerge =
        !facingCamera ||
        node.level > progressiveLevelCap ||
        node.chordSize / effDist < mergeRatio;

      if (!node.mesh && !node.pending && (node.level === 0 || !wantSplit)) {
        node.pending = true;
        this.workerPool.enqueue(
          this.params.id,
          this.makePatchRequest(node),
          node.level === 0 ? -1000 + node.face : effDist,
          this.applyPatchResult,
          () => {
            node.pending = false;
          },
        );
      }

      if (wantSplit) {
        if (!node.children) {
          splitsLeft--;
          const cx = node.x * 2;
          const cy = node.y * 2;
          node.children = [
            this.createNode(node.face, node.level + 1, cx, cy),
            this.createNode(node.face, node.level + 1, cx + 1, cy),
            this.createNode(node.face, node.level + 1, cx, cy + 1),
            this.createNode(node.face, node.level + 1, cx + 1, cy + 1),
          ];
        }
        let allReady = true;
        for (let i = 0; i < 4; i++) {
          const ch = node.children[i];
          if (!ch.mesh) {
            allReady = false;
            if (!ch.pending) {
              ch.pending = true;
              this.workerPool.enqueue(
                this.params.id,
                this.makePatchRequest(ch),
                effDist - ch.level * 180,
                this.applyPatchResult,
                () => {
                  ch.pending = false;
                },
              );
            }
          }
        }
        if (node.mesh) node.mesh.visible = !allReady;
        if (!allReady) {
          leafCount++;
          return;
        }

        for (let i = 0; i < 4; i++) {
          visit(node.children[i]);
        }
      } else {
        if (node.children && (wantMerge || node.chordSize / effDist < splitRatio * 0.7)) {
          this.collapseChildren(node);
        } else if (node.children) {
          for (let i = 0; i < 4; i++) {
            visit(node.children[i]);
          }
          return;
        }
        if (node.mesh) node.mesh.visible = true;
        leafCount++;
        if (node.level > maxLod) maxLod = node.level;
      }
    };

    // Prioritize the face beneath the pilot before spending the split budget.
    this.roots.sort((a, b) => a.centerMeters.distanceToSquared(_relShip) - b.centerMeters.distanceToSquared(_relShip));
    for (let i = 0; i < this.roots.length; i++) {
      visit(this.roots[i]);
    }

    this.activePatches = leafCount;
    this.maxActiveLod = maxLod;
    return realDist;
  }

  public getAltitudeInfo(origin: HierarchicalCoords, shipLocalPos: THREE.Vector3): PlanetAltitudeInfo {
    // Reuse cached height-noise sample when origin is unchanged, safely above terrain, and query point moved negligibly
    if (
      this.lastAltValid &&
      this.altInfo.altitudeAboveSurface >= 250 &&
      this.lastAltOx === origin.system.x &&
      this.lastAltOy === origin.system.y &&
      this.lastAltOz === origin.system.z &&
      this.lastAltLx === origin.local.x &&
      this.lastAltLy === origin.local.y &&
      this.lastAltLz === origin.local.z
    ) {
      const dpx = shipLocalPos.x - this.lastAltPx;
      const dpy = shipLocalPos.y - this.lastAltPy;
      const dpz = shipLocalPos.z - this.lastAltPz;
      const moveSq = dpx * dpx + dpy * dpy + dpz * dpz;
      const thresh = this.altInfo.altitudeAboveSurface > 1200 ? 64 : 4;
      if (moveSq <= thresh) {
        this.altInfo.activePatches = this.activePatches;
        this.altInfo.maxActiveLod = this.maxActiveLod;
        return this.altInfo;
      }
    }

    diffMeters(this.coords, origin, _diff);
    const rx = shipLocalPos.x - _diff.x;
    const ry = shipLocalPos.y - _diff.y;
    const rz = shipLocalPos.z - _diff.z;
    const dist = Math.hypot(rx, ry, rz) || 1;
    const nx = rx / dist;
    const ny = ry / dist;
    const nz = rz / dist;
    _tmpNormal.set(nx, ny, nz);

    const terrainCheckLimit = this.params.radius + this.params.heightScale * 2.5 + 8000;
    const groundH =
      dist < terrainCheckLimit
        ? sampleSurfaceHeightOnly(
            nx,
            ny,
            nz,
            this.params.seed,
            this.params.heightScale,
            this.params.biome,
          )
        : 0;
    const alt = dist - (this.params.radius + groundH);
    const inAtmosphere = this.hasAtmosphere && alt < this.atmosphereThickness;

    this.altInfo.distanceToCenter = dist;
    this.altInfo.altitudeAboveSurface = alt;
    this.altInfo.surfaceNormal.copy(_tmpNormal);
    this.altInfo.inAtmosphere = inAtmosphere;
    this.altInfo.activePatches = this.activePatches;
    this.altInfo.maxActiveLod = this.maxActiveLod;

    this.lastAltValid = true;
    this.lastAltOx = origin.system.x;
    this.lastAltOy = origin.system.y;
    this.lastAltOz = origin.system.z;
    this.lastAltLx = origin.local.x;
    this.lastAltLy = origin.local.y;
    this.lastAltLz = origin.local.z;
    this.lastAltPx = shipLocalPos.x;
    this.lastAltPy = shipLocalPos.y;
    this.lastAltPz = shipLocalPos.z;
    return this.altInfo;
  }

  public getArrivalPose(
    sunDir: THREE.Vector3,
    mode: 'low-orbit' | 'orbital-arrival',
  ): { offsetFromPlanet: THREE.Vector3; quaternion: THREE.Quaternion } {
    const side = new THREE.Vector3(-sunDir.z, 0.22, sunDir.x).normalize();
    const north = new THREE.Vector3(0, 1, 0);

    if (mode === 'orbital-arrival' || this.params.biome === 'gas-giant') {
      const vantageDir = sunDir
        .clone()
        .multiplyScalar(0.37)
        .addScaledVector(side, 0.8)
        .addScaledVector(north, 0.22)
        .normalize();
      const distFactor = this.params.hasRings ? 3.25 : 2.65;
      const offsetFromPlanet = vantageDir.clone().multiplyScalar(this.params.radius * distFactor);
      const lookDir = vantageDir.clone().negate().normalize();
      const mat = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), lookDir, north);
      return { offsetFromPlanet, quaternion: new THREE.Quaternion().setFromRotationMatrix(mat) };
    }

    let bestDir = sunDir.clone().multiplyScalar(0.65).addScaledVector(side, 0.72).normalize();
    let bestHeight = this.params.heightScale * 0.4;
    const candidate = new THREE.Vector3();

    for (let i = 0; i < 32; i++) {
      const az = (i / 32) * Math.PI * 1.15 - 0.55;
      const latShift = ((i % 5) - 2) * 0.16;
      candidate
        .copy(sunDir)
        .multiplyScalar(Math.cos(az) * 0.85)
        .addScaledVector(side, Math.sin(az) * 0.85)
        .addScaledVector(north, latShift)
        .normalize();

      const sample = samplePlanetTerrain(
        candidate.x,
        candidate.y,
        candidate.z,
        this.params.seed,
        this.params.heightScale,
        this.params.biome,
        5,
      );
      if (!sample.isOcean && sample.norm > 0.22 && sample.norm < 0.76) {
        bestDir.copy(candidate);
        bestHeight = sample.height;
        break;
      }
    }

    const altitudeAboveLocal = Math.max(1200, Math.min(8500, this.params.radius * 0.0028));
    const offsetFromPlanet = bestDir
      .clone()
      .multiplyScalar(this.params.radius + bestHeight + altitudeAboveLocal);

    const forward = new THREE.Vector3().crossVectors(bestDir, north);
    if (forward.lengthSq() < 0.01) forward.set(1, 0, 0);
    forward.normalize();
    forward.addScaledVector(bestDir, -0.08).normalize();

    const mat = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), forward, bestDir);
    return { offsetFromPlanet, quaternion: new THREE.Quaternion().setFromRotationMatrix(mat) };
  }

  public setDetailedSurface(enabled: boolean): void {
    const shader = enabled ? ORBITAL_PLANET_FRAG : orbitalLight;
    for (const mat of [this.orbitalMat, this.terrainMat]) {
      if (mat.fragmentShader === shader) continue;
      mat.fragmentShader = shader;
      mat.needsUpdate = true;
    }
  }

  public setLowQualityShader(low: boolean): void {
    const val = low ? 1.0 : 0.0;
    if (this.orbitalMat.uniforms.uIsMobile) this.orbitalMat.uniforms.uIsMobile.value = val;
    if (this.terrainMat.uniforms.uIsMobile) this.terrainMat.uniforms.uIsMobile.value = val;
    if (this.cloudMat?.uniforms.uIsMobile) this.cloudMat.uniforms.uIsMobile.value = val;
  }

  public setDynamicQuality(level: number): void {
    const q = THREE.MathUtils.clamp(level, 0, 1);
    this.dynamicQuality = q;
    if (this.orbitalMat.uniforms.uQuality) this.orbitalMat.uniforms.uQuality.value = q;
    if (this.terrainMat.uniforms.uQuality) this.terrainMat.uniforms.uQuality.value = q;
    if (this.cloudMat?.uniforms.uQuality) this.cloudMat.uniforms.uQuality.value = q;
    for (let i = 0; i < this.gasCloudLayers.length; i++) {
      if (this.gasCloudLayers[i].mat.uniforms.uQuality) {
        this.gasCloudLayers[i].mat.uniforms.uQuality.value = q;
      }
    }
    const rockFactor = 0.28 + 0.72 * q;
    for (let i = 0; i < this.ringAsteroidMeshes.length; i++) {
      const maxCount = this.ringAsteroidMaxCounts[i] ?? 0;
      if (maxCount > 0) {
        this.ringAsteroidMeshes[i].count = Math.max(6, Math.round(maxCount * rockFactor));
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.releaseLod();
    this.geometriesToDispose.forEach((g) => g.dispose());
    this.materialsToDispose.forEach((m) => m.dispose());
  }
}
