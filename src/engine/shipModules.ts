/**
 * Pure ship editor module system, deterministic hull generation helper,
 * cost/mass/energy calculator, and undo/redo history stack.
 * Zero Math.random(), zero DOM/Three.js dependencies.
 */

import {
  ENEMY_FACTIONS,
  generateFactionShipSpec,
  SHIP_CLASSES,
  type FactionId,
  type ShipClassId,
} from './enemyShipGenerator';
import type { ResourceCargo } from './gameProgression';
import { hashInt } from './hash';
import type { CustomShipBlueprint, CustomShipMetrics } from './shipBlueprint';

export type ShipModuleKind =
  | 'reactor'
  | 'thruster'
  | 'weapon'
  | 'shield'
  | 'cargo'
  | 'armor'
  | 'sensor';

export interface ShipModule {
  id: string;
  kind: ShipModuleKind;
  label: string;
  /** Position relative to ship center (meters). */
  x: number;
  y: number;
  z: number;
  /** Box dimensions (meters). */
  sx: number;
  sy: number;
  sz: number;
  /** Hex color (#RRGGBB). */
  color: string;
  /** When true, automatically mirrors across X = 0 (doubles cost/mass/energy). */
  mirrorX: boolean;
}

export interface ShipModuleDef {
  kind: ShipModuleKind;
  label: string;
  shortLabel: string;
  defaultColor: string;
  defaultSize: [number, number, number];
  defaultPos: [number, number, number];
  defaultMirrorX: boolean;
  massTons: number;
  /** Positive = generates MW, negative = consumes MW. */
  energyMW: number;
  cost: Partial<ResourceCargo>;
}

export const SHIP_MODULE_ORDER: readonly ShipModuleKind[] = [
  'reactor',
  'thruster',
  'weapon',
  'shield',
  'cargo',
  'armor',
  'sensor',
];

export const SHIP_MODULE_DEFS: Record<ShipModuleKind, ShipModuleDef> = {
  reactor: {
    kind: 'reactor',
    label: 'Réacteur',
    shortLabel: 'Réact.',
    defaultColor: '#38BDF8',
    defaultSize: [1.8, 1.4, 2.2],
    defaultPos: [0, 0, -2.0],
    defaultMirrorX: false,
    massTons: 18,
    energyMW: 120,
    cost: { titane: 40, silicium: 25, plasma: 30, credits: 450 },
  },
  thruster: {
    kind: 'thruster',
    label: 'Propulseur',
    shortLabel: 'Prop.',
    defaultColor: '#F59E0B',
    defaultSize: [1.2, 1.1, 2.4],
    defaultPos: [2.4, -0.2, -3.5],
    defaultMirrorX: true,
    massTons: 12,
    energyMW: -22,
    cost: { titane: 28, plasma: 18, credits: 260 },
  },
  weapon: {
    kind: 'weapon',
    label: 'Arme',
    shortLabel: 'Arme',
    defaultColor: '#FB7185',
    defaultSize: [0.9, 0.8, 2.6],
    defaultPos: [2.8, 0.2, 1.8],
    defaultMirrorX: true,
    massTons: 9,
    energyMW: -28,
    cost: { titane: 24, silicium: 14, plasma: 16, credits: 320 },
  },
  shield: {
    kind: 'shield',
    label: 'Bouclier',
    shortLabel: 'Boucl.',
    defaultColor: '#60A5FA',
    defaultSize: [1.3, 1.2, 1.3],
    defaultPos: [0, 1.4, 0.2],
    defaultMirrorX: false,
    massTons: 11,
    energyMW: -36,
    cost: { silicium: 32, plasma: 20, quantique: 6, credits: 520 },
  },
  cargo: {
    kind: 'cargo',
    label: 'Soute',
    shortLabel: 'Soute',
    defaultColor: '#A3B1C2',
    defaultSize: [1.6, 1.2, 2.6],
    defaultPos: [1.9, -0.6, -0.4],
    defaultMirrorX: true,
    massTons: 15,
    energyMW: -4,
    cost: { titane: 26, credits: 180 },
  },
  armor: {
    kind: 'armor',
    label: 'Blindage',
    shortLabel: 'Blind.',
    defaultColor: '#64748B',
    defaultSize: [1.5, 0.6, 2.8],
    defaultPos: [2.2, 0.6, 0.6],
    defaultMirrorX: true,
    massTons: 20,
    energyMW: 0,
    cost: { titane: 45, credits: 210 },
  },
  sensor: {
    kind: 'sensor',
    label: 'Capteur',
    shortLabel: 'Capt.',
    defaultColor: '#34D399',
    defaultSize: [0.8, 1.0, 1.2],
    defaultPos: [0, 1.5, 2.6],
    defaultMirrorX: false,
    massTons: 5,
    energyMW: -14,
    cost: { silicium: 22, quantique: 4, credits: 280 },
  },
};

