import * as THREE from 'three';
import { HullKit } from './hullKit';
import { acquireAlloy } from './alloy';
import { detail } from './surfaceDetail';
import type { SpacecraftAssembly } from './shipBuilder';

// Dimensions in metres. -Z is forward. Each finish is one draw call.
// The central opening runs through the bow between two launch rails.
export function buildAurora(hostile=false,length=288):SpacecraftAssembly {
  const group=new THREE.Group(), shell=new HullKit(), lights=new HullKit(), jets=new HullKit();
  group.name=hostile?'Faucon de siège':'Aurore / escorte lourde';
  const bone=hostile?0x97a4b8:0xe6e1d1, steel=0x697b90, dark=0x18263a, seam=0x0b141f;
  const stripe=hostile?0x9a303e:0xf38b31, glass=hostile?0xff5947:0x58ddff;
  const lamp=0xffd790;
  const row=(x:number,y:number,z:number,n:number,spacing:number)=>{
    for(let i=0;i<n;i++)if(i%7!==3)lights.block(x,y,z+i*spacing,.31,.52,1.15,i%5?lamp:glass);
  };
  // Longitudinal keel, split bow, exposed equipment trench.
  shell.spine(0,[[-81,6,-6,3],[-42,15,-11,6],[24,21,-15,11],[87,20,-11,9],[116,12,-7,7]],steel,.36,dark);
  shell.spine(0,[[-59,3,-8,-4],[-14,8,-17,-8],[40,9,-21,-10],[91,5,-11,-6]],dark,.32,steel);
  shell.spine(0,[[-65,3,2,4],[-14,7,4,11],[38,8,7,15],[86,6,6,11]],bone,.29,steel);
  for(let i=0;i<9;i++){
    shell.block(0,8+i*.58,-36+8*i,8,.95,5.9,i===2?stripe:dark);
    lights.block(0,8.52+i*.58,-36+8*i,4,.09,.38,glass);
  }
  for(const s of [-1,1]){
    const x=s*15;
    const tip=hostile?-119:-144;
    shell.spine(x,[[tip,3,-2,2,-s*7],[-110,7,-4,4,-s*4],[-62,10,-8,8],[-18,12,-10,11],[27,14,-10,12],[88,9,-8,8],[110,7,-6,6]],bone,.32,steel);
    shell.spine(s*24,[[-93,1,-1,1,-s*6],[-29,5,-6,6],[35,9,-7,7],[79,6,-6,5]],dark,.25,seam);
    shell.spine(s*14,[[tip+2,1,1,2.4,-s*6],[-106,2,3.8,4.9,-s*3],[-64,2,7.5,8.7],[-25,3,10,11.8]],stripe);
    lights.block(s*5.2,0,-103,.48,.65,43,glass);
    for(let i=0;i<8;i++){
      const z=-24+i*12;
      const w=30+Math.min(i,5)*.8;
      shell.block(s*(w-4),0,z,9,10,11.4,seam);
      for(const h of [-1,1]){
        shell.block(s*(w-4),h*5,z,10,4,10.8,i===1||i===6?stripe:i%3===0?steel:bone);
      }
      row(s*(w+.62),.65,z-4,5,1.9);
      shell.block(s*(w+.7),-1.6,z,.6,.7,9,steel);
    }
    // Outrigger with a satin upper fairing and deep cut between engine banks.
    shell.blade(s,[21,0,17],[52,4,67],78,45,11,steel,dark);
    shell.spine(s*47,[[33,2,1,5,-s*8],[67,10,-4,12],[104,12,-8,12],[126,8,-6,9]],bone,.36,dark);
    shell.spine(s*47,[[61,2,11,12],[80,3,11,13],[104,3,11,13],[120,2,9,11]],stripe);
    shell.blade(s,[50,9,82],[62,hostile?38:29,119],34,13,4,steel,stripe,true);
    shell.blade(s,[49,-4,88],[56,-21,124],26,10,3,dark,bone,true);
    lights.block(s*62,hostile?38:29,125,1,.75,5,s<0?0xff4030:0x60ffc6);
    for(let i=0;i<5;i++)shell.block(s*47,11.8,69+i*6,16,1.2,2.2,i===0?stripe:steel);
    // Radiator fins and facing hangar mouths, readable from astern.
    for(let i=0;i<7;i++)shell.block(s*28,0,78+i*5,10,15,2.6,i%2?steel:dark);
    shell.block(s*26,0,112,17,14,12,steel);
    shell.block(s*26,0,118.2,14,9,1,seam);
    for(const sign of [-1,1]){
      lights.block(s*26,sign*4,118.9,13,.4,.32,glass);
      lights.block(s*26+sign*6.6,0,119,.44,7,.35,lamp);
    }
    // Casemates and paired gun barrels.
    for(const z of [-55,-15,26,70]){
      const y=z===-55?9:z===70?10:12;
      shell.block(x,y,z,10,3,11,dark);
      shell.block(x,y+2,z,7,2.6,8,steel);
      for(const k of [-1,1])shell.block(x+1.6*k,y+2,z-9,.95,1,14,bone);
    }
    for(const [cx,cy,z,r] of [[47,2,143,10],[11,1,135,9],[6,-10,123,4.6]]){
      const a=s*cx;
      shell.lathe(a,cy,[[z-31,r*.72],[z-22,r*1.14],[z-16,r*1.14],[z-14,r*.96],[z-8,r],[z-6,r*1.05],[z,r],[z,r*.82],[z-5,r*.68]],
        [steel,dark,stripe,dark,bone,steel,dark,seam],24,.2);
      lights.lathe(a,cy,[[z-12,r*1.02],[z-10,r*1.04]], [glass],24);
      jets.lathe(a,cy,[[z-4,r*.72],[z-.5,r*.45],[z,.001]],[glass,0xeaffff],24);
    }
  }
  // Stepped island, illuminated observation galleries, aerials and dorsal mast.
  shell.spine(0,[[9,3,9,14],[32,11,8,23],[58,10,8,26],[77,4,8,11]],steel,.27,dark);
  for(let j=0;j<3;j++){
    const y=22+j*4,w=15-j*2,z=40+j*5;
    shell.block(0,y,z,w*2,3.2,22,bone);
    shell.block(0,y+1.85,z,w*1.9,.8,20,seam);
    for(const s of [-1,1]){
      row(s*w*.96,y+1.9,z-8,9,2);
      lights.block(0,y+1.9,z+s*10.15,w*1.76,.6,.25,glass);
    }
  }
  shell.block(0,33,51,21,2.2,21,steel);
  for(const [x,h] of [[0,16],[-6,8],[6,11]]){
    shell.block(x,34+h/2,53,1.1,h,1.1,dark);
    lights.block(x,34+h,53,1.1,1.3,1.1,0xff4835);
  }
  const alloy=acquireAlloy();
  const hull=shell.mesh(detail(new THREE.MeshStandardMaterial({map:alloy.map,vertexColors:true,
    metalness:.39,roughness:.64,emissive:0x0a1019}),'plate',.7),'Blindage');
  const lamps=lights.mesh(new THREE.MeshBasicMaterial({vertexColors:true,color:new THREE.Color(2,2,2)}),'Coursives');
  const drives=jets.mesh(new THREE.MeshBasicMaterial({vertexColors:true}),'Propulsion');
  group.add(hull,lamps,drives);
  for(const part of [hull,lamps,drives])part.geometry.scale(length/287,length/287,length/287);
  return {group,updateThrusters(throttle,cruise){
    drives.material.color.setScalar(1.7+throttle*2.9+cruise*1.2);
  },dispose(){
    for(const part of [hull,lamps,drives]){part.geometry.dispose();part.material.dispose();}
    alloy.release();
  }};
}
