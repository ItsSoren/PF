/**
 * Pure deterministic simulation rules for:
 * - Prompt 15: Destroyer destructible parts (weapons, shields, hangar, engines)
 *   affecting fire rate, shield strength/regen, fighter launches, and retreat,
 *   plus deterministic multi-explosion chain destruction schedules.
 * - Prompt 16: Tactical AI state machine (patrol, approach, attack, evade, retreat),
 *   squadron formations (wedge, line, escort, circle), and role-based target selection.
 *
 * Pure TypeScript, zero DOM/Three.js, zero Math.random().
 */

import type { EnemyArch } from './enemyShipGenerator';
import { hashInt, hashToUnit } from './hash';

// ---------------------------------------------------------------------------
// Prompt 15 — Destroyer Destructible Parts
// ---------------------------------------------------------------------------

export type DestroyerPartKind = 'weapons' | 'shields' | 'hangar' | 'engines';

export interface DestroyerPartDef {
  key: DestroyerPartKind;
  label: string;
  /** Normalized offsets inside the ship bounding box (-0.5..0.5). */
  ox: number;
  oy: number;
  oz: number;
  rFactor: number;
  hp: number;
  lossNotice: string;
}

export const DESTROYER_PART_DEFS: readonly DestroyerPartDef[] = [
  {
    key: 'weapons',
    label: 'Batterie lourde',
    ox: 0.0,
    oy: 0.34,
    oz: -0.32,
    rFactor: 0.13,
    hp: 210,
    lossNotice: 'Batterie lourde détruite : tirs fortement réduits',
  },
  {
    key: 'shields',
    label: 'Générateur de bouclier',
    ox: 0.0,
    oy: 0.56,
    oz: 0.02,
    rFactor: 0.13,
    hp: 225,
    lossNotice: 'Générateur détruit : boucliers effondrés',
  },
  {
    key: 'hangar',
    label: 'Baie de chasseurs',
    ox: -0.36,
    oy: 0.04,
    oz: 0.08,
    rFactor: 0.14,
    hp: 195,
    lossNotice: 'Baie détruite : renforts de chasseurs coupés',
  },
  {
    key: 'engines',
    label: 'Propulseurs',
    ox: 0.34,
    oy: 0.04,
    oz: 0.38,
    rFactor: 0.14,
    hp: 205,
    lossNotice: 'Propulseurs détruits : vitesse réduite, repli amorcé',
  },
];

export interface DestroyerCombatModifiers {
  speedMult: number;
  fireCooldownMult: number;
  shieldRegenMult: number;
  shieldInstantLossRatio: number;
  hangarDisabled: boolean;
  forceRetreat: boolean;
  heavySalvoBlocked: boolean;
  notice: string;
}

export function createBaseDestroyerModifiers(): DestroyerCombatModifiers {
  return {
    speedMult: 1,
    fireCooldownMult: 1,
    shieldRegenMult: 1,
    shieldInstantLossRatio: 0,
    hangarDisabled: false,
    forceRetreat: false,
    heavySalvoBlocked: false,
    notice: '',
  };
}

/**
 * Applies the tactical consequence of destroying one destroyer part.
 */
export function applyDestroyerPartLoss(
  current: DestroyerCombatModifiers,
  part: DestroyerPartKind,
): DestroyerCombatModifiers {
  const def = DESTROYER_PART_DEFS.find((d) => d.key === part);
  const notice = def?.lossNotice ?? 'Module détruit';
  switch (part) {
    case 'weapons':
      return {
        ...current,
        fireCooldownMult: Number(Math.max(current.fireCooldownMult, 1.95).toFixed(2)),
        heavySalvoBlocked: true,
        notice,
      };
    case 'shields':
      return {
        ...current,
        shieldRegenMult: 0.15,
        shieldInstantLossRatio: 0.55,
        notice,
      };
    case 'hangar':
      return {
        ...current,
        hangarDisabled: true,
        notice,
      };
    case 'engines':
      return {
        ...current,
        speedMult: Number(Math.max(0.35, current.speedMult * 0.42).toFixed(2)),
        forceRetreat: true,
        notice,
      };
  }
}

export interface ChainExplosionBlast {
  delaySec: number;
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  scale: number;
  shake: number;
  isFinalCore: boolean;
}

/**
 * Builds a deterministic multi-stage chain explosion schedule for capital ships
 * (destroyers & cruisers). The last blast is the final core detonation.
 */
