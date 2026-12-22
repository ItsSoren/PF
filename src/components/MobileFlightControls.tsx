import {
  ArrowDown,
  ArrowUp,
  Crosshair,
  Flame,
  Gauge,
  OctagonX,
  Pickaxe,
  RotateCcw,
  RotateCw,
  Sliders,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchFlightInput } from '../engine/types';

interface MobileFlightControlsProps {
  visible: boolean;
  cruiseActive: boolean;
  activeInput: boolean;
  missileAmmo?: number;
  missileLocked?: boolean;
  onInput: (partial: Partial<TouchFlightInput>) => void;
  onFireMissile?: () => void;
  onTapCanvas?: (clientX: number, clientY: number, isTouch: boolean) => void;
  onToggleCruise: () => void;
}

const STICK_RADIUS = 36;
const STICK_EDGE_MARGIN = 48;
const TAP_MAX_DIST = 14;
const TAP_MAX_MS = 360;

interface StickState {
  active: boolean;
  pointerId: number | null;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
  downTime: number;
  maxDist: number;
}

const EMPTY_STICK: StickState = {
  active: false,
  pointerId: null,
  originX: 0,
  originY: 0,
  dx: 0,
  dy: 0,
  downTime: 0,
  maxDist: 0,
};

function clampOrigin(x: number, y: number): { ox: number; oy: number } {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const h = typeof window !== 'undefined' ? window.innerHeight : 768;
  return {
    ox: Math.min(Math.max(x, STICK_EDGE_MARGIN), Math.max(STICK_EDGE_MARGIN, w - STICK_EDGE_MARGIN)),
    oy: Math.min(Math.max(y, STICK_EDGE_MARGIN), Math.max(STICK_EDGE_MARGIN, h - STICK_EDGE_MARGIN)),
  };
}

