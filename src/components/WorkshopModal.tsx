import React, { useState } from 'react';
import {
  Check,
  Crosshair,
  Edit3,
  Hammer,
  Lock,
  Package,
  Plus,
  Rocket,
  Shield,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import {
  canAfford,
  computeShipStats,
  getFleetSlotUnlockCost,
  getRepairCost,
  MAX_FLEET_SLOTS,
  MAX_UPGRADE_LEVEL,
  RESOURCE_META,
  RESOURCE_ORDER,
  UPGRADE_DEFS,
  type PlayerProgressionState,
  type ResourceCargo,
  type UpgradeKey,
} from '../engine/gameProgression';
import type { CombatTelemetry } from '../engine/types';

type WorkshopTab = 'upgrades' | 'cargo' | 'fleet';

interface WorkshopModalProps {
  open: boolean;
  progression: PlayerProgressionState;
  combat?: CombatTelemetry;
  onClose: () => void;
  onUpgrade: (key: UpgradeKey) => void;
  onRepairHull: () => void;
  onSelectFleetShip: (shipId: string) => void;
  onEditFleetShipInHangar: (shipId: string) => void;
  onCreateFleetShip: () => void;
  onRenameFleetShip: (shipId: string, name: string) => void;
  onDeleteFleetShip: (shipId: string) => void;
  onUnlockFleetSlot: () => void;
  onSpawnCombatWave: () => void;
}

function CostReadout({ cost, cargo }: { cost: Partial<ResourceCargo>; cargo: ResourceCargo }) {
  const entries = RESOURCE_ORDER.filter((k) => (cost[k] ?? 0) > 0);
  if (entries.length === 0) {
    return <span className="font-telemetry text-xs text-emerald-300">Gratuit</span>;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-telemetry text-[11.5px]">
      {entries.map((k, idx) => {
        const need = cost[k] ?? 0;
        const have = cargo[k] ?? 0;
        const ok = have >= need;
        const meta = RESOURCE_META[k];
        return (
          <span key={k} className="inline-flex items-center gap-1 whitespace-nowrap">
            {idx > 0 && <span aria-hidden="true" className="mr-1.5 text-slate-600">·</span>}
            <span style={{ color: ok ? meta.color : '#FB7185' }}>{meta.short}</span>
            <span className={ok ? 'text-slate-200' : 'text-rose-300 font-medium'}>
              {need}
            </span>
          </span>
        );
      })}
    </div>
  );
}

export const WorkshopModal: React.FC<WorkshopModalProps> = ({
  open,
  progression,
  combat,
  onClose,
  onUpgrade,
  onRepairHull,
  onSelectFleetShip,
  onEditFleetShipInHangar,
  onCreateFleetShip,
  onRenameFleetShip,
  onDeleteFleetShip,
  onUnlockFleetSlot,
  onSpawnCombatWave,
}) => {
  const [tab, setTab] = useState<WorkshopTab>('upgrades');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  if (!open) return null;

  const { cargo, upgrades, fleet } = progression;
  const stats = computeShipStats(upgrades);
  const hull = combat?.hull ?? stats.maxHull;
  const maxHull = combat?.maxHull ?? stats.maxHull;
  const shield = combat?.shield ?? stats.maxShield;
  const maxShield = combat?.maxShield ?? stats.maxShield;
  const hullPct = Math.round((hull / Math.max(1, maxHull)) * 100);
  const shieldPct = Math.round((shield / Math.max(1, maxShield)) * 100);
  const repairCost = getRepairCost(1 - hull / Math.max(1, maxHull));
  const needsRepair = hull < maxHull - 1;
  const canRepair = needsRepair && canAfford(cargo, repairCost);

  const nextSlotCost =
    fleet.unlockedSlots < MAX_FLEET_SLOTS
      ? getFleetSlotUnlockCost(fleet.unlockedSlots + 1)
      : null;
  const canUnlockSlot = nextSlotCost !== null && canAfford(cargo, nextSlotCost);
  const hasFreeSlot = fleet.ships.length < fleet.unlockedSlots;

  const startRename = (id: string, current: string) => {
    setRenamingId(id);
    setRenameDraft(current);
  };

  const commitRename = () => {
    if (renamingId && renameDraft.trim().length > 0) {
      onRenameFleetShip(renamingId, renameDraft.trim().slice(0, 22));
    }
    setRenamingId(null);
  };

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-[#02050B]/80 p-0 sm:p-4 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Atelier, soute et flotte"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-shell flex h-full w-full flex-col overflow-hidden rounded-none text-sky-50 sm:h-auto sm:max-h-[90%] sm:max-w-4xl sm:rounded-[4px]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 bg-sky-950/20 px-3.5 py-2 sm:px-5 sm:py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wrench className="h-4 w-4 text-sky-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold tracking-[0.08em] text-sky-50 truncate sm:text-base">
                Atelier, soute et flotte
              </h2>
              <p className="hidden text-xs text-sky-200/60 truncate sm:block">
                Améliorations de combat, réparations et gestion de vos vaisseaux
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/12 hover:text-white transition-colors sm:h-10 sm:w-10"
            aria-label="Fermer l'atelier"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="holo-hairline shrink-0" />

        {/* Unified Resource Ledger */}
        <div className="grid shrink-0 grid-cols-5 divide-x divide-sky-300/12 bg-sky-950/15">
          {RESOURCE_ORDER.map((rk) => {
            const meta = RESOURCE_META[rk];
            return (
              <div key={rk} className="px-1.5 py-1.5 text-center sm:px-2 sm:py-2.5">
                <div className="text-[10px] font-medium truncate sm:text-[10.5px]" style={{ color: meta.color }}>
                  <span className="hidden sm:inline">{meta.label}</span>
                  <span className="sm:hidden">{meta.short}</span>
                </div>
                <div className="mt-0.5 font-telemetry text-xs font-semibold text-sky-50 sm:text-sm">
                  {cargo[rk].toLocaleString('fr-FR')}
                </div>
              </div>
            );
          })}
        </div>

        <div className="holo-hairline shrink-0" />

        {/* Minimalist Holographic Underline Navigation Rail */}
        <div className="grid shrink-0 grid-cols-3 border-b border-sky-300/14 px-1.5 sm:px-4">
          <button
            type="button"
            onClick={() => setTab('upgrades')}
            className={`flex min-h-[36px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[42px] sm:gap-2 sm:px-2 sm:text-xs ${
              tab === 'upgrades'
                ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                : 'text-sky-200/55 hover:text-sky-100'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Améliorations</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('cargo')}
            className={`flex min-h-[36px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[42px] sm:gap-2 sm:px-2 sm:text-xs ${
              tab === 'cargo'
                ? 'bg-emerald-400/10 text-emerald-100 shadow-[inset_0_-2px_0_rgba(52,211,153,0.92)]'
                : 'text-sky-200/55 hover:text-sky-100'
            }`}
          >
            <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Soute &amp; Coque</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('fleet')}
            className={`flex min-h-[36px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[42px] sm:gap-2 sm:px-2 sm:text-xs ${
              tab === 'fleet'
                ? 'bg-amber-400/10 text-amber-100 shadow-[inset_0_-2px_0_rgba(251,191,36,0.92)]'
                : 'text-sky-200/55 hover:text-sky-100'
            }`}
          >
            <Rocket className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Flotte ({fleet.ships.length}/{fleet.unlockedSlots})
            </span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-3 sm:p-5 space-y-4 sm:space-y-5"
          style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
        >
          {tab === 'upgrades' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {UPGRADE_DEFS.map((def) => {
                  const lvl = upgrades[def.key];
                  const isMax = lvl >= MAX_UPGRADE_LEVEL;
                  const cost = isMax ? null : def.costForLevel(lvl + 1);
                  const affordable = cost ? canAfford(cargo, cost) : false;

                  return (
                    <div
                      key={def.key}
                      className="holo-card flex flex-col justify-between gap-3 rounded-[3px] p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-display text-sm font-semibold tracking-wide text-sky-50">
                            {def.title}
                          </h3>
                          <p className="mt-0.5 text-xs text-sky-200/60">{def.summary}</p>
                          <div className="mt-1.5 font-telemetry text-[11px] text-sky-300">
                            {def.statLabel(lvl)}
                            {!isMax && (
                              <span className="text-sky-200/45"> → {def.statLabel(lvl + 1)}</span>
                            )}
                          </div>
                        </div>
                        <span className="font-telemetry text-xs font-medium text-sky-200/80 shrink-0">
                          Niv. {lvl}/{MAX_UPGRADE_LEVEL}
                        </span>
                      </div>

                      {/* 5-step holographic segment track */}
                      <div className="grid grid-cols-5 gap-1.5">
                        {Array.from({ length: MAX_UPGRADE_LEVEL }).map((_, idx) => (
                          <div
                            key={idx}
                            className={`h-[3px] ${
                              idx < lvl
                                ? 'bg-sky-300 shadow-[0_0_8px_rgba(56,189,248,0.65)]'
                                : 'bg-sky-300/14'
                            }`}
                          />
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-3 border-t border-sky-300/12 pt-3">
                        <div className="min-w-0">
                          {isMax ? (
                            <span className="text-xs font-medium text-emerald-300">
                              Niveau maximal atteint
                            </span>
                          ) : (
                            cost && <CostReadout cost={cost} cargo={cargo} />
                          )}
                        </div>

                        {!isMax && (
                          <button
                            type="button"
                            disabled={!affordable}
                            onClick={() => onUpgrade(def.key)}
                            className={`min-h-[38px] rounded-[2px] border px-4 text-xs font-medium transition-colors shrink-0 whitespace-nowrap ${
                              affordable
                                ? 'border-sky-300/65 bg-sky-400/16 text-sky-50 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)] hover:bg-sky-400/26'
                                : 'border-sky-300/10 bg-sky-950/30 text-sky-200/35 cursor-not-allowed'
                            }`}
                          >
                            Niv. {lvl + 1}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="holo-hairline" />

              {/* Clean Live Specs Summary Footer */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <div className="text-[11px] text-sky-200/55">Lasers gimbal</div>
                  <div className="mt-0.5 font-telemetry text-sm font-medium text-sky-300">
                    {stats.laserDamage} dmg · {(1 / stats.laserCooldown).toFixed(1)}/s
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-sky-200/55">Missiles guidés</div>
                  <div className="mt-0.5 font-telemetry text-sm font-medium text-amber-300">
                    {stats.missileDamage} dmg · ×{stats.missileMaxAmmo}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-sky-200/55">Bouclier / Coque</div>
                  <div className="mt-0.5 font-telemetry text-sm font-medium text-emerald-300">
                    {stats.maxShield} / {stats.maxHull}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-sky-200/55">Poussée / Aimant</div>
                  <div className="mt-0.5 font-telemetry text-sm font-medium text-violet-300">
                    ×{stats.thrustMult.toFixed(2)} · {stats.tractorRange} m
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'cargo' && (
            <div className="space-y-5">
              {/* Ship Integrity & Instant Field Repair */}
              <div className="holo-card rounded-[3px] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-sky-300" aria-hidden="true" />
                    <h3 className="font-display text-sm font-semibold tracking-wide text-sky-50">
                      Intégrité et réparation
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSpawnCombatWave();
                      onClose();
                    }}
                    className="flex min-h-[38px] items-center gap-1.5 rounded-[2px] border border-rose-400/45 bg-rose-500/12 px-3.5 text-xs font-medium text-rose-200 hover:bg-rose-500/22 transition-colors whitespace-nowrap"
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Appeler une patrouille IA</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="text-sky-300 font-medium">Bouclier (auto-régén.)</span>
                      <span className="font-telemetry text-sky-100">
                        {shield} / {maxShield} ({shieldPct}%)
                      </span>
                    </div>
                    <div className="holo-bar-track !h-[5px]">
                      <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <span className="text-emerald-300 font-medium">Coque blindée</span>
                      <span className="font-telemetry text-sky-100">
                        {hull} / {maxHull} ({hullPct}%)
                      </span>
                    </div>
                    <div className="holo-bar-track !h-[5px]">
                      <div
                        className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                        style={{ width: `${hullPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sky-300/12 pt-3.5">
                  <div>
                    <div className="text-xs text-sky-100/80">
                      {needsRepair
                        ? 'Coût de réparation complète en vol :'
                        : 'Coque intacte — aucune réparation nécessaire.'}
                    </div>
                    {needsRepair && (
                      <div className="mt-1">
                        <CostReadout cost={repairCost} cargo={cargo} />
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={!canRepair}
                    onClick={onRepairHull}
                    className={`flex min-h-[40px] items-center gap-2 rounded-[2px] border px-4 text-xs font-medium transition-colors whitespace-nowrap ${
                      canRepair
                        ? 'border-emerald-300/65 bg-emerald-400/16 text-emerald-100 hover:bg-emerald-400/26'
                        : 'border-sky-300/10 bg-sky-950/30 text-sky-200/35 cursor-not-allowed'
                    }`}
                  >
                    <Hammer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Réparer la coque</span>
                  </button>
                </div>
              </div>

              {/* Resource Inventory & Sources */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {RESOURCE_ORDER.map((rk) => {
                  const meta = RESOURCE_META[rk];
                  const sourceHint =
                    rk === 'titane'
                      ? 'Corsaires, drones et épaves dérivantes'
                      : rk === 'silicium'
                        ? 'Drones aériens et épaves dérivantes'
                        : rk === 'plasma'
                          ? 'Pirates, corvettes et combats spatiaux'
                          : rk === 'quantique'
                            ? 'Épaves de frégates et corvettes lourdes'
                            : 'Primes de combat et récupération d’épaves';
                  return (
                    <div key={rk} className="holo-card rounded-[3px] p-3.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: meta.color }}>
                          {meta.label}
                        </span>
                        <span className="font-telemetry text-base font-semibold text-sky-50">
                          {cargo[rk].toLocaleString('fr-FR')}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-sky-200/60">{sourceHint}</p>
                    </div>
                  );
                })}
              </div>

              <div className="holo-hairline" />

              {/* Career Statistics Strip */}
              <div className="grid grid-cols-3 gap-4 text-center">
                <div>
                  <div className="text-xs text-sky-200/55">Ennemis abattus</div>
                  <div className="mt-0.5 font-telemetry text-xl font-semibold text-rose-300">
                    {progression.kills}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-sky-200/55">Épaves pillées</div>
                  <div className="mt-0.5 font-telemetry text-xl font-semibold text-amber-300">
                    {progression.wrecksLooted}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-sky-200/55">Protection soute</div>
                  <div className="mt-0.5 font-telemetry text-xl font-semibold text-emerald-300">
                    {Math.round((1 - stats.deathCargoLossRate) * 100)}%
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'fleet' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sky-200/75">
                <span>
                  Le Hangar 3D est <strong className="font-semibold text-sky-50">entièrement gratuit</strong> : sculptez librement chaque appareil de votre flotte.
                </span>
                <span className="font-telemetry text-sky-300 shrink-0">
                  {fleet.ships.length} / {fleet.unlockedSlots} emplacements actifs
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {fleet.ships.map((ship) => {
                  const isActive = ship.id === fleet.activeId;
                  const isRenaming = renamingId === ship.id;
                  return (
                    <div
                      key={ship.id}
                      className={`flex flex-col justify-between gap-3.5 rounded-[3px] border p-4 transition-colors ${
                        isActive
                          ? 'border-amber-300/55 bg-amber-400/[0.07] shadow-[inset_0_0_24px_rgba(251,191,36,0.06)]'
                          : 'holo-card'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename();
                                  if (e.key === 'Escape') setRenamingId(null);
                                }}
                                maxLength={22}
                                autoFocus
                                className="h-8 w-full rounded-[2px] border border-sky-300/65 bg-sky-950/60 px-2.5 text-xs text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={commitRename}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-emerald-300/55 bg-emerald-400/18 text-emerald-100"
                                aria-label="Valider le nom"
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="font-display text-sm font-semibold tracking-wide text-sky-50 truncate">
                                {ship.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => startRename(ship.id, ship.name)}
                                className="rounded-[2px] p-1 text-sky-200/55 hover:bg-sky-400/12 hover:text-white transition-colors"
                                aria-label="Renommer le vaisseau"
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                          <div className="mt-1 font-telemetry text-[11px] text-sky-200/55">
                            {ship.blueprint.mode === 'custom'
                              ? `Châssis 3D · ${ship.blueprint.scale.toFixed(1)}× · #${ship.blueprint.detailSeed}`
                              : 'Modèle principal Éole-X'}
                          </div>
                        </div>

                        {isActive && (
                          <span className="font-telemetry text-[10.5px] font-medium tracking-wider uppercase text-amber-300 shrink-0">
                            En vol
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 border-t border-sky-300/12 pt-3">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectFleetShip(ship.id)}
                            className="min-h-[38px] flex-1 rounded-[2px] border border-sky-300/60 bg-sky-400/16 px-3 text-xs font-medium text-sky-50 hover:bg-sky-400/26 transition-colors whitespace-nowrap"
                          >
                            Piloter
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onEditFleetShipInHangar(ship.id)}
                          className="min-h-[38px] flex-1 rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-3 text-xs font-medium text-sky-100 hover:border-sky-300/45 hover:bg-sky-400/14 transition-colors whitespace-nowrap"
                        >
                          Modifier au Hangar
                        </button>
                        {fleet.ships.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteFleetShip(ship.id)}
                            className="flex h-[38px] w-[38px] items-center justify-center rounded-[2px] border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/22 transition-colors"
                            aria-label="Retirer ce vaisseau"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {/* Free unlocked slot to create a new custom ship */}
                {hasFreeSlot && (
                  <button
                    type="button"
                    onClick={onCreateFleetShip}
                    className="flex min-h-[136px] flex-col items-center justify-center gap-1.5 rounded-[3px] border border-dashed border-sky-300/40 bg-sky-400/[0.05] p-4 text-sky-200 hover:border-sky-300/70 hover:bg-sky-400/[0.1] transition-colors"
                  >
                    <Plus className="h-5 w-5 text-sky-300" aria-hidden="true" />
                    <span className="font-display text-sm font-semibold tracking-wide">
                      Nouveau vaisseau (Gratuit)
                    </span>
                    <span className="text-xs text-sky-200/60">
                      Emplacement {fleet.ships.length + 1} sur {fleet.unlockedSlots} disponible
                    </span>
                  </button>
                )}

                {/* Unlock additional hangar slot (slots 3..6) */}
                {fleet.unlockedSlots < MAX_FLEET_SLOTS && nextSlotCost && (
                  <div className="holo-card flex flex-col justify-between gap-3 rounded-[3px] p-4">
                    <div className="flex items-center gap-2 text-amber-300">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="font-display text-sm font-semibold tracking-wide">
                        Emplacement #{fleet.unlockedSlots + 1} / {MAX_FLEET_SLOTS}
                      </span>
                    </div>
                    <CostReadout cost={nextSlotCost} cargo={cargo} />
                    <button
                      type="button"
                      disabled={!canUnlockSlot}
                      onClick={onUnlockFleetSlot}
                      className={`min-h-[38px] w-full rounded-[2px] border text-xs font-medium transition-colors ${
                        canUnlockSlot
                          ? 'border-amber-300/65 bg-amber-400/16 text-amber-100 hover:bg-amber-400/26'
                          : 'border-sky-300/10 bg-sky-950/30 text-sky-200/35 cursor-not-allowed'
                      }`}
                    >
                      Débloquer l'emplacement
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
