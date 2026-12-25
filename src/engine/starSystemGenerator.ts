import {
  createCoords,
  type HierarchicalCoords,
  type IntVec3,
  SYSTEM_CELL_METERS,
} from './coordinates';
import { hashIntegers, SeededRng } from './hash';
import type { PlanetBiomeId, PlanetParams } from './planetNoise';

export type SpectralClass = 'O' | 'B' | 'A' | 'F' | 'G' | 'K' | 'M';

export interface HostStarSpec {
  id: string;
  name: string;
  spectralClass: SpectralClass;
  colorHex: number;
  lightHex: number;
  coronaHex: number;
  radius: number; // meters (visual radius in thousands of km)
  lightIntensity: number;
  coords: HierarchicalCoords;
}

export interface OrbitalBodySpec {
  params: PlanetParams;
  coords: HierarchicalCoords;
  orbitRadius: number;
  orbitAngle: number;
  orbitInclination: number;
}

export interface StarSystemSpec {
  key: string;
  name: string;
  galaxy: IntVec3;
  sector: IntVec3;
  system: IntVec3;
  star: HostStarSpec;
  bodies: OrbitalBodySpec[]; // planets + moons flattened with parentPlanetId on moons
  planetCount: number;
  heroPlanetId: string;
}

export interface NeighborStarSpec {
  id: string;
  name: string;
  spectralClass: SpectralClass;
  colorHex: number;
  galaxy: IntVec3;
  sector: IntVec3;
  system: IntVec3;
  coords: HierarchicalCoords;
  apparentMag?: number;
}

const STAR_PREFIXES = [
  'Solis',
  'Aurelia',
  'Vespera',
  'Lyraea',
  'Kaelen',
  'Thalassa',
  'Cygni',
  'Altairis',
  'Nereid',
  'Hyperion',
  'Orphea',
  'Caelum',
  'Draconis',
  'Valkor',
  'Siren',
  'Tethys',
  'Aethel',
  'Helios',
  'Ophiuchus',
  'Zephira',
];

