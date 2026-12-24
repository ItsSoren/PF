import { useEffect, useRef } from 'react';
import type { RemotePilot } from '../multiplayer/turbowarpCloud';
import type { MapSnapshot, RadarTacticalBlip } from '../engine/types';
import type { ViewportLayoutMode } from '../hooks/useViewportMode';
import { tapProps } from '../utils/tap';

interface MiniRadarProps {
  visible: boolean;
  touchLayout?: boolean;
  viewportMode?: ViewportLayoutMode;
  getSnapshot: () => MapSnapshot | null;
  onOpenMap: () => void;
  remotePilots?: RemotePilot[];
  tacticalBlips?: RadarTacticalBlip[];
}

function hexToRgb(hex: number): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return `rgb(${r},${g},${b})`;
}

/**
 * Compact circular live orbital & proximity radar scope (Canvas 2D, zero backdrop-filter).
 * Anchors bottom-right on desktop (classic cockpit triad) and top-right below header on touch screens.
 */
export function MiniRadar({
  visible,
  touchLayout = false,
  viewportMode = 'desktop',
  getSnapshot,
  onOpenMap,
  remotePilots,
  tacticalBlips,
}: MiniRadarProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const getSnapshotRef = useRef(getSnapshot);
  const remotePilotsRef = useRef<RemotePilot[]>(remotePilots ?? []);
  const blipsRef = useRef<RadarTacticalBlip[]>(tacticalBlips ?? []);
  getSnapshotRef.current = getSnapshot;
  remotePilotsRef.current = remotePilots ?? [];
  blipsRef.current = tacticalBlips ?? [];

  useEffect(() => {
    if (!visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isTouch =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 900);
    const intervalMs = isTouch ? 170 : 90;

    const draw = () => {
      const snap = getSnapshotRef.current();
      if (!snap) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      const s = rect.width;
      const cx = s * 0.5;
      const cy = s * 0.5;
      const R = s * 0.44;

      ctx.clearRect(0, 0, s, s);

      // Translucent holographic orbital projection disc (zero backdrop-filter)
      const bg = ctx.createRadialGradient(cx, cy, R * 0.08, cx, cy, R);
      bg.addColorStop(0, 'rgba(10, 34, 62, 0.44)');
      bg.addColorStop(0.72, 'rgba(4, 14, 28, 0.5)');
      bg.addColorStop(1, 'rgba(2, 8, 18, 0.6)');
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = bg;
      ctx.fill();

      // Primary cyan hairline bezel
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.36)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Four outer optical holographic bracket arcs
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
      ctx.lineWidth = 1.1;
      const outerR = R + 3.2;
      for (let q = 0; q < 4; q++) {
        const start = q * (Math.PI * 0.5) - 0.28;
        const end = q * (Math.PI * 0.5) + 0.28;
        ctx.beginPath();
        ctx.arc(cx, cy, outerR, start, end);
        ctx.stroke();
      }

      // 24 fine degree registration ticks
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.28)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const inner = i % 6 === 0 ? R - 4.2 : i % 2 === 0 ? R - 2.4 : R - 1.4;
        ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
        ctx.lineTo(cx + Math.cos(a) * (R + 0.2), cy + Math.sin(a) * (R + 0.2));
      }
      ctx.stroke();

      // Clip interior
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, R - 1, 0, Math.PI * 2);
      ctx.clip();

      // Subtle holographic optical sweep wedge
      const sweepAngle = (performance.now() * 0.00095) % (Math.PI * 2);
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R - 1, sweepAngle - 0.52, sweepAngle);
      ctx.closePath();
      const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
      sweepGrad.addColorStop(0, 'rgba(56, 189, 248, 0.02)');
      sweepGrad.addColorStop(1, 'rgba(125, 211, 252, 0.14)');
      ctx.fillStyle = sweepGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.34)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(sweepAngle) * (R - 1), cy + Math.sin(sweepAngle) * (R - 1));
      ctx.stroke();
      ctx.restore();

      // Range rings & crisp axes
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.14)';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.5, 0, Math.PI * 2);
      ctx.moveTo(cx - R, cy);
      ctx.lineTo(cx + R, cy);
      ctx.moveTo(cx, cy - R);
      ctx.lineTo(cx, cy + R);
      ctx.stroke();

      // Auto-scale around system orbits so every planet stays legible
      let maxR = 6e10;
      for (let i = 0; i < snap.systemBodies.length; i++) {
        const b = snap.systemBodies[i];
        if (b.kind === 'planet') {
          const d = Math.hypot(b.xMeters, b.zMeters);
          if (d > maxR) maxR = d;
        }
      }
      const shipDist = Math.hypot(snap.shipLocalFromStar.x, snap.shipLocalFromStar.z);
      if (shipDist > maxR * 0.85) maxR = shipDist * 1.15;
      const invScale = (R * 0.84) / Math.max(maxR, 1);

      // Faint planetary orbit rings
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 0.65;
      for (let i = 0; i < snap.systemBodies.length; i++) {
        const b = snap.systemBodies[i];
        if (b.kind !== 'planet') continue;
        const orbPx = Math.hypot(b.xMeters, b.zMeters) * invScale;
        if (orbPx > 4 && orbPx < R) {
          ctx.beginPath();
          ctx.arc(cx, cy, orbPx, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      const sx = cx + snap.shipLocalFromStar.x * invScale;
      const sy = cy + snap.shipLocalFromStar.z * invScale;

      if (snap.targetId) {
        const target = snap.systemBodies.find((b) => b.id === snap.targetId);
        if (target) {
          const tx = cx + target.xMeters * invScale;
          const ty = cy + target.zMeters * invScale;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.56)';
          ctx.lineWidth = 1;
          ctx.setLineDash([2.5, 2.5]);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // Host star & planets
      for (let i = 0; i < snap.systemBodies.length; i++) {
        const b = snap.systemBodies[i];
        if (b.kind === 'moon') continue;
        const px = cx + b.xMeters * invScale;
        const py = cy + b.zMeters * invScale;
        const isTarget = b.id === snap.targetId;

        if (b.kind === 'star') {
          ctx.fillStyle = hexToRgb(b.colorHex);
          ctx.beginPath();
          ctx.arc(px, py, 2.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const r = b.hasRings ? 2.4 : 1.9;
          ctx.fillStyle = hexToRgb(b.colorHex);
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
          if (b.hasRings) {
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.ellipse(px, py, r * 1.9, r * 0.75, -0.35, 0, Math.PI * 2);
            ctx.stroke();
          }
          if (isTarget) {
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(px, py, r + 3.0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // Remote pilots in the same star system
      const peers = remotePilotsRef.current;
      for (let i = 0; i < peers.length; i++) {
        const peer = peers[i];
        if (!peer.sameSystem) continue;
        const px = cx + peer.xMeters * invScale;
        const py = cy + peer.zMeters * invScale;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.PI / 4);
        ctx.fillStyle = peer.colorHex;
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 0.7;
        ctx.fillRect(-2.1, -2.1, 4.2, 4.2);
        ctx.strokeRect(-2.1, -2.1, 4.2, 4.2);
        ctx.restore();
      }

      // Local tactical contacts (hostiles, aerial drones, wrecks, asteroids)
      const blips = blipsRef.current;
      if (blips.length > 0) {
        const localScale = (R * 0.62) / 3200;
        for (let i = 0; i < blips.length; i++) {
          const b = blips[i];
          const bx = sx + b.x * localScale;
          const by = sy + b.z * localScale;
          if (Math.hypot(bx - cx, by - cy) > R - 2) continue;
          if (b.kind === 'enemy' || b.kind === 'aerial') {
            ctx.fillStyle = b.kind === 'aerial' ? '#FB923C' : '#FF5C5C';
            ctx.beginPath();
            ctx.arc(bx, by, 2.3, 0, Math.PI * 2);
            ctx.fill();
          } else if (b.kind === 'ally_fighter') {
            ctx.fillStyle = '#34D399';
            ctx.beginPath();
            ctx.moveTo(bx, by - 2.6);
            ctx.lineTo(bx + 2.3, by + 1.9);
            ctx.lineTo(bx - 2.3, by + 1.9);
            ctx.closePath();
            ctx.fill();
          } else if (b.kind === 'wreck' || b.kind === 'salvage') {
            ctx.fillStyle = '#F59E0B';
            ctx.fillRect(bx - 1.9, by - 1.9, 3.8, 3.8);
          } else {
            ctx.fillStyle = 'rgba(52, 211, 153, 0.55)';
            ctx.beginPath();
            ctx.arc(bx, by, 1.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Spacecraft heading chevron
      const headAng = Math.atan2(snap.shipForward.z, snap.shipForward.x);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(headAng);
      ctx.fillStyle = '#38BDF8';
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(4.6, 0);
      ctx.lineTo(-2.8, -2.6);
      ctx.lineTo(-1.3, 0);
      ctx.lineTo(-2.8, 2.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
      ctx.restore();
    };

    draw();
    const timer = window.setInterval(draw, intervalMs);
    return () => window.clearInterval(timer);
  }, [visible]);

  if (!visible) return null;

  const isLandscapeMobile = touchLayout && viewportMode === 'mobile-landscape';
  const isPortraitMobile = touchLayout && !isLandscapeMobile;

  const openMapTap = tapProps(onOpenMap);

  return (
    <button
      type="button"
      {...openMapTap}
      aria-label="Ouvrir la carte spatiale"
      title="Ouvrir la carte spatiale (M)"
      className={`group pointer-events-auto absolute z-20 flex touch-manipulation items-center justify-center rounded-full transition-transform duration-150 hover:scale-[1.03] active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/80 ${
        isLandscapeMobile
          ? 'h-[48px] w-[48px]'
          : isPortraitMobile
            ? 'h-[50px] w-[50px]'
            : 'h-[98px] w-[98px]'
      }`}
      style={
        isLandscapeMobile
          ? {
              left: 'var(--hud-edge-l)',
              top: 'calc(var(--hud-edge-t) + 42px)',
            }
          : isPortraitMobile
            ? {
                left: 'var(--hud-edge-l)',
                top: 'calc(var(--hud-edge-t) + 74px)',
              }
            : {
                right: 'var(--hud-edge-r)',
                bottom: 'var(--hud-edge-b)',
              }
      }
    >
      <canvas ref={canvasRef} className="h-full w-full" />
      {!touchLayout && (
        <span className="holo-text pointer-events-none absolute -bottom-3 font-telemetry text-[9px] tracking-[0.18em] text-sky-200/80 group-hover:text-sky-100 group-hover:holo-glow-cyan transition-colors whitespace-nowrap">
          CARTE · M
        </span>
      )}
    </button>
  );
}
