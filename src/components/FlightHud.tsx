import {
  Camera,
  Compass,
  Crosshair,
  EyeOff,
  Gauge,
  Globe,
  Hammer,
  HelpCircle,
  Map as MapIcon,
  MousePointer2,
  Navigation,
  Radio,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Swords,
  Target,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { FlightTelemetry, QualityMode } from '../engine/types';
import type { ViewportLayoutMode } from '../hooks/useViewportMode';

interface FlightHudProps {
  telemetry: FlightTelemetry;
  viewportMode?: ViewportLayoutMode;
  zenMode: boolean;
  touchControlsVisible: boolean;
  onlineCount: number;
  relayConnected: boolean;
  credits: number;
  onToggleTouchControls: () => void;
  onToggleGyro: () => void;
  onToggleZen: () => void;
  onToggleCruise: () => void;
  onToggleAssist: () => void;
  onTogglePointerSteer: () => void;
  onToggleCameraMode: () => void;
  onToggleAudio: () => void;
  onChangeQuality: (mode: QualityMode) => void;
  onOpenMap: () => void;
  onOpenNetwork: () => void;
  onOpenHangar: () => void;
  onOpenWorkshop: () => void;
  onSpawnCombatWave: () => void;
  onToggleAutoPursuit: () => void;
  onCycleTarget: () => void;
  onSelectTarget: (id: string) => void;
  onSelectAlly: (slot: number) => void;
  onAlignTarget: () => void;
  onToggleAutoCruise: () => void;
  onTriggerHyperspace: () => void;
  onGoToLowOrbit: () => void;
  onResetOrigin: () => void;
}

const MODE_LABELS: Record<FlightTelemetry['mode'], string> = {
  maneuver: 'Manœuvre',
  cruise: 'Croisière',
  brake: 'Freinage',
  hyperspace: 'Hyperespace',
};

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-[24px] items-center justify-center rounded-[2px] border border-sky-300/28 bg-sky-950/50 px-1.5 py-0.5 font-telemetry text-[10px] font-medium text-sky-100">
      {children}
    </kbd>
  );
}