const STAR_SUFFIXES = ['Prime', 'Major', 'Minor', 'A', 'B', 'IX', 'IV', 'VII', 'Nord', 'Vega'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const MOON_LETTERS = ['a', 'b', 'c'];

const SPECTRAL_TABLE: Array<{
  cls: SpectralClass;
  weight: number;
  tempK: number;
  colorHex: number;
  lightHex: number;
  coronaHex: number;
  radiusKm: [number, number];
  intensity: number;
}> = [
  { cls: 'O', weight: 4, tempK: 34000, colorHex: 0xa8ccff, lightHex: 0xcbe0ff, coronaHex: 0x7cb4ff, radiusKm: [210000, 300000], intensity: 2.35 },
  { cls: 'B', weight: 9, tempK: 18500, colorHex: 0xc4ddff, lightHex: 0xdceaff, coronaHex: 0x9bc4ff, radiusKm: [165000, 225000], intensity: 2.3 },
  { cls: 'A', weight: 14, tempK: 9200, colorHex: 0xedf4ff, lightHex: 0xf4f8ff, coronaHex: 0xcce0ff, radiusKm: [130000, 172000], intensity: 2.22 },
  { cls: 'F', weight: 18, tempK: 6700, colorHex: 0xfff8e8, lightHex: 0xfff6e5, coronaHex: 0xffe8c2, radiusKm: [105000, 138000], intensity: 2.15 },
  { cls: 'G', weight: 22, tempK: 5800, colorHex: 0xfff1d0, lightHex: 0xfff3dd, coronaHex: 0xffd796, radiusKm: [85000, 114000], intensity: 2.1 },
  { cls: 'K', weight: 19, tempK: 4400, colorHex: 0xffd2a0, lightHex: 0xffe1bd, coronaHex: 0xffb36b, radiusKm: [62000, 84000], intensity: 1.98 },
  { cls: 'M', weight: 14, tempK: 3200, colorHex: 0xff9e70, lightHex: 0xffb894, coronaHex: 0xff7742, radiusKm: [42000, 60000], intensity: 1.85 },
];

export interface DistantGalaxySpec {
  id: string;
  name: string;
  kindLabel: string;
  dir: [number, number, number]; // Unit direction matching COSMIC_SKY_FRAG
  galaxy: IntVec3;
  sector: IntVec3;
  system: IntVec3;
  colorHex: number;
}

export const DISTANT_GALAXIES: DistantGalaxySpec[] = [
  {
    id: 'galaxy:andromede-ix',
    name: 'Galaxie Andromède-IX',
    kindLabel: 'Galaxie spirale majeure',
    dir: [0.42, 0.72, 0.55],
    galaxy: { x: 1, y: 2, z: 1 },
    sector: { x: 420, y: 720, z: 550 },
    system: { x: 0, y: 0, z: 0 },
    colorHex: 0xaad4ff,
  },
  {
    id: 'galaxy:sombrero-v',
    name: 'Galaxie Sombrero-V',
    kindLabel: 'Galaxie spirale dorée',
    dir: [-0.74, -0.52, 0.42],
    galaxy: { x: -2, y: -1, z: 1 },
    sector: { x: 260, y: 480, z: 420 },
    system: { x: 0, y: 0, z: 0 },
    colorHex: 0xffd79e,
  },
  {
    id: 'galaxy:cygnus-a',
    name: 'Galaxie Cygnus-A',
    kindLabel: 'Galaxie elliptique violette',
    dir: [-0.28, -0.78, -0.56],
    galaxy: { x: -1, y: -2, z: -2 },
    sector: { x: 720, y: 220, z: 440 },
    system: { x: 0, y: 0, z: 0 },
    colorHex: 0xd8b4ff,
  },
  {
    id: 'galaxy:triangulum-k',
    name: 'Galaxie Triangulum-K',
    kindLabel: 'Galaxie spirale nacrée',
    dir: [0.84, 0.36, -0.40],
    galaxy: { x: 2, y: 1, z: -1 },
    sector: { x: 840, y: 360, z: 600 },
    system: { x: 0, y: 0, z: 0 },
    colorHex: 0xe6efff,
  },
  {
    id: 'galaxy:aether-omega',
    name: 'Galaxie Éther-Oméga',
    kindLabel: 'Galaxie lointaine azurée',
    dir: [-0.46, 0.68, 0.56],
    galaxy: { x: -1, y: 2, z: 2 },
    sector: { x: 540, y: 680, z: 560 },
    system: { x: 0, y: 0, z: 0 },
    colorHex: 0x8cc8ff,
  },
];

export function getSpectralTempK(cls: SpectralClass): number {
  return SPECTRAL_TABLE.find((s) => s.cls === cls)?.tempK ?? 5800;
}

export function systemCellKey(g: IntVec3, s: IntVec3, sys: IntVec3): string {
  return `${g.x},${g.y},${g.z}|${s.x},${s.y},${s.z}|${sys.x},${sys.y},${sys.z}`;
}

export function pickStarIdentity(
  universeSeed: number,
  galaxy: IntVec3,
  sector: IntVec3,
  system: IntVec3,
): { name: string; spec: (typeof SPECTRAL_TABLE)[number]; rng: SeededRng; sysSeed: number } {
  const isOrigin =
    galaxy.x === 0 && galaxy.y === 0 && galaxy.z === 0 &&
    sector.x === 0 && sector.y === 0 && sector.z === 0 &&
    system.x === 0 && system.y === 0 && system.z === 0;

  const sysSeed = hashIntegers(
    universeSeed,
    galaxy.x,
    galaxy.y,
    galaxy.z,
    sector.x,
    sector.y,
    sector.z,
    system.x,
    system.y,
    system.z,
    991,
  );
  const rng = new SeededRng(sysSeed);

  if (isOrigin) {
    return {
      name: 'Hélios-01',
      spec: SPECTRAL_TABLE[4], // Warm G-class sun
      rng,
      sysSeed,
    };
  }

  const pIdx = rng.int(0, STAR_PREFIXES.length - 1);
  const sIdx = rng.int(0, STAR_SUFFIXES.length - 1);
  const num = rng.int(10, 99);
  const name = rng.nextFloat() < 0.55
    ? `${STAR_PREFIXES[pIdx]}-${num}`
    : `${STAR_PREFIXES[pIdx]} ${STAR_SUFFIXES[sIdx]}`;

  const totalW = SPECTRAL_TABLE.reduce((acc, item) => acc + item.weight, 0);
  let roll = rng.range(0, totalW);
  let chosen = SPECTRAL_TABLE[4];
  for (const item of SPECTRAL_TABLE) {
    roll -= item.weight;
    if (roll <= 0) {
      chosen = item;
      break;
    }
  }

  return { name, spec: chosen, rng, sysSeed };
}

function getBiomePalette(biome: PlanetBiomeId, seed: number): {
  atmoColor: number;
  pointColor: number;
  cloudOpacity: number;
} {
  // Exact palette index parity with ORBITAL_PLANET_FRAG (uPaletteVariant = Math.abs(seed % 6))
  const idx = Math.abs(seed % 6);
  switch (biome) {
    case 'temperate-ocean':
      if (idx === 1) return { atmoColor: 0x3ecad0, pointColor: 0x62e2e0, cloudOpacity: 0.72 };
      if (idx === 2) return { atmoColor: 0x6b95c8, pointColor: 0x8bb2de, cloudOpacity: 0.78 };
      if (idx === 3) return { atmoColor: 0x8f6de8, pointColor: 0xb195f2, cloudOpacity: 0.68 };
      if (idx === 4) return { atmoColor: 0x45d6a4, pointColor: 0x70e6bc, cloudOpacity: 0.64 };
      if (idx === 5) return { atmoColor: 0x5aa6e8, pointColor: 0xd9b36c, cloudOpacity: 0.56 };
      return { atmoColor: 0x45a3ff, pointColor: 0x72c5ff, cloudOpacity: 0.80 };
    case 'icy-world':
      if (idx === 1) return { atmoColor: 0xbceeff, pointColor: 0xdaf4ff, cloudOpacity: 0.28 };
      if (idx === 2) return { atmoColor: 0x9e8ce0, pointColor: 0xbdaef0, cloudOpacity: 0.30 };
      if (idx === 3) return { atmoColor: 0x76e0d2, pointColor: 0x9eebe0, cloudOpacity: 0.32 };
      if (idx === 4) return { atmoColor: 0xd6b89e, pointColor: 0xe6cdb6, cloudOpacity: 0.16 };
      if (idx === 5) return { atmoColor: 0x7fa6d4, pointColor: 0xa2c0e6, cloudOpacity: 0.36 };
      return { atmoColor: 0x95dcff, pointColor: 0xbce8ff, cloudOpacity: 0.34 };
    case 'desert-world':
      if (idx === 1) return { atmoColor: 0xe2b270, pointColor: 0xf2c98d, cloudOpacity: 0.20 };
      if (idx === 2) return { atmoColor: 0xd46854, pointColor: 0xe68975, cloudOpacity: 0.22 };
      if (idx === 3) return { atmoColor: 0xd9d2c4, pointColor: 0xeae4d6, cloudOpacity: 0.14 };
      if (idx === 4) return { atmoColor: 0xe0a243, pointColor: 0xf0bb68, cloudOpacity: 0.26 };
      if (idx === 5) return { atmoColor: 0xc99492, pointColor: 0xdeadab, cloudOpacity: 0.22 };
      return { atmoColor: 0xd9894e, pointColor: 0xf1b67e, cloudOpacity: 0.24 };
    case 'gas-giant':
      if (idx === 1) return { atmoColor: 0x4fa6e8, pointColor: 0x8ad0ff, cloudOpacity: 0.0 };
      if (idx === 2) return { atmoColor: 0xd8c8a2, pointColor: 0xe5dac7, cloudOpacity: 0.0 };
      if (idx === 3) return { atmoColor: 0x4ec4b2, pointColor: 0x7adcd0, cloudOpacity: 0.0 };
      if (idx === 4) return { atmoColor: 0x9e74cc, pointColor: 0xc09ce6, cloudOpacity: 0.0 };
      if (idx === 5) return { atmoColor: 0xd96e38, pointColor: 0xf08c54, cloudOpacity: 0.0 };
      return { atmoColor: 0xd4965d, pointColor: 0xf4c48c, cloudOpacity: 0.0 };
    default:
      if (idx === 1) return { atmoColor: 0xd8884f, pointColor: 0xefa974, cloudOpacity: 0.0 };
      if (idx === 2) return { atmoColor: 0xa69478, pointColor: 0xc4b399, cloudOpacity: 0.0 };
      if (idx === 3) return { atmoColor: 0xe05824, pointColor: 0xf07a48, cloudOpacity: 0.14 };
      if (idx === 4) return { atmoColor: 0xcab042, pointColor: 0xdfca68, cloudOpacity: 0.10 };
      if (idx === 5) return { atmoColor: 0x7c96b8, pointColor: 0x9eb6d4, cloudOpacity: 0.0 };
      return { atmoColor: 0x9ea8b8, pointColor: 0xbac4d2, cloudOpacity: 0.0 };
  }
}

/**
 * Deterministically builds a complete star system (1 star, 4–10 diverse planets at thousands of km,
 * and orbiting moons) purely from CPU integer hashes.
 */
export function generateStarSystem(
  universeSeed: number,
  galaxy: IntVec3,
  sector: IntVec3,
  system: IntVec3,
): StarSystemSpec {
  const { name, spec, rng, sysSeed } = pickStarIdentity(universeSeed, galaxy, sector, system);
  const isOrigin =
    galaxy.x === 0 && galaxy.y === 0 && galaxy.z === 0 &&
    sector.x === 0 && sector.y === 0 && sector.z === 0 &&
    system.x === 0 && system.y === 0 && system.z === 0;

  const starRadius = rng.range(spec.radiusKm[0], spec.radiusKm[1]) * 1000;
  const starCoords = createCoords(galaxy, sector, system, { x: 0, y: 0, z: 0 });
  const star: HostStarSpec = {
    id: `star:${systemCellKey(galaxy, sector, system)}`,
    name,
    spectralClass: spec.cls,
    colorHex: spec.colorHex,
    lightHex: spec.lightHex,
    coronaHex: spec.coronaHex,
    radius: starRadius,
    lightIntensity: spec.intensity,
    coords: starCoords,
  };

  const bodies: OrbitalBodySpec[] = [];
  const planetCount = isOrigin ? 7 : rng.int(4, 10);

  // Guaranteed archetype variety in every system (4..10 planets) at realistic astronomical scales
  const originBiomes: Array<{ biome: PlanetBiomeId; rings: boolean; name: string; radiusKm: number; orbitKm: number; angle: number }> = [
    { biome: 'rocky-arid', rings: false, name: 'Pyros I', radiusKm: 1650, orbitKm: 18_500_000, angle: 0.55 },
    { biome: 'desert-world', rings: false, name: 'Duneia II', radiusKm: 2850, orbitKm: 36_000_000, angle: -0.45 },
    { biome: 'temperate-ocean', rings: true, name: 'Aurelia IV', radiusKm: 4200, orbitKm: 64_000_000, angle: 0.0 },
    { biome: 'icy-world', rings: false, name: 'Cryos V', radiusKm: 2950, orbitKm: 108_000_000, angle: 0.42 },
    { biome: 'gas-giant', rings: true, name: 'Jovian VI', radiusKm: 24_000, orbitKm: 182_000_000, angle: -0.28 },
    { biome: 'gas-giant', rings: false, name: 'Tempestas VII', radiusKm: 16_800, orbitKm: 278_000_000, angle: 1.15 },
    { biome: 'rocky-arid', rings: false, name: 'Nyx VIII', radiusKm: 1850, orbitKm: 390_000_000, angle: -1.45 },
  ];

  let prevOrbitKm = (starRadius / 1000) * 14 + rng.range(12_000_000, 22_000_000);
  let heroPlanetId = '';

  for (let i = 0; i < planetCount; i++) {
    const pSeed = hashIntegers(sysSeed, 400 + i * 31);
    const pRng = new SeededRng(pSeed);

    let biome: PlanetBiomeId;
    let hasRings = false;
    let radiusKm: number;
    let orbitKm: number;
    let angle: number;
    let pName: string;

    if (isOrigin) {
      const preset = originBiomes[i];
      biome = preset.biome;
      hasRings = preset.rings;
      radiusKm = preset.radiusKm;
      orbitKm = preset.orbitKm;
      angle = preset.angle;
      pName = preset.name;
    } else {
      const frac = i / Math.max(1, planetCount - 1);
      if (frac < 0.22) {
        biome = pRng.nextFloat() < 0.55 ? 'rocky-arid' : 'desert-world';
      } else if (frac < 0.52) {
        const pick = pRng.nextFloat();
        biome = pick < 0.4 ? 'temperate-ocean' : pick < 0.72 ? 'desert-world' : 'rocky-arid';
      } else if (frac < 0.8) {
        biome = pRng.nextFloat() < 0.58 ? 'gas-giant' : 'icy-world';
      } else {
        biome = pRng.nextFloat() < 0.65 ? 'icy-world' : 'rocky-arid';
      }

      hasRings = biome === 'gas-giant' ? pRng.nextFloat() < 0.6 : pRng.nextFloat() < 0.2;
      radiusKm =
        biome === 'gas-giant'
          ? pRng.range(14_000, 28_000)
          : biome === 'temperate-ocean'
            ? pRng.range(3_200, 5_400)
            : pRng.range(1_350, 3_600);

      orbitKm = prevOrbitKm * pRng.range(1.42, 1.72) + (biome === 'gas-giant' ? 24_000_000 : 8_000_000);
      prevOrbitKm = orbitKm;
      angle = pRng.range(-Math.PI, Math.PI);
      pName = `${name.split(' ')[0]} ${ROMAN[i] ?? String(i + 1)}`;
    }

    const inclination = pRng.range(-0.075, 0.075);
    const orbitMeters = orbitKm * 1000;
    const px = Math.cos(angle) * orbitMeters;
    const py = Math.sin(inclination) * orbitMeters;
    const pz = Math.sin(angle) * orbitMeters;

    const palette = getBiomePalette(biome, pSeed);
    const radiusMeters = radiusKm * 1000;
    // Realistic macro relief (mountains ~6-24 km tall on 1,400..5,400 km spheres)
    const heightScale = biome === 'gas-giant' ? 0 : Math.max(4_800, Math.min(24_000, radiusMeters * 0.0065));
    const planetId = `planet:${systemCellKey(galaxy, sector, system)}:${i}`;

    const planetCoords = createCoords(galaxy, sector, system, { x: px, y: py, z: pz });
    const params: PlanetParams = {
      id: planetId,
      name: pName,
      seed: pSeed,
      radius: radiusMeters,
      heightScale,
      seaLevel: 0,
      biome,
      hasRings,
      ringInnerRatio: biome === 'gas-giant' ? 1.42 : 1.5,
      ringOuterRatio: biome === 'gas-giant' ? 2.45 : 2.28,
      ringTiltRad: pRng.range(0.18, 0.44) * (pRng.nextFloat() < 0.5 ? 1 : -1),
      cloudOpacity: palette.cloudOpacity,
      atmosphereColor: palette.atmoColor,
      pointColor: palette.pointColor,
      isMoon: false,
    };

    bodies.push({
      params,
      coords: planetCoords,
      orbitRadius: orbitMeters,
      orbitAngle: angle,
      orbitInclination: inclination,
    });

    if (isOrigin && i === 2) {
      heroPlanetId = planetId;
    } else if (!heroPlanetId && (biome === 'temperate-ocean' || i === Math.min(2, planetCount - 1))) {
      heroPlanetId = planetId;
    }

    // Generate 0..2 orbiting moons around planets (guaranteed moons on Aurelia IV, Duneia II, Jovian VI, etc.)
    let moonCount = 0;
    if (isOrigin) {
      moonCount = i === 4 ? 2 : i === 1 || i === 2 || i === 3 || i === 5 ? 1 : 0;
    } else {
      moonCount = biome === 'gas-giant' ? pRng.int(1, 2) : pRng.nextFloat() < 0.52 ? 1 : 0;
    }

    for (let m = 0; m < moonCount; m++) {
      const mSeed = hashIntegers(pSeed, 700 + m * 19);
      const mRng = new SeededRng(mSeed);
      const mBiome: PlanetBiomeId = mRng.nextFloat() < 0.48 ? 'icy-world' : 'rocky-arid';
      const mRadiusKm = Math.min(radiusKm * 0.25, mRng.range(380, 1_100));
      const mRadius = mRadiusKm * 1000;
      const minClear = hasRings ? radiusMeters * (params.ringOuterRatio + 0.65) : radiusMeters * 3.4;
      const mOrbit = minClear + (m + 1) * mRng.range(28_000_000, 86_000_000);
      const mAngle = mRng.range(0, Math.PI * 2);
      const mIncl = mRng.range(-0.18, 0.18);
      const mPal = getBiomePalette(mBiome, mSeed);

      const mx = px + Math.cos(mAngle) * mOrbit;
      const my = py + Math.sin(mIncl) * mOrbit;
      const mz = pz + Math.sin(mAngle) * mOrbit;

      const moonId = `moon:${systemCellKey(galaxy, sector, system)}:${i}:${m}`;
      bodies.push({
        params: {
          id: moonId,
          name: `${pName}-${MOON_LETTERS[m] ?? m + 1}`,
          seed: mSeed,
          radius: mRadius,
          heightScale: Math.max(2_400, Math.min(11_000, mRadius * 0.011)),
          seaLevel: 0,
          biome: mBiome,
          hasRings: false,
          ringInnerRatio: 1.5,
          ringOuterRatio: 2.0,
          ringTiltRad: 0,
          cloudOpacity: 0,
          atmosphereColor: mPal.atmoColor,
          pointColor: mPal.pointColor,
          isMoon: true,
          parentPlanetId: planetId,
        },
        coords: createCoords(galaxy, sector, system, { x: mx, y: my, z: mz }),
        orbitRadius: mOrbit,
        orbitAngle: mAngle,
        orbitInclination: mIncl,
      });
    }
  }

  return {
    key: systemCellKey(galaxy, sector, system),
    name,
    galaxy: { ...galaxy },
    sector: { ...sector },
    system: { ...system },
    star,
    bodies,
    planetCount,
    heroPlanetId: heroPlanetId || bodies[0].params.id,
  };
}

/**
 * Generates deterministic reachable neighboring stars in adjacent system cells around the ship.
 * Each star corresponds to a real star system that can be targeted and reached via hyperspace.
 */
export function generateNeighborStars(
  universeSeed: number,
  currentCoords: HierarchicalCoords,
): NeighborStarSpec[] {
  const neighbors: NeighborStarSpec[] = [];
  const baseG = currentCoords.galaxy;
  const baseS = currentCoords.sector;
  const baseSys = currentCoords.system;

  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dz = -2; dz <= 2; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        // Deterministic spatial sparsity (~38% of neighbor cells host a bright reachable star)
        const cellCoord = createCoords(baseG, baseS, {
          x: baseSys.x + dx,
          y: baseSys.y + dy,
          z: baseSys.z + dz,
        });
        const presenceHash = hashIntegers(
          universeSeed,
          cellCoord.galaxy.x,
          cellCoord.galaxy.y,
          cellCoord.galaxy.z,
          cellCoord.sector.x,
          cellCoord.sector.y,
          cellCoord.sector.z,
          cellCoord.system.x,
          cellCoord.system.y,
          cellCoord.system.z,
          1777,
        );
        const distManhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        const keep = distManhattan === 1 ? (presenceHash % 100) < 62 : (presenceHash % 100) < 28;
        if (!keep) continue;

        const { name, spec, rng } = pickStarIdentity(
          universeSeed,
          cellCoord.galaxy,
          cellCoord.sector,
          cellCoord.system,
        );
        // Subtle deterministic jitter within each cell so neighboring stars look organic in the sky
        const jScale = SYSTEM_CELL_METERS * 0.28;
        const starCoords = createCoords(
          cellCoord.galaxy,
          cellCoord.sector,
          cellCoord.system,
          {
            x: rng.range(-jScale, jScale),
            y: rng.range(-jScale * 0.65, jScale * 0.65),
            z: rng.range(-jScale, jScale),
          },
        );

        neighbors.push({
          id: `neighbor:${systemCellKey(cellCoord.galaxy, cellCoord.sector, cellCoord.system)}`,
          name,
          spectralClass: spec.cls,
          colorHex: spec.colorHex,
          galaxy: { ...cellCoord.galaxy },
          sector: { ...cellCoord.sector },
          system: { ...cellCoord.system },
          coords: starCoords,
          apparentMag: 0.88,
        });
      }
    }
  }

  return neighbors;
}

