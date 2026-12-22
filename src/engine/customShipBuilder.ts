import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  type CustomShipBlueprint,
  SHIP_GRID,
  THRUSTER_TINTS,
} from './shipBlueprint';
import type { SpacecraftAssembly } from './shipBuilder';
import { createShipPbrSuite } from './shipTextures';
import type { RcsInput } from './types';

/**
 * Deterministic 3-axis visual-hull spacecraft carver & procedural micro-detailer.
 * Intersects three 12×12 silhouettes (Top XZ, Side YZ, Front XY), smooth-bevels outer
 * vertices so the carved hull reads as a sleek faceted aerospace craft, automatically
 * detects hardpoints for cockpit canopy, main fusion engines, front retro-thrusters,
 * lateral RCS sub-thrusters, louvered cooling vents, antennas, pitot needles, and winglets,
 * and batches every static piece by material via mergeGeometries (~10–14 draw calls total).
 * Zero Math.random().
 */

const BASE_W = 9.2;  // meters at scale 1.0
const BASE_H = 4.2;  // meters at scale 1.0
const BASE_L = 13.8; // meters at scale 1.0
const DX = BASE_W / SHIP_GRID;
const DY = BASE_H / SHIP_GRID;
const DZ = BASE_L / SHIP_GRID;

const CUSTOM_PLUME_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
varying float vT;
varying vec3 vViewPos;
varying vec3 vViewNormal;

