import { DeckControls } from './components/DeckControls';
import type { ShipInterior } from './engine/shipInterior';
import { initialCampaign, recordOrder, recordVictory, setMission, stages, type Campaign } from './engine/campaign';
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Camera, Eye, EyeOff, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CruiserRepairModal } from './components/CruiserRepairModal';
import { EconomyModal } from './components/EconomyModal';
import { FactionTestScreen } from './components/FactionTestScreen';
import { FleetManagementModal } from './components/FleetManagementModal';
import { FlightHud } from './components/FlightHud';
import { MiniRadar } from './components/MiniRadar';
import { MobileFlightControls } from './components/MobileFlightControls';
import { NetworkPanel } from './components/NetworkPanel';
import { ShipStudioModal } from './components/ShipStudioModal';
import { ShipSystemsModal } from './components/ShipSystemsModal';
import { SpaceMapModal } from './components/SpaceMapModal';
import {
  TacticalReticleOverlay,
  type TacticalReticleHandle,
} from './components/TacticalReticleOverlay';
import { WorkshopModal } from './components/WorkshopModal';
import { useViewportMode } from './hooks/useViewportMode';
import { tapProps } from './utils/tap';
import {
  addResourcesWithStorage,
  buyMarketResource,
  checkCombatReserve,
  ensureRescueCorvette,
  extractSectorResources,
  getStorageCapacity,
  refineResource,
  sellMarketResource,
} from './engine/economyConfig';
import { hashString } from './engine/hash';
import { SHIP_CLASSES, type ShipClassId } from './engine/enemyShipGenerator';
import {
  applyEmergencyRepairToShip,
  cancelRepairItem,
  clearRepairQueue,
  enqueueAllShipRepairs,
  enqueueSubsystemRepair,
  moveRepairItem,
  setRepairItemPriority,
  tickRepairQueue,
  type RepairPriority,
} from './engine/repairBay';
import {
  clampEscortDistance,
  distanceToFleetSpacing,
  getQuickSwitchEligibleCount,
  pickNextQuickSwitchShip,
  resolveCallableCruiser,
  type EscortBehavior,
} from './engine/fleetOps';
import {
  cloneSubsystems,
  createFullSubsystems,
  type SubsystemId,
} from './engine/shipSubsystems';
import {
  assignShipCaptain,
  fitsHull,
  buyFleetShip,
  renameFleetShip as renameFleetShipInState,
  selectFlagship,
  sellFleetShip,
  setFleetFormation,
  setShipAssignment,
  setShipRole,
} from './engine/fleetManager';
import {
  addResources,
  applyDeathCargoPenalty,
  awardCaptainXp,
  canAfford,
  canUnlockPlan,
  computeFleetLevel,
  computeShipStats,
  decodeCargoCode,
  decodeUpgradesCode,
  encodeCargoCode,
  encodeUpgradesCode,
  formatLootSummary,
  getActiveFleetShip,
  getFleetSlotUnlockCost,
  getRepairCost,
  MAX_FLEET_SLOTS,
  MAX_UPGRADE_LEVEL,
  shiftEnemyAlert,
  SHIP_BLUEPRINT_PLANS,
  spendResources,
  UPGRADE_DEFS,
  type FleetFormation,
  type FleetShipAssignment,
  type FleetShipRole,
  type FleetSpacing,
  type UpgradeKey,
} from './engine/gameProgression';
import {
  GAME_STATE_STORAGE_KEY,
  loadGameState,
  makeSectorKey,
  recordSectorVisit,
  saveGameState,
  toPlayerProgressionView,
  type GameState,
} from './engine/gameState';
import {
  type CustomShipBlueprint,
  decodeShipCode,
  encodeCloudShipCode,
  encodeShipCode,
  isValidFirestoreShipCode,
  createDefaultBlueprint,
} from './engine/shipBlueprint';
import { productionName } from './engine/fleetDesigns';
import { SpaceEngine } from './engine/spaceEngine';
import type {
  FlightTelemetry,
  QualityMode,
  SpeedMode,
  TouchFlightInput,
  VrComfortSettings,
} from './engine/types';
import { auth, googleProvider, testFirestoreConnection } from './firebase';
import {
  AUTO_SAVE_COOLDOWN_MS,
  getSessionQuotaStats,
  loadPilotProfile,
  loadRecentDiscoveries,
  makeSafeDiscoveryId,
  type PilotProfileData,
  recordSystemDiscovery,
  savePilotProfile,
  type SessionQuotaStats,
  type SystemDiscoveryEntry,
} from './multiplayer/firebaseSync';
import {
  filterSameSectorPilots,
  type RelayStatus,
  type RemotePilot,
  sanitizeCallsign,
  TurboWarpCloudClient,
} from './multiplayer/turbowarpCloud';

const LOCAL_PREFS_KEY = 'astraea_cloud_prefs_v1';

interface LocalCloudPrefs {
  callsign: string;
  colorIndex: number;
  room: number;
  relayEnabled: boolean;
  coopPositionOnly?: boolean;
}

function loadLocalPrefs(): LocalCloudPrefs {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<LocalCloudPrefs>;
      return {
        callsign: sanitizeCallsign(String(p.callsign ?? 'PILOTE')),
        colorIndex: Math.max(0, Math.min(9, Number(p.colorIndex ?? 0) | 0)),
        room: Math.max(0, Math.min(999, Math.trunc(Number(p.room ?? 1)))),
        relayEnabled: Boolean(p.relayEnabled),
        coopPositionOnly: Boolean(p.coopPositionOnly),
      };
    }
  } catch {
    // ignore storage errors
  }
  return { callsign: 'PILOTE', colorIndex: 0, room: 1, relayEnabled: false, coopPositionOnly: false };
}

