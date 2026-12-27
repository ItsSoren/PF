import { detail } from './surfaceDetail';
/**
 * 3D Space & Atmospheric Combat, Mineable Asteroid Belts, Lootable Derelict Wrecks,
 * Homing Missiles, Mining/Tractor Beam, and Salvage Recovery system.
 *
 * Performance & Determinism guarantees:
 * - Zero Math.random(): 100% seeded via deterministic PRNG.
 * - Pre-allocated scratch vectors/matrices & pooled InstancedMeshes for laser bolts,
 *   missiles, loot pods, and explosion sparks (zero per-frame GC spikes).
 * - Composite multi-part procedural 3D meshes for AI fighters, corvettes, aerial drones,
 *   mineral-veined asteroids, and broken derelict wrecks.
 * - Floating-origin safe via `shiftOrigin(dx, dy, dz)`.
 */

import * as THREE from 'three';
import { BeltFragments } from './beltFragments';
import { CombatTrails } from './combatTrails';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SpaceAudio } from './audio';
import { CapitalEnvelope } from './capitalEnvelope';
import { buildAurora } from './aurora';
import { buildCustomSpacecraft } from './customShipBuilder';
import {
  type EnemyArch,
  type EnemyFactionTheme,
  generateEnemyShipSpec,
  resolveClassCounterMultiplier,
  type ShipClassId,
} from './enemyShipGenerator';
import { computeDamageLoot, ECONOMY_CONFIG } from './economyConfig';
import {
  type ComputedShipStats,
  formatLootSummary,
  RESOURCE_META,
  RESOURCE_ORDER,
  type ResourceCargo,
  type ResourceKey,
} from './gameProgression';
import { hashInt, hashString, hashToUnit } from './hash';
import { HexShieldRig } from './shieldDome';
import type { SpacecraftAssembly, TurretRig } from './shipBuilder';
import {
  applySubsystemDamage,
  cloneSubsystems,
  computeSubsystemEffects,
  createFullSubsystems,
  isCruiserRecovered,
  SUBSYSTEM_DEFS,
  type ComputedSubsystemEffects,
  type ShipSubsystems,
  type SubsystemId,
} from './shipSubsystems';
import {
  canRunEmergencyRepair,
  stepEmergencyRepair,
} from './repairBay';
import {
  applyMissileInterceptDamage,
  CAPITAL_COMBAT_PACING,
  CHARGE_LASER_CONFIG,
  computeHangarLaunchCapacity,
  computePowerMultipliers,
  DEFAULT_POWER_ALLOCATION,
  HANGAR_BASE_MAX_CORVETTES,
  HEAVY_ATTACK_TELEGRAPH_SEC,
  HEAVY_MISSILE_CONFIG,
  normalizePowerAllocation,
  stepChargeLaser,
  type ChargeLaserState,
  type HangarOrder,
  type PowerAllocation,
  type PowerMultipliers,
  type TelegraphedAttackInfo,
} from './capitalCombat';
import {
  formatFleeReportHeadline,
  getHyperspaceFleeChargeSec,
  resolveHyperspaceFleeOutcome,
  type HyperspaceFleeReport,
} from './hyperspaceFlee';
import {
  AI_FORMATION_LABELS,
  AI_FORMATIONS,
  applyDestroyerPartLoss,
  buildChainExplosionSchedule,
  CINEMATIC_COMBAT_ENVELOPE,
  computeFormationOffset,
  computeHitstopDuration,
  computeHullClearanceDist,
  computeSafeSpawnDist,
  createBaseDestroyerModifiers,
  DESTROYER_PART_DEFS,
  pickAiTargetByRole,
  resolveAiRoleForArch,
  stepTacticalAiState,
  type AiFormationId,
  type AiRole,
  type AiTargetCandidate,
  type DestroyerCombatModifiers,
  type DestroyerPartKind,
  type HitstopEventKind,
  type TacticalAiState,
} from './destroyerAndAi';
import type { CombatTelemetry, PlayerWeaponId, QualityMode, RadarTacticalBlip, SectorThreat, TacticalScreenMarker } from './types';

const MAX_ESCORT_FIGHTERS = 6;
const MAX_ESCORT_UNITS = MAX_ESCORT_FIGHTERS + HANGAR_BASE_MAX_CORVETTES;
type FighterState = 'docked' | 'launching' | 'escort' | 'returning';
interface EscortFighter {
  state: FighterState;
  isCorvette: boolean;
  bayIndex: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  orbitAngle: number;
  fireCooldown: number;
  launchTimer: number;
}

type BoltKind = PlayerWeaponId | 'enemy';

interface WeaponProfile {
  id: PlayerWeaponId;
  label: string;
  muzzleSpeed: number;
  damageMult: number;
  cooldownMult: number;
  heatMult: number;
  colorHex: number;
  altColorHex: number;
  caliberScale: number;
  lengthScale: number;
  spreadRad: number;
  shake: number;
  trailInterval: number;
  burstCount: number;
  burstSpacing: number;
}

export const WEAPON_PROFILES: Record<PlayerWeaponId, WeaponProfile> = {
  laser: {
    id: 'laser',
    label: 'Laser',
    muzzleSpeed: 3400,
    damageMult: 0.92,
    cooldownMult: 0.68,
    heatMult: 0.68,
    colorHex: 0x38bdf8,
    altColorHex: 0xbae6fd,
    caliberScale: 0.42,
    lengthScale: 2.15,
    spreadRad: 0.0052,
    shake: 0.07,
    trailInterval: 0.018,
    burstCount: 1,
    burstSpacing: 0,
  },
  burst: {
    id: 'burst',
    label: 'Rafale',
    muzzleSpeed: 2650,
    damageMult: 0.56,
    cooldownMult: 1.15,
    heatMult: 0.42,
    colorHex: 0x34d399,
    altColorHex: 0xa7f3d0,
    caliberScale: 0.72,
    lengthScale: 0.68,
    spreadRad: 0.015,
    shake: 0.11,
    trailInterval: 0.014,
    burstCount: 3,
    burstSpacing: 0.068,
  },
  heavy: {
    id: 'heavy',
    label: 'Lourd',
    muzzleSpeed: 2150,
    damageMult: 2.65,
    cooldownMult: 2.1,
    heatMult: 1.95,
    colorHex: 0xf97316,
    altColorHex: 0xfde047,
    caliberScale: 1.78,
    lengthScale: 1.28,
    spreadRad: 0.0072,
    shake: 0.30,
    trailInterval: 0.012,
    burstCount: 1,
    burstSpacing: 0,
  },
};

const WEAPON_ORDER: PlayerWeaponId[] = ['laser', 'burst', 'heavy'];

export interface CombatRenderAssets {
  plumeTexture: THREE.Texture;
  nozzleGlowTexture: THREE.Texture;
  maxAnisotropy: number;
  isMobile: boolean;
  rockAlbedo?: THREE.Texture;
  rockBump?: THREE.Texture;
}

export interface PvpTargetProxy {
  slot: number;
  callsign: string;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
}

export interface PlanetAtmosphereContext {
  inAtmosphere: boolean;
  center: THREE.Vector3 | null;
  radiusMeters: number;
  inGasGiant: boolean;
  planetKey?: string;
  altitudeMeters?: number;
  hasRings?: boolean;
  inRingZone?: boolean;
  inLowOrbit?: boolean;
}

export interface CombatCallbacks {
  onLootCollected: (gain: Partial<ResourceCargo>, source: 'asteroid' | 'wreck' | 'kill' | 'salvage') => void;
  onEnemyDestroyed: (kind: 'space' | 'aerial' | 'corvette' | 'cruiser', arch:EnemyArch) => void;
  onWreckLooted: () => void;
  onAsteroidMined: () => void;
  onPlayerDestroyed: () => { lost: ResourceCargo; summary: string };
  onPlayerRespawn: () => void;
  onPvpHitDealt: (targetSlot: number, damage: number) => void;
  onPlayerFiredLaser: () => void;
  onPlayerShieldHit?: (worldHitDir: THREE.Vector3, shieldBroken: boolean) => void;
  onCombatFled?: (loss: ResourceCargo, summary: string, report?: HyperspaceFleeReport) => void;
  onSubsystemsChanged?: (
    subsystems: ShipSubsystems,
    hitId?: SubsystemId,
    disabledCruiser?: boolean,
  ) => void;
}

type AsteroidKind = 'titane' | 'silicium' | 'plasma';
type EnemyAiPhase = 'patrol' | 'attack_pass' | 'overshoot' | 'regroup';

export function computeSectorThreat(systemSeed: number): { level: SectorThreat; label: string } {
  const u = hashToUnit(hashInt(systemSeed ^ 0x4f1bbcdc));
  if (u < 0.45) return { level: 'peaceful', label: 'Secteur paisible' };
  if (u < 0.80) return { level: 'contested', label: 'Secteur contesté' };
  return { level: 'pirate', label: 'Zone pirate' };
}

export function isPlanetHostile(systemSeed: number, planetKey: string | undefined, threat: SectorThreat): boolean {
  if (!planetKey || threat === 'peaceful') return false;
  const h = hashInt(systemSeed ^ hashString(planetKey) ^ 0x2c1b3c6d);
  const u = hashToUnit(h);
  // Contested systems: ~18% hostile planets; Pirate zones: ~52% hostile planets (~20% galaxy-wide)
  return threat === 'pirate' ? u < 0.52 : u < 0.18;
}

type WeakPointKind = 'reactor' | 'shield' | 'bridge' | DestroyerPartKind;

interface EnemyWeakPoint {
  id: string;
  label: string;
  kind: WeakPointKind;
  localPos: THREE.Vector3;
  worldPos: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
  mesh: THREE.Mesh;
  halo: THREE.Mesh;
}

interface PendingExplosionSlot {
  active: boolean;
  timer: number;
  pos: THREE.Vector3;
  scale: number;
  colorHex: number;
  shake: number;
  large: boolean;
}

interface EnemyUnit {
  id: string;
  name: string;
  arch: EnemyArch;
  faction: EnemyFactionTheme;
  isAerial: boolean;
  isCapital: boolean;
  group: THREE.Group;
  assembly: SpacecraftAssembly;
  shieldRig: HexShieldRig;
  weakPoints: EnemyWeakPoint[];
  speedMult: number;
  shieldRegenMult: number;
  turretFireMult: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  shieldRegenDelay: number;
  radius: number;
  fireCooldown: number;
  missileCooldown: number;
  strafeSign: number;
  aggro: boolean;
  patrolAnchor: THREE.Vector3;
  patrolPhase: number;
  aiPhase: EnemyAiPhase;
  aiState: TacticalAiState;
  aiRole: AiRole;
  formationSlot: number;
  destroyerMods?: DestroyerCombatModifiers;
  destroyerHangarTimer?: number;
  phaseTimer: number;
  overshootDir: THREE.Vector3;
  hitFlash: number;
  heavyTelegraphTimer?: number;
  railPath?: THREE.Line3;
  navSprite?: THREE.Sprite;
  navBaseScale?: number;
}

interface MineableAsteroid {
  id: string;
  name: string;
  kind: AsteroidKind;
  mesh: THREE.Group;
  pos: THREE.Vector3;
  rotAxis: THREE.Vector3;
  rotSpeed: number;
  radius: number;
  hp: number;
  maxHp: number;
  yields: Partial<ResourceCargo>;
  hitFlash: number;
}

interface DerelictWreck {
  id: string;
  name: string;
  group: THREE.Group;
  assembly?: SpacecraftAssembly;
  beaconLight: THREE.Sprite;
  pos: THREE.Vector3;
  rotSpeed: number;
  radius: number;
  progress: number; // 0..1 salvage progress
  looted: boolean;
  yields: Partial<ResourceCargo>;
  botLootProgress?: number; // 0..1 hostile bot siphon progress
  towedByCruiser?: boolean;
  lootedByBotId?: string | null;
}

interface LaserBolt {
  active: boolean;
  kind: BoltKind;
  fromPlayer: boolean;
  isPvpVisual: boolean;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  damage: number;
  life: number;
  caliber: number;
  lengthScale: number;
  trailLength: number;
  launchAge: number;
  launchSpeed: number;
  color: THREE.Color;
  attackerArch?: EnemyArch;
}

interface GuidedMissile {
  active: boolean;
  fromPlayer: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  targetId: string | null;
  pvpTargetSlot: number; // -1 if AI
  damage: number;
  life: number;
  speed: number;
  trailAccum: number;
  hp: number;
  maxHp: number;
  isHeavy: boolean;
  attackerArch?: EnemyArch;
}

interface MuzzleFlash {
  active: boolean;
  pos: THREE.Vector3;
  age: number;
  duration: number;
  scale: number;
  color: THREE.Color;
}

interface LootPod {
  active: boolean;
  id: string;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  gain: Partial<ResourceCargo>;
  source: 'asteroid' | 'wreck' | 'kill' | 'salvage';
  primaryResource: ResourceKey;
  life: number;
  isSalvageBeacon: boolean;
}

interface ExplosionParticle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  duration: number;
  startSize: number;
  endSize: number;
  color: THREE.Color;
  endColor: THREE.Color;
  alpha: number;
  drag: number;
  effect?: 'flash' | 'plume' | 'spark';
}

interface ExplosionShard {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Vector3;
  rotVel: THREE.Vector3;
  scale: THREE.Vector3;
  age: number;
  duration: number;
  hotColor: THREE.Color;
  coolColor: THREE.Color;
}

const MAX_BOLTS = 480;
const MAX_BEAMS = 12;
const MAX_SWARM_CRAFT = 22;
const MAX_EXPLOSION_LIGHTS = 2;
const MAX_MISSILES = 28;
const MAX_MUZZLES = 64;
const MAX_LOOT_PODS = 72;
const MAX_FIRE_PARTICLES = 960;
const MAX_SMOKE_PARTICLES = 380;
const MAX_SHARDS = 192;

interface CapitalBeam {
  active: boolean;
  start: THREE.Vector3;
  end: THREE.Vector3;
  age: number;
  chargeDur: number;
  activeDur: number;
  fadeDur: number;
  width: number;
  color: THREE.Color;
  beamFireAccum: number;
}

interface ExplosionLightSlot {
  light: THREE.PointLight;
  active: boolean;
  age: number;
  duration: number;
  peakIntensity: number;
}

interface SwarmCraft {
  orbitIdx: number;
  speed: number;
  phase: number;
  radiusX: number;
  radiusY: number;
  radiusZ: number;
  side: number;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  quat: THREE.Quaternion;
  isFriendly: boolean;
}

