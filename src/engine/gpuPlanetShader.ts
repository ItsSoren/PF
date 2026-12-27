import { ringShadow } from './ringShadow';
import * as THREE from 'three';
import type { PlanetBiomeId, PlanetParams } from './planetNoise';

const ORBITAL_PLANET_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform vec3 uDetailAnchorWorld;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying vec3 vDetailMeters;
varying float vCamDist;

void main() {
  vUnitDir = normalize(position);
  vModelCol0 = modelMatrix[0].xyz;
  vModelCol1 = modelMatrix[1].xyz;
  vModelCol2 = modelMatrix[2].xyz;

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vDetailMeters = worldPos.xyz - uDetailAnchorWorld;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec3 toCam = cameraPosition - worldPos.xyz;
  vCamDist = length(toCam);
  vViewDir = toCam / max(vCamDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const SHARED_NOISE_GLSL = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

float vnoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z
  );
}

float fbm2(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 2; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.09 + vec3(9.7, -5.3, 6.1);
    a *= 0.5;
  }
  return v;
}

float fbm3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.08 + vec3(11.3, -7.1, 5.7);
    a *= 0.5;
  }
  return v;
}

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.07 + vec3(11.3, -7.1, 5.7);
    a *= 0.5;
  }
  return v;
}

float fbm6(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 6; i++) {
    v += (vnoise(p) * 2.0 - 1.0) * a;
    p = p * 2.06 + vec3(13.1, -9.4, 6.2);
    a *= 0.5;
  }
  return v;
}

float ridged3(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 3; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v += n * n * a;
    norm += a;
    p = p * 2.13 + vec3(-5.3, 8.7, -4.1);
    a *= 0.48;
  }
  return v / max(norm, 1e-4);
}

float ridged4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  float norm = 0.0;
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v += n * n * a;
    norm += a;
    p = p * 2.12 + vec3(-5.3, 8.7, -4.1);
    a *= 0.48;
  }
  return v / max(norm, 1e-4);
}

// Organic rocky boulder / scree cellular field (returns height in [0,1] + approximate outward 3D slope)
vec4 evalRocks(vec3 p) {
  vec3 cell0 = floor(p);
  vec3 f = p - cell0;
  float bestD = 9.0;
  float secondD = 9.0;
  vec3 bestVec = vec3(0.0);

  for (int dz = 0; dz <= 1; dz++) {
    for (int dy = 0; dy <= 1; dy++) {
      for (int dx = 0; dx <= 1; dx++) {
        vec3 off = vec3(float(dx), float(dy), float(dz));
        vec3 rnd = hash33(cell0 + off);
        vec3 delta = f - (off - 0.15 + rnd * 0.90);
        float d2 = dot(delta, delta);
        if (d2 < bestD) {
          secondD = bestD;
          bestD = d2;
          bestVec = delta;
        } else if (d2 < secondD) {
          secondD = d2;
        }
      }
    }
  }
  float d1 = sqrt(bestD);
  float d2 = sqrt(secondD);
  // Craggy rock facet height: peaked angular clasts nestled inside dusty interstices
  float edge = clamp((d2 - d1) * 1.45, 0.0, 1.0);
  float lump = smoothstep(0.62, 0.06, d1);
  float h = lump * (0.45 + 0.55 * edge);
  vec3 g = -bestVec / max(d1, 1e-4) * (1.0 - edge * 0.45) * smoothstep(0.66, 0.12, d1);
  return vec4(h, g);
}

