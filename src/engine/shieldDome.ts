/**
 * Conformal Ship-Shaped 3D Hexagonal Energy Shield Overlay (ShaderMaterial).
 *
 * Features:
 * - Builds a true hull-hugging 3D energy shell directly from any spacecraft's
 *   structural meshes (default Éole-X, custom 24×24 player sculptures, and every
 *   procedural enemy ship) — never a generic ellipsoid or capsule!
 * - Position-welded area-weighted smooth push normals (`aSmoothNormal`) eliminate
 *   seam cracking along hard wing/bevel edges and drive smooth physical impact
 *   ripples & shape-preserving shatter bursts.
 * - Logarithmic depth buffer compatible (`#include <logdepthbuf_pars_*>`) with
 *   `FrontSide` + `depthTest: true` + `polygonOffset` so interior buried sub-meshes
 *   are cleanly occluded by the ship's own depth buffer (zero internal clutter or Z-fighting).
 * - True ship-space triplanar hexagonal lattice weighted by surface normal so hex
 *   cells stay crisp and undistorted across wings, canopy, nacelles, and fuselage.
 * - Up to 3 simultaneous localized impact shockwaves, chromatic health shift
 *   (cyan -> amber -> flickering crimson), regeneration sweep, and clean dispose().
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SHIELD_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

attribute vec3 aSmoothNormal;

uniform float uShellOffset;
uniform float uBreakFlash;
uniform float uDistantOutline;
uniform float uLocalizedImpact;
uniform float uShipRadius;
uniform vec3 uBoundsCenter;
uniform vec3 uHitDir0;
uniform float uHitAge0;
uniform vec3 uHitDir1;
uniform float uHitAge1;
uniform vec3 uHitDir2;
uniform float uHitAge2;

varying vec3 vLocalPos;
varying vec3 vLocalDir;
varying vec3 vLocalNormal;
varying vec3 vViewPos;
varying vec3 vViewNormal;
varying float vCamDist;

float evalVertWave(vec3 dir, vec3 hitDir, float age) {
  float maxAge = uLocalizedImpact > 0.5 ? 0.78 : 0.42;
  if (age >= maxAge) return 0.0;
  float cosAng = clamp(dot(dir, normalize(hitDir)), -1.0, 1.0);
  float angDist = acos(cosAng);
  if (uLocalizedImpact > 0.5) {
    float waveRadius = age * 1.45;
    float localMask = exp(-angDist * 2.85);
    float ringOff = (angDist - waveRadius) * 8.2;
    float ring = exp(-ringOff * ringOff) * localMask;
    float fade = clamp(1.0 - age / maxAge, 0.0, 1.0);
    return ring * fade;
  }
  float waveRadius = age * 4.6;
  float ringOff = (angDist - waveRadius) * 6.5;
  float ring = exp(-ringOff * ringOff);
  float fade = clamp(1.0 - age / 0.42, 0.0, 1.0);
  return ring * fade;
}

void main() {
  vec3 smoothNrm = length(aSmoothNormal) > 0.001 ? normalize(aSmoothNormal) : normalize(normal);
  vec3 relPos = position - uBoundsCenter;
  vec3 localDir = length(relPos) > 0.001 ? normalize(relPos) : smoothNrm;

  float impWave = 0.0;
  impWave += evalVertWave(localDir, uHitDir0, uHitAge0);
  impWave += evalVertWave(localDir, uHitDir1, uHitAge1);
  impWave += evalVertWave(localDir, uHitDir2, uHitAge2);

  vec4 baseMv = modelViewMatrix * vec4(position, 1.0);
  float camDist = length(baseMv.xyz);
  float farExpand = 0.0;
  if (uDistantOutline > 0.001) {
    float farT = smoothstep(340.0, 2200.0, camDist);
    farExpand = farT * min(uShipRadius * 0.24, camDist * 0.0020);
  }

  // Conformal offset outward along welded smooth hull normals + brief localized ripple
  float totalOffset = uShellOffset * (1.0 + clamp(impWave, 0.0, 1.2) * 0.38 + uBreakFlash * 1.15) + farExpand;
  vec3 displaced = position + smoothNrm * totalOffset;

  vLocalPos = relPos;
  vLocalDir = localDir;
  vLocalNormal = smoothNrm;

  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vViewPos = mvPos.xyz;
  vCamDist = length(mvPos.xyz);
  vViewNormal = normalize(normalMatrix * smoothNrm);
  gl_Position = projectionMatrix * mvPos;
  #include <logdepthbuf_vertex>
}
`;

const SHIELD_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uShieldRatio;
uniform float uBaseOpacity;
uniform float uBreakFlash;
uniform float uRegenPulse;
uniform float uDistantOutline;
uniform float uLocalizedImpact;
uniform float uHexScale;
uniform float uShipRadius;
uniform float uExtentZ;
uniform vec3 uColorFull;
uniform vec3 uColorMid;
uniform vec3 uColorLow;
uniform vec3 uHitDir0;
uniform float uHitAge0;
uniform vec3 uHitDir1;
uniform float uHitAge1;
uniform vec3 uHitDir2;
uniform float uHitAge2;

varying vec3 vLocalPos;
varying vec3 vLocalDir;
varying vec3 vLocalNormal;
varying vec3 vViewPos;
varying vec3 vViewNormal;
varying float vCamDist;

// Analytical hexagonal grid distance to cell border (0 at hex edge, ~0.5 at hex center)
float hexEdgeDist(vec2 p) {
  p.x *= 1.154700538; // 2 / sqrt(3)
  float isTwo = fract(floor(p.x) * 0.5) * 2.0;
  float shift = isTwo * 0.5;
  vec2 f = fract(vec2(p.x, p.y + shift)) - 0.5;
  vec2 a = abs(f);
  float d = max(a.x * 0.8660254 + a.y * 0.5, a.y);
  return 0.5 - d;
}

// Ship-space triplanar hexagonal lattice weighted by smooth hull normal (zero stretching on wings/fuselage)
float sampleHexTriplanar(vec3 relPos, vec3 localNrm, float scale) {
  vec3 w = pow(abs(normalize(localNrm)), vec3(4.0));
  w /= max(0.0001, w.x + w.y + w.z);
  vec3 p = (relPos / max(1.0, uShipRadius)) * scale;
  float hx = hexEdgeDist(p.yz);
  float hy = hexEdgeDist(p.xz);
  float hz = hexEdgeDist(p.xy);
  return hx * w.x + hy * w.y + hz * w.z;
}

// Localized expanding shockwave ring + crisp impact core (<1s)
float evalImpact(vec3 dir, vec3 hitDir, float age) {
  float maxAge = uLocalizedImpact > 0.5 ? 0.78 : 0.42;
  if (age >= maxAge) return 0.0;
  float cosAng = clamp(dot(dir, normalize(hitDir)), -1.0, 1.0);
  float angDist = acos(cosAng);
  if (uLocalizedImpact > 0.5) {
    float waveRadius = age * 1.45;
    float localMask = exp(-angDist * 2.85);
    float ringOff = (angDist - waveRadius) * 8.4;
    float ring = exp(-ringOff * ringOff) * localMask;
    float core = exp(-angDist * 5.2) * exp(-age * 4.4);
    float fade = pow(clamp(1.0 - age / maxAge, 0.0, 1.0), 1.25);
    return (ring * 0.86 + core * 0.88) * fade;
  }
  float waveRadius = age * 4.6;
  float ringOff = (angDist - waveRadius) * 6.4;
  float ring = exp(-ringOff * ringOff);
  float core = exp(-angDist * 4.8) * exp(-age * 9.2);
  float fade = clamp(1.0 - age / 0.42, 0.0, 1.0);
  return (ring * 0.65 + core * 0.72) * fade;
}

void main() {
  #include <logdepthbuf_fragment>

  float alive = smoothstep(0.0, 0.02, uShieldRatio);
  if (alive <= 0.001 && uBreakFlash <= 0.005 && uDistantOutline <= 0.001) discard;

  vec3 dir = normalize(vLocalDir);
  vec3 viewDir = normalize(-vViewPos);
  vec3 nrm = normalize(vViewNormal);
  float ndv = clamp(dot(nrm, viewDir), 0.0, 1.0);
  float fresnel = pow(1.0 - ndv, 2.35);
  float tightRim = pow(1.0 - ndv, 3.6);

  // Crisp triplanar hex grid wrapping every wing, fin, canopy & nacelle
  float hDist = sampleHexTriplanar(vLocalPos, vLocalNormal, uHexScale);
  float hexLine = 1.0 - smoothstep(0.02, 0.095, hDist);
  float hexCell = smoothstep(0.09, 0.34, hDist);

  // Normalized hull Z (-1 prow .. +1 stern) for subtle traveling energy flow & recharge sweep
  float normZ = clamp(vLocalPos.z / max(1.0, uExtentZ), -1.2, 1.2);
  float flowWave = 0.5 + 0.5 * sin(normZ * 7.5 - uTime * 3.2 + dir.y * 2.5);
  float idleHex = hexLine * (0.42 + 0.30 * flowWave);

  // Recharge scanline sweep from engines (+Z) toward prow (-Z)
  float regenBand = 0.0;
  if (uRegenPulse > 0.01) {
    float scanZ = 1.2 - fract(uTime * 0.85) * 2.4;
    float delta = (normZ - scanZ) * 4.8;
    float band = exp(-delta * delta);
    regenBand = band * uRegenPulse * (0.45 + hexLine * 1.05);
  }

  // Evaluate up to 3 simultaneous impact shockwaves
  float imp = 0.0;
  imp += evalImpact(dir, uHitDir0, uHitAge0);
  imp += evalImpact(dir, uHitDir1, uHitAge1);
  imp += evalImpact(dir, uHitDir2, uHitAge2);
  imp = clamp(imp, 0.0, 1.35);

  // Health-driven chromatic shift (or pure blue when uLocalizedImpact is set)
  vec3 colHealthy = mix(uColorMid, uColorFull, smoothstep(0.35, 0.78, uShieldRatio));
  vec3 baseColor = uLocalizedImpact > 0.5
    ? uColorFull
    : mix(uColorLow, colHealthy, smoothstep(0.12, 0.42, uShieldRatio));

  // Low-shield instability flicker (enemies only; player localized shield vanishes at 0)
  float lowFlicker = 1.0;
  if (uLocalizedImpact < 0.5 && uShieldRatio > 0.0 && uShieldRatio < 0.22) {
    lowFlicker = 0.70 + 0.30 * sin(uTime * 26.0 + normZ * 14.0);
  }

  // Shatter burst at 0% shield (enemies only)
  float shatterMask = 0.0;
  if (uBreakFlash > 0.005) {
    float shards = smoothstep(0.05, 0.16, hDist);
    shatterMask = uBreakFlash * (hexLine * 1.05 + (1.0 - shards) * 0.35 + tightRim * 0.85);
  }

  // Distant silhouette contour rim (strictly for remote enemy visibility, 0 on player)
  float contourVis = 0.0;
  if (uDistantOutline > 0.001) {
    float farMask = smoothstep(320.0, 1450.0, vCamDist);
    contourVis = farMask * uDistantOutline * pow(1.0 - ndv, 2.65) * 0.92;
  }

  // Compose final energy skin: invisible at rest when uBaseOpacity=0; luminous hex web flare on impact
  float idleVis =
    alive *
    uBaseOpacity *
    lowFlicker *
    (fresnel * 0.72 + tightRim * 0.62 + idleHex * (0.30 + fresnel * 0.75));
  float hitVis = alive * imp * (0.42 + hexLine * 1.48 + fresnel * 0.48 + hexCell * 0.24);
  float regenVis = uBaseOpacity > 0.001 ? regenBand * 0.38 : 0.0;
  float alpha = clamp(idleVis + hitVis * 0.88 + regenVis + shatterMask * 0.78 + contourVis, 0.0, 0.88);
  // Player shell keeps a steady alpha. Impact and recharge change radiance only.
  if (uLocalizedImpact > 0.5 && uBaseOpacity > 0.0 && uShieldRatio > 0.0) alpha = uBaseOpacity;

  if (alpha <= 0.004) discard;

  vec3 hitTint = mix(baseColor, vec3(0.84, 0.96, 1.0), 0.45);
  vec3 breakTint = mix(uColorLow, vec3(1.0, 0.54, 0.18), 0.42);
    vec3 col = baseColor * (uLocalizedImpact > 0.5
      ? 0.009 + 0.61 * tightRim + hexLine * (0.026 + 0.38 * fresnel)
      : 0.68 + fresnel * 0.88 + hexLine * 0.64);
  col += hitTint * hitVis * 1.18;
  col += uColorFull * regenVis * 0.78;
  col += uColorFull * contourVis * 1.16;
  col = mix(col, breakTint * 1.42, clamp(uBreakFlash * 0.68, 0.0, 1.0));

  gl_FragColor = vec4(max(vec3(0.0), col), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface HexShieldOptions {
  /** Spacecraft group whose solid 3D hull meshes define the exact conformal shield shape. */
  sourceGroup?: THREE.Object3D;
  /** Fallback ellipsoid radii [rx, ry, rz] only if sourceGroup has no solid geometry. */
  radii?: [number, number, number];
  /** Primary full-charge hex color (default cyan #38BDF8 for player). */
  colorFull?: number;
  /** Mid-charge warning color (default amber #F59E0B). */
  colorMid?: number;
  /** Critical / break color (default crimson #EF4444). */
  colorLow?: number;
  /** Ambient visibility multiplier when shield is active (0.20..0.55). */
  baseOpacity?: number;
  /** Distant grazing contour visibility (0 for player, 0.4..0.7 for enemies). */
  distantOutline?: number;
  /** Hex grid frequency in ship-radius units (higher = finer hex cells). */
  hexScale?: number;
  /** Conformal outward standoff fraction of ship radius (default 0.026). */
  offsetFactor?: number;
  /** Optional upper clamp on hull standoff distance in meters (default 0.36). */
  maxOffset?: number;
  /** Keep impact wave strictly localized around the hit point (<1s fade, pure blue). */
  localizedImpact?: boolean;
  /** Skip break flash and hide shield immediately when shield reaches 0. */
  hideOnZero?: boolean;
}