void main() {
  vT = clamp(position.z, 0.0, 1.0);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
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
varying vec3 vViewPos;
varying vec3 vViewNormal;

void main() {
  #include <logdepthbuf_fragment>
  vec3 viewDir = normalize(-vViewPos);
  float rim = clamp(dot(normalize(vViewNormal), viewDir), 0.0, 1.0);
  float softEdge = pow(rim, uIsCore > 0.5 ? 0.85 : 1.35);
  float entryFade = smoothstep(0.0, 0.05, vT);
  float tailFade = pow(clamp(1.0 - vT, 0.0, 1.0), uIsCore > 0.5 ? 1.5 : 1.25);
  float mach = exp(-pow((vT - 0.16) * 9.0, 2.0)) * uIsCore;
  float flicker = 0.92 + 0.08 * sin(uTime * 42.0 + vT * 10.0);
  vec3 col = mix(uColor, vec3(0.95, 0.99, 1.0), uIsCore * 0.65 + mach * 0.35);
  float energy = clamp(0.62 + uPower * 0.68 + uCruise * 0.55, 0.0, 1.85);
  float alpha = entryFade * tailFade * softEdge * (uIsCore > 0.5 ? 0.95 : 0.72) * clamp(0.55 + uPower * 0.35 + uCruise * 0.3, 0.0, 1.0);
  gl_FragColor = vec4(col * energy * flicker, clamp(alpha, 0.0, 0.96));
}
`;

function detHash(a: number, b: number, c: number, seed: number): number {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647 + seed * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vIndex(x: number, y: number, z: number): number {
  return (y * SHIP_GRID + z) * SHIP_GRID + x;
}

function latIndex(x: number, y: number, z: number): number {
  const S = SHIP_GRID + 1;
  return (y * S + z) * S + x;
}

function cellCenterX(ix: number): number {
  return (ix - (SHIP_GRID - 1) * 0.5) * DX;
}
function cellCenterY(iy: number): number {
  // iy=0 is TOP (+Y), iy=11 is BOTTOM (-Y)
  return ((SHIP_GRID - 1) * 0.5 - iy) * DY;
}
function cellCenterZ(iz: number): number {
  // iz=0 is NOSE (-Z), iz=11 is TAIL (+Z)
  return (iz - (SHIP_GRID - 1) * 0.5) * DZ;
}

/** Build the 12×12×12 occupancy grid from intersecting the 3 orthogonal silhouettes. */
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
  // Safety core if the player erased everything
  if (count === 0) {
    for (let iy = 5; iy <= 6; iy++) {
      for (let iz = 3; iz <= 8; iz++) {
        for (let ix = 4; ix <= 7; ix++) {
          occ[vIndex(ix, iy, iz)] = 1;
        }
      }
    }
  }
  return occ;
}

/**
 * Generates a smoothed, beveled aerospace shell by emitting only exposed outer faces
 * and gently fairing corner lattice vertices inward based on adjacent occupancy.
 */
function buildSculptedHullGeometries(
  occ: Uint8Array,
): { primary: THREE.BufferGeometry; accent: THREE.BufferGeometry; avgWidth: number } {
  const isOcc = (x: number, y: number, z: number): boolean => {
    if (x < 0 || x >= SHIP_GRID || y < 0 || y >= SHIP_GRID || z < 0 || z >= SHIP_GRID) return false;
    return occ[vIndex(x, y, z)] === 1;
  };

  // Lattice coordinates (13×13×13) with fairing bevel along exposed silhouettes
  const S = SHIP_GRID + 1;
  const lx = new Float32Array(S * S * S);
  const ly = new Float32Array(S * S * S);
  const lz = new Float32Array(S * S * S);

  for (let y = 0; y < S; y++) {
    for (let z = 0; z < S; z++) {
      for (let x = 0; x < S; x++) {
        let bx = (x - SHIP_GRID * 0.5) * DX;
        let by = (SHIP_GRID * 0.5 - y) * DY;
        let bz = (z - SHIP_GRID * 0.5) * DZ;

        // Average direction toward occupied neighboring cells pulls outer sharp corners smoothly inward
        let ox = 0;
        let oy = 0;
        let oz = 0;
        let occCount = 0;
        for (let dy = -1; dy <= 0; dy++) {
          for (let dz = -1; dz <= 0; dz++) {
            for (let dx = -1; dx <= 0; dx++) {
              if (isOcc(x + dx, y + dy, z + dz)) {
                occCount += 1;
                ox += dx + 0.5;
                oy += -(dy + 0.5);
                oz += dz + 0.5;
              }
            }
          }
        }

        if (occCount > 0 && occCount < 8) {
          const pull = occCount <= 2 ? 0.36 : occCount <= 4 ? 0.24 : 0.12;
          const len = Math.hypot(ox, oy, oz) || 1;
          bx += (ox / len) * DX * pull;
          by += (oy / len) * DY * pull;
          bz += (oz / len) * DZ * pull;

          // Subtle aerodynamic nose tapering near front edge
          const zNorm = 1 - z / SHIP_GRID;
          if (zNorm > 0.65) {
            const taper = (zNorm - 0.65) / 0.35;
            by *= 1 - taper * 0.14;
            bx *= 1 - taper * 0.08;
          }
        }

        const idx = latIndex(x, y, z);
        lx[idx] = bx;
        ly[idx] = by;
        lz[idx] = bz;
      }
    }
  }

  const primaryPos: number[] = [];
  const primaryUv: number[] = [];
  const accentPos: number[] = [];
  const accentUv: number[] = [];

  const pushTri = (
    posArr: number[],
    uvArr: number[],
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    uvMode: 'xy' | 'xz' | 'yz',
  ) => {
    posArr.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    const inv = 0.22;
    if (uvMode === 'xz') {
      uvArr.push(ax * inv, az * inv, bx * inv, bz * inv, cx * inv, cz * inv);
    } else if (uvMode === 'yz') {
      uvArr.push(az * inv, ay * inv, bz * inv, by * inv, cz * inv, cy * inv);
    } else {
      uvArr.push(ax * inv, ay * inv, bx * inv, by * inv, cx * inv, cy * inv);
    }
  };

  const pushQuad = (
    useAccent: boolean,
    a: number, b: number, c: number, d: number,
    uvMode: 'xy' | 'xz' | 'yz',
  ) => {
    const pArr = useAccent ? accentPos : primaryPos;
    const uArr = useAccent ? accentUv : primaryUv;
    pushTri(
      pArr, uArr,
      lx[a], ly[a], lz[a],
      lx[b], ly[b], lz[b],
      lx[c], ly[c], lz[c],
      uvMode,
    );
    pushTri(
      pArr, uArr,
      lx[a], ly[a], lz[a],
      lx[c], ly[c], lz[c],
      lx[d], ly[d], lz[d],
      uvMode,
    );
  };

  let maxSpanX = 1;
  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (!isOcc(ix, iy, iz)) continue;
        const absX = Math.abs(cellCenterX(ix));
        if (absX > maxSpanX) maxSpanX = absX;

        const isOuterWing = Math.abs(ix - 5.5) >= 3.2;
        const isDorsalAccent = (ix === 5 || ix === 6) && iy <= 4 && iz >= 2 && iz <= 9;
        const isStripe = isOuterWing && (iy === 5 || iy === 6) && iz >= 4 && iz <= 9;
        const accentFace = isDorsalAccent || isStripe;

        // +X (right)
        if (!isOcc(ix + 1, iy, iz)) {
          pushQuad(
            accentFace,
            latIndex(ix + 1, iy + 1, iz),
            latIndex(ix + 1, iy, iz),
            latIndex(ix + 1, iy, iz + 1),
            latIndex(ix + 1, iy + 1, iz + 1),
            'yz',
          );
        }
        // -X (left)
        if (!isOcc(ix - 1, iy, iz)) {
          pushQuad(
            accentFace,
            latIndex(ix, iy + 1, iz + 1),
            latIndex(ix, iy, iz + 1),
            latIndex(ix, iy, iz),
            latIndex(ix, iy + 1, iz),
            'yz',
          );
        }
        // +Y (top = iy-1)
        if (!isOcc(ix, iy - 1, iz)) {
          pushQuad(
            isDorsalAccent || isStripe,
            latIndex(ix, iy, iz + 1),
            latIndex(ix + 1, iy, iz + 1),
            latIndex(ix + 1, iy, iz),
            latIndex(ix, iy, iz),
            'xz',
          );
        }
        // -Y (bottom = iy+1)
        if (!isOcc(ix, iy + 1, iz)) {
          pushQuad(
            isOuterWing,
            latIndex(ix, iy + 1, iz),
            latIndex(ix + 1, iy + 1, iz),
            latIndex(ix + 1, iy + 1, iz + 1),
            latIndex(ix, iy + 1, iz + 1),
            'xz',
          );
        }
        // +Z (rear tail)
        if (!isOcc(ix, iy, iz + 1)) {
          pushQuad(
            true,
            latIndex(ix + 1, iy + 1, iz + 1),
            latIndex(ix + 1, iy, iz + 1),
            latIndex(ix, iy, iz + 1),
            latIndex(ix, iy + 1, iz + 1),
            'xy',
          );
        }
        // -Z (front nose)
        if (!isOcc(ix, iy, iz - 1)) {
          pushQuad(
            iz <= 2,
            latIndex(ix, iy + 1, iz),
            latIndex(ix, iy, iz),
            latIndex(ix + 1, iy, iz),
            latIndex(ix + 1, iy + 1, iz),
            'xy',
          );
        }
      }
    }
  }

  const makeGeo = (p: number[], u: number[]): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2));
    g.computeVertexNormals();
    return g;
  };

  return {
    primary: makeGeo(primaryPos, primaryUv),
    accent: accentPos.length > 0 ? makeGeo(accentPos, accentUv) : makeGeo([0, 0, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]),
    avgWidth: maxSpanX * 2,
  };
}

function normalizeForMerge(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIndexed = g.index ? g.toNonIndexed() : g.clone();
  if (!nonIndexed.attributes.normal) nonIndexed.computeVertexNormals();
  if (!nonIndexed.attributes.uv) {
    const count = nonIndexed.attributes.position.count;
    nonIndexed.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  // Keep only position, normal, uv so mergeGeometries never rejects mismatched attributes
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
  _plumeTexture: THREE.Texture,
  maxAnisotropy: number,
  _nozzleGlowTexture: THREE.Texture,
  isMobile = false,
  lightweight = false,
): SpacecraftAssembly {
  const root = new THREE.Group();
  root.name = 'CustomSpacecraftRoot';

  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'CustomSpacecraftBody';
  bodyRoot.scale.setScalar(bp.scale);
  root.add(bodyRoot);

  const pbr = lightweight
    ? null
    : createShipPbrSuite(seed + 77, bp.finish === 3 ? 0.55 : 0.2, maxAnisotropy, true);
  const occ = carveOccupancy(bp);
  const isOcc = (x: number, y: number, z: number): boolean => {
    if (x < 0 || x >= SHIP_GRID || y < 0 || y >= SHIP_GRID || z < 0 || z >= SHIP_GRID) return false;
    return occ[vIndex(x, y, z)] === 1;
  };

  // Finish tuning (Mat / Satiné / Métal / Patine)
  const finishRough = [0.68, 0.44, 0.28, 0.56][bp.finish] ?? 0.42;
  const finishMetal = [0.22, 0.52, 0.86, 0.68][bp.finish] ?? 0.6;
  const thrusterColor = new THREE.Color(THRUSTER_TINTS[bp.thrusterTintIndex] ?? THRUSTER_TINTS[0]);

  const primaryMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(bp.primaryColor),
    metalness: finishMetal,
    roughness: finishRough,
    roughnessMap: pbr ? pbr.compositeHull.roughness : null,
    normalMap: pbr ? pbr.compositeHull.normal : null,
    normalScale: new THREE.Vector2(bp.finish === 3 ? 0.55 : 0.3, bp.finish === 3 ? 0.55 : 0.3),
    flatShading: true,
    envMapIntensity: isMobile ? 0.72 : 1.0,
  });

  const accentMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(bp.accentColor),
    metalness: Math.min(0.95, finishMetal + 0.14),
    roughness: Math.max(0.22, finishRough - 0.08),
    normalMap: pbr ? pbr.thermalArmor.normal : null,
    normalScale: new THREE.Vector2(0.24, 0.24),
    flatShading: true,
    envMapIntensity: isMobile ? 0.75 : 1.0,
  });

  const metalDarkMat = new THREE.MeshStandardMaterial({
    color: 0x1b222e,
    metalness: 0.88,
    roughness: 0.34,
    envMapIntensity: isMobile ? 0.65 : 0.9,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b1628,
    emissive: 0x123254,
    emissiveIntensity: 0.45,
    metalness: 0.15,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    transparent: true,
    opacity: 0.9,
  });

  const glowCoreMat = new THREE.MeshBasicMaterial({
    color: thrusterColor,
    toneMapped: false,
  });

  const navPortMat = new THREE.MeshBasicMaterial({ color: 0xef4444, toneMapped: false });
  const navStbdMat = new THREE.MeshBasicMaterial({ color: 0x22c55e, toneMapped: false });
  const navStrobeMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, toneMapped: false });

  // 1. Carved faceted hull shells
  const hull = buildSculptedHullGeometries(occ);
  const hullPrimaryMesh = new THREE.Mesh(hull.primary, primaryMat);
  hullPrimaryMesh.castShadow = !isMobile;
  hullPrimaryMesh.receiveShadow = !isMobile;
  bodyRoot.add(hullPrimaryMesh);

  const hullAccentMesh = new THREE.Mesh(hull.accent, accentMat);
  hullAccentMesh.castShadow = !isMobile;
  hullAccentMesh.receiveShadow = !isMobile;
  bodyRoot.add(hullAccentMesh);

  // Batch buckets for procedural micro-details
  const darkMetalGeos: THREE.BufferGeometry[] = [];
  const accentDetailGeos: THREE.BufferGeometry[] = [];
  const glowGeos: THREE.BufferGeometry[] = [];
  const portLightGeos: THREE.BufferGeometry[] = [];
  const stbdLightGeos: THREE.BufferGeometry[] = [];
  const strobeGeos: THREE.BufferGeometry[] = [];

  // Shared stamping helpers
  const mTmp = new THREE.Matrix4();
  const qTmp = new THREE.Quaternion();
  const sTmp = new THREE.Vector3(1, 1, 1);
  const pTmp = new THREE.Vector3();

  const stamp = (
    bucket: THREE.BufferGeometry[],
    base: THREE.BufferGeometry,
    px: number, py: number, pz: number,
    rx = 0, ry = 0, rz = 0,
    sx = 1, sy = 1, sz = 1,
  ) => {
    const g = base.clone();
    qTmp.setFromEuler(new THREE.Euler(rx, ry, rz));
    pTmp.set(px, py, pz);
    sTmp.set(sx, sy, sz);
    mTmp.compose(pTmp, qTmp, sTmp);
    g.applyMatrix4(mTmp);
    bucket.push(g);
  };

  // Primitive prototypes (disposed right after batching)
  const cowlGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.72, 10);
  cowlGeo.rotateX(Math.PI / 2);
  const subNozzleGeo = new THREE.CylinderGeometry(0.11, 0.16, 0.34, 8);
  subNozzleGeo.rotateX(Math.PI / 2);
  const glowDiscGeo = new THREE.CircleGeometry(0.24, 10);
  const subGlowGeo = new THREE.CircleGeometry(0.085, 8);
  const ventBoxGeo = new THREE.BoxGeometry(0.14, 0.08, 0.56);
  const finGeo = new THREE.BoxGeometry(0.12, 0.86, 1.55);
  const antennaMastGeo = new THREE.CylinderGeometry(0.018, 0.036, 1.25, 5);
  // Pitot needle oriented forward (-Z) with thick base seated inside hull
  const pitotGeo = new THREE.ConeGeometry(0.045, 1.55, 6);
  pitotGeo.rotateX(-Math.PI / 2);
  const navBulbGeo = new THREE.SphereGeometry(0.09, 6, 5);

  // 2. Detect cockpit location (upper-front-most central occupied column)
  let cockpitPos = new THREE.Vector3(0, 1.1, -2.6);
  let foundCockpit = false;
  for (let iz = 1; iz < SHIP_GRID - 3 && !foundCockpit; iz++) {
    for (let iy = 0; iy < SHIP_GRID; iy++) {
      if (isOcc(5, iy, iz) || isOcc(6, iy, iz)) {
        cockpitPos.set(0, cellCenterY(iy) + DY * 0.46, cellCenterZ(iz) + DZ * 0.25);
        foundCockpit = true;
        break;
      }
    }
  }
  const canopyGeo = new THREE.SphereGeometry(1.0, 14, 10);
  canopyGeo.scale(0.86, 0.48, 2.05);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.position.copy(cockpitPos);
  canopyMesh.rotation.x = 0.14;
  bodyRoot.add(canopyMesh);

  // Canopy framing strake
  stamp(accentDetailGeos, new THREE.BoxGeometry(1.55, 0.16, 0.45), cockpitPos.x, cockpitPos.y - 0.18, cockpitPos.z - 1.45);

  // 3. Collect exposed face hardpoints deterministically
  const rearFaces: Array<{ ix: number; iy: number; iz: number; score: number }> = [];
  const frontFaces: Array<{ ix: number; iy: number; iz: number }> = [];
  const sideFaces: Array<{ ix: number; iy: number; iz: number; side: -1 | 1 }> = [];
  const topFaces: Array<{ ix: number; iy: number; iz: number }> = [];
  let maxRightX = 0;
  let wingtipPos = new THREE.Vector3(3.2, 0, 1.8);
  let nosePos = new THREE.Vector3(0, 0, -5.5);
  let bestNoseZ = 999;

  for (let iy = 0; iy < SHIP_GRID; iy++) {
    for (let iz = 0; iz < SHIP_GRID; iz++) {
      for (let ix = 0; ix < SHIP_GRID; ix++) {
        if (!isOcc(ix, iy, iz)) continue;
        const cx = cellCenterX(ix);
        const cy = cellCenterY(iy);
        const cz = cellCenterZ(iz);

        if (cx >= maxRightX && Math.abs(iz - 6.5) <= 4) {
          maxRightX = cx;
          wingtipPos.set(cx + DX * 0.52, cy, cz);
        }
        if ((ix === 5 || ix === 6) && cz < bestNoseZ) {
          bestNoseZ = cz;
          nosePos.set(0, cy, cz - DZ * 0.45);
        }
        // Rear (+Z) exposed
        if (!isOcc(ix, iy, iz + 1)) {
          const distFromCenter = Math.hypot(ix - 5.5, iy - 5.5);
          rearFaces.push({ ix, iy, iz, score: iz * 10 - distFromCenter * 1.4 });
        }
        // Front (-Z) exposed
        if (!isOcc(ix, iy, iz - 1) && iz >= 1 && iz <= 6) {
          frontFaces.push({ ix, iy, iz });
        }
        // Outer lateral (±X) exposed
        if (!isOcc(ix + 1, iy, iz) && ix >= 6) sideFaces.push({ ix, iy, iz, side: 1 });
        if (!isOcc(ix - 1, iy, iz) && ix <= 5) sideFaces.push({ ix, iy, iz, side: -1 });
        // Dorsal (+Y) exposed
        if (!isOcc(ix, iy - 1, iz) && iz >= 3 && iz <= 10) topFaces.push({ ix, iy, iz });
      }
    }
  }

  // Sort rear faces to prioritize rear-most central engine mounts (symmetric pairs)
  rearFaces.sort((a, b) => b.score - a.score);
  const maxMainEngines = isMobile ? Math.min(4, 2 + bp.thrusterDensity) : 2 + bp.thrusterDensity * 2;
  const mainEngineAnchors: Array<{ x: number; y: number; z: number; radius: number }> = [];
  const usedPairs = new Set<string>();

  for (let i = 0; i < rearFaces.length && mainEngineAnchors.length < maxMainEngines; i++) {
    const f = rearFaces[i];
    const mirrorX = SHIP_GRID - 1 - f.ix;
    const key = `${Math.min(f.ix, mirrorX)},${f.iy},${f.iz}`;
    if (usedPairs.has(key)) continue;
    usedPairs.add(key);

    const cx = cellCenterX(f.ix);
    const cy = cellCenterY(f.iy);
    const cz = cellCenterZ(f.iz) + DZ * 0.42;
    const rScale = Math.abs(cx) < DX * 1.2 ? 1.15 : 0.92;

    if (Math.abs(f.ix - 5.5) < 0.7) {
      // Single central thruster
      mainEngineAnchors.push({ x: 0, y: cy, z: cz, radius: rScale });
    } else if (isOcc(mirrorX, f.iy, f.iz) && !isOcc(mirrorX, f.iy, f.iz + 1)) {
      mainEngineAnchors.push({ x: cx, y: cy, z: cz, radius: rScale });
      mainEngineAnchors.push({ x: -cx, y: cy, z: cz, radius: rScale });
    }
  }
  // Guarantee at least 2 engines
  if (mainEngineAnchors.length === 0) {
    mainEngineAnchors.push({ x: -1.1, y: 0, z: BASE_L * 0.36, radius: 1.0 });
    mainEngineAnchors.push({ x: 1.1, y: 0, z: BASE_L * 0.36, radius: 1.0 });
  }

  // Animated plasma plume shader materials
  const plumeOuterMat = new THREE.ShaderMaterial({
    vertexShader: CUSTOM_PLUME_VERT,
    fragmentShader: CUSTOM_PLUME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0.4 },
      uCruise: { value: 0 },
      uColor: { value: thrusterColor.clone() },
      uIsCore: { value: 0.0 },
    },
  });
  const plumeCoreMat = new THREE.ShaderMaterial({
    vertexShader: CUSTOM_PLUME_VERT,
    fragmentShader: CUSTOM_PLUME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uPower: { value: 0.4 },
      uCruise: { value: 0 },
      uColor: { value: thrusterColor.clone() },
      uIsCore: { value: 1.0 },
    },
  });

  const plumeUnitGeo = new THREE.CylinderGeometry(0.28, 0.03, 1.0, 9, 1, true);
  plumeUnitGeo.translate(0, -0.5, 0);
  plumeUnitGeo.rotateX(Math.PI / 2); // extends along +Z (0..1)
  const plumeGroups: THREE.Group[] = [];

  for (const eng of mainEngineAnchors) {
    stamp(darkMetalGeos, cowlGeo, eng.x, eng.y, eng.z + 0.14, 0, 0, 0, eng.radius, eng.radius, eng.radius * 1.15);
    stamp(glowGeos, glowDiscGeo, eng.x, eng.y, eng.z + 0.56 * eng.radius, 0, 0, 0, eng.radius, eng.radius, 1);

    const pg = new THREE.Group();
    pg.position.set(eng.x, eng.y, eng.z + 0.52 * eng.radius);
    const outer = new THREE.Mesh(plumeUnitGeo, plumeOuterMat);
    outer.scale.set(eng.radius * 1.1, eng.radius * 1.1, 3.2 * eng.radius);
    const core = new THREE.Mesh(plumeUnitGeo, plumeCoreMat);
    core.scale.set(eng.radius * 0.65, eng.radius * 0.65, 2.2 * eng.radius);
    pg.add(outer, core);
    bodyRoot.add(pg);
    plumeGroups.push(pg);
  }

  // 4. Secondary sub-thrusters, retro-thrusters & lateral RCS pods (density 0..3)
  const subBudget = bp.thrusterDensity * (isMobile ? 3 : 5);
  let placedSubs = 0;
  for (let i = 0; i < sideFaces.length && placedSubs < subBudget; i++) {
    const f = sideFaces[i];
    if (detHash(f.ix, f.iy, f.iz, seed + 19) < 0.58) continue;
    const x = cellCenterX(f.ix) + f.side * DX * 0.44;
    const y = cellCenterY(f.iy);
    const z = cellCenterZ(f.iz);
    stamp(darkMetalGeos, subNozzleGeo, x, y, z, 0, f.side * Math.PI * 0.5, 0, 0.9, 0.9, 0.85);
    stamp(glowGeos, subGlowGeo, x + f.side * 0.16, y, z, 0, f.side * Math.PI * 0.5, 0, 0.85, 0.85, 1);
    placedSubs += 1;
  }

  // Front retro-thrusters on forward exposed faces
  let placedFront = 0;
  const maxFront = bp.thrusterDensity >= 1 ? Math.min(4, bp.thrusterDensity + 1) : 0;
  for (let i = 0; i < frontFaces.length && placedFront < maxFront; i++) {
    const f = frontFaces[i];
    const mirrorX = SHIP_GRID - 1 - f.ix;
    if (f.ix > 5 || !isOcc(mirrorX, f.iy, f.iz) || isOcc(mirrorX, f.iy, f.iz - 1)) continue;
    if (detHash(f.ix, f.iy, f.iz, seed + 31) < 0.4) continue;
    const x = cellCenterX(f.ix);
    const y = cellCenterY(f.iy);
    const z = cellCenterZ(f.iz) - DZ * 0.44;
    stamp(darkMetalGeos, subNozzleGeo, x, y, z, 0, Math.PI, 0, 0.85, 0.85, 0.8);
    stamp(glowGeos, subGlowGeo, x, y, z - 0.16, 0, Math.PI, 0, 0.72, 0.72, 1);
    stamp(darkMetalGeos, subNozzleGeo, -x, y, z, 0, Math.PI, 0, 0.85, 0.85, 0.8);
    stamp(glowGeos, subGlowGeo, -x, y, z - 0.16, 0, Math.PI, 0, 0.72, 0.72, 1);
    placedFront += 2;
  }

  // 5. Louvered cooling vents (ventStyle 0..3)
  if (bp.ventStyle > 0) {
    const ventMax = bp.ventStyle * 4;
    let vents = 0;
    for (let i = 0; i < topFaces.length && vents < ventMax; i++) {
      const f = topFaces[i];
      if (f.ix > 5 || detHash(f.ix, f.iy, f.iz, seed + 47) < 0.52) continue;
      const x = cellCenterX(f.ix);
      const y = cellCenterY(f.iy) + DY * 0.42;
      const z = cellCenterZ(f.iz);
      for (let s = -1; s <= 1; s += 2) {
        stamp(darkMetalGeos, ventBoxGeo, x * s, y, z, 0, 0, 0, 1 + bp.ventStyle * 0.18, 1, 0.85);
        stamp(darkMetalGeos, ventBoxGeo, x * s, y + 0.04, z + 0.24, 0, 0, 0, 0.9, 0.65, 0.35);
      }
      vents += 2;
    }
  }

  // 6. Stabilizing finlets, winglets, antennas & pitot nose needle (finStyle 0..3)
  if (bp.finStyle >= 1) {
    // Wingtip winglets (angled outward)
    stamp(
      accentDetailGeos,
      finGeo,
      wingtipPos.x,
      wingtipPos.y + 0.36,
      wingtipPos.z,
      -0.18,
      0,
      -0.28,
      0.85,
      1.0 + (bp.finStyle === 3 ? 0.32 : 0),
      1.15,
    );
    stamp(
      accentDetailGeos,
      finGeo,
      -wingtipPos.x,
      wingtipPos.y + 0.36,
      wingtipPos.z,
      -0.18,
      0,
      0.28,
      0.85,
      1.0 + (bp.finStyle === 3 ? 0.32 : 0),
      1.15,
    );
  }
  if (bp.finStyle >= 2) {
    // Forward pitot probe (thick base seated inside nose, needle pointing -Z)
    stamp(darkMetalGeos, pitotGeo, nosePos.x, nosePos.y, nosePos.z - 0.55);
    // Dorsal comms whip masts angled slightly aft
    const mastZ = cockpitPos.z + 2.6;
    stamp(darkMetalGeos, antennaMastGeo, 0.42, cockpitPos.y + 0.42, mastZ, -0.32, 0, -0.06, 1, 1.0, 1);
    stamp(darkMetalGeos, antennaMastGeo, -0.42, cockpitPos.y + 0.34, mastZ + 0.45, -0.28, 0, 0.08, 0.85, 0.72, 0.85);
  }
  if (bp.finStyle >= 3) {
    // Twin rear stabilizer dorsal fins
    const finZ = BASE_L * 0.28;
    const finX = Math.max(1.2, wingtipPos.x * 0.48);
    stamp(accentDetailGeos, finGeo, finX, cockpitPos.y + 0.2, finZ, -0.25, 0, -0.18, 0.85, 1.28, 1.35);
    stamp(accentDetailGeos, finGeo, -finX, cockpitPos.y + 0.2, finZ, -0.25, 0, 0.18, 0.85, 1.28, 1.35);
  }

  // Wingtip navigation strobes
  stamp(portLightGeos, navBulbGeo, -wingtipPos.x - 0.08, wingtipPos.y + 0.06, wingtipPos.z - 0.12);
  stamp(stbdLightGeos, navBulbGeo, wingtipPos.x + 0.08, wingtipPos.y + 0.06, wingtipPos.z - 0.12);
  stamp(strobeGeos, navBulbGeo, 0, cockpitPos.y + 0.34, cockpitPos.z + 2.2, 0, 0, 0, 0.75, 0.75, 0.75);

  // Merge all static micro-detail buckets into single draw calls
  const mergedGeos: THREE.BufferGeometry[] = [];
  const attachMerged = (bucket: THREE.BufferGeometry[], mat: THREE.Material, order = 0) => {
    const merged = mergeList(bucket);
    bucket.forEach((g) => g.dispose());
    if (merged) {
      mergedGeos.push(merged);
      const mesh = new THREE.Mesh(merged, mat);
      mesh.renderOrder = order;
      bodyRoot.add(mesh);
    }
  };

  attachMerged(darkMetalGeos, metalDarkMat);
  attachMerged(accentDetailGeos, accentMat);
  attachMerged(glowGeos, glowCoreMat);
  attachMerged(portLightGeos, navPortMat);
  attachMerged(stbdLightGeos, navStbdMat);
  attachMerged(strobeGeos, navStrobeMat);

  // Dispose temporary prototype primitives
  cowlGeo.dispose();
  subNozzleGeo.dispose();
  glowDiscGeo.dispose();
  subGlowGeo.dispose();
  ventBoxGeo.dispose();
  finGeo.dispose();
  antennaMastGeo.dispose();
  pitotGeo.dispose();
  navBulbGeo.dispose();

  return {
    group: root,
    updateThrusters(
      throttle: number,
      cruiseFactor: number,
      brakeFactor: number,
      _rcs: RcsInput,
      elapsed: number,
    ) {
      plumeOuterMat.uniforms.uTime.value = elapsed;
      plumeOuterMat.uniforms.uPower.value = throttle;
      plumeOuterMat.uniforms.uCruise.value = cruiseFactor;
      plumeCoreMat.uniforms.uTime.value = elapsed;
      plumeCoreMat.uniforms.uPower.value = throttle;
      plumeCoreMat.uniforms.uCruise.value = cruiseFactor;

      const powerLen = Math.max(0.28, 0.55 + throttle * 0.95 + cruiseFactor * 1.45 - brakeFactor * 0.35);
      for (let i = 0; i < plumeGroups.length; i++) {
        plumeGroups[i].scale.set(1 + cruiseFactor * 0.28, 1 + cruiseFactor * 0.28, powerLen);
      }
    },
    dispose() {
      hull.primary.dispose();
      hull.accent.dispose();
      canopyGeo.dispose();
      plumeUnitGeo.dispose();
      mergedGeos.forEach((g) => g.dispose());
      primaryMat.dispose();
      accentMat.dispose();
      metalDarkMat.dispose();
      canopyMat.dispose();
      glowCoreMat.dispose();
      navPortMat.dispose();
      navStbdMat.dispose();
      navStrobeMat.dispose();
      plumeOuterMat.dispose();
      plumeCoreMat.dispose();
      pbr?.dispose();
    },
  };
}