/**
 * Generates the entire visible 3D galactic catalog of real, deterministic stars:
 * - Local solar neighborhood (adjacent system cells, ~0.001..0.01 AL)
 * - Sector clusters & tilted Milky Way galactic arms / halo across the galaxy
 * EVERY single rendered star dot belongs to a genuine visitable star system!
 */
export function generateGalacticStars(
  universeSeed: number,
  currentCoords: HierarchicalCoords,
  totalCount: number,
): NeighborStarSpec[] {
  const stars: NeighborStarSpec[] = [];
  const seenKeys = new Set<string>();
  const originKey = systemCellKey(currentCoords.galaxy, currentCoords.sector, currentCoords.system);
  seenKeys.add(originKey);

  const pushStar = (
    gal: IntVec3,
    sec: IntVec3,
    sys: IntVec3,
    mag: number,
  ) => {
    const norm = createCoords(gal, sec, sys);
    const key = systemCellKey(norm.galaxy, norm.sector, norm.system);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);

    const { name, spec, rng } = pickStarIdentity(
      universeSeed,
      norm.galaxy,
      norm.sector,
      norm.system,
    );
    const jScale = SYSTEM_CELL_METERS * 0.28;
    const starCoords = createCoords(norm.galaxy, norm.sector, norm.system, {
      x: rng.range(-jScale, jScale),
      y: rng.range(-jScale * 0.65, jScale * 0.65),
      z: rng.range(-jScale, jScale),
    });

    stars.push({
      id: `neighbor:${key}`,
      name,
      spectralClass: spec.cls,
      colorHex: spec.colorHex,
      galaxy: { ...norm.galaxy },
      sector: { ...norm.sector },
      system: { ...norm.system },
      coords: starCoords,
      apparentMag: mag,
    });
  };

  // 1. Complete local solar neighborhood (within 3 system cells -> closest neighbors always listed & selectable)
  for (let dx = -3; dx <= 3; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dz = -3; dz <= 3; dz++) {
        if (dx === 0 && dy === 0 && dz === 0) continue;
        const sys = {
          x: currentCoords.system.x + dx,
          y: currentCoords.system.y + dy,
          z: currentCoords.system.z + dz,
        };
        const h = hashIntegers(
          universeSeed,
          currentCoords.galaxy.x,
          currentCoords.galaxy.y,
          currentCoords.galaxy.z,
          currentCoords.sector.x,
          currentCoords.sector.y,
          currentCoords.sector.z,
          sys.x,
          sys.y,
          sys.z,
          1777,
        );
        const manhattan = Math.abs(dx) + Math.abs(dy) + Math.abs(dz);
        const thresh = manhattan <= 2 ? 52 : 18;
        if ((h % 100) < thresh) {
          pushStar(currentCoords.galaxy, currentCoords.sector, sys, manhattan <= 2 ? 0.96 : 0.80);
        }
      }
    }
  }

  // 2. Deterministic galactic sky stars anchored in integer galactic/sector space (tilted along Milky Way + halo)
  const skyRng = new SeededRng(
    hashIntegers(universeSeed, currentCoords.galaxy.x, currentCoords.galaxy.y, currentCoords.galaxy.z, 4441),
  );
  const dir: [number, number, number] = [0, 0, 0];
  let safety = 0;

  while (stars.length < totalCount && safety < totalCount * 4) {
    safety++;
    skyRng.unitVector(dir);

    // 58% aligned softly along the tilted Milky Way galactic plane matching spaceEnvironment.ts
    if (stars.length < totalCount * 0.58) {
      const spread = skyRng.range(0.04, 0.30);
      const yFlat = dir[1] * spread;
      const d = Math.hypot(dir[0], yFlat, dir[2]) || 1;
      const nx = dir[0] / d;
      const ny = yFlat / d;
      const nz = dir[2] / d;
      dir[0] = nx;
      dir[1] = ny * 0.88 - nz * 0.31 + nx * 0.25;
      dir[2] = nz * 0.92 + ny * 0.22;
      const d2 = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      dir[0] /= d2;
      dir[1] /= d2;
      dir[2] /= d2;
    }

    // Span nearby sectors (0.3 AL) up to deep galactic spiral arms (60+ AL)
    const radialSec = Math.pow(skyRng.nextFloat(), 1.65) * 48 + 0.25;
    const sxFloat = currentCoords.sector.x + dir[0] * radialSec;
    const syFloat = currentCoords.sector.y + dir[1] * radialSec;
    const szFloat = currentCoords.sector.z + dir[2] * radialSec;

    const sec = {
      x: Math.floor(sxFloat),
      y: Math.floor(syFloat),
      z: Math.floor(szFloat),
    };
    const sys = {
      x: Math.min(999, Math.max(0, Math.floor((sxFloat - sec.x) * 1000))),
      y: Math.min(999, Math.max(0, Math.floor((syFloat - sec.y) * 1000))),
      z: Math.min(999, Math.max(0, Math.floor((szFloat - sec.z) * 1000))),
    };

    const mag = 0.34 + Math.pow(skyRng.nextFloat(), 2.1) * 0.66;
    pushStar(currentCoords.galaxy, sec, sys, mag);
  }

  return stars;
}

