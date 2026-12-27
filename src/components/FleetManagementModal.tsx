import {
  Anchor,
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Compass,
  Edit3,
  Lock,
  Navigation,
  Plus,
  Shield,
  ShoppingCart,
  Trash2,
  UserCheck,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { YardPreview } from './YardPreview';
import { DESIGNS, yardLength } from '../engine/fleetDesigns';
import { useEffect, useMemo, useState } from 'react';
import { SHIP_CLASSES, type ShipClassId } from '../engine/enemyShipGenerator';
import {
  computeCommandPoints,
  ESCORT_ROLE_ORDER,
  FLEET_FORMATIONS,
  FLEET_ROLES,
  FLEET_SPACINGS,
  getShipCommandCost,
  getShipSellValue,
  getShipStatusMeta,
  REBEL_CAPTAIN_BY_ID,
  REBEL_CAPTAINS,
  SHIPYARD_CATALOG,
} from '../engine/fleetManager';
import {
  canAfford,
  getFleetSlotUnlockCost,
  MAX_FLEET_SLOTS,
  RESOURCE_META,
  RESOURCE_ORDER,
  type FleetFormation,
  type FleetShipAssignment,
  type FleetShipEntry,
  type FleetShipRole,
  type FleetSpacing,
  type ResourceCargo,
} from '../engine/gameProgression';
import { requiredHullPlan } from '../engine/fleetManager';
import type { GameState } from '../engine/gameState';
import { createFullSubsystems, type SubsystemId } from '../engine/shipSubsystems';
import type { CombatTelemetry } from '../engine/types';
import { tapProps } from '../utils/tap';
import { ShipSubsystemSchematic } from './ShipSubsystemSchematic';

interface FleetManagementModalProps {
  open: boolean;
  gameState: GameState;
  combat?: CombatTelemetry;
  feedback?: { tone: 'ok' | 'error'; text: string } | null;
  onClearFeedback: () => void;
  onClose: () => void;
  onSelectFlagship: (shipId: string) => void;
  onSetAssignment: (shipId: string, assignment: FleetShipAssignment) => void;
  onSetRole: (shipId: string, role: FleetShipRole) => void;
  onAssignCaptain: (shipId: string, captainId: string | null) => void;
  onSetFormation: (formation: FleetFormation, spacing?: FleetSpacing) => void;
  onRenameShip: (shipId: string, name: string) => void;
  onBuyShip: (shipClass: ShipClassId, modelIndex: number) => void;
  onSellShip: (shipId: string) => void;
  onUnlockSlot: () => void;
  onEditInHangar: (shipId: string) => void;
  onOpenRepairBay?: (shipId: string) => void;
  escortBehavior?: 'follow' | 'hold_distance';
  escortDistanceM?: number;
  onSetEscortBehavior?: (behavior: 'follow' | 'hold_distance') => void;
  onSetEscortDistance?: (distanceM: number) => void;
}

function CostRow({
  cost,
  cargo,
  mode = 'cost',
}: {
  cost: Partial<ResourceCargo>;
  cargo?: ResourceCargo;
  mode?: 'cost' | 'refund';
}) {
  const entries = RESOURCE_ORDER.filter((k) => (cost[k] ?? 0) > 0);
  if (entries.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-telemetry text-[11px] tabular-nums">
      {entries.map((k) => {
        const val = cost[k] ?? 0;
        const missing = mode === 'cost' && cargo ? (cargo[k] ?? 0) < val : false;
        return (
          <span
            key={k}
            className={missing ? 'text-rose-300' : mode === 'refund' ? 'text-emerald-300' : 'text-sky-100/90'}
          >
            {mode === 'refund' ? '+' : ''}
            {val}{' '}
            <span style={{ color: missing ? '#FDA4AF' : RESOURCE_META[k].color }}>
              {RESOURCE_META[k].short}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function FormationDiagram({
  formation,
  spacing,
  deployedCount,
}: {
  formation: FleetFormation;
  spacing: FleetSpacing;
  deployedCount: number;
}) {
  const escorts = Math.max(0, Math.min(7, deployedCount - 1));
  const spread = spacing === 'close' ? 0.72 : spacing === 'far' ? 1.24 : 1.0;

  const escortPoints: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < escorts; i++) {
    const rank = Math.floor(i / 2) + 1;
    const side = i % 2 === 0 ? -1 : 1;
    if (formation === 'wedge') {
      escortPoints.push({
        x: 70 + side * (16 * rank * spread),
        y: 26 + rank * (13 * spread),
      });
    } else if (formation === 'echelon') {
      escortPoints.push({
        x: 42 + (i + 1) * (13 * spread),
        y: 24 + (i + 1) * (10 * spread),
      });
    } else if (formation === 'line') {
      escortPoints.push({
        x: 70 + side * (18 * rank * spread),
        y: 34 + (spacing === 'far' ? 4 : 0),
      });
    } else {
      const angle = (i / Math.max(1, escorts)) * Math.PI * 1.35 + Math.PI * 0.82;
      escortPoints.push({
        x: 70 + Math.cos(angle) * (26 * spread),
        y: 42 + Math.sin(angle) * (16 * spread),
      });
    }
  }

  const flagshipX = formation === 'echelon' ? 42 : 70;
  const flagshipY = formation === 'line' ? 34 : 24;

  return (
    <svg
      viewBox="0 0 140 82"
      className="h-[72px] w-[124px] shrink-0 rounded-[2px] border border-sky-300/18 bg-[#040914]/90"
      aria-label={`Schéma de formation ${formation}`}
    >
      <line x1="70" y1="6" x2="70" y2="76" stroke="rgba(125,211,252,0.12)" strokeDasharray="2 3" />
      <line x1="8" y1="41" x2="132" y2="41" stroke="rgba(125,211,252,0.12)" strokeDasharray="2 3" />
      {escortPoints.map((pt, idx) => {
        const cx = Math.max(10, Math.min(130, pt.x));
        const cy = Math.max(10, Math.min(72, pt.y));
        return (
          <g key={idx}>
            <line
              x1={flagshipX}
              y1={flagshipY}
              x2={cx}
              y2={cy}
              stroke="rgba(56,189,248,0.22)"
              strokeWidth="0.9"
            />
            <polygon
              points={`${cx},${cy - 4.2} ${cx - 3.6},${cy + 3.4} ${cx + 3.6},${cy + 3.4}`}
              fill="#38BDF8"
              fillOpacity="0.88"
            />
          </g>
        );
      })}
      <polygon
        points={`${flagshipX},${flagshipY - 5.5} ${flagshipX - 4.8},${flagshipY + 4.5} ${flagshipX + 4.8},${flagshipY + 4.5}`}
        fill="#F8FAFC"
        stroke="#38BDF8"
        strokeWidth="1"
      />
    </svg>
  );
}

export function FleetManagementModal({
  open,
  gameState,
  combat,
  feedback,
  onClearFeedback,
  onClose,
  onSelectFlagship,
  onSetAssignment,
  onSetRole,
  onAssignCaptain,
  onSetFormation,
  onRenameShip,
  onBuyShip,
  onSellShip,
  onUnlockSlot,
  onEditInHangar,
  onOpenRepairBay,
  escortBehavior = 'follow',
  escortDistanceM = 320,
  onSetEscortBehavior,
  onSetEscortDistance,
}: FleetManagementModalProps) {
  const [preview,setPreview]=useState<(typeof DESIGNS)[ShipClassId][number]|null>(null);
  useEffect(()=>{ if(!open)setPreview(null); },[open]);
  const [tab, setTab] = useState<'fleet' | 'shipyard'>('fleet');
  const [choices,setChoices] = useState<Partial<Record<ShipClassId,number>>>({});
  const [selectedShipId, setSelectedShipId] = useState<string>(gameState.fleet.activeId);
  const [showCpBreakdown, setShowCpBreakdown] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmSellId, setConfirmSellId] = useState<string | null>(null);
  const [selectedSubsystemId, setSelectedSubsystemId] = useState<SubsystemId | null>(null);

  const fleet = gameState.fleet;
  const cargo = gameState.resources;

  const cp = useMemo(() => computeCommandPoints(gameState), [gameState]);

  useEffect(() => {
    if (!fleet.ships.some((s) => s.id === selectedShipId)) {
      setSelectedShipId(fleet.activeId);
    }
  }, [fleet.ships, fleet.activeId, selectedShipId]);

  useEffect(() => {
    setEditingName(false);
    setConfirmSellId(null);
  }, [selectedShipId, open]);

  if (!open) return null;

  const selectedShip: FleetShipEntry =
    fleet.ships.find((s) => s.id === selectedShipId) ??
    fleet.ships.find((s) => s.id === fleet.activeId) ??
    fleet.ships[0];

  const getEffectiveHullPct = (ship: FleetShipEntry): number => {
    if (ship.id === fleet.activeId && combat && combat.maxHull > 0) {
      return Math.max(0, Math.min(100, Math.round((combat.hull / combat.maxHull) * 100)));
    }
    return ship.hullPct;
  };

  const getEffectiveStatus = (ship: FleetShipEntry) => {
    const pct = getEffectiveHullPct(ship);
    if (ship.id === fleet.activeId && combat) {
      if (pct <= 0) {
        return ship.shipClass === 'cruiser' ? 'disabled_cruiser' : 'wreck';
      }
      if (pct < 85) return 'damaged';
      return 'operational';
    }
    return ship.status;
  };

  const selectedIsFlagship = selectedShip.id === fleet.activeId;
  const selectedHullPct = getEffectiveHullPct(selectedShip);
  const selectedStatus = getEffectiveStatus(selectedShip);
  const selectedStatusMeta = getShipStatusMeta(selectedStatus, selectedHullPct);
  const selectedCostPc = getShipCommandCost(selectedShip);
  const selectedCaptain = selectedShip.captainId ? REBEL_CAPTAIN_BY_ID[selectedShip.captainId] : null;
  const selectedSellRefund = getShipSellValue(selectedShip.shipClass, selectedHullPct);

  const cpFillPct = Math.min(100, Math.round((cp.used / Math.max(1, cp.max)) * 100));
  const canUnlockMoreSlots = fleet.unlockedSlots < MAX_FLEET_SLOTS;
  const nextSlotCost = canUnlockMoreSlots ? getFleetSlotUnlockCost(fleet.unlockedSlots + 1) : null;
  const canAffordSlot = nextSlotCost ? canAfford(cargo, nextSlotCost) : false;

  const captainOwnerMap = new Map<string, string>();
  for (const s of fleet.ships) {
    if (s.captainId) captainOwnerMap.set(s.captainId, s.name);
  }

  const startRename = () => {
    setNameDraft(selectedShip.name);
    setEditingName(true);
  };

  const commitRename = () => {
    const clean = nameDraft.trim().slice(0, 24);
    if (clean) {
      onRenameShip(selectedShip.id, clean);
    }
    setEditingName(false);
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#02050B]/82"
      style={{
        paddingTop: 'var(--hud-edge-t)',
        paddingRight: 'var(--hud-edge-r)',
        paddingBottom: 'var(--hud-edge-b)',
        paddingLeft: 'var(--hud-edge-l)',
      }}
      onClick={onClose}
    >
      <div
        className="modal-shell flex h-[min(92dvh,840px)] w-full max-w-6xl flex-col overflow-hidden rounded-[4px] text-sky-100"
        onClick={(e) => e.stopPropagation()}
      >
        {preview && <YardPreview initial={preview} close={()=>setPreview(null)}/>}
        {/* Top Command Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-sky-300/16 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Compass className="h-4 w-4 text-sky-300 shrink-0" aria-hidden="true" />
              <h2 className="font-display text-sm sm:text-base font-semibold tracking-[0.1em] uppercase text-sky-50 truncate">
                Commandement de flotte
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-sky-200/65">
              Escadre rebelle · Vous pilotez le vaisseau amiral ; vos ailiers suivent votre formation ou tiennent la distance.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden md:flex items-center gap-3 border-r border-sky-300/18 pr-3 font-telemetry text-[11px] tabular-nums">
              {RESOURCE_ORDER.map((k) => (
                <span key={k} className="whitespace-nowrap">
                  <span style={{ color: RESOURCE_META[k].color }}>{RESOURCE_META[k].short}</span>{' '}
                  <span className="text-sky-50">{cargo[k]}</span>
                </span>
              ))}
            </div>
            <button
              type="button"
              {...tapProps(onClose)}
              aria-label="Fermer la gestion de flotte"
              className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-[2px] border border-sky-300/22 text-sky-200/80 hover:border-sky-300/55 hover:bg-sky-400/12 hover:text-white transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Command Points Telemetry Strip + Navigation Tabs */}
        <div className="shrink-0 border-b border-sky-300/16 bg-[#050B16]/75 px-4 py-2.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Tabs */}
            <div className="flex items-center gap-1" role="tablist" aria-label="Sections de la flotte">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'fleet'}
                {...tapProps(() => setTab('fleet'))}
                className={`flex h-9 items-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors ${
                  tab === 'fleet'
                    ? 'border-sky-300/65 bg-sky-400/16 text-sky-50'
                    : 'border-sky-300/16 bg-transparent text-sky-200/70 hover:border-sky-300/35 hover:text-sky-100'
                }`}
              >
                <Users className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>Escadre ({fleet.ships.length}/{fleet.unlockedSlots})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'shipyard'}
                {...tapProps(() => setTab('shipyard'))}
                className={`flex h-9 items-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors ${
                  tab === 'shipyard'
                    ? 'border-amber-300/65 bg-amber-400/16 text-amber-50'
                    : 'border-sky-300/16 bg-transparent text-sky-200/70 hover:border-sky-300/35 hover:text-sky-100'
                }`}
              >
                <ShoppingCart className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                <span>Chantier naval</span>
              </button>
            </div>

            {/* Command Points Gauge */}
            <div className="flex flex-1 min-w-[230px] max-w-md items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2 text-[11px]">
                  <span className="font-display tracking-[0.1em] uppercase text-sky-300/90">
                    Points de commandement
                  </span>
                  <span className="font-telemetry tabular-nums text-sky-50 font-semibold">
                    {cp.used} / {cp.max} PC
                    <span className="ml-1.5 font-normal text-sky-200/65">
                      ({Math.max(0, cp.available)} libres)
                    </span>
                  </span>
                </div>
                <div className="mt-1 h-[5px] w-full overflow-hidden rounded-[1px] bg-sky-950/90 border border-sky-300/18">
                  <div
                    className={`h-full transition-all duration-200 ${
                      cp.used > cp.max
                        ? 'bg-rose-400'
                        : cpFillPct >= 85
                          ? 'bg-amber-400'
                          : 'bg-sky-400'
                    }`}
                    style={{ width: `${cpFillPct}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                {...tapProps(() => setShowCpBreakdown((v) => !v))}
                aria-expanded={showCpBreakdown}
                className="flex h-8 shrink-0 items-center gap-1 rounded-[2px] border border-sky-300/22 px-2 text-[11px] text-sky-200/80 hover:border-sky-300/50 hover:text-white"
              >
                <span>Détail</span>
                {showCpBreakdown ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Expandable Command Points Progression Breakdown */}
          {showCpBreakdown && (
            <div className="mt-3 border-t border-sky-300/14 pt-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                {cp.breakdown.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[2px] border border-sky-300/14 bg-sky-950/30 px-2.5 py-1.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[11px] font-medium text-sky-100">{item.label}</span>
                      <span className="font-telemetry text-xs font-semibold tabular-nums text-sky-300">
                        +{item.points} PC
                      </span>
                    </div>
                    <div className="mt-0.5 text-[10px] text-sky-200/60">{item.detail}</div>
                  </div>
                ))}
              </div>
              {cp.nextHints.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] text-sky-200/75">
                  <span className="uppercase tracking-[0.08em] text-sky-300/80 font-medium">
                    Prochains paliers :
                  </span>
                  {cp.nextHints.map((hint) => (
                    <span key={hint} className="font-telemetry">
                      {hint}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Action Feedback Banner */}
          {feedback && (
            <div
              className={`mt-2.5 flex items-center justify-between gap-2 rounded-[2px] border px-3 py-1.5 text-xs ${
                feedback.tone === 'error'
                  ? 'border-rose-400/50 bg-rose-500/14 text-rose-100'
                  : 'border-emerald-400/45 bg-emerald-500/12 text-emerald-100'
              }`}
            >
              <span>{feedback.text}</span>
              <button
                type="button"
                onClick={onClearFeedback}
                aria-label="Fermer le message"
                className="text-current opacity-75 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* ================= TAB 1: FLEET ROSTER, FORMATION & INSPECTOR ================= */}
        {tab === 'fleet' && (
          <div className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Formation & Spacing Bar */}
            <section
              aria-label="Formation tactique de la flotte"
              className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-sky-300/16 pb-4"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <FormationDiagram
                  formation={fleet.formation}
                  spacing={fleet.spacing}
                  deployedCount={cp.deployedCount}
                />
                <div className="min-w-0 space-y-2">
                  <div>
                    <div className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-sky-300/90">
                      Formation active · {cp.deployedCount} vaisseau{cp.deployedCount > 1 ? 'x' : ''} déployé{cp.deployedCount > 1 ? 's' : ''}
                    </div>
                    <p className="mt-0.5 text-[11px] text-sky-200/70">
                      {FLEET_FORMATIONS.find((f) => f.id === fleet.formation)?.summary}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Type de formation">
                    {FLEET_FORMATIONS.map((f) => {
                      const active = fleet.formation === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSetFormation(f.id, fleet.spacing)}
                          className={`h-8 rounded-[2px] border px-2.5 text-xs font-medium transition-colors ${
                            active
                              ? 'border-sky-300/75 bg-sky-400/20 text-sky-50'
                              : 'border-sky-300/18 bg-sky-950/30 text-sky-200/75 hover:border-sky-300/45 hover:text-white'
                          }`}
                        >
                          {f.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="shrink-0 space-y-1.5">
                <div className="font-display text-[10.5px] font-semibold tracking-[0.12em] uppercase text-sky-300/80">
                  Distance de tenue
                </div>
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Distance de formation">
                  {FLEET_SPACINGS.map((sp) => {
                    const active = fleet.spacing === sp.id;
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onSetFormation(fleet.formation, sp.id)}
                        title={sp.summary}
                        className={`h-8 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors ${
                          active
                            ? 'border-emerald-300/70 bg-emerald-400/16 text-emerald-50'
                            : 'border-sky-300/18 bg-sky-950/30 text-sky-200/75 hover:border-sky-300/45 hover:text-white'
                        }`}
                      >
                        {sp.label} ({sp.distanceM} m)
                      </button>
                    );
                  })}
                </div>
                {onSetEscortBehavior && onSetEscortDistance && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <div className="flex rounded-[2px] border border-sky-300/20 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => onSetEscortBehavior('follow')}
                        className={`h-7 px-2.5 text-[10.5px] font-medium transition-colors ${
                          escortBehavior === 'follow'
                            ? 'bg-emerald-400/20 text-emerald-100'
                            : 'bg-sky-950/35 text-sky-200/70 hover:text-white'
                        }`}
                      >
                        Suivre
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetEscortBehavior('hold_distance')}
                        className={`h-7 px-2.5 text-[10.5px] font-medium transition-colors border-l border-sky-300/20 ${
                          escortBehavior === 'hold_distance'
                            ? 'bg-sky-400/22 text-sky-50'
                            : 'bg-sky-950/35 text-sky-200/70 hover:text-white'
                        }`}
                      >
                        Garder distance
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min={80}
                        max={1200}
                        step={20}
                        value={escortDistanceM}
                        onChange={(e) => onSetEscortDistance(Number(e.target.value))}
                        aria-label="Distance d'escorte en mètres"
                        className="h-1.5 w-28 accent-sky-400 cursor-pointer"
                      />
                      <span className="font-telemetry text-[11px] text-sky-100 tabular-nums w-14 text-right">
                        {escortDistanceM} m
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Master-Detail Split: Fleet Table + Ship Command Inspector */}
            <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.25fr)_minmax(320px,0.95fr)] gap-5 items-start">
              {/* Left: Fleet List */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/90">
                    Vaisseaux de la flotte ({fleet.ships.length} / {fleet.unlockedSlots} baies)
                  </h3>
                  <button
                    type="button"
                    onClick={() => setTab('shipyard')}
                    className="flex items-center gap-1 text-[11px] font-medium text-amber-300 hover:text-amber-200"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Acheter au chantier</span>
                  </button>
                </div>

                <div className="divide-y divide-sky-300/14 border border-sky-300/18 rounded-[2px] bg-[#040914]/70">
                  {fleet.ships.map((ship) => {
                    const isSelected = ship.id === selectedShip.id;
                    const isFlagship = ship.id === fleet.activeId;
                    const hullPct = getEffectiveHullPct(ship);
                    const status = getEffectiveStatus(ship);
                    const statusMeta = getShipStatusMeta(status, hullPct);
                    const pcCost = getShipCommandCost(ship);
                    const cap = ship.captainId ? REBEL_CAPTAIN_BY_ID[ship.captainId] : null;
                    const roleMeta = FLEET_ROLES[isFlagship ? 'flagship' : ship.role];

                    return (
                      <button
                        key={ship.id}
                        type="button"
                        onClick={() => setSelectedShipId(ship.id)}
                        className={`w-full text-left px-3.5 py-2.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-sky-400/14 shadow-[inset_3px_0_0_#38BDF8]'
                            : 'hover:bg-sky-400/6'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="font-medium text-sm text-sky-50 truncate">
                              {ship.name}
                            </span>
                            <span className="font-telemetry text-[10px] uppercase tracking-[0.06em] text-sky-300/80 shrink-0">
                              {SHIP_CLASSES[ship.shipClass].label}
                            </span>
                            {isFlagship && (
                              <span className="font-telemetry text-[10px] uppercase tracking-[0.06em] text-emerald-300 shrink-0">
                                · Amiral
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-sky-200/70">
                            <span className={statusMeta.toneClass}>{statusMeta.label}</span>
                            <span>
                              Capitaine :{' '}
                              <span className="text-sky-100">
                                {isFlagship ? 'Vous' : cap ? cap.name : 'Aucun'}
                              </span>
                            </span>
                            <span>
                              Rôle : <span className="text-sky-100">{roleMeta.shortLabel}</span>
                            </span>
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 font-telemetry tabular-nums">
                          <span
                            className={`text-[10.5px] uppercase tracking-[0.06em] ${
                              isFlagship
                                ? 'text-emerald-300'
                                : ship.assignment === 'deployed'
                                  ? 'text-sky-300'
                                  : 'text-slate-400'
                            }`}
                          >
                            {isFlagship
                              ? 'Piloté'
                              : ship.assignment === 'deployed'
                                ? 'En formation'
                                : 'Réserve'}
                          </span>
                          <span className="text-[11px] text-sky-200/80">
                            {pcCost} PC
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Unlock Extra Hangar Bay */}
                {canUnlockMoreSlots && nextSlotCost && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border border-dashed border-sky-300/22 rounded-[2px] px-3.5 py-2.5 bg-sky-950/20">
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-sky-100">
                        <Lock className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                        <span>Débloquer la baie de hangar #{fleet.unlockedSlots + 1}</span>
                      </div>
                      <CostRow cost={nextSlotCost} cargo={cargo} />
                    </div>
                    <button
                      type="button"
                      disabled={!canAffordSlot}
                      onClick={onUnlockSlot}
                      className={`h-8 rounded-[2px] border px-3 text-xs font-medium transition-colors ${
                        canAffordSlot
                          ? 'border-sky-300/65 bg-sky-400/18 text-sky-50 hover:bg-sky-400/28'
                          : 'border-sky-300/15 bg-transparent text-sky-200/40 cursor-not-allowed'
                      }`}
                    >
                      Débloquer
                    </button>
                  </div>
                )}
              </div>

              {/* Right: Selected Ship Command Panel */}
              <aside
                aria-label={`Détails de ${selectedShip.name}`}
                className="rounded-[2px] border border-sky-300/20 bg-[#050C1A]/85 p-4 space-y-4"
              >
                {/* Ship Title + Inline Rename */}
                <div className="border-b border-sky-300/14 pb-3">
                  {editingName ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={24}
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename();
                          if (e.key === 'Escape') setEditingName(false);
                        }}
                        aria-label="Nouveau nom du vaisseau"
                        className="h-8 min-w-0 flex-1 rounded-[2px] border border-sky-300/55 bg-[#02060E] px-2.5 text-sm text-sky-50 focus:outline-none focus:border-sky-300"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={commitRename}
                        aria-label="Valider le nom"
                        className="flex h-8 w-8 items-center justify-center rounded-[2px] border border-emerald-300/60 bg-emerald-500/18 text-emerald-100 hover:bg-emerald-500/28"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingName(false)}
                        aria-label="Annuler le renommage"
                        className="flex h-8 w-8 items-center justify-center rounded-[2px] border border-sky-300/25 text-sky-200/80 hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-semibold text-sky-50 truncate">
                          {selectedShip.name}
                        </h3>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-telemetry text-[11px] text-sky-200/75 tabular-nums">
                          <span>{SHIP_CLASSES[selectedShip.shipClass].label}</span>
                          <span>·</span>
                          <span>Coût : {selectedCostPc} PC</span>
                          {SHIP_CLASSES[selectedShip.shipClass].isCarrier && (
                            <>
                              <span>·</span>
                              <span className="text-sky-300">Baies de hangar</span>
                            </>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={startRename}
                        aria-label="Renommer le vaisseau"
                        className="flex h-8 shrink-0 items-center gap-1.5 rounded-[2px] border border-sky-300/24 px-2.5 text-xs text-sky-100/85 hover:border-sky-300/55 hover:text-white"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Renommer</span>
                      </button>
                    </div>
                  )}

                  {/* Hull & Condition Bar */}
                  <div className="mt-3 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-sky-200/70">État de la coque</span>
                      <span className={`font-telemetry tabular-nums font-medium ${selectedStatusMeta.toneClass}`}>
                        {selectedStatusMeta.label}
                      </span>
                    </div>
                    <div className="h-[5px] w-full overflow-hidden rounded-[1px] bg-sky-950 border border-sky-300/16">
                      <div
                        className={`h-full ${
                          selectedHullPct <= 0
                            ? 'bg-rose-500'
                            : selectedHullPct < 45
                              ? 'bg-amber-400'
                              : 'bg-emerald-400'
                        }`}
                        style={{ width: `${selectedHullPct}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Assignment Controls */}
                <div className="space-y-2">
                  <div className="font-display text-[10.5px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                    Affectation
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      disabled={selectedIsFlagship || !selectedStatusMeta.deployable}
                      onClick={() => onSelectFlagship(selectedShip.id)}
                      className={`flex h-9 items-center justify-center gap-1.5 rounded-[2px] border px-2 text-xs font-medium transition-colors ${
                        selectedIsFlagship
                          ? 'border-emerald-300/75 bg-emerald-400/18 text-emerald-50'
                          : selectedStatusMeta.deployable
                            ? 'border-sky-300/25 bg-sky-950/35 text-sky-100 hover:border-emerald-300/55 hover:text-emerald-100'
                            : 'border-sky-300/12 text-sky-200/35 cursor-not-allowed'
                      }`}
                    >
                      <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Piloter</span>
                    </button>

                    <button
                      type="button"
                      disabled={
                        selectedIsFlagship ||
                        !selectedStatusMeta.deployable ||
                        (selectedShip.assignment !== 'deployed' && cp.used + selectedCostPc > cp.max)
                      }
                      onClick={() => onSetAssignment(selectedShip.id, 'deployed')}
                      className={`flex h-9 items-center justify-center gap-1.5 rounded-[2px] border px-2 text-xs font-medium transition-colors ${
                        !selectedIsFlagship && selectedShip.assignment === 'deployed'
                          ? 'border-sky-300/75 bg-sky-400/20 text-sky-50'
                          : !selectedIsFlagship &&
                              selectedStatusMeta.deployable &&
                              cp.used + selectedCostPc <= cp.max
                            ? 'border-sky-300/25 bg-sky-950/35 text-sky-100 hover:border-sky-300/55'
                            : 'border-sky-300/12 text-sky-200/35 cursor-not-allowed'
                      }`}
                    >
                      <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Formation</span>
                    </button>

                    <button
                      type="button"
                      disabled={selectedIsFlagship}
                      onClick={() => onSetAssignment(selectedShip.id, 'docked')}
                      className={`flex h-9 items-center justify-center gap-1.5 rounded-[2px] border px-2 text-xs font-medium transition-colors ${
                        !selectedIsFlagship && selectedShip.assignment === 'docked'
                          ? 'border-slate-300/55 bg-slate-400/16 text-slate-100'
                          : !selectedIsFlagship
                            ? 'border-sky-300/25 bg-sky-950/35 text-sky-100 hover:border-sky-300/55'
                            : 'border-sky-300/12 text-sky-200/35 cursor-not-allowed'
                      }`}
                    >
                      <Anchor className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Réserve</span>
                    </button>
                  </div>
                  {!selectedIsFlagship &&
                    selectedShip.assignment === 'docked' &&
                    cp.used + selectedCostPc > cp.max && (
                      <p className="text-[11px] text-amber-200/85">
                        Nécessite {selectedCostPc} PC ({Math.max(0, cp.available)} disponibles). Progressez ou mettez un vaisseau en réserve.
                      </p>
                    )}
                </div>

                {/* Captain Assignment */}
                <div className="space-y-2 border-t border-sky-300/14 pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-[10.5px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                      Capitaine
                    </span>
                    <span className="text-[11px] text-sky-200/65">
                      {selectedIsFlagship
                        ? 'Commandement direct'
                        : selectedCaptain
                          ? selectedCaptain.callsign
                          : 'Poste vacant'}
                    </span>
                  </div>

                  {selectedIsFlagship ? (
                    <div className="flex items-center gap-2 rounded-[2px] border border-emerald-300/28 bg-emerald-500/8 px-3 py-2 text-xs text-emerald-100">
                      <UserCheck className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                      <span>Vous pilotez personnellement ce vaisseau.</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <select
                        aria-label="Choisir le capitaine du vaisseau"
                        value={selectedShip.captainId ?? ''}
                        onChange={(e) =>
                          onAssignCaptain(selectedShip.id, e.target.value ? e.target.value : null)
                        }
                        className="h-9 w-full rounded-[2px] border border-sky-300/30 bg-[#030812] px-2.5 text-xs text-sky-50 focus:border-sky-300 focus:outline-none"
                      >
                        <option value="">Aucun officier affecté</option>
                        {REBEL_CAPTAINS.map((cap) => {
                          const assignedElsewhere =
                            captainOwnerMap.has(cap.id) && selectedShip.captainId !== cap.id;
                          return (
                            <option key={cap.id} value={cap.id}>
                              {cap.name} ({cap.specialty})
                              {assignedElsewhere ? ` — sur ${captainOwnerMap.get(cap.id)}` : ''}
                            </option>
                          );
                        })}
                      </select>
                      {selectedCaptain && (
                        <p className="text-[11px] text-sky-200/70">{selectedCaptain.bonusSummary}</p>
                      )}
                    </div>
                  )}
                </div>

                {/* Tactical Role */}
                <div className="space-y-2 border-t border-sky-300/14 pt-3">
                  <div className="font-display text-[10.5px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                    Rôle tactique
                  </div>
                  {selectedIsFlagship ? (
                    <p className="text-xs text-sky-200/75">
                      Pilotage direct : vos manœuvres guident l’ensemble de la formation.
                    </p>
                  ) : selectedShip.assignment === 'docked' ? (
                    <p className="text-xs text-sky-200/65">
                      En réserve au hangar. Affectez ce vaisseau à la formation pour définir son comportement d’escorte.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-3 gap-1.5">
                        {ESCORT_ROLE_ORDER.map((roleId) => {
                          const meta = FLEET_ROLES[roleId];
                          const active = selectedShip.role === roleId;
                          return (
                            <button
                              key={roleId}
                              type="button"
                              aria-pressed={active}
                              onClick={() => onSetRole(selectedShip.id, roleId)}
                              className={`h-8 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
                                active
                                  ? 'border-sky-300/75 bg-sky-400/20 text-sky-50'
                                  : 'border-sky-300/20 bg-sky-950/30 text-sky-200/75 hover:border-sky-300/45 hover:text-white'
                              }`}
                            >
                              {meta.shortLabel}
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-[11px] text-sky-200/70">
                        {FLEET_ROLES[selectedShip.role].summary}
                      </p>
                    </div>
                  )}
                </div>

                {/* Saved Ship Subsystem Schematic */}
                <div className="border-t border-sky-300/14 pt-3">
                  <ShipSubsystemSchematic
                    subsystems={
                      selectedIsFlagship && combat?.subsystems
                        ? combat.subsystems
                        : selectedShip.subsystems ?? createFullSubsystems()
                    }
                    selectedId={selectedSubsystemId}
                    onSelect={(id) =>
                      setSelectedSubsystemId((prev) => (prev === id ? null : id))
                    }
                    disabledCruiser={
                      (selectedIsFlagship && Boolean(combat?.disabledCruiser)) ||
                      selectedShip.status === 'disabled_cruiser'
                    }
                    compact
                  />
                </div>

                {/* Bottom Ship Actions: Hangar 3D & Sell */}
                <div className="space-y-2.5 border-t border-sky-300/14 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onEditInHangar(selectedShip.id)}
                      className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[2px] border border-amber-300/45 bg-amber-400/12 px-3 text-xs font-medium text-amber-100 hover:bg-amber-400/22 transition-colors"
                    >
                      <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Sculpter au Hangar</span>
                    </button>

                    {onOpenRepairBay && (
                      <button
                        type="button"
                        onClick={() => onOpenRepairBay(selectedShip.id)}
                        className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[2px] border border-sky-300/45 bg-sky-400/12 px-3 text-xs font-medium text-sky-100 hover:bg-sky-400/22 transition-colors"
                      >
                        <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Réparer</span>
                      </button>
                    )}

                    {confirmSellId !== selectedShip.id && (
                      <button
                        type="button"
                        disabled={fleet.ships.length <= 1}
                        onClick={() => setConfirmSellId(selectedShip.id)}
                        className={`flex h-9 items-center justify-center gap-1.5 rounded-[2px] border px-3 text-xs font-medium transition-colors ${
                          fleet.ships.length > 1
                            ? 'border-rose-400/45 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                            : 'border-sky-300/12 text-sky-200/35 cursor-not-allowed'
                        }`}
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Vendre</span>
                      </button>
                    )}
                  </div>

                  {confirmSellId === selectedShip.id && fleet.ships.length > 1 && (
                    <div className="rounded-[2px] border border-rose-400/50 bg-rose-950/35 p-3 space-y-2">
                      <div className="text-xs font-medium text-rose-100">
                        Confirmer la vente de {selectedShip.name} ?
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-sky-200/80">
                        <Coins className="h-3.5 w-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                        <span>Reprise :</span>
                        <CostRow cost={selectedSellRefund} mode="refund" />
                      </div>
                      <div className="flex items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSellShip(selectedShip.id);
                            setConfirmSellId(null);
                          }}
                          className="h-8 rounded-[2px] border border-rose-400/75 bg-rose-500/24 px-3 text-xs font-semibold text-rose-50 hover:bg-rose-500/36"
                        >
                          Confirmer la vente
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmSellId(null)}
                          className="h-8 rounded-[2px] border border-sky-300/25 px-3 text-xs text-sky-100 hover:border-sky-300/55"
                        >
                          Annuler
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        )}

        {/* ================= TAB 2: REBEL SHIPYARD (BUY SHIPS) ================= */}
        {tab === 'shipyard' && (
          <div className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Mobile-visible Resource & Hangar Capacity Summary */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-300/16 pb-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-telemetry text-xs tabular-nums">
                {RESOURCE_ORDER.map((k) => (
                  <span key={k}>
                    <span className="text-sky-200/65">{RESOURCE_META[k].label} :</span>{' '}
                    <span style={{ color: RESOURCE_META[k].color }} className="font-semibold">
                      {cargo[k]}
                    </span>
                  </span>
                ))}
              </div>
              <div className="flex items-center gap-2.5 text-xs">
                <span className="font-telemetry tabular-nums text-sky-200/80">
                  Baies : {fleet.ships.length} / {fleet.unlockedSlots}
                </span>
                {canUnlockMoreSlots && nextSlotCost && (
                  <button
                    type="button"
                    disabled={!canAffordSlot}
                    onClick={onUnlockSlot}
                    className={`h-8 rounded-[2px] border px-2.5 text-xs font-medium transition-colors ${
                      canAffordSlot
                        ? 'border-sky-300/65 bg-sky-400/18 text-sky-50 hover:bg-sky-400/28'
                        : 'border-sky-300/16 text-sky-200/40 cursor-not-allowed'
                    }`}
                  >
                    + Baie #{fleet.unlockedSlots + 1}
                  </button>
                )}
              </div>
            </div>

            {fleet.ships.length >= fleet.unlockedSlots && (
              <div className="rounded-[2px] border border-amber-300/45 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                Toutes vos baies de hangar sont occupées ({fleet.ships.length}/{fleet.unlockedSlots}).
                {canUnlockMoreSlots
                  ? ' Débloquez une baie supplémentaire ou vendez un vaisseau pour acheter une nouvelle coque.'
                  : ' Vendez un vaisseau existant pour libérer une baie.'}
              </div>
            )}

            <div className="divide-y divide-sky-300/14 border border-sky-300/18 rounded-[2px] bg-[#040914]/70">
              {SHIPYARD_CATALOG.map((offer) => {
                const selected = choices[offer.shipClass] ?? 0;
                const models = DESIGNS[offer.shipClass];
                const affordable = canAfford(cargo, offer.cost);
                const hasSlot = fleet.ships.length < fleet.unlockedSlots;
                const plan = requiredHullPlan(offer.shipClass);
                const locked = plan && !gameState.progression.unlockedPlans?.includes(plan);
                const canBuy = affordable && hasSlot && !locked;
                const fitsPcNow = cp.used + offer.commandCost <= cp.max;

                return (
                  <div
                    key={offer.shipClass}
                    className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 p-4"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h3 className="font-display text-sm font-semibold tracking-[0.06em] uppercase text-sky-50">
                          {offer.label} rebelle
                        </h3>
                        <span className="font-telemetry text-[11px] text-sky-300/90">
                          {offer.commandCost} PC
                        </span>
                        <span className="font-telemetry text-[11px] text-sky-200/60">
                          {models[selected].scale > 21 ? 'Méga-croiseur · ' : 'Longueur · '}{yardLength(models[selected])}
                        </span>
                        {offer.isCarrier && (
                          <span className="font-telemetry text-[10.5px] text-emerald-300">
                            · Hangars embarqués
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {models.map((model,i) => (
                          <button key={model.presetName} type="button" aria-pressed={selected === i}
                            onClick={() => setChoices(c => ({...c,[offer.shipClass]:i}))}
                            className={`flex items-center gap-2 rounded-sm border px-2 py-1 text-xs ${selected === i ? 'border-sky-300 bg-sky-400/15 text-sky-50' : 'border-sky-300/20 text-sky-200/75'}`}>
                            <svg viewBox="0 0 24 24" width="32" height="32" aria-hidden="true">
                              <path fill={model.primaryColor} d={model.top.map((v,k) => v ? `M${k%24} ${Math.floor(k/24)}h1v1h-1Z` : '').join('')}/>
                              <path fill={model.accentColor} d="M11 9h2v11h-2Z"/>
                            </svg>
                            <span className="text-left">{model.presetName}
                              <span className="block text-[10px] tabular-nums text-sky-200/75">{yardLength(model)}</span>
                            </span>
                          </button>
                        ))}
                        <button className="flex min-h-10 items-center gap-2 border border-amber-200/40 bg-amber-200/5 px-3 text-xs text-amber-100 hover:bg-amber-200/15"
                          type="button" onClick={()=>setPreview(models[selected])} aria-label={'Inspecter '+models[selected].presetName+' en 3D'}>
                          <Compass size={15}/> Voir en 3D
                        </button>
                      </div>
                      <p className="text-xs text-sky-200/75">{offer.roleSummary}</p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-telemetry text-[11px] tabular-nums text-sky-200/80">
                        <span>Coque {offer.profile.hull}</span>
                        <span>Bouclier {offer.profile.shield}</span>
                        <span>Vitesse {offer.profile.maxSpeed}</span>
                        <span>Puissance {offer.profile.firepower}</span>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-2 shrink-0">
                      {locked && <p className="text-xs text-amber-300">Atelier · Plan {offer.shipClass === 'destroyer' ? 'Croiseur' : offer.label} requis</p>}
                      <CostRow cost={offer.cost} cargo={cargo} />
                      <div className="flex items-center gap-2.5">
                        {!fitsPcNow && hasSlot && (
                          <span className="text-[10.5px] text-sky-200/60">
                            Livré en réserve
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={!canBuy}
                          onClick={() => onBuyShip(offer.shipClass,selected)}
                          className={`flex h-9 items-center gap-1.5 rounded-[2px] border px-3.5 text-xs font-medium transition-colors ${
                            canBuy
                              ? 'border-amber-300/70 bg-amber-400/18 text-amber-50 hover:bg-amber-400/28'
                              : 'border-sky-300/16 text-sky-200/40 cursor-not-allowed'
                          }`}
                        >
                          <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Acheter · {models[selected].presetName}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
