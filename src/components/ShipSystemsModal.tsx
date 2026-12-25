import React, { useState } from 'react';
import {
  computeSubsystemEffects,
  getActiveThresholdEffectText,
  getSubsystemTier,
  getSubsystemTierMeta,
  SUBSYSTEM_DEFS,
  SUBSYSTEM_ORDER,
  type ShipSubsystems,
  type SubsystemId,
} from '../engine/shipSubsystems';
import { ShipSubsystemSchematic } from './ShipSubsystemSchematic';

interface ShipSystemsModalProps {
  open: boolean;
  shipName: string;
  shipClassLabel: string;
  hullPct: number;
  subsystems: ShipSubsystems;
  disabledCruiser?: boolean;
  onOpenRepairBay?: () => void;
  onClose: () => void;
}

/**
 * Full diagnostic screen showing the active ship schematic, live subsystem bars,
 * and exact gameplay effects at 75 %, 50 %, 25 % and 0 % for each of the 7 functions.
 */
export const ShipSystemsModal: React.FC<ShipSystemsModalProps> = ({
  open,
  shipName,
  shipClassLabel,
  hullPct,
  subsystems,
  disabledCruiser = false,
  onOpenRepairBay,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<SubsystemId>('propulsion');

  if (!open) return null;

  const fx = computeSubsystemEffects(subsystems);
  const selectedDef = SUBSYSTEM_DEFS[selectedId];
  const selectedPct = Math.max(0, Math.min(100, Math.round(subsystems[selectedId])));
  const selectedTier = getSubsystemTier(selectedPct);
  const selectedMeta = getSubsystemTierMeta(selectedTier);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Diagnostic des systèmes du vaisseau"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden border border-slate-700/80 bg-slate-950/95 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="flex items-center justify-between border-b border-slate-700/70 px-5 py-3.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.22em] text-sky-300">
              Diagnostic embarqué
            </div>
            <h2 className="truncate text-base font-semibold tracking-wide text-slate-100 sm:text-lg">
              {shipName} <span className="text-sm font-normal text-slate-400">· {shipClassLabel}</span>
            </h2>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden text-right text-xs tabular-nums sm:block">
              <div className="text-slate-400">Coque</div>
              <div className="font-semibold text-slate-100">{Math.round(hullPct)} %</div>
            </div>
            <div className="hidden h-7 w-px bg-slate-700/70 sm:block" />
            <div className="hidden text-right text-xs tabular-nums sm:block">
              <div className="text-slate-400">Systèmes touchés</div>
              <div className={fx.offlineCount > 0 ? 'font-semibold text-rose-300' : fx.damagedCount > 0 ? 'font-semibold text-amber-300' : 'font-semibold text-emerald-300'}>
                {fx.damagedCount} / 7
              </div>
            </div>
            {onOpenRepairBay && (
              <button
                type="button"
                onClick={onOpenRepairBay}
                className="border border-amber-400/60 bg-amber-500/12 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-amber-200 transition-colors hover:border-amber-300 hover:bg-amber-500/22"
              >
                Atelier
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="border border-slate-600/80 bg-slate-900/90 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-slate-200 transition-colors hover:border-sky-400/70 hover:text-white"
            >
              Fermer [Échap]
            </button>
          </div>
        </header>

        {/* Disabled cruiser notice */}
        {disabledCruiser && (
          <div className="border-b border-amber-500/45 bg-amber-950/45 px-5 py-2.5 text-xs text-amber-100">
            <span className="font-semibold uppercase tracking-wider text-amber-300">
              Croiseur immobilisé (0 %) :
            </span>{' '}
            coque hors service, propulsion et hangars coupés. Le vaisseau reste visible mais inattaquable jusqu’à un minimum de réparations.
          </div>
        )}

        {/* Main 2-column grid */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-0 overflow-y-auto md:grid-cols-[360px_1fr]">
          {/* Left column: interactive SVG schematic */}
          <div className="border-b border-slate-800/80 p-4 md:border-b-0 md:border-r">
            <ShipSubsystemSchematic
              subsystems={subsystems}
              selectedId={selectedId}
              onSelect={setSelectedId}
              disabledCruiser={disabledCruiser}
            />
          </div>

          {/* Right column: list of 7 functions + selected threshold table */}
          <div className="flex min-h-0 flex-col divide-y divide-slate-800/80">
            {/* Compact list of all 7 functions */}
            <div className="p-4">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">
                État des 7 fonctions
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {SUBSYSTEM_ORDER.map((id) => {
                  const def = SUBSYSTEM_DEFS[id];
                  const pct = Math.max(0, Math.min(100, Math.round(subsystems[id])));
                  const tier = getSubsystemTier(pct);
                  const meta = getSubsystemTierMeta(tier);
                  const active = id === selectedId;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSelectedId(id)}
                      className={`flex flex-col border px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-sky-400/80 bg-slate-900'
                          : 'border-slate-800 bg-slate-950/60 hover:border-slate-600/80'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">{def.label}</span>
                        <span className={`text-xs font-bold tabular-nums ${meta.textClass}`}>
                          {pct} %
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full bg-slate-800">
                        <div
                          className="h-full transition-all"
                          style={{ width: `${pct}%`, backgroundColor: meta.color }}
                        />
                      </div>
                      <div className="mt-1 text-[10px] text-slate-400">{meta.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected subsystem threshold breakdown */}
            <div className="p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    {selectedDef.label}
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      {selectedDef.locationLabel}
                    </span>
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">{selectedDef.role}</p>
                </div>
                <div className={`text-sm font-bold tabular-nums ${selectedMeta.textClass}`}>
                  {selectedPct} % · {selectedMeta.label}
                </div>
              </div>

              <div className="mt-3 border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-200">
                <span className="font-semibold text-slate-400">Effet actif : </span>
                {getActiveThresholdEffectText(selectedId, selectedPct)}
              </div>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[10px] uppercase tracking-[0.16em] text-slate-400">
                      <th className="py-1.5 pr-3 font-semibold">Seuil</th>
                      <th className="py-1.5 font-semibold">Conséquence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {selectedDef.thresholds.map((row) => {
                      const isCurrent = selectedTier === row.tier;
                      const rowMeta = getSubsystemTierMeta(row.tier);
                      return (
                        <tr
                          key={row.tier}
                          className={isCurrent ? `${rowMeta.bgClass} text-slate-100` : 'text-slate-400'}
                        >
                          <td className="whitespace-nowrap py-2 pr-3 font-semibold tabular-nums">
                            <span style={{ color: rowMeta.color }}>≤ {row.label}</span>
                            {isCurrent && (
                              <span className="ml-1.5 text-[9.5px] uppercase tracking-wider text-slate-200">
                                actif
                              </span>
                            )}
                          </td>
                          <td className="py-2">{row.effect}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
