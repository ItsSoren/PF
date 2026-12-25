/**
 * 24×24 3-axis orthogonal silhouette ship blueprint + dual-tier numeric encoder/decoder.
 *
 * v4/v5 Ultra Edition:
 * - 16-bit procedural `detailSeed` (0..65535) driving placement, piece variants, conduit routing,
 *   turret/nacelle shapes, and livery paint composition (zero Math.random() anywhere).
 * - 3 independent 24-bit RGB colors (primaryColor, armorColor, accentColor) + 8 livery patterns.
 * - 6 fine 0..15 (0%..100%) detail density sliders where ~50% = former "Complet" and
 *   55%..100% unlocks Ultra Éole-X superstructures (wing branches, outboard nacelles,
 *   exposed conduit trenches, cryo tank banks, sensor turrets, heavy radiators).
 * - 8 cockpit styles, fine 0..15 PBR wear, 0..7 panel relief, finish, smooth, scale 0.5×–2.5×.
 *
 * Encodings:
 * - '0'               => default Éole-X hero model
 * - '1' + 107 digits  => legacy v1 12×12 (auto-upscaled to 24×24)
 * - '2' + 371 digits  => legacy v2 24×24 (auto-migrated to 0..15 Ultra scale)
 * - '3' + 111 digits  => legacy v3 cloud relay (auto-migrated)
 * - '4' + 389 digits  => native v4 24×24 HD Ultra (1290 bits, local + Firestore <= 400 chars)
 * - '5' + 129 digits  => native v5 TurboWarp Cloud live relay (426 bits => 246 / 256 digits,
 *                        preserves 100% of seed, 3 colors, livery, and all 6 Ultra 0–100% sliders!)
 */

import type { ShipModule } from './shipModules';

export const SHIP_GRID = 24;
export const SHIP_GRID_MIN = 24;
export const SHIP_GRID_MAX = 36;
export const SHIP_HALF = SHIP_GRID / 2; // 12 mirrored columns on default 24×24 Top & Front
export const SHIP_CUBE_METERS = 12.6; // Strict 1:1:1 isotropic cube base (DX = DY = DZ = 0.525 m at 24×24)
export const LEGACY_GRID = 12;
export const LEGACY_HALF = 6;
export const SHIP_SCALE_MIN = 0.5;
export const SHIP_SCALE_MAX = 25.0;
export const SHIP_SCALE_STEP = 0.05;
export const DETAIL_MAX = 15; // 0..15 => 0%..100%
export const SEED_MAX = 65535;
export const CUSTOM_SHIP_DIGITS_V1 = 107;
export const CUSTOM_SHIP_DIGITS_V2 = 371;
export const CLOUD_SHIP_DIGITS_V3 = 111;
export const CUSTOM_SHIP_DIGITS_V4 = 389;
export const CLOUD_SHIP_DIGITS_V5 = 129;
export const MAX_SHIP_CODE_LEN = 400;
export const MIN_SHIP_BLASTERS = 2;
export const MAX_SHIP_BLASTERS = 16;
export const MAX_SHIP_TURRETS = 8;
export const MAX_CARRIER_FIGHTERS = 6;
export const MAX_SHIP_MISSILES = 12;

export const THRUSTER_TINTS = [
  '#F59E0B', // 0: Ambre fusion (Éole-X)
  '#38BDF8', // 1: Ion cyan
  '#34D399', // 2: Plasma émeraude
  '#A78BFA', // 3: Violet nébuleux
  '#FB7185', // 4: Pourpre solaire
  '#FDE047', // 5: Or stellaire
  '#E0F2FE', // 6: Cryo blanc-bleu
  '#60A5FA', // 7: Azur profond
] as const;

export const FINISH_LABELS = ['Mat', 'Satiné', 'Métal', 'Patine'] as const;
export const SMOOTH_LABELS = ['Facetté', 'Chanfrein', 'Aéro', 'Organique'] as const;
export const COCKPIT_LABELS = [
  'Intégré',
  'Chasseur',
  'Passerelle',
  'Furtif',
  'Double Pont',
  'Observatoire',
  'Blindé',
  'Course',
] as const;
export const LIVERY_LABELS = [
  'Éole-X',
  'Bandes',
  'Proue',
  'Tactique',
  'Course',
  'Écusson',
  'Asymétrique',
  'Furtif',
] as const;

export const ENGINE_STYLE_LABELS = ['Fusion', 'Blindé', 'Vectoriel', 'Quad-Ion'] as const;
export const WEAPON_STYLE_LABELS = ['Plasma', 'Railgun', 'Gatling', 'Double'] as const;
export const DETAIL_STYLE_LABELS = ['Standard', 'Industriel', 'Aéro', 'Tactique'] as const;

export interface BlueprintStyleSelection {
  engineStyle: number; // 0..3
  weaponStyle: number; // 0..3
  detailStyle: number; // 0..3
}

/** Extract explicit engine/weapon/detail style variants from the upper 6 bits of `detailSeed` (100% v4/v5 compatible). */
export function getBlueprintStyles(seed: number): BlueprintStyleSelection {
  const s = (seed | 0) & 0xffff;
  return {
    engineStyle: (s >>> 10) & 3,
    weaponStyle: (s >>> 12) & 3,
    detailStyle: (s >>> 14) & 3,
  };
}

/** Update one style variant inside `detailSeed` without altering base placement seed or other styles. */
export function withBlueprintStyle(
  seed: number,
  key: keyof BlueprintStyleSelection,
  value: number,
): number {
  const v = Math.max(0, Math.min(3, value | 0));
  const shift = key === 'engineStyle' ? 10 : key === 'weaponStyle' ? 12 : 14;
  const cleared = ((seed | 0) & 0xffff) & ~(3 << shift);
  return (cleared | (v << shift)) & 0xffff;
}

export type ShipViewAxis = 'top' | 'side' | 'front';
export type ShipPresetKey = 'eolex' | 'catamaran' | 'arrow' | 'delta' | 'corvette' | 'monolith' | 'carrier';

export interface CustomShipBlueprint {
  /** 'default' uses the hand-crafted Éole-X model; 'custom' sculpts the N×N 3-axis ship (24..36). */
  mode: 'default' | 'custom';
  /** Display name (local only). */
  presetName: string;
  /** Optional dynamic grid dimension (24..36, gains +1 every 2 scale units). Defaults to sqrt(top.length) or 24. */
  gridSize?: number;
  /** Optional carrier designation enabling fighter launch bays & embarked squadrons. */
  isCarrier?: boolean;
  /** N×N boolean grids stored row-major (length N*N). */
  top: boolean[];   // row = z (0 nose .. N-1 tail), col = x (0 left .. N-1 right)
  side: boolean[];  // row = y (0 top .. N-1 bottom), col = z (0 nose .. N-1 tail)
  front: boolean[]; // row = y (0 top .. N-1 bottom), col = x (0 left .. N-1 right)
  /** Procedural seed (0..65535) driving placements, piece variants, pipe routes & livery patterns. */
  detailSeed: number;
  /** 3 independent aerospace colors. */
  primaryColor: string; // Coque principale
  armorColor: string;   // Blindage secondaire / ponts / nacelles
  accentColor: string;  // Livrée / bandes / pinces / pointes
  liveryPattern: number; // 0..7
  thrusterTintIndex: number; // 0..7
  scale: number;             // 0.5..25.0
  /** 6 fine 0..15 (0%..100%) detail sliders (~7 = old "Complet", 8..15 = Ultra Éole-X). */
  thrusterDensity: number; // 0..15 (moteurs, nacelles externes, sous-réacteurs, RCS)
  finStyle: number;        // 0..15 (branches d'ailes, dérives V, fourches X, canards)
  antennaStyle: number;    // 0..15 (tourelles radar/capteurs, pitot, mâts, antennes)
  ventStyle: number;       // 0..15 (persiennes, ouïes, grilles de poupe, radiateurs)
  armorGreebles: number;   // 0..15 (plaques blindage, tranchées tuyaux, réservoirs cryo)
  hullLights: number;      // 0..15 (hublots, balises, feux de poupe, rubans cyan)
  cockpitStyle: number;    // 0..7
  finish: number;          // 0..3 (mat, satiné, métal, patine)
  textureWear: number;     // 0..15 (usure PBR 0%..100%)
  panelDetail: number;     // 0..7 (relief normal map & densité panneaux)
  hullSmooth: number;      // 0..3 (lissage aérodynamique)
  /** Optional hand-editable structural modules (position, size, color, mirrorX). */
  modules?: ShipModule[];
}

export const LOCAL_SHIP_KEY_V5 = 'astraea_custom_ship_v5';
export const LOCAL_SHIP_KEY = 'astraea_custom_ship_v4';
export const LEGACY_LOCAL_V2_KEY = 'astraea_custom_ship_v2';
export const LEGACY_LOCAL_V1_KEY = 'astraea_custom_ship_v1';

/** Exact dynamic grid size: 24 at low scale, +1 row/col every 2 scale units up to 36 at x24-x25. */
export function gridSizeForScale(scale: number): number {
  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, Number.isFinite(scale) ? scale : 1));
  return Math.max(SHIP_GRID_MIN, Math.min(SHIP_GRID_MAX, SHIP_GRID_MIN + Math.floor(s / 2)));
}

export interface ShipAxisScales {
  sx: number; // width (beam)
  sy: number; // height (streamlined low profile)
  sz: number; // length (elongated hull on larger scales)
}

