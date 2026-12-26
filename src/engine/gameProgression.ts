/**
 * Player progression, resource cargo, 6-branch ship upgrades, in-flight repair,
 * multi-ship fleet management, and compact local/Firestore serialization.
 *
 * Design rules:
 * - The 3D Hangar studio is 100% FREE to sculpt and customize ships.
 * - Farmed resources fund ship system upgrades (Lv 1..5), in-flight hull repair,
 *   and unlocking additional fleet hangar bays (slots 3..6; first 2 are free).
 * - Zero Math.random() anywhere.
 */

import type { ShipClassId } from './enemyShipGenerator';
import { createFullSubsystems, type ShipSubsystems } from './shipSubsystems';
import {
  cloneBlueprint,
  type CustomShipBlueprint,
  type CustomShipMetrics,
  createDefaultBlueprint,
  decodeShipCode,
  encodeShipCode,
  SHIP_PRESETS,
} from './shipBlueprint';

export type ResourceKey =
  | 'titane'
  | 'silicium'
  | 'plasma'
  | 'quantique'
  | 'metaux'
  | 'cristaux'
  | 'gaz'
  | 'alliages'
  | 'composants'
  | 'carburant'
  | 'credits';
export type UpgradeKey = 'lasers' | 'missiles' | 'shields' | 'hull' | 'engines' | 'mining';

export type FleetShipStatus = 'operational' | 'damaged' | 'wreck' | 'disabled_cruiser';
export type FleetShipRole = 'flagship' | 'escort' | 'screen' | 'support' | 'reserve';
export type FleetShipAssignment = 'flagship' | 'deployed' | 'docked';
export type FleetFormation = 'wedge' | 'echelon' | 'line' | 'dispersed';
export type FleetSpacing = 'close' | 'medium' | 'far';

export interface ResourceCargo {
  titane: number;
  silicium: number;
  plasma: number;
  quantique: number;
  credits: number;
  /** Raw extracted resources (Prompt 11). */
  metaux?: number;
  cristaux?: number;
  gaz?: number;
  /** Refined resources from the refinery (Prompt 11). */
  alliages?: number;
  composants?: number;
  carburant?: number;
}

export interface ShipUpgrades {
  lasers: number;   // 1..5
  missiles: number; // 1..5
  shields: number;  // 1..5
  hull: number;     // 1..5
  engines: number;  // 1..5
  mining: number;   // 1..5
}

export interface FleetShipEntry {
  id: string;
  name: string;
  blueprint: CustomShipBlueprint;
  code: string;
  shipClass: ShipClassId;
  status: FleetShipStatus;
  hullPct: number; // 0..100
  subsystems: ShipSubsystems;
  captainId: string | null;
  role: FleetShipRole;
  assignment: FleetShipAssignment;
}

export interface FleetState {
  activeId: string;
  unlockedSlots: number; // 2..MAX_FLEET_SLOTS (first 2 free)
  ships: FleetShipEntry[];
  formation: FleetFormation;
  spacing: FleetSpacing;
  purchaseCounter: number;
}

export interface PlayerProgressionState {
  cargo: ResourceCargo;
  upgrades: ShipUpgrades;
  kills: number;
  wrecksLooted: number;
  asteroidsMined: number;
  fleet: FleetState;
}

export interface ComputedShipStats {
  laserDamage: number;
  laserCooldown: number;
  laserHeatPerShot: number;
  laserCoolRate: number;
  laserSpeed: number;
  laserRange: number;
  missileDamage: number;
  missileMaxAmmo: number;
  missileReloadSec: number;
  missileLockSec: number;
  missileSpeed: number;
  maxShield: number;
  shieldRegenPerSec: number;
  shieldDelaySec: number;
  maxHull: number;
  hullDamageMult: number;
  thrustMult: number;
  accelMult: number;
  turnMult: number;
  miningPower: number;
  miningRange: number;
  tractorRange: number;
  deathCargoLossRate: number; // 0.30 at Lv1 down to 0.14 at Lv5
}

export interface UpgradeDefinition {
  key: UpgradeKey;
  title: string;
  summary: string;
  maxLevel: number;
  statLabel: (level: number) => string;
  costForLevel: (targetLevel: number) => Partial<ResourceCargo>;
}

export const RESOURCE_META: Record<
  ResourceKey,
  { label: string; short: string; color: string; source: string; usage: string }
