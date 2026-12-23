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
  Target,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchFlightInput } from '../engine/types';

interface MobileFlightControlsProps {
  visible: boolean;
  cruiseActive: boolean;
  activeInput: boolean;
  missileAmmo?: number;
  missileLocked?: boolean;
  autoPursuitActive?: boolean;
  hasHostiles?: boolean;
  onInput: (partial: Partial<TouchFlightInput>) => void;
  onFireMissile?: () => void;
  onToggleAutoPursuit?: () => void;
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
  autoPursuitActive = false,
  hasHostiles = false,
  onInput,
  onFireMissile,
  onToggleAutoPursuit,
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
  const barOpacity = controlsAwake ? 0.96 : 0.74;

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

      {/* Subtle holographic ghost thumbstick reticle guides when inactive */}
      {!moveStick.active && (
        <div
          className="pointer-events-none fixed flex flex-col items-center gap-1 opacity-32"
          style={{
            left: 'calc(44px + var(--safe-left))',
            bottom: 'calc(76px + var(--safe-bottom))',
          }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/45 bg-sky-950/20">
            <div className="h-3.5 w-3.5 rounded-full border border-sky-200/70" />
            <div className="absolute h-1.5 w-px top-1 bg-sky-300/60" />
            <div className="absolute h-1.5 w-px bottom-1 bg-sky-300/60" />
            <div className="absolute w-1.5 h-px left-1 bg-sky-300/60" />
            <div className="absolute w-1.5 h-px right-1 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">Poussée</span>
        </div>
      )}

      {!steerStick.active && (
        <div
          className="pointer-events-none fixed flex flex-col items-center gap-1 opacity-32"
          style={{
            right: 'calc(92px + var(--safe-right))',
            bottom: 'calc(76px + var(--safe-bottom))',
          }}
        >
          <div className="relative flex h-14 w-14 items-center justify-center rounded-full border border-dashed border-sky-300/45 bg-sky-950/20">
            <div className="h-3.5 w-3.5 rounded-full border border-sky-200/70" />
            <div className="absolute h-1.5 w-px top-1 bg-sky-300/60" />
            <div className="absolute h-1.5 w-px bottom-1 bg-sky-300/60" />
            <div className="absolute w-1.5 h-px left-1 bg-sky-300/60" />
            <div className="absolute w-1.5 h-px right-1 bg-sky-300/60" />
          </div>
          <span className="holo-text font-telemetry text-[9px] tracking-wider text-sky-200">Cap</span>
        </div>
      )}

      {/* Spawned Left Thrust/Strafe Holographic Joystick */}
      {moveStick.active && (
        <div
          className="pointer-events-none fixed flex h-[88px] w-[88px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/50 bg-[#051224]/45 shadow-[inset_0_0_18px_rgba(56,189,248,0.12)]"
          style={{ left: moveStick.originX, top: moveStick.originY }}
        >
          <div className="absolute h-[42px] w-[42px] rounded-full border border-sky-200/18" />
          <div
            className="h-7 w-7 rounded-full border border-sky-200 bg-sky-400/25 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
            style={{
              transform: `translate(${moveStick.dx}px, ${moveStick.dy}px)`,
            }}
          />
          <span className="holo-text absolute -bottom-5 font-telemetry text-[9px] tracking-wider text-sky-200 whitespace-nowrap">
            Poussée
          </span>
        </div>
      )}

      {/* Spawned Right Steering Holographic Joystick */}
      {steerStick.active && (
        <div
          className="pointer-events-none fixed flex h-[88px] w-[88px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/50 bg-[#051224]/45 shadow-[inset_0_0_18px_rgba(56,189,248,0.12)]"
          style={{ left: steerStick.originX, top: steerStick.originY }}
        >
          <div className="absolute h-[42px] w-[42px] rounded-full border border-sky-200/18" />
          <div
            className="h-7 w-7 rounded-full border border-sky-200 bg-sky-400/25 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
            style={{
              transform: `translate(${steerStick.dx}px, ${steerStick.dy}px)`,
            }}
          />
          <span className="holo-text absolute -bottom-5 font-telemetry text-[9px] tracking-wider text-sky-200 whitespace-nowrap">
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
                  ? 'border-sky-300/80 bg-sky-400/22 text-sky-100'
                  : 'border-sky-300/22 bg-[#051122]/45 text-sky-100/80'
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
                  ? 'border-sky-300/80 bg-sky-400/22 text-sky-100'
                  : 'border-sky-300/22 bg-[#051122]/45 text-sky-100/80'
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
                  ? 'border-sky-300/80 bg-sky-400/22 text-sky-100'
                  : 'border-sky-300/22 bg-[#051122]/45 text-sky-100/80'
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
                  ? 'border-sky-300/80 bg-sky-400/22 text-sky-100'
                  : 'border-sky-300/22 bg-[#051122]/45 text-sky-100/80'
              }`}
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </div>
      )}

      {/* Right-thumb Holographic Combat & Mining Action Pads (always reachable, >= 44px) */}
      <div
        className="pointer-events-auto fixed flex flex-col items-end gap-2"
        style={{
          right: 'calc(12px + var(--safe-right))',
          bottom: show6Dof ? 'calc(216px + var(--safe-bottom))' : 'calc(110px + var(--safe-bottom))',
        }}
      >
        {(hasHostiles || autoPursuitActive) && onToggleAutoPursuit && (
          <button
            type="button"
            aria-label="Activer ou désactiver l’auto-poursuite"
            aria-pressed={autoPursuitActive}
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleAutoPursuit();
            }}
            className={`hud-holo flex h-11 min-w-[66px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 text-[11px] font-medium transition-colors whitespace-nowrap ${
              autoPursuitActive
                ? 'border-sky-300/85 bg-sky-400/24 text-white holo-glow-cyan'
                : 'border-rose-400/50 text-rose-200'
            }`}
          >
            <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Suivi</span>
          </button>
        )}

        <button
          type="button"
          aria-label="Rayon de minage et tracteur"
          onPointerDown={handleMine(true)}
          onPointerUp={handleMine(false)}
          onPointerCancel={handleMine(false)}
          onPointerLeave={handleMine(false, true)}
          className={`hud-holo flex h-11 min-w-[66px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 text-[11px] font-medium transition-colors whitespace-nowrap ${
            mineHeld
              ? 'border-emerald-300/85 bg-emerald-400/22 text-emerald-50'
              : 'border-emerald-300/35 text-emerald-200'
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
          className={`hud-holo flex h-11 min-w-[66px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 font-telemetry text-[11px] font-medium transition-colors whitespace-nowrap ${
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
          aria-label="Tir lasers"
          onPointerDown={handleLaser(true)}
          onPointerUp={handleLaser(false)}
          onPointerCancel={handleLaser(false)}
          onPointerLeave={handleLaser(false, true)}
          className={`hud-holo flex h-12 min-w-[76px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3.5 font-display text-[12px] font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
            laserHeld
              ? 'border-sky-200 bg-sky-400/28 text-white holo-glow-cyan'
              : 'border-sky-300/60 text-sky-100'
          }`}
        >
          <Crosshair className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
          <span>Feu</span>
        </button>
      </div>

      {/* Bottom-center compact Holographic Brake (hold) + Cruise (toggle) + 6D */}
      <div
        className={`hud-holo pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-0.5 rounded-[3px] p-1 ${fadeClass}`}
        style={{
          opacity: barOpacity,
          bottom: 'calc(12px + var(--safe-bottom))',
        }}
      >
        <button
          type="button"
          aria-label="Frein inertiel"
          onPointerDown={handleBrake(true)}
          onPointerUp={handleBrake(false)}
          onPointerCancel={handleBrake(false)}
          onPointerLeave={handleBrake(false, true)}
          className={`flex h-9 touch-none items-center justify-center gap-1.5 rounded-[2px] px-3 text-[11px] font-medium transition-colors whitespace-nowrap ${
            brakeHeld
              ? 'bg-amber-400/22 text-amber-100'
              : 'text-sky-100/85 hover:bg-sky-400/10'
          }`}
        >
          <OctagonX className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Frein</span>
        </button>
        <div className="h-4 w-px bg-sky-300/18" aria-hidden="true" />
        <button
          type="button"
          aria-label="Basculer mode croisière"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onToggleCruise}
          className={`flex h-9 touch-none items-center justify-center gap-1.5 rounded-[2px] px-3 text-[11px] font-medium transition-colors whitespace-nowrap ${
            cruiseActive
              ? 'bg-sky-400/20 text-sky-100 shadow-[inset_0_-1.5px_0_rgba(125,211,252,0.85)]'
              : 'text-sky-100/85 hover:bg-sky-400/10'
          }`}
        >
          <Gauge className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Croisière</span>
        </button>
        <div className="h-4 w-px bg-sky-300/18" aria-hidden="true" />
        <button
          type="button"
          aria-label="Basculer contrôles 6 axes"
          aria-pressed={show6Dof}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setShow6Dof((prev) => !prev)}
          className={`flex h-9 touch-none items-center justify-center gap-1.5 rounded-[2px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
            show6Dof
              ? 'bg-sky-400/20 text-sky-100 shadow-[inset_0_-1.5px_0_rgba(125,211,252,0.85)]'
              : 'text-sky-200/70 hover:bg-sky-400/10'
          }`}
        >
          <Sliders className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>6D</span>
        </button>
      </div>
    </div>
  );
}