export function MobileFlightControls({
  visible,
  cruiseActive,
  activeInput,
  missileAmmo = 6,
  missileLocked = false,
  onInput,
  onFireMissile,
  onTapCanvas,
  onToggleCruise,
}: MobileFlightControlsProps) {
  const [moveStick, setMoveStick] = useState<StickState>(EMPTY_STICK);
  const [steerStick, setSteerStick] = useState<StickState>(EMPTY_STICK);
  const [brakeHeld, setBrakeHeld] = useState(false);
  const [upHeld, setUpHeld] = useState(false);
  const [downHeld, setDownHeld] = useState(false);
  const [rollLHeld, setRollLHeld] = useState(false);
  const [rollRHeld, setRollRHeld] = useState(false);
  const [laserHeld, setLaserHeld] = useState(false);
  const [mineHeld, setMineHeld] = useState(false);
  const [show6Dof, setShow6Dof] = useState(false);

  const moveStickRef = useRef<StickState>(EMPTY_STICK);
  const steerStickRef = useRef<StickState>(EMPTY_STICK);

  // Release any active stick cleanly if controls become hidden (map, menu, hyperspace)
  useEffect(() => {
    if (visible) return;
    if (moveStickRef.current.active) {
      moveStickRef.current = EMPTY_STICK;
      setMoveStick(EMPTY_STICK);
      onInput({ moveX: 0, moveY: 0 });
    }
    if (steerStickRef.current.active) {
      steerStickRef.current = EMPTY_STICK;
      setSteerStick(EMPTY_STICK);
      onInput({ steerYaw: 0, steerPitch: 0 });
    }
    setBrakeHeld(false);
    setUpHeld(false);
    setDownHeld(false);
    setRollLHeld(false);
    setRollRHeld(false);
    setLaserHeld(false);
    setMineHeld(false);
    onInput({ fireLaser: false, mineBeam: false });
  }, [visible, onInput]);

  const anyHeld =
    moveStick.active ||
    steerStick.active ||
    brakeHeld ||
    upHeld ||
    downHeld ||
    rollLHeld ||
    rollRHeld ||
    laserHeld ||
    mineHeld;

  const controlsAwake = activeInput || anyHeld;
  const barOpacity = controlsAwake ? 0.85 : 0;

  const shapeAxis = useCallback((v: number, deadzone: number, exponent: number): number => {
    const abs = Math.abs(v);
    if (abs <= deadzone) return 0;
    const norm = (abs - deadzone) / (1 - deadzone);
    return Math.sign(v) * Math.pow(norm, exponent);
  }, []);

  const updateStickDelta = useCallback(
    (
      originX: number,
      originY: number,
      clientX: number,
      clientY: number,
    ): { dx: number; dy: number; nx: number; ny: number; dist: number } => {
      const rx = clientX - originX;
      const ry = clientY - originY;
      const dist = Math.hypot(rx, ry);
      const clamped = Math.min(dist, STICK_RADIUS);
      const scale = dist > 0.001 ? clamped / dist : 0;
      const dx = rx * scale;
      const dy = ry * scale;
      return {
        dx,
        dy,
        nx: dx / STICK_RADIUS,
        ny: dy / STICK_RADIUS,
        dist,
      };
    },
    [],
  );

  // --- Left dynamic floating thumbstick: spawns exactly where clicked/touched on lower-left half ---
  const onMoveDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (moveStickRef.current.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const { ox, oy } = clampOrigin(e.clientX, e.clientY);
    const next: StickState = {
      active: true,
      pointerId: e.pointerId,
      originX: ox,
      originY: oy,
      dx: 0,
      dy: 0,
      downTime: performance.now(),
      maxDist: 0,
    };
    moveStickRef.current = next;
    setMoveStick(next);
  }, []);

  const onMoveMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const { dx, dy, nx, ny, dist } = updateStickDelta(cur.originX, cur.originY, e.clientX, e.clientY);
      const next: StickState = { ...cur, dx, dy, maxDist: Math.max(cur.maxDist, dist) };
      moveStickRef.current = next;
      setMoveStick(next);
      onInput({
        moveX: shapeAxis(nx, 0.07, 1.35),
        moveY: shapeAxis(-ny, 0.07, 1.35),
      });
    },
    [onInput, shapeAxis, updateStickDelta],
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
      moveStickRef.current = EMPTY_STICK;
      setMoveStick(EMPTY_STICK);
      onInput({ moveX: 0, moveY: 0 });
      if (wasTap && onTapCanvas) {
        onTapCanvas(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    },
    [onInput, onTapCanvas],
  );

  // --- Right dynamic floating steering stick: spawns exactly where clicked/touched on lower-right half ---
  const onSteerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (steerStickRef.current.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const { ox, oy } = clampOrigin(e.clientX, e.clientY);
    const next: StickState = {
      active: true,
      pointerId: e.pointerId,
      originX: ox,
      originY: oy,
      dx: 0,
      dy: 0,
      downTime: performance.now(),
      maxDist: 0,
    };
    steerStickRef.current = next;
    setSteerStick(next);
  }, []);

  const onSteerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const { dx, dy, nx, ny, dist } = updateStickDelta(cur.originX, cur.originY, e.clientX, e.clientY);
      const next: StickState = { ...cur, dx, dy, maxDist: Math.max(cur.maxDist, dist) };
      steerStickRef.current = next;
      setSteerStick(next);
      onInput({
        steerYaw: shapeAxis(-nx, 0.08, 1.8),
        steerPitch: shapeAxis(-ny, 0.08, 1.8),
      });
    },
    [onInput, shapeAxis, updateStickDelta],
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
      steerStickRef.current = EMPTY_STICK;
      setSteerStick(EMPTY_STICK);
      onInput({ steerYaw: 0, steerPitch: 0 });
      if (wasTap && onTapCanvas) {
        onTapCanvas(e.clientX, e.clientY, e.pointerType === 'touch');
      }
    },
    [onInput, onTapCanvas],
  );

  // --- Hold buttons (capture touch pointer so micro-drift never drops Brake/Roll/Vert) ---
  const handleBrake = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.stopPropagation();
      if (down) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if already captured
        }
      }
      setBrakeHeld(down);
      onInput({ brake: down });
    },
    [onInput],
  );

  const handleVert = useCallback(
    (dir: 1 | -1, down: boolean, mouseLeaveOnly = false) =>
      (e: React.PointerEvent<HTMLButtonElement>) => {
        if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
        e.stopPropagation();
        if (down) {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore if already captured
          }
        }
        if (dir === 1) setUpHeld(down);
        else setDownHeld(down);
        onInput({ vertical: down ? dir : 0 });
      },
    [onInput],
  );

  const handleRoll = useCallback(
    (dir: 1 | -1, down: boolean, mouseLeaveOnly = false) =>
      (e: React.PointerEvent<HTMLButtonElement>) => {
        if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
        e.stopPropagation();
        if (down) {
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // Ignore if already captured
          }
        }
        if (dir === 1) setRollLHeld(down);
        else setRollRHeld(down);
        onInput({ roll: down ? dir : 0 });
      },
    [onInput],
  );

  const handleLaser = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.stopPropagation();
      if (down) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if already captured
        }
      }
      setLaserHeld(down);
      onInput({ fireLaser: down });
    },
    [onInput],
  );

  const handleMine = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.stopPropagation();
      if (down) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if already captured
        }
      }
      setMineHeld(down);
      onInput({ mineBeam: down });
    },
    [onInput],
  );

  if (!visible) return null;

  const fadeClass = controlsAwake ? 'transition-opacity duration-150' : 'transition-opacity duration-500';

  return (
    <div className="pointer-events-none fixed inset-0 z-10">
      {/* Left Floating Hit Zone — click/touch anywhere in lower-left half to spawn Thrust stick */}
      <div
        onPointerDown={onMoveDown}
        onPointerMove={onMoveMove}
        onPointerUp={onMoveEnd}
        onPointerCancel={onMoveEnd}
        aria-label="Zone du joystick de poussée"
        className="pointer-events-auto fixed bottom-0 left-0 h-[52vh] w-1/2 touch-none"
      />

      {/* Right Floating Hit Zone — click/touch anywhere in lower-right half to spawn Steering stick */}
      <div
        onPointerDown={onSteerDown}
        onPointerMove={onSteerMove}
        onPointerUp={onSteerEnd}
        onPointerCancel={onSteerEnd}
        aria-label="Zone du joystick de direction"
        className="pointer-events-auto fixed bottom-0 right-0 h-[52vh] w-1/2 touch-none"
      />

      {/* Spawned Left Thrust/Strafe Joystick (only rendered while pressed) */}
      {moveStick.active && (
        <div
          className="pointer-events-none fixed flex h-[86px] w-[86px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#E2E8F0]/28 bg-[#080C14]/38"
          style={{ left: moveStick.originX, top: moveStick.originY }}
        >
          <div className="absolute h-[40px] w-[40px] rounded-full border border-[#E2E8F0]/12" />
          <div
            className="h-7 w-7 rounded-full border border-[#38BDF8]/80 bg-[#38BDF8]/26"
            style={{
              transform: `translate(${moveStick.dx}px, ${moveStick.dy}px)`,
            }}
          />
          <span className="absolute -bottom-5 rounded bg-[#06090F]/60 px-1.5 py-0.5 text-[9px] tracking-wider text-slate-200 whitespace-nowrap">
            Poussée
          </span>
        </div>
      )}

      {/* Spawned Right Steering Joystick (only rendered while pressed) */}
      {steerStick.active && (
        <div
          className="pointer-events-none fixed flex h-[86px] w-[86px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#E2E8F0]/28 bg-[#080C14]/38"
          style={{ left: steerStick.originX, top: steerStick.originY }}
        >
          <div className="absolute h-[40px] w-[40px] rounded-full border border-[#E2E8F0]/12" />
          <div
            className="h-7 w-7 rounded-full border border-[#38BDF8]/80 bg-[#38BDF8]/26"
            style={{
              transform: `translate(${steerStick.dx}px, ${steerStick.dy}px)`,
            }}
          />
          <span className="absolute -bottom-5 rounded bg-[#06090F]/60 px-1.5 py-0.5 text-[9px] tracking-wider text-slate-200 whitespace-nowrap">
            Cap
          </span>
        </div>
      )}

      {/* Left flank: optional Roll Left / Roll Right */}
      {show6Dof && (
        <div
          className={`pointer-events-auto fixed flex flex-col gap-0.5 ${fadeClass}`}
          style={{
            opacity: barOpacity,
            left: 'calc(6px + var(--safe-left))',
            bottom: 'calc(112px + var(--safe-bottom))',
          }}
        >
          <button
            type="button"
            aria-label="Roulis gauche"
            onPointerDown={handleRoll(1, true)}
            onPointerUp={handleRoll(1, false)}
            onPointerCancel={handleRoll(1, false)}
            onPointerLeave={handleRoll(1, false, true)}
            className="flex h-11 w-11 touch-none items-center justify-center"
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                rollLHeld
                  ? 'border-[#38BDF8]/70 bg-[#38BDF8]/22 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 bg-[#080C14]/42 text-slate-200'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            aria-label="Roulis droite"
            onPointerDown={handleRoll(-1, true)}
            onPointerUp={handleRoll(-1, false)}
            onPointerCancel={handleRoll(-1, false)}
            onPointerLeave={handleRoll(-1, false, true)}
            className="flex h-11 w-11 touch-none items-center justify-center"
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                rollRHeld
                  ? 'border-[#38BDF8]/70 bg-[#38BDF8]/22 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 bg-[#080C14]/42 text-slate-200'
              }`}
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}

      {/* Right flank: optional Vertical Up / Down */}
      {show6Dof && (
        <div
          className={`pointer-events-auto fixed flex flex-col gap-0.5 ${fadeClass}`}
          style={{
            opacity: barOpacity,
            right: 'calc(6px + var(--safe-right))',
            bottom: 'calc(112px + var(--safe-bottom))',
          }}
        >
          <button
            type="button"
            aria-label="Monter"
            onPointerDown={handleVert(1, true)}
            onPointerUp={handleVert(1, false)}
            onPointerCancel={handleVert(1, false)}
            onPointerLeave={handleVert(1, false, true)}
            className="flex h-11 w-11 touch-none items-center justify-center"
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                upHeld
                  ? 'border-[#38BDF8]/70 bg-[#38BDF8]/22 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 bg-[#080C14]/42 text-slate-200'
              }`}
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
          <button
            type="button"
            aria-label="Descendre"
            onPointerDown={handleVert(-1, true)}
            onPointerUp={handleVert(-1, false)}
            onPointerCancel={handleVert(-1, false)}
            onPointerLeave={handleVert(-1, false, true)}
            className="flex h-11 w-11 touch-none items-center justify-center"
          >
            <span
              className={`flex h-8 w-8 items-center justify-center rounded-full border transition-colors ${
                downHeld
                  ? 'border-[#38BDF8]/70 bg-[#38BDF8]/22 text-[#38BDF8]'
                  : 'border-[#E2E8F0]/14 bg-[#080C14]/42 text-slate-200'
              }`}
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}

      {/* Right-thumb Combat & Mining action buttons (always reachable, >= 44px) */}
      <div
        className="pointer-events-auto fixed flex flex-col items-end gap-1.5"
        style={{
          right: 'calc(10px + var(--safe-right))',
          bottom: show6Dof ? 'calc(214px + var(--safe-bottom))' : 'calc(108px + var(--safe-bottom))',
        }}
      >
        <button
          type="button"
          aria-label="Rayon de minage et tracteur"
          onPointerDown={handleMine(true)}
          onPointerUp={handleMine(false)}
          onPointerCancel={handleMine(false)}
          onPointerLeave={handleMine(false, true)}
          className={`flex h-11 min-w-[44px] touch-none items-center justify-center gap-1.5 border px-2.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${
            mineHeld
              ? 'border-emerald-400 bg-emerald-500/30 text-emerald-100'
              : 'border-emerald-400/35 bg-[#06090F]/72 text-emerald-300'
          }`}
        >
          <Pickaxe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Mine</span>
        </button>

        <button
          type="button"
          aria-label="Lancer un missile guidé"
          onPointerDown={(e) => {
            e.stopPropagation();
            onFireMissile?.();
          }}
          className={`flex h-11 min-w-[44px] touch-none items-center justify-center gap-1.5 border px-2.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${
            missileLocked
              ? 'border-amber-400 bg-amber-500/30 text-amber-100'
              : 'border-amber-400/35 bg-[#06090F]/72 text-amber-300'
          }`}
        >
          <Flame className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>MSL {missileAmmo}</span>
        </button>

        <button
          type="button"
          aria-label="Tir lasers"
          onPointerDown={handleLaser(true)}
          onPointerUp={handleLaser(false)}
          onPointerCancel={handleLaser(false)}
          onPointerLeave={handleLaser(false, true)}
          className={`flex h-12 min-w-[54px] touch-none items-center justify-center gap-1.5 border px-3 text-[11px] font-mono font-semibold uppercase tracking-wider transition-colors ${
            laserHeld
              ? 'border-sky-300 bg-sky-500/35 text-white'
              : 'border-sky-400/55 bg-[#06090F]/78 text-sky-200'
          }`}
        >
          <Crosshair className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Feu</span>
        </button>
      </div>

      {/* Bottom-center compact Brake (hold) + Cruise (toggle) + 6D */}
      <div
        className={`pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-1 ${fadeClass}`}
        style={{
          opacity: barOpacity,
          bottom: 'calc(10px + var(--safe-bottom))',
        }}
      >
        <button
          type="button"
          aria-label="Frein inertiel"
          onPointerDown={handleBrake(true)}
          onPointerUp={handleBrake(false)}
          onPointerCancel={handleBrake(false)}
          onPointerLeave={handleBrake(false, true)}
          className="flex min-h-[44px] touch-none items-center justify-center px-0.5"
        >
          <span
            className={`flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
              brakeHeld
                ? 'border-[#F59E0B]/75 bg-[#F59E0B]/24 text-[#F59E0B]'
                : 'border-[#E2E8F0]/18 bg-[#06090F]/58 text-slate-100'
            }`}
          >
            <OctagonX className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Frein</span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Basculer mode croisière"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onToggleCruise}
          className="flex min-h-[44px] touch-none items-center justify-center px-0.5"
        >
          <span
            className={`flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
              cruiseActive
                ? 'border-[#38BDF8]/75 bg-[#06090F]/66 text-[#7DD3FC]'
                : 'border-[#E2E8F0]/18 bg-[#06090F]/58 text-slate-100'
            }`}
          >
            <Gauge className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Croisière</span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Basculer contrôles 6 axes"
          aria-pressed={show6Dof}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setShow6Dof((prev) => !prev)}
          className="flex min-h-[44px] touch-none items-center justify-center px-0.5"
        >
          <span
            className={`flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
              show6Dof
                ? 'border-[#38BDF8]/75 bg-[#06090F]/66 text-[#7DD3FC]'
                : 'border-[#E2E8F0]/18 bg-[#06090F]/58 text-slate-200'
            }`}
          >
            <Sliders className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>6D</span>
          </span>
        </button>
      </div>
    </div>
  );
}