export function buildChainExplosionSchedule(
  seed: number,
  shipRadius: number,
  isDestroyer: boolean,
): ChainExplosionBlast[] {
  const count = isDestroyer ? 6 : 4;
  const blasts: ChainExplosionBlast[] = [];
  for (let i = 0; i < count; i++) {
    const isFinalCore = i === count - 1;
    const h = hashInt(seed + i * 7919 + 0x517cc1b7);
    const spread = isFinalCore ? 0 : shipRadius * (0.45 + hashToUnit(h) * 0.65);
    const theta = hashToUnit(h ^ 0x2c1b3c6d) * Math.PI * 2;
    const phi = (hashToUnit(h ^ 0x9e3779b9) - 0.5) * 1.1;
    blasts.push({
      delaySec: isFinalCore ? i * 0.28 + 0.18 : i * 0.26,
      offsetX: isFinalCore ? 0 : Math.cos(theta) * Math.cos(phi) * spread,
      offsetY: isFinalCore ? 0 : Math.sin(phi) * spread * 0.65,
      offsetZ: isFinalCore ? 0 : Math.sin(theta) * Math.cos(phi) * spread,
      scale: isFinalCore
        ? shipRadius * (isDestroyer ? 2.8 : 2.3)
        : shipRadius * (0.9 + hashToUnit(h ^ 0x3b8f12) * 0.5),
      shake: isFinalCore ? (isDestroyer ? 0.95 : 0.85) : 0.38 + (i % 2) * 0.14,
      isFinalCore,
    });
  }
  return blasts;
}

// ---------------------------------------------------------------------------
// Prompt 16 — Tactical AI States, Formations & Role-Based Target Selection
// ---------------------------------------------------------------------------

export type TacticalAiState = 'patrol' | 'approach' | 'attack' | 'evade' | 'retreat';

export const AI_STATE_LABELS: Record<TacticalAiState, string> = {
  patrol: 'Patrouille',
  approach: 'Approche',
  attack: 'Attaque',
  evade: 'Esquive',
  retreat: 'Repli',
};

export type AiFormationId = 'wedge' | 'line' | 'escort' | 'circle';

export const AI_FORMATIONS: readonly AiFormationId[] = ['wedge', 'line', 'escort', 'circle'];

export const AI_FORMATION_LABELS: Record<AiFormationId, string> = {
  wedge: 'Formation en V',
  line: 'Ligne de front',
  escort: 'Escorte',
  circle: 'Cercle',
};

export type AiRole = 'interceptor' | 'bomber' | 'gunship' | 'escort_frigate' | 'carrier' | 'line_breaker';

export function resolveAiRoleForArch(arch: EnemyArch): AiRole {
  switch (arch) {
    case 'dreadnought':
    case 'destroyer':
      return 'line_breaker';
    case 'carrier':
    case 'cruiser':
      return 'carrier';
    case 'frigate':
      return 'escort_frigate';
    case 'bomber':
      return 'bomber';
    case 'corvette':
      return 'gunship';
    default:
      return 'interceptor';
  }
}

/**
 * Deterministic close-quarters cinematic combat envelope (80–250 m hull clearance)
 * and capped arcade hitstop timing.
 */
export const CINEMATIC_COMBAT_ENVELOPE = {
  minHullClearanceM: 80,
  maxDuelClearanceM: 250,
  capitalSpawnClearanceMinM: 120,
  capitalSpawnClearanceMaxM: 240,
  escortSpawnClearanceMinM: 95,
  escortSpawnClearanceMaxM: 225,
  capitalFormationSpacingM: 88,
  escortFormationSpacingM: 64,
  maxHitstopSec: 0.14,
  minHitstopTimeScale: 0.18,
} as const;

export type HitstopEventKind =
  | 'shield_break'
  | 'subsystem'
  | 'kill_small'
  | 'kill_corvette'
  | 'kill_capital';

export function computeHullClearanceDist(
  centerDist: number,
  targetRadius: number,
  playerRadius = 12,
): number {
  return Math.max(0, centerDist - Math.max(0, targetRadius) - Math.max(0, playerRadius));
}

export function computeSafeSpawnDist(
  minClearanceM: number,
  maxClearanceM: number,
  targetRadius: number,
  playerRadius: number,
  unitT: number,
): number {
  const t = Math.max(0, Math.min(1, unitT));
  const lo = Math.max(CINEMATIC_COMBAT_ENVELOPE.minHullClearanceM, minClearanceM);
  const hi = Math.max(lo, maxClearanceM);
  return lo + (hi - lo) * t + Math.max(0, targetRadius) + Math.max(0, playerRadius);
}

