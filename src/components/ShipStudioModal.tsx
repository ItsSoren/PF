import {
  Check,
  Dices,
  Eraser,
  Layers,
  Paintbrush,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildCustomSpacecraft } from '../engine/customShipBuilder';
import {
  cloneBlueprint,
  COCKPIT_LABELS,
  countCarvedVoxels,
  type CustomShipBlueprint,
  DETAIL_MAX,
  detailToPercent,
  encodeShipCode,
  FINISH_LABELS,
  LIVERY_LABELS,
  paintGridLine,
  rollDeterministicSeed,
  SEED_MAX,
  SHIP_GRID,
  type ShipPresetKey,
  SHIP_PRESETS,
  SHIP_SCALE_MAX,
  SHIP_SCALE_MIN,
  SHIP_SCALE_STEP,
  type ShipViewAxis,
  SMOOTH_LABELS,
  THRUSTER_TINTS,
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
  '#D8E0EA',
  '#E2E8F0',
  '#64748B',
  '#334155',
  '#0F172A',
  '#CF8426',
  '#38BDF8',
  '#F59E0B',
  '#EF4444',
  '#34D399',
  '#A78BFA',
  '#FDE047',
];

const PRESET_ORDER: ShipPresetKey[] = ['eolex', 'catamaran', 'arrow', 'delta', 'corvette'];

interface SilhouetteCanvasProps {
  axis: ShipViewAxis;
  grid: boolean[];
  rowGuide: boolean[]; // active rows from orthogonal view
  colGuide: boolean[]; // active cols from orthogonal view
  brushMode: 'draw' | 'erase';
  brushSize: 1 | 2 | 3;
  mirrorX: boolean;
  fillColor: string;
  onStrokeStart: () => void;
  onPaintLine: (axis: ShipViewAxis, r0: number, c0: number, r1: number, c1: number, value: boolean) => void;
}

/** High-DPI Canvas 2D 24×24 silhouette editor with gap-free Bresenham line strokes & cross-axis alignment guides. */
function SilhouetteCanvas({
  axis,
  grid,
  rowGuide,
  colGuide,
  brushMode,
  brushSize,
  mirrorX,
  fillColor,
  onStrokeStart,
  onPaintLine,
}: SilhouetteCanvasProps) {
  const meta = AXIS_META[axis];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintRef = useRef<{ active: boolean; val: boolean; lastR: number; lastC: number }>({
    active: false,
    val: true,
    lastR: -1,
    lastC: -1,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssSize = Math.max(160, canvas.clientWidth || 240);
    const pxSize = Math.round(cssSize * dpr);
    if (canvas.width !== pxSize || canvas.height !== pxSize) {
      canvas.width = pxSize;
      canvas.height = pxSize;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const cell = cssSize / SHIP_GRID;

    // Background
    ctx.fillStyle = '#04070D';
    ctx.fillRect(0, 0, cssSize, cssSize);

    // Subtle orthogonal intersection guide zone (shows where other views have mass)
    ctx.fillStyle = 'rgba(56, 189, 248, 0.055)';
    for (let r = 0; r < SHIP_GRID; r++) {
      if (!rowGuide[r]) continue;
      for (let c = 0; c < SHIP_GRID; c++) {
        if (colGuide[c]) {
          ctx.fillRect(c * cell, r * cell, cell, cell);
        }
      }
    }

    // Filled cells
    ctx.fillStyle = fillColor;
    for (let r = 0; r < SHIP_GRID; r++) {
      for (let c = 0; c < SHIP_GRID; c++) {
        if (!grid[r * SHIP_GRID + c]) continue;
        ctx.fillRect(c * cell + 0.4, r * cell + 0.4, cell - 0.8, cell - 0.8);
      }
    }

    // Crisp fine 24×24 grid + major 4-cell guides (old 12×12 = 2×2 blocks)
    for (let i = 1; i < SHIP_GRID; i++) {
      const pos = i * cell;
      const isMajor = i % 4 === 0;
      ctx.strokeStyle = isMajor ? 'rgba(148, 163, 184, 0.28)' : 'rgba(100, 116, 139, 0.14)';
      ctx.lineWidth = isMajor ? 0.9 : 0.5;
      ctx.beginPath();
      ctx.moveTo(pos, 0);
      ctx.lineTo(pos, cssSize);
      ctx.moveTo(0, pos);
      ctx.lineTo(cssSize, pos);
      ctx.stroke();
    }

    // Center symmetry line
    if (meta.symmetric && mirrorX) {
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cssSize * 0.5, 0);
      ctx.lineTo(cssSize * 0.5, cssSize);
      ctx.stroke();
    }

    ctx.restore();
  }, [grid, rowGuide, colGuide, fillColor, mirrorX, meta.symmetric]);

  const resolveCell = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const col = Math.max(0, Math.min(SHIP_GRID - 1, Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * SHIP_GRID)));
    const row = Math.max(0, Math.min(SHIP_GRID - 1, Math.floor(((e.clientY - rect.top) / Math.max(1, rect.height)) * SHIP_GRID)));
    return { row, col };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { row, col } = resolveCell(e);
    onStrokeStart();
    const val = brushMode === 'draw';
    paintRef.current = { active: true, val, lastR: row, lastC: col };
    onPaintLine(axis, row, col, row, col, val);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!paintRef.current.active) return;
    const { row, col } = resolveCell(e);
    if (row === paintRef.current.lastR && col === paintRef.current.lastC) return;
    onPaintLine(axis, paintRef.current.lastR, paintRef.current.lastC, row, col, paintRef.current.val);
    paintRef.current.lastR = row;
    paintRef.current.lastC = col;
  };

  const handleUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    paintRef.current.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col">
      <div className="mb-1 flex items-center justify-between text-[10px] tracking-wide text-slate-300">
        <span className="font-medium text-[#F1F5F9]">{meta.title}</span>
        <span className="font-telemetry text-[9px] text-slate-400">
          {meta.topLabel} · {meta.leftLabel}→{meta.rightLabel} ({brushSize}×)
        </span>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        className="aspect-square w-full max-w-[270px] cursor-crosshair self-center select-none touch-none rounded-lg border border-[#E2E8F0]/18 bg-[#04070D]"
        aria-label={`Grille 24×24 ${meta.title}`}
      />
    </div>
  );
}