/**
 * Progressive naval elongation as ship scale grows above 1.15x:
 * keeps small ships 1:1:1 faithful while turning larger hulls into sleek,
 * elongated cruisers/carriers instead of blocky cubes.
 */
export function getShipAxisScales(scale: number): ShipAxisScales {
  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, Number.isFinite(scale) ? scale : 1));
  if (s <= 1.15) {
    return { sx: s, sy: s, sz: s };
  }
  const excess = s - 1.15;
  const sleekT = Math.min(
    1,
    Math.log1p(excess * 0.62) / Math.log1p((SHIP_SCALE_MAX - 1.15) * 0.62),
  );
  return {
    sx: s * (1 - sleekT * 0.24),
    sy: s * (1 - sleekT * 0.46),
    sz: s * (1 + sleekT * 0.62),
  };
}

/** Resolve exact N dimension of any blueprint (backwards-compatible with legacy 24×24 saves). */
export function getBlueprintGridSize(bp: Pick<CustomShipBlueprint, 'gridSize' | 'top'>): number {
  if (typeof bp.gridSize === 'number' && Number.isFinite(bp.gridSize)) {
    return Math.max(SHIP_GRID_MIN, Math.min(SHIP_GRID_MAX, Math.round(bp.gridSize)));
  }
  const inferred = Math.round(Math.sqrt(bp.top?.length || SHIP_GRID * SHIP_GRID));
  return Math.max(SHIP_GRID_MIN, Math.min(SHIP_GRID_MAX, inferred || SHIP_GRID));
}

/** Check whether a blueprint operates as a fighter-carrying capital ship. */
export function getCarrierCapacity(bp: Pick<CustomShipBlueprint, 'mode' | 'scale' | 'isCarrier'>): number {
  if (bp.mode !== 'custom') return 0;
  if (!bp.isCarrier && bp.scale < 12) return 0;
  if (bp.scale >= 20) return 6;
  if (bp.scale >= 14) return 4;
  if (bp.scale >= 8) return 2;
  return bp.isCarrier ? 2 : 0;
}

/** Resample a square boolean mask from `fromSize×fromSize` to `toSize×toSize` preserving hull continuity. */
export function resampleGrid(src: boolean[], fromSize: number, toSize: number): boolean[] {
  if (fromSize === toSize && src.length === fromSize * fromSize) return src.slice();
  const out = new Array<boolean>(toSize * toSize).fill(false);
  if (fromSize <= 0 || toSize <= 0) return out;
  for (let r = 0; r < toSize; r++) {
    const r0 = Math.floor((r * fromSize) / toSize);
    const r1 = Math.max(r0, Math.min(fromSize - 1, Math.ceil(((r + 1) * fromSize) / toSize) - 1));
    for (let c = 0; c < toSize; c++) {
      const c0 = Math.floor((c * fromSize) / toSize);
      const c1 = Math.max(c0, Math.min(fromSize - 1, Math.ceil(((c + 1) * fromSize) / toSize) - 1));
      if (toSize >= fromSize) {
        const sr = Math.min(fromSize - 1, Math.floor(((r + 0.5) * fromSize) / toSize));
        const sc = Math.min(fromSize - 1, Math.floor(((c + 0.5) * fromSize) / toSize));
        out[r * toSize + c] = Boolean(src[sr * fromSize + sc]);
      } else {
        let hits = 0;
        let total = 0;
        for (let sr = r0; sr <= r1; sr++) {
          for (let sc = c0; sc <= c1; sc++) {
            total += 1;
            if (src[sr * fromSize + sc]) hits += 1;
          }
        }
        out[r * toSize + c] = hits > 0 && hits * 2 >= total;
      }
    }
  }
  return out;
}

/** Resize a blueprint cleanly to a new grid dimension without losing the sculpted silhouette. */
export function resizeBlueprintGrid(bp: CustomShipBlueprint, targetSize: number): CustomShipBlueprint {
  const clamped = Math.max(SHIP_GRID_MIN, Math.min(SHIP_GRID_MAX, Math.round(targetSize)));
  const current = getBlueprintGridSize(bp);
  if (current === clamped && bp.top.length === clamped * clamped) {
    return bp.gridSize === clamped ? bp : { ...bp, gridSize: clamped };
  }
  return {
    ...bp,
    gridSize: clamped,
    top: enforceSymmetry(resampleGrid(bp.top, current, clamped), clamped),
    side: resampleGrid(bp.side, current, clamped),
    front: enforceSymmetry(resampleGrid(bp.front, current, clamped), clamped),
  };
}

/** Exact lossless 6-bit scale encoding: 0..40 = 0.50..2.50 (step 0.05), 41..63 = 3..25 (step 1.0). */
function encodeScaleStep(scale: number): number {
  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, scale));
  if (s <= 2.501) {
    return Math.max(0, Math.min(40, Math.round((s - SHIP_SCALE_MIN) / SHIP_SCALE_STEP)));
  }
  return Math.max(41, Math.min(63, Math.round(s) + 38));
}

function decodeScaleStep(step: number): number {
  const st = Math.max(0, Math.min(63, step | 0));
  if (st <= 40) {
    return Number((SHIP_SCALE_MIN + st * SHIP_SCALE_STEP).toFixed(2));
  }
  return Math.max(3, Math.min(SHIP_SCALE_MAX, st - 38));
}

export function detailToPercent(val: number, max = DETAIL_MAX): number {
  return Math.round((Math.max(0, Math.min(max, val)) / max) * 100);
}

