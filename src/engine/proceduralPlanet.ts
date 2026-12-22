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
  createCloudShaderMaterial,
  createOrbitalPlanetMaterial,
  createTerrainPatchMaterial,
} from './gpuPlanetShader';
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
  // BackSide outer sphere: -dot(N, V) is 0 at outer silhouette and rises to uLimbEdge at planet horizon
  float edge = clamp(-dot(N, V), 0.0, 1.0);
  float limb = smoothstep(0.0, uLimbEdge, edge);
  float scatter = pow(limb, 3.1);

  float sunDot = dot(N, normalize(uSunDir));
  float day = smoothstep(-0.30, 0.45, sunDot);
  float twilight = exp(-pow((sunDot + 0.05) * 4.2, 2.0));

  vec3 col = mix(uColor, uSunsetColor, twilight * 0.45);
  float alpha = scatter * (0.06 + 0.94 * day) * uIntensity;
  gl_FragColor = vec4(col * alpha, alpha);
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
  float fresnel = pow(1.0 - ndv, 3.8);

  float sunDot = dot(N, normalize(uSunDir));
  float day = smoothstep(-0.24, 0.48, sunDot);
  float twilight = exp(-pow((sunDot + 0.02) * 4.5, 2.0));

  vec3 col = mix(uColor, uSunsetColor, twilight * 0.42);
  float alpha = fresnel * (0.05 + 0.95 * day) * uIntensity;
  gl_FragColor = vec4(col * alpha, alpha);
}
`;

// Analytic planetary shadow (umbra + penumbra) + icy Mie scattering on planetary rings
const RING_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vUv;
varying vec3 vPlanetRelPos;
varying vec3 vViewDir;
void main() {
  vUv = uv;
  // Position relative to planet center (accounting for ring tilt rotation)
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec4 planetCenter = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vPlanetRelPos = worldPos.xyz - planetCenter.xyz;
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const RING_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform sampler2D uRingMap;
uniform vec3 uSunDir;
uniform float uPlanetRadius;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vPlanetRelPos;
varying vec3 vViewDir;
void main() {
  #include <logdepthbuf_fragment>
  vec4 tex = texture2D(uRingMap, vUv);
  if (tex.a < 0.01) discard;

  vec3 sunDir = normalize(uSunDir);
  float proj = dot(vPlanetRelPos, sunDir);
  float distSq = dot(vPlanetRelPos, vPlanetRelPos);
  float perpDist = sqrt(max(0.0, distSq - proj * proj));

  // Crisp conical umbra + soft atmospheric penumbra cast by the planet onto its rings
  float penumbra = uPlanetRadius * 0.045;
  float shadow = proj < 0.0
    ? smoothstep(uPlanetRadius - penumbra, uPlanetRadius + penumbra, perpDist)
    : 1.0;

  // Subtle icy Mie forward-scatter sparkle when backlit by the star
  float backLight = pow(max(0.0, dot(-normalize(vViewDir), sunDir)), 4.0) * 0.42;
  float lit = mix(0.06, 1.08 + backLight, shadow);

  vec3 col = tex.rgb * lit;
  gl_FragColor = vec4(col, tex.a * uOpacity);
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
  float cityHub = smoothstep(0.66, 0.86, macro);
  float cluster = vnoise(s * 34.0) * vnoise(s * 78.0);
  float lights = smoothstep(0.24, 0.56, cluster) * cityHub * latMask;

  float spark = smoothstep(0.62, 0.9, vnoise(s * 140.0));
  float intensity = (lights * 0.85 + lights * spark * 1.4) * nightMask * uOpacity;
  if (intensity < 0.01) discard;

  vec3 warmGold = mix(vec3(1.0, 0.68, 0.32), vec3(1.0, 0.88, 0.65), spark);
  gl_FragColor = vec4(warmGold * intensity * 1.45, intensity);
}
`;


export class ProceduralPlanet {
  public readonly params: PlanetParams;
  public readonly coords: HierarchicalCoords;
  public readonly group: THREE.Group;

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
  private ringMesh: THREE.Mesh | null = null;
  private ringMat: THREE.ShaderMaterial | null = null;
  private ringAsteroids: THREE.InstancedMesh | null = null;

  // Tier 3: Permanent distant luminous point sprite (never disappears!)
  private pointSprite: THREE.Sprite;
  private pointMat: THREE.SpriteMaterial;

