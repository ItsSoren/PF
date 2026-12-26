/**
 * Single versioned game state for AISPACESLOP.
 *
 * Consolidates the four core persistent domains into one schema:
 * - fleet       (active ship, unlocked hangar bays, ship entries)
 * - resources   (shared cargo: titane, silicium, plasma, quantique, credits)
 * - sectors     (universe seed, current sector/system, visited history, total jumps)
 * - progression (upgrades, kills, wrecks looted, asteroids mined, discovered systems)
 *
 * Includes deterministic serialization, save/load with injectable storage,
 * and automatic migration from legacy saves:
 * - v0: standalone custom ship saves (`astraea_custom_ship_v1..v5`)
 * - v1: flat progression save (`astraea_progression_v1` or `{ version: 1, ... }`)
 * - v2: legacy unified save (`aispaceslop_state_v2`)
 * - v3: legacy unified save with fleet metadata (`aispaceslop_state_v3`)
 * - v4: current unified versioned save with per-subsystem state (`aispaceslop_state_v4`)
 */

import type { IntVec3 } from './coordinates';
import { readCampaign, type Campaign } from './campaign';
import { clampModule, SHIP_MODULE_ORDER, type ShipModule } from './shipModules';
import type { ShipClassId } from './enemyShipGenerator';
import type { SectorControlState } from './starSystemGenerator';
import {
  createDefaultFleet,
  createStarterCargo,
  createStarterUpgrades,
  restoredShipName,
  inferShipClassFromBlueprint,
  LOCAL_PROGRESSION_KEY,
  MAX_FLEET_SLOTS,
  MAX_UPGRADE_LEVEL,
  type FleetFormation,
  type FleetShipAssignment,
  type FleetShipEntry,
  type FleetShipRole,
  type FleetShipStatus,
  type FleetSpacing,
  type FleetState,
  type PlayerProgressionState,
  type ResourceCargo,
  type ResourceKey,
  RESOURCE_ORDER,
  type ShipUpgrades,
} from './gameProgression';
import {
  decodeShipCode,
  encodeShipCode,
  LEGACY_LOCAL_V1_KEY,
  LEGACY_LOCAL_V2_KEY,
  LOCAL_SHIP_KEY,
  LOCAL_SHIP_KEY_V5,
  parseShipBlueprintObject,
  type CustomShipBlueprint,
} from './shipBlueprint';

import type { RepairJobStatus, RepairPriority, RepairQueueItem } from './repairBay';
import {
  cloneSubsystems,
  sanitizeSubsystems,
  SUBSYSTEM_ORDER,
  type ShipSubsystems,
  type SubsystemId,
} from './shipSubsystems';

export const GAME_STATE_VERSION = 5 as const;
export const GAME_STATE_STORAGE_KEY = 'aispaceslop_state_v5';
export const LEGACY_GAME_STATE_V4_KEY = 'aispaceslop_state_v4';
export const LEGACY_GAME_STATE_V3_KEY = 'aispaceslop_state_v3';
export const LEGACY_GAME_STATE_V2_KEY = 'aispaceslop_state_v2';
export const LEGACY_PROGRESSION_KEY = LOCAL_PROGRESSION_KEY;
export const LEGACY_SHIP_STORAGE_KEYS = [
  LOCAL_SHIP_KEY_V5,
  LOCAL_SHIP_KEY,
  LEGACY_LOCAL_V2_KEY,
  LEGACY_LOCAL_V1_KEY,
] as const;

export const DEFAULT_UNIVERSE_SEED = 'ASTRAEA-001';
export const MAX_VISITED_SECTORS = 500;
const MAX_RESOURCE_AMOUNT = 9_999_999;
const MAX_STAT_COUNT = 10_000_000;
const MAX_COORD_ABS = 1_000_000;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface SectorCoordRef {
  galaxy: IntVec3;
  sector: IntVec3;
  system: IntVec3;
}

export interface VisitedSectorEntry {
  key: string;
  coords: SectorCoordRef;
  systemName: string;
  starType: string;
  planetCount: number;
  visitCount: number;
  discovered: boolean;
  firstVisitedAt: number;
  lastVisitedAt: number;
}

export interface SectorsState {
  universeSeed: string;
  current: SectorCoordRef | null;
  currentSystemName: string;
  currentCoordsLabel: string;
  visited: Record<string, VisitedSectorEntry>;
  totalJumps: number;
  controlByKey?: Record<string, SectorControlState>;
  strandedUnitsBySector?: Record<string, string[]>;
  marketStockDeltaBySector?: Record<string, Partial<Record<ResourceKey, number>>>;
}

export interface ProgressionState {
  upgrades: ShipUpgrades;
  kills: number;
  wrecksLooted: number;
  asteroidsMined: number;
  discoveredSystems: number;
  campaign?: Campaign;
  unlockedPlans?: string[];
  captainXp?: Record<string, number>;
  enemyAlert?: number;
}

export interface GameState {
  version: typeof GAME_STATE_VERSION;
  savedAt: number;
  fleet: FleetState;
  resources: ResourceCargo;
  sectors: SectorsState;
  progression: ProgressionState;
  repairQueue: RepairQueueItem[];
}

export interface SerializedFleetShip {
  id: string;
  name: string;
  modules?: ShipModule[];
  masks?: string[];
  code: string;
  shipClass: ShipClassId;
  status: FleetShipStatus;
  hullPct: number;
  captainId: string | null;
  role: FleetShipRole;
  assignment: FleetShipAssignment;
  subsystems: ShipSubsystems;
}

export interface SerializedFleetState {
  activeId: string;
  unlockedSlots: number;
  formation: FleetFormation;
  spacing: FleetSpacing;
  purchaseCounter: number;
  ships: SerializedFleetShip[];
}

export interface SerializedGameStateV5 {
  version: typeof GAME_STATE_VERSION;
  savedAt: number;
  fleet: SerializedFleetState;
  resources: ResourceCargo;
  sectors: SectorsState;
  progression: ProgressionState;
  repairQueue: RepairQueueItem[];
}

