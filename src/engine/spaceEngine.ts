import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SpaceAudio } from './audio';
import {
  addMetersInPlace,
  cloneCoords,
  createCoords,
  diffMeters,
  formatCoordsCompact,
  formatDistance,
  formatLocalOffset,
  formatSpeed,
  ORIGIN_RECENTER_THRESHOLD,
  type FloatVec3,
  type HierarchicalCoords,
} from './coordinates';
import { DEFAULT_SEED_STRING, hashIntegers, hashString, SeededRng } from './hash';
import { HyperspaceEffect } from './hyperspaceEffect';
import type { ProceduralPlanet } from './proceduralPlanet';
import { buildSpacecraft, type SpacecraftAssembly } from './shipBuilder';
import { buildSpaceEnvironment, type SpaceEnvironment } from './spaceEnvironment';
import { getSpectralTempK, systemCellKey } from './starSystemGenerator';
import {
  StarSystemManager,
  type SelectableCelestialTarget,
} from './starSystemManager';
import { createSpaceTextures, type SpaceTextureSet } from './textures';
import {
  DEFAULT_SHIP_CONFIG,
  type CameraMode,
  type FlightMode,
  type FlightTelemetry,
  type HyperspacePhase,
  type MapSnapshot,
  type RcsInput,
  type TouchFlightInput,
} from './types';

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
  capabilities: { getMaxAnisotropy: () => number };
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
  private keyLight!: THREE.DirectionalLight;
  private audio = new SpaceAudio();
  private atmosFog = new THREE.FogExp2(0x1f4b78, 0);
  private gasDiveMesh!: THREE.Mesh;
  private gasDiveMat!: THREE.ShaderMaterial;

  private currentSunDir = new THREE.Vector3(0.68, 0.24, -0.69).normalize();
  private closestBody: ProceduralPlanet | null = null;
  private closestSurfaceDist = 1e7;
  private inGasGiant = false;
  private lastAltInfo = {
    planetName: 'Aurelia IV',
    altitude: 300_000,
    inAtmosphere: false,
    activePatches: 0,
    maxActiveLod: 0,
  };

  // Hierarchical floating-origin world state
  private floatingOrigin: HierarchicalCoords = createCoords();
  private shipLocalPos = new THREE.Vector3(0, 0, 0);
  private shipQuat = new THREE.Quaternion();
  private shipVel = new THREE.Vector3(0, 0, -28);
  private angVel = new THREE.Vector3(0, 0, 0);

  private originShifts = 0;
  private sectorJumpCount = 0;

  // Celestial targeting & cinematic hyperspace state
  private selectedTargetId: string | null = null;
  private hyperspacePhase: HyperspacePhase = 'idle';
  private hyperspaceTimer = 0;
  private hyperspaceSwapped = false;
  private hyperspaceFlash = 0;
  private hyperspaceTarget: SelectableCelestialTarget | null = null;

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
  };
  private gyroEnabled = false;
  private gyroBaselineBeta: number | null = null;
  private gyroBaselineGamma: number | null = null;
  private gyroYaw = 0;
  private gyroPitch = 0;

  // Camera spring chase & Star Citizen cockpit view state (ship-relative offsets eliminate boost velocity lag!)
  private cameraMode: CameraMode = 'chase';
  private camPos = new THREE.Vector3(0, 4.35, 17.4);
  private camLook = new THREE.Vector3(0, 0.3, -16);
  private camRelPos = new THREE.Vector3(0, 4.35, 17.4);
  private camRelLook = new THREE.Vector3(0, 0.3, -16);
  private camFov = 54;
  private tabHidden = typeof document !== 'undefined' ? document.hidden : false;

  // Timing & telemetry throttling
  private lastTime = 0;
  private elapsed = 0;
  private lastTelemetryTime = 0;
  private lastInputTime = 0;
  private contextLostHandler: ((e: Event) => void) | null = null;
  private contextRestoredHandler: (() => void) | null = null;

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
    // Cap mobile pixel ratio to 1.35 to drastically lower mobile GPU thermal load while keeping crisp edges
    const pixelRatio = this.isSoftwareGl ? 1 : this.isMobile ? Math.min(dpr, 1.35) : Math.min(dpr, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.enabled = !this.isSoftwareGl && !this.isMobile;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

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

    // On mobile, render directly to hardware MSAA backbuffer (razor-sharp edges + zero extra FBO VRAM + zero hyperspace crash!).
    // On desktop, enable 4x MSAA HalfFloat EffectComposer with restrained selective HDR bloom.
    if (!this.isSoftwareGl && !this.isMobile && renderer instanceof THREE.WebGLRenderer) {
      try {
        const rt = new THREE.WebGLRenderTarget(
          Math.max(1, Math.floor(width * pixelRatio)),
          Math.max(1, Math.floor(height * pixelRatio)),
          {
            type: THREE.HalfFloatType,
            samples: 4,
          },
        );
        const composer = new EffectComposer(renderer, rt);
        composer.setPixelRatio(pixelRatio);
        composer.setSize(width, height);
        composer.addPass(new RenderPass(this.scene, this.camera));

        const bloom = new UnrealBloomPass(
          new THREE.Vector2(Math.max(1, width >> 1), Math.max(1, height >> 1)),
          0.14,
          0.28,
          1.45,
        );
        composer.addPass(bloom);
        composer.addPass(new OutputPass());

        this.composerTarget = rt;
        this.bloomPass = bloom;
        this.composer = composer;
      } catch {
        this.composer = null;
      }
    }

    const maxAniso = renderer.capabilities?.getMaxAnisotropy?.() ?? 4;

    // 3. Build permanent starfield + Milky Way dome, star system manager, hyperspace tunnel, and ship
    this.textures = createSpaceTextures(this.seedInt, maxAniso);
    this.env = buildSpaceEnvironment(this.seedInt, this.textures, this.isMobile);
    this.scene.add(this.env.skyGroup);

    // Volumetric swirling gas-giant cloud immersion dome (occludes skybox/stars inside gas giants)
    const gasDiveGeo = new THREE.SphereGeometry(48, 28, 18);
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

    // Physically calibrated host-star directional key light + deep-space ambient + cool ship rim light
    const keyLight = new THREE.DirectionalLight(0xfff3dd, 2.1);
    keyLight.position.set(100, 40, -100);
    keyLight.castShadow = !this.isSoftwareGl && !this.isMobile;
    keyLight.shadow.mapSize.set(1024, 1024);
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

    const hemiFill = new THREE.HemisphereLight(0x45668f, 0x080d18, 0.24);
    this.scene.add(hemiFill);

    const rimLight = new THREE.DirectionalLight(0x7ca2d6, 0.48);
    rimLight.position.set(-90, 42, 85);
    this.scene.add(rimLight);

    // Existing spacecraft (preserved intact)
    this.ship = buildSpacecraft(
      DEFAULT_SHIP_CONFIG,
      this.seedInt,
      this.textures.thrusterPlume,
      maxAniso,
      this.textures.starPoint,
    );
    this.scene.add(this.ship.group);

    // Multi-planet star system manager + cinematic hyperspace effect
    this.systemManager = new StarSystemManager(this.seedInt, this.isMobile, maxAniso, this.textures);
    this.scene.add(this.systemManager.group);

    this.hyperspaceFx = new HyperspaceEffect(this.seedInt, this.isMobile);
    this.scene.add(this.hyperspaceFx.group);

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
  }

  private applySystemLighting(): void {
    const star = this.systemManager.currentSpec.star;
    this.keyLight.color.setHex(star.lightHex);
    this.keyLight.intensity = star.lightIntensity;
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

    this.camRelPos.set(0, 4.35, 17.4).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, 0.3, -16).applyQuaternion(this.shipQuat);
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
    const standoff = planet.params.radius * 2.25 + 6500;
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

    this.camRelPos.set(0, 4.35, 17.4).applyQuaternion(this.shipQuat);
    this.camRelLook.set(0, 0.3, -16).applyQuaternion(this.shipQuat);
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
    } else if (!this.disposed) {
      this.lastTime = performance.now();
      this.scheduleNextFrame();
    }
  };

  private markActive(): void {
    this.lastInputTime = performance.now();
  }

  private handleResize = (): void => {
    if (!this.renderer || !this.camera) return;
    const width = this.mount.clientWidth || window.innerWidth;
    const height = this.mount.clientHeight || window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    const pixelRatio = this.isSoftwareGl ? 1 : this.isMobile ? Math.min(dpr, 1.35) : Math.min(dpr, 2);
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height);
    if (this.composer) {
      this.composer.setPixelRatio(pixelRatio);
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(Math.max(1, width >> 1), Math.max(1, height >> 1));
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
      if (code === 'KeyJ' || code === 'Enter') this.triggerHyperspaceJump();
      if (code === 'KeyR') this.resetToOrigin();
      if (code === 'KeyO') this.goToLowOrbit();
      if (code === 'KeyU') this.toggleAudio();
      if (code === 'KeyV') this.togglePointerSteer();
      if (code === 'Escape') {
        this.selectedTargetId = null;
        this.publishTelemetry(true);
      }
      if (code === 'Tab') {
        e.preventDefault();
        this.cycleTarget();
      }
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
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (e.target !== this.renderer?.domElement) return;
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

  /**
   * Projects every planet, moon, and every single visible galactic star into screen space
   * and selects the celestial body tapped by the player.
   */
  private pickCelestialAtScreen(clientX: number, clientY: number, isTouch: boolean): void {
    if (!this.camera || !this.systemManager) return;
    const rect = this.mount.getBoundingClientRect();
    const tapX = clientX - rect.left;
    const tapY = clientY - rect.top;
    const w = rect.width || window.innerWidth;
    const h = rect.height || window.innerHeight;

    const bestTarget = this.systemManager.pickTargetAtScreen(
      this.camera,
      tapX,
      tapY,
      w,
      h,
      isTouch,
      this.floatingOrigin,
    );

    this.selectedTargetId = bestTarget ? bestTarget.id : null;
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
      this.touchInput.boost
    ) {
      this.markActive();
    }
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
    this.markActive();
    this.publishTelemetry(true);
  }

  /** Directly selects any planet, moon, or neighboring star by ID (from Menu destination list). */
  public selectTargetById(id: string | null): void {
    if (this.hyperspacePhase !== 'idle') return;
    this.selectedTargetId = id;
    this.markActive();
    this.publishTelemetry(true);
  }

  private resolveSelectedTarget(): SelectableCelestialTarget | null {
    if (!this.selectedTargetId || !this.systemManager) return null;
    return this.systemManager.findTargetById(
      this.floatingOrigin,
      this.camera.position,
      this.selectedTargetId,
    );
  }

  private canJumpToTarget(target: SelectableCelestialTarget | null): boolean {
    if (!target || this.hyperspacePhase !== 'idle') return false;
    if (target.isHostStar) {
      return target.realDist > Math.max(target.radius * 4.5, 450_000);
    }
    if (target.kind === 'star' || target.kind === 'galaxy') return true;
    // Allow hyperspace jump to any planet/moon when beyond ~2.0 planetary radii
    return target.realDist > Math.max(target.radius * 2.0, 55_000);
  }

  /**
   * Launches a cinematic 3-phase hyperspace jump to the currently targeted star, planet, or moon.
   */
  public triggerHyperspaceJump(): void {
    const target = this.resolveSelectedTarget();
    if (!this.canJumpToTarget(target) || !target) return;

    this.hyperspaceTarget = target;
    this.hyperspacePhase = 'charge';
    this.hyperspaceTimer = 0;
    this.hyperspaceSwapped = false;
    this.hyperspaceFlash = 0;
    this.cruiseToggle = false;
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
    if (this.disposed || !this.renderer || this.tabHidden) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed && !this.tabHidden) this.tick();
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
    const res = this.systemManager.update(
      this.floatingOrigin,
      this.camPos,
      this.shipLocalPos,
      this.elapsed,
    );
    this.currentSunDir.copy(res.sunDirection);
    this.closestBody = res.closestBody;
    this.closestSurfaceDist = res.closestSurfaceDist;

    if (res.closestBody && res.closestAltInfo) {
      const alt = res.closestAltInfo.altitudeAboveSurface;
      const radius = res.closestBody.params.radius;
      const isGasGiant = res.closestBody.params.biome === 'gas-giant';

      this.lastAltInfo.planetName = res.closestBody.params.name;
      this.lastAltInfo.altitude = alt;
      this.lastAltInfo.inAtmosphere = res.closestAltInfo.inAtmosphere;
      this.lastAltInfo.activePatches = res.activePatches;
      this.lastAltInfo.maxActiveLod = res.activeLod;

      if (isGasGiant) {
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
        // Soft aerial perspective haze inside lower atmosphere of non-airless solid worlds
        const isAirless = res.closestBody.params.biome === 'rocky-arid' && res.closestBody.params.isMoon;
        if (!isAirless && alt < 2800) {
          this.atmosFog.color.setHex(res.closestBody.params.atmosphereColor);
          const hazeT = THREE.MathUtils.clamp((2600 - alt) / 2400, 0, 1);
          this.atmosFog.density = hazeT * 0.00022;
        } else {
          this.atmosFog.density = 0;
        }
      }
    } else {
      this.inGasGiant = false;
      this.gasDiveMesh.visible = false;
      this.lastAltInfo.altitude = 1e8;
      this.lastAltInfo.inAtmosphere = false;
      this.atmosFog.density = 0;
    }
  }

  private stepHyperspace(dt: number): void {
    this.hyperspaceTimer += dt;
    const CHARGE_DUR = 1.05;
    const TUNNEL_DUR = 1.85;
    const EXIT_DUR = 0.9;

    const target = this.hyperspaceTarget;
    if (!target) {
      this.hyperspacePhase = 'idle';
      this.hyperspaceFlash = 0;
      return;
    }

    if (this.hyperspacePhase === 'charge') {
      const p = Math.min(1, this.hyperspaceTimer / CHARGE_DUR);
      // Smoothly align nose toward the targeted star / planet
      diffMeters(target.coords, this.floatingOrigin, _tmpDiff);
      const d = Math.hypot(_tmpDiff.x, _tmpDiff.y, _tmpDiff.z) || 1;
      _tmpTargetDir.set(_tmpDiff.x / d, _tmpDiff.y / d, _tmpDiff.z / d);
      _tmpLookMat.lookAt(_originZero, _tmpTargetDir, _worldUp);
      _tmpTargetQuat.setFromRotationMatrix(_tmpLookMat);
      this.shipQuat.slerp(_tmpTargetQuat, 1 - Math.exp(-6.5 * dt));

      this.currentCruiseBlend = THREE.MathUtils.damp(this.currentCruiseBlend, 1, 5, dt);
      this.shipVel.multiplyScalar(Math.exp(-2.8 * dt));
      this.hyperspaceFlash = Math.pow(p, 3.2) * 0.35;

      this.hyperspaceFx.update('charge', p, this.shipLocalPos, this.shipQuat, dt);
      this.audio.update(0.8, 1.0, true, p * 0.65);

      if (this.hyperspaceTimer >= CHARGE_DUR) {
        this.hyperspacePhase = 'tunnel';
        this.hyperspaceTimer = 0;
      }
    } else if (this.hyperspacePhase === 'tunnel') {
      const p = Math.min(1, this.hyperspaceTimer / TUNNEL_DUR);
      this.currentCruiseBlend = 1;

      // Restrained cyan slipstream flash masks the instant GPU-shader system swap cleanly
      const distFromPeak = Math.abs(p - 0.56);
      this.hyperspaceFlash = Math.max(0, 1 - distFromPeak / 0.24) * 0.58;

      if (!this.hyperspaceSwapped && p >= 0.54) {
        this.hyperspaceSwapped = true;
        this.executeHyperspaceArrival(target);
      }

      this.hyperspaceFx.update('tunnel', p, this.shipLocalPos, this.shipQuat, dt);
      this.audio.update(1.0, 1.0, true, 1.0);

      if (this.hyperspaceTimer >= TUNNEL_DUR) {
        this.hyperspacePhase = 'exit';
        this.hyperspaceTimer = 0;
      }
    } else if (this.hyperspacePhase === 'exit') {
      const p = Math.min(1, this.hyperspaceTimer / EXIT_DUR);
      this.hyperspaceFlash = Math.max(0, (1 - p) * 0.25);
      this.currentCruiseBlend = THREE.MathUtils.damp(this.currentCruiseBlend, 0, 4.8, dt);

      // Gentle arrival glide forward
      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      const glideSpeed = THREE.MathUtils.lerp(420, 62, p);
      this.shipVel.copy(_vecForward).multiplyScalar(glideSpeed);
      this.shipLocalPos.addScaledVector(this.shipVel, dt);

      this.hyperspaceFx.update('exit', p, this.shipLocalPos, this.shipQuat, dt);
      this.audio.update(0.5 * (1 - p), 0.3, false, (1 - p) * 0.5);

      if (this.hyperspaceTimer >= EXIT_DUR) {
        this.hyperspacePhase = 'idle';
        this.hyperspaceTimer = 0;
        this.hyperspaceFlash = 0;
        this.hyperspaceTarget = null;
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
        const safeDist = Math.max(star.radius * 3.8, 1_800_000);
        const rightVec = new THREE.Vector3().crossVectors(arrivalFwd, _worldUp);
        if (rightVec.lengthSq() < 1e-4) rightVec.crossVectors(arrivalFwd, new THREE.Vector3(1, 0, 0));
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
        this.camRelPos.set(0, 4.35, 17.4).applyQuaternion(this.shipQuat);
        this.camRelLook.set(0, 0.3, -16).applyQuaternion(this.shipQuat);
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
    if (this.disposed || !this.renderer || this.tabHidden) return;

    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    if (this.hyperspacePhase !== 'idle') {
      this.stepHyperspace(dt);
    } else {
      this.stepPhysics(dt);
    }

    this.updateCamera(dt);

    // Infinite sky, Milky Way & gas-giant immersion shell strictly follow camera position
    this.env.skyGroup.position.copy(this.camera.position);
    this.gasDiveMesh.position.copy(this.camera.position);

    // Bake equirectangular skybox once per galaxy offset before drawing scene
    if (this.renderer instanceof THREE.WebGLRenderer) {
      this.env.bakeIfNeeded(this.renderer);
    }

    // Update active star system (planets, moons, host star, neighbor stars) & dynamic sunlight
    this.updateSystemState();

    this.keyLight.target.position.copy(this.shipLocalPos);
    this.keyLight.position.copy(this.shipLocalPos).addScaledVector(this.currentSunDir, 180);

    if (this.composer && !this.isSoftwareGl) {
      if (this.bloomPass) {
        const targetStrength =
          this.hyperspacePhase === 'tunnel'
            ? 0.34
            : this.hyperspacePhase === 'charge'
              ? 0.24
              : 0.16 + this.currentCruiseBlend * 0.04;
        this.bloomPass.strength = THREE.MathUtils.damp(this.bloomPass.strength, targetStrength, 6, dt);
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (now - this.lastTelemetryTime > 100) {
      this.publishTelemetry(false);
      this.lastTelemetryTime = now;
    }

    this.scheduleNextFrame();
  }

  private stepPhysics(dt: number): void {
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
      this.dragYawInput * 8.2 + pYaw * 0.78 + this.touchInput.steerYaw * 0.76 + (this.gyroEnabled ? this.gyroYaw * 0.75 : 0),
      -1.2,
      1.2,
    );
    const pitchInput = THREE.MathUtils.clamp(
      this.dragPitchInput * 8.2 + pPitch * 0.72 + this.touchInput.steerPitch * 0.7 + (this.gyroEnabled ? this.gyroPitch * 0.72 : 0),
      -1.2,
      1.2,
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

    // 1. Smooth, weighted angular inertia (calm and accurate aiming on touch & desktop)
    const angRate = cruiseActive ? 0.62 : 0.94;
    const rollRate = 1.22;
    this.angVel.x = THREE.MathUtils.damp(this.angVel.x, pitchInput * angRate, 7.2, dt);
    this.angVel.y = THREE.MathUtils.damp(this.angVel.y, yawInput * angRate, 7.2, dt);
    this.angVel.z = THREE.MathUtils.damp(this.angVel.z, roll * rollRate - yawInput * 0.22, 6.2, dt);

    _eulerDelta.set(this.angVel.x * dt, this.angVel.y * dt, this.angVel.z * dt, 'YXZ');
    _quatDelta.setFromEuler(_eulerDelta);
    this.shipQuat.multiply(_quatDelta).normalize();

    // 2. Gravity-well-adaptive interplanetary cruise + swept proximity braking (zero tunneling)
    _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
    _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
    _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);

    // Scan every body in the system for both radial surface distance & forward velocity trajectory clearance
    let minSolidApproach = Infinity;
    let minAnySurfDist = Math.max(0, this.closestSurfaceDist);
    const velSq = this.shipVel.lengthSq();
    const lookAheadT = dt * 3.5;

    for (let i = 0; i < this.systemManager.planets.length; i++) {
      const p = this.systemManager.planets[i];
      diffMeters(p.coords, this.floatingOrigin, _tmpDiff);
      const rx = this.shipLocalPos.x - _tmpDiff.x;
      const ry = this.shipLocalPos.y - _tmpDiff.y;
      const rz = this.shipLocalPos.z - _tmpDiff.z;
      const centerDist = Math.hypot(rx, ry, rz);
      const bodyMargin = p.params.radius * 1.05;
      const directSurf = Math.max(0, centerDist - bodyMargin);
      if (directSurf < minAnySurfDist) minAnySurfDist = directSurf;

      let sweptSurf = directSurf;
      if (velSq > 1) {
        const vx = this.shipVel.x * lookAheadT;
        const vy = this.shipVel.y * lookAheadT;
        const vz = this.shipVel.z * lookAheadT;
        const segLenSq = vx * vx + vy * vy + vz * vz;
        const tProj = THREE.MathUtils.clamp(-(rx * vx + ry * vy + rz * vz) / segLenSq, 0, 1);
        const cx = rx + vx * tProj;
        const cy = ry + vy * tProj;
        const cz = rz + vz * tProj;
        const raySurf = Math.max(0, Math.hypot(cx, cy, cz) - bodyMargin);
        if (raySurf < sweptSurf) sweptSurf = raySurf;
      }

      if (p.params.biome !== 'gas-giant') {
        if (sweptSurf < minSolidApproach) minSolidApproach = sweptSurf;
      } else if (directSurf > 0 && directSurf < minSolidApproach) {
        minSolidApproach = directSurf;
      }
    }

    const surfDist = minAnySurfDist;
    if (cruiseActive && !this.inGasGiant && surfDist > 14_000) {
      this.boostDuration = Math.min(28, this.boostDuration + dt);
    } else {
      this.boostDuration = Math.max(0, this.boostDuration - dt * (brake ? 14 : 6.0));
    }

    // Smooth maneuver envelope: 240 m/s near surface, scaling gently up to 2.2 km/s in deep orbit
    const maxManeuverSpeed = THREE.MathUtils.clamp(240 + surfDist * 0.0038, 240, 2200) * this.throttleLimit;

    // Gravity-well cruise + progressive controllable Boost ramp:
    // - Inside gas-giant clouds or < 3 km: smooth sub-orbital speed (180..750 m/s)
    // - 3 km -> 60 km: 750 m/s -> 22 km/s
    // - Open space > 60 km: progressive smooth power curve that reaches supercruise cleanly without snapping out of control
    let adaptiveCruise: number;
    if (this.inGasGiant) {
      adaptiveCruise = 340;
    } else if (surfDist < 3000) {
      adaptiveCruise = THREE.MathUtils.lerp(180, 750, surfDist / 3000);
    } else if (surfDist < 60_000) {
      const t = (surfDist - 3000) / 57_000;
      adaptiveCruise = THREE.MathUtils.lerp(750, 22_000, t * t);
    } else {
      const baseDeep = THREE.MathUtils.clamp(22_000 + (surfDist - 60_000) * 0.12, 22_000, 680_000);
      const boostRamp = 1 + Math.pow(this.boostDuration * 0.24, 2.75);
      adaptiveCruise = Math.min(1.2e12, baseDeep * boostRamp);
    }
    const safeApproachCap = minSolidApproach < Infinity ? Math.max(260, minSolidApproach * 0.36) : Infinity;
    const maxCruiseSpeed = Math.min(adaptiveCruise * this.throttleLimit, safeApproachCap);
    const maxSpeed = THREE.MathUtils.lerp(maxManeuverSpeed, maxCruiseSpeed, this.currentCruiseBlend);

    const maneuverAccel = THREE.MathUtils.clamp(145 + surfDist * 0.002, 145, 1050) * this.throttleLimit;
    const cruiseAccel = Math.max(720, maxCruiseSpeed * 0.45);
    const thrustAccel = THREE.MathUtils.lerp(maneuverAccel, cruiseAccel, this.currentCruiseBlend);
    const strafeAccel = THREE.MathUtils.clamp(95 + surfDist * 0.001, 95, 620) * this.throttleLimit;

    const effectiveFwd = cruiseActive && fwd === 0 ? 1 : fwd;

    _vecWish.set(0, 0, 0);
    _vecWish.addScaledVector(_vecForward, effectiveFwd * thrustAccel);
    _vecWish.addScaledVector(_vecRight, right * strafeAccel);
    _vecWish.addScaledVector(_vecUp, up * strafeAccel);

    if (brake) {
      this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, 4.8, dt);
      this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, 4.8, dt);
      this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, 4.8, dt);
    } else {
      this.shipVel.addScaledVector(_vecWish, dt);

      if (this.flightAssist) {
        const dampLambda = this.inGasGiant ? 1.85 : effectiveFwd !== 0 || right !== 0 || up !== 0 ? 0.65 : 0.42;
        this.shipVel.x = THREE.MathUtils.damp(this.shipVel.x, 0, dampLambda, dt);
        this.shipVel.y = THREE.MathUtils.damp(this.shipVel.y, 0, dampLambda, dt);
        this.shipVel.z = THREE.MathUtils.damp(this.shipVel.z, 0, dampLambda, dt);
      }

      const curSpeed = this.shipVel.length();
      if (curSpeed > maxSpeed) {
        // Rapid gravity-well safety deceleration when approaching a planet/moon so we never overshoot or tunnel
        const brakeRate = curSpeed > safeApproachCap * 1.15 ? 42.0 : curSpeed > maxSpeed * 1.8 ? 18.0 : 4.8;
        const nextSpeed = THREE.MathUtils.damp(curSpeed, maxSpeed, brakeRate, dt);
        const clampedNext = safeApproachCap < Infinity ? Math.min(nextSpeed, safeApproachCap * 1.25) : nextSpeed;
        this.shipVel.multiplyScalar(clampedNext / curSpeed);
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

      // Swept ray-sphere check against solid planetary core/crust so extreme speeds cannot jump through
      if (!isGas && stepLenSq > 1) {
        const relX = prevPosX - _tmpDiff.x;
        const relY = prevPosY - _tmpDiff.y;
        const relZ = prevPosZ - _tmpDiff.z;
        const tProj = THREE.MathUtils.clamp(-(relX * stepDx + relY * stepDy + relZ * stepDz) / stepLenSq, 0, 1);
        const closestX = relX + stepDx * tProj;
        const closestY = relY + stepDy * tProj;
        const closestZ = relZ + stepDz * tProj;
        const guardR = p.params.radius * 1.03 + 60;
        if (closestX * closestX + closestY * closestY + closestZ * closestZ < guardR * guardR) {
          // Place at closest swept point if we crossed inside, then push out to terrain altitude below
          const postDistSq =
            (this.shipLocalPos.x - _tmpDiff.x) ** 2 +
            (this.shipLocalPos.y - _tmpDiff.y) ** 2 +
            (this.shipLocalPos.z - _tmpDiff.z) ** 2;
          if (postDistSq < guardR * guardR || tProj < 0.99) {
            this.shipLocalPos.set(_tmpDiff.x + closestX, _tmpDiff.y + closestY, _tmpDiff.z + closestZ);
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

    // 4. Floating-origin recenter + seamless local star-system streaming (keep skybox nebulae steady!)
    if (this.shipLocalPos.lengthSq() > ORIGIN_RECENTER_THRESHOLD * ORIGIN_RECENTER_THRESHOLD) {
      const ox = this.shipLocalPos.x;
      const oy = this.shipLocalPos.y;
      const oz = this.shipLocalPos.z;
      addMetersInPlace(this.floatingOrigin, ox, oy, oz);
      this.shipLocalPos.set(0, 0, 0);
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
    const throttleVisual = brake ? 0.04 : Math.max(0.14, Math.abs(effectiveFwd) * 0.95, speedRatio * 0.5);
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

    // Subtle visceral micro-vibration during fast atmospheric grazing or Quantum jump charge/tunnel
    const atmoRumble =
      this.lastAltInfo.inAtmosphere && speed > 90
        ? Math.min(1, (speed - 90) / 520) * 0.065
        : 0;
    const warpRumble =
      this.hyperspacePhase === 'tunnel'
        ? 0.11
        : this.hyperspacePhase === 'charge'
          ? 0.055
          : this.currentCruiseBlend * 0.018;
    const shakeAmp = atmoRumble + warpRumble;
    const shakeX = shakeAmp > 0.001 ? Math.sin(this.elapsed * 47.0) * shakeAmp : 0;
    const shakeY = shakeAmp > 0.001 ? Math.cos(this.elapsed * 59.3) * shakeAmp * 0.85 : 0;

    let targetFov = 54 + speedNorm * 6 + this.currentCruiseBlend * 18;
    if (this.hyperspacePhase === 'charge') targetFov = 48;
    else if (this.hyperspacePhase === 'tunnel') targetFov = 96;
    else if (this.hyperspacePhase === 'exit') targetFov = 58;

    if (this.cameraMode === 'cockpit') {
      // Éole-X elevated central bridge cockpit view framing the twin catamaran hulls forward
      targetFov += 10;
      _camOffset.set(shakeX * 0.25, 1.18 + shakeY * 0.25, -0.45).applyQuaternion(this.shipQuat);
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
      let backDist = 17.4 + speedNorm * 3.0 + this.currentCruiseBlend * 3.6;
      let upDist = 4.35 - this.currentCruiseBlend * 0.45;

      if (this.hyperspacePhase === 'charge') {
        backDist = 15.8;
        upDist = 3.8;
      } else if (this.hyperspacePhase === 'tunnel') {
        backDist = 23.0;
        upDist = 3.2;
      } else if (this.hyperspacePhase === 'exit') {
        backDist = 18.2;
        upDist = 3.9;
      }

      _camOffset.set(shakeX, upDist + shakeY, backDist).applyQuaternion(this.shipQuat);
      _vecRight.set(1, 0, 0).applyQuaternion(this.shipQuat);
      _camOffset.addScaledVector(_vecRight, -this.angVel.y * 1.15);

      _vecForward.set(0, 0, -1).applyQuaternion(this.shipQuat);
      _vecUp.set(0, 1, 0).applyQuaternion(this.shipQuat);
      _camLookTarget.copy(_vecForward).multiplyScalar(18).addScaledVector(_vecUp, 0.7);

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

      this.camRelLook.x = THREE.MathUtils.damp(this.camRelLook.x, _camLookTarget.x, lookLambda, dt);
      this.camRelLook.y = THREE.MathUtils.damp(this.camRelLook.y, _camLookTarget.y, lookLambda, dt);
      this.camRelLook.z = THREE.MathUtils.damp(this.camRelLook.z, _camLookTarget.z, lookLambda, dt);
      this.camLook.copy(this.shipLocalPos).add(this.camRelLook);

      this.camera.position.copy(this.camPos);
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
    if (base.onScreen) {
      return { onScreen: true, x: base.x, y: base.y, edgeX: base.x, edgeY: base.y, angleDeg: 0 };
    }

    // Use camera-space coordinates so targets behind the ship never invert direction
    _camLocalVec.copy(worldPos).applyMatrix4(this.camera.matrixWorldInverse);
    let dx = _camLocalVec.x;
    let dy = -_camLocalVec.y; // screen +Y is downward
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 0;
      dy = -1;
    } else {
      dx /= len;
      dy /= len;
    }

    // Intersect ray from screen center (50, 50) with safe inner margin box
    const halfW = 42; // 8% .. 92%
    const halfH = 36; // 14% .. 86%
    const tx = Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-4 ? halfH / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty);

    const edgeX = THREE.MathUtils.clamp(50 + dx * t, 8, 92);
    const edgeY = THREE.MathUtils.clamp(50 + dy * t, 14, 86);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    return { onScreen: false, x: base.x, y: base.y, edgeX, edgeY, angleDeg };
  }

  private publishTelemetry(force: boolean): void {
    if (!this.systemManager || !this.camera) return;
    const now = performance.now();
    const speed = this.shipVel.length();
    const fmt = formatSpeed(speed);

    const allTargets = this.systemManager.getSelectableTargets(
      this.floatingOrigin,
      this.camera.position,
      this.selectedTargetId,
    );
    const target = this.selectedTargetId
      ? this.systemManager.findTargetById(
          this.floatingOrigin,
          this.camera.position,
          this.selectedTargetId,
        )
      : null;
    let targetProj = { onScreen: false, x: 50, y: 50, edgeX: 50, edgeY: 50, angleDeg: 0 };
    if (target) {
      targetProj = this.projectTargetWithEdge(target.renderPos);
    }

    const destinations = allTargets.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      kindLabel: t.kindLabel,
      distance: formatDistance(t.realDist),
    }));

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
          : this.currentCruiseBlend > 0.35
            ? 'cruise'
            : 'maneuver';

    const shipAbsCoords = cloneCoords(this.floatingOrigin);
    addMetersInPlace(shipAbsCoords, this.shipLocalPos.x, this.shipLocalPos.y, this.shipLocalPos.z);

    // 2.4 s idle timeout so mobile touch controls hide completely at rest
    const isIdle = now - this.lastInputTime > 2400;

    if (force || true) {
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
        targetId: target ? target.id : null,
        targetKind: target ? target.kind : null,
        targetName: target ? target.name : '',
        targetKindLabel: target ? target.kindLabel : '',
        targetDistance: target ? formatDistance(target.realDist) : '',
        targetOnScreen: targetProj.onScreen,
        targetScreenX: targetProj.x,
        targetScreenY: targetProj.y,
        targetEdgeX: targetProj.edgeX,
        targetEdgeY: targetProj.edgeY,
        targetOffscreenAngle: targetProj.angleDeg,
        canHyperspace: this.canJumpToTarget(target),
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
        seedLabel: this.seedString,
        planetName: this.lastAltInfo.planetName,
        planetAltitude: formatDistance(Math.abs(this.lastAltInfo.altitude)),
        planetInAtmosphere: this.lastAltInfo.inAtmosphere,
        inGasGiant: this.inGasGiant,
        planetLod: this.lastAltInfo.maxActiveLod,
        planetPatches: this.lastAltInfo.activePatches,
        destinations,
      });
    }
  }

  public getMapSnapshot(): MapSnapshot {
    const spec = this.systemManager.currentSpec;
    const starCoords = spec.star.coords;
    const shipAbsCoords = cloneCoords(this.floatingOrigin);
    addMetersInPlace(shipAbsCoords, this.shipLocalPos.x, this.shipLocalPos.y, this.shipLocalPos.z);

    diffMeters(shipAbsCoords, starCoords, _tmpDiff);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.shipQuat);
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
    this.hyperspaceFx?.dispose();
    this.systemManager?.dispose();
    this.ship?.dispose();
    this.gasDiveMesh?.geometry.dispose();
    this.gasDiveMat?.dispose();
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
