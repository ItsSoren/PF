/**
 * Fleet management domain logic for AISPACESLOP:
 * - Rebel captain roster (deterministic, zero Math.random())
 * - Tactical roles, formations, and spacing rules aligned with REGLES.md
 * - Command Points (PC) computed dynamically from player progression
 * - Rebel shipyard catalog (buy / sell across all 5 ship classes)
 * - Pure immutable fleet state mutations (assign, pilot, captain, role, formation, rename, buy, sell)
 */

import {
  computeFactionShipCombatProfile,
  ENEMY_FACTIONS,
  generateFactionShipSpec,
  SHIP_CLASSES,
  SHIP_CLASS_ORDER,
  type GeneratedShipCombatProfile,
  type ShipClassId,
} from './enemyShipGenerator';
import {
  addResources,
  canAfford,
  MAX_FLEET_SLOTS,
  spendResources,
  type FleetFormation,
  type FleetShipAssignment,
  type FleetShipEntry,
  type FleetShipRole,
  type FleetShipStatus,
  type FleetSpacing,
  type ResourceCargo,
} from './gameProgression';
import type { GameState } from './gameState';
import { hashInt, hashString } from './hash';
import { encodeShipCode } from './shipBlueprint';
import { createFullSubsystems } from './shipSubsystems';

export interface FleetCaptain {
  id: string;
  name: string;
  callsign: string;
  specialty: string;
  bonusSummary: string;
}

export interface FleetFormationMeta {
  id: FleetFormation;
  label: string;
  summary: string;
}

export interface FleetSpacingMeta {
  id: FleetSpacing;
  label: string;
  distanceM: number;
  summary: string;
}

export interface FleetRoleMeta {
  id: FleetShipRole;
  label: string;
  shortLabel: string;
  summary: string;
  assignableToEscort: boolean;
}

export interface ShipyardOffer {
  shipClass: ShipClassId;
  label: string;
  roleSummary: string;
  commandCost: number;
  cost: Partial<ResourceCargo>;
  profile: GeneratedShipCombatProfile;
  lengthRangeLabel: string;
  isCarrier: boolean;
}

export interface CommandPointsBreakdownItem {
  id: string;
  label: string;
  points: number;
  detail: string;
}

export interface CommandPointsSummary {
  base: number;
  bonus: number;
  max: number;
  used: number;
  available: number;
  deployedCount: number;
  breakdown: CommandPointsBreakdownItem[];
  nextHints: string[];
}

export interface FleetActionResult {
  state: GameState;
  ok: boolean;
  error?: string;
  notice?: string;
}

export const BASE_COMMAND_POINTS = 6;

export const SHIP_COMMAND_COST: Record<ShipClassId, number> = {
  fighter: 1,
  bomber: 2,
  corvette: 2,
  frigate: 4,
  cruiser: 7,
  carrier: 10,
  destroyer: 9,
  dreadnought: 12,
};

export const SHIPYARD_BUY_COSTS: Record<ShipClassId, Partial<ResourceCargo>> = {
  fighter: {
    titane: 40,
    silicium: 20,
    credits: 160,
  },
  bomber: {
    titane: 95,
    silicium: 55,
    plasma: 35,
    credits: 410,
  },
  corvette: {
    titane: 120,
    silicium: 75,
    plasma: 35,
    credits: 480,
  },
  frigate: {
    titane: 280,
    silicium: 180,
    plasma: 95,
    quantique: 3,
    credits: 1150,
  },
  cruiser: {
    titane: 640,
    silicium: 420,
    plasma: 220,
    quantique: 8,
    credits: 2800,
  },
  carrier: {
    titane: 920,
    silicium: 620,
    plasma: 340,
    quantique: 14,
    credits: 4400,
  },
  destroyer: {
    titane: 860,
    silicium: 520,
    plasma: 320,
    quantique: 12,
    credits: 3900,
  },
  dreadnought: {
    titane: 1280,
    silicium: 840,
    plasma: 480,
    quantique: 20,
    credits: 6200,
  },
};