> = {
  titane: {
    label: 'Titane',
    short: 'Ti',
    color: '#CBD5E1',
    source: 'Chasseurs, croiseurs ennemis et épaves dérivantes',
    usage: 'Renforce les lasers, la coque, la propulsion, l’aimant et les réparations.',
  },
  silicium: {
    label: 'Silicium',
    short: 'Si',
    color: '#38BDF8',
    source: 'Drones aériens, croiseurs et épaves',
    usage: 'Améliore les boucliers, les missiles, la coque et l’aimant de soute.',
  },
  plasma: {
    label: 'Cristal Plasma',
    short: 'Pl',
    color: '#F59E0B',
    source: 'Pirates, corvettes, croiseurs et points faibles détruits',
    usage: 'Alimente la puissance des lasers, des missiles et de la post-combustion.',
  },
  quantique: {
    label: 'Noyau Quantique',
    short: 'Nq',
    color: '#A78BFA',
    source: 'Points faibles de croiseurs, corvettes lourdes et épaves rares',
    usage: 'Requis pour les boucliers, missiles avancés et nouveaux emplacements de flotte.',
  },
  metaux: {
    label: 'Métaux bruts',
    short: 'Me',
    color: '#94A3B8',
    source: 'Extraction en secteur et dégâts infligés aux coques ennemies',
    usage: 'Transformés en alliages à la raffinerie.',
  },
  cristaux: {
    label: 'Cristaux bruts',
    short: 'Crx',
    color: '#67E8F9',
    source: 'Extraction en secteur et dégâts infligés aux boucliers ennemis',
    usage: 'Transformés en composants à la raffinerie.',
  },
  gaz: {
    label: 'Gaz bruts',
    short: 'Gaz',
    color: '#86EFAC',
    source: 'Extraction en secteur et épaves dérivantes',
    usage: 'Raffinés en carburant.',
  },
  alliages: {
    label: 'Alliages',
    short: 'All',
    color: '#E2E8F0',
    source: 'Raffinerie (métaux bruts) ou marché du secteur',
    usage: 'Réparations structurelles réelles et réserve avant combat.',
  },
  composants: {
    label: 'Composants',
    short: 'Cmp',
    color: '#60A5FA',
    source: 'Raffinerie (cristaux bruts) ou marché du secteur',
    usage: 'Réparations des systèmes, réacteurs et réserve avant combat.',
  },
  carburant: {
    label: 'Carburant',
    short: 'Crb',
    color: '#FBBF24',
    source: 'Raffinerie (gaz bruts) ou marché du secteur',
    usage: 'Extraction, réparations et réserve obligatoire avant d’engager un combat.',
  },
  credits: {
    label: 'Crédits',
    short: 'Cr',
    color: '#34D399',
    source: 'Primes sur dégâts infligés, épaves et ventes au marché',
    usage: 'Monnaie principale : achats au marché, raffinerie, réparations et flotte.',
  },
};

export const RESOURCE_ORDER: ResourceKey[] = [
  'metaux',
  'cristaux',
  'gaz',
  'alliages',
  'composants',
  'carburant',
  'titane',
  'silicium',
  'plasma',
  'quantique',
  'credits',
];

export const MAX_FLEET_SLOTS = 8;
export const MAX_UPGRADE_LEVEL = 5;

export function inferShipClassFromBlueprint(bp: CustomShipBlueprint): ShipClassId {
  if (bp.isCarrier) return 'cruiser';
  const scale = Number.isFinite(bp.scale) ? bp.scale : 1.0;
  if (scale >= 9.6) return 'destroyer';
  if (scale >= 6.4) return 'cruiser';
  if (scale >= 3.0) return 'frigate';
  if (scale >= 1.75) return 'corvette';
  return 'fighter';
}

export const UPGRADE_DEFS: UpgradeDefinition[] = [
  {
    key: 'lasers',
    title: 'Canons Laser Jumelés',
    summary: 'Augmente les dégâts, la cadence et le refroidissement des canons.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `${Math.round(18 + (lv - 1) * 7)} dég · ${(5.4 + (lv - 1) * 0.9).toFixed(1)} t/s`,
    costForLevel: (lv) => ({
      titane: 25 * lv,
      plasma: 12 * lv,
      credits: 120 * lv,
    }),
  },
  {
    key: 'missiles',
    title: 'Système de Missiles',
    summary: 'Verrouillage plus rapide, salve étendue et ogives renforcées.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `${6 + (lv - 1) * 2} missiles · ${Math.round(78 + (lv - 1) * 28)} dég`,
    costForLevel: (lv) => ({
      silicium: 20 * lv,
      plasma: 15 * lv,
      quantique: lv >= 3 ? lv - 1 : 0,
      credits: 140 * lv,
    }),
  },
  {
    key: 'shields',
    title: 'Bouclier Énergétique',
    summary: 'Capacité absorbée accrue et recharge plus rapide après impact.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `${120 + (lv - 1) * 45} MJ · +${14 + (lv - 1) * 5}/s`,
    costForLevel: (lv) => ({
      silicium: 28 * lv,
      quantique: Math.max(1, lv - 1),
      credits: 150 * lv,
    }),
  },
  {
    key: 'hull',
    title: 'Blindage de Coque',
    summary: 'Renforce la structure contre les impacts lourds et l’atmosphère.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `${140 + (lv - 1) * 55} PV · -${(lv - 1) * 7}% dégâts`,
    costForLevel: (lv) => ({
      titane: 36 * lv,
      silicium: 12 * lv,
      credits: 110 * lv,
    }),
  },
  {
    key: 'engines',
    title: 'Propulsion & Post-Combustion',
    summary: 'Accroît la poussée de combat, l’agilité aérienne et le virage.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `+${(lv - 1) * 14}% poussée · +${(lv - 1) * 10}% agilité`,
    costForLevel: (lv) => ({
      titane: 22 * lv,
      plasma: 18 * lv,
      quantique: lv >= 4 ? lv - 2 : 0,
      credits: 130 * lv,
    }),
  },
  {
    key: 'mining',
    title: 'Aimant de Récupération & Soute',
    summary: 'Portée d’attraction accrue pour les conteneurs et soute mieux protégée.',
    maxLevel: MAX_UPGRADE_LEVEL,
    statLabel: (lv) => `${340 + (lv - 1) * 90} m aimant · -${Math.round((0.30 - Math.max(0.14, 0.30 - (lv - 1) * 0.04)) * 100)}% perte`,
    costForLevel: (lv) => ({
      titane: 20 * lv,
      silicium: 24 * lv,
      credits: 100 * lv,
    }),
  },
];

