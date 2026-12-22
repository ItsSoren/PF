import { useEffect, useRef } from 'react';
import type { RemotePilot } from '../multiplayer/turbowarpCloud';
import type { MapSnapshot, RadarTacticalBlip } from '../engine/types';

interface MiniRadarProps {
  visible: boolean;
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
 * Compact circular live orbital mini-radar (Canvas 2D, zero backdrop-filter).
 * Tapping opens the full interactive 3D SpaceMapModal.
 */
export function MiniRadar({ visible, getSnapshot, onOpenMap, remotePilots, tacticalBlips }: MiniRadarProps) {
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
    const intervalMs = isTouch ? 170 : 95;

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
      const R = s * 0.45;

      ctx.clearRect(0, 0, s, s);

      // Clean circular dark radar disc (solid translucent rgba, zero backdrop-filter)
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(5, 9, 16, 0.72)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Clip interior
      ctx.beginPath();
      ctx.arc(cx, cy, R - 1, 0, Math.PI * 2);
      ctx.clip();

      // Range rings & faint crosshairs
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 0.75;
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
      const invScale = (R * 0.86) / Math.max(maxR, 1);

      // Faint planetary orbit rings
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      ctx.lineWidth = 0.7;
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

      // Line from ship to selected target (if inside current system)
      const sx = cx + snap.shipLocalFromStar.x * invScale;
      const sy = cy + snap.shipLocalFromStar.z * invScale;

      if (snap.targetId) {
        const target = snap.systemBodies.find((b) => b.id === snap.targetId);
        if (target) {
          const tx = cx + target.xMeters * invScale;
          const ty = cy + target.zMeters * invScale;
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.52)';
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
          ctx.arc(px, py, 2.8, 0, Math.PI * 2);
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
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.arc(px, py, r + 2.8, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }

      // Remote pilots in the same star system (TurboWarp Cloud, zero Firebase cost)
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

      // Local tactical contacts (hostiles, aerial drones, wrecks, asteroids, salvage beacons) around ship
      const blips = blipsRef.current;
      if (blips.length > 0) {
        const localScale = (R * 0.62) / 3200; // 3.2 km tactical bubble around ship
        for (let i = 0; i < blips.length; i++) {
          const b = blips[i];
          const bx = sx + b.x * localScale;
          const by = sy + b.z * localScale;
          if (Math.hypot(bx - cx, by - cy) > R - 2) continue;
          if (b.kind === 'enemy' || b.kind === 'aerial') {
            ctx.fillStyle = b.kind === 'aerial' ? '#FB7185' : '#F43F5E';
            ctx.beginPath();
            ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
            ctx.fill();
          } else if (b.kind === 'wreck' || b.kind === 'salvage') {
            ctx.fillStyle = '#F59E0B';
            ctx.fillRect(bx - 1.8, by - 1.8, 3.6, 3.6);
          } else {
            ctx.fillStyle = 'rgba(52, 211, 153, 0.72)';
            ctx.beginPath();
            ctx.arc(bx, by, 1.35, 0, Math.PI * 2);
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
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(4.2, 0);
      ctx.lineTo(-2.8, -2.5);
      ctx.lineTo(-1.3, 0);
      ctx.lineTo(-2.8, 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.restore();
    };

    draw();
    const timer = window.setInterval(draw, intervalMs);
    return () => window.clearInterval(timer);
  }, [visible]);

  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={onOpenMap}
      aria-label="Ouvrir la carte spatiale"
      title="Ouvrir la carte (M)"
      className="pointer-events-auto fixed right-3 top-[68px] z-20 flex h-[62px] w-[62px] items-center justify-center rounded-full transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]/70 sm:right-4 sm:top-[76px] sm:h-[84px] sm:w-[84px]"
    >
      <canvas ref={canvasRef} className="h-full w-full" />
    </button>
  );
}
