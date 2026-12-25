/**
 * Deterministic Procedural Faction & Enemy Spacecraft Blueprint Generator.
 *
 * Defines 3 distinct factions — Rebelles, Empire central, Pirates — each with:
 * - Visual livery palette (primary, armor, accent, thruster tint, shield & weapon colors)
 * - Recognizable hull form language (modular swept, monolithic wedge, jagged raider)
 * - Distinct combat doctrine & stat profile
 *
 * Supports 8 full ship classes:
 * - fighter     (Chasseur)
 * - bomber      (Bombardier)
 * - corvette    (Corvette)
 * - frigate     (Frégate)
 * - cruiser     (Croiseur)
 * - carrier     (Porte-vaisseaux)
 * - destroyer   (Destroyer)
 * - dreadnought (Cuirassé)
 *
 * Also preserves backward-compatible EnemyArch aliases ('corsair', 'aerial_fighter', 'aerial_drone')
 * used by CombatWorld. Zero Math.random() anywhere.
 */

import {
  type CustomShipBlueprint,
  emptyGrid,
  enforceSymmetry,
  SHIP_GRID,
  withBlueprintStyle,
} from './shipBlueprint';
import { hashInt } from './hash';

export type FactionId = 'rebels' | 'central_empire' | 'pirates';
export type EnemyFactionId = FactionId;

export type ShipClassId =
  | 'fighter'
  | 'bomber'
  | 'corvette'
  | 'frigate'
  | 'cruiser'
  | 'carrier'
  | 'destroyer'
  | 'dreadnought';

export type EnemyArch = ShipClassId | 'corsair' | 'aerial_fighter' | 'aerial_drone';

export type FactionHullStyle = 'sleek_modular' | 'monolithic_wedge' | 'jagged_raider';
export type CombatDoctrineId = 'hit_and_run' | 'disciplined_line' | 'swarm_ambush';

export interface FactionCombatStyle {
  id: CombatDoctrineId;
  label: string;
  formation: string;
  summary: string;
  preferredRangeM: number;
  speedMult: number;
  turnMult: number;
  fireRateMult: number;
  damageMult: number;
  shieldMult: number;
  hullMult: number;
  aggression: number; // 0..1
}

export interface EnemyFactionTheme {
  id: FactionId;
  label: string;
  tagline: string;
  hullStyle: FactionHullStyle;
  hullStyleLabel: string;
  primaryColor: string;
  armorColor: string;
  accentColor: string;
  thrusterTintIndex: number;
  shieldColorHex: number;
  boltColorHex: number;
  hudColorHex: string;
  liveryPatterns: readonly number[];
  preferredFinishes: readonly number[];
  wearRange: readonly [number, number];
  combatStyle: FactionCombatStyle;
}

export interface ShipClassSpec {
  id: ShipClassId;
  label: string;
  role: string;
  gridSize: number;
  scaleRange: readonly [number, number];
  approxLengthRangeM: readonly [number, number];
  isCapital: boolean;
  isCarrier: boolean;
  baseHull: number;
  baseShield: number;
  baseSpeed: number;
  baseFirepower: number;
}

export interface GeneratedShipCombatProfile {
  hull: number;
  shield: number;
  maxSpeed: number;
  firepower: number;
  preferredRangeM: number;
  doctrineLabel: string;
  formation: string;
}

export interface GeneratedEnemyShipSpec {
  blueprint: CustomShipBlueprint;
  faction: EnemyFactionTheme;
  shipClass: ShipClassId;
  classSpec: ShipClassSpec;
  displayName: string;
  combatProfile: GeneratedShipCombatProfile;
}

export const FACTION_ORDER: readonly FactionId[] = ['rebels', 'central_empire', 'pirates'];

export const SHIP_CLASS_ORDER: readonly ShipClassId[] = [
  'fighter',
  'bomber',
  'corvette',
  'frigate',
  'cruiser',
  'carrier',
  'destroyer',
  'dreadnought',
];

export const SHIP_CLASSES: Record<ShipClassId, ShipClassSpec> = {
  fighter: {
    id: 'fighter',
    label: 'Chasseur',
    role: 'Interception & chasse aux bombardiers',
    gridSize: SHIP_GRID,
    scaleRange: [1.25, 1.54],
    approxLengthRangeM: [18, 24],
    isCapital: false,
    isCarrier: false,
    baseHull: 85,
    baseShield: 65,
    baseSpeed: 122,
    baseFirepower: 28,
  },
  bomber: {
    id: 'bomber',
    label: 'Bombardier',
    role: 'Frappe lourde anti-cuirassé',
    gridSize: SHIP_GRID,
    scaleRange: [1.75, 2.15],
    approxLengthRangeM: [28, 38],
    isCapital: false,
    isCarrier: false,
    baseHull: 145,
    baseShield: 95,
    baseSpeed: 90,
    baseFirepower: 72,
  },
  corvette: {
    id: 'corvette',
    label: 'Corvette',
    role: 'Escorte rapide & attaque de flanc',
    gridSize: SHIP_GRID,
    scaleRange: [2.55, 3.25],
    approxLengthRangeM: [45, 62],
    isCapital: false,
    isCarrier: false,
    baseHull: 240,
    baseShield: 190,
    baseSpeed: 84,
    baseFirepower: 56,
  },
  frigate: {
    id: 'frigate',
    label: 'Frégate',
    role: 'Escorte rapprochée & défense anti-bombardiers',
    gridSize: 26,
    scaleRange: [4.5, 5.7],
    approxLengthRangeM: [92, 124],
    isCapital: false,
    isCarrier: false,
    baseHull: 560,
    baseShield: 460,
    baseSpeed: 60,
    baseFirepower: 108,
  },
  cruiser: {
    id: 'cruiser',
    label: 'Croiseur',
    role: 'Vaisseau-mère, hangars & commandement',
    gridSize: 30,
    scaleRange: [10.5, 13.0],
    approxLengthRangeM: [215, 290],
    isCapital: true,
    isCarrier: true,
    baseHull: 1850,
    baseShield: 1550,
    baseSpeed: 36,
    baseFirepower: 220,
  },
  carrier: {
    id: 'carrier',
    label: 'Porte-vaisseaux',
    role: 'Projection massive de chasseurs & bombardiers',
    gridSize: 32,
    scaleRange: [13.8, 16.8],
    approxLengthRangeM: [305, 405],
    isCapital: true,
    isCarrier: true,
    baseHull: 2450,
    baseShield: 1850,
    baseSpeed: 26,
    baseFirepower: 180,
  },
  destroyer: {
    id: 'destroyer',
    label: 'Destroyer',
    role: 'Ligne de bataille & artillerie lourde',
    gridSize: 32,
    scaleRange: [14.8, 17.8],
    approxLengthRangeM: [330, 425],
    isCapital: true,
    isCarrier: false,
    baseHull: 2650,
    baseShield: 1950,
    baseSpeed: 28,
    baseFirepower: 330,
  },
  dreadnought: {
    id: 'dreadnought',
    label: 'Cuirassé',
    role: 'Forteresse de ligne & blindage extrême',
    gridSize: 32,
    scaleRange: [17.6, 21.0],
    approxLengthRangeM: [410, 540],
    isCapital: true,
    isCarrier: false,
    baseHull: 3900,
    baseShield: 2900,
    baseSpeed: 20,
    baseFirepower: 440,
  },
};

