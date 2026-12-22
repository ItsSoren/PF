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
import {
  type ComputedShipStats,
  formatLootSummary,
  type ResourceCargo,
  type ResourceKey,
} from './gameProgression';
import { hashInt, hashToUnit } from './hash';
import type { CombatTelemetry, RadarTacticalBlip, TacticalScreenMarker } from './types';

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
}

type EnemyArch = 'corsair' | 'corvette' | 'aerial_fighter' | 'aerial_drone';
type AsteroidKind = 'titane' | 'silicium' | 'plasma';

interface EnemyUnit {
  id: string;
  name: string;
  arch: EnemyArch;
  isAerial: boolean;
  group: THREE.Group;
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
  color: THREE.Color;
}

const MAX_BOLTS = 160;
const MAX_MISSILES = 24;
const MAX_LOOT_PODS = 72;
const MAX_EXPLOSIONS = 28;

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

  private enemies: EnemyUnit[] = [];
  private asteroids: MineableAsteroid[] = [];
  private wrecks: DerelictWreck[] = [];

  private bolts: LaserBolt[] = [];
  private missiles: GuidedMissile[] = [];
  private lootPods: LootPod[] = [];
  private explosions: ExplosionFx[] = [];

  private boltInst!: THREE.InstancedMesh;
  private missileInst!: THREE.InstancedMesh;
  private lootInst!: THREE.InstancedMesh;
  private explosionInst!: THREE.InstancedMesh;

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

  // Lock-on & tactical state
  private lockedTargetId: string | null = null;
  private manualTargetId: string | null = null;
  private lockProgress = 0;
  private lockBeepTimer = 0;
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

  // World lifecycle & aerial patrol tracking
  private systemSeed = 101;
  private encounterCounter = 1;
  private worldAnchor = new THREE.Vector3();
  private aerialSpawnCooldown = 0;
  private pvpEnabled = false;
  private elapsed = 0;

  constructor(stats: ComputedShipStats, audio: SpaceAudio, callbacks: CombatCallbacks) {
    this.stats = stats;
    this.audio = audio;
    this.callbacks = callbacks;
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
    // Laser bolts pool
    const boltGeo = this.trackGeo(new THREE.BoxGeometry(0.42, 0.42, 16.5));
    const boltMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.96,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.boltInst = new THREE.InstancedMesh(boltGeo, boltMat, MAX_BOLTS);
    this.boltInst.frustumCulled = false;
    this.boltInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.boltInst);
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
        color: new THREE.Color(0x38bdf8),
      });
    }

    // Homing missiles pool
    const missileGeo = this.trackGeo(new THREE.ConeGeometry(0.65, 5.4, 6));
    missileGeo.rotateX(-Math.PI / 2);
    const missileMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
      }),
    );
    this.missileInst = new THREE.InstancedMesh(missileGeo, missileMat, MAX_MISSILES);
    this.missileInst.frustumCulled = false;
    this.missileInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.missileInst);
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
        speed: 420,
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

    // Explosions shockwave pool
    const expGeo = this.trackGeo(new THREE.IcosahedronGeometry(1, 2));
    const expMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.explosionInst = new THREE.InstancedMesh(expGeo, expMat, MAX_EXPLOSIONS);
    this.explosionInst.frustumCulled = false;
    this.explosionInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.explosionInst);
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      this.explosions.push({
        active: false,
        pos: new THREE.Vector3(),
        age: 0,
        duration: 0.75,
        maxScale: 24,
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

  /** Shift all world-local entities cleanly during floating-origin rebase. */
  public shiftOrigin(dx: number, dy: number, dz: number): void {
    this.worldAnchor.x -= dx;
    this.worldAnchor.y -= dy;
    this.worldAnchor.z -= dz;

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

  /** Clear & deterministically generate asteroid field, wrecks, and patrol squadrons around player. */
  public populateAroundShip(
    seed: number,
    playerPos: THREE.Vector3,
    planetCtx?: PlanetAtmosphereContext,
  ): void {
    this.clearDynamicEntities();
    this.systemSeed = seed;
    this.worldAnchor.copy(playerPos);
    const rng = new DetRng(hashInt(seed ^ (this.encounterCounter * 7919)));
    this.encounterCounter += 1;

    // 1. Mineable asteroid cluster (22 asteroids within 320m .. 2500m)
    const asteroidCount = planetCtx?.inAtmosphere ? 6 : 22;
    for (let i = 0; i < asteroidCount; i++) {
      const ang = rng.range(0, Math.PI * 2);
      const elev = rng.range(-0.38, 0.38);
      const dist = i < 6 ? rng.range(280, 780) : rng.range(680, 2400);
      const pos = new THREE.Vector3(
        playerPos.x + Math.cos(ang) * Math.cos(elev) * dist,
        playerPos.y + Math.sin(elev) * dist,
        playerPos.z + Math.sin(ang) * Math.cos(elev) * dist - (i < 4 ? 260 : 0),
      );
      if (this.isInsidePlanet(pos, planetCtx, 220)) continue;

      const roll = rng.next();
      const kind: AsteroidKind = roll < 0.48 ? 'titane' : roll < 0.80 ? 'silicium' : 'plasma';
      this.spawnAsteroid(pos, kind, rng);
    }

    // 2. Derelict wrecks with quantum/titanium salvage (3 wrecks within 600m .. 2900m)
    const wreckCount = planetCtx?.inAtmosphere ? 1 : 3;
    for (let i = 0; i < wreckCount; i++) {
      const ang = rng.range(-1.1, 1.1) + i * 2.1;
      const dist = i === 0 ? rng.range(520, 920) : rng.range(1150, 2700);
      const pos = new THREE.Vector3(
        playerPos.x + Math.sin(ang) * dist,
        playerPos.y + rng.range(-240, 240),
        playerPos.z - Math.cos(ang) * dist,
      );
      if (this.isInsidePlanet(pos, planetCtx, 260)) continue;
      this.spawnWreck(pos, i, rng);
    }

    // 3. Space pirate patrols (or atmospheric squadron if inside atmosphere)
    if (planetCtx?.inAtmosphere && planetCtx.center) {
      this.spawnAerialSquadron(playerPos, planetCtx, 3);
    } else {
      const spaceCount = 4;
      for (let i = 0; i < spaceCount; i++) {
        const ang = (i / spaceCount) * Math.PI * 2 + rng.range(-0.4, 0.4);
        const dist = i === 0 ? rng.range(850, 1250) : rng.range(1350, 2500);
        const pos = new THREE.Vector3(
          playerPos.x + Math.sin(ang) * dist,
          playerPos.y + rng.range(-220, 260),
          playerPos.z - Math.cos(ang) * dist,
        );
        if (this.isInsidePlanet(pos, planetCtx, 320)) continue;
        const arch: EnemyArch = i === spaceCount - 1 ? 'corvette' : 'corsair';
        this.spawnEnemy(pos, arch, rng);
      }
    }
  }

  /** Explicitly spawn a fresh pirate or aerial wave near the player (for action on demand). */
  public spawnCombatWave(playerPos: THREE.Vector3, planetCtx?: PlanetAtmosphereContext): void {
    const rng = new DetRng(hashInt(this.systemSeed ^ (this.encounterCounter * 2654435761)));
    this.encounterCounter += 1;
    if (planetCtx?.inAtmosphere && planetCtx.center) {
      this.spawnAerialSquadron(playerPos, planetCtx, 3);
      return;
    }
    const existing = this.enemies.filter((e) => !e.isAerial).length;
    const toAdd = Math.max(1, Math.min(4, 6 - existing));
    for (let i = 0; i < toAdd; i++) {
      const ang = rng.range(-0.9, 0.9) + i * 0.55;
      const dist = rng.range(720, 1380);
      const pos = new THREE.Vector3(
        playerPos.x + Math.sin(ang) * dist,
        playerPos.y + rng.range(-160, 180),
        playerPos.z - Math.cos(ang) * dist,
      );
      if (this.isInsidePlanet(pos, planetCtx, 250)) continue;
      const arch: EnemyArch = i === toAdd - 1 && toAdd >= 3 ? 'corvette' : 'corsair';
      const unit = this.spawnEnemy(pos, arch, rng);
      unit.aggro = true;
    }
  }

  /** Spawn an aerial atmospheric squadron patrolling above a planet's terrain. */
  private spawnAerialSquadron(
    playerPos: THREE.Vector3,
    planetCtx: PlanetAtmosphereContext,
    count: number,
  ): void {
    if (!planetCtx.center) return;
    const rng = new DetRng(hashInt(this.systemSeed ^ (this.encounterCounter * 4127)));
    this.encounterCounter += 1;

    const upDir = playerPos.clone().sub(planetCtx.center).normalize();
    const tangentA = new THREE.Vector3(1, 0, 0);
    if (Math.abs(upDir.dot(tangentA)) > 0.85) tangentA.set(0, 0, 1);
    tangentA.crossVectors(upDir, tangentA).normalize();
    const tangentB = new THREE.Vector3().crossVectors(upDir, tangentA).normalize();

    const playerAlt = Math.max(220, playerPos.distanceTo(planetCtx.center) - planetCtx.radiusMeters);

    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + rng.range(-0.35, 0.35);
      const horiz = rng.range(480, 1150);
      const altOffset = rng.range(-90, 220);
      const targetAlt = Math.max(180, playerAlt + altOffset);
      const dirFromCenter = upDir
        .clone()
        .multiplyScalar(planetCtx.radiusMeters + targetAlt)
        .addScaledVector(tangentA, Math.cos(ang) * horiz)
        .addScaledVector(tangentB, Math.sin(ang) * horiz)
        .normalize();
      const pos = planetCtx.center.clone().addScaledVector(dirFromCenter, planetCtx.radiusMeters + targetAlt);
      const arch: EnemyArch = i === 0 ? 'aerial_fighter' : 'aerial_drone';
      const unit = this.spawnEnemy(pos, arch, rng);
      unit.aggro = true;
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

  // --- Composite Procedural 3D Models (Enemies, Asteroids, Wrecks) ---

  private buildEnemyMesh(arch: EnemyArch): THREE.Group {
    const root = new THREE.Group();
    const isCorvette = arch === 'corvette';
    const isAerial = arch === 'aerial_fighter' || arch === 'aerial_drone';

    const hullMat = new THREE.MeshStandardMaterial({
      color: isAerial ? 0x334155 : isCorvette ? 0x262c38 : 0x2d3340,
      roughness: 0.42,
      metalness: 0.72,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: isAerial ? 0xf97316 : 0xdc2626,
      roughness: 0.32,
      metalness: 0.55,
      emissive: isAerial ? 0x7c2d12 : 0x7f1d1d,
      emissiveIntensity: 0.35,
    });
    const canopyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: isAerial ? 0x38bdf8 : 0xf59e0b,
      emissiveIntensity: 0.55,
      roughness: 0.12,
      metalness: 0.9,
    });
    const engineMat = new THREE.MeshBasicMaterial({
      color: isAerial ? 0x38bdf8 : 0xf97316,
    });

    if (isCorvette) {
      // Armored twin-hull pirate gunship (8 parts)
      const core = new THREE.Mesh(new THREE.BoxGeometry(8.5, 4.6, 22), hullMat);
      const prow = new THREE.Mesh(new THREE.ConeGeometry(4.6, 9, 4), hullMat);
      prow.rotation.x = -Math.PI / 2;
      prow.rotation.y = Math.PI / 4;
      prow.position.set(0, -0.2, -15);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(4.8, 2.5, 6.5), canopyMat);
      bridge.position.set(0, 3.2, -2.5);
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.4, 11), trimMat);
      wingL.position.set(-8.2, -0.4, 2);
      const wingR = wingL.clone();
      wingR.position.x = 8.2;
      const podL = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.0, 12, 8), hullMat);
      podL.rotation.x = Math.PI / 2;
      podL.position.set(-12, -0.3, 3.5);
      const podR = podL.clone();
      podR.position.x = 12;
      const glowL = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 1.3, 1.4, 8), engineMat);
      glowL.rotation.x = Math.PI / 2;
      glowL.position.set(-12, -0.3, 10);
      const glowR = glowL.clone();
      glowR.position.x = 12;
      const glowC = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 1.6, 8), engineMat);
      glowC.rotation.x = Math.PI / 2;
      glowC.position.set(0, 0, 11.4);
      root.add(core, prow, bridge, wingL, wingR, podL, podR, glowL, glowR, glowC);
    } else if (isAerial) {
      // Sleek swept-wing atmospheric fighter / drone (7 parts + wingtip contrails)
      const body = new THREE.Mesh(new THREE.ConeGeometry(2.1, 13, 6), hullMat);
      body.rotation.x = -Math.PI / 2;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 3.4), canopyMat);
      canopy.position.set(0, 0.9, -1.6);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.45, 3.6), trimMat);
      wing.position.set(0, -0.1, 1.2);
      const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 2.6, 2.8), hullMat);
      tailL.position.set(-2.0, 1.1, 4.4);
      tailL.rotation.z = 0.25;
      const tailR = tailL.clone();
      tailR.position.x = 2.0;
      tailR.rotation.z = -0.25;
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.15, 1.6, 8), engineMat);
      eng.rotation.x = Math.PI / 2;
      eng.position.set(0, 0, 6.8);
      // Subtle aerodynamic contrail ribbons
      const trailMat = new THREE.MeshBasicMaterial({
        color: 0xe2e8f0,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const trailL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.14, 18), trailMat);
      trailL.position.set(-7.1, -0.1, 11.5);
      const trailR = trailL.clone();
      trailR.position.x = 7.1;
      root.add(body, canopy, wing, tailL, tailR, eng, trailL, trailR);
    } else {
      // Angular space corsair interceptor (7 parts)
      const fuselage = new THREE.Mesh(new THREE.ConeGeometry(2.4, 12.5, 5), hullMat);
      fuselage.rotation.x = -Math.PI / 2;
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.1, 3.2), canopyMat);
      canopy.position.set(0, 1.0, -1.2);
      const wingL = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.55, 5.2), trimMat);
      wingL.position.set(-4.1, -0.2, 1.4);
      wingL.rotation.z = -0.22;
      const wingR = wingL.clone();
      wingR.position.x = 4.1;
      wingR.rotation.z = 0.22;
      const fangL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.65, 5.8), hullMat);
      fangL.position.set(-2.5, -0.2, -3.2);
      const fangR = fangL.clone();
      fangR.position.x = 2.5;
      const eng = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.25, 1.5, 8), engineMat);
      eng.rotation.x = Math.PI / 2;
      eng.position.set(0, 0, 6.6);
      root.add(fuselage, canopy, wingL, wingR, fangL, fangR, eng);
    }

    return root;
  }

  private spawnEnemy(pos: THREE.Vector3, arch: EnemyArch, rng: DetRng): EnemyUnit {
    const group = this.buildEnemyMesh(arch);
    group.position.copy(pos);
    this.group.add(group);

    const isCorvette = arch === 'corvette';
    const isAerial = arch === 'aerial_fighter' || arch === 'aerial_drone';
    const id = `enemy-${this.encounterCounter}-${this.enemies.length}-${Math.floor(rng.next() * 9999)}`;
    const names: Record<EnemyArch, string[]> = {
      corsair: ['Corsaire Krait', 'Pillard Vex', 'Raider Scorp'],
      corvette: ['Corvette Kraken', 'Frégate Ravageur'],
      aerial_fighter: ['Intercepteur Atmo', 'Faucon Stratosphère'],
      aerial_drone: ['Drone Aérien', 'Sentinelle Ciel'],
    };
    const pool = names[arch];
    const name = pool[rng.int(0, pool.length - 1)];

    const maxHp = isCorvette ? 280 : isAerial ? 72 : 88;
    const maxShield = isCorvette ? 180 : isAerial ? 42 : 55;
    const unit: EnemyUnit = {
      id,
      name,
      arch,
      isAerial,
      group,
      pos: pos.clone(),
      vel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      hp: maxHp,
      maxHp,
      shield: maxShield,
      maxShield,
      shieldRegenDelay: 0,
      radius: isCorvette ? 17 : 8.5,
      fireCooldown: rng.range(0.6, 1.8),
      missileCooldown: rng.range(5.5, 9.0),
      strafeSign: rng.next() > 0.5 ? 1 : -1,
      aggro: false,
      patrolAnchor: pos.clone(),
      patrolPhase: rng.range(0, Math.PI * 2),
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

    for (let i = 0; i < this.enemies.length; i++) disposeGroup(this.enemies[i].group);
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
  }

  // --- Weapon & VFX Spawners ---

  private spawnBolt(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    damage: number,
    fromPlayer: boolean,
    colorHex: number,
    isPvpVisual = false,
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
        b.color.setHex(colorHex);
        return;
      }
    }
  }

  public spawnRemoteTracer(origin: THREE.Vector3, dir: THREE.Vector3): void {
    this.spawnBolt(origin, dir, 980, 0, false, 0xc084fc, true);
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
        m.vel.copy(initDir).normalize().multiplyScalar(speed * 0.72);
        m.targetId = targetId;
        m.pvpTargetSlot = pvpTargetSlot;
        m.damage = damage;
        m.speed = speed;
        m.life = 7.5;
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
        fx.duration = large ? 0.95 : 0.55;
        fx.maxScale = maxScale;
        fx.color.setHex(colorHex);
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

  // --- Damage Handling ---

  private damagePlayer(amount: number, shipPos: THREE.Vector3): void {
    if (this.destroyedTimer > 0) return;
    this.shieldDelayTimer = this.stats.shieldDelaySec;
    let rem = amount;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, rem);
      this.shield -= absorbed;
      rem -= absorbed;
      this.shieldFlash = Math.min(1, this.shieldFlash + 0.65);
      this.audio.playHit(true, true);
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

  private damageEnemy(idx: number, amount: number): void {
    const e = this.enemies[idx];
    if (!e) return;
    e.aggro = true;
    e.hitFlash = 0.16;
    e.shieldRegenDelay = 4.2;
    this.hitMarkerAlpha = 1.0;

    let rem = amount;
    if (e.shield > 0) {
      const abs = Math.min(e.shield, rem);
      e.shield -= abs;
      rem -= abs;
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
      e.group.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material?.dispose();
        }
      });
      this.group.remove(e.group);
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
    camera: THREE.PerspectiveCamera;
    fireLaser: boolean;
    fireMissile: boolean;
    mineBeam: boolean;
    inHyperspace: boolean;
    planetCtx: PlanetAtmosphereContext;
    pvpTargets: PvpTargetProxy[];
  }): CombatTelemetry {
    const { dt, shipPos, shipVel, shipQuat, shipScale, camera, fireLaser, fireMissile, mineBeam, inHyperspace, planetCtx, pvpTargets } = params;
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
      return this.buildTelemetry(shipPos, shipVel, camera, pvpTargets, planetCtx);
    }

    // Dynamic world refresh when player cruises > 6.5 km away from old asteroid/wreck cluster
    if (!inHyperspace && shipPos.distanceTo(this.worldAnchor) > 6500 && this.enemies.length === 0) {
      this.populateAroundShip(hashInt(this.systemSeed + Math.round(shipPos.x)), shipPos, planetCtx);
    }

    // Spawn aerial squadron automatically when entering a planet's atmosphere
    if (!inHyperspace && planetCtx.inAtmosphere && planetCtx.center && !planetCtx.inGasGiant) {
      const aerialCount = this.enemies.filter((e) => e.isAerial).length;
      this.aerialSpawnCooldown = Math.max(0, this.aerialSpawnCooldown - dt);
      if (aerialCount === 0 && this.aerialSpawnCooldown <= 0) {
        this.spawnAerialSquadron(shipPos, planetCtx, 3);
        this.aerialSpawnCooldown = 38;
      }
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

    _fwd.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    _right.set(1, 0, 0).applyQuaternion(shipQuat).normalize();
    _up.set(0, 1, 0).applyQuaternion(shipQuat).normalize();

    // Update Lock-On candidate (AI hostiles + PvP targets if PvP enabled)
    const activeLock = this.updateLockOn(dt, shipPos, _fwd, pvpTargets);

    // Player Twin Laser Fire
    if (!inHyperspace && fireLaser && !this.overheated && this.laserCooldownTimer <= 0) {
      this.laserCooldownTimer = this.stats.laserCooldown;
      this.weaponHeat = Math.min(1, this.weaponHeat + this.stats.laserHeatPerShot);
      if (this.weaponHeat >= 0.995) this.overheated = true;

      // Subtle convergence toward lead-pip when aiming within 11 deg of locked target
      const aimDir = _v2.copy(_fwd);
      if (activeLock) {
        const tFlight = Math.min(1.6, activeLock.dist / this.stats.laserSpeed);
        _v3.copy(activeLock.pos).addScaledVector(activeLock.vel, tFlight).sub(shipPos).normalize();
        if (_v3.dot(_fwd) > 0.98) {
          aimDir.copy(_v3);
        }
      }

      const wingOff = 2.3 * shipScale;
      const side = this.laserWingToggle;
      this.laserWingToggle = -side;
      _v1
        .copy(shipPos)
        .addScaledVector(_fwd, 4.8 * shipScale)
        .addScaledVector(_right, side * wingOff)
        .addScaledVector(_up, -0.4 * shipScale);

      this.spawnBolt(_v1, aimDir, this.stats.laserSpeed, this.stats.laserDamage, true, 0x38bdf8);
      // Fire paired second bolt slightly offset for lush twin-cannon feel
      _v1
        .copy(shipPos)
        .addScaledVector(_fwd, 4.2 * shipScale)
        .addScaledVector(_right, -side * wingOff)
        .addScaledVector(_up, -0.4 * shipScale);
      this.spawnBolt(_v1, aimDir, this.stats.laserSpeed, this.stats.laserDamage * 0.55, true, 0x7dd3fc);

      this.audio.playLaser(false);
      this.callbacks.onPlayerFiredLaser();
    }

    // Player Guided Missile Launch
    if (!inHyperspace && fireMissile && this.missileAmmo > 0 && this.missileFireCooldown <= 0) {
      this.missileAmmo -= 1;
      this.missileFireCooldown = 0.65;
      _v1.copy(shipPos).addScaledVector(_fwd, 5.2 * shipScale).addScaledVector(_up, -1.4 * shipScale);
      const locked = activeLock && this.lockProgress >= 0.98;
      this.spawnMissile(
        _v1,
        _fwd,
        true,
        locked && !activeLock.isPvp ? activeLock.id : null,
        locked && activeLock.isPvp ? activeLock.pvpSlot : -1,
        this.stats.missileDamage,
        this.stats.missileSpeed,
      );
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

    // Update Enemies (Space & Atmospheric AI)
    this.updateEnemies(dt, shipPos, shipVel, planetCtx);

    // Update Projectiles, Homing Missiles, Loot Pods & Explosions
    this.updateBolts(dt, shipPos, pvpTargets);
    this.updateMissiles(dt, shipPos, pvpTargets);
    this.updateLootPods(dt, shipPos, !inHyperspace && mineBeam);
    this.updateExplosions(dt);
    this.syncPoolInstances();

    return this.buildTelemetry(shipPos, shipVel, camera, pvpTargets, planetCtx);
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
      if (dist > 3400) continue;
      _v1.copy(e.pos).sub(shipPos).divideScalar(Math.max(1, dist));
      const dot = _v1.dot(shipFwd);
      if (dot < 0.88 && e.id !== this.manualTargetId) continue;
      const bonus = e.id === this.manualTargetId ? 0.45 : 0;
      const score = dot - dist * 0.00012 + bonus;
      if (score > bestScore) {
        bestScore = score;
        best = { id: e.id, name: e.name, pos: e.pos, vel: e.vel, dist, isPvp: false, pvpSlot: -1 };
      }
    }

    if (this.pvpEnabled) {
      for (let i = 0; i < pvpTargets.length; i++) {
        const p = pvpTargets[i];
        const dist = p.pos.distanceTo(shipPos);
        if (dist > 3400) continue;
        _v1.copy(p.pos).sub(shipPos).divideScalar(Math.max(1, dist));
        const dot = _v1.dot(shipFwd);
        if (dot < 0.88) continue;
        const score = dot - dist * 0.00012 + 0.1;
        if (score > bestScore) {
          bestScore = score;
          best = { id: `ally:${p.slot}`, name: p.callsign, pos: p.pos, vel: p.vel, dist, isPvp: true, pvpSlot: p.slot };
        }
      }
    }

    if (!best) {
      this.lockedTargetId = null;
      this.lockProgress = Math.max(0, this.lockProgress - dt * 2.2);
      return null;
    }

    if (best.id !== this.lockedTargetId) {
      this.lockedTargetId = best.id;
      this.lockProgress = 0;
    }

    const inCone = _v1.copy(best.pos).sub(shipPos).normalize().dot(shipFwd) > 0.94 && best.dist < 2600;
    if (inCone) {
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
    } else {
      this.lockProgress = Math.max(0, this.lockProgress - dt * 1.4);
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
    planetCtx: PlanetAtmosphereContext,
  ): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const toPlayer = _v1.copy(shipPos).sub(e.pos);
      const dist = toPlayer.length();

      // Despawn stale aerial units when player leaves atmosphere
      if (e.isAerial && (!planetCtx.inAtmosphere || dist > 5500)) {
        e.group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh) {
            m.geometry?.dispose();
            if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
            else m.material?.dispose();
          }
        });
        this.group.remove(e.group);
        this.enemies.splice(i, 1);
        continue;
      }

      if (e.shieldRegenDelay > 0) e.shieldRegenDelay -= dt;
      else if (e.shield < e.maxShield) e.shield = Math.min(e.maxShield, e.shield + 6 * dt);

      if (dist < 1850) e.aggro = true;
      if (dist > 3800) e.aggro = false;

      const maxSpeed = e.arch === 'corvette' ? 95 : e.isAerial ? 185 : 155;
      const desiredDir = _v2;

      if (!e.aggro) {
        // Gentle orbital patrol around anchor
        e.patrolPhase += dt * 0.32;
        const tx = e.patrolAnchor.x + Math.cos(e.patrolPhase) * 280;
        const ty = e.patrolAnchor.y + Math.sin(e.patrolPhase * 1.3) * 80;
        const tz = e.patrolAnchor.z + Math.sin(e.patrolPhase) * 280;
        desiredDir.set(tx - e.pos.x, ty - e.pos.y, tz - e.pos.z).normalize();
      } else {
        const dirToP = _v3.copy(toPlayer).divideScalar(Math.max(1, dist));
        const perp = _v4.crossVectors(dirToP, _upAxis);
        if (perp.lengthSq() < 0.01) perp.set(1, 0, 0);
        perp.normalize().multiplyScalar(e.strafeSign);

        const idealDist = e.arch === 'corvette' ? 520 : e.isAerial ? 340 : 380;
        if (dist > idealDist) {
          desiredDir.copy(dirToP).addScaledVector(perp, 0.32).normalize();
        } else if (dist < idealDist * 0.52) {
          // Break off & loop around
          desiredDir.copy(dirToP).multiplyScalar(-0.7).addScaledVector(perp, 0.72).normalize();
        } else {
          // Dogfight strafe pass
          desiredDir.copy(perp).addScaledVector(dirToP, 0.35).normalize();
        }
      }

      // Planetary aerial ground-clearance & aerodynamic banking
      let localUp = _upAxis;
      if (e.isAerial && planetCtx.center) {
        localUp = _up.copy(e.pos).sub(planetCtx.center).normalize();
        const alt = e.pos.distanceTo(planetCtx.center) - planetCtx.radiusMeters;
        if (alt < 170) {
          desiredDir.addScaledVector(localUp, 1.4).normalize();
        } else if (alt > 1600) {
          desiredDir.addScaledVector(localUp, -0.6).normalize();
        }
      }

      // Smooth velocity steering
      const turnRate = e.arch === 'corvette' ? 1.8 : e.isAerial ? 3.8 : 3.1;
      e.vel.lerp(desiredDir.multiplyScalar(maxSpeed), 1 - Math.exp(-turnRate * dt));
      e.pos.addScaledVector(e.vel, dt);

      // Keep clear of planet interior
      if (planetCtx.center && planetCtx.radiusMeters > 0) {
        const dCenter = e.pos.distanceTo(planetCtx.center);
        const minR = planetCtx.radiusMeters + 115;
        if (dCenter < minR) {
          _v4.copy(e.pos).sub(planetCtx.center).normalize();
          e.pos.copy(planetCtx.center).addScaledVector(_v4, minR);
        }
      }

      // Orient enemy mesh smoothly along velocity with banking feel
      if (e.vel.lengthSq() > 1) {
        _v4.copy(e.vel).normalize();
        _mat.lookAt(e.pos, _v3.copy(e.pos).add(_v4), localUp);
        _quat.setFromRotationMatrix(_mat);
        e.quat.slerp(_quat, 1 - Math.exp(-5.5 * dt));
      }
      e.group.position.copy(e.pos);
      e.group.quaternion.copy(e.quat);

      // Enemy Weapons Firing
      if (e.aggro && dist < 1650 && this.destroyedTimer <= 0) {
        e.fireCooldown -= dt;
        if (e.fireCooldown <= 0) {
          const enemyFwd = _v4.set(0, 0, -1).applyQuaternion(e.quat);
          const dirToP = _v3.copy(shipPos).addScaledVector(shipVel, dist / 950).sub(e.pos).normalize();
          if (enemyFwd.dot(dirToP) > 0.72) {
            const boltDmg = e.arch === 'corvette' ? 16 : e.isAerial ? 9 : 11;
            const color = e.isAerial ? 0xf97316 : 0xef4444;
            this.spawnBolt(e.pos, dirToP, 760, boltDmg, false, color);
            this.audio.playLaser(true);
            e.fireCooldown = e.arch === 'corvette' ? 0.55 : 0.92;
          } else {
            e.fireCooldown = 0.25;
          }
        }

        if (e.arch === 'corvette') {
          e.missileCooldown -= dt;
          if (e.missileCooldown <= 0 && dist > 380 && dist < 1500) {
            const dirToP = _v3.copy(shipPos).sub(e.pos).normalize();
            this.spawnMissile(e.pos, dirToP, false, 'player', -1, 32, 260);
            e.missileCooldown = 8.5;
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
        // Check enemy hits
        let hit = false;
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (b.pos.distanceToSquared(e.pos) <= (e.radius + 7) * (e.radius + 7)) {
            this.damageEnemy(j, b.damage);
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
            if (b.pos.distanceToSquared(p.pos) <= (p.radius + 10) * (p.radius + 10)) {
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
        // Lasers can also chip mineable asteroids (slower than mining beam)
        for (let j = this.asteroids.length - 1; j >= 0; j--) {
          const a = this.asteroids[j];
          if (b.pos.distanceToSquared(a.pos) <= (a.radius + 4) * (a.radius + 4)) {
            this.damageAsteroid(j, b.damage * 0.45);
            b.active = false;
            break;
          }
        }
      } else {
        // Enemy bolt vs player ship
        if (b.pos.distanceToSquared(shipPos) <= 13 * 13) {
          this.damagePlayer(b.damage, shipPos);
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
        // Dumbfire auto-acquire nearest enemy ahead
        let bestD = 320;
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
        curDir.lerp(_v1, 1 - Math.exp(-5.4 * dt)).normalize();
        m.vel.copy(curDir).multiplyScalar(m.speed);
      }

      m.pos.addScaledVector(m.vel, dt);

      if (m.fromPlayer) {
        for (let j = this.enemies.length - 1; j >= 0; j--) {
          const e = this.enemies[j];
          if (m.pos.distanceToSquared(e.pos) <= (e.radius + 12) * (e.radius + 12)) {
            this.spawnExplosion(m.pos, 20, 0x38bdf8, false);
            this.damageEnemy(j, m.damage);
            m.active = false;
            break;
          }
        }
        if (m.active && m.pvpTargetSlot >= 0 && this.pvpEnabled) {
          const p = pvpTargets.find((t) => t.slot === m.pvpTargetSlot);
          if (p && m.pos.distanceToSquared(p.pos) <= (p.radius + 14) * (p.radius + 14)) {
            this.spawnExplosion(m.pos, 20, 0xc084fc, false);
            this.hitMarkerAlpha = 1.0;
            this.callbacks.onPvpHitDealt(p.slot, Math.round(m.damage));
            m.active = false;
          }
        }
      } else {
        if (m.pos.distanceToSquared(shipPos) <= 15 * 15) {
          this.spawnExplosion(m.pos, 18, 0xef4444, false);
          this.damagePlayer(m.damage, shipPos);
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
  }

  private syncPoolInstances(): void {
    // Bolts
    for (let i = 0; i < MAX_BOLTS; i++) {
      const b = this.bolts[i];
      if (!b.active) {
        _mat.makeScale(0, 0, 0);
        this.boltInst.setMatrixAt(i, _mat);
      } else {
        _quat.setFromUnitVectors(_v4.set(0, 0, -1), b.dir);
        _scale.set(1, 1, 1);
        _mat.compose(b.pos, _quat, _scale);
        this.boltInst.setMatrixAt(i, _mat);
        this.boltInst.setColorAt(i, b.color);
      }
    }
    this.boltInst.instanceMatrix.needsUpdate = true;
    if (this.boltInst.instanceColor) this.boltInst.instanceColor.needsUpdate = true;

    // Missiles
    for (let i = 0; i < MAX_MISSILES; i++) {
      const m = this.missiles[i];
      if (!m.active) {
        _mat.makeScale(0, 0, 0);
        this.missileInst.setMatrixAt(i, _mat);
      } else {
        _v1.copy(m.vel).normalize();
        _quat.setFromUnitVectors(_v4.set(0, 0, -1), _v1);
        _scale.set(1.2, 1.2, 1.2);
        _mat.compose(m.pos, _quat, _scale);
        this.missileInst.setMatrixAt(i, _mat);
        _color.setHex(m.fromPlayer ? 0x38bdf8 : 0xef4444);
        this.missileInst.setColorAt(i, _color);
      }
    }
    this.missileInst.instanceMatrix.needsUpdate = true;
    if (this.missileInst.instanceColor) this.missileInst.instanceColor.needsUpdate = true;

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

    // Explosions
    for (let i = 0; i < MAX_EXPLOSIONS; i++) {
      const fx = this.explosions[i];
      if (!fx.active) {
        _mat.makeScale(0, 0, 0);
        this.explosionInst.setMatrixAt(i, _mat);
      } else {
        const t = fx.age / fx.duration;
        const sc = fx.maxScale * Math.sin(Math.min(1, t) * Math.PI * 0.85);
        _quat.identity();
        _scale.set(sc, sc, sc);
        _mat.compose(fx.pos, _quat, _scale);
        this.explosionInst.setMatrixAt(i, _mat);
        _color.copy(fx.color).multiplyScalar(Math.max(0.05, 1 - t));
        this.explosionInst.setColorAt(i, _color);
      }
    }
    this.explosionInst.instanceMatrix.needsUpdate = true;
    if (this.explosionInst.instanceColor) this.explosionInst.instanceColor.needsUpdate = true;
  }

  private projectToScreen(
    worldPos: THREE.Vector3,
    camera: THREE.PerspectiveCamera,
  ): { onScreen: boolean; sx: number; sy: number; ex: number; ey: number; angleDeg: number } {
    _proj.copy(worldPos).project(camera);
    const inFront = _proj.z >= -1 && _proj.z <= 1;
    const sx = (_proj.x * 0.5 + 0.5) * 100;
    const sy = (-_proj.y * 0.5 + 0.5) * 100;
    const onScreen = inFront && sx >= 5 && sx <= 95 && sy >= 7 && sy <= 92;

    let dx = _proj.x;
    let dy = -_proj.y;
    if (!inFront) {
      dx = -dx;
      dy = -dy;
    }
    const len = Math.hypot(dx, dy) || 1;
    const nx = dx / len;
    const ny = dy / len;
    const ex = 50 + nx * 43;
    const ey = 50 + ny * 40;
    const angleDeg = (Math.atan2(ny, nx) * 180) / Math.PI;
    return { onScreen, sx, sy, ex, ey, angleDeg };
  }

  private buildTelemetry(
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

    // Enemies markers + lead-pip for locked target
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      const dist = e.pos.distanceTo(shipPos);
      const isLocked = e.id === this.lockedTargetId;
      if (isLocked) {
        lockTargetName = e.name;
        const tFlight = Math.min(1.6, dist / this.stats.laserSpeed);
        _v1.copy(e.pos).addScaledVector(e.vel, tFlight);
        const lp = this.projectToScreen(_v1, camera);
        leadPipOnScreen = lp.onScreen;
        leadPipX = lp.sx;
        leadPipY = lp.sy;
      }

      if (dist <= 3600) {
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
        const tFlight = Math.min(1.6, dist / this.stats.laserSpeed);
        _v1.copy(pt.pos).addScaledVector(pt.vel, tFlight);
        const lp = this.projectToScreen(_v1, camera);
        leadPipOnScreen = lp.onScreen;
        leadPipX = lp.sx;
        leadPipY = lp.sy;
      }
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
      lockedOn: this.lockProgress >= 0.98 && this.lockedTargetId !== null,
      leadPipOnScreen,
      leadPipX,
      leadPipY,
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