/** Deterministic next seed helper (zero Math.random() — mixes timestamp + current seed via Murmur3). */
export function rollDeterministicSeed(currentSeed: number): number {
  const t = Math.trunc(performance.now() * 1000) ^ (Date.now() & 0xffff);
  let h = (Math.imul(currentSeed + 1, 2654435761) ^ t ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  const next = ((h ^ (h >>> 16)) >>> 0) % (SEED_MAX + 1);
  return next === currentSeed ? (next + 7919) % (SEED_MAX + 1) : next;
}

export function emptyGrid(size = SHIP_GRID): boolean[] {
  return new Array<boolean>(size * size).fill(false);
}

export function cloneBlueprint(bp: CustomShipBlueprint): CustomShipBlueprint {
  return {
    ...bp,
    top: bp.top.slice(),
    side: bp.side.slice(),
    front: bp.front.slice(),
    modules: bp.modules ? bp.modules.map((m) => ({ ...m })) : undefined,
  };
}

function parseMask24(rows: string[]): boolean[] {
  const out = emptyGrid(SHIP_GRID);
  for (let r = 0; r < SHIP_GRID; r++) {
    const row = rows[r] ?? '';
    for (let c = 0; c < SHIP_GRID; c++) {
      out[r * SHIP_GRID + c] = row[c] === '#';
    }
  }
  return out;
}

export function upscale12To24(grid12: boolean[]): boolean[] {
  const out = emptyGrid(SHIP_GRID);
  for (let r = 0; r < LEGACY_GRID; r++) {
    for (let c = 0; c < LEGACY_GRID; c++) {
      if (!grid12[r * LEGACY_GRID + c]) continue;
      for (let dr = 0; dr < 2; dr++) {
        for (let dc = 0; dc < 2; dc++) {
          out[(r * 2 + dr) * SHIP_GRID + (c * 2 + dc)] = true;
        }
      }
    }
  }
  return out;
}

export function downsample24To12(grid24: boolean[]): boolean[] {
  const out = emptyGrid(LEGACY_GRID);
  for (let r = 0; r < LEGACY_GRID; r++) {
    for (let c = 0; c < LEGACY_GRID; c++) {
      let filled = 0;
      for (let dr = 0; dr < 2; dr++) {
        for (let dc = 0; dc < 2; dc++) {
          if (grid24[(r * 2 + dr) * SHIP_GRID + (c * 2 + dc)]) filled += 1;
        }
      }
      out[r * LEGACY_GRID + c] = filled >= 2;
    }
  }
  for (let r = 0; r < LEGACY_GRID; r++) {
    for (let c = 0; c < LEGACY_GRID; c++) {
      if (out[r * LEGACY_GRID + c]) continue;
      let any = false;
      for (let dr = 0; dr < 2 && !any; dr++) {
        for (let dc = 0; dc < 2 && !any; dc++) {
          if (grid24[(r * 2 + dr) * SHIP_GRID + (c * 2 + dc)]) any = true;
        }
      }
      if (any) {
        const hasNeighbor =
          (r > 0 && out[(r - 1) * LEGACY_GRID + c]) ||
          (r < LEGACY_GRID - 1 && out[(r + 1) * LEGACY_GRID + c]) ||
          (c > 0 && out[r * LEGACY_GRID + (c - 1)]) ||
          (c < LEGACY_GRID - 1 && out[r * LEGACY_GRID + (c + 1)]);
        if (!hasNeighbor) out[r * LEGACY_GRID + c] = true;
      }
    }
  }
  return out;
}

export function enforceSymmetry(grid: boolean[], gridSize?: number): boolean[] {
  const G = gridSize ?? Math.max(1, Math.round(Math.sqrt(grid.length || SHIP_GRID * SHIP_GRID)));
  const half = Math.floor(G / 2);
  const out = grid.slice();
  for (let r = 0; r < G; r++) {
    for (let c = 0; c < half; c++) {
      const val = Boolean(out[r * G + c]);
      out[r * G + (G - 1 - c)] = val;
    }
  }
  return out;
}

export function setGridCell(
  bp: CustomShipBlueprint,
  axis: ShipViewAxis,
  row: number,
  col: number,
  value: boolean,
  mirrorX = true,
  brushSize: 1 | 2 | 3 = 1,
): CustomShipBlueprint {
  const next = cloneBlueprint(bp);
  next.mode = 'custom';
  const G = getBlueprintGridSize(next);
  const grid = next[axis];
  const rStart = brushSize === 1 ? row : brushSize === 2 ? row : row - 1;
  const rEnd = brushSize === 1 ? row : brushSize === 2 ? row + 1 : row + 1;
  const cStart = brushSize === 1 ? col : brushSize === 2 ? col : col - 1;
  const cEnd = brushSize === 1 ? col : brushSize === 2 ? col + 1 : col + 1;

  for (let r = rStart; r <= rEnd; r++) {
    if (r < 0 || r >= G) continue;
    for (let c = cStart; c <= cEnd; c++) {
      if (c < 0 || c >= G) continue;
      grid[r * G + c] = value;
      if (mirrorX && (axis === 'top' || axis === 'front')) {
        grid[r * G + (G - 1 - c)] = value;
      }
    }
  }
  return next;
}

export function paintGridLine(
  bp: CustomShipBlueprint,
  axis: ShipViewAxis,
  r0: number,
  c0: number,
  r1: number,
  c1: number,
  value: boolean,
  mirrorX = true,
  brushSize: 1 | 2 | 3 = 1,
): CustomShipBlueprint {
  const next = cloneBlueprint(bp);
  next.mode = 'custom';
  const G = getBlueprintGridSize(next);
  const grid = next[axis];

  const stamp = (row: number, col: number) => {
    const rStart = brushSize === 1 ? row : brushSize === 2 ? row : row - 1;
    const rEnd = brushSize === 1 ? row : brushSize === 2 ? row + 1 : row + 1;
    const cStart = brushSize === 1 ? col : brushSize === 2 ? col : col - 1;
    const cEnd = brushSize === 1 ? col : brushSize === 2 ? col + 1 : col + 1;
    for (let r = rStart; r <= rEnd; r++) {
      if (r < 0 || r >= G) continue;
      for (let c = cStart; c <= cEnd; c++) {
        if (c < 0 || c >= G) continue;
        grid[r * G + c] = value;
        if (mirrorX && (axis === 'top' || axis === 'front')) {
          grid[r * G + (G - 1 - c)] = value;
        }
      }
    }
  };

  let x0 = c0;
  let y0 = r0;
  const dx = Math.abs(c1 - c0);
  const dy = Math.abs(r1 - r0);
  const sx = c0 < c1 ? 1 : -1;
  const sy = r0 < r1 ? 1 : -1;
  let err = dx - dy;

  for (let steps = 0; steps < G * 3; steps++) {
    stamp(y0, x0);
    if (x0 === c1 && y0 === r1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
  }
  return next;
}

export function getShipCell(grid: boolean[], row: number, col: number, gridSize?: number): boolean {
  const G = gridSize ?? Math.max(1, Math.round(Math.sqrt(grid.length || SHIP_GRID * SHIP_GRID)));
  if (row < 0 || row >= G || col < 0 || col >= G) return false;
  return Boolean(grid[row * G + col]);
}

export function clampHexColor(hex: string, fallback: string): string {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  return m ? `#${m[1].toUpperCase()}` : fallback;
}

function hexToInt(hex: string): number {
  return parseInt(clampHexColor(hex, '#D8E0EA').slice(1), 16) & 0xffffff;
}

function intToHex(val: number): string {
  return `#${(val & 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`;
}

/** Map legacy 0..3 level to new 0..15 scale where old 3 ("Complet") = 8 (~53% Medium). */
function migrate3To15(v: number): number {
  return [0, 3, 6, 8][Math.max(0, Math.min(3, v | 0))] ?? 8;
}

// =========================================================================
// 5 SLEEK 24×24 PRESETS (low-profile aerospace proportions for 1:1:1 grid)
// =========================================================================
const CATAMARAN_TOP = parseMask24([
  '........................',
  '....##............##....',
  '...####..........####...',
  '...####..........####...',
  '...####..........####...',
  '...####...####...####...',
  '...####..######..####...',
  '...####..######..####...',
  '..#####.########.#####..',
  '..####################..',
  '.######################.',
  '########################',
  '########################',
  '.######################.',
  '..#####.########.#####..',
  '..#####.########.#####..',
  '...####..######..####...',
  '...####..######..####...',
  '...####...####...####...',
  '...####..........####...',
  '...####..........####...',
  '....##............##....',
  '........................',
  '........................',
]);

const CATAMARAN_SIDE = parseMask24([
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '...........#####........',
  '........###########.....',
  '.######################.',
  '.######################.',
  '..####################..',
  '.....#####....#####.....',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
]);

const CATAMARAN_FRONT = parseMask24([
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '.........######.........',
  '........########........',
  '########################',
  '########################',
  '..####..########..####..',
  '...##....######....##...',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
]);

// Faithful sleek low-profile 24×24 silhouette of the hero Éole-X catamaran
const EOLEX_TOP = parseMask24([
  '........................',
  '........................',
  '......#..........#......',
  '.....###........###.....',
  '.....###........###.....',
  '.....###........###.....',
  '.....###...##...###.....',
  '.....###..####..###.....',
  '.....###..####..###.....',
  '.....###..####..###.....',
  '.....##############.....',
  '...##################...',
  '..####################..',
  '.######################.',
  '.###.###..####..###.###.',
  '.....###..####..###.....',
  '.....###..####..###.....',
  '.....###...##...###.....',
  '.....###........###.....',
  '......#..........#......',
  '........................',
  '........................',
  '........................',
  '........................',
]);

const EOLEX_SIDE = parseMask24([
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '.........#######........',
  '..##################....',
  '..##################....',
  '....###############.....',
  '........######..........',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
]);

const EOLEX_FRONT = parseMask24([
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '..........####..........',
  '.........######.........',
  '.######################.',
  '.######################.',
  '...###..########..###...',
  '.........######.........',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
]);

export const SHIP_PRESETS: Record<ShipPresetKey, CustomShipBlueprint> = {
  eolex: {
    mode: 'default',
    presetName: 'Éole-X',
    top: EOLEX_TOP.slice(),
    side: EOLEX_SIDE.slice(),
    front: EOLEX_FRONT.slice(),
    detailSeed: 4096,
    primaryColor: '#D8E0EA',
    armorColor: '#5C687A',
    accentColor: '#CF8426',
    liveryPattern: 0,
    thrusterTintIndex: 0,
    scale: 1.0,
    thrusterDensity: 13,
    finStyle: 14,
    antennaStyle: 13,
    ventStyle: 12,
    armorGreebles: 14,
    hullLights: 13,
    cockpitStyle: 2,
    finish: 2,
    textureWear: 4,
    panelDetail: 6,
    hullSmooth: 2,
  },
  catamaran: {
    mode: 'custom',
    presetName: 'Catamaran Ultra',
    top: CATAMARAN_TOP.slice(),
    side: CATAMARAN_SIDE.slice(),
    front: CATAMARAN_FRONT.slice(),
    detailSeed: 4096,
    primaryColor: '#D8E0EA',
    armorColor: '#5C687A',
    accentColor: '#CF8426',
    liveryPattern: 0,
    thrusterTintIndex: 0,
    scale: 1.05,
    thrusterDensity: 14,
    finStyle: 15,
    antennaStyle: 13,
    ventStyle: 12,
    armorGreebles: 15,
    hullLights: 14,
    cockpitStyle: 2,
    finish: 2,
    textureWear: 4,
    panelDetail: 6,
    hullSmooth: 2,
  },
  arrow: {
    mode: 'custom',
    presetName: 'Intercepteur',
    top: parseMask24([
      '...........##...........',
      '...........##...........',
      '..........####..........',
      '..........####..........',
      '..........####..........',
      '.........######.........',
      '.........######.........',
      '.........######.........',
      '........########........',
      '........########........',
      '.......##########.......',
      '......############......',
      '.....##############.....',
      '....################....',
      '...##################...',
      '..####################..',
      '..####################..',
      '...#####.######.#####...',
      '....###..######..###....',
      '..........####..........',
      '..........####..........',
      '...........##...........',
      '...........##...........',
      '........................',
    ]),
    side: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '............######......',
      '........#############...',
      '########################',
      '#######################.',
      '....#################...',
      '.........######.........',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    front: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '..........####..........',
      '.........######.........',
      '..####################..',
      '..####################..',
      '........########........',
      '..........####..........',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    detailSeed: 12087,
    primaryColor: '#E2E8F0',
    armorColor: '#3B495E',
    accentColor: '#38BDF8',
    liveryPattern: 4,
    thrusterTintIndex: 1,
    scale: 0.9,
    thrusterDensity: 12,
    finStyle: 12,
    antennaStyle: 10,
    ventStyle: 10,
    armorGreebles: 11,
    hullLights: 13,
    cockpitStyle: 1,
    finish: 2,
    textureWear: 2,
    panelDetail: 5,
    hullSmooth: 2,
  },
  delta: {
    mode: 'custom',
    presetName: 'Valkyrie',
    top: parseMask24([
      '........................',
      '........................',
      '...........##...........',
      '..........####..........',
      '.........######.........',
      '........########........',
      '.......##########.......',
      '......############......',
      '.....##############.....',
      '....################....',
      '...##################...',
      '..####################..',
      '.######################.',
      '########################',
      '########################',
      '.######################.',
      '..#######..##..#######..',
      '...#####...##...#####...',
      '....###..........###....',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    side: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '..........######........',
      '......############......',
      '..##################....',
      '..##################....',
      '.....#############......',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    front: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '..........####..........',
      '........########........',
      '########################',
      '########################',
      '.....#####.##.#####.....',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    detailSeed: 29413,
    primaryColor: '#334155',
    armorColor: '#1E293B',
    accentColor: '#F59E0B',
    liveryPattern: 3,
    thrusterTintIndex: 5,
    scale: 1.15,
    thrusterDensity: 11,
    finStyle: 13,
    antennaStyle: 9,
    ventStyle: 11,
    armorGreebles: 12,
    hullLights: 11,
    cockpitStyle: 3,
    finish: 0,
    textureWear: 6,
    panelDetail: 6,
    hullSmooth: 1,
  },
  corvette: {
    mode: 'custom',
    presetName: 'Croiseur Lourd',
    top: parseMask24([
      '..........####..........',
      '..........####..........',
      '.........######.........',
      '.........######.........',
      '........########........',
      '........########........',
      '.......##########.......',
      '......############......',
      '.....##############.....',
      '.....##############.....',
      '....################....',
      '....################....',
      '...##################...',
      '...##################...',
      '..####################..',
      '..####################..',
      '.######################.',
      '.######################.',
      '.######################.',
      '..####################..',
      '...#######.##.#######...',
      '....######.##.######....',
      '.....####......####.....',
      '........................',
    ]),
    side: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '...............#####....',
      '............##########..',
      '........################',
      '....####################',
      '########################',
      '########################',
      '########################',
      '..######################',
      '......###############...',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    front: parseMask24([
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '.........######.........',
      '........########........',
      '......############......',
      '...##################...',
      '.######################.',
      '.######################.',
      '.######################.',
      '..####################..',
      '....#####..##..#####....',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
      '........................',
    ]),
    detailSeed: 51829,
    primaryColor: '#768499',
    armorColor: '#364152',
    accentColor: '#38BDF8',
    liveryPattern: 1,
    thrusterTintIndex: 1,
    scale: 1.85,
    thrusterDensity: 15,
    finStyle: 14,
    antennaStyle: 15,
    ventStyle: 15,
    armorGreebles: 15,
    hullLights: 15,
    cockpitStyle: 4,
    finish: 3,
    textureWear: 9,
    panelDetail: 7,
    hullSmooth: 1,
  },
  monolith: {
    mode: 'custom',
    presetName: 'Monolithe Cubique',
    top: new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(true),
    side: new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(true),
    front: new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(true),
    detailSeed: 31415,
    primaryColor: '#475569',
    armorColor: '#1E293B',
    accentColor: '#38BDF8',
    liveryPattern: 3,
    thrusterTintIndex: 1,
    scale: 1.4,
    thrusterDensity: 13,
    finStyle: 4,
    antennaStyle: 12,
    ventStyle: 14,
    armorGreebles: 15,
    hullLights: 14,
    cockpitStyle: 6,
    finish: 2,
    textureWear: 5,
    panelDetail: 7,
    hullSmooth: 0,
  },
  carrier: (() => {
    const G = gridSizeForScale(20); // 34×34 high-res capital hull
    const top = new Array<boolean>(G * G).fill(false);
    const side = new Array<boolean>(G * G).fill(false);
    const front = new Array<boolean>(G * G).fill(false);
    const mid = Math.floor(G / 2);
    for (let z = 1; z < G - 1; z++) {
      // Twin massive flight-deck sponsons widening toward the stern
      const halfW = z < 5 ? 4 + z : z < G - 4 ? 10 + Math.floor((z - 5) * 0.22) : 13;
      const clampW = Math.min(mid - 1, halfW);
      for (let x = mid - clampW; x <= mid + (G % 2 === 0 ? clampW - 1 : clampW); x++) {
        top[z * G + x] = true;
      }
      // Sculpted armored low-profile hull with elevated rear bridge island
      const yTop = z >= 18 && z <= 27 ? 10 : z < 4 ? 14 : 13;
      const yBot = z < 4 ? 20 : 22;
      for (let y = yTop; y <= yBot; y++) {
        side[y * G + z] = true;
      }
    }
    for (let y = 10; y <= 22; y++) {
      const halfW = y < 13 ? 5 : y > 19 ? 11 : 14;
      for (let x = mid - halfW; x <= mid + (G % 2 === 0 ? halfW - 1 : halfW); x++) {
        if (x >= 0 && x < G) front[y * G + x] = true;
      }
    }
    return {
      mode: 'custom' as const,
      presetName: 'Porte-Vaisseaux',
      gridSize: G,
      isCarrier: true,
      top: enforceSymmetry(top, G),
      side,
      front: enforceSymmetry(front, G),
      detailSeed: 48152,
      primaryColor: '#4E5D70',
      armorColor: '#232D3D',
      accentColor: '#F59E0B',
      liveryPattern: 3,
      thrusterTintIndex: 1,
      scale: 20,
      thrusterDensity: 14,
      finStyle: 8,
      antennaStyle: 13,
      ventStyle: 14,
      armorGreebles: 14,
      hullLights: 15,
      cockpitStyle: 2,
      finish: 2,
      textureWear: 6,
      panelDetail: 7,
      hullSmooth: 1,
    };
  })(),
};

export function createDefaultBlueprint(): CustomShipBlueprint {
  return cloneBlueprint(SHIP_PRESETS.eolex);
}

export function countCarvedVoxels(bp: CustomShipBlueprint): number {
  const G = getBlueprintGridSize(bp);
  let count = 0;
  for (let y = 0; y < G; y++) {
    for (let z = 0; z < G; z++) {
      if (!bp.side[y * G + z]) continue;
      for (let x = 0; x < G; x++) {
        if (bp.top[z * G + x] && bp.front[y * G + x]) {
          count += 1;
        }
      }
    }
  }
  return count;
}

// =========================================================================
// v4/v5 HEADER PACKING (138 bits exact)
// =========================================================================
function pushHeaderBitsV4(bp: CustomShipBlueprint): bigint {
  let bits = 0n;
  const push = (val: number, width: number) => {
    const mask = (1n << BigInt(width)) - 1n;
    bits = (bits << BigInt(width)) | (BigInt(Math.max(0, Math.trunc(val))) & mask);
  };
  push(Math.max(0, Math.min(SEED_MAX, bp.detailSeed | 0)), 16);
  push(hexToInt(bp.primaryColor), 24);
  push(hexToInt(bp.armorColor), 24);
  push(hexToInt(bp.accentColor), 24);
  push(Math.max(0, Math.min(7, bp.liveryPattern | 0)), 3);
  push(Math.max(0, Math.min(7, bp.thrusterTintIndex | 0)), 3);
  const scaleStep = encodeScaleStep(bp.scale);
  push(scaleStep, 6);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.thrusterDensity | 0)), 4);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.finStyle | 0)), 4);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.antennaStyle | 0)), 4);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.ventStyle | 0)), 4);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.armorGreebles | 0)), 4);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.hullLights | 0)), 4);
  push(Math.max(0, Math.min(7, bp.cockpitStyle | 0)), 3);
  push(Math.max(0, Math.min(3, bp.finish | 0)), 2);
  push(Math.max(0, Math.min(DETAIL_MAX, bp.textureWear | 0)), 4);
  push(Math.max(0, Math.min(7, bp.panelDetail | 0)), 3);
  push(Math.max(0, Math.min(3, bp.hullSmooth | 0)), 2);
  return bits;
}

