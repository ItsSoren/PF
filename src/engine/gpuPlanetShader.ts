import * as THREE from 'three';
import type { PlanetBiomeId, PlanetParams } from './planetNoise';

const ORBITAL_PLANET_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying float vCamDist;

void main() {
  vUnitDir = normalize(position);
  vModelCol0 = modelMatrix[0].xyz;
  vModelCol1 = modelMatrix[1].xyz;
  vModelCol2 = modelMatrix[2].xyz;

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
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
`;

const ORBITAL_PLANET_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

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

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying float vCamDist;

${SHARED_NOISE_GLSL}

// Organic elliptical multi-scale crater field with noise-eroded rims and tangent-projected centers.
// Zero grid-cell clipping, zero latitude seams, zero identical stamped disks!
vec4 evalCraters(vec3 dir, float freq, vec3 seedOff, float spawnProb, float maxRad, float erodeAmp) {
  vec3 p = dir * freq + seedOff;
  vec3 cell0 = floor(p);
  vec3 f = p - cell0;
  float hSum = 0.0;
  vec3 gSum = vec3(0.0);

  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 offset = vec3(float(dx), float(dy), float(dz));
        vec3 cell = cell0 + offset;
        vec3 rnd = hash33(cell);
        if (rnd.x > spawnProb) continue;

        // Safe inner cell margin so even stretched eroded craters never clip a cell edge
        vec3 pt = 0.30 + hash33(cell + vec3(7.1, 13.7, 3.9)) * 0.40;
        vec3 rawDelta = f - (offset + pt);

        // Project onto local sphere tangent plane so craters wrap naturally without oblique slicing
        vec3 tang = rawDelta - dir * dot(rawDelta, dir);
        // Quick conservative cull before noise/sqrt
        if (dot(tang, tang) > (maxRad * 2.15) * (maxRad * 2.15)) continue;

        // Power-law varied sizes (lots of small craters, rare wide basins)
        float sizeT = pow(rnd.y, 1.85);
        float rad = maxRad * (0.28 + 0.72 * sizeT);

        // Per-crater random ellipse orientation & eccentricity (no global axis seam!)
        vec3 randAxis = normalize(rnd - vec3(0.5) + vec3(0.001, 0.002, 0.003));
        vec3 e1 = randAxis - dir * dot(randAxis, dir);
        float e1Len = length(e1);
        if (e1Len < 1e-4) continue;
        e1 /= e1Len;
        vec3 e2 = cross(dir, e1);

        float stretch = 0.80 + 0.42 * rnd.z;
        float u = dot(tang, e1) / stretch;
        float v = dot(tang, e2);
        float d2 = u * u + v * v;
        float maxOuter = rad * 1.62;
        if (d2 >= maxOuter * maxOuter) continue;

        float d = sqrt(max(d2, 1e-6));
        float erode = erodeAmp * (0.55 + 0.90 * fract(rnd.x * 13.7));
        float rimWarp = erode > 0.001
          ? (vnoise(p * 3.1 + cell * 1.73) * 2.0 - 1.0) * 0.16 * erode
            + (vnoise(p * 7.8 - cell * 2.17) * 2.0 - 1.0) * 0.08 * erode
          : 0.0;
        float r = max(0.0, d / rad + rimWarp);
        if (r >= 1.48) continue;

        // Smooth C1 crater profile: eroded bowl + raised rim + feathered skirt (zero sharp ring kink!)
        float bowlEnv = smoothstep(0.98, 0.0, r);
        float bowlShape = smoothstep(0.92, 0.48, r);
        float depth = mix(0.32, 0.56, 0.5 + 0.5 * sin(rnd.z * 23.1));
        float peakMask = smoothstep(0.68, 0.96, sizeT);
        float centralPeak = exp(-r * r * 14.0) * 0.18 * peakMask;

        // Analytic-like rim crest peaking cleanly around r ~ 0.95 and fading to 0 by r = 1.48
        float rimIn = smoothstep(0.62, 0.94, r);
        float rimOut = 1.0 - smoothstep(0.94, 1.48, r);
        float rim = rimIn * rimOut * (0.14 + 0.10 * (1.0 - sizeT));
        float terrace = erode > 0.001
          ? sin(r * 16.0 + rnd.y * 6.28) * 0.025 * smoothstep(0.42, 0.85, r) * (1.0 - smoothstep(0.85, 1.05, r)) * erode
          : 0.0;

        float hC = -depth * bowlShape * bowlEnv + rim + centralPeak + terrace;

        // Finite radial slope derivative aligned with continuous elliptical tangent direction
        float dr = 0.025;
        float r2 = r + dr;
        float bowlEnv2 = smoothstep(0.98, 0.0, r2);
        float bowlShape2 = smoothstep(0.92, 0.48, r2);
        float peak2 = exp(-r2 * r2 * 14.0) * 0.18 * peakMask;
        float rim2 = smoothstep(0.62, 0.94, r2) * (1.0 - smoothstep(0.94, 1.48, r2)) * (0.14 + 0.10 * (1.0 - sizeT));
        float hC2 = -depth * bowlShape2 * bowlEnv2 + rim2 + peak2;
        float dhdr = (hC2 - hC) / dr;

        // Weight smoothly down toward cell outer edge to avoid any cutoff
        float safeFade = 1.0 - smoothstep(maxOuter * 0.78, maxOuter, d);
        float scaleW = (0.48 + 0.52 * sizeT) * safeFade;
        vec3 gDir = (e1 * (u / stretch) + e2 * v) / d;
        hSum += hC * scaleW;
        gSum += gDir * (dhdr * scaleW / rad);
      }
    }
  }

  return vec4(clamp(hSum, -0.85, 0.46), gSum * freq);
}

// Smooth fractal coastline & mountain massif heightfield (consistent across orbital & close-up ranges!)
float evalContinentHeight(vec3 w, vec3 seedOff, float isMob) {
  float cont = isMob > 0.5 ? fbm4(w * 2.25 + seedOff) : fbm6(w * 2.25 + seedOff);
  float coast = fbm3(w * 7.8 + seedOff * 1.42) * 0.24;
  float fjord = (ridged3(w * 15.5 - seedOff * 0.8) * 2.0 - 1.0) * 0.095;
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

// Progressive multi-octave rock, ridge & scree detail (radius-aware so moons & giants stay sharp up close!)
float evalCloseDetailField(vec3 dir, vec3 seedOff, float closeMix, float nearMix, float ultraMix, float superMix, float radiusNorm) {
  float fBase = clamp(radiusNorm, 0.55, 2.6);
  float d = 0.0;
  if (closeMix > 0.01) {
    d += (vnoise(dir * (52.0 * fBase) + seedOff * 1.9) * 2.0 - 1.0) * 0.16 * closeMix;
    float r1 = 1.0 - abs(vnoise(dir * (118.0 * fBase) - seedOff * 1.3) * 2.0 - 1.0);
    d += (r1 * r1 * 2.0 - 1.0) * 0.14 * closeMix;
  }
  if (nearMix > 0.01) {
    float r2 = 1.0 - abs(vnoise(dir * (260.0 * fBase) + seedOff * 0.8) * 2.0 - 1.0);
    d += (r2 * 2.0 - 1.0) * 0.13 * nearMix;
  }
  if (ultraMix > 0.01) {
    d += (vnoise(dir * (580.0 * fBase) + seedOff * 2.3) * 2.0 - 1.0) * 0.11 * ultraMix;
    float r3 = 1.0 - abs(vnoise(dir * (1280.0 * fBase) - seedOff * 0.7) * 2.0 - 1.0);
    d += (r3 * r3 * 2.0 - 1.0) * 0.10 * ultraMix;
  }
  if (superMix > 0.01) {
    // High-frequency crisp gravel/regolith & fracture ridges when skimming low
    d += (vnoise(dir * (2750.0 * fBase) + seedOff * 1.1) * 2.0 - 1.0) * 0.085 * superMix;
    d += (vnoise(dir * (5600.0 * fBase) - seedOff * 1.7) * 2.0 - 1.0) * 0.065 * superMix;
  }
  return d;
}

// Fast unified geological height for seamless 3D tangent-projected normals (works from orbit to ground!)
float evalReliefHeight(vec3 dir, vec3 warpedDir, vec3 seedOff, float biome, float massifMask, float fineMix, float isMob) {
  if (biome < 0.5) {
    // Habitable continents: clear coastal scarps + alpine mountain chains
    float c = evalContinentHeight(warpedDir, seedOff, 1.0);
    float land = smoothstep(-0.02, 0.08, c);
    float mtn = ridged3(warpedDir * 9.5 + seedOff * 1.3) * smoothstep(0.08, 0.48, c);
    float mid = fbm2(dir * 24.0 + seedOff * 1.6) * 0.16 * land;
    float fine = (vnoise(dir * 62.0 - seedOff) * 2.0 - 1.0) * 0.12 * fineMix * land;
    return land * 0.14 + mtn * 0.68 + mid + fine;
  }
  if (biome > 2.5) {
    // Desert: crisp flat-topped plateaus + irregular jagged massifs
    float hD = evalDesertHeight(dir, warpedDir, seedOff);
    float fine = (vnoise(dir * 58.0 - seedOff * 1.1) * 2.0 - 1.0) * 0.08 * fineMix;
    return hD + fine;
  }
  if (biome > 1.5) {
    // Icy world: glacial plates, sharp pressure ridges & deep tectonic rifts
    float riftN = ridged3(warpedDir * 6.8 + seedOff * 1.5);
    float rift = smoothstep(0.24, 0.02, riftN);
    float plate = fbm2(warpedDir * 11.5 - seedOff * 0.7) * 0.18;
    float ridge = ridged3(dir * 18.0 + seedOff) * 0.28 * (1.0 - rift);
    float fine = (vnoise(dir * 54.0 + seedOff) * 2.0 - 1.0) * 0.09 * fineMix;
    return 0.55 + plate + ridge - rift * 0.48 + fine;
  }
  // Rocky world: sweeping volcanic basins + craggy highland ridges
  float roll = fbm3(warpedDir * 4.9 + seedOff * 1.25);
  float ridge = isMob > 0.5 ? ridged3(warpedDir * 7.8 + seedOff * 1.3) : ridged4(warpedDir * 7.8 + seedOff * 1.3);
  float mid = fbm2(dir * 22.0 + seedOff * 1.7) * 0.20 * (0.4 + 0.6 * massifMask);
  float fine = (vnoise(dir * 60.0 - seedOff) * 2.0 - 1.0) * 0.11 * fineMix;
  return roll * 0.34 * massifMask + ridge * ridge * 0.56 * massifMask + mid + fine;
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  vec3 seedOff = uSeedOff;

  // Radius normalization keeps rocky detail sharp on both small moons and huge planets
  float radiusNorm = clamp(uRadius / 950000.0, 0.65, 2.2);
  float distRatio = vCamDist / max(uRadius, 1.0);
  // Wide smooth orbital->ground cascade (zero discrete threshold jumps!)
  float orbitalRelief = 1.0 - smoothstep(14.0, 56.0, distRatio);
  float midDetail = 1.0 - smoothstep(3.5, 22.0, distRatio);
  float closeDetail = 1.0 - smoothstep(0.16, 4.8, distRatio);
  float nearDetail = 1.0 - smoothstep(0.05, 1.9, distRatio);
  float ultraDetail = 1.0 - smoothstep(2200.0, 82000.0, vCamDist);
  float superClose = 1.0 - smoothstep(350.0, 24000.0, vCamDist);

  vec3 albedo = vec3(0.5);
  float isOcean = 0.0;
  float bumpStrength = 0.0;
  float reliefAO = 1.0;
  float massifMask = 1.0;
  float craterSignal = 0.0;
  vec3 craterGrad = vec3(0.0);
  vec3 rockGrad = vec3(0.0);
  float rockMask = 0.0;
  vec3 emissiveLava = vec3(0.0);
  float fineGrain = 0.0;
  float desertHeight = 0.0;
  vec3 warpedDir = dir;

  if (uBiome > 3.5) {
    // --- GAS GIANT (crisp turbulent jet streams, eddies & distinct storm eyes) ---
    float s1 = fbm4(vec3(dir.x * 2.4, dir.y * 6.8, dir.z * 2.4) + seedOff);
    float s2 = fbm3(vec3(dir.x * 6.2 - s1 * 1.1, dir.y * 14.5 + s1 * 0.85, dir.z * 6.2 + s1 * 1.1) + seedOff * 1.4);
    float eddy = distRatio < 8.0
      ? (vnoise(vec3(dir.x * 22.0 + s2 * 1.5, dir.y * 38.0 - s1 * 1.3, dir.z * 22.0 - s2 * 1.5) + seedOff * 2.1) * 2.0 - 1.0)
      : 0.0;

    float bandCoord = dir.y * 11.4 + s1 * 1.48 + s2 * 0.42 + eddy * 0.14;
    float b1 = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float b2 = 0.5 + 0.5 * cos(bandCoord * 2.45 + 0.7 + s2 * 0.6);
    float shear = 0.5 + 0.5 * sin(bandCoord * 5.6 - s1 * 2.4);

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

    float stormD = length(vec3((dir.x - 0.62) * 1.15, (dir.y + 0.22) * 2.35, (dir.z - 0.74) * 1.15));
    float stormMask = smoothstep(0.32, 0.05, stormD + s2 * 0.05);
    vec3 stormCol = (uPaletteVariant > 0.5 && uPaletteVariant < 1.5) ? vec3(0.74, 0.88, 0.96)
                  : (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) ? vec3(0.12, 0.34, 0.62)
                  : (uPaletteVariant > 3.5 && uPaletteVariant < 4.5) ? vec3(0.86, 0.68, 0.44)
                  : (uPaletteVariant > 4.5) ? vec3(0.96, 0.48, 0.16)
                  : vec3(0.76, 0.24, 0.12);
    albedo = mix(albedo, stormCol, stormMask * 0.82);
    bumpStrength = 0.0;
  } else {
    // --- SOLID WORLD (legible continents & relief from far orbit, sharp craters/ridges/rocks up close!) ---
    vec3 warpVec = uIsMobile > 0.5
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

    float cont = evalContinentHeight(warpedDir, seedOff, uIsMobile);
    float hills = fbm3(warpedDir * 9.5 + seedOff * 1.3);
    float ridges = uIsMobile > 0.5 ? ridged3(warpedDir * 6.8 + seedOff * 1.3) : ridged4(warpedDir * 6.8 + seedOff * 1.3);
    // Mid-frequency geographic breakup stays active much further so far planets never read as smooth blurry blobs
    float macroTex = fbm2(dir * 15.0 + seedOff * 1.4);
    float midTex = midDetail > 0.01 ? fbm2(dir * 32.0 + seedOff * 1.9) * midDetail : 0.0;

    // Radius-aware progressive micro-detail (sharp rocks, gravel & fracture ridges down to ground level!)
    fineGrain = evalCloseDetailField(dir, seedOff, closeDetail, nearDetail, ultraDetail, superClose, radiusNorm);

    // Subtle procedural boulders/rocks fading in smoothly as you descend toward any solid land
    float rPresence = smoothstep(0.05, 0.85, ultraDetail) * (1.0 - isOcean);
    float lat = abs(dir.y);
    float polar = smoothstep(0.73, 0.90, lat + cont * 0.14 + hills * 0.05);

    if (uBiome < 0.5) {
      // --- HABITABLE PLANET: midnight-blue oceans, jagged dark green & brown continents, snowy peaks ---
      float raw = cont - 0.02 + macroTex * 0.08 + midTex * 0.07 + fineGrain * 0.18;
      if (raw <= 0.0) {
        isOcean = 1.0;
        massifMask = 0.0;
        float depth = clamp(-raw * 5.2, 0.0, 1.0);
        float shallow = smoothstep(0.18, 0.0, depth + midTex * 0.05) * 0.52;
        float foam = smoothstep(0.014, 0.0, depth) * mix(0.22, 0.78, 0.5 + 0.5 * vnoise(dir * 190.0 - vec3(uTime * 0.16))) * 0.28;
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
        albedo = mix(deepCol, shelfCol, shallow);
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

        if (rPresence > 0.03 && hNorm > 0.18) {
          float rf = 110.0 * radiusNorm * (1.0 + superClose * 4.0);
          vec4 rk = evalRocks(dir * rf + seedOff);
          rockMask = rPresence * smoothstep(0.18, 0.48, hNorm);
          albedo *= 0.88 + rk.x * 0.24 * rockMask;
          rockGrad = rk.yzw * rockMask * 0.34;
        }
        albedo *= 0.92 + macroTex * 0.16 + midTex * 0.14 + fineGrain * 1.15;
        reliefAO = mix(0.76, 1.08, smoothstep(0.02, 0.56, hNorm + midTex * 0.08));
        bumpStrength = 1.72;
      }
    } else if (uBiome < 1.5) {
      // --- ROCKY / CRATERED WORLD: varied elliptical eroded craters, ridges & close-up rocks ---
      float basinMask = smoothstep(-0.18, 0.34, cont);
      massifMask = smoothstep(0.06, 0.48, cont + hills * 0.26);

      // Multi-tier organic crater cascade (each tier uses varied sizes, ellipses & eroded rims!)
      float erode = 0.55 + 0.45 * closeDetail;
      float cF1 = 5.8;
      vec4 cr1 = evalCraters(dir, cF1, seedOff, 0.30, 0.24, erode);
      vec4 cr2 = vec4(0.0);
      if (midDetail > 0.04) {
        cr2 = evalCraters(dir, 14.5, seedOff * 1.73 + vec3(4.1, -2.3, 6.7), 0.36, 0.24, erode) * midDetail;
        cr2 *= vec4(0.56, 0.56, 0.56, 0.56);
      }
      vec4 cr3 = vec4(0.0);
      if (closeDetail > 0.04) {
        cr3 = evalCraters(dir, 36.0 * radiusNorm, -seedOff * 1.31 + vec3(9.2, 1.7, -3.5), 0.40, 0.23, 0.85) * closeDetail;
        cr3 *= vec4(0.42, 0.42, 0.42, 0.42);
      }
      vec4 cr4 = vec4(0.0);
      if (nearDetail > 0.04) {
        cr4 = evalCraters(dir, 96.0 * radiusNorm, seedOff * 2.57 + vec3(-5.1, 8.2, 2.9), 0.42, 0.22, 0.72) * nearDetail;
        cr4 *= vec4(0.30, 0.30, 0.30, 0.30);
      }
      vec4 cr5 = vec4(0.0);
      if (uIsMobile < 0.5 && ultraDetail > 0.04) {
        cr5 = evalCraters(dir, 240.0 * radiusNorm, -seedOff * 2.13, 0.40, 0.21, 0.58) * ultraDetail;
        cr5 *= vec4(0.20, 0.20, 0.20, 0.20);
      }

      float macroFade = mix(1.0, 0.58, ultraDetail);
      craterSignal = cr1.x * macroFade + cr2.x + cr3.x + cr4.x + cr5.x;
      craterGrad = cr1.yzw * macroFade + cr2.yzw + cr3.yzw + cr4.yzw + cr5.yzw;

      if (rPresence > 0.03) {
        float rf = (130.0 + 340.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf + seedOff * 1.3);
        rockMask = rPresence;
        rockGrad = rk.yzw * rockMask * (0.28 + 0.22 * superClose);
        fineGrain += (rk.x - 0.5) * 0.22 * rockMask;
      }

      float rockNorm = clamp(0.36 + basinMask * 0.34 + massifMask * ridges * ridges * 0.38 + craterSignal * 0.26 + hills * 0.10 + fineGrain * 0.62, 0.0, 1.0);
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
      albedo = mix(albedo, darkRock * 0.74, maria * 0.48);
      albedo = mix(albedo, highlandCol, massifMask * smoothstep(0.38, 0.80, ridges) * 0.58);
      // Subtle ejecta brightening on rims + darker basin floors
      albedo = mix(albedo, highlandCol * 0.96, smoothstep(0.03, 0.18, craterSignal) * 0.18);
      albedo = mix(albedo, darkRock * 0.74, smoothstep(-0.08, -0.45, craterSignal) * 0.20);
      albedo *= 0.92 + macroTex * 0.16 + midTex * 0.14 + fineGrain * 1.25;

      if (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) {
        float fissureMask = smoothstep(0.24, 0.04, ridges) * smoothstep(0.62, 0.18, rockNorm);
        float emberHalo = smoothstep(0.38, 0.08, ridges) * (1.0 - fissureMask) * smoothstep(0.68, 0.22, rockNorm);
        float pulse = 0.82 + 0.18 * sin(uTime * 0.9 + macroTex * 9.0 + dir.y * 6.0);
        vec3 lavaCol = mix(vec3(0.95, 0.24, 0.04), vec3(1.65, 0.82, 0.20), smoothstep(0.14, 0.02, ridges));
        emissiveLava = (lavaCol * fissureMask + vec3(0.75, 0.16, 0.03) * emberHalo * 0.42) * pulse;
      }

      reliefAO = mix(0.74, 1.08, smoothstep(0.06, 0.76, rockNorm + craterSignal * 0.30));
      bumpStrength = 1.65;
    } else if (uBiome < 2.5) {
      // --- ICY WORLD: crisp contrast, deep glacial sapphire fractures, slate-blue ice plains (never washed out!) ---
      float crevMain = ridged3(warpedDir * 6.8 + seedOff * 1.5);
      float deepCrev = smoothstep(0.28, 0.03, crevMain);
      float subCrev = smoothstep(0.20, 0.02, ridged3(dir * 18.0 - seedOff * 1.2));
      float ridgesIce = smoothstep(0.52, 0.88, ridged3(dir * 14.5 + seedOff * 0.9));
      float darkExposure = smoothstep(0.54, 0.78, fbm3(warpedDir * 4.4 - seedOff * 1.3));
      massifMask = clamp(0.32 + deepCrev * 0.68 + ridgesIce * 0.42, 0.0, 1.0);

      // Restrained cool mid-tone glacial albedos so sunlit faces retain full relief contrast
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
      albedo = mix(albedo, iceShadow, clamp(deepCrev * 0.90 + subCrev * 0.42, 0.0, 1.0));
      albedo = mix(albedo, frostCrest, ridgesIce * 0.52);

      // Scattered sharp cryo-impact craters up close
      if (midDetail > 0.05) {
        vec4 iCr = evalCraters(dir, 18.0 * radiusNorm, seedOff * 1.9, 0.24, 0.22, 0.75) * midDetail;
        craterSignal = iCr.x * 0.42;
        craterGrad = iCr.yzw * 0.42;
      }
      if (rPresence > 0.03) {
        float rf = (140.0 + 300.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf - seedOff);
        rockMask = rPresence * 0.75;
        rockGrad = rk.yzw * rockMask * 0.24;
      }

      albedo *= 0.92 + macroTex * 0.16 + midTex * 0.12 + fineGrain * 0.90;
      reliefAO = mix(0.72, 1.06, 1.0 - deepCrev * 0.55 - subCrev * 0.24);
      bumpStrength = 1.48;
    } else {
      // --- DESERT WORLD: rich red-brown ochre, terraced plateaus & irregular mountain massifs ---
      desertHeight = evalDesertHeight(dir, warpedDir, seedOff);
      massifMask = smoothstep(0.24, 0.62, desertHeight);
      float strata = 0.5 + 0.5 * sin((desertHeight + macroTex * 0.04) * 34.0);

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
      albedo *= mix(0.90, 1.10, strata * (0.35 + 0.65 * massifMask));
      albedo = mix(albedo, vec3(0.70, 0.60, 0.54), polar * 0.36);

      // Subtle dunes on flat basins & eroded craters/boulders close up
      if (closeDetail > 0.04) {
        float duneWave = sin(dot(dir, vec3(88.0, 19.0, 61.0)) + macroTex * 4.2 + midTex * 1.6);
        albedo *= 1.0 + duneWave * 0.06 * (1.0 - massifMask) * closeDetail;
      }
      if (nearDetail > 0.05) {
        vec4 dCr = evalCraters(dir, 46.0 * radiusNorm, seedOff * 1.37, 0.26, 0.22, 0.75) * nearDetail;
        craterSignal = dCr.x * 0.34;
        craterGrad = dCr.yzw * 0.34;
      }
      if (rPresence > 0.03) {
        float rf = (120.0 + 320.0 * superClose) * radiusNorm;
        vec4 rk = evalRocks(dir * rf + seedOff * 2.1);
        rockMask = rPresence;
        rockGrad = rk.yzw * rockMask * 0.30;
        fineGrain += (rk.x - 0.5) * 0.18 * rockMask;
      }

      albedo *= 0.92 + macroTex * 0.16 + midTex * 0.14 + fineGrain * 1.18;
      reliefAO = mix(0.70, 1.08, smoothstep(0.10, 0.74, desertHeight));
      bumpStrength = 1.80;
    }
  }

  // --- SEAMLESS 3D TANGENT-PROJECTED NORMALS (zero latitude flip line at |y|=0.92, zero eps jump!) ---
  vec3 shadeN = N;
  float castShadow = 1.0;
  if (bumpStrength > 0.01 && orbitalRelief > 0.01) {
    mat3 mRot = mat3(vModelCol0, vModelCol1, vModelCol2);

    if (isOcean > 0.5) {
      vec3 drift = vec3(uTime * 0.11, -uTime * 0.08, uTime * 0.09);
      float epsW = mix(0.0024, 0.00065, ultraDetail);
      float wFreq = 140.0 * radiusNorm;
      float w0 = vnoise(dir * wFreq + drift);
      vec3 g3 = vec3(
        vnoise(normalize(dir + vec3(epsW, 0.0, 0.0)) * wFreq + drift) - w0,
        vnoise(normalize(dir + vec3(0.0, epsW, 0.0)) * wFreq + drift) - w0,
        vnoise(normalize(dir + vec3(0.0, 0.0, epsW)) * wFreq + drift) - w0
      ) / epsW;
      g3 = mRot * g3;
      g3 -= N * dot(g3, N);
      shadeN = normalize(N - g3 * (0.0018 + 0.0016 * ultraDetail));
    } else {
      // Smooth continuous finite-difference step (NEVER a discrete jump!)
      float eps = mix(0.0065, 0.0011, clamp(closeDetail * 0.7 + ultraDetail * 0.3, 0.0, 1.0));
      float detailMix = clamp(closeDetail * 0.75 + ultraDetail * 0.65 + superClose * 0.50, 0.0, 1.0);
      float h0 = evalReliefHeight(dir, warpedDir, seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float hx = evalReliefHeight(normalize(dir + vec3(eps, 0.0, 0.0)), normalize(warpedDir + vec3(eps, 0.0, 0.0)), seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float hy = evalReliefHeight(normalize(dir + vec3(0.0, eps, 0.0)), normalize(warpedDir + vec3(0.0, eps, 0.0)), seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float hz = evalReliefHeight(normalize(dir + vec3(0.0, 0.0, eps)), normalize(warpedDir + vec3(0.0, 0.0, eps)), seedOff, uBiome, massifMask, detailMix, uIsMobile);

      vec3 g3 = vec3(hx - h0, hy - h0, hz - h0) / eps;
      float slopeScale = (0.0085 + 0.014 * midDetail + 0.012 * closeDetail) * bumpStrength * orbitalRelief;
      vec3 tanGrad = mRot * (g3 * slopeScale);

      // Subdivided close-up micro-rock & regolith normals with smooth step
      if (closeDetail > 0.05) {
        float mEps = mix(0.00085, 0.00018, clamp(ultraDetail * 0.5 + superClose * 0.5, 0.0, 1.0));
        float m0 = evalCloseDetailField(dir, seedOff, closeDetail, nearDetail, ultraDetail, superClose, radiusNorm);
        vec3 mg = vec3(
          evalCloseDetailField(normalize(dir + vec3(mEps, 0.0, 0.0)), seedOff, closeDetail, nearDetail, ultraDetail, superClose, radiusNorm) - m0,
          evalCloseDetailField(normalize(dir + vec3(0.0, mEps, 0.0)), seedOff, closeDetail, nearDetail, ultraDetail, superClose, radiusNorm) - m0,
          evalCloseDetailField(normalize(dir + vec3(0.0, 0.0, mEps)), seedOff, closeDetail, nearDetail, ultraDetail, superClose, radiusNorm) - m0
        ) / mEps;
        tanGrad += mRot * (mg * (0.00095 + 0.00055 * superClose));
      }

      // Add organic 3D crater gradients + boulder gradients
      tanGrad += mRot * (craterGrad * (0.095 + 0.065 * closeDetail) + rockGrad * 0.35);

      // Project strictly onto tangent plane & softly clamp magnitude
      tanGrad -= N * dot(tanGrad, N);
      float gLen = length(tanGrad);
      if (gLen > 0.85) tanGrad *= 0.85 / gLen;
      shadeN = normalize(N - tanGrad);

      // Real directional star-aligned cast shadows for desert plateaus & irregular massifs
      if (uBiome > 2.5 && dot(N, L) > 0.02) {
        vec3 lTang = normalize(L - N * dot(L, N) + vec3(1e-5));
        float s1 = evalDesertHeight(normalize(dir + lTang * 0.018), normalize(warpedDir + lTang * 0.018), seedOff);
        float s2 = evalDesertHeight(normalize(dir + lTang * 0.044), normalize(warpedDir + lTang * 0.044), seedOff);
        float occ = max(0.0, (s1 - desertHeight) - 0.025) * 4.2 + max(0.0, (s2 - desertHeight) - 0.055) * 2.8;
        castShadow = clamp(1.0 - occ * mix(0.85, 0.45, smoothstep(0.08, 0.65, dot(N, L))), 0.16, 1.0);
      }

      // Exposed rock shading on steep mountain/plateau scarps
      float slope = clamp(1.0 - dot(shadeN, N), 0.0, 1.0);
      float cliff = smoothstep(0.08, 0.36, slope) * massifMask;
      vec3 cliffCol = uBiome > 2.5 ? vec3(0.28, 0.11, 0.07)
                    : uBiome > 1.5 ? vec3(0.14, 0.24, 0.38)
                    : uBiome > 0.5 ? vec3(0.20, 0.18, 0.18)
                    : vec3(0.22, 0.20, 0.19);
      albedo = mix(albedo, cliffCol, cliff * 0.40);
    }
  }
  albedo *= reliefAO;

  // --- SINGLE HOST STAR LIGHTING: very dark night side, smooth day-night terminator ---
  float ndl = dot(shadeN, L);
  float geomNdl = dot(N, L);
  float dayShadow = smoothstep(-0.16, 0.28, geomNdl);
  float lambert = max(0.0, ndl);
  float wrapped = clamp((ndl + 0.18) / 1.18, 0.0, 1.0);
  float diff = mix(wrapped * wrapped * 0.85, lambert, 0.68) * dayShadow * castShadow;

  float hasAtmo = clamp(uHasAtmo, 0.0, 1.0);
  float twilight = exp(-pow((geomNdl + 0.01) * 4.6, 2.0)) * hasAtmo;
  vec3 sunsetTint = mix(vec3(1.0, 0.42, 0.18), vec3(1.0, 0.62, 0.28), smoothstep(-0.12, 0.12, geomNdl)) * twilight * 0.24;

  vec3 H = normalize(L + V);
  float ndh = max(0.0, dot(shadeN, H));
  float specPow = isOcean > 0.5 ? 96.0 : (uBiome > 1.5 && uBiome < 2.5 ? 42.0 : 16.0);
  float specStrength = isOcean > 0.5 ? 0.66 : (uBiome > 1.5 && uBiome < 2.5 ? 0.18 : 0.03);
  float spec = pow(ndh, specPow) * specStrength * dayShadow * castShadow * smoothstep(-0.06, 0.24, ndl);

  if (isOcean > 0.5 && ndh > 0.92 && dayShadow > 0.1) {
    float sparkN = vnoise(dir * 260.0 + vec3(uTime * 0.40, -uTime * 0.30, uTime * 0.24));
    spec += pow(smoothstep(0.68, 0.96, sparkN), 2.4) * smoothstep(0.92, 0.995, ndh) * 0.62 * dayShadow;
  }

  // Distinct cloud shadows on continents/oceans so thin clouds visibly float above ground
  float cloudShadow = 1.0;
  if (uBiome < 3.5 && uCloudOpacity > 0.02 && distRatio < 10.0 && dayShadow > 0.01) {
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
    cloudShadow = 1.0 - cMask * 0.34;
  }

  // Very dark night side (only faintest starlight & delicate atmospheric scattering)
  float dayBounce = (1.0 - clamp(ndl, 0.0, 1.0)) * dayShadow * 0.06;
  vec3 nightFill = mix(vec3(0.007, 0.009, 0.016), uAtmoColor * 0.018 + vec3(0.007, 0.010, 0.018), hasAtmo);
  vec3 ambient = albedo * (nightFill + uSunColor * dayBounce);
  vec3 direct = (albedo * uSunColor * (diff * 1.34) + uSunColor * spec + sunsetTint * albedo) * cloudShadow;

  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.6);
  float softFresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 2.4);
  vec3 skyReflect = isOcean > 0.5 ? uAtmoColor * fresnel * (0.14 + 0.34 * dayShadow * cloudShadow) : vec3(0.0);
  // Subtle glacial rim sheen (restrained so icy worlds NEVER wash out!)
  vec3 iceSheen = (uBiome > 1.5 && uBiome < 2.5)
    ? vec3(0.32, 0.62, 0.90) * pow(1.0 - clamp(dot(shadeN, V), 0.0, 1.0), 4.0) * (0.04 + 0.14 * diff)
    : vec3(0.0);

  // Crisp close-up ground + smooth aerial perspective / atmospheric haze at distance (never blurry!)
  float farHazeMask = smoothstep(0.65, 5.2, distRatio);
  float grazingHaze = smoothstep(0.0, 0.85, 1.0 - clamp(dot(N, V), 0.0, 1.0));
  float dayLitEnv = smoothstep(-0.18, 0.42, geomNdl);
  vec3 hazeTint = mix(uAtmoColor * 0.72 + vec3(0.08, 0.10, 0.14), uAtmoColor * 1.15 + sunsetTint * 0.45, dayLitEnv);
  float aerialAmount = hasAtmo * clamp(grazingHaze * (0.24 + 0.28 * farHazeMask) + farHazeMask * 0.14, 0.0, 0.54) * dayLitEnv;

  // Atmospheric horizon veil strictly on planets that have an atmosphere
  vec3 limbHaze = uAtmoColor * (fresnel * 0.42 + softFresnel * 0.14 * farHazeMask) * smoothstep(-0.20, 0.42, geomNdl) * hasAtmo;

  vec3 col = ambient + direct + skyReflect + iceSheen + emissiveLava;
  col = mix(col, hazeTint * (0.22 + 0.88 * dayLitEnv), aerialAmount) + limbHaze;
  // Subtle anti-banding dither (eliminates 8-bit steps in smooth terminator & atmosphere gradients)
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * (0.6 / 255.0);
  col = max(vec3(0.0), col / (1.0 + col * 0.18) + vec3(dither));

  float outAlpha = uBiome > 3.5 ? clamp(uGasDiveFade, 0.0, 1.0) : 1.0;
  if (outAlpha < 0.01) discard;
  gl_FragColor = vec4(col, outAlpha);
}
`;

// Close-up Tier 1 Quadtree Vertex Shader (uses exact smooth sphere normal -> ZERO patch-edge seams!)
const TERRAIN_PATCH_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

uniform vec3 uPlanetCenterWorld;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying float vCamDist;

void main() {
  vModelCol0 = vec3(1.0, 0.0, 0.0);
  vModelCol1 = vec3(0.0, 1.0, 0.0);
  vModelCol2 = vec3(0.0, 0.0, 1.0);

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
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

  vec3 p = dir * 3.2 + seedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
  vec3 warp = (uIsMobile > 0.5
    ? vec3(
        vnoise(p * 1.2) * 2.0 - 1.0,
        vnoise(p * 1.2 + vec3(3.7, -2.1, 4.4)) * 2.0 - 1.0,
        vnoise(p * 1.2 + vec3(-4.2, 1.9, -3.1)) * 2.0 - 1.0
      )
    : vec3(
        fbm2(p * 1.2),
        fbm2(p * 1.2 + vec3(3.7, -2.1, 4.4)),
        fbm2(p * 1.2 + vec3(-4.2, 1.9, -3.1))
      )) * 0.62;

  float macro = uIsMobile > 0.5 ? fbm3(p + warp) : fbm4(p + warp);
  float bandMod = 0.78 + 0.22 * cos(dir.y * 7.4);
  if ((macro * 0.54 + 0.46) * bandMod + 0.46 < 0.50) discard;

  float detail = uIsMobile > 0.5 ? fbm2(dir * 18.0 + warp * 2.2 + seedOff * 1.7) : fbm3(dir * 18.0 + warp * 2.2 + seedOff * 1.7);
  float wisps = uIsMobile > 0.5
    ? (vnoise(dir * 42.0 - warp * 2.0 - seedOff) * 2.0 - 1.0)
    : fbm2(dir * 42.0 - warp * 2.0 - seedOff);

  // Higher cutoff keeps thin crisp cirrus/trade-wind ribbons separated from ocean & continents below
  float density = (macro * 0.48 + detail * 0.30 + wisps * 0.22) * bandMod + 0.46;
  float alpha = smoothstep(0.54, 0.76, density) * uOpacity * 0.82;
  if (alpha < 0.01) discard;

  float sunDens = vnoise((dir + L * 0.018) * 18.0 + warp * 2.2 + seedOff * 1.7) * 2.0 - 1.0;
  float cloudBump = clamp(1.0 + (detail - sunDens) * 0.90, 0.65, 1.20);

  float sunDot = dot(N, L);
  float lit = smoothstep(-0.14, 0.32, sunDot);
  float twilight = exp(-pow((sunDot + 0.01) * 4.8, 2.0));

  float edgeMask = 1.0 - smoothstep(0.56, 0.76, density);
  float silverLining = edgeMask * pow(max(0.0, dot(-V, L)), 6.0) * (0.35 + 0.65 * lit);

  vec3 nightCloud = vec3(0.008, 0.012, 0.022);
  vec3 dayCloud = uSunColor * 0.92 * mix(0.76, 1.0, smoothstep(0.54, 0.78, density)) * cloudBump + uSunColor * silverLining * 0.75;
  vec3 cloudBase = mix(nightCloud, dayCloud, lit);
  cloudBase += vec3(1.0, 0.44, 0.18) * twilight * (0.24 + edgeMask * 0.18);

  gl_FragColor = vec4(cloudBase, alpha);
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
    },
    transparent: params.biome === 'gas-giant',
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
    },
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
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: false,
  });
}
