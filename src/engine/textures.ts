import * as THREE from 'three';
import { hashIntegers, hashNoise3, SeededRng } from './hash';

export interface HullTextureSet {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  dispose: () => void;
}

export interface SpaceTextureSet {
  starCorona: THREE.CanvasTexture;
  starPoint: THREE.CanvasTexture;
  nozzleGlow: THREE.CanvasTexture;
  nebulaDome: THREE.CanvasTexture;
  thrusterPlume: THREE.CanvasTexture;
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  dispose: () => void;
}

/** Generate sleek satin brushed titanium aerospace hull maps (subtle hairlines, zero checkerboard). */
export function createHullTextures(seed: number, wear: number, maxAnisotropy: number): HullTextureSet {
  const size = 512;
  const rng = new SeededRng(hashIntegers(seed, 101));

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const actx = albedoCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d')!;

  // Smooth neutral aerospace satin base
  actx.fillStyle = '#dfe5ec';
  actx.fillRect(0, 0, size, size);

  rctx.fillStyle = '#686868';
  rctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Delicate lengthwise brushed grain
  for (let i = 0; i < 900; i++) {
    const y = rng.range(0, size);
    const len = rng.range(60, 260);
    const x = rng.range(-40, size);
    const v = rng.int(214, 240);
    actx.strokeStyle = `rgba(${v},${v},${v},0.055)`;
    actx.lineWidth = rng.range(0.5, 1.3);
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + len, y);
    actx.stroke();

    const rv = rng.int(84, 124);
    rctx.strokeStyle = `rgba(${rv},${rv},${rv},0.10)`;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.lineTo(x + len, y);
    rctx.stroke();
  }

  // Ultra-subtle large aerospace panel seams (never high-contrast checkerboard)
  const panelSplits = [0, 172, 340, 512];
  for (let i = 0; i < panelSplits.length - 1; i++) {
    const x0 = panelSplits[i];
    const w = panelSplits[i + 1] - x0;
    const tone = rng.int(218, 232);
    actx.fillStyle = `rgba(${tone},${tone + 2},${tone + 5},0.10)`;
    actx.fillRect(x0 + 1, 0, w - 2, size);

    // Thin crisp hairline seam
    actx.strokeStyle = 'rgba(28, 36, 48, 0.14)';
    actx.lineWidth = 1;
    actx.beginPath();
    actx.moveTo(x0, 0);
    actx.lineTo(x0, size);
    actx.stroke();

    bctx.strokeStyle = 'rgba(92, 92, 92, 0.45)';
    bctx.lineWidth = 1.2;
    bctx.beginPath();
    bctx.moveTo(x0, 0);
    bctx.lineTo(x0, size);
    bctx.stroke();
  }

  // Sparse cross-bulkhead hairlines
  for (const hy of [128, 286, 412]) {
    actx.strokeStyle = 'rgba(28, 36, 48, 0.11)';
    actx.lineWidth = 1;
    actx.beginPath();
    actx.moveTo(0, hy);
    actx.lineTo(size, hy);
    actx.stroke();

    bctx.strokeStyle = 'rgba(96, 96, 96, 0.35)';
    bctx.lineWidth = 1;
    bctx.beginPath();
    bctx.moveTo(0, hy);
    bctx.lineTo(size, hy);
    bctx.stroke();
  }

  // Very subtle micro-scratches based on wear
  const scratchCount = Math.floor(35 + wear * 110);
  for (let i = 0; i < scratchCount; i++) {
    const x = rng.range(0, size);
    const y = rng.range(0, size);
    const len = rng.range(10, 32);
    const ang = rng.range(-0.18, 0.18);
    actx.strokeStyle = `rgba(30, 38, 48, ${0.03 + wear * 0.06})`;
    actx.lineWidth = rng.range(0.5, 1.0);
    actx.beginPath();
    actx.moveTo(x, y);
    actx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    actx.stroke();

    rctx.strokeStyle = `rgba(180, 180, 180, ${0.08 + wear * 0.16})`;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    rctx.stroke();
  }

  const configure = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(0.65, 0.65);
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  const albedo = configure(albedoCanvas, true);
  const roughness = configure(roughCanvas, false);
  const bump = configure(bumpCanvas, false);

  return {
    albedo,
    roughness,
    bump,
    dispose: () => {
      albedo.dispose();
      roughness.dispose();
      bump.dispose();
    },
  };
}