// ============================================================================
// Prompt 18 — Secteurs sûrs / disputés / ennemis, activités, bastions & bots
// ============================================================================

export type SectorSafety = 'safe' | 'contested' | 'enemy';

export type SectorContentKind =
  | 'patrol'
  | 'convoy'
  | 'wreck'
  | 'station'
  | 'ambush'
  | 'bastion';

export type SectorFactionId = 'alliance' | 'syndicate' | 'dominion' | 'rebel';

export interface SectorActivityNode {
  id: string;
  kind: SectorContentKind;
  label: string;
  factionId: SectorFactionId;
  count: number;
  threatRating: number; // 1..5
  resourceHint: 'metaux' | 'cristaux' | 'gaz' | 'alliages' | 'composants' | 'carburant' | 'credits';
}

export interface SectorBastionSpec {
  id: string;
  name: string;
  factionId: SectorFactionId;
  outputResource: 'metaux' | 'cristaux' | 'gaz' | 'alliages' | 'composants' | 'carburant';
  productionPerTick: number;
  strength: number;
  maxStrength: number;
}

export interface SectorProfile {
  key: string;
  safety: SectorSafety;
  safetyLabel: string;
  dangerLevel: number; // 1..5
  dangerLabel: string;
  controllingFactionId: SectorFactionId;
  controllingFactionLabel: string;
  contestingFactionId: SectorFactionId | null;
  activities: SectorActivityNode[];
  bastion: SectorBastionSpec | null;
  hasStation: boolean;
  hasAmbush: boolean;
  botSkirmishActive: boolean;
  activitiesSummary: string;
}