export const REBEL_CAPTAINS: readonly FleetCaptain[] = [
  {
    id: 'cap-vey',
    name: 'Kaelen Vey',
    callsign: 'Aube-2',
    specialty: 'Escorte rapprochée',
    bonusSummary: 'Garde serrée sur votre flanc et réaction rapide aux changements de cap.',
  },
  {
    id: 'cap-solen',
    name: 'Lyra Solen',
    callsign: 'Borée-4',
    specialty: 'Maintien de distance',
    bonusSummary: 'Maintient un couloir défensif propre sans rompre la formation.',
  },
  {
    id: 'cap-marel',
    name: 'Torin Marel',
    callsign: 'Bastion-1',
    specialty: 'Gestion des boucliers',
    bonusSummary: 'Optimise la tenue défensive des frégates et corvettes sous le feu.',
  },
  {
    id: 'cap-korr',
    name: 'Nadia Korr',
    callsign: 'Éclair-7',
    specialty: 'Interception tactique',
    bonusSummary: 'Spécialiste des chasseurs rapides et des manœuvres d’esquive.',
  },
  {
    id: 'cap-valen',
    name: 'Orin Valen',
    callsign: 'Amiral-Relais',
    specialty: 'Pont de croiseur',
    bonusSummary: 'Coordonne les baies de hangar et les manœuvres de vaisseaux lourds.',
  },
  {
    id: 'cap-dax',
    name: 'Sera Dax',
    callsign: 'Polaris-3',
    specialty: 'Appui de ligne',
    bonusSummary: 'Stabilise l’appui feu à portée intermédiaire sur cibles prioritaires.',
  },
  {
    id: 'cap-tolen',
    name: 'Marek Tolen',
    callsign: 'Vautour-5',
    specialty: 'Récupération d’épaves',
    bonusSummary: 'Expérimenté dans la sécurisation de zones de débris et remorquage.',
  },
  {
    id: 'cap-calder',
    name: 'Inès Calder',
    callsign: 'Horizon-9',
    specialty: 'Navigation d’escadre',
    bonusSummary: 'Réduit la dispersion lors des transitions de secteur et approches.',
  },
];

export const REBEL_CAPTAIN_BY_ID: Record<string, FleetCaptain> = Object.fromEntries(
  REBEL_CAPTAINS.map((c) => [c.id, c]),
);

export const FLEET_FORMATIONS: readonly FleetFormationMeta[] = [
  {
    id: 'wedge',
    label: 'Pointe',
    summary: 'Votre vaisseau ouvre la marche ; l’escorte suit en flèche sur vos arrières.',
  },
  {
    id: 'echelon',
    label: 'Échelon',
    summary: 'Décalage diagonal qui dégage les lignes de vue et couvre un flanc.',
  },
  {
    id: 'line',
    label: 'Ligne',
    summary: 'Rideau parallèle maintenant une distance constante face au secteur.',
  },
  {
    id: 'dispersed',
    label: 'Dispersée',
    summary: 'Positionnement élargi pour limiter l’exposition aux tirs lourds.',
  },
];

export const FLEET_SPACINGS: readonly FleetSpacingMeta[] = [
  {
    id: 'close',
    label: 'Suivi rapproché',
    distanceM: 180,
    summary: 'Reste dans votre sillage immédiat (~180 m).',
  },
  {
    id: 'medium',
    label: 'Distance tactique',
    distanceM: 360,
    summary: 'Équilibre entre couverture et marge de manœuvre (~360 m).',
  },
  {
    id: 'far',
    label: 'Garde éloignée',
    distanceM: 620,
    summary: 'Tient la distance pour protéger les coques fragiles (~620 m).',
  },
];

export const FLEET_ROLES: Record<FleetShipRole, FleetRoleMeta> = {
  flagship: {
    id: 'flagship',
    label: 'Pilotage direct',
    shortLabel: 'Amiral',
    summary: 'Vaisseau que vous pilotez directement aux commandes.',
    assignableToEscort: false,
  },
  escort: {
    id: 'escort',
    label: 'Escorte rapprochée',
    shortLabel: 'Escorte',
    summary: 'Suit votre trajectoire et couvre vos flancs selon vos ordres.',
    assignableToEscort: true,
  },
  screen: {
    id: 'screen',
    label: 'Garde à distance',
    shortLabel: 'Garde',
    summary: 'Maintient son écart par rapport au combat et sécurise le périmètre.',
    assignableToEscort: true,
  },
  support: {
    id: 'support',
    label: 'Appui & relais',
    shortLabel: 'Appui',
    summary: 'Reste en retrait tactique pour soutenir l’escadre et les hangars.',
    assignableToEscort: true,
  },
  reserve: {
    id: 'reserve',
    label: 'Réserve au hangar',
    shortLabel: 'Réserve',
    summary: 'Stationné hors formation active ; ne consomme aucun point de commandement.',
    assignableToEscort: false,
  },
};