export type SaveSource =
  | 'current'
  | 'migrated_v4'
  | 'migrated_v3'
  | 'migrated_v2'
  | 'migrated_v1'
  | 'migrated_v0_ship'
  | 'default';

export interface LoadGameStateResult {
  state: GameState;
  source: SaveSource;
  migratedFromVersion: number | null;
  warnings: string[];
}

export interface MigrateGameStateOptions {
  fallbackShip?: CustomShipBlueprint;
  now?: number;
  isLegacyShipV1OrV2?: boolean;
}

export interface LoadGameStateOptions {
  now?: number;
  persistMigration?: boolean;
}

export interface SectorVisitInput {
  coords: SectorCoordRef;
  systemName: string;
  starType: string;
  planetCount: number;
  coordsLabel: string;
  isJump?: boolean;
  discovered?: boolean;
  now?: number;
}

// --- Pure helpers & defaults ---

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function sanitizeString(value: unknown, maxLen: number, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return (trimmed.length > 0 ? trimmed : fallback).slice(0, maxLen);
}

function sanitizeIntVec3(raw: unknown): IntVec3 | null {
  if (!isRecord(raw)) return null;
  const x = clampInt(raw.x, -MAX_COORD_ABS, MAX_COORD_ABS, NaN);
  const y = clampInt(raw.y, -MAX_COORD_ABS, MAX_COORD_ABS, NaN);
  const z = clampInt(raw.z, -MAX_COORD_ABS, MAX_COORD_ABS, NaN);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return { x, y, z };
}

function sanitizeSectorCoordRef(raw: unknown): SectorCoordRef | null {
  if (!isRecord(raw)) return null;
  const galaxy = sanitizeIntVec3(raw.galaxy);
  const sector = sanitizeIntVec3(raw.sector);
  const system = sanitizeIntVec3(raw.system);
  if (!galaxy || !sector || !system) return null;
  return { galaxy, sector, system };
}

export function makeSectorKey(coords: SectorCoordRef): string {
  const g = `${Math.trunc(coords.galaxy.x)}:${Math.trunc(coords.galaxy.y)}:${Math.trunc(coords.galaxy.z)}`;
  const s = `${Math.trunc(coords.sector.x)}:${Math.trunc(coords.sector.y)}:${Math.trunc(coords.sector.z)}`;
  const sy = `${Math.trunc(coords.system.x)}:${Math.trunc(coords.system.y)}:${Math.trunc(coords.system.z)}`;
  return `${g}/${s}/${sy}`;
}

export function createDefaultSectorsState(seed = DEFAULT_UNIVERSE_SEED): SectorsState {
  return {
    universeSeed: sanitizeString(seed, 32, DEFAULT_UNIVERSE_SEED),
    current: null,
    currentSystemName: '',
    currentCoordsLabel: '',
    visited: {},
    totalJumps: 0,
  };
}

export function createDefaultProgressionState(): ProgressionState {
  return {
    upgrades: createStarterUpgrades(),
    kills: 0,
    wrecksLooted: 0,
    asteroidsMined: 0,
    discoveredSystems: 0,
  };
}

export function createDefaultGameState(
  initialBp?: CustomShipBlueprint,
  now = 0,
): GameState {
  return {
    version: GAME_STATE_VERSION,
    savedAt: clampInt(now, 0, Number.MAX_SAFE_INTEGER, 0),
    fleet: createDefaultFleet(initialBp),
    resources: createStarterCargo(),
    sectors: createDefaultSectorsState(),
    progression: createDefaultProgressionState(),
    repairQueue: [],
  };
}

/**
 * Adapter view compatible with components expecting `PlayerProgressionState`
 * (e.g. WorkshopModal), avoiding any state duplication.
 */
export function toPlayerProgressionView(state: GameState): PlayerProgressionState {
  return {
    cargo: state.resources,
    upgrades: state.progression.upgrades,
    kills: state.progression.kills,
    wrecksLooted: state.progression.wrecksLooted,
    asteroidsMined: state.progression.asteroidsMined,
    fleet: state.fleet,
  };
}

// --- Domain sanitizers ---

function sanitizeResources(raw: unknown, fillMissingFromStarter: boolean): ResourceCargo {
  const starter = createStarterCargo();
  if (!isRecord(raw)) return starter;
  const fallback = fillMissingFromStarter
    ? starter
    : {
        titane: 0,
        silicium: 0,
        plasma: 0,
        quantique: 0,
        credits: 0,
        metaux: 0,
        cristaux: 0,
        gaz: 0,
        alliages: 0,
        composants: 0,
        carburant: 0,
      };
  return {
    titane: clampInt(raw.titane, 0, MAX_RESOURCE_AMOUNT, fallback.titane),
    silicium: clampInt(raw.silicium, 0, MAX_RESOURCE_AMOUNT, fallback.silicium),
    plasma: clampInt(raw.plasma, 0, MAX_RESOURCE_AMOUNT, fallback.plasma),
    quantique: clampInt(raw.quantique, 0, MAX_RESOURCE_AMOUNT, fallback.quantique),
    credits: clampInt(raw.credits, 0, MAX_RESOURCE_AMOUNT, fallback.credits),
    metaux: clampInt(raw.metaux, 0, MAX_RESOURCE_AMOUNT, fallback.metaux ?? 0),
    cristaux: clampInt(raw.cristaux, 0, MAX_RESOURCE_AMOUNT, fallback.cristaux ?? 0),
    gaz: clampInt(raw.gaz, 0, MAX_RESOURCE_AMOUNT, fallback.gaz ?? 0),
    alliages: clampInt(raw.alliages, 0, MAX_RESOURCE_AMOUNT, fallback.alliages ?? 0),
    composants: clampInt(raw.composants, 0, MAX_RESOURCE_AMOUNT, fallback.composants ?? 0),
    carburant: clampInt(raw.carburant, 0, MAX_RESOURCE_AMOUNT, fallback.carburant ?? 0),
  };
}