export interface SectorControlState {
  key: string;
  ownerFactionId: SectorFactionId;
  contestedByFactionId: SectorFactionId | null;
  bastionStrength: number;
  productionAccum: number;
}

const SECTOR_FACTION_LABELS: Record<SectorFactionId, string> = {
  rebel: 'Cellule rebelle',
  alliance: 'Alliance',
  syndicate: 'Syndicat',
  dominion: 'Dominion',
};

const SECTOR_SAFETY_LABELS: Record<SectorSafety, string> = {
  safe: 'Sûr',
  contested: 'Disputé',
  enemy: 'Ennemi',
};

const DANGER_LABELS = ['Calme', 'Modéré', 'Tendu', 'Dangereux', 'Critique'] as const;
const BASTION_PREFIXES = ['Bastion', 'Citadelle', 'Forge', 'Relais', 'Avant-poste'] as const;
const BASTION_RESOURCES = ['metaux', 'cristaux', 'gaz', 'alliages', 'composants', 'carburant'] as const;
const RIVAL_FACTIONS: readonly SectorFactionId[] = ['alliance', 'syndicate', 'dominion'];

export function getSectorFactionLabel(factionId: SectorFactionId): string {
  return SECTOR_FACTION_LABELS[factionId];
}

export function getSectorSafetyLabel(safety: SectorSafety): string {
  return SECTOR_SAFETY_LABELS[safety];
}

