import * as THREE from 'three';
import { hashIntegers, hashNoise3, SeededRng } from './hash';
import { samplePlanetTerrain, type PlanetParams } from './planetNoise';

export interface PlanetTextureSet {
  rings: THREE.CanvasTexture;
  atmoHalo: THREE.CanvasTexture;
  rockDetailBump: THREE.CanvasTexture;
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
export function createPlanetTextures(seed: number, maxAnisotropy: number, isMobile = false): PlanetTextureSet {

  // 2. High-resolution 2048px planetary ring radial strip (C, dense B, Cassini, A, Encke, Keeler, braided F)
  const rw = 2048;
  const rh = 16;
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = rw;
  ringCanvas.height = rh;
  const rctx = ringCanvas.getContext('2d')!;
  const rRng = new SeededRng(hashIntegers(seed, 7202));

  const smooth = (edge0: number, edge1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };

  for (let x = 0; x < rw; x++) {
    const t = x / (rw - 1);

    // Zone optical depth envelope matching gap-aware 3D asteroid sampler
    let env = 0;
    if (t < 0.21) {
      // C-ring (dusky translucent inner crepe band)
      env = smooth(0.015, 0.09, t) * (0.16 + 0.12 * Math.sin(t * 210.0) + 0.06 * Math.sin(t * 640.0));
    } else if (t < 0.565) {
      // B-ring (dense, richly striated warm ivory & dusty silicate ice)
      const rampIn = smooth(0.20, 0.25, t);
      const rampOut = 1 - smooth(0.545, 0.568, t);
      env = (0.70 + 0.30 * rampIn) * rampOut;
    } else if (t < 0.662) {
      // Cassini Division (crisp dark gap with whisper-thin inner dust strand)
      const centerStrand = Math.exp(-Math.pow((t - 0.614) / 0.008, 2)) * 0.14;
      env = 0.025 + centerStrand;
    } else if (t < 0.915) {
      // A-ring (structured ice lanes with sharp Encke & Keeler gaps)
      const rampIn = smooth(0.658, 0.678, t);
      const rampOut = 1 - smooth(0.90, 0.918, t);
      const encke = 1 - 0.94 * Math.exp(-Math.pow((t - 0.808) / 0.007, 2));
      const keeler = 1 - 0.88 * Math.exp(-Math.pow((t - 0.888) / 0.0032, 2));
      env = 0.66 * rampIn * rampOut * encke * keeler;
    } else {
      // Delicate outer braided F-ring thread
      const fBand = Math.exp(-Math.pow((t - 0.962) / 0.009, 2));
      const fSub = Math.exp(-Math.pow((t - 0.944) / 0.004, 2)) * 0.35;
      env = (fBand * 0.58 + fSub) * (1 - smooth(0.985, 1.0, t));
    }

    // Fine multi-frequency resonance ringlets (zero repetitive 3-sine banding)
    const r1 = 0.62 + 0.20 * Math.sin(t * 142.0 + 0.4);
    const r2 = 0.84 + 0.16 * Math.sin(t * 428.0 + 1.9);
    const r3 = 0.88 + 0.12 * Math.cos(t * 1160.0 + 3.1);
    const r4 = 0.92 + 0.08 * Math.sin(t * 2650.0 + rRng.range(-0.35, 0.35));
    const grain = 0.93 + 0.07 * rRng.nextFloat();

    const alpha = Math.max(0, Math.min(0.94, env * r1 * r2 * r3 * r4 * grain));

    // Realistic silicate/dirty-ice radial mineral shifts:
    // C-ring cooler slate, B-ring warm cream-sand, A-ring paler blue-grey frost
    let cr = 186;
    let cg = 182;
    let cb = 174;
    if (t < 0.21) {
      cr = 128 + rRng.range(-6, 6);
      cg = 132 + rRng.range(-6, 6);
      cb = 142 + rRng.range(-6, 6);
    } else if (t < 0.565) {
      const bandWarm = Math.sin(t * 88.0) * 14 + Math.sin(t * 310.0) * 9;
      cr = 204 + bandWarm + rRng.range(-5, 5);
      cg = 192 + bandWarm * 0.82 + rRng.range(-5, 5);
      cb = 174 + bandWarm * 0.52 + rRng.range(-5, 5);
    } else if (t < 0.915) {
      const frostShift = Math.sin(t * 135.0) * 10;
      cr = 172 + frostShift * 0.6 + rRng.range(-5, 5);
      cg = 180 + frostShift * 0.8 + rRng.range(-5, 5);
      cb = 194 + frostShift + rRng.range(-5, 5);
    } else {
      cr = 198 + rRng.range(-6, 6);
      cg = 204 + rRng.range(-6, 6);
      cb = 216 + rRng.range(-6, 6);
    }

    const r = Math.min(255, Math.max(0, Math.round(cr)));
    const g = Math.min(255, Math.max(0, Math.round(cg)));
    const b = Math.min(255, Math.max(0, Math.round(cb)));
    rctx.fillStyle = `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
    rctx.fillRect(x, 0, 1, rh);
  }

  const rings = new THREE.CanvasTexture(ringCanvas);
  rings.colorSpace = THREE.SRGBColorSpace;
  rings.wrapS = THREE.ClampToEdgeWrapping;
  rings.wrapT = THREE.RepeatWrapping;
  rings.generateMipmaps = true;
  rings.minFilter = THREE.LinearMipmapLinearFilter;
  rings.anisotropy = Math.min(8, maxAnisotropy);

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
  const rs = isMobile ? 256 : 384;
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

  return {
    rings,
    atmoHalo,
    rockDetailBump,
    pointGlow,
    dispose: () => {
      rings.dispose();
      atmoHalo.dispose();
      rockDetailBump.dispose();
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
  const w = params.isMoon ? 512 : isMobile ? 1024 : 1280;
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