function sanitizeUpgrades(raw: unknown): ShipUpgrades {
  const starter = createStarterUpgrades();
  if (!isRecord(raw)) return starter;
  return {
    lasers: clampInt(raw.lasers, 1, MAX_UPGRADE_LEVEL, starter.lasers),
    missiles: clampInt(raw.missiles, 1, MAX_UPGRADE_LEVEL, starter.missiles),
    shields: clampInt(raw.shields, 1, MAX_UPGRADE_LEVEL, starter.shields),
    hull: clampInt(raw.hull, 1, MAX_UPGRADE_LEVEL, starter.hull),
    engines: clampInt(raw.engines, 1, MAX_UPGRADE_LEVEL, starter.engines),
    mining: clampInt(raw.mining, 1, MAX_UPGRADE_LEVEL, starter.mining),
  };
}

const VALID_SHIP_CLASSES = new Set<ShipClassId>([
  'fighter',
  'bomber',
  'corvette',
  'frigate',
  'cruiser',
  'carrier',
  'destroyer',
  'dreadnought',
]);
const VALID_SHIP_STATUSES = new Set<FleetShipStatus>([
  'operational',
  'damaged',
  'wreck',
  'disabled_cruiser',
]);
const VALID_SHIP_ROLES = new Set<FleetShipRole>([
  'flagship',
  'escort',
  'screen',
  'support',
  'reserve',
]);
const VALID_ASSIGNMENTS = new Set<FleetShipAssignment>(['flagship', 'deployed', 'docked']);
const VALID_FORMATIONS = new Set<FleetFormation>(['wedge', 'echelon', 'line', 'dispersed']);
const VALID_SPACINGS = new Set<FleetSpacing>(['close', 'medium', 'far']);

function sanitizeFleet(
  raw: unknown,
  fallbackShip: CustomShipBlueprint | undefined,
  warnings: string[],
): FleetState {
  if (!isRecord(raw)) {
    return createDefaultFleet(fallbackShip);
  }
  const rawShips = Array.isArray(raw.ships) ? raw.ships : [];
  const ships: FleetShipEntry[] = [];
  const seenIds = new Set<string>();
  const seenCaptains = new Set<string>();

  for (let i = 0; i < rawShips.length && ships.length < MAX_FLEET_SLOTS; i++) {
    const entry = rawShips[i];
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.code !== 'string') {
      warnings.push(`Entrée de flotte ignorée (#${i})`);
      continue;
    }
    const cleanId = entry.id.trim().slice(0, 32);
    if (!cleanId || seenIds.has(cleanId)) {
      warnings.push(`Identifiant de vaisseau dupliqué ou vide (#${i})`);
      continue;
    }
    seenIds.add(cleanId);

    let bp: CustomShipBlueprint;
    let normalizedCode = entry.code;
    try {
      bp = decodeShipCode(entry.code);
      normalizedCode = encodeShipCode(bp);
    } catch {
      warnings.push(`Plan de vaisseau réparé (${cleanId})`);
      bp = decodeShipCode('0');
      normalizedCode = encodeShipCode(bp);
    }
    const source = isRecord(entry.blueprint) ? entry.blueprint : entry;
    const modules = source.modules;
    if (Array.isArray(modules)) {
      bp.modules = modules.slice(0,64).flatMap(m => {
        if (!isRecord(m) || !SHIP_MODULE_ORDER.includes(m.kind as ShipModule['kind'])) return [];
        return [clampModule({
          id: sanitizeString(m.id,64,'mod'), kind:m.kind as ShipModule['kind'],
          label:sanitizeString(m.label,48,'Module'), mirrorX:m.mirrorX === true,
          color:typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#8192aa',
          x:Number(m.x), y:Number(m.y), z:Number(m.z), sx:Number(m.sx), sy:Number(m.sy), sz:Number(m.sz),
        })];
      });
    }
    // Local saves preserve the exact editable grid. Relay packets stay 24/12 wide.
    const masks = Array.isArray(entry.masks) ? entry.masks : [source.top,source.side,source.front];
    const side = Math.sqrt(masks[0]?.length ?? 0);
    if (masks.length === 3 && Number.isInteger(side) && side >= 24 && side <= 36 &&
        masks.every(m => m?.length === side*side && (Array.isArray(m) ||
          (typeof m === 'string' && /^[01]+$/.test(m))))) {
      const exact = { ...bp, gridSize:side };
      [exact.top,exact.side,exact.front] = masks.map(m => Array.from(m as unknown[], v => v === true || v === '1'));
      if (encodeShipCode(exact) === normalizedCode) bp = exact;
    }
    const name = restoredShipName(sanitizeString(entry.name, 24, bp.presetName), bp);
    bp.presetName = name;

    const shipClass: ShipClassId =
      typeof entry.shipClass === 'string' && VALID_SHIP_CLASSES.has(entry.shipClass as ShipClassId)
        ? (entry.shipClass as ShipClassId)
        : inferShipClassFromBlueprint(bp);

    const hullPct = clampInt(entry.hullPct, 0, 100, 100);
    let status: FleetShipStatus;
    if (
      typeof entry.status === 'string' &&
      VALID_SHIP_STATUSES.has(entry.status as FleetShipStatus)
    ) {
      status = entry.status as FleetShipStatus;
    } else if (hullPct <= 0) {
      status = shipClass === 'cruiser' ? 'disabled_cruiser' : 'wreck';
    } else if (hullPct < 85) {
      status = 'damaged';
    } else {
      status = 'operational';
    }
    if (hullPct <= 0) {
      status = shipClass === 'cruiser' ? 'disabled_cruiser' : 'wreck';
    }

    let captainId: string | null = null;
    if (typeof entry.captainId === 'string') {
      const cleanCap = entry.captainId.trim().slice(0, 32);
      if (cleanCap && !seenCaptains.has(cleanCap)) {
        captainId = cleanCap;
        seenCaptains.add(cleanCap);
      }
    }

    const rawAssignment: FleetShipAssignment =
      typeof entry.assignment === 'string' &&
      VALID_ASSIGNMENTS.has(entry.assignment as FleetShipAssignment)
        ? (entry.assignment as FleetShipAssignment)
        : 'docked';

    const rawRole: FleetShipRole =
      typeof entry.role === 'string' && VALID_SHIP_ROLES.has(entry.role as FleetShipRole)
        ? (entry.role as FleetShipRole)
        : rawAssignment === 'deployed'
          ? 'escort'
          : 'reserve';

    const subsystems = sanitizeSubsystems(entry.subsystems, hullPct < 100 ? hullPct : 100);

    ships.push({
      id: cleanId,
      name,
      blueprint: bp,
      code: normalizedCode,
      shipClass,
      status,
      hullPct,
      captainId,
      role: rawRole,
      assignment: rawAssignment,
      subsystems,
    });
  }

  if (ships.length === 0) {
    return createDefaultFleet(fallbackShip);
  }

  const minSlots = Math.max(2, ships.length);
  const unlockedSlots = clampInt(raw.unlockedSlots, minSlots, MAX_FLEET_SLOTS, minSlots);
  const rawActiveId = typeof raw.activeId === 'string' ? raw.activeId : '';
  const activeId = ships.some((s) => s.id === rawActiveId) ? rawActiveId : ships[0].id;

  const normalizedShips: FleetShipEntry[] = ships.map((ship) => {
    if (ship.id === activeId) {
      return {
        ...ship,
        assignment: 'flagship',
        role: 'flagship',
        captainId: null,
      };
    }
    const isDisabled =
      ship.status === 'wreck' || ship.status === 'disabled_cruiser' || ship.hullPct <= 0;
    const assignment: FleetShipAssignment = isDisabled
      ? 'docked'
      : ship.assignment === 'flagship'
        ? 'deployed'
        : ship.assignment;
    const role: FleetShipRole =
      assignment === 'docked'
        ? 'reserve'
        : ship.role === 'flagship' || ship.role === 'reserve'
          ? 'escort'
          : ship.role;
    return {
      ...ship,
      assignment,
      role,
    };
  });

  const formation: FleetFormation =
    typeof raw.formation === 'string' && VALID_FORMATIONS.has(raw.formation as FleetFormation)
      ? (raw.formation as FleetFormation)
      : 'wedge';
  const spacing: FleetSpacing =
    typeof raw.spacing === 'string' && VALID_SPACINGS.has(raw.spacing as FleetSpacing)
      ? (raw.spacing as FleetSpacing)
      : 'medium';
  const purchaseCounter = clampInt(raw.purchaseCounter, 0, MAX_STAT_COUNT, 0);

  return {
    activeId,
    unlockedSlots,
    ships: normalizedShips,
    formation,
    spacing,
    purchaseCounter,
  };
}