/**
 * Generates a deterministic tactical & economic sector profile from the universe seed
 * and hierarchical cell coordinates (safe, contested, or enemy).
 */
export function generateSectorProfile(
  universeSeed: number,
  galaxy: IntVec3,
  sector: IntVec3,
  system: IntVec3,
): SectorProfile {
  const key = systemCellKey(galaxy, sector, system);
  const isOrigin =
    galaxy.x === 0 && galaxy.y === 0 && galaxy.z === 0 &&
    sector.x === 0 && sector.y === 0 && sector.z === 0 &&
    system.x === 0 && system.y === 0 && system.z === 0;

  const seed = hashIntegers(
    universeSeed,
    galaxy.x,
    galaxy.y,
    galaxy.z,
    sector.x,
    sector.y,
    sector.z,
    system.x,
    system.y,
    system.z,
    8087,
  );
  const rng = new SeededRng(seed);

  let safety: SectorSafety;
  let dangerLevel: number;
  let controllingFactionId: SectorFactionId;
  let contestingFactionId: SectorFactionId | null = null;

  if (isOrigin) {
    safety = 'safe';
    dangerLevel = 1;
    controllingFactionId = 'rebel';
  } else {
    const roll = rng.nextFloat();
    if (roll < 0.30) {
      safety = 'safe';
      dangerLevel = rng.int(1, 2);
      controllingFactionId = rng.nextFloat() < 0.45 ? 'rebel' : 'alliance';
    } else if (roll < 0.68) {
      safety = 'contested';
      dangerLevel = rng.int(2, 4);
      controllingFactionId = RIVAL_FACTIONS[rng.int(0, RIVAL_FACTIONS.length - 1)];
      const others = RIVAL_FACTIONS.filter((f) => f !== controllingFactionId);
      contestingFactionId = others[rng.int(0, others.length - 1)];
    } else {
      safety = 'enemy';
      dangerLevel = rng.int(4, 5);
      controllingFactionId = RIVAL_FACTIONS[rng.int(0, RIVAL_FACTIONS.length - 1)];
      contestingFactionId = rng.nextFloat() < 0.35 ? 'rebel' : null;
    }
  }

  const activities: SectorActivityNode[] = [];
  const hasStation = isOrigin || safety === 'safe' || rng.nextFloat() < 0.42;
  if (hasStation) {
    activities.push({
      id: `${key}:station`,
      kind: 'station',
      label: safety === 'safe' ? 'Station franche' : 'Relais orbital',
      factionId: controllingFactionId,
      count: 1,
      threatRating: safety === 'enemy' ? 3 : 1,
      resourceHint: 'credits',
    });
  }

  // Patrols
  const patrolCount = safety === 'safe' ? 1 : safety === 'contested' ? rng.int(2, 3) : rng.int(3, 4);
  activities.push({
    id: `${key}:patrol`,
    kind: 'patrol',
    label: safety === 'safe' ? 'Patrouille légère' : 'Patrouilles armées',
    factionId: controllingFactionId,
    count: patrolCount,
    threatRating: dangerLevel,
    resourceHint: 'metaux',
  });

  // Convoys
  if (isOrigin || rng.nextFloat() < (safety === 'safe' ? 0.85 : safety === 'contested' ? 0.65 : 0.45)) {
    activities.push({
      id: `${key}:convoy`,
      kind: 'convoy',
      label: 'Convoi marchand',
      factionId: safety === 'enemy' ? controllingFactionId : 'alliance',
      count: rng.int(1, 2),
      threatRating: Math.max(1, dangerLevel - 1),
      resourceHint: 'carburant',
    });
  }

  // Wrecks
  const wreckCount = isOrigin ? 2 : rng.int(1, 3);
  activities.push({
    id: `${key}:wreck`,
    kind: 'wreck',
    label: wreckCount > 1 ? 'Champ d’épaves' : 'Épave dérivante',
    factionId: controllingFactionId,
    count: wreckCount,
    threatRating: Math.max(1, dangerLevel - 1),
    resourceHint: 'composants',
  });

  // Ambushes (never in origin safe sector)
  const hasAmbush = !isOrigin && (safety === 'enemy' ? rng.nextFloat() < 0.72 : safety === 'contested' ? rng.nextFloat() < 0.38 : false);
  if (hasAmbush) {
    activities.push({
      id: `${key}:ambush`,
      kind: 'ambush',
      label: 'Embuscade détectée',
      factionId: contestingFactionId ?? controllingFactionId,
      count: 1,
      threatRating: Math.min(5, dangerLevel + 1),
      resourceHint: 'alliages',
    });
  }

  // Producing faction bastion in contested & enemy sectors
  let bastion: SectorBastionSpec | null = null;
  if (safety !== 'safe') {
    const outRes = BASTION_RESOURCES[rng.int(0, BASTION_RESOURCES.length - 1)];
    const maxStrength = safety === 'enemy' ? 140 : 100;
    const startStrength = safety === 'enemy' ? rng.int(95, maxStrength) : rng.int(55, maxStrength);
    bastion = {
      id: `${key}:bastion`,
      name: `${BASTION_PREFIXES[rng.int(0, BASTION_PREFIXES.length - 1)]} ${SECTOR_FACTION_LABELS[controllingFactionId]}`,
      factionId: controllingFactionId,
      outputResource: outRes,
      productionPerTick: safety === 'enemy' ? 12 : 8,
      strength: startStrength,
      maxStrength,
    };
    activities.push({
      id: bastion.id,
      kind: 'bastion',
      label: bastion.name,
      factionId: controllingFactionId,
      count: 1,
      threatRating: dangerLevel,
      resourceHint: outRes,
    });
  }

  const botSkirmishActive = safety === 'contested' && contestingFactionId !== null;
  const tagMap: Record<SectorContentKind, string> = {
    patrol: 'Patrouilles',
    convoy: 'Convoi',
    wreck: 'Épaves',
    station: 'Station',
    ambush: 'Embuscade',
    bastion: 'Bastion',
  };
  const activitiesSummary = activities.map((a) => tagMap[a.kind]).join(' · ');

  return {
    key,
    safety,
    safetyLabel: SECTOR_SAFETY_LABELS[safety],
    dangerLevel,
    dangerLabel: DANGER_LABELS[Math.max(0, Math.min(4, dangerLevel - 1))],
    controllingFactionId,
    controllingFactionLabel: SECTOR_FACTION_LABELS[controllingFactionId],
    contestingFactionId,
    activities,
    bastion,
    hasStation,
    hasAmbush,
    botSkirmishActive,
    activitiesSummary,
  };
}

