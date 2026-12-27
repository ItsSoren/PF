import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { detail } from './surfaceDetail';

// Integrate a quadratic density sphere up to the shaded surface. The two
// endpoints are clipped against the eye and the wall, so no depth copy,
// temporal jitter or march loop is required.
export function deckMetal(){
  const m=detail(new THREE.MeshStandardMaterial({roughness:.65,metalness:.39}),'deck',.63);
  m.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 eyeDir=normalize(vViewPosition);
      float rim=1.-clamp(dot(eyeDir,normal),0.,1.);
      outgoingLight+=vec3(.023,.055,.091)*rim*rim*rim;
      vec3 ray=(-eyeDir*mat3(viewMatrix));
      vec3 toCore=vec3(0.,-7.4,-15.92)-cameraPosition;
      float mid=dot(ray,toCore);
      float r2=max(0.,42.25-dot(toCore,toCore)+mid*mid);
      float halfPath=sqrt(r2);
      float startFog=clamp(-mid,-halfPath,halfPath);
      float endFog=clamp(length(vViewPosition)-mid,-halfPath,halfPath);
      float integral=(endFog-startFog)*(r2-(endFog*endFog+startFog*endFog+startFog*startFog)/3.);
      float mist=1.-exp(-.0014*max(integral,0.));
      outgoingLight=mix(outgoingLight,vec3(.055,.36,.66),mist);
      #include <opaque_fragment>
    `);
  };
  return m;
}

// One planar reflection for the polished central strip of the service deck.
// Outside geometry is in another scene and never enters this pass.
export function polishedLane(){
  const mirror=new Reflector(new THREE.PlaneGeometry(3.35,20),{
    textureWidth:384,textureHeight:256,multisample:0,clipBias:.001,
    shader:{
      name:'Service deck reflection',
      uniforms:{color:{value:null},tDiffuse:{value:null},textureMatrix:{value:null}},
      vertexShader:`
        #include <common>
        #include <logdepthbuf_pars_vertex>
        uniform mat4 textureMatrix;
        varying vec4 projected;
        varying vec3 glance;
        varying vec2 lane;
        void main(){
          lane=uv;
          projected=textureMatrix*vec4(position,1.);
          glance=cameraPosition-(modelMatrix*vec4(position,1.)).xyz;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader:`
        #include <common>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D tDiffuse;
        varying vec4 projected;
        varying vec3 glance;
        varying vec2 lane;
        void main(){
          #include <logdepthbuf_fragment>
          vec2 tc=projected.xy/max(projected.w,.00001);
          vec2 d=vec2(.002,.005);
          vec3 c=(texture2D(tDiffuse,tc+d).rgb+texture2D(tDiffuse,tc-d).rgb+
                  texture2D(tDiffuse,tc+vec2(-d.x,d.y)).rgb+texture2D(tDiffuse,tc+vec2(d.x,-d.y)).rgb)*.25;
          float f=1.-abs(normalize(glance).y);
          vec2 border=min(lane,1.-lane);
          float weight=smoothstep(0.,.04,min(border.x,border.y));
          gl_FragColor=vec4(c,weight*(.075+.34*f*f*f));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    }
  });
  const mat=mirror.material as THREE.ShaderMaterial;
  mat.transparent=true;mat.depthWrite=false;
  mirror.rotation.x=-Math.PI*.5;
  mirror.position.set(0,.009,-7);
  return mirror;
}
