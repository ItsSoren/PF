import { Compass, Crosshair, Minus, Navigation, Plus, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AU_METERS, LY_METERS } from '../engine/coordinates';
import type { MapSnapshot } from '../engine/types';
import type { RemotePilot } from '../multiplayer/turbowarpCloud';

export type MapScalePreset = 'system' | 'heliosphere' | 'sector' | 'galaxies';

interface SpaceMapModalProps {
  open: boolean;
  onClose: () => void;
  getSnapshot: () => MapSnapshot | null;
  onSelectTarget: (id: string) => void;
  onJumpToTarget: (id: string) => void;
  remotePilots?: RemotePilot[];
}

interface HitNode {
  id: string;
  name: string;
  kindLabel: string;
  distanceLabel: string;
  sx: number;
  sy: number;
  hitR: number;
  kind: 'star' | 'planet' | 'moon' | 'galaxy' | 'ally';
}

interface QuickChip {
  id: string;
  name: string;
  dist: string;
  colorHex: number;
  kind: 'star' | 'planet' | 'moon' | 'galaxy';
}

const SCALE_PRESETS: Array<{ id: MapScalePreset; label: string }> = [
  { id: 'system', label: 'Système' },
  { id: 'heliosphere', label: 'Héliosphère' },
  { id: 'sector', label: 'Secteur' },
  { id: 'galaxies', label: 'Galaxies' },
];

