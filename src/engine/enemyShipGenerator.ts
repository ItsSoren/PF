/**
 * Deterministic Procedural Enemy Spacecraft Blueprint Generator.
 *
 * Generates genuine player-grade CustomShipBlueprints with richer multi-variant 3-axis
 * silhouettes per class (corsair, corvette, cruiser, aerial_fighter, aerial_drone) and
 * 6 distinct faction liveries, built with the same sculpted aerospace engine
 * (`buildCustomSpacecraft`) used for the player's Hangar ships.
 *
 * Zero Math.random() anywhere.
 */

import {
  type CustomShipBlueprint,
  emptyGrid,
  enforceSymmetry,
  SHIP_GRID,
  SHIP_HALF,
  withBlueprintStyle,
} from './shipBlueprint';
import { hashInt } from './hash';

export type EnemyArch = 'corsair' | 'corvette' | 'cruiser' | 'aerial_fighter' | 'aerial_drone';
export type EnemyFactionId =
  | 'crimson_corsairs'
  | 'amber_syndicate'
  | 'sky_guard'
  | 'phantom_wing'
  | 'emerald_legion'
  | 'obsidian_fleet';

export interface EnemyFactionTheme {
  id: EnemyFactionId;
  label: string;
  primaryColor: string;
  armorColor: string;
  accentColor: string;
  thrusterTintIndex: number;
  shieldColorHex: number;
  boltColorHex: number;
  hudColorHex: string;
}

export const ENEMY_FACTIONS: Record<EnemyFactionId, EnemyFactionTheme> = {
  crimson_corsairs: {
    id: 'crimson_corsairs',
    label: 'Corsaires Pourpre',
    primaryColor: '#606D82',
    armorColor: '#B4C0D4',
    accentColor: '#FF4757',
    thrusterTintIndex: 4, // Pourpre solaire
    shieldColorHex: 0xf43f5e,
    boltColorHex: 0xef4444,
    hudColorHex: '#EF4444',
  },
  amber_syndicate: {
    id: 'amber_syndicate',
    label: 'Syndicat Ambre',
    primaryColor: '#6B5A49',
    armorColor: '#B59B7E',
    accentColor: '#FBBF24',
    thrusterTintIndex: 0, // Ambre fusion
    shieldColorHex: 0xf59e0b,
    boltColorHex: 0xf97316,
    hudColorHex: '#F59E0B',
  },
  sky_guard: {
    id: 'sky_guard',
    label: 'Garde Atmosphérique',
    primaryColor: '#4D6785',
    armorColor: '#95B2D4',
    accentColor: '#38BDF8',
    thrusterTintIndex: 1, // Ion cyan
    shieldColorHex: 0x38bdf8,
    boltColorHex: 0xf97316,
    hudColorHex: '#F97316',
  },
  phantom_wing: {
    id: 'phantom_wing',
    label: 'Escadre Fantôme',
    primaryColor: '#4A3E73',
    armorColor: '#8B79C2',
    accentColor: '#C4B5FD',
    thrusterTintIndex: 3, // Violet nébuleux
    shieldColorHex: 0xa78bfa,
    boltColorHex: 0xc084fc,
    hudColorHex: '#A855F7',
  },
  emerald_legion: {
    id: 'emerald_legion',
    label: 'Légion Émeraude',
    primaryColor: '#2E5450',
    armorColor: '#67A89E',
    accentColor: '#2DD4BF',
    thrusterTintIndex: 2, // Plasma émeraude
    shieldColorHex: 0x2dd4bf,
    boltColorHex: 0x34d399,
    hudColorHex: '#14B8A6',
  },
  obsidian_fleet: {
    id: 'obsidian_fleet',
    label: 'Flotte Obsidienne',
    primaryColor: '#3E4759',
    armorColor: '#8895AA',
    accentColor: '#FB7185',
    thrusterTintIndex: 4, // Pourpre solaire
    shieldColorHex: 0xfb7185,
    boltColorHex: 0xf43f5e,
    hudColorHex: '#F43F5E',
  },
};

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