export function FlightHud({
  telemetry,
  viewportMode = 'desktop',
  zenMode,
  touchControlsVisible,
  onlineCount,
  relayConnected,
  credits,
  onToggleTouchControls,
  onToggleGyro,
  onToggleZen,
  onToggleCruise,
  onToggleAssist,
  onTogglePointerSteer,
  onToggleCameraMode,
  onToggleAudio,
  onChangeQuality,
  onOpenMap,
  onOpenNetwork,
  onOpenHangar,
  onOpenWorkshop,
  onSpawnCombatWave,
  onToggleAutoPursuit,
  onCycleTarget,
  onSelectTarget,
  onAlignTarget,
  onToggleAutoCruise,
  onTriggerHyperspace,
  onGoToLowOrbit,
  onResetOrigin,
}: FlightHudProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<'options' | 'destinations'>('options');
  const [helpOpen, setHelpOpen] = useState(false);
  const [destFilter, setDestFilter] = useState<'all' | 'system' | 'stars' | 'galaxies'>('all');

  const isLandscapeMobile = touchControlsVisible && viewportMode === 'mobile-landscape';
  const isPortraitMobile = touchControlsVisible && !isLandscapeMobile;

  const combat = telemetry.combat;
  const inHyperspace = telemetry.hyperspacePhase !== 'idle';
  const hudHidden = zenMode || inHyperspace;
  const isStarTarget = telemetry.targetKind === 'star';
  const isGalaxyTarget = telemetry.targetKind === 'galaxy';
  const isAllyTarget = telemetry.targetKind === 'ally';

  const shieldPct = combat ? Math.round((combat.shield / Math.max(1, combat.maxShield)) * 100) : 100;
  const hullPct = combat ? Math.round((combat.hull / Math.max(1, combat.maxHull)) * 100) : 100;
  const heatPct = combat ? Math.round(combat.weaponHeat * 100) : 0;
  const rampPct = Math.round((telemetry.thrustRampRatio ?? 0) * 100);
  const blasterCount = telemetry.blasterCount ?? 2;

  // Logarithmic speed meter fill spanning 0 m/s -> 0.10 al/s (~9.46e14 m/s => log10 ~ 14.98)
  const speedBarPct = Math.min(
    100,
    Math.max(2, Math.round((Math.log10(Math.max(1, telemetry.speed + 1)) / 15.0) * 100)),
  );

  const topRightTitle = telemetry.targetId
    ? telemetry.targetName
    : telemetry.planetInAtmosphere
      ? telemetry.planetName
      : telemetry.systemName;

  const altPrefix = telemetry.inGasGiant ? 'Prof.' : 'Alt.';
  const topRightMeta = telemetry.targetId
    ? telemetry.targetDistance
    : telemetry.planetInAtmosphere
      ? `${altPrefix} ${telemetry.planetAltitude}`
      : `${telemetry.systemPlanetCount} mondes`;

  const threatColorClass =
    combat?.threatLevel === 'pirate'
      ? 'text-rose-300 holo-glow-rose'
      : combat?.threatLevel === 'contested'
        ? 'text-amber-300 holo-glow-amber'
        : 'text-emerald-300';

  const filteredDestinations = telemetry.destinations.filter((dest) => {
    if (destFilter === 'system')
      return (dest.kind !== 'star' && dest.kind !== 'galaxy') || dest.id.startsWith('host-star:');
    if (destFilter === 'stars') return dest.kind === 'star';
    if (destFilter === 'galaxies') return dest.kind === 'galaxy';
    return true;
  });

  const [hostileToast, setHostileToast] = useState<{ text: string; tone: 'rose' | 'amber' } | null>(null);
  const lastHostileKeyRef = useRef<string>('');
  const hostileTimerRef = useRef<number | null>(null);

  const aerialActive = Boolean(combat?.aerialActive);
  const planetHostile = Boolean(combat?.planetHostile);
  const planetName = telemetry.planetName;

  // Show hostile airspace / aerial squadron warnings temporarily (3.6s) on entry so they never block gauges
  useEffect(() => {
    const nextKey = aerialActive
      ? `aerial:${planetName || 'sector'}`
      : planetHostile && planetName
        ? `hostile:${planetName}`
        : '';

    if (!nextKey) {
      lastHostileKeyRef.current = '';
      return;
    }
    if (nextKey === lastHostileKeyRef.current) return;
    lastHostileKeyRef.current = nextKey;

    setHostileToast(
      aerialActive
        ? { text: 'Escadrille hostile engagée', tone: 'rose' }
        : { text: `Espace hostile · ${planetName}`, tone: 'amber' },
    );

    if (hostileTimerRef.current !== null) {
      window.clearTimeout(hostileTimerRef.current);
    }
    hostileTimerRef.current = window.setTimeout(() => {
      hostileTimerRef.current = null;
      setHostileToast(null);
    }, 3600);
  }, [aerialActive, planetHostile, planetName]);

  useEffect(() => {
    return () => {
      if (hostileTimerRef.current !== null) {
        window.clearTimeout(hostileTimerRef.current);
      }
    };
  }, []);

  const hasHostiles = Boolean(combat && combat.hostileCount > 0);
  const showPriorityBanner = Boolean(
    !hudHidden &&
      combat &&
      (combat.recentLootText || hostileToast || combat.autoPursuitActive),
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {/* Subtle optical helmet / cockpit canopy perimeter framing in Cockpit mode */}
      {!zenMode && telemetry.cameraMode === 'cockpit' && (
        <div
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            background:
              'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(0,0,0,0) 68%, rgba(4, 12, 24, 0.36) 92%, rgba(2, 6, 14, 0.72) 100%)',
          }}
        >
          <svg
            className="h-full w-full opacity-40"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            fill="none"
            aria-hidden="true"
          >
            <path d="M0 15 L8 5.5 L24 2.5" stroke="#7DD3FC" strokeWidth="0.18" />
            <path d="M100 15 L92 5.5 L76 2.5" stroke="#7DD3FC" strokeWidth="0.18" />
            <path d="M0 85 L11 94.5 L27 97.5" stroke="#7DD3FC" strokeOpacity="0.55" strokeWidth="0.16" />
            <path d="M100 85 L89 94.5 L73 97.5" stroke="#7DD3FC" strokeOpacity="0.55" strokeWidth="0.16" />
          </svg>
        </div>
      )}

      {/* Cinematic hyperspace flash veil */}
      {telemetry.hyperspaceFlash > 0.005 && (
        <div
          className="pointer-events-none absolute inset-0 z-40"
          style={{
            opacity: telemetry.hyperspaceFlash,
            background:
              'radial-gradient(circle at 50% 50%, rgba(236, 248, 255, 0.96) 0%, rgba(96, 198, 255, 0.72) 55%, rgba(10, 24, 48, 0.92) 100%)',
          }}
        />
      )}

      {/* Shield / Hull impact perimeter flashes */}
      {combat && combat.shieldFlash > 0.02 && (
        <div
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            opacity: Math.min(0.62, combat.shieldFlash * 0.62),
            boxShadow: 'inset 0 0 96px rgba(56, 189, 248, 0.72)',
          }}
        />
      )}
      {combat && combat.damageFlash > 0.02 && (
        <div
          className="pointer-events-none absolute inset-0 z-10"
          style={{
            opacity: Math.min(0.75, combat.damageFlash * 0.75),
            boxShadow: 'inset 0 0 110px rgba(244, 63, 94, 0.82)',
          }}
        />
      )}

      {/* Temporary Tactical Alerts & Loot Feed (strictly away from top gauges, target actions & radar) */}
      {showPriorityBanner && combat && (
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 max-w-[82%]"
          style={
            touchControlsVisible
              ? {
                  bottom: isLandscapeMobile
                    ? 'calc(14px + var(--safe-bottom))'
                    : 'calc(18px + var(--safe-bottom))',
                }
              : {
                  top: 'calc(76px + var(--safe-top))',
                }
          }
        >
          {combat.autoPursuitActive && (
            <div className="hud-holo rounded-[2px] px-3 py-1 text-[10.5px] font-medium text-sky-100 holo-glow-cyan whitespace-nowrap">
              Auto-poursuite active{touchControlsVisible ? '' : ' · P pour désactiver'}
            </div>
          )}
          {hostileToast && (
            <div
              className={`hud-holo rounded-[2px] px-3 py-1 text-[10.5px] font-medium whitespace-nowrap ${
                hostileToast.tone === 'rose'
                  ? 'border-rose-400/50 text-rose-200 holo-glow-rose'
                  : 'border-amber-300/50 text-amber-200 holo-glow-amber'
              }`}
            >
              {hostileToast.text}
            </div>
          )}
          {combat.recentLootText && (
            <div className="hud-holo rounded-[2px] border-emerald-300/45 px-3 py-1 font-telemetry text-[10.5px] text-emerald-200 holo-text whitespace-nowrap">
              {combat.recentLootText}
            </div>
          )}
        </div>
      )}

      {/* Ship Destroyed & Safe Nearby Respawn Transition */}
      {combat && combat.destroyedTimer > 0 && (
        <div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-[#02050B]/80 p-4">
          <div className="modal-shell max-w-sm w-full rounded-[4px] border-rose-400/50 p-6 text-center space-y-3.5">
            <div className="font-display text-sm font-semibold tracking-[0.26em] text-rose-300 holo-glow-rose uppercase">
              Coque détruite
            </div>
            <div className="holo-hairline" />
            <div className="text-sm font-medium text-sky-50">
              Réapparition en orbite sécurisée dans{' '}
              <span className="font-telemetry text-sky-300">{combat.destroyedTimer.toFixed(1)} s</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              Votre flotte et vos améliorations sont préservées. Les ressources larguées restent récupérables à votre{' '}
              <span className="text-amber-300 font-medium">Balise de soute</span>.
            </p>
            <div className="holo-card rounded-[2px] border-amber-300/35 py-2 px-3 font-telemetry text-xs text-amber-200">
              {combat.lostCargoNotice || 'Soute vide'}
            </div>
          </div>
        </div>
      )}

      {/* ================= TOP OPTICAL HORIZON (Adaptive Desktop / Mobile Portrait / Mobile Landscape) ================= */}
      {!hudHidden && isLandscapeMobile && (
        <header
          className="absolute left-0 right-0 flex items-center justify-between gap-2"
          style={{
            left: 'calc(10px + var(--safe-left))',
            right: 'calc(10px + var(--safe-right))',
            top: 'calc(6px + var(--safe-top))',
          }}
        >
          {/* Landscape Left: Speed + compact inline Shield/Hull + System name */}
          <div className="flex items-center gap-2 pl-2 border-l border-sky-300/45 shrink-0">
            <div className="flex items-baseline gap-1 holo-text whitespace-nowrap">
              <span
                className={`font-display text-[16px] font-semibold leading-none tabular-nums ${
                  telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                    ? 'text-sky-300 holo-glow-cyan'
                    : telemetry.mode === 'brake'
                      ? 'text-amber-300 holo-glow-amber'
                      : 'text-sky-50'
                }`}
              >
                {telemetry.speedValue}
              </span>
              <span className="font-telemetry text-[9px] text-sky-200/75">{telemetry.speedUnit}</span>
            </div>
            {combat && (
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-1">
                  <span className="holo-text font-telemetry text-[8px] text-sky-300">B</span>
                  <div className="holo-bar-track w-10 !h-[3px]">
                    <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <span className="holo-text font-telemetry text-[8px] text-emerald-300">C</span>
                  <div className="holo-bar-track w-10 !h-[3px]">
                    <div
                      className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                      style={{ width: `${hullPct}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
            <span className="holo-text hidden sm:inline font-telemetry text-[9.5px] text-sky-200/80 whitespace-nowrap">
              {telemetry.systemName}
            </span>
          </div>

          {/* Landscape Center: Slim Action Bar */}
          <div className="hud-holo pointer-events-auto flex items-center gap-0.5 rounded-[3px] p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Fermer les options' : 'Ouvrir les options'}
              className="flex h-8 w-8 items-center justify-center rounded-[2px] text-sky-100/85 hover:bg-sky-400/14"
            >
              {menuOpen ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={onOpenWorkshop}
              aria-label="Ouvrir l'atelier et la flotte"
              className="flex h-8 w-8 items-center justify-center rounded-[2px] text-sky-300 hover:bg-sky-400/14"
            >
              <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenHangar}
              aria-label="Ouvrir le hangar 3D"
              className="flex h-8 w-8 items-center justify-center rounded-[2px] text-amber-300 hover:bg-amber-400/14"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenNetwork}
              aria-label="Ouvrir le panneau pilote et réseau"
              className={`flex h-8 items-center gap-1 rounded-[2px] px-1.5 font-telemetry text-[10px] ${
                relayConnected ? 'text-emerald-300 bg-emerald-400/12' : 'text-sky-100/80'
              }`}
            >
              <Radio className="h-3 w-3" aria-hidden="true" />
              <span>{onlineCount}</span>
            </button>
          </div>

          {/* Landscape Right: Target Selector + non-wrapping gravity */}
          <div className="pointer-events-auto pr-2 border-r border-sky-300/45 shrink-0 text-right">
            <button
              type="button"
              onClick={onCycleTarget}
              className="holo-text flex items-center justify-end gap-1 text-[10.5px] text-sky-50 whitespace-nowrap ml-auto"
            >
              <Compass className="h-3 w-3 text-sky-300 shrink-0" aria-hidden="true" />
              <span className="font-medium whitespace-nowrap">{topRightTitle}</span>
              <span className="text-sky-300/35">·</span>
              <span className="font-telemetry text-[9.5px] text-sky-200/90 whitespace-nowrap">{topRightMeta}</span>
              {telemetry.localGravityG >= 0.05 && (
                <>
                  <span className="text-sky-300/35">·</span>
                  <span className="font-telemetry text-[9.5px] text-sky-300 whitespace-nowrap">
                    {telemetry.localGravityG.toFixed(2)} g
                  </span>
                </>
              )}
            </button>
          </div>
        </header>
      )}

      {!hudHidden && isPortraitMobile && (
        <header
          className="absolute left-0 right-0 flex flex-col gap-1.5"
          style={{
            left: 'calc(10px + var(--safe-left))',
            right: 'calc(10px + var(--safe-right))',
            top: 'calc(8px + var(--safe-top))',
          }}
        >
          {/* Portrait Row 1: Brand + full System Name left, compact 4-icon toolbar right (zero clipping) */}
          <div className="flex items-center justify-between gap-2">
            <div className="pl-2 border-l border-sky-300/45 min-w-0">
              <div className="font-display text-[11px] font-semibold tracking-[0.15em] text-sky-50 holo-glow-cyan whitespace-nowrap">
                PULSAR FRONTIERS
              </div>
              <div className="flex items-center gap-1.5 font-telemetry text-[9.5px] text-sky-200/85 holo-text whitespace-nowrap">
                <span>{telemetry.systemName}</span>
                {combat && (
                  <>
                    <span className="text-sky-300/35">·</span>
                    <span className={threatColorClass}>{combat.threatLabel}</span>
                  </>
                )}
              </div>
            </div>

            <div className="hud-holo pointer-events-auto flex items-center gap-0.5 rounded-[3px] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Fermer les options' : 'Ouvrir les options'}
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-sky-100/85"
              >
                {menuOpen ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
              <button
                type="button"
                onClick={onOpenWorkshop}
                aria-label="Ouvrir l'atelier"
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-sky-300"
              >
                <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenHangar}
                aria-label="Ouvrir le hangar 3D"
                className="flex h-8 w-8 items-center justify-center rounded-[2px] text-amber-300"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenNetwork}
                aria-label="Ouvrir le réseau"
                className={`flex h-8 items-center gap-1 rounded-[2px] px-1.5 font-telemetry text-[10px] ${
                  relayConnected ? 'text-emerald-300 bg-emerald-400/12' : 'text-sky-100/80'
                }`}
              >
                <Radio className="h-3 w-3" aria-hidden="true" />
                <span>{onlineCount}</span>
              </button>
            </div>
          </div>

          {/* Portrait Row 2: Speed + Shield/Hull left, Target Name (line 1) + Distance & Gravity (line 2) right */}
          <div className="flex items-start justify-between gap-2">
            <div className="pl-2 border-l border-sky-300/30 space-y-1 shrink-0">
              <div className="flex items-baseline gap-1 holo-text whitespace-nowrap">
                <span
                  className={`font-display text-[17px] font-semibold leading-none tabular-nums ${
                    telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                      ? 'text-sky-300 holo-glow-cyan'
                      : telemetry.mode === 'brake'
                        ? 'text-amber-300 holo-glow-amber'
                        : 'text-sky-50'
                  }`}
                >
                  {telemetry.speedValue}
                </span>
                <span className="font-telemetry text-[9px] text-sky-200/75">{telemetry.speedUnit}</span>
                {rampPct > 4 && (
                  <span className="font-telemetry text-[8.5px] text-violet-300">· {rampPct}%</span>
                )}
              </div>
              {combat && (
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <div className="flex items-center gap-1">
                    <span className="holo-text font-telemetry text-[8px] text-sky-300">BOU</span>
                    <div className="holo-bar-track w-11 !h-[3px]">
                      <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="holo-text font-telemetry text-[8px] text-emerald-300">COQ</span>
                    <div className="holo-bar-track w-11 !h-[3px]">
                      <div
                        className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                        style={{ width: `${hullPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="pointer-events-auto pr-2 border-r border-sky-300/35 flex flex-col items-end text-right shrink-0">
              <button
                type="button"
                onClick={onCycleTarget}
                className="holo-text flex items-center justify-end gap-1 text-[10.5px] text-sky-50 whitespace-nowrap"
              >
                <Compass className="h-3 w-3 text-sky-300 shrink-0" aria-hidden="true" />
                <span className="font-medium whitespace-nowrap">{topRightTitle}</span>
              </button>
              <div className="holo-text mt-0.5 flex items-center justify-end gap-1.5 font-telemetry text-[9px] text-sky-200/85 whitespace-nowrap">
                <span className="whitespace-nowrap">{topRightMeta}</span>
                {telemetry.localGravityG >= 0.05 && (
                  <>
                    <span className="text-sky-300/35">·</span>
                    <span className="text-sky-300 whitespace-nowrap">{telemetry.localGravityG.toFixed(2)} g</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </header>
      )}

      {!hudHidden && !touchControlsVisible && (
        <header
          className="absolute left-0 right-0 flex items-start justify-between gap-2"
          style={{
            left: 'calc(18px + var(--safe-left))',
            right: 'calc(18px + var(--safe-right))',
            top: 'calc(14px + var(--safe-top))',
          }}
        >
          {/* Desktop Top-Left: Open Floating Wordmark + Active System & Threat */}
          <div className="min-w-0 shrink-0 pl-2.5 border-l border-sky-300/45">
            <div className="flex items-center gap-2 whitespace-nowrap holo-text">
              <span className="font-display text-[13.5px] sm:text-[14.5px] font-semibold tracking-[0.24em] text-sky-50 holo-glow-cyan">
                PULSAR FRONTIERS
              </span>
              <span aria-hidden="true" className="text-sky-300/40">/</span>
              <span className="text-[12px] font-medium text-sky-100/95">{telemetry.systemName}</span>
              {combat && (
                <>
                  <span aria-hidden="true" className="text-sky-300/35">·</span>
                  <span className={`text-[11px] font-medium ${threatColorClass}`}>
                    {combat.threatLabel}
                  </span>
                </>
              )}
            </div>

            <div className="holo-hairline-left my-1.5 w-60" />
            <div className="flex items-center gap-2 font-telemetry text-[10px] text-sky-200/65 holo-text">
              <span>{telemetry.coordsCompact}</span>
              <span aria-hidden="true" className="text-sky-300/30">·</span>
              <span>{telemetry.systemStarType}</span>
              <span aria-hidden="true" className="text-sky-300/30">·</span>
              <span className="text-sky-300/90">{blasterCount} blasters</span>
            </div>
          </div>

          {/* Desktop Top-Right: Target / Atmosphere Readout + Help & Zen */}
          <div className="pointer-events-auto flex items-start gap-3 min-w-0">
            <div className="min-w-0 pr-2.5 border-r border-sky-300/45 text-right">
              <button
                type="button"
                onClick={onCycleTarget}
                title="Changer de cible (Tab)"
                className="holo-text flex items-center justify-end gap-1.5 text-right text-[12px] text-sky-50 hover:text-sky-300 transition-colors whitespace-nowrap ml-auto"
              >
                <Compass className="h-3.5 w-3.5 text-sky-300 shrink-0" aria-hidden="true" />
                <span className="font-medium whitespace-nowrap">{topRightTitle}</span>
                <span aria-hidden="true" className="text-sky-300/35">·</span>
                <span className="font-telemetry text-[11px] text-sky-200/90 whitespace-nowrap">{topRightMeta}</span>
              </button>

              <div className="holo-hairline-right my-1.5 ml-auto w-44" />

              {telemetry.planetInAtmosphere || telemetry.localGravityG >= 0.05 || telemetry.inEclipse ? (
                <div className="holo-text flex items-center justify-end gap-1.5 font-telemetry text-[9.5px] text-sky-200/75 whitespace-nowrap">
                  {telemetry.planetInAtmosphere && (
                    <span className="text-sky-300 whitespace-nowrap">
                      {altPrefix} {telemetry.planetAltitude}
                    </span>
                  )}
                  {telemetry.localGravityG >= 0.05 && (
                    <>
                      {telemetry.planetInAtmosphere && <span className="text-sky-300/35">·</span>}
                      <span className="whitespace-nowrap">{telemetry.localGravityG.toFixed(2)} g</span>
                    </>
                  )}
                  {telemetry.atmoPressureAtm >= 0.01 && (
                    <>
                      <span className="text-sky-300/35">·</span>
                      <span className="whitespace-nowrap">{telemetry.atmoPressureAtm.toFixed(2)} atm</span>
                    </>
                  )}
                  {telemetry.inEclipse && (
                    <>
                      <span className="text-sky-300/35">·</span>
                      <span className="text-amber-300 whitespace-nowrap">Éclipse</span>
                    </>
                  )}
                </div>
              ) : (
                <div className="holo-text flex items-center justify-end gap-1.5 font-telemetry text-[9.5px] text-sky-200/60">
                  <span>Tab · Cible suivante</span>
                </div>
              )}
            </div>

            <div className="hud-holo flex items-center gap-0.5 rounded-[3px] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setHelpOpen((prev) => !prev);
                  setMenuOpen(false);
                }}
                aria-expanded={helpOpen}
                aria-label="Afficher l'aide des commandes"
                title="Commandes et raccourcis"
                className={`flex h-9 w-9 items-center justify-center rounded-[2px] transition-colors ${
                  helpOpen
                    ? 'bg-sky-400/20 text-sky-100'
                    : 'text-sky-200/80 hover:bg-sky-400/12 hover:text-white'
                }`}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="h-4 w-px bg-sky-300/18" aria-hidden="true" />
              <button
                type="button"
                onClick={onToggleZen}
                aria-label="Activer le mode cinéma"
                title="Mode cinéma (H)"
                className="flex h-9 w-9 items-center justify-center rounded-[2px] text-sky-200/80 hover:bg-sky-400/12 hover:text-white transition-colors"
              >
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* ================= CONTEXTUAL TARGET ACTION BAR (when target selected) =================
          On mobile, docked cleanly in upper-center below header so Cap / Approche / Saut NEVER
          collide with bottom joysticks, bottom Flight Strip, or right-edge Combat buttons! */}
      {!hudHidden && telemetry.targetId && (
        <div
          className="pointer-events-auto absolute z-20 flex items-center gap-1.5"
          style={
            isLandscapeMobile
              ? {
                  left: '50%',
                  transform: 'translateX(-50%)',
                  top: 'calc(44px + var(--safe-top))',
                }
              : isPortraitMobile
                ? {
                    left: 'calc(10px + var(--safe-left))',
                    top: 'calc(102px + var(--safe-top))',
                  }
                : {
                    left: '50%',
                    transform: 'translateX(-50%)',
                    bottom: 'calc(126px + var(--safe-bottom))',
                  }
          }
        >
          {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onAlignTarget}
              aria-pressed={telemetry.autoAlignActive}
              aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
              className={`hud-holo flex items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap ${
                isLandscapeMobile
                  ? 'min-h-[32px] px-2.5 text-[10.5px]'
                  : isPortraitMobile
                    ? 'min-h-[34px] px-2.5 text-[11px]'
                    : 'min-h-[38px] px-3.5 text-[11.5px]'
              } ${
                telemetry.autoAlignActive && !telemetry.autoCruiseActive
                  ? 'border-sky-300/75 text-sky-100 holo-glow-cyan'
                  : 'text-sky-100/85 hover:border-sky-300/55 hover:text-white'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
              <span>{telemetry.autoAlignActive && !telemetry.autoCruiseActive ? 'Aligné' : 'Cap'}</span>
            </button>
          )}

          {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onToggleAutoCruise}
              aria-pressed={Boolean(telemetry.autoCruiseActive)}
              aria-label={`Croisière automatique vers ${telemetry.targetName}`}
              className={`hud-holo flex items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap ${
                isLandscapeMobile
                  ? 'min-h-[32px] px-2.5 text-[10.5px]'
                  : isPortraitMobile
                    ? 'min-h-[34px] px-2.5 text-[11px]'
                    : 'min-h-[38px] px-3.5 text-[11.5px]'
              } ${
                telemetry.autoCruiseActive
                  ? 'border-emerald-300/75 text-emerald-100'
                  : 'text-sky-100/85 hover:border-emerald-300/55 hover:text-emerald-100'
              }`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
              <span>{telemetry.autoCruiseActive ? 'Approche…' : 'Approche'}</span>
            </button>
          )}

          {telemetry.canHyperspace ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={onTriggerHyperspace}
              aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
              className={`hud-holo flex items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap ${
                isLandscapeMobile
                  ? 'min-h-[32px] px-2.5 text-[10.5px]'
                  : isPortraitMobile
                    ? 'min-h-[34px] px-2.5 text-[11px]'
                    : 'min-h-[38px] px-3.5 text-[11.5px]'
              } ${
                isStarTarget
                  ? 'border-amber-300/65 text-amber-100 hover:bg-amber-400/18'
                  : isGalaxyTarget
                    ? 'border-violet-300/65 text-violet-100 hover:bg-violet-400/18'
                    : isAllyTarget
                      ? 'border-emerald-300/65 text-emerald-100 hover:bg-emerald-400/18'
                      : 'border-sky-300/65 text-sky-100 hover:bg-sky-400/18'
              }`}
            >
              <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{touchControlsVisible ? 'Saut' : `Saut · ${telemetry.targetName}`}</span>
            </button>
          ) : (
            telemetry.targetKind === 'planet' && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={onGoToLowOrbit}
                aria-label="Rejoindre l’orbite basse"
                className={`hud-holo flex items-center gap-1 rounded-[3px] border-sky-300/55 font-medium text-sky-100 hover:bg-sky-400/16 transition-colors whitespace-nowrap ${
                  isLandscapeMobile
                    ? 'min-h-[32px] px-2.5 text-[10.5px]'
                    : isPortraitMobile
                      ? 'min-h-[34px] px-2.5 text-[11px]'
                      : 'min-h-[38px] px-3.5 text-[11.5px]'
                }`}
              >
                <Globe className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                <span>Orbite</span>
              </button>
            )
          )}
        </div>
      )}

      {/* ================= BOTTOM-LEFT (Desktop): Open Minimalist Holographic Velocity Instrument ================= */}
      {!hudHidden && !touchControlsVisible && (
        <div
          className="pointer-events-auto absolute min-w-[208px] pl-3 border-l border-sky-300/45"
          style={{
            left: 'calc(20px + var(--safe-left))',
            bottom: 'calc(20px + var(--safe-bottom))',
          }}
        >
          <div className="flex items-baseline justify-between gap-4 holo-text">
            <div className="flex items-baseline gap-1.5">
              <span
                className={`font-display text-[32px] font-semibold leading-none tabular-nums ${
                  telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                    ? 'text-sky-300 holo-glow-cyan'
                    : telemetry.mode === 'brake'
                      ? 'text-amber-300 holo-glow-amber'
                      : 'text-sky-50'
                }`}
              >
                {telemetry.speedValue}
              </span>
              <span className="font-telemetry text-[11px] text-sky-200/75">{telemetry.speedUnit}</span>
            </div>
            <span className="font-telemetry text-[10px] tracking-[0.12em] uppercase text-sky-200/70">
              {MODE_LABELS[telemetry.mode]}
            </span>
          </div>

          {/* Segmented Holographic Velocity Track + Overdrive ramp toward 0.10 al/s */}
          <div className="holo-bar-track mt-2 w-full">
            <div
              className={`holo-bar-fill ${
                telemetry.mode === 'brake'
                  ? 'bg-amber-400 text-amber-300'
                  : rampPct > 55
                    ? 'bg-violet-400 text-violet-300'
                    : telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                      ? 'bg-sky-400 text-sky-300'
                      : 'bg-sky-200/90 text-sky-100'
              }`}
              style={{ width: `${speedBarPct}%` }}
            />
          </div>
          {rampPct > 3 && (
            <div className="holo-text mt-1 flex items-center justify-between font-telemetry text-[9.5px] text-violet-200/85">
              <span>Accélération continue</span>
              <span>{rampPct}% · 0,1 al/s</span>
            </div>
          )}

          <div className="holo-text mt-2 flex items-center gap-2 text-[11px] text-sky-200/75">
            <button
              type="button"
              onClick={onToggleAssist}
              className={`transition-colors whitespace-nowrap ${
                telemetry.flightAssist
                  ? 'text-sky-100/80 hover:text-sky-300'
                  : 'text-amber-300 hover:text-amber-200'
              }`}
              title="Basculer la stabilisation inertielle (Z)"
            >
              {telemetry.flightAssist ? 'Stab. ON' : 'Dérive libre'}
            </button>
            <span aria-hidden="true" className="text-sky-300/35">·</span>
            <button
              type="button"
              onClick={onToggleCameraMode}
              className="text-sky-100/80 hover:text-sky-300 transition-colors whitespace-nowrap"
              title="Basculer Vue externe / Cockpit"
            >
              {telemetry.cameraMode === 'cockpit' ? 'Cockpit' : 'Vue ext.'}
            </button>
            {telemetry.throttleLimit !== 1 && (
              <>
                <span aria-hidden="true" className="text-sky-300/35">·</span>
                <span className="font-telemetry text-[10px] text-sky-200">
                  ×{telemetry.throttleLimit.toFixed(2)}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* ================= BOTTOM-CENTER (Desktop): Holographic Horizon Vitals + Command Rail ================= */}
      {!hudHidden && !touchControlsVisible && (
        <div
          className="pointer-events-auto absolute left-1/2 -translate-x-1/2 flex flex-col items-center gap-2"
          style={{ bottom: 'calc(18px + var(--safe-bottom))' }}
        >
          {/* Weightless Holographic Ship Vitals & Armament Telemetry */}
          {combat && (
            <div className="hud-holo flex items-center gap-4 rounded-[3px] px-4 py-2">
              {/* Shield Gauge */}
              <div className="w-[106px]">
                <div className="holo-text flex items-center justify-between text-[10px] mb-1">
                  <span className="font-medium text-sky-300 tracking-wide">Bouclier</span>
                  <span className="font-telemetry text-sky-50">{shieldPct}%</span>
                </div>
                <div className="holo-bar-track">
                  <div
                    className={`holo-bar-fill ${
                      shieldPct < 25 ? 'bg-rose-400' : shieldPct < 55 ? 'bg-amber-400' : 'bg-sky-400'
                    }`}
                    style={{ width: `${shieldPct}%` }}
                  />
                </div>
              </div>

              <div className="h-6 w-px bg-sky-300/18" aria-hidden="true" />

              {/* Center Armament & Credits */}
              <div className="flex flex-col items-center min-w-[116px]">
                <div className="holo-text flex items-center gap-2 font-telemetry text-[10.5px] whitespace-nowrap">
                  <span className={combat.overheated ? 'text-rose-300 font-medium holo-glow-rose' : 'text-amber-300'}>
                    {combat.overheated ? 'Surchauffe' : `MSL ${combat.missileAmmo}/${combat.missileMaxAmmo}`}
                  </span>
                  <span aria-hidden="true" className="text-sky-300/35">·</span>
                  <span className="text-sky-100">{credits.toLocaleString('fr-FR')} Cr</span>
                </div>
                <div className="holo-bar-track mt-1.5 w-full !h-[3px]">
                  <div
                    className={`holo-bar-fill ${
                      combat.overheated ? 'bg-rose-400' : heatPct > 65 ? 'bg-amber-400' : 'bg-sky-300/85'
                    }`}
                    style={{ width: `${Math.max(4, heatPct)}%` }}
                  />
                </div>
              </div>

              <div className="h-6 w-px bg-sky-300/18" aria-hidden="true" />

              {/* Hull Gauge */}
              <div className="w-[106px]">
                <div className="holo-text flex items-center justify-between text-[10px] mb-1">
                  <span className="font-medium text-emerald-300 tracking-wide">Coque</span>
                  <span className="font-telemetry text-sky-50">{hullPct}%</span>
                </div>
                <div className="holo-bar-track">
                  <div
                    className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                    style={{ width: `${hullPct}%` }}
                  />
                </div>
              </div>

              {/* Contextual Auto-Pursuit toggle inside combat strip when hostiles are present */}
              {(hasHostiles || combat.autoPursuitActive) && (
                <>
                  <div className="h-6 w-px bg-sky-300/18" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={onToggleAutoPursuit}
                    aria-pressed={combat.autoPursuitActive}
                    title="Poursuite automatique de la cible (touche P)"
                    className={`flex h-8 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      combat.autoPursuitActive
                        ? 'border-sky-300/80 bg-sky-400/22 text-white shadow-[inset_0_0_12px_rgba(56,189,248,0.28)]'
                        : 'border-rose-400/50 bg-rose-500/12 text-rose-200 hover:border-sky-300/60 hover:text-sky-100'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Poursuite auto (P)</span>
                  </button>
                </>
              )}
            </div>
          )}

          {/* Minimalist Holographic Command Rail */}
          <nav
            aria-label="Commandes principales"
            className="hud-holo flex items-center gap-0.5 rounded-[3px] p-1"
          >
            <button
              type="button"
              onClick={onOpenMap}
              className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200 transition-colors whitespace-nowrap"
            >
              <MapIcon className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span>Carte</span>
              <span className="font-telemetry text-[9.5px] text-sky-300/50">M</span>
            </button>
            <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
            <button
              type="button"
              onClick={onOpenWorkshop}
              className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200 transition-colors whitespace-nowrap"
            >
              <Hammer className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span>Atelier</span>
              <span className="font-telemetry text-[9.5px] text-sky-300/50">K</span>
            </button>
            <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
            <button
              type="button"
              onClick={onOpenHangar}
              className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-amber-400/12 hover:text-amber-200 transition-colors whitespace-nowrap"
            >
              <Wrench className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              <span>Hangar</span>
            </button>
            <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
            <button
              type="button"
              onClick={onOpenNetwork}
              className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                relayConnected
                  ? 'bg-emerald-400/12 text-emerald-200 hover:bg-emerald-400/20'
                  : 'text-sky-100/90 hover:bg-sky-400/12 hover:text-white'
              }`}
            >
              <Radio
                className={`h-3.5 w-3.5 ${relayConnected ? 'text-emerald-300' : 'text-sky-300/60'}`}
                aria-hidden="true"
              />
              <span>Réseau{relayConnected ? ` · ${onlineCount}` : ''}</span>
            </button>
            <div className="h-4 w-px bg-sky-300/20" aria-hidden="true" />
            <button
              type="button"
              onClick={() => {
                setMenuOpen((prev) => !prev);
                setHelpOpen(false);
              }}
              aria-expanded={menuOpen}
              className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                menuOpen
                  ? 'bg-sky-400/18 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.85)]'
                  : 'text-sky-100/90 hover:bg-sky-400/12 hover:text-white'
              }`}
            >
              {menuOpen ? (
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Options</span>
            </button>
          </nav>
        </div>
      )}

      {/* ================= QUICK CONTROLS REFERENCE POPOVER ================= */}
      {helpOpen && !hudHidden && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#02050B]/68 p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div
            className="modal-shell w-full max-w-xl rounded-[4px] p-5 text-sky-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3.5">
              <div>
                <h2 className="font-display text-base font-semibold tracking-[0.08em] text-sky-50">
                  Commandes de vol et combat
                </h2>
                <p className="text-xs text-sky-200/60">
                  Pilotage 6 axes, visée gimbal auto-convergente et navigation stellaire
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                aria-label="Fermer l'aide"
                className="flex h-10 w-10 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/10 hover:text-white transition-colors"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="holo-hairline mb-4" />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-xs">
              <div className="space-y-2.5">
                <div className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300">
                  Pilotage
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Propulsion / Strafe</span>
                  <KeyCap>Z Q S D</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Monter / Descendre</span>
                  <span className="flex gap-1">
                    <KeyCap>Esp</KeyCap>
                    <KeyCap>C</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Croisière / Frein</span>
                  <span className="flex gap-1">
                    <KeyCap>F</KeyCap>
                    <KeyCap>X</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Pilotage curseur</span>
                  <KeyCap>V</KeyCap>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-rose-300">
                  Combat &amp; Récupération
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Lasers gimbal</span>
                  <KeyCap>G / Clic G</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Missile guidé</span>
                  <KeyCap>B / Clic D</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Poursuite auto</span>
                  <KeyCap>P</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Récupération épaves</span>
                  <KeyCap>Auto</KeyCap>
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-amber-300">
                  Navigation
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Cible suivante</span>
                  <KeyCap>Tab</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Aligner / Saut</span>
                  <span className="flex gap-1">
                    <KeyCap>T</KeyCap>
                    <KeyCap>J</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Carte / Atelier</span>
                  <span className="flex gap-1">
                    <KeyCap>M</KeyCap>
                    <KeyCap>K</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Mode cinéma</span>
                  <KeyCap>H</KeyCap>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================= SEPARATED OPTIONS & DESTINATIONS CONSOLE ================= */}
      {menuOpen && !hudHidden && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#02050B]/70 p-3 sm:p-4"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="modal-shell flex max-h-[86dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-[4px] text-sky-100"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Pinned Header */}
            <div className="flex shrink-0 items-center justify-between px-5 pt-4 pb-3">
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold tracking-[0.08em] text-sky-50 truncate">
                  {menuTab === 'options'
                    ? `Options de vol · ${telemetry.systemName}`
                    : `Destinations · ${telemetry.systemName}`}
                </h2>
                <p className="text-xs text-sky-200/60">
                  {menuTab === 'options'
                    ? 'Systèmes de bord, qualité visuelle et accès rapides'
                    : 'Sélectionnez une planète, une étoile ou une galaxie'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/10 hover:text-white transition-colors"
                aria-label="Fermer le panneau"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {/* Pinned Mode Tabs: Options vs Destinations */}
            <div
              className="grid shrink-0 grid-cols-2 border-y border-sky-300/16 bg-sky-950/20 px-4"
              role="tablist"
              aria-label="Sections du menu de vol"
            >
              <button
                type="button"
                role="tab"
                aria-selected={menuTab === 'options'}
                onClick={() => setMenuTab('options')}
                className={`flex min-h-[40px] items-center justify-center gap-2 text-xs font-medium transition-colors ${
                  menuTab === 'options'
                    ? 'text-sky-50 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Options</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={menuTab === 'destinations'}
                onClick={() => setMenuTab('destinations')}
                className={`flex min-h-[40px] items-center justify-center gap-2 text-xs font-medium transition-colors ${
                  menuTab === 'destinations'
                    ? 'text-sky-50 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Destinations ({telemetry.destinations.length})</span>
              </button>
            </div>

            {/* TAB 1: OPTIONS */}
            {menuTab === 'options' && (
              <div className="astraea-scroll min-h-0 flex-1 overflow-y-auto p-5">
                {/* Section 1: Flight Systems */}
                <div className="mb-4">
                  <div className="mb-2.5 font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                    Systèmes de vol
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={onToggleCruise}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.cruiseToggle
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      <Gauge className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Croisière</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleAssist}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.flightAssist
                          ? 'border-sky-300/45 bg-sky-400/10 text-sky-50'
                          : 'border-amber-300/65 bg-amber-400/14 text-amber-200'
                      }`}
                    >
                      <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{telemetry.flightAssist ? 'Stabilisé' : 'Dérive libre'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onToggleCameraMode();
                        setMenuOpen(false);
                      }}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.cameraMode === 'cockpit'
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      <Camera className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>{telemetry.cameraMode === 'cockpit' ? 'Cockpit' : 'Vue externe'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={onTogglePointerSteer}
                      className={`hidden sm:flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.pointerSteer
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      <MousePointer2 className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Curseur</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleTouchControls}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        touchControlsVisible
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      <Smartphone className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Tactile</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleGyro}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.gyroEnabled
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      <Compass className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Gyroscope</span>
                    </button>

                    <button
                      type="button"
                      onClick={onToggleAudio}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.audioEnabled
                          ? 'border-sky-300/55 bg-sky-400/12 text-sky-100'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      {telemetry.audioEnabled ? (
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>Audio</span>
                    </button>
                  </div>

                  {/* Quality tier selector */}
                  <div className="mt-3.5 rounded-[2px] border border-sky-300/20 bg-sky-950/28 p-2.5">
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <span className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                        Qualité visuelle
                      </span>
                      <span className="text-[11px] text-sky-200/60">
                        {(telemetry.qualityMode ?? 'auto') === 'high'
                          ? 'Résolution native maintenue'
                          : (telemetry.qualityMode ?? 'auto') === 'eco'
                            ? 'Autonomie prioritaire'
                            : 'Ajustement adaptatif'}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Qualité visuelle">
                      {(
                        [
                          { id: 'high', label: 'Élevée' },
                          { id: 'auto', label: 'Auto' },
                          { id: 'eco', label: 'Économie' },
                        ] as const
                      ).map((opt) => {
                        const active = (telemetry.qualityMode ?? 'auto') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onChangeQuality(opt.id)}
                            className={`min-h-[38px] rounded-[2px] border px-2 text-xs font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'border-sky-300/70 bg-sky-400/20 text-sky-50 shadow-[inset_0_0_14px_rgba(56,189,248,0.18)]'
                                : 'holo-card text-sky-100/70 hover:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="holo-hairline my-4" />

                {/* Section 2: Tactical & Quick Navigation */}
                <div>
                  <div className="mb-2.5 font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                    Actions tactiques &amp; accès
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSpawnCombatWave();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-rose-400/45 bg-rose-500/10 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/20 transition-colors whitespace-nowrap"
                    >
                      <Swords className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Patrouille IA</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onGoToLowOrbit();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-sky-300/40 bg-sky-400/10 px-3 text-xs font-medium text-sky-100 hover:bg-sky-400/20 transition-colors whitespace-nowrap"
                    >
                      <Globe className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Orbite basse</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenHangar();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-amber-300/40 bg-amber-400/10 px-3 text-xs font-medium text-amber-200 hover:bg-amber-400/18 transition-colors whitespace-nowrap"
                    >
                      <Wrench className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Hangar 3D</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenWorkshop();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-sky-300/40 bg-sky-400/10 px-3 text-xs font-medium text-sky-100 hover:bg-sky-400/20 transition-colors whitespace-nowrap"
                    >
                      <Shield className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Atelier</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onResetOrigin();
                        setMenuOpen(false);
                      }}
                      className="holo-card flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] px-3 text-xs font-medium text-sky-100/80 hover:text-white whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Hélios-01</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: FULL-HEIGHT DESTINATIONS LIST */}
            {menuTab === 'destinations' && (
              <div className="flex min-h-0 flex-1 flex-col p-5 pt-3.5">
                <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                    Affichées ({filteredDestinations.length})
                  </span>
                  <div className="flex items-center gap-1 border-b border-sky-300/16">
                    {(['all', 'system', 'stars', 'galaxies'] as const).map((tab) => {
                      const labels = {
                        all: 'Tout',
                        system: 'Système',
                        stars: 'Étoiles',
                        galaxies: 'Galaxies',
                      };
                      const active = destFilter === tab;
                      return (
                        <button
                          key={tab}
                          type="button"
                          onClick={() => setDestFilter(tab)}
                          className={`px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'text-sky-100 shadow-[inset_0_-1.5px_0_rgba(125,211,252,0.9)]'
                              : 'text-sky-200/55 hover:text-sky-100'
                          }`}
                        >
                          {labels[tab]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {filteredDestinations.length === 0 ? (
                  <p className="holo-card rounded-[3px] py-8 text-center text-xs text-sky-200/60">
                    Aucune destination dans cette catégorie.
                  </p>
                ) : (
                  <div className="astraea-scroll grid min-h-0 flex-1 auto-rows-max grid-cols-1 sm:grid-cols-2 gap-1.5 overflow-y-auto pr-1">
                    {filteredDestinations.map((dest) => {
                      const isSelected = telemetry.targetId === dest.id;
                      const isStar = dest.kind === 'star';
                      const isGalaxy = dest.kind === 'galaxy';
                      return (
                        <button
                          key={dest.id}
                          type="button"
                          onClick={() => {
                            onSelectTarget(dest.id);
                            setMenuOpen(false);
                          }}
                          className={`flex min-h-[46px] items-center justify-between gap-2 rounded-[2px] border px-3 py-2 text-left transition-colors ${
                            isSelected
                              ? isStar
                                ? 'border-amber-300/60 bg-amber-400/14 text-amber-100'
                                : isGalaxy
                                  ? 'border-violet-300/60 bg-violet-400/14 text-violet-100'
                                  : 'border-sky-300/65 bg-sky-400/16 text-sky-100'
                              : 'holo-card text-sky-100/85 hover:text-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium">{dest.name}</div>
                            <div className="truncate text-[10px] text-sky-200/55">{dest.kindLabel}</div>
                          </div>
                          <span className="font-telemetry shrink-0 text-[10.5px] text-sky-200/80">
                            {dest.distance}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Discreet recovery button when Cinema/Zen mode hides all HUD */}
      {zenMode && (
        <button
          type="button"
          onClick={onToggleZen}
          className="hud-holo pointer-events-auto absolute bottom-4 right-5 flex min-h-[44px] items-center gap-1.5 rounded-[3px] px-3.5 text-xs font-medium text-sky-200/85 opacity-55 hover:opacity-100 transition-opacity"
        >
          <span>Afficher le HUD (H)</span>
        </button>
      )}
    </div>
  );
}
