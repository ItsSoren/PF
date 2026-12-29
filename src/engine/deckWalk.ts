export const stations = {
  bridge: { name:'Passerelle', z:-3, lower:false },
  lift: { name:'Ascenseur', z:14, lower:false },
  hangar: { name:'Hangar', z:1, lower:true },
  reactor: { name:'Réacteur', z:-9.35, lower:true },
};
export type Station = keyof typeof stations;
const clamp = (x:number,a:number,b:number) => Math.max(a,Math.min(x,b));

// Local coordinates in metres. Only the lift can move the observer between decks.
// Both decks share an unobstructed central lane for accessible assisted walking.
export class DeckWalk {
  x=0; z=0; yaw=0; pitch=-.07;
  lower=false;
  goal:Station|null=null;
  travel=0;
  private liftStart=false;
  private steps=0;
  private bob=0;
  keys=new Set<string>();
  strafe=0; forward=0;
  constructor(readonly reduced=false) {}
  get liftProgress(){ return this.travel===0 ? 0 : 1-this.travel/this.duration; }
  private get duration(){return this.reduced ? .36 : 2.45;}
  get floor(){
    if(!this.travel) return this.lower ? -11 : 0;
    const t=clamp((this.liftProgress-.2)/.6,0,1);
    const f=t*t*(3-2*t);
    return -11*(this.liftStart ? 1-f : f);
  }
  get shutter(){return this.travel ? Math.min(1,this.liftProgress*5,(1-this.liftProgress)*5) : 0;}
  get eye(){return this.floor+1.66+this.bob;}
  get station():Station|null {
    if(this.travel) return null;
    if(this.z>=12.8) return 'lift';
    if(!this.lower) return this.z<1.6 ? 'bridge' : null;
    if(this.z<=-9.2) return 'reactor';
    return Math.abs(this.z-1)<=3.4 ? 'hangar' : null;
  }
  get label(){
    if(this.travel) return this.liftStart?'Montée':'Descente';
    if(this.station) return stations[this.station].name;
    return this.lower ? (this.z<-2 ? 'Maintenance' : 'Soute') : 'Coursive';
  }
  // Head-relative locomotion with bounded speed, independent of headset pitch.
  setVrMotion(right:number,forward:number,heading:number){
    this.yaw=heading;
    const gain=.39/Math.max(1,Math.hypot(right,forward));
    this.forward=forward*gain;
    this.strafe=right*gain;
  }
  stop(){this.keys.clear();this.forward=this.strafe=0;this.goal=null;}
  route(to:Station){if(this.travel) return; this.stop(); this.goal=to;}
  useLift(){
    if(this.station!=='lift')return false;
    this.liftStart=this.lower;
    this.travel=this.duration;
    this.keys.clear();this.strafe=this.forward=0;
    return true;
  }
  look(dx:number,dy:number){
    if(this.travel) return;
    this.goal=null;
    this.yaw-=dx*.005;
    this.pitch=clamp(this.pitch-dy*.004,-1.13,1.08);
  }
  private turn(target:number,dt:number){
    const d=target-this.yaw;
    const angle=Math.atan2(Math.sin(d),Math.cos(d));
    const delta=this.reduced ? angle : clamp(angle,-3.15*dt,3.15*dt);
    this.yaw+=delta;
    this.pitch+=(-.06-this.pitch)*(1-Math.exp(-7*dt));
    return Math.abs(angle-delta);
  }
  private limit(x:number,z:number){
    // Clearance includes player radius, consoles, frames and raised service pads.
    const half=z>11.4 ? 1.28 : z>3 ? 1.35 : this.lower ?
      (z < -6 ? 2.85 : 2.1) : z < -4.25 ? 1.48 : 1.79;
    return Math.abs(x)<=half && z>=(this.lower?-12.45:-5.84) && z<=15.28;
  }
  step(seconds:number){
    const dt=clamp(seconds,0,.08);
    if(this.travel>0){
      this.turn(0,dt);
      this.travel=Math.max(0,this.travel-dt);
      if(!this.travel) this.lower=!this.liftStart;
      return;
    }
    const key=(a:string,b?:string)=>Number(this.keys.has(a)||!!b&&this.keys.has(b));
    let f=key('KeyW','ArrowUp')-key('KeyS','ArrowDown')+this.forward;
    let s=key('KeyD')-key('KeyA')+this.strafe;
    const rot=key('ArrowLeft')-key('ArrowRight');
    if(f||s||rot) this.goal=null;
    this.yaw+=rot*dt*2;
    let dx=0,dz=0;
    if(this.goal){
      const cross=this.goal!=='lift' && stations[this.goal].lower!==this.lower;
      const dest=cross?'lift':this.goal;
      const z=stations[dest].z;
      const dir=z>this.z?1:-1;
      const speed=dt*5.7;
      dx=clamp(-this.x,-speed,speed);
      if(Math.abs(this.z-z)>.04){
        const angle=this.turn(dir>0?Math.PI:0,dt);
        if(angle<.5 && Math.abs(this.x)<1.2) dz=clamp(z-this.z,-speed,speed);
      }else if(Math.abs(this.x)<.05){
        if(cross) this.useLift();
        else if(this.turn(dest==='hangar'?-Math.PI/2:dest==='lift'?Math.PI:0,dt)<.01) this.goal=null;
      }
    }else{
      const k=dt*(key('ShiftLeft','ShiftRight')?6.6:4.15)/Math.max(1,Math.hypot(s,f));
      dx=(s*Math.cos(this.yaw)-f*Math.sin(this.yaw))*k;
      dz=(-s*Math.sin(this.yaw)-f*Math.cos(this.yaw))*k;
    }
    const x=this.x,z=this.z;
    if(this.limit(x+dx,z)) this.x+=dx;
    if(this.limit(this.x,z+dz)) this.z+=dz;
    const distance=Math.hypot(this.x-x,this.z-z);
    this.steps+=distance*2.35;
    this.bob=this.reduced ? 0 : Math.sin(this.steps)*Math.min(.028,distance*.36);
  }
}