export interface ShipBuildStats {
  cost: Partial<ResourceCargo>;
  massTons: number;
  hullMassTons: number;
  modulesMassTons: number;
  energyGenMW: number;
  energyUseMW: number;
  energyBalanceMW: number;
  moduleInstances: number;
}

const MAX_POS = 120;
const MIN_SIZE = 0.4;
const MAX_SIZE = 28;

export function clampModule(mod: ShipModule): ShipModule {
  const clamp = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, Number.isFinite(v) ? Math.round(v * 10) / 10 : lo));
  return {
    ...mod,
    x: clamp(mod.x, -MAX_POS, MAX_POS),
    y: clamp(mod.y, -MAX_POS, MAX_POS),
    z: clamp(mod.z, -MAX_POS, MAX_POS),
    sx: clamp(mod.sx, MIN_SIZE, MAX_SIZE),
    sy: clamp(mod.sy, MIN_SIZE, MAX_SIZE),
    sz: clamp(mod.sz, MIN_SIZE, MAX_SIZE),
  };
}

export function createShipModule(
  kind: ShipModuleKind,
  index: number,
  overrides?: Partial<ShipModule>,
): ShipModule {
  const def = SHIP_MODULE_DEFS[kind];
  const raw: ShipModule = {
    id: overrides?.id ?? `mod_${kind}_${index}`,
    kind,
    label: overrides?.label ?? `${def.label} ${index}`,
    x: overrides?.x ?? def.defaultPos[0],
    y: overrides?.y ?? def.defaultPos[1],
    z: overrides?.z ?? def.defaultPos[2],
    sx: overrides?.sx ?? def.defaultSize[0],
    sy: overrides?.sy ?? def.defaultSize[1],
    sz: overrides?.sz ?? def.defaultSize[2],
    color: overrides?.color ?? def.defaultColor,
    mirrorX: overrides?.mirrorX ?? def.defaultMirrorX,
  };
  return clampModule(raw);
}

/** Counts how many physical units a module represents (1 or 2 if mirrored off-center). */
export function getModuleInstanceCount(mod: ShipModule): number {
  return mod.mirrorX && Math.abs(mod.x) > 0.05 ? 2 : 1;
}

