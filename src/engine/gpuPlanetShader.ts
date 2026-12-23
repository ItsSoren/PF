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
    p = p * 2.08 + vec3(9.7, -5.3, 6.1);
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
uniform float uGasDiveFade; // 1.0 outside gas giant -> 0.0 once deeply immersed inside volumetric gas fog
uniform float uIsMobile;
uniform float uHasAtmo; // 0.0 for airless worlds/moons, 0.42-1.0 for planets with atmospheres

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying float vCamDist;

${SHARED_NOISE_GLSL}

// Unclipped 3x3x3 analytic overlapping crater field with organic rim erosion & terraced walls:
// Returns vec4(height, gradX, gradY, gradZ) in a SINGLE pass — zero grid-cell cuts,
// zero smooth compass donuts, and true 3D sunlit inner-wall / shadowed-rim normals!
vec4 evalCraters(vec3 p, float spawnProb, float maxRad, float erodeAmp) {
  vec3 cell0 = floor(p);
  vec3 f = p - cell0;
  float hSum = 0.0;
  vec3 gSum = vec3(0.0);

  for (int dz = -1; dz <= 1; dz++) {
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec3 offset = vec3(float(dx), float(dy), float(dz));
        vec3 cell = cell0 + offset;
        float h = hash31(cell);
        if (h > spawnProb) continue;

        vec3 pt = vec3(
          hash31(cell + vec3(7.1, 1.3, 2.9)),
          hash31(cell + vec3(2.4, 9.7, 4.1)),
          hash31(cell + vec3(5.3, 3.8, 8.2))
        ) * 0.44 + 0.28;

        vec3 delta = f - (offset + pt);
        float d2 = dot(delta, delta);
        // Keep full outer skirt (1.30 * rad) strictly inside 1-cell margin for zero clipping
        float rad = maxRad * (0.42 + 0.58 * fract(h * 17.31));
        float outerR = rad * 1.34;
        if (d2 >= outerR * outerR) continue;

        float d = sqrt(max(d2, 1e-6));
        // Subtle angular rim scalloping / erosion so craters never read as perfect smooth rings
        float rimNoise = erodeAmp > 0.001
          ? (vnoise(p * 3.8 + cell * 1.7) * 2.0 - 1.0) * 0.14 * erodeAmp
            + (vnoise(p * 9.5 - cell * 2.3) * 2.0 - 1.0) * 0.07 * erodeAmp
          : 0.0;
        float r = max(0.0, d / rad + rimNoise);
        float hC = 0.0;
        float dhdr = 0.0;

        if (r < 0.86) {
          float t = r / 0.86;
          float t2 = t * t;
          // Crisp flat-ish floor rising to a slightly terraced inner wall
          float terrace = erodeAmp > 0.001 ? sin(t * 15.7) * 0.032 * smoothstep(0.45, 0.92, t) * erodeAmp : 0.0;
          float bowl = t2 * (0.90 * t2 - 1.90) + 0.84;
          float peakMask = smoothstep(0.76, 0.94, rad / maxRad);
          float peak = exp(-t2 * 18.0) * 0.22 * peakMask;
          hC = -(bowl - terrace) * 0.44 + peak;
          dhdr = -(t * (3.6 * t2 - 3.8) / 0.86) * 0.44 - peak * (36.0 * t / 0.86);
        } else if (r < 1.30) {
          // Subtle feathered ejecta rim tapering cleanly to 0 (no thick inflated donut ring)
          float u = (r - 0.86) / 0.44;
          float env = 1.0 - u;
          float env2 = env * env;
          hC = 0.11 * env2 * env;
          dhdr = -0.33 * env2 / 0.44;
        }

        float scaleW = 0.55 + 0.45 * (rad / maxRad);
        hSum += hC * scaleW;
        gSum += (delta / d) * (dhdr * scaleW / rad);
      }
    }
  }

  return vec4(clamp(hSum, -0.82, 0.42), gSum);
}

// Multi-scale progressive noise subdivision: adds crisp organic rock/soil/regolith grain as you descend!
float evalSubdivGrain(vec3 dir, vec3 seedOff, float closeMix, float nearMix, float ultraMix, float superMix) {
  float g = 0.0;
  if (closeMix > 0.02) {
    g += (vnoise(dir * 42.0 + seedOff * 1.9) * 2.0 - 1.0) * 0.15 * closeMix;
    g += (vnoise(dir * 108.0 - seedOff * 1.3) * 2.0 - 1.0) * 0.13 * closeMix;
  }
  if (nearMix > 0.02) {
    float ridgeN = 1.0 - abs(vnoise(dir * 190.0 + seedOff * 0.9) * 2.0 - 1.0);
    g += (ridgeN * 2.0 - 1.0) * 0.11 * nearMix;
  }
  if (ultraMix > 0.02) {
    g += (vnoise(dir * 380.0 + seedOff * 2.3) * 2.0 - 1.0) * 0.105 * ultraMix;
    g += (vnoise(dir * 860.0 - seedOff * 0.7) * 2.0 - 1.0) * 0.088 * ultraMix;
  }
  if (superMix > 0.02) {
    // Float32-safe ultra-fine regolith/gravel subdivision for low-altitude skimming
    g += (vnoise(dir * 1850.0 + seedOff * 1.1) * 2.0 - 1.0) * 0.075 * superMix;
    g += (vnoise(dir * 3900.0 - seedOff * 1.7) * 2.0 - 1.0) * 0.058 * superMix;
  }
  return g;
}