export const ESCORT_ROLE_ORDER: readonly FleetShipRole[] = ['escort', 'screen', 'support'];

export const SHIPYARD_CATALOG: readonly ShipyardOffer[] = SHIP_CLASS_ORDER.map((shipClass) => {
  const spec = SHIP_CLASSES[shipClass];
  const profile = computeFactionShipCombatProfile(ENEMY_FACTIONS.rebels, spec);
  return {
    shipClass,
    label: spec.label,
    roleSummary: spec.role,
    commandCost: SHIP_COMMAND_COST[shipClass],
    cost: SHIPYARD_BUY_COSTS[shipClass],
    profile,
    lengthRangeLabel: `${spec.approxLengthRangeM[0]}–${spec.approxLengthRangeM[1]} m`,
    isCarrier: spec.isCarrier,
  };
});

export function getShipCommandCost(ship: Pick<FleetShipEntry, 'shipClass'>): number {
  return SHIP_COMMAND_COST[ship.shipClass] ?? 1;
}

export function getShipStatusMeta(
  status: FleetShipStatus,
  hullPct: number,
): { label: string; toneClass: string; deployable: boolean } {
  if (status === 'disabled_cruiser') {
    return {
      label: 'Croiseur immobilisé (0 %)',
      toneClass: 'text-amber-300',
      deployable: false,
    };
  }
  if (status === 'wreck' || hullPct <= 0) {
    return {
      label: 'Épave (0 %)',
      toneClass: 'text-rose-300',
      deployable: false,
    };
  }
  if (status === 'damaged' || hullPct < 85) {
    return {
      label: `Endommagé (${Math.round(hullPct)} %)`,
      toneClass: 'text-amber-200',
      deployable: true,
    };
  }
  return {
    label: `Opérationnel (${Math.round(hullPct)} %)`,
    toneClass: 'text-emerald-300',
    deployable: true,
  };
}

export function getShipSellValue(shipClass: ShipClassId, hullPct: number): Partial<ResourceCargo> {
  const buy = SHIPYARD_BUY_COSTS[shipClass];
  const ratio = hullPct <= 0 ? 0.3 : 0.45 + 0.15 * Math.max(0, Math.min(1, hullPct / 100));
  const out: Partial<ResourceCargo> = {};
  if (buy.titane) out.titane = Math.max(1, Math.floor(buy.titane * ratio));
  if (buy.silicium) out.silicium = Math.max(1, Math.floor(buy.silicium * ratio));
  if (buy.plasma) out.plasma = Math.max(1, Math.floor(buy.plasma * ratio));
  if (buy.quantique) out.quantique = Math.max(1, Math.floor(buy.quantique * ratio));
  if (buy.credits) out.credits = Math.max(20, Math.floor(buy.credits * ratio));
  return out;
}

/**
 * Computes Command Points (PC) strictly from persistent progression & exploration milestones.
 * Used PC counts the flagship + every ship assigned as `'deployed'`.
 */
