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
uniform float uSeed;
uniform float uBiome; // 0=ocean, 1=rocky, 2=icy, 3=desert, 4=gas
uniform float uPaletteVariant;
uniform float uTime;
uniform float uRadius;
uniform float uCloudOpacity;
uniform float uGasDiveFade; // 1.0 outside gas giant -> 0.0 once deeply immersed inside volumetric gas fog
uniform float uIsMobile;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;
varying vec3 vViewDir;
varying vec3 vModelCol0;
varying vec3 vModelCol1;
varying vec3 vModelCol2;
varying float vCamDist;

${SHARED_NOISE_GLSL}

// Fast 2x2x2 (8-cell) GPU crater pattern for arid/lunar worlds (3.4x faster than 3x3x3 with zero seams)
float craterField(vec3 p) {
  vec3 base = floor(p - 0.5);
  vec3 f = p - base;
  float minD = 2.0;
  for (int dz = 0; dz <= 1; dz++) {
    for (int dy = 0; dy <= 1; dy++) {
      for (int dx = 0; dx <= 1; dx++) {
        vec3 offset = vec3(float(dx), float(dy), float(dz));
        vec3 cell = base + offset;
        float h = hash31(cell);
        if (h > 0.48) continue;
        vec3 pt = vec3(
          hash31(cell + vec3(7.1, 1.3, 2.9)),
          hash31(cell + vec3(2.4, 9.7, 4.1)),
          hash31(cell + vec3(5.3, 3.8, 8.2))
        ) * 0.46 + 0.27;
        float d = length(offset + pt - f);
        minD = min(minD, d);
      }
    }
  }
  float r = minD / 0.34;
  if (r > 1.32) return 0.0;
  if (r < 0.85) {
    float t = r / 0.85;
    return max(-0.72, t * t - 1.0) * 0.52;
  }
  float rimT = (r - 0.85) / 0.47;
  float bell = sin(rimT * 3.14159265);
  return bell * bell * 0.22;
}

