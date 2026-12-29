import { deckMetal, polishedLane } from './deckLight';
import { detail } from './surfaceDetail';
import * as THREE from 'three';
import { DeckWalk } from './deckWalk';
import { HullKit } from './hullKit';
import type { CombatTelemetry } from './types';

const ink=0x101824, steel=0x364557, pewter=0x728396, ivory=0xb6c1ca;
const white=0xe6fbff, blue=0x4edaff, amber=0xffac43, orange=0xf16a28;
type Piece={matrix:THREE.Matrix4; color:number};

// Boxes are instanced by finish, never by individual panel or instrument.
function fittings(parent:THREE.Object3D) {
  const shells:Piece[]=[],lamps:Piece[]=[];
  const tmp=new THREE.Object3D();
  function box(x:number,y:number,z:number,w:number,h:number,l:number,c:number,
    lit=false,rx=0,ry=0,rz=0){
    tmp.position.set(x,y,z);
    tmp.scale.set(w,h,l);
    tmp.rotation.set(rx,ry,rz);
    tmp.updateMatrix();
    (lit?lamps:shells).push({matrix:tmp.matrix.clone(),color:c});
  }
  function finish(){
    for(const parts of [shells,lamps]){
      if(!parts.length) continue;
      const material=parts===lamps?new THREE.MeshBasicMaterial({toneMapped:false}):
        deckMetal();
      const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(),material,parts.length);
      const color=new THREE.Color();
      parts.forEach((v,i)=>{mesh.setMatrixAt(i,v.matrix);mesh.setColorAt(i,color.set(v.color).multiplyScalar(parts===lamps && (v.color===amber || v.color===blue || v.color===white)?2.4:1));});
      mesh.computeBoundingSphere();
      parent.add(mesh);
    }
  }
  return {box,finish};
}

