/**
 * Single centralized economy configuration & pure domain logic for AISPACESLOP.
 *
 * Contains ALL tuning values in one place (Prompts 11 & 12):
 * - Raw resources: métaux (metaux), cristaux (cristaux), gaz (gaz)
 * - Refined resources: alliages (alliages), composants (composants), carburant (carburant)
 * - Storage capacity & overflow handling
 * - Extraction yields (deterministic by sector seed & mining level)
 * - Refinery transformation recipes (raw -> refined)
 * - Damage-based loot rates (dealing damage immediately pays out)
 * - Real subsystem repair costs (consuming refined alliages, composants, carburant & credits)
 * - Sector market pricing (deterministic per sector with buy/sell spread)
 * - Pre-combat engagement reserve (carburant + alliages + composants)
 * - Emergency rescue corvette guarantee (never soft-lock the player)
 *
 * Zero Math.random(), zero DOM/Three.js dependencies.
 */

import type { ShipClassId } from './enemyShipGenerator';
import {
  type FleetShipEntry,
  type ResourceCargo,
  type ResourceKey,
} from './gameProgression';
import type { GameState } from './gameState';
import { hashInt, hashString } from './hash';
import { generateEditableHull } from './shipModules';
import { encodeShipCode } from './shipBlueprint';
import { createFullSubsystems, type SubsystemId } from './shipSubsystems';

export type RawResourceKey = 'metaux' | 'cristaux' | 'gaz';
export type RefinedResourceKey = 'alliages' | 'composants' | 'carburant';
export type EconomyResourceKey = RawResourceKey | RefinedResourceKey;

export interface ResourceSpec {
  key: ResourceKey;
  label: string;
  short: string;
  category: 'raw' | 'refined' | 'legacy' | 'currency';
  color: string;
  baseBuyPrice: number;
  volumeUnits: number; // 0 for credits
  source: string;
  usage: string;
}

export interface RefineryRecipe {
  id: string;
  label: string;
  inputKey: RawResourceKey;
  inputQty: number;
  creditsCost: number;
  outputKey: RefinedResourceKey;
  outputQty: number;
  description: string;
}

export interface MarketQuote {
  key: ResourceKey;
  label: string;
  short: string;
  category: ResourceSpec['category'];
  color: string;
  multiplier: number;
  buyPrice: number;
  sellPrice: number;
  stock: number;
  maxStock: number;
  trend: 'shortage' | 'high' | 'balanced' | 'surplus';
  trendLabel: string;
}

export interface StorageSummary {
  used: number;
  capacity: number;
  free: number;
  fillRatio: number;
  isFull: boolean;
}

export interface EconomyActionResult {
  state: GameState;
  ok: boolean;
  error?: string;
  notice?: string;
  overflow?: Partial<ResourceCargo>;
}

export interface CombatReserveCheck {
  ok: boolean;
  required: Partial<ResourceCargo>;
  missing: Partial<ResourceCargo>;
  summary: string;
}

/**
 * SINGLE SOURCE OF TRUTH — All AISPACESLOP economy tuning values live here.
 */
