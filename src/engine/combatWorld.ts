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
import type { SpaceAudio } from './audio';
import { buildCustomSpacecraft } from './customShipBuilder';
import {
  type EnemyArch,
  type EnemyFactionTheme,
  generateEnemyShipSpec,
} from './enemyShipGenerator';
import {
  type ComputedShipStats,
  formatLootSummary,
  type ResourceCargo,
  type ResourceKey,
} from './gameProgression';
import { hashInt, hashString, hashToUnit } from './hash';
import { HexShieldRig } from './shieldDome';
import type { SpacecraftAssembly } from './shipBuilder';
import type { CombatTelemetry, RadarTacticalBlip, SectorThreat, TacticalScreenMarker } from './types';

export interface CombatRenderAssets {
  plumeTexture: THREE.Texture;
  nozzleGlowTexture: THREE.Texture;
  maxAnisotropy: number;
  isMobile: boolean;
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
}

export interface CombatCallbacks {
  onLootCollected: (gain: Partial<ResourceCargo>, source: 'asteroid' | 'wreck' | 'kill' | 'salvage') => void;
  onEnemyDestroyed: (kind: 'space' | 'aerial' | 'corvette') => void;
  onWreckLooted: () => void;
  onAsteroidMined: () => void;
  onPlayerDestroyed: () => { lost: ResourceCargo; summary: string };
  onPlayerRespawn: () => void;
  onPvpHitDealt: (targetSlot: number, damage: number) => void;
  onPlayerFiredLaser: () => void;
  onPlayerShieldHit?: (worldHitDir: THREE.Vector3, shieldBroken: boolean) => void;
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

interface EnemyUnit {
  id: string;
  name: string;
  arch: EnemyArch;
  faction: EnemyFactionTheme;
  isAerial: boolean;
  group: THREE.Group;
  assembly: SpacecraftAssembly;
  shieldRig: HexShieldRig;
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
  phaseTimer: number;
  overshootDir: THREE.Vector3;
  hitFlash: number;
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
  beaconLight: THREE.Mesh;
  pos: THREE.Vector3;
  rotSpeed: number;
  radius: number;
  progress: number; // 0..1 extraction progress
  looted: boolean;
  yields: Partial<ResourceCargo>;
}

interface LaserBolt {
  active: boolean;
  fromPlayer: boolean;
  isPvpVisual: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  damage: number;
  life: number;
  caliber: number;
  color: THREE.Color;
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
}

interface MuzzleFlash {
  active: boolean;
  pos: THREE.Vector3;
  age: number;
  duration: number;
  scale: number;
  color: THREE.Color;
}

interface TrailPuff {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  age: number;
  duration: number;
  baseScale: number;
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

interface ExplosionFx {
  active: boolean;
  pos: THREE.Vector3;
  age: number;
  duration: number;
  maxScale: number;
  hasShockwave: boolean;
  tiltQuat: THREE.Quaternion;
  color: THREE.Color;
}

const MAX_BOLTS = 240;
const MAX_MISSILES = 28;
const MAX_MUZZLES = 48;
const MAX_TRAILS = 180;
const MAX_LOOT_PODS = 72;
const MAX_EXPLOSIONS = 36;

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
const _upAxis = new THREE.Vector3(0, 1, 0);
const _proj = new THREE.Vector3();
const _camLocal = new THREE.Vector3();

const RES_COLORS: Record<ResourceKey, number> = {
  titane: 0xcbd5e1,
  silicium: 0x38bdf8,
  plasma: 0xf59e0b,
  quantique: 0xa78bfa,
  credits: 0x34d399,
};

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
  private trails: TrailPuff[] = [];
  private lootPods: LootPod[] = [];
  private explosions: ExplosionFx[] = [];

  private boltInst!: THREE.InstancedMesh;
  private boltHaloInst!: THREE.InstancedMesh;
  private muzzleInst!: THREE.InstancedMesh;
  private missileInst!: THREE.InstancedMesh;
  private missileGlowInst!: THREE.InstancedMesh;
  private trailInst!: THREE.InstancedMesh;
  private lootInst!: THREE.InstancedMesh;
  private explosionInst!: THREE.InstancedMesh;
  private shockwaveInst!: THREE.InstancedMesh;
  private cameraShakeImpulse = 0;
  private hardpointCursor = 0;
  private trailCursor = 0;
  private muzzleCursor = 0;

  private beamGroup!: THREE.Group;
  private beamOuter!: THREE.Mesh;
  private beamInner!: THREE.Mesh;
  private beamImpact!: THREE.Mesh;

  // Shared reusable geometries/materials for low draw-call footprint
  private sharedGeos: THREE.BufferGeometry[] = [];
  private sharedMats: THREE.Material[] = [];

  // Player combat state
  private shield = 120;
  private hull = 140;
  private shieldDelayTimer = 0;
  private weaponHeat = 0;
  private overheated = false;
  private laserCooldownTimer = 0;
  private laserWingToggle = 1;
  private missileAmmo = 6;
  private missileReloadTimer = 0;
  private missileFireCooldown = 0;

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
    // Dual-layer Plasma Blaster Bolts (incandescent white-tinted core + wide glowing plasma sheath)
    const boltGeo = this.trackGeo(new THREE.BoxGeometry(0.56, 0.56, 22.0));
    const boltMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.boltInst = new THREE.InstancedMesh(boltGeo, boltMat, MAX_BOLTS);
    this.boltInst.frustumCulled = false;
    this.boltInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.boltInst);

