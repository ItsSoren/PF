import * as THREE from 'three';
import shipCeramicUrl from '../assets/images/ship_ceramic_armor_1797894272084.jpg';
import shipEngineUrl from '../assets/images/ship_engine_metal_1797894272643.jpg';
import shipTitaniumUrl from '../assets/images/ship_titanium_hull_1797894270885.jpg';

export interface DerivedPbrMaps {
  albedo: THREE.Texture;
  normal: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
}

/**
 * Derives crisp tangent-space normal and calibrated roughness maps from a loaded
 * high-resolution PBR albedo image using an offscreen 512x512 canvas.
 */
function deriveNormalAndRoughness(
  img: HTMLImageElement,
  normalStrength: number,
  roughMin: number,
  roughMax: number,
  maxAnisotropy: number,
): { normal: THREE.CanvasTexture; roughness: THREE.CanvasTexture } {
  const size = 512;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = size;
  srcCanvas.height = size;
  const sctx = srcCanvas.getContext('2d')!;
  sctx.drawImage(img, 0, 0, size, size);
  const srcData = sctx.getImageData(0, 0, size, size).data;

  // Luminance height field [0..1]
  const lum = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const k = i * 4;
    lum[i] = (srcData[k] * 0.299 + srcData[k + 1] * 0.587 + srcData[k + 2] * 0.114) / 255;
  }

  const normCanvas = document.createElement('canvas');
  normCanvas.width = size;
  normCanvas.height = size;
  const nctx = normCanvas.getContext('2d')!;
  const normImg = nctx.createImageData(size, size);
  const nData = normImg.data;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d')!;
  const roughImg = rctx.createImageData(size, size);
  const rData = roughImg.data;

  const sampleLum = (x: number, y: number): number => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return lum[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 3x3 Sobel filter for crisp recessed panel seams, rivets & hex bevels
      const tl = sampleLum(x - 1, y - 1);
      const t = sampleLum(x, y - 1);
      const tr = sampleLum(x + 1, y - 1);
      const l = sampleLum(x - 1, y);
      const c = sampleLum(x, y);
      const r = sampleLum(x + 1, y);
      const bl = sampleLum(x - 1, y + 1);
      const b = sampleLum(x, y + 1);
      const br = sampleLum(x + 1, y + 1);

      const dX = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dY = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dX * normalStrength;
      let ny = -dY * normalStrength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * size + x) * 4;
      nData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      nData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      nData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      nData[idx + 3] = 255;

      // Darker seams/scorch marks are rougher; bright brushed metal panels are sleeker
      const roughVal = roughMax - c * (roughMax - roughMin);
      const rByte = Math.min(255, Math.max(0, Math.round(roughVal * 255)));
      rData[idx] = rByte;
      rData[idx + 1] = rByte;
      rData[idx + 2] = rByte;
      rData[idx + 3] = 255;
    }
  }

  nctx.putImageData(normImg, 0, 0);
  rctx.putImageData(roughImg, 0, 0);

  const configureDataTex = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = Math.min(8, maxAnisotropy);
    tex.needsUpdate = true;
    return tex;
  };

  return {
    normal: configureDataTex(normCanvas),
    roughness: configureDataTex(roughCanvas),
  };
}

function loadPbrMaterialMaps(
  url: string,
  normalStrength: number,
  roughMin: number,
  roughMax: number,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
  onReady: (maps: DerivedPbrMaps) => void,
): () => void {
  let cancelled = false;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (cancelled) return;
    const albedo = new THREE.Texture(img);
    albedo.colorSpace = THREE.SRGBColorSpace;
    albedo.wrapS = THREE.RepeatWrapping;
    albedo.wrapT = THREE.RepeatWrapping;
    albedo.repeat.set(repeatX, repeatY);
    albedo.generateMipmaps = true;
    albedo.minFilter = THREE.LinearMipmapLinearFilter;
    albedo.magFilter = THREE.LinearFilter;
    albedo.anisotropy = Math.min(8, maxAnisotropy);
    albedo.needsUpdate = true;

    const { normal, roughness } = deriveNormalAndRoughness(
      img,
      normalStrength,
      roughMin,
      roughMax,
      maxAnisotropy,
    );
    normal.repeat.set(repeatX, repeatY);
    roughness.repeat.set(repeatX, repeatY);

    onReady({ albedo, normal, roughness });
  };
  img.src = url;

  return () => {
    cancelled = true;
  };
}