export const ECONOMY_CONFIG = {
  storage: {
    baseCapacity: 500,
    perMiningLevel: 140,
    perExtraShip: 80,
    maxCapacity: 2400,
  },

  starterCargo: {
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
  } as Required<ResourceCargo>,

  extraction: {
    fuelCostPerRun: 2,
    baseMetaux: 14,
    baseCristaux: 9,
    baseGaz: 11,
    miningLevelBonusMult: 0.35,
    emergencyPenaltyMult: 0.65,
  },

  damageLoot: {
    // Rewards per 100 actual damage inflicted on enemy shields/hull
    creditsPer100Dmg: 48,
    metauxPer100Dmg: 3.5,
    cristauxPer100Dmg: 2.2,
    gazPer100Dmg: 2.0,
    minDamageThreshold: 20, // flush batch once >= 20 dmg dealt
    archMult: {
      fighter: 1.0,
      corvette: 1.25,
      frigate: 1.45,
      cruiser: 1.75,
      destroyer: 1.9,
      corsair: 1.05,
      aerial_fighter: 0.9,
      aerial_drone: 0.8,
    } as Record<string, number>,
  },

  /** Real subsystem repair cost (0% -> 100% on a fighter hull, scaled by class & missing %). */
  repairBaseBySubsystem: {
    propulsion: { alliages: 14, composants: 6, carburant: 8, quantique: 0, credits: 75, durationSec: 18 },
    shields: { alliages: 6, composants: 14, carburant: 4, quantique: 1, credits: 85, durationSec: 20 },
    hangars: { alliages: 16, composants: 10, carburant: 4, quantique: 0, credits: 80, durationSec: 22 },
    cockpit: { alliages: 6, composants: 12, carburant: 2, quantique: 0, credits: 65, durationSec: 14 },
    reactor: { alliages: 10, composants: 12, carburant: 10, quantique: 1, credits: 95, durationSec: 24 },
    power: { alliages: 4, composants: 14, carburant: 6, quantique: 0, credits: 70, durationSec: 16 },
    weapons: { alliages: 12, composants: 10, carburant: 4, quantique: 0, credits: 75, durationSec: 18 },
  } as Record<
    SubsystemId,
    {
      alliages: number;
      composants: number;
      carburant: number;
      quantique: number;
      credits: number;
      durationSec: number;
    }
  >,

  repairClassMult: {
    fighter: 1.0,
    bomber: 1.25,
    corvette: 1.5,
    frigate: 2.1,
    cruiser: 3.0,
    carrier: 3.6,
    destroyer: 3.4,
    dreadnought: 4.2,
  } as Record<ShipClassId, number>,

  market: {
    sellSpread: 0.82,
    minMult: 0.65,
    maxMult: 1.45,
    basePrices: {
      metaux: 8,
      cristaux: 12,
      gaz: 9,
      alliages: 22,
      composants: 30,
      carburant: 16,
      titane: 18,
      silicium: 24,
      plasma: 34,
      quantique: 140,
      credits: 1,
    } as Record<ResourceKey, number>,
  },

  /** Required reserve before player-initiated combat. NEVER blocks defense when attacked. */
  combatReserve: {
    carburant: 12,
    alliages: 6,
    composants: 4,
  } as Partial<ResourceCargo>,

  /** Guaranteed fallback ship if player loses everything or has zero pilotable vessels. */
  rescueCorvette: {
    name: 'Corvette Renfort-0',
    shipClass: 'corvette' as ShipClassId,
    seed: 1977,
    grantCargo: {
      carburant: 20,
      alliages: 10,
      composants: 6,
      credits: 90,
    } as Partial<ResourceCargo>,
  },
} as const;

export const RAW_RESOURCE_ORDER: readonly RawResourceKey[] = ['metaux', 'cristaux', 'gaz'];
export const REFINED_RESOURCE_ORDER: readonly RefinedResourceKey[] = [
  'alliages',
  'composants',
  'carburant',
];
export const TRADABLE_RESOURCE_ORDER: readonly ResourceKey[] = [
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
];

export const REFINERY_RECIPES: readonly RefineryRecipe[] = [
  {
    id: 'refine_alliages',
    label: 'Fondre des alliages',
    inputKey: 'metaux',
    inputQty: 3,
    creditsCost: 8,
    outputKey: 'alliages',
    outputQty: 2,
    description: 'Coques, blindages, réparations mécaniques et réserve de combat.',
  },
  {
    id: 'refine_composants',
    label: 'Assembler des composants',
    inputKey: 'cristaux',
    inputQty: 3,
    creditsCost: 12,
    outputKey: 'composants',
    outputQty: 2,
    description: 'Circuits, boucliers, réacteurs, réparations fines et réserve de combat.',
  },
  {
    id: 'refine_carburant',
    label: 'Raffiner du carburant',
    inputKey: 'gaz',
    inputQty: 2,
    creditsCost: 6,
    outputKey: 'carburant',
    outputQty: 3,
    description: 'Extraction, manœuvres de combat et engagements offensifs.',
  },
];