function pruneVisitedSectors(
  visited: Record<string, VisitedSectorEntry>,
): Record<string, VisitedSectorEntry> {
  const entries = Object.values(visited);
  if (entries.length <= MAX_VISITED_SECTORS) return visited;
  entries.sort((a, b) => b.lastVisitedAt - a.lastVisitedAt || a.key.localeCompare(b.key));
  const kept: Record<string, VisitedSectorEntry> = {};
  for (let i = 0; i < MAX_VISITED_SECTORS; i++) {
    kept[entries[i].key] = entries[i];
  }
  return kept;
}

function sanitizeSectors(raw: unknown): SectorsState {
  const def = createDefaultSectorsState();
  if (!isRecord(raw)) return def;

  const current = sanitizeSectorCoordRef(raw.current);
  const visited: Record<string, VisitedSectorEntry> = {};

  if (isRecord(raw.visited)) {
    for (const rawEntry of Object.values(raw.visited)) {
      if (!isRecord(rawEntry)) continue;
      const coords = sanitizeSectorCoordRef(rawEntry.coords);
      if (!coords) continue;
      const key = makeSectorKey(coords);
      const firstVisitedAt = clampInt(rawEntry.firstVisitedAt, 0, Number.MAX_SAFE_INTEGER, 0);
      const lastVisitedAt = clampInt(rawEntry.lastVisitedAt, firstVisitedAt, Number.MAX_SAFE_INTEGER, firstVisitedAt);
      visited[key] = {
        key,
        coords,
        systemName: sanitizeString(rawEntry.systemName, 40, 'Système inconnu'),
        starType: sanitizeString(rawEntry.starType, 24, 'Étoile G'),
        planetCount: clampInt(rawEntry.planetCount, 0, 32, 0),
        visitCount: clampInt(rawEntry.visitCount, 1, MAX_STAT_COUNT, 1),
        discovered: Boolean(rawEntry.discovered),
        firstVisitedAt,
        lastVisitedAt,
      };
    }
  }

  const controlByKey: Record<string, SectorControlState> = {};
  if (isRecord(raw.controlByKey)) {
    for (const [k, v] of Object.entries(raw.controlByKey)) {
      if (!isRecord(v)) continue;
      const owner = v.ownerFactionId;
      if (owner !== 'rebel' && owner !== 'alliance' && owner !== 'syndicate' && owner !== 'dominion') continue;
      const cont = v.contestedByFactionId;
      const contestedByFactionId =
        cont === 'rebel' || cont === 'alliance' || cont === 'syndicate' || cont === 'dominion' ? cont : null;
      controlByKey[k.slice(0, 48)] = {
        key: k.slice(0, 48),
        ownerFactionId: owner,
        contestedByFactionId,
        bastionStrength: clampInt(v.bastionStrength, 0, 500, 80),
        productionAccum: clampInt(v.productionAccum, 0, MAX_STAT_COUNT, 0),
      };
    }
  }

  const strandedUnitsBySector: Record<string, string[]> = {};
  if (isRecord(raw.strandedUnitsBySector)) {
    for (const [k, v] of Object.entries(raw.strandedUnitsBySector)) {
      if (!Array.isArray(v)) continue;
      const labels = v
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, 24)
        .map((s) => s.slice(0, 32));
      if (labels.length > 0) {
        strandedUnitsBySector[k.slice(0, 48)] = labels;
      }
    }
  }

  const marketStockDeltaBySector: Record<string, Partial<Record<ResourceKey, number>>> = {};
  if (isRecord(raw.marketStockDeltaBySector)) {
    const validKeys = new Set<string>(RESOURCE_ORDER);
    for (const [secKey, stockMap] of Object.entries(raw.marketStockDeltaBySector)) {
      if (!isRecord(stockMap)) continue;
      const cleanSec = secKey.slice(0, 48);
      const entry: Partial<Record<ResourceKey, number>> = {};
      for (const [resKey, val] of Object.entries(stockMap)) {
        if (!validKeys.has(resKey) || resKey === 'credits') continue;
        const delta = clampInt(val, -2000, 2000, 0);
        if (delta !== 0) {
          entry[resKey as ResourceKey] = delta;
        }
      }
      if (Object.keys(entry).length > 0) {
        marketStockDeltaBySector[cleanSec] = entry;
      }
    }
  }

  return {
    universeSeed: sanitizeString(raw.universeSeed, 32, DEFAULT_UNIVERSE_SEED),
    current,
    currentSystemName: sanitizeString(raw.currentSystemName, 40, ''),
    currentCoordsLabel: sanitizeString(raw.currentCoordsLabel, 64, ''),
    visited: pruneVisitedSectors(visited),
    totalJumps: clampInt(raw.totalJumps, 0, MAX_STAT_COUNT, 0),
    ...(Object.keys(controlByKey).length > 0 ? { controlByKey } : {}),
    ...(Object.keys(strandedUnitsBySector).length > 0 ? { strandedUnitsBySector } : {}),
    ...(Object.keys(marketStockDeltaBySector).length > 0 ? { marketStockDeltaBySector } : {}),
  };
}

