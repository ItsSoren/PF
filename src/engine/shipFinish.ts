import { HullKit, type Section } from './hullKit';
import { SHIP_CUBE_METERS, type CustomShipBlueprint } from './shipBlueprint';

type Port = {x:number; y:number; z:number; radius:number};
type Occupied = (ix:number,iy:number,iz:number) => boolean;

// Attach hardware to the actual occupied cross sections. This runs once per
// build and keeps the player's cutouts, split noses and asymmetric layouts.
export function shipFinish(bp:CustomShipBlueprint, size:number, occupied:Occupied,
  ports:Port[], simple:boolean) {
  const shell=new HullKit(), light=new HullKit();
  const cell=SHIP_CUBE_METERS/size, half=(size-1)/2;
  const station=(i:number)=>(i-half)*cell;
  const large=bp.scale>=6, giant=bp.scale>21;
  const white=0xc6d1d6, dark=0x141d2a, alloy=0x526479, seal=0x070d16, brass=0xcb8951;
  const paint=bp.primaryColor, stripe=bp.accentColor;
  let lit=false;
  // A segmented gimbal around the hot throat. Only faces visible from
  // outside the bell are emitted. Gaps reveal the recessed metal liner.
  for(const p of ports){
    const r=p.radius, count=simple?8:16;
    const ring=(angle:number,rad:number,z:number):[number,number,number] =>
      [p.x+Math.cos(angle)*r*rad,p.y+Math.sin(angle)*r*rad,p.z+r*z];
    for(let i=0;i<count;i++){
      const a=i*Math.PI*2/count,b=a+Math.PI*1.78/count;
      const z=1.145+(i%2?.022:0);
      const f=ring(a,.436,z),g=ring(b,.436,z);
      shell.face(ring(a,.465,.81),ring(b,.465,.81),g,f,i%4===0?brass:alloy);
      shell.face(f,g,ring(b,.306,z),ring(a,.306,z),i%4===0?stripe:i%2?white:alloy);
      shell.face(ring(a,.306,z),ring(b,.306,z),ring(b,.29,.98),ring(a,.29,.98),dark);
    }
    if(!simple) shell.lathe(p.x,p.y,[[p.z+r*1.072,.255*r],[p.z+r*1.095,.208*r],
      [p.z+r*.925,r*.19]],[alloy,seal],20,.24);
  }

  // A terraced flag bridge, seated on a solid dorsal cell aft of the guns.
  // Its observation slots and antennae are separate from the armour finish.
  if(giant && bp.armorGreebles>2){
    const ix=Math.floor(half);
    const twin=((bp.detailSeed??0)&4)===4;
    outer: for(let iz=Math.floor(size*.68);iz>=Math.ceil(size*.46);iz--){
      for(let iy=0;iy<size;iy++){
        if(!occupied(ix,iy,iz)||!occupied(size-1-ix,iy,iz))continue;
        const z=station(iz), y=-station(iy)+cell*.42;
        shell.spine(0,[[z-1.09,.24,y-.78,y+.15],[z-.41,1.08,y-.59,y+.88],
          [z+.54,.89,y-.78,y+1.23],[z+.88,.36,y-.91,y+.14]],alloy,.29,dark);
        const decks=twin?4:3;
        for(let j=0;j<decks;j++) {
          const w=2.48-.37*j,h=y+1.04+j*.36,d=z+.17+j*.064,l=.89-.086*j;
          shell.block(0,h,d,w,.29,l,j===1?stripe:paint);
          shell.block(0,h+.17,d,w*.94,.115,l*.94,seal);
          for(const s of [-1,1]){
            light.block(0,h+.175,d+s*l*.48,w*.83,.053,.018,j===decks-1?0x70e2ff:0xffc487);
            for(let k=0;k<8;k++)
              light.block(s*w*.475,h+.177,d+(k-3.5)*l*.1,.024,.05,l*.067,k%3?0xffdca1:0x68dcff);
          }
        }
        const roof=y+1.04+decks*.36;
        shell.block(0,roof,z+.32,1.31,.24,.68,alloy);
        for(const [x,h] of [[-.42,.63],[0,twin?1.57:1.04],[.39,.87]]){
          shell.block(x,roof+h*.5,z+.33,.064,h,.036,white);
          shell.block(x,roof+h*.68,z+.33,.24,.05,.056,alloy);
          light.block(x,roof+h,z+.33,.063,.078,.035,0xff4431);
        }
        lit=true;
        break outer;
      }
    }
  }

  for(const s of [-1,1]){
    const sections:{z:number;x:number;low:number;high:number}[]=[];
    for(let iz=0;iz<size;iz++){
      for(let j=0;j<size/2;j++){
        const ix=s<0?j:size-1-j;
        let lo=-1,hi=-1;
        for(let iy=0;iy<size;iy++){
          if(!occupied(ix,iy,iz))continue;
          if(hi<0)hi=iy;
          lo=iy;
        }
        if(hi<0)continue;
        sections.push({z:station(iz),x:Math.abs(station(ix))+cell*.4,
          low:-station(lo)-cell*.45,high:-station(hi)+cell*.45});
        break;
      }
    }
    if(sections.length<4) continue;
    if(large){
      // Alternating hangar slots and broadside armour, each matched to its
      // own slice. Longer ships have more decks rather than giant windows.
      for(let i=1;i<sections.length-1;i++){
        const {x,z,low,high}=sections[i], h=high-low, y=(low+high)*.5;
        if(h<cell*.84 || x<cell) continue;
        const w=cell*.45, a=s*(x-w*.25), b=s*(x+w*.57);
        const bay=(i+(bp.detailSeed??0))%5===0;
        shell.block(a,y,z,2*w,h*.84,cell*.964,bay?seal:dark);
        for(const sign of [-1,1]){
          const c=i%9===2||i%9===3?stripe:i%4===0?(bp.armorColor ?? '#526479'):paint;
          shell.block(a,y+sign*h*.345,z,w*2.35,h*.31,cell*.91,c);
          if(!simple) shell.block(b+s*.4*w,y+sign*h*.31,z,.17*w,h*.05,cell*.71,white);
        }
        if(bay) {
          shell.block(b,y,z,w*.94,h*.36,cell*.84,seal);
          for(const d of [-1,1]){
            light.block(b+.5*s*w,y+d*h*.147,z,.035,h*.027,cell*.77,0x68ceff);
            lit=true;
          }
        } else {
          const decks=giant?3:1;
          for(let d=0;d<decks;d++){
            const mid=y+(d-(decks-1)*.5)*h*.11;
            const n=giant?(simple?7:13):4, tx=s*(x+.795*w);
            for(let k=0;k<n;k++){
              if((i*3+k+d)%7===0)continue;
              const za=z+cell*((k+.2)/n-.5),zb=za+cell*.52/n;
              const dh=Math.min(h*.035,giant?.018:.034);
              light.face([tx,mid-dh,za],[tx,mid+dh,za],[tx,mid+dh,zb],[tx,mid-dh,zb],
                (i+k+d)%4 ? 0xffce8a : 0x89e2ff);
              lit=true;
            }
          }
        }
      }
    }
    if(giant && bp.finStyle>0){
      const aft=sections[Math.floor(sections.length*.8)];
      const {x,z,high,low}=aft,h=(high-low)*.5,mid=(high+low)*.5;
      if(h>cell*.5){
        const lift=((bp.detailSeed??0)&4)?1:-1;
        shell.spine(s*x,[[z-1.18,.13,mid-.2,mid+.32,-s*.54],
          [z-.29,.68,mid-h*.64,mid+h*.8],[z+.88,.61,mid-h*.7,mid+h*.71],
          [z+1.53,.39,mid-.61,mid+.64]],paint,.29,alloy);
        shell.blade(s,[x+.32,mid,z-.32],[x+1.17,mid+lift*(h+1.17),z+1.27],
          1.51,.44,.28,alloy,stripe,true);
        shell.blade(s,[x+.49,mid,z+.03],[x+.97,mid-lift*(h+.2),z+1.28],
          1.12,.32,.195,stripe,white,true);
        for(let j=0;j<8;j++){
          shell.block(s*(x+.61),mid,z-.23+j*.144,.195,h*.82,.105,j===2?stripe:dark);
          light.block(s*(x+.712),mid,z-.23+j*.144,.024,h*.55,.029,j===2?0xffb255:0x83e4ff);
        }
        lit=true;
      }
    }
    if(bp.finStyle<3 || bp.armorGreebles<2)continue;
    // Swept vented saddles on fast hulls. On capitals these are terraced
    // shoulders behind the bridge, with short, separate radiator stacks.
    const maxX=Math.max(...sections.map(t=>t.x));
    if(!large && bp.finStyle>=8 && maxX>2){
      const tip=sections.reduce((best,t)=>t.x>=best.x?t:best);
      const root=maxX-cell*1.35;
      const y=(tip.high+tip.low)*.5;
      const z=tip.z-cell*1.6;
      const span=bp.finStyle*.082;
      const drop=bp.finStyle%2===0 ? -.38 : .29;
      // Split trailing edge, with the control surface set back from the leading spar.
      shell.blade(s,[root,y,z],[maxX+span,y+drop,z+.89],1.51,.49,.21,paint,dark);
      shell.blade(s,[root,y,z+1.57],[maxX+span,y+drop,z+1.43],.46,.22,.11,alloy,stripe);
      shell.blade(s,[maxX+span-.22,y+drop*.86,z+.77],[maxX+span+.032,y+drop,z+.9],.64,.52,.145,stripe,white);
      light.block(s*(maxX+span),y+drop,z+1.45,.095,.073,.15,s<0?0xff4431:0x58ffc7);
      lit=true;
    }
    const ix=Math.round(half+s*maxX*(large?.48:.6)/cell);
    const runs:Section[][]=[];
    let run:Section[]=[];
    for(let iz=Math.floor(size*.33); iz<size;iz++){
      let iy=0;
      while(iy<size && !occupied(ix,iy,iz)) iy++;
      if(iy===size){run=[];continue;}
      if(!run.length)runs.push(run);
      const y=-station(iy)+cell*.45;
      run.push([station(iz),cell*.79,y-cell*.72,y+cell*.44]);
    }
    const rail=runs.sort((a,b)=>b.length-a.length)[0];
    if(!rail || rail.length<4 || Math.abs(station(ix))<cell*1.05)continue;
    const x=station(ix);
    rail[0][1]*=.28;rail[0][3]-=cell*.53;
    rail[rail.length-1][1]*=.64;
    shell.spine(x,rail,paint,.32,dark);
    const [z,w,,y]=rail[rail.length-2];
    shell.block(x,y,z,w*1.36,.1,cell*1.85,dark);
    for(let j=0;j<5;j++)shell.block(x,y+.075,z+cell*(j-2)*.32,w*1.19,.078,cell*.14,j===0?stripe:alloy);
    for(let j=1;j<rail.length-2;j++){
      const [rz,rw,,ry]=rail[j];
      shell.block(x+s*rw*.31,ry,rz,rw*.38,.063,cell*.94,j%5===1?white:stripe);
    }
    if(bp.finStyle>=6 && !large) {
      const fx=Math.abs(x)+w*.67;
      const lean=bp.finStyle>=11?1.54:.77;
      const top=y+.73+bp.finStyle*.056;
      shell.blade(s,[fx,y-.36,z-cell*1.9],[fx+lean,top,z+.1],1.53,.61,.135,(bp.armorColor ?? '#526479'),stripe,true);
      shell.blade(s,[fx+lean*.8,top-.24,z-.1],[fx+lean,top+.036,z+.085],.74,.65,.107,stripe,white,true);
      light.block(s*(fx+lean),top,z+.68,.052,.09,.16,s<0?0xff4431:0x58ffc7);
      lit=true;
    }
  }
  return {shell,lights:lit && bp.hullLights>0 ? light : undefined};
}
