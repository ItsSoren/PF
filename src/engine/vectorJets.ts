import * as THREE from 'three';
import type { RcsInput } from './types';

// A single draw for both engines and the eight directional jets. Shape and
// density vary along the flow. Shading is evaluated in each eye's view space.
export function vectorJets(parent:THREE.Group,mobile:boolean){
  const pos:number[]=[],axes:number[]=[],uv:number[]=[],idx:number[]=[];
  const sides=mobile?12:20,steps=mobile?8:14;
  function bell(x:number,y:number,z:number,dx:number,dy:number,dz:number,channel:number){
    const n=channel?6:sides,rows=channel?2:steps;
    for(let i=0;i<=rows;i++)for(let j=0;j<=n;j++){
      const v=pos.length/3;
      pos.push(x,y,z);
      axes.push(dx,dy,dz,channel);
      uv.push(j/n,i/rows);
      if(i<rows && j<n)idx.push(v,v+1,v+n+1,v+1,v+n+2,v+n+1);
    }
  }
  for(const s of [-1,1]){
    bell(s*1.885,-.018,4.27,0,0,1,0);
    bell(s*2.08,.06,-2.14,0,0,-1,1);
    bell(s*5.25,-.54,3.21,s,0,0,s<0?2:3);
    bell(s*2.65,.13,-.19,0,1,0,4);
    bell(s*2.65,-.508,-.2,0,-1,0,5);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute('aAxis',new THREE.Float32BufferAttribute(axes,4));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(idx);
  const power=new Float32Array(6),tint=new THREE.Color(),turn=new THREE.Vector2();
  const mat=new THREE.ShaderMaterial({
    uniforms:{uPower:{value:power},uTint:{value:tint},uTime:{value:0},uTurn:{value:turn}},
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      uniform float uPower[6];
      uniform vec2 uTurn;
      uniform float uTime;
      attribute vec4 aAxis;
      varying vec4 vJet;
      void main(){
        float mainDrive=1.0-step(0.5,aAxis.w);
        float p=uPower[int(aAxis.w)];
        float t=uv.y, a=uv.x*6.2831853;
        vec3 axis=aAxis.xyz;
        vec3 x=abs(axis.y)>.5 ? vec3(1.,0.,0.) : normalize(cross(vec3(0.,1.,0.),axis));
        vec3 r=x*cos(a)+cross(axis,x)*sin(a);
        float radius=mix(0.091,0.457,mainDrive)*(1.0-t*.92);
        radius*=1.0+.065*sin(t*24.-uTime*4.)*(1.0-t);
        float len=mix(0.24+p*1.92,2.56+p*5.40,mainDrive);
        vec3 point=position+axis*len*t+r*radius*step(0.002,p);
        point.xy+=uTurn*t*t*mainDrive;
        vec4 mv=modelViewMatrix*vec4(point,1.);
        float angle=max(0.,dot(normalize(normalMatrix*r),normalize(-mv.xyz)));
        vJet=vec4(t,angle,p,mainDrive);
        gl_Position=projectionMatrix*mv;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uTint;
      uniform float uTime;
      varying vec4 vJet;
      void main(){
        #include <logdepthbuf_fragment>
        float t=vJet.x;
        float shock=pow(max(0.,sin(23.*t+.07*sin(8.*uTime))),4.);
        float core=smoothstep(.22,.96,vJet.y);
        vec3 tint=mix(vec3(.24,.68,1.),uTint,vJet.w);
        vec3 c=mix(tint*1.5,vec3(1.,.98,.91),core*(.56+.44*shock));
        float a=(1.-t)*(1.-t)*(.045+.955*vJet.y)*clamp(vJet.z*2.+vJet.w*.53,0.,1.);
        gl_FragColor=vec4(c*(1.1+shock*.8),min(1.,a));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const jets=new THREE.Mesh(geo,mat);
  jets.name='Vector exhaust';
  jets.frustumCulled=false;
  jets.renderOrder=3;
  parent.add(jets);
  return {
    update(color:THREE.Color,drive:number,brake:number,r:RcsInput,time:number,vel?:{x:number;y:number}){
      tint.copy(color);
      power[0]=drive;
      power[1]=Math.max(0,brake,-r.forward);
      power[2]=Math.max(0,r.right,r.yaw*.58);
      power[3]=Math.max(0,-r.right,-r.yaw*.58);
      power[4]=Math.max(0,-r.up,-r.pitch*.54);
      power[5]=Math.max(0,r.up,r.pitch*.54);
      mat.uniforms.uTime.value=time;
      turn.set(vel?.y??0,-(vel?.x??0)).multiplyScalar(.62).clampLength(0,.63);
    },
    dispose(){geo.dispose();mat.dispose();}
  };
}