export const LOCAL_PROGRESSION_KEY = 'astraea_progression_v1';

export function createStarterCargo(): ResourceCargo {
  return {
    titane: 45,
    silicium: 25,
    plasma: 15,
    quantique: 1,
    credits: 180,
    metaux: 36,
    cristaux: 24,
    gaz: 28,
    alliages: 22,
    composants: 16,
    carburant: 65,
  };
}

export function createStarterUpgrades(): ShipUpgrades {
  return {
    lasers: 1,
    missiles: 1,
    shields: 1,
    hull: 1,
    engines: 1,
    mining: 1,
  };
}

export const DEFAULT_UPGRADES: ShipUpgrades = createStarterUpgrades();

export function restoredShipName(name: unknown, bp: CustomShipBlueprint) {
  const clean = String(name ?? '').trim();
  return /^Éole-X(?: \(Standard\))?$/i.test(clean) || !clean ? bp.presetName : clean.slice(0,24);
}

export function createDefaultFleet(initialBp?: CustomShipBlueprint): FleetState {
  const starter = createDefaultBlueprint();
  const hasCustomInitial = Boolean(initialBp && initialBp.mode === 'custom');
  const activeId = hasCustomInitial ? 'slot-custom-1' : 'slot-starter';

  const ships: FleetShipEntry[] = [
    {
      id: 'slot-starter',
      name: starter.presetName,
      blueprint: starter,
      code: encodeShipCode(starter),
      shipClass: 'fighter',
      status: 'operational',
      hullPct: 100,
      subsystems: createFullSubsystems(),
      captainId: activeId === 'slot-starter' ? null : 'cap-vey',
      role: activeId === 'slot-starter' ? 'flagship' : 'escort',
      assignment: activeId === 'slot-starter' ? 'flagship' : 'deployed',
    },
  ];

  if (hasCustomInitial && initialBp) {
    const customCopy = cloneBlueprint(initialBp);
    ships.push({
      id: 'slot-custom-1',
      name: customCopy.presetName || 'Prototype Alpha',
      blueprint: customCopy,
      code: encodeShipCode(customCopy),
      shipClass: inferShipClassFromBlueprint(customCopy),
      status: 'operational',
      hullPct: 100,
      subsystems: createFullSubsystems(),
      captainId: null,
      role: 'flagship',
      assignment: 'flagship',
    });
  } else {
    const starterCustom = cloneBlueprint(SHIP_PRESETS.catamaran);
    ships.push({
      id: 'slot-custom-1',
      name: starterCustom.presetName,
      blueprint: starterCustom,
      code: encodeShipCode(starterCustom),
      shipClass: inferShipClassFromBlueprint(starterCustom),
      status: 'operational',
      hullPct: 100,
      subsystems: createFullSubsystems(),
      captainId: 'cap-vey',
      role: 'escort',
      assignment: 'deployed',
    });
  }

  return {
    activeId,
    unlockedSlots: 2,
    ships,
    formation: 'wedge',
    spacing: 'medium',
    purchaseCounter: 0,
  };
}

export function createDefaultProgression(initialBp?: CustomShipBlueprint): PlayerProgressionState {
  return {
    cargo: createStarterCargo(),
    upgrades: createStarterUpgrades(),
    kills: 0,
    wrecksLooted: 0,
    asteroidsMined: 0,
    fleet: createDefaultFleet(initialBp),
  };
}

