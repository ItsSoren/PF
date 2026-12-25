import React, { useEffect, useMemo, useState } from 'react';
import {
  Anchor,
  ChevronDown,
  ChevronUp,
  Clock,
  Hammer,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { SHIP_CLASSES } from '../engine/enemyShipGenerator';
import {
  canAfford,
  RESOURCE_META,
  RESOURCE_ORDER,
  type ResourceCargo,
} from '../engine/gameProgression';
import type { GameState } from '../engine/gameState';
import {
  canRunEmergencyRepair,
  EMERGENCY_REPAIR_TARGET_PCT,
  estimateAllSubsystemsRepair,
  estimateSubsystemRepair,
  formatDurationCompact,
  isShipInHangar,
  REPAIR_PRIORITIES,
  REPAIR_PRIORITY_ORDER,
  type RepairPriority,
} from '../engine/repairBay';
import {
  averageSubsystemsPct,
  getSubsystemTier,
  getSubsystemTierMeta,
  SUBSYSTEM_DEFS,
  SUBSYSTEM_ORDER,
  type SubsystemId,
} from '../engine/shipSubsystems';
import { ShipSubsystemSchematic } from './ShipSubsystemSchematic';

interface CruiserRepairModalProps {
  open: boolean;
  gameState: GameState;
  initialShipId?: string | null;
  feedback?: { tone: 'ok' | 'error'; text: string } | null;
  onClearFeedback: () => void;
  onClose: () => void;
  onRecallToHangar: (shipId: string) => void;
  onRepairSubsystem: (shipId: string, subsystemId: SubsystemId, priority: RepairPriority) => void;
  onRepairAll: (shipId: string, priority: RepairPriority) => void;
  onSetPriority: (itemId: string, priority: RepairPriority) => void;
  onMoveItem: (itemId: string, direction: 'up' | 'down') => void;
  onCancelItem: (itemId: string) => void;
  onClearQueue: () => void;
  onEmergencyRepair?: (shipId: string) => void;
  emergencyRepairShipId?: string | null;
}

function CostChips({
  cost,
  cargo,
}: {
  cost: Partial<ResourceCargo>;
  cargo: ResourceCargo;
}) {
  const entries = RESOURCE_ORDER.filter((k) => (cost[k] ?? 0) > 0);
  if (entries.length === 0) {
    return <span className="text-[11px] text-slate-400">Aucun coût</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] tabular-nums">
      {entries.map((k) => {
        const need = Math.round(cost[k] ?? 0);
        const have = cargo[k] ?? 0;
        const ok = have >= need;
        const meta = RESOURCE_META[k];
        return (
          <span
            key={k}
            className={ok ? 'text-slate-200' : 'font-semibold text-rose-300'}
            title={`${meta.label} : ${cargo[k]} disponibles / ${need} requis`}
          >
            <span style={{ color: ok ? meta.color : '#FDA4AF' }}>{meta.short}</span> {need}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Cruiser Repair Bay workshop:
 * - Requires target ship to be docked in the hangar (`assignment === 'docked'`).
 * - Repairs each of the 7 subsystems independently with provisional cost & duration.
 * - Priority-ordered repair queue, manual reorder, cancellation with refund, and "Tout réparer".
 */
export const CruiserRepairModal: React.FC<CruiserRepairModalProps> = ({
  open,
  gameState,
  initialShipId = null,
  feedback = null,
  onClearFeedback,
  onClose,
  onRecallToHangar,
  onRepairSubsystem,
  onRepairAll,
  onSetPriority,
  onMoveItem,
  onCancelItem,
  onClearQueue,
  onEmergencyRepair,
  emergencyRepairShipId = null,
}) => {
  const ships = gameState.fleet.ships;
  const cargo = gameState.resources;
  const queue = gameState.repairQueue;

  const [selectedShipId, setSelectedShipId] = useState<string>(() => {
    if (initialShipId && ships.some((s) => s.id === initialShipId)) return initialShipId;
    const firstDockedDamaged = ships.find(
      (s) => isShipInHangar(s) && averageSubsystemsPct(s.subsystems) < 100,
    );
    const firstDocked = ships.find((s) => isShipInHangar(s));
    return firstDockedDamaged?.id ?? firstDocked?.id ?? ships[0]?.id ?? '';
  });
  const [selectedSubsystemId, setSelectedSubsystemId] = useState<SubsystemId | null>('propulsion');
  const [defaultPriority, setDefaultPriority] = useState<RepairPriority>('normal');
  const [rowPriorities, setRowPriorities] = useState<Partial<Record<SubsystemId, RepairPriority>>>({});

  useEffect(() => {
    if (open && initialShipId && ships.some((s) => s.id === initialShipId)) {
      setSelectedShipId(initialShipId);
    }
  }, [open, initialShipId, ships]);

  useEffect(() => {
    if (!ships.some((s) => s.id === selectedShipId) && ships.length > 0) {
      setSelectedShipId(ships[0].id);
    }
  }, [ships, selectedShipId]);

  const selectedShip = ships.find((s) => s.id === selectedShipId) ?? ships[0];
  const shipById = useMemo(() => new Map(ships.map((s) => [s.id, s])), [ships]);

  if (!open || !selectedShip) return null;

  const docked = isShipInHangar(selectedShip);
  const isFlagship = selectedShip.id === gameState.fleet.activeId;
  const allEstimate = estimateAllSubsystemsRepair(selectedShip, queue);
  const canAffordAll =
    docked && allEstimate.items.length > 0 && canAfford(cargo, allEstimate.totalCost);

  const shipQueueMap = new Map(
    queue.filter((q) => q.shipId === selectedShip.id).map((q) => [q.subsystemId, q]),
  );

  const totalQueueSec = queue.reduce((acc, q) => acc + Math.max(0, q.remainingSec), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-2 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Atelier de réparation du croiseur"
      onClick={onClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden border border-slate-700/80 bg-slate-950/96 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header + resource ledger */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700/75 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Wrench className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold tracking-wide text-slate-100 sm:text-base">
                Atelier de réparation du croiseur
              </h2>
              <p className="truncate text-[11px] text-slate-400">
                Coûts réels (alliages, composants, carburant) · File active : {queue.length}{' '}
                {queue.length > 1 ? 'tâches' : 'tâche'}
                {queue.length > 0 ? ` (${formatDurationCompact(totalQueueSec)})` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] tabular-nums">
            {RESOURCE_ORDER.map((k) => {
              const meta = RESOURCE_META[k];
              return (
                <span key={k} className="whitespace-nowrap">
                  <span className="font-semibold" style={{ color: meta.color }}>
                    {meta.short}
                  </span>{' '}
                  <span className="text-slate-100">{(cargo[k] ?? 0).toLocaleString('fr-FR')}</span>
                </span>
              );
            })}
            <button
              type="button"
              onClick={onClose}
              className="ml-1 flex items-center gap-1.5 border border-slate-600/80 bg-slate-900 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-200 transition-colors hover:border-sky-400/70 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Fermer</span>
            </button>
          </div>
        </header>

        {/* Feedback notice */}
        {feedback && (
          <div
            className={`flex items-center justify-between gap-2 border-b px-5 py-2 text-xs ${
              feedback.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-100'
                : 'border-rose-500/45 bg-rose-950/40 text-rose-100'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={onClearFeedback}
              className="text-[11px] font-semibold uppercase tracking-wider opacity-80 hover:opacity-100"
            >
              OK
            </button>
          </div>
        )}

        {/* Main 3-column workbench */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800/80 overflow-y-auto lg:grid-cols-[240px_minmax(0,1fr)_310px] lg:divide-x lg:divide-y-0">
          {/* Column 1: Hangar ship list */}
          <aside className="flex flex-col p-3.5">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
              Vaisseaux de la flotte
            </div>
            <div className="space-y-1.5">
              {ships.map((ship) => {
                const isSelected = ship.id === selectedShip.id;
                const inBay = isShipInHangar(ship);
                const avg = averageSubsystemsPct(ship.subsystems);
                const tierMeta = getSubsystemTierMeta(getSubsystemTier(avg));
                const jobsCount = queue.filter((q) => q.shipId === ship.id).length;
                return (
                  <button
                    key={ship.id}
                    type="button"
                    onClick={() => setSelectedShipId(ship.id)}
                    className={`w-full border px-3 py-2 text-left transition-colors ${
                      isSelected
                        ? 'border-amber-400/75 bg-slate-900'
                        : 'border-slate-800 bg-slate-950/60 hover:border-slate-600/80'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-slate-100">
                        {ship.name}
                      </span>
                      <span className={`shrink-0 text-[11px] font-semibold tabular-nums ${tierMeta.textClass}`}>
                        {avg} %
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                      <span className={inBay ? 'text-emerald-300' : 'text-amber-200/85'}>
                        {inBay
                          ? 'Au hangar'
                          : ship.id === gameState.fleet.activeId
                            ? 'Piloté (en vol)'
                            : 'En formation'}
                      </span>
                      {jobsCount > 0 && (
                        <span className="font-semibold tabular-nums text-sky-300">
                          {jobsCount} en file
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500">
                      {SHIP_CLASSES[ship.shipClass].label}
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Column 2: Selected ship schematic + 7 subsystems + Tout réparer */}
          <section className="flex min-w-0 flex-col gap-3 p-4">
            {/* Hangar docking gate banner */}
            {!docked ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border border-amber-500/45 bg-amber-950/35 px-3.5 py-2.5 text-xs text-amber-100">
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-amber-300">Hangar requis : </span>
                  {isFlagship
                    ? 'ce vaisseau est actuellement piloté. Sélectionnez un autre vaisseau amiral dans la Flotte pour le faire rentrer au hangar.'
                    : `${selectedShip.name} est actuellement en formation active. Rappelez-le au hangar pour réparer ses fonctions.`}
                </div>
                {!isFlagship && (
                  <button
                    type="button"
                    onClick={() => onRecallToHangar(selectedShip.id)}
                    className="flex shrink-0 items-center gap-1.5 border border-amber-300/65 bg-amber-400/18 px-3 py-1.5 text-[11px] font-semibold text-amber-50 hover:bg-amber-400/28"
                  >
                    <Anchor className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Rappeler au hangar</span>
                  </button>
                )}
              </div>
            ) : (
              selectedShip.status === 'disabled_cruiser' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border border-rose-500/45 bg-rose-950/35 px-3.5 py-2 text-xs text-rose-100">
                  <div>
                    <span className="font-semibold text-rose-300">Croiseur immobilisé (0 %) :</span>{' '}
                    hors d’atteinte jusqu’à {EMERGENCY_REPAIR_TARGET_PCT} % de propulsion et de réacteur.
                  </div>
                  {onEmergencyRepair && canRunEmergencyRepair(selectedShip.subsystems) && (
                    <button
                      type="button"
                      onClick={() => onEmergencyRepair(selectedShip.id)}
                      className={`shrink-0 border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        emergencyRepairShipId === selectedShip.id
                          ? 'border-emerald-300/65 bg-emerald-500/22 text-emerald-100 hover:bg-emerald-500/32'
                          : 'border-amber-300/65 bg-amber-500/18 text-amber-100 hover:bg-amber-500/28'
                      }`}
                    >
                      {emergencyRepairShipId === selectedShip.id
                        ? 'Interrompre l’urgence'
                        : `Réparation d’urgence (gratuite · ${EMERGENCY_REPAIR_TARGET_PCT} %)`}
                    </button>
                  )}
                </div>
              )
            )}
            {docked &&
              selectedShip.status !== 'disabled_cruiser' &&
              onEmergencyRepair &&
              canRunEmergencyRepair(selectedShip.subsystems) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border border-amber-400/40 bg-amber-950/25 px-3.5 py-2 text-xs text-amber-100">
                  <span>
                    Propulsion ({Math.round(selectedShip.subsystems.propulsion)} %) ou réacteur ({Math.round(selectedShip.subsystems.reactor)} %) sous {EMERGENCY_REPAIR_TARGET_PCT} %.
                  </span>
                  <button
                    type="button"
                    onClick={() => onEmergencyRepair(selectedShip.id)}
                    className={`shrink-0 border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      emergencyRepairShipId === selectedShip.id
                        ? 'border-emerald-300/65 bg-emerald-500/22 text-emerald-100 hover:bg-emerald-500/32'
                        : 'border-amber-300/65 bg-amber-500/18 text-amber-100 hover:bg-amber-500/28'
                    }`}
                  >
                    {emergencyRepairShipId === selectedShip.id
                      ? 'Interrompre l’urgence'
                      : `Réparation d’urgence (gratuite · ${EMERGENCY_REPAIR_TARGET_PCT} %)`}
                  </button>
                </div>
              )}

            {/* Schematic + "Tout réparer" summary row */}
            <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-[240px_1fr]">
              <ShipSubsystemSchematic
                subsystems={selectedShip.subsystems}
                selectedId={selectedSubsystemId}
                onSelect={setSelectedSubsystemId}
                disabledCruiser={selectedShip.status === 'disabled_cruiser'}
                compact
              />

              <div className="flex flex-col gap-3">
                <div className="border border-slate-800 bg-slate-900/55 p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">
                        {selectedShip.name} · {SHIP_CLASSES[selectedShip.shipClass].label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {allEstimate.damagedCount === 0
                          ? 'Toutes les fonctions sont à 100 %.'
                          : `${allEstimate.damagedCount} fonction${allEstimate.damagedCount > 1 ? 's' : ''} endommagée${allEstimate.damagedCount > 1 ? 's' : ''}${
                              allEstimate.alreadyQueuedCount > 0
                                ? ` · ${allEstimate.alreadyQueuedCount} déjà en file`
                                : ''
                            }`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-300 tabular-nums">
                      <Clock className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                      <span>
                        {allEstimate.totalDurationSec > 0
                          ? formatDurationCompact(allEstimate.totalDurationSec)
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {allEstimate.items.length > 0 && (
                    <div className="mt-2 border-t border-slate-800 pt-2">
                      <div className="mb-1 text-[10px] uppercase tracking-[0.14em] text-slate-400">
                        Coût total en pièces et crédits
                      </div>
                      <CostChips cost={allEstimate.totalCost} cargo={cargo} />
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Priorité par défaut pour Tout réparer"
                      value={defaultPriority}
                      onChange={(e) => setDefaultPriority(e.target.value as RepairPriority)}
                      className="h-8 border border-slate-700 bg-slate-950 px-2 text-[11px] text-slate-100 focus:border-sky-400 focus:outline-none"
                    >
                      {REPAIR_PRIORITY_ORDER.map((p) => (
                        <option key={p} value={p}>
                          Priorité : {REPAIR_PRIORITIES[p].label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={!canAffordAll}
                      onClick={() => onRepairAll(selectedShip.id, defaultPriority)}
                      className={`flex h-8 flex-1 items-center justify-center gap-1.5 border px-3 text-[11px] font-semibold uppercase tracking-wider transition-colors whitespace-nowrap ${
                        canAffordAll
                          ? 'border-amber-300/70 bg-amber-400/18 text-amber-50 hover:bg-amber-400/28'
                          : 'border-slate-700/70 bg-slate-900/60 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Tout réparer</span>
                    </button>
                  </div>
                </div>

                {/* Per-subsystem repair list */}
                <div className="divide-y divide-slate-800/80 border border-slate-800">
                  {SUBSYSTEM_ORDER.map((id) => {
                    const def = SUBSYSTEM_DEFS[id];
                    const pct = Math.max(0, Math.min(100, Math.round(selectedShip.subsystems[id])));
                    const tierMeta = getSubsystemTierMeta(getSubsystemTier(pct));
                    const est = estimateSubsystemRepair(selectedShip.shipClass, id, pct, 100);
                    const queuedJob = shipQueueMap.get(id);
                    const chosenPriority = rowPriorities[id] ?? defaultPriority;
                    const affordable = canAfford(cargo, est.cost);
                    const canStart = docked && !queuedJob && est.missingPct > 0 && affordable;
                    const progressPct = queuedJob
                      ? Math.round(
                          (1 - queuedJob.remainingSec / Math.max(1, queuedJob.durationSec)) * 100,
                        )
                      : 0;

                    return (
                      <div
                        key={id}
                        onClick={() => setSelectedSubsystemId(id)}
                        className={`flex flex-col gap-2 px-3 py-2.5 transition-colors sm:flex-row sm:items-center sm:justify-between ${
                          selectedSubsystemId === id ? 'bg-slate-900/80' : 'bg-slate-950/60'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-baseline justify-between gap-2 sm:justify-start">
                            <span className="text-xs font-semibold text-slate-100">
                              {def.label}
                            </span>
                            <span className={`text-xs font-bold tabular-nums ${tierMeta.textClass}`}>
                              {pct} %
                            </span>
                            {est.missingPct > 0 && !queuedJob && (
                              <span className="text-[10.5px] tabular-nums text-slate-400">
                                {formatDurationCompact(est.durationSec)}
                              </span>
                            )}
                          </div>
                          <div className="h-1.5 w-full max-w-[260px] bg-slate-800">
                            <div
                              className="h-full transition-all"
                              style={{ width: `${pct}%`, backgroundColor: tierMeta.color }}
                            />
                          </div>
                          {queuedJob ? (
                            <div className="text-[10.5px] tabular-nums text-sky-300">
                              {queuedJob.status === 'active'
                                ? `En cours (${progressPct} %) · reste ${formatDurationCompact(queuedJob.remainingSec)}`
                                : `En file (${REPAIR_PRIORITIES[queuedJob.priority].label}) · ${formatDurationCompact(queuedJob.remainingSec)}`}
                            </div>
                          ) : est.missingPct > 0 ? (
                            <CostChips cost={est.cost} cargo={cargo} />
                          ) : (
                            <div className="text-[10.5px] text-emerald-300/85">Intact (100 %)</div>
                          )}
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {est.missingPct > 0 && !queuedJob && (
                            <>
                              <select
                                aria-label={`Priorité pour ${def.label}`}
                                value={chosenPriority}
                                onChange={(e) =>
                                  setRowPriorities((prev) => ({
                                    ...prev,
                                    [id]: e.target.value as RepairPriority,
                                  }))
                                }
                                className="h-7 border border-slate-700 bg-slate-950 px-1.5 text-[10.5px] text-slate-200 focus:border-sky-400 focus:outline-none"
                              >
                                {REPAIR_PRIORITY_ORDER.map((p) => (
                                  <option key={p} value={p}>
                                    {REPAIR_PRIORITIES[p].label}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={!canStart}
                                onClick={() =>
                                  onRepairSubsystem(selectedShip.id, id, chosenPriority)
                                }
                                className={`h-7 border px-2.5 text-[10.5px] font-semibold uppercase tracking-wider transition-colors whitespace-nowrap ${
                                  canStart
                                    ? 'border-emerald-400/60 bg-emerald-500/18 text-emerald-100 hover:bg-emerald-500/28'
                                    : 'border-slate-700 bg-slate-900/70 text-slate-500 cursor-not-allowed'
                                }`}
                              >
                                {!docked ? 'Hangar' : !affordable ? 'Insuff.' : 'Réparer'}
                              </button>
                            </>
                          )}
                          {queuedJob && (
                            <button
                              type="button"
                              onClick={() => onCancelItem(queuedJob.id)}
                              className="h-7 border border-rose-500/45 bg-rose-950/30 px-2.5 text-[10.5px] font-medium text-rose-200 hover:bg-rose-900/45"
                            >
                              Annuler
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>

          {/* Column 3: Shared priority repair queue */}
          <aside className="flex flex-col p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                File d’attente ({queue.length})
              </span>
              {queue.length > 0 && (
                <button
                  type="button"
                  onClick={onClearQueue}
                  className="text-[10.5px] font-medium text-rose-300 hover:text-rose-200"
                >
                  Vider
                </button>
              )}
            </div>

            {queue.length === 0 ? (
              <div className="border border-dashed border-slate-800 px-3 py-6 text-center text-xs text-slate-500">
                Aucune réparation en cours. Sélectionnez un vaisseau au hangar pour ajouter des fonctions à la file.
              </div>
            ) : (
              <div className="space-y-2">
                {queue.map((item, idx) => {
                  const ship = shipById.get(item.shipId);
                  const def = SUBSYSTEM_DEFS[item.subsystemId];
                  const prio = REPAIR_PRIORITIES[item.priority];
                  const pctDone = Math.max(
                    0,
                    Math.min(100, Math.round((1 - item.remainingSec / Math.max(1, item.durationSec)) * 100)),
                  );
                  const isActive = item.status === 'active';
                  const inBay = ship ? isShipInHangar(ship) : false;

                  return (
                    <div
                      key={item.id}
                      className={`border p-2.5 text-xs ${
                        isActive
                          ? 'border-sky-400/65 bg-sky-950/25'
                          : 'border-slate-800 bg-slate-900/45'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-slate-100">
                            {def.label}
                          </div>
                          <div className="truncate text-[10.5px] text-slate-400">
                            {ship?.name ?? item.shipId}
                            {!inBay && (
                              <span className="ml-1 text-amber-300">(en pause : hors hangar)</span>
                            )}
                          </div>
                        </div>
                        <span className="shrink-0 text-[10.5px] font-semibold tabular-nums text-sky-200">
                          {formatDurationCompact(item.remainingSec)}
                        </span>
                      </div>

                      {/* Progress track */}
                      <div className="mt-2 h-1.5 w-full bg-slate-800">
                        <div
                          className={`h-full transition-all ${
                            isActive ? 'bg-sky-400' : 'bg-slate-600'
                          }`}
                          style={{ width: `${isActive ? pctDone : 0}%` }}
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-1.5">
                        <select
                          aria-label={`Modifier priorité de ${def.label}`}
                          value={item.priority}
                          onChange={(e) =>
                            onSetPriority(item.id, e.target.value as RepairPriority)
                          }
                          className={`h-7 border bg-slate-950 px-1.5 text-[10px] font-medium focus:outline-none ${prio.borderClass} ${prio.textClass}`}
                        >
                          {REPAIR_PRIORITY_ORDER.map((p) => (
                            <option key={p} value={p}>
                              {REPAIR_PRIORITIES[p].label}
                            </option>
                          ))}
                        </select>

                        <div className="flex items-center gap-1">
                          {!isActive && (
                            <>
                              <button
                                type="button"
                                onClick={() => onMoveItem(item.id, 'up')}
                                disabled={idx === 0}
                                aria-label="Monter dans la file"
                                className="flex h-7 w-7 items-center justify-center border border-slate-700 bg-slate-950 text-slate-300 hover:border-sky-400/60 hover:text-white disabled:opacity-35"
                              >
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onMoveItem(item.id, 'down')}
                                disabled={idx === queue.length - 1}
                                aria-label="Descendre dans la file"
                                className="flex h-7 w-7 items-center justify-center border border-slate-700 bg-slate-950 text-slate-300 hover:border-sky-400/60 hover:text-white disabled:opacity-35"
                              >
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onCancelItem(item.id)}
                            aria-label="Annuler et rembourser"
                            title="Annuler et rembourser"
                            className="flex h-7 w-7 items-center justify-center border border-rose-500/40 bg-rose-950/25 text-rose-300 hover:bg-rose-900/45"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};
