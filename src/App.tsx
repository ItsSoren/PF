/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Camera, Eye, EyeOff, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { FlightHud } from './components/FlightHud';
import { MiniRadar } from './components/MiniRadar';
import { MobileFlightControls } from './components/MobileFlightControls';
import { NetworkPanel } from './components/NetworkPanel';
import { ShipStudioModal } from './components/ShipStudioModal';
import { SpaceMapModal } from './components/SpaceMapModal';
import {
  TacticalReticleOverlay,
  type TacticalReticleHandle,
} from './components/TacticalReticleOverlay';
import { WorkshopModal } from './components/WorkshopModal';
import { useViewportMode } from './hooks/useViewportMode';
import { tapProps } from './utils/tap';
import {
  addResources,
  applyDeathCargoPenalty,
  canAfford,
  computeShipStats,
  decodeCargoCode,
  decodeUpgradesCode,
  encodeCargoCode,
  encodeUpgradesCode,
  formatLootSummary,
  getActiveFleetShip,
  getFleetSlotUnlockCost,
  getRepairCost,
  loadLocalProgression,
  MAX_FLEET_SLOTS,
  MAX_UPGRADE_LEVEL,
  saveLocalProgression,
  spendResources,
  UPGRADE_DEFS,
  type PlayerProgressionState,
  type UpgradeKey,
} from './engine/gameProgression';
import {
  createDefaultBlueprint,
  type CustomShipBlueprint,
  decodeShipCode,
  encodeCloudShipCode,
  encodeShipCode,
  isValidFirestoreShipCode,
  loadLocalShipBlueprint,
  saveLocalShipBlueprint,
} from './engine/shipBlueprint';
import { SpaceEngine } from './engine/spaceEngine';
import type { FlightTelemetry, QualityMode, SpeedMode, TouchFlightInput } from './engine/types';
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
      };
    }
  } catch {
    // ignore storage errors
  }
  return { callsign: 'PILOTE', colorIndex: 0, room: 1, relayEnabled: false };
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
  const relayRef = useRef<TurboWarpCloudClient | null>(null);
  const telemetryRef = useRef<FlightTelemetry>(INITIAL_TELEMETRY);
  const lastJumpCountRef = useRef(0);
  const profileExistsRef = useRef(false);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [zenMode, setZenMode] = useState(false);
  const [photoMode, setPhotoMode] = useState(false);
  const [photoZoom, setPhotoZoom] = useState(1.0);
  const [photoBarHidden, setPhotoBarHidden] = useState(false);
  const [photoSavedFlash, setPhotoSavedFlash] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [hangarOpen, setHangarOpen] = useState(false);
  const [workshopOpen, setWorkshopOpen] = useState(false);
  const [editingShipId, setEditingShipId] = useState<string | null>(null);
  const [pvpEnabled, setPvpEnabled] = useState(false);
  const [progression, setProgression] = useState<PlayerProgressionState>(() =>
    loadLocalProgression(loadLocalShipBlueprint()),
  );
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(() => detectTouchPrimary());
  const [contextLost, setContextLost] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);

  const activeFleetShip = getActiveFleetShip(progression.fleet);
  const shipBlueprint = activeFleetShip.blueprint;
  const editingBlueprint =
    (editingShipId ? progression.fleet.ships.find((s) => s.id === editingShipId)?.blueprint : null) ??
    shipBlueprint;

  // TurboWarp Cloud state (zero Firebase reads/writes)
  const initialPrefs = useRef<LocalCloudPrefs>(loadLocalPrefs());
  const [callsign, setCallsign] = useState(initialPrefs.current.callsign);
  const [colorIndex, setColorIndex] = useState(initialPrefs.current.colorIndex);
  const [room, setRoom] = useState(initialPrefs.current.room);
  const [relayEnabled, setRelayEnabled] = useState(initialPrefs.current.relayEnabled);
  const [relayStatus, setRelayStatus] = useState<RelayStatus>('offline');
  const [relaySlot, setRelaySlot] = useState(-1);
  const [remotePilots, setRemotePilots] = useState<RemotePilot[]>([]);

  // Firebase Auth & quota-safe persistence state
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [profile, setProfile] = useState<PilotProfileData | null>(null);
  const [localDiscoveries, setLocalDiscoveries] = useState(0);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [discoveries, setDiscoveries] = useState<SystemDiscoveryEntry[]>([]);
  const [discoveriesLoading, setDiscoveriesLoading] = useState(false);
  const [quotaStats, setQuotaStats] = useState<SessionQuotaStats>(() => getSessionQuotaStats());

  const callsignRef = useRef(callsign);
  const colorIndexRef = useRef(colorIndex);
  const shipCodeRef = useRef(encodeShipCode(shipBlueprint));
  const cloudShipCodeRef = useRef(encodeCloudShipCode(shipBlueprint));
  const progressionRef = useRef(progression);
  const pvpEnabledRef = useRef(pvpEnabled);
  const hangarOpenRef = useRef(hangarOpen);
  callsignRef.current = callsign;
  colorIndexRef.current = colorIndex;
  shipCodeRef.current = encodeShipCode(shipBlueprint);
  cloudShipCodeRef.current = encodeCloudShipCode(shipBlueprint);
  progressionRef.current = progression;
  pvpEnabledRef.current = pvpEnabled;
  hangarOpenRef.current = hangarOpen;
  telemetryRef.current = telemetry;

  const refreshStats = useCallback(() => {
    setQuotaStats(getSessionQuotaStats());
  }, []);

  const showNotice = useCallback((msg: string) => {
    setSyncMessage(msg);
  }, []);

  // Persist local cloud prefs & combat/fleet progression cleanly
  useEffect(() => {
    saveLocalPrefs({ callsign, colorIndex, room, relayEnabled });
  }, [callsign, colorIndex, room, relayEnabled]);

  useEffect(() => {
    saveLocalProgression(progression);
  }, [progression]);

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
    splash.classList.add('boot-fade');
    const removeTimer = window.setTimeout(() => {
      splash.remove();
    }, 420);
    return () => window.clearTimeout(removeTimer);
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
    // Safety fallback so slow software WebGL never stalls on splash
    const fallbackTimer = window.setTimeout(markReady, 4500);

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
    engine.setCombatCallbacks({
      onLootCollected: (gain) => {
        setProgression((prev) => ({
          ...prev,
          cargo: addResources(prev.cargo, gain),
        }));
      },
      onEnemyDestroyed: () => {
        setProgression((prev) => ({ ...prev, kills: prev.kills + 1 }));
      },
      onWreckLooted: () => {
        setProgression((prev) => ({ ...prev, wrecksLooted: prev.wrecksLooted + 1 }));
      },
      onAsteroidMined: () => {
        setProgression((prev) => ({ ...prev, asteroidsMined: prev.asteroidsMined + 1 }));
      },
      onPlayerDestroyed: () => {
        const cur = progressionRef.current;
        const stats = computeShipStats(cur.upgrades);
        const { remaining, lost } = applyDeathCargoPenalty(cur.cargo, stats.deathCargoLossRate);
        setProgression((prev) => ({ ...prev, cargo: remaining }));
        return { lost, summary: formatLootSummary(lost) };
      },
      onCombatFled: (loss) => {
        setProgression((prev) => ({ ...prev, cargo: spendResources(prev.cargo, loss) }));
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
    });
    engine.setCargoSnapshot(progressionRef.current.cargo);
    engine.setShipUpgrades(progressionRef.current.upgrades);
    engine.setPvpEnabled(pvpEnabledRef.current);

    void engine.init().then(() => {
      const sEl = document.getElementById('boot-splash-status');
      if (sEl) {
        sEl.textContent = 'Synchronisation de la télémétrie…';
      }
      const activeBp = getActiveFleetShip(progressionRef.current.fleet).blueprint;
      if (activeBp.mode === 'custom') {
        engine.setShipBlueprint(activeBp);
      }
      engine.setShipUpgrades(progressionRef.current.upgrades);
      engine.setPvpEnabled(pvpEnabledRef.current);
    });

    engine.setPhotoZoomHandler((z) => {
      setPhotoZoom(z);
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyH') {
        setZenMode((prev) => !prev);
      } else if (e.code === 'KeyM') {
        setMapOpen((prev) => !prev);
      } else if (e.code === 'KeyK') {
        setWorkshopOpen((prev) => !prev);
      } else if (e.code === 'Escape') {
        if (hangarOpenRef.current) {
          // ShipStudioModal handles Escape with unsaved-changes confirmation
          return;
        }
        setPhotoMode(false);
        setPhotoBarHidden(false);
        setMapOpen(false);
        setNetworkOpen(false);
        setWorkshopOpen(false);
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
    engineRef.current?.setPhotoMode(photoMode);
  }, [photoMode]);

  useEffect(() => {
    engineRef.current?.setMapOpen(mapOpen || networkOpen || hangarOpen || workshopOpen);
  }, [mapOpen, networkOpen, hangarOpen, workshopOpen]);

  useEffect(() => {
    engineRef.current?.setShipUpgrades(progression.upgrades);
  }, [progression.upgrades]);

  useEffect(() => {
    engineRef.current?.setCargoSnapshot(progression.cargo);
  }, [progression.cargo]);

  useEffect(() => {
    engineRef.current?.setPvpEnabled(pvpEnabled);
  }, [pvpEnabled]);

  useEffect(() => {
    engineRef.current?.setMyMultiplayerSlot(relaySlot);
  }, [relaySlot]);

  // Keep 3D multiplayer ally beacons synchronized with live TurboWarp state
  useEffect(() => {
    engineRef.current?.updateRemotePilots(remotePilots);
  }, [remotePilots]);

  // Initialize TurboWarp Cloud client
  useEffect(() => {
    const client = new TurboWarpCloudClient((status, slot, peers) => {
      setRelayStatus(status);
      setRelaySlot(slot);
      setRemotePilots(peers);
    }, 3572294);
    relayRef.current = client;

    if (initialPrefs.current.relayEnabled) {
      client.connect(initialPrefs.current.room, initialPrefs.current.callsign);
    }

    const tick = window.setInterval(() => {
      const eng = engineRef.current;
      const snap = eng ? eng.getMapSnapshot() : null;
      const pvp = eng ? eng.getOutboxPvpState() : null;
      const t = telemetryRef.current;
      client.tickBroadcast(
        snap
          ? {
              callsign: callsignRef.current,
              colorIndex: colorIndexRef.current,
              modeCode: MODE_TO_CODE[t.mode],
              shipCode: cloudShipCodeRef.current,
              pvpEnabled: pvp?.pvpEnabled ?? false,
              fireSeq: pvp?.fireSeq ?? 0,
              hitSlot: pvp?.hitSlot ?? 0,
              hitDmg: pvp?.hitDmg ?? 0,
              snap,
            }
          : null,
      );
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
          setLocalDiscoveries((prev) => Math.max(prev, loaded.discoveredCount));
          relayRef.current?.updateIdentity(loaded.callsign);
          if (loaded.shipCode && loaded.shipCode !== '0' && isValidFirestoreShipCode(loaded.shipCode)) {
            const cloudShipCode = loaded.shipCode;
            const localBp = getActiveFleetShip(progressionRef.current.fleet).blueprint;
            if (localBp.mode !== 'custom') {
              const cloudBp = decodeShipCode(cloudShipCode);
              saveLocalShipBlueprint(cloudBp);
              engineRef.current?.setShipBlueprint(cloudBp);
              setProgression((prev) => ({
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
          // Merge cloud combat progression safely
          setProgression((prev) => {
            const cloudUpgrades = loaded.upgradesCode ? decodeUpgradesCode(loaded.upgradesCode) : null;
            const cloudCargo = loaded.cargoCode ? decodeCargoCode(loaded.cargoCode) : null;
            const mergedUpgrades = cloudUpgrades
              ? {
                  lasers: Math.max(prev.upgrades.lasers, cloudUpgrades.lasers),
                  missiles: Math.max(prev.upgrades.missiles, cloudUpgrades.missiles),
                  shields: Math.max(prev.upgrades.shields, cloudUpgrades.shields),
                  hull: Math.max(prev.upgrades.hull, cloudUpgrades.hull),
                  engines: Math.max(prev.upgrades.engines, cloudUpgrades.engines),
                  mining: Math.max(prev.upgrades.mining, cloudUpgrades.mining),
                }
              : prev.upgrades;
            const localCargoTotal =
              prev.cargo.titane + prev.cargo.silicium + prev.cargo.plasma + prev.cargo.quantique + prev.cargo.credits;
            return {
              ...prev,
              upgrades: mergedUpgrades,
              cargo: cloudCargo && localCargoTotal <= 125 ? cloudCargo : prev.cargo,
              kills: Math.max(prev.kills, loaded.kills ?? 0),
              wrecksLooted: Math.max(prev.wrecksLooted, loaded.wrecksLooted ?? 0),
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
      const prog = progressionRef.current;
      const jumps = Math.max(t.sectorJumpCount, profile?.jumps ?? 0);
      const discoveredCount = Math.max(localDiscoveries, profile?.discoveredCount ?? 0);
      const payload: PilotProfileData = {
        uid: user.uid,
        callsign: callsignRef.current,
        colorIndex: colorIndexRef.current,
        jumps,
        discoveredCount,
        lastSystemName: t.systemName,
        lastCoordsLabel: t.coordsCompact,
        shipCode: shipCodeRef.current,
        cargoCode: encodeCargoCode(prog.cargo),
        upgradesCode: encodeUpgradesCode(prog.upgrades),
        kills: Math.max(prog.kills, profile?.kills ?? 0),
        wrecksLooted: Math.max(prog.wrecksLooted, profile?.wrecksLooted ?? 0),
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
    [user, profile, localDiscoveries, refreshStats, showNotice],
  );

  // Throttled auto-save every 10 minutes (skips no-ops) + save on hyperspace jump
  useEffect(() => {
    if (!user) return;
    const timer = window.setInterval(() => {
      void handleSaveProfile(false);
    }, AUTO_SAVE_COOLDOWN_MS);
    return () => window.clearInterval(timer);
  }, [user, handleSaveProfile]);

  useEffect(() => {
    if (!user) return;
    if (telemetry.sectorJumpCount > lastJumpCountRef.current) {
      lastJumpCountRef.current = telemetry.sectorJumpCount;
      void handleSaveProfile(false);
    }
  }, [telemetry.sectorJumpCount, user, handleSaveProfile]);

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
        setLocalDiscoveries((prev) => prev + 1);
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
      const targetId = editingShipId ?? progressionRef.current.fleet.activeId;
      const isEditingActive = targetId === progressionRef.current.fleet.activeId;
      setProgression((prev) => ({
        ...prev,
        fleet: {
          ...prev.fleet,
          ships: prev.fleet.ships.map((s) => (s.id === targetId ? { ...s, blueprint: bp, code } : s)),
        },
      }));
      if (isEditingActive) {
        saveLocalShipBlueprint(bp);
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
    setProgression((prev) => {
      const curLvl = prev.upgrades[key];
      if (curLvl >= MAX_UPGRADE_LEVEL) return prev;
      const def = UPGRADE_DEFS.find((d) => d.key === key);
      if (!def) return prev;
      const cost = def.costForLevel(curLvl + 1);
      if (!cost || !canAfford(prev.cargo, cost)) return prev;
      return {
        ...prev,
        cargo: spendResources(prev.cargo, cost),
        upgrades: {
          ...prev.upgrades,
          [key]: curLvl + 1,
        },
      };
    });
  }, []);

  const handleRepairHull = useCallback(() => {
    const combat = telemetryRef.current.combat;
    const stats = computeShipStats(progressionRef.current.upgrades);
    const hull = combat?.hull ?? stats.maxHull;
    const maxHull = combat?.maxHull ?? stats.maxHull;
    if (hull >= maxHull - 1) return;
    const cost = getRepairCost(1 - hull / Math.max(1, maxHull));
    if (!canAfford(progressionRef.current.cargo, cost)) return;
    setProgression((prev) => ({
      ...prev,
      cargo: spendResources(prev.cargo, cost),
    }));
    engineRef.current?.repairPlayerHull();
  }, []);

  const handleSelectFleetShip = useCallback((shipId: string) => {
    const found = progressionRef.current.fleet.ships.find((s) => s.id === shipId);
    if (!found) return;
    setProgression((prev) => ({
      ...prev,
      fleet: { ...prev.fleet, activeId: shipId },
    }));
    saveLocalShipBlueprint(found.blueprint);
    shipCodeRef.current = encodeShipCode(found.blueprint);
    cloudShipCodeRef.current = encodeCloudShipCode(found.blueprint);
    engineRef.current?.setShipBlueprint(found.blueprint);
  }, []);

  const handleEditFleetShipInHangar = useCallback((shipId: string) => {
    setEditingShipId(shipId);
    setWorkshopOpen(false);
    setHangarOpen(true);
  }, []);

  const handleCreateFleetShip = useCallback(() => {
    const curFleet = progressionRef.current.fleet;
    if (curFleet.ships.length >= curFleet.unlockedSlots) return;
    const newId = `ship-${Date.now()}`;
    const newName = `Vaisseau #${curFleet.ships.length + 1}`;
    const freshBp = createDefaultBlueprint();
    freshBp.mode = 'custom';
    const freshCode = encodeShipCode(freshBp);
    setProgression((prev) => ({
      ...prev,
      fleet: {
        ...prev.fleet,
        activeId: newId,
        ships: [...prev.fleet.ships, { id: newId, name: newName, blueprint: freshBp, code: freshCode }],
      },
    }));
    saveLocalShipBlueprint(freshBp);
    engineRef.current?.setShipBlueprint(freshBp);
    setEditingShipId(newId);
    setWorkshopOpen(false);
    setHangarOpen(true);
  }, []);

  const handleRenameFleetShip = useCallback((shipId: string, name: string) => {
    setProgression((prev) => ({
      ...prev,
      fleet: {
        ...prev.fleet,
        ships: prev.fleet.ships.map((s) => (s.id === shipId ? { ...s, name } : s)),
      },
    }));
  }, []);

  const handleDeleteFleetShip = useCallback((shipId: string) => {
    setProgression((prev) => {
      if (prev.fleet.ships.length <= 1) return prev;
      const nextShips = prev.fleet.ships.filter((s) => s.id !== shipId);
      const nextActiveId =
        prev.fleet.activeId === shipId ? nextShips[0].id : prev.fleet.activeId;
      if (nextActiveId !== prev.fleet.activeId) {
        const nextActive = nextShips[0];
        saveLocalShipBlueprint(nextActive.blueprint);
        engineRef.current?.setShipBlueprint(nextActive.blueprint);
      }
      return {
        ...prev,
        fleet: { ...prev.fleet, activeId: nextActiveId, ships: nextShips },
      };
    });
  }, []);

  const handleUnlockFleetSlot = useCallback(() => {
    setProgression((prev) => {
      if (prev.fleet.unlockedSlots >= MAX_FLEET_SLOTS) return prev;
      const cost = getFleetSlotUnlockCost(prev.fleet.unlockedSlots + 1);
      if (!cost || !canAfford(prev.cargo, cost)) return prev;
      return {
        ...prev,
        cargo: spendResources(prev.cargo, cost),
        fleet: { ...prev.fleet, unlockedSlots: prev.fleet.unlockedSlots + 1 },
      };
    });
  }, []);

  const handleTogglePvp = useCallback(() => setPvpEnabled((prev) => !prev), []);
  const handleSpawnCombatWave = useCallback(() => engineRef.current?.spawnCombatWave(), []);
  const handleToggleAutoPursuit = useCallback(() => engineRef.current?.toggleAutoPursuit(), []);
  const handleToggleCarrierFighters = useCallback(() => engineRef.current?.toggleCarrierFighters(), []);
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

  const handleToggleTouchControls = useCallback(() => setTouchControlsVisible((prev) => !prev), []);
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
  const handleOpenMap = useCallback(() => setMapOpen(true), []);
  const handleCloseMap = useCallback(() => setMapOpen(false), []);
  const handleOpenNetwork = useCallback(() => {
    refreshStats();
    setNetworkOpen(true);
  }, [refreshStats]);
  const handleCloseNetwork = useCallback(() => setNetworkOpen(false), []);
  const handleOpenHangar = useCallback(() => {
    setEditingShipId(progressionRef.current.fleet.activeId);
    setHangarOpen(true);
  }, []);
  const handleCloseHangar = useCallback(() => {
    setHangarOpen(false);
    setEditingShipId(null);
  }, []);
  const handleOpenWorkshop = useCallback(() => setWorkshopOpen(true), []);
  const handleCloseWorkshop = useCallback(() => setWorkshopOpen(false), []);
  const handleGetMapSnapshot = useCallback(() => engineRef.current?.getMapSnapshot() ?? null, []);

  const myLocalPosMeters =
    networkOpen && engineRef.current
      ? engineRef.current.getMapSnapshot().shipLocalFromStar
      : { x: 0, y: 0, z: 0 };

  const onlineCount = relayStatus === 'connected' ? remotePilots.length + (relaySlot >= 0 ? 1 : 0) : 0;

  return (
    <main className="relative h-full w-full overflow-hidden bg-[#03060C]">
      {/* Isolated WebGPU / WebGL2 mount container */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />

      {/* Keep HUD & overlays hidden until the first 3D frame has actually rendered (zero HUD-on-black flash) */}
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-300 ${
          sceneReady ? 'opacity-100' : 'opacity-0'
        }`}
      >
      {/* 60 FPS Canvas 2D Holographic Reticle, Gimbal, Lead-Pip & Tactical Brackets */}
      {sceneReady && !zenMode && !photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && (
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

      <MobileFlightControls
        visible={
          touchControlsVisible &&
          !zenMode &&
          !photoMode &&
          !mapOpen &&
          !networkOpen &&
          !hangarOpen &&
          !workshopOpen &&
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
        telemetry={telemetry}
        viewportMode={viewport.mode}
        zenMode={zenMode || photoMode || mapOpen || networkOpen || hangarOpen || workshopOpen}
        photoMode={photoMode}
        touchControlsVisible={touchControlsVisible}
        onlineCount={onlineCount}
        relayConnected={relayStatus === 'connected'}
        credits={progression.cargo.credits}
        onToggleTouchControls={handleToggleTouchControls}
        onToggleGyro={handleToggleGyro}
        onToggleZen={handleToggleZen}
        onEnterPhotoMode={handleEnterPhotoMode}
        onToggleCruise={handleToggleCruise}
        onSetSpeedMode={handleSetSpeedMode}
        onToggleAssist={handleToggleAssist}
        onTogglePointerSteer={handleTogglePointerSteer}
        onToggleCameraMode={handleToggleCameraMode}
        onToggleAudio={handleToggleAudio}
        onChangeMusicVolume={handleChangeMusicVolume}
        onChangeSfxVolume={handleChangeSfxVolume}
        onChangeQuality={handleChangeQuality}
        onOpenMap={handleOpenMap}
        onOpenNetwork={handleOpenNetwork}
        onOpenHangar={handleOpenHangar}
        onOpenWorkshop={handleOpenWorkshop}
        onSpawnCombatWave={handleSpawnCombatWave}
        onToggleAutoPursuit={handleToggleAutoPursuit}
        onToggleCarrierFighters={handleToggleCarrierFighters}
        onRequestFlee={handleRequestFlee}
        onConfirmFlee={handleConfirmFlee}
        onCancelFlee={handleCancelFlee}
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
      />

      <MiniRadar
        visible={!zenMode && !photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && telemetry.hyperspacePhase === 'idle'}
        touchLayout={touchControlsVisible}
        viewportMode={viewport.mode}
        getSnapshot={handleGetMapSnapshot}
        onOpenMap={handleOpenMap}
        remotePilots={remotePilots}
        tacticalBlips={telemetry.combat?.radarBlips}
      />

      {photoMode && !mapOpen && !networkOpen && !hangarOpen && !workshopOpen && (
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
        onClose={handleCloseHangar}
        onApply={handleApplyShip}
      />

      <WorkshopModal
        open={workshopOpen}
        progression={progression}
        combat={telemetry.combat}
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

      <NetworkPanel
        open={networkOpen}
        onClose={handleCloseNetwork}
        relayStatus={relayStatus}
        relayEnabled={relayEnabled}
        relaySlot={relaySlot}
        room={room}
        callsign={callsign}
        colorIndex={colorIndex}
        pvpEnabled={pvpEnabled}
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
        localJumps={telemetry.sectorJumpCount}
        localDiscoveries={localDiscoveries}
        localKills={progression.kills}
        localWrecksLooted={progression.wrecksLooted}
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