/**
 * Deterministically simulates faction bots contesting sectors and bastions producing resources.
 */
export function simulateSectorBotConflictStep(
  sectors: SectorProfile[],
  currentControl: Record<string, SectorControlState>,
  tickSeed: number,
  steps = 1,
): { nextControl: Record<string, SectorControlState>; events: string[] } {
  const nextControl: Record<string, SectorControlState> = { ...currentControl };
  const events: string[] = [];
  const iterations = Math.max(1, Math.min(10, Math.trunc(steps)));

  for (let sIdx = 0; sIdx < sectors.length; sIdx++) {
    const profile = sectors[sIdx];
    const existing = nextControl[profile.key];
    let ownerFactionId: SectorFactionId = existing?.ownerFactionId ?? profile.controllingFactionId;
    let contestedByFactionId: SectorFactionId | null =
      existing?.contestedByFactionId ?? profile.contestingFactionId;
    let bastionStrength =
      existing?.bastionStrength ?? profile.bastion?.strength ?? (profile.safety === 'enemy' ? 120 : 80);
    let productionAccum = existing?.productionAccum ?? 0;

    const maxStr = profile.bastion?.maxStrength ?? 100;
    const prodRate = profile.bastion?.productionPerTick ?? 0;

    for (let step = 0; step < iterations; step++) {
      // Bastions produce resources for their controlling faction
      if (prodRate > 0) {
        productionAccum += prodRate;
      }

      if (profile.safety === 'safe') continue;

      const stepRng = new SeededRng(
        hashIntegers(tickSeed, sIdx + 1, step + 1, profile.dangerLevel, 5197),
      );
      if (contestedByFactionId) {
        const pressure = stepRng.int(-8, 18);
        bastionStrength = Math.max(0, Math.min(maxStr, bastionStrength - pressure));
        if (bastionStrength === 0) {
          const prevOwner = ownerFactionId;
          ownerFactionId = contestedByFactionId;
          contestedByFactionId = prevOwner;
          bastionStrength = Math.round(maxStr * 0.65);
          events.push(
            `${SECTOR_FACTION_LABELS[ownerFactionId]} prend le contrôle du secteur ${profile.key}.`,
          );
        }
      } else if (stepRng.nextFloat() < 0.25) {
        const rivals = RIVAL_FACTIONS.filter((f) => f !== ownerFactionId);
        contestedByFactionId = rivals[stepRng.int(0, rivals.length - 1)];
        events.push(
          `Escarmouche signalée : ${SECTOR_FACTION_LABELS[contestedByFactionId]} conteste ${profile.key}.`,
        );
      }
    }

    nextControl[profile.key] = {
      key: profile.key,
      ownerFactionId,
      contestedByFactionId,
      bastionStrength,
      productionAccum,
    };
  }

  return { nextControl, events };
}


