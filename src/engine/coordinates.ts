/**
 * Hierarchical 4-level coordinate system + floating origin math (float64 CPU precision).
 * Prevents vertex jitter even billions of kilometers from the origin.
 */

export interface IntVec3 {
  x: number;
  y: number;
  z: number;
}

export interface FloatVec3 {
  x: number;
  y: number;
  z: number;
}

export interface HierarchicalCoords {
  galaxy: IntVec3;
  sector: IntVec3;
  system: IntVec3;
  /** Offset in meters within the current system cell (float64). */
  local: FloatVec3;
}

/** 1 system cell = 10^13 meters (~66.8 AU). */
export const SYSTEM_CELL_METERS = 1e13;
/** 1000 systems per sector axis. */
export const SYSTEMS_PER_SECTOR = 1000;
/** 1000 sectors per galaxy axis. */
export const SECTORS_PER_GALAXY = 1000;

/** Local render-space threshold before floating origin recenters (meters). */
export const ORIGIN_RECENTER_THRESHOLD = 2000;

/** Astronomical unit in meters. */
export const AU_METERS = 1.495978707e11;
/** Light year in meters. */
export const LY_METERS = 9.4607304725808e15;

export function createCoords(
  galaxy: IntVec3 = { x: 0, y: 0, z: 0 },
  sector: IntVec3 = { x: 0, y: 0, z: 0 },
  system: IntVec3 = { x: 0, y: 0, z: 0 },
  local: FloatVec3 = { x: 0, y: 0, z: 0 },
): HierarchicalCoords {
  const c: HierarchicalCoords = {
    galaxy: { ...galaxy },
    sector: { ...sector },
    system: { ...system },
    local: { ...local },
  };
  normalizeCoords(c);
  return c;
}

export function cloneCoords(src: HierarchicalCoords): HierarchicalCoords {
  return {
    galaxy: { ...src.galaxy },
    sector: { ...src.sector },
    system: { ...src.system },
    local: { ...src.local },
  };
}

/** Carry overflow symmetrically around [-half, +half] across all 4 levels. */
export function normalizeCoords(c: HierarchicalCoords): void {
  const halfSys = SYSTEM_CELL_METERS * 0.5;
  const axes: Array<'x' | 'y' | 'z'> = ['x', 'y', 'z'];

  for (const axis of axes) {
    if (c.local[axis] >= halfSys || c.local[axis] < -halfSys) {
      const carrySys = Math.floor((c.local[axis] + halfSys) / SYSTEM_CELL_METERS);
      c.local[axis] -= carrySys * SYSTEM_CELL_METERS;
      c.system[axis] += carrySys;
    }

    if (c.system[axis] >= SYSTEMS_PER_SECTOR || c.system[axis] < 0) {
      const carrySec = Math.floor(c.system[axis] / SYSTEMS_PER_SECTOR);
      c.system[axis] -= carrySec * SYSTEMS_PER_SECTOR;
      c.sector[axis] += carrySec;
    }

    if (c.sector[axis] >= SECTORS_PER_GALAXY || c.sector[axis] < 0) {
      const carryGal = Math.floor(c.sector[axis] / SECTORS_PER_GALAXY);
      c.sector[axis] -= carryGal * SECTORS_PER_GALAXY;
      c.galaxy[axis] += carryGal;
    }
  }
}

/** Add a float64 displacement in meters to hierarchical coordinates. */
export function addMetersInPlace(
  c: HierarchicalCoords,
  dx: number,
  dy: number,
  dz: number,
): void {
  c.local.x += dx;
  c.local.y += dy;
  c.local.z += dz;
  normalizeCoords(c);
}

/**
 * Exact float64 vector (target - origin) in meters.
 * Safe for rendering offsets relative to the floating origin.
 */
