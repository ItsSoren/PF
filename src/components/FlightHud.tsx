import {
  Camera,
  Compass,
  Crosshair,
  EyeOff,
  Gauge,
  Globe,
  Hammer,
  Map as MapIcon,
  MousePointer2,
  Navigation,
  Radio,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Swords,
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
  const [hudHover, setHudHover] = useState(false);
  const [destFilter, setDestFilter] = useState<'all' | 'system' | 'stars' | 'galaxies'>('all');

  const combat = telemetry.combat;
  const inHyperspace = telemetry.hyperspacePhase !== 'idle';
  const inCombatActive = Boolean(combat && (combat.hostileCount > 0 || combat.miningActive || combat.damageFlash > 0.05 || combat.shieldFlash > 0.05));
  const visible = !zenMode && !inHyperspace && (telemetry.activeInput || menuOpen || hudHover || inCombatActive);
  const cornerOpacity = zenMode || inHyperspace ? 0 : visible ? 0.92 : 0.18;
  const markerOpacity = zenMode || inHyperspace ? 0 : telemetry.activeInput ? 0.78 : 0.34;
  const isStarTarget = telemetry.targetKind === 'star';
  const isGalaxyTarget = telemetry.targetKind === 'galaxy';
  const isAllyTarget = telemetry.targetKind === 'ally';
  const shieldPct = combat ? Math.round((combat.shield / Math.max(1, combat.maxShield)) * 100) : 100;
  const hullPct = combat ? Math.round((combat.hull / Math.max(1, combat.maxHull)) * 100) : 100;
  const heatPct = combat ? Math.round(combat.weaponHeat * 100) : 0;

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

  const filteredDestinations = telemetry.destinations.filter((dest) => {
    if (destFilter === 'system') return dest.kind !== 'star' && dest.kind !== 'galaxy' || dest.id.startsWith('host-star:');
    if (destFilter === 'stars') return dest.kind === 'star';
    if (destFilter === 'galaxies') return dest.kind === 'galaxy';
    return true;
  });

  return (
    <div className="pointer-events-none fixed inset-0 z-20 overflow-hidden">
      {/* Subtle Star Citizen optical helmet / cockpit canopy perimeter framing in Cockpit mode */}
      {!zenMode && telemetry.cameraMode === 'cockpit' && (
        <div
          className="pointer-events-none fixed inset-0 z-10"
          style={{
            background:
              'radial-gradient(ellipse 84% 78% at 50% 48%, rgba(0,0,0,0) 68%, rgba(4, 10, 20, 0.42) 92%, rgba(2, 6, 14, 0.78) 100%)',
          }}
        >
          <svg
            className="h-full w-full opacity-35"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            fill="none"
            aria-hidden="true"
          >
            <path d="M0 16 L8 6 L22 3" stroke="#7DD3FC" strokeWidth="0.22" />
            <path d="M100 16 L92 6 L78 3" stroke="#7DD3FC" strokeWidth="0.22" />
            <path d="M0 84 L12 94 L28 97" stroke="#94A3B8" strokeWidth="0.2" />
            <path d="M100 84 L88 94 L72 97" stroke="#94A3B8" strokeWidth="0.2" />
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
            opacity: Math.min(0.65, combat.shieldFlash * 0.65),
            boxShadow: 'inset 0 0 90px rgba(56, 189, 248, 0.75)',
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

      {/* Center tactical boresight & hit-marker cross */}
      {!zenMode && !inHyperspace && combat && combat.destroyedTimer <= 0 && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
            <line x1="13" y1="4" x2="13" y2="9" stroke="#E2E8F0" strokeOpacity="0.42" strokeWidth="1" />
            <line x1="13" y1="17" x2="13" y2="22" stroke="#E2E8F0" strokeOpacity="0.42" strokeWidth="1" />
            <line x1="4" y1="13" x2="9" y2="13" stroke="#E2E8F0" strokeOpacity="0.42" strokeWidth="1" />
            <line x1="17" y1="13" x2="22" y2="13" stroke="#E2E8F0" strokeOpacity="0.42" strokeWidth="1" />
            <circle cx="13" cy="13" r="1.2" fill="#38BDF8" fillOpacity="0.7" />
          </svg>
          {combat.hitMarkerAlpha > 0.04 && (
            <svg
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
              style={{ opacity: combat.hitMarkerAlpha }}
            >
              <line x1="6" y1="6" x2="11" y2="11" stroke="#F43F5E" strokeWidth="1.8" />
              <line x1="22" y1="6" x2="17" y2="11" stroke="#F43F5E" strokeWidth="1.8" />
              <line x1="6" y1="22" x2="11" y2="17" stroke="#F43F5E" strokeWidth="1.8" />
              <line x1="22" y1="22" x2="17" y2="17" stroke="#F43F5E" strokeWidth="1.8" />
            </svg>
          )}
        </div>
      )}

      {/* Projected Lead-Pip aiming reticle & Missile Lock-On Ring */}
      {!zenMode && !inHyperspace && combat && combat.leadPipOnScreen && combat.lockTargetId && (
        <div
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${combat.leadPipX}%`, top: `${combat.leadPipY}%` }}
        >
          <svg width="38" height="38" viewBox="0 0 38 38" fill="none" aria-hidden="true">
            <circle
              cx="19"
              cy="19"
              r={15 - combat.lockProgress * 6}
              stroke={combat.lockedOn ? '#F59E0B' : '#F43F5E'}
              strokeWidth={combat.lockedOn ? '1.6' : '1.1'}
              strokeDasharray={combat.lockedOn ? undefined : '4 3'}
            />
            <circle cx="19" cy="19" r="1.8" fill={combat.lockedOn ? '#F59E0B' : '#F43F5E'} />
          </svg>
          {combat.lockedOn && (
            <div className="mt-0.5 text-center font-telemetry text-[8.5px] uppercase tracking-wider text-amber-300 whitespace-nowrap">
              VERROUILLÉ
            </div>
          )}
        </div>
      )}

      {/* Tactical 3D World Markers: Hostiles, Aerial Squadrons, Wrecks, Asteroids, Salvage Beacon */}
      {!zenMode &&
        !inHyperspace &&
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
              className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex min-h-[36px] min-w-[36px] items-center justify-center focus-visible:outline-none"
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
                        strokeWidth={m.isLocked ? '1.8' : '1.25'}
                        fill={m.colorHex}
                        fillOpacity={m.isLocked ? '0.24' : '0.1'}
                      />
                    ) : isWreck ? (
                      <path
                        d="M10 2L18 10L10 18L2 10Z"
                        stroke={m.colorHex}
                        strokeWidth="1.4"
                        fill={m.colorHex}
                        fillOpacity="0.16"
                      />
                    ) : (
                      <circle
                        cx="10"
                        cy="10"
                        r="5.5"
                        stroke={m.colorHex}
                        strokeWidth="1.15"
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
                      strokeWidth="1.9"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}

                {m.onScreen && isHostile && (
                  <div className="w-8 space-y-0.5">
                    {m.shieldRatio > 0.01 && (
                      <div className="h-[2px] w-full bg-black/70">
                        <div className="h-full bg-sky-400" style={{ width: `${Math.round(m.shieldRatio * 100)}%` }} />
                      </div>
                    )}
                    <div className="h-[2.5px] w-full bg-black/70">
                      <div className="h-full bg-rose-500" style={{ width: `${Math.round(m.hpRatio * 100)}%` }} />
                    </div>
                  </div>
                )}

                <span
                  className="bg-[#06090F]/75 px-1 font-telemetry text-[8.5px] leading-tight whitespace-nowrap"
                  style={{ color: m.colorHex }}
                >
                  {m.onScreen ? m.label : m.distanceLabel}
                </span>
                {m.onScreen && (
                  <span className="font-telemetry text-[8px] text-slate-300/85 leading-none whitespace-nowrap">
                    {m.distanceLabel}
                  </span>
                )}
              </div>
            </button>
          );
        })}

      {/* Floating Loot Toast & Aerial Combat Alert (top center, non-blocking) */}
      {!zenMode && !inHyperspace && combat && (combat.recentLootText || combat.aerialActive) && (
        <div
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 flex flex-col items-center gap-1"
          style={{ top: 'calc(58px + var(--safe-top))' }}
        >
          {combat.aerialActive && (
            <div className="border border-rose-400/50 bg-[#0A0810]/85 px-2.5 py-0.5 font-telemetry text-[10px] uppercase tracking-wider text-rose-300">
              Escadrille aérienne détectée
            </div>
          )}
          {combat.recentLootText && (
            <div className="border border-emerald-400/50 bg-[#06120E]/88 px-3 py-1 font-telemetry text-[11px] text-emerald-200">
              {combat.recentLootText}
            </div>
          )}
        </div>
      )}

      {/* Mining / Salvage Extraction Bar (shown only while beam is hitting an asteroid or wreck) */}
      {!zenMode && !inHyperspace && combat && combat.miningActive && combat.miningTargetName && (
        <div
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 w-52 border border-emerald-400/45 bg-[#060C12]/88 px-2.5 py-1.5"
          style={{ bottom: 'calc(114px + var(--safe-bottom))' }}
        >
          <div className="flex items-center justify-between font-telemetry text-[9.5px] text-emerald-300 mb-1">
            <span className="truncate">{combat.miningTargetName}</span>
            <span className="tabular-nums">{Math.round(combat.miningProgress * 100)}%</span>
          </div>
          <div className="h-1.5 bg-white/10 overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{ width: `${Math.round(combat.miningProgress * 100)}%` }}
            />
          </div>
        </div>
      )}

      {/* Ship Destroyed & Safe Nearby Respawn Transition */}
      {combat && combat.destroyedTimer > 0 && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/72 p-4">
          <div className="max-w-sm w-full border border-rose-500/55 bg-[#0B0910]/95 p-5 text-center space-y-2.5">
            <div className="font-telemetry text-xs uppercase tracking-[0.22em] text-rose-400">
              COQUE DÉTRUITE
            </div>
            <div className="text-sm font-medium text-white">
              Réapparition en orbite sécurisée dans {combat.destroyedTimer.toFixed(1)} s
            </div>
            <div className="text-[11px] text-slate-300">
              Améliorations et flotte conservées. Perte partielle larguée en{' '}
              <span className="text-amber-300 font-medium">Balise de soute</span> récupérable :
            </div>
            <div className="font-telemetry text-xs text-amber-200 border border-amber-400/30 bg-amber-500/10 py-1.5 px-2">
              {combat.lostCargoNotice || 'Soute vide'}
            </div>
          </div>
        </div>
      )}

      {/* Subtle projected prograde vector indicator */}
      {!inHyperspace && telemetry.progradeOnScreen && telemetry.speed > 4 && (
        <div
          className="absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-500"
          style={{
            left: `${telemetry.progradeScreenX}%`,
            top: `${telemetry.progradeScreenY}%`,
            opacity: zenMode ? 0 : telemetry.activeInput ? 0.45 : 0.05,
          }}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="4.5" stroke="#E2E8F0" strokeWidth="1" strokeOpacity="0.65" />
            <line x1="10" y1="2" x2="10" y2="5.5" stroke="#E2E8F0" strokeWidth="1" strokeOpacity="0.65" />
            <line x1="2" y1="10" x2="5.5" y2="10" stroke="#E2E8F0" strokeWidth="1" strokeOpacity="0.65" />
            <line x1="14.5" y1="10" x2="18" y2="10" stroke="#E2E8F0" strokeWidth="1" strokeOpacity="0.65" />
          </svg>
        </div>
      )}

      {/* Projected celestial target reticle (tap directly to smoothly align ship nose) */}
      {!zenMode && !inHyperspace && telemetry.targetId && telemetry.targetOnScreen && (
        <button
          type="button"
          onClick={onAlignTarget}
          aria-label={`Aligner le cap sur ${telemetry.targetName}`}
          className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300 focus-visible:outline-none"
          style={{
            left: `${telemetry.targetScreenX}%`,
            top: `${telemetry.targetScreenY}%`,
            opacity: Math.max(0.68, markerOpacity),
          }}
        >
          <div className="flex flex-col items-center gap-1">
            <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              {isStarTarget ? (
                <>
                  <path
                    d="M14 2L26 14L14 26L2 14Z"
                    stroke="#FDE68A"
                    strokeWidth="1.25"
                    strokeOpacity={telemetry.autoAlignActive ? '1' : '0.88'}
                  />
                  <circle cx="14" cy="14" r="2" fill="#FDE68A" fillOpacity="0.92" />
                </>
              ) : isGalaxyTarget ? (
                <>
                  <circle cx="14" cy="14" r="8.5" stroke="#C4B5FD" strokeWidth="1.25" strokeDasharray="3 2" />
                  <circle cx="14" cy="14" r="2.2" fill="#C4B5FD" />
                </>
              ) : isAllyTarget ? (
                <>
                  <path
                    d="M14 2L26 14L14 26L2 14Z"
                    stroke="#34D399"
                    strokeWidth="1.5"
                    fill="#34D399"
                    fillOpacity="0.14"
                  />
                  <circle cx="14" cy="14" r="2.2" fill="#34D399" />
                </>
              ) : (
                <>
                  <path d="M4 9V4H9" stroke="#38BDF8" strokeWidth="1.25" strokeOpacity="0.9" />
                  <path d="M19 4H24V9" stroke="#38BDF8" strokeWidth="1.25" strokeOpacity="0.9" />
                  <path d="M24 19V24H19" stroke="#38BDF8" strokeWidth="1.25" strokeOpacity="0.9" />
                  <path d="M9 24H4V19" stroke="#38BDF8" strokeWidth="1.25" strokeOpacity="0.9" />
                  <circle cx="14" cy="14" r="1.6" fill="#38BDF8" fillOpacity="0.88" />
                </>
              )}
            </svg>
            <div className="flex flex-col items-center leading-tight">
              <span
                className={`text-[10.5px] font-medium tracking-wide whitespace-nowrap ${
                  isStarTarget
                    ? 'text-amber-100'
                    : isGalaxyTarget
                      ? 'text-violet-200'
                      : 'text-[#F1F5F9]'
                }`}
              >
                {telemetry.targetName}
              </span>
              <span className="font-telemetry text-[9px] tracking-wide text-slate-300/85 whitespace-nowrap">
                {telemetry.targetDistance}
              </span>
            </div>
          </div>
        </button>
      )}

      {/* Off-screen celestial target directional edge chevron (tap to auto-turn toward target!) */}
      {!zenMode && !inHyperspace && telemetry.targetId && !telemetry.targetOnScreen && (
        <button
          type="button"
          onClick={onAlignTarget}
          aria-label={`Pivoter vers ${telemetry.targetName}`}
          className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-300 focus-visible:outline-none"
          style={{
            left: `${telemetry.targetEdgeX}%`,
            top: `${telemetry.targetEdgeY}%`,
            opacity: Math.max(0.72, markerOpacity),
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
                stroke={isStarTarget ? '#FDE68A' : isGalaxyTarget ? '#C4B5FD' : '#38BDF8'}
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span
              className={`text-[9.5px] font-medium tracking-wide whitespace-nowrap ${
                isStarTarget
                  ? 'text-amber-100/90'
                  : isGalaxyTarget
                    ? 'text-violet-200/90'
                    : 'text-[#BAE6FD]/90'
              }`}
            >
              {telemetry.targetName}
            </span>
            <span className="font-telemetry text-[8.5px] tracking-wide text-slate-300/80 whitespace-nowrap">
              {telemetry.targetDistance}
            </span>
          </div>
        </button>
      )}

      {/* Same-system interactive multiplayer ally markers (tap to target!) */}
      {!zenMode &&
        !inHyperspace &&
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
                      strokeWidth="1.4"
                      fill={ally.colorHex}
                      fillOpacity="0.16"
                    />
                    <circle cx="10" cy="10" r="1.8" fill={ally.colorHex} />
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
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
                <span
                  className="rounded bg-[#06090F]/70 px-1 text-[9.5px] font-medium tracking-wide whitespace-nowrap"
                  style={{ color: ally.colorHex }}
                >
                  {ally.callsign}
                </span>
                <span className="font-telemetry text-[8.5px] tracking-wide text-slate-200/90 whitespace-nowrap">
                  {ally.distanceLabel}
                </span>
              </div>
            </button>
          ))}

      {/* Minimal contextual target bar: appears ONLY when an astre is selected */}
      {!zenMode && telemetry.targetId && !inHyperspace && (
        <div
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-1.5 transition-opacity duration-300"
          style={{
            bottom: touchControlsVisible
              ? 'calc(60px + var(--safe-bottom))'
              : 'calc(60px + var(--safe-bottom))',
          }}
        >
          {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              onClick={onAlignTarget}
              aria-pressed={telemetry.autoAlignActive}
              aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
              className={`flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-[11px] font-medium tracking-wide transition-colors whitespace-nowrap ${
                telemetry.autoAlignActive && !telemetry.autoCruiseActive
                  ? 'border-[#38BDF8]/75 bg-[#38BDF8]/22 text-[#BAE6FD]'
                  : 'border-[#E2E8F0]/18 bg-[#080C14]/82 text-slate-200 hover:text-[#38BDF8]'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{telemetry.autoAlignActive && !telemetry.autoCruiseActive ? 'Aligné' : 'Cap'}</span>
            </button>
          )}

          {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              onClick={onToggleAutoCruise}
              aria-pressed={Boolean(telemetry.autoCruiseActive)}
              aria-label={`Croisière automatique vers ${telemetry.targetName}`}
              className={`flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-[11px] font-medium tracking-wide transition-colors whitespace-nowrap ${
                telemetry.autoCruiseActive
                  ? 'border-emerald-400/75 bg-emerald-400/20 text-emerald-200'
                  : 'border-[#E2E8F0]/18 bg-[#080C14]/82 text-slate-200 hover:text-emerald-300'
              }`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{telemetry.autoCruiseActive ? 'Approche…' : 'Croisière'}</span>
            </button>
          )}

          {telemetry.canHyperspace ? (
            <button
              type="button"
              onClick={onTriggerHyperspace}
              aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
              className={`flex min-h-[40px] items-center gap-1.5 rounded-md border px-3 text-[11px] font-medium tracking-wide transition-colors whitespace-nowrap ${
                isStarTarget
                  ? 'border-amber-200/50 bg-[#080C14]/84 text-amber-100 hover:bg-amber-300/18'
                  : isGalaxyTarget
                    ? 'border-violet-300/55 bg-[#080C14]/84 text-violet-200 hover:bg-violet-300/18'
                    : isAllyTarget
                      ? 'border-emerald-300/60 bg-[#080C14]/84 text-emerald-200 hover:bg-emerald-400/18'
                      : 'border-[#38BDF8]/55 bg-[#080C14]/84 text-[#BAE6FD] hover:bg-[#38BDF8]/18'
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
                className="flex min-h-[38px] items-center gap-1.5 rounded-md border border-[#38BDF8]/45 bg-[#080C14]/76 px-3 text-[11px] font-medium tracking-wide text-[#BAE6FD] hover:bg-[#38BDF8]/18 transition-colors whitespace-nowrap"
              >
                <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Orbite</span>
              </button>
            )
          )}
        </div>
      )}

      {/* Top bar: single non-overlapping flex row on all viewport widths */}
      <div
        className="fixed left-0 right-0 flex items-start justify-between gap-2 transition-opacity duration-700"
        style={{
          left: 'calc(14px + var(--safe-left))',
          right: 'calc(14px + var(--safe-right))',
          top: 'calc(10px + var(--safe-top))',
        }}
      >
        {/* Left: wordmark + compact speed readout on mobile */}
        <div
          className="min-w-0 shrink-0 rounded-md border border-[#E2E8F0]/12 bg-[#06090F]/55 px-2.5 py-1.5 transition-opacity duration-700"
          style={{ opacity: zenMode ? 0 : Math.max(0.72, cornerOpacity * 0.96) }}
        >
          <span className="block text-[11px] sm:text-[13px] font-medium tracking-[0.22em] sm:tracking-[0.26em] text-[#F1F5F9]">
            ASTRAEA
          </span>

          {touchControlsVisible && (
            <div className="mt-1 flex items-baseline gap-1">
              <span
                className={`font-telemetry text-[15px] font-medium leading-none ${
                  telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                    ? 'text-[#38BDF8]'
                    : telemetry.mode === 'brake'
                      ? 'text-[#F59E0B]'
                      : 'text-[#F1F5F9]'
                }`}
              >
                {telemetry.speedValue}
              </span>
              <span className="font-telemetry text-[9px] text-slate-400">
                {telemetry.speedUnit}
              </span>
              <span className="text-[9px] text-slate-500 ml-0.5 hidden min-[380px]:inline">
                {MODE_LABELS[telemetry.mode]}
              </span>
            </div>
          )}

          {telemetry.planetInAtmosphere && (
            <div className="mt-0.5 font-telemetry text-[9px] tracking-wide text-[#7DD3FC]/85">
              {altPrefix} {telemetry.planetAltitude} · {telemetry.planetName}
            </div>
          )}
          {(telemetry.planetInAtmosphere || telemetry.localGravityG >= 0.08 || telemetry.inEclipse) && (
            <div className="mt-0.5 font-telemetry text-[8.5px] tracking-wider text-slate-300/80 flex items-center gap-1.5">
              {telemetry.localGravityG >= 0.05 && (
                <span>{telemetry.localGravityG.toFixed(2)} g</span>
              )}
              {telemetry.atmoPressureAtm >= 0.01 && (
                <>
                  {telemetry.localGravityG >= 0.05 && <span className="text-slate-500">·</span>}
                  <span>{telemetry.atmoPressureAtm.toFixed(2)} atm</span>
                </>
              )}
              {telemetry.inEclipse && (
                <>
                  {(telemetry.localGravityG >= 0.05 || telemetry.atmoPressureAtm >= 0.01) && (
                    <span className="text-slate-500">·</span>
                  )}
                  <span className="text-amber-300/90">Éclipse</span>
                </>
              )}
            </div>
          )}

          {/* Compact Shield / Hull / Heat / Missiles Telemetry Strip */}
          {combat && (
            <div className="mt-1.5 pt-1 border-t border-white/10 w-[132px] sm:w-[164px] space-y-1">
              <div className="flex items-center gap-1.5">
                <span className="font-telemetry text-[8px] text-sky-300 w-6">BOU</span>
                <div className="flex-1 h-[3px] bg-white/12 overflow-hidden">
                  <div className="h-full bg-sky-400" style={{ width: `${shieldPct}%` }} />
                </div>
                <span className="font-telemetry text-[8px] tabular-nums text-slate-300 w-6 text-right">
                  {shieldPct}%
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="font-telemetry text-[8px] text-emerald-300 w-6">COQ</span>
                <div className="flex-1 h-[3px] bg-white/12 overflow-hidden">
                  <div
                    className={`h-full ${hullPct < 35 ? 'bg-rose-500' : 'bg-emerald-400'}`}
                    style={{ width: `${hullPct}%` }}
                  />
                </div>
                <span className="font-telemetry text-[8px] tabular-nums text-slate-300 w-6 text-right">
                  {hullPct}%
                </span>
              </div>
              <div className="flex items-center justify-between font-telemetry text-[8.5px] text-slate-300 pt-0.5">
                <span className={combat.overheated ? 'text-rose-400' : 'text-amber-300'}>
                  {combat.overheated ? 'SURCHAUFFE' : `MSL ${combat.missileAmmo}/${combat.missileMaxAmmo}`}
                </span>
                <span className="text-amber-200 tabular-nums">{credits} Cr</span>
              </div>
              {heatPct > 4 && (
                <div className="h-[2px] w-full bg-white/10 overflow-hidden">
                  <div
                    className={`h-full ${combat.overheated ? 'bg-rose-500' : 'bg-amber-400'}`}
                    style={{ width: `${heatPct}%` }}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Center: minimalist Menu + Network pill on mobile (MiniRadar opens Map) */}
        {touchControlsVisible && !inHyperspace && (
          <div
            className="pointer-events-auto flex items-center gap-1.5 shrink-0 pt-0.5 transition-opacity duration-500"
            style={{
              opacity: zenMode ? 0 : menuOpen ? 0.94 : hudHover || telemetry.activeInput ? 0.8 : 0.22,
            }}
            onMouseEnter={() => setHudHover(true)}
            onMouseLeave={() => setHudHover(false)}
          >
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Fermer le menu' : 'Ouvrir le menu'}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0]/14 bg-[#080C14]/55 text-slate-200 hover:text-[#F1F5F9] transition-colors"
            >
              {menuOpen ? (
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={onOpenNetwork}
              aria-label="Ouvrir le panneau pilote et réseau"
              className={`flex h-8 items-center gap-1 rounded-md border px-2 text-[10px] font-telemetry transition-colors ${
                relayConnected
                  ? 'border-emerald-400/45 bg-[#080C14]/60 text-emerald-300'
                  : 'border-[#E2E8F0]/14 bg-[#080C14]/55 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{onlineCount}</span>
            </button>
            <button
              type="button"
              onClick={onOpenHangar}
              aria-label="Ouvrir le hangar de personnalisation 3D"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#F59E0B]/45 bg-[#080C14]/60 text-amber-200 hover:bg-[#F59E0B]/18 transition-colors"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenWorkshop}
              aria-label="Ouvrir l'atelier, la soute et la flotte"
              className="flex h-8 w-8 items-center justify-center rounded-md border border-sky-400/50 bg-[#080C14]/60 text-sky-200 hover:bg-sky-500/20 transition-colors"
            >
              <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Right: active system / target + hierarchical coordinates */}
        <div
          className="pointer-events-auto min-w-0 rounded-md border border-[#E2E8F0]/12 bg-[#06090F]/55 px-2.5 py-1 text-right transition-opacity duration-700"
          style={{ opacity: zenMode ? 0 : Math.max(0.72, cornerOpacity) }}
          onMouseEnter={() => setHudHover(true)}
          onMouseLeave={() => setHudHover(false)}
        >
          <button
            type="button"
            onClick={onCycleTarget}
            title="Cibler un astre (Tab ou toucher le ciel)"
            className="flex min-h-[30px] items-center justify-end gap-1 sm:gap-1.5 text-right text-[11px] sm:text-[12px] text-[#F1F5F9] hover:text-[#38BDF8] transition-colors whitespace-nowrap ml-auto"
          >
            <Compass className="h-3.5 w-3.5 text-[#38BDF8]/80 shrink-0" aria-hidden="true" />
            <span className="font-medium tracking-wide max-w-[96px] min-[400px]:max-w-[126px] sm:max-w-none truncate">
              {topRightTitle}
            </span>
            <span aria-hidden="true" className="text-slate-500">·</span>
            <span className="font-telemetry text-[10px] sm:text-[11px] text-slate-300">
              {topRightMeta}
            </span>
          </button>
          <div className="font-telemetry text-[8.5px] sm:text-[10px] tracking-wider text-slate-400 truncate">
            {telemetry.coordsCompact}
          </div>
          <div className="hidden sm:block font-telemetry text-[10px] tracking-wide text-slate-500">
            {telemetry.systemName} · {telemetry.systemStarType} · {telemetry.localOffset}
          </div>
        </div>
      </div>

      {/* Bottom-left: speed readout (desktop / when touch controls are hidden) */}
      {!touchControlsVisible && (
        <div
          className="fixed rounded-md border border-[#E2E8F0]/12 bg-[#06090F]/55 px-2.5 py-1.5 transition-opacity duration-700"
          style={{
            left: 'calc(20px + var(--safe-left))',
            bottom: 'calc(20px + var(--safe-bottom))',
            opacity: zenMode ? 0 : Math.max(0.72, cornerOpacity),
          }}
        >
          <div className="flex items-baseline gap-1.5">
            <span
              className={`font-telemetry text-[22px] font-medium leading-none ${
                telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                  ? 'text-[#38BDF8]'
                  : telemetry.mode === 'brake'
                    ? 'text-[#F59E0B]'
                    : 'text-[#F1F5F9]'
              }`}
            >
              {telemetry.speedValue}
            </span>
            <span className="font-telemetry text-[11px] text-slate-400">
              {telemetry.speedUnit}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
            <span>{MODE_LABELS[telemetry.mode]}</span>
            <span aria-hidden="true" className="text-slate-600">·</span>
            <span>{telemetry.flightAssist ? 'Assisté' : 'Libre'}</span>
            {telemetry.throttleLimit !== 1 && (
              <>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-telemetry text-[10px]">
                  ×{telemetry.throttleLimit.toFixed(2)}
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* Bottom-center compact Map & Menu toggles on desktop */}
      {!touchControlsVisible && !inHyperspace && (
        <div
          className="pointer-events-auto fixed left-1/2 flex -translate-x-1/2 items-center gap-2 transition-opacity duration-500"
          style={{
            bottom: 'calc(16px + var(--safe-bottom))',
            opacity: zenMode ? 0 : menuOpen ? 0.96 : hudHover || telemetry.activeInput ? 0.68 : 0.22,
          }}
          onMouseEnter={() => setHudHover(true)}
          onMouseLeave={() => setHudHover(false)}
        >
          <button
            type="button"
            onClick={onOpenMap}
            className="flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#E2E8F0]/16 bg-[#080C14]/65 px-3 text-[11px] tracking-wide text-slate-200 hover:text-[#38BDF8] transition-colors whitespace-nowrap"
          >
            <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Carte</span>
          </button>
          <button
            type="button"
            onClick={onOpenNetwork}
            className={`flex min-h-[34px] items-center gap-1.5 rounded-md border px-3 text-[11px] tracking-wide transition-colors whitespace-nowrap ${
              relayConnected
                ? 'border-emerald-400/45 bg-[#080C14]/70 text-emerald-300 hover:text-emerald-200'
                : 'border-[#E2E8F0]/16 bg-[#080C14]/65 text-slate-200 hover:text-[#38BDF8]'
            }`}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Réseau{relayConnected ? ` · ${onlineCount}` : ''}</span>
          </button>
          <button
            type="button"
            onClick={onOpenHangar}
            className="flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#080C14]/70 px-3 text-[11px] tracking-wide text-amber-200 hover:bg-[#F59E0B]/16 transition-colors whitespace-nowrap"
          >
            <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hangar</span>
          </button>
          <button
            type="button"
            onClick={onOpenWorkshop}
            className="flex min-h-[34px] items-center gap-1.5 rounded-md border border-sky-400/45 bg-[#080C14]/70 px-3 text-[11px] tracking-wide text-sky-200 hover:bg-sky-500/18 transition-colors whitespace-nowrap"
          >
            <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Atelier</span>
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            className="flex min-h-[34px] items-center gap-1.5 rounded-md border border-[#E2E8F0]/16 bg-[#080C14]/65 px-3 text-[11px] tracking-wide text-slate-200 hover:text-[#F1F5F9] transition-colors whitespace-nowrap"
          >
            {menuOpen ? (
              <>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Fermer</span>
              </>
            ) : (
              <>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Menu</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Centered floating options drawer */}
      {menuOpen && !zenMode && !inHyperspace && (
        <div
          className="pointer-events-auto fixed left-1/2 top-1/2 z-30 max-h-[84dvh] w-[min(92vw,500px)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-[#E2E8F0]/16 bg-[#080C14]/94 p-4 text-slate-200"
          onMouseEnter={() => setHudHover(true)}
          onMouseLeave={() => setHudHover(false)}
        >
          <div className="mb-3 flex items-center justify-between border-b border-[#E2E8F0]/10 pb-2.5">
            <span className="text-[12px] font-medium tracking-wide text-[#F1F5F9]">
              Navigation · {telemetry.systemName}
            </span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className="flex h-9 w-9 items-center justify-center rounded-md text-slate-400 hover:text-[#F1F5F9]"
              aria-label="Fermer le menu"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={onToggleTouchControls}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                touchControlsVisible
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Tactile</span>
            </button>

            <button
              type="button"
              onClick={onToggleGyro}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                telemetry.gyroEnabled
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Gyroscope</span>
            </button>

            <button
              type="button"
              onClick={onToggleCruise}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                telemetry.cruiseToggle
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Croisière</span>
            </button>

            <button
              type="button"
              onClick={onToggleAssist}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                telemetry.flightAssist
                  ? 'border-[#E2E8F0]/28 bg-white/8 text-[#F1F5F9]'
                  : 'border-[#F59E0B]/55 bg-[#F59E0B]/16 text-[#F59E0B]'
              }`}
            >
              <Crosshair className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{telemetry.flightAssist ? 'Stab activée' : 'Dérive libre'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleAudio}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0]/14 px-2.5 text-[11px] text-slate-300 hover:text-[#F1F5F9] transition-colors whitespace-nowrap"
            >
              {telemetry.audioEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" aria-hidden="true" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>Audio</span>
            </button>

            <button
              type="button"
              onClick={onTogglePointerSteer}
              className={`hidden sm:flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                telemetry.pointerSteer
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <MousePointer2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Curseur</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onGoToLowOrbit();
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#38BDF8]/45 bg-[#38BDF8]/14 px-2.5 text-[11px] text-[#38BDF8] hover:bg-[#38BDF8]/22 transition-colors whitespace-nowrap"
            >
              <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Orbite basse</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onResetOrigin();
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0]/14 px-2.5 text-[11px] text-slate-300 hover:text-[#F1F5F9] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Hélios-01</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleCameraMode();
                setMenuOpen(false);
              }}
              className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2.5 text-[11px] transition-colors whitespace-nowrap ${
                telemetry.cameraMode === 'cockpit'
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]'
              }`}
            >
              <Camera className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{telemetry.cameraMode === 'cockpit' ? 'Vue Cockpit' : 'Vue Poursuite'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onOpenHangar();
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/12 px-2.5 text-[11px] text-amber-200 hover:bg-[#F59E0B]/20 transition-colors whitespace-nowrap"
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
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/14 px-2.5 text-[11px] text-sky-200 hover:bg-sky-500/24 transition-colors whitespace-nowrap"
            >
              <Shield className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Atelier & Flotte</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSpawnCombatWave();
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-rose-400/50 bg-rose-500/14 px-2.5 text-[11px] text-rose-200 hover:bg-rose-500/24 transition-colors whitespace-nowrap"
            >
              <Swords className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Patrouille IA</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onToggleZen();
                setMenuOpen(false);
              }}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0]/14 px-2.5 text-[11px] text-slate-300 hover:text-[#F1F5F9] transition-colors whitespace-nowrap"
            >
              <EyeOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Cinéma</span>
            </button>
          </div>

          {/* Direct reachable destinations list: every planet, moon, host star, neighbor stars, and distant galaxies */}
          {telemetry.destinations.length > 0 && (
            <div className="mt-3.5 border-t border-[#E2E8F0]/10 pt-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] tracking-wide text-slate-400">
                <span>Destinations ({filteredDestinations.length})</span>
                <div className="flex items-center gap-1">
                  {(['all', 'system', 'stars', 'galaxies'] as const).map((tab) => {
                    const labels = { all: 'Tout', system: 'Système', stars: 'Étoiles', galaxies: 'Galaxies' };
                    const active = destFilter === tab;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setDestFilter(tab)}
                        className={`rounded border px-2 py-0.5 text-[9.5px] transition-colors ${
                          active
                            ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#BAE6FD]'
                            : 'border-[#E2E8F0]/12 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {labels[tab]}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="grid max-h-[168px] grid-cols-1 sm:grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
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
                      className={`flex min-h-[38px] items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                        isSelected
                          ? isStar
                            ? 'border-amber-200/60 bg-amber-300/15 text-amber-100'
                            : isGalaxy
                              ? 'border-violet-300/60 bg-violet-400/15 text-violet-100'
                              : 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#BAE6FD]'
                          : 'border-[#E2E8F0]/10 bg-white/[0.02] text-slate-200 hover:border-[#E2E8F0]/24'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-medium">
                          {isStar ? '★ ' : isGalaxy ? '◈ ' : dest.kind === 'moon' ? '◦ ' : '● '}
                          {dest.name}
                        </div>
                        <div className="truncate text-[9px] text-slate-400">{dest.kindLabel}</div>
                      </div>
                      <span className="font-telemetry shrink-0 text-[9.5px] text-slate-300/85">
                        {dest.distance}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 space-y-1 border-t border-[#E2E8F0]/10 pt-2.5 text-center text-[10px] text-slate-400">
            <p className="sm:hidden">
              Feu / MSL / Mine à droite · Toucher une cible pour verrouiller · Atelier pour améliorer
            </p>
            <p className="hidden sm:block">
              G ou Clic G (mode V) : lasers · B ou Clic D : missile · N : minage/tracteur · K : atelier · M : carte
            </p>
          </div>
        </div>
      )}

      {/* Discreet recovery button when Cinema/Zen mode hides all HUD */}
      {zenMode && (
        <button
          type="button"
          onClick={onToggleZen}
          className="pointer-events-auto fixed bottom-4 right-5 flex min-h-[44px] min-w-[44px] items-center justify-end px-2 text-[11px] tracking-wide text-slate-400 opacity-25 hover:opacity-90 transition-opacity"
        >
          Afficher
        </button>
      )}
    </div>
  );
}