function sanitizeProgression(raw: unknown, sectors: SectorsState): ProgressionState {
  const discoveredInVisited = Object.values(sectors.visited).reduce(
    (acc, entry) => acc + (entry.discovered ? 1 : 0),
    0,
  );
  if (!isRecord(raw)) {
    return {
      ...createDefaultProgressionState(),
      discoveredSystems: discoveredInVisited,
    };
  }
  const unlockedPlans = Array.isArray(raw.unlockedPlans)
    ? Array.from(
        new Set(
          raw.unlockedPlans
            .filter((item): item is string => typeof item === 'string' && item.length > 0)
            .map((s) => s.slice(0, 32)),
        ),
      )
    : undefined;
  let captainXp: Record<string, number> | undefined;
  if (isRecord(raw.captainXp)) {
    const cleaned: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.captainXp)) {
      cleaned[k.slice(0, 32)] = clampInt(v, 0, MAX_STAT_COUNT, 0);
    }
    if (Object.keys(cleaned).length > 0) captainXp = cleaned;
  }
  const enemyAlert =
    raw.enemyAlert !== undefined ? clampInt(raw.enemyAlert, 0, 100, 0) : undefined;
  return {
    upgrades: sanitizeUpgrades(raw.upgrades),
    campaign: readCampaign(raw.campaign),
    kills: clampInt(raw.kills, 0, MAX_STAT_COUNT, 0),
    wrecksLooted: clampInt(raw.wrecksLooted, 0, MAX_STAT_COUNT, 0),
    asteroidsMined: clampInt(raw.asteroidsMined, 0, MAX_STAT_COUNT, 0),
    discoveredSystems: Math.max(
      discoveredInVisited,
      clampInt(raw.discoveredSystems, 0, MAX_STAT_COUNT, 0),
    ),
    ...(unlockedPlans && unlockedPlans.length > 0 ? { unlockedPlans } : {}),
    ...(captainXp ? { captainXp } : {}),
    ...(enemyAlert !== undefined ? { enemyAlert } : {}),
  };
}

// --- Sector visit update helper ---

export function recordSectorVisit(state: GameState, input: SectorVisitInput): GameState {
  const coords: SectorCoordRef = {
    galaxy: {
      x: Math.trunc(input.coords.galaxy.x),
      y: Math.trunc(input.coords.galaxy.y),
      z: Math.trunc(input.coords.galaxy.z),
    },
    sector: {
      x: Math.trunc(input.coords.sector.x),
      y: Math.trunc(input.coords.sector.y),
      z: Math.trunc(input.coords.sector.z),
    },
    system: {
      x: Math.trunc(input.coords.system.x),
      y: Math.trunc(input.coords.system.y),
      z: Math.trunc(input.coords.system.z),
    },
  };
  const key = makeSectorKey(coords);
  const prevCurrentKey = state.sectors.current ? makeSectorKey(state.sectors.current) : null;
  const existing = state.sectors.visited[key];
  const now = clampInt(input.now ?? Date.now(), 0, Number.MAX_SAFE_INTEGER, 0);
  const changedSector = prevCurrentKey !== key;
  const nextDiscovered = Boolean(existing?.discovered || input.discovered);
  const newlyDiscovered = Boolean(input.discovered && !existing?.discovered);

  const nextSystemName = sanitizeString(input.systemName, 40, existing?.systemName ?? 'Système');
  const nextStarType = sanitizeString(input.starType, 24, existing?.starType ?? 'Étoile G');
  const nextPlanetCount = clampInt(input.planetCount, 0, 32, existing?.planetCount ?? 0);
  const nextCoordsLabel = sanitizeString(input.coordsLabel, 64, state.sectors.currentCoordsLabel);

  if (
    !changedSector &&
    !input.isJump &&
    !newlyDiscovered &&
    existing &&
    existing.systemName === nextSystemName &&
    existing.starType === nextStarType &&
    existing.planetCount === nextPlanetCount &&
    state.sectors.currentCoordsLabel === nextCoordsLabel
  ) {
    return state;
  }

  const nextEntry: VisitedSectorEntry = {
    key,
    coords,
    systemName: nextSystemName,
    starType: nextStarType,
    planetCount: nextPlanetCount,
    visitCount: existing
      ? changedSector || input.isJump
        ? Math.min(MAX_STAT_COUNT, existing.visitCount + 1)
        : existing.visitCount
      : 1,
    discovered: nextDiscovered,
    firstVisitedAt: existing ? existing.firstVisitedAt : now,
    lastVisitedAt: now,
  };

  const nextVisited = pruneVisitedSectors({
    ...state.sectors.visited,
    [key]: nextEntry,
  });

  return {
    ...state,
    sectors: {
      ...state.sectors,
      current: coords,
      currentSystemName: nextEntry.systemName,
      currentCoordsLabel: nextCoordsLabel,
      visited: nextVisited,
      totalJumps: input.isJump
        ? Math.min(MAX_STAT_COUNT, state.sectors.totalJumps + 1)
        : state.sectors.totalJumps,
    },
    progression: newlyDiscovered
      ? {
          ...state.progression,
          discoveredSystems: Math.min(MAX_STAT_COUNT, state.progression.discoveredSystems + 1),
        }
      : state.progression,
  };
}

