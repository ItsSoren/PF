import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  Crosshair,
  Edit3,
  Hammer,
  Info,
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
  canUnlockPlan,
  computeFleetLevel,
  computeShipStats,
  evaluateCampaignRoadmap,
  getCaptainRank,
  getEnemyAlertSummary,
  getFleetSlotUnlockCost,
  getRepairCost,
  MAX_FLEET_SLOTS,
  MAX_UPGRADE_LEVEL,
  RESOURCE_META,
  RESOURCE_ORDER,
  SHIP_BLUEPRINT_PLANS,
  UPGRADE_DEFS,
  type PlayerProgressionState,
  type ResourceCargo,
  type ResourceKey,
  type UpgradeKey,
} from '../engine/gameProgression';
import { REBEL_CAPTAINS } from '../engine/fleetManager';
import type { CombatTelemetry } from '../engine/types';

type WorkshopTab = 'upgrades' | 'cargo' | 'fleet' | 'progress';

interface WorkshopModalProps {
  open: boolean;
  progression: PlayerProgressionState;
  combat?: CombatTelemetry;
  discoveredSystems?: number;
  unlockedPlans?: string[];
  captainXp?: Record<string, number>;
  enemyAlert?: number;
  onUnlockPlan?: (planId: string) => void;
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

function getMissingEntries(
  cost: Partial<ResourceCargo>,
  cargo: ResourceCargo,
): Array<{ key: ResourceKey; missing: number; need: number; have: number }> {
  const out: Array<{ key: ResourceKey; missing: number; need: number; have: number }> = [];
  for (const k of RESOURCE_ORDER) {
    const need = Math.round(cost[k] ?? 0);
    if (need <= 0) continue;
    const have = Math.round(cargo[k] ?? 0);
    if (have < need) {
      out.push({ key: k, missing: need - have, need, have });
    }
  }
  return out;
}

function formatMissingText(
  cost: Partial<ResourceCargo>,
  cargo: ResourceCargo,
): string {
  const missing = getMissingEntries(cost, cargo);
  if (missing.length === 0) return '';
  return missing
    .map((m) => `${m.missing.toLocaleString('fr-FR')} ${RESOURCE_META[m.key].short}`)
    .join(' · ');
}

function CostReadout({
  cost,
  cargo,
  showMissingLine = true,
}: {
  cost: Partial<ResourceCargo>;
  cargo: ResourceCargo;
  showMissingLine?: boolean;
}) {
  const entries = RESOURCE_ORDER.filter((k) => (cost[k] ?? 0) > 0);
  if (entries.length === 0) {
    return <span className="font-telemetry text-xs text-emerald-300">Gratuit</span>;
  }
  const missing = getMissingEntries(cost, cargo);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-telemetry text-[10.5px] sm:text-[11px]">
        {entries.map((k) => {
          const need = Math.round(cost[k] ?? 0);
          const have = Math.round(cargo[k] ?? 0);
          const ok = have >= need;
          const meta = RESOURCE_META[k];
          return (
            <span
              key={k}
              className={`inline-flex items-center gap-1 rounded-[2px] border px-1.5 py-0.5 whitespace-nowrap ${
                ok
                  ? 'border-emerald-300/20 bg-emerald-400/[0.06]'
                  : 'border-rose-400/40 bg-rose-500/[0.12]'
              }`}
            >
              <span className="font-semibold" style={{ color: ok ? meta.color : '#FDA4AF' }}>
                {meta.short}
              </span>
              <span className={ok ? 'text-slate-100' : 'text-rose-200 font-semibold'}>
                {have.toLocaleString('fr-FR')}/{need.toLocaleString('fr-FR')}
              </span>
            </span>
          );
        })}
      </div>
      {showMissingLine && missing.length > 0 && (
        <div className="flex items-center gap-1 text-[10.5px] font-medium text-rose-300">
          <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">
            Manque :{' '}
            {missing
              .map((m) => `${m.missing.toLocaleString('fr-FR')} ${RESOURCE_META[m.key].label}`)
              .join(', ')}
          </span>
        </div>
      )}
    </div>
  );
}

