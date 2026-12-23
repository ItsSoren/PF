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

export const SHIP_GRID = 24;
export const SHIP_HALF = SHIP_GRID / 2; // 12 mirrored columns on Top & Front
export const SHIP_CUBE_METERS = 12.6; // Strict 1:1:1 isotropic cube base (DX = DY = DZ = 0.525 m)
export const LEGACY_GRID = 12;
export const LEGACY_HALF = 6;
export const SHIP_SCALE_MIN = 0.5;
export const SHIP_SCALE_MAX = 2.5;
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
export const MAX_SHIP_BLASTERS = 8;
export const MAX_SHIP_MISSILES = 6;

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

export type ShipViewAxis = 'top' | 'side' | 'front';
export type ShipPresetKey = 'eolex' | 'catamaran' | 'arrow' | 'delta' | 'corvette' | 'monolith';

export interface CustomShipBlueprint {
  /** 'default' uses the hand-crafted Éole-X model; 'custom' sculpts the 24×24 3-axis ship. */
  mode: 'default' | 'custom';
  /** Display name (local only). */
  presetName: string;
  /** 24×24 boolean grids stored row-major (length 576). */
  top: boolean[];   // row = z (0 nose .. 23 tail), col = x (0 left .. 23 right)
  side: boolean[];  // row = y (0 top .. 23 bottom), col = z (0 nose .. 23 tail)
  front: boolean[]; // row = y (0 top .. 23 bottom), col = x (0 left .. 23 right)
  /** Procedural seed (0..65535) driving placements, piece variants, pipe routes & livery patterns. */
  detailSeed: number;
  /** 3 independent aerospace colors. */
  primaryColor: string; // Coque principale
  armorColor: string;   // Blindage secondaire / ponts / nacelles
  accentColor: string;  // Livrée / bandes / pinces / pointes
  liveryPattern: number; // 0..7
  thrusterTintIndex: number; // 0..7
  scale: number;             // 0.5..2.5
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
}

const LOCAL_SHIP_KEY = 'astraea_custom_ship_v4';
const LEGACY_LOCAL_V2_KEY = 'astraea_custom_ship_v2';
const LEGACY_LOCAL_V1_KEY = 'astraea_custom_ship_v1';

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