// --- Repair queue sanitizer ---

const VALID_SUBSYSTEMS = new Set<SubsystemId>(SUBSYSTEM_ORDER);
const VALID_REPAIR_PRIORITIES = new Set<RepairPriority>(['critical', 'high', 'normal', 'low']);
const VALID_REPAIR_STATUSES = new Set<RepairJobStatus>(['active', 'queued']);

function sanitizePartialCost(raw: unknown): Partial<ResourceCargo> {
  if (!isRecord(raw)) return {};
  const out: Partial<ResourceCargo> = {};
  const keys: Array<keyof ResourceCargo> = [
    'titane',
    'silicium',
    'plasma',
    'quantique',
    'metaux',
    'cristaux',
    'gaz',
    'alliages',
    'composants',
    'carburant',
    'credits',
  ];
  for (const k of keys) {
    const v = clampInt(raw[k], 0, MAX_RESOURCE_AMOUNT, 0);
    if (v > 0) out[k] = v;
  }
  return out;
}

function sanitizeRepairQueue(raw: unknown, fleet: FleetState): RepairQueueItem[] {
  if (!Array.isArray(raw)) return [];
  const validShipIds = new Set(fleet.ships.map((s) => s.id));
  const seenKeys = new Set<string>();
  const out: RepairQueueItem[] = [];

  for (let i = 0; i < raw.length && out.length < 64; i++) {
    const entry = raw[i];
    if (!isRecord(entry)) continue;
    const shipId = typeof entry.shipId === 'string' ? entry.shipId.trim().slice(0, 32) : '';
    const subsystemId =
      typeof entry.subsystemId === 'string' && VALID_SUBSYSTEMS.has(entry.subsystemId as SubsystemId)
        ? (entry.subsystemId as SubsystemId)
        : null;
    if (!shipId || !validShipIds.has(shipId) || !subsystemId) continue;
    const dupKey = `${shipId}:${subsystemId}`;
    if (seenKeys.has(dupKey)) continue;
    seenKeys.add(dupKey);

    const id = sanitizeString(entry.id, 64, `rep-${shipId}-${subsystemId}-${i}`);
    const priority: RepairPriority =
      typeof entry.priority === 'string' && VALID_REPAIR_PRIORITIES.has(entry.priority as RepairPriority)
        ? (entry.priority as RepairPriority)
        : 'normal';
    const status: RepairJobStatus =
      typeof entry.status === 'string' && VALID_REPAIR_STATUSES.has(entry.status as RepairJobStatus)
        ? (entry.status as RepairJobStatus)
        : 'queued';
    const durationSec = clampInt(entry.durationSec, 1, 3600, 10);
    const rawRem =
      typeof entry.remainingSec === 'number' && Number.isFinite(entry.remainingSec)
        ? entry.remainingSec
        : durationSec;
    const remainingSec = Math.max(0, Math.min(durationSec, rawRem));
    if (remainingSec <= 0) continue;

    const startPct = clampInt(entry.startPct, 0, 99, 0);
    const targetPct = clampInt(entry.targetPct, startPct + 1, 100, 100);
    const createdAt = clampInt(entry.createdAt, 0, Number.MAX_SAFE_INTEGER, i);

    out.push({
      id,
      shipId,
      subsystemId,
      priority,
      status,
      cost: sanitizePartialCost(entry.cost),
      durationSec,
      remainingSec,
      startPct,
      targetPct,
      createdAt,
    });
  }

  // Ensure at most one item is marked active
  let sawActive = false;
  return out.map((item) => {
    if (item.status === 'active') {
      if (!sawActive) {
        sawActive = true;
        return item;
      }
      return { ...item, status: 'queued' as const };
    }
    return item;
  });
}

// --- Serialization & Migration ---

export function serializeGameState(state: GameState, now?: number): SerializedGameStateV5 {
  const timestamp = now !== undefined
    ? clampInt(now, 0, Number.MAX_SAFE_INTEGER, 0)
    : clampInt(state.savedAt > 0 ? state.savedAt : Date.now(), 0, Number.MAX_SAFE_INTEGER, 0);

  const fleet = sanitizeFleet(state.fleet, undefined, []);
  return {
    version: GAME_STATE_VERSION,
    savedAt: timestamp,
    fleet: {
      activeId: fleet.activeId,
      unlockedSlots: fleet.unlockedSlots,
      formation: fleet.formation,
      spacing: fleet.spacing,
      purchaseCounter: clampInt(fleet.purchaseCounter, 0, MAX_STAT_COUNT, 0),
      ships: fleet.ships.map((s) => ({
        id: s.id.slice(0, 32),
        name: s.name.slice(0, 24),
        code: s.code,
        modules: s.blueprint.modules,
        masks: [s.blueprint.top,s.blueprint.side,s.blueprint.front].map(g => g.map(v => v ? '1' : '0').join('')),
        shipClass: s.shipClass,
        status: s.status,
        hullPct: clampInt(s.hullPct, 0, 100, 100),
        captainId: s.id === fleet.activeId ? null : s.captainId,
        role: s.id === fleet.activeId ? 'flagship' : s.role,
        assignment: s.id === fleet.activeId ? 'flagship' : s.assignment,
        subsystems: cloneSubsystems(sanitizeSubsystems(s.subsystems, s.hullPct)),
      })),
    },
    resources: sanitizeResources(state.resources, false),
    sectors: sanitizeSectors(state.sectors),
    progression: sanitizeProgression(state.progression, state.sectors),
    repairQueue: sanitizeRepairQueue(state.repairQueue, fleet),
  };
}