// Precision-safe, origin-shift-invariant 3D value noise + exact analytical gradient in world meters.
// cellSize must divide 4096.0 evenly (1024, 256, 64, 16) so anchor lattice steps produce zero seams!
vec4 vnoiseAnchoredGrad(vec3 detailMeters, vec3 anchorTile, float cellSize, vec3 seedShift) {
  float tilesPerAnchor = 4096.0 / cellSize;
  vec3 q = detailMeters / cellSize;
  vec3 iLocal = floor(q);
  vec3 f = q - iLocal;
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec3 du = 6.0 * f * (1.0 - f);
  vec3 baseI = iLocal + mod(anchorTile, 2048.0) * tilesPerAnchor;

  vec3 i0 = mod(baseI, 2048.0) + seedShift;
  vec3 i1 = mod(baseI + vec3(1.0), 2048.0) + seedShift;

  float a = hash31(vec3(i0.x, i0.y, i0.z));
  float b = hash31(vec3(i1.x, i0.y, i0.z));
  float c = hash31(vec3(i0.x, i1.y, i0.z));
  float d = hash31(vec3(i1.x, i1.y, i0.z));
  float e = hash31(vec3(i0.x, i0.y, i1.z));
  float f1 = hash31(vec3(i1.x, i0.y, i1.z));
  float g = hash31(vec3(i0.x, i1.y, i1.z));
  float h = hash31(vec3(i1.x, i1.y, i1.z));

  float k0 = a;
  float k1 = b - a;
  float k2 = c - a;
  float k3 = e - a;
  float k4 = a - b - c + d;
  float k5 = a - c - e + g;
  float k6 = a - b - e + f1;
  float k7 = -a + b + c - d + e - f1 - g + h;

  float val = k0 + k1 * u.x + k2 * u.y + k3 * u.z
            + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x
            + k7 * u.x * u.y * u.z;
  vec3 grad = du * vec3(
    k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
    k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
    k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y
  );
  return vec4(val * 2.0 - 1.0, grad * 2.0);
}
`;

export const ORBITAL_PLANET_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
${ringShadow}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform vec3 uSeedOff;
uniform float uSeed;
uniform float uBiome; // 0=ocean, 1=rocky, 2=icy, 3=desert, 4=gas
uniform float uPaletteVariant;
uniform float uTime;
uniform float uRadius;
uniform float uCloudOpacity;
uniform float uGasDiveFade;
uniform float uIsMobile;
uniform float uHasAtmo;
uniform float uQuality;
uniform vec3 uDetailAnchorTile;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying vec3 vDetailMeters;
varying float vCamDist;

${SHARED_NOISE_GLSL}

// 5 distinct geological crater profiles (fresh sharp, terraced complex, flooded ghost basin, double-ring, eroded)
float craterProfile(float r, float depth, float sizeT, float style) {
  if (style < 0.22) {
    // 1. Fresh sharp-rimmed young impact bowl
    float bowl = smoothstep(0.96, 0.34, r) * smoothstep(0.98, 0.0, r);
    float rim = smoothstep(0.68, 0.95, r) * (1.0 - smoothstep(0.95, 1.48, r)) * (0.17 + 0.07 * (1.0 - sizeT));
    return -depth * 1.12 * bowl + rim;
  }
  if (style < 0.46) {
    // 2. Complex terraced crater with flat melt floor & central uplift peak
    float wall = smoothstep(0.95, 0.44, r);
    float terrace = sin(smoothstep(0.42, 0.92, r) * 9.4247) * 0.045 * smoothstep(0.94, 0.50, r) * smoothstep(0.36, 0.56, r);
    float peak = exp(-r * r * 14.0) * 0.21 * smoothstep(0.28, 0.85, sizeT);
    float rim = smoothstep(0.60, 0.95, r) * (1.0 - smoothstep(0.95, 1.54, r)) * 0.15;
    return -depth * (wall * 0.95 + terrace) + rim + peak;
  }
  if (style < 0.66) {
    // 3. Ancient lava-flooded ghost basin (very flat floor, soft low breached rim)
    float flatBowl = smoothstep(0.94, 0.66, r);
    float lowRim = smoothstep(0.66, 0.96, r) * (1.0 - smoothstep(0.96, 1.58, r)) * 0.075;
    return -depth * 0.46 * flatBowl + lowRim;
  }
  if (style < 0.78 && sizeT > 0.36) {
    // 4. Multi-ring concentric impact basin (outer rim + inner peak ring)
    float bowl = smoothstep(0.96, 0.52, r);
    float ringOff = (r - 0.46) * 7.2;
    float innerRing = exp(-ringOff * ringOff) * 0.14;
    float rim = smoothstep(0.64, 0.96, r) * (1.0 - smoothstep(0.96, 1.56, r)) * 0.14;
    return -depth * 0.84 * bowl + innerRing + rim;
  }
  // 5. Eroded / slumped ancient crater
  float softBowl = smoothstep(1.02, 0.28, r) * smoothstep(1.04, 0.0, r);
  float softRim = smoothstep(0.54, 0.98, r) * (1.0 - smoothstep(0.98, 1.62, r)) * 0.085;
  return -depth * 0.74 * softBowl + softRim;
}

// Fast staggered 2x2x2 varied organic crater field (keeps crater count low while varying age, shape & ejecta!)
vec4 evalCraters(
  vec3 dir,
  float freq,
  vec3 seedOff,
  float spawnProb,
  float maxRad,
  float erodeAmp,
  out float rayTint,
  out float floorTint
) {
  vec3 p = dir * freq + seedOff;
  vec3 cell0 = floor(p - 0.5);
  vec3 f = p - cell0;
  float hSum = 0.0;
  vec3 gSum = vec3(0.0);
  rayTint = 0.0;
  floorTint = 0.0;
  float cullR2 = (maxRad * 2.15) * (maxRad * 2.15);

  for (int dz = 0; dz <= 1; dz++) {
    for (int dy = 0; dy <= 1; dy++) {
      for (int dx = 0; dx <= 1; dx++) {
        vec3 offset = vec3(float(dx), float(dy), float(dz));
        vec3 cell = cell0 + offset;
        vec3 rnd = hash33(cell);
        if (rnd.x > spawnProb) continue;

        vec3 rnd2 = hash33(cell + vec3(19.3, 5.7, 11.1));
        // Centered inner margin guarantees zero cell-edge clipping in 2x2x2 neighborhood
        vec3 pt = 0.26 + hash33(cell + vec3(7.1, 13.7, 3.9)) * 0.48;
        vec3 rawDelta = f - (offset + pt);

        // Project onto local sphere tangent plane so craters wrap naturally without oblique slicing
        vec3 tang = rawDelta - dir * dot(rawDelta, dir);
        if (dot(tang, tang) > cullR2) continue;

        float sizeT = pow(rnd.y, 1.55);
        float rad = maxRad * (0.28 + 0.78 * sizeT);

        vec3 randAxis = normalize(rnd - vec3(0.5) + vec3(0.001, 0.002, 0.003));
        vec3 e1 = randAxis - dir * dot(randAxis, dir);
        float e1Len = length(e1);
        if (e1Len < 1e-4) continue;
        e1 /= e1Len;
        vec3 e2 = cross(dir, e1);

        // Varied eccentricity (circular impacts + oblique elliptical craters)
        float stretch = 0.78 + 0.46 * rnd.z;
        float u = dot(tang, e1) / stretch;
        float v = dot(tang, e2);
        float d2 = u * u + v * v;
        float style = rnd2.x;
        float maxOuter = rad * (style < 0.22 ? 2.05 : 1.62);
        if (d2 >= maxOuter * maxOuter) continue;

        float d = sqrt(max(d2, 1e-6));
        float erode = erodeAmp * (style >= 0.78 ? 1.25 : style < 0.22 ? 0.32 : 0.78) * (0.55 + 0.70 * rnd2.y);
        float rimWarp = erode > 0.04
          ? (vnoise(p * 3.1 + cell * 1.73) * 2.0 - 1.0) * 0.16 * erode
          : 0.0;
        float r = max(0.0, d / rad + rimWarp);

        // Fresh craters get bright radial ejecta rays extending beyond their rim
        if (style < 0.22 && r > 0.82 && r < 2.05) {
          float ang = atan(v, u);
          float rayFreq = floor(5.0 + rnd2.y * 7.0);
          float rays = pow(0.5 + 0.5 * sin(ang * rayFreq + rnd2.z * 6.283 + sin(ang * 3.0) * 0.8), 2.6);
          float rayEnv = smoothstep(0.82, 1.04, r) * (1.0 - smoothstep(1.12, 2.02, r));
          rayTint += rays * rayEnv * (0.38 + 0.45 * sizeT);
        }

        if (r >= 1.62) continue;

        float depth = mix(0.24, 0.48, rnd2.z);
        float hC = craterProfile(r, depth, sizeT, style);
        float dr = 0.028;
        float hC2 = craterProfile(r + dr, depth, sizeT, style);
        float dhdr = (hC2 - hC) / dr;

        float safeFade = 1.0 - smoothstep(maxOuter * 0.74, maxOuter, d);
        float scaleW = (0.45 + 0.55 * sizeT) * safeFade;
        vec3 gDir = (e1 * (u / stretch) + e2 * v) / d;
        hSum += hC * scaleW;
        gSum += gDir * (dhdr * scaleW / rad);

        // Flooded & complex basins darken their flat basaltic floor subtly
        if (style >= 0.22 && style < 0.66 && r < 0.78) {
          float fMask = smoothstep(0.78, 0.42, r) * (style >= 0.46 ? 0.82 : 0.42);
          floorTint += fMask * scaleW;
        }
      }
    }
  }

  rayTint = clamp(rayTint, 0.0, 1.0);
  floorTint = clamp(floorTint, 0.0, 1.0);
  return vec4(clamp(hSum, -0.82, 0.44), gSum * freq);
}

// Smooth fractal coastline & mountain massif heightfield (consistent across orbital & close-up ranges!)
float evalContinentHeight(vec3 w, vec3 seedOff, float isLow) {
  float cont = isLow > 0.5 ? fbm4(w * 2.25 + seedOff) : fbm6(w * 2.25 + seedOff);
  float coast = fbm3(w * 7.8 + seedOff * 1.42) * 0.24;
  float fjord = isLow > 0.5 ? 0.0 : (ridged3(w * 15.5 - seedOff * 0.8) * 2.0 - 1.0) * 0.085;
  return cont + coast + fjord;
}

// Terraced desert plateau & jagged massif elevation (flat-topped mesas + steep scarps)
float evalDesertHeight(vec3 dir, vec3 w, vec3 seedOff) {
  float basin = fbm3(w * 2.4 + seedOff);
  float massifBase = ridged3(w * 4.8 + seedOff * 1.25);
  float mesaNoise = fbm3(w * 6.2 - seedOff * 0.9) * 0.5 + 0.5;
  // Irregular stepped flat-topped plateaus (terraces)
  float p1 = smoothstep(0.46, 0.56, mesaNoise + basin * 0.22);
  float p2 = smoothstep(0.66, 0.74, mesaNoise + basin * 0.16);
  float plateau = p1 * 0.52 + p2 * 0.34;
  // Jagged rocky massifs carving up through the plateau plains
  float ridgeMask = smoothstep(0.28, 0.72, basin * 0.5 + 0.5 + massifBase * 0.35);
  float massif = ridgeMask * pow(massifBase, 1.35) * 0.68;
  float fine = (vnoise(dir * 26.0 + seedOff * 1.7) * 2.0 - 1.0) * 0.06;
  return clamp(0.14 + (basin * 0.5 + 0.5) * 0.22 + plateau * 0.42 + massif * 0.48 + fine, 0.0, 1.0);
}

// Progressive, smooth multi-octave rock & scree detail (no excessive harsh high-frequency sparkle!)
float evalCloseDetailField(vec3 dir, vec3 seedOff, float closeMix, float nearMix, float ultraMix, float radiusNorm, float quality) {
  float fBase = clamp(radiusNorm, 0.55, 2.2);
  float d = 0.0;
  if (closeMix > 0.02) {
    d += (vnoise(dir * (42.0 * fBase) + seedOff * 1.9) * 2.0 - 1.0) * 0.11 * closeMix;
    if (quality > 0.35) {
      float r1 = 1.0 - abs(vnoise(dir * (96.0 * fBase) - seedOff * 1.3) * 2.0 - 1.0);
      d += (r1 * r1 * 2.0 - 1.0) * 0.08 * closeMix;
    }
  }
  if (nearMix > 0.02 && quality > 0.45) {
    float r2 = 1.0 - abs(vnoise(dir * (220.0 * fBase) + seedOff * 0.8) * 2.0 - 1.0);
    d += (r2 * 2.0 - 1.0) * 0.075 * nearMix;
  }
  if (ultraMix > 0.02 && quality > 0.65) {
    d += (vnoise(dir * (520.0 * fBase) + seedOff * 2.3) * 2.0 - 1.0) * 0.055 * ultraMix;
  }
  return d;
}

// Fast unified geological height for seamless 3D tangent-projected normals (works from orbit to ground!)
float evalReliefHeight(vec3 dir, vec3 warpedDir, vec3 seedOff, float biome, float massifMask, float fineMix, float lowDetail) {
  if (biome < 0.5) {
    // Habitable continents: clear coastal scarps + alpine mountain chains
    float c = evalContinentHeight(warpedDir, seedOff, 1.0);
    float land = smoothstep(-0.02, 0.08, c);
    float mtn = ridged3(warpedDir * 9.5 + seedOff * 1.3) * smoothstep(0.08, 0.48, c);
    float mid = fbm2(dir * 22.0 + seedOff * 1.6) * 0.14 * land;
    float fine = (fineMix > 0.12 && lowDetail < 0.5) ? (vnoise(dir * 52.0 - seedOff) * 2.0 - 1.0) * 0.08 * fineMix * land : 0.0;
    return land * 0.14 + mtn * 0.64 + mid + fine;
  }
  if (biome > 2.5) {
    // Desert: crisp flat-topped plateaus + irregular jagged massifs
    float hD = evalDesertHeight(dir, warpedDir, seedOff);
    float fine = (fineMix > 0.12 && lowDetail < 0.5) ? (vnoise(dir * 48.0 - seedOff * 1.1) * 2.0 - 1.0) * 0.06 * fineMix : 0.0;
    return hD + fine;
  }
  if (biome > 1.5) {
    // Icy world: glacial plates, pressure ridges & deep tectonic rifts
    float riftN = ridged3(warpedDir * 6.8 + seedOff * 1.5);
    float rift = smoothstep(0.24, 0.02, riftN);
    float plate = fbm2(warpedDir * 11.5 - seedOff * 0.7) * 0.16;
    float ridge = (lowDetail > 0.5 ? (vnoise(dir * 16.0 + seedOff) * 2.0 - 1.0) * 0.18 : ridged3(dir * 16.0 + seedOff) * 0.24) * (1.0 - rift);
    float fine = (fineMix > 0.12 && lowDetail < 0.5) ? (vnoise(dir * 46.0 + seedOff) * 2.0 - 1.0) * 0.06 * fineMix : 0.0;
    return 0.55 + plate + ridge - rift * 0.44 + fine;
  }
  // Rocky world: sweeping volcanic basins + sculpted highland ridges
  float roll = lowDetail > 0.5 ? fbm2(warpedDir * 4.9 + seedOff * 1.25) : fbm3(warpedDir * 4.9 + seedOff * 1.25);
  float ridge = ridged3(warpedDir * 7.8 + seedOff * 1.3);
  float mid = fbm2(dir * 20.0 + seedOff * 1.7) * 0.16 * (0.4 + 0.6 * massifMask);
  float fine = (fineMix > 0.12 && lowDetail < 0.5) ? (vnoise(dir * 48.0 - seedOff) * 2.0 - 1.0) * 0.07 * fineMix : 0.0;
  return roll * 0.32 * massifMask + ridge * ridge * 0.48 * massifMask + mid + fine;
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  vec3 seedOff = uSeedOff;

  float quality = clamp(uQuality, 0.0, 1.0);
  float lowDetail = (uIsMobile > 0.5 || quality < 0.60) ? 1.0 : 0.0;

  // Radius normalization keeps rocky detail proportional on both small moons and huge planets
  float radiusNorm = clamp(uRadius / 950000.0, 0.65, 2.0);
  float distRatio = vCamDist / max(uRadius, 1.0);
  // Progressive distance cascade: details stream in only as the ship approaches!
  float orbitalRelief = 1.0 - smoothstep(10.0, 36.0, distRatio);
  float midDetail = 1.0 - smoothstep(2.4, 12.0, distRatio);
  float closeDetail = 1.0 - smoothstep(0.18, 3.0, distRatio);
  float nearDetail = 1.0 - smoothstep(0.06, 1.25, distRatio);
  float ultraDetail = 1.0 - smoothstep(1800.0, 48000.0, vCamDist);
  float superClose = 1.0 - smoothstep(280.0, 14000.0, vCamDist);

  // True world-meter close-up micro-detail bands (1024m -> 256m -> 64m -> 16m, crystal-sharp down to ground!)
  float wBand1024 = 1.0 - smoothstep(22000.0, 195000.0, vCamDist);
  float wBand256 = 1.0 - smoothstep(3200.0, 48000.0, vCamDist);
  float wBand64 = 1.0 - smoothstep(650.0, 12500.0, vCamDist);
  float wBand16 = 1.0 - smoothstep(120.0, 3200.0, vCamDist);
  float microQ = 0.55 + 0.45 * quality;

  vec3 albedo = vec3(0.5);
  float isOcean = 0.0;
  float bumpStrength = 0.0;
  float reliefAO = 1.0;
  float massifMask = 1.0;
  float craterSignal = 0.0;
  float craterRayMask = 0.0;
  float craterFloorMask = 0.0;
  vec3 craterGrad = vec3(0.0);
  vec3 rockGrad = vec3(0.0);
  vec3 worldMicroGrad = vec3(0.0);
  float worldMicroVal = 0.0;
  float rockMask = 0.0;
  vec3 emissiveLava = vec3(0.0);
  float fineGrain = 0.0;
  float desertHeight = 0.0;
  float iceSssMask = 0.0;
  float iceThinness = 0.0;
  vec3 warpedDir = dir;

  if (uBiome > 3.5) {
    // --- GAS GIANT (quality- & distance-scaled turbulent jet streams, eddies & storm eyes) ---
    vec3 p1 = vec3(dir.x * 2.4, dir.y * 6.8, dir.z * 2.4) + seedOff;
    float s1 = quality < 0.42 ? fbm2(p1) : (lowDetail > 0.5 ? fbm3(p1) : fbm4(p1));
    vec3 p2 = vec3(dir.x * 6.2 - s1 * 1.1, dir.y * 14.5 + s1 * 0.85, dir.z * 6.2 + s1 * 1.1) + seedOff * 1.4;
    float s2 = quality < 0.45
      ? (vnoise(p2) * 2.0 - 1.0) * 0.68
      : (lowDetail > 0.5 || distRatio > 5.0 ? fbm2(p2) : fbm3(p2));
    float eddy = (distRatio < 4.0 && quality > 0.35)
      ? (vnoise(vec3(dir.x * 20.0 + s2 * 1.4, dir.y * 34.0 - s1 * 1.2, dir.z * 20.0 - s2 * 1.4) + seedOff * 2.1) * 2.0 - 1.0) * (1.0 - smoothstep(1.2, 4.0, distRatio))
      : 0.0;
    // Close-range turbulent cloud wisps so gas-giant tops sharpen dramatically on approach
    float closeWisp = 0.0;
    if (wBand1024 > 0.02) {
      vec3 driftPos = vDetailMeters + vec3(uTime * 18.0, 0.0, -uTime * 12.0);
      vec4 g1 = vnoiseAnchoredGrad(driftPos, uDetailAnchorTile, 1024.0, vec3(7.0, 3.0, 11.0));
      closeWisp += g1.x * 0.14 * wBand1024;
      if (wBand256 > 0.02) {
        vec4 g2 = vnoiseAnchoredGrad(driftPos, uDetailAnchorTile, 256.0, vec3(19.0, 13.0, 5.0));
        closeWisp += g2.x * 0.10 * wBand256;
      }
    }

    float bandCoord = dir.y * 11.4 + s1 * 1.48 + s2 * 0.42 + eddy * 0.14 + closeWisp;
    float b1 = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float b2 = 0.5 + 0.5 * cos(bandCoord * 2.45 + 0.7 + s2 * 0.6 + closeWisp * 1.8);
    float shear = 0.5 + 0.5 * sin(bandCoord * 5.6 - s1 * 2.4 + closeWisp * 2.6);

    if (uPaletteVariant < 0.5) {
      albedo = mix(vec3(0.28, 0.14, 0.08), vec3(0.78, 0.64, 0.46), b1) * mix(0.80, 1.08, b2);
      albedo = mix(albedo, vec3(0.62, 0.27, 0.14), shear * 0.30);
    } else if (uPaletteVariant < 1.5) {
      albedo = mix(vec3(0.05, 0.16, 0.40), vec3(0.26, 0.56, 0.84), b1) * mix(0.82, 1.08, b2);
      float cirrus = smoothstep(0.64, 0.92, shear * b2 + eddy * 0.18);
      albedo = mix(albedo, vec3(0.78, 0.88, 0.96), cirrus * 0.48);
    } else if (uPaletteVariant < 2.5) {
      albedo = mix(vec3(0.38, 0.32, 0.23), vec3(0.76, 0.68, 0.53), b1) * mix(0.84, 1.08, b2);
      albedo = mix(albedo, vec3(0.20, 0.32, 0.48), smoothstep(0.64, 0.94, abs(dir.y)) * 0.64);
    } else if (uPaletteVariant < 3.5) {
      albedo = mix(vec3(0.05, 0.20, 0.22), vec3(0.24, 0.60, 0.54), b1) * mix(0.82, 1.08, b2);
      albedo = mix(albedo, vec3(0.60, 0.84, 0.76), smoothstep(0.58, 0.90, shear * 0.7 + eddy * 0.25) * 0.38);
      albedo = mix(albedo, vec3(0.08, 0.18, 0.34), smoothstep(0.62, 0.95, abs(dir.y)) * 0.55);
    } else if (uPaletteVariant < 4.5) {
      albedo = mix(vec3(0.14, 0.08, 0.24), vec3(0.52, 0.36, 0.66), b1) * mix(0.82, 1.08, b2);
      albedo = mix(albedo, vec3(0.78, 0.64, 0.84), smoothstep(0.64, 0.94, shear * b1) * 0.30);
    } else {
      albedo = mix(vec3(0.11, 0.06, 0.05), vec3(0.62, 0.30, 0.15), b1) * mix(0.78, 1.10, b2);
      float hotJet = smoothstep(0.76, 0.98, shear * b1) * exp(-dir.y * dir.y * 10.0);
      emissiveLava = vec3(1.10, 0.34, 0.08) * hotJet * mix(0.16, 0.62, smoothstep(0.12, -0.35, dot(N, L)));
    }

    // A stable latitude and longitude per giant. Reuse the jet noise for the eye wall.
    vec3 pole = normalize(vec3(fract(seedOff.x) - 0.5, 0.12 + fract(seedOff.y) * 0.14, fract(seedOff.z) - 0.5));
    pole.y *= fract(seedOff.x * 2.3) < 0.5 ? -1.0 : 1.0;
    float stormD = length((dir - pole) * vec3(1.05, 2.15, 1.05));
    float arc = stormD + (s2 - 0.5) * 0.046 + eddy * 0.014;
    float stormMask = 1.0 - smoothstep(0.19, 0.32, arc);
    vec3 stormCol = (uPaletteVariant > 0.5 && uPaletteVariant < 1.5) ? vec3(0.74, 0.88, 0.96)
                  : (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) ? vec3(0.12, 0.34, 0.62)
                  : (uPaletteVariant > 3.5 && uPaletteVariant < 4.5) ? vec3(0.86, 0.68, 0.44)
                  : (uPaletteVariant > 4.5) ? vec3(0.96, 0.48, 0.16)
                  : vec3(0.76, 0.24, 0.12);
    float eye = 1.0 - smoothstep(0.025, 0.085, arc);
    float wall = smoothstep(0.04, 0.09, arc) * (1.0 - smoothstep(0.10, 0.16, arc));
    stormCol = mix(stormCol, vec3(1.0, 0.91, 0.78), wall * 0.52);
    albedo = mix(albedo, stormCol * (0.82 + 0.32 * b2 - 0.55 * eye), stormMask * 0.90);
    bumpStrength = 0.0;
  } else {
    // --- SOLID WORLD (progressive detail from far orbit to surface, natural non-oversharpened relief) ---
    vec3 warpVec = lowDetail > 0.5
      ? vec3(
          fbm2(dir * 1.85 + seedOff),
          fbm2(dir * 1.85 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm2(dir * 1.85 + seedOff + vec3(-2.8, 5.4, -1.9))
        )
      : vec3(
          fbm3(dir * 1.85 + seedOff),
          fbm3(dir * 1.85 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm3(dir * 1.85 + seedOff + vec3(-2.8, 5.4, -1.9))
        );
    warpedDir = normalize(dir + warpVec * 0.24);

    float cont = evalContinentHeight(warpedDir, seedOff, lowDetail);
    float hills = lowDetail > 0.5 ? fbm2(warpedDir * 9.5 + seedOff * 1.3) : fbm3(warpedDir * 9.5 + seedOff * 1.3);
    float ridges = lowDetail > 0.5 ? ridged3(warpedDir * 6.8 + seedOff * 1.3) : ridged4(warpedDir * 6.8 + seedOff * 1.3);
    float macroTex = fbm2(dir * 15.0 + seedOff * 1.4);
    float midTex = (midDetail > 0.02 && quality > 0.25) ? fbm2(dir * 28.0 + seedOff * 1.9) * midDetail : 0.0;

    // Progressive, smooth close-up regolith & rock detail
    fineGrain = evalCloseDetailField(dir, seedOff, closeDetail, nearDetail, ultraDetail, radiusNorm, quality);

    // True world-meter micro-terrain cascade (1024m -> 256m -> 64m -> 16m): gets sharper the closer you fly!
    if (wBand1024 > 0.015) {
      vec3 sShift = floor(seedOff * 7.0);
      vec4 m1 = vnoiseAnchoredGrad(vDetailMeters, uDetailAnchorTile, 1024.0, sShift);
      float ridge1 = 1.0 - abs(m1.x);
      float r1Sign = m1.x >= 0.0 ? -1.0 : 1.0;
      worldMicroVal += (m1.x * 0.52 + (ridge1 * ridge1 - 0.42) * 0.48) * 0.14 * wBand1024;
      worldMicroGrad += (m1.yzw * (0.52 + r1Sign * ridge1 * 0.96)) * (0.14 * wBand1024);

      if (wBand256 > 0.015) {
        vec4 m2 = vnoiseAnchoredGrad(vDetailMeters, uDetailAnchorTile, 256.0, sShift + vec3(23.0, 11.0, 37.0));
        float ridge2 = 1.0 - abs(m2.x);
        float r2Sign = m2.x >= 0.0 ? -1.0 : 1.0;
        worldMicroVal += (m2.x * 0.45 + (ridge2 * ridge2 - 0.42) * 0.55) * 0.13 * wBand256;
        worldMicroGrad += (m2.yzw * (0.45 + r2Sign * ridge2 * 1.10)) * (0.18 * wBand256);

        if (wBand64 > 0.015) {
          vec4 m3 = vnoiseAnchoredGrad(vDetailMeters, uDetailAnchorTile, 64.0, sShift + vec3(51.0, 29.0, 17.0));
          worldMicroVal += m3.x * 0.11 * wBand64;
          worldMicroGrad += m3.yzw * (0.20 * wBand64);

          if (wBand16 > 0.015 && quality > 0.22) {
            vec4 m4 = vnoiseAnchoredGrad(vDetailMeters, uDetailAnchorTile, 16.0, sShift + vec3(79.0, 43.0, 61.0));
            worldMicroVal += m4.x * 0.085 * wBand16;
            worldMicroGrad += m4.yzw * (0.18 * wBand16);
          }
        }
      }
      worldMicroVal *= microQ;
      worldMicroGrad *= microQ;
      fineGrain += worldMicroVal * 0.95;
    }

    // Subtle procedural boulders/rocks fading in only close to ground & above eco tier
    float rPresence = (quality > 0.30) ? smoothstep(0.08, 0.85, ultraDetail) * (1.0 - isOcean) : 0.0;
    float lat = abs(dir.y);
    float polar = smoothstep(0.73, 0.90, lat + cont * 0.14 + hills * 0.05);

    if (uBiome < 0.5) {
      // --- HABITABLE PLANET: midnight-blue oceans, jagged dark green & brown continents, snowy peaks ---
      float raw = cont - 0.02 + macroTex * 0.08 + midTex * 0.07 + fineGrain * 0.18;
      if (raw <= 0.0) {
        isOcean = 1.0;
        massifMask = 0.0;
        float depth = clamp(-raw * 5.2, 0.0, 1.0);
        float shallow = 1.0 - smoothstep(0.02, 0.34, depth + midTex * 0.045);
        float foam = 0.0;
        if (depth < 0.018 && midDetail > 0.01) {
          foam = (1.0 - smoothstep(0.0, 0.018, depth)) * (0.13 + 0.09 * vnoise(dir * 190.0 - vec3(uTime * 0.16))) * midDetail;
        }
        // Rich midnight-blue deep oceans with subtle cyan coastal shelves
        vec3 deepCol = uPaletteVariant < 0.5 ? vec3(0.006, 0.018, 0.068)
                     : uPaletteVariant < 1.5 ? vec3(0.006, 0.028, 0.074)
                     : uPaletteVariant < 2.5 ? vec3(0.008, 0.016, 0.058)
                     : uPaletteVariant < 3.5 ? vec3(0.018, 0.014, 0.068)
                     : uPaletteVariant < 4.5 ? vec3(0.005, 0.030, 0.060)
                     : vec3(0.006, 0.020, 0.072);
        vec3 shelfCol = uPaletteVariant < 0.5 ? vec3(0.018, 0.105, 0.195)
                      : uPaletteVariant < 1.5 ? vec3(0.020, 0.135, 0.190)
                      : uPaletteVariant < 2.5 ? vec3(0.024, 0.082, 0.165)
                      : uPaletteVariant < 3.5 ? vec3(0.062, 0.065, 0.185)
                      : uPaletteVariant < 4.5 ? vec3(0.018, 0.145, 0.145)
                      : vec3(0.022, 0.115, 0.190);
        albedo = mix(deepCol, shelfCol, shallow * 0.84);
        albedo = mix(albedo, shelfCol * vec3(1.45, 2.45, 1.62), (1.0 - smoothstep(0.0, 0.095, depth)) * 0.72);
        albedo = mix(albedo, vec3(0.54, 0.68, 0.76), foam);
        bumpStrength = 0.26;
      } else {
        float landMask = smoothstep(0.0, 0.042, raw);
        float mtnBelt = smoothstep(0.09, 0.42, raw);
        massifMask = clamp(0.26 + mtnBelt * 0.74, 0.0, 1.0);
        float hNorm = clamp(raw * 0.92 + mtnBelt * ridges * ridges * 0.82 + hills * 0.12 + fineGrain * 0.60, 0.0, 1.0);
        float aridity = clamp(macroTex * 0.58 + (1.0 - abs(lat - 0.36) * 2.1) * 0.42, 0.0, 1.0);

        // Dark green forests, rich earthy brown plateaus/highlands, jagged grey-brown alpine rock, crisp snow
        vec3 coastSoil = vec3(0.24, 0.20, 0.13);
        vec3 darkGreen = uPaletteVariant < 2.5 ? vec3(0.026, 0.108, 0.044)
                       : uPaletteVariant < 3.5 ? vec3(0.036, 0.112, 0.068)
                       : vec3(0.038, 0.124, 0.048);
        vec3 earthBrown = uPaletteVariant < 2.5 ? vec3(0.185, 0.128, 0.072)
                        : uPaletteVariant < 3.5 ? vec3(0.175, 0.118, 0.092)
                        : vec3(0.205, 0.140, 0.074);
        vec3 mtnRock = vec3(0.18, 0.165, 0.155);
        vec3 snow = vec3(0.86, 0.90, 0.95);

        vec3 biomeCol = mix(darkGreen, earthBrown, smoothstep(0.28, 0.72, aridity));
        albedo = mix(coastSoil, biomeCol, smoothstep(0.004, 0.022, raw + midTex * 0.01) * landMask);
        albedo = mix(albedo, mtnRock, smoothstep(0.26, 0.48, hNorm + midTex * 0.08) * 0.90);
        // Crisp snow-capped mountain summits & polar ice sheets
        float snowLine = smoothstep(0.50, 0.68, hNorm + macroTex * 0.10 + lat * 0.18);
        albedo = mix(albedo, snow, snowLine);
        albedo = mix(albedo, snow, polar);
        // Subtle subsurface translucency on polar ice caps & alpine glaciers
        iceSssMask = clamp(polar * 0.72 + snowLine * 0.42, 0.0, 0.78);
        iceThinness = clamp(0.32 + snowLine * 0.36 + max(0.0, fineGrain) * 0.35, 0.0, 1.0);

        if (rPresence > 0.03 && hNorm > 0.18) {
          float rf = 110.0 * radiusNorm * (1.0 + superClose * 4.0);
          vec4 rk = evalRocks(dir * rf + seedOff);
          rockMask = rPresence * smoothstep(0.18, 0.48, hNorm);
          albedo *= 0.88 + rk.x * 0.24 * rockMask;
          rockGrad = rk.yzw * rockMask * 0.34;
        }
        albedo *= 0.93 + macroTex * 0.14 + midTex * 0.10 + fineGrain * 0.48;
        reliefAO = mix(0.78, 1.06, smoothstep(0.02, 0.56, hNorm + midTex * 0.08));
        bumpStrength = 1.24;
      }
    } else if (uBiome < 1.5) {
      // --- ROCKY / CRATERED WORLD: lighter, cleaner multi-scale craters & natural regolith ---
      float basinMask = smoothstep(-0.18, 0.34, cont);
      massifMask = smoothstep(0.06, 0.48, cont + hills * 0.26);

      // Varied multi-archetype crater cascade (fewer, richer craters — never thousands of tiny dots!)
      float erode = (0.38 + 0.36 * closeDetail) * step(0.18, quality);
      float ray1 = 0.0;
      float flr1 = 0.0;
      vec4 cr1 = evalCraters(dir, 4.8, seedOff, 0.24, 0.24, erode, ray1, flr1);
      float ray2 = 0.0;
      float flr2 = 0.0;
      vec4 cr2 = vec4(0.0);
      if (midDetail > 0.05) {
        cr2 = evalCraters(dir, 11.8, seedOff * 1.73 + vec3(4.1, -2.3, 6.7), 0.20, 0.22, erode * 0.72, ray2, flr2) * midDetail;
        cr2 *= 0.52;
        ray2 *= midDetail * 0.65;
        flr2 *= midDetail * 0.72;
      }
      float ray3 = 0.0;
      float flr3 = 0.0;
      vec4 cr3 = vec4(0.0);
      if (closeDetail > 0.08 && quality > 0.24) {
        cr3 = evalCraters(dir, 26.0 * radiusNorm, -seedOff * 1.31 + vec3(9.2, 1.7, -3.5), 0.15, 0.19, 0.22, ray3, flr3) * closeDetail;
        cr3 *= 0.32;
        ray3 *= closeDetail * 0.42;
        flr3 *= closeDetail * 0.45;
      }

      float macroFade = mix(1.0, 0.72, ultraDetail);
      craterSignal = cr1.x * macroFade + cr2.x + cr3.x;
      craterGrad = cr1.yzw * macroFade + cr2.yzw + cr3.yzw;
      craterRayMask = clamp(ray1 * macroFade + ray2 + ray3, 0.0, 1.0);
      craterFloorMask = clamp(flr1 * macroFade + flr2 + flr3, 0.0, 1.0);

      if (rPresence > 0.04) {
        float rf = (105.0 + 180.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf + seedOff * 1.3);
        rockMask = rPresence;
        rockGrad = rk.yzw * rockMask * (0.18 + 0.14 * superClose);
        fineGrain += (rk.x - 0.5) * 0.14 * rockMask;
      }

      float rockNorm = clamp(0.36 + basinMask * 0.34 + massifMask * ridges * ridges * 0.36 + craterSignal * 0.26 + hills * 0.10 + fineGrain * 0.46, 0.0, 1.0);
      float maria = smoothstep(0.42, 0.14, rockNorm);

      vec3 darkRock = uPaletteVariant < 0.5 ? vec3(0.14, 0.14, 0.16)
                    : uPaletteVariant < 1.5 ? vec3(0.21, 0.11, 0.07)
                    : uPaletteVariant < 2.5 ? vec3(0.14, 0.13, 0.12)
                    : uPaletteVariant < 3.5 ? vec3(0.06, 0.05, 0.055)
                    : uPaletteVariant < 4.5 ? vec3(0.17, 0.14, 0.08)
                    : vec3(0.10, 0.12, 0.17);
      vec3 lightRock = uPaletteVariant < 0.5 ? vec3(0.50, 0.47, 0.43)
                     : uPaletteVariant < 1.5 ? vec3(0.58, 0.33, 0.18)
                     : uPaletteVariant < 2.5 ? vec3(0.48, 0.42, 0.32)
                     : uPaletteVariant < 3.5 ? vec3(0.22, 0.18, 0.17)
                     : uPaletteVariant < 4.5 ? vec3(0.62, 0.50, 0.20)
                     : vec3(0.42, 0.49, 0.60);
      vec3 highlandCol = uPaletteVariant < 0.5 ? vec3(0.60, 0.58, 0.55)
                       : uPaletteVariant < 1.5 ? vec3(0.68, 0.40, 0.23)
                       : uPaletteVariant < 2.5 ? vec3(0.62, 0.54, 0.40)
                       : uPaletteVariant < 3.5 ? vec3(0.32, 0.22, 0.18)
                       : uPaletteVariant < 4.5 ? vec3(0.72, 0.60, 0.26)
                       : vec3(0.56, 0.64, 0.74);

      albedo = mix(darkRock, lightRock, rockNorm);
      albedo = mix(albedo, darkRock * 0.76, maria * 0.46);
      albedo = mix(albedo, highlandCol, massifMask * smoothstep(0.38, 0.80, ridges) * 0.54);
      // Fresh bright ejecta rays & rim dust + darker basaltic flooded crater floors
      albedo = mix(albedo, highlandCol * 1.06, clamp(smoothstep(0.03, 0.18, craterSignal) * 0.22 + craterRayMask * 0.26, 0.0, 0.42));
      albedo = mix(albedo, darkRock * 0.72, clamp(smoothstep(-0.08, -0.45, craterSignal) * 0.20 + craterFloorMask * 0.36, 0.0, 0.52));
      albedo *= 0.93 + macroTex * 0.14 + midTex * 0.10 + fineGrain * 0.56;

      if (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) {
        float fissureMask = smoothstep(0.24, 0.04, ridges) * smoothstep(0.62, 0.18, rockNorm);
        float emberHalo = smoothstep(0.38, 0.08, ridges) * (1.0 - fissureMask) * smoothstep(0.68, 0.22, rockNorm);
        float pulse = 0.82 + 0.18 * sin(uTime * 0.9 + macroTex * 9.0 + dir.y * 6.0);
        vec3 lavaCol = mix(vec3(0.95, 0.24, 0.04), vec3(1.65, 0.82, 0.20), smoothstep(0.14, 0.02, ridges));
        emissiveLava = (lavaCol * fissureMask + vec3(0.75, 0.16, 0.03) * emberHalo * 0.42) * pulse;
      }

      reliefAO = mix(0.76, 1.06, smoothstep(0.06, 0.76, rockNorm + craterSignal * 0.26));
      bumpStrength = 1.18;
    } else if (uBiome < 2.5) {
      // --- ICY WORLD: clean contrast, deep glacial sapphire fractures, slate-blue ice plains ---
      float crevMain = ridged3(warpedDir * 6.8 + seedOff * 1.5);
      float deepCrev = 1.0 - smoothstep(0.03, 0.28, crevMain);
      float subCrev = quality > 0.35 ? 1.0 - smoothstep(0.02, 0.20, ridged3(dir * 16.0 - seedOff * 1.2)) : 0.0;
      float ridgesIce = smoothstep(0.52, 0.88, ridged3(dir * 14.5 + seedOff * 0.9));
      float darkExposure = smoothstep(0.54, 0.78, fbm2(warpedDir * 4.4 - seedOff * 1.3));
      massifMask = clamp(0.32 + deepCrev * 0.68 + ridgesIce * 0.42, 0.0, 1.0);

      vec3 icePlain = uPaletteVariant < 0.5 ? vec3(0.34, 0.46, 0.58)
                    : uPaletteVariant < 1.5 ? vec3(0.42, 0.50, 0.58)
                    : uPaletteVariant < 2.5 ? vec3(0.34, 0.36, 0.52)
                    : uPaletteVariant < 3.5 ? vec3(0.28, 0.48, 0.50)
                    : uPaletteVariant < 4.5 ? vec3(0.46, 0.44, 0.42)
                    : vec3(0.30, 0.40, 0.54);
      vec3 iceShadow = uPaletteVariant < 2.5 ? vec3(0.06, 0.16, 0.34)
                     : uPaletteVariant < 3.5 ? vec3(0.05, 0.20, 0.26)
                     : vec3(0.10, 0.18, 0.32);
      vec3 cryoRock = vec3(0.14, 0.18, 0.24);
      vec3 frostCrest = vec3(0.68, 0.78, 0.88);

      albedo = mix(icePlain, cryoRock, darkExposure * 0.42);
      albedo = mix(albedo, iceShadow, clamp(deepCrev * 0.86 + subCrev * 0.36, 0.0, 1.0));
      albedo = mix(albedo, frostCrest, ridgesIce * 0.48);

      if (midDetail > 0.06 && quality > 0.28) {
        float iRay = 0.0;
        float iFlr = 0.0;
        vec4 iCr = evalCraters(dir, 14.5 * radiusNorm, seedOff * 1.9, 0.15, 0.20, 0.35, iRay, iFlr) * midDetail;
        craterSignal = iCr.x * 0.34;
        craterGrad = iCr.yzw * 0.34;
        albedo = mix(albedo, frostCrest * 1.08, iRay * midDetail * 0.24);
      }
      if (rPresence > 0.04) {
        float rf = (115.0 + 180.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf - seedOff);
        rockMask = rPresence * 0.65;
        rockGrad = rk.yzw * rockMask * 0.18;
      }

      albedo *= 0.93 + macroTex * 0.14 + midTex * 0.09 + fineGrain * 0.44;
      reliefAO = mix(0.75, 1.05, 1.0 - deepCrev * 0.50 - subCrev * 0.20);
      bumpStrength = 1.12;
      // Glacial subsurface scattering mask: strongest in pure ice, fractured crevasse rims & pressure ridges
      float crevRim = smoothstep(0.12, 0.25, crevMain) * (1.0 - smoothstep(0.25, 0.40, crevMain));
      albedo = mix(albedo, frostCrest, crevRim * 0.34);
      albedo *= 1.0 - deepCrev * deepCrev * 0.32;
      iceSssMask = clamp((1.0 - darkExposure * 0.68) * (0.64 + ridgesIce * 0.26 + crevRim * 0.34), 0.18, 1.0);
      iceThinness = clamp(0.28 + ridgesIce * 0.48 + crevRim * 0.52 + subCrev * 0.25, 0.0, 1.0);
    } else {
      // --- DESERT WORLD: rich red-brown ochre, terraced plateaus & irregular mountain massifs ---
      desertHeight = evalDesertHeight(dir, warpedDir, seedOff);
      massifMask = smoothstep(0.24, 0.62, desertHeight);
      float strata = 0.5 + 0.5 * sin((desertHeight + macroTex * 0.04) * 32.0);

      vec3 dustLow = uPaletteVariant < 0.5 ? vec3(0.46, 0.19, 0.10)
                   : uPaletteVariant < 1.5 ? vec3(0.50, 0.22, 0.11)
                   : uPaletteVariant < 2.5 ? vec3(0.44, 0.16, 0.09)
                   : uPaletteVariant < 3.5 ? vec3(0.52, 0.26, 0.14)
                   : uPaletteVariant < 4.5 ? vec3(0.48, 0.21, 0.10)
                   : vec3(0.42, 0.18, 0.11);
      vec3 plateauCol = uPaletteVariant < 2.5 ? vec3(0.60, 0.28, 0.14) : vec3(0.62, 0.32, 0.16);
      vec3 massifCol = uPaletteVariant < 2.5 ? vec3(0.32, 0.13, 0.08) : vec3(0.35, 0.16, 0.10);
      vec3 canyonFloor = vec3(0.19, 0.08, 0.05);

      albedo = mix(canyonFloor, dustLow, smoothstep(0.12, 0.38, desertHeight));
      albedo = mix(albedo, plateauCol, smoothstep(0.44, 0.64, desertHeight) * 0.85);
      albedo = mix(albedo, massifCol, smoothstep(0.68, 0.92, desertHeight) * 0.72);
      float salt = smoothstep(0.21, 0.29, desertHeight) * (1.0 - smoothstep(0.30, 0.38, desertHeight));
      albedo = mix(albedo, vec3(0.76, 0.55, 0.36), salt * smoothstep(0.24, 0.65, macroTex + 0.35) * 0.55);
      albedo *= mix(0.85, 1.14, strata * (0.35 + 0.65 * massifMask));
      albedo = mix(albedo, vec3(0.70, 0.60, 0.54), polar * 0.36);

      if (closeDetail > 0.06) {
        float duneWave = sin(dot(dir, vec3(82.0, 18.0, 56.0)) + macroTex * 4.0 + midTex * 1.4);
        albedo *= 1.0 + duneWave * 0.045 * (1.0 - massifMask) * closeDetail;
      }
      if (nearDetail > 0.08 && quality > 0.34) {
        float dRay = 0.0;
        float dFlr = 0.0;
        vec4 dCr = evalCraters(dir, 30.0 * radiusNorm, seedOff * 1.37, 0.14, 0.19, 0.28, dRay, dFlr) * nearDetail;
        craterSignal = dCr.x * 0.28;
        craterGrad = dCr.yzw * 0.28;
        albedo = mix(albedo, plateauCol * 1.06, dRay * nearDetail * 0.18);
        albedo = mix(albedo, canyonFloor * 0.9, dFlr * nearDetail * 0.22);
      }
      if (rPresence > 0.04) {
        float rf = (100.0 + 180.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf + seedOff * 2.1);
        rockMask = rPresence;
        rockGrad = rk.yzw * rockMask * 0.22;
        fineGrain += (rk.x - 0.5) * 0.12 * rockMask;
      }

      albedo *= 0.93 + macroTex * 0.14 + midTex * 0.10 + fineGrain * 0.48;
      reliefAO = mix(0.74, 1.06, smoothstep(0.10, 0.74, desertHeight));
      bumpStrength = 1.26;
    }
  }

  // --- SEAMLESS 3D TANGENT-PROJECTED NORMALS (smooth, progressive, zero harsh oversharpening!) ---
  vec3 shadeN = N;
  float castShadow = 1.0;
  if (bumpStrength > 0.01 && orbitalRelief > 0.01) {
    mat3 mRot = mat3(vModelCol0, vModelCol1, vModelCol2);

    if (isOcean > 0.5) {
      if (quality > 0.22 && midDetail > 0.02) {
        vec3 waveGrad = vec3(0.0);
        if (wBand256 > 0.02) {
          vec3 driftM = vDetailMeters + vec3(uTime * 14.0, -uTime * 9.0, uTime * 11.0);
          vec4 w1 = vnoiseAnchoredGrad(driftM, uDetailAnchorTile, 256.0, vec3(13.0, 5.0, 29.0));
          waveGrad += w1.yzw * (0.08 * wBand256);
          if (wBand64 > 0.02) {
            vec4 w2 = vnoiseAnchoredGrad(driftM * 1.0 + vec3(-uTime * 6.0, uTime * 5.0, uTime * 4.0), uDetailAnchorTile, 64.0, vec3(41.0, 17.0, 7.0));
            waveGrad += w2.yzw * (0.11 * wBand64);
          }
          if (wBand16 > 0.02 && quality > 0.30) {
            vec4 w3 = vnoiseAnchoredGrad(driftM + vec3(uTime * 3.0, 0.0, -uTime * 3.0), uDetailAnchorTile, 16.0, vec3(67.0, 31.0, 19.0));
            waveGrad += w3.yzw * (0.09 * wBand16);
          }
        } else {
          vec3 drift = vec3(uTime * 0.11, -uTime * 0.08, uTime * 0.09);
          float epsW = mix(0.0026, 0.0008, ultraDetail);
          float wFreq = 120.0 * radiusNorm;
          float w0 = vnoise(dir * wFreq + drift);
          vec3 g3 = vec3(
            vnoise(normalize(dir + vec3(epsW, 0.0, 0.0)) * wFreq + drift) - w0,
            vnoise(normalize(dir + vec3(0.0, epsW, 0.0)) * wFreq + drift) - w0,
            vnoise(normalize(dir + vec3(0.0, 0.0, epsW)) * wFreq + drift) - w0
          ) / epsW;
          waveGrad = (mRot * g3) * (0.0014 + 0.0012 * ultraDetail) * midDetail;
        }
        waveGrad -= N * dot(waveGrad, N);
        shadeN = normalize(N - waveGrad);
      }
    } else {
      vec3 tanGrad = vec3(0.0);
      float reliefWeight = smoothstep(0.04, lowDetail > 0.5 ? 0.86 : 0.40, midDetail);
      if (lowDetail < 0.5 && reliefWeight > 0.0) {
        float eps = mix(0.0075, 0.0016, clamp(closeDetail * 0.7 + ultraDetail * 0.3, 0.0, 1.0));
        float detailMix = clamp(closeDetail * 0.65 + ultraDetail * 0.55, 0.0, 1.0);
        float h0 = evalReliefHeight(dir, warpedDir, seedOff, uBiome, massifMask, detailMix, lowDetail);
        float hx = evalReliefHeight(normalize(dir + vec3(eps, 0.0, 0.0)), normalize(warpedDir + vec3(eps, 0.0, 0.0)), seedOff, uBiome, massifMask, detailMix, lowDetail);
        float hy = evalReliefHeight(normalize(dir + vec3(0.0, eps, 0.0)), normalize(warpedDir + vec3(0.0, eps, 0.0)), seedOff, uBiome, massifMask, detailMix, lowDetail);
        float hz = evalReliefHeight(normalize(dir + vec3(0.0, 0.0, eps)), normalize(warpedDir + vec3(0.0, 0.0, eps)), seedOff, uBiome, massifMask, detailMix, lowDetail);

        vec3 g3 = vec3(hx - h0, hy - h0, hz - h0) / eps;
        float slopeScale = (0.0072 + 0.0105 * midDetail + 0.0085 * closeDetail) * bumpStrength * orbitalRelief;
        tanGrad = mRot * (g3 * slopeScale * reliefWeight);
      }

      // Add crisp world-meter analytical micro-relief normals (zero finite-difference overhead, sharp down to 16m!)
      tanGrad += worldMicroGrad * (0.56 * bumpStrength);

      // Add organic 3D crater gradients + boulder gradients
      tanGrad += mRot * (craterGrad * (0.076 + 0.044 * closeDetail) + rockGrad * 0.26);

      // Project strictly onto tangent plane & softly clamp magnitude for natural shading
      tanGrad -= N * dot(tanGrad, N);
      float gLen = length(tanGrad);
      if (gLen > 0.72) tanGrad *= 0.72 / gLen;
      shadeN = normalize(N - tanGrad);

      // Directional star-aligned cast shadows for desert plateaus (gated by quality & distance)
      if (uBiome > 2.5 && dot(N, L) > 0.02 && midDetail > 0.05 && lowDetail < 0.5) {
        vec3 lTang = normalize(L - N * dot(L, N) + vec3(1e-5));
        float s1 = evalDesertHeight(normalize(dir + lTang * 0.020), normalize(warpedDir + lTang * 0.020), seedOff);
        float occ = max(0.0, (s1 - desertHeight) - 0.025) * 4.0;
        if (quality > 0.72) {
          float s2 = evalDesertHeight(normalize(dir + lTang * 0.044), normalize(warpedDir + lTang * 0.044), seedOff);
          occ += max(0.0, (s2 - desertHeight) - 0.055) * 2.4;
        }
        castShadow = clamp(1.0 - occ * mix(0.82, 0.42, smoothstep(0.08, 0.65, dot(N, L))), 0.20, 1.0);
      }

      // Exposed rock shading on steep mountain/plateau scarps
      float slope = clamp(1.0 - dot(shadeN, N), 0.0, 1.0);
      float cliff = smoothstep(0.09, 0.38, slope) * massifMask;
      vec3 cliffCol = uBiome > 2.5 ? vec3(0.28, 0.11, 0.07)
                    : uBiome > 1.5 ? vec3(0.14, 0.24, 0.38)
                    : uBiome > 0.5 ? vec3(0.20, 0.18, 0.18)
                    : vec3(0.22, 0.20, 0.19);
      albedo = mix(albedo, cliffCol, cliff * 0.36);
    }
  }
  albedo *= reliefAO;

  // Convert sRGB-authored procedural biome albedos to physically calibrated linear space
  vec3 linAlbedo = pow(max(albedo, vec3(0.0)), vec3(2.15));
  vec3 linLava = pow(max(emissiveLava, vec3(0.0)), vec3(1.65)) * 1.45;

  // --- SINGLE HOST STAR LIGHTING: very dark night side, smooth day-night terminator ---
  float ndl = dot(shadeN, L);
  float geomNdl = dot(N, L);
  float dayShadow = smoothstep(-0.16, 0.28, geomNdl);
  float lambert = max(0.0, ndl);
  float wrapped = clamp((ndl + 0.18) / 1.18, 0.0, 1.0);
  float diff = mix(wrapped * wrapped * 0.85, lambert, 0.68) * dayShadow * castShadow;

  float hasAtmo = clamp(uHasAtmo, 0.0, 1.0);
  float dusk = (geomNdl + 0.01) * 4.6;
  float twilight = exp(-dusk * dusk) * hasAtmo;
  vec3 sunsetTint = mix(vec3(0.95, 0.16, 0.025), vec3(1.0, 0.36, 0.07), smoothstep(-0.12, 0.12, geomNdl)) * twilight * 0.44;

  vec3 H = normalize(L + V);
  float ndh = max(0.0, dot(shadeN, H));
  float specPow = isOcean > 0.5 ? 96.0 : (uBiome > 1.5 && uBiome < 2.5 ? 42.0 : 16.0);
  float specStrength = isOcean > 0.5 ? 0.92 : (uBiome > 1.5 && uBiome < 2.5 ? 0.24 : 0.025);
  float spec = pow(ndh, specPow) * specStrength * dayShadow * castShadow * smoothstep(-0.06, 0.24, ndl);

  if (isOcean > 0.5 && ndh > 0.92 && dayShadow > 0.1) {
    float sparkN = vnoise(dir * 260.0 + vec3(uTime * 0.40, -uTime * 0.30, uTime * 0.24));
    spec += pow(smoothstep(0.68, 0.96, sparkN), 2.4) * smoothstep(0.92, 0.995, ndh) * 0.95 * dayShadow;
  }

  // Distinct cloud shadows on continents/oceans (skipped at low quality or far range)
  float cloudShadow = 1.0;
  if (uBiome < 3.5 && uCloudOpacity > 0.02 && distRatio < 8.0 && dayShadow > 0.01 && quality > 0.35) {
    vec3 cSeedOff = vec3(
      fract((uSeed + 1.34) * 0.2143) * 29.0,
      fract((uSeed + 1.34) * 0.4721) * 29.0,
      fract((uSeed + 1.34) * 0.6917) * 29.0
    );
    vec3 shadowDir = normalize(dir + L * 0.030);
    vec3 cp = shadowDir * 3.2 + cSeedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
    float cMacro = fbm2(cp);
    float cBand = 0.78 + 0.22 * cos(shadowDir.y * 7.4);
    float cMask = smoothstep(0.56, 0.80, cMacro * 0.68 * cBand + 0.50) * clamp(uCloudOpacity, 0.0, 1.0);
    cloudShadow = 1.0 - cMask * 0.38;
  }

  // Very dark night side (calibrated linear starlight & delicate atmospheric fill)
  float dayBounce = (1.0 - clamp(ndl, 0.0, 1.0)) * dayShadow * 0.045;
  vec3 nightFill = mix(vec3(0.0010, 0.0014, 0.0028), uAtmoColor * 0.010 + vec3(0.0010, 0.0015, 0.0030), hasAtmo);
  vec3 ambient = linAlbedo * (nightFill + uSunColor * dayBounce);
  vec3 direct = (linAlbedo * uSunColor * (diff * 1.92) + uSunColor * spec + sunsetTint * linAlbedo) * cloudShadow;

  // Spherical Fresnel sky reflection on oceans (no planar reflection on curved planetary water!)
  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.6);
  float softFresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);
  vec3 skyReflect = isOcean > 0.5 ? uAtmoColor * fresnel * (0.06 + 0.26 * dayShadow * cloudShadow) : vec3(0.0);

  // Physically-inspired glacial Subsurface Scattering (SSS) on icy worlds & polar ice caps
  vec3 iceSss = vec3(0.0);
  if (iceSssMask > 0.01) {
    vec3 sssHalf = normalize(L + shadeN * 0.46);
    float sssBack = pow(clamp(dot(V, -sssHalf), 0.0, 1.0), 3.0);
    float sssWrap = clamp((ndl + 0.40) / 1.40, 0.0, 1.0) * smoothstep(-0.32, 0.36, geomNdl);
    float sssRim = pow(1.0 - clamp(dot(shadeN, V), 0.0, 1.0), 2.4) * smoothstep(-0.22, 0.44, geomNdl);
    vec3 deepGlacial = vec3(0.012, 0.145, 0.34);
    vec3 thinCyan = vec3(0.065, 0.44, 0.68);
    vec3 scatterCol = mix(deepGlacial, thinCyan, iceThinness);
    float sssEnergy = (sssWrap * 0.34 + sssBack * (0.58 + 0.52 * iceThinness) + sssRim * 0.26) * iceSssMask * cloudShadow;
    iceSss = scatterCol * uSunColor * sssEnergy * (0.55 + 0.45 * castShadow);
  }

  // Crisp close-up ground + smooth aerial perspective / atmospheric haze at distance
  float farHazeMask = smoothstep(0.65, 5.2, distRatio);
  float grazingHaze = smoothstep(0.0, 0.85, 1.0 - clamp(dot(N, V), 0.0, 1.0));
  float dayLitEnv = smoothstep(-0.18, 0.42, geomNdl);
  vec3 hazeTint = mix(uAtmoColor * 0.48 + vec3(0.014, 0.020, 0.032), uAtmoColor * 0.92 + sunsetTint * 0.38, dayLitEnv);
  float aerialAmount = hasAtmo * (grazingHaze * grazingHaze * (0.19 + 0.19 * farHazeMask) + farHazeMask * 0.046) * dayLitEnv;

  // Atmospheric horizon veil strictly on planets that have an atmosphere
  vec3 limbHaze = uAtmoColor * (fresnel * 0.34 + softFresnel * 0.10 * farHazeMask) * smoothstep(-0.20, 0.42, geomNdl) * hasAtmo;
  limbHaze += sunsetTint * softFresnel * 0.52 * castShadow;

  vec3 col = ambient + (direct + iceSss) * ringTransmission(N,L) + skyReflect + linLava;
  col = mix(col, hazeTint * (0.14 + 0.86 * dayLitEnv), aerialAmount) + limbHaze;
  // Subtle anti-banding dither in linear space
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * (0.4 / 255.0);
  col = max(vec3(0.0), col + vec3(dither));

  float outAlpha = uBiome > 3.5 ? clamp(uGasDiveFade, 0.0, 1.0) : 1.0;
  if (outAlpha < 0.01) discard;
  gl_FragColor = vec4(col, outAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Close-up Tier 1 Quadtree Vertex Shader (uses exact smooth sphere normal -> ZERO patch-edge seams!)
const TERRAIN_PATCH_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform vec3 uPlanetCenterWorld;
uniform vec3 uDetailAnchorWorld;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying vec3 vDetailMeters;
varying float vCamDist;

void main() {
  vModelCol0 = vec3(1.0, 0.0, 0.0);
  vModelCol1 = vec3(0.0, 1.0, 0.0);
  vModelCol2 = vec3(0.0, 0.0, 1.0);

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vDetailMeters = worldPos.xyz - uDetailAnchorWorld;
  vec3 relPos = worldPos.xyz - uPlanetCenterWorld;
  vUnitDir = normalize(relPos);
  // Exact continuous world sphere normal guarantees 100% seamless Tier 2 -> Tier 1 & patch transitions
  vWorldNormal = vUnitDir;

  vec3 toCam = cameraPosition - worldPos.xyz;
  vCamDist = length(toCam);
  vViewDir = toCam / max(vCamDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

// Thin separated GPU 3D procedural cloud deck (crisp wisps & clear open sky revealing continents!)
const CLOUD_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

void main() {
  vUnitDir = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - worldPos.xyz);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const CLOUD_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSeedOff;
uniform float uTime;
uniform float uOpacity;
uniform float uIsMobile;
uniform float uQuality;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;

${SHARED_NOISE_GLSL}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  vec3 seedOff = uSeedOff;
  float quality = clamp(uQuality, 0.0, 1.0);
  float lowC = (uIsMobile > 0.5 || quality < 0.55) ? 1.0 : 0.0;

  vec3 p = dir * 3.2 + seedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
  vec3 warp = (lowC > 0.5
    ? vec3(
        vnoise(p * 1.2) * 2.0 - 1.0,
        vnoise(p * 1.2 + vec3(3.7, -2.1, 4.4)) * 2.0 - 1.0,
        vnoise(p * 1.2 + vec3(-4.2, 1.9, -3.1)) * 2.0 - 1.0
      )
    : vec3(
        fbm2(p * 1.2),
        fbm2(p * 1.2 + vec3(3.7, -2.1, 4.4)),
        fbm2(p * 1.2 + vec3(-4.2, 1.9, -3.1))
      )) * 0.58;

  float macro = quality < 0.38 ? fbm2(p + warp) : (lowC > 0.5 ? fbm3(p + warp) : fbm4(p + warp));
  float bandMod = 0.78 + 0.22 * cos(dir.y * 7.4);
  if ((macro * 0.54 + 0.46) * bandMod + 0.46 < 0.51) discard;

  float detail = quality < 0.42
    ? (vnoise(dir * 16.0 + warp * 2.0 + seedOff * 1.7) * 2.0 - 1.0)
    : (lowC > 0.5 ? fbm2(dir * 18.0 + warp * 2.2 + seedOff * 1.7) : fbm3(dir * 18.0 + warp * 2.2 + seedOff * 1.7));
  float wisps = quality < 0.45
    ? 0.0
    : (lowC > 0.5
      ? (vnoise(dir * 38.0 - warp * 1.8 - seedOff) * 2.0 - 1.0)
      : fbm2(dir * 38.0 - warp * 1.8 - seedOff));

  float density = (macro * 0.50 + detail * 0.32 + wisps * 0.18) * bandMod + 0.46;
  float alpha = smoothstep(0.54, 0.76, density) * uOpacity * 0.80;
  if (alpha < 0.01) discard;

  float cloudBump = 1.0;
  if (quality > 0.40) {
    float sunDens = vnoise((dir + L * 0.018) * 18.0 + warp * 2.2 + seedOff * 1.7) * 2.0 - 1.0;
    cloudBump = clamp(1.0 + (detail - sunDens) * 0.82, 0.68, 1.18);
  }

  float sunDot = dot(N, L);
  float lit = smoothstep(-0.16, 0.34, sunDot);
  float dusk = (sunDot + 0.01) * 4.6;
  float twilight = exp(-dusk * dusk);

  // Physically-inspired Cloud Subsurface Scattering (Beer-Lambert transmittance + powder + dual-lobe HG)
  float opticalDepth = smoothstep(0.52, 0.84, density);
  float thinEdge = 1.0 - opticalDepth;
  float transmittance = exp(-opticalDepth * 1.55);
  float powder = 1.0 - exp(-opticalDepth * 2.8);
  float cosTheta = clamp(dot(-V, L), -1.0, 1.0);
  float g1 = 0.66;
  float hgFwd = (1.0 - g1 * g1) / pow(max(0.08, 1.0 + g1 * g1 - 2.0 * g1 * cosTheta), 1.5);
  float g2 = 0.20;
  float hgSoft = (1.0 - g2 * g2) / pow(max(0.25, 1.0 + g2 * g2 - 2.0 * g2 * cosTheta), 1.5);
  float phase = clamp(hgFwd * 0.18 + hgSoft * 0.22, 0.0, 2.2);

  // Warm translucent SSS bleed across cloud thickness & backlit silver-lining rims
  float sssForward = (0.32 + 0.68 * transmittance) * phase * (0.28 + 0.72 * lit);
  float wrapLit = clamp((sunDot + 0.36) / 1.36, 0.0, 1.0);
  vec3 shadowTint = mix(vec3(0.045, 0.085, 0.16), vec3(0.16, 0.22, 0.30), wrapLit);
  vec3 directCloud = uSunColor * mix(0.62, 1.32, opticalDepth) * (0.58 + 0.42 * powder) * cloudBump;
  vec3 sssTint = mix(vec3(1.0, 0.88, 0.74), vec3(1.0, 0.96, 0.90), thinEdge);
  vec3 dayCloud = mix(shadowTint, directCloud, 0.42 + 0.58 * lit) + uSunColor * sssTint * sssForward * 0.62;

  vec3 nightCloud = vec3(0.0012, 0.0020, 0.0042);
  vec3 cloudBase = mix(nightCloud, dayCloud, smoothstep(-0.22, 0.28, sunDot));
  // Rich warm coral-amber twilight subsurface transmission through thin cloud edges
  cloudBase += vec3(0.95, 0.19, 0.035) * twilight * (0.22 + thinEdge * 0.42) * (0.55 + 0.45 * transmittance);

  gl_FragColor = vec4(max(vec3(0.0), cloudBase), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function biomeToIndex(biome: PlanetBiomeId): number {
  switch (biome) {
    case 'temperate-ocean':
      return 0;
    case 'rocky-arid':
      return 1;
    case 'icy-world':
      return 2;
    case 'desert-world':
      return 3;
    case 'gas-giant':
      return 4;
  }
}

function fract(x: number): number {
  return x - Math.floor(x);
}

function computeSeedOffset(seed: number): THREE.Vector3 {
  const s = (Math.abs(seed) % 9973) + 1.37;
  return new THREE.Vector3(
    fract(s * 0.1731) * 37.0,
    fract(s * 0.3197) * 37.0,
    fract(s * 0.5713) * 37.0,
  );
}

/**
 * Shared physical atmosphere density factor:
 * 0.0 on airless rocky worlds & airless moons; thin tailored halo only on worlds with an atmosphere.
 */
export function computePlanetAtmosphereFactor(params: PlanetParams): number {
  if (params.biome === 'temperate-ocean' || params.biome === 'gas-giant') return 1.0;
  if (params.biome === 'desert-world') return 0.50;
  if (params.biome === 'icy-world' && !params.isMoon && params.cloudOpacity > 0.05) return 0.34;
  return 0.0;
}

// Multi-layer diveable Gas Giant 3D cloud deck shader (cirrus tops -> cumulus mid-deck -> deep storm abyss)
const GAS_CLOUD_LAYER_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform vec3 uDetailAnchorWorld;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vDetailMeters;
varying float vCamDist;

void main() {
  vUnitDir = normalize(position);
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vDetailMeters = worldPos.xyz - uDetailAnchorWorld;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vec3 toCam = cameraPosition - worldPos.xyz;
  vCamDist = length(toCam);
  vViewDir = toCam / max(vCamDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

const GAS_CLOUD_LAYER_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSeedOff;
uniform vec3 uDetailAnchorTile;
uniform float uPaletteVariant;
uniform float uLayerIndex; // 0 = upper cirrus, 1 = mid cumulus deck, 2 = deep storm abyss
uniform float uTime;
uniform float uOpacity;
uniform float uQuality;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vDetailMeters;
varying float vCamDist;

${SHARED_NOISE_GLSL}

void main() {
  #include <logdepthbuf_fragment>
  if (uOpacity <= 0.005) discard;

  // Silky fade right around camera so punching through each cloud layer never clips hard polygons
  float nearPunchFade = smoothstep(850.0, 5800.0, vCamDist);
  if (nearPunchFade <= 0.005) discard;

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);

  float windDir = uLayerIndex < 0.5 ? 1.0 : uLayerIndex < 1.5 ? -0.85 : 0.65;
  vec3 drift = vec3(uTime * 0.0032 * windDir, 0.0, -uTime * 0.0021 * windDir);
  vec3 pBand = vec3(dir.x * 3.8, dir.y * (10.5 + uLayerIndex * 2.5), dir.z * 3.8) + uSeedOff + drift;
  float warp = fbm2(pBand);
  float bands = 0.5 + 0.5 * sin(dir.y * (12.0 + uLayerIndex * 4.0) + warp * 2.4 + uLayerIndex * 1.9);

  // Close-range billowing cloud texture in world meters so cloud decks look crisp up close!
  float billow = 0.0;
  float wNear = 1.0 - smoothstep(14000.0, 140000.0, vCamDist);
  if (wNear > 0.02) {
    vec3 mDrift = vDetailMeters + vec3(uTime * 28.0 * windDir, 0.0, -uTime * 19.0 * windDir);
    vec4 b1 = vnoiseAnchoredGrad(mDrift, uDetailAnchorTile, 1024.0, vec3(11.0 + uLayerIndex * 17.0, 7.0, 23.0));
    billow += b1.x * 0.52;
    if (vCamDist < 42000.0 && uQuality > 0.25) {
      vec4 b2 = vnoiseAnchoredGrad(mDrift * 1.0, uDetailAnchorTile, 256.0, vec3(37.0 + uLayerIndex * 13.0, 19.0, 5.0));
      billow += b2.x * 0.34 * (1.0 - smoothstep(5000.0, 42000.0, vCamDist));
    }
    billow *= wNear;
  }

  float cloudField = bands * 0.58 + (warp * 0.5 + 0.5) * 0.42 + billow * 0.36;
  // Upper cirrus has wide open rifts; mid cumulus has dramatic canyon gaps; deep storm is thick & brooding
  float loCut = uLayerIndex < 0.5 ? 0.46 : uLayerIndex < 1.5 ? 0.36 : 0.22;
  float hiCut = uLayerIndex < 0.5 ? 0.80 : uLayerIndex < 1.5 ? 0.72 : 0.62;
  float density = smoothstep(loCut, hiCut, cloudField);
  if (density <= 0.01) discard;

  // Palette-matched cloud strata colors that deepen naturally with altitude
  vec3 cTop;
  vec3 cDeep;
  if (uPaletteVariant < 0.5) {
    cTop = vec3(0.90, 0.78, 0.60);
    cDeep = vec3(0.36, 0.16, 0.08);
  } else if (uPaletteVariant < 1.5) {
    cTop = vec3(0.76, 0.88, 0.98);
    cDeep = vec3(0.06, 0.18, 0.44);
  } else if (uPaletteVariant < 2.5) {
    cTop = vec3(0.86, 0.80, 0.66);
    cDeep = vec3(0.30, 0.24, 0.18);
  } else if (uPaletteVariant < 3.5) {
    cTop = vec3(0.68, 0.88, 0.82);
    cDeep = vec3(0.05, 0.22, 0.26);
  } else if (uPaletteVariant < 4.5) {
    cTop = vec3(0.80, 0.66, 0.88);
    cDeep = vec3(0.16, 0.09, 0.30);
  } else {
    cTop = vec3(0.86, 0.46, 0.22);
    cDeep = vec3(0.18, 0.06, 0.04);
  }

  float depthT = uLayerIndex * 0.42;
  vec3 baseCol = pow(max(mix(cTop, cDeep, clamp(depthT + (1.0 - density) * 0.28, 0.0, 0.92)), vec3(0.0)), vec3(2.15));

  float sunDot = dot(N, L);
  float lit = smoothstep(-0.24, 0.34, sunDot);
  float twOff = (sunDot + 0.03) * 4.2;
  float twilight = exp(-twOff * twOff);
  float depthAtten = uLayerIndex < 0.5 ? 1.0 : uLayerIndex < 1.5 ? 0.76 : 0.46;

  // Multi-strata Cloud Subsurface Scattering (Beer-Lambert + Henyey-Greenstein backlit glow)
  float transmittance = exp(-density * (1.25 + uLayerIndex * 0.45));
  float powder = 1.0 - exp(-density * 2.4);
  float cosTheta = clamp(dot(-V, L), -1.0, 1.0);
  float g = 0.62;
  float hg = (1.0 - g * g) / pow(max(0.10, 1.0 + g * g - 2.0 * g * cosTheta), 1.5);
  float sssForward = clamp(hg * 0.22, 0.0, 1.8) * (0.35 + 0.65 * transmittance) * lit * depthAtten;
  float sssWrap = clamp((sunDot + 0.42) / 1.42, 0.0, 1.0) * (1.0 - lit * 0.45) * depthAtten;

  vec3 warmCore = mix(baseCol * 1.45, vec3(0.95, 0.72, 0.46), 0.35);
  vec3 col = baseCol * uSunColor * (0.015 + 1.55 * lit * depthAtten * (0.62 + 0.38 * powder));
  col += warmCore * uSunColor * (sssForward * 0.62 + sssWrap * 0.18 + twilight * transmittance * 0.26);

  // Subtle deep sheet-lightning flashes inside the deepest storm deck
  if (uLayerIndex > 1.5) {
    float cell = vnoise(dir * 18.0 + vec3(floor(uTime * 1.6) * 3.7, 0.0, -floor(uTime * 1.6) * 2.1));
    float pulse = pow(smoothstep(0.82, 0.98, cell), 2.5) * (0.5 + 0.5 * sin(uTime * 19.0 + dir.x * 22.0));
    col += mix(vec3(0.68, 0.52, 1.25), vec3(1.25, 0.42, 0.12), step(4.5, uPaletteVariant)) * pulse * 1.15;
  }

  // Soft rim softening at grazing sphere angles
  float grazing = smoothstep(0.02, 0.26, abs(dot(N, V)));
  float alpha = density * uOpacity * nearPunchFade * mix(0.62, 1.0, grazing);
  if (alpha < 0.008) discard;
  gl_FragColor = vec4(max(vec3(0.0), col), clamp(alpha, 0.0, 0.94));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createOrbitalPlanetMaterial(
  params: PlanetParams,
  sunColorHex = 0xfff3dd,
  isMobile = false,
): THREE.ShaderMaterial {
  const paletteVariant = Math.abs(params.seed % 6);
  return new THREE.ShaderMaterial({
    vertexShader: ORBITAL_PLANET_VERT,
    fragmentShader: ORBITAL_PLANET_FRAG,
    uniforms: {
      uDetailAnchorWorld: { value: new THREE.Vector3() },
      uDetailAnchorTile: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uAtmoColor: { value: new THREE.Color(params.atmosphereColor) },
      uSeedOff: { value: computeSeedOffset(params.seed) },
      uSeed: { value: (Math.abs(params.seed) % 9973) + 1.37 },
      uBiome: { value: biomeToIndex(params.biome) },
      uPaletteVariant: { value: paletteVariant },
      uTime: { value: 0 },
      uRadius: { value: params.radius },
      uCloudOpacity: { value: params.cloudOpacity },
      uGasDiveFade: { value: 1.0 },
      uIsMobile: { value: isMobile ? 1.0 : 0.0 },
      uHasAtmo: { value: computePlanetAtmosphereFactor(params) },
      uQuality: { value: isMobile ? 0.52 : 0.85 },
    },
    // Keep gas giants opaque until actually diving so GPU early-Z avoids full-screen alpha overdraw!
    transparent: false,
    fog: false,
  });
}

export function createTerrainPatchMaterial(
  params: PlanetParams,
  sunColorHex: number,
  planetCenterUniform: { value: THREE.Vector3 },
  isMobile = false,
): THREE.ShaderMaterial {
  const paletteVariant = Math.abs(params.seed % 6);
  return new THREE.ShaderMaterial({
    vertexShader: TERRAIN_PATCH_VERT,
    fragmentShader: ORBITAL_PLANET_FRAG,
    uniforms: {
      uPlanetCenterWorld: planetCenterUniform,
      uDetailAnchorWorld: { value: new THREE.Vector3() },
      uDetailAnchorTile: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uAtmoColor: { value: new THREE.Color(params.atmosphereColor) },
      uSeedOff: { value: computeSeedOffset(params.seed) },
      uSeed: { value: (Math.abs(params.seed) % 9973) + 1.37 },
      uBiome: { value: biomeToIndex(params.biome) },
      uPaletteVariant: { value: paletteVariant },
      uTime: { value: 0 },
      uRadius: { value: params.radius },
      uCloudOpacity: { value: params.cloudOpacity },
      uGasDiveFade: { value: 1.0 },
      uIsMobile: { value: isMobile ? 1.0 : 0.0 },
      uHasAtmo: { value: computePlanetAtmosphereFactor(params) },
      uQuality: { value: isMobile ? 0.52 : 0.85 },
    },
    fog: false,
  });
}

export function createGasCloudLayerMaterial(
  params: PlanetParams,
  layerIndex: 0 | 1 | 2,
  sunColorHex = 0xfff3dd,
): THREE.ShaderMaterial {
  const paletteVariant = Math.abs(params.seed % 6);
  return new THREE.ShaderMaterial({
    vertexShader: GAS_CLOUD_LAYER_VERT,
    fragmentShader: GAS_CLOUD_LAYER_FRAG,
    uniforms: {
      uDetailAnchorWorld: { value: new THREE.Vector3() },
      uDetailAnchorTile: { value: new THREE.Vector3() },
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uSeedOff: { value: computeSeedOffset(params.seed + layerIndex * 191) },
      uPaletteVariant: { value: paletteVariant },
      uLayerIndex: { value: layerIndex },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uQuality: { value: 0.85 },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: false,
  });
}

export function createCloudShaderMaterial(
  params: PlanetParams,
  sunColorHex = 0xfff3dd,
  isMobile = false,
): THREE.ShaderMaterial {
  const s = (Math.abs(params.seed) % 9973) + 2.71;
  const seedOff = new THREE.Vector3(
    fract(s * 0.2143) * 29.0,
    fract(s * 0.4721) * 29.0,
    fract(s * 0.6917) * 29.0,
  );
  return new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uSeedOff: { value: seedOff },
      uTime: { value: 0 },
      uOpacity: { value: params.cloudOpacity },
      uIsMobile: { value: isMobile ? 1.0 : 0.0 },
      uQuality: { value: isMobile ? 0.52 : 0.85 },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: false,
  });
}