export const ECONOMY_RESOURCE_LABELS: Record<ResourceKey, { label: string; short: string; color: string; category: ResourceSpec['category'] }> = {
  metaux: { label: 'Métaux bruts', short: 'Me', color: '#94A3B8', category: 'raw' },
  cristaux: { label: 'Cristaux bruts', short: 'Crx', color: '#67E8F9', category: 'raw' },
  gaz: { label: 'Gaz bruts', short: 'Gaz', color: '#86EFAC', category: 'raw' },
  alliages: { label: 'Alliages', short: 'All', color: '#E2E8F0', category: 'refined' },
  composants: { label: 'Composants', short: 'Cmp', color: '#60A5FA', category: 'refined' },
  carburant: { label: 'Carburant', short: 'Crb', color: '#FBBF24', category: 'refined' },
  titane: { label: 'Titane', short: 'Ti', color: '#CBD5E1', category: 'legacy' },
  silicium: { label: 'Silicium', short: 'Si', color: '#38BDF8', category: 'legacy' },
  plasma: { label: 'Cristal Plasma', short: 'Pl', color: '#F59E0B', category: 'legacy' },
  quantique: { label: 'Noyau Quantique', short: 'Nq', color: '#A78BFA', category: 'legacy' },
  credits: { label: 'Crédits', short: 'Cr', color: '#34D399', category: 'currency' },
};

export function getResourceAmount(cargo: Partial<ResourceCargo>, key: ResourceKey): number {
  const raw = cargo[key];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.round(raw));
}

export function getStorageCapacity(state: Pick<GameState, 'progression' | 'fleet'>): number {
  const miningLv = Math.max(1, state.progression.upgrades.mining ?? 1);
  const extraShips = Math.max(0, state.fleet.ships.length - 1);
  const raw =
    ECONOMY_CONFIG.storage.baseCapacity +
    (miningLv - 1) * ECONOMY_CONFIG.storage.perMiningLevel +
    extraShips * ECONOMY_CONFIG.storage.perExtraShip;
  return Math.min(ECONOMY_CONFIG.storage.maxCapacity, raw);
}

export function getStorageUsed(cargo: Partial<ResourceCargo>): number {
  let total = 0;
  for (const key of TRADABLE_RESOURCE_ORDER) {
    total += getResourceAmount(cargo, key);
  }
  return total;
}

export function getStorageSummary(
  cargo: Partial<ResourceCargo>,
  state: Pick<GameState, 'progression' | 'fleet'>,
): StorageSummary {
  const capacity = getStorageCapacity(state);
  const used = getStorageUsed(cargo);
  const free = Math.max(0, capacity - used);
  return {
    used,
    capacity,
    free,
    fillRatio: capacity > 0 ? Math.min(1, used / capacity) : 1,
    isFull: free <= 0,
  };
}

/**
 * Adds resources into cargo while respecting physical storage limit (`credits` never limited).
 * Returns exact stored quantities and any overflow that could not fit.
 */
export function addResourcesWithStorage(
  cargo: ResourceCargo,
  gain: Partial<ResourceCargo>,
  capacity: number,
): {
  cargo: ResourceCargo;
  stored: Partial<ResourceCargo>;
  overflow: Partial<ResourceCargo>;
  used: number;
  capacity: number;
} {
  const cap = Math.max(0, Math.trunc(capacity));
  let free = Math.max(0, cap - getStorageUsed(cargo));
  const next: ResourceCargo = {
    titane: getResourceAmount(cargo, 'titane'),
    silicium: getResourceAmount(cargo, 'silicium'),
    plasma: getResourceAmount(cargo, 'plasma'),
    quantique: getResourceAmount(cargo, 'quantique'),
    credits: getResourceAmount(cargo, 'credits'),
    metaux: getResourceAmount(cargo, 'metaux'),
    cristaux: getResourceAmount(cargo, 'cristaux'),
    gaz: getResourceAmount(cargo, 'gaz'),
    alliages: getResourceAmount(cargo, 'alliages'),
    composants: getResourceAmount(cargo, 'composants'),
    carburant: getResourceAmount(cargo, 'carburant'),
  };
  const stored: Partial<ResourceCargo> = {};
  const overflow: Partial<ResourceCargo> = {};

  // Credits bypass physical cargo bay limit
  const creditGain = Math.max(0, Math.round(gain.credits ?? 0));
  if (creditGain > 0) {
    next.credits = Math.min(9_999_999, next.credits + creditGain);
    stored.credits = creditGain;
  }

  for (const key of TRADABLE_RESOURCE_ORDER) {
    const qty = Math.max(0, Math.round(gain[key] ?? 0));
    if (qty <= 0) continue;
    const fit = Math.min(qty, free);
    const spill = qty - fit;
    if (fit > 0) {
      next[key] = Math.min(9_999_999, getResourceAmount(next, key) + fit);
      stored[key] = fit;
      free -= fit;
    }
    if (spill > 0) {
      overflow[key] = spill;
    }
  }

  return {
    cargo: next,
    stored,
    overflow,
    used: getStorageUsed(next),
    capacity: cap,
  };
}