/**
 * Deterministic rock-paper-scissors combat counter multiplier (Prompt 17):
 * - Bombardier fort contre cuirassé (1.85×) & capitaux lourds (1.45×)
 * - Chasseur fort contre bombardier (1.75×), faible contre cuirassé (0.75×)
 * - Frégate d'escorte efficace contre chasseurs/bombardiers (1.35×)
 */
export function resolveClassCounterMultiplier(
  attacker: EnemyArch,
  defender: EnemyArch,
): number {
  const atk = resolveShipClass(attacker);
  const def = resolveShipClass(defender);
  if (atk === 'bomber') {
    if (def === 'dreadnought') return 1.85;
    if (def === 'destroyer' || def === 'cruiser' || def === 'carrier') return 1.45;
    if (def === 'fighter') return 0.72;
  }
  if (atk === 'fighter') {
    if (def === 'bomber') return 1.75;
    if (def === 'dreadnought') return 0.75;
  }
  if (atk === 'frigate') {
    if (def === 'bomber' || def === 'fighter') return 1.35;
  }
  if (atk === 'dreadnought') {
    if (def === 'cruiser' || def === 'destroyer' || def === 'carrier') return 1.25;
  }
  return 1.0;
}

export const COUNTER_TRIANGLE_SUMMARY: readonly string[] = [
  'Bombardier → fort contre Cuirassé (×1,85)',
  'Chasseur → fort contre Bombardier (×1,75)',
  'Frégate → escorte anti-chasseurs/bombardiers (×1,35)',
];

export const ENEMY_FACTIONS: Record<FactionId, EnemyFactionTheme> = {
  rebels: {
    id: 'rebels',
    label: 'Rebelles',
    tagline: 'Flotte libre et modulaire, bâtie pour la vitesse et les raids précis.',
    hullStyle: 'sleek_modular',
    hullStyleLabel: 'Coque effilée modulaire · ailes en flèche',
    primaryColor: '#566A82',
    armorColor: '#C9D5E3',
    accentColor: '#38BDF8',
    thrusterTintIndex: 1, // Ion cyan
    shieldColorHex: 0x38bdf8,
    boltColorHex: 0x38bdf8,
    hudColorHex: '#38BDF8',
    liveryPatterns: [1, 2, 5],
    preferredFinishes: [1, 3],
    wearRange: [4, 8],
    combatStyle: {
      id: 'hit_and_run',
      label: 'Harcèlement rapide',
      formation: 'Escadrilles mobiles',
      summary: 'Passes rapides à moyenne portée, esquives actives et retrait dès que le bouclier faiblit.',
      preferredRangeM: 195,
      speedMult: 1.14,
      turnMult: 1.16,
      fireRateMult: 1.04,
      damageMult: 0.98,
      shieldMult: 1.06,
      hullMult: 0.94,
      aggression: 0.68,
    },
  },
  central_empire: {
    id: 'central_empire',
    label: 'Empire central',
    tagline: 'Marine régulière aux coques géométriques massives et au feu discipliné.',
    hullStyle: 'monolithic_wedge',
    hullStyleLabel: 'Coin blindé symétrique · ponts en gradins',
    primaryColor: '#343D4D',
    armorColor: '#D6DFEB',
    accentColor: '#F59E0B',
    thrusterTintIndex: 0, // Ambre fusion
    shieldColorHex: 0xf59e0b,
    boltColorHex: 0xfbbf24,
    hudColorHex: '#F59E0B',
    liveryPatterns: [0, 3, 6],
    preferredFinishes: [1, 2],
    wearRange: [1, 4],
    combatStyle: {
      id: 'disciplined_line',
      label: 'Ligne de tir disciplinée',
      formation: 'Phalange ordonnée',
      summary: 'Maintient sa distance, verrouille le secteur par salves régulières et encaisse derrière ses boucliers.',
      preferredRangeM: 235,
      speedMult: 0.92,
      turnMult: 0.92,
      fireRateMult: 1.08,
      damageMult: 1.06,
      shieldMult: 1.2,
      hullMult: 1.14,
      aggression: 0.74,
    },
  },
  pirates: {
    id: 'pirates',
    label: 'Pirates',
    tagline: 'Coques rapiécées et surarmées conçues pour l’abordage et le pillage.',
    hullStyle: 'jagged_raider',
    hullStyleLabel: 'Proue en pinces · ailes inversées et nacelles armées',
    primaryColor: '#544347',
    armorColor: '#A39087',
    accentColor: '#EF4444',
    thrusterTintIndex: 4, // Pourpre solaire
    shieldColorHex: 0xf43f5e,
    boltColorHex: 0xef4444,
    hudColorHex: '#EF4444',
    liveryPatterns: [2, 4, 7],
    preferredFinishes: [0, 3],
    wearRange: [7, 12],
    combatStyle: {
      id: 'swarm_ambush',
      label: 'Assaut rapproché',
      formation: 'Meute opportuniste',
      summary: 'Fonce au contact pour saturer la cible à bout portant, quitte à sacrifier ses boucliers légers.',
      preferredRangeM: 135,
      speedMult: 1.08,
      turnMult: 1.06,
      fireRateMult: 1.12,
      damageMult: 1.15,
      shieldMult: 0.84,
      hullMult: 1.08,
      aggression: 0.93,
    },
  },
};

