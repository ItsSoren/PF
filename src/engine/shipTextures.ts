import * as THREE from 'three';
import { hashIntegers, SeededRng } from './hash';

export interface ShipMaterialMaps {
  albedo: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
  metalness: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
  ao: THREE.CanvasTexture;
  emissive?: THREE.CanvasTexture;
}

export interface ShipPbrSuite {
  compositeHull: ShipMaterialMaps;
  thermalArmor: ShipMaterialMaps;
  machinedMetal: ShipMaterialMaps;
  dispose: () => void;
}

/**
 * Generates a tileable tangent-space normal map from a clean geometric height canvas.
 * Using exact vector-drawn panel slopes eliminates photographic noise & JPG compression halos.
 */
function buildNormalFromHeight(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  maxAnisotropy: number,
): THREE.CanvasTexture {
  const size = heightCanvas.width;
  const ctx = heightCanvas.getContext('2d')!;
  const src = ctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = src[i * 4] / 255;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const octx = outCanvas.getContext('2d')!;
  const outImg = octx.createImageData(size, size);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  octx.putImageData(outImg, 0, 0);
  return configureTex(outCanvas, false, maxAnisotropy);
}

/**
 * Generates a tileable Ambient Occlusion (AO) map from a clean geometric panel heightfield.
 * Combines multi-radius cavity horizon occlusion (panel seams, louver slots, hatch recesses,
 * bolt dimples, and flange grooves) with recessed depth darkening.
 * Sets `channel = 0` so Three.js samples the standard `uv` attribute on every ship geometry.
 */
function buildAoFromHeight(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  maxAnisotropy: number,
  repeat = 1,
): THREE.CanvasTexture {
  const size = heightCanvas.width;
  const ctx = heightCanvas.getContext('2d')!;
  const src = ctx.getImageData(0, 0, size, size).data;
  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    height[i] = src[i * 4] / 255;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const octx = outCanvas.getContext('2d')!;
  const outImg = octx.createImageData(size, size);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  // Multi-radius 8-tap cavity offsets (near seam bevel + medium hatch shadow + wide recess halo)
  const r1 = 2;
  const r2 = 5;
  const r3 = 10;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hC = height[y * size + x];

      const n1 =
        (sample(x - r1, y) + sample(x + r1, y) + sample(x, y - r1) + sample(x, y + r1)) * 0.25;
      const n2 =
        (sample(x - r2, y - r2) +
          sample(x + r2, y - r2) +
          sample(x - r2, y + r2) +
          sample(x + r2, y + r2)) *
        0.25;
      const n3 =
        (sample(x - r3, y) + sample(x + r3, y) + sample(x, y - r3) + sample(x, y + r3)) * 0.25;

      // Cavity occlusion: positive wherever surrounding armor plates sit higher than this pixel
      const cav1 = Math.max(0, n1 - hC);
      const cav2 = Math.max(0, n2 - hC);
      const cav3 = Math.max(0, n3 - hC);
      const cavity = cav1 * 1.35 + cav2 * 0.95 + cav3 * 0.55;

      // Deep recessed pockets (louvers, tile grout, seam trenches) also darken based on low height
      const recess = Math.max(0, 0.48 - hC) * 1.15;
      const occ = Math.min(0.84, (cavity * 1.65 + recess * 0.85) * strength);
      const aoVal = Math.max(0.16, Math.min(1.0, 1.0 - occ));
      const byte = Math.round(aoVal * 255);

      const idx = (y * size + x) * 4;
      dst[idx] = byte;
      dst[idx + 1] = byte;
      dst[idx + 2] = byte;
      dst[idx + 3] = 255;
    }
  }

  octx.putImageData(outImg, 0, 0);
  const tex = configureTex(outCanvas, false, maxAnisotropy, repeat);
  tex.channel = 0;
  return tex;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return [c, c.getContext('2d')!];
}