export function computeShipStats(
  upgrades: ShipUpgrades,
  metrics?: CustomShipMetrics,
): ComputedShipStats {
  const l = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.lasers));
  const m = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.missiles));
  const s = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.shields));
  const h = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.hull));
  const e = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.engines));
  const g = Math.max(1, Math.min(MAX_UPGRADE_LEVEL, upgrades.mining));

  // Real physical flight characteristics derived from ship shape, volume, inertia & size
  const speedMult = metrics ? metrics.topSpeedMult : 1;
  const accelMult = metrics ? metrics.accelMult : 1;
  const agilityBonus = metrics ? metrics.maneuverMult : 1;
  const hullMassBonus = metrics ? metrics.hullArmorMult : 1;
  const shieldMassBonus = metrics ? metrics.shieldCapacityMult : 1;
  const missileBonus = metrics ? Math.max(0, Math.min(4, metrics.missileSlots - 2)) : 0;
  // Heavier capital ships carry larger capacitors -> longer shield recharge delay & higher broadside heat
  const heavyFactor = metrics ? Math.max(0, Math.min(1, Math.log1p(Math.max(0, metrics.scale - 1.5)) / Math.log1p(23.5))) : 0;
  const capitalHeatMult = 1 + heavyFactor * 0.32;
  const capitalShieldDelayBonus = heavyFactor * 1.45;

  return {
    laserDamage: 18 + (l - 1) * 7,
    laserCooldown: (1 / (5.4 + (l - 1) * 0.9)) * (1 + heavyFactor * 0.14),
    laserHeatPerShot: Math.max(0.032, 0.068 - (l - 1) * 0.0085) * capitalHeatMult,
    laserCoolRate: (0.28 + (l - 1) * 0.055) * (1 - heavyFactor * 0.12),
    laserSpeed: 1050 + (l - 1) * 90,
    laserRange: 1750 + (l - 1) * 180,
    missileDamage: 78 + (m - 1) * 28,
    missileMaxAmmo: 6 + (m - 1) * 2 + missileBonus,
    missileReloadSec: Math.max(4.5, 9.0 - (m - 1) * 1.1) * (1 + heavyFactor * 0.22),
    missileLockSec: Math.max(0.52, 1.15 - (m - 1) * 0.15),
    missileSpeed: 420 + (m - 1) * 45,
    maxShield: Math.round((120 + (s - 1) * 45) * shieldMassBonus),
    shieldRegenPerSec: (14 + (s - 1) * 5.2) * (1 + heavyFactor * 0.25),
    shieldDelaySec: Math.max(2.1, 3.8 - (s - 1) * 0.4) + capitalShieldDelayBonus,
    maxHull: Math.round((140 + (h - 1) * 55) * hullMassBonus),
    hullDamageMult: Math.max(0.7, 1 - (h - 1) * 0.07),
    thrustMult: (1 + (e - 1) * 0.14) * speedMult,
    turnMult: (1 + (e - 1) * 0.1) * agilityBonus,
    miningPower: 1 + (g - 1) * 0.35,
    miningRange: 340 + (g - 1) * 90,
    tractorRange: 440 + (g - 1) * 110,
    deathCargoLossRate: Math.max(0.14, 0.30 - (g - 1) * 0.04),
    accelMult: (1 + (e - 1) * 0.14) * accelMult,
  };
}

export function canAfford(cargo: ResourceCargo, cost: Partial<ResourceCargo>): boolean {
  for (const key of RESOURCE_ORDER) {
    const need = cost[key] ?? 0;
    if (need > 0 && (cargo[key] ?? 0) < need) return false;
  }
  return true;
}

export function spendResources(cargo: ResourceCargo, cost: Partial<ResourceCargo>): ResourceCargo {
  return {
    titane: Math.max(0, cargo.titane - (cost.titane ?? 0)),
    silicium: Math.max(0, cargo.silicium - (cost.silicium ?? 0)),
    plasma: Math.max(0, cargo.plasma - (cost.plasma ?? 0)),
    quantique: Math.max(0, cargo.quantique - (cost.quantique ?? 0)),
    credits: Math.max(0, cargo.credits - (cost.credits ?? 0)),
    metaux: Math.max(0, (cargo.metaux ?? 0) - (cost.metaux ?? 0)),
    cristaux: Math.max(0, (cargo.cristaux ?? 0) - (cost.cristaux ?? 0)),
    gaz: Math.max(0, (cargo.gaz ?? 0) - (cost.gaz ?? 0)),
    alliages: Math.max(0, (cargo.alliages ?? 0) - (cost.alliages ?? 0)),
    composants: Math.max(0, (cargo.composants ?? 0) - (cost.composants ?? 0)),
    carburant: Math.max(0, (cargo.carburant ?? 0) - (cost.carburant ?? 0)),
  };
}

export function addResources(cargo: ResourceCargo, gain: Partial<ResourceCargo>): ResourceCargo {
  const cap = 9_999_999;
  const add = (a: number | undefined, b: number | undefined) =>
    Math.min(cap, Math.max(0, Math.round(a ?? 0)) + Math.max(0, Math.round(b ?? 0)));
  return {
    titane: add(cargo.titane, gain.titane),
    silicium: add(cargo.silicium, gain.silicium),
    plasma: add(cargo.plasma, gain.plasma),
    quantique: add(cargo.quantique, gain.quantique),
    credits: add(cargo.credits, gain.credits),
    metaux: add(cargo.metaux, gain.metaux),
    cristaux: add(cargo.cristaux, gain.cristaux),
    gaz: add(cargo.gaz, gain.gaz),
    alliages: add(cargo.alliages, gain.alliages),
    composants: add(cargo.composants, gain.composants),
    carburant: add(cargo.carburant, gain.carburant),
  };
}

export function getRepairCost(missingHullRatio: number): Partial<ResourceCargo> {
  const ratio = Math.max(0, Math.min(1, missingHullRatio));
  if (ratio <= 0.01) return {};
  return {
    titane: Math.max(4, Math.ceil(ratio * 24)),
    credits: Math.max(15, Math.ceil(ratio * 60)),
  };
}

export function getFleetSlotUnlockCost(nextSlotNumber: number): Partial<ResourceCargo> {
  // Slots 3..6
  const tier = Math.max(1, nextSlotNumber - 2);
  return {
    titane: 60 * tier,
    silicium: 40 * tier,
    quantique: tier,
    credits: 280 * tier,
  };
}