export interface ShipGeneratedTextureBinding {
  dispose: () => void;
}

/**
 * Asynchronously upgrades the spacecraft PBR materials with generated brushed titanium,
 * hexagonal carbon-ceramic thermal armor, and weathered gunmetal engine maps.
 * Procedural maps stay active until images finish decoding (~15-30 ms) and serve as automatic fallback.
 */
export function bindGeneratedShipTextures(
  targets: {
    primaryMat: THREE.MeshPhysicalMaterial;
    ceramicDarkMat: THREE.MeshStandardMaterial;
    engineMetalMat: THREE.MeshPhysicalMaterial;
  },
  maxAnisotropy: number,
): ShipGeneratedTextureBinding {
  const createdTextures: THREE.Texture[] = [];
  const cancels: Array<() => void> = [];

  cancels.push(
    loadPbrMaterialMaps(
      shipTitaniumUrl,
      1.85,
      0.22,
      0.56,
      1.0,
      1.0,
      maxAnisotropy,
      (maps) => {
        createdTextures.push(maps.albedo, maps.normal, maps.roughness);
        targets.primaryMat.color.setHex(0xc8d2de);
        targets.primaryMat.map = maps.albedo;
        targets.primaryMat.normalMap = maps.normal;
        targets.primaryMat.normalScale.set(0.82, 0.82);
        targets.primaryMat.bumpMap = null;
        targets.primaryMat.roughnessMap = maps.roughness;
        targets.primaryMat.roughness = 0.84;
        targets.primaryMat.metalness = 0.52;
        targets.primaryMat.envMapIntensity = 0.88;
        targets.primaryMat.needsUpdate = true;
      },
    ),
  );

  cancels.push(
    loadPbrMaterialMaps(
      shipCeramicUrl,
      2.3,
      0.48,
      0.84,
      1.5,
      1.5,
      maxAnisotropy,
      (maps) => {
        createdTextures.push(maps.albedo, maps.normal, maps.roughness);
        targets.ceramicDarkMat.color.setHex(0xb8c3d0);
        targets.ceramicDarkMat.map = maps.albedo;
        targets.ceramicDarkMat.normalMap = maps.normal;
        targets.ceramicDarkMat.normalScale.set(0.96, 0.96);
        targets.ceramicDarkMat.bumpMap = null;
        targets.ceramicDarkMat.roughnessMap = maps.roughness;
        targets.ceramicDarkMat.roughness = 0.9;
        targets.ceramicDarkMat.metalness = 0.26;
        targets.ceramicDarkMat.envMapIntensity = 0.72;
        targets.ceramicDarkMat.needsUpdate = true;
      },
    ),
  );

  cancels.push(
    loadPbrMaterialMaps(
      shipEngineUrl,
      2.2,
      0.22,
      0.58,
      1.0,
      1.0,
      maxAnisotropy,
      (maps) => {
        createdTextures.push(maps.albedo, maps.normal, maps.roughness);
        targets.engineMetalMat.color.setHex(0xbcc6d4);
        targets.engineMetalMat.map = maps.albedo;
        targets.engineMetalMat.normalMap = maps.normal;
        targets.engineMetalMat.normalScale.set(0.88, 0.88);
        targets.engineMetalMat.roughnessMap = maps.roughness;
        targets.engineMetalMat.roughness = 0.8;
        targets.engineMetalMat.metalness = 0.68;
        targets.engineMetalMat.envMapIntensity = 0.95;
        targets.engineMetalMat.needsUpdate = true;
      },
    ),
  );

  return {
    dispose: () => {
      for (const cancel of cancels) cancel();
      for (const tex of createdTextures) tex.dispose();
      createdTextures.length = 0;
    },
  };
}