    const boltHaloGeo = this.trackGeo(new THREE.BoxGeometry(1.72, 1.72, 29.5));
    const boltHaloMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.boltHaloInst = new THREE.InstancedMesh(boltHaloGeo, boltHaloMat, MAX_BOLTS);
    this.boltHaloInst.frustumCulled = false;
    this.boltHaloInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.boltHaloInst);

    for (let i = 0; i < MAX_BOLTS; i++) {
      this.bolts.push({
        active: false,
        fromPlayer: true,
        isPvpVisual: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 0, -1),
        damage: 18,
        life: 0,
        caliber: 1.0,
        color: new THREE.Color(0x38bdf8),
      });
    }

    // Muzzle flash bursts at firing cannons
    const muzzleGeo = this.trackGeo(new THREE.OctahedronGeometry(1.35, 1));
    const muzzleMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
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
      });
    }

    // Missile ion & smoke contrail puff pool
    const trailGeo = this.trackGeo(new THREE.IcosahedronGeometry(1.0, 1));
    const trailMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.56,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.trailInst = new THREE.InstancedMesh(trailGeo, trailMat, MAX_TRAILS);
    this.trailInst.frustumCulled = false;
    this.trailInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.trailInst);
    for (let i = 0; i < MAX_TRAILS; i++) {
      this.trails.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        age: 0,
        duration: 0.65,
        baseScale: 1.2,
        color: new THREE.Color(0xfbbf24),
      });
    }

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

    // Multi-stage Fireball + Expanding 3D Torus Shockwave Ring pools
    const expGeo = this.trackGeo(new THREE.IcosahedronGeometry(1, 2));
    const expMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.explosionInst = new THREE.InstancedMesh(expGeo, expMat, MAX_EXPLOSIONS);
    this.explosionInst.frustumCulled = false;
    this.explosionInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.explosionInst);

    const shockGeo = this.trackGeo(new THREE.TorusGeometry(1.0, 0.085, 8, 28));
    const shockMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.shockwaveInst = new THREE.InstancedMesh(shockGeo, shockMat, MAX_EXPLOSIONS);
    this.shockwaveInst.frustumCulled = false;
    this.shockwaveInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.shockwaveInst);

    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      this.explosions.push({
        active: false,
        pos: new THREE.Vector3(),
        age: 0,
        duration: 0.78,
        maxScale: 26,
        hasShockwave: true,
        tiltQuat: new THREE.Quaternion(),
        color: new THREE.Color(0xf59e0b),
      });
    }

    // Mining & Tractor continuous volumetric beam
    this.beamGroup = new THREE.Group();
    const cylOuter = this.trackGeo(new THREE.CylinderGeometry(0.62, 1.35, 1, 10, 1, true));
    cylOuter.rotateX(Math.PI / 2);
    cylOuter.translate(0, 0, 0.5);
    const matOuter = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.beamOuter = new THREE.Mesh(cylOuter, matOuter);

    const cylInner = this.trackGeo(new THREE.CylinderGeometry(0.2, 0.34, 1, 8, 1, true));
    cylInner.rotateX(Math.PI / 2);
    cylInner.translate(0, 0, 0.5);
    const matInner = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0.88,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
    this.beamInner = new THREE.Mesh(cylInner, matInner);

    const impactGeo = this.trackGeo(new THREE.IcosahedronGeometry(2.6, 1));
    const impactMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0x34d399,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.beamImpact = new THREE.Mesh(impactGeo, impactMat);

    this.beamGroup.add(this.beamOuter, this.beamInner, this.beamImpact);
    this.beamGroup.visible = false;
    this.group.add(this.beamGroup);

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
    this.audio.playRepair();
  }

  public setManualTarget(id: string | null): void {
    this.manualTargetId = id;
    if (id && id !== this.lockedTargetId) {
      this.lockProgress = 0;
    }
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
        return { name: e.name, kindLabel: e.isAerial ? 'Escadrille aérienne' : e.arch === 'corvette' ? 'Corvette hostile' : 'Corsaire spatial' };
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
      e.patrolAnchor.x -= dx;
      e.patrolAnchor.y -= dy;
      e.patrolAnchor.z -= dz;
      e.group.position.copy(e.pos);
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
    for (let i = 0; i < this.trails.length; i++) {
      if (this.trails[i].active) {
        this.trails[i].pos.x -= dx;
        this.trails[i].pos.y -= dy;
        this.trails[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.lootPods.length; i++) {
      if (this.lootPods[i].active) {
        this.lootPods[i].pos.x -= dx;
        this.lootPods[i].pos.y -= dy;
        this.lootPods[i].pos.z -= dz;
      }
    }
    for (let i = 0; i < this.explosions.length; i++) {
      if (this.explosions[i].active) {
        this.explosions[i].pos.x -= dx;
        this.explosions[i].pos.y -= dy;
        this.explosions[i].pos.z -= dz;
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

    // 1. Mineable asteroid cluster (always generous so mining is fun in every sector!)
    const asteroidCount = planetCtx?.inAtmosphere ? 6 : 22;
    for (let i = 0; i < asteroidCount; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const elev = rng.range(-0.36, 0.36);
      const dist = i < 6 ? rng.range(280, 760) : rng.range(680, 2400);
      const pos = new THREE.Vector3(
        playerPos.x + Math.cos(ang) * Math.cos(elev) * dist,
        playerPos.y + Math.sin(elev) * dist,
        playerPos.z + Math.sin(ang) * Math.cos(elev) * dist,
      );
      if (this.isInsidePlanet(pos, planetCtx, 220)) continue;

      const roll = rng.next();
      const kind: AsteroidKind = roll < 0.48 ? 'titane' : roll < 0.80 ? 'silicium' : 'plasma';
      this.spawnAsteroid(pos, kind, rng);
    }

    // 2. Derelict wrecks with quantum/titanium salvage
    const wreckCount = planetCtx?.inAtmosphere ? 1 : 3;
    for (let i = 0; i < wreckCount; i++) {
      const ang = rng.range(-1.1, 1.1) + i * 2.1;
      const dist = i === 0 ? rng.range(520, 920) : rng.range(1150, 2650);
      const pos = new THREE.Vector3(
        playerPos.x + Math.sin(ang) * dist,
        playerPos.y + rng.range(-220, 220),
        playerPos.z - Math.cos(ang) * dist,
      );
      if (this.isInsidePlanet(pos, planetCtx, 260)) continue;
      this.spawnWreck(pos, i, rng);
    }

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

    // Contested systems (~35%): 2 distant passive pirates patrolling ahead (aggro only if approached or shot)
    // Pirate zones (~20%): 3 active raiders (2 corsairs + 1 corvette) ahead in forward arc
    const spaceCount = this.threatLevel === 'pirate' ? 3 : 2;
    for (let i = 0; i < spaceCount; i++) {
      const spreadAngle = (i - (spaceCount - 1) * 0.5) * 0.42 + rng.range(-0.14, 0.14);
      const dist = this.threatLevel === 'pirate' ? rng.range(880, 1450) : rng.range(1350, 1950);
      const vert = rng.range(-160, 180);
      const pos = playerPos
        .clone()
        .addScaledVector(fwd, Math.cos(spreadAngle) * dist)
        .addScaledVector(right, Math.sin(spreadAngle) * dist)
        .addScaledVector(up, vert);
      if (this.isInsidePlanet(pos, planetCtx, 340)) continue;
      const arch: EnemyArch = this.threatLevel === 'pirate' && i === spaceCount - 1 ? 'corvette' : 'corsair';
      const unit = this.spawnEnemy(pos, arch, rng, fwd);
      unit.aggro = this.threatLevel === 'pirate';
    }
  }

  /** Explicitly spawn a fresh pirate or aerial wave in front of the player (for action on demand). */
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

    const existing = this.enemies.filter((e) => !e.isAerial).length;
    const toAdd = Math.max(1, Math.min(3, 4 - existing));
    for (let i = 0; i < toAdd; i++) {
      const spread = (i - (toAdd - 1) * 0.5) * 0.36 + rng.range(-0.1, 0.1);
      const dist = rng.range(720, 1180);
      const pos = playerPos
        .clone()
        .addScaledVector(fwd, Math.cos(spread) * dist)
        .addScaledVector(right, Math.sin(spread) * dist)
        .addScaledVector(up, rng.range(-120, 150));
      if (this.isInsidePlanet(pos, planetCtx, 280)) continue;
      const arch: EnemyArch = i === toAdd - 1 && toAdd >= 3 ? 'corvette' : 'corsair';
      const unit = this.spawnEnemy(pos, arch, rng, fwd);
      unit.aggro = true;
      unit.aiPhase = 'attack_pass';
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
      const horiz = rng.range(680, 1120);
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

    const assembly = buildCustomSpacecraft(
      blueprint,
      shipSeed,
      this.renderAssets.plumeTexture,
      this.renderAssets.maxAnisotropy,
      this.renderAssets.nozzleGlowTexture,
      true, // keep shadows off for enemy ships to stay silky at 60fps
      true, // lightweight merged draw calls (~15 draw calls, zero extra PBR canvas allocation)
    );

    const isCorvette = arch === 'corvette';
    const isAerial = arch === 'aerial_fighter' || arch === 'aerial_drone';
    const s = blueprint.scale;

    // Conformal 3D hexagonal energy shield hugging the procedural enemy ship silhouette
    const shieldRig = new HexShieldRig({
      sourceGroup: assembly.group,
      colorFull: faction.shieldColorHex,
      colorMid: 0xf59e0b,
      colorLow: 0xef4444,
      baseOpacity: 0.30,
      hexScale: isCorvette ? 9.5 : 7.4,
      offsetFactor: 0.028,
    });

    const root = new THREE.Group();
    root.add(assembly.group);
    root.add(shieldRig.mesh);
    root.position.copy(pos);
    this.group.add(root);

    const id = `enemy-${this.encounterCounter}-${this.enemies.length}-${rng.int(100, 9999)}`;
    const maxHp = isCorvette ? 250 : isAerial ? 68 : 82;
    const maxShield = isCorvette ? 165 : isAerial ? 46 : 58;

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
      group: root,
      assembly,
      shieldRig,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      quat: initQuat,
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      shieldRegenDelay: 0,
      radius: Math.max(8.5, 7.6 * s),
      fireCooldown: rng.range(1.2, 2.2),
      missileCooldown: rng.range(7.0, 10.5),
      strafeSign: rng.next() > 0.5 ? 1 : -1,
      aggro: false,
      patrolAnchor: pos.clone(),
      patrolPhase: rng.range(0, Math.PI * 2),
      aiPhase: 'patrol',
      phaseTimer: rng.range(3.5, 5.5),
      overshootDir: new THREE.Vector3(0, 0, -1),
      hitFlash: 0,
    };
    this.enemies.push(unit);
    return unit;
  }

  private spawnAsteroid(pos: THREE.Vector3, kind: AsteroidKind, rng: DetRng): void {
    const radius = rng.range(11, 26);
    const geo = new THREE.IcosahedronGeometry(radius, 2);
    const posAttr = geo.attributes.position;
    const v = new THREE.Vector3();
    const seed = rng.int(1, 99999);
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i);
      const n1 = Math.sin(v.x * 0.14 + seed) * Math.cos(v.y * 0.16 - seed * 0.3) * Math.sin(v.z * 0.15 + seed * 0.7);
      const n2 = Math.cos(v.x * 0.31 - v.z * 0.27 + seed);
      const disp = 1 + n1 * 0.26 + n2 * 0.09;
      v.multiplyScalar(disp);
      posAttr.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();

    const rockColor = kind === 'titane' ? 0x646e7c : kind === 'silicium' ? 0x4b6a82 : 0x5c463c;
    const veinColor = kind === 'titane' ? 0x94a3b8 : kind === 'silicium' ? 0x38bdf8 : 0xf59e0b;

    const rockMat = new THREE.MeshStandardMaterial({
      color: rockColor,
      roughness: 0.88,
      metalness: kind === 'titane' ? 0.32 : 0.18,
      flatShading: true,
    });
    const veinMat = new THREE.MeshStandardMaterial({
      color: veinColor,
      emissive: veinColor,
      emissiveIntensity: kind === 'titane' ? 0.25 : 0.72,
      roughness: 0.25,
      metalness: 0.75,
    });

    const grp = new THREE.Group();
    grp.add(new THREE.Mesh(geo, rockMat));

    // Add 3–5 protruding glowing ore crystal veins
    const crystals = rng.int(3, 5);
    for (let c = 0; c < crystals; c++) {
      const cGeo = new THREE.OctahedronGeometry(radius * rng.range(0.18, 0.28), 0);
      const cMesh = new THREE.Mesh(cGeo, veinMat);
      const theta = rng.range(0, Math.PI * 2);
      const phi = rng.range(-1.1, 1.1);
      cMesh.position.set(
        Math.cos(theta) * Math.cos(phi) * radius * 0.86,
        Math.sin(phi) * radius * 0.86,
        Math.sin(theta) * Math.cos(phi) * radius * 0.86,
      );
      cMesh.rotation.set(rng.range(0, 3), rng.range(0, 3), rng.range(0, 3));
      grp.add(cMesh);
    }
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
    const grp = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({
      color: 0x3b4454,
      roughness: 0.72,
      metalness: 0.62,
    });
    const burntMat = new THREE.MeshStandardMaterial({
      color: 0x1e2430,
      roughness: 0.88,
      metalness: 0.35,
    });
    const crateMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0x92400e,
      emissiveIntensity: 0.35,
      roughness: 0.42,
      metalness: 0.5,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
    });

    // Split broken hull sections + exposed rib girder + solar frame + cargo crate + beacon
    const frontHalf = new THREE.Mesh(new THREE.BoxGeometry(9.5, 5.2, 16), hullMat);
    frontHalf.position.set(-1.2, 0.5, -7);
    frontHalf.rotation.set(0.12, 0.18, 0.24);
    const rearHalf = new THREE.Mesh(new THREE.BoxGeometry(10.5, 5.8, 13), burntMat);
    rearHalf.position.set(2.4, -1.2, 9.5);
    rearHalf.rotation.set(-0.18, -0.24, -0.15);
    const girder = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.4, 24), burntMat);
    girder.position.set(0.4, -0.3, 1.0);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(18, 0.35, 5.4), hullMat);
    panel.position.set(-7.5, 2.2, 1.5);
    panel.rotation.z = 0.42;
    const crateA = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.8, 4.2), crateMat);
    crateA.position.set(5.4, 1.5, -1.5);
    const crateB = crateA.clone();
    crateB.position.set(-3.8, -2.5, 4.5);
    const beaconLight = new THREE.Mesh(new THREE.SphereGeometry(1.5, 10, 10), beaconMat);
    beaconLight.position.set(0, 4.6, -2.5);

    grp.add(frontHalf, rearHalf, girder, panel, crateA, crateB, beaconLight);
    grp.position.copy(pos);
    grp.rotation.set(rng.range(-0.5, 0.5), rng.range(0, Math.PI * 2), rng.range(-0.4, 0.4));
    this.group.add(grp);

    const names = ['Épave Frégate Orion', 'Cargo Dérivant Hélios', 'Épave Corvette Boréale'];
    const yields: Partial<ResourceCargo> = {
      titane: rng.int(24, 46),
      silicium: rng.int(16, 32),
      plasma: rng.int(10, 22),
      quantique: rng.int(1, 3),
      credits: rng.int(120, 260),
    };

    this.wrecks.push({
      id: `wreck-${this.encounterCounter}-${idx}-${rng.int(100, 9999)}`,
      name: names[idx % names.length],
      group: grp,
      beaconLight,
      pos: pos.clone(),
      rotSpeed: rng.range(0.05, 0.14),
      radius: 22,
      progress: 0,
      looted: false,
      yields,
    });
  }

  private clearDynamicEntities(): void {
    const disposeGroup = (grp: THREE.Object3D) => {
      grp.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
          else mesh.material?.dispose();
        }
      });
      this.group.remove(grp);
    };

    for (let i = 0; i < this.enemies.length; i++) this.disposeEnemy(this.enemies[i]);
    for (let i = 0; i < this.asteroids.length; i++) disposeGroup(this.asteroids[i].mesh);
    for (let i = 0; i < this.wrecks.length; i++) disposeGroup(this.wrecks[i].group);
    this.enemies.length = 0;
    this.asteroids.length = 0;
    this.wrecks.length = 0;

    for (let i = 0; i < this.bolts.length; i++) this.bolts[i].active = false;
    for (let i = 0; i < this.missiles.length; i++) this.missiles[i].active = false;
    for (let i = 0; i < this.lootPods.length; i++) {
      if (!this.lootPods[i].isSalvageBeacon) this.lootPods[i].active = false;
    }
    this.lockedTargetId = null;
    this.lockProgress = 0;
    this.gimbalActive = false;
    this.gimbalSmoothedInit = false;
    this.leadSmoothedId = null;
  }

  // --- Weapon & VFX Spawners ---

  public consumeCameraShake(): number {
    const v = this.cameraShakeImpulse;
    this.cameraShakeImpulse = 0;
    return v;
  }

  private spawnMuzzleFlash(pos: THREE.Vector3, scale: number, colorHex: number): void {
    const mf = this.muzzles[this.muzzleCursor % MAX_MUZZLES];
    this.muzzleCursor = (this.muzzleCursor + 1) % MAX_MUZZLES;
    mf.active = true;
    mf.pos.copy(pos);
    mf.age = 0;
    mf.duration = 0.085;
    mf.scale = scale;
    mf.color.setHex(colorHex);
  }

  private spawnTrailPuff(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    baseScale: number,
    colorHex: number,
    duration = 0.65,
  ): void {
    const tr = this.trails[this.trailCursor % MAX_TRAILS];
    this.trailCursor = (this.trailCursor + 1) % MAX_TRAILS;
    tr.active = true;
    tr.pos.copy(pos);
    tr.vel.copy(vel);
    tr.age = 0;
    tr.duration = duration;
    tr.baseScale = baseScale;
    tr.color.setHex(colorHex);
  }

  private spawnBolt(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    damage: number,
    fromPlayer: boolean,
    colorHex: number,
    isPvpVisual = false,
    caliber = 1.0,
  ): void {
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        b.active = true;
        b.fromPlayer = fromPlayer;
        b.isPvpVisual = isPvpVisual;
        b.pos.copy(origin);
        b.dir.copy(dir).normalize();
        b.vel.copy(b.dir).multiplyScalar(speed);
        b.damage = damage;
        b.life = this.stats.laserRange / Math.max(200, speed);
        b.caliber = caliber;
        b.color.setHex(colorHex);
        return;
      }
    }
  }

  public spawnRemoteTracer(origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.spawnBolt(origin, dir, 1080, 0, false, 0xc084fc, true, 1.15);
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
    speed: number,
  ): void {
    for (let i = 0; i < MAX_MISSILES; i++) {
      const m = this.missiles[i];
      if (!m.active) {
        m.active = true;
        m.fromPlayer = fromPlayer;
        m.pos.copy(origin);
        m.vel.copy(initDir).normalize().multiplyScalar(speed * 0.78);
        m.targetId = targetId;
        m.pvpTargetSlot = pvpTargetSlot;
        m.damage = damage;
        m.speed = speed;
        m.life = 8.0;
        m.trailAccum = 0;
        this.spawnMuzzleFlash(origin, 2.2, fromPlayer ? 0xfbbf24 : 0xf43f5e);
        return;
      }
    }
  }

  private spawnExplosion(pos: THREE.Vector3, maxScale: number, colorHex: number, large = false): void {
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const fx = this.explosions[i];
      if (!fx.active) {
        fx.active = true;
        fx.pos.copy(pos);
        fx.age = 0;
        fx.duration = large ? 1.15 : 0.72;
        fx.maxScale = maxScale * (large ? 1.35 : 1.18);
        fx.hasShockwave = true;
        // Deterministic angled shockwave plane orientation
        const h = hashInt(Math.round(pos.x * 13 + pos.y * 29 + pos.z * 47) ^ i);
        const ax = hashToUnit(h) * Math.PI;
        const ay = hashToUnit(h ^ 0x9e3779b9) * Math.PI;
        fx.tiltQuat.setFromEuler(new THREE.Euler(ax, ay, 0));
        fx.color.setHex(colorHex);
        // Burst hot plasma debris sparks into the trail pool
        const sparkCount = large ? 10 : 5;
        for (let s = 0; s < sparkCount; s++) {
          const sh = hashInt(h + s * 7919);
          const theta = hashToUnit(sh) * Math.PI * 2;
          const phi = Math.acos(2 * hashToUnit(sh ^ 0x517cc1b7) - 1);
          const spd = (large ? 72 : 44) * (0.45 + hashToUnit(sh ^ 0x2c1b3c6d));
          _v4.set(
            Math.sin(phi) * Math.cos(theta) * spd,
            Math.cos(phi) * spd,
            Math.sin(phi) * Math.sin(theta) * spd,
          );
          this.spawnTrailPuff(pos, _v4, large ? 2.4 : 1.45, s % 2 === 0 ? colorHex : 0xfff7ed, large ? 0.85 : 0.52);
        }
        this.audio.playExplosion(large);
        return;
      }
    }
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

  private damagePlayer(amount: number, shipPos: THREE.Vector3, impactWorldDir?: THREE.Vector3): void {
    if (this.destroyedTimer > 0) return;
    this.shieldDelayTimer = this.stats.shieldDelaySec;
    let rem = amount;
    if (this.shield > 0) {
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
      this.hull = Math.max(0, this.hull - rem * this.stats.hullDamageMult);
      this.damageFlash = Math.min(1, this.damageFlash + 0.85);
      this.audio.playHit(false, true);
    }
    if (this.hull <= 0) {
      this.triggerPlayerDeath(shipPos);
    }
  }

  private triggerPlayerDeath(shipPos: THREE.Vector3): void {
    this.destroyedTimer = 3.2;
    this.miningActive = false;
    this.beamGroup.visible = false;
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

    let rem = amount;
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
      this.audio.playHit(true, false);
    }
    if (rem > 0) {
      e.hp -= rem;
      this.audio.playHit(false, false);
    }

    if (e.hp <= 0) {
      const isCorvette = e.arch === 'corvette';
      this.spawnExplosion(e.pos, isCorvette ? 46 : 26, isCorvette ? 0xf59e0b : 0xf97316, isCorvette);
      const bounty: Partial<ResourceCargo> = isCorvette
        ? { titane: 32, silicium: 18, plasma: 18, quantique: 2, credits: 240 }
        : e.isAerial
          ? { titane: 14, silicium: 16, plasma: 8, credits: 115 }
          : { titane: 18, plasma: 12, credits: 130 };
      this.scatterLoot(e.pos, bounty, 'kill', hashInt(this.systemSeed + Math.round(e.pos.x * 13)));
      this.callbacks.onEnemyDestroyed(isCorvette ? 'corvette' : e.isAerial ? 'aerial' : 'space');

      if (this.lockedTargetId === e.id) {
        this.lockedTargetId = null;
        this.lockProgress = 0;
      }
      this.disposeEnemy(e);
      this.enemies.splice(idx, 1);
    }
  }

  private damageAsteroid(idx: number, amount: number): void {
    const a = this.asteroids[idx];
    if (!a) return;
    a.hp -= amount;
    a.hitFlash = 0.12;
    if (a.hp <= 0) {
      this.spawnExplosion(a.pos, a.radius * 1.45, a.kind === 'plasma' ? 0xf59e0b : 0x38bdf8, false);
      this.scatterLoot(a.pos, a.yields, 'asteroid', hashInt(this.systemSeed + Math.round(a.pos.z * 17)));
      this.callbacks.onAsteroidMined();
      a.mesh.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material?.dispose();
        }
      });
      this.group.remove(a.mesh);
      this.asteroids.splice(idx, 1);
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
    blasterCaliber?: number;
    camera: THREE.PerspectiveCamera;
    fireLaser: boolean;
    fireMissile: boolean;
    mineBeam: boolean;
    inHyperspace: boolean;
    planetCtx: PlanetAtmosphereContext;
    pvpTargets: PvpTargetProxy[];
  }): CombatTelemetry {
    const {
      dt,
      shipPos,
      shipVel,
      shipQuat,
      shipScale,
      weaponHardpoints,
      blasterCaliber = 1.0,
      camera,
      fireLaser,
      fireMissile,
      mineBeam,
      inHyperspace,
      planetCtx,
      pvpTargets,
    } = params;
    this.elapsed += dt;

    // Decay HUD feedback timers
    this.hitMarkerAlpha = Math.max(0, this.hitMarkerAlpha - dt * 3.8);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
    this.shieldFlash = Math.max(0, this.shieldFlash - dt * 2.6);
    this.recentLootAge += dt;

    // Handle Destruction & Respawn countdown
    if (this.destroyedTimer > 0) {
      this.destroyedTimer = Math.max(0, this.destroyedTimer - dt);
      this.updateExplosions(dt);
      this.syncPoolInstances();
      if (this.destroyedTimer <= 0) {
        this.shield = this.stats.maxShield;
        this.hull = this.stats.maxHull;
        this.weaponHeat = 0;
        this.overheated = false;
        this.missileAmmo = this.stats.missileMaxAmmo;
        this.callbacks.onPlayerRespawn();
      }
      return this.buildTelemetry(dt, shipPos, shipVel, camera, pvpTargets, planetCtx);
    }

    // Compute live planet hostility for orbital scanner warning
    this.currentPlanetHostile = isPlanetHostile(this.systemSeed, planetCtx.planetKey, this.threatLevel);

    // Dynamic world refresh when player cruises > 6.5 km away from old asteroid/wreck cluster
    _fwd.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    _right.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    _up.set(0, 1, 0).applyQuaternion(shipQuat).normalize();

    if (!inHyperspace && shipPos.distanceTo(this.worldAnchor) > 6500 && this.enemies.length === 0) {
      this.populateAroundShip(this.systemSeed, shipPos, planetCtx, _fwd);
    }

    // Spawn aerial squadron ONLY on genuinely HOSTILE planets (~20% of planets), never ambushing peaceful worlds!
    if (!inHyperspace && planetCtx.inAtmosphere && planetCtx.center && !planetCtx.inGasGiant) {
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

    // Shield regeneration
    if (this.shieldDelayTimer > 0) {
      this.shieldDelayTimer = Math.max(0, this.shieldDelayTimer - dt);
    } else if (this.shield < this.stats.maxShield) {
      this.shield = Math.min(this.stats.maxShield, this.shield + this.stats.shieldRegenPerSec * dt);
    }

    // Weapon heat cooling & missile auto-reload
    this.laserCooldownTimer = Math.max(0, this.laserCooldownTimer - dt);
    this.missileFireCooldown = Math.max(0, this.missileFireCooldown - dt);
    if (!fireLaser || this.overheated) {
      this.weaponHeat = Math.max(0, this.weaponHeat - this.stats.laserCoolRate * dt * (this.overheated ? 1.15 : 1));
      if (this.overheated && this.weaponHeat <= 0.22) this.overheated = false;
    } else {
      this.weaponHeat = Math.max(0, this.weaponHeat - this.stats.laserCoolRate * 0.25 * dt);
    }

    if (this.missileAmmo < this.stats.missileMaxAmmo) {
      this.missileReloadTimer += dt;
      if (this.missileReloadTimer >= this.stats.missileReloadSec) {
        this.missileReloadTimer = 0;
        this.missileAmmo += 1;
      }
    } else {
      this.missileReloadTimer = 0;
    }

    // Update Enemies BEFORE lock-on & gimbal so weapons, gimbal diamond, lead-pip & brackets share exact same-frame positions
    this.updateEnemies(dt, shipPos, shipVel, _fwd, planetCtx);

    // Update Lock-On candidate & 25-degree smart Gimbal aim point with smooth 3D damping + cone hysteresis
    const activeLock = this.updateLockOn(dt, shipPos, _fwd, pvpTargets);
    const laserSpeed = Math.max(1280, this.stats.laserSpeed * 1.18);

    const wasGimbalActive = this.gimbalActive;
    this.gimbalActive = false;
    if (activeLock && activeLock.dist <= this.stats.laserRange * 1.18) {
      const tFlight = Math.min(1.8, activeLock.dist / laserSpeed);
      _v3.copy(activeLock.pos).addScaledVector(activeLock.vel, tFlight);
      _v2.copy(_v3).sub(shipPos).normalize();
      // Cone hysteresis: acquire at ~25° (0.905), hold to ~30° (0.865) so gimbal never flickers at cone edge
      const coneDot = wasGimbalActive ? 0.865 : 0.905;
      if (_v2.dot(_fwd) >= coneDot) {
        this.gimbalActive = true;
        this.gimbalWorldPoint.copy(_v3);
        if (!this.gimbalSmoothedInit || !wasGimbalActive) {
          this.gimbalSmoothedPoint.copy(_v3);
          this.gimbalSmoothedInit = true;
        } else {
          const gAlpha = 1 - Math.exp(-18 * dt);
          this.gimbalSmoothedPoint.lerp(_v3, gAlpha);
        }
      }
    }
    if (!this.gimbalActive) {
      this.gimbalSmoothedInit = false;
    }

    // Player Gimballed Multi-Blaster Plasma Salvo (2, 4, 6, or 8 cannons scaled to ship volume + global scale)
    if (!inHyperspace && fireLaser && !this.overheated && this.laserCooldownTimer <= 0) {
      this.laserCooldownTimer = this.stats.laserCooldown;
      this.weaponHeat = Math.min(1, this.weaponHeat + this.stats.laserHeatPerShot);
      if (this.weaponHeat >= 0.995) this.overheated = true;

      const aimDir = _v2.copy(_fwd);
      if (this.gimbalActive) {
        aimDir.copy(this.gimbalWorldPoint).sub(shipPos).normalize();
      }

      const cal = Math.max(0.95, Math.min(2.15, blasterCaliber));
      const hasHardpoints = weaponHardpoints && weaponHardpoints.length >= 2;
      const totalBarrels = hasHardpoints ? weaponHardpoints.length : 2;
      // Fire 2 barrels for 2-gun ships, 4 simultaneous barrels for 4-gun ships,
      // and rapid alternating 4-barrel volleys for 6-8 gun heavy ships so every barrel blazes!
      const salvoBarrels = totalBarrels >= 4 ? 4 : 2;
      // Big multi-blaster ships pack genuinely heavier punch (+12% per extra pair) without trivializing combat
      const pairCount = Math.max(1, Math.floor(totalBarrels / 2));
      const totalSalvoDmg = this.stats.laserDamage * (1.55 + (pairCount - 1) * 0.28);
      const perBoltDmg = totalSalvoDmg / salvoBarrels;

      for (let b = 0; b < salvoBarrels; b++) {
        if (hasHardpoints) {
          const idx = (this.hardpointCursor + b) % totalBarrels;
          _v1.copy(weaponHardpoints[idx]).applyQuaternion(shipQuat).add(shipPos);
        } else {
          const wingOff = 2.4 * shipScale;
          const side = b % 2 === 0 ? this.laserWingToggle : -this.laserWingToggle;
          _v1
            .copy(shipPos)
            .addScaledVector(_fwd, 4.6 * shipScale)
            .addScaledVector(_right, side * wingOff)
            .addScaledVector(_up, -0.35 * shipScale);
        }
        const boltDir = this.gimbalActive ? _v3.copy(this.gimbalWorldPoint).sub(_v1).normalize() : aimDir;
        const boltColor = b % 2 === 0 ? 0x38bdf8 : 0xbae6fd;
        this.spawnBolt(_v1, boltDir, laserSpeed, perBoltDmg, true, boltColor, false, cal);
        this.spawnMuzzleFlash(_v1, 1.15 * cal, boltColor);
      }

      this.hardpointCursor = (this.hardpointCursor + (totalBarrels > 4 ? 2 : 0)) % Math.max(1, totalBarrels);
      this.laserWingToggle = -this.laserWingToggle;
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.14 * Math.min(1.8, cal));

      this.audio.playLaser(false);
      this.callbacks.onPlayerFiredLaser();
    }

    // Player Guided Shockwave Missile Launch
    if (!inHyperspace && fireMissile && this.missileAmmo > 0 && this.missileFireCooldown <= 0) {
      this.missileAmmo -= 1;
      this.missileFireCooldown = 0.58;
      const launchSide = this.missileAmmo % 2 === 0 ? 1 : -1;
      _v1
        .copy(shipPos)
        .addScaledVector(_fwd, 5.4 * shipScale)
        .addScaledVector(_right, launchSide * 1.8 * shipScale)
        .addScaledVector(_up, -1.25 * shipScale);
      const locked = activeLock && this.lockProgress >= 0.96;
      this.spawnMissile(
        _v1,
        this.gimbalActive ? _v2.copy(this.gimbalWorldPoint).sub(_v1).normalize() : _fwd,
        true,
        locked && !activeLock.isPvp ? activeLock.id : null,
        locked && activeLock.isPvp ? activeLock.pvpSlot : -1,
        this.stats.missileDamage * 1.15,
        Math.max(480, this.stats.missileSpeed * 1.1),
      );
      this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.45);
      this.audio.playMissileLaunch();
    }

    // Mining & Tractor Beam
    this.updateMiningAndTractor(dt, shipPos, _fwd, shipScale, !inHyperspace && mineBeam);

    // Update Asteroids & Wrecks rotation
    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      a.mesh.rotateOnAxis(a.rotAxis, a.rotSpeed * dt);
      if (a.hitFlash > 0) a.hitFlash = Math.max(0, a.hitFlash - dt);
    }
    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      w.group.rotation.y += w.rotSpeed * dt;
      if (!w.looted) {
        const pulse = 0.6 + 0.55 * Math.sin(this.elapsed * 4.5 + i);
        w.beaconLight.scale.setScalar(pulse);
      } else {
        w.beaconLight.visible = false;
      }
    }

    // Update Projectiles, Homing Missiles, Loot Pods & Explosions
    this.updateBolts(dt, shipPos, pvpTargets);
    this.updateMissiles(dt, shipPos, pvpTargets);
    this.updateLootPods(dt, shipPos, !inHyperspace && mineBeam);
    this.updateExplosions(dt);
    this.syncPoolInstances();

    return this.buildTelemetry(dt, shipPos, shipVel, camera, pvpTargets, planetCtx);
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
      if (dist > (isManual ? 4800 : 3800)) continue;
      _v1.copy(e.pos).sub(shipPos).divideScalar(Math.max(1, dist));
      const dot = _v1.dot(shipFwd);
      // Hysteresis: wider 44° retention cone (0.72) for currently locked ship vs 36° (0.81) to acquire new target
      const minDot = isCurrent ? 0.72 : 0.81;
      if (dot < minDot && !isManual) continue;
      const stickBonus = isManual ? 0.75 : isCurrent ? 0.18 : 0;
      const score = dot - dist * 0.00009 + stickBonus;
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
        if (dist > (isManual ? 4800 : 3800)) continue;
        _v1.copy(p.pos).sub(shipPos).divideScalar(Math.max(1, dist));
        const dot = _v1.dot(shipFwd);
        const minDot = isCurrent ? 0.72 : 0.82;
        if (dot < minDot && !isManual) continue;
        const stickBonus = isManual ? 0.75 : isCurrent ? 0.18 : 0.06;
        const score = dot - dist * 0.00009 + stickBonus;
        if (score > bestScore) {
          bestScore = score;
          best = { id: allyId, name: p.callsign, pos: p.pos, vel: p.vel, dist, isPvp: true, pvpSlot: p.slot };
        }
      }
    }

    if (!best) {
      this.lockedTargetId = null;
      this.lockProgress = Math.max(0, this.lockProgress - dt * 2.0);
      return null;
    }

    if (best.id !== this.lockedTargetId) {
      this.lockedTargetId = best.id;
      this.lockProgress = 0;
    }

    // Missile lock cone with hysteresis (acquire inside 26°, hold out to 30.5°) so lock ring never stutters
    const aimDot = _v1.copy(best.pos).sub(shipPos).normalize().dot(shipFwd);
    const inAcquireCone = aimDot > 0.895 && best.dist < 2800;
    const inHoldCone = aimDot > 0.86 && best.dist < 3050;
    if (inAcquireCone) {
      const prev = this.lockProgress;
      this.lockProgress = Math.min(1, this.lockProgress + dt / this.stats.missileLockSec);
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

  private updateMiningAndTractor(
    dt: number,
    shipPos: THREE.Vector3,
    shipFwd: THREE.Vector3,
    shipScale: number,
    active: boolean,
  ): void {
    this.miningActive = active;
    this.miningTargetName = '';
    this.miningProgress = 0;

    if (!active) {
      this.beamGroup.visible = false;
      this.audio.setMiningBeam(false, false);
      return;
    }

    // Find best asteroid or unlooted wreck within mining cone & range
    const range = this.stats.miningRange;
    let bestPos: THREE.Vector3 | null = null;
    let bestDist = range;
    let bestAstIdx = -1;
    let bestWreckIdx = -1;

    for (let i = 0; i < this.wrecks.length; i++) {
      const w = this.wrecks[i];
      if (w.looted) continue;
      const d = w.pos.distanceTo(shipPos) - w.radius;
      if (d > range) continue;
      _v1.copy(w.pos).sub(shipPos).normalize();
      if (_v1.dot(shipFwd) < 0.84) continue;
      if (d < bestDist) {
        bestDist = d;
        bestPos = w.pos;
        bestWreckIdx = i;
        bestAstIdx = -1;
      }
    }

    for (let i = 0; i < this.asteroids.length; i++) {
      const a = this.asteroids[i];
      const d = a.pos.distanceTo(shipPos) - a.radius;
      if (d > range) continue;
      _v1.copy(a.pos).sub(shipPos).normalize();
      if (_v1.dot(shipFwd) < 0.84) continue;
      if (d < bestDist) {
        bestDist = d;
        bestPos = a.pos;
        bestAstIdx = i;
        bestWreckIdx = -1;
      }
    }

    const beamOrigin = _v2.copy(shipPos).addScaledVector(shipFwd, 5.2 * shipScale);
    let beamEnd: THREE.Vector3;
    let hitting = false;

    if (bestWreckIdx >= 0 && bestPos) {
      const w = this.wrecks[bestWreckIdx];
      hitting = true;
      w.progress = Math.min(1, w.progress + dt * 0.34 * this.stats.miningPower);
      this.miningTargetName = w.name;
      this.miningProgress = w.progress;
      beamEnd = bestPos;

      if (w.progress >= 1 && !w.looted) {
        w.looted = true;
        this.spawnExplosion(w.pos, 22, 0x34d399, false);
        this.scatterLoot(w.pos, w.yields, 'wreck', hashInt(this.systemSeed + bestWreckIdx * 1009));
        this.callbacks.onWreckLooted();
      }
    } else if (bestAstIdx >= 0 && bestPos) {
      const a = this.asteroids[bestAstIdx];
      hitting = true;
      this.miningTargetName = a.name;
      this.miningProgress = 1 - Math.max(0, a.hp / a.maxHp);
      beamEnd = bestPos;
      this.damageAsteroid(bestAstIdx, 42 * this.stats.miningPower * dt);
    } else {
      beamEnd = _v3.copy(beamOrigin).addScaledVector(shipFwd, range * 0.55);
    }

    const beamLen = Math.max(4, beamOrigin.distanceTo(beamEnd));
    this.beamGroup.visible = true;
    this.beamGroup.position.copy(beamOrigin);
    this.beamGroup.lookAt(beamEnd);
    this.beamOuter.scale.set(1 + 0.14 * Math.sin(this.elapsed * 24), 1 + 0.14 * Math.cos(this.elapsed * 24), beamLen);
    this.beamInner.scale.set(1, 1, beamLen);
    this.beamImpact.visible = hitting;
    this.beamImpact.position.set(0, 0, beamLen);
    this.beamImpact.scale.setScalar(0.85 + 0.35 * Math.sin(this.elapsed * 30));

    this.audio.setMiningBeam(true, hitting);
  }

  private updateEnemies(
    dt: number,
    shipPos: THREE.Vector3,
    shipVel: THREE.Vector3,
    shipFwd: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext,
  ): void {
    let activeShootersThisFrame = 0;
    const aggroDist = this.threatLevel === 'pirate' ? 1650 : 1020;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const toPlayer = _v1.copy(shipPos).sub(e.pos);
      const dist = toPlayer.length();

      // Despawn stale aerial units when player leaves atmosphere
      if (e.isAerial && (!planetCtx.inAtmosphere || dist > 5500)) {
        this.disposeEnemy(e);
        this.enemies.splice(i, 1);
        continue;
      }

      // Enemy shield regen + live 3D Hex Shield Dome update
      let enemyRegen = false;
      if (e.shieldRegenDelay > 0) {
        e.shieldRegenDelay -= dt;
      } else if (e.shield < e.maxShield) {
        e.shield = Math.min(e.maxShield, e.shield + 5.5 * dt);
        enemyRegen = true;
      }
      e.shieldRig.update(dt, this.elapsed, e.shield / Math.max(1, e.maxShield), enemyRegen);

      if (dist < aggroDist) {
        if (!e.aggro) {
          e.aggro = true;
          e.aiPhase = 'attack_pass';
          e.phaseTimer = 4.8;
        }
      }
      if (dist > 3600) {
        e.aggro = false;
        e.aiPhase = 'patrol';
      }

      // Fair, readable dogfight speeds & turn rates so the player can ALWAYS out-turn & track them!
      const maxSpeed = e.arch === 'corvette' ? 84 : e.isAerial ? 136 : 118;
      const desiredDir = _v2;

      if (!e.aggro || e.aiPhase === 'patrol') {
        e.patrolPhase += dt * 0.28;
        const tx = e.patrolAnchor.x + Math.cos(e.patrolPhase) * 320;
        const ty = e.patrolAnchor.y + Math.sin(e.patrolPhase * 1.2) * 70;
        const tz = e.patrolAnchor.z + Math.sin(e.patrolPhase) * 320;
        desiredDir.set(tx - e.pos.x, ty - e.pos.y, tz - e.pos.z).normalize();
      } else {
        const dirToP = _v3.copy(toPlayer).divideScalar(Math.max(1, dist));
        const perp = _v4.crossVectors(dirToP, _upAxis);
        if (perp.lengthSq() < 0.01) perp.set(1, 0, 0);
        perp.normalize().multiplyScalar(e.strafeSign);

        // Detect if enemy is lingering behind the player's tail — force an overshoot right PAST the player's front!
        const playerToEnemyDot = -dirToP.dot(shipFwd); // < 0 means enemy is BEHIND player
        e.phaseTimer -= dt;

        if (e.aiPhase === 'attack_pass') {
          // Aim slightly ahead of player's nose so passes cross in front of the canopy!
          const targetPt = _v4
            .copy(shipPos)
            .addScaledVector(shipFwd, 190)
            .addScaledVector(perp, 110 * e.strafeSign);
          desiredDir.copy(targetPt).sub(e.pos).normalize();

          // If too close, stuck behind player, or pass timer elapsed -> OVERSHOOT ahead into player's view!
          if (dist < 360 || (playerToEnemyDot < -0.15 && dist < 820) || e.phaseTimer <= 0) {
            e.aiPhase = 'overshoot';
            e.phaseTimer = e.arch === 'corvette' ? 4.2 : 3.4;
            // Fly forward past the player's windshield at a slight lateral angle so the player gets a juicy shot!
            e.overshootDir
              .copy(shipFwd)
              .multiplyScalar(1.0)
              .addScaledVector(perp, 0.32 * e.strafeSign)
              .addScaledVector(_upAxis, 0.12)
              .normalize();
          }
        } else if (e.aiPhase === 'overshoot') {
          desiredDir.copy(e.overshootDir);
          if (e.phaseTimer <= 0 || dist > 860) {
            e.aiPhase = 'regroup';
            e.phaseTimer = 2.6;
            e.strafeSign = -e.strafeSign;
          }
        } else {
          // 'regroup': wide cinematic banking turn at 650-950m before re-entering attack pass
          desiredDir.copy(perp).multiplyScalar(0.72).addScaledVector(dirToP, 0.45).normalize();
          if (e.phaseTimer <= 0 || (dist > 620 && playerToEnemyDot > 0.25)) {
            e.aiPhase = 'attack_pass';
            e.phaseTimer = 5.4;
          }
        }
      }

      // Planetary aerial ground-clearance & aerodynamic altitude band
      let localUp = _upAxis;
      if (e.isAerial && planetCtx.center) {
        localUp = _up.copy(e.pos).sub(planetCtx.center).normalize();
        const alt = e.pos.distanceTo(planetCtx.center) - planetCtx.radiusMeters;
        if (alt < 200) {
          desiredDir.addScaledVector(localUp, 1.35).normalize();
        } else if (alt > 1650) {
          desiredDir.addScaledVector(localUp, -0.55).normalize();
        }
      }

      // Smooth human-beatable velocity steering
      const turnRate = e.arch === 'corvette' ? 1.15 : e.isAerial ? 1.95 : 1.75;
      const targetSpeed = e.aiPhase === 'overshoot' ? maxSpeed * 1.12 : e.aiPhase === 'patrol' ? maxSpeed * 0.55 : maxSpeed;
      e.vel.lerp(desiredDir.multiplyScalar(targetSpeed), 1 - Math.exp(-turnRate * dt));
      e.pos.addScaledVector(e.vel, dt);

      // Keep clear of planet interior
      if (planetCtx.center && planetCtx.radiusMeters > 0) {
        const dCenter = e.pos.distanceTo(planetCtx.center);
        const minR = planetCtx.radiusMeters + 135;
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
        e.quat.slerp(_quat, 1 - Math.exp(-3.8 * dt));
      }
      e.group.position.copy(e.pos);
      e.group.quaternion.copy(e.quat);

      const thrustNorm = Math.min(1, e.vel.length() / Math.max(1, maxSpeed));
      e.assembly.updateThrusters(
        thrustNorm,
        e.aiPhase === 'overshoot' ? 0.55 : 0.12,
        0,
        { forward: thrustNorm, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 },
        this.elapsed + i * 1.3,
      );

      // Fair Enemy Weapons Firing: only during attack_pass, max 2 active shooters at once, never blind-spamming from behind
      if (e.aggro && e.aiPhase === 'attack_pass' && dist > 220 && dist < 1550 && this.destroyedTimer <= 0) {
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0 && activeShootersThisFrame < 2) {
          const enemyFwd = _v4.set(0, 0, -1).applyQuaternion(e.quat);
          const dirToP = _v3.copy(shipPos).addScaledVector(shipVel, (dist / 840) * 0.65).sub(e.pos).normalize();
          if (enemyFwd.dot(dirToP) > 0.84) {
            activeShootersThisFrame += 1;
            const boltDmg = e.arch === 'corvette' ? 14 : e.isAerial ? 8 : 9;
            this.spawnBolt(e.pos, dirToP, 720, boltDmg, false, e.faction.boltColorHex);
            this.audio.playLaser(true);
            e.fireCooldown = e.arch === 'corvette' ? 0.85 : 1.25;
          } else {
            e.fireCooldown = 0.35;
          }
        }

        if (e.arch === 'corvette') {
          e.missileCooldown -= dt;
          if (e.missileCooldown <= 0 && dist > 450 && dist < 1450) {
            const dirToP = _v3.copy(shipPos).sub(e.pos).normalize();
            this.spawnMissile(e.pos, dirToP, false, 'player', -1, 26, 240);
            e.missileCooldown = 10.5;
          }
        }
      }
    }
  }

  private updateBolts(dt: number, shipPos: THREE.Vector3, pvpTargets: PvpTargetProxy[]): void {
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      b.life -= dt;
      if (b.life <= 0) {
        b.active = false;
        continue;
      }
      b.pos.addScaledVector(b.vel, dt);

      if (b.isPvpVisual) continue;

      if (b.fromPlayer) {
        // Generous enemy hit sphere so gimballed dogfighting feels crisp & rewarding
        let hit = false;
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          const hitR = e.radius + 11.5;
          if (b.pos.distanceToSquared(e.pos) <= hitR * hitR) {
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
            if (b.pos.distanceToSquared(p.pos) <= (p.radius + 12) * (p.radius + 12)) {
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
        // Lasers can also chip mineable asteroids
        for (let j = this.asteroids.length - 1; j >= 0; j--) {
          const a = this.asteroids[j];
          if (b.pos.distanceToSquared(a.pos) <= (a.radius + 5) * (a.radius + 5)) {
            this.damageAsteroid(j, b.damage * 0.45);
            b.active = false;
            break;
          }
        }
      } else {
        // Enemy bolt vs player ship (pass exact impact direction for 3D hex shield ripple!)
        if (b.pos.distanceToSquared(shipPos) <= 13.5 * 13.5) {
          const hitDir = _v4.copy(b.pos).sub(shipPos);
          if (hitDir.lengthSq() < 0.01) hitDir.copy(b.dir).negate();
          this.damagePlayer(b.damage, shipPos, hitDir);
          b.active = false;
        }
      }
    }
  }

  private updateMissiles(dt: number, shipPos: THREE.Vector3, pvpTargets: PvpTargetProxy[]): void {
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
        const e = this.enemies.find((en) => en.id === m.targetId);
        if (e) targetPos = e.pos;
      } else {
        // Auto-acquire nearest enemy ahead
        let bestD = 420;
        for (let j = 0; j < this.enemies.length; j++) {
          const d = this.enemies[j].pos.distanceTo(m.pos);
          if (d < bestD) {
            bestD = d;
            m.targetId = this.enemies[j].id;
            targetPos = this.enemies[j].pos;
          }
        }
      }

      if (targetPos) {
        _v1.copy(targetPos).sub(m.pos).normalize();
        const curDir = _v2.copy(m.vel).normalize();
        curDir.lerp(_v1, 1 - Math.exp(-6.2 * dt)).normalize();
        m.vel.copy(curDir).multiplyScalar(m.speed);
      }

      m.pos.addScaledVector(m.vel, dt);

      // Emit glowing ion & plasma contrail behind the missile
      m.trailAccum += dt;
      if (m.trailAccum >= 0.022) {
        m.trailAccum = 0;
        _v3.copy(m.vel).multiplyScalar(-0.08);
        this.spawnTrailPuff(
          m.pos,
          _v3,
          m.fromPlayer ? 1.65 : 1.4,
          m.fromPlayer ? 0xfbbf24 : 0xf43f5e,
          0.58,
        );
      }

      if (m.fromPlayer) {
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (m.pos.distanceToSquared(e.pos) <= (e.radius + 16) * (e.radius + 16)) {
            this.spawnExplosion(m.pos, 26, 0x38bdf8, true);
            this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.72);
            this.damageEnemy(j, m.damage, m.pos);
            m.active = false;
            break;
          }
        }
        if (m.active && m.pvpTargetSlot >= 0 && this.pvpEnabled) {
          const p = pvpTargets.find((t) => t.slot === m.pvpTargetSlot);
          if (p && m.pos.distanceToSquared(p.pos) <= (p.radius + 16) * (p.radius + 16)) {
            this.spawnExplosion(m.pos, 26, 0xc084fc, true);
            this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.68);
            this.hitMarkerAlpha = 1.0;
            this.callbacks.onPvpHitDealt(p.slot, Math.round(m.damage));
            m.active = false;
          }
        }
      } else {
        if (m.pos.distanceToSquared(shipPos) <= 16 * 16) {
          this.spawnExplosion(m.pos, 22, 0xef4444, true);
          this.cameraShakeImpulse = Math.max(this.cameraShakeImpulse, 0.95);
          const hitDir = _v4.copy(m.pos).sub(shipPos);
          this.damagePlayer(m.damage, shipPos, hitDir);
          m.active = false;
        }
      }
    }
  }

  private updateLootPods(dt: number, shipPos: THREE.Vector3, tractorActive: boolean): void {
    const pullRange = tractorActive ? this.stats.tractorRange : 135;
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
        const pullSpeed = tractorActive ? 210 : 88;
        p.vel.lerp(_v1.multiplyScalar(pullSpeed), 1 - Math.exp(-5.0 * dt));
      }

      p.pos.addScaledVector(p.vel, dt);

      if (dist <= 30) {
        p.active = false;
        const rare = (p.gain.quantique ?? 0) > 0 || p.isSalvageBeacon;
        this.audio.playLootPickup(rare);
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
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const fx = this.explosions[i];
      if (!fx.active) continue;
      fx.age += dt;
      if (fx.age >= fx.duration) {
        fx.active = false;
      }
    }
    for (let i = 0; i < MAX_MUZZLES; i++) {
      const mf = this.muzzles[i];
      if (!mf.active) continue;
      mf.age += dt;
      if (mf.age >= mf.duration) mf.active = false;
    }
    for (let i = 0; i < MAX_TRAILS; i++) {
      const tr = this.trails[i];
      if (!tr.active) continue;
      tr.age += dt;
      if (tr.age >= tr.duration) {
        tr.active = false;
        continue;
      }
      tr.pos.addScaledVector(tr.vel, dt);
      tr.vel.multiplyScalar(Math.exp(-2.2 * dt));
    }
  }

  private syncPoolInstances(): void {
    // Dual-layer Plasma Bolts (bright core + wide colored halo)
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        _mat.makeScale(0, 0, 0);
        this.boltInst.setMatrixAt(i, _mat);
        this.boltHaloInst.setMatrixAt(i, _mat);
      } else {
        const c = b.caliber;
        _quat.setFromUnitVectors(_v4.set(0, 0, -1), b.dir);
        _scale.set(c, c, 0.85 + c * 0.35);
        _mat.compose(b.pos, _quat, _scale);
        this.boltInst.setMatrixAt(i, _mat);
        _color.copy(b.color).lerp(_v1.set(1, 1, 1) as unknown as THREE.Color, 0);
        _color.setRGB(
          Math.min(1.6, b.color.r * 0.55 + 0.65),
          Math.min(1.6, b.color.g * 0.55 + 0.65),
          Math.min(1.6, b.color.b * 0.55 + 0.65),
        );
        this.boltInst.setColorAt(i, _color);

        _scale.set(c * 1.12, c * 1.12, 0.92 + c * 0.42);
        _mat.compose(b.pos, _quat, _scale);
        this.boltHaloInst.setMatrixAt(i, _mat);
        this.boltHaloInst.setColorAt(i, b.color);
      }
    }
    this.boltInst.instanceMatrix.needsUpdate = true;
    if (this.boltInst.instanceColor) this.boltInst.instanceColor.needsUpdate = true;
    this.boltHaloInst.instanceMatrix.needsUpdate = true;
    if (this.boltHaloInst.instanceColor) this.boltHaloInst.instanceColor.needsUpdate = true;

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
        _color.copy(mf.color).multiplyScalar(1.4 * (1 - t));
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
        _color.setHex(m.fromPlayer ? 0xfbbf24 : 0xf43f5e);
        this.missileGlowInst.setColorAt(i, _color);
      }
    }
    this.missileInst.instanceMatrix.needsUpdate = true;
    if (this.missileInst.instanceColor) this.missileInst.instanceColor.needsUpdate = true;
    this.missileGlowInst.instanceMatrix.needsUpdate = true;
    if (this.missileGlowInst.instanceColor) this.missileGlowInst.instanceColor.needsUpdate = true;

    // Missile contrails & plasma explosion sparks
    for (let i = 0; i < MAX_TRAILS; i++) {
      const tr = this.trails[i];
      if (!tr.active) {
        _mat.makeScale(0, 0, 0);
        this.trailInst.setMatrixAt(i, _mat);
      } else {
        const t = tr.age / tr.duration;
        const sc = tr.baseScale * (0.65 + t * 1.85) * (1 - t * 0.45);
        _quat.identity();
        _scale.set(sc, sc, sc);
        _mat.compose(tr.pos, _quat, _scale);
        this.trailInst.setMatrixAt(i, _mat);
        _color.copy(tr.color).multiplyScalar(Math.max(0.02, (1 - t) * (1 - t)));
        this.trailInst.setColorAt(i, _color);
      }
    }
    this.trailInst.instanceMatrix.needsUpdate = true;
    if (this.trailInst.instanceColor) this.trailInst.instanceColor.needsUpdate = true;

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

    // Multi-stage Fireball + Expanding 3D Shockwave Ring
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const fx = this.explosions[i];
      if (!fx.active) {
        _mat.makeScale(0, 0, 0);
        this.explosionInst.setMatrixAt(i, _mat);
        this.shockwaveInst.setMatrixAt(i, _mat);
      } else {
        const t = fx.age / fx.duration;
        const sc = fx.maxScale * Math.sin(Math.min(1, t) * Math.PI * 0.85);
        _quat.identity();
        _scale.set(sc, sc, sc);
        _mat.compose(fx.pos, _quat, _scale);
        this.explosionInst.setMatrixAt(i, _mat);
        _color.copy(fx.color).multiplyScalar(Math.max(0.05, (1 - t) * 1.45));
        this.explosionInst.setColorAt(i, _color);

        if (fx.hasShockwave) {
          const ringScale = fx.maxScale * (0.35 + Math.pow(t, 0.55) * 2.35);
          _scale.set(ringScale, ringScale, ringScale * (1 - t * 0.65));
          _mat.compose(fx.pos, fx.tiltQuat, _scale);
          this.shockwaveInst.setMatrixAt(i, _mat);
          _color.copy(fx.color).multiplyScalar(Math.max(0.02, Math.pow(1 - t, 1.35) * 1.6));
          this.shockwaveInst.setColorAt(i, _color);
        } else {
          _mat.makeScale(0, 0, 0);
          this.shockwaveInst.setMatrixAt(i, _mat);
        }
      }
    }
    this.explosionInst.instanceMatrix.needsUpdate = true;
    if (this.explosionInst.instanceColor) this.explosionInst.instanceColor.needsUpdate = true;
    this.shockwaveInst.instanceMatrix.needsUpdate = true;
    if (this.shockwaveInst.instanceColor) this.shockwaveInst.instanceColor.needsUpdate = true;
  }

  private projectToScreen(
    worldPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
  ): { onScreen: boolean; sx: number; sy: number; ex: number; ey: number; angleDeg: number } {
    _proj.copy(worldPos).project(camera);
    const inFront = _proj.z >= -1 && _proj.z <= 1;
    const sx = (_proj.x * 0.5 + 0.5) * 100;
    const sy = (-_proj.y * 0.5 + 0.5) * 100;
    const onScreen = inFront && sx >= 2 && sx <= 98 && sy >= 2 && sy <= 98;

    if (onScreen) {
      return { onScreen: true, sx, sy, ex: sx, ey: sy, angleDeg: 0 };
    }

    // Exact camera-space direction so targets crossing the 90° plane or behind camera NEVER flip or jump
    _camLocal.copy(worldPos).applyMatrix4(camera.matrixWorldInverse);
    let dx = _camLocal.x;
    let dy = -_camLocal.y; // screen +Y is downward
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) {
      dx = 0;
      dy = -1;
    } else {
      dx /= len;
      dy /= len;
    }

    const halfW = 43;
    const halfH = 38;
    const tx = Math.abs(dx) > 1e-4 ? halfW / Math.abs(dx) : Infinity;
    const ty = Math.abs(dy) > 1e-4 ? halfH / Math.abs(dy) : Infinity;
    const t = Math.min(tx, ty);
    const ex = THREE.MathUtils.clamp(50 + dx * t, 7, 93);
    const ey = THREE.MathUtils.clamp(50 + dy * t, 12, 88);
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return { onScreen: false, sx, sy, ex, ey, angleDeg };
  }

  private buildTelemetry(
    dt: number,
    shipPos: THREE.Vector3,
    _shipVel: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
    pvpTargets: PvpTargetProxy[],
    planetCtx: PlanetAtmosphereContext,
  ): CombatTelemetry {
    const markers: TacticalScreenMarker[] = [];
    const radarBlips: RadarTacticalBlip[] = [];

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
        const lp = this.projectToScreen(this.leadSmoothedPoint, camera);
        leadPipOnScreen = lp.onScreen;
        leadPipX = lp.sx;
        leadPipY = lp.sy;
      }

      if (dist <= 3800) {
        const p = this.projectToScreen(e.pos, camera);
        markers.push({
          id: e.id,
          kind: e.isAerial ? 'aerial' : 'enemy',
          label: e.name,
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
          colorHex: e.isAerial ? '#F97316' : '#EF4444',
        });
        radarBlips.push({
          x: e.pos.x - shipPos.x,
          z: e.pos.z - shipPos.z,
          kind: e.isAerial ? 'aerial' : 'enemy',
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
        const lp = this.projectToScreen(this.leadSmoothedPoint, camera);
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
        const p = this.projectToScreen(w.pos, camera);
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

    // Closest 4 mineable asteroids on screen (keeps HUD clean and readable!)
    const nearAst = this.asteroids
      .map((a) => ({ a, dist: a.pos.distanceTo(shipPos) }))
      .filter((x) => x.dist <= 1350)
      .sort((u, v) => u.dist - v.dist)
      .slice(0, 4);
    for (let i = 0; i < nearAst.length; i++) {
      const { a, dist } = nearAst[i];
      const p = this.projectToScreen(a.pos, camera);
      if (p.onScreen) {
        markers.push({
          id: a.id,
          kind: 'asteroid',
          label: a.name,
          distanceLabel: formatShortDist(dist),
          onScreen: true,
          screenX: p.sx,
          screenY: p.sy,
          edgeX: p.ex,
          edgeY: p.ey,
          angleDeg: p.angleDeg,
          hpRatio: Math.max(0, a.hp / a.maxHp),
          shieldRatio: 0,
          isLocked: a.id === this.manualTargetId,
          colorHex: a.kind === 'plasma' ? '#F59E0B' : a.kind === 'silicium' ? '#38BDF8' : '#34D399',
        });
      }
      radarBlips.push({
        x: a.pos.x - shipPos.x,
        z: a.pos.z - shipPos.z,
        kind: 'asteroid',
      });
    }

    // Salvage recovery beacon marker (lost cargo after death)
    for (let i = 0; i < MAX_LOOT_PODS; i++) {
      const lp = this.lootPods[i];
      if (!lp.active || !lp.isSalvageBeacon) continue;
      const dist = lp.pos.distanceTo(shipPos);
      const p = this.projectToScreen(lp.pos, camera);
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
      markers,
      radarBlips,
    };
  }

  public dispose(): void {
    this.clearDynamicEntities();
    for (let i = 0; i < this.sharedGeos.length; i++) this.sharedGeos[i].dispose();
    for (let i = 0; i < this.sharedMats.length; i++) this.sharedMats[i].dispose();
    this.sharedGeos.length = 0;
    this.sharedMats.length = 0;
    this.audio.setMiningBeam(false, false);
  }
}

export { hashToUnit };
