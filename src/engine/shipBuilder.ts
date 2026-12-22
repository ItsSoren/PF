import * as THREE from 'three';
import { bindGeneratedShipTextures } from './shipTextures';
import { createHullTextures, type HullTextureSet } from './textures';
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
  // Cone/cylinder axis runs from z = 0 (nozzle exit) to z = 1 (tail tip)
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
  float rim = abs(dot(normalize(vViewNormal), viewDir));
  // Keep volumetric body visible even from straight-behind chase camera while still softening outer edges
  float softEdge = mix(0.42, 1.0, pow(clamp(rim, 0.0, 1.0), uIsCore > 0.5 ? 0.85 : 1.15));

  float entryFade = smoothstep(0.0, 0.06, vT);
  float tailFade = pow(clamp(1.0 - vT, 0.0, 1.0), uIsCore > 0.5 ? 1.75 : 1.32);

  // Standing Mach shock diamond rings + fast plasma streaks
  float shockNodes = pow(max(0.0, cos(vT * 19.0 - 0.5)), 4.0) * (1.0 - vT * 0.65);
  float stream = 0.85 + 0.15 * sin(vT * 32.0 - uTime * 46.0 + sin(vAngle * 4.0) * 1.4);
  float flicker = 0.94 + 0.06 * sin(uTime * 54.0 + vT * 9.0);

  vec3 coreHot = mix(uColor, vec3(0.92, 0.97, 1.0), uIsCore > 0.5 ? 0.58 : 0.18 + shockNodes * 0.42);
  float intensity = (0.58 + uPower * 0.62 + uCruise * 0.46) * (0.76 + shockNodes * 0.62) * stream * flicker;
  float alpha = entryFade * tailFade * softEdge * (uIsCore > 0.5 ? 0.88 : 0.58) * clamp(0.48 + uPower * 0.55 + uCruise * 0.32, 0.0, 1.35);

  gl_FragColor = vec4(coreHot * intensity * 1.32, clamp(alpha, 0.0, 0.94));
}
`;

/**
 * Reprojects clean box/triplanar UVs onto ExtrudeGeometry/custom meshes so brushed
 * titanium panels, rivets, and hexagonal ceramic tiles never stretch along bevels.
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
 * Properly flips triangle winding after a negative scale mirror (-1, 1, 1)
 * so both hulls use FrontSide culling and identical specular lighting.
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
 * Builds the "Corvette Légère Classe 'Éole-X'" twin-hull catamaran reconnaissance cruiser:
 * - Long sleek chamfered twin booms with gunmetal intake noses & forward sensor probes
 * - Sculpted gull-wing cross-pylons connecting to an elevated central command bridge
 * - Beveled ventral cargo/docking bay ("Soute centrale") & detailed aft bulkhead
 * - Tapered fusion propulsion nacelles with segmented turbine stators & volumetric plasma plumes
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

  // Procedural baseline PBR maps (upgraded asynchronously with crisp brushed titanium/ceramic/gunmetal)
  const hullMaps: HullTextureSet = createHullTextures(seed, config.wear, maxAnisotropy);

  const primaryMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#B4C0CE'),
      map: hullMaps.albedo,
      roughnessMap: hullMaps.roughness,
      bumpMap: hullMaps.bump,
      bumpScale: 0.01,
      metalness: 0.56,
      roughness: 0.44,
      clearcoat: 0.22,
      clearcoatRoughness: 0.34,
      envMapIntensity: 0.85,
      anisotropy: 0.45,
    }),
  );

  const ceramicDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#303A4A'),
      roughnessMap: hullMaps.roughness,
      bumpMap: hullMaps.bump,
      bumpScale: 0.014,
      metalness: 0.32,
      roughness: 0.62,
      envMapIntensity: 0.72,
    }),
  );

  const engineMetalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x525e6e,
      metalness: 0.72,
      roughness: 0.38,
      clearcoat: 0.16,
      clearcoatRoughness: 0.36,
      envMapIntensity: 0.9,
    }),
  );

  // Satin warm-amber reconnaissance accent livery matching the Éole-X blueprint
  const amberTrimMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xc98229,
      metalness: 0.26,
      roughness: 0.44,
      envMapIntensity: 0.8,
    }),
  );

  const heatShieldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e242e,
      metalness: 0.58,
      roughness: 0.56,
    }),
  );

  const canopyMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x0b1524,
      metalness: 0.16,
      roughness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      envMapIntensity: 1.9,
    }),
  );

  const generatedTextures = bindGeneratedShipTextures(
    { primaryMat, ceramicDarkMat, engineMetalMat },
    maxAnisotropy,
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
      color: new THREE.Color(1.5, 0.42, 0.22),
      transparent: true,
      opacity: 0.82,
      toneMapped: false,
    }),
  );
  const bayStripMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.45, 0.85, 1.35),
      transparent: true,
      opacity: 0.75,
      toneMapped: false,
    }),
  );

  const bodyRoot = new THREE.Group();
  group.add(bodyRoot);

  // =========================================================================
  // 1. ELEVATED CENTRAL COMMAND BRIDGE POD ("Passerelle centrale surélevée")
  // =========================================================================
  const bridgeShape = new THREE.Shape();
  bridgeShape.moveTo(0, -0.88);
  bridgeShape.lineTo(0.68, -0.52);
  bridgeShape.lineTo(0.86, 0.35);
  bridgeShape.lineTo(0.78, 2.48);
  bridgeShape.lineTo(0.52, 2.98);
  bridgeShape.lineTo(-0.52, 2.98);
  bridgeShape.lineTo(-0.78, 2.48);
  bridgeShape.lineTo(-0.86, 0.35);
  bridgeShape.lineTo(-0.68, -0.52);
  bridgeShape.closePath();

  const bridgeGeo = trackGeo(
    new THREE.ExtrudeGeometry(bridgeShape, {
      depth: 0.5,
      bevelEnabled: true,
      bevelThickness: 0.16,
      bevelSize: 0.12,
      bevelSegments: 2,
    }),
  );
  bridgeGeo.rotateX(Math.PI / 2);
  bridgeGeo.translate(0, 0.96, 0);
  applyBoxPlanarUVs(bridgeGeo, 3.0);
  const bridgeMesh = new THREE.Mesh(bridgeGeo, primaryMat);
  bridgeMesh.castShadow = true;
  bridgeMesh.receiveShadow = true;
  bodyRoot.add(bridgeMesh);

  // Tapered upper cabin bevel block + recessed dark mechanical deck
  const upperCabinShape = new THREE.Shape();
  upperCabinShape.moveTo(-0.56, 0.18);
  upperCabinShape.lineTo(0.56, 0.18);
  upperCabinShape.lineTo(0.58, 1.95);
  upperCabinShape.lineTo(0.38, 2.52);
  upperCabinShape.lineTo(-0.38, 2.52);
  upperCabinShape.lineTo(-0.58, 1.95);
  upperCabinShape.closePath();

  const upperCabinGeo = trackGeo(
    new THREE.ExtrudeGeometry(upperCabinShape, {
      depth: 0.24,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.07,
      bevelSegments: 2,
    }),
  );
  upperCabinGeo.rotateX(Math.PI / 2);
  upperCabinGeo.translate(0, 1.24, 0);
  applyBoxPlanarUVs(upperCabinGeo, 2.4);
  const upperCabin = new THREE.Mesh(upperCabinGeo, primaryMat);
  upperCabin.castShadow = true;
  bodyRoot.add(upperCabin);

  // Multi-faceted forward canopy glass housing
  const canopyBlockGeo = trackGeo(new THREE.CylinderGeometry(0.54, 0.72, 1.05, 6));
  canopyBlockGeo.rotateX(Math.PI / 2);
  canopyBlockGeo.rotateZ(Math.PI / 6);
  canopyBlockGeo.scale(1.06, 0.44, 1.0);
  const canopyMesh = new THREE.Mesh(canopyBlockGeo, canopyMat);
  canopyMesh.position.set(0, 1.06, -0.2);
  canopyMesh.rotation.x = 0.24;
  bodyRoot.add(canopyMesh);

  const mullionGeo = trackGeo(new THREE.BoxGeometry(0.045, 0.045, 0.96));
  for (const side of [-1, 1]) {
    const mullion = new THREE.Mesh(mullionGeo, engineMetalMat);
    mullion.position.set(side * 0.41, 1.15, -0.22);
    mullion.rotation.x = 0.24;
    mullion.rotation.y = side * 0.16;
    bodyRoot.add(mullion);
  }
  const browBarGeo = trackGeo(new THREE.BoxGeometry(0.9, 0.055, 0.08));
  const browBar = new THREE.Mesh(browBarGeo, engineMetalMat);
  browBar.position.set(0, 1.24, 0.2);
  bodyRoot.add(browBar);

  const hudGlowGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.03, 0.16));
  const hudGlowMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.56 }),
  );
  const hudGlow = new THREE.Mesh(hudGlowGeo, hudGlowMat);
  hudGlow.position.set(0, 1.04, -0.5);
  bodyRoot.add(hudGlow);

  // Flush low-profile dorsal circular comms/sensor dish (matches top-view blueprint disk!)
  const dishRingGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.36, 0.06, 20));
  applyBoxPlanarUVs(dishRingGeo, 1.4);
  const dishRing = new THREE.Mesh(dishRingGeo, ceramicDarkMat);
  dishRing.position.set(0, 1.33, 1.08);
  bodyRoot.add(dishRing);

  const dishCenterGeo = trackGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.075, 16));
  const dishCenter = new THREE.Mesh(dishCenterGeo, engineMetalMat);
  dishCenter.position.set(0, 1.34, 1.08);
  bodyRoot.add(dishCenter);

  // Subtle dorsal warm-amber trim strips
  const podTrimGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.03, 1.28));
  for (const side of [-1, 1]) {
    const trim = new THREE.Mesh(podTrimGeo, amberTrimMat);
    trim.position.set(side * 0.48, 1.28, 1.28);
    bodyRoot.add(trim);
  }

  // Sculpted stern armor bulkhead & recessed mechanical aft grill (clean from chase camera!)
  const sternFrameGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.52, 0.42));
  applyBoxPlanarUVs(sternFrameGeo, 1.8);
  const sternFrame = new THREE.Mesh(sternFrameGeo, ceramicDarkMat);
  sternFrame.position.set(0, 0.72, 2.86);
  bodyRoot.add(sternFrame);

  const sternGrillGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.3, 0.1));
  const sternGrill = new THREE.Mesh(sternGrillGeo, heatShieldMat);
  sternGrill.position.set(0, 0.72, 3.05);
  bodyRoot.add(sternGrill);

  // Twin subtle aft tail marker bars + central micro-slat ribs
  const slatGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.04, 0.12));
  for (let i = -1; i <= 1; i++) {
    const slat = new THREE.Mesh(slatGeo, engineMetalMat);
    slat.position.set(0, 0.72 + i * 0.09, 3.07);
    bodyRoot.add(slat);
  }
  const tailBarGeo = trackGeo(new THREE.BoxGeometry(0.18, 0.04, 0.06));
  for (const side of [-1, 1]) {
    const tBar = new THREE.Mesh(tailBarGeo, tailBarMat);
    tBar.position.set(side * 0.44, 0.9, 3.06);
    bodyRoot.add(tBar);
  }

  // Dorsal aft anti-collision strobe beacon
  const beaconGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.055, 0.2));
  const beacon = new THREE.Mesh(beaconGeo, navWhiteMat);
  beacon.position.set(0, 1.32, 2.22);
  bodyRoot.add(beacon);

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
  strobeSprite.position.set(0, 1.38, 2.22);
  strobeSprite.scale.setScalar(0.5);
  bodyRoot.add(strobeSprite);

  // =========================================================================
  // 2. SLEEK BEVELED VENTRAL DOCKING & CARGO BAY ("Soute centrale")
  // =========================================================================
  const bayShape = new THREE.Shape();
  bayShape.moveTo(0, -0.42);
  bayShape.lineTo(0.62, -0.15);
  bayShape.lineTo(0.68, 2.38);
  bayShape.lineTo(0.52, 2.78);
  bayShape.lineTo(-0.52, 2.78);
  bayShape.lineTo(-0.68, 2.38);
  bayShape.lineTo(-0.62, -0.15);
  bayShape.closePath();

  const bayGeo = trackGeo(
    new THREE.ExtrudeGeometry(bayShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelThickness: 0.1,
      bevelSize: 0.1,
      bevelSegments: 2,
    }),
  );
  bayGeo.rotateX(Math.PI / 2);
  bayGeo.translate(0, 0.36, 0);
  applyBoxPlanarUVs(bayGeo, 2.4);
  const bayOuter = new THREE.Mesh(bayGeo, ceramicDarkMat);
  bayOuter.castShadow = true;
  bayOuter.receiveShadow = true;
  bodyRoot.add(bayOuter);

  const bayDoorGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.24, 0.08));
  const bayDoorFront = new THREE.Mesh(bayDoorGeo, heatShieldMat);
  bayDoorFront.position.set(0, 0.18, -0.48);
  bodyRoot.add(bayDoorFront);

  const bayDoorRear = new THREE.Mesh(bayDoorGeo, heatShieldMat);
  bayDoorRear.position.set(0, 0.18, 2.86);
  bodyRoot.add(bayDoorRear);

  const bayLightBarGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.028, 0.04));
  const bayLightFront = new THREE.Mesh(bayLightBarGeo, bayStripMat);
  bayLightFront.position.set(0, 0.31, -0.49);
  bodyRoot.add(bayLightFront);

  const bayLightRear = new THREE.Mesh(bayLightBarGeo, bayStripMat);
  bayLightRear.position.set(0, 0.31, 2.87);
  bodyRoot.add(bayLightRear);

  // =========================================================================
  // 3. SCULPTED GULL-WING CROSS-PYLONS ("Ponts transversaux bicorps")
  // =========================================================================
  const createCrossPylon = (side: -1 | 1) => {
    const pylonShape = new THREE.Shape();
    pylonShape.moveTo(0, 0.12);
    pylonShape.lineTo(1.92, 0.78);
    pylonShape.lineTo(1.92, 2.45);
    pylonShape.lineTo(0, 1.98);
    pylonShape.closePath();

    const pylonGeo = trackGeo(
      new THREE.ExtrudeGeometry(pylonShape, {
        depth: 0.36,
        bevelEnabled: true,
        bevelThickness: 0.09,
        bevelSize: 0.08,
        bevelSegments: 2,
      }),
    );
    pylonGeo.rotateX(Math.PI / 2);
    pylonGeo.translate(0, 0.18, 0);
    if (side === -1) {
      pylonGeo.scale(-1, 1, 1);
      flipGeometryWinding(pylonGeo);
    }
    applyBoxPlanarUVs(pylonGeo, 2.6);

    const pylon = new THREE.Mesh(pylonGeo, primaryMat);
    pylon.position.set(side * 0.68, 0.42, 0.12);
    pylon.rotation.z = side * -0.18;
    pylon.castShadow = true;
    pylon.receiveShadow = true;
    bodyRoot.add(pylon);

    // Leading-edge dark armor structural spar integrated seamlessly along the gull-wing sweep
    const sparGeo = trackGeo(new THREE.BoxGeometry(1.88, 0.2, 0.22));
    applyBoxPlanarUVs(sparGeo, 2.0);
    const spar = new THREE.Mesh(sparGeo, ceramicDarkMat);
    spar.position.set(side * 1.56, 0.28, 0.52);
    spar.rotation.y = side * -0.34;
    spar.rotation.z = side * -0.18;
    bodyRoot.add(spar);

    // Structural gunmetal collar cuff anchoring the cross-wing into each outer boom
    const cuffGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.54, 1.72));
    applyBoxPlanarUVs(cuffGeo, 2.0);
    const cuff = new THREE.Mesh(cuffGeo, ceramicDarkMat);
    cuff.position.set(side * 2.16, 0.14, 1.74);
    bodyRoot.add(cuff);
  };

  createCrossPylon(-1);
  createCrossPylon(1);

  // =========================================================================
  // 4. SLEEK TWIN CATAMARAN HULLS ("Coques latérales + Senseurs + Fusion")
  // =========================================================================
  // Proportioned tapered fusion nacelles fitting snugly inside the aft boom shoulders
  const nacellePts = [
    new THREE.Vector2(0.42, 0.0),
    new THREE.Vector2(0.5, 0.22),
    new THREE.Vector2(0.48, 1.15),
    new THREE.Vector2(0.42, 1.58),
    new THREE.Vector2(0.35, 1.82),
  ];
  const nacelleGeo = trackGeo(new THREE.LatheGeometry(nacellePts, 24));
  nacelleGeo.rotateX(Math.PI / 2);

  const nozzleRingGeo = trackGeo(new THREE.TorusGeometry(0.36, 0.056, 12, 24));
  const nozzleInnerGeo = trackGeo(new THREE.CylinderGeometry(0.33, 0.26, 0.52, 20, 1, true));
  nozzleInnerGeo.rotateX(Math.PI / 2);

  // Custom GLSL volumetric thruster plume geometries (axis z: 0..1)
  const plumeCoreGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.24, 1.0, 22, 10, true));
  plumeCoreGeo.rotateX(Math.PI / 2);
  plumeCoreGeo.translate(0, 0, 0.5);

  const plumeOuterGeo = trackGeo(new THREE.CylinderGeometry(0.12, 0.36, 1.0, 24, 12, true));
  plumeOuterGeo.rotateX(Math.PI / 2);
  plumeOuterGeo.translate(0, 0, 0.5);

  const discGeo = trackGeo(new THREE.CircleGeometry(0.24, 22));
  const statorFinGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.032, 0.14));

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
      side: THREE.DoubleSide,
      toneMapped: false,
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
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );

  const engineGlowMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(config.thrusterColor).multiplyScalar(1.55),
      map: glowTexture ?? plumeTexture,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  const nozzleGlowSpriteMat = trackMat(
    new THREE.SpriteMaterial({
      map: glowTexture ?? plumeTexture,
      color: new THREE.Color(config.thrusterColor).multiplyScalar(1.25),
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );

  const plumesCore: THREE.Mesh[] = [];
  const plumesOuter: THREE.Mesh[] = [];
  const nozzleSprites: THREE.Sprite[] = [];

  const createBoom = (side: -1 | 1) => {
    const boomX = side * 2.62;

    // Long, predator-sharp catamaran outer hull (extended forward to Z = -5.85)
    const boomShape = new THREE.Shape();
    boomShape.moveTo(-0.34, -5.75);
    boomShape.lineTo(0.32, -5.75);
    boomShape.lineTo(0.56, -1.55);
    boomShape.lineTo(0.72, 1.35);
    boomShape.lineTo(0.6, 3.22);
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
        bevelSegments: 2,
      }),
    );
    boomGeo.rotateX(Math.PI / 2);
    boomGeo.translate(0, 0.28, 0);
    if (side === -1) {
      boomGeo.scale(-1, 1, 1);
      flipGeometryWinding(boomGeo);
    }
    applyBoxPlanarUVs(boomGeo, 4.0);

    const boom = new THREE.Mesh(boomGeo, primaryMat);
    boom.position.set(boomX, 0.0, 0);
    boom.castShadow = true;
    boom.receiveShadow = true;
    bodyRoot.add(boom);

    // Upper stepped engine cowl spine running seamlessly into the rear fusion nacelle
    const cowlShape = new THREE.Shape();
    cowlShape.moveTo(-0.36, -0.85);
    cowlShape.lineTo(0.38, -0.85);
    cowlShape.lineTo(0.5, 1.25);
    cowlShape.lineTo(0.42, 3.18);
    cowlShape.lineTo(-0.42, 3.18);
    cowlShape.lineTo(-0.48, 1.25);
    cowlShape.closePath();

    const cowlGeo = trackGeo(
      new THREE.ExtrudeGeometry(cowlShape, {
        depth: 0.28,
        bevelEnabled: true,
        bevelThickness: 0.09,
        bevelSize: 0.07,
        bevelSegments: 2,
      }),
    );
    cowlGeo.rotateX(Math.PI / 2);
    cowlGeo.translate(0, 0.62, 0);
    if (side === -1) {
      cowlGeo.scale(-1, 1, 1);
      flipGeometryWinding(cowlGeo);
    }
    applyBoxPlanarUVs(cowlGeo, 3.0);

    const cowl = new THREE.Mesh(cowlGeo, primaryMat);
    cowl.position.set(boomX, 0.0, 0);
    cowl.castShadow = true;
    bodyRoot.add(cowl);

    // Dark gunmetal armored stern housing collar around each nacelle mount
    const sternCowlGeo = trackGeo(new THREE.CylinderGeometry(0.52, 0.56, 0.85, 8));
    sternCowlGeo.rotateX(Math.PI / 2);
    sternCowlGeo.rotateZ(Math.PI / 8);
    sternCowlGeo.scale(1.06, 0.86, 1.0);
    applyBoxPlanarUVs(sternCowlGeo, 2.0);
    const sternCowl = new THREE.Mesh(sternCowlGeo, ceramicDarkMat);
    sternCowl.position.set(boomX, 0.06, 3.15);
    bodyRoot.add(sternCowl);

    // Dark gunmetal armored nose module + recessed intake aperture
    const noseCapGeo = trackGeo(new THREE.BoxGeometry(0.76, 0.66, 1.15));
    applyBoxPlanarUVs(noseCapGeo, 2.0);
    const noseCap = new THREE.Mesh(noseCapGeo, ceramicDarkMat);
    noseCap.position.set(boomX, 0.0, -5.85);
    noseCap.castShadow = true;
    bodyRoot.add(noseCap);

    const noseApertureGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.34, 0.14));
    const noseAperture = new THREE.Mesh(noseApertureGeo, heatShieldMat);
    noseAperture.position.set(boomX, -0.02, -6.38);
    bodyRoot.add(noseAperture);

    // Twin long-range sensor probes ("Senseurs longue portée") projecting cleanly ahead
    const probeMainGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.04, 1.12, 10));
    probeMainGeo.rotateX(Math.PI / 2);
    const probeMain = new THREE.Mesh(probeMainGeo, engineMetalMat);
    probeMain.position.set(boomX + side * 0.16, 0.07, -6.82);
    bodyRoot.add(probeMain);

    const probeSubGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.026, 0.74, 8));
    probeSubGeo.rotateX(Math.PI / 2);
    const probeSub = new THREE.Mesh(probeSubGeo, engineMetalMat);
    probeSub.position.set(boomX - side * 0.14, -0.09, -6.62);
    bodyRoot.add(probeSub);

    // Flush warm-amber reconnaissance accent stripe along the boom & upper nacelle shoulder
    const boomStripeGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.028, 4.1));
    const boomStripe = new THREE.Mesh(boomStripeGeo, amberTrimMat);
    boomStripe.position.set(boomX + side * 0.22, 0.44, -2.95);
    boomStripe.rotation.y = side * -0.04;
    bodyRoot.add(boomStripe);

    const cowlStripeGeo = trackGeo(new THREE.BoxGeometry(0.11, 0.028, 2.05));
    const cowlStripe = new THREE.Mesh(cowlStripeGeo, amberTrimMat);
    cowlStripe.position.set(boomX + side * 0.25, 0.71, 1.32);
    bodyRoot.add(cowlStripe);

    // Dark recessed inner-wall radiator & intake bays along the catamaran channel
    const cheekVentGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.32, 2.55));
    applyBoxPlanarUVs(cheekVentGeo, 2.2);
    const cheekVent = new THREE.Mesh(cheekVentGeo, ceramicDarkMat);
    cheekVent.position.set(boomX - side * 0.48, 0.02, -2.45);
    bodyRoot.add(cheekVent);

    // Outer shoulder radiator vent recess + light defensive micro-turret pod
    const outerVentGeo = trackGeo(new THREE.BoxGeometry(0.14, 0.28, 1.65));
    const outerVent = new THREE.Mesh(outerVentGeo, heatShieldMat);
    outerVent.position.set(boomX + side * 0.68, 0.14, -0.45);
    bodyRoot.add(outerVent);

    const turretPodGeo = trackGeo(new THREE.BoxGeometry(0.26, 0.22, 0.64));
    applyBoxPlanarUVs(turretPodGeo, 1.6);
    const turretPod = new THREE.Mesh(turretPodGeo, ceramicDarkMat);
    turretPod.position.set(boomX + side * 0.8, -0.04, 0.82);
    bodyRoot.add(turretPod);

    const barrelGeo = trackGeo(new THREE.CylinderGeometry(0.024, 0.03, 0.54, 8));
    barrelGeo.rotateX(Math.PI / 2);
    const barrel = new THREE.Mesh(barrelGeo, engineMetalMat);
    barrel.position.set(boomX + side * 0.86, -0.04, 0.32);
    bodyRoot.add(barrel);

    // Outer shoulder nav lights (port red, starboard emerald-cyan)
    const navLightGeo = trackGeo(new THREE.BoxGeometry(0.09, 0.08, 0.26));
    const navLight = new THREE.Mesh(navLightGeo, side === -1 ? navPortMat : navStarboardMat);
    navLight.position.set(boomX + side * 0.72, 0.14, -1.95);
    bodyRoot.add(navLight);

    // Aft fusion engine nacelle + turbine stator vanes + volumetric plasma plume
    const nacelle = new THREE.Mesh(nacelleGeo, engineMetalMat);
    nacelle.position.set(boomX, 0.06, 2.55);
    nacelle.castShadow = true;
    bodyRoot.add(nacelle);

    const collar = new THREE.Mesh(nozzleRingGeo, heatShieldMat);
    collar.position.set(boomX, 0.06, 4.32);
    bodyRoot.add(collar);

    const inner = new THREE.Mesh(nozzleInnerGeo, heatShieldMat);
    inner.position.set(boomX, 0.06, 4.14);
    bodyRoot.add(inner);

    // Internal crossed turbine stator struts inside nozzle throat for Star Citizen depth
    for (let s = 0; s < 3; s++) {
      const fin = new THREE.Mesh(statorFinGeo, heatShieldMat);
      fin.position.set(boomX, 0.06, 4.0);
      fin.rotation.z = (s * Math.PI) / 3;
      bodyRoot.add(fin);
    }

    const glowDisc = new THREE.Mesh(discGeo, engineGlowMat);
    glowDisc.position.set(boomX, 0.06, 3.92);
    bodyRoot.add(glowDisc);

    const nozzleSprite = new THREE.Sprite(nozzleGlowSpriteMat);
    nozzleSprite.position.set(boomX, 0.06, 4.35);
    nozzleSprite.scale.setScalar(1.35);
    bodyRoot.add(nozzleSprite);
    nozzleSprites.push(nozzleSprite);

    const core = new THREE.Mesh(plumeCoreGeo, innerCoreMat);
    core.position.set(boomX, 0.06, 4.04);
    bodyRoot.add(core);
    plumesCore.push(core);

    const outer = new THREE.Mesh(plumeOuterGeo, outerPlumeMat);
    outer.position.set(boomX, 0.06, 4.04);
    bodyRoot.add(outer);
    plumesOuter.push(outer);
  };

  createBoom(-1);
  createBoom(1);

  // Calibrated ship-local fill lights (preserve star shadows & titanium bevel contrast)
  const engineLight = new THREE.PointLight(config.thrusterColor, 3.4, 18, 1.8);
  engineLight.position.set(0, 0.15, 5.2);
  bodyRoot.add(engineLight);

  const hullRimLight = new THREE.PointLight(0xb8d4f4, 2.2, 34, 1.25);
  hullRimLight.position.set(-4.8, 5.6, 7.2);
  bodyRoot.add(hullRimLight);

  const hullBounceLight = new THREE.PointLight(0x88a6cc, 1.15, 30, 1.3);
  hullBounceLight.position.set(4.8, 2.5, 5.2);
  bodyRoot.add(hullBounceLight);

  // =========================================================================
  // 5. MICRO RCS MANEUVERING JETS ("Propulseurs de manœuvre RCS")
  // =========================================================================
  const rcsGeo = trackGeo(new THREE.ConeGeometry(0.11, 0.95, 10, 1, true));
  rcsGeo.translate(0, 0.47, 0);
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
    const mat = rcsMat.clone();
    trackMat(mat);
    const mesh = new THREE.Mesh(rcsGeo, mat);
    mesh.position.set(px, py, pz);
    mesh.rotation.set(rx, ry, rz);
    bodyRoot.add(mesh);
    return { mesh, mat };
  };

  const rcsBrakeL = makeRcs(-2.62, 0.04, -6.35, -Math.PI / 2, 0, 0);
  const rcsBrakeR = makeRcs(2.62, 0.04, -6.35, -Math.PI / 2, 0, 0);
  const rcsLeft = makeRcs(-3.36, 0.06, 2.15, 0, 0, Math.PI / 2);
  const rcsRight = makeRcs(3.36, 0.06, 2.15, 0, 0, -Math.PI / 2);
  const rcsUpL = makeRcs(-2.62, 0.46, -3.6, 0, 0, 0);
  const rcsUpR = makeRcs(2.62, 0.46, -3.6, 0, 0, 0);
  const rcsDownL = makeRcs(-2.62, -0.44, -3.6, Math.PI, 0, 0);
  const rcsDownR = makeRcs(2.62, -0.44, -3.6, Math.PI, 0, 0);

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

    engineGlowMat.color.copy(_tmpColor).multiplyScalar(1.35 + cruiseFactor * 0.55);
    engineLight.color.copy(_tmpColor);

    const coreLen = (1.35 + power * 2.1 + cruiseFactor * 3.1) * flicker;
    const outerLen = (1.95 + power * 3.15 + cruiseFactor * 5.2) * flicker;
    const coreRad = 0.8 + power * 0.28 + cruiseFactor * 0.42;
    const outerRad = 0.86 + power * 0.36 + cruiseFactor * 0.56;

    for (let i = 0; i < plumesCore.length; i++) {
      plumesCore[i].scale.set(coreRad, coreRad, coreLen);
      plumesOuter[i].scale.set(outerRad, outerRad, outerLen);
    }

    engineGlowMat.opacity = Math.min(0.92, 0.45 + power * 0.26 + cruiseFactor * 0.16);

    nozzleGlowSpriteMat.color.copy(_tmpColor).multiplyScalar(1.25 + cruiseFactor * 0.45);
    nozzleGlowSpriteMat.opacity = Math.min(0.84, 0.28 + power * 0.28 + cruiseFactor * 0.26) * flicker;
    const spriteScale = (1.15 + power * 0.58 + cruiseFactor * 1.15) * flicker;
    for (let i = 0; i < nozzleSprites.length; i++) {
      nozzleSprites[i].scale.setScalar(spriteScale);
    }
    engineLight.intensity = 1.1 + power * 3.2 + cruiseFactor * 5.0;

    // Rhythmic aviation double-blink dorsal anti-collision strobe beacon
    if (config.lightsEnabled) {
      const cycle = elapsed % 1.85;
      const pulse =
        cycle < 0.08 || (cycle > 0.18 && cycle < 0.26) ? 1.0 : 0.16;
      navWhiteMat.color.setRGB(0.45 + pulse * 1.55, 0.55 + pulse * 1.65, 0.7 + pulse * 1.75);
      strobeSpriteMat.opacity = pulse * 0.55;
      strobeSprite.scale.setScalar(0.3 + pulse * 0.42);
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
      generatedTextures.dispose();
      hullMaps.dispose();
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