function screen(parent:THREE.Object3D,x:number,y:number,z:number,w:number,h:number,back=false){
  const canvas=document.createElement('canvas');
  canvas.width=512; canvas.height=Math.round(512*h/w);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.minFilter=THREE.LinearFilter;
  texture.generateMipmaps=false;
  const panel=new THREE.Mesh(new THREE.PlaneGeometry(w,h),
    new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
  panel.position.set(x,y,z);
  if(back)panel.rotation.y=Math.PI;
  parent.add(panel);
  const ctx=canvas.getContext('2d')!;
  return (title:string,caption:string,hot=false)=>{
    const H=canvas.height;
    ctx.fillStyle='#061521';ctx.fillRect(0,0,512,H);
    ctx.fillStyle=hot?'#ffae46':'#63e5ff';ctx.fillRect(0,0,6,H);
    ctx.font='bold '+Math.floor(H*.19)+'px monospace';
    ctx.fillText(caption,24,H*.31,464);
    ctx.fillStyle='#e7f6ff';ctx.font='bold '+Math.floor(H*.42)+'px sans-serif';
    ctx.fillText(title,21,H*.83,465);
    texture.needsUpdate=true;
  };
}

function buildDeck(parent:THREE.Group,lower:boolean){
  const {box,finish}=fittings(parent);
  const width=lower?12:5.8, end=lower?-18:-8, H=lower?8:4.7;
  const accent=lower?amber:blue;
  const length=4-end;
  box(0,-.17,(end+4)/2,width*2,.3,length,ink);
  box(0,H,(end+4)/2,width*2,.24,length,steel);
  // Overlapping service plates, recessed lanes, floor lights and canopy ribs
  for(let z=end+1;z<4;z+=2) {
    box(0,-.045,z,3.8,.09,1.975,z%4===1?0x465668:0x374458);
    for(const s of [-1,1]){
      box(s*(width+2)/2,-.045,z,width-2.04,.09,1.96,steel);
      box(s*1.72,.006,z,.04,.012,1.87,pewter);
      box(s*1.81,.012,z-.52,.044,.014,.61,accent,true);
      box(s*width,H*.5,z,.28,H,1.96,steel);
      box(s*width*.63,H-.15,z,.44,.28,2.01,ink);
      box(s*1.58,H-.18,z,.13,.09,1.65,white,true);
      box(s*1.1,H-.16,z,.12,.23,2,pewter);
      if(Math.abs(z%4)!==1)continue;
      box(s*(width-.22),H*.5,z,.56,H,.38,ink);
      box(s*(width-.86),H-.95,z,.58,2.4,.4,pewter,false,0,0,s*.76);
      box(s*(width-.42),1.25,z,.15,1.76,.46,accent,true);
    }
  }
  // Twin walkways converge on a single pressure tunnel to the elevator.
  for(const s of [-1,1]){
    box(s*(width+1.65)/2,H*.5,4,width-1.65,H,.34,steel);
    box(s*1.7,1.6,4,.28,3.2,.64,pewter);
    box(s*1.53,1.6,4,.04,2.85,.32,accent,true);
  }
  box(0,(H+3.1)/2,4,3.5,H-3.1,.48,ink);
  screen(parent,0,3.49,4.27,2.8,.63,true)('ASCENSEUR',lower?'02    /    VERS PASSERELLE':'01    /    VERS HANGAR',lower);
  box(0,-.11,8,3.6,.2,8.35,ink);
  box(0,3.23,8,3.6,.25,8.35,steel);
  for(let j=0;j<6;j++){
    const z=4.66+j*1.33;
    box(0,-.042,z,3.28,.08,1.29,steel);
    box(0,3.04,z,1.4,.07,.17,white,true);
    for(const s of [-1,1]){
      box(s*1.73,1.62,z,.22,3.25,1.35,pewter);
      box(s*1.58,1.42,z,.17,2.64,1.11,ink);
      box(s*1.48,1.46,z,.08,2,1.04,steel);
      box(s*1.43,.44,z,.055,.064,1.05,accent,true);
      box(s*1.44,2.79,z,.34,1,.15,ink,false,0,0,-s*.68);
      box(s*.25,.008,z,.54,.014,.075,accent,true,0,s*.55);
    }
  }
  if(!lower){
    // Open forward glazing reveals the actual current system and ships outside.
    box(0,.37,-8,12,.82,.4,steel);
    box(0,4.27,-8,12,.94,.46,ink);
    box(0,.85,-7.86,11.8,.034,.055,blue,true);
    for(let i=-2;i<=2;i++) if(i){
      box(i*2.52,2.3,-7.99,.23,3.36,.42,ink,false,0,0,-i*.105);
      box(i*2.52,2.3,-7.75,.066,3.36,.04,pewter,false,0,0,-i*.105);
    }
    for(const s of [-1,1]){
      // Paired recessed stations with illuminated key matrices and jump seats
      for(const z of [-5.7,-2.5,1.12]){
        const x=s*3.48;
        box(x,.48,z,2.33,.96,.96,ink);
        box(x,.99,z,2.72,.11,1.37,pewter);
        box(x,1.32,z-.46,2.6,.69,.19,ink,false,-.19);
        box(x,1.33,z-.34,2.38,.49,.032,0x0b3049,true,-.19);
        for(let i=0;i<17;i++){
          const h=.07+.24*Math.abs(Math.sin(i*3.74+z));
          box(x-1+i*.12,1.13+h/2,z-.26,.065,h,.015,i%6?blue:amber,true,-.19);
          box(x-1+i*.12,1.06,z+.29,.076,.022,.09,i%4?blue:amber,true);
        }
        box(x,.36,z+1.15,.42,.7,.52,ink);
        box(x,.66,z+1.15,.99,.22,.93,steel);
        box(x,1.08,z+1.56,1.02,1.2,.24,ink,false,.14);
        box(x,1.24,z+1.7,.67,.085,.05,blue,true);
        box(x,1.75,z+1.67,.66,.29,.28,steel);
      }
    }
    box(0,.49,-6.8,3.9,.98,.91,ink);
    box(0,1.08,-6.8,4.13,.25,.83,steel);
    box(0,1.31,-6.45,3.24,.42,.18,ink);
    box(0,.62,-6.29,3.6,.025,.05,blue,true);
    screen(parent,0,3.12,3.67,2.9,.6)('PASSERELLE','01    /    COMMANDEMENT');
  }else{
    box(0,4,-18,24,8,.35,ink);
    for(const s of [-1,1]){
      // Floor markings wrap the pads, leaving the central service lane free.
      for(const x of [2.4,10.7]) box(s*x,.026,0,.065,.03,10.7,amber,true);
      for(const z of [-5.4,5.4]) box(s*6.55,.026,z,8.3,.03,.065,amber,true);
      for(let j=0;j<22;j++)box(s*(2.7+j*.365),.026,-5.75,.15,.025,.47,0xeba239,false,0,.46);
      box(s*6.6,2.52,-8,8.48,5,.44,0x02070c,true);
      box(s*6.6,5.08,-7.7,8.7,.09,.2,amber,true);
      for(const edge of [-1,1]){
        box(s*6.6+edge*4.29,2.46,-7.71,.16,5.1,.22,orange);
        for(let i=0;i<6;i++)box(s*6.6+edge*4.29,.4+i*.77,-7.58,.08,.28,.05,white,true);
      }
      for(let j=0;j<6;j++){
        box(s*(4.1+j*1.26),4,-16.9,.8,8,.85,steel);
        box(s*(4.1+j*1.26),3.7,-16.44,.18,5.4,.14,j%2?blue:amber,true);
      }
      box(s*3.27,3.7,-14.8,.84,7.4,1,steel);
      box(s*3.27,3.7,-14.22,.13,5.82,.15,amber,true);
      box(s*6.9,5.9,1,9.7,.4,.55,steel);
      box(s*6.9,5.66,1,6.45,.07,.33,white,true);
    }
    box(0,.54,-13.1,6.3,1,.34,ink);
    box(0,1.06,-13.1,6.3,.06,.36,amber,true);
    box(0,6.25,-13.95,6.8,1.34,.4,steel);
    screen(parent,0,6.27,-13.72,5.1,1.08)('RÉACTEUR','03    /    DISTRIBUTION',true);
    screen(parent,0,3.84,3.69,3.25,.78)('HANGAR','02    /    GROUPE AÉRIEN',true);
  }
  finish();
}

// A low-cost display model. Both docked aircraft share geometry and material.
function interceptor(){
  const kit=new HullKit();
  kit.spine(0,[[-4.8,.16,.98,1.15],[-1.42,.84,.61,1.61],[1.2,.93,.58,1.68],[3.3,.73,.68,1.41]],ivory);
  kit.spine(0,[[-2.2,.24,1.19,1.29],[-1,.54,1.31,2.09],[.12,.51,1.43,2.16],[.73,.46,1.43,1.61]],0x11324c);
  for(const s of [-1,1]){
    kit.blade(s,[.48,1,-2.1],[3.8,1.25,1.28],5.1,1.54,.46,pewter,orange);
    kit.blade(s,[1.34,1.31,1.27],[2.12,2.86,2.71],2,.58,.19,steel,orange,true);
    kit.lathe(s*1.17,1.18,[[-1,.28],[.22,.64],[2.7,.62],[3.53,.48],[3.53,.36],[3.01,.31]],[steel,ivory,steel,pewter,ink],12);
    kit.block(s*1.23,.39,1,.28,.77,.39,steel);
    kit.block(s*1.23,.09,1,.45,.17,.81,ink);
    kit.block(s*3.4,1.29,2.1,.16,.19,2.24,orange);
  }
  return kit.mesh(detail(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.32,roughness:.45}),'plate'),'Interceptor');
}

