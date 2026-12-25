/**
 * Lightweight single-pass screen-space ambient occlusion (Prompt 22).
 * Designed specifically for high quality on desktop GPUs:
 * - Zero extra scene render passes (no depth/normal prepass).
 * - Preserves linear HDR energy and bright emissive sources (stars, engines, lasers).
 * - Runs inside EffectComposer before OutputPass so tonemapping & sRGB encoding happen once.
 */

import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const HIGH_QUALITY_AO_CONFIG = {
  intensity: 0.24,
  radiusPx: 2.25,
  luminanceProtect: 0.85,
  edgeThreshold: 0.14,
  sampleCount: 6,
} as const;

const LIGHTWEIGHT_AO_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uIntensity: { value: HIGH_QUALITY_AO_CONFIG.intensity },
    uRadius: { value: HIGH_QUALITY_AO_CONFIG.radiusPx },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uIntensity;
    uniform float uRadius;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      float cLum = luma(base.rgb);

      // Protect bright stars, laser cores & UI bloom halos from darkening
      if (cLum > 0.88 || uIntensity <= 0.001) {
        gl_FragColor = base;
        return;
      }

      vec2 texel = uRadius / max(uResolution, vec2(1.0));
      float occ = 0.0;

      // 6 radial samples around the pixel (fast crevice & contact contrast)
      vec2 o0 = vec2(1.0, 0.0) * texel;
      vec2 o1 = vec2(-1.0, 0.0) * texel;
      vec2 o2 = vec2(0.5, 0.866) * texel;
      vec2 o3 = vec2(-0.5, 0.866) * texel;
      vec2 o4 = vec2(0.5, -0.866) * texel;
      vec2 o5 = vec2(-0.5, -0.866) * texel;

      float l0 = luma(texture2D(tDiffuse, vUv + o0).rgb);
      float l1 = luma(texture2D(tDiffuse, vUv + o1).rgb);
      float l2 = luma(texture2D(tDiffuse, vUv + o2).rgb);
      float l3 = luma(texture2D(tDiffuse, vUv + o3).rgb);
      float l4 = luma(texture2D(tDiffuse, vUv + o4).rgb);
      float l5 = luma(texture2D(tDiffuse, vUv + o5).rgb);

      // Darken concave/crevice transitions where neighboring lit surfaces rise above center
      float avgNeighbor = (l0 + l1 + l2 + l3 + l4 + l5) * 0.1666667;
      float delta = max(0.0, avgNeighbor - cLum);
      float variance = (abs(l0 - l1) + abs(l2 - l5) + abs(l3 - l4)) * 0.3333333;
      occ = smoothstep(0.015, 0.22, delta) * (1.0 - smoothstep(0.28, 0.85, variance));

      // Gentle radial shadow falloff near very low brightness silhouettes
      float lumMask = smoothstep(0.01, 0.14, avgNeighbor) * (1.0 - smoothstep(0.55, 0.92, cLum));
      float aoFactor = 1.0 - clamp(occ * lumMask * uIntensity, 0.0, 0.32);

      gl_FragColor = vec4(base.rgb * aoFactor, base.a);
    }
  `,
};

export function createLightweightAoPass(width: number, height: number): ShaderPass {
  const pass = new ShaderPass(LIGHTWEIGHT_AO_SHADER);
  pass.uniforms.uResolution.value.set(Math.max(1, width), Math.max(1, height));
  pass.enabled = false;
  return pass;
}

export function updateLightweightAoResolution(
  pass: ShaderPass | null,
  width: number,
  height: number,
  pixelRatio = 1,
): void {
  if (!pass) return;
  pass.uniforms.uResolution.value.set(
    Math.max(1, Math.round(width * pixelRatio)),
    Math.max(1, Math.round(height * pixelRatio)),
  );
}
