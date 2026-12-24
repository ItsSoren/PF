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

import {
  cloneBlueprint,
  type CustomShipBlueprint,
  type CustomShipMetrics,
  createDefaultBlueprint,
  decodeShipCode,
  encodeShipCode,
  SHIP_PRESETS,
} from './shipBlueprint';

export type ResourceKey = 'titane' | 'silicium' | 'plasma' | 'quantique' | 'credits';
export type UpgradeKey = 'lasers' | 'missiles' | 'shields' | 'hull' | 'engines' | 'mining';

export interface ResourceCargo {
  titane: number;
  silicium: number;
  plasma: number;
  quantique: number;
  credits: number;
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
}

export interface FleetState {
  activeId: string;
  unlockedSlots: number; // 2..6 (first 2 free: Éole-X + 1 custom ship)
  ships: FleetShipEntry[];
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
  credits: {
    label: 'Crédits',
    short: 'Cr',
    color: '#34D399',
    source: 'Primes sur ennemis, croiseurs, points faibles et épaves',
    usage: 'Monnaie principale : paie chaque amélioration, les réparations et les baies de flotte.',
  },
};

export const RESOURCE_ORDER: ResourceKey[] = [
  'titane',
  'silicium',
  'plasma',
  'quantique',
  'credits',
];

export const MAX_FLEET_SLOTS = 6;
export const MAX_UPGRADE_LEVEL = 5;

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

const LOCAL_PROGRESSION_KEY = 'astraea_progression_v1';

export function createStarterCargo(): ResourceCargo {
  return {
    titane: 45,
    silicium: 25,
    plasma: 15,
    quantique: 1,
    credits: 180,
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

export function createDefaultFleet(initialBp?: CustomShipBlueprint): FleetState {
  const eoleBp = createDefaultBlueprint();
  const ships: FleetShipEntry[] = [
    {
      id: 'slot-eolex',
      name: 'Éole-X (Standard)',
      blueprint: eoleBp,
      code: '0',
    },
  ];
  let activeId = 'slot-eolex';

  if (initialBp && initialBp.mode === 'custom') {
    const customCopy = cloneBlueprint(initialBp);
    ships.push({
      id: 'slot-custom-1',
      name: customCopy.presetName || 'Prototype Alpha',
      blueprint: customCopy,
      code: encodeShipCode(customCopy),
    });
    activeId = 'slot-custom-1';
  } else {
    const starterCustom = cloneBlueprint(SHIP_PRESETS.catamaran);
    ships.push({
      id: 'slot-custom-1',
      name: 'Intercepteur Perso',
      blueprint: starterCustom,
      code: encodeShipCode(starterCustom),
    });
  }

  return {
    activeId,
    unlockedSlots: 2,
    ships,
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
    if (need > 0 && cargo[key] < need) return false;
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
  };
}

export function addResources(cargo: ResourceCargo, gain: Partial<ResourceCargo>): ResourceCargo {
  const cap = 9_999_999;
  return {
    titane: Math.min(cap, cargo.titane + Math.max(0, Math.round(gain.titane ?? 0))),
    silicium: Math.min(cap, cargo.silicium + Math.max(0, Math.round(gain.silicium ?? 0))),
    plasma: Math.min(cap, cargo.plasma + Math.max(0, Math.round(gain.plasma ?? 0))),
    quantique: Math.min(cap, cargo.quantique + Math.max(0, Math.round(gain.quantique ?? 0))),
    credits: Math.min(cap, cargo.credits + Math.max(0, Math.round(gain.credits ?? 0))),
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
  };
  const remaining: ResourceCargo = {
    titane: cargo.titane - lost.titane,
    silicium: cargo.silicium - lost.silicium,
    plasma: cargo.plasma - lost.plasma,
    quantique: cargo.quantique - lost.quantique,
    credits: cargo.credits - lost.credits,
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
        const name = String(s.name || bp.presetName || `Vaisseau ${i + 1}`).slice(0, 24);
        bp.presetName = name;
        ships.push({
          id: s.id.slice(0, 32),
          name,
          blueprint: bp,
          code: s.code,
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
      return {
        cargo,
        upgrades,
        kills: Math.max(0, Math.trunc(Number(parsed.kills ?? 0))),
        wrecksLooted: Math.max(0, Math.trunc(Number(parsed.wrecksLooted ?? 0))),
        asteroidsMined: Math.max(0, Math.trunc(Number(parsed.asteroidsMined ?? 0))),
        fleet: { activeId, unlockedSlots, ships },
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