/** Generate clean deep-space textures: smooth Milky Way dome, circular star dot, star corona, soft plasma plume, basalt maps. */
export function createSpaceTextures(seed: number, maxAnisotropy: number): SpaceTextureSet {
  const gen = textureRows(seed, maxAnisotropy, 512);
  for (;;) {
    const row = gen.next();
    if (row.done) return row.value;
  }
}

export async function prepareSpaceTextures(seed: number, aniso: number, size: number, report: (p: number) => void) {
  const gen = textureRows(seed, aniso, size);
  let start = performance.now();
  for (;;) {
    const row = gen.next();
    if (row.done === true) return row.value;
    if (performance.now() - start > 16) {
      report(row.value);
      await new Promise<void>(resolve => {
        if (typeof document !== 'undefined' && document.hidden) {
          window.setTimeout(resolve, 0);
        } else {
          requestAnimationFrame(() => resolve());
        }
      });
      start = performance.now();
    }
  }
}

function* textureRows(seed: number, maxAnisotropy: number, rSize: number): Generator<number, SpaceTextureSet, void> {
  // 1. Soft circular star point sprite (eliminates harsh square quads on WebGPU/Retina!)
  const ptSize = 64;
  const ptCanvas = document.createElement('canvas');
  ptCanvas.width = ptSize;
  ptCanvas.height = ptSize;
  const pCtx = ptCanvas.getContext('2d')!;
  const pHalf = ptSize / 2;
  const ptGrad = pCtx.createRadialGradient(pHalf, pHalf, 0, pHalf, pHalf, pHalf);
  ptGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  ptGrad.addColorStop(0.18, 'rgba(255, 255, 255, 0.85)');
  ptGrad.addColorStop(0.45, 'rgba(210, 228, 255, 0.25)');
  ptGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  pCtx.fillStyle = ptGrad;
  pCtx.fillRect(0, 0, ptSize, ptSize);
  const starPoint = new THREE.CanvasTexture(ptCanvas);
  starPoint.colorSpace = THREE.SRGBColorSpace;

  // 2. Star corona radial glow
  const coronaSize = 256;
  const coronaCanvas = document.createElement('canvas');
  coronaCanvas.width = coronaSize;
  coronaCanvas.height = coronaSize;
  const cctx = coronaCanvas.getContext('2d')!;
  const half = coronaSize / 2;
  const grad = cctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(255, 253, 246, 1.0)');
  grad.addColorStop(0.08, 'rgba(255, 243, 218, 0.90)');
  grad.addColorStop(0.22, 'rgba(235, 210, 178, 0.28)');
  grad.addColorStop(0.48, 'rgba(128, 165, 215, 0.07)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  cctx.fillStyle = grad;
  cctx.fillRect(0, 0, coronaSize, coronaSize);

  cctx.save();
  cctx.translate(half, half);
  const drawSpike = (angle: number, length: number, width: number, alpha: number) => {
    cctx.save();
    cctx.rotate(angle);
    const sg = cctx.createLinearGradient(-length, 0, length, 0);
    sg.addColorStop(0, 'rgba(255, 246, 224, 0)');
    sg.addColorStop(0.5, `rgba(255, 248, 232, ${alpha})`);
    sg.addColorStop(1, 'rgba(255, 246, 224, 0)');
    cctx.fillStyle = sg;
    cctx.fillRect(-length, -width * 0.5, length * 2, width);
    cctx.restore();
  };
  drawSpike(0.18, half * 0.92, 2.0, 0.24);
  drawSpike(0.18 + Math.PI * 0.5, half * 0.70, 1.6, 0.16);
  cctx.restore();

  const starCorona = new THREE.CanvasTexture(coronaCanvas);
  starCorona.colorSpace = THREE.SRGBColorSpace;

  // 2b. High-res silky radial glow strictly for spacecraft thruster nozzles (prevents 64x64 pixelation on mobile!)
  const ngSize = 256;
  const ngCanvas = document.createElement('canvas');
  ngCanvas.width = ngSize;
  ngCanvas.height = ngSize;
  const ngCtx = ngCanvas.getContext('2d')!;
  const ngHalf = ngSize / 2;
  const ngGrad = ngCtx.createRadialGradient(ngHalf, ngHalf, 0, ngHalf, ngHalf, ngHalf);
  ngGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  ngGrad.addColorStop(0.14, 'rgba(255, 255, 255, 0.88)');
  ngGrad.addColorStop(0.32, 'rgba(230, 244, 255, 0.42)');
  ngGrad.addColorStop(0.58, 'rgba(180, 220, 255, 0.11)');
  ngGrad.addColorStop(0.82, 'rgba(120, 180, 255, 0.02)');
  ngGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ngCtx.fillStyle = ngGrad;
  ngCtx.fillRect(0, 0, ngSize, ngSize);
  const nozzleGlow = new THREE.CanvasTexture(ngCanvas);
  nozzleGlow.colorSpace = THREE.SRGBColorSpace;
  nozzleGlow.minFilter = THREE.LinearMipmapLinearFilter;
  nozzleGlow.magFilter = THREE.LinearFilter;

  // 3. Lightweight placeholder (actual Milky Way, nebulae & distant galaxies render via GPU shader in spaceEnvironment.ts)
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 4;
  skyCanvas.height = 4;
  const nebulaDome = new THREE.CanvasTexture(skyCanvas);
  nebulaDome.colorSpace = THREE.SRGBColorSpace;

  // 4. Feathered thruster plasma plume texture (soft fade along BOTH length and edge!)
  const pCanvas = document.createElement('canvas');
  pCanvas.width = 128;
  pCanvas.height = 256;
  const pctx = pCanvas.getContext('2d')!;
  const pData = pctx.createImageData(128, 256);
  for (let y = 0; y < 256; y++) {
    // v = 0 nozzle root (bottom y=255) -> v = 1 tip (top y=0)
    const v = 1 - y / 255;
    const lenFade = Math.pow(Math.max(0, 1 - v), 2.15) * Math.min(1, v * 12.0 + 0.18);
    for (let x = 0; x < 128; x++) {
      const u = x / 127;
      // Seamless cylindrical cosine feather
      const edgeFade = Math.pow(0.5 + 0.5 * Math.cos((u - 0.5) * Math.PI * 2), 0.75);
      const a = Math.max(0, Math.min(1, lenFade * edgeFade));
      const idx = (y * 128 + x) * 4;
      const heat = Math.pow(Math.max(0, 1 - v), 1.4);
      pData.data[idx] = 255;
      pData.data[idx + 1] = Math.floor(215 + heat * 40);
      pData.data[idx + 2] = Math.floor(170 + heat * 85);
      pData.data[idx + 3] = Math.floor(a * 225);
    }
  }
  pctx.putImageData(pData, 0, 0);

  const thrusterPlume = new THREE.CanvasTexture(pCanvas);
  thrusterPlume.colorSpace = THREE.SRGBColorSpace;

  // 5. Realistic carbonaceous/silicate asteroid maps (stratified grain, fractures, layered impact craters)
  const rAlbedoCanvas = document.createElement('canvas');
  rAlbedoCanvas.width = rSize;
  rAlbedoCanvas.height = rSize;
  const ractx = rAlbedoCanvas.getContext('2d')!;
  const rBumpCanvas = document.createElement('canvas');
  rBumpCanvas.width = rSize;
  rBumpCanvas.height = rSize;
  const rbctx = rBumpCanvas.getContext('2d')!;

  const raData = ractx.createImageData(rSize, rSize);
  const rbData = rbctx.createImageData(rSize, rSize);
  const rSeed = hashIntegers(seed, 555);
  const rngCrater = new SeededRng(hashIntegers(seed, 881));
  const craters: Array<{ u: number; v: number; r: number; d: number; phase: number }> = [];
  for (let c = 0; c < 42; c++) {
    const isLarge = c < 12;
    const isMid = c < 26;
    craters.push({
      u: rngCrater.range(0, 1),
      v: rngCrater.range(0, 1),
      r: isLarge ? rngCrater.range(0.065, 0.13) : isMid ? rngCrater.range(0.028, 0.062) : rngCrater.range(0.012, 0.028),
      d: isLarge ? rngCrater.range(0.38, 0.68) : isMid ? rngCrater.range(0.28, 0.56) : rngCrater.range(0.2, 0.44),
      phase: rngCrater.range(0, Math.PI * 2),
    });
  }
  // Bin once in UV space. Expand by half a tile on both axes to preserve seam pixels.
  const bins = 32;
  const tiles = Array.from({ length: bins * bins }, (_, i) => {
    const u = (i % bins + 0.5) / bins;
    const v = (Math.floor(i / bins) + 0.5) / bins;
    return craters.filter(cr => {
      const dx = Math.abs(u - cr.u), dy = Math.abs(v - cr.v);
      const extent = cr.r * 1.56 + 0.5 / bins;
      return Math.min(dx, 1 - dx) <= extent && Math.min(dy, 1 - dy) <= extent;
    });
  });
  for (let y = 0; y < rSize; y++) {
    if ((y & 7) === 0) yield y / rSize;
    const vn = y / rSize;
    const tileRow = Math.floor(vn * bins) * bins;
    const vAng = vn * Math.PI * 2;
    const cv = Math.cos(vAng);
    const sv = Math.sin(vAng);
    for (let x = 0; x < rSize; x++) {
      const un = x / rSize;
      const nearby = tiles[tileRow + Math.floor(un * bins)];
      const uAng = un * Math.PI * 2;
      const sx = Math.cos(uAng) * 1.45;
      const sy = Math.sin(uAng) * 1.45;
      const sz = cv * 1.45;
      const sw = sv * 1.45;
      const n1 = hashNoise3(sx * 1.9 + sw * 0.4, sy * 1.9, sz * 1.9, rSeed);
      const n2 = hashNoise3(sx * 4.8 - sw * 0.9, sy * 4.8 + sz * 0.6, sw * 4.8, rSeed + 19);
      const n3 = hashNoise3(sx * 11.4, sy * 11.4 + sw * 1.2, sz * 11.4, rSeed + 47);
      const n4 = hashNoise3(sx * 25.0 + sz * 0.8, sy * 25.0 - sw * 1.1, sw * 25.0, rSeed + 83);
      const n5 = hashNoise3(sx * 52.0 - sw * 0.7, sy * 52.0 + sz * 0.9, sz * 52.0, rSeed + 131);
      const strata = 0.5 + 0.5 * Math.sin(sz * 5.2 + n1 * 4.4 + n2 * 1.4);
      // Ridged fracture veins for realistic stony cleavage cracks
      const crackRaw = Math.abs(n2 * 2.0 - 1.0);
      const crack = Math.pow(Math.max(0, 1.0 - crackRaw * 3.4), 2.5);
      const fineCrack = Math.pow(Math.max(0, 1.0 - Math.abs(n3 * 2.0 - 1.0) * 4.2), 2.4) * 0.55;

      let craterDip = 0;
      let craterRim = 0;
      for (let c = 0; c < nearby.length; c++) {
        const cr = nearby[c];
        let sdu = un - cr.u;
        if (sdu > 0.5) sdu -= 1;
        else if (sdu < -0.5) sdu += 1;
        let sdv = vn - cr.v;
        if (sdv > 0.5) sdv -= 1;
        else if (sdv < -0.5) sdv += 1;
        const maxRange = cr.r * 1.56;
        const d2 = sdu * sdu + sdv * sdv;
        if (d2 < maxRange * maxRange) {
          const dist = Math.sqrt(d2);
          const ang = Math.atan2(sdv, sdu);
          const wobble = 1 + 0.08 * Math.sin(ang * 3 + cr.phase) + 0.05 * Math.cos(ang * 5 - cr.phase * 1.4);
          const d = (dist / cr.r) * wobble;
          if (d < 0.88) {
            const inner = d / 0.88;
            // Steep terraced inner crater wall with slightly flattened floor
            const bowl = 1 - Math.pow(inner, 2.35);
            const terrace = Math.sin(inner * 10.5) * 0.035 * (1 - inner);
            craterDip += Math.max(0, bowl + terrace) * cr.d;
          } else if (d < 1.34) {
            const rimT = 1 - Math.abs(d - 0.99) / 0.35;
            if (rimT > 0) craterRim += Math.pow(rimT, 1.65) * cr.d * 0.42;
          }
        }
      }

      const rawH =
        n1 * 0.32 +
        n2 * 0.24 +
        n3 * 0.16 +
        n4 * 0.10 +
        n5 * 0.06 +
        strata * 0.12 -
        crack * 0.22 -
        fineCrack * 0.12 -
        craterDip * 0.56 +
        craterRim * 0.52;
      const h = Math.max(0, Math.min(1, rawH));

      // Mineral regolith contrast: dusty dark fracture crevices, weathered mid-gray rock, bright chipped rims
      const speck = (n5 - 0.5) * 26;
      const base = 76 + h * 124 - craterDip * 36 - crack * 28 + craterRim * 34 + speck;
      const warm = (n1 - 0.5) * 18 + strata * 10 - craterDip * 6;
      const idx = (y * rSize + x) * 4;
      raData.data[idx] = Math.min(255, Math.max(0, Math.round(base + warm)));
      raData.data[idx + 1] = Math.min(255, Math.max(0, Math.round(base + warm * 0.48)));
      raData.data[idx + 2] = Math.min(255, Math.max(0, Math.round(base - warm * 0.24 + 4)));
      raData.data[idx + 3] = 255;

      const bVal = Math.min(255, Math.max(0, Math.round(h * 255)));
      rbData.data[idx] = bVal;
      rbData.data[idx + 1] = bVal;
      rbData.data[idx + 2] = bVal;
      rbData.data[idx + 3] = 255;
    }
  }
  ractx.putImageData(raData, 0, 0);
  rbctx.putImageData(rbData, 0, 0);

  const rockAlbedo = new THREE.CanvasTexture(rAlbedoCanvas);
  rockAlbedo.colorSpace = THREE.SRGBColorSpace;
  rockAlbedo.wrapS = THREE.RepeatWrapping;
  rockAlbedo.wrapT = THREE.RepeatWrapping;
  rockAlbedo.anisotropy = Math.min(8, maxAnisotropy);
  rockAlbedo.generateMipmaps = true;
  rockAlbedo.minFilter = THREE.LinearMipmapLinearFilter;

  const rockBump = new THREE.CanvasTexture(rBumpCanvas);
  rockBump.colorSpace = THREE.NoColorSpace;
  rockBump.wrapS = THREE.RepeatWrapping;
  rockBump.wrapT = THREE.RepeatWrapping;
  rockBump.anisotropy = Math.min(8, maxAnisotropy);
  rockBump.generateMipmaps = true;
  rockBump.minFilter = THREE.LinearMipmapLinearFilter;

  return {
    starCorona,
    starPoint,
    nozzleGlow,
    nebulaDome,
    thrusterPlume,
    rockAlbedo,
    rockBump,
    dispose: () => {
      starCorona.dispose();
      starPoint.dispose();
      nozzleGlow.dispose();
      nebulaDome.dispose();
      thrusterPlume.dispose();
      rockAlbedo.dispose();
      rockBump.dispose();
    },
  };
}
