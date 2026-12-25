/**
 * Benchmark simulation script for Prompt 23:
 * Measures per-frame CPU simulation time with 50, 100, and 200 ships
 * comparing the legacy O(N*M) / allocating path against the optimized
 * indexed / zero-allocation path.
 *
 * Run with: `npx tsx src/engine/perfBenchmark.ts`
 */

import {
  pickAiTargetByRole,
  resolveAiRoleForArch,
  stepTacticalAiState,
  type AiRole,
  type AiTargetCandidate,
  type TacticalAiState,
} from './destroyerAndAi';
import type { EnemyArch } from './enemyShipGenerator';
import { hashInt, hashToUnit } from './hash';

interface BenchShip {
  id: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  role: AiRole;
  aiState: TacticalAiState;
  phaseTimer: number;
  isCapital: boolean;
}

interface BenchMissile {
  active: boolean;
  x: number;
  y: number;
  z: number;
  targetId: string | null;
}

const ARCH_POOL: readonly EnemyArch[] = [
  'corsair',
  'corsair',
  'bomber',
  'corvette',
  'frigate',
  'destroyer',
  'carrier',
  'dreadnought',
];

function createFleet(count: number, seed = 4242): BenchShip[] {
  const ships: BenchShip[] = [];
  for (let i = 0; i < count; i++) {
    const h = hashInt(seed + i * 7919);
    const arch = ARCH_POOL[i % ARCH_POOL.length];
    ships.push({
      id: `ship-${i}`,
      x: (hashToUnit(h) - 0.5) * 4000,
      y: (hashToUnit(h ^ 0x3b8f) - 0.5) * 600,
      z: (hashToUnit(h ^ 0x9e37) - 0.5) * 4000,
      vx: 0,
      vy: 0,
      vz: 0,
      hp: 100,
      maxHp: 100,
      shield: 80,
      maxShield: 100,
      role: resolveAiRoleForArch(arch),
      aiState: 'approach',
      phaseTimer: 2.5,
      isCapital: arch === 'destroyer' || arch === 'carrier' || arch === 'dreadnought',
    });
  }
  return ships;
}

function createMissiles(ships: BenchShip[], count: number): BenchMissile[] {
  const out: BenchMissile[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      active: true,
      x: (i % 10) * 50,
      y: 0,
      z: Math.floor(i / 10) * 50,
      targetId: i % 2 === 0 ? ships[(i * 7) % ships.length].id : null,
    });
  }
  return out;
}

// Baseline (before optimization): allocates candidate arrays & objects per ship,
// uses Math.sqrt for every distance, and scans enemies with .find() per missile.
function runBaselineTick(ships: BenchShip[], missiles: BenchMissile[], dt: number): number {
  let checksum = 0;
  for (let i = 0; i < ships.length; i++) {
    const e = ships[i];
    const dist = Math.hypot(e.x, e.y, e.z);
    const candidates: AiTargetCandidate[] = [
      { id: 'player', kind: 'player', dist, hpRatio: 1, threatened: false },
    ];
    for (let j = 0; j < Math.min(8, ships.length); j++) {
      const a = ships[(i + j + 1) % ships.length];
      const ad = Math.hypot(a.x - e.x, a.y - e.y, a.z - e.z);
      candidates.push({
        id: a.id,
        kind: a.isCapital ? 'cruiser' : 'fighter',
        dist: ad,
        hpRatio: a.hp / a.maxHp,
      });
    }
    const chosen = pickAiTargetByRole(e.role, candidates);
    const trans = stepTacticalAiState({
      current: e.aiState,
      aggro: true,
      dist,
      hpRatio: e.hp / e.maxHp,
      shieldRatio: e.shield / e.maxShield,
      phaseTimer: e.phaseTimer - dt,
      tooClose: dist < 360,
      behindPlayer: false,
      forceRetreat: false,
      isCapital: e.isCapital,
      recentlyHit: false,
    });
    e.aiState = trans.next;
    e.phaseTimer = trans.durationSec;
    if (chosen) checksum += chosen.dist * 0.0001;

    // Naive O(N^2) separation
    for (let j = 0; j < ships.length; j++) {
      if (i === j) continue;
      const o = ships[j];
      const d = Math.hypot(e.x - o.x, e.y - o.y, e.z - o.z);
      if (d > 0 && d < 90) {
        const push = (90 - d) * 0.05;
        e.vx += ((e.x - o.x) / d) * push;
        e.vz += ((e.z - o.z) / d) * push;
      }
    }
    e.x += e.vx * dt;
    e.z += e.vz * dt;
  }

  for (let i = 0; i < missiles.length; i++) {
    const m = missiles[i];
    if (!m.active) continue;
    if (m.targetId) {
      const target = ships.find((en) => en.id === m.targetId);
      if (target) checksum += target.x * 0.0001;
    } else {
      let bestD = 900;
      for (let j = 0; j < ships.length; j++) {
        const d = Math.hypot(ships[j].x - m.x, ships[j].y - m.y, ships[j].z - m.z);
        if (d < bestD) {
          bestD = d;
          m.targetId = ships[j].id;
        }
      }
    }
  }
  return checksum;
}