export function pickEnemyFaction(arch: EnemyArch, seed: number): EnemyFactionTheme {
  const rng = new LocalRng(hashInt(seed ^ 0x51f2a9));
  if (arch === 'aerial_fighter' || arch === 'aerial_drone') {
    const roll = rng.next();
    if (roll < 0.52) return ENEMY_FACTIONS.sky_guard;
    if (roll < 0.80) return ENEMY_FACTIONS.amber_syndicate;
    return ENEMY_FACTIONS.emerald_legion;
  }
  if (arch === 'cruiser') {
    return rng.pick([
      ENEMY_FACTIONS.obsidian_fleet,
      ENEMY_FACTIONS.crimson_corsairs,
      ENEMY_FACTIONS.amber_syndicate,
      ENEMY_FACTIONS.phantom_wing,
      ENEMY_FACTIONS.emerald_legion,
    ]);
  }
  const roll = rng.next();
  if (roll < 0.28) return ENEMY_FACTIONS.crimson_corsairs;
  if (roll < 0.50) return ENEMY_FACTIONS.amber_syndicate;
  if (roll < 0.70) return ENEMY_FACTIONS.phantom_wing;
  if (roll < 0.86) return ENEMY_FACTIONS.emerald_legion;
  return ENEMY_FACTIONS.obsidian_fleet;
}

/**
 * Procedurally sculpts a unique, cohesive 3-axis CustomShipBlueprint for an AI enemy.
 * Cruisers use a 30×30 grid and gigantic scale (7.5–10.2×) with rotating 360° turrets.
 */