function gray(v: number): string {
  const b = Math.min(255, Math.max(0, Math.round(v * 255)));
  return `rgb(${b},${b},${b})`;
}

function configureTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  maxAnisotropy: number,
  repeat = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, maxAnisotropy);
  tex.needsUpdate = true;
  return tex;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawFastenerRow(
  actx: CanvasRenderingContext2D,
  rctx: CanvasRenderingContext2D,
  mctx: CanvasRenderingContext2D,
  hctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  count: number,
  radius: number,
): void {
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;

    // Tiny brushed titanium fastener head
    actx.fillStyle = '#9aa6b4';
    actx.beginPath();
    actx.arc(x, y, radius, 0, Math.PI * 2);
    actx.fill();

    rctx.fillStyle = gray(0.28);
    rctx.beginPath();
    rctx.arc(x, y, radius + 0.5, 0, Math.PI * 2);
    rctx.fill();

    mctx.fillStyle = gray(0.94);
    mctx.beginPath();
    mctx.arc(x, y, radius + 0.5, 0, Math.PI * 2);
    mctx.fill();

    // Subtle dimple rim + raised bolt center for crisp specular glint
    hctx.fillStyle = gray(0.26);
    hctx.beginPath();
    hctx.arc(x, y, radius + 1.1, 0, Math.PI * 2);
    hctx.fill();
    hctx.fillStyle = gray(0.76);
    hctx.beginPath();
    hctx.arc(x, y, Math.max(1, radius * 0.7), 0, Math.PI * 2);
    hctx.fill();
  }
}

/**
 * 1. CLEAN COMPOSITE AEROSPACE HULL (1024px albedo/roughness/metalness/emissive, 512px normal)
 * Large uninterrupted satin ceramic-composite plates, localized precision seams,
 * service hatches, technical stencil stripes, fasteners, and micro emissive indicators.
 * Zero baked shadows & zero uniform photographic noise.
 */