// Optimized path: pre-allocated candidate pool, spatial hash grid for separation,
// O(1) id map for missile tracking, and squared-distance acquisition.
class SpatialHashGrid {
  private readonly cellSize: number;
  private readonly buckets = new Map<number, number[]>();
  private readonly usedKeys: number[] = [];

  constructor(cellSize = 120) {
    this.cellSize = cellSize;
  }

  private key(cx: number, cz: number): number {
    return ((cx + 512) << 11) ^ (cz + 512);
  }

  clear(): void {
    for (let i = 0; i < this.usedKeys.length; i++) {
      const arr = this.buckets.get(this.usedKeys[i]);
      if (arr) arr.length = 0;
    }
    this.usedKeys.length = 0;
  }

  insert(index: number, x: number, z: number): void {
    const k = this.key(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize));
    let arr = this.buckets.get(k);
    if (!arr) {
      arr = [];
      this.buckets.set(k, arr);
    }
    if (arr.length === 0) this.usedKeys.push(k);
    arr.push(index);
  }

  queryNeighbors(x: number, z: number, out: number[]): void {
    out.length = 0;
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const arr = this.buckets.get(this.key(cx + dx, cz + dz));
        if (!arr) continue;
        for (let i = 0; i < arr.length; i++) out.push(arr[i]);
      }
    }
  }
}

const _grid = new SpatialHashGrid(120);
const _neighbors: number[] = [];
const _enemyById = new Map<string, BenchShip>();
const _candidatePool: AiTargetCandidate[] = Array.from({ length: 9 }, () => ({
  id: '',
  kind: 'fighter',
  dist: 0,
  hpRatio: 1,
  threatened: false,
}));

