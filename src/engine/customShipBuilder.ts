import { detail as applySurface } from './surfaceDetail';
import { HullKit } from './hullKit';
import * as THREE from 'three';
import { acquireAlloy } from './alloy';
import { shipFinish } from './shipFinish';
import { engineOptics } from './engineOptics';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  computeShipMetrics,
  type CustomShipBlueprint,
  DETAIL_MAX,
  getBlueprintGridSize,
  getBlueprintStyles,
  getShipAxisScales,
  SHIP_CUBE_METERS,
  THRUSTER_TINTS,
} from './shipBlueprint';
import type { SpacecraftAssembly, TurretRig } from './shipBuilder';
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
// Active build-time grid dimensions (dynamically set per ship: 24..36). JS build is strictly synchronous.
let SHIP_GRID = 24;
let DX = BASE_W / 24;
let DY = BASE_H / 24;
let DZ = BASE_L / 24;
let PAD = 26;

function setActiveGrid(size: number): void {
  SHIP_GRID = Math.max(24, Math.min(36, Math.round(size)));
  DX = BASE_W / SHIP_GRID;
  DY = BASE_H / SHIP_GRID;
  DZ = BASE_L / SHIP_GRID;
  PAD = SHIP_GRID + 2;
}

const CUSTOM_PLUME_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec2 uTurnBend;
uniform vec2 uExtent;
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
  vec3 stretch = uExtent.xxy;
  vec3 nozzle = vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
  vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(bent*stretch, 1.0);
  vViewPos = mvPos.xyz;
  vViewNormal = normalize(normalMatrix * (normal/max(nozzle*stretch, vec3(.0001))));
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
  float machOffA = (vT - 0.14) * 9.5;
  float machOffB = (vT - 0.32) * 8.5;
  float machOffC = (vT - 0.52) * 7.5;
  float machA = exp(-machOffA * machOffA);
  float machB = exp(-machOffB * machOffB) * 0.72;
  float machC = exp(-machOffC * machOffC) * 0.42;
  float shockNodes = (machA + machB + machC) * coreMask;

  float flow = 0.88 + 0.12 * sin(vT * 16.0 - uTime * 38.0 + sin(vAngle * 2.0) * 0.5);
  float flicker = 0.95 + 0.05 * sin(uTime * 46.0 + vT * 5.0);

  vec3 baseHot = mix(uColor, vec3(0.92, 0.98, 1.0), coreMask * 0.62 + shockNodes * 0.38);
  float energy = clamp(0.38 + uPower * 0.95 + uCruise * 0.72, 0.0, 2.22);
  float intensity = energy * (0.95 + shockNodes * 0.56) * flow * flicker;
  float alpha = entryFade * tailFade * softEdge * (uIsCore > 0.5 ? 0.94 : 0.68) * clamp(0.34 + uPower * 0.56 + uCruise * 0.30, 0.0, 1.0);

  vec3 outCol = clamp(baseHot * intensity, vec3(0.0), vec3(2.35));
  gl_FragColor = vec4(outCol, clamp(alpha, 0.0, 0.95));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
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
    const a = Math.floor(SHIP_GRID * 0.42);
    const b = Math.min(SHIP_GRID - 1, Math.ceil(SHIP_GRID * 0.58));
    const z0 = Math.floor(SHIP_GRID * 0.25);
    const z1 = Math.min(SHIP_GRID - 1, Math.ceil(SHIP_GRID * 0.75));
    const x0 = Math.floor(SHIP_GRID * 0.33);
    const x1 = Math.min(SHIP_GRID - 1, Math.ceil(SHIP_GRID * 0.67));
    for (let iy = a; iy <= b; iy++) {
      for (let iz = z0; iz <= z1; iz++) {
        for (let ix = x0; ix <= x1; ix++) {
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
  const isCapitalOpt = bp.scale >= 6 || SHIP_GRID > 28;
  const rawBevelK = [0.0, 0.14, 0.36, 0.62][smoothLevel] ?? 0.36;
  const bevelK = isBoxyVolume ? Math.min(rawBevelK, smoothLevel === 0 ? 0.0 : 0.16) : rawBevelK;
  const rawTaubin = [0, 0, 2, 4][smoothLevel] ?? 2;
  const taubinIters = isBoxyVolume ? 0 : isCapitalOpt ? Math.min(1, rawTaubin) : rawTaubin;
  const creaseCos = [0.96, 0.88, 0.74, 0.54][smoothLevel] ?? 0.74;
  const panelNorm = Math.max(0, Math.min(1, (bp.panelDetail ?? 5) / 7));
  // Scale plating by hull class, preserving the user's density control.
  const tileMeters = (5.0 - panelNorm * 2.85) * (bp.scale > 21 ? .29 : isCapitalOpt ? .55 : .86);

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
    primary: { pos: [] as number[], norm: [] as number[], uv: [] as number[], col: [] as number[] },
    midArmor: { pos: [] as number[], norm: [] as number[], uv: [] as number[], col: [] as number[] },
    ceramic: { pos: [] as number[], norm: [] as number[], uv: [] as number[], col: [] as number[] },
    accent: { pos: [] as number[], norm: [] as number[], uv: [] as number[], col: [] as number[] },
  };
  const invTile = 1 / tileMeters;

  const isOccVoxel = (ix: number, iy: number, iz: number): number => {
    if (ix < 0 || ix >= SHIP_GRID || iy < 0 || iy >= SHIP_GRID || iz < 0 || iz >= SHIP_GRID) return 0;
    return occ[vIndex(ix, iy, iz)] === 1 ? 1 : 0;
  };

  // Reuse the 26 directions and their lengths across the entire hull.
  const taps: number[][] = [];
  for(let dy=-1;dy<=1;dy++) for(let dz=-1;dz<=1;dz++) for(let dx=-1;dx<=1;dx++){
    if(dx||dy||dz)taps.push([dx,dy,dz,1/Math.hypot(dx,dy,dz)]);
  }
  const sampleVertexAo = (px: number, py: number, pz: number, nx: number, ny: number, nz: number): number => {
    const gx = px / DX + (SHIP_GRID - 1) * 0.5;
    const gy = (SHIP_GRID - 1) * 0.5 - py / DY;
    const gz = pz / DZ + (SHIP_GRID - 1) * 0.5;
    // Offset slightly along outward normal so we sample air around concave hull pockets & wing roots
    const bx = gx + nx * 0.68;
    const by = gy - ny * 0.68;
    const bz = gz + nz * 0.68;

    let hit = 0;
    let weightSum = 0;
    for(let i=0;i<taps.length;i++){
      const tap=taps[i],dx=tap[0],dy=tap[1],dz=tap[2];
      const dotN=dx*nx-dy*ny+dz*nz;
      if(dotN<-.15)continue;
      const weight=(.35+Math.max(0,dotN)*.65)*tap[3];
      const near=isOccVoxel(Math.round(bx+dx),Math.round(by+dy),Math.round(bz+dz));
      const far=isOccVoxel(Math.round(bx+dx*1.85),Math.round(by+dy*1.85),Math.round(bz+dz*1.85));
      hit+=(near*.72+far*.28)*weight;
      weightSum+=weight;
    }
    const cavityOcc = weightSum > 0 ? hit / weightSum : 0;
    // Gentle underside ambient darkening complements 3D voxel cavity occlusion
    const bellyOcc = Math.max(0, -ny) * 0.11;
    return Math.max(.31, Math.min(1,1-cavityOcc*.88-bellyOcc));
  };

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
    b: { pos: number[]; norm: number[]; uv: number[]; col: number[] },
    vIdx: number,
    qIdx: number,
    uvMode: 'xz' | 'yz' | 'xy',
  ) => {
    const px = vx[vIdx], py = vy[vIdx], pz = vz[vIdx];
    const [nx, ny, nz] = getCreaseNormal(vIdx, qIdx);
    const ao = sampleVertexAo(px, py, pz, nx, ny, nz);
    b.pos.push(px, py, pz);
    b.norm.push(nx, ny, nz);
    // Shadow the service belt under the top armour and vary adjacent metal plates.
    const zBand=Math.floor((pz-minZ)*invTile*4);
    const deck=Math.floor((py-minY)*invTile*5);
    const panel=.88 + .12*detHash(zBand,deck,11,uSeed);
    const recess=isCapitalOpt && Math.abs(nx)>.6 && Math.abs((py-minY)/ySpan-.5)<.087;
    const value=ao*panel*(recess ? .48:1);
    b.col.push(value,value,value);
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
      // Fusion: bold wingtip livery bars, prow tip trim, slate dorsal spine & flank armor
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
    // Same corner and smoothing group, reuse both crease normals and AO.
    for(let k=0;k<2;k++){
      const p=bucket.pos.length-(k===0?9:6);
      const u=bucket.uv.length-(k===0?6:4);
      bucket.pos.push(bucket.pos[p],bucket.pos[p+1],bucket.pos[p+2]);
      bucket.norm.push(bucket.norm[p],bucket.norm[p+1],bucket.norm[p+2]);
      bucket.col.push(bucket.col[p],bucket.col[p+1],bucket.col[p+2]);
      bucket.uv.push(bucket.uv[u],bucket.uv[u+1]);
    }
    pushVertex(bucket, d, q, uvMode);
  }

  const finalize = (b: { pos: number[]; norm: number[]; uv: number[]; col: number[] }): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    if (b.pos.length === 0) {
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
      return g;
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(b.norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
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
  _seed: number,
  plumeTexture: THREE.Texture,
  maxAnisotropy: number,
  nozzleGlowTexture: THREE.Texture,
  isMobile = false,
  lightweight = false,
): SpacecraftAssembly {
  setActiveGrid(getBlueprintGridSize(bp));
  const midL = Math.floor((SHIP_GRID - 1) / 2);
  const midR = Math.min(SHIP_GRID - 1, midL + 1);
  const isCapitalOpt = bp.scale >= 6 || SHIP_GRID > 28;
  const isHugeShip = bp.scale >= 10;

  const root = new THREE.Group();
  root.name = 'CustomSpacecraftRoot';

  const axisScale = getShipAxisScales(bp.scale);
  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'CustomSpacecraftBody';
  bodyRoot.scale.set(axisScale.sx, axisScale.sy, axisScale.sz);
  root.add(bodyRoot);

  // Geometry is a property of the saved design, independent of world and peer slot.
  const uSeed = Math.imul((bp.detailSeed ?? 4096) + 17, 2654435761) >>> 0;
  const seedFloat = (salt: number) => detHash(salt, bp.detailSeed ?? 4096, 131, uSeed);
  const seedInt = (salt: number, count: number) => Math.min(count - 1, Math.floor(seedFloat(salt) * count));
  const seedRange = (salt: number, min: number, max: number) => min + seedFloat(salt) * (max - min);

  // 0..15 fine sliders + explicit 0..3 style selectors packed inside detailSeed
  const { engineStyle, weaponStyle, detailStyle } = getBlueprintStyles(bp.detailSeed ?? 4096);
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

  // Keep the expensive multi-map finish opt-in. Standard hulls share one alloy atlas.
  const pbr: ShipPbrSuite | null = lightweight || isMobile || bp.panelDetail < 7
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
      aoMap: pbr ? pbr.compositeHull.ao : null,
      aoMapIntensity: 0.90,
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
      aoMap: pbr ? pbr.compositeHull.ao : null,
      aoMapIntensity: 0.84,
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
      aoMap: pbr ? pbr.thermalArmor.ao : null,
      aoMapIntensity: 0.94,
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
      aoMap: pbr ? pbr.machinedMetal.ao : null,
      aoMapIntensity: 0.90,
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
      aoMap: pbr ? pbr.compositeHull.ao : null,
      aoMapIntensity: 0.72,
      metalness: Math.min(0.85, finishMetal * 0.60 + 0.14),
      roughness: Math.max(0.24, finishRough * 0.75),
      envMapIntensity: 0.55,
    }),
  );

  const heatShieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      aoMap: pbr ? pbr.thermalArmor.ao : null,
      aoMapIntensity: 0.78,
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
  if (!pbr?.compositeHull.emissive) primaryMat.emissiveIntensity = 0;
  canopyMat.onBeforeCompile = shader => {
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      float eyeCos=clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
      vec3 worldReflection=normalize((vec4(reflect(-normalize(vViewPosition),normal),0.0)*viewMatrix).xyz);
      float rim=pow(1.0-eyeCos,3.0);
      float ribbon=exp2(-100.0*pow(abs(worldReflection.y-0.18),2.0));
      outgoingLight=outgoingLight*.63+vec3(.034,.12,.19)*rim
        +vec3(.14,.28,.36)*ribbon*(rim+.22);
      #include <opaque_fragment>
    `);
  };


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
  // 2. SCULPTED AERODYNAMIC MULTI-MATERIAL HULL (panel-seam aoMap + 3D voxel cavity vertex AO)
  // =========================================================================
  const hull = buildSculptedAerospaceHull(bp, occ, uSeed);
  const alloy=acquireAlloy();
  const addHullMesh = (geo: THREE.BufferGeometry, baseMat: THREE.MeshStandardMaterial) => {
    const aoMat = trackMat(baseMat.clone());
    aoMat.vertexColors = true;
    if (!aoMat.map) aoMat.map=alloy.map;
    if (!pbr) {
      // The unbaked finish must retain diffuse contrast even without an environment cube.
      aoMat.metalness = Math.min(.60,aoMat.metalness);
      aoMat.roughness = Math.min(.95, aoMat.roughness + wearNorm*.2);
      if (!lightweight) applySurface(aoMat,'plate',.46+.54*panelNorm);
    }
    aoMat.onBeforeCompile = shader => {
      shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
        float edge=1.0-clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
        outgoingLight+=diffuseColor.rgb*vec3(.033,.048,.075)
          +mix(vec3(.038,.108,.225),vec3(.32,.23,.145),clamp(normal.y*.5+.5,0.,1.))
           *edge*edge*edge*edge;
        #include <opaque_fragment>
      `);
    };
    const m = new THREE.Mesh(geo, aoMat);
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

  // 4 Explicit Main Fusion Nacelle Profiles (0: Fusion, 1: Blindé, 2: Vectoriel, 3: Quad-Ion)
  const nacelleVariant = engineStyle;
  const nacelleProfilePts: THREE.Vector2[][] = [
    // 0: Classic Fusion multi-stage ribbed fusion barrel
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
  const mainCoreDiscGeo = trackProto(new THREE.CircleGeometry(0.208, 16));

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

  // Sensor / Point-Defense Turret helper (driven by detailStyle: 0 Standard, 1 Industriel, 2 Aéro, 3 Tactique)
  const turretVariant = detailStyle === 3 ? 0 : detailStyle === 2 ? 1 : detailStyle === 1 ? 2 : seedInt(207, 3);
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
  const ventralFaces: Array<{ ix: number; iy: number; iz: number }> = [];

  let maxRightX = 1.2;
  const wingtipPos = new THREE.Vector3(3.4, 0, 1.5);
  let bestNoseZ = 999;
  const nosePos = new THREE.Vector3(0, 0, -5.8);
  let maxRearZ = -999;
  let sternCenterY = 0;

  const wingZMin = Math.floor(SHIP_GRID * 0.2);
  const wingZMax = Math.ceil(SHIP_GRID * 0.84);
  const frontZMin = Math.floor(SHIP_GRID * 0.08);
  const frontZMax = Math.ceil(SHIP_GRID * 0.54);
  const centerFloat = (SHIP_GRID - 1) * 0.5;

  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (!isOcc(ix, iy, iz)) continue;
        const cx = cellCenterX(ix);
        const cy = cellCenterY(iy);
        const cz = cellCenterZ(iz);

        if (cx >= maxRightX && iz >= wingZMin && iz <= wingZMax) {
          maxRightX = cx;
          wingtipPos.set(cx + DX * 0.45, cy, cz);
        }
        if ((ix === midL || ix === midR) && cz < bestNoseZ) {
          bestNoseZ = cz;
          nosePos.set(0, cy, cz - DZ * 0.45);
        }
        if ((ix === midL || ix === midR) && cz > maxRearZ) {
          maxRearZ = cz;
          sternCenterY = cy;
        }
        if (!isOcc(ix, iy, iz + 1)) {
          const distC = Math.hypot(ix - centerFloat, iy - centerFloat);
          const depthBonus = isOcc(ix, iy, iz - 1) && isOcc(ix, iy, iz - 2) ? 28 : 0;
          const seedBias = detHash(ix, iy, iz, uSeed + 5) * 6;
          rearFaces.push({ ix, iy, iz, score: iz * 12 + depthBonus - distC * 1.1 + seedBias });
        }
        if (!isOcc(ix, iy, iz - 1) && iz >= frontZMin && iz <= frontZMax) frontFaces.push({ ix, iy, iz });
        if (!isOcc(ix + 1, iy, iz) && ix >= midR + 1) sideFaces.push({ ix, iy, iz, side: 1 });
        if (!isOcc(ix - 1, iy, iz) && ix <= midL - 1) sideFaces.push({ ix, iy, iz, side: -1 });
        if (!isOcc(ix, iy - 1, iz) && iz >= wingZMin && iz <= wingZMax) dorsalFaces.push({ ix, iy, iz });
        if (!isOcc(ix, iy + 1, iz) && iz >= frontZMin && iz <= wingZMax) ventralFaces.push({ ix, iy, iz });
      }
    }
  }

  // =========================================================================
  // 4B. ANTI-OVERLAP 3D AABB ACCESSORY REGISTRY (zero interpenetration!)
  // =========================================================================
  interface PlacedBox {
    minX: number; maxX: number;
    minY: number; maxY: number;
    minZ: number; maxZ: number;
    tag: string;
  }
  const placedBoxes: PlacedBox[] = [];
  const boxOverlaps = (
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    pad = 0.04,
    ignoreTags?: ReadonlySet<string>,
  ): boolean => {
    const aMinX = cx - hx - pad;
    const aMaxX = cx + hx + pad;
    const aMinY = cy - hy - pad;
    const aMaxY = cy + hy + pad;
    const aMinZ = cz - hz - pad;
    const aMaxZ = cz + hz + pad;
    for (let i = 0; i < placedBoxes.length; i++) {
      const b = placedBoxes[i];
      if (ignoreTags && ignoreTags.has(b.tag)) continue;
      if (
        aMinX < b.maxX && aMaxX > b.minX &&
        aMinY < b.maxY && aMaxY > b.minY &&
        aMinZ < b.maxZ && aMaxZ > b.minZ
      ) {
        return true;
      }
    }
    return false;
  };
  const reserveBox = (
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    tag: string,
  ): void => {
    placedBoxes.push({
      minX: cx - hx, maxX: cx + hx,
      minY: cy - hy, maxY: cy + hy,
      minZ: cz - hz, maxZ: cz + hz,
      tag,
    });
  };
  const isSymClear = (
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    pad = 0.05,
    ignoreTags?: ReadonlySet<string>,
  ): boolean => {
    if (boxOverlaps(cx, cy, cz, hx, hy, hz, pad, ignoreTags)) return false;
    if (Math.abs(cx) > 0.02 && boxOverlaps(-cx, cy, cz, hx, hy, hz, pad, ignoreTags)) return false;
    return true;
  };
  const placeSymIfClear = (
    cx: number, cy: number, cz: number,
    hx: number, hy: number, hz: number,
    tag: string,
    pad = 0.05,
    ignoreTags?: ReadonlySet<string>,
  ): boolean => {
    if (!isSymClear(cx, cy, cz, hx, hy, hz, pad, ignoreTags)) return false;
    reserveBox(cx, cy, cz, hx, hy, hz, tag);
    if (Math.abs(cx) > 0.02) reserveBox(-cx, cy, cz, hx, hy, hz, tag);
    return true;
  };

  // Compute occupied voxel bounds in unscaled bodyRoot meters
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

  // =========================================================================
  // 5. 8-STYLE MULTI-LAYER COCKPIT MODULE (strictly forward-oriented -Z!)
  // =========================================================================
  const cStyle = Math.max(0, Math.min(7, bp.cockpitStyle ?? 2));
  // [Intégré, Chasseur, Passerelle, Furtif, Double Pont, Observatoire, Blindé, Course]
  const cWidth = [0.98, 0.88, 1.18, 0.92, 1.24, 1.32, 1.08, 0.80][cStyle] ?? 1.0;
  const cHeight = [0.42, 0.46, 0.56, 0.32, 0.68, 0.64, 0.44, 0.36][cStyle] ?? 0.46;
  const cLen = [1.55, 2.08, 1.48, 1.78, 1.92, 1.65, 1.52, 2.35][cStyle] ?? 1.7;

  // Locate true forward central fuselage section and seat cockpit flush on its upper deck
  let firstCentralIz = -1;
  let fallbackFrontIz = -1;
  for (let iz = Math.max(0, minOccIz); iz <= Math.min(SHIP_GRID - 2, maxOccIz); iz++) {
    const hasL = topOccupiedIy(midL, iz) >= 0;
    const hasR = topOccupiedIy(midR, iz) >= 0;
    if (hasL && hasR) {
      firstCentralIz = iz;
      break;
    }
    if (fallbackFrontIz < 0 && (hasL || hasR || topOccupiedIy(Math.max(0, midL - 1), iz) >= 0 || topOccupiedIy(Math.min(SHIP_GRID - 1, midR + 1), iz) >= 0)) {
      fallbackFrontIz = iz;
    }
  }
  const anchorIz = firstCentralIz >= 0 ? firstCentralIz : fallbackFrontIz >= 0 ? fallbackFrontIz : Math.max(1, minOccIz);
  const desiredZ = Math.min(
    rearHullZ - Math.max(cLen * 0.95, 1.8),
    Math.max(frontHullZ + cLen * 0.58, cellCenterZ(anchorIz) + Math.max(cLen * 0.65, 1.15)),
  );
  const ckIz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(desiredZ / DZ + (SHIP_GRID - 1) * 0.5)));

  // Sample highest solid dorsal surface right underneath the cockpit footprint
  let ckTopIy = -1;
  for (let dzOff = -1; dzOff <= 1; dzOff++) {
    const zSample = Math.max(0, Math.min(SHIP_GRID - 1, ckIz + dzOff));
    for (const ixSample of [midL, midR, Math.max(0, midL - 1), Math.min(SHIP_GRID - 1, midR + 1)]) {
      const ty = topOccupiedIy(ixSample, zSample);
      if (ty >= 0 && (ckTopIy < 0 || ty < ckTopIy)) ckTopIy = ty;
    }
  }
  let cockpitX = 0;
  if (ckTopIy < 0) {
    // Catamaran / split-hull fallback: seat on the forwardmost solid starboard deck
    for (let iz = Math.max(0, minOccIz); iz <= maxOccIz && ckTopIy < 0; iz++) {
      for (let ix = midR; ix < SHIP_GRID; ix++) {
        const ty = topOccupiedIy(ix, iz);
        if (ty >= 0) {
          ckTopIy = ty;
          cockpitX = cellCenterX(ix);
          break;
        }
      }
    }
  }
  const cockpitY = ckTopIy >= 0 ? cellCenterY(ckTopIy) + DY * 0.42 : maxHullY - 0.15;
  const cockpitPos = new THREE.Vector3(cockpitX, cockpitY, desiredZ);

  // Reserve cockpit body + clear forward pilot sightline corridor (-Z) so nothing blocks the glass!
  reserveBox(
    cockpitPos.x,
    cockpitPos.y + cHeight * 0.28,
    cockpitPos.z - cLen * 0.08,
    cWidth * 0.80,
    cHeight * (cStyle === 4 ? 1.15 : 0.78),
    cLen * 0.78,
    'cockpit',
  );
  // Extra forward sightline shield so no mast/radar/turret/louver parks directly in front of the windshield
  reserveBox(
    cockpitPos.x,
    cockpitPos.y + cHeight * 0.26,
    cockpitPos.z - cLen * 0.82,
    cWidth * 0.56,
    cHeight * 0.50,
    0.55,
    'cockpit-view',
  );

  // Command deck surround collar + interior dark tub + twin seats + forward cyan holo-HUD
  stamp(buckets.midArmor, bevelPlateGeo, cockpitPos.x, cockpitPos.y - cHeight * 0.28, cockpitPos.z + cLen * 0.26, 0, 0, 0, cWidth * 1.38, cHeight * 0.62, cLen * 1.24);
  stamp(buckets.heatShield, bevelPlateGeo, cockpitPos.x, cockpitPos.y - 0.04, cockpitPos.z + 0.04, 0, 0, 0, cWidth * 0.88, 0.20, cLen * 0.58);
  for (const s of [-1, 1]) {
    // Twin seats facing forward (-Z)
    stamp(buckets.ceramic, bevelPlateGeo, cockpitPos.x + s * cWidth * 0.22, cockpitPos.y + 0.06, cockpitPos.z + 0.12, -0.18, 0, 0, 0.20, 0.22, 0.11);
  }
  // Forward holographic dashboard strip inside the tapered nose
  stamp(buckets.bayStrip, bevelPlateGeo, cockpitPos.x, cockpitPos.y + 0.03, cockpitPos.z - cLen * 0.22, 0.34, 0, 0, cWidth * 0.52, 0.036, 0.18);

  const canopyGeos: THREE.BufferGeometry[] = [];
  const canopySides = cStyle === 3 || cStyle === 6 ? 4 : cStyle === 5 ? 14 : cStyle === 2 || cStyle === 4 ? 6 : 8;
  // CylinderGeometry: radiusTop (narrow) is at +Y, radiusBottom (wide) is at -Y.
  // Rotating X by -PI/2 maps +Y -> -Z (AVANT / NOSE) and -Y -> +Z (ARRIÈRE / TAIL)!
  const mainCanopyGeo = new THREE.CylinderGeometry(cWidth * 0.36, cWidth * 0.66, cLen, canopySides);
  mainCanopyGeo.rotateX(-Math.PI / 2);
  if (canopySides === 6) mainCanopyGeo.rotateZ(Math.PI / 6);
  if (canopySides === 4) mainCanopyGeo.rotateZ(Math.PI / 4);
  mainCanopyGeo.scale(1.04, cHeight / (cWidth * 0.66), 1.0);
  canopyGeos.push(mainCanopyGeo);
  const canopyMesh = new THREE.Mesh(mainCanopyGeo, canopyMat);
  canopyMesh.position.set(cockpitPos.x, cockpitPos.y + cHeight * 0.24, cockpitPos.z);
  // Negative X rotation pitches the forward (-Z) canopy tip gently downward toward the prow
  canopyMesh.rotation.x = cStyle === 2 || cStyle === 4 ? -0.18 : -0.14;
  bodyRoot.add(canopyMesh);

  // Extra style-specific cockpit superstructures (oriented forward!)
  if (cStyle === 4) {
    // Double Pont: elevated aft-stepped upper command bridge deck + forward-facing 2nd canopy tier
    stamp(buckets.primary, bevelPlateGeo, cockpitPos.x, cockpitPos.y + cHeight * 0.52, cockpitPos.z + 0.56, 0, 0, 0, cWidth * 0.96, 0.24, 1.28);
    const upperGlaze = new THREE.CylinderGeometry(cWidth * 0.26, cWidth * 0.42, 0.92, 6);
    upperGlaze.rotateX(-Math.PI / 2);
    upperGlaze.rotateZ(Math.PI / 6);
    upperGlaze.scale(1.0, 0.42, 1.0);
    canopyGeos.push(upperGlaze);
    const upperMesh = new THREE.Mesh(upperGlaze, canopyMat);
    upperMesh.position.set(cockpitPos.x, cockpitPos.y + cHeight * 0.72, cockpitPos.z + 0.34);
    upperMesh.rotation.x = -0.18;
    bodyRoot.add(upperMesh);
  } else if (cStyle === 6) {
    // Blindé: heavy armored blast cheek plates + top visor brow shield over the front glass
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, cockpitPos.x + s * cWidth * 0.54, cockpitPos.y + cHeight * 0.22, cockpitPos.z + 0.08, 0, s * -0.16, 0, 0.22, 0.30, cLen * 0.88);
    }
    stamp(buckets.midArmor, bevelPlateGeo, cockpitPos.x, cockpitPos.y + cHeight * 0.54, cockpitPos.z + 0.14, -0.12, 0, 0, cWidth * 1.08, 0.14, cLen * 0.72);
  }

  // Forward-tapered titanium mullions & rear armored brow bar
  for (const s of [-1, 1]) {
    stamp(buckets.engineMetal, bevelPlateGeo, cockpitPos.x + s * cWidth * 0.38, cockpitPos.y + cHeight * 0.34, cockpitPos.z - 0.04, -0.15, s * -0.15, 0, 0.056, 0.050, cLen * 0.84);
    if (cStyle === 2 || cStyle === 4 || cStyle === 5) {
      stamp(buckets.ceramic, bevelPlateGeo, cockpitPos.x + s * cWidth * 0.62, cockpitPos.y + 0.08, cockpitPos.z + cLen * 0.48, 0, 0, 0, 0.09, 0.10, 0.80);
    }
  }
  stamp(buckets.engineMetal, bevelPlateGeo, cockpitPos.x, cockpitPos.y + cHeight * 0.56, cockpitPos.z + cLen * 0.32, 0, 0, 0, cWidth * 1.02, 0.082, 0.16);

  // =========================================================================
  // 6. ADAPTIVE PROPULSION, 4 ENGINE STYLES & OUTBOARD NACELLES (zero overlap!)
  // =========================================================================
  rearFaces.sort((a, b) => b.score - a.score);

  // Measure actual usable stern footprint so we auto-adapt between 1 big engine or smaller spaced nozzles
  let rearMinX = Infinity, rearMaxX = -Infinity;
  let rearMinY = Infinity, rearMaxY = -Infinity;
  const topRearCount = Math.min(rearFaces.length, 48);
  for (let i = 0; i < topRearCount; i++) {
    const f = rearFaces[i];
    const x = cellCenterX(f.ix);
    const y = cellCenterY(f.iy);
    if (x < rearMinX) rearMinX = x;
    if (x > rearMaxX) rearMaxX = x;
    if (y < rearMinY) rearMinY = y;
    if (y > rearMaxY) rearMaxY = y;
  }
  const rearWidth = rearMaxX > rearMinX ? rearMaxX - rearMinX + DX : 1.4;
  const rearHeight = rearMaxY > rearMinY ? rearMaxY - rearMinY + DY : 1.2;

  const isQuadIon = engineStyle === 3;
  const styleRadMult = engineStyle === 1 ? 1.08 : engineStyle === 3 ? 0.72 : engineStyle === 2 ? 0.94 : 1.0;
  // Light frames need visible armour between their nozzles. Prioritise a
  // separated pair at the shoulders, then fit a centre motor if space permits.
  const compactDrive = bp.scale < 2.6;
  if (compactDrive && rearWidth>2.15) {
    const targetX = rearWidth * .245;
    const targetY = (rearMinY+rearMaxY)*.5;
    const distance = (f:typeof rearFaces[number]) =>
      Math.abs(Math.abs(cellCenterX(f.ix))-targetX)*1.25 +
      Math.abs(cellCenterY(f.iy)-targetY) + (maxRearZ-cellCenterZ(f.iz))*.72;
    rearFaces.sort((a,b)=>distance(a)-distance(b));
  }
  const maxMainEngines = compactDrive
    ? (isQuadIon ? 4 : thrLvl>=9 ? 3 : 2) : isMobile
    ? Math.min(isQuadIon ? 8 : 6, (isQuadIon ? 4 : 2) + Math.floor(thrLvl * (isQuadIon ? 0.35 : 0.28)))
    : Math.min(isQuadIon ? 10 : 8, (isQuadIon ? 4 : 2) + Math.floor(thrLvl * (isQuadIon ? 0.48 : 0.40)));
  const mainEngineAnchors: Array<{ x: number; y: number; z: number; radius: number; outboard?: boolean }> = [];

  const tryAddEngine = (x: number, y: number, z: number, radius: number, outboard = false): boolean => {
    // Widest outer ring radius of mainNacelleGeo is ~0.55 * radius (+ clamps)
    const halfW = radius * 0.58;
    const halfH = radius * 0.58;
    const zCenter = z + 0.38 * radius;
    const zHalf = 0.85 * radius;
    if (mainEngineAnchors.some((a) => {
      const sep = Math.hypot(a.x - x, a.y - y);
      const req = (a.radius + radius) * 0.62 + 0.22;
      return sep < req && Math.abs(a.z - z) < 1.8;
    })) {
      return false;
    }
    if (!placeSymIfClear(x, y, zCenter, halfW, halfH, zHalf, 'engine', 0.08)) return false;
    mainEngineAnchors.push({ x, y, z, radius, outboard });
    if (Math.abs(x) > 0.05) {
      mainEngineAnchors.push({ x: -x, y, z, radius, outboard });
    }
    return true;
  };

  // Narrow / compact stern handling: 1 large centered thruster OR 2 small cleanly spaced ones
  if (rearWidth < 2.15 || rearFaces.length < 12) {
    const zStern = Math.max(2.0, maxRearZ + DZ * 0.22);
    if ((isQuadIon || thrLvl >= 9) && rearWidth >= 1.55) {
      const smallR = Math.max(0.46, Math.min(0.68, (rearWidth * 0.28) * styleRadMult));
      const xOff = Math.max(smallR * 0.72 + 0.14, rearWidth * 0.28);
      tryAddEngine(xOff, sternCenterY, zStern, smallR);
    } else {
      const bigR = Math.max(0.62, Math.min(1.38, Math.min(rearWidth * 0.48, rearHeight * 0.48) * styleRadMult));
      tryAddEngine(0, sternCenterY, zStern, bigR);
    }
  } else {
    // 2-pass space-aware solver: normal nozzles first, then smaller compact nozzles if space is tight!
    const runEnginePass = (radScale: number, gapExtra: number) => {
      for (let i = 0; i < rearFaces.length && mainEngineAnchors.length < maxMainEngines; i++) {
        const f = rearFaces[i];
        const mirrorIx = SHIP_GRID - 1 - f.ix;
        if (f.ix > midL) continue;
        if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz + 1)) continue;

        const cx = cellCenterX(f.ix);
        const cy = cellCenterY(f.iy);
        const cz = cellCenterZ(f.iz) + DZ * 0.22;
        const rawR = (Math.abs(cx) < DX * 2.2 ? 1.02 : 0.86) * styleRadMult * radScale;
        const fitR = Math.min(rawR, Math.max(0.42, rearHeight * 0.42));

        // Centerline single nozzle needs clearance from mirror edge; paired nozzles need gap across X=0!
        const isCenter = Math.abs(cx) < DX * 0.9;
        if(compactDrive && !isCenter && mainEngineAnchors.length+2>maxMainEngines)continue;
        if (!isCenter && Math.abs(cx) < fitR * 0.62 + 0.16 + gapExtra) continue;

        if (isCenter) {
          tryAddEngine(0, cy, cz, fitR * 1.08);
        } else {
          tryAddEngine(cx, cy, cz, fitR);
        }
      }
    };

    runEnginePass(compactDrive ? 1.24 : 1.0, 0.08);
    if (mainEngineAnchors.length < (isQuadIon ? 4 : 2)) {
      // Fall back to smaller clustered thrusters when full-size bells didn't fit cleanly
      runEnginePass(0.68, 0.02);
    }
    if (mainEngineAnchors.length === 0) {
      const singleR = Math.max(0.65, Math.min(1.32, Math.min(rearWidth * 0.44, rearHeight * 0.46)));
      tryAddEngine(0, sternCenterY, Math.max(2.0, maxRearZ + DZ * 0.22), singleR);
    }
  }

  // ULTRA (>= 8): Outboard Wing-Mounted Auxiliary Booster Nacelles (only if wing span is wide enough & clear!)
  if (thrLvl >= (compactDrive ? 15 : 8) && wingtipPos.x > 2.35) {
    const outX = Math.max(2.25, wingtipPos.x * seedRange(301, 0.72, 0.90));
    const outY = wingtipPos.y + seedRange(302, -0.20, 0.14);
    const outZ = wingtipPos.z + seedRange(303, 0.15, 0.68);
    const outR = (thrLvl >= 13 ? 0.76 : 0.64) * (isQuadIon ? 0.85 : 1.0);
    if (placeSymIfClear(outX, outY, outZ - 0.1, 0.48 * outR, 0.46 * outR, 1.45 * outR, 'outboard-engine', 0.14)) {
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, s * outX, outY, outZ - 0.55, 0, 0, 0, 0.68 * outR, 0.64 * outR, 2.2 * outR);
        stamp(buckets.ceramic, bevelPlateGeo, s * outX, outY, outZ - 1.50 * outR, 0, 0, 0, 0.70 * outR, 0.54 * outR, 0.42 * outR);
        stamp(buckets.accent, bevelPlateGeo, s * outX, outY + 0.36 * outR, outZ - 0.45, 0, 0, 0, 0.32 * outR, 0.08 * outR, 1.40 * outR);
        const pylonSpan = Math.max(0.85, Math.abs(outX - wingtipPos.x * 0.56) + 0.55);
        stamp(buckets.ceramic, bevelPlateGeo, s * (outX - pylonSpan * 0.46), outY, outZ - 0.35, 0, 0, 0, pylonSpan, 0.22, 1.18);
        mainEngineAnchors.push({ x: s * outX, y: outY, z: outZ + 0.45 * outR, radius: outR, outboard: true });
      }
    }
  }

  // Plume shaders (volumetric Mach shock diamonds + turn-banking bend)
  const plumeOuterMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: CUSTOM_PLUME_VERT,
      fragmentShader: CUSTOM_PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 }, uPower: { value: 0.4 }, uCruise: { value: 0 },
        uColor: { value: thrusterColor.clone() }, uIsCore: { value: 0.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
        uExtent: { value: new THREE.Vector2(1, .48) },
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
      side: THREE.FrontSide,
      uniforms: {
        uTime: { value: 0 }, uPower: { value: 0.4 }, uCruise: { value: 0 },
        uColor: { value: thrusterColor.clone() }, uIsCore: { value: 1.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
        uExtent: { value: new THREE.Vector2(1, .48) },
      },
    }),
  );

  const plumeCoreGeo = new THREE.CylinderGeometry(0.04, 0.21, 1.0, 12, 5, true);
  plumeCoreGeo.rotateX(Math.PI / 2);
  plumeCoreGeo.translate(0, 0, 0.5);
  const plumeOuterGeo = new THREE.CylinderGeometry(0.08, 0.31, 1.0, 14, 5, true);
  plumeOuterGeo.rotateX(Math.PI / 2);
  plumeOuterGeo.translate(0, 0, 0.5);

  // Two static instance buffers per ship. Throttle only changes two uniforms.
  const jets = new THREE.InstancedMesh(plumeOuterGeo,plumeOuterMat,mainEngineAnchors.length);
  const cores = new THREE.InstancedMesh(plumeCoreGeo,plumeCoreMat,mainEngineAnchors.length);
  const jetMatrix = new THREE.Matrix4();
  let nozzleIndex = 0;
  jets.renderOrder = cores.renderOrder = 3;
  jets.name = 'Sillages'; cores.name = 'Chambres ioniques';
  const cowl=trackProto(new THREE.CylinderGeometry(.459,.483,.077,lightweight?12:24,1,true));
  cowl.rotateX(Math.PI/2);
  const lip=trackProto(new THREE.RingGeometry(.305,.362,lightweight?12:24));
  const clampCount = nacelleVariant === 1 ? 4 : nacelleVariant === 3 ? 6 : 3;

  for (const eng of mainEngineAnchors) {
    const r = eng.radius;
    stamp(buckets.engineMetal, mainNacelleGeo, eng.x, eng.y, eng.z - 0.48 * r, 0, 0, 0, r, r, r);
    stamp(buckets.ceramic, mainNozzleRingGeo, eng.x, eng.y, eng.z + 1.02 * r, 0, 0, 0, r, r, r);
    stamp(buckets.heatShield, mainNozzleInnerGeo, eng.x, eng.y, eng.z + 0.92 * r, 0, 0, 0, r, r, r);
    stamp(buckets.thermalRing, mainThermalRingGeo, eng.x, eng.y, eng.z + 1.05 * r, 0, 0, 0, r, r, r);
    stamp(buckets.auxGlow, mainCoreDiscGeo, eng.x, eng.y, eng.z + 0.88 * r, 0, 0, 0, r, r, 1);

    // Recessed rim and staggered thermal bands reuse existing material batches.
    stamp(buckets.engineMetal,lip,eng.x,eng.y,eng.z+1.084*r,0,0,0,r,r,r);
    for(let j=0;j<3;j++){
      stamp(j===1?buckets.heatShield:buckets.midArmor,cowl,eng.x,eng.y,eng.z+(.655+j*.105)*r,
        0,0,0,r*(1-j*.04),r*(1-j*.04),r);
    }
    // Style-specific nozzle hardware
    for (let k = 0; k < clampCount; k++) {
      const a = (k / clampCount) * Math.PI * 2 + Math.PI * 0.5;
      stamp(
        nacelleVariant === 3 ? buckets.engineMetal : buckets.accent,
        bevelPlateGeo,
        eng.x + Math.cos(a) * 0.46 * r,
        eng.y + Math.sin(a) * 0.46 * r,
        eng.z + 0.48 * r,
        0, 0, a,
        0.09 * r, (nacelleVariant === 3 ? 0.11 : 0.15) * r, (nacelleVariant === 3 ? 0.48 : 0.62) * r,
      );
    }
    if (nacelleVariant === 1) {
      // Blindé: upper & lower heavy blast deflector paddles
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, eng.x, eng.y + s * 0.48 * r, eng.z + 0.88 * r, s * -0.14, 0, 0, 0.58 * r, 0.08 * r, 0.52 * r);
      }
    } else if (nacelleVariant === 2) {
      // Vectoriel: twin lateral thrust-vectoring vanes
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, eng.x + s * 0.48 * r, eng.y, eng.z + 0.96 * r, 0, s * 0.18, 0, 0.08 * r, 0.44 * r, 0.62 * r);
      }
    } else if (nacelleVariant === 3) {
      // Quad-Ion: glowing secondary magnetic ion ring
      stamp(buckets.bayStrip, mainThermalRingGeo, eng.x, eng.y, eng.z + 0.72 * r, 0, 0, 0, r * 1.18, r * 1.18, r);
    }

    const outlet = eng.z+1.092*r;
    jets.setMatrixAt(nozzleIndex,jetMatrix.makeScale(.99*r,.99*r,3.35*r).setPosition(eng.x,eng.y,outlet));
    cores.setMatrixAt(nozzleIndex,jetMatrix.makeScale(.76*r,.76*r,2.38*r).setPosition(eng.x,eng.y,outlet));
    nozzleIndex++;
  }
  bodyRoot.add(jets,cores);
  const optics = engineOptics(bodyRoot, mainEngineAnchors.map(eng => ({
    x: eng.x, y: eng.y, z: eng.z + 1.22 * eng.radius, radius: .91 * eng.radius,
  })), thrusterColor);

  // Secondary rear sub-thrusters (checked against AABB registry; throttled on capital hulls!)
  const rearSubMax = compactDrive ? (thrLvl>=12?2:0) : Math.floor(thrLvl * (isMobile || isCapitalOpt ? 0.50 : 1.0));
  let placedRearSubs = 0;
  for (let i = 0; i < rearFaces.length && placedRearSubs < rearSubMax; i++) {
    const f = rearFaces[i];
    if (f.ix > midL - 1) continue;
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz + 1)) continue;
    const cx = cellCenterX(f.ix);
    const cy = cellCenterY(f.iy);
    const cz = cellCenterZ(f.iz) + DZ * 0.25;
    if (mainEngineAnchors.some((a) => Math.hypot(a.x - cx, a.y - cy) < a.radius * 0.66 + 0.22)) continue;
    const thresh = 0.72 - (thrLvl / DETAIL_MAX) * 0.44;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 13) < thresh) continue;
    if (!placeSymIfClear(cx, cy, cz, 0.16, 0.16, 0.26, 'sub-thruster', 0.05)) continue;

    addSubThruster(cx, cy, cz, 0.125, 0.34, 0, 0, 0);
    addSubThruster(-cx, cy, cz, 0.125, 0.34, 0, 0, 0);
    placedRearSubs += 2;
  }

  // Lateral RCS maneuvering pods (checked against AABB registry!)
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
    if (!placeSymIfClear(x, y, z, 0.18, 0.12, 0.12, 'rcs', 0.05)) continue;
    addSubThruster(x, y, z, 0.085, 0.22, 0, Math.PI * 0.5, 0);
    addSubThruster(-x, y, z, 0.085, 0.22, 0, -Math.PI * 0.5, 0);
    placedLat += 2;
  }

  // Forward retro-braking thrusters (checked against cockpit & AABB registry!)
  const frontMax = thrLvl >= 3 ? Math.floor(thrLvl * (isCapitalOpt ? 0.35 : 0.65)) : 0;
  let placedFront = 0;
  for (let i = 0; i < frontFaces.length && placedFront < frontMax; i++) {
    const f = frontFaces[i];
    if (f.ix > midL - 1) continue;
    const thresh = 0.82 - (thrLvl / DETAIL_MAX) * 0.42;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 41) < thresh) continue;
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (!isOcc(mirrorIx, f.iy, f.iz) || isOcc(mirrorIx, f.iy, f.iz - 1)) continue;
    const x = cellCenterX(f.ix);
    const y = cellCenterY(f.iy);
    const z = cellCenterZ(f.iz) - DZ * 0.32;
    if (!placeSymIfClear(x, y, z, 0.13, 0.13, 0.20, 'retro-thruster', 0.06)) continue;
    addSubThruster(x, y, z, 0.095, 0.24, 0, Math.PI, 0);
    addSubThruster(-x, y, z, 0.095, 0.24, 0, Math.PI, 0);
    placedFront += 2;
  }

  // Ventral hover / maneuvering sub-thrusters pointing downward (-Y, rx = +PI/2)
  const ventralThrMax = thrLvl >= 2 ? Math.min(6, Math.max(2, Math.floor(thrLvl * (isCapitalOpt ? 0.35 : 0.45)))) : 0;
  let placedVentralThr = 0;
  for (let i = 0; i < ventralFaces.length && placedVentralThr < ventralThrMax; i++) {
    const f = ventralFaces[i];
    if (f.ix < midR + 1) continue;
    if (f.iy !== bottomOccupiedIy(f.ix, f.iz)) continue;
    const mirrorIx = SHIP_GRID - 1 - f.ix;
    if (bottomOccupiedIy(mirrorIx, f.iz) !== f.iy) continue;
    const thresh = 0.80 - (thrLvl / DETAIL_MAX) * 0.42;
    if (detHash(f.ix, f.iy, f.iz, uSeed + 53) < thresh) continue;
    const x = cellCenterX(f.ix);
    const y = cellCenterY(f.iy) - DY * 0.40;
    const z = cellCenterZ(f.iz);
    if (!placeSymIfClear(x, y - 0.12, z, 0.18, 0.16, 0.18, 'ventral-thruster', 0.06)) continue;
    addSubThruster(x, y, z, 0.105, 0.24, Math.PI * 0.5, 0, 0);
    addSubThruster(-x, y, z, 0.105, 0.24, Math.PI * 0.5, 0, 0);
    placedVentralThr += 2;
  }

  // =========================================================================
  // 7. BLINDAGE, TRANCHÉES DE TUYAUX & RÉSERVOIRS CRYO (detailStyle modulated!)
  // =========================================================================
  const isIndustrial = detailStyle === 1;
  const isAero = detailStyle === 2;
  const isTactical = detailStyle === 3;
  const spineZ = Math.min(rearHullZ - 1.15, cockpitPos.z + Math.max(cLen * 0.92, seedRange(401, 2.05, 2.55)));
  const spineIz = Math.max(Math.floor(SHIP_GRID * 0.25), Math.min(SHIP_GRID - 4, Math.round(spineZ / DZ + (SHIP_GRID - 1) * 0.5)));
  const spineTopIy = topOccupiedIy(midL, spineIz);
  const spineY = spineTopIy >= 0 ? cellCenterY(spineTopIy) + DY * 0.36 : cockpitPos.y + 0.08;

  if (armLvl >= 1 && placeSymIfClear(0, spineY + 0.12, spineZ, 0.64, 0.18, 0.82, 'spine', 0.04)) {
    const humpW = isAero ? 0.78 : isIndustrial ? 1.12 : 0.94;
    const humpH = isAero ? 0.14 : isIndustrial ? 0.24 : 0.18;
    const humpL = isAero ? 1.85 : 1.55;
    stamp(buckets.midArmor, bevelPlateGeo, 0, spineY + 0.08, spineZ, 0, 0, 0, humpW, humpH, humpL);
    stamp(buckets.ceramic, bevelPlateGeo, 0, spineY + humpH * 1.1, spineZ + 0.12, 0, 0, 0, humpW * 0.72, 0.10, humpL * 0.64);
    for (const s of [-1, 1]) {
      stamp(buckets.accent, bevelPlateGeo, s * (humpW * 0.58), spineY + 0.06, spineZ - 0.15, 0, 0, 0, 0.11, 0.06, humpL * 0.92);
    }
  }

  // Raised beveled dorsal wing armor deck plates (zero overlap!)
  if (armLvl >= 2) {
    let platePairs = 0;
    const maxPlatePairs = Math.min(isMobile || isCapitalOpt ? 6 : 10, 1 + Math.floor(armLvl * (isIndustrial ? 0.72 : 0.62)));
    const stepZ = armLvl >= 11 && !isCapitalOpt ? 2 : 3;
    const stepX = armLvl >= 11 && !isCapitalOpt ? 2 : 3;
    const pzStart = Math.floor(SHIP_GRID * 0.25);
    const pzEnd = Math.floor(SHIP_GRID * 0.8);
    const pxStart = midR + 1;
    const pxEnd = Math.floor(SHIP_GRID * 0.88);
    for (let iz = pzStart; iz <= pzEnd && platePairs < maxPlatePairs; iz += stepZ) {
      for (let ix = pxStart; ix <= pxEnd && platePairs < maxPlatePairs; ix += stepX) {
        const ty = topOccupiedIy(ix, iz);
        if (ty < 0 || topOccupiedIy(ix - 1, iz) !== ty) continue;
        if (detHash(ix, ty, iz, uSeed + 411) < 0.32) continue;
        const px = cellCenterX(ix);
        const py = cellCenterY(ty) + DY * 0.44;
        const pz = cellCenterZ(iz);
        const pw = seedRange(420 + platePairs, 0.68, 1.02);
        const pd = seedRange(440 + platePairs, 0.64, 0.96);
        if (!placeSymIfClear(px, py + 0.04, pz, pw * 0.52, 0.09, pd * 0.52, 'armor-plate', 0.04)) continue;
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
    const pipeX = seedRange(451, 0.58, 0.76);
    if (placeSymIfClear(pipeX, spineY + 0.10, spineZ + 0.45, 0.10, 0.10, 1.15, 'spine-pipe', 0.03, new Set(['spine']))) {
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, conduitPipeGeo, s * pipeX, spineY + 0.10, spineZ + 0.45, 0, 0, 0, 1.15, 1.15, 2.25);
        for (const czOff of [-0.65, 0.25, 1.15]) {
          stamp(buckets.heatShield, pipeClampGeo, s * pipeX, spineY + 0.10, spineZ + 0.45 + czOff);
        }
      }
    }
    // Ventral precision docking collar + armored keel skids (dynamic grid center!)
    const dockIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 2, Math.round((minOccIz + maxOccIz) * 0.48)));
    const midBotIy = bottomOccupiedIy(midL, dockIz);
    if (midBotIy >= 0) {
      const bellyY = cellCenterY(midBotIy) - DY * 0.42;
      const dockZ = cellCenterZ(dockIz);
      if (placeSymIfClear(0, bellyY - 0.04, dockZ, 0.72, 0.14, 1.22, 'dock-collar', 0.04)) {
        stamp(buckets.engineMetal, dockRingGeo, 0, bellyY, dockZ);
        stamp(buckets.heatShield, dockSealGeo, 0, bellyY - 0.05, dockZ);
        for (const s of [-1, 1]) {
          stamp(buckets.midArmor, bevelPlateGeo, s * 0.62, bellyY + 0.04, dockZ + 0.55, 0, 0, 0, 0.16, 0.12, 2.15);
        }
      }
    }
  }

  // =========================================================================
  // 7B. SOUS-CHÂSSIS VENTRAL : PANNEAUX, SOUTES, TRAPPES & TUYAUX (zero overlap!)
  // =========================================================================
  if (armLvl >= 1) {
    // 1) Central Belly Cargo Bay (Soute ventrale principale avec trappes fendues et balisage)
    const souteCandFracs = [0.64, 0.34, 0.74];
    for (const zFrac of souteCandFracs) {
      const souteIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 2, Math.round(minOccIz + (maxOccIz - minOccIz) * zFrac)));
      const souteIy = bottomOccupiedIy(midL, souteIz);
      if (souteIy < 0 || bottomOccupiedIy(midR, souteIz) !== souteIy) continue;
      const souteY = cellCenterY(souteIy) - DY * 0.42;
      const souteZ = cellCenterZ(souteIz);
      if (!placeSymIfClear(0, souteY - 0.06, souteZ, 0.72, 0.14, 0.94, 'ventral-cargo', 0.05)) continue;
      // Outer recessed frame + dark cargo floor
      stamp(buckets.ceramic, bevelPlateGeo, 0, souteY, souteZ, 0, 0, 0, 1.36, 0.13, 1.78);
      stamp(buckets.heatShield, bevelPlateGeo, 0, souteY - 0.045, souteZ, 0, 0, 0, 1.12, 0.075, 1.50);
      // Twin armored split bay doors + hinge/latch ribs
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, s * 0.27, souteY - 0.075, souteZ, 0, 0, 0, 0.49, 0.065, 1.38);
        if (lightLvl >= 4) {
          stamp(buckets.bayStrip, bevelPlateGeo, s * 0.56, souteY - 0.065, souteZ, 0, 0, 0, 0.045, 0.032, 1.32);
        }
      }
      for (const hOff of [-0.46, 0, 0.46]) {
        stamp(buckets.engineMetal, bevelPlateGeo, 0, souteY - 0.095, souteZ + hOff, 0, 0, 0, 1.06, 0.042, 0.085);
      }
      stamp(buckets.accent, bevelPlateGeo, 0, souteY - 0.06, souteZ - 0.80, 0, 0, 0, 1.18, 0.055, 0.11);
      stamp(buckets.accent, bevelPlateGeo, 0, souteY - 0.06, souteZ + 0.80, 0, 0, 0, 1.18, 0.055, 0.11);
      break;
    }

    // 2) Symmetric Beveled Ventral Wing & Belly Armor Panels
    let vPlatePairs = 0;
    const maxVPlates = Math.min(isMobile || isCapitalOpt ? 6 : 10, 2 + Math.floor(armLvl * (isIndustrial ? 0.68 : 0.58)));
    const vpStepZ = armLvl >= 11 && !isCapitalOpt ? 2 : 3;
    const vpStepX = armLvl >= 11 && !isCapitalOpt ? 2 : 3;
    const vpZStart = Math.floor(SHIP_GRID * 0.22);
    const vpZEnd = Math.floor(SHIP_GRID * 0.82);
    const vpXStart = midR + 1;
    const vpXEnd = Math.floor(SHIP_GRID * 0.88);
    for (let iz = vpZStart; iz <= vpZEnd && vPlatePairs < maxVPlates; iz += vpStepZ) {
      for (let ix = vpXStart; ix <= vpXEnd && vPlatePairs < maxVPlates; ix += vpStepX) {
        const by = bottomOccupiedIy(ix, iz);
        if (by < 0 || bottomOccupiedIy(ix - 1, iz) !== by) continue;
        if (detHash(ix, by, iz, uSeed + 467) < 0.28) continue;
        const px = cellCenterX(ix);
        const py = cellCenterY(by) - DY * 0.44;
        const pz = cellCenterZ(iz);
        const pw = seedRange(470 + vPlatePairs, 0.66, 1.00);
        const pd = seedRange(490 + vPlatePairs, 0.62, 0.94);
        if (!placeSymIfClear(px, py - 0.04, pz, pw * 0.52, 0.09, pd * 0.52, 'ventral-plate', 0.04)) continue;
        for (const s of [-1, 1]) {
          stamp(buckets.midArmor, bevelPlateGeo, s * px, py, pz, 0, 0, 0, pw, 0.09, pd);
          if (vPlatePairs % 2 === 0) {
            stamp(buckets.accent, bevelPlateGeo, s * px, py - 0.055, pz - pd * 0.24, 0, 0, 0, pw * 0.82, 0.045, 0.14);
          } else {
            stamp(buckets.ceramic, bevelPlateGeo, s * px, py - 0.05, pz + pd * 0.14, 0, 0, 0, pw * 0.64, 0.05, pd * 0.46);
          }
        }
        vPlatePairs += 1;
      }
    }
  }

  // 3) Ventral Wing Service Hatches (Trappes d'accès & soutes latérales)
  if (armLvl >= 3) {
    let hatchPairs = 0;
    const maxHatches = Math.min(isMobile || isCapitalOpt ? 3 : 5, 1 + Math.floor(armLvl * 0.35));
    const hZStart = Math.floor(SHIP_GRID * 0.28);
    const hZEnd = Math.floor(SHIP_GRID * 0.78);
    const hXStart = midR + 1;
    const hXEnd = Math.floor(SHIP_GRID * 0.82);
    for (let iz = hZStart; iz <= hZEnd && hatchPairs < maxHatches; iz += 2) {
      for (let ix = hXStart; ix <= hXEnd && hatchPairs < maxHatches; ix += 2) {
        const by = bottomOccupiedIy(ix, iz);
        if (by < 0 || bottomOccupiedIy(ix - 1, iz) !== by) continue;
        if (detHash(ix, by, iz, uSeed + 483) < 0.45) continue;
        const hx = cellCenterX(ix);
        const hy = cellCenterY(by) - DY * 0.44;
        const hz = cellCenterZ(iz);
        if (!placeSymIfClear(hx, hy - 0.05, hz, 0.34, 0.09, 0.38, 'ventral-hatch', 0.04)) continue;
        for (const s of [-1, 1]) {
          stamp(buckets.ceramic, bevelPlateGeo, s * hx, hy, hz, 0, 0, 0, 0.60, 0.085, 0.68);
          stamp(buckets.midArmor, bevelPlateGeo, s * hx, hy - 0.04, hz, 0, 0, 0, 0.46, 0.06, 0.52);
          stamp(buckets.engineMetal, bevelPlateGeo, s * hx, hy - 0.065, hz - 0.16, 0, 0, 0, 0.36, 0.036, 0.07);
          stamp(buckets.accent, bevelPlateGeo, s * hx, hy - 0.062, hz + 0.20, 0, 0, 0, 0.26, 0.035, 0.06);
        }
        hatchPairs += 1;
      }
    }

    // 4) Exposed Ventral Titanium Coolant Pipes & Clamps flanking the lower keel
    const vPipeIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 2, Math.round(minOccIz + (maxOccIz - minOccIz) * 0.55)));
    const vPipeX = seedRange(455, 0.78, 1.02);
    const vPipeIx = Math.max(midR + 1, Math.min(SHIP_GRID - 2, Math.round(vPipeX / DX + centerFloat)));
    const vPipeIy = bottomOccupiedIy(vPipeIx, vPipeIz);
    if (vPipeIy >= 0) {
      const vPipeY = cellCenterY(vPipeIy) - DY * 0.46;
      const vPipeZ = cellCenterZ(vPipeIz);
      if (placeSymIfClear(vPipeX, vPipeY - 0.05, vPipeZ, 0.11, 0.11, 1.08, 'ventral-pipe', 0.04)) {
        for (const s of [-1, 1]) {
          stamp(buckets.engineMetal, conduitPipeGeo, s * vPipeX, vPipeY - 0.04, vPipeZ, 0, 0, 0, 1.18, 1.18, 2.08);
          for (const czOff of [-0.66, 0, 0.66]) {
            stamp(buckets.heatShield, pipeClampGeo, s * vPipeX, vPipeY - 0.04, vPipeZ + czOff);
          }
          stamp(buckets.accent, bevelPlateGeo, s * vPipeX, vPipeY - 0.02, vPipeZ - 1.04, 0, 0, 0, 0.13, 0.12, 0.12);
        }
      }
    }
  }

  // 5) Ventral Under-Wing Trailing Conduit Trenches (mirror quality of dorsal trenches)
  if (armLvl >= 7 || (isIndustrial && armLvl >= 4)) {
    const vTrSpan = Math.min(1.95, Math.max(0.95, wingtipPos.x * 0.48));
    const vTrX = Math.max(1.25, wingtipPos.x * 0.48);
    const vTrZ = Math.min(maxRearZ - 0.45, wingtipPos.z + 0.55);
    const vTrIx = Math.max(midR + 1, Math.min(SHIP_GRID - 2, Math.round(vTrX / DX + centerFloat)));
    const vTrIz = Math.max(minOccIz + 1, Math.min(maxOccIz - 1, Math.round(vTrZ / DZ + centerFloat)));
    const vTrIy = bottomOccupiedIy(vTrIx, vTrIz);
    if (vTrIy >= 0) {
      const vTrY = cellCenterY(vTrIy) - DY * 0.44;
      const vTrYaw = seedRange(462, 0.12, 0.24);
      if (placeSymIfClear(vTrX, vTrY - 0.06, vTrZ, vTrSpan * 0.50, 0.16, 0.22, 'ventral-trench', 0.05)) {
        for (const s of [-1, 1]) {
          stamp(buckets.ceramic, bevelPlateGeo, s * vTrX, vTrY, vTrZ, 0, s * -vTrYaw, 0, vTrSpan, 0.22, 0.16);
          stamp(
            buckets.engineMetal,
            conduitPipeGeo,
            s * vTrX,
            vTrY - 0.09,
            vTrZ + 0.08,
            0,
            Math.PI * 0.5 - s * vTrYaw,
            0,
            1.15, 1.15, vTrSpan * 0.92,
          );
          for (const rxFrac of [-0.34, 0, 0.34]) {
            stamp(
              buckets.heatShield,
              bevelPlateGeo,
              s * (vTrX + rxFrac * vTrSpan),
              vTrY - 0.07,
              vTrZ + 0.06,
              0, s * -vTrYaw, 0,
              0.09, 0.18, 0.22,
            );
          }
          stamp(buckets.accent, pipeClampGeo, s * (vTrX + 0.28), vTrY - 0.09, vTrZ + 0.08);
        }
      }
    }
  }

  // ULTRA (>= 8) or Industriel (>= 5): Exposed Rear Trailing-Edge Conduit Trenches + Stern Cryogenic Tanks!
  if (armLvl >= 8 || (isIndustrial && armLvl >= 5)) {
    const trenchSpan = Math.min(2.1, Math.max(1.0, wingtipPos.x * 0.52));
    const trenchX = Math.max(1.30, wingtipPos.x * 0.48);
    const trenchZ = Math.min(maxRearZ - 0.35, wingtipPos.z + 0.75);
    const trenchY = wingtipPos.y + 0.04;
    const trenchYaw = seedRange(461, 0.14, 0.26);

    if (placeSymIfClear(trenchX, trenchY, trenchZ, trenchSpan * 0.52, 0.24, 0.22, 'trench', 0.06)) {
      for (const s of [-1, 1]) {
        stamp(buckets.ceramic, bevelPlateGeo, s * trenchX, trenchY, trenchZ, 0, s * -trenchYaw, 0, trenchSpan, 0.34, 0.15);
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
        stamp(buckets.midArmor, bevelPlateGeo, s * (trenchX - 0.22), trenchY + 0.02, trenchZ + 0.14, 0, s * -trenchYaw, 0, 0.34, 0.22, 0.20);
        stamp(buckets.accent, pipeClampGeo, s * (trenchX + 0.32), trenchY + 0.095, trenchZ + 0.13);
        if (lightLvl >= 6) {
          stamp(buckets.bayStrip, ledPipGeo, s * (trenchX - 0.22), trenchY + 0.06, trenchZ + 0.26);
        }
      }
    }

    // Twin vertical cryogenic fuel tanks tucked neatly at stern cheeks (only if clear of engines!)
    const tankZ = Math.max(spineZ + 1.15, maxRearZ - 0.72);
    const tankOrient = isIndustrial ? 0 : seedInt(470, 2);
    const tx = 1.02;
    const ty = sternCenterY + 0.26;
    if (placeSymIfClear(tx, ty, tankZ, 0.24, 0.42, 0.24, 'cryo-tank', 0.08)) {
      for (const s of [-1, 1]) {
        const sx = s * tx;
        const rx = tankOrient === 1 ? 0.35 : 0;
        stamp(buckets.engineMetal, tankCylGeo, sx, ty, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
        stamp(buckets.ceramic, tankCapGeo, sx, ty + 0.24, tankZ, 0, 0, 0, 1.08, 1.08, 1.08);
        stamp(buckets.ceramic, tankCapGeo, sx, ty - 0.24, tankZ, 0, 0, 0, 1.08, 1.08, 1.08);
        stamp(buckets.accent, tankBandGeo, sx, ty + 0.11, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
        stamp(buckets.heatShield, tankBandGeo, sx, ty - 0.11, tankZ, rx, 0, 0, 1.08, 1.08, 1.08);
        stamp(buckets.ceramic, bevelPlateGeo, s * (tx - 0.18), ty, tankZ - 0.22, 0, 0, 0, 0.24, 0.56, 0.62);
      }
    }
  }

  // ULTRA (>= 11): Leading-edge thermal spars, diagonal truss struts & flank cryo tank pods
  if (armLvl >= 11) {
    const fx = Math.min(wingtipPos.x * 0.60, 2.25);
    const fy = wingtipPos.y + 0.28;
    const fz = wingtipPos.z - 0.18;
    if (placeSymIfClear(fx, fy, fz, 0.22, 0.22, 0.52, 'flank-tank', 0.06)) {
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, tankCylGeo, s * fx, fy, fz, Math.PI * 0.5, 0, 0, 0.95, 1.42, 0.95);
        stamp(buckets.accent, tankBandGeo, s * fx, fy, fz - 0.18, 0, 0, 0, 0.98, 0.98, 0.98);
        stamp(buckets.heatShield, tankBandGeo, s * fx, fy, fz + 0.18, 0, 0, 0, 0.98, 0.98, 0.98);
      }
    }
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * (wingtipPos.x * 0.54), wingtipPos.y + 0.16, wingtipPos.z - 1.15, 0, s * -0.34, s * -0.14, Math.min(2.0, wingtipPos.x * 0.60), 0.18, 0.22);
      stamp(buckets.ceramic, bevelPlateGeo, s * 0.92, spineY - 0.28, spineZ + 0.15, 0, 0, 0, 0.26, 0.48, 1.55);
      stamp(buckets.engineMetal, conduitPipeGeo, s * (wingtipPos.x * 0.44), wingtipPos.y - 0.34, wingtipPos.z + 0.2, 0, s * -0.22, s * -1.26, 1.45, 1.45, 1.38);
    }
  }

  // ULTRA (>= 14): Armored stern bulkhead frame (only if central stern is clear of engines!)
  if (armLvl >= 14 && placeSymIfClear(0, sternCenterY + 0.48, maxRearZ + 0.04, 0.72, 0.28, 0.18, 'stern-bulkhead', 0.05)) {
    stamp(buckets.ceramic, bevelPlateGeo, 0, sternCenterY + 0.48, maxRearZ + 0.04, 0, 0, 0, 1.38, 0.54, 0.32);
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, boltFlangeGeo, s * 0.56, spineY + 0.16, spineZ + 1.05, Math.PI * 0.5, 0, 0, 0.70, 0.70, 0.70);
      stamp(buckets.midArmor, bevelPlateGeo, s * 1.15, spineY + 0.05, spineZ + 0.85, 0, 0, 0, 0.36, 0.24, 0.42);
    }
  }

  // =========================================================================
  // 8. BRANCHES D'AILES, DÉRIVES V, FOURCHES X & CANARDS (zero overlap!)
  // =========================================================================
  const finSweepBias = (isAero ? 1.24 : isTactical ? 0.92 : 1.0) * seedRange(501, 0.86, 1.18);
  const vWingCant = seedRange(502, isAero ? 0.38 : 0.52, isAero ? 0.58 : 0.76);

  if (finLvl >= 1) {
    const wingletR = trackProto(createSweptFinGeo(1.02 * finSweepBias, 1.32, 0.62, 0.42, 0.11, 1));
    const wingletL = trackProto(createSweptFinGeo(1.02 * finSweepBias, 1.32, 0.62, 0.42, 0.11, -1));
    stamp(buckets.primary, wingletR, wingtipPos.x - 0.12, wingtipPos.y, wingtipPos.z, 0, 0, 0.96);
    stamp(buckets.primary, wingletL, -wingtipPos.x + 0.12, wingtipPos.y, wingtipPos.z, 0, 0, -0.96);
    reserveBox(wingtipPos.x + 0.22, wingtipPos.y + 0.32, wingtipPos.z + 0.12, 0.35, 0.48, 0.68, 'winglet');
    reserveBox(-wingtipPos.x - 0.22, wingtipPos.y + 0.32, wingtipPos.z + 0.12, 0.35, 0.48, 0.68, 'winglet');
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * (wingtipPos.x - 0.04), wingtipPos.y, wingtipPos.z + 0.12, 0, 0, 0, 0.24, 0.24, 1.28);
      stamp(buckets.accent, bevelPlateGeo, s * (wingtipPos.x + 0.42), wingtipPos.y + 0.52, wingtipPos.z + 0.34, 0, 0, s * 0.96, 0.16, 0.16, 0.82);
    }
  }

  if (finLvl >= 4) {
    const vSpan = 1.44 * seedRange(505, 0.92, 1.16);
    const vZ = Math.min(maxRearZ - 0.72, spineZ + 0.85);
    const vX = Math.max(0.84, Math.min(maxRightX * 0.48, 0.96));
    if (placeSymIfClear(vX + 0.45, spineY + 0.52, vZ + 0.22, 0.58, 0.56, 0.68, 'v-wing', 0.05, new Set(['spine', 'spine-pipe']))) {
      const vWingR = trackProto(createSweptFinGeo(vSpan, 1.42, 0.84, 0.52 * finSweepBias, 0.11, 1));
      const vWingL = trackProto(createSweptFinGeo(vSpan, 1.42, 0.84, 0.52 * finSweepBias, 0.11, -1));
      stamp(buckets.primary, vWingR, vX, spineY + 0.08, vZ, 0, 0, vWingCant);
      stamp(buckets.primary, vWingL, -vX, spineY + 0.08, vZ, 0, 0, -vWingCant);

      for (const s of [-1, 1]) {
        const cosC = Math.cos(vWingCant);
        const sinC = Math.sin(vWingCant);
        stamp(buckets.ceramic, bevelPlateGeo, s * vX, spineY + 0.08, vZ + 0.12, 0, 0, s * vWingCant, 0.26, 0.22, 1.22);
        stamp(buckets.midArmor, bevelPlateGeo, s * (vX + cosC * vSpan * 0.48), spineY + 0.08 + sinC * vSpan * 0.48, vZ + 0.32, 0, s * -0.22, s * vWingCant, 0.70, 0.18, 0.46);
        stamp(buckets.ceramic, bevelPlateGeo, s * (vX + cosC * vSpan), spineY + 0.08 + sinC * vSpan, vZ + 0.54, 0, 0, s * vWingCant, 0.18, 0.18, 0.94);
        stamp(buckets.accent, bevelPlateGeo, s * (vX + cosC * vSpan), spineY + 0.18 + sinC * vSpan, vZ + 0.54, 0, 0, s * vWingCant, 0.14, 0.06, 0.68);
        if (lightLvl >= 8) {
          stamp(s === -1 ? buckets.navPort : buckets.navStbd, ledPipGeo, s * (vX + cosC * vSpan), spineY + 0.08 + sinC * vSpan, vZ + 1.02);
        }
      }
    }
  }

  if (finLvl >= 7) {
    const canardZ = Math.min(cockpitPos.z - 0.55, nosePos.z + 2.15);
    const canardIz = Math.max(2, Math.min(SHIP_GRID - 2, Math.round(canardZ / DZ + (SHIP_GRID - 1) * 0.5)));
    let canardX = 0.72;
    for (let ix = SHIP_GRID - 1; ix >= midR; ix--) {
      if (topOccupiedIy(ix, canardIz) >= 0) {
        canardX = Math.max(0.62, cellCenterX(ix) - 0.08);
        break;
      }
    }
    if (placeSymIfClear(canardX + 0.48, nosePos.y + 0.04, canardZ + 0.18, 0.52, 0.12, 0.42, 'canard', 0.06)) {
      const canardR = trackProto(createSweptFinGeo(1.04 * finSweepBias, 0.84, 0.38, 0.34, 0.08, 1));
      const canardL = trackProto(createSweptFinGeo(1.04 * finSweepBias, 0.84, 0.38, 0.34, 0.08, -1));
      stamp(buckets.midArmor, canardR, canardX, nosePos.y + 0.04, canardZ, 0, 0, -0.14);
      stamp(buckets.midArmor, canardL, -canardX, nosePos.y + 0.04, canardZ, 0, 0, 0.14);
    }
    if (placeSymIfClear(0.96, cockpitPos.y + 0.12, cockpitPos.z + 0.72, 0.10, 0.18, 0.28, 'cheek-fin', 0.05)) {
      for (const s of [-1, 1]) {
        stamp(buckets.midArmor, bevelPlateGeo, s * 0.96, cockpitPos.y + 0.12, cockpitPos.z + 0.72, 0.18, s * -0.25, s * -0.56, 0.07, 0.28, 0.52);
      }
    }
  }

  // ULTRA (>= 10): Outer Main-Wing Extension Branches (clear of outboard engines!)
  if (finLvl >= 10) {
    const extSpan = seedRange(510, 1.25, 1.85);
    const extDihedral = seedRange(511, -0.16, 0.18);
    if (placeSymIfClear(wingtipPos.x + extSpan * 0.5, wingtipPos.y, wingtipPos.z + 0.18, extSpan * 0.52, 0.22, 0.78, 'ext-wing', 0.04, new Set(['winglet']))) {
      const extWingR = trackProto(createSweptFinGeo(extSpan, 1.50, 0.70, 0.65 * finSweepBias, 0.15, 1));
      const extWingL = trackProto(createSweptFinGeo(extSpan, 1.50, 0.70, 0.65 * finSweepBias, 0.15, -1));
      stamp(buckets.primary, extWingR, wingtipPos.x - 0.22, wingtipPos.y - 0.04, wingtipPos.z - 0.12, 0, 0, extDihedral);
      stamp(buckets.primary, extWingL, -wingtipPos.x + 0.22, wingtipPos.y - 0.04, wingtipPos.z - 0.12, 0, 0, -extDihedral);

      const tipX = wingtipPos.x - 0.22 + Math.cos(extDihedral) * extSpan;
      const tipY = wingtipPos.y - 0.04 + Math.sin(extDihedral) * extSpan;
      const tipZ = wingtipPos.z + 0.54 * finSweepBias;
      for (const s of [-1, 1]) {
        stamp(buckets.ceramic, bevelPlateGeo, s * tipX, tipY, tipZ, 0, 0, 0, 0.24, 0.24, 1.34);
        stamp(buckets.accent, bevelPlateGeo, s * tipX, tipY + 0.14, tipZ, 0, 0, 0, 0.20, 0.07, 0.92);
        stamp(buckets.midArmor, bevelPlateGeo, s * (wingtipPos.x + extSpan * 0.45), tipY + 0.08, tipZ - 0.15, 0, s * -0.25, s * extDihedral, extSpan * 0.50, 0.19, 0.54);
        if (lightLvl >= 6) {
          stamp(s === -1 ? buckets.navPort : buckets.navStbd, bulbGeo, s * (tipX + 0.14), tipY, tipZ - 0.56);
        }
      }
    }
  }

  // ULTRA (>= 13): Lower Ventral X-Fork Stabilizer Blades + Mid-Wing Vertical Fences
  if (finLvl >= 13) {
    const forkAngle = -seedRange(515, 0.56, 0.80);
    const keelY = sternCenterY - 0.36;
    if (placeSymIfClear(0.95, keelY - 0.35, maxRearZ - 1.15, 0.48, 0.48, 0.62, 'x-fork', 0.06)) {
      const forkR = trackProto(createSweptFinGeo(1.24, 1.22, 0.56, 0.54, 0.10, 1));
      const forkL = trackProto(createSweptFinGeo(1.24, 1.22, 0.56, 0.54, 0.10, -1));
      stamp(buckets.ceramic, forkR, 0.64, keelY, maxRearZ - 1.15, 0, 0, forkAngle);
      stamp(buckets.ceramic, forkL, -0.64, keelY, maxRearZ - 1.15, 0, 0, -forkAngle);
    }

    const fenceX = Math.max(1.45, wingtipPos.x * 0.62);
    if (placeSymIfClear(fenceX, wingtipPos.y + 0.42, wingtipPos.z + 0.08, 0.12, 0.38, 0.65, 'wing-fence', 0.06)) {
      const fenceR = trackProto(createSweptFinGeo(0.68, 1.32, 0.60, 0.34, 0.08, 1));
      const fenceL = trackProto(createSweptFinGeo(0.68, 1.32, 0.60, 0.34, 0.08, -1));
      stamp(buckets.midArmor, fenceR, fenceX, wingtipPos.y + 0.12, wingtipPos.z + 0.08, 0, 0, 1.45);
      stamp(buckets.midArmor, fenceL, -fenceX, wingtipPos.y + 0.12, wingtipPos.z + 0.08, 0, 0, -1.45);
    }
  }

  // =========================================================================
  // 9. TOURELLES, RADAR & ANTENNES (strictly clear of cockpit & each other!)
  // =========================================================================
  const asymWhipSide = seedFloat(601) > 0.5 ? -1 : 1;

  if (antLvl >= 1 && placeSymIfClear(0, nosePos.y, nosePos.z - 0.35, 0.14, 0.12, 0.68, 'pitot', 0.04)) {
    stamp(buckets.engineMetal, pitotGeo, 0, nosePos.y, nosePos.z - 0.45);
    stamp(buckets.ceramic, bevelPlateGeo, 0, nosePos.y, nosePos.z + 0.25, 0, 0, 0, 0.18, 0.16, 0.32);
  }

  if (antLvl >= 4) {
    // Dorsal circular radar turret drum — try candidate spots aft of the cockpit until completely clear!
    const dishCandidates = [
      spineZ - 0.15,
      cockpitPos.z + cLen * 0.85 + 0.72,
      spineZ + 0.75,
    ];
    for (const dzCand of dishCandidates) {
      const clampedZ = Math.min(rearHullZ - 0.9, dzCand);
      const dishIz = Math.max(4, Math.min(SHIP_GRID - 4, Math.round(clampedZ / DZ + (SHIP_GRID - 1) * 0.5)));
      const dishIy = topOccupiedIy(midL, dishIz);
      const dishY = (dishIy >= 0 ? cellCenterY(dishIy) + DY * 0.46 : spineY + 0.18) + 0.14;
      if (placeSymIfClear(0, dishY + 0.08, clampedZ, 0.46, 0.22, 0.46, 'radar-dish', 0.06, new Set(['spine']))) {
        stamp(buckets.ceramic, dishBaseGeo, 0, dishY, clampedZ);
        stamp(buckets.engineMetal, dishHubGeo, 0, dishY + 0.11, clampedZ);
        stamp(buckets.engineMetal, dishRimGeo, 0, dishY + 0.06, clampedZ);
        break;
      }
    }

    // Swept dorsal comms mast offset cleanly to the side away from the radar dish!
    const mx = -asymWhipSide * 0.56;
    const my = spineY + 0.26;
    const mz = spineZ + 0.55;
    if (placeSymIfClear(mx, my + 0.26, mz + 0.08, 0.18, 0.36, 0.22, 'comms-mast', 0.08)) {
      stamp(buckets.ceramic, bevelPlateGeo, mx, my, mz, 0, 0, 0, 0.16, 0.10, 0.26);
      stamp(buckets.engineMetal, mastWhipGeo, mx, my + 0.32, mz + 0.1, 0.28, 0, 0, 1.0, 0.65, 1.0);
      stamp(buckets.accent, bevelPlateGeo, mx, my + 0.58, mz + 0.20, 0, 0, 0, 0.34, 0.04, 0.06);
    }
  }

  if (antLvl >= 7) {
    // Asymmetric aft whip antenna placed cleanly away from mast & radar dish
    const wx = asymWhipSide * 0.68;
    const wz = spineZ + 0.85;
    if (placeSymIfClear(wx, spineY + 0.62, wz + 0.18, 0.14, 0.58, 0.26, 'whip-ant', 0.08)) {
      stamp(buckets.engineMetal, mastWhipGeo, wx, spineY + 0.56, wz, 0.32, 0, -asymWhipSide * 0.14, 0.9, 1.24, 0.9);
      stamp(buckets.bayStrip, bulbGeo, wx + asymWhipSide * 0.09, spineY + 1.15, wz + 0.21, 0, 0, 0, 0.55, 0.55, 0.55);
    }
    // Blade antennas placed well aft of radar drum (never clipping into it!)
    const bladeZ = spineZ + 1.25;
    if (placeSymIfClear(0.58, spineY + 0.26, bladeZ, 0.08, 0.20, 0.14, 'blade-ant', 0.08)) {
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, bladeAntGeo, s * 0.58, spineY + 0.24, bladeZ, 0.2, 0, 0);
      }
    }
  }

  // ULTRA (>= 9) or Tactique (>= 6): Twin Dorsal Wing-Shoulder Sensor/Point-Defense Turrets
  if (antLvl >= 9 || (isTactical && antLvl >= 6)) {
    const tIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 2, Math.round(seedRange(610, SHIP_GRID * 0.36, SHIP_GRID * 0.62))));
    const tIx = Math.max(midR + 2, Math.min(SHIP_GRID - 2, Math.round(seedRange(611, midR + 2, SHIP_GRID * 0.76))));
    const tIy = topOccupiedIy(tIx, tIz);
    const tx = tIy >= 0 ? cellCenterX(tIx) : Math.min(wingtipPos.x * 0.55, 1.85);
    const ty = tIy >= 0 ? cellCenterY(tIy) + DY * 0.46 : spineY - 0.12;
    const tz = tIy >= 0 ? cellCenterZ(tIz) : spineZ;
    if (placeSymIfClear(tx, ty + 0.16, tz, 0.36, 0.28, 0.42, 'sensor-turret', 0.08)) {
      addSensorTurret(tx, ty, tz, 0.92, false);
      addSensorTurret(-tx, ty, tz, 0.92, false);
    }
  }

  // Ventral Belly Sensor/Point-Defense Turret (from antLvl >= 5) + Wing-Root Ventral Turrets + Forward Whiskers
  if (antLvl >= 5) {
    const bellyIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 3, Math.round(minOccIz + (maxOccIz - minOccIz) * 0.42)));
    const botIy = bottomOccupiedIy(midL, bellyIz);
    if (botIy >= 0) {
      const by = cellCenterY(botIy) - DY * 0.46;
      const bz = cellCenterZ(bellyIz);
      if (placeSymIfClear(0, by - 0.18, bz, 0.38, 0.26, 0.44, 'belly-turret', 0.08)) {
        addSensorTurret(0, by, bz, 1.0, true);
      }
    }
  }
  if (antLvl >= 9) {
    const btIz = Math.max(minOccIz + 2, Math.min(maxOccIz - 2, Math.round(seedRange(614, SHIP_GRID * 0.38, SHIP_GRID * 0.64))));
    const btIx = Math.max(midR + 2, Math.min(SHIP_GRID - 2, Math.round(seedRange(615, midR + 2, SHIP_GRID * 0.74))));
    const btIy = bottomOccupiedIy(btIx, btIz);
    if (btIy >= 0) {
      const bx = cellCenterX(btIx);
      const by = cellCenterY(btIy) - DY * 0.46;
      const bz = cellCenterZ(btIz);
      if (placeSymIfClear(bx, by - 0.16, bz, 0.34, 0.26, 0.42, 'ventral-sensor-turret', 0.08)) {
        addSensorTurret(bx, by, bz, 0.88, true);
        addSensorTurret(-bx, by, bz, 0.88, true);
      }
    }
  }
  if (antLvl >= 12) {
    if (placeSymIfClear(0.48, nosePos.y - 0.04, nosePos.z + 0.45, 0.10, 0.08, 0.48, 'whiskers', 0.05)) {
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, pitotGeo, s * 0.48, nosePos.y - 0.04, nosePos.z + 0.45, 0, 0, 0, 0.65, 0.65, 0.68);
      }
    }
  }

  // ULTRA (>= 14): Aft Dorsal Heavy Sensor Turret (strictly clear of radar dish & v-wing!)
  if (antLvl >= 14) {
    const aftZ = Math.min(rearHullZ - 1.15, spineZ + 1.55);
    if (placeSymIfClear(0, spineY + 0.34, aftZ, 0.42, 0.32, 0.48, 'aft-turret', 0.08)) {
      addSensorTurret(0, spineY + 0.22, aftZ, 1.04, false);
    }
  }

  // =========================================================================
  // 10. VENTS, OUÏES & RADIATEURS (zero overlap with engines/cockpit/lights!)
  // =========================================================================
  if (ventLvl >= 1) {
    const vZ = Math.max(cockpitPos.z + cLen * 0.72, spineZ - 0.75);
    if (placeSymIfClear(0.58, spineY + 0.11, vZ, 0.20, 0.12, 0.12, 'dorsal-vent', 0.05, new Set(['spine']))) {
      for (const s of [-1, 1]) {
        addLouverVent(s * 0.58, spineY + 0.11, vZ, 0.36, 0.15, 0.14, 3, -0.35, 0, 0);
      }
    }
  }
  if (ventLvl >= 4) {
    // Stern horizontal radiator grill — only placed if clear of main engines!
    if (placeSymIfClear(0, sternCenterY + 0.48, maxRearZ + 0.18, 0.56, 0.20, 0.12, 'stern-vent', 0.06)) {
      addLouverVent(0, sternCenterY + 0.48, maxRearZ + 0.18, 1.04, 0.36, 0.14, 5, 0, 0, 0);
      stamp(buckets.ceramic, bevelPlateGeo, 0, sternCenterY + 0.48, maxRearZ + 0.25, 0, 0, 0, 0.08, 0.38, 0.14);
    }
    // Ventral cooling louver vents / heat sinks on underside hull panels
    const botVentMax = Math.min(isMobile || isCapitalOpt ? 4 : 6, Math.max(2, Math.floor((ventLvl - 2) * 0.55)));
    let botVents = 0;
    for (let i = 0; i < ventralFaces.length && botVents < botVentMax; i++) {
      const f = ventralFaces[i];
      if (f.ix < midR + 1 || f.iz < wingZMin || f.iz > wingZMax) continue;
      if (f.iy !== bottomOccupiedIy(f.ix, f.iz)) continue;
      if (detHash(f.ix, f.iy, f.iz, uSeed + 79) < 0.84 - (ventLvl / DETAIL_MAX) * 0.24) continue;
      const x = cellCenterX(f.ix);
      const y = cellCenterY(f.iy) - DY * 0.44;
      const z = cellCenterZ(f.iz);
      if (!placeSymIfClear(x, y - 0.06, z, 0.24, 0.10, 0.29, 'ventral-vent', 0.06)) continue;
      addLouverVent(x, y, z, 0.44, 0.54, 0.12, 4, Math.PI * 0.5, 0, 0);
      addLouverVent(-x, y, z, 0.44, 0.54, 0.12, 4, Math.PI * 0.5, 0, 0);
      botVents += 2;
    }
  }
  if (ventLvl >= 6) {
    const sideVentMax = Math.min(8, Math.floor(ventLvl * 0.55));
    let sideVents = 0;
    for (let i = 0; i < sideFaces.length && sideVents < sideVentMax; i++) {
      const f = sideFaces[i];
      if (f.side !== 1 || f.iz < wingZMin || f.iz > wingZMax) continue;
      if (detHash(f.ix, f.iy, f.iz, uSeed + 61) < 0.84 - (ventLvl / DETAIL_MAX) * 0.3) continue;
      const x = cellCenterX(f.ix) + DX * 0.38;
      const y = cellCenterY(f.iy);
      const z = cellCenterZ(f.iz);
      if (!placeSymIfClear(x, y, z, 0.10, 0.15, 0.28, 'side-vent', 0.06)) continue;
      addLouverVent(x, y, z, 0.50, 0.26, 0.10, 3, 0, Math.PI * 0.5, 0);
      addLouverVent(-x, y, z, 0.50, 0.26, 0.10, 3, 0, -Math.PI * 0.5, 0);
      sideVents += 2;
    }
  }
  if (ventLvl >= 9) {
    const topVentMax = Math.min(8, Math.floor((ventLvl - 6) * 0.9));
    let topVents = 0;
    for (let i = 0; i < dorsalFaces.length && topVents < topVentMax; i++) {
      const f = dorsalFaces[i];
      if (f.ix < midR + 1 || f.iz < wingZMin || f.iz > wingZMax) continue;
      if (detHash(f.ix, f.iy, f.iz, uSeed + 73) < 0.85 - (ventLvl / DETAIL_MAX) * 0.22) continue;
      const x = cellCenterX(f.ix);
      const y = cellCenterY(f.iy) + DY * 0.44;
      const z = cellCenterZ(f.iz);
      if (!placeSymIfClear(x, y + 0.06, z, 0.24, 0.10, 0.29, 'top-vent', 0.06)) continue;
      addLouverVent(x, y, z, 0.44, 0.54, 0.12, 4, -Math.PI * 0.5, 0, 0);
      addLouverVent(-x, y, z, 0.44, 0.54, 0.12, 4, -Math.PI * 0.5, 0, 0);
      topVents += 2;
    }
  }
  if (ventLvl >= 12) {
    if (placeSymIfClear(0.92, spineY + 0.08, spineZ + 0.55, 0.22, 0.18, 0.58, 'heatsink', 0.06)) {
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
  }

  // =========================================================================
  // 11. ÉCLAIRAGES, FEUX DE POUPE & BALISES (clear of solid vents/engines!)
  // =========================================================================
  let strobeSpriteMat: THREE.SpriteMaterial | null = null;
  if (lightLvl >= 1) {
    stamp(buckets.navPort, bulbGeo, -wingtipPos.x - 0.08, wingtipPos.y + 0.05, wingtipPos.z - 0.12);
    stamp(buckets.navStbd, bulbGeo, wingtipPos.x + 0.08, wingtipPos.y + 0.05, wingtipPos.z - 0.12);
    stamp(buckets.navWhite, bevelPlateGeo, 0, spineY + 0.30, spineZ + 0.22, 0, 0, 0, 0.16, 0.065, 0.22);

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
    strobeSprite.position.set(0, spineY + 0.36, spineZ + 0.22);
    strobeSprite.scale.setScalar(0.56);
    bodyRoot.add(strobeSprite);
  }
  if (lightLvl >= 5 && placeSymIfClear(0.48, sternCenterY + 0.62, maxRearZ + 0.20, 0.20, 0.07, 0.08, 'tail-light', 0.04)) {
    for (const s of [-1, 1]) {
      stamp(buckets.engineMetal, bevelPlateGeo, s * 0.48, sternCenterY + 0.62, maxRearZ + 0.18, 0, 0, 0, 0.34, 0.095, 0.08);
      stamp(buckets.tailBar, bevelPlateGeo, s * 0.48, sternCenterY + 0.62, maxRearZ + 0.23, 0, 0, 0, 0.25, 0.052, 0.06);
    }
    stamp(buckets.bayStrip, bevelPlateGeo, 0, sternCenterY + 0.62, maxRearZ + 0.21, 0, 0, 0, 0.32, 0.042, 0.06);
  }
  if (lightLvl >= 9) {
    for (const s of [-1, 1]) {
      stamp(buckets.bayStrip, ledPipGeo, s * 0.34, spineY + 0.18, spineZ + 0.82);
    }
  }
  if (lightLvl >= 13) {
    for (const s of [-1, 1]) {
      stamp(buckets.navWhite, bulbGeo, s * 0.58, nosePos.y + 0.06, nosePos.z + 1.15, 0, 0, 0, 0.85, 0.85, 0.85);
      stamp(buckets.bayStrip, bevelPlateGeo, s * (wingtipPos.x * 0.52), wingtipPos.y + 0.24, wingtipPos.z - 0.65, 0, 0, 0, 0.42, 0.036, 0.08);
    }
  }

  // =========================================================================
  // 11B. STRUCTURAL ARMOR RIBS & 4-STYLE BLASTER CANNON PODS (2..8, zero overlap!)
  // =========================================================================
  const metrics = computeShipMetrics(bp);
  const blasterPairs = Math.max(1, Math.min(8, Math.floor(metrics.blasterCount / 2)));
  const weaponHardpoints: THREE.Vector3[] = [];
  const turretGroups: TurretRig[] = [];
  const hangarBayPoints: THREE.Vector3[] = [];
  const gridHalf = Math.floor(SHIP_GRID / 2);

  // Armored corner/flank framing ribs (checked against AABB registry!)
  if (bp.armorGreebles >= 4) {
    const ribCount = metrics.fillRatio > 0.5 ? 3 : 2;
    for (let r = 0; r < ribCount; r++) {
      const zFrac = 0.26 + (r / Math.max(1, ribCount - 1)) * 0.48;
      const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(minOccIz + zFrac * Math.max(1, maxOccIz - minOccIz))));
      const rz = cellCenterZ(iz);
      let edgeIx = -1;
      for (let ix = SHIP_GRID - 1; ix >= gridHalf; ix--) {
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
        const rx = cellCenterX(edgeIx) + DX * 0.44;
        const rh = Math.max(0.55, halfSpanY * 1.05);
        if (!placeSymIfClear(rx, midHullY, rz, 0.14, rh * 0.5, 0.20, 'armor-rib', 0.04)) continue;
        for (const s of [-1, 1]) {
          stamp(buckets.midArmor, bevelPlateGeo, s * rx, midHullY, rz, 0, 0, 0, 0.22, rh, 0.34);
          if (bp.armorGreebles >= 9) {
            stamp(buckets.accent, bevelPlateGeo, s * (rx + 0.09), midHullY + halfSpanY * 0.26, rz, 0, 0, 0, 0.08, Math.max(0.24, halfSpanY * 0.34), 0.16);
          }
        }
      }
    }
  }

  // 4 Distinct Weapon Pod Architectures (0: Plasma, 1: Railgun, 2: Gatling, 3: Double)
  const blasterBarrelGeo = trackProto(new THREE.CylinderGeometry(0.11, 0.145, 1.85, 8));
  blasterBarrelGeo.rotateX(Math.PI / 2);
  const railBarGeo = trackProto(createBeveledBox(0.08, 0.12, 2.25, 0.015, 1.2, 1));
  const gatlingBarrelGeo = trackProto(new THREE.CylinderGeometry(0.048, 0.052, 1.92, 6));
  gatlingBarrelGeo.rotateX(Math.PI / 2);
  const twinBarrelGeo = trackProto(new THREE.CylinderGeometry(0.072, 0.090, 1.72, 8));
  twinBarrelGeo.rotateX(Math.PI / 2);
  const blasterShroudGeo = trackProto(createBeveledBox(0.46, 0.38, 1.35, 0.05, 1.4, 1));
  const blasterMuzzleRingGeo = trackProto(new THREE.TorusGeometry(0.13, 0.032, 6, 12));
  const gatlingCollarGeo = trackProto(new THREE.TorusGeometry(0.125, 0.024, 6, 10));

  const mountBlasterPod = (x: number, y: number, z: number, caliber: number) => {
    const c = Math.max(0.85, Math.min(1.50, caliber));
    const shroudW = weaponStyle === 3 ? 1.28 : 1.0;
    stamp(buckets.ceramic, blasterShroudGeo, x, y, z + 0.35 * c, 0, 0, 0, c * shroudW, c, c);
    stamp(buckets.midArmor, bevelPlateGeo, x, y + 0.16 * c, z + 0.38 * c, 0, 0, 0, 0.32 * c * shroudW, 0.12 * c, 1.05 * c);

    if (weaponStyle === 1) {
      // Railgun: twin split electromagnetic rails with glowing central accelerator strip
      for (const s of [-1, 1]) {
        stamp(buckets.engineMetal, railBarGeo, x + s * 0.11 * c, y, z - 0.82 * c, 0, 0, 0, c, c, c);
      }
      stamp(buckets.auxGlow, bevelPlateGeo, x, y, z - 0.78 * c, 0, 0, 0, 0.05 * c, 0.04 * c, 1.9 * c);
      stamp(buckets.accent, bevelPlateGeo, x, y, z - 1.55 * c, 0, 0, 0, 0.30 * c, 0.18 * c, 0.14 * c);
      weaponHardpoints.push(new THREE.Vector3(x * axisScale.sx, y * axisScale.sy, (z - 1.95 * c) * axisScale.sz));
    } else if (weaponStyle === 2) {
      // Gatling: rotary tri-barrel cluster + stabilizer rings
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + Math.PI / 6;
        stamp(
          buckets.engineMetal,
          gatlingBarrelGeo,
          x + Math.cos(a) * 0.095 * c,
          y + Math.sin(a) * 0.095 * c,
          z - 0.68 * c,
          0, 0, 0, c, c, c,
        );
      }
      stamp(buckets.accent, gatlingCollarGeo, x, y, z - 0.92 * c, 0, 0, 0, c, c, c);
      stamp(buckets.heatShield, gatlingCollarGeo, x, y, z - 1.38 * c, 0, 0, 0, c, c, c);
      weaponHardpoints.push(new THREE.Vector3(x * axisScale.sx, y * axisScale.sy, (z - 1.66 * c) * axisScale.sz));
    } else if (weaponStyle === 3) {
      // Double: side-by-side twin rapid blaster barrels
      for (const s of [-1, 1]) {
        const bx = x + s * 0.145 * c;
        stamp(buckets.engineMetal, twinBarrelGeo, bx, y, z - 0.56 * c, 0, 0, 0, c, c, c);
        stamp(buckets.auxGlow, blasterMuzzleRingGeo, bx, y, z - 1.34 * c, 0, 0, 0, c * 0.62, c * 0.62, c * 0.62);
      }
      weaponHardpoints.push(new THREE.Vector3(x * axisScale.sx, y * axisScale.sy, (z - 1.48 * c) * axisScale.sz));
    } else {
      // Plasma (default): heavy cylindrical rail barrel + dual accelerator rings
      stamp(buckets.engineMetal, blasterBarrelGeo, x, y, z - 0.58 * c, 0, 0, 0, c, c, c);
      stamp(buckets.accent, blasterMuzzleRingGeo, x, y, z - 1.12 * c, 0, 0, 0, c, c, c);
      stamp(buckets.auxGlow, blasterMuzzleRingGeo, x, y, z - 1.42 * c, 0, 0, 0, c * 0.86, c * 0.86, c * 0.86);
      weaponHardpoints.push(new THREE.Vector3(x * axisScale.sx, y * axisScale.sy, (z - 1.56 * c) * axisScale.sz));
    }
  };

  // Place 1..8 symmetric pairs cleanly anchored to hull & free of every other accessory!
  const cal = Math.min(1.42, 0.90 + Math.min(2.0, metrics.blasterCaliber - 0.85) * 0.25);
  const pairSpecs: Array<{ xFrac: number; yFrac: number; zFrac: number }> = [
    { xFrac: 0.98, yFrac: -0.08, zFrac: 0.22 },
    { xFrac: 0.62, yFrac: 0.72, zFrac: 0.16 },
    { xFrac: 0.86, yFrac: -0.68, zFrac: 0.28 },
    { xFrac: 1.02, yFrac: 0.36, zFrac: 0.42 },
    { xFrac: 1.04, yFrac: -0.34, zFrac: 0.52 },
    { xFrac: 0.92, yFrac: 0.64, zFrac: 0.58 },
    { xFrac: 1.02, yFrac: 0.08, zFrac: 0.68 },
    { xFrac: 0.80, yFrac: -0.78, zFrac: 0.62 },
  ];

  for (let p = 0; p < blasterPairs; p++) {
    const spec = pairSpecs[p];
    const targetZ = frontHullZ + hullLenZ * spec.zFrac;
    const targetY = midHullY + halfSpanY * spec.yFrac;
    const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(targetZ / DZ + (SHIP_GRID - 1) * 0.5)));
    const iy = Math.max(minOccIy, Math.min(maxOccIy, Math.round((SHIP_GRID - 1) * 0.5 - targetY / DY)));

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
    let mountX = Math.max(0.92, anchorX + DX * 0.62);
    let mountY = foundIx >= 0 ? cellCenterY(foundIy) : Math.max(minHullY, Math.min(maxHullY, targetY));
    let mountZ = foundIx >= 0 ? cellCenterZ(foundIz) : Math.max(frontHullZ + 0.35, targetZ);

    // Nudge slightly outward/back if another accessory occupies this weapon slot
    let cleared = false;
    for (const [dxOff, dzOff, dyOff] of [[0, 0, 0], [0.42, 0, 0], [0, 0.72, 0], [0.35, 0, -0.35], [0.35, 0, 0.35]]) {
      if (placeSymIfClear(mountX + dxOff, mountY + dyOff, mountZ - 0.3 * cal + dzOff, 0.32 * cal, 0.24 * cal, 1.15 * cal, 'blaster', 0.08, new Set(['armor-rib']))) {
        mountX += dxOff;
        mountY += dyOff;
        mountZ += dzOff;
        cleared = true;
        break;
      }
    }
    if (!cleared) continue;

    const pylonW = Math.max(0.42, Math.abs(mountX - anchorX) + 0.36);
    for (const s of [-1, 1]) {
      stamp(buckets.ceramic, bevelPlateGeo, s * (mountX - pylonW * 0.42), mountY, mountZ + 0.25 * cal, 0, 0, 0, pylonW, 0.22 * cal, 0.90 * cal);
    }

    mountBlasterPod(-mountX, mountY, mountZ, cal);
    mountBlasterPod(mountX, mountY, mountZ, cal);
  }
  if (weaponHardpoints.length === 0) {
    const fx = Math.max(0.75, halfSpanX * 0.45) * axisScale.sx;
    const fy = midHullY * axisScale.sy;
    const fz = frontHullZ * axisScale.sz;
    weaponHardpoints.push(new THREE.Vector3(-fx, fy, fz), new THREE.Vector3(fx, fy, fz));
  }

  // =========================================================================
  // 11C. ARTICULATED 360° ROTATING TURRETS (mounted isotropically on root so yaw never shears!)
  // =========================================================================
  const turretGeos: THREE.BufferGeometry[] = [];
  if (metrics.turretCount > 0 && !lightweight) {
    const turretIsoScale = Math.max(0.85, axisScale.sx * 0.88 + axisScale.sy * 0.12);
    const tScale = isHugeShip ? 0.96 : 0.78;
    const baseGeo = new THREE.CylinderGeometry(0.32 * tScale, 0.40 * tScale, 0.18 * tScale, isCapitalOpt ? 6 : 8);
    const domeGeo = new THREE.BoxGeometry(0.44 * tScale, 0.22 * tScale, 0.52 * tScale);
    const barrelGeo = new THREE.CylinderGeometry(0.055 * tScale, 0.072 * tScale, 0.96 * tScale, 6);
    barrelGeo.rotateX(Math.PI / 2);
    turretGeos.push(baseGeo, domeGeo, barrelGeo);

    const mountRotatingTurret = (px: number, py: number, pz: number, isVentral: boolean, phaseIdx: number) => {
      const dirY = isVentral ? -1 : 1;
      const wx = px * axisScale.sx;
      const wy = py * axisScale.sy;
      const wz = pz * axisScale.sz;

      const yawPivot = new THREE.Group();
      yawPivot.position.set(wx, wy, wz);
      yawPivot.scale.setScalar(turretIsoScale);

      const baseMesh = new THREE.Mesh(baseGeo, ceramicDarkMat);
      if (isVentral) baseMesh.rotation.x = Math.PI;
      yawPivot.add(baseMesh);

      const pitchPivot = new THREE.Group();
      pitchPivot.position.set(0, dirY * 0.16 * tScale, 0);
      yawPivot.add(pitchPivot);

      const domeMesh = new THREE.Mesh(domeGeo, hullMidMat);
      pitchPivot.add(domeMesh);

      const barrelL = new THREE.Mesh(barrelGeo, engineMetalMat);
      barrelL.position.set(-0.11 * tScale, dirY * 0.02 * tScale, -0.56 * tScale);
      const barrelR = new THREE.Mesh(barrelGeo, engineMetalMat);
      barrelR.position.set(0.11 * tScale, dirY * 0.02 * tScale, -0.56 * tScale);
      pitchPivot.add(barrelL, barrelR);

      root.add(yawPivot);

      turretGroups.push({
        yawPivot,
        pitchPivot,
        muzzleLocal: new THREE.Vector3(0, dirY * 0.02 * tScale * turretIsoScale, -1.06 * tScale * turretIsoScale),
        basePosLocal: new THREE.Vector3(wx, wy + dirY * 0.16 * tScale * turretIsoScale, wz),
        yaw: 0,
        pitch: dirY * 0.08,
        cooldown: (phaseIdx * 0.14) % 0.65,
        isVentral,
      });
    };

    const totalPairs = Math.max(1, Math.min(4, Math.floor(metrics.turretCount / 2)));
    const ventralPairCount = totalPairs >= 2 ? 1 : 0;
    const dorsalPairCount = totalPairs - ventralPairCount;

    for (let tp = 0; tp < dorsalPairCount; tp++) {
      const zFrac = 0.24 + (tp / Math.max(1, dorsalPairCount)) * 0.54;
      const targetZ = frontHullZ + hullLenZ * zFrac;
      const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(targetZ / DZ + (SHIP_GRID - 1) * 0.5)));
      const xFrac = tp % 2 === 0 ? 0.48 : 0.76;
      let tx = Math.max(0.9, halfSpanX * xFrac);
      const ix = Math.max(midR, Math.min(SHIP_GRID - 1, Math.round(tx / DX + (SHIP_GRID - 1) * 0.5)));
      const topIy = topOccupiedIy(ix, iz);
      const ty = (topIy >= 0 ? cellCenterY(topIy) + DY * 0.48 : maxHullY) + 0.09 * tScale;
      const tz = cellCenterZ(iz);
      if (topIy < 0) tx = Math.max(0.7, halfSpanX * 0.35);
      if (!placeSymIfClear(tx, ty + 0.16 * tScale, tz, 0.42 * tScale, 0.26 * tScale, 0.52 * tScale, 'rot-turret', 0.06)) continue;

      mountRotatingTurret(-tx, ty, tz, false, tp * 2);
      mountRotatingTurret(tx, ty, tz, false, tp * 2 + 1);
    }

    // Ventral 360° rotating turret pair on larger warships/cruisers/carriers!
    for (let vp = 0; vp < ventralPairCount; vp++) {
      const zFrac = 0.38;
      const targetZ = frontHullZ + hullLenZ * zFrac;
      const iz = Math.max(minOccIz, Math.min(maxOccIz, Math.round(targetZ / DZ + (SHIP_GRID - 1) * 0.5)));
      let vx = Math.max(0.85, halfSpanX * 0.46);
      const ix = Math.max(midR, Math.min(SHIP_GRID - 1, Math.round(vx / DX + (SHIP_GRID - 1) * 0.5)));
      const botIy = bottomOccupiedIy(ix, iz);
      const vy = (botIy >= 0 ? cellCenterY(botIy) - DY * 0.48 : minHullY) - 0.09 * tScale;
      const vz = cellCenterZ(iz);
      if (botIy < 0) vx = Math.max(0.68, halfSpanX * 0.32);
      if (!placeSymIfClear(vx, vy - 0.16 * tScale, vz, 0.42 * tScale, 0.26 * tScale, 0.52 * tScale, 'rot-turret-ventral', 0.06)) continue;

      mountRotatingTurret(-vx, vy, vz, true, 6 + vp * 2);
      mountRotatingTurret(vx, vy, vz, true, 7 + vp * 2);
    }
  }

  // =========================================================================
  // 11D. CARRIER FIGHTER HANGAR BAYS (visible illuminated launch decks)
  // =========================================================================
  if (metrics.isCarrier) {
    const bayZ = frontHullZ + hullLenZ * 0.42;
    const bayY = midHullY - halfSpanY * 0.12;
    const bayX = Math.max(1.4, halfSpanX * 0.88);
    for (const s of [-1, 1]) {
      // Dark recessed launch mouth framed by glowing guide strips
      stamp(buckets.ceramic, bevelPlateGeo, s * bayX, bayY, bayZ, 0, 0, 0, 0.56, 0.78, 2.65);
      stamp(buckets.midArmor, bevelPlateGeo, s * (bayX + 0.14), bayY + 0.42, bayZ, 0, 0, 0, 0.68, 0.12, 2.85);
      stamp(buckets.midArmor, bevelPlateGeo, s * (bayX + 0.14), bayY - 0.42, bayZ, 0, 0, 0, 0.68, 0.12, 2.85);
      stamp(buckets.bayStrip, bevelPlateGeo, s * (bayX + 0.24), bayY + 0.34, bayZ, 0, 0, 0, 0.12, 0.06, 2.45);
      stamp(buckets.bayStrip, bevelPlateGeo, s * (bayX + 0.24), bayY - 0.34, bayZ, 0, 0, 0, 0.12, 0.06, 2.45);
      stamp(buckets.accent, bevelPlateGeo, s * (bayX + 0.28), bayY, bayZ - 1.24, 0, 0, 0, 0.08, 0.72, 0.14);
      hangarBayPoints.push(
        new THREE.Vector3(s * (bayX + 0.45) * axisScale.sx, bayY * axisScale.sy, bayZ * axisScale.sz),
      );
    }
  }


  // Port and starboard service decks follow the carved volume. Sample only
  // exposed, supported facets, keeping launch bays and weapon mounts clear.
  if((isCapitalOpt || metrics.isCarrier) && lightLvl>=5){
    const detail=trackProto(new THREE.BoxGeometry(1,1,1));
    const maxRuns=lightweight?24:48;
    let runs=0;
    for(let iz=2;iz<SHIP_GRID-2 && runs<maxRuns;iz++){
      for(const row of [-1,1]){
        const iy=midL+row*Math.max(1,Math.floor(SHIP_GRID*.035));
        let ix=SHIP_GRID-1;
        while(ix>midR && !isOcc(ix,iy,iz))ix--;
        if(ix<=midR||!isOcc(ix-1,iy,iz)||!isOcc(ix,iy+1,iz))continue;
        const x=cellCenterX(ix)+DX*.48,y=cellCenterY(iy),z=cellCenterZ(iz);
        if(metrics.isCarrier && Math.abs(z-(frontHullZ+hullLenZ*.42))<1.6)continue;
        for(const s of [-1,1]){
          if(runs>=maxRuns||boxOverlaps(s*x,y,z,.12,DY*.22,DZ*.46,.01))continue;
          stamp(buckets.heatShield,detail,s*x,y,z,0,0,0,.135,DY*.39,DZ*.95);
          stamp(buckets.engineMetal,detail,s*(x+.04),y+DY*.205,z,0,0,0,.09,DY*.08,DZ*.98);
          for(let k=-1;k<=1;k++){
            if(seedFloat(1501+iz*17+k+row*514)<.22)continue;
            stamp((iz+row)%5===0?buckets.tailBar:buckets.bayStrip,detail,s*(x+.072),y,z+k*DZ*.271,
              0,0,0,.024,DY*.106,DZ*.153);
          }
          runs++;
        }
      }
    }
  }

  // =========================================================================
  // 12. MERGE STATIC MICRO-DETAIL BUCKETS INTO SINGLE BATCHED DRAW CALLS
  // =========================================================================
  const mergedGeos: THREE.BufferGeometry[] = [];
  const allowShadows = !isHugeShip && !isMobile;
  const attachMerged = (bucket: THREE.BufferGeometry[], mat: THREE.Material, order = 0) => {
    const merged = mergeList(bucket);
    bucket.forEach((g) => g.dispose());
    if (merged) {
      mergedGeos.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      const isStructural = order === 0 && allowShadows;
      mesh.castShadow = isStructural;
      mesh.receiveShadow = order === 0;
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

  // Additional vents, louvres and ceramic engine petals share a single finish.
  const trim = shipFinish(bp,SHIP_GRID,isOcc,mainEngineAnchors,lightweight || isMobile);
  const armour = trim.shell.mesh(trackMat(new THREE.MeshStandardMaterial({
    vertexColors:true, map:alloy.map, roughness:.49, metalness:.39, emissive:0x04070c,
  })), 'Cuirasses et déflecteurs');
  if(!lightweight)applySurface(armour.material,'plate',.49);
  armour.castShadow=allowShadows;
  armour.receiveShadow=true;
  mergedGeos.push(armour.geometry);
  bodyRoot.add(armour);
  if(trim.lights){
    const windows = trim.lights.mesh(trackMat(new THREE.MeshBasicMaterial({
      vertexColors:true,color:new THREE.Color(2.15,2.15,2.15),side:THREE.DoubleSide,
    })), 'Feux et coursives');
    windows.renderOrder=2;
    mergedGeos.push(windows.geometry);
    bodyRoot.add(windows);
  }

  // One hard-surface batch for all fitted modules. Coordinates are in metres
  // on the root, never multiplied a second time by the ship's axis scales.
  if (bp.modules?.length) {
    const kit = new HullKit();
    for (const m of bp.modules.slice(0,64)) {
      for (const x of m.mirrorX && Math.abs(m.x) > .05 ? [m.x,-m.x] : [m.x]) {
        const {y,z,sx:w,sy:h,sz:l} = m;
        kit.spine(x,[[z-l*.5,w*.34,y-h*.28,y+h*.32],[z-l*.34,w*.5,y-h*.5,y+h*.5],
          [z+l*.42,w*.5,y-h*.5,y+h*.5],[z+l*.5,w*.42,y-h*.37,y+h*.37]],m.color,.24,0x354352);
        for (const f of [-.24,.24]) kit.block(x,y+h*.47,z+f*l,w*.85,h*.12,l*.075,0x8292a3);
        if (m.kind === 'weapon' || m.kind === 'thruster') {
          const s = m.kind === 'weapon' ? -1 : 1;
          const radius = Math.min(w,h)*.28;
          kit.lathe(x,y,[[z+s*.4*l,radius],[z+s*.62*l,radius*.92],[z+s*.62*l,radius*.63],
            [z+s*.46*l,radius*.63]],[0x414c5b,0x9ca9ad,0x111823],12);
        }
      }
    }
    const parts = kit.mesh(trackMat(new THREE.MeshStandardMaterial({
      vertexColors:true, map:alloy.map, metalness:.53, roughness:.42,
    })), 'Modules');
    if(!lightweight)applySurface(parts.material,'plate',.55);
    parts.castShadow=parts.receiveShadow=!lightweight;
    mergedGeos.push(parts.geometry);
    root.add(parts);
  }
  protos.forEach((p) => p.dispose());

  return {
    group: root,
    weaponHardpoints,
    turretGroups,
    hangarBayPoints,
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
      optics.update(thrusterColor, thrustT + cruiseT);
      plumeOuterMat.uniforms.uTime.value = elapsed;
      plumeOuterMat.uniforms.uPower.value = thrustT;
      plumeOuterMat.uniforms.uCruise.value = cruiseT;
      plumeCoreMat.uniforms.uTime.value = elapsed;
      plumeCoreMat.uniforms.uPower.value = thrustT;
      plumeCoreMat.uniforms.uCruise.value = cruiseT;

      thermalRingMat.color.copy(thrusterColor).multiplyScalar(0.55 + thrustT * 1.15 + cruiseT * 0.65);
      thermalRingMat.opacity = Math.min(0.96, 0.24 + thrustT * 0.56 + cruiseT * 0.22);
      auxGlowMat.color.copy(thrusterColor).multiplyScalar(0.52 + thrustT * 1.05 + cruiseT * 0.58);

      const bendX = Math.max(-0.42, Math.min(0.42, (angVel?.y ?? 0) * 0.45));
      const bendY = Math.max(-0.34, Math.min(0.34, -(angVel?.x ?? 0) * 0.4));
      plumeOuterMat.uniforms.uTurnBend.value.set(bendX, bendY);
      plumeCoreMat.uniforms.uTurnBend.value.set(bendX * 0.72, bendY * 0.72);

      const powerLen = Math.max(0.36, 0.48 + thrustT * 2.55 + cruiseT * 2.85 - brakeFactor * 0.32);
      const flare = 0.96 + thrustT * 0.42 + cruiseT * 0.48;
      plumeOuterMat.uniforms.uExtent.value.set(flare,powerLen);
      plumeCoreMat.uniforms.uExtent.value.set(flare,powerLen);

      if (strobeSpriteMat) {
        const pulse = Math.pow(Math.max(0, Math.sin(elapsed * 3.8)), 10);
        strobeSpriteMat.opacity = 0.22 + pulse * 0.75;
      }
    },
    dispose() {
      optics.dispose();
      hull.primary.dispose();
      hull.midArmor.dispose();
      hull.ceramic.dispose();
      hull.accent.dispose();
      canopyGeos.forEach((g) => g.dispose());
      jets.dispose(); cores.dispose();
      plumeCoreGeo.dispose();
      plumeOuterGeo.dispose();
      mergedGeos.forEach((g) => g.dispose());
      turretGeos.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
      pbr?.dispose();
      alloy.release();
    },
  };
}
