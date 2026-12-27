import * as THREE from 'three';
import { HullKit } from './hullKit';
import { detail } from './surfaceDetail';
import { acquireAlloy } from './alloy';
import { engineOptics } from './engineOptics';
import type { SpacecraftAssembly } from './shipBuilder';

export const FLAGSHIP_METRES = 3200;

// Astérion. One metre per unit. Two separate forward hulls leave an open
// flight channel, with the armoured citadel and main engines aft of the docks.
export function buildFlagship(compact=false): SpacecraftAssembly {
  const group = new THREE.Group();
  group.name = 'Astérion · bâtiment de commandement';
  const frame = new HullKit(), skin = new HullKit(), lights = new HullKit();
  const cream=0xc6ceca, pearl=0xe6e1d3, grey=0x6a7987, steel=0x364459;
  const carbon=0x18202d, black=0x080f1c, red=0xc74920, copper=0xbf7741;
  const warm=0xffce81, blue=0x5bcaff, white=0xb6edff;
  const ports: { x:number; y:number; z:number; radius:number }[]=[];
  // Each window is two triangles. No cloned materials or point lights per deck.
  function portsAlong(s:number,x:number,y:number,z:number,length:number,n:number,tint:number) {
    for(let i=0;i<n;i++) {
      if ((17*i+Math.round(y))%9===1) continue;
      const a=z+length*i/n, b=a+Math.min(length/n*.65,9), k=s*x;
      lights.face([k,y,a],[k,y+3,a],[k,y+3,b],[k,y,b],i%6 ? tint : white);
    }
  }
  frame.spine(0,[[-690,53,-44,8],[-315,159,-88,59],[35,199,-118,110],
    [635,227,-129,146],[1180,210,-85,118],[1390,154,-65,86]],steel,.3,carbon);
  frame.spine(0,[[-310,35,-84,-28],[310,95,-191,-58],[801,76,-195,-81],
    [1090,48,-136,-58],[1190,25,-105,-53]],grey,.35,carbon);
  frame.spine(0,[[-80,20,69,101],[283,82,81,170],[734,104,96,189],
    [1030,70,95,162],[1190,48,87,121]],cream,.32,steel);
  for(const s of [-1,1]) {
    // Offset, chamfered knife bows, with continuous orange recognition stripes.
    const x=150*s;
    frame.spine(x,[[-1600,12,-24,13,-s*44],[-1525,34,-53,38,-s*39],
      [-1170,69,-65,74,-s*24],[-705,84,-74,96],[-95,113,-97,121],
      [360,114,-91,137],[870,99,-76,127],[1200,68,-65,80]],cream,.24,steel);
    frame.spine(x,[[-1580,5,0,22,-s*45],[-1510,9,26,43,-s*39],
      [-1170,16,67,82,-s*24],[-705,17,88,103],[-130,22,105,126]],red);
    frame.spine(s*113,[[-1530,6,-36,-13],[-1170,18,-87,-41],
      [-630,25,-108,-42],[-320,25,-89,-42]],steel,.25,carbon);
    for(let i=0;i<8;i++){
      const z=-1460+i*94;
      skin.block(s*107,51+i*6.9,z,22,8,47, i<2?red:grey);
      lights.block(s*72,-6,z,7,5,48,blue);
    }
    // A horizontal recess protected by a continuous upper and lower belt.
    // These portals open outwards, keeping the decks readable against space.
    for(let i=0;i<13;i++){
      const z=-1100+i*146;
      const w=198+Math.min(i*10,74);
      const h=57+Math.min(43,i*5);
      const accent=i===2 || i===3 || i===11;
      frame.block(s*(w-47),0,z,104,h*1.52,144,carbon);
      for(const d of [-1,1]){
        const y=d*h*.75;
        frame.spine(s*(w-36),[[z-71,36,y-14,y+14],[z-53,60,y-23,y+23],
          [z+58,62,y-22,y+22],[z+71,47,y-15,y+15]],accent?red:i%4===0?grey:cream,.36,accent?red:grey);
        skin.block(s*(w+27),y,z,5,13,87,steel);
        skin.block(s*(w+30),y+2,z,2,2,77,accent?cream:carbon);
      }
      frame.block(s*(w+9),1,z,12,56,119,black);
      for(const j of [-1,1]){
        skin.block(s*(w+19),j*27,z,15,7,124,grey);
        lights.block(s*(w+20),j*22,z,3,3,103,i%4===0?warm:blue);
      }
      skin.block(s*(w+14),0,z-66,28,2*h,9,steel);
      portsAlong(s,w+16,-4,z-51,100,compact?5:10,warm);
      if(!compact) portsAlong(s,w+16,8,z-52,103,13,blue);
      // Sloped gantry from the flight deck to the side armour.
      if(i%3===0) {
        frame.blade(s,[w,-h,z-54],[w+52,h,z+3],28,16,12,grey,cream,true);
        lights.block(s*(w+52),h,z+14,6,6,12,warm);
      }
    }
    // Exposed outboard turbine pylons, clear gaps between booms.
    frame.blade(s,[161,0,130],[422,-36,780],703,468,113,steel,carbon);
    frame.blade(s,[213,36,320],[415,2,760],280,183,28,cream,red);
    frame.spine(s*403,[[442,18,-20,35,-s*87],[737,65,-72,74,-s*34],
      [914,92,-94,112],[1303,91,-106,114],[1451,65,-81,77]],cream,.32,steel);
    frame.spine(s*403,[[742,6,60,78,-s*34],[934,19,104,124],
      [1298,22,111,126],[1401,11,83,98]],red);
    frame.blade(s,[417,49,854],[521,268,1299],370,104,42,steel,red,true);
    frame.blade(s,[413,-56,1004],[466,-242,1354],271,74,27,grey,cream,true);
    lights.block(s*521,269,1382,7,7,42,s<0?0xff3926:0x5dffc1);
    for(let i=0;i<8;i++){
      const z=937+i*47;
      skin.block(s*476,11,z,56,125,39,i===4?red:steel);
      skin.block(s*505,11,z,9,97,30,carbon);
      lights.block(s*511,15,z,4,72,5,i%3 ? blue : warm);
      skin.block(s*269,0,794+i*49,94,189,29,i%3 ? grey : carbon);
    }
    // Battery cupolas with paired rails and dark muzzle brakes.
    for(let i=0;i<6;i++) {
      const z=-561+i*185, y=99+Math.min(39,i*9);
      frame.block(s*153,y,z,89,29,115,carbon);
      skin.spine(s*153,[[z-52,26,y+4,y+29],[z+12,39,y+6,y+44],[z+47,27,y+4,y+32]],grey,.33,steel);
      for(const k of [-1,1]) {
        skin.block(s*153+k*14,y+27,z-91,9,10,113,cream);
        skin.block(s*153+k*14,y+27,z-141,12,14,22,carbon);
      }
    }
    for(const [cx,y,z,r] of [[402,0,1600,86],[118,22,1510,93],[218,-42,1390,52],[61,-82,1440,47]]) {
      const a=s*cx;
      frame.lathe(a,y,[[z-r*3.1,r*.82],[z-r*2.35,r*1.12],[z-r*1.98,r*1.14],
        [z-r*1.75,r*.96],[z-r*.94,r*1.06],[z-r*.71,r*1.09],[z-r*.35,r],
        [z,r*1.03],[z,r*.85],[z-r*.45,r*.69]], [steel,grey,red,carbon,cream,grey,steel,grey,black],20,.19);
      lights.lathe(a,y,[[z-r*1.6,r*1.04],[z-r*1.45,r*1.08]],[blue],20);
      lights.lathe(a,y,[[z-r*.39,r*.71],[z-r*.15,r*.38],[z-r*.11,.01]],[blue,white],20);
      ports.push({x:a,y,z:z+2,radius:r*3.45});
    }
  }
  // An off-axis stepped command island. Floors carry continuous strips at range
  // with individual cabin windows on the closer decks.
  frame.spine(0,[[237,38,141,178],[490,89,146,238],[749,84,153,264],
    [949,61,124,196],[1051,33,107,148]],steel,.25,carbon);
  for(let i=0;i<5;i++){
    const y=235+23*i, z=629+29*i, w=143-16*i, len=292-28*i;
    frame.block(0,y,z,2*w,18,len,i===3?red:pearl);
    frame.block(0,y+11,z,w*1.92,7,len-10,black);
    for(const s of [-1,1]){
      portsAlong(s,w*.96+1,y+10,z-len*.45,len*.91,compact?10:21,warm);
      lights.block(0,y+11,z+s*(len*.5-3),1.69*w,3,5,i===4?blue:warm);
    }
  }
  for(const [x,z,h] of [[0,793,142],[-36,810,59],[37,780,85],[-60,738,42]]){
    skin.block(x,331+h*.5,z,8,h,9,steel);
    skin.block(x,336+h*.61,z,29,4,9,copper);
    lights.block(x,331+h,z,6,9,6,0xff4630);
  }
  const alloy=acquireAlloy();
  const mat=detail(new THREE.MeshStandardMaterial({map:alloy.map,vertexColors:true,
    metalness:.37,roughness:.65,emissive:0x070b12}),'plate',.64);
  const hull=frame.mesh(mat,'Cuirasse'), fittings=skin.mesh(mat,'Batteries et renforts');
  for(const m of [hull,fittings]) {
    const uv=m.geometry.getAttribute('uv');
    for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)/38,uv.getY(i)/38);
  }
  const lamps=lights.mesh(new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,
    color:new THREE.Color(2.5,2.5,2.5)}),'Ponts habités');
  group.add(hull,fittings,lamps);
  const tint=new THREE.Color(blue);
  const optics=engineOptics(group,ports,tint);
  return {group,updateThrusters(throttle,cruise){
    optics.update(tint,throttle+cruise);
  },dispose(){
    optics.dispose();
    for(const m of [hull,fittings,lamps])m.geometry.dispose();
    mat.dispose(); lamps.material.dispose(); alloy.release();
  }};
}
