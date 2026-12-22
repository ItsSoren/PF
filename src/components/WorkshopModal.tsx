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

function CostRow({ cost, cargo }: { cost: Partial<ResourceCargo>; cargo: ResourceCargo }) {
  const entries = RESOURCE_ORDER.filter((k) => (cost[k] ?? 0) > 0);
  if (entries.length === 0) {
    return <span className="text-[11px] font-mono text-emerald-300">Gratuit</span>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {entries.map((k) => {
        const need = cost[k] ?? 0;
        const have = cargo[k] ?? 0;
        const ok = have >= need;
        const meta = RESOURCE_META[k];
        return (
          <span
            key={k}
            className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums border ${
              ok
                ? 'border-white/15 bg-white/[0.04] text-slate-200'
                : 'border-rose-400/40 bg-rose-500/10 text-rose-300'
            }`}
          >
            <span style={{ color: meta.color }}>{meta.short}</span> {need}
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-2 sm:p-4 select-none"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[92dvh] flex flex-col border border-white/15 bg-[#070B12] text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/10 bg-[#0B111C]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Wrench className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-mono tracking-[0.18em] text-sky-300 uppercase">
                ATELIER, SOUTE & FLOTTE
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                Améliorations tactiques · Réparations · Flotte multi-vaisseaux
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center border border-white/15 bg-white/[0.04] hover:bg-white/10 text-slate-200 transition-colors"
            aria-label="Fermer l'atelier"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Resource Strip */}
        <div className="grid grid-cols-5 border-b border-white/10 bg-[#090E17] divide-x divide-white/10">
          {RESOURCE_ORDER.map((rk) => {
            const meta = RESOURCE_META[rk];
            return (
              <div key={rk} className="px-2 py-2 flex flex-col items-center justify-center text-center">
                <span
                  className="text-[9px] sm:text-[10px] font-mono tracking-wider uppercase"
                  style={{ color: meta.color }}
                >
                  {meta.short}
                </span>
                <span className="text-xs sm:text-sm font-mono font-semibold tabular-nums text-white">
                  {cargo[rk]}
                </span>
              </div>
            );
          })}
        </div>

        {/* Tab Bar */}
        <div className="grid grid-cols-3 border-b border-white/10 bg-[#0B111C]">
          <button
            type="button"
            onClick={() => setTab('upgrades')}
            className={`min-h-[44px] flex items-center justify-center gap-2 text-xs font-mono tracking-wider uppercase border-b-2 transition-colors ${
              tab === 'upgrades'
                ? 'border-sky-400 text-sky-300 bg-sky-500/10'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Améliorations</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('cargo')}
            className={`min-h-[44px] flex items-center justify-center gap-2 text-xs font-mono tracking-wider uppercase border-b-2 transition-colors ${
              tab === 'cargo'
                ? 'border-emerald-400 text-emerald-300 bg-emerald-500/10'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Soute & Coque</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('fleet')}
            className={`min-h-[44px] flex items-center justify-center gap-2 text-xs font-mono tracking-wider uppercase border-b-2 transition-colors ${
              tab === 'fleet'
                ? 'border-amber-400 text-amber-300 bg-amber-500/10'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Rocket className="w-3.5 h-3.5" />
            <span>
              Ma Flotte ({fleet.ships.length}/{fleet.unlockedSlots})
            </span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          {tab === 'upgrades' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {UPGRADE_DEFS.map((def) => {
                  const lvl = upgrades[def.key];
                  const isMax = lvl >= MAX_UPGRADE_LEVEL;
                  const cost = isMax ? null : def.costForLevel(lvl + 1);
                  const affordable = cost ? canAfford(cargo, cost) : false;

                  return (
                    <div
                      key={def.key}
                      className="p-3 border border-white/12 bg-[#0B121E] flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-mono font-semibold text-white uppercase tracking-wide">
                            {def.title}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">{def.summary}</div>
                          <div className="text-[10px] font-mono text-sky-300/90 mt-1">
                            {def.statLabel(lvl)}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 text-[11px] font-mono tabular-nums border border-sky-400/35 bg-sky-500/10 text-sky-300 shrink-0">
                          NIV. {lvl}/{MAX_UPGRADE_LEVEL}
                        </span>
                      </div>

                      {/* 5-step progress segments */}
                      <div className="grid grid-cols-5 gap-1">
                        {Array.from({ length: MAX_UPGRADE_LEVEL }).map((_, idx) => (
                          <div
                            key={idx}
                            className={`h-1.5 ${
                              idx < lvl ? 'bg-sky-400' : 'bg-white/10'
                            }`}
                          />
                        ))}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <div className="min-w-0">
                          {isMax ? (
                            <span className="text-[11px] font-mono text-emerald-300 uppercase tracking-wider">
                              Amélioration maximale
                            </span>
                          ) : (
                            cost && <CostRow cost={cost} cargo={cargo} />
                          )}
                        </div>

                        {!isMax && (
                          <button
                            type="button"
                            disabled={!affordable}
                            onClick={() => onUpgrade(def.key)}
                            className={`min-h-[40px] px-3 text-[11px] font-mono uppercase tracking-wider border transition-colors shrink-0 ${
                              affordable
                                ? 'border-sky-400/70 bg-sky-500/20 hover:bg-sky-500/35 text-sky-100'
                                : 'border-white/10 bg-white/[0.03] text-slate-500 cursor-not-allowed'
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

              {/* Computed Live Specs Summary */}
              <div className="p-3 border border-white/10 bg-[#090F18] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Lasers</div>
                  <div className="text-sky-300 tabular-nums">{stats.laserDamage} dmg · {(1 / stats.laserCooldown).toFixed(1)}/s</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Missiles</div>
                  <div className="text-amber-300 tabular-nums">{stats.missileDamage} dmg · ×{stats.missileMaxAmmo}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Bouclier / Coque</div>
                  <div className="text-emerald-300 tabular-nums">{stats.maxShield} / {stats.maxHull}</div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-400 uppercase">Poussée / Minage</div>
                  <div className="text-violet-300 tabular-nums">×{stats.thrustMult.toFixed(2)} · {stats.miningRange} m</div>
                </div>
              </div>
            </>
          )}

          {tab === 'cargo' && (
            <div className="space-y-4">
              {/* Integrity & Quick Repair */}
              <div className="p-3.5 border border-white/12 bg-[#0B121E] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-sky-400" />
                    <span className="text-xs font-mono uppercase tracking-wider text-white">
                      Intégrité du vaisseau
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSpawnCombatWave();
                      onClose();
                    }}
                    className="min-h-[40px] px-3 flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider border border-rose-400/50 bg-rose-500/15 hover:bg-rose-500/30 text-rose-200 transition-colors"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Appeler patrouille IA</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] font-mono mb-1">
                      <span className="text-sky-300 uppercase">Bouclier (auto-régén.)</span>
                      <span className="tabular-nums text-white">{shield} / {maxShield} ({shieldPct}%)</span>
                    </div>
                    <div className="h-2 bg-white/10 overflow-hidden">
                      <div className="h-full bg-sky-400 transition-all" style={{ width: `${shieldPct}%` }} />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-[11px] font-mono mb-1">
                      <span className="text-emerald-300 uppercase">Coque blindée</span>
                      <span className="tabular-nums text-white">{hull} / {maxHull} ({hullPct}%)</span>
                    </div>
                    <div className="h-2 bg-white/10 overflow-hidden">
                      <div
                        className={`h-full transition-all ${hullPct < 35 ? 'bg-rose-500' : 'bg-emerald-400'}`}
                        style={{ width: `${hullPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-white/10">
                  <div>
                    <div className="text-[11px] text-slate-300">
                      {needsRepair ? 'Coût de réparation complète en vol :' : 'Coque à 100 % — aucune réparation nécessaire.'}
                    </div>
                    {needsRepair && <div className="mt-1"><CostRow cost={repairCost} cargo={cargo} /></div>}
                  </div>
                  <button
                    type="button"
                    disabled={!canRepair}
                    onClick={onRepairHull}
                    className={`min-h-[44px] px-4 flex items-center gap-2 text-xs font-mono uppercase tracking-wider border transition-colors ${
                      canRepair
                        ? 'border-emerald-400/70 bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-100'
                        : 'border-white/10 bg-white/[0.03] text-slate-500 cursor-not-allowed'
                    }`}
                  >
                    <Hammer className="w-3.5 h-3.5" />
                    <span>Réparer la coque</span>
                  </button>
                </div>
              </div>

              {/* Resource Inventory Guide */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {RESOURCE_ORDER.map((rk) => {
                  const meta = RESOURCE_META[rk];
                  const sourceHint =
                    rk === 'titane'
                      ? 'Astéroïdes métalliques, Corsaires, épaves'
                      : rk === 'silicium'
                        ? 'Astéroïdes bleutés, Drones aériens, épaves'
                        : rk === 'plasma'
                          ? 'Astéroïdes ambrés, Corvettes, combats'
                          : rk === 'quantique'
                            ? 'Épaves spatiales & Corvettes lourdes'
                            : 'Primes de combat, pillages et minage';
                  return (
                    <div key={rk} className="p-3 border border-white/10 bg-[#0A101B]">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono uppercase font-semibold" style={{ color: meta.color }}>
                          {meta.label}
                        </span>
                        <span className="text-base font-mono font-bold tabular-nums text-white">
                          {cargo[rk]}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1">{sourceHint}</div>
                    </div>
                  );
                })}
              </div>

              {/* Combat & Harvest Statistics */}
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="p-2.5 border border-white/10 bg-[#090F18]">
                  <div className="text-[10px] font-mono text-slate-400 uppercase">Ennemis abattus</div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-rose-300 mt-0.5">
                    {progression.kills}
                  </div>
                </div>
                <div className="p-2.5 border border-white/10 bg-[#090F18]">
                  <div className="text-[10px] font-mono text-slate-400 uppercase">Épaves pillées</div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-amber-300 mt-0.5">
                    {progression.wrecksLooted}
                  </div>
                </div>
                <div className="p-2.5 border border-white/10 bg-[#090F18]">
                  <div className="text-[10px] font-mono text-slate-400 uppercase">Astéroïdes minés</div>
                  <div className="text-lg font-mono font-semibold tabular-nums text-emerald-300 mt-0.5">
                    {progression.asteroidsMined}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'fleet' && (
            <div className="space-y-3">
              <div className="p-2.5 border border-sky-400/25 bg-sky-500/10 text-[11px] text-sky-200 flex items-center justify-between gap-2">
                <span>
                  Le Hangar 3D reste <strong>100 % gratuit</strong> : sculptez librement chacun de vos vaisseaux.
                </span>
                <span className="font-mono text-[10px] uppercase text-sky-300 shrink-0">
                  {fleet.ships.length} / {fleet.unlockedSlots} actifs
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {fleet.ships.map((ship) => {
                  const isActive = ship.id === fleet.activeId;
                  const isRenaming = renamingId === ship.id;
                  return (
                    <div
                      key={ship.id}
                      className={`p-3 border flex flex-col justify-between gap-3 ${
                        isActive
                          ? 'border-amber-400/60 bg-amber-500/[0.07]'
                          : 'border-white/12 bg-[#0B121E]'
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
                                className="w-full px-2 py-1 text-xs font-mono bg-black/60 border border-sky-400/60 text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={commitRename}
                                className="p-1.5 border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                                aria-label="Valider le nom"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-mono font-semibold text-white truncate">
                                {ship.name}
                              </span>
                              <button
                                type="button"
                                onClick={() => startRename(ship.id, ship.name)}
                                className="p-1 text-slate-400 hover:text-white"
                                aria-label="Renommer le vaisseau"
                              >
                                <Edit3 className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                          <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                            {ship.blueprint.mode === 'custom'
                              ? `Châssis 3D · Échelle ${ship.blueprint.scale.toFixed(1)}× · Graine #${ship.blueprint.detailSeed}`
                              : 'Modèle principal Éole-X'}
                          </div>
                        </div>

                        {isActive && (
                          <span className="px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider border border-amber-400/60 bg-amber-500/20 text-amber-200 shrink-0">
                            En vol
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectFleetShip(ship.id)}
                            className="min-h-[40px] flex-1 px-3 text-[11px] font-mono uppercase tracking-wider border border-sky-400/60 bg-sky-500/20 hover:bg-sky-500/35 text-sky-100 transition-colors"
                          >
                            Piloter
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onEditFleetShipInHangar(ship.id);
                          }}
                          className="min-h-[40px] flex-1 px-3 text-[11px] font-mono uppercase tracking-wider border border-white/20 bg-white/[0.05] hover:bg-white/10 text-slate-100 transition-colors"
                        >
                          Hangar 3D (Gratuit)
                        </button>
                        {fleet.ships.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteFleetShip(ship.id)}
                            className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-rose-400/30 bg-rose-500/10 hover:bg-rose-500/25 text-rose-300 transition-colors"
                            aria-label="Retirer ce vaisseau"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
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
                    className="min-h-[124px] p-4 border border-dashed border-sky-400/45 bg-sky-500/[0.05] hover:bg-sky-500/10 flex flex-col items-center justify-center gap-2 text-sky-300 transition-colors"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-xs font-mono uppercase tracking-wider">
                      Nouveau vaisseau (Gratuit)
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Emplacement {fleet.ships.length + 1} / {fleet.unlockedSlots} disponible
                    </span>
                  </button>
                )}

                {/* Unlock additional hangar slot (slots 3..6) */}
                {fleet.unlockedSlots < MAX_FLEET_SLOTS && nextSlotCost && (
                  <div className="p-3.5 border border-white/12 bg-[#090F18] flex flex-col justify-between gap-3">
                    <div className="flex items-center gap-2 text-amber-300">
                      <Lock className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-mono uppercase tracking-wider">
                        Débloquer emplacement #{fleet.unlockedSlots + 1} / {MAX_FLEET_SLOTS}
                      </span>
                    </div>
                    <CostRow cost={nextSlotCost} cargo={cargo} />
                    <button
                      type="button"
                      disabled={!canUnlockSlot}
                      onClick={onUnlockFleetSlot}
                      className={`min-h-[40px] w-full text-[11px] font-mono uppercase tracking-wider border transition-colors ${
                        canUnlockSlot
                          ? 'border-amber-400/70 bg-amber-500/20 hover:bg-amber-500/35 text-amber-100'
                          : 'border-white/10 bg-white/[0.03] text-slate-500 cursor-not-allowed'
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
