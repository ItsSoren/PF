/**
 * Cruiser Repair Bay domain logic for AISPACESLOP.
 *
 * Implements per REGLES.md:
 * - Each of the 7 ship subsystems repairs individually with a provisional resource cost
 *   and real-time duration scaled deterministically by ship class and missing integrity.
 * - Ships must be docked in the hangar (`assignment === 'docked'`) to start or advance repairs.
 * - Shared repair queue with priority ordering (critique / haute / normale / basse),
 *   manual reordering, cancellation with fair refund, and "Tout réparer".
 * - When a disabled cruiser receives minimum repairs (`propulsion > 0 || reactor > 0`),
 *   it leaves the `'disabled_cruiser'` state cleanly.
 * - Zero Math.random() anywhere.
 */

import { ECONOMY_CONFIG } from './economyConfig';
import type { ShipClassId } from './enemyShipGenerator';
import {
  addResources,
  canAfford,
  RESOURCE_ORDER,
  spendResources,
  type FleetShipEntry,
  type FleetShipStatus,
  type ResourceCargo,
} from './gameProgression';
import type { GameState } from './gameState';
import {
  averageSubsystemsPct,
  cloneSubsystems,
  CRUISER_RECOVERY_MIN_PCT,
  isCruiserRecovered,
  SUBSYSTEM_DEFS,
  SUBSYSTEM_ORDER,
  type ShipSubsystems,
  type SubsystemId,
} from './shipSubsystems';

export type RepairPriority = 'critical' | 'high' | 'normal' | 'low';
export type RepairJobStatus = 'active' | 'queued';

export interface RepairQueueItem {
  id: string;
  shipId: string;
  subsystemId: SubsystemId;
  priority: RepairPriority;
  status: RepairJobStatus;
  cost: Partial<ResourceCargo>;
  durationSec: number;
  remainingSec: number;
  startPct: number;
  targetPct: number;
  createdAt: number;
}

export interface RepairEstimate {
  subsystemId: SubsystemId;
  currentPct: number;
  targetPct: number;
  missingPct: number;
  cost: Partial<ResourceCargo>;
  durationSec: number;
  isProvisional: true;
}

export interface ShipAllRepairEstimate {
  shipId: string;
  items: RepairEstimate[];
  totalCost: Partial<ResourceCargo>;
  totalDurationSec: number;
  damagedCount: number;
  alreadyQueuedCount: number;
}

export interface RepairActionResult {
  state: GameState;
  ok: boolean;
  error?: string;
  notice?: string;
}

export interface RepairPriorityMeta {
  id: RepairPriority;
  label: string;
  rank: number;
  textClass: string;
  borderClass: string;
}

export const REPAIR_PRIORITY_ORDER: readonly RepairPriority[] = [
  'critical',
  'high',
  'normal',
  'low',
];

export const REPAIR_PRIORITIES: Record<RepairPriority, RepairPriorityMeta> = {
  critical: {
    id: 'critical',
    label: 'Critique',
    rank: 0,
    textClass: 'text-rose-300',
    borderClass: 'border-rose-400/55',
  },
  high: {
    id: 'high',
    label: 'Haute',
    rank: 1,
    textClass: 'text-amber-300',
    borderClass: 'border-amber-400/50',
  },
  normal: {
    id: 'normal',
    label: 'Normale',
    rank: 2,
    textClass: 'text-sky-300',
    borderClass: 'border-sky-300/45',
  },
  low: {
    id: 'low',
    label: 'Basse',
    rank: 3,
    textClass: 'text-slate-300',
    borderClass: 'border-slate-500/45',
  },
};

export const CLASS_REPAIR_MULT: Record<ShipClassId, number> = ECONOMY_CONFIG.repairClassMult;

/**
 * Real resource cost & duration for repairing a subsystem from 0% to 100%,
 * sourced exclusively from `ECONOMY_CONFIG.repairBaseBySubsystem`.
 */
const SUBSYSTEM_BASE_REPAIR = ECONOMY_CONFIG.repairBaseBySubsystem;

export function isShipInHangar(ship: Pick<FleetShipEntry, 'assignment'>): boolean {
  return ship.assignment === 'docked';
}

export function sumRepairCosts(costs: Array<Partial<ResourceCargo>>): Partial<ResourceCargo> {
  const total: Partial<ResourceCargo> = {};
  for (const key of RESOURCE_ORDER) {
    let acc = 0;
    for (const c of costs) {
      acc += Math.max(0, Math.round(c[key] ?? 0));
    }
    if (acc > 0) total[key] = acc;
  }
  return total;
}

