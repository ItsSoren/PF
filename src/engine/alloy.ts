import * as THREE from 'three';

// One neutral plate atlas shared by the fleet. Only drawn once per active fleet,
// no canvas readbacks, synchronous height conversion or per-enemy allocation.
let current: THREE.CanvasTexture | undefined;
let users=0;

function sheet() {
  const c=document.createElement('canvas');
  c.width=c.height=512;
  const g=c.getContext('2d')!;
  let seed=492;
  const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
  g.fillStyle='#414346';g.fillRect(0,0,512,512);
  // Recessed access plates, beveled edges, sealant, bolted inspection covers.
  const plate=(x:number,y:number,w:number,h:number)=>{
    const l=183+Math.floor(rng()*65);
    g.fillStyle='rgb('+l+','+l+','+(l+1)+')';
    g.fillRect(x+1,y+1,w-2,h-2);
    g.fillStyle='#faffff';g.fillRect(x+1,y+1,w-2,1);g.fillRect(x+1,y+2,1,h-3);
    g.fillStyle='#00000039';g.fillRect(x+w-4,y+2,3,h-3);g.fillRect(x+2,y+h-3,w-4,2);
    for(const i of [x+4,x+w-7]) for(const j of [y+4,y+h-7]) {
      g.fillStyle='#383736';g.fillRect(i,j,2,2);
      g.fillStyle='#ffffff';g.fillRect(i,j+2,2,1);
    }
    if(rng()<.27){
      g.fillStyle='#686866';g.fillRect(x+10,y+9,17,5);
      g.fillStyle='#fdfdfa';g.fillRect(x+13,y+10,9,1);
      g.fillRect(x+13,y+12,6,1);
    }
    if(h>60 && w>70 && rng()<.45){
      for(let j=0;j<5;j++){
        g.fillStyle='#383a3f';g.fillRect(x+w-41,y+14+j*5,30,3);
        g.fillStyle='#fafafa';g.fillRect(x+w-41,y+17+j*5,30,1);
      }
    }
  };
  for(let y=0;y<512;y+=128){
    for(let x=0;x<512;x+=128){
      const cut=40+Math.floor(rng()*50);
      if(rng()<.24)plate(x,y,128,128);
      else if(rng()<.5){plate(x,y,128,cut);plate(x,y+cut,128,128-cut);}
      else{plate(x,y,cut,128);plate(x+cut,y,128-cut,128);}
    }
  }
  for(let i=0;i<1650;i++){
    g.fillStyle=i%3?'#1f1b1617':'#ffffff53';
    g.fillRect(rng()*512,rng()*512,.6+rng()*1.5,1+rng()**4*19);
  }
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  map.wrapS=map.wrapT=THREE.RepeatWrapping;
  map.anisotropy=2;
  map.name='Brushed alloy / access panels';
  return map;
}

export function acquireAlloy(){
  const map=current??(current=sheet());
  users++;
  let released=false;
  return {map,release(){
    if(released)return;
    released=true;
    if(--users===0){ map.dispose();current=undefined; }
  }};
}