export function computeCommandPoints(state: GameState): CommandPointsSummary {
  const upgrades = state.progression.upgrades;
  const extraUpgradeLevels =
    Math.max(0, upgrades.lasers - 1) +
    Math.max(0, upgrades.missiles - 1) +
    Math.max(0, upgrades.shields - 1) +
    Math.max(0, upgrades.hull - 1) +
    Math.max(0, upgrades.engines - 1) +
    Math.max(0, upgrades.mining - 1);

  const upgradeBonus = Math.min(12, Math.floor(extraUpgradeLevels / 2));
  const killsBonus = Math.min(12, Math.floor(state.progression.kills / 4));
  const visitedCount = Object.keys(state.sectors.visited).length;
  const explorationUnits = state.progression.discoveredSystems + Math.floor(state.sectors.totalJumps / 3);
  const explorationBonus = Math.min(10, explorationUnits + (visitedCount >= 3 ? 1 : 0));
  const salvageCount = state.progression.wrecksLooted + state.progression.asteroidsMined;
  const salvageBonus = Math.min(6, Math.floor(salvageCount / 3));

  const bonus = upgradeBonus + killsBonus + explorationBonus + salvageBonus;
  const max = BASE_COMMAND_POINTS + bonus;

  let used = 0;
  let deployedCount = 0;
  for (const ship of state.fleet.ships) {
    if (ship.id === state.fleet.activeId || ship.assignment === 'deployed' || ship.assignment === 'flagship') {
      used += getShipCommandCost(ship);
      deployedCount += 1;
    }
  }

  const breakdown: CommandPointsBreakdownItem[] = [
    {
      id: 'base',
      label: 'Dotation rebelle de base',
      points: BASE_COMMAND_POINTS,
      detail: 'Commandement initial',
    },
    {
      id: 'upgrades',
      label: 'Systèmes améliorés',
      points: upgradeBonus,
      detail: `${extraUpgradeLevels} niveaux cumulés (+1 PC / 2 niv.)`,
    },
    {
      id: 'combat',
      label: 'Expérience de combat',
      points: killsBonus,
      detail: `${state.progression.kills} victoires (+1 PC / 4 victoires)`,
    },
    {
      id: 'exploration',
      label: 'Exploration stellaire',
      points: explorationBonus,
      detail: `${state.progression.discoveredSystems} découvertes · ${state.sectors.totalJumps} sauts`,
    },
    {
      id: 'salvage',
      label: 'Logistique & récupération',
      points: salvageBonus,
      detail: `${salvageCount} épaves/extraction (+1 PC / 3 opérations)`,
    },
  ];

  const nextHints: string[] = [];
  if (upgradeBonus < 12) {
    const rem = 2 - (extraUpgradeLevels % 2);
    nextHints.push(`+${rem} niveau${rem > 1 ? 'x' : ''} d’atelier → +1 PC`);
  }
  if (killsBonus < 12) {
    const rem = 4 - (state.progression.kills % 4);
    nextHints.push(`${rem} victoire${rem > 1 ? 's' : ''} en combat → +1 PC`);
  }
  if (explorationBonus < 10) {
    const remJumps = 3 - (state.sectors.totalJumps % 3);
    nextHints.push(`1 système découvert ou ${remJumps} saut${remJumps > 1 ? 's' : ''} → +1 PC`);
  }
  if (salvageBonus < 6) {
    const rem = 3 - (salvageCount % 3);
    nextHints.push(`${rem} épave${rem > 1 ? 's' : ''} ou extraction${rem > 1 ? 's' : ''} → +1 PC`);
  }

  return {
    base: BASE_COMMAND_POINTS,
    bonus,
    max,
    used,
    available: max - used,
    deployedCount,
    breakdown,
    nextHints,
  };
}

function findFirstFreeCaptainId(ships: readonly FleetShipEntry[]): string | null {
  const taken = new Set<string>();
  for (const s of ships) {
    if (s.captainId) taken.add(s.captainId);
  }
  for (const cap of REBEL_CAPTAINS) {
    if (!taken.has(cap.id)) return cap.id;
  }
  return null;
}

/**
 * Selects which ship the player personally pilots (flagship).
 * Previous flagship stays deployed in formation if PC allows and it is operational; otherwise docks cleanly.
 */
