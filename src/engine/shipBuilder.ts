import * as THREE from 'three';
import { createShipPbrSuite, type ShipPbrSuite } from './shipTextures';
import type { RcsInput, ShipConfig } from './types';

export interface SpacecraftAssembly {
  group: THREE.Group;
  updateThrusters: (
    throttle: number,
    cruiseFactor: number,
    brakeFactor: number,
    rcs: RcsInput,
    elapsed: number,
    angVel?: { x: number; y: number },
  ) => void;
  dispose: () => void;
}

const _colorA = new THREE.Color();
const _colorB = new THREE.Color();
const _tmpColor = new THREE.Color();

const THRUSTER_PLUME_VERT = /* glsl */ `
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

const THRUSTER_PLUME_FRAG = /* glsl */ `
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

  // Smooth laminar plasma flow with bright Gaussian Mach shock diamonds inside the core
  float coreMask = uIsCore > 0.5 ? 1.0 : 0.0;
  float machA = exp(-pow((vT - 0.14) * 9.5, 2.0));
  float machB = exp(-pow((vT - 0.32) * 8.5, 2.0)) * 0.72;
  float machC = exp(-pow((vT - 0.52) * 7.5, 2.0)) * 0.42;
  float shockNodes = (machA + machB + machC) * coreMask;

  float flow = 0.88 + 0.12 * sin(vT * 16.0 - uTime * 38.0 + sin(vAngle * 2.0) * 0.5);
  float flicker = 0.95 + 0.05 * sin(uTime * 46.0 + vT * 5.0);

  vec3 baseHot = mix(uColor, vec3(0.95, 0.99, 1.0), coreMask * 0.62 + shockNodes * 0.38);
  float energy = clamp(0.68 + uPower * 0.56 + uCruise * 0.44, 0.0, 1.85);
  float intensity = energy * (0.95 + shockNodes * 0.52) * flow * flicker;
  float alpha = entryFade * tailFade * softEdge * (uIsCore > 0.5 ? 0.96 : 0.72) * clamp(0.68 + uPower * 0.30 + uCruise * 0.24, 0.0, 1.0);

  vec3 outCol = clamp(baseHot * intensity, vec3(0.0), vec3(1.85));
  gl_FragColor = vec4(outCol, clamp(alpha, 0.0, 0.96));
}
`;

/**
 * Reprojects uniform box/triplanar UVs onto ExtrudeGeometry & custom meshes so
 * architectural panel seams, louvers, and fasteners never stretch along chamfers.
 */
function applyBoxPlanarUVs(geo: THREE.BufferGeometry, tileMeters: number): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  let norm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!norm) {
    geo.computeVertexNormals();
    norm = geo.attributes.normal as THREE.BufferAttribute;
  }
  const uvArr = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.01, tileMeters);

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

/**
 * Creates a precisely sized chamfered box (outer bounds = w × h × d) with box-planar UVs,
 * eliminating harsh 90° edges that betray primitive geometry.
 */
function createBeveledBox(
  w: number,
  h: number,
  d: number,
  bevel: number,
  tileMeters: number,
  bevelSegments = 2,
): THREE.BufferGeometry {
  const b = Math.min(bevel, w * 0.42, h * 0.42, d * 0.42);
  const hw = Math.max(0.005, w * 0.5 - b);
  const hd = Math.max(0.005, d * 0.5 - b);
  const coreH = Math.max(0.005, h - b * 2);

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

/**
 * Properly flips triangle winding after a negative scale mirror (-1, 1, 1)
 * so both hulls share FrontSide culling and identical dynamic specular lighting.
 */
function flipGeometryWinding(geo: THREE.BufferGeometry): void {
  const index = geo.index;
  if (index) {
    const arr = index.array;
    for (let i = 0; i < arr.length; i += 3) {
      const tmp = arr[i + 1];
      arr[i + 1] = arr[i + 2];
      arr[i + 2] = tmp;
    }
    index.needsUpdate = true;
  } else {
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
    for (let i = 0; i < pos.count; i += 3) {
      const x1 = pos.getX(i + 1), y1 = pos.getY(i + 1), z1 = pos.getZ(i + 1);
      pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
      pos.setXYZ(i + 2, x1, y1, z1);
      if (uv) {
        const u1 = uv.getX(i + 1), v1 = uv.getY(i + 1);
        uv.setXY(i + 1, uv.getX(i + 2), uv.getY(i + 2));
        uv.setXY(i + 2, u1, v1);
      }
    }
    pos.needsUpdate = true;
    if (uv) uv.needsUpdate = true;
  }
  geo.computeVertexNormals();
}

/**
 * Builds the heavy multi-branch modular "Corvette Légère Classe 'Éole-X'":
 * - Separated synchronous 1024px Canvas2D PBR textures (albedo, roughness, metalness, bevel normal, emissive)
 * - Strict >= 0.05–0.12 unit geometric separation between every stacked armor plate, trim, and louver
 *   to completely eliminate coplanar z-fighting and texture superposition glitches
 * - Bold, chunky structural modules readable immediately from chase view (reactor pods, cryo tanks,
 *   heavy cooling fins, thick conduits, swept tail stabilizers, armored shroud clamps)
 * - Multi-branch silhouette: dorsal angled V-wings, wide outer main wing branches with auxiliary booster
 *   pods & tip sensor pods, lower ventral X-fork stabilizers, and forward swept prow canards
 */
export function buildSpacecraft(
  config: ShipConfig,
  seed: number,
  plumeTexture: THREE.Texture,
  maxAnisotropy: number,
  glowTexture?: THREE.Texture,
): SpacecraftAssembly {
  const group = new THREE.Group();
  group.name = 'PlayerSpacecraft';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Synchronous high-precision Canvas2D PBR suite (zero noisy JPGs, zero pop-in)
  const pbr: ShipPbrSuite = createShipPbrSuite(seed, config.wear, maxAnisotropy, config.lightsEnabled);

  // Coherent calibrated PBR materials — 3-tone harmonized aerospace palette (Titanium / Slate / Carbon)
  const primaryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xd8e0ea,
      map: pbr.compositeHull.albedo,
      roughnessMap: pbr.compositeHull.roughness,
      metalnessMap: pbr.compositeHull.metalness,
      normalMap: pbr.compositeHull.normal,
      normalScale: new THREE.Vector2(0.84, 0.84),
      emissive: new THREE.Color(0xffffff),
      emissiveMap: pbr.compositeHull.emissive ?? null,
      emissiveIntensity: config.lightsEnabled ? 1.15 : 0.0,
      metalness: 1.0,
      roughness: 1.0,
      clearcoat: 0.24,
      clearcoatRoughness: 0.30,
      envMapIntensity: 0.86,
    }),
  );

  // Secondary anodized slate-grey plating breaking up large white hull expanses
  const hullMidMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x5c687a,
      roughnessMap: pbr.compositeHull.roughness,
      normalMap: pbr.compositeHull.normal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      metalness: 0.54,
      roughness: 0.82,
      clearcoat: 0.16,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.82,
    }),
  );

  const ceramicDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: pbr.thermalArmor.albedo,
      roughnessMap: pbr.thermalArmor.roughness,
      metalnessMap: pbr.thermalArmor.metalness,
      normalMap: pbr.thermalArmor.normal,
      normalScale: new THREE.Vector2(0.92, 0.92),
      metalness: 1.0,
      roughness: 1.0,
      envMapIntensity: 0.72,
    }),
  );

  const engineMetalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xbac5d4,
      map: pbr.machinedMetal.albedo,
      roughnessMap: pbr.machinedMetal.roughness,
      metalnessMap: pbr.machinedMetal.metalness,
      normalMap: pbr.machinedMetal.normal,
      normalScale: new THREE.Vector2(0.88, 0.88),
      metalness: 1.0,
      roughness: 1.0,
      clearcoat: 0.14,
      clearcoatRoughness: 0.34,
      envMapIntensity: 1.02,
    }),
  );

  // Satin aerospace warm-amber livery trim
  const amberTrimMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xcf8426,
      metalness: 0.18,
      roughness: 0.36,
      clearcoat: 0.32,
      clearcoatRoughness: 0.26,
      envMapIntensity: 0.82,
    }),
  );

  // Matte high-temperature carbon-graphite shroud/nozzle liners
  const heatShieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1b212b,
      metalness: 0.48,
      roughness: 0.58,
      envMapIntensity: 0.65,
    }),
  );

  // Optically reflective tinted cockpit glazing
  const canopyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0a1626,
      metalness: 0.12,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      reflectivity: 1.0,
      ior: 1.52,
      transparent: true,
      opacity: 0.84,
      envMapIntensity: 2.0,
    }),
  );

  const navPortMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: config.lightsEnabled ? new THREE.Color(2.0, 0.26, 0.24) : 0x331111,
      toneMapped: false,
    }),
  );
  const navStarboardMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: config.lightsEnabled ? new THREE.Color(0.24, 1.95, 0.72) : 0x113322,
      toneMapped: false,
    }),
  );
  const navWhiteMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: config.lightsEnabled ? new THREE.Color(1.8, 2.0, 2.25) : 0x333840,
      toneMapped: false,
    }),
  );
  const tailBarMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.6, 0.44, 0.22),
      transparent: true,
      opacity: 0.88,
      toneMapped: false,
    }),
  );
  const bayStripMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.45, 0.88, 1.4),
      transparent: true,
      opacity: 0.82,
      toneMapped: false,
    }),
  );
  const thermalRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.thrusterColor).multiplyScalar(1.35),
      transparent: true,
      opacity: 0.80,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'ShipHullRoot';
  group.add(bodyRoot);

  // Modular sub-assembly groups
  const bridgeModule = new THREE.Group();
  bridgeModule.name = 'BridgeModule';
  const cargoBayModule = new THREE.Group();
  cargoBayModule.name = 'CargoBayModule';
  const crossWingModule = new THREE.Group();
  crossWingModule.name = 'CrossWingModule';
  const dorsalVWingModule = new THREE.Group();
  dorsalVWingModule.name = 'DorsalVWingModule';
  const outerWingModule = new THREE.Group();
  outerWingModule.name = 'OuterWingModule';
  const rcsModule = new THREE.Group();
  rcsModule.name = 'RcsModule';
  bodyRoot.add(
    bridgeModule,
    cargoBayModule,
    crossWingModule,
    dorsalVWingModule,
    outerWingModule,
    rcsModule,
  );

  // Shared detail geometries
  const boltGeo = trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.048, 6));
  const createBoltedFlange = (
    parent: THREE.Group,
    zPos: number,
    yPos: number,
    xPos: number,
    radius: number,
    tube: number,
    boltCount: number,
    mat: THREE.Material,
  ) => {
    const ringGeo = trackGeo(new THREE.TorusGeometry(radius, tube, 10, 24));
    const ring = new THREE.Mesh(ringGeo, mat);
    ring.position.set(xPos, yPos, zPos);
    parent.add(ring);

    for (let i = 0; i < boltCount; i++) {
      const ang = (i / boltCount) * Math.PI * 2;
      const bolt = new THREE.Mesh(boltGeo, heatShieldMat);
      bolt.rotation.x = Math.PI / 2;
      bolt.position.set(
        xPos + Math.cos(ang) * radius,
        yPos + Math.sin(ang) * radius,
        zPos + tube * 0.65,
      );
      parent.add(bolt);
    }
  };

  const ledPipGeo = trackGeo(createBeveledBox(0.14, 0.055, 0.06, 0.01, 0.8, 1));
  const pipeClampGeo = trackGeo(createBeveledBox(0.18, 0.16, 0.14, 0.022, 0.9, 1));

  // =========================================================================
  // 1. ELEVATED CENTRAL COMMAND BRIDGE MODULE ("Passerelle centrale")
  // =========================================================================
  // Main bridge hull: y spans [0.32 .. 1.12]
  const bridgeShape = new THREE.Shape();
  bridgeShape.moveTo(0, -0.92);
  bridgeShape.lineTo(0.72, -0.52);
  bridgeShape.lineTo(0.94, 0.34);
  bridgeShape.lineTo(0.86, 2.48);
  bridgeShape.lineTo(0.60, 2.98);
  bridgeShape.lineTo(-0.60, 2.98);
  bridgeShape.lineTo(-0.86, 2.48);
  bridgeShape.lineTo(-0.94, 0.34);
  bridgeShape.lineTo(-0.72, -0.52);
  bridgeShape.closePath();

  const bridgeGeo = trackGeo(
    new THREE.ExtrudeGeometry(bridgeShape, {
      depth: 0.48,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.12,
      bevelSegments: 3,
    }),
  );
  bridgeGeo.rotateX(Math.PI / 2);
  bridgeGeo.translate(0, 0.96, 0);
  applyBoxPlanarUVs(bridgeGeo, 4.2);
  const bridgeMesh = new THREE.Mesh(bridgeGeo, primaryMat);
  bridgeMesh.castShadow = true;
  bridgeMesh.receiveShadow = true;
  bridgeModule.add(bridgeMesh);

  // Upper stepped command cabin: y spans [0.91 .. 1.33]
  const upperCabinShape = new THREE.Shape();
  upperCabinShape.moveTo(-0.58, 0.16);
  upperCabinShape.lineTo(0.58, 0.16);
  upperCabinShape.lineTo(0.64, 1.94);
  upperCabinShape.lineTo(0.44, 2.54);
  upperCabinShape.lineTo(-0.44, 2.54);
  upperCabinShape.lineTo(-0.64, 1.94);
  upperCabinShape.closePath();

  const upperCabinGeo = trackGeo(
    new THREE.ExtrudeGeometry(upperCabinShape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.075,
      bevelSegments: 3,
    }),
  );
  upperCabinGeo.rotateX(Math.PI / 2);
  upperCabinGeo.translate(0, 1.24, 0);
  applyBoxPlanarUVs(upperCabinGeo, 3.6);
  const upperCabin = new THREE.Mesh(upperCabinGeo, primaryMat);
  upperCabin.castShadow = true;
  upperCabin.receiveShadow = true;
  bridgeModule.add(upperCabin);

  // Cockpit interior silhouette (dark tub, dual headrests, crisp glowing holo-console)
  const cockpitTubGeo = trackGeo(createBeveledBox(0.92, 0.24, 0.86, 0.04, 1.6, 1));
  const cockpitTub = new THREE.Mesh(cockpitTubGeo, heatShieldMat);
  cockpitTub.position.set(0, 0.98, -0.2);
  bridgeModule.add(cockpitTub);

  const seatGeo = trackGeo(createBeveledBox(0.22, 0.22, 0.12, 0.03, 1.0, 1));
  for (const side of [-1, 1]) {
    const seat = new THREE.Mesh(seatGeo, ceramicDarkMat);
    seat.position.set(side * 0.22, 1.08, -0.05);
    seat.rotation.x = 0.22;
    bridgeModule.add(seat);
  }

  const hudGlowGeo = trackGeo(new THREE.BoxGeometry(0.54, 0.032, 0.18));
  const hudGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: config.lightsEnabled ? new THREE.Color(0.35, 0.9, 1.35) : 0x1e2a38,
      transparent: true,
      opacity: 0.72,
      toneMapped: false,
    }),
  );
  const hudGlow = new THREE.Mesh(hudGlowGeo, hudGlowMat);
  hudGlow.position.set(0, 1.06, -0.45);
  hudGlow.rotation.x = -0.35;
  bridgeModule.add(hudGlow);

  // Multi-faceted forward canopy glazing + chamfered frame mullions
  const canopyBlockGeo = trackGeo(new THREE.CylinderGeometry(0.52, 0.72, 1.06, 6));
  canopyBlockGeo.rotateX(Math.PI / 2);
  canopyBlockGeo.rotateZ(Math.PI / 6);
  canopyBlockGeo.scale(1.06, 0.44, 1.0);
  const canopyMesh = new THREE.Mesh(canopyBlockGeo, canopyMat);
  canopyMesh.position.set(0, 1.07, -0.2);
  canopyMesh.rotation.x = 0.24;
  bridgeModule.add(canopyMesh);

  const mullionGeo = trackGeo(createBeveledBox(0.06, 0.055, 0.98, 0.014, 1.0, 1));
  for (const side of [-1, 1]) {
    const mullion = new THREE.Mesh(mullionGeo, engineMetalMat);
    mullion.position.set(side * 0.41, 1.15, -0.22);
    mullion.rotation.x = 0.24;
    mullion.rotation.y = side * 0.16;
    bridgeModule.add(mullion);
  }
  const browBarGeo = trackGeo(createBeveledBox(0.96, 0.08, 0.14, 0.02, 1.2, 1));
  const browBar = new THREE.Mesh(browBarGeo, engineMetalMat);
  browBar.position.set(0, 1.27, 0.18);
  bridgeModule.add(browBar);

  // Dorsal circular radar/sensor turret drum sitting cleanly ABOVE cabin roof (y = 1.33)
  const dishBaseGeo = trackGeo(new THREE.CylinderGeometry(0.39, 0.46, 0.12, 24));
  applyBoxPlanarUVs(dishBaseGeo, 1.8);
  const dishBase = new THREE.Mesh(dishBaseGeo, ceramicDarkMat);
  dishBase.position.set(0, 1.39, 0.92); // [1.33 .. 1.45]
  dishBase.castShadow = true;
  bridgeModule.add(dishBase);

  const dishCenterGeo = trackGeo(new THREE.CylinderGeometry(0.24, 0.30, 0.16, 20));
  const dishCenter = new THREE.Mesh(dishCenterGeo, engineMetalMat);
  dishCenter.position.set(0, 1.50, 0.92); // [1.42 .. 1.58]
  bridgeModule.add(dishCenter);

  const dishRimGeo = trackGeo(new THREE.TorusGeometry(0.38, 0.036, 10, 24));
  dishRimGeo.rotateX(Math.PI / 2);
  const dishRim = new THREE.Mesh(dishRimGeo, engineMetalMat);
  dishRim.position.set(0, 1.45, 0.92);
  bridgeModule.add(dishRim);

  // Heavy chunky dorsal reactor hump & sensor spine pod (clearly proud above cabin roof y = 1.33)
  const dorsalPodGeo = trackGeo(createBeveledBox(1.04, 0.32, 1.22, 0.055, 2.2, 2));
  const dorsalPod = new THREE.Mesh(dorsalPodGeo, hullMidMat);
  dorsalPod.position.set(0, 1.46, 2.02); // [1.30 .. 1.62]
  dorsalPod.castShadow = true;
  dorsalPod.receiveShadow = true;
  bridgeModule.add(dorsalPod);

  // Armored rear cap & cooling louver recess atop the dorsal reactor pod (strict Z clearance)
  const dorsalCapGeo = trackGeo(createBeveledBox(0.76, 0.14, 0.84, 0.03, 1.8, 1));
  const dorsalCap = new THREE.Mesh(dorsalCapGeo, ceramicDarkMat);
  dorsalCap.position.set(0, 1.66, 2.06); // [1.59 .. 1.73] — proud of dorsalPod top 1.62
  bridgeModule.add(dorsalCap);

  const dorsalVentGeo = trackGeo(createBeveledBox(0.62, 0.18, 0.16, 0.025, 1.2, 1));
  const dorsalVent = new THREE.Mesh(dorsalVentGeo, heatShieldMat);
  dorsalVent.position.set(0, 1.48, 2.66); // [2.58 .. 2.74] — proud of dorsalPod rear 2.63
  bridgeModule.add(dorsalVent);

  // Bold vertical comms mast with T-bar radar crossbar mounted on right rear of dorsal pod
  const mastBaseGeo = trackGeo(createBeveledBox(0.20, 0.14, 0.34, 0.03, 1.0, 1));
  const mastBase = new THREE.Mesh(mastBaseGeo, ceramicDarkMat);
  mastBase.position.set(0.36, 1.68, 1.82); // [1.61 .. 1.75]
  bridgeModule.add(mastBase);

  const mastWhipGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.038, 0.68, 8));
  const mastWhip = new THREE.Mesh(mastWhipGeo, engineMetalMat);
  mastWhip.position.set(0.36, 2.02, 1.94);
  mastWhip.rotation.x = 0.28;
  bridgeModule.add(mastWhip);

  const radarBarGeo = trackGeo(createBeveledBox(0.46, 0.06, 0.09, 0.015, 0.8, 1));
  const radarBar = new THREE.Mesh(radarBarGeo, amberTrimMat);
  radarBar.position.set(0.36, 2.28, 2.02);
  bridgeModule.add(radarBar);

  // Thick dorsal amber trim rails & chunky titanium coolant conduits running clearly outside dorsalPod
  const podTrimGeo = trackGeo(createBeveledBox(0.14, 0.08, 1.12, 0.018, 1.2, 1));
  const bridgePipeGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.062, 1.64, 12));
  bridgePipeGeo.rotateX(Math.PI / 2);
  for (const side of [-1, 1]) {
    // Amber raised bar on top of upperCabin forward flanks (y: [1.31 .. 1.39], proud by 0.06)
    const trim = new THREE.Mesh(podTrimGeo, amberTrimMat);
    trim.position.set(side * 0.56, 1.35, 0.96);
    bridgeModule.add(trim);

    // Big armored coolant pipes flanking dorsalPod (clear of pod sides at x = ±0.52)
    const bPipe = new THREE.Mesh(bridgePipeGeo, engineMetalMat);
    bPipe.position.set(side * 0.62, 1.40, 2.06);
    bridgeModule.add(bPipe);
    for (const cz of [1.56, 2.08, 2.58]) {
      const clamp = new THREE.Mesh(pipeClampGeo, heatShieldMat);
      clamp.position.set(side * 0.62, 1.40, cz);
      bridgeModule.add(clamp);
    }

    // Thick side armor shoulder rails on upper bridge flank
    const railGeo = trackGeo(createBeveledBox(0.12, 0.14, 0.84, 0.025, 1.0, 1));
    const rail = new THREE.Mesh(railGeo, ceramicDarkMat);
    rail.position.set(side * 0.72, 1.12, 2.24);
    bridgeModule.add(rail);
  }

  // Sculpted beveled stern armor bulkhead: z spans [2.64 .. 3.08]
  const sternFrameGeo = trackGeo(createBeveledBox(1.36, 0.68, 0.44, 0.06, 2.2, 2));
  const sternFrame = new THREE.Mesh(sternFrameGeo, ceramicDarkMat);
  sternFrame.position.set(0, 0.72, 2.86);
  sternFrame.castShadow = true;
  sternFrame.receiveShadow = true;
  bridgeModule.add(sternFrame);

  // Heavy flanking buttresses, BIG pressurized cryogenic tanks, and chunky attitude verniers
  const buttressGeo = trackGeo(createBeveledBox(0.38, 0.72, 0.82, 0.055, 1.8, 2));
  const tankGeo = trackGeo(new THREE.CylinderGeometry(0.19, 0.19, 0.64, 16));
  const tankCapGeo = trackGeo(new THREE.SphereGeometry(0.19, 16, 12));
  const tankBandGeo = trackGeo(new THREE.TorusGeometry(0.198, 0.028, 10, 20));
  tankBandGeo.rotateX(Math.PI / 2);
  const vernierGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.145, 0.28, 14));
  vernierGeo.rotateX(Math.PI / 2);
  const vernierGlowGeo = trackGeo(new THREE.CircleGeometry(0.088, 14));
  const cornerBracketGeo = trackGeo(createBeveledBox(0.28, 0.16, 0.18, 0.025, 0.9, 1));

  for (const side of [-1, 1]) {
    const buttress = new THREE.Mesh(buttressGeo, hullMidMat);
    buttress.position.set(side * 0.74, 0.74, 2.74);
    buttress.castShadow = true;
    bridgeModule.add(buttress);

    // Big pressurized vertical cryogenic tanks clearly visible from chase view
    const tx = side * 0.92;
    const ty = 0.72;
    const tz = 2.98;
    const tank = new THREE.Mesh(tankGeo, engineMetalMat);
    tank.position.set(tx, ty, tz);
    tank.castShadow = true;
    bridgeModule.add(tank);
    const capT = new THREE.Mesh(tankCapGeo, ceramicDarkMat);
    capT.position.set(tx, ty + 0.32, tz);
    bridgeModule.add(capT);
    const capB = new THREE.Mesh(tankCapGeo, ceramicDarkMat);
    capB.position.set(tx, ty - 0.32, tz);
    bridgeModule.add(capB);
    for (const by of [-0.15, 0.15]) {
      const band = new THREE.Mesh(tankBandGeo, by > 0 ? amberTrimMat : heatShieldMat);
      band.position.set(tx, ty + by, tz);
      bridgeModule.add(band);
    }

    // Thick amber corner bumper clamp (z: [3.02 .. 3.20], clearly proud of sternFrame rear 3.08)
    const cBr = new THREE.Mesh(cornerBracketGeo, amberTrimMat);
    cBr.position.set(side * 0.58, 0.42, 3.11);
    bridgeModule.add(cBr);

    // Rear auxiliary vernier attitude thruster pod (z: [3.04 .. 3.32])
    const vern = new THREE.Mesh(vernierGeo, heatShieldMat);
    vern.position.set(side * 0.46, 0.34, 3.18);
    bridgeModule.add(vern);
    const vGlow = new THREE.Mesh(vernierGlowGeo, bayStripMat);
    vGlow.position.set(side * 0.46, 0.34, 3.33);
    bridgeModule.add(vGlow);

    // Bold telemetry lights flanking the dorsal reactor rear vent
    const pip = new THREE.Mesh(ledPipGeo, side === -1 ? bayStripMat : amberTrimMat);
    pip.position.set(side * 0.38, 1.48, 2.66); // proud of dorsalPod rear 2.63
    bridgeModule.add(pip);
  }

  // Strictly stepped stern radiator grill (sternFrame rear = 3.08)
  const sternGrillGeo = trackGeo(createBeveledBox(0.98, 0.40, 0.14, 0.024, 1.6, 1));
  const sternGrill = new THREE.Mesh(sternGrillGeo, heatShieldMat);
  sternGrill.position.set(0, 0.72, 3.12); // [3.05 .. 3.19]
  bridgeModule.add(sternGrill);

  // Heavy machined horizontal cooling slats (rear = 3.27)
  const slatGeo = trackGeo(createBeveledBox(0.86, 0.052, 0.14, 0.012, 1.2, 1));
  for (let i = -2; i <= 2; i++) {
    const slat = new THREE.Mesh(slatGeo, engineMetalMat);
    slat.position.set(0, 0.72 + i * 0.076, 3.20);
    slat.rotation.x = 0.28;
    bridgeModule.add(slat);
  }
  const grillSpineGeo = trackGeo(createBeveledBox(0.11, 0.44, 0.18, 0.02, 0.9, 1));
  const grillSpine = new THREE.Mesh(grillSpineGeo, ceramicDarkMat);
  grillSpine.position.set(0, 0.72, 3.22); // [3.13 .. 3.31]
  bridgeModule.add(grillSpine);

  // Twin chunky aft marker light bars with beveled bezels (stepped forward/back by >= 0.05)
  const tailBezelGeo = trackGeo(createBeveledBox(0.36, 0.12, 0.10, 0.016, 0.9, 1));
  const tailBarGeo = trackGeo(createBeveledBox(0.28, 0.072, 0.08, 0.012, 0.8, 1));
  for (const side of [-1, 1]) {
    const bezel = new THREE.Mesh(tailBezelGeo, engineMetalMat);
    bezel.position.set(side * 0.46, 0.99, 3.12); // [3.07 .. 3.17]
    bridgeModule.add(bezel);
    const tBar = new THREE.Mesh(tailBarGeo, tailBarMat);
    tBar.position.set(side * 0.46, 0.99, 3.18); // [3.14 .. 3.22]
    bridgeModule.add(tBar);
  }
  const centerStatusGeo = trackGeo(createBeveledBox(0.32, 0.056, 0.08, 0.012, 0.8, 1));
  const centerStatus = new THREE.Mesh(centerStatusGeo, bayStripMat);
  centerStatus.position.set(0, 1.00, 3.15); // [3.11 .. 3.19]
  bridgeModule.add(centerStatus);

  // Dorsal aft anti-collision strobe beacon atop dorsalCap (y = 1.73)
  const beaconGeo = trackGeo(createBeveledBox(0.20, 0.09, 0.28, 0.02, 0.8, 1));
  const beacon = new THREE.Mesh(beaconGeo, navWhiteMat);
  beacon.position.set(0, 1.76, 2.24);
  bridgeModule.add(beacon);

  const strobeSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: glowTexture ?? plumeTexture,
      color: new THREE.Color(1.4, 1.75, 2.2),
      transparent: true,
      opacity: config.lightsEnabled ? 0.5 : 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const strobeSprite = new THREE.Sprite(strobeSpriteMat);
  strobeSprite.position.set(0, 1.84, 2.24);
  strobeSprite.scale.setScalar(0.58);
  bridgeModule.add(strobeSprite);

  // =========================================================================
  // 2. NEW BRANCH 1 — TWIN BOLD DORSAL ANGLED V-WINGS / RADIATOR SAILS
  // =========================================================================
  const createDorsalVWing = (side: -1 | 1) => {
    const vGroup = new THREE.Group();
    vGroup.position.set(side * 0.68, 1.04, 1.98);
    vGroup.rotation.z = side * 0.58; // dramatic outward/upward V-angle
    dorsalVWingModule.add(vGroup);

    const bladeShape = new THREE.Shape();
    bladeShape.moveTo(0, -0.45);
    bladeShape.lineTo(1.52, 0.42);
    bladeShape.lineTo(1.52, 1.48);
    bladeShape.lineTo(0, 1.06);
    bladeShape.closePath();

    const bladeGeo = trackGeo(
      new THREE.ExtrudeGeometry(bladeShape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    bladeGeo.rotateX(Math.PI / 2);
    bladeGeo.translate(0, 0.07, 0); // y spans [-0.115 .. +0.115]
    if (side === -1) {
      bladeGeo.scale(-1, 1, 1);
      flipGeometryWinding(bladeGeo);
    }
    applyBoxPlanarUVs(bladeGeo, 2.6);

    const blade = new THREE.Mesh(bladeGeo, primaryMat);
    blade.castShadow = true;
    blade.receiveShadow = true;
    vGroup.add(blade);

    // Bold inset slate radiator armor panel mounted proudly on BOTH faces (no z-fight!)
    const panelGeo = trackGeo(createBeveledBox(0.92, 0.30, 0.56, 0.025, 1.6, 1));
    const panel = new THREE.Mesh(panelGeo, hullMidMat);
    panel.position.set(side * 0.78, 0.0, 0.68); // spans [-0.15 .. +0.15], proud by 0.035+
    panel.rotation.y = side * -0.26;
    vGroup.add(panel);

    // Root shoulder cuff anchoring V-wing solidly into bridge bulkhead
    const rootGeo = trackGeo(createBeveledBox(0.38, 0.34, 1.54, 0.045, 1.8, 2));
    const root = new THREE.Mesh(rootGeo, ceramicDarkMat);
    root.position.set(side * 0.14, 0.0, 0.30);
    vGroup.add(root);

    // Tip sensor/capacitor pod capping the V-wing branch
    const tipPodGeo = trackGeo(createBeveledBox(0.24, 0.24, 1.28, 0.04, 1.5, 2));
    const tipPod = new THREE.Mesh(tipPodGeo, ceramicDarkMat);
    tipPod.position.set(side * 1.58, 0.0, 0.94);
    tipPod.castShadow = true;
    vGroup.add(tipPod);

    const tipStripeGeo = trackGeo(createBeveledBox(0.28, 0.08, 0.88, 0.015, 1.0, 1));
    const tipStripe = new THREE.Mesh(tipStripeGeo, amberTrimMat);
    tipStripe.position.set(side * 1.58, 0.14, 0.94); // cleanly atop tipPod (top 0.12)
    vGroup.add(tipStripe);

    const tipLight = new THREE.Mesh(ledPipGeo, side === -1 ? navPortMat : navStarboardMat);
    tipLight.position.set(side * 1.58, 0.0, 1.62); // proud of tipPod rear (1.58)
    vGroup.add(tipLight);
  };

  createDorsalVWing(-1);
  createDorsalVWing(1);

  // =========================================================================
  // 3. BEVELED VENTRAL DOCKING & CARGO BAY MODULE ("Soute centrale")
  // =========================================================================
  const bayShape = new THREE.Shape();
  bayShape.moveTo(0, -0.44);
  bayShape.lineTo(0.68, -0.14);
  bayShape.lineTo(0.76, 2.38);
  bayShape.lineTo(0.58, 2.78);
  bayShape.lineTo(-0.58, 2.78);
  bayShape.lineTo(-0.76, 2.38);
  bayShape.lineTo(-0.68, -0.14);
  bayShape.closePath();

  const bayGeo = trackGeo(
    new THREE.ExtrudeGeometry(bayShape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.11,
      bevelSize: 0.10,
      bevelSegments: 2,
    }),
  );
  bayGeo.rotateX(Math.PI / 2);
  bayGeo.translate(0, 0.36, 0);
  applyBoxPlanarUVs(bayGeo, 3.0);
  const bayOuter = new THREE.Mesh(bayGeo, ceramicDarkMat);
  bayOuter.castShadow = true;
  bayOuter.receiveShadow = true;
  cargoBayModule.add(bayOuter);

  // Beveled fore/aft cargo bay blast doors + strictly stepped light bars & ribs
  const bayDoorGeo = trackGeo(createBeveledBox(0.98, 0.28, 0.12, 0.028, 1.6, 1));
  const bayDoorFront = new THREE.Mesh(bayDoorGeo, heatShieldMat);
  bayDoorFront.position.set(0, 0.18, -0.49);
  cargoBayModule.add(bayDoorFront);

  const bayDoorRear = new THREE.Mesh(bayDoorGeo, heatShieldMat);
  bayDoorRear.position.set(0, 0.18, 2.84); // rear face = 2.90
  cargoBayModule.add(bayDoorRear);

  const bayLightBarGeo = trackGeo(createBeveledBox(0.84, 0.055, 0.06, 0.012, 1.0, 1));
  const bayLightFront = new THREE.Mesh(bayLightBarGeo, bayStripMat);
  bayLightFront.position.set(0, 0.32, -0.54);
  cargoBayModule.add(bayLightFront);

  const bayLightRear = new THREE.Mesh(bayLightBarGeo, bayStripMat);
  bayLightRear.position.set(0, 0.32, 2.94); // [2.91 .. 2.97]
  cargoBayModule.add(bayLightRear);

  // Heavy aft structural stiffeners, umbilical conduits, and chunky armored keel skids
  const bayRibGeo = trackGeo(createBeveledBox(0.11, 0.32, 0.18, 0.018, 1.0, 1));
  for (const rx of [-0.38, 0, 0.38]) {
    const rib = new THREE.Mesh(bayRibGeo, engineMetalMat);
    rib.position.set(rx, 0.17, 2.96); // [2.87 .. 3.05]
    cargoBayModule.add(rib);
  }

  // Heavy central ventral keel spine pod
  const keelBlockGeo = trackGeo(createBeveledBox(0.46, 0.22, 1.72, 0.045, 2.0, 2));
  const keelBlock = new THREE.Mesh(keelBlockGeo, hullMidMat);
  keelBlock.position.set(0, -0.18, 1.98);
  cargoBayModule.add(keelBlock);

  const skidGeo = trackGeo(createBeveledBox(0.22, 0.16, 2.25, 0.035, 2.0, 1));
  const hoseGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.72, 12));
  for (const side of [-1, 1]) {
    const skid = new THREE.Mesh(skidGeo, hullMidMat);
    skid.position.set(side * 0.62, -0.08, 1.55);
    cargoBayModule.add(skid);

    const hose = new THREE.Mesh(hoseGeo, engineMetalMat);
    hose.position.set(side * 0.64, 0.26, 2.74);
    hose.rotation.z = side * -0.42;
    cargoBayModule.add(hose);

    const dockBeacon = new THREE.Mesh(ledPipGeo, tailBarMat);
    dockBeacon.position.set(side * 0.58, 0.18, 2.96); // clearly proud of bayDoorRear
    cargoBayModule.add(dockBeacon);
  }

  // Ventral precision docking collar ring
  const dockRingGeo = trackGeo(new THREE.CylinderGeometry(0.48, 0.52, 0.12, 24));
  applyBoxPlanarUVs(dockRingGeo, 1.8);
  const dockRing = new THREE.Mesh(dockRingGeo, engineMetalMat);
  dockRing.position.set(0, -0.14, 1.18);
  cargoBayModule.add(dockRing);

  const dockSealGeo = trackGeo(new THREE.TorusGeometry(0.39, 0.042, 8, 24));
  dockSealGeo.rotateX(Math.PI / 2);
  const dockSeal = new THREE.Mesh(dockSealGeo, heatShieldMat);
  dockSeal.position.set(0, -0.20, 1.18);
  cargoBayModule.add(dockSeal);

  // =========================================================================
  // 4. NORMALIZED GULL-WING CROSS-PYLONS + HEAVY REAR CONDUIT TRENCH
  // =========================================================================
  const wingTrenchPipeGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 1.86, 12));
  wingTrenchPipeGeo.rotateZ(Math.PI / 2);
  const wingRibGeo = trackGeo(createBeveledBox(0.13, 0.58, 0.34, 0.024, 1.1, 1));
  const wingCapGeo = trackGeo(createBeveledBox(1.94, 0.44, 0.20, 0.032, 2.2, 1));
  const wingTopPlateGeo = trackGeo(createBeveledBox(1.36, 0.14, 1.18, 0.032, 2.2, 2));
  const wingBoxGeo = trackGeo(createBeveledBox(0.52, 0.38, 0.34, 0.04, 1.2, 2));
  const wingStrutGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.115, 1.48, 12));
  const wingStripeLocalGeo = trackGeo(createBeveledBox(1.18, 0.065, 0.18, 0.014, 1.2, 1));

  const createCrossPylon = (side: -1 | 1) => {
    const pylonGroup = new THREE.Group();
    pylonGroup.position.set(side * 0.68, 0.42, 0.12);
    pylonGroup.rotation.z = side * -0.18;
    crossWingModule.add(pylonGroup);

    // Pylon y spans [-0.28 .. +0.28]
    const pylonShape = new THREE.Shape();
    pylonShape.moveTo(0, 0.08);
    pylonShape.lineTo(1.94, 0.74);
    pylonShape.lineTo(1.94, 2.48);
    pylonShape.lineTo(0, 2.02);
    pylonShape.closePath();

    const pylonGeo = trackGeo(
      new THREE.ExtrudeGeometry(pylonShape, {
        depth: 0.36,
        bevelEnabled: true,
        bevelThickness: 0.10,
        bevelSize: 0.085,
        bevelSegments: 3,
      }),
    );
    pylonGeo.rotateX(Math.PI / 2);
    pylonGeo.translate(0, 0.18, 0);
    if (side === -1) {
      pylonGeo.scale(-1, 1, 1);
      flipGeometryWinding(pylonGeo);
    }
    applyBoxPlanarUVs(pylonGeo, 3.6);

    const pylon = new THREE.Mesh(pylonGeo, primaryMat);
    pylon.castShadow = true;
    pylon.receiveShadow = true;
    pylonGroup.add(pylon);

    const rearYaw = side * -Math.atan2(2.48 - 2.02, 1.94);

    // Chunky raised slate-armor upper deck plate (y: [0.27 .. 0.41], proud by 0.13 above pylon!)
    const topPlate = new THREE.Mesh(wingTopPlateGeo, hullMidMat);
    topPlate.position.set(side * 0.98, 0.34, 1.44);
    topPlate.rotation.y = rearYaw;
    topPlate.castShadow = true;
    pylonGroup.add(topPlate);

    // Amber livery armor bar mounted directly INSIDE pylonGroup atop topPlate (y: [0.41 .. 0.475])
    const wingStripe = new THREE.Mesh(wingStripeLocalGeo, amberTrimMat);
    wingStripe.position.set(side * 0.98, 0.44, 1.24);
    wingStripe.rotation.y = rearYaw;
    pylonGroup.add(wingStripe);

    // Heavy top-deck longitudinal fuel-transfer pipe running cleanly AFT of topPlate
    const deckPipe = new THREE.Mesh(wingTrenchPipeGeo, engineMetalMat);
    deckPipe.scale.set(0.76, 0.85, 0.85);
    deckPipe.position.set(side * 0.98, 0.36, 1.96);
    deckPipe.rotation.y = rearYaw;
    pylonGroup.add(deckPipe);

    // Exposed rear trailing-edge heavy mechanical trench (pushed clearly back to z = 2.34)
    const trenchGroup = new THREE.Group();
    trenchGroup.position.set(side * 0.97, 0.0, 2.34);
    trenchGroup.rotation.y = rearYaw;
    pylonGroup.add(trenchGroup);

    const capSpar = new THREE.Mesh(wingCapGeo, ceramicDarkMat);
    capSpar.position.set(0, 0.0, 0.04); // z: [-0.06 .. +0.14]
    trenchGroup.add(capSpar);

    // Twin big exposed titanium coolant/power pipes spanning bridge ↔ nacelle
    for (const py of [-0.11, 0.11]) {
      const pipe = new THREE.Mesh(wingTrenchPipeGeo, engineMetalMat);
      pipe.position.set(0, py, 0.22); // clearly clear of capSpar front/back
      trenchGroup.add(pipe);
    }

    // 4 heavy vertical structural bulkhead gusset ribs dividing the rear trench
    for (const rx of [-0.72, -0.24, 0.24, 0.72]) {
      const rib = new THREE.Mesh(wingRibGeo, Math.abs(rx) > 0.5 ? hullMidMat : heatShieldMat);
      rib.position.set(rx, 0.0, 0.16);
      trenchGroup.add(rib);
    }

    // Large capacitor / power junction box + bold status pip on the trailing edge
    const jBox = new THREE.Mesh(wingBoxGeo, hullMidMat);
    jBox.position.set(side * -0.24, 0.02, 0.22); // rear = 0.39
    trenchGroup.add(jBox);

    const jPip = new THREE.Mesh(ledPipGeo, bayStripMat);
    jPip.position.set(side * -0.24, 0.08, 0.42); // cleanly proud of jBox rear 0.39
    trenchGroup.add(jPip);

    const amberClamp = new THREE.Mesh(pipeClampGeo, amberTrimMat);
    amberClamp.position.set(side * 0.44, 0.11, 0.22);
    trenchGroup.add(amberClamp);

    // Beveled leading-edge thermal armor spar
    const sparGeo = trackGeo(createBeveledBox(1.94, 0.28, 0.30, 0.045, 2.2, 2));
    const spar = new THREE.Mesh(sparGeo, ceramicDarkMat);
    spar.position.set(side * 1.56, 0.26, 0.48);
    spar.rotation.y = side * -0.34;
    spar.rotation.z = side * -0.18;
    crossWingModule.add(spar);

    // Heavy diagonal undercarriage structural truss strut bracing cargo bay ↔ gull-wing underside
    const strut = new THREE.Mesh(wingStrutGeo, engineMetalMat);
    strut.position.set(side * 1.24, -0.02, 1.88);
    strut.rotation.z = side * -1.32;
    strut.rotation.y = side * -0.22;
    crossWingModule.add(strut);

    // Bold chamfered gunmetal structural collar cuffs joining wing ↔ bridge and wing ↔ boom
    const cuffOuterGeo = trackGeo(createBeveledBox(0.46, 0.72, 1.94, 0.055, 2.2, 2));
    const cuffOuter = new THREE.Mesh(cuffOuterGeo, ceramicDarkMat);
    cuffOuter.position.set(side * 2.16, 0.12, 1.78);
    cuffOuter.castShadow = true;
    crossWingModule.add(cuffOuter);

    const cuffInnerGeo = trackGeo(createBeveledBox(0.36, 0.62, 1.80, 0.05, 2.0, 2));
    const cuffInner = new THREE.Mesh(cuffInnerGeo, ceramicDarkMat);
    cuffInner.position.set(side * 0.80, 0.42, 1.24);
    crossWingModule.add(cuffInner);
  };

  createCrossPylon(-1);
  createCrossPylon(1);

  // =========================================================================
  // 5. TWIN CATAMARAN HULLS, MULTI-BRANCH WINGS & PROPULSION NACELLES
  // =========================================================================
  // Multi-stage machined LatheGeometry fusion nacelle with cooling ribs
  const nacellePts = [
    new THREE.Vector2(0.41, 0.0),
    new THREE.Vector2(0.52, 0.18),
    new THREE.Vector2(0.53, 0.58),
    new THREE.Vector2(0.47, 0.64),
    new THREE.Vector2(0.51, 0.70),
    new THREE.Vector2(0.50, 1.14),
    new THREE.Vector2(0.44, 1.22),
    new THREE.Vector2(0.47, 1.32),
    new THREE.Vector2(0.43, 1.58),
    new THREE.Vector2(0.37, 1.82),
  ];
  const nacelleGeo = trackGeo(new THREE.LatheGeometry(nacellePts, 28));
  nacelleGeo.rotateX(Math.PI / 2);

  const nozzleRingGeo = trackGeo(new THREE.TorusGeometry(0.36, 0.068, 14, 28));
  const nozzleInnerGeo = trackGeo(new THREE.CylinderGeometry(0.33, 0.26, 0.54, 24, 1, true));
  nozzleInnerGeo.rotateX(Math.PI / 2);

  const thermalRingGeo = trackGeo(new THREE.TorusGeometry(0.285, 0.025, 10, 24));

  // Volumetric thruster plume geometries (axis z: 0..1)
  const plumeCoreGeo = trackGeo(new THREE.CylinderGeometry(0.04, 0.21, 1.0, 20, 8, true));
  plumeCoreGeo.rotateX(Math.PI / 2);
  plumeCoreGeo.translate(0, 0, 0.5);

  const plumeOuterGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.30, 1.0, 22, 8, true));
  plumeOuterGeo.rotateX(Math.PI / 2);
  plumeOuterGeo.translate(0, 0, 0.5);

  const discGeo = trackGeo(new THREE.CircleGeometry(0.25, 22));
  const statorFinGeo = trackGeo(createBeveledBox(0.54, 0.04, 0.13, 0.01, 0.8, 1));
  const actuatorGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.036, 0.56, 8));
  actuatorGeo.rotateX(Math.PI / 2);

  const innerCoreMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: THRUSTER_PLUME_VERT,
      fragmentShader: THRUSTER_PLUME_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 0.35 },
        uCruise: { value: 0 },
        uColor: { value: new THREE.Color(config.thrusterColor) },
        uIsCore: { value: 1.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: true,
    }),
  );

  const outerPlumeMat = trackMat(
    new THREE.ShaderMaterial({
      vertexShader: THRUSTER_PLUME_VERT,
      fragmentShader: THRUSTER_PLUME_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 0.35 },
        uCruise: { value: 0 },
        uColor: { value: new THREE.Color(config.thrusterColor) },
        uIsCore: { value: 0.0 },
        uTurnBend: { value: new THREE.Vector2(0, 0) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.FrontSide,
      toneMapped: true,
    }),
  );

  const engineGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.thrusterColor).multiplyScalar(1.05),
      map: glowTexture ?? plumeTexture,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: true,
    }),
  );

  const nozzleGlowSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: glowTexture ?? plumeTexture,
      color: new THREE.Color(config.thrusterColor).multiplyScalar(0.95),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: true,
    }),
  );

  const auxGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.thrusterColor).multiplyScalar(1.15),
      transparent: true,
      opacity: 0.78,
      toneMapped: false,
    }),
  );

  const plumesCore: THREE.Mesh[] = [];
  const plumesOuter: THREE.Mesh[] = [];
  const nozzleSprites: THREE.Sprite[] = [];
  const rcsPodGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.11, 0.16, 10));

  const createBoom = (side: -1 | 1) => {
    const boomMod = new THREE.Group();
    boomMod.name = side === -1 ? 'PortBoomModule' : 'StarboardBoomModule';
    const propMod = new THREE.Group();
    propMod.name = side === -1 ? 'PortPropulsionModule' : 'StarboardPropulsionModule';
    bodyRoot.add(boomMod, propMod);

    const boomX = side * 2.62;

    // Long normalized catamaran outer hull: y spans [-0.44 .. +0.44], rear z = 3.34
    const boomShape = new THREE.Shape();
    boomShape.moveTo(-0.34, -5.75);
    boomShape.lineTo(0.32, -5.75);
    boomShape.lineTo(0.56, -1.55);
    boomShape.lineTo(0.72, 1.35);
    boomShape.lineTo(0.60, 3.22);
    boomShape.lineTo(-0.52, 3.22);
    boomShape.lineTo(-0.58, 1.35);
    boomShape.lineTo(-0.42, -1.55);
    boomShape.closePath();

    const boomGeo = trackGeo(
      new THREE.ExtrudeGeometry(boomShape, {
        depth: 0.56,
        bevelEnabled: true,
        bevelThickness: 0.16,
        bevelSize: 0.12,
        bevelSegments: 3,
      }),
    );
    boomGeo.rotateX(Math.PI / 2);
    boomGeo.translate(0, 0.28, 0);
    if (side === -1) {
      boomGeo.scale(-1, 1, 1);
      flipGeometryWinding(boomGeo);
    }
    applyBoxPlanarUVs(boomGeo, 5.2);

    const boom = new THREE.Mesh(boomGeo, primaryMat);
    boom.position.set(boomX, 0.0, 0);
    boom.castShadow = true;
    boom.receiveShadow = true;
    boomMod.add(boom);

    // Upper stepped engine cowl spine: y spans [0.25 .. 0.71]
    const cowlShape = new THREE.Shape();
    cowlShape.moveTo(-0.36, -0.88);
    cowlShape.lineTo(0.38, -0.88);
    cowlShape.lineTo(0.50, 1.25);
    cowlShape.lineTo(0.42, 3.18);
    cowlShape.lineTo(-0.42, 3.18);
    cowlShape.lineTo(-0.48, 1.25);
    cowlShape.closePath();

    const cowlGeo = trackGeo(
      new THREE.ExtrudeGeometry(cowlShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelThickness: 0.09,
        bevelSize: 0.075,
        bevelSegments: 3,
      }),
    );
    cowlGeo.rotateX(Math.PI / 2);
    cowlGeo.translate(0, 0.62, 0);
    if (side === -1) {
      cowlGeo.scale(-1, 1, 1);
      flipGeometryWinding(cowlGeo);
    }
    applyBoxPlanarUVs(cowlGeo, 3.8);

    const cowl = new THREE.Mesh(cowlGeo, primaryMat);
    cowl.position.set(boomX, 0.0, 0);
    cowl.castShadow = true;
    cowl.receiveShadow = true;
    boomMod.add(cowl);

    // -----------------------------------------------------------------------
    // CHUNKY DORSAL BOOM REACTOR HOUSING (zero z-fight against cowl top 0.71!)
    // -----------------------------------------------------------------------
    const deckCapGeo = trackGeo(createBeveledBox(0.84, 0.26, 2.22, 0.048, 2.2, 2));
    const deckCap = new THREE.Mesh(deckCapGeo, hullMidMat);
    deckCap.position.set(boomX, 0.82, 1.48); // y spans [0.69 .. 0.95], proud by 0.24!
    deckCap.castShadow = true;
    boomMod.add(deckCap);

    // Bold amber armor bar sitting cleanly ATOP deckCap (y: [0.94 .. 1.01])
    const cowlStripeGeo = trackGeo(createBeveledBox(0.22, 0.07, 1.92, 0.016, 1.6, 1));
    const cowlStripe = new THREE.Mesh(cowlStripeGeo, amberTrimMat);
    cowlStripe.position.set(boomX - side * 0.16, 0.975, 1.48);
    boomMod.add(cowlStripe);

    // Thick forward boom amber armor bar sitting cleanly ATOP boom (boom top = 0.44)
    const boomStripeGeo = trackGeo(createBeveledBox(0.22, 0.095, 3.82, 0.02, 2.0, 1));
    const boomStripe = new THREE.Mesh(boomStripeGeo, amberTrimMat);
    boomStripe.position.set(boomX + side * 0.20, 0.48, -3.02); // [0.4325 .. 0.5275]
    boomStripe.rotation.y = side * -0.04;
    boomMod.add(boomStripe);

    // Heavy twin titanium cryo pipes routed cleanly flanking deckCap (clear of top face!)
    const boomPipeGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 3.65, 12));
    boomPipeGeo.rotateX(Math.PI / 2);
    for (const pOff of [-0.50, 0.50]) {
      const bPipe = new THREE.Mesh(boomPipeGeo, engineMetalMat);
      bPipe.position.set(boomX + pOff, 0.78, 1.32);
      boomMod.add(bPipe);
    }

    // Over-arch transverse structural clamp ribs spanning cleanly across deckCap (top = 0.99 > 0.95!)
    const crossRibGeo = trackGeo(createBeveledBox(1.06, 0.34, 0.18, 0.028, 1.2, 1));
    for (const rz of [0.58, 1.48, 2.38]) {
      const cRib = new THREE.Mesh(crossRibGeo, ceramicDarkMat);
      cRib.position.set(boomX, 0.82, rz); // top = 0.99, proud of deckCap 0.95
      boomMod.add(cRib);
    }

    // Heavy forward deck vent louver block ahead of cowl
    const fwdDeckVentGeo = trackGeo(createBeveledBox(0.68, 0.22, 1.05, 0.038, 1.8, 2));
    const fwdDeckVent = new THREE.Mesh(fwdDeckVentGeo, ceramicDarkMat);
    fwdDeckVent.position.set(boomX, 0.48, -1.65); // bottom embedded inside boom, top = 0.59
    boomMod.add(fwdDeckVent);

    // -----------------------------------------------------------------------
    // BOLD SWEPT TWIN TAIL STABILIZER FINS (2.2x bigger than old finlets!)
    // -----------------------------------------------------------------------
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(1.42, 0);
    finShape.lineTo(0.84, 1.22);
    finShape.lineTo(0.18, 1.14);
    finShape.closePath();
    const finGeo = trackGeo(
      new THREE.ExtrudeGeometry(finShape, {
        depth: 0.12,
        bevelEnabled: true,
        bevelThickness: 0.035,
        bevelSize: 0.03,
        bevelSegments: 2,
      }),
    );
    finGeo.translate(-0.72, 0, -0.06);
    finGeo.rotateY(Math.PI / 2);
    applyBoxPlanarUVs(finGeo, 2.2);

    const finGroup = new THREE.Group();
    finGroup.position.set(boomX + side * 0.26, 0.82, 2.52);
    finGroup.rotation.z = side * -0.28;
    boomMod.add(finGroup);

    const fin = new THREE.Mesh(finGeo, primaryMat);
    fin.castShadow = true;
    fin.receiveShadow = true;
    finGroup.add(fin);

    // Thick slate fin armor inset + heavy root fairing + tip beacon pod
    const finArmorGeo = trackGeo(createBeveledBox(0.24, 0.72, 0.62, 0.025, 1.4, 1));
    const finArmor = new THREE.Mesh(finArmorGeo, hullMidMat);
    finArmor.position.set(0, 0.46, 0.02); // spans x [-0.12 .. +0.12], proud of blade!
    finGroup.add(finArmor);

    const finRootGeo = trackGeo(createBeveledBox(0.32, 0.24, 1.56, 0.04, 1.6, 2));
    const finRoot = new THREE.Mesh(finRootGeo, ceramicDarkMat);
    finRoot.position.set(0, 0.04, -0.02);
    finGroup.add(finRoot);

    const finTipPodGeo = trackGeo(createBeveledBox(0.22, 0.18, 0.88, 0.035, 1.2, 1));
    const finTipPod = new THREE.Mesh(finTipPodGeo, ceramicDarkMat);
    finTipPod.position.set(0, 1.18, -0.18);
    finGroup.add(finTipPod);

    const finBeacon = new THREE.Mesh(ledPipGeo, side === -1 ? navPortMat : navStarboardMat);
    finBeacon.position.set(0, 1.18, 0.28); // proud of finTipPod rear
    finGroup.add(finBeacon);

    // -----------------------------------------------------------------------
    // REAR BOOM SHOULDER ARMOR STACK (strictly separated aft of boom z = 3.34!)
    // -----------------------------------------------------------------------
    const rearShoulderGeo = trackGeo(createBeveledBox(1.26, 0.54, 0.30, 0.045, 1.8, 2));
    const rearShoulder = new THREE.Mesh(rearShoulderGeo, ceramicDarkMat);
    rearShoulder.position.set(boomX, 0.48, 3.38); // [3.23 .. 3.53], clearly proud of boom rear 3.34!
    rearShoulder.castShadow = true;
    boomMod.add(rearShoulder);

    const shoulderFinGeo = trackGeo(createBeveledBox(0.88, 0.056, 0.20, 0.012, 1.0, 1));
    for (let f = 0; f < 4; f++) {
      const sFin = new THREE.Mesh(shoulderFinGeo, engineMetalMat);
      sFin.position.set(boomX, 0.34 + f * 0.095, 3.56); // [3.46 .. 3.66]
      boomMod.add(sFin);
    }

    // Armored outboard rear corner guard + bold tail marker light
    const outerRearGuardGeo = trackGeo(createBeveledBox(0.32, 0.68, 0.54, 0.045, 1.4, 2));
    const outerRearGuard = new THREE.Mesh(outerRearGuardGeo, hullMidMat);
    outerRearGuard.position.set(boomX + side * 0.66, 0.14, 3.24); // rear = 3.51
    boomMod.add(outerRearGuard);

    const rearPip = new THREE.Mesh(ledPipGeo, tailBarMat);
    rearPip.position.set(boomX + side * 0.66, 0.28, 3.54); // proud of outerRearGuard rear 3.51
    boomMod.add(rearPip);

    // Side outboard turbo-blister fairing & thick coolant elbow pipes into nacelle collar
    const blisterGeo = trackGeo(createBeveledBox(0.30, 0.38, 1.56, 0.048, 1.6, 2));
    const blister = new THREE.Mesh(blisterGeo, hullMidMat);
    blister.position.set(boomX + side * 0.78, 0.10, 2.22);
    boomMod.add(blister);

    const elbowPipeGeo = trackGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.96, 12));
    elbowPipeGeo.rotateX(Math.PI / 2);
    for (const eSide of [-1, 1]) {
      const ePipe = new THREE.Mesh(elbowPipeGeo, engineMetalMat);
      ePipe.position.set(boomX + eSide * 0.56, 0.06, 3.58);
      boomMod.add(ePipe);
    }

    // Dark gunmetal armored stern housing collar around nacelle mount
    const sternCowlGeo = trackGeo(new THREE.CylinderGeometry(0.56, 0.60, 0.94, 12));
    sternCowlGeo.rotateX(Math.PI / 2);
    sternCowlGeo.rotateZ(Math.PI / 12);
    sternCowlGeo.scale(1.06, 0.88, 1.0);
    applyBoxPlanarUVs(sternCowlGeo, 2.2);
    const sternCowl = new THREE.Mesh(sternCowlGeo, ceramicDarkMat);
    sternCowl.position.set(boomX, 0.06, 3.16);
    boomMod.add(sternCowl);

    // Chamfered dark gunmetal nose module + recessed intake aperture & splitter vane
    const noseCapGeo = trackGeo(createBeveledBox(0.84, 0.72, 1.24, 0.09, 2.2, 2));
    const noseCap = new THREE.Mesh(noseCapGeo, ceramicDarkMat);
    noseCap.position.set(boomX, 0.0, -5.85);
    noseCap.castShadow = true;
    boomMod.add(noseCap);

    const noseApertureGeo = trackGeo(createBeveledBox(0.50, 0.36, 0.18, 0.025, 1.2, 1));
    const noseAperture = new THREE.Mesh(noseApertureGeo, heatShieldMat);
    noseAperture.position.set(boomX, -0.02, -6.42);
    boomMod.add(noseAperture);

    const intakeVaneGeo = trackGeo(createBeveledBox(0.44, 0.045, 0.16, 0.01, 1.0, 1));
    const intakeVane = new THREE.Mesh(intakeVaneGeo, engineMetalMat);
    intakeVane.position.set(boomX, -0.02, -6.46);
    boomMod.add(intakeVane);

    // Twin long-range machined sensor probes projecting cleanly ahead
    const probeMainGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.052, 1.26, 10));
    probeMainGeo.rotateX(Math.PI / 2);
    const probeMain = new THREE.Mesh(probeMainGeo, engineMetalMat);
    probeMain.position.set(boomX + side * 0.16, 0.08, -6.86);
    boomMod.add(probeMain);

    const probeSubGeo = trackGeo(new THREE.CylinderGeometry(0.018, 0.034, 0.84, 8));
    probeSubGeo.rotateX(Math.PI / 2);
    const probeSub = new THREE.Mesh(probeSubGeo, engineMetalMat);
    probeSub.position.set(boomX - side * 0.16, -0.10, -6.66);
    boomMod.add(probeSub);

    // Recessed inner-wall intake & chamfered outer radiator vent
    const cheekVentGeo = trackGeo(createBeveledBox(0.22, 0.42, 2.68, 0.04, 2.2, 2));
    const cheekVent = new THREE.Mesh(cheekVentGeo, ceramicDarkMat);
    cheekVent.position.set(boomX - side * 0.50, 0.02, -2.45);
    boomMod.add(cheekVent);

    const outerVentGeo = trackGeo(createBeveledBox(0.22, 0.36, 1.78, 0.035, 1.8, 1));
    const outerVent = new THREE.Mesh(outerVentGeo, heatShieldMat);
    outerVent.position.set(boomX + side * 0.72, 0.14, -0.45);
    boomMod.add(outerVent);

    // Heavy defensive micro-turret housing + machined barrel
    const turretPodGeo = trackGeo(createBeveledBox(0.36, 0.30, 0.82, 0.05, 1.6, 2));
    const turretPod = new THREE.Mesh(turretPodGeo, ceramicDarkMat);
    turretPod.position.set(boomX + side * 0.84, -0.04, 0.82);
    turretPod.castShadow = true;
    boomMod.add(turretPod);

    const barrelGeo = trackGeo(new THREE.CylinderGeometry(0.032, 0.044, 0.72, 10));
    barrelGeo.rotateX(Math.PI / 2);
    const barrel = new THREE.Mesh(barrelGeo, engineMetalMat);
    barrel.position.set(boomX + side * 0.90, -0.04, 0.22);
    boomMod.add(barrel);

    // Outer shoulder nav lights with flush beveled housings
    const navLightGeo = trackGeo(createBeveledBox(0.14, 0.11, 0.36, 0.02, 0.8, 1));
    const navLight = new THREE.Mesh(navLightGeo, side === -1 ? navPortMat : navStarboardMat);
    navLight.position.set(boomX + side * 0.76, 0.14, -1.95);
    boomMod.add(navLight);

    // -----------------------------------------------------------------------
    // NEW BRANCH 2 — WIDE OUTER MAIN WING + AUXILIARY BOOSTER & TIP POD
    // -----------------------------------------------------------------------
    const mainBranchGroup = new THREE.Group();
    mainBranchGroup.position.set(boomX + side * 0.56, 0.08, 1.56);
    mainBranchGroup.rotation.z = side * 0.06;
    outerWingModule.add(mainBranchGroup);

    const outWingShape = new THREE.Shape();
    outWingShape.moveTo(0, -1.18);
    outWingShape.lineTo(2.14, -0.18);
    outWingShape.lineTo(2.14, 1.54);
    outWingShape.lineTo(0, 1.38);
    outWingShape.closePath();

    const outWingGeo = trackGeo(
      new THREE.ExtrudeGeometry(outWingShape, {
        depth: 0.22,
        bevelEnabled: true,
        bevelThickness: 0.06,
        bevelSize: 0.05,
        bevelSegments: 2,
      }),
    );
    outWingGeo.rotateX(Math.PI / 2);
    outWingGeo.translate(0, 0.11, 0); // y spans [-0.17 .. +0.17]
    if (side === -1) {
      outWingGeo.scale(-1, 1, 1);
      flipGeometryWinding(outWingGeo);
    }
    applyBoxPlanarUVs(outWingGeo, 2.8);

    const outWing = new THREE.Mesh(outWingGeo, primaryMat);
    outWing.castShadow = true;
    outWing.receiveShadow = true;
    mainBranchGroup.add(outWing);

    // Thick raised slate armor slab atop outer wing (y: [-0.21 .. +0.21], proud both sides!)
    const outSlabGeo = trackGeo(createBeveledBox(1.42, 0.42, 0.92, 0.036, 2.0, 2));
    const outSlab = new THREE.Mesh(outSlabGeo, hullMidMat);
    outSlab.position.set(side * 1.04, 0.0, 0.46);
    outSlab.rotation.y = side * -0.14;
    mainBranchGroup.add(outSlab);

    // Bold amber bar sitting cleanly atop outSlab (y: [0.21 .. 0.28])
    const outStripeGeo = trackGeo(createBeveledBox(1.18, 0.07, 0.20, 0.015, 1.2, 1));
    const outStripe = new THREE.Mesh(outStripeGeo, amberTrimMat);
    outStripe.position.set(side * 1.04, 0.245, 0.30);
    outStripe.rotation.y = side * -0.14;
    mainBranchGroup.add(outStripe);

    // Leading-edge thermal armor spar along outer wing sweep
    const outSparGeo = trackGeo(createBeveledBox(2.26, 0.24, 0.28, 0.04, 2.0, 2));
    const outSpar = new THREE.Mesh(outSparGeo, ceramicDarkMat);
    outSpar.position.set(side * 1.08, 0.0, -0.74);
    outSpar.rotation.y = side * -0.43;
    mainBranchGroup.add(outSpar);

    // Thick trailing-edge coolant conduit on outer wing
    const outPipeGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 2.08, 12));
    outPipeGeo.rotateZ(Math.PI / 2);
    const outPipe = new THREE.Mesh(outPipeGeo, engineMetalMat);
    outPipe.position.set(side * 1.06, 0.0, 1.56);
    outPipe.rotation.y = side * -0.07;
    mainBranchGroup.add(outPipe);

    // Auxiliary outrigger booster canister slung cleanly under mid-wing (zero clipping with top slab!)
    const auxX = side * 1.12;
    const auxY = -0.26;
    const auxBodyGeo = trackGeo(new THREE.CylinderGeometry(0.23, 0.28, 1.88, 16));
    auxBodyGeo.rotateX(Math.PI / 2);
    const auxBody = new THREE.Mesh(auxBodyGeo, ceramicDarkMat);
    auxBody.position.set(auxX, auxY, 0.62);
    auxBody.castShadow = true;
    mainBranchGroup.add(auxBody);

    const auxBandGeo = trackGeo(new THREE.TorusGeometry(0.28, 0.04, 10, 20));
    const auxBand = new THREE.Mesh(auxBandGeo, engineMetalMat);
    auxBand.position.set(auxX, auxY, 1.28);
    mainBranchGroup.add(auxBand);

    const auxNozzleGeo = trackGeo(new THREE.CylinderGeometry(0.20, 0.15, 0.32, 14));
    auxNozzleGeo.rotateX(Math.PI / 2);
    const auxNozzle = new THREE.Mesh(auxNozzleGeo, heatShieldMat);
    auxNozzle.position.set(auxX, auxY, 1.66);
    mainBranchGroup.add(auxNozzle);

    const auxDiscGeo = trackGeo(new THREE.CircleGeometry(0.15, 16));
    const auxDisc = new THREE.Mesh(auxDiscGeo, auxGlowMat);
    auxDisc.position.set(auxX, auxY, 1.83);
    mainBranchGroup.add(auxDisc);

    // Heavy wingtip sensor / weapon stabilizer pod at x = ±5.36
    const wPodX = side * 2.18;
    const wPodGeo = trackGeo(createBeveledBox(0.46, 0.44, 2.78, 0.065, 2.2, 2));
    const wPod = new THREE.Mesh(wPodGeo, ceramicDarkMat);
    wPod.position.set(wPodX, 0.02, 0.56);
    wPod.castShadow = true;
    mainBranchGroup.add(wPod);

    const wPodBandGeo = trackGeo(createBeveledBox(0.54, 0.52, 0.34, 0.04, 1.2, 1));
    const wPodBand = new THREE.Mesh(wPodBandGeo, amberTrimMat);
    wPodBand.position.set(wPodX, 0.02, 0.88);
    mainBranchGroup.add(wPodBand);

    const wPodNoseGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.068, 1.18, 10));
    wPodNoseGeo.rotateX(Math.PI / 2);
    const wPodNose = new THREE.Mesh(wPodNoseGeo, engineMetalMat);
    wPodNose.position.set(wPodX, 0.02, -1.32);
    mainBranchGroup.add(wPodNose);

    const wPodLight = new THREE.Mesh(ledPipGeo, side === -1 ? navPortMat : navStarboardMat);
    wPodLight.position.set(wPodX, 0.04, 1.98); // proud of wPod rear 1.95
    mainBranchGroup.add(wPodLight);

    // Vertical wingtip upper & lower mini-winglets framing the outboard pod
    const tipFinGeo = trackGeo(createBeveledBox(0.11, 0.72, 1.12, 0.024, 1.4, 1));
    const tipFinUp = new THREE.Mesh(tipFinGeo, hullMidMat);
    tipFinUp.position.set(wPodX, 0.56, 0.86);
    mainBranchGroup.add(tipFinUp);

    const tipFinDown = new THREE.Mesh(tipFinGeo, hullMidMat);
    tipFinDown.position.set(wPodX, -0.50, 0.86);
    mainBranchGroup.add(tipFinDown);

    // -----------------------------------------------------------------------
    // NEW BRANCH 3 — LOWER VENTRAL X-FORK STABILIZER SUB-WINGS
    // -----------------------------------------------------------------------
    const ventralGroup = new THREE.Group();
    ventralGroup.position.set(boomX + side * 0.42, -0.26, 2.04);
    ventralGroup.rotation.z = side * -0.56; // angled sharply outward & downward!
    outerWingModule.add(ventralGroup);

    const vBladeShape = new THREE.Shape();
    vBladeShape.moveTo(0, -0.78);
    vBladeShape.lineTo(1.58, 0.14);
    vBladeShape.lineTo(1.58, 1.12);
    vBladeShape.lineTo(0, 0.92);
    vBladeShape.closePath();

    const vBladeGeo = trackGeo(
      new THREE.ExtrudeGeometry(vBladeShape, {
        depth: 0.15,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
    );
    vBladeGeo.rotateX(Math.PI / 2);
    vBladeGeo.translate(0, 0.075, 0);
    if (side === -1) {
      vBladeGeo.scale(-1, 1, 1);
      flipGeometryWinding(vBladeGeo);
    }
    applyBoxPlanarUVs(vBladeGeo, 2.4);

    const vBlade = new THREE.Mesh(vBladeGeo, hullMidMat);
    vBlade.castShadow = true;
    vBlade.receiveShadow = true;
    ventralGroup.add(vBlade);

    const vCapGeo = trackGeo(createBeveledBox(0.28, 0.24, 1.24, 0.04, 1.4, 2));
    const vCap = new THREE.Mesh(vCapGeo, ceramicDarkMat);
    vCap.position.set(side * 1.62, 0.0, 0.62);
    ventralGroup.add(vCap);

    const vLight = new THREE.Mesh(ledPipGeo, amberTrimMat);
    vLight.position.set(side * 1.62, 0.0, 1.28);
    ventralGroup.add(vLight);

    // Structural tie-strut bracing lower fork to underside of main outer wing
    const vStrutGeo = trackGeo(new THREE.CylinderGeometry(0.068, 0.068, 1.15, 10));
    const vStrut = new THREE.Mesh(vStrutGeo, engineMetalMat);
    vStrut.position.set(boomX + side * 1.48, -0.44, 2.38);
    vStrut.rotation.z = side * -0.24;
    outerWingModule.add(vStrut);

    // -----------------------------------------------------------------------
    // NEW BRANCH 4 — FORWARD SWEPT PROW CANARD WINGS
    // -----------------------------------------------------------------------
    const canardGroup = new THREE.Group();
    canardGroup.position.set(boomX + side * 0.44, 0.02, -4.18);
    canardGroup.rotation.z = side * 0.08;
    outerWingModule.add(canardGroup);

    const canardShape = new THREE.Shape();
    canardShape.moveTo(0, -0.58);
    canardShape.lineTo(1.24, 0.42);
    canardShape.lineTo(1.24, 1.12);
    canardShape.lineTo(0, 0.96);
    canardShape.closePath();

    const canardGeo = trackGeo(
      new THREE.ExtrudeGeometry(canardShape, {
        depth: 0.14,
        bevelEnabled: true,
        bevelThickness: 0.04,
        bevelSize: 0.035,
        bevelSegments: 2,
      }),
    );
    canardGeo.rotateX(Math.PI / 2);
    canardGeo.translate(0, 0.07, 0);
    if (side === -1) {
      canardGeo.scale(-1, 1, 1);
      flipGeometryWinding(canardGeo);
    }
    applyBoxPlanarUVs(canardGeo, 2.2);

    const canard = new THREE.Mesh(canardGeo, primaryMat);
    canard.castShadow = true;
    canardGroup.add(canard);

    const canTipGeo = trackGeo(createBeveledBox(0.20, 0.20, 0.96, 0.035, 1.2, 1));
    const canTip = new THREE.Mesh(canTipGeo, ceramicDarkMat);
    canTip.position.set(side * 1.28, 0.0, 0.74);
    canardGroup.add(canTip);

    const canStripeGeo = trackGeo(createBeveledBox(0.24, 0.06, 0.62, 0.014, 0.8, 1));
    const canStripe = new THREE.Mesh(canStripeGeo, amberTrimMat);
    canStripe.position.set(side * 1.28, 0.13, 0.74);
    canardGroup.add(canStripe);

    // --- PROPULSION MODULE ---
    const nacelle = new THREE.Mesh(nacelleGeo, engineMetalMat);
    nacelle.position.set(boomX, 0.06, 2.55);
    nacelle.castShadow = true;
    nacelle.receiveShadow = true;
    propMod.add(nacelle);

    // 8 heavier machined radial heat-sink armor blades wrapping the fusion nacelle barrel
    const nacFinGeo = trackGeo(createBeveledBox(0.08, 0.22, 0.78, 0.016, 0.9, 1));
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const nFin = new THREE.Mesh(nacFinGeo, k % 2 === 0 ? ceramicDarkMat : hullMidMat);
      nFin.position.set(
        boomX + Math.cos(ang) * 0.54,
        0.06 + Math.sin(ang) * 0.54,
        3.56,
      );
      nFin.rotation.z = ang - Math.PI / 2;
      propMod.add(nFin);
    }

    // Double bolted structural mounting flanges framing the heavy nacelle shroud
    createBoltedFlange(propMod, 3.24, 0.06, boomX, 0.54, 0.038, 8, hullMidMat);
    createBoltedFlange(propMod, 3.84, 0.06, boomX, 0.50, 0.042, 8, engineMetalMat);

    // 4 exterior vectoring actuator pistons linking shroud to gimballed nozzle collar
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2 + Math.PI / 4;
      const act = new THREE.Mesh(actuatorGeo, heatShieldMat);
      act.position.set(
        boomX + Math.cos(ang) * 0.47,
        0.06 + Math.sin(ang) * 0.47,
        4.04,
      );
      act.rotation.z = ang;
      propMod.add(act);
    }

    const collar = new THREE.Mesh(nozzleRingGeo, heatShieldMat);
    collar.position.set(boomX, 0.06, 4.32);
    propMod.add(collar);

    const inner = new THREE.Mesh(nozzleInnerGeo, heatShieldMat);
    inner.position.set(boomX, 0.06, 4.14);
    propMod.add(inner);

    // Glowing inner plasma containment ring
    const tRing = new THREE.Mesh(thermalRingGeo, thermalRingMat);
    tRing.position.set(boomX, 0.06, 4.02);
    tRing.renderOrder = 2;
    propMod.add(tRing);

    // Chamfered crossed turbine stator vanes
    for (let s = 0; s < 3; s++) {
      const finS = new THREE.Mesh(statorFinGeo, heatShieldMat);
      finS.position.set(boomX, 0.06, 4.08);
      finS.rotation.z = (s * Math.PI) / 3;
      propMod.add(finS);
    }

    const glowDisc = new THREE.Mesh(discGeo, engineGlowMat);
    glowDisc.position.set(boomX, 0.06, 3.88);
    glowDisc.renderOrder = 2;
    propMod.add(glowDisc);

    const nozzleSprite = new THREE.Sprite(nozzleGlowSpriteMat);
    nozzleSprite.position.set(boomX, 0.06, 4.38);
    nozzleSprite.scale.setScalar(1.08);
    nozzleSprite.renderOrder = 4;
    propMod.add(nozzleSprite);
    nozzleSprites.push(nozzleSprite);

    const core = new THREE.Mesh(plumeCoreGeo, innerCoreMat);
    core.position.set(boomX, 0.06, 4.18);
    core.renderOrder = 3;
    propMod.add(core);
    plumesCore.push(core);

    const outer = new THREE.Mesh(plumeOuterGeo, outerPlumeMat);
    outer.position.set(boomX, 0.06, 4.14);
    outer.renderOrder = 2;
    propMod.add(outer);
    plumesOuter.push(outer);
  };

  createBoom(-1);
  createBoom(1);

  // Calibrated ship-local fill lights (widened slightly for the new multi-branch wingspan!)
  const engineLight = new THREE.PointLight(config.thrusterColor, 1.85, 16, 2.0);
  engineLight.position.set(0, 0.15, 5.25);
  bodyRoot.add(engineLight);

  const hullRimLight = new THREE.PointLight(0xb8d4f4, 1.25, 36, 1.45);
  hullRimLight.position.set(-6.2, 6.4, 8.2);
  bodyRoot.add(hullRimLight);

  const hullBounceLight = new THREE.PointLight(0x88a6cc, 0.78, 36, 1.4);
  hullBounceLight.position.set(6.2, 2.8, 6.0);
  bodyRoot.add(hullBounceLight);

  // =========================================================================
  // 6. SCULPTED RCS THRUSTER HOUSINGS & MANEUVERING JETS
  // =========================================================================
  const rcsGeo = trackGeo(new THREE.ConeGeometry(0.12, 1.05, 10, 1, true));
  rcsGeo.translate(0, 0.52, 0);
  const rcsMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      map: plumeTexture,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );

  const makeRcs = (px: number, py: number, pz: number, rx: number, ry: number, rz: number) => {
    const pod = new THREE.Mesh(rcsPodGeo, heatShieldMat);
    pod.position.set(px, py, pz);
    pod.rotation.set(rx, ry, rz);
    rcsModule.add(pod);

    const mat = rcsMat.clone();
    trackMat(mat);
    const mesh = new THREE.Mesh(rcsGeo, mat);
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    rcsModule.add(mesh);
    return { mesh, mat };
  };

  const rcsBrakeL = makeRcs(-2.62, 0.04, -6.46, -Math.PI / 2, 0, 0);
  const rcsBrakeR = makeRcs(2.62, 0.04, -6.46, -Math.PI / 2, 0, 0);
  // Placed cleanly on outer faces of the new wingtip stabilizer pods so jets never clip the wings
  const rcsLeft = makeRcs(-5.60, 0.22, 2.12, 0, 0, Math.PI / 2);
  const rcsRight = makeRcs(5.60, 0.22, 2.12, 0, 0, -Math.PI / 2);
  const rcsUpL = makeRcs(-2.62, 0.48, -3.6, 0, 0, 0);
  const rcsUpR = makeRcs(2.62, 0.48, -3.6, 0, 0, 0);
  const rcsDownL = makeRcs(-2.62, -0.46, -3.6, Math.PI, 0, 0);
  const rcsDownR = makeRcs(2.62, -0.46, -3.6, Math.PI, 0, 0);

  const baseThruster = new THREE.Color(config.thrusterColor);
  const cruiseThruster = new THREE.Color(config.cruiseThrusterColor);

  const updateThrusters = (
    throttle: number,
    cruiseFactor: number,
    brakeFactor: number,
    rcs: RcsInput,
    elapsed: number,
    angVel?: { x: number; y: number },
  ) => {
    const flicker =
      0.93 +
      0.045 * Math.sin(elapsed * 46.0) +
      0.025 * Math.sin(elapsed * 104.7 + 1.4);

    const power = Math.min(1.85, Math.max(0.16, throttle + cruiseFactor * 1.15));

    _colorA.copy(baseThruster);
    _colorB.copy(cruiseThruster);
    _tmpColor.copy(_colorA).lerp(_colorB, Math.min(1, Math.max(0, cruiseFactor)));

    const bendX = angVel ? THREE.MathUtils.clamp(angVel.y * 0.42, -0.55, 0.55) : 0;
    const bendY = angVel ? THREE.MathUtils.clamp(-angVel.x * 0.42, -0.55, 0.55) : 0;

    innerCoreMat.uniforms.uTime.value = elapsed;
    innerCoreMat.uniforms.uPower.value = power;
    innerCoreMat.uniforms.uCruise.value = cruiseFactor;
    innerCoreMat.uniforms.uColor.value.copy(_tmpColor);
    innerCoreMat.uniforms.uTurnBend.value.set(bendX * 0.72, bendY * 0.72);

    outerPlumeMat.uniforms.uTime.value = elapsed;
    outerPlumeMat.uniforms.uPower.value = power;
    outerPlumeMat.uniforms.uCruise.value = cruiseFactor;
    outerPlumeMat.uniforms.uColor.value.copy(_tmpColor);
    outerPlumeMat.uniforms.uTurnBend.value.set(bendX, bendY);

    engineGlowMat.color.copy(_tmpColor).multiplyScalar(0.95 + cruiseFactor * 0.3);
    auxGlowMat.color.copy(_tmpColor).multiplyScalar(1.0 + cruiseFactor * 0.45 + power * 0.2);
    thermalRingMat.color.copy(_tmpColor).multiplyScalar(1.25 + power * 0.35 + cruiseFactor * 0.35);
    thermalRingMat.opacity = Math.min(0.98, 0.58 + power * 0.25);
    engineLight.color.copy(_tmpColor);

    const coreLen = (1.65 + power * 2.55 + cruiseFactor * 3.45) * flicker;
    const outerLen = (2.30 + power * 3.65 + cruiseFactor * 5.20) * flicker;
    const coreRad = 0.90 + Math.min(0.20, power * 0.09 + cruiseFactor * 0.10);
    const outerRad = 0.96 + Math.min(0.26, power * 0.12 + cruiseFactor * 0.12);

    for (let i = 0; i < plumesCore.length; i++) {
      plumesCore[i].scale.set(coreRad, coreRad, coreLen);
      plumesOuter[i].scale.set(outerRad, outerRad, outerLen);
    }

    engineGlowMat.opacity = Math.min(0.96, 0.56 + power * 0.24 + cruiseFactor * 0.16);

    nozzleGlowSpriteMat.color.copy(_tmpColor).multiplyScalar(1.15 + cruiseFactor * 0.38);
    nozzleGlowSpriteMat.opacity = Math.min(0.86, 0.40 + power * 0.22 + cruiseFactor * 0.22) * flicker;
    const spriteScale = (1.12 + power * 0.36 + cruiseFactor * 0.56) * flicker;
    for (let i = 0; i < nozzleSprites.length; i++) {
      nozzleSprites[i].scale.setScalar(spriteScale);
    }
    engineLight.intensity = 1.2 + power * 2.1 + cruiseFactor * 2.8;

    // Rhythmic aviation double-blink dorsal anti-collision strobe beacon
    if (config.lightsEnabled) {
      const cycle = elapsed % 1.85;
      const pulse =
        cycle < 0.08 || (cycle > 0.18 && cycle < 0.26) ? 1.0 : 0.16;
      navWhiteMat.color.setRGB(0.45 + pulse * 1.55, 0.55 + pulse * 1.65, 0.7 + pulse * 1.75);
      strobeSpriteMat.opacity = pulse * 0.55;
      strobeSprite.scale.setScalar(0.32 + pulse * 0.45);
    }

    const setRcs = (entry: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }, amount: number) => {
      const a = Math.min(1, Math.max(0, amount));
      entry.mat.opacity = a * 0.68 * flicker;
      entry.mesh.visible = a > 0.03;
      if (entry.mesh.visible) {
        entry.mesh.scale.set(0.82 + a * 0.36, 0.52 + a * 1.25, 0.82 + a * 0.36);
      }
    };

    const revAmt = brakeFactor + Math.max(0, -rcs.forward) * 0.9;
    setRcs(rcsBrakeL, revAmt);
    setRcs(rcsBrakeR, revAmt);
    setRcs(rcsLeft, Math.max(0, rcs.right) + Math.max(0, rcs.yaw) * 0.55);
    setRcs(rcsRight, Math.max(0, -rcs.right) + Math.max(0, -rcs.yaw) * 0.55);
    const upAmt = Math.max(0, -rcs.up) + Math.max(0, -rcs.pitch) * 0.45;
    const downAmt = Math.max(0, rcs.up) + Math.max(0, rcs.pitch) * 0.45;
    setRcs(rcsUpL, upAmt);
    setRcs(rcsUpR, upAmt);
    setRcs(rcsDownL, downAmt);
    setRcs(rcsDownR, downAmt);
  };

  updateThrusters(0.22, 0, 0, { forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 }, 0);

  return {
    group,
    updateThrusters,
    dispose: () => {
      pbr.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