function saveLocalPrefs(prefs: LocalCloudPrefs): void {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

class CloudErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error('AiSpaceSlop UI Error:', err, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-dvh w-screen items-center justify-center bg-[#04060A] p-6 text-center text-slate-200">
          <div>
            <p className="text-sm font-medium">Une erreur d’affichage est survenue</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3 rounded-md border border-[#38BDF8]/55 bg-[#38BDF8]/18 px-4 py-2 text-xs text-[#BAE6FD]"
            >
              Recharger
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const INITIAL_TELEMETRY: FlightTelemetry = {
  speed: 28,
  speedValue: '28',
  speedUnit: 'm/s',
  throttleLimit: 1,
  mode: 'maneuver',
  flightAssist: true,
  cruiseToggle: false,
  systemName: 'Hélios-01',
  systemStarType: 'Étoile G',
  systemPlanetCount: 7,
  targetId: null,
  targetKind: null,
  targetName: '',
  targetKindLabel: '',
  targetDistance: '',
  targetOnScreen: false,
  targetScreenX: 50,
  targetScreenY: 50,
  targetEdgeX: 50,
  targetEdgeY: 50,
  targetOffscreenAngle: 0,
  canHyperspace: false,
  autoAlignActive: false,
  hyperspacePhase: 'idle',
  hyperspaceFlash: 0,
  progradeOnScreen: false,
  progradeScreenX: 50,
  progradeScreenY: 50,
  coordsCompact: 'G 0·0·0 / S 0·0·0 / ★ 0·0·0',
  localOffset: '16 200 · 0 · 0 km',
  sectorJumpCount: 0,
  originShifts: 0,
  audioEnabled: true,
  musicVolume: 0.45,
  sfxVolume: 0.72,
  cameraMode: 'chase',
  pointerSteer: false,
  gyroEnabled: false,
  activeInput: true,
  backend: 'WebGL2',
  qualityMode: 'auto',
  seedLabel: 'ASTRAEA-001',
  planetName: 'Aurelia IV',
  planetAltitude: '316 km',
  planetInAtmosphere: false,
  inGasGiant: false,
  localGravityG: 0,
  atmoPressureAtm: 0,
  inEclipse: false,
  planetLod: 0,
  planetPatches: 6,
  destinations: [],
};

function detectTouchPrimary(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    window.innerWidth <= 900 ||
    navigator.maxTouchPoints > 0
  );
}

const MODE_TO_CODE: Record<FlightTelemetry['mode'], number> = {
  maneuver: 0,
  cruise: 1,
  brake: 2,
  hyperspace: 3,
};

function AstraeaApp() {
  const viewport = useViewportMode();
  const mountRef = useRef<HTMLDivElement | null>(null);
  const reticleRef = useRef<TacticalReticleHandle | null>(null);
  const engineRef = useRef<SpaceEngine | null>(null);
  const [interior,setInterior]=useState<ShipInterior|null>(null);
  const [mothershipId,setMothershipId]=useState<string|null>(null);
  const [deckNotice,setDeckNotice]=useState('');
  const relayRef = useRef<TurboWarpCloudClient | null>(null);
  const telemetryRef = useRef<FlightTelemetry>(INITIAL_TELEMETRY);
  const lastJumpCountRef = useRef(0);
  const profileExistsRef = useRef(false);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [zenMode, setZenMode] = useState(() => new URLSearchParams(window.location.search).get('cinema') === '1');
  const [photoMode, setPhotoMode] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(1.0);
  const [photoBarHidden, setPhotoBarHidden] = useState(false);
  const [photoSavedFlash, setPhotoSavedFlash] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [hangarOpen, setHangarOpen] = useState(false);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [fleetOpen, setFleetOpen] = useState(false);
  const [systemsOpen, setSystemsOpen] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);
  const [economyOpen, setEconomyOpen] = useState(false);
  const [economyFeedback, setEconomyFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [economyNotice, setEconomyNotice] = useState<string | null>(null);
  const [repairInitialShipId, setRepairInitialShipId] = useState<string | null>(null);
  const [repairFeedback, setRepairFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [fleetFeedback, setFleetFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [escortBehavior, setEscortBehaviorState] = useState<EscortBehavior>(() => {
    try {
      return window.localStorage.getItem('aispaceslop_escort_behavior') === 'hold_distance'
        ? 'hold_distance'
        : 'follow';
    } catch {
      return 'follow';
    }
  });
  const [escortDistanceM, setEscortDistanceState] = useState<number>(() => {
    try {
      const raw = Number(window.localStorage.getItem('aispaceslop_escort_distance'));
      return Number.isFinite(raw) && raw > 0 ? clampEscortDistance(raw) : 320;
    } catch {
      return 320;
    }
  });
  const [factionsTestOpen, setFactionsTestOpen] = useState(false);
  const [hudOverlayOpen, setHudOverlayOpen] = useState(false);
  const [editingShipId, setEditingShipId] = useState<string | null>(null);
  const [pvpEnabled, setPvpEnabled] = useState(false);
  const freshProfile = useRef<boolean | null>(null);
  if (freshProfile.current == null) {
    try { freshProfile.current = !localStorage.getItem(GAME_STATE_STORAGE_KEY); }
    catch { freshProfile.current = false; }
  }
  const [gameState, setGameState] = useState<GameState>(() => ensureRescueCorvette(loadGameState()).state);
  const progression = useMemo(() => toPlayerProgressionView(gameState), [gameState]);
  const manualTouchOverrideRef = useRef<boolean | null>(null);
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(() => detectTouchPrimary());
  const [contextLost, setContextLost] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);

  useEffect(() => {
    if (manualTouchOverrideRef.current !== null) return;
    setTouchControlsVisible(viewport.mode !== 'desktop' || detectTouchPrimary());
  }, [viewport.mode]);

  const activeFleetShip = getActiveFleetShip(gameState.fleet);
  const shipBlueprint = activeFleetShip.blueprint;
  const editingBlueprint =
    (editingShipId ? gameState.fleet.ships.find((s) => s.id === editingShipId)?.blueprint : null) ??
    shipBlueprint;

  // TurboWarp Cloud state (zero Firebase reads/writes)
  const initialPrefs = useRef<LocalCloudPrefs>(loadLocalPrefs());
  const [callsign, setCallsign] = useState(initialPrefs.current.callsign);
  const [colorIndex, setColorIndex] = useState(initialPrefs.current.colorIndex);
  const [room, setRoom] = useState(initialPrefs.current.room);
  const [relayEnabled, setRelayEnabled] = useState(initialPrefs.current.relayEnabled);
  const [coopPositionOnly, setCoopPositionOnly] = useState(Boolean(initialPrefs.current.coopPositionOnly));
  const [relayStatus, setRelayStatus] = useState<RelayStatus>('offline');
  const [relaySlot, setRelaySlot] = useState(-1);
  const [remotePilots, setRemotePilots] = useState<RemotePilot[]>([]);

  // Firebase Auth & quota-safe persistence state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [profile, setProfile] = useState<PilotProfileData | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [discoveries, setDiscoveries] = useState<SystemDiscoveryEntry[]>([]);
  const [discoveriesLoading, setDiscoveriesLoading] = useState(false);
  const [quotaStats, setQuotaStats] = useState<SessionQuotaStats>(() => getSessionQuotaStats());

  const callsignRef = useRef(callsign);
  const colorIndexRef = useRef(colorIndex);
  const codes = useMemo(()=>({ local:encodeShipCode(shipBlueprint), cloud:encodeCloudShipCode(shipBlueprint) }),[shipBlueprint]);
  const shipCodeRef = useRef(codes.local);
  const cloudShipCodeRef = useRef(codes.cloud);
  const gameStateRef = useRef(gameState);
  const pvpEnabledRef = useRef(pvpEnabled);
  const coopPositionOnlyRef = useRef(coopPositionOnly);
  const hangarOpenRef = useRef(hangarOpen);
  callsignRef.current = callsign;
  colorIndexRef.current = colorIndex;
  shipCodeRef.current = codes.local;
  cloudShipCodeRef.current = codes.cloud;
  gameStateRef.current = gameState;
  pvpEnabledRef.current = pvpEnabled;
  coopPositionOnlyRef.current = coopPositionOnly;
  hangarOpenRef.current = hangarOpen;
  telemetryRef.current = telemetry;

  const refreshStats = useCallback(() => {
    setQuotaStats(getSessionQuotaStats());
  }, []);

  const showNotice = useCallback((msg: string) => {
    setSyncMessage(msg);
  }, []);

  // Persist local cloud prefs & unified versioned game state
  useEffect(() => {
    saveLocalPrefs({ callsign, colorIndex, room, relayEnabled, coopPositionOnly });
  }, [callsign, colorIndex, room, relayEnabled, coopPositionOnly]);

  useEffect(() => {
    saveGameState(gameState);
  }, [gameState]);

  // Lock Safari iOS / mobile browser rubber-banding, page scroll, and accidental pinch-zoom
  // while piloting or drawing on canvas. Only explicitly marked scroll regions (.astraea-scroll / .no-scrollbar)
  // and interactive form inputs are allowed to handle native touch gestures.
  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (!target) {
        e.preventDefault();
        return;
      }
      // Never allow canvas touches (3D viewport or 24x24 Hangar drawing grid) to scroll the page
      if (target.tagName === 'CANVAS') {
        e.preventDefault();
        return;
      }
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      ) {
        return;
      }
      // Never suppress taps on standard UI buttons/tabs/links (only lock drag on flight pads & canvases)
      if (!target.closest('[data-flight-pad]')) {
        const interactiveBtn = target.closest('button, [role="button"], [role="tab"], a, label');
        if (interactiveBtn) return;
      }
      const scrollable = target.closest('.astraea-scroll, .no-scrollbar') as HTMLElement | null;
      if (scrollable) {
        const canScrollY = scrollable.scrollHeight > scrollable.clientHeight + 1;
        const canScrollX = scrollable.scrollWidth > scrollable.clientWidth + 1;
        if (canScrollY || canScrollX) return;
      }
      e.preventDefault();
    };
    const onGesture = (e: Event) => {
      e.preventDefault();
    };
    document.addEventListener('touchmove', onTouchMove, { passive: false });
    document.addEventListener('gesturestart', onGesture, { passive: false });
    document.addEventListener('gesturechange', onGesture, { passive: false });
    return () => {
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('gesturestart', onGesture);
      document.removeEventListener('gesturechange', onGesture);
    };
  }, []);

  // Dismiss initial HTML boot splash smoothly only after the 3D WebGL scene has rendered its first frame
  useEffect(() => {
    if (!sceneReady) return;
    const splash = document.getElementById('boot-splash');
    if (!splash) return;
    const counter = document.getElementById('boot-value');
    splash.dataset.goal = '1000';
    if (counter) counter.textContent = '1000';
    const fadeTimer = window.setTimeout(() => splash.classList.add('boot-fade'), 160);
    const removeTimer = window.setTimeout(() => {
      splash.remove();
    }, 580);
    return () => { window.clearTimeout(fadeTimer); window.clearTimeout(removeTimer); };
  }, [sceneReady]);

  // Initialize 3D engine
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const statusEl = document.getElementById('boot-splash-status');
    if (statusEl) {
      statusEl.textContent = 'Génération du système stellaire…';
    }

    let settled = false;
    const markReady = () => {
      if (settled) return;
      settled = true;
      setSceneReady(true);
    };
    const fallbackTimer = window.setTimeout(() => {
      if (settled || engineRef.current !== engine) return;
      const panel = document.getElementById('boot-splash');
      if (panel && panel.dataset.error !== '1') {
        panel.dataset.slow = '1';
        if (statusEl) statusEl.textContent = 'Rendu lent. Tu peux patienter ou relancer en mode Éco.';
      }
    }, 15000);

    const engine = new SpaceEngine(
      container,
      (data) => setTelemetry(data),
      (lost) => setContextLost(lost),
    );
    engine.setFirstFrameHandler(markReady);
    engine.setReticleFrameHandler((frame) => {
      reticleRef.current?.draw(frame);
    });
    engineRef.current = engine;
      engine.requestVrCruiser=()=>vrCruiserRef.current();
    engine.setCombatCallbacks({
      onLootCollected: (gain) => {
        setGameState((prev) => {
          const cap = getStorageCapacity(prev);
          const stored = addResourcesWithStorage(prev.resources, gain, cap);
          return {
            ...prev,
            resources: stored.cargo,
          };
        });
      },
      onEnemyDestroyed: (_kind,arch) => {
        setGameState((prev) => {
          const deployedCaptainIds = prev.fleet.ships
            .filter((s) => s.assignment === 'deployed' && s.captainId)
            .map((s) => s.captainId as string);
          return recordVictory({
            ...prev,
            progression: {
              ...prev.progression,
              kills: prev.progression.kills + 1,
              captainXp: awardCaptainXp(prev.progression.captainXp, deployedCaptainIds, 35),
              enemyAlert: shiftEnemyAlert(prev.progression.enemyAlert ?? 0, 4),
            },
          },arch);
        });
      },
      onWreckLooted: () => {
        setGameState((prev) => recordOrder({
          ...prev,
          progression: { ...prev.progression, wrecksLooted: prev.progression.wrecksLooted + 1 },
        },'wreck'));
      },
      onAsteroidMined: () => {
        setGameState((prev) => ({
          ...prev,
          progression: { ...prev.progression, asteroidsMined: prev.progression.asteroidsMined + 1 },
        }));
      },
      onPlayerDestroyed: () => {
        const cur = gameStateRef.current;
        const stats = computeShipStats(cur.progression.upgrades);
        const { remaining, lost } = applyDeathCargoPenalty(cur.resources, stats.deathCargoLossRate);
        setGameState((prev) => ({ ...prev, resources: remaining }));
        return { lost, summary: formatLootSummary(lost) };
      },
      onCombatFled: (loss, _summary, report) => {
        setGameState((prev) => {
          const nextStranded = { ...(prev.sectors.strandedUnitsBySector ?? {}) };
          if (report && report.unitsLeftBehind.length > 0 && prev.sectors.current) {
            const key = makeSectorKey(prev.sectors.current);
            const prevList = nextStranded[key] ?? [];
            nextStranded[key] = Array.from(new Set([...prevList, ...report.unitsLeftBehind])).slice(0, 24);
          }
          return {
            ...prev,
            resources: spendResources(prev.resources, loss),
            sectors: {
              ...prev.sectors,
              ...(Object.keys(nextStranded).length > 0 ? { strandedUnitsBySector: nextStranded } : {}),
            },
          };
        });
      },
      onPlayerRespawn: () => {
        // Handled cleanly inside SpaceEngine
      },
      onPvpHitDealt: () => {
        // Broadcast automatically via SpaceEngine outbox
      },
      onPlayerFiredLaser: () => {
        // Broadcast automatically via SpaceEngine outbox
      },
      onSubsystemsChanged: (subsystems, _hitId, disabledCruiser) => {
        setGameState((prev) => {
          const activeId = prev.fleet.activeId;
          const nextShips = prev.fleet.ships.map((s) => {
            if (s.id !== activeId) return s;
            const nextStatus = disabledCruiser
              ? ('disabled_cruiser' as const)
              : Object.values(subsystems).some((v) => v <= 75)
                ? ('damaged' as const)
                : s.hullPct >= 85
                  ? ('operational' as const)
                  : s.status;
            return {
              ...s,
              subsystems: cloneSubsystems(subsystems),
              status: nextStatus,
              hullPct: disabledCruiser ? 0 : s.hullPct,
            };
          });
          return {
            ...prev,
            fleet: {
              ...prev.fleet,
              ships: nextShips,
            },
          };
        });
      },
    });
    engine.setInitialSector(gameStateRef.current.sectors.current);
    engine.setInitialShipBlueprint(getActiveFleetShip(gameStateRef.current.fleet).blueprint);
    engine.setCargoSnapshot(gameStateRef.current.resources);
    engine.setShipUpgrades(gameStateRef.current.progression.upgrades);
    engine.setPvpEnabled(coopPositionOnlyRef.current ? false : pvpEnabledRef.current);

    void engine.init().then(() => {
      if (engineRef.current !== engine) return;
      const sEl = document.getElementById('boot-splash-status');
      if (sEl) {
        sEl.textContent = 'Synchronisation de la télémétrie…';
      }
      const activeShip = getActiveFleetShip(gameStateRef.current.fleet);
      engine.setActiveSubsystems(
        activeShip.subsystems ?? createFullSubsystems(),
        activeShip.shipClass === 'cruiser',
      );
      engine.setActiveShipClass(activeShip.shipClass);
      engine.setShipUpgrades(gameStateRef.current.progression.upgrades);
      engine.setPvpEnabled(coopPositionOnlyRef.current ? false : pvpEnabledRef.current);

      const snap = engine.getMapSnapshot();
      if (!snap) return;
      const t = telemetryRef.current;
      engine.setSectorName(snap.systemName || t.systemName || 'Secteur local');
      setGameState((prev) =>
        recordSectorVisit(prev, {
          coords: {
            galaxy: snap.galaxyCoords,
            sector: snap.sectorCoords,
            system: snap.systemCoords,
          },
          systemName: snap.systemName || t.systemName,
          starType: t.systemStarType || `Étoile ${snap.starSpectralClass}`,
          planetCount: snap.systemBodies.filter((b) => b.kind === 'planet').length || t.systemPlanetCount,
          coordsLabel: t.coordsCompact,
        }),
      );
    }).catch(error => {
      if (engineRef.current !== engine) return;
      window.clearTimeout(fallbackTimer);
      const isWebGlUnavailable = error instanceof Error && error.message.startsWith('WEBGL_UNAVAILABLE');
      if (!isWebGlUnavailable) {
        console.error(error);
      }
      const splash = document.getElementById('boot-splash');
      if (splash) splash.dataset.error = '1';
      if (statusEl) {
        statusEl.textContent = isWebGlUnavailable
          ? 'WebGL est indisponible. Vérifie l’accélération graphique du navigateur puis réessaie.'
          : 'Démarrage interrompu. Relance en mode Éco.';
      }
    });

    engine.setPhotoZoomHandler((z) => {
      setPhotoZoom(z);
    });

    const closeAllInKey = () => {
      setMapOpen(false);
      setNetworkOpen(false);
      setHangarOpen(false);
      setWorkshopOpen(false);
      setFleetOpen(false);
      setSystemsOpen(false);
      setRepairOpen(false);
      setEconomyOpen(false);
      setFactionsTestOpen(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyH') {
        setZenMode((prev) => !prev);
      } else if (e.code === 'KeyM') {
        setMapOpen((prev) => {
          const next = !prev;
          if (next) closeAllInKey();
          return next;
        });
      } else if (e.code === 'KeyK') {
        setWorkshopOpen((prev) => {
          const next = !prev;
          if (next) closeAllInKey();
          return next;
        });
      } else if (e.code === 'KeyL') {
        setFleetOpen((prev) => {
          const next = !prev;
          if (next) closeAllInKey();
          return next;
        });
      } else if (e.code === 'KeyO') {
        setSystemsOpen((prev) => {
          const next = !prev;
          if (next) closeAllInKey();
          return next;
        });
      } else if (e.code === 'KeyI') {
        setRepairFeedback(null);
        setRepairOpen((prev) => {
          const next = !prev;
          if (next) closeAllInKey();
          return next;
        });
      } else if (e.code === 'KeyY') {
        triggerQuickShipSwitchRef.current();
      } else if (e.code === 'KeyN') {
        triggerCruiserCallRef.current();
      } else if (e.code === 'Escape') {
        if (hangarOpenRef.current) {
          // ShipStudioModal handles Escape with unsaved-changes confirmation
          return;
        }
        setPhotoMode(false);
        setPhotoBarHidden(false);
        closeAllInKey();
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('keydown', onKey);
      engine.setPhotoZoomHandler(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setCinemaEnabled(zenMode);
  }, [zenMode]);

  useEffect(() => {
    engineRef.current?.setPhotoMode(photoMode);
  }, [photoMode]);

  useEffect(() => {
    engineRef.current?.setMapOpen(
      mapOpen ||
        networkOpen ||
        hangarOpen ||
        workshopOpen ||
        fleetOpen ||
        systemsOpen ||
        repairOpen ||
        economyOpen ||
        factionsTestOpen ||
        hudOverlayOpen,
    );
  }, [
    mapOpen,
    networkOpen,
    hangarOpen,
    workshopOpen,
    fleetOpen,
    systemsOpen,
    repairOpen,
    economyOpen,
    factionsTestOpen,
    hudOverlayOpen,
  ]);

  // Real-time tick for docked cruiser repair bay queue
  useEffect(() => {
    if (gameState.repairQueue.length === 0) return;
    const timer = window.setInterval(() => {
      setGameState((prev) => {
        const res = tickRepairQueue(prev, 0.5);
        return res.state;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [gameState.repairQueue.length > 0]);

  const [emergencyRepairShipId, setEmergencyRepairShipId] = useState<string | null>(null);
  useEffect(() => {
    if (!emergencyRepairShipId) return;
    const timer = window.setInterval(() => {
      setGameState((prev) => {
        const res = applyEmergencyRepairToShip(prev, emergencyRepairShipId, 0.5);
        if (!res.changed && !res.recovered) {
          setEmergencyRepairShipId(null);
          return prev;
        }
        if (res.recovered) {
          setEmergencyRepairShipId(null);
          setRepairFeedback({
            tone: 'ok',
            text: 'Réparation d’urgence terminée : propulsion et réacteur à 20 %.',
          });
        }
        if (prev.fleet.activeId === emergencyRepairShipId) {
          const updated = res.state.fleet.ships.find((s) => s.id === emergencyRepairShipId);
          if (updated) {
            engineRef.current?.setActiveSubsystems(
              updated.subsystems,
              updated.shipClass === 'cruiser',
            );
            engineRef.current?.setActiveShipClass(updated.shipClass);
          }
        }
        return res.state;
      });
    }, 500);
    return () => window.clearInterval(timer);
  }, [emergencyRepairShipId]);

  useEffect(() => {
    engineRef.current?.setEscortBehavior(escortBehavior);
    try {
      window.localStorage.setItem('aispaceslop_escort_behavior', escortBehavior);
    } catch {
      // Ignore storage quota issues
    }
  }, [escortBehavior]);

  useEffect(() => {
    engineRef.current?.setEscortDistance(escortDistanceM);
    try {
      window.localStorage.setItem('aispaceslop_escort_distance', String(escortDistanceM));
    } catch {
      // Ignore storage quota issues
    }
  }, [escortDistanceM]);

  useEffect(() => {
    const deployed = gameState.fleet.ships
      .filter((s) => s.id !== gameState.fleet.activeId && s.assignment === 'deployed')
      .map((s) => ({
        shipId: s.id,
        name: s.name,
        shipClass: s.shipClass,
        blueprint: s.blueprint,
        hullPct: s.hullPct,
      }));
    engineRef.current?.syncEscortRoster(deployed, gameState.fleet.activeId);
  }, [gameState.fleet.ships, gameState.fleet.activeId]);

  useEffect(() => {
    engineRef.current?.setShipUpgrades(gameState.progression.upgrades);
  }, [gameState.progression.upgrades]);

  useEffect(() => {
    engineRef.current?.setCargoSnapshot(gameState.resources);
  }, [gameState.resources]);

  useEffect(() => {
    engineRef.current?.setPvpEnabled(coopPositionOnly ? false : pvpEnabled);
    relayRef.current?.setPositionOnly(coopPositionOnly);
  }, [pvpEnabled, coopPositionOnly]);

  useEffect(() => {
    engineRef.current?.setMyMultiplayerSlot(relaySlot);
  }, [relaySlot]);

  // Keep 3D multiplayer ally beacons synchronized (same-sector filter when position-only option is active)
  useEffect(() => {
    const enginePeers = coopPositionOnly
      ? filterSameSectorPilots(remotePilots)
      : remotePilots;
    engineRef.current?.updateRemotePilots(enginePeers);
  }, [remotePilots, coopPositionOnly]);

  // Initialize TurboWarp Cloud client (full v3 PvP & combat data by default; position-only optional)
  useEffect(() => {
    const client = new TurboWarpCloudClient(
      (status, slot, peers) => {
        setRelayStatus(status);
        setRelaySlot(slot);
        setRemotePilots(peers);
      },
      3572294,
      Boolean(initialPrefs.current.coopPositionOnly),
    );
    relayRef.current = client;

    if (initialPrefs.current.relayEnabled) {
      client.connect(initialPrefs.current.room, initialPrefs.current.callsign);
    }

    const tick = window.setInterval(() => {
      const eng = engineRef.current;
      const snap = eng ? eng.getMapSnapshot() : null;
      const t = telemetryRef.current;
      if (!snap) {
        client.tickBroadcast(null);
        return;
      }
      if (coopPositionOnlyRef.current) {
        client.tickBroadcast({
          callsign: callsignRef.current,
          colorIndex: colorIndexRef.current,
          modeCode: MODE_TO_CODE[t.mode],
          snap,
        });
      } else {
        const pvp = eng ? eng.getOutboxPvpState() : null;
        client.tickBroadcast({
          callsign: callsignRef.current,
          colorIndex: colorIndexRef.current,
          modeCode: MODE_TO_CODE[t.mode],
          shipCode: cloudShipCodeRef.current,
          pvpEnabled: pvp?.pvpEnabled ?? false,
          fireSeq: pvp?.fireSeq ?? 0,
          hitSlot: pvp?.hitSlot ?? 0,
          hitDmg: pvp?.hitDmg ?? 0,
          snap,
        });
      }
    }, 160);

    return () => {
      window.clearInterval(tick);
      client.disconnect();
      relayRef.current = null;
    };
  }, []);

  // Firebase Auth gate + single startup reachability check
  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        profileExistsRef.current = false;
        return;
      }
      try {
        const loaded = await loadPilotProfile(nextUser.uid);
        refreshStats();
        if (loaded) {
          profileExistsRef.current = true;
          setProfile(loaded);
          setCallsign(loaded.callsign);
          setColorIndex(loaded.colorIndex);
          relayRef.current?.updateIdentity(loaded.callsign);
          if (loaded.shipCode && loaded.shipCode !== '0' && isValidFirestoreShipCode(loaded.shipCode)) {
            const cloudShipCode = loaded.shipCode;
            const localBp = getActiveFleetShip(gameStateRef.current.fleet).blueprint;
            const cloudBp = decodeShipCode(cloudShipCode);
            if (freshProfile.current && !localBp.modules?.length && encodeShipCode(localBp) === encodeShipCode(createDefaultBlueprint()) &&
                fitsHull(getActiveFleetShip(gameStateRef.current.fleet).shipClass, cloudBp)) {
              freshProfile.current = false;
              engineRef.current?.setShipBlueprint(cloudBp);
              setGameState((prev) => ({
                ...prev,
                fleet: {
                  ...prev.fleet,
                  ships: prev.fleet.ships.map((s) =>
                    s.id === prev.fleet.activeId ? { ...s, blueprint: cloudBp, code: cloudShipCode } : s,
                  ),
                },
              }));
            }
          }
          // Merge cloud progression safely into unified gameState
          setGameState((prev) => {
            const cloudUpgrades = loaded.upgradesCode ? decodeUpgradesCode(loaded.upgradesCode) : null;
            const cloudCargo = loaded.cargoCode ? decodeCargoCode(loaded.cargoCode) : null;
            const mergedUpgrades = cloudUpgrades
              ? {
                  lasers: Math.max(prev.progression.upgrades.lasers, cloudUpgrades.lasers),
                  missiles: Math.max(prev.progression.upgrades.missiles, cloudUpgrades.missiles),
                  shields: Math.max(prev.progression.upgrades.shields, cloudUpgrades.shields),
                  hull: Math.max(prev.progression.upgrades.hull, cloudUpgrades.hull),
                  engines: Math.max(prev.progression.upgrades.engines, cloudUpgrades.engines),
                  mining: Math.max(prev.progression.upgrades.mining, cloudUpgrades.mining),
                }
              : prev.progression.upgrades;
            const localCargoTotal =
              prev.resources.titane +
              prev.resources.silicium +
              prev.resources.plasma +
              prev.resources.quantique +
              prev.resources.credits;
            return {
              ...prev,
              resources: cloudCargo && localCargoTotal <= 125 ? cloudCargo : prev.resources,
              sectors: {
                ...prev.sectors,
                totalJumps: Math.max(prev.sectors.totalJumps, loaded.jumps ?? 0),
              },
              progression: {
                ...prev.progression,
                upgrades: mergedUpgrades,
                kills: Math.max(prev.progression.kills, loaded.kills ?? 0),
                wrecksLooted: Math.max(prev.progression.wrecksLooted, loaded.wrecksLooted ?? 0),
                discoveredSystems: Math.max(prev.progression.discoveredSystems, loaded.discoveredCount ?? 0),
              },
            };
          });
        } else {
          profileExistsRef.current = false;
          const fallbackName = sanitizeCallsign(nextUser.displayName?.split(' ')[0] ?? callsignRef.current);
          setCallsign(fallbackName);
        }
      } catch {
        refreshStats();
      }
    });
    return () => unsub();
  }, [refreshStats]);

  const handleSaveProfile = useCallback(
    async (force = true) => {
      if (!user) return;
      const t = telemetryRef.current;
      const gs = gameStateRef.current;
      const jumps = Math.max(gs.sectors.totalJumps, t.sectorJumpCount, profile?.jumps ?? 0);
      const discoveredCount = Math.max(gs.progression.discoveredSystems, profile?.discoveredCount ?? 0);
      const payload: PilotProfileData = {
        uid: user.uid,
        callsign: callsignRef.current,
        colorIndex: colorIndexRef.current,
        jumps,
        discoveredCount,
        lastSystemName: t.systemName,
        lastCoordsLabel: t.coordsCompact,
        shipCode: shipCodeRef.current,
        cargoCode: encodeCargoCode(gs.resources),
        upgradesCode: encodeUpgradesCode(gs.progression.upgrades),
        kills: Math.max(gs.progression.kills, profile?.kills ?? 0),
        wrecksLooted: Math.max(gs.progression.wrecksLooted, profile?.wrecksLooted ?? 0),
      };
      setAuthBusy(true);
      try {
        const res = await savePilotProfile(payload, profileExistsRef.current, force);
        refreshStats();
        if (res.quotaHit) {
          showNotice('Limite quotidienne atteinte — reprise automatique demain.');
        } else if (res.saved) {
          profileExistsRef.current = true;
          setProfile(payload);
          showNotice('Progression sauvegardée.');
        } else if (force) {
          showNotice('Aucune nouvelle donnée à sauvegarder.');
        }
      } catch {
        showNotice('Impossible de sauvegarder (vérifiez la connexion ou le compte vérifié).');
      } finally {
        setAuthBusy(false);
      }
    },
    [user, profile, refreshStats, showNotice],
  );

  // Throttled auto-save every 10 minutes (skips no-ops)
  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void handleSaveProfile(false);
    }, AUTO_SAVE_COOLDOWN_MS);
    return () => window.clearInterval(timer);
  }, [user, handleSaveProfile]);

  // Track sector visits & hyperspace jumps inside unified gameState (plus cloud sync if signed in)
  useEffect(() => {
    if (!sceneReady) return;
    const eng = engineRef.current;
    if (!eng) return;
    const jumped = telemetry.sectorJumpCount > lastJumpCountRef.current;
    if (jumped) {
      lastJumpCountRef.current = telemetry.sectorJumpCount;
    }
    const snap = eng.getMapSnapshot();
    if (!snap) return;
    eng.setSectorName(snap.systemName || telemetry.systemName || 'Secteur local');
    setGameState((prev) => {
      const updated = recordSectorVisit(prev, {
        coords: {
          galaxy: snap.galaxyCoords,
          sector: snap.sectorCoords,
          system: snap.systemCoords,
        },
        systemName: snap.systemName || telemetry.systemName,
        starType: telemetry.systemStarType,
        planetCount: telemetry.systemPlanetCount,
        coordsLabel: telemetry.coordsCompact,
        isJump: jumped,
      });
      const changed = prev.sectors.current && updated.sectors.current &&
        makeSectorKey(prev.sectors.current)!==makeSectorKey(updated.sectors.current);
      return jumped && changed ? recordOrder(updated,'jump') : updated;
    });
    if (jumped && user) {
      void handleSaveProfile(false);
    }
  }, [
    sceneReady,
    telemetry.sectorJumpCount,
    telemetry.coordsCompact,
    telemetry.systemName,
    telemetry.systemStarType,
    telemetry.systemPlanetCount,
    user,
    handleSaveProfile,
  ]);

  const handleRecordDiscovery = useCallback(async () => {
    if (!user) {
      showNotice('Connectez-vous pour enregistrer une découverte.');
      return;
    }
    const snap = engineRef.current?.getMapSnapshot();
    const t = telemetryRef.current;
    if (!snap) return;
    const discoveryId = makeSafeDiscoveryId(
      snap.galaxyCoords.x,
      snap.galaxyCoords.y,
      snap.galaxyCoords.z,
      snap.sectorCoords.x,
      snap.sectorCoords.y,
      snap.sectorCoords.z,
      snap.systemCoords.x,
      snap.systemCoords.y,
      snap.systemCoords.z,
    );
    setAuthBusy(true);
    try {
      const res = await recordSystemDiscovery({
        discoveryId,
        systemName: t.systemName,
        starType: t.systemStarType,
        coordsLabel: t.coordsCompact,
        planetCount: t.systemPlanetCount,
        callsign: callsignRef.current,
      });
      refreshStats();
      if (res.quotaHit) {
        showNotice('Limite quotidienne atteinte — reprise automatique demain.');
      } else if (res.created) {
        setGameState((prev) =>
          recordSectorVisit(prev, {
            coords: {
              galaxy: snap.galaxyCoords,
              sector: snap.sectorCoords,
              system: snap.systemCoords,
            },
            systemName: snap.systemName || t.systemName,
            starType: t.systemStarType,
            planetCount: t.systemPlanetCount,
            coordsLabel: t.coordsCompact,
            discovered: true,
          }),
        );
        showNotice(`Système ${t.systemName} inscrit comme première découverte !`);
      } else {
        showNotice(`${t.systemName} figure déjà dans le journal.`);
      }
    } catch {
      showNotice('Échec d’enregistrement de la découverte.');
    } finally {
      setAuthBusy(false);
    }
  }, [user, refreshStats, showNotice]);

  const handleRefreshDiscoveries = useCallback(
    async (force = false) => {
      if (!user) return;
      setDiscoveriesLoading(true);
      try {
        const items = await loadRecentDiscoveries(force);
        setDiscoveries(items);
        refreshStats();
      } catch {
        showNotice('Impossible de charger le journal des découvertes.');
      } finally {
        setDiscoveriesLoading(false);
      }
    },
    [user, refreshStats, showNotice],
  );

  const handleSignIn = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      showNotice('Connecté au profil cloud.');
    } catch {
      showNotice('Connexion Google annulée ou bloquée.');
    } finally {
      setAuthBusy(false);
    }
  }, [showNotice]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOut(auth);
      showNotice('Déconnecté (mode local actif).');
    } catch {
      showNotice('Erreur de déconnexion.');
    }
  }, [showNotice]);

  const handleToggleRelay = useCallback(() => {
    if (relayEnabled) {
      setRelayEnabled(false);
      relayRef.current?.disconnect(true);
    } else {
      setRelayEnabled(true);
      relayRef.current?.connect(room, callsignRef.current);
    }
  }, [relayEnabled, room]);

  const handleChangeRoom = useCallback(
    (nextRoom: number) => {
      setRoom(nextRoom);
      if (relayEnabled) {
        relayRef.current?.connect(nextRoom, callsignRef.current);
      }
    },
    [relayEnabled],
  );

  const handleChangeCallsign = useCallback((nextName: string) => {
    const clean = sanitizeCallsign(nextName);
    setCallsign(clean);
    relayRef.current?.updateIdentity(clean);
  }, []);

  const handleChangeColor = useCallback((nextIdx: number) => {
    setColorIndex(nextIdx);
  }, []);

  const handleTargetAlly = useCallback((ally: RemotePilot) => {
    engineRef.current?.selectAllyTarget(ally.slot);
    setNetworkOpen(false);
  }, []);

  const handleRendezvousAlly = useCallback((ally: RemotePilot) => {
    engineRef.current?.selectAllyTarget(ally.slot);
    engineRef.current?.triggerHyperspaceJump();
    setNetworkOpen(false);
  }, []);

  const handleApplyShip = useCallback(
    (bp: CustomShipBlueprint, code: string) => {
      const targetId = editingShipId ?? gameStateRef.current.fleet.activeId;
      const isEditingActive = targetId === gameStateRef.current.fleet.activeId;
      const target = gameStateRef.current.fleet.ships.find(s => s.id === targetId);
      if (!target || !fitsHull(target.shipClass, bp)) return;
      freshProfile.current = false;
      const wasFactoryName = target.name === productionName(target.code);
      const model = bp.modules?.length ? undefined : productionName(code);
      setGameState((prev) => ({
        ...prev,
        fleet: {
          ...prev.fleet,
          ships: prev.fleet.ships.map((s) =>
            s.id === targetId ? { ...s, blueprint: bp, code, name: wasFactoryName ? (model ?? 'Prototype') : s.name } : s,
          ),
        },
      }));
      if (isEditingActive) {
        shipCodeRef.current = code;
        cloudShipCodeRef.current = encodeCloudShipCode(bp);
        engineRef.current?.setShipBlueprint(bp);
        if (user && user.emailVerified) {
          void handleSaveProfile(true);
        }
      }
      setHangarOpen(false);
      setEditingShipId(null);
    },
    [editingShipId, user, handleSaveProfile],
  );

  const handleUpgrade = useCallback((key: UpgradeKey) => {
    setGameState((prev) => {
      const curLvl = prev.progression.upgrades[key];
      if (curLvl >= MAX_UPGRADE_LEVEL) return prev;
      const def = UPGRADE_DEFS.find((d) => d.key === key);
      if (!def) return prev;
      const cost = def.costForLevel(curLvl + 1);
      if (!cost || !canAfford(prev.resources, cost)) return prev;
      return {
        ...prev,
        resources: spendResources(prev.resources, cost),
        progression: {
          ...prev.progression,
          upgrades: {
            ...prev.progression.upgrades,
            [key]: curLvl + 1,
          },
        },
      };
    });
  }, []);

  const handleRepairHull = useCallback(() => {
    const combat = telemetryRef.current.combat;
    const stats = computeShipStats(gameStateRef.current.progression.upgrades);
    const hull = combat?.hull ?? stats.maxHull;
    const maxHull = combat?.maxHull ?? stats.maxHull;
    if (hull >= maxHull - 1) return;
    const cost = getRepairCost(1 - hull / Math.max(1, maxHull));
    if (!canAfford(gameStateRef.current.resources, cost)) return;
    setGameState((prev) => ({
      ...prev,
      resources: spendResources(prev.resources, cost),
    }));
    engineRef.current?.repairPlayerHull();
  }, []);

  const syncEngineFlagship = useCallback((nextState: GameState) => {
    const active = getActiveFleetShip(nextState.fleet);
    if (!active) return;
    shipCodeRef.current = encodeShipCode(active.blueprint);
    cloudShipCodeRef.current = encodeCloudShipCode(active.blueprint);
    engineRef.current?.setShipBlueprint(active.blueprint);
    engineRef.current?.setActiveSubsystems(
      active.subsystems ?? createFullSubsystems(),
      active.shipClass === 'cruiser',
    );
    engineRef.current?.setActiveShipClass(active.shipClass);
  }, []);

  const handleSelectFleetShip = useCallback(
    (shipId: string) => {
      const curState = gameStateRef.current;
      const fromShip = getActiveFleetShip(curState.fleet);
      const res = selectFlagship(curState, shipId);
      if (!res.ok) {
        if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
        return;
      }
      const nextShip = getActiveFleetShip(res.state.fleet);
      const eng = engineRef.current;
      if (eng && fromShip.id !== nextShip.id) {
        const started = eng.startQuickShipSwitch(
          {
            shipId: fromShip.id,
            name: fromShip.name,
            shipClass: fromShip.shipClass,
            blueprint: fromShip.blueprint,
            hullPct: fromShip.hullPct,
          },
          {
            shipId: nextShip.id,
            name: nextShip.name,
            shipClass: nextShip.shipClass,
            blueprint: nextShip.blueprint,
            hullPct: nextShip.hullPct,
          },
          () => {
            // A transfer spans several frames. Keep new loot, damage and orders
            // received while the transfer camera is running.
            const latest=selectFlagship(gameStateRef.current,shipId);
            if(!latest.ok) {
              setFleetFeedback({tone:'error',text:latest.error??'Transfert interrompu.'});
              return;
            }
            setGameState(prev=>selectFlagship(prev,shipId).state);
            syncEngineFlagship(latest.state);
          },
        );
        if (started) {
          if (res.notice) setFleetFeedback({ tone: 'ok', text: `Transfert vers ${nextShip.name}…` });
          return;
        }
      }
      setGameState(res.state);
      syncEngineFlagship(res.state);
      if (res.notice) setFleetFeedback({ tone: 'ok', text: res.notice });
    },
    [syncEngineFlagship],
  );

  const handleQuickSwitchShip = useCallback(() => {
    const next = pickNextQuickSwitchShip(gameStateRef.current);
    if (!next) {
      setFleetFeedback({ tone: 'error', text: 'Aucun autre vaisseau opérationnel disponible.' });
      return;
    }
    handleSelectFleetShip(next.id);
  }, [handleSelectFleetShip]);

  const handleSetEscortBehavior = useCallback((behavior: EscortBehavior) => {
    setEscortBehaviorState(behavior);
  }, []);

  const handleSetEscortDistance = useCallback((distanceM: number) => {
    const clamped = clampEscortDistance(distanceM);
    setEscortDistanceState(clamped);
    setGameState((prev) =>
      setFleetFormation(prev, prev.fleet.formation, distanceToFleetSpacing(clamped)),
    );
  }, []);

  const handleToggleCruiserCall = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (telemetryRef.current.fleetOps?.cruiserCallPhase === 'charging') {
      eng.cancelCruiserCall('Appel du croiseur annulé.');
      return;
    }
    const resolved = resolveCallableCruiser(gameStateRef.current, eng.getSeedInt());
    if (!resolved.ok) {
      setFleetFeedback({ tone: 'error', text: resolved.error });
      return;
    }
    eng.startCruiserCall(resolved.cruiser);
  }, []);

  const triggerQuickShipSwitchRef = useRef<() => void>(() => {});
  const triggerCruiserCallRef = useRef<() => void>(() => {});
  const vrCruiserRef=useRef<()=>string>(()=>'FLOTTE INDISPONIBLE');
  vrCruiserRef.current=()=>{
    const state=gameStateRef.current;
    const active=getActiveFleetShip(state.fleet);
    if(active.shipClass==='cruiser')return 'CROISEUR AUX COMMANDES · PONTS POUR SORTIR';
    const cruisers=state.fleet.ships.filter(s=>s.shipClass==='cruiser');
    const ship=cruisers.find(s=>s.hullPct>0&&s.status!=='disabled_cruiser'&&selectFlagship(state,s.id).ok);
    if(!ship)return cruisers.length?'CROISEUR INDISPONIBLE · VOIR FLOTTE':'ACQUÉRIR UN CROISEUR DANS FLOTTE';
    handleSelectFleetShip(ship.id);
    return 'TRANSFERT · '+ship.name;
  };
  triggerQuickShipSwitchRef.current = handleQuickSwitchShip;
  triggerCruiserCallRef.current = handleToggleCruiserCall;

  const handleSetShipAssignment = useCallback(
    (shipId: string, assignment: FleetShipAssignment) => {
      const prevActive = gameStateRef.current.fleet.activeId;
      const res = setShipAssignment(gameStateRef.current, shipId, assignment);
      if (!res.ok) {
        if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(res.state);
      if (res.state.fleet.activeId !== prevActive) {
        syncEngineFlagship(res.state);
      }
      if (res.notice) setFleetFeedback({ tone: 'ok', text: res.notice });
    },
    [syncEngineFlagship],
  );

  const handleSetShipRole = useCallback(
    (shipId: string, role: FleetShipRole) => {
      const prevActive = gameStateRef.current.fleet.activeId;
      const res = setShipRole(gameStateRef.current, shipId, role);
      if (!res.ok) {
        if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(res.state);
      if (res.state.fleet.activeId !== prevActive) {
        syncEngineFlagship(res.state);
      }
      if (res.notice) setFleetFeedback({ tone: 'ok', text: res.notice });
    },
    [syncEngineFlagship],
  );

  const handleAssignShipCaptain = useCallback((shipId: string, captainId: string | null) => {
    const res = assignShipCaptain(gameStateRef.current, shipId, captainId);
    if (!res.ok) {
      if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
    setFleetFeedback(null);
  }, []);

  const handleSetFleetFormation = useCallback((formation: FleetFormation, spacing?: FleetSpacing) => {
    setGameState((prev) => setFleetFormation(prev, formation, spacing));
  }, []);

  const handleBuyFleetShip = useCallback((shipClass: ShipClassId, modelIndex: number) => {
    const res = buyFleetShip(gameStateRef.current, shipClass, undefined, modelIndex);
    if (!res.ok) {
      if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
    if (res.notice) setFleetFeedback({ tone: 'ok', text: res.notice });
  }, []);

  const handleSellFleetShip = useCallback(
    (shipId: string) => {
      const prevActive = gameStateRef.current.fleet.activeId;
      const res = sellFleetShip(gameStateRef.current, shipId);
      if (!res.ok) {
        if (res.error) setFleetFeedback({ tone: 'error', text: res.error });
        return;
      }
      const rescued = ensureRescueCorvette(res.state);
      setGameState(rescued.state);
      if (rescued.state.fleet.activeId !== prevActive) {
        syncEngineFlagship(rescued.state);
      }
      if (rescued.granted && rescued.notice) {
        setFleetFeedback({ tone: 'ok', text: rescued.notice });
      } else if (res.notice) {
        setFleetFeedback({ tone: 'ok', text: res.notice });
      }
    },
    [syncEngineFlagship],
  );

  const handleEditFleetShipInHangar = useCallback((shipId: string) => {
    setEditingShipId(shipId);
    setWorkshopOpen(false);
    setFleetOpen(false);
    setHangarOpen(true);
  }, []);

  const handleCreateFleetShip = useCallback(() => {
    setWorkshopOpen(false);
    setFleetFeedback({ tone: 'ok', text: 'Choisis un châssis au chantier, puis personnalise-le au hangar.' });
    setFleetOpen(true);
  }, []);

  const handleRenameFleetShip = useCallback((shipId: string, name: string) => {
    setGameState((prev) => renameFleetShipInState(prev, shipId, name));
  }, []);

  const handleDeleteFleetShip = useCallback(
    (shipId: string) => {
      handleSellFleetShip(shipId);
    },
    [handleSellFleetShip],
  );

  const handleUnlockFleetSlot = useCallback(() => {
    setGameState((prev) => {
      if (prev.fleet.unlockedSlots >= MAX_FLEET_SLOTS) return prev;
      const cost = getFleetSlotUnlockCost(prev.fleet.unlockedSlots + 1);
      if (!cost || !canAfford(prev.resources, cost)) return prev;
      return {
        ...prev,
        resources: spendResources(prev.resources, cost),
        fleet: { ...prev.fleet, unlockedSlots: prev.fleet.unlockedSlots + 1 },
      };
    });
  }, []);

  const handleTogglePvp = useCallback(() => {
    if (coopPositionOnlyRef.current) return;
    setPvpEnabled((prev) => !prev);
  }, []);
  const handleToggleCoopPositionOnly = useCallback(() => {
    setCoopPositionOnly((prev) => {
      const next = !prev;
      if (next) setPvpEnabled(false);
      return next;
    });
  }, []);
  const handleSpawnCombatWave = useCallback(() => {
    const reserve = checkCombatReserve(gameStateRef.current.resources);
    if (!reserve.ok) {
      setEconomyNotice(reserve.summary);
      setEconomyFeedback({ tone: 'error', text: reserve.summary });
      window.setTimeout(() => setEconomyNotice((cur) => (cur === reserve.summary ? null : cur)), 5500);
      return;
    }
    setEconomyNotice(null);
    engineRef.current?.spawnCombatWave();
  }, []);
  const handleToggleAutoPursuit = useCallback(() => engineRef.current?.toggleAutoPursuit(), []);
  const handleToggleCarrierFighters = useCallback(() => engineRef.current?.toggleCarrierFighters(), []);
  const handleLaunchHangarCorvettes = useCallback(() => engineRef.current?.launchHangarCorvettes(), []);
  const handleSetHangarOrder = useCallback((order: 'attack_target' | 'protect_me' | 'return_to_hangar') => {
    engineRef.current?.setHangarOrder(order);
  }, []);
  const handleSetPowerAllocation = useCallback((alloc: { weapons: number; shields: number; engines: number }) => {
    engineRef.current?.setPowerAllocation(alloc);
  }, []);
  const handleSetChargeLaserHold = useCallback((holding: boolean) => {
    engineRef.current?.setChargeLaserHold(holding);
  }, []);
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat || e.code !== 'Digit4') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      engineRef.current?.setChargeLaserHold(true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code !== 'Digit4') return;
      engineRef.current?.setChargeLaserHold(false);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, []);
  const handleRequestFlee = useCallback(() => engineRef.current?.requestCombatFlee(), []);
  const handleConfirmFlee = useCallback(() => engineRef.current?.confirmCombatFlee(), []);
  const handleCancelFlee = useCallback(() => engineRef.current?.cancelCombatFlee(), []);
  const handleFireMissile = useCallback(() => engineRef.current?.fireMissileOnce(), []);
  const handleCycleEnemyTarget = useCallback(() => engineRef.current?.cycleEnemyTarget(), []);
  const handleSelectWeapon = useCallback((id: 'laser' | 'burst' | 'heavy') => {
    engineRef.current?.setWeapon(id);
  }, []);
  const handleCycleWeapon = useCallback(() => engineRef.current?.cycleWeapon(), []);

  const handleTouchInput = useCallback((partial: Partial<TouchFlightInput>) => {
    engineRef.current?.setTouchInput(partial);
  }, []);

  const handleCanvasTap = useCallback((clientX: number, clientY: number, isTouch: boolean) => {
    engineRef.current?.pickTargetAtClientPoint(clientX, clientY, isTouch);
  }, []);

  const handleToggleTouchControls = useCallback(() => {
    setTouchControlsVisible((prev) => {
      const next = !prev;
      manualTouchOverrideRef.current = next;
      return next;
    });
  }, []);
  const handleToggleGyro = useCallback(() => {
    void engineRef.current?.toggleGyro();
  }, []);
  const handleToggleZen = useCallback(() => setZenMode((prev) => !prev), []);
  const handleEnterPhotoMode = useCallback(() => {
    setPhotoBarHidden(false);
    setPhotoZoom(1.0);
    setPhotoMode(true);
  }, []);
  const handleExitPhotoMode = useCallback(() => {
    setPhotoBarHidden(false);
    setPhotoMode(false);
  }, []);
  const handleChangePhotoZoom = useCallback((next: number) => {
    const applied = engineRef.current?.setPhotoZoom(next) ?? next;
    setPhotoZoom(applied);
  }, []);
  const handleResetPhotoCamera = useCallback(() => {
    engineRef.current?.resetPhotoCamera();
    setPhotoZoom(1.0);
  }, []);
  const handleCapturePhoto = useCallback(() => {
    const ok = engineRef.current?.capturePhoto() ?? false;
    if (ok) {
      setPhotoSavedFlash(true);
      window.setTimeout(() => setPhotoSavedFlash(false), 1400);
    }
  }, []);
  const handleToggleCruise = useCallback(() => engineRef.current?.toggleCruise(), []);
  const handleSetSpeedMode = useCallback((mode: SpeedMode) => engineRef.current?.setSpeedMode(mode), []);
  const handleToggleAssist = useCallback(() => engineRef.current?.toggleFlightAssist(), []);
  const handleTogglePointerSteer = useCallback(() => engineRef.current?.togglePointerSteer(), []);
  const handleToggleCameraMode = useCallback(() => engineRef.current?.toggleCameraMode(), []);
  const handleToggleAudio = useCallback(() => {
    engineRef.current?.toggleAudio();
  }, []);
  const handleChangeMusicVolume = useCallback((volume: number) => {
    engineRef.current?.setMusicVolume(volume);
  }, []);
  const handleChangeSfxVolume = useCallback((volume: number) => {
    engineRef.current?.setSfxVolume(volume);
  }, []);

  // Subtle cockpit tactile click on all interactive UI buttons
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('button');
      if (!btn || btn.disabled || btn.hasAttribute('data-silent-ui')) return;
      engineRef.current?.playUiClick('tap');
    };
    document.addEventListener('click', onDocClick, { capture: true, passive: true });
    return () => document.removeEventListener('click', onDocClick, true);
  }, []);

  const handleChangeQuality = useCallback((mode: QualityMode) => {
    engineRef.current?.setQualityMode(mode);
  }, []);
  const handleToggleWebXr = useCallback(() => {
    void engineRef.current?.toggleWebXrSession();
  }, []);
  const handleRecenterWebXr = useCallback(() => {
    engineRef.current?.recenterWebXrSeat();
  }, []);
  const handleUpdateVrComfort = useCallback((patch: Partial<VrComfortSettings>) => {
    engineRef.current?.updateVrComfortSettings(patch);
  }, []);
  const handleCycleTarget = useCallback(() => engineRef.current?.cycleTarget(), []);
  const handleSelectTarget = useCallback((id: string) => engineRef.current?.selectTargetById(id), []);
  const handleSelectAlly = useCallback((slot: number) => engineRef.current?.selectAllyTarget(slot), []);
  const handleAlignTarget = useCallback(() => engineRef.current?.alignToTarget(), []);
  const handleToggleAutoCruise = useCallback(() => engineRef.current?.toggleAutoCruiseToTarget(), []);
  const handleTriggerHyperspace = useCallback(() => engineRef.current?.triggerHyperspaceJump(), []);
  const handleJumpToTarget = useCallback((id: string) => {
    engineRef.current?.selectTargetById(id);
    engineRef.current?.triggerHyperspaceJump();
  }, []);
  const handleGoToLowOrbit = useCallback(() => engineRef.current?.goToLowOrbit(), []);
  const handleResetOrigin = useCallback(() => engineRef.current?.resetToOrigin(), []);
  const closeAllModals = useCallback(() => {
    setMapOpen(false);
    setNetworkOpen(false);
    setHangarOpen(false);
    setWorkshopOpen(false);
    setFleetOpen(false);
    setSystemsOpen(false);
    setRepairOpen(false);
    setEconomyOpen(false);
    setFactionsTestOpen(false);
  }, []);

  const handleOpenMap = useCallback(() => {
    closeAllModals();
    setMapOpen(true);
  }, [closeAllModals]);
  const handleCloseMap = useCallback(() => setMapOpen(false), []);
  const handleOpenNetwork = useCallback(() => {
    closeAllModals();
    refreshStats();
    setNetworkOpen(true);
  }, [closeAllModals, refreshStats]);
  const handleCloseNetwork = useCallback(() => setNetworkOpen(false), []);
  const handleOpenHangar = useCallback(() => {
    closeAllModals();
    setEditingShipId(gameStateRef.current.fleet.activeId);
    setHangarOpen(true);
  }, [closeAllModals]);
  const handleCloseHangar = useCallback(() => {
    setHangarOpen(false);
    setEditingShipId(null);
  }, []);
  const handleOpenWorkshop = useCallback(() => {
    closeAllModals();
    setWorkshopOpen(true);
  }, [closeAllModals]);
  const handleCloseWorkshop = useCallback(() => setWorkshopOpen(false), []);
  const handleOpenFleet = useCallback(() => {
    closeAllModals();
    setFleetFeedback(null);
    setFleetOpen(true);
  }, [closeAllModals]);
  const handleCloseFleet = useCallback(() => {
    setFleetFeedback(null);
    setFleetOpen(false);
  }, []);
  const handleClearFleetFeedback = useCallback(() => setFleetFeedback(null), []);
  const handleOpenSystems = useCallback(() => {
    closeAllModals();
    setSystemsOpen(true);
  }, [closeAllModals]);
  const handleCloseSystems = useCallback(() => setSystemsOpen(false), []);
  const handleOpenRepairBay = useCallback(
    (shipId?: string) => {
      closeAllModals();
      setRepairFeedback(null);
      setRepairInitialShipId(shipId ?? null);
      setRepairOpen(true);
    },
    [closeAllModals],
  );
  const handleCloseRepairBay = useCallback(() => {
    setRepairFeedback(null);
    setRepairOpen(false);
  }, []);
  const handleOpenEconomy = useCallback(() => {
    closeAllModals();
    setEconomyFeedback(null);
    setEconomyOpen(true);
  }, [closeAllModals]);
  const handleCloseEconomy = useCallback(() => {
    setEconomyOpen(false);
  }, []);
  const currentSectorKey = useMemo(() => {
    const cur = gameState.sectors.current;
    return cur ? makeSectorKey(cur) : 'origin';
  }, [gameState.sectors.current]);
  const handleExtractSector = useCallback(() => {
    const seed = hashString(`${gameStateRef.current.sectors.universeSeed}::${currentSectorKey}`);
    const res = extractSectorResources(gameStateRef.current, seed);
    if (!res.ok) {
      if (res.error) setEconomyFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(recordOrder(res.state,'extract'));
    if (res.notice) setEconomyFeedback({ tone: 'ok', text: res.notice });
  }, [currentSectorKey]);
  const handleRefine = useCallback((recipeId: string, batches: number) => {
    const res = refineResource(gameStateRef.current, recipeId, batches);
    if (!res.ok) {
      if (res.error) setEconomyFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(recordOrder(res.state,'refine'));
    if (res.notice) setEconomyFeedback({ tone: 'ok', text: res.notice });
  }, []);
  const handleBuyMarket = useCallback(
    (key: import('./engine/gameProgression').ResourceKey, qty: number) => {
      const res = buyMarketResource(gameStateRef.current, key, qty, currentSectorKey);
      if (!res.ok) {
        if (res.error) setEconomyFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(res.state);
      if (res.notice) setEconomyFeedback({ tone: 'ok', text: res.notice });
    },
    [currentSectorKey],
  );
  const handleSellMarket = useCallback(
    (key: import('./engine/gameProgression').ResourceKey, qty: number) => {
      const res = sellMarketResource(gameStateRef.current, key, qty, currentSectorKey);
      if (!res.ok) {
        if (res.error) setEconomyFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(recordOrder(res.state,'trade'));
      if (res.notice) setEconomyFeedback({ tone: 'ok', text: res.notice });
    },
    [currentSectorKey],
  );
  const handleClaimRescueCorvette = useCallback(() => {
    const res = ensureRescueCorvette(gameStateRef.current);
    if (!res.granted) return;
    setGameState(res.state);
    syncEngineFlagship(res.state);
    if (res.notice) setEconomyFeedback({ tone: 'ok', text: res.notice });
  }, [syncEngineFlagship]);
  const handleOpenRepairFromEconomy = useCallback(() => {
    setEconomyOpen(false);
    setRepairFeedback(null);
    setRepairInitialShipId(gameStateRef.current.fleet.activeId);
    setRepairOpen(true);
  }, []);
  const handleClearRepairFeedback = useCallback(() => setRepairFeedback(null), []);
  const handleRecallToHangar = useCallback(
    (shipId: string) => {
      const prevActive = gameStateRef.current.fleet.activeId;
      const res = setShipAssignment(gameStateRef.current, shipId, 'docked');
      if (!res.ok) {
        if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(res.state);
      if (res.state.fleet.activeId !== prevActive) {
        syncEngineFlagship(res.state);
      }
      if (res.notice) setRepairFeedback({ tone: 'ok', text: res.notice });
    },
    [syncEngineFlagship],
  );
  const handleRepairSubsystem = useCallback(
    (shipId: string, subsystemId: SubsystemId, priority: RepairPriority) => {
      const res = enqueueSubsystemRepair(gameStateRef.current, shipId, subsystemId, priority);
      if (!res.ok) {
        if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
        return;
      }
      setGameState(res.state);
      if (res.notice) setRepairFeedback({ tone: 'ok', text: res.notice });
    },
    [],
  );
  const handleRepairAllSubsystems = useCallback((shipId: string, priority: RepairPriority) => {
    const res = enqueueAllShipRepairs(gameStateRef.current, shipId, priority);
    if (!res.ok) {
      if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
    if (res.notice) setRepairFeedback({ tone: 'ok', text: res.notice });
  }, []);
  const handleSetRepairPriority = useCallback((itemId: string, priority: RepairPriority) => {
    const res = setRepairItemPriority(gameStateRef.current, itemId, priority);
    if (!res.ok) {
      if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
  }, []);
  const handleMoveRepairItem = useCallback((itemId: string, direction: 'up' | 'down') => {
    const res = moveRepairItem(gameStateRef.current, itemId, direction);
    if (!res.ok) {
      if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
  }, []);
  const handleCancelRepairItem = useCallback((itemId: string) => {
    const res = cancelRepairItem(gameStateRef.current, itemId);
    if (!res.ok) {
      if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
    if (res.notice) setRepairFeedback({ tone: 'ok', text: res.notice });
  }, []);
  const handleClearRepairQueue = useCallback(() => {
    const res = clearRepairQueue(gameStateRef.current);
    if (!res.ok) {
      if (res.error) setRepairFeedback({ tone: 'error', text: res.error });
      return;
    }
    setGameState(res.state);
    if (res.notice) setRepairFeedback({ tone: 'ok', text: res.notice });
  }, []);
  const handleToggleEmergencyRepairLive = useCallback(() => {
    engineRef.current?.toggleEmergencyRepair();
  }, []);
  const handleToggleEmergencyRepairShip = useCallback((shipId: string) => {
    setEmergencyRepairShipId((prev) => {
      if (prev === shipId) {
        setRepairFeedback({ tone: 'ok', text: 'Réparation d’urgence interrompue.' });
        return null;
      }
      setRepairFeedback({
        tone: 'ok',
        text: 'Réparation d’urgence engagée (propulsion & réacteur vers 20 %, gratuite).',
      });
      return shipId;
    });
  }, []);
  const handleOpenRepairFromSystems = useCallback(() => {
    const activeId = gameStateRef.current.fleet.activeId;
    setSystemsOpen(false);
    setRepairFeedback(null);
    setRepairInitialShipId(activeId);
    setRepairOpen(true);
  }, []);
  const handleOpenRepairFromFleet = useCallback((shipId: string) => {
    setFleetFeedback(null);
    setFleetOpen(false);
    setRepairFeedback(null);
    setRepairInitialShipId(shipId);
    setRepairOpen(true);
  }, []);
  const handleOpenFactionsTest = useCallback(() => {
    closeAllModals();
    setFactionsTestOpen(true);
  }, [closeAllModals]);
  const handleCloseFactionsTest = useCallback(() => setFactionsTestOpen(false), []);
  const handleGetMapSnapshot = useCallback(() => engineRef.current?.getMapSnapshot() ?? null, []);

  const myLocalPosMeters =
    networkOpen && engineRef.current
      ? (engineRef.current.getMapSnapshot()?.shipLocalFromStar ?? { x: 0, y: 0, z: 0 })
      : { x: 0, y: 0, z: 0 };

  const onlineCount = relayStatus === 'connected' ? remotePilots.length + (relaySlot >= 0 ? 1 : 0) : 0;

  const campaign = gameState.progression.campaign ?? initialCampaign;
  const locateSignal = useCallback((c:Campaign) => {
    const order=stages(c)[c.phase]?.[0];
    if (!order) return false;
    return engineRef.current?.beginOrder(order,c.index,c.phase,c.count,()=>{
      setGameState(prev=>{
        const current=prev.progression.campaign;
        if (!current?.running || current.index!==c.index || current.phase!==c.phase || current.count!==c.count) return prev;
        return recordOrder(prev,order);
      });
    });
  },[]);
  const order=stages(campaign)[campaign.phase]?.[0];
  useEffect(()=>{
    // Restore the active flight objective after a reload and chain spatial points.
    if (!sceneReady || !campaign.running || (order!=='scan' && order!=='rescue')) return;
    locateSignal(campaign);
    return ()=>engineRef.current?.clearSignal();
  },[sceneReady,campaign.running,campaign.index,campaign.phase,campaign.count,order,locateSignal]);

  const handleMission=useCallback((running:boolean,alternate?:boolean)=>{
    const current=gameStateRef.current;
    const c=setMission(current,running,alternate).progression.campaign;
    if (!c || !sceneReady) return 'Passerelle indisponible.';
    const step=stages(c)[c.phase]?.[0];
    if (!running) engineRef.current?.clearSignal();
    else if (step==='jump') handleOpenMap();
    else if (['extract','refine','trade'].includes(step)) handleOpenEconomy();
    else {
      if (step!=='scan' && step!=='rescue') {
        const reserve=checkCombatReserve(current.resources);
        if (!reserve.ok) return reserve.summary;
      }
      if (!locateSignal(c)) return 'Zone saturée ou trop proche du sol. Éloigne-toi ou termine le combat en cours.';
    }
    setGameState(prev=>setMission(prev,running,alternate));
    return undefined;
  },[sceneReady,locateSignal,handleOpenMap,handleOpenEconomy]);

  const aboardCapital = ['cruiser','destroyer','carrier','dreadnought'].includes(activeFleetShip.shipClass);
  const fighter = interior && !interior.simulation ? gameState.fleet.ships.find(s=>
    s.shipClass==='fighter' && s.status!=='wreck' && s.hullPct>0 && selectFlagship(gameState,s.id).ok
  ) : undefined;
  const parentShip = activeFleetShip.shipClass==='fighter' && mothershipId ?
    gameState.fleet.ships.find(s=>s.id===mothershipId && s.hullPct>0 && s.status!=='disabled_cruiser') : undefined;
  const boardLabel = parentShip ? 'Retour à bord · '+parentShip.name :
    aboardCapital ? 'Explorer les ponts · '+activeFleetShip.name : 'Visiter le croiseur Atlas · simulation';
  const leaveDeck=useCallback(()=>engineRef.current?.leaveDeck(),[]);
  const openDeck=useCallback(()=>{
    if(!sceneReady || interior || telemetry.fleetOps?.transferActive) return;
    if(parentShip){
      const res=selectFlagship(gameStateRef.current,parentShip.id);
      if(!res.ok){setDeckNotice(res.error??'Transfert indisponible'); return;}
      handleSelectFleetShip(parentShip.id);
      setMothershipId(null);
      return;
    }
    const deck=engineRef.current?.enterDeck(()=>setInterior(null));
    if(deck){
      setInterior(deck);
      setDeckNotice('');
    }else{
      setDeckNotice('Pont indisponible en saut, en transfert ou en VR. La visite d’entraînement exige aussi une zone calme.');
    }
  },[sceneReady,interior,telemetry.fleetOps?.transferActive,parentShip,handleSelectFleetShip]);
  useEffect(()=>{
    if(!deckNotice)return;
    const id=window.setTimeout(()=>setDeckNotice(''),4200);
    return ()=>window.clearTimeout(id);
  },[deckNotice]);
  useEffect(()=>{
    if(interior || zenMode || photoMode || mapOpen || networkOpen || hangarOpen || workshopOpen ||
       fleetOpen || systemsOpen || repairOpen || economyOpen || factionsTestOpen || hudOverlayOpen) return;
    const key=(e:KeyboardEvent)=>{
      if(e.code!=='Digit5'||e.repeat||e.altKey||e.ctrlKey||e.metaKey||e.target instanceof HTMLInputElement||
        e.target instanceof HTMLTextAreaElement)return;
      openDeck();
    };
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[interior,zenMode,photoMode,mapOpen,networkOpen,hangarOpen,workshopOpen,fleetOpen,
    systemsOpen,repairOpen,economyOpen,factionsTestOpen,hudOverlayOpen,openDeck]);

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#03060C]">
      {/* Isolated WebGPU / WebGL2 mount container */}
      <div
        ref={mountRef}
        className="absolute inset-0 z-0 h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Keep HUD & overlays hidden until the first 3D frame has actually rendered (zero HUD-on-black flash) */}
      <div
        className={`pointer-events-none absolute inset-0 z-10 transition-opacity duration-300 ${
          sceneReady ? 'opacity-100' : 'opacity-0'
        }`}
      >
      {/* 60 FPS Canvas 2D Holographic Reticle, Gimbal, Lead-Pip & Tactical Brackets */}
      {sceneReady && !interior && !zenMode && !photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && !fleetOpen && !systemsOpen && !repairOpen && !economyOpen && !factionsTestOpen && !hudOverlayOpen && (
        <TacticalReticleOverlay ref={reticleRef} />
      )}

      {contextLost && (
        <div className="pointer-events-auto absolute inset-0 z-30 flex items-center justify-center bg-[#03060C]/90">
          <div className="text-center px-6">
            <p className="text-sm text-[#F1F5F9]">Contexte graphique interrompu</p>
            <p className="mt-1 text-xs text-slate-400">Reprise automatique dès que le GPU est disponible.</p>
          </div>
        </div>
      )}

      {deckNotice && <div role="status" className="absolute left-1/2 top-1/3 z-30 w-80 max-w-full -translate-x-1/2 rounded bg-black/90 p-3 text-center text-sm text-amber-100">{deckNotice}</div>}
      {interior && !contextLost && <DeckControls deck={interior} name={activeFleetShip.name}
        combat={telemetry.combat} fighter={fighter?.name} onLeave={leaveDeck}
        onPower={handleSetPowerAllocation} onLaunch={handleToggleCarrierFighters}
        onSortie={()=>{
          if(!fighter || interior.simulation) return;
          setMothershipId(activeFleetShip.id);
          leaveDeck();
          handleSelectFleetShip(fighter.id);
        }}/>}

      <MobileFlightControls
        visible={
          !interior && touchControlsVisible &&
          !zenMode &&
          !photoMode &&
          !mapOpen &&
          !networkOpen &&
          !hangarOpen &&
          !workshopOpen &&
          !fleetOpen &&
          !systemsOpen &&
          !repairOpen &&
          !economyOpen &&
          !factionsTestOpen &&
          !hudOverlayOpen &&
          telemetry.hyperspacePhase === 'idle'
        }
        viewportMode={viewport.mode}
        speedMode={telemetry.speedMode ?? 'slow'}
        autoCruiseActive={telemetry.autoCruiseActive}
        cruiseActive={telemetry.cruiseToggle}
        activeInput={telemetry.activeInput}
        brakeActive={telemetry.mode === 'brake'}
        missileAmmo={telemetry.combat?.missileAmmo}
        missileLocked={telemetry.combat?.lockedOn}
        autoPursuitActive={telemetry.combat?.autoPursuitActive}
        hasHostiles={(telemetry.combat?.hostileCount ?? 0) > 0}
        activeWeapon={telemetry.combat?.activeWeapon}
        enemyLockIndex={telemetry.combat?.enemyLockIndex}
        enemyTargetCount={telemetry.combat?.enemyTargetCount}
        fighterBayCapacity={telemetry.combat?.fighterBayCapacity}
        deployedFighterCount={telemetry.combat?.deployedFighterCount}
        fightersRecalling={telemetry.combat?.fightersRecalling}
        onInput={handleTouchInput}
        onSetSpeedMode={handleSetSpeedMode}
        onFireMissile={handleFireMissile}
        onToggleAutoPursuit={handleToggleAutoPursuit}
        onToggleCarrierFighters={handleToggleCarrierFighters}
        onCycleEnemyTarget={handleCycleEnemyTarget}
        onCycleWeapon={handleCycleWeapon}
        onTapCanvas={handleCanvasTap}
        onToggleCruise={handleToggleCruise}
      />

      <FlightHud
        onBoard={openDeck}
        boardLabel={boardLabel} aboardCapital={aboardCapital}
        aboard={!!interior}
        campaign={campaign}
        onMission={handleMission}
        telemetry={telemetry}
        viewportMode={viewport.mode}
        zenMode={!!interior || zenMode || photoMode || mapOpen || networkOpen || hangarOpen || workshopOpen || fleetOpen || systemsOpen || repairOpen || economyOpen || factionsTestOpen}
        photoMode={photoMode}
        touchControlsVisible={touchControlsVisible}
        onlineCount={onlineCount}
        relayConnected={relayStatus === 'connected'}
        credits={progression.cargo.credits}
        onToggleTouchControls={handleToggleTouchControls}
        onToggleGyro={handleToggleGyro}
        onToggleZen={handleToggleZen}
        onEnterPhotoMode={handleEnterPhotoMode}
        onSetSpeedMode={handleSetSpeedMode}
        onToggleAssist={handleToggleAssist}
        onTogglePointerSteer={handleTogglePointerSteer}
        onToggleCameraMode={handleToggleCameraMode}
        onToggleAudio={handleToggleAudio}
        onChangeMusicVolume={handleChangeMusicVolume}
        onChangeSfxVolume={handleChangeSfxVolume}
        onChangeQuality={handleChangeQuality}
        onToggleWebXr={handleToggleWebXr}
        onRecenterWebXr={handleRecenterWebXr}
        onUpdateVrComfort={handleUpdateVrComfort}
        onOpenMap={handleOpenMap}
        onOpenNetwork={handleOpenNetwork}
        onOpenHangar={handleOpenHangar}
        onOpenWorkshop={handleOpenWorkshop}
        onOpenFleet={handleOpenFleet}
        onOpenSystems={handleOpenSystems}
        onOpenRepairBay={handleOpenRepairBay}
        onOpenEconomy={handleOpenEconomy}
        economyNotice={economyNotice}
        repairQueueCount={gameState.repairQueue.length}
        onQuickSwitchShip={handleQuickSwitchShip}
        onToggleCruiserCall={handleToggleCruiserCall}
        onToggleEmergencyRepair={handleToggleEmergencyRepairLive}
        onSetEscortBehavior={handleSetEscortBehavior}
        onSetEscortDistance={handleSetEscortDistance}
        canQuickSwitch={getQuickSwitchEligibleCount(gameState) > 0}
        onOpenFactionsTest={handleOpenFactionsTest}
        onSpawnCombatWave={handleSpawnCombatWave}
        onToggleAutoPursuit={handleToggleAutoPursuit}
        onToggleCarrierFighters={handleToggleCarrierFighters}
        onLaunchHangarCorvettes={handleLaunchHangarCorvettes}
        onSetHangarOrder={handleSetHangarOrder}
        onSetPowerAllocation={handleSetPowerAllocation}
        onSetChargeLaserHold={handleSetChargeLaserHold}
        onRequestFlee={handleRequestFlee}
        onConfirmFlee={handleConfirmFlee}
        onCancelFlee={handleCancelFlee}
        onDismissFleeReport={() => engineRef.current?.dismissFleeReport()}
        onCycleEnemyTarget={handleCycleEnemyTarget}
        onSelectWeapon={handleSelectWeapon}
        onCycleTarget={handleCycleTarget}
        onSelectTarget={handleSelectTarget}
        onSelectAlly={handleSelectAlly}
        onAlignTarget={handleAlignTarget}
        onToggleAutoCruise={handleToggleAutoCruise}
        onTriggerHyperspace={handleTriggerHyperspace}
        onGoToLowOrbit={handleGoToLowOrbit}
        onResetOrigin={handleResetOrigin}
        onOverlayOpenChange={setHudOverlayOpen}
      />

      <MiniRadar
        visible={!interior && !zenMode && !photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && !fleetOpen && !systemsOpen && !repairOpen && !economyOpen && !factionsTestOpen && !hudOverlayOpen && telemetry.hyperspacePhase === 'idle'}
        touchLayout={touchControlsVisible || viewport.mode !== 'desktop'}
        viewportMode={viewport.mode}
        getSnapshot={handleGetMapSnapshot}
        onOpenMap={handleOpenMap}
        remotePilots={remotePilots}
        tacticalBlips={telemetry.combat?.radarBlips}
      />

      {photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && !fleetOpen && !systemsOpen && !repairOpen && (
        photoBarHidden ? (
          <button
            type="button"
            {...tapProps(() => setPhotoBarHidden(false))}
            aria-label="Afficher les contrôles photo"
            className="pointer-events-auto absolute z-30 flex h-11 w-11 touch-manipulation items-center justify-center rounded-full border border-sky-300/35 bg-[#040914]/70 text-sky-100/80 hover:text-white"
            style={{
              bottom: 'var(--hud-edge-b)',
              right: 'var(--hud-edge-r)',
            }}
          >
            <Eye className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <div
            className="pointer-events-auto absolute left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-[6px] border border-sky-300/30 bg-[#050a16]/90 px-3 py-2 shadow-lg max-w-[94vw]"
            style={{ bottom: 'var(--hud-edge-b)' }}
          >
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                {...tapProps(() => handleChangePhotoZoom(photoZoom - 0.2))}
                aria-label="Dézoomer"
                className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-[3px] border border-sky-300/20 text-sky-100 hover:bg-sky-400/15"
              >
                <Minus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <input
                type="range"
                min={0.45}
                max={2.8}
                step={0.05}
                value={photoZoom}
                onChange={(e) => handleChangePhotoZoom(Number(e.target.value))}
                aria-label="Zoom"
                className="w-20 sm:w-28 accent-sky-400 cursor-pointer"
              />
              <button
                type="button"
                {...tapProps(() => handleChangePhotoZoom(photoZoom + 0.2))}
                aria-label="Zoomer"
                className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-[3px] border border-sky-300/20 text-sky-100 hover:bg-sky-400/15"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="hidden sm:inline-block min-w-[36px] text-center font-telemetry text-[11px] text-sky-200/80">
                {photoZoom.toFixed(1)}×
              </span>
            </div>

            <div className="h-6 w-px bg-sky-300/20" aria-hidden="true" />

            <button
              type="button"
              {...tapProps(handleResetPhotoCamera)}
              aria-label="Réinitialiser l'angle"
              title="Réinitialiser l'angle"
              className="flex h-9 items-center gap-1.5 touch-manipulation rounded-[3px] border border-sky-300/20 px-2.5 text-xs text-sky-100 hover:bg-sky-400/15"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Angle</span>
            </button>

            <button
              type="button"
              {...tapProps(handleCapturePhoto)}
              aria-label="Capturer l'image"
              className={`flex h-9 items-center gap-1.5 touch-manipulation rounded-[3px] border px-3 text-xs font-medium transition-colors ${
                photoSavedFlash
                  ? 'border-emerald-300/70 bg-emerald-500/25 text-emerald-100'
                  : 'border-sky-300/55 bg-sky-400/20 text-white hover:bg-sky-400/30'
              }`}
            >
              <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{photoSavedFlash ? 'Enregistrée' : 'Capturer'}</span>
            </button>

            <button
              type="button"
              {...tapProps(() => setPhotoBarHidden(true))}
              aria-label="Masquer la barre"
              title="Masquer la barre"
              className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-[3px] border border-sky-300/20 text-sky-200 hover:bg-sky-400/15 hover:text-white"
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            </button>

            <button
              type="button"
              {...tapProps(handleExitPhotoMode)}
              aria-label="Quitter le mode photo"
              title="Quitter (Échap)"
              className="flex h-9 w-9 touch-manipulation items-center justify-center rounded-[3px] border border-rose-300/30 bg-rose-500/15 text-rose-100 hover:bg-rose-500/25"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )
      )}

      <SpaceMapModal
        open={mapOpen}
        onClose={handleCloseMap}
        getSnapshot={handleGetMapSnapshot}
        onSelectTarget={handleSelectTarget}
        onJumpToTarget={handleJumpToTarget}
        remotePilots={remotePilots}
      />

      <ShipStudioModal
        open={hangarOpen}
        initialBlueprint={editingBlueprint}
        chassis={(gameState.fleet.ships.find(s => s.id === editingShipId) ?? activeFleetShip).shipClass}
        onClose={handleCloseHangar}
        onApply={handleApplyShip}
      />

      <WorkshopModal
        open={workshopOpen}
        progression={progression}
        combat={telemetry.combat}
        discoveredSystems={gameState.progression.discoveredSystems}
        unlockedPlans={gameState.progression.unlockedPlans ?? []}
        captainXp={gameState.progression.captainXp ?? {}}
        enemyAlert={gameState.progression.enemyAlert ?? 0}
        onUnlockPlan={(planId) => {
          const plan = SHIP_BLUEPRINT_PLANS.find((p) => p.id === planId);
          if (!plan) return;
          setGameState((prev) => {
            const totalCapXp = Object.values(prev.progression.captainXp ?? {}).reduce((a, b) => a + b, 0);
            const lvl = computeFleetLevel({
              kills: prev.progression.kills,
              wrecksLooted: prev.progression.wrecksLooted,
              asteroidsMined: prev.progression.asteroidsMined,
              discoveredSystems: prev.progression.discoveredSystems,
              totalCaptainXp: totalCapXp,
            });
            const unlocked = prev.progression.unlockedPlans ?? [];
            const check = canUnlockPlan(plan, {
              cargo: prev.resources,
              fleetLevel: lvl.level,
              kills: prev.progression.kills,
              wrecksLooted: prev.progression.wrecksLooted,
              discoveredSystems: prev.progression.discoveredSystems,
              unlockedPlans: unlocked,
            });
            if (!check.ok) return prev;
            return {
              ...prev,
              resources: spendResources(prev.resources, plan.cost),
              progression: {
                ...prev.progression,
                unlockedPlans: [...unlocked, plan.id],
              },
            };
          });
        }}
        onClose={handleCloseWorkshop}
        onUpgrade={handleUpgrade}
        onRepairHull={handleRepairHull}
        onSelectFleetShip={handleSelectFleetShip}
        onEditFleetShipInHangar={handleEditFleetShipInHangar}
        onCreateFleetShip={handleCreateFleetShip}
        onRenameFleetShip={handleRenameFleetShip}
        onDeleteFleetShip={handleDeleteFleetShip}
        onUnlockFleetSlot={handleUnlockFleetSlot}
        onSpawnCombatWave={handleSpawnCombatWave}
      />

      <FleetManagementModal
        open={fleetOpen}
        gameState={gameState}
        combat={telemetry.combat}
        feedback={fleetFeedback}
        onClearFeedback={handleClearFleetFeedback}
        onClose={handleCloseFleet}
        onSelectFlagship={handleSelectFleetShip}
        onSetAssignment={handleSetShipAssignment}
        onSetRole={handleSetShipRole}
        onAssignCaptain={handleAssignShipCaptain}
        onSetFormation={handleSetFleetFormation}
        onRenameShip={handleRenameFleetShip}
        onBuyShip={handleBuyFleetShip}
        onSellShip={handleSellFleetShip}
        onUnlockSlot={handleUnlockFleetSlot}
        onEditInHangar={handleEditFleetShipInHangar}
        onOpenRepairBay={handleOpenRepairFromFleet}
        escortBehavior={escortBehavior}
        escortDistanceM={escortDistanceM}
        onSetEscortBehavior={handleSetEscortBehavior}
        onSetEscortDistance={handleSetEscortDistance}
      />

      <ShipSystemsModal
        open={systemsOpen}
        shipName={getActiveFleetShip(gameState.fleet).name}
        shipClassLabel={SHIP_CLASSES[getActiveFleetShip(gameState.fleet).shipClass].label}
        hullPct={
          telemetry.combat
            ? (telemetry.combat.hull / Math.max(1, telemetry.combat.maxHull)) * 100
            : getActiveFleetShip(gameState.fleet).hullPct
        }
        subsystems={
          telemetry.combat?.subsystems ??
          getActiveFleetShip(gameState.fleet).subsystems ??
          createFullSubsystems()
        }
        disabledCruiser={
          Boolean(telemetry.combat?.disabledCruiser) ||
          getActiveFleetShip(gameState.fleet).status === 'disabled_cruiser'
        }
        onOpenRepairBay={handleOpenRepairFromSystems}
        onClose={handleCloseSystems}
      />

      <CruiserRepairModal
        open={repairOpen}
        gameState={gameState}
        initialShipId={repairInitialShipId}
        feedback={repairFeedback}
        onClearFeedback={handleClearRepairFeedback}
        onClose={handleCloseRepairBay}
        onRecallToHangar={handleRecallToHangar}
        onRepairSubsystem={handleRepairSubsystem}
        onRepairAll={handleRepairAllSubsystems}
        onSetPriority={handleSetRepairPriority}
        onMoveItem={handleMoveRepairItem}
        onCancelItem={handleCancelRepairItem}
        onClearQueue={handleClearRepairQueue}
        onEmergencyRepair={handleToggleEmergencyRepairShip}
        emergencyRepairShipId={emergencyRepairShipId}
      />

      <EconomyModal
        open={economyOpen}
        gameState={gameState}
        sectorKey={currentSectorKey}
        systemName={telemetry.systemName || gameState.sectors.currentSystemName}
        inCombat={Boolean(telemetry.combat?.inCombat)}
        feedback={economyFeedback}
        onClearFeedback={() => setEconomyFeedback(null)}
        onClose={handleCloseEconomy}
        onExtract={handleExtractSector}
        onRefine={handleRefine}
        onBuyResource={handleBuyMarket}
        onSellResource={handleSellMarket}
        onClaimRescueCorvette={handleClaimRescueCorvette}
        onOpenRepairBay={handleOpenRepairFromEconomy}
      />

      <FactionTestScreen open={factionsTestOpen} onClose={handleCloseFactionsTest} />

      <NetworkPanel
        open={networkOpen}
        onClose={handleCloseNetwork}
        relayStatus={relayStatus}
        relayEnabled={relayEnabled}
        relaySlot={relaySlot}
        room={room}
        callsign={callsign}
        colorIndex={colorIndex}
        pvpEnabled={coopPositionOnly ? false : pvpEnabled}
        coopPositionOnly={coopPositionOnly}
        onToggleCoopPositionOnly={handleToggleCoopPositionOnly}
        remotePilots={remotePilots}
        myLocalPosMeters={myLocalPosMeters}
        onToggleRelay={handleToggleRelay}
        onTogglePvp={handleTogglePvp}
        onChangeRoom={handleChangeRoom}
        onChangeCallsign={handleChangeCallsign}
        onChangeColor={handleChangeColor}
        onTargetAlly={handleTargetAlly}
        onRendezvousAlly={handleRendezvousAlly}
        user={user}
        authReady={authReady}
        authBusy={authBusy}
        syncMessage={syncMessage}
        profile={profile}
        localJumps={gameState.sectors.totalJumps}
        localDiscoveries={gameState.progression.discoveredSystems}
        localKills={gameState.progression.kills}
        localWrecksLooted={gameState.progression.wrecksLooted}
        currentSystemName={telemetry.systemName}
        currentStarType={telemetry.systemStarType}
        currentCoordsLabel={telemetry.coordsCompact}
        quotaStats={quotaStats}
        discoveries={discoveries}
        discoveriesLoading={discoveriesLoading}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onSaveProfile={() => void handleSaveProfile(true)}
        onRecordDiscovery={() => void handleRecordDiscovery()}
        onRefreshDiscoveries={(force) => void handleRefreshDiscoveries(force)}
      />
      </div>
    </main>
  );
}

export default function App() {
  return (
    <CloudErrorBoundary>
      <AstraeaApp />
    </CloudErrorBoundary>
  );
}