export function enforceSymmetry(grid: boolean[]): boolean[] {
  const out = grid.slice();
  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      const val = Boolean(out[r * SHIP_GRID + c]);
      out[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = val;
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
  const grid = next[axis];
  const rStart = brushSize === 1 ? row : brushSize === 2 ? row : row - 1;
  const rEnd = brushSize === 1 ? row : brushSize === 2 ? row + 1 : row + 1;
  const cStart = brushSize === 1 ? col : brushSize === 2 ? col : col - 1;
  const cEnd = brushSize === 1 ? col : brushSize === 2 ? col + 1 : col + 1;

  for (let r = rStart; r <= rEnd; r++) {
    if (r < 0 || r >= SHIP_GRID) continue;
    for (let c = cStart; c <= cEnd; c++) {
      if (c < 0 || c >= SHIP_GRID) continue;
      grid[r * SHIP_GRID + c] = value;
      if (mirrorX && (axis === 'top' || axis === 'front')) {
        grid[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = value;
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
  const grid = next[axis];

  const stamp = (row: number, col: number) => {
    const rStart = brushSize === 1 ? row : brushSize === 2 ? row : row - 1;
    const rEnd = brushSize === 1 ? row : brushSize === 2 ? row + 1 : row + 1;
    const cStart = brushSize === 1 ? col : brushSize === 2 ? col : col - 1;
    const cEnd = brushSize === 1 ? col : brushSize === 2 ? col + 1 : col + 1;
    for (let r = rStart; r <= rEnd; r++) {
      if (r < 0 || r >= SHIP_GRID) continue;
      for (let c = cStart; c <= cEnd; c++) {
        if (c < 0 || c >= SHIP_GRID) continue;
        grid[r * SHIP_GRID + c] = value;
        if (mirrorX && (axis === 'top' || axis === 'front')) {
          grid[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = value;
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

  for (let steps = 0; steps < 64; steps++) {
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

export function getShipCell(grid: boolean[], row: number, col: number): boolean {
  if (row < 0 || row >= SHIP_GRID || col < 0 || col >= SHIP_GRID) return false;
  return Boolean(grid[row * SHIP_GRID + col]);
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
// 5 HIGH-RESOLUTION 24×24 PRESETS (tuned to showcase Ultra Éole-X richness!)
// =========================================================================
const CATAMARAN_TOP = parseMask24([
  '........................',
  '....##............##....',
  '...####..........####...',
  '...####...####...####...',
  '...####..######..####...',
  '...####.########.####...',
  '...####.########.####...',
  '...####.########.####...',
  '..#####.########.#####..',
  '..####################..',
  '.######################.',
  '.######################.',
  '########################',
  '########################',
  '########################',
  '########################',
  '.######################.',
  '..#####.########.#####..',
  '..#####..######..#####..',
  '...####..######..####...',
  '...####...####...####...',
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
  '...........#####........',
  '........###########.....',
  '......################..',
  '....###################.',
  '...####################.',
  '..######################',
  '.#######################',
  '.#######################',
  '..######################',
  '...####################.',
  '.....################...',
  '.......############.....',
  '..........######........',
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
  '.........######.........',
  '........########........',
  '.......##########.......',
  '......############......',
  '....################....',
  '..####################..',
  '########################',
  '########################',
  '.######################.',
  '..####..########..####..',
  '...###...######...###...',
  '...##.....####.....##...',
  '..........####..........',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
  '........................',
]);

// Faithful sleek 24×24 silhouette of the hero Éole-X catamaran (slim twin booms, narrow bridge, swept gull-wings)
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
  '..........######........',
  '........##########......',
  '......#############.....',
  '..##################....',
  '..##################....',
  '....###############.....',
  '.......##########.......',
  '..........#####.........',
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
  '..........####..........',
  '.........######.........',
  '........########........',
  '.####..##########..####.',
  '.######################.',
  '...###..########..###...',
  '....##...######...##....',
  '..........####..........',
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
      '..........####..........',
      '..........####..........',
      '.........######.........',
      '.........######.........',
      '........########........',
      '........########........',
      '.......##########.......',
      '.......##########.......',
      '......############......',
      '.....##############.....',
      '....################....',
      '...##################...',
      '..####################..',
      '.######################.',
      '########################',
      '########################',
      '.#######.######.#######.',
      '..#####..######..#####..',
      '...###....####....###...',
      '..........####..........',
      '...........##...........',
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
      '.............####.......',
      '..........##########....',
      '.......################.',
      '....####################',
      '..######################',
      '########################',
      '#######################.',
      '...####################.',
      '.......###############..',
      '...........########.....',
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
      '..........####..........',
      '.........######.........',
      '........########........',
      '......############......',
      '...##################...',
      '########################',
      '########################',
      '...##################...',
      '.......##########.......',
      '.........######.........',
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
      '########################',
      '########################',
      '########################',
      '.######################.',
      '..########.##.########..',
      '...######..##..######...',
      '....####........####....',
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
      '.........#######........',
      '......##############....',
      '....##################..',
      '..#####################.',
      '########################',
      '########################',
      '..#####################.',
      '.....################...',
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
      '.........######.........',
      '........########........',
      '.....##############.....',
      '..####################..',
      '########################',
      '########################',
      '..####################..',
      '.....####..##..####.....',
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
      '.........######.........',
      '.......##########.......',
      '......############......',
      '.....##############.....',
      '....################....',
      '....################....',
      '...##################...',
      '..####################..',
      '.######################.',
      '########################',
      '########################',
      '########################',
      '########################',
      '########################',
      '########################',
      '########################',
      '########################',
      '.######################.',
      '..####################..',
      '...#######.##.#######...',
      '....#####..##..#####....',
      '.....###........###.....',
      '........................',
      '........................',
    ]),
    side: parseMask24([
      '........................',
      '........................',
      '........................',
      '............######......',
      '.........############...',
      '.......################.',
      '.....###################',
      '...#####################',
      '..######################',
      '.#######################',
      '########################',
      '########################',
      '########################',
      '########################',
      '.#######################',
      '..#####################.',
      '....##################..',
      '......##############....',
      '........###....###......',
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
      '.........######.........',
      '.......##########.......',
      '......############......',
      '....################....',
      '...##################...',
      '..####################..',
      '.######################.',
      '########################',
      '########################',
      '########################',
      '########################',
      '.######################.',
      '..####################..',
      '....################....',
      '......############......',
      '.......###.##.###.......',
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
};

export function createDefaultBlueprint(): CustomShipBlueprint {
  return cloneBlueprint(SHIP_PRESETS.eolex);
}

export function countCarvedVoxels(bp: CustomShipBlueprint): number {
  let count = 0;
  for (let y = 0; y < SHIP_GRID; y++) {
    for (let z = 0; z < SHIP_GRID; z++) {
      if (!bp.side[y * SHIP_GRID + z]) continue;
      for (let x = 0; x < SHIP_GRID; x++) {
        if (bp.top[z * SHIP_GRID + x] && bp.front[y * SHIP_GRID + x]) {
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
  const scaleStep = Math.round(
    (Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, bp.scale)) - SHIP_SCALE_MIN) / SHIP_SCALE_STEP,
  );
  push(Math.max(0, Math.min(40, scaleStep)), 6);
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
  const scaleStep = Math.max(0, Math.min(40, pop(6)));
  const thrusterTintIndex = Math.max(0, Math.min(7, pop(3)));
  const liveryPattern = Math.max(0, Math.min(7, pop(3)));
  const accentInt = pop(24);
  const armorInt = pop(24);
  const primaryInt = pop(24);
  const detailSeed = Math.max(0, Math.min(SEED_MAX, pop(16)));
  return {
    detailSeed,
    primaryColor: intToHex(primaryInt),
    armorColor: intToHex(armorInt),
    accentColor: intToHex(accentInt),
    liveryPattern,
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
  const topSym = enforceSymmetry(bp.top);
  const frontSym = enforceSymmetry(bp.front);

  let bits = pushHeaderBitsV4(bp);

  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (topSym[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (frontSym[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  for (let i = 0; i < SHIP_GRID * SHIP_GRID; i++) {
    bits = (bits << 1n) | (bp.side[i] ? 1n : 0n);
  }

  return `4${bits.toString(10).padStart(CUSTOM_SHIP_DIGITS_V4, '0')}`;
}

/**
 * Compact numeric encoder for TurboWarp Cloud live relay (130 chars => 246 / 256 digits):
 * - '0' for default Éole-X
 * - '5' + 129 decimal digits (full 138-bit Ultra header + 12×12 silhouette = 426 bits)
 */
export function encodeCloudShipCode(bp: CustomShipBlueprint): string {
  if (bp.mode !== 'custom') return '0';
  const top12 = downsample24To12(enforceSymmetry(bp.top));
  const front12 = downsample24To12(enforceSymmetry(bp.front));
  const side12 = downsample24To12(bp.side);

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

export function isValidShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return (
    /^4\d{389}$/.test(code) ||
    /^5\d{129}$/.test(code) ||
    /^2\d{371}$/.test(code) ||
    /^3\d{111}$/.test(code) ||
    /^1\d{107}$/.test(code)
  );
}

export function isValidFirestoreShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return /^4\d{389}$/.test(code) || /^2\d{371}$/.test(code) || /^1\d{107}$/.test(code);
}

export function isValidCloudShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return /^5\d{129}$/.test(code) || /^3\d{111}$/.test(code) || /^1\d{107}$/.test(code);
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
  const maskLen = SHIP_GRID * SHIP_GRID;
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

  const G = SHIP_GRID;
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
  const G = SHIP_GRID;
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
    top: enforceSymmetry(nextTop),
    side: nextSide,
    front: enforceSymmetry(nextFront),
  };
}

export interface CustomShipMetrics {
  scale: number;
  camBack: number;
  camUp: number;
  camLookUp: number;
  cockpitY: number;
  boundingRadius: number;
  voxels: number;
  fillRatio: number;
  blasterCount: number; // 2, 4, 6, or 8 cannons capped at MAX_SHIP_BLASTERS
  maxBlasterCap: number;
  blasterCapped: boolean;
  blasterCaliber: number; // visual & plasma punch multiplier (0.85..2.05)
  missileSlots: number; // 2..6 capped at MAX_SHIP_MISSILES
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
      camBack: 25.5,
      camUp: 6.2,
      camLookUp: 1.4,
      cockpitY: 1.18,
      boundingRadius: 7.5,
      voxels: 1080,
      fillRatio: 0.078,
      blasterCount: 2,
      maxBlasterCap: MAX_SHIP_BLASTERS,
      blasterCapped: false,
      blasterCaliber: 1.0,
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
  let voxels = 0;
  let minX = SHIP_GRID, maxX = -1;
  let minY = SHIP_GRID, maxY = -1;
  let minZ = SHIP_GRID, maxZ = -1;
  let sumX = 0, sumY = 0, sumZ = 0;

  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      if (!bp.side[iy * SHIP_GRID + iz]) continue;
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (bp.top[iz * SHIP_GRID + ix] && bp.front[iy * SHIP_GRID + ix]) {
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

  const totalCells = SHIP_GRID * SHIP_GRID * SHIP_GRID;
  const fillRatio = voxels > 0 ? voxels / totalCells : 0.025;
  const cellM = (SHIP_CUBE_METERS / SHIP_GRID) * s;
  const widthMeters = maxX >= minX ? (maxX - minX + 1) * cellM : 4.2 * s;
  const heightMeters = maxY >= minY ? (maxY - minY + 1) * cellM : 2.1 * s;
  const lengthMeters = maxZ >= minZ ? (maxZ - minZ + 1) * cellM : 6.3 * s;

  // Compute exact moment of inertia distribution from occupied 3D voxels around center of mass
  let inertiaSum = 0;
  if (voxels > 0) {
    const comX = sumX / voxels;
    const comY = sumY / voxels;
    const comZ = sumZ / voxels;
    for (let iy = 0; iy < SHIP_GRID; iy++) {
      for (let iz = 0; iz < SHIP_GRID; iz++) {
        if (!bp.side[iy * SHIP_GRID + iz]) continue;
        for (let ix = 0; ix < SHIP_GRID; ix++) {
          if (bp.top[iz * SHIP_GRID + ix] && bp.front[iy * SHIP_GRID + ix]) {
            const dx = ix - comX;
            const dy = iy - comY;
            const dz = iz - comZ;
            inertiaSum += dx * dx + dy * dy * 1.15 + dz * dz;
          }
        }
      }
    }
  }
  const rmsGridRadius = voxels > 0 ? Math.sqrt(inertiaSum / voxels) : 5.5;
  const inertiaFactor = Math.max(0.45, Math.min(2.8, ((rmsGridRadius * cellM) / 4.2)));

  // Real physical mass (metric tons) driven by sculpted volume m³ & global scale cubed
  const volumeM3 = Math.max(6, voxels * cellM * cellM * cellM);
  const massTons = Math.max(12, Math.round(volumeM3 * 0.42 + (bp.armorGreebles / DETAIL_MAX) * 8 * s));
  const refMass = 62;
  const massRatio = Math.max(0.22, massTons / refMass);

  // Aerodynamic/streamline ratio: slender hulls fly faster than squat cubes
  const crossSectionAvg = Math.max(1.2, (widthMeters + heightMeters) * 0.5);
  const slenderness = Math.max(0.55, Math.min(3.8, lengthMeters / crossSectionAvg));
  const aeroBonus = Math.max(0.84, Math.min(1.18, 0.84 + (slenderness - 0.85) * 0.14));

  // Propulsion slider subtly compensates for heavy builds while preserving real ship feel
  const thrusterPowerFactor = 0.88 + (bp.thrusterDensity / DETAIL_MAX) * 0.24;

  const topSpeedMult = Math.max(
    0.58,
    Math.min(1.36, Math.pow(refMass / massTons, 0.18) * aeroBonus * (0.94 + thrusterPowerFactor * 0.08)),
  );
  const accelMult = Math.max(
    0.50,
    Math.min(1.40, Math.pow(refMass / massTons, 0.26) * thrusterPowerFactor),
  );
  const maneuverMult = Math.max(
    0.48,
    Math.min(1.44, Math.pow(1 / Math.max(0.45, inertiaFactor), 0.34) * Math.pow(1 / massRatio, 0.14)),
  );
  const hullArmorMult = Math.max(0.76, Math.min(2.15, Math.pow(massRatio, 0.28)));
  const shieldCapacityMult = Math.max(0.84, Math.min(1.75, Math.pow(massRatio, 0.19)));

  // Dynamic blaster count (2, 4, 6, 8) capped strictly at MAX_SHIP_BLASTERS = 8
  const volFactor = Math.pow(Math.max(0.02, fillRatio), 0.38);
  const sizeScore = volFactor * s;
  const rawPairs = sizeScore >= 1.48 ? 5 : sizeScore >= 1.18 ? 4 : sizeScore >= 0.82 ? 3 : sizeScore >= 0.48 ? 2 : 1;
  const rawDesiredBlasters = rawPairs * 2;
  const blasterCount = Math.max(MIN_SHIP_BLASTERS, Math.min(MAX_SHIP_BLASTERS, rawDesiredBlasters));
  const blasterCapped = rawDesiredBlasters > MAX_SHIP_BLASTERS;
  const blasterCaliber = Math.max(0.85, Math.min(2.05, 0.72 + sizeScore * 0.60));
  const missileSlots = Math.max(2, Math.min(MAX_SHIP_MISSILES, 1 + Math.round(sizeScore * 2.4)));

  // Base DPS estimate matching CombatWorld salvo math (level 1 lasers)
  const pairCount = Math.floor(blasterCount / 2);
  const dpsEstimate = Math.round(18 * (1.55 + (pairCount - 1) * 0.28) * 5.4);

  const halfDiag = 0.5 * Math.hypot(widthMeters, heightMeters, lengthMeters);
  const boundingRadius = Math.max(5.5 * s, halfDiag * 1.06);
  const camBack = Math.max(
    24.5 * Math.pow(s, 0.88),
    widthMeters * 1.32 + lengthMeters * 1.48 + heightMeters * 0.72 + 9.2,
  );
  const camUp = Math.max(6.0 * Math.pow(s, 0.84), heightMeters * 0.84 + 3.4);
  const camLookUp = Math.max(1.35 * Math.pow(s, 0.78), heightMeters * 0.22);
  const cockpitY = heightMeters * 0.52 + 0.45;

  return {
    scale: s,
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

function hydrateMask(arr: unknown, fallback: boolean[]): boolean[] {
  if (!Array.isArray(arr)) return fallback.slice();
  if (arr.length === SHIP_GRID * SHIP_GRID) return arr.map(Boolean);
  if (arr.length === LEGACY_GRID * LEGACY_GRID) return upscale12To24(arr.map(Boolean));
  return fallback.slice();
}

export function loadLocalShipBlueprint(): CustomShipBlueprint {
  try {
    const rawV4 = localStorage.getItem(LOCAL_SHIP_KEY);
    const raw = rawV4 ?? localStorage.getItem(LEGACY_LOCAL_V2_KEY) ?? localStorage.getItem(LEGACY_LOCAL_V1_KEY);
    if (!raw) return createDefaultBlueprint();
    const parsed = JSON.parse(raw) as Partial<CustomShipBlueprint>;
    if (parsed.mode === 'custom' && typeof parsed === 'object') {
      const def = SHIP_PRESETS.catamaran;
      const isLegacy = !rawV4;
      const norm15 = (val: unknown, fallback: number) => {
        const n = Number(val);
        if (!Number.isFinite(n)) return fallback;
        return isLegacy ? migrate3To15(n) : Math.max(0, Math.min(DETAIL_MAX, n | 0));
      };
      return {
        mode: 'custom',
        presetName: String(parsed.presetName ?? 'Personnalisé').slice(0, 24),
        top: enforceSymmetry(hydrateMask(parsed.top, def.top)),
        side: hydrateMask(parsed.side, def.side),
        front: enforceSymmetry(hydrateMask(parsed.front, def.front)),
        detailSeed: Math.max(0, Math.min(SEED_MAX, Number(parsed.detailSeed ?? def.detailSeed) | 0)),
        primaryColor: clampHexColor(String(parsed.primaryColor ?? def.primaryColor), def.primaryColor),
        armorColor: clampHexColor(String(parsed.armorColor ?? def.armorColor), def.armorColor),
        accentColor: clampHexColor(String(parsed.accentColor ?? def.accentColor), def.accentColor),
        liveryPattern: Math.max(0, Math.min(7, Number(parsed.liveryPattern ?? 0) | 0)),
        thrusterTintIndex: Math.max(0, Math.min(7, Number(parsed.thrusterTintIndex ?? 0) | 0)),
        scale: Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, Number(parsed.scale ?? 1))),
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
  } catch {
    // ignore storage errors
  }
  return createDefaultBlueprint();
}

export function saveLocalShipBlueprint(bp: CustomShipBlueprint): void {
  try {
    localStorage.setItem(LOCAL_SHIP_KEY, JSON.stringify(bp));
  } catch {
    // ignore storage errors
  }
}