interface OptionRowProps {
  label: string;
  options: readonly string[];
  value: number;
  onChange: (val: number) => void;
}

function OptionRow({ label, options, value, onChange }: OptionRowProps) {
  return (
    <div>
      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">{label}</div>
      <div className="grid grid-cols-4 gap-1">
        {options.map((lbl, idx) => (
          <button
            key={lbl}
            type="button"
            onClick={() => onChange(idx)}
            className={`min-h-[34px] rounded-lg border px-1 text-[10px] font-medium transition ${
              value === idx
                ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
                : 'border-[#E2E8F0]/10 bg-[#0B111E] text-slate-300 hover:border-[#E2E8F0]/25'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>
    </div>
  );
}

function detailTierInfo(val: number): { label: string; tone: string } {
  if (val <= 0) return { label: 'Aucun', tone: 'text-slate-500' };
  if (val <= 4) return { label: 'Épuré', tone: 'text-slate-300' };
  if (val <= 8) return { label: 'Moyen', tone: 'text-sky-300' };
  if (val <= 12) return { label: 'Dense', tone: 'text-[#38BDF8]' };
  return { label: 'Ultra', tone: 'text-amber-300' };
}

interface DetailSliderProps {
  label: string;
  hint: string;
  value: number;
  max?: number;
  onChange: (val: number) => void;
  showTier?: boolean;
}

function DetailSlider({ label, hint, value, max = DETAIL_MAX, onChange, showTier = true }: DetailSliderProps) {
  const pct = detailToPercent(value, max);
  const tier = showTier ? detailTierInfo(value) : null;
  return (
    <div className="rounded-lg border border-[#E2E8F0]/12 bg-[#0B111E] px-2.5 py-2">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-200">{label}</span>
        <div className="flex items-center gap-1.5">
          {tier && (
            <span className={`text-[10px] font-semibold uppercase tracking-wide ${tier.tone}`}>
              {tier.label}
            </span>
          )}
          <span className="w-9 text-right font-telemetry text-[11px] tabular-nums text-[#38BDF8]">
            {pct}%
          </span>
        </div>
      </div>
      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-[#38BDF8]"
      />
      <div className="mt-0.5 text-[10px] text-slate-400">{hint}</div>
    </div>
  );
}

interface ColorCardProps {
  title: string;
  ariaLabel: string;
  value: string;
  onChange: (hex: string) => void;
}

function ColorCard({ title, ariaLabel, value, onChange }: ColorCardProps) {
  return (
    <div className="rounded-lg border border-[#E2E8F0]/12 bg-[#0B111E] p-2">
      <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-slate-400">
        <span>{title}</span>
        <span className="font-telemetry text-[9px] text-slate-300">{value}</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-8 w-9 shrink-0 cursor-pointer rounded border border-[#E2E8F0]/20 bg-transparent"
          aria-label={ariaLabel}
        />
        <div className="grid flex-1 grid-cols-6 gap-1">
          {QUICK_COLORS.map((c) => (
            <button
              key={`${title}-${c}`}
              type="button"
              onClick={() => onChange(c)}
              className={`h-4 w-full rounded-sm border transition ${
                value === c ? 'scale-110 border-white' : 'border-white/15 hover:border-white/50'
              }`}
              style={{ backgroundColor: c }}
              aria-label={`${title} ${c}`}
            />
          ))}
        </div>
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
  const [studioTab, setStudioTab] = useState<'draw' | 'details' | 'textures'>('draw');
  const [brushMode, setBrushMode] = useState<'draw' | 'erase'>('draw');
  const [brushSize, setBrushSize] = useState<1 | 2 | 3>(1);
  const [mirrorX, setMirrorX] = useState(true);
  const [previewLost, setPreviewLost] = useState(false);

  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const shipHolderRef = useRef<THREE.Group | null>(null);
  const activeAssemblyRef = useRef<SpacecraftAssembly | null>(null);
  const texturesRef = useRef<ReturnType<typeof createSpaceTextures> | null>(null);
  const maxAnisoRef = useRef(2);
  const orbitRef = useRef<{ yaw: number; pitch: number; dist: number; dragging: boolean; lx: number; ly: number }>({
    yaw: 0.62,
    pitch: 0.32,
    dist: 17.5,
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

  // Precompute active row/col projections for ghost cross-axis guides
  const guides = useMemo(() => {
    const zFromSide = new Array<boolean>(SHIP_GRID).fill(false);
    const yFromSide = new Array<boolean>(SHIP_GRID).fill(false);
    const xFromTop = new Array<boolean>(SHIP_GRID).fill(false);
    const zFromTop = new Array<boolean>(SHIP_GRID).fill(false);
    const xFromFront = new Array<boolean>(SHIP_GRID).fill(false);
    const yFromFront = new Array<boolean>(SHIP_GRID).fill(false);

    for (let r = 0; r < SHIP_GRID; r++) {
      for (let c = 0; c < SHIP_GRID; c++) {
        const i = r * SHIP_GRID + c;
        if (draft.side[i]) {
          yFromSide[r] = true;
          zFromSide[c] = true;
        }
        if (draft.top[i]) {
          zFromTop[r] = true;
          xFromTop[c] = true;
        }
        if (draft.front[i]) {
          yFromFront[r] = true;
          xFromFront[c] = true;
        }
      }
    }
    return {
      top: { row: zFromSide, col: xFromFront },
      side: { row: yFromFront, col: zFromTop },
      front: { row: yFromSide, col: xFromTop },
    };
  }, [draft.top, draft.side, draft.front]);

  const pushHistory = useCallback(() => {
    setHistory((prev) => [...prev.slice(-18), cloneBlueprint(draft)]);
  }, [draft]);

  const handlePaintLine = useCallback(
    (axis: ShipViewAxis, r0: number, c0: number, r1: number, c1: number, value: boolean) => {
      setDraft((prev) => paintGridLine(prev, axis, r0, c0, r1, c1, value, mirrorX, brushSize));
    },
    [mirrorX, brushSize],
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
    (key: ShipPresetKey) => {
      pushHistory();
      setDraft(cloneBlueprint(SHIP_PRESETS[key]));
    },
    [pushHistory],
  );

  const updateField = useCallback(<K extends keyof CustomShipBlueprint>(key: K, value: CustomShipBlueprint[K]) => {
    setDraft((prev) => ({ ...prev, mode: 'custom', [key]: value }));
  }, []);

  // Isolated 3D Hangar Turntable with RoomEnvironment IBL + 3-point warm/cool studio lighting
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
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(dpr);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x060a12, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    maxAnisoRef.current = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060a12, 0.011);

    // Procedural RoomEnvironment studio reflection map (makes metallic hulls & cockpit glass gleam!)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    // Subtle hangar deck grid
    const grid = new THREE.GridHelper(38, 19, 0x22416b, 0x0f1a2d);
    grid.position.y = -4.6;
    scene.add(grid);

    // Balanced 3-point warm/cool aerospace lighting rig
    const key = new THREE.DirectionalLight(0xfff3de, 2.35);
    key.position.set(16, 20, -14);
    scene.add(key);

    const fill = new THREE.HemisphereLight(0x7dd3fc, 0x10192b, 0.95);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.45);
    rim.position.set(-16, 9, 18);
    scene.add(rim);

    const holder = new THREE.Group();
    scene.add(holder);
    shipHolderRef.current = holder;

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.2, 240);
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
    const zeroRcs = { forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const elapsed = (now - t0) * 0.001;
      const orb = orbitRef.current;
      if (!orb.dragging) {
        orb.yaw += 0.0038;
      }
      const cp = Math.cos(orb.pitch);
      camera.position.set(
        Math.sin(orb.yaw) * cp * orb.dist,
        Math.sin(orb.pitch) * orb.dist,
        Math.cos(orb.yaw) * cp * orb.dist,
      );
      camera.lookAt(0, 0.2, 0);

      activeAssemblyRef.current?.updateThrusters(0.62, 0.16, 0, zeroRcs, elapsed);
      renderer?.render(scene, camera);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer?.domElement.removeEventListener('webglcontextlost', onLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onRestored);
      activeAssemblyRef.current?.dispose();
      activeAssemblyRef.current = null;
      shipHolderRef.current = null;
      texturesRef.current?.dispose();
      texturesRef.current = null;
      envTarget.dispose();
      if (renderer) {
        renderer.dispose();
        if (renderer.domElement.parentElement === mount) {
          mount.removeChild(renderer.domElement);
        }
      }
    };
  }, [open]);

  // Smoothly rebuild 3D preview ship whenever draft changes (light 36ms debounce keeps 24×24 strokes 60fps!)
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const holder = shipHolderRef.current;
      const tex = texturesRef.current;
      if (!holder || !tex) return;

      if (activeAssemblyRef.current) {
        holder.remove(activeAssemblyRef.current.group);
        activeAssemblyRef.current.dispose();
        activeAssemblyRef.current = null;
      }

      try {
        const asm =
          draft.mode === 'default'
            ? buildSpacecraft(
                DEFAULT_SHIP_CONFIG,
                3572294,
                tex.thrusterPlume,
                maxAnisoRef.current,
                tex.nozzleGlow,
                false,
              )
            : buildCustomSpacecraft(
                draft,
                3572294,
                tex.thrusterPlume,
                maxAnisoRef.current,
                tex.nozzleGlow,
                false,
                false,
              );
        holder.add(asm.group);
        activeAssemblyRef.current = asm;
        orbitRef.current.dist = Math.max(10, Math.min(44, 15.5 * Math.pow(draft.scale, 0.78)));
      } catch {
        // ignore transient preview build error
      }
    }, 36);

    return () => window.clearTimeout(timer);
  }, [open, draft]);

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
    orbitRef.current.yaw -= dx * 0.0085;
    orbitRef.current.pitch = Math.max(-1.05, Math.min(1.15, orbitRef.current.pitch + dy * 0.0075));
  };
  const handleOrbitUp = (e: React.PointerEvent<HTMLDivElement>) => {
    orbitRef.current.dragging = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };
  const handleZoom = (delta: number) => {
    orbitRef.current.dist = Math.max(8, Math.min(48, orbitRef.current.dist + delta));
  };

  const applyDensityPreset = useCallback((level: number) => {
    const v = Math.max(0, Math.min(DETAIL_MAX, level));
    setDraft((prev) => ({
      ...prev,
      mode: 'custom',
      thrusterDensity: v,
      finStyle: v,
      armorGreebles: v,
      antennaStyle: v,
      ventStyle: v,
      hullLights: v,
    }));
  }, []);

  const handleRollSeed = useCallback(() => {
    setDraft((prev) => ({
      ...prev,
      mode: 'custom',
      detailSeed: rollDeterministicSeed(prev.detailSeed),
    }));
  }, []);

  const handleSeedInput = useCallback((raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    const parsed = cleaned === '' ? 0 : Math.max(0, Math.min(SEED_MAX, Number(cleaned)));
    setDraft((prev) => ({
      ...prev,
      mode: 'custom',
      detailSeed: Number.isFinite(parsed) ? parsed : 0,
    }));
  }, []);

  if (!open) return null;

  const drawPanel = (
    <div className="space-y-3">
      {/* Tool strip: Draw / Erase / Brush 1-2-3 / Mirror / Undo / Clear */}
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setBrushMode('draw')}
          className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            brushMode === 'draw'
              ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
              : 'border-[#E2E8F0]/14 bg-[#0B111E] text-slate-300'
          }`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          Dessiner
        </button>
        <button
          type="button"
          onClick={() => setBrushMode('erase')}
          className={`flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
            brushMode === 'erase'
              ? 'border-rose-400/65 bg-rose-500/18 text-rose-100'
              : 'border-[#E2E8F0]/14 bg-[#0B111E] text-slate-300'
          }`}
        >
          <Eraser className="h-3.5 w-3.5" />
          Gomme
        </button>

        {/* Brush size: 1px (fine 1/4 block), 2px, 3px */}
        <div className="flex items-center overflow-hidden rounded-lg border border-[#E2E8F0]/14 bg-[#0B111E]">
          {([1, 2, 3] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => setBrushSize(sz)}
              className={`min-h-[36px] px-2 text-[11px] font-medium transition ${
                brushSize === sz ? 'bg-[#38BDF8]/24 text-[#38BDF8]' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={`Pinceau ${sz}×${sz}`}
            >
              {sz}px
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setMirrorX((v) => !v)}
          className={`min-h-[38px] rounded-lg border px-2.5 text-[11px] font-medium transition ${
            mirrorX
              ? 'border-[#38BDF8]/55 bg-[#38BDF8]/14 text-[#38BDF8]'
              : 'border-[#E2E8F0]/14 bg-[#0B111E] text-slate-400'
          }`}
        >
          Sym. {mirrorX ? 'ON' : 'OFF'}
        </button>
        <button
          type="button"
          onClick={handleUndo}
          disabled={history.length === 0}
          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-[#E2E8F0]/14 bg-[#0B111E] text-slate-300 disabled:opacity-35"
          aria-label="Annuler"
          title="Annuler"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleClearAxis}
          className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-[#E2E8F0]/14 bg-[#0B111E] text-slate-300 hover:text-rose-300"
          aria-label="Effacer cette vue"
          title="Effacer la vue active"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Axis selector (focused single large 24×24 canvas on mobile; all 3 crisp canvases on xl desktop) */}
      <div className="grid grid-cols-3 gap-1.5 xl:hidden">
        {(['top', 'side', 'front'] as ShipViewAxis[]).map((ax) => (
          <button
            key={ax}
            type="button"
            onClick={() => setActiveAxis(ax)}
            className={`min-h-[38px] rounded-lg border text-xs font-medium transition ${
              activeAxis === ax
                ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
                : 'border-[#E2E8F0]/12 bg-[#0B111E] text-slate-400'
            }`}
          >
            {ax === 'top' ? 'Dessus' : ax === 'side' ? 'Côté' : 'Face'}
          </button>
        ))}
      </div>

      <div className="xl:hidden">
        <SilhouetteCanvas
          axis={activeAxis}
          grid={draft[activeAxis]}
          rowGuide={guides[activeAxis].row}
          colGuide={guides[activeAxis].col}
          brushMode={brushMode}
          brushSize={brushSize}
          mirrorX={mirrorX}
          fillColor={draft.primaryColor}
          onStrokeStart={pushHistory}
          onPaintLine={handlePaintLine}
        />
      </div>

      <div className="hidden gap-3 xl:grid xl:grid-cols-3">
        {(['top', 'side', 'front'] as ShipViewAxis[]).map((ax) => (
          <div key={ax} onPointerDown={() => setActiveAxis(ax)}>
            <SilhouetteCanvas
              axis={ax}
              grid={draft[ax]}
              rowGuide={guides[ax].row}
              colGuide={guides[ax].col}
              brushMode={brushMode}
              brushSize={brushSize}
              mirrorX={mirrorX}
              fillColor={draft.primaryColor}
              onStrokeStart={pushHistory}
              onPaintLine={handlePaintLine}
            />
          </div>
        ))}
      </div>
    </div>
  );

  const detailsPanel = (
    <div className="space-y-2.5">
      {/* Procedural Seed + Quick Density Presets */}
      <div className="rounded-lg border border-[#38BDF8]/25 bg-[#0A1324] p-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-semibold text-[#F1F5F9]">Graine procédurale</div>
            <div className="text-[10px] text-slate-400">
              Varie pièces, nacelles, tuyaux, tourelles &amp; livrée
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center rounded-md border border-[#E2E8F0]/18 bg-[#050911] px-2">
              <span className="font-telemetry text-[11px] text-slate-500">#</span>
              <input
                type="text"
                inputMode="numeric"
                value={String(draft.detailSeed)}
                onChange={(e) => handleSeedInput(e.target.value)}
                maxLength={5}
                aria-label="Numéro de graine procédurale"
                className="w-14 bg-transparent py-1 text-right font-telemetry text-xs tabular-nums text-[#38BDF8] outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleRollSeed}
              className="flex min-h-[32px] items-center gap-1 rounded-md border border-[#38BDF8]/55 bg-[#38BDF8]/16 px-2.5 text-[11px] font-medium text-[#F1F5F9] transition hover:bg-[#38BDF8]/26"
              title="Nouvelle graine déterministe"
            >
              <Dices className="h-3.5 w-3.5 text-[#38BDF8]" />
              Aléatoire
            </button>
          </div>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1">
          {[
            { label: 'Épuré 20%', level: 3 },
            { label: 'Moyen 50%', level: 7 },
            { label: 'Dense 75%', level: 11 },
            { label: 'Ultra 100%', level: 15 },
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyDensityPreset(p.level)}
              className={`min-h-[30px] rounded-md border text-[10px] font-medium transition ${
                p.level === 15
                  ? 'border-amber-400/45 bg-amber-500/14 text-amber-200 hover:bg-amber-500/24'
                  : 'border-[#E2E8F0]/14 bg-[#0B111E] text-slate-300 hover:border-[#38BDF8]/45 hover:text-white'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 6 Fine 0-100% Detail Density Sliders */}
      <DetailSlider
        label="Propulsion & Nacelles"
        hint="Tuyères fusion, sous-réacteurs, RCS & nacelles d'ailes externes (Ultra)"
        value={draft.thrusterDensity}
        onChange={(v) => updateField('thrusterDensity', v)}
      />
      <DetailSlider
        label="Branches d'ailes & Dérives"
        hint="Winglets, dérives V, canards, branches extérieures & fourches X"
        value={draft.finStyle}
        onChange={(v) => updateField('finStyle', v)}
      />
      <DetailSlider
        label="Blindage, Tuyaux & Réservoirs"
        hint="Plaques, tranchées de conduits arrière Éole-X, réservoirs cryo & treillis"
        value={draft.armorGreebles}
        onChange={(v) => updateField('armorGreebles', v)}
      />
      <DetailSlider
        label="Tourelles, Radar & Antennes"
        hint="Sonde pitot, parabole, mâts & tourelles capteurs d'ailes/ventre"
        value={draft.antennaStyle}
        onChange={(v) => updateField('antennaStyle', v)}
      />
      <DetailSlider
        label="Vents & Radiateurs"
        hint="Persiennes latérales, ouïes d'admission & radiateurs de poupe"
        value={draft.ventStyle}
        onChange={(v) => updateField('ventStyle', v)}
      />
      <DetailSlider
        label="Éclairages & Balises"
        hint="Hublots de pont, feux de navigation, balises & rubans cyan"
        value={draft.hullLights}
        onChange={(v) => updateField('hullLights', v)}
      />

      {/* Global scale 0.5× – 2.5× */}
      <div className="rounded-lg border border-[#E2E8F0]/12 bg-[#0B111E] p-2.5">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-medium text-slate-200">Taille du vaisseau</span>
          <span className="font-telemetry tabular-nums text-[#38BDF8]">{draft.scale.toFixed(2)}×</span>
        </div>
        <input
          type="range"
          min={SHIP_SCALE_MIN}
          max={SHIP_SCALE_MAX}
          step={SHIP_SCALE_STEP}
          value={draft.scale}
          onChange={(e) => updateField('scale', Number(e.target.value))}
          className="h-2 w-full cursor-pointer accent-[#38BDF8]"
        />
        <div className="mt-1 flex justify-between text-[10px] text-slate-400">
          <span>0,5× Chasseur</span>
          <span>1,0× Standard</span>
          <span>2,5× Frégate</span>
        </div>
      </div>

      {/* 8 Cockpit Styles */}
      <OptionRow
        label="Style de Cockpit (8 modèles)"
        options={COCKPIT_LABELS}
        value={draft.cockpitStyle}
        onChange={(v) => updateField('cockpitStyle', v)}
      />
    </div>
  );

  const texturesPanel = (
    <div className="space-y-3">
      {/* 3 Independent Aerospace Colors */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <ColorCard
          title="Coque"
          ariaLabel="Couleur principale de la coque"
          value={draft.primaryColor}
          onChange={(c) => updateField('primaryColor', c)}
        />
        <ColorCard
          title="Blindage"
          ariaLabel="Couleur secondaire du blindage"
          value={draft.armorColor}
          onChange={(c) => updateField('armorColor', c)}
        />
        <ColorCard
          title="Livrée"
          ariaLabel="Couleur d'accent de livrée"
          value={draft.accentColor}
          onChange={(c) => updateField('accentColor', c)}
        />
      </div>

      {/* 8 Livery Paint Patterns */}
      <OptionRow
        label="Motif de livrée (modulé par la graine)"
        options={LIVERY_LABELS}
        value={draft.liveryPattern}
        onChange={(v) => updateField('liveryPattern', v)}
      />

      {/* Thruster plasma tint */}
      <div>
        <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
          Plasma réacteurs
        </div>
        <div className="grid grid-cols-8 gap-1.5">
          {THRUSTER_TINTS.map((hex, i) => (
            <button
              key={hex}
              type="button"
              onClick={() => updateField('thrusterTintIndex', i)}
              className={`h-7 rounded-lg border transition ${
                draft.thrusterTintIndex === i
                  ? 'border-white ring-2 ring-[#38BDF8]/65'
                  : 'border-white/20 opacity-80 hover:opacity-100'
              }`}
              style={{ backgroundColor: hex }}
              aria-label={`Teinte plasma ${i + 1}`}
            />
          ))}
        </div>
      </div>

      {/* Fine PBR Wear (0..15) & Panel Relief (0..7) sliders */}
      <DetailSlider
        label="Usure & Patine PBR"
        hint="Sortie d'usine (0%) → Patrouille (50%) → Vétéran spatial (100%)"
        value={draft.textureWear}
        max={DETAIL_MAX}
        showTier={false}
        onChange={(v) => updateField('textureWear', v)}
      />
      <DetailSlider
        label="Relief & Panneaux de coque"
        hint="Gravure des tôles, rivets, joints thermiques et profondeur normal map"
        value={draft.panelDetail}
        max={7}
        showTier={false}
        onChange={(v) => updateField('panelDetail', v)}
      />

      <OptionRow
        label="Finition métal & revêtement"
        options={FINISH_LABELS}
        value={draft.finish}
        onChange={(v) => updateField('finish', v)}
      />
      <OptionRow
        label="Lissage aérodynamique"
        options={SMOOTH_LABELS}
        value={draft.hullSmooth}
        onChange={(v) => updateField('hullSmooth', v)}
      />
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-[#04070E]/96 text-[#F1F5F9]"
      role="dialog"
      aria-modal="true"
      aria-label="Hangar de personnalisation 3D"
    >
      {/* Top Header */}
      <div className="flex shrink-0 items-center justify-between border-b border-[#E2E8F0]/14 bg-[#070B14] px-3 py-2 sm:px-5">
        <div className="flex items-center gap-2.5">
          <h2 className="text-sm font-semibold tracking-wide text-[#F1F5F9] sm:text-base">
            Hangar 3D · Sculpture 24×24
          </h2>
          <span className="hidden rounded border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2 py-0.5 font-telemetry text-[10px] tabular-nums text-[#38BDF8] sm:inline">
            {draft.mode === 'default'
              ? 'Modèle Éole-X'
              : `#${draft.detailSeed} · ${voxelCount} vox · ${draft.scale.toFixed(2)}×`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-[#E2E8F0]/16 bg-[#0E1525] text-slate-300 hover:border-[#E2E8F0]/35 hover:text-white"
            aria-label="Fermer le hangar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Responsive Split Layout */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left/Top: Live 3D Turntable Preview */}
        <div className="relative h-[35vh] min-h-[200px] w-full shrink-0 border-b border-[#E2E8F0]/12 bg-[#060A12] lg:h-full lg:w-[44%] lg:border-b-0 lg:border-r">
          <div
            ref={previewMountRef}
            onPointerDown={handleOrbitDown}
            onPointerMove={handleOrbitMove}
            onPointerUp={handleOrbitUp}
            onPointerCancel={handleOrbitUp}
            className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
          />

          {previewLost && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#060A12]/90 text-xs text-slate-300">
              Aperçu 3D indisponible — l'édition reste active
            </div>
          )}

          {/* Top-left preset quick-load bar */}
          <div className="pointer-events-auto absolute left-2.5 right-12 top-2.5 flex flex-wrap gap-1">
            {PRESET_ORDER.map((key) => {
              const active =
                (key === 'eolex' && draft.mode === 'default') ||
                (draft.mode === 'custom' && draft.presetName === SHIP_PRESETS[key].presetName);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleLoadPreset(key)}
                  className={`rounded-md border px-2 py-1 text-[10px] font-medium transition ${
                    active
                      ? 'border-[#38BDF8]/70 bg-[#0B172A] text-[#38BDF8]'
                      : 'border-[#E2E8F0]/15 bg-[#080E1A]/90 text-slate-300 hover:border-[#E2E8F0]/35'
                  }`}
                >
                  {SHIP_PRESETS[key].presetName}
                </button>
              );
            })}
          </div>

          {/* Right zoom buttons */}
          <div className="pointer-events-auto absolute right-2.5 top-2.5 flex flex-col gap-1">
            <button
              type="button"
              onClick={() => handleZoom(-2.4)}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0]/18 bg-[#080E1A]/90 text-slate-200 hover:border-[#38BDF8]/50"
              aria-label="Zoom avant"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(2.4)}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E8F0]/18 bg-[#080E1A]/90 text-slate-200 hover:border-[#38BDF8]/50"
              aria-label="Zoom arrière"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="pointer-events-none absolute bottom-2 left-3 text-[10px] text-slate-400">
            Glissez pour tourner · {draft.mode === 'default' ? 'Éole-X' : `Code ${shipCode.length} ch.`}
          </div>
        </div>

        {/* Right/Bottom: 3-Tab Studio Controls */}
        <div className="flex min-h-0 flex-1 flex-col bg-[#070B14]">
          {/* Section tabs */}
          <div className="grid shrink-0 grid-cols-3 gap-1.5 border-b border-[#E2E8F0]/12 px-3 py-2 sm:px-4">
            <button
              type="button"
              onClick={() => setStudioTab('draw')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition ${
                studioTab === 'draw'
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
                  : 'border-[#E2E8F0]/10 bg-[#0B111E] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Forme 24×24
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('details')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition ${
                studioTab === 'details'
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
                  : 'border-[#E2E8F0]/10 bg-[#0B111E] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sliders className="h-3.5 w-3.5" />
              Détails 3D
            </button>
            <button
              type="button"
              onClick={() => setStudioTab('textures')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg border text-xs font-medium transition ${
                studioTab === 'textures'
                  ? 'border-[#38BDF8]/65 bg-[#38BDF8]/18 text-[#F1F5F9]'
                  : 'border-[#E2E8F0]/10 bg-[#0B111E] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Textures
            </button>
          </div>

          {/* Scrollable tab body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
            {studioTab === 'draw' && drawPanel}
            {studioTab === 'details' && detailsPanel}
            {studioTab === 'textures' && texturesPanel}
          </div>

          {/* Sticky Thumb-Zone Footer */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[#E2E8F0]/14 bg-[#060912] px-3 py-2.5 sm:px-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-lg border border-[#E2E8F0]/16 bg-[#0C1322] px-4 text-xs font-medium text-slate-300 hover:text-white"
            >
              Annuler
            </button>
            <button
              type="button"
              onClick={() => onApply(draft, shipCode)}
              className="flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg border border-[#38BDF8]/70 bg-[#38BDF8]/22 px-4 text-xs font-semibold text-[#F1F5F9] transition hover:bg-[#38BDF8]/30 sm:flex-none sm:px-6"
            >
              <Check className="h-4 w-4 text-[#38BDF8]" />
              Appliquer & Sauvegarder
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