export function computeHitstopDuration(kind: HitstopEventKind): number {
  let raw = 0;
  switch (kind) {
    case 'shield_break':
      raw = 0.055;
      break;
    case 'subsystem':
      raw = 0.088;
      break;
    case 'kill_small':
      raw = 0.048;
      break;
    case 'kill_corvette':
      raw = 0.075;
      break;
    case 'kill_capital':
      raw = 0.135;
      break;
  }
  return Math.min(CINEMATIC_COMBAT_ENVELOPE.maxHitstopSec, Math.max(0, raw));
}

export function stepHitstopTimer(
  remainingSec: number,
  rawDt: number,
): { remainingSec: number; timeScale: number } {
  const dt = Math.max(0, Math.min(0.1, rawDt));
  const next = Math.max(0, Math.min(CINEMATIC_COMBAT_ENVELOPE.maxHitstopSec, remainingSec) - dt);
  if (next <= 0.0001) return { remainingSec: 0, timeScale: 1.0 };
  const ratio = next / CINEMATIC_COMBAT_ENVELOPE.maxHitstopSec;
  const timeScale =
    CINEMATIC_COMBAT_ENVELOPE.minHitstopTimeScale +
    (1.0 - CINEMATIC_COMBAT_ENVELOPE.minHitstopTimeScale) * (1.0 - Math.min(1, ratio * 1.15));
  return { remainingSec: next, timeScale };
}

/** Deterministic local formation slot offset in meters (tight cinematic battleline default). */
export function computeFormationOffset(
  formation: AiFormationId,
  slotIndex: number,
  totalCount: number,
  spacingM = 84,
): { x: number; y: number; z: number } {
  const safeTotal = Math.max(1, Math.floor(totalCount));
  const idx = Math.max(0, Math.min(safeTotal - 1, Math.floor(slotIndex)));
  const centered = idx - (safeTotal - 1) * 0.5;

  switch (formation) {
    case 'wedge': {
      const rank = Math.ceil(Math.abs(centered));
      return {
        x: Math.round(centered * spacingM),
        y: Math.round((idx % 2 === 0 ? 1 : -1) * rank * spacingM * 0.14),
        z: Math.round(rank * spacingM * 0.85),
      };
    }
    case 'line':
      return {
        x: Math.round(centered * spacingM * 1.15),
        y: 0,
        z: 0,
      };
    case 'escort': {
      const side = idx % 2 === 0 ? -1 : 1;
      const depth = Math.floor(idx / 2) + 1;
      return {
        x: Math.round(side * spacingM * (0.95 + depth * 0.25)),
        y: Math.round((idx % 3 - 1) * spacingM * 0.18),
        z: Math.round(depth * spacingM * 0.55),
      };
    }
    case 'circle': {
      const angle = (idx / safeTotal) * Math.PI * 2;
      const radius = Math.max(spacingM, spacingM * Math.max(1, safeTotal / 3));
      return {
        x: Math.round(Math.cos(angle) * radius),
        y: Math.round(Math.sin(angle * 2) * spacingM * 0.16),
        z: Math.round(Math.sin(angle) * radius),
      };
    }
  }
}

export type AiTargetKind = 'player' | 'fighter' | 'bomber' | 'corvette' | 'cruiser' | 'dreadnought';

export interface AiTargetCandidate {
  id: string;
  kind: AiTargetKind;
  dist: number;
  hpRatio: number; // 0..1
  threatened?: boolean;
}

/**
 * Picks the highest-priority target for a given enemy role.
 * Deterministic lowest-score wins.
 */
