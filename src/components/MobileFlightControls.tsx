import {
  Crosshair,
  Flame,
  Focus,
  Gauge,
  OctagonX,
  Plane,
  Rocket,
  Target,
  Zap,
} from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerWeaponId, SpeedMode, TouchFlightInput } from '../engine/types';
import type { ViewportLayoutMode } from '../hooks/useViewportMode';
import { tapProps } from '../utils/tap';

const WEAPON_META: Record<
  PlayerWeaponId,
  { label: string; idleCls: string; iconCls: string }
> = {
  laser: {
    label: 'Laser',
    idleCls: 'border-sky-300/65 bg-sky-400/14 text-sky-100',
    iconCls: 'text-sky-300',
  },
  burst: {
    label: 'Rafale',
    idleCls: 'border-emerald-300/65 bg-emerald-400/14 text-emerald-100',
    iconCls: 'text-emerald-300',
  },
  heavy: {
    label: 'Lourd',
    idleCls: 'border-orange-300/70 bg-orange-400/16 text-orange-100',
    iconCls: 'text-orange-300',
  },
};

interface MobileFlightControlsProps {
  visible: boolean;
  viewportMode?: ViewportLayoutMode;
  speedMode?: SpeedMode;
  autoCruiseActive?: boolean;
  cruiseActive?: boolean;
  activeInput?: boolean;
  brakeActive?: boolean;
  missileAmmo?: number;
  missileLocked?: boolean;
  autoPursuitActive?: boolean;
  hasHostiles?: boolean;
  activeWeapon?: PlayerWeaponId;
  enemyLockIndex?: number;
  enemyTargetCount?: number;
  fighterBayCapacity?: number;
  deployedFighterCount?: number;
  fightersRecalling?: boolean;
  onInput: (partial: Partial<TouchFlightInput>) => void;
  onSetSpeedMode?: (mode: SpeedMode) => void;
  onFireMissile?: () => void;
  onToggleAutoPursuit?: () => void;
  onToggleCarrierFighters?: () => void;
  onCycleEnemyTarget?: () => void;
  onCycleWeapon?: () => void;
  onTapCanvas?: (clientX: number, clientY: number, isTouch: boolean) => void;
  onToggleCruise?: () => void;
}

const STICK_DEADZONE = 0.07;

interface StickData {
  active: boolean;
  pointerId: number | null;
  originX: number;
  originY: number;
  radius: number;
  downTime: number;
  maxDist: number;
}

function createEmptyStick(): StickData {
  return {
    active: false,
    pointerId: null,
    originX: 0,
    originY: 0,
    radius: 76,
    downTime: 0,
    maxDist: 0,
  };
}

function computeStickRadius(isLandscape: boolean, w: number, h: number): number {
  if (isLandscape) {
    return Math.round(Math.min(76, Math.max(58, h * 0.19)));
  }
  return Math.round(Math.min(82, Math.max(66, w * 0.2)));
}

