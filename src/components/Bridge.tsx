import { useEffect, useRef, useState } from 'react';
import { heading, paintInstrument, type ScreenPage } from '../engine/instruments';
import type { FlightTelemetry } from '../engine/types';
import './bridge.css';

type Props = { flight: FlightTelemetry; compact?: boolean; inset?: boolean };

function Instrument({ flight, side, inset }: Props & { side: 'port' | 'starboard' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pages: ScreenPage[] = side==='port' ? ['NAV','ÉCHO'] : ['SYST','TIR'];
  const [selected, select] = useState(0);
  const [closed, fold] = useState(false);
  const page = pages[selected];
  useEffect(()=>{
    if (ref.current && !closed) paintInstrument(ref.current,flight,page);
  },[flight,page,closed]);
  return <section className={'mfd mfd-'+side} aria-label={side==='port'?'Navigation et veille':'Systèmes et armement'}>
    {!closed && <canvas ref={ref} width={480} height={376} role="img"
      aria-label={page==='NAV'?flight.planetName+' · '+flight.planetAltitude+' · cap '+heading(flight)
        :page==='ÉCHO'?(flight.combat?.hostileCount??0)+' hostiles'
        :page==='TIR'?flight.combat?.activeWeaponLabel+' · '+flight.combat?.missileAmmo+' missiles'
        :'Intégrité des sept systèmes du vaisseau'}/>}
    <div className="mfd-keys">
      {pages.map((label,i)=><button type="button" key={label} aria-pressed={!closed && i===selected}
        onClick={()=>{ select(i); fold(false); }}>{label}</button>)}
      {!inset && <button type="button" aria-label={closed?'Déployer le panneau':'Replier le panneau'}
        aria-expanded={!closed} onClick={()=>fold(!closed)}>{closed?'+':'−'}</button>}
    </div>
  </section>;
}

export function Bridge({flight,compact,inset}:Props) {
  const cockpit=flight.cameraMode==='cockpit';
  if (!inset && (flight.webXr?.active || (flight.combat?.destroyedTimer??0)>0)) return null;
  const occupied=!!flight.combat?.activeDestroyerParts?.length;
  return <div className={'bridge'+(cockpit?' bridge-seat':'')+(inset?' bridge-inset':'')}>
    {!inset && cockpit && <>
      <div className="canopy-rail"/><div className="canopy-rail rail-stbd"/>
      <div className="bridge-cap" aria-label="Cap du vaisseau">
        <span style={{backgroundPositionX: -(flight.headingDeg??0)*2+'px'}}/>
        <strong>{heading(flight)}</strong>
      </div>
    </>}
    {(!compact || inset) && <>
      <Instrument flight={flight} side="port" inset={inset}/>
      {(!occupied || inset) && <Instrument flight={flight} side="starboard" inset={inset}/>}
    </>}
  </div>;
}
