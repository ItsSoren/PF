import {
  Crosshair,
  Flame,
  Focus,
  OctagonX,
  Plane,
  Target,
  Zap,
} from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { PlayerWeaponId, TouchFlightInput } from '../engine/types';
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
  onFireMissile?: () => void;
  onToggleAutoPursuit?: () => void;
  onToggleCarrierFighters?: () => void;
  onCycleEnemyTarget?: () => void;
  onCycleWeapon?: () => void;
  onTapCanvas?: (clientX: number, clientY: number, isTouch: boolean) => void;
  onToggleCruise?: () => void;
}

const STICK_DEADZONE = 0.045;
const TAP_MAX_DIST = 14;
const TAP_MAX_MS = 340;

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
    radius: 74,
    downTime: 0,
    maxDist: 0,
  };
}

function computeStickRadius(isLandscape: boolean, w: number, h: number): number {
  if (isLandscape) {
    return Math.round(Math.min(78, Math.max(58, h * 0.21)));
  }
  return Math.round(Math.min(84, Math.max(66, w * 0.21)));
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
  const safeM = Math.min(margin, Math.floor(Math.min(w, h) * 0.45));
  return {
    ox: Math.min(Math.max(localX, safeM), Math.max(safeM, w - safeM)),
    oy: Math.min(Math.max(localY, safeM), Math.max(safeM, h - safeM)),
    w,
    h,
  };
}

/**
 * Dual-zone right-stick rotation curve:
 * - Tight deadzone (0.045) for a crisp, stable center.
 * - Gentle surgical micro-aim from 0..0.42 of active travel.
 * - Brisk, responsive turn-rate climb from 0.42..1.0.
 */