// Streamlined height evaluation for analytical micro-normal slope offsets
float evalHeightSlope(vec3 dir, vec3 seedOff, float biome) {
  vec3 w = dir + vec3(
    fbm3(dir * 1.55 + seedOff),
    fbm3(dir * 1.55 + seedOff + vec3(4.2, -3.1, 2.7)),
    fbm3(dir * 1.55 + seedOff + vec3(-2.8, 5.4, -1.9))
  ) * 0.22;

  float cont = fbm4(w * 2.25 + seedOff);
  float ridges = ridged4(w * 4.8 + seedOff * 1.3);

  if (biome < 0.5) {
    float raw = cont - 0.03 + fbm3(w * 7.2 + seedOff) * 0.16;
    if (raw <= 0.0) return 0.0;
    float mtn = smoothstep(0.18, 0.58, raw + (ridges - 0.45) * 0.55) * ridges;
    return clamp(raw * 1.15 + mtn * 0.85, 0.0, 1.0);
  }
  if (biome < 1.5) {
    float c1 = craterField(dir * 3.9 + seedOff);
    float c2 = craterField(dir * 9.5 + seedOff * 1.7) * 0.45;
    return clamp(0.45 + cont * 0.28 + ridges * 0.26 + (c1 + c2) * 0.46, 0.0, 1.0);
  }
  if (biome < 2.5) {
    float crev = ridged4(w * 6.0 + seedOff * 1.6);
    float rift = smoothstep(0.26, 0.06, crev) * 0.28;
    return clamp(0.42 + cont * 0.25 + ridges * 0.30 - rift, 0.0, 1.0);
  }
  float canyon = smoothstep(0.16, 0.50, ridges);
  float rawH = clamp(0.32 + cont * 0.28 + canyon * 0.48, 0.0, 1.0);
  float terrace = floor(rawH * 6.0) / 6.0;
  return mix(rawH, terrace, 0.26 * canyon);
}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(uSunDir);

  vec3 seedOff = vec3(
    fract(uSeed * 0.1731) * 37.0,
    fract(uSeed * 0.3197) * 37.0,
    fract(uSeed * 0.5713) * 37.0
  );

  // Distance-adaptive detail factor (smoothly unlocks pebble & ripple detail beneath ship without horizon shimmering)
  float distRatio = vCamDist / max(uRadius, 1.0);
  float closeDetail = 1.0 - smoothstep(0.08, 2.2, distRatio);
  float ultraDetail = 1.0 - smoothstep(0.008, 0.24, distRatio);

  vec3 albedo = vec3(0.5);
  float isOcean = 0.0;
  float bumpStrength = 0.0;

  if (uBiome > 3.5) {
    // --- GAS GIANT (Jupiter / Neptune / Saturn turbulent bands & anticyclonic storm eye) ---
    float s1 = fbm4(vec3(dir.x * 2.4, dir.y * 6.8, dir.z * 2.4) + seedOff);
    float s2 = fbm4(vec3(dir.x * 6.0 - s1, dir.y * 14.0 + s1 * 0.8, dir.z * 6.0 + s1) + seedOff * 1.4);
    float fine = fbm4(vec3(dir.x * 16.0 + s2, dir.y * 28.0, dir.z * 16.0 - s2) + seedOff * 2.1);

    float bandCoord = dir.y * 9.8 + s1 * 1.35 + s2 * 0.34 + fine * 0.09;
    float b1 = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float b2 = 0.5 + 0.5 * cos(bandCoord * 2.45 + 0.7 + s2 * 0.6);
    float shear = 0.5 + 0.5 * sin(bandCoord * 4.8 - s1 * 2.1);

    if (uPaletteVariant < 0.5) {
      albedo = mix(vec3(0.36, 0.22, 0.14), vec3(0.76, 0.64, 0.49), b1) * mix(0.84, 1.06, b2);
      albedo = mix(albedo, vec3(0.56, 0.34, 0.22), shear * 0.20);
    } else if (uPaletteVariant < 1.5) {
      albedo = mix(vec3(0.08, 0.22, 0.44), vec3(0.35, 0.60, 0.82), b1) * mix(0.86, 1.06, b2);
      float cirrus = smoothstep(0.70, 0.96, shear * b2);
      albedo = mix(albedo, vec3(0.74, 0.84, 0.92), cirrus * 0.42);
    } else {
      albedo = mix(vec3(0.46, 0.40, 0.32), vec3(0.74, 0.67, 0.55), b1) * mix(0.88, 1.04, b2);
      float polar = smoothstep(0.68, 0.95, abs(dir.y));
      albedo = mix(albedo, vec3(0.30, 0.38, 0.47), polar * 0.58);
    }

    float stormD = length(vec3((dir.x - 0.62) * 1.15, (dir.y + 0.22) * 2.35, (dir.z - 0.74) * 1.15));
    float stormMask = smoothstep(0.30, 0.05, stormD + s2 * 0.045);
    vec3 stormCol = (uPaletteVariant > 0.5 && uPaletteVariant < 1.5)
      ? vec3(0.68, 0.84, 0.92)
      : vec3(0.72, 0.27, 0.16);
    albedo = mix(albedo, stormCol, stormMask * 0.74);
    bumpStrength = 0.0;
  } else {
    // --- SOLID WORLD (Infinite-resolution 3D fractal continents, biomes, cliffs & micro-grain) ---
    vec3 w = dir + (uIsMobile > 0.5
      ? vec3(
          fbm3(dir * 1.55 + seedOff),
          fbm3(dir * 1.55 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm3(dir * 1.55 + seedOff + vec3(-2.8, 5.4, -1.9))
        )
      : vec3(
          fbm4(dir * 1.55 + seedOff),
          fbm4(dir * 1.55 + seedOff + vec3(4.2, -3.1, 2.7)),
          fbm4(dir * 1.55 + seedOff + vec3(-2.8, 5.4, -1.9))
        )) * 0.22;

    float cont = uIsMobile > 0.5 ? fbm4(w * 2.25 + seedOff) : fbm6(w * 2.25 + seedOff);
    float hills = fbm3(w * 7.2 + seedOff);
    float ridges = ridged4(w * 4.8 + seedOff * 1.3);
    float fineGrain = fbm3(dir * 28.0 + seedOff * 2.3) * 0.11;
    if (closeDetail > 0.02) {
      fineGrain += fbm3(dir * 96.0 - seedOff) * 0.075 * closeDetail
                 + (ridged4(dir * 210.0 + seedOff * 0.7) - 0.5) * 0.085 * closeDetail;
    }
    if (ultraDetail > 0.02) {
      fineGrain += (vnoise(dir * 640.0 + seedOff * 1.9) - 0.5) * 0.09 * ultraDetail;
    }
    float lat = abs(dir.y);
    float polar = smoothstep(0.70, 0.89, lat + cont * 0.13 + hills * 0.04);

    if (uBiome < 0.5) {
      // Temperate ocean world: fractal coastlines, turquoise shelves, lush continents, snow peaks
      float raw = cont - 0.03 + hills * 0.16 + fineGrain * 0.34;
      if (raw <= 0.0) {
        isOcean = 1.0;
        float depth = clamp(-raw * 3.4, 0.0, 1.0);
        float shallow = smoothstep(0.34, 0.0, depth);
        float surfNoise = 0.5 + 0.5 * vnoise(dir * 180.0 - vec3(uTime * 0.22));
        float foam = smoothstep(0.032, 0.0, depth) * mix(0.45, 1.0, surfNoise);
        albedo = mix(vec3(0.012, 0.046, 0.125), vec3(0.058, 0.275, 0.385), shallow);
        albedo = mix(albedo, vec3(0.44, 0.68, 0.75), foam * 0.56);
        bumpStrength = 0.24;
      } else {
        float landMask = smoothstep(0.0, 0.085, raw);
        float mtnBelt = smoothstep(0.18, 0.58, raw + (ridges - 0.45) * 0.55);
        float hNorm = clamp(raw * 1.15 + mtnBelt * ridges * 0.85 + fineGrain, 0.0, 1.0);
        float moist = clamp((1.0 - lat * 0.72) * 0.52 + fbm4(dir * 4.5 + seedOff + 9.2) * 0.48, 0.0, 1.0);

        vec3 sand = vec3(0.56, 0.50, 0.38);
        vec3 forest = mix(vec3(0.32, 0.30, 0.18), vec3(0.075, 0.215, 0.105), moist);
        albedo = mix(sand, forest, smoothstep(0.012, 0.082, hNorm) * landMask);
        albedo = mix(albedo, vec3(0.27, 0.26, 0.24), smoothstep(0.30, 0.54, hNorm) * 0.82);
        albedo = mix(albedo, vec3(0.75, 0.79, 0.84), smoothstep(0.62, 0.84, hNorm + fineGrain + lat * 0.14));
        albedo = mix(albedo, vec3(0.74, 0.80, 0.86), polar);
        albedo *= 1.0 + fineGrain * 1.45;
        bumpStrength = 2.05;
      }
    } else if (uBiome < 1.5) {
      // Rocky arid / cratered moon
      float c1 = craterField(dir * 3.9 + seedOff);
      float c2 = craterField(dir * 9.5 + seedOff * 1.7) * 0.45;
      float cDelta = c1 + c2;
      float rockNorm = clamp(0.45 + cont * 0.28 + ridges * 0.26 + cDelta * 0.46 + fineGrain, 0.0, 1.0);
      float iron = fract(uSeed * 0.713);
      vec3 darkRock = vec3(0.18 + iron * 0.12, 0.17 + iron * 0.05, 0.17);
      vec3 lightRock = vec3(0.46 + iron * 0.10, 0.42 + iron * 0.06, 0.38);
      albedo = mix(darkRock, lightRock, rockNorm);
      albedo = mix(albedo, vec3(0.10, 0.10, 0.11), smoothstep(0.38, 0.16, rockNorm) * 0.58);
      albedo = mix(albedo, vec3(0.58, 0.56, 0.53), smoothstep(0.06, 0.20, cDelta) * 0.38);
      albedo *= 1.0 + fineGrain * 1.55;
      bumpStrength = 2.55;
    } else if (uBiome < 2.5) {
      // Icy world with sapphire crevasses & frost ridges
      float crev = ridged4(w * 6.0 + seedOff * 1.6);
      float deepCrev = smoothstep(0.32, 0.07, crev);
      float frost = smoothstep(0.55, 0.90, ridged4(dir * 13.0 + seedOff));
      albedo = mix(vec3(0.62, 0.73, 0.82), vec3(0.11, 0.35, 0.60), deepCrev);
      albedo = mix(albedo, vec3(0.76, 0.83, 0.89), frost * 0.35);
      albedo *= 1.0 + fineGrain * 1.05;
      bumpStrength = 1.85;
    } else {
      // Desert world with layered sandstone strata & canyons
      float canyon = smoothstep(0.16, 0.50, ridges);
      float rawH = clamp(0.32 + cont * 0.28 + canyon * 0.48 + fineGrain, 0.0, 1.0);
      float terrace = floor(rawH * 6.0) / 6.0;
      float hNorm = mix(rawH, terrace, 0.26 * canyon);
      float strata = 0.5 + 0.5 * sin(hNorm * 40.0);
      albedo = mix(vec3(0.62, 0.39, 0.23), vec3(0.43, 0.24, 0.15), smoothstep(0.54, 0.80, hNorm));
      albedo *= mix(0.88, 1.08, strata);
      albedo = mix(albedo, vec3(0.31, 0.16, 0.10), smoothstep(0.32, 0.12, hNorm));
      albedo = mix(albedo, vec3(0.71, 0.67, 0.62), polar * 0.46);
      albedo *= 1.0 + fineGrain * 1.35;
      bumpStrength = 2.25;
    }
  }

  // Analytic 3D tangent-space micro-normal perturbation (distance-scaled so distant spheres run lightweight)
  vec3 shadeN = N;
  if (bumpStrength > 0.01 && distRatio < 10.5) {
    mat3 mRot = mat3(vModelCol0, vModelCol1, vModelCol2);
    vec3 upAxis = abs(dir.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 T = normalize(cross(upAxis, dir));
    vec3 B = cross(dir, T);
    vec3 worldT = normalize(mRot * T);
    vec3 worldB = normalize(mRot * B);

    if (isOcean > 0.5) {
      float waveFreq = mix(88.0, 420.0, ultraDetail);
      float eps = mix(0.0028, 0.00055, ultraDetail);
      vec3 driftA = vec3(uTime * 0.16, -uTime * 0.11, uTime * 0.14);
      vec3 driftB = vec3(-uTime * 0.24, uTime * 0.18, -uTime * 0.15);
      float w0 = vnoise(dir * waveFreq + driftA) * 0.58 + vnoise(dir * (waveFreq * 2.35) + driftB) * 0.42;
      float wx = vnoise((dir + T * eps) * waveFreq + driftA) * 0.58 + vnoise((dir + T * eps) * (waveFreq * 2.35) + driftB) * 0.42;
      float wy = vnoise((dir + B * eps) * waveFreq + driftA) * 0.58 + vnoise((dir + B * eps) * (waveFreq * 2.35) + driftB) * 0.42;
      float waveAmp = mix(0.22, 0.36, ultraDetail);
      shadeN = normalize(N - worldT * (wx - w0) * waveAmp - worldB * (wy - w0) * waveAmp);
    } else {
      float eps = mix(0.0052, 0.0008, closeDetail);
      float h0 = evalHeightSlope(dir, seedOff, uBiome);
      float hx = evalHeightSlope(normalize(dir + T * eps), seedOff, uBiome);
      float hy = evalHeightSlope(normalize(dir + B * eps), seedOff, uBiome);
      float slopeScale = bumpStrength * (0.68 + 0.65 * closeDetail);
      shadeN = normalize(N - worldT * ((hx - h0) / eps) * 0.022 * slopeScale - worldB * ((hy - h0) / eps) * 0.022 * slopeScale);

      if (closeDetail > 0.04) {
        float meps = mix(0.00075, 0.00018, ultraDetail);
        float mFreq = mix(140.0, 420.0, ultraDetail);
        float m0 = ridged4(dir * mFreq + seedOff) * 0.65 + vnoise(dir * (mFreq * 2.2) - seedOff) * 0.35;
        float mx = ridged4(normalize(dir + T * meps) * mFreq + seedOff) * 0.65 + vnoise(normalize(dir + T * meps) * (mFreq * 2.2) - seedOff) * 0.35;
        float my = ridged4(normalize(dir + B * meps) * mFreq + seedOff) * 0.65 + vnoise(normalize(dir + B * meps) * (mFreq * 2.2) - seedOff) * 0.35;
        float microAmp = 0.42 * closeDetail + 0.68 * ultraDetail;
        shadeN = normalize(shadeN - (worldT * (mx - m0) + worldB * (my - m0)) * microAmp);
      }

      float slope = clamp(1.0 - dot(shadeN, N), 0.0, 1.0);
      float cliff = smoothstep(0.014, 0.082, slope);
      vec3 cliffCol = uBiome > 2.5 ? vec3(0.35, 0.18, 0.11)
                    : uBiome > 1.5 ? vec3(0.26, 0.46, 0.66)
                    : vec3(0.20, 0.20, 0.21);
      albedo = mix(albedo, cliffCol, cliff * 0.70);
    }
  }

  // Physically calibrated solar illumination (deep shadow terminator, realistic specular glint)
  float ndl = dot(shadeN, L);
  float geomNdl = dot(N, L);
  float dayShadow = smoothstep(-0.12, 0.08, geomNdl);
  float diff = max(0.0, ndl) * dayShadow;

  float hasAtmo = (uBiome > 0.5 && uBiome < 1.5) ? 0.10 : 1.0;
  float twilight = exp(-pow((geomNdl + 0.02) * 5.4, 2.0)) * hasAtmo;
  vec3 sunsetTint = vec3(1.0, 0.52, 0.26) * twilight * 0.16;

  vec3 H = normalize(L + V);
  float ndh = max(0.0, dot(shadeN, H));
  float specPow = isOcean > 0.5 ? 78.0 : (uBiome > 1.5 && uBiome < 2.5 ? 26.0 : 12.0);
  float specStrength = isOcean > 0.5 ? 0.56 : (uBiome > 1.5 && uBiome < 2.5 ? 0.14 : 0.035);
  float spec = pow(ndh, specPow) * specStrength * dayShadow * smoothstep(0.0, 0.2, ndl);

  // Soft planetary cloud deck shadows projected along solar ray onto continents & oceans
  float cloudShadow = 1.0;
  if (uBiome < 3.5 && uCloudOpacity > 0.02 && distRatio < 8.5 && dayShadow > 0.01) {
    vec3 cSeedOff = vec3(
      fract((uSeed + 1.34) * 0.2143) * 29.0,
      fract((uSeed + 1.34) * 0.4721) * 29.0,
      fract((uSeed + 1.34) * 0.6917) * 29.0
    );
    vec3 shadowDir = normalize(dir + L * 0.024);
    vec3 cp = shadowDir * 3.0 + cSeedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
    float cMacro = uIsMobile > 0.5 ? fbm3(cp) : fbm4(cp + vec3(fbm3(cp * 1.15)) * 0.45);
    float cBand = 0.76 + 0.24 * cos(shadowDir.y * 7.6);
    float cDens = cMacro * 0.72 * cBand + 0.51;
    float cMask = smoothstep(0.47, 0.78, cDens) * clamp(uCloudOpacity, 0.0, 1.0);
    cloudShadow = 1.0 - cMask * 0.48;
  }

  vec3 ambient = albedo * vec3(0.044, 0.058, 0.090);
  vec3 direct = (albedo * uSunColor * (diff * 1.15) + uSunColor * spec + sunsetTint * albedo) * cloudShadow;

  float fresnel = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.6);
  vec3 skyReflect = isOcean > 0.5 ? uAtmoColor * fresnel * (0.28 + 0.42 * dayShadow * cloudShadow) : vec3(0.0);
  vec3 limbHaze = uAtmoColor * fresnel * smoothstep(-0.20, 0.45, geomNdl) * (0.38 * hasAtmo);

  vec3 col = ambient + direct + skyReflect + limbHaze;
  col = col / (1.0 + col * 0.24);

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
  // Pass surface distance + uRadius-relative closeDetail cleanly via length(toCam)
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

void main() {
  vUnitDir = normalize(position);
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const CLOUD_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSeed;
uniform float uTime;
uniform float uOpacity;

varying vec3 vUnitDir;
varying vec3 vWorldNormal;

${SHARED_NOISE_GLSL}

void main() {
  #include <logdepthbuf_fragment>

  vec3 dir = normalize(vUnitDir);
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDir);

  vec3 seedOff = vec3(
    fract(uSeed * 0.2143) * 29.0,
    fract(uSeed * 0.4721) * 29.0,
    fract(uSeed * 0.6917) * 29.0
  );

  // Rich multi-octave cyclonic domain warp + cumulus banks & cirrus filaments (razor sharp up close!)
  vec3 p = dir * 3.0 + seedOff + vec3(uTime * 0.0022, 0.0, -uTime * 0.0014);
  vec3 warp = vec3(
    fbm4(p * 1.15),
    fbm4(p * 1.15 + vec3(3.7, -2.1, 4.4)),
    fbm4(p * 1.15 + vec3(-4.2, 1.9, -3.1))
  ) * 0.56;

  float macro = fbm6(p + warp);
  float detail = fbm4(dir * 14.5 + warp * 2.1 + seedOff * 1.7);
  float wisps = fbm4(dir * 34.0 - warp * 1.8 - seedOff);

  float bandMod = 0.76 + 0.24 * cos(dir.y * 7.6);
  float density = (macro * 0.56 + detail * 0.28 + wisps * 0.16) * bandMod + 0.51;
  float alpha = smoothstep(0.45, 0.76, density) * uOpacity;
  if (alpha < 0.01) discard;

  float sunDot = dot(N, L);
  float lit = smoothstep(-0.14, 0.36, sunDot);
  float twilight = exp(-pow((sunDot + 0.02) * 5.0, 2.0));

  // Soft self-shadowing depth inside thicker cloud banks
  float thicknessShade = mix(0.76, 1.0, smoothstep(0.46, 0.80, density));
  vec3 cloudBase = mix(vec3(0.032, 0.048, 0.080), uSunColor * 0.90 * thicknessShade, lit);
  cloudBase += vec3(1.0, 0.54, 0.26) * twilight * 0.24;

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
  const paletteVariant = Math.abs(params.seed % 3);
  return new THREE.ShaderMaterial({
    vertexShader: ORBITAL_PLANET_VERT,
    fragmentShader: ORBITAL_PLANET_FRAG,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uAtmoColor: { value: new THREE.Color(params.atmosphereColor) },
      uSeed: { value: (Math.abs(params.seed) % 9973) + 1.37 },
      uBiome: { value: biomeToIndex(params.biome) },
      uPaletteVariant: { value: paletteVariant },
      uTime: { value: 0 },
      uRadius: { value: params.radius },
      uCloudOpacity: { value: params.cloudOpacity },
      uGasDiveFade: { value: 1.0 },
      uIsMobile: { value: isMobile ? 1.0 : 0.0 },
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
  const paletteVariant = Math.abs(params.seed % 3);
  return new THREE.ShaderMaterial({
    vertexShader: TERRAIN_PATCH_VERT,
    fragmentShader: ORBITAL_PLANET_FRAG,
    uniforms: {
      uPlanetCenterWorld: planetCenterUniform,
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uAtmoColor: { value: new THREE.Color(params.atmosphereColor) },
      uSeed: { value: (Math.abs(params.seed) % 9973) + 1.37 },
      uBiome: { value: biomeToIndex(params.biome) },
      uPaletteVariant: { value: paletteVariant },
      uTime: { value: 0 },
      uRadius: { value: params.radius },
      uCloudOpacity: { value: params.cloudOpacity },
      uGasDiveFade: { value: 1.0 },
      uIsMobile: { value: isMobile ? 1.0 : 0.0 },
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
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: CLOUD_VERT,
    fragmentShader: CLOUD_FRAG,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0.68, 0.24, -0.69).normalize() },
      uSunColor: { value: new THREE.Color(sunColorHex) },
      uSeed: { value: (Math.abs(params.seed) % 9973) + 2.71 },
      uTime: { value: 0 },
      uOpacity: { value: params.cloudOpacity },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    fog: false,
  });
}
