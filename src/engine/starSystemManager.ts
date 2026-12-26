import * as THREE from 'three';
import {
  diffMeters,
  type FloatVec3,
  type HierarchicalCoords,
  type IntVec3,
} from './coordinates';
import { getBiomeFrenchLabel } from './planetNoise';
import {
  buildPatchData,
  type PatchRequest,
  type PatchResult,
} from './planetPatchBuilder';
import { createPlanetTextures, type PlanetTextureSet } from './planetTextures';
import {
  ProceduralPlanet,
  type PlanetAltitudeInfo,
  type PlanetWorkerPool,
} from './proceduralPlanet';
import {
  DISTANT_GALAXIES,
  generateGalacticStars,
  generateSectorProfile,
  generateStarSystem,
  getSpectralTempK,
  systemCellKey,
  type DistantGalaxySpec,
  type NeighborStarSpec,
  type StarSystemSpec,
} from './starSystemGenerator';
import type { SpaceTextureSet } from './textures';
import type { MapBodyNode, MapGalaxyNode, MapStarNode, QualityMode, TargetKind } from './types';

interface QueuedPatchJob {
  ownerId: string;
  req: PatchRequest;
  priority: number;
  onResult: (res: PatchResult) => void;
  onCancel?: () => void;
}

/**
 * Shared 2-worker pool for Cube-Sphere Quadtree patch synthesis.
 * Caps mobile CPU/memory footprint while streaming high-detail terrain smoothly.
 */
class SharedPlanetWorkerPool implements PlanetWorkerPool {
  private workers: Worker[] = [];
  private workerBusy: boolean[] = [];
  private workerActiveKeys: Array<string | null> = [];
  private callbacks = new Map<string, { onResult: (res: PatchResult) => void; onCancel?: () => void }>();
  private queue: QueuedPatchJob[] = [];
  private maxInFlight: number;
  private inFlightCount = 0;
  private fallbackScheduled = false;
  private disposed = false;

  constructor(isMobile: boolean) {
    this.maxInFlight = isMobile ? 5 : 8;
    const workerCount = 2;
    try {
      for (let i = 0; i < workerCount; i++) {
        const w = new Worker(new URL('./planetWorker.ts', import.meta.url), { type: 'module' });
        const idx = i;
        w.onmessage = (e: MessageEvent<PatchResult>) => {
          this.workerBusy[idx] = false;
          this.inFlightCount = Math.max(0, this.inFlightCount - 1);
          const result = e.data;
          if (this.workerActiveKeys[idx] === result.key) {
            this.workerActiveKeys[idx] = null;
          }
          const entry = this.callbacks.get(result.key);
          this.callbacks.delete(result.key);
          if (!this.disposed && entry) {
            entry.onResult(result);
          }
          this.pump();
        };
        w.onerror = () => {
          this.workerBusy[idx] = false;
          this.inFlightCount = Math.max(0, this.inFlightCount - 1);
          const failedKey = this.workerActiveKeys[idx];
          this.workerActiveKeys[idx] = null;
          if (failedKey) {
            const entry = this.callbacks.get(failedKey);
            this.callbacks.delete(failedKey);
            entry?.onCancel?.();
          }
          this.pump();
        };
        this.workers.push(w);
        this.workerBusy.push(false);
        this.workerActiveKeys.push(null);
      }
    } catch {
      this.workers = [];
      this.workerBusy = [];
      this.workerActiveKeys = [];
    }
  }

  public enqueue(
    ownerId: string,
    req: PatchRequest,
    priority: number,
    onResult: (res: PatchResult) => void,
    onCancel?: () => void,
  ): void {
    if (this.disposed) return;
    if (this.callbacks.has(req.key)) return;
    this.queue.push({ ownerId, req, priority, onResult, onCancel });
    this.pump();
  }

  public clearOwner(ownerId: string): void {
    if (this.queue.length === 0) return;
    const kept: QueuedPatchJob[] = [];
    for (let i = 0; i < this.queue.length; i++) {
      const job = this.queue[i];
      if (job.ownerId === ownerId) {
        job.onCancel?.();
      } else {
        kept.push(job);
      }
    }
    this.queue = kept;
  }

  private pump(): void {
    if (this.disposed || this.queue.length === 0) return;

    // Fallback synchronous path if Web Workers are unavailable
    if (this.workers.length === 0) {
      if (this.fallbackScheduled) return;
      this.fallbackScheduled = true;
      requestAnimationFrame(() => {
        this.fallbackScheduled = false;
        if (this.disposed) return;
        this.queue.sort((a, b) => a.priority - b.priority);
        const job = this.queue.shift();
        if (job) job.onResult(buildPatchData(job.req));
        this.pump();
      });
      return;
    }

    if (this.inFlightCount >= this.maxInFlight) return;

    this.queue.sort((a, b) => a.priority - b.priority);

    for (let i = 0; i < this.workers.length && this.queue.length > 0; i++) {
      if (this.workerBusy[i]) continue;
      if (this.inFlightCount >= this.maxInFlight) break;
      const job = this.queue.shift()!;
      if (this.callbacks.has(job.req.key)) {
        job.onCancel?.();
        continue;
      }
      this.workerBusy[i] = true;
      this.workerActiveKeys[i] = job.req.key;
      this.inFlightCount += 1;
      this.callbacks.set(job.req.key, { onResult: job.onResult, onCancel: job.onCancel });
      this.workers[i].postMessage(job.req);
    }
  }

  public dispose(): void {
    this.disposed = true;
    for (const job of this.queue) {
      job.onCancel?.();
    }
    this.queue.length = 0;
    for (const entry of this.callbacks.values()) {
      entry.onCancel?.();
    }
    this.callbacks.clear();
    for (const w of this.workers) {
      w.terminate();
    }
    this.workers.length = 0;
    this.workerBusy.length = 0;
    this.workerActiveKeys.length = 0;
  }
}

export interface SelectableCelestialTarget {
  id: string;
  kind: TargetKind;
  name: string;
  kindLabel: string;
  coords: HierarchicalCoords;
  radius: number;
  renderPos: THREE.Vector3;
  realDist: number;
  planetRef?: ProceduralPlanet;
  neighborRef?: NeighborStarSpec;
  galaxyRef?: DistantGalaxySpec;
  isHostStar?: boolean;
}

export interface SystemUpdateResult {
  sunDirection: THREE.Vector3;
  closestBody: ProceduralPlanet | null;
  closestSurfaceDist: number;
  closestAltInfo: PlanetAltitudeInfo | null;
  activeLod: number;
  activePatches: number;
}