function readSafeEdgePx(varName: string, fallback: number): number {
  if (typeof window === 'undefined' || typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function toLocalClamped(
  clientX: number,
  clientY: number,
  container: HTMLDivElement | null,
  margin: number,
): { ox: number; oy: number; w: number; h: number } {
  const rect = container?.getBoundingClientRect();
  const left = rect ? rect.left : 0;
  const top = rect ? rect.top : 0;
  const w = rect && rect.width > 0 ? rect.width : window.visualViewport?.width ?? window.innerWidth;
  const h = rect && rect.height > 0 ? rect.height : window.visualViewport?.height ?? window.innerHeight;
  const localX = clientX - left;
  const localY = clientY - top;

  const safeL = readSafeEdgePx('--safe-left', 0);
  const safeR = readSafeEdgePx('--safe-right', 0);
  const safeT = readSafeEdgePx('--safe-top', 0);
  const safeB = readSafeEdgePx('--safe-bottom', 0);

  const minX = Math.min(w * 0.45, Math.max(12, safeL + 6) + margin);
  const maxX = Math.max(minX, w - (Math.max(12, safeR + 6) + margin));
  const minY = Math.min(h * 0.45, Math.max(10, safeT + 4) + margin);
  const maxY = Math.max(minY, h - (Math.max(12, safeB + 6) + margin));

  return {
    ox: Math.min(Math.max(localX, minX), maxX),
    oy: Math.min(Math.max(localY, minY), maxY),
    w,
    h,
  };
}

/**
 * Calm, deeply progressive right-stick steering curve:
 * - Comfortable 7% deadzone eliminates resting thumb jitter.
 * - Inner 50% travel maps gently (0..16% output, power 2.2) for surgical aiming & calm turns.
 * - Outer 50% travel smoothly climbs to full turn rate at the rim (power 1.85).
 */
function shapeSteerAxis(v: number): number {
  const abs = Math.abs(v);
  if (abs <= STICK_DEADZONE) return 0;
  const t = (abs - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  const mag =
    t <= 0.5
      ? 0.16 * Math.pow(t / 0.5, 2.2)
      : 0.16 + 0.84 * Math.pow((t - 0.5) / 0.5, 1.85);
  return Math.sign(v) * mag;
}

/**
 * Deadzone-trimmed progressive radial deflection for the left thrust stick.
 * Preserves exact 360° direction while SpaceEngine maps it smoothly to
 * "Lent" (0..1 km/s max) or "Rapide" (unbounded progressive long-haul cruise).
 */
function trimRadialMove(nx: number, ny: number): { mx: number; my: number; mag: number } {
  const r = Math.hypot(nx, ny);
  if (r <= STICK_DEADZONE) {
    return { mx: 0, my: 0, mag: 0 };
  }
  const norm = Math.min(1, (r - STICK_DEADZONE) / (1 - STICK_DEADZONE));
  const scale = norm / r;
  return { mx: nx * scale, my: ny * scale, mag: norm };
}

function MobileFlightControlsInner({
  visible,
  viewportMode = 'mobile-portrait',
  speedMode = 'slow',
  autoCruiseActive = false,
  brakeActive = false,
  missileAmmo = 6,
  missileLocked = false,
  autoPursuitActive = false,
  hasHostiles = false,
  activeWeapon = 'laser',
  enemyLockIndex = 0,
  enemyTargetCount = 0,
  fighterBayCapacity = 0,
  deployedFighterCount = 0,
  fightersRecalling = false,
  onInput,
  onSetSpeedMode,
  onFireMissile,
  onToggleAutoPursuit,
  onToggleCarrierFighters,
  onCycleEnemyTarget,
  onCycleWeapon,
}: MobileFlightControlsProps) {
  const [laserHeld, setLaserHeld] = useState(false);
  const [brakeHeld, setBrakeHeld] = useState(false);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const moveStickRef = useRef<StickData>(createEmptyStick());
  const steerStickRef = useRef<StickData>(createEmptyStick());

  // Direct DOM refs so dragging joysticks causes ZERO React re-renders
  const moveHintRef = useRef<HTMLDivElement | null>(null);
  const moveRingRef = useRef<HTMLDivElement | null>(null);
  const moveKnobRef = useRef<HTMLDivElement | null>(null);
  const steerHintRef = useRef<HTMLDivElement | null>(null);
  const steerRingRef = useRef<HTMLDivElement | null>(null);
  const steerKnobRef = useRef<HTMLDivElement | null>(null);

  const isLandscape = viewportMode === 'mobile-landscape';

  const applyRingVisual = (
    ring: HTMLDivElement | null,
    knob: HTMLDivElement | null,
    hint: HTMLDivElement | null,
    active: boolean,
    ox = 0,
    oy = 0,
    radius = 76,
    dx = 0,
    dy = 0,
  ) => {
    if (hint) {
      hint.style.opacity = active ? '0' : '0.46';
    }
    if (!ring) return;
    if (!active) {
      ring.style.display = 'none';
      return;
    }
    const size = radius * 2 + 12;
    ring.style.display = 'flex';
    ring.style.width = `${size}px`;
    ring.style.height = `${size}px`;
    ring.style.left = `${ox}px`;
    ring.style.top = `${oy}px`;
    if (knob) {
      knob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    }
  };

  const laserPointerIdRef = useRef<number | null>(null);
  const brakePointerIdRef = useRef<number | null>(null);

  const releaseMoveStick = useCallback(() => {
    if (!moveStickRef.current.active) return;
    moveStickRef.current = createEmptyStick();
    applyRingVisual(moveRingRef.current, moveKnobRef.current, moveHintRef.current, false);
    onInput({ moveX: 0, moveY: 0, analogMove: false });
  }, [onInput]);

  const releaseSteerStick = useCallback(() => {
    if (!steerStickRef.current.active) return;
    steerStickRef.current = createEmptyStick();
    applyRingVisual(steerRingRef.current, steerKnobRef.current, steerHintRef.current, false);
    onInput({ steerYaw: 0, steerPitch: 0 });
  }, [onInput]);

  const releaseAllControls = useCallback(() => {
    moveStickRef.current = createEmptyStick();
    steerStickRef.current = createEmptyStick();
    laserPointerIdRef.current = null;
    brakePointerIdRef.current = null;
    applyRingVisual(moveRingRef.current, moveKnobRef.current, moveHintRef.current, false);
    applyRingVisual(steerRingRef.current, steerKnobRef.current, steerHintRef.current, false);
    setLaserHeld(false);
    setBrakeHeld(false);
    onInput({
      moveX: 0,
      moveY: 0,
      analogMove: false,
      steerYaw: 0,
      steerPitch: 0,
      fireLaser: false,
      brake: false,
      boost: false,
      vertical: 0,
      roll: 0,
    });
  }, [onInput]);

  // Release any active stick cleanly if controls become hidden or orientation flips
  useEffect(() => {
    releaseMoveStick();
    releaseSteerStick();
    if (!visible) {
      releaseAllControls();
    }
  }, [visible, viewportMode, releaseMoveStick, releaseSteerStick, releaseAllControls]);

  // Global fail-safe listeners: never allow a stick or held button to stay stuck after touch end/cancel, blur, or OS gesture
  useEffect(() => {
    const onGlobalPointerRelease = (e: PointerEvent) => {
      if (moveStickRef.current.active && moveStickRef.current.pointerId === e.pointerId) {
        releaseMoveStick();
      }
      if (steerStickRef.current.active && steerStickRef.current.pointerId === e.pointerId) {
        releaseSteerStick();
      }
      if (laserPointerIdRef.current !== null && laserPointerIdRef.current === e.pointerId) {
        laserPointerIdRef.current = null;
        setLaserHeld(false);
        onInput({ fireLaser: false });
      }
      if (brakePointerIdRef.current !== null && brakePointerIdRef.current === e.pointerId) {
        brakePointerIdRef.current = null;
        setBrakeHeld(false);
        onInput({ brake: false });
      }
    };
    const onGlobalTouchRelease = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        if (
          moveStickRef.current.active ||
          steerStickRef.current.active ||
          laserPointerIdRef.current !== null ||
          brakePointerIdRef.current !== null
        ) {
          releaseAllControls();
        }
      }
    };
    const onBlurOrHide = () => {
      releaseAllControls();
    };
    const onVisibility = () => {
      if (document.hidden) releaseAllControls();
    };
    window.addEventListener('pointerup', onGlobalPointerRelease, true);
    window.addEventListener('pointercancel', onGlobalPointerRelease, true);
    window.addEventListener('touchend', onGlobalTouchRelease, true);
    window.addEventListener('touchcancel', onGlobalTouchRelease, true);
    window.addEventListener('blur', onBlurOrHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointerup', onGlobalPointerRelease, true);
      window.removeEventListener('pointercancel', onGlobalPointerRelease, true);
      window.removeEventListener('touchend', onGlobalTouchRelease, true);
      window.removeEventListener('touchcancel', onGlobalTouchRelease, true);
      window.removeEventListener('blur', onBlurOrHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [releaseMoveStick, releaseSteerStick, releaseAllControls, onInput]);

  const computeDelta = useCallback(
    (
      originX: number,
      originY: number,
      radius: number,
      clientX: number,
      clientY: number,
    ): { dx: number; dy: number; nx: number; ny: number; dist: number } => {
      const rect = overlayRef.current?.getBoundingClientRect();
      const localX = clientX - (rect ? rect.left : 0);
      const localY = clientY - (rect ? rect.top : 0);
      const rx = localX - originX;
      const ry = localY - originY;
      const dist = Math.hypot(rx, ry);
      const clamped = Math.min(dist, radius);
      const scale = dist > 0.001 ? clamped / dist : 0;
      const dx = rx * scale;
      const dy = ry * scale;
      return {
        dx,
        dy,
        nx: dx / radius,
        ny: dy / radius,
        dist,
      };
    },
    [],
  );

  const onMoveDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (moveStickRef.current.active) {
        releaseMoveStick();
      }
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      const rect = overlayRef.current?.getBoundingClientRect();
      const w = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const h = rect && rect.height > 0 ? rect.height : window.innerHeight;
      const radius = computeStickRadius(isLandscape, w, h);
      const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current, radius + 8);
      moveStickRef.current = {
        active: true,
        pointerId: e.pointerId,
        originX: ox,
        originY: oy,
        radius,
        downTime: performance.now(),
        maxDist: 0,
      };
      applyRingVisual(moveRingRef.current, moveKnobRef.current, moveHintRef.current, true, ox, oy, radius, 0, 0);
      onInput({ moveX: 0, moveY: 0, analogMove: true });
    },
    [isLandscape, releaseMoveStick, onInput],
  );

  const onMoveMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        releaseMoveStick();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const { dx, dy, nx, ny, dist } = computeDelta(cur.originX, cur.originY, cur.radius, e.clientX, e.clientY);
      cur.maxDist = Math.max(cur.maxDist, dist);
      if (moveKnobRef.current) {
        moveKnobRef.current.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      }
      const { mx, my } = trimRadialMove(nx, -ny);
      onInput({
        moveX: mx,
        moveY: my,
        analogMove: true,
      });
    },
    [computeDelta, onInput, releaseMoveStick],
  );

  const onMoveEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      releaseMoveStick();
    },
    [releaseMoveStick],
  );

  const onSteerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (steerStickRef.current.active) {
        releaseSteerStick();
      }
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unavailable
      }
      const rect = overlayRef.current?.getBoundingClientRect();
      const w = rect && rect.width > 0 ? rect.width : window.innerWidth;
      const h = rect && rect.height > 0 ? rect.height : window.innerHeight;
      const radius = computeStickRadius(isLandscape, w, h);
      const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current, radius + 8);
      steerStickRef.current = {
        active: true,
        pointerId: e.pointerId,
        originX: ox,
        originY: oy,
        radius,
        downTime: performance.now(),
        maxDist: 0,
      };
      applyRingVisual(steerRingRef.current, steerKnobRef.current, steerHintRef.current, true, ox, oy, radius, 0, 0);
      onInput({ steerYaw: 0, steerPitch: 0 });
    },
    [isLandscape, releaseSteerStick, onInput],
  );

  const onSteerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        releaseSteerStick();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const { dx, dy, nx, ny, dist } = computeDelta(cur.originX, cur.originY, cur.radius, e.clientX, e.clientY);
      cur.maxDist = Math.max(cur.maxDist, dist);
      if (steerKnobRef.current) {
        steerKnobRef.current.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      }
      onInput({
        steerYaw: shapeSteerAxis(-nx),
        steerPitch: shapeSteerAxis(-ny),
      });
    },
    [computeDelta, onInput, releaseSteerStick],
  );

  const onSteerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
      releaseSteerStick();
    },
    [releaseSteerStick],
  );

  const handleLaser = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      if (down) {
        laserPointerIdRef.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      } else {
        laserPointerIdRef.current = null;
      }
      setLaserHeld(down);
      onInput({ fireLaser: down });
    },
    [onInput],
  );

  const handleBrake = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      if (down) {
        brakePointerIdRef.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      } else {
        brakePointerIdRef.current = null;
      }
      setBrakeHeld(down);
      onInput({ brake: down });
    },
    [onInput],
  );

  const slowModeTap = tapProps(() => onSetSpeedMode?.('slow'));
  const fastModeTap = tapProps(() => onSetSpeedMode?.('fast'));
  const missileTap = tapProps(() => onFireMissile?.());
  const pursuitTap = tapProps(() => onToggleAutoPursuit?.());
  const carrierTap = tapProps(() => onToggleCarrierFighters?.());
  const targetCycleTap = tapProps(() => onCycleEnemyTarget?.());
  const weaponCycleTap = tapProps(() => onCycleWeapon?.());

  if (!visible) return null;

  const isBraking = brakeHeld || brakeActive;
  const wpnMeta = WEAPON_META[activeWeapon] ?? WEAPON_META.laser;
  const targetLocked = enemyLockIndex > 0 && enemyTargetCount > 0;
  const targetLabel = targetLocked
    ? `Cible ${enemyLockIndex}/${enemyTargetCount}`
    : enemyTargetCount > 0
      ? `Cible (${enemyTargetCount})`
      : 'Cible';
  const showCarrierBtn = fighterBayCapacity > 0 && Boolean(onToggleCarrierFighters);
  const showPursuitBtn = Boolean((hasHostiles || autoPursuitActive) && onToggleAutoPursuit);
  const carrierLabel =
    deployedFighterCount > 0
      ? `Rappel ${deployedFighterCount}/${fighterBayCapacity}`
      : `Chasseurs ${fighterBayCapacity}`;
  const carrierCls =
    deployedFighterCount > 0
      ? fightersRecalling
        ? 'border-amber-300/80 bg-amber-400/20 text-amber-100'
        : 'border-cyan-300/85 bg-cyan-400/24 text-cyan-50'
      : 'border-cyan-300/45 bg-sky-500/12 text-sky-100';

  // Symmetrical corner joystick dimensions — strictly separated from combat pad above & open center between them
  const stickWidth = isLandscape ? 'clamp(132px, 24vw, 192px)' : 'clamp(132px, 39vw, 174px)';
  const stickHeight = isLandscape ? 'clamp(82px, 28dvh, 128px)' : 'clamp(104px, 19dvh, 166px)';
  const aboveStickBottom = isLandscape
    ? `calc(var(--hud-edge-b) + ${stickHeight} + 8px)`
    : `calc(var(--hud-edge-b) + ${stickHeight} + 10px)`;

  const isSlowActive = !autoCruiseActive && speedMode === 'slow';
  const isFastActive = !autoCruiseActive && speedMode === 'fast';

  return (
    <div ref={overlayRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden touch-none">
      {/* ====================================================================
          BOTTOM-LEFT CORNER: PROGRESSIVE THRUST JOYSTICK
          ==================================================================== */}
      <div
        data-flight-pad="move"
        onPointerDown={onMoveDown}
        onPointerMove={onMoveMove}
        onPointerUp={onMoveEnd}
        onPointerCancel={onMoveEnd}
        onLostPointerCapture={onMoveEnd}
        aria-label="Zone du joystick de poussée"
        className="pointer-events-auto absolute touch-none flex items-end justify-start p-2"
        style={{
          left: 'var(--hud-edge-l)',
          bottom: 'var(--hud-edge-b)',
          width: stickWidth,
          height: stickHeight,
        }}
      >
        <div
          ref={moveHintRef}
          className="pointer-events-none flex flex-col items-center gap-1 transition-opacity duration-150"
          style={{ opacity: 0.46 }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/55 bg-sky-950/25">
            <div className="absolute h-9 w-9 rounded-full border border-sky-300/20" />
            <div className="h-3.5 w-3.5 rounded-full border border-sky-200/80" />
            <div className="absolute top-1 h-2 w-px bg-sky-300/60" />
            <div className="absolute bottom-1 h-2 w-px bg-sky-300/60" />
            <div className="absolute left-1 h-px w-2 bg-sky-300/60" />
            <div className="absolute right-1 h-px w-2 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">
            {speedMode === 'fast' ? 'Poussée · Rapide' : 'Poussée · ≤1 km/s'}
          </span>
        </div>
      </div>

      {/* ====================================================================
          ABOVE LEFT JOYSTICK: COMPACT "LENT / RAPIDE" SPEED MODE TOGGLE
          Zero overlap with left stick, radar, or center viewport
          ==================================================================== */}
      {onSetSpeedMode && (
        <div
          className="flight-throttle pointer-events-auto absolute z-20 flex items-center gap-1"
          role="group"
          aria-label="Mode de vitesse"
          style={{
            left: 'var(--hud-edge-l)',
            bottom: aboveStickBottom,
          }}
        >
          <button
            type="button"
            aria-pressed={isSlowActive}
            aria-label="Mode Lent : 1 km/s maximum"
            {...slowModeTap}
            className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap ${
              isLandscape ? 'h-8 px-2.5 text-[10px]' : 'h-9 px-2.5 text-[10.5px]'
            } ${
              isSlowActive
                ? 'border-emerald-300/90 bg-emerald-400/24 text-emerald-50'
                : 'border-sky-300/35 text-sky-200/75'
            }`}
          >
            <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Lent</span>
          </button>
          <button
            type="button"
            aria-pressed={isFastActive}
            aria-label="Mode Rapide : trajets longue distance sans limite pratique"
            {...fastModeTap}
            className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] font-medium transition-colors whitespace-nowrap ${
              isLandscape ? 'h-8 px-2.5 text-[10px]' : 'h-9 px-2.5 text-[10.5px]'
            } ${
              isFastActive
                ? 'border-sky-300/95 bg-sky-400/28 text-white holo-glow-cyan'
                : 'border-sky-300/35 text-sky-200/75'
            }`}
          >
            <Rocket className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Rapide</span>
          </button>
        </div>
      )}

      {/* ====================================================================
          BOTTOM-RIGHT CORNER: CALM PROGRESSIVE STEERING JOYSTICK
          Mirrors bottom-left stick; center viewport remains completely clear
          ==================================================================== */}
      <div
        data-flight-pad="steer"
        onPointerDown={onSteerDown}
        onPointerMove={onSteerMove}
        onPointerUp={onSteerEnd}
        onPointerCancel={onSteerEnd}
        onLostPointerCapture={onSteerEnd}
        aria-label="Zone du joystick de direction"
        className="pointer-events-auto absolute touch-none flex items-end justify-end p-2"
        style={{
          right: 'var(--hud-edge-r)',
          bottom: 'var(--hud-edge-b)',
          width: stickWidth,
          height: stickHeight,
        }}
      >
        <div
          ref={steerHintRef}
          className="pointer-events-none flex flex-col items-center gap-1 transition-opacity duration-150"
          style={{ opacity: 0.46 }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/55 bg-sky-950/25">
            <div className="absolute h-7 w-7 rounded-full border border-sky-300/25" />
            <div className="h-3 w-3 rounded-full border border-sky-200/80" />
            <div className="absolute top-1 h-2 w-px bg-sky-300/60" />
            <div className="absolute bottom-1 h-2 w-px bg-sky-300/60" />
            <div className="absolute left-1 h-px w-2 bg-sky-300/60" />
            <div className="absolute right-1 h-px w-2 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">
            Direction
          </span>
        </div>
      </div>

      {/* ====================================================================
          ABOVE RIGHT JOYSTICK: COMBAT & BRAKE CLUSTER (ZERO OVERLAP)
          Strictly docked above the right joystick's top boundary
          ==================================================================== */}
      <div
        className={`flight-pad pointer-events-auto absolute z-20 grid grid-cols-2 ${isLandscape ? 'gap-1 w-[150px]' : 'gap-1.5 w-[154px]'}`}
        style={{
          right: 'var(--hud-edge-r)',
          bottom: aboveStickBottom,
        }}
      >
        {(showCarrierBtn || showPursuitBtn) && (
          <>
            {showCarrierBtn && (
              <button
                type="button"
                aria-label="Déployer ou rappeler les chasseurs"
                aria-pressed={deployedFighterCount > 0 && !fightersRecalling}
                {...carrierTap}
                className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-medium transition-colors whitespace-nowrap ${
                  showPursuitBtn ? '' : 'col-span-2'
                } ${isLandscape ? 'h-7 text-[9.5px]' : 'h-8 text-[10px]'} ${carrierCls}`}
              >
                <Plane className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{carrierLabel}</span>
              </button>
            )}
            {showPursuitBtn && (
              <button
                type="button"
                aria-label="Activer ou désactiver la poursuite automatique"
                aria-pressed={autoPursuitActive}
                {...pursuitTap}
                className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-medium transition-colors whitespace-nowrap ${
                  showCarrierBtn ? '' : 'col-span-2'
                } ${isLandscape ? 'h-7 text-[9.5px]' : 'h-8 text-[10px]'} ${
                  autoPursuitActive
                    ? 'border-sky-300/85 bg-sky-400/24 text-white holo-glow-cyan'
                    : 'border-rose-400/50 text-rose-200'
                }`}
              >
                <Target className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Poursuite</span>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          aria-label="Verrouiller ou changer de cible ennemie"
          aria-pressed={targetLocked}
          {...targetCycleTap}
          className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-semibold transition-colors whitespace-nowrap ${
            isLandscape ? 'h-8 text-[9.5px]' : 'h-9 text-[10px]'
          } ${
            targetLocked
              ? 'border-rose-300/90 bg-rose-500/26 text-rose-50'
              : enemyTargetCount > 0 || hasHostiles
                ? 'border-amber-300/70 bg-amber-400/14 text-amber-100'
                : 'border-sky-300/35 text-sky-200/80'
          }`}
        >
          <Focus className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{targetLabel}</span>
        </button>

        <button
          type="button"
          aria-label="Changer d'arme principale"
          {...weaponCycleTap}
          className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-semibold transition-colors whitespace-nowrap ${
            isLandscape ? 'h-8 text-[9.5px]' : 'h-9 text-[10px]'
          } ${wpnMeta.idleCls}`}
        >
          <Zap className={`h-3 w-3 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
          <span className="truncate">{wpnMeta.label}</span>
        </button>

        <button
          type="button"
          aria-label="Frein d'urgence"
          aria-pressed={isBraking}
          onPointerDown={handleBrake(true)}
          onPointerUp={handleBrake(false)}
          onPointerCancel={handleBrake(false)}
          onLostPointerCapture={handleBrake(false)}
          onPointerLeave={handleBrake(false, true)}
          className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-display font-semibold tracking-[0.08em] uppercase transition-colors whitespace-nowrap ${
            isLandscape ? 'h-8 text-[9.5px]' : 'h-9 text-[10px]'
          } ${
            isBraking
              ? 'border-amber-300 bg-amber-400/32 text-amber-50 holo-glow-amber'
              : 'border-amber-300/50 text-amber-200'
          }`}
        >
          <OctagonX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Frein</span>
        </button>

        <button
          type="button"
          aria-label="Lancer un missile guidé"
          {...missileTap}
          className={`hud-holo flex touch-none items-center justify-center gap-1 rounded-[3px] px-1.5 font-telemetry font-medium transition-colors whitespace-nowrap ${
            isLandscape ? 'h-8 text-[9.5px]' : 'h-9 text-[10.5px]'
          } ${
            missileLocked
              ? 'border-amber-300/85 bg-amber-400/24 text-amber-50 holo-glow-amber'
              : 'border-amber-300/35 text-amber-200'
          }`}
        >
          <Flame className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>MSL {missileAmmo}</span>
        </button>

        <button
          type="button"
          aria-label={`Tir ${wpnMeta.label}`}
          onPointerDown={handleLaser(true)}
          onPointerUp={handleLaser(false)}
          onPointerCancel={handleLaser(false)}
          onLostPointerCapture={handleLaser(false)}
          onPointerLeave={handleLaser(false, true)}
          className={`hud-holo col-span-2 flex touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 font-display font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
            isLandscape ? 'h-9 text-[11px]' : 'h-11 text-[11.5px]'
          } ${
            laserHeld
              ? 'border-sky-200 bg-sky-400/30 text-white holo-glow-cyan'
              : 'border-sky-300/60 text-sky-100'
          }`}
        >
          <Crosshair className={`h-3.5 w-3.5 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
          <span>Feu</span>
        </button>
      </div>

      {/* Spawned Long-Travel Left Progressive Joystick (ref-driven, zero re-renders on drag) */}
      <div
        ref={moveRingRef}
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/60 bg-[#051224]/45 shadow-[inset_0_0_24px_rgba(56,189,248,0.16)]"
        style={{ display: 'none' }}
      >
        <div className="absolute h-[74%] w-[74%] rounded-full border border-dashed border-sky-200/26" />
        <div className="absolute h-[36%] w-[36%] rounded-full border border-emerald-300/35" />
        <div className="absolute top-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute bottom-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute left-2 h-px w-2.5 bg-sky-200/45" />
        <div className="absolute right-2 h-px w-2.5 bg-sky-200/45" />
        <div
          ref={moveKnobRef}
          className="h-9 w-9 rounded-full border-2 border-sky-200 bg-sky-400/28 shadow-[0_0_16px_rgba(56,189,248,0.5)] will-change-transform"
        />
      </div>

      {/* Spawned Long-Travel Right Precision Steering Joystick (ref-driven, zero re-renders on drag) */}
      <div
        ref={steerRingRef}
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/60 bg-[#051224]/45 shadow-[inset_0_0_24px_rgba(56,189,248,0.16)]"
        style={{ display: 'none' }}
      >
        <div className="absolute h-[50%] w-[50%] rounded-full border border-sky-200/32" />
        <div className="absolute h-3.5 w-3.5 rounded-full border border-sky-300/45" />
        <div className="absolute top-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute bottom-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute left-2 h-px w-2.5 bg-sky-200/45" />
        <div className="absolute right-2 h-px w-2.5 bg-sky-200/45" />
        <div
          ref={steerKnobRef}
          className="h-9 w-9 rounded-full border-2 border-sky-200 bg-sky-400/28 shadow-[0_0_16px_rgba(56,189,248,0.5)] will-change-transform"
        />
      </div>
    </div>
  );
}

export const MobileFlightControls = memo(MobileFlightControlsInner);
