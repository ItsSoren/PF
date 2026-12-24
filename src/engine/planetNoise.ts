
export type PlanetBiomeId =
  | 'temperate-ocean'
  | 'rocky-arid'
  | 'icy-world'
  | 'desert-world'
  | 'gas-giant';

export interface PlanetParams {
  id: string;
  name: string;
  seed: number;
  radius: number;
  heightScale: number;
  seaLevel: number;
  biome: PlanetBiomeId;
  hasRings: boolean;
  ringInnerRatio: number;
  ringOuterRatio: number;
  ringTiltRad: number;
  cloudOpacity: number;
  atmosphereColor: number;
  pointColor: number;
  isMoon?: boolean;
  parentPlanetId?: string;
}

export interface TerrainSample {
  /** Radial displacement in meters relative to planet nominal sea radius. */
  height: number;
  /** Normalized height metric in [-1, 1] for shading. */
  norm: number;
  r: number;
  g: number;
  b: number;
  isOcean: boolean;
}

export function getBiomeFrenchLabel(biome: PlanetBiomeId, hasRings: boolean, isMoon = false): string {
  const prefix = isMoon ? 'Lune' : 'Planète';
  switch (biome) {
    case 'temperate-ocean':
      return hasRings ? `${prefix} océanique annelée` : `${prefix} océanique`;
    case 'icy-world':
      return hasRings ? `${prefix} glacée annelée` : `${prefix} glacée`;
    case 'desert-world':
      return hasRings ? `${prefix} désertique annelée` : `${prefix} désertique`;
    case 'gas-giant':
      return hasRings ? 'Géante gazeuse annelée' : 'Géante gazeuse';
    default:
      return hasRings ? `${prefix} rocheuse annelée` : `${prefix} rocheuse`;
  }
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash31(px: number, py: number, pz: number): number {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = fract(pz * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

/** Exact GPU-matched 3D value noise (guarantees 0% continent morph between orbital shader & close-up LOD). */
function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash31(ix, iy, iz);
  const n100 = hash31(ix + 1, iy, iz);
  const n010 = hash31(ix, iy + 1, iz);
  const n110 = hash31(ix + 1, iy + 1, iz);
  const n001 = hash31(ix, iy, iz + 1);
  const n101 = hash31(ix + 1, iy, iz + 1);
  const n011 = hash31(ix, iy + 1, iz + 1);
  const n111 = hash31(ix + 1, iy + 1, iz + 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;

  return nxy0 + (nxy1 - nxy0) * uz;
}

function fbm4(x: number, y: number, z: number): number {
  let px = x;
  let py = y;
  let pz = z;
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += (vnoise3(px, py, pz) * 2 - 1) * a;
    px = px * 2.07 + 11.3;
    py = py * 2.07 - 7.1;
    pz = pz * 2.07 + 5.7;
    a *= 0.5;
  }
  return v;
}

function fbm6(x: number, y: number, z: number, octaves = 6): number {
  let px = x;
  let py = y;
  let pz = z;
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < octaves; i++) {
    v += (vnoise3(px, py, pz) * 2 - 1) * a;
    px = px * 2.06 + 13.1;
    py = py * 2.06 - 9.4;
    pz = pz * 2.06 + 6.2;
    a *= 0.5;
  }
  return v;
}

function ridged4(x: number, y: number, z: number): number {
  let px = x;
  let py = y;
  let pz = z;
  let v = 0;
  let a = 0.5;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    const n = 1.0 - Math.abs(vnoise3(px, py, pz) * 2 - 1);
    v += n * n * a;
    norm += a;
    px = px * 2.12 - 5.3;
    py = py * 2.12 + 8.7;
    pz = pz * 2.12 - 4.1;
    a *= 0.48;
  }
  return v / Math.max(norm, 1e-4);
}

