import * as THREE from 'three';

type Nozzle = { x: number; y: number; z: number; radius: number };

// All the optical cores on a hull use one indexed mesh, including custom cruisers.
// Each eye projects its own aperture. The actual engine plume remains 3D.
export function engineOptics(parent: THREE.Group, ports: Nozzle[], tint: THREE.Color) {
  const pos: number[] = [], corners: number[] = [], indices: number[] = [];
  for (const p of ports) {
    const k = pos.length / 3;
    for (let i = 0; i < 4; i++) {
      pos.push(p.x, p.y, p.z);
      corners.push(i & 1 ? 1 : -1, i & 2 ? 1 : -1, p.radius);
    }
    indices.push(k, k+1, k+2, k+2, k+1, k+3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aCorner', new THREE.Float32BufferAttribute(corners, 3));
  geo.setIndex(indices);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTint: { value: tint.clone() }, uDrive: { value: 0.18 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 aCorner;
      uniform float uDrive;
      varying vec2 vCoord;
      varying float vFacing;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position,1.0);
        vec3 axis = normalize(modelViewMatrix[2].xyz);
        vFacing = smoothstep(-0.15,0.87,dot(axis,normalize(-mv.xyz)));
        vCoord = aCorner.xy * vec2(2.1,1.0);
        float size = aCorner.z * length(modelViewMatrix[0].xyz);
        mv.xy += vCoord * size * (1.0 + uDrive * 0.28);
        gl_Position = projectionMatrix * mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uDrive;
      uniform vec3 uTint;
      varying vec2 vCoord;
      varying float vFacing;
      void main() {
        #include <logdepthbuf_fragment>
        float d = dot(vCoord,vCoord);
        float disk = 1.0-smoothstep(0.002,0.029,d);
        float heat = exp2(-d*17.0);
        float halo = exp2(-d*7.2);
        float line = exp2(-abs(vCoord.y)*48.0-vCoord.x*vCoord.x*1.7);
        vec3 hot = mix(vec3(1.0,0.56,0.24),vec3(0.72,0.92,1.0),uDrive);
        vec3 light = hot*(disk*1.3+heat*0.56)+uTint*(halo*0.63+line*0.51);
        float strength = (0.08+0.92*vFacing)*(0.59+0.41*uDrive);
        float mask = clamp(disk+heat*0.76+halo*0.55+line*0.58,0.0,1.0);
        gl_FragColor = vec4(light,mask*strength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true, depthTest: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Mesh(geo, mat);
  glow.name = 'Engine apertures';
  glow.frustumCulled = false;
  glow.visible = ports.length > 0;
  glow.renderOrder = 4;
  parent.add(glow);
  return {
    update(color: THREE.Color, power: number) {
      mat.uniforms.uTint.value.copy(color);
      mat.uniforms.uDrive.value = Math.min(1, power);
    },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}
