import { useState } from 'react';
import { ACTS, MISSIONS, ORDERS, stages, reward, type Campaign } from '../engine/campaign';

export interface OrdersProps {
  campaign:Campaign;
  onMission:(running:boolean, alternate?:boolean)=>string | undefined;
}

export function CampaignBoard({campaign:c,onMission,close}:OrdersProps & {close:()=>void}) {
  const [error,setError]=useState('');
  const mission=MISSIONS[c.index];
  const act=Math.floor(c.index/5);
  const choice=!!(c.choices & (1<<act));
  const [alternate,select]=useState(choice);
  const canChoose=mission?.alternate && c.phase===0 && c.count===0 && !c.running;
  const route=canChoose ? (alternate ? mission.alternate! : mission.stages) : stages(c);
  const order=route[c.phase]?.[0];
  const actNow=(running:boolean) => {
    const message=onMission(running,canChoose ? alternate : undefined);
    if(message) setError(message);
    else close();
  };
  if(!mission) return <section className="mb-4 border-l-2 border-amber-300 bg-amber-200/5 p-4 text-sm">
    <strong>Les voix du Silence · 40 / 40</strong>
    <p className="mt-2">{c.choices & 128 ? 'Les derniers passagers ont franchi le seuil. Sur la carte publique, la Terre reste une étoile anonyme.' :
    'La route de la Terre se dessine sur les écrans de toute la flotte. Une à une, les balises répondent.'}</p>
    <p className="mt-2 text-amber-200">Vey · On rentre, commandant. Cette fois, la voix est bien la mienne.</p>
  </section>;
  const action = order==='jump' ? 'Ouvrir la carte' : ['trade','refine','extract'].includes(order) ? 'Ouvrir l’économie' :
    order==='rescue'||order==='scan' ? 'Localiser le signal' : order==='wreck' ? 'Chercher une patrouille' : 'Engager la formation';
  return <section className="mb-4 overflow-hidden rounded border border-sky-200/25 bg-gradient-to-br from-sky-900/40 to-black/60 p-4 text-left">
    <div className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-widest text-sky-200">
      <span>Acte {act+1} · {ACTS[act]}</span><span>{c.index+1} / 40</span>
    </div>
    <div className="mt-2 flex gap-1" aria-hidden>{ACTS.map((a,i)=><div key={a} className={`h-0.5 flex-1 ${i<act ? 'bg-sky-300' : i===act ? 'bg-amber-300' : 'bg-sky-200/20'}`}/>)}</div>
    <h3 className="mt-3 font-display text-lg font-bold text-white">{mission.name}</h3>
    <p className="my-2 text-sm leading-snug text-sky-100/85">{mission.radio}</p>
    {canChoose && <div className="my-3 flex gap-2">{[false,true].map((v,i)=>
      <button key={i} type="button" aria-pressed={alternate===v} onClick={()=>select(v)}
        className={`min-h-10 flex-1 rounded border text-xs ${alternate===v ? 'border-amber-300 bg-amber-300/10 text-amber-200':'border-white/20'}`}>
        {c.index===39 ? (v?'Protéger le secret':'Diffuser la route') : (v?'Route B':'Route A')}
      </button>)}</div>}
    <ol className="space-y-1 py-2 text-xs">
      {route.map(([kind,n],i)=><li key={i} className={`flex justify-between gap-2 ${i===c.phase ? 'text-amber-200' : i<c.phase?'text-emerald-300':'text-sky-200/65'}`}>
        <span>{i<c.phase?'✓':i===c.phase?'▶':'○'}　{ORDERS[kind][0]}</span><span>{i<c.phase?n:i===c.phase?c.count:0} / {n}</span>
      </li>)}
    </ol>
    <p className="text-xs text-sky-50">{ORDERS[order][1]}</p>
    <p className="my-2 text-[11px] text-sky-200/75">Prime {reward(c.index)} cr · Sauvegarde locale à chaque étape</p>
    {error && <p role="alert" className="mb-2 text-sm text-rose-200">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={()=>actNow(true)} className="min-h-11 flex-1 rounded bg-amber-200 px-3 text-xs font-bold text-slate-950">
        {action}
      </button>
      {c.running && <button type="button" onClick={()=>actNow(false)} className="min-h-11 rounded border border-sky-200/25 px-3 text-xs">Vol libre</button>}
    </div>
  </section>;
}