interface ConformalHullData {
  geometry: THREE.BufferGeometry;
  center: THREE.Vector3;
  shipRadius: number;
  extentZ: number;
  isOwned: boolean;
}

const _invRoot = new THREE.Matrix4();
const _relMat = new THREE.Matrix4();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _faceN = new THREE.Vector3();
const _bbox = new THREE.Box3();
const _bSize = new THREE.Vector3();

function isStructuralShieldMesh(obj: THREE.Object3D): obj is THREE.Mesh {
  if (!(obj instanceof THREE.Mesh)) return false;
  if (obj.renderOrder > 0) return false; // skip thruster plumes, glow rings, nav lights, beacon strips
  const srcGeo = obj.geometry;
  if (!srcGeo || !srcGeo.attributes.position) return false;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  for (const m of mats) {
    if (!m) return false;
    // Only include structural hull/wing/armor/nacelle/canopy PBR meshes (excludes MeshBasicMaterial light strips, ShaderMaterial plumes, sprites)
    if (!(m instanceof THREE.MeshStandardMaterial)) return false;
    if (m.blending === THREE.AdditiveBlending) return false;
    if (m.transparent && m.opacity < 0.35) return false;
  }
  return true;
}

// A persistent shield needs exactly one front surface per pixel. Reusing the
// hull triangles would accumulate additive light from every plate and nozzle.
function buildPlayerEnvelope(source: THREE.Object3D | undefined, radii: [number, number, number]): ConformalHullData {
  const box = new THREE.Box3();
  if (source) {
    source.updateMatrixWorld(true);
    _invRoot.copy(source.matrixWorld).invert();
    source.traverse(obj => {
      if (!isStructuralShieldMesh(obj)) return;
      const shape = obj instanceof THREE.InstancedMesh ? obj : obj.geometry;
      if (!shape.boundingBox) shape.computeBoundingBox();
      if (!shape.boundingBox) return;
      _relMat.multiplyMatrices(_invRoot, obj.matrixWorld);
      box.union(_bbox.copy(shape.boundingBox).applyMatrix4(_relMat));
    });
  }
  const center = box.getCenter(new THREE.Vector3());
  const half = box.isEmpty() ? new THREE.Vector3(...radii) : box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const radius = Math.max(2, half.x, half.y, half.z);
  const geometry = new THREE.SphereGeometry(1, 48, 24);
  const profile=source?.userData.shieldProfile;
  if (profile) {
    center.fromArray(profile.center);
    geometry.scale(profile.radii[0],profile.radii[1],profile.radii[2]);
  } else {
    geometry.scale(Math.max(half.x * 1.08, radius * 0.21), Math.max(half.y * 1.22, radius * 0.27), Math.max(half.z * 1.08, radius * 0.21));
  }
  geometry.translate(center.x, center.y, center.z);
  geometry.setAttribute('aSmoothNormal', geometry.getAttribute('normal'));
  return { geometry, center, shipRadius: radius, extentZ: Math.max(1, half.z), isOwned: true };
}