function isLegacyV1Shape(obj: Record<string, unknown>): boolean {
  return (
    obj.version === 1 ||
    'cargo' in obj ||
    'upgrades' in obj ||
    'ships' in obj ||
    'activeId' in obj ||
    'kills' in obj ||
    'wrecksLooted' in obj ||
    'asteroidsMined' in obj
  );
}

function isLegacyShipV0Shape(obj: Record<string, unknown>): boolean {
  return obj.version === 0 || obj.mode === 'custom' || Array.isArray(obj.top);
}

/**
 * Migrates any raw save payload (JSON string or object) from v0 / v1 / v2 / v3 / v4
 * into a validated, sanitized v4 `GameState`.
 */
export function migrateGameState(
  input: unknown,
  options: MigrateGameStateOptions = {},
): LoadGameStateResult {
  const warnings: string[] = [];
  const now = options.now ?? 0;

  let parsed: unknown = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch {
      return {
        state: createDefaultGameState(options.fallbackShip, now),
        source: 'default',
        migratedFromVersion: null,
        warnings: ['Sauvegarde JSON corrompue : réinitialisation par défaut.'],
      };
    }
  }

  if (!isRecord(parsed)) {
    return {
      state: createDefaultGameState(options.fallbackShip, now),
      source: 'default',
      migratedFromVersion: null,
      warnings: ['Format de sauvegarde invalide : réinitialisation par défaut.'],
    };
  }

  // Case 1: Current schema v5
  if (parsed.version === GAME_STATE_VERSION) {
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(parsed.fleet, options.fallbackShip, warnings);
    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(parsed.resources, false),
      sectors,
      progression: sanitizeProgression(parsed.progression, sectors),
      repairQueue: sanitizeRepairQueue(parsed.repairQueue, fleet),
    };
    return {
      state,
      source: 'current',
      migratedFromVersion: null,
      warnings,
    };
  }

  // Case 2: Future / unknown numeric version (> GAME_STATE_VERSION)
  if (typeof parsed.version === 'number' && parsed.version > GAME_STATE_VERSION) {
    warnings.push(`Version de sauvegarde plus récente (v${parsed.version}) adaptée en v${GAME_STATE_VERSION}.`);
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(parsed.fleet ?? parsed, options.fallbackShip, warnings);
    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(parsed.resources ?? parsed.cargo, false),
      sectors,
      progression: sanitizeProgression(parsed.progression ?? parsed, sectors),
      repairQueue: sanitizeRepairQueue(parsed.repairQueue, fleet),
    };
    return {
      state,
      source: 'current',
      migratedFromVersion: parsed.version,
      warnings,
    };
  }

  // Case 3: Legacy v4 (`aispaceslop_state_v4`) -> add empty repairQueue for v5
  if (parsed.version === 4) {
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(parsed.fleet, options.fallbackShip, warnings);
    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(parsed.resources, false),
      sectors,
      progression: sanitizeProgression(parsed.progression, sectors),
      repairQueue: [],
    };
    return {
      state,
      source: 'migrated_v4',
      migratedFromVersion: 4,
      warnings,
    };
  }

  // Case 4: Legacy v3 (`aispaceslop_state_v3`) -> add default subsystem states & empty repairQueue
  if (parsed.version === 3) {
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(parsed.fleet, options.fallbackShip, warnings);
    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(parsed.resources, false),
      sectors,
      progression: sanitizeProgression(parsed.progression, sectors),
      repairQueue: [],
    };
    return {
      state,
      source: 'migrated_v3',
      migratedFromVersion: 3,
      warnings,
    };
  }

  // Case 5: Legacy v2 (`aispaceslop_state_v2`) -> migrate fleet fields, subsystems & empty repairQueue
  if (parsed.version === 2) {
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(parsed.fleet, options.fallbackShip, warnings);
    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(parsed.resources, false),
      sectors,
      progression: sanitizeProgression(parsed.progression, sectors),
      repairQueue: [],
    };
    return {
      state,
      source: 'migrated_v2',
      migratedFromVersion: 2,
      warnings,
    };
  }

  // Case 6: Legacy v1 (`astraea_progression_v1` flat shape or `{ version: 1, ... }`)
  if (isLegacyV1Shape(parsed)) {
    const fleetSource = isRecord(parsed.fleet) ? parsed.fleet : parsed;
    const resourcesSource = isRecord(parsed.resources) ? parsed.resources : parsed.cargo;
    const progressionSource = isRecord(parsed.progression) ? parsed.progression : parsed;
    const sectors = sanitizeSectors(parsed.sectors);
    const fleet = sanitizeFleet(fleetSource, options.fallbackShip, warnings);

    const state: GameState = {
      version: GAME_STATE_VERSION,
      savedAt: clampInt(parsed.savedAt, 0, Number.MAX_SAFE_INTEGER, now),
      fleet,
      resources: sanitizeResources(resourcesSource, true),
      sectors,
      progression: sanitizeProgression(progressionSource, sectors),
      repairQueue: [],
    };
    return {
      state,
      source: 'migrated_v1',
      migratedFromVersion: 1,
      warnings,
    };
  }

  // Case 4: Legacy v0 (standalone custom ship blueprint `astraea_custom_ship_v1..v5`)
  if (isLegacyShipV0Shape(parsed)) {
    const bp = parseShipBlueprintObject(parsed, Boolean(options.isLegacyShipV1OrV2));
    if (bp) {
      return {
        state: createDefaultGameState(bp, now),
        source: 'migrated_v0_ship',
        migratedFromVersion: 0,
        warnings,
      };
    }
  }

  warnings.push('Sauvegarde non reconnue : état initial créé.');
  return {
    state: createDefaultGameState(options.fallbackShip, now),
    source: 'default',
    migratedFromVersion: null,
    warnings,
  };
}

