import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SpaceAudio } from './audio';
import {
  addMetersInPlace,
  createCoords,
  diffMeters,
  formatCoordsCompact,
  formatDistance,
  formatLocalOffset,
  formatSpeed,
  LY_METERS,
  ORIGIN_RECENTER_THRESHOLD,
  type FloatVec3,
  type HierarchicalCoords,
} from './coordinates';
import { DEFAULT_SEED_STRING, hashIntegers, hashString, SeededRng } from './hash';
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
import { buildSpacecraft, type SpacecraftAssembly } from './shipBuilder';
import { buildSpaceEnvironment, type SpaceEnvironment } from './spaceEnvironment';
import { getSpectralTempK, systemCellKey } from './starSystemGenerator';
import {
  StarSystemManager,
  type SelectableCelestialTarget,
} from './starSystemManager';
import { createSpaceTextures, type SpaceTextureSet } from './textures';
import {
  CombatWorld,
  type CombatCallbacks,
  type PlanetAtmosphereContext,
  type PvpTargetProxy,
} from './combatWorld';
import { HexShieldRig } from './shieldDome';
import {
  computeShipStats,
  DEFAULT_UPGRADES,
  type ComputedShipStats,
  type ResourceCargo,
  type ShipUpgrades,
} from './gameProgression';
import {
  DEFAULT_SHIP_CONFIG,
  type AllyScreenMarker,
  type CameraMode,
  type CombatTelemetry,
  type DestinationItem,
  type FlightMode,
  type FlightTelemetry,
  type HyperspacePhase,
  type MapSnapshot,
  type PerfMetrics,
  type PlayerWeaponId,
  type QualityMode,
  type RcsInput,
  type ReticleFrameData,
  type TargetKind,
  type TouchFlightInput,
} from './types';
import type { RemotePilot } from '../multiplayer/turbowarpCloud';

interface RendererLike {
  domElement: HTMLCanvasElement;
  setSize: (w: number, h: number, updateStyle?: boolean) => void;
  setPixelRatio: (ratio: number) => void;
  render: (scene: THREE.Scene, camera: THREE.Camera) => void;
  dispose: () => void;
  outputColorSpace: string;
  toneMapping: number;
  toneMappingExposure: number;
  shadowMap: { enabled: boolean; type: number };
  capabilities: { getMaxAnisotropy: () => number; maxTextureSize?: number };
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
uniform float uOpacity;
uniform float uTime;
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
  float t = uTime * 0.12;
  float swirlA = vnoise(d * 3.4 + vec3(t, -t * 0.4, t * 0.25));
  float swirlB = vnoise(d * 7.8 - vec3(t * 0.7, t * 0.5, -t * 0.35));
  float wisps = clamp(swirlA * 0.65 + swirlB * 0.35, 0.0, 1.0);

  float sunGlow = pow(max(0.0, dot(d, normalize(uSunDir))), 2.2);
  vec3 deepShade = uColor * 0.28;
  vec3 litCloud = mix(uColor * 0.92, vec3(1.0, 0.96, 0.88), 0.28) * (0.68 + 0.55 * sunGlow);
  vec3 col = mix(deepShade, litCloud, wisps);

  gl_FragColor = vec4(col, uOpacity * (0.76 + wisps * 0.24));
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
  float twilight = exp(-pow((sunElev + 0.02) * 4.4, 2.0));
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

  // Crisp subtle Rayleigh sky gradient: nearly transparent zenith with a clean luminous horizon band
  vec3 zenithSky = mix(uAtmoColor * 0.22, uAtmoColor * 0.65, smoothstep(0.0, 0.78, max(0.0, zenith)));
  vec3 horizonSky = mix(uAtmoColor * 0.95, vec3(0.82, 0.92, 1.0), 0.28);
  vec3 dayCol = mix(zenithSky, horizonSky, horizonBand * 0.85);

  // Sunset / sunrise orange-coral Rayleigh terminator band
  dayCol = mix(
    dayCol,
    uSunsetColor * (0.62 + 0.68 * pow(sunAzimuth, 1.8)),
    twilight * horizonBand * 0.78
  );

  // Solar Mie forward-scatter aureole & crisp sun glare
  float cosTheta = max(0.0, dot(d, L));
  float mieGlare = pow(cosTheta, 20.0) * 0.62 + pow(cosTheta, 4.5) * 0.18;
  dayCol += uSunColor * mieGlare * smoothstep(-0.14, 0.14, sunElev) * (0.30 + 0.70 * horizonBand);

  // Subtle night sky airglow near horizon
  vec3 nightCol = uAtmoColor * (0.03 + 0.06 * horizonBand);
  vec3 col = mix(nightCol, dayCol, dayMask);

  // Light, clear sky density so the planet, horizon, and ship always remain sharp and unobscured
  float skyDensity = mix(0.06, mix(0.36, 0.22, uThinAtmo), dayMask);
  float zenithWeight = mix(0.88, 0.14, smoothstep(0.04, 0.65, max(0.0, zenith)));
  float alpha = clamp(uAtmoStrength * skyDensity * zenithWeight * skyHorizonFade, 0.0, 0.56);

  // Aerodynamic compression plasma glow around nose when plunging rapidly into an atmosphere
  if (uReentryHeat > 0.004) {
    vec3 fwd = normalize(uShipForward);
    float fDot = max(0.0, dot(d, fwd));
    float shockCone = pow(fDot, 4.5) + pow(1.0 - abs(dot(d, fwd)), 2.8) * 0.28;
    float plasma = uReentryHeat * shockCone;
    col = mix(col, vec3(1.0, 0.48, 0.16), clamp(plasma * 0.92, 0.0, 1.0));
    col += vec3(1.0, 0.62, 0.24) * plasma * 0.65;
    alpha = clamp(alpha + plasma * 0.45, 0.0, 0.96);
  }

  gl_FragColor = vec4(col, alpha);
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

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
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
  private frameId = 0;

  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private envTexture: THREE.Texture | null = null;
  private composer: EffectComposer | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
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
  private flightAssist = true;
  private cruiseToggle = false;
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
  private boostDuration = 0;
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
  private playerShieldRig: HexShieldRig | null = null;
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
  private firstFrameEmitted = false;
  private orientationResizeTimer: number | null = null;

