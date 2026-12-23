import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  computeShipMetrics,
  type CustomShipBlueprint,
  DETAIL_MAX,
  SHIP_CUBE_METERS,
  SHIP_GRID,
  THRUSTER_TINTS,
} from './shipBlueprint';
import type { SpacecraftAssembly } from './shipBuilder';
import { createShipPbrSuite, type ShipPbrSuite } from './shipTextures';
import type { RcsInput } from './types';

/**
 * AiSpaceSlop 24×24×24 strictly isotropic 1:1:1 spacecraft sculptor & seed-driven detailer.
 *
 * - Equal X/Y/Z voxel scale (12.6m × 12.6m × 12.6m base cube => DX = DY = DZ = 0.525m):
 *   filling all 3 axes to 100% sculpts a true square armored cube!
 * - Continuous 3D SDF + Surface Nets with cube-preserving chamfer/faceted modes.
 * - Dynamic physical plasma blaster cannon pods (2, 4, 6, or 8) scaled to sculpted volume + global scale,
 *   exporting exact local muzzle hardpoints to CombatWorld.
 * - All static details merged per material via mergeGeometries (~15 draw calls total).
 *
 * Zero Math.random().
 */

const BASE_W = SHIP_CUBE_METERS;
const BASE_H = SHIP_CUBE_METERS;
const BASE_L = SHIP_CUBE_METERS;
const DX = BASE_W / SHIP_GRID;
const DY = BASE_H / SHIP_GRID;
const DZ = BASE_L / SHIP_GRID;
const PAD = SHIP_GRID + 2;

const CUSTOM_PLUME_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec2 uTurnBend;
varying float vT;
varying float vAngle;
varying vec3 vViewPos;
varying vec3 vViewNormal;

void main() {
  vT = clamp(position.z, 0.0, 1.0);
  vAngle = atan(position.y, position.x);
  vec3 bent = position;
  bent.x += uTurnBend.x * vT * vT;
  bent.y += uTurnBend.y * vT * vT;
  vec4 mvPos = modelViewMatrix * vec4(bent, 1.0);
  vViewPos = mvPos.xyz;
  vViewNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}
`;

const CUSTOM_PLUME_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform float uTime;
uniform float uPower;
uniform float uCruise;
uniform vec3 uColor;
uniform float uIsCore;
varying float vT;
varying float vAngle;
varying vec3 vViewPos;
varying vec3 vViewNormal;

void main() {
  #include <logdepthbuf_fragment>
  vec3 viewDir = normalize(-vViewPos);
  float rim = clamp(dot(normalize(vViewNormal), viewDir), 0.0, 1.0);
  float softEdge = pow(rim, uIsCore > 0.5 ? 0.85 : 1.32);

  float entryFade = smoothstep(0.0, 0.04, vT);
  float tailFade = pow(clamp(1.0 - vT, 0.0, 1.0), uIsCore > 0.5 ? 1.55 : 1.28);

  float coreMask = uIsCore > 0.5 ? 1.0 : 0.0;
  float machA = exp(-pow((vT - 0.14) * 9.5, 2.0));
  float machB = exp(-pow((vT - 0.32) * 8.5, 2.0)) * 0.72;
  float machC = exp(-pow((vT - 0.52) * 7.5, 2.0)) * 0.42;
  float shockNodes = (machA + machB + machC) * coreMask;

  float flow = 0.88 + 0.12 * sin(vT * 16.0 - uTime * 38.0 + sin(vAngle * 2.0) * 0.5);
  float flicker = 0.95 + 0.05 * sin(uTime * 46.0 + vT * 5.0);

  vec3 baseHot = mix(uColor, vec3(0.95, 0.99, 1.0), coreMask * 0.62 + shockNodes * 0.38);
  float energy = clamp(0.12 + uPower * 0.85 + uCruise * 0.65, 0.0, 1.92);
  float intensity = energy * (0.92 + shockNodes * 0.48) * flow * flicker;
  float alpha = entryFade * tailFade * softEdge * (uIsCore > 0.5 ? 0.94 : 0.68) * clamp(0.18 + uPower * 0.58 + uCruise * 0.30, 0.0, 1.0);

  vec3 outCol = clamp(baseHot * intensity, vec3(0.0), vec3(1.92));
  gl_FragColor = vec4(outCol, clamp(alpha, 0.0, 0.95));
}
`;

function detHash(a: number, b: number, c: number, seed: number): number {
  let h = (Math.imul(a, 374761393) + Math.imul(b, 668265263) + Math.imul(c, 2147483647) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vIndex(x: number, y: number, z: number): number {
  return (y * SHIP_GRID + z) * SHIP_GRID + x;
}

function cellCenterX(ix: number): number {
  return (ix - (SHIP_GRID - 1) * 0.5) * DX;
}
function cellCenterY(iy: number): number {
  return ((SHIP_GRID - 1) * 0.5 - iy) * DY;
}
function cellCenterZ(iz: number): number {
  return (iz - (SHIP_GRID - 1) * 0.5) * DZ;
}

function applyBoxPlanarUVs(geo: THREE.BufferGeometry, tileMeters: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  let norm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!norm) {
    geo.computeVertexNormals();
    norm = geo.attributes.normal as THREE.BufferAttribute;
  }
  const uvArr = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.05, tileMeters);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));
    if (ny >= nx && ny >= nz) {
      uvArr[i * 2] = x * inv;
      uvArr[i * 2 + 1] = z * inv;
    } else if (nx >= ny && nx >= nz) {
      uvArr[i * 2] = z * inv;
      uvArr[i * 2 + 1] = y * inv;
    } else {
      uvArr[i * 2] = x * inv;
      uvArr[i * 2 + 1] = y * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
}

function createBeveledBox(
  w: number,
  h: number,
  d: number,
  bevel: number,
  tileMeters = 2.4,
  bevelSegments = 1,
): THREE.BufferGeometry {
  const b = Math.min(bevel, w * 0.4, h * 0.4, d * 0.4);
  const hw = Math.max(0.004, w * 0.5 - b);
  const hd = Math.max(0.004, d * 0.5 - b);
  const coreH = Math.max(0.004, h - b * 2);

  const s = new THREE.Shape();
  s.moveTo(-hw, -hd);
  s.lineTo(hw, -hd);
  s.lineTo(hw, hd);
  s.lineTo(-hw, hd);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: coreH,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments,
    curveSegments: 1,
  });
  geo.translate(0, 0, -coreH * 0.5);
  geo.rotateX(Math.PI / 2);
  applyBoxPlanarUVs(geo, tileMeters);
  return geo;
}

function createSweptFinGeo(
  span: number,
  rootChord: number,
  tipChord: number,
  sweepBack: number,
  thickness: number,
  side: -1 | 1,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, -rootChord * 0.4);
  shape.lineTo(span, sweepBack - tipChord * 0.35);
  shape.lineTo(span, sweepBack + tipChord * 0.65);
  shape.lineTo(0, rootChord * 0.6);
  shape.closePath();

  const b = Math.min(0.028, thickness * 0.32);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, thickness - b * 2),
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, (thickness - b * 2) * 0.5, 0);
  if (side === -1) {
    geo.scale(-1, 1, 1);
    const nonIdx = geo.index ? geo.toNonIndexed() : geo;
    const pos = nonIdx.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
    }
    pos.needsUpdate = true;
    nonIdx.computeVertexNormals();
    applyBoxPlanarUVs(nonIdx, 2.2);
    if (nonIdx !== geo) geo.dispose();
    return nonIdx;
  }
  geo.computeVertexNormals();
  applyBoxPlanarUVs(geo, 2.2);
  return geo;
}

function carveOccupancy(bp: CustomShipBlueprint): Uint8Array {
  const occ = new Uint8Array(SHIP_GRID * SHIP_GRID * SHIP_GRID);
  let count = 0;
  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      if (!bp.side[iy * SHIP_GRID + iz]) continue;
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (bp.top[iz * SHIP_GRID + ix] && bp.front[iy * SHIP_GRID + ix]) {
          occ[vIndex(ix, iy, iz)] = 1;
          count += 1;
        }
      }
    }
  }
  if (count === 0) {
    for (let iy = 10; iy <= 13; iy++) {
      for (let iz = 6; iz <= 17; iz++) {
        for (let ix = 8; ix <= 15; ix++) {
          occ[vIndex(ix, iy, iz)] = 1;
        }
      }
    }
  }
  return occ;
}

function compute2dSdf(mask24: boolean[]): Float32Array {
  const INF = 999;
  const distOut = new Float32Array(PAD * PAD).fill(INF);
  const distIn = new Float32Array(PAD * PAD).fill(INF);

  for (let r = 0; r < PAD; r++) {
    for (let c = 0; c < PAD; c++) {
      const inside =
        r >= 1 && r <= SHIP_GRID && c >= 1 && c <= SHIP_GRID
          ? Boolean(mask24[(r - 1) * SHIP_GRID + (c - 1)])
          : false;
      const i = r * PAD + c;
      if (inside) distOut[i] = 0;
      else distIn[i] = 0;
    }
  }

  const sweep = (d: Float32Array) => {
    for (let r = 0; r < PAD; r++) {
      for (let c = 0; c < PAD; c++) {
        const i = r * PAD + c;
        let v = d[i];
        if (r > 0) v = Math.min(v, d[(r - 1) * PAD + c] + 1);
        if (c > 0) v = Math.min(v, d[r * PAD + (c - 1)] + 1);
        if (r > 0 && c > 0) v = Math.min(v, d[(r - 1) * PAD + (c - 1)] + 1.4142);
        if (r > 0 && c < PAD - 1) v = Math.min(v, d[(r - 1) * PAD + (c + 1)] + 1.4142);
        d[i] = v;
      }
    }
    for (let r = PAD - 1; r >= 0; r--) {
      for (let c = PAD - 1; c >= 0; c--) {
        const i = r * PAD + c;
        let v = d[i];
        if (r < PAD - 1) v = Math.min(v, d[(r + 1) * PAD + c] + 1);
        if (c < PAD - 1) v = Math.min(v, d[r * PAD + (c + 1)] + 1);
        if (r < PAD - 1 && c < PAD - 1) v = Math.min(v, d[(r + 1) * PAD + (c + 1)] + 1.4142);
        if (r < PAD - 1 && c > 0) v = Math.min(v, d[(r + 1) * PAD + (c - 1)] + 1.4142);
        d[i] = v;
      }
    }
  };

  sweep(distOut);
  sweep(distIn);

  const sdf = new Float32Array(PAD * PAD);
  for (let i = 0; i < PAD * PAD; i++) {
    sdf[i] = distOut[i] === 0 ? -(distIn[i] - 0.5) : distOut[i] - 0.5;
  }
  return sdf;
}

