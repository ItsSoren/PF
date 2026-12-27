import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, X } from 'lucide-react';
import * as THREE from 'three';
import { buildCustomSpacecraft } from '../engine/customShipBuilder';
import { DESIGNS, yardLength } from '../engine/fleetDesigns';
import { SHIP_CLASSES, type ShipClassId } from '../engine/enemyShipGenerator';
import { computeShipMetrics, type CustomShipBlueprint } from '../engine/shipBlueprint';
import type { SpacecraftAssembly } from '../engine/shipBuilder';

const hangar=(Object.keys(DESIGNS) as ShipClassId[]).flatMap(id=>DESIGNS[id].map(bp=>({id,bp})));
const control='inline-flex min-h-10 min-w-10 items-center justify-center rounded-sm border border-sky-200/20 bg-sky-100/5 text-sky-50 hover:bg-sky-100/15 focus-visible:outline focus-visible:outline-amber-200';

// A single on-demand WebGL canvas. Keep the model in metres and move the camera,
// so that previewing a blueprint never changes the player's active assembly.
function createDisplay(canvas:HTMLCanvasElement) {
  const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'low-power'});
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.12;
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(33,1,.1,1000);
  const lamp=(colour:number,energy:number,x:number,y:number,z:number)=>{
    const l=new THREE.DirectionalLight(colour,energy);l.position.set(x,y,z);scene.add(l);
  };
  lamp(0xffeed2,3.8,4,6,-3);
  lamp(0x74ccff,3.1,-3,1,-2);
  lamp(0xc0d6ed,1.35,1,1,4);
  scene.add(new THREE.HemisphereLight(0xdbedff,0x596884,1.18));
  const pad=new THREE.GridHelper(6,54,0x6bbfee,0x427294);
  pad.material.opacity=.19;pad.material.transparent=true;pad.material.depthWrite=false;
  scene.add(pad);
  const glow=new THREE.DataTexture(new Uint8Array([0xff,0x80,0x40,0x00]),1,1);
  glow.needsUpdate=true;
  const center=new THREE.Vector3(),extent=new THREE.Vector3(),bounds=new THREE.Box3();
  let assembly:SpacecraftAssembly|undefined;
  let yaw=0,pitch=0,zoom=1,span=1,frame=0,drag:number|undefined,x=0,y=0;
  const render=()=>{
    frame=0;
    if(!assembly)return;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(w<2||h<2)return;
    const scale=Math.min(devicePixelRatio,1.65,Math.sqrt(1500000/(w*h)));
    const width=Math.round(w*scale),height=Math.round(h*scale);
    if(canvas.width!==width||canvas.height!==height)renderer.setSize(width,height,false);
    camera.aspect=w/h;
    // Fit the projected bounds rather than enclosing every ship in a sphere.
    // The thin carriers can fill a widescreen view without clipping the bow.
    const eye=new THREE.Vector3().setFromSphericalCoords(1,Math.PI*.5-pitch,yaw);
    const right=new THREE.Vector3().crossVectors(camera.up,eye).normalize();
    const up=new THREE.Vector3().crossVectors(eye,right);
    const slope=Math.tan(THREE.MathUtils.degToRad(camera.fov*.5));
    const corner=new THREE.Vector3();
    let fit=span*.78;
    for(const x of [-.5,.5])for(const y of [-.5,.5])for(const z of [-.5,.5]){
      corner.set(x,y,z).multiply(extent);
      const offset=Math.max(Math.abs(corner.dot(right))/camera.aspect,Math.abs(corner.dot(up)));
      fit=Math.max(fit,corner.dot(eye)+offset*1.1/slope);
    }
    const d=fit/zoom;
    camera.near=span*.004; camera.far=span*30;
    camera.position.setFromSphericalCoords(d,Math.PI*.5-pitch,yaw).add(center);
    camera.lookAt(center);camera.updateProjectionMatrix();
    renderer.render(scene,camera);
  };
  const invalidate=()=>{if(!frame)frame=requestAnimationFrame(render);};
  const reset=()=>{yaw=1.03;pitch=.37;zoom=1;invalidate();};
  const magnify=(k:number)=>{zoom=THREE.MathUtils.clamp(zoom*k,.55,2.7);invalidate();};
  const down=(e:PointerEvent)=>{
    if(drag!==undefined)return;
    drag=e.pointerId; x=e.clientX;y=e.clientY;canvas.setPointerCapture(drag);
  };
  const move=(e:PointerEvent)=>{
    if(e.pointerId!==drag)return;
    yaw-=(e.clientX-x)*.009;pitch=THREE.MathUtils.clamp(pitch+(e.clientY-y)*.009,-1.49,1.49);
    x=e.clientX;y=e.clientY;invalidate();
  };
  const up=(e:PointerEvent)=>{if(e.pointerId===drag)drag=undefined;};
  const wheel=(e:WheelEvent)=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0012));};
  canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);
  canvas.addEventListener('lostpointercapture',up);canvas.addEventListener('wheel',wheel,{passive:false});
  const obs=new ResizeObserver(invalidate);obs.observe(canvas);
  return {reset,magnify,show(bp:CustomShipBlueprint){
    const next=buildCustomSpacecraft(bp,bp.detailSeed??0,glow,2,glow,matchMedia('(pointer:coarse)').matches,false);
    if(assembly){scene.remove(assembly.group);assembly.dispose();}
    assembly=next;scene.add(next.group);
    next.updateThrusters(.12,0,0,{forward:0,right:0,up:0,pitch:0,yaw:0,roll:0},.2);
    next.group.updateMatrixWorld(true);
    bounds.makeEmpty();
    const box=new THREE.Box3();
    next.group.traverse(m=>{
      if(!(m instanceof THREE.Mesh)||!(m.material instanceof THREE.MeshStandardMaterial))return;
      if(!m.geometry.boundingBox)m.geometry.computeBoundingBox();
      bounds.union(box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld));
    });
    bounds.getCenter(center);bounds.getSize(extent);
    span=Math.max(extent.x,extent.y,extent.z,1);
    pad.scale.setScalar(span);
    pad.position.copy(center);pad.position.y=bounds.min.y-span*.075;
    reset();
    return {guns:next.weaponHardpoints?.length??0,turrets:next.turretGroups?.length??0};
  },dispose(){
    cancelAnimationFrame(frame);obs.disconnect();
    canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);
    canvas.removeEventListener('lostpointercapture',up);canvas.removeEventListener('wheel',wheel);
    assembly?.dispose();pad.dispose();glow.dispose();renderer.dispose();renderer.forceContextLoss();
  }};
}