// Natural geological relief sampler: fast octaves on mobile so tangent finite-differences stay silky smooth
float evalFastRelief(vec3 dir, vec3 seedOff, float biome, float massifMask, float fineMix, float isMob) {
  if (isMob > 0.5) {
    float rollM = fbm2(dir * 4.8 + seedOff * 1.25);
    float midM = fbm2(dir * 13.5 + seedOff * 1.7) * (0.5 + 0.5 * massifMask);
    float fineM = fineMix > 0.10 ? (vnoise(dir * 38.0 - seedOff) * 2.0 - 1.0) * 0.24 * fineMix : 0.0;
    if (biome > 1.5 && biome < 2.5) {
      float riftM = smoothstep(0.24, 0.03, 1.0 - abs(vnoise(dir * 4.9 + seedOff * 1.3) * 2.0 - 1.0));
      return 0.5 + rollM * 0.24 * massifMask - riftM * 0.36 + fineM;
    }
    float ridgeM = 1.0 - abs(vnoise(dir * 4.9 + seedOff * 1.3) * 2.0 - 1.0);
    float softM = mix(rollM * 0.52 + 0.32, ridgeM * ridgeM * 0.76 + rollM * 0.36, 0.38) * massifMask;
    if (biome > 2.5) {
      float mesaM = smoothstep(-0.18, 0.48, rollM * 0.72 + midM * 0.28) * massifMask;
      return mesaM * 0.64 + softM * 0.44 + midM * 0.26 + fineM;
    }
    return softM * 0.74 + midM * 0.28 + fineM;
  }

  float roll = fbm3(dir * 4.8 + seedOff * 1.25);
  float ridge = ridged4(dir * 4.9 + seedOff * 1.3);
  if (biome > 1.5 && biome < 2.5) {
    float rift = smoothstep(0.24, 0.03, ridge);
    float fine = fineMix > 0.08 ? fbm2(dir * 38.0 - seedOff) * 0.16 * fineMix : 0.0;
    return 0.5 + roll * 0.24 * massifMask - rift * 0.36 + fine;
  }
  float mid = fbm2(dir * 13.5 + seedOff * 1.7) * (0.45 + 0.55 * massifMask);
  float fine = fineMix > 0.08 ? fbm2(dir * 46.0 - seedOff) * 0.22 * fineMix : 0.0;
  float softMassif = mix(roll * 0.52 + 0.32, ridge * ridge * 0.72 + roll * 0.36, 0.34) * massifMask;
  if (biome > 2.5) {
    float mesa = smoothstep(-0.18, 0.48, roll * 0.72 + mid * 0.28) * massifMask;
    return mesa * 0.62 + softMassif * 0.42 + mid * 0.28 + fine;
  }
  if (biome > 0.5) {
    return softMassif * 0.68 + mid * 0.32 + fine;
  }
  return softMassif * 0.74 + mid * 0.28 + fine;
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);
  vec3 seedOff = uSeedOff;

  // Float32-safe progressive distance cascade: orbital -> close -> near -> ultra -> low-altitude regolith
  float distRatio = vCamDist / max(uRadius, 1.0);
  float closeDetail = 1.0 - smoothstep(0.18, 3.6, distRatio);
  float nearDetail = 1.0 - smoothstep(0.06, 1.55, distRatio);
  float ultraDetail = 1.0 - smoothstep(2600.0, 62000.0, vCamDist);
  float superClose = 1.0 - smoothstep(500.0, 18000.0, vCamDist);

  vec3 albedo = vec3(0.5);
  float isOcean = 0.0;
  float bumpStrength = 0.0;
  float reliefAO = 1.0;
  float massifMask = 1.0;
  float craterSignal = 0.0;
  vec3 craterGrad = vec3(0.0);
  vec3 emissiveLava = vec3(0.0);
  float fineGrain = 0.0;
  vec3 warpedDir = dir;

  if (uBiome > 3.5) {
    // --- GAS GIANT (Jupiter / Neptune / Saturn vivid turbulent bands & storm eyes) ---
    float s1 = fbm4(vec3(dir.x * 2.4, dir.y * 6.8, dir.z * 2.4) + seedOff);
    float s2 = fbm3(vec3(dir.x * 6.2 - s1 * 1.1, dir.y * 14.5 + s1 * 0.85, dir.z * 6.2 + s1 * 1.1) + seedOff * 1.4);
    float eddy = distRatio < 6.0
      ? (vnoise(vec3(dir.x * 22.0 + s2 * 1.5, dir.y * 38.0 - s1 * 1.3, dir.z * 22.0 - s2 * 1.5) + seedOff * 2.1) * 2.0 - 1.0)
      : 0.0;

    float bandCoord = dir.y * 11.2 + s1 * 1.52 + s2 * 0.42 + eddy * 0.14;
    float b1 = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float b2 = 0.5 + 0.5 * cos(bandCoord * 2.45 + 0.7 + s2 * 0.6);
    float shear = 0.5 + 0.5 * sin(bandCoord * 5.6 - s1 * 2.4);

    if (uPaletteVariant < 0.5) {
      // 0: Jupiter Amber-Cream + Great Red Storm
      albedo = mix(vec3(0.32, 0.17, 0.10), vec3(0.84, 0.70, 0.52), b1) * mix(0.82, 1.10, b2);
      albedo = mix(albedo, vec3(0.66, 0.31, 0.17), shear * 0.28);
      albedo = mix(albedo, vec3(0.92, 0.84, 0.72), smoothstep(0.60, 0.92, eddy * 0.5 + b1 * 0.5) * 0.30);
    } else if (uPaletteVariant < 1.5) {
      // 1: Neptune Vivid Azure + white cirrus streaks
      albedo = mix(vec3(0.06, 0.18, 0.44), vec3(0.32, 0.64, 0.90), b1) * mix(0.84, 1.10, b2);
      float cirrus = smoothstep(0.62, 0.92, shear * b2 + eddy * 0.18);
      albedo = mix(albedo, vec3(0.82, 0.91, 0.98), cirrus * 0.52);
    } else if (uPaletteVariant < 2.5) {
      // 2: Saturn Champagne-Gold + slate polar hexagon
      albedo = mix(vec3(0.42, 0.36, 0.27), vec3(0.82, 0.74, 0.59), b1) * mix(0.86, 1.08, b2);
      float polar = smoothstep(0.64, 0.94, abs(dir.y));
      albedo = mix(albedo, vec3(0.24, 0.36, 0.52), polar * 0.66);
    } else if (uPaletteVariant < 3.5) {
      // 3: Emerald-Teal Methane Giant + jade cloud decks
      albedo = mix(vec3(0.06, 0.24, 0.25), vec3(0.28, 0.68, 0.62), b1) * mix(0.84, 1.09, b2);
      float mist = smoothstep(0.58, 0.90, shear * 0.7 + eddy * 0.25);
      albedo = mix(albedo, vec3(0.66, 0.90, 0.82), mist * 0.42);
      albedo = mix(albedo, vec3(0.10, 0.20, 0.38), smoothstep(0.62, 0.95, abs(dir.y)) * 0.55);
    } else if (uPaletteVariant < 4.5) {
      // 4: Amethyst-Indigo Rogue Giant + pale lilac bands
      albedo = mix(vec3(0.16, 0.10, 0.28), vec3(0.58, 0.42, 0.72), b1) * mix(0.84, 1.10, b2);
      albedo = mix(albedo, vec3(0.82, 0.68, 0.88), smoothstep(0.64, 0.94, shear * b1) * 0.34);
      albedo = mix(albedo, vec3(0.28, 0.18, 0.46), smoothstep(0.60, 0.94, abs(dir.y)) * 0.48);
    } else {
      // 5: Copper-Obsidian Hot Jupiter with faint glowing equatorial jet stream
      albedo = mix(vec3(0.13, 0.08, 0.07), vec3(0.68, 0.34, 0.18), b1) * mix(0.80, 1.12, b2);
      albedo = mix(albedo, vec3(0.86, 0.56, 0.28), shear * 0.24);
      float hotJet = smoothstep(0.76, 0.98, shear * b1) * exp(-dir.y * dir.y * 10.0);
      float nightWeight = smoothstep(0.12, -0.35, dot(N, L));
      emissiveLava = vec3(1.15, 0.38, 0.10) * hotJet * mix(0.18, 0.68, nightWeight);
    }

    float stormD = length(vec3((dir.x - 0.62) * 1.15, (dir.y + 0.22) * 2.35, (dir.z - 0.74) * 1.15));
    float stormMask = smoothstep(0.32, 0.05, stormD + s2 * 0.05);
    vec3 stormCol = (uPaletteVariant > 0.5 && uPaletteVariant < 1.5) ? vec3(0.76, 0.90, 0.98)
                  : (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) ? vec3(0.14, 0.38, 0.68)
                  : (uPaletteVariant > 3.5 && uPaletteVariant < 4.5) ? vec3(0.90, 0.72, 0.48)
                  : (uPaletteVariant > 4.5) ? vec3(0.98, 0.52, 0.18)
                  : vec3(0.82, 0.28, 0.15);
    albedo = mix(albedo, stormCol, stormMask * 0.84);
    bumpStrength = 0.0;
  } else {
    // --- SOLID WORLD (Sweeping calm basins + monumental sculpted mountain massifs, crisp close-up detail) ---
    vec3 w = dir + (uIsMobile > 0.5
      ? vec3(
          fbm2(dir * 1.55 + seedOff),
          fbm2(dir * 1.55 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm2(dir * 1.55 + seedOff + vec3(-2.8, 5.4, -1.9))
        )
      : vec3(
          fbm3(dir * 1.55 + seedOff),
          fbm3(dir * 1.55 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm3(dir * 1.55 + seedOff + vec3(-2.8, 5.4, -1.9))
        )) * 0.20;
    warpedDir = normalize(w);

    float cont = uIsMobile > 0.5 ? fbm4(w * 2.15 + seedOff) : fbm6(w * 2.15 + seedOff);
    float hills = uIsMobile > 0.5 ? fbm2(w * 6.4 + seedOff) : fbm3(w * 6.4 + seedOff);
    float ridges = ridged4(w * 5.2 + seedOff * 1.3);
    float macroTex = (uIsMobile > 0.5 ? distRatio < 8.0 : distRatio < 9.5)
      ? fbm2(dir * 12.5 + seedOff * 1.4)
      : 0.0;
    float midTex = (uIsMobile > 0.5 ? distRatio < 4.4 : distRatio < 5.2)
      ? fbm2(dir * 26.0 + seedOff * 1.9)
      : 0.0;
    // Crisp fjords, bays, islands & fine relief at orbital viewing distances on both mobile and desktop
    float coastDetail = distRatio < 5.5 ? (hills * 0.5 + macroTex * 0.38 + midTex * 0.24) : hills * 0.5;

    // Progressive multi-octave subdivision grain (active from mid-orbit down to low-altitude skimming!)
    fineGrain = evalSubdivGrain(dir, seedOff, closeDetail, nearDetail, ultraDetail, superClose);

    float lat = abs(dir.y);
    float polar = smoothstep(0.71, 0.89, lat + cont * 0.13 + hills * 0.04);

    if (uBiome < 0.5) {
      // Temperate ocean world: crisp fractal coastlines, tight reefs, detailed forests, granite peaks & snow
      float raw = cont - 0.03 + coastDetail * 0.19 + fineGrain * 0.24;
      if (raw <= 0.0) {
        isOcean = 1.0;
        massifMask = 0.0;
        float depth = clamp(-raw * 4.2, 0.0, 1.0);
        float shallow = smoothstep(0.14, 0.0, depth + midTex * 0.04) * 0.48;
        float surfNoise = 0.5 + 0.5 * vnoise(dir * 185.0 - vec3(uTime * 0.18));
        float foam = smoothstep(0.011, 0.0, depth) * mix(0.20, 0.85, surfNoise) * 0.30;
        vec3 deepCol = uPaletteVariant < 0.5 ? vec3(0.008, 0.028, 0.088)
                     : uPaletteVariant < 1.5 ? vec3(0.010, 0.052, 0.098)
                     : uPaletteVariant < 2.5 ? vec3(0.012, 0.024, 0.078)
                     : uPaletteVariant < 3.5 ? vec3(0.042, 0.016, 0.088)
                     : uPaletteVariant < 4.5 ? vec3(0.008, 0.056, 0.068)
                     : vec3(0.010, 0.030, 0.092);
        vec3 shelfCol = uPaletteVariant < 0.5 ? vec3(0.024, 0.14, 0.24)
                      : uPaletteVariant < 1.5 ? vec3(0.028, 0.20, 0.23)
                      : uPaletteVariant < 2.5 ? vec3(0.038, 0.11, 0.20)
                      : uPaletteVariant < 3.5 ? vec3(0.13, 0.09, 0.26)
                      : uPaletteVariant < 4.5 ? vec3(0.028, 0.21, 0.18)
                      : vec3(0.036, 0.15, 0.23);
        vec3 foamCol = uPaletteVariant > 2.5 && uPaletteVariant < 3.5
                     ? vec3(0.60, 0.58, 0.72)
                     : vec3(0.56, 0.72, 0.78);
        albedo = mix(deepCol, shelfCol, shallow);
        albedo = mix(albedo, foamCol, foam);
        bumpStrength = 0.28;
      } else {
        float landMask = smoothstep(0.0, 0.055, raw);
        float mtnBelt = smoothstep(0.10, 0.46, raw);
        massifMask = clamp(0.22 + mtnBelt * 0.78, 0.0, 1.0);
        float hNorm = clamp(raw * 0.95 + mtnBelt * ridges * ridges * 0.70 + hills * 0.09 + fineGrain * 0.65, 0.0, 1.0);
        float moist = clamp((1.0 - lat * 0.68) * 0.52 + macroTex * 0.48, 0.0, 1.0);

        vec3 sand = (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) ? vec3(0.38, 0.34, 0.37)
                  : (uPaletteVariant > 4.5) ? vec3(0.48, 0.40, 0.28)
                  : vec3(0.42, 0.38, 0.29);
        vec3 savanna = uPaletteVariant < 0.5 ? vec3(0.25, 0.24, 0.13)
                     : uPaletteVariant < 1.5 ? vec3(0.20, 0.26, 0.13)
                     : uPaletteVariant < 2.5 ? vec3(0.30, 0.20, 0.13)
                     : uPaletteVariant < 3.5 ? vec3(0.24, 0.16, 0.26)
                     : uPaletteVariant < 4.5 ? vec3(0.22, 0.29, 0.13)
                     : vec3(0.39, 0.29, 0.16);
        vec3 forest = uPaletteVariant < 0.5 ? vec3(0.052, 0.17, 0.082)
                    : uPaletteVariant < 1.5 ? vec3(0.042, 0.20, 0.12)
                    : uPaletteVariant < 2.5 ? vec3(0.15, 0.12, 0.082)
                    : uPaletteVariant < 3.5 ? vec3(0.085, 0.17, 0.20)
                    : uPaletteVariant < 4.5 ? vec3(0.068, 0.21, 0.11)
                    : vec3(0.19, 0.21, 0.10);
        vec3 alpineRock = (uPaletteVariant > 2.5 && uPaletteVariant < 3.5)
                        ? vec3(0.25, 0.23, 0.28)
                        : vec3(0.28, 0.27, 0.26);
        vec3 veg = mix(savanna, forest, moist);

        albedo = mix(sand, veg, smoothstep(0.002, 0.015, hNorm + midTex * 0.010) * landMask);
        albedo = mix(albedo, alpineRock, smoothstep(0.22, 0.46, hNorm + midTex * 0.08) * 0.88);
        albedo = mix(albedo, vec3(0.84, 0.87, 0.91), smoothstep(0.50, 0.72, hNorm + macroTex * 0.12 + midTex * 0.10 + lat * 0.16));
        albedo = mix(albedo, vec3(0.82, 0.86, 0.91), polar);
        albedo *= 0.94 + macroTex * 0.14 + midTex * 0.14 + fineGrain * 1.25;
        reliefAO = mix(0.80, 1.06, smoothstep(0.02, 0.54, hNorm + midTex * 0.06));
        bumpStrength = 1.55;
      }
    } else if (uBiome < 1.5) {
      // Rocky arid / cratered world: sweeping volcanic maria + sculptural highlands + 4-tier eroded 3D impact craters
      float basinMask = smoothstep(-0.14, 0.34, cont);
      massifMask = smoothstep(0.10, 0.48, cont + hills * 0.22);

      // Multi-scale crater LOD cascade: macro basins -> mid craters -> fine craters -> micro impact pits!
      float cFreq1 = 7.4;
      float erode = 0.35 + 0.65 * closeDetail;
      vec4 cr1 = evalCraters(dir * cFreq1 + seedOff, 0.26, 0.28, erode);
      cr1.yzw *= cFreq1;
      vec4 cr2 = vec4(0.0);
      if (closeDetail > 0.06) {
        float cFreq2 = 18.5;
        cr2 = evalCraters(dir * cFreq2 + seedOff * 1.7, 0.38, 0.29, erode) * closeDetail;
        cr2.x *= 0.52;
        cr2.yzw *= 0.52 * cFreq2;
      }
      vec4 cr3 = vec4(0.0);
      if (nearDetail > 0.06) {
        float cFreq3 = 48.0;
        cr3 = evalCraters(dir * cFreq3 - seedOff * 1.3, 0.44, 0.29, 0.75) * nearDetail;
        cr3.x *= 0.38;
        cr3.yzw *= 0.38 * cFreq3;
      }
      vec4 cr4 = vec4(0.0);
      if (ultraDetail > 0.06) {
        float cFreq4 = 128.0;
        cr4 = evalCraters(dir * cFreq4 + seedOff * 2.9, 0.46, 0.28, 0.55) * ultraDetail;
        cr4.x *= 0.26;
        cr4.yzw *= 0.26 * cFreq4;
      }
      vec4 cr5 = vec4(0.0);
      if (uIsMobile < 0.5 && superClose > 0.08) {
        float cFreq5 = 310.0;
        cr5 = evalCraters(dir * cFreq5 - seedOff * 2.1, 0.42, 0.27, 0.35) * superClose;
        cr5.x *= 0.16;
        cr5.yzw *= 0.16 * cFreq5;
      }

      // Fade down smooth macro basin depth slightly up close while letting fine craters & grain dominate
      float macroFade = mix(1.0, 0.52, ultraDetail);
      craterSignal = cr1.x * macroFade + cr2.x + cr3.x + cr4.x + cr5.x;
      craterGrad = cr1.yzw * macroFade + cr2.yzw + cr3.yzw + cr4.yzw + cr5.yzw;

      // Subtle rocky ejecta & scree breakup across macro crater rims/floors
      float screeBreak = closeDetail > 0.05 ? (vnoise(dir * 72.0 + seedOff) * 2.0 - 1.0) * 0.14 * closeDetail : 0.0;
      float rockNorm = clamp(0.38 + basinMask * 0.32 + massifMask * ridges * ridges * 0.36 + craterSignal * 0.22 + hills * 0.08 + fineGrain * 0.65 + screeBreak, 0.0, 1.0);
      float maria = smoothstep(0.42, 0.14, rockNorm);

      vec3 darkRock = uPaletteVariant < 0.5 ? vec3(0.17, 0.17, 0.19)
                    : uPaletteVariant < 1.5 ? vec3(0.24, 0.13, 0.09)
                    : uPaletteVariant < 2.5 ? vec3(0.16, 0.15, 0.14)
                    : uPaletteVariant < 3.5 ? vec3(0.07, 0.06, 0.065)
                    : uPaletteVariant < 4.5 ? vec3(0.19, 0.16, 0.09)
                    : vec3(0.11, 0.14, 0.20);
      vec3 lightRock = uPaletteVariant < 0.5 ? vec3(0.54, 0.51, 0.47)
                     : uPaletteVariant < 1.5 ? vec3(0.64, 0.37, 0.21)
                     : uPaletteVariant < 2.5 ? vec3(0.52, 0.46, 0.36)
                     : uPaletteVariant < 3.5 ? vec3(0.24, 0.20, 0.19)
                     : uPaletteVariant < 4.5 ? vec3(0.68, 0.56, 0.22)
                     : vec3(0.46, 0.54, 0.66);
      vec3 highlandCol = uPaletteVariant < 0.5 ? vec3(0.64, 0.63, 0.60)
                       : uPaletteVariant < 1.5 ? vec3(0.74, 0.45, 0.26)
                       : uPaletteVariant < 2.5 ? vec3(0.68, 0.59, 0.44)
                       : uPaletteVariant < 3.5 ? vec3(0.36, 0.24, 0.20)
                       : uPaletteVariant < 4.5 ? vec3(0.78, 0.66, 0.28)
                       : vec3(0.62, 0.70, 0.80);
      vec3 dustRim = uPaletteVariant < 1.5 ? vec3(0.72, 0.48, 0.31)
                   : uPaletteVariant < 3.5 ? vec3(0.66, 0.62, 0.56)
                   : uPaletteVariant < 4.5 ? vec3(0.80, 0.70, 0.34)
                   : vec3(0.66, 0.72, 0.80);

      albedo = mix(darkRock, lightRock, rockNorm);
      albedo = mix(albedo, darkRock * 0.76, maria * 0.44);
      // Warm sculpted highland massifs stand out majestically against calm dusty maria
      albedo = mix(albedo, highlandCol, massifMask * smoothstep(0.42, 0.82, ridges) * 0.54);
      // Subtle realistic rim dusting & gently shadowed bowl floor (NO harsh dark donut rings!)
      albedo = mix(albedo, dustRim, smoothstep(0.02, 0.16, craterSignal) * (0.14 + 0.08 * closeDetail));
      albedo = mix(albedo, darkRock * 0.80, smoothstep(-0.08, -0.45, craterSignal) * 0.15);
      albedo *= 0.94 + macroTex * 0.14 + midTex * 0.12 + fineGrain * 1.32;

      // 3: Volcanic obsidian world — glowing molten magma fissures nestled inside deep tectonic cracks + ember rim glow
      if (uPaletteVariant > 2.5 && uPaletteVariant < 3.5) {
        float fissureMask = smoothstep(0.24, 0.04, ridges) * smoothstep(0.62, 0.18, rockNorm);
        float emberHalo = smoothstep(0.38, 0.08, ridges) * (1.0 - fissureMask) * smoothstep(0.68, 0.22, rockNorm);
        float pulse = 0.82 + 0.18 * sin(uTime * 0.9 + macroTex * 9.0 + dir.y * 6.0);
        vec3 lavaCol = mix(vec3(0.95, 0.24, 0.04), vec3(1.65, 0.82, 0.20), smoothstep(0.14, 0.02, ridges));
        emissiveLava = (lavaCol * fissureMask + vec3(0.75, 0.16, 0.03) * emberHalo * 0.42) * pulse * (0.65 + 0.35 * (1.0 - massifMask));
      }

      reliefAO = mix(0.82, 1.06, smoothstep(0.08, 0.72, rockNorm + craterSignal * 0.26));
      bumpStrength = 1.52;
    } else if (uBiome < 2.5) {
      // Icy world: calm gleaming frost plains + dramatic tectonic canyons
      float crev = ridged4(w * 6.0 + seedOff * 1.6);
      float deepCrev = smoothstep(0.28, 0.04, crev);
      float frost = smoothstep(0.48, 0.86, ridged4(dir * 13.0 + seedOff));
      massifMask = 0.25 + deepCrev * 0.75;

      vec3 iceBase = uPaletteVariant < 0.5 ? vec3(0.70, 0.82, 0.91)
                   : uPaletteVariant < 1.5 ? vec3(0.84, 0.88, 0.92)
                   : uPaletteVariant < 2.5 ? vec3(0.68, 0.64, 0.82)
                   : uPaletteVariant < 3.5 ? vec3(0.64, 0.86, 0.82)
                   : uPaletteVariant < 4.5 ? vec3(0.84, 0.78, 0.70)
                   : vec3(0.58, 0.68, 0.80);
      vec3 fissureCol = uPaletteVariant < 0.5 ? vec3(0.11, 0.36, 0.68)
                      : uPaletteVariant < 1.5 ? vec3(0.18, 0.50, 0.68)
                      : uPaletteVariant < 2.5 ? vec3(0.24, 0.16, 0.50)
                      : uPaletteVariant < 3.5 ? vec3(0.08, 0.42, 0.46)
                      : uPaletteVariant < 4.5 ? vec3(0.42, 0.20, 0.16)
                      : vec3(0.14, 0.28, 0.54);
      vec3 frostHighlight = uPaletteVariant > 3.5 && uPaletteVariant < 4.5
                          ? vec3(0.94, 0.90, 0.84)
                          : vec3(0.90, 0.94, 0.98);
      albedo = mix(iceBase, fissureCol, deepCrev * 0.88);
      albedo = mix(albedo, frostHighlight, frost * 0.46);
      albedo *= 0.95 + macroTex * 0.12 + midTex * 0.10 + fineGrain * 0.95;
      reliefAO = mix(0.82, 1.05, 1.0 - deepCrev * 0.52);
      bumpStrength = 1.28;
    } else {
      // Desert world: rolling wind-swept basins, natural terraced mesas & subtle ridges (no sharp clay creases!)
      float basin = smoothstep(-0.34, 0.42, cont);
      massifMask = smoothstep(0.10, 0.62, cont + hills * 0.34);
      float mtn = massifMask * mix(max(0.0, hills * 0.8 + 0.35), ridges * ridges, 0.30);
      float rawH = clamp(0.18 + basin * 0.38 + mtn * 0.38 + midTex * 0.12 + max(0.0, hills) * 0.10 + fineGrain * 0.72, 0.0, 1.0);
      float strata = 0.5 + 0.5 * sin((rawH + macroTex * 0.05 + midTex * 0.03) * 28.0);
      float dunes = closeDetail > 0.06
        ? smoothstep(-0.4, 0.6, sin(dot(dir, vec3(92.0, 24.0, 62.0)) + macroTex * 3.8 + midTex * 1.4)) * (1.0 - massifMask * 0.85) * closeDetail
        : 0.0;

      vec3 dustLow = uPaletteVariant < 0.5 ? vec3(0.64, 0.30, 0.15)
                   : uPaletteVariant < 1.5 ? vec3(0.76, 0.56, 0.34)
                   : uPaletteVariant < 2.5 ? vec3(0.66, 0.24, 0.18)
                   : uPaletteVariant < 3.5 ? vec3(0.78, 0.74, 0.66)
                   : uPaletteVariant < 4.5 ? vec3(0.78, 0.54, 0.18)
                   : vec3(0.66, 0.46, 0.44);
      vec3 highland = uPaletteVariant < 0.5 ? vec3(0.78, 0.43, 0.24)
                    : uPaletteVariant < 1.5 ? vec3(0.54, 0.36, 0.20)
                    : uPaletteVariant < 2.5 ? vec3(0.46, 0.18, 0.13)
                    : uPaletteVariant < 3.5 ? vec3(0.46, 0.48, 0.50)
                    : uPaletteVariant < 4.5 ? vec3(0.48, 0.30, 0.14)
                    : vec3(0.44, 0.28, 0.30);
      vec3 darkBasalt = uPaletteVariant < 0.5 ? vec3(0.28, 0.12, 0.07)
                      : uPaletteVariant < 1.5 ? vec3(0.32, 0.21, 0.13)
                      : uPaletteVariant < 2.5 ? vec3(0.24, 0.09, 0.08)
                      : uPaletteVariant < 3.5 ? vec3(0.26, 0.28, 0.32)
                      : uPaletteVariant < 4.5 ? vec3(0.26, 0.15, 0.08)
                      : vec3(0.24, 0.15, 0.18);

      albedo = mix(dustLow, darkBasalt, smoothstep(0.30, 0.04, rawH + macroTex * 0.10) * 0.56);
      albedo = mix(albedo, highland, massifMask * smoothstep(0.24, 0.72, mtn + hills * 0.22) * 0.88);
      albedo = mix(albedo, dustLow * 1.12, dunes * 0.28);
      albedo *= mix(0.92, 1.08, strata * (0.35 + 0.65 * massifMask));
      albedo = mix(albedo, vec3(0.82, 0.74, 0.66), polar * 0.50);
      if (nearDetail > 0.08) {
        vec4 dCr = evalCraters(dir * 52.0 + seedOff * 1.3, 0.22, 0.26, 0.65) * nearDetail;
        craterSignal = dCr.x * 0.28;
        craterGrad = dCr.yzw * (0.28 * 52.0);
      }
      albedo *= 0.94 + macroTex * 0.14 + midTex * 0.12 + fineGrain * 1.28;
      reliefAO = mix(0.80, 1.06, smoothstep(0.08, 0.68, rawH));
      bumpStrength = 1.50;
    }
  }

  // Sculptural matched-warp analytic normals: calm silky plains + dramatic towering mountain ranges!
  vec3 shadeN = N;
  if (bumpStrength > 0.01 && distRatio < 9.5) {
    mat3 mRot = mat3(vModelCol0, vModelCol1, vModelCol2);
    vec3 upAxis = abs(dir.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upAxis, dir));
    vec3 B = cross(dir, T);
    vec3 worldT = normalize(mRot * T);
    vec3 worldB = normalize(mRot * B);

    if (isOcean > 0.5) {
      // Fixed-frequency dual wave layers blended by amplitude ONLY (zero variable-frequency bullseye rings!)
      vec3 driftA = vec3(uTime * 0.12, -uTime * 0.09, uTime * 0.11);
      float epsA = 0.0018;
      float w0A = vnoise(dir * 135.0 + driftA);
      float wxA = vnoise((dir + T * epsA) * 135.0 + driftA);
      float wyA = vnoise((dir + B * epsA) * 135.0 + driftA);
      vec2 waveGrad = vec2(wxA - w0A, wyA - w0A) * 0.22;
      if (ultraDetail > 0.02) {
        vec3 driftB = vec3(-uTime * 0.16, uTime * 0.11, -uTime * 0.13);
        float epsB = 0.00072;
        float w0B = vnoise(dir * 340.0 + driftB);
        float wxB = vnoise((dir + T * epsB) * 340.0 + driftB);
        float wyB = vnoise((dir + B * epsB) * 340.0 + driftB);
        waveGrad += vec2(wxB - w0B, wyB - w0B) * (0.28 * ultraDetail);
      }
      shadeN = normalize(N - worldT * waveGrad.x - worldB * waveGrad.y);
    } else if (massifMask > 0.02 || closeDetail > 0.02 || abs(craterSignal) > 0.005) {
      // Fixed clean tangent step scaled only in amplitude for zero distance-based phase ringing
      float eps = closeDetail > 0.45 ? 0.0014 : 0.0036;
      float detailMix = clamp(closeDetail * 0.85 + ultraDetail * 0.65 + superClose * 0.45, 0.0, 1.0);
      float h0 = evalFastRelief(warpedDir, seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float hx = evalFastRelief(normalize(warpedDir + T * eps), seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float hy = evalFastRelief(normalize(warpedDir + B * eps), seedOff, uBiome, massifMask, detailMix, uIsMobile);
      float slopeScale = bumpStrength * (0.64 + 0.60 * closeDetail);
      vec2 grad = vec2(hx - h0, hy - h0) * (2.75 * slopeScale);

      // High-frequency subdivided rock/soil/regolith micro-normals with adaptive ultra-close step
      if (uIsMobile > 0.5 ? closeDetail > 0.14 : closeDetail > 0.05) {
        float mEps = superClose > 0.3 ? 0.00022 : ultraDetail > 0.25 ? 0.00038 : 0.00058;
        float m0 = fineGrain;
        float mx = evalSubdivGrain(normalize(dir + T * mEps), seedOff, closeDetail, nearDetail, ultraDetail, superClose);
        float my = evalSubdivGrain(normalize(dir + B * mEps), seedOff, closeDetail, nearDetail, ultraDetail, superClose);
        float microAmp = (1.18 + 0.96 * nearDetail + 1.05 * ultraDetail + 0.85 * superClose) * (uBiome > 1.5 && uBiome < 2.5 ? 0.68 : 1.0);
        grad += vec2(mx - m0, my - m0) * microAmp;
      }

      // Add true 3D analytic crater wall/rim gradient projected onto tangent plane
      vec2 cGrad = vec2(dot(craterGrad, T), dot(craterGrad, B)) * (0.095 + 0.055 * closeDetail);
      grad = clamp(grad + cGrad, vec2(-0.68), vec2(0.68));
      shadeN = normalize(N - worldT * grad.x - worldB * grad.y);

      // Soft warm sunlit cliff darkening on steep massif flanks (zero harsh black outlines!)
      float slope = clamp(1.0 - dot(shadeN, N), 0.0, 1.0);
      float cliff = smoothstep(0.07, 0.32, slope) * massifMask;
      vec3 cliffCol = uBiome > 2.5 ? (uPaletteVariant > 2.5 && uPaletteVariant < 3.5 ? vec3(0.32, 0.34, 0.38) : vec3(0.36, 0.17, 0.10))
                    : uBiome > 1.5 ? (uPaletteVariant > 3.5 && uPaletteVariant < 4.5 ? vec3(0.38, 0.20, 0.16) : uPaletteVariant > 1.5 && uPaletteVariant < 2.5 ? vec3(0.30, 0.22, 0.48) : vec3(0.26, 0.48, 0.72))
                    : uBiome > 0.5 ? (uPaletteVariant > 0.5 && uPaletteVariant < 1.5 ? vec3(0.32, 0.17, 0.11) : uPaletteVariant > 2.5 && uPaletteVariant < 3.5 ? vec3(0.14, 0.11, 0.11) : uPaletteVariant > 3.5 && uPaletteVariant < 4.5 ? vec3(0.28, 0.23, 0.11) : vec3(0.24, 0.23, 0.25))
                    : vec3(0.28, 0.27, 0.27);
      albedo = mix(albedo, cliffCol, cliff * 0.38);
    }
  }
  albedo *= reliefAO;

  // Dominant host-star lighting with progressive smooth terminator & dark-but-readable night side
  float ndl = dot(shadeN, L);
  float geomNdl = dot(N, L);
  float dayShadow = smoothstep(-0.18, 0.24, geomNdl);
  float lambert = max(0.0, ndl);
  float wrapped = clamp((ndl + 0.22) / 1.22, 0.0, 1.0);
  float diff = mix(wrapped * wrapped * 0.85, lambert, 0.62) * dayShadow;

  float hasAtmo = clamp(uHasAtmo, 0.0, 1.0);
  float twilight = exp(-pow((geomNdl + 0.02) * 4.2, 2.0)) * hasAtmo;
  vec3 sunsetTint = mix(vec3(1.0, 0.44, 0.20), vec3(1.0, 0.64, 0.30), smoothstep(-0.12, 0.12, geomNdl)) * twilight * 0.28;

  vec3 H = normalize(L + V);
  float ndh = max(0.0, dot(shadeN, H));
  float specPow = isOcean > 0.5 ? 92.0 : (uBiome > 1.5 && uBiome < 2.5 ? 34.0 : 14.0);
  float specStrength = isOcean > 0.5 ? 0.68 : (uBiome > 1.5 && uBiome < 2.5 ? 0.26 : 0.032);
  float spec = pow(ndh, specPow) * specStrength * dayShadow * smoothstep(-0.08, 0.22, ndl);

  // Anisotropic sunlit ocean glitter micro-sparkles (strictly inside specular reflection lobe!)
  if (isOcean > 0.5 && ndh > 0.92 && dayShadow > 0.1) {
    float sparkN = vnoise(dir * 260.0 + vec3(uTime * 0.45, -uTime * 0.32, uTime * 0.28));
    float glint = pow(smoothstep(0.68, 0.96, sparkN), 2.4) * smoothstep(0.92, 0.995, ndh);
    spec += glint * 0.72 * dayShadow;
  }

  // Soft planetary cloud deck shadows projected along solar ray onto continents & oceans
  float cloudShadow = 1.0;
  if (uBiome < 3.5 && uCloudOpacity > 0.02 && distRatio < (uIsMobile > 0.5 ? 5.5 : 8.5) && dayShadow > 0.01) {
    vec3 cSeedOff = vec3(
      fract((uSeed + 1.34) * 0.2143) * 29.0,
      fract((uSeed + 1.34) * 0.4721) * 29.0,
      fract((uSeed + 1.34) * 0.6917) * 29.0
    );
    vec3 shadowDir = normalize(dir + L * 0.024);
    vec3 cp = shadowDir * 3.0 + cSeedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
    float cMacro = uIsMobile > 0.5
      ? (vnoise(cp) * 2.0 - 1.0) * 0.65 + (vnoise(cp * 2.15) * 2.0 - 1.0) * 0.35
      : fbm3(cp + vec3(vnoise(cp * 1.15) * 2.0 - 1.0) * 0.45);
    float cBand = 0.76 + 0.24 * cos(shadowDir.y * 7.6);
    float cDens = cMacro * 0.72 * cBand + 0.51;
    float cMask = smoothstep(0.47, 0.78, cDens) * clamp(uCloudOpacity, 0.0, 1.0);
    cloudShadow = 1.0 - cMask * 0.30;
  }

  // Dark but legible night side (starlight + subtle sky bounce only where atmosphere exists)
  float dayBounce = (1.0 - clamp(ndl, 0.0, 1.0)) * dayShadow * 0.11;
  vec3 nightSkyFill = mix(vec3(0.028, 0.038, 0.062), uAtmoColor * 0.08 + vec3(0.022, 0.030, 0.052), hasAtmo);
  vec3 ambient = albedo * (nightSkyFill + uSunColor * dayBounce);
  vec3 direct = (albedo * uSunColor * (diff * 1.38) + uSunColor * spec + sunsetTint * albedo) * cloudShadow;

  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.6);
  vec3 skyReflect = isOcean > 0.5 ? uAtmoColor * fresnel * (0.24 + 0.38 * dayShadow * cloudShadow) : vec3(0.0);
  // Cold cyan-diamond subsurface sheen on icy worlds
  vec3 iceSheen = (uBiome > 1.5 && uBiome < 2.5)
    ? vec3(0.42, 0.80, 1.0) * pow(1.0 - clamp(dot(shadeN, V), 0.0, 1.0), 3.0) * (0.08 + 0.26 * diff)
    : vec3(0.0);
  vec3 limbHaze = uAtmoColor * fresnel * smoothstep(-0.18, 0.45, geomNdl) * (0.34 * hasAtmo);

  vec3 col = ambient + direct + skyReflect + iceSheen + limbHaze + emissiveLava;
  col = col / (1.0 + col * 0.20);

  float outAlpha = uBiome > 3.5 ? clamp(uGasDiveFade, 0.0, 1.0) : 1.0;
  if (outAlpha < 0.01) discard;
  gl_FragColor = vec4(col, outAlpha);
}
`;

// Close-up Tier 1 Quadtree Vertex Shader (computes exact planet-relative direction + distance)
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
  vModelCol0 = modelMatrix[0].xyz;
  vModelCol1 = modelMatrix[1].xyz;
  vModelCol2 = modelMatrix[2].xyz;

  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec3 relPos = worldPos.xyz - uPlanetCenterWorld;
  vUnitDir = normalize(relPos);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  vec3 toCam = cameraPosition - worldPos.xyz;
  // Pass surface distance cleanly via length(toCam)
  vCamDist = length(toCam);
  vViewDir = toCam / max(vCamDist, 1e-4);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
  #include <logdepthbuf_vertex>
}
`;

// Infinite-resolution GPU 3D procedural cloud deck (zero CanvasTexture blur!)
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

  // Multi-octave cyclonic domain warp + cumulus banks & cirrus filaments (fast octaves on mobile)
  vec3 p = dir * 3.0 + seedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
  vec3 warp = (uIsMobile > 0.5
    ? vec3(
        vnoise(p * 1.15) * 2.0 - 1.0,
        vnoise(p * 1.15 + vec3(3.7, -2.1, 4.4)) * 2.0 - 1.0,
        vnoise(p * 1.15 + vec3(-4.2, 1.9, -3.1)) * 2.0 - 1.0
      )
    : vec3(
        fbm2(p * 1.15),
        fbm2(p * 1.15 + vec3(3.7, -2.1, 4.4)),
        fbm2(p * 1.15 + vec3(-4.2, 1.9, -3.1))
      )) * 0.56;

  float macro = uIsMobile > 0.5 ? fbm3(p + warp) : fbm4(p + warp);
  float bandMod = 0.76 + 0.24 * cos(dir.y * 7.6);
  // Early-out clear-sky pixels before evaluating expensive high-frequency cumulus/cirrus octaves
  if ((macro * 0.56 + 0.44) * bandMod + 0.51 < 0.44) discard;

  float detail = uIsMobile > 0.5 ? fbm2(dir * 16.0 + warp * 2.1 + seedOff * 1.7) : fbm3(dir * 16.0 + warp * 2.1 + seedOff * 1.7);
  // Real fine cirrus/cumulus wisps (only runs on cloudy pixels after early-out discard)
  float wisps = uIsMobile > 0.5
    ? (vnoise(dir * 34.0 - warp * 1.8 - seedOff) * 2.0 - 1.0)
    : fbm2(dir * 34.0 - warp * 1.8 - seedOff);

  float density = (macro * 0.50 + detail * 0.30 + wisps * 0.20) * bandMod + 0.51;
  float alpha = smoothstep(0.49, 0.71, density) * uOpacity;
  if (alpha < 0.01) discard;

  // Lightweight directional cloud self-shading toward the sun for crisp 3D cumulus puffs
  float sunDens = uIsMobile > 0.5
    ? (vnoise((dir + L * 0.018) * 16.0 + warp * 2.1 + seedOff * 1.7) * 2.0 - 1.0)
    : fbm2((dir + L * 0.018) * 16.0 + warp * 2.1 + seedOff * 1.7);
  float cloudBump = clamp(1.0 + (detail - sunDens) * 0.95, 0.62, 1.24);

  float sunDot = dot(N, L);
  float lit = smoothstep(-0.14, 0.36, sunDot);
  float twilight = exp(-pow((sunDot + 0.01) * 4.8, 2.0));

  // Volumetric cloud edge silver-lining forward scattering (Mie halo around backlit cloud wisps)
  float edgeMask = 1.0 - smoothstep(0.50, 0.72, density);
  float forwardScatter = pow(max(0.0, dot(-V, L)), 6.0);
  float silverLining = edgeMask * forwardScatter * (0.35 + 0.65 * lit);

  float thicknessShade = mix(0.74, 1.02, smoothstep(0.50, 0.78, density)) * cloudBump;
  vec3 nightCloud = vec3(0.022, 0.036, 0.068);
  vec3 dayCloud = uSunColor * 0.94 * thicknessShade + uSunColor * silverLining * 0.85;
  vec3 cloudBase = mix(nightCloud, dayCloud, lit);
  cloudBase += vec3(1.0, 0.48, 0.22) * twilight * (0.28 + edgeMask * 0.22);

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
  if (params.biome === 'desert-world') return 0.55;
  if (params.biome === 'icy-world' && !params.isMoon && params.cloudOpacity > 0.05) return 0.42;
  return 0.0;
}

/**
 * Pure GPU 3D procedural orbital planetary shader:
 * - Zero CPU canvas baking, zero VRAM texture bloat, instant star-system loading
 * - Infinite fractal resolution with analytic 3D normal-mapped relief & ocean sun glint
 */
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

/**
 * Close-up Tier 1 Quadtree terrain shader matching ORBITAL_PLANET_FRAG 1:1 per-pixel:
 * - 100% seamless Tier 2 -> Tier 1 transition (zero color/Terminator/continent pop!)
 * - Crisp coastlines, animated 3D ocean swells, and pebble-scale rock detail down to 10 m altitude
 */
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

/**
 * Infinite-resolution GPU 3D procedural cloud deck shader:
 * sharp at every distance (zero pixelated texture magnification).
 */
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