/** Deterministic damage-based payout: dealing actual damage earns credits & raw materials. */
export function computeDamageLoot(
  damageDealt: number,
  enemyArch: string,
  sectorSeed: number,
): Partial<ResourceCargo> {
  const dmg = Math.max(0, damageDealt);
  if (dmg <= 0) return {};
  const mult = ECONOMY_CONFIG.damageLoot.archMult[enemyArch] ?? 1.0;
  const scale = (dmg / 100) * mult;
  const bias = (hashInt(sectorSeed + Math.round(dmg * 17)) & 0x3f) / 63; // 0..1

  const out: Partial<ResourceCargo> = {};
  const credits = Math.round(ECONOMY_CONFIG.damageLoot.creditsPer100Dmg * scale);
  const metaux = Math.round(ECONOMY_CONFIG.damageLoot.metauxPer100Dmg * scale * (0.8 + bias * 0.4));
  const cristaux = Math.round(ECONOMY_CONFIG.damageLoot.cristauxPer100Dmg * scale * (0.75 + (1 - bias) * 0.5));
  const gaz = Math.round(ECONOMY_CONFIG.damageLoot.gazPer100Dmg * scale * (0.85 + bias * 0.3));
  if (credits > 0) out.credits = credits;
  if (metaux > 0) out.metaux = metaux;
  if (cristaux > 0) out.cristaux = cristaux;
  if (gaz > 0) out.gaz = gaz;
  return out;
}

/** Deterministic sector extraction (produces raw metaux, cristaux, gaz within storage cap). */
export function extractSectorResources(state: GameState, sectorSeed: number): EconomyActionResult {
  const storage = getStorageSummary(state.resources, state);
  if (storage.isFull) {
    return {
      state,
      ok: false,
      error: `Soute pleine (${storage.used}/${storage.capacity}). Raffinez ou vendez au marché avant d’extraire.`,
    };
  }

  const miningLv = Math.max(1, state.progression.upgrades.mining ?? 1);
  const runSeed = hashInt(sectorSeed ^ (state.progression.asteroidsMined * 2654435761));
  const fuelHave = getResourceAmount(state.resources, 'carburant');
  const useFuel = fuelHave >= ECONOMY_CONFIG.extraction.fuelCostPerRun;
  const fuelMult = useFuel ? 1.0 : ECONOMY_CONFIG.extraction.emergencyPenaltyMult;
  const lvMult = 1 + (miningLv - 1) * ECONOMY_CONFIG.extraction.miningLevelBonusMult;

  const r1 = (runSeed & 0xff) / 255;
  const r2 = ((runSeed >>> 8) & 0xff) / 255;
  const r3 = ((runSeed >>> 16) & 0xff) / 255;

  const gain: Partial<ResourceCargo> = {
    metaux: Math.max(1, Math.round(ECONOMY_CONFIG.extraction.baseMetaux * lvMult * fuelMult * (0.7 + r1 * 0.65))),
    cristaux: Math.max(1, Math.round(ECONOMY_CONFIG.extraction.baseCristaux * lvMult * fuelMult * (0.65 + r2 * 0.7))),
    gaz: Math.max(1, Math.round(ECONOMY_CONFIG.extraction.baseGaz * lvMult * fuelMult * (0.7 + r3 * 0.6))),
  };

  const cargoAfterFuel: ResourceCargo = useFuel
    ? { ...state.resources, carburant: fuelHave - ECONOMY_CONFIG.extraction.fuelCostPerRun }
    : { ...state.resources };

  const storedRes = addResourcesWithStorage(cargoAfterFuel, gain, storage.capacity);
  const parts: string[] = [];
  if (storedRes.stored.metaux) parts.push(`+${storedRes.stored.metaux} Me`);
  if (storedRes.stored.cristaux) parts.push(`+${storedRes.stored.cristaux} Crx`);
  if (storedRes.stored.gaz) parts.push(`+${storedRes.stored.gaz} Gaz`);
  const hasOverflow = Object.keys(storedRes.overflow).length > 0;

  return {
    state: {
      ...state,
      resources: storedRes.cargo,
      progression: {
        ...state.progression,
        asteroidsMined: state.progression.asteroidsMined + 1,
      },
    },
    ok: true,
    overflow: storedRes.overflow,
    notice: `Extraction : ${parts.join(' · ')}${useFuel ? ` (-${ECONOMY_CONFIG.extraction.fuelCostPerRun} carburant)` : ' (mode économie)'}${hasOverflow ? ' · surplus perdu (soute pleine)' : ''}`,
  };
}

