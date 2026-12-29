import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { ShipInterior } from '../engine/shipInterior';
import { FlightDeck } from '../engine/flightDeck';
import { createVrCockpitRigFrame } from '../engine/webXrCockpit';
import type { FlightTelemetry } from '../engine/types';

export function CockpitPreview({telemetry,capital}:{telemetry:FlightTelemetry;capital:boolean}) {
  const [snapshot,setSnapshot]=useState<FlightTelemetry|null>(null);
  const dialog=useRef<HTMLDialogElement>(null);
  const canvas=useRef<HTMLCanvasElement>(null);
  const [error,setError]=useState(false);
  useEffect(()=>{
    const view=canvas.current, modal=dialog.current;
    if(!view||!modal||!snapshot)return;
    modal.showModal();
    let renderer:THREE.WebGLRenderer;
    try {
      renderer=new THREE.WebGLRenderer({canvas:view,alpha:true,antialias:true});
    } catch {
      setError(true);
      return ()=>modal.close();
    }
    const scene=new THREE.Scene();
    const frame=createVrCockpitRigFrame(), deck=new FlightDeck();
    frame.group.visible=true;
    frame.group.add(deck.group);
    deck.preview(snapshot);
    const bridge=capital?new ShipInterior(false,true,false):undefined;
    if(bridge){
      frame.aft.visible=false;
      bridge.addVrSigns();
      bridge.z=-4.5;
      bridge.update(0,1,snapshot.combat??null,'Passerelle');
      bridge.scene.position.copy(bridge.camera.position).negate();
      scene.add(bridge.scene);
    }
    const light=new THREE.DirectionalLight(0xffdfbd,3.2);
    light.position.set(-2,3,1);
    scene.add(frame.group,light,new THREE.HemisphereLight(0xbeeaff,0x5979ba,1.8));
    const camera=new THREE.PerspectiveCamera(76,1,.025,90);
    let yaw=0,pitch=-.38;
    const render=()=>{
      camera.rotation.set(pitch,yaw,0,'YXZ');
      renderer.render(scene,camera);
    };
    const observer=new ResizeObserver(()=>{
      const w=view.clientWidth,h=view.clientHeight;
      if(!w||!h)return;
      camera.aspect=w/h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,Math.sqrt(1100000/(w*h))));
      renderer.setSize(w,h,false);
      render();
    });
    observer.observe(view);
    let x=0,y=0;
    view.onpointerdown=e=>{
      view.setPointerCapture(e.pointerId);
      x=e.clientX;y=e.clientY;
    };
    view.onpointermove=e=>{
      if(!view.hasPointerCapture(e.pointerId))return;
      yaw+=(e.clientX-x)*.005;
      pitch=THREE.MathUtils.clamp(pitch+(e.clientY-y)*.004,-1.42,1.38);
      x=e.clientX;y=e.clientY;
      render();
    };
    return ()=>{
      observer.disconnect();
      view.onpointerdown=view.onpointermove=null;
      bridge?.dispose();
      deck.dispose();
      frame.dispose();
      renderer.dispose();
      if(!view.isConnected)renderer.forceContextLoss();
      modal.close();
    };
  },[snapshot,capital]);
  return <>
    <button type="button" className="w-full rounded border border-sky-300/35 bg-sky-400/10 py-2 text-xs text-sky-100 hover:bg-sky-400/20"
      onClick={()=>{setError(false);setSnapshot(telemetry)}}>Aperçu du cockpit</button>
    {snapshot&&<dialog ref={dialog} aria-label="Vue depuis le siège" onCancel={()=>setSnapshot(null)}
      className="fixed inset-0 m-auto overflow-hidden rounded-lg border border-sky-300/30 bg-slate-950 p-0 text-sky-100 backdrop:bg-black/85"
      style={{width:'min(94vw,1150px)',pointerEvents:'auto'}}>
      <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs">
        <span>Vue depuis le siège · Glisse pour regarder autour de toi</span>
        <button type="button" className="rounded border border-sky-200/30 px-3 py-2" onClick={()=>setSnapshot(null)}>Fermer</button>
      </div>
      {error&&<p className="p-3">Aperçu 3D indisponible sur cet appareil.</p>}
      <canvas ref={canvas} className="block w-full cursor-grab touch-none active:cursor-grabbing"
        style={{height:'min(73dvh,60vw + 110px)',background:'radial-gradient(ellipse at 15% 130%, #183755 48%, #4190af 51%, #0e2842 54%, #030813 69%)'}}/>
    </dialog>}
  </>;
}