export function applyDeathCargoPenalty(
  cargo: ResourceCargo,
  lossRate: number,
): { remaining: ResourceCargo; lost: ResourceCargo } {
  const rate = Math.max(0.05, Math.min(0.45, lossRate));
  const lost: ResourceCargo = {
    titane: Math.floor(cargo.titane * rate),
    silicium: Math.floor(cargo.silicium * rate),
    plasma: Math.floor(cargo.plasma * rate),
    quantique: Math.floor(cargo.quantique * rate),
    credits: Math.floor(cargo.credits * rate * 0.5),
    metaux: Math.floor((cargo.metaux ?? 0) * rate),
    cristaux: Math.floor((cargo.cristaux ?? 0) * rate),
    gaz: Math.floor((cargo.gaz ?? 0) * rate),
    alliages: Math.floor((cargo.alliages ?? 0) * rate),
    composants: Math.floor((cargo.composants ?? 0) * rate),
    carburant: Math.floor((cargo.carburant ?? 0) * rate),
  };
  const remaining: ResourceCargo = {
    titane: cargo.titane - lost.titane,
    silicium: cargo.silicium - lost.silicium,
    plasma: cargo.plasma - lost.plasma,
    quantique: cargo.quantique - lost.quantique,
    credits: cargo.credits - lost.credits,
    metaux: (cargo.metaux ?? 0) - (lost.metaux ?? 0),
    cristaux: (cargo.cristaux ?? 0) - (lost.cristaux ?? 0),
    gaz: (cargo.gaz ?? 0) - (lost.gaz ?? 0),
    alliages: (cargo.alliages ?? 0) - (lost.alliages ?? 0),
    composants: (cargo.composants ?? 0) - (lost.composants ?? 0),
    carburant: (cargo.carburant ?? 0) - (lost.carburant ?? 0),
  };
  return { remaining, lost };
}

export function formatLootSummary(gain: Partial<ResourceCargo>): string {
  const parts: string[] = [];
  for (const k of RESOURCE_ORDER) {
    const v = Math.round(gain[k] ?? 0);
    if (v > 0) parts.push(`+${v} ${RESOURCE_META[k].label}`);
  }
  return parts.join(' · ');
}

// --- Compact Firestore-safe string encoding (tiny payload, strict regex match) ---

export const CARGO_CODE_REGEX = /^[0-9]{1,7}(,[0-9]{1,7}){4}$/;
export const UPGRADES_CODE_REGEX = /^[1-5](,[1-5]){5}$/;

export function encodeCargoCode(cargo: ResourceCargo): string {
  const clamp = (n: number) => Math.max(0, Math.min(9_999_999, Math.trunc(n)));
  return [
    clamp(cargo.titane),
    clamp(cargo.silicium),
    clamp(cargo.plasma),
    clamp(cargo.quantique),
    clamp(cargo.credits),
  ].join(',');
}

export function decodeCargoCode(code: string | null | undefined): ResourceCargo | null {
  if (!code || !CARGO_CODE_REGEX.test(code)) return null;
  const parts = code.split(',').map((s) => Number(s));
  if (parts.length !== 5 || parts.some((n) => !Number.isFinite(n))) return null;
  return {
    titane: parts[0],
    silicium: parts[1],
    plasma: parts[2],
    quantique: parts[3],
    credits: parts[4],
  };
}

export function encodeUpgradesCode(u: ShipUpgrades): string {
  const clamp = (n: number) => Math.max(1, Math.min(MAX_UPGRADE_LEVEL, Math.trunc(n)));
  return [
    clamp(u.lasers),
    clamp(u.missiles),
    clamp(u.shields),
    clamp(u.hull),
    clamp(u.engines),
    clamp(u.mining),
  ].join(',');
}

export function decodeUpgradesCode(code: string | null | undefined): ShipUpgrades | null {
  if (!code || !UPGRADES_CODE_REGEX.test(code)) return null;
  const parts = code.split(',').map((s) => Number(s));
  if (parts.length !== 6 || parts.some((n) => !Number.isFinite(n))) return null;
  return {
    lasers: parts[0],
    missiles: parts[1],
    shields: parts[2],
    hull: parts[3],
    engines: parts[4],
    mining: parts[5],
  };
}

// --- Local persistence ---

interface StoredProgression {
  cargo: ResourceCargo;
  upgrades: ShipUpgrades;
  kills: number;
  wrecksLooted: number;
  asteroidsMined: number;
  activeId: string;
  unlockedSlots: number;
  ships: Array<{ id: string; name: string; code: string }>;
}