export function pickAiTargetByRole(
  role: AiRole,
  candidates: readonly AiTargetCandidate[],
): AiTargetCandidate | null {
  if (candidates.length === 0) return null;
  let best: AiTargetCandidate = candidates[0];
  let bestScore = Infinity;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    let weight = 1.0;

    if (role === 'interceptor') {
      // Fighters strongly counter bombers first, then escort fighters/corvettes
      if (c.kind === 'bomber') weight = 0.5;
      else if (c.kind === 'fighter') weight = 0.65;
      else if (c.kind === 'corvette') weight = 0.85;
      else if (c.kind === 'player') weight = 1.0;
      else weight = 1.35;
    } else if (role === 'bomber') {
      // Bombers prioritize dreadnoughts and heavy capital ships
      if (c.kind === 'dreadnought') weight = 0.45;
      else if (c.kind === 'cruiser') weight = 0.62;
      else if (c.kind === 'player') weight = 0.9;
      else weight = 1.4;
    } else if (role === 'escort_frigate') {
      // Escort frigates screen bombers and fighters attacking their capital ships
      if (c.kind === 'bomber') weight = 0.52;
      else if (c.kind === 'fighter') weight = 0.68;
      else if (c.kind === 'corvette') weight = 0.86;
      else weight = 1.1;
    } else if (role === 'gunship') {
      // Gunships finish damaged mid/small targets and harass player
      if (c.hpRatio < 0.55) weight *= 0.68;
      if (c.kind === 'corvette' || c.kind === 'player') weight *= 0.82;
    } else if (role === 'carrier') {
      // Carriers focus heavy threats or whoever threatens them directly
      if (c.threatened) weight *= 0.6;
      if (c.kind === 'cruiser' || c.kind === 'dreadnought' || c.kind === 'corvette') weight *= 0.8;
    } else if (role === 'line_breaker') {
      // Destroyers & dreadnoughts hunt player flagship & allied cruisers first
      if (c.kind === 'player' || c.kind === 'cruiser' || c.kind === 'dreadnought') weight = 0.62;
      else if (c.kind === 'corvette') weight = 0.9;
      else weight = 1.5;
    }

    const score = Math.max(1, c.dist) * weight;
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export interface TacticalStateInput {
  current: TacticalAiState;
  aggro: boolean;
  dist: number;
  hpRatio: number; // 0..1
  shieldRatio: number; // 0..1
  phaseTimer: number;
  tooClose: boolean;
  behindPlayer: boolean;
  forceRetreat: boolean;
  isCapital: boolean;
  recentlyHit: boolean;
}

export interface TacticalStateOutput {
  next: TacticalAiState;
  durationSec: number;
  changed: boolean;
}

/**
 * Pure deterministic tactical state transition across:
 * patrol -> approach -> attack -> evade -> retreat
 */
export function stepTacticalAiState(input: TacticalStateInput): TacticalStateOutput {
  const {
    current,
    aggro,
    dist,
    hpRatio,
    shieldRatio,
    phaseTimer,
    tooClose,
    behindPlayer,
    forceRetreat,
    isCapital,
    recentlyHit,
  } = input;

  if (!aggro) {
    return { next: 'patrol', durationSec: 4.5, changed: current !== 'patrol' };
  }

  // Retreat takes priority when severely damaged or destroyer engines are lost
  if (forceRetreat || (!isCapital && hpRatio <= 0.24) || (isCapital && hpRatio <= 0.16)) {
    if (current !== 'retreat') {
      return { next: 'retreat', durationSec: 7.5, changed: true };
    }
    return { next: 'retreat', durationSec: Math.max(1.5, phaseTimer), changed: false };
  }

  const engageRange = isCapital ? 1050 : 820;

  if (current === 'patrol') {
    return {
      next: dist > engageRange ? 'approach' : 'attack',
      durationSec: dist > engageRange ? 3.8 : isCapital ? 8.5 : 5.2,
      changed: true,
    };
  }

  if (current === 'approach') {
    if (dist <= engageRange) {
      return { next: 'attack', durationSec: isCapital ? 8.5 : 5.4, changed: true };
    }
    return { next: 'approach', durationSec: phaseTimer, changed: false };
  }

  if (current === 'attack') {
    if (!isCapital && (tooClose || behindPlayer || (shieldRatio <= 0.05 && recentlyHit))) {
      return { next: 'evade', durationSec: 2.2, changed: true };
    }
    if (phaseTimer <= 0) {
      return {
        next: isCapital ? 'approach' : 'evade',
        durationSec: isCapital ? 4.2 : 2.1,
        changed: true,
      };
    }
    return { next: 'attack', durationSec: phaseTimer, changed: false };
  }

  if (current === 'evade') {
    if (phaseTimer <= 0 || dist > (isCapital ? 960 : 420)) {
      return { next: dist > engageRange ? 'approach' : 'attack', durationSec: 4.5, changed: true };
    }
    return { next: 'evade', durationSec: phaseTimer, changed: false };
  }

  // Retreat can recover to approach only if shields recharged and no forced retreat
  if (current === 'retreat' && !forceRetreat && hpRatio > 0.35 && shieldRatio > 0.5 && phaseTimer <= 0) {
    return { next: 'approach', durationSec: 5.0, changed: true };
  }

  return { next: current, durationSec: phaseTimer, changed: false };
}
