/**
 * Pure simulation rules for:
 * - Prompt 13: Cruiser hangar launches (fighters & corvettes scaled by hangar integrity)
 *   and squadron tactical orders (attack_target, protect_me, return_to_hangar).
 * - Prompt 14: Piloted capital-ship combat (power allocation, point-defense turrets,
 *   interceptable heavy missiles, charge laser with overheat, telegraphed heavy attacks,
 *   and slightly slower combat pacing while preserving responsive flight feel).
 *
 * Pure TypeScript, zero DOM/Three.js, zero Math.random().
 */

// ---------------------------------------------------------------------------
// Prompt 13 — Hangar Launch & Orders
// ---------------------------------------------------------------------------

export type HangarOrder = 'attack_target' | 'protect_me' | 'return_to_hangar';

export interface HangarOrderMeta {
  id: HangarOrder;
  label: string;
  shortLabel: string;
}

export const HANGAR_ORDERS: readonly HangarOrderMeta[] = [
  { id: 'attack_target', label: 'Attaquer ma cible', shortLabel: 'Attaquer' },
  { id: 'protect_me', label: 'Me protéger', shortLabel: 'Protéger' },
  { id: 'return_to_hangar', label: 'Rentrer', shortLabel: 'Rentrer' },
];

export const HANGAR_BASE_MAX_CORVETTES = 2;

export interface HangarLaunchCapacity {
  maxFighters: number;
  maxCorvettes: number;
  canLaunch: boolean;
  tierLabel: string;
}

/**
 * Computes how many fighters and corvettes a cruiser can deploy based on live
 * `hangars` subsystem integrity (0..100).
 */
export function computeHangarLaunchCapacity(
  hangarPct: number,
  baseMaxFighters: number,
  baseMaxCorvettes = HANGAR_BASE_MAX_CORVETTES,
  disabledCruiser = false,
): HangarLaunchCapacity {
  const safeF = Math.max(0, Math.floor(baseMaxFighters));
  const safeC = Math.max(0, Math.floor(baseMaxCorvettes));
  const pct = Math.max(0, Math.min(100, hangarPct));

  if (disabledCruiser || pct <= 0 || (safeF === 0 && safeC === 0)) {
    return {
      maxFighters: 0,
      maxCorvettes: 0,
      canLaunch: false,
      tierLabel: 'Hangar hors service',
    };
  }
  if (pct <= 25) {
    const f = safeF > 0 ? 1 : 0;
    return {
      maxFighters: f,
      maxCorvettes: 0,
      canLaunch: f > 0,
      tierLabel: 'Critique (1 chasseur)',
    };
  }
  if (pct <= 50) {
    const f = safeF > 0 ? Math.max(1, Math.floor(safeF * 0.5)) : 0;
    return {
      maxFighters: f,
      maxCorvettes: 0,
      canLaunch: f > 0,
      tierLabel: 'Endommagé (chasseurs seuls)',
    };
  }
  if (pct <= 75) {
    const f = safeF > 0 ? Math.max(1, Math.round(safeF * 0.75)) : 0;
    const c = safeC > 0 ? Math.min(safeC, 1) : 0;
    return {
      maxFighters: f,
      maxCorvettes: c,
      canLaunch: f > 0 || c > 0,
      tierLabel: 'Réduit (escorte limitée)',
    };
  }
  return {
    maxFighters: safeF,
    maxCorvettes: safeC,
    canLaunch: safeF > 0 || safeC > 0,
    tierLabel: 'Opérationnel (complet)',
  };
}

// ---------------------------------------------------------------------------
// Prompt 14 — Capital Ship Combat Pacing
// ---------------------------------------------------------------------------

/** Slightly slows enemy combat cadence/projectiles while keeping player flight crisp. */
export const CAPITAL_COMBAT_PACING = {
  enemySpeedMult: 0.82,
  enemyTurnMult: 0.84,
  enemyCooldownMult: 1.28, // ~0.78x fire rate
  enemyBoltSpeedMult: 0.84,
  missileSpeedMult: 0.80,
  missileTurnMult: 0.80,
} as const;

// ---------------------------------------------------------------------------
// Prompt 14 — Power Allocation (Weapons / Shields / Engines = 100%)
// ---------------------------------------------------------------------------

export interface PowerAllocation {
  weapons: number;
  shields: number;
  engines: number;
}

export type PowerPresetId = 'balanced' | 'weapons' | 'shields' | 'engines';

export interface PowerPreset {
  id: PowerPresetId;
  label: string;
  shortLabel: string;
  allocation: PowerAllocation;
}