export function loadLocalProgression(initialBp?: CustomShipBlueprint): PlayerProgressionState {
  try {
    const raw = localStorage.getItem(LOCAL_PROGRESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredProgression>;
      const cargo = {
        ...createStarterCargo(),
        ...(parsed.cargo ?? {}),
      };
      const upgrades = {
        ...createStarterUpgrades(),
        ...(parsed.upgrades ?? {}),
      };
      const unlockedSlots = Math.max(
        2,
        Math.min(MAX_FLEET_SLOTS, Math.trunc(Number(parsed.unlockedSlots ?? 2))),
      );
      const rawShips = Array.isArray(parsed.ships) ? parsed.ships : [];
      const ships: FleetShipEntry[] = [];
      for (let i = 0; i < Math.min(MAX_FLEET_SLOTS, rawShips.length); i++) {
        const s = rawShips[i];
        if (!s || typeof s.id !== 'string' || typeof s.code !== 'string') continue;
        const bp = decodeShipCode(s.code);
        const name = restoredShipName(s.name,bp);
        bp.presetName = name;
        ships.push({
          id: s.id.slice(0, 32),
          name,
          blueprint: bp,
          code: encodeShipCode(bp),
          shipClass: inferShipClassFromBlueprint(bp),
          status: 'operational',
          hullPct: 100,
          subsystems: createFullSubsystems(),
          captainId: null,
          role: 'reserve',
          assignment: 'docked',
        });
      }
      if (ships.length === 0) {
        return {
          cargo,
          upgrades,
          kills: Math.max(0, Math.trunc(Number(parsed.kills ?? 0))),
          wrecksLooted: Math.max(0, Math.trunc(Number(parsed.wrecksLooted ?? 0))),
          asteroidsMined: Math.max(0, Math.trunc(Number(parsed.asteroidsMined ?? 0))),
          fleet: createDefaultFleet(initialBp),
        };
      }
      const activeId = ships.some((s) => s.id === parsed.activeId) ? String(parsed.activeId) : ships[0].id;
      const normalizedShips = ships.map((s) =>
        s.id === activeId ? { ...s, role: 'flagship' as const, assignment: 'flagship' as const, captainId: null } : s,
      );
      return {
        cargo,
        upgrades,
        kills: Math.max(0, Math.trunc(Number(parsed.kills ?? 0))),
        wrecksLooted: Math.max(0, Math.trunc(Number(parsed.wrecksLooted ?? 0))),
        asteroidsMined: Math.max(0, Math.trunc(Number(parsed.asteroidsMined ?? 0))),
        fleet: {
          activeId,
          unlockedSlots,
          ships: normalizedShips,
          formation: 'wedge',
          spacing: 'medium',
          purchaseCounter: 0,
        },
      };
    }
  } catch {
    // ignore storage errors
  }
  return createDefaultProgression(initialBp);
}

