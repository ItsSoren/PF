/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { FlightHud } from './components/FlightHud';
import { MiniRadar } from './components/MiniRadar';
import { MobileFlightControls } from './components/MobileFlightControls';
import { NetworkPanel } from './components/NetworkPanel';
import { ShipStudioModal } from './components/ShipStudioModal';
import { SpaceMapModal } from './components/SpaceMapModal';
import {
  type CustomShipBlueprint,
  decodeShipCode,
  encodeShipCode,
  loadLocalShipBlueprint,
  saveLocalShipBlueprint,
} from './engine/shipBlueprint';
import { SpaceEngine } from './engine/spaceEngine';
import type { FlightTelemetry, TouchFlightInput } from './engine/types';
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
    console.error('ASTRAEA UI Error:', err, info);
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
  audioEnabled: false,
  cameraMode: 'chase',
  pointerSteer: false,
  gyroEnabled: false,
  activeInput: true,
  backend: 'WebGL2',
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
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SpaceEngine | null>(null);
  const relayRef = useRef<TurboWarpCloudClient | null>(null);
  const telemetryRef = useRef<FlightTelemetry>(INITIAL_TELEMETRY);
  const lastJumpCountRef = useRef(0);
  const profileExistsRef = useRef(false);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [zenMode, setZenMode] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const [hangarOpen, setHangarOpen] = useState(false);
  const [shipBlueprint, setShipBlueprint] = useState<CustomShipBlueprint>(() => loadLocalShipBlueprint());
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(() => detectTouchPrimary());
  const [contextLost, setContextLost] = useState(false);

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
  callsignRef.current = callsign;
  colorIndexRef.current = colorIndex;
  shipCodeRef.current = encodeShipCode(shipBlueprint);
  telemetryRef.current = telemetry;

  const refreshStats = useCallback(() => {
    setQuotaStats(getSessionQuotaStats());
  }, []);

  const showNotice = useCallback((msg: string) => {
    setSyncMessage(msg);
  }, []);

  // Persist local cloud prefs cleanly
  useEffect(() => {
    saveLocalPrefs({ callsign, colorIndex, room, relayEnabled });
  }, [callsign, colorIndex, room, relayEnabled]);

  // Initialize 3D engine
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new SpaceEngine(
      container,
      (data) => setTelemetry(data),
      (lost) => setContextLost(lost),
    );
    engineRef.current = engine;
    void engine.init().then(() => {
      const savedBp = loadLocalShipBlueprint();
      if (savedBp.mode === 'custom') {
        engine.setShipBlueprint(savedBp);
      }
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyH') {
        setZenMode((prev) => !prev);
      } else if (e.code === 'KeyM') {
        setMapOpen((prev) => !prev);
      } else if (e.code === 'Escape') {
        setMapOpen(false);
        setNetworkOpen(false);
        setHangarOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setMapOpen(mapOpen || networkOpen || hangarOpen);
  }, [mapOpen, networkOpen, hangarOpen]);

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
      const t = telemetryRef.current;
      client.tickBroadcast(
        snap
          ? {
              callsign: callsignRef.current,
              colorIndex: colorIndexRef.current,
              modeCode: MODE_TO_CODE[t.mode],
              shipCode: shipCodeRef.current,
              snap,
            }
          : null,
      );
    }, 260);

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
          if (loaded.shipCode && /^1\d{107}$/.test(loaded.shipCode)) {
            const localBp = loadLocalShipBlueprint();
            if (localBp.mode !== 'custom') {
              const cloudBp = decodeShipCode(loaded.shipCode);
              setShipBlueprint(cloudBp);
              saveLocalShipBlueprint(cloudBp);
              engineRef.current?.setShipBlueprint(cloudBp);
            }
          }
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
      };
      setAuthBusy(true);
      try {
        const res = await savePilotProfile(payload, profileExistsRef.current, force);
        refreshStats();
        if (res.quotaHit) {
          showNotice('Quota quotidien Spark atteint — reprise demain (minuit Pacific).');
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
        showNotice('Quota quotidien Spark atteint — reprise demain (minuit Pacific).');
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
      setShipBlueprint(bp);
      saveLocalShipBlueprint(bp);
      shipCodeRef.current = code;
      engineRef.current?.setShipBlueprint(bp);
      if (user && user.emailVerified) {
        void handleSaveProfile(true);
      }
    },
    [user, handleSaveProfile],
  );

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
  const handleToggleCruise = useCallback(() => engineRef.current?.toggleCruise(), []);
  const handleToggleAssist = useCallback(() => engineRef.current?.toggleFlightAssist(), []);
  const handleTogglePointerSteer = useCallback(() => engineRef.current?.togglePointerSteer(), []);
  const handleToggleCameraMode = useCallback(() => engineRef.current?.toggleCameraMode(), []);
  const handleToggleAudio = useCallback(() => {
    engineRef.current?.toggleAudio();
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
  const handleOpenHangar = useCallback(() => setHangarOpen(true), []);
  const handleCloseHangar = useCallback(() => setHangarOpen(false), []);
  const handleGetMapSnapshot = useCallback(() => engineRef.current?.getMapSnapshot() ?? null, []);

  const myLocalPosMeters =
    networkOpen && engineRef.current
      ? engineRef.current.getMapSnapshot().shipLocalFromStar
      : { x: 0, y: 0, z: 0 };

  const onlineCount = relayStatus === 'connected' ? remotePilots.length + (relaySlot >= 0 ? 1 : 0) : 0;

  return (
    <main className="relative h-dvh w-screen overflow-hidden bg-[#04060A] touch-none">
      {/* Isolated WebGPU / WebGL2 mount container */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full touch-none cursor-grab active:cursor-grabbing"
      />

      {contextLost && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#04060A]/90">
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
          !mapOpen &&
          !networkOpen &&
          !hangarOpen &&
          telemetry.hyperspacePhase === 'idle'
        }
        cruiseActive={telemetry.cruiseToggle}
        activeInput={telemetry.activeInput}
        onInput={handleTouchInput}
        onTapCanvas={handleCanvasTap}
        onToggleCruise={handleToggleCruise}
      />

      <FlightHud
        telemetry={telemetry}
        zenMode={zenMode || mapOpen || networkOpen || hangarOpen}
        touchControlsVisible={touchControlsVisible}
        onlineCount={onlineCount}
        relayConnected={relayStatus === 'connected'}
        onToggleTouchControls={handleToggleTouchControls}
        onToggleGyro={handleToggleGyro}
        onToggleZen={handleToggleZen}
        onToggleCruise={handleToggleCruise}
        onToggleAssist={handleToggleAssist}
        onTogglePointerSteer={handleTogglePointerSteer}
        onToggleCameraMode={handleToggleCameraMode}
        onToggleAudio={handleToggleAudio}
        onOpenMap={handleOpenMap}
        onOpenNetwork={handleOpenNetwork}
        onOpenHangar={handleOpenHangar}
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
        visible={!zenMode && !mapOpen && !networkOpen && !hangarOpen && telemetry.hyperspacePhase === 'idle'}
        getSnapshot={handleGetMapSnapshot}
        onOpenMap={handleOpenMap}
        remotePilots={remotePilots}
      />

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
        initialBlueprint={shipBlueprint}
        onClose={handleCloseHangar}
        onApply={handleApplyShip}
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
        remotePilots={remotePilots}
        myLocalPosMeters={myLocalPosMeters}
        onToggleRelay={handleToggleRelay}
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
