import * as THREE from 'three';
import type { CombatTelemetry, FlightTelemetry } from './types';
import { HullKit } from './hullKit';
import { paintInstrument } from './instruments';
import type { XrFlightInput } from './webXrCockpit';

const labels = ['CIBLE', 'ARME', 'MISSILE', 'FREIN', 'BOOST', 'POURSUITE'] as const;
const neutral = 0xacdbeb;
const cyan = 0x63e5ff;

const seatUp=new THREE.Vector3(0,1,0);
const warning=0xffac5a;
const keyY=-.293, keyZ=-.451, tilt=-.56;
const keyPlane=new THREE.Matrix4().makeRotationX(tilt).setPosition(0,keyY,keyZ);
const keyInverse=keyPlane.clone().invert();
const gripShape= (n:number) => Math.sign(n)*Math.min(1,Math.abs(n));
function legends(){
  const c=document.createElement('canvas');
  c.width=1536; c.height=128;
  const g=c.getContext('2d')!;
  g.font='bold 44px monospace';g.textAlign='center';
  labels.forEach((name,i)=>{
    const x=i*256;
    g.fillStyle='#06121d';g.fillRect(x,0,256,128);
    g.fillStyle=i===2?'#622e27':'#17415a';g.fillRect(x+5,5,246,118);
    g.fillStyle=i===2?'#ffa979':'#63dafb';g.fillRect(x+18,10,220,6);
    g.fillStyle='#f1fbff';g.fillText(name,x+128,81,224);
  });
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;
  return t;
}
function axis(n: number) {
  const x=THREE.MathUtils.clamp((Math.abs(n)-.015)/.115,0,1);
  return Math.sign(n)*x*(.42+.58*x);
}