export const FACTION_LIST: readonly EnemyFactionTheme[] = FACTION_ORDER.map(
  (id) => ENEMY_FACTIONS[id],
);

class LocalRng {
  private s: number;
  constructor(seed: number) {
    this.s = (seed >>> 0) || 918273;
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
  pick<T>(arr: readonly T[]): T {
    return arr[Math.min(arr.length - 1, Math.floor(this.next() * arr.length))];
  }
}

function setCell(grid: boolean[], row: number, col: number, gSize: number): void {
  const r = Math.round(row);
  const c = Math.round(col);
  if (r < 0 || r >= gSize || c < 0 || c >= gSize) return;
  grid[r * gSize + c] = true;
}

/** Paint a symmetric half-span on an N×N grid (row = z or y, halfWidth = cells from center). */
function fillSymSpan(
  grid: boolean[],
  row: number,
  minXFromCenter: number,
  maxXFromCenter: number,
  gSize: number,
): void {
  const r = Math.round(row);
  if (r < 0 || r >= gSize) return;
  const half = Math.floor(gSize / 2);
  const lo = Math.max(0, Math.floor(minXFromCenter));
  const hi = Math.min(half - 1, Math.floor(maxXFromCenter));
  for (let dx = lo; dx <= hi; dx++) {
    grid[r * gSize + (half - 1 - dx)] = true;
    grid[r * gSize + (half + dx)] = true;
  }
}

/** Paint a vertical span in side view at column z (row 0 = top, row N-1 = bottom). */
function fillSideCol(
  grid: boolean[],
  colZ: number,
  topRow: number,
  botRow: number,
  gSize: number,
): void {
  const c = Math.round(colZ);
  if (c < 0 || c >= gSize) return;
  const r0 = Math.max(0, Math.floor(topRow));
  const r1 = Math.min(gSize - 1, Math.ceil(botRow));
  for (let r = r0; r <= r1; r++) {
    grid[r * gSize + c] = true;
  }
}

export function resolveShipClass(arch: EnemyArch): ShipClassId {
  if (arch === 'corsair' || arch === 'aerial_fighter' || arch === 'aerial_drone') {
    return 'fighter';
  }
  return arch;
}

/**
 * Picks a hostile faction for combat encounters (the player belongs to the Rebelles).
 * Empire central dominates heavy/atmospheric patrols; Pirates dominate raids and skirmishes.
 */
export function pickEnemyFaction(arch: EnemyArch, seed: number): EnemyFactionTheme {
  const rng = new LocalRng(hashInt(seed ^ 0x51f2a9));
  if (arch === 'aerial_fighter' || arch === 'aerial_drone') {
    return rng.next() < 0.68 ? ENEMY_FACTIONS.central_empire : ENEMY_FACTIONS.pirates;
  }
  if (
    arch === 'cruiser' ||
    arch === 'carrier' ||
    arch === 'destroyer' ||
    arch === 'dreadnought' ||
    arch === 'frigate'
  ) {
    return rng.next() < 0.62 ? ENEMY_FACTIONS.central_empire : ENEMY_FACTIONS.pirates;
  }
  return rng.next() < 0.56 ? ENEMY_FACTIONS.pirates : ENEMY_FACTIONS.central_empire;
}

// --- Per-class, faction-shaped 3-axis silhouette sculptors ---

function sculptFighterHull(
  top: boolean[],
  side: boolean[],
  front: boolean[],
  gSize: number,
  faction: EnemyFactionTheme,
  arch: EnemyArch,
  rng: LocalRng,
): { cockpitStyle: number; hullSmooth: number } {
  const gHalf = Math.floor(gSize / 2);
  const variant = rng.int(0, 1);

  if (arch === 'aerial_drone') {
    const wingSpan = rng.range(8.2, 10.4);
    for (let z = 3; z <= 19; z++) {
      const t = (z - 3) / 16;
      if (faction.hullStyle === 'monolithic_wedge') {
        const env = t < 0.62 ? t / 0.62 : (1 - t) / 0.38;
        fillSymSpan(top, z, 0, 1.3 + env * (wingSpan - 1.3), gSize);
      } else if (faction.hullStyle === 'jagged_raider') {
        if (z < 10) fillSymSpan(top, z, 2.0, 4.4, gSize);
        else fillSymSpan(top, z, 0, Math.min(wingSpan, 2.8 + (1 - Math.abs(t - 0.62) * 2) * 7.2), gSize);
      } else {
        const outer = Math.min(wingSpan, 1.4 + t * (wingSpan + 1.1));
        const inner = z > 12 ? (z - 12) * 1.1 : 0;
        if (outer >= inner) fillSymSpan(top, z, inner, outer, gSize);
      }
      const thick = Math.sin(t * Math.PI);
      fillSideCol(side, z, 11 - thick * 2.1, 13 + thick * 1.8, gSize);
    }
    for (let y = 9; y <= 14; y++) {
      fillSymSpan(front, y, 0, y >= 11 && y <= 12 ? wingSpan : 3.2, gSize);
    }
    return { cockpitStyle: 3, hullSmooth: 2 };
  }

  const noseZ = 1;
  const tailZ = gSize - 2;
  const wingSpan = rng.range(9.2, 11.4);

  for (let z = noseZ; z <= tailZ; z++) {
    const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

    if (faction.hullStyle === 'sleek_modular') {
      // Rebelles: needle nose, swept wings + canards or twin sleek engine booms
      const bodyW = t < 0.24 ? 0.6 + t * 5.8 : t > 0.85 ? 2.1 : 2.0 + Math.sin(t * Math.PI) * 0.8;
      fillSymSpan(top, z, 0, bodyW, gSize);
      if (variant === 0) {
        if (z >= 5 && z <= 7) fillSymSpan(top, z, 0, 4.4, gSize); // front canards
        if (z >= 10 && z <= 19) {
          const wt = (z - 10) / 9;
          fillSymSpan(top, z, 0, bodyW + (wingSpan - bodyW) * Math.pow(wt, 0.72), gSize);
        }
      } else {
        // Twin slim wing-pod interceptor
        if (z >= 9 && z <= 18) {
          const wt = (z - 9) / 9;
          fillSymSpan(top, z, 0, bodyW + (wingSpan - bodyW) * Math.sin(wt * Math.PI * 0.9), gSize);
        }
        if (z >= 15 && z <= 21) fillSymSpan(top, z, 3.6, 5.2, gSize);
      }
      const topY = t < 0.18 ? 11 : t > 0.28 && t < 0.56 ? 8.2 : t > 0.82 ? 7.6 : 9.8;
      fillSideCol(side, z, topY, 13.8, gSize);
    } else if (faction.hullStyle === 'monolithic_wedge') {
      // Empire central: crisp angular delta/dagger or hexagonal twin-fin patrol fighter
      if (variant === 0) {
        const env = t < 0.78 ? Math.pow(t / 0.78, 0.92) : (1 - t) / 0.22;
        fillSymSpan(top, z, 0, 1.0 + env * (wingSpan - 1.0), gSize);
      } else {
        const core = 1.4 + t * 2.4;
        fillSymSpan(top, z, 0, core, gSize);
        if (z >= 7 && z <= 19) {
          fillSymSpan(top, z, Math.max(core, 7.0), Math.min(gHalf - 1, wingSpan), gSize);
          if (z >= 11 && z <= 15) fillSymSpan(top, z, 0, Math.min(gHalf - 1, wingSpan), gSize);
        }
      }
      const topY = t < 0.18 ? 10.6 : t > 0.35 && t < 0.7 ? 8.0 : 9.4;
      fillSideCol(side, z, topY, 14.4, gSize);
    } else {
      // Pirates: split forward fangs + forward-swept scythe blades or heavy outboard gun pods
      const bodyW = t < 0.22 ? 1.1 + t * 7.2 : 2.6 + Math.sin(t * Math.PI) * 1.1;
      if (z < noseZ + 5) {
        fillSymSpan(top, z, 1.6, 3.6, gSize); // twin forward prongs
      } else {
        fillSymSpan(top, z, 0, bodyW, gSize);
      }
      if (variant === 0) {
        if (z >= 6 && z <= 17) {
          const wt = 1 - (z - 6) / 11; // forward-swept scythe
          fillSymSpan(top, z, 0, bodyW + (wingSpan - bodyW) * (0.32 + 0.68 * Math.pow(wt, 0.75)), gSize);
        }
      } else {
        if (z >= 8 && z <= 20) fillSymSpan(top, z, 5.8, wingSpan * 0.94, gSize);
        if (z >= 11 && z <= 14) fillSymSpan(top, z, 0, wingSpan * 0.94, gSize);
      }
      const topY = t < 0.2 ? 10.2 : t > 0.32 && t < 0.6 ? 7.8 : 9.2;
      fillSideCol(side, z, topY, 14.8, gSize);
    }
  }

  for (let y = 8; y <= 15; y++) {
    const isWingBand = y >= 10 && y <= 13;
    const span = isWingBand ? wingSpan : y <= 9 ? 2.5 : 3.4;
    fillSymSpan(front, y, 0, span, gSize);
  }

  return {
    cockpitStyle:
      faction.hullStyle === 'monolithic_wedge'
        ? rng.pick([3, 6])
        : faction.hullStyle === 'jagged_raider'
          ? rng.pick([5, 6, 7])
          : rng.pick([1, 3, 7]),
    hullSmooth: faction.hullStyle === 'monolithic_wedge' ? 1 : faction.hullStyle === 'sleek_modular' ? 3 : 2,
  };
}

function sculptCorvetteHull(
  top: boolean[],
  side: boolean[],
  front: boolean[],
  gSize: number,
  faction: EnemyFactionTheme,
  rng: LocalRng,
): { cockpitStyle: number; hullSmooth: number } {
  const gHalf = Math.floor(gSize / 2);
  const noseZ = 1;
  const tailZ = gSize - 2;
  const wingSpan = rng.range(9.4, 11.4);

  for (let z = noseZ; z <= tailZ; z++) {
    const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

    if (faction.hullStyle === 'sleek_modular') {
      // Rebelles: elongated twin-boom catamaran corvette with sleek mid-hull wings
      const hullW = 3.2 + Math.sin(t * Math.PI) * 1.4;
      if (z < 7) {
        fillSymSpan(top, z, 1.8, 4.6, gSize);
      } else {
        fillSymSpan(top, z, 0, hullW, gSize);
      }
      if (z >= 10 && z <= 18) {
        const wt = (z - 10) / 8;
        fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * Math.sin(wt * Math.PI * 0.88 + 0.12), gSize);
      }
      const topY = t < 0.16 ? 10.2 : t > 0.36 && t < 0.68 ? 7.4 : 9.0;
      fillSideCol(side, z, topY, 15.2, gSize);
    } else if (faction.hullStyle === 'monolithic_wedge') {
      // Empire central: heavy armored wedge gunship with terraced dorsal bridge
      const wedgeW = t < 0.82 ? 1.8 + Math.pow(t / 0.82, 0.86) * (wingSpan - 1.8) : wingSpan * 0.78;
      fillSymSpan(top, z, 0, wedgeW, gSize);
      const topY = t < 0.18 ? 10.5 : t > 0.5 && t < 0.8 ? 6.2 : 8.8;
      fillSideCol(side, z, topY, 16.0, gSize);
    } else {
      // Pirates: broad hammerhead ramming prow + outboard armored gun sponsons
      const coreW = t < 0.24 ? 3.2 + (t / 0.24) * 5.8 : t < 0.62 ? 3.6 : 5.2;
      fillSymSpan(top, z, 0, coreW, gSize);
      if (z >= 9 && z <= 18) {
        fillSymSpan(top, z, 6.0, Math.min(gHalf - 1, wingSpan), gSize);
        if (z >= 12 && z <= 15) fillSymSpan(top, z, 0, Math.min(gHalf - 1, wingSpan), gSize);
      }
      const topY = t < 0.14 ? 9.5 : t > 0.34 && t < 0.64 ? 6.8 : 8.8;
      fillSideCol(side, z, topY, 16.4, gSize);
    }
  }