/**
 * Extracts and merges every solid structural mesh of a spacecraft into a single
 * conformal shell BufferGeometry with position-welded smooth push normals (`aSmoothNormal`).
 */
function buildConformalHullData(
  sourceGroup: THREE.Object3D | undefined,
  fallbackRadii: [number, number, number],
): ConformalHullData {
  const parts: THREE.BufferGeometry[] = [];

  if (sourceGroup) {
    sourceGroup.updateMatrixWorld(true);
    _invRoot.copy(sourceGroup.matrixWorld).invert();

    sourceGroup.traverse((obj) => {
      if (!isStructuralShieldMesh(obj)) return;
      const srcGeo = obj.geometry;
      const g = srcGeo.index ? srcGeo.toNonIndexed() : srcGeo.clone();

      // Strip all attributes except position & normal so mergeGeometries always succeeds
      if (!g.attributes.normal) {
        g.computeVertexNormals();
      }
      for (const attrName of Object.keys(g.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal') {
          g.deleteAttribute(attrName);
        }
      }

      _relMat.multiplyMatrices(_invRoot, obj.matrixWorld);
      g.applyMatrix4(_relMat);

      // Preserve outward FrontSide winding if a mirrored sub-part had negative determinant
      if (_relMat.determinant() < 0) {
        const posAttr = g.attributes.position as THREE.BufferAttribute;
        const nrmAttr = g.attributes.normal as THREE.BufferAttribute;
        for (let i = 0; i + 2 < posAttr.count; i += 3) {
          const x1 = posAttr.getX(i + 1);
          const y1 = posAttr.getY(i + 1);
          const z1 = posAttr.getZ(i + 1);
          posAttr.setXYZ(i + 1, posAttr.getX(i + 2), posAttr.getY(i + 2), posAttr.getZ(i + 2));
          posAttr.setXYZ(i + 2, x1, y1, z1);

          const nx1 = nrmAttr.getX(i + 1);
          const ny1 = nrmAttr.getY(i + 1);
          const nz1 = nrmAttr.getZ(i + 1);
          nrmAttr.setXYZ(i + 1, nrmAttr.getX(i + 2), nrmAttr.getY(i + 2), nrmAttr.getZ(i + 2));
          nrmAttr.setXYZ(i + 2, nx1, ny1, nz1);
        }
      }

      parts.push(g);
    });
  }

  let merged: THREE.BufferGeometry | null = null;
  if (parts.length > 0) {
    merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
  }

  if (!merged) {
    // Graceful fallback if no solid geometry was available
    const fallback = new THREE.SphereGeometry(1, 24, 18).toNonIndexed();
    fallback.scale(fallbackRadii[0], fallbackRadii[1], fallbackRadii[2]);
    for (const attrName of Object.keys(fallback.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal') {
        fallback.deleteAttribute(attrName);
      }
    }
    merged = fallback;
  }

  merged.computeBoundingBox();
  const box = merged.boundingBox ?? _bbox.set(new THREE.Vector3(-4, -2, -5), new THREE.Vector3(4, 2, 5));
  const center = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(_bSize);
  const shipRadius = Math.max(2.0, 0.5 * Math.max(_bSize.x, _bSize.y, _bSize.z));
  const extentZ = Math.max(1.2, _bSize.z * 0.5);

  // Compute position-welded area-weighted smooth normals so sharp bevels & wing edges inflate watertight
  const posAttr = merged.attributes.position as THREE.BufferAttribute;
  const nrmAttr = merged.attributes.normal as THREE.BufferAttribute;
  const vCount = posAttr.count;

  const accumX = new Map<string, number>();
  const accumY = new Map<string, number>();
  const accumZ = new Map<string, number>();
  const keys = new Array<string>(vCount);
  const quant = 500; // 2mm weld grid — joins coincident split bevel vertices without merging opposite wing faces

  for (let i = 0; i + 2 < vCount; i += 3) {
    _vA.fromBufferAttribute(posAttr, i);
    _vB.fromBufferAttribute(posAttr, i + 1);
    _vC.fromBufferAttribute(posAttr, i + 2);
    _e1.subVectors(_vB, _vA);
    _e2.subVectors(_vC, _vA);
    _faceN.crossVectors(_e1, _e2); // magnitude = 2 * triangle area (natural area weighting)

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const px = posAttr.getX(idx);
      const py = posAttr.getY(idx);
      const pz = posAttr.getZ(idx);
      const key = `${Math.round(px * quant)},${Math.round(py * quant)},${Math.round(pz * quant)}`;
      keys[idx] = key;
      accumX.set(key, (accumX.get(key) ?? 0) + _faceN.x);
      accumY.set(key, (accumY.get(key) ?? 0) + _faceN.y);
      accumZ.set(key, (accumZ.get(key) ?? 0) + _faceN.z);
    }
  }

  const smoothNormals = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const key = keys[i];
    let sx = key ? (accumX.get(key) ?? 0) : 0;
    let sy = key ? (accumY.get(key) ?? 0) : 0;
    let sz = key ? (accumZ.get(key) ?? 0) : 0;
    let len = Math.hypot(sx, sy, sz);

    if (len < 1e-4) {
      // Fallback to vertex face normal or radial vector from hull center
      sx = nrmAttr.getX(i);
      sy = nrmAttr.getY(i);
      sz = nrmAttr.getZ(i);
      len = Math.hypot(sx, sy, sz);
      if (len < 1e-4) {
        sx = posAttr.getX(i) - center.x;
        sy = posAttr.getY(i) - center.y;
        sz = posAttr.getZ(i) - center.z;
        len = Math.hypot(sx, sy, sz) || 1;
      }
    }

    smoothNormals[i * 3] = sx / len;
    smoothNormals[i * 3 + 1] = sy / len;
    smoothNormals[i * 3 + 2] = sz / len;
  }

  merged.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothNormals, 3));
  merged.computeBoundingSphere();

  return {
    geometry: merged,
    center,
    shipRadius,
    extentZ,
    isOwned: true,
  };
}

