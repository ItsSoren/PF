import * as THREE from 'three';
import { hashIntegers, SeededRng } from './hash';
import type { HyperspacePhase } from './types';

const QUANTUM_TUNNEL_VERT = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  #include <logdepthbuf_vertex>
}
`;

const QUANTUM_TUNNEL_FRAG = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>

uniform float uTime;
uniform float uIntensity;
uniform float uWarpSpeed;
uniform float uLayer;
uniform float uDoppler;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

float fbmTube(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += noise2(p) * a;
    p = p * vec2(2.04, 2.12) + vec2(7.3, -11.9);
    a *= 0.5;
  }
  return v;
}

void main() {
  #include <logdepthbuf_fragment>

  // Seamless angular wrapping around cylinder circumference
  float ang = vUv.x * 6.2831853 + uLayer * 1.1;
  vec2 ringCoord = vec2(cos(ang), sin(ang));

  // Smooth feathering at both ends so zero cylinder rim ever appears
  float axialFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.72, vUv.y);

  // Dual counter-scrolling quantum plasma streams
  float scrollA = vUv.y * 4.4 + uTime * uWarpSpeed * (1.0 + uLayer * 0.35);
  float scrollB = vUv.y * 10.5 + uTime * (uWarpSpeed * 1.75);

  float ribA = fbmTube(vec2(ringCoord.x * 3.8 + ringCoord.y * 2.1, scrollA));
  float ribB = fbmTube(vec2(ringCoord.y * 8.2 - ringCoord.x * 2.9, scrollB));
  float streak = pow(clamp(ribA * 0.58 + ribB * 0.54, 0.0, 1.0), 1.85);

  // Crisp luminous slipstream filaments calibrated in linear HDR space
  float coreFil = smoothstep(0.54, 0.88, ribB * 0.68 + ribA * 0.32);
  vec3 deepIndigo = mix(vec3(0.012, 0.055, 0.42), vec3(0.068, 0.024, 0.32), uLayer);
  vec3 quantumCyan = vec3(0.055, 0.58, 1.0);
  vec3 warmArc = vec3(0.88, 0.96, 1.0);

  vec3 col = mix(deepIndigo, quantumCyan, streak);
  col += warmArc * coreFil * 0.88;
  // Subtle relativistic Doppler blue-shift at peak warp / superluminal boost
  col = mix(col, col * vec3(0.82, 1.05, 1.38) + vec3(0.02, 0.07, 0.22) * streak, uDoppler);

  float alpha = clamp((streak * 0.56 + coreFil * 0.44) * axialFade * uIntensity, 0.0, 0.90);
  if (alpha < 0.008) discard;

  gl_FragColor = vec4(max(vec3(0.0), col * alpha * 1.25), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Rich Star Citizen-inspired Quantum Slipstream hyperspace tunnel:
 * - Soft tapered luminous quad speed-ribbons (replacing thin 1px wireframe lines)
 * - Dual counter-rotating GPU quantum plasma vortex cylinders
 */
export class HyperspaceEffect {
  public readonly group: THREE.Group;

  private streaksGeo: THREE.BufferGeometry;
  private streaksMat: THREE.MeshBasicMaterial;
  private streaksPos: Float32Array;
  private streakBaseR: Float32Array;
  private streakBaseAng: Float32Array;
  private streakZ: Float32Array;
  private streakWidth: Float32Array;
  private readonly streakCount: number;

  private tunnelGeo: THREE.CylinderGeometry;
  private tunnelMat: THREE.ShaderMaterial;
  private tunnelMesh: THREE.Mesh;

  private outerTunnelGeo: THREE.CylinderGeometry;
  private outerTunnelMat: THREE.ShaderMaterial;
  private outerTunnelMesh: THREE.Mesh;

  private shaderTime = 0;

  constructor(seed: number, isMobile: boolean) {
    this.group = new THREE.Group();
    this.group.name = 'HyperspaceSlipstream';
    this.group.visible = false;

    const rng = new SeededRng(hashIntegers(seed, 8881));
    this.streakCount = isMobile ? 112 : 240;

    // 4 verts per tapered ribbon quad, 2 triangles (6 indices)
    this.streaksPos = new Float32Array(this.streakCount * 4 * 3);
    const streaksCol = new Float32Array(this.streakCount * 4 * 3);
    const indices: number[] = [];

    this.streakBaseR = new Float32Array(this.streakCount);
    this.streakBaseAng = new Float32Array(this.streakCount);
    this.streakZ = new Float32Array(this.streakCount);
    this.streakWidth = new Float32Array(this.streakCount);

    for (let i = 0; i < this.streakCount; i++) {
      this.streakBaseR[i] = rng.range(7.5, 42.0);
      this.streakBaseAng[i] = rng.range(0, Math.PI * 2);
      this.streakZ[i] = rng.range(-260, 44);
      this.streakWidth[i] = rng.range(0.06, 0.19);

      const tint = rng.range(0.7, 1.0);
      const warm = rng.nextFloat() < 0.24;
      const hr = (warm ? 1.0 : 0.72) * tint;
      const hg = (warm ? 0.94 : 0.94) * tint;
      const hb = 1.0 * tint;

      // Head vertices (0, 1): luminous cyan-white
      // Tail vertices (2, 3): deep electric sapphire fade to zero
      const v0 = i * 4 * 3;
      streaksCol[v0] = hr; streaksCol[v0 + 1] = hg; streaksCol[v0 + 2] = hb;
      streaksCol[v0 + 3] = hr; streaksCol[v0 + 4] = hg; streaksCol[v0 + 5] = hb;
      streaksCol[v0 + 6] = 0.04 * tint; streaksCol[v0 + 7] = 0.16 * tint; streaksCol[v0 + 8] = 0.48 * tint;
      streaksCol[v0 + 9] = 0.04 * tint; streaksCol[v0 + 10] = 0.16 * tint; streaksCol[v0 + 11] = 0.48 * tint;

      const b = i * 4;
      indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }

    this.streaksGeo = new THREE.BufferGeometry();
    this.streaksGeo.setAttribute('position', new THREE.BufferAttribute(this.streaksPos, 3));
    this.streaksGeo.setAttribute('color', new THREE.BufferAttribute(streaksCol, 3));
    this.streaksGeo.setIndex(indices);

    this.streaksMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    const ribbonMesh = new THREE.Mesh(this.streaksGeo, this.streaksMat);
    ribbonMesh.frustumCulled = false;
    ribbonMesh.renderOrder = 25;
    this.group.add(ribbonMesh);

    // Inner fast quantum plasma vortex cylinder
    this.tunnelGeo = new THREE.CylinderGeometry(18, 30, 340, isMobile ? 20 : 32, 1, true);
    this.tunnelGeo.rotateX(Math.PI / 2);
    this.tunnelMat = new THREE.ShaderMaterial({
      vertexShader: QUANTUM_TUNNEL_VERT,
      fragmentShader: QUANTUM_TUNNEL_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
        uWarpSpeed: { value: 3.4 },
        uLayer: { value: 0.0 },
        uDoppler: { value: 0.0 },
      },
      side: THREE.BackSide,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      toneMapped: true,
    });
    this.tunnelMesh = new THREE.Mesh(this.tunnelGeo, this.tunnelMat);
    this.tunnelMesh.position.set(0, 0, -130);
    this.tunnelMesh.renderOrder = 24;
    this.group.add(this.tunnelMesh);

    // Outer deep violet-indigo depth sheath counter-rotating around the slipstream
    this.outerTunnelGeo = new THREE.CylinderGeometry(28, 42, 360, isMobile ? 18 : 28, 1, true);
    this.outerTunnelGeo.rotateX(Math.PI / 2);
    this.outerTunnelMat = this.tunnelMat.clone();
    this.outerTunnelMat.uniforms = {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uWarpSpeed: { value: 2.6 },
      uLayer: { value: 1.0 },
      uDoppler: { value: 0.0 },
    };
    this.outerTunnelMesh = new THREE.Mesh(this.outerTunnelGeo, this.outerTunnelMat);
    this.outerTunnelMesh.position.set(0, 0, -135);
    this.outerTunnelMesh.renderOrder = 23;
    this.group.add(this.outerTunnelMesh);
  }

  public update(
    phase: HyperspacePhase,
    phaseProgress: number,
    shipPos: THREE.Vector3,
    shipQuat: THREE.Quaternion,
    dt: number,
    dopplerBoost = 0,
  ): void {
    if (phase === 'idle') {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    this.group.position.copy(shipPos);
    this.group.quaternion.copy(shipQuat);
    this.shaderTime += dt;

    let intensity = 0;
    let speedZ = 180;
    let streakLen = 14;
    let warpSpeed = 2.6;
    let doppler = Math.min(1, Math.max(0, dopplerBoost));

    if (phase === 'charge') {
      intensity = Math.pow(phaseProgress, 1.4) * 0.65;
      speedZ = 120 + phaseProgress * 380;
      streakLen = 10 + phaseProgress * 44;
      warpSpeed = 1.6 + phaseProgress * 2.4;
      doppler = Math.max(doppler, phaseProgress * 0.45);
    } else if (phase === 'tunnel') {
      intensity = 1.0;
      speedZ = 760;
      streakLen = 74;
      warpSpeed = 4.8;
      doppler = Math.max(doppler, 0.92);
    } else if (phase === 'exit') {
      intensity = Math.max(0, 1 - Math.pow(phaseProgress, 0.75));
      speedZ = 520 * (1 - phaseProgress * 0.75);
      streakLen = 62 * (1 - phaseProgress * 0.85);
      warpSpeed = 3.2 * (1 - phaseProgress * 0.5);
      doppler = Math.max(doppler, (1 - phaseProgress) * 0.55);
    }
    streakLen *= 1 + doppler * 0.35;

    this.streaksMat.opacity = Math.min(0.84, intensity * 0.84);
    this.tunnelMat.uniforms.uTime.value = this.shaderTime;
    this.tunnelMat.uniforms.uIntensity.value = phase === 'charge' ? intensity * 0.55 : intensity * 0.82;
    this.tunnelMat.uniforms.uWarpSpeed.value = warpSpeed;
    this.tunnelMat.uniforms.uDoppler.value = doppler;
    this.tunnelMesh.rotation.z += dt * (phase === 'tunnel' ? 0.55 : 0.24);

    this.outerTunnelMat.uniforms.uTime.value = this.shaderTime;
    this.outerTunnelMat.uniforms.uIntensity.value = phase === 'charge' ? intensity * 0.42 : intensity * 0.65;
    this.outerTunnelMat.uniforms.uWarpSpeed.value = warpSpeed * 0.85;
    this.outerTunnelMat.uniforms.uDoppler.value = doppler * 0.75;
    this.outerTunnelMesh.rotation.z -= dt * (phase === 'tunnel' ? 0.34 : 0.14);

    if (intensity <= 0.002) return;
    const posAttr = this.streaksGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < this.streakCount; i++) {
      let z = this.streakZ[i] + speedZ * dt;
      if (z > 48) {
        z -= 310;
      }
      this.streakZ[i] = z;

      const r = this.streakBaseR[i];
      const ang = this.streakBaseAng[i];
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);
      const cx = cosA * r;
      const cy = sinA * r;

      // Tangent perpendicular vector around the tunnel circumference so each ribbon faces the axis
      const hw = this.streakWidth[i] * (0.7 + intensity * 0.5);
      const tx = -sinA * hw;
      const ty = cosA * hw;

      const b = i * 4;
      posAttr.setXYZ(b, cx - tx, cy - ty, z);
      posAttr.setXYZ(b + 1, cx + tx, cy + ty, z);
      posAttr.setXYZ(b + 2, cx - tx * 0.22, cy - ty * 0.22, z - streakLen);
      posAttr.setXYZ(b + 3, cx + tx * 0.22, cy + ty * 0.22, z - streakLen);
    }
    posAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.streaksGeo.dispose();
    this.streaksMat.dispose();
    this.tunnelGeo.dispose();
    this.tunnelMat.dispose();
    this.outerTunnelGeo.dispose();
    this.outerTunnelMat.dispose();
  }
}