function popHeaderBitsV4(bitsIn: bigint): Omit<CustomShipBlueprint, 'mode' | 'presetName' | 'top' | 'side' | 'front'> {
  let bits = bitsIn;
  const pop = (width: number): number => {
    const mask = (1n << BigInt(width)) - 1n;
    const val = Number(bits & mask);
    bits >>= BigInt(width);
    return val;
  };
  const hullSmooth = Math.max(0, Math.min(3, pop(2)));
  const panelDetail = Math.max(0, Math.min(7, pop(3)));
  const textureWear = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const finish = Math.max(0, Math.min(3, pop(2)));
  const cockpitStyle = Math.max(0, Math.min(7, pop(3)));
  const hullLights = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const armorGreebles = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const ventStyle = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const antennaStyle = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const finStyle = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const thrusterDensity = Math.max(0, Math.min(DETAIL_MAX, pop(4)));
  const scaleStep = Math.max(0, Math.min(63, pop(6)));
  const thrusterTintIndex = Math.max(0, Math.min(7, pop(3)));
  const liveryPattern = Math.max(0, Math.min(7, pop(3)));
  const accentInt = pop(24);
  const armorInt = pop(24);
  const primaryInt = pop(24);
  const detailSeed = Math.max(0, Math.min(SEED_MAX, pop(16)));
  const scale = decodeScaleStep(scaleStep);
  return {
    detailSeed,
    primaryColor: intToHex(primaryInt),
    armorColor: intToHex(armorInt),
    accentColor: intToHex(accentInt),
    liveryPattern,
    thrusterTintIndex,
    scale,
    gridSize: gridSizeForScale(scale),
    isCarrier: scale >= 12,
    thrusterDensity,
    finStyle,
    antennaStyle,
    ventStyle,
    armorGreebles,
    hullLights,
    cockpitStyle,
    finish,
    textureWear,
    panelDetail,
    hullSmooth,
  };
}