  private roots: QuadNode[] = [];
  private nodeMap = new Map<string, QuadNode>();

  private activePatches = 0;
  private maxActiveLod = 0;
  private lastLodEvalTime = 0;
  private disposed = false;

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
  ) {
    this.params = params;
    this.coords = coords;
    this.isMobile = isMobile;
    this.workerPool = workerPool;
    this.maxLevel = params.isMoon ? (isMobile ? 7 : 8) : (isMobile ? 9 : 10);
    this.patchResolution = isMobile ? 18 : 24;
    this.maxActiveLeaves = isMobile ? 88 : 190;

    this.group = new THREE.Group();
    this.group.name = `Body_${params.id}`;

    this.terrainGroup = new THREE.Group();
    this.terrainGroup.visible = false;
    this.group.add(this.terrainGroup);

    // 1. Infinite-resolution GPU 3D procedural terrain patch shader (matches orbital shader 1:1!)
    this.terrainMat = createTerrainPatchMaterial(params, sunColorHex, this.planetCenterUniform, isMobile);
    this.materialsToDispose.push(this.terrainMat);

    // 2. Tier 2 Pure GPU 3D Procedural Orbital Sphere (zero CPU baking, zero VRAM bloat, infinite resolution)
    const simpGeo = new THREE.SphereGeometry(
      params.radius,
      isMobile ? 54 : 80,
      isMobile ? 38 : 54,
    );
    this.geometriesToDispose.push(simpGeo);
    this.orbitalMat = createOrbitalPlanetMaterial(params, sunColorHex, isMobile);
    this.materialsToDispose.push(this.orbitalMat);
    this.simplifiedMesh = new THREE.Mesh(simpGeo, this.orbitalMat);
    this.simplifiedMesh.renderOrder = 0;
    this.group.add(this.simplifiedMesh);

    // 3. Night-side golden colony/outpost lights on oceanic habitable worlds
    if (params.biome === 'temperate-ocean') {
      const nlGeo = new THREE.SphereGeometry(params.radius * 1.0014, 42, 28);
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
        toneMapped: false,
      });
      this.materialsToDispose.push(this.nightLightsMat);
      this.nightLightsMesh = new THREE.Mesh(nlGeo, this.nightLightsMat);
      this.nightLightsMesh.renderOrder = 1;
      this.group.add(this.nightLightsMesh);
    }

    // 4. Infinite-resolution GPU 3D procedural cloud layer (razor-sharp at any altitude, ZERO texture blur!)
    if (params.cloudOpacity > 0.02) {
      const clearance = Math.max(params.radius * 0.024, 2300);
      this.cloudAltitude = params.heightScale * 1.18 + clearance;
      const cloudRadius = params.radius + this.cloudAltitude;
      const cloudGeo = new THREE.SphereGeometry(
        cloudRadius,
        isMobile ? 52 : 68,
        isMobile ? 36 : 46,
      );
      this.geometriesToDispose.push(cloudGeo);
      this.cloudMat = createCloudShaderMaterial(params, sunColorHex);
      this.materialsToDispose.push(this.cloudMat);
      this.cloudMesh = new THREE.Mesh(cloudGeo, this.cloudMat);
      this.cloudMesh.renderOrder = 2;
      this.group.add(this.cloudMesh);
    }

    // 5. Continuous Rayleigh Fresnel atmospheric scattering tailored realistically per biome
    const hasAtmo = params.biome !== 'rocky-arid' || !params.isMoon;
    if (hasAtmo) {
      const isThinAtmo = params.biome === 'rocky-arid';
      const isGasGiant = params.biome === 'gas-giant';
      const outerScale = isThinAtmo ? 1.045 : isGasGiant ? 1.056 : 1.092;
      const limbEdge = Math.sqrt(Math.max(0.02, 1 - 1 / (outerScale * outerScale)));
      const atmoColor = new THREE.Color(params.atmosphereColor);
      const sunsetColor = new THREE.Color(
        params.biome === 'desert-world'
          ? 0xf29a58
          : params.biome === 'icy-world'
            ? 0xa4dcff
            : isGasGiant
              ? params.atmosphereColor
              : isThinAtmo
                ? 0xc4b5a2
                : 0xff9258,
      );

      this.atmoBaseOuterIntensity = isThinAtmo ? 0.18 : isGasGiant ? 0.36 : 0.72;
      this.atmoBaseInnerIntensity = isThinAtmo ? 0.10 : isGasGiant ? 0.18 : 0.40;

      const outerGeo = new THREE.SphereGeometry(
        params.radius * outerScale,
        isMobile ? 42 : 56,
        isMobile ? 28 : 38,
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
        params.radius * 1.007,
        isMobile ? 42 : 56,
        isMobile ? 28 : 38,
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

    // 6. Real-time planet-shadowed icy ring system + instanced ring asteroid boulders
    if (params.hasRings) {
      const innerR = params.radius * params.ringInnerRatio;
      const outerR = params.radius * params.ringOuterRatio;
      const ringGeo = makeRadialRingGeometry(innerR, outerR, isMobile ? 84 : 128);
      this.geometriesToDispose.push(ringGeo);
      this.ringMat = new THREE.ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: {
          uRingMap: { value: sharedTextures.rings },
          uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
          uPlanetRadius: { value: params.radius },
          uOpacity: { value: 0.85 },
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

      // Instanced icy/rocky ring boulders for tangible Star Citizen orbital scale near rings
      const rockCount = isMobile ? 180 : 320;
      const rockGeo = new THREE.DodecahedronGeometry(1, 1);
      // Irregular sculpted boulder displacement
      const rPos = rockGeo.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < rPos.count; k++) {
        const vx = rPos.getX(k);
        const vy = rPos.getY(k);
        const vz = rPos.getZ(k);
        const jitter = 0.76 + 0.36 * Math.abs(Math.sin(vx * 5.3 + vy * 7.1 + vz * 3.7));
        rPos.setXYZ(k, vx * jitter, vy * jitter * 0.84, vz * jitter);
      }
      rockGeo.computeVertexNormals();
      this.geometriesToDispose.push(rockGeo);

      const rockMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        bumpMap: sharedTextures.rockDetailBump,
        bumpScale: 0.14,
        roughness: 0.76,
        metalness: 0.16,
      });
      this.materialsToDispose.push(rockMat);

      const inst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
      const rng = new SeededRng(hashIntegers(params.seed, 9123));
      const dummy = new THREE.Object3D();
      const tintColor = new THREE.Color();
      const baseScale = Math.max(18, params.radius * 0.0022);
      for (let i = 0; i < rockCount; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const rad = rng.range(innerR * 1.04, outerR * 0.96);
        const thick = rng.range(-params.radius * 0.018, params.radius * 0.018);
        dummy.position.set(Math.cos(ang) * rad, thick, Math.sin(ang) * rad);
        dummy.rotation.set(rng.range(0, 6.28), rng.range(0, 6.28), rng.range(0, 6.28));
        const sc = baseScale * Math.pow(rng.range(0.32, 1.95), 1.45);
        dummy.scale.set(sc * rng.range(0.8, 1.35), sc * rng.range(0.62, 1.12), sc * rng.range(0.8, 1.35));
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);

        // Varied frost-ice vs carbonaceous mineral boulder albedos
        const icy = rng.nextFloat() < 0.62;
        if (icy) {
          tintColor.setRGB(rng.range(0.68, 0.86), rng.range(0.74, 0.92), rng.range(0.82, 0.98));
        } else {
          tintColor.setRGB(rng.range(0.42, 0.58), rng.range(0.38, 0.52), rng.range(0.36, 0.48));
        }
        inst.setColorAt(i, tintColor);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      inst.rotation.z = params.ringTiltRad;
      inst.rotation.x = 0.14;
      inst.visible = false;
      this.ringAsteroids = inst;
      this.group.add(inst);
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
  ): number {
    diffMeters(this.coords, origin, _diff);
    const realDist = Math.hypot(_diff.x, _diff.y, _diff.z);

    let renderDist = realDist;
    if (realDist > FAR_SHELL_RADIUS) {
      const inv = FAR_SHELL_RADIUS / realDist;
      this.group.position.set(_diff.x * inv, _diff.y * inv, _diff.z * inv);
      renderDist = FAR_SHELL_RADIUS;
    } else {
      this.group.position.set(_diff.x, _diff.y, _diff.z);
    }

    const r = this.params.radius;
    const isSolid = this.params.biome !== 'gas-giant';

    // Start async worker warm-up cleanly below 5.5 R, and only display Tier 1 Quadtree once
    // fine LOD >= 2 patches are ready AND close (< 3.1 R) => ZERO hitch and ZERO pop!
    const useQuadtree = allowQuadtreeLod && isSolid && realDist < r * 5.5;
    const usePointOnly = realDist > r * 145;
    const showPointGlow = realDist > r * 42;
    const showBodyGlobe = !usePointOnly;

    if (useQuadtree) {
      this.ensureLodInitialized();
      const showQuadtreeNow =
        (this.lodReadyForDisplay && realDist < r * 3.1) ||
        (this.lodReadyForDisplay && realDist < r * 1.9);
      this.terrainGroup.visible = showQuadtreeNow;
      this.simplifiedMesh.visible = !showQuadtreeNow;
    } else {
      if (this.lodInitialized && realDist > r * 7.2) {
        this.releaseLod();
      }
      this.terrainGroup.visible = false;
      this.simplifiedMesh.visible = showBodyGlobe;
    }

    // Keep continuous planet center, sun lighting, and ocean shimmer synced across BOTH Tier 1 & Tier 2 shaders
    this.planetCenterUniform.value.copy(this.group.position);
    if (this.simplifiedMesh.visible) {
      (this.orbitalMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      this.orbitalMat.uniforms.uTime.value = elapsed;
    }
    if (this.terrainGroup.visible) {
      (this.terrainMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      this.terrainMat.uniforms.uTime.value = elapsed;
    }

    // Tier 3 luminous point sprite (always legible across thousands of km)
    this.pointSprite.visible = showPointGlow;
    if (showPointGlow) {
      const pointT = THREE.MathUtils.clamp((realDist - r * 42) / (r * 90), 0, 1);
      const spriteSize = renderDist * (this.params.isMoon ? 0.0065 : 0.0115);
      this.pointSprite.scale.setScalar(spriteSize);
      this.pointMat.opacity = (this.params.isMoon ? 0.72 : 0.92) * (0.35 + 0.65 * pointT);
    }

    // Subtle rotation for gas giants, shadowed rings, and night lights
    if (this.params.biome === 'gas-giant' && showBodyGlobe) {
      this.simplifiedMesh.rotation.y = elapsed * 0.004;
    }
    if (this.ringMesh && this.ringMat) {
      this.ringMesh.visible = showBodyGlobe;
      if (showBodyGlobe) {
        (this.ringMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
      }
    }
    if (this.ringAsteroids) {
      this.ringAsteroids.visible = showBodyGlobe && realDist < r * 6.5;
      if (this.ringAsteroids.visible) {
        this.ringAsteroids.rotation.y = elapsed * 0.0022;
      }
    }
    if (this.nightLightsMesh && this.nightLightsMat) {
      const nlVisible = showBodyGlobe && realDist > r * 1.18 && realDist < r * 90;
      this.nightLightsMesh.visible = nlVisible;
      if (nlVisible) {
        (this.nightLightsMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        const fade = THREE.MathUtils.clamp((realDist - r * 1.18) / (r * 0.45), 0, 1);
        this.nightLightsMat.uniforms.uOpacity.value = 0.85 * fade;
      }
    }

    // Relative camera altitude for smooth cloud fade, gas dive dissolve, and atmosphere fade
    _relCam.set(
      cameraLocalPos.x - _diff.x,
      cameraLocalPos.y - _diff.y,
      cameraLocalPos.z - _diff.z,
    );
    const camDist = _relCam.length();
    const camAlt = camDist - r;

    // Allow flying straight into gas giants: gently dissolve solid-looking outer shell below 1.045 R into volumetric fog
    if (!isSolid) {
      const diveFade = THREE.MathUtils.clamp((camDist - r * 0.96) / (r * 0.085), 0, 1);
      this.orbitalMat.uniforms.uGasDiveFade.value = diveFade;
      this.simplifiedMesh.visible = showBodyGlobe && diveFade > 0.015;
    }

    // Smooth GPU 3D cloud deck fade + real sun lighting (zero hard clipping edges)
    if (this.cloudMat && this.cloudMesh) {
      const fadeOut = THREE.MathUtils.clamp(
        (camAlt - this.cloudAltitude * 0.85) / (this.cloudAltitude * 0.65),
        0,
        1,
      );
      this.cloudMesh.visible = showBodyGlobe && fadeOut > 0.015;
      if (this.cloudMesh.visible) {
        this.cloudMesh.rotation.y = elapsed * 0.0045;
        (this.cloudMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.cloudMat.uniforms.uTime.value = elapsed;
        this.cloudMat.uniforms.uOpacity.value = this.params.cloudOpacity * fadeOut;
      }
    }

    // Update continuous Rayleigh Fresnel atmospheric scattering uniforms
    const distFade = showBodyGlobe
      ? THREE.MathUtils.clamp((r * 145 - realDist) / (r * 32), 0, 1)
      : 0;
    const altFade = THREE.MathUtils.clamp((camAlt - this.params.heightScale * 0.35) / (r * 0.08), 0.18, 1.0);

    if (this.atmoOuterMesh && this.atmoOuterMat) {
      this.atmoOuterMesh.visible = showBodyGlobe && distFade > 0.01;
      if (this.atmoOuterMesh.visible) {
        (this.atmoOuterMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.atmoOuterMat.uniforms.uIntensity.value = this.atmoBaseOuterIntensity * distFade * altFade;
      }
    }
    if (this.atmoInnerMesh && this.atmoInnerMat) {
      // Hide front-side inner shell once inside the upper atmosphere so view stays crystal clear
      const innerAltFade = THREE.MathUtils.clamp((camAlt - r * 0.04) / (r * 0.14), 0, 1);
      this.atmoInnerMesh.visible = showBodyGlobe && distFade > 0.01 && innerAltFade > 0.02;
      if (this.atmoInnerMesh.visible) {
        (this.atmoInnerMat.uniforms.uSunDir.value as THREE.Vector3).copy(sunDir);
        this.atmoInnerMat.uniforms.uIntensity.value =
          this.atmoBaseInnerIntensity * distFade * innerAltFade;
      }
    }

    // Active Quadtree LOD subdivision
    if (!useQuadtree) return realDist;

    const now = performance.now();
    if (now - this.lastLodEvalTime < 70) return realDist;
    this.lastLodEvalTime = now;

    _relShip.set(
      shipLocalPos.x - _diff.x,
      shipLocalPos.y - _diff.y,
      shipLocalPos.z - _diff.z,
    );
    const camDirLen = camDist || 1;
    _tmpDir.copy(_relCam).divideScalar(camDirLen);

    // Sharper subdivision threshold for crisp HD terrain contours from orbit to grazing altitude
    const splitRatio = this.isMobile ? 0.82 : 0.68;
    const mergeRatio = splitRatio * 1.42;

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

      const nearShipBoost = effDist < node.chordSize * 1.15 && node.level < this.maxLevel;
      const withinBudget = leafCount < this.maxActiveLeaves || nearShipBoost;

      const wantSplit =
        facingCamera &&
        node.level < this.maxLevel &&
        node.chordSize / effDist > splitRatio &&
        withinBudget;

      const wantMerge =
        !facingCamera ||
        node.chordSize / effDist < 1 / mergeRatio;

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

    for (let i = 0; i < this.roots.length; i++) {
      visit(this.roots[i]);
    }

    this.activePatches = leafCount;
    this.maxActiveLod = maxLod;
    return realDist;
  }

  public getAltitudeInfo(origin: HierarchicalCoords, shipLocalPos: THREE.Vector3): PlanetAltitudeInfo {
    diffMeters(this.coords, origin, _diff);
    const rx = shipLocalPos.x - _diff.x;
    const ry = shipLocalPos.y - _diff.y;
    const rz = shipLocalPos.z - _diff.z;
    const dist = Math.hypot(rx, ry, rz) || 1;
    const nx = rx / dist;
    const ny = ry / dist;
    const nz = rz / dist;
    _tmpNormal.set(nx, ny, nz);

    const groundH =
      dist < this.params.radius * 3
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
    const inAtmosphere = alt < this.params.radius * 0.22;

    return {
      distanceToCenter: dist,
      altitudeAboveSurface: alt,
      surfaceNormal: _tmpNormal,
      inAtmosphere,
      activePatches: this.activePatches,
      maxActiveLod: this.maxActiveLod,
    };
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
        .multiplyScalar(0.56)
        .addScaledVector(side, 0.8)
        .addScaledVector(north, 0.22)
        .normalize();
      const distFactor = this.params.hasRings ? 3.35 : 2.8;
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

    const altitudeAboveLocal = Math.max(520, Math.min(1800, this.params.radius * 0.012));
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

  public dispose(): void {
    this.disposed = true;
    this.releaseLod();
    this.geometriesToDispose.forEach((g) => g.dispose());
    this.materialsToDispose.forEach((m) => m.dispose());
  }
}