export class HexShieldRig {
  public readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly fallbackRadii: [number, number, number];
  private readonly offsetFactor: number;
  private readonly maxOffset: number;
  private readonly minOffset: number;
  private readonly baseOpacity: number;
  private readonly distantOutline: number;
  private readonly localizedImpact: boolean;
  private readonly hideOnZero: boolean;
  private ownedGeometry: THREE.BufferGeometry | null = null;

  private hitSlot = 0;
  private hitAges: [number, number, number] = [9, 9, 9];
  private breakFlash = 0;
  private regenPulse = 0;
  private prevShieldRatio = 1;

  constructor(opts: HexShieldOptions) {
    this.fallbackRadii = opts.radii ? [...opts.radii] : [5.2, 2.6, 7.2];
    this.offsetFactor = opts.offsetFactor ?? 0.026;
    this.maxOffset = opts.maxOffset ?? 0.36;
    this.minOffset = opts.localizedImpact ? 0.24 : 0.08;
    this.baseOpacity = opts.baseOpacity ?? 0;
    this.distantOutline = opts.distantOutline ?? 0;
    this.localizedImpact = Boolean(opts.localizedImpact);
    this.hideOnZero = Boolean(opts.hideOnZero);

    const hull = (this.localizedImpact ? buildPlayerEnvelope : buildConformalHullData)(opts.sourceGroup, this.fallbackRadii);
    this.ownedGeometry = hull.isOwned ? hull.geometry : null;

    const shellOffset = Math.max(this.minOffset, Math.min(this.maxOffset, hull.shipRadius * this.offsetFactor));

    this.material = new THREE.ShaderMaterial({
      vertexShader: SHIELD_VERT,
      fragmentShader: SHIELD_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      toneMapped: true,
      uniforms: {
        uTime: { value: 0 },
        uShieldRatio: { value: 1 },
        uBaseOpacity: { value: this.baseOpacity },
        uBreakFlash: { value: 0 },
        uRegenPulse: { value: 0 },
        uDistantOutline: { value: this.distantOutline },
        uLocalizedImpact: { value: this.localizedImpact ? 1.0 : 0.0 },
        uHexScale: { value: opts.hexScale ?? 8.2 },
        uShellOffset: { value: shellOffset },
        uShipRadius: { value: hull.shipRadius },
        uExtentZ: { value: hull.extentZ },
        uBoundsCenter: { value: hull.center.clone() },
        uColorFull: { value: new THREE.Color(opts.colorFull ?? 0x38bdf8) },
        uColorMid: { value: new THREE.Color(opts.colorMid ?? 0xf59e0b) },
        uColorLow: { value: new THREE.Color(opts.colorLow ?? 0xef4444) },
        uHitDir0: { value: new THREE.Vector3(0, 0, -1) },
        uHitAge0: { value: 9.0 },
        uHitDir1: { value: new THREE.Vector3(1, 0, 0) },
        uHitAge1: { value: 9.0 },
        uHitDir2: { value: new THREE.Vector3(0, 1, 0) },
        uHitAge2: { value: 9.0 },
      },
    });

    this.mesh = new THREE.Mesh(hull.geometry, this.material);
    this.mesh.renderOrder = 6;
    this.mesh.frustumCulled = false;
    this.mesh.visible = this.baseOpacity > 0.001 || this.distantOutline > 0.001;
  }

