import type { FlightTelemetry } from './types';

export type ScreenPage = 'NAV' | 'ÉCHO' | 'SYST' | 'TIR';
const cyan = '#85e3ff', white = '#edfbff', blue = '#92b4c6', amber = '#ffbd68';
const line = '#325367', red = '#ff756a', green = '#73eec2';
const health = (n: number) => n <= 25 ? red : n <= 75 ? amber : green;
const digits = (n: number) => String(n).padStart(2,'0');
export const heading = (f: FlightTelemetry) => String(Math.round(f.headingDeg ?? 0) % 360).padStart(3,'0') + '°';

// The same raster is used in the flight overlay and on the two physical XR consoles.
export function paintInstrument(canvas: HTMLCanvasElement, f: FlightTelemetry, page: ScreenPage) {
  const c = canvas.getContext('2d');
  if (!c) return;
  const s = f.combat;
  const ink = (x:number,y:number,text:string,color=white,size=12,w=216,right=false) => {
    c.font = '600 ' + size + 'px "Cascadia Mono", Consolas, monospace';
    c.textAlign = right ? 'right' : 'left';
    c.fillStyle = color;
    c.fillText(text,x,y,w);
  };
  const rect = (x:number,y:number,w:number,h:number,color=line) => {
    c.fillStyle=color;
    c.fillRect(x,y,w,h);
  };
  const bar = (x:number,y:number,w:number,p:number,color:string) => {
    rect(x,y,w,5,'#213d4a');
    rect(x,y,w*Math.max(0,Math.min(p/100,1)),5,color);
    for(let i=1;i<10;i++) rect(x+w*i/10,y,1,5,'#071522');
  };
  const row = (y:number,key:string,value:string,color=white) => {
    ink(11,y,key,blue,11,91);
    ink(229,y,value,color,12,126,true);
  };
  const title = { NAV:'NAVIGATION', 'ÉCHO':'VEILLE LOCALE', SYST:'INTÉGRITÉ', TIR:'CONDUITE DE TIR' }[page];
  const left=page==='NAV'||page==='ÉCHO';
  c.setTransform(canvas.width/240,0,0,canvas.height/188,0,0);
  c.clearRect(0,0,240,188);
  const bg=c.createLinearGradient(0,0,0,188);
  bg.addColorStop(0,'rgba(10,31,46,.93)');
  bg.addColorStop(1,'rgba(2,11,20,.89)');
  c.fillStyle=bg;
  c.fillRect(0,0,240,188);
  rect(0,0,4,25,left?cyan:amber);
  ink(11,17,left?'01':'02',left?cyan:amber,12);
  ink(36,17,title,white,12);
  for(let i=0;i<5;i++) rect(201+i*6,10,3,7,i<2?(left?cyan:amber):line);
  rect(0,25,240,1);
  rect(10,158,220,1);
  if(page==='NAV') {
    // Orthographic graticule with the actual ship direction in the system frame.
    c.save();
    c.translate(49,70);
    c.strokeStyle='#5189a3';
    c.lineWidth=.85;
    for(const k of [1,.68,.32]){
      c.beginPath();c.ellipse(0,0,31*k,31,0,0,2*Math.PI);c.stroke();
    }
    for(const y of [-20,-10,0,10,20]){
      const x=Math.sqrt(31*31-y*y);
      rect(-x,y,x*2,.7,'#5189a3');
    }
    c.rotate((f.headingDeg??0)*Math.PI/180);
    c.strokeStyle=cyan;
    c.beginPath();c.ellipse(0,0,41,15,-.6,0,2*Math.PI);c.stroke();
    rect(-2,-39,4,9,amber);
    rect(-2,-2,4,4,white);
    c.restore();
    ink(96,46,f.planetName || f.systemName,white,14,132);
    ink(96,64,'ALT  '+(f.planetName ? f.planetAltitude : '—'),cyan,12,132);
    ink(96,82,f.inGasGiant?'GAZ DENSE':f.planetInAtmosphere?'ATMOSPHÈRE':'VIDE SPATIAL',blue,11);
    ink(96,100,f.inEclipse?'ÉCLIPSE':f.systemStarType.toUpperCase(),f.inEclipse?amber:blue,11,130);
    row(125,'GRAVITÉ',f.localGravityG.toFixed(3)+' g');
    row(146,'PRESSION',f.atmoPressureAtm.toFixed(3)+' atm');
    row(178,'CAP  '+heading(f),'ASSIETTE '+Math.round(f.pitchDeg??0)+'°',cyan);
  } else if (page==='ÉCHO') {
    const blips=s?.radarBlips??[];
    const n=(tag:string)=>blips.filter(b=>b.kind===tag).length;
    row(45,'HOSTILES',digits(s?.hostileCount??0),s?.hostileCount?red:green);
    row(65,'ESCORTES',digits(f.fleetOps?.escortCount??0),cyan);
    row(85,'ASTÉROÏDES',digits(n('asteroid')));
    row(105,'ÉPAVES',digits(n('wreck')),amber);
    row(125,'DÉBRIS',digits(n('salvage')));
    row(145,'CONTACTS',digits(blips.length));
    row(178,'SECTEUR',s?.threatLabel || '—',s?.hostileCount?amber:cyan);
  } else if(page==='SYST') {
    const sys=s?.subsystems;
    const values=[sys?.cockpit,sys?.reactor,sys?.power,sys?.propulsion,sys?.weapons,sys?.shields,sys?.hangars];
    // Damage map. Modules are ordered from the nose to the engine bells.
    c.save(); c.translate(49,93);
    c.scale(f.isCarrier?1.12:1,1);
    const panel=(d:string,i:number)=>{
      const p=new Path2D(d);
      const v=values[i];
      c.strokeStyle=v==null?blue:v<=75?health(v):cyan;
      c.fillStyle=c.strokeStyle+'32';
      c.lineWidth=1.1;c.fill(p);c.stroke(p);
    };
    panel('M0 -55 L7 -31 5 -19 -5 -19 -7 -31 Z',0);
    panel('M-6 -15 H6 L10 -3 7 11 H-7 L-10 -3 Z',1);
    panel('M-7 14 H7 L10 29 0 39 -10 29 Z',2);
    for(const side of [-1,1]){
      c.save();c.scale(side,1);
      panel('M10 -12 L17 -24 20 -4 35 15 35 26 20 17 13 11 Z',5);
      panel('M13 14 L22 23 22 38 12 38 Z',3);
      panel('M28 0 L28 -16 31 -21 32 6 Z',4);
      panel('M2 42 L11 34 10 46 2 50 Z',6);
      rect(13,42,8,2,sys && sys.propulsion<26?red:cyan);
      c.restore();
    }
    c.restore();
    ['POSTE','RÉACT.','ALIM.','MOTEUR','ARMES','ÉCRAN','BAIES'].forEach((label,i)=>{
      const y=43+i*17.5,v=values[i];
      ink(94,y,label,blue,10.5);
      bar(144,y-6,45,v??0,health(v??0));
      ink(230,y,v==null?'—':Math.round(v)+'%',v==null?blue:health(v),11,38,true);
    });
    const faults=values.filter(v=>v!=null&&v<=75).length;
    row(178,'DIAGNOSTIC',!sys?'HORS LIGNE':faults?digits(faults)+' EN DÉFAUT':'NOMINAL',faults?amber:sys?green:blue);
  } else {
    const heat=Math.round((s?.weaponHeat??0)*100);
    ink(11,47,s?.activeWeaponLabel || 'VEILLE',white,15,140);
    ink(228,47,s?.overheated?'SURCHAUFFE':heat+' %',heat>=75?red:amber,12,78,true);
    bar(11,54,218,heat,heat>=75?red:amber);
    row(79,'CANONS',digits(f.blasterCount??0)+' / '+digits(f.turretCount??0)+' TOUR.');
    row(101,'MISSILES',(s?.missileAmmo??0)+' / '+(s?.missileMaxAmmo??0));
    row(123,'MENACES',digits(s?.incomingHeavyMissiles??0)+' MSL',s?.incomingHeavyMissiles?red:green);
    row(145,'ACQUISITION',Math.round((s?.lockProgress??0)*100)+' %',s?.lockedOn?green:amber);
    row(178,'CIBLE',s?.lockTargetName || f.targetName || 'LIBRE',cyan);
  }
}
