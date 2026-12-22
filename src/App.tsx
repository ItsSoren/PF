/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { FlightHud } from './components/FlightHud';
import { MobileFlightControls } from './components/MobileFlightControls';
import { SpaceMapModal } from './components/SpaceMapModal';
import { SpaceEngine } from './engine/spaceEngine';
import type { FlightTelemetry, TouchFlightInput } from './engine/types';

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

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<SpaceEngine | null>(null);

  const [telemetry, setTelemetry] = useState<FlightTelemetry>(INITIAL_TELEMETRY);
  const [zenMode, setZenMode] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(() => detectTouchPrimary());
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new SpaceEngine(
      container,
      (data) => setTelemetry(data),
      (lost) => setContextLost(lost),
    );
    engineRef.current = engine;
    void engine.init();

    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'KeyH') {
        setZenMode((prev) => !prev);
      } else if (e.code === 'KeyM') {
        setMapOpen((prev) => !prev);
      } else if (e.code === 'Escape') {
        setMapOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleTouchInput = useCallback((partial: Partial<TouchFlightInput>) => {
    engineRef.current?.setTouchInput(partial);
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
  const handleTriggerHyperspace = useCallback(() => engineRef.current?.triggerHyperspaceJump(), []);
  const handleJumpToTarget = useCallback((id: string) => {
    engineRef.current?.selectTargetById(id);
    engineRef.current?.triggerHyperspaceJump();
  }, []);
  const handleGoToLowOrbit = useCallback(() => engineRef.current?.goToLowOrbit(), []);
  const handleResetOrigin = useCallback(() => engineRef.current?.resetToOrigin(), []);
  const handleOpenMap = useCallback(() => setMapOpen(true), []);
  const handleCloseMap = useCallback(() => setMapOpen(false), []);
  const handleGetMapSnapshot = useCallback(() => engineRef.current?.getMapSnapshot() ?? null, []);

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
        visible={touchControlsVisible && !zenMode && !mapOpen && telemetry.hyperspacePhase === 'idle'}
        cruiseActive={telemetry.cruiseToggle}
        activeInput={telemetry.activeInput}
        onInput={handleTouchInput}
        onToggleCruise={handleToggleCruise}
      />

      <FlightHud
        telemetry={telemetry}
        zenMode={zenMode || mapOpen}
        touchControlsVisible={touchControlsVisible}
        onToggleTouchControls={handleToggleTouchControls}
        onToggleGyro={handleToggleGyro}
        onToggleZen={handleToggleZen}
        onToggleCruise={handleToggleCruise}
        onToggleAssist={handleToggleAssist}
        onTogglePointerSteer={handleTogglePointerSteer}
        onToggleCameraMode={handleToggleCameraMode}
        onToggleAudio={handleToggleAudio}
        onOpenMap={handleOpenMap}
        onCycleTarget={handleCycleTarget}
        onSelectTarget={handleSelectTarget}
        onTriggerHyperspace={handleTriggerHyperspace}
        onGoToLowOrbit={handleGoToLowOrbit}
        onResetOrigin={handleResetOrigin}
      />

      <SpaceMapModal
        open={mapOpen}
        onClose={handleCloseMap}
        getSnapshot={handleGetMapSnapshot}
        onSelectTarget={handleSelectTarget}
        onJumpToTarget={handleJumpToTarget}
      />
    </main>
  );
}
