import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

const LAST_TOUCH_FIRE = new WeakMap<EventTarget, number>();
const DOWN_INFO = new WeakMap<EventTarget, { id: number; x: number; y: number }>();

const TAP_SLOP_PX = 28;
const CLICK_GUARD_MS = 480;

export interface TapHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void;
  onClick: (e: ReactMouseEvent<HTMLElement>) => void;
}

/**
 * Single-fire, zero-drop tap handler for touch/pen HUD & modal buttons.
 * - Fires immediately on touch/pen pointerup if finger moved <= TAP_SLOP_PX,
 *   bypassing mobile browser click suppression caused by touchmove jitter.
 * - Guards against trailing synthetic click double-fires.
 * - Preserves normal mouse clicks and keyboard Enter/Space activation via onClick.
 */
export function tapProps(action: () => void, stopProp = true): TapHandlers {
  return {
    onPointerDown: (e) => {
      if (stopProp) e.stopPropagation();
      if ((e.currentTarget as HTMLButtonElement).disabled) return;
      if (e.pointerType === 'touch' || e.pointerType === 'pen') {
        DOWN_INFO.set(e.currentTarget, {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
        });
      }
    },
    onPointerUp: (e) => {
      if (stopProp) e.stopPropagation();
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      const down = DOWN_INFO.get(e.currentTarget);
      DOWN_INFO.delete(e.currentTarget);
      if ((e.currentTarget as HTMLButtonElement).disabled) return;
      if (!down || down.id !== e.pointerId) return;
      const dist = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (dist > TAP_SLOP_PX) return;
      // Verify finger lifted over or close to the button
      const rect = e.currentTarget.getBoundingClientRect();
      const pad = 24;
      if (
        e.clientX < rect.left - pad ||
        e.clientX > rect.right + pad ||
        e.clientY < rect.top - pad ||
        e.clientY > rect.bottom + pad
      ) {
        return;
      }
      LAST_TOUCH_FIRE.set(e.currentTarget, performance.now());
      action();
    },
    onPointerCancel: (e) => {
      DOWN_INFO.delete(e.currentTarget);
    },
    onClick: (e) => {
      if (stopProp) e.stopPropagation();
      if ((e.currentTarget as HTMLButtonElement).disabled) return;
      const last = LAST_TOUCH_FIRE.get(e.currentTarget);
      if (last !== undefined && performance.now() - last < CLICK_GUARD_MS) {
        e.preventDefault();
        return;
      }
      action();
    },
  };
}