export function saveLocalProgression(state: PlayerProgressionState): void {
  try {
    const payload: StoredProgression = {
      cargo: state.cargo,
      upgrades: state.upgrades,
      kills: state.kills,
      wrecksLooted: state.wrecksLooted,
      asteroidsMined: state.asteroidsMined,
      activeId: state.fleet.activeId,
      unlockedSlots: state.fleet.unlockedSlots,
      ships: state.fleet.ships.map((s) => ({
        id: s.id,
        name: s.name.slice(0, 24),
        code: s.code,
      })),
    };
    localStorage.setItem(LOCAL_PROGRESSION_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function getActiveFleetShip(fleet: FleetState): FleetShipEntry {
  return fleet.ships.find((s) => s.id === fleet.activeId) ?? fleet.ships[0];
}

// ============================================================================
// Prompt 20 — Plans, niveaux de flotte, XP des capitaines, alerte & parcours 30 min
// ============================================================================

export interface ShipBlueprintPlan {
  id: string;
  shipClass: ShipClassId;
  title: string;
  description: string;
  requiredFleetLevel: number;
  requiredKills: number;
  requiredWrecks: number;
  requiredDiscovered: number;
  cost: Partial<ResourceCargo>;
}

export const SHIP_BLUEPRINT_PLANS: readonly ShipBlueprintPlan[] = [
  {
    id: 'plan_corvette',
    shipClass: 'corvette',
    title: 'Plan Corvette d’escorte',
    description: 'Coque rapide et blindée capable d’encaisser les patrouilles disputées.',
    requiredFleetLevel: 1,
    requiredKills: 1,
    requiredWrecks: 0,
    requiredDiscovered: 1,
    cost: { metaux: 25, composants: 10, credits: 140 },
  },
  {
    id: 'plan_bomber',
    shipClass: 'bomber',
    title: 'Plan Bombardier lourd',
    description: 'Châssis torpilleur redoutable contre les cuirassés et bastions.',
    requiredFleetLevel: 2,
    requiredKills: 4,
    requiredWrecks: 1,
    requiredDiscovered: 1,
    cost: { alliages: 40, composants: 24, credits: 320 },
  },
  {
    id: 'plan_frigate',
    shipClass: 'frigate',
    title: 'Plan Frégate d’escorte',
    description: 'Protection anti-chasseurs et couverture de ligne autour des vaisseaux lourds.',
    requiredFleetLevel: 3,
    requiredKills: 8,
    requiredWrecks: 2,
    requiredDiscovered: 2,
    cost: { alliages: 90, composants: 55, credits: 680 },
  },
  {
    id: 'plan_cruiser',
    shipClass: 'cruiser',
    title: 'Plan Croiseur rebelle',
    description: 'Vaisseau amiral à hangars avec atelier de réparation embarqué.',
    requiredFleetLevel: 4,
    requiredKills: 12,
    requiredWrecks: 3,
    requiredDiscovered: 3,
    cost: { alliages: 180, composants: 110, quantique: 4, credits: 1500 },
  },
  {
    id: 'plan_carrier',
    shipClass: 'carrier',
    title: 'Plan Porte-vaisseaux',
    description: 'Plateforme d’appui déployant bombardiers et escadrilles complètes.',
    requiredFleetLevel: 6,
    requiredKills: 22,
    requiredWrecks: 5,
    requiredDiscovered: 5,
    cost: { alliages: 280, composants: 170, quantique: 8, credits: 2800 },
  },
  {
    id: 'plan_dreadnought',
    shipClass: 'dreadnought',
    title: 'Plan Cuirassé de rupture',
    description: 'Pièce maîtresse blindée capable de briser une flotte ennemie.',
    requiredFleetLevel: 8,
    requiredKills: 35,
    requiredWrecks: 8,
    requiredDiscovered: 6,
    cost: { alliages: 420, composants: 250, quantique: 14, credits: 4200 },
  },
];

export interface FleetLevelSummary {
  level: number;
  xp: number;
  currentLevelFloorXp: number;
  nextLevelXp: number;
  progressPct: number;
  title: string;
}

const FLEET_LEVEL_TITLES = [
  'Cellule rebelle',
  'Patrouille libre',
  'Escadrille agile',
  'Flottille de rupture',
  'Division d’assaut',
  'Escadre tactique',
  'Force expéditionnaire',
  'Armada rebelle',
] as const;

export function computeFleetLevel(input: {
  kills: number;
  wrecksLooted: number;
  asteroidsMined: number;
  discoveredSystems: number;
  totalCaptainXp?: number;
}): FleetLevelSummary {
  const xp = Math.max(
    0,
    Math.round(
      input.kills * 120 +
        input.wrecksLooted * 85 +
        input.asteroidsMined * 28 +
        input.discoveredSystems * 110 +
        (input.totalCaptainXp ?? 0) * 0.25,
    ),
  );
  // Smooth curve so ~30 min of play comfortably reaches level 4–5 (first cruiser!)
  let level = 1;
  let floorXp = 0;
  let stepCost = 220;
  while (level < 20 && xp >= floorXp + stepCost) {
    floorXp += stepCost;
    level += 1;
    stepCost = Math.round(stepCost * 1.38);
  }
  const nextLevelXp = floorXp + stepCost;
  const progressPct =
    level >= 20
      ? 100
      : Math.max(0, Math.min(100, Math.round(((xp - floorXp) / Math.max(1, stepCost)) * 100)));
  const titleIdx = Math.min(FLEET_LEVEL_TITLES.length - 1, Math.floor((level - 1) / 2));
  return {
    level,
    xp,
    currentLevelFloorXp: floorXp,
    nextLevelXp,
    progressPct,
    title: FLEET_LEVEL_TITLES[titleIdx],
  };
}

export interface CaptainRankSummary {
  captainId: string;
  xp: number;
  level: number;
  rankLabel: string;
  nextLevelXp: number;
  progressPct: number;
  bonusMult: number; // 1.00 .. 1.36
}

export function getCaptainRank(captainId: string, rawXp: number): CaptainRankSummary {
  const xp = Math.max(0, Math.round(rawXp));
  let level = 1;
  let floor = 0;
  let step = 100;
  while (level < 10 && xp >= floor + step) {
    floor += step;
    level += 1;
    step = Math.round(step * 1.32);
  }
  const rankLabel =
    level >= 8
      ? 'As rebelle'
      : level >= 6
        ? 'Commandant'
        : level >= 4
          ? 'Vétéran'
          : level >= 2
            ? 'Confirmé'
            : 'Recrue';
  return {
    captainId,
    xp,
    level,
    rankLabel,
    nextLevelXp: floor + step,
    progressPct:
      level >= 10
        ? 100
        : Math.max(0, Math.min(100, Math.round(((xp - floor) / Math.max(1, step)) * 100))),
    bonusMult: Number((1 + (level - 1) * 0.04).toFixed(2)),
  };
}

export function awardCaptainXp(
  captainXp: Record<string, number> | undefined,
  captainIds: string[],
  amount: number,
): Record<string, number> {
  const next: Record<string, number> = { ...(captainXp ?? {}) };
  const gain = Math.max(0, Math.round(amount));
  if (gain <= 0) return next;
  for (const id of captainIds) {
    if (!id) continue;
    next[id] = Math.min(999_999, Math.max(0, (next[id] ?? 0) + gain));
  }
  return next;
}

export type EnemyAlertTier = 'low' | 'watch' | 'hunted' | 'manhunt';

export interface EnemyAlertSummary {
  value: number; // 0..100
  tier: EnemyAlertTier;
  label: string;
  encounterPressureMult: number;
  ambushChanceBonus: number;
}

export function getEnemyAlertSummary(rawAlert: number): EnemyAlertSummary {
  const value = Math.max(0, Math.min(100, Math.round(rawAlert)));
  if (value >= 75) {
    return {
      value,
      tier: 'manhunt',
      label: 'Traque active',
      encounterPressureMult: 1.45,
      ambushChanceBonus: 0.25,
    };
  }
  if (value >= 50) {
    return {
      value,
      tier: 'hunted',
      label: 'Chasse engagée',
      encounterPressureMult: 1.25,
      ambushChanceBonus: 0.15,
    };
  }
  if (value >= 25) {
    return {
      value,
      tier: 'watch',
      label: 'Vigilance accrue',
      encounterPressureMult: 1.1,
      ambushChanceBonus: 0.08,
    };
  }
  return {
    value,
    tier: 'low',
    label: 'Faible',
    encounterPressureMult: 1.0,
    ambushChanceBonus: 0,
  };
}

export function shiftEnemyAlert(current: number, delta: number): number {
  return Math.max(0, Math.min(100, Math.round((current || 0) + delta)));
}

export function canUnlockPlan(
  plan: ShipBlueprintPlan,
  ctx: {
    cargo: ResourceCargo;
    fleetLevel: number;
    kills: number;
    wrecksLooted: number;
    discoveredSystems: number;
    unlockedPlans: string[];
  },
): { ok: boolean; reason?: string } {
  if (ctx.unlockedPlans.includes(plan.id)) {
    return { ok: false, reason: 'Plan déjà débloqué' };
  }
  if (ctx.fleetLevel < plan.requiredFleetLevel) {
    return { ok: false, reason: `Niveau de flotte ${plan.requiredFleetLevel} requis` };
  }
  if (ctx.kills < plan.requiredKills) {
    return { ok: false, reason: `${plan.requiredKills} victoires requises` };
  }
  if (ctx.wrecksLooted < plan.requiredWrecks) {
    return { ok: false, reason: `${plan.requiredWrecks} épaves pillées requises` };
  }
  if (ctx.discoveredSystems < plan.requiredDiscovered) {
    return { ok: false, reason: `${plan.requiredDiscovered} systèmes découverts requis` };
  }
  if (!canAfford(ctx.cargo, plan.cost)) {
    return { ok: false, reason: 'Ressources insuffisantes' };
  }
  return { ok: true };
}

export interface CampaignStepProgress {
  id: string;
  timeWindow: string; // e.g. "0–5 min"
  title: string;
  goal: string;
  current: number;
  target: number;
  done: boolean;
  progressPct: number;
}

export interface CampaignRoadmapSummary {
  steps: CampaignStepProgress[];
  currentStepIndex: number;
  completedCount: number;
  overallPct: number;
  cruiserUnlocked: boolean;
}

/**
 * 30-minute guided progression from starter fighter/corvette to the first rebel cruiser.
 */
export function evaluateCampaignRoadmap(input: {
  fleetLevel: number;
  kills: number;
  wrecksLooted: number;
  asteroidsMined: number;
  discoveredSystems: number;
  ownedClasses: ShipClassId[];
  unlockedPlans: string[];
  resources: ResourceCargo;
}): CampaignRoadmapSummary {
  const hasCorvette = input.ownedClasses.includes('corvette') || input.unlockedPlans.includes('plan_corvette');
  const hasCruiser = input.ownedClasses.includes('cruiser');
  const refinedTotal =
    (input.resources.alliages ?? 0) +
    (input.resources.composants ?? 0) +
    (input.resources.carburant ?? 0);

  const rawSteps: Array<{ id: string; timeWindow: string; title: string; goal: string; current: number; target: number }> = [
    {
      id: 'step-1-sector',
      timeWindow: '0–5 min',
      title: 'Première sortie en secteur sûr',
      goal: 'Extraire des ressources et remporter une première victoire',
      current: Math.min(2, (input.asteroidsMined >= 1 ? 1 : 0) + (input.kills >= 1 ? 1 : 0)),
      target: 2,
    },
    {
      id: 'step-2-corvette',
      timeWindow: '5–10 min',
      title: 'Débloquer la corvette',
      goal: 'Acquérir le plan ou une corvette d’escorte',
      current: hasCorvette ? 1 : 0,
      target: 1,
    },
    {
      id: 'step-3-contested',
      timeWindow: '10–15 min',
      title: 'Opérations en secteur disputé',
      goal: 'Découvrir 2 systèmes et piller 2 épaves',
      current: Math.min(2, input.discoveredSystems >= 2 ? 1 : 0) + Math.min(1, input.wrecksLooted >= 2 ? 1 : 0),
      target: 2,
    },
    {
      id: 'step-4-refinery',
      timeWindow: '15–20 min',
      title: 'Chaîne logistique & flotte niv. 3',
      goal: 'Stocker 120 ressources transformées et atteindre le niv. 3',
      current: Math.min(1, refinedTotal >= 120 ? 1 : 0) + Math.min(1, input.fleetLevel >= 3 ? 1 : 0),
      target: 2,
    },
    {
      id: 'step-5-quantum',
      timeWindow: '20–25 min',
      title: 'Chasse aux noyaux quantiques',
      goal: 'Atteindre 4 noyaux quantiques et 10 victoires',
      current: Math.min(1, input.resources.quantique >= 4 ? 1 : 0) + Math.min(1, input.kills >= 10 ? 1 : 0),
      target: 2,
    },
    {
      id: 'step-6-cruiser',
      timeWindow: '25–30 min',
      title: 'Premier croiseur rebelle',
      goal: 'Assembler ou déployer votre premier croiseur',
      current: hasCruiser ? 1 : input.unlockedPlans.includes('plan_cruiser') ? 0.6 : 0,
      target: 1,
    },
  ];

  const steps: CampaignStepProgress[] = rawSteps.map((s) => {
    const done = s.current >= s.target;
    return {
      ...s,
      done,
      progressPct: Math.max(0, Math.min(100, Math.round((s.current / Math.max(1, s.target)) * 100))),
    };
  });

  const completedCount = steps.filter((s) => s.done).length;
  const firstIncomplete = steps.findIndex((s) => !s.done);
  const currentStepIndex = firstIncomplete === -1 ? steps.length - 1 : firstIncomplete;
  const overallPct = Math.round(steps.reduce((acc, s) => acc + s.progressPct, 0) / steps.length);

  return {
    steps,
    currentStepIndex,
    completedCount,
    overallPct,
    cruiserUnlocked: hasCruiser || input.unlockedPlans.includes('plan_cruiser'),
  };
}