  for (let y = 6; y <= 16; y++) {
    const distMid = Math.abs(y - 11.5);
    const span = y <= 8 ? 3.8 : distMid < 2.3 ? wingSpan : 5.2;
    fillSymSpan(front, y, 0, span, gSize);
  }

  return {
    cockpitStyle: faction.hullStyle === 'monolithic_wedge' ? 4 : rng.pick([2, 4, 6]),
    hullSmooth: faction.hullStyle === 'sleek_modular' ? 2 : 1,
  };
}

function sculptFrigateHull(
  top: boolean[],
  side: boolean[],
  front: boolean[],
  gSize: number,
  faction: EnemyFactionTheme,
  rng: LocalRng,
): { cockpitStyle: number; hullSmooth: number } {
  const gHalf = Math.floor(gSize / 2);
  const noseZ = 1;
  const tailZ = gSize - 2;
  const maxSpan = gHalf - 1;

  for (let z = noseZ; z <= tailZ; z++) {
    const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

    if (faction.hullStyle === 'sleek_modular') {
      // Rebelles: long sleek escort frigate with twin lateral stabilizer fins & recessed stern bays
      const spineW = t < 0.18 ? 1.4 + (t / 0.18) * 3.4 : t < 0.72 ? 4.8 + Math.sin(t * Math.PI) * 1.4 : 4.4;
      fillSymSpan(top, z, 0, spineW, gSize);
      if (t >= 0.32 && t <= 0.68) {
        const wt = (t - 0.32) / 0.36;
        fillSymSpan(top, z, 0, spineW + (maxSpan - spineW) * Math.sin(wt * Math.PI) * 0.92, gSize);
      }
      if (t >= 0.74 && t <= 0.94) {
        fillSymSpan(top, z, 2.2, 6.8, gSize);
      }
      const topY = t < 0.16 ? 11.5 : t > 0.42 && t < 0.72 ? 7.5 : 9.6;
      const botY = t < 0.14 ? 15.5 : 17.5;
      fillSideCol(side, z, topY, botY, gSize);
    } else if (faction.hullStyle === 'monolithic_wedge') {
      // Empire central: stepped spearhead frigate with crenellated broadside weapon decks
      const baseW = t < 0.78 ? 1.6 + Math.pow(t / 0.78, 0.82) * (maxSpan - 2.2) : maxSpan * 0.76;
      const notch = (z === 9 || z === 15) ? -1.4 : 0;
      fillSymSpan(top, z, 0, Math.max(2.2, baseW + notch), gSize);
      const topY = t < 0.15 ? 11.5 : t > 0.56 && t < 0.84 ? 6.5 : 9.2;
      const botY = t < 0.15 ? 15.8 : 18.2;
      fillSideCol(side, z, topY, botY, gSize);
    } else {
      // Pirates: split-jaw assault frigate with oversized side cannon pods & bristling prow
      if (t < 0.26) {
        fillSymSpan(top, z, 2.2, 5.2 + t * 10, gSize);
      } else {
        fillSymSpan(top, z, 0, 5.4 + Math.sin(t * Math.PI) * 1.8, gSize);
      }
      if (t >= 0.35 && t <= 0.82) {
        fillSymSpan(top, z, 6.2, maxSpan, gSize);
        if (t >= 0.46 && t <= 0.62) fillSymSpan(top, z, 0, maxSpan, gSize);
      }
      const topY = t < 0.18 ? 10.5 : t > 0.36 && t < 0.7 ? 7.0 : 9.4;
      const botY = t < 0.16 ? 16.0 : 18.5;
      fillSideCol(side, z, topY, botY, gSize);
    }
  }

  for (let y = 6; y <= 18; y++) {
    const span = y <= 8 ? 4.2 : y >= 11 && y <= 15 ? maxSpan : 6.4;
    fillSymSpan(front, y, 0, span, gSize);
  }

  return {
    cockpitStyle: faction.hullStyle === 'monolithic_wedge' ? 4 : rng.pick([2, 4, 6]),
    hullSmooth: faction.hullStyle === 'sleek_modular' ? 2 : 1,
  };
}