export function selectFlagship(state: GameState, shipId: string): FleetActionResult {
  const target = state.fleet.ships.find((s) => s.id === shipId);
  if (!target) return { state, ok: false, error: 'Vaisseau introuvable.' };
  if (target.id === state.fleet.activeId) return { state, ok: true };

  if (target.status === 'wreck' || target.status === 'disabled_cruiser' || target.hullPct <= 0) {
    return {
      state,
      ok: false,
      error: 'Ce vaisseau est hors service et ne peut pas être piloté avant réparation.',
    };
  }

  const cp = computeCommandPoints(state);
  const targetAlreadyActive = target.assignment === 'deployed' || target.assignment === 'flagship';
  const prevFlagship = state.fleet.ships.find((s) => s.id === state.fleet.activeId);

  // Determine whether previous flagship can remain deployed without exceeding PC max
  const prevCost = prevFlagship ? getShipCommandCost(prevFlagship) : 0;
  const targetCost = getShipCommandCost(target);
  const projectedUsedKeepingPrev = cp.used + (targetAlreadyActive ? 0 : targetCost);
  const prevCanStayDeployed =
    Boolean(prevFlagship) &&
    prevFlagship!.status !== 'wreck' &&
    prevFlagship!.status !== 'disabled_cruiser' &&
    prevFlagship!.hullPct > 0 &&
    projectedUsedKeepingPrev <= cp.max;

  const projectedAfterDockingPrev = projectedUsedKeepingPrev - (prevCanStayDeployed ? 0 : prevCost);
  if (projectedAfterDockingPrev > cp.max) {
    return {
      state,
      ok: false,
      error: `Points de commandement insuffisants pour déployer ${target.name} (${targetCost} PC requis). Mettez un escorteur en réserve d’abord.`,
    };
  }

  const nextShips: FleetShipEntry[] = state.fleet.ships.map((ship) => {
    if (ship.id === shipId) {
      return {
        ...ship,
        assignment: 'flagship',
        role: 'flagship',
        captainId: null,
      };
    }
    if (ship.id === state.fleet.activeId) {
      if (prevCanStayDeployed) {
        return {
          ...ship,
          assignment: 'deployed',
          role: 'escort',
        };
      }
      return {
        ...ship,
        assignment: 'docked',
        role: 'reserve',
      };
    }
    return ship;
  });

  // Assign a free captain to the previous flagship if it stayed deployed without one
  const finalShips = nextShips.map((ship) => {
    if (ship.id === state.fleet.activeId && ship.assignment === 'deployed' && !ship.captainId) {
      return {
        ...ship,
        captainId: findFirstFreeCaptainId(nextShips),
      };
    }
    return ship;
  });

  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        activeId: shipId,
        ships: finalShips,
      },
    },
    ok: true,
    notice: `Vous prenez les commandes de ${target.name}.`,
  };
}

export function setShipAssignment(
  state: GameState,
  shipId: string,
  assignment: FleetShipAssignment,
): FleetActionResult {
  if (assignment === 'flagship') {
    return selectFlagship(state, shipId);
  }
  const target = state.fleet.ships.find((s) => s.id === shipId);
  if (!target) return { state, ok: false, error: 'Vaisseau introuvable.' };

  if (shipId === state.fleet.activeId) {
    return {
      state,
      ok: false,
      error: 'Désignez un autre vaisseau amiral avant de retirer celui-ci du pilotage.',
    };
  }

  if (assignment === 'deployed') {
    if (target.status === 'wreck' || target.status === 'disabled_cruiser' || target.hullPct <= 0) {
      return {
        state,
        ok: false,
        error: 'Un vaisseau hors service ne peut pas rejoindre la formation.',
      };
    }
    if (target.assignment !== 'deployed') {
      const cp = computeCommandPoints(state);
      const cost = getShipCommandCost(target);
      if (cp.used + cost > cp.max) {
        return {
          state,
          ok: false,
          error: `Capacité de commandement insuffisante (${cost} PC requis, ${Math.max(0, cp.available)} PC libres).`,
        };
      }
    }
    const freeCaptain = target.captainId ?? findFirstFreeCaptainId(state.fleet.ships);
    const nextRole: FleetShipRole =
      target.role === 'reserve' || target.role === 'flagship' ? 'escort' : target.role;

    return {
      state: {
        ...state,
        fleet: {
          ...state.fleet,
          ships: state.fleet.ships.map((s) =>
            s.id === shipId
              ? { ...s, assignment: 'deployed', role: nextRole, captainId: freeCaptain }
              : s,
          ),
        },
      },
      ok: true,
      notice: `${target.name} affecté à la formation active.`,
    };
  }

  // assignment === 'docked'
  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        ships: state.fleet.ships.map((s) =>
          s.id === shipId ? { ...s, assignment: 'docked', role: 'reserve' } : s,
        ),
      },
    },
    ok: true,
    notice: `${target.name} placé en réserve au hangar.`,
  };
}