export function generateEnemyShipSpec(
  arch: EnemyArch,
  seed: number,
  forcedFaction?: EnemyFactionId,
): { blueprint: CustomShipBlueprint; faction: EnemyFactionTheme; displayName: string } {
  const rng = new LocalRng(hashInt(seed ^ 0x9e3779b9));
  const faction = forcedFaction ? ENEMY_FACTIONS[forcedFaction] : pickEnemyFaction(arch, seed);

  const isCruiser = arch === 'cruiser';
  const gSize = isCruiser ? 30 : SHIP_GRID;
  const gHalf = Math.floor(gSize / 2);

  const top = emptyGrid(gSize);
  const side = emptyGrid(gSize);
  const front = emptyGrid(gSize);

  let scale = 1.08;
  let cockpitStyle = 1;
  let hullSmooth = 2;
  let engineStyle = rng.int(0, 3);
  let weaponStyle = rng.int(0, 3);
  let detailStyle = rng.int(0, 3);

  if (arch === 'cruiser') {
    // Gigantic capital battlecruiser / dreadnought (120–175 m long, real turrets & weak points!)
    scale = rng.range(7.6, 10.2);
    cockpitStyle = rng.pick([2, 4, 6]); // Passerelle / Double Pont / Blindé
    hullSmooth = 1;
    engineStyle = rng.pick([1, 2, 3]);
    weaponStyle = rng.pick([1, 2, 3]);
    detailStyle = rng.pick([0, 2, 3]);
    const style = rng.int(0, 2); // 0: Dreadnought Monolith, 1: Siege Carrier Catamaran, 2: Spearhead Battlecruiser
    const noseZ = 1;
    const tailZ = gSize - 2;

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);

      if (style === 0) {
        // Armored terraced dreadnought with flared broadside gun-belts and stern reactor block
        const prowW = t < 0.22 ? 2.6 + (t / 0.22) * 5.2 : t < 0.58 ? 8.2 + Math.sin(t * Math.PI) * 1.4 : t < 0.85 ? 11.4 : 9.2;
        fillSymSpan(top, z, 0, prowW, gSize);
        if (z >= 10 && z <= 13) fillSymSpan(top, z, 0, 12.6, gSize);
        const topY = t < 0.14 ? 12 : t > 0.62 && t < 0.84 ? 6.5 : t > 0.3 && t < 0.62 ? 9 : 10.5;
        const botY = t < 0.12 ? 17 : t > 0.86 ? 19 : 21;
        fillSideCol(side, z, topY, botY, gSize);
      } else if (style === 1) {
        // Twin-hull siege carrier with recessed central trench & broad armored engine nacelles
        if (z < 12) {
          fillSymSpan(top, z, 2.2, 6.4 + t * 8.5, gSize);
        } else {
          fillSymSpan(top, z, 0, z < 23 ? 11.8 : 9.5, gSize);
        }
        if (z >= 14 && z <= 25) {
          fillSymSpan(top, z, 5.5, 13.4, gSize);
        }
        const topY = t < 0.2 ? 11 : t > 0.58 && t < 0.86 ? 7 : 10;
        const botY = t < 0.18 ? 18 : 20.5;
        fillSideCol(side, z, topY, botY, gSize);
      } else {
        // Dramatic swept battlecruiser spearhead with wide blade-wings & towering dorsal spine
        const hullW = t < 0.68 ? 1.8 + Math.pow(t / 0.68, 0.88) * 11.8 : 13.6 - (t - 0.68) * 14.5;
        fillSymSpan(top, z, 0, Math.max(4.5, hullW), gSize);
        if (z >= 22 && z <= 27) fillSymSpan(top, z, 3.0, 9.8, gSize);
        const topY = t < 0.18 ? 12.5 : t > 0.5 && t < 0.78 ? 6.2 : 9.5;
        const botY = t < 0.16 ? 16.5 : 20;
        fillSideCol(side, z, topY, botY, gSize);
      }
    }

    for (let y = 6; y <= 21; y++) {
      const span =
        y <= 8
          ? 4.2
          : y >= 11 && y <= 16
            ? 13.4
            : 8.6;
      fillSymSpan(front, y, 0, span, gSize);
    }
  } else if (arch === 'corvette') {
    // Heavy multi-hull gunship / frigate (broad shoulders, twin booms or armored prow, deep deck)
    scale = rng.range(1.95, 2.45);
    cockpitStyle = rng.pick([2, 4, 6]);
    hullSmooth = rng.pick([1, 2]);
    const style = rng.int(0, 3); // 0: Hammerhead, 1: Twin-Hull Catamaran, 2: Heavy Wedge, 3: Ring-Wing Frigate
    const noseZ = rng.int(1, 2);
    const tailZ = rng.int(21, 22);
    const coreHalfW = rng.range(3.4, 4.8);
    const wingSpan = rng.range(9.2, 11.4);
    const wingStartZ = rng.int(7, 10);
    const wingEndZ = rng.int(16, 19);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      let halfW = coreHalfW;
      if (style === 0) {
        halfW = t < 0.24 ? coreHalfW * (0.95 + t * 2.4) : t < 0.6 ? coreHalfW * 0.85 : coreHalfW * 1.18;
      } else if (style === 1) {
        halfW = coreHalfW * (0.72 + 0.45 * Math.sin(t * Math.PI));
      } else if (style === 2) {
        halfW = 1.6 + t * (coreHalfW + 2.0);
      } else {
        halfW = coreHalfW * (0.85 + 0.28 * Math.cos((t - 0.5) * Math.PI));
      }
      if (style === 1 && z < noseZ + 5) {
        fillSymSpan(top, z, 2, Math.min(gHalf - 1, halfW + 2.2), gSize);
      } else {
        fillSymSpan(top, z, 0, halfW, gSize);
      }

      if (style === 3 && z >= 9 && z <= 17) {
        fillSymSpan(top, z, 6.2, wingSpan, gSize);
        if (z >= 11 && z <= 14) fillSymSpan(top, z, 0, wingSpan, gSize);
      } else if (z >= wingStartZ && z <= wingEndZ) {
        const wt = (z - wingStartZ) / Math.max(1, wingEndZ - wingStartZ);
        const wReach = halfW + (wingSpan - halfW) * Math.sin(wt * Math.PI * 0.85 + 0.15);
        fillSymSpan(top, z, 0, wReach, gSize);
      }

      const topY = t < 0.16 ? 10 : t > 0.34 && t < 0.66 ? 6.5 : 8.5;
      const botY = t < 0.14 ? 14 : t > 0.82 ? 15 : 16.5;
      fillSideCol(side, z, topY, botY, gSize);
    }

    for (let y = 6; y <= 16; y++) {
      const distMid = Math.abs(y - 11.5);
      const span = y <= 8 ? 3.5 : distMid < 2.2 ? wingSpan : coreHalfW + 1.4;
      fillSymSpan(front, y, 0, span, gSize);
    }
  } else if (arch === 'aerial_fighter') {
    scale = rng.range(1.12, 1.36);
    cockpitStyle = rng.pick([1, 3, 7]);
    hullSmooth = rng.pick([2, 3]);
    const wingKind = rng.int(0, 2);
    const noseZ = rng.int(0, 2);
    const tailZ = rng.int(21, 23);
    const wingSpan = rng.range(9.4, 11.5);
    const wingRootZ = rng.int(8, 11);
    const sweep = wingKind === 1 ? -4 : rng.int(4, 6);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      const bodyW = t < 0.25 ? 0.5 + t * 5.2 : t > 0.86 ? 2.4 : 1.9 + Math.sin(t * Math.PI) * 1.1;
      fillSymSpan(top, z, 0, bodyW, gSize);

      if (wingKind === 2 && z >= 5 && z <= 7) {
        fillSymSpan(top, z, 0, 4.6, gSize);
      }

      const relZ = z - wingRootZ;
      if (wingKind === 2) {
        if (z >= 8 && z <= 19) {
          const dt = (z - 8) / 11;
          fillSymSpan(top, z, 0, bodyW + (wingSpan - bodyW) * Math.min(1, dt * 1.15), gSize);
        }
      } else if (relZ >= -3 && relZ <= 9) {
        const chordZ = wingKind === 1 ? Math.max(0, 1 - Math.abs(relZ - 1) / 4.5) : Math.max(0, 1 - Math.abs(relZ - 3.5) / 5.2);
        const reach = bodyW + (wingSpan - bodyW) * chordZ;
        fillSymSpan(top, z, 0, reach, gSize);
        if (sweep !== 0 && relZ >= 2 && relZ <= 6) {
          fillSymSpan(top, z + Math.sign(sweep), Math.max(2, reach - 2.5), Math.min(gHalf - 1, reach + 0.5), gSize);
        }
      }

      if (z >= 18 && z <= 21) {
        fillSymSpan(top, z, 0, 5.0, gSize);
      }

      const topY = z < 4 ? 11 : z >= 6 && z <= 10 ? 8.2 : z >= 18 ? 7.2 : 9.8;
      const botY = z < 4 ? 13 : z > 19 ? 13.5 : 14;
      fillSideCol(side, z, topY, botY, gSize);
    }

    for (let y = 7; y <= 14; y++) {
      if (y <= 9) fillSymSpan(front, y, 0, 2.3, gSize);
      else if (y >= 11 && y <= 12) fillSymSpan(front, y, 0, wingSpan, gSize);
      else fillSymSpan(front, y, 0, 3.0, gSize);
    }
  } else if (arch === 'aerial_drone') {
    scale = rng.range(0.92, 1.12);
    cockpitStyle = rng.pick([0, 3]);
    hullSmooth = rng.pick([1, 2, 3]);
    const droneShape = rng.int(0, 2); // 0: Chevron, 1: Stealth Diamond, 2: Twin-Prong Hunter
    const wingSpan = rng.range(8.2, 10.8);

    for (let z = 3; z <= 19; z++) {
      const t = (z - 3) / 16;
      if (droneShape === 0) {
        const outer = Math.min(wingSpan, 1.4 + t * (wingSpan + 1.2));
        const inner = z > 12 ? (z - 12) * 1.15 : 0;
        if (outer >= inner) fillSymSpan(top, z, inner, outer, gSize);
      } else if (droneShape === 1) {
        const env = t < 0.58 ? t / 0.58 : (1 - t) / 0.42;
        fillSymSpan(top, z, 0, 1.2 + env * (wingSpan - 1.2), gSize);
      } else {
        if (z < 10) fillSymSpan(top, z, 2.0, 4.4, gSize);
        else fillSymSpan(top, z, 0, Math.min(wingSpan, 3.0 + (1 - Math.abs(t - 0.65) * 2) * 7.2), gSize);
      }
      const thick = Math.sin(t * Math.PI);
      fillSideCol(side, z, 11 - thick * 2.2, 13 + thick * 1.8, gSize);
    }

    for (let y = 9; y <= 14; y++) {
      const span = y >= 11 && y <= 12 ? wingSpan : 3.2;
      fillSymSpan(front, y, 0, span, gSize);
    }
  } else {
    // Space Corsair Fighter — 6 rich distinct aggressive silhouettes!
    scale = rng.range(1.18, 1.48);
    cockpitStyle = rng.pick([1, 3, 5, 6, 7]);
    hullSmooth = rng.pick([1, 2, 3]);
    const variant = rng.int(0, 5);
    const noseZ = rng.int(1, 2);
    const tailZ = rng.int(20, 22);
    const wingSpan = rng.range(8.6, 11.4);
    const bodyBase = rng.range(2.1, 3.2);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      const hullW = t < 0.22 ? 0.8 + t * 8.5 : t > 0.85 ? bodyBase * 0.92 : bodyBase + Math.sin(t * Math.PI) * 0.9;

      if (variant === 0) {
        // Twin forward fangs + rear swept wings
        if (z < noseZ + 5) fillSymSpan(top, z, 1.5, 3.3, gSize);
        else fillSymSpan(top, z, 0, hullW, gSize);
        if (z >= 10 && z <= 19) {
          const wt = (z - 10) / 9;
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * Math.sin(wt * Math.PI * 0.9), gSize);
        }
      } else if (variant === 1) {
        // Forward-swept scythe blades
        fillSymSpan(top, z, 0, hullW, gSize);
        if (z >= 6 && z <= 17) {
          const wt = 1 - (z - 6) / 11;
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * (0.35 + 0.65 * Math.pow(wt, 0.75)), gSize);
        }
      } else if (variant === 2) {
        // Razor arrowhead striker
        const env = t < 0.78 ? Math.pow(t / 0.78, 0.85) : (1 - t) / 0.22;
        fillSymSpan(top, z, 0, 0.9 + env * (wingSpan - 0.9), gSize);
      } else if (variant === 3) {
        // Split twin-boom interceptor with mid-wing pods
        fillSymSpan(top, z, 0, hullW, gSize);
        if (z >= 8 && z <= 18) {
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * (z >= 10 && z <= 15 ? 0.92 : 0.48), gSize);
        }
        if (z >= 17 && z <= 21) fillSymSpan(top, z, 3.2, 5.4, gSize);
      } else if (variant === 4) {
        // Tri-wing mantis gunfighter (canards + wide rear swept pods)
        fillSymSpan(top, z, 0, hullW, gSize);
        if (z >= 4 && z <= 7) fillSymSpan(top, z, 0, 5.8, gSize);
        if (z >= 12 && z <= 20) {
          const wt = (z - 12) / 8;
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * (0.45 + 0.55 * Math.sin(wt * Math.PI)), gSize);
        }
      } else {
        // Armored gun-pod striker (heavy twin side nacelles linked by struts)
        fillSymSpan(top, z, 0, hullW, gSize);
        if (z >= 7 && z <= 19) fillSymSpan(top, z, 6.2, wingSpan * 0.9, gSize);
        if (z >= 11 && z <= 14) fillSymSpan(top, z, 0, wingSpan * 0.9, gSize);
      }

      const topY = t < 0.18 ? 10.5 : t > 0.3 && t < 0.56 ? 8.0 : t > 0.82 ? 8.2 : 9.6;
      const botY = t < 0.15 ? 13.5 : 14.5;
      fillSideCol(side, z, topY, botY, gSize);
    }

    for (let y = 8; y <= 15; y++) {
      const isWingBand = y >= 10 && y <= 13;
      const span = isWingBand ? wingSpan : y <= 9 ? 2.6 : bodyBase + 0.8;
      fillSymSpan(front, y, 0, span, gSize);
    }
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

  const symTop = enforceSymmetry(top);
  const symFront = enforceSymmetry(front);

  const isCorvette = arch === 'corvette';
  const isDrone = arch === 'aerial_drone';

  const namesByArch: Record<EnemyArch, string[]> = {
    corsair: ['Corsaire Krait', 'Pillard Vex', 'Raider Scorp', 'Chasseur Cobra', 'Faucheur Nyx', 'Vipère Solis'],
    corvette: ['Corvette Kraken', 'Frégate Ravageur', 'Escorteur Bastion', 'Destroyer Borée'],
    cruiser: ['Croiseur Souverain', 'Dreadnought Léviathan', 'Cuirassé Éclipse', 'Porte-Feu Némésis'],
    aerial_fighter: ['Intercepteur Atmo', 'Faucon Stratosphère', 'Vautour Mach-4', 'Aigle Zénith'],
    aerial_drone: ['Drone Aérien', 'Sentinelle Ciel', 'Essaim Guêpe', 'Sonde Chasseuse'],
  };
  const displayName = rng.pick(namesByArch[arch]);

  let packedDetailSeed = rng.int(1, 65535);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'engineStyle', engineStyle);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'weaponStyle', weaponStyle);
  packedDetailSeed = withBlueprintStyle(packedDetailSeed, 'detailStyle', detailStyle);

  const blueprint: CustomShipBlueprint = {
    mode: 'custom',
    presetName: displayName,
    gridSize: gSize,
    isCarrier: isCruiser,
    top: symTop,
    side,
    front: symFront,
    detailSeed: packedDetailSeed,
    primaryColor: faction.primaryColor,
    armorColor: faction.armorColor,
    accentColor: faction.accentColor,
    liveryPattern: rng.int(0, 7),
    thrusterTintIndex: faction.thrusterTintIndex,
    scale,
    thrusterDensity: isCruiser ? rng.int(12, 16) : isCorvette ? rng.int(10, 14) : isDrone ? rng.int(4, 7) : rng.int(8, 12),
    finStyle: isCruiser ? rng.int(6, 10) : isCorvette ? rng.int(7, 11) : rng.int(8, 14),
    antennaStyle: isCruiser ? rng.int(11, 15) : isCorvette ? rng.int(9, 13) : isDrone ? rng.int(3, 6) : rng.int(5, 10),
    ventStyle: isCruiser ? rng.int(10, 14) : isCorvette ? rng.int(8, 12) : rng.int(4, 9),
    armorGreebles: isCruiser ? rng.int(12, 16) : isCorvette ? rng.int(9, 14) : isDrone ? rng.int(3, 6) : rng.int(6, 10),
    hullLights: isCruiser ? rng.int(12, 16) : isCorvette ? rng.int(10, 14) : rng.int(9, 13),
    cockpitStyle,
    finish: rng.pick([1, 2, 3]),
    textureWear: rng.int(3, 9),
    panelDetail: rng.int(5, 7),
    hullSmooth,
  };

  return { blueprint, faction, displayName };
}
