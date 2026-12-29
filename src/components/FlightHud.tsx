import { CockpitPreview } from './CockpitPreview';
import { CampaignBoard, type OrdersProps } from './CampaignBoard';
import { MISSIONS, ORDERS, stages, reward } from '../engine/campaign';
import { Bridge } from './Bridge';
import {
  Aperture,
  Camera,
  Compass,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  Focus,
  Gauge,
  Globe,
  Hammer,
  HelpCircle,
  LogOut,
  Map as MapIcon,
  MousePointer2,
  Navigation,
  Plane,
  Radio,
  Rocket,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Store,
  Swords,
  Target,
  Users,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import {
  HANGAR_ORDERS,
  POWER_PRESETS,
  type HangarOrder,
  type PowerAllocation,
} from '../engine/capitalCombat';
import {
  resolveUiHudMode,
  SHORT_TUTORIAL_STEPS,
  UI_MODE_META,
} from '../engine/uiMode';
import type {
  FlightTelemetry,
  PlayerWeaponId,
  QualityMode,
  SpeedMode,
  VrComfortSettings,
} from '../engine/types';
import { DEFAULT_VR_COMFORT_SETTINGS } from '../engine/webXrCockpit';
import type { ViewportLayoutMode } from '../hooks/useViewportMode';
import { tapProps } from '../utils/tap';

const DESKTOP_WEAPONS: Array<{
  id: PlayerWeaponId;
  label: string;
  keyLabel: string;
  activeCls: string;
  idleCls: string;
}> = [
  {
    id: 'laser',
    label: 'Laser',
    keyLabel: '1',
    activeCls: 'border-sky-300/90 bg-sky-400/24 text-sky-50',
    idleCls: 'border-sky-300/18 text-sky-200/65 hover:border-sky-300/45 hover:text-sky-100',
  },
  {
    id: 'burst',
    label: 'Rafale',
    keyLabel: '2',
    activeCls: 'border-emerald-300/90 bg-emerald-400/24 text-emerald-50',
    idleCls: 'border-emerald-300/18 text-emerald-200/65 hover:border-emerald-300/45 hover:text-emerald-100',
  },
  {
    id: 'heavy',
    label: 'Lourd',
    keyLabel: '3',
    activeCls: 'border-orange-300/90 bg-orange-400/24 text-orange-50',
    idleCls: 'border-orange-300/18 text-orange-200/65 hover:border-orange-300/45 hover:text-orange-100',
  },
];

interface FlightHudProps extends OrdersProps {
  onBoard:()=>void;
  boardLabel:string;
  aboardCapital?:boolean;
  aboard:boolean;
  telemetry: FlightTelemetry;
  viewportMode?: ViewportLayoutMode;
  zenMode: boolean;
  photoMode?: boolean;
  touchControlsVisible: boolean;
  onlineCount: number;
  relayConnected: boolean;
  credits: number;
  onToggleTouchControls: () => void;
  onToggleGyro: () => void;
  onToggleZen: () => void;
  onEnterPhotoMode: () => void;
  onSetSpeedMode: (mode: SpeedMode) => void;
  onToggleAssist: () => void;
  onTogglePointerSteer: () => void;
  onToggleCameraMode: () => void;
  onToggleAudio: () => void;
  onChangeMusicVolume: (volume: number) => void;
  onChangeSfxVolume: (volume: number) => void;
  onChangeQuality: (mode: QualityMode) => void;
  onToggleWebXr?: () => void;
  onRecenterWebXr?: () => void;
  onUpdateVrComfort?: (patch: Partial<VrComfortSettings>) => void;
  onOpenMap: () => void;
  onOpenNetwork: () => void;
  onOpenHangar: () => void;
  onOpenWorkshop: () => void;
  onOpenFleet: () => void;
  onOpenSystems: () => void;
  onOpenRepairBay: () => void;
  onOpenEconomy?: () => void;
  economyNotice?: string | null;
  repairQueueCount?: number;
  onQuickSwitchShip?: () => void;
  onToggleCruiserCall?: () => void;
  onToggleEmergencyRepair?: () => void;
  onSetEscortBehavior?: (behavior: 'follow' | 'hold_distance') => void;
  onSetEscortDistance?: (distanceM: number) => void;
  canQuickSwitch?: boolean;
  onOpenFactionsTest: () => void;
  onSpawnCombatWave: () => void;
  onToggleAutoPursuit: () => void;
  onToggleCarrierFighters?: () => void;
  onLaunchHangarCorvettes?: () => void;
  onSetHangarOrder?: (order: HangarOrder) => void;
  onSetPowerAllocation?: (alloc: PowerAllocation) => void;
  onSetChargeLaserHold?: (holding: boolean) => void;
  onRequestFlee?: () => void;
  onConfirmFlee?: () => void;
  onCancelFlee?: () => void;
  onDismissFleeReport?: () => void;
  onCycleEnemyTarget: () => void;
  onSelectWeapon: (id: PlayerWeaponId) => void;
  onCycleTarget: () => void;
  onSelectTarget: (id: string) => void;
  onSelectAlly: (slot: number) => void;
  onAlignTarget: () => void;
  onToggleAutoCruise: () => void;
  onTriggerHyperspace: () => void;
  onGoToLowOrbit: () => void;
  onResetOrigin: () => void;
  onOverlayOpenChange?: (open: boolean) => void;
}

function KeyCap({ children }: { children: string }) {
  return (
    <kbd className="inline-flex min-w-[24px] items-center justify-center rounded-[2px] border border-sky-300/28 bg-sky-950/50 px-1.5 py-0.5 font-telemetry text-[10px] font-medium text-sky-100">
      {children}
    </kbd>
  );
}

function FlightHudInner({
  telemetry,
  viewportMode = 'desktop',
  zenMode,
  photoMode = false,
  touchControlsVisible,
  onlineCount,
  relayConnected,
  credits,
  onToggleTouchControls,
  onToggleGyro,
  onToggleZen,
  onEnterPhotoMode,
  onSetSpeedMode,
  onToggleAssist,
  onTogglePointerSteer,
  onToggleCameraMode,
  onToggleAudio,
  onChangeMusicVolume,
  onChangeSfxVolume,
  onChangeQuality,
  onToggleWebXr,
  onRecenterWebXr,
  onUpdateVrComfort,
  onOpenMap,
  onOpenNetwork,
  onOpenHangar,
  onOpenWorkshop,
  onOpenFleet,
  onOpenSystems,
  onOpenRepairBay,
  onOpenEconomy,
  economyNotice = null,
  repairQueueCount = 0,
  onQuickSwitchShip,
  onToggleCruiserCall,
  onToggleEmergencyRepair,
  onSetEscortBehavior,
  onSetEscortDistance,
  canQuickSwitch = false,
  onOpenFactionsTest,
  onSpawnCombatWave,
  onToggleAutoPursuit,
  onToggleCarrierFighters,
  onLaunchHangarCorvettes,
  onSetHangarOrder,
  onSetPowerAllocation,
  onSetChargeLaserHold,
  onRequestFlee,
  onConfirmFlee,
  onCancelFlee,
  onDismissFleeReport,
  onCycleEnemyTarget,
  onSelectWeapon,
  onCycleTarget,
  onSelectTarget,
  onAlignTarget,
  onToggleAutoCruise,
  onTriggerHyperspace,
  onGoToLowOrbit,
  onResetOrigin,
  onBoard, boardLabel, aboard, aboardCapital,
  campaign, onMission,
  onOverlayOpenChange,
}: FlightHudProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuTab, setMenuTab] = useState<'options' | 'destinations'>('options');
  const [helpOpen, setHelpOpen] = useState(false);
  const [destFilter, setDestFilter] = useState<'all' | 'system' | 'stars' | 'galaxies'>('all');
  const [showAllControls, setShowAllControls] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [tutorialStepIdx, setTutorialStepIdx] = useState(0);

  const isCompactHud = touchControlsVisible || viewportMode !== 'desktop';
  const isLandscapeMobile = isCompactHud && viewportMode === 'mobile-landscape';
  const isPortraitMobile = isCompactHud && !isLandscapeMobile;

  const combat = telemetry.combat;
  const inHyperspace = telemetry.hyperspacePhase !== 'idle';
  const hudHidden = zenMode || inHyperspace;
  const stage = stages(campaign)[campaign.phase];
  const marker = telemetry.missionMarker;
  const [flightSeconds] = useState(()=>{
    try { return Math.max(0,Number(localStorage.getItem('astraea_campaign_seconds'))||0); }
    catch { return 0; }
  });
  const activeClock = useRef(flightSeconds);
  const flying = useRef(false);
  flying.current = campaign.running && !menuOpen && !helpOpen && !guideOpen && !zenMode &&
    !combat?.destroyedTimer && (telemetry.activeInput || !!combat?.inCombat || inHyperspace);
  useEffect(()=>{
    // A conservative playtest counter. No session or identity leaves the device.
    let dirty=0;
    const flush=()=>{
      if (!dirty) return;
      try { localStorage.setItem('astraea_campaign_seconds',String(activeClock.current)); }
      catch { /* private browsing */ }
      dirty=0;
    };
    const timer=window.setInterval(()=>{
      if (!flying.current || document.hidden) { flush(); return; }
      activeClock.current++;
      if (++dirty>=30) flush();
    },1000);
    window.addEventListener('pagehide',flush);
    return ()=>{window.clearInterval(timer);window.removeEventListener('pagehide',flush);flush();};
  },[]);
  const [paid,setPaid] = useState(0);
  const previousMission=useRef(campaign.index);
  useEffect(()=>{
    if (campaign.index>previousMission.current) {
      setPaid(reward(campaign.index-1));
      previousMission.current=campaign.index;
      const timer=window.setTimeout(()=>setPaid(0),4500);
      return ()=>window.clearTimeout(timer);
    }
    previousMission.current=campaign.index;
  },[campaign.index]);
  const openOrders=()=>{
    setMenuTab('options');
    setMenuOpen(true);
  };
  useEffect(()=>{
    if (hudHidden || guideOpen || helpOpen) return;
    const toggle=(e:KeyboardEvent)=>{
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.repeat) return;
      if (e.code==='Digit0' || e.code==='Numpad0') {
        setMenuTab('options');
        setMenuOpen(v=>!v);
      }
      if(e.code==='Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown',toggle);
    return ()=>window.removeEventListener('keydown',toggle);
  },[hudHidden,guideOpen,helpOpen]);
  const uiMode = resolveUiHudMode({
    fighterBayCapacity: combat?.fighterBayCapacity,
    inCombat: combat?.inCombat,
  });
  const uiModeMeta = UI_MODE_META[uiMode];
  const tutorialStep = SHORT_TUTORIAL_STEPS[Math.min(SHORT_TUTORIAL_STEPS.length - 1, tutorialStepIdx)];
  const dismissTutorial = () => {
    setGuideOpen(false);
  };
  const replayTutorial = () => {
    setTutorialStepIdx(0);
    setMenuOpen(false);
    setGuideOpen(true);
    setHelpOpen(false);
  };
  const isStarTarget = telemetry.targetKind === 'star';
  const isGalaxyTarget = telemetry.targetKind === 'galaxy';
  const isAllyTarget = telemetry.targetKind === 'ally';

  const shieldPct = combat ? Math.round((combat.shield / Math.max(1, combat.maxShield)) * 100) : 100;
  const hullPct = combat ? Math.round((combat.hull / Math.max(1, combat.maxHull)) * 100) : 100;
  const heatPct = combat ? Math.round(combat.weaponHeat * 100) : 0;
  const rampPct = Math.round((telemetry.thrustRampRatio ?? 0) * 100);
  const blasterCount = telemetry.blasterCount ?? 2;

  // Logarithmic speed meter fill spanning 0 m/s -> c (~3e8 m/s) smoothly, up to overdrive
  const speedBarPct = Math.min(
    100,
    Math.max(2, Math.round((Math.log10(Math.max(1, telemetry.speed + 1)) / 9.2) * 100)),
  );
  const autoSlowdown = Boolean(telemetry.autoSlowdown);
  const nearEntityMode = telemetry.nearEntityMode ?? 'none';
  const speedMode = telemetry.speedMode ?? 'slow';
  const activeModeLabel =
    telemetry.activeModeLabel ??
    (telemetry.mode === 'hyperspace'
      ? 'Hyperespace'
      : telemetry.mode === 'brake'
        ? 'Frein'
        : telemetry.autoCruiseActive
          ? telemetry.approachBraking
            ? 'Approche · Frein'
            : 'Approche'
          : speedMode === 'fast'
            ? 'Rapide'
            : 'Lent');
  const etaLabel = telemetry.targetEtaLabel ?? '';
  const activeModeTone =
    telemetry.mode === 'brake' || telemetry.approachBraking
      ? 'text-amber-300 holo-glow-amber'
      : telemetry.autoCruiseActive
        ? 'text-emerald-300'
        : speedMode === 'fast' || telemetry.mode === 'hyperspace'
          ? 'text-sky-300 holo-glow-cyan'
          : 'text-emerald-200/95';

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

  useEffect(() => {
    if (zenMode) {
      setHelpOpen(false);
      setMenuOpen(false);
      setGuideOpen(false);
    }
  }, [zenMode]);

  useEffect(() => {
    onOverlayOpenChange?.(helpOpen || menuOpen || guideOpen);
  }, [helpOpen, menuOpen, guideOpen, onOverlayOpenChange]);

  const hasHostiles = Boolean(combat && combat.hostileCount > 0);
  const showPriorityBanner = Boolean(
    !hudHidden &&
      combat &&
      (combat.recentLootText ||
        combat.fleeFinishedNotice ||
        combat.lastSubsystemHitNotice ||
        hostileToast ||
        combat.autoPursuitActive),
  );

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" data-flight-layout={viewportMode} data-seat={telemetry.cameraMode}>
      {!hudHidden && !menuOpen && !helpOpen && !guideOpen && (
        <Bridge flight={telemetry} compact={isCompactHud}/>
      )}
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

      {/* Compact Hyperspace Transit Readout (prevents perceived HUD loss during slow-GL jump frames) */}
      {inHyperspace && !zenMode && !photoMode && (
        <div
          className="pointer-events-none absolute left-1/2 z-40 -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 8px)' }}
        >
          <div className="hud-holo flex items-center gap-2 rounded-[3px] border-sky-300/60 px-3 py-1.5 text-[11px] font-medium text-sky-50">
            <Navigation className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
            <span>
              Hyperespace · {telemetry.hyperspacePhase === 'charge' ? 'Charge' : telemetry.hyperspacePhase === 'tunnel' ? 'Transit' : 'Sortie'}
              {telemetry.targetName ? ` · ${telemetry.targetName}` : ''}
            </span>
          </div>
        </div>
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

      {marker && campaign.running && !hudHidden && !menuOpen && !helpOpen && !guideOpen &&
        <div className="absolute z-20 -translate-x-1/2 -translate-y-1/2 text-center font-mono text-[11px] text-amber-200"
          style={{left:Math.min(90,Math.max(10,marker.x))+'%',top:Math.min(89,Math.max(11,marker.y))+'%',textShadow:'0 1px 3px black'}}>
          <div className="text-2xl" style={{transform:'rotate('+marker.angle+'deg)'}}>{marker.onScreen?'◇':'➤'}</div>
          <div className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap bg-black/70 px-1">
            {marker.range} m {stage?.[0]==='rescue' && (marker.speed>=85?'· FREINER':'· CAPSULE')}
          </div>
        </div>}
      <section className="flight-notices" hidden={hudHidden || menuOpen || helpOpen || guideOpen} aria-label="Alertes de vol">
      {!telemetry.webXr?.active && <button type="button" onClick={openOrders}
        className="pointer-events-auto max-w-full truncate rounded-sm border border-amber-200/35 bg-[#09111de6] px-3 py-1.5 font-mono text-[11px] text-amber-100 hover:border-amber-200"
        title="Ouvrir le journal de campagne (0)">
        {paid ? 'Opération réussie · +'+paid+' cr' : !stage ? 'Épilogue · 40 / 40' : campaign.running ?
          ORDERS[stage[0]][0]+' · '+campaign.count+'/'+stage[1]+' ›' :
          'Campagne · '+MISSIONS[campaign.index].name+' ›'}{!isCompactHud && '  [0]'}
      </button>}
      {/* Temporary Tactical Alerts & Loot Feed (strictly away from center crosshair, top nav & corner joysticks) */}
      {showPriorityBanner && combat && (
        <div
          className="flight-feed flex flex-col items-center gap-1"
        >
          {combat.autoPursuitActive && (
            <div className="hud-holo rounded-[2px] px-2.5 py-0.5 text-[10px] font-medium text-sky-100 holo-glow-cyan whitespace-nowrap">
              Auto-poursuite{isCompactHud ? '' : ' · P pour désactiver'}
            </div>
          )}
          {hostileToast && (
            <div
              className={`hud-holo rounded-[2px] px-2.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                hostileToast.tone === 'rose'
                  ? 'border-rose-400/50 text-rose-200 holo-glow-rose'
                  : 'border-amber-300/50 text-amber-200 holo-glow-amber'
              }`}
            >
              {hostileToast.text}
            </div>
          )}
          {combat.lastSubsystemHitNotice && (
            <div className="hud-holo rounded-[2px] border-rose-400/60 px-2.5 py-0.5 font-telemetry text-[10px] text-rose-100 whitespace-nowrap">
              {combat.lastSubsystemHitNotice}
            </div>
          )}
          {combat.fleeFinishedNotice && (
            <div className="hud-holo rounded-[2px] border-amber-300/55 px-2.5 py-0.5 font-telemetry text-[10px] text-amber-100 whitespace-nowrap">
              {combat.fleeFinishedNotice}
            </div>
          )}
          {combat.recentLootText && (
            <div className="hud-holo rounded-[2px] border-emerald-300/45 px-2.5 py-0.5 font-telemetry text-[10px] text-emerald-200 holo-text whitespace-nowrap">
              {combat.recentLootText}
            </div>
          )}
        </div>
      )}

      {/* Pre-Flee Estimated Loss Confirmation Panel */}
      {!hudHidden && combat?.inCombat && combat.fleeConfirmOpen && !combat.fleeActive && (
        <div
          className="pointer-events-auto absolute left-1/2 z-30 w-[min(90vw,368px)] -translate-x-1/2"
          style={
            isLandscapeMobile
              ? { top: 'calc(var(--hud-edge-t) + 70px)' }
              : isPortraitMobile
                ? { top: 'calc(var(--hud-edge-t) + 76px)' }
                : { top: 'calc(var(--hud-edge-t) + 64px)' }
          }
        >
          <div className="modal-shell rounded-[4px] border-amber-300/55 p-3.5 text-sky-100 space-y-2.5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-display text-xs font-semibold tracking-[0.14em] uppercase text-amber-200">
                  Quitter le combat (~{Math.round(combat.fleeTotalSec ?? 60)} s)
                </div>
                <div className="mt-0.5 font-telemetry text-[10.5px] text-sky-200/75">
                  Coque endommagée : {combat.fleeHullDamagePct ?? 0} % · {combat.fleeEngagedCount ?? combat.hostileCount} ennemi(s)
                </div>
              </div>
              {onCancelFlee && (
                <button
                  type="button"
                  {...tapProps(onCancelFlee)}
                  aria-label="Fermer l'alerte de fuite"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/25 text-sky-200/80 hover:border-sky-300/60 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="holo-card rounded-[2px] border-amber-300/40 bg-amber-500/10 px-2.5 py-2 space-y-1">
              <div className="text-[11px] font-medium text-amber-100">
                Perte estimée en cas de fuite :{' '}
                <span className="font-telemetry text-amber-200">
                  {combat.fleeEstimatedSummary || 'Aucune ressource'}
                </span>
              </div>
              <div className="font-telemetry text-[10px] text-amber-200/80">
                {combat.fleeLootLossPct ?? 35} % du butin du combat · {combat.fleeCargoLossPct ?? 3} % de la soute
              </div>
            </div>

            <p className="text-[10.5px] leading-snug text-slate-300">
              Terminer le combat rapporte 100 % du butin sans perte de soute. Éloignez-vous pendant 1 min pour valider la fuite (figé si touché ou rattrapé).
            </p>

            <div className="flex items-center gap-2 pt-0.5">
              {onConfirmFlee && (
                <button
                  type="button"
                  {...tapProps(onConfirmFlee)}
                  className="flex-1 min-h-[34px] rounded-[2px] border border-amber-300/75 bg-amber-500/24 px-3 text-[11px] font-semibold text-amber-50 hover:bg-amber-500/34 transition-colors"
                >
                  Lancer la fuite
                </button>
              )}
              {onCancelFlee && (
                <button
                  type="button"
                  {...tapProps(onCancelFlee)}
                  className="min-h-[34px] rounded-[2px] border border-sky-300/35 bg-sky-500/12 px-3 text-[11px] font-medium text-sky-100 hover:border-sky-300/65 transition-colors"
                >
                  Rester
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active ~60s Disengage Countdown Banner */}
      {!hudHidden && combat?.inCombat && combat.fleeActive && (
        <div
          className="pointer-events-auto absolute left-1/2 z-30 w-[min(90vw,352px)] -translate-x-1/2"
          style={
            isLandscapeMobile
              ? { top: 'calc(var(--hud-edge-t) + 70px)' }
              : isPortraitMobile
                ? { top: 'calc(var(--hud-edge-t) + 76px)' }
                : { top: 'calc(var(--hud-edge-t) + 64px)' }
          }
        >
          {(() => {
            const total = Math.max(1, combat.fleeTotalSec ?? 60);
            const rem = Math.max(0, combat.fleeRemainingSec ?? total);
            const pct = Math.min(100, Math.max(0, Math.round(((total - rem) / total) * 100)));
            const status = combat.fleeStatus ?? 'stalled';
            const statusText =
              status === 'advancing'
                ? 'Éloignement · Compte à rebours actif'
                : status === 'hit'
                  ? `Touché · Figé (${(combat.fleeHitFreezeSec ?? 0).toFixed(1)} s)`
                  : status === 'caught'
                    ? 'Rattrapé · Éloignez-vous'
                    : 'En pause · Prenez de la distance';
            const statusTone =
              status === 'advancing'
                ? 'text-emerald-300'
                : status === 'hit'
                  ? 'text-rose-300'
                  : 'text-amber-300';
            const barTone =
              status === 'advancing'
                ? 'bg-emerald-400'
                : status === 'hit'
                  ? 'bg-rose-400'
                  : 'bg-amber-400';

            return (
              <div className="hud-holo rounded-[3px] border-amber-300/60 px-3 py-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-amber-200">
                        Fuite : {Math.ceil(rem)} s
                      </span>
                      <span className={`font-telemetry text-[10px] truncate ${statusTone}`}>
                        {statusText}
                      </span>
                    </div>
                    <div className="font-telemetry text-[9.5px] text-amber-100/75 truncate">
                      Perte est. : {combat.fleeEstimatedSummary || 'Aucune ressource'}
                      {(combat.fleeInterruptedCount ?? 0) > 0
                        ? ` · ${combat.fleeInterruptedCount} interr.`
                        : ''}
                      {(combat.fleeRecalledCount ?? 0) > 0
                        ? ` · Rappel : ${combat.fleeRecalledCount}`
                        : ''}
                    </div>
                  </div>
                  {onCancelFlee && (
                    <button
                      type="button"
                      {...tapProps(onCancelFlee)}
                      className="shrink-0 rounded-[2px] border border-sky-300/35 bg-sky-500/12 px-2 py-1 text-[10px] font-medium text-sky-100 hover:border-sky-300/70"
                    >
                      Annuler
                    </button>
                  )}
                </div>
                <div className="holo-bar-track w-full !h-[4px]">
                  <div className={`holo-bar-fill ${barTone}`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Post-Hyperspace-Flee Summary Report */}
      {!hudHidden && !combat?.inCombat && combat?.fleeReport && (
        <div
          className="pointer-events-auto absolute left-1/2 z-30 w-[min(90vw,380px)] -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 64px)' }}
        >
          <div className="modal-shell rounded-[4px] border-sky-300/55 p-3.5 text-sky-100 space-y-2 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-display text-xs font-semibold tracking-[0.14em] uppercase text-sky-200">
                  Bilan de fuite en hypersaut
                </div>
                <div className="font-telemetry text-[10.5px] text-sky-200/70">
                  Secteur quitté : {combat.fleeReport.sectorName} · Charge {combat.fleeReport.chargeSec} s
                </div>
              </div>
              {onDismissFleeReport && (
                <button
                  type="button"
                  {...tapProps(onDismissFleeReport)}
                  aria-label="Fermer le bilan de fuite"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/25 text-sky-200/80 hover:border-sky-300/60 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-1.5 font-telemetry text-[10.5px]">
              <div className="holo-card rounded-[2px] px-2 py-1.5">
                <div className="text-sky-200/60">Interruptions</div>
                <div className="font-semibold text-amber-200">{combat.fleeReport.interruptedCount}</div>
              </div>
              <div className="holo-card rounded-[2px] px-2 py-1.5">
                <div className="text-sky-200/60">Chasseurs récupérés</div>
                <div className="font-semibold text-emerald-200">
                  {combat.fleeReport.fightersRecovered} / {combat.fleeReport.fightersRecalled}
                </div>
              </div>
            </div>
            {combat.fleeReport.unitsLeftBehind.length > 0 && (
              <div className="rounded-[2px] border border-rose-400/40 bg-rose-500/12 px-2.5 py-1.5 text-[10.5px] text-rose-100">
                Restés dans le secteur : {combat.fleeReport.unitsLeftBehind.join(', ')}
              </div>
            )}
            <div className="text-[10.5px] text-slate-300">
              Pertes : {combat.fleeReport.lostCargoSummary} · Coque touchée à {combat.fleeReport.hullDamagePct} %
            </div>
          </div>
        </div>
      )}

      {/* Fast ship transfer (< 3 s) & Cruiser hyperspace call (20 s charge, interruptible) */}
      {!hudHidden && telemetry.fleetOps?.transferActive && (
        <div
          className="pointer-events-none absolute left-1/2 z-30 w-[min(320px,calc(100vw-24px))] -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 56px)' }}
        >
          <div className="holo-card rounded-[2px] border-emerald-300/55 px-3 py-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-display font-semibold uppercase tracking-[0.12em] text-emerald-200">
                Transfert en cours
              </span>
              <span className="font-telemetry text-emerald-100 tabular-nums">
                {telemetry.fleetOps.transferTargetName}
              </span>
            </div>
            <div className="holo-bar-track w-full !h-[3px]">
              <div
                className="holo-bar-fill bg-emerald-300"
                style={{ width: `${Math.round(telemetry.fleetOps.transferProgress * 100)}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {!hudHidden &&
        telemetry.fleetOps &&
        (telemetry.fleetOps.cruiserCallPhase === 'charging' ||
          telemetry.fleetOps.cruiserCallPhase === 'arriving') && (
          <div
            className="pointer-events-auto absolute left-1/2 z-30 w-[min(380px,calc(100vw-24px))] -translate-x-1/2"
            style={{ top: 'calc(var(--hud-edge-t) + 56px)' }}
          >
            <div className="holo-card rounded-[2px] border-sky-300/60 px-3.5 py-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-300">
                    {telemetry.fleetOps.cruiserCallPhase === 'charging'
                      ? 'Balise d’hypersaut · Croiseur'
                      : 'Sortie d’hypersaut'}
                  </div>
                  <div className="truncate text-xs font-medium text-sky-50">
                    {telemetry.fleetOps.cruiserCallName}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {telemetry.fleetOps.cruiserCallPhase === 'charging' && (
                    <span className="font-telemetry text-sm font-semibold text-sky-200 tabular-nums">
                      {telemetry.fleetOps.cruiserCallRemainingSec.toFixed(1)} s
                    </span>
                  )}
                  {telemetry.fleetOps.cruiserCallPhase === 'charging' && onToggleCruiserCall && (
                    <button
                      type="button"
                      {...tapProps(onToggleCruiserCall)}
                      className="rounded-[2px] border border-rose-400/55 bg-rose-500/16 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-rose-100 hover:bg-rose-500/28 transition-colors"
                    >
                      Annuler
                    </button>
                  )}
                </div>
              </div>
              {telemetry.fleetOps.cruiserCallPhase === 'charging' && (
                <div className="holo-bar-track w-full !h-[4px]">
                  <div
                    className="holo-bar-fill bg-sky-300"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.max(
                          0,
                          Math.round(
                            (1 -
                              telemetry.fleetOps.cruiserCallRemainingSec /
                                Math.max(1, telemetry.fleetOps.cruiserCallDurationSec)) *
                              100,
                          ),
                        ),
                      )}%`,
                    }}
                  />
                </div>
              )}
            </div>
          </div>
        )}

      {/* Live notice when cruiser call was interrupted */}
      {!hudHidden && telemetry.fleetOps?.cruiserCallPhase === 'interrupted' && telemetry.fleetOps.cruiserCallNotice && (
        <div
          className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 56px)' }}
        >
          <div className="holo-card rounded-[2px] border-amber-400/50 px-3 py-1.5 text-[11px] font-medium text-amber-100">
            {telemetry.fleetOps.cruiserCallNotice}
          </div>
        </div>
      )}

      {/* Disabled cruiser (0%) — immobile & unattackable until 20% propulsion & reactor */}
      {!hudHidden && combat?.disabledCruiser && (
        <div
          className="pointer-events-auto absolute left-1/2 z-30 w-[min(410px,calc(100vw-24px))] -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 60px)' }}
        >
          <div className="holo-card rounded-[2px] border-amber-400/65 bg-[#120b04]/85 px-3.5 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="font-display text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-300">
                  Croiseur immobilisé (0 %) · Hors d’atteinte
                </div>
                <div className="text-[11px] text-amber-50/90">
                  Redémarrage possible dès 20 % de propulsion et de réacteur.
                </div>
              </div>
              {onToggleEmergencyRepair && (
                <button
                  type="button"
                  {...tapProps(onToggleEmergencyRepair)}
                  className={`shrink-0 rounded-[2px] border px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider transition-colors ${
                    combat.emergencyRepairActive
                      ? 'border-emerald-300/65 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30'
                      : 'border-amber-300/65 bg-amber-500/20 text-amber-100 hover:bg-amber-500/32'
                  }`}
                >
                  {combat.emergencyRepairActive
                    ? 'Interrompre'
                    : 'Réparation d’urgence'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 text-[10.5px] tabular-nums">
              <div className="space-y-1">
                <div className="flex justify-between text-amber-100/90">
                  <span>Propulsion</span>
                  <span>
                    {Math.round(combat.emergencyRepairPropulsionPct ?? combat.subsystems?.propulsion ?? 0)} / 20 %
                  </span>
                </div>
                <div className="holo-bar-track w-full !h-[4px]">
                  <div
                    className={`holo-bar-fill ${
                      (combat.emergencyRepairPropulsionPct ?? combat.subsystems?.propulsion ?? 0) >= 20
                        ? 'bg-emerald-400'
                        : 'bg-amber-400'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((combat.emergencyRepairPropulsionPct ?? combat.subsystems?.propulsion ?? 0) / 20) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-amber-100/90">
                  <span>Réacteur</span>
                  <span>
                    {Math.round(combat.emergencyRepairReactorPct ?? combat.subsystems?.reactor ?? 0)} / 20 %
                  </span>
                </div>
                <div className="holo-bar-track w-full !h-[4px]">
                  <div
                    className={`holo-bar-fill ${
                      (combat.emergencyRepairReactorPct ?? combat.subsystems?.reactor ?? 0) >= 20
                        ? 'bg-emerald-400'
                        : 'bg-amber-400'
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          ((combat.emergencyRepairReactorPct ?? combat.subsystems?.reactor ?? 0) / 20) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between text-[10px] text-amber-200/75">
              <span>Procédure gratuite et lente</span>
              {combat.emergencyRepairActive && (
                <span className="text-emerald-200">En cours…</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Wreck towing / bot looting notice */}
      {!hudHidden && !combat?.disabledCruiser && combat?.wreckEventNotice && (
        <div
          className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 98px)' }}
        >
          <div className="holo-card rounded-[2px] border-sky-300/45 px-3 py-1.5 text-[11px] font-medium text-sky-100">
            {combat.wreckEventNotice}
          </div>
        </div>
      )}

      {/* Prompt 14 — Telegraphed heavy attack alert + incoming interceptable missiles */}
      {!hudHidden && combat && (combat.telegraphedAttack || (combat.incomingHeavyMissiles ?? 0) > 0) && (
        <div
          className="flight-warning flex flex-col items-center gap-1"
        >
          {combat.telegraphedAttack && (
            <div className="w-full max-w-72 rounded-[2px] border border-rose-400/75 bg-[#1b060a]/94 px-3 py-1.5">
              <div className="flex items-center justify-between gap-2 text-[10.5px] font-semibold uppercase tracking-wider text-rose-100">
                <span className="truncate">{combat.telegraphedAttack.label}</span>
                <span className="font-telemetry tabular-nums text-amber-300">
                  {combat.telegraphedAttack.remainingSec.toFixed(1)} s
                </span>
              </div>
              <div className="mt-1 h-1 w-full overflow-hidden bg-rose-950">
                <div
                  className="h-full bg-rose-400 transition-[width] duration-75"
                  style={{
                    width: `${Math.max(
                      0,
                      Math.min(
                        100,
                        (combat.telegraphedAttack.remainingSec / Math.max(0.1, combat.telegraphedAttack.totalSec)) * 100,
                      ),
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}
          {(combat.incomingHeavyMissiles ?? 0) > 0 && (
            <div className="rounded-[2px] border border-amber-400/70 bg-[#1a1004]/90 px-2.5 py-1 text-[10px] font-medium text-amber-100">
              {combat.incomingHeavyMissiles} missile{(combat.incomingHeavyMissiles ?? 0) > 1 ? 's' : ''} lourd{(combat.incomingHeavyMissiles ?? 0) > 1 ? 's' : ''} en approche (interceptables)
            </div>
          )}
        </div>
      )}

      {/* Brief capital-combat / hangar tactical notice */}
      {!hudHidden && combat?.capitalNotice && !combat?.telegraphedAttack && (
        <div
          className="pointer-events-none absolute left-1/2 z-30 -translate-x-1/2"
          style={{ top: 'calc(var(--hud-edge-t) + 156px)' }}
        >
          <div className="rounded-[2px] border border-cyan-300/45 bg-[#04101a]/88 px-2.5 py-1 text-[10.5px] font-medium text-cyan-100">
            {combat.capitalNotice}
          </div>
        </div>
      )}


      {/* Combat reserve / economy warning notice (never blocks incoming enemy attacks) */}
      {!hudHidden && economyNotice && (
        <div
          className="pointer-events-auto absolute left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-[2px] border border-amber-400/55 bg-[#120b04]/94 px-3 py-1.5 text-[11px] font-medium text-amber-100"
          style={{ top: 'calc(var(--hud-edge-t) + 128px)' }}
        >
          <span>{economyNotice}</span>
          {onOpenEconomy && (
            <button
              type="button"
              {...tapProps(onOpenEconomy)}
              className="rounded-[2px] border border-amber-300/60 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-50 hover:bg-amber-500/32"
            >
              Marché
            </button>
          )}
        </div>
      )}
      </section>
      {/* Prompt 15 & 16 — Active destroyer destructible parts & hostile AI formation */}
      {!hudHidden && !isCompactHud && combat?.activeDestroyerParts && combat.activeDestroyerParts.length > 0 && (
        <div
          className="pointer-events-none absolute right-3 z-20 w-52 rounded-[2px] border border-rose-400/35 bg-[#060d18]/92 px-2.5 py-2"
          style={{ top: 'calc(var(--hud-edge-t) + 124px)' }}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-rose-300/15 pb-1">
            <span className="truncate text-[10px] font-semibold uppercase tracking-wider text-rose-200">
              {combat.activeDestroyerName ?? 'Destroyer'}
            </span>
            {combat.aiFormationLabel && (
              <span className="shrink-0 text-[9px] text-sky-300/80">{combat.aiFormationLabel}</span>
            )}
          </div>
          <div className="space-y-1">
            {combat.activeDestroyerParts.map((part) => (
              <div key={part.key} className="space-y-0.5">
                <div className="flex items-center justify-between text-[9.5px]">
                  <span className={part.destroyed ? 'text-slate-500 line-through' : 'text-slate-200'}>
                    {part.label}
                  </span>
                  <span
                    className={`font-telemetry tabular-nums ${
                      part.destroyed ? 'text-rose-400' : 'text-sky-200'
                    }`}
                  >
                    {part.destroyed ? 'HS' : `${Math.round(part.hpRatio * 100)}%`}
                  </span>
                </div>
                <div className="h-1 w-full overflow-hidden bg-slate-900">
                  <div
                    className={`h-full transition-[width] duration-150 ${
                      part.destroyed
                        ? 'bg-rose-500/35'
                        : part.key === 'shields'
                          ? 'bg-sky-400'
                          : part.key === 'hangar'
                            ? 'bg-emerald-400'
                            : part.key === 'weapons'
                              ? 'bg-orange-400'
                              : 'bg-amber-300'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, part.hpRatio * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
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

      {/* ================= TOP OPTICAL HORIZON (Compact Grouped Navigation + Mode & ETA) ================= */}
      {!hudHidden && isLandscapeMobile && (
        <header
          className="absolute flex items-center justify-between gap-2"
          style={{
            left: 'var(--hud-edge-l)',
            right: 'var(--hud-edge-r)',
            top: 'var(--hud-edge-t)',
          }}
        >
          {/* Landscape Left: Speed + Active Mode + compact inline Shield/Hull */}
          <div className="flex items-center gap-2 pl-2 border-l border-sky-300/45 min-w-0 shrink-0">
            <div className="flex items-baseline gap-1 holo-text whitespace-nowrap">
              <span
                className={`font-display text-[15px] font-semibold leading-none tabular-nums ${
                  telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                    ? 'text-sky-300 holo-glow-cyan'
                    : telemetry.mode === 'brake'
                      ? 'text-amber-300 holo-glow-amber'
                      : 'text-sky-50'
                }`}
              >
                {telemetry.speedValue}
              </span>
              <span className="font-telemetry text-[8.5px] text-sky-200/75">{telemetry.speedUnit}</span>
            </div>
            <span className={`holo-text font-telemetry text-[9px] font-medium whitespace-nowrap ${activeModeTone}`}>
              {activeModeLabel}
            </span>
            {combat && (
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-0.5">
                  <span className="holo-text font-telemetry text-[7.5px] text-sky-300">B</span>
                  <div className="holo-bar-track w-8 !h-[3px]">
                    <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                  </div>
                </div>
                <div className="flex items-center gap-0.5">
                  <span className="holo-text font-telemetry text-[7.5px] text-emerald-300">C</span>
                  <div className="holo-bar-track w-8 !h-[3px]">
                    <div
                      className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                      style={{ width: `${hullPct}%` }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Landscape Center: Compact Grouped 5-Icon Navigation Bar */}
          <nav
            aria-label="Navigation principale"
            className="hud-holo pointer-events-auto flex items-center gap-0.5 rounded-[3px] p-0.5 shrink-0"
          >
            <button
              type="button"
              {...tapProps(onOpenMap)}
              aria-label="Ouvrir la carte spatiale"
              className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-200 hover:bg-sky-400/14"
            >
              <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              {...tapProps(onOpenWorkshop)}
              aria-label="Ouvrir l'atelier et la flotte"
              className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-300 hover:bg-sky-400/14"
            >
              <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              {...tapProps(onOpenHangar)}
              aria-label="Ouvrir le hangar 3D"
              className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-amber-300 hover:bg-amber-400/14"
            >
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              {...tapProps(onOpenNetwork)}
              aria-label="Ouvrir le panneau pilote et réseau"
              className={`flex h-8 touch-manipulation items-center gap-1 rounded-[2px] px-1.5 font-telemetry text-[10px] ${
                relayConnected ? 'text-emerald-300 bg-emerald-400/12' : 'text-sky-100/85'
              }`}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{onlineCount}</span>
            </button>
            <button
              type="button"
              {...tapProps(() => setMenuOpen((prev) => !prev))}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Fermer les options' : 'Ouvrir les options'}
              className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-100/90 hover:bg-sky-400/14"
            >
              {menuOpen ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          </nav>

          {/* Landscape Right: Compact Target + Distance + Live Arrival ETA */}
          <div className="pointer-events-auto pr-2 border-r border-sky-300/45 min-w-0 max-w-[34%] text-right">
            <button
              type="button"
              {...tapProps(onCycleTarget)}
              className="holo-text flex min-h-[32px] w-full touch-manipulation items-center justify-end gap-1 text-[10px] text-sky-50 whitespace-nowrap ml-auto"
            >
              <Compass className="h-3 w-3 text-sky-300 shrink-0" aria-hidden="true" />
              <span className="font-medium truncate">{topRightTitle}</span>
              <span className="text-sky-300/35 shrink-0">·</span>
              <span className="font-telemetry text-[9px] text-sky-200/90 shrink-0">{topRightMeta}</span>
              {etaLabel && (
                <>
                  <span className="text-sky-300/35 shrink-0">·</span>
                  <span className="font-telemetry text-[9px] text-emerald-300 shrink-0">
                    Arr. {etaLabel}
                  </span>
                </>
              )}
            </button>
          </div>
        </header>
      )}

      {!hudHidden && isPortraitMobile && (
        <header
          className="absolute flex flex-col gap-1"
          style={{
            left: 'var(--hud-edge-l)',
            right: 'var(--hud-edge-r)',
            top: 'var(--hud-edge-t)',
          }}
        >
          {/* Portrait Row 1: Compact Speed + Mode + Shield/Hull left, Unified 5-Icon Top Navigation right */}
          <div className="flex items-center justify-between gap-2">
            <div className="pl-2 border-l border-sky-300/45 min-w-0 space-y-0.5">
              <div className="flex items-baseline gap-1 holo-text whitespace-nowrap">
                <span
                  className={`font-display text-[15px] font-semibold leading-none tabular-nums ${
                    telemetry.mode === 'cruise' || telemetry.mode === 'hyperspace'
                      ? 'text-sky-300 holo-glow-cyan'
                      : telemetry.mode === 'brake'
                        ? 'text-amber-300 holo-glow-amber'
                        : 'text-sky-50'
                  }`}
                >
                  {telemetry.speedValue}
                </span>
                <span className="font-telemetry text-[8.5px] text-sky-200/75">{telemetry.speedUnit}</span>
                <span className="text-sky-300/35">·</span>
                <span className={`font-telemetry text-[9px] font-medium ${activeModeTone}`}>
                  {activeModeLabel}
                </span>
              </div>
              {combat && (
                <div className="flex items-center gap-1.5 whitespace-nowrap">
                  <div className="flex items-center gap-0.5">
                    <span className="holo-text font-telemetry text-[7.5px] text-sky-300">B</span>
                    <div className="holo-bar-track w-9 !h-[3px]">
                      <div className="holo-bar-fill bg-sky-400" style={{ width: `${shieldPct}%` }} />
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <span className="holo-text font-telemetry text-[7.5px] text-emerald-300">C</span>
                    <div className="holo-bar-track w-9 !h-[3px]">
                      <div
                        className={`holo-bar-fill ${hullPct < 35 ? 'bg-rose-400' : 'bg-emerald-400'}`}
                        style={{ width: `${hullPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <nav
              aria-label="Navigation principale"
              className="hud-holo pointer-events-auto flex items-center gap-0.5 rounded-[3px] p-0.5 shrink-0"
            >
              <button
                type="button"
                {...tapProps(onOpenMap)}
                aria-label="Ouvrir la carte spatiale"
                className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-200"
              >
                <MapIcon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                {...tapProps(onOpenWorkshop)}
                aria-label="Ouvrir l'atelier"
                className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-300"
              >
                <Hammer className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                {...tapProps(onOpenHangar)}
                aria-label="Ouvrir le hangar 3D"
                className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-amber-300"
              >
                <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                {...tapProps(onOpenNetwork)}
                aria-label="Ouvrir le réseau"
                className={`flex h-8 touch-manipulation items-center gap-1 rounded-[2px] px-1.5 font-telemetry text-[10px] ${
                  relayConnected ? 'text-emerald-300 bg-emerald-400/12' : 'text-sky-100/85'
                }`}
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{onlineCount}</span>
              </button>
              <button
                type="button"
                {...tapProps(() => setMenuOpen((prev) => !prev))}
                aria-expanded={menuOpen}
                aria-label={menuOpen ? 'Fermer les options' : 'Ouvrir les options'}
                className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-100/90"
              >
                {menuOpen ? <X className="h-3.5 w-3.5" aria-hidden="true" /> : <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            </nav>
          </div>

          {/* Portrait Row 2: Compact Target + ETA left, Grouped Navigation Actions (Cap / Approche / Saut / Fuir) right */}
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              {...tapProps(onCycleTarget)}
              className="holo-text pointer-events-auto flex min-h-[28px] min-w-0 flex-1 touch-manipulation items-center gap-1 pl-2 border-l border-sky-300/30 text-[10px] text-sky-50 whitespace-nowrap"
            >
              <Compass className="h-3 w-3 text-sky-300 shrink-0" aria-hidden="true" />
              <span className="font-medium truncate">{topRightTitle}</span>
              <span className="text-sky-300/35 shrink-0">·</span>
              <span className="font-telemetry text-[9px] text-sky-200/85 shrink-0">{topRightMeta}</span>
              {etaLabel && (
                <>
                  <span className="text-sky-300/35 shrink-0">·</span>
                  <span className="font-telemetry text-[9px] text-emerald-300 shrink-0">
                    {etaLabel}
                  </span>
                </>
              )}
            </button>

            <div className="pointer-events-auto flex items-center gap-1 shrink-0">
              {telemetry.targetId && (!isAllyTarget || telemetry.targetSameSystem !== false) && (
                <>
                  <button
                    type="button"
                    {...tapProps(onAlignTarget)}
                    aria-pressed={telemetry.autoAlignActive}
                    aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
                    className={`hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
                      telemetry.autoAlignActive && !telemetry.autoCruiseActive
                        ? 'border-sky-300/80 text-sky-100 holo-glow-cyan'
                        : 'text-sky-100/85'
                    }`}
                  >
                    <Crosshair className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                    <span>Cap</span>
                  </button>
                  <button
                    type="button"
                    {...tapProps(onToggleAutoCruise)}
                    aria-pressed={Boolean(telemetry.autoCruiseActive)}
                    aria-label={`Approche automatique vers ${telemetry.targetName}`}
                    className={`hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
                      telemetry.autoCruiseActive
                        ? 'border-emerald-300/85 bg-emerald-400/20 text-emerald-50'
                        : 'text-sky-100/85'
                    }`}
                  >
                    <Gauge className="h-3 w-3 shrink-0 text-emerald-300" aria-hidden="true" />
                    <span>{telemetry.autoCruiseActive ? (telemetry.approachBraking ? 'Frein…' : 'Approche') : 'Approche'}</span>
                  </button>
                </>
              )}
              {telemetry.targetId && telemetry.canHyperspace ? (
                <button
                  type="button"
                  {...tapProps(onTriggerHyperspace)}
                  aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
                  className={`hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
                    isStarTarget
                      ? 'border-amber-300/65 text-amber-100'
                      : isGalaxyTarget
                        ? 'border-violet-300/65 text-violet-100'
                        : isAllyTarget
                          ? 'border-emerald-300/65 text-emerald-100'
                          : 'border-sky-300/65 text-sky-100'
                  }`}
                >
                  <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Saut</span>
                </button>
              ) : (
                telemetry.targetId &&
                telemetry.targetKind === 'planet' && (
                  <button
                    type="button"
                    {...tapProps(onGoToLowOrbit)}
                    aria-label="Rejoindre l’orbite basse"
                    className="hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] border-sky-300/55 px-2 text-[9.5px] font-medium text-sky-100 whitespace-nowrap"
                  >
                    <Globe className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                    <span>Orbite</span>
                  </button>
                )
              )}
              {combat?.inCombat && !combat.fleeActive && !combat.fleeConfirmOpen && onRequestFlee && (
                <button
                  type="button"
                  {...tapProps(onRequestFlee)}
                  aria-label="Quitter le combat"
                  className="hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] border-amber-300/65 bg-amber-500/16 px-2 text-[9.5px] font-medium text-amber-100 whitespace-nowrap"
                >
                  <LogOut className="h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
                  <span>Fuir</span>
                </button>
              )}
            </div>
          </div>
        </header>
      )}

      {!hudHidden && !isCompactHud && (
        <header
          className="absolute flex items-start justify-between gap-2"
          style={{
            left: 'var(--hud-edge-l)',
            right: 'var(--hud-edge-r)',
            top: 'var(--hud-edge-t)',
          }}
        >
          {/* Desktop Top-Left: Open Floating Wordmark + Active System & Threat */}
          <div className="min-w-0 shrink-0 pl-2.5 border-l border-sky-300/45">
            <div className="flex items-center gap-2 whitespace-nowrap holo-text">
              <span className="font-display text-[13.5px] sm:text-[14.5px] font-semibold tracking-[0.24em] text-sky-50 holo-glow-cyan">
                AiSpaceSlop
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

          {/* Desktop Top-Right: Target / Atmosphere / ETA Readout + Help & Zen */}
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
                {etaLabel && (
                  <>
                    <span aria-hidden="true" className="text-sky-300/35">·</span>
                    <span className="font-telemetry text-[11px] text-emerald-300 whitespace-nowrap">
                      Arrivée {etaLabel}
                    </span>
                  </>
                )}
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
                {...tapProps(onEnterPhotoMode)}
                aria-label="Ouvrir le mode photo"
                title="Mode photo"
                className="flex h-9 w-9 items-center justify-center rounded-[2px] text-sky-200/80 hover:bg-sky-400/12 hover:text-white transition-colors"
              >
                <Aperture className="h-4 w-4" aria-hidden="true" />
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

      {/* ================= CONTEXTUAL TARGET ACTION BAR (Landscape Mobile top-center) ================= */}
      {!hudHidden && isLandscapeMobile && (telemetry.targetId || (combat?.inCombat && !combat.fleeActive && !combat.fleeConfirmOpen)) && (
        <div
          className="pointer-events-auto absolute left-1/2 -translate-x-1/2 z-20 flex items-center gap-1"
          style={{ top: 'calc(var(--hud-edge-t) + 38px)' }}
        >
          {telemetry.targetId && (!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              {...tapProps(onAlignTarget)}
              aria-pressed={telemetry.autoAlignActive}
              aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
              className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap h-7 px-2 text-[10px] ${
                telemetry.autoAlignActive && !telemetry.autoCruiseActive
                  ? 'border-sky-300/75 text-sky-100 holo-glow-cyan'
                  : 'text-sky-100/85 hover:border-sky-300/55 hover:text-white'
              }`}
            >
              <Crosshair className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
              <span>{telemetry.autoAlignActive && !telemetry.autoCruiseActive ? 'Aligné' : 'Cap'}</span>
            </button>
          )}

          {telemetry.targetId && (!isAllyTarget || telemetry.targetSameSystem !== false) && (
            <button
              type="button"
              {...tapProps(onToggleAutoCruise)}
              aria-pressed={Boolean(telemetry.autoCruiseActive)}
              aria-label={`Approche automatique vers ${telemetry.targetName}`}
              className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap h-7 px-2 text-[10px] ${
                telemetry.autoCruiseActive
                  ? 'border-emerald-300/85 bg-emerald-400/20 text-emerald-50'
                  : 'text-sky-100/85 hover:border-emerald-300/55 hover:text-emerald-100'
              }`}
            >
              <Gauge className="h-3 w-3 shrink-0 text-emerald-300" aria-hidden="true" />
              <span>
                {telemetry.autoCruiseActive
                  ? telemetry.approachBraking
                    ? `Freinage${etaLabel ? ` · ${etaLabel}` : ''}`
                    : `Approche${etaLabel ? ` · ${etaLabel}` : ''}`
                  : 'Approche'}
              </span>
            </button>
          )}

          {telemetry.targetId && telemetry.canHyperspace ? (
            <button
              type="button"
              {...tapProps(onTriggerHyperspace)}
              aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
              className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap h-7 px-2 text-[10px] ${
                isStarTarget
                  ? 'border-amber-300/65 text-amber-100 hover:bg-amber-400/18'
                  : isGalaxyTarget
                    ? 'border-violet-300/65 text-violet-100 hover:bg-violet-400/18'
                    : isAllyTarget
                      ? 'border-emerald-300/65 text-emerald-100 hover:bg-emerald-400/18'
                      : 'border-sky-300/65 text-sky-100 hover:bg-sky-400/18'
              }`}
            >
              <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Saut</span>
            </button>
          ) : (
            telemetry.targetId &&
            telemetry.targetKind === 'planet' && (
              <button
                type="button"
                {...tapProps(onGoToLowOrbit)}
                aria-label="Rejoindre l’orbite basse"
                className="hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] border-sky-300/55 font-medium text-sky-100 hover:bg-sky-400/16 transition-colors whitespace-nowrap h-7 px-2 text-[10px]"
              >
                <Globe className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                <span>Orbite</span>
              </button>
            )
          )}

          {combat?.inCombat && !combat.fleeActive && !combat.fleeConfirmOpen && onRequestFlee && (
            <button
              type="button"
              {...tapProps(onRequestFlee)}
              aria-label="Quitter le combat"
              className="hud-holo flex h-7 touch-manipulation items-center gap-1 rounded-[3px] border-amber-300/65 bg-amber-500/16 px-2 text-[10px] font-medium text-amber-100 whitespace-nowrap"
            >
              <LogOut className="h-3 w-3 shrink-0 text-amber-300" aria-hidden="true" />
              <span>Fuir</span>
            </button>
          )}
        </div>
      )}

      {/* ================= BOTTOM-LEFT (Desktop): Open Minimalist Holographic Velocity Instrument ================= */}
      {!hudHidden && !isCompactHud && (
        <div
          className="flight-speed pointer-events-auto absolute min-w-[220px] pl-3 border-l border-sky-300/45"
          style={{
            left: 'var(--hud-edge-l)',
            bottom: 'var(--hud-edge-b)',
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
            <span className={`font-telemetry text-[10.5px] font-semibold tracking-[0.08em] uppercase ${activeModeTone}`}>
              {activeModeLabel}
            </span>
          </div>

          {/* Segmented Holographic Velocity Track */}
          <div className="holo-bar-track mt-2 w-full">
            <div
              className={`holo-bar-fill ${
                telemetry.mode === 'brake' || telemetry.approachBraking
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

          <div className="holo-text mt-1.5 flex items-center justify-between gap-2 font-telemetry text-[9.5px]">
            <span className="text-sky-200/80">
              {telemetry.autoCruiseActive
                ? telemetry.approachBraking
                  ? 'Freinage à l’arrivée'
                  : 'Approche adaptative'
                : speedMode === 'fast'
                  ? 'Longs trajets · illimité'
                  : 'Max 1 km/s'}
            </span>
            {etaLabel ? (
              <span className="text-emerald-300 font-medium whitespace-nowrap">
                Arrivée {etaLabel}
              </span>
            ) : autoSlowdown && telemetry.mode !== 'brake' ? (
              <span className="text-amber-200/90">Décél. auto</span>
            ) : nearEntityMode === 'combat' ? (
              <span className="text-rose-200/90">Zone combat</span>
            ) : null}
          </div>

          {/* Desktop Slow / Fast Speed Mode Switcher */}
          <div className="mt-2 flex items-center gap-1" role="group" aria-label="Mode de vitesse">
            <button
              type="button"
              aria-pressed={!telemetry.autoCruiseActive && speedMode === 'slow'}
              onClick={() => onSetSpeedMode('slow')}
              className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-[2px] border px-2 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                !telemetry.autoCruiseActive && speedMode === 'slow'
                  ? 'border-emerald-300/85 bg-emerald-400/20 text-emerald-50'
                  : 'border-sky-300/22 bg-sky-950/35 text-sky-200/70 hover:text-white'
              }`}
            >
              <Gauge className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Lent</span>
            </button>
            <button
              type="button"
              aria-pressed={!telemetry.autoCruiseActive && speedMode === 'fast'}
              onClick={() => onSetSpeedMode('fast')}
              className={`flex h-7 flex-1 items-center justify-center gap-1 rounded-[2px] border px-2 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                !telemetry.autoCruiseActive && speedMode === 'fast'
                  ? 'border-sky-300/90 bg-sky-400/24 text-white holo-glow-cyan'
                  : 'border-sky-300/22 bg-sky-950/35 text-sky-200/70 hover:text-white'
              }`}
            >
              <Rocket className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>Rapide</span>
            </button>
          </div>

          <div className="holo-text mt-1.5 flex items-center gap-2 text-[10.5px] text-sky-200/75">
            <button
              type="button"
              onClick={onToggleAssist}
              className={`transition-colors whitespace-nowrap ${
                telemetry.flightAssist
                  ? 'text-sky-100/80 hover:text-sky-300'
                  : 'text-amber-300 hover:text-amber-200'
              }`}
              title="Basculer la stabilisation inertielle (²)"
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
          </div>
        </div>
      )}

      {/* ================= BOTTOM-CENTER (Desktop): Holographic Horizon Vitals + Command Rail ================= */}
      {!hudHidden && !isCompactHud && (
        <div
          className="flight-dock pointer-events-auto absolute flex flex-col items-center gap-1.5"
          style={{ bottom: 'var(--hud-edge-b)' }}
        >
          {/* Desktop Contextual Target Action Bar (stacked cleanly inside flex column) */}
          {telemetry.targetId && (
            <div className="flex flex-wrap items-center justify-center gap-1">
              {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
                <button
                  type="button"
                  {...tapProps(onAlignTarget)}
                  aria-pressed={telemetry.autoAlignActive}
                  aria-label={`Aligner le vaisseau vers ${telemetry.targetName}`}
                  className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] min-h-[32px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    telemetry.autoAlignActive && !telemetry.autoCruiseActive
                      ? 'border-sky-300/75 text-sky-100 holo-glow-cyan'
                      : 'text-sky-100/85 hover:border-sky-300/55 hover:text-white'
                  }`}
                >
                  <Crosshair className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                  <span>{telemetry.autoAlignActive && !telemetry.autoCruiseActive ? 'Aligné' : 'Cap'}</span>
                </button>
              )}
              {(!isAllyTarget || telemetry.targetSameSystem !== false) && (
                <button
                  type="button"
                  {...tapProps(onToggleAutoCruise)}
                  aria-pressed={Boolean(telemetry.autoCruiseActive)}
                  aria-label={`Approche automatique vers ${telemetry.targetName}`}
                  className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] min-h-[32px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    telemetry.autoCruiseActive
                      ? 'border-emerald-300/85 bg-emerald-400/20 text-emerald-50'
                      : 'text-sky-100/85 hover:border-emerald-300/55 hover:text-emerald-100'
                  }`}
                >
                  <Gauge className="h-3 w-3 shrink-0 text-emerald-300" aria-hidden="true" />
                  <span>
                    {telemetry.autoCruiseActive
                      ? telemetry.approachBraking
                        ? `Freinage${etaLabel ? ` · ${etaLabel}` : ''}`
                        : `Approche${etaLabel ? ` · ${etaLabel}` : ''}`
                      : 'Approche'}
                  </span>
                </button>
              )}
              {telemetry.canHyperspace ? (
                <button
                  type="button"
                  {...tapProps(onTriggerHyperspace)}
                  aria-label={`Saut hyperespace vers ${telemetry.targetName}`}
                  className={`hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] min-h-[32px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    isStarTarget
                      ? 'border-amber-300/65 text-amber-100 hover:bg-amber-400/18'
                      : isGalaxyTarget
                        ? 'border-violet-300/65 text-violet-100 hover:bg-violet-400/18'
                        : isAllyTarget
                          ? 'border-emerald-300/65 text-emerald-100 hover:bg-emerald-400/18'
                          : 'border-sky-300/65 text-sky-100 hover:bg-sky-400/18'
                  }`}
                >
                  <Navigation className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>{`Saut · ${telemetry.targetName}`}</span>
                </button>
              ) : (
                telemetry.targetKind === 'planet' && (
                  <button
                    type="button"
                    {...tapProps(onGoToLowOrbit)}
                    aria-label="Rejoindre l’orbite basse"
                    className="hud-holo flex touch-manipulation items-center gap-1 rounded-[3px] border-sky-300/55 min-h-[32px] px-2.5 text-[11px] font-medium text-sky-100 hover:bg-sky-400/16 transition-colors whitespace-nowrap"
                  >
                    <Globe className="h-3 w-3 shrink-0 text-sky-300" aria-hidden="true" />
                    <span>Orbite</span>
                  </button>
                )
              )}
            </div>
          )}

          {/* Compact in-flight escort control (stacked cleanly above vitals, never covering Éq./Arm./Bou./Mot.) */}
          {showAllControls && (telemetry.fleetOps?.escortCount ?? 0) > 0 &&
            onSetEscortBehavior &&
            onSetEscortDistance && (
              <div className="flex items-center gap-2 rounded-[2px] border border-sky-300/24 bg-[#040a16]/84 px-2.5 py-1">
                <div className="flex rounded-[2px] border border-sky-300/20 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => onSetEscortBehavior('follow')}
                    className={`h-6 px-2 text-[10.5px] font-medium transition-colors ${
                      telemetry.fleetOps?.escortBehavior === 'follow'
                        ? 'bg-emerald-400/22 text-emerald-100'
                        : 'text-sky-200/70 hover:text-white'
                    }`}
                  >
                    Suivre
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetEscortBehavior('hold_distance')}
                    className={`h-6 px-2 text-[10.5px] font-medium transition-colors border-l border-sky-300/20 ${
                      telemetry.fleetOps?.escortBehavior === 'hold_distance'
                        ? 'bg-sky-400/24 text-sky-50'
                        : 'text-sky-200/70 hover:text-white'
                    }`}
                  >
                    Distance
                  </button>
                </div>
                <input
                  type="range"
                  min={80}
                  max={1200}
                  step={20}
                  value={telemetry.fleetOps?.escortDistanceM ?? 320}
                  onChange={(e) => onSetEscortDistance(Number(e.target.value))}
                  aria-label="Distance d'escorte"
                  className="h-1 w-24 accent-sky-300 cursor-pointer"
                />
                <span className="font-telemetry text-[10.5px] text-sky-100 tabular-nums w-12 text-right">
                  {telemetry.fleetOps?.escortDistanceM ?? 320} m
                </span>
              </div>
            )}

          {/* Weightless Holographic Ship Vitals & Armament Telemetry */}
          {combat && (
            <div className="flight-vitals hud-holo flex flex-col gap-2 rounded-[3px] px-4 py-2">
              <div className="flex items-center gap-4">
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
              </div>

              {/* Compact Weapon Selector + War Robots Cible + Auto-Pursuit Row */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/14 pt-1.5">
                <div className="flex items-center gap-1" role="group" aria-label="Sélection d'arme">
                  {DESKTOP_WEAPONS.map((w) => {
                    const isActive = (combat.activeWeapon ?? 'laser') === w.id;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        aria-pressed={isActive}
                        {...tapProps(() => onSelectWeapon(w.id))}
                        className={`flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                          isActive ? w.activeCls : w.idleCls
                        }`}
                      >
                        <span>{w.label}</span>
                        <span className="font-telemetry text-[9px] opacity-70">{w.keyLabel}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={(combat.enemyLockIndex ?? 0) > 0}
                    {...tapProps(onCycleEnemyTarget)}
                    title="Verrouiller / changer de cible ennemie (Tab en combat)"
                    className={`flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                      (combat.enemyLockIndex ?? 0) > 0 && (combat.enemyTargetCount ?? 0) > 0
                        ? 'border-rose-300/90 bg-rose-500/24 text-rose-50'
                        : (combat.enemyTargetCount ?? 0) > 0 || hasHostiles
                          ? 'border-amber-300/65 bg-amber-400/14 text-amber-100 hover:border-rose-300/75'
                          : 'border-sky-300/24 text-sky-200/70 hover:border-sky-300/50 hover:text-sky-100'
                    }`}
                  >
                    <Focus className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      {(combat.enemyLockIndex ?? 0) > 0 && (combat.enemyTargetCount ?? 0) > 0
                        ? `Cible ${combat.enemyLockIndex}/${combat.enemyTargetCount}`
                        : (combat.enemyTargetCount ?? 0) > 0
                          ? `Cible (${combat.enemyTargetCount})`
                          : 'Cible'}
                    </span>
                  </button>

                  {(combat.fighterBayCapacity ?? 0) > 0 && onToggleCarrierFighters && (
                    <button
                      type="button"
                      {...tapProps(onToggleCarrierFighters)}
                      aria-pressed={(combat.deployedFighterCount ?? 0) > 0 && !combat.fightersRecalling}
                      title="Déployer ou rappeler les chasseurs embarqués"
                      className={`flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        (combat.deployedFighterCount ?? 0) > 0
                          ? combat.fightersRecalling
                            ? 'border-amber-300/80 bg-amber-400/18 text-amber-100'
                            : 'border-cyan-300/85 bg-cyan-400/22 text-cyan-50 shadow-[inset_0_0_10px_rgba(34,211,238,0.24)]'
                          : 'border-sky-300/35 bg-sky-500/10 text-sky-100 hover:border-cyan-300/70'
                      }`}
                    >
                      <Plane className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>
                        {(combat.deployedFighterCount ?? 0) > 0
                          ? combat.fightersRecalling
                            ? `Rappel ${combat.deployedFighterCount}/${combat.fighterBayCapacity}`
                            : `Rappeler ${combat.deployedFighterCount}/${combat.fighterBayCapacity}`
                          : `Chasseurs ${combat.dockedFighterCount ?? combat.fighterBayCapacity}/${combat.fighterBayCapacity}`}
                      </span>
                    </button>
                  )}

                  {(hasHostiles || combat.autoPursuitActive) && (
                    <button
                      type="button"
                      {...tapProps(onToggleAutoPursuit)}
                      aria-pressed={combat.autoPursuitActive}
                      title="Poursuite automatique de la cible (touche P)"
                      className={`flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        combat.autoPursuitActive
                          ? 'border-sky-300/80 bg-sky-400/22 text-white shadow-[inset_0_0_12px_rgba(56,189,248,0.28)]'
                          : 'border-rose-400/50 bg-rose-500/12 text-rose-200 hover:border-sky-300/60 hover:text-sky-100'
                      }`}
                    >
                      <Target className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Poursuite (P)</span>
                    </button>
                  )}

                  {combat.inCombat && !combat.fleeActive && onRequestFlee && (
                    <button
                      type="button"
                      {...tapProps(onRequestFlee)}
                      aria-pressed={Boolean(combat.fleeConfirmOpen)}
                      title="Quitter le combat (~60 s, perte estimée affichée avant confirmation)"
                      className={`flex h-6 items-center gap-1 rounded-[2px] border px-2 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        combat.fleeConfirmOpen
                          ? 'border-amber-300/90 bg-amber-500/24 text-amber-50'
                          : 'border-amber-300/55 bg-amber-500/12 text-amber-100 hover:border-amber-300/85 hover:bg-amber-500/20'
                      }`}
                    >
                      <LogOut className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>Fuir</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Prompt 14 — Power Allocation + Charge Laser */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/12 pt-1">
                {combat.powerAllocation && onSetPowerAllocation && (
                  <div className="flex items-center gap-1.5" role="group" aria-label="Répartition de l'énergie">
                    <span className="text-[9.5px] uppercase tracking-[0.14em] text-sky-300/65">Énergie</span>
                    <span className="font-telemetry text-[9.5px] tabular-nums text-rose-200/90">
                      A {combat.powerAllocation.weapons}%
                    </span>
                    <span className="font-telemetry text-[9.5px] tabular-nums text-sky-200/90">
                      B {combat.powerAllocation.shields}%
                    </span>
                    <span className="font-telemetry text-[9.5px] tabular-nums text-emerald-200/90">
                      M {combat.powerAllocation.engines}%
                    </span>
                    <div className="ml-0.5 flex items-center gap-1">
                      {POWER_PRESETS.map((preset) => {
                        const isMatch =
                          combat.powerAllocation?.weapons === preset.allocation.weapons &&
                          combat.powerAllocation?.shields === preset.allocation.shields &&
                          combat.powerAllocation?.engines === preset.allocation.engines;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            title={preset.label}
                            onClick={() => onSetPowerAllocation(preset.allocation)}
                            className={`h-5 rounded-[2px] border px-1.5 text-[9.5px] font-medium transition-colors ${
                              isMatch
                                ? 'border-cyan-300/85 bg-cyan-400/20 text-cyan-50'
                                : 'border-sky-300/22 bg-slate-950/50 text-sky-200/75 hover:border-sky-300/55 hover:text-white'
                            }`}
                          >
                            {preset.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {onSetChargeLaserHold && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSetChargeLaserHold(true);
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      onSetChargeLaserHold(false);
                    }}
                    onPointerLeave={() => onSetChargeLaserHold(false)}
                    onPointerCancel={() => onSetChargeLaserHold(false)}
                    disabled={combat.overheated || (combat.chargeLaserCooldownSec ?? 0) > 0}
                    title="Maintenir pour charger le laser lourd (surchauffe élevée)"
                    className={`flex h-5 items-center gap-1.5 rounded-[2px] border px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap disabled:opacity-45 ${
                      combat.chargeLaserActive
                        ? 'border-amber-300 bg-amber-400/30 text-amber-50'
                        : 'border-amber-300/45 bg-amber-500/12 text-amber-100 hover:border-amber-300/80'
                    }`}
                  >
                    <span>
                      {combat.chargeLaserActive
                        ? `Charge ${combat.chargeLaserPct ?? 0}%`
                        : (combat.chargeLaserCooldownSec ?? 0) > 0
                          ? `Recharge ${combat.chargeLaserCooldownSec?.toFixed(1)}s`
                          : 'Laser charge [4]'}
                    </span>
                  </button>
                )}

                {(combat.turretInterceptsCount ?? 0) > 0 && (
                  <span className="font-telemetry text-[9.5px] tabular-nums text-amber-200/85">
                    Interceptions : {combat.turretInterceptsCount}
                  </span>
                )}
              </div>

              {/* Prompt 13 — Cruiser Hangar Corvettes & Squadron Orders */}
              {(combat.fighterBayCapacity ?? 0) > 0 && (onLaunchHangarCorvettes || onSetHangarOrder) && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/12 pt-1">
                  <div className="flex items-center gap-1.5 text-[9.5px] text-sky-200/80">
                    <span className="uppercase tracking-[0.14em] text-sky-300/65">Hangar</span>
                    <span className="font-telemetry tabular-nums text-cyan-200">
                      Chass. {combat.hangarFightersOut ?? 0}/{combat.hangarMaxFighters ?? 0}
                    </span>
                    <span className="font-telemetry tabular-nums text-amber-200">
                      Corv. {combat.hangarCorvettesOut ?? 0}/{combat.hangarMaxCorvettes ?? 0}
                    </span>
                    {onLaunchHangarCorvettes && (
                      <button
                        type="button"
                        disabled={!combat.hangarCanLaunch || (combat.hangarMaxCorvettes ?? 0) <= 0}
                        onClick={onLaunchHangarCorvettes}
                        title={combat.hangarTierLabel ?? 'Lancer des corvettes'}
                        className="ml-0.5 h-5 rounded-[2px] border border-amber-300/45 bg-amber-500/12 px-1.5 text-[9.5px] font-medium text-amber-100 hover:border-amber-300/80 disabled:opacity-40"
                      >
                        Lancer corvettes
                      </button>
                    )}
                  </div>
                  {onSetHangarOrder && (
                    <div className="flex items-center gap-1" role="group" aria-label="Ordres de l'escorte du hangar">
                      {HANGAR_ORDERS.map((ord) => {
                        const active = combat.hangarOrder === ord.id;
                        return (
                          <button
                            key={ord.id}
                            type="button"
                            onClick={() => onSetHangarOrder(ord.id)}
                            title={ord.label}
                            className={`h-5 rounded-[2px] border px-1.5 text-[9.5px] font-medium transition-colors ${
                              active
                                ? 'border-emerald-300/85 bg-emerald-500/22 text-emerald-50'
                                : 'border-sky-300/22 bg-slate-950/50 text-sky-200/75 hover:border-sky-300/55 hover:text-white'
                            }`}
                          >
                            {ord.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Minimalist Holographic Command Rail (simplified per mode: exploration / corvette / cruiser) */}
          <nav
            aria-label="Commandes principales"
            className="hud-holo flex flex-wrap items-center justify-center gap-0.5 rounded-[3px] p-1"
          >
            <span
              title={uiModeMeta.shortDesc}
              className={`mr-0.5 flex h-7 items-center rounded-[2px] border px-2 text-[10px] font-semibold uppercase tracking-[0.12em] whitespace-nowrap ${uiModeMeta.accentClass}`}
            >
              {uiModeMeta.label}
            </span>
            <button
              type="button"
              onClick={onOpenMap}
              className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200 transition-colors whitespace-nowrap"
            >
              <MapIcon className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span>Carte</span>
              <span className="font-telemetry text-[9.5px] text-sky-300/50">M</span>
            </button>
            {(showAllControls || uiModeMeta.showWorkshop) && (
              <>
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
              </>
            )}
            <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
            <button
              type="button"
              onClick={onOpenFleet}
              className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200 transition-colors whitespace-nowrap"
            >
              <Users className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
              <span>Flotte</span>
              <span className="font-telemetry text-[9.5px] text-sky-300/50">L</span>
            </button>
            {(showAllControls || uiModeMeta.showSystems) && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onOpenSystems}
                  className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                    combat?.disabledCruiser
                      ? 'bg-amber-500/18 text-amber-200 hover:bg-amber-500/28'
                      : combat?.subsystems &&
                          Object.values(combat.subsystems).some((v) => v <= 75)
                        ? 'bg-rose-500/14 text-rose-100 hover:bg-rose-500/24'
                        : 'text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200'
                  }`}
                >
                  <Cpu
                    className={`h-3.5 w-3.5 ${
                      combat?.disabledCruiser
                        ? 'text-amber-300'
                        : combat?.subsystems &&
                            Object.values(combat.subsystems).some((v) => v <= 75)
                          ? 'text-rose-300'
                          : 'text-sky-300'
                    }`}
                    aria-hidden="true"
                  />
                  <span>Systèmes</span>
                  <span className="font-telemetry text-[9.5px] text-sky-300/50">O</span>
                </button>
              </>
            )}
            {(showAllControls || uiModeMeta.showRepairBay || repairQueueCount > 0) && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onOpenRepairBay}
                  className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                    repairQueueCount > 0
                      ? 'bg-amber-500/14 text-amber-100 hover:bg-amber-500/24'
                      : 'text-sky-100/90 hover:bg-amber-400/12 hover:text-amber-200'
                  }`}
                >
                  <Hammer
                    className={`h-3.5 w-3.5 ${repairQueueCount > 0 ? 'text-amber-300' : 'text-sky-300'}`}
                    aria-hidden="true"
                  />
                  <span>Réparations</span>
                  {repairQueueCount > 0 ? (
                    <span className="font-telemetry text-[10px] text-amber-200 tabular-nums">
                      {repairQueueCount}
                    </span>
                  ) : (
                    <span className="font-telemetry text-[9.5px] text-sky-300/50">I</span>
                  )}
                </button>
              </>
            )}
            {onOpenEconomy && (showAllControls || uiModeMeta.showMarket) && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onOpenEconomy}
                  className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-emerald-400/12 hover:text-emerald-200 transition-colors whitespace-nowrap"
                >
                  <Store className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                  <span>Marché</span>
                </button>
              </>
            )}
            {onQuickSwitchShip && (showAllControls || uiModeMeta.showQuickSwitch) && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  disabled={!canQuickSwitch || Boolean(telemetry.fleetOps?.transferActive)}
                  onClick={onQuickSwitchShip}
                  className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                    canQuickSwitch && !telemetry.fleetOps?.transferActive
                      ? 'text-emerald-100/95 hover:bg-emerald-400/12 hover:text-emerald-200'
                      : 'text-sky-200/35 cursor-not-allowed'
                  }`}
                >
                  <Rocket className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                  <span>Changer</span>
                  <span className="font-telemetry text-[9.5px] text-sky-300/50">Y</span>
                </button>
              </>
            )}
            {onToggleCruiserCall &&
              (showAllControls ||
                uiModeMeta.showCruiserCall ||
                telemetry.fleetOps?.cruiserCallPhase === 'charging') && (
                <>
                  <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                  <button
                    type="button"
                    onClick={onToggleCruiserCall}
                    className={`flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      telemetry.fleetOps?.cruiserCallPhase === 'charging'
                        ? 'bg-sky-500/20 text-sky-100 hover:bg-rose-500/20 hover:text-rose-100'
                        : 'text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200'
                    }`}
                  >
                    <Radio
                      className={`h-3.5 w-3.5 ${
                        telemetry.fleetOps?.cruiserCallPhase === 'charging'
                          ? 'text-amber-300'
                          : 'text-sky-300'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      {telemetry.fleetOps?.cruiserCallPhase === 'charging'
                        ? `Annuler ${Math.ceil(telemetry.fleetOps.cruiserCallRemainingSec)}s`
                        : 'Croiseur'}
                    </span>
                    <span className="font-telemetry text-[9.5px] text-sky-300/50">N</span>
                  </button>
                </>
              )}
            {(showAllControls || uiModeMeta.showHangar) && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onOpenHangar}
                  className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-amber-400/12 hover:text-amber-200 transition-colors whitespace-nowrap"
                >
                  <Wrench className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                  <span>Hangar</span>
                </button>
              </>
            )}
            {showAllControls && (
              <>
                <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
                <button
                  type="button"
                  onClick={onOpenFactionsTest}
                  className="flex h-9 items-center gap-1.5 rounded-[2px] px-3 text-[12px] font-medium text-sky-100/90 hover:bg-sky-400/12 hover:text-sky-200 transition-colors whitespace-nowrap"
                >
                  <Swords className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                  <span>Factions</span>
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
              </>
            )}
            <div className="h-4 w-px bg-sky-300/14" aria-hidden="true" />
            <button
              type="button"
              onClick={() => setShowAllControls((prev) => !prev)}
              className="flex h-9 items-center gap-1 rounded-[2px] px-2.5 text-[11px] font-medium text-sky-200/75 hover:bg-sky-400/12 hover:text-sky-50 transition-colors whitespace-nowrap"
              title="Afficher ou réduire les boutons secondaires"
            >
              <span>{showAllControls ? 'Essentiel' : 'Tout'}</span>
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

      {/* ================= SHORT DISMISSIBLE TUTORIAL CARD (Prompt 21) ================= */}
      {!hudHidden && guideOpen && (
        <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-[#02050B]/75 p-4">
        <aside
          role="dialog"
          aria-modal="true"
          className="modal-shell astraea-scroll max-h-full w-full max-w-sm overflow-y-auto rounded-md border border-sky-300/35 bg-[#040B16] p-4 text-sky-100"
          aria-label="Guide rapide"
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-telemetry text-[10px] uppercase tracking-[0.14em] text-sky-300/80">
                Guide {tutorialStepIdx + 1}/{SHORT_TUTORIAL_STEPS.length} · Mode {uiModeMeta.label}
              </div>
              <div className="mt-0.5 text-[13px] font-semibold text-sky-50">{tutorialStep.title}</div>
            </div>
            <button
              type="button"
              onClick={dismissTutorial}
              aria-label="Fermer le guide"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[2px] text-sky-200/70 hover:bg-sky-400/15 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-sky-100/80">{tutorialStep.body}</p>
          <div className="mt-2 rounded-[2px] border border-sky-300/18 bg-sky-400/8 px-2 py-1 font-telemetry text-[10px] text-sky-200/90">
            {tutorialStep.inputs}
          </div>
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={dismissTutorial}
              className="text-[11px] text-sky-200/65 hover:text-sky-50"
            >
              Passer
            </button>
            <div className="flex items-center gap-1.5">
              {tutorialStepIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setTutorialStepIdx((idx) => Math.max(0, idx - 1))}
                  className="rounded-[2px] border border-sky-300/30 px-2 py-1 text-[11px] text-sky-100 hover:bg-sky-400/15"
                >
                  Préc.
                </button>
              )}
              {tutorialStepIdx < SHORT_TUTORIAL_STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setTutorialStepIdx((idx) => Math.min(SHORT_TUTORIAL_STEPS.length - 1, idx + 1))
                  }
                  className="rounded-[2px] border border-sky-300/55 bg-sky-400/20 px-2.5 py-1 text-[11px] font-medium text-sky-50 hover:bg-sky-400/30"
                >
                  Suivant
                </button>
              ) : (
                <button
                  type="button"
                  onClick={dismissTutorial}
                  className="rounded-[2px] border border-emerald-300/60 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-medium text-emerald-50 hover:bg-emerald-500/30"
                >
                  Terminer
                </button>
              )}
            </div>
          </div>
        </aside>
        </div>
      )}

      {/* ================= QUICK CONTROLS REFERENCE POPOVER ================= */}
      {helpOpen && !hudHidden && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#02050B]/68 p-4"
          onClick={() => setHelpOpen(false)}
        >
          <div
            className="modal-shell astraea-scroll max-h-full overflow-y-auto w-full max-w-xl rounded-[4px] p-5 text-sky-100"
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
                  <span className="text-sky-100/80">Arme principale</span>
                  <KeyCap>1 / 2 / 3</KeyCap>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Tir principal</span>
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
                  <span className="text-sky-100/80">Carte / Atelier / Flotte / Systèmes / Rép.</span>
                  <span className="flex gap-1">
                    <KeyCap>M</KeyCap>
                    <KeyCap>K</KeyCap>
                    <KeyCap>L</KeyCap>
                    <KeyCap>O</KeyCap>
                    <KeyCap>I</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Changer de vaisseau / Croiseur</span>
                  <span className="flex gap-1">
                    <KeyCap>Y</KeyCap>
                    <KeyCap>N</KeyCap>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-100/80">Mode cinéma</span>
                  <KeyCap>H</KeyCap>
                </div>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/18 pt-3 text-[11px] text-sky-200/80">
              <div className="flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
                <span>Mobile / Tactile : joystick de vol à gauche, tir et missiles à droite, actions en haut.</span>
              </div>
              <button
                type="button"
                onClick={replayTutorial}
                className="rounded-[2px] border border-sky-300/40 bg-sky-400/12 px-2.5 py-1 text-[11px] font-medium text-sky-100 hover:bg-sky-400/22"
              >
                Revoir le guide
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= SEPARATED OPTIONS & DESTINATIONS CONSOLE ================= */}
      {menuOpen && !hudHidden && (
        <div
          className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#02050B]/70"
          style={{
            paddingTop: 'var(--hud-edge-t)',
            paddingRight: 'var(--hud-edge-r)',
            paddingBottom: 'var(--hud-edge-b)',
            paddingLeft: 'var(--hud-edge-l)',
          }}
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
                {...tapProps(() => setMenuOpen(false))}
                className="flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 hover:border-sky-300/50 hover:bg-sky-400/10 hover:text-white transition-colors"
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
                {...tapProps(() => setMenuTab('options'))}
                className={`flex min-h-[42px] touch-manipulation items-center justify-center gap-2 text-xs font-medium transition-colors ${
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
                {...tapProps(() => setMenuTab('destinations'))}
                className={`flex min-h-[42px] touch-manipulation items-center justify-center gap-2 text-xs font-medium transition-colors ${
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
                <button type="button" onClick={()=>{setMenuOpen(false);onBoard();}}
                  disabled={!!telemetry.webXr?.active || !!telemetry.fleetOps?.transferActive}
                  className="mb-4 flex min-h-11 w-full items-center justify-between gap-3 rounded-sm border border-sky-300/35 bg-sky-400/10 px-4 py-2 text-left text-xs text-sky-50 disabled:opacity-50">
                  <span>{boardLabel}</span><kbd className="rounded border border-sky-100/35 px-1.5">5</kbd>
                </button>
                <p className="mb-2 flex justify-between text-[11px] uppercase tracking-widest text-sky-200/75">
                  <span>Les voix du Silence</span><span>Vol actif · {Math.floor(activeClock.current/60)} min</span>
                </p>
                <CampaignBoard key={campaign.index} campaign={campaign} onMission={onMission} close={()=>setMenuOpen(false)}/>
                <button type="button" {...tapProps(replayTutorial)}
                  className="mb-3 flex min-h-10 w-full items-center justify-center gap-2 rounded border border-sky-300/30 bg-sky-400/10 text-xs text-sky-100">
                  <HelpCircle size={15} /> Guide de pilotage
                </button>
                <Bridge flight={telemetry} inset/>
                {/* Section 1: Flight Systems */}
                <div className="mb-4">
                  <div className="mb-2.5 font-display text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-300/85">
                    Systèmes de vol
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      {...tapProps(() => onSetSpeedMode(speedMode === 'fast' ? 'slow' : 'fast'))}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        speedMode === 'fast'
                          ? 'border-sky-300/65 bg-sky-400/16 text-sky-100 shadow-[inset_0_0_16px_rgba(56,189,248,0.16)]'
                          : 'border-emerald-300/55 bg-emerald-400/12 text-emerald-100'
                      }`}
                    >
                      {speedMode === 'fast' ? (
                        <Rocket className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      ) : (
                        <Gauge className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                      )}
                      <span>{speedMode === 'fast' ? 'Mode Rapide' : 'Mode Lent (≤1 km/s)'}</span>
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
                      onClick={() => {
                        setMenuOpen(false);
                        onEnterPhotoMode();
                      }}
                      className="holo-card flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium text-sky-100/85 hover:text-white transition-colors whitespace-nowrap"
                    >
                      <Aperture className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Mode photo</span>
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
                      aria-pressed={!telemetry.audioEnabled}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        telemetry.audioEnabled
                          ? 'border-sky-300/55 bg-sky-400/12 text-sky-100'
                          : 'holo-card text-sky-100/75 hover:text-white'
                      }`}
                    >
                      {telemetry.audioEnabled ? (
                        <Volume2 className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      ) : (
                        <VolumeX className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
                      )}
                      <span>{telemetry.audioEnabled ? 'Son actif' : 'Muet'}</span>
                    </button>
                  </div>

                  {/* Audio mixer: Music slider, SFX slider, and quick Mute */}
                  <div className="mt-3.5 rounded-[2px] border border-sky-300/20 bg-sky-950/28 p-2.5">
                    <div className="mb-2.5 flex items-center justify-between gap-2">
                      <span className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                        Audio
                      </span>
                      <button
                        type="button"
                        onClick={onToggleAudio}
                        aria-pressed={!telemetry.audioEnabled}
                        className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2 py-1 text-[11px] font-medium transition-colors ${
                          telemetry.audioEnabled
                            ? 'border-sky-300/45 bg-sky-400/14 text-sky-100 hover:bg-sky-400/22'
                            : 'border-rose-400/50 bg-rose-500/18 text-rose-100 hover:bg-rose-500/28'
                        }`}
                      >
                        {telemetry.audioEnabled ? (
                          <Volume2 className="h-3 w-3 text-sky-300" aria-hidden="true" />
                        ) : (
                          <VolumeX className="h-3 w-3 text-rose-300" aria-hidden="true" />
                        )}
                        <span>{telemetry.audioEnabled ? 'Couper' : 'Muet'}</span>
                      </button>
                    </div>
                    <div className="space-y-2.5">
                      <label className="block">
                        <div className="mb-1 flex items-center justify-between text-[11px] text-sky-100/85">
                          <span>Musique</span>
                          <span className="font-telemetry text-sky-200/80">
                            {telemetry.audioEnabled
                              ? `${Math.round((telemetry.musicVolume ?? 0.45) * 100)}%`
                              : 'Muet'}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={Math.round((telemetry.musicVolume ?? 0.45) * 100)}
                          onChange={(e) => onChangeMusicVolume(Number(e.target.value) / 100)}
                          aria-label="Volume de la musique"
                          className="h-2 w-full cursor-pointer accent-sky-400"
                        />
                      </label>
                      <label className="block">
                        <div className="mb-1 flex items-center justify-between text-[11px] text-sky-100/85">
                          <span>Effets</span>
                          <span className="font-telemetry text-sky-200/80">
                            {telemetry.audioEnabled
                              ? `${Math.round((telemetry.sfxVolume ?? 0.72) * 100)}%`
                              : 'Muet'}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={1}
                          value={Math.round((telemetry.sfxVolume ?? 0.72) * 100)}
                          onChange={(e) => onChangeSfxVolume(Number(e.target.value) / 100)}
                          aria-label="Volume des effets"
                          className="h-2 w-full cursor-pointer accent-sky-400"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Quality tier selector */}
                  <div className="mt-3.5 rounded-[2px] border border-sky-300/20 bg-sky-950/28 p-2.5">
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <span className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                        Qualité visuelle
                      </span>
                      <span className="text-[11px] text-sky-200/60">
                        {(telemetry.qualityMode ?? 'auto') === 'high'
                          ? 'Détails renforcés'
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
                    {telemetry.perf && (
                      <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-sky-300/14 pt-2 font-telemetry text-[10.5px] text-sky-100/80">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sky-200/55">Cadence</span>
                          <span className="text-sky-100">
                            {telemetry.perf.paused
                              ? `Pause · max ${telemetry.perf.targetFps}`
                              : `${telemetry.perf.fps}/${telemetry.perf.targetFps} img/s`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sky-200/55">Image</span>
                          <span className="text-sky-100">
                            {telemetry.perf.paused ? '—' : `${telemetry.perf.frameMs.toFixed(1)} ms`}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sky-200/55">Coût max</span>
                          <span className="text-amber-200">{telemetry.perf.topCost}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sky-200/55">Scène</span>
                          <span className="text-sky-100">
                            {telemetry.perf.drawCalls} appels ·{' '}
                            {telemetry.perf.triangles >= 1000
                              ? `${Math.round(telemetry.perf.triangles / 1000)}k`
                              : telemetry.perf.triangles}{' '}
                            tri
                          </span>
                        </div>
                        <div className="col-span-2 flex items-center justify-between gap-2 text-[9.5px] text-sky-200/55 pt-0.5">
                          <span>Rendu {telemetry.perf.renderMs.toFixed(1)}ms</span>
                          <span>Planètes {telemetry.perf.planetsMs.toFixed(1)}ms</span>
                          <span>Combat {telemetry.perf.combatMs.toFixed(1)}ms</span>
                          <span>Phys. {telemetry.perf.physicsMs.toFixed(1)}ms</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* WebXR seated cockpit & anti-motion-sickness comfort options */}
                  {onToggleWebXr && (
                    <div className="mt-3.5 rounded-[2px] border border-sky-300/20 bg-sky-950/28 p-2.5">
                      {(() => {
                        const xr = telemetry.webXr;
                        const comfort = xr?.comfort ?? DEFAULT_VR_COMFORT_SETTINGS;
                        const xrSupported = Boolean(xr?.supported);
                        const xrActive = Boolean(xr?.active);
                        return (
                          <>
                            <div className="mb-2 flex items-baseline justify-between gap-2">
                              <span className="font-display text-[11px] font-semibold tracking-[0.12em] uppercase text-sky-300/85">
                                Réalité virtuelle (WebXR)
                              </span>
                              <span
                                className={`text-[11px] ${
                                  xrActive
                                    ? 'text-emerald-300'
                                    : xrSupported
                                      ? 'text-sky-200/75'
                                      : 'text-sky-200/50'
                                }`}
                              >
                                {xr?.statusLabel ?? 'Vérification…'}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                disabled={!xrSupported && !xrActive}
                                onClick={onToggleWebXr}
                                className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-[2px] border px-2 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
                                  xrActive
                                    ? 'border-emerald-300/70 bg-emerald-400/20 text-emerald-50'
                                    : 'border-sky-300/45 bg-sky-400/12 text-sky-100 hover:bg-sky-400/22'
                                }`}
                              >
                                <Eye className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                                <span>{xrActive ? 'Quitter la VR' : 'Cockpit VR'}</span>
                              </button>

                              <button
                                type="button"
                                disabled={!xrActive}
                                onClick={() => onRecenterWebXr?.()}
                                className="holo-card flex min-h-[38px] items-center justify-center gap-1.5 rounded-[2px] px-2 text-xs font-medium text-sky-100/85 hover:text-white disabled:opacity-40 whitespace-nowrap"
                              >
                                <RotateCcw className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                                <span>Recentrer siège</span>
                              </button>
                            </div>

                            {onUpdateVrComfort && (
                              <div className="mt-2.5 space-y-2 border-t border-sky-300/14 pt-2">
                                <div className="flex items-center justify-between gap-2 text-[11px] text-sky-100/85">
                                  <span>Vignette anti-cinétose</span>
                                  <div className="grid grid-cols-3 gap-1" role="group" aria-label="Vignette VR">
                                    {(
                                      [
                                        { id: 'off', label: 'Aucune' },
                                        { id: 'light', label: 'Légère' },
                                        { id: 'strong', label: 'Forte' },
                                      ] as const
                                    ).map((v) => {
                                      const sel = comfort.vignetteLevel === v.id;
                                      return (
                                        <button
                                          key={v.id}
                                          type="button"
                                          aria-pressed={sel}
                                          onClick={() => onUpdateVrComfort({ vignetteLevel: v.id })}
                                          className={`rounded-[2px] border px-2 py-1 text-[10.5px] font-medium transition-colors ${
                                            sel
                                              ? 'border-sky-300/70 bg-sky-400/22 text-sky-50'
                                              : 'border-sky-300/18 bg-sky-950/35 text-sky-200/70 hover:text-white'
                                          }`}
                                        >
                                          {v.label}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 gap-1.5">
                                  {(
                                    [
                                      {
                                        key: 'horizonLock',
                                        label: 'Horizon stabilisé',
                                        val: comfort.horizonLock,
                                      },
                                      {
                                        key: 'snapTurn',
                                        label: 'Rotation 30°',
                                        val: comfort.snapTurn,
                                      },
                                      {
                                        key: 'cockpitFrame',
                                        label: 'Cadre cockpit',
                                        val: comfort.cockpitFrame,
                                      },
                                      {
                                        key: 'reduceMotionFx',
                                        label: 'Sans secousses',
                                        val: comfort.reduceMotionFx,
                                      },
                                    ] as const
                                  ).map((item) => (
                                    <button
                                      key={item.key}
                                      type="button"
                                      aria-pressed={item.val}
                                      onClick={() => onUpdateVrComfort({ [item.key]: !item.val })}
                                      className={`flex min-h-[34px] items-center justify-between gap-1.5 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
                                        item.val
                                          ? 'border-sky-300/60 bg-sky-400/16 text-sky-50'
                                          : 'border-sky-300/18 bg-sky-950/30 text-sky-200/65 hover:text-white'
                                      }`}
                                    >
                                      <span className="truncate">{item.label}</span>
                                      <span className="font-telemetry text-[10px] text-sky-200/80">
                                        {item.val ? 'ON' : 'OFF'}
                                      </span>
                                    </button>
                                  ))}
                                </div>

                                <p className="text-[10px] leading-snug text-sky-200/55">
                                  Stick gauche pour voler, droit pour viser. Maintiens le stick droit enfoncé pour les manœuvres fines à 35 m/s maximum.
                                  <br/>X pour monter, clic du stick gauche pour descendre, Y pour recentrer le siège.
                                  <br/>A change de cible, B change d’arme. Gâchette gauche pour accélérer, droite pour tirer. Poignée gauche pour freiner, droite pour lancer un missile.
                                  <br/>Saisis un manche avec la poignée ou pointe une touche avec la manette et appuie sur la gâchette. Les écrans latéraux changent de page.
                                  <br/>À gauche, frein, boost et poursuite. À droite, missile, transfert vers un croiseur de ta flotte et accès aux ponts des vaisseaux capitaux.
                                  <br/>Sur les ponts, avance au stick gauche dans la direction du regard et tourne au stick droit. Ascenseur au fond derrière toi (A). B te ramène aux commandes. Le combat continue.
                                </p>
                                {!xrActive && <CockpitPreview telemetry={telemetry} capital={!!aboardCapital} />}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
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
                        onOpenFleet();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-sky-300/45 bg-sky-400/12 px-3 text-xs font-medium text-sky-50 hover:bg-sky-400/22 transition-colors whitespace-nowrap"
                    >
                      <Users className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Flotte</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenSystems();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-sky-300/45 bg-sky-400/12 px-3 text-xs font-medium text-sky-50 hover:bg-sky-400/22 transition-colors whitespace-nowrap"
                    >
                      <Cpu className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Systèmes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenRepairBay();
                        setMenuOpen(false);
                      }}
                      className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        repairQueueCount > 0
                          ? 'border-amber-300/55 bg-amber-500/16 text-amber-100 hover:bg-amber-500/26'
                          : 'border-sky-300/45 bg-sky-400/12 text-sky-50 hover:bg-sky-400/22'
                      }`}
                    >
                      <Hammer
                        className={`h-3.5 w-3.5 shrink-0 ${repairQueueCount > 0 ? 'text-amber-300' : 'text-sky-300'}`}
                        aria-hidden="true"
                      />
                      <span>
                        {repairQueueCount > 0 ? `Réparations (${repairQueueCount})` : 'Réparations'}
                      </span>
                    </button>

                    {onOpenEconomy && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenEconomy();
                          setMenuOpen(false);
                        }}
                        className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-emerald-300/45 bg-emerald-400/12 px-3 text-xs font-medium text-emerald-50 hover:bg-emerald-400/22 transition-colors whitespace-nowrap"
                      >
                        <Store className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                        <span>Marché</span>
                      </button>
                    )}

                    {onQuickSwitchShip && (
                      <button
                        type="button"
                        disabled={!canQuickSwitch}
                        onClick={() => {
                          onQuickSwitchShip();
                          setMenuOpen(false);
                        }}
                        className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-emerald-300/45 bg-emerald-400/12 px-3 text-xs font-medium text-emerald-50 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Rocket className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
                        <span>Changer</span>
                      </button>
                    )}

                    {onToggleCruiserCall && (
                      <button
                        type="button"
                        onClick={() => {
                          onToggleCruiserCall();
                          setMenuOpen(false);
                        }}
                        className={`flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border px-3 text-xs font-medium whitespace-nowrap ${
                          telemetry.fleetOps?.cruiserCallPhase === 'charging'
                            ? 'border-amber-300/55 bg-amber-500/16 text-amber-100'
                            : 'border-sky-300/45 bg-sky-400/12 text-sky-50'
                        }`}
                      >
                        <Radio className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                        <span>
                          {telemetry.fleetOps?.cruiserCallPhase === 'charging'
                            ? `Annuler (${Math.ceil(telemetry.fleetOps.cruiserCallRemainingSec)}s)`
                            : 'Croiseur'}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onOpenFactionsTest();
                        setMenuOpen(false);
                      }}
                      className="flex min-h-[42px] items-center justify-center gap-2 rounded-[2px] border border-sky-300/40 bg-sky-400/10 px-3 text-xs font-medium text-sky-100 hover:bg-sky-400/20 transition-colors whitespace-nowrap"
                    >
                      <Swords className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                      <span>Factions</span>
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
      {zenMode && !photoMode && !aboard && (
        <button
          type="button"
          {...tapProps(onToggleZen)}
          className="hud-holo pointer-events-auto absolute bottom-4 right-5 flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-[3px] px-3.5 text-xs font-medium text-sky-200/85 opacity-55 hover:opacity-100 transition-opacity"
        >
          <span>Afficher le HUD (H)</span>
        </button>
      )}
    </div>
  );
}

export const FlightHud = memo(FlightHudInner);