function buildCompositeHullMaps(
  seed: number,
  wear: number,
  maxAnisotropy: number,
  lightsEnabled: boolean,
): ShipMaterialMaps {
  const size = 1024;
  const nSize = 512;
  const rng = new SeededRng(hashIntegers(seed, 409));

  const [aCan, actx] = makeCanvas(size);
  const [rCan, rctx] = makeCanvas(size);
  const [mCan, mctx] = makeCanvas(size);
  const [eCan, ectx] = makeCanvas(size);
  const [hCan, hctx] = makeCanvas(nSize);

  const scaleN = nSize / size;
  hctx.save();
  hctx.scale(scaleN, scaleN);

  // Balanced satin titanium-composite base (rich mid-light tone so highlights & bevels never clip white)
  actx.fillStyle = '#aeb9c7';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = gray(0.32); // sleek satin metallic hull
  rctx.fillRect(0, 0, size, size);
  mctx.fillStyle = gray(0.46); // brushed alloy composite
  mctx.fillRect(0, 0, size, size);
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, size, size);
  hctx.fillStyle = gray(0.5);
  hctx.fillRect(0, 0, size, size);

  // Large clean architectural armor plates (clear harmonized light/mid titanium separation)
  const plates: Array<[number, number, number, number, string, number, number, number]> = [
    [0, 0, 512, 340, '#b5c1cf', 0.30, 0.44, 0.51],
    [512, 0, 512, 340, '#9eacbd', 0.36, 0.54, 0.49],
    [0, 340, 316, 412, '#a7b4c4', 0.33, 0.48, 0.50],
    [316, 340, 428, 412, '#bcc7d4', 0.27, 0.42, 0.52],
    [744, 340, 280, 412, '#98a6b8', 0.38, 0.58, 0.48],
    [0, 752, 620, 272, '#b0bccb', 0.31, 0.46, 0.51],
    [620, 752, 404, 272, '#a2b0c1', 0.35, 0.52, 0.49],
  ];

  for (const [px, py, pw, ph, col, rVal, mVal, hVal] of plates) {
    actx.fillStyle = col;
    actx.fillRect(px, py, pw, ph);
    rctx.fillStyle = gray(rVal);
    rctx.fillRect(px, py, pw, ph);
    mctx.fillStyle = gray(mVal);
    mctx.fillRect(px, py, pw, ph);
    hctx.fillStyle = gray(hVal);
    hctx.fillRect(px, py, pw, ph);

    // Crisp panel joint seam + subtle chamfer edge
    actx.strokeStyle = 'rgba(32, 42, 56, 0.62)';
    actx.lineWidth = 3.0;
    actx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);

    rctx.strokeStyle = gray(0.62);
    rctx.lineWidth = 4;
    rctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);

    mctx.strokeStyle = gray(0.45);
    mctx.lineWidth = 3;
    mctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);

    // Beveled trench seam in height map (smooth edge slope via wide stroke + deep core)
    hctx.strokeStyle = gray(0.32);
    hctx.lineWidth = 7;
    hctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
    hctx.strokeStyle = gray(0.14);
    hctx.lineWidth = 2.8;
    hctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
  }

  // Exposed brushed titanium accent reinforcement strip (distinct material contrast!)
  const tiStripY = 668;
  const tiStripH = 54;
  actx.fillStyle = '#a5b2c2';
  actx.fillRect(24, tiStripY, 692, tiStripH);
  rctx.fillStyle = gray(0.24);
  rctx.fillRect(24, tiStripY, 692, tiStripH);
  mctx.fillStyle = gray(0.92);
  mctx.fillRect(24, tiStripY, 692, tiStripH);
  hctx.fillStyle = gray(0.60);
  hctx.fillRect(24, tiStripY, 692, tiStripH);
  hctx.strokeStyle = gray(0.20);
  hctx.lineWidth = 3;
  hctx.strokeRect(24, tiStripY, 692, tiStripH);

  // Subtle horizontal brushed machining streaks strictly on the titanium strip
  for (let i = 0; i < 160; i++) {
    const sy = tiStripY + rng.range(2, tiStripH - 2);
    const sx = rng.range(24, 660);
    const len = rng.range(30, 120);
    actx.strokeStyle = `rgba(255,255,255,${rng.range(0.03, 0.09)})`;
    actx.lineWidth = 1;
    actx.beginPath();
    actx.moveTo(sx, sy);
    actx.lineTo(Math.min(716, sx + len), sy);
    actx.stroke();
  }

  // Localized precision service hatches with rounded bevel borders & corner bolts
  const hatches: Array<[number, number, number, number, boolean]> = [
    [64, 72, 196, 124, false],
    [618, 86, 210, 138, true],
    [392, 418, 178, 152, false],
    [796, 446, 154, 186, true],
    [98, 822, 224, 130, false],
  ];

  for (const [hx, hy, hw, hh, isMetal] of hatches) {
    drawRoundedRectPath(actx, hx, hy, hw, hh, 12);
    actx.fillStyle = isMetal ? '#aebac8' : '#c0cbd8';
    actx.fill();
    actx.strokeStyle = 'rgba(42, 54, 68, 0.56)';
    actx.lineWidth = 2.6;
    actx.stroke();

    drawRoundedRectPath(rctx, hx, hy, hw, hh, 12);
    rctx.fillStyle = gray(isMetal ? 0.25 : 0.42);
    rctx.fill();
    rctx.strokeStyle = gray(0.68);
    rctx.lineWidth = 4;
    rctx.stroke();

    drawRoundedRectPath(mctx, hx, hy, hw, hh, 12);
    mctx.fillStyle = gray(isMetal ? 0.82 : 0.34);
    mctx.fill();

    drawRoundedRectPath(hctx, hx, hy, hw, hh, 12);
    hctx.fillStyle = gray(isMetal ? 0.62 : 0.56);
    hctx.fill();
    hctx.strokeStyle = gray(0.16);
    hctx.lineWidth = 4;
    hctx.stroke();

    // Recessed corner fasteners
    drawFastenerRow(actx, rctx, mctx, hctx, hx + 18, hy + 16, hx + hw - 18, hy + 16, 3, 2.6);
    drawFastenerRow(actx, rctx, mctx, hctx, hx + 18, hy + hh - 16, hx + hw - 18, hy + hh - 16, 3, 2.6);
  }

  // Localized precision cooling louver slots (adds realistic scale without noise)
  const drawLouverBlock = (lx: number, ly: number, lw: number, count: number, pitch: number) => {
    for (let i = 0; i < count; i++) {
      const y = ly + i * pitch;
      actx.fillStyle = '#434f5e';
      actx.fillRect(lx, y, lw, 5);
      rctx.fillStyle = gray(0.76);
      rctx.fillRect(lx, y, lw, 5);
      mctx.fillStyle = gray(0.55);
      mctx.fillRect(lx, y, lw, 5);
      hctx.fillStyle = gray(0.12);
      hctx.fillRect(lx, y, lw, 5);
      hctx.fillStyle = gray(0.66);
      hctx.fillRect(lx, y + 5, lw, 2.5);
    }
  };
  drawLouverBlock(318, 98, 124, 6, 13);
  drawLouverBlock(678, 846, 146, 6, 13);

  // Clean aerospace technical registration markings & subtle warm-amber guide line
  actx.fillStyle = '#c98229';
  actx.fillRect(62, 294, 152, 9);
  actx.fillStyle = 'rgba(54, 66, 82, 0.55)';
  actx.fillRect(62, 309, 96, 4);
  actx.fillRect(166, 309, 28, 4);
  // Subtle micro-chevron stencil on middle plate
  actx.fillStyle = 'rgba(54, 66, 82, 0.42)';
  actx.fillRect(618, 372, 64, 5);
  actx.fillRect(618, 383, 38, 4);
  actx.fillStyle = '#c98229';
  actx.fillRect(664, 383, 18, 4);

  // Localized sparse fastener rows along primary bulkhead edges
  drawFastenerRow(actx, rctx, mctx, hctx, 36, 326, 476, 326, 8, 2.4);
  drawFastenerRow(actx, rctx, mctx, hctx, 540, 326, 988, 326, 8, 2.4);
  drawFastenerRow(actx, rctx, mctx, hctx, 36, 766, 584, 766, 9, 2.4);
  drawFastenerRow(actx, rctx, mctx, hctx, 329, 362, 329, 730, 6, 2.2);

  // Subtle localized emissive micro-indicators (panel status slits & technical marker lights)
  if (lightsEnabled) {
    // Cool cyan navigation/diagnostic slits
    ectx.fillStyle = '#56ccf2';
    ectx.fillRect(236, 295, 22, 5);
    ectx.fillRect(266, 295, 10, 5);
    ectx.fillRect(592, 412, 8, 16);
    ectx.fillRect(884, 768, 24, 5);
    // Warm amber service marker dots
    ectx.fillStyle = '#ffab40';
    ectx.fillRect(422, 594, 14, 5);
    ectx.fillRect(114, 804, 12, 4);
  }

  // Extremely restrained edge wear scuffs scaled by config.wear (never messy uniform grime)
  const scuffCount = Math.floor(8 + wear * 28);
  for (let i = 0; i < scuffCount; i++) {
    const sx = rng.range(16, size - 64);
    const sy = rng.range(16, size - 16);
    const len = rng.range(14, 48);
    actx.strokeStyle = `rgba(60, 72, 88, ${0.06 + wear * 0.08})`;
    actx.lineWidth = rng.range(0.8, 1.8);
    actx.beginPath();
    actx.moveTo(sx, sy);
    actx.lineTo(sx + len, sy + rng.range(-2, 2));
    actx.stroke();

    rctx.strokeStyle = gray(0.58 + wear * 0.14);
    rctx.lineWidth = rng.range(1.2, 2.4);
    rctx.beginPath();
    rctx.moveTo(sx, sy);
    rctx.lineTo(sx + len, sy + rng.range(-2, 2));
    rctx.stroke();
  }

  hctx.restore();

  return {
    albedo: configureTex(aCan, true, maxAnisotropy),
    roughness: configureTex(rCan, false, maxAnisotropy),
    metalness: configureTex(mCan, false, maxAnisotropy),
    normal: buildNormalFromHeight(hCan, 2.4, maxAnisotropy),
    ao: buildAoFromHeight(hCan, 1.05, maxAnisotropy),
    emissive: configureTex(eCan, true, maxAnisotropy),
  };
}