  /**
   * Rebuilds the conformal energy shell to match a newly applied spacecraft
   * (e.g. after editing in the Hangar 3D or switching fleet ships).
   */
  public rebuildFromShip(sourceGroup: THREE.Object3D): void {
    const nextHull = (this.localizedImpact ? buildPlayerEnvelope : buildConformalHullData)(sourceGroup, this.fallbackRadii);
    const prevGeo = this.ownedGeometry;

    this.mesh.geometry = nextHull.geometry;
    this.ownedGeometry = nextHull.isOwned ? nextHull.geometry : null;

    if (prevGeo) {
      prevGeo.dispose();
    }

    const u = this.material.uniforms;
    u.uShellOffset.value = Math.max(this.minOffset, Math.min(this.maxOffset, nextHull.shipRadius * this.offsetFactor));
    u.uShipRadius.value = nextHull.shipRadius;
    u.uExtentZ.value = nextHull.extentZ;
    (u.uBoundsCenter.value as THREE.Vector3).copy(nextHull.center);
  }

  /** Trigger a localized hexagonal ripple wave from an impact direction in ship-local space. */
  public triggerImpact(localDir: THREE.Vector3, shieldBroken = false): void {
    if (this.hideOnZero && shieldBroken) {
      this.breakFlash = 0;
      this.hitAges[0] = 9;
      this.hitAges[1] = 9;
      this.hitAges[2] = 9;
      this.mesh.visible = false;
      return;
    }

    const slot = this.hitSlot;
    this.hitSlot = (this.hitSlot + 1) % 3;
    this.hitAges[slot] = 0;

    const dirUniform =
      slot === 0
        ? (this.material.uniforms.uHitDir0.value as THREE.Vector3)
        : slot === 1
          ? (this.material.uniforms.uHitDir1.value as THREE.Vector3)
          : (this.material.uniforms.uHitDir2.value as THREE.Vector3);

    if (localDir.lengthSq() > 0.0001) {
      dirUniform.copy(localDir).normalize();
    } else {
      dirUniform.set(0, 0.2, -1).normalize();
    }

    if (shieldBroken && !this.hideOnZero) {
      this.breakFlash = 1.0;
    }
  }

