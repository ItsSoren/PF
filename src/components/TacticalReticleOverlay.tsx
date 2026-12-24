import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { ReticleFrameData } from '../engine/types';

export interface TacticalReticleHandle {
  draw: (frame: ReticleFrameData) => void;
}

const FONT_MONO = '500 8.5px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const FONT_MONO_SM = '500 8px "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const MAX_LABEL_BOXES = 48;

interface LabelPool {
  count: number;
  x0: Float32Array;
  y0: Float32Array;
  x1: Float32Array;
  y1: Float32Array;
}

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  arm: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x - r, y - r + arm);
  ctx.lineTo(x - r, y - r);
  ctx.lineTo(x - r + arm, y - r);
  ctx.moveTo(x + r - arm, y - r);
  ctx.lineTo(x + r, y - r);
  ctx.lineTo(x + r, y - r + arm);
  ctx.moveTo(x + r, y + r - arm);
  ctx.lineTo(x + r, y + r);
  ctx.lineTo(x + r - arm, y + r);
  ctx.moveTo(x - r + arm, y + r);
  ctx.lineTo(x - r, y + r);
  ctx.lineTo(x - r, y + r - arm);
  ctx.stroke();
}

function drawAllyFighterChevron(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x - r, y + r * 0.55);
  ctx.lineTo(x, y - r * 0.72);
  ctx.lineTo(x + r, y + r * 0.55);
  ctx.stroke();
}

function formatMarkerTitle(label: string, classTag?: string): string {
  if (!classTag) return label;
  if (label.toLowerCase().startsWith(classTag.toLowerCase())) return label;
  return `${classTag} · ${label}`;
}

function boxOverlaps(pool: LabelPool, ax0: number, ay0: number, ax1: number, ay1: number): boolean {
  const pad = 2.5;
  for (let i = 0; i < pool.count; i++) {
    if (
      ax0 - pad < pool.x1[i] &&
      ax1 + pad > pool.x0[i] &&
      ay0 - pad < pool.y1[i] &&
      ay1 + pad > pool.y0[i]
    ) {
      return true;
    }
  }
  return false;
}

function drawDeclutteredLabel(
  ctx: CanvasRenderingContext2D,
  pool: LabelPool,
  text: string,
  anchorX: number,
  anchorY: number,
  font: string,
  color: string,
  preferAbove: boolean,
  required: boolean,
  w: number,
  topSafeY: number,
  bottomSafeY: number,
): boolean {
  ctx.font = font;
  const tw = Math.ceil(ctx.measureText(text).width) + 6;
  const th = 11;
  const halfW = tw * 0.5;
  const cx = Math.max(halfW + 6, Math.min(w - halfW - 6, anchorX));

  const baseTop = preferAbove ? anchorY - th : anchorY;
  const minY = topSafeY;
  const maxY = Math.max(minY, bottomSafeY - th);

  const stepDir = preferAbove ? -1 : 1;
  let chosenY = -1;

  // Try initial slot, then progressive vertical nudges (alternating preferred direction first)
  for (let attempt = 0; attempt < 7; attempt++) {
    let offset = 0;
    if (attempt > 0) {
      const tier = Math.ceil(attempt / 2);
      const dir = attempt % 2 === 1 ? stepDir : -stepDir;
      offset = dir * tier * (th + 3);
    }
    const y = Math.max(minY, Math.min(maxY, baseTop + offset));
    const x0 = cx - halfW;
    const x1 = cx + halfW;
    const y0 = y;
    const y1 = y + th;
    if (!boxOverlaps(pool, x0, y0, x1, y1)) {
      chosenY = y;
      if (pool.count < MAX_LABEL_BOXES) {
        const idx = pool.count++;
        pool.x0[idx] = x0;
        pool.y0[idx] = y0;
        pool.x1[idx] = x1;
        pool.y1[idx] = y1;
      }
      break;
    }
  }

  if (chosenY < 0) {
    if (!required) return false;
    chosenY = Math.max(minY, Math.min(maxY, baseTop));
    if (pool.count < MAX_LABEL_BOXES) {
      const idx = pool.count++;
      pool.x0[idx] = cx - halfW;
      pool.y0[idx] = chosenY;
      pool.x1[idx] = cx + halfW;
      pool.y1[idx] = chosenY + th;
    }
  }

  ctx.fillStyle = 'rgba(3, 8, 18, 0.38)';
  ctx.fillRect(cx - halfW, chosenY, tw, th);
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, chosenY + th * 0.5 + 0.5);
  return true;
}