export function scaleRepairCost(cost: Partial<ResourceCargo>, ratio: number): Partial<ResourceCargo> {
  const r = Math.max(0, Math.min(1, ratio));
  if (r <= 0) return {};
  const out: Partial<ResourceCargo> = {};
  for (const key of RESOURCE_ORDER) {
    const val = Math.round(cost[key] ?? 0);
    if (val > 0) {
      out[key] = Math.round(val * r);
    }
  }
  return out;
}

export function formatDurationCompact(totalSec: number): string {
  const sec = Math.max(0, Math.ceil(totalSec));
  if (sec < 60) return `${sec} s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return s === 0 ? `${m} min` : `${m} min ${s.toString().padStart(2, '0')} s`;
}

/**
 * Deterministic provisional estimate for repairing a single subsystem to `targetPct`.
 */
export function estimateSubsystemRepair(
  shipClass: ShipClassId,
  subsystemId: SubsystemId,
  currentPct: number,
  targetPct = 100,
): RepairEstimate {
  const clampedCur = Math.max(0, Math.min(100, Math.round(currentPct)));
  const clampedTarget = Math.max(clampedCur, Math.min(100, Math.round(targetPct)));
  const missingPct = clampedTarget - clampedCur;
  if (missingPct <= 0) {
    return {
      subsystemId,
      currentPct: clampedCur,
      targetPct: clampedTarget,
      missingPct: 0,
      cost: {},
      durationSec: 0,
      isProvisional: true,
    };
  }

  const base = SUBSYSTEM_BASE_REPAIR[subsystemId];
  const mult = (CLASS_REPAIR_MULT[shipClass] ?? 1) * (missingPct / 100);
  const cost: Partial<ResourceCargo> = {};
  if (base.alliages > 0) cost.alliages = Math.max(1, Math.ceil(base.alliages * mult));
  if (base.composants > 0) cost.composants = Math.max(1, Math.ceil(base.composants * mult));
  if (base.carburant > 0) cost.carburant = Math.max(1, Math.ceil(base.carburant * mult));
  if (base.quantique > 0 && (missingPct >= 40 || clampedCur === 0)) {
    cost.quantique = Math.max(
      1,
      Math.ceil(base.quantique * (CLASS_REPAIR_MULT[shipClass] * 0.5) * (missingPct / 100)),
    );
  }
  cost.credits = Math.max(10, Math.ceil(base.credits * mult));

  const durationSec = Math.max(4, Math.round(base.durationSec * mult));

  return {
    subsystemId,
    currentPct: clampedCur,
    targetPct: clampedTarget,
    missingPct,
    cost,
    durationSec,
    isProvisional: true,
  };
}

/**
 * Computes the combined estimate for repairing every damaged subsystem of `ship`
 * that is not already present in the repair queue.
 */
export function estimateAllSubsystemsRepair(
  ship: FleetShipEntry,
  queue: readonly RepairQueueItem[],
): ShipAllRepairEstimate {
  const queuedSet = new Set(
    queue.filter((q) => q.shipId === ship.id).map((q) => q.subsystemId),
  );
  const items: RepairEstimate[] = [];
  let damagedCount = 0;
  let alreadyQueuedCount = 0;

  for (const id of SUBSYSTEM_ORDER) {
    const pct = ship.subsystems[id];
    if (pct < 100) {
      damagedCount += 1;
      if (queuedSet.has(id)) {
        alreadyQueuedCount += 1;
        continue;
      }
      items.push(estimateSubsystemRepair(ship.shipClass, id, pct, 100));
    }
  }

  return {
    shipId: ship.id,
    items,
    totalCost: sumRepairCosts(items.map((i) => i.cost)),
    totalDurationSec: items.reduce((acc, i) => acc + i.durationSec, 0),
    damagedCount,
    alreadyQueuedCount,
  };
}

/**
 * Keeps the single active repair job at the front (if valid) and orders queued jobs
 * strictly by priority rank (`critical` -> `high` -> `normal` -> `low`), preserving
 * relative order within the same priority.
 */
export function normalizeRepairQueue(
  queue: readonly RepairQueueItem[],
  ships: readonly FleetShipEntry[],
): RepairQueueItem[] {
  const shipById = new Map(ships.map((s) => [s.id, s]));
  const alive = queue.filter((q) => {
    const ship = shipById.get(q.shipId);
    return Boolean(ship) && q.remainingSec > 0 && ship!.subsystems[q.subsystemId] < q.targetPct;
  });

  if (alive.length === 0) return [];

  // Keep existing active item if its ship is still docked; otherwise pick the highest-priority docked item
  const activeIdx = alive.findIndex(
    (q) => q.status === 'active' && isShipInHangar(shipById.get(q.shipId)!),
  );
  let activeItem: RepairQueueItem | null = null;
  const rest: RepairQueueItem[] = [];

  if (activeIdx >= 0) {
    activeItem = alive[activeIdx];
    for (let i = 0; i < alive.length; i++) {
      if (i !== activeIdx) rest.push({ ...alive[i], status: 'queued' });
    }
  } else {
    for (const item of alive) rest.push({ ...item, status: 'queued' });
  }

  rest.sort((a, b) => {
    const rDiff = REPAIR_PRIORITIES[a.priority].rank - REPAIR_PRIORITIES[b.priority].rank;
    if (rDiff !== 0) return rDiff;
    return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  });

  if (!activeItem) {
    const firstDockedIdx = rest.findIndex((q) => isShipInHangar(shipById.get(q.shipId)!));
    if (firstDockedIdx >= 0) {
      activeItem = { ...rest[firstDockedIdx], status: 'active' };
      rest.splice(firstDockedIdx, 1);
    }
  }

  return activeItem ? [{ ...activeItem, status: 'active' }, ...rest] : rest;
}

function makeRepairItemId(shipId: string, subsystemId: SubsystemId, now: number, salt: number): string {
  return `rep-${shipId.slice(0, 12)}-${subsystemId}-${Math.trunc(now)}-${salt}`;
}

function recomputeShipStatusAfterRepair(ship: FleetShipEntry): FleetShipEntry {
  const avg = averageSubsystemsPct(ship.subsystems);
  const nextHullPct = Math.max(ship.hullPct, avg);
  let status: FleetShipStatus = ship.status;
  if (ship.shipClass === 'cruiser' && status === 'disabled_cruiser') {
    // Prompt 9: un croiseur immobilisé reste immobile et inattaquable jusqu'à 20 % de propulsion ET de réacteur.
    if (isCruiserRecovered(ship.subsystems)) {
      status = nextHullPct >= 85 && avg >= 85 ? 'operational' : 'damaged';
    }
  } else if (avg >= 100 && nextHullPct >= 99) {
    status = 'operational';
  } else if (avg > 0 && status === 'wreck') {
    status = 'damaged';
  } else if (avg >= 85 && nextHullPct >= 85) {
    status = 'operational';
  } else if (avg > 0) {
    status = 'damaged';
  }
  return {
    ...ship,
    hullPct: Math.min(100, Math.round(nextHullPct)),
    status,
  };
}

/**
 * Free, slow emergency repair restoring ONLY propulsion & reactor up to 20 %.
 * Designed so a stranded cruiser (or ship) can recover mobility without soft-locking.
 */
export const EMERGENCY_REPAIR_TARGET_PCT = CRUISER_RECOVERY_MIN_PCT;
export const EMERGENCY_REPAIR_RATE_PCT_PER_SEC = 1.6; // 0 % -> 20 % in ~12.5 s

export function canRunEmergencyRepair(subsystems: Pick<ShipSubsystems, 'propulsion' | 'reactor'>): boolean {
  return (
    subsystems.propulsion < EMERGENCY_REPAIR_TARGET_PCT ||
    subsystems.reactor < EMERGENCY_REPAIR_TARGET_PCT
  );
}

export function stepEmergencyRepair(
  subsystems: ShipSubsystems,
  dtSec: number,
  ratePctPerSec = EMERGENCY_REPAIR_RATE_PCT_PER_SEC,
): { subsystems: ShipSubsystems; changed: boolean; recovered: boolean } {
  if (dtSec <= 0 || !canRunEmergencyRepair(subsystems)) {
    return {
      subsystems,
      changed: false,
      recovered: isCruiserRecovered(subsystems),
    };
  }
  const delta = Math.max(0, dtSec * ratePctPerSec);
  const nextProp =
    subsystems.propulsion < EMERGENCY_REPAIR_TARGET_PCT
      ? Math.min(EMERGENCY_REPAIR_TARGET_PCT, subsystems.propulsion + delta)
      : subsystems.propulsion;
  const nextReactor =
    subsystems.reactor < EMERGENCY_REPAIR_TARGET_PCT
      ? Math.min(EMERGENCY_REPAIR_TARGET_PCT, subsystems.reactor + delta)
      : subsystems.reactor;

  const next: ShipSubsystems = {
    ...subsystems,
    propulsion: nextProp,
    reactor: nextReactor,
  };
  const wasRecovered = isCruiserRecovered(subsystems);
  const nowRecovered = isCruiserRecovered(next);
  return {
    subsystems: next,
    changed: nextProp !== subsystems.propulsion || nextReactor !== subsystems.reactor,
    recovered: !wasRecovered && nowRecovered,
  };
}

export function applyEmergencyRepairToShip(
  state: GameState,
  shipId: string,
  dtSec: number,
): { state: GameState; changed: boolean; recovered: boolean } {
  const idx = state.fleet.ships.findIndex((s) => s.id === shipId);
  if (idx < 0) return { state, changed: false, recovered: false };
  const ship = state.fleet.ships[idx];
  const step = stepEmergencyRepair(ship.subsystems, dtSec);
  if (!step.changed) return { state, changed: false, recovered: false };
  const updated = recomputeShipStatusAfterRepair({
    ...ship,
    subsystems: step.subsystems,
  });
  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        ships: state.fleet.ships.map((s, i) => (i === idx ? updated : s)),
      },
    },
    changed: true,
    recovered: step.recovered,
  };
}

/**
 * Enqueues repair for a single damaged subsystem of a docked ship.
 */
export function enqueueSubsystemRepair(
  state: GameState,
  shipId: string,
  subsystemId: SubsystemId,
  priority: RepairPriority = 'normal',
  now = Date.now(),
): RepairActionResult {
  const ship = state.fleet.ships.find((s) => s.id === shipId);
  if (!ship) {
    return { state, ok: false, error: 'Vaisseau introuvable.' };
  }
  if (!isShipInHangar(ship)) {
    return {
      state,
      ok: false,
      error: `${ship.name} doit être au hangar pour lancer des réparations.`,
    };
  }
  if (state.repairQueue.some((q) => q.shipId === shipId && q.subsystemId === subsystemId)) {
    return {
      state,
      ok: false,
      error: `${SUBSYSTEM_DEFS[subsystemId].label} est déjà dans la file de réparation.`,
    };
  }
  const currentPct = ship.subsystems[subsystemId];
  if (currentPct >= 100) {
    return {
      state,
      ok: false,
      error: `${SUBSYSTEM_DEFS[subsystemId].label} est déjà opérationnel (100 %).`,
    };
  }

  const estimate = estimateSubsystemRepair(ship.shipClass, subsystemId, currentPct, 100);
  if (!canAfford(state.resources, estimate.cost)) {
    return {
      state,
      ok: false,
      error: 'Ressources insuffisantes pour lancer cette réparation.',
    };
  }

  const item: RepairQueueItem = {
    id: makeRepairItemId(shipId, subsystemId, now, state.repairQueue.length + 1),
    shipId,
    subsystemId,
    priority,
    status: 'queued',
    cost: estimate.cost,
    durationSec: estimate.durationSec,
    remainingSec: estimate.durationSec,
    startPct: currentPct,
    targetPct: 100,
    createdAt: Math.trunc(now),
  };

  const nextQueue = normalizeRepairQueue([...state.repairQueue, item], state.fleet.ships);
  return {
    state: {
      ...state,
      resources: spendResources(state.resources, estimate.cost),
      repairQueue: nextQueue,
    },
    ok: true,
    notice: `${SUBSYSTEM_DEFS[subsystemId].label} (${ship.name}) ajouté à la file · ${formatDurationCompact(estimate.durationSec)}.`,
  };
}

/**
 * Queues all damaged, unqueued subsystems of a docked ship ("Tout réparer").
 */
export function enqueueAllShipRepairs(
  state: GameState,
  shipId: string,
  priority: RepairPriority = 'normal',
  now = Date.now(),
): RepairActionResult {
  const ship = state.fleet.ships.find((s) => s.id === shipId);
  if (!ship) return { state, ok: false, error: 'Vaisseau introuvable.' };
  if (!isShipInHangar(ship)) {
    return {
      state,
      ok: false,
      error: `${ship.name} doit être au hangar pour lancer un carénage complet.`,
    };
  }

  const summary = estimateAllSubsystemsRepair(ship, state.repairQueue);
  if (summary.items.length === 0) {
    return {
      state,
      ok: false,
      error:
        summary.alreadyQueuedCount > 0
          ? 'Toutes les fonctions endommagées sont déjà en file.'
          : `${ship.name} est déjà à 100 % sur toutes ses fonctions.`,
    };
  }
  if (!canAfford(state.resources, summary.totalCost)) {
    return {
      state,
      ok: false,
      error: 'Ressources insuffisantes pour tout réparer en une fois.',
    };
  }

  const baseNow = Math.trunc(now);
  const newItems: RepairQueueItem[] = summary.items.map((est, idx) => ({
    id: makeRepairItemId(shipId, est.subsystemId, baseNow, state.repairQueue.length + idx + 1),
    shipId,
    subsystemId: est.subsystemId,
    priority,
    status: 'queued',
    cost: est.cost,
    durationSec: est.durationSec,
    remainingSec: est.durationSec,
    startPct: est.currentPct,
    targetPct: est.targetPct,
    createdAt: baseNow + idx,
  }));

  const nextQueue = normalizeRepairQueue([...state.repairQueue, ...newItems], state.fleet.ships);
  return {
    state: {
      ...state,
      resources: spendResources(state.resources, summary.totalCost),
      repairQueue: nextQueue,
    },
    ok: true,
    notice: `${newItems.length} fonction${newItems.length > 1 ? 's' : ''} ajoutée${newItems.length > 1 ? 's' : ''} pour ${ship.name} · ${formatDurationCompact(summary.totalDurationSec)}.`,
  };
}

/**
 * Changes the priority of a queued repair item and immediately re-sorts the queue.
 */
export function setRepairItemPriority(
  state: GameState,
  itemId: string,
  priority: RepairPriority,
): RepairActionResult {
  const exists = state.repairQueue.some((q) => q.id === itemId);
  if (!exists) return { state, ok: false, error: 'Tâche introuvable.' };

  const updated = state.repairQueue.map((q) => (q.id === itemId ? { ...q, priority } : q));
  return {
    state: {
      ...state,
      repairQueue: normalizeRepairQueue(updated, state.fleet.ships),
    },
    ok: true,
  };
}

/**
 * Moves a queued item one slot up or down inside the queued list.
 */
export function moveRepairItem(
  state: GameState,
  itemId: string,
  direction: 'up' | 'down',
): RepairActionResult {
  const idx = state.repairQueue.findIndex((q) => q.id === itemId);
  if (idx < 0) return { state, ok: false, error: 'Tâche introuvable.' };
  const target = state.repairQueue[idx];
  if (target.status === 'active') return { state, ok: false };

  const neighborIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (neighborIdx < 0 || neighborIdx >= state.repairQueue.length) {
    return { state, ok: true };
  }
  const neighbor = state.repairQueue[neighborIdx];
  if (neighbor.status === 'active') {
    // Promote the queued item directly above the active job cleanly
    const swapped = [...state.repairQueue];
    swapped[idx] = { ...neighbor, status: 'queued' };
    swapped[neighborIdx] = { ...target, status: 'active' };
    return { state: { ...state, repairQueue: swapped }, ok: true };
  }

  // Swap positions cleanly and ensure deterministic sorting even on identical createdAt values
  const copy = [...state.repairQueue];
  const nextPriority = neighbor.priority;
  const movedTarget: RepairQueueItem = { ...target, priority: nextPriority };
  copy[idx] = neighbor;
  copy[neighborIdx] = movedTarget;

  // Normalize createdAt values across queued items sharing the target priority so the new order sticks
  let minTs = Infinity;
  for (const q of copy) {
    if (q.status === 'queued' && q.priority === nextPriority) {
      if (q.createdAt < minTs) minTs = q.createdAt;
    }
  }
  const baseTs = Number.isFinite(minTs) ? minTs : 1;
  let step = 0;
  const reindexed = copy.map((q) => {
    if (q.status === 'queued' && q.priority === nextPriority) {
      const item = { ...q, createdAt: baseTs + step };
      step += 1;
      return item;
    }
    return q;
  });

  return {
    state: {
      ...state,
      repairQueue: normalizeRepairQueue(reindexed, state.fleet.ships),
    },
    ok: true,
  };
}

/**
 * Cancels a repair item and refunds 100% of queued cost or the proportional remaining cost.
 */
export function cancelRepairItem(state: GameState, itemId: string): RepairActionResult {
  const item = state.repairQueue.find((q) => q.id === itemId);
  if (!item) return { state, ok: false, error: 'Tâche introuvable.' };

  const remainingRatio =
    item.status === 'active'
      ? Math.max(0, Math.min(1, item.remainingSec / Math.max(1, item.durationSec)))
      : 1;
  const refund = scaleRepairCost(item.cost, remainingRatio);
  const rest = state.repairQueue.filter((q) => q.id !== itemId);

  return {
    state: {
      ...state,
      resources: addResources(state.resources, refund),
      repairQueue: normalizeRepairQueue(rest, state.fleet.ships),
    },
    ok: true,
    notice: `${SUBSYSTEM_DEFS[item.subsystemId].label} annulé — ressources remboursées.`,
  };
}

/**
 * Cancels every item in the repair queue and refunds remaining resources.
 */
export function clearRepairQueue(state: GameState): RepairActionResult {
  if (state.repairQueue.length === 0) return { state, ok: true };
  const refunds = state.repairQueue.map((item) => {
    const ratio =
      item.status === 'active'
        ? Math.max(0, Math.min(1, item.remainingSec / Math.max(1, item.durationSec)))
        : 1;
    return scaleRepairCost(item.cost, ratio);
  });
  return {
    state: {
      ...state,
      resources: addResources(state.resources, sumRepairCosts(refunds)),
      repairQueue: [],
    },
    ok: true,
    notice: 'File de réparation vidée et ressources restituées.',
  };
}

/**
 * Advances the active repair job by `dtSec` real-time seconds.
 * Only repairs ships currently docked in the hangar (`assignment === 'docked'`).
 */
export function tickRepairQueue(
  state: GameState,
  dtSec: number,
): { state: GameState; completed: Array<{ shipName: string; subsystemLabel: string }> } {
  if (state.repairQueue.length === 0 || dtSec <= 0) {
    return { state, completed: [] };
  }

  let budget = dtSec;
  let queue = normalizeRepairQueue(state.repairQueue, state.fleet.ships);
  let ships = state.fleet.ships;
  let mutated = false;
  const completed: Array<{ shipName: string; subsystemLabel: string }> = [];

  while (budget > 0 && queue.length > 0 && queue[0].status === 'active') {
    const active = queue[0];
    const shipIdx = ships.findIndex((s) => s.id === active.shipId);
    if (shipIdx < 0) {
      queue = normalizeRepairQueue(queue.slice(1), ships);
      mutated = true;
      continue;
    }
    const ship = ships[shipIdx];
    if (!isShipInHangar(ship)) {
      queue = normalizeRepairQueue(queue, ships);
      mutated = true;
      break;
    }

    mutated = true;
    if (budget >= active.remainingSec) {
      budget -= active.remainingSec;
      const nextSubsystems = cloneSubsystems(ship.subsystems);
      nextSubsystems[active.subsystemId] = active.targetPct;
      const repairedShip = recomputeShipStatusAfterRepair({
        ...ship,
        subsystems: nextSubsystems,
      });
      ships = ships.map((s, i) => (i === shipIdx ? repairedShip : s));
      completed.push({
        shipName: ship.name,
        subsystemLabel: SUBSYSTEM_DEFS[active.subsystemId].label,
      });
      queue = normalizeRepairQueue(queue.slice(1), ships);
    } else {
      const nextRemaining = Math.max(0, active.remainingSec - budget);
      budget = 0;
      const progress = 1 - nextRemaining / Math.max(1, active.durationSec);
      const interpolatedPct = Math.min(
        active.targetPct,
        Math.max(
          ship.subsystems[active.subsystemId],
          Math.floor(active.startPct + (active.targetPct - active.startPct) * progress),
        ),
      );
      if (interpolatedPct > ship.subsystems[active.subsystemId]) {
        const nextSubsystems = cloneSubsystems(ship.subsystems);
        nextSubsystems[active.subsystemId] = interpolatedPct;
        const updatedShip = recomputeShipStatusAfterRepair({
          ...ship,
          subsystems: nextSubsystems,
        });
        ships = ships.map((s, i) => (i === shipIdx ? updatedShip : s));
      }
      queue = [{ ...active, remainingSec: nextRemaining }, ...queue.slice(1)];
    }
  }

  if (!mutated) {
    return { state, completed };
  }

  return {
    state: {
      ...state,
      fleet: {
        ...state.fleet,
        ships,
      },
      repairQueue: queue,
    },
    completed,
  };
}