export class FlightDeck {
  readonly group = new THREE.Group();
  private box = new THREE.BoxGeometry();
  private legend = legends();
  private local = new THREE.Vector3();
  private aimQuat = new THREE.Quaternion();
  private rayStart = new THREE.Vector3();
  private rayDir = new THREE.Vector3();
  private hit = new THREE.Vector3();
  private surfaceDir = new THREE.Vector3();
  private lastMode='';
  private steering = '';
  private range=0;
  private target = new THREE.Mesh(new THREE.RingGeometry(.027,.030,4),
    new THREE.MeshBasicMaterial({color:warning,toneMapped:false,transparent:true,opacity:.94,side:THREE.DoubleSide,depthWrite:false}));
  private pointerGeometry = new THREE.SphereGeometry(0.008, 10, 8);
  private screen = document.createElement('canvas');
  private texture = new THREE.CanvasTexture(this.screen);
  private display = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.14),
    new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }));
  private sight = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.32, 48),
    new THREE.MeshBasicMaterial({ color: cyan, transparent: true, opacity: 0.78, toneMapped: false }));
  private nextPaint = 0;
  private nextInstruments = 0;
  private panelPoint = new THREE.Vector3();
  private wings = [-1,1].map(side => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 376;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.223,0.175),
      new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
    panel.position.set(side*0.398,-0.175,-0.464);
    panel.rotation.set(-0.25,-side*0.70,0,'YXZ');
    panel.updateMatrix();
    const inverse = panel.matrix.clone().invert();
    this.group.add(panel);
    this.block(panel,0.237,0.189,0.014,0x1a3242).position.z = -0.008;
    return { canvas, texture, panel, inverse, secondary:false };
  });

  preview(flight: FlightTelemetry) {
    this.steering='VOL';
    this.paint(flight.combat, flight.speed);
    this.setTelemetry(flight);
  }

  setTelemetry(flight: FlightTelemetry) {
    const now = performance.now();
    if (now < this.nextInstruments) return;
    this.nextInstruments = now + 200;
    this.wings.forEach(({canvas,texture,secondary},i)=>{
      paintInstrument(canvas,flight,i===0 ? secondary?'ÉCHO':'NAV' : secondary?'TIR':'SYST');
      texture.needsUpdate = true;
    });
  }

  private keys = labels.map((_, i) => {
    const geo=new THREE.BoxGeometry(.087,.048,.036);
    const uv=geo.getAttribute('uv'),norm=geo.getAttribute('normal');
    for(let j=0;j<uv.count;j++){
      if(norm.getZ(j)>.9)uv.setXY(j,(i+.004+uv.getX(j)*.992)/6,uv.getY(j));
      else uv.setXY(j,(i+.01)/6,.03);
    }
    const key=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({map:this.legend,color:neutral,toneMapped:false}));
    this.group.add(key);
    key.position.set((i - 2.5) * .094,keyY,keyZ);
    key.rotation.x = tilt;
    return key;
  });
  private hands = [-1, 1].map(side => {
    const stick = new THREE.Group();
    stick.position.set(side * 0.32, -0.435, -0.29);
    this.group.add(stick);
    const parts=new HullKit();
    parts.block(0,.067,0,.033,.145,.041,0x243950);
    for(let j=0;j<4;j++)parts.block(0,.048+j*.021,.003,.043,.012,.046,0x0d1522);
    parts.spine(0,[[-.038,.017,.106,.145],[-.016,.031,.094,.166],[.023,.026,.12,.166],[.033,.02,.128,.148]],0x557081,.32,0x142333);
    parts.block(-side*.019,.17,-.008,.016,.009,.021,side>0?0xff5d35:0x5de4ee);
    parts.block(0,.119,-.034,.021,.027,.014,0xf2a343);
    parts.block(0,.023,0,.041,.013,.047,0xbbc5c6);
    const grip=parts.mesh(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.28,roughness:.6,emissive:0x0b1621}),'Manche');
    stick.add(grip);
    const cap = this.block(stick,.045,.006,.009,cyan);
    cap.position.set(0,.149,.031);
    const base = this.block(this.group, 0.13, 0.04, 0.15, 0x172637);
    base.position.copy(stick.position);
    const cursor = new THREE.Mesh(this.pointerGeometry, new THREE.MeshBasicMaterial({ color: cyan }));
    cursor.visible = false;
    this.group.add(cursor);
    return { stick, cap, cursor, body:grip, held:false, grip:false, trigger:false, key:-1, blocked:false, gripBlocked:false,
      origin: new THREE.Vector3(), seen: false };
  });

  constructor() {
    this.sight.position.z = -38;
    this.target.visible=false;
    this.group.add(this.sight,this.target);
    this.screen.width = 1024;
    this.screen.height = 256;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.display.position.set(0, -0.201, -0.535);
    this.display.rotation.x = -0.43;
    this.group.add(this.display);
    this.block(this.group, 0.594, 0.046, 0.105, 0x09131f).position.set(0, -0.324, -0.46);
  }

  private block(parent: THREE.Object3D, x: number, y: number, z: number, color: number) {
    const mesh = new THREE.Mesh(this.box, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    mesh.scale.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  reset() {
    for (const hand of this.hands) {
      hand.held = hand.grip = hand.trigger = hand.cursor.visible = false;
      hand.key = -1;
      hand.blocked=hand.gripBlocked=true;
      hand.stick.rotation.set(0, 0, 0);
    }
    this.target.visible=false;
    this.nextPaint = this.nextInstruments = 0;
  }

  // Target labels in the DOM are not part of a WebXR framebuffer. Project the
  // world vector into the seated ship frame rather than copying one eye's NDC.
  track(world:THREE.Vector3|null, locked:boolean) {
    this.target.visible=!!world;
    this.range=0;
    if(!world)return;
    const pos=this.group.worldToLocal(this.target.position.copy(world));
    this.range=pos.length();
    if(this.range<.1){this.target.visible=false;return;}
    const sideways=Math.hypot(pos.x,pos.y);
    const outside=pos.z>=0 || sideways>-.31*pos.z;
    if(outside){
      const theta=sideways>.01 ? Math.atan2(pos.y,pos.x):Math.PI;
      pos.set(Math.cos(theta)*.30,Math.sin(theta)*.20,-1);
      this.target.rotation.z=theta;
    }else{
      pos.normalize();
      this.target.rotation.z=0;
    }
    pos.setLength(Math.min(38,this.range));
    this.target.scale.setScalar(pos.length()*(outside?.54:.86));
    this.target.material.color.setHex(locked?0x82ffaf:warning);
  }

  // The key strip and the two angled screens have fixed seat-local planes.
  // Three analytic intersections per hand, no scene traversal or GPU picking.
  private pick(origin:THREE.Vector3, direction?:THREE.Vector3) {
    let best=Infinity, id=-1;
    for(let i=0;i<3;i++){
      const inv=i===0?keyInverse:this.wings[i-1].inverse;
      const p=this.panelPoint.copy(origin).applyMatrix4(inv);
      const front=i===0?.018:0;
      let d=Math.abs(p.z-front);
      if(direction){
        const normal=this.surfaceDir.copy(direction).transformDirection(inv);
        if(normal.z>=-.08)continue;
        d=(front-p.z)/normal.z;
        if(d<0||d>1.3)continue;
        p.addScaledVector(normal,d);
      }else if(d>.049)continue;
      if(d>=best)continue;
      if(!i){
        if(Math.abs(p.y)>.033||Math.abs(p.x)>=.282)continue;
        id=Math.floor(p.x/.094+3);
      }else{
        if(Math.abs(p.x)>.112||Math.abs(p.y)>.088)continue;
        id=labels.length+i-1;
      }
      best=d;
      if(direction)this.hit.copy(origin).addScaledVector(direction,d);
      else this.hit.copy(origin);
    }
    return id;
  }

  update(frame: XRFrame, space: XRReferenceSpace, seat: THREE.Vector3, input: XrFlightInput,
    status: CombatTelemetry | undefined, now: number, speed: number, seatYaw=0) {
    for (const key of this.keys) {
      key.material.color.setHex(neutral);
      key.position.y=keyY; key.position.z=keyZ;
    }
    for (const hand of this.hands) hand.seen=false;
    for(let i=0;i<frame.session.inputSources.length;i++){
      const source=frame.session.inputSources[i];
      if(!source.gamepad || source.handedness==='none')continue;
      const left=source.handedness==='left';
      const hand=this.hands[left?0:1];
      if(hand.seen)continue;
      const btn=source.gamepad.buttons;
      const grip=!!btn[1]?.pressed || (btn[1]?.value??0)>=.4;
      const trigger=!!btn[0]?.pressed || (btn[0]?.value??0)>=.3;
      const pose=source.gripSpace ? frame.getPose(source.gripSpace,space):null;
      const ray=source.targetRaySpace ? frame.getPose(source.targetRaySpace,space):null;
      if(!pose&&!ray){
        if(left) input.boost=false;
        else input.fireLaser=input.fireMissile=false;
        hand.blocked=trigger;
        hand.gripBlocked=grip;
        continue;
      }
      hand.seen=true;
      if(!trigger)hand.blocked=false;
      if(!grip)hand.gripBlocked=false;
      const p=(pose??ray)!.transform.position;
      const point=this.local.set(p.x,p.y,p.z).sub(seat).applyAxisAngle(seatUp,seatYaw);
      const base=hand.stick.position;
      const near=!!pose && Math.hypot(point.x-base.x,point.y-base.y-.16,point.z-base.z)<.119;
      if(grip && !hand.grip && near && !hand.gripBlocked && hand.key<0){
        hand.held=true;
        hand.origin.copy(point);
      }
      hand.grip=grip;
      if(!grip)hand.held=false;
      if(hand.held&&!pose){hand.held=false;hand.gripBlocked=true;}
      if(hand.held || hand.gripBlocked){
        if(left)input.brake=false;
        else input.fireMissile=false;
      }
      hand.cap.material.color.setHex(hand.held?warning:near?0xffffff:cyan);
      if(hand.held){
        const x=axis(point.x-hand.origin.x),z=axis(point.z-hand.origin.z);
        if(left){input.moveX=x;input.moveY=-z;}
        else{input.snapTurnRad=0;input.yaw=-x;input.pitch=z;}
        input.active=true;
      }
      let hover=-1;
      if(!hand.held && !hand.blocked){
        if(pose)hover=this.pick(point);
        if(hover<0 && ray){
          const {position:a,orientation:q}=ray.transform;
          this.rayStart.set(a.x,a.y,a.z).sub(seat).applyAxisAngle(seatUp,seatYaw);
          this.aimQuat.set(q.x,q.y,q.z,q.w);
          this.rayDir.set(0,0,-1).applyQuaternion(this.aimQuat).applyAxisAngle(seatUp,seatYaw);
          hover=this.pick(this.rayStart,this.rayDir);
        }
      }
      hand.cursor.visible=!hand.held;
      hand.cursor.position.copy(hover>=0?this.hit:point);
      hand.cursor.material.color.setHex(hover>=0?warning:cyan);
      if(hover>=0 && hover<labels.length)this.keys[hover].material.color.setHex(0xffffff);
      const pressed=trigger&&!hand.trigger&&!hand.blocked;
      if(pressed){
        hand.key=hover;
        if(hover>=labels.length){
          const wing=this.wings[hover-labels.length];
          wing.secondary=!wing.secondary;
          this.nextInstruments=0;
        }
      }
      if(!trigger)hand.key=-1;
      hand.trigger=trigger;
      if(hand.blocked||hand.key>=0){
        if(left)input.boost=false;
        else input.fireLaser=false;
      }
      if(hand.key<0)continue;
      input.active=true;
      if(hand.key>=labels.length)continue;
      const key=this.keys[hand.key];
      key.position.y=keyY-.004;
      key.position.z=keyZ-.007;
      key.material.color.setHex(warning);
      switch(labels[hand.key]){
        case 'CIBLE': if(pressed)input.cycleTarget=true;break;
        case 'ARME': if(pressed)input.cycleWeapon=true;break;
        case 'MISSILE': if(pressed)input.fireMissile=true;break;
        case 'FREIN': input.brake=true;break;
        case 'BOOST': input.boost=true;break;
        case 'POURSUITE': if(pressed)this.onPursuit?.();break;
      }
    }
    for(const hand of this.hands){
      if(hand.seen)continue;
      hand.blocked ||= hand.trigger;
      hand.gripBlocked ||= hand.grip;
      hand.cursor.visible=hand.held=hand.grip=hand.trigger=false;
      hand.key=-1;
      hand.cap.material.color.setHex(cyan);
    }
    this.hands[0].stick.rotation.set(-gripShape(input.moveY)*.45,0,-gripShape(input.moveX)*.45);
    this.hands[1].stick.rotation.set(gripShape(input.pitch)*.45,0,gripShape(input.yaw)*.45);
    this.steering=input.brake?'FREIN':input.precision?'PRÉCIS':input.boost?'BOOST':
      input.vertical>0?'MONTÉE':input.vertical<0?'DESCENTE':this.hands.some(h=>h.held)?'MANCHES':'VOL';
    this.sight.material.color.setHex(status?.overheated?0xff6542:status?.lockedOn?0x86ffad:cyan);
    if(now>=this.nextPaint||this.lastMode!==this.steering){
      this.paint(status,speed);
      this.lastMode=this.steering;
      this.nextPaint=now+100;
    }
  }

  onPursuit?: () => void;

  private paint(s: CombatTelemetry | undefined, speed: number) {
    const ctx = this.screen.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle='#061521';ctx.fillRect(0,0,1024,256);
    const ink=(x:number,y:number,msg:string,colour:string,size:number,w:number)=>{
      ctx.font='bold '+size+'px monospace';ctx.fillStyle=colour;ctx.fillText(msg,x,y,w);
    };
    ctx.textAlign='left';
    const white='#eafaff',amber='#ffbf73',blue='#71ddff',mint='#84f1be';
    const v=speed>=1e9?(speed/299792458).toFixed(1)+' c':speed>=1e4?(speed/1000).toFixed(1)+' km/s':Math.round(speed)+' m/s';
    ink(18,53,v,white,47,322);
    ink(355,49,(s?.activeWeaponLabel??'LASER')+' · '+(s?.missileAmmo??0)+' MSL',blue,36,397);
    ink(769,49,this.steering,this.steering==='VOL'?mint:amber,38,235);
    const bars=[s?s.hull/Math.max(1,s.maxHull):0,s?s.shield/Math.max(1,s.maxShield):0,s?.weaponHeat??0];
    bars.forEach((value,i)=>{
      const x=18+i*334;
      const tint=(i<2?value<.25:value>.84)?'#ff604d':[mint,blue,amber][i];
      ink(x,101,['COQUE ','ÉCRAN ','CHALEUR '][i]+Math.round(value*100)+' %',tint,33,309);
      for(let j=0;j<20;j++){
        ctx.fillStyle=j<Math.round(value*20)?tint:'#233b4a';ctx.fillRect(x+15.5*j,116,13,14);
      }
    });
    const danger=s?.telegraphedAttack;
    const dist=this.range>1000?(this.range/1000).toFixed(1)+' km':Math.round(this.range)+' m';
    const target=s?.lockTargetName;
    ctx.fillStyle=danger||s?.overheated?'#592422':'#102938';ctx.fillRect(0,148,1024,62);
    ink(18,191,danger?danger.label+' · '+danger.remainingSec.toFixed(1)+' s':s?.overheated?'SURCHAUFFE':
      s?.capitalNotice||(target?target+(this.range?' · '+dist:''):'A  CIBLE    B  ARME    Y  RECENTRER'),
      danger||s?.overheated?amber:white,34,target?704:980);
    if(target)ink(747,191,s?.lockedOn?'VERROUILLÉ':'LOCK '+Math.round(100*(s?.lockProgress??0))+' %',s?.lockedOn?mint:amber,32,260);
    ink(18,245,s?.autoPursuitActive?'POURSUITE ACTIVE':'PILOTAGE MANUEL',blue,26,407);
    ink(480,245,'X  MONTER   L3  DESCENDRE   R3  FIN','#a6c7d7',25,530);
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.material.dispose();
    });
    for (const wing of this.wings) {
      wing.texture.dispose();
      wing.panel.geometry.dispose();
    }
    this.legend.dispose();
    for(const key of this.keys)key.geometry.dispose();
    for(const hand of this.hands)hand.body.geometry.dispose();
    this.target.geometry.dispose();
    this.texture.dispose();
    this.sight.geometry.dispose();
    this.display.geometry.dispose();
    this.box.dispose();
    this.pointerGeometry.dispose();
  }
}