function hexToCss(hex: number, alpha = 1): string {
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

function shadeHex(hex: number, factor: number): string {
  const r = Math.min(255, Math.max(0, Math.round(((hex >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((hex >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((hex & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

function formatScaleBar(meters: number): string {
  if (meters >= LY_METERS * 0.25) return `${(meters / LY_METERS).toFixed(1)} al`;
  if (meters >= AU_METERS * 0.2) return `${(meters / AU_METERS).toFixed(2)} UA`;
  const km = meters / 1000;
  if (km >= 1e9) return `${(km / 1e9).toFixed(2)} Md km`;
  if (km >= 1e6) return `${(km / 1e6).toFixed(2)} M km`;
  if (km >= 1e3) return `${Math.round(km).toLocaleString('fr-FR')} km`;
  return `${Math.round(km)} km`;
}

function formatRadiusKm(meters: number): string {
  const km = meters / 1000;
  if (km >= 1000) return `${Math.round(km).toLocaleString('fr-FR')} km`;
  return `${Math.round(km)} km`;
}

function getHabitableBandMeters(spectralClass: string): [number, number] {
  switch (spectralClass) {
    case 'O': return [2.4e11, 3.8e11];
    case 'B': return [1.65e11, 2.65e11];
    case 'A': return [1.15e11, 1.85e11];
    case 'F': return [8.2e10, 1.32e11];
    case 'G': return [5.4e10, 9.2e10];
    case 'K': return [3.2e10, 5.6e10];
    default: return [1.6e10, 3.0e10];
  }
}

function detHash(i: number, seed: number): number {
  const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

export function SpaceMapModal({
  open,
  onClose,
  getSnapshot,
  onSelectTarget,
  onJumpToTarget,
  remotePilots = [],
}: SpaceMapModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hitNodesRef = useRef<HitNode[]>([]);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);
  const dragRef = useRef<{ active: boolean; lx: number; ly: number; moved: number }>({
    active: false,
    lx: 0,
    ly: 0,
    moved: 0,
  });

  const [snapshot, setSnapshot] = useState<MapSnapshot | null>(null);
  const [preset, setPreset] = useState<MapScalePreset>('system');
  const [viewSpan, setViewSpan] = useState<number>(8.5e7);
  const [yaw, setYaw] = useState<number>(0.45);
  const [pitch, setPitch] = useState<number>(0.58);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [focusCenter, setFocusCenter] = useState<[number, number, number]>([0, 0, 0]);
  const [focusedOnShip, setFocusedOnShip] = useState(false);

  const renderStateRef = useRef({
    snapshot: null as MapSnapshot | null,
    viewSpan: 8.5e7,
    yaw: 0.45,
    pitch: 0.58,
    inspectedId: null as string | null,
    focusCenter: [0, 0, 0] as [number, number, number],
    focusedOnShip: false,
    remotePilots: [] as RemotePilot[],
  });
  renderStateRef.current = {
    snapshot,
    viewSpan,
    yaw,
    pitch,
    inspectedId,
    focusCenter,
    focusedOnShip,
    remotePilots,
  };

  // Sync live telemetry snapshot at battery-friendly 4 Hz while map is open (no animation state re-renders!)
  useEffect(() => {
    if (!open) return;
    const first = getSnapshot();
    if (first) {
      setSnapshot(first);
      setInspectedId(first.targetId);
      const maxOrbit = first.systemBodies.reduce(
        (m, b) => Math.max(m, Math.hypot(b.xMeters, b.yMeters, b.zMeters)),
        6e10,
      );
      setViewSpan(maxOrbit * 1.28);
      setPreset('system');
      setFocusCenter([0, 0, 0]);
      setFocusedOnShip(false);
    }

    const timer = window.setInterval(() => {
      const next = getSnapshot();
      if (next) setSnapshot(next);
    }, 280);
    return () => window.clearInterval(timer);
  }, [open, getSnapshot]);

  const applyPreset = useCallback(
    (p: MapScalePreset) => {
      setPreset(p);
      setFocusCenter([0, 0, 0]);
      setFocusedOnShip(false);
      if (p === 'system' && snapshot) {
        const maxOrbit = snapshot.systemBodies.reduce(
          (m, b) => Math.max(m, Math.hypot(b.xMeters, b.yMeters, b.zMeters)),
          6e10,
        );
        setViewSpan(maxOrbit * 1.28);
      } else if (p === 'heliosphere' && snapshot) {
        const maxOrbit = snapshot.systemBodies.reduce(
          (m, b) => Math.max(m, Math.hypot(b.xMeters, b.yMeters, b.zMeters)),
          6e10,
        );
        setViewSpan(Math.max(AU_METERS * 4.5, maxOrbit * 3.2));
      } else if (p === 'sector') {
        setViewSpan(18 * LY_METERS);
      } else {
        setViewSpan(220 * LY_METERS);
      }
    },
    [snapshot],
  );

  const recenterOnShip = useCallback(() => {
    if (!snapshot) return;
    setFocusCenter([
      snapshot.shipLocalFromStar.x,
      snapshot.shipLocalFromStar.y,
      snapshot.shipLocalFromStar.z,
    ]);
    setFocusedOnShip(true);
  }, [snapshot]);

  const resetView = useCallback(() => {
    setFocusCenter([0, 0, 0]);
    setFocusedOnShip(false);
    setYaw(0.45);
    setPitch(0.58);
    applyPreset(preset);
  }, [applyPreset, preset]);

  const focusAndSelect = useCallback(
    (id: string) => {
      setInspectedId(id);
      onSelectTarget(id);
      if (!snapshot) return;
      const body = snapshot.systemBodies.find((b) => b.id === id);
      if (body) {
        if (preset === 'sector' || preset === 'galaxies') applyPreset('system');
        setFocusCenter([body.xMeters * 0.82, body.yMeters * 0.82, body.zMeters * 0.82]);
        if (body.kind === 'moon') {
          setViewSpan((prev) => Math.min(prev, Math.max(2.5e8, body.radiusMeters * 320)));
        }
        setFocusedOnShip(false);
        return;
      }
      const st = snapshot.neighborStars.find((s) => s.id === id);
      if (st) {
        if (preset !== 'sector') {
          setPreset('sector');
          setViewSpan(Math.max(8 * LY_METERS, Math.hypot(st.xMeters, st.yMeters, st.zMeters) * 1.35));
        }
        setFocusCenter([st.xMeters * 0.35, st.yMeters * 0.35, st.zMeters * 0.35]);
        setFocusedOnShip(false);
        return;
      }
      const gal = snapshot.galaxies.find((g) => g.id === id);
      if (gal && preset !== 'galaxies') {
        applyPreset('galaxies');
      }
    },
    [snapshot, onSelectTarget, preset, applyPreset],
  );

  // Build quick-select destination pills for thumb navigation on mobile
  const quickChips: QuickChip[] = useMemo(() => {
    if (!snapshot) return [];
    if (preset === 'galaxies') {
      return snapshot.galaxies.map((g) => ({
        id: g.id,
        name: g.name,
        dist: g.distanceLabel,
        colorHex: g.colorHex,
        kind: 'galaxy',
      }));
    }
    if (preset === 'sector') {
      return snapshot.neighborStars.slice(0, 12).map((s) => ({
        id: s.id,
        name: s.name,
        dist: s.distanceLabel,
        colorHex: s.colorHex,
        kind: 'star',
      }));
    }
    return snapshot.systemBodies
      .filter((b) => b.kind !== 'moon' || viewSpan < 8e9 || activeBodyIsNear(b.parentPlanetId, inspectedId, snapshot))
      .slice(0, 16)
      .map((b) => ({
        id: b.id,
        name: b.name,
        dist: b.distanceLabel,
        colorHex: b.colorHex,
        kind: b.kind,
      }));
  }, [snapshot, preset, viewSpan, inspectedId]);

  // Draw 3D-tilted Tactical Star Map via throttled rAF (zero idle React re-renders)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    let lastDraw = 0;

    const drawFrame = (now: number) => {
      rafId = requestAnimationFrame(drawFrame);
      if (now - lastDraw < 33) return; // ~30 fps cap
      lastDraw = now;

      const st = renderStateRef.current;
      const snapshot = st.snapshot;
      if (!snapshot) return;
      const viewSpan = st.viewSpan;
      const yaw = st.yaw;
      const pitch = st.pitch;
      const inspectedId = st.inspectedId;
      const focusCenter = st.focusCenter;
      const focusedOnShip = st.focusedOnShip;
      const pulsePhase = (now * 0.00075) % 1;

      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;

    const dpr = Math.min(1.75, window.devicePixelRatio || 1);
    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const cw = rect.width;
    const ch = rect.height;
    const cx = cw * 0.5;
    const cy = ch * 0.5;
    const radiusPx = Math.min(cw, ch) * 0.42;

    const fx = focusedOnShip ? snapshot.shipLocalFromStar.x : focusCenter[0];
    const fy = focusedOnShip ? snapshot.shipLocalFromStar.y : focusCenter[1];
    const fz = focusedOnShip ? snapshot.shipLocalFromStar.z : focusCenter[2];

    // Deep obsidian tactical gradient + subtle cosmic grid wash
    const bgGrad = ctx.createRadialGradient(cx, cy, radiusPx * 0.06, cx, cy, Math.max(cw, ch) * 0.78);
    bgGrad.addColorStop(0, '#0D192B');
    bgGrad.addColorStop(0.5, '#070D17');
    bgGrad.addColorStop(1, '#030509');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cw, ch);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const project = (wx: number, wy: number, wz: number): { sx: number; sy: number; depth: number } => {
      const nx = (wx - fx) / viewSpan;
      const ny = (wy - fy) / viewSpan;
      const nz = (wz - fz) / viewSpan;
      const rx = nx * cosY - nz * sinY;
      const rz0 = nx * sinY + nz * cosY;
      const ry = ny * cosP - rz0 * sinP;
      const rz = ny * sinP + rz0 * cosP;
      // Subtle perspective foreshortening without warping straight vectors
      const persp = 1 / (1 - Math.max(-0.45, Math.min(0.45, rz * 0.22)));
      return {
        sx: cx + rx * radiusPx * persp,
        sy: cy - ry * radiusPx * persp,
        depth: rz,
      };
    };

    // Draw reference concentric ecliptic rings + perimeter degree ticks (centered around star 0,0,0)
    const ringScales = [0.25, 0.5, 0.75, 1.0];
    for (let rIdx = 0; rIdx < ringScales.length; rIdx++) {
      const f = ringScales[rIdx];
      ctx.strokeStyle =
        rIdx === ringScales.length - 1 ? 'rgba(56, 189, 248, 0.16)' : 'rgba(148, 163, 184, 0.09)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const segs = 72;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const p = project(Math.cos(a) * viewSpan * f, 0, Math.sin(a) * viewSpan * f);
        if (i === 0) ctx.moveTo(p.sx, p.sy);
        else ctx.lineTo(p.sx, p.sy);
      }
      ctx.stroke();

      // Subtle labeled distance markers on alternating ecliptic range rings
      if (rIdx === 1 || rIdx === 3) {
        const lp = project(viewSpan * f, 0, 0);
        if (lp.sx > 22 && lp.sx < cw - 28 && lp.sy > 18 && lp.sy < ch - 18) {
          ctx.font = '500 8.5px "IBM Plex Mono", monospace';
          ctx.fillStyle = rIdx === 3 ? 'rgba(56, 189, 248, 0.56)' : 'rgba(148, 163, 184, 0.36)';
          ctx.textAlign = 'left';
          ctx.fillText(formatScaleBar(viewSpan * f), lp.sx + 4, lp.sy - 3);
        }
      }
    }

    // Azimuth degree ticks & cardinal compass labels on outer ecliptic ring
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let deg = 0; deg < 360; deg += 15) {
      const a = (deg * Math.PI) / 180;
      const len = deg % 90 === 0 ? 0.91 : deg % 45 === 0 ? 0.94 : 0.97;
      const p1 = project(Math.cos(a) * viewSpan * len, 0, Math.sin(a) * viewSpan * len);
      const p2 = project(Math.cos(a) * viewSpan * 1.02, 0, Math.sin(a) * viewSpan * 1.02);
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
    }
    ctx.stroke();

    ctx.font = '500 9px "IBM Plex Mono", monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';
    ctx.textAlign = 'center';
    const cardinals: Array<{ deg: number; label: string }> = [
      { deg: 0, label: '000°' },
      { deg: 90, label: '090°' },
      { deg: 180, label: '180°' },
      { deg: 270, label: '270°' },
    ];
    for (const c of cardinals) {
      const a = (c.deg * Math.PI) / 180;
      const cp = project(Math.cos(a) * viewSpan * 1.09, 0, Math.sin(a) * viewSpan * 1.09);
      if (cp.sx > 14 && cp.sx < cw - 14 && cp.sy > 14 && cp.sy < ch - 14) {
        ctx.fillText(c.label, cp.sx, cp.sy + 3);
      }
    }

    // Cross axes
    const ax1 = project(-viewSpan, 0, 0);
    const ax2 = project(viewSpan, 0, 0);
    const az1 = project(0, 0, -viewSpan);
    const az2 = project(0, 0, viewSpan);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.beginPath();
    ctx.moveTo(ax1.sx, ax1.sy);
    ctx.lineTo(ax2.sx, ax2.sy);
    ctx.moveTo(az1.sx, az1.sy);
    ctx.lineTo(az2.sx, az2.sy);
    ctx.stroke();

    // Subtle deterministic habitable zone annulus & asteroid belt in system/heliosphere view
    if (viewSpan < 45 * LY_METERS && viewSpan < AU_METERS * 35) {
      const [hzIn, hzOut] = getHabitableBandMeters(snapshot.starSpectralClass);
      if ((hzOut / viewSpan) * radiusPx > 14 && (hzIn / viewSpan) * radiusPx < Math.max(cw, ch) * 1.4) {
        ctx.save();
        ctx.beginPath();
        const segs = 72;
        for (let i = 0; i <= segs; i++) {
          const a = (i / segs) * Math.PI * 2;
          const p = project(Math.cos(a) * hzOut, 0, Math.sin(a) * hzOut);
          if (i === 0) ctx.moveTo(p.sx, p.sy);
          else ctx.lineTo(p.sx, p.sy);
        }
        for (let i = segs; i >= 0; i--) {
          const a = (i / segs) * Math.PI * 2;
          const p = project(Math.cos(a) * hzIn, 0, Math.sin(a) * hzIn);
          ctx.lineTo(p.sx, p.sy);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(52, 211, 153, 0.045)';
        ctx.fill();
        ctx.restore();
      }

      // Deterministic mid-system asteroid dust belt between terrestrial & gas giant orbits
      const beltR = hzOut * 1.52;
      const beltPx = (beltR / viewSpan) * radiusPx;
      if (beltPx > 22 && beltPx < Math.max(cw, ch) * 1.6) {
        const seedNum = snapshot.systemCoords.x * 13 + snapshot.systemCoords.z * 29 + 7;
        ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
        for (let i = 0; i < 88; i++) {
          const ang = detHash(i, seedNum) * Math.PI * 2;
          const rad = beltR * (0.91 + detHash(i + 100, seedNum) * 0.18);
          const elev = (detHash(i + 200, seedNum) - 0.5) * beltR * 0.035;
          const ap = project(Math.cos(ang) * rad, elev, Math.sin(ang) * rad);
          if (ap.sx >= 0 && ap.sx <= cw && ap.sy >= 0 && ap.sy <= ch) {
            ctx.fillRect(ap.sx, ap.sy, 1.3, 1.3);
          }
        }
      }
    }

    const hits: HitNode[] = [];
    const activeId = inspectedId ?? snapshot.targetId;
    let selectedScreenPos: { sx: number; sy: number; distLabel: string } | null = null;

    // 1. Extragalactic Mode (Milky Way Spiral + 5 Distant Galaxies)
    if (viewSpan > 45 * LY_METERS) {
      const coreP = project(0, 0, 0);

      // Soft spiral arms for Milky Way center
      ctx.save();
      ctx.translate(coreP.sx, coreP.sy);
      for (let arm = 0; arm < 2; arm++) {
        ctx.beginPath();
        for (let t = 0; t <= 24; t++) {
          const u = t / 24;
          const theta = arm * Math.PI + u * 2.85;
          const rr = u * 34;
          const px = Math.cos(theta) * rr;
          const py = Math.sin(theta) * rr * Math.max(0.28, Math.sin(pitch));
          if (t === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = 'rgba(147, 197, 253, 0.28)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      ctx.restore();

      const mwGlow = ctx.createRadialGradient(coreP.sx, coreP.sy, 2, coreP.sx, coreP.sy, 32);
      mwGlow.addColorStop(0, 'rgba(255, 229, 180, 0.96)');
      mwGlow.addColorStop(0.4, 'rgba(125, 182, 255, 0.36)');
      mwGlow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = mwGlow;
      ctx.beginPath();
      ctx.arc(coreP.sx, coreP.sy, 32, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '500 10.5px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillStyle = '#E2E8F0';
      ctx.textAlign = 'center';
      ctx.fillText(`Voie Lactée · ${snapshot.systemName}`, coreP.sx, coreP.sy + 28);

      for (let i = 0; i < Math.min(36, snapshot.neighborStars.length); i++) {
        const st = snapshot.neighborStars[i];
        const p = project(st.xMeters * 1.6, st.yMeters * 1.6, st.zMeters * 1.6);
        ctx.fillStyle = hexToCss(st.colorHex, 0.6);
        ctx.fillRect(p.sx - 1, p.sy - 1, 2, 2);
      }

      snapshot.galaxies.forEach((g, idx) => {
        const distShell = viewSpan * (0.58 + (idx % 3) * 0.16);
        const gx = g.dir[0] * distShell;
        const gy = g.dir[1] * distShell;
        const gz = g.dir[2] * distShell;
        const p = project(gx, gy, gz);
        const pBase = project(gx, 0, gz);
        const selected = activeId === g.id;

        // 3D Elevation drop stem to ecliptic plane
        ctx.strokeStyle = selected ? 'rgba(196, 181, 253, 0.45)' : 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(pBase.sx, pBase.sy);
        ctx.lineTo(p.sx, p.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.beginPath();
        ctx.arc(pBase.sx, pBase.sy, 2, 0, Math.PI * 2);
        ctx.fill();

        const gGlow = ctx.createRadialGradient(p.sx, p.sy, 1.5, p.sx, p.sy, selected ? 28 : 20);
        gGlow.addColorStop(0, '#FFFFFF');
        gGlow.addColorStop(0.25, hexToCss(g.colorHex, 0.92));
        gGlow.addColorStop(0.65, hexToCss(g.colorHex, 0.32));
        gGlow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gGlow;
        ctx.beginPath();
        ctx.ellipse(p.sx, p.sy, selected ? 24 : 18, selected ? 10 : 7.5, -0.38 + idx * 0.45, 0, Math.PI * 2);
        ctx.fill();

        if (selected) {
          selectedScreenPos = { sx: p.sx, sy: p.sy, distLabel: g.distanceLabel };
          ctx.strokeStyle = '#C4B5FD';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, 19, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = '500 10.5px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillStyle = selected ? '#DDD6FE' : '#CBD5E1';
        ctx.textAlign = 'center';
        ctx.fillText(g.name, p.sx, p.sy + 21);

        hits.push({
          id: g.id,
          name: g.name,
          kindLabel: g.kindLabel,
          distanceLabel: g.distanceLabel,
          sx: p.sx,
          sy: p.sy,
          hitR: 38,
          kind: 'galaxy',
        });
      });
    } else {
      // 2. Render Neighbor Stars when zoomed to Heliosphere / Sector scale
      if (viewSpan >= 5.5e8) {
        for (const st of snapshot.neighborStars) {
          const dist = Math.hypot(st.xMeters, st.yMeters, st.zMeters);
          if (dist > viewSpan * 1.5) continue;
          const p = project(st.xMeters, st.yMeters, st.zMeters);
          if (p.sx < -24 || p.sx > cw + 24 || p.sy < -24 || p.sy > ch + 24) continue;

          const selected = activeId === st.id;
          if (viewSpan >= AU_METERS * 40 || selected) {
            const pBase = project(st.xMeters, 0, st.zMeters);
            ctx.strokeStyle = selected ? 'rgba(253, 230, 138, 0.38)' : 'rgba(148, 163, 184, 0.14)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(pBase.sx, pBase.sy);
            ctx.lineTo(p.sx, p.sy);
            ctx.stroke();
          }

          const dotR = selected ? 6.5 : 3.8;
          const sg = ctx.createRadialGradient(p.sx, p.sy, 0.5, p.sx, p.sy, dotR * 2.2);
          sg.addColorStop(0, '#FFFFFF');
          sg.addColorStop(0.4, hexToCss(st.colorHex, 0.92));
          sg.addColorStop(1, hexToCss(st.colorHex, 0));
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(p.sx, p.sy, dotR * 2.2, 0, Math.PI * 2);
          ctx.fill();

          if (selected) {
            selectedScreenPos = { sx: p.sx, sy: p.sy, distLabel: st.distanceLabel };
            ctx.strokeStyle = '#FDE68A';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(p.sx, p.sy, 11, 0, Math.PI * 2);
            ctx.stroke();
          }

          if (viewSpan >= AU_METERS * 45 || selected) {
            ctx.font = '10px "Plus Jakarta Sans", system-ui, sans-serif';
            ctx.fillStyle = selected ? '#FEF3C7' : 'rgba(226, 232, 240, 0.78)';
            ctx.textAlign = 'left';
            ctx.fillText(st.name, p.sx + 9, p.sy + 3);
          }

          hits.push({
            id: st.id,
            name: st.name,
            kindLabel: st.kindLabel,
            distanceLabel: st.distanceLabel,
            sx: p.sx,
            sy: p.sy,
            hitR: 30,
            kind: 'star',
          });
        }
      }

      // 3. Host Star + Planetary Orbits + Moon Sub-Orbits + 3D Shaded Mini-Planets
      const bodyById = new Map(snapshot.systemBodies.map((b) => [b.id, b]));
      for (const body of snapshot.systemBodies) {
        if (body.kind === 'planet' && body.orbitRadiusMeters > 0) {
          const orbitPx = (body.orbitRadiusMeters / viewSpan) * radiusPx;
          if (orbitPx > 6 && orbitPx < Math.max(cw, ch) * 2.2) {
            const isSel = activeId === body.id;
            ctx.strokeStyle = isSel ? 'rgba(56, 189, 248, 0.62)' : 'rgba(148, 163, 184, 0.16)';
            ctx.lineWidth = isSel ? 1.5 : 1;
            ctx.beginPath();
            const segs = 72;
            for (let i = 0; i <= segs; i++) {
              const a = (i / segs) * Math.PI * 2;
              const op = project(
                Math.cos(a) * body.orbitRadiusMeters,
                0,
                Math.sin(a) * body.orbitRadiusMeters,
              );
              if (i === 0) ctx.moveTo(op.sx, op.sy);
              else ctx.lineTo(op.sx, op.sy);
            }
            ctx.stroke();
          }
        } else if (body.kind === 'moon' && body.parentPlanetId && viewSpan < 2e11) {
          const parent = bodyById.get(body.parentPlanetId);
          if (parent) {
            const mOrbitR = Math.hypot(
              body.xMeters - parent.xMeters,
              body.yMeters - parent.yMeters,
              body.zMeters - parent.zMeters,
            );
            const mPx = (mOrbitR / viewSpan) * radiusPx;
            if (mPx > 6 && mPx < Math.max(cw, ch)) {
              ctx.strokeStyle =
                activeId === body.id ? 'rgba(56, 189, 248, 0.55)' : 'rgba(148, 163, 184, 0.18)';
              ctx.lineWidth = activeId === body.id ? 1.1 : 0.75;
              ctx.beginPath();
              const segs = 36;
              for (let i = 0; i <= segs; i++) {
                const a = (i / segs) * Math.PI * 2;
                const op = project(
                  parent.xMeters + Math.cos(a) * mOrbitR,
                  parent.yMeters,
                  parent.zMeters + Math.sin(a) * mOrbitR,
                );
                if (i === 0) ctx.moveTo(op.sx, op.sy);
                else ctx.lineTo(op.sx, op.sy);
              }
              ctx.stroke();
            }
          }
        }
      }

      const starScreen = project(0, 0, 0);
      const projectedBodies = snapshot.systemBodies
        .map((body) => ({ body, proj: project(body.xMeters, body.yMeters, body.zMeters) }))
        .sort((a, b) => a.proj.depth - b.proj.depth);

      for (const { body, proj } of projectedBodies) {
        if (body.kind === 'moon' && viewSpan > 2.4e11 && activeId !== body.id) continue;
        if (proj.sx < -40 || proj.sx > cw + 40 || proj.sy < -40 || proj.sy > ch + 40) continue;

        const selected = activeId === body.id;
        if (selected) {
          selectedScreenPos = { sx: proj.sx, sy: proj.sy, distLabel: body.distanceLabel };
        }

        if (body.kind === 'star') {
          const glowR = viewSpan > 1e12 ? 14 : 24;
          const sg = ctx.createRadialGradient(proj.sx, proj.sy, 1.5, proj.sx, proj.sy, glowR);
          sg.addColorStop(0, '#FFFFFF');
          sg.addColorStop(0.28, hexToCss(body.colorHex, 0.96));
          sg.addColorStop(0.65, hexToCss(body.colorHex, 0.28));
          sg.addColorStop(1, hexToCss(body.colorHex, 0));
          ctx.fillStyle = sg;
          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, glowR, 0, Math.PI * 2);
          ctx.fill();

          if (selected) {
            ctx.strokeStyle = '#FDE68A';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, 15, 0, Math.PI * 2);
            ctx.stroke();
          }

          ctx.font = '500 10.5px "Plus Jakarta Sans", system-ui, sans-serif';
          ctx.fillStyle = '#FEF3C7';
          ctx.textAlign = 'center';
          ctx.fillText(body.name, proj.sx, proj.sy + 20);
        } else {
          // Vertical stem if body is off the Y=0 ecliptic plane
          if (Math.abs(body.yMeters) > viewSpan * 0.008) {
            const baseP = project(body.xMeters, 0, body.zMeters);
            ctx.strokeStyle = selected ? 'rgba(56, 189, 248, 0.42)' : 'rgba(148, 163, 184, 0.22)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(baseP.sx, baseP.sy);
            ctx.lineTo(proj.sx, proj.sy);
            ctx.stroke();
          }

          const rPx =
            body.kind === 'moon'
              ? 3.2
              : Math.max(4.5, Math.min(11.5, (body.radiusMeters / viewSpan) * radiusPx * 32));

          // Directional vector toward star in screen space for realistic 3D terminator shading
          const ldx = starScreen.sx - proj.sx;
          const ldy = starScreen.sy - proj.sy;
          const lLen = Math.hypot(ldx, ldy) || 1;
          const hx = proj.sx + (ldx / lLen) * (rPx * 0.36);
          const hy = proj.sy + (ldy / lLen) * (rPx * 0.36);

          // Soft atmosphere rim glow
          if (body.kind === 'planet') {
            const atmo = ctx.createRadialGradient(proj.sx, proj.sy, rPx * 0.85, proj.sx, proj.sy, rPx * 1.48);
            atmo.addColorStop(0, hexToCss(body.colorHex, 0.32));
            atmo.addColorStop(1, hexToCss(body.colorHex, 0));
            ctx.fillStyle = atmo;
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, rPx * 1.48, 0, Math.PI * 2);
            ctx.fill();
          }

          // Back half of planetary ring passes BEHIND the lit globe
          if (body.hasRings) {
            ctx.strokeStyle = hexToCss(body.colorHex, 0.42);
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.ellipse(proj.sx, proj.sy, rPx * 2.15, rPx * 0.68, -0.26, Math.PI, Math.PI * 2);
            ctx.stroke();
          }

          // 3D Lit Sphere Gradient
          const sphereGrad = ctx.createRadialGradient(hx, hy, rPx * 0.08, proj.sx, proj.sy, rPx);
          sphereGrad.addColorStop(0, shadeHex(body.colorHex, 1.38));
          sphereGrad.addColorStop(0.55, hexToCss(body.colorHex, 1));
          sphereGrad.addColorStop(1, shadeHex(body.colorHex, 0.24));
          ctx.fillStyle = sphereGrad;
          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, rPx, 0, Math.PI * 2);
          ctx.fill();

          // Front half of planetary ring arcs IN FRONT of the globe
          if (body.hasRings) {
            ctx.strokeStyle = hexToCss(body.colorHex, 0.78);
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.ellipse(proj.sx, proj.sy, rPx * 2.15, rPx * 0.68, -0.26, 0, Math.PI);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.28)';
            ctx.lineWidth = 0.75;
            ctx.beginPath();
            ctx.ellipse(proj.sx, proj.sy, rPx * 1.72, rPx * 0.54, -0.26, 0, Math.PI);
            ctx.stroke();
          }

          if (selected) {
            ctx.strokeStyle = '#38BDF8';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(proj.sx, proj.sy, rPx + 5.5, 0, Math.PI * 2);
            ctx.stroke();
          }

          if (viewSpan < 4e12 && (body.kind === 'planet' || selected || (body.kind === 'moon' && viewSpan < 3e9))) {
            ctx.font = selected ? '500 10.5px "Plus Jakarta Sans", system-ui, sans-serif' : '10px "Plus Jakarta Sans", system-ui, sans-serif';
            ctx.fillStyle = selected ? '#BAE6FD' : 'rgba(226, 232, 240, 0.85)';
            ctx.textAlign = 'left';
            ctx.fillText(body.name, proj.sx + rPx + 6, proj.sy + 3);
          }
        }

        hits.push({
          id: body.id,
          name: body.name,
          kindLabel: body.kindLabel,
          distanceLabel: body.distanceLabel,
          sx: proj.sx,
          sy: proj.sy,
          hitR: body.kind === 'star' ? 34 : body.kind === 'moon' ? 28 : 32,
          kind: body.kind,
        });
      }
    }

    // 4. Live Spacecraft Position + Trajectory Course Vector to Selected Target
    const sp = project(
      snapshot.shipLocalFromStar.x,
      snapshot.shipLocalFromStar.y,
      snapshot.shipLocalFromStar.z,
    );
    const spBase = project(snapshot.shipLocalFromStar.x, 0, snapshot.shipLocalFromStar.z);

    // Elevation stem for ship
    if (Math.abs(snapshot.shipLocalFromStar.y) > viewSpan * 0.008) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 3]);
      ctx.beginPath();
      ctx.moveTo(spBase.sx, spBase.sy);
      ctx.lineTo(sp.sx, sp.sy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Dashed cyan trajectory line from ship to selected target + midpoint distance tag
    if (selectedScreenPos) {
      const dx = selectedScreenPos.sx - sp.sx;
      const dy = selectedScreenPos.sy - sp.sy;
      if (Math.hypot(dx, dy) > 22) {
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.62)';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sp.sx, sp.sy);
        ctx.lineTo(selectedScreenPos.sx, selectedScreenPos.sy);
        ctx.stroke();
        ctx.restore();

        const mx = (sp.sx + selectedScreenPos.sx) * 0.5;
        const my = (sp.sy + selectedScreenPos.sy) * 0.5;
        ctx.font = '500 9.5px "IBM Plex Mono", monospace';
        const tw = ctx.measureText(selectedScreenPos.distLabel).width;
        ctx.fillStyle = 'rgba(8, 12, 20, 0.85)';
        ctx.fillRect(mx - tw * 0.5 - 5, my - 8, tw + 10, 16);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(mx - tw * 0.5 - 5, my - 8, tw + 10, 16);
        ctx.fillStyle = '#BAE6FD';
        ctx.textAlign = 'center';
        ctx.fillText(selectedScreenPos.distLabel, mx, my + 3);
      }
    }

    // Forward Heading Chevron
    const spTip = project(
      snapshot.shipLocalFromStar.x + snapshot.shipForward.x * viewSpan * 0.08,
      snapshot.shipLocalFromStar.y + snapshot.shipForward.y * viewSpan * 0.08,
      snapshot.shipLocalFromStar.z + snapshot.shipForward.z * viewSpan * 0.08,
    );
    const ang = Math.atan2(spTip.sy - sp.sy, spTip.sx - sp.sx);

    // Animated pulse ring around spacecraft beacon (driven smoothly by rAF timer)
    const pulseT = pulsePhase;
    ctx.strokeStyle = `rgba(56, 189, 248, ${(1 - pulseT) * 0.58})`;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.arc(sp.sx, sp.sy, 6 + pulseT * 18, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.translate(sp.sx, sp.sy);
    ctx.rotate(ang);
    ctx.fillStyle = '#38BDF8';
    ctx.strokeStyle = '#F8FAFC';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-5.5, -4.8);
    ctx.lineTo(-2.6, 0);
    ctx.lineTo(-5.5, 4.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 5. Render same-system multiplayer allies as clickable color-coded diamond beacons
    if (viewSpan < 45 * LY_METERS && st.remotePilots.length > 0) {
      for (const ally of st.remotePilots) {
        if (!ally.sameSystem) continue;
        const ap = project(ally.xMeters, ally.yMeters, ally.zMeters);
        if (ap.sx < -24 || ap.sx > cw + 24 || ap.sy < -24 || ap.sy > ch + 24) continue;
        const allyId = `ally:${ally.slot}`;
        const isSel = activeId === allyId;
        const distM = Math.hypot(
          ally.xMeters - snapshot.shipLocalFromStar.x,
          ally.yMeters - snapshot.shipLocalFromStar.y,
          ally.zMeters - snapshot.shipLocalFromStar.z,
        );
        const distLabel = formatScaleBar(distM);

        ctx.save();
        ctx.translate(ap.sx, ap.sy);
        ctx.fillStyle = ally.colorHex;
        ctx.strokeStyle = isSel ? '#F8FAFC' : 'rgba(248,250,252,0.55)';
        ctx.lineWidth = isSel ? 2 : 1;
        ctx.beginPath();
        ctx.moveTo(0, -6.5);
        ctx.lineTo(6.5, 0);
        ctx.lineTo(0, 6.5);
        ctx.lineTo(-6.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();

        if (isSel) {
          ctx.strokeStyle = ally.colorHex;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(ap.sx, ap.sy, 11, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = '500 10px "Plus Jakarta Sans", system-ui, sans-serif';
        ctx.fillStyle = ally.colorHex;
        ctx.textAlign = 'left';
        ctx.fillText(ally.callsign, ap.sx + 9, ap.sy + 3);

        hits.push({
          id: allyId,
          name: ally.callsign,
          kindLabel: 'Allié',
          distanceLabel: distLabel,
          sx: ap.sx,
          sy: ap.sy,
          hitR: 32,
          kind: 'ally',
        });
      }
    }

    hitNodesRef.current = hits;
    ctx.restore();
    };

    rafId = requestAnimationFrame(drawFrame);
    return () => cancelAnimationFrame(rafId);
  }, [open]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragRef.current.active = false;
    } else if (pointersRef.current.size === 1) {
      pinchDistRef.current = null;
      dragRef.current = { active: true, lx: e.clientX, ly: e.clientY, moved: 0 };
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (pinchDistRef.current && dist > 12) {
        const scale = pinchDistRef.current / dist;
        setViewSpan((prev) => Math.min(350 * LY_METERS, Math.max(1.5e7, prev * scale)));
      }
      pinchDistRef.current = dist;
      return;
    }
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.lx;
    const dy = e.clientY - dragRef.current.ly;
    dragRef.current.lx = e.clientX;
    dragRef.current.ly = e.clientY;
    dragRef.current.moved += Math.hypot(dx, dy);
    setYaw((prev) => prev - dx * 0.008);
    setPitch((prev) => Math.min(1.48, Math.max(0.08, prev + dy * 0.008)));
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchDistRef.current = null;
    if (!dragRef.current.active) return;
    const moved = dragRef.current.moved;
    dragRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer already released
    }

    if (moved < 10) {
      const rect = e.currentTarget.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      let best: HitNode | null = null;
      let bestScore = Infinity;
      for (const node of hitNodesRef.current) {
        const d = Math.hypot(node.sx - px, node.sy - py);
        if (d <= node.hitR) {
          // Slight priority for smaller bodies (moons/allies) when overlapping a larger star/planet zone
          const bias =
            node.kind === 'star' && node.id.startsWith('host-star:')
              ? 6
              : node.kind === 'planet'
                ? 2
                : 0;
          const score = d + bias;
          if (score < bestScore) {
            bestScore = score;
            best = node;
          }
        }
      }
      if (best) {
        setInspectedId(best.id);
        onSelectTarget(best.id);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.28 : 0.78;
    setViewSpan((prev) => Math.min(350 * LY_METERS, Math.max(1.5e7, prev * factor)));
  };

  if (!open || !snapshot) return null;

  const activeId = inspectedId ?? snapshot.targetId;
  const activeBody = snapshot.systemBodies.find((b) => b.id === activeId);
  const activeStar = snapshot.neighborStars.find((s) => s.id === activeId);
  const activeGalaxy = snapshot.galaxies.find((g) => g.id === activeId);
  const activeAlly =
    activeId && activeId.startsWith('ally:')
      ? remotePilots.find((p) => p.slot === Number(activeId.slice(5)))
      : undefined;
  const selectedSummary = activeAlly
    ? {
        id: `ally:${activeAlly.slot}`,
        name: activeAlly.callsign,
        kindLabel: activeAlly.sameSystem ? 'Allié (système)' : 'Allié (distant)',
        dist: activeAlly.sameSystem
          ? formatScaleBar(
              Math.hypot(
                activeAlly.xMeters - snapshot.shipLocalFromStar.x,
                activeAlly.yMeters - snapshot.shipLocalFromStar.y,
                activeAlly.zMeters - snapshot.shipLocalFromStar.z,
              ),
            )
          : 'Autre système',
        meta: 'Pilote connecté en direct · Prêt pour alignement ou saut',
      }
    : activeBody
    ? {
        id: activeBody.id,
        name: activeBody.name,
        kindLabel: activeBody.kindLabel,
        dist: activeBody.distanceLabel,
        meta:
          activeBody.kind === 'star'
            ? `R ${formatRadiusKm(activeBody.radiusMeters)} · ${snapshot.starTempK.toLocaleString('fr-FR')} K`
            : `R ${formatRadiusKm(activeBody.radiusMeters)}${
                activeBody.orbitRadiusMeters > 0
                  ? ` · Orbite ${formatScaleBar(activeBody.orbitRadiusMeters)}`
                  : ''
              }`,
      }
    : activeStar
      ? {
          id: activeStar.id,
          name: activeStar.name,
          kindLabel: activeStar.safetyLabel
            ? `${activeStar.safetyLabel} · Danger ${activeStar.dangerLevel ?? 1}/5 (${activeStar.dangerLabel ?? ''})`
            : activeStar.kindLabel,
          dist: activeStar.distanceLabel,
          meta: [
            `Classe ${activeStar.spectralClass}`,
            activeStar.controllingFactionLabel ? `Contrôle : ${activeStar.controllingFactionLabel}` : '',
            activeStar.bastionName ? activeStar.bastionName : '',
            activeStar.activitiesSummary ? activeStar.activitiesSummary : '',
          ]
            .filter(Boolean)
            .join(' · '),
          safety: activeStar.safety,
          hasAmbush: activeStar.hasAmbush,
          botSkirmishActive: activeStar.botSkirmishActive,
        }
      : activeGalaxy
        ? {
            id: activeGalaxy.id,
            name: activeGalaxy.name,
            kindLabel: activeGalaxy.kindLabel,
            dist: activeGalaxy.distanceLabel,
            meta: `Secteur extragalactique · G ${activeGalaxy.galaxy.x}·${activeGalaxy.galaxy.y}·${activeGalaxy.galaxy.z}`,
          }
        : null;

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-[#02050B]/82 p-0 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Carte galactique interactive"
      onClick={onClose}
    >
      <div
        className="modal-shell relative flex h-full max-h-[100dvh] w-full flex-col overflow-hidden rounded-none text-sky-50 sm:h-[min(92dvh,720px)] sm:w-[min(96%,960px)] sm:rounded-[4px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 bg-sky-950/20 px-3 py-1.5 sm:gap-2 sm:px-5 sm:py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
              <h2 className="truncate font-display text-[13px] font-semibold tracking-[0.08em] text-sky-50 sm:text-[15px]">
                Carte spatiale · {snapshot.systemName}
              </h2>
            </div>
            <div className="hidden font-telemetry text-[10.5px] text-sky-200/55 sm:block">
              Classe {snapshot.starSpectralClass} · {snapshot.starTempK.toLocaleString('fr-FR')} K · Échelle {formatScaleBar(viewSpan)}
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 border-b border-sky-300/16">
              {SCALE_PRESETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => applyPreset(item.id)}
                  className={`min-h-[30px] whitespace-nowrap px-2 text-[10.5px] font-medium transition-colors sm:min-h-[32px] sm:px-2.5 sm:text-[11px] ${
                    preset === item.id
                      ? 'text-sky-100 shadow-[inset_0_-1.5px_0_rgba(125,211,252,0.92)]'
                      : 'text-sky-200/55 hover:text-sky-100'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la carte"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 transition-colors hover:border-sky-300/50 hover:bg-sky-400/12 hover:text-white sm:h-9 sm:w-9"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="holo-hairline shrink-0" />

        {/* Interactive 3D Map Viewport */}
        <div className="relative min-h-[110px] flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            onPointerDown={handleCanvasPointerDown}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            onWheel={handleWheel}
            className="h-full w-full touch-none cursor-grab active:cursor-grabbing"
          />

          {/* Zoom & Camera Controls */}
          <div className="absolute right-3 top-3 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setViewSpan((prev) => Math.max(1.5e7, prev * 0.55))}
              aria-label="Zoomer"
              className="hud-holo flex h-10 w-10 items-center justify-center rounded-[2px] text-sky-100 transition-colors hover:border-sky-300/60 hover:text-sky-200"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewSpan((prev) => Math.min(350 * LY_METERS, prev * 1.8))}
              aria-label="Dézoomer"
              className="hud-holo flex h-10 w-10 items-center justify-center rounded-[2px] text-sky-100 transition-colors hover:border-sky-300/60 hover:text-sky-200"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={recenterOnShip}
              aria-label="Centrer sur le vaisseau"
              title="Centrer sur le vaisseau"
              className={`hud-holo flex h-10 w-10 items-center justify-center rounded-[2px] transition-colors ${
                focusedOnShip
                  ? '!border-sky-300/75 text-sky-200'
                  : 'text-sky-100 hover:border-sky-300/60 hover:text-sky-200'
              }`}
            >
              <Crosshair className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="Réinitialiser la vue"
              title="Réinitialiser la vue"
              className="hud-holo flex h-10 w-10 items-center justify-center rounded-[2px] text-sky-100 transition-colors hover:border-sky-300/60 hover:text-sky-200"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="holo-text pointer-events-none absolute left-3.5 top-3 text-[10.5px] text-sky-200/60">
            Glisser : pivoter 3D · Pincer : zoom · Toucher : cibler
          </div>

          {/* Live Scale Ruler & Habitable Zone Legend */}
          <div className="pointer-events-none absolute bottom-3 left-3.5 flex flex-col gap-1">
            {viewSpan < 45 * LY_METERS && (
              <div className="holo-text flex items-center gap-1.5 text-[10px] text-emerald-300/85">
                <span className="inline-block h-2 w-2 border border-emerald-300/60 bg-emerald-400/22" />
                <span>Zone habitable</span>
              </div>
            )}
            <div className="holo-text flex items-center gap-2 font-telemetry text-[10.5px] text-sky-100/85">
              <span className="block h-[2px] w-14 border-x border-b border-sky-300/75" />
              <span>{formatScaleBar(viewSpan * 0.42)}</span>
            </div>
          </div>
        </div>

        {/* Horizontal Quick-Select Celestial Bar (Mobile Friendly) */}
        {quickChips.length > 0 && (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-sky-300/14 bg-sky-950/20 px-3 py-1.5 sm:px-3.5 sm:py-2 no-scrollbar">
            {quickChips.map((chip) => {
              const isSelected = activeId === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => focusAndSelect(chip.id)}
                  className={`flex min-h-[30px] sm:min-h-[34px] shrink-0 items-center gap-1.5 rounded-[2px] border px-2 sm:px-2.5 text-[10.5px] sm:text-[11px] transition-colors ${
                    isSelected
                      ? 'border-sky-300/70 bg-sky-400/16 text-sky-50'
                      : 'holo-card text-sky-100/80 hover:text-white'
                  }`}
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: hexToCss(chip.colorHex, 1) }}
                    aria-hidden="true"
                  />
                  <span className="font-medium">{chip.name}</span>
                  <span className="font-telemetry text-[10px] text-sky-200/55">{chip.dist}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="holo-hairline shrink-0" />

        {/* Bottom Selection Action Bar */}
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 bg-sky-950/20 px-3 py-1.5 sm:px-5 sm:py-3"
          style={{ paddingBottom: 'max(0.45rem, env(safe-area-inset-bottom))' }}
        >
          {selectedSummary ? (
            <>
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="truncate font-display text-[13px] font-semibold tracking-wide text-sky-50 sm:text-[13.5px]">
                    {selectedSummary.name}
                  </span>
                  {'safety' in selectedSummary && selectedSummary.safety && (
                    <span
                      className={`rounded-[2px] border px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider ${
                        selectedSummary.safety === 'enemy'
                          ? 'border-rose-400/60 bg-rose-500/20 text-rose-200'
                          : selectedSummary.safety === 'contested'
                            ? 'border-amber-300/60 bg-amber-500/20 text-amber-200'
                            : 'border-emerald-300/60 bg-emerald-500/20 text-emerald-200'
                      }`}
                    >
                      {selectedSummary.kindLabel}
                    </span>
                  )}
                  <span className="font-telemetry text-[10px] text-sky-200/60 sm:text-[10.5px]">
                    {'safety' in selectedSummary && selectedSummary.safety
                      ? selectedSummary.dist
                      : `${selectedSummary.kindLabel} · ${selectedSummary.dist}`}
                  </span>
                  {'hasAmbush' in selectedSummary && selectedSummary.hasAmbush && (
                    <span className="text-[10px] font-semibold text-rose-300">
                      Risque d’embuscade
                    </span>
                  )}
                  {'botSkirmishActive' in selectedSummary && selectedSummary.botSkirmishActive && (
                    <span className="text-[10px] font-medium text-amber-300">
                      Combats actifs
                    </span>
                  )}
                </div>
                <div className="mt-0.5 hidden font-telemetry text-[10px] text-sky-300/85 sm:block">
                  {selectedSummary.meta}
                </div>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSelectTarget(selectedSummary.id);
                    onClose();
                  }}
                  className="min-h-[36px] whitespace-nowrap rounded-[2px] border border-sky-300/22 bg-sky-400/[0.07] px-3 text-xs font-medium text-sky-100 transition-colors hover:border-sky-300/50 hover:bg-sky-400/16 sm:min-h-[40px] sm:px-3.5"
                >
                  Cibler
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onJumpToTarget(selectedSummary.id);
                    onClose();
                  }}
                  className="flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-[2px] border border-sky-300/70 bg-sky-400/18 px-3.5 text-xs font-semibold text-sky-50 shadow-[inset_0_0_16px_rgba(56,189,248,0.2)] transition-colors hover:bg-sky-400/28 sm:min-h-[40px] sm:px-4"
                >
                  <Navigation className="h-3.5 w-3.5 shrink-0 text-sky-300" aria-hidden="true" />
                  <span>Saut</span>
                </button>
              </div>
            </>
          ) : (
            <div className="text-xs text-sky-200/60">
              Touchez un astre sur la carte ou dans la barre rapide pour définir votre cap.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function activeBodyIsNear(
  parentPlanetId: string | undefined,
  inspectedId: string | null,
  snapshot: MapSnapshot,
): boolean {
  if (!parentPlanetId || !inspectedId) return false;
  if (parentPlanetId === inspectedId) return true;
  const sel = snapshot.systemBodies.find((b) => b.id === inspectedId);
  return sel?.parentPlanetId === parentPlanetId;
}
