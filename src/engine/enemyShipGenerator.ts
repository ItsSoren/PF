/**
 * Deterministic 24x24 Procedural Enemy Spacecraft Blueprint Generator.
 *
 * Generates genuine player-grade CustomShipBlueprints with randomized 3-axis silhouettes
 * per class (corsair, corvette, aerial_fighter, aerial_drone) and 4 distinct faction
 * liveries, built with the same sculpted aerospace engine (`buildCustomSpacecraft`) used
 * for the player's Hangar ships.
 *
 * Zero Math.random() anywhere.
 */

import {
  type CustomShipBlueprint,
  emptyGrid,
  enforceSymmetry,
  SHIP_GRID,
  SHIP_HALF,
} from './shipBlueprint';
import { hashInt } from './hash';

export type EnemyArch = 'corsair' | 'corvette' | 'aerial_fighter' | 'aerial_drone';
export type EnemyFactionId = 'crimson_corsairs' | 'amber_syndicate' | 'sky_guard' | 'phantom_wing';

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
    primaryColor: '#2B313F',
    armorColor: '#475266',
    accentColor: '#EF4444',
    thrusterTintIndex: 4, // Pourpre solaire
    shieldColorHex: 0xf43f5e,
    boltColorHex: 0xef4444,
    hudColorHex: '#EF4444',
  },
  amber_syndicate: {
    id: 'amber_syndicate',
    label: 'Syndicat Ambre',
    primaryColor: '#302B26',
    armorColor: '#5B534A',
    accentColor: '#F59E0B',
    thrusterTintIndex: 0, // Ambre fusion
    shieldColorHex: 0xf59e0b,
    boltColorHex: 0xf97316,
    hudColorHex: '#F59E0B',
  },
  sky_guard: {
    id: 'sky_guard',
    label: 'Garde Atmosphérique',
    primaryColor: '#384659',
    armorColor: '#64748B',
    accentColor: '#38BDF8',
    thrusterTintIndex: 1, // Ion cyan
    shieldColorHex: 0x38bdf8,
    boltColorHex: 0xf97316,
    hudColorHex: '#F97316',
  },
  phantom_wing: {
    id: 'phantom_wing',
    label: 'Escadre Fantôme',
    primaryColor: '#231F36',
    armorColor: '#433B63',
    accentColor: '#A78BFA',
    thrusterTintIndex: 3, // Violet nébuleux
    shieldColorHex: 0xa78bfa,
    boltColorHex: 0xc084fc,
    hudColorHex: '#A855F7',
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

function setCell(grid: boolean[], row: number, col: number): void {
  const r = Math.round(row);
  const c = Math.round(col);
  if (r < 0 || r >= SHIP_GRID || c < 0 || c >= SHIP_GRID) return;
  grid[r * SHIP_GRID + c] = true;
}

/** Paint a symmetric half-span on a 24x24 grid (row = z or y, halfWidth = cells from center). */
function fillSymSpan(grid: boolean[], row: number, minXFromCenter: number, maxXFromCenter: number): void {
  const r = Math.round(row);
  if (r < 0 || r >= SHIP_GRID) return;
  const lo = Math.max(0, Math.floor(minXFromCenter));
  const hi = Math.min(SHIP_HALF - 1, Math.floor(maxXFromCenter));
  for (let dx = lo; dx <= hi; dx++) {
    grid[r * SHIP_GRID + (SHIP_HALF - 1 - dx)] = true;
    grid[r * SHIP_GRID + (SHIP_HALF + dx)] = true;
  }
}

/** Paint a vertical span in side view at column z (row 0 = top, row 23 = bottom). */
function fillSideCol(grid: boolean[], colZ: number, topRow: number, botRow: number): void {
  const c = Math.round(colZ);
  if (c < 0 || c >= SHIP_GRID) return;
  const r0 = Math.max(0, Math.floor(topRow));
  const r1 = Math.min(SHIP_GRID - 1, Math.ceil(botRow));
  for (let r = r0; r <= r1; r++) {
    grid[r * SHIP_GRID + c] = true;
  }
}

export function pickEnemyFaction(arch: EnemyArch, seed: number): EnemyFactionTheme {
  const rng = new LocalRng(hashInt(seed ^ 0x51f2a9));
  if (arch === 'aerial_fighter' || arch === 'aerial_drone') {
    return rng.next() < 0.65 ? ENEMY_FACTIONS.sky_guard : ENEMY_FACTIONS.amber_syndicate;
  }
  const roll = rng.next();
  if (roll < 0.44) return ENEMY_FACTIONS.crimson_corsairs;
  if (roll < 0.76) return ENEMY_FACTIONS.amber_syndicate;
  return ENEMY_FACTIONS.phantom_wing;
}

/**
 * Procedurally sculpts a unique, cohesive 24x24 3-axis CustomShipBlueprint for an AI enemy.
 * Returns both the blueprint and the faction theme for matching shield/bolt/HUD styling.
 */
export function generateEnemyShipSpec(
  arch: EnemyArch,
  seed: number,
  forcedFaction?: EnemyFactionId,
): { blueprint: CustomShipBlueprint; faction: EnemyFactionTheme; displayName: string } {
  const rng = new LocalRng(hashInt(seed ^ 0x9e3779b9));
  const faction = forcedFaction ? ENEMY_FACTIONS[forcedFaction] : pickEnemyFaction(arch, seed);

  const top = emptyGrid(SHIP_GRID);
  const side = emptyGrid(SHIP_GRID);
  const front = emptyGrid(SHIP_GRID);

  let scale = 1.05;
  let cockpitStyle = 1;
  let hullSmooth = 2;

  if (arch === 'corvette') {
    // Heavy multi-hull gunship / frigate (broad shoulders, twin booms or armored prow, deep deck)
    scale = rng.range(1.62, 1.98);
    cockpitStyle = rng.pick([2, 4, 6]); // Passerelle / Double Pont / Blindé
    hullSmooth = rng.pick([1, 2]);
    const style = rng.int(0, 2); // 0: Hammerhead, 1: Twin-Hull Catamaran, 2: Heavy Wedge
    const noseZ = rng.int(1, 3);
    const tailZ = rng.int(21, 22);
    const coreHalfW = rng.range(3.2, 4.6);
    const wingSpan = rng.range(8.5, 11.2);
    const wingStartZ = rng.int(7, 10);
    const wingEndZ = rng.int(16, 19);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      let halfW = coreHalfW;
      if (style === 0) {
        // Hammerhead prow + armored waist + wide stern engines
        halfW = t < 0.24 ? coreHalfW * (0.95 + t * 2.4) : t < 0.6 ? coreHalfW * 0.85 : coreHalfW * 1.15;
      } else if (style === 1) {
        // Twin-hull catamaran gunship with recessed front fork
        halfW = coreHalfW * (0.72 + 0.45 * Math.sin(t * Math.PI));
      } else {
        // Heavy armored wedge destroyer
        halfW = 1.6 + t * (coreHalfW + 1.8);
      }
      if (style === 1 && z < noseZ + 5) {
        fillSymSpan(top, z, 2, Math.min(SHIP_HALF - 1, halfW + 2.2));
      } else {
        fillSymSpan(top, z, 0, halfW);
      }

      // Broad armored engine sponsons / wing pods
      if (z >= wingStartZ && z <= wingEndZ) {
        const wt = (z - wingStartZ) / Math.max(1, wingEndZ - wingStartZ);
        const wReach = halfW + (wingSpan - halfW) * Math.sin(wt * Math.PI * 0.85 + 0.15);
        fillSymSpan(top, z, 0, wReach);
      }

      // Deep armored side silhouette with bridge superstructure
      const topY = t < 0.16 ? 10 : t > 0.34 && t < 0.64 ? 7 : 8.5;
      const botY = t < 0.14 ? 14 : t > 0.82 ? 15 : 16;
      fillSideCol(side, z, topY, botY);
    }

    // Front profile: broad armored fuselage + bridge + thick wing pods
    for (let y = 7; y <= 16; y++) {
      const distMid = Math.abs(y - 11.5);
      const span = y <= 8 ? 3.2 : distMid < 2.1 ? wingSpan : coreHalfW + 1.2;
      fillSymSpan(front, y, 0, span);
    }
  } else if (arch === 'aerial_fighter') {
    // Sleek supersonic atmospheric interceptor (long needle nose, dramatic swept/gull wings, twin tail)
    scale = rng.range(0.96, 1.16);
    cockpitStyle = rng.pick([1, 3, 7]); // Chasseur / Furtif / Course
    hullSmooth = rng.pick([2, 3]);
    const wingKind = rng.int(0, 2); // 0: Swept back, 1: Forward-swept gull, 2: Delta + canards
    const noseZ = rng.int(0, 2);
    const tailZ = rng.int(21, 23);
    const wingSpan = rng.range(9.2, 11.5);
    const wingRootZ = rng.int(8, 11);
    const sweep = wingKind === 1 ? -4 : rng.int(4, 6);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      const bodyW = t < 0.25 ? 0.5 + t * 5.2 : t > 0.86 ? 2.4 : 1.9 + Math.sin(t * Math.PI) * 1.1;
      fillSymSpan(top, z, 0, bodyW);

      // Canards for delta variant
      if (wingKind === 2 && z >= 5 && z <= 7) {
        fillSymSpan(top, z, 0, 4.4);
      }

      // Swept main wings
      const relZ = z - wingRootZ;
      if (wingKind === 2) {
        if (z >= 8 && z <= 19) {
          const dt = (z - 8) / 11;
          fillSymSpan(top, z, 0, bodyW + (wingSpan - bodyW) * Math.min(1, dt * 1.15));
        }
      } else if (relZ >= -3 && relZ <= 9) {
        const chordZ = wingKind === 1 ? Math.max(0, 1 - Math.abs(relZ - 1) / 4.5) : Math.max(0, 1 - Math.abs(relZ - 3.5) / 5.2);
        const reach = bodyW + (wingSpan - bodyW) * chordZ;
        fillSymSpan(top, z, 0, reach);
        if (sweep !== 0 && relZ >= 2 && relZ <= 6) {
          fillSymSpan(top, z + Math.sign(sweep), Math.max(2, reach - 2.5), Math.min(SHIP_HALF - 1, reach + 0.5));
        }
      }

      // Tail stabilizers
      if (z >= 18 && z <= 21) {
        fillSymSpan(top, z, 0, 4.8);
      }

      // Razor-sleek side profile with canopy bubble & dorsal tail fin
      const topY = z < 4 ? 11 : z >= 6 && z <= 10 ? 8.5 : z >= 18 ? 7.5 : 10;
      const botY = z < 4 ? 13 : z > 19 ? 13.5 : 14;
      fillSideCol(side, z, topY, botY);
    }

    // Front profile: crisp fuselage + slim wings + angled tail fins
    for (let y = 7; y <= 14; y++) {
      if (y <= 9) fillSymSpan(front, y, 0, 2.2);
      else if (y >= 11 && y <= 12) fillSymSpan(front, y, 0, wingSpan);
      else fillSymSpan(front, y, 0, 3.0);
    }
  } else if (arch === 'aerial_drone') {
    // Compact flying-wing / chevron / diamond agile sky drone
    scale = rng.range(0.76, 0.92);
    cockpitStyle = rng.pick([0, 3]); // Intégré / Furtif
    hullSmooth = rng.pick([1, 2, 3]);
    const droneShape = rng.int(0, 1); // 0: Boomerang Chevron, 1: Stealth Diamond
    const wingSpan = rng.range(7.8, 10.6);

    for (let z = 3; z <= 19; z++) {
      const t = (z - 3) / 16;
      if (droneShape === 0) {
        // Swept chevron flying wing
        const outer = Math.min(wingSpan, 1.4 + t * (wingSpan + 1.2));
        const inner = z > 12 ? (z - 12) * 1.15 : 0;
        if (outer >= inner) {
          fillSymSpan(top, z, inner, outer);
        }
      } else {
        // Stealth diamond dart
        const env = t < 0.58 ? t / 0.58 : (1 - t) / 0.42;
        fillSymSpan(top, z, 0, 1.2 + env * (wingSpan - 1.2));
      }
      const thick = Math.sin(t * Math.PI);
      fillSideCol(side, z, 11 - thick * 2.2, 13 + thick * 1.8);
    }

    for (let y = 9; y <= 14; y++) {
      const span = y >= 11 && y <= 12 ? wingSpan : 3.2;
      fillSymSpan(front, y, 0, span);
    }
  } else {
    // Space Corsair Fighter — randomized aggressive silhouettes:
    // 0: Twin-fang raider, 1: Broad scythe fighter, 2: Arrowhead striker, 3: Asymmetric-feel split-wing corsair
    scale = rng.range(0.94, 1.22);
    cockpitStyle = rng.pick([1, 3, 5, 6]);
    hullSmooth = rng.pick([1, 2, 3]);
    const variant = rng.int(0, 3);
    const noseZ = rng.int(1, 3);
    const tailZ = rng.int(20, 22);
    const wingSpan = rng.range(8.2, 11.2);
    const bodyBase = rng.range(2.0, 3.1);

    for (let z = noseZ; z <= tailZ; z++) {
      const t = (z - noseZ) / Math.max(1, tailZ - noseZ);
      const hullW = t < 0.22 ? 0.8 + t * 8.5 : t > 0.85 ? bodyBase * 0.92 : bodyBase + Math.sin(t * Math.PI) * 0.9;

      if (variant === 0) {
        // Twin forward fangs + rear swept wings
        if (z < noseZ + 5) {
          fillSymSpan(top, z, 1.5, 3.3);
        } else {
          fillSymSpan(top, z, 0, hullW);
        }
        if (z >= 10 && z <= 19) {
          const wt = (z - 10) / 9;
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * Math.sin(wt * Math.PI * 0.9));
        }
      } else if (variant === 1) {
        // Forward-swept scythe blades
        fillSymSpan(top, z, 0, hullW);
        if (z >= 6 && z <= 17) {
          const wt = 1 - (z - 6) / 11;
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * (0.35 + 0.65 * Math.pow(wt, 0.75)));
        }
      } else if (variant === 2) {
        // Razor arrowhead striker
        const env = t < 0.78 ? Math.pow(t / 0.78, 0.85) : (1 - t) / 0.22;
        fillSymSpan(top, z, 0, 0.9 + env * (wingSpan - 0.9));
      } else {
        // Split twin-boom interceptor with mid-wing pods
        fillSymSpan(top, z, 0, hullW);
        if (z >= 8 && z <= 18) {
          fillSymSpan(top, z, 0, hullW + (wingSpan - hullW) * (z >= 10 && z <= 15 ? 0.92 : 0.48));
        }
        if (z >= 17 && z <= 21) {
          fillSymSpan(top, z, 3.2, 5.4);
        }
      }

      const topY = t < 0.18 ? 10.5 : t > 0.3 && t < 0.56 ? 8.2 : t > 0.82 ? 8.5 : 9.6;
      const botY = t < 0.15 ? 13.5 : 14.5;
      fillSideCol(side, z, topY, botY);
    }

    for (let y = 8; y <= 15; y++) {
      const isWingBand = y >= 10 && y <= 13;
      const span = isWingBand ? wingSpan : y <= 9 ? 2.5 : bodyBase + 0.8;
      fillSymSpan(front, y, 0, span);
    }
  }

  // Guarantee non-empty central spine across all 3 views for robust SDF hull carving
  for (let z = 7; z <= 16; z++) {
    setCell(top, z, SHIP_HALF - 1);
    setCell(top, z, SHIP_HALF);
    fillSideCol(side, z, 10, 13);
  }
  for (let y = 10; y <= 13; y++) {
    setCell(front, y, SHIP_HALF - 1);
    setCell(front, y, SHIP_HALF);
  }

  const symTop = enforceSymmetry(top);
  const symFront = enforceSymmetry(front);

  const isCorvette = arch === 'corvette';
  const isDrone = arch === 'aerial_drone';

  const namesByArch: Record<EnemyArch, string[]> = {
    corsair: ['Corsaire Krait', 'Pillard Vex', 'Raider Scorp', 'Chasseur Cobra', 'Faucheur Nyx'],
    corvette: ['Corvette Kraken', 'Frégate Ravageur', 'Croiseur Bastion', 'Destroyer Borée'],
    aerial_fighter: ['Intercepteur Atmo', 'Faucon Stratosphère', 'Vautour Mach-4', 'Aigle Zénith'],
    aerial_drone: ['Drone Aérien', 'Sentinelle Ciel', 'Essaim Guêpe', 'Sonde Chasseuse'],
  };
  const displayName = rng.pick(namesByArch[arch]);

  const blueprint: CustomShipBlueprint = {
    mode: 'custom',
    presetName: displayName,
    top: symTop,
    side,
    front: symFront,
    detailSeed: rng.int(1, 65535),
    primaryColor: faction.primaryColor,
    armorColor: faction.armorColor,
    accentColor: faction.accentColor,
    liveryPattern: rng.int(0, 7),
    thrusterTintIndex: faction.thrusterTintIndex,
    scale,
    // Keep enemy detail rich & badass while staying fast on GPU (lightweight = true merges all buckets)
    thrusterDensity: isCorvette ? rng.int(10, 14) : isDrone ? rng.int(4, 7) : rng.int(7, 11),
    finStyle: isCorvette ? rng.int(6, 10) : rng.int(8, 13),
    antennaStyle: isCorvette ? rng.int(9, 13) : isDrone ? rng.int(2, 5) : rng.int(4, 9),
    ventStyle: isCorvette ? rng.int(8, 12) : rng.int(4, 8),
    armorGreebles: isCorvette ? rng.int(9, 13) : isDrone ? rng.int(3, 6) : rng.int(5, 9),
    hullLights: isCorvette ? rng.int(8, 12) : rng.int(5, 9),
    cockpitStyle,
    finish: rng.pick([1, 2, 3]),
    textureWear: rng.int(4, 10),
    panelDetail: rng.int(4, 6),
    hullSmooth,
  };

  return { blueprint, faction, displayName };
}
