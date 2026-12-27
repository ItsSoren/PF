import { useEffect, useRef, useState } from 'react';
import { stations, type Station } from '../engine/deckWalk';
import type { ShipInterior } from '../engine/shipInterior';
import { POWER_PRESETS, type PowerAllocation } from '../engine/capitalCombat';
import type { CombatTelemetry } from '../engine/types';
import './deckControls.css';

interface Props {
  deck:ShipInterior;
  name:string;
  combat?:CombatTelemetry;
  fighter?:string;
  onLeave:()=>void;
  onLaunch:()=>void;
  onSortie:()=>void;
  onPower:(a:PowerAllocation)=>void;
}

export function DeckControls({deck,name,combat,fighter,onLeave,onLaunch,onSortie,onPower}:Props){
  const [readout,setReadout]=useState(()=>read());
  function read(){
    return {station:deck.station,label:deck.label,lower:deck.lower,goal:deck.goal,
      moving:!!deck.travel,progress:Math.round(deck.liftProgress*100)};
  }
  const [localPower,allocate]=useState(POWER_PRESETS[0].allocation);
  const [deployed,deploy]=useState(false);
  const drag=useRef<{id:number;x:number;y:number}|null>(null);
  const pad=useRef<number|null>(null);
  const nub=useRef<HTMLSpanElement>(null);
  const sim=deck.simulation;
  const power=sim ? localPower : combat?.powerAllocation;
  const out=sim ? deployed : !!combat?.deployedFighterCount;
  const {station,goal,lower,moving}=readout;
  useEffect(()=>{
    const refresh=window.setInterval(()=>{
      const now=read();
      setReadout(old=>old.label===now.label && old.goal===now.goal && old.progress===now.progress &&
        old.lower===now.lower && old.moving===now.moving ? old : now);
    },75);
    function control(e:KeyboardEvent){
      if(e.altKey||e.ctrlKey||e.metaKey||e.code==='Tab') return;
      e.stopImmediatePropagation();
      if((e.code==='Space'||e.code==='Enter') && e.target instanceof HTMLButtonElement) return;
      e.preventDefault();
      if(e.type==='keyup') { deck.keys.delete(e.code); return; }
      if(e.repeat)return;
      if(e.code==='Escape'||e.code==='Digit5')onLeave();
      else if(e.code==='KeyE' && deck.station==='lift')deck.useLift();
      else if(!deck.travel)deck.keys.add(e.code);
    }
    const blur=()=>{deck.stop();drag.current=null;pad.current=null;if(nub.current)nub.current.style.transform='';};
    window.addEventListener('keydown',control,true);
    window.addEventListener('keyup',control,true);
    window.addEventListener('blur',blur);
    return ()=>{
      window.removeEventListener('keydown',control,true);
      window.removeEventListener('keyup',control,true);
      window.removeEventListener('blur',blur);
      window.clearInterval(refresh);
    };
  },[deck,onLeave]);
  const hull=Math.round(100*(combat?.hull??0)/Math.max(1,combat?.maxHull??1));
  return <section className="deck-ui" aria-label="À bord">
    <div className="deck-look" onPointerDown={e=>{
      if(drag.current)return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current={id:e.pointerId,x:e.clientX,y:e.clientY};
    }} onPointerMove={e=>{
      const d=drag.current;
      if(!d||d.id!==e.pointerId)return;
      deck.look(e.clientX-d.x,e.clientY-d.y);
      d.x=e.clientX;d.y=e.clientY;
    }} onLostPointerCapture={()=>{drag.current=null;}}/>
    <header>
      <div>
        <small>{sim?'SIMULATION  /  ATLAS':name+'  ·  COQUE '+hull+' %'}</small>
        <strong>{lower?'02':'01'}　{readout.label}</strong>
      </div>
      <nav aria-label="Guidage à pied">
        {(Object.keys(stations) as Station[]).map((id,i)=>
          <button type="button" key={id} disabled={moving} aria-pressed={goal===id||(!goal&&station===id)}
            onClick={()=>goal===id?deck.stop():deck.route(id)}>
            <span>{goal===id?'■':String(i+1).padStart(2,'0')}</span>{stations[id].name}
          </button>)}
      </nav>
      <button type="button" className="seat" onClick={onLeave}>{sim?'Quitter la visite':'Reprendre la barre'}</button>
    </header>
    {!sim && combat?.inCombat && <div className="deck-alert" role="alert">Alerte combat · Coque {hull} % · Échap pour piloter</div>}
    <div className="deck-pad" aria-label="Déplacement tactile"
      onPointerDown={e=>{if(pad.current===null){pad.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);}}}
      onPointerMove={e=>{
        if(e.pointerId!==pad.current)return;
        const r=e.currentTarget.getBoundingClientRect();
        const dx=(e.clientX-r.left-r.width/2)/(.32*r.width),dy=(e.clientY-r.top-r.height/2)/(.32*r.height);
        const len=Math.max(1,Math.hypot(dx,dy));
        deck.strafe=dx/len;deck.forward=-dy/len;
        if(nub.current)nub.current.style.transform='translate('+deck.strafe*85+'%,'+(-deck.forward*85)+'%)';
      }}
      onLostPointerCapture={()=>{
        pad.current=null;deck.strafe=deck.forward=0;if(nub.current)nub.current.style.transform='';
      }}><span ref={nub}/></div>
    <footer>
      {moving ? <div className="deck-help">{readout.label} · {readout.progress} %</div> :
        goal ? <button type="button" onClick={()=>deck.stop()}>Arrêter le guidage · {stations[goal].name}</button> :
        station==='lift' ? <button type="button" onClick={()=>deck.useLift()}>E · {lower?'Monter à la passerelle':'Descendre au hangar'}</button> :
        station==='hangar' ? <>
          {sim || !!combat?.fighterBayCapacity ? <button type="button" disabled={!sim&&!out&&combat?.hangarCanLaunch===false}
            onClick={()=>{ if(sim){ deck.demoLaunch=!deployed;deploy(!deployed); }else onLaunch(); }}>
              {out?'Rappeler':'Lancer'} les chasseurs
          </button>:<small>Pas de baie de chasse</small>}
          {fighter && !sim && !!combat?.fighterBayCapacity && combat?.hangarCanLaunch!==false &&
            <button type="button" onClick={onSortie}>Piloter · {fighter}</button>}
        </> : station==='reactor' ? <>
          <small>ARM {power?.weapons??34}　BCL {power?.shields??33}　MOT {power?.engines??33} %</small>
          <div className="deck-power">{POWER_PRESETS.map(p=>
            <button key={p.id} type="button" aria-pressed={power?.weapons===p.allocation.weapons && power?.shields===p.allocation.shields}
              onClick={()=>{ if(sim){ deck.demoPower=p.allocation;allocate(p.allocation); }else onPower(p.allocation); }}>{p.label}</button>)}</div>
        </> : <div className="deck-help">Choisis un poste pour t’y rendre<br/><span>ZQSD / WASD · Glisser pour regarder · Échap pour sortir</span></div>}
    </footer>
  </section>;
}