/** Builds deterministic starter modules matched to the generated hull scale and faction palette. */
export function createStarterModules(
  shipClass: ShipClassId,
  factionId: FactionId,
  seed: number,
  halfWidthM: number,
  halfHeightM: number,
  halfLengthM: number,
): ShipModule[] {
  const faction = ENEMY_FACTIONS[factionId];
  const s = Math.max(0.7, Math.min(8, Math.max(halfWidthM, halfLengthM) / 6.5));
  const jitter = (offset: number) => ((hashInt(seed + offset * 73) & 0xff) / 255 - 0.5) * 0.25;
  const scaleSz = (v: number) => Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(v * s * 10) / 10));
  const pos = (v: number) => Math.round(v * 10) / 10;

  const mods: ShipModule[] = [
    createShipModule('reactor', 1, {
      id: `mod_reactor_seed_${seed}`,
      x: 0,
      y: pos(halfHeightM * 0.15),
      z: pos(-halfLengthM * 0.35),
      sx: scaleSz(1.6),
      sy: scaleSz(1.1),
      sz: scaleSz(2.0),
      color: faction.primaryColor,
      mirrorX: false,
    }),
    createShipModule('thruster', 1, {
      id: `mod_thruster_seed_${seed}`,
      x: pos(halfWidthM * 0.45),
      y: pos(-halfHeightM * 0.1),
      z: pos(-halfLengthM * 0.85),
      sx: scaleSz(1.1),
      sy: scaleSz(1.0),
      sz: scaleSz(2.0),
      color: faction.accentColor,
      mirrorX: true,
    }),
    createShipModule('weapon', 1, {
      id: `mod_weapon_seed_${seed}`,
      x: pos(halfWidthM * (0.68 + jitter(1) * 0.15)),
      y: pos(halfHeightM * 0.1),
      z: pos(halfLengthM * 0.25),
      sx: scaleSz(0.75),
      sy: scaleSz(0.7),
      sz: scaleSz(2.2),
      color: faction.armorColor,
      mirrorX: true,
    }),
  ];

  if (shipClass !== 'fighter') {
    mods.push(
      createShipModule('shield', 1, {
        id: `mod_shield_seed_${seed}`,
        x: 0,
        y: pos(halfHeightM * 0.72),
        z: pos(-halfLengthM * 0.05),
        sx: scaleSz(1.2),
        sy: scaleSz(1.0),
        sz: scaleSz(1.2),
        color: `#${faction.shieldColorHex.toString(16).padStart(6, '0')}`,
        mirrorX: false,
      }),
    );
  }
  if (shipClass === 'frigate' || shipClass === 'cruiser' || shipClass === 'destroyer') {
    mods.push(
      createShipModule('cargo', 1, {
        id: `mod_cargo_seed_${seed}`,
        x: pos(halfWidthM * 0.42),
        y: pos(-halfHeightM * 0.45),
        z: pos(-halfLengthM * 0.12),
        sx: scaleSz(1.4),
        sy: scaleSz(1.0),
        sz: scaleSz(2.4),
        color: faction.armorColor,
        mirrorX: true,
      }),
    );
  }
  if (shipClass === 'cruiser' || shipClass === 'destroyer') {
    mods.push(
      createShipModule('sensor', 1, {
        id: `mod_sensor_seed_${seed}`,
        x: 0,
        y: pos(halfHeightM * 0.85),
        z: pos(halfLengthM * 0.42),
        sx: scaleSz(0.9),
        sy: scaleSz(1.1),
        sz: scaleSz(1.3),
        color: faction.accentColor,
        mirrorX: false,
      }),
    );
  }

  return mods;
}

/**
 * Generates a deterministic editable hull blueprint from seed + ship class + faction,
 * reusing `generateFactionShipSpec` and attaching starter modules.
 */
export function generateEditableHull(
  factionId: FactionId,
  shipClass: ShipClassId,
  seed: number,
): {
  blueprint: CustomShipBlueprint;
  displayName: string;
  classLabel: string;
  factionLabel: string;
} {
  const safeSeed = ((Math.floor(seed) || 0) & 0xffff) >>> 0;
  const spec = generateFactionShipSpec(factionId, shipClass, safeSeed);
  const scale = spec.blueprint.scale;
  // Approximate half-extents matching `shipCubeMeters` (12.6m cube base)
  const halfW = Math.max(2.5, (10.6 * scale) / 2);
  const halfH = Math.max(1.6, (4.2 * scale) / 2);
  const halfL = Math.max(3.5, (13.8 * scale) / 2);
  const modules = createStarterModules(shipClass, factionId, safeSeed, halfW, halfH, halfL);

  const blueprint: CustomShipBlueprint = {
    ...spec.blueprint,
    presetName: spec.displayName,
    modules,
  };

  return {
    blueprint,
    displayName: spec.displayName,
    classLabel: SHIP_CLASSES[shipClass].label,
    factionLabel: spec.faction.label,
  };
}

/**
 * Computes total build cost, mass (tons), and energy balance (MW generated / consumed / net)
 * from the hull metrics + all attached modules (accounting for mirrorX doubling).
 */
