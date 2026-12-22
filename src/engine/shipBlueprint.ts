/**
 * 3-axis orthogonal silhouette ship blueprint + ultra-compact numeric encoder/decoder.
 *
 * Encodes a complete custom spacecraft (2× full 24-bit RGB colors, thruster tint,
 * scale 0.5×–2.5×, detail options, and three 12×12 silhouettes with bilateral X symmetry
 * on Top/Front) into a fixed 108-digit numeric string:
 *   - '0'                     => default Éole-X ship
 *   - '1' + 107 decimal digits => custom 3-axis carved hull (353 bits total)
 *
 * Fits comfortably inside TurboWarp Cloud's 256-digit variable budget alongside the
 * 116-digit telemetry packet (224 / 256 digits used, 32 digits headroom) AND inside
 * Firestore's bounded `shipCode` field (<= 128 digits). Zero Math.random().
 */

export const SHIP_GRID = 12;
export const SHIP_HALF = SHIP_GRID / 2; // 6 active columns mirrored on Top & Front
export const SHIP_SCALE_MIN = 0.5;
export const SHIP_SCALE_MAX = 2.5;
export const SHIP_SCALE_STEP = 0.05;
export const CUSTOM_SHIP_DIGITS = 107;
export const MAX_SHIP_CODE_LEN = 128;

export const THRUSTER_TINTS = [
  '#F59E0B', // 0: Amber fusion
  '#38BDF8', // 1: Ion cyan
  '#34D399', // 2: Plasma emerald
  '#A78BFA', // 3: Void violet
  '#FB7185', // 4: Crimson flare
  '#FDE047', // 5: Solar gold
  '#E0F2FE', // 6: Cryo white-blue
  '#60A5FA', // 7: Deep azure
] as const;

export const FINISH_LABELS = ['Mat', 'Satiné', 'Métal', 'Patine'] as const;
export const DENSITY_LABELS = ['Sobre', 'Standard', 'Dense', 'Lourd'] as const;
export const FIN_LABELS = ['Minimal', 'Dérives', 'Antennes', 'Complet'] as const;
export const VENT_LABELS = ['Fermé', 'Persiennes', 'Tactique', 'Ouvert'] as const;

export type ShipViewAxis = 'top' | 'side' | 'front';

export interface CustomShipBlueprint {
  /** 'default' uses the hand-crafted Éole-X model; 'custom' carves the 3-axis hull. */
  mode: 'default' | 'custom';
  /** Name for UI display (local only). */
  presetName: string;
  /** 12×12 boolean grids stored row-major (length 144). */
  top: boolean[];   // row = z (0 nose .. 11 tail), col = x (0 left .. 11 right)
  side: boolean[];  // row = y (0 top .. 11 bottom), col = z (0 nose .. 11 tail)
  front: boolean[]; // row = y (0 top .. 11 bottom), col = x (0 left .. 11 right)
  primaryColor: string;
  accentColor: string;
  thrusterTintIndex: number; // 0..7
  scale: number;             // 0.5..2.5
  thrusterDensity: number;   // 0..3
  finStyle: number;          // 0..3
  ventStyle: number;         // 0..3
  finish: number;            // 0..3
}

const LOCAL_SHIP_KEY = 'astraea_custom_ship_v1';

function emptyGrid(): boolean[] {
  return new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(false);
}

export function cloneBlueprint(bp: CustomShipBlueprint): CustomShipBlueprint {
  return {
    ...bp,
    top: bp.top.slice(),
    side: bp.side.slice(),
    front: bp.front.slice(),
  };
}

