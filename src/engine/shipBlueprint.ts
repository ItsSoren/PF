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

export const SHIP_PRESETS: Record<ShipPresetKey, CustomShipBlueprint> = {
  eolex: {
    mode: 'default',
    presetName: 'Éole-X',
    top: CATAMARAN_TOP.slice(),
    side: CATAMARAN_SIDE.slice(),
    front: CATAMARAN_FRONT.slice(),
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

export interface CustomShipMetrics {
  scale: number;
  camBack: number;
  camUp: number;
  camLookUp: number;
  cockpitY: number;
  boundingRadius: number;
  voxels: number;
  fillRatio: number;
  blasterCount: number; // 2, 4, 6, or 8 cannons driven by sculpted volume + global scale
  blasterCaliber: number; // visual & plasma punch multiplier (0.85..2.1)
  widthMeters: number;
  heightMeters: number;
  lengthMeters: number;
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
      voxels: 1850,
      fillRatio: 0.134,
      blasterCount: 2,
      blasterCaliber: 1.0,
      widthMeters: 9.4,
      heightMeters: 4.3,
      lengthMeters: 14.0,
    };
  }

  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, bp.scale));
  let voxels = 0;
  let minX = SHIP_GRID, maxX = -1;
  let minY = SHIP_GRID, maxY = -1;
  let minZ = SHIP_GRID, maxZ = -1;

  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      if (!bp.side[iy * SHIP_GRID + iz]) continue;
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (bp.top[iz * SHIP_GRID + ix] && bp.front[iy * SHIP_GRID + ix]) {
          voxels += 1;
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
  const fillRatio = voxels > 0 ? voxels / totalCells : 0.04;
  const cellM = (SHIP_CUBE_METERS / SHIP_GRID) * s;
  const widthMeters = maxX >= minX ? (maxX - minX + 1) * cellM : 4.2 * s;
  const heightMeters = maxY >= minY ? (maxY - minY + 1) * cellM : 2.1 * s;
  const lengthMeters = maxZ >= minZ ? (maxZ - minZ + 1) * cellM : 6.3 * s;

  // Dynamic blaster count (2, 4, 6, 8) scaling smoothly with sculpted voxel volume AND global scale slider
  const volFactor = Math.pow(Math.max(0.02, fillRatio), 0.40);
  const sizeScore = volFactor * s;
  const blasterCount =
    sizeScore >= 1.32 ? 8 : sizeScore >= 0.88 ? 6 : sizeScore >= 0.50 ? 4 : 2;
  const blasterCaliber = Math.max(0.85, Math.min(2.15, 0.72 + sizeScore * 0.64));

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
    blasterCaliber,
    widthMeters,
    heightMeters,
    lengthMeters,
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