/** Transforms raw resources into refined goods (`metaux -> alliages`, `cristaux -> composants`, `gaz -> carburant`). */
export function refineResource(
  state: GameState,
  recipeId: string,
  batches = 1,
): EconomyActionResult {
  const recipe = REFINERY_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) {
    return { state, ok: false, error: 'Recette de raffinage inconnue.' };
  }
  const n = Math.max(1, Math.min(50, Math.floor(batches)));
  const inputNeed = recipe.inputQty * n;
  const creditsNeed = recipe.creditsCost * n;
  const outputQty = recipe.outputQty * n;

  const haveInput = getResourceAmount(state.resources, recipe.inputKey);
  const haveCredits = getResourceAmount(state.resources, 'credits');
  if (haveInput < inputNeed) {
    return {
      state,
      ok: false,
      error: `${ECONOMY_RESOURCE_LABELS[recipe.inputKey].label} insuffisants (${haveInput}/${inputNeed}).`,
    };
  }
  if (haveCredits < creditsNeed) {
    return {
      state,
      ok: false,
      error: `Crédits insuffisants (${haveCredits}/${creditsNeed}).`,
    };
  }

  // Note: refining frees `inputNeed` and adds `outputQty`
  const cap = getStorageCapacity(state);
  const nextCargo: ResourceCargo = {
    ...state.resources,
    [recipe.inputKey]: haveInput - inputNeed,
    credits: haveCredits - creditsNeed,
  };
  const usedAfterInput = getStorageUsed(nextCargo);
  if (usedAfterInput + outputQty > cap) {
    return {
      state,
      ok: false,
      error: `Espace de soute insuffisant (${usedAfterInput + outputQty}/${cap}).`,
    };
  }

  nextCargo[recipe.outputKey] = getResourceAmount(nextCargo, recipe.outputKey) + outputQty;

  return {
    state: {
      ...state,
      resources: nextCargo,
    },
    ok: true,
    notice: `Raffinerie : -${inputNeed} ${ECONOMY_RESOURCE_LABELS[recipe.inputKey].short}, -${creditsNeed} Cr → +${outputQty} ${ECONOMY_RESOURCE_LABELS[recipe.outputKey].label}.`,
  };
}

/** Computes deterministic buy/sell quotes and finite merchant stock for the current sector. */
export function getSectorMarketQuotes(
  sectorKey: string,
  universeSeed = 'ASTRAEA-001',
  stockDeltas?: Record<string, Partial<Record<ResourceKey, number>>>,
): MarketQuote[] {
  const normKey = sectorKey || 'origin';
  const baseHash = hashString(`${universeSeed}::${normKey}`);
  const secDeltas = stockDeltas?.[normKey];

  return TRADABLE_RESOURCE_ORDER.map((key, idx) => {
    const meta = ECONOMY_RESOURCE_LABELS[key];
    const h = hashInt(baseHash ^ ((idx + 1) * 0x9e3779b1));
    const u = (h & 0xffff) / 65535; // 0..1
    const mult =
      ECONOMY_CONFIG.market.minMult +
      u * (ECONOMY_CONFIG.market.maxMult - ECONOMY_CONFIG.market.minMult);
    const base = ECONOMY_CONFIG.market.basePrices[key];
    const buyPrice = Math.max(1, Math.round(base * mult));
    const sellPrice = Math.max(1, Math.round(buyPrice * ECONOMY_CONFIG.market.sellSpread));
    const trend: MarketQuote['trend'] =
      mult >= 1.25 ? 'shortage' : mult >= 1.08 ? 'high' : mult <= 0.8 ? 'surplus' : 'balanced';
    const trendLabel =
      trend === 'shortage'
        ? 'Pénurie'
        : trend === 'high'
          ? 'Forte demande'
          : trend === 'surplus'
            ? 'Abondance'
            : 'Équilibré';

    const stockHash = hashInt(baseHash ^ ((idx + 17) * 0x85ebca6b));
    const stockJitter = 0.72 + ((stockHash & 0xffff) / 65535) * 0.56;
    const baseCap =
      key === 'quantique'
        ? 8
        : key === 'plasma'
          ? 28
          : meta.category === 'refined'
            ? 55
            : 95;
    // Shortages carry lower initial stock; surpluses carry higher stock
    const scarcityMult = trend === 'shortage' ? 0.55 : trend === 'high' ? 0.8 : trend === 'surplus' ? 1.35 : 1.0;
    const initialStock = Math.max(2, Math.round(baseCap * scarcityMult * stockJitter));
    const maxStock = Math.max(initialStock * 2, baseCap * 2);
    const delta = secDeltas?.[key] ?? 0;
    const stock = Math.max(0, Math.min(maxStock, initialStock + delta));

    return {
      key,
      label: meta.label,
      short: meta.short,
      category: meta.category,
      color: meta.color,
      multiplier: Number(mult.toFixed(2)),
      buyPrice,
      sellPrice,
      stock,
      maxStock,
      trend,
      trendLabel,
    };
  });
}