function smoothMax(a: number, b: number, k: number): number {
  if (k <= 0.001) return Math.max(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

interface HullSurfaceMeshes {
  primary: THREE.BufferGeometry;
  midArmor: THREE.BufferGeometry;
  ceramic: THREE.BufferGeometry;
  accent: THREE.BufferGeometry;
}

function buildSculptedAerospaceHull(
  bp: CustomShipBlueprint,
  occ: Uint8Array,
  uSeed: number,
): HullSurfaceMeshes {
  let hasOcc = false;
  for (let i = 0; i < occ.length; i++) {
    if (occ[i]) {
      hasOcc = true;
      break;
    }
  }

  let topMask = bp.top;
  let sideMask = bp.side;
  let frontMask = bp.front;
  if (!hasOcc) {
    topMask = new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(false);
    sideMask = new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(false);
    frontMask = new Array<boolean>(SHIP_GRID * SHIP_GRID).fill(false);
    for (let iy = 10; iy <= 13; iy++) {
      for (let iz = 6; iz <= 17; iz++) {
        sideMask[iy * SHIP_GRID + iz] = true;
        for (let ix = 8; ix <= 15; ix++) {
          topMask[iz * SHIP_GRID + ix] = true;
          frontMask[iy * SHIP_GRID + ix] = true;
        }
      }
    }
  }

  const sdfTop = compute2dSdf(topMask);
  const sdfSide = compute2dSdf(sideMask);
  const sdfFront = compute2dSdf(frontMask);

  let occCount = 0;
  for (let i = 0; i < occ.length; i++) if (occ[i]) occCount += 1;
  const fillRatio = occCount / (SHIP_GRID * SHIP_GRID * SHIP_GRID);
  const isBoxyVolume = fillRatio >= 0.68;

  const smoothLevel = Math.max(0, Math.min(3, bp.hullSmooth | 0));
  const rawBevelK = [0.0, 0.14, 0.36, 0.62][smoothLevel] ?? 0.36;
  const bevelK = isBoxyVolume ? Math.min(rawBevelK, smoothLevel === 0 ? 0.0 : 0.16) : rawBevelK;
  const rawTaubin = [0, 0, 2, 4][smoothLevel] ?? 2;
  const taubinIters = isBoxyVolume ? 0 : rawTaubin;
  const creaseCos = [0.96, 0.88, 0.74, 0.54][smoothLevel] ?? 0.74;
  const panelNorm = Math.max(0, Math.min(1, (bp.panelDetail ?? 5) / 7));
  const tileMeters = 5.0 - panelNorm * 2.85; // 5.0m (clean) .. 2.15m (ultra dense panels)

  const sdf3 = new Float32Array(PAD * PAD * PAD);
  const sIdx = (x: number, y: number, z: number) => (y * PAD + z) * PAD + x;
  for (let y = 0; y < PAD; y++) {
    for (let z = 0; z < PAD; z++) {
      const ds = sdfSide[y * PAD + z];
      for (let x = 0; x < PAD; x++) {
        const dt = sdfTop[z * PAD + x];
        const df = sdfFront[y * PAD + x];
        sdf3[sIdx(x, y, z)] = smoothMax(smoothMax(dt, ds, bevelK), df, bevelK);
      }
    }
  }

  const C = PAD - 1;
  const cellVert = new Int32Array(C * C * C).fill(-1);
  const cIdx = (x: number, y: number, z: number) => (y * C + z) * C + x;

  const vx: number[] = [];
  const vy: number[] = [];
  const vz: number[] = [];

  const CUBE_EDGES: ReadonlyArray<[number, number]> = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];
  const CORNER_OFF: ReadonlyArray<[number, number, number]> = [
    [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
    [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
  ];
  const cornerVals = new Float32Array(8);
  const halfSpan = (PAD - 1) * 0.5;

  for (let y = 0; y < C; y++) {
    for (let z = 0; z < C; z++) {
      for (let x = 0; x < C; x++) {
        let mask = 0;
        for (let k = 0; k < 8; k++) {
          const [ox, oy, oz] = CORNER_OFF[k];
          const val = sdf3[sIdx(x + ox, y + oy, z + oz)];
          cornerVals[k] = val;
          if (val < 0) mask |= 1 << k;
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, hits = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = CUBE_EDGES[e];
          const va = cornerVals[a];
          const vb = cornerVals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          const [ax, ay, az] = CORNER_OFF[a];
          const [bx, by, bz] = CORNER_OFF[b];
          sx += ax + t * (bx - ax);
          sy += ay + t * (by - ay);
          sz += az + t * (bz - az);
          hits += 1;
        }
        if (hits === 0) continue;

        const cx = x + sx / hits;
        const cy = y + sy / hits;
        const cz = z + sz / hits;

        let wx = (cx - halfSpan) * DX;
        let wy = (halfSpan - cy) * DY;
        const wz = (cz - halfSpan) * DZ;

        const zNorm = 1 - (cz - 1) / SHIP_GRID;
        if (zNorm > 0.74 && smoothLevel >= 2 && !isBoxyVolume) {
          const taper = (zNorm - 0.74) / 0.26;
          wy *= 1 - taper * 0.12;
          wx *= 1 - taper * 0.05;
        }

        cellVert[cIdx(x, y, z)] = vx.length;
        vx.push(wx);
        vy.push(wy);
        vz.push(wz);
      }
    }
  }

  const quads: number[] = [];
  const pushOrientedQuad = (
    a: number, b: number, c: number, d: number,
    outX: number, outY: number, outZ: number,
  ) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    const e1x = vx[b] - vx[a], e1y = vy[b] - vy[a], e1z = vz[b] - vz[a];
    const e2x = vx[c] - vx[a], e2y = vy[c] - vy[a], e2z = vz[c] - vz[a];
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    if (nx * outX + ny * outY + nz * outZ >= 0) quads.push(a, b, c, d);
    else quads.push(a, d, c, b);
  };

  for (let y = 0; y < C; y++) {
    for (let z = 0; z < C; z++) {
      for (let x = 0; x < C; x++) {
        const in0 = sdf3[sIdx(x, y, z)] < 0;
        if (y >= 1 && z >= 1 && in0 !== (sdf3[sIdx(x + 1, y, z)] < 0)) {
          pushOrientedQuad(
            cellVert[cIdx(x, y - 1, z - 1)],
            cellVert[cIdx(x, y, z - 1)],
            cellVert[cIdx(x, y, z)],
            cellVert[cIdx(x, y - 1, z)],
            in0 ? 1 : -1, 0, 0,
          );
        }
        if (x >= 1 && z >= 1 && in0 !== (sdf3[sIdx(x, y + 1, z)] < 0)) {
          pushOrientedQuad(
            cellVert[cIdx(x - 1, y, z - 1)],
            cellVert[cIdx(x, y, z - 1)],
            cellVert[cIdx(x, y, z)],
            cellVert[cIdx(x - 1, y, z)],
            0, in0 ? -1 : 1, 0,
          );
        }
        if (x >= 1 && y >= 1 && in0 !== (sdf3[sIdx(x, y, z + 1)] < 0)) {
          pushOrientedQuad(
            cellVert[cIdx(x - 1, y - 1, z)],
            cellVert[cIdx(x, y - 1, z)],
            cellVert[cIdx(x, y, z)],
            cellVert[cIdx(x - 1, y, z)],
            0, 0, in0 ? 1 : -1,
          );
        }
      }
    }
  }

  const nVerts = vx.length;
  if (taubinIters > 0 && nVerts > 0) {
    const adj: number[][] = Array.from({ length: nVerts }, () => []);
    const addEdge = (a: number, b: number) => {
      if (!adj[a].includes(b)) adj[a].push(b);
      if (!adj[b].includes(a)) adj[b].push(a);
    };
    for (let q = 0; q < quads.length; q += 4) {
      const a = quads[q], b = quads[q + 1], c = quads[q + 2], d = quads[q + 3];
      addEdge(a, b); addEdge(b, c); addEdge(c, d); addEdge(d, a);
    }
    const tx = new Float32Array(nVerts);
    const ty = new Float32Array(nVerts);
    const tz = new Float32Array(nVerts);
    const applyPass = (factor: number) => {
      for (let i = 0; i < nVerts; i++) {
        const nb = adj[i];
        const len = nb.length;
        if (len === 0) {
          tx[i] = vx[i]; ty[i] = vy[i]; tz[i] = vz[i];
          continue;
        }
        let ax = 0, ay = 0, az = 0;
        for (let k = 0; k < len; k++) {
          const j = nb[k];
          ax += vx[j]; ay += vy[j]; az += vz[j];
        }
        const inv = 1 / len;
        tx[i] = vx[i] + factor * (ax * inv - vx[i]);
        ty[i] = vy[i] + factor * (ay * inv - vy[i]);
        tz[i] = vz[i] + factor * (az * inv - vz[i]);
      }
      for (let i = 0; i < nVerts; i++) {
        vx[i] = tx[i]; vy[i] = ty[i]; vz[i] = tz[i];
      }
    };
    for (let it = 0; it < taubinIters; it++) {
      applyPass(0.42);
      applyPass(-0.44);
    }
  }

  const nQuads = quads.length / 4;
  const qnx = new Float32Array(nQuads);
  const qny = new Float32Array(nQuads);
  const qnz = new Float32Array(nQuads);
  const qcx = new Float32Array(nQuads);
  const qcy = new Float32Array(nQuads);
  const qcz = new Float32Array(nQuads);
  const vertQuads: number[][] = Array.from({ length: nVerts }, () => []);

  let minZ = 999, maxZ = -999, maxAbsX = 0.5, minY = 999, maxY = -999;
  for (let q = 0; q < nQuads; q++) {
    const a = quads[q * 4], b = quads[q * 4 + 1], c = quads[q * 4 + 2], d = quads[q * 4 + 3];
    vertQuads[a].push(q); vertQuads[b].push(q); vertQuads[c].push(q); vertQuads[d].push(q);

    const d1x = vx[c] - vx[a], d1y = vy[c] - vy[a], d1z = vz[c] - vz[a];
    const d2x = vx[d] - vx[b], d2y = vy[d] - vy[b], d2z = vz[d] - vz[b];
    let nx = d1y * d2z - d1z * d2y;
    let ny = d1z * d2x - d1x * d2z;
    let nz = d1x * d2y - d1y * d2x;
    const nLen = Math.hypot(nx, ny, nz) || 1;
    nx /= nLen; ny /= nLen; nz /= nLen;
    qnx[q] = nx; qny[q] = ny; qnz[q] = nz;

    const cx = (vx[a] + vx[b] + vx[c] + vx[d]) * 0.25;
    const cy = (vy[a] + vy[b] + vy[c] + vy[d]) * 0.25;
    const cz = (vz[a] + vz[b] + vz[c] + vz[d]) * 0.25;
    qcx[q] = cx; qcy[q] = cy; qcz[q] = cz;
    if (cz < minZ) minZ = cz;
    if (cz > maxZ) maxZ = cz;
    if (Math.abs(cx) > maxAbsX) maxAbsX = Math.abs(cx);
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;
  }

  const buckets = {
    primary: { pos: [] as number[], norm: [] as number[], uv: [] as number[] },
    midArmor: { pos: [] as number[], norm: [] as number[], uv: [] as number[] },
    ceramic: { pos: [] as number[], norm: [] as number[], uv: [] as number[] },
    accent: { pos: [] as number[], norm: [] as number[], uv: [] as number[] },
  };
  const invTile = 1 / tileMeters;

  const getCreaseNormal = (vIdx: number, qIdx: number): [number, number, number] => {
    const fnx = qnx[qIdx], fny = qny[qIdx], fnz = qnz[qIdx];
    const inc = vertQuads[vIdx];
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < inc.length; i++) {
      const oq = inc[i];
      if (fnx * qnx[oq] + fny * qny[oq] + fnz * qnz[oq] >= creaseCos) {
        sx += qnx[oq]; sy += qny[oq]; sz += qnz[oq];
      }
    }
    const len = Math.hypot(sx, sy, sz) || 1;
    return [sx / len, sy / len, sz / len];
  };

  const zSpan = Math.max(1, maxZ - minZ);
  const ySpan = Math.max(0.5, maxY - minY);
  const livery = Math.max(0, Math.min(7, bp.liveryPattern ?? 0));
  const asymSign = detHash(11, 23, 37, uSeed) > 0.5 ? 1 : -1;
  const stripeShift = (detHash(41, 53, 67, uSeed) - 0.5) * 0.14;
  const bandPos = 0.48 + stripeShift;

  const pushVertex = (
    b: { pos: number[]; norm: number[]; uv: number[] },
    vIdx: number,
    qIdx: number,
    uvMode: 'xz' | 'yz' | 'xy',
  ) => {
    const px = vx[vIdx], py = vy[vIdx], pz = vz[vIdx];
    const [nx, ny, nz] = getCreaseNormal(vIdx, qIdx);
    b.pos.push(px, py, pz);
    b.norm.push(nx, ny, nz);
    if (uvMode === 'xz') b.uv.push(px * invTile, pz * invTile);
    else if (uvMode === 'yz') b.uv.push(pz * invTile, py * invTile);
    else b.uv.push(px * invTile, py * invTile);
  };

  for (let q = 0; q < nQuads; q++) {
    const nx = qnx[q], ny = qny[q], nz = qnz[q];
    const cx = qcx[q], cy = qcy[q], cz = qcz[q];
    const absX = Math.abs(cx);
    const xRatio = absX / maxAbsX; // 0 centerline .. 1 wingtip
    const zRatio = (cz - minZ) / zSpan; // 0 nose .. 1 tail
    const yRatio = (cy - minY) / ySpan; // 0 belly .. 1 roof

    // 8 seed-modulated aerospace livery paint patterns over 3 user colors + ceramic belly
    let bucket = buckets.primary;
    if (ny < -0.52 || (nz > 0.68 && zRatio > 0.56)) {
      bucket = buckets.ceramic;
    } else if (livery === 0) {
      // Éole-X: bold wingtip livery bars, prow tip trim, slate dorsal spine & flank armor
      if ((xRatio > 0.76 && zRatio > 0.28 && zRatio < 0.84 && Math.abs(ny) > 0.42) || (zRatio < 0.09 && xRatio < 0.34)) {
        bucket = buckets.accent;
      } else if ((xRatio < 0.22 && yRatio > 0.66 && zRatio > 0.32 && zRatio < 0.88) || (Math.abs(nx) > 0.72 && zRatio > 0.22 && zRatio < 0.86)) {
        bucket = buckets.midArmor;
      }
    } else if (livery === 1) {
      // Bandes: longitudinal twin wing stripes + armored mid-deck
      if (Math.abs(xRatio - (0.56 + stripeShift * 0.5)) < 0.11 && zRatio > 0.18 && zRatio < 0.9 && ny > 0.25) {
        bucket = buckets.accent;
      } else if (xRatio < 0.32 && zRatio > 0.26 && zRatio < 0.86) {
        bucket = buckets.midArmor;
      }
    } else if (livery === 2) {
      // Proue: painted nose chevron + leading edges in accent, armored aft
      if (zRatio < 0.24 + stripeShift * 0.4 || (zRatio - xRatio * 0.42 < 0.22 && xRatio > 0.35)) {
        bucket = buckets.accent;
      } else if (zRatio > 0.62) {
        bucket = buckets.midArmor;
      }
    } else if (livery === 3) {
      // Tactique: seed-driven angular armor camo panels across wings & flanks
      const cellH = detHash(Math.floor(xRatio * 5), Math.floor(zRatio * 6), Math.floor(yRatio * 3), uSeed + 901);
      if (cellH > 0.80) bucket = buckets.accent;
      else if (cellH > 0.42) bucket = buckets.midArmor;
    } else if (livery === 4) {
      // Course: sleek twin racing centerline + chevron wingtips
      if ((xRatio > 0.08 && xRatio < 0.19 && zRatio > 0.06 && zRatio < 0.92 && ny > 0.3) || (xRatio > 0.82 && zRatio > 0.4)) {
        bucket = buckets.accent;
      } else if (Math.abs(zRatio - bandPos) < 0.14 && xRatio > 0.26) {
        bucket = buckets.midArmor;
      }
    } else if (livery === 5) {
      // Écusson: broad armored mid-hull saddle framed by crisp accent trim bands
      if (Math.abs(zRatio - 0.32) < 0.045 || Math.abs(zRatio - 0.72) < 0.045) {
        bucket = buckets.accent;
      } else if (zRatio >= 0.32 && zRatio <= 0.72) {
        bucket = buckets.midArmor;
      }
    } else if (livery === 6) {
      // Asymétrique: iconic painted port or starboard wing (seed picks side!) + offset dorsal bar
      const onPaintedSide = cx * asymSign > maxAbsX * 0.28;
      if (onPaintedSide && zRatio > 0.2 && zRatio < 0.86) {
        bucket = zRatio > 0.38 && zRatio < 0.62 ? buckets.accent : buckets.midArmor;
      } else if (cx * asymSign > 0.0 && cx * asymSign < maxAbsX * 0.2 && ny > 0.4 && zRatio > 0.18 && zRatio < 0.82) {
        bucket = buckets.accent;
      }
    } else {
      // Furtif: low-observable heavy armor with razor accent leading-edge trim
      if (zRatio < 0.07 || (xRatio > 0.88 && zRatio > 0.35 && zRatio < 0.82)) {
        bucket = buckets.accent;
      } else if (yRatio > 0.45 && xRatio > 0.18 && zRatio > 0.16 && zRatio < 0.88) {
        bucket = buckets.midArmor;
      }
    }

    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const uvMode: 'xz' | 'yz' | 'xy' =
      ay >= ax && ay >= az ? 'xz' : ax >= ay && ax >= az ? 'yz' : 'xy';

    const a = quads[q * 4], b = quads[q * 4 + 1], c = quads[q * 4 + 2], d = quads[q * 4 + 3];
    pushVertex(bucket, a, q, uvMode);
    pushVertex(bucket, b, q, uvMode);
    pushVertex(bucket, c, q, uvMode);
    pushVertex(bucket, a, q, uvMode);
    pushVertex(bucket, c, q, uvMode);
    pushVertex(bucket, d, q, uvMode);
  }

  const finalize = (b: { pos: number[]; norm: number[]; uv: number[] }): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    if (b.pos.length === 0) {
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      return g;
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    return g;
  };

  return {
    primary: finalize(buckets.primary),
    midArmor: finalize(buckets.midArmor),
    ceramic: finalize(buckets.ceramic),
    accent: finalize(buckets.accent),
  };
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
  if (!nonIndexed.attributes.normal) nonIndexed.computeVertexNormals();
  if (!nonIndexed.attributes.uv) {
    const count = nonIndexed.attributes.position.count;
    nonIndexed.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(nonIndexed.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      nonIndexed.deleteAttribute(key);
    }
  }
  return nonIndexed;
}

function mergeList(geos: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const cleaned = geos.map(normalizeForMerge);
  const merged = mergeGeometries(cleaned, false);
  cleaned.forEach((c) => c.dispose());
  return merged;
}

export function buildCustomSpacecraft(
  bp: CustomShipBlueprint,
  seed: number,
  plumeTexture: THREE.Texture,
  maxAnisotropy: number,
  nozzleGlowTexture: THREE.Texture,
  isMobile = false,
  lightweight = false,
): SpacecraftAssembly {
  const root = new THREE.Group();
  root.name = 'CustomSpacecraftRoot';

  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'CustomSpacecraftBody';
  bodyRoot.scale.setScalar(bp.scale);
  root.add(bodyRoot);

  // Master procedural seed combining user's editable `detailSeed` with engine seed
  const uSeed = ((Math.imul((bp.detailSeed ?? 4096) + 17, 2654435761) ^ seed) >>> 0);
  const seedFloat = (salt: number) => detHash(salt, bp.detailSeed ?? 4096, 131, uSeed);
  const seedInt = (salt: number, count: number) => Math.min(count - 1, Math.floor(seedFloat(salt) * count));
  const seedRange = (salt: number, min: number, max: number) => min + seedFloat(salt) * (max - min);

  // 0..15 fine sliders (0..1 normalized)
  const thrLvl = Math.max(0, Math.min(DETAIL_MAX, bp.thrusterDensity ?? 10));
  const finLvl = Math.max(0, Math.min(DETAIL_MAX, bp.finStyle ?? 10));
  const antLvl = Math.max(0, Math.min(DETAIL_MAX, bp.antennaStyle ?? 10));
  const ventLvl = Math.max(0, Math.min(DETAIL_MAX, bp.ventStyle ?? 10));
  const armLvl = Math.max(0, Math.min(DETAIL_MAX, bp.armorGreebles ?? 10));
  const lightLvl = Math.max(0, Math.min(DETAIL_MAX, bp.hullLights ?? 10));

  const wearNorm = Math.max(0, Math.min(1, (bp.textureWear ?? 4) / DETAIL_MAX));
  const panelNorm = Math.max(0, Math.min(1, (bp.panelDetail ?? 5) / 7));
  const lightsOn = lightLvl > 0;
  const normalStrength = 0.16 + panelNorm * 0.98;

  const pbr: ShipPbrSuite | null = lightweight
    ? null
    : createShipPbrSuite(uSeed & 0x7fffffff, wearNorm, maxAnisotropy, lightsOn);

  const occ = carveOccupancy(bp);
  const isOcc = (x: number, y: number, z: number): boolean => {
    if (x < 0 || x >= SHIP_GRID || y < 0 || y >= SHIP_GRID || z < 0 || z >= SHIP_GRID) return false;
    return occ[vIndex(x, y, z)] === 1;
  };
  const topOccupiedIy = (ix: number, iz: number): number => {
    for (let iy = 0; iy < SHIP_GRID; iy++) if (isOcc(ix, iy, iz)) return iy;
    return -1;
  };
  const bottomOccupiedIy = (ix: number, iz: number): number => {
    for (let iy = SHIP_GRID - 1; iy >= 0; iy--) if (isOcc(ix, iy, iz)) return iy;
    return -1;
  };

  // Finish tuning (Mat / Satiné / Métal / Patine)
  const finishRough = [0.84, 0.54, 0.32, 0.64][bp.finish] ?? 0.44;
  const finishMetal = [0.24, 0.54, 0.88, 0.72][bp.finish] ?? 0.72;
  const primaryBase = new THREE.Color(bp.primaryColor);
  const armorBase = new THREE.Color(bp.armorColor ?? '#5C687A');
  const accentBase = new THREE.Color(bp.accentColor);
  const thrusterColor = new THREE.Color(THRUSTER_TINTS[bp.thrusterTintIndex] ?? THRUSTER_TINTS[0]);

  // =========================================================================
  // 1. FULL 3-COLOR + 6-MATERIAL AEROSPACE PBR SUITE
  // =========================================================================
  const materials: THREE.Material[] = [];
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const primaryMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: primaryBase,
      map: pbr ? pbr.compositeHull.albedo : null,
      roughnessMap: pbr ? pbr.compositeHull.roughness : null,
      metalnessMap: pbr ? pbr.compositeHull.metalness : null,
      normalMap: pbr ? pbr.compositeHull.normal : null,
      normalScale: new THREE.Vector2(normalStrength, normalStrength),
      emissive: new THREE.Color(0xffffff),
      emissiveMap: pbr && lightLvl >= 5 ? (pbr.compositeHull.emissive ?? null) : null,
      emissiveIntensity: lightLvl >= 12 ? 0.75 : lightLvl >= 8 ? 0.58 : lightLvl >= 5 ? 0.38 : 0.0,
      metalness: pbr ? Math.min(1.0, finishMetal + 0.16) : finishMetal,
      roughness: pbr ? Math.min(1.0, finishRough + 0.30) : finishRough,
      envMapIntensity: 0.58,
    }),
  );

  // User's 2nd color: Secondary Anodized Armor Plating
  const hullMidMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: armorBase,
      roughnessMap: pbr ? pbr.compositeHull.roughness : null,
      normalMap: pbr ? pbr.compositeHull.normal : null,
      normalScale: new THREE.Vector2(normalStrength * 0.85, normalStrength * 0.85),
      metalness: Math.min(0.92, finishMetal * 0.85 + 0.18),
      roughness: Math.max(0.28, finishRough + 0.12),
      envMapIntensity: 0.52,
    }),
  );

  const ceramicDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: pbr ? 0xffffff : 0x262f3d,
      map: pbr ? pbr.thermalArmor.albedo : null,
      roughnessMap: pbr ? pbr.thermalArmor.roughness : null,
      metalnessMap: pbr ? pbr.thermalArmor.metalness : null,
      normalMap: pbr ? pbr.thermalArmor.normal : null,
      normalScale: new THREE.Vector2(normalStrength * 1.05, normalStrength * 1.05),
      metalness: pbr ? 1.0 : 0.42,
      roughness: pbr ? 1.0 : 0.62,
      envMapIntensity: 0.36,
    }),
  );

  const engineMetalMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xbac5d4,
      map: pbr ? pbr.machinedMetal.albedo : null,
      roughnessMap: pbr ? pbr.machinedMetal.roughness : null,
      metalnessMap: pbr ? pbr.machinedMetal.metalness : null,
      normalMap: pbr ? pbr.machinedMetal.normal : null,
      normalScale: new THREE.Vector2(0.88, 0.88),
      metalness: pbr ? 1.0 : 0.88,
      roughness: pbr ? 1.0 : 0.30,
      envMapIntensity: 0.78,
    }),
  );

  // User's 3rd color: Livery Trim
  const accentMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: accentBase,
      normalMap: pbr ? pbr.compositeHull.normal : null,
      normalScale: new THREE.Vector2(normalStrength * 0.45, normalStrength * 0.45),
      metalness: Math.min(0.85, finishMetal * 0.60 + 0.14),
      roughness: Math.max(0.24, finishRough * 0.75),
      envMapIntensity: 0.55,
    }),
  );

  const heatShieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      metalness: 0.52,
      roughness: 0.54,
      envMapIntensity: 0.38,
    }),
  );

  const canopyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1626,
      metalness: 0.14,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      ior: 1.52,
      transparent: true,
      opacity: 0.86,
      envMapIntensity: 1.35,
    }),
  );

  const navPortMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: lightsOn ? new THREE.Color(1.38, 0.20, 0.18) : 0x331111,
      toneMapped: false,
    }),
  );
  const navStbdMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: lightsOn ? new THREE.Color(0.18, 1.36, 0.52) : 0x113322,
      toneMapped: false,
    }),
  );
  const navWhiteMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: lightsOn ? new THREE.Color(1.28, 1.36, 1.42) : 0x333840,
      toneMapped: false,
    }),
  );
  const tailBarMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: lightLvl >= 5 ? new THREE.Color(1.65, 0.45, 0.22) : 0x3a1c14,
      transparent: true,
      opacity: 0.9,
      toneMapped: false,
    }),
  );
  const bayStripMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: lightLvl >= 5 ? new THREE.Color(0.42, 0.9, 1.45) : 0x1c3442,
      transparent: true,
      opacity: 0.84,
      toneMapped: false,
    }),
  );
  const auxGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: thrusterColor.clone().multiplyScalar(1.3),
      transparent: true,
      opacity: 0.88,
      toneMapped: false,
    }),
  );
  const thermalRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: thrusterColor.clone().multiplyScalar(1.4),
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  // =========================================================================
  // 2. SCULPTED AERODYNAMIC MULTI-MATERIAL HULL
  // =========================================================================
  const hull = buildSculptedAerospaceHull(bp, occ, uSeed);
  const addHullMesh = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    bodyRoot.add(m);
  };
  addHullMesh(hull.primary, primaryMat);
  addHullMesh(hull.midArmor, hullMidMat);
  addHullMesh(hull.ceramic, ceramicDarkMat);
  addHullMesh(hull.accent, accentMat);

  // =========================================================================
  // 3. STATIC MICRO-DETAIL BUCKETS (batched per material => ~15 draw calls!)
  // =========================================================================
  const buckets = {
    primary: [] as THREE.BufferGeometry[],
    midArmor: [] as THREE.BufferGeometry[],
    ceramic: [] as THREE.BufferGeometry[],
    engineMetal: [] as THREE.BufferGeometry[],
    accent: [] as THREE.BufferGeometry[],
    heatShield: [] as THREE.BufferGeometry[],
    auxGlow: [] as THREE.BufferGeometry[],
    thermalRing: [] as THREE.BufferGeometry[],
    navPort: [] as THREE.BufferGeometry[],
    navStbd: [] as THREE.BufferGeometry[],
    navWhite: [] as THREE.BufferGeometry[],
    tailBar: [] as THREE.BufferGeometry[],
    bayStrip: [] as THREE.BufferGeometry[],
  };

  const mTmp = new THREE.Matrix4();
  const qTmp = new THREE.Quaternion();
  const sTmp = new THREE.Vector3();
  const pTmp = new THREE.Vector3();
  const eTmp = new THREE.Euler();

  const stamp = (
    bucket: THREE.BufferGeometry[],
    base: THREE.BufferGeometry,
    px: number, py: number, pz: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1,
  ) => {
    const g = base.clone();
    eTmp.set(rx, ry, rz);
    qTmp.setFromEuler(eTmp);
    pTmp.set(px, py, pz);
    sTmp.set(sx, sy, sz);
    mTmp.compose(pTmp, qTmp, sTmp);
    g.applyMatrix4(mTmp);
    bucket.push(g);
  };

  const protos: THREE.BufferGeometry[] = [];
  const trackProto = <T extends THREE.BufferGeometry>(g: T): T => {
    protos.push(g);
    return g;
  };

  // 4 Seed-Selected Main Fusion Nacelle Profiles!
  const nacelleVariant = seedInt(101, 4);
  const nacelleProfilePts: THREE.Vector2[][] = [
    // 0: Classic Éole-X multi-stage ribbed fusion barrel
    [
      new THREE.Vector2(0.38, 0.0), new THREE.Vector2(0.49, 0.14), new THREE.Vector2(0.50, 0.48),
      new THREE.Vector2(0.44, 0.54), new THREE.Vector2(0.48, 0.60), new THREE.Vector2(0.46, 0.96),
      new THREE.Vector2(0.41, 1.04), new THREE.Vector2(0.44, 1.12), new THREE.Vector2(0.39, 1.34),
      new THREE.Vector2(0.34, 1.52),
    ],
    // 1: Heavy armored cowling nacelle
    [
      new THREE.Vector2(0.44, 0.0), new THREE.Vector2(0.55, 0.18), new THREE.Vector2(0.54, 0.72),
      new THREE.Vector2(0.48, 0.80), new THREE.Vector2(0.50, 1.18), new THREE.Vector2(0.42, 1.38),
      new THREE.Vector2(0.36, 1.56),
    ],
    // 2: Elongated tapered high-thrust bell
    [
      new THREE.Vector2(0.34, 0.0), new THREE.Vector2(0.46, 0.22), new THREE.Vector2(0.44, 0.64),
      new THREE.Vector2(0.38, 0.74), new THREE.Vector2(0.42, 0.90), new THREE.Vector2(0.45, 1.30),
      new THREE.Vector2(0.38, 1.64),
    ],
    // 3: Supersonic flared vector afterburner
    [
      new THREE.Vector2(0.42, 0.0), new THREE.Vector2(0.52, 0.24), new THREE.Vector2(0.46, 0.62),
      new THREE.Vector2(0.38, 0.92), new THREE.Vector2(0.44, 1.16), new THREE.Vector2(0.48, 1.48),
      new THREE.Vector2(0.40, 1.58),
    ],
  ];
  const mainNacelleGeo = trackProto(
    new THREE.LatheGeometry(nacelleProfilePts[nacelleVariant], lightweight ? 12 : 20),
  );
  mainNacelleGeo.rotateX(Math.PI / 2);
  const mainNozzleRingGeo = trackProto(new THREE.TorusGeometry(0.35, 0.062, 8, lightweight ? 12 : 18));
  const mainNozzleInnerGeo = trackProto(new THREE.CylinderGeometry(0.31, 0.25, 0.46, 14, 1, true));
  mainNozzleInnerGeo.rotateX(Math.PI / 2);
  const mainThermalRingGeo = trackProto(new THREE.TorusGeometry(0.27, 0.025, 7, 16));
  const mainCoreDiscGeo = trackProto(new THREE.CircleGeometry(0.24, 12));

  // Sub-thruster, pipe, tank, turret, radar & armor primitives
  const subBarrelGeo = trackProto(new THREE.CylinderGeometry(0.82, 1.0, 1.0, 10));
  subBarrelGeo.rotateX(Math.PI / 2);
  const subCollarGeo = trackProto(new THREE.TorusGeometry(0.94, 0.14, 6, 12));
  const subDiscGeo = trackProto(new THREE.CircleGeometry(0.72, 10));
  const bevelPlateGeo = trackProto(createBeveledBox(1.0, 1.0, 1.0, 0.14, 2.2, 1));
  const conduitPipeGeo = trackProto(new THREE.CylinderGeometry(0.036, 0.036, 1.0, 8));
  conduitPipeGeo.rotateX(Math.PI / 2);
  const pipeClampGeo = trackProto(createBeveledBox(0.11, 0.10, 0.09, 0.015, 1.0, 1));
  const ledPipGeo = trackProto(createBeveledBox(0.12, 0.045, 0.06, 0.01, 0.8, 1));
  const tankCylGeo = trackProto(new THREE.CylinderGeometry(0.13, 0.13, 0.46, 12));
  const tankCapGeo = trackProto(new THREE.SphereGeometry(0.13, 10, 8));
  const tankBandGeo = trackProto(new THREE.TorusGeometry(0.136, 0.02, 6, 12));
  tankBandGeo.rotateX(Math.PI / 2);
  const dishBaseGeo = trackProto(new THREE.CylinderGeometry(0.36, 0.44, 0.12, 16));
  const dishHubGeo = trackProto(new THREE.CylinderGeometry(0.22, 0.28, 0.16, 14));
  const dishRimGeo = trackProto(new THREE.TorusGeometry(0.35, 0.034, 7, 16));
  dishRimGeo.rotateX(Math.PI / 2);
  const turretDomeGeo = trackProto(new THREE.SphereGeometry(0.24, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.6));
  const turretBarrelGeo = trackProto(new THREE.CylinderGeometry(0.028, 0.036, 0.65, 7));
  turretBarrelGeo.rotateX(Math.PI / 2);
  const dockRingGeo = trackProto(new THREE.CylinderGeometry(0.44, 0.48, 0.10, 16));
  const dockSealGeo = trackProto(new THREE.TorusGeometry(0.36, 0.035, 7, 16));
  dockSealGeo.rotateX(Math.PI / 2);
  const mastWhipGeo = trackProto(new THREE.CylinderGeometry(0.012, 0.024, 1.0, 6));
  const bladeAntGeo = trackProto(createBeveledBox(0.026, 0.34, 0.14, 0.006, 0.8, 1));
  const pitotGeo = trackProto(new THREE.ConeGeometry(0.045, 1.45, 7));
  pitotGeo.rotateX(-Math.PI / 2);
  const bulbGeo = trackProto(new THREE.SphereGeometry(0.075, 7, 6));
  const boltFlangeGeo = trackProto(new THREE.TorusGeometry(0.26, 0.036, 6, 14));

  const addSubThruster = (
    x: number, y: number, z: number,
    radius: number, length: number,
    rx = 0, ry = 0, rz = 0,
  ) => {
    const dir = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(rx, ry, rz));
    stamp(buckets.ceramic, subBarrelGeo, x, y, z, rx, ry, rz, radius, radius, length);
    stamp(buckets.engineMetal, subCollarGeo, x + dir.x * length * 0.42, y + dir.y * length * 0.42, z + dir.z * length * 0.42, rx, ry, rz, radius, radius, radius);
    stamp(buckets.heatShield, subBarrelGeo, x + dir.x * length * 0.56, y + dir.y * length * 0.56, z + dir.z * length * 0.56, rx, ry, rz, radius * 0.86, radius * 0.86, length * 0.36);
    stamp(buckets.auxGlow, subDiscGeo, x + dir.x * length * 0.76, y + dir.y * length * 0.76, z + dir.z * length * 0.76, rx, ry, rz, radius * 0.84, radius * 0.84, 1);
  };

  const addLouverVent = (
    x: number, y: number, z: number,
    w: number, h: number, d: number,
    slats: number,
    rx = 0, ry = 0, rz = 0,
  ) => {
    const rot = new THREE.Euler(rx, ry, rz);
    const up = new THREE.Vector3(0, 1, 0).applyEuler(rot);
    const out = new THREE.Vector3(0, 0, 1).applyEuler(rot);
    stamp(buckets.heatShield, bevelPlateGeo, x, y, z, rx, ry, rz, w, h, d);
    const slatH = h / (slats * 2.1);
    for (let i = 0; i < slats; i++) {
      const t = slats > 1 ? i / (slats - 1) - 0.5 : 0;
      stamp(
        buckets.engineMetal,
        bevelPlateGeo,
        x + up.x * (t * h * 0.68) + out.x * (d * 0.44),
        y + up.y * (t * h * 0.68) + out.y * (d * 0.44),
        z + up.z * (t * h * 0.68) + out.z * (d * 0.44),
        rx + 0.28, ry, rz,
        w * 0.84, slatH, d * 0.58,
      );
    }
  };

  // Seed-selected Sensor / Point-Defense Turret helper (3 distinct architectures!)
  const turretVariant = seedInt(207, 3);
  const addSensorTurret = (x: number, y: number, z: number, scale = 1.0, flipY = false) => {
    const dirY = flipY ? -1 : 1;
    // Armored turret collar ring + rotating dome
    stamp(buckets.ceramic, dishBaseGeo, x, y + dirY * 0.05 * scale, z, flipY ? Math.PI : 0, 0, 0, 0.78 * scale, 0.9 * scale, 0.78 * scale);
    stamp(buckets.midArmor, turretDomeGeo, x, y + dirY * 0.1 * scale, z, flipY ? Math.PI : 0, 0, 0, scale, scale, scale);
    if (turretVariant === 0) {
      // Twin-barrel point-defense / pulse sensor turret
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, turretBarrelGeo, x + s * 0.1 * scale, y + dirY * 0.2 * scale, z - 0.34 * scale, 0, 0, 0, scale, scale, scale);
      }
      stamp(buckets.accent, bevelPlateGeo, x, y + dirY * 0.24 * scale, z + 0.08 * scale, 0, 0, 0, 0.26 * scale, 0.08 * scale, 0.24 * scale);
    } else if (turretVariant === 1) {
      // Optical sensor turret with central emitter lens & side cheek shields
      stamp(buckets.heatShield, bevelPlateGeo, x, y + dirY * 0.2 * scale, z - 0.16 * scale, 0, 0, 0, 0.22 * scale, 0.14 * scale, 0.22 * scale);
      stamp(buckets.bayStrip, bulbGeo, x, y + dirY * 0.2 * scale, z - 0.28 * scale, 0, 0, 0, 0.85 * scale, 0.85 * scale, 0.85 * scale);
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, bevelPlateGeo, x + s * 0.22 * scale, y + dirY * 0.18 * scale, z, 0, 0, 0, 0.06 * scale, 0.2 * scale, 0.3 * scale);
      }
    } else {
      // Heavy phased-array twin-dish scanner pedestal
      stamp(buckets.engineMetal, dishHubGeo, x, y + dirY * 0.22 * scale, z, flipY ? Math.PI : 0, 0, 0, 0.9 * scale, 1.1 * scale, 0.9 * scale);
      stamp(buckets.accent, bevelPlateGeo, x, y + dirY * 0.34 * scale, z, 0, 0, 0, 0.52 * scale, 0.07 * scale, 0.12 * scale);
      stamp(buckets.engineMetal, dishRimGeo, x, y + dirY * 0.28 * scale, z, 0, 0, 0, 0.82 * scale, 0.82 * scale, 0.82 * scale);
    }
  };

  // =========================================================================
  // 4. ANALYZE CARVED 24×24×24 VOLUME FOR EXACT HARDPOINTS
  // =========================================================================
  const rearFaces: Array<{ ix: number; iy: number; iz: number; score: number }> = [];
  const frontFaces: Array<{ ix: number; iy: number; iz: number }> = [];
  const sideFaces: Array<{ ix: number; iy: number; iz: number; side: -1 | 1 }> = [];
  const dorsalFaces: Array<{ ix: number; iy: number; iz: number }> = [];

  let maxRightX = 1.2;
  const wingtipPos = new THREE.Vector3(3.4, 0, 1.5);
  let bestNoseZ = 999;
  const nosePos = new THREE.Vector3(0, 0, -5.8);
  let maxRearZ = -999;
  let sternCenterY = 0;

  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (!isOcc(ix, iy, iz)) continue;
        const cx = cellCenterX(ix);
        const cy = cellCenterY(iy);
        const cz = cellCenterZ(iz);

        if (cx >= maxRightX && iz >= 5 && iz <= 20) {
          maxRightX = cx;
          wingtipPos.set(cx + DX * 0.45, cy, cz);
        }
        if ((ix === 11 || ix === 12) && cz < bestNoseZ) {
          bestNoseZ = cz;
          nosePos.set(0, cy, cz - DZ * 0.45);
        }
        if ((ix === 11 || ix === 12) && cz > maxRearZ) {
          maxRearZ = cz;
          sternCenterY = cy;
        }
        if (!isOcc(ix, iy, iz + 1)) {
          const distC = Math.hypot(ix - 11.5, iy - 11.5);
          const depthBonus = isOcc(ix, iy, iz - 1) && isOcc(ix, iy, iz - 2) ? 28 : 0;
          const seedBias = detHash(ix, iy, iz, uSeed + 5) * 6;
          rearFaces.push({ ix, iy, iz, score: iz * 12 + depthBonus - distC * 1.1 + seedBias });
        }
        if (!isOcc(ix, iy, iz - 1) && iz >= 2 && iz <= 13) frontFaces.push({ ix, iy, iz });
        if (!isOcc(ix + 1, iy, iz) && ix >= 13) sideFaces.push({ ix, iy, iz, side: 1 });
        if (!isOcc(ix - 1, iy, iz) && ix <= 10) sideFaces.push({ ix, iy, iz, side: -1 });
        if (!isOcc(ix, iy - 1, iz) && iz >= 5 && iz <= 20) dorsalFaces.push({ ix, iy, iz });
      }
    }
  }

  // =========================================================================
  // 5. 8-STYLE MULTI-LAYER COCKPIT MODULE
  // =========================================================================
  const cockpitPos = new THREE.Vector3(0, 1.0, -2.2);
  let cockpitFound = false;
  for (let iz = 3; iz < SHIP_GRID - 6 && !cockpitFound; iz++) {
    const iyL = topOccupiedIy(11, iz);
    const iyR = topOccupiedIy(12, iz);
    const iy = iyL >= 0 && iyR >= 0 ? Math.min(iyL, iyR) : Math.max(iyL, iyR);
    if (iy >= 0) {
      cockpitPos.set(0, cellCenterY(iy) + DY * 0.42, cellCenterZ(iz) + DZ * 1.4);
      cockpitFound = true;
    }
  }

  const cStyle = Math.max(0, Math.min(7, bp.cockpitStyle ?? 2));
  // [Intégré, Chasseur, Passerelle, Furtif, Double Pont, Observatoire, Blindé, Course]
  const cWidth = [0.98, 0.88, 1.18, 0.92, 1.24, 1.32, 1.08, 0.80][cStyle] ?? 1.0;
  const cHeight = [0.42, 0.46, 0.56, 0.32, 0.68, 0.64, 0.44, 0.36][cStyle] ?? 0.46;
  const cLen = [1.55, 2.08, 1.48, 1.78, 1.92, 1.65, 1.52, 2.35][cStyle] ?? 1.7;

  // Command deck surround collar + interior dark tub + twin seats + cyan holo-HUD
  stamp(buckets.midArmor, bevelPlateGeo, 0, cockpitPos.y - cHeight * 0.30, cockpitPos.z + cLen * 0.34, 0, 0, 0, cWidth * 1.42, cHeight * 0.66, cLen * 1.38);
  stamp(buckets.heatShield, bevelPlateGeo, 0, cockpitPos.y - 0.05, cockpitPos.z, 0, 0, 0, cWidth * 0.92, 0.22, cLen * 0.62);
  for (const s of [-1, 1]) {
    stamp(buckets.ceramic, bevelPlateGeo, s * cWidth * 0.22, cockpitPos.y + 0.06, cockpitPos.z + 0.14, 0.22, 0, 0, 0.2, 0.22, 0.11);
  }
  stamp(buckets.bayStrip, bevelPlateGeo, 0, cockpitPos.y + 0.03, cockpitPos.z - cLen * 0.24, -0.34, 0, 0, cWidth * 0.56, 0.036, 0.18);

  const canopyGeos: THREE.BufferGeometry[] = [];
  const canopySides = cStyle === 3 || cStyle === 6 ? 4 : cStyle === 5 ? 14 : cStyle === 2 || cStyle === 4 ? 6 : 8;
  const mainCanopyGeo = new THREE.CylinderGeometry(cWidth * 0.42, cWidth * 0.68, cLen, canopySides);
  mainCanopyGeo.rotateX(Math.PI / 2);
  if (canopySides === 6) mainCanopyGeo.rotateZ(Math.PI / 6);
  if (canopySides === 4) mainCanopyGeo.rotateZ(Math.PI / 4);
  mainCanopyGeo.scale(1.06, cHeight / (cWidth * 0.68), 1.0);
  canopyGeos.push(mainCanopyGeo);
  const canopyMesh = new THREE.Mesh(mainCanopyGeo, canopyMat);
  canopyMesh.position.set(0, cockpitPos.y + cHeight * 0.24, cockpitPos.z);
  canopyMesh.rotation.x = cStyle === 2 || cStyle === 4 ? 0.2 : 0.14;
  bodyRoot.add(canopyMesh);

  // Extra style-specific cockpit superstructures!
  if (cStyle === 4) {
    // Double Pont: elevated upper command bridge deck + 2nd canopy tier!
    stamp(buckets.primary, bevelPlateGeo, 0, cockpitPos.y + cHeight * 0.52, cockpitPos.z + 0.62, 0, 0, 0, cWidth * 0.96, 0.26, 1.35);
    const upperGlaze = new THREE.CylinderGeometry(cWidth * 0.28, cWidth * 0.44, 0.95, 6);
    upperGlaze.rotateX(Math.PI / 2);
    upperGlaze.rotateZ(Math.PI / 6);
    upperGlaze.scale(1.0, 0.42, 1.0);
    canopyGeos.push(upperGlaze);
    const upperMesh = new THREE.Mesh(upperGlaze, canopyMat);
    upperMesh.position.set(0, cockpitPos.y + cHeight * 0.72, cockpitPos.z + 0.36);
    upperMesh.rotation.x = 0.22;
    bodyRoot.add(upperMesh);
  } else if (cStyle === 6) {
    // Blindé: heavy armored blast cheek plates + top visor brow shield
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * cWidth * 0.54, cockpitPos.y + cHeight * 0.22, cockpitPos.z + 0.08, 0, s * 0.18, 0, 0.22, 0.32, cLen * 0.92);
    }
    stamp(buckets.midArmor, bevelPlateGeo, 0, cockpitPos.y + cHeight * 0.54, cockpitPos.z + 0.12, 0.12, 0, 0, cWidth * 1.1, 0.14, cLen * 0.75);
  }

  // Machined titanium mullions & armored brow bar
  for (const s of [-1, 1]) {
    stamp(buckets.engineMetal, bevelPlateGeo, s * cWidth * 0.42, cockpitPos.y + cHeight * 0.36, cockpitPos.z - 0.02, 0.16, s * 0.16, 0, 0.058, 0.052, cLen * 0.88);
    if (cStyle === 2 || cStyle === 4 || cStyle === 5) {
      stamp(buckets.ceramic, bevelPlateGeo, s * cWidth * 0.64, cockpitPos.y + 0.08, cockpitPos.z + cLen * 0.55, 0, 0, 0, 0.09, 0.10, 0.85);
    }
  }
  stamp(buckets.engineMetal, bevelPlateGeo, 0, cockpitPos.y + cHeight * 0.58, cockpitPos.z + cLen * 0.34, 0, 0, 0, cWidth * 1.04, 0.085, 0.16);

  // =========================================================================
  // 6. PROPULSION, NACELLES EXTERNES & SOUS-RÉACTEURS (thrusterDensity 0..15)
  // =========================================================================
  rearFaces.sort((a, b) => b.score - a.score);
  const maxMainEngines = isMobile
    ? Math.min(6, 2 + Math.floor(thrLvl * 0.3))
    : Math.min(8, 2 + Math.floor(thrLvl * 0.45));
  const mainEngineAnchors: Array<{ x: number; y: number; z: number; radius: number; outboard?: boolean }> = [];

  for (let i = 0; i < rearFaces.length && mainEngineAnchors.length < maxMainEngines; i++) {
    const f = rearFaces[i];
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (f.ix > 11) continue;
    if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz + 1)) continue;

    const cx = cellCenterX(f.ix);
    const cy = cellCenterY(f.iy);
    const cz = cellCenterZ(f.iz) + DZ * 0.22;
    const minSep = thrLvl >= 12 ? 0.96 : 1.15;
    if (mainEngineAnchors.some((a) => Math.hypot(a.x - cx, a.y - cy) < minSep && Math.abs(a.z - cz) < 1.5)) continue;

    const rScale = Math.abs(cx) < DX * 2.2 ? 1.06 : 0.90;
    if (Math.abs(cx) < DX * 0.9) {
      mainEngineAnchors.push({ x: 0, y: cy, z: cz, radius: rScale * 1.12 });
    } else {
      mainEngineAnchors.push({ x: cx, y: cy, z: cz, radius: rScale });
      mainEngineAnchors.push({ x: -cx, y: cy, z: cz, radius: rScale });
    }
  }
  if (mainEngineAnchors.length === 0) {
    mainEngineAnchors.push({ x: -1.35, y: sternCenterY, z: Math.max(2.4, maxRearZ), radius: 1.0 });
    mainEngineAnchors.push({ x: 1.35, y: sternCenterY, z: Math.max(2.4, maxRearZ), radius: 1.0 });
  }

  // ULTRA (>= 8 / ~53%): Outboard Wing-Mounted Auxiliary Booster Nacelles on armored pylons (Éole-X signature!)
  if (thrLvl >= 8) {
    const outX = Math.max(2.2, wingtipPos.x * seedRange(301, 0.72, 0.92));
    const outY = wingtipPos.y + seedRange(302, -0.22, 0.14);
    const outZ = wingtipPos.z + seedRange(303, 0.15, 0.75);
    const outR = thrLvl >= 13 ? 0.78 : 0.66;
    for (const s of [-1, 1]) {
      // Armored booster pod housing + pylon strut anchored into main wing (never floats!)
      stamp(buckets.midArmor, bevelPlateGeo, s * outX, outY, outZ - 0.55, 0, 0, 0, 0.68 * outR, 0.64 * outR, 2.3 * outR);
      stamp(buckets.ceramic, bevelPlateGeo, s * outX, outY, outZ - 1.55 * outR, 0, 0, 0, 0.72 * outR, 0.56 * outR, 0.42 * outR);
      stamp(buckets.accent, bevelPlateGeo, s * outX, outY + 0.36 * outR, outZ - 0.45, 0, 0, 0, 0.32 * outR, 0.08 * outR, 1.45 * outR);
      const pylonSpan = Math.max(0.95, Math.abs(outX - wingtipPos.x * 0.56) + 0.65);
      stamp(buckets.ceramic, bevelPlateGeo, s * (outX - pylonSpan * 0.46), outY, outZ - 0.35, 0, 0, 0, pylonSpan, 0.24, 1.25);
      mainEngineAnchors.push({ x: s * outX, y: outY, z: outZ + 0.45 * outR, radius: outR, outboard: true });
    }
  }

  // Plume shaders (exact Éole-X volumetric Mach shock diamonds + turn-banking bend)
  const plumeOuterMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: CUSTOM_PLUME_VERT,
      fragmentShader: CUSTOM_PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 }, uPower: { value: 0.4 }, uCruise: { value: 0 },
        uColor: { value: thrusterColor.clone() }, uIsCore: { value: 0.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
      },
    }),
  );
  const plumeCoreMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: CUSTOM_PLUME_VERT,
      fragmentShader: CUSTOM_PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 }, uPower: { value: 0.4 }, uCruise: { value: 0 },
        uColor: { value: thrusterColor.clone() }, uIsCore: { value: 1.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
      },
    }),
  );

  const plumeCoreGeo = new THREE.CylinderGeometry(0.04, 0.21, 1.0, 12, 5, true);
  plumeCoreGeo.rotateX(Math.PI / 2);
  plumeCoreGeo.translate(0, 0, 0.5);
  const plumeOuterGeo = new THREE.CylinderGeometry(0.08, 0.31, 1.0, 14, 5, true);
  plumeOuterGeo.rotateX(Math.PI / 2);
  plumeOuterGeo.translate(0, 0, 0.5);

  const plumeGroups: THREE.Group[] = [];
  const clampCount = nacelleVariant === 2 ? 4 : 3;

  for (const eng of mainEngineAnchors) {
    const r = eng.radius;
    stamp(buckets.engineMetal, mainNacelleGeo, eng.x, eng.y, eng.z - 0.48 * r, 0, 0, 0, r, r, r);
    stamp(buckets.ceramic, mainNozzleRingGeo, eng.x, eng.y, eng.z + 1.02 * r, 0, 0, 0, r, r, r);
    stamp(buckets.heatShield, mainNozzleInnerGeo, eng.x, eng.y, eng.z + 0.92 * r, 0, 0, 0, r, r, r);
    stamp(buckets.thermalRing, mainThermalRingGeo, eng.x, eng.y, eng.z + 1.05 * r, 0, 0, 0, r, r, r);
    stamp(buckets.auxGlow, mainCoreDiscGeo, eng.x, eng.y, eng.z + 0.88 * r, 0, 0, 0, r, r, 1);

    // Armored clamp brackets (and squared shroud paddles for variant 1)
    for (let k = 0; k < clampCount; k++) {
      const a = (k / clampCount) * Math.PI * 2 + Math.PI * 0.5;
      stamp(
        buckets.accent,
        bevelPlateGeo,
        eng.x + Math.cos(a) * 0.46 * r,
        eng.y + Math.sin(a) * 0.46 * r,
        eng.z + 0.48 * r,
        0, 0, a,
        0.10 * r, 0.16 * r, 0.62 * r,
      );
    }
    if (nacelleVariant === 1) {
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, eng.x, eng.y + s * 0.48 * r, eng.z + 0.88 * r, s * -0.14, 0, 0, 0.58 * r, 0.08 * r, 0.52 * r);
      }
    }

    const pg = new THREE.Group();
    pg.position.set(eng.x, eng.y, eng.z + 1.02 * r);
    const outer = new THREE.Mesh(plumeOuterGeo, plumeOuterMat);
    outer.scale.set(r * 1.12, r * 1.12, 3.6 * r);
    const core = new THREE.Mesh(plumeCoreGeo, plumeCoreMat);
    core.scale.set(r * 0.85, r * 0.85, 2.5 * r);
    pg.add(outer, core);
    bodyRoot.add(pg);
    plumeGroups.push(pg);
  }

  // Secondary rear sub-thrusters (scales cleanly up to 14 pairs at Ultra!)
  const rearSubMax = Math.floor(thrLvl * (isMobile ? 0.65 : 1.1));
  let placedRearSubs = 0;
  for (let i = 0; i < rearFaces.length && placedRearSubs < rearSubMax; i++) {
    const f = rearFaces[i];
    if (f.ix > 10) continue;
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz + 1)) continue;
    const cx = cellCenterX(f.ix);
    const cy = cellCenterY(f.iy);
    const cz = cellCenterZ(f.iz) + DZ * 0.25;
    if (mainEngineAnchors.some((a) => Math.hypot(a.x - cx, a.y - cy) < 0.66)) continue;
    const thresh = 0.72 - (thrLvl / DETAIL_MAX) * 0.44;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 13) < thresh) continue;

    addSubThruster(cx, cy, cz, 0.125, 0.34, 0, 0, 0);
    addSubThruster(-cx, cy, cz, 0.125, 0.34, 0, 0, 0);
    placedRearSubs += 2;
  }

  // Lateral RCS maneuvering pods (dense multi-axis RCS banks at Ultra!)
  const latMax = Math.floor(thrLvl * (isMobile ? 0.55 : 0.95));
  let placedLat = 0;
  for (let i = 0; i < sideFaces.length && placedLat < latMax; i++) {
    const f = sideFaces[i];
    if (f.side !== 1) continue;
    const thresh = 0.86 - (thrLvl / DETAIL_MAX) * 0.42;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 29) < thresh) continue;
    const x = cellCenterX(f.ix) + DX * 0.36;
    const y = cellCenterY(f.iy);
    const z = cellCenterZ(f.iz);
    addSubThruster(x, y, z, 0.085, 0.22, 0, Math.PI * 0.5, 0);
    addSubThruster(-x, y, z, 0.085, 0.22, 0, -Math.PI * 0.5, 0);
    placedLat += 2;
  }

  // Forward retro-braking thrusters
  const frontMax = thrLvl >= 3 ? Math.floor(thrLvl * 0.65) : 0;
  let placedFront = 0;
  for (let i = 0; i < frontFaces.length && placedFront < frontMax; i++) {
    const f = frontFaces[i];
    if (f.ix > 10) continue;
    const thresh = 0.82 - (thrLvl / DETAIL_MAX) * 0.42;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 41) < thresh) continue;
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz - 1)) continue;
    const x = cellCenterX(f.ix);
    const y = cellCenterY(f.iy);
    const z = cellCenterZ(f.iz) - DZ * 0.32;
    addSubThruster(x, y, z, 0.095, 0.24, 0, Math.PI, 0);
    addSubThruster(-x, y, z, 0.095, 0.24, 0, Math.PI, 0);
    placedFront += 2;
  }

  // =========================================================================
  // 7. BLINDAGE, TRANCHÉES DE TUYAUX & RÉSERVOIRS CRYO (armorGreebles 0..15)
  // =========================================================================
  const spineZ = cockpitPos.z + seedRange(401, 2.05, 2.65);
  const spineIz = Math.max(6, Math.min(SHIP_GRID - 4, Math.round(spineZ / DZ + (SHIP_GRID - 1) * 0.5)));
  const spineTopIy = topOccupiedIy(11, spineIz);
  const spineY = spineTopIy >= 0 ? cellCenterY(spineTopIy) + DY * 0.36 : cockpitPos.y + 0.1;

  if (armLvl >= 1) {
    // Stepped dorsal reactor hump + dark rear cap + accent livery rails
    stamp(buckets.midArmor, bevelPlateGeo, 0, spineY + 0.08, spineZ, 0, 0, 0, 0.94, 0.18, 1.55);
    stamp(buckets.ceramic, bevelPlateGeo, 0, spineY + 0.20, spineZ + 0.12, 0, 0, 0, 0.66, 0.10, 0.98);
    for (const s of [-1, 1]) {
      stamp(buckets.accent, bevelPlateGeo, s * 0.56, spineY + 0.06, spineZ - 0.15, 0, 0, 0, 0.11, 0.06, 1.48);
    }
  }

  // Raised beveled dorsal wing armor deck plates (scales from 2 pairs to 10 pairs at Ultra!)
  if (armLvl >= 2) {
    let platePairs = 0;
    const maxPlatePairs = Math.min(isMobile ? 7 : 10, 1 + Math.floor(armLvl * 0.65));
    const stepZ = armLvl >= 11 ? 2 : 3;
    const stepX = armLvl >= 11 ? 2 : 3;
    for (let iz = 6; iz <= 19 && platePairs < maxPlatePairs; iz += stepZ) {
      for (let ix = 13; ix <= 21 && platePairs < maxPlatePairs; ix += stepX) {
        const ty = topOccupiedIy(ix, iz);
        if (ty < 0 || topOccupiedIy(ix - 1, iz) !== ty) continue;
        if (detHash(ix, ty, iz, uSeed + 411) < 0.32) continue;
        const px = cellCenterX(ix);
        const py = cellCenterY(ty) + DY * 0.44;
        const pz = cellCenterZ(iz);
        const pw = seedRange(420 + platePairs, 0.72, 1.08);
        const pd = seedRange(440 + platePairs, 0.68, 1.04);
        for (const s of [-1, 1]) {
          stamp(buckets.midArmor, bevelPlateGeo, s * px, py, pz, 0, 0, 0, pw, 0.09, pd);
          if (platePairs % 2 === 0) {
            stamp(buckets.accent, bevelPlateGeo, s * px, py + 0.055, pz - pd * 0.25, 0, 0, 0, pw * 0.84, 0.045, 0.14);
          } else {
            stamp(buckets.ceramic, bevelPlateGeo, s * px, py + 0.05, pz + pd * 0.15, 0, 0, 0, pw * 0.62, 0.05, pd * 0.45);
          }
        }
        platePairs += 1;
      }
    }
  }

  if (armLvl >= 5) {
    // Exposed dorsal brushed-titanium coolant pipes + clamps flanking spine
    const pipeX = seedRange(451, 0.52, 0.68);
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, conduitPipeGeo, s * pipeX, spineY + 0.10, spineZ + 0.45, 0, 0, 0, 1.15, 1.15, 2.35);
      for (const czOff of [-0.65, 0.25, 1.15]) {
        stamp(buckets.heatShield, pipeClampGeo, s * pipeX, spineY + 0.10, spineZ + 0.45 + czOff);
      }
    }
    // Ventral precision docking collar + armored keel skids
    const midBotIy = bottomOccupiedIy(11, 12);
    if (midBotIy >= 0) {
      const bellyY = cellCenterY(midBotIy) - DY * 0.42;
      stamp(buckets.engineMetal, dockRingGeo, 0, bellyY, 0.4);
      stamp(buckets.heatShield, dockSealGeo, 0, bellyY - 0.05, 0.4);
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, s * 0.62, bellyY + 0.04, 1.1, 0, 0, 0, 0.16, 0.12, 2.45);
      }
    }
  }

  // ULTRA (>= 8): Éole-X Exposed Rear Trailing-Edge Conduit Trenches + Stern Cryogenic Tanks!
  if (armLvl >= 8) {
    const trenchSpan = Math.min(2.2, Math.max(1.1, wingtipPos.x * 0.56));
    const trenchX = Math.max(1.25, wingtipPos.x * 0.46);
    const trenchZ = Math.min(maxRearZ - 0.25, wingtipPos.z + 0.85);
    const trenchY = wingtipPos.y + 0.04;
    const trenchYaw = seedRange(461, 0.14, 0.28);

    for (const s of [-1, 1]) {
      // Recessed dark cap spar backing
      stamp(buckets.ceramic, bevelPlateGeo, s * trenchX, trenchY, trenchZ, 0, s * -trenchYaw, 0, trenchSpan, 0.34, 0.15);
      // Twin horizontal exposed brushed-titanium coolant/power pipes spanning wing trench!
      for (const pyOff of [-0.095, 0.095]) {
        stamp(
          buckets.engineMetal,
          conduitPipeGeo,
          s * trenchX,
          trenchY + pyOff,
          trenchZ + 0.12,
          0,
          Math.PI * 0.5 - s * trenchYaw,
          0,
          1.15, 1.15, trenchSpan * 0.94,
        );
      }
      // 4 crisp vertical bulkhead gusset ribs dividing the trench
      for (const rxFrac of [-0.36, -0.12, 0.12, 0.36]) {
        const rx = s * (trenchX + rxFrac * trenchSpan);
        stamp(
          Math.abs(rxFrac) > 0.25 ? buckets.midArmor : buckets.heatShield,
          bevelPlateGeo,
          rx,
          trenchY,
          trenchZ + 0.08,
          0, s * -trenchYaw, 0,
          0.085, 0.42, 0.24,
        );
      }
      // Power junction box + accent clamp + cyan telemetry pip
      stamp(buckets.midArmor, bevelPlateGeo, s * (trenchX - 0.22), trenchY + 0.02, trenchZ + 0.14, 0, s * -trenchYaw, 0, 0.34, 0.22, 0.20);
      stamp(buckets.accent, pipeClampGeo, s * (trenchX + 0.32), trenchY + 0.095, trenchZ + 0.13);
      if (lightLvl >= 6) {
        stamp(buckets.bayStrip, ledPipGeo, s * (trenchX - 0.22), trenchY + 0.06, trenchZ + 0.26);
      }
    }

    // Twin vertical cryogenic fuel tanks tucked neatly at stern cheeks (straight from Éole-X!)
    const tankZ = Math.max(spineZ + 1.2, maxRearZ - 0.45);
    const tankOrient = seedInt(470, 2); // 0 = vertical stern tanks, 1 = angled shoulder cryo pods
    for (const s of [-1, 1]) {
      const tx = s * 0.90;
      const ty = sternCenterY + 0.22;
      const rx = tankOrient === 1 ? 0.35 : 0;
      stamp(buckets.engineMetal, tankCylGeo, tx, ty, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
      stamp(buckets.ceramic, tankCapGeo, tx, ty + 0.24, tankZ, 0, 0, 0, 1.08, 1.08, 1.08);
      stamp(buckets.ceramic, tankCapGeo, tx, ty - 0.24, tankZ, 0, 0, 0, 1.08, 1.08, 1.08);
      stamp(buckets.accent, tankBandGeo, tx, ty + 0.11, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
      stamp(buckets.heatShield, tankBandGeo, tx, ty - 0.11, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
      stamp(buckets.ceramic, bevelPlateGeo, s * 0.72, ty, tankZ - 0.24, 0, 0, 0, 0.26, 0.58, 0.72);
    }
  }

  // ULTRA (>= 11): Leading-edge thermal spars, diagonal truss struts, structural cuffs & extra flank cryo tanks!
  if (armLvl >= 11) {
    for (const s of [-1, 1]) {
      // Heavy leading-edge thermal armor spar
      stamp(buckets.ceramic, bevelPlateGeo, s * (wingtipPos.x * 0.54), wingtipPos.y + 0.16, wingtipPos.z - 1.15, 0, s * -0.34, s * -0.14, Math.min(2.1, wingtipPos.x * 0.62), 0.20, 0.24);
      // Structural gunmetal root cuffs joining fuselage <-> wing
      stamp(buckets.ceramic, bevelPlateGeo, s * 0.92, spineY - 0.28, spineZ + 0.15, 0, 0, 0, 0.28, 0.52, 1.65);
      // Diagonal undercarriage structural truss strut
      stamp(buckets.engineMetal, conduitPipeGeo, s * (wingtipPos.x * 0.44), wingtipPos.y - 0.34, wingtipPos.z + 0.2, 0, s * -0.22, s * -1.26, 1.5, 1.5, 1.45);
      // Secondary horizontal flank cryogenic tank pod
      const fx = s * Math.min(wingtipPos.x * 0.62, 2.35);
      const fy = wingtipPos.y + 0.28;
      const fz = wingtipPos.z - 0.15;
      stamp(buckets.engineMetal, tankCylGeo, fx, fy, fz, Math.PI * 0.5, 0, 0, 0.95, 1.45, 0.95);
      stamp(buckets.accent, tankBandGeo, fx, fy, fz - 0.18, 0, 0, 0, 0.98, 0.98, 0.98);
      stamp(buckets.heatShield, tankBandGeo, fx, fy, fz + 0.18, 0, 0, 0, 0.98, 0.98, 0.98);
    }
  }

  // ULTRA (>= 14): Armored stern bulkhead frame, bolted service flanges & overhead conduit bridge!
  if (armLvl >= 14) {
    stamp(buckets.ceramic, bevelPlateGeo, 0, sternCenterY + 0.12, maxRearZ + 0.04, 0, 0, 0, 1.42, 0.64, 0.34);
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, boltFlangeGeo, s * 0.56, spineY + 0.16, spineZ + 1.05, Math.PI * 0.5, 0, 0, 0.72, 0.72, 0.72);
      stamp(buckets.midArmor, bevelPlateGeo, s * 1.15, spineY + 0.05, spineZ + 0.85, 0, 0, 0, 0.38, 0.26, 0.44);
      // Ventral umbilical hose connecting stern keel to engine bay
      stamp(buckets.engineMetal, conduitPipeGeo, s * 0.62, sternCenterY - 0.18, maxRearZ - 0.35, 0.35, 0, s * -0.45, 1.05, 1.05, 0.78);
    }
  }

  // =========================================================================
  // 8. BRANCHES D'AILES, DÉRIVES V, FOURCHES X & CANARDS (finStyle 0..15)
  // =========================================================================
  const finSweepBias = seedRange(501, 0.82, 1.24);
  const vWingCant = seedRange(502, 0.48, 0.74);

  if (finLvl >= 1) {
    // Swept wingtip vertical winglets + dark root cuffs + accent sensor caps
    const wingletR = trackProto(createSweptFinGeo(1.02 * finSweepBias, 1.32, 0.62, 0.42, 0.11, 1));
    const wingletL = trackProto(createSweptFinGeo(1.02 * finSweepBias, 1.32, 0.62, 0.42, 0.11, -1));
    stamp(buckets.primary, wingletR, wingtipPos.x - 0.12, wingtipPos.y, wingtipPos.z, 0, 0, 0.96);
    stamp(buckets.primary, wingletL, -wingtipPos.x + 0.12, wingtipPos.y, wingtipPos.z, 0, 0, -0.96);
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * (wingtipPos.x - 0.04), wingtipPos.y, wingtipPos.z + 0.12, 0, 0, 0, 0.24, 0.24, 1.32);
      stamp(buckets.accent, bevelPlateGeo, s * (wingtipPos.x + 0.42), wingtipPos.y + 0.52, wingtipPos.z + 0.34, 0, 0, s * 0.96, 0.16, 0.16, 0.85);
    }
  }

  if (finLvl >= 4) {
    // Éole-X Twin Bold Dorsal Angled V-Wings / Radiator Sails!
    const vSpan = 1.48 * seedRange(505, 0.92, 1.18);
    const vWingR = trackProto(createSweptFinGeo(vSpan, 1.45, 0.86, 0.52 * finSweepBias, 0.11, 1));
    const vWingL = trackProto(createSweptFinGeo(vSpan, 1.45, 0.86, 0.52 * finSweepBias, 0.11, -1));
    const vZ = Math.min(maxRearZ - 0.62, spineZ + 0.72);
    const vX = Math.min(maxRightX * 0.48, 0.82);
    stamp(buckets.primary, vWingR, vX, spineY + 0.08, vZ, 0, 0, vWingCant);
    stamp(buckets.primary, vWingL, -vX, spineY + 0.08, vZ, 0, 0, -vWingCant);

    for (const s of [-1, 1]) {
      const cosC = Math.cos(vWingCant);
      const sinC = Math.sin(vWingCant);
      stamp(buckets.ceramic, bevelPlateGeo, s * vX, spineY + 0.08, vZ + 0.12, 0, 0, s * vWingCant, 0.26, 0.22, 1.24);
      stamp(buckets.midArmor, bevelPlateGeo, s * (vX + cosC * vSpan * 0.48), spineY + 0.08 + sinC * vSpan * 0.48, vZ + 0.32, 0, s * -0.22, s * vWingCant, 0.72, 0.18, 0.48);
      stamp(buckets.ceramic, bevelPlateGeo, s * (vX + cosC * vSpan), spineY + 0.08 + sinC * vSpan, vZ + 0.54, 0, 0, s * vWingCant, 0.18, 0.18, 0.98);
      stamp(buckets.accent, bevelPlateGeo, s * (vX + cosC * vSpan), spineY + 0.18 + sinC * vSpan, vZ + 0.54, 0, 0, s * vWingCant, 0.14, 0.06, 0.70);
      if (lightLvl >= 8) {
        stamp(s === -1 ? buckets.navPort : buckets.navStbd, ledPipGeo, s * (vX + cosC * vSpan), spineY + 0.08 + sinC * vSpan, vZ + 1.06);
      }
    }
  }

  if (finLvl >= 7) {
    // Forward swept prow canards + shoulder ear finlets
    const canardR = trackProto(createSweptFinGeo(1.08 * finSweepBias, 0.86, 0.38, 0.36, 0.08, 1));
    const canardL = trackProto(createSweptFinGeo(1.08 * finSweepBias, 0.86, 0.38, 0.36, 0.08, -1));
    const canardZ = nosePos.z + 2.15;
    const canardIz = Math.max(2, Math.min(SHIP_GRID - 2, Math.round(canardZ / DZ + (SHIP_GRID - 1) * 0.5)));
    let canardX = 0.68;
    for (let ix = SHIP_GRID - 1; ix >= 12; ix--) {
      if (topOccupiedIy(ix, canardIz) >= 0) {
        canardX = Math.max(0.55, cellCenterX(ix) - 0.1);
        break;
      }
    }
    stamp(buckets.midArmor, canardR, canardX, nosePos.y + 0.04, canardZ, 0, 0, -0.14);
    stamp(buckets.midArmor, canardL, -canardX, nosePos.y + 0.04, canardZ, 0, 0, 0.14);
    for (const s of [-1, 1]) {
      stamp(buckets.midArmor, bevelPlateGeo, s * 0.92, cockpitPos.y + 0.12, cockpitPos.z + 0.72, 0.18, s * -0.25, s * -0.56, 0.07, 0.28, 0.54);
    }
  }

  // ULTRA (>= 10): Outer Main-Wing Extension Branches with Tip Sensor Pods (Éole-X multi-branch span!)
  if (finLvl >= 10) {
    const extSpan = seedRange(510, 1.35, 1.95);
    const extDihedral = seedRange(511, -0.16, 0.18);
    const extWingR = trackProto(createSweptFinGeo(extSpan, 1.55, 0.72, 0.68 * finSweepBias, 0.15, 1));
    const extWingL = trackProto(createSweptFinGeo(extSpan, 1.55, 0.72, 0.68 * finSweepBias, 0.15, -1));
    stamp(buckets.primary, extWingR, wingtipPos.x - 0.22, wingtipPos.y - 0.04, wingtipPos.z - 0.12, 0, 0, extDihedral);
    stamp(buckets.primary, extWingL, -wingtipPos.x + 0.22, wingtipPos.y - 0.04, wingtipPos.z - 0.12, 0, 0, -extDihedral);

    const tipX = wingtipPos.x - 0.22 + Math.cos(extDihedral) * extSpan;
    const tipY = wingtipPos.y - 0.04 + Math.sin(extDihedral) * extSpan;
    const tipZ = wingtipPos.z + 0.56 * finSweepBias;
    for (const s of [-1, 1]) {
      // Tip sensor pod + accent livery collar + leading edge spar
      stamp(buckets.ceramic, bevelPlateGeo, s * tipX, tipY, tipZ, 0, 0, 0, 0.24, 0.24, 1.38);
      stamp(buckets.accent, bevelPlateGeo, s * tipX, tipY + 0.14, tipZ, 0, 0, 0, 0.20, 0.07, 0.95);
      stamp(buckets.midArmor, bevelPlateGeo, s * (wingtipPos.x + extSpan * 0.45), tipY + 0.08, tipZ - 0.15, 0, s * -0.25, s * extDihedral, extSpan * 0.52, 0.19, 0.55);
      if (lightLvl >= 6) {
        stamp(s === -1 ? buckets.navPort : buckets.navStbd, bulbGeo, s * (tipX + 0.14), tipY, tipZ - 0.58);
      }
    }
  }

  // ULTRA (>= 13): Éole-X Lower Ventral X-Fork Stabilizer Blades + Mid-Wing Vertical Fences!
  if (finLvl >= 13) {
    const forkR = trackProto(createSweptFinGeo(1.28, 1.25, 0.58, 0.55, 0.10, 1));
    const forkL = trackProto(createSweptFinGeo(1.28, 1.25, 0.58, 0.55, 0.10, -1));
    const forkAngle = -seedRange(515, 0.56, 0.82);
    const keelY = sternCenterY - 0.34;
    stamp(buckets.ceramic, forkR, 0.64, keelY, maxRearZ - 1.15, 0, 0, forkAngle);
    stamp(buckets.ceramic, forkL, -0.64, keelY, maxRearZ - 1.15, 0, 0, -forkAngle);

    // Mid-wing vertical boundary-layer aerodynamic fences
    const fenceX = Math.max(1.4, wingtipPos.x * 0.62);
    const fenceR = trackProto(createSweptFinGeo(0.68, 1.35, 0.62, 0.34, 0.08, 1));
    const fenceL = trackProto(createSweptFinGeo(0.68, 1.35, 0.62, 0.34, 0.08, -1));
    stamp(buckets.midArmor, fenceR, fenceX, wingtipPos.y + 0.12, wingtipPos.z + 0.08, 0, 0, 1.45);
    stamp(buckets.midArmor, fenceL, -fenceX, wingtipPos.y + 0.12, wingtipPos.z + 0.08, 0, 0, -1.45);
  }

  // =========================================================================
  // 9. TOURELLES, RADAR & ANTENNES (antennaStyle 0..15)
  // =========================================================================
  const asymWhipSide = seedFloat(601) > 0.5 ? -1 : 1;

  if (antLvl >= 1) {
    // Forward machined pitot nose probe seated inside prow
    stamp(buckets.engineMetal, pitotGeo, 0, nosePos.y, nosePos.z - 0.45);
    stamp(buckets.ceramic, bevelPlateGeo, 0, nosePos.y, nosePos.z + 0.25, 0, 0, 0, 0.18, 0.16, 0.32);
  }

  if (antLvl >= 4) {
    // Éole-X dorsal circular radar turret drum sitting cleanly atop fuselage spine
    const dishZ = cockpitPos.z + 1.42;
    const dishIz = Math.max(4, Math.min(SHIP_GRID - 4, Math.round(dishZ / DZ + (SHIP_GRID - 1) * 0.5)));
    const dishIy = topOccupiedIy(11, dishIz);
    const dishY = (dishIy >= 0 ? cellCenterY(dishIy) + DY * 0.46 : spineY + 0.16) + 0.06;
    stamp(buckets.ceramic, dishBaseGeo, 0, dishY, dishZ);
    stamp(buckets.engineMetal, dishHubGeo, 0, dishY + 0.11, dishZ);
    stamp(buckets.engineMetal, dishRimGeo, 0, dishY + 0.06, dishZ);

    // Swept dorsal comms mast with T-bar crossbar
    const mx = -asymWhipSide * 0.36;
    const my = spineY + 0.26;
    const mz = spineZ + 0.18;
    stamp(buckets.ceramic, bevelPlateGeo, mx, my, mz, 0, 0, 0, 0.16, 0.10, 0.26);
    stamp(buckets.engineMetal, mastWhipGeo, mx, my + 0.32, mz + 0.1, 0.28, 0, 0, 1.0, 0.65, 1.0);
    stamp(buckets.accent, bevelPlateGeo, mx, my + 0.58, mz + 0.20, 0, 0, 0, 0.36, 0.04, 0.06);
  }

  if (antLvl >= 7) {
    // Asymmetric long swept aft whip antenna with glowing cyan sensor bead + blade antennas
    stamp(buckets.engineMetal, mastWhipGeo, asymWhipSide * 0.62, spineY + 0.56, spineZ + 0.55, 0.32, 0, -asymWhipSide * 0.14, 0.9, 1.24, 0.9);
    stamp(buckets.bayStrip, bulbGeo, asymWhipSide * 0.71, spineY + 1.15, spineZ + 0.76, 0, 0, 0, 0.55, 0.55, 0.55);
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, bladeAntGeo, s * 0.48, spineY + 0.24, cockpitPos.z + 1.42, 0.2, 0, 0);
    }
  }

  // ULTRA (>= 9): Twin Dorsal Wing-Shoulder Sensor/Point-Defense Turrets (seed-selected variant!)
  if (antLvl >= 9) {
    const tIz = Math.max(7, Math.min(18, Math.round(seedRange(610, 9, 15))));
    const tIx = Math.max(14, Math.min(19, Math.round(seedRange(611, 14, 17))));
    const tIy = topOccupiedIy(tIx, tIz);
    const tx = tIy >= 0 ? cellCenterX(tIx) : Math.min(wingtipPos.x * 0.55, 1.85);
    const ty = tIy >= 0 ? cellCenterY(tIy) + DY * 0.46 : spineY - 0.12;
    const tz = tIy >= 0 ? cellCenterZ(tIz) : spineZ;
    addSensorTurret(tx, ty, tz, 0.92, false);
    addSensorTurret(-tx, ty, tz, 0.92, false);
  }

  // ULTRA (>= 12): Ventral Belly Defense/Scanner Turret + Twin Forward Sensor Whiskers + Ventral Whip!
  if (antLvl >= 12) {
    const bellyIz = 11;
    const botIy = bottomOccupiedIy(11, bellyIz);
    if (botIy >= 0) {
      addSensorTurret(0, cellCenterY(botIy) - DY * 0.46, cellCenterZ(bellyIz), 1.0, true);
    }
    // Ventral trailing comms whip
    stamp(buckets.engineMetal, mastWhipGeo, 0, sternCenterY - 0.55, maxRearZ - 0.65, -0.58, 0, 0, 0.85, 0.68, 0.85);
    // Forward flanking prow whisker probes
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, pitotGeo, s * 0.46, nosePos.y - 0.04, nosePos.z + 0.45, 0, 0, 0, 0.65, 0.65, 0.68);
    }
  }

  // ULTRA (>= 14): Aft Dorsal Heavy Sensor Turret on rear spine!
  if (antLvl >= 14) {
    addSensorTurret(0, spineY + 0.24, spineZ + 0.95, 1.06, false);
  }

  // =========================================================================
  // 10. VENTS, OUÏES & RADIATEURS (ventStyle 0..15)
  // =========================================================================
  if (ventLvl >= 1) {
    for (const s of [-1, 1]) {
      addLouverVent(s * 0.54, spineY + 0.11, spineZ - 0.65, 0.36, 0.15, 0.14, 3, -0.35, 0, 0);
    }
  }
  if (ventLvl >= 4) {
    // Stern horizontal radiator grill with central dark spine
    addLouverVent(0, sternCenterY + 0.12, maxRearZ + 0.18, 1.08, 0.38, 0.14, 5, 0, 0, 0);
    stamp(buckets.ceramic, bevelPlateGeo, 0, sternCenterY + 0.12, maxRearZ + 0.25, 0, 0, 0, 0.08, 0.40, 0.14);
  }
  if (ventLvl >= 6) {
    // Lateral flank gill vents
    const sideVentMax = Math.min(8, Math.floor(ventLvl * 0.55));
    let sideVents = 0;
    for (let i = 0; i < sideFaces.length && sideVents < sideVentMax; i++) {
      const f = sideFaces[i];
      if (f.side !== 1 || f.iz < 7 || f.iz > 19) continue;
      if (detHash(f.ix, f.iy, f.iz, uSeed + 61) < 0.84 - (ventLvl / DETAIL_MAX) * 0.3) continue;
      const x = cellCenterX(f.ix) + DX * 0.38;
      const y = cellCenterY(f.iy);
      const z = cellCenterZ(f.iz);
      addLouverVent(x, y, z, 0.50, 0.26, 0.10, 3, 0, Math.PI * 0.5, 0);
      addLouverVent(-x, y, z, 0.50, 0.26, 0.10, 3, 0, -Math.PI * 0.5, 0);
      sideVents += 2;
    }
  }
  // ULTRA (>= 9): Dorsal Wing Radiator Louver Banks + Heavy Titanium Heat-Sink Cooling Fins!
  if (ventLvl >= 9) {
    const topVentMax = Math.min(8, Math.floor((ventLvl - 6) * 0.9));
    let topVents = 0;
    for (let i = 0; i < dorsalFaces.length && topVents < topVentMax; i++) {
      const f = dorsalFaces[i];
      if (f.ix < 13 || f.iz < 9 || f.iz > 19) continue;
      if (detHash(f.ix, f.iy, f.iz, uSeed + 73) < 0.85 - (ventLvl / DETAIL_MAX) * 0.22) continue;
      const x = cellCenterX(f.ix);
      const y = cellCenterY(f.iy) + DY * 0.44;
      const z = cellCenterZ(f.iz);
      addLouverVent(x, y, z, 0.44, 0.54, 0.12, 4, -Math.PI * 0.5, 0, 0);
      addLouverVent(-x, y, z, 0.44, 0.54, 0.12, 4, -Math.PI * 0.5, 0, 0);
      topVents += 2;
    }
  }
  if (ventLvl >= 12) {
    // Heavy stacked titanium heat-sink fin array flanking reactor spine!
    for (const s of [-1, 1]) {
      for (let k = 0; k < 5; k++) {
        stamp(
          buckets.engineMetal,
          bevelPlateGeo,
          s * (0.76 + k * 0.08),
          spineY + 0.08,
          spineZ + 0.55,
          0, 0, s * -0.18,
          0.035, 0.26, 1.12,
        );
      }
    }
  }

  // =========================================================================
  // 11. ÉCLAIRAGES, FEUX DE POUPE & BALISES (hullLights 0..15)
  // =========================================================================
  let strobeSpriteMat: THREE.SpriteMaterial | null = null;
  if (lightLvl >= 1) {
    stamp(buckets.navPort, bulbGeo, -wingtipPos.x - 0.08, wingtipPos.y + 0.05, wingtipPos.z - 0.12);
    stamp(buckets.navStbd, bulbGeo, wingtipPos.x + 0.08, wingtipPos.y + 0.05, wingtipPos.z - 0.12);
    stamp(buckets.navWhite, bevelPlateGeo, 0, spineY + 0.27, spineZ + 0.22, 0, 0, 0, 0.16, 0.065, 0.22);

    strobeSpriteMat = trackMat(
      new THREE.SpriteMaterial({
        map: nozzleGlowTexture ?? plumeTexture,
        color: new THREE.Color(1.4, 1.75, 2.2),
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    const strobeSprite = new THREE.Sprite(strobeSpriteMat);
    strobeSprite.position.set(0, spineY + 0.34, spineZ + 0.22);
    strobeSprite.scale.setScalar(0.56);
    bodyRoot.add(strobeSprite);
  }
  if (lightLvl >= 5) {
    // Twin recessed aft marker light bars with machined bezels
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, bevelPlateGeo, s * 0.48, sternCenterY + 0.38, maxRearZ + 0.18, 0, 0, 0, 0.34, 0.095, 0.08);
      stamp(buckets.tailBar, bevelPlateGeo, s * 0.48, sternCenterY + 0.38, maxRearZ + 0.23, 0, 0, 0, 0.25, 0.052, 0.06);
    }
    stamp(buckets.bayStrip, bevelPlateGeo, 0, sternCenterY + 0.38, maxRearZ + 0.21, 0, 0, 0, 0.32, 0.042, 0.06);
  }
  if (lightLvl >= 9) {
    // Dorsal & stern telemetry pips + forward docking bay strip
    for (const s of [-1, 1]) {
      stamp(buckets.bayStrip, ledPipGeo, s * 0.34, spineY + 0.14, spineZ + 0.82);
      stamp(buckets.tailBar, ledPipGeo, s * 0.52, sternCenterY - 0.18, maxRearZ + 0.22);
    }
    stamp(buckets.bayStrip, bevelPlateGeo, 0, sternCenterY - 0.28, maxRearZ + 0.16, 0, 0, 0, 0.84, 0.052, 0.06);
  }
  if (lightLvl >= 13) {
    // Twin forward prow floodlight lenses + flank formation strips
    for (const s of [-1, 1]) {
      stamp(buckets.navWhite, bulbGeo, s * 0.58, nosePos.y + 0.06, nosePos.z + 1.15, 0, 0, 0, 0.85, 0.85, 0.85);
      stamp(buckets.bayStrip, bevelPlateGeo, s * (wingtipPos.x * 0.52), wingtipPos.y + 0.24, wingtipPos.z - 0.65, 0, 0, 0, 0.42, 0.036, 0.08);
    }
  }

  // =========================================================================
  // 11B. STRUCTURAL ARMOR RIBS & SCALED PHYSICAL BLASTER CANNON PODS (2..8)
  // =========================================================================
  const metrics = computeShipMetrics(bp);
  const blasterPairs = Math.max(1, Math.min(4, Math.floor(metrics.blasterCount / 2)));
  const weaponHardpoints: THREE.Vector3[] = [];

  // Compute occupied voxel bounds in unscaled bodyRoot meters so blasters & ribs seat flush
  let minOccIx = SHIP_GRID, maxOccIx = -1;
  let minOccIy = SHIP_GRID, maxOccIy = -1;
  let minOccIz = SHIP_GRID, maxOccIz = -1;
  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (!occ[vIndex(ix, iy, iz)]) continue;
        if (ix < minOccIx) minOccIx = ix;
        if (ix > maxOccIx) maxOccIx = ix;
        if (iy < minOccIy) minOccIy = iy;
        if (iy > maxOccIy) maxOccIy = iy;
        if (iz < minOccIz) minOccIz = iz;
        if (iz > maxOccIz) maxOccIz = iz;
      }
    }
  }
  const halfSpanX = maxOccIx >= minOccIx ? Math.max(0.9, (maxOccIx - minOccIx + 1) * DX * 0.5) : 2.2;
  const minHullY = maxOccIy >= minOccIy ? cellCenterY(maxOccIy) - DY * 0.5 : -1.2;
  const maxHullY = maxOccIy >= minOccIy ? cellCenterY(minOccIy) + DY * 0.5 : 1.2;
  const midHullY = (minHullY + maxHullY) * 0.5;
  const halfSpanY = Math.max(0.6, (maxHullY - minHullY) * 0.5);
  const frontHullZ = maxOccIz >= minOccIz ? cellCenterZ(minOccIz) - DZ * 0.5 : -4.2;
  const rearHullZ = maxOccIz >= minOccIz ? cellCenterZ(maxOccIz) + DZ * 0.5 : 4.2;
  const hullLenZ = Math.max(2.0, rearHullZ - frontHullZ);

  const gridHalf = SHIP_GRID >> 1;

  // Subtle armored corner/flank framing ribs for stronger silhouette read on blocky & sleek ships alike
  if (bp.armorGreebles >= 4) {
    const ribCount = metrics.fillRatio > 0.5 ? 3 : 2;
    for (let r = 0; r < ribCount; r++) {
      const zFrac = 0.24 + (r / Math.max(1, ribCount - 1)) * 0.52;
      const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(minOccIz + zFrac * Math.max(1, maxOccIz - minOccIz))));
      const rz = cellCenterZ(iz);
      for (const s of [-1, 1]) {
        // Find outermost occupied x at mid-height on this slice
        let edgeIx = -1;
        for (let ix = s > 0 ? SHIP_GRID - 1 : 0; s > 0 ? ix >= gridHalf : ix < gridHalf; ix -= s) {
          let hitY = false;
          for (let iy = 0; iy < SHIP_GRID; iy++) {
            if (occ[vIndex(ix, iy, iz)]) {
              hitY = true;
              break;
            }
          }
          if (hitY) {
            edgeIx = ix;
            break;
          }
        }
        if (edgeIx >= 0) {
          const rx = cellCenterX(edgeIx) + s * DX * 0.44;
          stamp(
            buckets.midArmor,
            bevelPlateGeo,
            rx,
            midHullY,
            rz,
            0,
            0,
            0,
            0.22,
            Math.max(0.55, halfSpanY * 1.12),
            0.34,
          );
          if (bp.armorGreebles >= 9) {
            stamp(
              buckets.accent,
              bevelPlateGeo,
              rx + s * 0.09,
              midHullY + halfSpanY * 0.28,
              rz,
              0,
              0,
              0,
              0.08,
              Math.max(0.24, halfSpanY * 0.36),
              0.16,
            );
          }
        }
      }
    }
  }

  // Sculpted plasma blaster cannon pod geometry & mounting helper
  const blasterBarrelGeo = trackProto(new THREE.CylinderGeometry(0.11, 0.145, 1.85, 8));
  blasterBarrelGeo.rotateX(Math.PI / 2);
  const blasterShroudGeo = trackProto(createBeveledBox(0.46, 0.38, 1.35, 0.05, 1.4, 1));
  const blasterMuzzleRingGeo = trackProto(new THREE.TorusGeometry(0.13, 0.032, 6, 12));

  const mountBlasterPod = (x: number, y: number, z: number, caliber: number) => {
    const c = Math.max(0.85, Math.min(1.55, caliber));
    // Armored breech housing + heat-shield collar
    stamp(buckets.ceramic, blasterShroudGeo, x, y, z + 0.35 * c, 0, 0, 0, c, c, c);
    stamp(buckets.midArmor, bevelPlateGeo, x, y + 0.16 * c, z + 0.38 * c, 0, 0, 0, 0.32 * c, 0.12 * c, 1.05 * c);
    // Heavy plasma rail barrel + muzzle accelerator ring + glowing plasma core
    stamp(buckets.engineMetal, blasterBarrelGeo, x, y, z - 0.58 * c, 0, 0, 0, c, c, c);
    stamp(buckets.accent, blasterMuzzleRingGeo, x, y, z - 1.12 * c, 0, 0, 0, c, c, c);
    stamp(buckets.auxGlow, blasterMuzzleRingGeo, x, y, z - 1.42 * c, 0, 0, 0, c * 0.86, c * 0.86, c * 0.86);
    // Export world-scaled local muzzle tip for CombatWorld
    weaponHardpoints.push(new THREE.Vector3(x * bp.scale, y * bp.scale, (z - 1.56 * c) * bp.scale));
  };

  // Place 1..4 symmetric pairs (2, 4, 6, 8 cannons) cleanly anchored to the sculpted hull silhouette
  const cal = Math.min(1.45, 0.92 + (metrics.blasterCaliber - 0.85) * 0.42);
  const pairSpecs: Array<{ xFrac: number; yFrac: number; zFrac: number }> = [
    // Pair 1: Primary outboard flank/wing mounts
    { xFrac: 0.98, yFrac: -0.08, zFrac: 0.22 },
    // Pair 2: Upper-prow heavy dorsal batteries
    { xFrac: 0.62, yFrac: 0.72, zFrac: 0.16 },
    // Pair 3: Lower-flank ventral batteries
    { xFrac: 0.86, yFrac: -0.68, zFrac: 0.28 },
    // Pair 4: Wide aft-shoulder broadside cannons
    { xFrac: 1.02, yFrac: 0.36, zFrac: 0.42 },
  ];

  for (let p = 0; p < blasterPairs; p++) {
    const spec = pairSpecs[p];
    const targetZ = frontHullZ + hullLenZ * spec.zFrac;
    const targetY = midHullY + halfSpanY * spec.yFrac;
    const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(targetZ / DZ + (SHIP_GRID - 1) * 0.5)));
    const iy = Math.max(minOccIy, Math.min(maxOccIy, Math.round((SHIP_GRID - 1) * 0.5 - targetY / DY)));

    // Scan outward on +X near (iy, iz) so every pod seats solidly onto occupied hull voxels
    let foundIx = -1;
    let foundIy = iy;
    let foundIz = iz;
    for (let dzOff = 0; dzOff <= 4 && foundIx < 0; dzOff++) {
      for (const sgnZ of dzOff === 0 ? [0] : [-1, 1]) {
        const cz = Math.max(minOccIz, Math.min(maxOccIz, iz + dzOff * sgnZ));
        for (let dyOff = 0; dyOff <= 3 && foundIx < 0; dyOff++) {
          for (const sgnY of dyOff === 0 ? [0] : [-1, 1]) {
            const cy = Math.max(minOccIy, Math.min(maxOccIy, iy + dyOff * sgnY));
            for (let ix = SHIP_GRID - 1; ix >= gridHalf; ix--) {
              if (occ[vIndex(ix, cy, cz)]) {
                foundIx = ix;
                foundIy = cy;
                foundIz = cz;
                break;
              }
            }
          }
        }
      }
    }

    const anchorX = foundIx >= 0 ? cellCenterX(foundIx) : Math.max(0.85, halfSpanX * 0.6);
    const mountX = Math.max(0.85, anchorX + DX * 0.55);
    const mountY = foundIx >= 0 ? cellCenterY(foundIy) : Math.max(minHullY, Math.min(maxHullY, targetY));
    const mountZ = foundIx >= 0 ? cellCenterZ(foundIz) : Math.max(frontHullZ + 0.35, targetZ);

    // Armored mounting pylon joining blaster housing solidly into the hull flank
    const pylonW = Math.max(0.45, Math.abs(mountX - anchorX) + 0.36);
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * (mountX - pylonW * 0.42), mountY, mountZ + 0.25 * cal, 0, 0, 0, pylonW, 0.22 * cal, 0.92 * cal);
    }

    mountBlasterPod(-mountX, mountY, mountZ, cal);
    mountBlasterPod(mountX, mountY, mountZ, cal);
  }

  // =========================================================================
  // 12. MERGE STATIC MICRO-DETAIL BUCKETS INTO SINGLE BATCHED DRAW CALLS
  // =========================================================================
  const mergedGeos: THREE.BufferGeometry[] = [];
  const attachMerged = (bucket: THREE.BufferGeometry[], mat: THREE.Material, order = 0) => {
    const merged = mergeList(bucket);
    bucket.forEach((g) => g.dispose());
    if (merged) {
      mergedGeos.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      const isStructural = order === 0;
      mesh.castShadow = isStructural;
      mesh.receiveShadow = isStructural;
      mesh.renderOrder = order;
      bodyRoot.add(mesh);
    }
  };

  attachMerged(buckets.primary, primaryMat);
  attachMerged(buckets.midArmor, hullMidMat);
  attachMerged(buckets.ceramic, ceramicDarkMat);
  attachMerged(buckets.engineMetal, engineMetalMat);
  attachMerged(buckets.accent, accentMat);
  attachMerged(buckets.heatShield, heatShieldMat);
  attachMerged(buckets.auxGlow, auxGlowMat, 1);
  attachMerged(buckets.thermalRing, thermalRingMat, 2);
  attachMerged(buckets.navPort, navPortMat, 2);
  attachMerged(buckets.navStbd, navStbdMat, 2);
  attachMerged(buckets.navWhite, navWhiteMat, 2);
  attachMerged(buckets.tailBar, tailBarMat, 2);
  attachMerged(buckets.bayStrip, bayStripMat, 2);

  protos.forEach((p) => p.dispose());

  return {
    group: root,
    weaponHardpoints,
    updateThrusters(
      throttle: number,
      cruiseFactor: number,
      brakeFactor: number,
      _rcs: RcsInput,
      elapsed: number,
      angVel?: { x: number; y: number },
    ) {
      const thrustT = Math.min(1, Math.max(0, throttle));
      const cruiseT = Math.min(1, Math.max(0, cruiseFactor));
      plumeOuterMat.uniforms.uTime.value = elapsed;
      plumeOuterMat.uniforms.uPower.value = thrustT;
      plumeOuterMat.uniforms.uCruise.value = cruiseT;
      plumeCoreMat.uniforms.uTime.value = elapsed;
      plumeCoreMat.uniforms.uPower.value = thrustT;
      plumeCoreMat.uniforms.uCruise.value = cruiseT;

      thermalRingMat.color.copy(thrusterColor).multiplyScalar(0.36 + thrustT * 0.78 + cruiseT * 0.42);
      thermalRingMat.opacity = Math.min(0.90, 0.14 + thrustT * 0.46 + cruiseT * 0.24);
      auxGlowMat.color.copy(thrusterColor).multiplyScalar(0.34 + thrustT * 0.68 + cruiseT * 0.40);

      const bendX = Math.max(-0.42, Math.min(0.42, (angVel?.y ?? 0) * 0.45));
      const bendY = Math.max(-0.34, Math.min(0.34, -(angVel?.x ?? 0) * 0.4));
      plumeOuterMat.uniforms.uTurnBend.value.set(bendX, bendY);
      plumeCoreMat.uniforms.uTurnBend.value.set(bendX * 0.72, bendY * 0.72);

      const powerLen = Math.max(0.24, 0.26 + thrustT * 1.18 + cruiseT * 1.38 - brakeFactor * 0.24);
      const flare = 0.84 + thrustT * 0.18 + cruiseT * 0.24;
      for (let i = 0; i < plumeGroups.length; i++) {
        plumeGroups[i].scale.set(flare, flare, powerLen);
      }

      if (strobeSpriteMat) {
        const pulse = Math.pow(Math.max(0, Math.sin(elapsed * 3.8)), 10);
        strobeSpriteMat.opacity = 0.22 + pulse * 0.75;
      }
    },
    dispose() {
      hull.primary.dispose();
      hull.midArmor.dispose();
      hull.ceramic.dispose();
      hull.accent.dispose();
      canopyGeos.forEach((g) => g.dispose());
      plumeCoreGeo.dispose();
      plumeOuterGeo.dispose();
      mergedGeos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      pbr?.dispose();
    },
  };
}