export const WorkshopModal: React.FC<WorkshopModalProps> = ({
  open,
  progression,
  combat,
  discoveredSystems = 1,
  unlockedPlans = [],
  captainXp = {},
  enemyAlert = 0,
  onUnlockPlan,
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
  const [showGuide, setShowGuide] = useState(false);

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
  const repairMissing = needsRepair ? formatMissingText(repairCost, cargo) : '';

  const nextSlotCost =
    fleet.unlockedSlots < MAX_FLEET_SLOTS
      ? getFleetSlotUnlockCost(fleet.unlockedSlots + 1)
      : null;
  const canUnlockSlot = nextSlotCost !== null && canAfford(cargo, nextSlotCost);
  const slotMissing = nextSlotCost ? formatMissingText(nextSlotCost, cargo) : '';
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
      className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-[#02050B]/88 p-0 sm:p-4 landscape:p-0 landscape:sm:p-0 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Atelier, soute et flotte"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-shell flex h-full w-full flex-col overflow-hidden rounded-none text-sky-50 sm:h-auto sm:max-h-[90%] sm:max-w-5xl sm:rounded-[4px] landscape:h-full landscape:max-h-none landscape:max-w-none landscape:rounded-none">
        {/* Compact Responsive Header (merges Title + Resource Ledger on one crisp row in landscape!) */}
        <div
          className="flex shrink-0 items-center justify-between gap-2 bg-sky-950/25 px-3 py-1.5 sm:px-4 sm:py-2.5 landscape:py-1 landscape:px-3"
          style={{
            paddingTop: 'max(0.35rem, env(safe-area-inset-top))',
            paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
          }}
        >
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <Wrench className="h-4 w-4 text-sky-300 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="font-display text-xs font-semibold tracking-[0.07em] text-sky-50 truncate sm:text-sm landscape:text-xs">
                Atelier &amp; Flotte
              </h2>
              <p className="hidden text-[11px] text-sky-200/55 truncate sm:block landscape:hidden">
                Améliorations, réparations et gestion des vaisseaux
              </p>
            </div>
          </div>

          {/* Inline resource ledger in landscape mode to maximize scrollable content area */}
          <div className="hidden landscape:flex flex-1 items-center justify-center gap-2.5 overflow-x-auto px-2 min-w-0">
            {RESOURCE_ORDER.map((rk) => {
              const meta = RESOURCE_META[rk];
              return (
                <div key={rk} className="flex items-baseline gap-1 whitespace-nowrap">
                  <span className="text-[10px] font-semibold" style={{ color: meta.color }}>
                    {meta.short}
                  </span>
                  <span className="font-telemetry text-xs font-semibold text-sky-50">
                    {(cargo[rk] ?? 0).toLocaleString('fr-FR')}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowGuide((prev) => !prev)}
              aria-pressed={showGuide}
              className={`flex h-8 items-center gap-1 rounded-[2px] border px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                showGuide
                  ? 'border-sky-300/80 bg-sky-400/20 text-white'
                  : 'border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:text-white'
              }`}
              title="À quoi servent les crédits et ressources ?"
            >
              <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Guide</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/12 hover:text-white transition-colors"
              aria-label="Fermer l'atelier"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="holo-hairline shrink-0" />

        {/* Portrait / non-landscape resource ledger row */}
        <div className="grid shrink-0 grid-cols-4 gap-y-0.5 divide-x divide-sky-300/12 bg-sky-950/15 sm:grid-cols-6 landscape:hidden">
          {RESOURCE_ORDER.map((rk) => {
            const meta = RESOURCE_META[rk];
            return (
              <div key={rk} className="px-1.5 py-1.5 text-center sm:px-2 sm:py-2">
                <div className="text-[10px] font-medium truncate sm:text-[10.5px]" style={{ color: meta.color }}>
                  <span className="hidden sm:inline">{meta.label}</span>
                  <span className="sm:hidden">{meta.short}</span>
                </div>
                <div className="mt-0.5 font-telemetry text-xs font-semibold text-sky-50 sm:text-sm">
                  {(cargo[rk] ?? 0).toLocaleString('fr-FR')}
                </div>
              </div>
            );
          })}
        </div>

        <div className="holo-hairline shrink-0 landscape:hidden" />

        {/* Compact Holographic Underline Navigation Rail */}
        <div
          className="grid shrink-0 grid-cols-4 border-b border-sky-300/14 px-1.5 sm:px-4"
          style={{
            paddingLeft: 'max(0.4rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.4rem, env(safe-area-inset-right))',
          }}
        >
          <button
            type="button"
            onClick={() => setTab('upgrades')}
            className={`flex min-h-[34px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[38px] landscape:min-h-[32px] sm:gap-2 sm:text-xs ${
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
            className={`flex min-h-[34px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[38px] landscape:min-h-[32px] sm:gap-2 sm:text-xs ${
              tab === 'cargo'
                ? 'bg-emerald-400/10 text-emerald-100 shadow-[inset_0_-2px_0_rgba(52,211,153,0.92)]'
                : 'text-sky-200/55 hover:text-sky-100'
            }`}
          >
            <Package className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Soute &amp; Guide</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('fleet')}
            className={`flex min-h-[34px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[38px] landscape:min-h-[32px] sm:gap-2 sm:text-xs ${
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
          <button
            type="button"
            onClick={() => setTab('progress')}
            className={`flex min-h-[34px] items-center justify-center gap-1.5 px-1.5 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[38px] landscape:min-h-[32px] sm:gap-2 sm:text-xs ${
              tab === 'progress'
                ? 'bg-violet-400/10 text-violet-100 shadow-[inset_0_-2px_0_rgba(167,139,250,0.92)]'
                : 'text-sky-200/55 hover:text-sky-100'
            }`}
          >
            <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Progression</span>
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-2.5 sm:p-4 landscape:p-2.5 space-y-3 sm:space-y-4"
          style={{
            paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
            paddingLeft: 'max(0.65rem, env(safe-area-inset-left))',
            paddingRight: 'max(0.65rem, env(safe-area-inset-right))',
          }}
        >
          {/* Toggleable / concise plain-French Economy Explanation Strip */}
          {(showGuide || tab === 'upgrades') && (
            <div className="rounded-[3px] border border-sky-300/20 bg-sky-950/35 px-3 py-2 text-[11px] leading-relaxed text-sky-100/85">
              {showGuide ? (
                <div className="space-y-1.5">
                  <div className="font-display text-xs font-semibold text-sky-200">
                    À quoi servent crédits et ressources ?
                  </div>
                  <p>
                    <strong className="text-emerald-300">Crédits</strong> : paient chaque amélioration de vaisseau, les réparations en vol et les emplacements de flotte supplémentaires.
                  </p>
                  <p>
                    <strong className="text-slate-200">Titane</strong>,{' '}
                    <strong className="text-sky-300">Silicium</strong>,{' '}
                    <strong className="text-amber-300">Cristal Plasma</strong> et{' '}
                    <strong className="text-violet-300">Noyaux Quantiques</strong> : matériaux de fabrication demandés par les améliorations avancées. Le <strong>Hangar 3D reste 100 % gratuit</strong>.
                  </p>
                  <p className="text-sky-200/75">
                    <strong>Comment en gagner ?</strong> Abattez des chasseurs et corvettes ennemis, détruisez les <strong>points faibles des croiseurs géants</strong> (bonus rare !) ou approchez-vous des <strong>épaves</strong> pour récupérer leurs conteneurs.
                  </p>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong className="text-emerald-300">Crédits</strong> &amp; <strong className="text-sky-200">ressources</strong> servent à améliorer, réparer et agrandir la flotte. Gagnez-les sur les ennemis, les <strong>points faibles de croiseurs</strong> et les épaves.
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowGuide(true)}
                    className="shrink-0 text-[10.5px] font-medium text-sky-300 underline decoration-sky-300/50 hover:text-white"
                  >
                    Détails
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'upgrades' && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 landscape:grid-cols-2 landscape:lg:grid-cols-3 gap-2.5 sm:gap-3">
                {UPGRADE_DEFS.map((def) => {
                  const lvl = upgrades[def.key];
                  const isMax = lvl >= MAX_UPGRADE_LEVEL;
                  const cost = isMax ? null : def.costForLevel(lvl + 1);
                  const affordable = cost ? canAfford(cargo, cost) : false;
                  const missingShort = cost && !affordable ? formatMissingText(cost, cargo) : '';

                  return (
                    <div
                      key={def.key}
                      className={`holo-card flex flex-col justify-between gap-2.5 rounded-[3px] p-3 landscape:p-2.5 ${
                        !isMax && !affordable ? 'border-rose-400/22' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="font-display text-xs sm:text-sm font-semibold tracking-wide text-sky-50">
                            {def.title}
                          </h3>
                          <p className="mt-0.5 text-[11px] text-sky-200/60 line-clamp-2">{def.summary}</p>
                          <div className="mt-1 font-telemetry text-[10.5px] text-sky-300">
                            {def.statLabel(lvl)}
                            {!isMax && (
                              <span className="text-sky-200/50"> → {def.statLabel(lvl + 1)}</span>
                            )}
                          </div>
                        </div>
                        <span className="font-telemetry text-[11px] font-medium text-sky-200/80 shrink-0">
                          Niv. {lvl}/{MAX_UPGRADE_LEVEL}
                        </span>
                      </div>

                      {/* 5-step holographic segment track */}
                      <div className="grid grid-cols-5 gap-1">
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

                      <div className="flex items-end justify-between gap-2 border-t border-sky-300/12 pt-2">
                        <div className="min-w-0 flex-1">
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
                            title={!affordable && missingShort ? `Manque : ${missingShort}` : `Passer au niveau ${lvl + 1}`}
                            onClick={() => onUpgrade(def.key)}
                            className={`min-h-[34px] rounded-[2px] border px-3 text-[11px] font-medium transition-colors shrink-0 whitespace-nowrap ${
                              affordable
                                ? 'border-sky-300/65 bg-sky-400/18 text-sky-50 shadow-[inset_0_0_12px_rgba(56,189,248,0.18)] hover:bg-sky-400/28'
                                : 'border-rose-400/25 bg-rose-950/25 text-rose-200/70 cursor-not-allowed'
                            }`}
                          >
                            {affordable ? `Améliorer Niv. ${lvl + 1}` : 'Insuffisant'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="holo-hairline" />

              {/* Clean Live Specs Summary Footer */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <div className="text-[10.5px] text-sky-200/55">Lasers gimbal</div>
                  <div className="mt-0.5 font-telemetry text-xs sm:text-sm font-medium text-sky-300">
                    {stats.laserDamage} dmg · {(1 / stats.laserCooldown).toFixed(1)}/s
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] text-sky-200/55">Missiles guidés</div>
                  <div className="mt-0.5 font-telemetry text-xs sm:text-sm font-medium text-amber-300">
                    {stats.missileDamage} dmg · ×{stats.missileMaxAmmo}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] text-sky-200/55">Bouclier / Coque</div>
                  <div className="mt-0.5 font-telemetry text-xs sm:text-sm font-medium text-emerald-300">
                    {stats.maxShield} / {stats.maxHull}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] text-sky-200/55">Poussée / Aimant</div>
                  <div className="mt-0.5 font-telemetry text-xs sm:text-sm font-medium text-violet-300">
                    ×{stats.thrustMult.toFixed(2)} · {stats.tractorRange} m
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === 'cargo' && (
            <div className="space-y-3.5">
              {/* Ship Integrity & Instant Field Repair */}
              <div className="holo-card rounded-[3px] p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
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
                    className="flex min-h-[34px] items-center gap-1.5 rounded-[2px] border border-rose-400/45 bg-rose-500/12 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/22 transition-colors whitespace-nowrap"
                  >
                    <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Appeler croiseur &amp; escorte</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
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
                    <div className="mb-1 flex items-center justify-between text-xs">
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

                <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-sky-300/12 pt-2.5">
                  <div className="min-w-0 flex-1">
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
                    title={needsRepair && !canRepair ? `Manque : ${repairMissing}` : undefined}
                    onClick={onRepairHull}
                    className={`flex min-h-[36px] items-center gap-1.5 rounded-[2px] border px-3.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      canRepair
                        ? 'border-emerald-300/65 bg-emerald-400/16 text-emerald-100 hover:bg-emerald-400/26'
                        : 'border-sky-300/12 bg-sky-950/30 text-sky-200/40 cursor-not-allowed'
                    }`}
                  >
                    <Hammer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{needsRepair && !canRepair ? 'Insuffisant' : 'Réparer la coque'}</span>
                  </button>
                </div>
              </div>

              {/* Complete Resource Usage & Source Guide */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {RESOURCE_ORDER.map((rk) => {
                  const meta = RESOURCE_META[rk];
                  return (
                    <div key={rk} className="holo-card rounded-[3px] p-3 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: meta.color }}>
                          {meta.label} ({meta.short})
                        </span>
                        <span className="font-telemetry text-sm font-semibold text-sky-50">
                          {(cargo[rk] ?? 0).toLocaleString('fr-FR')}
                        </span>
                      </div>
                      <p className="text-[11px] text-sky-100/85">
                        <span className="text-sky-300/85 font-medium">Utilité : </span>
                        {meta.usage}
                      </p>
                      <p className="text-[11px] text-sky-200/65">
                        <span className="text-amber-300/85 font-medium">Gain : </span>
                        {meta.source}
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="holo-hairline" />

              {/* Career Statistics Strip */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <div className="text-[11px] text-sky-200/55">Ennemis abattus</div>
                  <div className="mt-0.5 font-telemetry text-lg font-semibold text-rose-300">
                    {progression.kills}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-sky-200/55">Épaves pillées</div>
                  <div className="mt-0.5 font-telemetry text-lg font-semibold text-amber-300">
                    {progression.wrecksLooted}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-sky-200/55">Protection soute</div>
                  <div className="mt-0.5 font-telemetry text-lg font-semibold text-emerald-300">
                    {Math.round((1 - stats.deathCargoLossRate) * 100)}%
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'fleet' && (
            <div className="space-y-3">
              <div className="holo-card rounded-[3px] border border-sky-300/25 bg-sky-950/30 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-xs sm:text-sm font-semibold tracking-wide text-sky-50">
                    À quoi sert la Flotte et comment changer de vaisseau
                  </span>
                  <span className="font-telemetry text-[11px] text-sky-300 shrink-0">
                    {fleet.ships.length} / {fleet.unlockedSlots} emplacements actifs
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs leading-relaxed text-sky-100/80">
                  <p>
                    <strong className="font-semibold text-sky-50">Utilité :</strong> conservez plusieurs appareils spécialisés (un chasseur agile pour explorer et esquiver, ou un croiseur / porte-vaisseaux pour les combats) sans écraser vos créations. Vos améliorations et votre soute restent partagées.
                  </p>
                  <p>
                    <strong className="font-semibold text-sky-50">Changer de vaisseau :</strong> appuyez sur{' '}
                    <span className="font-semibold text-sky-200">« Piloter »</span> sur une autre carte pour basculer immédiatement en vol (le vaisseau actif indique{' '}
                    <span className="font-semibold text-amber-300">« En vol »</span>). Appuyez sur{' '}
                    <span className="font-semibold text-sky-200">« Modifier »</span> pour le retoucher gratuitement dans le Hangar 3D.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 landscape:lg:grid-cols-3 gap-2.5 sm:gap-3">
                {fleet.ships.map((ship) => {
                  const isActive = ship.id === fleet.activeId;
                  const isRenaming = renamingId === ship.id;
                  return (
                    <div
                      key={ship.id}
                      className={`flex flex-col justify-between gap-3 rounded-[3px] border p-3 transition-colors ${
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
                          <span className="font-telemetry text-[10px] font-medium tracking-wider uppercase text-amber-300 shrink-0">
                            En vol
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 border-t border-sky-300/12 pt-2.5">
                        {!isActive && (
                          <button
                            type="button"
                            onClick={() => onSelectFleetShip(ship.id)}
                            className="min-h-[34px] flex-1 rounded-[2px] border border-sky-300/60 bg-sky-400/16 px-2.5 text-xs font-medium text-sky-50 hover:bg-sky-400/26 transition-colors whitespace-nowrap"
                          >
                            Piloter
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onEditFleetShipInHangar(ship.id)}
                          className="min-h-[34px] flex-1 rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-2.5 text-xs font-medium text-sky-100 hover:border-sky-300/45 hover:bg-sky-400/14 transition-colors whitespace-nowrap"
                        >
                          Modifier
                        </button>
                        {fleet.ships.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteFleetShip(ship.id)}
                            className="flex h-[34px] w-[34px] items-center justify-center rounded-[2px] border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/22 transition-colors"
                            aria-label="Retirer ce vaisseau"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}

                {hasFreeSlot && (
                  <button
                    type="button"
                    onClick={onCreateFleetShip}
                    className="flex min-h-[118px] flex-col items-center justify-center gap-1 rounded-[3px] border border-dashed border-sky-300/40 bg-sky-400/[0.05] p-3 text-sky-200 hover:border-sky-300/70 hover:bg-sky-400/[0.1] transition-colors"
                  >
                    <Plus className="h-5 w-5 text-sky-300" aria-hidden="true" />
                    <span className="font-display text-xs sm:text-sm font-semibold tracking-wide">
                      Nouveau vaisseau (Gratuit)
                    </span>
                    <span className="text-[11px] text-sky-200/60">
                      Emplacement {fleet.ships.length + 1} sur {fleet.unlockedSlots}
                    </span>
                  </button>
                )}

                {fleet.unlockedSlots < MAX_FLEET_SLOTS && nextSlotCost && (
                  <div className="holo-card flex flex-col justify-between gap-2.5 rounded-[3px] p-3">
                    <div className="flex items-center gap-2 text-amber-300">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className="font-display text-xs sm:text-sm font-semibold tracking-wide">
                        Emplacement #{fleet.unlockedSlots + 1} / {MAX_FLEET_SLOTS}
                      </span>
                    </div>
                    <CostReadout cost={nextSlotCost} cargo={cargo} />
                    <button
                      type="button"
                      disabled={!canUnlockSlot}
                      title={!canUnlockSlot && slotMissing ? `Manque : ${slotMissing}` : undefined}
                      onClick={onUnlockFleetSlot}
                      className={`min-h-[34px] w-full rounded-[2px] border text-xs font-medium transition-colors ${
                        canUnlockSlot
                          ? 'border-amber-300/65 bg-amber-400/16 text-amber-100 hover:bg-amber-400/26'
                          : 'border-rose-400/25 bg-rose-950/25 text-rose-200/70 cursor-not-allowed'
                      }`}
                    >
                      {canUnlockSlot ? "Débloquer l'emplacement" : 'Insuffisant'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'progress' && (() => {
            const totalCapXp = Object.values(captainXp).reduce((a, b) => a + (b || 0), 0);
            const fleetLvl = computeFleetLevel({
              kills: progression.kills,
              wrecksLooted: progression.wrecksLooted,
              asteroidsMined: progression.asteroidsMined,
              discoveredSystems,
              totalCaptainXp: totalCapXp,
            });
            const alert = getEnemyAlertSummary(enemyAlert);
            const roadmap = evaluateCampaignRoadmap({
              fleetLevel: fleetLvl.level,
              kills: progression.kills,
              wrecksLooted: progression.wrecksLooted,
              asteroidsMined: progression.asteroidsMined,
              discoveredSystems,
              ownedClasses: fleet.ships.map((s) => s.shipClass),
              unlockedPlans,
              resources: cargo,
            });

            return (
              <div className="space-y-4">
                {/* Fleet level + Enemy alert header cards */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="holo-card rounded-[3px] p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-xs font-semibold uppercase tracking-wider text-violet-200">
                        Flotte niv. {fleetLvl.level} · {fleetLvl.title}
                      </span>
                      <span className="font-telemetry text-[11px] text-sky-200/80">
                        {fleetLvl.xp} / {fleetLvl.nextLevelXp} XP
                      </span>
                    </div>
                    <div className="holo-bar-track w-full !h-[5px]">
                      <div className="holo-bar-fill bg-violet-400" style={{ width: `${fleetLvl.progressPct}%` }} />
                    </div>
                  </div>
                  <div className="holo-card rounded-[3px] p-3 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-display text-xs font-semibold uppercase tracking-wider text-rose-200">
                        Alerte ennemie · {alert.label}
                      </span>
                      <span className="font-telemetry text-[11px] text-rose-200">
                        {alert.value} / 100
                      </span>
                    </div>
                    <div className="holo-bar-track w-full !h-[5px]">
                      <div
                        className={`holo-bar-fill ${
                          alert.tier === 'manhunt'
                            ? 'bg-rose-500'
                            : alert.tier === 'hunted'
                              ? 'bg-orange-400'
                              : alert.tier === 'watch'
                                ? 'bg-amber-400'
                                : 'bg-emerald-400'
                        }`}
                        style={{ width: `${alert.value}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* 30-minute roadmap */}
                <div className="holo-card rounded-[3px] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="font-display text-xs font-semibold uppercase tracking-wider text-sky-100">
                      Parcours 30 min — De la corvette au premier croiseur
                    </div>
                    <span className="font-telemetry text-[11px] text-emerald-300">
                      {roadmap.completedCount}/{roadmap.steps.length} · {roadmap.overallPct} %
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {roadmap.steps.map((step) => (
                      <div
                        key={step.id}
                        className={`rounded-[2px] border p-2.5 space-y-1 ${
                          step.done
                            ? 'border-emerald-400/45 bg-emerald-500/10'
                            : 'border-sky-300/20 bg-slate-900/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[10.5px]">
                          <span className="font-semibold text-slate-100">{step.title}</span>
                          <span className="font-telemetry text-[10px] text-sky-300/80">{step.timeWindow}</span>
                        </div>
                        <p className="text-[10.5px] text-slate-300/90">{step.goal}</p>
                        <div className="holo-bar-track w-full !h-[3px]">
                          <div
                            className={`holo-bar-fill ${step.done ? 'bg-emerald-400' : 'bg-sky-400'}`}
                            style={{ width: `${step.progressPct}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Unlockable ship plans */}
                <div className="holo-card rounded-[3px] p-3 space-y-2.5">
                  <div className="font-display text-xs font-semibold uppercase tracking-wider text-amber-200">
                    Plans de vaisseaux
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {SHIP_BLUEPRINT_PLANS.map((plan) => {
                      const unlocked = unlockedPlans.includes(plan.id);
                      const check = canUnlockPlan(plan, {
                        cargo,
                        fleetLevel: fleetLvl.level,
                        kills: progression.kills,
                        wrecksLooted: progression.wrecksLooted,
                        discoveredSystems,
                        unlockedPlans,
                      });
                      return (
                        <div
                          key={plan.id}
                          className={`rounded-[2px] border p-2.5 flex flex-col justify-between gap-2 ${
                            unlocked
                              ? 'border-emerald-400/45 bg-emerald-500/10'
                              : 'border-sky-300/20 bg-slate-950/50'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between text-xs font-semibold text-slate-100">
                              <span>{plan.title}</span>
                              {unlocked && <Check className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />}
                            </div>
                            <p className="text-[10.5px] text-slate-300/85">{plan.description}</p>
                          </div>
                          {!unlocked && (
                            <div className="space-y-1.5">
                              <CostReadout cost={plan.cost} cargo={cargo} showMissingLine={false} />
                              <button
                                type="button"
                                disabled={!check.ok || !onUnlockPlan}
                                onClick={() => onUnlockPlan?.(plan.id)}
                                className={`min-h-[30px] w-full rounded-[2px] border text-[11px] font-medium transition-colors ${
                                  check.ok
                                    ? 'border-amber-300/70 bg-amber-400/18 text-amber-50 hover:bg-amber-400/28'
                                    : 'border-slate-700/80 bg-slate-900/50 text-slate-400 cursor-not-allowed'
                                }`}
                              >
                                {check.ok ? 'Débloquer le plan' : check.reason}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Captain XP roster */}
                <div className="holo-card rounded-[3px] p-3 space-y-2">
                  <div className="font-display text-xs font-semibold uppercase tracking-wider text-sky-200">
                    Expérience des capitaines
                  </div>
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {REBEL_CAPTAINS.slice(0, 6).map((cap) => {
                      const rank = getCaptainRank(cap.id, captainXp[cap.id] ?? 0);
                      return (
                        <div key={cap.id} className="rounded-[2px] border border-sky-300/15 bg-slate-950/40 px-2.5 py-2 space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-slate-100">{cap.name}</span>
                            <span className="font-telemetry text-[10px] text-sky-300">
                              Niv. {rank.level} · {rank.rankLabel}
                            </span>
                          </div>
                          <div className="holo-bar-track w-full !h-[3px]">
                            <div className="holo-bar-fill bg-sky-400" style={{ width: `${rank.progressPct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