const PARTICLE_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
#ifdef FIRE_BURST
attribute vec3 aBurst;
varying vec3 vBurst;
#endif
uniform float uPixelRatio;
uniform float uFocalPx;
varying float vAlpha;
varying vec3 vColor;
void main() {
  #ifdef FIRE_BURST
    vBurst = aBurst;
  #endif
  vAlpha = aAlpha;
  vColor = aColor;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float dist = max(1.0, -mvPosition.z);
  float diameter = (aSize * uFocalPx * uPixelRatio) / dist;
  #ifdef FIRE_BURST
    if (aBurst.x > 0.5) {
      // Keep sparks legible in orbit and avoid giant, opaque flashes at the camera.
      float floorPx = aBurst.x > 2.5 ? 2.8 : 1.0;
      vAlpha *= smoothstep(0.12, floorPx, diameter) * smoothstep(0.04, 0.46, dist / max(1.0, aSize));
      diameter = max(floorPx, diameter);
    }
  #endif
  gl_PointSize = clamp(diameter, 0.0, 220.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
}
`;

const PARTICLE_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
#ifdef FIRE_BURST
uniform sampler2D uTurbulence;
varying vec3 vBurst;
#endif
uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
void main() {
  #include <logdepthbuf_fragment>
  if (vAlpha <= 0.005) discard;
  #ifdef FIRE_BURST
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(q, q);
  if (r2 > 1.0) discard;
  if (vBurst.x > 0.5 && vBurst.x < 1.5) {
    // A very short optical streak collapses before the slower ejecta reach their peak.
    float spike = exp2(-abs(q.y) * 87.0 - q.x * q.x * 4.0);
    float core = exp2(-r2 * 24.0);
    float glow = exp2(-r2 * 6.0);
    gl_FragColor = vec4(vec3(2.6, 2.0, 1.35) * core + vColor * (glow + 1.6 * spike),
                        vAlpha * min(1.0, glow + spike) * (1.0 - r2));
  } else if (vBurst.x > 1.5 && vBurst.x < 2.5) {
    float age = vBurst.y;
    vec2 uv = q * (0.084 + age * 0.038) + vec2(vBurst.z, vBurst.z * 7.0);
    float n = texture2D(uTurbulence, uv).r * 0.68
            + texture2D(uTurbulence, uv * 3.2 + age * 0.08).r * 0.32;
    float heat = 1.0 - r2 + (n - 0.5) * 1.24 - age * 0.81;
    float edge = (1.0 - smoothstep(0.35, 1.0, r2)) * smoothstep(0.10, 0.62, heat);
    vec3 coal = mix(vec3(0.32, 0.018, 0.002), vColor, smoothstep(0.28, 0.95, heat));
    vec3 hot = mix(coal, vec3(2.3, 1.55, 0.66), smoothstep(0.94, 1.4, heat));
    gl_FragColor = vec4(hot, vAlpha * edge);
  } else
  #endif
  {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    float a = tex.a * vAlpha;
    if (a <= 0.004) discard;
    gl_FragColor = vec4(vColor * tex.rgb, a);
  }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createRadialGlowTexture(size: number, innerColor: string, midColor: string, softFalloff: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  if (softFalloff) {
    grad.addColorStop(0.0, innerColor);
    grad.addColorStop(0.22, midColor);
    grad.addColorStop(0.55, 'rgba(255, 160, 80, 0.24)');
    grad.addColorStop(0.82, 'rgba(180, 60, 20, 0.05)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  } else {
    grad.addColorStop(0.0, innerColor);
    grad.addColorStop(0.32, midColor);
    grad.addColorStop(0.68, 'rgba(60, 52, 48, 0.20)');
    grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

// Reusable module-scope math scratch (zero GC in tick)
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _color = new THREE.Color();
const _euler = new THREE.Euler();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _proj = new THREE.Vector3();
const _projShip = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _shipFwdTmp = new THREE.Vector3();
const _camLocal = new THREE.Vector3();
const _invShipQuat = new THREE.Quaternion();
const _turretTargetLocal = new THREE.Vector3();
const _turretDirWorld = new THREE.Vector3();
const _turretMuzzleWorld = new THREE.Vector3();
const _fighterLookMat = new THREE.Matrix4();

const RES_COLORS: Record<ResourceKey, number> = {
  titane: 0xcbd5e1,
  silicium: 0x38bdf8,
  plasma: 0xf59e0b,
  quantique: 0xa78bfa,
  metaux: 0x94a3b8,
  cristaux: 0x67e8f9,
  gaz: 0x86efac,
  alliages: 0xe2e8f0,
  composants: 0x60a5fa,
  carburant: 0xfbbf24,
  credits: 0x34d399,
};

const HIGH_SPEED_SUPPRESS_MS = 1200;
const HIGH_SPEED_RESUME_MS = 850;
const HIGH_SPEED_SETTLE_SEC = 0.45;
const SECTOR_REFRESH_COOLDOWN_SEC = 2.0;
const WORLD_REFRESH_DIST = 9200;
const FLEE_DURATION_SEC = 60;
const FLEE_HIT_FREEZE_SEC = 3.2;

function formatShortDist(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/** Deterministic local PRNG helper (zero Math.random()). */
class DetRng {
  private s: number;
  constructor(seed: number) {
    this.s = (seed >>> 0) || 1337;
  }
  next(): number {
    this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0;
    return this.s / 4294967296;
  }
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }
  int(min: number, max: number): number {
    return Math.floor(this.range(min, max + 1));
  }
}

export class CombatWorld {
  public readonly group = new THREE.Group();
  private readonly fragments = new BeltFragments();

  public setSunDirection(direction: THREE.Vector3): void {
    this.fragments.sun.copy(direction);
  }

  private audio: SpaceAudio;
  private callbacks: CombatCallbacks;
  private stats: ComputedShipStats;
  private renderAssets: CombatRenderAssets;

  private enemies: EnemyUnit[] = [];
  private asteroids: MineableAsteroid[] = [];
  private wrecks: DerelictWreck[] = [];

  private bolts: LaserBolt[] = [];
  private missiles: GuidedMissile[] = [];
  private muzzles: MuzzleFlash[] = [];
  private lootPods: LootPod[] = [];
  private fireParticles: ExplosionParticle[] = [];
  private smokeParticles: ExplosionParticle[] = [];
  private shards: ExplosionShard[] = [];

  private trails!: CombatTrails;
  private fireBurstArr = new Float32Array(MAX_FIRE_PARTICLES * 3);
  private muzzleInst!: THREE.InstancedMesh;
  private missileInst!: THREE.InstancedMesh;
  private missileGlowInst!: THREE.InstancedMesh;
  private lootInst!: THREE.InstancedMesh;
  private shardInst!: THREE.InstancedMesh;
  private shardCursor = 0;
  private firePoints!: THREE.Points;
  private fireGeo!: THREE.BufferGeometry;
  private fireMat!: THREE.ShaderMaterial;
  private firePosArr = new Float32Array(MAX_FIRE_PARTICLES * 3);
  private fireSizeArr = new Float32Array(MAX_FIRE_PARTICLES);
  private fireAlphaArr = new Float32Array(MAX_FIRE_PARTICLES);
  private fireColorArr = new Float32Array(MAX_FIRE_PARTICLES * 3);
  private fireCursor = 0;

  private smokePoints!: THREE.Points;
  private smokeGeo!: THREE.BufferGeometry;
  private smokeMat!: THREE.ShaderMaterial;
  private smokePosArr = new Float32Array(MAX_SMOKE_PARTICLES * 3);
  private smokeSizeArr = new Float32Array(MAX_SMOKE_PARTICLES);
  private smokeAlphaArr = new Float32Array(MAX_SMOKE_PARTICLES);
  private smokeColorArr = new Float32Array(MAX_SMOKE_PARTICLES * 3);
  private smokeCursor = 0;

  private fireSpriteTex!: THREE.CanvasTexture;
  private smokeSpriteTex!: THREE.CanvasTexture;
  private beaconGlowTex!: THREE.CanvasTexture;
  private wreckBeaconMat!: THREE.SpriteMaterial;
  private navSpriteMats = new Map<number, THREE.SpriteMaterial>();

  private cameraShakeImpulse = 0;
  private hitstopImpulseSec = 0;
  private hardpointCursor = 0;
  private muzzleCursor = 0;

  // Instanced heavy capital beams, decorative background fighter swarm & recycled explosion lights
  private beams: CapitalBeam[] = [];
  private beamCursor = 0;
  private beamCoreInst!: THREE.InstancedMesh;
  private beamHaloInst!: THREE.InstancedMesh;
  private swarmCraft: SwarmCraft[] = [];
  private swarmInst!: THREE.InstancedMesh;
  private swarmTrailInst!: THREE.InstancedMesh;
  private explosionLights: ExplosionLightSlot[] = [];
  private explosionLightCursor = 0;
  private swarmCenter = new THREE.Vector3();
  private swarmFade = 0;

  // Shared reusable geometries/materials for low draw-call footprint
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];
  private sharedTextures: THREE.Texture[] = [];
  private weakCoreGeo!: THREE.OctahedronGeometry;
  private weakHaloGeo!: THREE.SphereGeometry;
  private weakCoreMats!: Record<WeakPointKind, THREE.MeshBasicMaterial>;
  private weakHaloMats!: Record<WeakPointKind, THREE.MeshBasicMaterial>;
  private asteroidMats!: Record<AsteroidKind, THREE.MeshStandardMaterial>;

  // Player combat state
  private shield = 120;
  private hull = 140;
  private shieldDelayTimer = 0;
  private weaponHeat = 0;
  private overheated = false;
  private laserCooldownTimer = 0;
  private laserWingToggle = 1;
  private activeWeapon: PlayerWeaponId = 'laser';
  private burstQueueRemaining = 0;
  private burstQueueTimer = 0;
  private fireSpreadBloom = 0;
  private missileAmmo = 6;
  private missileReloadTimer = 0;
  private missileFireCooldown = 0;
  private enemyLockIndex = 0;
  private enemyTargetCount = 0;
  private subsystems: ShipSubsystems = createFullSubsystems();
  private subsystemEffects: ComputedSubsystemEffects = computeSubsystemEffects(this.subsystems);
  private lastShipQuat = new THREE.Quaternion();
  public readonly capitalHull = new CapitalEnvelope();
  private readonly separation = new THREE.Vector3();
  private readonly previousMissile = new THREE.Vector3();
  private subsystemHitSeq = 0;
  private lastSubsystemHitId: SubsystemId | null = null;
  private lastSubsystemHitNotice = '';
  private lastSubsystemHitAge = 99;
  private hangarOrder: HangarOrder = 'protect_me';
  private powerAllocation: PowerAllocation = { ...DEFAULT_POWER_ALLOCATION };
  private powerMultipliers: PowerMultipliers = computePowerMultipliers(DEFAULT_POWER_ALLOCATION);
  private chargeLaserState: ChargeLaserState = { charging: false, charge: 0, cooldown: 0 };
  private chargeLaserHolding = false;
  private turretInterceptsCount = 0;
  private capitalNotice = '';
  private capitalNoticeTimer = 0;
  private activeFormation: AiFormationId = 'wedge';
  private pendingExplosions: PendingExplosionSlot[] = [];
  private aiTargetScratch: AiTargetCandidate[] = [];
  private aiTargetPool: AiTargetCandidate[] = Array.from({ length: MAX_ESCORT_UNITS + 1 }, () => ({
    id: '',
    kind: 'player',
    dist: 0,
    hpRatio: 1,
    threatened: false,
  }));
  private enemyByIdMap = new Map<string, EnemyUnit>();
  private activePlayerShipClass: ShipClassId = 'fighter';
  private disabledCruiser = false;
  private isCruiserClass = false;
  private emergencyRepairActive = false;
  private wreckEventNotice = '';
  private wreckEventTimer = 0;
  private towBeams!: THREE.LineSegments;
  private towBeamPositions = new Float32Array(24 * 6);
  private botLootBeams!: THREE.LineSegments;
  private botLootBeamPositions = new Float32Array(24 * 6);

  // Lock-on, gimbal & tactical state
  private lockedTargetId: string | null = null;
  private manualTargetId: string | null = null;
  private lockProgress = 0;
  private lockBeepTimer = 0;
  private gimbalActive = false;
  private gimbalWorldPoint = new THREE.Vector3();
  private gimbalSmoothedPoint = new THREE.Vector3();
  private gimbalSmoothedInit = false;
  private leadSmoothedPoint = new THREE.Vector3();
  private leadSmoothedId: string | null = null;
  private autoPursuitActive = false;
  private hitMarkerAlpha = 0;
  private damageFlash = 0;
  private shieldFlash = 0;
  private destroyedTimer = 0;
  private lostCargoNotice = '';
  private recentLootText = '';
  private recentLootAge = 99;
  private miningActive = false;
  private miningTargetName = '';
  private miningProgress = 0;
  private qualityMode: QualityMode = 'auto';
  private dynamicQuality = 0.85;

  public setQualityMode(mode: QualityMode): void {
    this.qualityMode = mode;
    this.dynamicQuality =
      mode === 'eco' ? 0.2 : mode === 'high' ? 1.0 : this.renderAssets.isMobile ? 0.55 : 0.85;
    const isEco = mode === 'eco';
    this.fragments.budget(isEco, !!this.renderAssets.isMobile, this.dynamicQuality);
    if (this.beamHaloInst) this.beamHaloInst.visible = !isEco;
    if (this.swarmInst) this.swarmInst.visible = !isEco && this.swarmFade > 0.01;
    if (this.swarmTrailInst) this.swarmTrailInst.visible = !isEco && this.swarmFade > 0.01;
    if (this.smokePoints) this.smokePoints.visible = !isEco;
    if (this.muzzleInst) this.muzzleInst.visible = !isEco;
    if (isEco) {
      for (let i = 0; i < this.explosionLights.length; i++) {
        this.explosionLights[i].active = false;
        this.explosionLights[i].light.intensity = 0;
      }
    }
  }

  public setDynamicQuality(level: number): void {
    this.dynamicQuality = THREE.MathUtils.clamp(level, 0, 1);
    this.fragments.budget(this.qualityMode === 'eco', !!this.renderAssets.isMobile, this.dynamicQuality);
  }

  // World lifecycle, sector threat & aerial patrol tracking
  private systemSeed = 101;
  private threatLevel: SectorThreat = 'peaceful';
  private threatLabel = 'Secteur paisible';
  private currentPlanetHostile = false;
  private encounterCounter = 1;
  private worldAnchor = new THREE.Vector3();
  private aerialSpawnCooldown = 0;
  private lastAerialPlanetKey = '';
  private pvpEnabled = false;
  private elapsed = 0;
  private highSpeedSuspended = false;
  private lowSpeedSettleTimer = 0;
  private sectorRefreshCooldown = 0;

  // Pooled allied carrier escort fighter wing (1 InstancedMesh draw call!)
  private escortFighters: EscortFighter[] = [];
  private fighterInst: THREE.InstancedMesh | null = null;
  private fighterPlumeInst: THREE.InstancedMesh | null = null;
  private carrierCapacity = 0;
  private fightersRecalling = false;

  // Combat loot tracking, 60s disengage countdown & situational flee cost
  private playerCargoSnapshot: ResourceCargo = {
    titane: 0,
    silicium: 0,
    plasma: 0,
    quantique: 0,
    metaux: 0,
    cristaux: 0,
    gaz: 0,
    alliages: 0,
    composants: 0,
    carburant: 0,
    credits: 0,
  };
  private combatLootEarned: ResourceCargo = {
    titane: 0,
    silicium: 0,
    plasma: 0,
    quantique: 0,
    metaux: 0,
    cristaux: 0,
    gaz: 0,
    alliages: 0,
    composants: 0,
    carburant: 0,
    credits: 0,
  };
  private fleeLossScratch: ResourceCargo = {
    titane: 0,
    silicium: 0,
    plasma: 0,
    quantique: 0,
    metaux: 0,
    cristaux: 0,
    gaz: 0,
    alliages: 0,
    composants: 0,
    carburant: 0,
    credits: 0,
  };
  private fleeConfirmOpen = false;
  private fleeActive = false;
  private fleeStatus: 'idle' | 'advancing' | 'hit' | 'caught' | 'stalled' = 'idle';
  private fleeTotalSec = FLEE_DURATION_SEC;
  private fleeRemainingSec = FLEE_DURATION_SEC;
  private fleeElapsedSec = 0;
  private fleeInterruptedCount = 0;
  private fleeRecalledCount = 0;
  private fleeReport: HyperspaceFleeReport | null = null;
  private currentSystemName = 'Secteur local';
  private fleeHitFreezeTimer = 0;
  private fleeFinishedNotice = '';
  private damageLootAccum = 0;
  private fleeNoticeTimer = 0;
  private prevInCombat = false;

  constructor(
    stats: ComputedShipStats,
    audio: SpaceAudio,
    callbacks: CombatCallbacks,
    renderAssets: CombatRenderAssets,
  ) {
    this.stats = stats;
    this.audio = audio;
    this.callbacks = callbacks;
    this.renderAssets = renderAssets;
    this.shield = stats.maxShield;
    this.hull = stats.maxHull;
    this.missileAmmo = stats.missileMaxAmmo;

    this.group.add(this.fragments.mesh);
    this.initPools();
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.sharedGeos.push(g);
    return g;
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.sharedMats.push(m);
    return m;
  }

  private initPools(): void {
    // One instanced quad per active trail. Reserve space for every live weapon before sparks.
    this.trails = new CombatTrails(MAX_BOLTS + MAX_MISSILES + 128);
    this.trackGeo(this.trails.geometry);
    this.trackMat(this.trails.material);
    this.group.add(this.trails.mesh);

    // Dual-layer Heavy Capital Railgun/Laser Beams (unit-length along -Z, scaled to exact target span)
    const beamCoreGeo = this.trackGeo(new THREE.CylinderGeometry(0.62, 0.62, 1.0, 6, 1, true));
    beamCoreGeo.rotateX(Math.PI / 2);
    const beamCoreMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.beamCoreInst = new THREE.InstancedMesh(beamCoreGeo, beamCoreMat, MAX_BEAMS);
    this.beamCoreInst.frustumCulled = false;
    this.beamCoreInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.beamCoreInst);

    const beamHaloGeo = this.trackGeo(new THREE.CylinderGeometry(2.15, 2.15, 1.0, 6, 1, true));
    beamHaloGeo.rotateX(Math.PI / 2);
    const beamHaloMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    );
    this.beamHaloInst = new THREE.InstancedMesh(beamHaloGeo, beamHaloMat, MAX_BEAMS);
    this.beamHaloInst.frustumCulled = false;
    this.beamHaloInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.beamHaloInst);

    for (let i = 0; i < MAX_BEAMS; i++) {
      this.beams.push({
        active: false,
        start: new THREE.Vector3(),
        end: new THREE.Vector3(),
        age: 0,
        chargeDur: 0.45,
        activeDur: 0.45,
        fadeDur: 0.35,
        width: 1.5,
        color: new THREE.Color(0x38bdf8),
        beamFireAccum: 0,
      });
    }

    // Purely decorative instanced background fighter swarm (2 draw calls total, zero auto-combat damage!)
    const swGeo = this.trackGeo(new THREE.ConeGeometry(2.1, 9.2, 4));
    swGeo.rotateX(-Math.PI / 2);
    swGeo.scale(1.85, 0.36, 1.0);
    const swMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x1e293b,
        toneMapped: false,
      }),
    );
    this.swarmInst = new THREE.InstancedMesh(swGeo, swMat, MAX_SWARM_CRAFT);
    this.swarmInst.frustumCulled = false;
    this.swarmInst.visible = false;
    this.swarmInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.swarmInst);

    const swTrailGeo = this.trackGeo(new THREE.CylinderGeometry(0.18, 0.72, 26.0, 5, 1, true));
    swTrailGeo.rotateX(Math.PI / 2);
    swTrailGeo.translate(0, 0, 15.5);
    const swTrailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.swarmTrailInst = new THREE.InstancedMesh(swTrailGeo, swTrailMat, MAX_SWARM_CRAFT);
    this.swarmTrailInst.frustumCulled = false;
    this.swarmTrailInst.visible = false;
    this.swarmTrailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.swarmTrailInst);

    const swRng = new DetRng(0x51a7c3);
    for (let i = 0; i < MAX_SWARM_CRAFT; i++) {
      this.swarmCraft.push({
        orbitIdx: i,
        speed: swRng.range(0.32, 0.64),
        phase: (i / MAX_SWARM_CRAFT) * Math.PI * 2 + swRng.range(-0.3, 0.3),
        radiusX: swRng.range(185, 420),
        radiusY: swRng.range(55, 175),
        radiusZ: swRng.range(180, 390),
        side: i % 2 === 0 ? 1 : -1,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        isFriendly: i % 2 === 0,
      });
    }

    // Recycled dynamic explosion flash PointLights (illuminate dark hulls during blasts; disabled in eco mode)
    for (let i = 0; i < MAX_EXPLOSION_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffa040, 0, 760, 1.65);
      light.castShadow = false;
      this.group.add(light);
      this.explosionLights.push({
        light,
        active: false,
        age: 0,
        duration: 0.45,
        peakIntensity: 0,
      });
    }

    // Pooled Allied Escort Fighter Wing (multi-part swept-wing interceptor silhouette, 1 draw call!)
    const toCleanPart = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
      const ni = g.index ? g.toNonIndexed() : g;
      if (!ni.getAttribute('normal')) ni.computeVertexNormals();
      if (!ni.getAttribute('uv')) {
        const count = ni.getAttribute('position').count;
        ni.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      if (ni !== g) g.dispose();
      return ni;
    };
    const hullParts: THREE.BufferGeometry[] = [];
    const fuselage = new THREE.ConeGeometry(1.55, 11.8, 6);
    fuselage.rotateX(-Math.PI / 2);
    fuselage.scale(1.1, 0.52, 1.0);
    fuselage.translate(0, 0, -0.4);
    hullParts.push(toCleanPart(fuselage));

    const canopy = new THREE.BoxGeometry(1.45, 0.92, 4.2);
    canopy.translate(0, 0.62, -0.8);
    hullParts.push(toCleanPart(canopy));

    for (const side of [-1, 1]) {
      const wing = new THREE.BoxGeometry(5.6, 0.36, 3.2);
      wing.rotateY(-side * 0.42);
      wing.translate(side * 3.15, -0.08, 1.55);
      hullParts.push(toCleanPart(wing));

      const fin = new THREE.BoxGeometry(0.28, 2.2, 2.7);
      fin.rotateZ(-side * 0.24);
      fin.translate(side * 1.9, 0.95, 3.35);
      hullParts.push(toCleanPart(fin));

      const pod = new THREE.CylinderGeometry(0.58, 0.72, 3.8, 8);
      pod.rotateX(Math.PI / 2);
      pod.translate(side * 1.35, -0.08, 3.3);
      hullParts.push(toCleanPart(pod));
    }

    const fShape = mergeGeometries(hullParts, false) ?? new THREE.ConeGeometry(2.6, 8.8, 4);
    for (let p = 0; p < hullParts.length; p++) hullParts[p].dispose();
    this.trackGeo(fShape);

    const fMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe6f2ff,
        metalness: 0.62,
        roughness: 0.28,
        emissive: 0x10b981,
        emissiveIntensity: 0.26,
      }),
    );
    if(fShape.hasAttribute('uv')) detail(fMat,'plate',.42);
    this.fighterInst = new THREE.InstancedMesh(fShape, fMat, MAX_ESCORT_UNITS);
    this.fighterInst.frustumCulled = false;
    this.fighterInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.fighterInst);

    const plumeParts: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      const jet = new THREE.ConeGeometry(0.92, 7.2, 6);
      jet.rotateX(Math.PI / 2);
      jet.translate(side * 1.35, -0.08, 7.6);
      plumeParts.push(toCleanPart(jet));

      const tipBeacon = new THREE.BoxGeometry(0.42, 0.32, 1.7);
      tipBeacon.translate(side * 5.55, -0.06, 2.7);
      plumeParts.push(toCleanPart(tipBeacon));
    }
    const fpGeo = mergeGeometries(plumeParts, false) ?? new THREE.ConeGeometry(0.95, 5.2, 6);
    for (let p = 0; p < plumeParts.length; p++) plumeParts[p].dispose();
    this.trackGeo(fpGeo);

    const fpMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.fighterPlumeInst = new THREE.InstancedMesh(fpGeo, fpMat, MAX_ESCORT_UNITS);
    this.fighterPlumeInst.frustumCulled = false;
    this.fighterPlumeInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.fighterPlumeInst);

    for (let i = 0; i < MAX_ESCORT_UNITS; i++) {
      const isCorvette = i >= MAX_ESCORT_FIGHTERS;
      this.escortFighters.push({
        state: 'docked',
        isCorvette,
        bayIndex: i % 2,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        orbitAngle: (i / MAX_ESCORT_UNITS) * Math.PI * 2,
        fireCooldown: 0.25 + i * 0.14,
        launchTimer: 0,
      });
    }

    for (let i = 0; i < MAX_BOLTS; i++) {
      this.bolts.push({
        active: false,
        kind: 'laser',
        fromPlayer: true,
        isPvpVisual: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 0, -1),
        damage: 18,
        life: 0,
        caliber: 1.0,
        lengthScale: 1.0,
        trailLength: 0, launchAge: 0, launchSpeed: 0,
        color: new THREE.Color(0x38bdf8),
      });
    }

    // Muzzle flash bursts at firing cannons (soft radial sphere flash, never angular octahedra)
    const muzzleGeo = this.trackGeo(new THREE.SphereGeometry(1.15, 8, 8));
    const muzzleMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.44,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.muzzleInst = new THREE.InstancedMesh(muzzleGeo, muzzleMat, MAX_MUZZLES);
    this.muzzleInst.frustumCulled = false;
    this.muzzleInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.muzzleInst);
    for (let i = 0; i < MAX_MUZZLES; i++) {
      this.muzzles.push({
        active: false,
        pos: new THREE.Vector3(),
        age: 0,
        duration: 0.085,
        scale: 1.0,
        color: new THREE.Color(0x7dd3fc),
      });
    }

    // Heavy Guided Warhead Missiles + glowing tail thruster flares
    const missileGeo = this.trackGeo(new THREE.CylinderGeometry(0.42, 0.78, 7.6, 8));
    missileGeo.rotateX(-Math.PI / 2);
    const missileMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xe2e8f0,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.85,
        roughness: 0.28,
        metalness: 0.78,
      }),
    );
    this.missileInst = new THREE.InstancedMesh(missileGeo, missileMat, MAX_MISSILES);
    this.missileInst.frustumCulled = false;
    this.missileInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.missileInst);

    const missileGlowGeo = this.trackGeo(new THREE.SphereGeometry(1.15, 8, 8));
    const missileGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.missileGlowInst = new THREE.InstancedMesh(missileGlowGeo, missileGlowMat, MAX_MISSILES);
    this.missileGlowInst.frustumCulled = false;
    this.missileGlowInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.missileGlowInst);

    for (let i = 0; i < MAX_MISSILES; i++) {
      this.missiles.push({
        active: false,
        fromPlayer: true,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        targetId: null,
        pvpTargetSlot: -1,
        damage: 80,
        life: 0,
        speed: 440,
        trailAccum: 0,
        hp: 0,
        maxHp: 0,
        isHeavy: false,
      });
    }

    // Procedural soft feathered textures for explosions, embers, smoke & beacon sprites
    this.fireSpriteTex = createRadialGlowTexture(
      128,
      'rgba(255, 255, 240, 1.0)',
      'rgba(255, 200, 100, 0.78)',
      true,
    );
    this.smokeSpriteTex = createRadialGlowTexture(
      128,
      'rgba(110, 96, 86, 0.65)',
      'rgba(66, 56, 50, 0.42)',
      false,
    );
    this.beaconGlowTex = createRadialGlowTexture(
      64,
      'rgba(255, 245, 200, 1.0)',
      'rgba(251, 191, 36, 0.72)',
      true,
    );
    this.sharedTextures.push(this.fireSpriteTex, this.smokeSpriteTex, this.beaconGlowTex);

    this.wreckBeaconMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: this.beaconGlowTex,
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );

    // True particle burst pools: additive fire/sparks + translucent billowing smoke (zero rings/discs/squares!)
    for (let i = 0; i < MAX_FIRE_PARTICLES; i++) {
      this.fireParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        duration: 0.8,
        startSize: 4,
        endSize: 12,
        color: new THREE.Color(0xfff7ed),
        endColor: new THREE.Color(0xea580c),
        alpha: 1,
        drag: 1.8,
      });
    }
    this.fireGeo = this.trackGeo(new THREE.BufferGeometry());
    this.fireGeo.setAttribute('position', new THREE.BufferAttribute(this.firePosArr, 3));
    this.fireGeo.setAttribute('aSize', new THREE.BufferAttribute(this.fireSizeArr, 1));
    this.fireGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.fireAlphaArr, 1));
    this.fireGeo.setAttribute('aColor', new THREE.BufferAttribute(this.fireColorArr, 3));
    this.fireGeo.setAttribute('aBurst', new THREE.BufferAttribute(this.fireBurstArr, 3));
    const grain = new Uint8Array(32 * 32);
    for (let i = 0; i < grain.length; i++) grain[i] = hashInt(i + 137) & 255;
    const turbulence = new THREE.DataTexture(grain, 32, 32, THREE.RedFormat);
    turbulence.wrapS = turbulence.wrapT = THREE.RepeatWrapping;
    turbulence.magFilter = turbulence.minFilter = THREE.LinearFilter;
    turbulence.needsUpdate = true;
    this.sharedTextures.push(turbulence);
    this.fireMat = this.trackMat(
      new THREE.ShaderMaterial({
        defines: { FIRE_BURST: 1 },
        vertexShader: PARTICLE_VERT,
        fragmentShader: PARTICLE_FRAG,
        uniforms: {
          uTurbulence: { value: turbulence },
          uMap: { value: this.fireSpriteTex },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
          uFocalPx: { value: 640 },
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: true,
      }),
    );
    this.firePoints = new THREE.Points(this.fireGeo, this.fireMat);
    this.firePoints.frustumCulled = false;
    this.group.add(this.firePoints);

    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      this.smokeParticles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        duration: 1.4,
        startSize: 6,
        endSize: 22,
        color: new THREE.Color(0x574c45),
        endColor: new THREE.Color(0x1f1c1a),
        alpha: 0.55,
        drag: 1.35,
      });
    }
    this.smokeGeo = this.trackGeo(new THREE.BufferGeometry());
    this.smokeGeo.setAttribute('position', new THREE.BufferAttribute(this.smokePosArr, 3));
    this.smokeGeo.setAttribute('aSize', new THREE.BufferAttribute(this.smokeSizeArr, 1));
    this.smokeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.smokeAlphaArr, 1));
    this.smokeGeo.setAttribute('aColor', new THREE.BufferAttribute(this.smokeColorArr, 3));
    this.smokeMat = this.trackMat(
      new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERT,
        fragmentShader: PARTICLE_FRAG,
        uniforms: {
          uMap: { value: this.smokeSpriteTex },
          uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
          uFocalPx: { value: 640 },
        },
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: false,
      }),
    );
    this.smokePoints = new THREE.Points(this.smokeGeo, this.smokeMat);
    this.smokePoints.frustumCulled = false;
    this.group.add(this.smokePoints);

    // Floating loot pods pool (octahedral crystals/crates)
    const lootGeo = this.trackGeo(new THREE.OctahedronGeometry(2.4, 0));
    const lootMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.65,
        roughness: 0.25,
        metalness: 0.72,
      }),
    );
    this.lootInst = new THREE.InstancedMesh(lootGeo, lootMat, MAX_LOOT_PODS);
    this.lootInst.frustumCulled = false;
    this.lootInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.lootInst);

    // Tractor tow beam lines (cyan: friendly cruiser towing wrecks) & bot siphon lines (amber: bots looting wrecks)
    const towGeo = this.trackGeo(new THREE.BufferGeometry());
    towGeo.setAttribute('position', new THREE.BufferAttribute(this.towBeamPositions, 3));
    const towMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.towBeams = new THREE.LineSegments(towGeo, towMat);
    this.towBeams.frustumCulled = false;
    this.towBeams.visible = false;
    this.group.add(this.towBeams);

    const botLootGeo = this.trackGeo(new THREE.BufferGeometry());
    botLootGeo.setAttribute('position', new THREE.BufferAttribute(this.botLootBeamPositions, 3));
    const botLootMat = this.trackMat(
      new THREE.LineBasicMaterial({
        color: 0xfbbf24,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.botLootBeams = new THREE.LineSegments(botLootGeo, botLootMat);
    this.botLootBeams.frustumCulled = false;
    this.botLootBeams.visible = false;
    this.group.add(this.botLootBeams);
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      this.lootPods.push({
        active: false,
        id: `loot-${i}`,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        gain: {},
        source: 'asteroid',
        primaryResource: 'titane',
        life: 0,
        isSalvageBeacon: false,
      });
    }

    // Tumbling metallic explosion shards pool (angular fractured hull plates)
    const shardGeo = this.trackGeo(new THREE.TetrahedronGeometry(1.0, 0));
    const shardMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x521c04,
        emissiveIntensity: 0.55,
        roughness: 0.44,
        metalness: 0.78,
        flatShading: true,
      }),
    );
    this.shardInst = new THREE.InstancedMesh(shardGeo, shardMat, MAX_SHARDS);
    this.shardInst.frustumCulled = false;
    this.shardInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.shardInst);
    for (let i = 0; i < MAX_SHARDS; i++) {
      this.shards.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Vector3(),
        rotVel: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        age: 0,
        duration: 1,
        hotColor: new THREE.Color(0xfbbf24),
        coolColor: new THREE.Color(0x272a30),
      });
    }

    // Shared Cruiser Weak-Point Core & Halo geometries/materials
    this.weakCoreGeo = this.trackGeo(new THREE.OctahedronGeometry(1.0, 0));
    this.weakHaloGeo = this.trackGeo(new THREE.SphereGeometry(1.45, 10, 8));
    this.weakCoreMats = {
      reactor: this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false })),
      shield: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x7dd3fc, toneMapped: false })),
      bridge: this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfda4af, toneMapped: false })),
      weapons: this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfb923c, toneMapped: false })),
      shields: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x7dd3fc, toneMapped: false })),
      hangar: this.trackMat(new THREE.MeshBasicMaterial({ color: 0x6ee7b7, toneMapped: false })),
      engines: this.trackMat(new THREE.MeshBasicMaterial({ color: 0xfef08a, toneMapped: false })),
    };
    this.weakHaloMats = {
      reactor: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      shield: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      bridge: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf43f5e,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      weapons: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf97316,
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      shields: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.46,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      hangar: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.45,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
      engines: this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xfacc15,
          transparent: true,
          opacity: 0.48,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      ),
    };

    // Pre-allocated pooled chain-explosion queue (Prompt 15 / 16 — zero runtime allocation)
    for (let i = 0; i < 32; i++) {
      this.pendingExplosions.push({
        active: false,
        timer: 0,
        pos: new THREE.Vector3(),
        scale: 30,
        colorHex: 0xfbbf24,
        shake: 0.4,
        large: true,
      });
    }

    // 3 shared asteroid PBR materials (one per resource kind) — avoids per-asteroid material churn!
    const makeAsteroidMat = (hex: number, metalness: number) =>
      this.trackMat(
        new THREE.MeshStandardMaterial({
          color: hex,
          map: this.renderAssets.rockAlbedo ?? null,

          roughness: 0.90,
          metalness,
          envMapIntensity: 0.36,
          vertexColors: true,
          flatShading: false,
        }),
      );
    this.asteroidMats = {
      titane: makeAsteroidMat(0x9aa4b2, 0.26),
      silicium: makeAsteroidMat(0x7e9bb2, 0.12),
      plasma: makeAsteroidMat(0x927566, 0.14),
    };
    for(const rock of Object.values(this.asteroidMats))detail(rock,'stone',.84);

    this.syncPoolInstances();
  }

  public setStats(next: ComputedShipStats): void {
    const prevMaxS = Math.max(1, this.stats.maxShield);
    const prevMaxH = Math.max(1, this.stats.maxHull);
    const shieldPct = this.shield / prevMaxS;
    const hullPct = this.hull / prevMaxH;
    this.stats = next;
    this.shield = Math.min(next.maxShield, Math.max(this.shield, shieldPct * next.maxShield));
    this.hull = Math.min(next.maxHull, Math.max(this.hull, hullPct * next.maxHull));
    this.missileAmmo = Math.min(next.missileMaxAmmo, Math.max(this.missileAmmo, next.missileMaxAmmo - 1));
  }

  public setPvpEnabled(enabled: boolean): void {
    this.pvpEnabled = enabled;
  }

  public getHullRatio(): number {
    return this.hull / Math.max(1, this.stats.maxHull);
  }

  public getShieldRatio(): number {
    return this.shield / Math.max(1, this.stats.maxShield);
  }

  public isPlayerShieldRegenerating(): boolean {
    return this.shieldDelayTimer <= 0 && this.shield < this.stats.maxShield - 0.5 && this.destroyedTimer <= 0;
  }

  public setAutoPursuitActive(active: boolean): void {
    this.autoPursuitActive = active;
  }

  public isDestroyed(): boolean {
    return this.destroyedTimer > 0;
  }

  public repairFullHull(): void {
    this.hull = this.stats.maxHull;
    this.shield = Math.max(this.shield, this.stats.maxShield * 0.5);
    this.subsystems = createFullSubsystems();
    this.subsystemEffects = computeSubsystemEffects(this.subsystems);
    this.disabledCruiser = false;
    this.lastSubsystemHitId = null;
    this.lastSubsystemHitNotice = '';
    this.lastSubsystemHitAge = 99;
    this.audio.playRepair();
    this.callbacks.onSubsystemsChanged?.(cloneSubsystems(this.subsystems), undefined, false);
  }

  public setSubsystems(next: ShipSubsystems, isCruiser?: boolean): void {
    this.subsystems = cloneSubsystems(next);
    this.subsystemEffects = computeSubsystemEffects(this.subsystems);
    if (isCruiser !== undefined) {
      this.isCruiserClass = isCruiser;
    }
    const maxShieldCap = this.stats.maxShield * this.subsystemEffects.shieldCapMult;
    this.shield = Math.min(this.shield, maxShieldCap);
    const wasDisabled = this.disabledCruiser;
    this.disabledCruiser =
      (this.isCruiserClass || this.carrierCapacity > 0) &&
      (this.hull <= 0 || !isCruiserRecovered(this.subsystems));
    if (wasDisabled && !this.disabledCruiser) {
      this.emergencyRepairActive = false;
    }
  }

  public setActiveShipClass(shipClass: ShipClassId): void {
    this.activePlayerShipClass = shipClass;
  }

  public getSubsystems(): ShipSubsystems {
    return cloneSubsystems(this.subsystems);
  }

  public getSubsystemEffects(): ComputedSubsystemEffects {
    return this.subsystemEffects;
  }

  public isDisabledCruiser(): boolean {
    return this.disabledCruiser;
  }

  public toggleEmergencyRepair(): boolean {
    if (!canRunEmergencyRepair(this.subsystems) && !this.disabledCruiser) {
      this.emergencyRepairActive = false;
      return false;
    }
    this.emergencyRepairActive = !this.emergencyRepairActive;
    if (this.emergencyRepairActive) {
      this.wreckEventNotice = 'Réparation d’urgence gratuite active (propulsion & réacteur -> 20 %).';
      this.wreckEventTimer = 4.2;
    }
    return this.emergencyRepairActive;
  }

  public getActiveWeapon(): PlayerWeaponId {
    return this.activeWeapon;
  }

  public setWeapon(id: PlayerWeaponId): void {
    if (this.activeWeapon === id) return;
    this.activeWeapon = id;
    this.burstQueueRemaining = 0;
    this.burstQueueTimer = 0;
  }

  public cycleWeapon(): PlayerWeaponId {
    const idx = WEAPON_ORDER.indexOf(this.activeWeapon);
    const next = WEAPON_ORDER[(idx + 1) % WEAPON_ORDER.length];
    this.setWeapon(next);
    return next;
  }

  public setManualTarget(id: string | null): void {
    this.manualTargetId = id;
    if (id && id !== this.lockedTargetId) {
      this.lockProgress = 0;
    }
  }

  public setPlayerCargo(cargo: ResourceCargo): void {
    for (let i = 0; i < RESOURCE_ORDER.length; i++) {
      const k = RESOURCE_ORDER[i];
      this.playerCargoSnapshot[k] = Math.max(0, Math.trunc(cargo[k] ?? 0));
    }
  }

  public isInCombat(): boolean {
    if (this.destroyedTimer > 0) return false;
    for (let i = 0; i < this.enemies.length; i++) {
      if (this.enemies[i].aggro) return true;
    }
    return false;
  }

  public isFleeActive(): boolean {
    return this.fleeActive && this.isInCombat();
  }

  public openFleeConfirm(): void {
    if (!this.isInCombat() || this.fleeActive) return;
    this.fleeConfirmOpen = true;
  }

  public confirmFlee(): void {
    if (!this.isInCombat()) {
      this.fleeConfirmOpen = false;
      return;
    }
    this.fleeConfirmOpen = false;
    this.fleeActive = true;
    this.fleeTotalSec = getHyperspaceFleeChargeSec(this.activePlayerShipClass);
    this.fleeRemainingSec = this.fleeTotalSec;
    this.fleeElapsedSec = 0;
    this.fleeInterruptedCount = 0;
    this.fleeHitFreezeTimer = 0;
    this.fleeStatus = 'advancing';
    this.fleeReport = null;
    this.autoPursuitActive = false;

    // Prompt 19: recall all embarked fighters/corvettes before jumping out
    let recalled = 0;
    for (let i = 0; i < this.escortFighters.length; i++) {
      const f = this.escortFighters[i];
      if (f.state !== 'docked') {
        f.state = 'returning';
        recalled += 1;
      }
    }
    this.fleeRecalledCount = recalled;
    if (recalled > 0) {
      this.fightersRecalling = true;
    }
  }

  public cancelFlee(): void {
    this.fleeConfirmOpen = false;
    this.fleeActive = false;
    this.fleeHitFreezeTimer = 0;
    this.fleeStatus = 'idle';
    this.fleeTotalSec = getHyperspaceFleeChargeSec(this.activePlayerShipClass);
    this.fleeRemainingSec = this.fleeTotalSec;
    this.fleeElapsedSec = 0;
    this.fleeInterruptedCount = 0;
    this.fleeRecalledCount = 0;
  }

  public dismissFleeReport(): void {
    this.fleeReport = null;
  }

  public setSectorName(name: string): void {
    if (name && name.trim().length > 0) {
      this.currentSystemName = name.trim();
    }
  }

  private resetCombatLootAndFlee(): void {
    for (let i = 0; i < RESOURCE_ORDER.length; i++) {
      const k = RESOURCE_ORDER[i];
      this.combatLootEarned[k] = 0;
      this.fleeLossScratch[k] = 0;
    }
    this.fleeConfirmOpen = false;
    this.fleeActive = false;
    this.fleeHitFreezeTimer = 0;
    this.fleeStatus = 'idle';
    this.fleeTotalSec = getHyperspaceFleeChargeSec(this.activePlayerShipClass);
    this.fleeRemainingSec = this.fleeTotalSec;
    this.fleeElapsedSec = 0;
    this.fleeInterruptedCount = 0;
    this.fleeRecalledCount = 0;
    this.prevInCombat = false;
  }

  private computeFleeEstimate(): {
    engagedCount: number;
    hullDamagePct: number;
    lootLossPct: number;
    cargoLossPct: number;
    summary: string;
    loss: ResourceCargo;
  } {
    let engagedCount = 0;
    let hasCruiser = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.aggro) continue;
      engagedCount += 1;
      if (e.arch === 'cruiser') hasCruiser = true;
    }

    const missingHull = Math.max(0, Math.min(1, 1 - this.hull / Math.max(1, this.stats.maxHull)));
    const pressure = engagedCount + (hasCruiser ? 1 : 0);

    // Situational loss: losing part of combat loot + part of base hold (always < death penalty!)
    const lootLossRate = Math.min(
      0.72,
      Math.max(0.35, 0.35 + missingHull * 0.25 + Math.max(0, pressure - 1) * 0.05),
    );
    const rawHoldRate = 0.03 + missingHull * 0.07 + Math.min(0.06, Math.max(0, pressure - 1) * 0.015);
    const cargoLossRate = Math.min(rawHoldRate, this.stats.deathCargoLossRate * 0.55);

    const parts: string[] = [];
    for (let i = 0; i < RESOURCE_ORDER.length; i++) {
      const k = RESOURCE_ORDER[i];
      const earned = this.combatLootEarned[k] ?? 0;
      const owned = this.playerCargoSnapshot[k] ?? 0;
      const lootPart = Math.floor(earned * lootLossRate);
      const baseHold = Math.max(0, owned - earned);
      const holdRate = k === 'credits' ? cargoLossRate * 0.5 : cargoLossRate;
      const holdPart = Math.floor(baseHold * holdRate);
      const totalLoss = Math.min(owned, lootPart + holdPart);
      this.fleeLossScratch[k] = totalLoss;
      if (totalLoss > 0) {
        parts.push(`-${totalLoss} ${RESOURCE_META[k].label}`);
      }
    }

    return {
      engagedCount,
      hullDamagePct: Math.round(missingHull * 100),
      lootLossPct: Math.round(lootLossRate * 100),
      cargoLossPct: Math.round(cargoLossRate * 100),
      summary: parts.length > 0 ? parts.join(' · ') : 'Aucune perte (soute vide)',
      loss: this.fleeLossScratch,
    };
  }

  private completeFlee(): void {
    const est = this.computeFleeEstimate();
    const lostCopy: ResourceCargo = {
      titane: est.loss.titane ?? 0,
      silicium: est.loss.silicium ?? 0,
      plasma: est.loss.plasma ?? 0,
      quantique: est.loss.quantique ?? 0,
      metaux: est.loss.metaux ?? 0,
      cristaux: est.loss.cristaux ?? 0,
      gaz: est.loss.gaz ?? 0,
      alliages: est.loss.alliages ?? 0,
      composants: est.loss.composants ?? 0,
      carburant: est.loss.carburant ?? 0,
      credits: est.loss.credits ?? 0,
    };
    const unitsOutsideLabels: string[] = [];
    for (let i = 0; i < this.escortFighters.length; i++) {
      const f = this.escortFighters[i];
      if (f.state !== 'docked') {
        unitsOutsideLabels.push(f.isCorvette ? `Corvette ${i + 1}` : `Chasseur ${i + 1}`);
        f.state = 'docked';
      }
    }
    const report = resolveHyperspaceFleeOutcome({
      shipClass: this.activePlayerShipClass,
      chargeSec: this.fleeTotalSec,
      elapsedSec: this.fleeElapsedSec,
      interruptedCount: this.fleeInterruptedCount,
      fightersRecalled: this.fleeRecalledCount,
      unitsOutsideLabels,
      lostCargoSummary: est.summary,
      hullDamagePct: est.hullDamagePct,
      sectorName: this.currentSystemName,
    });
    this.callbacks.onCombatFled?.(lostCopy, est.summary, report);

    // Clear the active hostile squadron and any incoming enemy missiles
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.aggro) continue;
      if (this.lockedTargetId === e.id) {
        this.lockedTargetId = null;
        this.lockProgress = 0;
      }
      if (this.manualTargetId === e.id) {
        this.manualTargetId = null;
      }
      this.disposeEnemy(e);
      this.enemies.splice(i, 1);
    }
    for (let i = 0; i < MAX_MISSILES; i++) {
      if (this.missiles[i].active && !this.missiles[i].fromPlayer) {
        this.missiles[i].active = false;
      }
    }
    for (let i = 0; i < MAX_BOLTS; i++) {
      if (this.bolts[i].active && !this.bolts[i].fromPlayer) {
        this.bolts[i].active = false;
      }
    }

    this.sectorRefreshCooldown = 12.0;
    this.resetCombatLootAndFlee();
    this.fleeReport = report;
    this.fleeFinishedNotice = formatFleeReportHeadline(report);
    this.fleeNoticeTimer = 8.0;
  }

  /** Launch or recall the carrier's embarked escort fighter squadron (scaled by live hangar health). */
  public toggleCarrierFighters(
    capacity: number,
    shipPos: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    shipVel: THREE.Vector3,
    hangarBayPoints?: THREE.Vector3[],
  ): 'launched' | 'recalling' | 'none' {
    const cap = Math.max(0, Math.min(MAX_ESCORT_FIGHTERS, capacity));
    this.carrierCapacity = cap;
    if (cap <= 0) return 'none';

    const hangarCap = computeHangarLaunchCapacity(
      this.subsystems.hangars,
      cap,
      HANGAR_BASE_MAX_CORVETTES,
      this.disabledCruiser,
    );
    const anyOut = this.escortFighters.some((f) => f.state !== 'docked');
    if (!anyOut || this.fightersRecalling) {
      if (!hangarCap.canLaunch || hangarCap.maxFighters <= 0) {
        this.capitalNotice = hangarCap.tierLabel;
        this.capitalNoticeTimer = 3.5;
        return 'none';
      }
      const cooldownMult = Math.max(1, this.subsystemEffects.hangarLaunchCooldownMult);
      this.fightersRecalling = false;
      if (this.hangarOrder === 'return_to_hangar') {
        this.hangarOrder = 'protect_me';
      }
      for (let i = 0; i < hangarCap.maxFighters; i++) {
        const f = this.escortFighters[i];
        if (f.state === 'docked') {
          f.bayIndex = i % Math.max(1, hangarBayPoints?.length || 2);
          if (hangarBayPoints && hangarBayPoints.length > 0) {
            f.pos.copy(hangarBayPoints[f.bayIndex]).applyQuaternion(shipQuat).add(shipPos);
          } else {
            const side = i % 2 === 0 ? -1 : 1;
            f.pos.set(side * 18, 0, 0).applyQuaternion(shipQuat).add(shipPos);
          }
          f.vel.copy(shipVel);
          f.quat.copy(shipQuat);
          f.launchTimer = (0.65 + (i % 3) * 0.25) * cooldownMult;
        }
        f.state = 'launching';
      }
      this.capitalNotice = `Escadrille lancée (${hangarCap.maxFighters} chass.)`;
      this.capitalNoticeTimer = 3.2;
      return 'launched';
    } else {
      this.setHangarOrder('return_to_hangar');
      return 'recalling';
    }
  }

  /** Launches escort corvettes from the cruiser hangar when hangar integrity allows (> 50%). */
  public launchHangarCorvettes(
    capacity: number,
    shipPos: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    shipVel: THREE.Vector3,
    hangarBayPoints?: THREE.Vector3[],
  ): number {
    const cap = Math.max(0, Math.min(MAX_ESCORT_FIGHTERS, capacity));
    this.carrierCapacity = cap;
    const hangarCap = computeHangarLaunchCapacity(
      this.subsystems.hangars,
      cap,
      HANGAR_BASE_MAX_CORVETTES,
      this.disabledCruiser,
    );
    if (!hangarCap.canLaunch || hangarCap.maxCorvettes <= 0) {
      this.capitalNotice =
        this.subsystems.hangars <= 50
          ? 'Hangars < 51% : corvettes indisponibles'
          : hangarCap.tierLabel;
      this.capitalNoticeTimer = 3.5;
      return 0;
    }
    const cooldownMult = Math.max(1, this.subsystemEffects.hangarLaunchCooldownMult);
    this.fightersRecalling = false;
    if (this.hangarOrder === 'return_to_hangar') {
      this.hangarOrder = 'protect_me';
    }
    let launched = 0;
    for (let c = 0; c < hangarCap.maxCorvettes; c++) {
      const f = this.escortFighters[MAX_ESCORT_FIGHTERS + c];
      if (!f) continue;
      if (f.state === 'docked') {
        f.bayIndex = c % Math.max(1, hangarBayPoints?.length || 2);
        if (hangarBayPoints && hangarBayPoints.length > 0) {
          f.pos.copy(hangarBayPoints[f.bayIndex]).applyQuaternion(shipQuat).add(shipPos);
        } else {
          const side = c % 2 === 0 ? -1 : 1;
          f.pos.set(side * 28, -4, 0).applyQuaternion(shipQuat).add(shipPos);
        }
        f.vel.copy(shipVel);
        f.quat.copy(shipQuat);
        f.launchTimer = (1.1 + c * 0.4) * cooldownMult;
        f.state = 'launching';
        launched += 1;
      } else if (f.state === 'returning') {
        f.state = 'escort';
        launched += 1;
      }
    }
    if (launched > 0) {
      this.capitalNotice = `${launched} corvette${launched > 1 ? 's' : ''} lancée${launched > 1 ? 's' : ''}`;
      this.capitalNoticeTimer = 3.2;
    }
    return launched;
  }

  /** Updates the tactical order for all deployed cruiser hangar fighters & corvettes. */
  public setHangarOrder(order: HangarOrder): void {
    this.hangarOrder = order;
    if (order === 'return_to_hangar') {
      this.fightersRecalling = true;
      for (let i = 0; i < MAX_ESCORT_UNITS; i++) {
        const f = this.escortFighters[i];
        if (f.state !== 'docked') f.state = 'returning';
      }
      this.capitalNotice = 'Ordre hangar : retour escorte';
    } else {
      this.fightersRecalling = false;
      for (let i = 0; i < MAX_ESCORT_UNITS; i++) {
        const f = this.escortFighters[i];
        if (f.state === 'returning') f.state = 'escort';
      }
      this.capitalNotice =
        order === 'attack_target'
          ? 'Ordre hangar : attaquer ma cible'
          : 'Ordre hangar : me protéger';
    }
    this.capitalNoticeTimer = 2.8;
  }

  /** Sets the 3-way capital ship power allocation (normalized to 100%). */
  public setPowerAllocation(alloc: PowerAllocation): PowerAllocation {
    this.powerAllocation = normalizePowerAllocation(alloc);
    this.powerMultipliers = computePowerMultipliers(this.powerAllocation);
    return { ...this.powerAllocation };
  }

  public getPowerEngineMultipliers(): { thrustMult: number; turnMult: number } {
    return {
      thrustMult: this.powerMultipliers.thrustMult,
      turnMult: this.powerMultipliers.turnMult,
    };
  }

  /** Holds or releases the chargeable capital laser weapon. */
  public setChargeLaserHold(holding: boolean): void {
    this.chargeLaserHolding = holding;
  }

  /**
   * War Robots-style enemy targeting cycle:
   * First press locks the nearest active enemy; each subsequent press switches to the next one.
   */
  public cycleEnemyTarget(
    shipPos: THREE.Vector3,
    pvpTargets: PvpTargetProxy[],
  ): { id: string; index: number; total: number } | null {
    const list: Array<{ id: string; dist: number }> = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const d = e.pos.distanceTo(shipPos);
      if (e.aggro || d <= 8000) list.push({ id: e.id, dist: d });
    }
    if (this.pvpEnabled) {
      for (let i = 0; i < pvpTargets.length; i++) {
        const p = pvpTargets[i];
        const d = p.pos.distanceTo(shipPos);
        if (d <= 8000) list.push({ id: `ally:${p.slot}`, dist: d });
      }
    }
    if (list.length === 0) {
      this.enemyLockIndex = 0;
      this.enemyTargetCount = 0;
      return null;
    }
    list.sort((a, b) => a.id.localeCompare(b.id));
    // First tap when no enemy is manually locked picks closest enemy
    const curId = this.manualTargetId ?? this.lockedTargetId;
    const curIdx = curId ? list.findIndex((t) => t.id === curId) : -1;
    let nextIdx: number;
    if (curIdx < 0) {
      let bestI = 0;
      for (let i = 1; i < list.length; i++) {
        if (list[i].dist < list[bestI].dist) bestI = i;
      }
      nextIdx = bestI;
    } else {
      nextIdx = (curIdx + 1) % list.length;
    }
    const chosen = list[nextIdx];
    this.manualTargetId = chosen.id;
    this.lockedTargetId = chosen.id;
    this.lockProgress = 1.0;
    this.enemyLockIndex = nextIdx + 1;
    this.enemyTargetCount = list.length;
    this.audio.playLockBeep(true);
    return { id: chosen.id, index: nextIdx + 1, total: list.length };
  }

  /** Returns the best hostile (locked, manual, or nearest enemy) for optional Auto-Pursuit. */
  public getBestPursuitTarget(
    shipPos: THREE.Vector3,
    outPos: THREE.Vector3,
    outVel: THREE.Vector3,
  ): { id: string; name: string; dist: number } | null {
    let pick: EnemyUnit | null = null;
    if (this.manualTargetId) {
      pick = this.enemies.find((e) => e.id === this.manualTargetId) ?? null;
    }
    if (!pick && this.lockedTargetId) {
      pick = this.enemies.find((e) => e.id === this.lockedTargetId) ?? null;
    }
    if (!pick && this.enemies.length > 0) {
      let bestD = Infinity;
      for (let i = 0; i < this.enemies.length; i++) {
        const d = this.enemies[i].pos.distanceTo(shipPos);
        if (d < bestD) {
          bestD = d;
          pick = this.enemies[i];
        }
      }
    }
    if (!pick) return null;
    const dist = pick.pos.distanceTo(shipPos);
    if (dist > 4200) return null;
    outPos.copy(pick.pos);
    outVel.copy(pick.vel);
    return { id: pick.id, name: pick.name, dist };
  }

  public getTacticalTargets(): Array<{ id: string; kind: 'enemy' | 'wreck' | 'asteroid'; name: string; pos: THREE.Vector3 }> {
    const list: Array<{ id: string; kind: 'enemy' | 'wreck' | 'asteroid'; name: string; pos: THREE.Vector3 }> = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      list.push({ id: e.id, kind: 'enemy', name: e.name, pos: e.pos });
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (!w.looted) list.push({ id: w.id, kind: 'wreck', name: w.name, pos: w.pos });
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      list.push({ id: a.id, kind: 'asteroid', name: a.name, pos: a.pos });
    }
    return list;
  }

  public findTargetPosition(id: string, out: THREE.Vector3): { name: string; kindLabel: string } | null {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.id === id) {
        out.copy(e.pos);
        return {
          name: e.name,
          kindLabel: e.isAerial
            ? 'Escadrille aérienne'
            : e.arch === 'cruiser'
              ? 'Croiseur ennemi géant'
              : e.arch === 'corvette'
                ? 'Corvette hostile'
                : 'Corsaire spatial',
        };
      }
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (w.id === id && !w.looted) {
        out.copy(w.pos);
        return { name: w.name, kindLabel: 'Épave à piller' };
      }
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      if (a.id === id) {
        out.copy(a.pos);
        return { name: a.name, kindLabel: 'Astéroïde minable' };
      }
    }
    return null;
  }

  public pickTargetAtScreen(
    camera: THREE.PerspectiveCamera,
    tapX: number,
    tapY: number,
    width: number,
    height: number,
    isTouch: boolean,
  ): { id: string; kind: 'enemy' | 'wreck' | 'asteroid'; name: string } | null {
    const maxPx = isTouch ? 52 : 34;
    let best: { id: string; kind: 'enemy' | 'wreck' | 'asteroid'; name: string } | null = null;
    let bestDist = maxPx;

    const testPoint = (
      pos: THREE.Vector3,
      id: string,
      kind: 'enemy' | 'wreck' | 'asteroid',
      name: string,
      priorityBias: number,
    ) => {
      _proj.copy(pos).project(camera);
      if (_proj.z < -1 || _proj.z > 1) return;
      const px = (_proj.x * 0.5 + 0.5) * width;
      const py = (-_proj.y * 0.5 + 0.5) * height;
      const d = Math.hypot(px - tapX, py - tapY);
      const eff = d - priorityBias;
      if (d <= maxPx && eff < bestDist) {
        bestDist = eff;
        best = { id, kind, name };
      }
    };

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      testPoint(e.pos, e.id, 'enemy', e.name, 10);
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (!w.looted) testPoint(w.pos, w.id, 'wreck', w.name, 4);
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      testPoint(a.pos, a.id, 'asteroid', a.name, 0);
    }
    return best;
  }

  /** Shift all world-local entities cleanly during floating-origin rebase. */
  public shiftOrigin(dx: number, dy: number, dz: number): void {
    if (this.fragments.mesh.visible) {
      this.fragments.mesh.position.x -= dx;
      this.fragments.mesh.position.y -= dy;
      this.fragments.mesh.position.z -= dz;
    }
    this.worldAnchor.x -= dx;
    this.worldAnchor.y -= dy;
    this.worldAnchor.z -= dz;
    this.gimbalWorldPoint.x -= dx;
    this.gimbalWorldPoint.y -= dy;
    this.gimbalWorldPoint.z -= dz;
    this.gimbalSmoothedPoint.x -= dx;
    this.gimbalSmoothedPoint.y -= dy;
    this.gimbalSmoothedPoint.z -= dz;
    this.leadSmoothedPoint.x -= dx;
    this.leadSmoothedPoint.y -= dy;
    this.leadSmoothedPoint.z -= dz;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      e.pos.x -= dx;
      e.pos.y -= dy;
      e.pos.z -= dz;
      if (e.railPath) {
        _v4.set(dx, dy, dz);
        e.railPath.start.sub(_v4);
        e.railPath.end.sub(_v4);
      }
      e.patrolAnchor.x -= dx;
      e.patrolAnchor.y -= dy;
      e.patrolAnchor.z -= dz;
      e.group.position.copy(e.pos);
      for (let w = 0; w < e.weakPoints.length; w++) {
        e.weakPoints[w].worldPos.x -= dx;
        e.weakPoints[w].worldPos.y -= dy;
        e.weakPoints[w].worldPos.z -= dz;
      }
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      a.pos.x -= dx;
      a.pos.y -= dy;
      a.pos.z -= dz;
      a.mesh.position.copy(a.pos);
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      w.pos.x -= dx;
      w.pos.y -= dy;
      w.pos.z -= dz;
      w.group.position.copy(w.pos);
    }
    for (let i = 0; i < this.escortFighters.length; i++) {
      if (this.escortFighters[i].state !== 'docked') {
        this.escortFighters[i].pos.x -= dx;
        this.escortFighters[i].pos.y -= dy;
        this.escortFighters[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.bolts.length; i++) {
      if (this.bolts[i].active) {
        this.bolts[i].pos.x -= dx;
        this.bolts[i].pos.y -= dy;
        this.bolts[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.missiles.length; i++) {
      if (this.missiles[i].active) {
        this.missiles[i].pos.x -= dx;
        this.missiles[i].pos.y -= dy;
        this.missiles[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.muzzles.length; i++) {
      if (this.muzzles[i].active) {
        this.muzzles[i].pos.x -= dx;
        this.muzzles[i].pos.y -= dy;
        this.muzzles[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.fireParticles.length; i++) {
      if (this.fireParticles[i].active) {
        this.fireParticles[i].pos.x -= dx;
        this.fireParticles[i].pos.y -= dy;
        this.fireParticles[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.smokeParticles.length; i++) {
      if (this.smokeParticles[i].active) {
        this.smokeParticles[i].pos.x -= dx;
        this.smokeParticles[i].pos.y -= dy;
        this.smokeParticles[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.lootPods.length; i++) {
      if (this.lootPods[i].active) {
        this.lootPods[i].pos.x -= dx;
        this.lootPods[i].pos.y -= dy;
        this.lootPods[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.shards.length; i++) {
      if (this.shards[i].active) {
        this.shards[i].pos.x -= dx;
        this.shards[i].pos.y -= dy;
        this.shards[i].pos.z -= dz;
      }
    }
    _v4.set(dx, dy, dz);
    for (const beam of this.beams) {
      if (!beam.active) continue;
      beam.start.sub(_v4);
      beam.end.sub(_v4);
    }
    for (let i = 0; i < this.pendingExplosions.length; i++) {
      if (this.pendingExplosions[i].active) {
        this.pendingExplosions[i].pos.x -= dx;
        this.pendingExplosions[i].pos.y -= dy;
        this.pendingExplosions[i].pos.z -= dz;
      }
    }
  }

  /** Clear & deterministically generate asteroids, wrecks, and threat-appropriate patrols ahead of ship. */
  public populateAroundShip(
    seed: number,
    playerPos: THREE.Vector3,
    planetCtx?: PlanetAtmosphereContext,
    shipForward?: THREE.Vector3,
  ): void {
    this.clearDynamicEntities();
    this.resetCombatLootAndFlee();
    this.fleeReport = null;
    this.fleeFinishedNotice = '';
    this.fleeNoticeTimer = 0;
    this.systemSeed = seed;
    this.worldAnchor.copy(playerPos);
    const threat = computeSectorThreat(seed);
    this.threatLevel = threat.level;
    this.threatLabel = threat.label;
    this.currentPlanetHostile = isPlanetHostile(seed, planetCtx?.planetKey, this.threatLevel);
    this.lastAerialPlanetKey = '';

    const rng = new DetRng(hashInt(seed ^ (this.encounterCounter * 7919)));
    this.encounterCounter += 1;

    const fwd = shipForward && shipForward.lengthSq() > 0.01 ? shipForward.clone().normalize() : new THREE.Vector3(0, 0, -1);
    const right = new THREE.Vector3().crossVectors(fwd, _upAxis);
    if (right.lengthSq() < 0.01) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

    // 1. Asteroids & 2. Derelict wrecks
    this.populateScenicObstacles(playerPos, planetCtx, rng, fwd);

    // 3. Threat-appropriate enemy presence — ALWAYS spawned in the forward arc (never ambushing behind!)
    if (planetCtx?.inAtmosphere && planetCtx.center) {
      if (this.currentPlanetHostile && !planetCtx.inGasGiant) {
        this.spawnAerialSquadron(playerPos, planetCtx, 2, fwd);
        this.lastAerialPlanetKey = planetCtx.planetKey ?? '';
      }
      return;
    }

    // Peaceful systems (~45%) stay calm for pure exploration & mining (player can call a patrol anytime)
    if (this.threatLevel === 'peaceful') return;

    // Contested systems (~35%): close-quarters patrol already visible ahead
    // Pirate zones (~20%): 1 looming enemy cruiser + 2 tight escorts (80–250 m hull clearance!)
    if (this.threatLevel === 'pirate') {
      const cruiserDist = computeSafeSpawnDist(
        CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMinM,
        CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMaxM,
        74,
        14,
        rng.next(),
      );
      const cruiserPos = playerPos
        .clone()
        .addScaledVector(fwd, cruiserDist + this.capitalHull.clearance)
        .addScaledVector(right, rng.range(-55, 55))
        .addScaledVector(up, rng.range(-20, 38));
      if (!this.isInsidePlanet(cruiserPos, planetCtx, 420)) {
        const cruiser = this.spawnEnemy(cruiserPos, 'cruiser', rng, fwd);
        cruiser.aggro = true;
      }
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const pos = cruiserPos
          .clone()
          .addScaledVector(right, side * rng.range(105, 165))
          .addScaledVector(fwd, -rng.range(42, 88))
          .addScaledVector(up, rng.range(-32, 46));
        if (this.isInsidePlanet(pos, planetCtx, 280)) continue;
        const unit = this.spawnEnemy(pos, i === 0 ? 'corvette' : 'corsair', rng, fwd);
        unit.aggro = true;
      }
      return;
    }

    const spaceCount = 2;
    for (let i = 0; i < spaceCount; i++) {
      const spreadAngle = (i - (spaceCount - 1) * 0.5) * 0.34 + rng.range(-0.08, 0.08);
      const dist = this.capitalHull.clearance + rng.range(260, 440);
      const vert = rng.range(-48, 56);
      const pos = playerPos
        .clone()
        .addScaledVector(fwd, Math.cos(spreadAngle) * dist)
        .addScaledVector(right, Math.sin(spreadAngle) * dist)
        .addScaledVector(up, vert);
      if (this.isInsidePlanet(pos, planetCtx, 280)) continue;
      const arch: EnemyArch = i === 1 && rng.next() < 0.4 ? 'corvette' : 'corsair';
      const unit = this.spawnEnemy(pos, arch, rng, fwd);
      unit.aggro = false;
    }
  }

  /** Explicitly spawn a fresh pirate or aerial wave in front of the player (for action on demand). */
  /** A directed sortie uses the normal AI, loot and damage paths. No duplicate
   * capital and no growing waves when the player opens the orders repeatedly. */
  public deploySortie(ships:EnemyArch[], beat:number, origin:THREE.Vector3, rotation:THREE.Quaternion,
    planet:PlanetAtmosphereContext | undefined, clearance:number) {
    const rng = new DetRng(hashInt(this.systemSeed ^ ++this.encounterCounter));
    const forward = new THREE.Vector3(0,0,-1).applyQuaternion(rotation);
    const flank = beat%2 ? -1 : 1;
    this.activeFormation = AI_FORMATIONS[beat%AI_FORMATIONS.length];
    const capital = (a:EnemyArch) => ['carrier','cruiser','destroyer','dreadnought'].includes(a);
    const target = ships[0];
    const active = this.enemies.find(e => e.arch === target && e.hp>0 && e.pos.distanceToSquared(origin)<(2400+clearance)**2);
    if (active) {
      this.setManualTarget(active.id);
      return true;
    }
    let deployed = false;
    for (let i=0; i<ships.length; i++) {
      const arch=ships[i], heavy=capital(arch);
      const near=this.enemies.filter(e => e.pos.distanceToSquared(origin)<(2200+clearance)**2 && e.hp>0);
      if (near.length>=7 || this.enemies.length>=18 || (heavy && near.some(e=>e.isCapital))) break;
      const lane = i===0 ? 0 : i===1 ? -1 : 1;
      const point = new THREE.Vector3(flank*(lane*(beat%3===0 ? 130 : 94)+24),
        lane*(beat%3===1 ? 80 : -24)+12, -(clearance+(heavy ? 425 : i===0 ? 255 : 195)+i*25))
        .applyQuaternion(rotation).add(origin);
      if (this.isInsidePlanet(point,planet,heavy?190:65)) continue;
      const unit=this.spawnEnemy(point,arch,rng,forward);
      unit.aggro=true;
      unit.aiPhase='attack_pass';
      unit.aiState='attack';
      unit.phaseTimer=4.5+i*1.35;
      unit.formationSlot=i;
      if (!deployed) this.setManualTarget(unit.id);
      deployed=true;
    }
    return deployed;
  }


  public spawnCombatWave(
    playerPos: THREE.Vector3,
    planetCtx?: PlanetAtmosphereContext,
    shipForward?: THREE.Vector3,
  ): void {
    const rng = new DetRng(hashInt(this.systemSeed ^ (this.encounterCounter * 2654435761)));
    this.encounterCounter += 1;
    const fwd = shipForward && shipForward.lengthSq() > 0.01 ? shipForward.clone().normalize() : new THREE.Vector3(0, 0, -1);

    if (planetCtx?.inAtmosphere && planetCtx.center) {
      const existingAerial = this.enemies.filter((e) => e.isAerial).length;
      const toAdd = Math.max(1, Math.min(3, 3 - existingAerial));
      this.spawnAerialSquadron(playerPos, planetCtx, toAdd, fwd);
      return;
    }

    const right = new THREE.Vector3().crossVectors(fwd, _upAxis);
    if (right.lengthSq() < 0.01) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, fwd).normalize();

    this.activeFormation = AI_FORMATIONS[this.encounterCounter % AI_FORMATIONS.length];
    const hasCapital = this.enemies.some((e) => e.isCapital);
    if (!hasCapital) {
      // Prompt 17: cycle deterministically across dreadnought, carrier, destroyer & cruiser compositions
      const compIdx = this.encounterCounter % 4;
      const capArch: EnemyArch =
        compIdx === 0
          ? 'dreadnought'
          : compIdx === 1
            ? 'carrier'
            : compIdx === 2
              ? 'destroyer'
              : 'cruiser';
      const escortArchs: [EnemyArch, EnemyArch] =
        compIdx === 0
          ? ['frigate', 'bomber']
          : compIdx === 1
            ? ['frigate', 'corsair']
            : compIdx === 2
              ? ['corvette', 'corsair']
              : ['frigate', 'bomber'];
      const estCapRadius =
        capArch === 'dreadnought' ? 105 : capArch === 'carrier' ? 92 : capArch === 'destroyer' ? 86 : 68;
      const capDist = computeSafeSpawnDist(
        CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMinM,
        CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMaxM,
        estCapRadius,
        14,
        rng.next(),
      );
      const cPos = playerPos
        .clone()
        .addScaledVector(fwd, capDist + this.capitalHull.clearance)
        .addScaledVector(right, rng.range(-48, 48))
        .addScaledVector(up, rng.range(-18, 36));
      if (!this.isInsidePlanet(cPos, planetCtx, 360)) {
        const cap = this.spawnEnemy(cPos, capArch, rng, fwd);
        cap.aggro = true;
        cap.aiPhase = 'attack_pass';
        cap.aiState = 'attack';
        cap.phaseTimer = 8.5;
        cap.formationSlot = 0;
      }
      for (let i = 0; i < 2; i++) {
        const side = i === 0 ? -1 : 1;
        const pos = cPos
          .clone()
          .addScaledVector(right, side * rng.range(estCapRadius + 55, estCapRadius + 105))
          .addScaledVector(fwd, -rng.range(36, 78))
          .addScaledVector(up, rng.range(-28, 42));
        if (this.isInsidePlanet(pos, planetCtx, 220)) continue;
        const unit = this.spawnEnemy(pos, escortArchs[i], rng, fwd);
        unit.aggro = true;
        unit.aiPhase = 'attack_pass';
        unit.aiState = 'attack';
        unit.formationSlot = i + 1;
        unit.phaseTimer = rng.range(4.5, 6.5);
      }
      return;
    }

    const existing = this.enemies.filter((e) => !e.isAerial && !e.isCapital).length;
    const toAdd = Math.max(1, Math.min(3, 4 - existing));
    for (let i = 0; i < toAdd; i++) {
      const spread = (i - (toAdd - 1) * 0.5) * 0.34 + rng.range(-0.08, 0.08);
      const dist = this.capitalHull.clearance + rng.range(185, 310);
      const pos = playerPos
        .clone()
        .addScaledVector(fwd, Math.cos(spread) * dist)
        .addScaledVector(right, Math.sin(spread) * dist)
        .addScaledVector(up, rng.range(-38, 48));
      if (this.isInsidePlanet(pos, planetCtx, 200)) continue;
      const arch: EnemyArch =
        i === 0 ? 'bomber' : i === toAdd - 1 && toAdd >= 2 ? 'frigate' : 'corsair';
      const unit = this.spawnEnemy(pos, arch, rng, fwd);
      unit.aggro = true;
      unit.aiPhase = 'attack_pass';
      unit.aiState = 'attack';
      unit.phaseTimer = rng.range(4.5, 6.5);
    }
  }

  /** Spawn an aerial atmospheric squadron cleanly AHEAD of the player above a hostile planet. */
  private spawnAerialSquadron(
    playerPos: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext,
    count: number,
    shipForward?: THREE.Vector3,
  ): void {
    if (!planetCtx.center) return;
    const rng = new DetRng(hashInt(this.systemSeed ^ (this.encounterCounter * 4127)));
    this.encounterCounter += 1;

    const upDir = playerPos.clone().sub(planetCtx.center).normalize();
    // Project player's forward heading onto the planet's local horizontal tangent plane
    const fwdProj = (shipForward && shipForward.lengthSq() > 0.01 ? shipForward.clone() : new THREE.Vector3(0, 0, -1))
      .addScaledVector(upDir, -upDir.dot(shipForward ?? new THREE.Vector3(0, 0, -1)));
    if (fwdProj.lengthSq() < 0.01) {
      fwdProj.set(1, 0, 0);
      if (Math.abs(upDir.dot(fwdProj)) > 0.85) fwdProj.set(0, 0, 1);
      fwdProj.crossVectors(upDir, fwdProj);
    }
    fwdProj.normalize();
    const sideProj = new THREE.Vector3().crossVectors(fwdProj, upDir).normalize();

    const playerAlt = Math.max(240, playerPos.distanceTo(planetCtx.center) - planetCtx.radiusMeters);
    const cappedCount = Math.min(3, Math.max(1, count));

    for (let i = 0; i < cappedCount; i++) {
      const ang = (i - (cappedCount - 1) * 0.5) * 0.42 + rng.range(-0.12, 0.12);
      const horiz = this.capitalHull.clearance + rng.range(680, 1120);
      const altOffset = rng.range(40, 210);
      const targetAlt = Math.max(220, playerAlt + altOffset);
      const dirFromCenter = upDir
        .clone()
        .multiplyScalar(planetCtx.radiusMeters + targetAlt)
        .addScaledVector(fwdProj, Math.cos(ang) * horiz)
        .addScaledVector(sideProj, Math.sin(ang) * horiz)
        .normalize();
      const pos = planetCtx.center.clone().addScaledVector(dirFromCenter, planetCtx.radiusMeters + targetAlt);
      const arch: EnemyArch = i === 0 ? 'aerial_fighter' : 'aerial_drone';
      const unit = this.spawnEnemy(pos, arch, rng, fwdProj);
      unit.aggro = true;
      unit.aiPhase = 'attack_pass';
      unit.phaseTimer = rng.range(4.2, 6.0);
    }
  }

  private isInsidePlanet(
    pos: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext | undefined,
    clearance: number,
  ): boolean {
    if (!planetCtx?.center || planetCtx.radiusMeters <= 0) return false;
    return pos.distanceTo(planetCtx.center) < planetCtx.radiusMeters + clearance;
  }

  private disposeEnemy(e: EnemyUnit): void {
    e.assembly.dispose();
    e.shieldRig.dispose();
    this.group.remove(e.group);
  }

  // --- Player-Grade Procedural 24x24 Enemy Spacecraft + Hex Shield Dome ---

  private spawnEnemy(
    pos: THREE.Vector3,
    arch: EnemyArch,
    rng: DetRng,
    playerFwd?: THREE.Vector3,
  ): EnemyUnit {
    const shipSeed = hashInt(this.systemSeed ^ Math.imul(this.encounterCounter + 11, 2654435761) ^ rng.int(1, 999999));
    const { blueprint, faction, displayName } = generateEnemyShipSpec(arch, shipSeed);

    const assembly = arch==='cruiser' ? buildAurora(true,Math.max(132,17.6*blueprint.scale)) : buildCustomSpacecraft(
      blueprint,
      shipSeed,
      this.renderAssets.plumeTexture,
      this.renderAssets.maxAnisotropy,
      this.renderAssets.nozzleGlowTexture,
      true, // keep shadows off for enemy ships to stay silky at 60fps
      true, // lightweight merged draw calls (~15 draw calls, zero extra PBR canvas allocation)
    );

    const isCruiser = arch === 'cruiser';
    const isDestroyer = arch === 'destroyer';
    const isCarrier = arch === 'carrier';
    const isDreadnought = arch === 'dreadnought';
    const isFrigate = arch === 'frigate';
    const isBomber = arch === 'bomber';
    const isCorvette = arch === 'corvette';
    const isAerial = arch === 'aerial_fighter' || arch === 'aerial_drone';
    const isCapitalShip = isCruiser || isDestroyer || isCarrier || isDreadnought;
    const hasDestroyerParts = isDestroyer || isCarrier || isDreadnought;
    const s = blueprint.scale;

    // Conformal 3D hexagonal energy shield + distant silhouette contour (stronger rim on agile fighters)
    const shieldRig = new HexShieldRig({
      sourceGroup: assembly.group,
      colorFull: faction.shieldColorHex,
      colorMid: 0xf59e0b,
      colorLow: 0xef4444,
      baseOpacity: isCapitalShip ? 0.18 : 0.24,
      hexScale: isCapitalShip ? 14.5 : isCorvette || isFrigate ? 9.5 : 7.4,
      offsetFactor: isCapitalShip ? 0.045 : 0.034,
      distantOutline: isCapitalShip ? 0.55 : isCorvette || isFrigate ? 0.74 : 0.94,
    });

    // Rear thruster glow flare so enemy fighters & engines stay clearly identifiable at range
    let navMat = this.navSpriteMats.get(faction.shieldColorHex);
    if (!navMat) {
      navMat = this.trackMat(
        new THREE.SpriteMaterial({
          map: this.beaconGlowTex,
          color: faction.shieldColorHex,
          transparent: true,
          opacity: 0.82,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.navSpriteMats.set(faction.shieldColorHex, navMat);
    }
    const navSprite = new THREE.Sprite(navMat);
    navSprite.position.set(0, 0.12 * s, 2.35 * s);
    const navScale = isCapitalShip ? 13 : isFrigate ? 9.4 : isCorvette || isBomber ? 7.6 : isAerial ? 5.8 : 6.8;
    navSprite.scale.set(navScale, navScale, 1);

    const root = new THREE.Group();
    root.add(assembly.group);
    root.add(shieldRig.mesh);
    root.add(navSprite);

    // Mount 4 glowing destructible weak-point subsystems on heavy capitals (cruiser, destroyer, carrier, dreadnought)
    const weakPoints: EnemyWeakPoint[] = [];
    if (isCapitalShip) {
      const box = new THREE.Box3().setFromObject(assembly.group);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const defs: Array<{ key: string; label: string; kind: WeakPointKind; ox: number; oy: number; oz: number; rFactor: number; hp: number }> = hasDestroyerParts
        ? DESTROYER_PART_DEFS.map((d) => ({
            key: d.key,
            label: d.label,
            kind: d.key,
            ox: d.ox,
            oy: d.oy,
            oz: d.oz,
            rFactor: d.rFactor,
            hp: d.hp,
          }))
        : [
            { key: 'port', label: 'Réacteur B.', kind: 'reactor', ox: -0.34, oy: 0.05, oz: 0.36, rFactor: 0.14, hp: 165 },
            { key: 'stbd', label: 'Réacteur T.', kind: 'reactor', ox: 0.34, oy: 0.05, oz: 0.36, rFactor: 0.14, hp: 165 },
            { key: 'shield', label: 'Bouclier', kind: 'shield', ox: 0.0, oy: 0.56, oz: 0.06, rFactor: 0.13, hp: 185 },
            { key: 'bridge', label: 'Pont', kind: 'bridge', ox: 0.0, oy: 0.52, oz: -0.26, rFactor: 0.12, hp: 155 },
          ];
      for (const d of defs) {
        const lp = new THREE.Vector3(
          center.x + size.x * d.ox,
          center.y + size.y * d.oy,
          center.z + size.z * d.oz,
        );
        const wpRad = Math.max(7.5, Math.min(22, size.y * d.rFactor * 1.15));
        const core = new THREE.Mesh(this.weakCoreGeo, this.weakCoreMats[d.kind]);
        core.scale.setScalar(wpRad * 0.52);
        core.position.copy(lp);
        const halo = new THREE.Mesh(this.weakHaloGeo, this.weakHaloMats[d.kind]);
        halo.scale.setScalar(wpRad * 0.68);
        halo.position.copy(lp);
        root.add(core);
        root.add(halo);
        weakPoints.push({
          id: `wp-${this.encounterCounter}-${weakPoints.length}-${d.key}`,
          label: d.label,
          kind: d.kind,
          localPos: lp,
          worldPos: lp.clone().add(pos),
          radius: wpRad * 1.15,
          hp: d.hp,
          maxHp: d.hp,
          destroyed: false,
          mesh: core,
          halo,
        });
      }
    }

    root.position.copy(pos);
    this.group.add(root);

    const id = `enemy-${this.encounterCounter}-${this.enemies.length}-${rng.int(100, 9999)}`;
    const maxHp = isDreadnought
      ? 2350
      : isDestroyer
        ? 1680
        : isCarrier
          ? 1520
          : isCruiser
            ? 1150
            : isFrigate
              ? 520
              : isCorvette
                ? 280
                : isBomber
                  ? 135
                  : isAerial
                    ? 70
                    : 88;
    const maxShield = isDreadnought
      ? 1100
      : isDestroyer
        ? 720
        : isCarrier
          ? 820
          : isCruiser
            ? 520
            : isFrigate
              ? 360
              : isCorvette
                ? 175
                : isBomber
                  ? 80
                  : isAerial
                    ? 48
                    : 62;
    const hitRadius = isCapitalShip
      ? Math.max(isDreadnought ? 98 : isCarrier ? 86 : isDestroyer ? 80 : 66, (isDreadnought ? 9.2 : 8.8) * s)
      : isFrigate
        ? Math.max(24.0, 8.2 * s)
        : Math.max(10.0, 7.6 * s);

    // Initial heading faces roughly back toward the player for dramatic visual approach
    const initQuat = new THREE.Quaternion();
    if (playerFwd && playerFwd.lengthSq() > 0.01) {
      const towardPlayer = playerFwd.clone().negate();
      _mat.lookAt(pos, pos.clone().add(towardPlayer), _upAxis);
      initQuat.setFromRotationMatrix(_mat);
    }

    const unit: EnemyUnit = {
      id,
      name: displayName,
      arch,
      faction,
      isAerial,
      isCapital: isCapitalShip,
      group: root,
      assembly,
      shieldRig,
      weakPoints,
      speedMult: 1,
      shieldRegenMult: 1,
      turretFireMult: 1,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      quat: initQuat,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      shieldRegenDelay: 0,
      radius: hitRadius,
      fireCooldown: rng.range(1.2, 2.2),
      missileCooldown: rng.range(7.0, 10.5),
      strafeSign: rng.next() > 0.5 ? 1 : -1,
      aggro: false,
      patrolAnchor: pos.clone(),
      patrolPhase: rng.range(0, Math.PI * 2),
      aiPhase: 'patrol',
      aiState: 'patrol',
      aiRole: resolveAiRoleForArch(arch),
      formationSlot: this.enemies.length,
      destroyerMods: hasDestroyerParts ? createBaseDestroyerModifiers() : undefined,
      destroyerHangarTimer: isDestroyer || isCarrier ? (isCarrier ? 14.0 : 16.0) : undefined,
      phaseTimer: rng.range(3.5, 5.5),
      overshootDir: new THREE.Vector3(0, 0, -1),
      hitFlash: 0,
      heavyTelegraphTimer: 0,
      navSprite,
      navBaseScale: navScale,
    };
    this.enemies.push(unit);
    return unit;
  }

  private spawnAsteroid(pos: THREE.Vector3, kind: AsteroidKind, rng: DetRng): void {
    const radius = rng.range(11, 25);
    const lowAst = this.renderAssets.isMobile || this.qualityMode === 'eco' || this.dynamicQuality < 0.5;
    const segW = lowAst ? 10 : 14;
    const segH = lowAst ? 7 : 10;
    const geo = new THREE.SphereGeometry(radius, segW, segH);
    const posAttr = geo.attributes.position;
    const uvAttr = geo.attributes.uv;
    const seed = rng.int(1, 99999);

    const hash3 = (ix: number, iy: number, iz: number): number => {
      let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647) + Math.imul(seed, 1274126177);
      n = (n ^ (n >>> 13)) | 0;
      n = Math.imul(n, 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
    };
    const vnoise3 = (x: number, y: number, z: number): number => {
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const iz = Math.floor(z);
      const fx = x - ix;
      const fy = y - iy;
      const fz = z - iz;
      const ux = fx * fx * (3 - 2 * fx);
      const uy = fy * fy * (3 - 2 * fy);
      const uz = fz * fz * (3 - 2 * fz);
      const n000 = hash3(ix, iy, iz);
      const n100 = hash3(ix + 1, iy, iz);
      const n010 = hash3(ix, iy + 1, iz);
      const n110 = hash3(ix + 1, iy + 1, iz);
      const n001 = hash3(ix, iy, iz + 1);
      const n101 = hash3(ix + 1, iy, iz + 1);
      const n011 = hash3(ix, iy + 1, iz + 1);
      const n111 = hash3(ix + 1, iy + 1, iz + 1);
      const nx00 = n000 + (n100 - n000) * ux;
      const nx10 = n010 + (n110 - n010) * ux;
      const nx01 = n001 + (n101 - n001) * ux;
      const nx11 = n011 + (n111 - n011) * ux;
      const nxy0 = nx00 + (nx10 - nx00) * uy;
      const nxy1 = nx01 + (nx11 - nx01) * uy;
      return nxy0 + (nxy1 - nxy0) * uz;
    };

    const sx = rng.range(0.84, 1.24);
    const sy = rng.range(0.68, 1.06);
    const sz = rng.range(0.82, 1.22);

    const planeCount = rng.int(2, 3);
    const planes: Array<{ nx: number; ny: number; nz: number; dist: number }> = [];
    for (let p = 0; p < planeCount; p++) {
      const n = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
      planes.push({ nx: n.x, ny: n.y, nz: n.z, dist: rng.range(0.72, 0.90) });
    }

    // Lightweight 3–4 impact craters (cleaner silhouette + much faster spawn)
    const craterCount = rng.int(3, 4);
    const craters: Array<{ nx: number; ny: number; nz: number; angRad: number; depth: number }> = [];
    for (let c = 0; c < craterCount; c++) {
      const n = new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
      craters.push({
        nx: n.x,
        ny: n.y,
        nz: n.z,
        angRad: rng.range(0.28, 0.56),
        depth: rng.range(0.08, 0.15),
      });
    }

    const v = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const colors = new Float32Array(posAttr.count * 3);
    const uvScaleX = rng.range(1.5, 2.2);
    const uvScaleY = rng.range(1.1, 1.7);

    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      dir.copy(v).normalize();

      const n1 = vnoise3(dir.x * 2.3 + 4.1, dir.y * 2.3 - 1.7, dir.z * 2.3 + 2.9);
      const n2 = vnoise3(dir.x * 5.2 - 3.3, dir.y * 5.2 + 2.2, dir.z * 5.2 - 4.4);
      const ridge1 = 1.0 - Math.abs(n2 * 2.0 - 1.0);

      let disp = 1.0 + (n1 - 0.5) * 0.34 + (ridge1 * ridge1 - 0.42) * 0.14;

      let facetShade = 0;
      for (let p = 0; p < planes.length; p++) {
        const pl = planes[p];
        const dot = dir.x * pl.nx + dir.y * pl.ny + dir.z * pl.nz;
        const cap = disp * dot;
        if (cap > pl.dist) {
          const excess = cap - pl.dist;
          disp -= excess * 0.72;
          facetShade += excess * 0.35;
        }
      }

      let aoDip = 0;
      let rimLift = 0;
      for (let c = 0; c < craters.length; c++) {
        const cr = craters[c];
        const dot = THREE.MathUtils.clamp(dir.x * cr.nx + dir.y * cr.ny + dir.z * cr.nz, -1, 1);
        const ang = Math.acos(dot);
        const t = ang / cr.angRad;
        if (t < 1.38) {
          if (t < 0.84) {
            const inner = t / 0.84;
            const bowl = (1.0 - inner * inner * inner) * cr.depth;
            disp -= bowl;
            aoDip += bowl * 1.45;
          } else {
            const rimT = 1.0 - Math.abs(t - 1.0) / 0.38;
            if (rimT > 0) {
              const lift = rimT * rimT * cr.depth * 0.40;
              disp += lift;
              rimLift += lift * 1.25;
            }
          }
        }
      }

      disp = Math.max(0.56, disp);
      v.set(dir.x * radius * disp * sx, dir.y * radius * disp * sy, dir.z * radius * disp * sz);
      posAttr.setXYZ(i, v.x, v.y, v.z);

      const occ = THREE.MathUtils.clamp(
        0.84 + (ridge1 - 0.5) * 0.16 + rimLift + facetShade * 0.18 - aoDip * 0.86,
        0.54,
        1.10,
      );
      colors[i * 3] = occ;
      colors[i * 3 + 1] = occ * (0.985 + (n1 - 0.5) * 0.04);
      colors[i * 3 + 2] = occ * (0.97 + (n2 - 0.5) * 0.05);

      uvAttr.setXY(i, uvAttr.getX(i) * uvScaleX, uvAttr.getY(i) * uvScaleY);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(geo, this.asteroidMats[kind]));
    grp.position.copy(pos);
    this.group.add(grp);

    const yields: Partial<ResourceCargo> =
      kind === 'titane'
        ? { titane: Math.round(radius * 1.15), credits: Math.round(radius * 1.4) }
        : kind === 'silicium'
          ? { silicium: Math.round(radius * 0.95), titane: Math.round(radius * 0.35), credits: Math.round(radius * 1.8) }
          : { plasma: Math.round(radius * 0.72), titane: Math.round(radius * 0.3), credits: Math.round(radius * 2.5) };

    const label =
      kind === 'titane' ? 'Astéroïde Titane' : kind === 'silicium' ? 'Astéroïde Silicium' : 'Veine Plasma';

    this.asteroids.push({
      id: `ast-${this.encounterCounter}-${this.asteroids.length}-${seed}`,
      name: label,
      kind,
      mesh: grp,
      pos: pos.clone(),
      rotAxis: new THREE.Vector3(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize(),
      rotSpeed: rng.range(0.06, 0.24),
      radius,
      hp: 65 + radius * 2.8,
      maxHp: 65 + radius * 2.8,
      yields,
      hitFlash: 0,
    });
  }

  private spawnWreck(pos: THREE.Vector3, idx: number, rng: DetRng): void {
    const wreckSeed = hashInt(this.systemSeed ^ Math.imul(idx + 31, 1597334677) ^ rng.int(1, 999999));
    const arch: EnemyArch = idx % 2 === 0 ? 'corvette' : 'corsair';
    const { blueprint } = generateEnemyShipSpec(arch, wreckSeed);
    // Larger battered ship carcass scale with weathered soot-darkened steel livery
    blueprint.scale *= arch === 'corvette' ? 1.48 : 1.72;
    blueprint.primaryColor = '#4B5360';
    blueprint.armorColor = '#6B7280';
    blueprint.accentColor = '#D97706';
    blueprint.textureWear = 10;
    blueprint.hullLights = 0;

    const assembly = buildCustomSpacecraft(
      blueprint,
      wreckSeed,
      this.renderAssets.plumeTexture,
      this.renderAssets.maxAnisotropy,
      this.renderAssets.nozzleGlowTexture,
      true,
      true,
    );

    // Dead cold hulk: zero thrusters, hide additive engine plumes/flares & scorch hull materials
    assembly.updateThrusters(0, 0, 0, { forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 }, 0);
    assembly.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.Material & {
        blending?: THREE.Blending;
        color?: THREE.Color;
        roughness?: number;
        emissive?: THREE.Color;
        emissiveIntensity?: number;
      };
      if (mat && mat.blending === THREE.AdditiveBlending) {
        mesh.visible = false;
        return;
      }
      if (mat && typeof mat.roughness === 'number') {
        if (mat.color) mat.color.multiplyScalar(0.72);
        mat.roughness = Math.min(0.95, Math.max(0.72, mat.roughness + 0.2));
        if (mat.emissive && typeof mat.emissiveIntensity === 'number' && mat.emissiveIntensity > 0) {
          mat.emissiveIntensity *= 0.15;
        }
      }
    });

    // Subtle battle damage: crack/tilt the outer assembly slightly so it reads as a derelict wreck
    assembly.group.rotation.set(rng.range(-0.28, 0.28), rng.range(-0.22, 0.22), rng.range(-0.42, 0.42));

    const grp = new THREE.Group();
    grp.add(assembly.group);

    // Compute accurate physical collision radius from actual carcass geometry bounds
    const bbox = new THREE.Box3().setFromObject(assembly.group);
    const size = bbox.getSize(new THREE.Vector3());
    const radius = THREE.MathUtils.clamp(Math.max(size.x, size.y, size.z) * 0.48, 16, 44);

    // Small soft emergency amber beacon sprite (replaces giant solid yellow sphere!)
    const beaconLight = new THREE.Sprite(this.wreckBeaconMat);
    beaconLight.position.set(0, size.y * 0.36 + 1.5, 0);
    beaconLight.scale.set(9.5, 9.5, 1);
    grp.add(beaconLight);

    grp.position.copy(pos);
    grp.rotation.set(rng.range(-0.5, 0.5), rng.range(0, Math.PI * 2), rng.range(-0.4, 0.4));
    this.group.add(grp);

    const names = ['Carcasse Frégate Orion', 'Épave Cargo Hélios', 'Carcasse Corvette Boréale'];
    const yields: Partial<ResourceCargo> = {
      titane: rng.int(34, 62),
      silicium: rng.int(24, 46),
      plasma: rng.int(16, 32),
      quantique: rng.int(1, 4),
      credits: rng.int(190, 360),
    };

    this.wrecks.push({
      id: `wreck-${this.encounterCounter}-${idx}-${rng.int(100, 9999)}`,
      name: names[idx % names.length],
      group: grp,
      assembly,
      beaconLight,
      pos: pos.clone(),
      rotSpeed: rng.range(0.03, 0.09),
      radius,
      progress: 0,
      looted: false,
      yields,
    });
  }

  private disposeObjectGroup(grp: THREE.Object3D, preserveSharedMaterial = false): void {
    grp.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose();
        if (!preserveSharedMaterial) {
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material?.dispose();
        }
      }
    });
    this.group.remove(grp);
  }

  private populateScenicObstacles(
    playerPos: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext | undefined,
    rng: DetRng,
    heading: THREE.Vector3,
  ): void {
    if(this.capitalHull.clearance) playerPos=playerPos.clone().addScaledVector(heading,this.capitalHull.clearance);
    // Never spawn floating asteroids in low planetary orbit, atmospheres, or gas giants
    // unless the ship is actually inside a visible planetary ring or an open deep-space field.
    const allowAsteroids =
      !planetCtx?.inAtmosphere &&
      !planetCtx?.inGasGiant &&
      (!planetCtx?.inLowOrbit || Boolean(planetCtx?.inRingZone));

    if (allowAsteroids) {
      this.fragments.populate(playerPos, heading, this.systemSeed ^ this.encounterCounter, !!planetCtx?.inRingZone);
      const lateral = new THREE.Vector3().crossVectors(heading, _upAxis);
      if (lateral.lengthSq() < 0.001) lateral.set(1,0,0);
      lateral.normalize();
      const vertical = new THREE.Vector3().crossVectors(lateral,heading).normalize();
      const asteroidCount =
        this.qualityMode === 'eco' || this.dynamicQuality < 0.4
          ? 9
          : this.renderAssets.isMobile
            ? 12
            : 16;

      // Arrange asteroids in a coherent visible belt/field band rather than scattered lone rocks
      const beltAz = rng.range(0, Math.PI * 2);
      const axisX = Math.cos(beltAz);
      const axisZ = Math.sin(beltAz);
      const perpX = -axisZ;
      const perpZ = axisX;
      const fieldCenterDist = planetCtx?.inRingZone ? rng.range(360, 680) : rng.range(620, 1080);
      const centerX = playerPos.x + perpX * fieldCenterDist * (rng.next() < 0.5 ? 1 : -1);
      const centerY = playerPos.y + rng.range(-120, 120);
      const centerZ = playerPos.z + perpZ * fieldCenterDist * (rng.next() < 0.5 ? 1 : -1);

      for (let i = 0; i < asteroidCount; i++) {
        let pos: THREE.Vector3;
        if (planetCtx?.inRingZone) {
          // Flat dense planetary ring lane surrounding the ship
          const ang = rng.range(0, Math.PI * 2);
          const elev = rng.range(-0.11, 0.11);
          const dist = i < 5 ? rng.range(280, 740) : rng.range(660, 2100);
          pos = new THREE.Vector3(
            playerPos.x + Math.cos(ang) * Math.cos(elev) * dist,
            playerPos.y + Math.sin(elev) * dist,
            playerPos.z + Math.sin(ang) * Math.cos(elev) * dist,
          );
        } else {
          // Cohesive deep-space asteroid field belt (clearly reads as a local field!)
          const along = rng.range(-1250, 1250);
          const across = rng.range(-380, 380);
          const vert = rng.range(-190, 190);
          pos = new THREE.Vector3(
            centerX + axisX * along + perpX * across,
            centerY + vert,
            centerZ + axisZ * along + perpZ * across,
          );
          // A few real, mineable outcrops flank the approach. Keep the centre line clear.
          if (i < 5) {
            const acrossView = (i%2 === 0 ? 1 : -1)*(0.26+Math.abs(across)*0.0011);
            const depth = 380 + 0.38 * Math.abs(along);
            pos.copy(playerPos).addScaledVector(heading,depth)
              .addScaledVector(lateral,depth*acrossView)
              .addScaledVector(vertical,depth*(0.62*vert/380 + acrossView*0.18));
          }
          if (pos.distanceTo(playerPos) < 220) {
            pos.x += perpX * 260;
            pos.z += perpZ * 260;
          }
        }
        if (this.isInsidePlanet(pos, planetCtx, 220)) continue;

        const roll = rng.next();
        const kind: AsteroidKind = roll < 0.48 ? 'titane' : roll < 0.80 ? 'silicium' : 'plasma';
        this.spawnAsteroid(pos, kind, rng);
      }
    }

    const wreckCount = planetCtx?.inGasGiant ? 0 : planetCtx?.inAtmosphere ? 1 : 2;
    for (let i = 0; i < wreckCount; i++) {
      const ang = rng.range(-1.1, 1.1) + i * 2.1;
      const dist = i === 0 ? rng.range(520, 920) : rng.range(1150, 2400);
      const pos = new THREE.Vector3(
        playerPos.x + Math.sin(ang) * dist,
        playerPos.y + rng.range(-220, 220),
        playerPos.z - Math.cos(ang) * dist,
      );
      if (this.isInsidePlanet(pos, planetCtx, 260)) continue;
      this.spawnWreck(pos, i, rng);
    }
  }

  private clearAsteroidsOnly(): void {
    this.fragments.clear();
    const isAstId = (id: string | null) =>
      id !== null && this.asteroids.some((a) => a.id === id);
    if (isAstId(this.lockedTargetId)) {
      this.lockedTargetId = null;
      this.lockProgress = 0;
    }
    if (isAstId(this.manualTargetId)) {
      this.manualTargetId = null;
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      this.disposeObjectGroup(this.asteroids[i].mesh, true);
    }
    this.asteroids.length = 0;
  }

  private clearScenicObstacles(): void {
    this.fragments.clear();
    const clearsId = (id: string | null) =>
      id !== null &&
      (this.asteroids.some((a) => a.id === id) || this.wrecks.some((w) => w.id === id));

    if (clearsId(this.lockedTargetId)) {
      this.lockedTargetId = null;
      this.lockProgress = 0;
    }
    if (clearsId(this.manualTargetId)) {
      this.manualTargetId = null;
    }

    for (let i = 0; i < this.asteroids.length; i++) {
      this.disposeObjectGroup(this.asteroids[i].mesh, true);
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (w.assembly) {
        w.assembly.dispose();
        this.group.remove(w.group);
      } else {
        this.disposeObjectGroup(w.group);
      }
    }
    this.asteroids.length = 0;
    this.wrecks.length = 0;
  }

  private clearDynamicEntities(): void {
    for (let i = 0; i < this.enemies.length; i++) this.disposeEnemy(this.enemies[i]);
    this.clearScenicObstacles();
    this.enemies.length = 0;

    for (let i = 0; i < this.bolts.length; i++) this.bolts[i].active = false;
    for (let i = 0; i < this.beams.length; i++) this.beams[i].active = false;
    for (let i = 0; i < this.explosionLights.length; i++) {
      this.explosionLights[i].active = false;
      this.explosionLights[i].light.intensity = 0;
    }
    this.swarmFade = 0;
    if (this.swarmInst) this.swarmInst.visible = false;
    if (this.swarmTrailInst) this.swarmTrailInst.visible = false;
    for (let i = 0; i < this.missiles.length; i++) this.missiles[i].active = false;
    for (let i = 0; i < this.lootPods.length; i++) {
      if (!this.lootPods[i].isSalvageBeacon) this.lootPods[i].active = false;
    }
    for (let i = 0; i < this.shards.length; i++) {
      this.shards[i].active = false;
    }
    this.lockedTargetId = null;
    this.manualTargetId = null;
    this.lockProgress = 0;
    this.gimbalActive = false;
    this.gimbalSmoothedInit = false;
    this.leadSmoothedId = null;
    this.fireSpreadBloom = 0;
    this.highSpeedSuspended = false;
    this.lowSpeedSettleTimer = 0;
    this.hitstopImpulseSec = 0;
    this.resetCombatLootAndFlee();
  }

  // --- Weapon & VFX Spawners ---

  public consumeCameraShake(): number {
    const v = this.cameraShakeImpulse;
    this.cameraShakeImpulse = 0;
    return v;
  }

  public consumeHitstop(): number {
    const v = this.hitstopImpulseSec;
    this.hitstopImpulseSec = 0;
    return v;
  }

  private queueHitstop(kind: HitstopEventKind): void {
    this.hitstopImpulseSec = Math.max(this.hitstopImpulseSec, computeHitstopDuration(kind));
  }

  private triggerExplosionLight(pos: THREE.Vector3, colorHex: number, peakIntensity: number, duration: number): void {
    if (this.qualityMode === 'eco' || this.explosionLights.length === 0) return;
    const slot = this.explosionLights[this.explosionLightCursor % this.explosionLights.length];
    this.explosionLightCursor = (this.explosionLightCursor + 1) % this.explosionLights.length;
    slot.active = true;
    slot.age = 0;
    slot.duration = duration;
    slot.peakIntensity = peakIntensity;
    slot.light.color.setHex(colorHex);
    slot.light.position.copy(pos);
    slot.light.intensity = peakIntensity;
  }

  private spawnCapitalBeam(
    start: THREE.Vector3,
    end: THREE.Vector3,
    colorHex: number,
    width = 2.4,
    chargeDur = 0.42,
    activeDur = 0.44,
  ): void {
    const beam = this.beams[this.beamCursor % MAX_BEAMS];
    this.beamCursor = (this.beamCursor + 1) % MAX_BEAMS;
    beam.active = true;
    beam.start.copy(start);
    beam.end.copy(end);
    beam.age = 0;
    beam.chargeDur = chargeDur;
    beam.activeDur = activeDur;
    beam.fadeDur = 0.34;
    beam.width = width;
    beam.color.setHex(colorHex);
    beam.beamFireAccum = 0;
  }

  private spawnMuzzleFlash(pos: THREE.Vector3, scale: number, colorHex: number): void {
    const mf = this.muzzles[this.muzzleCursor % MAX_MUZZLES];
    this.muzzleCursor = (this.muzzleCursor + 1) % MAX_MUZZLES;
    mf.active = true;
    mf.pos.copy(pos);
    mf.age = 0;
    mf.duration = 0.048;
    mf.scale = scale;
    mf.color.setHex(colorHex);
  }

  private spawnFireParticle(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    startSize: number,
    endSize: number,
    startHex: number,
    endHex: number,
    duration: number,
    alpha = 0.95,
    drag = 1.8,
    effect?: ExplosionParticle['effect'],
  ): void {
    const p = this.fireParticles[this.fireCursor % MAX_FIRE_PARTICLES];
    this.fireCursor = (this.fireCursor + 1) % MAX_FIRE_PARTICLES;
    p.active = true;
    p.effect = effect;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.duration = duration;
    p.startSize = startSize;
    p.endSize = endSize;
    p.color.setHex(startHex);
    p.endColor.setHex(endHex);
    p.alpha = alpha;
    p.drag = drag;
  }

  private spawnSmokeParticle(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    startSize: number,
    endSize: number,
    startHex: number,
    endHex: number,
    duration: number,
    alpha = 0.48,
    drag = 1.35,
  ): void {
    const p = this.smokeParticles[this.smokeCursor % MAX_SMOKE_PARTICLES];
    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE_PARTICLES;
    p.active = true;
    p.pos.copy(pos);
    p.vel.copy(vel);
    p.age = 0;
    p.duration = duration;
    p.startSize = startSize;
    p.endSize = endSize;
    p.color.setHex(startHex);
    p.endColor.setHex(endHex);
    p.alpha = alpha;
    p.drag = drag;
  }

  private spawnTrailPuff(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    baseScale: number,
    colorHex: number,
    duration = 0.55,
  ): void {
    this.spawnFireParticle(pos, vel, baseScale * 2.2, baseScale * 4.4, colorHex, 0x331a0c, duration * 0.72, 0.72, 2.1);
    this.spawnSmokeParticle(pos, vel, baseScale * 2.4, baseScale * 6.5, 0x6b6058, 0x1c1917, duration * 1.45, 0.32, 1.4);
  }

  private spawnBolt(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    muzzleSpeed: number,
    damage: number,
    fromPlayer: boolean,
    colorHex: number,
    isPvpVisual = false,
    caliber = 1.0,
    kind: BoltKind = fromPlayer ? 'laser' : 'enemy',
    lengthScale = 1.0,
    inheritedVel?: THREE.Vector3,
    attackerArch?: EnemyArch,
  ): void {
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        b.active = true;
        b.kind = kind;
        b.fromPlayer = fromPlayer;
        b.isPvpVisual = isPvpVisual;
        b.pos.copy(origin);
        b.prevPos.copy(origin);
        b.dir.copy(dir).normalize();
        b.vel.copy(b.dir).multiplyScalar(muzzleSpeed);
        if (inheritedVel) {
          b.vel.add(inheritedVel);
        }
        b.damage = damage;
        const maxBoltRange = fromPlayer ? Math.max(8200, this.stats.laserRange * 2.2) : Math.max(3600, this.stats.laserRange * 1.45);
        b.life = Math.min(4.2, Math.max(1.1, maxBoltRange / Math.max(400, muzzleSpeed)));
        b.caliber = caliber;
        b.lengthScale = lengthScale;
        b.trailLength = b.launchAge = 0;
        b.launchSpeed = muzzleSpeed;
        b.color.setHex(colorHex);
        b.attackerArch = attackerArch;
        return;
      }
    }
  }

  /** Distinct recognizable impact burst per weapon archetype (laser, burst, heavy). */
  private spawnWeaponImpact(kind: BoltKind, pos: THREE.Vector3, incomingDir: THREE.Vector3, onShield: boolean): void {
    const reflectX = -incomingDir.x;
    const reflectY = -incomingDir.y;
    const reflectZ = -incomingDir.z;
    const hBase = hashInt(Math.round(pos.x * 17 + pos.y * 31 + pos.z * 53) ^ this.fireCursor);

    if (kind === 'heavy') {
      // Heavy plasma splash: bright fiery core + expanding amber fireball + sparks + dark smoke puff
      this.spawnFireParticle(pos, _v4.set(0, 0, 0), 8.5, 22.0, 0xfffbeb, 0xf97316, 0.28, 0.96, 3.2);
      for (let i = 0; i < 10; i++) {
        const sh = hashInt(hBase + i * 3571);
        const theta = hashToUnit(sh) * Math.PI * 2;
        const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
        const spd = 48 + hashToUnit(sh ^ 0x2c1b3c6d) * 78;
        _v4.set(
          Math.sin(phi) * Math.cos(theta) * spd + reflectX * 26,
          Math.cos(phi) * spd + reflectY * 26,
          Math.sin(phi) * Math.sin(theta) * spd + reflectZ * 26,
        );
        this.spawnFireParticle(pos, _v4, 3.6, 1.4, i % 2 === 0 ? 0xfef08a : 0xf97316, 0xb91c1c, 0.42, 0.95, 2.0);
      }
      for (let k = 0; k < 3; k++) {
        const sh = hashInt(hBase + 700 + k * 1997);
        _v4.set(
          reflectX * 14 + (hashToUnit(sh) - 0.5) * 18,
          reflectY * 14 + (hashToUnit(sh ^ 0x91e10da) - 0.5) * 18,
          reflectZ * 14 + (hashToUnit(sh ^ 0x45d9f3b) - 0.5) * 18,
        );
        this.spawnSmokeParticle(pos, _v4, 5.5, 16.0, 0x6b5648, 0x1c1917, 0.85, 0.46, 1.5);
      }
      return;
    }

    if (kind === 'burst') {
      // Lively emerald-lime ricochet sparks + tight flash
      const coreHex = onShield ? 0x67e8f9 : 0x34d399;
      this.spawnFireParticle(pos, _v4.set(0, 0, 0), 4.0, 9.5, 0xecfdf5, coreHex, 0.16, 0.92, 4.0);
      for (let i = 0; i < 6; i++) {
        const sh = hashInt(hBase + i * 2411);
        const theta = hashToUnit(sh) * Math.PI * 2;
        const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
        const spd = 42 + hashToUnit(sh ^ 0x2c1b3c6d) * 58;
        _v4.set(
          Math.sin(phi) * Math.cos(theta) * spd + reflectX * 22,
          Math.cos(phi) * spd + reflectY * 22,
          Math.sin(phi) * Math.sin(theta) * spd + reflectZ * 22,
        );
        this.spawnFireParticle(pos, _v4, 2.2, 0.7, 0xd1fae5, coreHex, 0.28, 0.92, 2.2);
      }
      return;
    }

    if (kind === 'laser') {
      // Pinpoint sharp cyan flash + delicate needle spark flare
      const flashHex = onShield ? 0x7dd3fc : 0x38bdf8;
      this.spawnFireParticle(pos, _v4.set(0, 0, 0), 3.6, 8.2, 0xffffff, flashHex, 0.13, 0.96, 4.5);
      for (let i = 0; i < 4; i++) {
        const sh = hashInt(hBase + i * 1811);
        const spd = 34 + hashToUnit(sh) * 44;
        _v4.set(
          reflectX * spd + (hashToUnit(sh ^ 0x319a) - 0.5) * 40,
          reflectY * spd + (hashToUnit(sh ^ 0x724c) - 0.5) * 40,
          reflectZ * spd + (hashToUnit(sh ^ 0x9b1f) - 0.5) * 40,
        );
        this.spawnFireParticle(pos, _v4, 1.8, 0.5, 0xe0f2fe, flashHex, 0.20, 0.92, 2.8);
      }
      return;
    }

    // Enemy shot spark
    this.spawnFireParticle(pos, _v4.set(reflectX * 18, reflectY * 18, reflectZ * 18), 3.4, 7.6, 0xffe4e6, 0xf43f5e, 0.18, 0.9, 3.0);
  }

  public spawnRemoteTracer(origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.spawnBolt(origin, dir, 2400, 0, false, 0xc084fc, true, 0.95, 'laser', 1.5);
    this.spawnMuzzleFlash(origin, 1.35, 0xc084fc);
    this.audio.playLaser(true);
  }

  public applyIncomingPvpDamage(damage: number, shipPos: THREE.Vector3): void {
    if (!this.pvpEnabled || this.destroyedTimer > 0 || damage <= 0) return;
    this.damagePlayer(damage, shipPos);
  }

  private spawnMissile(
    origin: THREE.Vector3,
    initDir: THREE.Vector3,
    fromPlayer: boolean,
    targetId: string | null,
    pvpTargetSlot: number,
    damage: number,
    relSpeed: number,
    inheritedVel?: THREE.Vector3,
    isHeavy = false,
    attackerArch?: EnemyArch,
  ): void {
    for (let i = 0; i < MAX_MISSILES; i++) {
      const m = this.missiles[i];
      if (!m.active) {
        m.active = true;
        m.fromPlayer = fromPlayer;
        m.pos.copy(origin);
        const effSpeed = !fromPlayer && isHeavy ? relSpeed * CAPITAL_COMBAT_PACING.missileSpeedMult : relSpeed;
        m.vel.copy(initDir).normalize().multiplyScalar(effSpeed);
        if (inheritedVel) {
          m.vel.add(inheritedVel);
        }
        m.targetId = targetId;
        m.pvpTargetSlot = pvpTargetSlot;
        m.damage = damage;
        m.speed = m.vel.length();
        m.life = fromPlayer ? 11.5 : isHeavy ? 11.0 : 8.5;
        m.trailAccum = 0;
        m.isHeavy = isHeavy;
        m.maxHp = isHeavy ? HEAVY_MISSILE_CONFIG.hp : 0;
        m.hp = m.maxHp;
        m.attackerArch = attackerArch;
        this.spawnMuzzleFlash(origin, isHeavy ? 3.4 : 2.5, fromPlayer ? 0xfbbf24 : 0xf43f5e);
        return;
      }
    }
  }

  private spawnExplosion(pos: THREE.Vector3, maxScale: number, colorHex: number, large = false): void {
    const boostedScale = maxScale * (large ? 1.28 : 1.18);
    const hBase = hashInt(Math.round(pos.x * 13 + pos.y * 29 + pos.z * 47) ^ this.fireCursor);
    this.triggerExplosionLight(
      pos,
      colorHex,
      large ? 185000 : 72000,
      large ? 0.65 : 0.36,
    );

    // 1. Soft white-gold initial plasma flash (feathered glow, never a hard disc)
    this.spawnFireParticle(
      pos,
      _v4.set(0, 0, 0),
      boostedScale * (large ? 2.6 : 1.9),
      boostedScale * (large ? 5.4 : 4.1),
      0xffffff,
      colorHex,
      large ? 0.27 : 0.19,
      0.98,
      3.8, 'flash',
    );

    // 2. Turbulent multi-puff billowing fireball clouds
    const density = this.qualityMode === 'eco' ? 0.35 :
      THREE.MathUtils.clamp(this.dynamicQuality * 1.25, 0.45, 1);
    const fireCount = Math.ceil((large ? 18 : 10) * density);
    for (let i = 0; i < fireCount; i++) {
      const sh = hashInt(hBase + i * 7919);
      const theta = hashToUnit(sh) * Math.PI * 2;
      const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
      const spd = Math.min(160, maxScale * 1.85) * (0.30 + hashToUnit(sh ^ 0x2c1b3c6d) * 0.95);
      _v4.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd,
      );
      const s0 = maxScale * (0.24 + hashToUnit(sh ^ 0x3b8f12) * 0.36);
      const s1 = s0 * (2.2 + hashToUnit(sh ^ 0x8d4a21) * 0.7);
      const dur = (large ? 1.28 : 0.84) * (0.65 + hashToUnit(sh ^ 0x71c9e3) * 0.6);
      this.spawnFireParticle(
        pos,
        _v4,
        s0,
        s1,
        i % 3 === 0 ? 0xffb03a : colorHex,
        i % 2 === 0 ? 0xd83206 : 0x7c1806,
        dur,
        0.66,
        2.3, 'plume',
      );
    }

    // 3. Fast radiating hot ember sparks (crisp incandescent particles)
    const sparkCount = Math.ceil((large ? 54 : 30) * density);
    for (let s = 0; s < sparkCount; s++) {
      const sh = hashInt(hBase + 3001 + s * 4999);
      const theta = hashToUnit(sh) * Math.PI * 2;
      const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
      const spd = (large ? 155 : 98) * (0.35 + hashToUnit(sh ^ 0x2c1b3c6d) * 1.15);
      _v4.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd,
      );
      const sparkSize = large ? 4.6 : 3.1;
      this.spawnFireParticle(
        pos,
        _v4,
        sparkSize,
        sparkSize * 0.28,
        s % 2 === 0 ? 0xfffbeb : 0xfbbf24,
        colorHex,
        (large ? 1.35 : 0.88) * (0.55 + hashToUnit(sh ^ 0x45d9f3b) * 0.78),
        1.0,
        1.05, 'spark',
      );
    }

    // 4. Tumbling 3D fractured hull/mineral shards cooling from ember-hot to charred steel
    const shardCount = Math.ceil((large ? 36 : 20) * density);
    for (let d = 0; d < shardCount; d++) {
      const sh = hashInt(hBase + 5779 + d * 3571);
      const theta = hashToUnit(sh) * Math.PI * 2;
      const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
      const spd = (large ? 118 : 74) * (0.38 + hashToUnit(sh ^ 0x2c1b3c6d) * 0.95);
      _v4.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd,
      );
      const baseSz = Math.max(1.1, maxScale * (large ? 0.28 : 0.24)) * (0.55 + hashToUnit(sh ^ 0x9e3779b1) * 0.95);
      const idx = this.shardCursor;
      this.shardCursor = (this.shardCursor + 1) % MAX_SHARDS;
      const shard = this.shards[idx];
      shard.active = true;
      shard.pos.copy(pos);
      shard.vel.copy(_v4);
      shard.rot.set(
        hashToUnit(sh ^ 0x1234) * Math.PI * 2,
        hashToUnit(sh ^ 0x5678) * Math.PI * 2,
        hashToUnit(sh ^ 0x9abc) * Math.PI * 2,
      );
      shard.rotVel.set(
        (hashToUnit(sh ^ 0x1f3a) - 0.5) * 14,
        (hashToUnit(sh ^ 0x2b4c) - 0.5) * 14,
        (hashToUnit(sh ^ 0x3d5e) - 0.5) * 14,
      );
      // Thin angular shards (plates/splinters) rather than uniform balls
      shard.scale.set(
        baseSz * (0.75 + hashToUnit(sh ^ 0x41a7) * 1.15),
        baseSz * (0.28 + hashToUnit(sh ^ 0x52b8) * 0.42),
        baseSz * (0.65 + hashToUnit(sh ^ 0x63c9) * 1.05),
      );
      shard.age = 0;
      shard.duration = (large ? 2.4 : 1.55) * (0.65 + hashToUnit(sh ^ 0x74da) * 0.65);
      shard.hotColor.setHex(d % 3 === 0 ? 0xfef3c7 : colorHex);
      shard.coolColor.setHex(d % 2 === 0 ? 0x262a33 : 0x3b3532);
    }

    // 5. Lingering dark warm billowing ash/smoke clouds
    const smokeCount = this.qualityMode === 'eco' ? 0 : Math.ceil((large ? 13 : 7) * density);
    for (let k = 0; k < smokeCount; k++) {
      const sh = hashInt(hBase + 9001 + k * 6173);
      const theta = hashToUnit(sh) * Math.PI * 2;
      const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
      const spd = (large ? 30 : 19) * (0.25 + hashToUnit(sh ^ 0x2c1b3c6d) * 0.85);
      _v4.set(
        Math.sin(phi) * Math.cos(theta) * spd,
        Math.cos(phi) * spd,
        Math.sin(phi) * Math.sin(theta) * spd,
      );
      const sz = maxScale * (1.05 + hashToUnit(sh ^ 0x19e377) * 0.72);
      this.spawnSmokeParticle(
        pos,
        _v4,
        sz,
        sz * 2.12,
        0x66564a,
        0x161311,
        (large ? 2.6 : 1.75) * (0.75 + hashToUnit(sh ^ 0x62f3b1) * 0.5),
        0.54,
        1.18,
      );
    }

    this.audio.playExplosion(large);
  }

  private spawnLootPod(
    pos: THREE.Vector3,
    gain: Partial<ResourceCargo>,
    source: 'asteroid' | 'wreck' | 'kill' | 'salvage',
    primaryResource: ResourceKey,
    velOffset: THREE.Vector3,
    isSalvageBeacon = false,
  ): void {
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      const p = this.lootPods[i];
      if (!p.active) {
        p.active = true;
        p.pos.copy(pos);
        p.vel.copy(velOffset);
        p.gain = { ...gain };
        p.source = source;
        p.primaryResource = primaryResource;
        p.life = isSalvageBeacon ? 180 : 85;
        p.isSalvageBeacon = isSalvageBeacon;
        return;
      }
    }
  }

  private scatterLoot(
    origin: THREE.Vector3,
    yields: Partial<ResourceCargo>,
    source: 'asteroid' | 'wreck' | 'kill',
    seed: number,
  ): void {
    const rng = new DetRng(seed);
    const keys: ResourceKey[] = ['titane', 'silicium', 'plasma', 'quantique', 'credits'];
    const nonEmpty = keys.filter((k) => (yields[k] ?? 0) > 0);
    const pods = Math.min(4, Math.max(2, nonEmpty.length));
    for (let i = 0; i < pods; i++) {
      const res = nonEmpty[i % Math.max(1, nonEmpty.length)] ?? 'titane';
      const share: Partial<ResourceCargo> = {};
      for (let j = i; j < nonEmpty.length; j += pods) {
        const rk = nonEmpty[j];
        share[rk] = yields[rk];
      }
      if (Object.keys(share).length === 0) continue;
      const vel = new THREE.Vector3(rng.range(-26, 26), rng.range(-18, 18), rng.range(-26, 26));
      this.spawnLootPod(origin, share, source, res, vel, false);
    }
  }

  // --- Damage Handling (with localized 3D Hex Shield impact ripples!) ---

  private damagePlayer(
    amount: number,
    shipPos: THREE.Vector3,
    impactWorldDir?: THREE.Vector3,
    attackerArch?: EnemyArch,
  ): void {
    if (this.destroyedTimer > 0 || this.disabledCruiser) return;
    this.shieldDelayTimer =
      this.stats.shieldDelaySec *
      this.subsystemEffects.shieldDelayMult *
      this.powerMultipliers.shieldDelayMult;
    if (this.fleeActive) {
      if (this.fleeHitFreezeTimer <= 0.1) {
        this.fleeInterruptedCount += 1;
      }
      this.fleeHitFreezeTimer = FLEE_HIT_FREEZE_SEC;
      this.fleeStatus = 'hit';
    }
    const counterMult = attackerArch
      ? resolveClassCounterMultiplier(attackerArch, this.activePlayerShipClass)
      : 1.0;
    let rem = amount * counterMult;
    if (!this.subsystemEffects.shieldsOffline && this.shield > 0) {
      const absorbed = Math.min(this.shield, rem);
      this.shield -= absorbed;
      rem -= absorbed;
      const broke = this.shield <= 0.01;
      this.shieldFlash = Math.min(1, this.shieldFlash + (broke ? 1.0 : 0.65));
      this.audio.playHit(true, true);
      if (this.callbacks.onPlayerShieldHit) {
        this.callbacks.onPlayerShieldHit(impactWorldDir ?? _v4.set(0, 0.2, -1), broke);
      }
    }
    if (rem > 0) {
      const scaledDmg = rem * this.stats.hullDamageMult;
      this.hull = Math.max(0, this.hull - scaledDmg);
      this.damageFlash = Math.min(1, this.damageFlash + 0.85);
      this.audio.playHit(false, true);

      // Deterministic per-subsystem damage routing based on local-space impact direction
      _quat.copy(this.lastShipQuat).invert();
      _v4.copy(impactWorldDir ?? _v4.set(0, 0.15, -1)).applyQuaternion(_quat);
      this.subsystemHitSeq += 1;
      const dmgRes = applySubsystemDamage(
        this.subsystems,
        scaledDmg,
        this.stats.maxHull,
        { x: _v4.x, y: _v4.y, z: _v4.z },
        this.subsystemHitSeq,
      );
      this.subsystems = dmgRes.next;
      this.subsystemEffects = computeSubsystemEffects(this.subsystems);
      this.shield = Math.min(this.shield, this.stats.maxShield * this.subsystemEffects.shieldCapMult);
      this.lastSubsystemHitId = dmgRes.hitId;
      this.lastSubsystemHitAge = 0;
      const def = SUBSYSTEM_DEFS[dmgRes.hitId];
      const pct = this.subsystems[dmgRes.hitId];
      this.lastSubsystemHitNotice =
        pct <= 0 ? `${def.label} hors service (0 %)` : `${def.label} endommagé : ${pct} %`;
      this.callbacks.onSubsystemsChanged?.(
        cloneSubsystems(this.subsystems),
        dmgRes.hitId,
        this.disabledCruiser,
      );
    }
    if (this.hull <= 0) {
      if (this.isCruiserClass || this.carrierCapacity > 0) {
        // REGLES.md / Prompt 9: Croiseur à 0 % — jamais détruit, immobile, sans lancement, visible mais inattaquable jusqu'à 20 % de propulsion et de réacteur.
        this.disabledCruiser = true;
        this.subsystems.propulsion = 0;
        this.subsystems.reactor = 0;
        this.subsystems.hangars = 0;
        this.subsystemEffects = computeSubsystemEffects(this.subsystems);
        this.shield = 0;
        this.fightersRecalling = true;
        for (let i = 0; i < this.escortFighters.length; i++) {
          if (this.escortFighters[i].state !== 'docked') {
            this.escortFighters[i].state = 'returning';
          }
        }
        this.lastSubsystemHitId = 'propulsion';
        this.lastSubsystemHitAge = 0;
        this.lastSubsystemHitNotice =
          'Croiseur immobilisé (0 %) — réparation d’urgence ou hangar requis (20 % prop. & réacteur)';
        this.callbacks.onSubsystemsChanged?.(
          cloneSubsystems(this.subsystems),
          'propulsion',
          true,
        );
        return;
      }
      this.triggerPlayerDeath(shipPos);
    }
  }

  private triggerPlayerDeath(shipPos: THREE.Vector3): void {
    this.destroyedTimer = 3.2;
    this.miningActive = false;
    this.resetCombatLootAndFlee();
    this.audio.setMiningBeam(false, false);
    this.spawnExplosion(shipPos, 48, 0xf97316, true);
    const res = this.callbacks.onPlayerDestroyed();
    this.lostCargoNotice = res.summary || 'Soute vide';
    // Drop a salvage beacon containing the lost cargo so the player can fly back and reclaim it
    const totalLost =
      res.lost.titane + res.lost.silicium + res.lost.plasma + res.lost.quantique + res.lost.credits;
    if (totalLost > 0) {
      this.spawnLootPod(shipPos, res.lost, 'salvage', 'quantique', new THREE.Vector3(0, 6, 0), true);
    }
  }

  private damageEnemy(idx: number, amount: number, impactWorldPos?: THREE.Vector3): void {
    const e = this.enemies[idx];
    if (!e) return;
    e.aggro = true;
    if (e.aiPhase === 'patrol') {
      e.aiPhase = 'attack_pass';
      e.phaseTimer = 4.5;
    }
    e.hitFlash = 0.16;
    e.shieldRegenDelay = 4.4;
    this.hitMarkerAlpha = 1.0;

    // Prompt 17: rock-paper-scissors counter multiplier (bombers vs dreadnoughts, fighters vs bombers, frigates escort)
    const effectiveAmount = amount * resolveClassCounterMultiplier(this.activePlayerShipClass, e.arch);
    let rem = effectiveAmount;
    if (e.shield > 0) {
      const abs = Math.min(e.shield, rem);
      e.shield -= abs;
      rem -= abs;
      const broke = e.shield <= 0.01;
      // Convert hit point into enemy-local direction for exact hexagonal shield ripple
      if (impactWorldPos) {
        _v4.copy(impactWorldPos).sub(e.pos);
      } else {
        _v4.set(0, 0.2, -1);
      }
      _quat.copy(e.quat).invert();
      _v4.applyQuaternion(_quat);
      e.shieldRig.triggerImpact(_v4, broke);
      if (broke) {
        this.queueHitstop('shield_break');
        this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, e.isCapital ? 0.42 : 0.24);
      }
      this.audio.playHit(true, false);
    }
    if (rem > 0) {
      e.hp -= rem;
      this.audio.playHit(false, false);
    }

    // Prompt 11: dealing damage immediately earns proportional credits & raw materials
    if (effectiveAmount > 0) {
      this.damageLootAccum += effectiveAmount;
      if (this.damageLootAccum >= ECONOMY_CONFIG.damageLoot.minDamageThreshold || e.hp <= 0) {
        const batch = this.damageLootAccum;
        this.damageLootAccum = 0;
        const dmgGain = computeDamageLoot(batch, e.arch, this.systemSeed);
        if (Object.keys(dmgGain).length > 0) {
          this.callbacks.onLootCollected(dmgGain, 'kill');
        }
      }
    }

    if (e.hp <= 0) {
      const isDreadnought = e.arch === 'dreadnought';
      const isCarrier = e.arch === 'carrier';
      const isDestroyer = e.arch === 'destroyer';
      const isCruiser = e.arch === 'cruiser';
      const isFrigate = e.arch === 'frigate';
      const isBomber = e.arch === 'bomber';
      const isCorvette = e.arch === 'corvette';
      const isHeavyCapital = isDestroyer || isDreadnought || isCarrier;
      if (isHeavyCapital || isCruiser) {
        // Prompt 15/17: multi-stage chain explosion sequence via pre-allocated pool
        const schedule = buildChainExplosionSchedule(
          hashInt(this.systemSeed + Math.round(e.pos.x * 13 + e.pos.z * 7)),
          isDreadnought ? 72 : isDestroyer || isCarrier ? 60 : 48,
          isHeavyCapital,
        );
        for (let b = 0; b < schedule.length; b++) {
          const item = schedule[b];
          if (item.delaySec <= 0.01) {
            this.spawnExplosion(e.pos, item.scale, 0xfbbf24, true);
            this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, item.shake);
          } else {
            for (let slotIdx = 0; slotIdx < this.pendingExplosions.length; slotIdx++) {
              const slot = this.pendingExplosions[slotIdx];
              if (!slot.active) {
                slot.active = true;
                slot.timer = item.delaySec;
                slot.pos.set(
                  e.pos.x + item.offsetX,
                  e.pos.y + item.offsetY,
                  e.pos.z + item.offsetZ,
                );
                slot.scale = item.scale;
                slot.colorHex = item.isFinalCore ? 0xfde047 : b % 2 === 0 ? 0xf97316 : 0xfbbf24;
                slot.shake = item.shake;
                slot.large = true;
                break;
              }
            }
          }
        }
        this.capitalNotice = isHeavyCapital
          ? `${e.name} — Explosions en chaîne !`
          : `${e.name} détruit !`;
        this.capitalNoticeTimer = 3.6;
        this.queueHitstop('kill_capital');
      } else {
        this.spawnExplosion(
          e.pos,
          isFrigate ? 64 : isCorvette ? 54 : isBomber ? 40 : 34,
          isFrigate ? 0x22d3ee : isCorvette || isBomber ? 0xf59e0b : 0xf97316,
          isCorvette || isFrigate,
        );
        this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, isFrigate ? 0.64 : isCorvette ? 0.52 : 0.28);
        this.queueHitstop(isFrigate || isCorvette ? 'kill_corvette' : 'kill_small');
      }
      const bounty: Partial<ResourceCargo> = isDreadnought
        ? { titane: 310, silicium: 215, plasma: 195, quantique: 22, credits: 2550 }
        : isCarrier
          ? { titane: 230, silicium: 185, plasma: 150, quantique: 16, credits: 1880 }
          : isDestroyer
            ? { titane: 210, silicium: 145, plasma: 130, quantique: 14, credits: 1650 }
            : isCruiser
              ? { titane: 135, silicium: 95, plasma: 82, quantique: 8, credits: 980 }
              : isFrigate
                ? { titane: 78, silicium: 58, plasma: 48, quantique: 5, credits: 610 }
                : isCorvette
                  ? { titane: 52, silicium: 34, plasma: 32, quantique: 3, credits: 390 }
                  : isBomber
                    ? { titane: 40, silicium: 28, plasma: 26, quantique: 2, credits: 310 }
                    : e.isAerial
                      ? { titane: 26, silicium: 28, plasma: 15, credits: 185 }
                      : { titane: 30, silicium: 16, plasma: 20, credits: 210 };

      // Prompt 9: à 0 %, le vaisseau laisse une épave pillable contenant une part de sa cargaison
      const instantShare: Partial<ResourceCargo> = {
        titane: Math.round((bounty.titane ?? 0) * 0.4),
        silicium: Math.round((bounty.silicium ?? 0) * 0.4),
        plasma: Math.round((bounty.plasma ?? 0) * 0.4),
        quantique: Math.round((bounty.quantique ?? 0) * 0.4),
        credits: Math.round((bounty.credits ?? 0) * 0.5),
      };
      const wreckCargo: Partial<ResourceCargo> = {
        titane: Math.max(0, (bounty.titane ?? 0) - (instantShare.titane ?? 0)),
        silicium: Math.max(0, (bounty.silicium ?? 0) - (instantShare.silicium ?? 0)),
        plasma: Math.max(0, (bounty.plasma ?? 0) - (instantShare.plasma ?? 0)),
        quantique: Math.max(0, (bounty.quantique ?? 0) - (instantShare.quantique ?? 0)),
        credits: Math.max(0, (bounty.credits ?? 0) - (instantShare.credits ?? 0)),
      };
      this.scatterLoot(e.pos, instantShare, 'kill', hashInt(this.systemSeed + Math.round(e.pos.x * 13)));
      this.spawnCombatWreck(e.pos, e.name, e.arch, wreckCargo);
      this.callbacks.onEnemyDestroyed(
        isHeavyCapital || isCruiser
          ? 'cruiser'
          : isCorvette || isFrigate
            ? 'corvette'
            : e.isAerial
              ? 'aerial'
              : 'space',
        e.arch,
      );

      if (this.lockedTargetId === e.id) {
        this.lockedTargetId = null;
        this.lockProgress = 0;
      }
      this.disposeEnemy(e);
      this.enemies.splice(idx, 1);
    }
  }

  private spawnCombatWreck(
    pos: THREE.Vector3,
    name: string,
    arch: string,
    yields: Partial<ResourceCargo>,
  ): void {
    const isHeavy =
      arch === 'cruiser' || arch === 'destroyer' || arch === 'carrier' || arch === 'dreadnought';
    const isMid = arch === 'corvette' || arch === 'frigate';
    const radius = isHeavy ? 38 : isMid ? 22 : 14;
    const grp = new THREE.Group();
    const hullGeo = new THREE.BoxGeometry(radius * 0.9, radius * 0.35, radius * 1.35);
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.78,
      metalness: 0.55,
    });
    detail(hullMat,'deck',.72);
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    hullMesh.rotation.set(0.24, 0.32, -0.35);
    grp.add(hullMesh);

    const beaconLight = new THREE.Sprite(this.wreckBeaconMat);
    beaconLight.position.set(0, radius * 0.6 + 2, 0);
    beaconLight.scale.set(9.5, 9.5, 1);
    grp.add(beaconLight);

    grp.position.copy(pos);
    this.group.add(grp);

    if (this.wrecks.length >= 14) {
      const oldestIdx = this.wrecks.findIndex((w) => w.looted);
      if (oldestIdx >= 0) {
        const old = this.wrecks[oldestIdx];
        this.group.remove(old.group);
        this.disposeObjectGroup(old.group, true);
        this.wrecks.splice(oldestIdx, 1);
      }
    }

    this.wrecks.push({
      id: `wreck-combat-${this.encounterCounter}-${Math.round(this.elapsed * 10)}-${this.wrecks.length}`,
      name: `Épave ${name}`,
      group: grp,
      beaconLight,
      pos: pos.clone(),
      rotSpeed: 0.08,
      radius,
      progress: 0,
      looted: false,
      yields,
      botLootProgress: 0,
      towedByCruiser: false,
      lootedByBotId: null,
    });
  }

  private damageWeakPoint(enemyIdx: number, wpIdx: number, amount: number, impactPos: THREE.Vector3): void {
    const e = this.enemies[enemyIdx];
    if (!e) return;
    const wp = e.weakPoints[wpIdx];
    if (!wp || wp.destroyed) return;

    this.hitMarkerAlpha = 1.0;
    wp.hp -= amount;
    // Weak points transfer critical bonus damage straight through to the cruiser hull
    this.damageEnemy(enemyIdx, amount * 0.9, impactPos);
    if (!this.enemies[enemyIdx]) return;

    if (wp.hp <= 0) {
      wp.destroyed = true;
      wp.mesh.visible = false;
      wp.halo.visible = false;
      this.spawnExplosion(wp.worldPos, 54, wp.kind === 'shield' ? 0x38bdf8 : 0xfbbf24, true);
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.68);
      this.queueHitstop('subsystem');

      if (
        wp.kind === 'weapons' ||
        wp.kind === 'shields' ||
        wp.kind === 'hangar' ||
        wp.kind === 'engines'
      ) {
        const nextMods = applyDestroyerPartLoss(
          e.destroyerMods ?? createBaseDestroyerModifiers(),
          wp.kind,
        );
        e.destroyerMods = nextMods;
        e.speedMult = nextMods.speedMult;
        e.shieldRegenMult = nextMods.shieldRegenMult;
        e.turretFireMult = nextMods.fireCooldownMult;
        if (nextMods.shieldInstantLossRatio > 0 && wp.kind === 'shields') {
          e.shield = Math.max(0, e.shield * (1 - nextMods.shieldInstantLossRatio));
        }
        if (nextMods.forceRetreat) {
          e.aiState = 'retreat';
          e.phaseTimer = 9.0;
        }
        this.capitalNotice = nextMods.notice;
        this.capitalNoticeTimer = 3.8;
      } else if (wp.kind === 'reactor') {
        e.speedMult = Math.max(0.45, e.speedMult - 0.25);
      } else if (wp.kind === 'shield') {
        e.shield = Math.max(0, e.shield - e.maxShield * 0.45);
        e.shieldRegenMult = 0.25;
      } else if (wp.kind === 'bridge') {
        e.turretFireMult = 1.75;
      }

      // Bonus instant loot drop for surgical weak-point destruction!
      this.scatterLoot(
        wp.worldPos,
        { plasma: 24, quantique: 2, credits: 260 },
        'kill',
        hashInt(this.systemSeed + Math.round(wp.worldPos.x * 19 + wpIdx * 97)),
      );
      this.recentLootText = `${wp.label} détruit ! +Bonus`;
      this.recentLootAge = 0;

      // Big chunk of direct cruiser hull damage when a subsystem blows up
      this.damageEnemy(enemyIdx, e.maxHp * 0.16, wp.worldPos);
    }
  }

  // --- Main Per-Frame Simulation Update ---

  public update(params: {
    dt: number;
    shipPos: THREE.Vector3;
    shipVel: THREE.Vector3;
    shipQuat: THREE.Quaternion;
    shipScale: number;
    weaponHardpoints?: THREE.Vector3[];
    turretGroups?: TurretRig[];
    hangarBayPoints?: THREE.Vector3[];
    fighterBayCapacity?: number;
    blasterCaliber?: number;
    camera: THREE.PerspectiveCamera;
    fireLaser: boolean;
    fireMissile: boolean;
    mineBeam: boolean;
    inHyperspace: boolean;
    planetCtx: PlanetAtmosphereContext;
    pvpTargets: PvpTargetProxy[];
    friendlyCruiserPos?: THREE.Vector3 | null;
    viewHeight?: number;
  }): CombatTelemetry {
    const {
      dt,
      shipPos,
      shipVel,
      shipQuat,
      shipScale,
      friendlyCruiserPos = null,
      weaponHardpoints,
      turretGroups,
      hangarBayPoints,
      fighterBayCapacity = 0,
      blasterCaliber = 1.0,
      camera,
      fireLaser,
      fireMissile,
      inHyperspace,
      planetCtx,
      pvpTargets,
      viewHeight,
    } = params;
    this.carrierCapacity = Math.max(0, Math.min(MAX_ESCORT_FIGHTERS, fighterBayCapacity));
    this.lastShipQuat.copy(shipQuat);
    if(this.capitalHull.clearance)this.capitalHull.align(shipQuat);
    this.elapsed += dt;

    // Decay HUD feedback timers
    this.hitMarkerAlpha = Math.max(0, this.hitMarkerAlpha - dt * 3.8);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    this.shieldFlash = Math.max(0, this.shieldFlash - dt * 2.6);
    this.recentLootAge += dt;
    this.lastSubsystemHitAge += dt;
    if (this.fleeNoticeTimer > 0) {
      this.fleeNoticeTimer = Math.max(0, this.fleeNoticeTimer - dt);
      if (this.fleeNoticeTimer <= 0) this.fleeFinishedNotice = '';
    }
    if (this.wreckEventTimer > 0) {
      this.wreckEventTimer = Math.max(0, this.wreckEventTimer - dt);
      if (this.wreckEventTimer <= 0) this.wreckEventNotice = '';
    }

    // Free, slow emergency repair (propulsion & reactor -> 20 %)
    if (this.emergencyRepairActive) {
      const em = stepEmergencyRepair(this.subsystems, dt);
      if (em.changed) {
        this.subsystems = em.subsystems;
        this.subsystemEffects = computeSubsystemEffects(this.subsystems);
        if (em.recovered || (this.disabledCruiser && isCruiserRecovered(this.subsystems))) {
          this.disabledCruiser = false;
          this.emergencyRepairActive = false;
          this.hull = Math.max(this.hull, Math.round(this.stats.maxHull * 0.2));
          this.wreckEventNotice =
            'Propulsion et réacteur à 20 % — croiseur de nouveau opérationnel.';
          this.wreckEventTimer = 5.0;
        }
        this.callbacks.onSubsystemsChanged?.(
          cloneSubsystems(this.subsystems),
          'propulsion',
          this.disabledCruiser,
        );
      } else {
        this.emergencyRepairActive = false;
      }
    }

    // Handle Destruction & Respawn countdown
    if (this.destroyedTimer > 0) {
      this.destroyedTimer = Math.max(0, this.destroyedTimer - dt);
      this.updateExplosions(dt);
      this.syncPoolInstances();
      if (this.destroyedTimer <= 0) {
        this.shield = this.stats.maxShield;
        this.hull = this.stats.maxHull;
        this.subsystems = createFullSubsystems();
        this.subsystemEffects = computeSubsystemEffects(this.subsystems);
        this.disabledCruiser = false;
        this.lastSubsystemHitId = null;
        this.lastSubsystemHitNotice = '';
        this.lastSubsystemHitAge = 99;
        this.weaponHeat = 0;
        this.overheated = false;
        this.fireSpreadBloom = 0;
        this.missileAmmo = this.stats.missileMaxAmmo;
        this.callbacks.onSubsystemsChanged?.(cloneSubsystems(this.subsystems), undefined, false);
        this.callbacks.onPlayerRespawn();
      }
      return this.buildTelemetry(dt, shipPos, shipVel, shipQuat, camera, pvpTargets, planetCtx);
    }

    // Compute live planet hostility for orbital scanner warning
    this.currentPlanetHostile = isPlanetHostile(this.systemSeed, planetCtx.planetKey, this.threatLevel);

    // Dynamic world refresh paused during high-speed cruise / overdrive to stop flicker & mobile heating
    _fwd.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    _right.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    _up.set(0, 1, 0).applyQuaternion(shipQuat).normalize();

    const shipSpeed = shipVel.length();
    const inActiveCombatNow = this.isInCombat();
    this.sectorRefreshCooldown = Math.max(0, this.sectorRefreshCooldown - dt);

    // Immediately clear any lingering asteroids when entering low orbit without a visible ring, atmosphere, or gas giant
    const forbidAsteroidsHere =
      planetCtx.inAtmosphere ||
      planetCtx.inGasGiant ||
      (Boolean(planetCtx.inLowOrbit) && !planetCtx.inRingZone);
    if (forbidAsteroidsHere && (this.asteroids.length > 0 || this.fragments.mesh.visible)) {
      this.clearAsteroidsOnly();
    }

    // Never wipe or suspend an active combat encounter due to speed or distance alone (only hyperspace resets combat)
    if (inHyperspace || (!inActiveCombatNow && shipSpeed >= HIGH_SPEED_SUPPRESS_MS)) {
      this.lowSpeedSettleTimer = 0;
      if (!this.highSpeedSuspended) {
        this.highSpeedSuspended = true;
        this.clearScenicObstacles();
      }
    } else if (this.highSpeedSuspended) {
      if (shipSpeed <= HIGH_SPEED_RESUME_MS || inActiveCombatNow) {
        this.lowSpeedSettleTimer += dt;
        if (this.lowSpeedSettleTimer >= HIGH_SPEED_SETTLE_SEC && this.sectorRefreshCooldown <= 0) {
          this.highSpeedSuspended = false;
          this.lowSpeedSettleTimer = 0;
          this.sectorRefreshCooldown = SECTOR_REFRESH_COOLDOWN_SEC;
          if (!inActiveCombatNow && (this.enemies.length === 0 || shipPos.distanceTo(this.worldAnchor) > WORLD_REFRESH_DIST)) {
            this.populateAroundShip(this.systemSeed, shipPos, planetCtx, _fwd);
          } else {
            const rng = new DetRng(hashInt(this.systemSeed ^ (this.encounterCounter * 7919)));
            this.encounterCounter += 1;
            this.populateScenicObstacles(shipPos, planetCtx, rng, _fwd);
          }
        }
      } else {
        this.lowSpeedSettleTimer = 0;
      }
    } else if (
      !inActiveCombatNow &&
      this.sectorRefreshCooldown <= 0 &&
      shipPos.distanceTo(this.worldAnchor) > WORLD_REFRESH_DIST &&
      this.enemies.length === 0
    ) {
      this.sectorRefreshCooldown = SECTOR_REFRESH_COOLDOWN_SEC;
      this.populateAroundShip(this.systemSeed, shipPos, planetCtx, _fwd);
    }

    // Spawn aerial squadron ONLY on genuinely HOSTILE planets (~20% of planets), never ambushing peaceful worlds!
    if (!inHyperspace && !this.highSpeedSuspended && planetCtx.inAtmosphere && planetCtx.center && !planetCtx.inGasGiant) {
      const pKey = planetCtx.planetKey ?? '';
      if (this.currentPlanetHostile && pKey !== this.lastAerialPlanetKey) {
        const aerialCount = this.enemies.filter((e) => e.isAerial).length;
        this.aerialSpawnCooldown = Math.max(0, this.aerialSpawnCooldown - dt);
        if (aerialCount === 0 && this.aerialSpawnCooldown <= 0) {
          this.spawnAerialSquadron(shipPos, planetCtx, 2, _fwd);
          this.lastAerialPlanetKey = pKey;
          this.aerialSpawnCooldown = 75;
        }
      }
    } else if (!planetCtx.inAtmosphere) {
      this.aerialSpawnCooldown = Math.max(0, this.aerialSpawnCooldown - dt);
    }

    if (this.capitalNoticeTimer > 0) {
      this.capitalNoticeTimer = Math.max(0, this.capitalNoticeTimer - dt);
    }

    // Shield regeneration (scaled by Shields, Power, Reactor & capital power allocation)
    const subFx = this.subsystemEffects;
    const pwrFx = this.powerMultipliers;
    const effectiveMaxShield = this.stats.maxShield * subFx.shieldCapMult;
    if (this.shield > effectiveMaxShield) {
      this.shield = effectiveMaxShield;
    }
    if (subFx.shieldsOffline || this.disabledCruiser) {
      this.shield = 0;
    } else if (this.shieldDelayTimer > 0) {
      this.shieldDelayTimer = Math.max(0, this.shieldDelayTimer - dt);
    } else if (this.shield < effectiveMaxShield) {
      this.shield = Math.min(
        effectiveMaxShield,
        this.shield + this.stats.shieldRegenPerSec * subFx.shieldRegenMult * pwrFx.shieldRegenMult * dt,
      );
    }

    // Weapon heat cooling, sustained-fire spread bloom recovery & missile auto-reload
    this.laserCooldownTimer = Math.max(0, this.laserCooldownTimer - dt);
    this.missileFireCooldown = Math.max(0, this.missileFireCooldown - dt);
    const coolRate = this.stats.laserCoolRate * subFx.weaponCoolRateMult * pwrFx.weaponCoolMult;
    if (!fireLaser || this.overheated || subFx.fireBlocked) {
      this.weaponHeat = Math.max(0, this.weaponHeat - coolRate * dt * (this.overheated ? 1.15 : 1));
      this.fireSpreadBloom = Math.max(0, this.fireSpreadBloom - dt * 1.35);
      if (this.overheated && this.weaponHeat <= 0.22) this.overheated = false;
    } else {
      this.weaponHeat = Math.max(0, this.weaponHeat - coolRate * 0.25 * dt);
      this.fireSpreadBloom = Math.max(0, this.fireSpreadBloom - dt * 0.20);
    }

    // Charge Laser step (Prompt 14: hold to charge, release or auto-fire at 100%, spikes heat)
    const chargeRes = stepChargeLaser(
      this.chargeLaserState,
      this.chargeLaserHolding && !inHyperspace,
      this.overheated,
      subFx.fireBlocked || this.disabledCruiser,
      dt,
      this.weaponHeat,
    );
    this.chargeLaserState = chargeRes.state;
    if (chargeRes.releasePower > 0) {
      const chargeDmg =
        this.stats.laserDamage *
        CHARGE_LASER_CONFIG.damageMultAtFull *
        chargeRes.releasePower *
        subFx.weaponDamageMult *
        pwrFx.weaponDmgMult;
      const chargeDir = _v2.copy(_fwd);
      if (this.gimbalActive) {
        const assistOrigin = _v3.copy(this.gimbalSmoothedPoint).sub(shipPos);
        if (assistOrigin.lengthSq() > 1e-4) {
          assistOrigin.normalize();
          chargeDir.lerp(assistOrigin, 0.72).normalize();
        }
      }
      _v1.copy(shipPos).addScaledVector(_fwd, Math.max(5.2*shipScale,this.capitalHull.clearance+12));
      this.spawnBolt(
        _v1,
        chargeDir,
        CHARGE_LASER_CONFIG.boltSpeed,
        chargeDmg,
        true,
        0xfde047,
        false,
        2.35,
        'heavy',
        3.2,
        shipVel,
      );
      this.spawnMuzzleFlash(_v1, 3.8, 0xfbbf24);
      this.weaponHeat = Math.min(1, this.weaponHeat + chargeRes.heatGain);
      if (chargeRes.triggeredOverheat || this.weaponHeat >= 0.995) {
        this.overheated = true;
        this.capitalNotice = 'Laser à charge tiré — SURCHAUFFE !';
      } else {
        this.capitalNotice = `Laser à charge (${Math.round(chargeRes.releasePower * 100)}%)`;
      }
      this.capitalNoticeTimer = 2.6;
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.62 * chargeRes.releasePower);
      this.audio.playLaser(false);
    }

    if (this.missileAmmo < this.stats.missileMaxAmmo && !subFx.powerCut && !subFx.missilesBlocked) {
      this.missileReloadTimer += dt * subFx.powerDistMult;
      if (this.missileReloadTimer >= this.stats.missileReloadSec) {
        this.missileReloadTimer = 0;
        this.missileAmmo += 1;
      }
    } else if (this.missileAmmo >= this.stats.missileMaxAmmo) {
      this.missileReloadTimer = 0;
    }

    // Update Enemies BEFORE lock-on & gimbal so weapons, gimbal diamond, lead-pip & brackets share exact same-frame positions
    this.updateEnemies(dt, shipPos, shipVel, _fwd, planetCtx, inHyperspace);

    // Track active engagement & ~60s flee disengage countdown
    const inCombatNow = this.isInCombat();
    if (this.prevInCombat && !inCombatNow) {
      // Combat ended cleanly (all threats eliminated) — keep 100% of combat loot & hold!
      this.resetCombatLootAndFlee();
    }
    this.prevInCombat = inCombatNow;

    if (this.fleeActive && inCombatNow) {
      this.fleeElapsedSec += dt;
      if (this.fleeHitFreezeTimer > 0) {
        this.fleeHitFreezeTimer = Math.max(0, this.fleeHitFreezeTimer - dt);
        this.fleeStatus = 'hit';
      } else {
        let nearestDist = Infinity;
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (!e.aggro) continue;
          const d = e.pos.distanceTo(shipPos);
          if (d < nearestDist) nearestDist = d;
        }
        if (nearestDist < 340) {
          this.fleeStatus = 'caught';
          this.fleeRemainingSec = Math.max(0, this.fleeRemainingSec - dt * 0.25);
        } else {
          this.fleeStatus = 'advancing';
          this.fleeRemainingSec = Math.max(0, this.fleeRemainingSec - dt);
        }
      }

      if (this.fleeRemainingSec <= 0) {
        this.completeFlee();
      }
    }

    // Update Lock-On candidate & weaker, lagged subtle Gimbal assist
    const activeLock = this.updateLockOn(dt, shipPos, _fwd, pvpTargets);
    const wpn = WEAPON_PROFILES[this.activeWeapon];
    // Guarantee projectiles always significantly outpace the ship even during strong acceleration
    const effectiveRelSpeed = Math.max(wpn.muzzleSpeed, shipSpeed * 0.55 + 1450);

    const wasGimbalActive = this.gimbalActive;
    this.gimbalActive = false;
    const gimbalMaxRange = Math.min(6200, Math.max(3800, this.stats.laserRange * 2.1));
    if (activeLock && activeLock.dist <= gimbalMaxRange && subFx.gimbalMult > 0) {
      // Slightly under-compensated lead + subtle tracking wander so evasive ships can be missed
      const tFlight = Math.min(1.35, activeLock.dist / effectiveRelSpeed) * 0.84;
      _v3.copy(activeLock.pos).addScaledVector(activeLock.vel, tFlight);
      const wanderDist = Math.min(activeLock.dist, 1600);
      _v3.addScaledVector(_right, Math.sin(this.elapsed * 2.35) * 0.011 * wanderDist);
      _v3.addScaledVector(_up, Math.cos(this.elapsed * 1.85) * 0.009 * wanderDist);
      _v2.copy(_v3).sub(shipPos).normalize();
      // Narrower assist cone (~13° acquire, ~16.5° hold)
      const coneDot = wasGimbalActive ? 0.958 : 0.974;
      if (_v2.dot(_fwd) >= coneDot) {
        this.gimbalActive = true;
        this.gimbalWorldPoint.copy(_v3);
        if (!this.gimbalSmoothedInit || !wasGimbalActive) {
          this.gimbalSmoothedPoint.copy(_v3);
          this.gimbalSmoothedInit = true;
        } else {
          // Deliberate servo lag so fast-strafing targets outrun auto-aim unless led manually
          const gAlpha = 1 - Math.exp(-4.2 * subFx.gimbalMult * dt);
          this.gimbalSmoothedPoint.lerp(_v3, gAlpha);
        }
      }
    }
    if (!this.gimbalActive) {
      this.gimbalSmoothedInit = false;
    }

    // Gatling cycling parameters: rapid barrel-by-barrel alternation with IDENTICAL DPS & heat/sec
    const hasHardpoints = Boolean(weaponHardpoints && weaponHardpoints.length >= 2);
    const totalBarrels = hasHardpoints && weaponHardpoints ? weaponHardpoints.length : 2;
    const salvoBarrels =
      wpn.id === 'heavy'
        ? totalBarrels >= 10 ? 4 : 2
        : wpn.id === 'burst'
          ? totalBarrels >= 10 ? 4 : 2
          : totalBarrels >= 12
            ? 8
            : totalBarrels >= 8
              ? 6
              : totalBarrels >= 4
                ? 4
                : 2;
    const pairCount = Math.max(1, Math.floor(totalBarrels / 2));
    const baseSalvoDmg =
      this.stats.laserDamage *
      wpn.damageMult *
      (1.55 + (pairCount - 1) * 0.085) *
      0.56 *
      subFx.weaponDamageMult *
      this.powerMultipliers.weaponDmgMult;
    const baseCycleSec = this.stats.laserCooldown * wpn.cooldownMult * subFx.weaponCooldownMult;
    const baseCycleHeat = this.stats.laserHeatPerShot * wpn.heatMult * subFx.weaponHeatGainMult;

    // For laser & heavy: split each salvo into rapid alternating single-barrel pulses preserving exact DPS
    const pulsesPerCycle =
      wpn.burstCount > 1
        ? 1
        : wpn.id === 'heavy'
          ? salvoBarrels >= 4 ? 4 : 2
          : totalBarrels >= 4 ? 4 : 2;
    const burstTotalDarts = wpn.burstCount > 1 ? 6 : 1;
    const burstStepSec = wpn.burstCount > 1 ? 0.032 : 0;

    // Helper to emit a single rapidly-alternating gatling pulse (exact DPS preserved!)
    const firePrimaryPulse = (pulseIdx: number, pulseDamage: number, bloomGain: number) => {
      const aimDir = _v2.copy(_fwd);
      if (this.gimbalActive) {
        const assistOrigin = _v3.copy(this.gimbalSmoothedPoint).sub(shipPos);
        if (assistOrigin.lengthSq() > 1e-4) {
          assistOrigin.normalize();
          aimDir.lerp(assistOrigin, 0.56).normalize();
        }
      }
      const cal = Math.max(0.92, Math.min(2.0, blasterCaliber)) * wpn.caliberScale;

      if (hasHardpoints && weaponHardpoints) {
        const idx = this.hardpointCursor % totalBarrels;
        _v1.copy(weaponHardpoints[idx]).applyQuaternion(shipQuat).add(shipPos);
      } else {
        const wingOff = (wpn.id === 'heavy' ? 2.1 : 2.4) * shipScale;
        const side = this.laserWingToggle;
        _v1
          .copy(shipPos)
          .addScaledVector(_fwd, 4.6 * shipScale)
          .addScaledVector(_right, side * wingOff)
          .addScaledVector(_up, -0.35 * shipScale);
      }

      const boltDir = _v3.copy(aimDir);
      if (this.gimbalActive) {
        const targetVec = _v4.copy(this.gimbalSmoothedPoint).sub(_v1);
        if (targetVec.lengthSq() > 1e-4) {
          targetVec.normalize();
          boltDir.copy(_fwd).lerp(targetVec, this.capitalHull.clearance ? 1 : .56).normalize();
        }
      }

      const effectiveSpread = wpn.spreadRad * subFx.weaponSpreadMult * (1.0 + this.fireSpreadBloom * 2.25);
      if (effectiveSpread > 0) {
        const sh = hashInt(
          Math.round(this.elapsed * 997) + pulseIdx * 7919 + this.hardpointCursor * 1301 + this.fireCursor * 17,
        );
        const angle = hashToUnit(sh) * Math.PI * 2;
        const rNorm = (hashToUnit(sh ^ 0x517cc1b7) + hashToUnit(sh ^ 0x9e3779b1)) * 0.5;
        const mag = rNorm * effectiveSpread;
        boltDir
          .addScaledVector(_right, Math.cos(angle) * mag)
          .addScaledVector(_up, Math.sin(angle) * mag)
          .normalize();
      }

      const boltColor = (this.hardpointCursor + pulseIdx) % 2 === 0 ? wpn.colorHex : wpn.altColorHex;
      this.spawnBolt(
        _v1,
        boltDir,
        effectiveRelSpeed,
        pulseDamage,
        true,
        boltColor,
        false,
        cal,
        wpn.id,
        wpn.lengthScale,
        shipVel,
      );
      this.spawnMuzzleFlash(_v1, (wpn.id === 'heavy' ? 1.05 : 0.56) * Math.max(0.85, cal), boltColor);
      // Borrow an idle light for the flash without displacing an explosion.
      if (this.explosionLights[this.explosionLightCursor]?.active === false) {
        this.triggerExplosionLight(_v1, boltColor, (wpn.id === 'heavy' ? 45 : 14) * Math.min(3, shipScale), 0.095);
      }
      this.fireSpreadBloom = Math.min(1, this.fireSpreadBloom + bloomGain);
      this.hardpointCursor = (this.hardpointCursor + 1) % totalBarrels;
      this.laserWingToggle = -this.laserWingToggle;
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, wpn.shake * 0.65);
      this.audio.playLaser(false, wpn.id);
      this.callbacks.onPlayerFiredLaser();
    };

    // Process queued burst follow-up darts cleanly (alternating gatling burst!)
    if (!inHyperspace && !subFx.fireBlocked && !this.disabledCruiser && this.burstQueueRemaining > 0 && !this.overheated) {
      this.burstQueueTimer -= dt;
      let burstSteps = 0;
      const burstPerDartDmg = (baseSalvoDmg * wpn.burstCount) / burstTotalDarts;
      const burstFollowHeat = (baseCycleHeat * 0.55 * (wpn.burstCount - 1)) / Math.max(1, burstTotalDarts - 1);
      while (this.burstQueueRemaining > 0 && this.burstQueueTimer <= 0 && !this.overheated && burstSteps < 3) {
        burstSteps += 1;
        this.burstQueueRemaining -= 1;
        this.burstQueueTimer += burstStepSec;
        this.weaponHeat = Math.min(1, this.weaponHeat + burstFollowHeat);
        if (this.weaponHeat >= 0.995) {
          this.overheated = true;
          this.burstQueueRemaining = 0;
        }
        firePrimaryPulse(burstTotalDarts - this.burstQueueRemaining, burstPerDartDmg, 0.055);
      }
    }

    // Primary trigger fire: gatling rapid alternation preserving exact DPS & heat/sec
    if (!inHyperspace && !subFx.fireBlocked && !this.disabledCruiser && fireLaser && !this.overheated && this.laserCooldownTimer <= 0) {
      if (wpn.burstCount > 1) {
        this.laserCooldownTimer = baseCycleSec;
        this.weaponHeat = Math.min(1, this.weaponHeat + baseCycleHeat);
        if (this.weaponHeat >= 0.995) this.overheated = true;
        const burstPerDartDmg = (baseSalvoDmg * wpn.burstCount) / burstTotalDarts;
        firePrimaryPulse(0, burstPerDartDmg, 0.055);
        if (!this.overheated) {
          this.burstQueueRemaining = burstTotalDarts - 1;
          this.burstQueueTimer = burstStepSec;
        }
      } else {
        const pulseInterval = baseCycleSec / pulsesPerCycle;
        const pulseDmg = baseSalvoDmg / pulsesPerCycle;
        const pulseHeat = baseCycleHeat / pulsesPerCycle;
        const bloomPerPulse = (wpn.id === 'heavy' ? 0.24 : 0.13) / pulsesPerCycle;
        this.laserCooldownTimer = Math.max(-pulseInterval, this.laserCooldownTimer);
        let pulsesFired = 0;
        while (this.laserCooldownTimer <= 0 && !this.overheated && pulsesFired < 4) {
          this.laserCooldownTimer += pulseInterval;
          this.weaponHeat = Math.min(1, this.weaponHeat + pulseHeat);
          if (this.weaponHeat >= 0.995) this.overheated = true;
          firePrimaryPulse(pulsesFired, pulseDmg, bloomPerPulse);
          pulsesFired += 1;
        }
      }
    }

    // Player Guided Shockwave Missile Launch (inherits full ship velocity + high chase speed!)
    if (
      !inHyperspace &&
      !subFx.missilesBlocked &&
      !this.disabledCruiser &&
      fireMissile &&
      this.missileAmmo > 0 &&
      this.missileFireCooldown <= 0
    ) {
      this.missileAmmo -= 1;
      this.missileFireCooldown = 0.58;
      const launchSide = this.missileAmmo % 2 === 0 ? 1 : -1;
      _v1
        .copy(shipPos)
        .addScaledVector(_fwd, Math.max(5.4*shipScale,this.capitalHull.clearance+12))
        .addScaledVector(_right, launchSide * 1.8 * shipScale)
        .addScaledVector(_up, -1.25 * shipScale);
      const locked = activeLock && this.lockProgress >= 0.92;
      const relMissileSpeed = Math.max(820, this.stats.missileSpeed * 1.55, shipSpeed * 0.35 + 820);
      let missileDir = _fwd;
      if (this.gimbalActive) {
        const mAssist = _v2.copy(this.gimbalSmoothedPoint).sub(_v1);
        if (mAssist.lengthSq() > 1e-4) {
          mAssist.normalize();
          missileDir = _v2.copy(_fwd).lerp(mAssist, 0.56).normalize();
        }
      }
      this.spawnMissile(
        _v1,
        missileDir,
        true,
        locked && !activeLock.isPvp ? activeLock.id : null,
        locked && activeLock.isPvp ? activeLock.pvpSlot : -1,
        this.stats.missileDamage * 0.85,
        relMissileSpeed,
        shipVel,
      );
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.48);
      this.audio.playMissileLaunch();
    }

    // 360-degree Rotating Point-Defense Auto-Tracking Turrets (intercept heavy missiles first!)
    if (!inHyperspace && turretGroups && turretGroups.length > 0 && !this.disabledCruiser && !subFx.fireBlocked) {
      let interceptMissile: GuidedMissile | null = null;
      let bestMissDistSq = HEAVY_MISSILE_CONFIG.playerTurretRangeM * HEAVY_MISSILE_CONFIG.playerTurretRangeM;
      for (let mIdx = 0; mIdx < MAX_MISSILES; mIdx++) {
        const m = this.missiles[mIdx];
        if (!m.active || m.fromPlayer || !m.isHeavy) continue;
        const dSq = m.pos.distanceToSquared(shipPos);
        if (dSq < bestMissDistSq) {
          bestMissDistSq = dSq;
          interceptMissile = m;
        }
      }
      let targetPosWorld: THREE.Vector3 | null = interceptMissile ? interceptMissile.pos : null;
      if (!targetPosWorld) {
        let targetEnemy: EnemyUnit | null = null;
        if (activeLock && !activeLock.isPvp) {
          targetEnemy = this.enemies.find((e) => e.id === activeLock.id) ?? null;
        }
        if (!targetEnemy) {
          let bestDistSq = 2800 * 2800;
          for (let i = 0; i < this.enemies.length; i++) {
            const e = this.enemies[i];
            const dSq = e.pos.distanceToSquared(shipPos);
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              targetEnemy = e;
            }
          }
        }
        targetPosWorld = targetEnemy ? targetEnemy.pos : null;
      }
      _invShipQuat.copy(shipQuat).invert();
      const baseCadence = 1.85 + Math.max(0, turretGroups.length - 2) * 0.22;
      const turretCadenceSec = baseCadence / Math.max(0.5, this.powerMultipliers.turretRateMult);
      for (let i = 0; i < turretGroups.length; i++) {
        const t = turretGroups[i];
        t.cooldown = Math.max(0, t.cooldown - dt);
        if (targetPosWorld) {
          _turretTargetLocal.copy(targetPosWorld).sub(shipPos).applyQuaternion(_invShipQuat).sub(t.basePosLocal);
          const dist = _turretTargetLocal.length();
          if (dist > 1) {
            const desiredYaw = Math.atan2(-_turretTargetLocal.x, -_turretTargetLocal.z);
            const horiz = Math.hypot(_turretTargetLocal.x, _turretTargetLocal.z);
            const rawPitch = Math.atan2(_turretTargetLocal.y, Math.max(0.01, horiz));
            const desiredPitch = t.isVentral
              ? Math.max(-1.25, Math.min(0.22, rawPitch))
              : Math.max(-0.22, Math.min(1.25, rawPitch));
            let yawDiff = desiredYaw - t.yaw;
            while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
            while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
            const slew = Math.min(1, dt * 4.2);
            t.yaw += yawDiff * slew;
            t.pitch += (desiredPitch - t.pitch) * slew;
            t.yawPivot.rotation.y = t.yaw;
            t.pitchPivot.rotation.x = t.pitch;

            const maxRange = interceptMissile ? HEAVY_MISSILE_CONFIG.playerTurretRangeM : 2600;
            if (t.cooldown <= 0 && dist < maxRange && Math.abs(yawDiff) < 0.48) {
              t.cooldown = interceptMissile ? turretCadenceSec * 0.65 : turretCadenceSec;
              _turretMuzzleWorld.copy(t.basePosLocal).applyQuaternion(shipQuat).add(shipPos);
              _turretDirWorld.copy(targetPosWorld).sub(_turretMuzzleWorld).normalize();
              const th = hashInt(Math.round(this.elapsed * 331) + i * 2971);
              const tAng = hashToUnit(th) * Math.PI * 2;
              const tMag = (0.3 + hashToUnit(th ^ 0x61c88647) * 0.7) * (interceptMissile ? 0.008 : 0.024);
              _turretDirWorld
                .addScaledVector(_right, Math.cos(tAng) * tMag)
                .addScaledVector(_up, Math.sin(tAng) * tMag)
                .normalize();
              const turretDmg = this.stats.laserDamage * 0.24 * this.powerMultipliers.weaponDmgMult;
              this.spawnBolt(
                _turretMuzzleWorld,
                _turretDirWorld,
                Math.max(2300, shipSpeed + 2000),
                turretDmg,
                true,
                interceptMissile ? 0xfbbf24 : 0x38bdf8,
                false,
                Math.max(0.85, Math.min(1.45, shipScale * 0.05 + 0.58)),
                'laser',
                1.45,
                shipVel,
              );
              // Direct point-defense intercept assist against incoming heavy missile
              if (interceptMissile && interceptMissile.active && dist < 1600) {
                const res = applyMissileInterceptDamage(interceptMissile.hp, 14);
                interceptMissile.hp = res.hp;
                if (res.destroyed) {
                  interceptMissile.active = false;
                  this.turretInterceptsCount += 1;
                  this.spawnExplosion(interceptMissile.pos, 7.5, 0xfbbf24, false);
                  this.capitalNotice = 'Missile lourd intercepté (tourelle)';
                  this.capitalNoticeTimer = 2.4;
                }
              }
            }
          }
        } else {
          t.yaw *= Math.max(0, 1 - dt * 2.0);
          t.pitch += ((t.isVentral ? -0.06 : 0.06) - t.pitch) * Math.min(1, dt * 2.0);
          t.yawPivot.rotation.y = t.yaw;
          t.pitchPivot.rotation.x = t.pitch;
        }
      }
    }

    // Allied Carrier Escort Fighters + Corvettes update (1 InstancedMesh draw call!)
    if (this.fighterInst && this.fighterPlumeInst) {
      let allDocked = true;
      for (let i = 0; i < MAX_ESCORT_UNITS; i++) {
        const f = this.escortFighters[i];
        if ((!f.isCorvette && i >= this.carrierCapacity) || inHyperspace) {
          f.state = 'docked';
        }
        if (f.state === 'docked') {
          _scale.set(0, 0, 0);
          _mat.compose(shipPos, shipQuat, _scale);
          this.fighterInst.setMatrixAt(i, _mat);
          this.fighterPlumeInst.setMatrixAt(i, _mat);
          continue;
        }
        allDocked = false;
        f.fireCooldown = Math.max(0, f.fireCooldown - dt);

        // Compute bay anchor
        let bayWorldX = shipPos.x;
        let bayWorldY = shipPos.y;
        let bayWorldZ = shipPos.z;
        if (hangarBayPoints && hangarBayPoints.length > 0) {
          _v1.copy(hangarBayPoints[f.bayIndex % hangarBayPoints.length]).applyQuaternion(shipQuat).add(shipPos);
          bayWorldX = _v1.x;
          bayWorldY = _v1.y;
          bayWorldZ = _v1.z;
        }

        // Resolve target based on active HangarOrder (attack_target / protect_me / return_to_hangar)
        let fTarget: EnemyUnit | null = null;
        if (f.state === 'escort') {
          if (this.hangarOrder === 'attack_target') {
            fTarget =
              activeLock && !activeLock.isPvp
                ? this.enemies.find((e) => e.id === activeLock.id) ?? this.enemies[0] ?? null
                : this.enemies[0] ?? null;
          } else if (this.hangarOrder === 'protect_me') {
            let bestScore = Infinity;
            for (let ei = 0; ei < this.enemies.length; ei++) {
              const cand = this.enemies[ei];
              const d = cand.pos.distanceTo(shipPos);
              const score = (cand.heavyTelegraphTimer ?? 0) > 0 ? d * 0.4 : d;
              if (score < bestScore) {
                bestScore = score;
                fTarget = cand;
              }
            }
          }
        }

        if (f.state === 'launching') {
          f.launchTimer -= dt;
          const side = f.bayIndex % 2 === 0 ? -1 : 1;
          _v2.set(side * 1.0, f.isCorvette ? -0.15 : 0.25, -0.4).applyQuaternion(shipQuat).normalize();
          _v3.copy(shipVel).addScaledVector(_v2, (f.isCorvette ? 120 : 160) + shipScale * 4);
          f.vel.lerp(_v3, Math.min(1, dt * 3.5));
          f.pos.addScaledVector(f.vel, dt);
          if (f.launchTimer <= 0) f.state = this.hangarOrder === 'return_to_hangar' ? 'returning' : 'escort';
        } else if (f.state === 'returning' || this.hangarOrder === 'return_to_hangar') {
          f.state = 'returning';
          _v2.set(bayWorldX - f.pos.x, bayWorldY - f.pos.y, bayWorldZ - f.pos.z);
          const dBay = _v2.length();
          if (dBay < Math.max(24, shipScale * 2.2)) {
            f.state = 'docked';
          } else {
            _v2.normalize();
            const chaseSpd = Math.min(680, Math.max(220, dBay * 1.4));
            _v3.copy(shipVel).addScaledVector(_v2, chaseSpd);
            f.vel.lerp(_v3, Math.min(1, dt * 4.5));
            f.pos.addScaledVector(f.vel, dt);
          }
        } else {
          f.orbitAngle += dt * (f.isCorvette ? 0.42 : 0.72);
          if (fTarget && (this.hangarOrder === 'attack_target' || fTarget.pos.distanceTo(shipPos) < 3200)) {
            _v2.copy(fTarget.pos).sub(f.pos);
            const dEnemy = _v2.length();
            if (dEnemy > 1) {
              _v2.normalize();
              const desiredOff = dEnemy < (f.isCorvette ? 320 : 160) ? -0.35 : 1.0;
              const spd = f.isCorvette ? 230 : 320;
              _v3.copy(_v2).multiplyScalar(spd * desiredOff);
              _v3.x += Math.cos(f.orbitAngle + i) * (f.isCorvette ? 180 : 140);
              _v3.y += Math.sin(f.orbitAngle * 1.3 + i) * 65;
              _v3.z += Math.sin(f.orbitAngle + i) * (f.isCorvette ? 180 : 140);
              f.vel.lerp(_v3, Math.min(1, dt * 3.0));
              f.pos.addScaledVector(f.vel, dt);
              const range = f.isCorvette ? 3200 : 2800;
              if (f.fireCooldown <= 0 && dEnemy < range) {
                f.fireCooldown = f.isCorvette ? 1.05 : 1.25;
                const fh = hashInt(Math.round(this.elapsed * 409) + i * 3571);
                const fAng = hashToUnit(fh) * Math.PI * 2;
                const fMag = (0.3 + hashToUnit(fh ^ 0x517cc1b7) * 0.7) * (f.isCorvette ? 0.018 : 0.028);
                _v4
                  .copy(_v2)
                  .addScaledVector(_right, Math.cos(fAng) * fMag)
                  .addScaledVector(_up, Math.sin(fAng) * fMag)
                  .normalize();
                this.spawnBolt(
                  f.pos,
                  _v4,
                  f.isCorvette ? 2400 : 2100,
                  this.stats.laserDamage * (f.isCorvette ? 0.42 : 0.20),
                  true,
                  f.isCorvette ? 0xfbbf24 : 0x34d399,
                  false,
                  f.isCorvette ? 1.15 : 0.72,
                  f.isCorvette ? 'heavy' : 'burst',
                  f.isCorvette ? 1.35 : 0.9,
                  f.vel,
                );
              }
            }
          } else {
            const baseOrbit = this.hangarOrder === 'protect_me' ? 48 : 68;
            const orbitR = Math.max(baseOrbit, shipScale * (f.isCorvette ? 11.5 : 8.5) + 28);
            _v2
              .set(Math.cos(f.orbitAngle) * orbitR, Math.sin(f.orbitAngle * 0.8 + i) * (shipScale * 2.2 + 12), Math.sin(f.orbitAngle) * orbitR)
              .applyQuaternion(shipQuat)
              .add(shipPos);
            _v3.copy(_v2).sub(f.pos).multiplyScalar(1.8).add(shipVel);
            f.vel.lerp(_v3, Math.min(1, dt * 2.6));
            f.pos.addScaledVector(f.vel, dt);
          }
        }

        if (f.vel.lengthSq() > 4) {
          _v4.copy(f.vel).normalize();
          _fighterLookMat.lookAt(f.pos, _v2.copy(f.pos).add(_v4), _upAxis);
          f.quat.setFromRotationMatrix(_fighterLookMat);
        }
        const fVisBase = Math.max(1.35, Math.min(2.45, 1.15 + shipScale * 0.06));
        const fVisScale = f.isCorvette ? fVisBase * 1.85 : fVisBase;
        _scale.setScalar(fVisScale);
        _mat.compose(f.pos, f.quat, _scale);
        this.fighterInst.setMatrixAt(i, _mat);
        const plumePulse = 0.92 + 0.18 * Math.sin(this.elapsed * 18 + i * 2.1);
        _scale.set(fVisScale, fVisScale, fVisScale * plumePulse);
        _mat.compose(f.pos, f.quat, _scale);
        this.fighterPlumeInst.setMatrixAt(i, _mat);
      }
      if (allDocked && this.fightersRecalling) {
        this.fightersRecalling = false;
      }
      this.fighterInst.instanceMatrix.needsUpdate = true;
      this.fighterPlumeInst.instanceMatrix.needsUpdate = true;
    }

    // Sync particle shader focal scale with live viewport & FOV so explosions look consistent on all screens
    const fovRad = THREE.MathUtils.degToRad(camera.fov || 54);
    const viewH = viewHeight && viewHeight > 0 ? viewHeight : window.innerHeight || 720;
    const focalPx = viewH / (2 * Math.tan(fovRad * 0.5));
    this.fireMat.uniforms.uFocalPx.value = focalPx;
    this.smokeMat.uniforms.uFocalPx.value = focalPx;

    // Resolve solid physical ship collisions against derelict wrecks & asteroids (zero clip-through!)
    if (!inHyperspace) {
      this.resolveShipCollisions(shipPos, shipVel, Math.max(9.5, 8.2 * shipScale));
    }

    // Automatic proximity wreck salvage (replaces mining beam — fly close to recover loot pods!)
    this.miningActive = false;
    this.miningTargetName = '';
    this.miningProgress = 0;
    this.audio.setMiningBeam(false, false);

    // Update Asteroids & Wrecks with progressive distance visibility & rotation culling
    const q = this.qualityMode === 'eco' ? 0.2 : this.dynamicQuality;
    const astCullDist = 1750 + q * 1350;
    const astCullDistSq = astCullDist * astCullDist;
    const astRotDist = 850 + q * 700;
    const astRotDistSq = astRotDist * astRotDist;
    const wreckCullDist = 2200 + q * 1400;
    const wreckCullDistSq = wreckCullDist * wreckCullDist;
    const wreckDetailDist = 1050 + q * 950;
    const wreckDetailDistSq = wreckDetailDist * wreckDetailDist;

    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      const dSq = a.pos.distanceToSquared(shipPos);
      const vis = dSq < astCullDistSq;
      a.mesh.visible = vis;
      if (vis && dSq < astRotDistSq) {
        a.mesh.rotateOnAxis(a.rotAxis, a.rotSpeed * dt);
      }
      if (a.hitFlash > 0) a.hitFlash = Math.max(0, a.hitFlash - dt);
    }
    let towVerts = 0;
    let botVerts = 0;
    const activeCruiserAnchor =
      friendlyCruiserPos ??
      (this.isCruiserClass && !this.disabledCruiser ? shipPos : null);

    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      const dSq = w.pos.distanceToSquared(shipPos);
      const vis = dSq < wreckCullDistSq;
      w.group.visible = vis;
      w.group.position.copy(w.pos);
      if (vis && dSq < wreckDetailDistSq) {
        w.group.rotation.y += w.rotSpeed * dt;
      }
      w.towedByCruiser = false;
      w.lootedByBotId = null;

      if (!w.looted) {
        if (vis && dSq < wreckDetailDistSq) {
          w.beaconLight.visible = true;
          const pulse = 6.2 + 2.4 * Math.sin(this.elapsed * 4.5 + i);
          w.beaconLight.scale.set(pulse, pulse, 1);
        } else {
          w.beaconLight.visible = false;
        }

        // 1. Nearby friendly cruiser tows the wreck automatically & recovers its cargo
        let towedNow = false;
        if (!inHyperspace && activeCruiserAnchor) {
          const cDist = w.pos.distanceTo(activeCruiserAnchor);
          if (cDist <= w.radius + 290) {
            towedNow = true;
            w.towedByCruiser = true;
            if (cDist > 68) {
              const pull = Math.min(cDist - 60, 42 * dt);
              _v1.copy(activeCruiserAnchor).sub(w.pos).normalize();
              w.pos.addScaledVector(_v1, pull);
              w.group.position.copy(w.pos);
            }
            w.progress = Math.min(1, w.progress + dt * 0.34);
            if (towVerts + 6 <= this.towBeamPositions.length) {
              this.towBeamPositions[towVerts++] = activeCruiserAnchor.x;
              this.towBeamPositions[towVerts++] = activeCruiserAnchor.y;
              this.towBeamPositions[towVerts++] = activeCruiserAnchor.z;
              this.towBeamPositions[towVerts++] = w.pos.x;
              this.towBeamPositions[towVerts++] = w.pos.y;
              this.towBeamPositions[towVerts++] = w.pos.z;
            }
            if (w.progress >= 1) {
              w.looted = true;
              this.spawnExplosion(w.pos, 18, 0x38bdf8, false);
              this.callbacks.onLootCollected(w.yields, 'wreck');
              this.callbacks.onWreckLooted();
              this.wreckEventNotice = `${w.name} remorquée par le croiseur (+cargaison).`;
              this.wreckEventTimer = 4.6;
              this.recentLootText = 'Épave remorquée';
              this.recentLootAge = 0;
            }
          }
        }

        // 2. Hostile bots nearby siphon / loot the wreck if unclaimed
        if (!towedNow && !inHyperspace && this.enemies.length > 0) {
          let looter: EnemyUnit | null = null;
          let bestBotDistSq = (w.radius + 320) * (w.radius + 320);
          for (let ei = 0; ei < this.enemies.length; ei++) {
            const en = this.enemies[ei];
            const bdSq = en.pos.distanceToSquared(w.pos);
            if (bdSq < bestBotDistSq) {
              bestBotDistSq = bdSq;
              looter = en;
            }
          }
          if (looter) {
            w.lootedByBotId = looter.id;
            w.botLootProgress = Math.min(1, (w.botLootProgress ?? 0) + dt * 0.14);
            if (botVerts + 6 <= this.botLootBeamPositions.length) {
              this.botLootBeamPositions[botVerts++] = looter.pos.x;
              this.botLootBeamPositions[botVerts++] = looter.pos.y;
              this.botLootBeamPositions[botVerts++] = looter.pos.z;
              this.botLootBeamPositions[botVerts++] = w.pos.x;
              this.botLootBeamPositions[botVerts++] = w.pos.y;
              this.botLootBeamPositions[botVerts++] = w.pos.z;
            }
            if ((w.botLootProgress ?? 0) >= 1) {
              w.looted = true;
              this.spawnExplosion(w.pos, 16, 0xf59e0b, false);
              this.wreckEventNotice = `${w.name} pillée par ${looter.name}.`;
              this.wreckEventTimer = 4.6;
            }
          }
        }

        // 3. Direct close-range player salvage
        if (!w.looted && !inHyperspace && dSq <= (w.radius + 135) * (w.radius + 135)) {
          w.progress = Math.min(1, w.progress + dt * 0.65);
          if (w.progress >= 1) {
            w.looted = true;
            this.spawnExplosion(w.pos, 18, 0x34d399, false);
            this.scatterLoot(w.pos, w.yields, 'wreck', hashInt(this.systemSeed + i * 1009));
            this.callbacks.onWreckLooted();
          }
        }
      } else {
        w.beaconLight.visible = false;
      }
    }

    this.towBeams.visible = towVerts > 0;
    if (towVerts > 0) {
      this.towBeams.geometry.setDrawRange(0, towVerts / 3);
      (this.towBeams.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
    this.botLootBeams.visible = botVerts > 0;
    if (botVerts > 0) {
      this.botLootBeams.geometry.setDrawRange(0, botVerts / 3);
      (this.botLootBeams.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    // Update Projectiles, Capital Beams, Background Fighter Swarm, Homing Missiles, Loot Pods & Particle Explosions
    this.updateBolts(dt, shipPos, shipVel, pvpTargets);
    this.updateCapitalBeams(dt);
    this.updateBackgroundSwarm(dt, shipPos);
    this.updateMissiles(dt, shipPos, shipVel, pvpTargets);
    this.updateLootPods(dt, shipPos, false);
    this.updateExplosions(dt);
    this.syncPoolInstances();

    return this.buildTelemetry(dt, shipPos, shipVel, shipQuat, camera, pvpTargets, planetCtx);
  }

  /** Push the ship cleanly outside derelict wrecks & asteroids with velocity slide/bounce and scrape feedback. */
  public resolveShipCollisions(shipPos: THREE.Vector3, shipVel: THREE.Vector3, shipRadius: number): boolean {
    let hit = false;
    const checkObstacle = (obsPos: THREE.Vector3, obsRadius: number) => {
      let overlap: number;
      if (this.capitalHull.clearance) {
        if(!this.capitalHull.separation(shipPos,obsPos,obsRadius,this.separation))return;
        overlap=this.separation.length();
        _v1.copy(this.separation).normalize().negate();
      } else {
        const minDist = obsRadius + shipRadius;
        _v1.copy(shipPos).sub(obsPos);
        const dSq = _v1.lengthSq();
        if (dSq >= minDist * minDist) return;
        const dist = Math.sqrt(dSq);
        if (dist < 0.01) _v1.set(0, 1, 0);
        else _v1.divideScalar(dist);
        overlap = minDist - dist;
      }
      shipPos.addScaledVector(_v1, overlap + 0.5);

      // Reflect inward velocity along contact normal so ship bounces/slides cleanly instead of clipping inside
      const vn = shipVel.dot(_v1);
      if (vn < 0) {
        const impactSpeed = -vn;
        shipVel.addScaledVector(_v1, impactSpeed * 1.38);
        shipVel.multiplyScalar(0.86);
        this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, Math.min(0.85, impactSpeed * 0.012));
        if (impactSpeed > 42) {
          this.damagePlayer(Math.min(28, (impactSpeed - 38) * 0.25), shipPos, _v1.clone().negate());
        }
      }
      hit = true;
    };

    for (let i = 0; i < this.wrecks.length; i++) {
      checkObstacle(this.wrecks[i].pos, this.wrecks[i].radius);
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      checkObstacle(this.asteroids[i].pos, this.asteroids[i].radius * 1.04);
    }
    return hit;
  }

  /** Keep the chase camera strictly outside wrecks & asteroids so the screen never fills with inside faces. */
  public clampCameraOutsideObstacles(camPos: THREE.Vector3, clearance = 8.5): void {
    const pushOut = (obsPos: THREE.Vector3, obsRadius: number) => {
      const minDist = obsRadius + clearance;
      _v1.copy(camPos).sub(obsPos);
      const dSq = _v1.lengthSq();
      if (dSq >= minDist * minDist) return;
      const dist = Math.sqrt(Math.max(0.0001, dSq));
      if (dist < 0.01) _v1.set(0, 1, 0);
      else _v1.divideScalar(dist);
      camPos.copy(obsPos).addScaledVector(_v1, minDist);
    };
    for (let i = 0; i < this.wrecks.length; i++) {
      pushOut(this.wrecks[i].pos, this.wrecks[i].radius);
    }
    for (let i = 0; i < this.asteroids.length; i++) {
      pushOut(this.asteroids[i].pos, this.asteroids[i].radius * 1.05);
    }
  }

  private updateLockOn(
    dt: number,
    shipPos: THREE.Vector3,
    shipFwd: THREE.Vector3,
    pvpTargets: PvpTargetProxy[],
  ): { id: string; name: string; pos: THREE.Vector3; vel: THREE.Vector3; dist: number; isPvp: boolean; pvpSlot: number } | null {
    let best: { id: string; name: string; pos: THREE.Vector3; vel: THREE.Vector3; dist: number; isPvp: boolean; pvpSlot: number } | null = null;
    let bestScore = -Infinity;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const dist = e.pos.distanceTo(shipPos);
      const isManual = e.id === this.manualTargetId;
      const isCurrent = e.id === this.lockedTargetId;
      if (dist > 8000) continue;
      _v1.copy(e.pos).sub(shipPos).divideScalar(Math.max(1, dist));
      const dot = _v1.dot(shipFwd);
      // Hysteresis: wider 44° retention cone (0.72) for currently locked ship vs 36° (0.81) to acquire new target
      const minDot = isCurrent ? 0.72 : 0.81;
      if (dot < minDot && !isManual) continue;
      const stickBonus = isManual ? 0.75 : isCurrent ? 0.18 : 0;
      const score = dot - dist * 0.00006 + stickBonus;
      if (score > bestScore) {
        bestScore = score;
        best = { id: e.id, name: e.name, pos: e.pos, vel: e.vel, dist, isPvp: false, pvpSlot: -1 };
      }
    }

    if (this.pvpEnabled) {
      for (let i = 0; i < pvpTargets.length; i++) {
        const p = pvpTargets[i];
        const allyId = `ally:${p.slot}`;
        const dist = p.pos.distanceTo(shipPos);
        const isManual = allyId === this.manualTargetId;
        const isCurrent = allyId === this.lockedTargetId;
        if (dist > 8000) continue;
        _v1.copy(p.pos).sub(shipPos).divideScalar(Math.max(1, dist));
        const dot = _v1.dot(shipFwd);
        const minDot = isCurrent ? 0.72 : 0.82;
        if (dot < minDot && !isManual) continue;
        const stickBonus = isManual ? 0.75 : isCurrent ? 0.18 : 0.06;
        const score = dot - dist * 0.00006 + stickBonus;
        if (score > bestScore) {
          bestScore = score;
          best = { id: allyId, name: p.callsign, pos: p.pos, vel: p.vel, dist, isPvp: true, pvpSlot: p.slot };
        }
      }
    }

    if (!best) {
      this.lockedTargetId = null;
      this.enemyLockIndex = 0;
      this.enemyTargetCount = this.enemies.length + (this.pvpEnabled ? pvpTargets.length : 0);
      this.lockProgress = Math.max(0, this.lockProgress - dt * 2.0);
      return null;
    }

    if (best.id !== this.lockedTargetId) {
      this.lockedTargetId = best.id;
      this.lockProgress = 0;
    }
    this.enemyTargetCount = this.enemies.length + (this.pvpEnabled ? pvpTargets.length : 0);
    if (this.enemyTargetCount > 0) {
      const ids: string[] = [];
      for (let i = 0; i < this.enemies.length; i++) ids.push(this.enemies[i].id);
      if (this.pvpEnabled) {
        for (let i = 0; i < pvpTargets.length; i++) ids.push(`ally:${pvpTargets[i].slot}`);
      }
      ids.sort();
      const idx = ids.indexOf(best.id);
      this.enemyLockIndex = idx >= 0 ? idx + 1 : 0;
    } else {
      this.enemyLockIndex = 0;
    }

    // Missile lock cone with hysteresis (acquire inside 26°, hold out to 30.5°) up to 8 km
    const aimDot = _v1.copy(best.pos).sub(shipPos).normalize().dot(shipFwd);
    const inAcquireCone = aimDot > 0.895 && best.dist < 7600;
    const inHoldCone = aimDot > 0.86 && best.dist < 8000;
    if (this.subsystemEffects.lockBlocked || this.disabledCruiser) {
      this.lockProgress = Math.max(0, this.lockProgress - dt * 3.0);
      return best;
    }
    if (inAcquireCone) {
      const prev = this.lockProgress;
      this.lockProgress = Math.min(
        1,
        this.lockProgress + dt / (this.stats.missileLockSec * this.subsystemEffects.lockTimeMult),
      );
      this.lockBeepTimer -= dt;
      if (prev < 1 && this.lockProgress >= 1) {
        this.audio.playLockBeep(true);
        this.lockBeepTimer = 0.6;
      } else if (this.lockProgress > 0.25 && this.lockProgress < 1 && this.lockBeepTimer <= 0) {
        this.audio.playLockBeep(false);
        this.lockBeepTimer = 0.28;
      }
    } else if (!inHoldCone) {
      this.lockProgress = Math.max(0, this.lockProgress - dt * 1.1);
    }

    return best;
  }



  private updateEnemies(
    dt: number,
    shipPos: THREE.Vector3,
    shipVel: THREE.Vector3,
    shipFwd: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext,
    inHyperspace: boolean,
  ): void {
    let activeShootersThisFrame = 0;
    const aggroDist = (this.threatLevel === 'pirate' ? 1650 : 1020) + this.capitalHull.clearance;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const toPlayer = _v1.copy(shipPos).sub(e.pos);
      const dist = toPlayer.length();

      // Only despawn unengaged aerial patrols when player leaves atmosphere or range (never drop an active fight!)
      if (e.isAerial && !e.aggro && (!planetCtx.inAtmosphere || dist > 8500)) {
        this.disposeEnemy(e);
        this.enemies.splice(i, 1);
        continue;
      }

      // Enemy shield regen + distance-LOD 3D Hex Shield Dome update
      let enemyRegen = false;
      if (e.shieldRegenDelay > 0) {
        e.shieldRegenDelay -= dt;
      } else if (e.shield < e.maxShield) {
        e.shield = Math.min(e.maxShield, e.shield + 5.5 * e.shieldRegenMult * dt);
        enemyRegen = true;
      }
      const qLod = this.qualityMode === 'eco' ? 0.2 : this.dynamicQuality;
      const fullMeshDist = e.isCapital ? 4600 + qLod * 2800 : 2400 + qLod * 1800;
      const showFullMesh = dist <= fullMeshDist;
      e.assembly.group.visible = showFullMesh;

      const shieldLodDist = e.isCapital ? 3800 + qLod * 2400 : 2100 + qLod * 1600;
      if (showFullMesh && dist <= shieldLodDist) {
        e.shieldRig.update(dt, this.elapsed, e.shield / Math.max(1, e.maxShield), enemyRegen);
      } else {
        e.shieldRig.mesh.visible = false;
      }

      // REGLES.md / Prompt 9: un croiseur immobilisé à 0 % est visible mais inattaquable jusqu'à 20 % prop. & réacteur.
      if (this.disabledCruiser) {
        e.aggro = false;
        e.aiPhase = 'patrol';
      } else if (dist < (e.isCapital ? 2600 : aggroDist)) {
        if (!e.aggro) {
          e.aggro = true;
          e.aiPhase = 'attack_pass';
          e.phaseTimer = e.isCapital ? 9.0 : 4.8;
        }
      }
      // Distance alone never ends an active fight — combat stays active until enemies are defeated or the player completes Flee!

      // Fair, readable speeds & turn rates
      const maxSpeed =
        (e.arch === 'dreadnought'
          ? 20
          : e.arch === 'carrier'
            ? 25
            : e.arch === 'destroyer'
              ? 28
              : e.arch === 'cruiser'
                ? 36
                : e.arch === 'frigate'
                  ? 58
                  : e.arch === 'corvette'
                    ? 78
                    : e.arch === 'bomber'
                      ? 88
                      : e.isAerial
                        ? 136
                        : 118) * e.speedMult;
      const desiredDir = _v2;

      // Destroyer & carrier escort wing launches (blocked if hangar part destroyed — Prompt 15/17)
      if (
        (e.arch === 'destroyer' || e.arch === 'carrier') &&
        e.aggro &&
        !(e.destroyerMods?.hangarDisabled ?? false) &&
        !this.disabledCruiser &&
        this.enemies.length < 7
      ) {
        e.destroyerHangarTimer = (e.destroyerHangarTimer ?? 16) - dt;
        if (e.destroyerHangarTimer <= 0) {
          const isCarrierUnit = e.arch === 'carrier';
          e.destroyerHangarTimer = isCarrierUnit ? 18 : 22;
          const launchRng = new DetRng(hashInt(this.systemSeed + Math.round(this.elapsed * 31) + i * 997));
          const escortPos = e.pos.clone().addScaledVector(_right, (i % 2 === 0 ? 1 : -1) * 90);
          const launchArch: EnemyArch =
            isCarrierUnit && Math.round(this.elapsed) % 2 === 0 ? 'bomber' : 'corsair';
          const launched = this.spawnEnemy(escortPos, launchArch, launchRng, shipFwd);
          launched.aggro = true;
          launched.aiState = 'approach';
          launched.aiPhase = 'attack_pass';
          launched.formationSlot = this.enemies.length - 1;
          this.capitalNotice =
            launchArch === 'bomber'
              ? `${e.name} — Bombardier lancé`
              : `${e.name} — Chasseur d’escorte lancé`;
          this.capitalNoticeTimer = 2.6;
        }
      }

      // Prompt 16/17/23: role-based target selection (zero-allocation pooled candidates)
      this.aiTargetScratch.length = 0;
      const playerCand = this.aiTargetPool[0];
      playerCand.id = 'player';
      playerCand.kind =
        this.activePlayerShipClass === 'dreadnought'
          ? 'dreadnought'
          : this.activePlayerShipClass === 'bomber'
            ? 'bomber'
            : this.carrierCapacity > 0
              ? 'cruiser'
              : 'player';
      playerCand.dist = dist;
      playerCand.hpRatio = Math.max(0, this.hull / Math.max(1, this.stats.maxHull));
      playerCand.threatened = e.hitFlash > 0;
      this.aiTargetScratch.push(playerCand);

      if (this.carrierCapacity > 0) {
        let poolIdx = 1;
        for (let fi = 0; fi < MAX_ESCORT_UNITS; fi++) {
          const ef = this.escortFighters[fi];
          if (ef.state === 'docked') continue;
          const allyCand = this.aiTargetPool[poolIdx++];
          allyCand.id = `ally-${fi}`;
          allyCand.kind = ef.isCorvette ? 'corvette' : 'fighter';
          allyCand.dist = ef.pos.distanceTo(e.pos);
          allyCand.hpRatio = 1;
          allyCand.threatened = false;
          this.aiTargetScratch.push(allyCand);
        }
      }
      const chosenTarget = pickAiTargetByRole(e.aiRole, this.aiTargetScratch);
      let activeTargetPos = shipPos;
      if (chosenTarget && chosenTarget.id.charCodeAt(0) === 97 /* 'a' */) {
        const idxAlly = Number(chosenTarget.id.slice(5));
        const ef = this.escortFighters[idxAlly];
        if (ef && ef.state !== 'docked') activeTargetPos = ef.pos;
      }

      if (!e.aggro) {
        e.aiState = 'patrol';
        e.aiPhase = 'patrol';
        e.patrolPhase += dt * 0.28;
        const formOff = computeFormationOffset(
          this.activeFormation,
          e.formationSlot,
          Math.max(1, this.enemies.length),
          e.isCapital
            ? CINEMATIC_COMBAT_ENVELOPE.capitalFormationSpacingM
            : CINEMATIC_COMBAT_ENVELOPE.escortFormationSpacingM,
        );
        const tx = e.patrolAnchor.x + Math.cos(e.patrolPhase) * 165 + formOff.x * 0.45;
        const ty = e.patrolAnchor.y + Math.sin(e.patrolPhase * 1.2) * 38 + formOff.y * 0.45;
        const tz = e.patrolAnchor.z + Math.sin(e.patrolPhase) * 165 + formOff.z * 0.45;
        desiredDir.set(tx - e.pos.x, ty - e.pos.y, tz - e.pos.z).normalize();
      } else {
        const dirToT = _v3.copy(activeTargetPos).sub(e.pos);
        const tDist = Math.max(1, dirToT.length());
        dirToT.divideScalar(tDist);
        const perp = _v4.crossVectors(dirToT, _upAxis);
        if (perp.lengthSq() < 0.01) perp.set(1, 0, 0);
        perp.normalize().multiplyScalar(e.strafeSign);

        const hullClearance = computeHullClearanceDist(dist, e.radius, 14);
        const playerToEnemyDot = -_v3.copy(toPlayer).divideScalar(Math.max(1, dist)).dot(shipFwd);
        e.phaseTimer -= dt;
        const trans = stepTacticalAiState({
          current: e.aiState,
          aggro: e.aggro,
          dist: hullClearance,
          hpRatio: Math.max(0, e.hp / Math.max(1, e.maxHp)),
          shieldRatio: Math.max(0, e.shield / Math.max(1, e.maxShield)),
          phaseTimer: e.phaseTimer,
          tooClose: hullClearance < 68,
          behindPlayer: playerToEnemyDot < -0.25 && hullClearance < 260,
          forceRetreat: Boolean(e.destroyerMods?.forceRetreat),
          isCapital: e.isCapital,
          recentlyHit: e.hitFlash > 0.05,
        });
        if (trans.changed) {
          e.aiState = trans.next;
          e.phaseTimer = trans.durationSec;
          if (trans.next === 'evade') {
            e.strafeSign = -e.strafeSign;
            e.overshootDir
              .copy(shipFwd)
              .addScaledVector(perp, 0.58 * e.strafeSign)
              .addScaledVector(_upAxis, 0.14)
              .normalize();
          }
        }
        e.aiPhase =
          e.aiState === 'attack'
            ? 'attack_pass'
            : e.aiState === 'evade'
              ? 'overshoot'
              : e.aiState === 'retreat'
                ? 'regroup'
                : 'patrol';

        if (e.aiState === 'approach') {
          const formOff = computeFormationOffset(
            this.activeFormation,
            e.formationSlot,
            Math.max(1, this.enemies.length),
            e.isCapital
              ? CINEMATIC_COMBAT_ENVELOPE.capitalFormationSpacingM
              : CINEMATIC_COMBAT_ENVELOPE.escortFormationSpacingM,
          );
          desiredDir
            .set(
              activeTargetPos.x + formOff.x * 0.55 - e.pos.x,
              activeTargetPos.y + formOff.y * 0.55 - e.pos.y,
              activeTargetPos.z + formOff.z * 0.55 - e.pos.z,
            )
            .normalize();
        } else if (e.aiState === 'attack') {
          // Broadside duel orbit at ~120–210 m hull clearance so ships loom dramatically side-by-side
          const sideStandOff = e.radius + (e.isCapital ? 175 : 95);
          const targetPt = _v4
            .copy(activeTargetPos)
            .addScaledVector(shipFwd, e.isCapital ? 45 : 72)
            .addScaledVector(perp, sideStandOff * e.strafeSign);
          desiredDir.copy(targetPt).sub(e.pos).normalize();
        } else if (e.aiState === 'evade') {
          desiredDir.copy(e.overshootDir);
        } else if (e.aiState === 'retreat') {
          desiredDir.copy(toPlayer).negate().normalize().addScaledVector(perp, 0.35).normalize();
        } else {
          desiredDir.copy(dirToT);
        }
      }

      // Planetary aerial ground-clearance & aerodynamic altitude band (engaged units may climb to pursue)
      let localUp = _upAxis;
      if (e.isAerial && planetCtx.center) {
        localUp = _up.copy(e.pos).sub(planetCtx.center).normalize();
        const alt = e.pos.distanceTo(planetCtx.center) - planetCtx.radiusMeters;
        if (alt < 200) {
          desiredDir.addScaledVector(localUp, 1.35).normalize();
        } else if (alt > 1650 && !e.aggro) {
          desiredDir.addScaledVector(localUp, -0.55).normalize();
        }
      }

      // Smooth human-beatable velocity steering (slightly slowed pacing via CAPITAL_COMBAT_PACING)
      const turnRate =
        (e.isCapital ? 0.34 : e.arch === 'corvette' ? 1.1 : e.isAerial ? 1.95 : 1.75) *
        CAPITAL_COMBAT_PACING.enemyTurnMult;
      const pacedMaxSpeed = maxSpeed * CAPITAL_COMBAT_PACING.enemySpeedMult;
      let targetSpeed = e.isCapital
        ? e.aiPhase === 'patrol' ? pacedMaxSpeed * 0.65 : pacedMaxSpeed
        : e.aiPhase === 'overshoot' ? pacedMaxSpeed * 1.12 : e.aiPhase === 'patrol' ? pacedMaxSpeed * 0.55 : pacedMaxSpeed;
      if (e.aggro && !this.fleeActive && dist > 2600) {
        const playerSpeed = shipVel.length();
        const catchupCap = e.isCapital ? Math.max(pacedMaxSpeed * 2.2, 200) : Math.min(720, Math.max(pacedMaxSpeed * 2.4, playerSpeed + 120));
        const catchupT = THREE.MathUtils.clamp((dist - 2600) / 3600, 0, 1);
        targetSpeed = THREE.MathUtils.lerp(targetSpeed, catchupCap, catchupT);
        desiredDir.copy(toPlayer).divideScalar(Math.max(1, dist));
      }
      e.vel.lerp(desiredDir.multiplyScalar(targetSpeed), 1 - Math.exp(-turnRate * dt));
      e.pos.addScaledVector(e.vel, dt);

      if(this.capitalHull.clearance && this.capitalHull.separation(shipPos,e.pos,e.radius+20,this.separation)){
        e.pos.add(this.separation);
      }
      // Keep clear of planet interior
      if (planetCtx.center && planetCtx.radiusMeters > 0) {
        const dCenter = e.pos.distanceTo(planetCtx.center);
        const minR = planetCtx.radiusMeters + (e.isCapital ? 320 : 135);
        if (dCenter < minR) {
          _v4.copy(e.pos).sub(planetCtx.center).normalize();
          e.pos.copy(planetCtx.center).addScaledVector(_v4, minR);
        }
      }

      // Orient procedural ship mesh along flight vector + animate shader thruster plumes!
      if (e.vel.lengthSq() > 1) {
        _v4.copy(e.vel).normalize();
        _mat.lookAt(e.pos, _v3.copy(e.pos).add(_v4), localUp);
        _quat.setFromRotationMatrix(_mat);
        e.quat.slerp(_quat, 1 - Math.exp(-(e.isCapital ? 0.75 : 3.8) * dt));
      }
      e.group.position.copy(e.pos);
      e.group.quaternion.copy(e.quat);

      // Keep cruiser weak-point world positions in sync; cull distant halos & rotations
      if (e.weakPoints.length > 0) {
        const wpHaloDist = 2000 + qLod * 1600;
        const showWpHalos = showFullMesh && dist <= wpHaloDist;
        const spinWp = showFullMesh && dist <= 2400;
        const pulse = 0.88 + 0.20 * Math.sin(this.elapsed * 5.2 + i);
        for (let w = 0; w < e.weakPoints.length; w++) {
          const wp = e.weakPoints[w];
          if (wp.destroyed) continue;
          wp.worldPos.copy(wp.localPos).applyQuaternion(e.quat).add(e.pos);
          wp.mesh.visible = showFullMesh;
          wp.halo.visible = showWpHalos;
          if (showWpHalos) {
            wp.halo.scale.setScalar(wp.radius * 0.56 * pulse);
          }
          if (spinWp) {
            wp.mesh.rotation.y += dt * 1.4;
          }
        }
      }

      const thrusterLodDist = e.isCapital ? 2600 + qLod * 1800 : 1300 + qLod * 1200;
      const thrustNorm = Math.max(0.45, Math.min(1, e.vel.length() / Math.max(1, maxSpeed)));
      if (showFullMesh && dist <= thrusterLodDist) {
        e.assembly.updateThrusters(
          thrustNorm,
          e.aiPhase === 'overshoot' ? 0.55 : 0.16,
          0,
          { forward: thrustNorm, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 },
          this.elapsed + i * 1.3,
        );
      }
      if (e.navSprite) {
        const showNavGlow = e.isCapital || dist > 110;
        e.navSprite.visible = showNavGlow;
        if (showNavGlow) {
          const baseNav = e.navBaseScale ?? 6.2;
          const distSlope = e.isCapital ? 0.020 : 0.026;
          const distBoost = Math.min(145, Math.max(0, dist - 180) * distSlope);
          const pulse = 0.94 + 0.10 * Math.sin(this.elapsed * 9.5 + i * 1.7);
          const navS = (baseNav + distBoost) * (0.88 + 0.22 * thrustNorm) * pulse;
          e.navSprite.scale.set(navS, navS, 1);
        }
      }

      // Articulated 360° rotating turrets on enemy Cruisers & Corvettes!
      if (e.assembly.turretGroups && e.assembly.turretGroups.length > 0 && e.aggro && this.destroyedTimer <= 0) {
        _invShipQuat.copy(e.quat).invert();
        let firedTurrets = 0;
        const turretMaxRange = e.isCapital ? 5200 : 3800;
        for (let tIdx = 0; tIdx < e.assembly.turretGroups.length; tIdx++) {
          const t = e.assembly.turretGroups[tIdx];
          t.cooldown = Math.max(0, t.cooldown - dt);
          _turretTargetLocal.copy(shipPos).sub(e.pos).applyQuaternion(_invShipQuat).sub(t.basePosLocal);
          const tDist = _turretTargetLocal.length();
          if (tDist > 1 && tDist < turretMaxRange) {
            const desiredYaw = Math.atan2(-_turretTargetLocal.x, -_turretTargetLocal.z);
            const horiz = Math.hypot(_turretTargetLocal.x, _turretTargetLocal.z);
            const rawPitch = Math.atan2(_turretTargetLocal.y, Math.max(0.01, horiz));
            const desiredPitch = t.isVentral
              ? Math.max(-1.25, Math.min(0.22, rawPitch))
              : Math.max(-0.22, Math.min(1.25, rawPitch));
            let yawDiff = desiredYaw - t.yaw;
            while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
            while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
            const slew = Math.min(1, dt * (e.isCapital ? 2.6 : 3.4));
            t.yaw += yawDiff * slew;
            t.pitch += (desiredPitch - t.pitch) * slew;
            t.yawPivot.rotation.y = t.yaw;
            t.pitchPivot.rotation.x = t.pitch;

            const turretMaxFireDist = e.isCapital ? 3400 : 2200;
            if (t.cooldown <= 0 && firedTurrets < (e.isCapital ? 4 : 2) && tDist < turretMaxFireDist && Math.abs(yawDiff) < 0.62) {
              firedTurrets += 1;
              // Dense cinematic broadside volleys with split per-bolt damage for fair arcade pacing
              t.cooldown = (e.isCapital ? 1.18 : 1.48) * e.turretFireMult * CAPITAL_COMBAT_PACING.enemyCooldownMult;
              _turretMuzzleWorld.copy(t.basePosLocal).applyQuaternion(e.quat).add(e.pos);
              const boltSpd = 980 * CAPITAL_COMBAT_PACING.enemyBoltSpeedMult;
              _turretDirWorld
                .copy(shipPos)
                .addScaledVector(shipVel, (tDist / boltSpd) * 0.24)
                .sub(_turretMuzzleWorld)
                .normalize();
              this.spawnBolt(
                _turretMuzzleWorld,
                _turretDirWorld,
                boltSpd,
                e.isCapital ? 4.5 : 3.5,
                false,
                e.faction.boltColorHex,
                false,
                e.isCapital ? 1.55 : 1.18,
                'enemy',
                1.65,
                e.vel,
                e.arch,
              );
              // Secondary flanking broadside tracer (cinematic density, zero extra burst damage)
              if (e.isCapital) {
                _v2.copy(_turretDirWorld).addScaledVector(_right, (tIdx % 2 === 0 ? 1 : -1) * 0.09).normalize();
                this.spawnBolt(
                  _turretMuzzleWorld,
                  _v2,
                  boltSpd * 1.06,
                  1.5,
                  false,
                  e.faction.boltColorHex,
                  false,
                  1.1,
                  'enemy',
                  1.85,
                  e.vel,
                  e.arch,
                );
              }
              this.spawnMuzzleFlash(_turretMuzzleWorld, e.isCapital ? 2.4 : 1.5, e.faction.boltColorHex);
            }
          }
        }
      }

      // Fair Close-Quarters Enemy Forward Weapons Firing
      if (!e.isCapital && e.aggro && e.aiPhase === 'attack_pass' && dist > 85 && dist < 2400 && this.destroyedTimer <= 0) {
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0 && activeShootersThisFrame < 4) {
          const enemyFwd = _v4.set(0, 0, -1).applyQuaternion(e.quat);
          const boltSpd = 920 * CAPITAL_COMBAT_PACING.enemyBoltSpeedMult;
          const dirToP = _v3.copy(shipPos).addScaledVector(shipVel, (dist / boltSpd) * 0.42).sub(e.pos).normalize();
          if (enemyFwd.dot(dirToP) > 0.72) {
            activeShootersThisFrame += 1;
            const boltDmg = e.arch === 'frigate' ? 7 : e.arch === 'corvette' ? 6 : e.arch === 'bomber' ? 8 : e.isAerial ? 4 : 4.5;
            this.spawnBolt(e.pos, dirToP, boltSpd, boltDmg, false, e.faction.boltColorHex, false, e.arch === 'frigate' ? 1.35 : 1.08, 'enemy', 1.48, e.vel, e.arch);
            this.audio.playLaser(true);
            e.fireCooldown = (e.arch === 'frigate' ? 0.78 : e.arch === 'corvette' ? 0.96 : e.arch === 'bomber' ? 1.45 : 1.25) * CAPITAL_COMBAT_PACING.enemyCooldownMult;
          } else {
            e.fireCooldown = 0.35;
          }
        }

        if (e.arch === 'corvette' || e.arch === 'bomber') {
          e.missileCooldown -= dt;
          if (e.missileCooldown <= 0 && dist > 450 && dist < 3600) {
            const dirToP = _v3.copy(shipPos).sub(e.pos).normalize();
            const isBomberTorp = e.arch === 'bomber';
            this.spawnMissile(
              e.pos,
              dirToP,
              false,
              'player',
              -1,
              isBomberTorp ? 28 : 17,
              HEAVY_MISSILE_CONFIG.baseSpeed * (isBomberTorp ? 0.92 : 1.0),
              e.vel,
              true,
              e.arch,
            );
            e.missileCooldown = (isBomberTorp ? 11.5 : 14.5) * CAPITAL_COMBAT_PACING.enemyCooldownMult;
          }
        }
      } else if (e.isCapital) {
        const ready = e.aggro && !inHyperspace && this.destroyedTimer <= 0 &&
          dist > 380 && dist < 6500 && !e.destroyerMods?.heavySalvoBlocked;
        if (!ready) {
          if (e.heavyTelegraphTimer) e.missileCooldown = 3;
          e.heavyTelegraphTimer = 0;
          continue;
        }
        if (!e.heavyTelegraphTimer) {
          e.missileCooldown -= dt;
          if (e.missileCooldown <= 0) {
            e.heavyTelegraphTimer = HEAVY_ATTACK_TELEGRAPH_SEC;
            this.spawnMuzzleFlash(e.pos, 9, 0xffaa55);
          }
          continue;
        }
        const previous = e.heavyTelegraphTimer;
        e.heavyTelegraphTimer = Math.max(0, previous - dt);
        // Freeze both endpoints for the last 1.4 seconds. The warning shows the actual firing line.
        if (previous > 1.4 && e.heavyTelegraphTimer <= 1.4) {
          const path = e.railPath ??= new THREE.Line3();
          path.start.copy(e.pos);
          path.end.copy(shipPos).addScaledVector(shipVel, 0.65);
          _v2.copy(path.end).sub(path.start).normalize();
          path.end.addScaledVector(_v2, 350);
          this.spawnCapitalBeam(path.start, path.end, 0xff7138, 1.5, e.heavyTelegraphTimer, 0.03);
        }
        if (e.heavyTelegraphTimer > 0) continue;
        e.missileCooldown = 11.5 * e.turretFireMult * CAPITAL_COMBAT_PACING.enemyCooldownMult;
        const path = e.railPath;
        if (!path) continue;
        const dirToP = _v3.copy(shipPos).sub(e.pos).normalize();
        this.spawnMissile(e.pos, dirToP, false, 'player', -1, HEAVY_MISSILE_CONFIG.damage,
          HEAVY_MISSILE_CONFIG.baseSpeed, e.vel, true, e.arch);
        this.spawnCapitalBeam(path.start, path.end, e.faction.boltColorHex, 4.2, 0, 0.32);
        const closest = path.closestPointToPoint(shipPos, true, _v2);
        const largeHull = this.activePlayerShipClass === 'cruiser' || this.activePlayerShipClass === 'carrier' ||
          this.activePlayerShipClass === 'destroyer' || this.activePlayerShipClass === 'dreadnought';
        const hit = this.capitalHull.clearance ? this.capitalHull.crosses(shipPos,path.start,path.end)
          : closest.distanceToSquared(shipPos) <= (largeHull ? 32 : 12) ** 2;
        if (hit) {
          const braced = largeHull && this.shield > 0 && shipVel.lengthSq() < 65 ** 2;
          this.capitalNotice = braced ? 'Blindage stabilisé • impact réduit' : 'Impact du canon lourd';
          this.spawnExplosion(shipPos, 14, 0xffad6a, false);
          this.damagePlayer(HEAVY_MISSILE_CONFIG.damage * (braced ? 0.45 : 0.85), shipPos,
            _v3.copy(path.start).sub(shipPos).normalize(), e.arch);
        } else {
          if (!largeHull) this.weaponHeat = Math.max(0, this.weaponHeat - 0.28);
          this.capitalNotice = largeHull ? 'Canon lourd esquivé' : 'Esquive • refroidissement accéléré';
        }
        this.capitalNoticeTimer = 2.6;
      }
    }
  }

  private updateCapitalBeams(dt: number): void {
    for (let i = 0; i < MAX_BEAMS; i++) {
      const b = this.beams[i];
      if (!b.active) continue;
      b.age += dt;
      const total = b.chargeDur + b.activeDur + b.fadeDur;
      if (b.age >= total) {
        b.active = false;
        continue;
      }
      b.beamFireAccum += dt;
      if (b.age >= b.chargeDur && b.age < b.chargeDur + b.activeDur && b.beamFireAccum >= 0.08) {
        b.beamFireAccum = 0;
        this.spawnFireParticle(
          b.end,
          _v4.set((hashToUnit(Math.round(this.elapsed * 97 + i * 17)) - 0.5) * 28, 8, (hashToUnit(Math.round(this.elapsed * 53 + i * 29)) - 0.5) * 28),
          5.5,
          12.0,
          0xffffff,
          b.color.getHex(),
          0.22,
          0.85,
          3.4,
        );
      }
    }
  }

  private updateBackgroundSwarm(dt: number, shipPos: THREE.Vector3): void {
    const wantSwarm = this.qualityMode !== 'eco' && this.enemies.length > 0;
    const targetFade = wantSwarm ? 1.0 : 0.0;
    this.swarmFade = THREE.MathUtils.damp(this.swarmFade, targetFade, 2.4, dt);
    const visible = this.qualityMode !== 'eco' && this.swarmFade > 0.02;
    this.swarmInst.visible = visible;
    this.swarmTrailInst.visible = visible;
    if (!visible) return;

    // Anchor decorative swarm smoothly between player and enemy battleline center
    let cx = shipPos.x;
    let cy = shipPos.y;
    let cz = shipPos.z;
    if (this.enemies.length > 0) {
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let i = 0; i < this.enemies.length; i++) {
        sx += this.enemies[i].pos.x;
        sy += this.enemies[i].pos.y;
        sz += this.enemies[i].pos.z;
      }
      const inv = 1 / this.enemies.length;
      cx = THREE.MathUtils.lerp(shipPos.x, sx * inv, 0.58);
      cy = THREE.MathUtils.lerp(shipPos.y, sy * inv, 0.58);
      cz = THREE.MathUtils.lerp(shipPos.z, sz * inv, 0.58);
    }
    this.swarmCenter.x = THREE.MathUtils.damp(this.swarmCenter.x, cx, 3.0, dt);
    this.swarmCenter.y = THREE.MathUtils.damp(this.swarmCenter.y, cy, 3.0, dt);
    this.swarmCenter.z = THREE.MathUtils.damp(this.swarmCenter.z, cz, 3.0, dt);

    for (let i = 0; i < MAX_SWARM_CRAFT; i++) {
      const s = this.swarmCraft[i];
      s.prevPos.copy(s.pos);
      const t = this.elapsed * s.speed + s.phase;
      s.pos.set(
        this.swarmCenter.x + Math.sin(t) * s.radiusX * s.side,
        this.swarmCenter.y + Math.sin(t * 1.7 + s.orbitIdx) * s.radiusY,
        this.swarmCenter.z + Math.cos(t * 0.88) * s.radiusZ,
      );
      _v4.copy(s.pos).sub(s.prevPos);
      if (_v4.lengthSq() > 0.001) {
        _v4.normalize();
        _quat.setFromUnitVectors(_v3.set(0, 0, -1), _v4);
        s.quat.slerp(_quat, 1 - Math.exp(-8.0 * dt));
      }
    }
  }

  private segHitsSphere(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    radius: number,
  ): boolean {
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const lenSq = abx * abx + aby * aby + abz * abz;
    let t = 0;
    if (lenSq > 1e-6) {
      t = ((cx - ax) * abx + (cy - ay) * aby + (cz - az) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const dx = ax + abx * t - cx;
    const dy = ay + aby * t - cy;
    const dz = az + abz * t - cz;
    return dx * dx + dy * dy + dz * dz <= radius * radius;
  }

  private updateBolts(
    dt: number,
    shipPos: THREE.Vector3,
    shipVel: THREE.Vector3,
    pvpTargets: PvpTargetProxy[],
  ): void {
    const shipSpeed = shipVel.length();
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        continue;
      }

      // Anti-overtake guarantee for player projectiles even if pilot keeps accelerating hard after firing
      if (b.fromPlayer) {
        const relAlongDir =
          (b.vel.x - shipVel.x) * b.dir.x +
          (b.vel.y - shipVel.y) * b.dir.y +
          (b.vel.z - shipVel.z) * b.dir.z;
        const minLead = Math.max(1250, shipSpeed * 0.25 + 900);
        if (relAlongDir < minLead) {
          b.vel.addScaledVector(b.dir, minLead - relAlongDir);
        }
      }

      b.prevPos.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);

      // Grow from the muzzle, never project a full-length streak back through the pilot.
      const reach = b.kind === 'heavy' ? 79 : b.kind === 'burst' ? 33 : b.kind === 'enemy' ? 48 : 64;
      b.launchAge += dt;
      const travel = b.launchSpeed * b.launchAge;
      b.trailLength = Math.min(reach * b.lengthScale, travel);

      if (b.isPvpVisual) continue;

      if (b.fromPlayer) {
        // Intercept incoming enemy heavy missiles mid-flight (Prompt 14)
        let intercepted = false;
        for (let mIdx = 0; mIdx < MAX_MISSILES; mIdx++) {
          const m = this.missiles[mIdx];
          if (!m.active || m.fromPlayer || !m.isHeavy) continue;
          if (
            this.segHitsSphere(
              b.prevPos.x,
              b.prevPos.y,
              b.prevPos.z,
              b.pos.x,
              b.pos.y,
              b.pos.z,
              m.pos.x,
              m.pos.y,
              m.pos.z,
              HEAVY_MISSILE_CONFIG.interceptRadiusM,
            )
          ) {
            const res = applyMissileInterceptDamage(m.hp, b.damage);
            m.hp = res.hp;
            this.spawnWeaponImpact(b.kind, b.pos, b.dir, false);
            if (res.destroyed) {
              m.active = false;
              this.turretInterceptsCount += 1;
              this.spawnExplosion(m.pos, 7.5, 0xfbbf24, false);
              this.capitalNotice = 'Missile lourd intercepté';
              this.capitalNoticeTimer = 2.4;
            }
            intercepted = true;
            break;
          }
        }
        if (intercepted) {
          b.active = false;
          continue;
        }
        // Swept segment collision check against enemies (zero tunneling at ultra-high speed!)
        let hit = false;
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          // Check intact Cruiser weak points FIRST so shots aimed at glowing cores deal bonus critical damage!
          if (e.weakPoints.length > 0) {
            for (let w = 0; w < e.weakPoints.length; w++) {
              const wp = e.weakPoints[w];
              if (wp.destroyed) continue;
              if (
                this.segHitsSphere(
                  b.prevPos.x,
                  b.prevPos.y,
                  b.prevPos.z,
                  b.pos.x,
                  b.pos.y,
                  b.pos.z,
                  wp.worldPos.x,
                  wp.worldPos.y,
                  wp.worldPos.z,
                  wp.radius + (b.kind === 'heavy' ? 13 : 9),
                )
              ) {
                this.spawnWeaponImpact('heavy', b.pos, b.dir, false);
                this.damageWeakPoint(j, w, b.damage * 1.4, b.pos);
                hit = true;
                break;
              }
            }
            if (hit) break;
          }
          const hitR = e.radius + (b.kind === 'heavy' ? 14.5 : 11.5);
          if (
            this.segHitsSphere(
              b.prevPos.x,
              b.prevPos.y,
              b.prevPos.z,
              b.pos.x,
              b.pos.y,
              b.pos.z,
              e.pos.x,
              e.pos.y,
              e.pos.z,
              hitR,
            )
          ) {
            const onShield = e.shield > 0;
            this.spawnWeaponImpact(b.kind, b.pos, b.dir, onShield);
            this.damageEnemy(j, b.damage, b.pos);
            hit = true;
            break;
          }
        }
        if (hit) {
          b.active = false;
          continue;
        }
        // Check PvP pilot hits (strictly when PvP is enabled)
        if (this.pvpEnabled) {
          for (let j = 0; j < pvpTargets.length; j++) {
            const p = pvpTargets[j];
            if (
              this.segHitsSphere(
                b.prevPos.x,
                b.prevPos.y,
                b.prevPos.z,
                b.pos.x,
                b.pos.y,
                b.pos.z,
                p.pos.x,
                p.pos.y,
                p.pos.z,
                p.radius + 12,
              )
            ) {
              this.spawnWeaponImpact(b.kind, b.pos, b.dir, true);
              this.hitMarkerAlpha = 1.0;
              this.audio.playHit(true, false);
              this.callbacks.onPvpHitDealt(p.slot, Math.round(b.damage));
              b.active = false;
              hit = true;
              break;
            }
          }
          if (hit) continue;
        }
        // Bolts spark off solid asteroids & wrecks with weapon-matched impacts
        for (let j = 0; j < this.asteroids.length; j++) {
          const a = this.asteroids[j];
          if (
            this.segHitsSphere(
              b.prevPos.x,
              b.prevPos.y,
              b.prevPos.z,
              b.pos.x,
              b.pos.y,
              b.pos.z,
              a.pos.x,
              a.pos.y,
              a.pos.z,
              a.radius + 4,
            )
          ) {
            this.spawnWeaponImpact(b.kind, b.pos, b.dir, false);
            b.active = false;
            hit = true;
            break;
          }
        }
        if (hit) continue;
        for (let j = 0; j < this.wrecks.length; j++) {
          const w = this.wrecks[j];
          if (
            this.segHitsSphere(
              b.prevPos.x,
              b.prevPos.y,
              b.prevPos.z,
              b.pos.x,
              b.pos.y,
              b.pos.z,
              w.pos.x,
              w.pos.y,
              w.pos.z,
              w.radius + 3,
            )
          ) {
            this.spawnWeaponImpact(b.kind, b.pos, b.dir, false);
            b.active = false;
            break;
          }
        }
      } else {
        // Enemy bolt vs player ship (swept check, passes exact impact direction for 3D hex shield ripple)
        if (
          this.capitalHull.clearance ? this.capitalHull.crosses(shipPos,b.prevPos,b.pos) :
          this.segHitsSphere(
            b.prevPos.x,
            b.prevPos.y,
            b.prevPos.z,
            b.pos.x,
            b.pos.y,
            b.pos.z,
            shipPos.x,
            shipPos.y,
            shipPos.z,
            13.5,
          )
        ) {
          this.spawnWeaponImpact('enemy', b.pos, b.dir, this.shield > 0);
          const hitDir = _v4.copy(b.pos).sub(shipPos);
          if (hitDir.lengthSq() < 0.01) hitDir.copy(b.dir).negate();
          this.damagePlayer(b.damage, shipPos, hitDir, b.attackerArch);
          b.active = false;
        }
      }
    }
  }

  private updateMissiles(
    dt: number,
    shipPos: THREE.Vector3,
    shipVel: THREE.Vector3,
    pvpTargets: PvpTargetProxy[],
  ): void {
    // Prompt 23: rebuild O(1) id lookup map once per tick instead of scanning enemies per missile
    this.enemyByIdMap.clear();
    for (let j = 0; j < this.enemies.length; j++) {
      this.enemyByIdMap.set(this.enemies[j].id, this.enemies[j]);
    }
    const acquireRangeSq = 900 * 900;
    const shipSpeed = shipVel.length();
    for (let i = 0; i < MAX_MISSILES; i++) {
      const m = this.missiles[i];
      if (!m.active) continue;
      m.life -= dt;
      if (m.life <= 0) {
        m.active = false;
        continue;
      }

      // Resolve homing target position
      let targetPos: THREE.Vector3 | null = null;
      if (!m.fromPlayer) {
        targetPos = shipPos;
      } else if (m.pvpTargetSlot >= 0 && this.pvpEnabled) {
        const p = pvpTargets.find((t) => t.slot === m.pvpTargetSlot);
        if (p) targetPos = p.pos;
      } else if (m.targetId) {
        const e = this.enemyByIdMap.get(m.targetId);
        if (e) targetPos = e.pos;
      } else {
        // Auto-acquire nearest enemy ahead using squared distance (avoids Math.sqrt)
        let bestDSq = acquireRangeSq;
        for (let j = 0; j < this.enemies.length; j++) {
          const en = this.enemies[j];
          const dSq = en.pos.distanceToSquared(m.pos);
          if (dSq < bestDSq) {
            bestDSq = dSq;
            m.targetId = en.id;
            targetPos = en.pos;
          }
        }
      }

      // Player missiles accelerate cleanly; enemy missiles turn gently enough to evade/intercept
      const desiredSpeed = m.fromPlayer
        ? Math.max(m.speed, shipSpeed + 850)
        : Math.max(m.speed, 300 * CAPITAL_COMBAT_PACING.missileSpeedMult);
      m.speed = THREE.MathUtils.damp(m.speed, desiredSpeed, 2.8, dt);

      if (targetPos) {
        _v1.copy(targetPos).sub(m.pos).normalize();
        const curDir = _v2.copy(m.vel).normalize();
        const turnGain = m.fromPlayer ? 7.2 : 3.6 * CAPITAL_COMBAT_PACING.missileTurnMult;
        curDir.lerp(_v1, 1 - Math.exp(-turnGain * dt)).normalize();
        m.vel.copy(curDir).multiplyScalar(m.speed);
      } else {
        const curDir = _v2.copy(m.vel).normalize();
        m.vel.copy(curDir).multiplyScalar(m.speed);
      }

      const prevX = m.pos.x;
      const prevY = m.pos.y;
      const prevZ = m.pos.z;
      m.pos.addScaledVector(m.vel, dt);

      // Dense golden ion exhaust + billowing smoke contrail behind every missile
      m.trailAccum += dt;
      if (m.trailAccum >= (this.qualityMode === 'eco' ? 0.065 : 0.032)) {
        m.trailAccum = 0;
        _v3.copy(m.vel).multiplyScalar(-0.04);
        this.spawnTrailPuff(
          m.pos,
          _v3,
          m.fromPlayer ? 1.9 : 1.45,
          m.fromPlayer ? 0xfbbf24 : 0xf43f5e,
          0.66,
        );
      }

      if (m.fromPlayer) {
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (e.weakPoints.length > 0) {
            let hitWp = false;
            for (let w = 0; w < e.weakPoints.length; w++) {
              const wp = e.weakPoints[w];
              if (wp.destroyed) continue;
              if (
                this.segHitsSphere(
                  prevX,
                  prevY,
                  prevZ,
                  m.pos.x,
                  m.pos.y,
                  m.pos.z,
                  wp.worldPos.x,
                  wp.worldPos.y,
                  wp.worldPos.z,
                  wp.radius + 16,
                )
              ) {
                this.spawnExplosion(m.pos, 38, 0xfbbf24, true);
                this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.85);
                this.damageWeakPoint(j, w, m.damage * 1.35, m.pos);
                m.active = false;
                hitWp = true;
                break;
              }
            }
            if (hitWp) break;
          }
          if (
            this.segHitsSphere(prevX, prevY, prevZ, m.pos.x, m.pos.y, m.pos.z, e.pos.x, e.pos.y, e.pos.z, e.radius + 18)
          ) {
            this.spawnExplosion(m.pos, 32, 0xfbbf24, true);
            this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.82);
            this.damageEnemy(j, m.damage, m.pos);
            m.active = false;
            break;
          }
        }
        if (m.active && m.pvpTargetSlot >= 0 && this.pvpEnabled) {
          const p = pvpTargets.find((t) => t.slot === m.pvpTargetSlot);
          if (
            p &&
            this.segHitsSphere(prevX, prevY, prevZ, m.pos.x, m.pos.y, m.pos.z, p.pos.x, p.pos.y, p.pos.z, p.radius + 18)
          ) {
            this.spawnExplosion(m.pos, 32, 0xc084fc, true);
            this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.72);
            this.hitMarkerAlpha = 1.0;
            this.callbacks.onPvpHitDealt(p.slot, Math.round(m.damage));
            m.active = false;
          }
        }
      } else {
        if (
          this.capitalHull.clearance ?
            this.capitalHull.crosses(shipPos,this.previousMissile.set(prevX,prevY,prevZ),m.pos) :
            this.segHitsSphere(prevX, prevY, prevZ, m.pos.x, m.pos.y, m.pos.z, shipPos.x, shipPos.y, shipPos.z, 16)
        ) {
          this.spawnExplosion(m.pos, 24, 0xef4444, true);
          this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.95);
          const hitDir = _v4.copy(m.pos).sub(shipPos);
          this.damagePlayer(m.damage, shipPos, hitDir, m.attackerArch);
          m.active = false;
        }
      }
    }
  }

  private updateLootPods(dt: number, shipPos: THREE.Vector3, _tractorActive: boolean): void {
    // Passive magnetic pickup range scales with the Aimant & Soute upgrade branch
    const pullRange = Math.max(195, this.stats.tractorRange * 0.65);
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      const p = this.lootPods[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }

      // Gentle space drag
      p.vel.multiplyScalar(Math.exp(-0.9 * dt));

      const dist = p.pos.distanceTo(shipPos);
      if (dist < pullRange) {
        _v1.copy(shipPos).sub(p.pos).divideScalar(Math.max(1, dist));
        const pullSpeed = dist < 110 ? 190 : 120;
        p.vel.lerp(_v1.multiplyScalar(pullSpeed), 1 - Math.exp(-5.0 * dt));
      }

      p.pos.addScaledVector(p.vel, dt);

      if (dist <= 30) {
        p.active = false;
        const rare = (p.gain.quantique ?? 0) > 0 || p.isSalvageBeacon;
        this.audio.playLootPickup(rare);
        if (p.source === 'kill' && this.isInCombat()) {
          for (let kIdx = 0; kIdx < RESOURCE_ORDER.length; kIdx++) {
            const rk = RESOURCE_ORDER[kIdx];
            const amt = Math.max(0, Math.round(p.gain[rk] ?? 0));
            if (amt > 0) this.combatLootEarned[rk] += amt;
          }
        }
        this.callbacks.onLootCollected(p.gain, p.source);
        const summary = formatLootSummary(p.gain);
        if (summary) {
          this.recentLootText = p.isSalvageBeacon ? `Soute récupérée · ${summary}` : summary;
          this.recentLootAge = 0;
        }
      }
    }
  }

  private updateExplosions(dt: number): void {
    for (let i = 0; i < MAX_MUZZLES; i++) {
      const mf = this.muzzles[i];
      if (!mf.active) continue;
      mf.age += dt;
      if (mf.age >= mf.duration) mf.active = false;
    }
    for (let i = 0; i < MAX_FIRE_PARTICLES; i++) {
      const p = this.fireParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
    }
    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      const p = this.smokeParticles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      p.pos.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
    }
    for (let i = 0; i < MAX_SHARDS; i++) {
      const s = this.shards[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        continue;
      }
      s.pos.addScaledVector(s.vel, dt);
      s.vel.multiplyScalar(Math.exp(-0.55 * dt));
      s.rot.addScaledVector(s.rotVel, dt);
    }
    // Step pre-allocated chain explosion queue (Prompt 15 / 16 — zero allocation)
    for (let i = 0; i < this.pendingExplosions.length; i++) {
      const slot = this.pendingExplosions[i];
      if (!slot.active) continue;
      slot.timer -= dt;
      if (slot.timer <= 0) {
        slot.active = false;
        this.spawnExplosion(slot.pos, slot.scale, slot.colorHex, slot.large);
        this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, slot.shake);
      }
    }
    // Step recycled dynamic explosion flash PointLights
    for (let i = 0; i < this.explosionLights.length; i++) {
      const el = this.explosionLights[i];
      if (!el.active) continue;
      el.age += dt;
      if (el.age >= el.duration) {
        el.active = false;
        el.light.intensity = 0;
        continue;
      }
      const k = 1 - el.age / el.duration;
      el.light.intensity = el.peakIntensity * k * k;
    }
  }

  private syncPoolInstances(): void {
    this.trails.begin(this.fireMat.uniforms.uFocalPx.value);
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      const heavy = b.kind === 'heavy';
      const radius = b.caliber * (heavy ? 3.8 : b.kind === 'burst' ? 1.85 : 2.45);
      // A brief, thin exposure runs back to the muzzle, even on a slow first frame.
      // Its length uses relative speed so the streak never starts behind the ship.
      if (b.fromPlayer && !b.isPvpVisual && b.launchAge < 0.155 && b.launchSpeed < 9000) {
        const fade = 1 - THREE.MathUtils.smoothstep(b.launchAge, 0.045, 0.155);
        this.trails.add(b.pos, b.dir, b.launchSpeed * b.launchAge,
          heavy ? 2.7 : 1.65, b.color, 0.72 * fade);
      }
      this.trails.add(b.pos, b.dir, b.trailLength, radius, b.color, heavy ? 1 : 0.88);
    }

    // Dual-layer Capital Railgun/Laser Beams
    for (let i = 0; i < MAX_BEAMS; i++) {
      const b = this.beams[i];
      if (!b.active) {
        _mat.makeScale(0, 0, 0);
        this.beamCoreInst.setMatrixAt(i, _mat);
        this.beamHaloInst.setMatrixAt(i, _mat);
      } else {
        let env = 0;
        if (b.age < b.chargeDur) {
          env = 0.18 + 0.18 * Math.sin((b.age / Math.max(0.01, b.chargeDur)) * Math.PI * 10);
        } else if (b.age < b.chargeDur + b.activeDur) {
          env = 1.0 + 0.16 * Math.sin(this.elapsed * 42 + i);
        } else {
          const ft = (b.age - b.chargeDur - b.activeDur) / Math.max(0.01, b.fadeDur);
          env = Math.max(0, 1 - ft * ft);
        }
        _v1.copy(b.end).sub(b.start);
        const span = Math.max(1, _v1.length());
        _v1.divideScalar(span);
        _v2.copy(b.start).addScaledVector(_v1, span * 0.5);
        _quat.setFromUnitVectors(_v4.set(0, 0, -1), _v1);

        const cw = Math.max(0.15, b.width * env);
        _scale.set(cw, cw, span);
        _mat.compose(_v2, _quat, _scale);
        this.beamCoreInst.setMatrixAt(i, _mat);
        _color.setRGB(1.4, 1.4, 1.45).multiplyScalar(Math.min(1.4, env + 0.2));
        this.beamCoreInst.setColorAt(i, _color);

        const hw = Math.max(0.3, b.width * 2.35 * env);
        _scale.set(hw, hw, span);
        _mat.compose(_v2, _quat, _scale);
        this.beamHaloInst.setMatrixAt(i, _mat);
        _color.copy(b.color).multiplyScalar(env * 1.9);
        this.beamHaloInst.setColorAt(i, _color);
      }
    }
    this.beamCoreInst.instanceMatrix.needsUpdate = true;
    if (this.beamCoreInst.instanceColor) this.beamCoreInst.instanceColor.needsUpdate = true;
    this.beamHaloInst.instanceMatrix.needsUpdate = true;
    if (this.beamHaloInst.instanceColor) this.beamHaloInst.instanceColor.needsUpdate = true;

    // Decorative background fighter swarm + bright ion trails (zero draw cost when hidden in eco mode)
    if (this.swarmInst.visible) {
      const fSc = this.swarmFade;
      for (let i = 0; i < MAX_SWARM_CRAFT; i++) {
        const s = this.swarmCraft[i];
        _scale.setScalar(fSc);
        _mat.compose(s.pos, s.quat, _scale);
        this.swarmInst.setMatrixAt(i, _mat);
        this.swarmTrailInst.setMatrixAt(i, _mat);
        _color.setHex(s.isFriendly ? 0x38bdf8 : 0xf97316).multiplyScalar(1.35 * fSc);
        this.swarmTrailInst.setColorAt(i, _color);
      }
      this.swarmInst.instanceMatrix.needsUpdate = true;
      this.swarmTrailInst.instanceMatrix.needsUpdate = true;
      if (this.swarmTrailInst.instanceColor) this.swarmTrailInst.instanceColor.needsUpdate = true;
    }

    // Muzzle flashes
    for (let i = 0; i < MAX_MUZZLES; i++) {
      const mf = this.muzzles[i];
      if (!mf.active) {
        _mat.makeScale(0, 0, 0);
        this.muzzleInst.setMatrixAt(i, _mat);
      } else {
        const t = mf.age / mf.duration;
        const sc = mf.scale * (1.25 - t * 0.95);
        _quat.setFromAxisAngle(_upAxis, i * 1.1 + this.elapsed * 18);
        _scale.set(sc, sc, sc * 1.35);
        _mat.compose(mf.pos, _quat, _scale);
        this.muzzleInst.setMatrixAt(i, _mat);
        _color.copy(mf.color).multiplyScalar(1.08 * (1 - t));
        this.muzzleInst.setColorAt(i, _color);
      }
    }
    this.muzzleInst.instanceMatrix.needsUpdate = true;
    if (this.muzzleInst.instanceColor) this.muzzleInst.instanceColor.needsUpdate = true;

    // Heavy Guided Missiles + blazing tail flares
    for (let i = 0; i < MAX_MISSILES; i++) {
      const m = this.missiles[i];
      if (!m.active) {
        _mat.makeScale(0, 0, 0);
        this.missileInst.setMatrixAt(i, _mat);
        this.missileGlowInst.setMatrixAt(i, _mat);
      } else {
        _v1.copy(m.vel).normalize();
        _quat.setFromUnitVectors(_v4.set(0, 0, -1), _v1);
        _scale.set(1.45, 1.45, 1.45);
        _mat.compose(m.pos, _quat, _scale);
        this.missileInst.setMatrixAt(i, _mat);
        _color.setHex(m.fromPlayer ? 0x7dd3fc : 0xfb7185);
        this.missileInst.setColorAt(i, _color);

        // Glowing engine flare at tail
        _v2.copy(m.pos).addScaledVector(_v1, -5.2);
        const pulse = 1.1 + 0.35 * Math.sin(this.elapsed * 42 + i);
        _scale.set(pulse, pulse, pulse * 1.9);
        _mat.compose(_v2, _quat, _scale);
        this.missileGlowInst.setMatrixAt(i, _mat);
        _color.setHex(m.fromPlayer ? 0xfbbf24 : 0xf43f5e).multiplyScalar(1.85);
        this.trails.add(_v2, _v1, m.isHeavy ? 46 : 27, m.isHeavy ? 4.2 : 2.6, _color, 0.84);
        this.missileGlowInst.setColorAt(i, _color);
      }
    }
    this.missileInst.instanceMatrix.needsUpdate = true;
    if (this.missileInst.instanceColor) this.missileInst.instanceColor.needsUpdate = true;
    this.missileGlowInst.instanceMatrix.needsUpdate = true;
    if (this.missileGlowInst.instanceColor) this.missileGlowInst.instanceColor.needsUpdate = true;

    // Loot pods
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      const p = this.lootPods[i];
      if (!p.active) {
        _mat.makeScale(0, 0, 0);
        this.lootInst.setMatrixAt(i, _mat);
      } else {
        const s = p.isSalvageBeacon ? 2.6 + 0.45 * Math.sin(this.elapsed * 6) : 1.0 + 0.12 * Math.sin(this.elapsed * 5 + i);
        _quat.setFromAxisAngle(_upAxis, this.elapsed * 2.2 + i);
        _scale.set(s, s, s);
        _mat.compose(p.pos, _quat, _scale);
        this.lootInst.setMatrixAt(i, _mat);
        _color.setHex(p.isSalvageBeacon ? 0xfbbf24 : RES_COLORS[p.primaryResource]);
        this.lootInst.setColorAt(i, _color);
      }
    }
    this.lootInst.instanceMatrix.needsUpdate = true;
    if (this.lootInst.instanceColor) this.lootInst.instanceColor.needsUpdate = true;

    // Tumbling 3D explosion shards (cool from glowing ember to dark metal & shrink out cleanly)
    for (let i = 0; i < MAX_SHARDS; i++) {
      const s = this.shards[i];
      if (!s.active) {
        _mat.makeScale(0, 0, 0);
        this.shardInst.setMatrixAt(i, _mat);
      } else {
        const t = Math.min(1, s.age / s.duration);
        const fadeScale = t > 0.65 ? 1 - (t - 0.65) / 0.35 : 1.0;
        _euler.set(s.rot.x, s.rot.y, s.rot.z);
        _quat.setFromEuler(_euler);
        _scale.copy(s.scale).multiplyScalar(fadeScale);
        _mat.compose(s.pos, _quat, _scale);
        this.shardInst.setMatrixAt(i, _mat);
        const coolT = Math.min(1, t * 2.1);
        _color.copy(s.hotColor).lerp(s.coolColor, coolT);
        if (t < 0.32) {
          _color.multiplyScalar(1.35 - t * 1.1);
        }
        this.shardInst.setColorAt(i, _color);
      }
    }
    this.shardInst.instanceMatrix.needsUpdate = true;
    if (this.shardInst.instanceColor) this.shardInst.instanceColor.needsUpdate = true;

    // Upload soft additive fire/spark particle attributes
    let emberBudget = this.qualityMode === 'eco' ? 12 : Math.round(32 + this.dynamicQuality * 96);
    let fireCount = 0;
    for (let i = 0; i < MAX_FIRE_PARTICLES; i++) {
      const p = this.fireParticles[i];
      if (!p.active) continue;
      {
        const slot = fireCount++;
        const i3 = slot * 3;
        const t = Math.min(1, p.age / p.duration);
        this.fireBurstArr[i3] = p.effect === 'flash' ? 1 : p.effect === 'plume' ? 2 : p.effect === 'spark' ? 3 : 0;
        this.fireBurstArr[i3 + 1] = t;
        this.fireBurstArr[i3 + 2] = (i * 0.618034) % 1;
        if (p.effect === 'spark' && emberBudget > 0 && t < 0.74) {
          this.trails.add(p.pos, p.vel, Math.min(0.095, p.age * 0.76), 1.42, p.color, (0.74 - t) * 0.82);
          emberBudget--;
        }
        this.firePosArr[i3] = p.pos.x;
        this.firePosArr[i3 + 1] = p.pos.y;
        this.firePosArr[i3 + 2] = p.pos.z;
        this.fireSizeArr[slot] = p.startSize + (p.endSize - p.startSize) * Math.pow(t, 0.65);
        this.fireAlphaArr[slot] = p.alpha * Math.pow(1 - t, 1.45);
        _color.copy(p.color).lerp(p.endColor, t);
        this.fireColorArr[i3] = _color.r;
        this.fireColorArr[i3 + 1] = _color.g;
        this.fireColorArr[i3 + 2] = _color.b;
      }
    }
    this.trails.end();
    this.fireGeo.setDrawRange(0, fireCount);
    this.firePoints.visible = fireCount > 0;
    if (fireCount) {
      for (const name in this.fireGeo.attributes) {
        const attr = this.fireGeo.attributes[name] as THREE.BufferAttribute;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, fireCount * attr.itemSize);
        attr.needsUpdate = true;
      }
    }

    // Upload billowing translucent smoke particle attributes
    for (let i = 0; i < MAX_SMOKE_PARTICLES; i++) {
      const p = this.smokeParticles[i];
      const i3 = i * 3;
      if (!p.active) {
        this.smokeSizeArr[i] = 0;
        this.smokeAlphaArr[i] = 0;
      } else {
        const t = Math.min(1, p.age / p.duration);
        this.smokePosArr[i3] = p.pos.x;
        this.smokePosArr[i3 + 1] = p.pos.y;
        this.smokePosArr[i3 + 2] = p.pos.z;
        this.smokeSizeArr[i] = p.startSize + (p.endSize - p.startSize) * Math.pow(t, 0.55);
        const fadeIn = Math.min(1, t * 5.0);
        const fadeOut = Math.pow(1 - t, 1.65);
        this.smokeAlphaArr[i] = p.alpha * fadeIn * fadeOut;
        _color.copy(p.color).lerp(p.endColor, t);
        this.smokeColorArr[i3] = _color.r;
        this.smokeColorArr[i3 + 1] = _color.g;
        this.smokeColorArr[i3 + 2] = _color.b;
      }
    }
    (this.smokeGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (this.smokeGeo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
  }

  private projectToScreen(
    worldPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    shipPos?: THREE.Vector3,
    shipFwd?: THREE.Vector3,
  ): { onScreen: boolean; sx: number; sy: number; ex: number; ey: number; angleDeg: number } {
    _proj.copy(worldPos).project(camera);
    const inFrontOfCam = _proj.z >= -1 && _proj.z <= 1;
    const sx = (_proj.x * 0.5 + 0.5) * 100;
    const sy = (-_proj.y * 0.5 + 0.5) * 100;

    let behindOrOverShip = false;
    if (shipPos && shipFwd) {
      _toTarget.copy(worldPos).sub(shipPos);
      const tDist = _toTarget.length();
      const fwdDot = tDist > 1e-4 ? _toTarget.dot(shipFwd) / tDist : 0;
      if (fwdDot <= 0.03) {
        behindOrOverShip = true;
      } else if (tDist < 95 && fwdDot < 0.35 && inFrontOfCam) {
        _projShip.copy(shipPos).project(camera);
        if (_projShip.z >= -1 && _projShip.z <= 1) {
          const shipSx = (_projShip.x * 0.5 + 0.5) * 100;
          const shipSy = (-_projShip.y * 0.5 + 0.5) * 100;
          if (Math.hypot(sx - shipSx, sy - shipSy) < 9.5) {
            behindOrOverShip = true;
          }
        }
      }
    }

    const onScreen = !behindOrOverShip && inFrontOfCam && sx >= 2 && sx <= 98 && sy >= 2 && sy <= 98;
    if (onScreen) {
      return { onScreen: true, sx, sy, ex: sx, ey: sy, angleDeg: 0 };
    }

    // Exact camera-space direction so behind-ship & off-screen targets point cleanly to screen edges
    _camLocal.copy(worldPos).applyMatrix4(camera.matrixWorldInverse);
    let dx = _camLocal.x;
    let dy = -_camLocal.y; // screen +Y is downward
    const len = Math.hypot(dx, dy);
    if (len < 1e-3 || (behindOrOverShip && len < 0.12)) {
      dx = 0;
      dy = 1;
    } else {
      dx /= len;
      dy /= len;
    }

    const halfW = 47;
    const halfH = 44;
    const tx = Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-4 ? halfH / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty);
    const ex = THREE.MathUtils.clamp(50 + dx * t, 3, 97);
    const ey = THREE.MathUtils.clamp(50 + dy * t, 6, 94);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { onScreen: false, sx, sy, ex, ey, angleDeg };
  }

  private buildTelemetry(
    dt: number,
    shipPos: THREE.Vector3,
    _shipVel: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    camera: THREE.PerspectiveCamera,
    pvpTargets: PvpTargetProxy[],
    planetCtx: PlanetAtmosphereContext,
  ): CombatTelemetry {
    const markers: TacticalScreenMarker[] = [];
    const radarBlips: RadarTacticalBlip[] = [];
    _shipFwdTmp.set(0, 0, -1).applyQuaternion(shipQuat).normalize();

    let leadPipOnScreen = false;
    let leadPipX = 50;
    let leadPipY = 50;
    let lockTargetName = '';
    const leadAlpha = 1 - Math.exp(-16 * dt);

    // Enemies markers + world-space damped lead-pip for locked target
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const dist = e.pos.distanceTo(shipPos);
      const isLocked = e.id === this.lockedTargetId;
      const trackVisible = e.aggro || dist <= 8000;
      let p: { onScreen: boolean; sx: number; sy: number; ex: number; ey: number; angleDeg: number } | null = null;
      if (trackVisible) {
        p = this.projectToScreen(e.pos, camera, shipPos, _shipFwdTmp);
      }

      if (isLocked) {
        lockTargetName = e.name;
        const laserSpeed = Math.max(1280, this.stats.laserSpeed * 1.18);
        const tFlight = Math.min(1.6, dist / laserSpeed);
        _v1.copy(e.pos).addScaledVector(e.vel, tFlight);
        if (this.leadSmoothedId !== e.id) {
          this.leadSmoothedPoint.copy(_v1);
          this.leadSmoothedId = e.id;
        } else {
          this.leadSmoothedPoint.lerp(_v1, leadAlpha);
        }
        const lp = this.projectToScreen(this.leadSmoothedPoint, camera, shipPos, _shipFwdTmp);
        leadPipOnScreen = (p ? p.onScreen : true) && lp.onScreen;
        leadPipX = lp.sx;
        leadPipY = lp.sy;
      }

      if (p && trackVisible) {
        const classTag =
          e.arch === 'dreadnought'
            ? 'Cuirassé'
            : e.arch === 'carrier'
              ? 'Porte-vaisseaux'
              : e.arch === 'destroyer'
                ? 'Destroyer'
                : e.arch === 'cruiser'
                  ? 'Croiseur'
                  : e.arch === 'frigate'
                    ? 'Frégate'
                    : e.arch === 'corvette'
                      ? 'Corvette'
                      : e.arch === 'bomber'
                        ? 'Bombardier'
                        : e.arch === 'aerial_drone'
                          ? 'Drone'
                          : 'Chasseur';
        const markerColor =
          e.arch === 'dreadnought'
            ? '#EF4444'
            : e.arch === 'carrier'
              ? '#A855F7'
              : e.arch === 'destroyer'
                ? '#F43F5E'
                : e.arch === 'cruiser'
                  ? '#FBBF24'
                  : e.arch === 'frigate'
                    ? '#22D3EE'
                    : e.arch === 'corvette'
                      ? '#F59E0B'
                      : e.arch === 'bomber'
                        ? '#F97316'
                        : e.isAerial
                          ? '#FB923C'
                          : '#FF5C5C';
        markers.push({
          id: e.id,
          kind: e.isAerial ? 'aerial' : 'enemy',
          label: e.name,
          classTag,
          distanceLabel: formatShortDist(dist),
          onScreen: p.onScreen,
          screenX: p.sx,
          screenY: p.sy,
          edgeX: p.ex,
          edgeY: p.ey,
          angleDeg: p.angleDeg,
          hpRatio: Math.max(0, e.hp / e.maxHp),
          shieldRatio: Math.max(0, e.shield / Math.max(1, e.maxShield)),
          isLocked,
          isCapital: e.isCapital,
          colorHex: markerColor,
        });
        radarBlips.push({
          x: e.pos.x - shipPos.x,
          z: e.pos.z - shipPos.z,
          kind: e.isAerial ? 'aerial' : 'enemy',
        });
        // Project intact Cruiser weak points onto HUD overlay when within tactical gunnery range
        if (p.onScreen && e.weakPoints.length > 0 && dist <= 6500) {
          for (let w = 0; w < e.weakPoints.length; w++) {
            const wp = e.weakPoints[w];
            if (wp.destroyed) continue;
            const wpp = this.projectToScreen(wp.worldPos, camera, shipPos, _shipFwdTmp);
            if (!wpp.onScreen) continue;
            markers.push({
              id: wp.id,
              kind: 'weakpoint',
              label: wp.label,
              distanceLabel: formatShortDist(wp.worldPos.distanceTo(shipPos)),
              onScreen: true,
              screenX: wpp.sx,
              screenY: wpp.sy,
              edgeX: wpp.ex,
              edgeY: wpp.ey,
              angleDeg: 0,
              hpRatio: Math.max(0, wp.hp / wp.maxHp),
              shieldRatio: 0,
              isLocked: false,
              colorHex:
                wp.kind === 'shield' || wp.kind === 'shields'
                  ? '#38BDF8'
                  : wp.kind === 'bridge'
                    ? '#FB7185'
                    : wp.kind === 'hangar'
                      ? '#34D399'
                      : wp.kind === 'weapons'
                        ? '#FB923C'
                        : '#FBBF24',
            });
          }
        }
      }
    }

    // Deployed Allied Carrier Escort Fighters & Corvettes — clear emerald/amber markers & radar blips
    if (this.carrierCapacity > 0) {
      for (let i = 0; i < MAX_ESCORT_UNITS; i++) {
        const f = this.escortFighters[i];
        if (f.state === 'docked') continue;
        const dist = f.pos.distanceTo(shipPos);
        const fp = this.projectToScreen(f.pos, camera, shipPos, _shipFwdTmp);
        if (fp.onScreen) {
          markers.push({
            id: `ally-fighter-${i}`,
            kind: 'ally_fighter',
            label: f.isCorvette ? `Corvette ${i - MAX_ESCORT_FIGHTERS + 1}` : `Chasseur ${i + 1}`,
            classTag: f.isCorvette ? 'Escorte' : 'Allié',
            distanceLabel: formatShortDist(dist),
            onScreen: true,
            screenX: fp.sx,
            screenY: fp.sy,
            edgeX: fp.ex,
            edgeY: fp.ey,
            angleDeg: fp.angleDeg,
            hpRatio: 1,
            shieldRatio: 1,
            isLocked: false,
            colorHex: f.isCorvette ? '#FBBF24' : '#34D399',
          });
        }
        radarBlips.push({
          x: f.pos.x - shipPos.x,
          z: f.pos.z - shipPos.z,
          kind: 'ally_fighter',
        });
      }
    }

    // PvP locked target lead-pip
    if (!lockTargetName && this.pvpEnabled && this.lockedTargetId?.startsWith('ally:')) {
      const slot = Number(this.lockedTargetId.slice(5));
      const pt = pvpTargets.find((t) => t.slot === slot);
      if (pt) {
        lockTargetName = `${pt.callsign} (PvP)`;
        const dist = pt.pos.distanceTo(shipPos);
        const laserSpeed = Math.max(1280, this.stats.laserSpeed * 1.18);
        const tFlight = Math.min(1.6, dist / laserSpeed);
        _v1.copy(pt.pos).addScaledVector(pt.vel, tFlight);
        if (this.leadSmoothedId !== this.lockedTargetId) {
          this.leadSmoothedPoint.copy(_v1);
          this.leadSmoothedId = this.lockedTargetId;
        } else {
          this.leadSmoothedPoint.lerp(_v1, leadAlpha);
        }
        const lp = this.projectToScreen(this.leadSmoothedPoint, camera, shipPos, _shipFwdTmp);
        leadPipOnScreen = lp.onScreen;
        leadPipX = lp.sx;
        leadPipY = lp.sy;
      }
    }
    if (!lockTargetName) {
      this.leadSmoothedId = null;
    }

    // Wrecks markers
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (w.looted) continue;
      const dist = w.pos.distanceTo(shipPos);
      if (dist <= 3500) {
        const p = this.projectToScreen(w.pos, camera, shipPos, _shipFwdTmp);
        if (p.onScreen || dist < 1600) {
          markers.push({
            id: w.id,
            kind: 'wreck',
            label: w.name,
            distanceLabel: formatShortDist(dist),
            onScreen: p.onScreen,
            screenX: p.sx,
            screenY: p.sy,
            edgeX: p.ex,
            edgeY: p.ey,
            angleDeg: p.angleDeg,
            hpRatio: 1 - w.progress,
            shieldRatio: 0,
            isLocked: w.id === this.manualTargetId,
            colorHex: '#F59E0B',
          });
        }
        radarBlips.push({
          x: w.pos.x - shipPos.x,
          z: w.pos.z - shipPos.z,
          kind: 'wreck',
        });
      }
    }

    // Asteroids remain scenic solid obstacles (mining labels/markers removed)

    // Salvage recovery beacon marker (lost cargo after death)
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      const lp = this.lootPods[i];
      if (!lp.active || !lp.isSalvageBeacon) continue;
      const dist = lp.pos.distanceTo(shipPos);
      const p = this.projectToScreen(lp.pos, camera, shipPos, _shipFwdTmp);
      markers.push({
        id: lp.id,
        kind: 'salvage',
        label: 'Balise de soute',
        distanceLabel: formatShortDist(dist),
        onScreen: p.onScreen,
        screenX: p.sx,
        screenY: p.sy,
        edgeX: p.ex,
        edgeY: p.ey,
        angleDeg: p.angleDeg,
        hpRatio: 1,
        shieldRatio: 0,
        isLocked: false,
        colorHex: '#FBBF24',
      });
      radarBlips.push({
        x: lp.pos.x - shipPos.x,
        z: lp.pos.z - shipPos.z,
        kind: 'salvage',
      });
    }

    // Project active smoothed gimbal convergence point onto screen
    let gimbalX = 50;
    let gimbalY = 50;
    let gimbalVisible = false;
    if (this.gimbalActive) {
      const gp = this.projectToScreen(
        this.gimbalSmoothedInit ? this.gimbalSmoothedPoint : this.gimbalWorldPoint,
        camera,
      );
      if (gp.onScreen) {
        gimbalVisible = true;
        gimbalX = gp.sx;
        gimbalY = gp.sy;
      }
    }

    let docked = 0;
    let fightersOut = 0;
    let corvettesOut = 0;
    for (let i = 0; i < this.escortFighters.length; i++) {
      if (this.escortFighters[i].state === 'docked') {
        if (i < this.carrierCapacity) docked++;
      } else if (i < MAX_ESCORT_FIGHTERS) fightersOut++;
      else corvettesOut++;
    }
    let incomingHeavyMissiles = 0;
    for (const missile of this.missiles) {
      if (missile.active && !missile.fromPlayer && missile.isHeavy) incomingHeavyMissiles++;
    }
    const inCombat = this.isInCombat();
    const fleeEst = inCombat ? this.computeFleeEstimate() : null;
    const hangarCap = computeHangarLaunchCapacity(
      this.subsystems.hangars,
      this.carrierCapacity,
      HANGAR_BASE_MAX_CORVETTES,
      this.disabledCruiser,
    );
    let soonestTelegraph: EnemyUnit | null = null;
    let activeCapital: EnemyUnit | undefined;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if ((e.heavyTelegraphTimer ?? 0) > 0) {
        if (!soonestTelegraph || (e.heavyTelegraphTimer ?? 0) < (soonestTelegraph.heavyTelegraphTimer ?? 0)) {
          soonestTelegraph = e;
        }
      }
      if (!activeCapital && (e.arch === 'destroyer' || e.arch === 'dreadnought' || e.arch === 'carrier')) {
        activeCapital = e;
      }
    }
    let chainExplosionsActive = 0;
    for (let i = 0; i < this.pendingExplosions.length; i++) {
      if (this.pendingExplosions[i].active) chainExplosionsActive++;
    }
    return {
      shield: Math.round(this.shield),
      maxShield: this.stats.maxShield,
      hull: Math.round(this.hull),
      maxHull: this.stats.maxHull,
      weaponHeat: this.weaponHeat,
      overheated: this.overheated,
      missileAmmo: this.missileAmmo,
      missileMaxAmmo: this.stats.missileMaxAmmo,
      missileReloadProgress:
        this.missileAmmo < this.stats.missileMaxAmmo
          ? Math.min(1, this.missileReloadTimer / this.stats.missileReloadSec)
          : 1,
      lockTargetId: this.lockedTargetId,
      lockTargetName,
      lockProgress: this.lockProgress,
      lockedOn: this.lockProgress >= 0.96 && this.lockedTargetId !== null,
      leadPipOnScreen,
      leadPipX,
      leadPipY,
      gimbalActive: gimbalVisible,
      gimbalX,
      gimbalY,
      autoPursuitActive: this.autoPursuitActive,
      threatLevel: this.threatLevel,
      threatLabel: this.threatLabel,
      planetHostile: this.currentPlanetHostile,
      miningActive: this.miningActive,
      miningTargetName: this.miningTargetName,
      miningProgress: this.miningProgress,
      hitMarkerAlpha: this.hitMarkerAlpha,
      damageFlash: this.damageFlash,
      shieldFlash: this.shieldFlash,
      destroyedTimer: this.destroyedTimer,
      lostCargoNotice: this.lostCargoNotice,
      recentLootText: this.recentLootAge < 4.2 ? this.recentLootText : '',
      recentLootAge: this.recentLootAge,
      hostileCount: this.enemies.length,
      aerialActive: planetCtx.inAtmosphere && this.enemies.some((e) => e.isAerial),
      pvpEnabled: this.pvpEnabled,
      activeWeapon: this.activeWeapon,
      activeWeaponLabel: WEAPON_PROFILES[this.activeWeapon].label,
      enemyLockIndex: this.enemyLockIndex,
      enemyTargetCount: this.enemyTargetCount,
      dockedFighterCount: docked,
      deployedFighterCount: Math.min(this.carrierCapacity, this.escortFighters.length) - docked,
      fighterBayCapacity: this.carrierCapacity,
      fightersRecalling: this.fightersRecalling,
      inCombat,
      fleeConfirmOpen: this.fleeConfirmOpen && inCombat,
      fleeActive: this.fleeActive && inCombat,
      fleeStatus: this.fleeActive && inCombat ? this.fleeStatus : 'idle',
      fleeRemainingSec: this.fleeRemainingSec,
      fleeTotalSec: this.fleeTotalSec,
      fleeHitFreezeSec: this.fleeHitFreezeTimer,
      fleeEstimatedSummary: fleeEst ? fleeEst.summary : '',
      fleeLootLossPct: fleeEst ? fleeEst.lootLossPct : 0,
      fleeCargoLossPct: fleeEst ? fleeEst.cargoLossPct : 0,
      fleeHullDamagePct: fleeEst ? fleeEst.hullDamagePct : 0,
      fleeEngagedCount: fleeEst ? fleeEst.engagedCount : 0,
      fleeFinishedNotice: this.fleeNoticeTimer > 0 ? this.fleeFinishedNotice : '',
      fleeInterruptedCount: this.fleeInterruptedCount,
      fleeRecalledCount: this.fleeRecalledCount,
      fleeReport: this.fleeReport,
      subsystems: cloneSubsystems(this.subsystems),
      lastSubsystemHitId: this.lastSubsystemHitId,
      lastSubsystemHitNotice: this.lastSubsystemHitAge < 4.2 ? this.lastSubsystemHitNotice : '',
      lastSubsystemHitAge: this.lastSubsystemHitAge,
      disabledCruiser: this.disabledCruiser,
      emergencyRepairActive: this.emergencyRepairActive,
      emergencyRepairPropulsionPct: Math.round(this.subsystems.propulsion),
      emergencyRepairReactorPct: Math.round(this.subsystems.reactor),
      wreckEventNotice: this.wreckEventTimer > 0 ? this.wreckEventNotice : '',
      hangarOrder: this.hangarOrder,
      hangarTierLabel: hangarCap.tierLabel,
      hangarMaxFighters: hangarCap.maxFighters,
      hangarFightersOut: fightersOut,
      hangarMaxCorvettes: hangarCap.maxCorvettes,
      hangarCorvettesOut: corvettesOut,
      hangarCanLaunch: hangarCap.canLaunch,
      powerAllocation: { ...this.powerAllocation },
      chargeLaserPct: Math.round(this.chargeLaserState.charge * 100),
      chargeLaserActive: this.chargeLaserState.charging,
      chargeLaserCooldownSec: Number(this.chargeLaserState.cooldown.toFixed(1)),
      incomingHeavyMissiles,
      turretInterceptsCount: this.turretInterceptsCount,
      telegraphedAttack: soonestTelegraph
        ? {
            sourceId: soonestTelegraph.id,
            sourceName: soonestTelegraph.name,
            label: (soonestTelegraph.heavyTelegraphTimer ?? 0) <= 1.4 ? 'Axe fixé • esquivez' : 'Charge du canon lourd',
            remainingSec: Number((soonestTelegraph.heavyTelegraphTimer ?? 0).toFixed(1)),
            totalSec: HEAVY_ATTACK_TELEGRAPH_SEC,
          }
        : null,
      capitalNotice: this.capitalNoticeTimer > 0 ? this.capitalNotice : '',
      activeDestroyerName: activeCapital?.name,
      activeDestroyerParts: activeCapital?.weakPoints.map((wp) => ({
        key: wp.kind,
        label: wp.label,
        hpRatio: Math.max(0, wp.hp / Math.max(1, wp.maxHp)),
        destroyed: wp.destroyed,
      })),
      chainExplosionsActive,
      aiFormationLabel: AI_FORMATION_LABELS[this.activeFormation],
      markers,
      radarBlips,
    };
  }

  public setPixelRatio(ratio: number): void {
    const clamped = Math.min(2, Math.max(0.5, ratio));
    if (this.fireMat?.uniforms.uPixelRatio) {
      this.fireMat.uniforms.uPixelRatio.value = clamped;
    }
    if (this.smokeMat?.uniforms.uPixelRatio) {
      this.smokeMat.uniforms.uPixelRatio.value = clamped;
    }
  }

  public dispose(): void {
    this.clearDynamicEntities();
    this.fragments.dispose();
    for (let i = 0; i < this.sharedGeos.length; i++) this.sharedGeos[i].dispose();
    for (let i = 0; i < this.sharedMats.length; i++) this.sharedMats[i].dispose();
    for (let i = 0; i < this.sharedTextures.length; i++) this.sharedTextures[i].dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.sharedTextures.length = 0;
    this.navSpriteMats.clear();
    this.audio.setMiningBeam(false, false);
  }
}

export { hashToUnit };