export function YardPreview({initial,close}:{initial:CustomShipBlueprint;close:()=>void}){
  const [index,setIndex]=useState(()=>Math.max(0,hangar.findIndex(m=>m.bp===initial)));
  const [failed,setFailed]=useState(false);
  const [mounted,setMounted]=useState({guns:0,turrets:0});
  const canvas=useRef<HTMLCanvasElement>(null),dialog=useRef<HTMLDialogElement>(null);
  const display=useRef<ReturnType<typeof createDisplay>|null>(null);
  const {id,bp}=hangar[index];
  const metrics=useMemo(()=>computeShipMetrics(bp),[bp]);
  const step=(d:number)=>setIndex(i=>(i+hangar.length+d)%hangar.length);
  const done=useRef(close);done.current=close;
  useEffect(()=>{
    const modal=dialog.current!;
    modal.showModal();
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape')done.current();
      else if(e.key==='ArrowLeft')step(-1);
      else if(e.key==='ArrowRight')step(1);
      else return;
      e.preventDefault();e.stopPropagation();
    };
    window.addEventListener('keydown',key,true);
    try{display.current=createDisplay(canvas.current!);}catch{setFailed(true);}
    return ()=>{
      window.removeEventListener('keydown',key,true);
      display.current?.dispose();display.current=null;
      modal.close();
    };
  },[]);
  useEffect(()=>{
    try{
      if(display.current){setMounted(display.current.show(bp));setFailed(false);}
    }catch{setFailed(true);}
  },[bp]);
  return <dialog ref={dialog} onCancel={close} onClick={e=>e.stopPropagation()} aria-label="Inspection du vaisseau"
    className="fixed inset-0 m-auto h-[min(90dvh,810px)] w-[min(95vw,1250px)] overflow-hidden border border-sky-100/25 bg-[#030913] p-0 text-slate-100 backdrop:bg-black/85">
    <div className="relative flex h-full flex-col" style={{background:'radial-gradient(ellipse at 38% 42%, #1a354c, #081522 53%, #02060e 91%)'}}>
      <header className="flex items-center justify-between gap-2 border-b border-sky-100/15 px-4 py-2 sm:px-7">
        <div>
          <div className="font-telemetry text-[10px] uppercase tracking-[.22em] text-amber-200">Chantier naval　/　{String(index+1).padStart(2,'0')} · {hangar.length}</div>
          <h2 className="font-display text-xl font-bold tracking-wider sm:text-3xl" aria-live="polite">{bp.presetName}</h2>
        </div>
        <div className="ml-auto text-right">
          <div className="font-telemetry text-[10px] uppercase tracking-[.13em] text-sky-200">{bp.scale>21?'Méga-croiseur':SHIP_CLASSES[id].label}</div>
          <div className="font-telemetry text-lg sm:text-2xl">{yardLength(bp)}</div>
        </div>
        <button type="button" className={control+' ml-2'} aria-label="Retour au chantier" onClick={close}><X size={19}/></button>
      </header>
      <div className="relative min-h-0 flex-1">
        <canvas ref={canvas} aria-label={'Vue 3D de '+bp.presetName} className="block h-full w-full cursor-grab touch-none active:cursor-grabbing"/>
        {failed && <p className="absolute inset-0 grid place-items-center p-6 text-center">Aperçu 3D indisponible sur cet appareil.</p>}
        <div className="pointer-events-none absolute bottom-2 left-4 hidden text-[11px] text-sky-100/75 sm:block">Glisser pour pivoter · Molette pour zoomer</div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-1 border-t border-sky-100/15 bg-slate-950/50 px-3 py-2 sm:px-7">
        <div className="flex gap-1.5">
          <button type="button" className={control} aria-label="Vaisseau précédent" onClick={()=>step(-1)}><ChevronLeft size={17}/></button>
          <button type="button" className={control} aria-label="Vaisseau suivant" onClick={()=>step(1)}><ChevronRight size={17}/></button>
        </div>
        <div className="hidden gap-5 font-telemetry text-[11px] text-sky-100 sm:flex">
          <span>Envergure　{metrics.widthMeters.toFixed(1).replace('.',',')} m</span><span>{mounted.guns} canons</span>
          {mounted.turrets>0 && <span>{mounted.turrets} tourelles</span>}
        </div>
        <div className="flex gap-1.5">
          <button type="button" className={control} aria-label="Éloigner" onClick={()=>display.current?.magnify(.8)}><Minus size={16}/></button>
          <button type="button" className={control} aria-label="Recentrer" onClick={()=>display.current?.reset()}><RotateCcw size={15}/></button>
          <button type="button" className={control} aria-label="Rapprocher" onClick={()=>display.current?.magnify(1.25)}><Plus size={16}/></button>
        </div>
      </footer>
    </div>
  </dialog>;
}