// --- Storage read/write ---

function resolveStorage(storage?: StorageLike): StorageLike | null {
  if (storage) return storage;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // ignore inaccessible localStorage
  }
  return null;
}

function readLegacyShipFromStorage(
  store: StorageLike,
): { blueprint: CustomShipBlueprint; isLegacyV1OrV2: boolean } | null {
  for (let i = 0; i < LEGACY_SHIP_STORAGE_KEYS.length; i++) {
    const key = LEGACY_SHIP_STORAGE_KEYS[i];
    try {
      const raw = store.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      const isLegacyV1OrV2 = key === LEGACY_LOCAL_V2_KEY || key === LEGACY_LOCAL_V1_KEY;
      const bp = parseShipBlueprintObject(parsed, isLegacyV1OrV2);
      if (bp) {
        return { blueprint: bp, isLegacyV1OrV2 };
      }
    } catch {
      // try next legacy key
    }
  }
  return null;
}

export function saveGameState(
  state: GameState,
  storage?: StorageLike,
  now?: number,
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const serialized = serializeGameState(state, now ?? Date.now());
    store.setItem(GAME_STATE_STORAGE_KEY, JSON.stringify(serialized));
    return true;
  } catch {
    return false;
  }
}

export function loadGameStateWithMeta(
  storage?: StorageLike,
  options: LoadGameStateOptions = {},
): LoadGameStateResult {
  const store = resolveStorage(storage);
  const now = options.now ?? Date.now();
  const persistMigration = options.persistMigration ?? true;

  if (!store) {
    return {
      state: createDefaultGameState(undefined, now),
      source: 'default',
      migratedFromVersion: null,
      warnings: [],
    };
  }

  const warnings: string[] = [];

  // 1. Try current versioned save (`aispaceslop_state_v5`)
  try {
    const rawV5 = store.getItem(GAME_STATE_STORAGE_KEY);
    if (rawV5) {
      const res = migrateGameState(rawV5, { now });
      if (res.source !== 'default') {
        return res;
      }
      warnings.push(...res.warnings);
    }
  } catch {
    warnings.push('Lecture de la sauvegarde v5 impossible.');
  }

  // 2. Fallback: migrate legacy v4 unified save (`aispaceslop_state_v4`)
  try {
    const rawV4 = store.getItem(LEGACY_GAME_STATE_V4_KEY);
    if (rawV4) {
      const res = migrateGameState(rawV4, { now });
      if (res.source !== 'default') {
        res.warnings.unshift(...warnings);
        if (persistMigration) {
          saveGameState(res.state, store, now);
        }
        return res;
      }
      warnings.push(...res.warnings);
    }
  } catch {
    warnings.push('Lecture de l’ancienne sauvegarde v4 impossible.');
  }

  // 2. Fallback: migrate legacy v3 unified save (`aispaceslop_state_v3`)
  try {
    const rawV3 = store.getItem(LEGACY_GAME_STATE_V3_KEY);
    if (rawV3) {
      const res = migrateGameState(rawV3, { now });
      if (res.source !== 'default') {
        res.warnings.unshift(...warnings);
        if (persistMigration) {
          saveGameState(res.state, store, now);
        }
        return res;
      }
      warnings.push(...res.warnings);
    }
  } catch {
    warnings.push('Lecture de l’ancienne sauvegarde v3 impossible.');
  }

  // 3. Fallback: migrate legacy v2 unified save (`aispaceslop_state_v2`)
  try {
    const rawV2 = store.getItem(LEGACY_GAME_STATE_V2_KEY);
    if (rawV2) {
      const res = migrateGameState(rawV2, { now });
      if (res.source !== 'default') {
        res.warnings.unshift(...warnings);
        if (persistMigration) {
          saveGameState(res.state, store, now);
        }
        return res;
      }
      warnings.push(...res.warnings);
    }
  } catch {
    warnings.push('Lecture de l’ancienne sauvegarde v2 impossible.');
  }

  // 4. Fallback: migrate legacy v1 progression (`astraea_progression_v1`)
  const legacyShip = readLegacyShipFromStorage(store);
  try {
    const rawV1 = store.getItem(LEGACY_PROGRESSION_KEY);
    if (rawV1) {
      const res = migrateGameState(rawV1, {
        fallbackShip: legacyShip?.blueprint,
        now,
      });
      if (res.source !== 'default') {
        res.warnings.unshift(...warnings);
        if (persistMigration) {
          saveGameState(res.state, store, now);
        }
        return res;
      }
      warnings.push(...res.warnings);
    }
  } catch {
    warnings.push('Lecture de l’ancienne sauvegarde v1 impossible.');
  }

  // 3. Fallback: migrate legacy v0 ship-only save (`astraea_custom_ship_v1..v5`)
  if (legacyShip) {
    const state = createDefaultGameState(legacyShip.blueprint, now);
    if (persistMigration) {
      saveGameState(state, store, now);
    }
    return {
      state,
      source: 'migrated_v0_ship',
      migratedFromVersion: 0,
      warnings,
    };
  }

  // 4. Fresh default state
  return {
    state: createDefaultGameState(undefined, now),
    source: 'default',
    migratedFromVersion: null,
    warnings,
  };
}

export function loadGameState(storage?: StorageLike): GameState {
  return loadGameStateWithMeta(storage).state;
}

export function clearGameState(storage?: StorageLike): void {
  const store = resolveStorage(storage);
  if (!store || typeof store.removeItem !== 'function') return;
  try {
    store.removeItem(GAME_STATE_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
