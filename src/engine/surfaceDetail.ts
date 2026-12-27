import * as THREE from 'three';

type Finish='plate'|'stone'|'deck';
const N=128, mask=N-1;
const clamp=(v:number)=>Math.min(1,Math.max(0,v));
const smooth=(v:number)=>v*v*(3-2*v);
const index=(x:number,y:number)=>(y&mask)*N+(x&mask);

// Periodic value noise. Each octave wraps on an integer number of cells.
function bake(kind:Finish){
  const stone=kind==='stone', deck=kind==='deck';
  const random=new Float32Array(N*N),height=new Float32Array(N*N);
  let seed=stone?8723:deck?3107:9943;
  for(let i=0;i<random.length;i++){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    random[i]=seed/4294967296;
  }
  function noise(x:number,y:number,k:number){
    const u=x*k/N,v=y*k/N,a=Math.floor(u),b=Math.floor(v);
    const tx=smooth(u-a),ty=smooth(v-b);
    const i=a%k,j=b%k,r=(a+1)%k,t=(b+1)%k;
    return (random[index(i,j)]*(1-tx)+random[index(r,j)]*tx)*(1-ty)
          +(random[index(i,t)]*(1-tx)+random[index(r,t)]*tx)*ty;
  }
  const normal=new Uint8Array(N*N*4), orm=new Uint8Array(N*N*4);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i=index(x,y);
    const grain=random[i]-.5;
    const field=noise(x,y,4)*.5+noise(x,y,8)*.26+noise(x,y,16)*.16+noise(x,y,32)*.08;
    const joint=deck ? Math.min(x%64,64-x%64,y%32,32-y%32) : 5;
    const ridge=1-Math.abs(2*field-1);
    height[i]=stone ? ridge*.64+field*.25+grain*.08 :
      .42+field*.2+grain*.026+random[y]*.025-.32*clamp(1-joint/2);
    orm[i*4+1]=255*clamp((stone ? .72 : .52)+field*.45+grain*.07+(joint<2 ? .18 : 0));
  }
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i=index(x,y),j=4*i;
    const l=height[index(x-1,y)],r=height[index(x+1,y)];
    const b=height[index(x,y-1)],t=height[index(x,y+1)];
    const nx=(l-r)*3,ny=(b-t)*3,inv=1/Math.sqrt(1+nx*nx+ny*ny);
    normal[j]=127.5*(1+nx*inv);normal[j+1]=127.5*(1+ny*inv);
    normal[j+2]=127.5*(1+inv);normal[j+3]=255;
    const wide=height[index(x-4,y)]+height[index(x+4,y)]+height[index(x,y-4)]+height[index(x,y+4)];
    const cavity=clamp(((l+r+t+b+wide)*.125-height[i])*(stone||deck ? 2.4 : 5.2));
    orm[j]=255*(1-.79*cavity);
    orm[j+2]=orm[j+3]=255;
  }
  const texture=(data:Uint8Array,label:string)=>{
    const map=new THREE.DataTexture(data,N,N);
    map.name=kind+' / '+label;
    map.wrapS=map.wrapT=THREE.RepeatWrapping;
    map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
    map.generateMipmaps=true;map.needsUpdate=true;
    return map;
  };
  return {normal:texture(normal,'normal'),orm:texture(orm,'cavity R / roughness G')};
}

// CPU tiles survive a rebuild. Three releases GPU storage with the last user.
const cache=new Map<Finish,ReturnType<typeof bake>>();
const refs=new Map<Finish,number>();
export function detail(m:THREE.MeshStandardMaterial,kind:Finish,strength=.55){
  if(m.normalMap || m.roughnessMap || m.aoMap)return m;
  let pair=cache.get(kind);
  if(!pair){pair=bake(kind);cache.set(kind,pair);}
  m.normalMap=pair.normal;
  m.normalScale.setScalar(strength);
  m.roughnessMap=m.aoMap=pair.orm;
  m.aoMapIntensity=.88;
  refs.set(kind,(refs.get(kind)??0)+1);
  function release(){
    m.removeEventListener('dispose',release);
    const n=(refs.get(kind)??1)-1;
    refs.set(kind,n);
    if(!n){pair!.normal.dispose();pair!.orm.dispose();}
  }
  m.addEventListener('dispose',release);
  return m;
}
