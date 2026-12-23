import {
  Crosshair,
  Flame,
  Pickaxe,
  Target,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { TouchFlightInput } from '../engine/types';
import type { ViewportLayoutMode } from '../hooks/useViewportMode';

interface MobileFlightControlsProps {
  visible: boolean;
  viewportMode?: ViewportLayoutMode;
  cruiseActive?: boolean;
  activeInput?: boolean;
  missileAmmo?: number;
  missileLocked?: boolean;
  autoPursuitActive?: boolean;
  hasHostiles?: boolean;
  onInput: (partial: Partial<TouchFlightInput>) => void;
  onFireMissile?: () => void;
  onToggleAutoPursuit?: () => void;
  onTapCanvas?: (clientX: number, clientY: number, isTouch: boolean) => void;
  onToggleCruise?: () => void;
}

const STICK_RADIUS = 36;
const STICK_EDGE_MARGIN = 44;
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

function toLocalClamped(
  clientX: number,
  clientY: number,
  container: HTMLDivElement | null,
): { ox: number; oy: number } {
  const rect = container?.getBoundingClientRect();
  const left = rect ? rect.left : 0;
  const top = rect ? rect.top : 0;
  const w = rect && rect.width > 0 ? rect.width : window.visualViewport?.width ?? window.innerWidth;
  const h = rect && rect.height > 0 ? rect.height : window.visualViewport?.height ?? window.innerHeight;
  const localX = clientX - left;
  const localY = clientY - top;
  return {
    ox: Math.min(Math.max(localX, STICK_EDGE_MARGIN), Math.max(STICK_EDGE_MARGIN, w - STICK_EDGE_MARGIN)),
    oy: Math.min(Math.max(localY, STICK_EDGE_MARGIN), Math.max(STICK_EDGE_MARGIN, h - STICK_EDGE_MARGIN)),
  };
}

export function MobileFlightControls({
  visible,
  viewportMode = 'mobile-portrait',
  missileAmmo = 6,
  missileLocked = false,
  autoPursuitActive = false,
  hasHostiles = false,
  onInput,
  onFireMissile,
  onToggleAutoPursuit,
  onTapCanvas,
}: MobileFlightControlsProps) {
  const [moveStick, setMoveStick] = useState<StickState>(EMPTY_STICK);
  const [steerStick, setSteerStick] = useState<StickState>(EMPTY_STICK);
  const [laserHeld, setLaserHeld] = useState(false);
  const [mineHeld, setMineHeld] = useState(false);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const moveStickRef = useRef<StickState>(EMPTY_STICK);
  const steerStickRef = useRef<StickState>(EMPTY_STICK);

  const isLandscape = viewportMode === 'mobile-landscape';

  // Release any active stick cleanly if controls become hidden or orientation flips
  useEffect(() => {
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
    if (!visible) {
      setLaserHeld(false);
      setMineHeld(false);
      onInput({ fireLaser: false, mineBeam: false, brake: false, vertical: 0, roll: 0 });
    }
  }, [visible, viewportMode, onInput]);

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
      const rect = overlayRef.current?.getBoundingClientRect();
      const localX = clientX - (rect ? rect.left : 0);
      const localY = clientY - (rect ? rect.top : 0);
      const rx = localX - originX;
      const ry = localY - originY;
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

  const onMoveDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (moveStickRef.current.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current);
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
      e.preventDefault();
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

  const onSteerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (steerStickRef.current.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const { ox, oy } = toLocalClamped(e.clientX, e.clientY, overlayRef.current);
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
      e.preventDefault();
      e.stopPropagation();
      const { dx, dy, nx, ny, dist } = updateStickDelta(cur.originX, cur.originY, e.clientX, e.clientY);
      const next: StickState = { ...cur, dx, dy, maxDist: Math.max(cur.maxDist, dist) };
      steerStickRef.current = next;
      setSteerStick(next);
      onInput({
        steerYaw: shapeAxis(-nx, 0.08, 1.75),
        steerPitch: shapeAxis(-ny, 0.08, 1.75),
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

  const handleLaser = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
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

  const handleMine = useCallback(
    (down: boolean, mouseLeaveOnly = false) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (mouseLeaveOnly && e.pointerType !== 'mouse') return;
      e.stopPropagation();
      if (down) {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
      setMineHeld(down);
      onInput({ mineBeam: down });
    },
    [onInput],
  );

  if (!visible) return null;

  return (
    <div ref={overlayRef} className="pointer-events-none absolute inset-0 z-10 overflow-hidden touch-none">
      {/* ====================================================================
          DEDICATED NON-OVERLAPPING JOYSTICK HIT ZONES
          - Strictly separated from right-edge Combat Pad (Suivi / Mine / MSL / Feu)
          - Strictly separated from top HUD & contextual Target Nav bar (Cap / Approche / Saut)
          ==================================================================== */}

      {/* Left Thrust/Strafe Joystick Zone */}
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
                width: '34%',
                bottom: 'calc(12px + var(--safe-bottom))',
                height: '58%',
              }
            : {
                left: 'var(--safe-left)',
                width: '42%',
                bottom: 'calc(16px + var(--safe-bottom))',
                height: '42%',
              }
        }
      >
        {!moveStick.active && (
          <div className="pointer-events-none ml-3 mb-3 flex flex-col items-center gap-0.5 opacity-35">
            <div className="relative flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-sky-300/50 bg-sky-950/25">
              <div className="h-3 w-3 rounded-full border border-sky-200/75" />
              <div className="absolute h-1.5 w-px top-1 bg-sky-300/60" />
              <div className="absolute h-1.5 w-px bottom-1 bg-sky-300/60" />
              <div className="absolute w-1.5 h-px left-1 bg-sky-300/60" />
              <div className="absolute w-1.5 h-px right-1 bg-sky-300/60" />
            </div>
            <span className="holo-text font-telemetry text-[8.5px] tracking-wider text-sky-200">
              Poussée
            </span>
          </div>
        )}
      </div>

      {/* Inner-Right Steering Joystick Zone (stops cleanly BEFORE right-side combat buttons!) */}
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
                left: '48%',
                right: 'calc(154px + var(--safe-right))',
                bottom: 'calc(12px + var(--safe-bottom))',
                height: '58%',
              }
            : {
                left: '44%',
                right: 'calc(96px + var(--safe-right))',
                bottom: 'calc(16px + var(--safe-bottom))',
                height: '42%',
              }
        }
      >
        {!steerStick.active && (
          <div className="pointer-events-none mb-3 flex flex-col items-center gap-0.5 opacity-35">
            <div className="relative flex h-12 w-12 items-center justify-center rounded-full border border-dashed border-sky-300/50 bg-sky-950/25">
              <div className="h-3 w-3 rounded-full border border-sky-200/75" />
              <div className="absolute h-1.5 w-px top-1 bg-sky-300/60" />
              <div className="absolute h-1.5 w-px bottom-1 bg-sky-300/60" />
              <div className="absolute w-1.5 h-px left-1 bg-sky-300/60" />
              <div className="absolute w-1.5 h-px right-1 bg-sky-300/60" />
            </div>
            <span className="holo-text font-telemetry text-[8.5px] tracking-wider text-sky-200">
              Direction
            </span>
          </div>
        )}
      </div>

      {/* Spawned Left Thrust/Strafe Holographic Joystick */}
      {moveStick.active && (
        <div
          className="pointer-events-none absolute flex h-[84px] w-[84px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/55 bg-[#051224]/50 shadow-[inset_0_0_18px_rgba(56,189,248,0.14)]"
          style={{ left: moveStick.originX, top: moveStick.originY }}
        >
          <div className="absolute h-[40px] w-[40px] rounded-full border border-sky-200/20" />
          <div
            className="h-7 w-7 rounded-full border border-sky-200 bg-sky-400/25 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
            style={{ transform: `translate(${moveStick.dx}px, ${moveStick.dy}px)` }}
          />
        </div>
      )}

      {/* Spawned Right Steering Holographic Joystick */}
      {steerStick.active && (
        <div
          className="pointer-events-none absolute flex h-[84px] w-[84px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-sky-300/55 bg-[#051224]/50 shadow-[inset_0_0_18px_rgba(56,189,248,0.14)]"
          style={{ left: steerStick.originX, top: steerStick.originY }}
        >
          <div className="absolute h-[40px] w-[40px] rounded-full border border-sky-200/20" />
          <div
            className="h-7 w-7 rounded-full border border-sky-200 bg-sky-400/25 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
            style={{ transform: `translate(${steerStick.dx}px, ${steerStick.dy}px)` }}
          />
        </div>
      )}

      {/* ====================================================================
          EXCLUSIVE RIGHT-SIDE COMBAT & MINING PAD (Zero joystick overlap)
          ==================================================================== */}
      {isLandscape ? (
        <div
          className="pointer-events-auto absolute z-20 grid grid-cols-2 gap-1.5"
          style={{
            right: 'calc(10px + var(--safe-right))',
            bottom: 'calc(12px + var(--safe-bottom))',
          }}
        >
          {(hasHostiles || autoPursuitActive) && onToggleAutoPursuit ? (
            <button
              type="button"
              aria-label="Activer ou désactiver l’auto-poursuite"
              aria-pressed={autoPursuitActive}
              onPointerDown={(e) => {
                e.stopPropagation();
                onToggleAutoPursuit();
              }}
              className={`hud-holo flex h-10 min-w-[64px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
                autoPursuitActive
                  ? 'border-sky-300/85 bg-sky-400/24 text-white holo-glow-cyan'
                  : 'border-rose-400/50 text-rose-200'
              }`}
            >
              <Target className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Suivi</span>
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            aria-label="Rayon de minage et tracteur"
            onPointerDown={handleMine(true)}
            onPointerUp={handleMine(false)}
            onPointerCancel={handleMine(false)}
            onPointerLeave={handleMine(false, true)}
            className={`hud-holo flex h-10 min-w-[64px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 text-[10.5px] font-medium transition-colors whitespace-nowrap ${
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
            className={`hud-holo flex h-11 min-w-[64px] touch-none items-center justify-center gap-1 rounded-[3px] px-2 font-telemetry text-[10.5px] font-medium transition-colors whitespace-nowrap ${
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
            aria-label="Tir blasters plasma"
            onPointerDown={handleLaser(true)}
            onPointerUp={handleLaser(false)}
            onPointerCancel={handleLaser(false)}
            onPointerLeave={handleLaser(false, true)}
            className={`hud-holo flex h-11 min-w-[68px] touch-none items-center justify-center gap-1 rounded-[3px] px-2.5 font-display text-[11.5px] font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
              laserHeld
                ? 'border-sky-200 bg-sky-400/30 text-white holo-glow-cyan'
                : 'border-sky-300/60 text-sky-100'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
            <span>Feu</span>
          </button>
        </div>
      ) : (
        <div
          className="pointer-events-auto absolute z-20 flex flex-col items-end gap-1.5"
          style={{
            right: 'calc(10px + var(--safe-right))',
            bottom: 'calc(20px + var(--safe-bottom))',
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
              className={`hud-holo flex h-11 min-w-[74px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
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
            className={`hud-holo flex h-11 min-w-[74px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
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
            className={`hud-holo flex h-11 min-w-[74px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-2.5 font-telemetry text-[11px] font-medium transition-colors whitespace-nowrap ${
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
            aria-label="Tir blasters plasma"
            onPointerDown={handleLaser(true)}
            onPointerUp={handleLaser(false)}
            onPointerCancel={handleLaser(false)}
            onPointerLeave={handleLaser(false, true)}
            className={`hud-holo flex h-12 min-w-[76px] touch-none items-center justify-center gap-1.5 rounded-[3px] px-3 font-display text-[12px] font-semibold tracking-[0.12em] uppercase transition-colors whitespace-nowrap ${
              laserHeld
                ? 'border-sky-200 bg-sky-400/28 text-white holo-glow-cyan'
                : 'border-sky-300/60 text-sky-100'
            }`}
          >
            <Crosshair className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
            <span>Feu</span>
          </button>
        </div>
      )}
    </div>
  );
}