function drawOffscreenChevron(
  ctx: CanvasRenderingContext2D,
  pool: LabelPool,
  rawX: number,
  rawY: number,
  angleDeg: number,
  color: string,
  size: number,
  w: number,
  h: number,
  leftSafeX: number,
  rightSafeX: number,
  topSafeY: number,
  bottomSafeY: number,
  label?: string,
  subLabel?: string,
  required = false,
): void {
  const x = Math.max(leftSafeX, Math.min(rightSafeX, rawX));
  const y = Math.max(topSafeY + 6, Math.min(bottomSafeY - 8, rawY));
  const rad = (angleDeg * Math.PI) / 180;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rad);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(-size * 0.65, -size * 0.68);
  ctx.lineTo(-size * 0.3, 0);
  ctx.lineTo(-size * 0.65, size * 0.68);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (label) {
    const text = subLabel ? `${label} · ${subLabel}` : label;
    const preferAbove = y > h * 0.78;
    drawDeclutteredLabel(
      ctx,
      pool,
      text,
      x,
      preferAbove ? y - size - 4 : y + size + 4,
      FONT_MONO_SM,
      color,
      preferAbove,
      required,
      w,
      topSafeY,
      bottomSafeY,
    );
  }
}

export const TacticalReticleOverlay = forwardRef<TacticalReticleHandle>(
  function TacticalReticleOverlay(_props, ref) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const sizeRef = useRef({ w: 0, h: 0, dpr: 1, safeT: 0, safeR: 0, safeB: 0, safeL: 0 });
    const poolRef = useRef<LabelPool>({
      count: 0,
      x0: new Float32Array(MAX_LABEL_BOXES),
      y0: new Float32Array(MAX_LABEL_BOXES),
      x1: new Float32Array(MAX_LABEL_BOXES),
      y1: new Float32Array(MAX_LABEL_BOXES),
    });

    useImperativeHandle(ref, () => ({
      draw(frame: ReticleFrameData) {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = Math.max(1, Math.round(frame.width));
        const h = Math.max(1, Math.round(frame.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (sizeRef.current.w !== w || sizeRef.current.h !== h || sizeRef.current.dpr !== dpr) {
          sizeRef.current.w = w;
          sizeRef.current.h = h;
          sizeRef.current.dpr = dpr;
          const cs = getComputedStyle(document.documentElement);
          sizeRef.current.safeT = Number.parseFloat(cs.getPropertyValue('--safe-top')) || 0;
          sizeRef.current.safeR = Number.parseFloat(cs.getPropertyValue('--safe-right')) || 0;
          sizeRef.current.safeB = Number.parseFloat(cs.getPropertyValue('--safe-bottom')) || 0;
          sizeRef.current.safeL = Number.parseFloat(cs.getPropertyValue('--safe-left')) || 0;
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);

        if (frame.mode === 'hyperspace') return;

        const pool = poolRef.current;
        pool.count = 0;

        const cx = w * 0.5;
        const cy = h * 0.5;
        const compact = w < 760 || h < 450;
        const isPortrait = h > w && w < 760;
        const leftSafeX = Math.max(16, sizeRef.current.safeL + 14);
        const rightSafeX = Math.max(leftSafeX + 20, w - Math.max(16, sizeRef.current.safeR + 14));
        const topSafeY = sizeRef.current.safeT + (isPortrait ? 88 : compact ? 52 : 80);
        const bottomSafeY = h - sizeRef.current.safeB - (compact ? 24 : 112);

        // 1. Minimalist holographic boresight crosshair
        const boreR = compact ? 13 : 16;
        const boreColor = frame.overheated
          ? 'rgba(248, 113, 113, 0.92)'
          : frame.lockedOn
            ? 'rgba(252, 165, 165, 0.92)'
            : frame.gimbalActive
              ? 'rgba(56, 189, 248, 0.85)'
              : 'rgba(226, 232, 240, 0.56)';

        ctx.strokeStyle = boreColor;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(cx - boreR - 6, cy);
        ctx.lineTo(cx - boreR + 2, cy);
        ctx.moveTo(cx + boreR - 2, cy);
        ctx.lineTo(cx + boreR + 6, cy);
        ctx.moveTo(cx, cy - boreR - 5);
        ctx.lineTo(cx, cy - boreR + 2);
        ctx.moveTo(cx, cy + boreR - 2);
        ctx.lineTo(cx, cy + boreR + 5);
        ctx.stroke();

        ctx.fillStyle = boreColor;
        ctx.beginPath();
        ctx.arc(cx, cy, 1.4, 0, Math.PI * 2);
        ctx.fill();

        // Subtle weapon heat arc (right side of boresight)
        if (frame.weaponHeat > 0.04) {
          const arcR = boreR + 7;
          const span = Math.min(1, frame.weaponHeat) * Math.PI * 0.62;
          ctx.strokeStyle = frame.overheated
            ? 'rgba(239, 68, 68, 0.95)'
            : frame.weaponHeat > 0.72
              ? 'rgba(251, 191, 36, 0.9)'
              : 'rgba(56, 189, 248, 0.78)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(cx, cy, arcR, -span * 0.5, span * 0.5);
          ctx.stroke();
        }

        // Subtle continuous overdrive ramp arc (left side of boresight)
        if (frame.thrustRampRatio > 0.035) {
          const arcR = boreR + 7;
          const span = Math.min(1, frame.thrustRampRatio) * Math.PI * 0.62;
          ctx.strokeStyle =
            frame.thrustRampRatio > 0.65
              ? 'rgba(167, 139, 250, 0.92)'
              : 'rgba(56, 189, 248, 0.78)';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(cx, cy, arcR, Math.PI - span * 0.5, Math.PI + span * 0.5);
          ctx.stroke();
        }

        // 2. Prograde velocity vector indicator
        if (frame.progradeOnScreen) {
          const px = (frame.progradeX / 100) * w;
          const py = (frame.progradeY / 100) * h;
          const distCenter = Math.hypot(px - cx, py - cy);
          if (distCenter > 10) {
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(px, py, 4.5, 0, Math.PI * 2);
            ctx.moveTo(px - 8, py);
            ctx.lineTo(px - 4.5, py);
            ctx.moveTo(px + 4.5, py);
            ctx.lineTo(px + 8, py);
            ctx.moveTo(px, py - 8);
            ctx.lineTo(px, py - 4.5);
            ctx.stroke();
          }
        }

        // 3. Gimbal aim point (minimal open crosshair, zero diamond or distracting tether)
        const gx = (frame.gimbalX / 100) * w;
        const gy = (frame.gimbalY / 100) * h;
        if (frame.gimbalActive) {
          const gColor = frame.autoPursuitActive
            ? 'rgba(52, 211, 153, 0.78)'
            : 'rgba(56, 189, 248, 0.78)';
          ctx.strokeStyle = gColor;
          ctx.lineWidth = 1.0;
          const arm = compact ? 4.5 : 5.5;
          const gap = 2;
          ctx.beginPath();
          ctx.moveTo(gx - arm, gy);
          ctx.lineTo(gx - gap, gy);
          ctx.moveTo(gx + gap, gy);
          ctx.lineTo(gx + arm, gy);
          ctx.moveTo(gx, gy - arm);
          ctx.lineTo(gx, gy - gap);
          ctx.moveTo(gx, gy + gap);
          ctx.lineTo(gx, gy + arm);
          ctx.stroke();
        }

        // 4. Minimalist predictive lead pip (open micro-crosshair, zero circle/ring)
        if (frame.leadPipOnScreen) {
          const lx = (frame.leadPipX / 100) * w;
          const ly = (frame.leadPipY / 100) * h;
          ctx.strokeStyle = frame.lockedOn
            ? 'rgba(248, 113, 113, 0.86)'
            : 'rgba(251, 191, 36, 0.76)';
          ctx.lineWidth = 1.0;
          const pArm = compact ? 4.5 : 5.5;
          const pGap = 2.2;
          ctx.beginPath();
          ctx.moveTo(lx - pArm, ly);
          ctx.lineTo(lx - pGap, ly);
          ctx.moveTo(lx + pGap, ly);
          ctx.lineTo(lx + pArm, ly);
          ctx.moveTo(lx, ly - pArm);
          ctx.lineTo(lx, ly - pGap);
          ctx.moveTo(lx, ly + pGap);
          ctx.lineTo(lx, ly + pArm);
          ctx.stroke();
        }

        // 5. Crisp hit-marker X
        if (frame.hitMarkerAlpha > 0.02) {
          const hx = frame.gimbalActive ? gx : cx;
          const hy = frame.gimbalActive ? gy : cy;
          const a = Math.min(1, frame.hitMarkerAlpha);
          const inner = 5;
          const outer = 12;
          ctx.strokeStyle = `rgba(255, 255, 255, ${a.toFixed(2)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(hx - outer, hy - outer);
          ctx.lineTo(hx - inner, hy - inner);
          ctx.moveTo(hx + outer, hy - outer);
          ctx.lineTo(hx + inner, hy - inner);
          ctx.moveTo(hx - outer, hy + outer);
          ctx.lineTo(hx - inner, hy + inner);
          ctx.moveTo(hx + outer, hy + outer);
          ctx.lineTo(hx + inner, hy + inner);
          ctx.stroke();
        }

        // 6. Tactical 3D markers — single clean 4-corner marker per target, open center, hairline bars
        const markers = frame.combatMarkers;

        for (let pass = 0; pass < 2; pass++) {
          const wantLocked = pass === 1;
          for (let i = 0; i < markers.length; i++) {
            const m = markers[i];
            if (Boolean(m.isLocked) !== wantLocked) continue;
            const isWeakpoint = m.kind === 'weakpoint';
            const isAllyFighter = m.kind === 'ally_fighter';
            const isHostile = m.kind === 'enemy' || m.kind === 'aerial';
            if (!m.onScreen) continue;

            const mx = (m.screenX / 100) * w;
            const my = (m.screenY / 100) * h;
            if (isAllyFighter) {
              const ar = compact ? 5.5 : 7;
              ctx.strokeStyle = m.colorHex;
              ctx.lineWidth = 1.25;
              drawAllyFighterChevron(ctx, mx, my, ar);
              continue;
            }
            if (isWeakpoint) {
              const wr = compact ? 6 : 7.5;
              ctx.strokeStyle = m.colorHex;
              ctx.lineWidth = 1.0;
              drawCornerBrackets(ctx, mx, my, wr, 2.5);

              const barW = compact ? 16 : 20;
              const bx = mx - barW * 0.5;
              const by = my - wr - 4;
              ctx.fillStyle = 'rgba(2, 6, 14, 0.48)';
              ctx.fillRect(bx, by, barW, 1.5);
              ctx.fillStyle = m.colorHex;
              ctx.fillRect(bx, by, barW * Math.max(0, Math.min(1, m.hpRatio)), 1.5);
              continue;
            }

            const r = m.isCapital
              ? compact ? 20 : 25
              : m.isLocked
                ? compact ? 14 : 18
                : isHostile
                  ? compact ? 11 : 14
                  : 9.5;

            ctx.strokeStyle = m.isLocked
              ? frame.lockedOn ? '#ff4d4f' : '#fbbf24'
              : m.colorHex;
            ctx.lineWidth = m.isLocked ? 1.35 : 1.05;
            drawCornerBrackets(ctx, mx, my, r, Math.max(3.5, r * 0.28));

            if (isHostile) {
              const barW = m.isCapital ? (compact ? 34 : 44) : m.isLocked ? (compact ? 24 : 30) : (compact ? 18 : 24);
              const barH = m.isCapital ? 2 : 1.5;
              const bx = mx - barW * 0.5;
              let by = my - r - 6;

              ctx.fillStyle = 'rgba(2, 6, 14, 0.48)';
              ctx.fillRect(bx, by, barW, barH);
              ctx.fillStyle = '#f87171';
              ctx.fillRect(bx, by, barW * Math.max(0, Math.min(1, m.hpRatio)), barH);

              if (m.shieldRatio > 0.01) {
                by -= barH + 1.5;
                ctx.fillStyle = 'rgba(2, 6, 14, 0.48)';
                ctx.fillRect(bx, by, barW, barH);
                ctx.fillStyle = '#38bdf8';
                ctx.fillRect(bx, by, barW * Math.max(0, Math.min(1, m.shieldRatio)), barH);
              }
            }
          }
        }

        // Label Priority 1: Locked combat target (compact name + distance below brackets)
        for (let i = 0; i < markers.length; i++) {
          const m = markers[i];
          if (!m.isLocked) continue;
          if (m.onScreen) {
            const mx = (m.screenX / 100) * w;
            const my = (m.screenY / 100) * h;
            const r = m.isCapital ? (compact ? 20 : 25) : (compact ? 14 : 18);
            const tag = `${formatMarkerTitle(m.label, m.classTag)} · ${m.distanceLabel}`;
            drawDeclutteredLabel(
              ctx,
              pool,
              tag,
              mx,
              my + r + 4,
              FONT_MONO,
              frame.lockedOn ? '#ffe4e6' : '#fef3c7',
              false,
              true,
              w,
              topSafeY,
              bottomSafeY,
            );
          } else {
            drawOffscreenChevron(
              ctx,
              pool,
              (m.edgeX / 100) * w,
              (m.edgeY / 100) * h,
              m.angleDeg,
              '#ff4d4f',
              8.5,
              w,
              h,
              leftSafeX,
              rightSafeX,
              topSafeY,
              bottomSafeY,
              formatMarkerTitle(m.label, m.classTag),
              m.distanceLabel,
              true,
            );
          }
        }

        // Label Priority 2: Multiplayer allies (placed cleanly above hull with collision avoidance)
        const allies = frame.allyMarkers;
        let targetAlreadyRendered = false;
        for (let i = 0; i < allies.length; i++) {
          const a = allies[i];
          if (frame.targetId === `ally:${a.slot}`) targetAlreadyRendered = true;
          if (a.onScreen) {
            const ax = (a.screenX / 100) * w;
            const ay = (a.screenY / 100) * h;
            const r = a.isSelected ? 18 : 13;
            ctx.strokeStyle = a.colorHex;
            ctx.lineWidth = a.isSelected ? 1.8 : 1.2;
            ctx.beginPath();
            ctx.moveTo(ax - r, ay - r + 5);
            ctx.lineTo(ax - r, ay - r);
            ctx.lineTo(ax - r + 5, ay - r);
            ctx.moveTo(ax + r - 5, ay - r);
            ctx.lineTo(ax + r, ay - r);
            ctx.lineTo(ax + r, ay - r + 5);
            ctx.stroke();

            drawDeclutteredLabel(
              ctx,
              pool,
              `${a.callsign} · ${a.distanceLabel}`,
              ax,
              ay - r - 4,
              FONT_MONO,
              a.colorHex,
              true,
              true,
              w,
              topSafeY,
              bottomSafeY,
            );
          } else {
            drawOffscreenChevron(
              ctx,
              pool,
              (a.edgeX / 100) * w,
              (a.edgeY / 100) * h,
              a.angleDeg,
              a.colorHex,
              7.5,
              w,
              h,
              leftSafeX,
              rightSafeX,
              topSafeY,
              bottomSafeY,
              a.callsign,
              a.distanceLabel,
              a.isSelected,
            );
          }
        }

        // Label Priority 3: Selected celestial / navigation target bracket
        if (frame.targetId && !targetAlreadyRendered && !frame.targetId.startsWith('enemy-')) {
          if (frame.targetOnScreen) {
            const tx = (frame.targetX / 100) * w;
            const ty = (frame.targetY / 100) * h;
            const r = compact ? 18 : 22;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.88)';
            ctx.lineWidth = 1.4;
            drawCornerBrackets(ctx, tx, ty, r, 6);

            drawDeclutteredLabel(
              ctx,
              pool,
              `${frame.targetName} · ${frame.targetDistance}`,
              tx,
              ty + r + 5,
              FONT_MONO,
              '#bae6fd',
              false,
              true,
              w,
              topSafeY,
              bottomSafeY,
            );
          } else {
            drawOffscreenChevron(
              ctx,
              pool,
              (frame.targetEdgeX / 100) * w,
              (frame.targetEdgeY / 100) * h,
              frame.targetAngleDeg,
              'rgba(56, 189, 248, 0.92)',
              7.5,
              w,
              h,
              leftSafeX,
              rightSafeX,
              topSafeY,
              bottomSafeY,
              frame.targetName,
              frame.targetDistance,
              true,
            );
          }
        }

        // Label Priority 4: Non-locked combat markers (clear class/fighter tags & distances)
        for (let i = 0; i < markers.length; i++) {
          const m = markers[i];
          if (m.isLocked) continue;
          const isWeakpoint = m.kind === 'weakpoint';
          const isAllyFighter = m.kind === 'ally_fighter';
          const isHostile = m.kind === 'enemy' || m.kind === 'aerial';
          if (m.onScreen) {
            if (!isHostile && !isWeakpoint && !isAllyFighter && compact) continue;
            const mx = (m.screenX / 100) * w;
            const my = (m.screenY / 100) * h;
            if (isAllyFighter) {
              const ar = compact ? 5.5 : 7;
              const allyTag = compact ? m.label : `${m.label} · ${m.distanceLabel}`;
              drawDeclutteredLabel(
                ctx,
                pool,
                allyTag,
                mx,
                my - ar - 3,
                FONT_MONO_SM,
                m.colorHex,
                true,
                false,
                w,
                topSafeY,
                bottomSafeY,
              );
              continue;
            }
            const r = isWeakpoint ? (compact ? 6 : 7.5) : m.isCapital ? (compact ? 20 : 25) : isHostile ? (compact ? 11 : 14) : 9.5;
            const text = isWeakpoint
              ? m.label
              : m.isCapital
                ? `${formatMarkerTitle(m.label, m.classTag)} · ${m.distanceLabel}`
                : compact
                  ? `${m.classTag ?? m.label} · ${m.distanceLabel}`
                  : `${formatMarkerTitle(m.label, m.classTag)} · ${m.distanceLabel}`;
            drawDeclutteredLabel(
              ctx,
              pool,
              text,
              mx,
              my + r + 3,
              FONT_MONO_SM,
              m.colorHex,
              false,
              Boolean(m.isCapital),
              w,
              topSafeY,
              bottomSafeY,
            );
          } else if (isHostile) {
            drawOffscreenChevron(
              ctx,
              pool,
              (m.edgeX / 100) * w,
              (m.edgeY / 100) * h,
              m.angleDeg,
              m.colorHex,
              6.5,
              w,
              h,
              leftSafeX,
              rightSafeX,
              topSafeY,
              bottomSafeY,
            );
          }
        }
      },
    }));

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[15] h-full w-full"
      />
    );
  },
);
