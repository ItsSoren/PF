/**
 * Hyperspace flee mechanics (Prompt 19):
 * - Charge duration scaled deterministically by the piloted ship class
 * - Interruptions freeze the charge when hit
 * - Recalling embarked fighters/corvettes on flee confirmation
 * - Units that fail to dock before the jump remain stranded in the sector
 * - Structured post-flee summary report
 */

import type { ShipClassId } from './enemyShipGenerator';

export const HYPERSPACE_FLEE_CHARGE_BY_CLASS: Record<ShipClassId, number> = {
  fighter: 8,
  bomber: 10,
  corvette: 12,
  frigate: 18,
  cruiser: 26,
  destroyer: 30,
  carrier: 32,
  dreadnought: 36,
};

export interface HyperspaceFleeReport {
  shipClass: ShipClassId;
  chargeSec: number;
  elapsedSec: number;
  interruptedCount: number;
  fightersRecalled: number;
  fightersRecovered: number;
  unitsLeftBehind: string[];
  lostCargoSummary: string;
  hullDamagePct: number;
  sectorName: string;
  timestamp: number;
}

export function getHyperspaceFleeChargeSec(shipClass: ShipClassId): number {
  return HYPERSPACE_FLEE_CHARGE_BY_CLASS[shipClass] ?? 14;
}

export function resolveHyperspaceFleeOutcome(params: {
  shipClass: ShipClassId;
  chargeSec: number;
  elapsedSec: number;
  interruptedCount: number;
  fightersRecalled: number;
  unitsOutsideLabels: string[];
  lostCargoSummary: string;
  hullDamagePct: number;
  sectorName: string;
  timestamp?: number;
}): HyperspaceFleeReport {
  const recalled = Math.max(0, Math.trunc(params.fightersRecalled));
  const leftLabels = [...params.unitsOutsideLabels];
  const recovered = Math.max(0, recalled - leftLabels.length);
  return {
    shipClass: params.shipClass,
    chargeSec: Math.max(1, Math.round(params.chargeSec)),
    elapsedSec: Math.max(0, Math.round(params.elapsedSec)),
    interruptedCount: Math.max(0, Math.trunc(params.interruptedCount)),
    fightersRecalled: recalled,
    fightersRecovered: recovered,
    unitsLeftBehind: leftLabels,
    lostCargoSummary: params.lostCargoSummary || 'Aucune perte',
    hullDamagePct: Math.max(0, Math.min(100, Math.round(params.hullDamagePct))),
    sectorName: params.sectorName || 'Secteur inconnu',
    timestamp: params.timestamp ?? Date.now(),
  };
}

export function formatFleeReportHeadline(report: HyperspaceFleeReport): string {
  const base =
    report.unitsLeftBehind.length > 0
      ? `Saut effectué · ${report.unitsLeftBehind.length} unité(s) restée(s) sur place`
      : 'Fuite en hypersaut réussie';
  return report.interruptedCount > 0
    ? `${base} (${report.interruptedCount} interruption${report.interruptedCount > 1 ? 's' : ''})`
    : base;
}