/** Fast staggered 2x2x2 cellular crater height contribution (bowl depression + gentle ejecta rim). */
function craterField(px: number, py: number, pz: number): number {
  const ix = Math.floor(px - 0.5);
  const iy = Math.floor(py - 0.5);
  const iz = Math.floor(pz - 0.5);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;

  let minD = 2.0;
  for (let dz = 0; dz <= 1; dz++) {
    for (let dy = 0; dy <= 1; dy++) {
      for (let dx = 0; dx <= 1; dx++) {
        const cx = ix + dx;
        const cy = iy + dy;
        const cz = iz + dz;
        if (hash31(cx, cy, cz) > 0.28) continue;
        const ptx = hash31(cx + 7.1, cy + 1.3, cz + 2.9) * 0.48 + 0.26;
        const pty = hash31(cx + 2.4, cy + 9.7, cz + 4.1) * 0.48 + 0.26;
        const ptz = hash31(cx + 5.3, cy + 3.8, cz + 8.2) * 0.48 + 0.26;
        const d = Math.hypot(dx + ptx - fx, dy + pty - fy, dz + ptz - fz);
        if (d < minD) minD = d;
      }
    }
  }

  const r = minD / 0.40;
  if (r > 1.38) return 0;
  if (r < 0.85) {
    const t = r / 0.85;
    return Math.max(-0.68, t * t - 1.0) * 0.44;
  }
  const rimT = (r - 0.85) / 0.53;
  const bell = Math.sin(rimT * Math.PI);
  return bell * bell * 0.16;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Shared deterministic 3D spherical terrain height + biome evaluator.
 * Matches GPU ORBITAL_PLANET_FRAG continents & landforms 1:1 with zero coastline step jumps.
 */
export function samplePlanetTerrain(
  dx: number,
  dy: number,
  dz: number,
  seed: number,
  heightScale: number,
  biome: PlanetBiomeId,
  detailOctaves = 5,
): TerrainSample {
  if (biome === 'gas-giant') {
    return { height: 0, norm: 0.5, r: 0.7, g: 0.58, b: 0.44, isOcean: false };
  }

  const fSeed = (Math.abs(seed) % 9973) + 1.37;
  const sOffX = fract(fSeed * 0.1731) * 37.0;
  const sOffY = fract(fSeed * 0.3197) * 37.0;
  const sOffZ = fract(fSeed * 0.5713) * 37.0;

  const wx = dx + fbm4(dx * 1.55 + sOffX, dy * 1.55 + sOffY, dz * 1.55 + sOffZ) * 0.22;
  const wy = dy + fbm4(dx * 1.55 + sOffX + 4.2, dy * 1.55 + sOffY - 3.1, dz * 1.55 + sOffZ + 2.7) * 0.22;
  const wz = dz + fbm4(dx * 1.55 + sOffX - 2.8, dy * 1.55 + sOffY + 5.4, dz * 1.55 + sOffZ - 1.9) * 0.22;

  const cont = fbm6(wx * 2.25 + sOffX, wy * 2.25 + sOffY, wz * 2.25 + sOffZ, Math.min(6, Math.max(4, detailOctaves)));
  const hills = fbm4(wx * 7.2 + sOffX, wy * 7.2 + sOffY, wz * 7.2 + sOffZ);
  const ridges = ridged4(wx * 4.8 + sOffX * 1.3, wy * 4.8 + sOffY * 1.3, wz * 4.8 + sOffZ * 1.3);

  let micro = 0;
  if (detailOctaves >= 6) {
    micro = fbm4(dx * 26.0 + sOffX * 2.3, dy * 26.0 + sOffY * 2.3, dz * 26.0 + sOffZ * 2.3) * 0.055;
    if (detailOctaves >= 7) {
      micro += fbm4(dx * 72.0 - sOffX, dy * 72.0 - sOffY, dz * 72.0 - sOffZ) * 0.024;
    }
  }

  if (biome === 'temperate-ocean') {
    const raw = cont - 0.03 + hills * 0.16;
    if (raw <= 0) {
      // Exact spherical radius (0 m) so sea level matches Quadtree triangles seamlessly down to 1 m!
      return { height: 0, norm: -clamp01(-raw * 3.4), r: 0.02, g: 0.08, b: 0.18, isOcean: true };
    }
    const mtnBelt = smoothstep(0.18, 0.58, raw + (ridges - 0.45) * 0.55);
    const hNorm = clamp01(raw * 1.15 + mtnBelt * ridges * 0.85 + Math.max(-0.02, micro));
    // Starts strictly at 0.0 m at shoreline -> zero jagged coastal cliffs!
    const height = hNorm * heightScale * 1.08;
    return { height, norm: hNorm, r: 0.35, g: 0.42, b: 0.28, isOcean: false };
  }

  if (biome === 'icy-world') {
    const crev = ridged4(wx * 6.0 + sOffX * 1.6, wy * 6.0 + sOffY * 1.6, wz * 6.0 + sOffZ * 1.6);
    const rift = smoothstep(0.26, 0.06, crev) * 0.28;
    const hNorm = clamp01(0.42 + cont * 0.25 + ridges * 0.30 - rift + micro);
    return { height: hNorm * heightScale * 0.88, norm: hNorm, r: 0.72, g: 0.82, b: 0.90, isOcean: false };
  }

  if (biome === 'desert-world') {
    // Smooth tectonic ridges + wind-carved dune plains + gentle sedimentary strata (no hard floor() steps!)
    const basin = smoothstep(-0.35, 0.45, cont);
    const softRidge = ridges * ridges * 0.52 + Math.max(0, hills) * 0.18;
    const rawH = clamp01(0.20 + basin * 0.40 + softRidge * (0.35 + 0.65 * basin) + micro);
    const softStrata = Math.sin(rawH * Math.PI * 10.0) * 0.014 * (1 - Math.abs(rawH - 0.5));
    const hNorm = clamp01(rawH + softStrata);
    return { height: hNorm * heightScale * 0.94, norm: hNorm, r: 0.65, g: 0.42, b: 0.24, isOcean: false };
  }

  // Rocky arid / cratered moon
  const c1 = craterField(dx * 3.9 + sOffX, dy * 3.9 + sOffY, dz * 3.9 + sOffZ);
  const c2 =
    detailOctaves >= 6
      ? craterField(dx * 9.5 + sOffX * 1.7, dy * 9.5 + sOffY * 1.7, dz * 9.5 + sOffZ * 1.7) * 0.28
      : 0;
  const rockNorm = clamp01(0.44 + cont * 0.26 + ridges * 0.22 + (c1 + c2) * 0.34 + micro);
  return { height: rockNorm * heightScale * 0.95, norm: rockNorm, r: 0.42, g: 0.39, b: 0.37, isOcean: false };
}

/**
 * Applies slope-aware geological cliff coloration (exposed slate/basalt/sandstone faces on
 * steep mountain walls) so low-altitude grazing flight looks authentically sculptural.
 */
export function applySlopeColor(
  biome: PlanetBiomeId,
  slope: number,
  hNorm: number,
  r: number,
  g: number,
  b: number,
  out: [number, number, number],
): void {
  if (biome === 'gas-giant') {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return;
  }

  const cliffT = smoothstep(0.14, 0.42, slope);
  if (cliffT <= 0.001) {
    out[0] = r;
    out[1] = g;
    out[2] = b;
    return;
  }

  let cr = 0.29;
  let cg = 0.28;
  let cb = 0.27;
  if (biome === 'desert-world') {
    cr = 0.43;
    cg = 0.23;
    cb = 0.15;
  } else if (biome === 'icy-world') {
    cr = 0.34;
    cg = 0.55;
    cb = 0.76;
  } else if (biome === 'temperate-ocean' && hNorm > 0.65) {
    // High alpine dark granite sheer cliff cutting through snow
    cr = 0.26;
    cg = 0.27;
    cb = 0.3;
  }

  out[0] = lerp(r, cr, cliffT * 0.78);
  out[1] = lerp(g, cg, cliffT * 0.78);
  out[2] = lerp(b, cb, cliffT * 0.78);
}

/** Fast surface height query in meters above nominal sea radius for main-thread cushion/HUD. */
export function sampleSurfaceHeightOnly(
  dx: number,
  dy: number,
  dz: number,
  seed: number,
  heightScale: number,
  biome: PlanetBiomeId,
): number {
  if (biome === 'gas-giant') return 0;
  const s = samplePlanetTerrain(dx, dy, dz, seed, heightScale, biome, 6);
  return s.isOcean ? 0 : Math.max(0, s.height);
}