/** Build a 12×12 grid from compact ASCII rows ('#' = filled, '.' = empty). */
function parseMask(rows: string[]): boolean[] {
  const out = emptyGrid();
  for (let r = 0; r < SHIP_GRID; r++) {
    const row = rows[r] ?? '';
    for (let c = 0; c < SHIP_GRID; c++) {
      out[r * SHIP_GRID + c] = row[c] === '#';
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
): CustomShipBlueprint {
  if (row < 0 || row >= SHIP_GRID || col < 0 || col >= SHIP_GRID) return bp;
  const next = cloneBlueprint(bp);
  next.mode = 'custom';
  const grid = next[axis];
  grid[row * SHIP_GRID + col] = value;
  if (mirrorX && (axis === 'top' || axis === 'front')) {
    grid[row * SHIP_GRID + (SHIP_GRID - 1 - col)] = value;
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
  return parseInt(clampHexColor(hex, '#C9D0D8').slice(1), 16) & 0xffffff;
}

function intToHex(val: number): string {
  return `#${(val & 0xffffff).toString(16).toUpperCase().padStart(6, '0')}`;
}

export const SHIP_PRESETS: Record<'eolex' | 'arrow' | 'delta' | 'corvette', CustomShipBlueprint> = {
  eolex: {
    mode: 'default',
    presetName: 'Éole-X',
    top: parseMask([
      '.....##.....',
      '....####....',
      '...######...',
      '...######...',
      '..########..',
      '.##########.',
      '.##########.',
      '############',
      '############',
      '####.##.####',
      '.##..##..##.',
      '.....##.....',
    ]),
    side: parseMask([
      '............',
      '............',
      '......##....',
      '....######..',
      '...#########',
      '.###########',
      '############',
      '.###########',
      '...######...',
      '............',
      '............',
      '............',
    ]),
    front: parseMask([
      '............',
      '............',
      '.....##.....',
      '....####....',
      '...######...',
      '.##########.',
      '############',
      '.##########.',
      '..##.##.##..',
      '............',
      '............',
      '............',
    ]),
    primaryColor: '#C9D0D8',
    accentColor: '#2B3544',
    thrusterTintIndex: 0,
    scale: 1.0,
    thrusterDensity: 2,
    finStyle: 3,
    ventStyle: 2,
    finish: 2,
  },
  arrow: {
    mode: 'custom',
    presetName: 'Flèche',
    top: parseMask([
      '.....##.....',
      '.....##.....',
      '....####....',
      '....####....',
      '...######...',
      '...######...',
      '..########..',
      '.##########.',
      '############',
      '.####..####.',
      '..##....##..',
      '............',
    ]),
    side: parseMask([
      '............',
      '............',
      '............',
      '.......##...',
      '.....######.',
      '..##########',
      '############',
      '...#########',
      '......####..',
      '............',
      '............',
      '............',
    ]),
    front: parseMask([
      '............',
      '............',
      '............',
      '.....##.....',
      '....####....',
      '..########..',
      '############',
      '...######...',
      '....#..#....',
      '............',
      '............',
      '............',
    ]),
    primaryColor: '#E2E8F0',
    accentColor: '#0F172A',
    thrusterTintIndex: 1,
    scale: 0.9,
    thrusterDensity: 2,
    finStyle: 2,
    ventStyle: 1,
    finish: 2,
  },
  delta: {
    mode: 'custom',
    presetName: 'Aile Delta',
    top: parseMask([
      '.....##.....',
      '....####....',
      '...######...',
      '..########..',
      '.##########.',
      '############',
      '############',
      '############',
      '.##########.',
      '..###..###..',
      '............',
      '............',
    ]),
    side: parseMask([
      '............',
      '............',
      '............',
      '.....###....',
      '...#######..',
      '.###########',
      '############',
      '..##########',
      '............',
      '............',
      '............',
      '............',
    ]),
    front: parseMask([
      '............',
      '............',
      '............',
      '.....##.....',
      '....####....',
      '.##########.',
      '############',
      '..##.##.##..',
      '............',
      '............',
      '............',
      '............',
    ]),
    primaryColor: '#F59E0B',
    accentColor: '#1E293B',
    thrusterTintIndex: 5,
    scale: 1.15,
    thrusterDensity: 1,
    finStyle: 1,
    ventStyle: 2,
    finish: 1,
  },
  corvette: {
    mode: 'custom',
    presetName: 'Corvette',
    top: parseMask([
      '...######...',
      '..########..',
      '.##########.',
      '.##########.',
      '############',
      '############',
      '############',
      '############',
      '############',
      '############',
      '.####..####.',
      '..##....##..',
    ]),
    side: parseMask([
      '............',
      '......####..',
      '....########',
      '..##########',
      '.###########',
      '############',
      '############',
      '############',
      '.###########',
      '..###..###..',
      '............',
      '............',
    ]),
    front: parseMask([
      '............',
      '....####....',
      '..########..',
      '.##########.',
      '############',
      '############',
      '############',
      '############',
      '.##########.',
      '..##.##.##..',
      '............',
      '............',
    ]),
    primaryColor: '#64748B',
    accentColor: '#38BDF8',
    thrusterTintIndex: 1,
    scale: 1.85,
    thrusterDensity: 3,
    finStyle: 3,
    ventStyle: 3,
    finish: 3,
  },
};

export function createDefaultBlueprint(): CustomShipBlueprint {
  return cloneBlueprint(SHIP_PRESETS.eolex);
}

/** Counts occupied voxels from intersecting the three 12×12 orthogonal masks. */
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

/**
 * Encodes a blueprint into a compact pure-digit string:
 * - '0' for default Éole-X ship
 * - '1' + 107 decimal digits for a custom 3-axis ship (353 bits exact)
 */
export function encodeShipCode(bp: CustomShipBlueprint): string {
  if (bp.mode !== 'custom') return '0';

  const topSym = enforceSymmetry(bp.top);
  const frontSym = enforceSymmetry(bp.front);

  let bits = 0n;
  const pushBits = (val: number, width: number) => {
    const mask = (1n << BigInt(width)) - 1n;
    bits = (bits << BigInt(width)) | (BigInt(Math.max(0, Math.trunc(val))) & mask);
  };

  // Header: 65 bits
  pushBits(hexToInt(bp.primaryColor), 24);
  pushBits(hexToInt(bp.accentColor), 24);
  pushBits(Math.max(0, Math.min(7, bp.thrusterTintIndex | 0)), 3);
  const scaleStep = Math.round(
    (Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, bp.scale)) - SHIP_SCALE_MIN) / SHIP_SCALE_STEP,
  );
  pushBits(Math.max(0, Math.min(40, scaleStep)), 6);
  pushBits(Math.max(0, Math.min(3, bp.thrusterDensity | 0)), 2);
  pushBits(Math.max(0, Math.min(3, bp.finStyle | 0)), 2);
  pushBits(Math.max(0, Math.min(3, bp.ventStyle | 0)), 2);
  pushBits(Math.max(0, Math.min(3, bp.finish | 0)), 2);

  // Top mask: 12 rows × 6 symmetric cols = 72 bits
  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (topSym[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  // Front mask: 12 rows × 6 symmetric cols = 72 bits
  for (let r = 0; r < SHIP_GRID; r++) {
    for (let c = 0; c < SHIP_HALF; c++) {
      bits = (bits << 1n) | (frontSym[r * SHIP_GRID + c] ? 1n : 0n);
    }
  }
  // Side mask: 12 rows × 12 cols = 144 bits
  for (let i = 0; i < SHIP_GRID * SHIP_GRID; i++) {
    bits = (bits << 1n) | (bp.side[i] ? 1n : 0n);
  }

  return `1${bits.toString(10).padStart(CUSTOM_SHIP_DIGITS, '0')}`;
}

export function isValidShipCode(code: string): boolean {
  if (!code || code === '0') return true;
  return /^1\d{107}$/.test(code);
}

/** Decodes a pure-digit shipCode back into a CustomShipBlueprint (safe fallback to Éole-X). */
export function decodeShipCode(code: string | null | undefined): CustomShipBlueprint {
  if (!code || code === '0' || !/^1\d{107}$/.test(code)) {
    return createDefaultBlueprint();
  }

  try {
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

    const side = emptyGrid();
    for (let i = SHIP_GRID * SHIP_GRID - 1; i >= 0; i--) {
      side[i] = popBit();
    }

    const front = emptyGrid();
    for (let r = SHIP_GRID - 1; r >= 0; r--) {
      for (let c = SHIP_HALF - 1; c >= 0; c--) {
        const val = popBit();
        front[r * SHIP_GRID + c] = val;
        front[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = val;
      }
    }

    const top = emptyGrid();
    for (let r = SHIP_GRID - 1; r >= 0; r--) {
      for (let c = SHIP_HALF - 1; c >= 0; c--) {
        const val = popBit();
        top[r * SHIP_GRID + c] = val;
        top[r * SHIP_GRID + (SHIP_GRID - 1 - c)] = val;
      }
    }

    const finish = Math.max(0, Math.min(3, popBits(2)));
    const ventStyle = Math.max(0, Math.min(3, popBits(2)));
    const finStyle = Math.max(0, Math.min(3, popBits(2)));
    const thrusterDensity = Math.max(0, Math.min(3, popBits(2)));
    const scaleStep = Math.max(0, Math.min(40, popBits(6)));
    const thrusterTintIndex = Math.max(0, Math.min(7, popBits(3)));
    const accentInt = popBits(24);
    const primaryInt = popBits(24);

    return {
      mode: 'custom',
      presetName: 'Personnalisé',
      top,
      side,
      front,
      primaryColor: intToHex(primaryInt),
      accentColor: intToHex(accentInt),
      thrusterTintIndex,
      scale: Number((SHIP_SCALE_MIN + scaleStep * SHIP_SCALE_STEP).toFixed(2)),
      thrusterDensity,
      finStyle,
      ventStyle,
      finish,
    };
  } catch {
    return createDefaultBlueprint();
  }
}

export interface CustomShipMetrics {
  scale: number;
  camBack: number;
  camUp: number;
  camLookUp: number;
  cockpitY: number;
  boundingRadius: number;
}

export function computeShipMetrics(bp: CustomShipBlueprint): CustomShipMetrics {
  if (bp.mode !== 'custom') {
    return {
      scale: 1,
      camBack: 17.4,
      camUp: 4.35,
      camLookUp: 0.7,
      cockpitY: 1.18,
      boundingRadius: 7.5,
    };
  }
  const s = Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, bp.scale));
  // Smooth chase framing across 0.5× interceptors up to 2.5× corvettes
  return {
    scale: s,
    camBack: 17.4 * Math.pow(s, 0.88),
    camUp: 4.35 * Math.pow(s, 0.82),
    camLookUp: 0.7 * Math.pow(s, 0.75),
    cockpitY: 1.18 * s + 0.35,
    boundingRadius: 7.8 * s,
  };
}

export function loadLocalShipBlueprint(): CustomShipBlueprint {
  try {
    const raw = localStorage.getItem(LOCAL_SHIP_KEY);
    if (!raw) return createDefaultBlueprint();
    const parsed = JSON.parse(raw) as Partial<CustomShipBlueprint>;
    if (parsed.mode === 'custom' && typeof parsed === 'object') {
      const validMask = (arr: unknown): boolean[] =>
        Array.isArray(arr) && arr.length === SHIP_GRID * SHIP_GRID
          ? arr.map(Boolean)
          : SHIP_PRESETS.arrow.top.slice();
      return {
        mode: 'custom',
        presetName: String(parsed.presetName ?? 'Personnalisé').slice(0, 24),
        top: enforceSymmetry(validMask(parsed.top)),
        side: validMask(parsed.side),
        front: enforceSymmetry(validMask(parsed.front)),
        primaryColor: clampHexColor(String(parsed.primaryColor ?? '#C9D0D8'), '#C9D0D8'),
        accentColor: clampHexColor(String(parsed.accentColor ?? '#2B3544'), '#2B3544'),
        thrusterTintIndex: Math.max(0, Math.min(7, Number(parsed.thrusterTintIndex ?? 0) | 0)),
        scale: Math.max(SHIP_SCALE_MIN, Math.min(SHIP_SCALE_MAX, Number(parsed.scale ?? 1))),
        thrusterDensity: Math.max(0, Math.min(3, Number(parsed.thrusterDensity ?? 2) | 0)),
        finStyle: Math.max(0, Math.min(3, Number(parsed.finStyle ?? 3) | 0)),
        ventStyle: Math.max(0, Math.min(3, Number(parsed.ventStyle ?? 2) | 0)),
        finish: Math.max(0, Math.min(3, Number(parsed.finish ?? 2) | 0)),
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