/** Legacy v2/v3 78-bit header decoder with clean auto-migration to Ultra 0..15 scale. */
function popLegacyHeaderBitsV2(
  bitsIn: bigint,
): Omit<CustomShipBlueprint, 'mode' | 'presetName' | 'top' | 'side' | 'front'> {
  let bits = bitsIn;
  const pop = (width: number): number => {
    const mask = (1n << BigInt(width)) - 1n;
    const val = Number(bits & mask);
    bits >>= BigInt(width);
    return val;
  };
  const hullLights = migrate3To15(pop(2));
  const hullSmooth = Math.max(0, Math.min(3, pop(2)));
  const panelDetail = Math.min(7, pop(2) * 2 + 1);
  const textureWear = Math.min(15, pop(3) * 2);
  const finish = Math.max(0, Math.min(3, pop(2)));
  const cockpitStyle = Math.max(0, Math.min(7, pop(2)));
  const armorGreebles = migrate3To15(pop(2));
  const ventStyle = migrate3To15(pop(2));
  const antennaStyle = migrate3To15(pop(2));
  const finStyle = migrate3To15(pop(2));
  const thrusterDensity = migrate3To15(pop(2));
  const scaleStep = Math.max(0, Math.min(40, pop(6)));
  const thrusterTintIndex = Math.max(0, Math.min(7, pop(3)));
  const accentInt = pop(24);
  const primaryInt = pop(24);
  return {
    detailSeed: 4096,
    primaryColor: intToHex(primaryInt),
    armorColor: '#5C687A',
    accentColor: intToHex(accentInt),
    liveryPattern: 0,
    thrusterTintIndex,
    scale: Number((SHIP_SCALE_MIN + scaleStep * SHIP_SCALE_STEP).toFixed(2)),
    thrusterDensity,
    finStyle,
    antennaStyle,
    ventStyle,
    armorGreebles,
    hullLights,
    cockpitStyle,
    finish,
    textureWear,
    panelDetail,
    hullSmooth,
  };
}

/**
 * Full-resolution 24×24 Ultra numeric encoder for local & Firestore cloud save:
 * - '0' for default Éole-X hero ship
 * - '4' + 389 decimal digits (1290 bits exact, fits Firestore maxLength 400)
 */
export function encodeShipCode(bp: CustomShipBlueprint): string {
  if (bp.mode !== 'custom') return '0';
  const G = getBlueprintGridSize(bp);
  const top24 = enforceSymmetry(resampleGrid(bp.top, G, SHIP_GRID), SHIP_GRID);
  const front24 = enforceSymmetry(resampleGrid(bp.front, G, SHIP_GRID), SHIP_GRID);
  const side24 = resampleGrid(bp.side, G, SHIP_GRID);

  let bits = pushHeaderBitsV4(bp);

  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (top24[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (front24[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  for (let i = 0; i < SHIP_GRID * SHIP_GRID; i++) {
    bits = (bits << 1n) | (side24[i] ? 1n : 0n);
  }

  return `4${bits.toString(10).padStart(CUSTOM_SHIP_DIGITS_V4, '0')}`;
}

/**
 * Compact numeric encoder for live relay (130 chars => fits 256-digit cloud slot):
 * - '0' for default Éole-X
 * - '5' + 129 decimal digits (full 138-bit header + 12×12 silhouette = 426 bits)
 */
export function encodeCloudShipCode(bp: CustomShipBlueprint): string {
  if (bp.mode !== 'custom') return '0';
  const G = getBlueprintGridSize(bp);
  const top12 = resampleGrid(enforceSymmetry(bp.top, G), G, LEGACY_GRID);
  const front12 = resampleGrid(enforceSymmetry(bp.front, G), G, LEGACY_GRID);
  const side12 = resampleGrid(bp.side, G, LEGACY_GRID);

  let bits = pushHeaderBitsV4(bp);

  for (let r = 0; r < LEGACY_GRID; r++) {
    for (let c = 0; c < LEGACY_HALF; c++) {
      bits = (bits << 1n) | (top12[r * LEGACY_GRID + c] ? 1n : 0n);
    }
  }
  for (let r = 0; r < LEGACY_GRID; r++) {
    for (let c = 0; c < LEGACY_HALF; c++) {
      bits = (bits << 1n) | (front12[r * LEGACY_GRID + c] ? 1n : 0n);
    }
  }
  for (let i = 0; i < LEGACY_GRID * LEGACY_GRID; i++) {
    bits = (bits << 1n) | (side12[i] ? 1n : 0n);
  }

  return `5${bits.toString(10).padStart(CLOUD_SHIP_DIGITS_V5, '0')}`;
}

/** Single canonical shipCode regex shared with firestore.rules, firebase-blueprint.json, firebaseSync.ts, and turbowarpCloud.ts. */
export const UNIFIED_SHIP_CODE_REGEX = /^(0|1[0-9]{107}|2[0-9]{371}|3[0-9]{111}|4[0-9]{389}|5[0-9]{129})$/;
/** Maximum shipCode length that fits inside TurboWarp's 256-digit cloud variable (120 header + 6 combat suffix). */
export const TURBOWARP_MAX_SHIP_CODE_LENGTH = 130;

export function isValidShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return UNIFIED_SHIP_CODE_REGEX.test(code);
}

export function isValidFirestoreShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return UNIFIED_SHIP_CODE_REGEX.test(code);
}

export function isValidCloudShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return UNIFIED_SHIP_CODE_REGEX.test(code) && code.length <= TURBOWARP_MAX_SHIP_CODE_LENGTH;
}

/** Decodes v4 (24×24 Ultra), v5 (live cloud Ultra), and legacy v1/v2/v3 pure-digit codes. */
export function decodeShipCode(code: string | null | undefined): CustomShipBlueprint {
  if (!code || code === '0') return createDefaultBlueprint();

  try {
    // v4: full 24×24 Ultra HD
    if (/^4\d{389}$/.test(code)) {
      let bits = BigInt(code.slice(1));
      const popBit = (): boolean => {
        const b = (bits & 1n) === 1n;
        bits >>= 1n;
        return b;
      };
      const side = emptyGrid(SHIP_GRID);
      for (let i = SHIP_GRID * SHIP_GRID - 1; i >= 0; i--) side[i] = popBit();
      const front = emptyGrid(SHIP_GRID);
      for (let r = SHIP_GRID - 1; r >= 0; r--) {
        for (let c = SHIP_HALF - 1; c >= 0; c--) {
          const v = popBit();
          front[r * SHIP_GRID + c] = v;
          front[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = v;
        }
      }
      const top = emptyGrid(SHIP_GRID);
      for (let r = SHIP_GRID - 1; r >= 0; r--) {
        for (let c = SHIP_HALF - 1; c >= 0; c--) {
          const v = popBit();
          top[r * SHIP_GRID + c] = v;
          top[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = v;
        }
      }
      const header = popHeaderBitsV4(bits);
      return { mode: 'custom', presetName: 'Personnalisé', top, side, front, ...header };
    }

    // v5: live TurboWarp Cloud Ultra relay
    if (/^5\d{129}$/.test(code)) {
      let bits = BigInt(code.slice(1));
      const popBit = (): boolean => {
        const b = (bits & 1n) === 1n;
        bits >>= 1n;
        return b;
      };
      const side12 = emptyGrid(LEGACY_GRID);
      for (let i = LEGACY_GRID * LEGACY_GRID - 1; i >= 0; i--) side12[i] = popBit();
      const front12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const v = popBit();
          front12[r * LEGACY_GRID + c] = v;
          front12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = v;
        }
      }
      const top12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const v = popBit();
          top12[r * LEGACY_GRID + c] = v;
          top12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = v;
        }
      }
      const header = popHeaderBitsV4(bits);
      return {
        mode: 'custom',
        presetName: 'Allié',
        top: upscale12To24(top12),
        side: upscale12To24(side12),
        front: upscale12To24(front12),
        ...header,
      };
    }

    // Legacy v2: 24×24
    if (/^2\d{371}$/.test(code)) {
      let bits = BigInt(code.slice(1));
      const popBit = (): boolean => {
        const b = (bits & 1n) === 1n;
        bits >>= 1n;
        return b;
      };
      const side = emptyGrid(SHIP_GRID);
      for (let i = SHIP_GRID * SHIP_GRID - 1; i >= 0; i--) side[i] = popBit();
      const front = emptyGrid(SHIP_GRID);
      for (let r = SHIP_GRID - 1; r >= 0; r--) {
        for (let c = SHIP_HALF - 1; c >= 0; c--) {
          const v = popBit();
          front[r * SHIP_GRID + c] = v;
          front[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = v;
        }
      }
      const top = emptyGrid(SHIP_GRID);
      for (let r = SHIP_GRID - 1; r >= 0; r--) {
        for (let c = SHIP_HALF - 1; c >= 0; c--) {
          const v = popBit();
          top[r * SHIP_GRID + c] = v;
          top[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = v;
        }
      }
      return { mode: 'custom', presetName: 'Personnalisé', top, side, front, ...popLegacyHeaderBitsV2(bits) };
    }

    // Legacy v3: cloud relay
    if (/^3\d{111}$/.test(code)) {
      let bits = BigInt(code.slice(1));
      const popBit = (): boolean => {
        const b = (bits & 1n) === 1n;
        bits >>= 1n;
        return b;
      };
      const side12 = emptyGrid(LEGACY_GRID);
      for (let i = LEGACY_GRID * LEGACY_GRID - 1; i >= 0; i--) side12[i] = popBit();
      const front12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const v = popBit();
          front12[r * LEGACY_GRID + c] = v;
          front12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = v;
        }
      }
      const top12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const v = popBit();
          top12[r * LEGACY_GRID + c] = v;
          top12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = v;
        }
      }
      return {
        mode: 'custom',
        presetName: 'Allié',
        top: upscale12To24(top12),
        side: upscale12To24(side12),
        front: upscale12To24(front12),
        ...popLegacyHeaderBitsV2(bits),
      };
    }

    // Legacy v1: 12×12
    if (/^1\d{107}$/.test(code)) {
      let bits = BigInt(code.slice(1));
      const popBit = (): boolean => {
        const b = (bits & 1n) === 1n;
        bits >>= 1n;
        return b;
      };
      const popBits = (width: number): number => {
        const mask = (1n << BigInt(width)) - 1n;
        const val = Number(bits & mask);
        bits >>= BigInt(width);
        return val;
      };
      const side12 = emptyGrid(LEGACY_GRID);
      for (let i = LEGACY_GRID * LEGACY_GRID - 1; i >= 0; i--) side12[i] = popBit();
      const front12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const val = popBit();
          front12[r * LEGACY_GRID + c] = val;
          front12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = val;
        }
      }
      const top12 = emptyGrid(LEGACY_GRID);
      for (let r = LEGACY_GRID - 1; r >= 0; r--) {
        for (let c = LEGACY_HALF - 1; c >= 0; c--) {
          const val = popBit();
          top12[r * LEGACY_GRID + c] = val;
          top12[r * LEGACY_GRID + (LEGACY_GRID - 1 - c)] = val;
        }
      }
      const finish = Math.max(0, Math.min(3, popBits(2)));
      const ventStyle = migrate3To15(popBits(2));
      const finStyle = migrate3To15(popBits(2));
      const thrusterDensity = migrate3To15(popBits(2));
      const scaleStep = Math.max(0, Math.min(40, popBits(6)));
      const thrusterTintIndex = Math.max(0, Math.min(7, popBits(3)));
      const accentInt = popBits(24);
      const primaryInt = popBits(24);
      return {
        mode: 'custom',
        presetName: 'Personnalisé',
        top: upscale12To24(top12),
        side: upscale12To24(side12),
        front: upscale12To24(front12),
        detailSeed: 4096,
        primaryColor: intToHex(primaryInt),
        armorColor: '#5C687A',
        accentColor: intToHex(accentInt),
        liveryPattern: 0,
        thrusterTintIndex,
        scale: Number((SHIP_SCALE_MIN + scaleStep * SHIP_SCALE_STEP).toFixed(2)),
        thrusterDensity,
        finStyle,
        antennaStyle: finStyle,
        ventStyle,
        armorGreebles: 8,
        hullLights: 10,
        cockpitStyle: 1,
        finish,
        textureWear: finish === 3 ? 9 : 4,
        panelDetail: 5,
        hullSmooth: 2,
      };
    }
  } catch {
    return createDefaultBlueprint();
  }

  return createDefaultBlueprint();
}

