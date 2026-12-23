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
import { useState } from 'react';
import type { FlightTelemetry } from '../engine/types';

interface FlightHudProps {
  telemetry: FlightTelemetry;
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
  onOpenMap,
  onOpenNetwork,
  onOpenHangar,
  onOpenWorkshop,
  onSpawnCombatWave,
  onToggleAutoPursuit,
  onCycleTarget,
  onSelectTarget,
  onSelectAlly,
  onAlignTarget,
  onToggleAutoCruise,
  onTriggerHyperspace,
  onGoToLowOrbit,
  onResetOrigin,
}: FlightHudProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [destFilter, setDestFilter] = useState<'all' | 'system' | 'stars' | 'galaxies'>('all');

  const combat = telemetry.combat;
  const inHyperspace = telemetry.hyperspacePhase !== 'idle';
  const hudHidden = zenMode || inHyperspace;
  const markerOpacity = hudHidden ? 0 : telemetry.activeInput ? 0.9 : 0.66;
  const isStarTarget = telemetry.targetKind === 'star';
  const isGalaxyTarget = telemetry.targetKind === 'galaxy';
  const isAllyTarget = telemetry.targetKind === 'ally';

  const shieldPct = combat ? Math.round((combat.shield / Math.max(1, combat.maxShield)) * 100) : 100;
  const hullPct = combat ? Math.round((combat.hull / Math.max(1, combat.maxHull)) * 100) : 100;
  const heatPct = combat ? Math.round(combat.weaponHeat * 100) : 0;

  // Logarithmic speed meter fill for smooth perceptual speed feedback (0..100%)
  const speedBarPct = Math.min(
    100,
    Math.max(2, Math.round((Math.log10(Math.max(1, telemetry.speed + 1)) / 7.2) * 100)),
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

  const hasHostiles = Boolean(combat && combat.hostileCount > 0);
  const showPriorityBanner = Boolean(
    !hudHidden &&
      combat &&
      (combat.recentLootText ||
        combat.aerialActive ||
        (combat.planetHostile && telemetry.planetName) ||
        combat.autoPursuitActive),
  );

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden">
      {/* Subtle optical helmet / cockpit canopy perimeter framing in Cockpit mode */}
      {!zenMode && telemetry.cameraMode === 'cockpit' && (
        <div
          className="pointer-events-none fixed inset-0 z-10"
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
          className="pointer-events-none fixed inset-0 z-40"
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
          className="pointer-events-none fixed inset-0 z-10"
          style={{
            opacity: Math.min(0.62, combat.shieldFlash * 0.62),
            boxShadow: 'inset 0 0 96px rgba(56, 189, 248, 0.72)',
          }}
        />
      )}
      {combat && combat.damageFlash > 0.02 && (
        <div
          className="pointer-events-none fixed inset-0 z-10"
          style={{
            opacity: Math.min(0.75, combat.damageFlash * 0.75),
            boxShadow: 'inset 0 0 110px rgba(244, 63, 94, 0.82)',
          }}
        />
      )}

      {/* Center tactical holographic boresight, precision gimbal arcs & hit-marker */}
      {!hudHidden && combat && combat.destroyedTimer <= 0 && (
        <>
          {(hasHostiles || combat.gimbalActive) && (
            <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
              <svg width="192" height="192" viewBox="0 0 192 192" fill="none" aria-hidden="true">
                {/* Four precision optical gimbal perimeter arcs */}
                <path
                  d="M52 24 A82 82 0 0 1 140 24"
                  stroke={combat.gimbalActive ? '#7DD3FC' : '#BAE6FD'}
                  strokeOpacity={combat.gimbalActive ? '0.46' : '0.18'}
                  strokeWidth="1"
                />
                <path
                  d="M168 52 A82 82 0 0 1 168 140"
                  stroke={combat.gimbalActive ? '#7DD3FC' : '#BAE6FD'}
                  strokeOpacity={combat.gimbalActive ? '0.46' : '0.18'}
                  strokeWidth="1"
                />
                <path
                  d="M140 168 A82 82 0 0 1 52 168"
                  stroke={combat.gimbalActive ? '#7DD3FC' : '#BAE6FD'}
                  strokeOpacity={combat.gimbalActive ? '0.46' : '0.18'}
                  strokeWidth="1"
                />
                <path
                  d="M24 140 A82 82 0 0 1 24 52"
                  stroke={combat.gimbalActive ? '#7DD3FC' : '#BAE6FD'}
                  strokeOpacity={combat.gimbalActive ? '0.46' : '0.18'}
                  strokeWidth="1"
                />
                <path
                  d="M96 8V16M96 176V184M8 96H16M176 96H184"
                  stroke="#7DD3FC"
                  strokeOpacity="0.38"
                  strokeWidth="1"
                />
              </svg>
            </div>
          )}

          {combat.gimbalActive && (
            <>
              <svg
                className="pointer-events-none fixed inset-0 h-full w-full"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                fill="none"
                aria-hidden="true"
              >
                <line
                  x1="50"
                  y1="50"
                  x2={combat.gimbalX}
                  y2={combat.gimbalY}
                  stroke="#7DD3FC"
                  strokeOpacity="0.34"
                  strokeWidth="0.14"
                  strokeDasharray="0.8 0.8"
                />
              </svg>
              <div
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
                style={{ left: `${combat.gimbalX}%`, top: `${combat.gimbalY}%` }}
              >
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M12 2.5L21.5 12L12 21.5L2.5 12Z"
                    stroke="#7DD3FC"
                    strokeWidth="1.25"
                    fill="#38BDF8"
                    fillOpacity="0.1"
                  />
                  <circle cx="12" cy="12" r="1.4" fill="#E0F2FE" />
                </svg>
              </div>
            </>
          )}

          <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <line x1="14" y1="3" x2="14" y2="9" stroke="#BAE6FD" strokeOpacity="0.52" strokeWidth="0.9" />
              <line x1="14" y1="19" x2="14" y2="25" stroke="#BAE6FD" strokeOpacity="0.52" strokeWidth="0.9" />
              <line x1="3" y1="14" x2="9" y2="14" stroke="#BAE6FD" strokeOpacity="0.52" strokeWidth="0.9" />
              <line x1="19" y1="14" x2="25" y2="14" stroke="#BAE6FD" strokeOpacity="0.52" strokeWidth="0.9" />
              <circle cx="14" cy="14" r="1.2" fill="#7DD3FC" fillOpacity="0.9" />
            </svg>
            {combat.hitMarkerAlpha > 0.04 && (
              <svg
                width="30"
                height="30"
                viewBox="0 0 30 30"
                fill="none"
                aria-hidden="true"
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
                style={{ opacity: combat.hitMarkerAlpha }}
              >
                <line x1="6" y1="6" x2="11.5" y2="11.5" stroke="#FB7185" strokeWidth="1.7" />
                <line x1="24" y1="6" x2="18.5" y2="11.5" stroke="#FB7185" strokeWidth="1.7" />
                <line x1="6" y1="24" x2="11.5" y2="18.5" stroke="#FB7185" strokeWidth="1.7" />
                <line x1="24" y1="24" x2="18.5" y2="18.5" stroke="#FB7185" strokeWidth="1.7" />
              </svg>
            )}
          </div>
        </>
      )}

      {/* Projected Lead-Pip aiming reticle & Missile Lock-On Ring */}
      {!hudHidden && combat && combat.leadPipOnScreen && combat.lockTargetId && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${combat.leadPipX}%`, top: `${combat.leadPipY}%` }}
        >
          <svg width="38" height="38" viewBox="0 0 38 38" fill="none" aria-hidden="true">
            <circle
              cx="19"
              cy="19"
              r={15 - combat.lockProgress * 6}
              stroke={combat.lockedOn ? '#FBBF24' : '#FB7185'}
              strokeWidth={combat.lockedOn ? '1.5' : '1.1'}
              strokeDasharray={combat.lockedOn ? undefined : '4 3'}
            />
            <circle cx="19" cy="19" r="1.6" fill={combat.lockedOn ? '#FDE68A' : '#FB7185'} />
          </svg>
          {combat.lockedOn && (
            <div className="holo-glow-amber mt-0.5 text-center font-telemetry text-[9px] tracking-[0.14em] text-amber-200 whitespace-nowrap">
              VERROUILLÉ
            </div>
          )}
        </div>
      )}

      {/* Tactical 3D World Markers: Hostiles, Aerial Squadrons, Wrecks, Asteroids, Salvage Beacon */}
      {!hudHidden &&
        combat &&
        combat.markers.map((m) => {
          const isHostile = m.kind === 'enemy' || m.kind === 'aerial';
          const isWreck = m.kind === 'wreck' || m.kind === 'salvage';
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectTarget(m.id)}
              aria-label={`Cibler ${m.label}`}
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex min-h-[38px] min-w-[38px] items-center justify-center focus-visible:outline-none"
              style={{
                left: `${m.onScreen ? m.screenX : m.edgeX}%`,
                top: `${m.onScreen ? m.screenY : m.edgeY}%`,
              }}
            >
              <div className="flex flex-col items-center gap-0.5">
                {m.onScreen ? (
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    {isHostile ? (
                      <path
                        d="M10 3L18 16H2L10 3Z"
                        stroke={m.colorHex}
                        strokeWidth={m.isLocked ? '1.7' : '1.15'}
                        fill={m.colorHex}
                        fillOpacity={m.isLocked ? '0.2' : '0.07'}
                      />
                    ) : isWreck ? (
                      <path
                        d="M10 2L18 10L10 18L2 10Z"
                        stroke={m.colorHex}
                        strokeWidth="1.25"
                        fill={m.colorHex}
                        fillOpacity="0.12"
                      />
                    ) : (
                      <circle
                        cx="10"
                        cy="10"
                        r="5.5"
                        stroke={m.colorHex}
                        strokeWidth="1.1"
                        strokeDasharray="2.5 2"
                      />
                    )}
                  </svg>
                ) : (
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 20 20"
                    fill="none"
                    aria-hidden="true"
                    style={{ transform: `rotate(${m.angleDeg}deg)` }}
                  >
                    <path
                      d="M5 4L14 10L5 16"
                      stroke={m.colorHex}
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}

                {m.onScreen && isHostile && (
                  <div className="w-10 space-y-0.5">
                    {m.shieldRatio > 0.01 && (
                      <div className="h-[2px] w-full bg-slate-950/75">
                        <div className="h-full bg-sky-300" style={{ width: `${Math.round(m.shieldRatio * 100)}%` }} />
                      </div>
                    )}
                    <div className="h-[2px] w-full bg-slate-950/75">
                      <div className="h-full bg-rose-400" style={{ width: `${Math.round(m.hpRatio * 100)}%` }} />
                    </div>
                  </div>
                )}

                <span
                  className="holo-text font-telemetry text-[9px] font-medium leading-tight whitespace-nowrap"
                  style={{ color: m.colorHex }}
                >
                  {m.onScreen ? m.label : m.distanceLabel}
                </span>
                {m.onScreen && (
                  <span className="holo-text font-telemetry text-[8px] text-sky-100/75 leading-none whitespace-nowrap">
                    {m.distanceLabel}
                  </span>
                )}
              </div>
            </button>
          );
        })}

      {/* Priority Tactical Alerts & Loot Feed (top center, lightweight holographic projection) */}
      {showPriorityBanner && combat && (
        <div
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5"
          style={{ top: 'calc(66px + var(--safe-top))' }}
        >
          {combat.autoPursuitActive && (
            <div className="hud-holo rounded-[2px] px-3.5 py-1 text-[11px] font-medium text-sky-100 holo-glow-cyan whitespace-nowrap">
              Auto-poursuite active · P pour désactiver
            </div>
          )}
          {combat.aerialActive ? (
            <div className="hud-holo rounded-[2px] border-rose-400/45 px-3.5 py-1 text-[11px] font-medium text-rose-200 holo-glow-rose whitespace-nowrap">
              Escadrille aérienne hostile engagée
            </div>
          ) : combat.planetHostile && telemetry.planetName ? (
            <div className="hud-holo rounded-[2px] border-amber-300/45 px-3.5 py-1 text-[11px] font-medium text-amber-200 holo-glow-amber whitespace-nowrap">
              Espace aérien hostile · {telemetry.planetName}
            </div>
          ) : null}
          {combat.recentLootText && (
            <div className="hud-holo rounded-[2px] border-emerald-300/45 px-3.5 py-1 font-telemetry text-[11px] text-emerald-200 holo-text whitespace-nowrap">
              {combat.recentLootText}
            </div>
          )}
        </div>
      )}

      {/* Mining / Salvage Extraction Bar */}
      {!hudHidden && combat && combat.miningActive && combat.miningTargetName && (
        <div
          className="hud-holo pointer-events-none fixed left-1/2 -translate-x-1/2 w-64 rounded-[3px] border-emerald-300/35 px-3.5 py-2"
          style={{
            bottom: touchControlsVisible
              ? 'calc(112px + var(--safe-bottom))'
              : 'calc(154px + var(--safe-bottom))',
          }}
        >
          <div className="flex items-center justify-between text-[11px] text-emerald-100 mb-1.5 holo-text">
            <span className="truncate font-medium">{combat.miningTargetName}</span>
            <span className="font-telemetry text-[10.5px] tabular-nums text-emerald-300">
              {Math.round(combat.miningProgress * 100)}%
            </span>
          </div>
          <div className="holo-bar-track">
            <div
              className="holo-bar-fill bg-emerald-400 text-emerald-300"
              style={{ width: `${Math.round(combat.miningProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Ship Destroyed & Safe Nearby Respawn Transition */}
      {combat && combat.destroyedTimer > 0 && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#02050B]/80 p-4">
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

      {/* Subtle projected prograde vector indicator */}
      {!hudHidden && telemetry.progradeOnScreen && telemetry.speed > 4 && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300"
          style={{
            left: `${telemetry.progradeScreenX}%`,
            top: `${telemetry.progradeScreenY}%`,
            opacity: telemetry.activeInput ? 0.5 : 0.16,
          }}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="4.2" stroke="#BAE6FD" strokeWidth="0.95" strokeOpacity="0.7" />
            <line x1="10" y1="2" x2="10" y2="5.8" stroke="#BAE6FD" strokeWidth="0.95" strokeOpacity="0.7" />
            <line x1="2" y1="10" x2="5.8" y2="10" stroke="#BAE6FD" strokeWidth="0.95" strokeOpacity="0.7" />
            <line x1="14.2" y1="10" x2="18" y2="10" stroke="#BAE6FD" strokeWidth="0.95" strokeOpacity="0.7" />
          </svg>
        </div>
      )}

      {/* Projected celestial target reticle */}
      {!hudHidden && telemetry.targetId && telemetry.targetOnScreen && (
        <button
          type="button"
          onClick={onAlignTarget}
          aria-label={`Aligner le cap sur ${telemetry.targetName}`}
          className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-200 focus-visible:outline-none"
          style={{
            left: `${telemetry.targetScreenX}%`,
            top: `${telemetry.targetScreenY}%`,
            opacity: Math.max(0.78, markerOpacity),
          }}
        >
          <div className="flex flex-col items-center gap-1">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              {isStarTarget ? (
                <>
                  <path
                    d="M14 2L26 14L14 26L2 14Z"
                    stroke="#FDE68A"
                    strokeWidth="1.2"
                    strokeOpacity={telemetry.autoAlignActive ? '1' : '0.88'}
                  />
                  <circle cx="14" cy="14" r="1.8" fill="#FDE68A" fillOpacity="0.95" />
                </>
              ) : isGalaxyTarget ? (
                <>
                  <circle cx="14" cy="14" r="8.5" stroke="#C4B5FD" strokeWidth="1.2" strokeDasharray="3 2" />
                  <circle cx="14" cy="14" r="2" fill="#C4B5FD" />
                </>
              ) : isAllyTarget ? (
                <>
                  <path
                    d="M14 2L26 14L14 26L2 14Z"
                    stroke="#34D399"
                    strokeWidth="1.35"
                    fill="#34D399"
                    fillOpacity="0.12"
                  />
                  <circle cx="14" cy="14" r="2" fill="#34D399" />
                </>
              ) : (
                <>
                  <path d="M4 9V4H9" stroke="#7DD3FC" strokeWidth="1.2" strokeOpacity="0.92" />
                  <path d="M19 4H24V9" stroke="#7DD3FC" strokeWidth="1.2" strokeOpacity="0.92" />
                  <path d="M24 19V24H19" stroke="#7DD3FC" strokeWidth="1.2" strokeOpacity="0.92" />
                  <path d="M9 24H4V19" stroke="#7DD3FC" strokeWidth="1.2" strokeOpacity="0.92" />
                  <circle cx="14" cy="14" r="1.5" fill="#BAE6FD" fillOpacity="0.9" />
                </>
              )}
            </svg>
            <div className="flex flex-col items-center leading-tight">
              <span
                className={`holo-text text-[11px] font-medium tracking-wide whitespace-nowrap ${
                  isStarTarget
                    ? 'text-amber-100'
                    : isGalaxyTarget
                      ? 'text-violet-200'
                      : 'text-sky-50'
                }`}
              >
                {telemetry.targetName}
              </span>
              <span className="holo-text font-telemetry text-[9.5px] text-sky-200/80 whitespace-nowrap">
                {telemetry.targetDistance}
              </span>
            </div>
          </div>
        </button>
      )}

      {/* Off-screen celestial target directional edge chevron */}
      {!hudHidden && telemetry.targetId && !telemetry.targetOnScreen && (
        <button
          type="button"
          onClick={onAlignTarget}
          aria-label={`Pivoter vers ${telemetry.targetName}`}
          className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-200 focus-visible:outline-none"
          style={{
            left: `${telemetry.targetEdgeX}%`,
            top: `${telemetry.targetEdgeY}%`,
            opacity: Math.max(0.78, markerOpacity),
          }}
        >
          <div className="flex flex-col items-center gap-0.5">
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              aria-hidden="true"
              style={{ transform: `rotate(${telemetry.targetOffscreenAngle}deg)` }}
            >
              <path
                d="M6 4L14 10L6 16"
                stroke={isStarTarget ? '#FDE68A' : isGalaxyTarget ? '#C4B5FD' : '#7DD3FC'}
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className={`holo-text text-[10px] font-medium tracking-wide whitespace-nowrap ${
                isStarTarget
                  ? 'text-amber-100'
                  : isGalaxyTarget
                    ? 'text-violet-200'
                    : 'text-sky-100'
              }`}
            >
              {telemetry.targetName}
            </span>
            <span className="holo-text font-telemetry text-[8.5px] text-sky-200/75 whitespace-nowrap">
              {telemetry.targetDistance}
            </span>
          </div>
        </button>
      )}

      {/* Same-system interactive multiplayer ally markers */}
      {!hudHidden &&
        telemetry.allyMarkers &&
        telemetry.allyMarkers
          .filter((ally) => !ally.isSelected)
          .map((ally) => (
            <button
              key={ally.slot}
              type="button"
              onClick={() => onSelectAlly(ally.slot)}
              aria-label={`Cibler l’allié ${ally.callsign}`}
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex min-h-[44px] min-w-[44px] items-center justify-center focus-visible:outline-none"
              style={{
                left: `${ally.onScreen ? ally.screenX : ally.edgeX}%`,
                top: `${ally.onScreen ? ally.screenY : ally.edgeY}%`,
              }}
            >
              <div className="flex flex-col items-center gap-0.5">
                {ally.onScreen ? (
                  <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                    <path
                      d="M10 2L18 10L10 18L2 10Z"
                      stroke={ally.colorHex}
                      strokeWidth="1.35"
                      fill={ally.colorHex}
                      fillOpacity="0.14"
                    />
                    <circle cx="10" cy="10" r="1.7" fill={ally.colorHex} />
                  </svg>
                ) : (
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 20 20"
                    fill="none"
                    aria-hidden="true"
                    style={{ transform: `rotate(${ally.angleDeg}deg)` }}
                  >
                    <path
                      d="M5 4L14 10L5 16"
                      stroke={ally.colorHex}
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
                <span
                  className="holo-text text-[9.5px] font-medium whitespace-nowrap"
                  style={{ color: ally.colorHex }}
                >
                  {ally.callsign}
                </span>
                <span className="holo-text font-telemetry text-[8.5px] text-sky-100/80 whitespace-nowrap">
                  {ally.distanceLabel}
                </span>
              </div>
            </button>
          ))}

      {/* ================= TOP OPTICAL HORIZON (Unboxed Minimalist Holographic Readouts) ================= */}
      {!hudHidden && (
        <header
          className="fixed left-0 right-0 flex items-start justify-between gap-2"
          style={{
            left: 'calc(18px + var(--safe-left))',
            right: 'calc(18px + var(--safe-right))',
            top: 'calc(14px + var(--safe-top))',
          }}
        >
          {/* Top-Left: Open Floating Wordmark + Active System & Threat */}
          <div className="min-w-0 shrink-0 pl-2.5 border-l border-sky-300/45">
            <div className="flex items-center gap-2 whitespace-nowrap holo-text">
              <span className="font-display text-[13px] sm:text-[14.5px] font-semibold tracking-[0.26em] text-sky-50 holo-glow-cyan">
                ASTRAEA
              </span>
              {!touchControlsVisible && (
                <>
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
                </>
              )}
            </div>

            {!touchControlsVisible && (
              <>
                <div className="holo-hairline-left my-1.5 w-52" />
                <div className="flex items-center gap-2 font-telemetry text-[10px] text-sky-200/65 holo-text">
                  <span>{telemetry.coordsCompact}</span>
                  <span aria-hidden="true" className="text-sky-300/30">·</span>
                  <span>{telemetry.systemStarType}</span>
                </div>
              </>
            )}

            {/* Compact mobile flight & combat vitals strip (unboxed holographic) */}
            {touchControlsVisible && (
              <div className="mt-1 space-y-1">
                <div className="flex items-baseline gap-1.5 holo-text">
                  <span
                    className={`font-display text-[18px] font-semibold leading-none tabular-nums ${
                      telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                        ? 'text-sky-300 holo-glow-cyan'
                        : telemetry.mode === 'brake'
                          ? 'text-amber-300 holo-glow-amber'
                          : 'text-sky-50'
                    }`}
                  >
                    {telemetry.speedValue}
                  </span>
                  <span className="font-telemetry text-[9.5px] text-sky-200/70">{telemetry.speedUnit}</span>
                  <span className="text-[9.5px] text-sky-200/55 hidden min-[390px]:inline">
                    · {MODE_LABELS[telemetry.mode]}
                  </span>
                </div>
                {combat && (
                  <div className="w-[128px] space-y-1 pt-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="holo-text font-telemetry text-[8px] text-sky-300 w-5">BOU</span>
                      <div className="holo-bar-track flex-1 !h-[3px]">
                        <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                      </div>
                      <span className="holo-text font-telemetry text-[8px] text-sky-100/85 w-6 text-right">
                        {shieldPct}%
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="holo-text font-telemetry text-[8px] text-emerald-300 w-5">COQ</span>
                      <div className="holo-bar-track flex-1 !h-[3px]">
                        <div
                          className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                          style={{ width: `${hullPct}%` }}
                        />
                      </div>
                      <span className="holo-text font-telemetry text-[8px] text-sky-100/85 w-6 text-right">
                        {hullPct}%
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Mobile Center Action Strip (translucent holo-frame, single-row) */}
          {touchControlsVisible && (
            <div className="hud-holo pointer-events-auto flex items-center gap-0.5 rounded-[3px] p-1 shrink-0">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Fermer les options' : 'Ouvrir les options'}
                className="flex h-9 w-9 items-center justify-center rounded-[2px] text-sky-100/85 hover:bg-sky-400/14 hover:text-white transition-colors"
              >
                {menuOpen ? (
                  <X className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onOpenWorkshop}
                aria-label="Ouvrir l'atelier et la flotte"
                className="flex h-9 w-9 items-center justify-center rounded-[2px] text-sky-300 hover:bg-sky-400/14 transition-colors"
              >
                <Hammer className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenHangar}
                aria-label="Ouvrir le hangar 3D"
                className="flex h-9 w-9 items-center justify-center rounded-[2px] text-amber-300 hover:bg-amber-400/14 transition-colors"
              >
                <Wrench className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenNetwork}
                aria-label="Ouvrir le panneau pilote et réseau"
                className={`flex h-9 items-center gap-1 rounded-[2px] px-2 font-telemetry text-[10px] transition-colors ${
                  relayConnected
                    ? 'text-emerald-300 bg-emerald-400/12'
                    : 'text-sky-100/80 hover:bg-sky-400/12'
                }`}
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{onlineCount}</span>
              </button>
            </div>
          )}

          {/* Top-Right: Open Floating Target / Atmosphere Readout + Minimal Utility Controls */}
          <div className="pointer-events-auto flex items-start gap-3 min-w-0">
            <div className="min-w-0 pr-2.5 border-r border-sky-300/45 text-right">
              <button
                type="button"
                onClick={onCycleTarget}
                title="Changer de cible (Tab)"
                className="holo-text flex items-center justify-end gap-1.5 text-right text-[12px] text-sky-50 hover:text-sky-300 transition-colors whitespace-nowrap ml-auto"
              >
                <Compass className="h-3.5 w-3.5 text-sky-300 shrink-0" aria-hidden="true" />
                <span className="font-medium max-w-[96px] min-[400px]:max-w-[140px] sm:max-w-[200px] truncate">
                  {topRightTitle}
                </span>
                <span aria-hidden="true" className="text-sky-300/35">·</span>
                <span className="font-telemetry text-[11px] text-sky-200/90">{topRightMeta}</span>
              </button>

              <div className="holo-hairline-right my-1.5 ml-auto w-44" />

              {telemetry.planetInAtmosphere || telemetry.localGravityG >= 0.05 || telemetry.inEclipse ? (
                <div className="holo-text flex items-center justify-end gap-1.5 font-telemetry text-[9.5px] text-sky-200/70">
                  {telemetry.planetInAtmosphere && (
                    <span className="text-sky-300">
                      {altPrefix} {telemetry.planetAltitude}
                    </span>
                  )}
                  {telemetry.localGravityG >= 0.05 && (
                    <>
                      {telemetry.planetInAtmosphere && <span className="text-sky-300/35">·</span>}
                      <span>{telemetry.localGravityG.toFixed(2)} g</span>
                    </>
                  )}
                  {telemetry.atmoPressureAtm >= 0.01 && (
                    <>
                      <span className="text-sky-300/35">·</span>
                      <span>{telemetry.atmoPressureAtm.toFixed(2)} atm</span>
                    </>
                  )}
                  {telemetry.inEclipse && (
                    <>
                      <span className="text-sky-300/35">·</span>
                      <span className="text-amber-300">Éclipse</span>
                    </>
                  )}
                </div>
              ) : (
                <div className="holo-text flex items-center justify-end gap-1.5 font-telemetry text-[9.5px] text-sky-200/60">
                  {touchControlsVisible && combat ? (
                    <span className={threatColorClass}>{combat.threatLabel}</span>
                  ) : (
                    <span>Tab · Cible suivante</span>
                  )}
                </div>
              )}
            </div>

            {!touchControlsVisible && (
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
            )}
          </div>
        </header>
      )}

      {/* ================= CONTEXTUAL TARGET ACTION BAR (when target selected) ================= */}
      {!hudHidden && telemetry.targetId && (
        <div
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-1.5"
          style={{
            bottom: touchControlsVisible
              ? 'calc(66px + var(--safe-bottom))'
              : 'calc(126px + var(--safe-bottom))',
          }}
        >
          {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              onClick={onAlignTarget}
              aria-pressed={telemetry.autoAlignActive}
              aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
              className={`hud-holo flex min-h-[38px] items-center gap-1.5 rounded-[3px] px-3.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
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
              onClick={onToggleAutoCruise}
              aria-pressed={Boolean(telemetry.autoCruiseActive)}
              aria-label={`Croisière automatique vers ${telemetry.targetName}`}
              className={`hud-holo flex min-h-[38px] items-center gap-1.5 rounded-[3px] px-3.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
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
              onClick={onTriggerHyperspace}
              aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
              className={`hud-holo flex min-h-[38px] items-center gap-1.5 rounded-[3px] px-3.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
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
              <span>Saut · {telemetry.targetName}</span>
            </button>
          ) : (
            telemetry.targetKind === 'planet' && (
              <button
                type="button"
                onClick={onGoToLowOrbit}
                aria-label="Rejoindre l’orbite basse"
                className="hud-holo flex min-h-[38px] items-center gap-1.5 rounded-[3px] border-sky-300/55 px-3.5 text-[11.5px] font-medium text-sky-100 hover:bg-sky-400/16 transition-colors whitespace-nowrap"
              >
                <Globe className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                <span>Orbite basse</span>
              </button>
            )
          )}
        </div>
      )}

      {/* ================= BOTTOM-LEFT (Desktop): Open Minimalist Holographic Velocity Instrument ================= */}
      {!hudHidden && !touchControlsVisible && (
        <div
          className="pointer-events-auto fixed min-w-[208px] pl-3 border-l border-sky-300/45"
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

          {/* Segmented Holographic Velocity Track */}
          <div className="holo-bar-track mt-2 w-full">
            <div
              className={`holo-bar-fill ${
                telemetry.mode === 'brake'
                  ? 'bg-amber-400 text-amber-300'
                  : telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                    ? 'bg-sky-400 text-sky-300'
                    : 'bg-sky-200/90 text-sky-100'
              }`}
              style={{ width: `${speedBarPct}%` }}
            />
          </div>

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
              title="Basculer Vue Poursuite / Cockpit"
            >
              {telemetry.cameraMode === 'cockpit' ? 'Cockpit' : 'Poursuite'}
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
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 flex flex-col items-center gap-2"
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
                    title="Auto-poursuite tactique (touche P)"
                    className={`flex h-8 items-center gap-1.5 rounded-[2px] border px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      combat.autoPursuitActive
                        ? 'border-sky-300/80 bg-sky-400/22 text-white shadow-[inset_0_0_12px_rgba(56,189,248,0.28)]'
                        : 'border-rose-400/50 bg-rose-500/12 text-rose-200 hover:border-sky-300/60 hover:text-sky-100'
                    }`}
                  >
                    <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Poursuite (P)</span>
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
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#02050B]/68 p-4"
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
                  Combat &amp; Minage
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
                  <span className="text-sky-100/80">Auto-poursuite</span>
                  <KeyCap>P</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Rayon minage</span>
                  <KeyCap>N</KeyCap>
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

      {/* ================= ORGANIZED OPTIONS & DESTINATIONS HOLOGRAPHIC CONSOLE ================= */}
      {menuOpen && !hudHidden && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#02050B]/70 p-3 sm:p-4"
          onClick={() => setMenuOpen(false)}
        >
          <div
            className="modal-shell astraea-scroll max-h-[86dvh] w-full max-w-[548px] overflow-y-auto rounded-[4px] p-5 text-sky-100"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between pb-3.5">
              <div className="min-w-0">
                <h2 className="font-display text-base font-semibold tracking-[0.08em] text-sky-50 truncate">
                  Options de vol · {telemetry.systemName}
                </h2>
                <p className="text-xs text-sky-200/60">
                  Systèmes de bord, actions rapides et destinations du secteur
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/10 hover:text-white transition-colors"
                aria-label="Fermer les options"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="holo-hairline mb-4" />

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
                  <span>{telemetry.cameraMode === 'cockpit' ? 'Cockpit' : 'Poursuite'}</span>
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
            </div>

            <div className="holo-hairline my-4" />

            {/* Section 2: Tactical & Quick Navigation */}
            <div className="mb-4">
              <div className="mb-2.5 font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                Actions tactiques &amp; accès
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onToggleAutoPursuit();
                    setMenuOpen(false);
                  }}
                  aria-pressed={Boolean(combat?.autoPursuitActive)}
                  className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                    combat?.autoPursuitActive
                      ? 'border-sky-300/75 bg-sky-400/20 text-sky-50'
                      : 'holo-card text-sky-100/85 hover:text-white'
                  }`}
                >
                  <Target className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                  <span>Poursuite (P)</span>
                </button>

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

            {/* Section 3: Reachable Sector Destinations */}
            {telemetry.destinations.length > 0 && (
              <>
                <div className="holo-hairline my-4" />
                <div>
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                      Destinations ({filteredDestinations.length})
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
                            className={`px-2.5 py-1 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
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

                  <div className="astraea-scroll grid max-h-[184px] grid-cols-1 sm:grid-cols-2 gap-1.5 overflow-y-auto pr-1">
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
                          className={`flex min-h-[42px] items-center justify-between gap-2 rounded-[2px] border px-3 py-1.5 text-left transition-colors ${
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
                          <span className="font-telemetry shrink-0 text-[10px] text-sky-200/80">
                            {dest.distance}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Discreet recovery button when Cinema/Zen mode hides all HUD */}
      {zenMode && (
        <button
          type="button"
          onClick={onToggleZen}
          className="hud-holo pointer-events-auto fixed bottom-4 right-5 flex min-h-[44px] items-center gap-1.5 rounded-[3px] px-3.5 text-xs font-medium text-sky-200/85 opacity-55 hover:opacity-100 transition-opacity"
        >
          <span>Afficher le HUD (H)</span>
        </button>
      )}
    </div>
  );
}