export function buyMarketResource(
  state: GameState,
  key: ResourceKey,
  quantity: number,
  sectorKey: string,
): EconomyActionResult {
  if (key === 'credits') return { state, ok: false, error: 'Impossible d’acheter des crédits.' };
  const normKey = sectorKey || 'origin';
  const qty = Math.max(1, Math.min(500, Math.floor(quantity)));
  const quote = getSectorMarketQuotes(
    normKey,
    state.sectors.universeSeed,
    state.sectors.marketStockDeltaBySector,
  ).find((q) => q.key === key);
  if (!quote) return { state, ok: false, error: 'Ressource indisponible sur ce marché.' };

  if (quote.stock < qty) {
    return {
      state,
      ok: false,
      error:
        quote.stock <= 0
          ? `Stock marchand épuisé pour ${quote.label} dans ce secteur.`
          : `Stock marchand insuffisant (${quote.stock}/${qty} ${quote.short}).`,
    };
  }

  const totalCost = quote.buyPrice * qty;
  const credits = getResourceAmount(state.resources, 'credits');
  if (credits < totalCost) {
    return { state, ok: false, error: `Crédits insuffisants (${credits}/${totalCost} Cr).` };
  }

  const storage = getStorageSummary(state.resources, state);
  if (qty > storage.free) {
    return {
      state,
      ok: false,
      error: `Espace de soute insuffisant (${storage.free} places libres pour ${qty}).`,
    };
  }

  const prevDeltas = state.sectors.marketStockDeltaBySector ?? {};
  const secDeltas = { ...(prevDeltas[normKey] ?? {}) };
  secDeltas[key] = (secDeltas[key] ?? 0) - qty;

  return {
    state: {
      ...state,
      resources: {
        ...state.resources,
        credits: credits - totalCost,
        [key]: getResourceAmount(state.resources, key) + qty,
      },
      sectors: {
        ...state.sectors,
        marketStockDeltaBySector: {
          ...prevDeltas,
          [normKey]: secDeltas,
        },
      },
    },
    ok: true,
    notice: `Achat marché : +${qty} ${quote.label} (-${totalCost} Cr).`,
  };
}

export function sellMarketResource(
  state: GameState,
  key: ResourceKey,
  quantity: number,
  sectorKey: string,
): EconomyActionResult {
  if (key === 'credits') return { state, ok: false, error: 'Impossible de vendre des crédits.' };
  const normKey = sectorKey || 'origin';
  const qty = Math.max(1, Math.min(500, Math.floor(quantity)));
  const quote = getSectorMarketQuotes(
    normKey,
    state.sectors.universeSeed,
    state.sectors.marketStockDeltaBySector,
  ).find((q) => q.key === key);
  if (!quote) return { state, ok: false, error: 'Ressource indisponible sur ce marché.' };

  const have = getResourceAmount(state.resources, key);
  if (have < qty) {
    return { state, ok: false, error: `Stock insuffisant (${have}/${qty} ${quote.short}).` };
  }

  const prevDeltas = state.sectors.marketStockDeltaBySector ?? {};
  const secDeltas = { ...(prevDeltas[normKey] ?? {}) };
  secDeltas[key] = Math.min(1000, (secDeltas[key] ?? 0) + qty);

  const revenue = quote.sellPrice * qty;
  return {
    state: {
      ...state,
      resources: {
        ...state.resources,
        credits: Math.min(9_999_999, getResourceAmount(state.resources, 'credits') + revenue),
        [key]: have - qty,
      },
      sectors: {
        ...state.sectors,
        marketStockDeltaBySector: {
          ...prevDeltas,
          [normKey]: secDeltas,
        },
      },
    },
    ok: true,
    notice: `Vente marché : -${qty} ${quote.label} (+${revenue} Cr).`,
  };
}