export function setShipRole(
  state: GameState,
  shipId: string,
  role: FleetShipRole,
): FleetActionResult {
  const target = state.fleet.ships.find((s) => s.id === shipId);
  if (!target) return { state, ok: false, error: 'Vaisseau introuvable.' };

  if (shipId === state.fleet.activeId) {
    return {
      state,
      ok: false,
      error: 'Votre vaisseau amiral reste toujours en pilotage direct.',
    };
  }

  if (role === 'flagship') {
    return selectFlagship(state, shipId);
  }
  if (role === 'reserve') {
    return setShipAssignment(state, shipId, 'docked');
  }

  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        ships: state.fleet.ships.map((s) => (s.id === shipId ? { ...s, role } : s)),
      },
    },
    ok: true,
  };
}

export function assignShipCaptain(
  state: GameState,
  shipId: string,
  captainId: string | null,
): FleetActionResult {
  const target = state.fleet.ships.find((s) => s.id === shipId);
  if (!target) return { state, ok: false, error: 'Vaisseau introuvable.' };

  if (shipId === state.fleet.activeId) {
    return {
      state,
      ok: false,
      error: 'Vous pilotez personnellement le vaisseau amiral.',
    };
  }

  if (captainId !== null && !REBEL_CAPTAIN_BY_ID[captainId]) {
    return { state, ok: false, error: 'Officier inconnu.' };
  }

  // Transfer cleanly if the captain was commanding another ship
  const nextShips = state.fleet.ships.map((ship) => {
    if (ship.id === shipId) {
      return { ...ship, captainId };
    }
    if (captainId !== null && ship.captainId === captainId) {
      return { ...ship, captainId: null };
    }
    return ship;
  });

  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        ships: nextShips,
      },
    },
    ok: true,
  };
}

export function setFleetFormation(
  state: GameState,
  formation: FleetFormation,
  spacing?: FleetSpacing,
): GameState {
  return {
    ...state,
    fleet: {
      ...state.fleet,
      formation,
      spacing: spacing ?? state.fleet.spacing,
    },
  };
}

export function renameFleetShip(state: GameState, shipId: string, rawName: string): GameState {
  const clean = rawName.trim().slice(0, 24);
  if (!clean) return state;
  return {
    ...state,
    fleet: {
      ...state.fleet,
      ships: state.fleet.ships.map((s) => {
        if (s.id !== shipId) return s;
        return {
          ...s,
          name: clean,
          blueprint: { ...s.blueprint, presetName: clean },
        };
      }),
    },
  };
}

/**
 * Purchases a deterministic Rebel ship from the shipyard, spending resources
 * and placing it into an open hangar bay.
 */
export function requiredHullPlan(id: ShipClassId): string | null {
  if (id === 'fighter') return null;
  return id === 'destroyer' ? 'plan_cruiser' : 'plan_' + id;
}

export function hullLimit(id: ShipClassId) {
  return SHIP_CLASSES[id].scaleRange[1];
}

export function fitsHull(id: ShipClassId, bp: FleetShipEntry['blueprint']) {
  return Number.isFinite(bp.scale) && bp.scale <= hullLimit(id) &&
    (!bp.isCarrier || SHIP_CLASSES[id].isCarrier) &&
    (bp.mode === 'custom' || id === 'fighter');
}