export interface VoxelConnectivityReport {
  isValid: boolean;
  hasEmptyHull: boolean;
  componentCount: number;
  voxelCount: number;
  mainVoxelCount: number;
  detachedVoxelCount: number;
  /** 2D projection flags marking cells that belong ONLY to detached floating islands. */
  detachedTop: boolean[];
  detachedSide: boolean[];
  detachedFront: boolean[];
}

/**
 * Exact 3D 6-connected component check on the carved 24×24×24 ship hull.
 * Identifies any detached floating voxel islands so the Hangar can highlight and block them.
 */
export function analyzeVoxelConnectivity(bp: CustomShipBlueprint): VoxelConnectivityReport {
  const G = getBlueprintGridSize(bp);
  const maskLen = G * G;
  if (bp.mode !== 'custom') {
    return {
      isValid: true,
      hasEmptyHull: false,
      componentCount: 1,
      voxelCount: 1080,
      mainVoxelCount: 1080,
      detachedVoxelCount: 0,
      detachedTop: new Array<boolean>(maskLen).fill(false),
      detachedSide: new Array<boolean>(maskLen).fill(false),
      detachedFront: new Array<boolean>(maskLen).fill(false),
    };
  }

  const total = G * G * G;
  const occ = new Uint8Array(total);
  const compId = new Int32Array(total);
  let voxelCount = 0;

  for (let iy = 0; iy < G; iy++) {
    for (let iz = 0; iz < G; iz++) {
      if (!bp.side[iy * G + iz]) continue;
      for (let ix = 0; ix < G; ix++) {
        if (bp.top[iz * G + ix] && bp.front[iy * G + ix]) {
          occ[iy * G * G + iz * G + ix] = 1;
          voxelCount += 1;
        }
      }
    }
  }

  if (voxelCount === 0) {
    return {
      isValid: false,
      hasEmptyHull: true,
      componentCount: 0,
      voxelCount: 0,
      mainVoxelCount: 0,
      detachedVoxelCount: 0,
      detachedTop: new Array<boolean>(maskLen).fill(false),
      detachedSide: new Array<boolean>(maskLen).fill(false),
      detachedFront: new Array<boolean>(maskLen).fill(false),
    };
  }

  const queue = new Int32Array(voxelCount);
  let nextComp = 0;
  let mainComp = 1;
  let mainSize = 0;

  for (let i = 0; i < total; i++) {
    if (!occ[i] || compId[i] !== 0) continue;
    nextComp += 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    compId[i] = nextComp;

    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % G;
      const cz = Math.floor(cur / G) % G;
      const cy = Math.floor(cur / (G * G));

      if (cx > 0 && occ[cur - 1] && compId[cur - 1] === 0) {
        compId[cur - 1] = nextComp;
        queue[tail++] = cur - 1;
      }
      if (cx + 1 < G && occ[cur + 1] && compId[cur + 1] === 0) {
        compId[cur + 1] = nextComp;
        queue[tail++] = cur + 1;
      }
      if (cz > 0 && occ[cur - G] && compId[cur - G] === 0) {
        compId[cur - G] = nextComp;
        queue[tail++] = cur - G;
      }
      if (cz + 1 < G && occ[cur + G] && compId[cur + G] === 0) {
        compId[cur + G] = nextComp;
        queue[tail++] = cur + G;
      }
      if (cy > 0 && occ[cur - G * G] && compId[cur - G * G] === 0) {
        compId[cur - G * G] = nextComp;
        queue[tail++] = cur - G * G;
      }
      if (cy + 1 < G && occ[cur + G * G] && compId[cur + G * G] === 0) {
        compId[cur + G * G] = nextComp;
        queue[tail++] = cur + G * G;
      }
    }

    if (tail > mainSize) {
      mainSize = tail;
      mainComp = nextComp;
    }
  }

  const detachedVoxelCount = voxelCount - mainSize;
  const mainTop = new Uint8Array(maskLen);
  const mainSide = new Uint8Array(maskLen);
  const mainFront = new Uint8Array(maskLen);
  const detTop = new Uint8Array(maskLen);
  const detSide = new Uint8Array(maskLen);
  const detFront = new Uint8Array(maskLen);

  if (detachedVoxelCount > 0) {
    for (let iy = 0; iy < G; iy++) {
      for (let iz = 0; iz < G; iz++) {
        for (let ix = 0; ix < G; ix++) {
          const cid = compId[iy * G * G + iz * G + ix];
          if (cid === 0) continue;
          if (cid === mainComp) {
            mainTop[iz * G + ix] = 1;
            mainSide[iy * G + iz] = 1;
            mainFront[iy * G + ix] = 1;
          } else {
            detTop[iz * G + ix] = 1;
            detSide[iy * G + iz] = 1;
            detFront[iy * G + ix] = 1;
          }
        }
      }
    }
  }

  // Flag any 2D cell that projects detached voxels without supporting the main hull
  const detachedTop = new Array<boolean>(maskLen);
  const detachedSide = new Array<boolean>(maskLen);
  const detachedFront = new Array<boolean>(maskLen);
  for (let i = 0; i < maskLen; i++) {
    detachedTop[i] = Boolean(detTop[i] && !mainTop[i]);
    detachedSide[i] = Boolean(detSide[i] && !mainSide[i]);
    detachedFront[i] = Boolean(detFront[i] && !mainFront[i]);
  }

  return {
    isValid: nextComp === 1,
    hasEmptyHull: false,
    componentCount: nextComp,
    voxelCount,
    mainVoxelCount: mainSize,
    detachedVoxelCount,
    detachedTop,
    detachedSide,
    detachedFront,
  };
}