  /** Per-frame zero-allocation uniform update. */
  public update(dt: number, elapsed: number, shieldRatio: number, isRegenerating = false): void {
    const clamped = Math.max(0, Math.min(1, shieldRatio));

    if (!this.hideOnZero && this.prevShieldRatio > 0.01 && clamped <= 0.005) {
      this.breakFlash = 1.0;
    }
    this.prevShieldRatio = clamped;

    for (let i = 0; i < 3; i++) {
      if (this.hitAges[i] < 2.0) {
        this.hitAges[i] += dt;
      }
    }

    this.breakFlash = this.hideOnZero ? 0 : Math.max(0, this.breakFlash - dt * 3.8);
    const targetRegen = isRegenerating && clamped > 0.01 && clamped < 0.995 ? 0.62 : 0;
    this.regenPulse += (targetRegen - this.regenPulse) * (1 - Math.exp(-5.0 * dt));

    const u = this.material.uniforms;
    u.uTime.value = elapsed;
    u.uShieldRatio.value = clamped;
    u.uBreakFlash.value = this.breakFlash;
    u.uRegenPulse.value = this.regenPulse;
    u.uHitAge0.value = this.hitAges[0];
    u.uHitAge1.value = this.hitAges[1];
    u.uHitAge2.value = this.hitAges[2];

    const maxImpactAge = this.localizedImpact ? 0.78 : 0.42;
    const hasActiveImpact =
      this.hitAges[0] < maxImpactAge ||
      this.hitAges[1] < maxImpactAge ||
      this.hitAges[2] < maxImpactAge;
    this.mesh.visible =
      (clamped > 0.005 && (hasActiveImpact || this.baseOpacity > 0.001)) ||
      this.distantOutline > 0.001 ||
      (!this.hideOnZero && this.breakFlash > 0.008);
  }

  public dispose(): void {
    if (this.ownedGeometry) {
      this.ownedGeometry.dispose();
      this.ownedGeometry = null;
    }
    this.material.dispose();
  }
}