function sculptCruiserHull(
  top: boolean[],
  side: boolean[],
  front: boolean[],
  gSize: number,
  faction: EnemyFactionTheme,
  rng: LocalRng,
): { cockpitStyle: number; hullSmooth: number } {
  const gHalf = Math.floor(gSize / 2);
  const noseZ = 1;
  const tailZ = gSize - 2;
  const maxSpan = gHalf - 1;

  for (let z = noseZ; z <= tailZ; z++) {
    const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

    if (faction.hullStyle === 'sleek_modular') {
      // Rebelles: elongated twin-hull carrier cruiser with central launch trench & wide rear propulsion pods
      if (z < 12) {
        fillSymSpan(top, z, 2.0, 5.8 + t * 8.2, gSize);
      } else {
        fillSymSpan(top, z, 0, z < 23 ? 10.8 : 8.6, gSize);
      }
      if (z >= 14 && z <= 25) {
        fillSymSpan(top, z, 5.4, maxSpan, gSize);
      }
      const topY = t < 0.2 ? 11.2 : t > 0.54 && t < 0.84 ? 7.2 : 10.0;
      const botY = t < 0.18 ? 17.5 : 20.2;
      fillSideCol(side, z, topY, botY, gSize);
    } else if (faction.hullStyle === 'monolithic_wedge') {
      // Empire central: monumental terraced dreadnought carrier with stern command citadel
      const prowW =
        t < 0.22
          ? 2.4 + (t / 0.22) * 5.6
          : t < 0.65
            ? 8.0 + ((t - 0.22) / 0.43) * 4.4
            : t < 0.88
              ? 12.6
              : 9.8;
      fillSymSpan(top, z, 0, Math.min(maxSpan, prowW), gSize);
      const topY = t < 0.14 ? 12.2 : t > 0.64 && t < 0.86 ? 6.0 : t > 0.3 && t < 0.64 ? 8.8 : 10.6;
      const botY = t < 0.12 ? 17.2 : 21.2;
      fillSideCol(side, z, topY, botY, gSize);
    } else {
      // Pirates: jagged boarding cruiser with horned bow mandibles & protruding side hangar sponsons
      if (z < 10) {
        fillSymSpan(top, z, 2.8, 7.2 + t * 8.5, gSize);
      } else {
        const core = 7.4 + Math.sin(t * Math.PI) * 2.4;
        fillSymSpan(top, z, 0, core, gSize);
      }
      if ((z >= 11 && z <= 16) || (z >= 19 && z <= 25)) {
        fillSymSpan(top, z, 5.2, maxSpan, gSize);
      }
      const topY = t < 0.18 ? 10.5 : t > 0.44 && t < 0.78 ? 6.8 : 9.6;
      const botY = t < 0.16 ? 17.8 : 21.0;
      fillSideCol(side, z, topY, botY, gSize);
    }
  }

  for (let y = 6; y <= 21; y++) {
    const span = y <= 8 ? 4.4 : y >= 11 && y <= 16 ? maxSpan : 8.8;
    fillSymSpan(front, y, 0, span, gSize);
  }

  return {
    cockpitStyle: faction.hullStyle === 'monolithic_wedge' ? 4 : rng.pick([2, 4, 6]),
    hullSmooth: faction.hullStyle === 'sleek_modular' ? 2 : 1,
  };
}

