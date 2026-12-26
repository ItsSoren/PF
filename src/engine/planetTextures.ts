import * as THREE from 'three';
import { hashIntegers, hashNoise3, SeededRng } from './hash';
import { samplePlanetTerrain, type PlanetParams } from './planetNoise';

export interface PlanetTextureSet {
  rings: THREE.CanvasTexture;
  atmoHalo: THREE.CanvasTexture;
  rockDetailBump: THREE.CanvasTexture;
  field: THREE.Data3DTexture;
  pointGlow: THREE.CanvasTexture;
  dispose: () => void;
}

export interface BakedPlanetMaps {
  albedo: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  dispose: () => void;
}

/** Generate shared reusable procedural cloud, ring, rock bump, halo, and point textures. */
export function createPlanetTextures(seed: number, maxAnisotropy: number, _isMobile = false): PlanetTextureSet {

  // 2. High-resolution 2048px aperiodic planetary ring radial strip
  // (many fine bands of varied widths & opacities separated by crisp dark empty gaps — zero repeating sine stripes!)
  const rw = 2048;
  const rh = 4;
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = rw;
  ringCanvas.height = rh;
  const rctx = ringCanvas.getContext('2d')!;
  const rRng = new SeededRng(hashIntegers(seed, 7202));

  const smooth = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  // Precompute smooth aperiodic 1D value-noise tables (eliminates all repeating sine periodicity)
  const makeNoise1D = (n: number): Float32Array => {
    const arr = new Float32Array(n);
    for (let i = 0; i < n; i++) arr[i] = rRng.nextFloat();
    return arr;
  };
  const sample1D = (arr: Float32Array, u: number): number => {
    const pos = Math.max(0, Math.min(arr.length - 1.001, u * (arr.length - 1)));
    const i = Math.floor(pos);
    const f = pos - i;
    const s = f * f * (3 - 2 * f);
    return arr[i] + (arr[i + 1] - arr[i]) * s;
  };
  const nBroad = makeNoise1D(28);
  const nMed = makeNoise1D(92);
  const nFine = makeNoise1D(260);
  const nColor = makeNoise1D(64);

  // Discrete varied-width ringlet bands (width, peak opacity, warm/cool shift)
  interface RingBand { start: number; end: number; opacity: number; tint: number; }
  const bands: RingBand[] = [];
  let cursor = 0.035;
  while (cursor < 0.965) {
    // Occasional dark empty gap of varied width
    const gapRoll = rRng.nextFloat();
    if (gapRoll < 0.24) {
      cursor += rRng.range(0.004, 0.022);
      if (cursor >= 0.965) break;
    }
    const width = gapRoll > 0.72 ? rRng.range(0.020, 0.055) : rRng.range(0.004, 0.018);
    const end = Math.min(0.97, cursor + width);
    bands.push({
      start: cursor,
      end,
      opacity: rRng.range(0.18, 0.92),
      tint: rRng.range(-1, 1),
    });
    cursor = end + rRng.range(0.001, 0.006);
  }

  // Major dark astronomical divisions (zero uniform walls)
  const majorGaps: Array<{ c: number; halfW: number; depth: number }> = [
    { c: 0.205, halfW: 0.016, depth: 0.94 }, // inner crepe gap
    { c: 0.562, halfW: 0.032, depth: 0.985 }, // wide Cassini-like dark division
    { c: 0.742, halfW: 0.009, depth: 0.92 }, // mid-A dark void
    { c: 0.858, halfW: 0.007, depth: 0.95 }, // narrow Encke-like dark void
    { c: 0.928, halfW: 0.011, depth: 0.92 }, // separation before outer tenuous ring
  ];

  const img = rctx.createImageData(rw, rh);
  for (let x = 0; x < rw; x++) {
    const t = x / (rw - 1);

    // Outer smooth taper envelope
    const globalEnv = smooth(0.02, 0.09, t) * (1 - smooth(0.945, 0.992, t));
    // Regional density profile: dusky C, dense rich B, structured A, tenuous outer strands
    let zoneWeight = 0.28;
    if (t < 0.205) zoneWeight = 0.24 + 0.18 * sample1D(nBroad, t);
    else if (t < 0.562) zoneWeight = 0.72 + 0.28 * sample1D(nBroad, t);
    else if (t < 0.928) zoneWeight = 0.44 + 0.34 * sample1D(nBroad, t);
    else zoneWeight = 0.26 + 0.28 * sample1D(nFine, t);

    // Sum discrete varied-width bands
    let bandAlpha = 0.0;
    let bandTint = 0.0;
    for (let b = 0; b < bands.length; b++) {
      const bd = bands[b];
      if (t < bd.start || t > bd.end) continue;
      const edge = Math.min(0.0035, (bd.end - bd.start) * 0.28);
      const m = smooth(bd.start, bd.start + edge, t) * (1 - smooth(bd.end - edge, bd.end, t));
      bandAlpha = Math.max(bandAlpha, m * bd.opacity);
      bandTint = bd.tint;
    }

    // Smooth aperiodic sub-band density variation (safe Nyquist frequency for mipmaps)
    const subMod = 0.56 + 0.24 * sample1D(nMed, t) + 0.20 * sample1D(nFine, t);
    let alpha = globalEnv * zoneWeight * (bandAlpha * 0.82 + 0.18 * sample1D(nMed, t)) * subMod;

    // Carve crisp dark empty divisions
    for (let g = 0; g < majorGaps.length; g++) {
      const mg = majorGaps[g];
      const dist = Math.abs(t - mg.c);
      if (dist < mg.halfW * 1.4) {
        const cut = 1 - smooth(mg.halfW * 0.45, mg.halfW * 1.25, dist);
        alpha *= 1 - cut * mg.depth;
      }
    }
    alpha = Math.max(0, Math.min(0.92, alpha));

    // Subtle natural ice/silicate color variation across bands (warm cream/sand -> pale slate/frost)
    const cShift = (sample1D(nColor, t) - 0.5) * 34 + bandTint * 16;
    const baseR = t < 0.21 ? 128 : t < 0.56 ? 196 : t < 0.93 ? 174 : 184;
    const baseG = t < 0.21 ? 132 : t < 0.56 ? 182 : t < 0.93 ? 178 : 190;
    const baseB = t < 0.21 ? 144 : t < 0.56 ? 162 : t < 0.93 ? 188 : 202;

    const r = Math.min(255, Math.max(0, Math.round(baseR + cShift)));
    const g = Math.min(255, Math.max(0, Math.round(baseG + cShift * 0.86)));
    const b = Math.min(255, Math.max(0, Math.round(baseB + cShift * 0.62)));
    const aByte = Math.min(255, Math.max(0, Math.round(alpha * 255)));

    for (let y = 0; y < rh; y++) {
      const idx = (y * rw + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = aByte;
    }
  }
  rctx.putImageData(img, 0, 0);

  const rings = new THREE.CanvasTexture(ringCanvas);
  rings.colorSpace = THREE.SRGBColorSpace;
  rings.wrapS = THREE.ClampToEdgeWrapping;
  rings.wrapT = THREE.ClampToEdgeWrapping;
  rings.generateMipmaps = true;
  rings.minFilter = THREE.LinearMipmapLinearFilter;
  rings.magFilter = THREE.LinearFilter;
  rings.anisotropy = Math.min(16, maxAnisotropy);

  // 3. Soft radial atmospheric limb glow sprite texture
  const as = 256;
  const atmoCanvas = document.createElement('canvas');
  atmoCanvas.width = as;
  atmoCanvas.height = as;
  const actx = atmoCanvas.getContext('2d')!;
  const half = as / 2;
  const aGrad = actx.createRadialGradient(half, half, half * 0.52, half, half, half);
  aGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.0)');
  aGrad.addColorStop(0.24, 'rgba(255, 255, 255, 0.08)');
  aGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.32)');
  aGrad.addColorStop(0.58, 'rgba(255, 255, 255, 0.14)');
  aGrad.addColorStop(0.78, 'rgba(255, 255, 255, 0.035)');
  aGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  actx.fillStyle = aGrad;
  actx.fillRect(0, 0, as, as);

  const atmoHalo = new THREE.CanvasTexture(atmoCanvas);
  atmoHalo.colorSpace = THREE.SRGBColorSpace;

  // 4. Seamless tileable stratified rocky micro-grain bump map (active strictly below 2 km!)
  const rs = 256;
  const rockCanvas = document.createElement('canvas');
  rockCanvas.width = rs;
  rockCanvas.height = rs;
  const rkCtx = rockCanvas.getContext('2d')!;
  const rkData = rkCtx.createImageData(rs, rs);
  const rkSeed = hashIntegers(seed, 7303);

  for (let py = 0; py < rs; py++) {
    const v = (py / rs) * Math.PI * 2;
    const cv = Math.cos(v);
    const sv = Math.sin(v);
    for (let px = 0; px < rs; px++) {
      const u = (px / rs) * Math.PI * 2;
      const cu = Math.cos(u);
      const su = Math.sin(u);
      const n1 = hashNoise3(cu * 2.4 + 3.0, su * 2.4 + 1.5, cv * 2.4 + sv * 1.1, rkSeed);
      const n2 = hashNoise3(cu * 6.4 - sv * 1.6, su * 6.4 + cv * 1.6, cv * 5.2 - 2.0, rkSeed + 29);
      const n3 = hashNoise3(cu * 14.5 + 0.7, sv * 14.5 - 1.3, su * 11.2 + cv * 4.5, rkSeed + 67);
      const ridge = 1 - Math.abs(n2 * 2 - 1);
      const h = Math.max(0, Math.min(1, n1 * 0.4 + ridge * 0.38 + n3 * 0.22));
      const byte = Math.floor(h * 255);
      const idx = (py * rs + px) * 4;
      rkData.data[idx] = byte;
      rkData.data[idx + 1] = byte;
      rkData.data[idx + 2] = byte;
      rkData.data[idx + 3] = 255;
    }
  }
  rkCtx.putImageData(rkData, 0, 0);

  const rockDetailBump = new THREE.CanvasTexture(rockCanvas);
  rockDetailBump.colorSpace = THREE.NoColorSpace;
  rockDetailBump.wrapS = THREE.RepeatWrapping;
  rockDetailBump.wrapT = THREE.RepeatWrapping;
  rockDetailBump.generateMipmaps = true;
  rockDetailBump.minFilter = THREE.LinearMipmapLinearFilter;
  rockDetailBump.magFilter = THREE.LinearFilter;
  rockDetailBump.anisotropy = Math.min(8, maxAnisotropy);

  // 5. Crisp luminous planet/star distant point glow
  const ps = 64;
  const ptCanvas = document.createElement('canvas');
  ptCanvas.width = ps;
  ptCanvas.height = ps;
  const ptCtx = ptCanvas.getContext('2d')!;
  const pHalf = ps / 2;
  const pGrad = ptCtx.createRadialGradient(pHalf, pHalf, 0, pHalf, pHalf, pHalf);
  pGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  pGrad.addColorStop(0.16, 'rgba(255, 255, 255, 0.92)');
  pGrad.addColorStop(0.42, 'rgba(255, 255, 255, 0.28)');
  pGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ptCtx.fillStyle = pGrad;
  ptCtx.fillRect(0, 0, ps, ps);
  const pointGlow = new THREE.CanvasTexture(ptCanvas);
  pointGlow.colorSpace = THREE.SRGBColorSpace;

  // One repeatable scalar field, linearly interpolated by the GPU.
  const voxels = new Uint8Array(40 ** 3);
  let state = 0x672b93;
  for (let i = 0; i < voxels.length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    voxels[i] = state & 255;
  }
  const field = new THREE.Data3DTexture(voxels, 40, 40, 40);
  field.format = THREE.RedFormat;
  field.wrapS = field.wrapT = field.wrapR = THREE.RepeatWrapping;
  field.minFilter = field.magFilter = THREE.LinearFilter;
  field.needsUpdate = true;
  return {
    field,
    rings,
    atmoHalo,
    rockDetailBump,
    pointGlow,
    dispose: () => {
      rings.dispose();
      atmoHalo.dispose();
      rockDetailBump.dispose();
      field.dispose();
      pointGlow.dispose();
    },
  };
}

