import {
  ArrowDown,
  ArrowUp,
  Gauge,
  OctagonX,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { TouchFlightInput } from '../engine/types';

interface MobileFlightControlsProps {
  visible: boolean;
  cruiseActive: boolean;
  activeInput: boolean;
  onInput: (partial: Partial<TouchFlightInput>) => void;
  onToggleCruise: () => void;
}

const STICK_RADIUS = 34;

interface StickState {
  active: boolean;
  pointerId: number | null;
  originX: number;
  originY: number;
  dx: number;
  dy: number;
}

const EMPTY_STICK: StickState = {
  active: false,
  pointerId: null,
  originX: 0,
  originY: 0,
  dx: 0,
  dy: 0,
};

export function MobileFlightControls({
  visible,
  cruiseActive,
  activeInput,
  onInput,
  onToggleCruise,
}: MobileFlightControlsProps) {
  const [moveStick, setMoveStick] = useState<StickState>(EMPTY_STICK);
  const [steerStick, setSteerStick] = useState<StickState>(EMPTY_STICK);
  const [brakeHeld, setBrakeHeld] = useState(false);
  const [upHeld, setUpHeld] = useState(false);
  const [downHeld, setDownHeld] = useState(false);
  const [rollLHeld, setRollLHeld] = useState(false);
  const [rollRHeld, setRollRHeld] = useState(false);

  const moveStickRef = useRef<StickState>(EMPTY_STICK);
  const steerStickRef = useRef<StickState>(EMPTY_STICK);

  const anyHeld =
    moveStick.active ||
    steerStick.active ||
    brakeHeld ||
    upHeld ||
    downHeld ||
    rollLHeld ||
    rollRHeld;

  // Completely hidden at rest (opacity: 0), wakes cleanly to subtle semi-transparency on touch
  const controlsAwake = activeInput || anyHeld;
  const visualOpacity = controlsAwake ? 0.78 : 0;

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
    ): { dx: number; dy: number; nx: number; ny: number } => {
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
      };
    },
    [],
  );

  // --- Left dynamic thumbstick: thrust + strafe ---
  const onMoveDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const next: StickState = {
      active: true,
      pointerId: e.pointerId,
      originX: e.clientX,
      originY: e.clientY,
      dx: 0,
      dy: 0,
    };
    moveStickRef.current = next;
    setMoveStick(next);
  }, []);

  const onMoveMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = moveStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const { dx, dy, nx, ny } = updateStickDelta(cur.originX, cur.originY, e.clientX, e.clientY);
      const next = { ...cur, dx, dy };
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
      moveStickRef.current = EMPTY_STICK;
      setMoveStick(EMPTY_STICK);
      onInput({ moveX: 0, moveY: 0 });
    },
    [onInput],
  );

  // --- Right virtual steering stick (gentle exponential curve for fine celestial aiming) ---
  const onSteerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      const rect = e.currentTarget.getBoundingClientRect();
      const ox = rect.left + rect.width * 0.5;
      const oy = rect.top + rect.height * 0.5;
      const { dx, dy, nx, ny } = updateStickDelta(ox, oy, e.clientX, e.clientY);
      const next: StickState = {
        active: true,
        pointerId: e.pointerId,
        originX: ox,
        originY: oy,
        dx,
        dy,
      };
      steerStickRef.current = next;
      setSteerStick(next);
      onInput({
        steerYaw: shapeAxis(-nx, 0.08, 1.8),
        steerPitch: shapeAxis(-ny, 0.08, 1.8),
      });
    },
    [onInput, shapeAxis, updateStickDelta],
  );

  const onSteerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const cur = steerStickRef.current;
      if (!cur.active || cur.pointerId !== e.pointerId) return;
      e.stopPropagation();
      const { dx, dy, nx, ny } = updateStickDelta(cur.originX, cur.originY, e.clientX, e.clientY);
      const next = { ...cur, dx, dy };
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
      steerStickRef.current = EMPTY_STICK;
      setSteerStick(EMPTY_STICK);
      onInput({ steerYaw: 0, steerPitch: 0 });
    },
    [onInput],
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

  if (!visible) return null;

  const fadeClass = controlsAwake ? 'transition-opacity duration-150' : 'transition-opacity duration-500';

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-10 ${fadeClass}`}
      style={{ opacity: visualOpacity }}
    >
      {/* Left flank: compact Roll Left / Roll Right (34px visual inside 44px touch target) */}
      <div
        className="pointer-events-auto fixed flex flex-col gap-0.5"
        style={{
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
                : 'border-[#E2E8F0]/14 bg-[#080C14]/26 text-slate-300/85'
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
                : 'border-[#E2E8F0]/14 bg-[#080C14]/26 text-slate-300/85'
            }`}
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      {/* Left Floating Thumbstick Hit Zone (Thrust + Strafe) */}
      <div
        onPointerDown={onMoveDown}
        onPointerMove={onMoveMove}
        onPointerUp={onMoveEnd}
        onPointerCancel={onMoveEnd}
        aria-label="Joystick de poussée"
        className="pointer-events-auto fixed bottom-0 left-0 h-[25vh] w-[28vw] max-w-[140px] touch-none"
      >
        {moveStick.active ? (
          <div
            className="pointer-events-none fixed flex h-[82px] w-[82px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[#E2E8F0]/26 bg-[#080C14]/28"
            style={{ left: moveStick.originX, top: moveStick.originY }}
          >
            <div className="absolute h-[38px] w-[38px] rounded-full border border-[#E2E8F0]/10" />
            <div
              className="h-7 w-7 rounded-full border border-[#38BDF8]/70 bg-[#38BDF8]/22"
              style={{
                transform: `translate(${moveStick.dx}px, ${moveStick.dy}px)`,
              }}
            />
          </div>
        ) : (
          <div
            className="pointer-events-none absolute flex h-[70px] w-[70px] items-center justify-center rounded-full border border-[#E2E8F0]/14 bg-[#080C14]/20"
            style={{
              left: 'calc(12px + var(--safe-left))',
              bottom: 'calc(24px + var(--safe-bottom))',
            }}
          >
            <div className="h-5 w-5 rounded-full border border-[#E2E8F0]/24 bg-[#F1F5F9]/8" />
            <span className="absolute -bottom-4 text-[8.5px] tracking-wider text-slate-400/70 whitespace-nowrap">
              Poussée
            </span>
          </div>
        )}
      </div>

      {/* Right flank: compact Vertical Up / Down (34px visual inside 44px touch target) */}
      <div
        className="pointer-events-auto fixed flex flex-col gap-0.5"
        style={{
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
                : 'border-[#E2E8F0]/14 bg-[#080C14]/26 text-slate-300/85'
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
                : 'border-[#E2E8F0]/14 bg-[#080C14]/26 text-slate-300/85'
            }`}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
        </button>
      </div>

      {/* Right Virtual Steering Stick */}
      <div
        className="pointer-events-none fixed"
        style={{
          right: 'calc(12px + var(--safe-right))',
          bottom: 'calc(24px + var(--safe-bottom))',
        }}
      >
        <div
          onPointerDown={onSteerDown}
          onPointerMove={onSteerMove}
          onPointerUp={onSteerEnd}
          onPointerCancel={onSteerEnd}
          aria-label="Joystick de direction"
          className="pointer-events-auto relative flex h-[70px] w-[70px] touch-none items-center justify-center rounded-full border border-[#E2E8F0]/16 bg-[#080C14]/22"
        >
          <div className="pointer-events-none absolute h-[36px] w-[36px] rounded-full border border-[#E2E8F0]/10" />
          <div
            className={`pointer-events-none h-6 w-6 rounded-full border ${
              steerStick.active
                ? 'border-[#38BDF8]/75 bg-[#38BDF8]/24'
                : 'border-[#E2E8F0]/26 bg-[#F1F5F9]/8'
            }`}
            style={{
              transform: `translate(${steerStick.dx}px, ${steerStick.dy}px)`,
              transition: steerStick.active
                ? 'none'
                : 'transform 140ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          />
          <span className="pointer-events-none absolute -bottom-4 text-[8.5px] tracking-wider text-slate-400/70 whitespace-nowrap">
            Cap
          </span>
        </div>
      </div>

      {/* Bottom-center compact Brake (hold) + Cruise (toggle) */}
      <div
        className="pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-1"
        style={{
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
                ? 'border-[#F59E0B]/75 bg-[#F59E0B]/22 text-[#F59E0B]'
                : 'border-[#E2E8F0]/14 bg-[#080C14]/30 text-slate-200/85'
            }`}
          >
            <OctagonX className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Frein</span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Basculer mode croisière"
          onClick={onToggleCruise}
          className="flex min-h-[44px] touch-none items-center justify-center px-0.5"
        >
          <span
            className={`flex h-8 items-center justify-center gap-1 rounded-md border px-2 text-[9.5px] font-medium transition-colors whitespace-nowrap ${
              cruiseActive
                ? 'border-[#38BDF8]/75 bg-[#38BDF8]/22 text-[#38BDF8]'
                : 'border-[#E2E8F0]/14 bg-[#080C14]/30 text-slate-200/85'
            }`}
          >
            <Gauge className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>Croisière</span>
          </span>
        </button>
      </div>
    </div>
  );
}