const HOST_STAR_SHELL = 1.38e8; // 138,000 km inside camera.far = 250,000 km
const NEIGHBOR_STAR_SHELL = 1.65e8; // 165,000 km inside camera.far = 250,000 km

const _diff: FloatVec3 = { x: 0, y: 0, z: 0 };
const _sunDir = new THREE.Vector3(0.68, 0.24, -0.69).normalize();
const _pickProj = new THREE.Vector3();
const _pickDir = new THREE.Vector3();
const _pickWorld = new THREE.Vector3();
const _zeroVec = new THREE.Vector3();
const _hostTargetPosScratch = new THREE.Vector3();
const _starTargetPosScratch = new THREE.Vector3();
const _galaxyTargetPosScratch = new THREE.Vector3();
const _planetTargetPosScratch = new THREE.Vector3();

const GALACTIC_STAR_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute float aSize;
uniform float uPixelRatio;
uniform float uTime;

varying vec3 vColor;
varying float vTwinkle;
varying float vBright;

void main() {
  vColor = color;
  vTwinkle = 1.0;
  vBright = smoothstep(3.1, 5.2, aSize);
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uPixelRatio * (1.0 + vBright * 0.42), 2.8, 14.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const GALACTIC_STAR_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uQuality;
varying vec3 vColor;
varying float vTwinkle;
varying float vBright;

void main() {
  #include <logdepthbuf_fragment>
  vec2 uv = gl_PointCoord - vec2(0.5);
  float r2 = dot(uv, uv) * 4.0;
  if (r2 > 1.0) discard;

  // Broader footprint on small stars reduces subpixel flicker under motion.
  float halo = exp(-r2 * mix(3.2, 5.2, vBright));
  float core = exp(-r2 * mix(7.5, 22.0, vBright));
  float spikes = 0.0;
  if (uQuality > 0.42 && vBright > 0.08) {
    float spikeX = exp(-abs(uv.y) * 30.0) * exp(-abs(uv.x) * 5.2);
    float spikeY = exp(-abs(uv.x) * 30.0) * exp(-abs(uv.y) * 5.2);
    spikes = (spikeX + spikeY) * vBright * 0.36;
  }

  float hdrBoost = mix(0.54, 1.92, vBright);
  vec3 col = (vColor * (halo * 0.62 + spikes * 0.85) + vec3(1.0) * core * 0.95) * hdrBoost;
  float alpha = clamp((halo * 0.72 + core * 0.58 + spikes * 0.65) * vTwinkle, 0.0, 1.0);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STAR_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  vObjPos = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const STAR_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uIsMobile;
uniform vec3 uCoreColor;
uniform vec3 uEdgeColor;
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
  p = vec3(dot(p, vec3(127.1, 311.7, 74.7)),
           dot(p, vec3(269.5, 183.3, 246.1)),
           dot(p, vec3(113.5, 271.9, 124.6)));
  return fract(sin(p) * 43758.5453123);
}

float snoise(vec3 x) {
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

// Staggered 2x2x2 (8-cell) Voronoi cellular convection granules (~3.4x faster with zero seams)
float plasmaCells(vec3 p) {
  vec3 base = floor(p - 0.5);
  vec3 f = p - base;
  float minD = 2.0;
  for (int dz = 0; dz <= 1; dz++) {
    for (int dy = 0; dy <= 1; dy++) {
      for (int dx = 0; dx <= 1; dx++) {
        vec3 off = vec3(float(dx), float(dy), float(dz));
        vec3 rnd = hash33(base + off);
        vec3 diff = off + 0.5 + 0.34 * sin(uTime * 0.45 + 6.2831 * rnd) - f;
        minD = min(minD, dot(diff, diff));
      }
    }
  }
  return sqrt(minD);
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * snoise(p);
    p = p * 2.15 + vec3(13.7, -7.2, 5.4);
    a *= 0.5;
  }
  return v;
}

float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * snoise(p);
    p = p * 2.15 + vec3(13.7, -7.2, 5.4);
    a *= 0.5;
  }
  return v;
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 p = vObjPos;
  float t = uTime * 0.065;

  vec3 warp = (uIsMobile > 0.5
    ? vec3(
        fbm3(p * 4.2 + vec3(t, -t * 0.35, 0.0)),
        fbm3(p * 4.2 + vec3(0.0, t * 0.5, -t * 0.4) + 4.1),
        fbm3(p * 4.2 + vec3(-t * 0.4, 0.0, t * 0.6) + 8.3)
      )
    : vec3(
        fbm(p * 4.2 + vec3(t, -t * 0.35, 0.0)),
        fbm(p * 4.2 + vec3(0.0, t * 0.5, -t * 0.4) + 4.1),
        fbm(p * 4.2 + vec3(-t * 0.4, 0.0, t * 0.6) + 8.3)
      )) * 0.14;

  float macroBrightness = fbm3((p + warp) * 5.8 + vec3(t * 0.3));
  float granules = 1.0 - smoothstep(0.04, 0.78, plasmaCells((p + warp * 0.5) * 26.0));
  float fineCells = uIsMobile > 0.5
    ? 0.5 + 0.5 * snoise(p * 56.0 + vec3(t * 0.85))
    : 1.0 - smoothstep(0.05, 0.74, plasmaCells(p * 56.0 + vec3(t * 0.85)));

  // Rare, compact realistic sunspot pores (~2-3% disc coverage) with bright faculae rims
  float spotNoise = fbm3(p * 8.5 - warp * 1.1) * 0.65 + snoise(p * 17.5 + warp) * 0.35;
  float umbra = smoothstep(0.185, 0.125, spotNoise);
  float penumbra = smoothstep(0.225, 0.175, spotNoise) * (1.0 - umbra);
  float faculae = smoothstep(0.22, 0.255, spotNoise) * (1.0 - smoothstep(0.255, 0.31, spotNoise));

  float ndv = clamp(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0, 1.0);
  float limb = pow(ndv, 0.44);

  // Blazing HDR incandescent photosphere calibrated for ACES Filmic tone mapping
  vec3 whiteHot = mix(uCoreColor, vec3(1.0, 0.98, 0.88), 0.78) * 2.35;
  vec3 warmCell = mix(uEdgeColor, uCoreColor, 0.45) * 1.18;
  float cellMix = clamp(pow(granules, 1.15) * 0.68 + fineCells * 0.32, 0.0, 1.0);
  vec3 photosphere = mix(warmCell, whiteHot, 0.30 + 0.70 * cellMix);
  photosphere *= mix(0.84, 1.22, macroBrightness);

  vec3 col = mix(uEdgeColor * 1.08, photosphere, 0.38 + 0.62 * limb);
  col = mix(col, uEdgeColor * 0.16, penumbra * 0.62);
  col = mix(col, vec3(0.012, 0.0025, 0.0006), umbra * 0.92);
  col += (uCoreColor + vec3(0.45)) * faculae * 0.72;

  // Blinding chromosphere rim scatter with subtle magnetic flare surge
  float rimSurge = 0.85 + 0.25 * snoise(p * 11.0 + vec3(t * 2.2, -t * 1.4, t * 1.8));
  col += mix(uEdgeColor, vec3(1.0, 0.90, 0.66), 0.48) * pow(1.0 - ndv, 2.8) * 1.12 * rimSurge;

  gl_FragColor = vec4(max(vec3(0.0), col), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Volumetric 3D animated hydrogen plasma prominences & radial solar wind streamers
const STAR_FLARE_SHELL_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
void main() {
  vObjPos = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const STAR_FLARE_SHELL_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform vec3 uCoreColor;
uniform vec3 uEdgeColor;
varying vec3 vObjPos;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float snoise(vec3 x) {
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
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  // BackSide corona sphere: peaks just off the solar photosphere limb and streams radially outward
  float edge = clamp(-dot(N, V), 0.0, 1.0);
  float innerLimb = smoothstep(0.02, 0.72, edge) * pow(edge, 1.65);
  float outerWindFade = smoothstep(0.0, 0.65, edge) * pow(edge, 3.1);

  float t = uTime * 0.24;
  vec3 p = vObjPos * 6.2;
  float loopA = 1.0 - abs(snoise(p + vec3(t, -t * 0.6, t * 0.3)) * 2.0 - 1.0);
  float loopB = 1.0 - abs(snoise(p * 2.2 - vec3(t * 0.8, t * 0.5, -t)) * 2.0 - 1.0);
  float prominences = pow(clamp(loopA * 0.58 + loopB * 0.52, 0.0, 1.0), 2.4);

  // Anisotropic radial solar wind rays sweeping around limb tangent
  vec3 windDir = normalize(vObjPos - V * dot(vObjPos, V));
  float windStreamers = snoise(windDir * 9.5 + vec3(t * 0.4, -t * 0.3, t * 0.5))
                      * snoise(windDir * 19.0 - vec3(t * 0.7));
  windStreamers = pow(clamp(windStreamers * 1.45, 0.0, 1.0), 1.6);

  float alpha = clamp(innerLimb * (0.48 + prominences * 1.08) + outerWindFade * windStreamers * 0.95, 0.0, 0.96);
  if (alpha < 0.01) discard;

  vec3 col = mix(uEdgeColor, mix(uCoreColor, vec3(1.0, 0.95, 0.82), 0.58), prominences * 0.68 + windStreamers * 0.36);
  col *= 0.92 + prominences * 0.95 + windStreamers * 0.58;
  gl_FragColor = vec4(max(vec3(0.0), col * alpha), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createAnamorphicFlareTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    const vFade = Math.exp(-ny * ny * 14.0);
    for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1;
      const hFade = Math.exp(-Math.abs(nx) * 3.8) * Math.max(0, 1 - Math.abs(nx));
      const core = Math.exp(-(nx * nx * 28.0 + ny * ny * 18.0));
      const a = Math.min(1, vFade * hFade * 0.85 + core * 0.9);
      const idx = (y * w + x) * 4;
      // Classic Star Citizen subtle cool-blue anamorphic edge with warm incandescent center
      d[idx] = Math.round(180 + core * 75);
      d[idx + 1] = Math.round(215 + core * 40);
      d[idx + 2] = 255;
      d[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class StarSystemManager {
  public readonly group: THREE.Group;
  public currentSpec!: StarSystemSpec;
  public planets: ProceduralPlanet[] = [];
  public neighbors: NeighborStarSpec[] = [];

  private readonly universeSeed: number;
  private isMobile: boolean;
  private readonly maxAnisotropy: number;
  private readonly spaceTextures: SpaceTextureSet;
  private readonly sharedPlanetTextures: PlanetTextureSet;
  private readonly workerPool: SharedPlanetWorkerPool;

  private systemContainer: THREE.Group;
  private hostStarGroup: THREE.Group | null = null;
  private hostStarMat: THREE.ShaderMaterial | null = null;
  private hostStarFlareMat: THREE.ShaderMaterial | null = null;
  private hostStarCoronaOuter: THREE.Sprite | null = null;
  private hostStarCoronaInner: THREE.Sprite | null = null;
  private hostStarAnamorphic: THREE.Sprite | null = null;
  private hostStarFlareMesh: THREE.Mesh | null = null;
  private anamorphicTex: THREE.CanvasTexture;
  private hostStarRenderPos = new THREE.Vector3();
  private hostStarRealDist = 1e7;
  private detailedSurface = false;
  private dynamicQuality = 0.85;

  private neighborGroup: THREE.Group;
  private galacticPoints: THREE.Points | null = null;
  private galacticStarMat: THREE.ShaderMaterial | null = null;
  private neighborEntries: Array<{
    spec: NeighborStarSpec;
    dir: THREE.Vector3;
    realDist: number;
    mag: number;
  }> = [];
  private featuredMenuNeighbors: NeighborStarSpec[] = [];

  private transientGeos: THREE.BufferGeometry[] = [];
  private transientMats: THREE.Material[] = [];
  private updateResult: SystemUpdateResult = {
    sunDirection: _sunDir,
    closestBody: null,
    closestSurfaceDist: Infinity,
    closestAltInfo: null,
    activeLod: 0,
    activePatches: 0,
  };

  constructor(
    universeSeed: number,
    isMobile: boolean,
    maxAnisotropy: number,
    spaceTextures: SpaceTextureSet,
  ) {
    this.universeSeed = universeSeed;
    this.isMobile = isMobile;
    this.maxAnisotropy = maxAnisotropy;
    this.spaceTextures = spaceTextures;
    this.sharedPlanetTextures = createPlanetTextures(universeSeed, maxAnisotropy, isMobile);
    this.anamorphicTex = createAnamorphicFlareTexture();
    this.workerPool = new SharedPlanetWorkerPool(isMobile);

    this.group = new THREE.Group();
    this.group.name = 'StarSystemRoot';

    this.systemContainer = new THREE.Group();
    this.systemContainer.name = 'ActiveStarSystem';
    this.group.add(this.systemContainer);

    this.neighborGroup = new THREE.Group();
    this.neighborGroup.name = 'ReachableNeighborStars';
    this.group.add(this.neighborGroup);
  }

  private clearActiveSystem(): void {
    for (const p of this.planets) {
      this.systemContainer.remove(p.group);
      p.dispose();
    }
    this.planets.length = 0;

    if (this.hostStarGroup) {
      this.systemContainer.remove(this.hostStarGroup);
      this.hostStarGroup = null;
      this.hostStarMat = null;
      this.hostStarFlareMat = null;
      this.hostStarFlareMesh = null;
      this.hostStarCoronaInner = null;
      this.hostStarCoronaOuter = null;
      this.hostStarAnamorphic = null;
    }

    if (this.galacticPoints) {
      this.neighborGroup.remove(this.galacticPoints);
      this.galacticPoints = null;
      this.galacticStarMat = null;
    }
    this.neighborEntries.length = 0;
    this.featuredMenuNeighbors.length = 0;

    for (const g of this.transientGeos) g.dispose();
    for (const m of this.transientMats) m.dispose();
    this.transientGeos.length = 0;
    this.transientMats.length = 0;
  }

  /**
   * Deterministically loads a star system (host star, 4-10 planets, orbiting moons,
   * and surrounding reachable neighboring stars), unloading the previous system cleanly.
   */
  public loadSystem(galaxy: IntVec3, sector: IntVec3, system: IntVec3): StarSystemSpec {
    const targetKey = systemCellKey(galaxy, sector, system);
    if (this.currentSpec && this.currentSpec.key === targetKey && this.planets.length > 0) {
      return this.currentSpec;
    }

    this.clearActiveSystem();

    const spec = generateStarSystem(this.universeSeed, galaxy, sector, system);
    this.currentSpec = spec;

    // 1. Build radiant convective host star (animated plasma photosphere + corona + anamorphic flare)
    const starGroup = new THREE.Group();
    starGroup.name = `HostStar_${spec.star.name}`;

    const discGeo = new THREE.SphereGeometry(
      spec.star.radius,
      this.isMobile ? 24 : 44,
      this.isMobile ? 18 : 32,
    );
    this.transientGeos.push(discGeo);
    const discMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uIsMobile: { value: this.isMobile ? 1.0 : 0.0 },
        uCoreColor: { value: new THREE.Color(spec.star.colorHex) },
        uEdgeColor: { value: new THREE.Color(spec.star.coronaHex) },
      },
      fog: false,
    });
    this.transientMats.push(discMat);
    this.hostStarMat = discMat;
    const discMesh = new THREE.Mesh(discGeo, discMat);
    discMesh.renderOrder = 0;
    starGroup.add(discMesh);

    // 3D animated hydrogen plasma prominence & radial solar wind corona shell
    const flareGeo = new THREE.SphereGeometry(
      spec.star.radius * 1.34,
      this.isMobile ? 20 : 36,
      this.isMobile ? 14 : 24,
    );
    this.transientGeos.push(flareGeo);
    const flareMat = new THREE.ShaderMaterial({
      vertexShader: STAR_FLARE_SHELL_VERT,
      fragmentShader: STAR_FLARE_SHELL_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCoreColor: { value: new THREE.Color(spec.star.colorHex) },
        uEdgeColor: { value: new THREE.Color(spec.star.coronaHex) },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    });
    this.transientMats.push(flareMat);
    this.hostStarFlareMat = flareMat;
    const flareMesh = new THREE.Mesh(flareGeo, flareMat);
    flareMesh.renderOrder = 1;
    this.hostStarFlareMesh = flareMesh;
    starGroup.add(flareMesh);

    const innerCoronaMat = new THREE.SpriteMaterial({
      map: this.spaceTextures.starCorona,
      color: spec.star.colorHex,
      transparent: true,
      opacity: 0.52,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.transientMats.push(innerCoronaMat);
    const innerCorona = new THREE.Sprite(innerCoronaMat);
    innerCorona.scale.setScalar(spec.star.radius * 2.5);
    starGroup.add(innerCorona);

    const outerCoronaMat = new THREE.SpriteMaterial({
      map: this.sharedPlanetTextures.pointGlow,
      color: spec.star.coronaHex,
      transparent: true,
      opacity: 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.transientMats.push(outerCoronaMat);
    const outerCorona = new THREE.Sprite(outerCoronaMat);
    outerCorona.scale.setScalar(spec.star.radius * 4.2);
    starGroup.add(outerCorona);

    const anamorphicMat = new THREE.SpriteMaterial({
      map: this.anamorphicTex,
      color: spec.star.colorHex,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.transientMats.push(anamorphicMat);
    const anamorphic = new THREE.Sprite(anamorphicMat);
    anamorphic.scale.set(spec.star.radius * 9.5, spec.star.radius * 1.0, 1);
    starGroup.add(anamorphic);

    this.hostStarGroup = starGroup;
    this.hostStarCoronaInner = innerCorona;
    this.hostStarCoronaOuter = outerCorona;
    this.hostStarAnamorphic = anamorphic;
    this.systemContainer.add(starGroup);

    // 2. Instantiate all planets and moons of this system (zero-lag GPU 3D orbital shader + async Quadtree)
    for (const bodySpec of spec.bodies) {
      const body = new ProceduralPlanet(
        bodySpec.params,
        bodySpec.coords,
        this.isMobile,
        this.maxAnisotropy,
        this.sharedPlanetTextures,
        this.workerPool,
        spec.star.lightHex,
        this.spaceTextures.rockAlbedo,
        this.spaceTextures.rockBump,
      );
      if (this.detailedSurface) body.setDetailedSurface(true);
      this.planets.push(body);
      this.systemContainer.add(body.group);
    }

    // 3. Build complete galactic catalog so visible stars are crisp, varied in size, and targetable
    const starBudget = this.isMobile ? 850 : 1350;
    this.neighbors = generateGalacticStars(this.universeSeed, spec.star.coords, starBudget);

    const nCount = this.neighbors.length;
    const starPos = new Float32Array(nCount * 3);
    const starCol = new Float32Array(nCount * 3);
    const starSizes = new Float32Array(nCount);
    const tmpColor = new THREE.Color();

    for (let i = 0; i < nCount; i++) {
      const nSpec = this.neighbors[i];
      diffMeters(nSpec.coords, spec.star.coords, _diff);
      const dist = Math.hypot(_diff.x, _diff.y, _diff.z) || 1;
      const dir = new THREE.Vector3(_diff.x / dist, _diff.y / dist, _diff.z / dist);
      const mag = Math.min(1, Math.max(0, nSpec.apparentMag ?? 0.6));
      const p = Math.pow(mag, 1.85);

      starPos[i * 3] = dir.x * NEIGHBOR_STAR_SHELL;
      starPos[i * 3 + 1] = dir.y * NEIGHBOR_STAR_SHELL;
      starPos[i * 3 + 2] = dir.z * NEIGHBOR_STAR_SHELL;

      tmpColor.setHex(nSpec.colorHex);
      const lum = 0.34 + p * 0.92;
      starCol[i * 3] = tmpColor.r * lum;
      starCol[i * 3 + 1] = tmpColor.g * lum;
      starCol[i * 3 + 2] = tmpColor.b * lum;
      starSizes[i] = 1.2 + p * 4.6;

      this.neighborEntries.push({
        spec: nSpec,
        dir,
        realDist: dist,
        mag,
      });
    }

    // Keep top 14 closest stars cleanly ordered for quick Menu destination browsing
    this.featuredMenuNeighbors = [...this.neighborEntries]
      .sort((a, b) => a.realDist - b.realDist)
      .slice(0, 14)
      .map((e) => e.spec);

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
    this.transientGeos.push(starGeo);

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const starMat = new THREE.ShaderMaterial({
      vertexShader: GALACTIC_STAR_VERT,
      fragmentShader: GALACTIC_STAR_FRAG,
      uniforms: {
        uPixelRatio: { value: dpr },
        uTime: { value: 0 },
        uQuality: { value: this.dynamicQuality },
      },
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: true,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    });
    this.transientMats.push(starMat);
    this.galacticStarMat = starMat;

    const starPoints = new THREE.Points(starGeo, starMat);
    starPoints.frustumCulled = false;
    starPoints.renderOrder = -990;
    this.galacticPoints = starPoints;
    this.neighborGroup.add(starPoints);

    this.applyDynamicQualityToScene();

    return spec;
  }

  public getHeroPlanet(): ProceduralPlanet | null {
    return (
      this.planets.find((p) => p.params.id === this.currentSpec.heroPlanetId) ??
      this.planets[0] ??
      null
    );
  }

  public findPlanetById(id: string | null): ProceduralPlanet | null {
    if (!id) return null;
    return this.planets.find((p) => p.params.id === id) ?? null;
  }

  public findNeighborById(id: string | null): NeighborStarSpec | null {
    if (!id) return null;
    return this.neighbors.find((n) => n.id === id) ?? null;
  }

  /**
   * Updates host star, all planetary bodies (Quadtree LOD strictly on single closest solid body),
   * and neighboring reachable stars on the distant celestial shell.
   */
  public update(
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3,
    shipLocalPos: THREE.Vector3,
    elapsed: number,
    frustum?: THREE.Frustum,
    flightSpeed = 0,
  ): SystemUpdateResult {
    // 1. Update host star position & real sunDirection vector for planetary + ship lighting
    if (this.hostStarGroup) {
      diffMeters(this.currentSpec.star.coords, origin, _diff);
      const dist = Math.hypot(_diff.x, _diff.y, _diff.z) || 1;
      this.hostStarRealDist = dist;

      _sunDir.set(_diff.x / dist, _diff.y / dist, _diff.z / dist);

      let inv = 1;
      if (dist > HOST_STAR_SHELL) {
        inv = HOST_STAR_SHELL / dist;
        this.hostStarRenderPos.set(_diff.x * inv, _diff.y * inv, _diff.z * inv);
      } else {
        this.hostStarRenderPos.set(_diff.x, _diff.y, _diff.z);
      }
      this.hostStarGroup.position.copy(this.hostStarRenderPos);
      this.hostStarGroup.scale.setScalar(inv);

      const starR = this.currentSpec.star.radius;
      if (this.hostStarMat) {
        this.hostStarMat.uniforms.uTime.value = elapsed;
      }
      if (this.hostStarFlareMat) {
        this.hostStarFlareMat.uniforms.uTime.value = elapsed;
      }
      if (this.galacticStarMat) {
        this.galacticStarMat.uniforms.uTime.value = elapsed;
      }
      if (this.hostStarCoronaInner) {
        const s = Math.min(dist * 0.14, Math.max(starR * 2.5, dist * 0.032));
        this.hostStarCoronaInner.scale.setScalar(s);
      }
      if (this.hostStarCoronaOuter) {
        const s = Math.min(dist * 0.24, Math.max(starR * 4.3, dist * 0.068));
        this.hostStarCoronaOuter.scale.setScalar(s);
      }
      if (this.hostStarAnamorphic) {
        const w = Math.min(dist * 0.45, Math.max(starR * 9.5, dist * 0.14));
        const h = w * 0.095;
        this.hostStarAnamorphic.scale.set(w, h, 1);
      }
    }

    // 2. Identify the single closest solid body & closest overall body (for 60 FPS mobile LOD budget)
    let closestBody: ProceduralPlanet | null = null;
    let closestSurfaceDist = Infinity;
    let closestSolidForLod: ProceduralPlanet | null = null;
    let closestSolidScore = Infinity;

    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      diffMeters(p.coords, origin, _diff);
      const rx = shipLocalPos.x - _diff.x;
      const ry = shipLocalPos.y - _diff.y;
      const rz = shipLocalPos.z - _diff.z;
      const centerDist = Math.hypot(rx, ry, rz);
      const surfDist = Math.max(0, centerDist - p.params.radius);

      if (surfDist < closestSurfaceDist) {
        closestSurfaceDist = surfDist;
        closestBody = p;
      }

      if (p.params.biome !== 'gas-giant' && centerDist < p.params.radius * 3.5) {
        const score = centerDist / p.params.radius;
        if (score < closestSolidScore) {
          closestSolidScore = score;
          closestSolidForLod = p;
        }
      }
    }

    // 3. Update every planet & moon (3-tier continuous transitions + real sunDir Fresnel atmosphere + frustum culling)
    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      const allowLod = p === closestSolidForLod && (flightSpeed < 200000 || closestSurfaceDist < 5000);
      p.update(origin, cameraLocalPos, shipLocalPos, elapsed, allowLod, _sunDir, frustum);
    }

    let closestAltInfo: PlanetAltitudeInfo | null = null;
    if (closestBody) {
      closestAltInfo = closestBody.getAltitudeInfo(origin, shipLocalPos);
    }

    // 4. Keep entire galactic catalog centered on camera shell (planets & ship properly occlude stars via depthTest: true)
    this.neighborGroup.position.copy(cameraLocalPos);

    this.updateResult.sunDirection = _sunDir;
    this.updateResult.closestBody = closestBody;
    this.updateResult.closestSurfaceDist = closestSurfaceDist;
    this.updateResult.closestAltInfo = closestAltInfo;
    this.updateResult.activeLod = closestAltInfo?.maxActiveLod ?? 0;
    this.updateResult.activePatches = closestAltInfo?.activePatches ?? 0;
    return this.updateResult;
  }

  private buildStarTarget(
    spec: NeighborStarSpec,
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3,
    reuseScratch = false,
  ): SelectableCelestialTarget {
    diffMeters(spec.coords, origin, _diff);
    const realDist = Math.hypot(_diff.x, _diff.y, _diff.z) || 1;
    const inv = NEIGHBOR_STAR_SHELL / realDist;
    const rx = cameraLocalPos.x + _diff.x * inv;
    const ry = cameraLocalPos.y + _diff.y * inv;
    const rz = cameraLocalPos.z + _diff.z * inv;
    const renderPos = reuseScratch
      ? _starTargetPosScratch.set(rx, ry, rz)
      : new THREE.Vector3(rx, ry, rz);
    return {
      id: spec.id,
      kind: 'star',
      name: spec.name,
      kindLabel: `Étoile classe ${spec.spectralClass}`,
      coords: spec.coords,
      radius: 0,
      renderPos,
      realDist,
      neighborRef: spec,
    };
  }

  private buildHostStarTarget(
    origin: HierarchicalCoords,
    reuseScratch = false,
  ): SelectableCelestialTarget {
    const star = this.currentSpec.star;
    diffMeters(star.coords, origin, _diff);
    const realDist = Math.hypot(_diff.x, _diff.y, _diff.z) || 1;
    const tempK = getSpectralTempK(star.spectralClass);
    const renderPos = reuseScratch
      ? _hostTargetPosScratch.copy(this.hostStarRenderPos)
      : this.hostStarRenderPos.clone();
    return {
      id: `host-star:${this.currentSpec.key}`,
      kind: 'star',
      name: star.name,
      kindLabel: `Étoile ${star.spectralClass} · Fusion H · ${tempK.toLocaleString('fr-FR')} K`,
      coords: star.coords,
      radius: star.radius,
      renderPos,
      realDist,
      isHostStar: true,
    };
  }

  private buildGalaxyTarget(
    gSpec: DistantGalaxySpec,
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3,
    reuseScratch = false,
  ): SelectableCelestialTarget {
    const gCoords = {
      galaxy: { ...gSpec.galaxy },
      sector: { ...gSpec.sector },
      system: { ...gSpec.system },
      local: { x: 0, y: 0, z: 0 },
    };
    diffMeters(gCoords, origin, _diff);
    const realDist = Math.hypot(_diff.x, _diff.y, _diff.z) || 1;
    const lenDir = Math.hypot(gSpec.dir[0], gSpec.dir[1], gSpec.dir[2]) || 1;
    const ux = gSpec.dir[0] / lenDir;
    const uy = gSpec.dir[1] / lenDir;
    const uz = gSpec.dir[2] / lenDir;
    const rx = cameraLocalPos.x + ux * NEIGHBOR_STAR_SHELL;
    const ry = cameraLocalPos.y + uy * NEIGHBOR_STAR_SHELL;
    const rz = cameraLocalPos.z + uz * NEIGHBOR_STAR_SHELL;
    const renderPos = reuseScratch
      ? _galaxyTargetPosScratch.set(rx, ry, rz)
      : new THREE.Vector3(rx, ry, rz);
    return {
      id: gSpec.id,
      kind: 'galaxy',
      name: gSpec.name,
      kindLabel: gSpec.kindLabel,
      coords: gCoords,
      radius: 0,
      renderPos,
      realDist,
      galaxyRef: gSpec,
    };
  }

  /** Finds any planet, moon, host star, distant galaxy, or ANY of the 1,850+ reachable galactic stars by ID. */
  public findTargetById(
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3,
    id: string | null,
    reuseScratch = false,
  ): SelectableCelestialTarget | null {
    if (!id) return null;
    if (id === `host-star:${this.currentSpec.key}`) {
      return this.buildHostStarTarget(origin, reuseScratch);
    }
    const gSpec = DISTANT_GALAXIES.find((g) => g.id === id);
    if (gSpec) {
      return this.buildGalaxyTarget(gSpec, origin, cameraLocalPos, reuseScratch);
    }
    const p = this.findPlanetById(id);
    if (p) {
      diffMeters(p.coords, origin, _diff);
      const renderPos = reuseScratch
        ? _planetTargetPosScratch.copy(p.group.position)
        : p.group.position.clone();
      return {
        id: p.params.id,
        kind: p.params.isMoon ? 'moon' : 'planet',
        name: p.params.name,
        kindLabel: getBiomeFrenchLabel(p.params.biome, p.params.hasRings, p.params.isMoon),
        coords: p.coords,
        radius: p.params.radius,
        renderPos,
        realDist: Math.hypot(_diff.x, _diff.y, _diff.z),
        planetRef: p,
      };
    }

    const star = this.findNeighborById(id);
    if (star) {
      return this.buildStarTarget(star, origin, cameraLocalPos, reuseScratch);
    }
    return null;
  }

  /**
   * Returns system planets/moons + top 14 closest stars (+ current distant star if targeted)
   * for crisp Menu browsing and Tab cycling without DOM bloat.
   */
  public getSelectableTargets(
    origin: HierarchicalCoords,
    cameraLocalPos: THREE.Vector3 = _zeroVec,
    activeTargetId: string | null = null,
  ): SelectableCelestialTarget[] {
    const out: SelectableCelestialTarget[] = [];

    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      diffMeters(p.coords, origin, _diff);
      const realDist = Math.hypot(_diff.x, _diff.y, _diff.z);
      out.push({
        id: p.params.id,
        kind: p.params.isMoon ? 'moon' : 'planet',
        name: p.params.name,
        kindLabel: getBiomeFrenchLabel(p.params.biome, p.params.hasRings, p.params.isMoon),
        coords: p.coords,
        radius: p.params.radius,
        renderPos: p.group.position.clone(),
        realDist,
        planetRef: p,
      });
    }

    out.push(this.buildHostStarTarget(origin));

    let includedActiveStar = false;
    for (let i = 0; i < this.featuredMenuNeighbors.length; i++) {
      const starSpec = this.featuredMenuNeighbors[i];
      if (starSpec.id === activeTargetId) includedActiveStar = true;
      out.push(this.buildStarTarget(starSpec, origin, cameraLocalPos));
    }

    if (activeTargetId && !includedActiveStar && activeTargetId.startsWith('neighbor:')) {
      const distant = this.findNeighborById(activeTargetId);
      if (distant) {
        out.push(this.buildStarTarget(distant, origin, cameraLocalPos));
      }
    }

    for (let i = 0; i < DISTANT_GALAXIES.length; i++) {
      out.push(this.buildGalaxyTarget(DISTANT_GALAXIES[i], origin, cameraLocalPos));
    }

    return out;
  }

  /**
   * Screen-space picking across ALL planets/moons AND EVERY single visible star point in the galaxy.
   */
  public pickTargetAtScreen(
    camera: THREE.PerspectiveCamera,
    tapX: number,
    tapY: number,
    w: number,
    h: number,
    isTouch: boolean,
    origin: HierarchicalCoords,
  ): SelectableCelestialTarget | null {
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const focalPx = (h * 0.5) / Math.tan(fovRad * 0.5);
    const baseHitPx = isTouch ? 64 : 38;

    // 1. Prioritize nearby planets and moons (including their visible disc radius)
    let bestPlanet: ProceduralPlanet | null = null;
    let bestPlanetScore = Infinity;
    let bestPlanetDist = Infinity;

    for (let i = 0; i < this.planets.length; i++) {
      const p = this.planets[i];
      _pickProj.copy(p.group.position).project(camera);
      if (_pickProj.z < -1 || _pickProj.z > 1) continue;

      const sx = (_pickProj.x * 0.5 + 0.5) * w;
      const sy = (-_pickProj.y * 0.5 + 0.5) * h;
      const distPx = Math.hypot(sx - tapX, sy - tapY);

      const camDist = camera.position.distanceTo(p.group.position) || 1;
      const apparentRadiusPx = Math.min(w * 0.38, (p.params.radius / camDist) * focalPx);
      const threshold = Math.max(baseHitPx, apparentRadiusPx * 1.08);

      if (distPx <= threshold) {
        const score = Math.max(0, distPx - apparentRadiusPx * 0.65);
        if (score < bestPlanetScore) {
          bestPlanetScore = score;
          bestPlanet = p;
          bestPlanetDist = camDist;
        }
      }
    }

    if (bestPlanet && bestPlanetDist > 0) {
      return this.findTargetById(origin, camera.position, bestPlanet.params.id);
    }

    // 1b. Check the host star (Sun) disc & corona if tapped directly
    if (this.hostStarGroup) {
      _pickProj.copy(this.hostStarRenderPos).project(camera);
      if (_pickProj.z >= -1 && _pickProj.z <= 1) {
        const sx = (_pickProj.x * 0.5 + 0.5) * w;
        const sy = (-_pickProj.y * 0.5 + 0.5) * h;
        const distPx = Math.hypot(sx - tapX, sy - tapY);
        const camDist = camera.position.distanceTo(this.hostStarRenderPos) || 1;
        const sunRadiusPx = Math.min(w * 0.22, (this.currentSpec.star.radius / camDist) * focalPx);
        const sunThreshold = Math.max(baseHitPx, sunRadiusPx * 1.35);
        if (distPx <= sunThreshold) {
          return this.buildHostStarTarget(origin);
        }
      }
    }

    // 2. Otherwise check EVERY visible star point in the galactic sky (~1,850-2,550 stars)
    camera.getWorldDirection(_pickDir);
    const starHitPx = isTouch ? 46 : 26;
    let bestEntryIdx = -1;
    let bestStarScore = Infinity;

    for (let i = 0; i < this.neighborEntries.length; i++) {
      const e = this.neighborEntries[i];
      // Quick hemisphere dot-product reject before full matrix projection
      if (e.dir.dot(_pickDir) < 0.25) continue;

      _pickWorld.copy(camera.position).addScaledVector(e.dir, NEIGHBOR_STAR_SHELL);
      _pickProj.copy(_pickWorld).project(camera);
      if (_pickProj.z < -1 || _pickProj.z > 1) continue;

      const sx = (_pickProj.x * 0.5 + 0.5) * w;
      const sy = (-_pickProj.y * 0.5 + 0.5) * h;
      const distPx = Math.hypot(sx - tapX, sy - tapY);
      if (distPx <= starHitPx) {
        // Slight preference for brighter first-magnitude stars if two pinpoint stars overlap
        const score = distPx - e.mag * 3.5;
        if (score < bestStarScore) {
          bestStarScore = score;
          bestEntryIdx = i;
        }
      }
    }

    if (bestEntryIdx >= 0) {
      return this.buildStarTarget(this.neighborEntries[bestEntryIdx].spec, origin, camera.position);
    }

    // 3. Check the 5 distant spiral/elliptical galaxies visible on the skybox dome
    const galaxyHitPx = isTouch ? 58 : 42;
    let bestGalaxy: DistantGalaxySpec | null = null;
    let bestGalaxyDist = Infinity;
    for (let i = 0; i < DISTANT_GALAXIES.length; i++) {
      const g = DISTANT_GALAXIES[i];
      const lenDir = Math.hypot(g.dir[0], g.dir[1], g.dir[2]) || 1;
      const ux = g.dir[0] / lenDir;
      const uy = g.dir[1] / lenDir;
      const uz = g.dir[2] / lenDir;
      if (ux * _pickDir.x + uy * _pickDir.y + uz * _pickDir.z < 0.2) continue;

      _pickWorld.set(
        camera.position.x + ux * NEIGHBOR_STAR_SHELL,
        camera.position.y + uy * NEIGHBOR_STAR_SHELL,
        camera.position.z + uz * NEIGHBOR_STAR_SHELL,
      );
      _pickProj.copy(_pickWorld).project(camera);
      if (_pickProj.z < -1 || _pickProj.z > 1) continue;
      const sx = (_pickProj.x * 0.5 + 0.5) * w;
      const sy = (-_pickProj.y * 0.5 + 0.5) * h;
      const distPx = Math.hypot(sx - tapX, sy - tapY);
      if (distPx <= galaxyHitPx && distPx < bestGalaxyDist) {
        bestGalaxyDist = distPx;
        bestGalaxy = g;
      }
    }

    if (bestGalaxy) {
      return this.buildGalaxyTarget(bestGalaxy, origin, camera.position);
    }

    return null;
  }

  /** Collects system bodies, closest neighboring stars, and distant galaxies for the tactical 3D Space Map. */
  public collectMapEntities(
    origin: HierarchicalCoords,
    formatDist: (m: number) => string,
  ): {
    systemBodies: MapBodyNode[];
    neighborStars: MapStarNode[];
    galaxies: MapGalaxyNode[];
  } {
    const starCoords = this.currentSpec.star.coords;
    const systemBodies: MapBodyNode[] = [];

    diffMeters(starCoords, origin, _diff);
    const starShipDist = Math.hypot(_diff.x, _diff.y, _diff.z);
    systemBodies.push({
      id: `host-star:${this.currentSpec.key}`,
      kind: 'star',
      name: this.currentSpec.star.name,
      kindLabel: `Étoile ${this.currentSpec.star.spectralClass} · Fusion H`,
      xMeters: 0,
      yMeters: 0,
      zMeters: 0,
      orbitRadiusMeters: 0,
      radiusMeters: this.currentSpec.star.radius,
      colorHex: this.currentSpec.star.colorHex,
      hasRings: false,
      distanceLabel: formatDist(starShipDist),
    });

    for (let i = 0; i < this.currentSpec.bodies.length; i++) {
      const b = this.currentSpec.bodies[i];
      diffMeters(b.coords, starCoords, _diff);
      const bx = _diff.x;
      const by = _diff.y;
      const bz = _diff.z;
      diffMeters(b.coords, origin, _diff);
      const shipDist = Math.hypot(_diff.x, _diff.y, _diff.z);

      systemBodies.push({
        id: b.params.id,
        kind: b.params.isMoon ? 'moon' : 'planet',
        name: b.params.name,
        kindLabel: getBiomeFrenchLabel(b.params.biome, b.params.hasRings, b.params.isMoon),
        xMeters: bx,
        yMeters: by,
        zMeters: bz,
        orbitRadiusMeters: b.params.isMoon ? 0 : b.orbitRadius,
        radiusMeters: b.params.radius,
        colorHex: b.params.pointColor,
        hasRings: b.params.hasRings,
        distanceLabel: formatDist(shipDist),
        parentPlanetId: b.params.parentPlanetId,
      });
    }

    const sortedStars = [...this.neighborEntries]
      .sort((a, b) => a.realDist - b.realDist)
      .slice(0, 72);
    const neighborStars: MapStarNode[] = sortedStars.map((entry) => {
      diffMeters(entry.spec.coords, starCoords, _diff);
      const sx = _diff.x;
      const sy = _diff.y;
      const sz = _diff.z;
      diffMeters(entry.spec.coords, origin, _diff);
      const shipDist = Math.hypot(_diff.x, _diff.y, _diff.z);
      const profile = generateSectorProfile(
        this.universeSeed,
        entry.spec.galaxy,
        entry.spec.sector,
        entry.spec.system,
      );
      return {
        id: entry.spec.id,
        name: entry.spec.name,
        spectralClass: entry.spec.spectralClass,
        kindLabel: `Étoile classe ${entry.spec.spectralClass}`,
        xMeters: sx,
        yMeters: sy,
        zMeters: sz,
        colorHex: entry.spec.colorHex,
        distanceLabel: formatDist(shipDist),
        sectorKey: profile.key,
        safety: profile.safety,
        safetyLabel: profile.safetyLabel,
        dangerLevel: profile.dangerLevel,
        dangerLabel: profile.dangerLabel,
        controllingFactionLabel: profile.controllingFactionLabel,
        bastionName: profile.bastion?.name,
        hasAmbush: profile.hasAmbush,
        hasStation: profile.hasStation,
        botSkirmishActive: profile.botSkirmishActive,
        activitiesSummary: profile.activitiesSummary,
      };
    });

    const galaxies: MapGalaxyNode[] = DISTANT_GALAXIES.map((g) => {
      const gCoords = {
        galaxy: { ...g.galaxy },
        sector: { ...g.sector },
        system: { ...g.system },
        local: { x: 0, y: 0, z: 0 },
      };
      diffMeters(gCoords, origin, _diff);
      const shipDist = Math.hypot(_diff.x, _diff.y, _diff.z);
      return {
        id: g.id,
        name: g.name,
        kindLabel: g.kindLabel,
        dir: g.dir,
        galaxy: { ...g.galaxy },
        colorHex: g.colorHex,
        distanceLabel: formatDist(shipDist),
      };
    });

    return { systemBodies, neighborStars, galaxies };
  }

  public getHostStarRealDist(): number {
    return this.hostStarRealDist;
  }

  public setQualityMode(mode: QualityMode, isMobileDevice: boolean): void {
    const low = mode === 'eco' || (mode === 'auto' && isMobileDevice);
    this.detailedSurface = mode === 'high';
    this.isMobile = low;
    const baseLevel = mode === 'eco' ? 0.2 : mode === 'high' ? 1.0 : isMobileDevice ? 0.55 : 0.85;
    this.dynamicQuality = baseLevel;
    for (let i = 0; i < this.planets.length; i++) {
      this.planets[i].setDetailedSurface(this.detailedSurface);
      this.planets[i].setLowQualityShader(low);
    }
    this.applyDynamicQualityToScene();
  }

  public setDynamicQuality(level: number): void {
    const clamped = Math.max(0, Math.min(1, level));
    if (Math.abs(clamped - this.dynamicQuality) < 0.02) return;
    this.dynamicQuality = clamped;
    this.applyDynamicQualityToScene();
  }

  private applyDynamicQualityToScene(): void {
    const q = this.dynamicQuality;
    for (let i = 0; i < this.planets.length; i++) {
      this.planets[i].setDynamicQuality(q);
    }
    if (this.galacticStarMat?.uniforms.uQuality) {
      this.galacticStarMat.uniforms.uQuality.value = q;
    }
    if (this.hostStarAnamorphic) {
      this.hostStarAnamorphic.visible = q > 0.25;
    }
    if (this.hostStarCoronaOuter) {
      this.hostStarCoronaOuter.visible = q > 0.25;
    }
    if (this.hostStarFlareMesh) {
      this.hostStarFlareMesh.visible = q > 0.25;
    }
  }

  public dispose(): void {
    this.clearActiveSystem();
    this.workerPool.dispose();
    this.sharedPlanetTextures.dispose();
    this.anamorphicTex.dispose();
  }
}