function shapeSteerAxis(v: number): number {
  const abs = Math.abs(v);
  if (abs <= STICK_DEADZONE) return 0;
  const t = (abs - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  const mag =
    t <= 0.42
      ? 0.28 * Math.pow(t / 0.42, 1.55)
      : 0.28 + 0.72 * Math.pow((t - 0.42) / 0.58, 1.12);
  return Math.sign(v) * mag;
}

/**
 * Deadzone-trimmed radial deflection for the progressive left stick.
 * Preserves exact direction while allowing spaceEngine to map a few mm -> few m/s
 * and full several-cm travel -> near light speed (0.95 c).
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
  onFireMissile,
  onToggleAutoPursuit,
  onToggleCarrierFighters,
  onCycleEnemyTarget,
  onCycleWeapon,
  onTapCanvas,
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
    radius = 74,
    dx = 0,
    dy = 0,
  ) => {
    if (hint) {
      hint.style.opacity = active ? '0' : '0.42';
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

  // Release any active stick cleanly if controls become hidden or orientation flips
  useEffect(() => {
    if (moveStickRef.current.active) {
      moveStickRef.current = createEmptyStick();
      applyRingVisual(moveRingRef.current, moveKnobRef.current, moveHintRef.current, false);
      onInput({ moveX: 0, moveY: 0, analogMove: false });
    }
    if (steerStickRef.current.active) {
      steerStickRef.current = createEmptyStick();
      applyRingVisual(steerRingRef.current, steerKnobRef.current, steerHintRef.current, false);
      onInput({ steerYaw: 0, steerPitch: 0 });
    }
    if (!visible) {
      setLaserHeld(false);
      setBrakeHeld(false);
      onInput({ fireLaser: false, brake: false, vertical: 0, roll: 0, analogMove: false });
    }
  }, [visible, viewportMode, onInput]);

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
      if (moveStickRef.current.active) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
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
      const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current, radius + 12);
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
    },
    [isLandscape],
  );

  const onMoveMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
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
    [computeDelta, onInput],
  );

  const onMoveEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const wasTap =
        e.type === 'pointerup' &&
        cur.maxDist < TAP_MAX_DIST &&
        performance.now() - cur.downTime < TAP_MAX_MS;
      moveStickRef.current = createEmptyStick();
      applyRingVisual(moveRingRef.current, moveKnobRef.current, moveHintRef.current, false);
      onInput({ moveX: 0, moveY: 0, analogMove: false });
      if (wasTap && onTapCanvas) {
        onTapCanvas(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    },
    [onInput, onTapCanvas],
  );

  const onSteerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (steerStickRef.current.active) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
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
      const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current, radius + 12);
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
    },
    [isLandscape],
  );

  const onSteerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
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
    [computeDelta, onInput],
  );

  const onSteerEnd = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const wasTap =
        e.type === 'pointerup' &&
        cur.maxDist < TAP_MAX_DIST &&
        performance.now() - cur.downTime < TAP_MAX_MS;
      steerStickRef.current = createEmptyStick();
      applyRingVisual(steerRingRef.current, steerKnobRef.current, steerHintRef.current, false);
      onInput({ steerYaw: 0, steerPitch: 0 });
      if (wasTap && onTapCanvas) {
        onTapCanvas(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    },
    [onInput, onTapCanvas],
  );

  const handleLaser = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.preventDefault();
      e.stopPropagation();
      if (down) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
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
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      setBrakeHeld(down);
      onInput({ brake: down });
    },
    [onInput],
  );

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

  return (
    <div ref={overlayRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden touch-none">
      {/* ====================================================================
          DEDICATED NON-OVERLAPPING JOYSTICK HIT ZONES
          - Strictly kept below header / target bar / radar
          - Strictly separated from right-edge Combat & Brake Pad
          ==================================================================== */}

      {/* Left Progressive Thrust/Strafe Joystick Zone */}
      <div
        onPointerDown={onMoveDown}
        onPointerMove={onMoveMove}
        onPointerUp={onMoveEnd}
        onPointerCancel={onMoveEnd}
        aria-label="Zone du joystick de poussée"
        className="pointer-events-auto absolute touch-none flex items-end justify-start p-3"
        style={
          isLandscape
            ? {
                left: 'var(--safe-left)',
                width: '36%',
                bottom: 'calc(10px + var(--safe-bottom))',
                height: '52%',
              }
            : {
                left: 'var(--safe-left)',
                width: '44%',
                bottom: 'calc(12px + var(--safe-bottom))',
                height: '40%',
              }
        }
      >
        <div
          ref={moveHintRef}
          className="pointer-events-none ml-2 mb-2 flex flex-col items-center gap-1 transition-opacity duration-150"
          style={{ opacity: 0.42 }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/55 bg-sky-950/25">
            <div className="absolute h-9 w-9 rounded-full border border-sky-300/20" />
            <div className="h-3.5 w-3.5 rounded-full border border-sky-200/80" />
            <div className="absolute h-2 w-px top-1 bg-sky-300/60" />
            <div className="absolute h-2 w-px bottom-1 bg-sky-300/60" />
            <div className="absolute w-2 h-px left-1 bg-sky-300/60" />
            <div className="absolute w-2 h-px right-1 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">
            Poussée
          </span>
        </div>
      </div>

      {/* Inner-Right Steering Joystick Zone (stops cleanly BEFORE right-side combat/brake pad) */}
      <div
        onPointerDown={onSteerDown}
        onPointerMove={onSteerMove}
        onPointerUp={onSteerEnd}
        onPointerCancel={onSteerEnd}
        aria-label="Zone du joystick de direction"
        className="pointer-events-auto absolute touch-none flex items-end justify-center p-3"
        style={
          isLandscape
            ? {
                left: '40%',
                right: 'calc(180px + var(--safe-right))',
                bottom: 'calc(10px + var(--safe-bottom))',
                height: '52%',
              }
            : {
                left: '45%',
                right: 'calc(112px + var(--safe-right))',
                bottom: 'calc(12px + var(--safe-bottom))',
                height: '40%',
              }
        }
      >
        <div
          ref={steerHintRef}
          className="pointer-events-none mb-2 flex flex-col items-center gap-1 transition-opacity duration-150"
          style={{ opacity: 0.42 }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/55 bg-sky-950/25">
            <div className="absolute h-7 w-7 rounded-full border border-sky-300/25" />
            <div className="h-3 w-3 rounded-full border border-sky-200/80" />
            <div className="absolute h-2 w-px top-1 bg-sky-300/60" />
            <div className="absolute h-2 w-px bottom-1 bg-sky-300/60" />
            <div className="absolute w-2 h-px left-1 bg-sky-300/60" />
            <div className="absolute w-2 h-px right-1 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">
            Direction
          </span>
        </div>
      </div>

      {/* Spawned Long-Travel Left Progressive Joystick (ref-driven, zero re-renders on drag) */}
      <div
        ref={moveRingRef}
        className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/60 bg-[#051224]/45 shadow-[inset_0_0_24px_rgba(56,189,248,0.16)]"
        style={{ display: 'none' }}
      >
        {/* Outer relativistic range ring (~80%) */}
        <div className="absolute h-[80%] w-[80%] rounded-full border border-dashed border-violet-300/28" />
        {/* Mid cruise range ring (~54%) */}
        <div className="absolute h-[54%] w-[54%] rounded-full border border-sky-200/22" />
        {/* Inner precision maneuver zone (~26%) */}
        <div className="absolute h-[26%] w-[26%] rounded-full border border-emerald-300/35" />
        {/* Center hairline ticks */}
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
        {/* Inner surgical aim ring (~40%) */}
        <div className="absolute h-[42%] w-[42%] rounded-full border border-sky-200/32" />
        {/* Fine center deadzone marker */}
        <div className="absolute h-3 w-3 rounded-full border border-sky-300/45" />
        <div className="absolute top-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute bottom-2 h-2.5 w-px bg-sky-200/45" />
        <div className="absolute left-2 h-px w-2.5 bg-sky-200/45" />
        <div className="absolute right-2 h-px w-2.5 bg-sky-200/45" />
        <div
          ref={steerKnobRef}
          className="h-9 w-9 rounded-full border-2 border-sky-200 bg-sky-400/28 shadow-[0_0_16px_rgba(56,189,248,0.5)] will-change-transform"
        />
      </div>

      {/* ====================================================================
          EXCLUSIVE RIGHT-SIDE COMBAT & BRAKE PAD (Zero joystick overlap)
          ==================================================================== */}
      {isLandscape ? (
        <div
          className="pointer-events-auto absolute z-20 grid grid-cols-2 gap-1.5"
          style={{
            right: 'calc(10px + var(--safe-right))',
            bottom: 'calc(12px + var(--safe-bottom))',
          }}
        >
          {showCarrierBtn && (
            <button
              type="button"
              aria-label="Déployer ou rappeler les chasseurs"
              aria-pressed={deployedFighterCount > 0 && !fightersRecalling}
              {...carrierTap}
              className={`hud-holo col-span-2 flex h-9 touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-medium transition-colors whitespace-nowrap ${carrierCls}`}
            >
              <Plane className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{carrierLabel}</span>
            </button>
          )}

          {(hasHostiles || autoPursuitActive) && onToggleAutoPursuit ? (
            <button
              type="button"
              aria-label="Activer ou désactiver la poursuite automatique"
              aria-pressed={autoPursuitActive}
              {...pursuitTap}
              className={`hud-holo col-span-2 flex h-9 touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                autoPursuitActive
                  ? 'border-sky-300/85 bg-sky-400/24 text-white holo-glow-cyan'
                  : 'border-rose-400/50 text-rose-200'
              }`}
            >
              <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Poursuite auto</span>
            </button>
          ) : null}

          <button
            type="button"
            aria-label="Verrouiller ou changer de cible ennemie"
            aria-pressed={targetLocked}
            {...targetCycleTap}
            className={`hud-holo flex h-10 min-w-[78px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 text-[10px] font-semibold transition-colors whitespace-nowrap ${
              targetLocked
                ? 'border-rose-300/90 bg-rose-500/26 text-rose-50'
                : enemyTargetCount > 0 || hasHostiles
                  ? 'border-amber-300/70 bg-amber-400/14 text-amber-100'
                  : 'border-sky-300/35 text-sky-200/80'
            }`}
          >
            <Focus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{targetLabel}</span>
          </button>

          <button
            type="button"
            aria-label="Changer d'arme principale"
            {...weaponCycleTap}
            className={`hud-holo flex h-10 min-w-[78px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 text-[10px] font-semibold transition-colors whitespace-nowrap ${wpnMeta.idleCls}`}
          >
            <Zap className={`h-3.5 w-3.5 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
            <span>{wpnMeta.label}</span>
          </button>

          <button
            type="button"
            aria-label="Frein d'urgence"
            aria-pressed={isBraking}
            onPointerDown={handleBrake(true)}
            onPointerUp={handleBrake(false)}
            onPointerCancel={handleBrake(false)}
            onPointerLeave={handleBrake(false, true)}
            className={`hud-holo col-span-2 flex h-10 touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 font-display text-[11px] font-semibold tracking-[0.1em] uppercase transition-colors whitespace-nowrap ${
              isBraking
                ? 'border-amber-300 bg-amber-400/32 text-amber-50 holo-glow-amber'
                : 'border-amber-300/50 text-amber-200'
            }`}
          >
            <OctagonX className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isBraking ? 'Freinage' : 'Frein'}</span>
          </button>

          <button
            type="button"
            aria-label="Lancer un missile guidé"
            {...missileTap}
            className={`hud-holo flex h-11 min-w-[78px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 font-telemetry text-[10.5px] font-medium transition-colors whitespace-nowrap ${
              missileLocked
                ? 'border-amber-300/85 bg-amber-400/24 text-amber-50 holo-glow-amber'
                : 'border-amber-300/35 text-amber-200'
            }`}
          >
            <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>MSL {missileAmmo}</span>
          </button>

          <button
            type="button"
            aria-label={`Tir ${wpnMeta.label}`}
            onPointerDown={handleLaser(true)}
            onPointerUp={handleLaser(false)}
            onPointerCancel={handleLaser(false)}
            onPointerLeave={handleLaser(false, true)}
            className={`hud-holo flex h-11 min-w-[78px] touch-none items-center justify-center gap-1 rounded-[3px] px-2.5 font-display text-[11.5px] font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
              laserHeld
                ? 'border-sky-200 bg-sky-400/30 text-white holo-glow-cyan'
                : 'border-sky-300/60 text-sky-100'
            }`}
          >
            <Crosshair className={`h-3.5 w-3.5 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
            <span>Feu</span>
          </button>
        </div>
      ) : (
        <div
          className="pointer-events-auto absolute z-20 flex flex-col items-end gap-1.5"
          style={{
            right: 'calc(10px + var(--safe-right))',
            bottom: 'calc(16px + var(--safe-bottom))',
          }}
        >
          {showCarrierBtn && (
            <button
              type="button"
              aria-label="Déployer ou rappeler les chasseurs"
              aria-pressed={deployedFighterCount > 0 && !fightersRecalling}
              {...carrierTap}
              className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-medium transition-colors whitespace-nowrap ${carrierCls}`}
            >
              <Plane className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{carrierLabel}</span>
            </button>
          )}

          {(hasHostiles || autoPursuitActive) && onToggleAutoPursuit && (
            <button
              type="button"
              aria-label="Activer ou désactiver la poursuite automatique"
              aria-pressed={autoPursuitActive}
              {...pursuitTap}
              className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                autoPursuitActive
                  ? 'border-sky-300/85 bg-sky-400/24 text-white holo-glow-cyan'
                  : 'border-rose-400/50 text-rose-200'
              }`}
            >
              <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Poursuite</span>
            </button>
          )}

          <button
            type="button"
            aria-label="Verrouiller ou changer de cible ennemie"
            aria-pressed={targetLocked}
            {...targetCycleTap}
            className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-semibold transition-colors whitespace-nowrap ${
              targetLocked
                ? 'border-rose-300/90 bg-rose-500/26 text-rose-50'
                : enemyTargetCount > 0 || hasHostiles
                  ? 'border-amber-300/70 bg-amber-400/14 text-amber-100'
                  : 'border-sky-300/35 text-sky-200/80'
            }`}
          >
            <Focus className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{targetLabel}</span>
          </button>

          <button
            type="button"
            aria-label="Changer d'arme principale"
            {...weaponCycleTap}
            className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[10.5px] font-semibold transition-colors whitespace-nowrap ${wpnMeta.idleCls}`}
          >
            <Zap className={`h-3.5 w-3.5 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
            <span>{wpnMeta.label}</span>
          </button>

          <button
            type="button"
            aria-label="Frein d'urgence"
            aria-pressed={isBraking}
            onPointerDown={handleBrake(true)}
            onPointerUp={handleBrake(false)}
            onPointerCancel={handleBrake(false)}
            onPointerLeave={handleBrake(false, true)}
            className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 font-display text-[11px] font-semibold tracking-[0.1em] uppercase transition-colors whitespace-nowrap ${
              isBraking
                ? 'border-amber-300 bg-amber-400/32 text-amber-50 holo-glow-amber'
                : 'border-amber-300/50 text-amber-200'
            }`}
          >
            <OctagonX className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Frein</span>
          </button>

          <button
            type="button"
            aria-label="Lancer un missile guidé"
            {...missileTap}
            className={`hud-holo flex h-10 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 font-telemetry text-[11px] font-medium transition-colors whitespace-nowrap ${
              missileLocked
                ? 'border-amber-300/85 bg-amber-400/22 text-amber-50 holo-glow-amber'
                : 'border-amber-300/35 text-amber-200'
            }`}
          >
            <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>MSL {missileAmmo}</span>
          </button>

          <button
            type="button"
            aria-label={`Tir ${wpnMeta.label}`}
            onPointerDown={handleLaser(true)}
            onPointerUp={handleLaser(false)}
            onPointerCancel={handleLaser(false)}
            onPointerLeave={handleLaser(false, true)}
            className={`hud-holo flex h-12 min-w-[92px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 font-display text-[12px] font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
              laserHeld
                ? 'border-sky-200 bg-sky-400/28 text-white holo-glow-cyan'
                : 'border-sky-300/60 text-sky-100'
            }`}
          >
            <Crosshair className={`h-4 w-4 shrink-0 ${wpnMeta.iconCls}`} aria-hidden="true" />
            <span>Feu</span>
          </button>
        </div>
      )}
    </div>
  );
}

export const MobileFlightControls = memo(MobileFlightControlsInner);
