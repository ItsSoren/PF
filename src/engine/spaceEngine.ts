import { ShipInterior } from './shipInterior';
import { encounter, type Order } from './campaign';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { createLightweightAoPass, updateLightweightAoResolution } from './lightweightAoPass';
import { FlightDeck } from './flightDeck';
import { SpaceAudio } from './audio';
import {
  addMetersInPlace,
  createCoords,
  diffMeters,
  formatCoordsCompact,
  formatDistance,
  formatEta,
  formatLocalOffset,
  formatSpeed,
  ORIGIN_RECENTER_THRESHOLD,
  type FloatVec3,
  type HierarchicalCoords,
} from './coordinates';
import { DEFAULT_SEED_STRING, hashIntegers, hashString, SeededRng } from './hash';
import type { SectorCoordRef } from './gameState';
import { HyperspaceEffect } from './hyperspaceEffect';
import type { ProceduralPlanet } from './proceduralPlanet';
import { buildCustomSpacecraft } from './customShipBuilder';
import {
  computeShipMetrics,
  createDefaultBlueprint,
  type CustomShipBlueprint,
  type CustomShipMetrics,
  decodeShipCode,
} from './shipBlueprint';
import type { SpacecraftAssembly } from './shipBuilder';
import { buildSpaceEnvironment, type SpaceEnvironment } from './spaceEnvironment';
import { getSpectralTempK, systemCellKey } from './starSystemGenerator';
import {
  StarSystemManager,
  type SelectableCelestialTarget,
} from './starSystemManager';
import { prepareSpaceTextures, type SpaceTextureSet } from './textures';
import {
  CombatWorld,
  type CombatCallbacks,
  type PlanetAtmosphereContext,
  type PvpTargetProxy,
} from './combatWorld';
import { stepHitstopTimer } from './destroyerAndAi';
import { HexShieldRig } from './shieldDome';
import {
  computeShipStats,
  DEFAULT_UPGRADES,
  type ComputedShipStats,
  type ResourceCargo,
  type ShipUpgrades,
} from './gameProgression';
import {
  FleetEscortVisuals,
  type EscortShipDescriptor,
} from './fleetEscortVisuals';
import {
  clampEscortDistance,
  createIdleCruiserCallState,
  createIdleTransferState,
  startCruiserCall as startCruiserCallState,
  startShipTransfer,
  interruptCruiserCall as interruptCruiserCallState,
  tickCruiserCall,
  tickShipTransfer,
  type CallableCruiserSpec,
  type CruiserCallState,
  type EscortBehavior,
  type ShipTransferState,
} from './fleetOps';
import {
  type AllyScreenMarker,
  type CameraMode,
  type CombatTelemetry,
  type DestinationItem,
  type FleetOpsTelemetry,
  type FlightMode,
  type FlightTelemetry,
  type HyperspacePhase,
  type MapSnapshot,
  type PerfMetrics,
  type PlayerWeaponId,
  type QualityMode,
  type RcsInput,
  type ReticleFrameData,
  type SpeedMode,
  type TacticalScreenMarker,
  type TargetKind,
  type TouchFlightInput,
  type VrComfortSettings,
} from './types';
import {
  computeComfortVignetteIntensity,
  computeSeatedHorizonRotation,
  createEmptyXrFlightInput,
  createVrCockpitRigFrame,
  createVrComfortVignetteMesh,
  createXrControllerPrevState,
  loadVrComfortSettings,
  mapXrGamepadsToFlightInput,
  sanitizeVrComfortSettings,
  saveVrComfortSettings,
  type VrCockpitFrameRig,
  type VrComfortVignette,
  type XrControllerPrevState,
  type XrFlightInput,
} from './webXrCockpit';
import type { RemotePilot } from '../multiplayer/turbowarpCloud';

interface RendererLike {
  autoClear: boolean;
  clearDepth: () => void;
  domElement: HTMLCanvasElement;
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  setPixelRatio: (ratio: number) => void;
  getPixelRatio?: () => number;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
  outputColorSpace: string;
  toneMapping: number;
  toneMappingExposure: number;
  shadowMap: { enabled: boolean; type: number };
  capabilities: { getMaxAnisotropy: () => number; maxTextureSize?: number };
  xr?: THREE.WebXRManager;
  setAnimationLoop?: (callback: XRFrameRequestCallback | null) => void;
  info?: {
    autoReset: boolean;
    reset: () => void;
    render: { calls: number; triangles: number };
    memory: { geometries: number; textures: number };
  };
  getContext?: () => WebGLRenderingContext | WebGL2RenderingContext;
  compile?: (scene: THREE.Scene, camera: THREE.Camera) => void;
}

const _vecForward = new THREE.Vector3();
const _vecRight = new THREE.Vector3();
const _vecUp = new THREE.Vector3();
const _vecWish = new THREE.Vector3();
const _camLookTarget = new THREE.Vector3();
const CHASE_DISTANCE_SCALE = 0.5;
const _camOffset = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _quatDelta = new THREE.Quaternion();
const _eulerDelta = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpDiff: FloatVec3 = { x: 0, y: 0, z: 0 };
const _tmpTargetDir = new THREE.Vector3();
const _tmpTargetQuat = new THREE.Quaternion();
const _tmpLookMat = new THREE.Matrix4();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _originZero = new THREE.Vector3(0, 0, 0);
const _camLocalVec = new THREE.Vector3();
const _xrWorldCamPos = new THREE.Vector3();
const _xrCockpitAnchor = new THREE.Vector3();
const _xrSeatOffsetWorld = new THREE.Vector3();
const _xrRigQuatTarget = new THREE.Quaternion();
const _xrSnapQuat = new THREE.Quaternion();
const _xrSnapAxis = new THREE.Vector3(0, 1, 0);
const _xrHeadEuler = new THREE.Euler(0, 0, 0, 'YXZ');

const CAMERA_NEAR = 0.6;
const CAMERA_FAR = 2.5e8; // 250,000 km with logarithmic depth buffer

const GAS_DIVE_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const GAS_DIVE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uSunDir;
uniform vec3 uPlanetUp;
uniform float uOpacity;
uniform float uDepthT;
uniform float uTime;
uniform float uQuality;
varying vec3 vDir;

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

