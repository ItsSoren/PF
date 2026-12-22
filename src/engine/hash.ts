/**
 * Deterministic CPU integer hashing and PRNG.
 * Zero Math.random() calls anywhere in the procedural pipeline.
 */

export const GENERATOR_VERSION = 1;
export const DEFAULT_SEED_STRING = 'ASTRAEA-001';

/** FNV-1a 32-bit string hash for converting human seeds into uint32. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return mix32(h >>> 0);
}

/** Murmur3-inspired finalizer for strong bit avalanche. */
export function mix32(value: number): number {
  let x = value >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

/** Combine arbitrary integer coordinates with a seed and salt into a uint32. */
export function hashIntegers(seed: number, ...values: number[]): number {
  let h = mix32(seed ^ Math.imul(GENERATOR_VERSION, 0x9e3779b1));
  for (let i = 0; i < values.length; i++) {
    const v = Math.imul(values[i] | 0, 0x27d4eb2d) >>> 0;
    h = mix32((h ^ v ^ Math.imul(i + 1, 0x165667b1)) >>> 0);
  }
  return h >>> 0;
}

/** Convert uint32 to a uniform float in [0, 1). */
export function uintToFloat(u: number): number {
  return (u >>> 0) / 4294967296;
}

/** Convenient aliases used by tactical/combat procedural generators. */
export const hashInt = mix32;
export const hashToUnit = uintToFloat;

/** Stateful deterministic PRNG (SplitMix32 variant). */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** Next unsigned 32-bit integer. */
  nextUint(): number {
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let z = this.state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  }

  /** Float in [0, 1). */
  nextFloat(): number {
    return uintToFloat(this.nextUint());
  }

  /** Float in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.nextFloat();
  }

  /** Signed float in [-1, 1). */
  signed(): number {
    return this.nextFloat() * 2 - 1;
  }

  /** Integer in [min, max] inclusive. */
  int(min: number, max: number): number {
    return min + Math.floor(this.nextFloat() * (max - min + 1));
  }

  /** Deterministic unit direction vector written into out array. */
  unitVector(out: [number, number, number]): [number, number, number] {
    const z = this.signed();
    const phi = this.range(0, Math.PI * 2);
    const r = Math.sqrt(Math.max(0, 1 - z * z));
    out[0] = r * Math.cos(phi);
    out[1] = z;
    out[2] = r * Math.sin(phi);
    return out;
  }
}

/** Deterministic 3D integer-lattice value noise in [0, 1] for textures/geometry. */
export function hashNoise3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = uintToFloat(hashIntegers(seed, ix, iy, iz));
  const n100 = uintToFloat(hashIntegers(seed, ix + 1, iy, iz));
  const n010 = uintToFloat(hashIntegers(seed, ix, iy + 1, iz));
  const n110 = uintToFloat(hashIntegers(seed, ix + 1, iy + 1, iz));
  const n001 = uintToFloat(hashIntegers(seed, ix, iy, iz + 1));
  const n101 = uintToFloat(hashIntegers(seed, ix + 1, iy, iz + 1));
  const n011 = uintToFloat(hashIntegers(seed, ix, iy + 1, iz + 1));
  const n111 = uintToFloat(hashIntegers(seed, ix + 1, iy + 1, iz + 1));

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;

  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;

  return nxy0 + (nxy1 - nxy0) * uz;
}
