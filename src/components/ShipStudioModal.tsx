import {
  Check,
  Eraser,
  Paintbrush,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { buildCustomSpacecraft } from '../engine/customShipBuilder';
import {
  cloneBlueprint,
  countCarvedVoxels,
  type CustomShipBlueprint,
  DENSITY_LABELS,
  encodeShipCode,
  FIN_LABELS,
  FINISH_LABELS,
  getShipCell,
  setGridCell,
  SHIP_GRID,
  SHIP_PRESETS,
  SHIP_SCALE_MAX,
  SHIP_SCALE_MIN,
  SHIP_SCALE_STEP,
  type ShipViewAxis,
  THRUSTER_TINTS,
  VENT_LABELS,
} from '../engine/shipBlueprint';
import { buildSpacecraft, type SpacecraftAssembly } from '../engine/shipBuilder';
import { createSpaceTextures } from '../engine/textures';
import { DEFAULT_SHIP_CONFIG } from '../engine/types';

interface ShipStudioModalProps {
  open: boolean;
  initialBlueprint: CustomShipBlueprint;
  onClose: () => void;
  onApply: (blueprint: CustomShipBlueprint, shipCode: string) => void;
}

const AXIS_META: Record<
  ShipViewAxis,
  { title: string; topLabel: string; bottomLabel: string; leftLabel: string; rightLabel: string; symmetric: boolean }
> = {
  top: {
    title: 'Dessus (XZ)',
    topLabel: 'AVANT',
    bottomLabel: 'ARRIÈRE',
    leftLabel: 'G',
    rightLabel: 'D',
    symmetric: true,
  },
  side: {
    title: 'Côté (YZ)',
    topLabel: 'HAUT',
    bottomLabel: 'BAS',
    leftLabel: 'AVANT',
    rightLabel: 'ARRIÈRE',
    symmetric: false,
  },
  front: {
    title: 'Face (XY)',
    topLabel: 'HAUT',
    bottomLabel: 'BAS',
    leftLabel: 'G',
    rightLabel: 'D',
    symmetric: true,
  },
};

const QUICK_COLORS = [
  '#C9D0D8',
  '#E2E8F0',
  '#64748B',
  '#1E293B',
  '#0F172A',
  '#38BDF8',
  '#F59E0B',
  '#EF4444',
  '#34D399',
  '#A78BFA',
  '#F472B6',
  '#FDE047',
];

interface SilhouetteGridProps {
  axis: ShipViewAxis;
  grid: boolean[];
  brushMode: 'draw' | 'erase';
  mirrorX: boolean;
  accentColor: string;
  onPaint: (axis: ShipViewAxis, row: number, col: number, value: boolean) => void;
  onStrokeStart: () => void;
}

function SilhouetteGrid({
  axis,
  grid,
  brushMode,
  mirrorX,
  accentColor,
  onPaint,
  onStrokeStart,
}: SilhouetteGridProps) {
  const meta = AXIS_META[axis];
  const paintingRef = useRef<{ active: boolean; val: boolean }>({ active: false, val: true });

  const resolveCell = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const col = Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * SHIP_GRID);
    const row = Math.floor(((e.clientY - rect.top) / Math.max(1, rect.height)) * SHIP_GRID);
    if (row < 0 || row >= SHIP_GRID || col < 0 || col >= SHIP_GRID) return null;
    return { row, col };
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const cell = resolveCell(e);
    if (!cell) return;
    onStrokeStart();
    const targetVal = brushMode === 'draw' ? true : false;
    paintingRef.current = { active: true, val: targetVal };
    onPaint(axis, cell.row, cell.col, targetVal);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!paintingRef.current.active) return;
    const cell = resolveCell(e);
    if (!cell) return;
    onPaint(axis, cell.row, cell.col, paintingRef.current.val);
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    paintingRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
  };

  return (
    <div className="flex flex-col">
      <div className="mb-1 flex items-center justify-between text-[10px] tracking-wide text-slate-300">
        <span className="font-medium text-[#F1F5F9]">{meta.title}</span>
        <span className="font-telemetry text-[9px] text-slate-400">
          {meta.topLabel} · {meta.leftLabel}→{meta.rightLabel}
        </span>
      </div>
      <div
        className="relative aspect-square w-full max-w-[260px] self-center select-none touch-none overflow-hidden rounded-lg border border-[#E2E8F0]/18 bg-[#04070D]"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        role="application"
        aria-label={`Grille de silhouette ${meta.title}`}
      >
        <div
          className="grid h-full w-full"
          style={{
            gridTemplateColumns: `repeat(${SHIP_GRID}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${SHIP_GRID}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: SHIP_GRID * SHIP_GRID }).map((_, idx) => {
            const row = Math.floor(idx / SHIP_GRID);
            const col = idx % SHIP_GRID;
            const filled = getShipCell(grid, row, col);
            return (
              <div
                key={idx}
                className="border-[0.5px] border-slate-700/35"
                style={{
                  backgroundColor: filled ? accentColor : 'transparent',
                  opacity: filled ? 0.92 : 1,
                }}
              />
            );
          })}
        </div>
        {meta.symmetric && mirrorX && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 top-0 left-1/2 w-[1px] -translate-x-1/2 bg-[#38BDF8]/55"
          />
        )}
      </div>
    </div>
  );
}

export function ShipStudioModal({
  open,
  initialBlueprint,
  onClose,
  onApply,
}: ShipStudioModalProps) {
  const [draft, setDraft] = useState<CustomShipBlueprint>(() => cloneBlueprint(initialBlueprint));
  const [history, setHistory] = useState<CustomShipBlueprint[]>([]);
  const [activeAxis, setActiveAxis] = useState<ShipViewAxis>('top');
  const [mobileSection, setMobileSection] = useState<'draw' | 'style'>('draw');
  const [brushMode, setBrushMode] = useState<'draw' | 'erase'>('draw');
  const [mirrorX, setMirrorX] = useState(true);
  const [previewLost, setPreviewLost] = useState(false);

  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const shipHolderRef = useRef<THREE.Group | null>(null);
  const activeAssemblyRef = useRef<SpacecraftAssembly | null>(null);
  const texturesRef = useRef<ReturnType<typeof createSpaceTextures> | null>(null);
  const maxAnisoRef = useRef(1);
  const orbitRef = useRef<{ yaw: number; pitch: number; dist: number; dragging: boolean; lx: number; ly: number }>({
    yaw: 0.62,
    pitch: 0.34,
    dist: 17,
    dragging: false,
    lx: 0,
    ly: 0,
  });

  useEffect(() => {
    if (open) {
      setDraft(cloneBlueprint(initialBlueprint));
      setHistory([]);
    }
  }, [open, initialBlueprint]);

  const voxelCount = useMemo(() => countCarvedVoxels(draft), [draft]);
  const shipCode = useMemo(() => encodeShipCode(draft), [draft]);

  const pushHistory = useCallback(() => {
    setHistory((prev) => [...prev.slice(-18), cloneBlueprint(draft)]);
  }, [draft]);

  const handlePaint = useCallback(
    (axis: ShipViewAxis, row: number, col: number, value: boolean) => {
      setDraft((prev) => setGridCell(prev, axis, row, col, value, mirrorX));
    },
    [mirrorX],
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setDraft(last);
      return prev.slice(0, -1);
    });
  }, []);

  const handleClearAxis = useCallback(() => {
    pushHistory();
    setDraft((prev) => {
      const next = cloneBlueprint(prev);
      next.mode = 'custom';
      next[activeAxis] = new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(false);
      return next;
    });
  }, [activeAxis, pushHistory]);

  const handleLoadPreset = useCallback(
    (key: keyof typeof SHIP_PRESETS) => {
      pushHistory();
      setDraft(cloneBlueprint(SHIP_PRESETS[key]));
    },
    [pushHistory],
  );

  // Isolated 3D turntable preview scene (studio 3-point lighting, zero backdrop blur)
  useEffect(() => {
    if (!open) return;
    const mount = previewMountRef.current;
    if (!mount) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setPreviewLost(true);
      return;
    }

    setPreviewLost(false);
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x06090f, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    maxAnisoRef.current = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x06090f, 0.014);

    // Subtle hangar reference grid floor
    const grid = new THREE.GridHelper(34, 17, 0x1e3a5f, 0x0f1b2e);
    grid.position.y = -4.2;
    scene.add(grid);

    // Three-point studio lighting (warm key, cool fill, crisp rim)
    const key = new THREE.DirectionalLight(0xfff1dc, 2.3);
    key.position.set(16, 20, -14);
    scene.add(key);

    const fill = new THREE.HemisphereLight(0x60a5fa, 0x0f172a, 0.9);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rim.position.set(-14, 10, 18);
    scene.add(rim);

    const holder = new THREE.Group();
    scene.add(holder);
    shipHolderRef.current = holder;

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 220);
    const textures = createSpaceTextures(3572294, maxAnisoRef.current);
    texturesRef.current = textures;

    const resize = () => {
      if (!renderer || !mount) return;
      const w = Math.max(10, mount.clientWidth);
      const h = Math.max(10, mount.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    const onLost = (ev: Event) => {
      ev.preventDefault();
      setPreviewLost(true);
    };
    const onRestored = () => setPreviewLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    let rafId = 0;
    const t0 = performance.now();
    const idleRcs = { forward: 0.4, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (!renderer) return;
      const elapsed = (now - t0) * 0.001;
      const orb = orbitRef.current;
      if (!orb.dragging) {
        orb.yaw += 0.0038;
      }
      const r = orb.dist;
      const cx = Math.sin(orb.yaw) * Math.cos(orb.pitch) * r;
      const cy = Math.sin(orb.pitch) * r;
      const cz = Math.cos(orb.yaw) * Math.cos(orb.pitch) * r;
      camera.position.set(cx, cy, cz);
      camera.lookAt(0, 0, 0);

      activeAssemblyRef.current?.updateThrusters(0.45, 0.15, 0, idleRcs, elapsed);
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      if (activeAssemblyRef.current) {
        holder.remove(activeAssemblyRef.current.group);
        activeAssemblyRef.current.dispose();
        activeAssemblyRef.current = null;
      }
      shipHolderRef.current = null;
      textures.dispose();
      texturesRef.current = null;
      renderer?.domElement.removeEventListener('webglcontextlost', onLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onRestored);
      renderer?.dispose();
      if (renderer?.domElement && renderer.domElement.parentElement === mount) {
        mount.removeChild(renderer.domElement);
      }
    };
  }, [open]);

  // Rebuild 3D preview model when draft changes (debounced gently for buttery painting)
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const holder = shipHolderRef.current;
      const textures = texturesRef.current;
      if (!holder || !textures) return;

      if (activeAssemblyRef.current) {
        holder.remove(activeAssemblyRef.current.group);
        activeAssemblyRef.current.dispose();
        activeAssemblyRef.current = null;
      }

      const next =
        draft.mode === 'default'
          ? buildSpacecraft(
              DEFAULT_SHIP_CONFIG,
              3572294,
              textures.thrusterPlume,
              maxAnisoRef.current,
              textures.nozzleGlow,
              true,
            )
          : buildCustomSpacecraft(
              draft,
              3572294,
              textures.thrusterPlume,
              maxAnisoRef.current,
              textures.nozzleGlow,
              false,
              false,
            );
      holder.add(next.group);
      activeAssemblyRef.current = next;

      // Adapt default turntable distance smoothly to ship scale
      const targetBaseDist = draft.mode === 'custom' ? Math.max(11, 16.5 * Math.pow(draft.scale, 0.85)) : 16.5;
      orbitRef.current.dist = Math.min(46, Math.max(8, targetBaseDist));
    }, 65);

    return () => window.clearTimeout(timer);
  }, [open, draft]);

  if (!open) return null;

  const handleOrbitDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    orbitRef.current.dragging = true;
    orbitRef.current.lx = e.clientX;
    orbitRef.current.ly = e.clientY;
  };
  const handleOrbitMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!orbitRef.current.dragging) return;
    const dx = e.clientX - orbitRef.current.lx;
    const dy = e.clientY - orbitRef.current.ly;
    orbitRef.current.lx = e.clientX;
    orbitRef.current.ly = e.clientY;
    orbitRef.current.yaw -= dx * 0.01;
    orbitRef.current.pitch = Math.max(-0.35, Math.min(1.2, orbitRef.current.pitch + dy * 0.008));
  };
  const handleOrbitUp = () => {
    orbitRef.current.dragging = false;
  };

  const renderStylePanel = () => (
    <div className="space-y-3 text-[11px]">
      {/* Primary & Accent colors */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/80 p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] tracking-wide text-slate-300">Couleur principale</span>
            <input
              type="color"
              value={draft.primaryColor}
              onChange={(e) => setDraft((p) => ({ ...p, mode: 'custom', primaryColor: e.target.value.toUpperCase() }))}
              className="h-6 w-8 cursor-pointer rounded border border-[#E2E8F0]/20 bg-transparent"
              aria-label="Choisir la couleur principale"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_COLORS.slice(0, 8).map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Principale ${c}`}
                onClick={() => setDraft((p) => ({ ...p, mode: 'custom', primaryColor: c }))}
                className={`h-6 w-6 rounded border transition-transform ${
                  draft.primaryColor.toUpperCase() === c ? 'scale-110 border-white' : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/80 p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10px] tracking-wide text-slate-300">Couleur accent</span>
            <input
              type="color"
              value={draft.accentColor}
              onChange={(e) => setDraft((p) => ({ ...p, mode: 'custom', accentColor: e.target.value.toUpperCase() }))}
              className="h-6 w-8 cursor-pointer rounded border border-[#E2E8F0]/20 bg-transparent"
              aria-label="Choisir la couleur d’accent"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_COLORS.slice(4).map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Accent ${c}`}
                onClick={() => setDraft((p) => ({ ...p, mode: 'custom', accentColor: c }))}
                className={`h-6 w-6 rounded border transition-transform ${
                  draft.accentColor.toUpperCase() === c ? 'scale-110 border-white' : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Thruster glow tint */}
      <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/80 p-2.5">
        <div className="mb-1.5 text-[10px] tracking-wide text-slate-300">Teinte des réacteurs</div>
        <div className="flex flex-wrap gap-1.5">
          {THRUSTER_TINTS.map((hex, idx) => (
            <button
              key={hex}
              type="button"
              aria-label={`Tuyères ${idx + 1}`}
              onClick={() => setDraft((p) => ({ ...p, mode: 'custom', thrusterTintIndex: idx }))}
              className={`h-7 w-7 rounded border transition-transform ${
                draft.thrusterTintIndex === idx ? 'scale-110 border-white' : 'border-white/20 opacity-80'
              }`}
              style={{ backgroundColor: hex }}
            />
          ))}
        </div>
      </div>

      {/* Scale slider (0.5x to 2.5x) */}
      <div className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/80 p-2.5">
        <div className="mb-1 flex items-center justify-between text-[10.5px]">
          <span className="text-slate-300">Échelle du vaisseau</span>
          <span className="font-telemetry font-medium text-[#38BDF8]">{draft.scale.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={SHIP_SCALE_MIN}
          max={SHIP_SCALE_MAX}
          step={SHIP_SCALE_STEP}
          value={draft.scale}
          onChange={(e) => setDraft((p) => ({ ...p, mode: 'custom', scale: Number(e.target.value) }))}
          className="h-8 w-full cursor-pointer accent-[#38BDF8]"
          aria-label="Échelle du vaisseau"
        />
        <div className="flex justify-between font-telemetry text-[9px] text-slate-500">
          <span>0,5× Chasseur</span>
          <span>1,0× Standard</span>
          <span>2,5× Corvette</span>
        </div>
      </div>

      {/* Micro-detail option rows */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {[
          {
            label: 'Sous-réacteurs',
            values: DENSITY_LABELS,
            selected: draft.thrusterDensity,
            onPick: (i: number) => setDraft((p) => ({ ...p, mode: 'custom', thrusterDensity: i })),
          },
          {
            label: 'Ailettes & antennes',
            values: FIN_LABELS,
            selected: draft.finStyle,
            onPick: (i: number) => setDraft((p) => ({ ...p, mode: 'custom', finStyle: i })),
          },
          {
            label: 'Évents & grilles',
            values: VENT_LABELS,
            selected: draft.ventStyle,
            onPick: (i: number) => setDraft((p) => ({ ...p, mode: 'custom', ventStyle: i })),
          },
          {
            label: 'Finition coque',
            values: FINISH_LABELS,
            selected: draft.finish,
            onPick: (i: number) => setDraft((p) => ({ ...p, mode: 'custom', finish: i })),
          },
        ].map((grp) => (
          <div key={grp.label} className="rounded-lg border border-[#E2E8F0]/10 bg-[#04070D]/80 p-2">
            <div className="mb-1 text-[9.5px] tracking-wide text-slate-400">{grp.label}</div>
            <div className="grid grid-cols-2 gap-1">
              {grp.values.map((lbl, idx) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => grp.onPick(idx)}
                  className={`min-h-[32px] rounded border px-1.5 text-[10px] transition-colors ${
                    grp.selected === idx
                      ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-[#BAE6FD]'
                      : 'border-[#E2E8F0]/12 text-slate-300 hover:text-[#F1F5F9]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#020408]/92 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Hangar et atelier vaisseau 3 axes"
    >
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-[#06090F] text-slate-200 sm:h-[min(92dvh,820px)] sm:w-[min(97vw,1180px)] sm:rounded-xl sm:border sm:border-[#E2E8F0]/18">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[#E2E8F0]/12 px-3.5 py-2.5 sm:px-4">
          <div className="min-w-0">
            <h2 className="text-[13px] font-medium tracking-[0.12em] uppercase text-[#F1F5F9]">
              Hangar · Sculpture 3 Axes
            </h2>
            <p className="font-telemetry text-[9.5px] text-slate-400 truncate">
              {draft.mode === 'default'
                ? 'Modèle Éole-X d’origine · Touchez une vue pour sculpter'
                : `${voxelCount} cellules 3D · ${draft.scale.toFixed(2)}× · Code ${shipCode.length} ch.`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le hangar"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[#E2E8F0]/14 text-slate-300 hover:text-[#F1F5F9]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Main adaptive workspace */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[minmax(320px,1.05fr)_minmax(440px,1.25fr)] lg:overflow-hidden">
          {/* Left / Top: Isolated 3D Hangar Turntable */}
          <div className="flex flex-col border-b border-[#E2E8F0]/12 lg:border-b-0 lg:border-r">
            <div
              className="relative h-[220px] sm:h-[280px] lg:h-full w-full touch-none bg-[#06090F]"
              onPointerDown={handleOrbitDown}
              onPointerMove={handleOrbitMove}
              onPointerUp={handleOrbitUp}
              onPointerCancel={handleOrbitUp}
            >
              <div ref={previewMountRef} className="h-full w-full" />
              {previewLost && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#06090F] px-4 text-center text-xs text-slate-400">
                  Prévisualisation 3D indisponible sur ce contexte WebGL.
                </div>
              )}

              {/* Turntable zoom buttons */}
              <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5">
                <button
                  type="button"
                  aria-label="Zoomer"
                  onClick={() => {
                    orbitRef.current.dist = Math.max(8, orbitRef.current.dist * 0.82);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0]/18 bg-[#080C14]/88 text-slate-200 hover:text-[#38BDF8]"
                >
                  <ZoomIn className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label="Dézoomer"
                  onClick={() => {
                    orbitRef.current.dist = Math.min(48, orbitRef.current.dist * 1.22);
                  }}
                  className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0]/18 bg-[#080C14]/88 text-slate-200 hover:text-[#38BDF8]"
                >
                  <ZoomOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="pointer-events-none absolute bottom-2 left-3 font-telemetry text-[9.5px] text-slate-400">
                Glisser pour tourner · {draft.mode === 'default' ? 'Éole-X' : 'Coque sculptée'}
              </div>
            </div>

            {/* Preset bar */}
            <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#E2E8F0]/10 bg-[#05080F] px-3 py-2 no-scrollbar">
              {(['eolex', 'arrow', 'delta', 'corvette'] as const).map((key) => {
                const p = SHIP_PRESETS[key];
                const isDefaultActive = key === 'eolex' && draft.mode === 'default';
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleLoadPreset(key)}
                    className={`min-h-[34px] shrink-0 rounded-md border px-2.5 text-[10.5px] transition-colors ${
                      isDefaultActive
                        ? 'border-[#F59E0B]/70 bg-[#F59E0B]/16 text-amber-200'
                        : 'border-[#E2E8F0]/14 bg-[#080C14] text-slate-300 hover:border-[#38BDF8]/55 hover:text-[#BAE6FD]'
                    }`}
                  >
                    {p.presetName}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right / Bottom: 3-axis drawing canvases + style options */}
          <div className="flex min-h-0 flex-1 flex-col lg:overflow-y-auto p-3 sm:p-4 space-y-3">
            {/* Mobile section toggle */}
            <div className="grid grid-cols-2 gap-1.5 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileSection('draw')}
                className={`min-h-[40px] rounded-md border text-[11px] font-medium ${
                  mobileSection === 'draw'
                    ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-[#BAE6FD]'
                    : 'border-[#E2E8F0]/14 text-slate-300'
                }`}
              >
                Silhouettes (3 vues)
              </button>
              <button
                type="button"
                onClick={() => setMobileSection('style')}
                className={`min-h-[40px] rounded-md border text-[11px] font-medium ${
                  mobileSection === 'style'
                    ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-[#BAE6FD]'
                    : 'border-[#E2E8F0]/14 text-slate-300'
                }`}
              >
                Couleurs &amp; Options
              </button>
            </div>

            {/* Drawing tools & 3-axis silhouette canvases */}
            <div className={`${mobileSection === 'draw' ? 'block' : 'hidden'} lg:block space-y-2.5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBrushMode('draw')}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-md border px-2.5 text-[10.5px] ${
                      brushMode === 'draw'
                        ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-[#BAE6FD]'
                        : 'border-[#E2E8F0]/14 text-slate-300'
                    }`}
                  >
                    <Paintbrush className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Ajouter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setBrushMode('erase')}
                    className={`flex min-h-[38px] items-center gap-1.5 rounded-md border px-2.5 text-[10.5px] ${
                      brushMode === 'erase'
                        ? 'border-[#F59E0B]/70 bg-[#F59E0B]/16 text-amber-200'
                        : 'border-[#E2E8F0]/14 text-slate-300'
                    }`}
                  >
                    <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Gommer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMirrorX((prev) => !prev)}
                    className={`min-h-[38px] rounded-md border px-2.5 text-[10.5px] ${
                      mirrorX
                        ? 'border-emerald-400/55 bg-emerald-400/12 text-emerald-200'
                        : 'border-[#E2E8F0]/14 text-slate-400'
                    }`}
                  >
                    Symétrie {mirrorX ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={history.length === 0}
                    aria-label="Annuler la dernière modification"
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0]/14 text-slate-300 disabled:opacity-35"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={handleClearAxis}
                    aria-label="Effacer la vue active"
                    className="flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E8F0]/14 text-slate-300 hover:text-amber-200"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Mobile: single active axis selector */}
              <div className="grid grid-cols-3 gap-1.5 lg:hidden">
                {(['top', 'side', 'front'] as const).map((ax) => (
                  <button
                    key={ax}
                    type="button"
                    onClick={() => setActiveAxis(ax)}
                    className={`min-h-[36px] rounded-md border text-[10.5px] ${
                      activeAxis === ax
                        ? 'border-[#38BDF8]/70 bg-[#38BDF8]/18 text-[#BAE6FD]'
                        : 'border-[#E2E8F0]/12 text-slate-400'
                    }`}
                  >
                    {AXIS_META[ax].title.split(' ')[0]}
                  </button>
                ))}
              </div>
              <div className="lg:hidden">
                <SilhouetteGrid
                  axis={activeAxis}
                  grid={draft[activeAxis]}
                  brushMode={brushMode}
                  mirrorX={mirrorX}
                  accentColor={draft.primaryColor}
                  onPaint={handlePaint}
                  onStrokeStart={pushHistory}
                />
              </div>

              {/* Desktop: all 3 silhouette views side-by-side */}
              <div className="hidden lg:grid lg:grid-cols-3 lg:gap-3">
                {(['top', 'side', 'front'] as const).map((ax) => (
                  <SilhouetteGrid
                    key={ax}
                    axis={ax}
                    grid={draft[ax]}
                    brushMode={brushMode}
                    mirrorX={mirrorX}
                    accentColor={draft.primaryColor}
                    onPaint={handlePaint}
                    onStrokeStart={pushHistory}
                  />
                ))}
              </div>
            </div>

            {/* Style, colors, scale & detail options */}
            <div className={`${mobileSection === 'style' ? 'block' : 'hidden'} lg:block border-t border-[#E2E8F0]/10 pt-3`}>
              {renderStylePanel()}
            </div>
          </div>
        </div>

        {/* Sticky Thumb-Zone Footer */}
        <div
          className="flex items-center justify-between gap-2 border-t border-[#E2E8F0]/12 bg-[#04070D] px-3.5 py-2.5 sm:px-4"
          style={{ paddingBottom: 'calc(10px + var(--safe-bottom))' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-md border border-[#E2E8F0]/16 px-4 text-[11.5px] text-slate-300 hover:text-[#F1F5F9]"
          >
            Annuler
          </button>

          <div className="hidden sm:block font-telemetry text-[10px] text-slate-400">
            Synchronisé en direct en multijoueur (zéro coût serveur)
          </div>

          <button
            type="button"
            onClick={() => {
              onApply(draft, shipCode);
              onClose();
            }}
            className="flex min-h-[44px] items-center gap-1.5 rounded-md border border-[#38BDF8]/75 bg-[#38BDF8]/22 px-5 text-[11.5px] font-medium text-[#BAE6FD] hover:bg-[#38BDF8]/32"
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>Appliquer &amp; Sauvegarder</span>
          </button>
        </div>
      </div>
    </div>
  );
}