void main() {
  #include <logdepthbuf_fragment>
  if (uOpacity <= 0.002) discard;
  vec3 d = normalize(vDir);
  vec3 up = normalize(uPlanetUp);
  float t = uTime * 0.08;
  float swirlA = vnoise(d * 3.2 + vec3(t, -t * 0.35, t * 0.22));
  float swirlB = uQuality > 0.45 ? vnoise(d * 7.2 - vec3(t * 0.65, t * 0.4, -t * 0.3)) : swirlA;
  float wisps = clamp(swirlA * 0.64 + swirlB * 0.36, 0.0, 1.0);

  float upDot = dot(d, up);
  float zenith = smoothstep(-0.55, 0.72, upDot);
  float horizonBand = exp(-pow(upDot * 3.1, 2.0));
  float sunGlow = pow(max(0.0, dot(d, normalize(uSunDir))), 2.6);

  // Depth-graded atmospheric scatter in calibrated linear space: sunlit zenith above, dense moody storm abyss below
  vec3 abyssCol = uColor * mix(0.18, 0.045, uDepthT);
  vec3 zenithCol = mix(uColor * 0.92, vec3(1.0, 0.88, 0.70), 0.28 * (1.0 - uDepthT * 0.65));
  vec3 col = mix(abyssCol, zenithCol, clamp(zenith * 0.85 + wisps * 0.25, 0.0, 1.0));
  col += mix(uColor, vec3(1.0, 0.84, 0.58), 0.35) * (sunGlow * 0.52 * (1.0 - uDepthT * 0.6) + horizonBand * 0.14);

  gl_FragColor = vec4(max(vec3(0.0), col), uOpacity * (0.72 + wisps * 0.28));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Single-draw-call local 3D volumetric gas-giant cloud billows rushing past the ship during dives
const GAS_CLOUD_PUFFS_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
attribute float aPhase;
uniform vec3 uOriginMod;
uniform vec3 uSunDir;
uniform vec3 uPlanetUp;
uniform float uBoxSize;
uniform float uTime;
uniform float uPixelRatio;
uniform float uWindSpeed;
varying float vAlpha;
varying float vSunForward;
varying float vUpShade;
varying float vPhase;
void main() {
  vec3 drifted = position + vec3(uTime * uWindSpeed, sin(aPhase + uTime * 0.14) * 20.0, uTime * uWindSpeed * 0.38);
  vec3 halfBox = vec3(uBoxSize * 0.5);
  vec3 rel = mod(drifted - uOriginMod + halfBox, uBoxSize) - halfBox;
  float dist = length(rel);
  float nearFade = smoothstep(26.0, 135.0, dist);
  float farFade = smoothstep(uBoxSize * 0.49, uBoxSize * 0.26, dist);
  vAlpha = nearFade * farFade;
  vec3 dir = rel / max(dist, 1.0);
  vSunForward = pow(max(0.0, dot(dir, normalize(uSunDir))), 2.5);
  vUpShade = smoothstep(-0.65, 0.75, dot(dir, normalize(uPlanetUp)));
  vPhase = aPhase;

  vec4 mvPos = modelViewMatrix * vec4(rel, 1.0);
  gl_PointSize = clamp(aSize * uPixelRatio * (330.0 / max(-mvPos.z, 28.0)), 14.0, 300.0);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}
`;

const GAS_CLOUD_PUFFS_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uColor;
uniform vec3 uDeepColor;
uniform float uOpacity;
varying float vAlpha;
varying float vSunForward;
varying float vUpShade;
varying float vPhase;
void main() {
  #include <logdepthbuf_fragment>
  float baseAlpha = vAlpha * uOpacity;
  if (baseAlpha < 0.005) discard;

  vec2 uv = gl_PointCoord - vec2(0.5);
  float c = cos(vPhase);
  float s = sin(vPhase);
  vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);

  // Soft 3-lobe cumulus puff silhouette (zero square edges, rich organic cloud volume)
  float d0 = length((ruv - vec2(0.0, -0.02)) * vec2(1.9, 2.35));
  float d1 = length((ruv - vec2(-0.17, 0.06)) * vec2(2.4, 2.75));
  float d2 = length((ruv - vec2(0.16, 0.04)) * vec2(2.3, 2.65));
  float puff = max(max(smoothstep(1.0, 0.14, d0), smoothstep(1.0, 0.18, d1) * 0.85), smoothstep(1.0, 0.18, d2) * 0.82);
  if (puff < 0.01) discard;

  float topLit = clamp(0.55 - uv.y * 0.75 + vUpShade * 0.28, 0.0, 1.0);
  // Volumetric cloud puff subsurface scattering (Beer-Lambert edge translucency + forward backlit silver lining)
  float transmittance = exp(-puff * 1.45);
  float powder = 1.0 - exp(-puff * 2.5);
  vec3 col = mix(uDeepColor, uColor * (0.78 + 0.44 * powder), topLit);
  vec3 sssTint = mix(uColor * 1.25, vec3(1.0, 0.90, 0.72), 0.48);
  col += sssTint * (vSunForward * (0.48 + 0.65 * transmittance) + transmittance * topLit * 0.22);

  float alpha = puff * puff * baseAlpha;
  gl_FragColor = vec4(max(vec3(0.0), col), clamp(alpha, 0.0, 0.58));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ATMO_SKY_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const ATMO_SKY_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform vec3 uAtmoColor;
uniform vec3 uSunsetColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uPlanetUp;
uniform vec3 uShipForward;
uniform float uAtmoStrength;
uniform float uThinAtmo;
uniform float uReentryHeat;
varying vec3 vDir;

void main() {
  #include <logdepthbuf_fragment>
  if (uAtmoStrength <= 0.004 && uReentryHeat <= 0.004) discard;

  vec3 d = normalize(vDir);
  vec3 up = normalize(uPlanetUp);
  vec3 L = normalize(uSunDir);

  float zenith = dot(d, up);
  float sunElev = dot(up, L);

  // Day/twilight/night scattering transitions based on solar zenith angle (kept light and crystal-clear!)
  float dayMask = smoothstep(-0.20, 0.24, sunElev);
  float twOff = (sunElev + 0.02) * 4.4;
  float twilight = exp(-twOff * twOff);
  float horizonBand = exp(-max(0.0, zenith) * 7.2);
  float skyHorizonFade = smoothstep(-0.08, 0.02, zenith);

  // Azimuthal alignment toward sunset on the horizon
  vec3 horizD = d - up * zenith;
  vec3 horizL = L - up * sunElev;
  float hLenD = length(horizD);
  float hLenL = length(horizL);
  float sunAzimuth = (hLenD > 0.001 && hLenL > 0.001)
    ? max(0.0, dot(horizD / hLenD, horizL / hLenL))
    : 0.0;

  // Crisp subtle Rayleigh sky gradient in calibrated linear space
  vec3 zenithSky = mix(uAtmoColor * 0.16, uAtmoColor * 0.58, smoothstep(0.0, 0.78, max(0.0, zenith)));
  vec3 horizonSky = mix(uAtmoColor * 0.92, vec3(0.64, 0.82, 1.0), 0.26);
  vec3 dayCol = mix(zenithSky, horizonSky, horizonBand * 0.85);

  // Sunset / sunrise orange-coral Rayleigh terminator band
  dayCol = mix(
    dayCol,
    uSunsetColor * (0.58 + 0.74 * pow(sunAzimuth, 1.8)),
    twilight * horizonBand * 0.78
  );

  // Solar Mie forward-scatter aureole & crisp sun glare
  float cosTheta = max(0.0, dot(d, L));
  float mieGlare = pow(cosTheta, 20.0) * 0.82 + pow(cosTheta, 4.5) * 0.18;
  dayCol += uSunColor * mieGlare * smoothstep(-0.14, 0.14, sunElev) * (0.30 + 0.70 * horizonBand);

  // Subtle night sky airglow near horizon
  vec3 nightCol = uAtmoColor * (0.012 + 0.032 * horizonBand);
  vec3 col = mix(nightCol, dayCol, dayMask);

  // Light, clear sky density so the planet, horizon, and ship always remain sharp and unobscured
  float skyDensity = mix(0.05, mix(0.32, 0.20, uThinAtmo), dayMask);
  float zenithWeight = mix(0.88, 0.14, smoothstep(0.04, 0.65, max(0.0, zenith)));
  float alpha = clamp(uAtmoStrength * skyDensity * zenithWeight * skyHorizonFade, 0.0, 0.52);

  // Aerodynamic compression plasma glow around nose when plunging rapidly into an atmosphere
  if (uReentryHeat > 0.004) {
    vec3 fwd = normalize(uShipForward);
    float fDot = max(0.0, dot(d, fwd));
    float shockCone = pow(fDot, 4.5) + pow(1.0 - abs(dot(d, fwd)), 2.8) * 0.28;
    float plasma = uReentryHeat * shockCone;
    col = mix(col, vec3(1.0, 0.22, 0.03), clamp(plasma * 0.92, 0.0, 1.0));
    col += vec3(1.25, 0.42, 0.06) * plasma * 0.78;
    alpha = clamp(alpha + plasma * 0.45, 0.0, 0.96);
  }

  gl_FragColor = vec4(max(vec3(0.0), col), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const _atmoDayFog = new THREE.Color();
const _atmoNightFog = new THREE.Color(0x060b14);
const _atmoSunsetFog = new THREE.Color();
const _hemiBaseSky = new THREE.Color(0x4d73a1);
const _hemiBaseGround = new THREE.Color(0x1d2e47);
const _planetshineColor = new THREE.Color();
const _reentryWarmColor = new THREE.Color(0xff7e33);
const _rimSpectralColor = new THREE.Color(0x7ca2d6);
const _projScreenMat = new THREE.Matrix4();
const _camFrustum = new THREE.Frustum();
const _arrivalRightScratch = new THREE.Vector3();
const _arrivalXAxis = new THREE.Vector3(1, 0, 0);
const _mapFwdScratch = new THREE.Vector3();
const _alignDirScratch = new THREE.Vector3();
const _alignUpScratch = new THREE.Vector3(0, 1, 0);
const _alignRightScratch = new THREE.Vector3();
const _alignOrthoUpScratch = new THREE.Vector3();
const _alignMatScratch = new THREE.Matrix4();
const _alignQuatScratch = new THREE.Quaternion();
const _horizonNormalScratch = new THREE.Vector3();
const _horizonRightScratch = new THREE.Vector3();
const _horizonUpScratch = new THREE.Vector3();
const _horizonMatScratch = new THREE.Matrix4();
const _horizonQuatScratch = new THREE.Quaternion();
const _alignNegFwdScratch = new THREE.Vector3();

function checkIsSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class SpaceEngine {
  private mount: HTMLElement;
  private onTelemetry: (data: FlightTelemetry) => void;
  private onReticleFrame?: (frame: ReticleFrameData) => void;
  private onContextLost?: (lost: boolean) => void;

  private renderer: RendererLike | null = null;
  private backend: 'WebGPU' | 'WebGL2' = 'WebGL2';
  private isSoftwareGl = false;
  private isMobile = false;
  private disposed = false;
  private pendingCell = '';
  private cellDwell = 0;
  private frameId = 0;

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private envTexture: THREE.Texture | null = null;
  private composer: EffectComposer | null = null;
  private graphicsLost = false;
  private aoPass: ShaderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;

  private seedString = DEFAULT_SEED_STRING;
  private seedInt = hashString(DEFAULT_SEED_STRING);
  private textures!: SpaceTextureSet;
  private ship!: SpacecraftAssembly;
  private env!: SpaceEnvironment;
  private systemManager!: StarSystemManager;
  private hyperspaceFx!: HyperspaceEffect;
  private allyGroup: THREE.Group | null = null;
  private allyVisuals = new Map<
    number,
    {
      group: THREE.Group;
      spriteMat: THREE.SpriteMaterial;
      sprite: THREE.Sprite;
      smoothPos: THREE.Vector3;
      initialized: boolean;
      colorHex: string;
      shipCode: string;
      assembly: SpacecraftAssembly | null;
    }
  >();
  private shipBlueprint: CustomShipBlueprint = createDefaultBlueprint();
  private shipMetrics: CustomShipMetrics = computeShipMetrics(this.shipBlueprint);
  private continuousThrustSec = 0;
  private weaponShake = 0;
  private battleFraming = 0;
  private cinemaEnabled = false;
  private cinemaBlend = 0;
  private sortieUntil = 0;
  private signal: THREE.Group | null = null;
  private signalAction: (()=>void) | null = null;
  private signalRescue = false;
  private readonly signalPrev = new THREE.Vector3();
  private readonly segment = new THREE.Line3();
  private lastShotTime = -10;

  public setCinemaEnabled(enabled: boolean): void {
    this.cinemaEnabled = enabled;
  }
  private viewHeight = 720;
  private hitstopRemainingSec = 0;
  private prefersReducedMotion =
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  private reticleFrameScratch: ReticleFrameData = {
    width: 1280,
    height: 720,
    mode: 'maneuver',
    progradeOnScreen: false,
    progradeX: 50,
    progradeY: 50,
    targetId: null,
    targetName: '',
    targetDistance: '',
    targetOnScreen: false,
    targetX: 50,
    targetY: 50,
    targetEdgeX: 50,
    targetEdgeY: 50,
    targetAngleDeg: 0,
    gimbalActive: false,
    gimbalX: 50,
    gimbalY: 50,
    leadPipOnScreen: false,
    leadPipX: 50,
    leadPipY: 50,
    lockProgress: 0,
    lockedOn: false,
    autoPursuitActive: false,
    overheated: false,
    weaponHeat: 0,
    hitMarkerAlpha: 0,
    thrustRampRatio: 0,
    combatMarkers: [],
    allyMarkers: [],
  };
  private maxAnisotropy = 4;
  private remotePilots: RemotePilot[] = [];
  private allyTargetScratch = new THREE.Vector3();
  private allyFwdScratch = new THREE.Vector3();
  private allyRightScratch = new THREE.Vector3();
  private allyUpScratch = new THREE.Vector3(0, 1, 0);
  private allyLookMatScratch = new THREE.Matrix4();
  private keyLight!: THREE.DirectionalLight;
  private hemiFill!: THREE.HemisphereLight;
  private rimLight!: THREE.DirectionalLight;
  private bellyFill!: THREE.DirectionalLight;
  private audio = new SpaceAudio();
  private atmosFog = new THREE.FogExp2(0x1f4b78, 0);
  private gasDiveMesh!: THREE.Mesh;
  private gasDiveMat!: THREE.ShaderMaterial;
  private gasCloudPuffs!: THREE.Points;
  private gasCloudPuffsMat!: THREE.ShaderMaterial;
  private gasPuffColorScratch = new THREE.Color();
  private readonly gasPuffHighlightScratch = new THREE.Color(0xfff4e2);
  private atmoSkyMesh!: THREE.Mesh;
  private atmoSkyMat!: THREE.ShaderMaterial;

  private currentSunDir = new THREE.Vector3(0.68, 0.24, -0.69).normalize();
  private closestBody: ProceduralPlanet | null = null;
  private closestSurfaceDist = 1e7;
  private inGasGiant = false;
  private currentEclipseFactor = 1.0;
  private localGravityG = 0;
  private atmoPressureAtm = 0;
  private inEclipse = false;
  private reentryHeatLevel = 0;
  private lastDt = 0.016;
  private lastAltInfo = {
    planetName: 'Aurelia IV',
    altitude: 300_000,
    inAtmosphere: false,
    activePatches: 0,
    maxActiveLod: 0,
  };

  // Hierarchical floating-origin world state
  private floatingOrigin: HierarchicalCoords = createCoords();
  private shipAbsScratch: HierarchicalCoords = createCoords();
  private shipLocalPos = new THREE.Vector3(0, 0, 0);
  private shipQuat = new THREE.Quaternion();
  private shipVel = new THREE.Vector3(0, 0, -28);
  private angVel = new THREE.Vector3(0, 0, 0);

  private originShifts = 0;
  private sectorJumpCount = 0;
  private initialSector: SectorCoordRef | null = null;

  // Celestial targeting & cinematic hyperspace state
  private selectedTargetId: string | null = null;
  private autoAlignActive = false;
  private autoCruiseToTargetActive = false;
  private lastTapTime = 0;
  private lastTapTargetId: string | null = null;
  private hyperspacePhase: HyperspacePhase = 'idle';
  private hyperspaceTimer = 0;
  private hyperspaceSwapped = false;
  private hyperspaceFlash = 0;
  private hyperspaceTarget: SelectableCelestialTarget | null = null;
  private hyperspaceAllyTarget: RemotePilot | null = null;

  // Flight control state
  private keys = new Set<string>();
  private charKeys = new Set<string>();
  private flightAssist = true;
  private cruiseToggle = false;
  private speedMode: SpeedMode = 'slow';
  private approachElapsedSec = 0;
  private approachBraking = false;
  private approachEtaSec: number | null = null;
  private fastThrustHoldSec = 0;
  private pointerSteer = false;
  private isDragging = false;
  private activeDragPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private pointerDownTime = 0;
  private pointerMovedDist = 0;
  private dragYawInput = 0;
  private dragPitchInput = 0;
  private pointerNdcX = 0;
  private pointerNdcY = 0;
  private throttleLimit = 1.0;
  private currentCruiseBlend = 0;
  private brakeActive = false;
  private autoSlowdownActive = false;
  private nearEntityMode: 'none' | 'player' | 'combat' = 'none';

  // Mobile touch & optional gyroscope state
  private touchInput: TouchFlightInput = {
    moveX: 0,
    moveY: 0,
    steerYaw: 0,
    steerPitch: 0,
    vertical: 0,
    roll: 0,
    brake: false,
    boost: false,
    fireLaser: false,
    fireMissile: false,
    mineBeam: false,
  };
  private gyroEnabled = false;
  private gyroBaselineBeta: number | null = null;
  private gyroBaselineGamma: number | null = null;
  private gyroYaw = 0;
  private gyroPitch = 0;

  // Combat, mining, upgrades & multiplayer PvP state
  private combatWorld: CombatWorld | null = null;
  private fleetEscorts: FleetEscortVisuals | null = null;
  private playerShieldRig: HexShieldRig | null = null;
  private transferState: ShipTransferState = createIdleTransferState();
  private transferPendingSwap: {
    from: EscortShipDescriptor;
    to: EscortShipDescriptor;
    onSwap?: () => void;
  } | null = null;
  private cruiserCallState: CruiserCallState = createIdleCruiserCallState();
  private escortBehavior: EscortBehavior = 'follow';
  private escortDistanceM = 320;
  private pendingEscortRoster: { ships: EscortShipDescriptor[]; activeShipId: string } | null = null;
  private autoPursuitActive = false;
  private shipUpgrades: ShipUpgrades = { ...DEFAULT_UPGRADES };
  private shipStats: ComputedShipStats = computeShipStats(DEFAULT_UPGRADES);
  private combatCallbacks: CombatCallbacks | null = null;
  private latestCargoSnapshot: ResourceCargo | null = null;
  private lastCombatTelemetry: CombatTelemetry | undefined = undefined;
  private pvpEnabled = false;
  private myMultiplayerSlot = -1;
  private outboxFireSeq = 0;
  private outboxHitSlot = 0;
  private outboxHitDmg = 0;
  private outboxHitClearAt = 0;
  private peerFireSeqSeen = new Map<number, number>();
  private mouseFireLaser = false;
  private queuedMissileFire = false;
  private planetCenterScratch = new THREE.Vector3();
  private tacticalTargetPosScratch = new THREE.Vector3();
  private pursuitPosScratch = new THREE.Vector3();
  private pursuitVelScratch = new THREE.Vector3();
  private shieldHitLocalScratch = new THREE.Vector3();
  private pvpTargetsScratch: PvpTargetProxy[] = [];
  private pvpTargetPool: PvpTargetProxy[] = [];
  private remoteTracerOriginScratch = new THREE.Vector3();
  private remoteTracerDirScratch = new THREE.Vector3();

  // Camera spring chase & Star Citizen cockpit view state (ship-relative offsets eliminate boost velocity lag!)
  private cameraMode: CameraMode = 'chase';
  private camPos = new THREE.Vector3(0, 6.2, 25.5);
  private camLook = new THREE.Vector3(0, 1.4, -18);
  private camRelPos = new THREE.Vector3(0, 6.2, 25.5);
  private camRelLook = new THREE.Vector3(0, 1.4, -18);
  private camFov = 54;
  private tabHidden = typeof document !== 'undefined' ? document.hidden : false;

  // WebXR seated cockpit state (inert when no headset session is active)
  private xrRig: THREE.Group | null = null;
  private interior: ShipInterior | null = null;
  private interiorExit?: () => void;
  private capitalHull = false;
  public requestVrCruiser?:()=>string;
  private xrBridge?:ShipInterior;
  private xrWalking=false;
  private xrWalkTurn=0;
  private xrWalkRequest=false;
  private readonly xrWalkInput=createEmptyXrFlightInput();
  private readonly xrWalkQuat=new THREE.Quaternion();

  private clearXrBridge(){
    this.xrWalking=this.xrWalkRequest=false;
    this.xrWalkTurn=0;
    this.xrBridge?.scene.removeFromParent();
    this.xrBridge?.dispose();
    this.xrBridge=undefined;
    if(this.vrCockpitFrame)this.vrCockpitFrame.aft.visible=true;
  }

  private updateVrWalk(pose:XRViewerPose,dt:number){
    const deck=this.xrBridge;
    if(!deck)return;
    const input=this.xrFlightInput;
    if(this.xrWalkRequest){
      this.xrWalkRequest=false;
      this.xrWalking=true;
      this.autoAlignActive=this.autoCruiseToTargetActive=this.autoPursuitActive=this.cruiseToggle=false;
      this.combatWorld?.setAutoPursuitActive(false);
      this.angVel.set(0,0,0);
      this.queuedMissileFire=false;
      this.flightDeck?.reset();
      this.xrInputsArmed=false;
    }
    if(!this.xrWalking)return;
    if(input.cycleWeapon||this.combatWorld?.isDestroyed()){
      this.xrWalking=false;
      this.xrWalkTurn=0;
      deck.stop();
      this.recenterWebXrSeat();
    }else if(this.xrInputsArmed){
      if(input.cycleTarget)deck.useLift();
      this.xrWalkTurn+=input.snapTurnRad+input.yaw*1.35*dt;
      const q=pose.transform.orientation;
      _xrHeadEuler.setFromQuaternion(this.xrViewerQuat.set(q.x,q.y,q.z,q.w),'YXZ');
      deck.setVrMotion(input.moveX,input.moveY,this.xrWalkTurn+this.xrYawRecenterRad+_xrHeadEuler.y);
    }else deck.stop();
    // Never pass walking axes or buttons to propulsion, gunnery or ship rotation.
    Object.assign(input,this.xrWalkInput);
    input.brake=true;
  }

  private placeVrBridge(dt:number){
    if(!this.xrRig||!this.vrCockpitFrame)return;
    if(!this.capitalHull||!this.vrComfortSettings.cockpitFrame){
      if(this.xrBridge)this.clearXrBridge();
      return;
    }
    if(!this.xrBridge){
      const deck=this.xrBridge=new ShipInterior(false,true,false);
      // The XR scene already supplies the sun and fill lights.
      for(const child of [...deck.scene.children])if(child instanceof THREE.Light)deck.scene.remove(child);
      deck.addVrSigns();
      deck.z=-4.5;
      this.xrRig.add(deck.scene);
      this.vrCockpitFrame.aft.visible=false;
    }
    const deck=this.xrBridge;
    if(!this.xrWalking){
      deck.lower=false;deck.travel=0;deck.x=0;deck.z=-4.5;deck.stop();
    }
    deck.update(dt,1,this.lastCombatTelemetry??null,this.systemManager.currentSpec.name);
    deck.scene.rotation.y=-this.xrYawRecenterRad-this.xrWalkTurn;
    deck.scene.position.copy(deck.camera.position).negate().applyQuaternion(deck.scene.quaternion).add(this.xrSeatHeadOffset);
  }
  private vista?: THREE.PerspectiveCamera;
  private flightDeck?: FlightDeck;
  private vrCockpitFrame: VrCockpitFrameRig | null = null;
  private vrVignette: VrComfortVignette | null = null;
  private xrSupported = false;
  private xrSession: XRSession | null = null;
  private xrSessionActive = false;
  private xrStatusLabel = 'WebXR indisponible sur cet appareil';
  private vrComfortSettings: VrComfortSettings = loadVrComfortSettings();
  private xrPrevShipVisible = true;
  private xrInitialFramesPending = 0;
  private xrTargetWorld = new THREE.Vector3();
  private xrViewerQuat = new THREE.Quaternion();
  private xrInputsArmed = false;
  private xrResetSeat = () => this.recenterWebXrSeat();
  private xrReference: XRReferenceSpace | null = null;
  private xrSeatHeadOffset = new THREE.Vector3(0, 0, 0);
  private xrYawRecenterRad = 0;
  private xrStabilizedRigQuat = new THREE.Quaternion();
  private xrControllerPrevState: XrControllerPrevState = createXrControllerPrevState();
  private xrFlightInput: XrFlightInput = createEmptyXrFlightInput();
  private xrVignetteSmoothed = 0;
  private xrPrevFrameMs = 0;

  // Timing, adaptive DRS & telemetry throttling
  private lastTime = 0;
  private elapsed = 0;
  private lastTelemetryTime = 0;
  private lastInputTime = 0;
  private basePixelRatio = 1;
  private drsScale = 1.0;
  private emaFrameMs = 16.6;
  private lastDrsAdjustTime = 0;
  private qualityMode: QualityMode = SpaceEngine.loadQualityMode();
  private autoTier: 0 | 1 | 2 | 3 = 3;
  private autoQualityLevel = 0.85;
  private autoTargetFps = 60;
  private thermalPressure = 0;
  private autoLowStreakMs = 0;
  private autoCoolStreakMs = 0;
  private useComposer = false;
  private maxTextureSize = 4096;
  private lastDestRefreshTime = 0;
  private lastDestSystemKey = '';
  private cachedDestinations: DestinationItem[] = [];
  private mapOpen = false;
  private photoMode = false;
  private photoYaw = 0.52;
  private photoPitch = 0.22;
  private photoDist = 22;
  private photoZoom = 1.0;
  private photoBaseFov = 54;
  private photoPointers = new Map<number, { x: number; y: number }>();
  private photoPinchDist = 0;
  private photoZoomHandler: ((zoom: number) => void) | null = null;
  private photoPrevShipVisible = true;
  private lastRenderTime = 0;
  private perfAccumMs = 0;
  private perfFrames = 0;
  private emaPhysicsMs = 0.2;
  private emaPlanetsMs = 0.4;
  private emaCombatMs = 0.3;
  private emaRenderMs = 4.0;
  private lastPerfMetrics: PerfMetrics = {
    fps: 60,
    frameMs: 16.6,
    targetFps: 60,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    physicsMs: 0,
    planetsMs: 0,
    combatMs: 0,
    renderMs: 0,
    topCost: 'Rendu GPU',
    paused: false,
  };
  private contextLostHandler: ((e: Event) => void) | null = null;
  private contextRestoredHandler: (() => void) | null = null;
  private firstFrameHandler: (() => void) | null = null;
  private bootComplete = false;
  private firstFrameEmitted = false;
  private orientationResizeTimer: number | null = null;

  private static loadQualityMode(): QualityMode {
    try {
      // Recovery applies to this page load only. Leave the saved preset intact.
      if (new URLSearchParams(location.search).get('boot') === 'eco') return 'eco';
      const saved = window.localStorage.getItem('astraea_quality_mode_v1');
      if (saved === 'high' || saved === 'auto' || saved === 'eco') return saved;
    } catch {
      // Ignore storage failures
    }
    return 'auto';
  }

  public setFirstFrameHandler(cb: (() => void) | null): void {
    this.firstFrameHandler = cb;
    if (cb && this.firstFrameEmitted) {
      cb();
    }
  }

  constructor(
    mount: HTMLElement,
    onTelemetry: (data: FlightTelemetry) => void,
    onContextLost?: (lost: boolean) => void,
  ) {
    this.mount = mount;
    this.onTelemetry = onTelemetry;
    this.onContextLost = onContextLost;
  }

  public async init(): Promise<void> {
    const panel = document.getElementById('boot-splash');
    const stage = async (goal: number, label: string) => {
      if (panel) panel.dataset.goal = String(goal);
      const status = document.getElementById('boot-splash-status');
      if (status) status.textContent = label;
      await new Promise<void>(resolve => {
        if (typeof document !== 'undefined' && document.hidden) {
          window.setTimeout(resolve, 0);
        } else {
          requestAnimationFrame(() => resolve());
        }
      });
      return !this.disposed;
    };
    if (!await stage(180, 'Initialisation du rendu…')) return;
    const isTouchLike =
      window.matchMedia?.('(pointer: coarse)').matches ||
      window.innerWidth <= 900;

    // 1. Initialize renderer with guaranteed logarithmic depth buffer (single context acquisition)
    const { renderer, backend, isSoftwareGl } = await this.createRenderer(isTouchLike);
    if (this.disposed) {
      renderer.dispose();
      return;
    }

    this.isSoftwareGl = isSoftwareGl;
    this.isMobile = isSoftwareGl || isTouchLike;
    this.autoTier = this.getDefaultAutoTier();
    this.autoQualityLevel = this.tierToQualityLevel(this.autoTier);
    this.autoTargetFps = this.tierToTargetFps(this.autoTier);

    this.renderer = renderer;
    this.backend = backend;

    const width = this.mount.clientWidth || window.innerWidth;
    const height = this.mount.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.computeBasePixelRatio(dpr);
    this.basePixelRatio = pixelRatio;
    this.drsScale = 1.0;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = this.shouldEnableShadows();
    renderer.shadowMap.type = THREE.PCFShadowMap;
    if (renderer.info) {
      renderer.info.autoReset = false;
    }

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    this.mount.appendChild(renderer.domElement);

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.graphicsLost = true;
      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      this.resetTouchInput();
      this.keys.clear();
      this.charKeys.clear();
      this.onContextLost?.(true);
    };
    this.contextRestoredHandler = () => {
      if (this.disposed) return;
      this.graphicsLost = false;
      this.env?.invalidateSky();
      if (!this.xrSessionActive) {
        if (!this.bootComplete) { this.onContextLost?.(false); return; }
        this.setQualityMode('eco');
        this.handleResize();
        this.lastTime = performance.now();
        this.lastRenderTime = 0;
        this.scheduleNextFrame();
      }
      this.onContextLost?.(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler, false);
    renderer.domElement.addEventListener('webglcontextrestored', this.contextRestoredHandler, false);

    // 2. Scene, macro far-plane camera (0.6 m -> 250,000 km), and reflection environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x030508);
    this.scene.fog = this.atmosFog;

    this.viewHeight = height;
    this.camera = new THREE.PerspectiveCamera(this.camFov, width / height, CAMERA_NEAR, CAMERA_FAR);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.xrRig = new THREE.Group();
    this.xrRig.name = 'WebXRCockpitRig';
    this.scene.add(this.xrRig);
    this.vrCockpitFrame = createVrCockpitRigFrame(0x38bdf8);
    this.xrRig.add(this.vrCockpitFrame.group);
    this.vrVignette = createVrComfortVignetteMesh();
    this.camera.add(this.vrVignette.mesh);
    void this.probeWebXrSupport();

    if (!await stage(260, 'Éclairage orbital…')) return;
    if (!this.isSoftwareGl && this.qualityMode !== 'eco') try {
      const pmrem = new THREE.PMREMGenerator(renderer as unknown as THREE.WebGLRenderer);
      const roomEnv = new RoomEnvironment();
      this.envTexture = pmrem.fromScene(roomEnv, 0.04, 0.1, 100, { size: this.isMobile ? 64 : 128 }).texture;
      this.scene.environment = this.envTexture;
      this.scene.environmentIntensity = 0.47;
      roomEnv.dispose();
      pmrem.dispose();
    } catch {
      // Safe fallback if backend does not support PMREMGenerator
    }

    // Enable 4x MSAA HalfFloat EffectComposer with restrained selective HDR bloom when allowed by quality tier
    this.useComposer = this.shouldEnableComposer();
    if (this.useComposer) {
      this.ensureComposer(width, height, pixelRatio);
    }

    const maxAniso = renderer.capabilities?.getMaxAnisotropy?.() ?? 4;
    this.maxAnisotropy = maxAniso;
    this.maxTextureSize = renderer.capabilities?.maxTextureSize ?? 4096;

    // 3. Build permanent starfield + Milky Way dome, star system manager, hyperspace tunnel, and ship
    if (!await stage(320, 'Création des matériaux…')) return;
    const rockSize = this.qualityMode === 'high' && !this.isSoftwareGl ? 512 : (this.isMobile || this.qualityMode === 'eco' ? 128 : 256);
    this.textures = await prepareSpaceTextures(this.seedInt, maxAniso, rockSize, p => {
      if (panel && !this.disposed) panel.dataset.goal = String(320 + Math.round(200 * p));
    });
    if (this.disposed) { this.textures.dispose(); return; }
    if (!await stage(540, 'Cartographie du ciel…')) return;
    const startLowSky = this.isSoftwareGl || this.qualityMode === 'eco' || (this.qualityMode === 'auto' && this.isMobile);
    this.env = buildSpaceEnvironment(this.seedInt, this.textures, startLowSky);
    this.env.setLowQuality(startLowSky);
    this.env.setHighQuality(this.qualityMode === 'high' && !this.isSoftwareGl, this.maxTextureSize, startLowSky);
    this.scene.add(this.env.skyGroup);

    // Volumetric swirling gas-giant cloud immersion dome (depth-graded background haze complementing 3D cloud decks)
    const gasDiveGeo = new THREE.SphereGeometry(48, this.isMobile ? 16 : 22, this.isMobile ? 12 : 14);
    this.gasDiveMat = new THREE.ShaderMaterial({
      vertexShader: GAS_DIVE_VERT,
      fragmentShader: GAS_DIVE_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0xd4965d) },
        uSunDir: { value: this.currentSunDir.clone() },
        uPlanetUp: { value: new THREE.Vector3(0, 1, 0) },
        uOpacity: { value: 0 },
        uDepthT: { value: 0 },
        uTime: { value: 0 },
        uQuality: { value: this.autoQualityLevel },
      },
      side: THREE.BackSide,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    this.gasDiveMesh = new THREE.Mesh(gasDiveGeo, this.gasDiveMat);
    this.gasDiveMesh.renderOrder = -450;
    this.gasDiveMesh.frustumCulled = false;
    this.gasDiveMesh.visible = false;
    this.scene.add(this.gasDiveMesh);

    // Local 3D fly-through gas-giant cloud billows (single draw call, visible strictly while diving inside cloud strata)
    const puffBoxSize = 1500;
    const puffCount = this.isMobile ? 76 : 112;
    const puffPos = new Float32Array(puffCount * 3);
    const puffSize = new Float32Array(puffCount);
    const puffPhase = new Float32Array(puffCount);
    const puffRng = new SeededRng(hashString(`${this.seedString}:gas-puffs`));
    for (let i = 0; i < puffCount; i++) {
      puffPos[i * 3] = puffRng.range(0, puffBoxSize);
      puffPos[i * 3 + 1] = puffRng.range(0, puffBoxSize);
      puffPos[i * 3 + 2] = puffRng.range(0, puffBoxSize);
      puffSize[i] = puffRng.range(160, 340);
      puffPhase[i] = puffRng.range(0, Math.PI * 2);
    }
    const puffGeo = new THREE.BufferGeometry();
    puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPos, 3));
    puffGeo.setAttribute('aSize', new THREE.BufferAttribute(puffSize, 1));
    puffGeo.setAttribute('aPhase', new THREE.BufferAttribute(puffPhase, 1));
    this.gasCloudPuffsMat = new THREE.ShaderMaterial({
      vertexShader: GAS_CLOUD_PUFFS_VERT,
      fragmentShader: GAS_CLOUD_PUFFS_FRAG,
      uniforms: {
        uOriginMod: { value: new THREE.Vector3() },
        uSunDir: { value: this.currentSunDir.clone() },
        uPlanetUp: { value: new THREE.Vector3(0, 1, 0) },
        uColor: { value: new THREE.Color(0xe5b884) },
        uDeepColor: { value: new THREE.Color(0x5a371f) },
        uBoxSize: { value: puffBoxSize },
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(2, window.devicePixelRatio || 1) },
        uWindSpeed: { value: 42 },
        uOpacity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.gasCloudPuffs = new THREE.Points(puffGeo, this.gasCloudPuffsMat);
    this.gasCloudPuffs.frustumCulled = false;
    this.gasCloudPuffs.renderOrder = 6;
    this.gasCloudPuffs.visible = false;
    this.scene.add(this.gasCloudPuffs);

    // Physical camera-centered Rayleigh/Mie atmospheric sky dome during planetary entry & flight
    const atmoSkyGeo = new THREE.SphereGeometry(46, this.isMobile ? 20 : 28, this.isMobile ? 14 : 18);
    this.atmoSkyMat = new THREE.ShaderMaterial({
      vertexShader: ATMO_SKY_VERT,
      fragmentShader: ATMO_SKY_FRAG,
      uniforms: {
        uAtmoColor: { value: new THREE.Color(0x4ba3ff) },
        uSunsetColor: { value: new THREE.Color(0xff8d4d) },
        uSunColor: { value: new THREE.Color(0xfff3dd) },
        uSunDir: { value: this.currentSunDir.clone() },
        uPlanetUp: { value: new THREE.Vector3(0, 1, 0) },
        uShipForward: { value: new THREE.Vector3(0, 0, -1) },
        uAtmoStrength: { value: 0 },
        uThinAtmo: { value: 0 },
        uReentryHeat: { value: 0 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.NormalBlending,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    this.atmoSkyMesh = new THREE.Mesh(atmoSkyGeo, this.atmoSkyMat);
    this.atmoSkyMesh.renderOrder = -470;
    this.atmoSkyMesh.frustumCulled = false;
    this.atmoSkyMesh.visible = false;
    this.scene.add(this.atmoSkyMesh);

    // Physically calibrated host-star directional key light + restrained deep-space fill & rim
    const keyLight = new THREE.DirectionalLight(0xfff3dd, 2.25);
    keyLight.position.set(100, 40, -100);
    keyLight.castShadow = this.shouldEnableShadows();
    const shadowSize = this.isMobile ? 512 : 1024;
    keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.keyLight = keyLight;
    this.fitSunShadow();
    this.scene.add(keyLight);
    this.scene.add(keyLight.target);

    this.hemiFill = new THREE.HemisphereLight(0x4d73a1, 0x1d2e47, 0.34);
    this.scene.add(this.hemiFill);

    this.rimLight = new THREE.DirectionalLight(0x7ca2d6, 0.30);
    this.rimLight.position.set(-90, 42, 85);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    // Subtle cool underside bounce fill so ventral hatches, pipes, thrusters & turrets stay readable
    this.bellyFill = new THREE.DirectionalLight(0x6392cf, 0.44);
    this.bellyFill.position.set(-30, -130, 50);
    this.scene.add(this.bellyFill);
    this.scene.add(this.bellyFill.target);

    // Existing spacecraft (preserved intact, batched static geometry & mobile-tuned lighting)
    if (!await stage(620, 'Assemblage du vaisseau…')) return;
    this.ship = buildCustomSpacecraft(this.shipBlueprint, this.seedInt, this.textures.thrusterPlume,
      maxAniso, this.textures.nozzleGlow, this.isMobile, false);
    this.scene.add(this.ship.group);

    // Pooled 3D multiplayer ally ships group (real 3D spacecraft, never blue cones)
    this.allyGroup = new THREE.Group();
    this.allyGroup.name = 'RemoteAlliesGroup';
    this.scene.add(this.allyGroup);

    // Multi-planet star system manager + cinematic hyperspace effect
    const lowPlanetShader = this.qualityMode === 'eco' || (this.qualityMode === 'auto' && this.isMobile);
    this.systemManager = new StarSystemManager(this.seedInt, lowPlanetShader, maxAniso, this.textures);
    this.scene.add(this.systemManager.group);

    this.hyperspaceFx = new HyperspaceEffect(this.seedInt, this.isMobile);
    this.scene.add(this.hyperspaceFx.group);

    if (!await stage(700, 'Préparation de la flotte…')) return;
    // Space & atmospheric combat, mining asteroids, and derelict wrecks world
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
    this.combatWorld = new CombatWorld(
      this.shipStats,
      this.audio,
      {
        onLootCollected: (gain, source) => this.combatCallbacks?.onLootCollected(gain, source),
        onEnemyDestroyed: (kind,arch) => this.combatCallbacks?.onEnemyDestroyed(kind,arch),
        onWreckLooted: () => this.combatCallbacks?.onWreckLooted(),
        onAsteroidMined: () => this.combatCallbacks?.onAsteroidMined(),
        onPlayerShieldHit: (worldHitDir, shieldBroken) => {
          if (!this.playerShieldRig) return;
          _tmpTargetQuat.copy(this.shipQuat).invert();
          this.shieldHitLocalScratch.copy(worldHitDir).applyQuaternion(_tmpTargetQuat);
          this.playerShieldRig.triggerImpact(this.shieldHitLocalScratch, shieldBroken);
        },
        onPlayerDestroyed: () => {
          this.leaveDeck();
          this.ship.group.visible = false;
          this.autoAlignActive = false;
          this.autoCruiseToTargetActive = false;
          this.autoPursuitActive = false;
          this.combatWorld?.setAutoPursuitActive(false);
          this.cruiseToggle = false;
          if (this.combatCallbacks) return this.combatCallbacks.onPlayerDestroyed();
          return {
            lost: { titane: 0, silicium: 0, plasma: 0, quantique: 0, credits: 0 },
            summary: '',
          };
        },
        onPlayerRespawn: () => {
          // Safe nearby respawn ~580m away from destruction point, facing forward
          _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
          this.shipLocalPos.addScaledVector(_vecForward, -580);
          this.shipLocalPos.y += 140;
          this.shipVel.copy(_vecForward).multiplyScalar(24);
          this.angVel.set(0, 0, 0);
          this.ship.group.visible = true;
          this.ship.group.position.copy(this.shipLocalPos);
          this.combatCallbacks?.onPlayerRespawn();
          this.publishTelemetry(true);
        },
        onPvpHitDealt: (targetSlot, damage) => {
          this.outboxFireSeq = (this.outboxFireSeq + 1) % 100;
          this.outboxHitSlot = targetSlot;
          this.outboxHitDmg = Math.max(1, Math.min(99, Math.round(damage)));
          this.outboxHitClearAt = performance.now() + 480;
          this.combatCallbacks?.onPvpHitDealt(targetSlot, damage);
        },
        onPlayerFiredLaser: () => {
          this.outboxFireSeq = (this.outboxFireSeq + 1) % 100;
          this.combatCallbacks?.onPlayerFiredLaser();
        },
        onSubsystemsChanged: (subsystems, hitId, disabledCruiser) => {
          this.combatCallbacks?.onSubsystemsChanged?.(subsystems, hitId, disabledCruiser);
        },
        onCombatFled: (loss, summary, report) => {
          this.combatCallbacks?.onCombatFled?.(loss, summary, report);
        },
      },
      {
        plumeTexture: this.textures.thrusterPlume,
        nozzleGlowTexture: this.textures.nozzleGlow,
        maxAnisotropy: maxAniso,
        isMobile: this.isMobile,
        rockAlbedo: this.textures.rockAlbedo,
        rockBump: this.textures.rockBump,
      },
    );
    this.combatWorld.setPvpEnabled(this.pvpEnabled);
    this.systemManager.setQualityMode(this.qualityMode, this.isMobile);
    this.combatWorld.setQualityMode(this.qualityMode);
    this.combatWorld.capitalHull.configure(this.shipMetrics);
    this.combatWorld.setPixelRatio(pixelRatio);
    if (this.latestCargoSnapshot) {
      this.combatWorld.setPlayerCargo(this.latestCargoSnapshot);
    }
    this.scene.add(this.combatWorld.group);

    this.fleetEscorts = new FleetEscortVisuals(
      this.seedInt,
      this.textures,
      maxAniso,
      this.isMobile,
    );
    this.fleetEscorts.setLeader(this.shipBlueprint);
    this.fleetEscorts.setBehavior(this.escortBehavior);
    this.fleetEscorts.setDistance(this.escortDistanceM);
    this.scene.add(this.fleetEscorts.group);
    if (this.pendingEscortRoster) {
      this.fleetEscorts.syncRoster(
        this.pendingEscortRoster.ships,
        this.pendingEscortRoster.activeShipId,
        this.shipLocalPos,
        this.shipQuat,
      );
      this.pendingEscortRoster = null;
    }

    this.applyAutoTier(true);

    // Thin energy coating follows the same solid surfaces as the active ship.
    this.playerShieldRig = new HexShieldRig({
      sourceGroup: this.ship.group,
      colorFull: 0x38bdf8,
      colorMid: 0x38bdf8,
      colorLow: 0x38bdf8,
      baseOpacity: 0.20,
      hexScale: 8.8,
      offsetFactor: 0.0007,
      maxOffset: 0.08,
      localizedImpact: true,
      hideOnZero: true,
    });
    this.scene.add(this.playerShieldRig.mesh);

    if (!await stage(790, 'Génération du système…')) return;
    // Load origin star system (Hélios-01, 7 planets + moons + reachable neighboring stars)
    this.loadOriginSystemAndSpawn(true);
    if (!await stage(875, 'Calcul de la voûte céleste…')) return;
    if (renderer instanceof THREE.WebGLRenderer) {
      this.env.bakeIfNeeded(renderer);
    }

    // Do not compile the entire scene here. It includes hidden terrain, inactive
    // combat pools and XR objects. Render only what the launch camera can see.
    if (!await stage(955, 'Cadrage orbital…')) return;
    this.camera.updateMatrixWorld();
    if (!await stage(985, 'Premier rendu…')) return;
    this.tabHidden = document.hidden;
    this.bootComplete = true;
    this.bindEvents();
    // Orientation can change during staged boot, before resize listeners exist.
    // Avoid reallocating render targets on the common unchanged-size path.
    const mountedWidth = this.mount.clientWidth;
    const mountedHeight = this.mount.clientHeight;
    if (mountedWidth && mountedHeight &&
        (mountedHeight !== this.viewHeight || this.camera.aspect !== mountedWidth / mountedHeight)) {
      this.handleResize();
    }
    this.lastTime = performance.now();
    this.lastInputTime = performance.now();
    this.publishTelemetry(true);
    this.scheduleNextFrame();
  }

  private pickFreshSessionEntropy(): number {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0];
    }
    return hashIntegers(Date.now() & 0xffffffff, Math.floor(performance.now() * 1000), this.originShifts + 17);
  }

  public setInitialSector(sector: SectorCoordRef | null): void {
    this.initialSector = sector
      ? {
          galaxy: { ...sector.galaxy },
          sector: { ...sector.sector },
          system: { ...sector.system },
        }
      : null;
  }

  public setInitialShipBlueprint(bp: CustomShipBlueprint): void {
    this.shipBlueprint = bp;
    this.shipMetrics = computeShipMetrics(bp);
    this.fleetEscorts?.setLeader(bp);
    this.combatWorld?.capitalHull.configure(this.shipMetrics);
    this.fitSunShadow();
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
  }

  private syncParticlePixelRatio(ratio: number): void {
    if (this.gasCloudPuffsMat?.uniforms.uPixelRatio) {
      this.gasCloudPuffsMat.uniforms.uPixelRatio.value = Math.min(2, Math.max(0.5, ratio));
    }
    this.combatWorld?.setPixelRatio(ratio);
  }

  private loadOriginSystemAndSpawn(useSavedSector = false): void {
    const saved = useSavedSector ? this.initialSector : null;
    const rng = saved
      ? new SeededRng(
          hashIntegers(
            saved.galaxy.x ^ (saved.sector.x << 8),
            saved.sector.y ^ (saved.system.x << 8),
            saved.system.y ^ (saved.system.z << 8),
          ),
        )
      : new SeededRng(this.pickFreshSessionEntropy());
    const galaxy = saved ? { ...saved.galaxy } : { x: 0, y: 0, z: 0 };
    const sector = saved
      ? { ...saved.sector }
      : { x: rng.int(120, 128), y: rng.int(8, 14), z: rng.int(120, 128) };
    const system = saved
      ? { ...saved.system }
      : { x: rng.int(400, 412), y: rng.int(8, 14), z: rng.int(400, 412) };
    this.closestBody = null;
    this.inGasGiant = false;
    this.fleetEscorts?.clearPatrol();
    this.systemManager.loadSystem(galaxy, sector, system);
    this.env.setGalaxyOffset(galaxy);
    this.applySystemLighting();

    // Pick a varied scenic planet (prefer non-moons for dramatic first-frame scale)
    const majorPlanets = this.systemManager.planets.filter((p) => !p.params.isMoon);
    const pool = majorPlanets.length > 0 ? majorPlanets : this.systemManager.planets;
    // Prefer a ring silhouette or a temperate shoreline within the current system.
    // No reroll of the system, save data or procedural seeds.
    const scenic = pool.filter(p=>p.params.biome==='temperate-ocean'||p.params.hasRings);
    const candidates = scenic.length ? scenic : pool;
    const spawnPlanet = candidates.length ? candidates[rng.int(0,candidates.length-1)] : this.systemManager.getHeroPlanet();

    if (spawnPlanet) {
      this.placeShipAtPlanet(spawnPlanet, 'orbital-arrival', 28);
      this.fleetEscorts?.startPatrol(this.shipLocalPos,this.shipQuat,this.camera.aspect);
    } else {
      this.floatingOrigin = createCoords(galaxy, sector, system);
      this.shipLocalPos.set(0, 0, 0);
      this.shipQuat.identity();
      this.shipVel.set(0, 0, -28);
    }
    this.selectedTargetId = null;
    this.hyperspacePhase = 'idle';
    this.hyperspaceFlash = 0;
    this.updateSystemState();
    this.repopulateCombatAroundShip();
  }

  private applySystemLighting(): void {
    const star = this.systemManager.currentSpec.star;
    this.keyLight.color.setHex(star.lightHex);
    this.keyLight.intensity = star.lightIntensity * this.currentEclipseFactor;

    // Spectral-class Kelvin-calibrated dramatic cinematic rim & hemisphere ship fill
    const sc = star.spectralClass;
    if (sc === 'O' || sc === 'B') {
      _hemiBaseSky.setHex(0x4a78c2);
      _rimSpectralColor.setHex(0xa8d0ff);
      this.rimLight.intensity = 0.92;
    } else if (sc === 'A') {
      _hemiBaseSky.setHex(0x5276a8);
      _rimSpectralColor.setHex(0xc4deff);
      this.rimLight.intensity = 0.86;
    } else if (sc === 'K') {
      _hemiBaseSky.setHex(0x5a5068);
      _rimSpectralColor.setHex(0xf2b57f);
      this.rimLight.intensity = 0.74;
    } else if (sc === 'M') {
      _hemiBaseSky.setHex(0x543a44);
      _rimSpectralColor.setHex(0xe88a68);
      this.rimLight.intensity = 0.68;
    } else {
      _hemiBaseSky.setHex(0x45668f);
      _rimSpectralColor.setHex(0x8ec0ff);
      this.rimLight.intensity = 0.82;
    }
    this.hemiFill.color.copy(_hemiBaseSky);
    this.rimLight.color.copy(_rimSpectralColor);
  }

  private placeShipAtPlanet(
    planet: ProceduralPlanet,
    mode: 'low-orbit' | 'orbital-arrival',
    forwardSpeed: number,
  ): void {
    // Compute sun direction at planet location so arrival is always dramatically sunlit
    diffMeters(this.systemManager.currentSpec.star.coords, planet.coords, _tmpDiff);
    const sDist = Math.hypot(_tmpDiff.x, _tmpDiff.y, _tmpDiff.z) || 1;
    const sunDir = new THREE.Vector3(_tmpDiff.x / sDist, _tmpDiff.y / sDist, _tmpDiff.z / sDist);
    const pose = planet.getArrivalPose(sunDir, mode);

    this.floatingOrigin = createCoords(
      planet.coords.galaxy,
      planet.coords.sector,
      planet.coords.system,
      {
        x: planet.coords.local.x + pose.offsetFromPlanet.x,
        y: planet.coords.local.y + pose.offsetFromPlanet.y,
        z: planet.coords.local.z + pose.offsetFromPlanet.z,
      },
    );
    this.shipLocalPos.set(0, 0, 0);
    this.shipQuat.copy(pose.quaternion);
    if (mode === 'orbital-arrival' && this.camera.aspect > 1.15) {
      // Keep the sunlit limb to one side of the ship on wide screens.
      const yaw = Math.min(0.39, (this.camera.aspect - 1.15) * 0.63);
      this.shipQuat.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.06, yaw, -0.10, 'YXZ')));
    }
    this.shipVel.set(0, 0, -forwardSpeed).applyQuaternion(this.shipQuat);
    this.angVel.set(0, 0, 0);
    this.cruiseToggle = false;
    this.currentCruiseBlend = 0;
    this.inGasGiant = false;

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    const initLookFwd = Math.max(65, this.shipMetrics.lengthMeters * 3.5);
    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, this.shipMetrics.camLookUp, -initLookFwd).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
    this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0).applyQuaternion(this.shipQuat);
    this.camera.lookAt(this.camLook);

    planet.forceLodUpdate();
  }

  private placeShipPreservingHeading(
    planet: ProceduralPlanet,
    arrivalForward: THREE.Vector3,
    forwardSpeed: number,
  ): void {
    const fwd = arrivalForward.clone().normalize();
    const rightVec = new THREE.Vector3().crossVectors(fwd, _worldUp);
    if (rightVec.lengthSq() < 1e-4) rightVec.crossVectors(fwd, new THREE.Vector3(1, 0, 0));
    rightVec.normalize();
    const upVec = new THREE.Vector3().crossVectors(rightVec, fwd).normalize();

    // Place ship on approach side looking straight onward in the same cosmic heading, planet framed slightly right/up
    const standoff = planet.params.radius * 2.15 + 12_000;
    const offsetX = -fwd.x * standoff + rightVec.x * (planet.params.radius * 0.42) + upVec.x * (planet.params.radius * 0.12);
    const offsetY = -fwd.y * standoff + rightVec.y * (planet.params.radius * 0.42) + upVec.y * (planet.params.radius * 0.12);
    const offsetZ = -fwd.z * standoff + rightVec.z * (planet.params.radius * 0.42) + upVec.z * (planet.params.radius * 0.12);

    this.floatingOrigin = createCoords(
      planet.coords.galaxy,
      planet.coords.sector,
      planet.coords.system,
      {
        x: planet.coords.local.x + offsetX,
        y: planet.coords.local.y + offsetY,
        z: planet.coords.local.z + offsetZ,
      },
    );
    this.shipLocalPos.set(0, 0, 0);
    // Preserve incoming hyperspace quaternion so the player keeps their exact flight orientation!
    this.shipVel.copy(fwd).multiplyScalar(forwardSpeed);
    this.angVel.set(0, 0, 0);
    this.cruiseToggle = false;
    this.currentCruiseBlend = 0;
    this.inGasGiant = false;

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    const arrLookFwd = Math.max(65, this.shipMetrics.lengthMeters * 3.5);
    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, this.shipMetrics.camLookUp, -arrLookFwd).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
    this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0).applyQuaternion(this.shipQuat);
    this.camera.lookAt(this.camLook);

    planet.forceLodUpdate();
  }

  private async createRenderer(
    isTouchLike: boolean,
  ): Promise<{ renderer: RendererLike; backend: 'WebGPU' | 'WebGL2'; isSoftwareGl: boolean }> {
    // Dedicated WebGL2 renderer guarantees crisp MSAA, PMREM metallic reflections,
    // logarithmic depth precision, and continuous Rayleigh Fresnel atmospheric shaders everywhere.
    // Acquire a single context up-front so disabled/sandboxed browsers fail cleanly without
    // triggering noisy THREE.WebGLRenderer console errors or double context allocation.
    let canvas: HTMLCanvasElement | null = null;
    const attempts: Array<WebGLContextAttributes | undefined> = [
      {
        antialias: !isTouchLike,
        powerPreference: isTouchLike ? 'default' : 'high-performance',
        alpha: false,
        depth: true,
        stencil: false,
        failIfMajorPerformanceCaveat: false,
      },
      {
        antialias: false,
        powerPreference: 'default',
        alpha: false,
        failIfMajorPerformanceCaveat: false,
      },
      undefined,
    ];
    let gl: WebGL2RenderingContext | null = null;
    for (const opts of attempts) {
      const attemptCanvas = document.createElement('canvas');
      try {
        const ctx = opts
          ? attemptCanvas.getContext('webgl2', opts)
          : attemptCanvas.getContext('webgl2');
        if (ctx) {
          canvas = attemptCanvas;
          gl = ctx as WebGL2RenderingContext;
          break;
        }
      } catch {
        // Try next context configuration
      }
    }
    if (!gl || !canvas) {
      throw new Error('WEBGL_UNAVAILABLE: WebGL context unavailable');
    }
    const isSoftwareGl = checkIsSoftwareGl(gl);
    try {
      const webglRenderer = new THREE.WebGLRenderer({
        canvas,
        context: gl,
        antialias: !isSoftwareGl && !isTouchLike,
        powerPreference: isTouchLike ? 'default' : 'high-performance',
        logarithmicDepthBuffer: true,
      });
      return {
        renderer: webglRenderer as unknown as RendererLike,
        backend: 'WebGL2',
        isSoftwareGl,
      };
    } catch (err) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      const detail = err instanceof Error ? err.message : 'WebGL context unavailable';
      throw new Error(`WEBGL_UNAVAILABLE: ${detail}`);
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleOrientationResize);
    window.addEventListener('pulsar:viewport-sync', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('touchstart', this.handleAudioGestureUnlock, { passive: true, capture: true });
    window.addEventListener('pointerdown', this.handleAudioGestureUnlock, { passive: true, capture: true });
    window.addEventListener('keydown', this.handleAudioGestureUnlock, { passive: true, capture: true });

    const dom = this.renderer?.domElement;
    if (dom) {
      dom.addEventListener('pointerdown', this.handlePointerDown);
      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
      window.addEventListener('pointercancel', this.handlePointerUp);
      dom.addEventListener('wheel', this.handleWheel, { passive: false });
      dom.addEventListener('contextmenu', this.handleContextMenu);
    }
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleOrientationResize);
    window.removeEventListener('pulsar:viewport-sync', this.handleResize);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    if (this.orientationResizeTimer !== null) {
      window.clearTimeout(this.orientationResizeTimer);
      this.orientationResizeTimer = null;
    }
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('pageshow', this.handlePageShow);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('touchstart', this.handleAudioGestureUnlock, true);
    window.removeEventListener('pointerdown', this.handleAudioGestureUnlock, true);
    window.removeEventListener('keydown', this.handleAudioGestureUnlock, true);
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation);

    const dom = this.renderer?.domElement;
    if (dom) {
      dom.removeEventListener('pointerdown', this.handlePointerDown);
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
      window.removeEventListener('pointercancel', this.handlePointerUp);
      dom.removeEventListener('wheel', this.handleWheel);
      dom.removeEventListener('contextmenu', this.handleContextMenu);
      if (this.contextLostHandler) {
        dom.removeEventListener('webglcontextlost', this.contextLostHandler);
      }
      if (this.contextRestoredHandler) {
        dom.removeEventListener('webglcontextrestored', this.contextRestoredHandler);
      }
    }
  }

  private resetTouchInput(): void {
    this.touchInput.moveX = 0;
    this.touchInput.moveY = 0;
    this.touchInput.analogMove = false;
    this.touchInput.steerYaw = 0;
    this.touchInput.steerPitch = 0;
    this.touchInput.vertical = 0;
    this.touchInput.roll = 0;
    this.touchInput.boost = false;
    this.touchInput.brake = false;
    this.touchInput.fireMissile = false;
    this.touchInput.fireLaser = false;
  }

  private handleAudioGestureUnlock = (): void => {
    if (this.disposed || this.tabHidden) return;
    this.audio.unlockFromGesture();
  };

  private handlePageHide = (): void => {
    this.audio.setBackgroundPaused(true);
  };

  private handlePageShow = (): void => {
    if (!document.hidden && !this.disposed) {
      this.audio.setBackgroundPaused(false);
    }
  };

  private handleVisibilityChange = (): void => {
    this.tabHidden = document.hidden;
    this.audio.setBackgroundPaused(this.tabHidden);
    if (this.tabHidden) {
      if (!this.xrSessionActive) {
        cancelAnimationFrame(this.frameId);
        window.clearTimeout(this.frameId);
      }
      this.keys.clear();
      this.charKeys.clear();
      this.resetTouchInput();
      this.lastPerfMetrics = { ...this.lastPerfMetrics, paused: true, fps: 0 };
    } else if (!this.disposed && !this.mapOpen && !this.xrSessionActive) {
      this.lastTime = performance.now();
      this.lastRenderTime = 0;
      this.scheduleNextFrame();
    }
  };

  private markActive(): void {
    this.lastInputTime = performance.now();
  }

  public setMapOpen(open: boolean): void {
    if (this.mapOpen === open) return;
    this.mapOpen = open;
    if (open) {
      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      this.keys.clear();
      this.charKeys.clear();
      this.hitstopRemainingSec = 0;
      this.resetTouchInput();
      this.lastPerfMetrics = { ...this.lastPerfMetrics, paused: true, fps: 0 };
      this.publishTelemetry(true);
    } else if (!this.disposed && !this.tabHidden) {
      this.lastTime = performance.now();
      this.lastRenderTime = 0;
      this.lastPerfMetrics = { ...this.lastPerfMetrics, paused: false };
      this.scheduleNextFrame();
    }
  }

  private handleOrientationResize = (): void => {
    this.handleResize();
    if (this.orientationResizeTimer !== null) {
      window.clearTimeout(this.orientationResizeTimer);
    }
    this.orientationResizeTimer = window.setTimeout(() => {
      this.orientationResizeTimer = null;
      this.handleResize();
    }, 180);
  };

  private handleResize = (): void => {
    if (!this.renderer || !this.camera || this.xrSessionActive) return;
    const width = Math.max(
      1,
      Math.round(this.mount.clientWidth || window.visualViewport?.width || window.innerWidth),
    );
    const height = Math.max(
      1,
      Math.round(this.mount.clientHeight || window.visualViewport?.height || window.innerHeight),
    );
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.computeBasePixelRatio(dpr);
    this.basePixelRatio = pixelRatio;
    const appliedRatio =
      this.qualityMode === 'auto'
        ? pixelRatio * this.drsScale
        : pixelRatio;
    this.viewHeight = height;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(appliedRatio);
    this.renderer.setSize(width, height);
    this.syncParticlePixelRatio(appliedRatio);
    if (this.composer && this.useComposer) {
      this.composer.setPixelRatio(appliedRatio);
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      const bloomShift = this.isMobile ? 2 : 1;
      this.bloomPass.resolution.set(Math.max(1, width >> bloomShift), Math.max(1, height >> bloomShift));
    }
    updateLightweightAoResolution(this.aoPass, width, height, appliedRatio);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.interior || this.xrSessionActive || this.mapOpen) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const code = e.code;

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!this.keys.has(code)) {
      if (code === 'KeyF') this.toggleCruise();
      if (code === 'Backquote') this.toggleFlightAssist();
      if (code === 'KeyT') this.alignToTarget();
      if (code === 'KeyJ' || code === 'Enter') this.triggerHyperspaceJump();
      if (code === 'KeyR') this.resetToOrigin();
      if (code === 'KeyU') this.toggleAudio();
      if (code === 'KeyV') this.togglePointerSteer();
      if (code === 'KeyB') {
        this.queuedMissileFire = true;
      }
      if (code === 'KeyP') {
        this.toggleAutoPursuit();
      }
      if (code === 'Digit1') {
        this.setWeapon('laser');
      }
      if (code === 'Digit2') {
        this.setWeapon('burst');
      }
      if (code === 'Digit3') {
        this.setWeapon('heavy');
      }
      if (code === 'Escape') {
        this.selectedTargetId = null;
        this.autoAlignActive = false;
        this.autoPursuitActive = false;
        this.combatWorld?.setAutoPursuitActive(false);
        this.combatWorld?.setManualTarget(null);
        this.publishTelemetry(true);
      }
      if (code === 'Tab') {
        e.preventDefault();
        if ((this.lastCombatTelemetry?.hostileCount ?? 0) > 0) {
          this.cycleEnemyTarget();
        } else {
          this.cycleTarget();
        }
      }
    }

    if (this.photoMode) {
      return;
    }

    this.keys.add(code);
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key && e.key.length === 1) {
      this.charKeys.add(e.key.toLowerCase());
    }
    this.markActive();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.key && e.key.length === 1) {
      this.charKeys.delete(e.key.toLowerCase());
    }
  };

  private handleBlur = (): void => {
    this.interior?.stop();
    this.keys.clear();
    this.charKeys.clear();
    this.resetTouchInput();
    this.isDragging = false;
    this.activeDragPointerId = null;
    this.mouseFireLaser = false;
    this.photoPointers.clear();
    this.photoPinchDist = 0;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (this.interior || this.xrSessionActive) return;
    if (e.target !== this.renderer?.domElement) return;
    if (this.photoMode) {
      this.photoPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.photoPointers.size === 2) {
        const pts = Array.from(this.photoPointers.values());
        this.photoPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      }
      this.markActive();
      return;
    }
    if (e.pointerType === 'mouse' && e.button === 2) {
      this.queuedMissileFire = true;
      this.markActive();
      return;
    }
    if (e.pointerType === 'mouse' && e.button === 0 && this.pointerSteer) {
      this.mouseFireLaser = true;
      this.markActive();
      return;
    }
    if (this.activeDragPointerId !== null) return;
    this.activeDragPointerId = e.pointerId;
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.pointerDownTime = performance.now();
    this.pointerMovedDist = 0;
    this.markActive();
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.interior) return;
    if (this.photoMode) {
      const prev = this.photoPointers.get(e.pointerId);
      if (!prev) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      prev.x = e.clientX;
      prev.y = e.clientY;
      if (this.photoPointers.size >= 2) {
        const pts = Array.from(this.photoPointers.values());
        const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        if (this.photoPinchDist > 8 && d > 8) {
          const factor = d / this.photoPinchDist;
          this.setPhotoZoom(this.photoZoom * factor, true);
        }
        this.photoPinchDist = d;
      } else {
        this.photoYaw -= dx * 0.0068;
        this.photoPitch = THREE.MathUtils.clamp(this.photoPitch + dy * 0.0058, -1.38, 1.38);
      }
      this.markActive();
      return;
    }

    if (e.pointerType === 'mouse') {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      this.pointerNdcX = (e.clientX / w) * 2 - 1;
      this.pointerNdcY = (e.clientY / h) * 2 - 1;
    }

    if (this.isDragging && e.pointerId === this.activeDragPointerId) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.pointerMovedDist += Math.hypot(dx, dy);

      // Only apply drag steering once gesture clearly moves beyond tap threshold
      if (this.pointerMovedDist > 6 && this.hyperspacePhase === 'idle') {
        const sensitivity = e.pointerType === 'touch' ? 0.0026 : 0.0024;
        this.dragYawInput -= dx * sensitivity;
        this.dragPitchInput -= dy * sensitivity;
      }
      this.markActive();
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    if (this.photoMode) {
      this.photoPointers.delete(e.pointerId);
      if (this.photoPointers.size < 2) {
        this.photoPinchDist = 0;
      }
      return;
    }
    if (e.pointerType === 'mouse' && e.button === 0) {
      this.mouseFireLaser = false;
    }
    if (this.activeDragPointerId === e.pointerId) {
      const elapsedTap = performance.now() - this.pointerDownTime;
      const wasTap = this.pointerMovedDist < 16 && elapsedTap < 360;
      this.isDragging = false;
      this.activeDragPointerId = null;

      if (wasTap && this.hyperspacePhase === 'idle') {
        this.pickCelestialAtScreen(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    }
  };

  public pickTargetAtClientPoint(clientX: number, clientY: number, isTouch: boolean): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.pickCelestialAtScreen(clientX, clientY, isTouch);
  }

  /**
   * Projects every planet, moon, and every single visible galactic star into screen space
   * and selects the celestial body tapped by the player.
   */
  private pickCelestialAtScreen(clientX: number, clientY: number, isTouch: boolean): void {
    if (!this.camera || !this.systemManager) return;
    this.camera.updateMatrixWorld();
    const rect = this.mount.getBoundingClientRect();
    const tapX = clientX - rect.left;
    const tapY = clientY - rect.top;
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;
    const now = performance.now();

    // 1. Check tactical ships/wrecks/asteroids FIRST so tapping an enemy never jumps to a background star
    const pickedTactical = this.combatWorld?.pickTargetAtScreen(
      this.camera,
      tapX,
      tapY,
      w,
      h,
      isTouch,
    );
    if (pickedTactical) {
      const isDoubleTapSame =
        pickedTactical.id === this.lastTapTargetId && now - this.lastTapTime < 380;
      if (pickedTactical.id !== this.selectedTargetId) {
        this.autoAlignActive = false;
      }
      this.selectedTargetId = pickedTactical.id;
      this.combatWorld?.setManualTarget(pickedTactical.id);
      this.lastTapTime = now;
      this.lastTapTargetId = pickedTactical.id;
      if (isDoubleTapSame) {
        if (pickedTactical.kind === 'enemy') {
          this.autoPursuitActive = true;
          this.combatWorld?.setAutoPursuitActive(true);
        } else {
          this.autoAlignActive = true;
        }
      }
      this.markActive();
      this.publishTelemetry(true);
      return;
    }

    // 2. Check same-system multiplayer allies
    const allyMaxPx = isTouch ? 48 : 32;
    let bestAllySlot = -1;
    let bestAllyDist = allyMaxPx;
    for (let i = 0; i < this.remotePilots.length; i++) {
      const peer = this.remotePilots[i];
      if (!peer.sameSystem) continue;
      const vis = this.allyVisuals.get(peer.slot);
      if (vis && vis.initialized) {
        this.allyTargetScratch.copy(vis.smoothPos);
      } else {
        this.getAllyRenderPos(peer, this.allyTargetScratch);
      }
      _projVec.copy(this.allyTargetScratch).project(this.camera);
      if (_projVec.z < -1 || _projVec.z > 1) continue;
      const px = (_projVec.x * 0.5 + 0.5) * w;
      const py = (-_projVec.y * 0.5 + 0.5) * h;
      const d = Math.hypot(px - tapX, py - tapY);
      if (d < bestAllyDist) {
        bestAllyDist = d;
        bestAllySlot = peer.slot;
      }
    }
    if (bestAllySlot >= 0) {
      const allyId = `ally:${bestAllySlot}`;
      const isDoubleTapSame = allyId === this.lastTapTargetId && now - this.lastTapTime < 380;
      if (allyId !== this.selectedTargetId) {
        this.autoAlignActive = false;
      }
      this.selectedTargetId = allyId;
      this.combatWorld?.setManualTarget(this.pvpEnabled ? allyId : null);
      this.lastTapTime = now;
      this.lastTapTargetId = allyId;
      if (isDoubleTapSame) {
        this.autoAlignActive = true;
      }
      this.markActive();
      this.publishTelemetry(true);
      return;
    }

    // 3. Fall back to celestial body picking (planets, moons, host star, neighbor stars)
    const bestTarget = this.systemManager.pickTargetAtScreen(
      this.camera,
      tapX,
      tapY,
      w,
      h,
      isTouch,
      this.floatingOrigin,
    );

    const pickedId = bestTarget ? bestTarget.id : null;
    const isDoubleTapSame =
      pickedId !== null &&
      pickedId === this.lastTapTargetId &&
      now - this.lastTapTime < 380;

    if (pickedId !== this.selectedTargetId) {
      this.autoAlignActive = false;
    }
    this.selectedTargetId = pickedId;
    this.combatWorld?.setManualTarget(null);
    this.lastTapTime = now;
    this.lastTapTargetId = pickedId;

    if (isDoubleTapSame && bestTarget) {
      // Double-tap aligns to target only; hyperspace is strictly triggered via explicit Saut button / Map / J key
      this.autoAlignActive = true;
    }

    this.markActive();
    this.publishTelemetry(true);
  }

  private handleDeviceOrientation = (e: DeviceOrientationEvent): void => {
    if (!this.gyroEnabled || e.beta === null || e.gamma === null) return;
    if (this.gyroBaselineBeta === null || this.gyroBaselineGamma === null) {
      this.gyroBaselineBeta = e.beta;
      this.gyroBaselineGamma = e.gamma;
      return;
    }
    const dBeta = THREE.MathUtils.clamp((e.beta - this.gyroBaselineBeta) / 26, -1, 1);
    const dGamma = THREE.MathUtils.clamp((e.gamma - this.gyroBaselineGamma) / 26, -1, 1);
    const dead = 0.08;
    const shape = (v: number) =>
      Math.abs(v) < dead ? 0 : Math.sign(v) * ((Math.abs(v) - dead) / (1 - dead));

    const isLandscape = window.innerWidth > window.innerHeight;
    if (isLandscape) {
      this.gyroYaw = -shape(dBeta);
      this.gyroPitch = -shape(dGamma);
    } else {
      this.gyroYaw = -shape(dGamma);
      this.gyroPitch = -shape(dBeta);
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.photoMode) {
      const step = e.deltaY > 0 ? -0.14 : 0.14;
      this.setPhotoZoom(this.photoZoom + step, true);
      this.markActive();
      return;
    }
    const delta = e.deltaY > 0 ? -0.15 : 0.15;
    this.throttleLimit = THREE.MathUtils.clamp(this.throttleLimit + delta, 0.25, 2.5);
    this.markActive();
  };

  private handleContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  // --- Public UI control methods ---

  public setSpeedMode(mode: SpeedMode): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.speedMode = mode;
    this.cruiseToggle = mode === 'fast';
    this.autoCruiseToTargetActive = false;
    this.approachBraking = false;
    if (mode === 'slow') {
      this.fastThrustHoldSec = 0;
      this.continuousThrustSec = 0;
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  public toggleCruise(): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.setSpeedMode(this.speedMode === 'fast' ? 'slow' : 'fast');
  }

  public toggleFlightAssist(): void {
    this.flightAssist = !this.flightAssist;
    this.markActive();
    this.publishTelemetry(true);
  }

  public toggleAudio(): boolean {
    const next = this.audio.toggle();
    this.markActive();
    this.publishTelemetry(true);
    return next;
  }

  public setMusicVolume(volume: number): void {
    this.audio.setMusicVolume(volume);
    this.markActive();
    this.publishTelemetry(true);
  }

  public setSfxVolume(volume: number): void {
    this.audio.setSfxVolume(volume);
    this.markActive();
    this.publishTelemetry(true);
  }

  public playUiClick(variant: 'tap' | 'confirm' = 'tap'): void {
    this.audio.unlockFromGesture();
    this.audio.playUiClick(variant);
  }

  public togglePointerSteer(): void {
    this.pointerSteer = !this.pointerSteer;
    this.markActive();
    this.publishTelemetry(true);
  }

  public enterDeck(onExit:()=>void):ShipInterior | null {
    if (this.interior || !this.bootComplete || this.disposed || this.graphicsLost ||
        this.xrSessionActive || this.photoMode || this.transferState.active ||
        this.hyperspacePhase!=='idle' || !this.combatWorld || this.combatWorld.isDestroyed()) return null;
    const sim = !this.capitalHull;
    if (sim && this.lastCombatTelemetry?.inCombat) return null;
    this.handleBlur();
    this.queuedMissileFire=false;
    this.dragPitchInput=this.dragYawInput=0;
    this.setChargeLaserHold(false);
    if(!sim){
      this.autoAlignActive=this.autoCruiseToTargetActive=this.autoPursuitActive=this.cruiseToggle=false;
      this.combatWorld.setAutoPursuitActive(false);
    }
    this.interiorExit=onExit;
    this.interior=new ShipInterior(sim,this.prefersReducedMotion,this.shouldEnableComposer());
    this.markActive();
    return this.interior;
  }

  public leaveDeck():void {
    if(!this.interior)return;
    const previous=this.interior;
    this.interior=null;
    this.vista=undefined;
    previous.dispose();
    this.handleBlur();
    this.queuedMissileFire=false;
    this.lastTime=performance.now();
    const exit=this.interiorExit;
    this.interiorExit=undefined;
    exit?.();
  }

  private drawDeck(dt:number){
    const deck=this.interior, renderer=this.renderer;
    if(!deck || !renderer)return;
    deck.update(dt,this.camera.aspect,this.lastCombatTelemetry??null,this.systemManager.currentSpec.name);
    const clear=renderer.autoClear, visible=this.ship.group.visible;
    const shield=this.playerShieldRig?.mesh;
    const oldShield=shield?.visible;
    try{
      // Render space through the bridge in ship coordinates. Interior depth is
      // independent of the astronomical far plane. No extra WebGL context.
      if(deck.floor>-.02){
        const view=this.vista ??= this.camera.clone(false);
        if(view.fov!==deck.camera.fov || view.aspect!==deck.camera.aspect){
          view.fov=deck.camera.fov;
          view.aspect=deck.camera.aspect;
          view.updateProjectionMatrix();
        }
        view.position.copy(deck.camera.position);
        view.position.y+=this.shipMetrics.cockpitY;
        view.position.applyQuaternion(this.shipQuat).add(this.shipLocalPos);
        view.quaternion.multiplyQuaternions(this.shipQuat,deck.camera.quaternion);
        this.ship.group.visible=false;
        if(shield) shield.visible=false;
        renderer.render(this.scene,view);
        renderer.autoClear=false;
        renderer.clearDepth();
      }
      // Only the enclosed service deck can replace the full HDR scene.
      // Keep the windows on the bridge composited over space.
      const pass=this.composer?.passes[0];
      if(deck.floor===-11 && this.useComposer && this.composer && this.bloomPass && pass instanceof RenderPass){
        const scene=pass.scene, camera=pass.camera, strength=this.bloomPass.strength;
        try {
          pass.scene=deck.scene;pass.camera=deck.camera;
          this.bloomPass.strength=.32;
          this.composer.render();
        } finally {
          pass.scene=scene;pass.camera=camera;this.bloomPass.strength=strength;
        }
      } else renderer.render(deck.scene,deck.camera);
    } finally {
      renderer.autoClear=clear;
      this.ship.group.visible=visible;
      if(shield && oldShield!==undefined)shield.visible=oldShield;
    }
  }

  public toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'chase' ? 'cockpit' : 'chase';
    this.markActive();
    this.publishTelemetry(true);
  }

  private getWorldCameraPos(out: THREE.Vector3 = _xrWorldCamPos): THREE.Vector3 {
    if (!this.xrSessionActive) {
      return out.copy(this.camera.position);
    }
    return out.copy(this.camPos);
  }

  private async probeWebXrSupport(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.xr || typeof navigator.xr.isSessionSupported !== 'function') {
      this.xrSupported = false;
      this.xrStatusLabel = 'WebXR indisponible sur ce navigateur';
      this.publishTelemetry(true);
      return;
    }
    try {
      const ok = await navigator.xr.isSessionSupported('immersive-vr');
      if (this.disposed) return;
      this.xrSupported = ok;
      this.xrStatusLabel = ok ? 'Casque VR prêt' : 'Aucun casque VR détecté';
      this.publishTelemetry(true);
    } catch {
      if (this.disposed) return;
      this.xrSupported = false;
      this.xrStatusLabel = 'WebXR bloqué ou indisponible';
      this.publishTelemetry(true);
    }
  }

  public isWebXrSupported(): boolean {
    return this.xrSupported;
  }

  public isWebXrActive(): boolean {
    return this.xrSessionActive;
  }

  public getVrComfortSettings(): VrComfortSettings {
    return { ...this.vrComfortSettings };
  }

  public updateVrComfortSettings(patch: Partial<VrComfortSettings>): void {
    this.vrComfortSettings = sanitizeVrComfortSettings({
      ...this.vrComfortSettings,
      ...patch,
    });
    saveVrComfortSettings(this.vrComfortSettings);
    if (!this.vrComfortSettings.cockpitFrame) this.flightDeck?.reset();
    if (this.vrCockpitFrame) {
      this.vrCockpitFrame.group.visible = this.xrSessionActive && this.vrComfortSettings.cockpitFrame;
    }
    if (this.vrVignette && !this.xrSessionActive) {
      this.vrVignette.update(0);
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  public recenterWebXrSeat(): void {
    if (!this.xrSessionActive) return;
    // The local XR camera is rewritten during rendering. Sample the centre
    // of the eyes on the next tracked frame instead of reading a stale eye.
    this.xrInitialFramesPending=1;
    this.xrInputsArmed=false;
    this.flightDeck?.reset();
    this.angVel.set(0,0,0);
    this.queuedMissileFire=false;
    this.markActive();
  }

  public async toggleWebXrSession(): Promise<boolean> {
    if (this.xrSessionActive) {
      await this.exitWebXrSession();
      return false;
    }
    return this.enterWebXrSession();
  }

  public async enterWebXrSession(): Promise<boolean> {
    if (this.interior) return false;
    if (this.disposed || this.xrSessionActive) return this.xrSessionActive;
    if (!this.renderer?.xr || !this.renderer.setAnimationLoop || !navigator.xr || !this.xrSupported) {
      this.xrStatusLabel = 'Casque VR non détecté';
      this.publishTelemetry(true);
      return false;
    }
    if (this.photoMode) {
      this.setPhotoMode(false);
    }
    if (this.mapOpen) {
      this.setMapOpen(false);
    }
    try {
      const session = await navigator.xr.requestSession('immersive-vr', {
        optionalFeatures: ['local-floor', 'hand-tracking'],
      });
      if (this.disposed) {
        await session.end().catch(() => {});
        return false;
      }

      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);

      this.xrSession = session;
      this.handleBlur();
      this.dragYawInput=this.dragPitchInput=0;
      this.angVel.set(0,0,0);
      this.queuedMissileFire=false;
      this.autoAlignActive=this.autoCruiseToTargetActive=this.autoPursuitActive=false;
      this.combatWorld?.setAutoPursuitActive(false);
      this.xrSessionActive = true;
      this.xrStatusLabel = 'Session VR active (cockpit assis)';
      this.xrInitialFramesPending = 1;
      this.xrInputsArmed=false;
      this.xrSeatHeadOffset.set(0, 0, 0);
      this.xrYawRecenterRad = 0;
      this.xrStabilizedRigQuat.copy(this.shipQuat);
      this.xrControllerPrevState = createXrControllerPrevState();
      this.xrFlightInput = createEmptyXrFlightInput();
      this.xrVignetteSmoothed = 0;
      this.xrPrevFrameMs = performance.now();
      this.lastTime = this.xrPrevFrameMs;

      this.xrPrevShipVisible = this.ship?.group.visible ?? true;
      if (this.ship) this.ship.group.visible = false;
      if (this.xrRig) {
        this.xrRig.add(this.camera);
        this.camera.position.set(0, 0, 0);
        this.camera.quaternion.identity();
        this.xrRig.position.copy(this.shipLocalPos);
        this.xrRig.quaternion.copy(this.shipQuat);
      }
      if (this.vrCockpitFrame) {
        this.vrCockpitFrame.group.position.set(0, 0, 0);
        this.vrCockpitFrame.group.visible = this.vrComfortSettings.cockpitFrame;
      }
      if (this.vrVignette) {
        this.vrVignette.update(0);
      }

      session.addEventListener('end', this.handleXrSessionEnd);
      if (!this.flightDeck && this.vrCockpitFrame) {
        this.flightDeck = new FlightDeck();
        this.flightDeck.onPursuit = () => this.toggleAutoPursuit();
      this.flightDeck.onCruiser=()=>{
        if(this.transferState.active||this.hyperspacePhase!=='idle')return 'TRANSFERT INDISPONIBLE';
        return this.requestVrCruiser?.()??'FLOTTE INDISPONIBLE';
      };
      this.flightDeck.onWalk=()=>{
        if(!this.xrBridge)return 'PONTS · VAISSEAU CAPITAL REQUIS';
        if(this.transferState.active||this.hyperspacePhase!=='idle'||this.combatWorld?.isDestroyed())return 'ACCÈS BLOQUÉ';
        this.xrWalkRequest=true;
        return '';
      };
        this.vrCockpitFrame.group.add(this.flightDeck.group);
      }
      this.camera.near = 0.045;
      this.camera.updateProjectionMatrix();
      this.renderer.xr.enabled = true;
      this.renderer.xr.setReferenceSpaceType('local');
      await this.renderer.xr.setSession(session);
      this.xrReference=this.renderer.xr.getReferenceSpace();
      this.xrReference?.addEventListener('reset',this.xrResetSeat);
      this.renderer.setAnimationLoop((time, xrFrame) => this.tickXr(time, xrFrame));
      this.markActive();
      this.publishTelemetry(true);
      return true;
    } catch {
      this.handleXrSessionEnd();
      this.xrStatusLabel = 'Impossible de démarrer la session VR';
      this.publishTelemetry(true);
      return false;
    }
  }

  public async exitWebXrSession(): Promise<void> {
    if (!this.xrSession) {
      this.handleXrSessionEnd();
      return;
    }
    try {
      await this.xrSession.end();
    } catch {
      this.handleXrSessionEnd();
    }
  }

  private handleXrSessionEnd = (): void => {
    if (this.xrSession) {
      this.xrSession.removeEventListener('end', this.handleXrSessionEnd);
      this.xrSession = null;
    }
    this.xrReference?.removeEventListener('reset',this.xrResetSeat);
    this.xrReference=null;
    this.clearXrBridge();
    const wasActive = this.xrSessionActive;
    this.xrSessionActive = false;
    this.xrFlightInput = createEmptyXrFlightInput();
    this.xrInitialFramesPending = 0;
    this.xrVignetteSmoothed = 0;

    if (this.vrCockpitFrame) {
      this.vrCockpitFrame.group.visible = false;
    }
    if (this.vrVignette) {
      this.vrVignette.update(0);
    }
    if (this.scene && this.camera && this.camera.parent !== this.scene) {
      this.scene.add(this.camera);
    }
    if (this.ship) {
      this.ship.group.visible = this.xrPrevShipVisible;
    }
    if (this.renderer) {
      this.renderer.setAnimationLoop?.(null);
      if (this.renderer.xr) {
        this.renderer.xr.enabled = false;
      }
    }
    this.xrStatusLabel = this.xrSupported ? 'Casque VR prêt' : 'WebXR indisponible sur ce navigateur';

    this.flightDeck?.reset();
    if (wasActive && !this.disposed) {
      this.camera.near = CAMERA_NEAR;
      this.handleResize();
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
      this.lastTime = performance.now();
      this.lastRenderTime = 0;
      this.publishTelemetry(true);
      this.scheduleNextFrame();
    }
  };

  public setPhotoZoomHandler(cb: ((zoom: number) => void) | null): void {
    this.photoZoomHandler = cb;
  }

  public setPhotoMode(active: boolean): void {
    if (this.photoMode === active) return;
    this.photoMode = active;
    this.photoPointers.clear();
    this.photoPinchDist = 0;
    this.keys.clear();
    this.resetTouchInput();
    this.mouseFireLaser = false;
    this.isDragging = false;
    this.activeDragPointerId = null;

    if (active) {
      this.photoPrevShipVisible = this.ship?.group.visible ?? true;
      if (this.ship) this.ship.group.visible = true;
      this.photoBaseFov = 50;
      this.photoZoom = 1.0;
      // Seed orbit right from the current camera angle behind/above the ship
      const invShip = _tmpTargetQuat.copy(this.shipQuat).invert();
      _camOffset.copy(this.camera.position).sub(this.shipLocalPos);
      const curDist = _camOffset.length();
      const baseDist = Math.max(10, this.shipMetrics.camBack * 0.92);
      this.photoDist = THREE.MathUtils.clamp(curDist > 6 ? curDist : baseDist, 7 * this.shipMetrics.scale, Math.max(140 * this.shipMetrics.scale,baseDist));
      _camOffset.applyQuaternion(invShip);
      const len = Math.max(0.001, _camOffset.length());
      this.photoYaw = Math.atan2(_camOffset.x, _camOffset.z) + 0.42;
      this.photoPitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(_camOffset.y / len, -0.95, 0.95)) + 0.1, -1.25, 1.25);
      this.photoZoomHandler?.(this.photoZoom);
    } else {
      if (this.ship) this.ship.group.visible = this.photoPrevShipVisible;
      this.lastTime = performance.now();
      this.lastRenderTime = 0;
      this.camera.fov = this.camFov;
      this.camera.updateProjectionMatrix();
    }
    this.markActive();
  }

  public setPhotoZoom(zoom: number, notify = false): number {
    const clamped = THREE.MathUtils.clamp(zoom, 0.45, 2.8);
    this.photoZoom = clamped;
    if (notify) this.photoZoomHandler?.(clamped);
    this.markActive();
    return clamped;
  }

  public resetPhotoCamera(): void {
    this.photoYaw = 0.52;
    this.photoPitch = 0.22;
    this.photoDist = Math.max(10, this.shipMetrics.camBack * 0.92);
    this.setPhotoZoom(1.0, true);
  }

  public capturePhoto(): boolean {
    if (!this.renderer || !this.camera) return false;
    try {
      this.updatePhotoCamera();
      this.camera.updateMatrixWorld();
      if (this.composer && this.useComposer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      const dataUrl = this.renderer.domElement.toDataURL('image/png');
      const link = document.createElement('a');
      link.download = `AiSpaceSlop-${Date.now()}.png`;
      link.href = dataUrl;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    } catch {
      return false;
    }
  }

  private updatePhotoCamera(): void {
    const m = this.shipMetrics;
    const dist = THREE.MathUtils.clamp(
      this.photoDist / Math.max(0.45, Math.min(1.65, this.photoZoom)),
      6.5 * m.scale,
      160 * m.scale,
    );
    const cosP = Math.cos(this.photoPitch);
    _camOffset
      .set(
        Math.sin(this.photoYaw) * cosP * dist,
        Math.sin(this.photoPitch) * dist,
        Math.cos(this.photoYaw) * cosP * dist,
      )
      .applyQuaternion(this.shipQuat);
    this.camera.position.copy(this.shipLocalPos).add(_camOffset);

    if (this.closestBody && this.closestBody.params.biome !== 'gas-giant' && this.closestSurfaceDist < 2200) {
      const camAlt = this.closestBody.getAltitudeInfo(this.floatingOrigin, this.camera.position);
      if (camAlt.altitudeAboveSurface < 6) {
        this.camera.position.addScaledVector(camAlt.surfaceNormal, 6 - camAlt.altitudeAboveSurface);
      }
    }

    _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);
    this.camera.up.copy(_vecUp);
    this.camera.lookAt(this.shipLocalPos);

    const zoomFovScale = this.photoZoom > 1.2 ? 1 / Math.pow(this.photoZoom / 1.2, 0.72) : 1.0;
    const targetFov = THREE.MathUtils.clamp(this.photoBaseFov * zoomFovScale, 18, 72);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private getDefaultAutoTier(): 0 | 1 | 2 | 3 {
    if (this.isSoftwareGl || this.qualityMode === 'eco') return 0;
    if (this.qualityMode === 'high') return 3;
    // Start without post-processing and let sustained headroom unlock it.
    return this.isMobile ? 1 : 2;
  }

  private tierToQualityLevel(tier: 0 | 1 | 2 | 3): number {
    if (tier === 0) return 0.18;
    if (tier === 1) return 0.40;
    if (tier === 2) return 0.68;
    return 1.0;
  }

  private tierToTargetFps(tier: 0 | 1 | 2 | 3): number {
    if (this.qualityMode === 'eco') return 30;
    if (this.qualityMode === 'high') return 60;
    if (this.isMobile) {
      return tier <= 1 ? 30 : 60;
    }
    return tier === 0 ? 30 : 60;
  }

  private computeBasePixelRatio(dpr: number): number {
    const width = Math.max(1, this.mount.clientWidth || window.innerWidth);
    const height = Math.max(1, this.mount.clientHeight || window.innerHeight);
    const eco = this.isSoftwareGl || this.qualityMode === 'eco';
    const high = !eco && this.qualityMode === 'high';
    const budget = this.isMobile
      ? (eco ? 480000 : high ? 1450000 : 850000)
      : (eco ? 1152000 : high ? 4147200 : 2304000);
    const cap = eco ? 1 : high ? 2 : 1.5;
    return Math.min(dpr, cap, Math.sqrt(budget / (width * height)));
  }

  private sunDistance=180;
  private fitSunShadow(){
    if(!this.keyLight)return;
    const shadow=this.keyLight.shadow;
    const radius=Math.max(9,this.shipMetrics.boundingRadius*1.12);
    this.sunDistance=Math.max(180,radius*1.5);
    const cam=shadow.camera;
    cam.left=cam.bottom=-radius;
    cam.right=cam.top=radius;
    cam.near=this.sunDistance-radius*1.22;
    cam.far=this.sunDistance+radius*1.22;
    cam.updateProjectionMatrix();
    shadow.bias=-.00022;
    shadow.normalBias=1.36*radius/shadow.mapSize.x;
    shadow.radius=this.isMobile ? 1.65 : 2.85;
  }

  private shouldEnableShadows(): boolean {
    if (this.isSoftwareGl || this.qualityMode === 'eco') return false;
    if (this.qualityMode === 'high') return true;
    return !this.isMobile && this.autoTier >= 2;
  }

  private shouldEnableComposer(): boolean {
    if (this.isSoftwareGl || !(this.renderer instanceof THREE.WebGLRenderer)) return false;
    if (this.qualityMode === 'eco') return false;
    if (this.qualityMode === 'high') return true;
    // In 'auto' mode: keep mobile direct-rendered (zero 5-pass bloom heat), allow bloom on desktop Tier 3 only
    return !this.isMobile && this.autoTier >= 3;
  }

  private shouldEnableHighQualityAo(): boolean {
    return !this.isSoftwareGl && !this.isMobile && this.qualityMode === 'high';
  }

  private applyAutoTier(force = false): void {
    const nextLevel =
      this.qualityMode === 'eco'
        ? 0.18
        : this.qualityMode === 'high'
          ? 1.0
          : this.tierToQualityLevel(this.autoTier);
    const nextFps = this.tierToTargetFps(this.autoTier);
    const changed = force || Math.abs(nextLevel - this.autoQualityLevel) > 0.01 || nextFps !== this.autoTargetFps;
    this.autoQualityLevel = nextLevel;
    this.autoTargetFps = nextFps;

    if (this.renderer && changed) {
      const shadows = this.shouldEnableShadows();
      this.renderer.shadowMap.enabled = shadows;
      if (this.keyLight) this.keyLight.castShadow = shadows;

      const wantComposer = this.shouldEnableComposer();
      if (!wantComposer) this.releaseComposer();
      this.useComposer = wantComposer;
      if (wantComposer) {
        const w = Math.max(1, Math.round(this.mount.clientWidth || window.innerWidth));
        const h = Math.max(1, Math.round(this.mount.clientHeight || window.innerHeight));
        const applied = this.renderer.getPixelRatio?.() ?? 1;
        this.ensureComposer(w, h, applied);
        if (this.composer) {
          this.composer.setPixelRatio(applied);
          this.composer.setSize(w, h);
        }
        if (this.aoPass) {
          this.aoPass.enabled = this.shouldEnableHighQualityAo();
          updateLightweightAoResolution(this.aoPass, w, h, applied);
        }
      }
    }

    if (this.gasDiveMat?.uniforms.uQuality) {
      this.gasDiveMat.uniforms.uQuality.value = nextLevel;
    }
    this.systemManager?.setDynamicQuality(nextLevel);
    this.combatWorld?.setDynamicQuality(nextLevel);
  }

  private releaseComposer(): void {
    // Each pass owns resources in addition to the two composer targets.
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      this.composer.dispose();
    }
    this.composer = null;
    this.bloomPass = null;
    this.aoPass = null;
    this.useComposer = false;
  }

  private ensureComposer(width: number, height: number, pixelRatio: number): void {
    if (this.composer || !(this.renderer instanceof THREE.WebGLRenderer)) return;
    const rtW = Math.max(1, Math.floor(width * pixelRatio));
    const rtH = Math.max(1, Math.floor(height * pixelRatio));
    const bloomShift = this.isMobile ? 2 : 1;
    const makeComposer = (samples: number) => {
      const rt = new THREE.WebGLRenderTarget(rtW, rtH, {
        type: THREE.HalfFloatType,
        samples,
      });
      const composer = new EffectComposer(this.renderer as THREE.WebGLRenderer, rt);
      composer.setPixelRatio(pixelRatio);
      composer.setSize(width, height);
      composer.addPass(new RenderPass(this.scene, this.camera));

      // Prompt 22: lightweight single-pass AO strictly in high quality on desktop GPUs
      const ao = createLightweightAoPass(rtW, rtH);
      ao.enabled = this.shouldEnableHighQualityAo();
      composer.addPass(ao);

      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, width >> bloomShift), Math.max(1, height >> bloomShift)),
        .15,
        .18,
        1.35,
      );
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      return { rt, ao, bloom, composer };
    };
    const preferredSamples = this.qualityMode === 'high' && !this.isMobile ? 2 : 0;
    try {
      const built = makeComposer(preferredSamples);
      this.aoPass = built.ao;
      this.bloomPass = built.bloom;
      this.composer = built.composer;
    } catch {
      try {
        const built = makeComposer(0);
        this.aoPass = built.ao;
        this.bloomPass = built.bloom;
        this.composer = built.composer;
      } catch {
        this.composer = null;
        this.aoPass = null;
        this.useComposer = false;
      }
    }
  }

  public getQualityMode(): QualityMode {
    return this.qualityMode;
  }

  public setQualityMode(mode: QualityMode): void {
    if (this.qualityMode === mode) return;
    this.releaseComposer();
    this.qualityMode = mode;
    try {
      window.localStorage.setItem('astraea_quality_mode_v1', mode);
    } catch {
      // Ignore storage failures
    }
    this.drsScale = 1.0;
    this.emaFrameMs = 16.6;
    this.thermalPressure = 0;
    this.autoLowStreakMs = 0;
    this.autoCoolStreakMs = 0;
    this.autoTier = this.getDefaultAutoTier();
    if (this.renderer) {
      const width = Math.max(1, Math.round(this.mount.clientWidth || window.innerWidth));
      const height = Math.max(1, Math.round(this.mount.clientHeight || window.innerHeight));
      const dpr = window.devicePixelRatio || 1;
      const pixelRatio = this.computeBasePixelRatio(dpr);
      this.basePixelRatio = pixelRatio;
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(width, height);
      this.syncParticlePixelRatio(pixelRatio);

      const shadows = this.shouldEnableShadows();
      this.renderer.shadowMap.enabled = shadows;
      if (this.keyLight) this.keyLight.castShadow = shadows;

      this.useComposer = this.shouldEnableComposer();
      if (this.useComposer) {
        this.ensureComposer(width, height, pixelRatio);
        if (this.composer) {
          this.composer.setPixelRatio(pixelRatio);
          this.composer.setSize(width, height);
        }
        if (this.bloomPass) {
          const bloomShift = this.isMobile ? 2 : 1;
          this.bloomPass.resolution.set(Math.max(1, width >> bloomShift), Math.max(1, height >> bloomShift));
        }
        if (this.aoPass) {
          this.aoPass.enabled = this.shouldEnableHighQualityAo();
          updateLightweightAoResolution(this.aoPass, width, height, pixelRatio);
        }
      }
    }
    const highSky = !this.isSoftwareGl && mode === 'high';
    const lowSky = this.isSoftwareGl || mode === 'eco' || (mode === 'auto' && this.isMobile);
    this.env?.setHighQuality(highSky, this.maxTextureSize, lowSky);
    this.env?.setLowQuality(lowSky);
    this.systemManager?.setQualityMode(mode, this.isMobile);
    this.combatWorld?.setQualityMode(mode);
    this.applyAutoTier(true);
    this.lastRenderTime = 0;
    this.markActive();
    this.publishTelemetry(true);
  }

  public setTouchInput(partial: Partial<TouchFlightInput>): void {
    if (this.interior) return;
    Object.assign(this.touchInput, partial);
    if (
      Math.abs(this.touchInput.moveX) > 0.02 ||
      Math.abs(this.touchInput.moveY) > 0.02 ||
      Math.abs(this.touchInput.steerYaw) > 0.02 ||
      Math.abs(this.touchInput.steerPitch) > 0.02 ||
      Math.abs(this.touchInput.vertical) > 0.02 ||
      Math.abs(this.touchInput.roll) > 0.02 ||
      this.touchInput.brake ||
      this.touchInput.boost ||
      this.touchInput.fireLaser ||
      this.touchInput.fireMissile
    ) {
      this.markActive();
    }
  }

  public setCombatCallbacks(cb: CombatCallbacks): void {
    this.combatCallbacks = cb;
  }

  public setCargoSnapshot(cargo: ResourceCargo): void {
    this.latestCargoSnapshot = { ...cargo };
    this.combatWorld?.setPlayerCargo(cargo);
  }

  public requestCombatFlee(): void {
    if (this.hyperspacePhase !== 'idle' || !this.combatWorld?.isInCombat()) return;
    this.combatWorld.openFleeConfirm();
    this.markActive();
    this.publishTelemetry(true);
  }

  public confirmCombatFlee(): void {
    if (this.hyperspacePhase !== 'idle' || !this.combatWorld?.isInCombat()) return;
    this.autoPursuitActive = false;
    this.combatWorld.setAutoPursuitActive(false);
    this.combatWorld.confirmFlee();
    this.markActive();
    this.publishTelemetry(true);
  }

  public cancelCombatFlee(): void {
    if (!this.combatWorld) return;
    this.combatWorld.cancelFlee();
    this.markActive();
    this.publishTelemetry(true);
  }

  public setShipUpgrades(upgrades: ShipUpgrades): void {
    this.shipUpgrades = { ...upgrades };
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
    this.combatWorld?.setStats(this.shipStats);
    this.publishTelemetry(true);
  }

  public setPvpEnabled(enabled: boolean): void {
    this.pvpEnabled = enabled;
    this.combatWorld?.setPvpEnabled(enabled);
    this.publishTelemetry(true);
  }

  public setMyMultiplayerSlot(slot: number): void {
    this.myMultiplayerSlot = slot;
  }

  public repairPlayerHull(): void {
    this.combatWorld?.repairFullHull();
    this.publishTelemetry(true);
  }

  public clearSignal() {
    this.signalAction = null;
    if (this.signal) this.signal.visible = false;
  }

  public beginOrder(order:Order, index:number, phase:number, count:number, complete:()=>void):boolean {
    if (!this.bootComplete || !this.combatWorld || this.hyperspacePhase!=='idle' || this.combatWorld.isDestroyed()) return false;
    const beat = index*7+phase*3+count;
    this.clearSignal();
    if (order==='scan' || order==='rescue') {
      if (!this.signal) {
        const pod = new THREE.Group();
        const casing = new THREE.Mesh(new THREE.CylinderGeometry(3,3.8,11,8),
          new THREE.MeshStandardMaterial({color:0xc2c9ca,metalness:.48,roughness:.43}));
        casing.rotation.z=.62;
        pod.add(casing);
        for (const sign of [-1,1]) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(4,.28,5,20),
            new THREE.MeshBasicMaterial({color:0xffbf55,toneMapped:false}));
          ring.rotation.set(Math.PI/2,.62,0);
          ring.position.set(-sign*2.35,sign*3.3,0);
          pod.add(ring);
        }
        const beacon = new THREE.Sprite(new THREE.SpriteMaterial({map:this.textures.nozzleGlow,
          color:0xffaa44,blending:THREE.AdditiveBlending,transparent:true,opacity:.76,depthWrite:false}));
        beacon.scale.setScalar(34);
        pod.add(beacon);
        this.scene.add(pod);
        this.signal=pod;
      }
      const pos=this.signal.position;
      const travel = 740 + (beat%5)*170 + this.shipMetrics.boundingRadius*2;
      pos.set((beat%2 ? -1 : 1)*travel*(beat === 0 ? .025 : .18+.05*(beat%4)),
        travel*((beat%3)-1)*.095,-travel).applyQuaternion(this.shipQuat).add(this.shipLocalPos);
      const planet=this.buildPlanetAtmoCtx();
      if (planet.center && pos.distanceTo(planet.center)<planet.radiusMeters+260) {
        pos.sub(planet.center).normalize().multiplyScalar(planet.radiusMeters+260).add(planet.center);
      }
      this.signal.visible=true;
      this.signalPrev.copy(this.shipLocalPos);
      this.signalAction=complete;
      this.signalRescue=order==='rescue';
    } else {
      const ships=encounter(order,index);
      if (!ships.length || !this.combatWorld.deploySortie(ships,beat,this.shipLocalPos,this.shipQuat,
        this.buildPlanetAtmoCtx(),this.shipMetrics.boundingRadius)) return false;
    }
    this.sortieUntil=this.elapsed+2.6;
    this.markActive();
    return true;
  }

  private advanceSignal(dt:number) {
    if (!this.signalAction || !this.signal) return;
    if (this.hyperspacePhase!=='idle' || this.combatWorld?.isDestroyed()) { this.clearSignal(); return; }
    this.signal.rotation.y+=.36*dt;
    this.segment.set(this.signalPrev,this.shipLocalPos);
    this.signalPrev.copy(this.shipLocalPos);
    const p=this.signal.position;
    const reached=this.signalRescue ? p.distanceToSquared(this.shipLocalPos)<=115**2 && this.shipVel.lengthSq()<85**2 :
      this.segment.closestPointToPoint(p,true,_camOffset).distanceToSquared(p)<=160**2;
    if (reached) {
      const done=this.signalAction;
      this.clearSignal();
      done();
    }
  }

  private signalMarker() {
    if (!this.signal?.visible) return undefined;
    const pos=this.signal.position;
    const p=this.projectTargetWithEdge(pos);
    return { x:p.edgeX, y:p.edgeY, angle:p.angleDeg, onScreen:p.onScreen,
      range:Math.round(pos.distanceTo(this.shipLocalPos)), speed:Math.ceil(this.shipVel.length()) };
  }

  public spawnCombatWave(): void {
    if (!this.combatWorld) return;
    // Stage battles cinematically in low orbit above the nearest sunlit planet limb when far out in deep space
    const anchorPlanet = this.closestBody ?? this.systemManager.planets[0] ?? null;
    if (
      anchorPlanet &&
      anchorPlanet.params.biome !== 'gas-giant' &&
      this.hyperspacePhase === 'idle' &&
      this.closestSurfaceDist > anchorPlanet.params.radius * 0.55
    ) {
      this.placeShipAtPlanet(anchorPlanet, 'low-orbit', 14);
      this.updateSystemState();
    }
    _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
    this.combatWorld.spawnCombatWave(this.shipLocalPos, this.buildPlanetAtmoCtx(), _vecForward);
    this.markActive();
    this.publishTelemetry(true);
  }

  public toggleAutoPursuit(): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.autoPursuitActive = !this.autoPursuitActive;
    if (this.autoPursuitActive) {
      this.autoAlignActive = false;
      this.autoCruiseToTargetActive = false;
      this.cruiseToggle = false;
    }
    this.combatWorld?.setAutoPursuitActive(this.autoPursuitActive);
    this.markActive();
    this.publishTelemetry(true);
  }

  public fireMissileOnce(): void {
    this.queuedMissileFire = true;
    this.markActive();
  }

  public setWeapon(id: PlayerWeaponId): void {
    this.combatWorld?.setWeapon(id);
    this.markActive();
    this.publishTelemetry(true);
  }

  public cycleWeapon(): void {
    this.combatWorld?.cycleWeapon();
    this.markActive();
    this.publishTelemetry(true);
  }

  /** War Robots-style enemy targeting cycle: first press locks nearest hostile, next presses cycle through hostiles. */
  public cycleEnemyTarget(): void {
    if (this.hyperspacePhase !== 'idle' || !this.combatWorld) return;
    const res = this.combatWorld.cycleEnemyTarget(this.shipLocalPos, this.pvpTargetsScratch);
    if (!res) {
      this.publishTelemetry(true);
      return;
    }
    this.selectedTargetId = res.id;
    this.autoAlignActive = false;
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Launch or recall embarked escort fighters when piloting a carrier-class spacecraft. */
  public toggleCarrierFighters(): void {
    if (this.hyperspacePhase !== 'idle' || !this.combatWorld || !this.ship) return;
    if (this.shipMetrics.fighterBayCapacity <= 0) return;
    const fx = this.combatWorld.getSubsystemEffects();
    if (fx.hangarLaunchBlocked || this.combatWorld.isDisabledCruiser()) return;
    this.combatWorld.toggleCarrierFighters(
      this.shipMetrics.fighterBayCapacity,
      this.shipLocalPos,
      this.shipQuat,
      this.shipVel,
      this.ship.hangarBayPoints,
    );
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Launch escort corvettes from the cruiser hangar (when hangar integrity > 50%). */
  public launchHangarCorvettes(): void {
    if (this.hyperspacePhase !== 'idle' || !this.combatWorld || !this.ship) return;
    if (this.shipMetrics.fighterBayCapacity <= 0) return;
    this.combatWorld.launchHangarCorvettes(
      this.shipMetrics.fighterBayCapacity,
      this.shipLocalPos,
      this.shipQuat,
      this.shipVel,
      this.ship.hangarBayPoints,
    );
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Set tactical order for cruiser hangar fighters & corvettes (attack_target / protect_me / return_to_hangar). */
  public setHangarOrder(order: import('./capitalCombat').HangarOrder): void {
    if (!this.combatWorld) return;
    this.combatWorld.setHangarOrder(order);
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Set 3-way capital ship power allocation (weapons / shields / engines = 100%). */
  public setPowerAllocation(alloc: import('./capitalCombat').PowerAllocation): void {
    if (!this.combatWorld) return;
    this.combatWorld.setPowerAllocation(alloc);
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Hold or release the chargeable capital laser (triggers overheat on high heat). */
  public setChargeLaserHold(holding: boolean): void {
    if (!this.combatWorld) return;
    this.combatWorld.setChargeLaserHold(holding);
    this.markActive();
  }

  /** Syncs saved per-subsystem integrity into live combat world (on boot or flagship switch). */
  public setActiveSubsystems(
    subsystems: import('./shipSubsystems').ShipSubsystems,
    isCruiser?: boolean,
  ): void {
    this.combatWorld?.setSubsystems(
      subsystems,
      isCruiser ?? this.shipMetrics.fighterBayCapacity > 0,
    );
  }

  /** Syncs the active piloted ship class into CombatWorld for rock-paper-scissors counter bonuses. */
  public setActiveShipClass(shipClass: import('./enemyShipGenerator').ShipClassId): void {
    this.capitalHull = ['cruiser','carrier','destroyer','dreadnought'].includes(shipClass);
    this.combatWorld?.setActiveShipClass(shipClass);
  }

  /** Dismisses the post-hyperspace-flee summary report overlay. */
  public dismissFleeReport(): void {
    this.combatWorld?.dismissFleeReport();
    this.publishTelemetry(true);
  }

  /** Updates the current sector name shown inside flee reports. */
  public setSectorName(name: string): void {
    this.combatWorld?.setSectorName(name);
  }

  /** Toggles slow, free emergency repair for a disabled cruiser (restores propulsion & reactor to 20%). */
  public toggleEmergencyRepair(): boolean {
    const active = this.combatWorld?.toggleEmergencyRepair() ?? false;
    this.markActive();
    this.publishTelemetry(true);
    return active;
  }

  public getOutboxPvpState(): { pvpEnabled: boolean; fireSeq: number; hitSlot: number; hitDmg: number } {
    if (this.outboxHitDmg > 0 && performance.now() > this.outboxHitClearAt) {
      this.outboxHitDmg = 0;
    }
    return {
      pvpEnabled: this.pvpEnabled,
      fireSeq: this.outboxFireSeq,
      hitSlot: this.outboxHitSlot,
      hitDmg: this.outboxHitDmg,
    };
  }

  private buildPlanetAtmoCtx(): PlanetAtmosphereContext {
    if (this.closestBody) {
      diffMeters(this.closestBody.coords, this.floatingOrigin, _tmpDiff);
      this.planetCenterScratch.set(_tmpDiff.x, _tmpDiff.y, _tmpDiff.z);
      const radius = this.closestBody.params.radius;
      const rx = this.shipLocalPos.x - _tmpDiff.x;
      const ry = this.shipLocalPos.y - _tmpDiff.y;
      const rz = this.shipLocalPos.z - _tmpDiff.z;
      const distSq = rx * rx + ry * ry + rz * rz;
      const distToCenter = Math.sqrt(distSq);
      const hasRings = this.closestBody.params.hasRings;
      let inRingZone = false;
      if (hasRings && distToCenter > radius * 1.05) {
        // Exact tilted ring plane normal matching ProceduralPlanet (rotation.z = ringTiltRad, rotation.x = 0.14)
        const tilt = this.closestBody.params.ringTiltRad;
        const ct = Math.cos(tilt);
        const st = Math.sin(tilt);
        const nx = -st;
        const ny = ct * Math.cos(0.14);
        const nz = ct * Math.sin(0.14);
        const planeDist = Math.abs(rx * nx + ry * ny + rz * nz);
        const radialInPlane = Math.sqrt(Math.max(0, distSq - planeDist * planeDist));
        const innerR = radius * this.closestBody.params.ringInnerRatio * 0.9;
        const outerR = radius * this.closestBody.params.ringOuterRatio * 1.12;
        const ringHalfThick = Math.max(40_000, radius * 0.055);
        inRingZone = radialInPlane >= innerR && radialInPlane <= outerR && planeDist <= ringHalfThick;
      }
      const inLowOrbit = distToCenter < radius * 2.15;
      return {
        inAtmosphere: this.lastAltInfo.inAtmosphere,
        center: this.planetCenterScratch,
        radiusMeters: radius,
        inGasGiant: this.inGasGiant,
        planetKey: this.closestBody.params.name,
        altitudeMeters: this.lastAltInfo.altitude,
        hasRings,
        inRingZone,
        inLowOrbit,
      };
    }
    return {
      inAtmosphere: false,
      center: null,
      radiusMeters: 0,
      inGasGiant: false,
      altitudeMeters: 1e8,
      hasRings: false,
      inRingZone: false,
      inLowOrbit: false,
    };
  }

  private repopulateCombatAroundShip(): void {
    if (!this.combatWorld || !this.systemManager) return;
    const sysSeed = hashString(
      `${this.seedString}:${this.systemManager.currentSpec.key}:${this.sectorJumpCount}`,
    );
    _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
    this.combatWorld.populateAroundShip(sysSeed, this.shipLocalPos, this.buildPlanetAtmoCtx(), _vecForward);
  }

  public async toggleGyro(): Promise<boolean> {
    if (this.gyroEnabled) {
      this.gyroEnabled = false;
      this.gyroYaw = 0;
      this.gyroPitch = 0;
      this.gyroBaselineBeta = null;
      this.gyroBaselineGamma = null;
      window.removeEventListener('deviceorientation', this.handleDeviceOrientation);
      this.publishTelemetry(true);
      return false;
    }

    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return false;
    }

    const DOE = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof DOE.requestPermission === 'function') {
      try {
        const res = await DOE.requestPermission();
        if (res !== 'granted') return false;
      } catch {
        return false;
      }
    }

    this.gyroBaselineBeta = null;
    this.gyroBaselineGamma = null;
    this.gyroEnabled = true;
    window.addEventListener('deviceorientation', this.handleDeviceOrientation);
    this.markActive();
    this.publishTelemetry(true);
    return true;
  }

  /** Cycles through planets, moons, and reachable neighboring stars. */
  public cycleTarget(): void {
    if (this.hyperspacePhase !== 'idle' || !this.systemManager) return;
    const targets = this.systemManager.getSelectableTargets(
      this.floatingOrigin,
      this.getWorldCameraPos(),
      this.selectedTargetId,
    );
    if (targets.length === 0) return;

    const curIdx = targets.findIndex((t) => t.id === this.selectedTargetId);
    const nextIdx = (curIdx + 1) % targets.length;
    this.selectedTargetId = targets[nextIdx].id;
    this.autoAlignActive = false;
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Directly selects any planet, moon, neighboring star, galaxy, ally, or tactical target. */
  public selectTargetById(id: string | null): void {
    if (this.hyperspacePhase !== 'idle') return;
    if (id !== this.selectedTargetId) {
      this.autoAlignActive = false;
      this.autoCruiseToTargetActive = false;
    }
    this.selectedTargetId = id;
    if (id && (id.startsWith('enemy-') || id.startsWith('wreck-') || id.startsWith('ast-') || id.startsWith('ally:'))) {
      this.combatWorld?.setManualTarget(id);
    } else {
      this.combatWorld?.setManualTarget(null);
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Selects a connected multiplayer ally as an active navigation target. */
  public selectAllyTarget(slot: number): void {
    const peer = this.remotePilots.find((p) => p.slot === slot);
    if (!peer) return;
    this.selectTargetById(`ally:${slot}`);
  }

    /** Rebuilds the selected fleet design live in flight. */
  public setShipBlueprint(bp: CustomShipBlueprint): void {
    this.leaveDeck();
    this.shipBlueprint = bp;
    this.shipMetrics = computeShipMetrics(bp);
    this.fleetEscorts?.setLeader(bp);
    this.combatWorld?.capitalHull.configure(this.shipMetrics);
    this.fitSunShadow();
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
    this.combatWorld?.setStats(this.shipStats);
    if (!this.scene || !this.textures) return;

    const oldShip = this.ship;
    const prevPos = oldShip ? oldShip.group.position.clone() : this.shipLocalPos.clone();
    const prevQuat = oldShip ? oldShip.group.quaternion.clone() : this.shipQuat.clone();

    const nextShip = buildCustomSpacecraft(bp, this.seedInt, this.textures.thrusterPlume,
      this.maxAnisotropy, this.textures.nozzleGlow, this.isMobile, false);

    nextShip.group.position.copy(prevPos);
    nextShip.group.quaternion.copy(prevQuat);
    this.scene.add(nextShip.group);
    this.ship = nextShip;
    this.playerShieldRig?.rebuildFromShip(nextShip.group);

    if (oldShip) {
      this.scene.remove(oldShip.group);
      oldShip.dispose();
    }
    // Re-frame chase camera immediately to match new ship dimensions so large hulls never clip the camera
    if (this.cameraMode === 'chase') {
      const lookFwd = Math.max(65, this.shipMetrics.lengthMeters * 3.5);
      this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
      this.camRelLook.set(0, this.shipMetrics.camLookUp, -lookFwd).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  public getSeedInt(): number {
    return this.seedInt;
  }

  /**
   * Switches player control to another ship in 1.2 s (< 3 s) and leaves the departed ship
   * physically in 3D space so it follows or holds its configured distance.
   */
  public startQuickShipSwitch(
    from: EscortShipDescriptor,
    to: EscortShipDescriptor,
    onSwap?: () => void,
  ): boolean {
    if (this.interior) return false;
    if (this.hyperspacePhase !== 'idle' || this.transferState.active) return false;
    if (from.shipId === to.shipId) return false;
    this.transferPendingSwap = { from, to, onSwap };
    this.transferState = startShipTransfer(from.shipId, to.shipId, to.name);
    this.audio.playShipTransfer();
    this.markActive();
    this.publishTelemetry(true);
    return true;
  }

  public setEscortBehavior(behavior: EscortBehavior): void {
    this.escortBehavior = behavior;
    this.fleetEscorts?.setBehavior(behavior);
    this.publishTelemetry(true);
  }

  public setEscortDistance(distanceM: number): void {
    this.escortDistanceM = clampEscortDistance(distanceM);
    this.fleetEscorts?.setDistance(this.escortDistanceM);
    this.publishTelemetry(true);
  }

  public syncEscortRoster(ships: EscortShipDescriptor[], activeShipId: string): void {
    if (!this.fleetEscorts) {
      this.pendingEscortRoster = { ships, activeShipId };
      return;
    }
    this.fleetEscorts.syncRoster(ships, activeShipId, this.shipLocalPos, this.shipQuat);
  }

  public startCruiserCall(spec: CallableCruiserSpec, chargeDurationSec?: number): boolean {
    if (this.cruiserCallState.phase === 'charging' || this.hyperspacePhase !== 'idle') return false;
    this.cruiserCallState = startCruiserCallState(spec, chargeDurationSec);
    this.fleetEscorts?.updateBeacon(true, 0, this.shipLocalPos, this.shipQuat, !spec.isOwned);
    this.audio.startCruiserCallCharge(this.cruiserCallState.chargeDurationSec);
    this.markActive();
    this.publishTelemetry(true);
    return true;
  }

  public cancelCruiserCall(reason = 'Appel du croiseur interrompu.'): boolean {
    if (this.cruiserCallState.phase !== 'charging') return false;
    this.cruiserCallState = interruptCruiserCallState(this.cruiserCallState, reason);
    this.fleetEscorts?.updateBeacon(false, 0, this.shipLocalPos, this.shipQuat);
    this.audio.playCruiserCallAbort();
    this.markActive();
    this.publishTelemetry(true);
    return true;
  }

  private stepFleetOps(dt: number): void {
    // 1. Fast ship transfer (< 3 s)
    if (this.transferState.active) {
      const res = tickShipTransfer(this.transferState, dt);
      this.transferState = res.state;

      // Subtle cockpit transfer pulse
      this.hyperspaceFlash = Math.max(
        this.hyperspaceFlash,
        Math.sin(Math.min(1, res.progress) * Math.PI) * 0.22,
      );

      if (res.shouldSwap && this.transferPendingSwap) {
        const pending = this.transferPendingSwap;
        this.transferPendingSwap = null;
        const oldPos = this.shipLocalPos.clone();
        const oldQuat = this.shipQuat.clone();
        const oldVel = this.shipVel.clone();

        // Check if target ship is already physically floating nearby
        const existingTarget = this.fleetEscorts?.getUnitTransform(pending.to.shipId) ?? null;

        // Place departed ship at exact last world transform so it seamlessly stays behind
        this.fleetEscorts?.spawnDepartedShip(pending.from, oldPos, oldQuat, oldVel);
        this.fleetEscorts?.removeUnit(pending.to.shipId);

        if (existingTarget) {
          this.shipLocalPos.copy(existingTarget.pos);
          this.shipQuat.copy(existingTarget.quat);
          this.shipVel.copy(existingTarget.vel);
        } else {
          // Offset player cleanly beside the departed ship so hulls never intersect
          _vecRight.set(1, 0, 0).applyQuaternion(oldQuat);
          this.shipLocalPos.copy(oldPos).addScaledVector(_vecRight, 88);
        }

        if (this.ship) {
          this.ship.group.position.copy(this.shipLocalPos);
          this.ship.group.quaternion.copy(this.shipQuat);
        }
        pending.onSwap?.();
        if (this.cameraMode === 'chase') {
          const lookFwd = Math.max(65, this.shipMetrics.lengthMeters * 3.5);
          this.camRelPos
            .set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE)
            .applyQuaternion(this.shipQuat);
          this.camRelLook
            .set(0, this.shipMetrics.camLookUp, -lookFwd).multiplyScalar(CHASE_DISTANCE_SCALE)
            .applyQuaternion(this.shipQuat);
          this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
          this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
        }
        this.publishTelemetry(true);
      }

      if (res.completed) {
        this.publishTelemetry(true);
      }
    }

    // 2. Cruiser call charge (20 s, interruptible) & hyperspace arrival
    if (this.cruiserCallState.phase === 'charging' || this.cruiserCallState.phase === 'arriving') {
      const prevPhase = this.cruiserCallState.phase;
      const tick = tickCruiserCall(this.cruiserCallState, dt);
      this.cruiserCallState = tick.state;

      if (this.cruiserCallState.phase === 'charging') {
        const p =
          this.cruiserCallState.elapsedSec /
          Math.max(1, this.cruiserCallState.chargeDurationSec);
        this.fleetEscorts?.updateBeacon(true, p, this.shipLocalPos, this.shipQuat, !this.cruiserCallState.target?.isOwned);
      }

      if (tick.justArrived && this.cruiserCallState.target) {
        this.fleetEscorts?.triggerCruiserArrival(
          this.cruiserCallState.target,
          this.shipLocalPos,
          this.shipQuat,
          this.cruiserCallState.arrivalDurationSec,
        );
        this.audio.playCruiserArrival();
        this.weaponShake = Math.max(this.weaponShake, 0.34);
        this.hyperspaceFlash = Math.max(this.hyperspaceFlash, 0.42);
        this.publishTelemetry(true);
      } else if (tick.arrivalFxDone && prevPhase === 'arriving') {
        this.publishTelemetry(true);
      }
    }

    // 3. Step live 3D escort ships (follow / hold_distance)
    if (this.fleetEscorts && this.hyperspacePhase === 'idle') {
      this.fleetEscorts.update(dt, this.shipLocalPos, this.shipQuat, this.shipVel);
    }
  }

  private buildFleetOpsTelemetry(): FleetOpsTelemetry {
    const c = this.cruiserCallState;
    const rem =
      c.phase === 'charging'
        ? Math.max(0, c.chargeDurationSec - c.elapsedSec)
        : 0;
    const cruiserPresent = Boolean(
      this.fleetEscorts?.getUnitsSummary().some((u) => u.isCapital),
    );
    return {
      transferActive: this.transferState.active,
      transferProgress: this.transferState.active
        ? this.transferState.elapsedSec / Math.max(0.1, this.transferState.durationSec)
        : 0,
      transferTargetName: this.transferState.targetName,
      escortBehavior: this.escortBehavior,
      escortDistanceM: this.escortDistanceM,
      escortCount: this.fleetEscorts?.getUnitCount() ?? 0,
      cruiserCallPhase: c.phase,
      cruiserCallRemainingSec: rem,
      cruiserCallDurationSec: c.chargeDurationSec,
      cruiserCallName: c.target?.name ?? '',
      cruiserCallNotice: c.notice,
      cruiserPresent,
    };
  }

  private appendEscortMarkers(base: TacticalScreenMarker[]): TacticalScreenMarker[] {
    if (!this.fleetEscorts || !this.camera) return base;
    const units = this.fleetEscorts.getUnitsSummary();
    const beaconPos = this.fleetEscorts.getBeaconPosition();
    if (units.length === 0 && !beaconPos) return base;

    const out = base.slice();
    if (beaconPos) {
      const proj = this.projectTargetWithEdge(beaconPos);
      const dist = beaconPos.distanceTo(this.shipLocalPos);
      const rem = Math.max(
        0,
        this.cruiserCallState.chargeDurationSec - this.cruiserCallState.elapsedSec,
      );
      out.push({
        id: 'cruiser-beacon',
        kind: 'ally_fighter',
        label: this.cruiserCallState.target?.name ?? 'Croiseur',
        classTag: `ARRIVÉE ${rem.toFixed(0)}s`,
        distanceLabel: formatDistance(dist),
        onScreen: proj.onScreen,
        screenX: proj.x,
        screenY: proj.y,
        edgeX: proj.edgeX,
        edgeY: proj.edgeY,
        angleDeg: proj.angleDeg,
        hpRatio:
          this.cruiserCallState.elapsedSec /
          Math.max(1, this.cruiserCallState.chargeDurationSec),
        shieldRatio: 1,
        isLocked: false,
        isCapital: true,
        colorHex: '#38bdf8',
      });
    }

    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const proj = this.projectTargetWithEdge(u.pos);
      out.push({
        id: `escort:${u.id}`,
        kind: 'ally_fighter',
        label: u.name,
        classTag: this.escortBehavior === 'follow' ? 'SUIT' : `${this.escortDistanceM}m`,
        distanceLabel: formatDistance(u.distToPlayer),
        onScreen: proj.onScreen,
        screenX: proj.x,
        screenY: proj.y,
        edgeX: proj.edgeX,
        edgeY: proj.edgeY,
        angleDeg: proj.angleDeg,
        hpRatio: Math.max(0, Math.min(1, u.hullPct / 100)),
        shieldRatio: 1,
        isLocked: false,
        isCapital: u.isCapital,
        colorHex: u.isCapital ? '#38bdf8' : '#34d399',
      });
    }
    return out;
  }

  /** Smoothly rotates the spacecraft nose onto the currently selected target (celestial or ally). */
  public alignToTarget(): void {
    if (this.hyperspacePhase !== 'idle' || !this.selectedTargetId) return;
    this.autoAlignActive = !this.autoAlignActive;
    if (!this.autoAlignActive) {
      this.autoCruiseToTargetActive = false;
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Enables adaptive auto-align + approach cruise toward the active target (stops safely near allies). */
  public toggleAutoCruiseToTarget(): void {
    if (this.hyperspacePhase !== 'idle' || !this.selectedTargetId) return;
    const ally = this.resolveSelectedAlly();
    if (ally && !ally.sameSystem) {
      // Cross-system ally: launch hyperspace jump immediately instead of futile cruise
      this.triggerHyperspaceJump();
      return;
    }
    this.autoCruiseToTargetActive = !this.autoCruiseToTargetActive;
    this.autoAlignActive = this.autoCruiseToTargetActive;
    this.approachElapsedSec = 0;
    this.approachBraking = false;
    this.approachEtaSec = null;
    if (this.autoCruiseToTargetActive) {
      this.cruiseToggle = false;
    }
    this.markActive();
    this.publishTelemetry(true);
  }

  private resolveSelectedAlly(): RemotePilot | null {
    if (!this.selectedTargetId || !this.selectedTargetId.startsWith('ally:')) return null;
    const slot = Number(this.selectedTargetId.slice(5));
    if (!Number.isFinite(slot)) return null;
    return this.remotePilots.find((p) => p.slot === slot) ?? null;
  }

  private resolveSelectedTarget(): SelectableCelestialTarget | null {
    if (!this.selectedTargetId || this.selectedTargetId.startsWith('ally:') || !this.systemManager) {
      return null;
    }
    return this.systemManager.findTargetById(
      this.floatingOrigin,
      this.getWorldCameraPos(),
      this.selectedTargetId,
    );
  }

  private canJumpToTarget(target: SelectableCelestialTarget | null): boolean {
    if (!target || this.hyperspacePhase !== 'idle') return false;
    if (target.isHostStar) {
      return target.realDist > Math.max(target.radius * 3.2, 12_000_000);
    }
    if (target.kind === 'star' || target.kind === 'galaxy') return true;
    // Allow hyperspace jump to any planet/moon when beyond ~1.85 planetary radii
    return target.realDist > Math.max(target.radius * 1.85, 180_000);
  }

  /**
   * Launches a cinematic 3-phase hyperspace jump to the currently targeted ally, star, planet, or moon.
   */
  public triggerHyperspaceJump(): void {
    const subFx = this.combatWorld?.getSubsystemEffects();
    if (subFx?.hyperspaceBlocked || this.combatWorld?.isDisabledCruiser()) {
      return;
    }
    if (this.combatWorld?.isInCombat()) {
      this.combatWorld.openFleeConfirm();
      this.markActive();
      this.publishTelemetry(true);
      return;
    }
    const ally = this.resolveSelectedAlly();
    if (ally && this.hyperspacePhase === 'idle' && (ally.sameSystem || ally.hasCoords)) {
      if (this.cruiserCallState.phase === 'charging') {
        this.cancelCruiserCall('Appel interrompu : saut d’hyperspace engagé.');
      }
      this.hyperspaceAllyTarget = ally;
      this.hyperspaceTarget = null;
      this.hyperspacePhase = 'charge';
      this.hyperspaceTimer = 0;
      this.hyperspaceSwapped = false;
      this.hyperspaceFlash = 0;
      this.cruiseToggle = false;
      this.autoAlignActive = false;
      this.autoCruiseToTargetActive = false;
      this.autoPursuitActive = false;
      this.combatWorld?.setAutoPursuitActive(false);
      this.audio.playJumpCharge();
      this.markActive();
      this.publishTelemetry(true);
      return;
    }

    const target = this.resolveSelectedTarget();
    if (!this.canJumpToTarget(target) || !target) return;

    if (this.cruiserCallState.phase === 'charging') {
      this.cancelCruiserCall('Appel interrompu : saut d’hyperspace engagé.');
    }
    this.hyperspaceAllyTarget = null;
    this.hyperspaceTarget = target;
    this.hyperspacePhase = 'charge';
    this.hyperspaceTimer = 0;
    this.hyperspaceSwapped = false;
    this.hyperspaceFlash = 0;
    this.cruiseToggle = false;
    this.autoAlignActive = false;
    this.autoCruiseToTargetActive = false;
    this.autoPursuitActive = false;
    this.combatWorld?.setAutoPursuitActive(false);
    this.audio.playJumpCharge();
    this.markActive();
    this.publishTelemetry(true);
  }

  /**
   * Moves the spacecraft straight into a sunlit low-orbit grazing pass over the targeted
   * or closest solid world (shows sub-2km quadtree terrain detail immediately).
   */
  public goToLowOrbit(): void {
    if (this.hyperspacePhase !== 'idle' || !this.systemManager) return;
    const selected = this.resolveSelectedTarget();
    let dest: ProceduralPlanet | null = null;
    if (selected?.planetRef && selected.planetRef.params.biome !== 'gas-giant') {
      dest = selected.planetRef;
    } else if (this.closestBody && this.closestBody.params.biome !== 'gas-giant') {
      dest = this.closestBody;
    } else {
      dest =
        this.systemManager.planets.find((p) => p.params.biome !== 'gas-giant') ??
        this.systemManager.getHeroPlanet();
    }
    if (!dest) return;

    this.clearSignal();
    this.placeShipAtPlanet(dest, 'low-orbit', 62);
    this.throttleLimit = 0.85;
    this.originShifts += 1;
    this.updateSystemState();
    this.repopulateCombatAroundShip();
    this.markActive();
    this.publishTelemetry(true);
  }

  public resetToOrigin(): void {
    this.clearSignal();
    if (this.hyperspacePhase !== 'idle') return;
    this.sectorJumpCount = 0;
    this.throttleLimit = 1.0;
    this.loadOriginSystemAndSpawn();
    this.markActive();
    this.publishTelemetry(true);
  }

  // --- Render loop & software WebGL safe pacing ---

  private scheduleNextFrame(): void {
    if (!this.bootComplete || this.disposed || this.graphicsLost || !this.renderer || this.tabHidden || this.mapOpen) return;
    if (this.isSoftwareGl && this.firstFrameEmitted) {
      this.afterDraw(() => {
        if (!this.disposed && !this.tabHidden && !this.mapOpen) this.tick();
      });
    } else {
      this.frameId = requestAnimationFrame(() => {
        if (this.firstFrameEmitted) {
          this.tick();
          return;
        }
        try {
          this.tick();
        } catch (error) {
          console.error('First frame failed', error);
          const panel = document.getElementById('boot-splash');
          if (panel) panel.dataset.error = '1';
          const status = document.getElementById('boot-splash-status');
          if (status) status.textContent = 'Premier rendu interrompu. Relance en mode Éco.';
        }
      });
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer?.getContext?.() as WebGL2RenderingContext | undefined;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateSystemState(): void {
    this.camera.updateMatrixWorld();
    _projScreenMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    _camFrustum.setFromProjectionMatrix(_projScreenMat);

    const res = this.systemManager.update(
      this.floatingOrigin,
      this.camPos,
      this.shipLocalPos,
      this.elapsed,
      _camFrustum,
      this.shipVel.length(),
    );
    this.currentSunDir.copy(res.sunDirection);
    this.closestBody = res.closestBody;
    this.closestSurfaceDist = res.closestSurfaceDist;

    this.reentryHeatLevel = 0;
    this.localGravityG = 0;
    this.atmoPressureAtm = 0;

    // Real-time solar eclipse ray-sphere test against every planet/moon along star direction
    let eclipseTarget = 1.0;
    let eclipsedNow = false;
    if (this.hyperspacePhase === 'idle') {
      for (let i = 0; i < this.systemManager.planets.length; i++) {
        const p = this.systemManager.planets[i];
        diffMeters(p.coords, this.floatingOrigin, _tmpDiff);
        const ocX = _tmpDiff.x - this.shipLocalPos.x;
        const ocY = _tmpDiff.y - this.shipLocalPos.y;
        const ocZ = _tmpDiff.z - this.shipLocalPos.z;
        const proj = ocX * this.currentSunDir.x + ocY * this.currentSunDir.y + ocZ * this.currentSunDir.z;
        if (proj > 0) {
          const perpSq = ocX * ocX + ocY * ocY + ocZ * ocZ - proj * proj;
          const penumbraR = p.params.radius * 1.12;
          if (perpSq < penumbraR * penumbraR) {
            const perpDist = Math.sqrt(Math.max(0, perpSq));
            const umbraR = p.params.radius * 0.96;
            const occ = THREE.MathUtils.clamp(
              1 - THREE.MathUtils.smoothstep(perpDist, umbraR, penumbraR),
              0,
              1,
            );
            eclipseTarget = Math.min(eclipseTarget, 1 - occ * 0.92);
            if (occ > 0.25) eclipsedNow = true;
          }
        }
      }
    }
    this.currentEclipseFactor = THREE.MathUtils.damp(
      this.currentEclipseFactor,
      eclipseTarget,
      3.8,
      this.lastDt,
    );
    this.inEclipse = eclipsedNow && this.currentEclipseFactor < 0.72;
    this.keyLight.intensity = this.systemManager.currentSpec.star.lightIntensity * this.currentEclipseFactor;

    let planetshineStrength = 0;
    let shineHex = 0x080d18;

    if (res.closestBody && res.closestAltInfo) {
      const alt = res.closestAltInfo.altitudeAboveSurface;
      const radius = res.closestBody.params.radius;
      const biome = res.closestBody.params.biome;
      const isGasGiant = biome === 'gas-giant';

      // Surface gravity proxy scaled by inverse-square distance
      const baseG =
        biome === 'gas-giant'
          ? 1.85
          : biome === 'temperate-ocean'
            ? 1.0
            : biome === 'icy-world'
              ? 0.78
              : biome === 'desert-world'
                ? 0.62
                : 0.34;
      const ratioR = radius / Math.max(radius, radius + Math.max(0, alt));
      this.localGravityG = baseG * ratioR * ratioR;

      // Planetshine albedo bounce intensity on sunlit hemisphere
      const sunFacing = THREE.MathUtils.clamp(
        res.closestAltInfo.surfaceNormal.dot(this.currentSunDir) * 0.5 + 0.5,
        0.15,
        1.0,
      );
      const proxT = THREE.MathUtils.clamp(1 - Math.max(0, alt) / (radius * 2.4), 0, 1);
      planetshineStrength = proxT * proxT * sunFacing * this.currentEclipseFactor;
      shineHex = res.closestBody.params.atmosphereColor;

      this.lastAltInfo.planetName = res.closestBody.params.name;
      this.lastAltInfo.altitude = alt;
      this.lastAltInfo.inAtmosphere = res.closestAltInfo.inAtmosphere;
      this.lastAltInfo.activePatches = res.activePatches;
      this.lastAltInfo.maxActiveLod = res.activeLod;

      if (isGasGiant) {
        this.atmoSkyMesh.visible = false;
        const deckStep = Math.max(28_000, res.closestBody.gasDeckStep);
        this.inGasGiant = alt < deckStep * 1.15;
        const depthT = THREE.MathUtils.clamp((deckStep * 0.65 - alt) / (deckStep * 3.1), 0, 1);
        const diveOpacity = THREE.MathUtils.clamp(
          (deckStep * 1.65 - alt) / Math.max(1, deckStep * 2.4),
          0,
          0.78,
        );
        if (diveOpacity > 0.004) {
          this.gasDiveMat.uniforms.uColor.value.setHex(res.closestBody.params.atmosphereColor);
          this.gasDiveMat.uniforms.uSunDir.value.copy(this.currentSunDir);
          (this.gasDiveMat.uniforms.uPlanetUp.value as THREE.Vector3).copy(res.closestAltInfo.surfaceNormal);
          this.gasDiveMat.uniforms.uOpacity.value = diveOpacity;
          this.gasDiveMat.uniforms.uDepthT.value = depthT;
          this.gasDiveMat.uniforms.uTime.value = this.elapsed;
          this.gasDiveMesh.visible = this.hyperspacePhase !== 'tunnel';
        } else {
          this.gasDiveMesh.visible = false;
        }

        // Local 3D fly-through cloud billows: intensify when crossing each cloud deck altitude!
        const puffSpanFade = THREE.MathUtils.clamp((deckStep * 1.45 - alt) / (deckStep * 0.95), 0, 1);
        if (puffSpanFade > 0.01 && this.hyperspacePhase !== 'tunnel') {
          // Boost billow density near the 4 deck heights (+0.72, 0.0, -1.0, -2.25) so layers feel tangible
          const d0 = Math.abs(alt - deckStep * 0.72) / (deckStep * 0.48);
          const d1 = Math.abs(alt) / (deckStep * 0.45);
          const d2 = Math.abs(alt + deckStep * 1.0) / (deckStep * 0.52);
          const d3 = Math.abs(alt + deckStep * 2.25) / (deckStep * 0.6);
          const nearestDeck = Math.min(d0, d1, d2, d3);
          const deckBoost = 0.52 + 0.48 * THREE.MathUtils.clamp(1 - nearestDeck, 0, 1);

          diffMeters(res.closestBody.coords, this.floatingOrigin, _tmpDiff);
          const box = 1500;
          const wrap = (v: number) => ((v % box) + box) % box;
          const worldCam = this.getWorldCameraPos();
          (this.gasCloudPuffsMat.uniforms.uOriginMod.value as THREE.Vector3).set(
            wrap(worldCam.x - _tmpDiff.x),
            wrap(worldCam.y - _tmpDiff.y),
            wrap(worldCam.z - _tmpDiff.z),
          );
          (this.gasCloudPuffsMat.uniforms.uSunDir.value as THREE.Vector3).copy(this.currentSunDir);
          (this.gasCloudPuffsMat.uniforms.uPlanetUp.value as THREE.Vector3).copy(
            res.closestAltInfo.surfaceNormal,
          );
          this.gasPuffColorScratch.setHex(res.closestBody.params.atmosphereColor);
          (this.gasCloudPuffsMat.uniforms.uColor.value as THREE.Color)
            .copy(this.gasPuffColorScratch)
            .lerp(this.gasPuffHighlightScratch, 0.24 * (1 - depthT * 0.7))
            .multiplyScalar(1 - depthT * 0.35);
          (this.gasCloudPuffsMat.uniforms.uDeepColor.value as THREE.Color)
            .copy(this.gasPuffColorScratch)
            .multiplyScalar(0.32 - depthT * 0.14);
          this.gasCloudPuffsMat.uniforms.uTime.value = this.elapsed;
          this.gasCloudPuffsMat.uniforms.uOpacity.value = puffSpanFade * deckBoost * 0.46;
          this.gasCloudPuffs.visible = true;
        } else {
          this.gasCloudPuffs.visible = false;
        }

        if (alt < deckStep * 2.0) {
          this.atmoPressureAtm = THREE.MathUtils.clamp(
            (deckStep * 2.0 - alt) / Math.max(1, deckStep * 0.35),
            0,
            24,
          );
        }

        const fogRatio = THREE.MathUtils.clamp(
          (deckStep * 1.1 - alt) / Math.max(1, deckStep * 2.8),
          0,
          1,
        );
        this.atmosFog.color.setHex(res.closestBody.params.atmosphereColor);
        this.atmosFog.density = fogRatio * 0.00022;
      } else {
        this.inGasGiant = false;
        this.gasDiveMesh.visible = false;
        this.gasCloudPuffs.visible = false;

        const hasAtmo = res.closestBody.hasAtmosphere;
        const atmoH = res.closestBody.atmosphereThickness;
        if (hasAtmo && atmoH > 0 && alt < atmoH) {
          const isThinAtmo = biome === 'rocky-arid';
          const altRatio = THREE.MathUtils.clamp(alt / atmoH, 0, 1);
          const atmoStrength = Math.pow(1 - altRatio, 1.38);

          // Exponential barometric pressure profile (atm)
          const p0 =
            biome === 'temperate-ocean'
              ? 1.02
              : biome === 'desert-world'
                ? 0.56
                : biome === 'icy-world'
                  ? 0.38
                  : 0.11;
          this.atmoPressureAtm = p0 * Math.exp(-Math.max(0, alt) / Math.max(1, atmoH * 0.22));

          const sunElev = res.closestAltInfo.surfaceNormal.dot(this.currentSunDir);
          const dayT = THREE.MathUtils.smoothstep(sunElev, -0.18, 0.24);
          const twilightT = Math.exp(-Math.pow((sunElev + 0.02) * 4.2, 2));

          const sunsetHex =
            biome === 'desert-world'
              ? 0xf29a58
              : biome === 'icy-world'
                ? 0xa4dcff
                : isThinAtmo
                  ? 0xc4b5a2
                  : 0xff8d4d;

          this.atmoSkyMat.uniforms.uAtmoColor.value.setHex(res.closestBody.params.atmosphereColor);
          this.atmoSkyMat.uniforms.uSunsetColor.value.setHex(sunsetHex);
          this.atmoSkyMat.uniforms.uSunColor.value.setHex(this.systemManager.currentSpec.star.lightHex);
          this.atmoSkyMat.uniforms.uSunDir.value.copy(this.currentSunDir);
          this.atmoSkyMat.uniforms.uPlanetUp.value.copy(res.closestAltInfo.surfaceNormal);
          _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
          this.atmoSkyMat.uniforms.uShipForward.value.copy(_vecForward);
          this.atmoSkyMat.uniforms.uAtmoStrength.value = atmoStrength;
          this.atmoSkyMat.uniforms.uThinAtmo.value = isThinAtmo ? 1 : 0;

          // Realistic re-entry compression glow when diving swiftly through mid/upper atmosphere
          const shipSpeed = this.shipVel.length();
          let reentryHeat = 0;
          if (shipSpeed > 450 && altRatio > 0.02 && altRatio < 0.90) {
            const airDensity = Math.sin(altRatio * Math.PI) * (isThinAtmo ? 0.45 : 1.0);
            const speedFactor = THREE.MathUtils.clamp((shipSpeed - 450) / 4800, 0, 1);
            reentryHeat = airDensity * speedFactor;
          }
          this.reentryHeatLevel = reentryHeat;
          this.atmoSkyMat.uniforms.uReentryHeat.value = reentryHeat;
          this.atmoSkyMesh.visible =
            this.hyperspacePhase !== 'tunnel' && (atmoStrength > 0.008 || reentryHeat > 0.008);

          // Ultra-light aerial perspective haze only very close to the ground (keeps planets crystal-clear!)
          const fogCeiling = Math.min(24_000, atmoH * 0.26);
          if (alt < fogCeiling) {
            _atmoDayFog.setHex(res.closestBody.params.atmosphereColor);
            _atmoSunsetFog.setHex(sunsetHex);
            this.atmosFog.color.copy(_atmoNightFog).lerp(_atmoDayFog, dayT);
            this.atmosFog.color.lerp(_atmoSunsetFog, twilightT * 0.42);
            const hazeT = THREE.MathUtils.clamp((fogCeiling - alt) / Math.max(1, fogCeiling * 0.9), 0, 1);
            this.atmosFog.density = hazeT * (isThinAtmo ? 0.000003 : 0.0000065);
          } else {
            this.atmosFog.density = 0;
          }
        } else {
          this.atmoSkyMesh.visible = false;
          this.atmosFog.density = 0;
        }
      }
    } else {
      this.inGasGiant = false;
      this.gasDiveMesh.visible = false;
      this.gasCloudPuffs.visible = false;
      this.atmoSkyMesh.visible = false;
      this.lastAltInfo.altitude = 1e8;
      this.lastAltInfo.inAtmosphere = false;
      this.atmosFog.density = 0;
    }

    // Dynamic planetshine ground bounce + warm atmospheric re-entry bounce on ship hull
    _planetshineColor.setHex(shineHex);
    this.hemiFill.groundColor.copy(_hemiBaseGround).lerp(_planetshineColor, planetshineStrength * 0.72);
    if (this.reentryHeatLevel > 0.01) {
      this.hemiFill.groundColor.lerp(_reentryWarmColor, this.reentryHeatLevel * 0.65);
    }
    this.hemiFill.intensity =
      0.34 + planetshineStrength * 0.30 + this.reentryHeatLevel * 0.42;
    this.bellyFill.color.setHex(0x7394bd).lerp(_planetshineColor, planetshineStrength * 0.72)
      .lerp(_reentryWarmColor, this.reentryHeatLevel * 0.65);
    this.bellyFill.intensity = 0.27 + planetshineStrength * 0.40 + this.reentryHeatLevel * 0.20;
    this.rimLight.color.copy(_rimSpectralColor).lerp(_planetshineColor, planetshineStrength * 0.25);
  }

  private stepHyperspace(dt: number): void {
    this.hyperspaceTimer += dt;
    const CHARGE_DUR = 1.05;
    const TUNNEL_DUR = 1.85;
    const EXIT_DUR = 0.9;

    const target = this.hyperspaceTarget;
    const allyTarget = this.hyperspaceAllyTarget;
    if (!target && !allyTarget) {
      this.hyperspacePhase = 'idle';
      this.hyperspaceFlash = 0;
      return;
    }

    if (this.hyperspacePhase === 'charge') {
      const p = Math.min(1, this.hyperspaceTimer / CHARGE_DUR);
      if (allyTarget) {
        if (allyTarget.sameSystem) {
          this.getAllyRenderPos(allyTarget, this.allyTargetScratch);
          _tmpTargetDir.copy(this.allyTargetScratch).sub(this.shipLocalPos);
          if (_tmpTargetDir.lengthSq() > 1e-4) {
            _tmpTargetDir.normalize();
            _tmpLookMat.lookAt(_originZero, _tmpTargetDir, _worldUp);
            _tmpTargetQuat.setFromRotationMatrix(_tmpLookMat);
            this.shipQuat.slerp(_tmpTargetQuat, 1 - Math.exp(-6.5 * dt));
          }
        }
      } else if (target) {
        // Smoothly align nose toward the targeted star / planet
        diffMeters(target.coords, this.floatingOrigin, _tmpDiff);
        const d = Math.hypot(_tmpDiff.x, _tmpDiff.y, _tmpDiff.z) || 1;
        _tmpTargetDir.set(_tmpDiff.x / d, _tmpDiff.y / d, _tmpDiff.z / d);
        _tmpLookMat.lookAt(_originZero, _tmpTargetDir, _worldUp);
        _tmpTargetQuat.setFromRotationMatrix(_tmpLookMat);
        this.shipQuat.slerp(_tmpTargetQuat, 1 - Math.exp(-6.5 * dt));
      }

      this.currentCruiseBlend = THREE.MathUtils.damp(this.currentCruiseBlend, 1, 5, dt);
      this.shipVel.multiplyScalar(Math.exp(-2.8 * dt));
      this.hyperspaceFlash = Math.pow(p, 3.2) * 0.35;

      this.hyperspaceFx.update('charge', p, this.shipLocalPos, this.shipQuat, dt, p * 0.5);
      this.audio.update(0.8, 1.0, true, p * 0.65, false);

      if (this.hyperspaceTimer >= CHARGE_DUR) {
        this.hyperspacePhase = 'tunnel';
        this.hyperspaceTimer = 0;
        this.audio.playJumpEnter();
      }
    } else if (this.hyperspacePhase === 'tunnel') {
      const p = Math.min(1, this.hyperspaceTimer / TUNNEL_DUR);
      this.currentCruiseBlend = 1;

      const distFromPeak = Math.abs(p - 0.56);
      this.hyperspaceFlash = Math.max(0, 1 - distFromPeak / 0.24) * 0.58;

      if (!this.hyperspaceSwapped && p >= 0.54) {
        this.hyperspaceSwapped = true;
        if (allyTarget) {
          // Fetch latest live telemetry for this ally slot if still connected
          const latest = this.remotePilots.find((rp) => rp.slot === allyTarget.slot) ?? allyTarget;
          this.teleportToAlly(latest);
        } else if (target) {
          this.executeHyperspaceArrival(target);
        }
      }

      this.hyperspaceFx.update('tunnel', p, this.shipLocalPos, this.shipQuat, dt, 0.95);
      this.audio.update(1.0, 1.0, true, 1.0, false);

      if (this.hyperspaceTimer >= TUNNEL_DUR) {
        this.hyperspacePhase = 'exit';
        this.hyperspaceTimer = 0;
        this.audio.playJumpExit();
      }
    } else if (this.hyperspacePhase === 'exit') {
      const p = Math.min(1, this.hyperspaceTimer / EXIT_DUR);
      this.hyperspaceFlash = Math.max(0, (1 - p) * 0.25);
      this.currentCruiseBlend = THREE.MathUtils.damp(this.currentCruiseBlend, 0, 4.8, dt);

      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      const glideSpeed = allyTarget ? THREE.MathUtils.lerp(140, 18, p) : THREE.MathUtils.lerp(420, 62, p);
      this.shipVel.copy(_vecForward).multiplyScalar(glideSpeed);
      this.shipLocalPos.addScaledVector(this.shipVel, dt);

      this.hyperspaceFx.update('exit', p, this.shipLocalPos, this.shipQuat, dt, (1 - p) * 0.6);
      this.audio.update(0.5 * (1 - p), 0.3, false, (1 - p) * 0.5, false);

      if (this.hyperspaceTimer >= EXIT_DUR) {
        this.hyperspacePhase = 'idle';
        this.hyperspaceTimer = 0;
        this.hyperspaceFlash = 0;
        this.hyperspaceTarget = null;
        this.hyperspaceAllyTarget = null;
        this.hyperspaceFx.update('idle', 0, this.shipLocalPos, this.shipQuat, dt);
        this.publishTelemetry(true);
      }
    }

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    const idleRcs: RcsInput = { forward: 1, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 };
    this.ship.updateThrusters(
      this.hyperspacePhase === 'exit' ? 0.38 : 1.0,
      this.hyperspacePhase === 'exit' ? 0.25 : 1.0,
      0,
      idleRcs,
      this.elapsed,
    );
  }

  private executeHyperspaceArrival(target: SelectableCelestialTarget): void {
    this.sectorJumpCount += 1;
    this.originShifts += 1;
    this.closestBody = null;
    this.selectedTargetId = null;

    try {
      // Preserve incoming flight direction so arrival never whips the player backward or sideways
      const arrivalFwd = _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat).clone().normalize();

      if (target.isHostStar) {
        const star = this.systemManager.currentSpec.star;
        const safeDist = Math.max(star.radius * 3.4, 24_000_000);
        const rightVec = _arrivalRightScratch.crossVectors(arrivalFwd, _worldUp);
        if (rightVec.lengthSq() < 1e-4) rightVec.crossVectors(arrivalFwd, _arrivalXAxis);
        rightVec.normalize();
        this.floatingOrigin = createCoords(
          star.coords.galaxy,
          star.coords.sector,
          star.coords.system,
          {
            x: star.coords.local.x - arrivalFwd.x * safeDist + rightVec.x * (safeDist * 0.24),
            y: star.coords.local.y - arrivalFwd.y * safeDist + rightVec.y * (safeDist * 0.24),
            z: star.coords.local.z - arrivalFwd.z * safeDist + rightVec.z * (safeDist * 0.24),
          },
        );
        this.shipLocalPos.set(0, 0, 0);
        this.shipVel.copy(arrivalFwd).multiplyScalar(68);
        this.angVel.set(0, 0, 0);
        this.ship.group.position.copy(this.shipLocalPos);
        this.ship.group.quaternion.copy(this.shipQuat);
        this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
        this.camRelLook.set(0, this.shipMetrics.camLookUp, -20).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
        this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
        this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
        this.camera.position.copy(this.camPos);
        this.camera.up.set(0, 1, 0).applyQuaternion(this.shipQuat);
        this.camera.lookAt(this.camLook);
      } else if (target.kind === 'galaxy' && target.galaxyRef) {
        const gRef = target.galaxyRef;
        this.fleetEscorts?.clearPatrol();
        this.systemManager.loadSystem(gRef.galaxy, gRef.sector, gRef.system);
        this.env.setGalaxyOffset(gRef.galaxy);
        this.applySystemLighting();
        const hero = this.systemManager.getHeroPlanet();
        if (hero) {
          this.placeShipPreservingHeading(hero, arrivalFwd, 85);
        } else {
          this.floatingOrigin = createCoords(gRef.galaxy, gRef.sector, gRef.system, {
            x: -arrivalFwd.x * 12_000_000,
            y: -arrivalFwd.y * 12_000_000,
            z: -arrivalFwd.z * 12_000_000,
          });
          this.shipLocalPos.set(0, 0, 0);
          this.shipVel.copy(arrivalFwd).multiplyScalar(85);
        }
      } else if (target.kind === 'star' && target.neighborRef) {
        // Load the neighboring star's full deterministic star system cleanly (zero-RAM GPU planet shaders)
        this.fleetEscorts?.clearPatrol();
        this.systemManager.loadSystem(
          target.neighborRef.galaxy,
          target.neighborRef.sector,
          target.neighborRef.system,
        );
        this.env.setGalaxyOffset(target.neighborRef.galaxy);
        this.applySystemLighting();
        const hero = this.systemManager.getHeroPlanet();
        if (hero) {
          this.placeShipPreservingHeading(hero, arrivalFwd, 85);
        } else {
          this.floatingOrigin = createCoords(
            target.neighborRef.galaxy,
            target.neighborRef.sector,
            target.neighborRef.system,
            {
              x: -arrivalFwd.x * 12_000_000,
              y: -arrivalFwd.y * 12_000_000,
              z: -arrivalFwd.z * 12_000_000,
            },
          );
          this.shipLocalPos.set(0, 0, 0);
          this.shipVel.copy(arrivalFwd).multiplyScalar(85);
        }
      } else if (target.planetRef) {
        // Verify planetRef still belongs to active system before placing ship
        const livePlanet = this.systemManager.findPlanetById(target.id) ?? target.planetRef;
        this.placeShipPreservingHeading(livePlanet, arrivalFwd, 85);
      }

      this.updateSystemState();
      this.repopulateCombatAroundShip();
    } catch {
      // Safe fallback recovery if any transient jump error occurs
      this.floatingOrigin = createCoords(
        this.floatingOrigin.galaxy,
        this.floatingOrigin.sector,
        this.floatingOrigin.system,
        { x: 0, y: 0, z: 10_000_000 },
      );
      this.shipLocalPos.set(0, 0, 0);
      this.shipVel.set(0, 0, -60);
    }
  }

  private tickXr(time: number, _xrFrame?: XRFrame): void {
    if (this.disposed || this.graphicsLost || !this.renderer || !this.xrSessionActive) return;

    const now = time > 0 ? time : performance.now();
    const rawDt = this.xrPrevFrameMs > 0 ? (now - this.xrPrevFrameMs) / 1000 : 1 / 72;
    this.xrPrevFrameMs = now;
    this.lastTime = now;
    this.lastRenderTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    if (this.xrSession) {
      const space=this.renderer.xr?.getReferenceSpace();
      const pose=_xrFrame && space ? _xrFrame.getViewerPose(space) : null;
      if(!pose || this.xrSession.visibilityState!=='visible'){
        if(this.xrInputsArmed){
          this.xrInputsArmed=false;
          this.flightDeck?.reset();
          this.angVel.set(0,0,0);
          this.queuedMissileFire=false;
        }
        return;
      }
      if(this.xrInitialFramesPending){
        const {position:p,orientation:q}=pose.transform;
        this.xrSeatHeadOffset.set(p.x,p.y,p.z);
        _xrHeadEuler.setFromQuaternion(this.xrViewerQuat.set(q.x,q.y,q.z,q.w),'YXZ');
        this.xrYawRecenterRad=-_xrHeadEuler.y;
        this.xrInitialFramesPending=0;
        this.xrStabilizedRigQuat.copy(this.shipQuat);
      }
      mapXrGamepadsToFlightInput(
        this.xrSession.inputSources,
        this.xrControllerPrevState,
        { snapTurn: this.xrWalking || this.vrComfortSettings.snapTurn, snapAngleDeg: 30, deadzone: 0.16 },
        dt,
        this.xrFlightInput,
      );
      // A held trigger or squeeze at session start/resume is not a new order.
      if(!this.xrInputsArmed){
        const i=this.xrFlightInput;
        this.xrInputsArmed=!i.fireLaser&&!i.boost&&!i.brake&&!this.xrControllerPrevState.prevFireMissile&&
          Math.abs(i.moveX)+Math.abs(i.moveY)+Math.abs(i.pitch)+Math.abs(i.yaw)+Math.abs(i.vertical)<.08;
        i.moveX=i.moveY=i.pitch=i.yaw=i.vertical=0;
        i.fireLaser=i.boost=i.brake=i.fireMissile=i.cycleWeapon=i.cycleTarget=false;
        i.snapTurnRad=0;
      }
      if (!this.xrWalking && _xrFrame && space && this.vrComfortSettings.cockpitFrame && this.xrInputsArmed && !this.xrFlightInput.recenter) {
        this.flightDeck?.update(_xrFrame, space, this.xrSeatHeadOffset, this.xrFlightInput,
          this.lastCombatTelemetry, now, this.shipVel.length(),this.xrYawRecenterRad);
      }
      if (this.xrFlightInput.recenter) {
        this.recenterWebXrSeat();
        this.xrFlightInput=createEmptyXrFlightInput();
      }
      this.updateVrWalk(pose,dt);
      if (this.xrFlightInput.cycleTarget) {
        this.cycleEnemyTarget();
      }
      if (this.xrFlightInput.cycleWeapon) {
        this.cycleWeapon();
      }
      if (this.xrFlightInput.fireMissile) {
        this.queuedMissileFire = true;
      }
      if (this.xrFlightInput.snapTurnRad !== 0) {
        _xrSnapQuat.setFromAxisAngle(_xrSnapAxis, this.xrFlightInput.snapTurnRad);
        this.shipQuat.multiply(_xrSnapQuat).normalize();
      }
      if (this.xrFlightInput.active) {
        this.markActive();
      }
    }

    const t0 = performance.now();
    this.lastDt = dt;
    if (this.hyperspacePhase !== 'idle') {
      this.stepHyperspace(dt);
    } else {
      this.stepPhysics(dt);
    }

    this.updateXrCockpitPose(dt);
    const worldCam = this.getWorldCameraPos();
    this.env.skyGroup.position.copy(worldCam);
    this.gasDiveMesh.position.copy(worldCam);
    this.gasCloudPuffs.position.copy(worldCam);
    this.atmoSkyMesh.position.copy(worldCam);

    if (this.renderer instanceof THREE.WebGLRenderer) {
      this.env.bakeIfNeeded(this.renderer);
    }
    const t1 = performance.now();

    this.updateSystemState();
    this.stepRemoteAllyVisuals(dt);
    const t2 = performance.now();

    this.stepCombat(dt);
    this.stepFleetOps(dt);
    const t3 = performance.now();

    this.emitReticleFrame();

    this.keyLight.target.position.copy(this.shipLocalPos);
    this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, this.sunDistance);
    this.rimLight.target.position.copy(this.shipLocalPos);
    this.rimLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, -110);
    this.rimLight.position.y += 42;
    this.bellyFill.target.position.copy(this.shipLocalPos);
    this.bellyFill.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, -35);
    this.bellyFill.position.y -= 130;

    if (this.renderer.info) {
      this.renderer.info.reset();
    }

    // Respawns and ship changes can replace the exterior while in the headset.
    this.ship.group.visible=false;
    if(this.flightDeck && this.vrComfortSettings.cockpitFrame){
      const lock=this.lastCombatTelemetry?.lockTargetId;
      const found=lock && this.combatWorld?.findTargetPosition(lock,this.xrTargetWorld);
      this.flightDeck.track(found?this.xrTargetWorld:null,!!this.lastCombatTelemetry?.lockedOn);
    }
    // Stereo WebXR requires direct renderer.render (EffectComposer is bypassed during VR).
    this.renderer.render(this.scene, this.camera);
    const t4 = performance.now();

    this.emaPhysicsMs = this.emaPhysicsMs * 0.88 + (t1 - t0) * 0.12;
    this.emaPlanetsMs = this.emaPlanetsMs * 0.88 + (t2 - t1) * 0.12;
    this.emaCombatMs = this.emaCombatMs * 0.88 + (t3 - t2) * 0.12;
    this.emaRenderMs = this.emaRenderMs * 0.88 + (t4 - t3) * 0.12;

    if (now - this.lastTelemetryTime > 160) {
      this.publishTelemetry(false);
      this.lastTelemetryTime = now;
    }
  }

  private updateXrCockpitPose(dt: number): void {
    if (!this.xrRig) return;

    // Seated cockpit anchor inside active ship
    _xrCockpitAnchor
      .set(0, this.shipMetrics.cockpitY, -0.45 * this.shipMetrics.scale)
      .applyQuaternion(this.shipQuat)
      .add(this.shipLocalPos);

    computeSeatedHorizonRotation(
      this.shipQuat,
      this.xrYawRecenterRad,
      this.vrComfortSettings.horizonLock,
      this.xrStabilizedRigQuat,
      dt,
      _xrRigQuatTarget,
    );
    this.xrStabilizedRigQuat.copy(_xrRigQuatTarget);

    if(this.xrWalking)_xrRigQuatTarget.multiply(this.xrWalkQuat.setFromAxisAngle(_xrSnapAxis,this.xrWalkTurn));
    this.placeVrBridge(dt);
    _xrSeatOffsetWorld.copy(this.xrSeatHeadOffset).applyQuaternion(_xrRigQuatTarget);
    this.xrRig.position.copy(_xrCockpitAnchor).sub(_xrSeatOffsetWorld);
    this.xrRig.quaternion.copy(_xrRigQuatTarget);
    this.xrRig.updateMatrixWorld(true);

    this.camPos.copy(_xrCockpitAnchor);

    if (this.vrCockpitFrame) {
      this.vrCockpitFrame.group.position.copy(this.xrSeatHeadOffset);
      this.vrCockpitFrame.group.rotation.y=-this.xrYawRecenterRad;
      this.vrCockpitFrame.group.visible = !this.xrWalking && this.vrComfortSettings.cockpitFrame;
    }

    if (this.vrVignette) {
      const vigTarget = computeComfortVignetteIntensity({
        vignetteLevel: this.vrComfortSettings.vignetteLevel,
        angularSpeedRad: Math.hypot(this.angVel.x, this.angVel.y),
        rollSpeedRad: Math.abs(this.angVel.z),
        boosting: this.currentCruiseBlend > 0.3 || this.xrFlightInput.boost,
        inHyperspace: this.hyperspacePhase !== 'idle',
      });
      this.xrVignetteSmoothed = THREE.MathUtils.damp(this.xrVignetteSmoothed, vigTarget, 8.5, dt);
      this.vrVignette.update(this.xrVignetteSmoothed);
    }
  }

  private tick(): void {
    if (this.disposed || this.graphicsLost || !this.renderer || this.tabHidden || this.mapOpen || this.xrSessionActive) return;

    const now = performance.now();
    // Do not mistake deliberate idle pacing for GPU saturation.
    const resting = this.qualityMode === 'auto' && now - this.lastInputTime > 5000 &&
      !this.photoMode && !this.lastCombatTelemetry?.inCombat && this.hyperspacePhase === 'idle' &&
      this.keys.size === 0 && this.shipVel.lengthSq() < 25 && this.angVel.lengthSq() < 0.0001;
    const targetFps =
      resting || this.qualityMode === 'eco'
        ? 30
        : this.qualityMode === 'high'
          ? 60
          : this.autoTargetFps;
    const minFrameMs = 1000 / targetFps - 1.5;
    if (!this.isSoftwareGl && this.lastRenderTime > 0 && now - this.lastRenderTime < minFrameMs) {
      this.scheduleNextFrame();
      return;
    }

    const rawDt = (now - this.lastTime) / 1000;
    const rawMs = this.lastRenderTime > 0 ? now - this.lastRenderTime : now - this.lastTime;
    this.lastTime = now;
    this.lastRenderTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    if (this.interior?.simulation) {
      // Visit the training ship without advancing the combat or campaign clock.
      this.drawDeck(dt);
      this.scheduleNextFrame();
      return;
    }
    this.elapsed += dt;

    // Closed-loop Automatic Performance & Thermal Governor (runs strictly in 'auto' mode)
    if (!resting && this.qualityMode === 'auto' && !this.isSoftwareGl && rawMs > 4 && rawMs < 1000) {
      this.emaFrameMs = this.emaFrameMs * 0.88 + rawMs * 0.12;
      const targetMs = 1000 / Math.max(30, this.autoTargetFps);
      const hotThreshold = this.isMobile ? targetMs + 2.6 : targetMs + 4.5;
      const slowThreshold = targetMs + 5.5;
      const coolThreshold = targetMs - 0.6;

      // Track sustained thermal/GPU load pressure (protects phones & laptops from overheating)
      if (this.emaFrameMs > hotThreshold) {
        this.thermalPressure = Math.min(1, this.thermalPressure + dt * (this.isMobile ? 0.055 : 0.032));
      } else if (this.emaFrameMs < coolThreshold + 1.2) {
        this.thermalPressure = Math.max(0, this.thermalPressure - dt * 0.045);
      }

      if (this.emaFrameMs > slowThreshold || this.thermalPressure > 0.88) {
        this.autoLowStreakMs += rawMs;
        this.autoCoolStreakMs = 0;
      } else if (this.emaFrameMs < coolThreshold && this.thermalPressure < 0.25) {
        this.autoCoolStreakMs += rawMs;
        this.autoLowStreakMs = Math.max(0, this.autoLowStreakMs - rawMs * 0.5);
      } else {
        this.autoLowStreakMs = Math.max(0, this.autoLowStreakMs - rawMs * 0.25);
        this.autoCoolStreakMs = 0;
      }

      if (now - this.lastDrsAdjustTime > 900) {
        const minScale = 0.62;
        const maxTier: 0 | 1 | 2 | 3 = this.isMobile ? 2 : 3;
        let nextScale = this.drsScale;
        let nextTier = this.autoTier;

        // Fast downgrade on FPS drop or thermal pressure
        if (this.autoLowStreakMs >= 1100) {
          if (this.emaFrameMs > slowThreshold + 4.0 && nextTier > 0) {
            nextTier = (nextTier - 1) as 0 | 1 | 2 | 3;
            nextScale = Math.max(minScale, nextScale - 0.08);
          } else if (this.drsScale > 0.78) {
            nextScale = Math.max(minScale, this.drsScale - 0.09);
          } else if (nextTier > 0) {
            nextTier = (nextTier - 1) as 0 | 1 | 2 | 3;
          } else if (this.drsScale > minScale) {
            nextScale = Math.max(minScale, this.drsScale - 0.07);
          }
          this.autoLowStreakMs = 0;
          if (this.thermalPressure > 0.88) this.thermalPressure = 0.52;
        } else if (this.autoCoolStreakMs >= 5000) {
          // Gentle hysteresis upgrade when cool & smoothly holding frame target
          if (this.drsScale < 0.96) {
            nextScale = Math.min(1.0, this.drsScale + 0.06);
          } else if (nextTier < maxTier) {
            nextTier = (nextTier + 1) as 0 | 1 | 2 | 3;
            nextScale = Math.max(0.86, nextScale);
          }
          this.autoCoolStreakMs = 0;
        }

        const scaleChanged = Math.abs(nextScale - this.drsScale) >= 0.04;
        const tierChanged = nextTier !== this.autoTier;
        if (scaleChanged || tierChanged) {
          this.lastDrsAdjustTime = now;
          if (scaleChanged) {
            this.drsScale = nextScale;
            const applied = this.basePixelRatio * this.drsScale;
            const w = this.mount.clientWidth || window.innerWidth;
            const h = this.mount.clientHeight || window.innerHeight;
            this.renderer.setPixelRatio(applied);
            this.renderer.setSize(w, h, false);
            this.syncParticlePixelRatio(applied);
            if (this.composer && this.useComposer) {
              this.composer.setPixelRatio(applied);
              this.composer.setSize(w, h);
              updateLightweightAoResolution(this.aoPass, w, h, applied);
            }
          }
          if (tierChanged) {
            this.autoTier = nextTier;
            this.applyAutoTier(false);
          }
        }
      }
    }

    if (this.photoMode) {
      this.updatePhotoCamera();
      this.camera.updateMatrixWorld();
      this.env.skyGroup.position.copy(this.camera.position);
      this.gasDiveMesh.position.copy(this.camera.position);
      this.gasCloudPuffs.position.copy(this.camera.position);
      this.atmoSkyMesh.position.copy(this.camera.position);
      if (this.renderer instanceof THREE.WebGLRenderer) {
        this.env.bakeIfNeeded(this.renderer);
      }
      this.keyLight.target.position.copy(this.shipLocalPos);
      this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, this.sunDistance);
      this.rimLight.target.position.copy(this.shipLocalPos);
      this.rimLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, -110);
      this.rimLight.position.y += 42;
      this.bellyFill.target.position.copy(this.shipLocalPos);
      this.bellyFill.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, -35);
      this.bellyFill.position.y -= 130;
      if (this.composer && this.useComposer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      this.scheduleNextFrame();
      return;
    }

    const t0 = performance.now();
    // Apply capped arcade hitstop slow-mo strictly outside hyperspace & pauses
    let simDt = dt;
    if (this.hyperspacePhase === 'idle' && this.hitstopRemainingSec > 0) {
      const hs = stepHitstopTimer(this.hitstopRemainingSec, dt);
      this.hitstopRemainingSec = hs.remainingSec;
      simDt = Math.max(0.001, dt * hs.timeScale);
    } else if (this.hyperspacePhase !== 'idle') {
      this.hitstopRemainingSec = 0;
    }
    this.lastDt = simDt;
    if (this.hyperspacePhase !== 'idle') {
      const hsDt = Math.min(1.2, Math.max(dt, rawDt));
      this.stepHyperspace(hsDt);
    } else {
      this.stepPhysics(simDt);
    }

    this.advanceSignal(simDt);
    this.updateCamera(dt);
    // CRITICAL: Refresh camera world/inverse matrices IMMEDIATELY so stepCombat AND emitReticleFrame project with exact same-frame matrices!
    this.camera.updateMatrixWorld();

    // Infinite sky, Milky Way, atmospheric dome & gas-giant immersion shell strictly follow camera position
    this.env.skyGroup.position.copy(this.camera.position);
    this.gasDiveMesh.position.copy(this.camera.position);
    this.gasCloudPuffs.position.copy(this.camera.position);
    this.atmoSkyMesh.position.copy(this.camera.position);

    // Bake equirectangular skybox once per galaxy offset before drawing scene
    if (this.renderer instanceof THREE.WebGLRenderer) {
      this.env.bakeIfNeeded(this.renderer);
    }
    const t1 = performance.now();

    // Update active star system (planets, moons, host star, neighbor stars) & dynamic sunlight
    this.updateSystemState();
    this.stepRemoteAllyVisuals(dt);
    const t2 = performance.now();

    this.stepCombat(simDt);
    this.stepFleetOps(simDt);
    const t3 = performance.now();

    // Push 60 FPS reticle/gimbal/lead-pip/brackets directly to canvas overlay (zero React lag, zero 1-frame camera lag)
    this.emitReticleFrame();

    this.keyLight.target.position.copy(this.shipLocalPos);
    this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, this.sunDistance);
    // Keep spectral rim light counter-opposed to active star relative to spacecraft
    this.rimLight.target.position.copy(this.shipLocalPos);
    this.rimLight.position
      .copy(this.shipLocalPos)
      .addScaledVector(this.currentSunDir, -110);
    this.rimLight.position.y += 42;
    this.bellyFill.target.position.copy(this.shipLocalPos);
    this.bellyFill.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, -35);
    this.bellyFill.position.y -= 130;

    if (this.renderer.info) {
      this.renderer.info.reset();
    }

    if (this.interior) {
      this.drawDeck(dt);
    } else if (this.composer && this.useComposer && !this.isSoftwareGl) {
      if (this.bloomPass) {
        const targetStrength =
          this.hyperspacePhase === 'tunnel'
            ? 0.30
            : this.hyperspacePhase === 'charge'
              ? 0.22
              : (0.145 + this.currentCruiseBlend * 0.058) * (0.76 + 0.24 * this.currentEclipseFactor) +
                this.reentryHeatLevel * 0.08;
        this.bloomPass.strength = THREE.MathUtils.damp(this.bloomPass.strength, targetStrength, 6, dt);
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    const t4 = performance.now();

    // Smooth per-phase CPU/GPU profiling for Options diagnostic readout
    this.emaPhysicsMs = this.emaPhysicsMs * 0.88 + (t1 - t0) * 0.12;
    this.emaPlanetsMs = this.emaPlanetsMs * 0.88 + (t2 - t1) * 0.12;
    this.emaCombatMs = this.emaCombatMs * 0.88 + (t3 - t2) * 0.12;
    this.emaRenderMs = this.emaRenderMs * 0.88 + (t4 - t3) * 0.12;
    this.perfFrames += 1;
    this.perfAccumMs += rawMs;
    if (this.perfAccumMs >= 500) {
      const fps = Math.round(Math.min(targetFps, (this.perfFrames * 1000) / Math.max(1, this.perfAccumMs)));
      const frameMs = Number((this.perfAccumMs / Math.max(1, this.perfFrames)).toFixed(1));
      const info = this.renderer.info;
      const topCandidates: Array<[string, number]> = [
        ['Rendu GPU', this.emaRenderMs],
        ['Planètes', this.emaPlanetsMs],
        ['Combat', this.emaCombatMs],
        ['Physique', this.emaPhysicsMs],
      ];
      topCandidates.sort((a, b) => b[1] - a[1]);
      this.lastPerfMetrics = {
        fps,
        frameMs,
        targetFps,
        drawCalls: info ? info.render.calls : 0,
        triangles: info ? info.render.triangles : 0,
        geometries: info ? info.memory.geometries : 0,
        textures: info ? info.memory.textures : 0,
        physicsMs: Number(this.emaPhysicsMs.toFixed(1)),
        planetsMs: Number(this.emaPlanetsMs.toFixed(1)),
        combatMs: Number(this.emaCombatMs.toFixed(1)),
        renderMs: Number(this.emaRenderMs.toFixed(1)),
        topCost: topCandidates[0][0],
        paused: false,
      };
      this.perfAccumMs = 0;
      this.perfFrames = 0;
    }

    if (!this.firstFrameEmitted && !this.graphicsLost && !this.renderer.getContext?.().isContextLost()) {
      this.firstFrameEmitted = true;
      if (this.firstFrameHandler) {
        const cb = this.firstFrameHandler;
        this.firstFrameHandler = null;
        requestAnimationFrame(() => cb());
      }
    }

    const isIdle = now - this.lastInputTime > 2400;
    const telemetryInterval = this.isMobile ? (isIdle ? 420 : 210) : isIdle ? 260 : 120;
    if (now - this.lastTelemetryTime > telemetryInterval) {
      this.publishTelemetry(false);
      this.lastTelemetryTime = now;
    }

    this.scheduleNextFrame();
  }

  private stepCombat(dt: number): void {
    if (!this.combatWorld || !this.camera) return;

    this.combatWorld.setSunDirection(this.currentSunDir);
    const fireLaser = this.xrSessionActive ? this.xrFlightInput.fireLaser :
      this.keys.has('KeyG') ||
      this.mouseFireLaser ||
      Boolean(this.touchInput.fireLaser) ||
      (this.xrSessionActive && this.xrFlightInput.fireLaser);
    const fireMissile = this.queuedMissileFire || (!this.xrSessionActive && Boolean(this.touchInput.fireMissile));
    if (fireLaser || fireMissile) this.lastShotTime = this.elapsed;
    this.queuedMissileFire = false;

    // Build PvP proxy list using pooled objects (zero per-frame Vector3 allocations)
    this.pvpTargetsScratch.length = 0;
    if (this.pvpEnabled) {
      let poolIdx = 0;
      for (let i = 0; i < this.remotePilots.length; i++) {
        const peer = this.remotePilots[i];
        if (!peer.sameSystem || !peer.pvpEnabled) continue;
        const vis = this.allyVisuals.get(peer.slot);
        const pos = vis && vis.initialized ? vis.smoothPos : this.allyTargetScratch;
        if (!vis || !vis.initialized) {
          this.getAllyRenderPos(peer, this.allyTargetScratch);
        }
        let proxy = this.pvpTargetPool[poolIdx];
        if (!proxy) {
          proxy = {
            slot: 0,
            callsign: '',
            pos: new THREE.Vector3(),
            vel: new THREE.Vector3(),
            radius: 14,
          };
          this.pvpTargetPool.push(proxy);
        }
        proxy.slot = peer.slot;
        proxy.callsign = peer.callsign;
        proxy.pos.copy(pos);
        proxy.vel.set(peer.fwdX * 30, peer.fwdY * 30, peer.fwdZ * 30);
        proxy.radius = 14;
        this.pvpTargetsScratch.push(proxy);
        poolIdx += 1;
      }
    }

    const friendlyCruiserUnit = this.fleetEscorts
      ?.getUnitsSummary()
      .find((u) => u.isCapital);

    this.lastCombatTelemetry = this.combatWorld.update({
      dt,
      shipPos: this.shipLocalPos,
      shipVel: this.shipVel,
      shipQuat: this.shipQuat,
      shipScale: this.shipMetrics.scale,
      weaponHardpoints: this.ship.weaponHardpoints,
      turretGroups: this.ship.turretGroups,
      hangarBayPoints: this.ship.hangarBayPoints,
      fighterBayCapacity: this.shipMetrics.fighterBayCapacity,
      blasterCaliber: this.shipMetrics.blasterCaliber,
      camera: this.camera,
      fireLaser,
      fireMissile,
      mineBeam: false,
      inHyperspace: this.hyperspacePhase !== 'idle',
      planetCtx: this.buildPlanetAtmoCtx(),
      pvpTargets: this.pvpTargetsScratch,
      friendlyCruiserPos: friendlyCruiserUnit ? friendlyCruiserUnit.pos : null,
      viewHeight: this.viewHeight,
    });
    const combatShake = this.combatWorld.consumeCameraShake();
    const reduceMotion =
      this.prefersReducedMotion || (this.xrSessionActive && this.vrComfortSettings.reduceMotionFx);
    if (combatShake > 0 && !reduceMotion) {
      this.weaponShake = Math.min(0.62, Math.max(this.weaponShake, combatShake));
    }
    const combatHitstop = this.combatWorld.consumeHitstop();
    if (combatHitstop > 0 && !reduceMotion && this.hyperspacePhase === 'idle') {
      this.hitstopRemainingSec = Math.max(this.hitstopRemainingSec, combatHitstop);
    }

    if (this.playerShieldRig) {
      const shieldVisible =
        !this.combatWorld.isDestroyed() &&
        this.hyperspacePhase === 'idle' &&
        this.cameraMode !== 'cockpit' &&
        !this.xrSessionActive;
      this.playerShieldRig.mesh.position.copy(this.shipLocalPos);
      this.playerShieldRig.mesh.quaternion.copy(this.shipQuat);
      this.playerShieldRig.update(
        dt,
        this.elapsed,
        this.combatWorld.getShieldRatio(),
        this.combatWorld.isPlayerShieldRegenerating(),
      );
      if (!shieldVisible) {
        this.playerShieldRig.mesh.visible = false;
      }
    }
  }

  private stepPhysics(dt: number): void {
    if (this.combatWorld?.isDestroyed()) {
      this.shipVel.multiplyScalar(Math.exp(-2.6 * dt));
      this.shipLocalPos.addScaledVector(this.shipVel, dt);
      return;
    }
    const keyFwd =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.charKeys.has('z') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.charKeys.has('s') ? 1 : 0);
    const keyRight =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.charKeys.has('d') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const keyUp =
      (this.keys.has('Space') ? 1 : 0) -
      (this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyC') ? 1 : 0);
    const keyRoll = (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);

    const xrFwd = this.xrSessionActive ? this.xrFlightInput.moveY : 0;
    const xrRight = this.xrSessionActive ? this.xrFlightInput.moveX : 0;
    const xrUp = this.xrSessionActive ? this.xrFlightInput.vertical : 0;
    const xrBrake = this.xrSessionActive && this.xrFlightInput.brake;
    const xrBoost = this.xrSessionActive && this.xrFlightInput.boost;
    const xrYaw = this.xrSessionActive ? this.xrFlightInput.yaw : 0;
    const xrPitch = this.xrSessionActive ? this.xrFlightInput.pitch : 0;

    const xr=this.xrSessionActive;
    const precision=xr && this.xrFlightInput.precision;
    const fwd = xr ? xrFwd : THREE.MathUtils.clamp(keyFwd + this.touchInput.moveY + xrFwd, -1, 1);
    const right = xr ? xrRight : THREE.MathUtils.clamp(keyRight + this.touchInput.moveX + xrRight, -1, 1);
    const up = xr ? xrUp : THREE.MathUtils.clamp(keyUp + this.touchInput.vertical + xrUp, -1, 1);
    const roll = xr ? 0 : THREE.MathUtils.clamp(keyRoll + this.touchInput.roll, -1, 1);

    const brake = xr ? xrBrake : (!!this.interior && !this.interior.simulation) || this.keys.has('KeyX') || this.touchInput.brake || xrBrake;
    this.brakeActive = brake;

    const shiftCruise = xr ? xrBoost && !precision :
      this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchInput.boost || xrBoost;
    const fastModeActive = (xr ? shiftCruise && fwd>.1 : this.speedMode === 'fast' || this.cruiseToggle || shiftCruise) && !brake;
    const cruiseActive = fastModeActive;

    let pYaw = 0;
    let pPitch = 0;
    if (!xr && !this.interior && this.pointerSteer && !this.isDragging) {
      const radius = Math.hypot(this.pointerNdcX, this.pointerNdcY);
      if (radius > 0.055) {
        const t = Math.min(1, (radius - 0.055) / 0.745);
        const gain = t * (0.52 + 0.48 * t * t) / radius;
        pYaw = -this.pointerNdcX * gain;
        pPitch = -this.pointerNdcY * gain;
      }
    }

    // Significantly calmer, progressive touch steering gain for surgical control
    const yawInput = xr ? xrYaw*(precision?.22:.72) : THREE.MathUtils.clamp(
      this.dragYawInput * 8.2 + pYaw * 0.78 + this.touchInput.steerYaw * 0.56 + (!this.interior && this.gyroEnabled ? this.gyroYaw * 0.72 : 0) + xrYaw * 0.92,
      -1.25,
      1.25,
    );
    const pitchInput = xr ? xrPitch*(precision?.20:.63) : THREE.MathUtils.clamp(
      this.dragPitchInput * 8.2 + pPitch * 0.72 + this.touchInput.steerPitch * 0.50 + (!this.interior && this.gyroEnabled ? this.gyroPitch * 0.68 : 0) + xrPitch * 0.88,
      -1.25,
      1.25,
    );
    this.dragYawInput = THREE.MathUtils.damp(this.dragYawInput, 0, 19, dt);
    this.dragPitchInput = THREE.MathUtils.damp(this.dragPitchInput, 0, 19, dt);

    const anyInput =
      Math.abs(fwd) > 0.02 ||
      Math.abs(right) > 0.02 ||
      Math.abs(up) > 0.02 ||
      Math.abs(roll) > 0.02 ||
      brake ||
      shiftCruise ||
      Math.abs(yawInput) > 0.04 ||
      Math.abs(pitchInput) > 0.04;
    if (anyInput) this.markActive();

    this.currentCruiseBlend = THREE.MathUtils.damp(
      this.currentCruiseBlend,
      fastModeActive && (Math.abs(fwd) > 0.05 || Math.abs(right) > 0.05 || this.autoCruiseToTargetActive || shiftCruise) ? 1 : 0,
      fastModeActive ? 1.55 : 3.0,
      dt,
    );

    if(xr && (brake || Math.abs(yawInput)>.05 || Math.abs(pitchInput)>.05 || this.xrFlightInput.snapTurnRad)){
      this.autoAlignActive=this.autoCruiseToTargetActive=false;
      if(this.autoPursuitActive)this.combatWorld?.setAutoPursuitActive(false);
      this.autoPursuitActive=false;
    }
    // Manual steering or braking immediately releases auto-align / auto-cruise
    if ((Math.abs(yawInput) > 0.08 || Math.abs(pitchInput) > 0.08) && (this.autoAlignActive || this.autoCruiseToTargetActive)) {
      this.autoAlignActive = false;
      this.autoCruiseToTargetActive = false;
      this.approachBraking = false;
    }
    if ((brake || Math.abs(fwd) > 0.18) && this.autoCruiseToTargetActive) {
      this.autoCruiseToTargetActive = false;
      this.approachBraking = false;
    }

    let autoCruiseFwd = 0;
    let autoCruiseCap = Infinity;
    let approachActiveVelocityControl = false;
    let approachTargetSpeed = 0;
    let approachShouldBrake = false;
    this.approachBraking = false;
    this.approachEtaSec = null;

    if (this.autoAlignActive || this.autoCruiseToTargetActive) {
      const ally = this.resolveSelectedAlly();
      const target = ally ? null : this.resolveSelectedTarget();
      const tacticalInfo =
        !ally && !target && this.selectedTargetId
          ? this.combatWorld?.findTargetPosition(this.selectedTargetId, this.tacticalTargetPosScratch) ?? null
          : null;
      let hasPoint = false;
      let targetDistMeters = 0;

      if (ally && ally.sameSystem) {
        targetDistMeters = this.getAllyRenderPos(ally, _alignDirScratch);
        const vis = this.allyVisuals.get(ally.slot);
        if (vis && vis.initialized) {
          _alignDirScratch.copy(vis.smoothPos);
        }
        _alignDirScratch.sub(this.shipLocalPos);
        hasPoint = true;
      } else if (target) {
        _alignDirScratch.copy(target.renderPos).sub(this.shipLocalPos);
        targetDistMeters = target.realDist;
        hasPoint = true;
      } else if (tacticalInfo) {
        _alignDirScratch.copy(this.tacticalTargetPosScratch).sub(this.shipLocalPos);
        targetDistMeters = _alignDirScratch.length();
        hasPoint = true;
      }

      if (!hasPoint) {
        this.autoAlignActive = false;
        this.autoCruiseToTargetActive = false;
        this.approachBraking = false;
      } else if (_alignDirScratch.lengthSq() > 1e-4) {
        _alignDirScratch.normalize();
        // Preserve ship's current up direction where possible to avoid jarring barrel rolls
        _alignUpScratch.set(0, 1, 0).applyQuaternion(this.shipQuat);
        if (Math.abs(_alignUpScratch.dot(_alignDirScratch)) > 0.94) {
          _alignUpScratch.set(0, 0, 1).applyQuaternion(this.shipQuat);
        }
        _alignRightScratch.crossVectors(_alignDirScratch, _alignUpScratch).normalize();
        _alignOrthoUpScratch.crossVectors(_alignRightScratch, _alignDirScratch).normalize();
        _alignNegFwdScratch.copy(_alignDirScratch).negate();
        _alignMatScratch.makeBasis(
          _alignRightScratch,
          _alignOrthoUpScratch,
          _alignNegFwdScratch,
        );
        _alignQuatScratch.setFromRotationMatrix(_alignMatScratch);
        const alignSlerpRate = this.autoCruiseToTargetActive ? 5.6 : 3.8;
        this.shipQuat.slerp(_alignQuatScratch, 1 - Math.exp(-alignSlerpRate * dt)).normalize();
        this.angVel.x = THREE.MathUtils.damp(this.angVel.x, 0, 10, dt);
        this.angVel.y = THREE.MathUtils.damp(this.angVel.y, 0, 10, dt);
        this.angVel.z = THREE.MathUtils.damp(this.angVel.z, 0, 10, dt);

        if (this.autoCruiseToTargetActive) {
          this.approachElapsedSec += dt;
          const safeStop = ally
            ? 110
            : tacticalInfo
              ? 180
              : target?.kind === 'star'
                ? Math.max(target.radius * 2.5, 450_000)
                : Math.max((target?.radius ?? 25_000) * 2.1, 65_000);
          const arrivalTol = ally ? 25 : tacticalInfo ? 40 : Math.max(2_500, safeStop * 0.045);
          const stopSpeedTol = ally || tacticalInfo ? 22 : 140;
          const remDist = Math.max(0, targetDistMeters - safeStop);
          const curSpeed = this.shipVel.length();

          if (remDist <= arrivalTol) {
            // Final braking envelope at arrival so the ship settles cleanly in orbit/formation
            approachActiveVelocityControl = true;
            approachShouldBrake = true;
            approachTargetSpeed = 0;
            this.approachBraking = true;
            this.approachEtaSec = curSpeed > stopSpeedTol ? Math.max(0.6, Math.min(4, curSpeed / Math.max(1, curSpeed * 0.55))) : 0;
            if (curSpeed <= stopSpeedTol) {
              this.autoCruiseToTargetActive = false;
              this.autoAlignActive = false;
              this.approachBraking = false;
              this.approachEtaSec = null;
            }
          } else {
            // Distance-adaptive approach speed: scales across meters, km, AU, and light-years
            // At 8 AU (~1.2e12 m), cruises at ~6+ AU/s and smoothly brakes down into orbit!
            _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
            const alignDot = _vecForward.dot(_alignDirScratch);
            const alignFactor = THREE.MathUtils.clamp((alignDot - 0.55) / 0.42, 0.04, 1);
            const rampT = THREE.MathUtils.clamp(this.approachElapsedSec / 1.45, 0.05, 1);
            const rampEase = rampT * rampT * (3 - 2 * rampT);

            const glideRate = remDist > 1e8 ? 0.86 : remDist > 1e5 ? 0.78 : 0.68;
            const brakeEnvelopeSpeed = Math.max(
              ally || tacticalInfo ? 18 : 160,
              remDist * glideRate,
            );
            approachTargetSpeed = brakeEnvelopeSpeed * rampEase * alignFactor;
            approachActiveVelocityControl = true;
            autoCruiseFwd = 1;

            // Show braking state when speed is actively tapering down toward arrival
            if (curSpeed > brakeEnvelopeSpeed * 1.02 || (rampT >= 0.98 && remDist < safeStop * 3.5)) {
              this.approachBraking = true;
            }

            // Smooth, realistic countdown matching the exponential deceleration curve + arrival tail
            const glideSec = Math.log(Math.max(1.03, remDist / Math.max(1, arrivalTol))) / glideRate;
            const startupPad = Math.max(0, 1.35 - this.approachElapsedSec);
            this.approachEtaSec = Math.max(1, glideSec + startupPad + 1.1);
          }
        } else if (this.shipQuat.angleTo(_alignQuatScratch) < 0.015 && !ally && !tacticalInfo) {
          this.autoAlignActive = false;
        }
      }
    } else if (
      this.autoPursuitActive &&
      Math.abs(yawInput) <= 0.08 &&
      Math.abs(pitchInput) <= 0.08 &&
      this.combatWorld
    ) {
      const pursuitTarget = this.combatWorld.getBestPursuitTarget(
        this.shipLocalPos,
        this.pursuitPosScratch,
        this.pursuitVelScratch,
      );
      if (pursuitTarget) {
        const dist = this.pursuitPosScratch.distanceTo(this.shipLocalPos);
        const leadT = THREE.MathUtils.clamp(dist / 2450, 0, 0.38);
        _alignDirScratch
          .copy(this.pursuitPosScratch)
          .addScaledVector(this.pursuitVelScratch, leadT)
          .sub(this.shipLocalPos);

        if (_alignDirScratch.lengthSq() > 1e-4) {
          _alignDirScratch.normalize();
          _alignUpScratch.set(0, 1, 0).applyQuaternion(this.shipQuat);
          if (Math.abs(_alignUpScratch.dot(_alignDirScratch)) > 0.94) {
            _alignUpScratch.set(0, 0, 1).applyQuaternion(this.shipQuat);
          }
          _alignRightScratch.crossVectors(_alignDirScratch, _alignUpScratch).normalize();
          _alignOrthoUpScratch.crossVectors(_alignRightScratch, _alignDirScratch).normalize();
          // Gentle organic tracking wander so auto-pursuit lags and can miss evasive targets
          _alignDirScratch
            .addScaledVector(_alignRightScratch, Math.sin(this.elapsed * 1.85) * 0.024)
            .addScaledVector(_alignOrthoUpScratch, Math.cos(this.elapsed * 1.42) * 0.018)
            .normalize();
          _alignRightScratch.crossVectors(_alignDirScratch, _alignUpScratch).normalize();
          _alignOrthoUpScratch.crossVectors(_alignRightScratch, _alignDirScratch).normalize();
          _alignNegFwdScratch.copy(_alignDirScratch).negate();
          _alignMatScratch.makeBasis(
            _alignRightScratch,
            _alignOrthoUpScratch,
            _alignNegFwdScratch,
          );
          _alignQuatScratch.setFromRotationMatrix(_alignMatScratch);
          this.shipQuat.slerp(_alignQuatScratch, 1 - Math.exp(-1.55 * dt)).normalize();
          this.angVel.x = THREE.MathUtils.damp(this.angVel.x, 0, 7.5, dt);
          this.angVel.y = THREE.MathUtils.damp(this.angVel.y, 0, 7.5, dt);
          this.angVel.z = THREE.MathUtils.damp(this.angVel.z, 0, 7.5, dt);
        }

        // Smooth combat engagement speed matching when pilot isn't manually overriding throttle
        if (!brake && Math.abs(fwd) < 0.08) {
          const targetSpeed = this.pursuitVelScratch.length();
          if (dist > 480) {
            autoCruiseFwd = 1;
            autoCruiseCap = Math.min(360, Math.max(130, (dist - 240) * 0.65));
          } else if (dist > 250) {
            autoCruiseFwd = 1;
            autoCruiseCap = Math.max(72, Math.min(185, targetSpeed + 28));
          } else {
            autoCruiseCap = Math.max(46, targetSpeed * 0.82);
          }
        }
      } else {
        // No hostile left nearby — disengage pursuit cleanly
        this.autoPursuitActive = false;
        this.combatWorld.setAutoPursuitActive(false);
      }
    } else {
      // 1. Crisp, responsive angular steering with tight stop damping (scaled by ship upgrades & cockpit state)
      const subTurnMult = this.combatWorld?.getSubsystemEffects().turnMult ?? 1;
      const pwrTurnMult = this.combatWorld?.getPowerEngineMultipliers().turnMult ?? 1;
      const angRate = (cruiseActive ? 0.98 : 1.48) * this.shipStats.turnMult * subTurnMult * pwrTurnMult;
      const rollRate = 1.32 * this.shipStats.turnMult * subTurnMult * pwrTurnMult;
      const pitchLambda = Math.abs(pitchInput) < 0.02 ? (xr?24:12.5) : 10.5;
      const yawLambda = Math.abs(yawInput) < 0.02 ? (xr?24:12.5) : 10.5;
      this.angVel.x = THREE.MathUtils.damp(this.angVel.x, pitchInput * angRate, pitchLambda, dt);
      this.angVel.y = THREE.MathUtils.damp(this.angVel.y, yawInput * angRate, yawLambda, dt);
      this.angVel.z = THREE.MathUtils.damp(this.angVel.z, xr ? 0 : roll * rollRate - yawInput * 0.14, 7.6, dt);

      _eulerDelta.set(this.angVel.x * dt, this.angVel.y * dt, this.angVel.z * dt, 'YXZ');
      _quatDelta.setFromEuler(_eulerDelta);
      this.shipQuat.multiply(_quatDelta).normalize();

      // Gentle planetary horizon auto-leveling when flying low in assisted mode
      if (
        !xr && this.flightAssist &&
        Math.abs(roll) < 0.02 &&
        this.closestBody &&
        this.closestBody.params.biome !== 'gas-giant' &&
        this.closestSurfaceDist < this.closestBody.params.radius * 0.35
      ) {
        diffMeters(this.closestBody.coords, this.floatingOrigin, _tmpDiff);
        _horizonNormalScratch.set(
          this.shipLocalPos.x - _tmpDiff.x,
          this.shipLocalPos.y - _tmpDiff.y,
          this.shipLocalPos.z - _tmpDiff.z,
        );
        if (_horizonNormalScratch.lengthSq() > 1) {
          _horizonNormalScratch.normalize();
          _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
          // Only gently level when looking near the horizon (not diving vertically!)
          if (Math.abs(_vecForward.dot(_horizonNormalScratch)) < 0.65) {
            _horizonRightScratch.crossVectors(_vecForward, _horizonNormalScratch).normalize();
            _horizonUpScratch.crossVectors(_horizonRightScratch, _vecForward).normalize();
            _alignNegFwdScratch.copy(_vecForward).negate();
            _horizonMatScratch.makeBasis(
              _horizonRightScratch,
              _horizonUpScratch,
              _alignNegFwdScratch,
            );
            _horizonQuatScratch.setFromRotationMatrix(_horizonMatScratch);
            this.shipQuat.slerp(_horizonQuatScratch, 1 - Math.exp(-1.1 * dt)).normalize();
          }
        }
      }
    }

    // 2. Gravity-well-adaptive interplanetary cruise + swept proximity braking (zero tunneling)
    _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
    _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
    _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);

    // Scan every body in the system for direct INWARD collision-corridor braking (never clamp outward or tangential escape!)
    let minSolidApproach = Infinity;
    let minAnySurfDist = Math.max(0, this.closestSurfaceDist);
    let escapingClosestPlanet = false;
    const velSq = this.shipVel.lengthSq();
    const lookAheadT = Math.max(dt * 4.5, 0.14);

    for (let i = 0; i < this.systemManager.planets.length; i++) {
      const p = this.systemManager.planets[i];
      diffMeters(p.coords, this.floatingOrigin, _tmpDiff);
      const rx = this.shipLocalPos.x - _tmpDiff.x;
      const ry = this.shipLocalPos.y - _tmpDiff.y;
      const rz = this.shipLocalPos.z - _tmpDiff.z;
      const centerDist = Math.hypot(rx, ry, rz);
      const bodyR = p.params.radius;
      // Use true sampled terrain altitude for the closest body so ocean/valley flight isn't falsely treated as 0m altitude
      const directSurf =
        p === this.closestBody
          ? Math.max(0, this.closestSurfaceDist)
          : Math.max(0, centerDist - bodyR);
      if (directSurf < minAnySurfDist) minAnySurfDist = directSurf;

      const invDist = centerDist > 1 ? 1 / centerDist : 0;
      const radialSpeed = (rx * this.shipVel.x + ry * this.shipVel.y + rz * this.shipVel.z) * invDist;
      const fwdRadial = (rx * _vecForward.x + ry * _vecForward.y + rz * _vecForward.z) * invDist;

      if (p === this.closestBody && (radialSpeed > 15 || (fwdRadial > 0.22 && (cruiseActive || fwd > 0.1)))) {
        escapingClosestPlanet = true;
      }

      // Only brake when ACTUALLY closing in toward the body (radialSpeed < 0), never when flying away or tangentially
      let headingIntoCorridor = directSurf < 450 && radialSpeed < -8;
      let corridorSurf = directSurf;
      if (velSq > 1 && radialSpeed < -18) {
        const vx = this.shipVel.x * lookAheadT;
        const vy = this.shipVel.y * lookAheadT;
        const vz = this.shipVel.z * lookAheadT;
        const segLenSq = vx * vx + vy * vy + vz * vz;
        const negDot = -(rx * vx + ry * vy + rz * vz);
        if (negDot > 0 && segLenSq > 1e-6) {
          const tProj = THREE.MathUtils.clamp(negDot / segLenSq, 0, 1);
          const rayDist = Math.hypot(rx + vx * tProj, ry + vy * tProj, rz + vz * tProj);
          if (rayDist < bodyR * 1.35) {
            headingIntoCorridor = true;
            corridorSurf = Math.min(corridorSurf, Math.max(0, rayDist - bodyR));
          }
        }
      }

      if (headingIntoCorridor) {
        if (p.params.biome !== 'gas-giant') {
          if (corridorSurf < minSolidApproach) minSolidApproach = corridorSurf;
        } else if (directSurf > 0 && directSurf < minSolidApproach) {
          minSolidApproach = directSurf;
        }
      }
    }

    // Also include host star corona perimeter in swept safety braking ONLY when heading inward toward it
    const hostStar = this.systemManager.currentSpec.star;
    diffMeters(hostStar.coords, this.floatingOrigin, _tmpDiff);
    {
      const rx = this.shipLocalPos.x - _tmpDiff.x;
      const ry = this.shipLocalPos.y - _tmpDiff.y;
      const rz = this.shipLocalPos.z - _tmpDiff.z;
      const starDist = Math.hypot(rx, ry, rz);
      const starMargin = hostStar.radius * 1.42;
      const directStarSurf = Math.max(0, starDist - starMargin);
      const starRadialSpeed =
        starDist > 1 ? (rx * this.shipVel.x + ry * this.shipVel.y + rz * this.shipVel.z) / starDist : 0;
      let starHeading = directStarSurf < hostStar.radius * 0.12 && starRadialSpeed < -10;
      let starSurf = directStarSurf;
      if (velSq > 1 && starRadialSpeed < -25) {
        const vx = this.shipVel.x * lookAheadT;
        const vy = this.shipVel.y * lookAheadT;
        const vz = this.shipVel.z * lookAheadT;
        const segLenSq = vx * vx + vy * vy + vz * vz;
        const negDot = -(rx * vx + ry * vy + rz * vz);
        if (negDot > 0 && segLenSq > 1e-6) {
          const tProj = THREE.MathUtils.clamp(negDot / segLenSq, 0, 1);
          const rayDist = Math.hypot(rx + vx * tProj, ry + vy * tProj, rz + vz * tProj);
          if (rayDist < hostStar.radius * 1.9) {
            starHeading = true;
            starSurf = Math.min(starSurf, Math.max(0, rayDist - starMargin));
          }
        }
      }
      if (starHeading && starSurf < minSolidApproach) minSolidApproach = starSurf;
    }

    // 2b. Scan proximity to other players & active combat hostiles for smooth, controllable flight
    let minAllyDist = Infinity;
    for (const vis of this.allyVisuals.values()) {
      if (!vis.initialized) continue;
      const d = vis.smoothPos.distanceTo(this.shipLocalPos);
      if (d < minAllyDist) minAllyDist = d;
    }
    let minEnemyDist = Infinity;
    if (this.combatWorld) {
      const nearestHostile = this.combatWorld.getBestPursuitTarget(
        this.shipLocalPos,
        this.pursuitPosScratch,
        this.pursuitVelScratch,
      );
      if (nearestHostile) {
        minEnemyDist = nearestHostile.dist;
      }
    }

    let proximityAccelMult = 1.0;
    let proximitySpeedCap = Infinity;
    if (minAllyDist < 1400) {
      this.nearEntityMode = 'player';
      const t = THREE.MathUtils.clamp((minAllyDist - 180) / 1220, 0, 1);
      proximityAccelMult = THREE.MathUtils.lerp(0.24, 0.62, t);
      proximitySpeedCap = cruiseActive ? Infinity : THREE.MathUtils.lerp(85, 480, t);
    } else if (minEnemyDist < 8000) {
      this.nearEntityMode = 'combat';
      const t = THREE.MathUtils.clamp((minEnemyDist - 220) / 1380, 0, 1);
      proximityAccelMult = THREE.MathUtils.lerp(0.72, 1.0, t);
      proximitySpeedCap = cruiseActive ? Infinity : THREE.MathUtils.lerp(260, 480, t);
    } else {
      this.nearEntityMode = 'none';
    }

    // 2c. Automatic destination slowdown during manual flight when heading toward the selected target
    let destApproachCap = Infinity;
    const preSpeed = this.shipVel.length();
    if (!this.autoCruiseToTargetActive && preSpeed > 25 && this.selectedTargetId) {
      const selAlly = this.resolveSelectedAlly();
      const selTarget = selAlly ? null : this.resolveSelectedTarget();
      const selTactical =
        !selAlly && !selTarget
          ? this.combatWorld?.findTargetPosition(this.selectedTargetId, this.tacticalTargetPosScratch) ?? null
          : null;

      let dDist = 0;
      let hasDest = false;
      let destKind: 'ally' | 'tactical' | 'celestial' = 'celestial';
      let destRadius = 0;

      if (selAlly && selAlly.sameSystem) {
        const vis = this.allyVisuals.get(selAlly.slot);
        if (vis && vis.initialized) {
          _alignDirScratch.copy(vis.smoothPos);
        } else {
          this.getAllyRenderPos(selAlly, _alignDirScratch);
        }
        _alignDirScratch.sub(this.shipLocalPos);
        dDist = _alignDirScratch.length();
        destKind = 'ally';
        hasDest = dDist > 1;
      } else if (selTactical) {
        _alignDirScratch.copy(this.tacticalTargetPosScratch).sub(this.shipLocalPos);
        dDist = _alignDirScratch.length();
        destKind = 'tactical';
        hasDest = dDist > 1;
      } else if (selTarget) {
        _alignDirScratch.copy(selTarget.renderPos).sub(this.shipLocalPos);
        dDist = selTarget.realDist;
        destRadius = selTarget.radius;
        destKind = 'celestial';
        hasDest = _alignDirScratch.lengthSq() > 1;
      }

      if (hasDest) {
        _alignDirScratch.normalize();
        const velDotDest =
          (this.shipVel.x * _alignDirScratch.x +
            this.shipVel.y * _alignDirScratch.y +
            this.shipVel.z * _alignDirScratch.z) /
          preSpeed;
        if (velDotDest > 0.42) {
          if (destKind === 'ally' && dDist < 2400) {
            destApproachCap = Math.max(22, (dDist - 105) * 0.42);
          } else if (destKind === 'tactical' && dDist < 1800) {
            destApproachCap = Math.max(48, (dDist - 140) * 0.48);
          } else if (destKind === 'celestial' && velDotDest > 0.72) {
            const safeStop = Math.max(destRadius * 1.25, 12_000);
            const slowZone = Math.max(destRadius * 9.0, 260_000);
            if (dDist < slowZone && dDist > destRadius * 1.02) {
              const frac = THREE.MathUtils.clamp((dDist - safeStop) / Math.max(1, slowZone - safeStop), 0, 1);
              destApproachCap = Math.max(320, THREE.MathUtils.lerp(320, Math.max(4500, dDist * 0.65), frac * frac));
            }
          }
        }
      }
    }

    const SLOW_MODE_MAX_SPEED = 1_000; // Exactly 1 km/s max at full stick in "Lent" mode
    const SAFE_FINITE_SPEED_GUARD = 1e19; // Numerical safety only — no practical limit in "Rapide"

    const inActiveCombat = Boolean(this.combatWorld?.isInCombat());
    const combatFleeActive = Boolean(this.combatWorld?.isFleeActive());
    const analogMoveActive = (xr ? !this.autoPursuitActive : Boolean(this.touchInput.analogMove)) && !approachActiveVelocityControl && autoCruiseFwd === 0;
    const stickNorm=xr ? Math.hypot(right,fwd,up) : Math.hypot(this.touchInput.moveX,this.touchInput.moveY);
    const stickMoveMag = analogMoveActive ? Math.min(1,stickNorm) : 0;

    // Sustained fast-travel ramp when pushing in "Rapide" mode (joystick or keyboard W/Shift)
    const fastDriveInput = fastModeActive && !inActiveCombat && !this.inGasGiant
      ? analogMoveActive
        ? stickMoveMag > 0.42
          ? (stickMoveMag - 0.42) / 0.58
          : 0
        : fwd > 0.1 || shiftCruise
          ? Math.max(fwd, shiftCruise ? 1 : 0)
          : 0
      : 0;

    if (fastDriveInput > 0.02) {
      this.fastThrustHoldSec = Math.min(48, this.fastThrustHoldSec + dt * (0.45 + 0.95 * fastDriveInput));
      this.continuousThrustSec = Math.min(34, this.fastThrustHoldSec);
    } else if (!fastModeActive || brake || fwd < -0.1) {
      this.fastThrustHoldSec = Math.max(0, this.fastThrustHoldSec - dt * 18);
      this.continuousThrustSec = Math.max(0, this.continuousThrustSec - dt * 24);
    } else {
      this.fastThrustHoldSec = Math.max(0, this.fastThrustHoldSec - dt * 6);
      this.continuousThrustSec = Math.max(0, this.continuousThrustSec - dt * 9);
    }

    // Progressive left-stick curve for "Lent" mode: calm near center, strictly 1 000 m/s (1 km/s) at full stick
    const stickSlowSpeedFromMag = (m: number): number => {
      if (m <= 0.001) return 0;
      if (m <= 0.35) {
        return Math.pow(m / 0.35, 2.2) * 38;
      }
      if (m <= 0.72) {
        return 38 * Math.exp(Math.log(240 / 38) * ((m - 0.35) / 0.37));
      }
      return 240 * Math.exp(Math.log(SLOW_MODE_MAX_SPEED / 240) * ((m - 0.72) / 0.28));
    };

    // Progressive unbounded speed curve for "Rapide" mode (long journeys, no practical speed cap)
    const stickFastSpeedFromMag = (m: number): number => {
      if (m <= 0.001) return 0;
      let base: number;
      if (m <= 0.30) {
        base = Math.pow(m / 0.30, 2.0) * 600;
      } else if (m <= 0.65) {
        base = 600 * Math.exp(Math.log(35_000 / 600) * ((m - 0.30) / 0.35));
      } else {
        base = 35_000 * Math.exp(Math.log(650_000 / 35_000) * ((m - 0.65) / 0.35));
      }
      // Continuous unbounded exponential climb while holding > 42% stick deflection
      const rampBoost = this.fastThrustHoldSec > 0 ? Math.exp(this.fastThrustHoldSec * 0.88) : 1;
      return Math.min(SAFE_FINITE_SPEED_GUARD, base * rampBoost);
    };

    const subFxFlight = this.combatWorld?.getSubsystemEffects();
    const pwrThrustMult = this.combatWorld?.getPowerEngineMultipliers().thrustMult ?? 1;
    const subThrustMult = this.combatWorld?.isDisabledCruiser()
      ? 0
      : (subFxFlight?.thrustMult ?? 1) * pwrThrustMult;
    const subSpeedMult = this.combatWorld?.isDisabledCruiser()
      ? 0
      : (subFxFlight?.maxSpeedMult ?? 1);

    const combatCap = inActiveCombat ? (combatFleeActive ? 620 : 480) : Infinity;
    const slowFlightCap = Math.min(
      SLOW_MODE_MAX_SPEED,
      this.inGasGiant ? 850 : Infinity,
      proximitySpeedCap,
      combatCap,
    ) * subSpeedMult;

    const safeApproachCap = minSolidApproach < Infinity ? Math.max(220, minSolidApproach * 0.55) : Infinity;
    const combinedApproachCap = Math.min(safeApproachCap, destApproachCap);

    // Keyboard "Rapide" envelope: progressive, no practical ceiling when flying clear of collision corridors
    const keyboardFastTargetSpeed = Math.min(
      SAFE_FINITE_SPEED_GUARD,
      900 * Math.exp(this.fastThrustHoldSec * 0.92) * Math.max(0.4, this.throttleLimit),
    ) * subSpeedMult;
    const maxSpeed = fastModeActive && !inActiveCombat
      ? Math.min(
          SAFE_FINITE_SPEED_GUARD,
          this.inGasGiant ? (escapingClosestPlanet ? 7_500 : 4_200) : SAFE_FINITE_SPEED_GUARD,
          safeApproachCap,
          autoCruiseCap,
          keyboardFastTargetSpeed,
        )
      : Math.min(
          slowFlightCap,
          autoCruiseCap,
          combinedApproachCap,
        );

    const effectiveFwd = (autoCruiseFwd > 0 || (shiftCruise && !analogMoveActive)) && fwd === 0 ? 1 : fwd;
    const velAlongFwd =
      this.shipVel.x * _vecForward.x + this.shipVel.y * _vecForward.y + this.shipVel.z * _vecForward.z;
    const stickRetroBrake = fwd < -0.22 && velAlongFwd > 140;

    if (brake) {
      this.autoSlowdownActive = false;
      const curSpd = this.shipVel.length();
      // High-speed progressive braking: drops rapidly from AU/s or c down to a crisp stop
      let brakeLambda = 7.5;
      if (curSpd > 100_000) {
        const hi = Math.min(1, (Math.log10(curSpd) - 5) / 6);
        brakeLambda = THREE.MathUtils.lerp(11.5, 20.0, hi);
      } else if (curSpd > 400) {
        const mid = Math.min(1, (Math.log10(curSpd) - 2.6) / 2.4);
        brakeLambda = THREE.MathUtils.lerp(7.5, 11.5, mid);
      }
      this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, brakeLambda, dt);
      this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, brakeLambda, dt);
      this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, brakeLambda, dt);
      if (this.shipVel.lengthSq() < 1.44) {
        this.shipVel.set(0, 0, 0);
      }
    } else if (approachActiveVelocityControl) {
      // Dedicated distance-adaptive Approach controller (works cleanly from meters to 8+ AU and brakes smoothly on arrival)
      if (approachShouldBrake) {
        const curSpd = this.shipVel.length();
        const stopLambda = curSpd > 10_000 ? 10.5 : 6.2;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, stopLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, stopLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, stopLambda, dt);
        if (this.shipVel.lengthSq() < 4) this.shipVel.set(0, 0, 0);
        this.autoSlowdownActive = true;
      } else {
        const desiredSpd = Math.min(
          SAFE_FINITE_SPEED_GUARD,
          safeApproachCap < Infinity ? Math.min(approachTargetSpeed, safeApproachCap * 1.15) : approachTargetSpeed,
        );
        _vecWish.copy(_alignDirScratch).multiplyScalar(desiredSpd);
        const curSpd = this.shipVel.length();
        const isBrakingNow = curSpd > desiredSpd * 1.04;
        const lambda = isBrakingNow ? 5.6 : 2.8;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, _vecWish.x, lambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, _vecWish.y, lambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, _vecWish.z, lambda, dt);
        this.autoSlowdownActive = isBrakingNow || this.approachBraking;
      }
    } else if (analogMoveActive && (xr || (keyFwd === 0 && keyRight === 0 && keyUp === 0))) {
      // Progressive, calm joystick velocity control: "Lent" <= 1 km/s max, "Rapide" unbounded
      const rawStickSpeed = xr && fastModeActive && !inActiveCombat ? keyboardFastTargetSpeed*stickMoveMag : fastModeActive && !inActiveCombat
        ? stickFastSpeedFromMag(stickMoveMag)
        : stickSlowSpeedFromMag(stickMoveMag);
      const stickCap = fastModeActive && !inActiveCombat
        ? Math.min(
            SAFE_FINITE_SPEED_GUARD,
            this.inGasGiant ? (escapingClosestPlanet ? 7_500 : 4_200) : SAFE_FINITE_SPEED_GUARD,
            safeApproachCap,
          )
        : slowFlightCap;
      const targetStickSpeed = Math.min(precision ? 35*stickMoveMag : rawStickSpeed, stickCap,xr ? maxSpeed : Infinity);

      if (stickMoveMag > 0.001) {
        const invMag = 1 / Math.max(0.0001,stickNorm);
        const nx = (xr?right:this.touchInput.moveX) * invMag;
        const ny = (xr?fwd:this.touchInput.moveY) * invMag;
        _vecWish.set(0, 0, 0);
        _vecWish.addScaledVector(_vecForward, ny * targetStickSpeed);
        _vecWish.addScaledVector(_vecRight, nx * targetStickSpeed);
        if(xr)_vecWish.addScaledVector(_vecUp,up*invMag*targetStickSpeed);

        const curSpeed = this.shipVel.length();
        const isSlowing = targetStickSpeed < curSpeed * 0.95 || stickRetroBrake;
        const baseLambda = isSlowing
          ? curSpeed > 50_000
            ? 7.5
            : 3.6
          : fastModeActive
            ? 2.25
            : targetStickSpeed <= 45
              ? 1.55
              : targetStickSpeed <= 260
                ? 1.45
                : 1.35;
        const dampRate = baseLambda * this.shipStats.accelMult * subThrustMult * (isSlowing || fastModeActive ? 1.0 : proximityAccelMult);
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, _vecWish.x, dampRate, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, _vecWish.y, dampRate, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, _vecWish.z, dampRate, dt);
      } else if (this.flightAssist) {
        const stopLambda = xr ? 4.8 : preSpeed > 50_000 ? 4.4 : 1.45;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, stopLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, stopLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, stopLambda, dt);
        if (this.shipVel.lengthSq() < 0.25) {
          this.shipVel.set(0, 0, 0);
        }
      }

      const postSpeed = this.shipVel.length();
      if (postSpeed > stickCap) {
        const decelLambda = postSpeed > safeApproachCap * 1.15 ? 16.0 : 7.5;
        const nextSpd = THREE.MathUtils.damp(postSpeed, stickCap, decelLambda, dt);
        this.shipVel.multiplyScalar(nextSpd / postSpeed);
        this.autoSlowdownActive = safeApproachCap < Infinity && postSpeed > safeApproachCap * 1.02;
      } else {
        this.autoSlowdownActive = false;
      }
    } else {
      const maneuverAccel =
        (fastModeActive ? 140 : 95) * this.throttleLimit * this.shipStats.accelMult * subThrustMult * proximityAccelMult;
      const dynamicAccel = Math.max(maneuverAccel, maxSpeed * 1.15);
      const thrustAccel = fastModeActive && !inActiveCombat ? dynamicAccel : maneuverAccel;
      const strafeAccel =
        60 * this.throttleLimit * this.shipStats.accelMult * subThrustMult * proximityAccelMult;

      _vecWish.set(0, 0, 0);
      _vecWish.addScaledVector(_vecForward, effectiveFwd * thrustAccel);
      _vecWish.addScaledVector(_vecRight, right * strafeAccel);
      _vecWish.addScaledVector(_vecUp, up * strafeAccel);

      if (stickRetroBrake) {
        const retroLambda = preSpeed > 50_000 ? 11.0 : 5.5;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, retroLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, retroLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, retroLambda, dt);
      } else {
        this.shipVel.addScaledVector(_vecWish, dt);
      }

      // Subtle local planetary gravity pull in low orbit (non-fast, tactile orbital weight)
      if (
        !fastModeActive &&
        this.closestBody &&
        this.closestBody.params.biome !== 'gas-giant' &&
        this.localGravityG > 0.08 &&
        this.closestSurfaceDist < this.closestBody.params.radius * 0.65
      ) {
        diffMeters(this.closestBody.coords, this.floatingOrigin, _tmpDiff);
        const gx = _tmpDiff.x - this.shipLocalPos.x;
        const gy = _tmpDiff.y - this.shipLocalPos.y;
        const gz = _tmpDiff.z - this.shipLocalPos.z;
        const gDist = Math.hypot(gx, gy, gz) || 1;
        const pull = Math.min(3.8, this.localGravityG * 2.4) * dt;
        this.shipVel.x += (gx / gDist) * pull;
        this.shipVel.y += (gy / gDist) * pull;
        this.shipVel.z += (gz / gDist) * pull;
      }

      if (this.flightAssist) {
        const dampLambda = this.inGasGiant ? 1.85 : effectiveFwd !== 0 || right !== 0 || up !== 0 ? 0.58 : 0.72;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, dampLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, dampLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, dampLambda, dt);
      }

      const curSpeed = this.shipVel.length();
      if (curSpeed > maxSpeed) {
        const brakeRate = curSpeed > safeApproachCap * 1.15 ? 36.0 : curSpeed > maxSpeed * 1.5 ? 14.0 : 5.2;
        const nextSpeed = THREE.MathUtils.damp(curSpeed, maxSpeed, brakeRate, dt);
        const clampedNext = safeApproachCap < Infinity ? Math.min(nextSpeed, safeApproachCap * 1.25) : nextSpeed;
        this.shipVel.multiplyScalar(clampedNext / curSpeed);
        this.autoSlowdownActive = combinedApproachCap < Infinity && curSpeed > combinedApproachCap * 1.02;
      } else {
        this.autoSlowdownActive = false;
      }
    }

    // 3. Swept-segment & full-system collision guard (impossible to clip through planets or moons)
    const prevPosX = this.shipLocalPos.x;
    const prevPosY = this.shipLocalPos.y;
    const prevPosZ = this.shipLocalPos.z;
    this.shipLocalPos.addScaledVector(this.shipVel, dt);

    // Guard against any non-finite numerical drift
    if (
      !Number.isFinite(this.shipLocalPos.x) ||
      !Number.isFinite(this.shipLocalPos.y) ||
      !Number.isFinite(this.shipLocalPos.z)
    ) {
      this.shipLocalPos.set(prevPosX, prevPosY, prevPosZ);
      this.shipVel.set(0, 0, 0);
    }
    if (!Number.isFinite(this.shipVel.x) || !Number.isFinite(this.shipVel.y) || !Number.isFinite(this.shipVel.z)) {
      this.shipVel.set(0, 0, 0);
    }

    const stepDx = this.shipLocalPos.x - prevPosX;
    const stepDy = this.shipLocalPos.y - prevPosY;
    const stepDz = this.shipLocalPos.z - prevPosZ;
    const stepLenSq = stepDx * stepDx + stepDy * stepDy + stepDz * stepDz;

    for (let i = 0; i < this.systemManager.planets.length; i++) {
      const p = this.systemManager.planets[i];
      diffMeters(p.coords, this.floatingOrigin, _tmpDiff);
      const isGas = p.params.biome === 'gas-giant';

      // Swept ray-sphere guard strictly below the deepest possible crater/basin floor (pure core anti-tunneling)
      if (!isGas && stepLenSq > 1) {
        const relX = prevPosX - _tmpDiff.x;
        const relY = prevPosY - _tmpDiff.y;
        const relZ = prevPosZ - _tmpDiff.z;
        const tProj = THREE.MathUtils.clamp(-(relX * stepDx + relY * stepDy + relZ * stepDz) / stepLenSq, 0, 1);
        const closestX = relX + stepDx * tProj;
        const closestY = relY + stepDy * tProj;
        const closestZ = relZ + stepDz * tProj;
        const guardR = Math.max(p.params.radius * 0.72, p.params.radius - Math.max(1200, p.params.heightScale * 1.25));
        const closestDistSq = closestX * closestX + closestY * closestY + closestZ * closestZ;
        if (closestDistSq < guardR * guardR) {
          const endX = this.shipLocalPos.x - _tmpDiff.x;
          const endY = this.shipLocalPos.y - _tmpDiff.y;
          const endZ = this.shipLocalPos.z - _tmpDiff.z;
          const postDistSq = endX * endX + endY * endY + endZ * endZ;
          if (postDistSq < guardR * guardR) {
            const eDist = Math.sqrt(postDistSq) || 1;
            const scaleOut = (guardR + 40) / eDist;
            this.shipLocalPos.set(
              _tmpDiff.x + endX * scaleOut,
              _tmpDiff.y + endY * scaleOut,
              _tmpDiff.z + endZ * scaleOut,
            );
          } else if (stepLenSq > 40_000 && tProj > 0.01 && tProj < 0.99) {
            const cDist = Math.sqrt(closestDistSq) || 1;
            const scaleOut = (guardR + 40) / cDist;
            this.shipLocalPos.set(
              _tmpDiff.x + closestX * scaleOut,
              _tmpDiff.y + closestY * scaleOut,
              _tmpDiff.z + closestZ * scaleOut,
            );
          }
        }
      }

      const dAfter = Math.hypot(
        this.shipLocalPos.x - _tmpDiff.x,
        this.shipLocalPos.y - _tmpDiff.y,
        this.shipLocalPos.z - _tmpDiff.z,
      );
      if (dAfter < p.params.radius * 2.2) {
        const altCheck = p.getAltitudeInfo(this.floatingOrigin, this.shipLocalPos);
        const minClearance = isGas ? -Math.max(28_000, p.gasDeckStep) * 3.1 : 34;
        if (altCheck.altitudeAboveSurface < minClearance) {
          const push = minClearance - altCheck.altitudeAboveSurface;
          this.shipLocalPos.addScaledVector(altCheck.surfaceNormal, push);
          const inwardSpeed = this.shipVel.dot(altCheck.surfaceNormal);
          if (inwardSpeed < 0) {
            this.shipVel.addScaledVector(altCheck.surfaceNormal, -inwardSpeed);
          }
        }
      }
    }

    // Keep ship safely outside host star corona perimeter (1.38 R*)
    diffMeters(hostStar.coords, this.floatingOrigin, _tmpDiff);
    {
      const sx = this.shipLocalPos.x - _tmpDiff.x;
      const sy = this.shipLocalPos.y - _tmpDiff.y;
      const sz = this.shipLocalPos.z - _tmpDiff.z;
      const sDist = Math.hypot(sx, sy, sz);
      const starGuardR = hostStar.radius * 1.38;
      if (sDist < starGuardR && sDist > 1e-3) {
        const nx = sx / sDist;
        const ny = sy / sDist;
        const nz = sz / sDist;
        this.shipLocalPos.set(
          _tmpDiff.x + nx * starGuardR,
          _tmpDiff.y + ny * starGuardR,
          _tmpDiff.z + nz * starGuardR,
        );
        const inward = this.shipVel.x * nx + this.shipVel.y * ny + this.shipVel.z * nz;
        if (inward < 0) {
          this.shipVel.x -= nx * inward * 1.12;
          this.shipVel.y -= ny * inward * 1.12;
          this.shipVel.z -= nz * inward * 1.12;
        }
      }
    }

    // 4. Floating-origin recenter + seamless local star-system streaming (keep skybox nebulae steady!)
    let didRecenter = false;
    if (this.shipLocalPos.lengthSq() > ORIGIN_RECENTER_THRESHOLD * ORIGIN_RECENTER_THRESHOLD) {
      didRecenter = true;
      const ox = this.shipLocalPos.x;
      const oy = this.shipLocalPos.y;
      const oz = this.shipLocalPos.z;
      addMetersInPlace(this.floatingOrigin, ox, oy, oz);
      this.shipLocalPos.set(0, 0, 0);
      this.combatWorld?.shiftOrigin(ox, oy, oz);
      if (this.signal?.visible) {
        this.signal.position.sub(_camOffset.set(ox,oy,oz));
        this.signalPrev.sub(_camOffset);
      }
      this.fleetEscorts?.shiftOrigin(ox, oy, oz);
      for (const vis of this.allyVisuals.values()) {
        if (vis.initialized) {
          vis.smoothPos.x -= ox;
          vis.smoothPos.y -= oy;
          vis.smoothPos.z -= oz;
          vis.group.position.copy(vis.smoothPos);
        }
      }
      this.camPos.copy(this.camRelPos);
      this.camLook.copy(this.camRelLook);
      this.originShifts += 1;

    }
    // Skip systems crossed in a few frames. Finish the last load even if braking stops recentering.
    if (this.pendingCell || didRecenter) {
      const cellKey = systemCellKey(
        this.floatingOrigin.galaxy,
        this.floatingOrigin.sector,
        this.floatingOrigin.system,
      );
      if (cellKey === this.systemManager.currentSpec.key) {
        this.pendingCell = '';
      } else {
        if (cellKey !== this.pendingCell) {
          this.pendingCell = cellKey;
          this.cellDwell = 0;
        }
        this.cellDwell += dt;
      }
      if (this.pendingCell && (this.cellDwell >= 0.42 || this.shipVel.lengthSq() < 1e22)) {
        this.pendingCell = '';
        this.fleetEscorts?.clearPatrol();
        this.systemManager.loadSystem(
          this.floatingOrigin.galaxy,
          this.floatingOrigin.sector,
          this.floatingOrigin.system,
        );
        this.applySystemLighting();
      }
    }

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    // 5. Reactive thrusters & audio
    const speed = this.shipVel.length();
    const speedRatio = Math.min(1, Math.log10(1 + speed) / 5.2);
    const rampBoost = Math.min(0.42, this.continuousThrustSec / 24);
    const throttleVisual = brake
      ? 0.05
      : Math.min(
          1.0,
          Math.max(0.18, Math.abs(effectiveFwd) * 0.98 + rampBoost * 0.38, speedRatio * 0.72),
        );
    const rcsInput: RcsInput = {
      forward: effectiveFwd,
      right,
      up,
      pitch: pitchInput,
      yaw: yawInput,
      roll,
    };
    this.ship.updateThrusters(
      throttleVisual,
      this.currentCruiseBlend,
      brake && speed > 4 ? 0.85 : 0,
      rcsInput,
      this.elapsed,
      this.angVel,
    );

    const thrustAudioInput = Math.min(
      1,
      Math.max(
        Math.abs(effectiveFwd),
        Math.abs(right) * 0.65,
        Math.abs(up) * 0.65,
        this.touchInput.analogMove ? Math.hypot(this.touchInput.moveX, this.touchInput.moveY) : 0,
      ),
    );
    const throttleAudio = brake
      ? speed > 8
        ? 0.32
        : 0.02
      : Math.min(
          1,
          Math.max(
            thrustAudioInput,
            this.autoCruiseToTargetActive ? 0.55 : 0,
            rampBoost * 0.5,
          ),
        );
    const inCombatAudio = Boolean(this.combatWorld?.isInCombat());
    this.audio.update(speedRatio, throttleAudio, cruiseActive, 0, inCombatAudio);
  }

  private updateCamera(dt: number): void {
    if (this.xrSessionActive) {
      this.updateXrCockpitPose(dt);
      return;
    }
    const speed = this.shipVel.length();
    const speedNorm = Math.min(1, Math.log10(1 + speed) / 4.8);

    // Subtle visceral micro-vibration during fast atmospheric entry or Quantum jump charge/tunnel
    const atmoRumble =
      this.lastAltInfo.inAtmosphere && speed > 260
        ? Math.min(1, (speed - 260) / 2600) * 0.068
        : 0;
    const warpRumble =
      this.hyperspacePhase === 'tunnel'
        ? 0.11
        : this.hyperspacePhase === 'charge'
          ? 0.055
          : this.currentCruiseBlend * 0.018;
    const cRatio = speed / 299_792_458;
    const relativisticFov = cRatio > 0.15 ? Math.min(20, Math.log10(1 + cRatio) * 4.4) : 0;
    const superluminalRumble = 0; // Keep the celestial background stable in sustained flight.
    const combatHitShake =
      this.lastCombatTelemetry && this.lastCombatTelemetry.damageFlash > 0.05
        ? this.lastCombatTelemetry.damageFlash * 0.22
        : 0;
    this.weaponShake = THREE.MathUtils.damp(this.weaponShake, 0, 13.5, dt);
    const shakeAmp = this.prefersReducedMotion ? 0 : Math.min(0.52,
      atmoRumble + warpRumble + superluminalRumble + combatHitShake + this.weaponShake);
    const shakeX = shakeAmp > 0.001 ? Math.sin(this.elapsed * 53.0) * shakeAmp : 0;
    const shakeY = shakeAmp > 0.001 ? Math.cos(this.elapsed * 67.3) * shakeAmp * 0.85 : 0;

    const combatFovPunch = this.prefersReducedMotion
      ? 0
      : Math.min(4.2, this.weaponShake * 6.5 + (this.lastCombatTelemetry?.damageFlash ?? 0) * 1.8);
    let targetFov = 54 + speedNorm * 6 + this.currentCruiseBlend * 14 + relativisticFov + combatFovPunch;
    if (this.hyperspacePhase === 'charge') targetFov = 48;
    else if (this.hyperspacePhase === 'tunnel') targetFov = 96;
    else if (this.hyperspacePhase === 'exit') targetFov = 58;

    if (this.cameraMode === 'cockpit') {
      this.cinemaBlend = 0;
      // Frame the cockpit according to the active hull.
      targetFov += 10;
      _camOffset
        .set(shakeX * 0.25, this.shipMetrics.cockpitY + shakeY * 0.25, -0.45 * this.shipMetrics.scale)
        .applyQuaternion(this.shipQuat);
      this.camPos.copy(this.shipLocalPos).add(_camOffset);

      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
      _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);
      this.camLook
        .copy(this.camPos)
        .addScaledVector(_vecForward, 60)
        .addScaledVector(_vecRight, -this.angVel.y * 2.4)
        .addScaledVector(_vecUp, this.angVel.x * 1.8 - 1.2);

      this.camera.position.copy(this.camPos);
      this.camera.up.copy(_vecUp);
      this.camera.lookAt(this.camLook);
    } else {
      const m = this.shipMetrics;
      // Automatically pull camera back further on narrow portrait screens so the ship frames cleanly in lower-center
      const aspect = this.camera.aspect || 1.6;
      const portraitPull = aspect < 1.0 ? Math.min(1.48, 1.0 + (1.0 - aspect) * 0.78) : 1.0;
      const baseBack = m.camBack * portraitPull;
      const baseUp = m.camUp * (1.0 + (portraitPull - 1.0) * 0.34);
      const speedPullScale = Math.max(0.7, Math.min(18, m.lengthMeters / 13.8));
      // Slight extra elevation during upward pitch so the ship nose never creeps into the center reticle
      const climbLift = Math.max(0, this.angVel.x) * (1.85 * speedPullScale);
      let backDist =
        baseBack + speedNorm * 5.8 * speedPullScale + this.currentCruiseBlend * 7.2 * speedPullScale;
      let upDist =
        baseUp + speedNorm * 1.15 * speedPullScale + this.currentCruiseBlend * 0.65 * speedPullScale + climbLift;

      if (this.hyperspacePhase === 'charge') {
        backDist = baseBack * 0.94;
        upDist = baseUp * 0.94;
      } else if (this.hyperspacePhase === 'tunnel') {
        backDist = baseBack * 1.24;
        upDist = baseUp * 0.88;
      } else if (this.hyperspacePhase === 'exit') {
        backDist = baseBack * 1.04;
        upDist = baseUp * 0.96;
      }

      // Ease back under fire to reveal the flanks, with a higher sightline over large hulls.
      if (this.hyperspacePhase === 'idle' && !this.prefersReducedMotion) {
        const mass = THREE.MathUtils.smoothstep(m.lengthMeters, 25, 180);
        const pressure = this.lastCombatTelemetry?.telegraphedAttack ? 1 :
          this.lastCombatTelemetry?.inCombat ? 0.42 : 0;
        this.battleFraming = THREE.MathUtils.damp(this.battleFraming, pressure, 2.6, dt);
        backDist += baseBack * this.battleFraming * (0.12 + mass * 0.09);
        upDist += baseUp * this.battleFraming * (0.1 + mass * 0.28);
        targetFov += this.battleFraming * (4 - mass * 2);
      } else {
        this.battleFraming = 0;
      }
      // Reserve the bottom of short desktop views and portrait phones for the controls.
      const narrow = aspect < 1;
      const compactDesktop = !narrow && this.viewHeight >= 510 && !this.isMobile;
      const clearance = narrow ? 0.42 : compactDesktop
        ? THREE.MathUtils.clamp((this.viewHeight - 440) / 610, 0.34, 1)
        : 1;
      backDist *= 1 + (1 - clearance) * 0.23;
      // Keep the dorsal silhouette in view even with a short viewport. Aim
      // farther down toward the hull instead of flattening the chase angle.
      const rise = baseBack * (.085 + .07*(1-clearance));
      upDist = upDist*clearance + rise;
      // In HUD-free exploration, swing the camera around the ship without
      // rotating the flight vector. Abort the orbit for combat or manual aim.
      const aiming = this.mouseFireLaser || this.keys.has('KeyG') || this.touchInput.fireLaser ||
        this.queuedMissileFire || this.elapsed - this.lastShotTime < 1.65;
      if (aiming || this.hyperspacePhase !== 'idle' || this.lastCombatTelemetry?.inCombat) this.sortieUntil=0;
      const intro = Math.max(0,this.sortieUntil-this.elapsed);
      const canOrbit = (this.cinemaEnabled || intro>0) && !this.prefersReducedMotion && !this.xrSessionActive &&
        !this.lastCombatTelemetry?.inCombat && !aiming && this.hyperspacePhase === 'idle';
      const orbitTarget = canOrbit ? THREE.MathUtils.smoothstep(aspect, 0.8, 1.5) *
        (this.cinemaEnabled ? 1 : .48*Math.sin(Math.PI*intro/2.6)) : 0;
      this.cinemaBlend = THREE.MathUtils.damp(this.cinemaBlend, orbitTarget, aiming ? 12 : canOrbit ? 1.65 : 5.2, dt);
      const orbit = this.cinemaBlend;
      const arc = orbit * (0.89 + 0.12 * Math.sin(this.elapsed * 0.16));
      const arm = backDist * (1.0 + orbit * 0.08);
      _camOffset.set(shakeX - Math.sin(arc) * arm,
        upDist + shakeY + orbit * backDist * (0.065 + 0.036 * Math.cos(this.elapsed * 0.21)),
        Math.cos(arc) * arm).applyQuaternion(this.shipQuat);
      _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
      _camOffset.addScaledVector(_vecRight, -this.angVel.y * 1.05 * Math.min(4.0, speedPullScale));

      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);
      // Look far ahead of the prow (scaled by ship length!) and elevated above the hull so the
      // spacecraft always sits cleanly in the lower third and NEVER obscures the center aiming reticle.
      const lookForward = Math.max(65, m.lengthMeters * 3.5);
      const lookUp = (m.camLookUp + climbLift * 0.55) * clearance
        - rise * (lookForward / backDist) * .79;
      // Blend reciprocal focus distances so the bow stays in frame throughout the pan.
      const focus = 1 / ((1 - orbit) / lookForward + orbit / (backDist * 0.28));
      const lift = THREE.MathUtils.lerp(lookUp, backDist * 0.074, orbit);
      _camLookTarget.copy(_vecForward).multiplyScalar(focus).addScaledVector(_vecUp, lift);
      targetFov -= 4.0 * orbit;

      // Scale both endpoints together to preserve the chase viewing angle.
      _camOffset.multiplyScalar(CHASE_DISTANCE_SCALE);
      _camLookTarget.multiplyScalar(CHASE_DISTANCE_SCALE);

      const posLambda = this.hyperspacePhase !== 'idle' ? 12 : this.isSoftwareGl ? 13 : 11.5;
      const lookLambda = this.hyperspacePhase !== 'idle' ? 14 : this.isSoftwareGl ? 15 : 13.5;

      // Damp ship-relative offsets so high-speed Boost never lets the ship outrun the camera!
      this.camRelPos.x = THREE.MathUtils.damp(this.camRelPos.x, _camOffset.x, posLambda, dt);
      this.camRelPos.y = THREE.MathUtils.damp(this.camRelPos.y, _camOffset.y, posLambda, dt);
      this.camRelPos.z = THREE.MathUtils.damp(this.camRelPos.z, _camOffset.z, posLambda, dt);
      this.camPos.copy(this.shipLocalPos).add(this.camRelPos);

      // Keep chase camera cleanly above solid terrain so it never clips underground on grazing passes
      if (this.closestBody && this.closestBody.params.biome !== 'gas-giant' && this.closestSurfaceDist < 1800) {
        const camAlt = this.closestBody.getAltitudeInfo(this.floatingOrigin, this.camPos);
        if (camAlt.altitudeAboveSurface < 8) {
          this.camPos.addScaledVector(camAlt.surfaceNormal, 8 - camAlt.altitudeAboveSurface);
          this.camRelPos.copy(this.camPos).sub(this.shipLocalPos);
        }
      }

      if (this.combatWorld && this.hyperspacePhase === 'idle') {
        this.combatWorld.clampCameraOutsideObstacles(this.camPos, 8.5);
        this.camRelPos.copy(this.camPos).sub(this.shipLocalPos);
      }

      this.camRelLook.x = THREE.MathUtils.damp(this.camRelLook.x, _camLookTarget.x, lookLambda, dt);
      this.camRelLook.y = THREE.MathUtils.damp(this.camRelLook.y, _camLookTarget.y, lookLambda, dt);
      this.camRelLook.z = THREE.MathUtils.damp(this.camRelLook.z, _camLookTarget.z, lookLambda, dt);
      this.camLook.copy(this.shipLocalPos).add(this.camRelLook);

      this.camera.position.copy(this.camPos);
      // Dynamic turn-induced chase-camera banking roll for visceral inertia
      const bankRoll = this.prefersReducedMotion ? 0 : THREE.MathUtils.clamp(-this.angVel.y * 0.16, -0.18, 0.18);
      if (Math.abs(bankRoll) > 0.001) {
        _vecUp.applyAxisAngle(_vecForward, bankRoll);
      }
      this.camera.up.lerp(_vecUp, 1 - Math.exp(-6.5 * dt));
      this.camera.lookAt(this.camLook);
    }

    const nextFov = THREE.MathUtils.damp(this.camFov, targetFov, 4.4, dt);
    if (Math.abs(nextFov - this.camFov) > 0.02) {
      this.camFov = nextFov;
      this.camera.fov = nextFov;
      this.camera.updateProjectionMatrix();
    }
  }

  private projectToScreen(worldPos: THREE.Vector3): { onScreen: boolean; x: number; y: number } {
    _projVec.copy(worldPos).project(this.camera);
    const inFront = _projVec.z >= -1 && _projVec.z <= 1;
    const x = (_projVec.x * 0.5 + 0.5) * 100;
    const y = (-_projVec.y * 0.5 + 0.5) * 100;
    const inBounds = x >= 2 && x <= 98 && y >= 2 && y <= 98;
    return { onScreen: inFront && inBounds, x, y };
  }

  private projectTargetWithEdge(worldPos: THREE.Vector3): {
    onScreen: boolean;
    x: number;
    y: number;
    edgeX: number;
    edgeY: number;
    angleDeg: number;
  } {
    const base = this.projectToScreen(worldPos);
    let behindOrOverShip = false;
    if (this.cameraMode === 'chase') {
      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat).normalize();
      _camOffset.copy(worldPos).sub(this.shipLocalPos);
      const d = _camOffset.length();
      const fwdDot = d > 1e-4 ? _camOffset.dot(_vecForward) / d : 0;
      if (fwdDot <= 0.03) {
        behindOrOverShip = true;
      } else if (d < 95 && fwdDot < 0.35 && base.onScreen) {
        const shipProj = this.projectToScreen(this.shipLocalPos);
        if (shipProj.onScreen && Math.hypot(base.x - shipProj.x, base.y - shipProj.y) < 9.5) {
          behindOrOverShip = true;
        }
      }
    }

    if (base.onScreen && !behindOrOverShip) {
      return { onScreen: true, x: base.x, y: base.y, edgeX: base.x, edgeY: base.y, angleDeg: 0 };
    }

    // Use camera-space coordinates so targets behind the ship never invert direction
    _camLocalVec.copy(worldPos).applyMatrix4(this.camera.matrixWorldInverse);
    let dx = _camLocalVec.x;
    let dy = -_camLocalVec.y; // screen +Y is downward
    const len = Math.hypot(dx, dy);
    if (len < 1e-3 || (behindOrOverShip && len < 0.12)) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }

    // Intersect ray from screen center (50, 50) with border box
    const halfW = 47;
    const halfH = 44;
    const tx = Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-4 ? halfH / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty);

    const edgeX = THREE.MathUtils.clamp(50 + dx * t, 3, 97);
    const edgeY = THREE.MathUtils.clamp(50 + dy * t, 6, 94);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    return { onScreen: false, x: base.x, y: base.y, edgeX, edgeY, angleDeg };
  }

  private publishTelemetry(force: boolean): void {
    if (!this.systemManager || !this.camera) return;
    const now = performance.now();
    const speed = this.shipVel.length();
    const fmt = formatSpeed(speed);

    const sysKey = this.systemManager.currentSpec.key;
    const worldCamPos = this.getWorldCameraPos();
    if (force || sysKey !== this.lastDestSystemKey || now - this.lastDestRefreshTime > 550) {
      const allTargets = this.systemManager.getSelectableTargets(
        this.floatingOrigin,
        worldCamPos,
        this.selectedTargetId,
      );
      this.cachedDestinations = allTargets.map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        kindLabel: t.kindLabel,
        distance: formatDistance(t.realDist),
      }));
      this.lastDestRefreshTime = now;
      this.lastDestSystemKey = sysKey;
    }
    const destinations = this.cachedDestinations;

    const allyTarget = this.resolveSelectedAlly();
    const target =
      !allyTarget && this.selectedTargetId
        ? this.systemManager.findTargetById(
            this.floatingOrigin,
            worldCamPos,
            this.selectedTargetId,
            true,
          )
        : null;
    const tacticalTarget =
      !allyTarget && !target && this.selectedTargetId
        ? this.combatWorld?.findTargetPosition(this.selectedTargetId, this.tacticalTargetPosScratch) ?? null
        : null;
    let targetProj = { onScreen: false, x: 50, y: 50, edgeX: 50, edgeY: 50, angleDeg: 0 };
    let allyTargetDist = 0;
    let tacticalTargetDist = 0;
    if (allyTarget && allyTarget.sameSystem) {
      allyTargetDist = this.getAllyRenderPos(allyTarget, this.allyTargetScratch);
      const vis = this.allyVisuals.get(allyTarget.slot);
      targetProj = this.projectTargetWithEdge(vis && vis.initialized ? vis.smoothPos : this.allyTargetScratch);
    } else if (target) {
      targetProj = this.projectTargetWithEdge(target.renderPos);
    } else if (tacticalTarget) {
      tacticalTargetDist = this.tacticalTargetPosScratch.distanceTo(this.shipLocalPos);
      targetProj = this.projectTargetWithEdge(this.tacticalTargetPosScratch);
    }

    let progradeProj = { onScreen: false, x: 50, y: 50 };
    if (speed > 2.5 && this.hyperspacePhase === 'idle') {
      _camLookTarget.copy(this.shipLocalPos).addScaledVector(this.shipVel, 120 / speed);
      progradeProj = this.projectToScreen(_camLookTarget);
    }

    const mode: FlightMode =
      this.hyperspacePhase !== 'idle'
        ? 'hyperspace'
        : this.brakeActive
          ? 'brake'
          : this.autoCruiseToTargetActive || this.speedMode === 'fast' || this.currentCruiseBlend > 0.35
            ? 'cruise'
            : 'maneuver';

    const activeModeLabel =
      this.hyperspacePhase !== 'idle'
        ? 'Hyperespace'
        : this.brakeActive
          ? 'Frein'
          : this.autoCruiseToTargetActive
            ? this.approachBraking
              ? 'Approche · Frein'
              : 'Approche'
            : this.speedMode === 'fast'
              ? 'Rapide'
              : 'Lent';

    // Compute live ETA toward the selected target (exact exponential countdown in Approche, closing-rate ETA in manual flight)
    let targetEtaSec: number | null = this.autoCruiseToTargetActive ? this.approachEtaSec : null;
    if (targetEtaSec === null && (allyTarget?.sameSystem || target || tacticalTarget) && speed > 1.5) {
      let etaDist = 0;
      let dirReady = false;
      if (allyTarget && allyTarget.sameSystem) {
        const vis = this.allyVisuals.get(allyTarget.slot);
        if (vis && vis.initialized) {
          _alignDirScratch.copy(vis.smoothPos).sub(this.shipLocalPos);
        } else {
          this.getAllyRenderPos(allyTarget, _alignDirScratch);
          _alignDirScratch.sub(this.shipLocalPos);
        }
        etaDist = Math.max(0, _alignDirScratch.length() - 110);
        dirReady = _alignDirScratch.lengthSq() > 1;
      } else if (target) {
        _alignDirScratch.copy(target.renderPos).sub(this.shipLocalPos);
        const stopMargin = target.kind === 'star' ? Math.max(target.radius * 2.5, 450_000) : Math.max(target.radius * 2.1, 65_000);
        etaDist = Math.max(0, target.realDist - stopMargin);
        dirReady = _alignDirScratch.lengthSq() > 1;
      } else if (tacticalTarget) {
        _alignDirScratch.copy(this.tacticalTargetPosScratch).sub(this.shipLocalPos);
        etaDist = Math.max(0, tacticalTargetDist - 180);
        dirReady = _alignDirScratch.lengthSq() > 1;
      }
      if (dirReady) {
        _alignDirScratch.normalize();
        const closing =
          this.shipVel.x * _alignDirScratch.x +
          this.shipVel.y * _alignDirScratch.y +
          this.shipVel.z * _alignDirScratch.z;
        if (closing > 1.5) {
          targetEtaSec = etaDist / closing;
        }
      }
    }
    const targetEtaLabel = formatEta(targetEtaSec);

    const shipAbsCoords = this.shipAbsScratch;
    shipAbsCoords.galaxy.x = this.floatingOrigin.galaxy.x;
    shipAbsCoords.galaxy.y = this.floatingOrigin.galaxy.y;
    shipAbsCoords.galaxy.z = this.floatingOrigin.galaxy.z;
    shipAbsCoords.sector.x = this.floatingOrigin.sector.x;
    shipAbsCoords.sector.y = this.floatingOrigin.sector.y;
    shipAbsCoords.sector.z = this.floatingOrigin.sector.z;
    shipAbsCoords.system.x = this.floatingOrigin.system.x;
    shipAbsCoords.system.y = this.floatingOrigin.system.y;
    shipAbsCoords.system.z = this.floatingOrigin.system.z;
    shipAbsCoords.local.x = this.floatingOrigin.local.x;
    shipAbsCoords.local.y = this.floatingOrigin.local.y;
    shipAbsCoords.local.z = this.floatingOrigin.local.z;
    addMetersInPlace(shipAbsCoords, this.shipLocalPos.x, this.shipLocalPos.y, this.shipLocalPos.z);

    // 2.4 s idle timeout so mobile touch controls hide completely at rest
    const isIdle = now - this.lastInputTime > 2400;

    const resolvedTacticalKind: TargetKind | null = tacticalTarget
      ? this.selectedTargetId?.startsWith('enemy-')
        ? 'enemy'
        : this.selectedTargetId?.startsWith('wreck-')
          ? 'wreck'
          : 'asteroid'
      : null;

    _vecForward.set(0,0,-1).applyQuaternion(this.shipQuat);
    const flight: FlightTelemetry = {
      headingDeg: (360 + THREE.MathUtils.radToDeg(Math.atan2(_vecForward.x,-_vecForward.z))) % 360,
      pitchDeg: THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(_vecForward.y,-1,1))),
      speed,
      speedValue: fmt.value,
      speedUnit: fmt.unit,
      throttleLimit: this.throttleLimit,
      mode,
      flightAssist: this.flightAssist,
      cruiseToggle: this.cruiseToggle,
      speedMode: this.speedMode,
      activeModeLabel,
      targetEtaLabel,
      targetEtaSec,
      approachBraking: this.approachBraking,
      systemName: this.systemManager.currentSpec.name,
      systemStarType: `Étoile ${this.systemManager.currentSpec.star.spectralClass}`,
      systemPlanetCount: this.systemManager.currentSpec.planetCount,
      targetId: allyTarget ? `ally:${allyTarget.slot}` : target ? target.id : tacticalTarget ? this.selectedTargetId : null,
      targetKind: allyTarget ? 'ally' : target ? target.kind : resolvedTacticalKind,
      targetName: allyTarget ? allyTarget.callsign : target ? target.name : tacticalTarget ? tacticalTarget.name : '',
      targetKindLabel: allyTarget
        ? allyTarget.sameSystem
          ? allyTarget.pvpEnabled
            ? 'Duel PvP actif'
            : 'Allié (système)'
          : 'Allié (distant)'
        : target
          ? target.kindLabel
          : tacticalTarget
            ? tacticalTarget.kindLabel
            : '',
      targetDistance: allyTarget
        ? allyTarget.sameSystem
          ? formatDistance(allyTargetDist)
          : 'Autre système'
        : target
          ? formatDistance(target.realDist)
          : tacticalTarget
            ? formatDistance(tacticalTargetDist)
            : '',
      targetOnScreen: targetProj.onScreen,
      targetScreenX: targetProj.x,
      targetScreenY: targetProj.y,
      targetEdgeX: targetProj.edgeX,
      targetEdgeY: targetProj.edgeY,
      targetOffscreenAngle: targetProj.angleDeg,
      canHyperspace: allyTarget ? allyTarget.sameSystem || allyTarget.hasCoords : this.canJumpToTarget(target),
      autoAlignActive: this.autoAlignActive,
      autoCruiseActive: this.autoCruiseToTargetActive,
      targetSameSystem: allyTarget ? allyTarget.sameSystem : true,
      hyperspacePhase: this.hyperspacePhase,
      hyperspaceFlash: this.hyperspaceFlash,
      progradeOnScreen: progradeProj.onScreen,
      progradeScreenX: progradeProj.x,
      progradeScreenY: progradeProj.y,
      coordsCompact: formatCoordsCompact(shipAbsCoords),
      localOffset: formatLocalOffset(shipAbsCoords),
      sectorJumpCount: this.sectorJumpCount,
      missionMarker: this.signalMarker(),
      originShifts: this.originShifts,
      audioEnabled: this.audio.isEnabled(),
      musicVolume: this.audio.getMusicVolume(),
      sfxVolume: this.audio.getSfxVolume(),
      cameraMode: this.cameraMode,
      pointerSteer: this.pointerSteer,
      gyroEnabled: this.gyroEnabled,
      activeInput: !isIdle,
      backend: this.backend,
      qualityMode: this.qualityMode,
      seedLabel: this.seedString,
      planetName: this.lastAltInfo.planetName,
      planetAltitude: formatDistance(Math.abs(this.lastAltInfo.altitude)),
      planetInAtmosphere: this.lastAltInfo.inAtmosphere,
      inGasGiant: this.inGasGiant,
      localGravityG: this.localGravityG,
      atmoPressureAtm: this.atmoPressureAtm,
      inEclipse: this.inEclipse,
      planetLod: this.lastAltInfo.maxActiveLod,
      planetPatches: this.lastAltInfo.activePatches,
      destinations,
      allyMarkers: this.computeAllyScreenMarkers(),
      combat: this.lastCombatTelemetry,
      thrustRampRatio: Math.min(1, this.continuousThrustSec / 34),
      thrustRampSec: this.continuousThrustSec,
      blasterCount: this.ship?.weaponHardpoints?.length ?? this.shipMetrics.blasterCount,
      turretCount: this.ship?.turretGroups?.length ?? this.shipMetrics.turretCount,
      isCarrier: this.shipMetrics.isCarrier,
      autoSlowdown: this.autoSlowdownActive,
      nearEntityMode: this.nearEntityMode,
      fleetOps: this.buildFleetOpsTelemetry(),
      perf: this.lastPerfMetrics,
      webXr: {
        supported: this.xrSupported,
        active: this.xrSessionActive,
        statusLabel: this.xrStatusLabel,
        comfort: { ...this.vrComfortSettings },
      },
    };
    if (this.xrSessionActive && this.vrComfortSettings.cockpitFrame) this.flightDeck?.setTelemetry(flight);
    this.onTelemetry(flight);
  }

  public setReticleFrameHandler(cb?: (frame: ReticleFrameData) => void): void {
    this.onReticleFrame = cb;
  }

  /** High-frequency 60 FPS reticle/gimbal/lead-pip/bracket projection pushed straight to Canvas 2D. */
  private emitReticleFrame(): void {
    if (!this.onReticleFrame || !this.camera || !this.systemManager) return;
    const frame = this.reticleFrameScratch;
    frame.width = this.mount.clientWidth || window.innerWidth;
    frame.height = this.mount.clientHeight || window.innerHeight;

    const speed = this.shipVel.length();
    frame.mode =
      this.hyperspacePhase !== 'idle'
        ? 'hyperspace'
        : this.brakeActive
          ? 'brake'
          : this.currentCruiseBlend > 0.35 || this.autoCruiseToTargetActive || this.continuousThrustSec > 2.5
            ? 'cruise'
            : 'maneuver';

    if (speed > 2.5 && this.hyperspacePhase === 'idle') {
      _camLookTarget.copy(this.shipLocalPos).addScaledVector(this.shipVel, 120 / speed);
      const p = this.projectToScreen(_camLookTarget);
      frame.progradeOnScreen = p.onScreen;
      frame.progradeX = p.x;
      frame.progradeY = p.y;
    } else {
      frame.progradeOnScreen = false;
    }

    const allyTarget = this.resolveSelectedAlly();
    const celTarget =
      !allyTarget && this.selectedTargetId
        ? this.systemManager.findTargetById(
            this.floatingOrigin,
            this.getWorldCameraPos(),
            this.selectedTargetId,
            true,
          )
        : null;
    const tacticalTarget =
      !allyTarget && !celTarget && this.selectedTargetId
        ? this.combatWorld?.findTargetPosition(this.selectedTargetId, this.tacticalTargetPosScratch) ?? null
        : null;

    if (allyTarget && allyTarget.sameSystem) {
      const dist = this.getAllyRenderPos(allyTarget, this.allyTargetScratch);
      const vis = this.allyVisuals.get(allyTarget.slot);
      const proj = this.projectTargetWithEdge(vis && vis.initialized ? vis.smoothPos : this.allyTargetScratch);
      frame.targetId = `ally:${allyTarget.slot}`;
      frame.targetName = allyTarget.callsign;
      frame.targetDistance = formatDistance(dist);
      frame.targetOnScreen = proj.onScreen;
      frame.targetX = proj.x;
      frame.targetY = proj.y;
      frame.targetEdgeX = proj.edgeX;
      frame.targetEdgeY = proj.edgeY;
      frame.targetAngleDeg = proj.angleDeg;
    } else if (celTarget) {
      const proj = this.projectTargetWithEdge(celTarget.renderPos);
      frame.targetId = celTarget.id;
      frame.targetName = celTarget.name;
      frame.targetDistance = formatDistance(celTarget.realDist);
      frame.targetOnScreen = proj.onScreen;
      frame.targetX = proj.x;
      frame.targetY = proj.y;
      frame.targetEdgeX = proj.edgeX;
      frame.targetEdgeY = proj.edgeY;
      frame.targetAngleDeg = proj.angleDeg;
    } else if (tacticalTarget) {
      const dist = this.tacticalTargetPosScratch.distanceTo(this.shipLocalPos);
      const proj = this.projectTargetWithEdge(this.tacticalTargetPosScratch);
      frame.targetId = this.selectedTargetId;
      frame.targetName = tacticalTarget.name;
      frame.targetDistance = formatDistance(dist);
      frame.targetOnScreen = proj.onScreen;
      frame.targetX = proj.x;
      frame.targetY = proj.y;
      frame.targetEdgeX = proj.edgeX;
      frame.targetEdgeY = proj.edgeY;
      frame.targetAngleDeg = proj.angleDeg;
    } else {
      frame.targetId = null;
      frame.targetName = '';
      frame.targetDistance = '';
      frame.targetOnScreen = false;
    }

    const c = this.lastCombatTelemetry;
    frame.gimbalActive = Boolean(c?.gimbalActive);
    frame.gimbalX = c?.gimbalX ?? 50;
    frame.gimbalY = c?.gimbalY ?? 50;
    frame.leadPipOnScreen = Boolean(c?.leadPipOnScreen);
    frame.leadPipX = c?.leadPipX ?? 50;
    frame.leadPipY = c?.leadPipY ?? 50;
    frame.lockProgress = c?.lockProgress ?? 0;
    frame.lockedOn = Boolean(c?.lockedOn);
    frame.autoPursuitActive = Boolean(c?.autoPursuitActive);
    frame.overheated = Boolean(c?.overheated);
    frame.weaponHeat = c?.weaponHeat ?? 0;
    frame.hitMarkerAlpha = c?.hitMarkerAlpha ?? 0;
    frame.thrustRampRatio = Math.min(1, this.continuousThrustSec / 28);
    frame.combatMarkers = this.appendEscortMarkers(c?.markers ?? []);
    frame.allyMarkers = this.computeAllyScreenMarkers();

    this.onReticleFrame(frame);
  }

  public updateRemotePilots(peers: RemotePilot[]): void {
    this.remotePilots = peers;
    if (!this.combatWorld || !this.systemManager) return;

    const liveSlots = new Set<number>();
    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i];
      liveSlots.add(peer.slot);
      if (!peer.sameSystem) continue;

      const prevSeq = this.peerFireSeqSeen.get(peer.slot);
      if (prevSeq === undefined) {
        this.peerFireSeqSeen.set(peer.slot, peer.fireSeq);
        continue;
      }

      if (peer.fireSeq !== prevSeq) {
        this.peerFireSeqSeen.set(peer.slot, peer.fireSeq);
        const vis = this.allyVisuals.get(peer.slot);
        if (vis && vis.initialized) {
          this.remoteTracerOriginScratch.copy(vis.smoothPos);
        } else {
          this.getAllyRenderPos(peer, this.remoteTracerOriginScratch);
        }
        this.remoteTracerDirScratch.set(peer.fwdX, peer.fwdY, peer.fwdZ);
        if (this.remoteTracerDirScratch.lengthSq() > 1e-4) {
          this.remoteTracerDirScratch.normalize();
          this.combatWorld.spawnRemoteTracer(
            this.remoteTracerOriginScratch,
            this.remoteTracerDirScratch,
          );
        }
        if (
          this.pvpEnabled &&
          peer.pvpEnabled &&
          peer.hitDmg > 0 &&
          this.myMultiplayerSlot >= 0 &&
          peer.hitSlot === this.myMultiplayerSlot
        ) {
          this.combatWorld.applyIncomingPvpDamage(peer.hitDmg, this.shipLocalPos);
        }
      }
    }

    for (const slot of Array.from(this.peerFireSeqSeen.keys())) {
      if (!liveSlots.has(slot)) this.peerFireSeqSeen.delete(slot);
    }
  }

  /** Instantly jumps next to an ally (same system OR across star systems) facing their heading. */
  public teleportToAlly(ally: RemotePilot): void {
    if (!this.systemManager) return;
    if (!ally.sameSystem && ally.hasCoords) {
      this.fleetEscorts?.clearPatrol();
      this.systemManager.loadSystem(ally.galaxy, ally.sector, ally.system);
      this.env.setGalaxyOffset(ally.galaxy);
      this.applySystemLighting();
      this.sectorJumpCount += 1;
      this.originShifts += 1;
    } else if (!ally.sameSystem && !ally.hasCoords) {
      return;
    }

    const starCoords = this.systemManager.currentSpec.star.coords;
    const fwd = this.allyFwdScratch.set(ally.fwdX, ally.fwdY, ally.fwdZ);
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();

    const right = this.allyRightScratch.crossVectors(fwd, this.allyUpScratch);
    if (right.lengthSq() < 1e-4) right.set(1, 0, 0);
    right.normalize();

    // Place player 36 m off starboard bow-quarter facing the ally cleanly to admire each other's builds
    const sideOffset = 32;
    const fwdOffset = 18;
    this.floatingOrigin = createCoords(
      starCoords.galaxy,
      starCoords.sector,
      starCoords.system,
      {
        x: starCoords.local.x + ally.xMeters + right.x * sideOffset + fwd.x * fwdOffset,
        y: starCoords.local.y + ally.yMeters + right.y * sideOffset + fwd.y * fwdOffset,
        z: starCoords.local.z + ally.zMeters + right.z * sideOffset + fwd.z * fwdOffset,
      },
    );
    this.shipLocalPos.set(0, 0, 0);
    this.shipVel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.continuousThrustSec = 0;
    this.cruiseToggle = false;
    this.brakeActive = false;
    this.autoAlignActive = false;

    // Face toward the friend's ship
    const toFriend = _alignDirScratch
      .set(-right.x * sideOffset - fwd.x * fwdOffset, -right.y * sideOffset - fwd.y * fwdOffset, -right.z * sideOffset - fwd.z * fwdOffset)
      .normalize();
    const fRight = _alignRightScratch.crossVectors(toFriend, this.allyUpScratch);
    if (fRight.lengthSq() < 1e-4) fRight.set(1, 0, 0);
    fRight.normalize();
    const up = _arrivalRightScratch.crossVectors(fRight, toFriend).normalize();
    this.allyLookMatScratch.makeBasis(fRight, up, _alignNegFwdScratch.copy(toFriend).negate());
    this.shipQuat.setFromRotationMatrix(this.allyLookMatScratch);
    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, 0.4, -18).multiplyScalar(CHASE_DISTANCE_SCALE).applyQuaternion(this.shipQuat);
    this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
    this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
    this.camera.position.copy(this.camPos);
    this.camera.up.copy(up);
    this.camera.lookAt(this.camLook);

    this.updateSystemState();
    this.repopulateCombatAroundShip();
    this.stepRemoteAllyVisuals(0.016);
    this.publishTelemetry(true);
  }

  private getAllyRenderPos(ally: RemotePilot, out: THREE.Vector3): number {
    const starCoords = this.systemManager.currentSpec.star.coords;
    const shipAbs = this.shipAbsScratch;
    shipAbs.galaxy.x = this.floatingOrigin.galaxy.x;
    shipAbs.galaxy.y = this.floatingOrigin.galaxy.y;
    shipAbs.galaxy.z = this.floatingOrigin.galaxy.z;
    shipAbs.sector.x = this.floatingOrigin.sector.x;
    shipAbs.sector.y = this.floatingOrigin.sector.y;
    shipAbs.sector.z = this.floatingOrigin.sector.z;
    shipAbs.system.x = this.floatingOrigin.system.x;
    shipAbs.system.y = this.floatingOrigin.system.y;
    shipAbs.system.z = this.floatingOrigin.system.z;
    shipAbs.local.x = this.floatingOrigin.local.x;
    shipAbs.local.y = this.floatingOrigin.local.y;
    shipAbs.local.z = this.floatingOrigin.local.z;
    addMetersInPlace(shipAbs, this.shipLocalPos.x, this.shipLocalPos.y, this.shipLocalPos.z);

    diffMeters(shipAbs, starCoords, _tmpDiff);
    const rx = ally.xMeters - _tmpDiff.x;
    const ry = ally.yMeters - _tmpDiff.y;
    const rz = ally.zMeters - _tmpDiff.z;
    const dist = Math.hypot(rx, ry, rz);

    // Clamp extremely distant render positions well inside CAMERA_FAR so beacon never clips
    const maxRenderDist = 95_000_000;
    const scale = dist > maxRenderDist ? maxRenderDist / dist : 1;
    out.set(this.shipLocalPos.x + rx * scale, this.shipLocalPos.y + ry * scale, this.shipLocalPos.z + rz * scale);
    return dist;
  }

  private stepRemoteAllyVisuals(dt: number): void {
    if (!this.allyGroup || !this.systemManager) return;
    const activeSlots = new Set<number>();
    const peers = this.remotePilots;
    const lerpAlpha = 1 - Math.exp(-9.5 * dt);

    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i];
      if (!peer.sameSystem) continue;
      activeSlots.add(peer.slot);

      let vis = this.allyVisuals.get(peer.slot);
      if (!vis) {
        const g = new THREE.Group();
        const spriteMat = new THREE.SpriteMaterial({
          map: this.textures.starPoint,
          color: peer.colorHex,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: false,
          toneMapped: false,
        });
        const sprite = new THREE.Sprite(spriteMat);
        sprite.renderOrder = 9;
        g.add(sprite);

        this.allyGroup.add(g);
        vis = {
          group: g,
          spriteMat,
          sprite,
          smoothPos: new THREE.Vector3(),
          initialized: false,
          colorHex: peer.colorHex,
          shipCode: '', // force immediate real 3D spacecraft construction on first frame
          assembly: null,
        };
        this.allyVisuals.set(peer.slot, vis);
      }

      const desiredCode =
        typeof peer.shipCode === 'string' &&
        (/^5\d{129}$/.test(peer.shipCode) ||
          /^4\d{389}$/.test(peer.shipCode) ||
          /^3\d{111}$/.test(peer.shipCode) ||
          /^2\d{371}$/.test(peer.shipCode) ||
          /^1\d{107}$/.test(peer.shipCode))
          ? peer.shipCode
          : '0';
      if (vis.shipCode !== desiredCode || !vis.assembly) {
        if (vis.assembly) {
          vis.group.remove(vis.assembly.group);
          vis.assembly.dispose();
          vis.assembly = null;
        }
        vis.shipCode = desiredCode;
        vis.assembly = buildCustomSpacecraft(decodeShipCode(desiredCode),
          this.seedInt + peer.slot * 97, this.textures.thrusterPlume, this.maxAnisotropy,
          this.textures.nozzleGlow, true, true);
        vis.group.add(vis.assembly.group);
      }

      if (vis.colorHex !== peer.colorHex) {
        vis.colorHex = peer.colorHex;
        vis.spriteMat.color.set(peer.colorHex);
      }

      const realDist = this.getAllyRenderPos(peer, this.allyTargetScratch);
      if (!vis.initialized || vis.smoothPos.distanceTo(this.allyTargetScratch) > 50_000) {
        vis.smoothPos.copy(this.allyTargetScratch);
        vis.initialized = true;
      } else {
        vis.smoothPos.lerp(this.allyTargetScratch, lerpAlpha);
      }

      vis.group.position.copy(vis.smoothPos);
      vis.group.visible = true;

      // Progressive distance LOD for distant ally ships (full 3D hull within 2.4–4.8 km, beacon beyond)
      const allyMeshDist = 2400 + this.autoQualityLevel * 2400;
      const allyThrusterDist = 1200 + this.autoQualityLevel * 1000;
      const showMesh = realDist < allyMeshDist;
      if (vis.assembly) {
        vis.assembly.group.visible = showMesh;
        if (showMesh && realDist < allyThrusterDist) {
          vis.assembly.updateThrusters(
            peer.modeCode === 1 ? 0.95 : peer.modeCode === 2 ? 0.15 : 0.45,
            peer.modeCode === 1 ? 0.8 : 0,
            peer.modeCode === 2 ? 0.8 : 0,
            { forward: 0.5, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 },
            this.elapsed,
          );
        }
      }

      // Orient 3D spacecraft along ally forward vector
      this.allyFwdScratch.set(peer.fwdX, peer.fwdY, peer.fwdZ);
      if (this.allyFwdScratch.lengthSq() > 1e-4) {
        this.allyFwdScratch.normalize();
        vis.group.lookAt(
          vis.smoothPos.x - this.allyFwdScratch.x * 100,
          vis.smoothPos.y - this.allyFwdScratch.y * 100,
          vis.smoothPos.z - this.allyFwdScratch.z * 100,
        );
      }

      // Hide glowing sprite completely at close range (< 320 m) and restrain distant glow size
      if (realDist < 320) {
        vis.sprite.visible = false;
      } else {
        vis.sprite.visible = true;
        const renderDist = vis.smoothPos.distanceTo(this.getWorldCameraPos());
        const glowScale = Math.min(110, Math.max(3.2, renderDist * 0.014));
        vis.sprite.scale.setScalar(glowScale);
        vis.spriteMat.opacity = realDist < 1500 ? 0.48 : 0.76;
      }
    }

    for (const [slot, vis] of Array.from(this.allyVisuals.entries())) {
      if (!activeSlots.has(slot)) {
        this.allyGroup.remove(vis.group);
        if (vis.assembly) {
          vis.assembly.dispose();
          vis.assembly = null;
        }
        vis.spriteMat.dispose();
        this.allyVisuals.delete(slot);
      }
    }
  }

  private computeAllyScreenMarkers(): AllyScreenMarker[] {
    const out: AllyScreenMarker[] = [];
    const peers = this.remotePilots;
    if (!peers.length || !this.systemManager || !this.camera) return out;

    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i];
      if (!peer.sameSystem) continue;
      const realDist = this.getAllyRenderPos(peer, this.allyTargetScratch);
      const vis = this.allyVisuals.get(peer.slot);
      const proj = this.projectTargetWithEdge(vis && vis.initialized ? vis.smoothPos : this.allyTargetScratch);
      out.push({
        slot: peer.slot,
        callsign: peer.callsign,
        colorHex: peer.colorHex,
        distanceLabel: formatDistance(realDist),
        onScreen: proj.onScreen,
        screenX: proj.x,
        screenY: proj.y,
        edgeX: proj.edgeX,
        edgeY: proj.edgeY,
        angleDeg: proj.angleDeg,
        isSelected: this.selectedTargetId === `ally:${peer.slot}`,
        pvpEnabled: peer.pvpEnabled,
      });
    }
    return out;
  }

  public getMapSnapshot(): MapSnapshot | null {
    const spec = this.systemManager?.currentSpec;
    if (!spec) return null;
    const starCoords = spec.star.coords;
    const shipAbsCoords = this.shipAbsScratch;
    shipAbsCoords.galaxy.x = this.floatingOrigin.galaxy.x;
    shipAbsCoords.galaxy.y = this.floatingOrigin.galaxy.y;
    shipAbsCoords.galaxy.z = this.floatingOrigin.galaxy.z;
    shipAbsCoords.sector.x = this.floatingOrigin.sector.x;
    shipAbsCoords.sector.y = this.floatingOrigin.sector.y;
    shipAbsCoords.sector.z = this.floatingOrigin.sector.z;
    shipAbsCoords.system.x = this.floatingOrigin.system.x;
    shipAbsCoords.system.y = this.floatingOrigin.system.y;
    shipAbsCoords.system.z = this.floatingOrigin.system.z;
    shipAbsCoords.local.x = this.floatingOrigin.local.x;
    shipAbsCoords.local.y = this.floatingOrigin.local.y;
    shipAbsCoords.local.z = this.floatingOrigin.local.z;
    addMetersInPlace(shipAbsCoords, this.shipLocalPos.x, this.shipLocalPos.y, this.shipLocalPos.z);

    diffMeters(shipAbsCoords, starCoords, _tmpDiff);
    const fwd = _mapFwdScratch.set(0, 0, -1).applyQuaternion(this.shipQuat);
    const entities = this.systemManager.collectMapEntities(this.floatingOrigin, formatDistance);

    return {
      systemName: spec.name,
      starTempK: getSpectralTempK(spec.star.spectralClass),
      starSpectralClass: spec.star.spectralClass,
      galaxyCoords: { ...shipAbsCoords.galaxy },
      sectorCoords: { ...shipAbsCoords.sector },
      systemCoords: { ...shipAbsCoords.system },
      shipLocalFromStar: { x: _tmpDiff.x, y: _tmpDiff.y, z: _tmpDiff.z },
      shipForward: { x: fwd.x, y: fwd.y, z: fwd.z },
      targetId: this.selectedTargetId,
      ...entities,
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.xrSession) {
      this.xrSession.removeEventListener('end', this.handleXrSessionEnd);
      void this.xrSession.end().catch(() => {});
      this.xrSession = null;
    }
    this.xrSessionActive = false;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.unbindEvents();
    this.interiorExit = undefined;
    this.leaveDeck();
    this.clearXrBridge();
    this.flightDeck?.dispose();
    this.vrCockpitFrame?.dispose();
    this.vrVignette?.dispose();
    this.audio.dispose();
    this.playerShieldRig?.dispose();
    this.fleetEscorts?.dispose();
    this.clearSignal();
    this.signal?.traverse(obj => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Sprite) {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        obj.material.dispose();
      }
    });
    this.signal?.removeFromParent();
    this.signal=null;
    this.combatWorld?.dispose();
    this.hyperspaceFx?.dispose();
    this.systemManager?.dispose();
    this.ship?.dispose();
    this.allyVisuals.forEach((v) => {
      v.assembly?.dispose();
      v.spriteMat.dispose();
    });
    this.allyVisuals.clear();
    this.gasDiveMesh?.geometry.dispose();
    this.gasDiveMat?.dispose();
    this.gasCloudPuffs?.geometry.dispose();
    this.gasCloudPuffsMat?.dispose();
    this.atmoSkyMesh?.geometry.dispose();
    this.atmoSkyMat?.dispose();
    this.env?.dispose();
    this.textures?.dispose();
    this.envTexture?.dispose();
    this.keyLight?.shadow.dispose();
    this.releaseComposer();
    if (this.renderer) {
      this.renderer.setAnimationLoop?.(null);
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
