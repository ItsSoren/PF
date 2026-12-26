import * as THREE from 'three';

// Expand only the visible segment in eye space. Works per eye in WebXR, including
// shots parallel to the viewing direction, with no CPU-side camera projection.
const trailVert = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_vertex>
attribute vec4 aHead;
attribute vec4 aTail;
attribute vec3 aTint;
uniform float uFocal;
varying vec3 vTint;
varying vec3 vTrail;
varying float vGain;
void main() {
  vec3 h = (modelViewMatrix * vec4(aHead.xyz, 1.0)).xyz;
  vec3 t = (modelViewMatrix * vec4(aTail.xyz, 1.0)).xyz;
  float clipZ = -1.0;
  if (max(-h.z, -t.z) <= 1.0) {
    vTint = vec3(0.0);
    vTrail = vec3(0.0);
    vGain = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  if (h.z > clipZ) h = mix(h, t, (clipZ - h.z) / (t.z - h.z));
  if (t.z > clipZ) t = mix(t, h, (clipZ - t.z) / (h.z - t.z));
  vec2 head = h.xy / -h.z;
  vec2 tail = t.xy / -t.z;
  vec2 delta = head - tail;
  float span = length(delta);
  vec2 axis = span > 0.000001 ? delta / span : vec2(1.0, 0.0);
  float proj = aHead.w * uFocal / max(1.0, -h.z);
  float width = clamp(proj, 3.6, 24.0) / uFocal;
  float x = mix(-width, span + width, position.x);
  float z = mix(t.z, h.z, position.x);
  vec2 q = tail + axis * x + vec2(-axis.y, axis.x) * (position.y * width);
  gl_Position = projectionMatrix * vec4(q * -z, z, 1.0);
  // Cancel perspective interpolation so the profile stays round even looking down the barrel.
  vTrail = vec3(x / width, position.y, span / width) * gl_Position.w;
  vTint = aTint;
  vGain = aTail.w * smoothstep(0.055, 0.70, proj) * smoothstep(1.0, 5.0, -h.z);
  #include <logdepthbuf_vertex>
}
`;

const trailFrag = /* glsl */ `
#include <common>
#include <logdepthbuf_pars_fragment>
varying vec3 vTint;
varying vec3 vTrail;
varying float vGain;
void main() {
  #include <logdepthbuf_fragment>
  vec3 p = vTrail * gl_FragCoord.w;
  float u = mix(1.0, clamp((p.x + 0.45) / (p.z + 0.45), 0.0, 1.0), smoothstep(0.0, 1.0, p.z));
  float cap = p.x - clamp(p.x, 0.0, p.z);
  float d2 = p.y * p.y + cap * cap;
  float head2 = (p.x - p.z) * (p.x - p.z) + p.y * p.y;
  float flare = exp2(-6.5 * head2);
  float sheath = exp2(-7.0 * d2) * (0.25 + 0.75*u);
  float needle = exp2(-126.0 * d2 / (0.32 + u)) * u;
  vec3 col = vTint * (0.49 * sheath + 1.45 * flare + needle)
           + vec3(1.0, 0.95, 0.82) * (2.1 * needle + 0.75 * flare * flare);
  gl_FragColor = vec4(col, vGain * (1.0 - smoothstep(0.66, 1.0, d2)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class CombatTrails {
  readonly geometry = new THREE.InstancedBufferGeometry();
  readonly material = new THREE.ShaderMaterial({
    vertexShader: trailVert, fragmentShader: trailFrag, uniforms: { uFocal: { value: 640 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  readonly mesh = new THREE.Mesh(this.geometry, this.material);
  private heads: THREE.InstancedBufferAttribute;
  private tails: THREE.InstancedBufferAttribute;
  private tints: THREE.InstancedBufferAttribute;
  private count = 0;

  constructor(private capacity: number) {
    const channel = (name: string, stride: number) => {
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(stride * capacity), stride);
      attr.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute(name, attr);
      return attr;
    };
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,-1,0, 1,-1,0, 1,1,0, 0,1,0], 3));
    this.geometry.setIndex([0,1,2, 0,2,3]);
    this.heads = channel('aHead', 4);
    this.tails = channel('aTail', 4);
    this.tints = channel('aTint', 3);
    this.geometry.instanceCount = 0;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  begin(focal: number) {
    this.count = 0;
    this.material.uniforms.uFocal.value = Math.max(100, focal);
  }

  add(pos: THREE.Vector3, dir: THREE.Vector3, length: number, radius: number, color: THREE.Color, gain: number) {
    if (this.count >= this.capacity || gain < 0.01) return;
    const i = this.count++;
    this.heads.setXYZW(i, pos.x, pos.y, pos.z, radius);
    this.tails.setXYZW(i, pos.x - dir.x * length, pos.y - dir.y * length, pos.z - dir.z * length, gain);
    this.tints.setXYZ(i, color.r, color.g, color.b);
  }

  end() {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (!this.count) return;
    this.upload(this.heads);
    this.upload(this.tails);
    this.upload(this.tints);
  }

  private upload(attr: THREE.InstancedBufferAttribute) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, this.count * attr.itemSize);
    attr.needsUpdate = true;
  }
}
