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

  // 2. High-resolution concentric icy ring radial strip with Cassini & Encke divisions
  const rw = 1024;
  const rh = 32;
  const ringCanvas = document.createElement('canvas');
  ringCanvas.width = rw;
  ringCanvas.height = rh;
  const rctx = ringCanvas.getContext('2d')!;
  const rRng = new SeededRng(hashIntegers(seed, 7202));

  for (let x = 0; x < rw; x++) {
    const t = x / (rw - 1);
    const fadeIn = Math.min(1, t * 8.5);
    const fadeOut = Math.min(1, (1 - t) * 6.5);
    const fadeEdge = fadeIn * fadeIn * (3 - 2 * fadeIn) * (fadeOut * fadeOut * (3 - 2 * fadeOut));
    const dCassini = Math.abs(t - 0.62);
    const dEncke = Math.abs(t - 0.36);
    const dFineGap = Math.abs(t - 0.81);
    const gapC = dCassini < 0.048 ? Math.max(0.04, Math.pow(dCassini / 0.048, 2.2)) : 1.0;
    const gapE = dEncke < 0.022 ? Math.max(0.14, Math.pow(dEncke / 0.022, 2.0)) : 1.0;
    const gapF = dFineGap < 0.012 ? Math.max(0.22, Math.pow(dFineGap / 0.012, 2.0)) : 1.0;
    const fine =
      0.54 +
      0.22 * Math.sin(t * 96.0) +
      0.15 * Math.sin(t * 246.0 + 1.1) +
      0.09 * Math.sin(t * 530.0 + 2.4) +
      0.05 * rRng.signed();
    const alpha = Math.max(0, Math.min(1, fadeEdge * gapC * gapE * gapF * fine * 0.68));

    const warmShift = Math.sin(t * 14.0) * 12;
    const r = Math.min(255, Math.max(0, Math.floor(196 + t * 28 + warmShift + rRng.range(-4, 4))));
    const g = Math.min(255, Math.max(0, Math.floor(200 + t * 22 + warmShift * 0.6 + rRng.range(-4, 4))));
    const b = Math.min(255, Math.max(0, Math.floor(210 + t * 24 + rRng.range(-4, 4))));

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