/** Keeps only the largest 6-connected hull component and removes floating pixels on all 3 masks. */
export function pruneDetachedVoxels(bp: CustomShipBlueprint): CustomShipBlueprint {
  if (bp.mode !== 'custom') return bp;
  const G = getBlueprintGridSize(bp);
  const total = G * G * G;
  const occ = new Uint8Array(total);
  const compId = new Int32Array(total);
  let voxelCount = 0;

  for (let iy = 0; iy < G; iy++) {
    for (let iz = 0; iz < G; iz++) {
      if (!bp.side[iy * G + iz]) continue;
      for (let ix = 0; ix < G; ix++) {
        if (bp.top[iz * G + ix] && bp.front[iy * G + ix]) {
          occ[iy * G * G + iz * G + ix] = 1;
          voxelCount += 1;
        }
      }
    }
  }
  if (voxelCount === 0) return bp;

  const queue = new Int32Array(voxelCount);
  let nextComp = 0;
  let mainComp = 1;
  let mainSize = 0;
  for (let i = 0; i < total; i++) {
    if (!occ[i] || compId[i] !== 0) continue;
    nextComp += 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    compId[i] = nextComp;
    while (head < tail) {
      const cur = queue[head++];
      const cx = cur % G;
      const cz = Math.floor(cur / G) % G;
      const cy = Math.floor(cur / (G * G));
      if (cx > 0 && occ[cur - 1] && compId[cur - 1] === 0) { compId[cur - 1] = nextComp; queue[tail++] = cur - 1; }
      if (cx + 1 < G && occ[cur + 1] && compId[cur + 1] === 0) { compId[cur + 1] = nextComp; queue[tail++] = cur + 1; }
      if (cz > 0 && occ[cur - G] && compId[cur - G] === 0) { compId[cur - G] = nextComp; queue[tail++] = cur - G; }
      if (cz + 1 < G && occ[cur + G] && compId[cur + G] === 0) { compId[cur + G] = nextComp; queue[tail++] = cur + G; }
      if (cy > 0 && occ[cur - G * G] && compId[cur - G * G] === 0) { compId[cur - G * G] = nextComp; queue[tail++] = cur - G * G; }
      if (cy + 1 < G && occ[cur + G * G] && compId[cur + G * G] === 0) { compId[cur + G * G] = nextComp; queue[tail++] = cur + G * G; }
    }
    if (tail > mainSize) {
      mainSize = tail;
      mainComp = nextComp;
    }
  }

  const nextTop = new Array<boolean>(G * G).fill(false);
  const nextSide = new Array<boolean>(G * G).fill(false);
  const nextFront = new Array<boolean>(G * G).fill(false);
  for (let iy = 0; iy < G; iy++) {
    for (let iz = 0; iz < G; iz++) {
      for (let ix = 0; ix < G; ix++) {
        if (compId[iy * G * G + iz * G + ix] !== mainComp) continue;
        nextTop[iz * G + ix] = true;
        nextSide[iy * G + iz] = true;
        nextFront[iy * G + ix] = true;
      }
    }
  }

  return {
    ...cloneBlueprint(bp),
    gridSize: G,
    top: enforceSymmetry(nextTop, G),
    side: nextSide,
    front: enforceSymmetry(nextFront, G),
  };
}

export interface CustomShipMetrics {
  scale: number;
  gridSize: number;
  camBack: number;
  camUp: number;
  camLookUp: number;
  cockpitY: number;
  boundingRadius: number;
  voxels: number;
  fillRatio: number;
  blasterCount: number; // 2..16 forward cannons scaling with ship size
  maxBlasterCap: number;
  blasterCapped: boolean;
  blasterCaliber: number; // visual & plasma punch multiplier (0.85..3.2)
  turretCount: number; // 0..8 rotating 360° auto-tracking turrets on larger vessels
  isCarrier: boolean;
  fighterBayCapacity: number; // 0, 2, 4, or 6 embarked escort fighters
  missileSlots: number; // 2..12 capped at MAX_SHIP_MISSILES
  widthMeters: number;
  heightMeters: number;
  lengthMeters: number;
  /** Physical metrics derived directly from sculpted shape, volume, inertia & scale. */
  massTons: number;
  inertiaFactor: number;
  slenderness: number;
  topSpeedMult: number;
  accelMult: number;
  maneuverMult: number;
  hullArmorMult: number;
  shieldCapacityMult: number;
  dpsEstimate: number;
}

export function computeShipMetrics(bp: CustomShipBlueprint): CustomShipMetrics {
  if (bp.mode !== 'custom') {
    return {
      scale: 1,
      gridSize: SHIP_GRID,
      camBack: 33.0,
      camUp: 9.6,
      camLookUp: 5.8,
      cockpitY: 1.18,
      boundingRadius: 7.5,
      voxels: 1080,
      fillRatio: 0.078,
      blasterCount: 2,
      maxBlasterCap: MAX_SHIP_BLASTERS,
      blasterCapped: false,
      blasterCaliber: 1.0,
      turretCount: 0,
      isCarrier: false,
      fighterBayCapacity: 0,
      missileSlots: 2,
      widthMeters: 10.6,
      heightMeters: 4.2,
      lengthMeters: 13.8,
      massTons: 62,
      inertiaFactor: 1.0,
      slenderness: 1.86,
      topSpeedMult: 1.0,
      accelMult: 1.0,
      maneuverMult: 1.0,
      hullArmorMult: 1.0,
      shieldCapacityMult: 1.0,
      dpsEstimate: 151,
    };
  }

  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, bp.scale));
  const axis = getShipAxisScales(s);
  const G = getBlueprintGridSize(bp);
  let voxels = 0;
  let minX = G, maxX = -1;
  let minY = G, maxY = -1;
  let minZ = G, maxZ = -1;
  let sumX = 0, sumY = 0, sumZ = 0;

  for (let iy = 0; iy < G; iy++) {
    for (let iz = 0; iz < G; iz++) {
      if (!bp.side[iy * G + iz]) continue;
      for (let ix = 0; ix < G; ix++) {
        if (bp.top[iz * G + ix] && bp.front[iy * G + ix]) {
          voxels += 1;
          sumX += ix;
          sumY += iy;
          sumZ += iz;
          if (ix < minX) minX = ix;
          if (ix > maxX) maxX = ix;
          if (iy < minY) minY = iy;
          if (iy > maxY) maxY = iy;
          if (iz < minZ) minZ = iz;
          if (iz > maxZ) maxZ = iz;
        }
      }
    }
  }

  const totalCells = G * G * G;
  const fillRatio = voxels > 0 ? voxels / totalCells : 0.025;
  const baseCell = SHIP_CUBE_METERS / G;
  const cellX = baseCell * axis.sx;
  const cellY = baseCell * axis.sy;
  const cellZ = baseCell * axis.sz;
  const widthMeters = maxX >= minX ? (maxX - minX + 1) * cellX : 4.2 * axis.sx;
  const heightMeters = maxY >= minY ? (maxY - minY + 1) * cellY : 2.1 * axis.sy;
  const lengthMeters = maxZ >= minZ ? (maxZ - minZ + 1) * cellZ : 6.3 * axis.sz;

  // Compute exact moment of inertia distribution from occupied 3D voxels around center of mass
  let inertiaSum = 0;
  if (voxels > 0) {
    const comX = sumX / voxels;
    const comY = sumY / voxels;
    const comZ = sumZ / voxels;
    for (let iy = 0; iy < G; iy++) {
      for (let iz = 0; iz < G; iz++) {
        if (!bp.side[iy * G + iz]) continue;
        for (let ix = 0; ix < G; ix++) {
          if (bp.top[iz * G + ix] && bp.front[iy * G + ix]) {
            const dx = (ix - comX) * cellX;
            const dy = (iy - comY) * cellY;
            const dz = (iz - comZ) * cellZ;
            inertiaSum += dx * dx + dy * dy * 1.15 + dz * dz;
          }
        }
      }
    }
  }
  const rmsRadiusMeters = voxels > 0 ? Math.sqrt(inertiaSum / voxels) : 5.5 * baseCell * s;
  const inertiaFactor = Math.max(0.45, Math.min(28.0, rmsRadiusMeters / 4.2));

  // Real physical mass (metric tons) driven by sculpted elongated volume m³
  const volumeM3 = Math.max(6, voxels * cellX * cellY * cellZ);
  const massTons = Math.max(12, Math.round(volumeM3 * 0.42 + (bp.armorGreebles / DETAIL_MAX) * 8 * s));
  const refMass = 62;
  const massRatio = Math.max(0.22, massTons / refMass);

  // Aerodynamic/streamline ratio: elongated sleek hulls fly cleaner than squat blocks
  const crossSectionAvg = Math.max(1.2, (widthMeters + heightMeters) * 0.5);
  const slenderness = Math.max(0.55, Math.min(4.8, lengthMeters / crossSectionAvg));
  const aeroBonus = Math.max(0.86, Math.min(1.16, 0.86 + (slenderness - 0.85) * 0.11));

  // Propulsion slider subtly compensates for heavy builds while preserving realistic capital-ship inertia
  const thrusterPowerFactor = 0.88 + (bp.thrusterDensity / DETAIL_MAX) * 0.24;

  // Rebalanced size trade-off:
  // - Small agile fighters: high speed, fast turn rate, small hitbox, competitive DPS.
  // - Large ships/carriers: moderate armor/shield advantage (max ~2.45x / ~2.15x instead of 12x / 9x),
  //   distinctly heavier handling, and point-defense turrets/fighters that support without overpowering.
  const scaleWeight = Math.max(1, s);
  const topSpeedMult = Math.max(
    0.42,
    Math.min(1.28, Math.pow(refMass / massTons, 0.13) * aeroBonus * (0.94 + thrusterPowerFactor * 0.08)),
  );
  const accelMult = Math.max(
    0.30,
    Math.min(1.32, Math.pow(refMass / massTons, 0.18) * thrusterPowerFactor),
  );
  const maneuverMult = Math.max(
    0.22,
    Math.min(1.36, Math.pow(1 / Math.max(0.45, inertiaFactor), 0.30) * Math.pow(1 / Math.max(0.45, scaleWeight * 0.65), 0.22)),
  );
  const hullArmorMult =
    massRatio < 1
      ? Math.max(0.78, Math.pow(massRatio, 0.14))
      : Math.min(2.45, 1 + Math.log1p((massRatio - 1) * 0.35) * 0.22);
  const shieldCapacityMult =
    massRatio < 1
      ? Math.max(0.84, Math.pow(massRatio, 0.12))
      : Math.min(2.15, 1 + Math.log1p((massRatio - 1) * 0.32) * 0.18);

  // Capital-scale arsenal: 2..16 forward blasters + 0..8 point-defense turrets (balanced output)
  const volFactor = Math.pow(Math.max(0.02, fillRatio), 0.38);
  const sizeScore = volFactor * Math.sqrt(s);
  const rawPairs =
    s >= 18 ? 8 :
    s >= 12 ? 7 :
    s >= 8 ? 6 :
    s >= 5 ? 5 :
    sizeScore >= 1.18 ? 4 :
    sizeScore >= 0.82 ? 3 :
    sizeScore >= 0.48 ? 2 : 1;
  const rawDesiredBlasters = rawPairs * 2;
  const blasterCount = Math.max(MIN_SHIP_BLASTERS, Math.min(MAX_SHIP_BLASTERS, rawDesiredBlasters));
  const blasterCapped = rawDesiredBlasters > MAX_SHIP_BLASTERS;
  const blasterCaliber = Math.max(0.85, Math.min(2.35, 0.78 + Math.pow(s, 0.34) * 0.38));
  const turretCount =
    s >= 18 ? 8 :
    s >= 11 ? 6 :
    s >= 6 ? 4 :
    s >= 2.8 ? 2 : 0;
  const fighterBayCapacity = getCarrierCapacity(bp);
  const isCarrier = fighterBayCapacity > 0;
  const missileSlots = Math.max(2, Math.min(6, 2 + Math.round(Math.log1p(Math.max(0, s - 1)) * 1.15)));

  // Balanced DPS estimate matching CombatWorld salvo math + point-defense turrets
  const pairCount = Math.floor(blasterCount / 2);
  const dpsEstimate = Math.round(18 * (1.55 + (pairCount - 1) * 0.085) * 5.4 * 0.56 + turretCount * 4.2);

  const halfDiag = 0.5 * Math.hypot(widthMeters, heightMeters, lengthMeters);
  const boundingRadius = Math.max(5.5 * Math.min(axis.sx, axis.sz), halfDiag * 1.04);
  const smallFloor = Math.min(1.2, s);
  const camBack = Math.max(
    30.5 * Math.pow(s, 0.86),
    lengthMeters * 1.42 + widthMeters * 0.78 + heightMeters * 0.62 + 7.2 * smallFloor,
  );
  const camUp = Math.max(
    9.4 * Math.pow(s, 0.82),
    heightMeters * 1.15 + lengthMeters * 0.20 + widthMeters * 0.08 + 3.6 * smallFloor,
    camBack * 0.275,
  );
  const camLookUp = camUp * 0.62;
  const cockpitY = heightMeters * 0.52 + 0.45;

  return {
    scale: s,
    gridSize: G,
    camBack,
    camUp,
    camLookUp,
    cockpitY,
    boundingRadius,
    voxels,
    fillRatio,
    blasterCount,
    maxBlasterCap: MAX_SHIP_BLASTERS,
    blasterCapped,
    blasterCaliber,
    turretCount,
    isCarrier,
    fighterBayCapacity,
    missileSlots,
    widthMeters,
    heightMeters,
    lengthMeters,
    massTons,
    inertiaFactor,
    slenderness,
    topSpeedMult,
    accelMult,
    maneuverMult,
    hullArmorMult,
    shieldCapacityMult,
    dpsEstimate,
  };
}