export const POWER_PRESETS: readonly PowerPreset[] = [
  {
    id: 'balanced',
    label: 'Équilibré',
    shortLabel: 'Éq.',
    allocation: { weapons: 34, shields: 33, engines: 33 },
  },
  {
    id: 'weapons',
    label: 'Armes',
    shortLabel: 'Arm.',
    allocation: { weapons: 60, shields: 20, engines: 20 },
  },
  {
    id: 'shields',
    label: 'Boucliers',
    shortLabel: 'Bou.',
    allocation: { weapons: 20, shields: 60, engines: 20 },
  },
  {
    id: 'engines',
    label: 'Moteurs',
    shortLabel: 'Mot.',
    allocation: { weapons: 20, shields: 20, engines: 60 },
  },
];

export const DEFAULT_POWER_ALLOCATION: PowerAllocation = {
  weapons: 34,
  shields: 33,
  engines: 33,
};

const MIN_RAIL = 10;
const MAX_RAIL = 80;

/**
 * Normalizes any 3-rail allocation into integers within [10, 80] summing to 100.
 */
export function normalizePowerAllocation(raw: PowerAllocation): PowerAllocation {
  let w = Number.isFinite(raw.weapons) ? Math.max(0, raw.weapons) : 34;
  let s = Number.isFinite(raw.shields) ? Math.max(0, raw.shields) : 33;
  let e = Number.isFinite(raw.engines) ? Math.max(0, raw.engines) : 33;
  const sum = w + s + e;
  if (sum <= 0) return { ...DEFAULT_POWER_ALLOCATION };

  w = Math.max(MIN_RAIL, Math.min(MAX_RAIL, Math.round((w / sum) * 100)));
  s = Math.max(MIN_RAIL, Math.min(MAX_RAIL, Math.round((s / sum) * 100)));
  e = Math.max(MIN_RAIL, Math.min(MAX_RAIL, 100 - w - s));

  let diff = 100 - (w + s + e);
  const rails: Array<'w' | 's' | 'e'> = ['w', 's', 'e'];
  let safety = 0;
  while (diff !== 0 && safety < 200) {
    const r = rails[safety % 3];
    if (diff > 0) {
      if (r === 'w' && w < MAX_RAIL) { w += 1; diff -= 1; }
      else if (r === 's' && s < MAX_RAIL) { s += 1; diff -= 1; }
      else if (r === 'e' && e < MAX_RAIL) { e += 1; diff -= 1; }
    } else {
      if (r === 'w' && w > MIN_RAIL) { w -= 1; diff += 1; }
      else if (r === 's' && s > MIN_RAIL) { s -= 1; diff += 1; }
      else if (r === 'e' && e > MIN_RAIL) { e -= 1; diff += 1; }
    }
    safety += 1;
  }

  return { weapons: w, shields: s, engines: e };
}

/** Shifts one rail by delta while pulling evenly from the other two rails. */
export function shiftPowerRail(
  current: PowerAllocation,
  rail: keyof PowerAllocation,
  delta: number,
): PowerAllocation {
  const norm = normalizePowerAllocation(current);
  const target = Math.max(MIN_RAIL, Math.min(MAX_RAIL, Math.round(norm[rail] + delta)));
  const applied = target - norm[rail];
  if (applied === 0) return norm;
  const others = (['weapons', 'shields', 'engines'] as const).filter((k) => k !== rail);
  const next: PowerAllocation = { ...norm, [rail]: target };
  const halfA = Math.trunc(applied / 2);
  const halfB = applied - halfA;
  next[others[0]] = norm[others[0]] - halfA;
  next[others[1]] = norm[others[1]] - halfB;
  return normalizePowerAllocation(next);
}

export interface PowerMultipliers {
  weaponDmgMult: number;
  weaponCoolMult: number;
  turretRateMult: number;
  shieldRegenMult: number;
  shieldDelayMult: number;
  thrustMult: number;
  turnMult: number;
}

/** Converts 10..80 power shares into live combat & gentle flight multipliers. */
export function computePowerMultipliers(alloc: PowerAllocation): PowerMultipliers {
  const p = normalizePowerAllocation(alloc);
  const wNorm = (p.weapons - 33.33) / 46.67; // ~ -0.5 to +1.0
  const sNorm = (p.shields - 33.33) / 46.67;
  const eNorm = (p.engines - 33.33) / 46.67;

  return {
    weaponDmgMult: Number(Math.max(0.76, Math.min(1.38, 1 + wNorm * 0.38)).toFixed(3)),
    weaponCoolMult: Number(Math.max(0.78, Math.min(1.42, 1 + wNorm * 0.42)).toFixed(3)),
    turretRateMult: Number(Math.max(0.74, Math.min(1.38, 1 + wNorm * 0.38)).toFixed(3)),
    shieldRegenMult: Number(Math.max(0.66, Math.min(1.56, 1 + sNorm * 0.56)).toFixed(3)),
    shieldDelayMult: Number(Math.max(0.68, Math.min(1.30, 1 - sNorm * 0.32)).toFixed(3)),
    thrustMult: Number(Math.max(0.86, Math.min(1.20, 1 + eNorm * 0.20)).toFixed(3)),
    turnMult: Number(Math.max(0.90, Math.min(1.15, 1 + eNorm * 0.15)).toFixed(3)),
  };
}