/**
 * Checks whether the player holds the required fuel & repair parts reserve
 * before engaging combat initiated by the player. Never blocks defense when attacked.
 */
export function checkCombatReserve(cargo: Partial<ResourceCargo>): CombatReserveCheck {
  const required = ECONOMY_CONFIG.combatReserve;
  const missing: Partial<ResourceCargo> = {};
  const parts: string[] = [];
  let ok = true;

  for (const key of Object.keys(required) as ResourceKey[]) {
    const need = Math.round(required[key] ?? 0);
    if (need <= 0) continue;
    const have = getResourceAmount(cargo, key);
    if (have < need) {
      ok = false;
      missing[key] = need - have;
      parts.push(`${need - have} ${ECONOMY_RESOURCE_LABELS[key].label.toLowerCase()}`);
    }
  }

  return {
    ok,
    required,
    missing,
    summary: ok
      ? 'Réserve opérationnelle prête pour l’engagement.'
      : `Réserve insuffisante pour engager : il manque ${parts.join(', ')}.`,
  };
}

export function isShipPilotable(ship: Pick<FleetShipEntry, 'status' | 'hullPct'>): boolean {
  return ship.status !== 'wreck' && ship.status !== 'disabled_cruiser' && ship.hullPct > 0;
}

export function needsRescueCorvette(state: GameState): boolean {
  if (state.fleet.ships.length === 0) return true;
  if (state.fleet.ships.some((s) => isShipPilotable(s))) return false;
  // Every ship is wrecked or disabled cruiser: grant rescue corvette if player cannot recover/buy
  return true;
}

/**
 * Guarantees a free rescue corvette when the player has zero pilotable ships left,
 * ensuring the game is never soft-locked.
 */
export function ensureRescueCorvette(state: GameState): {
  state: GameState;
  granted: boolean;
  notice?: string;
} {
  if (!needsRescueCorvette(state)) {
    return { state, granted: false };
  }

  const cfg = ECONOMY_CONFIG.rescueCorvette;
  const spec = generateEditableHull('rebels', cfg.shipClass, cfg.seed);
  const rescueId = `rescue-corvette-${state.fleet.purchaseCounter + 1}`;
  const rescueShip: FleetShipEntry = {
    id: rescueId,
    name: cfg.name,
    blueprint: spec.blueprint,
    code: encodeShipCode(spec.blueprint),
    shipClass: cfg.shipClass,
    status: 'operational',
    hullPct: 100,
    subsystems: createFullSubsystems(),
    captainId: null,
    role: 'flagship',
    assignment: 'flagship',
  };

  const nextShips = [
    ...state.fleet.ships.map((s) =>
      s.assignment === 'flagship' ? { ...s, assignment: 'docked' as const, role: 'reserve' as const } : s,
    ),
    rescueShip,
  ];

  // Top up minimal operational reserve if depleted
  const nextResources: ResourceCargo = { ...state.resources };
  for (const [k, minVal] of Object.entries(cfg.grantCargo) as [ResourceKey, number][]) {
    const cur = getResourceAmount(nextResources, k);
    if (cur < minVal) nextResources[k] = minVal;
  }

  return {
    state: {
      ...state,
      resources: nextResources,
      fleet: {
        ...state.fleet,
        activeId: rescueId,
        unlockedSlots: Math.max(state.fleet.unlockedSlots, nextShips.length),
        purchaseCounter: state.fleet.purchaseCounter + 1,
        ships: nextShips,
      },
    },
    granted: true,
    notice: `Flotte indisponible : ${cfg.name} mise à disposition gratuitement avec réserve de secours.`,
  };
}