function sculptDestroyerHull(
  top: boolean[],
  side: boolean[],
  front: boolean[],
  gSize: number,
  faction: EnemyFactionTheme,
  rng: LocalRng,
): { cockpitStyle: number; hullSmooth: number } {
  const gHalf = Math.floor(gSize / 2);
  const noseZ = 1;
  const tailZ = gSize - 2;
  const maxSpan = gHalf - 1;

  for (let z = noseZ; z <= tailZ; z++) {
    const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

    if (faction.hullStyle === 'sleek_modular') {
      // Rebelles: razor spearhead artillery destroyer with long railgun prow & sweeping blade wings
      const hullW = t < 0.68 ? 1.8 + Math.pow(t / 0.68, 0.88) * (maxSpan - 2.0) : maxSpan - (t - 0.68) * 16;
      fillSymSpan(top, z, 0, Math.max(4.4, hullW), gSize);
      if (t >= 0.72 && t <= 0.92) {
        fillSymSpan(top, z, 3.2, 10.8, gSize);
      }
      const topY = t < 0.18 ? 13.0 : t > 0.48 && t < 0.76 ? 6.8 : 10.2;
      const botY = t < 0.16 ? 18.0 : 21.8;
      fillSideCol(side, z, topY, botY, gSize);
    } else if (faction.hullStyle === 'monolithic_wedge') {
      // Empire central: iconic colossal triangular imperial star destroyer with tiered dorsal citadel
      const triW = t < 0.84 ? 1.4 + Math.pow(t / 0.84, 0.95) * (maxSpan - 1.4) : maxSpan * 0.72;
      fillSymSpan(top, z, 0, triW, gSize);
      if (z >= 25 && z <= 29) {
        fillSymSpan(top, z, 2.2, 9.6, gSize); // stern engine block
      }
      const topY = t < 0.15 ? 13.4 : t > 0.66 && t < 0.86 ? 5.6 : t > 0.34 && t < 0.66 ? 9.2 : 11.4;
      const botY = t < 0.14 ? 18.2 : 22.4;
      fillSideCol(side, z, topY, botY, gSize);
    } else {
      // Pirates: brutal siege ram destroyer with armored broadside batteries & twin dread-prows
      if (t < 0.24) {
        fillSymSpan(top, z, 2.4, 7.6 + t * 14, gSize);
      } else {
        const broadW = t < 0.76 ? 9.6 + Math.sin(t * Math.PI) * 3.8 : 10.2;
        fillSymSpan(top, z, 0, Math.min(maxSpan, broadW), gSize);
      }
      if (z >= 10 && z <= 14) fillSymSpan(top, z, 0, maxSpan, gSize);
      if (z >= 19 && z <= 24) fillSymSpan(top, z, 4.0, maxSpan, gSize);
      const topY = t < 0.16 ? 11.2 : t > 0.46 && t < 0.8 ? 6.4 : 9.8;
      const botY = t < 0.16 ? 18.6 : 22.6;
      fillSideCol(side, z, topY, botY, gSize);
    }
  }

  for (let y = 6; y <= 23; y++) {
    const span = y <= 8 ? 4.8 : y >= 11 && y <= 17 ? maxSpan : 9.6;
    fillSymSpan(front, y, 0, span, gSize);
  }

  return {
    cockpitStyle: faction.hullStyle === 'monolithic_wedge' ? 4 : rng.pick([2, 4, 6]),
    hullSmooth: faction.hullStyle === 'sleek_modular' ? 2 : 1,
  };
}