export function buyFleetShip(
  state: GameState,
  shipClass: ShipClassId,
  customSeed?: number,
): FleetActionResult {
  const plan = requiredHullPlan(shipClass);
  if (plan && !state.progression.unlockedPlans?.includes(plan)) {
    return { state, ok: false, error: 'Débloquez le plan dans l’atelier avant la construction.' };
  }
  if (state.fleet.ships.length >= state.fleet.unlockedSlots) {
    const canUnlockMore = state.fleet.unlockedSlots < MAX_FLEET_SLOTS;
    return {
      state,
      ok: false,
      error: canUnlockMore
        ? 'Toutes vos baies de hangar sont occupées. Débloquez une baie supplémentaire ou vendez un vaisseau.'
        : 'Capacité maximale de la flotte atteinte.',
    };
  }

  const cost = SHIPYARD_BUY_COSTS[shipClass];
  if (!canAfford(state.resources, cost)) {
    return {
      state,
      ok: false,
      error: 'Ressources insuffisantes pour acquérir cette classe de vaisseau.',
    };
  }

  const nextCounter = state.fleet.purchaseCounter + 1;
  const classIndex = SHIP_CLASS_ORDER.indexOf(shipClass) + 1;
  const universeHash = hashString(state.sectors.universeSeed || 'ASTRAEA-001');
  const seed =
    customSeed !== undefined
      ? hashInt(customSeed)
      : hashInt(universeHash ^ (nextCounter * 2654435761) ^ (classIndex * 40503));

  const spec = generateFactionShipSpec('rebels', shipClass, seed);
  const id = `reb-${shipClass}-${nextCounter}-${(seed & 0xffff).toString(16)}`;
  const existingNames = new Set(state.fleet.ships.map((s) => s.name));
  const shipName = (
    existingNames.has(spec.displayName)
      ? `${spec.displayName} ${nextCounter}`
      : spec.displayName
  ).slice(0, 24);

  // Factory finishes keep combat roles readable at a distance.
  const finish = shipClass === 'cruiser'
    ? { primaryColor: '#253448', armorColor: '#acbbc4', accentColor: '#ffac50', liveryPattern: 2, hullLights: 15, finStyle: 5, finish: 2 }
    : shipClass === 'fighter'
    ? { primaryColor: '#dce4ec', armorColor: '#293951', accentColor: '#11cce8', liveryPattern: 4, finish: 1 }
    : spec.classSpec.isCapital
    ? { primaryColor: '#202937', armorColor: '#586677', accentColor: '#ff5b42', liveryPattern: 3, hullLights: 14, finish: 2 }
    : { primaryColor: '#566e82', armorColor: '#ced6d8', accentColor: '#f68b39', liveryPattern: 1 };
  const blueprint = { ...spec.blueprint, ...finish, presetName: shipName };
  const code = encodeShipCode(blueprint);

  const cp = computeCommandPoints(state);
  const shipCost = SHIP_COMMAND_COST[shipClass];
  const autoDeploy = cp.used + shipCost <= cp.max;
  const assignedCaptain = autoDeploy ? findFirstFreeCaptainId(state.fleet.ships) : null;

  const entry: FleetShipEntry = {
    id,
    name: shipName,
    blueprint,
    code,
    shipClass,
    status: 'operational',
    hullPct: 100,
    captainId: assignedCaptain,
    role: autoDeploy ? (shipClass === 'cruiser' ? 'support' : shipClass === 'destroyer' ? 'screen' : 'escort') : 'reserve',
    assignment: autoDeploy ? 'deployed' : 'docked',
    subsystems: createFullSubsystems(),
  };

  return {
    state: {
      ...state,
      resources: spendResources(state.resources, cost),
      fleet: {
        ...state.fleet,
        purchaseCounter: nextCounter,
        ships: [...state.fleet.ships, entry],
      },
    },
    ok: true,
    notice: autoDeploy
      ? `${shipName} livré et intégré à la formation active.`
      : `${shipName} livré en réserve au hangar (PC insuffisants pour le déploiement immédiat).`,
  };
}

/**
 * Sells a ship from the fleet, refunding resources based on class and hull condition.
 * Refuses to sell the last ship of the fleet.
 */
export function sellFleetShip(state: GameState, shipId: string): FleetActionResult {
  if (state.fleet.ships.length <= 1) {
    return {
      state,
      ok: false,
      error: 'Impossible de vendre votre dernier vaisseau.',
    };
  }
  const target = state.fleet.ships.find((s) => s.id === shipId);
  if (!target) {
    return { state, ok: false, error: 'Vaisseau introuvable.' };
  }

  const refund = getShipSellValue(target.shipClass, target.hullPct);
  const remaining = state.fleet.ships.filter((s) => s.id !== shipId);

  let nextActiveId = state.fleet.activeId;
  let nextShips = remaining;

  if (state.fleet.activeId === shipId) {
    const promoted =
      remaining.find((s) => s.status !== 'wreck' && s.status !== 'disabled_cruiser' && s.hullPct > 0) ??
      remaining[0];
    nextActiveId = promoted.id;
    nextShips = remaining.map((s) =>
      s.id === promoted.id
        ? { ...s, assignment: 'flagship', role: 'flagship', captainId: null }
        : s,
    );
  }

  return {
    state: {
      ...state,
      resources: addResources(state.resources, refund),
      fleet: {
        ...state.fleet,
        activeId: nextActiveId,
        ships: nextShips,
      },
    },
    ok: true,
    notice: `${target.name} vendu. Ressources versées en soute.`,
  };
}