// ---------------------------------------------------------------------------
// Prompt 14 — Charge Laser with Overheat
// ---------------------------------------------------------------------------

export const CHARGE_LASER_CONFIG = {
  chargeDurationSec: 2.2,
  minReleaseCharge: 0.35,
  damageMultAtFull: 5.5,
  heatSpikeBase: 0.24,
  heatSpikeAtFull: 0.62,
  overheatCooldownSec: 3.4,
  boltSpeed: 4200,
} as const;

export interface ChargeLaserState {
  charging: boolean;
  charge: number; // 0..1
  cooldown: number; // sec
}

export interface ChargeLaserStepResult {
  state: ChargeLaserState;
  releasePower: number; // 0 if not fired; 0.35..1.0 when released/discharged
  heatGain: number;
  triggeredOverheat: boolean;
}

/**
 * Pure step for the chargeable capital laser.
 * - Holding charges 0 -> 1 over `chargeDurationSec`.
 * - Reaching 1.0 auto-fires at full power with high heat spike.
 * - Releasing above `minReleaseCharge` fires scaled by charge.
 */
export function stepChargeLaser(
  prev: ChargeLaserState,
  holding: boolean,
  overheated: boolean,
  fireBlocked: boolean,
  dt: number,
  currentHeat: number,
): ChargeLaserStepResult {
  const safeDt = Math.max(0, dt);
  const nextCooldown = Math.max(0, prev.cooldown - safeDt);

  if (overheated || fireBlocked || nextCooldown > 0) {
    return {
      state: { charging: false, charge: Math.max(0, prev.charge - safeDt * 1.6), cooldown: nextCooldown },
      releasePower: 0,
      heatGain: 0,
      triggeredOverheat: false,
    };
  }

  if (holding) {
    const nextCharge = Math.min(1, prev.charge + safeDt / CHARGE_LASER_CONFIG.chargeDurationSec);
    if (nextCharge >= 1) {
      const heatGain = CHARGE_LASER_CONFIG.heatSpikeAtFull;
      const triggeredOverheat = currentHeat + heatGain >= 0.995;
      return {
        state: { charging: false, charge: 0, cooldown: CHARGE_LASER_CONFIG.overheatCooldownSec * 0.48 },
        releasePower: 1,
        heatGain,
        triggeredOverheat,
      };
    }
    return {
      state: { charging: true, charge: nextCharge, cooldown: 0 },
      releasePower: 0,
      heatGain: 0,
      triggeredOverheat: false,
    };
  }

  // Released
  if (prev.charging && prev.charge >= CHARGE_LASER_CONFIG.minReleaseCharge) {
    const pwr = prev.charge;
    const heatGain =
      CHARGE_LASER_CONFIG.heatSpikeBase +
      (CHARGE_LASER_CONFIG.heatSpikeAtFull - CHARGE_LASER_CONFIG.heatSpikeBase) * pwr;
    const triggeredOverheat = currentHeat + heatGain >= 0.995;
    return {
      state: { charging: false, charge: 0, cooldown: 0.9 + pwr * 0.8 },
      releasePower: pwr,
      heatGain,
      triggeredOverheat,
    };
  }

  return {
    state: { charging: false, charge: Math.max(0, prev.charge - safeDt * 1.4), cooldown: 0 },
    releasePower: 0,
    heatGain: 0,
    triggeredOverheat: false,
  };
}

// ---------------------------------------------------------------------------
// Prompt 14 — Interceptable Heavy Missiles
// ---------------------------------------------------------------------------

export const HEAVY_MISSILE_CONFIG = {
  hp: 28,
  interceptRadiusM: 18,
  baseSpeed: 235,
  damage: 26,
  playerTurretRangeM: 2800,
} as const;

export function applyMissileInterceptDamage(
  hp: number,
  damage: number,
): { hp: number; destroyed: boolean } {
  const next = Math.max(0, hp - Math.max(0, damage));
  return { hp: next, destroyed: next <= 0 };
}

// ---------------------------------------------------------------------------
// Prompt 14 — Telegraphed Heavy Attacks
// ---------------------------------------------------------------------------

export const HEAVY_ATTACK_TELEGRAPH_SEC = 4.2;

export interface TelegraphedAttackInfo {
  sourceId: string;
  sourceName: string;
  label: string;
  remainingSec: number;
  totalSec: number;
}