const NAMES_BY_FACTION_AND_CLASS: Record<FactionId, Record<ShipClassId, readonly string[]>> = {
  rebels: {
    fighter: ['Épervier Libre', 'Faucon Solaire', 'Flèche Boréale', 'Intercepteur Aube'],
    bomber: ['Bombardier Foudre', 'Torpilleur Nova', 'Marteau Libre', 'Sapeur Stellaire'],
    corvette: ['Corvette Mistral', 'Escorteur Zéphyr', 'Éclaireur Polaris', 'Brise-Blocus Orion'],
    frigate: ['Frégate Bastion', 'Frégate Horizon', 'Sentinelle Libre', 'Frégate Véga'],
    cruiser: ['Croiseur Espoir', 'Croiseur Insurgé', 'Porte-Escadre Nébula', 'Croiseur Aurore'],
    carrier: ['Porte-vaisseaux Boréal', 'Arche Aube', 'Quai Orbital Libre', 'Porte-Flotte Sirius'],
    destroyer: ['Destroyer Foudre', 'Destroyer Libérateur', 'Briseur de Ligne Atlas', 'Destroyer Équinoxe'],
    dreadnought: ['Cuirassé Titan', 'Cuirassé Aegis', 'Colosse Libre', 'Cuirassé Étoile'],
  },
  central_empire: {
    fighter: ['Intercepteur Impérial', 'Lancier du Trône', 'Aigle Central', 'Garde Stellaire'],
    bomber: ['Bombardier Impérial', 'Frappeur Écarlate', 'Torpilleur Solis', 'Brise-Coque Rex'],
    corvette: ['Corvette Égide', 'Patrouilleur Impérial', 'Corvette Sceptre', 'Escorteur Solis'],
    frigate: ['Frégate Souveraine', 'Frégate Citadelle', 'Frégate Praetor', 'Frégate Édict'],
    cruiser: ['Croiseur Souverain', 'Croiseur Impérial', 'Croiseur Couronne', 'Porte-Légion Apex'],
    carrier: ['Porte-vaisseaux Trône', 'Porte-Légion Sol', 'Citadelle Mobile', 'Arche Impériale'],
    destroyer: ['Destroyer Dominateur', 'Destroyer Impérator', 'Destroyer Éclipse', 'Destroyer Léviathan'],
    dreadnought: ['Cuirassé Souverain', 'Cuirassé Dominium', 'Forteresse Kronos', 'Cuirassé Apex'],
  },
  pirates: {
    fighter: ['Corsaire Krait', 'Pillard Vex', 'Raider Scorp', 'Vipère Rouge'],
    bomber: ['Bombardier Pilleur', 'Torpilleur Fang', 'Perce-Coque Griffe', 'Saboteur Noir'],
    corvette: ['Corvette Kraken', 'Ravageur Écarlate', 'Chacal Armé', 'Flibustier Borée'],
    frigate: ['Frégate Écorcheur', 'Canonnière Hydre', 'Frégate Charybde', 'Frégate Sabord'],
    cruiser: ['Croiseur Requin', 'Croiseur Abordeur', 'Croiseur Malstrom', 'Porte-Pilleurs Némésis'],
    carrier: ['Porte-Corsaires Abysse', 'Repaire Mobile', 'Barge des Ombres', 'Porte-Pilleurs Vrak'],
    destroyer: ['Destroyer Broyeur', 'Destroyer Moloch', 'Bélier des Brumes', 'Destroyer Carnage'],
    dreadnought: ['Cuirassé Béhémoth', 'Mastodonte Noir', 'Léviathan des Brumes', 'Cuirassé Scythe'],
  },
};

export function computeFactionShipCombatProfile(
  faction: EnemyFactionTheme,
  classSpec: ShipClassSpec,
): GeneratedShipCombatProfile {
  const cs = faction.combatStyle;
  const classRangeScale =
    classSpec.id === 'dreadnought'
      ? 1.58
      : classSpec.id === 'destroyer' || classSpec.id === 'carrier'
        ? 1.45
        : classSpec.id === 'cruiser'
          ? 1.3
          : classSpec.id === 'frigate'
            ? 1.15
            : classSpec.id === 'bomber'
              ? 1.12
              : classSpec.id === 'corvette'
                ? 1.05
                : 0.9;
  return {
    hull: Math.round(classSpec.baseHull * cs.hullMult),
    shield: Math.round(classSpec.baseShield * cs.shieldMult),
    maxSpeed: Math.round(classSpec.baseSpeed * cs.speedMult),
    firepower: Math.round(classSpec.baseFirepower * cs.damageMult * cs.fireRateMult),
    preferredRangeM: Math.round(cs.preferredRangeM * classRangeScale),
    doctrineLabel: cs.label,
    formation: cs.formation,
  };
}

/**
 * Procedurally sculpts a unique, cohesive 3-axis CustomShipBlueprint for a given faction & ship class.
 * 100% deterministic for a given `(arch, seed, forcedFaction)`.
 */