/**
 * 2. THERMAL CARBON-CERAMIC ARMOR (512px)
 * Matte dark-slate structural tiles with beveled expansion joints and titanium corner bolts.
 */
function buildThermalArmorMaps(seed: number, maxAnisotropy: number): ShipMaterialMaps {
  const size = 512;
  const rng = new SeededRng(hashIntegers(seed, 521));

  const [aCan, actx] = makeCanvas(size);
  const [rCan, rctx] = makeCanvas(size);
  const [mCan, mctx] = makeCanvas(size);
  const [hCan, hctx] = makeCanvas(size);

  actx.fillStyle = '#2d3644';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = gray(0.68); // matte carbon-ceramic
  rctx.fillRect(0, 0, size, size);
  mctx.fillStyle = gray(0.22); // low metalness for ceramic tiles
  mctx.fillRect(0, 0, size, size);
  hctx.fillStyle = gray(0.52);
  hctx.fillRect(0, 0, size, size);

  const cols = 4;
  const rows = 4;
  const cellW = size / cols;
  const cellH = size / rows;

  for (let ry = 0; ry < rows; ry++) {
    const offset = (ry % 2) * (cellW * 0.5);
    for (let cx = -1; cx <= cols; cx++) {
      const x = cx * cellW + offset;
      const y = ry * cellH;
      const shade = rng.int(-6, 6);
      const r = 46 + shade;
      const g = 55 + shade;
      const b = 68 + shade;

      drawRoundedRectPath(actx, x + 3, y + 3, cellW - 6, cellH - 6, 8);
      actx.fillStyle = `rgb(${r},${g},${b})`;
      actx.fill();
      actx.strokeStyle = 'rgba(18, 23, 30, 0.72)';
      actx.lineWidth = 2;
      actx.stroke();

      drawRoundedRectPath(rctx, x + 3, y + 3, cellW - 6, cellH - 6, 8);
      rctx.fillStyle = gray(0.64 + rng.range(-0.05, 0.08));
      rctx.fill();

      drawRoundedRectPath(hctx, x + 3, y + 3, cellW - 6, cellH - 6, 8);
      hctx.fillStyle = gray(0.56);
      hctx.fill();
      hctx.strokeStyle = gray(0.14);
      hctx.lineWidth = 3.5;
      hctx.stroke();

      // Corner metallic tie-down bolts
      if (x + 16 >= 0 && x + 16 < size) {
        drawFastenerRow(actx, rctx, mctx, hctx, x + 14, y + 14, x + cellW - 14, y + 14, 2, 1.8);
      }
    }
  }

  return {
    albedo: configureTex(aCan, true, maxAnisotropy, 1.4),
    roughness: configureTex(rCan, false, maxAnisotropy, 1.4),
    metalness: configureTex(mCan, false, maxAnisotropy, 1.4),
    normal: buildNormalFromHeight(hCan, 2.2, maxAnisotropy),
    ao: buildAoFromHeight(hCan, 1.15, maxAnisotropy, 1.4),
  };
}