export function computeShipBuildStats(
  bp: CustomShipBlueprint,
  metrics: CustomShipMetrics,
  modulesOverride?: readonly ShipModule[],
): ShipBuildStats {
  const modules = modulesOverride ?? bp.modules ?? [];
  const hullMassTons = Math.max(12, Math.round(metrics.massTons));
  const scaleFactor = Math.max(0.6, metrics.scale);

  const cost: Partial<ResourceCargo> = {
    titane: Math.round(hullMassTons * 1.8),
    silicium: Math.round(hullMassTons * 0.65 + (bp.antennaStyle / 15) * 18 * scaleFactor),
    plasma: Math.round((metrics.blasterCount * 8 + metrics.missileSlots * 6) * Math.min(4, scaleFactor)),
    quantique: metrics.fighterBayCapacity > 0 ? Math.round(10 + metrics.fighterBayCapacity * 4) : 0,
    credits: Math.round(hullMassTons * 14 + metrics.blasterCount * 110 + metrics.turretCount * 180),
  };

  // Hull baseline power core & passive draw
  let energyGenMW = Math.round(95 + Math.sqrt(hullMassTons) * 16 + (bp.thrusterDensity / 15) * 45);
  let energyUseMW = Math.round(
    36 +
      metrics.blasterCount * 14 +
      metrics.turretCount * 20 +
      metrics.missileSlots * 6 +
      metrics.fighterBayCapacity * 28,
  );
  let modulesMassTons = 0;
  let moduleInstances = 0;

  for (const mod of modules) {
    const def = SHIP_MODULE_DEFS[mod.kind];
    if (!def) continue;
    const count = getModuleInstanceCount(mod);
    const sizeVol = (mod.sx * mod.sy * mod.sz) / (def.defaultSize[0] * def.defaultSize[1] * def.defaultSize[2]);
    const volScale = Math.max(0.55, Math.min(3.5, Math.cbrt(Math.max(0.1, sizeVol))));
    moduleInstances += count;
    modulesMassTons += Math.round(def.massTons * volScale * count);

    if (def.energyMW >= 0) {
      energyGenMW += Math.round(def.energyMW * volScale * count);
    } else {
      energyUseMW += Math.round(Math.abs(def.energyMW) * volScale * count);
    }

    for (const [k, v] of Object.entries(def.cost) as [keyof ResourceCargo, number][]) {
      if (!v) continue;
      cost[k] = (cost[k] ?? 0) + Math.round(v * volScale * count);
    }
  }

  // Clean zero entries for crisp display
  for (const key of Object.keys(cost) as (keyof ResourceCargo)[]) {
    if ((cost[key] ?? 0) <= 0) delete cost[key];
  }

  return {
    cost,
    massTons: hullMassTons + modulesMassTons,
    hullMassTons,
    modulesMassTons,
    energyGenMW,
    energyUseMW,
    energyBalanceMW: energyGenMW - energyUseMW,
    moduleInstances,
  };
}

/** Pure helper for deterministic undo/redo history stacks. */
export interface BlueprintHistoryState<T> {
  past: T[];
  future: T[];
}

export function createHistoryState<T>(): BlueprintHistoryState<T> {
  return { past: [], future: [] };
}

export function pushHistorySnapshot<T>(
  state: BlueprintHistoryState<T>,
  snapshot: T,
  maxSteps = 24,
): BlueprintHistoryState<T> {
  return {
    past: [...state.past.slice(-(maxSteps - 1)), snapshot],
    future: [],
  };
}

export function undoHistoryState<T>(
  state: BlueprintHistoryState<T>,
  current: T,
): { state: BlueprintHistoryState<T>; value: T | null } {
  if (state.past.length === 0) return { state, value: null };
  const value = state.past[state.past.length - 1];
  return {
    state: {
      past: state.past.slice(0, -1),
      future: [current, ...state.future.slice(0, 23)],
    },
    value,
  };
}

export function redoHistoryState<T>(
  state: BlueprintHistoryState<T>,
  current: T,
): { state: BlueprintHistoryState<T>; value: T | null } {
  if (state.future.length === 0) return { state, value: null };
  const value = state.future[0];
  return {
    state: {
      past: [...state.past.slice(-23), current],
      future: state.future.slice(1),
    },
    value,
  };
}

export function serializeModulesKey(modules?: readonly ShipModule[]): string {
  if (!modules || modules.length === 0) return '';
  return modules
    .map(
      (m) =>
        `${m.id}|${m.kind}|${m.x},${m.y},${m.z}|${m.sx},${m.sy},${m.sz}|${m.color}|${m.mirrorX ? 1 : 0}`,
    )
    .join(';');
}