function hydrateMask(arr: unknown, fallback: boolean[], targetSize?: number): boolean[] {
  if (!Array.isArray(arr)) return fallback.slice();
  const len = arr.length;
  const dim = Math.round(Math.sqrt(len));
  if (dim * dim === len && dim >= LEGACY_GRID && dim <= SHIP_GRID_MAX) {
    const clean = arr.map(Boolean);
    if (targetSize && dim !== targetSize) return resampleGrid(clean, dim, targetSize);
    if (dim === LEGACY_GRID) return upscale12To24(clean);
    return clean;
  }
  return fallback.slice();
}

export function parseShipBlueprintObject(
  rawObj: unknown,
  isLegacy = false,
): CustomShipBlueprint | null {
  if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) return null;
  const parsed = rawObj as Partial<CustomShipBlueprint>;
  if (parsed.mode !== 'custom') return null;

  const def = SHIP_PRESETS.catamaran;
  const norm15 = (val: unknown, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return isLegacy ? migrate3To15(n) : Math.max(0, Math.min(DETAIL_MAX, n | 0));
  };
  const scale = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, Number(parsed.scale ?? 1)));
  const inferredDim = Array.isArray(parsed.top) ? Math.round(Math.sqrt(parsed.top.length)) : SHIP_GRID;
  const gridSize =
    typeof parsed.gridSize === 'number' && Number.isFinite(parsed.gridSize)
      ? Math.max(SHIP_GRID_MIN, Math.min(SHIP_GRID_MAX, Math.round(parsed.gridSize)))
      : inferredDim >= SHIP_GRID_MIN && inferredDim <= SHIP_GRID_MAX
        ? inferredDim
        : SHIP_GRID;
  return {
    mode: 'custom',
    presetName: String(parsed.presetName ?? 'Personnalisé').slice(0, 24),
    gridSize,
    isCarrier: Boolean(parsed.isCarrier) || scale >= 12,
    top: enforceSymmetry(hydrateMask(parsed.top, def.top, gridSize), gridSize),
    side: hydrateMask(parsed.side, def.side, gridSize),
    front: enforceSymmetry(hydrateMask(parsed.front, def.front, gridSize), gridSize),
    detailSeed: Math.max(0, Math.min(SEED_MAX, Number(parsed.detailSeed ?? def.detailSeed) | 0)),
    primaryColor: clampHexColor(String(parsed.primaryColor ?? def.primaryColor), def.primaryColor),
    armorColor: clampHexColor(String(parsed.armorColor ?? def.armorColor), def.armorColor),
    accentColor: clampHexColor(String(parsed.accentColor ?? def.accentColor), def.accentColor),
    liveryPattern: Math.max(0, Math.min(7, Number(parsed.liveryPattern ?? 0) | 0)),
    thrusterTintIndex: Math.max(0, Math.min(7, Number(parsed.thrusterTintIndex ?? 0) | 0)),
    scale,
    thrusterDensity: norm15(parsed.thrusterDensity, def.thrusterDensity),
    finStyle: norm15(parsed.finStyle, def.finStyle),
    antennaStyle: norm15(parsed.antennaStyle, def.antennaStyle),
    ventStyle: norm15(parsed.ventStyle, def.ventStyle),
    armorGreebles: norm15(parsed.armorGreebles, def.armorGreebles),
    hullLights: norm15(parsed.hullLights, def.hullLights),
    cockpitStyle: Math.max(0, Math.min(7, Number(parsed.cockpitStyle ?? def.cockpitStyle) | 0)),
    finish: Math.max(0, Math.min(3, Number(parsed.finish ?? def.finish) | 0)),
    textureWear: isLegacy
      ? Math.min(15, Math.max(0, Number(parsed.textureWear ?? 2) | 0) * 2)
      : Math.max(0, Math.min(DETAIL_MAX, Number(parsed.textureWear ?? def.textureWear) | 0)),
    panelDetail: isLegacy
      ? Math.min(7, Math.max(0, Number(parsed.panelDetail ?? 2) | 0) * 2 + 1)
      : Math.max(0, Math.min(7, Number(parsed.panelDetail ?? def.panelDetail) | 0)),
    hullSmooth: Math.max(0, Math.min(3, Number(parsed.hullSmooth ?? def.hullSmooth) | 0)),
  };
}

export function loadLocalShipBlueprint(): CustomShipBlueprint {
  try {
    const rawV5 = localStorage.getItem(LOCAL_SHIP_KEY_V5);
    const rawV4 = localStorage.getItem(LOCAL_SHIP_KEY);
    const raw = rawV5 ?? rawV4 ?? localStorage.getItem(LEGACY_LOCAL_V2_KEY) ?? localStorage.getItem(LEGACY_LOCAL_V1_KEY);
    if (!raw) return createDefaultBlueprint();
    const parsed = JSON.parse(raw) as unknown;
    const isLegacy = !rawV5 && !rawV4;
    const bp = parseShipBlueprintObject(parsed, isLegacy);
    if (bp) return bp;
  } catch {
    // ignore storage errors
  }
  return createDefaultBlueprint();
}

export function saveLocalShipBlueprint(bp: CustomShipBlueprint): void {
  try {
    const serialized = JSON.stringify(bp);
    localStorage.setItem(LOCAL_SHIP_KEY_V5, serialized);
    // Keep v4 slot updated too only when 24×24 so legacy sessions stay seamless
    if (getBlueprintGridSize(bp) === SHIP_GRID) {
      localStorage.setItem(LOCAL_SHIP_KEY, serialized);
    }
  } catch {
    // ignore storage errors
  }
}