export function diffMeters(
  target: HierarchicalCoords,
  origin: HierarchicalCoords,
  out: FloatVec3,
): FloatVec3 {
  const dGx = target.galaxy.x - origin.galaxy.x;
  const dGy = target.galaxy.y - origin.galaxy.y;
  const dGz = target.galaxy.z - origin.galaxy.z;

  const dSx = target.sector.x - origin.sector.x + dGx * SECTORS_PER_GALAXY;
  const dSy = target.sector.y - origin.sector.y + dGy * SECTORS_PER_GALAXY;
  const dSz = target.sector.z - origin.sector.z + dGz * SECTORS_PER_GALAXY;

  const dSysX = target.system.x - origin.system.x + dSx * SYSTEMS_PER_SECTOR;
  const dSysY = target.system.y - origin.system.y + dSy * SYSTEMS_PER_SECTOR;
  const dSysZ = target.system.z - origin.system.z + dSz * SYSTEMS_PER_SECTOR;

  out.x = dSysX * SYSTEM_CELL_METERS + (target.local.x - origin.local.x);
  out.y = dSysY * SYSTEM_CELL_METERS + (target.local.y - origin.local.y);
  out.z = dSysZ * SYSTEM_CELL_METERS + (target.local.z - origin.local.z);
  return out;
}

export function formatDistance(meters: number): string {
  const abs = Math.abs(meters);
  if (abs < 1000) return `${Math.round(abs)} m`;
  const km = abs / 1000;
  if (km < 100) return `${km.toFixed(1)} km`;
  if (km < 1e6) return `${Math.round(km).toLocaleString('fr-FR')} km`;
  if (abs < AU_METERS * 0.25) return `${(km / 1e6).toFixed(2)} M km`;
  if (abs < LY_METERS * 0.02) return `${(abs / AU_METERS).toFixed(2)} UA`;
  return `${(abs / LY_METERS).toFixed(2)} al`;
}

export function formatSpeed(metersPerSecond: number): { value: string; unit: string } {
  const spd = Math.max(0, Number.isFinite(metersPerSecond) ? metersPerSecond : 0);
  if (spd < 1000) {
    return { value: Math.round(spd).toString(), unit: 'm/s' };
  }
  const kms = spd / 1000;
  if (kms < 30000) {
    return {
      value: kms < 100 ? kms.toFixed(1) : Math.round(kms).toLocaleString('fr-FR'),
      unit: 'km/s',
    };
  }
  const lyPerSec = spd / LY_METERS;
  if (lyPerSec >= 0.05) {
    const val =
      lyPerSec >= 1000
        ? Math.round(lyPerSec).toLocaleString('fr-FR')
        : lyPerSec >= 10
          ? lyPerSec.toFixed(1)
          : lyPerSec.toFixed(2);
    return { value: val.replace('.', ','), unit: 'al/s' };
  }
  const auPerSec = spd / AU_METERS;
  if (auPerSec >= 0.25) {
    const val =
      auPerSec >= 100
        ? Math.round(auPerSec).toLocaleString('fr-FR')
        : auPerSec >= 10
          ? auPerSec.toFixed(1)
          : auPerSec.toFixed(2);
    return { value: val.replace('.', ','), unit: 'UA/s' };
  }
  const cRatio = spd / 299792458;
  return {
    value: (cRatio >= 10 ? cRatio.toFixed(1) : cRatio.toFixed(2)).replace('.', ','),
    unit: 'c',
  };
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 1) return '< 1 s';
  if (seconds < 60) return `${Math.ceil(seconds)} s`;
  if (seconds < 3600) {
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return s > 0 ? `${m}m ${s.toString().padStart(2, '0')}s` : `${m}m`;
  }
  if (seconds < 86400) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return m > 0 ? `${h}h ${m.toString().padStart(2, '0')}m` : `${h}h`;
  }
  const days = seconds / 86400;
  if (days < 365) return `${Math.round(days)} j`;
  return '> 1 an';
}

export function formatCoordsCompact(c: HierarchicalCoords): string {
  const g = `${c.galaxy.x}·${c.galaxy.y}·${c.galaxy.z}`;
  const s = `${c.sector.x}·${c.sector.y}·${c.sector.z}`;
  const sy = `${c.system.x}·${c.system.y}·${c.system.z}`;
  return `G ${g} / S ${s} / ★ ${sy}`;
}

export function formatLocalOffset(c: HierarchicalCoords): string {
  const km = (v: number) => {
    const k = v / 1000;
    if (Math.abs(k) >= 1e6) return `${(k / 1e6).toFixed(2)}G`;
    if (Math.abs(k) >= 1e3) return `${(k / 1e3).toFixed(1)}M`;
    return k.toFixed(1);
  };
  return `${km(c.local.x)} · ${km(c.local.y)} · ${km(c.local.z)} km`;
}
