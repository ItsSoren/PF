// Single shared 62.5 KiB volume for all solid planets and cloud bands.
// The same surface is sampled on the distant globe and the near terrain patches.
export const orbitalLight = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
uniform highp sampler3D uField;
uniform vec3 uSunDir, uSunColor, uAtmoColor, uSeedOff;
uniform float uBiome, uPaletteVariant, uRadius, uGasDiveFade, uHasAtmo, uQuality;
uniform vec3 uDetailAnchorTile;
varying vec3 vUnitDir, vWorldNormal, vViewDir, vDetailMeters;
varying float vCamDist;

float field(vec3 p) {
  vec3 f = fract(p);
  vec3 q = floor(p) + f*f*(3.0-2.0*f);
  return texture(uField, (q + 0.5) / 40.0).r - 0.5;
}
float terrain(vec3 p) {
  return field(p) + 0.48 * field(p.yzx * 2.13 + 4.1)
       + 0.23 * field(p.zxy * 4.27 - 7.5) + 0.12 * field(p * 8.6);
}

void main() {
  #include <logdepthbuf_fragment>
  vec3 d = normalize(vUnitDir);
  vec3 n = normalize(vWorldNormal);
  vec3 v = normalize(vViewDir);
  vec3 l = normalize(uSunDir);
  vec3 seed = uSeedOff;
  float mu = dot(n,l);
  float facing = clamp(dot(n,v),0.0,1.0);
  float limb = 1.0-facing;
  float lat = abs(d.y);
  float h = 0.0, sea = 0.0;
  float detail = 1.0-smoothstep(0.02,0.36,vCamDist/max(uRadius,1.0));
  vec3 base;
  vec3 lava = vec3(0.0);
  if (uBiome > 3.5) {
    // Stretch vortices along parallels. The fine strands follow the warped jet.
    float curl = terrain(d * vec3(3.2,6.0,3.2) + seed);
    float jet = d.y + 0.056*curl;
    float silk = terrain(vec3(d.x*8.0,jet*68.0,d.z*8.0) + seed.yzx);
    float band = clamp(0.48 + 0.26*sin(jet*34.0 + silk*1.6) + silk*0.46 + curl*0.30,0.0,1.0);
    vec3 dark = vec3(0.008,0.032,0.16);
    vec3 light = vec3(0.20,0.56,0.98);
    if (uPaletteVariant < 0.5 || uPaletteVariant > 4.5) {
      dark = vec3(0.09,0.026,0.017); light = vec3(0.98,0.55,0.27);
    } else if (uPaletteVariant > 1.5 && uPaletteVariant < 2.5) {
      dark = vec3(0.10,0.09,0.07); light = vec3(0.86,0.76,0.53);
    } else if (uPaletteVariant > 3.5) {
      dark = vec3(0.042,0.014,0.12); light = vec3(0.52,0.38,0.84);
    } else if (uPaletteVariant > 2.5) {
      dark = vec3(0.004,0.068,0.15); light = vec3(0.18,0.76,0.88);
    }
    base = mix(dark,light,band*band);
    vec3 pole = normalize(vec3(sin(seed.x), 0.34*sin(seed.y), cos(seed.x)));
    float arc = length((d-pole)*vec3(1.0,2.1,1.0)) + silk*0.028;
    float wall = smoothstep(0.032,0.095,arc)*(1.0-smoothstep(0.095,0.22,arc));
    base = mix(base,light,wall*0.70);
    base += vec3(0.43,0.57,0.71)*smoothstep(0.30,0.68,silk)*0.45;
  } else {
    vec3 p = d*3.1 + seed;
    float drift = terrain(p);
    vec3 w = d + 0.11*vec3(drift,field(p.yzx),field(p.zxy));
    float continental = terrain(w*2.7 + seed.zxy);
    float ridges = 1.0-abs(terrain(w*13.0 + seed)*1.6);
    float grain = field(d*119.0+seed);
    h = continental + 0.12*ridges + 0.038*grain;
    if (uBiome < 0.5) {
      float coast = h-0.155;
      sea = 1.0-smoothstep(-0.006,0.009,coast);
      float shelf = smoothstep(-0.15,0.0,coast);
      vec3 water = mix(vec3(0.002,0.018,0.063),vec3(0.018,0.34,0.38),shelf*shelf);
      vec3 land = mix(vec3(0.025,0.095,0.054),vec3(0.34,0.22,0.115),smoothstep(-0.17,0.26,drift+lat*0.14));
      land = mix(land,vec3(0.59,0.46,0.25),1.0-smoothstep(0.0,0.027,coast));
      land *= 0.78+0.33*ridges+0.2*grain;
      base = mix(land,water,sea);
      float ice = smoothstep(0.83,0.91,lat + 0.08*drift + max(coast,0.0)*0.52);
      base = mix(base,vec3(0.71,0.82,0.90),ice);
      sea *= 1.0-ice;
      h = max(0.155,h);
    } else if (uBiome < 1.5) {
      // Chord distance in 3D cells avoids seams at the poles.
      vec3 cell = d*12.0+seed;
      float r = length(fract(cell)-0.5);
      float bowl = 1.0-smoothstep(0.14,0.32,r);
      float lip = 1.0-smoothstep(0.0,0.078,abs(r-0.30));
      h += 0.095*lip-0.155*bowl;
      base = mix(vec3(0.061,0.068,0.087),vec3(0.41,0.39,0.36),smoothstep(-0.4,0.6,h+grain*0.16));
      if (abs(uPaletteVariant-3.0)<0.5) lava = vec3(1.5,0.19,0.008)*(1.0-smoothstep(0.0,0.048,abs(h+0.12)));
    } else if (uBiome < 2.5) {
      float crack = smoothstep(0.84,0.99,ridges);
      base = mix(vec3(0.52,0.72,0.84)+h*0.17,vec3(0.017,0.12,0.24),crack*0.88);
      h -= crack*0.055;
    } else {
      float layer = sin(h*43.0+drift)*0.024;
      base = mix(vec3(0.105,0.038,0.018),vec3(0.72,0.36,0.16),smoothstep(-0.36,0.5,h))+vec3(layer);
      float salt = (1.0-smoothstep(0.01,0.10,abs(h+0.09))) * smoothstep(0.01,0.38,drift);
      base = mix(base,vec3(0.72,0.51,0.31),0.42*salt);
    }
    if (detail > 0.001 && uQuality > 0.25) {
      float grit = field(vDetailMeters/64.0 + mod(uDetailAnchorTile,40.0)*64.0 + seed);
      base *= 1.0 + detail*grit*0.23*(1.0-sea);
    }
  }
  // Recover the visible terrain gradient once from adjacent pixels.
  vec3 dx = dFdx(n), dy = dFdy(n);
  vec3 a = cross(dy,n), b = cross(n,dx);
  float det = dot(dx,a);
  vec3 slope = (a*dFdx(h)+b*dFdy(h))*sign(det)/max(abs(det),1e-14);
  vec3 normal = normalize(n - slope*(0.016/(1.0+length(slope)*0.036))*smoothstep(0.02,0.24,facing));
  float day = smoothstep(-0.12,0.24,mu);
  float diffuse = max(0.0,dot(normal,l))*day;
  vec3 color = base*(vec3(0.014,0.021,0.043) + uSunColor*(1.42*diffuse+0.045*day)) + lava;
  float glint = pow(max(0.0,dot(reflect(-l,n),v)),55.0);
  color += sea*day*(glint*vec3(1.0,0.86,0.64) + limb*limb*vec3(0.015,0.095,0.18));
  float dusk = exp2(-mu*mu*62.0);
  float rim = limb*limb;
  float scatter = (0.055*rim+0.44*rim*rim+0.65*pow(limb,18.0))*smoothstep(-0.24,0.33,mu);
  color += uHasAtmo * (mix(uAtmoColor,vec3(0.30,0.66,1.0),0.30)*scatter
          + vec3(1.0,0.26,0.055)*dusk*(0.024+0.30*rim*rim));
  gl_FragColor = vec4(max(color,vec3(0.0)),uBiome>3.5 ? uGasDiveFade : 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
