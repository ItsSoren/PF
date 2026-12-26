import * as THREE from 'three';

const capacity = 360;

// Small non-mineable fragments in the same lane as the large, interactive rocks.
// Shrink well before the pilot reaches them and keep the field fixed in world space.
export class BeltFragments {
  readonly sun = new THREE.Vector3(1, 0, 0);
  readonly mesh: THREE.InstancedMesh<THREE.IcosahedronGeometry, THREE.ShaderMaterial>;
  private available = 0;
  private limit = capacity;

  constructor() {
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const points = geo.getAttribute('position');
    for (let i=0; i<points.count; i++) {
      const x=points.getX(i), y=points.getY(i), z=points.getZ(i);
      const r=0.93+0.12*Math.sin(5*x+3*y)+0.085*Math.cos(8*y-5*z);
      points.setXYZ(i, r*x, r*y, r*z);
    }
    geo.computeVertexNormals();
    const mat = new THREE.ShaderMaterial({
      uniforms: { uSun: { value: this.sun } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform vec3 uSun;
        varying vec3 vRock;
        void main() {
          vec3 center = instanceMatrix[3].xyz;
          vec3 eye = cameraPosition - (modelMatrix * vec4(center, 1.0)).xyz;
          float d = length(eye);
          float fade = smoothstep(100.0,320.0,d) * (1.0 - smoothstep(3200.0,5200.0,d));
          mat3 axes = mat3(instanceMatrix);
          vec3 n = normalize(axes * (normal / vec3(dot(axes[0],axes[0]), dot(axes[1],axes[1]), dot(axes[2],axes[2]))));
          float diffuse = max(0.0,dot(n,uSun));
          float rim = 1.0 - max(0.0,dot(n,eye/max(1.0,d)));
          vRock = vec3(0.016,0.023,0.039) + vec3(0.32,0.34,0.36)*diffuse
              + vec3(0.085,0.13,0.20)*rim*rim*max(0.0, -dot(n,uSun));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(center + axes * position * fade, 1.0);
          #include <logdepthbuf_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_fragment>
        varying vec3 vRock;
        void main() {
          #include <logdepthbuf_fragment>
          gl_FragColor = vec4(vRock,1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new THREE.InstancedMesh(geo,mat,capacity);
    this.mesh.name = 'Orbital scree';
    this.mesh.visible = false;
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  budget(eco: boolean, mobile: boolean, quality: number) {
    this.limit = eco ? 48 : mobile || quality < 0.5 ? 108 : quality < 0.9 ? 224 : capacity;
    this.mesh.count = Math.min(this.limit,this.available);
  }

  populate(origin: THREE.Vector3, forward: THREE.Vector3, seed: number, ring: boolean) {
    let state = seed >>> 0;
    const random = () => {
      state = (Math.imul(state,1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const f = forward.clone().normalize();
    if (ring) f.y = 0;
    if (f.lengthSq()<0.001) f.set(0,0,-1);
    f.normalize();
    const right = new THREE.Vector3().crossVectors(f,Math.abs(f.y)>0.98 ? new THREE.Vector3(1,0,0) : new THREE.Vector3(0,1,0)).normalize();
    const up = new THREE.Vector3().crossVectors(right,f);
    const rock = new THREE.Object3D();
    this.mesh.position.copy(origin);
    for(let i=0; i<capacity; i++) {
      // Broken, inclined lanes at several depths, with negative space along the flight path.
      const along = (random()*2-1)*1.32;
      const depth = 520 + 2150*random();
      const lane = i%3;
      const height = (lane-1)*0.13 + (random()+random()-1)*(ring ? 0.08 : 0.24);
      const cross = height + (ring ? 0 : along*0.22+Math.sin(along*6+lane)*0.05);
      rock.position.copy(f).multiplyScalar(depth).addScaledVector(right,along*depth).addScaledVector(up,cross*depth);
      const s = 1.4 + Math.pow(random(),3)*10.2;
      rock.scale.set(s*(0.78+random()*0.72),s*(0.52+random()*0.42),s);
      rock.rotation.set(random()*6.28,random()*6.28,random()*6.28);
      rock.updateMatrix();
      this.mesh.setMatrixAt(i,rock.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.available = capacity;
    this.mesh.count = this.limit;
    this.mesh.visible = true;
  }

  clear() {
    this.mesh.visible = false;
    this.mesh.count = this.available = 0;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.dispose();
  }
}