  private static loadQualityMode(): QualityMode {
    try {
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
    this.isSoftwareGl = detectSoftwareGl();
    this.isMobile =
      this.isSoftwareGl ||
      window.matchMedia?.('(pointer: coarse)').matches ||
      window.innerWidth <= 900;

    // 1. Initialize renderer with guaranteed logarithmic depth buffer
    const { renderer, backend } = await this.createRenderer();
    if (this.disposed) {
      renderer.dispose();
      return;
    }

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
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (renderer.info) {
      renderer.info.autoReset = false;
    }

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    this.mount.appendChild(renderer.domElement);

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
      this.onContextLost?.(true);
    };
    this.contextRestoredHandler = () => {
      this.onContextLost?.(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', this.contextLostHandler, false);
    renderer.domElement.addEventListener('webglcontextrestored', this.contextRestoredHandler, false);

    // 2. Scene, macro far-plane camera (0.6 m -> 250,000 km), and reflection environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x030508);
    this.scene.fog = this.atmosFog;

    this.camera = new THREE.PerspectiveCamera(this.camFov, width / height, CAMERA_NEAR, CAMERA_FAR);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    try {
      const pmrem = new THREE.PMREMGenerator(renderer as unknown as THREE.WebGLRenderer);
      const roomEnv = new RoomEnvironment();
      this.envTexture = pmrem.fromScene(roomEnv, 0.04).texture;
      this.scene.environment = this.envTexture;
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
    this.textures = createSpaceTextures(this.seedInt, maxAniso);
    const startLowSky = this.isSoftwareGl || this.qualityMode === 'eco' || (this.qualityMode === 'auto' && this.isMobile);
    this.env = buildSpaceEnvironment(this.seedInt, this.textures, startLowSky);
    if (!startLowSky && this.maxTextureSize < 4096) {
      this.env.setHighQuality(true, this.maxTextureSize);
    }
    this.scene.add(this.env.skyGroup);

    // Volumetric swirling gas-giant cloud immersion dome (occludes skybox/stars inside gas giants)
    const gasDiveGeo = new THREE.SphereGeometry(48, this.isMobile ? 20 : 28, this.isMobile ? 14 : 18);
    this.gasDiveMat = new THREE.ShaderMaterial({
      vertexShader: GAS_DIVE_VERT,
      fragmentShader: GAS_DIVE_FRAG,
      uniforms: {
        uColor: { value: new THREE.Color(0xd4965d) },
        uSunDir: { value: this.currentSunDir.clone() },
        uOpacity: { value: 0 },
        uTime: { value: 0 },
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
    keyLight.shadow.camera.near = 20;
    keyLight.shadow.camera.far = 260;
    const sBound = 16;
    keyLight.shadow.camera.left = -sBound;
    keyLight.shadow.camera.right = sBound;
    keyLight.shadow.camera.top = sBound;
    keyLight.shadow.camera.bottom = -sBound;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    this.keyLight = keyLight;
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
    this.ship = buildSpacecraft(
      DEFAULT_SHIP_CONFIG,
      this.seedInt,
      this.textures.thrusterPlume,
      maxAniso,
      this.textures.nozzleGlow,
      this.isMobile,
    );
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

    // Space & atmospheric combat, mining asteroids, and derelict wrecks world
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
    this.combatWorld = new CombatWorld(
      this.shipStats,
      this.audio,
      {
        onLootCollected: (gain, source) => this.combatCallbacks?.onLootCollected(gain, source),
        onEnemyDestroyed: (kind) => this.combatCallbacks?.onEnemyDestroyed(kind),
        onWreckLooted: () => this.combatCallbacks?.onWreckLooted(),
        onAsteroidMined: () => this.combatCallbacks?.onAsteroidMined(),
        onPlayerShieldHit: (worldHitDir, shieldBroken) => {
          if (!this.playerShieldRig) return;
          _tmpTargetQuat.copy(this.shipQuat).invert();
          this.shieldHitLocalScratch.copy(worldHitDir).applyQuaternion(_tmpTargetQuat);
          this.playerShieldRig.triggerImpact(this.shieldHitLocalScratch, shieldBroken);
        },
        onPlayerDestroyed: () => {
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
    this.combatWorld.setQualityMode(this.qualityMode);
    if (this.latestCargoSnapshot) {
      this.combatWorld.setPlayerCargo(this.latestCargoSnapshot);
    }
    this.scene.add(this.combatWorld.group);

    // Conformal ship-shaped 3D blue hexagonal energy shield (spaced off the hull, localized to hit point, invisible at rest & at 0%)
    this.playerShieldRig = new HexShieldRig({
      sourceGroup: this.ship.group,
      colorFull: 0x38bdf8,
      colorMid: 0x38bdf8,
      colorLow: 0x38bdf8,
      baseOpacity: 0,
      hexScale: 8.8,
      offsetFactor: 0.068,
      maxOffset: 3.2,
      localizedImpact: true,
      hideOnZero: true,
    });
    this.scene.add(this.playerShieldRig.mesh);

    // Load origin star system (Hélios-01, 7 planets + moons + reachable neighboring stars)
    this.loadOriginSystemAndSpawn();
    if (renderer instanceof THREE.WebGLRenderer) {
      this.env.bakeIfNeeded(renderer);
    }

    if (!this.isSoftwareGl && renderer.compile) {
      try {
        renderer.compile(this.scene, this.camera);
      } catch {
        // Ignore non-fatal shader prewarm errors
      }
    }

    // 4. Bind listeners & start render loop
    this.bindEvents();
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

  private loadOriginSystemAndSpawn(): void {
    // Pick a varied scenic star system & planet safely inside galaxy 0·0·0 so sector crossings never flip nebula seeds
    const rng = new SeededRng(this.pickFreshSessionEntropy());
    const sector = { x: rng.int(120, 128), y: rng.int(8, 14), z: rng.int(120, 128) };
    const system = { x: rng.int(400, 412), y: rng.int(8, 14), z: rng.int(400, 412) };
    this.closestBody = null;
    this.inGasGiant = false;
    this.boostDuration = 0;
    const galaxy = { x: 0, y: 0, z: 0 };
    this.systemManager.loadSystem(galaxy, sector, system);
    this.env.setGalaxyOffset(galaxy);
    this.applySystemLighting();

    // Pick a varied scenic planet (prefer non-moons for dramatic first-frame scale)
    const majorPlanets = this.systemManager.planets.filter((p) => !p.params.isMoon);
    const pool = majorPlanets.length > 0 ? majorPlanets : this.systemManager.planets;
    const spawnPlanet = pool.length > 0 ? pool[rng.int(0, pool.length - 1)] : this.systemManager.getHeroPlanet();

    if (spawnPlanet) {
      this.placeShipAtPlanet(spawnPlanet, 'orbital-arrival', 28);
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

    // Spectral-class Kelvin-calibrated rim & hemisphere ship fill
    const sc = star.spectralClass;
    if (sc === 'O' || sc === 'B') {
      _hemiBaseSky.setHex(0x4a78c2);
      _rimSpectralColor.setHex(0x9bc4ff);
      this.rimLight.intensity = 0.36;
    } else if (sc === 'A') {
      _hemiBaseSky.setHex(0x5276a8);
      _rimSpectralColor.setHex(0xb8d4f8);
      this.rimLight.intensity = 0.34;
    } else if (sc === 'K') {
      _hemiBaseSky.setHex(0x5a5068);
      _rimSpectralColor.setHex(0xe8a878);
      this.rimLight.intensity = 0.28;
    } else if (sc === 'M') {
      _hemiBaseSky.setHex(0x543a44);
      _rimSpectralColor.setHex(0xd87a5c);
      this.rimLight.intensity = 0.26;
    } else {
      _hemiBaseSky.setHex(0x45668f);
      _rimSpectralColor.setHex(0x7ca2d6);
      this.rimLight.intensity = 0.30;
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
    this.shipVel.set(0, 0, -forwardSpeed).applyQuaternion(this.shipQuat);
    this.angVel.set(0, 0, 0);
    this.cruiseToggle = false;
    this.currentCruiseBlend = 0;
    this.boostDuration = 0;
    this.inGasGiant = false;

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, this.shipMetrics.camLookUp, -20).applyQuaternion(this.shipQuat);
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
    this.boostDuration = 0;
    this.inGasGiant = false;

    this.ship.group.position.copy(this.shipLocalPos);
    this.ship.group.quaternion.copy(this.shipQuat);

    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, this.shipMetrics.camLookUp, -20).applyQuaternion(this.shipQuat);
    this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
    this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0).applyQuaternion(this.shipQuat);
    this.camera.lookAt(this.camLook);

    planet.forceLodUpdate();
  }

  private async createRenderer(): Promise<{ renderer: RendererLike; backend: 'WebGPU' | 'WebGL2' }> {
    // Dedicated WebGL2 renderer guarantees crisp MSAA, PMREM metallic reflections,
    // logarithmic depth precision, and continuous Rayleigh Fresnel atmospheric shaders everywhere.
    const webglRenderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: this.isMobile ? 'default' : 'high-performance',
      logarithmicDepthBuffer: true,
    });
    return { renderer: webglRenderer as unknown as RendererLike, backend: 'WebGL2' };
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleOrientationResize);
    window.addEventListener('pulsar:viewport-sync', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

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
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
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

  private handleVisibilityChange = (): void => {
    this.tabHidden = document.hidden;
    if (this.tabHidden) {
      cancelAnimationFrame(this.frameId);
      window.clearTimeout(this.frameId);
      this.keys.clear();
      this.lastPerfMetrics = { ...this.lastPerfMetrics, paused: true, fps: 0 };
    } else if (!this.disposed && !this.mapOpen) {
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
    if (!this.renderer || !this.camera) return;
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
        ? Math.max(this.isMobile ? 1.25 : 1.0, pixelRatio * this.drsScale)
        : pixelRatio;
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(appliedRatio);
    this.renderer.setSize(width, height);
    if (this.composer && this.useComposer) {
      this.composer.setPixelRatio(appliedRatio);
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      const bloomShift = this.isMobile ? 2 : 1;
      this.bloomPass.resolution.set(Math.max(1, width >> bloomShift), Math.max(1, height >> bloomShift));
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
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
      if (code === 'KeyZ') this.toggleFlightAssist();
      if (code === 'KeyT') this.alignToTarget();
      if (code === 'KeyJ' || code === 'Enter') this.triggerHyperspaceJump();
      if (code === 'KeyR') this.resetToOrigin();
      if (code === 'KeyO') this.goToLowOrbit();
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
    this.markActive();
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.isDragging = false;
    this.activeDragPointerId = null;
    this.mouseFireLaser = false;
    this.photoPointers.clear();
    this.photoPinchDist = 0;
  };

  private handlePointerDown = (e: PointerEvent): void => {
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
      if (this.canJumpToTarget(bestTarget)) {
        this.triggerHyperspaceJump();
        return;
      }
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

  public toggleCruise(): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.cruiseToggle = !this.cruiseToggle;
    this.markActive();
    this.publishTelemetry(true);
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

  public togglePointerSteer(): void {
    this.pointerSteer = !this.pointerSteer;
    this.markActive();
    this.publishTelemetry(true);
  }

  public toggleCameraMode(): void {
    this.cameraMode = this.cameraMode === 'chase' ? 'cockpit' : 'chase';
    this.markActive();
    this.publishTelemetry(true);
  }

  public setPhotoZoomHandler(cb: ((zoom: number) => void) | null): void {
    this.photoZoomHandler = cb;
  }

  public setPhotoMode(active: boolean): void {
    if (this.photoMode === active) return;
    this.photoMode = active;
    this.photoPointers.clear();
    this.photoPinchDist = 0;
    this.keys.clear();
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
      this.photoDist = THREE.MathUtils.clamp(curDist > 6 ? curDist : baseDist, 7 * this.shipMetrics.scale, 140 * this.shipMetrics.scale);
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

  private computeBasePixelRatio(dpr: number): number {
    if (this.isSoftwareGl) return 1;
    if (this.qualityMode === 'high') return Math.min(dpr, 2.25);
    if (this.qualityMode === 'eco') return Math.min(dpr, 1.0);
    return Math.min(dpr, 2.0);
  }

  private shouldEnableShadows(): boolean {
    if (this.isSoftwareGl) return false;
    return this.qualityMode !== 'eco';
  }

  private shouldEnableComposer(): boolean {
    if (this.isSoftwareGl || !(this.renderer instanceof THREE.WebGLRenderer)) return false;
    return this.qualityMode !== 'eco';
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

      const bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, width >> bloomShift), Math.max(1, height >> bloomShift)),
        0.16,
        0.22,
        1.45,
      );
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      return { rt, bloom, composer };
    };
    const preferredSamples = this.qualityMode === 'high' ? (this.isMobile ? 2 : 4) : 2;
    try {
      const built = makeComposer(preferredSamples);
      this.composerTarget = built.rt;
      this.bloomPass = built.bloom;
      this.composer = built.composer;
    } catch {
      try {
        const built = makeComposer(0);
        this.composerTarget = built.rt;
        this.bloomPass = built.bloom;
        this.composer = built.composer;
      } catch {
        this.composer = null;
        this.useComposer = false;
      }
    }
  }

  public getQualityMode(): QualityMode {
    return this.qualityMode;
  }

  public setQualityMode(mode: QualityMode): void {
    if (this.qualityMode === mode) return;
    this.qualityMode = mode;
    try {
      window.localStorage.setItem('astraea_quality_mode_v1', mode);
    } catch {
      // Ignore storage failures
    }
    // Always reset DRS when changing quality mode; 'high' locks native resolution with zero forced drop
    this.drsScale = 1.0;
    this.emaFrameMs = 16.6;
    if (this.renderer) {
      const width = Math.max(1, Math.round(this.mount.clientWidth || window.innerWidth));
      const height = Math.max(1, Math.round(this.mount.clientHeight || window.innerHeight));
      const dpr = window.devicePixelRatio || 1;
      const pixelRatio = this.computeBasePixelRatio(dpr);
      this.basePixelRatio = pixelRatio;
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(width, height);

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
      }
    }
    const highSky = !this.isSoftwareGl && (mode === 'high' || (mode === 'auto' && !this.isMobile));
    this.env?.setHighQuality(highSky, this.maxTextureSize);
    this.systemManager?.setQualityMode(mode, this.isMobile);
    this.combatWorld?.setQualityMode(mode);
    this.lastRenderTime = 0;
    this.markActive();
    this.publishTelemetry(true);
  }

  public setTouchInput(partial: Partial<TouchFlightInput>): void {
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

  public spawnCombatWave(): void {
    if (!this.combatWorld) return;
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
      return {
        inAtmosphere: this.lastAltInfo.inAtmosphere,
        center: this.planetCenterScratch,
        radiusMeters: this.closestBody.params.radius,
        inGasGiant: this.inGasGiant,
        planetKey: this.closestBody.params.name,
      };
    }
    return {
      inAtmosphere: false,
      center: null,
      radiusMeters: 0,
      inGasGiant: false,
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
      this.camera.position,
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

  /** Applies a new custom 3-axis ship blueprint (or default Éole-X) live in flight. */
  public setShipBlueprint(bp: CustomShipBlueprint): void {
    this.shipBlueprint = bp;
    this.shipMetrics = computeShipMetrics(bp);
    this.shipStats = computeShipStats(this.shipUpgrades, this.shipMetrics);
    this.combatWorld?.setStats(this.shipStats);
    if (!this.scene || !this.textures) return;

    const oldShip = this.ship;
    const prevPos = oldShip ? oldShip.group.position.clone() : this.shipLocalPos.clone();
    const prevQuat = oldShip ? oldShip.group.quaternion.clone() : this.shipQuat.clone();

    const nextShip =
      bp.mode === 'custom'
        ? buildCustomSpacecraft(
            bp,
            this.seedInt,
            this.textures.thrusterPlume,
            this.maxAnisotropy,
            this.textures.nozzleGlow,
            this.isMobile,
            false,
          )
        : buildSpacecraft(
            DEFAULT_SHIP_CONFIG,
            this.seedInt,
            this.textures.thrusterPlume,
            this.maxAnisotropy,
            this.textures.nozzleGlow,
            this.isMobile,
          );

    nextShip.group.position.copy(prevPos);
    nextShip.group.quaternion.copy(prevQuat);
    this.scene.add(nextShip.group);
    this.ship = nextShip;
    this.playerShieldRig?.rebuildFromShip(nextShip.group);

    if (oldShip) {
      this.scene.remove(oldShip.group);
      oldShip.dispose();
    }
    this.markActive();
    this.publishTelemetry(true);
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
      this.camera.position,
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
    if (this.combatWorld?.isInCombat()) {
      this.combatWorld.openFleeConfirm();
      this.markActive();
      this.publishTelemetry(true);
      return;
    }
    const ally = this.resolveSelectedAlly();
    if (ally && this.hyperspacePhase === 'idle' && (ally.sameSystem || ally.hasCoords)) {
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
      this.markActive();
      this.publishTelemetry(true);
      return;
    }

    const target = this.resolveSelectedTarget();
    if (!this.canJumpToTarget(target) || !target) return;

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

    this.placeShipAtPlanet(dest, 'low-orbit', 62);
    this.throttleLimit = 0.85;
    this.originShifts += 1;
    this.updateSystemState();
    this.repopulateCombatAroundShip();
    this.markActive();
    this.publishTelemetry(true);
  }

  public resetToOrigin(): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.sectorJumpCount = 0;
    this.throttleLimit = 1.0;
    this.loadOriginSystemAndSpawn();
    this.markActive();
    this.publishTelemetry(true);
  }

  // --- Render loop & software WebGL safe pacing ---

  private scheduleNextFrame(): void {
    if (this.disposed || !this.renderer || this.tabHidden || this.mapOpen) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed && !this.tabHidden && !this.mapOpen) this.tick();
      });
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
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
        this.inGasGiant = alt < radius * 0.03;
        const diveOpacity = THREE.MathUtils.clamp(
          (radius * 0.14 - alt) / Math.max(1, radius * 0.22),
          0,
          0.95,
        );
        if (diveOpacity > 0.004) {
          this.gasDiveMat.uniforms.uColor.value.setHex(res.closestBody.params.atmosphereColor);
          this.gasDiveMat.uniforms.uSunDir.value.copy(this.currentSunDir);
          this.gasDiveMat.uniforms.uOpacity.value = diveOpacity;
          this.gasDiveMat.uniforms.uTime.value = this.elapsed;
          this.gasDiveMesh.visible = this.hyperspacePhase !== 'tunnel';
        } else {
          this.gasDiveMesh.visible = false;
        }
        if (alt < radius * 0.18) {
          this.atmoPressureAtm = THREE.MathUtils.clamp((radius * 0.18 - alt) / (radius * 0.09), 0, 24);
        }

        const fogRatio = THREE.MathUtils.clamp(
          (radius * 0.06 - alt) / Math.max(1, radius * 0.18),
          0,
          1,
        );
        this.atmosFog.color.setHex(res.closestBody.params.atmosphereColor);
        this.atmosFog.density = fogRatio * 0.00048;
      } else {
        this.inGasGiant = false;
        this.gasDiveMesh.visible = false;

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
    this.bellyFill.intensity = 0.42 + planetshineStrength * 0.24;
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
      this.audio.update(0.8, 1.0, true, p * 0.65);

      if (this.hyperspaceTimer >= CHARGE_DUR) {
        this.hyperspacePhase = 'tunnel';
        this.hyperspaceTimer = 0;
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
      this.audio.update(1.0, 1.0, true, 1.0);

      if (this.hyperspaceTimer >= TUNNEL_DUR) {
        this.hyperspacePhase = 'exit';
        this.hyperspaceTimer = 0;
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
      this.audio.update(0.5 * (1 - p), 0.3, false, (1 - p) * 0.5);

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
      this.boostDuration = 0;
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
        this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).applyQuaternion(this.shipQuat);
        this.camRelLook.set(0, this.shipMetrics.camLookUp, -20).applyQuaternion(this.shipQuat);
        this.camPos.copy(this.shipLocalPos).add(this.camRelPos);
        this.camLook.copy(this.shipLocalPos).add(this.camRelLook);
        this.camera.position.copy(this.camPos);
        this.camera.up.set(0, 1, 0).applyQuaternion(this.shipQuat);
        this.camera.lookAt(this.camLook);
      } else if (target.kind === 'galaxy' && target.galaxyRef) {
        const gRef = target.galaxyRef;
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

  private tick(): void {
    if (this.disposed || !this.renderer || this.tabHidden || this.mapOpen) return;

    const now = performance.now();
    // Strict FPS pacing: 60 FPS max (high/auto), 30 FPS in Eco mode (stops 90/120 Hz phone overheating)
    const targetFps = this.qualityMode === 'eco' ? 30 : 60;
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
    this.elapsed += dt;

    // Adaptive Dynamic Resolution Scaling (DRS) ONLY runs in 'auto' mode — 'high' keeps full native resolution!
    if (this.qualityMode === 'auto' && !this.isSoftwareGl && rawMs > 4 && rawMs < 140) {
      this.emaFrameMs = this.emaFrameMs * 0.90 + rawMs * 0.10;
      if (now - this.lastDrsAdjustTime > 800) {
        let nextScale = this.drsScale;
        const minScale = 0.72;
        if (this.emaFrameMs > 22.0 && this.drsScale > minScale) {
          nextScale = Math.max(minScale, this.drsScale - 0.08);
        } else if (this.emaFrameMs < 17.5 && this.drsScale < 1.0) {
          nextScale = Math.min(1.0, this.drsScale + 0.05);
        }
        if (Math.abs(nextScale - this.drsScale) >= 0.045) {
          this.drsScale = nextScale;
          this.lastDrsAdjustTime = now;
          const applied = Math.max(this.isMobile ? 1.25 : 1.0, this.basePixelRatio * this.drsScale);
          const w = this.mount.clientWidth || window.innerWidth;
          const h = this.mount.clientHeight || window.innerHeight;
          this.renderer.setPixelRatio(applied);
          this.renderer.setSize(w, h, false);
          if (this.composer && this.useComposer) {
            this.composer.setPixelRatio(applied);
            this.composer.setSize(w, h);
          }
        }
      }
    }

    if (this.photoMode) {
      this.updatePhotoCamera();
      this.camera.updateMatrixWorld();
      this.env.skyGroup.position.copy(this.camera.position);
      this.gasDiveMesh.position.copy(this.camera.position);
      this.atmoSkyMesh.position.copy(this.camera.position);
      if (this.renderer instanceof THREE.WebGLRenderer) {
        this.env.bakeIfNeeded(this.renderer);
      }
      this.keyLight.target.position.copy(this.shipLocalPos);
      this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, 180);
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
    this.lastDt = dt;
    if (this.hyperspacePhase !== 'idle') {
      this.stepHyperspace(dt);
    } else {
      this.stepPhysics(dt);
    }

    this.updateCamera(dt);
    // CRITICAL: Refresh camera world/inverse matrices IMMEDIATELY so stepCombat AND emitReticleFrame project with exact same-frame matrices!
    this.camera.updateMatrixWorld();

    // Infinite sky, Milky Way, atmospheric dome & gas-giant immersion shell strictly follow camera position
    this.env.skyGroup.position.copy(this.camera.position);
    this.gasDiveMesh.position.copy(this.camera.position);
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

    this.stepCombat(dt);
    const t3 = performance.now();

    // Push 60 FPS reticle/gimbal/lead-pip/brackets directly to canvas overlay (zero React lag, zero 1-frame camera lag)
    this.emitReticleFrame();

    this.keyLight.target.position.copy(this.shipLocalPos);
    this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, 180);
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

    if (this.composer && this.useComposer && !this.isSoftwareGl) {
      if (this.bloomPass) {
        const targetStrength =
          this.hyperspacePhase === 'tunnel'
            ? 0.30
            : this.hyperspacePhase === 'charge'
              ? 0.22
              : (0.14 + this.currentCruiseBlend * 0.04) * (0.76 + 0.24 * this.currentEclipseFactor) +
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

    if (!this.firstFrameEmitted) {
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

    const fireLaser =
      this.keys.has('KeyG') ||
      this.mouseFireLaser ||
      Boolean(this.touchInput.fireLaser);
    const fireMissile = this.queuedMissileFire || Boolean(this.touchInput.fireMissile);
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
    });
    const combatShake = this.combatWorld.consumeCameraShake();
    if (combatShake > 0) {
      this.weaponShake = Math.min(0.42, Math.max(this.weaponShake, combatShake));
    }

    if (this.playerShieldRig) {
      const shieldVisible =
        !this.combatWorld.isDestroyed() &&
        this.hyperspacePhase === 'idle' &&
        this.cameraMode !== 'cockpit';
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
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const keyRight =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const keyUp =
      (this.keys.has('Space') ? 1 : 0) -
      (this.keys.has('ControlLeft') || this.keys.has('ControlRight') || this.keys.has('KeyC') ? 1 : 0);
    const keyRoll = (this.keys.has('KeyQ') ? 1 : 0) - (this.keys.has('KeyE') ? 1 : 0);

    const fwd = THREE.MathUtils.clamp(keyFwd + this.touchInput.moveY, -1, 1);
    const right = THREE.MathUtils.clamp(keyRight + this.touchInput.moveX, -1, 1);
    const up = THREE.MathUtils.clamp(keyUp + this.touchInput.vertical, -1, 1);
    const roll = THREE.MathUtils.clamp(keyRoll + this.touchInput.roll, -1, 1);

    const brake = this.keys.has('KeyX') || this.touchInput.brake;
    this.brakeActive = brake;

    const shiftCruise = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchInput.boost;
    const cruiseActive = (this.cruiseToggle || shiftCruise) && !brake;

    let pYaw = 0;
    let pPitch = 0;
    if (this.pointerSteer && !this.isDragging) {
      const dead = 0.08;
      if (Math.abs(this.pointerNdcX) > dead) {
        pYaw = -Math.sign(this.pointerNdcX) * Math.min(1, (Math.abs(this.pointerNdcX) - dead) / 0.72);
      }
      if (Math.abs(this.pointerNdcY) > dead) {
        pPitch = -Math.sign(this.pointerNdcY) * Math.min(1, (Math.abs(this.pointerNdcY) - dead) / 0.72);
      }
    }

    const yawInput = THREE.MathUtils.clamp(
      this.dragYawInput * 8.2 + pYaw * 0.78 + this.touchInput.steerYaw * 1.18 + (this.gyroEnabled ? this.gyroYaw * 0.85 : 0),
      -1.35,
      1.35,
    );
    const pitchInput = THREE.MathUtils.clamp(
      this.dragPitchInput * 8.2 + pPitch * 0.72 + this.touchInput.steerPitch * 1.08 + (this.gyroEnabled ? this.gyroPitch * 0.82 : 0),
      -1.35,
      1.35,
    );
    this.dragYawInput = THREE.MathUtils.damp(this.dragYawInput, 0, 15, dt);
    this.dragPitchInput = THREE.MathUtils.damp(this.dragPitchInput, 0, 15, dt);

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
      cruiseActive ? 1 : 0,
      cruiseActive ? 1.55 : 3.0,
      dt,
    );

    // Manual steering or braking immediately releases auto-align / auto-cruise
    if ((Math.abs(yawInput) > 0.08 || Math.abs(pitchInput) > 0.08) && (this.autoAlignActive || this.autoCruiseToTargetActive)) {
      this.autoAlignActive = false;
      this.autoCruiseToTargetActive = false;
    }
    if ((brake || Math.abs(fwd) > 0.15) && this.autoCruiseToTargetActive) {
      this.autoCruiseToTargetActive = false;
    }

    let autoCruiseFwd = 0;
    let autoCruiseCap = Infinity;
    let autoCruiseBlendBoost = false;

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
        this.shipQuat.slerp(_alignQuatScratch, 1 - Math.exp(-3.8 * dt)).normalize();
        this.angVel.x = THREE.MathUtils.damp(this.angVel.x, 0, 10, dt);
        this.angVel.y = THREE.MathUtils.damp(this.angVel.y, 0, 10, dt);
        this.angVel.z = THREE.MathUtils.damp(this.angVel.z, 0, 10, dt);

        if (this.autoCruiseToTargetActive) {
          if (ally) {
            // Safe rendezvous envelope: cruise fast far away, taper smoothly into formation at ~110 m
            if (targetDistMeters > 110) {
              autoCruiseFwd = 1;
              autoCruiseBlendBoost = targetDistMeters > 1200;
              autoCruiseCap =
                targetDistMeters < 1200
                  ? Math.max(24, (targetDistMeters - 85) * 0.65)
                  : Math.max(280, targetDistMeters * 0.72);
            } else {
              // Arrived cleanly in formation next to ally!
              this.autoCruiseToTargetActive = false;
              this.autoAlignActive = false;
            }
          } else if (tacticalInfo) {
            // Approach enemy / wreck / asteroid cleanly to 180 m
            if (targetDistMeters > 180) {
              autoCruiseFwd = 1;
              autoCruiseBlendBoost = targetDistMeters > 1800;
              autoCruiseCap = Math.max(40, (targetDistMeters - 130) * 0.65);
            } else {
              this.autoCruiseToTargetActive = false;
              this.autoAlignActive = false;
            }
          } else if (target) {
            const safeStop = Math.max(target.radius * 2.2, 65_000);
            if (targetDistMeters > safeStop) {
              autoCruiseFwd = 1;
              autoCruiseBlendBoost = true;
              autoCruiseCap = Math.max(600, (targetDistMeters - safeStop) * 0.85);
            } else {
              this.autoCruiseToTargetActive = false;
              this.autoAlignActive = false;
            }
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
      // 1. Crisp, responsive angular steering with tight stop damping (scaled by ship upgrades)
      const angRate = (cruiseActive ? 0.98 : 1.48) * this.shipStats.turnMult;
      const rollRate = 1.32 * this.shipStats.turnMult;
      const pitchLambda = Math.abs(pitchInput) < 0.02 ? 12.5 : 10.5;
      const yawLambda = Math.abs(yawInput) < 0.02 ? 12.5 : 10.5;
      this.angVel.x = THREE.MathUtils.damp(this.angVel.x, pitchInput * angRate, pitchLambda, dt);
      this.angVel.y = THREE.MathUtils.damp(this.angVel.y, yawInput * angRate, yawLambda, dt);
      this.angVel.z = THREE.MathUtils.damp(this.angVel.z, roll * rollRate - yawInput * 0.14, 7.6, dt);

      _eulerDelta.set(this.angVel.x * dt, this.angVel.y * dt, this.angVel.z * dt, 'YXZ');
      _quatDelta.setFromEuler(_eulerDelta);
      this.shipQuat.multiply(_quatDelta).normalize();

      // Gentle planetary horizon auto-leveling when flying low in assisted mode
      if (
        this.flightAssist &&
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

    // Scan every body in the system for close gravity-well clearance or direct forward collision-corridor braking
    let minSolidApproach = Infinity;
    let minAnySurfDist = Math.max(0, this.closestSurfaceDist);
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
      const bodyMargin = bodyR + p.params.heightScale * 0.35;
      const directSurf = Math.max(0, centerDist - bodyMargin);
      if (directSurf < minAnySurfDist) minAnySurfDist = directSurf;

      let headingIntoCorridor = directSurf < bodyR * 1.5;
      let corridorSurf = directSurf;
      if (velSq > 1) {
        const vx = this.shipVel.x * lookAheadT;
        const vy = this.shipVel.y * lookAheadT;
        const vz = this.shipVel.z * lookAheadT;
        const segLenSq = vx * vx + vy * vy + vz * vz;
        const negDot = -(rx * vx + ry * vy + rz * vz);
        if (negDot > 0) {
          const tProj = THREE.MathUtils.clamp(negDot / segLenSq, 0, 1);
          const rayDist = Math.hypot(rx + vx * tProj, ry + vy * tProj, rz + vz * tProj);
          if (rayDist < bodyR * 2.6) {
            headingIntoCorridor = true;
            corridorSurf = Math.min(corridorSurf, Math.max(0, rayDist - bodyMargin));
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

    // Also include host star corona perimeter in swept safety braking when heading directly toward it
    const hostStar = this.systemManager.currentSpec.star;
    diffMeters(hostStar.coords, this.floatingOrigin, _tmpDiff);
    {
      const rx = this.shipLocalPos.x - _tmpDiff.x;
      const ry = this.shipLocalPos.y - _tmpDiff.y;
      const rz = this.shipLocalPos.z - _tmpDiff.z;
      const starMargin = hostStar.radius * 1.42;
      const directStarSurf = Math.max(0, Math.hypot(rx, ry, rz) - starMargin);
      let starHeading = directStarSurf < hostStar.radius * 1.5;
      let starSurf = directStarSurf;
      if (velSq > 1) {
        const vx = this.shipVel.x * lookAheadT;
        const vy = this.shipVel.y * lookAheadT;
        const vz = this.shipVel.z * lookAheadT;
        const segLenSq = vx * vx + vy * vy + vz * vz;
        const negDot = -(rx * vx + ry * vy + rz * vz);
        if (negDot > 0) {
          const tProj = THREE.MathUtils.clamp(negDot / segLenSq, 0, 1);
          const rayDist = Math.hypot(rx + vx * tProj, ry + vy * tProj, rz + vz * tProj);
          if (rayDist < hostStar.radius * 2.8) {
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
          } else if (destKind === 'celestial') {
            const safeStop = Math.max(destRadius * 1.9, 25_000);
            const slowZone = Math.max(destRadius * 14.0, 450_000);
            if (dDist < slowZone) {
              const frac = THREE.MathUtils.clamp((dDist - safeStop) / Math.max(1, slowZone - safeStop), 0, 1);
              destApproachCap = Math.max(240, THREE.MathUtils.lerp(240, Math.max(3500, dDist * 0.55), frac * frac));
            }
          }
        }
      }
    }

    const surfDist = minAnySurfDist;
    const MAX_OVERDRIVE_SPEED = LY_METERS * 0.1; // kept strictly for explicit Travel/Cruise button or auto-cruise

    const travelActive = (cruiseActive || autoCruiseBlendBoost) && !brake;
    const analogMoveActive = Boolean(this.touchInput.analogMove) && !cruiseActive && autoCruiseFwd === 0;
    const stickMoveMag = analogMoveActive ? Math.min(1, Math.hypot(this.touchInput.moveX, this.touchInput.moveY)) : 0;

    const inActiveCombat = Boolean(this.combatWorld?.isInCombat());
    const combatFleeActive = Boolean(this.combatWorld?.isFleeActive());
    const MAX_THRUST_RAMP_SEC = 34;
    const holdingTravelThrust = travelActive && !this.inGasGiant && !analogMoveActive && !inActiveCombat;
    if (holdingTravelThrust && surfDist > 1200) {
      this.continuousThrustSec = Math.min(MAX_THRUST_RAMP_SEC, this.continuousThrustSec + dt);
    } else if (!travelActive || brake || fwd < -0.1) {
      this.continuousThrustSec = Math.max(0, this.continuousThrustSec - dt * 28);
    } else {
      this.continuousThrustSec = Math.max(0, this.continuousThrustSec - dt * 10);
    }
    this.boostDuration = travelActive ? this.continuousThrustSec : 0;

    // Continuous exponential curve used ONLY when Travel/Cruise button is active
    let continuousEnvelope: number;
    if (this.continuousThrustSec <= 4.5) {
      const k = this.continuousThrustSec / 4.5;
      continuousEnvelope = THREE.MathUtils.lerp(360, 2400, k * k);
    } else {
      const u = (this.continuousThrustSec - 4.5) / (MAX_THRUST_RAMP_SEC - 4.5);
      continuousEnvelope = Math.min(
        MAX_OVERDRIVE_SPEED,
        2400 * Math.exp(Math.log(MAX_OVERDRIVE_SPEED / 2400) * u),
      );
    }

    // Gravity-well envelope near planets & stars (applies strictly in Travel/Cruise mode)
    let gravityWellCap: number;
    if (this.inGasGiant) {
      gravityWellCap = 360;
    } else if (surfDist < 7000) {
      gravityWellCap = THREE.MathUtils.lerp(240, 1200, surfDist / 7000);
    } else if (surfDist < 110_000) {
      const t = (surfDist - 7000) / 103_000;
      gravityWellCap = THREE.MathUtils.lerp(1200, 380_000, t * t);
    } else {
      gravityWellCap = MAX_OVERDRIVE_SPEED;
    }

    // Distance-independent tactical/combat speed cap (never scales up with planet or target distance!)
    const baseManeuverSpeed = THREE.MathUtils.clamp(
      340 * this.throttleLimit * this.shipStats.thrustMult,
      120,
      620,
    );

    // Progressive left-stick curve for normal/combat flight (fine precision near center, tactical top speed at edge)
    const stickNormalSpeedFromMag = (m: number): number => {
      if (m <= 0.001) return 0;
      if (m <= 0.25) {
        return 1.5 + Math.pow(m / 0.25, 1.8) * 33.5;
      }
      if (m <= 0.62) {
        return 35 * Math.exp(Math.log(160 / 35) * ((m - 0.25) / 0.37));
      }
      return 160 + ((m - 0.62) / 0.38) * Math.max(40, baseManeuverSpeed - 160);
    };

    const normalFlightCap = Math.min(
      baseManeuverSpeed,
      this.inGasGiant ? 260 : Infinity,
      proximitySpeedCap,
    );
    const overdriveCap = travelActive
      ? Math.min(
          Math.max(baseManeuverSpeed, continuousEnvelope) * this.throttleLimit,
          gravityWellCap,
          proximitySpeedCap,
        )
      : normalFlightCap;

    const safeApproachCap = minSolidApproach < Infinity ? Math.max(220, minSolidApproach * 0.55) : Infinity;
    const combinedApproachCap = Math.min(safeApproachCap, destApproachCap);
    const maxCruiseSpeed = travelActive
      ? Math.min(
          Math.max(overdriveCap, Math.min(gravityWellCap, 160_000) * this.throttleLimit),
          combinedApproachCap,
          autoCruiseCap,
          proximitySpeedCap,
        )
      : normalFlightCap;
    const overdriveVisual = travelActive
      ? THREE.MathUtils.clamp((this.continuousThrustSec - 2.2) / 8.5, 0, 1)
      : 0;
    const activeBlend = travelActive
      ? Math.max(this.currentCruiseBlend, overdriveVisual, autoCruiseBlendBoost ? 1 : 0)
      : 0;
    const combatEscapeCap = inActiveCombat ? (combatFleeActive ? 620 : 480) : Infinity;

    const maxSpeed = Math.min(
      combatEscapeCap,
      autoCruiseCap,
      combinedApproachCap,
      analogMoveActive
        ? normalFlightCap
        : THREE.MathUtils.lerp(overdriveCap, maxCruiseSpeed, activeBlend),
    );

    const effectiveFwd = (cruiseActive || autoCruiseFwd > 0) && fwd === 0 ? 1 : fwd;
    const velAlongFwd =
      this.shipVel.x * _vecForward.x + this.shipVel.y * _vecForward.y + this.shipVel.z * _vecForward.z;
    const stickRetroBrake = fwd < -0.22 && velAlongFwd > 140;

    if (brake) {
      this.autoSlowdownActive = false;
      const curSpd = this.shipVel.length();
      // High-speed progressive braking: drops rapidly from near-c/overdrive down to a crisp stop
      let brakeLambda = 7.5;
      if (curSpd > 100_000) {
        const hi = Math.min(1, (Math.log10(curSpd) - 5) / 5);
        brakeLambda = THREE.MathUtils.lerp(11.5, 18.0, hi);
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
    } else if (analogMoveActive && keyFwd === 0 && keyRight === 0 && keyUp === 0) {
      // Progressive long-travel joystick velocity control (smooth, dosable acceleration & gentle release)
      const targetStickSpeed = Math.min(
        stickNormalSpeedFromMag(stickMoveMag),
        maxSpeed,
      );
      if (stickMoveMag > 0.001) {
        const invMag = 1 / Math.max(0.0001, Math.hypot(this.touchInput.moveX, this.touchInput.moveY));
        const nx = this.touchInput.moveX * invMag;
        const ny = this.touchInput.moveY * invMag;
        _vecWish.set(0, 0, 0);
        _vecWish.addScaledVector(_vecForward, ny * targetStickSpeed);
        _vecWish.addScaledVector(_vecRight, nx * targetStickSpeed);

        const curSpeed = this.shipVel.length();
        const isSlowing = targetStickSpeed < curSpeed * 0.96 || stickRetroBrake;
        const baseLambda = isSlowing
          ? curSpeed > 50_000
            ? 8.5
            : 4.2
          : targetStickSpeed <= 45
            ? 2.2
            : targetStickSpeed <= 180
              ? 1.85
              : 1.55;
        const dampRate = baseLambda * this.shipStats.accelMult * (isSlowing ? 1.0 : proximityAccelMult);
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, _vecWish.x, dampRate, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, _vecWish.y, dampRate, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, _vecWish.z, dampRate, dt);
      } else if (this.flightAssist) {
        const stopLambda = preSpeed > 50_000 ? 3.8 : 1.35;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, stopLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, stopLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, stopLambda, dt);
        if (this.shipVel.lengthSq() < 0.25) {
          this.shipVel.set(0, 0, 0);
        }
      }

      const postSpeed = this.shipVel.length();
      if (postSpeed > maxSpeed) {
        const decelLambda = postSpeed > combinedApproachCap * 1.15 ? 16.0 : 8.0;
        const nextSpd = THREE.MathUtils.damp(postSpeed, maxSpeed, decelLambda, dt);
        this.shipVel.multiplyScalar(nextSpd / postSpeed);
        this.autoSlowdownActive = combinedApproachCap < Infinity && postSpeed > combinedApproachCap * 1.02;
      } else {
        this.autoSlowdownActive = false;
      }
    } else {
      const maneuverAccel =
        68 * this.throttleLimit * this.shipStats.accelMult * proximityAccelMult;
      const dynamicAccel = Math.max(maneuverAccel, maxSpeed * 1.05 * proximityAccelMult);
      const thrustAccel = travelActive
        ? THREE.MathUtils.lerp(
            maneuverAccel,
            dynamicAccel,
            Math.max(activeBlend, this.continuousThrustSec > 2.2 ? 0.65 : 0),
          )
        : maneuverAccel;
      const strafeAccel =
        50 * this.throttleLimit * this.shipStats.accelMult * proximityAccelMult;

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

      // Subtle local planetary gravity pull in low orbit (non-cruise, tactile orbital weight)
      if (
        !cruiseActive &&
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
        const dampLambda = this.inGasGiant ? 1.85 : effectiveFwd !== 0 || right !== 0 || up !== 0 ? 0.58 : 0.68;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, dampLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, dampLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, dampLambda, dt);
      }

      const curSpeed = this.shipVel.length();
      if (curSpeed > maxSpeed) {
        // Rapid safety & destination-approach deceleration so the ship glides into arrival cleanly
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

    const stepDx = this.shipLocalPos.x - prevPosX;
    const stepDy = this.shipLocalPos.y - prevPosY;
    const stepDz = this.shipLocalPos.z - prevPosZ;
    const stepLenSq = stepDx * stepDx + stepDy * stepDy + stepDz * stepDz;

    for (let i = 0; i < this.systemManager.planets.length; i++) {
      const p = this.systemManager.planets[i];
      diffMeters(p.coords, this.floatingOrigin, _tmpDiff);
      const isGas = p.params.biome === 'gas-giant';

      // Swept ray-sphere guard strictly against sub-crust core tunneling (surface clearance = 34m below)
      if (!isGas && stepLenSq > 1) {
        const relX = prevPosX - _tmpDiff.x;
        const relY = prevPosY - _tmpDiff.y;
        const relZ = prevPosZ - _tmpDiff.z;
        const tProj = THREE.MathUtils.clamp(-(relX * stepDx + relY * stepDy + relZ * stepDz) / stepLenSq, 0, 1);
        const closestX = relX + stepDx * tProj;
        const closestY = relY + stepDy * tProj;
        const closestZ = relZ + stepDz * tProj;
        const guardR = Math.max(p.params.radius * 0.992, p.params.radius - Math.max(300, p.params.heightScale * 0.35));
        const closestDistSq = closestX * closestX + closestY * closestY + closestZ * closestZ;
        if (closestDistSq < guardR * guardR) {
          const postDistSq =
            (this.shipLocalPos.x - _tmpDiff.x) ** 2 +
            (this.shipLocalPos.y - _tmpDiff.y) ** 2 +
            (this.shipLocalPos.z - _tmpDiff.z) ** 2;
          if (postDistSq < guardR * guardR || (tProj > 0.001 && tProj < 0.999)) {
            const cDist = Math.sqrt(closestDistSq) || 1;
            const scaleOut = (guardR + 25) / cDist;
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
        const minClearance = isGas ? -p.params.radius * 0.48 : 34;
        if (altCheck.altitudeAboveSurface < minClearance) {
          const push = minClearance - altCheck.altitudeAboveSurface;
          this.shipLocalPos.addScaledVector(altCheck.surfaceNormal, push);
          const inwardSpeed = this.shipVel.dot(altCheck.surfaceNormal);
          if (inwardSpeed < 0) {
            this.shipVel.addScaledVector(altCheck.surfaceNormal, -inwardSpeed * 1.12);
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
    if (this.shipLocalPos.lengthSq() > ORIGIN_RECENTER_THRESHOLD * ORIGIN_RECENTER_THRESHOLD) {
      const ox = this.shipLocalPos.x;
      const oy = this.shipLocalPos.y;
      const oz = this.shipLocalPos.z;
      addMetersInPlace(this.floatingOrigin, ox, oy, oz);
      this.shipLocalPos.set(0, 0, 0);
      this.combatWorld?.shiftOrigin(ox, oy, oz);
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

      const cellKey = systemCellKey(
        this.floatingOrigin.galaxy,
        this.floatingOrigin.sector,
        this.floatingOrigin.system,
      );
      if (cellKey !== this.systemManager.currentSpec.key) {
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

    this.audio.update(speedRatio, throttleVisual, cruiseActive, 0);
  }

  private updateCamera(dt: number): void {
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
    const superluminalRumble = cRatio > 0.8 ? Math.min(0.042, Math.log10(1 + cRatio) * 0.01) : 0;
    const combatHitShake =
      this.lastCombatTelemetry && this.lastCombatTelemetry.damageFlash > 0.05
        ? this.lastCombatTelemetry.damageFlash * 0.22
        : 0;
    this.weaponShake = THREE.MathUtils.damp(this.weaponShake, 0, 13.5, dt);
    const shakeAmp = atmoRumble + warpRumble + superluminalRumble + combatHitShake + this.weaponShake;
    const shakeX = shakeAmp > 0.001 ? Math.sin(this.elapsed * 53.0) * shakeAmp : 0;
    const shakeY = shakeAmp > 0.001 ? Math.cos(this.elapsed * 67.3) * shakeAmp * 0.85 : 0;

    let targetFov = 54 + speedNorm * 6 + this.currentCruiseBlend * 14 + relativisticFov;
    if (this.hyperspacePhase === 'charge') targetFov = 48;
    else if (this.hyperspacePhase === 'tunnel') targetFov = 96;
    else if (this.hyperspacePhase === 'exit') targetFov = 58;

    if (this.cameraMode === 'cockpit') {
      // Adaptive cockpit height framing across default Éole-X and custom 0.5×–2.5× ships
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
      const portraitPull = aspect < 1.0 ? Math.min(1.52, 1.0 + (1.0 - aspect) * 0.86) : 1.0;
      const baseBack = m.camBack * 0.76 * portraitPull;
      const baseUp = m.camUp * 0.82 * (1.0 + (portraitPull - 1.0) * 0.36);
      let backDist =
        baseBack + speedNorm * 6.9 * m.scale + this.currentCruiseBlend * 7.6 * m.scale;
      let upDist =
        baseUp + speedNorm * 0.9 * m.scale - this.currentCruiseBlend * 0.55 * m.scale;

      if (this.hyperspacePhase === 'charge') {
        backDist = baseBack * 0.92;
        upDist = baseUp * 0.88;
      } else if (this.hyperspacePhase === 'tunnel') {
        backDist = baseBack * 1.28;
        upDist = baseUp * 0.76;
      } else if (this.hyperspacePhase === 'exit') {
        backDist = baseBack * 1.04;
        upDist = baseUp * 0.9;
      }

      _camOffset.set(shakeX, upDist + shakeY, backDist).applyQuaternion(this.shipQuat);
      _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
      _camOffset.addScaledVector(_vecRight, -this.angVel.y * 1.15);

      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);
      // Aim slightly above the prow so the spacecraft sits lower in frame and leaves the forward combat vista wide open
      const lookUp = (m.camLookUp + 1.65 * m.scale) * (aspect < 1.0 ? 1.15 : 1.0);
      _camLookTarget.copy(_vecForward).multiplyScalar(22).addScaledVector(_vecUp, lookUp);

      const posLambda = this.hyperspacePhase !== 'idle' ? 12 : this.isSoftwareGl ? 12 : 8.5;
      const lookLambda = this.hyperspacePhase !== 'idle' ? 14 : this.isSoftwareGl ? 15 : 11.0;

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
      const bankRoll = THREE.MathUtils.clamp(-this.angVel.y * 0.16, -0.18, 0.18);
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
    if (force || sysKey !== this.lastDestSystemKey || now - this.lastDestRefreshTime > 550) {
      const allTargets = this.systemManager.getSelectableTargets(
        this.floatingOrigin,
        this.camera.position,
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
            this.camera.position,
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
          : this.currentCruiseBlend > 0.35 || this.autoCruiseToTargetActive
            ? 'cruise'
            : 'maneuver';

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

    this.onTelemetry({
      speed,
      speedValue: fmt.value,
      speedUnit: fmt.unit,
      throttleLimit: this.throttleLimit,
      mode,
      flightAssist: this.flightAssist,
      cruiseToggle: this.cruiseToggle,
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
      originShifts: this.originShifts,
      audioEnabled: this.audio.isEnabled(),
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
      blasterCount: this.shipMetrics.blasterCount,
      turretCount: this.shipMetrics.turretCount,
      isCarrier: this.shipMetrics.isCarrier,
      autoSlowdown: this.autoSlowdownActive,
      nearEntityMode: this.nearEntityMode,
      perf: this.lastPerfMetrics,
    });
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
            this.camera.position,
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
    frame.combatMarkers = c?.markers ?? [];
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
    this.boostDuration = 0;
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

    this.camRelPos.set(0, this.shipMetrics.camUp, this.shipMetrics.camBack).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, 0.4, -18).applyQuaternion(this.shipQuat);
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

      // ALWAYS render remote players as real 3D spacecraft (custom sculpted ship OR real Éole-X) — never blue cones!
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
        if (desiredCode !== '0') {
          const decoded = decodeShipCode(desiredCode);
          vis.assembly = buildCustomSpacecraft(
            decoded,
            this.seedInt + peer.slot * 97,
            this.textures.thrusterPlume,
            this.maxAnisotropy,
            this.textures.nozzleGlow,
            true,
            true, // lightweight mode: zero extra PBR canvas textures per ally
          );
        } else {
          vis.assembly = buildSpacecraft(
            {
              ...DEFAULT_SHIP_CONFIG,
              accentColor: peer.colorHex,
              cruiseThrusterColor: peer.colorHex,
            },
            this.seedInt + peer.slot * 97,
            this.textures.thrusterPlume,
            this.maxAnisotropy,
            this.textures.nozzleGlow,
            true,
          );
        }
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

      // Render true 3D spacecraft out to 65 km so friends' builds are always unmistakable
      const showMesh = realDist < 65_000;
      if (vis.assembly) {
        vis.assembly.group.visible = showMesh;
        if (showMesh) {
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

      // Hide glowing sprite completely at close range (< 380 m) so the friend's sculpted hull is 100% clear
      if (realDist < 380) {
        vis.sprite.visible = false;
      } else {
        vis.sprite.visible = true;
        const renderDist = vis.smoothPos.distanceTo(this.camera.position);
        const glowScale = Math.max(3.5, renderDist * 0.018);
        vis.sprite.scale.setScalar(glowScale);
        vis.spriteMat.opacity = realDist < 1500 ? 0.55 : 0.88;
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

  public getMapSnapshot(): MapSnapshot {
    const spec = this.systemManager.currentSpec;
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
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.unbindEvents();
    this.audio.dispose();
    this.playerShieldRig?.dispose();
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
    this.atmoSkyMesh?.geometry.dispose();
    this.atmoSkyMat?.dispose();
    this.env?.dispose();
    this.textures?.dispose();
    this.envTexture?.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
