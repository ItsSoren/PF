import {
  AlertTriangle,
  Check,
  Crosshair,
  Dices,
  Eraser,
  Layers,
  Maximize2,
  Paintbrush,
  RotateCcw,
  RotateCw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { buildCustomSpacecraft } from '../engine/customShipBuilder';
import type { FactionId, ShipClassId } from '../engine/enemyShipGenerator';
import { RESOURCE_META, RESOURCE_ORDER } from '../engine/gameProgression';
import {
  clampModule,
  computeShipBuildStats,
  createHistoryState,
  createShipModule,
  generateEditableHull,
  pushHistorySnapshot,
  redoHistoryState,
  serializeModulesKey,
  undoHistoryState,
  type BlueprintHistoryState,
  type ShipModule,
  type ShipModuleKind,
} from '../engine/shipModules';
import { ShipModulesPanel } from './ShipModulesPanel';
import {
  analyzeVoxelConnectivity,
  cloneBlueprint,
  COCKPIT_LABELS,
  computeShipMetrics,
  type CustomShipBlueprint,
  DETAIL_MAX,
  DETAIL_STYLE_LABELS,
  detailToPercent,
  encodeShipCode,
  ENGINE_STYLE_LABELS,
  FINISH_LABELS,
  getBlueprintGridSize,
  getBlueprintStyles,
  gridSizeForScale,
  LIVERY_LABELS,
  MAX_SHIP_BLASTERS,
  MAX_SHIP_MISSILES,
  paintGridLine,
  pruneDetachedVoxels,
  resizeBlueprintGrid,
  rollDeterministicSeed,
  SEED_MAX,
  SHIP_GRID,
  SHIP_SCALE_MIN,
  SHIP_SCALE_STEP,
  type ShipViewAxis,
  SMOOTH_LABELS,
  THRUSTER_TINTS,
  WEAPON_STYLE_LABELS,
  withBlueprintStyle,
} from '../engine/shipBlueprint';
import type { SpacecraftAssembly } from '../engine/shipBuilder';
import { createSpaceTextures } from '../engine/textures';
import { DESIGNS, productionName, productionShip } from '../engine/fleetDesigns';
import { useViewportMode } from '../hooks/useViewportMode';
import { tapProps } from '../utils/tap';

import { fitsHull, hullLimit } from '../engine/fleetManager';
import { SHIP_CLASSES } from '../engine/enemyShipGenerator';
interface ShipStudioModalProps {
  open: boolean;
  chassis: ShipClassId;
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


interface SilhouetteCanvasProps {
  axis: ShipViewAxis;
  grid: boolean[];
  rowGuide: boolean[]; // active rows from orthogonal view
  colGuide: boolean[]; // active cols from orthogonal view
  detachedMask?: boolean[]; // cells belonging exclusively to floating detached islands
  brushMode: 'draw' | 'erase';
  brushSize: 1 | 2 | 3;
  mirrorX: boolean;
  fillColor: string;
  compact?: boolean;
  landscapeFit?: boolean;
  enlarged?: boolean;
  onStrokeStart: () => void;
  onPaintLine: (axis: ShipViewAxis, r0: number, c0: number, r1: number, c1: number, value: boolean) => void;
}

/** High-DPI Canvas 2D 24×24 silhouette editor with gap-free Bresenham line strokes & cross-axis alignment guides. */
function SilhouetteCanvas({
  axis,
  grid,
  rowGuide,
  colGuide,
  detachedMask,
  brushMode,
  brushSize,
  mirrorX,
  fillColor,
  compact = false,
  landscapeFit = false,
  enlarged = false,
  onStrokeStart,
  onPaintLine,
}: SilhouetteCanvasProps) {
  const meta = AXIS_META[axis];
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [resizeTick, setResizeTick] = useState(0);
  const paintRef = useRef<{ active: boolean; val: boolean; lastR: number; lastC: number }>({
    active: false,
    val: true,
    lastR: -1,
    lastC: -1,
  });

  // Redraw immediately whenever layout or rotation resizes the canvas element
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onTouchPrevent = (e: TouchEvent) => {
      e.preventDefault();
    };
    canvas.addEventListener('touchstart', onTouchPrevent, { passive: false });
    canvas.addEventListener('touchmove', onTouchPrevent, { passive: false });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
      ro.observe(canvas);
    }
    return () => {
      canvas.removeEventListener('touchstart', onTouchPrevent);
      canvas.removeEventListener('touchmove', onTouchPrevent);
      ro?.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssSize = Math.max(120, Math.round(Math.min(rect.width || canvas.clientWidth || 240, rect.height || canvas.clientHeight || 240)));
    const pxSize = Math.round(cssSize * dpr);
    if (canvas.width !== pxSize || canvas.height !== pxSize) {
      canvas.width = pxSize;
      canvas.height = pxSize;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    const G = Math.max(SHIP_GRID, Math.round(Math.sqrt(grid.length || SHIP_GRID * SHIP_GRID)));
    const cell = cssSize / G;

    // Background
    ctx.fillStyle = '#04070D';
    ctx.fillRect(0, 0, cssSize, cssSize);

    // Subtle orthogonal intersection guide zone (shows where other views have mass)
    ctx.fillStyle = 'rgba(56, 189, 248, 0.055)';
    for (let r = 0; r < G; r++) {
      if (!rowGuide[r]) continue;
      for (let c = 0; c < G; c++) {
        if (colGuide[c]) {
          ctx.fillRect(c * cell, r * cell, cell, cell);
        }
      }
    }

    // Filled cells (detached floating island cells highlighted unmistakably in red-orange)
    for (let r = 0; r < G; r++) {
      for (let c = 0; c < G; c++) {
        const idx = r * G + c;
        if (!grid[idx]) continue;
        const isDetached = Boolean(detachedMask?.[idx]);
        ctx.fillStyle = isDetached ? '#fb7185' : fillColor;
        ctx.fillRect(c * cell + 0.4, r * cell + 0.4, cell - 0.8, cell - 0.8);
        if (isDetached) {
          ctx.strokeStyle = '#ffe4e6';
          ctx.lineWidth = Math.max(1, cell * 0.12);
          ctx.strokeRect(c * cell + 1, r * cell + 1, cell - 2, cell - 2);
        }
      }
    }

    // Crisp fine N×N grid (24×24 up to 36×36) + major 4-cell guides
    for (let i = 1; i < G; i++) {
      const pos = i * cell;
      const isMajor = i % 4 === 0;
      ctx.strokeStyle = isMajor ? 'rgba(148, 163, 184, 0.30)' : 'rgba(100, 116, 139, 0.16)';
      ctx.lineWidth = isMajor ? 0.95 : 0.55;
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
  }, [grid, rowGuide, colGuide, detachedMask, fillColor, mirrorX, meta.symmetric, resizeTick]);

  const resolveCell = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const G = Math.max(SHIP_GRID, Math.round(Math.sqrt(grid.length || SHIP_GRID * SHIP_GRID)));
    const rect = e.currentTarget.getBoundingClientRect();
    const col = Math.max(0, Math.min(G - 1, Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * G)));
    const row = Math.max(0, Math.min(G - 1, Math.floor(((e.clientY - rect.top) / Math.max(1, rect.height)) * G)));
    return { row, col };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture is unavailable
    }
    const { row, col } = resolveCell(e);
    onStrokeStart();
    const val = brushMode === 'draw';
    paintRef.current = { active: true, val, lastR: row, lastC: col };
    onPaintLine(axis, row, col, row, col, val);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!paintRef.current.active) return;
    e.preventDefault();
    e.stopPropagation();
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

  if (landscapeFit) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center">
        <div className="mb-1 flex w-full shrink-0 items-center justify-between text-[9.5px] tracking-wide text-sky-200/75">
          <span className="font-medium text-sky-50">{meta.title}</span>
          <span className="font-telemetry text-[8.5px] text-sky-200/60">
            {meta.topLabel} · {brushSize}×
          </span>
        </div>
        <div className="relative flex min-h-0 flex-1 w-full items-center justify-center">
          <canvas
            ref={canvasRef}
            onPointerDown={handleDown}
            onPointerMove={handleMove}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
            className="h-full max-h-full aspect-square w-auto max-w-full cursor-crosshair select-none touch-none rounded-[3px] border border-sky-300/30 bg-[#030710]"
            aria-label={`Grille 24×24 ${meta.title}`}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="mb-1 flex items-center justify-between text-[10px] tracking-wide text-sky-200/75">
        <span className="font-medium text-sky-50">{meta.title}</span>
        <span className="font-telemetry text-[9px] text-sky-200/55">
          {meta.topLabel} · {meta.leftLabel}→{meta.rightLabel} ({brushSize}×)
        </span>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerCancel={handleUp}
        className={`aspect-square w-full ${
          compact ? 'max-w-[240px]' : enlarged ? 'max-w-[460px]' : 'max-w-[360px]'
        } cursor-crosshair self-center select-none touch-none rounded-[3px] border border-sky-300/30 bg-[#030710]`}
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
      <div className="mb-1.5 text-[11px] font-medium text-sky-200/75">{label}</div>
      <div className="grid grid-cols-4 gap-1.5">
        {options.map((lbl, idx) => (
          <button
            key={lbl}
            type="button"
            onClick={() => onChange(idx)}
            className={`min-h-[36px] rounded-[2px] border px-1.5 text-[11px] font-medium transition-colors ${
              value === idx
                ? 'border-sky-300/65 bg-sky-400/16 text-sky-50 shadow-[inset_0_0_12px_rgba(56,189,248,0.16)]'
                : 'holo-card text-sky-200/75 hover:text-white'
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
  if (val <= 0) return { label: 'Aucun', tone: 'text-sky-200/40' };
  if (val <= 4) return { label: 'Épuré', tone: 'text-sky-200/75' };
  if (val <= 8) return { label: 'Moyen', tone: 'text-sky-300' };
  if (val <= 12) return { label: 'Dense', tone: 'text-sky-200' };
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
    <div className="holo-card rounded-[3px] px-3 py-2.5">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-sky-50">{label}</span>
        <div className="flex items-center gap-2">
          {tier && (
            <span className={`text-[11px] font-medium ${tier.tone}`}>
              {tier.label}
            </span>
          )}
          <span className="w-9 text-right font-telemetry text-[11px] tabular-nums text-sky-300">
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
        className="astraea-slider w-full"
      />
      <div className="mt-1.5 text-[10.5px] leading-snug text-sky-200/55">{hint}</div>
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
    <div className="holo-card rounded-[3px] p-2.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-sky-200/80">
        <span>{title}</span>
        <span className="font-telemetry text-[10px] text-sky-200/55">{value}</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={value}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-8 w-9 shrink-0 cursor-pointer rounded-[2px] border border-sky-300/25 bg-transparent"
          aria-label={ariaLabel}
        />
        <div className="grid flex-1 grid-cols-6 gap-1">
          {QUICK_COLORS.map((c) => (
            <button
              key={`${title}-${c}`}
              type="button"
              onClick={() => onChange(c)}
              className={`h-4 w-full rounded-[1px] border transition ${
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
  chassis,
  initialBlueprint,
  onClose,
  onApply,
}: ShipStudioModalProps) {
  const customDraft = useRef<CustomShipBlueprint | null>(null);
  const [draft, setDraft] = useState<CustomShipBlueprint>(() => cloneBlueprint(initialBlueprint));
  const [historyState, setHistoryState] = useState<BlueprintHistoryState<CustomShipBlueprint>>(() =>
    createHistoryState<CustomShipBlueprint>(),
  );
  const [activeAxis, setActiveAxis] = useState<ShipViewAxis>('top');
  const [studioTab, setStudioTab] = useState<'draw' | 'details' | 'textures' | 'modules'>('draw');
  const [genFaction, setGenFaction] = useState<FactionId>('rebels');
  const [genClass, setGenClass] = useState<ShipClassId>('fighter');
  const [genSeed, setGenSeed] = useState<number>(() => initialBlueprint.detailSeed || 1337);
  const [selectedModuleId, setSelectedModuleId] = useState<string | null>(
    () => initialBlueprint.modules?.[0]?.id ?? null,
  );
  const [brushMode, setBrushMode] = useState<'draw' | 'erase'>('draw');
  const [brushSize, setBrushSize] = useState<1 | 2 | 3>(1);
  const [mirrorX, setMirrorX] = useState(true);
  const [singleViewDesktop, setSingleViewDesktop] = useState(false);
  const [previewLost, setPreviewLost] = useState(false);
  const [savedCode, setSavedCode] = useState<string>(() => encodeShipCode(initialBlueprint));
  const [savedModulesKey, setSavedModulesKey] = useState<string>(() =>
    serializeModulesKey(initialBlueprint.modules),
  );
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const wasOpenRef = useRef(false);

  const previewMountRef = useRef<HTMLDivElement | null>(null);
  const shipHolderRef = useRef<THREE.Group | null>(null);
  const modulesGroupRef = useRef<THREE.Group | null>(null);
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

  const viewport = useViewportMode();
  const isMobileLandscape = viewport.mode === 'mobile-landscape';
  const isMobilePortrait = viewport.mode === 'mobile-portrait';

  // Only initialize draft when opening the hangar (never wipe active unsaved edits on parent re-renders)
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      customDraft.current = null;
      setGenClass(chassis);
      const cloned = cloneBlueprint(initialBlueprint);
      setDraft(cloned);
      setHistoryState(createHistoryState<CustomShipBlueprint>());
      setSavedCode(encodeShipCode(cloned));
      setSavedModulesKey(serializeModulesKey(cloned.modules));
      setGenSeed(cloned.detailSeed || 1337);
      setSelectedModuleId(cloned.modules?.[0]?.id ?? null);
      setConfirmCloseOpen(false);
    }
    if (!open) {
      setConfirmCloseOpen(false);
    }
    wasOpenRef.current = open;
  }, [open, initialBlueprint, chassis]);

  const [hardware,setHardware] = useState<{draft:CustomShipBlueprint; blasterCount:number; turretCount:number} | null>(null);
  const metrics = useMemo(() => {
    const m=computeShipMetrics(draft);
    return hardware?.draft===draft ? {...m,blasterCount:hardware.blasterCount,turretCount:hardware.turretCount} : m;
  }, [draft,hardware]);
  const buildStats = useMemo(
    () => computeShipBuildStats(draft, metrics, draft.modules),
    [draft, metrics],
  );
  const connectivity = useMemo(() => analyzeVoxelConnectivity(draft), [draft]);
  const detachedByAxis: Record<ShipViewAxis, boolean[]> = {
    top: connectivity.detachedTop,
    side: connectivity.detachedSide,
    front: connectivity.detachedFront,
  };
  const shipCode = useMemo(() => encodeShipCode(draft), [draft]);
  const currentModulesKey = useMemo(() => serializeModulesKey(draft.modules), [draft.modules]);
  const catalogName = draft.modules?.length ? undefined : productionName(shipCode);
  const hasUnsavedChanges = shipCode !== savedCode || currentModulesKey !== savedModulesKey;

  const handleApplyNow = useCallback(() => {
    if (!connectivity.isValid || !fitsHull(chassis, draft)) return;
    setSavedCode(shipCode);
    setSavedModulesKey(currentModulesKey);
    setConfirmCloseOpen(false);
    onApply(draft, shipCode);
  }, [chassis, connectivity.isValid, draft, shipCode, currentModulesKey, onApply]);

  const requestClose = useCallback(() => {
    if (hasUnsavedChanges) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  }, [hasUnsavedChanges, onClose]);

  const handleDiscardAndClose = useCallback(() => {
    setConfirmCloseOpen(false);
    onClose();
  }, [onClose]);

  const handleUndoRef = useRef<() => void>(() => {});
  const handleRedoRef = useRef<() => void>(() => {});

  // Intercept Escape + Ctrl/Cmd+Z & Ctrl/Cmd+Y while hangar is open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedoRef.current();
        else handleUndoRef.current();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedoRef.current();
        return;
      }
      if (e.code !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (confirmCloseOpen) {
        setConfirmCloseOpen(false);
      } else {
        requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, confirmCloseOpen, requestClose]);

  // Precompute active row/col projections for ghost cross-axis guides (dynamic 24..36 grid!)
  const activeGridSize = getBlueprintGridSize(draft);
  const guides = useMemo(() => {
    const G = activeGridSize;
    const zFromSide = new Array<boolean>(G).fill(false);
    const yFromSide = new Array<boolean>(G).fill(false);
    const xFromTop = new Array<boolean>(G).fill(false);
    const zFromTop = new Array<boolean>(G).fill(false);
    const xFromFront = new Array<boolean>(G).fill(false);
    const yFromFront = new Array<boolean>(G).fill(false);

    for (let r = 0; r < G; r++) {
      for (let c = 0; c < G; c++) {
        const i = r * G + c;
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
  }, [draft.top, draft.side, draft.front, activeGridSize]);

  const pushHistory = useCallback(() => {
    setHistoryState((prev) => pushHistorySnapshot(prev, cloneBlueprint(draft)));
  }, [draft]);

  const handlePaintLine = useCallback(
    (axis: ShipViewAxis, r0: number, c0: number, r1: number, c1: number, value: boolean) => {
      setDraft((prev) => paintGridLine(prev, axis, r0, c0, r1, c1, value, mirrorX, brushSize));
    },
    [mirrorX, brushSize],
  );

  const handleUndo = useCallback(() => {
    setHistoryState((prev) => {
      const res = undoHistoryState(prev, cloneBlueprint(draft));
      if (res.value) setDraft(res.value);
      return res.state;
    });
  }, [draft]);

  const handleRedo = useCallback(() => {
    setHistoryState((prev) => {
      const res = redoHistoryState(prev, cloneBlueprint(draft));
      if (res.value) setDraft(res.value);
      return res.state;
    });
  }, [draft]);

  useEffect(() => {
    handleUndoRef.current = handleUndo;
    handleRedoRef.current = handleRedo;
  }, [handleUndo, handleRedo]);

  const handleGenerateHullFromSpec = useCallback(() => {
    pushHistory();
    const res = generateEditableHull(genFaction, genClass, genSeed);
    setDraft(res.blueprint);
    setSelectedModuleId(res.blueprint.modules?.[0]?.id ?? null);
  }, [genFaction, genClass, genSeed, pushHistory]);

  const handleAddModule = useCallback(
    (kind: ShipModuleKind) => {
      pushHistory();
      const existing = draft.modules ?? [];
      const nextIdx = existing.filter((m) => m.kind === kind).length + 1;
      const mod = createShipModule(kind, nextIdx, {
        id: `mod_${kind}_${Date.now().toString(36)}_${nextIdx}`,
      });
      setDraft((prev) => ({
        ...prev,
        modules: [...(prev.modules ?? []), mod],
      }));
      setSelectedModuleId(mod.id);
    },
    [draft.modules, pushHistory],
  );

  const handleUpdateModule = useCallback((id: string, patch: Partial<ShipModule>) => {
    setDraft((prev) => ({
      ...prev,
      modules: (prev.modules ?? []).map((m) =>
        m.id === id ? clampModule({ ...m, ...patch }) : m,
      ),
    }));
  }, []);

  const handleDuplicateModule = useCallback(
    (id: string) => {
      const existing = draft.modules ?? [];
      const src = existing.find((m) => m.id === id);
      if (!src) return;
      pushHistory();
      const copy = clampModule({
        ...src,
        id: `mod_${src.kind}_${Date.now().toString(36)}_dup`,
        label: `${src.label} (bis)`,
        z: src.z - Math.max(0.8, src.sz * 0.6),
      });
      setDraft((prev) => ({
        ...prev,
        modules: [...(prev.modules ?? []), copy],
      }));
      setSelectedModuleId(copy.id);
    },
    [draft.modules, pushHistory],
  );

  const handleRemoveModule = useCallback(
    (id: string) => {
      pushHistory();
      setDraft((prev) => {
        const next = (prev.modules ?? []).filter((m) => m.id !== id);
        if (selectedModuleId === id) {
          setSelectedModuleId(next[0]?.id ?? null);
        }
        return { ...prev, modules: next };
      });
    },
    [pushHistory, selectedModuleId],
  );

  const handleClearModules = useCallback(() => {
    pushHistory();
    setDraft((prev) => ({ ...prev, modules: [] }));
    setSelectedModuleId(null);
  }, [pushHistory]);

  const handleClearAxis = useCallback(() => {
    pushHistory();
    setDraft((prev) => {
      const next = cloneBlueprint(prev);
      next.mode = 'custom';
      const G = getBlueprintGridSize(next);
      next[activeAxis] = new Array<boolean>(G * G).fill(false);
      return next;
    });
  }, [activeAxis, pushHistory]);

  const handleFillAxis = useCallback(() => {
    pushHistory();
    setDraft((prev) => {
      const next = cloneBlueprint(prev);
      next.mode = 'custom';
      const G = getBlueprintGridSize(next);
      next[activeAxis] = new Array<boolean>(G * G).fill(true);
      return next;
    });
  }, [activeAxis, pushHistory]);

  function selectModel(index: number) {
    pushHistory();
    if (!catalogName) customDraft.current = cloneBlueprint(draft);
    setDraft(productionShip(chassis,index));
    setSelectedModuleId(null);
  }

  function buildCustom() {
    pushHistory();
    const next = cloneBlueprint(customDraft.current ?? draft);
    next.presetName = 'Prototype';
    if (!customDraft.current) {
      // Start with a connected keel visible on every drawing plane.
      const n = getBlueprintGridSize(next);
      next.top = next.top.map((_,i) => Math.abs(i%n-(n-1)/2) < 1.5 && Math.abs(Math.floor(i/n)-(n-1)/2) < n*.32);
      next.side = next.side.map((_,i) => Math.abs(Math.floor(i/n)-(n-1)/2) < 1.5);
      next.front = next.side.slice();
      next.modules = [];
      next.finStyle = next.antennaStyle = next.armorGreebles = 0;
      next.thrusterDensity = 5;
    }
    setDraft(next);
    setSelectedModuleId(next.modules?.[0]?.id ?? null);
    setStudioTab('draw');
    setActiveAxis('top');
  }
  const handlePruneDetached = useCallback(() => {
    pushHistory();
    setDraft((prev) => pruneDetachedVoxels(prev));
  }, [pushHistory]);

  const updateField = useCallback(<K extends keyof CustomShipBlueprint>(key: K, value: CustomShipBlueprint[K]) => {
    setDraft((prev) => {
      const next: CustomShipBlueprint = { ...prev, mode: 'custom', [key]: value };
      if (key === 'scale') {
        const sc = Number(value);
        const targetG = gridSizeForScale(sc);
        const resized = resizeBlueprintGrid(next, targetG);
        if (!SHIP_CLASSES[chassis].isCarrier) resized.isCarrier = false;
        return resized;
      }
      return next;
    });
  }, [chassis]);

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
    const glCtx = renderer.getContext();
    let isSoftwareGl = false;
    try {
      const dbg = glCtx.getExtension('WEBGL_debug_renderer_info');
      const gpuName = dbg ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      isSoftwareGl = /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(gpuName);
    } catch {
      isSoftwareGl = false;
    }

    const dpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.75);
    renderer.setPixelRatio(dpr);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x060a12, 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    maxAnisoRef.current = isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x060a12, 0.00045);

    // Procedural RoomEnvironment studio reflection map (skipped on software WebGL to avoid UI freeze)
    let envTarget: THREE.WebGLRenderTarget | null = null;
    if (!isSoftwareGl) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      envTarget = pmrem.fromScene(roomEnv, 0.04);
      scene.environment = envTarget.texture;
      roomEnv.dispose();
      pmrem.dispose();
    }

    // Flat hangar deck assembly: planar reflection strictly on flat hangar floor + VSM shadow catcher + subtle grid
    const hangarDeck = new THREE.Group();
    hangarDeck.name = 'hangarDeck';
    hangarDeck.position.y = -4.6;
    scene.add(hangarDeck);

    const deckRadius = 22;
    const deckGeo = new THREE.CircleGeometry(deckRadius, 64);
    let reflector: Reflector | null = null;
    let fallbackDeckMat: THREE.MeshStandardMaterial | null = null;

    if (!isSoftwareGl) {
      const isCompact = window.innerWidth < 820 || 'ontouchstart' in window;
      const reflRes = isCompact ? 512 : 1024;
      const hangarReflectorShader = {
        name: 'HangarPlanarReflectorShader',
        uniforms: {
          color: { value: null },
          tDiffuse: { value: null },
          textureMatrix: { value: null },
        },
        vertexShader: /* glsl */ `
          uniform mat4 textureMatrix;
          varying vec4 vUv;
          varying vec2 vLocalPos;
          varying vec3 vWorldPos;
          void main() {
            vUv = textureMatrix * vec4(position, 1.0);
            vLocalPos = position.xy;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vWorldPos = wp.xyz;
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 color;
          uniform sampler2D tDiffuse;
          varying vec4 vUv;
          varying vec2 vLocalPos;
          varying vec3 vWorldPos;

          void main() {
            float r = length(vLocalPos);
            float radialFade = smoothstep(22.0, 9.5, r);

            // Slight satin-anodized 5-tap blur on the planar reflection
            float spread = 0.0032 * vUv.w;
            vec3 refl = texture2DProj(tDiffuse, vUv).rgb * 0.44;
            refl += texture2DProj(tDiffuse, vUv + vec4( spread,  0.0, 0.0, 0.0)).rgb * 0.14;
            refl += texture2DProj(tDiffuse, vUv + vec4(-spread,  0.0, 0.0, 0.0)).rgb * 0.14;
            refl += texture2DProj(tDiffuse, vUv + vec4( 0.0,  spread, 0.0, 0.0)).rgb * 0.14;
            refl += texture2DProj(tDiffuse, vUv + vec4( 0.0, -spread, 0.0, 0.0)).rgb * 0.14;

            // Physical grazing Fresnel on the flat upward hangar floor normal
            vec3 V = normalize(cameraPosition - vWorldPos);
            float ndv = clamp(V.y, 0.0, 1.0);
            float fresnel = mix(0.24, 0.72, pow(1.0 - ndv, 3.0));

            // Subtle aerospace landing-bay concentric markings on dark slate plating (linear space)
            float ring1 = smoothstep(0.16, 0.03, abs(r - 7.8));
            float ring2 = smoothstep(0.18, 0.03, abs(r - 14.2));
            float markings = (ring1 * 0.75 + ring2 * 0.45) * radialFade;

            vec3 bayVoid = vec3(0.0022, 0.0038, 0.0076);
            vec3 deckPlate = color * 0.11 + vec3(0.012, 0.022, 0.038) * radialFade;
            vec3 reflectedCol = refl * mix(vec3(0.42, 0.50, 0.62), vec3(0.86, 0.92, 1.0), fresnel) * fresnel;
            vec3 markingCol = vec3(0.06, 0.16, 0.28) * markings;

            vec3 col = mix(bayVoid, deckPlate + reflectedCol + markingCol, radialFade);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
      };

      reflector = new Reflector(deckGeo, {
        clipBias: 0.003,
        textureWidth: reflRes,
        textureHeight: reflRes,
        color: 0x3b4d66,
        multisample: 0,
        shader: hangarReflectorShader,
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.y = 0;
      hangarDeck.add(reflector);
    } else {
      fallbackDeckMat = new THREE.MeshStandardMaterial({
        color: 0x0b1220,
        roughness: 0.36,
        metalness: 0.72,
      });
      const fallbackDeck = new THREE.Mesh(deckGeo, fallbackDeckMat);
      fallbackDeck.rotation.x = -Math.PI / 2;
      fallbackDeck.receiveShadow = !isSoftwareGl;
      hangarDeck.add(fallbackDeck);
    }

    // Soft VSM shadow catcher layered directly on top of the flat reflective hangar floor
    const shadowCatcherGeo = new THREE.CircleGeometry(deckRadius - 0.2, 64);
    const shadowCatcherMat = new THREE.ShadowMaterial({
      color: 0x02050c,
      opacity: 0.56,
      transparent: true,
      depthWrite: false,
    });
    const shadowCatcher = new THREE.Mesh(shadowCatcherGeo, shadowCatcherMat);
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = 0.014;
    shadowCatcher.receiveShadow = !isSoftwareGl;
    shadowCatcher.castShadow = false;
    shadowCatcher.visible = !isSoftwareGl;
    hangarDeck.add(shadowCatcher);

    // Subtle semi-transparent hangar deck scale grid
    const grid = new THREE.GridHelper(36, 18, 0x22416b, 0x0f1a2d);
    grid.position.y = 0.024;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.34;
      gm.depthWrite = false;
    }
    hangarDeck.add(grid);

    // Balanced 4-point warm/cool aerospace lighting rig including VSM key shadow + underside hangar deck bounce
    const key = new THREE.DirectionalLight(0xfff3de, 2.35);
    key.name = 'hangarKeyLight';
    key.position.set(16, 20, -14);
    key.castShadow = !isSoftwareGl;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
    key.shadow.radius = 4;
    key.shadow.blurSamples = 12;
    key.shadow.camera.left = -16;
    key.shadow.camera.right = 16;
    key.shadow.camera.top = 16;
    key.shadow.camera.bottom = -16;
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 90;
    key.shadow.camera.updateProjectionMatrix();
    scene.add(key);
    scene.add(key.target);

    const fill = new THREE.HemisphereLight(0x7dd3fc, 0x223859, 1.05);
    scene.add(fill);

    const rim = new THREE.DirectionalLight(0x38bdf8, 1.45);
    rim.position.set(-16, 9, 18);
    scene.add(rim);

    const underFill = new THREE.DirectionalLight(0x6fb1ff, 0.88);
    underFill.position.set(-10, -20, 12);
    scene.add(underFill);

    const holder = new THREE.Group();
    scene.add(holder);
    shipHolderRef.current = holder;

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.4, 26000);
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
    let timerId = 0;
    let disposed = false;
    const t0 = performance.now();
    const zeroRcs = { forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 };

    const tick = (now: number) => {
      if (disposed) return;
      const elapsed = (now - t0) * 0.001;
      const orb = orbitRef.current;
      if (!orb.dragging) {
        orb.yaw += isSoftwareGl ? 0.02 : 0.0038;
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

      if (disposed) return;
      if (isSoftwareGl) {
        timerId = window.setTimeout(() => tick(performance.now()), 180);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };
    if (isSoftwareGl) {
      timerId = window.setTimeout(() => tick(performance.now()), 60);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      ro.disconnect();
      renderer?.domElement.removeEventListener('webglcontextlost', onLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onRestored);
      if (modulesGroupRef.current) {
        modulesGroupRef.current.traverse((child) => {
          const mesh = child as THREE.Mesh | THREE.LineSegments;
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        });
        modulesGroupRef.current = null;
      }
      activeAssemblyRef.current?.dispose();
      activeAssemblyRef.current = null;
      shipHolderRef.current = null;
      texturesRef.current?.dispose();
      texturesRef.current = null;
      reflector?.dispose();
      deckGeo.dispose();
      fallbackDeckMat?.dispose();
      shadowCatcherGeo.dispose();
      shadowCatcherMat.dispose();
      grid.geometry.dispose();
      for (const gm of gridMats) gm.dispose();
      envTarget?.dispose();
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
        const asm = buildCustomSpacecraft(draft, 3572294, tex.thrusterPlume,
          maxAnisoRef.current, tex.nozzleGlow, false, false);
        holder.add(asm.group);
        activeAssemblyRef.current = asm;
        setHardware({draft,blasterCount:asm.weaponHardpoints?.length ?? 0,turretCount:asm.turretGroups?.length ?? 0});
        const m = computeShipMetrics(draft);
        const diag = Math.hypot(m.widthMeters, m.heightMeters, m.lengthMeters);
        orbitRef.current.dist = Math.max(10, Math.min(12000, Math.max(15.5, diag * 1.48)));
        const deckObj = holder.parent?.getObjectByName('hangarDeck');
        if (deckObj) {
          const gScale = Math.max(1, Math.min(28, diag / 14));
          deckObj.scale.set(gScale, 1, gScale);
          deckObj.position.y = -Math.max(4.6, m.heightMeters * 0.62);
        }
        const keyLight = holder.parent?.getObjectByName('hangarKeyLight') as THREE.DirectionalLight | undefined;
        if (keyLight) {
          const shadowExtent = Math.max(12, diag * 0.85);
          keyLight.position.set(shadowExtent * 0.95, shadowExtent * 1.25, -shadowExtent * 0.85);
          keyLight.shadow.camera.left = -shadowExtent;
          keyLight.shadow.camera.right = shadowExtent;
          keyLight.shadow.camera.top = shadowExtent;
          keyLight.shadow.camera.bottom = -shadowExtent;
          keyLight.shadow.camera.near = Math.max(0.5, shadowExtent * 0.12);
          keyLight.shadow.camera.far = Math.max(85, shadowExtent * 4.5);
          keyLight.shadow.camera.updateProjectionMatrix();
        }
      } catch {
        // ignore transient preview build error
      }
    }, 36);

    return () => window.clearTimeout(timer);
  }, [open, draft]);

  // Render live 3D structural module overlays attached to the ship preview group
  useEffect(() => {
    if (!open) return;
    const disposeGroup = (grp: THREE.Group) => {
      grp.traverse((child) => {
        const mesh = child as THREE.Mesh | THREE.LineSegments;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    };

    const timer = window.setTimeout(() => {
      const holder = shipHolderRef.current;
      if (!holder) return;

      if (modulesGroupRef.current) {
        if (modulesGroupRef.current.parent) {
          modulesGroupRef.current.parent.remove(modulesGroupRef.current);
        }
        disposeGroup(modulesGroupRef.current);
        modulesGroupRef.current = null;
      }

      const modules = draft.modules ?? [];
      if (modules.length === 0) return;

      const group = new THREE.Group();
      group.name = 'editableModulesPreview';
      const mod = modules.find(m => m.id === selectedModuleId);
      if (!mod) return;
      const geo = new THREE.BoxGeometry(mod.sx, mod.sy, mod.sz);
      const positions = mod.mirrorX && Math.abs(mod.x) > .05 ? [mod.x,-mod.x] : [mod.x];
      for (const x of positions) {
        const line = new THREE.LineSegments(new THREE.EdgesGeometry(geo),
          new THREE.LineBasicMaterial({ color:0x7dd3fc, transparent:true, opacity:.92 }));
        line.position.set(x,mod.y,mod.z);
        line.scale.setScalar(1.035);
        group.add(line);
      }
      geo.dispose();
      holder.add(group);
      modulesGroupRef.current = group;
    }, 24);

    return () => {
      window.clearTimeout(timer);
    };
  }, [open, draft.modules, selectedModuleId]);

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
    const step = delta * Math.max(1, orbitRef.current.dist / 22);
    orbitRef.current.dist = Math.max(8, Math.min(16000, orbitRef.current.dist + step));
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

  const blocked = !fitsHull(chassis, draft);
  const canApply = connectivity.isValid && !blocked;
  const speedMs = Math.round(260 * metrics.topSpeedMult);
  const turnDegS = Math.round(54 * metrics.maneuverMult);
  const hullHp = Math.round(140 * metrics.hullArmorMult);
  const shieldHp = Math.round(120 * metrics.shieldCapacityMult);

  const connectivityBanner = blocked ? (
    <div role="alert" className="text-xs text-amber-200 px-2 py-1">
      {SHIP_CLASSES[chassis].label} · Max ×{hullLimit(chassis)}. {draft.isCarrier && !SHIP_CLASSES[chassis].isCarrier ? 'Hangar embarqué incompatible.' : ''} Autre châssis disponible au chantier.
    </div>
  ) : !connectivity.isValid ? (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-[3px] border border-rose-400/60 bg-rose-950/55 px-2.5 py-1.5 text-[11px] text-rose-100">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-300" aria-hidden="true" />
        {connectivity.hasEmptyHull
          ? 'Coque vide : dessinez au moins un bloc connecté.'
          : `${connectivity.detachedVoxelCount} bloc${connectivity.detachedVoxelCount > 1 ? 's' : ''} détaché${connectivity.detachedVoxelCount > 1 ? 's' : ''} (${connectivity.componentCount} morceaux) — application bloquée.`}
      </span>
      {!connectivity.hasEmptyHull && (
        <button
          type="button"
          {...tapProps(handlePruneDetached)}
          className="touch-manipulation rounded-[2px] border border-rose-300/70 bg-rose-500/25 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-rose-500/40"
        >
          Retirer les blocs flottants
        </button>
      )}
    </div>
  ) : null;

  const liveStatsBar = (
    <div className="holo-card shrink-0 rounded-[3px] px-2.5 py-2">
      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-4">
        <div>
          <div className="flex items-center justify-between text-[9.5px] text-sky-200/60">
            <span>Masse</span>
            <span className="font-telemetry text-[10.5px] font-semibold text-sky-50">{metrics.massTons} t</span>
          </div>
          <div className="mt-0.5 h-1 w-full bg-sky-950/80">
            <div className="h-full bg-slate-300/85" style={{ width: `${Math.min(100, Math.round((metrics.massTons / 320) * 100))}%` }} />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[9.5px] text-sky-200/60">
            <span>Vitesse</span>
            <span className="font-telemetry text-[10.5px] font-semibold text-sky-300">{speedMs} m/s</span>
          </div>
          <div className="mt-0.5 h-1 w-full bg-sky-950/80">
            <div className="h-full bg-sky-400" style={{ width: `${Math.min(100, Math.round((metrics.topSpeedMult / 1.38) * 100))}%` }} />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[9.5px] text-sky-200/60">
            <span>Maniabilité</span>
            <span className="font-telemetry text-[10.5px] font-semibold text-emerald-300">{turnDegS}°/s</span>
          </div>
          <div className="mt-0.5 h-1 w-full bg-sky-950/80">
            <div className="h-full bg-emerald-400" style={{ width: `${Math.min(100, Math.round((metrics.maneuverMult / 1.44) * 100))}%` }} />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between text-[9.5px] text-sky-200/60">
            <span>Coque / Bouc.</span>
            <span className="font-telemetry text-[10.5px] font-semibold text-amber-200">{hullHp}/{shieldHp}</span>
          </div>
          <div className="mt-0.5 h-1 w-full bg-sky-950/80">
            <div className="h-full bg-amber-400" style={{ width: `${Math.min(100, Math.round((metrics.hullArmorMult / 2.1) * 100))}%` }} />
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-sky-300/12 pt-1.5 text-[10px]">
        <span className="inline-flex items-center gap-1.5 font-telemetry text-amber-300">
          <Crosshair className="h-3 w-3" aria-hidden="true" />
          Blasters {metrics.blasterCount}/{MAX_SHIP_BLASTERS}
          {metrics.blasterCapped && <span className="text-[9px] text-rose-300">(limite max)</span>}
          <span className="text-sky-200/50">·</span>
          <span className="text-sky-200">Missiles {metrics.missileSlots}/{MAX_SHIP_MISSILES}</span>
          <span className="text-sky-200/50">·</span>
          <span className="text-sky-300">~{metrics.dpsEstimate} DPS</span>
        </span>
        <span className={`font-telemetry ${connectivity.isValid ? 'text-emerald-300' : 'text-rose-300'}`}>
          {connectivity.isValid ? 'Coque solidaire' : `${connectivity.detachedVoxelCount} détaché(s)`}
        </span>
      </div>
    </div>
  );

  // Pinned Draw / Erase toolbar rendered outside scrolling so tools stay permanently visible
  const pinnedDrawToolbar = (
    <div className="shrink-0 space-y-1.5 border-b border-sky-300/14 bg-[#050C1A] px-3.5 py-2 sm:px-5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setBrushMode('draw')}
          className={`flex min-h-[34px] items-center gap-1.5 rounded-[2px] border px-3 text-xs font-semibold transition-colors ${
            brushMode === 'draw'
              ? 'border-sky-300/80 bg-sky-400/22 text-white shadow-[inset_0_0_12px_rgba(56,189,248,0.22)]'
              : 'holo-card text-sky-200/75 hover:text-white'
          }`}
        >
          <Paintbrush className="h-3.5 w-3.5" />
          Dessiner
        </button>
        <button
          type="button"
          onClick={() => setBrushMode('erase')}
          className={`flex min-h-[34px] items-center gap-1.5 rounded-[2px] border px-3 text-xs font-semibold transition-colors ${
            brushMode === 'erase'
              ? 'border-rose-400/80 bg-rose-500/24 text-white shadow-[inset_0_0_12px_rgba(244,63,94,0.22)]'
              : 'holo-card text-sky-200/75 hover:text-white'
          }`}
        >
          <Eraser className="h-3.5 w-3.5" />
          Gomme
        </button>

        <div className="flex items-center rounded-[2px] border border-sky-300/18 bg-sky-950/35 p-0.5">
          {([1, 2, 3] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => setBrushSize(sz)}
              className={`min-h-[28px] rounded-[1px] px-2 text-[11px] font-medium transition-colors ${
                brushSize === sz ? 'bg-sky-400/22 text-sky-50' : 'text-sky-200/55 hover:text-sky-100'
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
          className={`min-h-[34px] rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
            mirrorX ? 'border-sky-300/55 bg-sky-400/14 text-sky-100' : 'holo-card text-sky-200/55 hover:text-sky-100'
          }`}
        >
          Sym. {mirrorX ? 'ON' : 'OFF'}
        </button>
        <button
          type="button"
          onClick={() => setSingleViewDesktop((v) => !v)}
          className={`hidden min-h-[34px] items-center gap-1 rounded-[2px] border px-2 text-[11px] font-medium transition-colors xl:flex ${
            singleViewDesktop
              ? 'border-sky-300/65 bg-sky-400/18 text-sky-50'
              : 'holo-card text-sky-200/75 hover:text-white'
          }`}
          title="Basculer entre 1 grande grille et les 3 vues côte à côte"
        >
          <Maximize2 className="h-3 w-3" />
          {singleViewDesktop ? '3 vues' : 'Agrandir'}
        </button>
        <button
          type="button"
          onClick={handleUndo}
          disabled={historyState.past.length === 0}
          className="holo-card flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] text-sky-200/80 hover:text-white disabled:opacity-35"
          aria-label="Annuler"
          title="Annuler (Ctrl+Z)"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleRedo}
          disabled={historyState.future.length === 0}
          className="holo-card flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] text-sky-200/80 hover:text-white disabled:opacity-35"
          aria-label="Refaire"
          title="Refaire (Ctrl+Y)"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleFillAxis}
          className="holo-card flex min-h-[34px] items-center gap-1 rounded-[2px] px-2 text-[10.5px] font-medium text-sky-200/70 hover:border-sky-300/50 hover:text-white"
          title="Remplir cette vue en bloc complet"
        >
          <Square className="h-3 w-3" />
          Cube
        </button>
        <button
          type="button"
          onClick={handleClearAxis}
          className="holo-card flex min-h-[34px] min-w-[34px] items-center justify-center rounded-[2px] text-sky-200/80 hover:border-rose-400/45 hover:text-rose-300"
          aria-label="Effacer cette vue"
          title="Effacer la vue active"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
      {connectivityBanner}
    </div>
  );

  const drawPanel = (
    <div className={isMobileLandscape ? 'space-y-2' : 'space-y-2.5'}>
      {liveStatsBar}

      {/* Prominent Global Scale & Dynamic Blaster Count Bar */}
      <div className="holo-card rounded-[3px] px-3 py-2">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <span className="font-medium text-sky-50">
            Échelle ·{' '}
            <span className="font-telemetry text-sky-300">
              {metrics.widthMeters.toFixed(0)}×{metrics.heightMeters.toFixed(0)}×{metrics.lengthMeters.toFixed(0)} m
            </span>
          </span>
          <span className="inline-flex items-center gap-1 font-telemetry text-[11px] font-semibold text-amber-300">
            <Crosshair className="h-3 w-3" aria-hidden="true" />
            {metrics.blasterCount} canons{metrics.turretCount > 0 ? ` · ${metrics.turretCount} tour.` : ''} · {draft.scale.toFixed(draft.scale >= 3 ? 0 : 2)}×
          </span>
        </div>
        <input
          type="range"
          min={SHIP_SCALE_MIN}
          max={hullLimit(chassis)}
          step={draft.scale >= 3 ? 0.5 : SHIP_SCALE_STEP}
          value={draft.scale}
          onChange={(e) => updateField('scale', Number(e.target.value))}
          className="astraea-slider w-full"
          aria-label="Échelle globale du vaisseau"
        />
        <div className="mt-1 flex items-center justify-between text-[9.5px] text-sky-200/55">
          <span>0,5× Chasseur</span>
          <span>Grille {activeGridSize}×{activeGridSize}{metrics.isCarrier ? ` · ${metrics.fighterBayCapacity} chasseurs` : ''}</span>
          <span>25× Titan</span>
        </div>
      </div>

      {/* Axis selector (focused single large 24×24 canvas on mobile/tablet OR zoomed desktop) */}
      <div className={`grid grid-cols-3 border-b border-sky-300/14 ${singleViewDesktop ? '' : 'xl:hidden'}`}>
        {(['top', 'side', 'front'] as ShipViewAxis[]).map((ax) => {
          const hasDetached = detachedByAxis[ax].some(Boolean);
          return (
            <button
              key={ax}
              type="button"
              onClick={() => setActiveAxis(ax)}
              className={`min-h-[34px] text-xs font-medium transition-colors ${
                activeAxis === ax
                  ? 'bg-sky-400/12 text-sky-50 shadow-[inset_0_-2px_0_rgba(125,211,252,0.9)]'
                  : 'text-sky-200/55 hover:text-sky-100'
              }`}
            >
              {ax === 'top' ? 'Dessus' : ax === 'side' ? 'Côté' : 'Face'}
              {hasDetached ? ' !' : ''}
            </button>
          );
        })}
      </div>

      <div className={singleViewDesktop ? 'block' : 'xl:hidden'}>
        <SilhouetteCanvas
          axis={activeAxis}
          grid={draft[activeAxis]}
          rowGuide={guides[activeAxis].row}
          colGuide={guides[activeAxis].col}
          detachedMask={detachedByAxis[activeAxis]}
          brushMode={brushMode}
          brushSize={brushSize}
          mirrorX={mirrorX}
          fillColor={draft.primaryColor}
          compact={isMobileLandscape}
          enlarged={singleViewDesktop}
          onStrokeStart={pushHistory}
          onPaintLine={handlePaintLine}
        />
      </div>

      <div className={singleViewDesktop ? 'hidden' : 'hidden gap-3 xl:grid xl:grid-cols-3'}>
        {(['top', 'side', 'front'] as ShipViewAxis[]).map((ax) => (
          <div key={ax} onPointerDown={() => setActiveAxis(ax)}>
            <SilhouetteCanvas
              axis={ax}
              grid={draft[ax]}
              rowGuide={guides[ax].row}
              colGuide={guides[ax].col}
              detachedMask={detachedByAxis[ax]}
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

  const bpStyles = getBlueprintStyles(draft.detailSeed);

  const detailsPanel = (
    <div className="space-y-2.5">
      {/* Procedural Seed + Quick Density Presets */}
      <div className="holo-card rounded-[3px] border-sky-300/25 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-sky-50">Graine procédurale</div>
            <div className="text-[10.5px] text-sky-200/55">
              Varie pièces, nacelles, tuyaux, tourelles &amp; livrée
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="flex items-center rounded-[2px] border border-sky-300/22 bg-sky-950/50 px-2">
              <span className="font-telemetry text-[11px] text-sky-200/45">#</span>
              <input
                type="text"
                inputMode="numeric"
                value={String(draft.detailSeed)}
                onChange={(e) => handleSeedInput(e.target.value)}
                maxLength={5}
                aria-label="Numéro de graine procédurale"
                className="w-14 bg-transparent py-1.5 text-right font-telemetry text-xs tabular-nums text-sky-300 outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleRollSeed}
              className="flex min-h-[34px] items-center gap-1.5 rounded-[2px] border border-sky-300/55 bg-sky-400/16 px-2.5 text-[11px] font-medium text-sky-100 transition-colors hover:bg-sky-400/26"
              title="Nouvelle graine déterministe"
            >
              <Dices className="h-3.5 w-3.5 text-sky-300" />
              Aléatoire
            </button>
          </div>
        </div>

        <div className="mt-2 grid grid-cols-4 gap-1.5">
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
              className={`min-h-[32px] rounded-[2px] border text-[10.5px] font-medium transition-colors ${
                p.level === 15
                  ? 'border-amber-300/45 bg-amber-400/12 text-amber-200 hover:bg-amber-400/22'
                  : 'border-sky-300/16 bg-sky-950/35 text-sky-100/80 hover:border-sky-300/45 hover:text-white'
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
        hint="Plaques, conduits arrière, réservoirs cryo et treillis"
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

      {/* Global scale 0.5× – 25× + Carrier Bay Toggle */}
      <div className="holo-card rounded-[3px] p-3">
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-medium text-sky-50">Taille du vaisseau (grille {activeGridSize}×{activeGridSize})</span>
          <span className="font-telemetry tabular-nums text-sky-300">{draft.scale.toFixed(draft.scale >= 3 ? 0 : 2)}×</span>
        </div>
        <input
          type="range"
          min={SHIP_SCALE_MIN}
          max={hullLimit(chassis)}
          step={draft.scale >= 3 ? 0.5 : SHIP_SCALE_STEP}
          value={draft.scale}
          onChange={(e) => updateField('scale', Number(e.target.value))}
          className="astraea-slider w-full"
        />
        <div className="mt-1.5 flex justify-between text-[10.5px] text-sky-200/55">
          <span>0,5× Chasseur</span>
          <span>8× Croiseur</span>
          <span>25× Porte-vaisseaux</span>
        </div>
        <button
          type="button"
          disabled={!SHIP_CLASSES[chassis].isCarrier}
          onClick={() => updateField('isCarrier', !metrics.isCarrier)}
          className={`mt-2 flex w-full items-center justify-between rounded-[2px] border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
            metrics.isCarrier
              ? 'border-amber-300/75 bg-amber-400/18 text-amber-50'
              : 'border-sky-300/22 bg-sky-950/35 text-sky-200/75 hover:border-sky-300/45'
          }`}
        >
          <span>Mode Porte-Vaisseaux (baie de chasseurs)</span>
          <span className="font-telemetry text-[10px]">
            {metrics.isCarrier ? `${metrics.fighterBayCapacity} chasseurs` : 'Inactif'}
          </span>
        </button>
      </div>

      {/* 8 Cockpit Styles */}
      <OptionRow
        label="Style de Cockpit (8 modèles)"
        options={COCKPIT_LABELS}
        value={draft.cockpitStyle}
        onChange={(v) => updateField('cockpitStyle', v)}
      />

      {/* Explicit Engine, Weapon & Detail Style Selectors */}
      <OptionRow
        label="Style de réacteurs"
        options={ENGINE_STYLE_LABELS}
        value={bpStyles.engineStyle}
        onChange={(v) => updateField('detailSeed', withBlueprintStyle(draft.detailSeed, 'engineStyle', v))}
      />
      <OptionRow
        label="Style d'armes"
        options={WEAPON_STYLE_LABELS}
        value={bpStyles.weaponStyle}
        onChange={(v) => updateField('detailSeed', withBlueprintStyle(draft.detailSeed, 'weaponStyle', v))}
      />
      <OptionRow
        label="Style de détails"
        options={DETAIL_STYLE_LABELS}
        value={bpStyles.detailStyle}
        onChange={(v) => updateField('detailSeed', withBlueprintStyle(draft.detailSeed, 'detailStyle', v))}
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
        <div className="mb-1.5 text-[11px] font-medium text-slate-300">
          Plasma réacteurs
        </div>
        <div className="grid grid-cols-8 gap-1.5">
          {THRUSTER_TINTS.map((hex, i) => (
            <button
              key={hex}
              type="button"
              onClick={() => updateField('thrusterTintIndex', i)}
              className={`h-7 rounded-md border transition ${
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

  // Dedicated 2-column landscape drawing bench: 24x24 grid fills 100% of vertical height on left,
  // compact tools & scale slider sit side-by-side on right so NOTHING is hidden below the fold!
  const landscapeDrawBench = (
    <div className="flex h-full min-h-0 flex-row gap-2.5 p-2">
      {/* Left sub-column: Axis tabs + Full-height 24x24 Drawing Grid (always 100% visible!) */}
      <div className="flex h-full min-h-0 w-[54%] max-w-[290px] shrink-0 flex-col">
        <div className="mb-1 grid shrink-0 grid-cols-3 rounded-[2px] border border-sky-300/18 bg-sky-950/40 p-0.5">
          {(['top', 'side', 'front'] as ShipViewAxis[]).map((ax) => (
            <button
              key={ax}
              type="button"
              onClick={() => setActiveAxis(ax)}
              className={`min-h-[26px] rounded-[1px] text-[10.5px] font-medium transition-colors ${
                activeAxis === ax
                  ? 'bg-sky-400/22 text-sky-50'
                  : 'text-sky-200/60 hover:text-sky-100'
              }`}
            >
              {ax === 'top' ? 'Dessus' : ax === 'side' ? 'Côté' : 'Face'}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1">
          <SilhouetteCanvas
            axis={activeAxis}
            grid={draft[activeAxis]}
            rowGuide={guides[activeAxis].row}
            colGuide={guides[activeAxis].col}
            detachedMask={detachedByAxis[activeAxis]}
            brushMode={brushMode}
            brushSize={brushSize}
            mirrorX={mirrorX}
            fillColor={draft.primaryColor}
            landscapeFit
            onStrokeStart={pushHistory}
            onPaintLine={handlePaintLine}
          />
        </div>
      </div>

      {/* Right sub-column: Compact drawing tools + Scale & Blaster count */}
      <div className="astraea-scroll flex h-full min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        {/* Draw / Erase */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setBrushMode('draw')}
            className={`flex min-h-[32px] items-center justify-center gap-1 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
              brushMode === 'draw'
                ? 'border-sky-300/70 bg-sky-400/18 text-sky-50'
                : 'holo-card text-sky-200/75 hover:text-white'
            }`}
          >
            <Paintbrush className="h-3.5 w-3.5 shrink-0" />
            Dessin
          </button>
          <button
            type="button"
            onClick={() => setBrushMode('erase')}
            className={`flex min-h-[32px] items-center justify-center gap-1 rounded-[2px] border px-2 text-[11px] font-medium transition-colors ${
              brushMode === 'erase'
                ? 'border-rose-400/70 bg-rose-500/20 text-rose-100'
                : 'holo-card text-sky-200/75 hover:text-white'
            }`}
          >
            <Eraser className="h-3.5 w-3.5 shrink-0" />
            Gomme
          </button>
        </div>

        {/* Brush size 1 / 2 / 3 px */}
        <div className="grid grid-cols-3 gap-1 rounded-[2px] border border-sky-300/18 bg-sky-950/35 p-0.5">
          {([1, 2, 3] as const).map((sz) => (
            <button
              key={sz}
              type="button"
              onClick={() => setBrushSize(sz)}
              className={`min-h-[26px] rounded-[1px] text-[10.5px] font-medium transition-colors ${
                brushSize === sz
                  ? 'bg-sky-400/22 text-sky-50'
                  : 'text-sky-200/60 hover:text-sky-100'
              }`}
            >
              {sz}px
            </button>
          ))}
        </div>

        {/* Mirror / Fill 100% / Undo / Clear */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setMirrorX((v) => !v)}
            className={`min-h-[30px] rounded-[2px] border px-2 text-[10.5px] font-medium transition-colors ${
              mirrorX
                ? 'border-sky-300/60 bg-sky-400/15 text-sky-100'
                : 'holo-card text-sky-200/60 hover:text-sky-100'
            }`}
          >
            Sym. {mirrorX ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={handleFillAxis}
            className="holo-card flex min-h-[30px] items-center justify-center gap-1 rounded-[2px] px-2 text-[10.5px] font-medium text-sky-200/85 hover:border-sky-300/50 hover:text-white"
            title="Remplir cette vue à 100 % (cube)"
          >
            <Square className="h-3 w-3 shrink-0" />
            100%
          </button>
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyState.past.length === 0}
            className="holo-card flex min-h-[30px] items-center justify-center gap-1 rounded-[2px] px-2 text-[10.5px] text-sky-200/85 hover:text-white disabled:opacity-35"
          >
            <RotateCcw className="h-3 w-3 shrink-0" />
            Annuler
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyState.future.length === 0}
            className="holo-card flex min-h-[30px] items-center justify-center gap-1 rounded-[2px] px-2 text-[10.5px] text-sky-200/85 hover:text-white disabled:opacity-35"
          >
            <RotateCw className="h-3 w-3 shrink-0" />
            Refaire
          </button>
          <button
            type="button"
            onClick={handleClearAxis}
            className="holo-card flex min-h-[30px] items-center justify-center gap-1 rounded-[2px] px-2 text-[10.5px] text-sky-200/85 hover:border-rose-400/50 hover:text-rose-300"
          >
            <Trash2 className="h-3 w-3 shrink-0" />
            Vider
          </button>
        </div>

        {/* Scale 0.5×–25× & Compact Live Physics/Weapons Summary */}
        <div className="holo-card rounded-[3px] px-2.5 py-2">
          <div className="mb-1 flex items-center justify-between text-[10px]">
            <span className="font-medium text-sky-100">Échelle {draft.scale.toFixed(draft.scale >= 3 ? 0 : 2)}× · {activeGridSize}²</span>
            <span className="inline-flex items-center gap-1 font-telemetry font-semibold text-amber-300">
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              {metrics.blasterCount}/{MAX_SHIP_BLASTERS}
            </span>
          </div>
          <input
            type="range"
            min={SHIP_SCALE_MIN}
            max={hullLimit(chassis)}
            step={draft.scale >= 3 ? 0.5 : SHIP_SCALE_STEP}
            value={draft.scale}
            onChange={(e) => updateField('scale', Number(e.target.value))}
            className="astraea-slider w-full"
            aria-label="Échelle globale du vaisseau"
          />
          <div className="mt-1 grid grid-cols-3 gap-1 font-telemetry text-[9px] text-sky-200/80">
            <span>{metrics.massTons >= 1000 ? `${(metrics.massTons / 1000).toFixed(1)} kt` : `${metrics.massTons} t`}</span>
            <span className="text-sky-300">{speedMs} m/s</span>
            <span className="text-emerald-300">{turnDegS}°/s</span>
          </div>
        </div>
        {connectivityBanner}
      </div>
    </div>
  );

  return (
    <div
      className="pointer-events-auto absolute inset-0 z-50 flex flex-col bg-[#030710] text-sky-50 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Hangar de personnalisation 3D"
      style={{
        paddingLeft: 'var(--safe-left)',
        paddingRight: 'var(--safe-right)',
        paddingTop: isMobileLandscape ? 'var(--safe-top)' : undefined,
      }}
    >
      {/* Top Header (in mobile landscape, integrates Tabs + Apply directly in one compact bar so workspace gets full height!) */}
      {isMobileLandscape ? (
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 bg-[#050C1A] px-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="font-display text-xs font-semibold tracking-[0.1em] text-sky-50 whitespace-nowrap">
              Hangar 3D
            </h2>
            {hasUnsavedChanges && (
              <span className="font-telemetry text-[10px] text-amber-300 whitespace-nowrap">
                · Modifié
              </span>
            )}
            <span className="hidden font-telemetry text-[10px] tabular-nums text-sky-300 sm:inline whitespace-nowrap">
              {metrics.blasterCount} blasters · {draft.scale.toFixed(2)}×
            </span>
          </div>

          {/* Inline Tabs right in header */}
          <div className="flex items-center gap-1 rounded-[2px] border border-sky-300/18 bg-sky-950/40 p-0.5">
            <button
              type="button"
              {...tapProps(() => setStudioTab('draw'))}
              className={`flex h-8 touch-manipulation items-center gap-1 rounded-[1px] px-2.5 text-[11px] font-medium transition-colors ${
                studioTab === 'draw' ? 'bg-sky-400/22 text-sky-50' : 'text-sky-200/65 hover:text-sky-100'
              }`}
            >
              <Layers className="h-3 w-3" />
              Forme
            </button>
            <button
              type="button"
              {...tapProps(() => setStudioTab('details'))}
              className={`flex h-8 touch-manipulation items-center gap-1 rounded-[1px] px-2.5 text-[11px] font-medium transition-colors ${
                studioTab === 'details' ? 'bg-sky-400/22 text-sky-50' : 'text-sky-200/65 hover:text-sky-100'
              }`}
            >
              <Sliders className="h-3 w-3" />
              Détails
            </button>
            <button
              type="button"
              {...tapProps(() => setStudioTab('textures'))}
              className={`flex h-8 touch-manipulation items-center gap-1 rounded-[1px] px-2.5 text-[11px] font-medium transition-colors ${
                studioTab === 'textures' ? 'bg-sky-400/22 text-sky-50' : 'text-sky-200/65 hover:text-sky-100'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Textures
            </button>
            <button
              type="button"
              {...tapProps(() => setStudioTab('modules'))}
              className={`flex h-8 touch-manipulation items-center gap-1 rounded-[1px] px-2.5 text-[11px] font-medium transition-colors ${
                studioTab === 'modules' ? 'bg-sky-400/22 text-sky-50' : 'text-sky-200/65 hover:text-sky-100'
              }`}
            >
              <Wrench className="h-3 w-3" />
              Modules
            </button>
          </div>

          {/* Inline Apply & Close */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              {...tapProps(handleApplyNow)}
              disabled={!canApply}
              className="flex h-8 min-w-[84px] touch-manipulation items-center justify-center gap-1 rounded-[2px] border border-sky-300/75 bg-sky-400/22 px-3 text-[11.5px] font-semibold text-sky-50 hover:bg-sky-400/32 disabled:cursor-not-allowed disabled:border-rose-400/50 disabled:bg-rose-950/50 disabled:text-rose-200/80"
            >
              <Check className="h-3.5 w-3.5 text-sky-200" />
              {canApply ? 'Appliquer' : blocked ? 'Châssis' : 'Détaché'}
            </button>
            <button
              type="button"
              {...tapProps(requestClose)}
              className="flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] border border-sky-300/25 text-sky-200/85 hover:border-sky-300/55 hover:text-white"
              aria-label="Fermer le hangar"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      ) : (
        <div
          className="flex shrink-0 items-center justify-between bg-[#050C1A] px-3.5 py-2.5 sm:px-5"
          style={{ paddingTop: 'max(0.625rem, var(--safe-top))' }}
        >
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="font-display text-xs font-semibold tracking-[0.1em] text-sky-50 sm:text-base">
              Hangar 3D · Cube {activeGridSize}×{activeGridSize}
            </h2>
            {hasUnsavedChanges && (
              <span className="font-telemetry text-[10px] text-amber-300 sm:text-[11px]">
                Modifié
              </span>
            )}
            <span className="font-telemetry text-[10px] tabular-nums text-sky-300 sm:text-[11px]">
              {`${metrics.widthMeters.toFixed(1)}×${metrics.heightMeters.toFixed(1)}×${metrics.lengthMeters.toFixed(1)}m · ${metrics.blasterCount} blasters`}
            </span>
          </div>

          <button
            type="button"
            {...tapProps(requestClose)}
            className="flex h-9 w-9 shrink-0 touch-manipulation items-center justify-center rounded-[2px] border border-sky-300/20 text-sky-200/80 transition-colors hover:border-sky-300/50 hover:bg-sky-400/12 hover:text-white"
            aria-label="Fermer le hangar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="holo-hairline shrink-0" />

      {/* Main Responsive Split Layout (True 2-col landscape bench / stacked portrait / desktop split) */}
      <div
        className={`flex min-h-0 flex-1 ${
          isMobileLandscape ? 'flex-row' : 'flex-col lg:flex-row'
        }`}
      >
        {/* Left/Top: Live 3D Turntable Preview + Dedicated Non-Overlapping Preset Bar */}
        <div
          className={`flex shrink-0 flex-col bg-[#050912] ${
            isMobileLandscape
              ? 'h-full w-[38%] border-r border-sky-300/16'
              : isMobilePortrait
                ? 'h-[28%] min-h-[172px] w-full border-b border-sky-300/14'
                : 'h-[35%] min-h-[216px] w-full border-b border-sky-300/14 lg:h-full lg:w-[40%] lg:border-b-0 lg:border-r'
          }`}
        >
          <div className="relative min-h-0 flex-1">
            <div
              ref={previewMountRef}
              onPointerDown={handleOrbitDown}
              onPointerMove={handleOrbitMove}
              onPointerUp={handleOrbitUp}
              onPointerCancel={handleOrbitUp}
              className="h-full w-full cursor-grab touch-none active:cursor-grabbing"
            />

            {previewLost && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#050912]/90 text-xs text-sky-200/75">
                Aperçu 3D indisponible — l&apos;édition reste active
              </div>
            )}

            {/* Right zoom buttons */}
            <div className="pointer-events-auto absolute right-2 top-2 flex flex-col gap-1">
              <button
                type="button"
                {...tapProps(() => handleZoom(-2.4))}
                className="hud-holo flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-100 transition-colors hover:border-sky-300/60 hover:text-sky-200 sm:h-9 sm:w-9"
                aria-label="Zoom avant"
              >
                <ZoomIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
              <button
                type="button"
                {...tapProps(() => handleZoom(2.4))}
                className="hud-holo flex h-8 w-8 touch-manipulation items-center justify-center rounded-[2px] text-sky-100 transition-colors hover:border-sky-300/60 hover:text-sky-200 sm:h-9 sm:w-9"
                aria-label="Zoom arrière"
              >
                <ZoomOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
              </button>
            </div>

            <div className="holo-text pointer-events-none absolute bottom-1.5 left-2 right-2 flex items-center justify-between font-telemetry text-[9px] text-sky-200/75 sm:text-[10px]">
              <span>
                {catalogName ?? 'Sur mesure'} · {draft.scale.toFixed(2)}×
              </span>
              <span className="text-amber-300/90">
                {metrics.blasterCount} blasters
              </span>
            </div>
          </div>

          {/* Dedicated single-row preset strip below the canvas (never hides the ship) */}
          <div className="flex shrink-0 flex-nowrap items-center gap-1 overflow-x-auto border-t border-sky-300/14 bg-[#040914] px-1.5 py-1.5 no-scrollbar sm:gap-1.5 sm:px-2">
            <button type="button" {...tapProps(buildCustom)} className="shrink-0 rounded-sm border border-amber-300/50 bg-amber-400/10 px-2 py-1.5 text-[11px] text-amber-200">
              {customDraft.current ? 'Reprendre ma création' : 'Construire sur mesure'}
            </button>
            {DESIGNS[chassis].map((model,index) => {
              const active = catalogName === model.presetName;
              return (
                <button
                  key={model.presetName}
                  aria-pressed={active}
                  type="button"
                  {...tapProps(() => selectModel(index))}
                  className={`shrink-0 touch-manipulation whitespace-nowrap rounded-[2px] border px-2 py-1 text-[10px] font-medium transition-colors sm:px-2.5 sm:text-[11px] ${
                    active
                      ? 'border-sky-300/75 bg-sky-400/18 text-sky-50 shadow-[inset_0_0_12px_rgba(56,189,248,0.2)]'
                      : 'hud-holo text-sky-200/80 hover:border-sky-300/50 hover:text-white'
                  }`}
                >
                  {model.presetName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right/Bottom: Studio Console */}
        <div className="flex min-h-0 flex-1 flex-col bg-[#040A16]">
          {/* Tabs bar (rendered here only on Portrait & Desktop; Landscape integrates them in the top bar) */}
          {!isMobileLandscape && (
            <div className="grid shrink-0 grid-cols-4 border-b border-sky-300/14 px-2 sm:px-4">
              <button
                type="button"
                {...tapProps(() => setStudioTab('draw'))}
                className={`flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 text-[11px] font-medium transition-colors sm:text-xs ${
                  studioTab === 'draw'
                    ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Forme
              </button>
              <button
                type="button"
                {...tapProps(() => setStudioTab('modules'))}
                className={`flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 text-[11px] font-medium transition-colors sm:text-xs ${
                  studioTab === 'modules'
                    ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Wrench className="h-3.5 w-3.5" />
                Modules
              </button>
              <button
                type="button"
                {...tapProps(() => setStudioTab('details'))}
                className={`flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 text-[11px] font-medium transition-colors sm:text-xs ${
                  studioTab === 'details'
                    ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Sliders className="h-3.5 w-3.5" />
                Détails
              </button>
              <button
                type="button"
                {...tapProps(() => setStudioTab('textures'))}
                className={`flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 text-[11px] font-medium transition-colors sm:text-xs ${
                  studioTab === 'textures'
                    ? 'bg-sky-400/10 text-sky-100 shadow-[inset_0_-2px_0_rgba(125,211,252,0.92)]'
                    : 'text-sky-200/55 hover:text-sky-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Textures
              </button>
            </div>
          )}

          {/* Persistent Cost / Mass / Energy telemetry strip */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-sky-300/12 bg-[#040914]/90 px-3.5 py-1.5 text-[10.5px] tabular-nums sm:px-5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="uppercase tracking-[0.12em] text-sky-300/65">Coût</span>
              {RESOURCE_ORDER.filter((k) => (buildStats.cost[k] ?? 0) > 0).map((k) => (
                <span key={k} className="font-telemetry text-sky-100">
                  <span style={{ color: RESOURCE_META[k].color }}>{RESOURCE_META[k].short}</span>{' '}
                  {buildStats.cost[k]}
                </span>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-telemetry">
              <span className="text-sky-100">
                <span className="text-sky-300/65">Masse</span> {buildStats.massTons} t
              </span>
              <span
                className={
                  buildStats.energyBalanceMW >= 0 ? 'text-emerald-300' : 'text-rose-300 font-semibold'
                }
                title={`Énergie : ${buildStats.energyGenMW} MW produits / ${buildStats.energyUseMW} MW consommés`}
              >
                <span className="text-sky-300/65">Énergie</span>{' '}
                {buildStats.energyBalanceMW >= 0 ? '+' : ''}
                {buildStats.energyBalanceMW} MW ({buildStats.energyGenMW}/{buildStats.energyUseMW})
              </span>
            </div>
          </div>

          {/* Pinned Draw / Erase Toolbar (Portrait & Desktop) — always visible when scrolling! */}
          {!isMobileLandscape && studioTab === 'draw' && pinnedDrawToolbar}

          {/* Tab Body: dedicated zero-scroll 2-column landscape bench for Forme, scrollable for other tabs */}
          {isMobileLandscape && studioTab === 'draw' ? (
            <div className="min-h-0 flex-1 overflow-hidden">
              {landscapeDrawBench}
            </div>
          ) : (
            <div
              className={`astraea-scroll min-h-0 flex-1 overflow-y-auto ${
                isMobileLandscape ? 'px-3 py-2' : 'px-3.5 py-3 sm:px-5'
              }`}
            >
              {studioTab === 'draw' && drawPanel}
              {studioTab === 'modules' && (
                <ShipModulesPanel
                  seed={genSeed}
                  factionId={genFaction}
                  shipClass={genClass}
                  primaryColor={draft.primaryColor}
                  armorColor={draft.armorColor}
                  accentColor={draft.accentColor}
                  modules={draft.modules ?? []}
                  selectedModuleId={selectedModuleId}
                  posRangeM={Math.max(metrics.widthMeters, metrics.lengthMeters) * 0.9}
                  onChangeSeed={setGenSeed}
                  onRollSeed={() => setGenSeed((prev) => rollDeterministicSeed(prev))}
                  onChangeFaction={setGenFaction}
                  onChangeShipClass={setGenClass}
                  onGenerateHull={handleGenerateHullFromSpec}
                  onSelectModule={setSelectedModuleId}
                  onAddModule={handleAddModule}
                  onUpdateModule={handleUpdateModule}
                  onDuplicateModule={handleDuplicateModule}
                  onRemoveModule={handleRemoveModule}
                  onClearModules={handleClearModules}
                />
              )}
              {studioTab === 'details' && detailsPanel}
              {studioTab === 'textures' && texturesPanel}
            </div>
          )}

          {/* Sticky Thumb-Zone Footer (Portrait & Desktop; Landscape integrates Apply in the slim top bar) */}
          {!isMobileLandscape && (
            <>
              <div className="holo-hairline shrink-0" />
              <div
                className="flex shrink-0 items-center justify-between gap-2 bg-[#040914] px-3.5 py-2.5 sm:px-5 sm:py-3"
                style={{ paddingBottom: 'max(0.625rem, var(--safe-bottom))' }}
              >
                <button
                  type="button"
                  {...tapProps(requestClose)}
                  className="min-h-[42px] touch-manipulation rounded-[2px] border border-sky-300/20 bg-sky-400/[0.06] px-4 text-xs font-medium text-sky-100/80 transition-colors hover:border-sky-300/45 hover:text-white"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  {...tapProps(handleApplyNow)}
                  disabled={!canApply}
                  className="flex min-h-[42px] flex-1 touch-manipulation items-center justify-center gap-2 rounded-[2px] border border-sky-300/70 bg-sky-400/18 px-5 text-xs font-semibold text-sky-50 shadow-[inset_0_0_18px_rgba(56,189,248,0.2)] transition-colors hover:bg-sky-400/28 disabled:cursor-not-allowed disabled:border-rose-400/50 disabled:bg-rose-950/55 disabled:text-rose-200 sm:flex-none sm:px-6"
                >
                  <Check className="h-4 w-4 text-sky-300" />
                  {canApply
                    ? 'Appliquer & Sauvegarder'
                    : blocked ? 'Châssis incompatible' : connectivity.hasEmptyHull
                      ? 'Coque vide'
                      : `Bloqué (${connectivity.detachedVoxelCount} détachés)`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Unsaved-changes confirmation dialog */}
      {confirmCloseOpen && (
        <div
          className="pointer-events-auto absolute inset-0 z-[70] flex items-center justify-center bg-[#02050C]/88 p-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="Modifications non enregistrées"
        >
          <div className="w-full max-w-sm rounded-[3px] border border-sky-300/35 bg-[#060E1E] p-4 shadow-[0_18px_60px_rgba(0,0,0,0.72)]">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="min-w-0">
                <h3 className="font-display text-sm font-semibold tracking-wide text-sky-50">
                  Modifications non enregistrées
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-sky-200/80">
                  Voulez-vous appliquer vos modifications avant de quitter le hangar ?
                </p>
                {!canApply && (
                  <p className="mt-1.5 text-[11px] text-rose-300">
                    {blocked ? 'Châssis incompatible. Vérifiez la taille et le hangar embarqué.' : connectivity.hasEmptyHull
                      ? 'Impossible d’appliquer : la coque est vide.'
                      : `Impossible d’appliquer : ${connectivity.detachedVoxelCount} bloc${connectivity.detachedVoxelCount > 1 ? 's' : ''} détaché${connectivity.detachedVoxelCount > 1 ? 's' : ''}.`}
                  </p>
                )}
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {canApply ? (
                <button
                  type="button"
                  {...tapProps(handleApplyNow)}
                  className="flex min-h-[40px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-[2px] border border-sky-300/75 bg-sky-400/24 px-3 text-xs font-semibold text-white hover:bg-sky-400/35"
                >
                  <Check className="h-4 w-4 text-sky-200" />
                  Appliquer et quitter
                </button>
              ) : !connectivity.hasEmptyHull ? (
                <button
                  type="button"
                  {...tapProps(() => {
                    handlePruneDetached();
                    setConfirmCloseOpen(false);
                  })}
                  className="flex min-h-[40px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-[2px] border border-amber-300/70 bg-amber-400/20 px-3 text-xs font-semibold text-amber-50 hover:bg-amber-400/30"
                >
                  Retirer les blocs flottants et continuer
                </button>
              ) : null}

              <button
                type="button"
                {...tapProps(() => setConfirmCloseOpen(false))}
                className="flex min-h-[40px] w-full touch-manipulation items-center justify-center rounded-[2px] border border-sky-300/30 bg-sky-400/10 px-3 text-xs font-medium text-sky-100 hover:bg-sky-400/20"
              >
                Continuer l&apos;édition
              </button>

              <button
                type="button"
                {...tapProps(handleDiscardAndClose)}
                className="flex min-h-[40px] w-full touch-manipulation items-center justify-center rounded-[2px] border border-rose-400/45 bg-rose-500/15 px-3 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
              >
                Quitter sans enregistrer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