function runOptimizedTick(ships: BenchShip[], missiles: BenchMissile[], dt: number): number {
  let checksum = 0;
  _grid.clear();
  _enemyById.clear();

  for (let i = 0; i < ships.length; i++) {
    const e = ships[i];
    _grid.insert(i, e.x, e.z);
    _enemyById.set(e.id, e);
  }

  const maxCandidates = Math.min(8, ships.length);
  const minSepSq = 90 * 90;

  for (let i = 0; i < ships.length; i++) {
    const e = ships[i];
    const dist = Math.sqrt(e.x * e.x + e.y * e.y + e.z * e.z);

    // Zero-allocation candidate reuse
    _candidatePool[0].id = 'player';
    _candidatePool[0].kind = 'player';
    _candidatePool[0].dist = dist;
    _candidatePool[0].hpRatio = 1;
    for (let j = 0; j < maxCandidates; j++) {
      const a = ships[(i + j + 1) % ships.length];
      const dx = a.x - e.x;
      const dy = a.y - e.y;
      const dz = a.z - e.z;
      const slot = _candidatePool[j + 1];
      slot.id = a.id;
      slot.kind = a.isCapital ? 'cruiser' : 'fighter';
      slot.dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      slot.hpRatio = a.hp / a.maxHp;
    }
    const chosen = pickAiTargetByRole(e.role, _candidatePool);
    const trans = stepTacticalAiState({
      current: e.aiState,
      aggro: true,
      dist,
      hpRatio: e.hp / e.maxHp,
      shieldRatio: e.shield / e.maxShield,
      phaseTimer: e.phaseTimer - dt,
      tooClose: dist < 360,
      behindPlayer: false,
      forceRetreat: false,
      isCapital: e.isCapital,
      recentlyHit: false,
    });
    e.aiState = trans.next;
    e.phaseTimer = trans.durationSec;
    if (chosen) checksum += chosen.dist * 0.0001;

    // Spatial-hash local separation (O(N) average instead of O(N^2))
    _grid.queryNeighbors(e.x, e.z, _neighbors);
    for (let k = 0; k < _neighbors.length; k++) {
      const j = _neighbors[k];
      if (i === j) continue;
      const o = ships[j];
      const dx = e.x - o.x;
      const dy = e.y - o.y;
      const dz = e.z - o.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq > 0 && dSq < minSepSq) {
        const d = Math.sqrt(dSq);
        const push = (90 - d) * 0.05;
        e.vx += (dx / d) * push;
        e.vz += (dz / d) * push;
      }
    }
    e.x += e.vx * dt;
    e.z += e.vz * dt;
  }

  // O(1) target lookup + squared-distance acquisition
  for (let i = 0; i < missiles.length; i++) {
    const m = missiles[i];
    if (!m.active) continue;
    if (m.targetId) {
      const target = _enemyById.get(m.targetId);
      if (target) checksum += target.x * 0.0001;
    } else {
      let bestDSq = 900 * 900;
      for (let j = 0; j < ships.length; j++) {
        const s = ships[j];
        const dx = s.x - m.x;
        const dy = s.y - m.y;
        const dz = s.z - m.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq < bestDSq) {
          bestDSq = dSq;
          m.targetId = s.id;
        }
      }
    }
  }
  return checksum;
}

function measureMs(fn: () => void, warmup = 10, ticks = 120): { avgMs: number; p95Ms: number; fpsCap: number } {
  for (let i = 0; i < warmup; i++) fn();
  const samples: number[] = [];
  for (let i = 0; i < ticks; i++) {
    const t0 = performance.now();
    fn();
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const sum = samples.reduce((a, b) => a + b, 0);
  const avgMs = sum / samples.length;
  const p95Ms = samples[Math.floor(samples.length * 0.95)];
  const fpsCap = avgMs > 0 ? Math.min(999, Math.round(1000 / avgMs)) : 999;
  return { avgMs, p95Ms, fpsCap };
}

function runSuite(): void {
  const counts = [50, 100, 200];
  console.log('=== Benchmark IA & Missiles (50 / 100 / 200 vaisseaux, 60 missiles) ===');
  for (const n of counts) {
    const sBase = createFleet(n, 4242);
    const mBase = createMissiles(sBase, 60);
    const base = measureMs(() => runBaselineTick(sBase, mBase, 1 / 60));

    const sOpt = createFleet(n, 4242);
    const mOpt = createMissiles(sOpt, 60);
    const opt = measureMs(() => runOptimizedTick(sOpt, mOpt, 1 / 60));

    const speedup = opt.avgMs > 0 ? (base.avgMs / opt.avgMs).toFixed(2) : '∞';
    console.log(
      `${n} vaisseaux | Avant: ${base.avgMs.toFixed(3)} ms (p95 ${base.p95Ms.toFixed(3)} ms, ~${base.fpsCap} FPS CPU) | Après: ${opt.avgMs.toFixed(3)} ms (p95 ${opt.p95Ms.toFixed(3)} ms, ~${opt.fpsCap} FPS CPU) | Gain: ×${speedup}`,
    );
  }
}

runSuite();