/**
 * 3. MACHINED RAW METAL (512px)
 * Brushed gunmetal-titanium for propulsion nacelles, turbine stators, mounts, and barrels.
 */
function buildMachinedMetalMaps(seed: number, maxAnisotropy: number): ShipMaterialMaps {
  const size = 512;
  const rng = new SeededRng(hashIntegers(seed, 677));

  const [aCan, actx] = makeCanvas(size);
  const [rCan, rctx] = makeCanvas(size);
  const [mCan, mctx] = makeCanvas(size);
  const [hCan, hctx] = makeCanvas(size);

  actx.fillStyle = '#6c7788';
  actx.fillRect(0, 0, size, size);
  rctx.fillStyle = gray(0.29); // crisp bare machined metal
  rctx.fillRect(0, 0, size, size);
  mctx.fillStyle = gray(0.88); // true conductor
  mctx.fillRect(0, 0, size, size);
  hctx.fillStyle = gray(0.5);
  hctx.fillRect(0, 0, size, size);

  // Fine directional lathe-brushed machining bands
  for (let y = 0; y < size; y += 2) {
    const v = rng.int(-9, 10);
    actx.fillStyle = v >= 0 ? `rgba(255,255,255,${v * 0.0045})` : `rgba(12,18,28,${-v * 0.005})`;
    actx.fillRect(0, y, size, 1.5);
    rctx.fillStyle = gray(0.28 + v * 0.004);
    rctx.fillRect(0, y, size, 1.5);
  }

  // Circumferential machined flange grooves + fastener bolt rings
  for (const gy of [96, 256, 416]) {
    actx.fillStyle = '#485261';
    actx.fillRect(0, gy - 4, size, 8);
    rctx.fillStyle = gray(0.56);
    rctx.fillRect(0, gy - 4, size, 8);
    hctx.fillStyle = gray(0.18);
    hctx.fillRect(0, gy - 4, size, 8);
    hctx.fillStyle = gray(0.72);
    hctx.fillRect(0, gy + 4, size, 4);
    hctx.fillRect(0, gy - 8, size, 4);
    drawFastenerRow(actx, rctx, mctx, hctx, 24, gy + 16, size - 24, gy + 16, 8, 2.0);
  }

  // Subtle vertical seam lines separating turbine cowling segments
  for (const gx of [128, 384]) {
    actx.fillStyle = 'rgba(22, 28, 36, 0.45)';
    actx.fillRect(gx - 1, 0, 2, size);
    hctx.fillStyle = gray(0.24);
    hctx.fillRect(gx - 2, 0, 4, size);
  }

  return {
    albedo: configureTex(aCan, true, maxAnisotropy),
    roughness: configureTex(rCan, false, maxAnisotropy),
    metalness: configureTex(mCan, false, maxAnisotropy),
    normal: buildNormalFromHeight(hCan, 2.1, maxAnisotropy),
    ao: buildAoFromHeight(hCan, 1.08, maxAnisotropy),
  };
}

/**
 * Generates the full coherent PBR texture suite synchronously via Canvas2D.
 * Zero async pop-in, zero noisy JPGs, zero Math.random().
 */
export function createShipPbrSuite(
  seed: number,
  wear: number,
  maxAnisotropy: number,
  lightsEnabled: boolean,
): ShipPbrSuite {
  const compositeHull = buildCompositeHullMaps(seed, wear, maxAnisotropy, lightsEnabled);
  const thermalArmor = buildThermalArmorMaps(seed, maxAnisotropy);
  const machinedMetal = buildMachinedMetalMaps(seed, maxAnisotropy);

  const disposeSet = (set: ShipMaterialMaps) => {
    set.albedo.dispose();
    set.roughness.dispose();
    set.metalness.dispose();
    set.normal.dispose();
    set.ao.dispose();
    set.emissive?.dispose();
  };

  return {
    compositeHull,
    thermalArmor,
    machinedMetal,
    dispose: () => {
      disposeSet(compositeHull);
      disposeSet(thermalArmor);
      disposeSet(machinedMetal);
    },
  };
}