export function generateEnemyShipSpec(
  arch: EnemyArch,
  seed: number,
  forcedFaction?: EnemyFactionId,
): GeneratedEnemyShipSpec {
  const shipClass = resolveShipClass(arch);
  const classSpec = SHIP_CLASSES[shipClass];
  const faction = forcedFaction ? ENEMY_FACTIONS[forcedFaction] : pickEnemyFaction(arch, seed);
  const rng = new LocalRng(hashInt(seed ^ 0x9e3779b9 ^ (shipClass.length << 13) ^ (faction.id.length << 5)));

  const gSize = classSpec.gridSize;
  const gHalf = Math.floor(gSize / 2);

  const top = emptyGrid(gSize);
  const side = emptyGrid(gSize);
  const front = emptyGrid(gSize);

  const isDrone = arch === 'aerial_drone';
  const scale = isDrone
    ? rng.range(0.92, 1.12)
    : rng.range(classSpec.scaleRange[0], classSpec.scaleRange[1]);

  let engineStyle =
    faction.hullStyle === 'monolithic_wedge'
      ? rng.pick([1, 2])
      : faction.hullStyle === 'jagged_raider'
        ? rng.pick([0, 3])
        : rng.pick([0, 1, 2]);
  let weaponStyle =
    faction.hullStyle === 'monolithic_wedge'
      ? rng.pick([1, 2])
      : faction.hullStyle === 'jagged_raider'
        ? rng.pick([2, 3])
        : rng.pick([0, 1]);
  let detailStyle =
    faction.hullStyle === 'monolithic_wedge'
      ? rng.pick([0, 2])
      : faction.hullStyle === 'jagged_raider'
        ? rng.pick([1, 3])
        : rng.pick([0, 1, 2]);

  let sculptMeta: { cockpitStyle: number; hullSmooth: number };
  if (shipClass === 'destroyer' || shipClass === 'dreadnought') {
    sculptMeta = sculptDestroyerHull(top, side, front, gSize, faction, rng);
    engineStyle = rng.pick([1, 2, 3]);
    weaponStyle = rng.pick([1, 2, 3]);
    detailStyle = rng.pick([0, 2, 3]);
  } else if (shipClass === 'cruiser' || shipClass === 'carrier') {
    sculptMeta = sculptCruiserHull(top, side, front, gSize, faction, rng);
    engineStyle = rng.pick([1, 2, 3]);
    weaponStyle = rng.pick([1, 2, 3]);
    detailStyle = rng.pick([0, 2, 3]);
  } else if (shipClass === 'frigate') {
    sculptMeta = sculptFrigateHull(top, side, front, gSize, faction, rng);
  } else if (shipClass === 'corvette' || shipClass === 'bomber') {
    sculptMeta = sculptCorvetteHull(top, side, front, gSize, faction, rng);
  } else {
    sculptMeta = sculptFighterHull(top, side, front, gSize, faction, arch, rng);
  }

  // Guarantee non-empty central spine across all 3 views for robust SDF hull carving
  const spineLo = Math.floor(gSize * 0.28);
  const spineHi = Math.floor(gSize * 0.72);
  const yMidLo = Math.floor(gSize * 0.42);
  const yMidHi = Math.floor(gSize * 0.56);
  for (let z = spineLo; z <= spineHi; z++) {
    setCell(top, z, gHalf - 1, gSize);
    setCell(top, z, gHalf, gSize);
    fillSideCol(side, z, yMidLo, yMidHi, gSize);
  }
  for (let y = yMidLo; y <= yMidHi; y++) {
    setCell(front, y, gHalf - 1, gSize);
    setCell(front, y, gHalf, gSize);
  }

  const symTop = enforceSymmetry(top, gSize);
  const symFront = enforceSymmetry(front, gSize);

  const namePool =
    arch === 'aerial_drone'
      ? ['Drone Sentinelle', 'Essaim Guêpe', 'Sonde Chasseuse']
      : NAMES_BY_FACTION_AND_CLASS[faction.id][shipClass];
  const displayName = rng.pick(namePool);

  let packedDetailSeed = rng.int(1, 65535);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'engineStyle', engineStyle);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'weaponStyle', weaponStyle);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'detailStyle', detailStyle);

  const isHeavy = shipClass === 'cruiser' || shipClass === 'destroyer';
  const isMid = shipClass === 'corvette' || shipClass === 'frigate';

  const blueprint: CustomShipBlueprint = {
    mode: 'custom',
    presetName: displayName,
    gridSize: gSize,
    isCarrier: classSpec.isCarrier,
    top: symTop,
    side,
    front: symFront,
    detailSeed: packedDetailSeed,
    primaryColor: faction.primaryColor,
    armorColor: faction.armorColor,
    accentColor: faction.accentColor,
    liveryPattern: rng.pick(faction.liveryPatterns),
    thrusterTintIndex: faction.thrusterTintIndex,
    scale,
    thrusterDensity: isHeavy ? rng.int(12, 15) : isMid ? rng.int(10, 14) : isDrone ? rng.int(4, 7) : rng.int(8, 12),
    finStyle: isHeavy ? rng.int(6, 10) : isMid ? rng.int(7, 11) : rng.int(8, 14),
    antennaStyle: isHeavy ? rng.int(11, 15) : isMid ? rng.int(9, 13) : isDrone ? rng.int(3, 6) : rng.int(5, 10),
    ventStyle: isHeavy ? rng.int(10, 14) : isMid ? rng.int(8, 12) : rng.int(4, 9),
    armorGreebles: isHeavy ? rng.int(12, 15) : isMid ? rng.int(9, 14) : isDrone ? rng.int(3, 6) : rng.int(6, 10),
    hullLights: isHeavy ? rng.int(12, 15) : isMid ? rng.int(10, 14) : rng.int(9, 13),
    cockpitStyle: sculptMeta.cockpitStyle,
    finish: rng.pick(faction.preferredFinishes),
    textureWear: rng.int(faction.wearRange[0], faction.wearRange[1]),
    panelDetail: rng.int(5, 7),
    hullSmooth: sculptMeta.hullSmooth,
  };

  return {
    blueprint,
    faction,
    shipClass,
    classSpec,
    displayName,
    combatProfile: computeFactionShipCombatProfile(faction, classSpec),
  };
}

/** Explicit helper for inspecting or spawning a specific faction & ship class pair. */
export function generateFactionShipSpec(
  factionId: FactionId,
  shipClass: ShipClassId,
  seed: number,
): GeneratedEnemyShipSpec {
  return generateEnemyShipSpec(shipClass, seed, factionId);
}