export class ShipInterior extends DeckWalk {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(72,1,.035,80);
  private bridge=new THREE.Group();
  private service=new THREE.Group();
  private lift=new THREE.Group();
  private core=new THREE.Group();
  private shutters:THREE.Mesh[]=[];
  private aircraft:THREE.Mesh[]=[];
  private panel:ReturnType<typeof screen>;
  private lastReadout='';
  private lastPower='';
  private enginePanel:ReturnType<typeof screen>;
  private reactorLight=new THREE.PointLight(0x43ccff,52,15);
  demoLaunch=false;
  demoPower={weapons:34,shields:33,engines:33};
  private serviceBuilt=false;
  private lane?:ReturnType<typeof polishedLane>;
  constructor(readonly simulation:boolean,reduced:boolean,private reflections=false){
    super(reduced);
    this.scene.add(this.bridge,this.service,this.lift,new THREE.HemisphereLight(0xe3f2ff,0x6982a5,1.56));
    const key=new THREE.DirectionalLight(0xffead5,2.16);
    key.position.set(6,10,-8);
    this.scene.add(key);
    this.service.position.y=-11;
    buildDeck(this.bridge,false);
    this.panel=screen(this.bridge,0,1.32,-6.345,3.1,.39);
    this.enginePanel=screen(this.service,0,.59,-12.91,2.46,.51);
    const {box,finish}=fittings(this.lift);
    box(0,-.13,14,3.6,.25,4.15,pewter);
    box(0,3.22,14,3.6,.25,4.15,steel);
    box(0,1.6,16,3.6,3.2,.36,ink);
    box(0,3.06,14,1.8,.05,1.4,white,true);
    screen(this.lift,0,1.78,15.78,2.4,.64,true)('ASCENSEUR','01    ↕    02',true);
    for(const s of [-1,1]){
      box(s*1.74,1.6,14,.32,3.2,4.12,steel);
      box(s*1.54,1.6,15.58,.09,3,.12,amber,true);
      box(s*1.56,1,14,.11,.08,3.82,pewter);
      const door=new THREE.Mesh(new THREE.BoxGeometry(1.8,3.24,.13),new THREE.MeshStandardMaterial({color:steel}));
      door.position.set(s*2.7,1.61,12.12);
      this.shutters.push(door);this.lift.add(door);
    }
    finish();
  }
  addVrSigns(){
    screen(this.bridge,0,.85,-6.24,3.2,.38)('B   /   REPRENDRE LES COMMANDES','ASCENSEUR À L’ARRIÈRE    ·    STICK GAUCHE POUR MARCHER');
    screen(this.lift,0,1.78,15.75,2.4,.65,true)('A   /   CHANGER DE PONT','01  PASSERELLE    ·    02  HANGAR ET RÉACTEUR');
    screen(this.service,0,2.64,-12.9,2.45,.42)('B   /   RETOUR AU SIÈGE','02   /   RÉACTEUR');
  }
  private fitService(){
    buildDeck(this.service,true);
    if(this.reflections){
      this.lane=polishedLane();
      this.service.add(this.lane);
    }
    this.service.add(this.core,this.reactorLight);
    this.core.position.set(0,3.6,-15.92);
    this.reactorLight.position.set(0,3.4,-12.45);
    const tube=new THREE.Mesh(new THREE.CylinderGeometry(1.22,1.22,7.2,24),
      new THREE.MeshBasicMaterial({color:new THREE.Color(.46,2.65,4.2)}));
    this.core.add(tube);
    const {box,finish}=fittings(this.core);
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8;
      box(1.48*Math.sin(a),0,1.48*Math.cos(a),.31,7,.28,steel,false,0,a);
      for(const y of [-2.26,0,2.26]){
        box(1.63*Math.sin(a),y,1.63*Math.cos(a),.69,.55,.42,ink,false,0,a);
        box(1.86*Math.sin(a),y,1.86*Math.cos(a),.62,.08,.08,amber,true,0,a);
      }
    }
    finish();
    const fighter=interceptor();
    for(const side of [-1,1]){
      const ship=side===1?fighter:fighter.clone();
      ship.position.set(6.6*side,0,0);
      ship.rotation.y=0;
      this.aircraft.push(ship);this.service.add(ship);
    }
    this.serviceBuilt=true;
  }
  update(dt:number,aspect:number,combat:CombatTelemetry|null,system:string){
    this.step(dt);
    if((this.lower||this.travel) && !this.serviceBuilt)this.fitService();
    this.lift.position.y=this.floor;
    this.bridge.visible=this.floor>-.02;
    this.service.visible=this.floor< -10.98;
    this.shutters.forEach((d,i)=>d.position.x=(i?1:-1)*(2.7-1.8*this.shutter));
    if(this.service.visible){
      this.core.rotation.y+=dt*(this.reduced?0:.32);
      this.reactorLight.intensity=55+Math.sin(this.core.rotation.y*9)*6;
      this.aircraft.forEach((m,i)=>{
        const docked=this.simulation ? !this.demoLaunch : i<(combat?.dockedFighterCount??0);
        const target=docked ? 0 : -12;
        m.position.z+=this.reduced ? target-m.position.z : THREE.MathUtils.clamp(target-m.position.z,-dt*9,dt*7);
        m.position.y=Math.min(.65,Math.abs(m.position.z)*.32);
        m.visible=m.position.z>-11.85;
      });
      const p=this.simulation?this.demoPower:combat?.powerAllocation;
      this.reactorLight.color.set((p?.weapons??0)>50 ? 0xff7946 : (p?.engines??0)>50 ? 0x7affbb : 0x43ccff);
      const label=('ARM '+(p?.weapons??34)+'   BCL '+(p?.shields??33)+'   MOT '+(p?.engines??33));
      if(label!==this.lastPower){this.enginePanel(label,'RÉPARTITION    /    %',true);this.lastPower=label;}
    }
    const label=system.toUpperCase()+'    /    '+(this.simulation?'SIM':Math.ceil(combat?.hull??0)+' PV');
    if(label!==this.lastReadout){this.panel(label,'ASTRAEA    /    NAVIGATION');this.lastReadout=label;}
    if(this.camera.aspect!==aspect){
      this.camera.aspect=aspect;
      this.camera.fov=aspect<.8?87:72;
      this.camera.updateProjectionMatrix();
    }
    this.camera.position.set(this.x,this.eye,this.z);
    this.camera.rotation.set(this.pitch,this.yaw,0,'YXZ');
    this.camera.updateMatrixWorld();
  }
  dispose(){
    if(this.lane){
      this.lane.removeFromParent();
      this.lane.geometry.dispose();
      this.lane.dispose();
      this.lane=undefined;
    }
    const seen=new Set<THREE.BufferGeometry|THREE.Material|THREE.Texture>();
    this.scene.traverse(obj=>{
      if(!(obj instanceof THREE.Mesh)) return;
      if(obj instanceof THREE.InstancedMesh)obj.dispose();
      seen.add(obj.geometry);
      for(const m of Array.isArray(obj.material)?obj.material:[obj.material]){
        if(m.map)seen.add(m.map);
        seen.add(m);
      }
    });
    seen.forEach(item=>item.dispose());
    this.scene.clear();
  }
}