/**
 * Generates a seamless 3-map orbital PBR set (Albedo + Relief Normal Map + Specular/Roughness Map)
 * sampled purely from 3D spherical noise with trilinear mipmaps + anisotropy.
 * Delivers gleaming sunlit oceans, crisp orbital mountain/crater relief, and zero moiré.
 */
export function createBakedPlanetMaps(
  params: PlanetParams,
  maxAnisotropy: number,
  isMobile: boolean,
): BakedPlanetMaps {
  const w = params.isMoon ? 512 : isMobile ? 512 : 1024;
  const h = w >> 1;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = w;
  albedoCanvas.height = h;
  const actx = albedoCanvas.getContext('2d')!;
  const albedoImg = actx.createImageData(w, h);
  const aData = albedoImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rctx = roughCanvas.getContext('2d')!;
  const roughImg = rctx.createImageData(w, h);
  const rData = roughImg.data;

  const heights = new Float32Array(w * h);
  const isGas = params.biome === 'gas-giant';
  const octaves = params.isMoon ? 5 : 6;

  // Match Three.js SphereGeometry UV mapping:
  // phi = u * 2*PI, theta = v * PI => x = -cos(phi)*sin(theta), y = cos(theta), z = sin(phi)*sin(theta)
  for (let py = 0; py < h; py++) {
    const theta = ((py + 0.5) / h) * Math.PI;
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    for (let px = 0; px < w; px++) {
      const phi = ((px + 0.5) / w) * Math.PI * 2;
      const sx = -Math.cos(phi) * sinT;
      const sy = cosT;
      const sz = Math.sin(phi) * sinT;

      const s = samplePlanetTerrain(
        sx,
        sy,
        sz,
        params.seed,
        params.heightScale,
        params.biome,
        octaves,
      );

      const pIdx = py * w + px;
      const idx = pIdx * 4;
      heights[pIdx] = s.isOcean ? 0 : Math.max(0, s.norm);

      aData[idx] = Math.min(255, Math.max(0, Math.round(s.r * 255)));
      aData[idx + 1] = Math.min(255, Math.max(0, Math.round(s.g * 255)));
      aData[idx + 2] = Math.min(255, Math.max(0, Math.round(s.b * 255)));
      aData[idx + 3] = 255;

      // Physically calibrated orbital roughness:
      // Oceans gleam sharply (0.20), ice sheets catch cool sheen (0.48), land/rock is matte (0.86-0.94)
      let rough = 0.9;
      if (s.isOcean) {
        rough = 0.2;
      } else if (params.biome === 'icy-world') {
        rough = 0.48 + (1 - Math.max(0, s.norm)) * 0.24;
      } else if (params.biome === 'gas-giant') {
        rough = 0.84;
      } else if (params.biome === 'temperate-ocean') {
        rough = s.norm > 0.64 ? 0.62 : 0.88;
      } else {
        rough = 0.92;
      }
      const rByte = Math.round(rough * 255);
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }
  actx.putImageData(albedoImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);

  // Synthesize tangent-space orbital normal map from height field for crisp terminator relief
  const normCanvas = document.createElement('canvas');
  normCanvas.width = w;
  normCanvas.height = h;
  const nctx = normCanvas.getContext('2d')!;
  const normImg = nctx.createImageData(w, h);
  const nData = normImg.data;
  const strength = isGas ? 0.0 : params.biome === 'rocky-arid' ? 5.6 : 4.5;

  for (let py = 0; py < h; py++) {
    const ym = Math.max(0, py - 1);
    const yp = Math.min(h - 1, py + 1);
    // Dampen pole horizontal derivative slightly to avoid polar pinching artifacts
    const sinPole = Math.sin(((py + 0.5) / h) * Math.PI);
    const poleFactor = Math.min(1, sinPole * 2.2);

    for (let px = 0; px < w; px++) {
      const idx = (py * w + px) * 4;
      if (isGas) {
        nData[idx] = 128;
        nData[idx + 1] = 128;
        nData[idx + 2] = 255;
        nData[idx + 3] = 255;
        continue;
      }
      const xm = (px - 1 + w) % w;
      const xp = (px + 1) % w;
      const hL = heights[py * w + xm];
      const hR = heights[py * w + xp];
      const hU = heights[ym * w + px];
      const hD = heights[yp * w + px];

      let nx = -(hR - hL) * strength * poleFactor;
      let ny = -(hD - hU) * strength * poleFactor;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;
    }
  }
  nctx.putImageData(normImg, 0, 0);

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  const albedo = configure(albedoCanvas, true);
  const normal = configure(normCanvas, false);
  const roughness = configure(roughCanvas, false);

  return {
    albedo,
    normal,
    roughness,
    dispose: () => {
      albedo.dispose();
      normal.dispose();
      roughness.dispose();
    },
  };
}
