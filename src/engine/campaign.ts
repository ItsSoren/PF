import type { GameState } from './gameState';
import type { EnemyArch } from './enemyShipGenerator';

export const ACTS = ['Fréquence morte','Le prix du passage','Les voix jumelles','L’ombre du convoi',
  'Le pacte de verre','Les chantiers noirs','Le dernier relais','Le Silence'];
export const ORDERS = {
  scan: ['Scanner les relais','Approche le losange à moins de 160 m. Chaque balise révèle la suivante.'],
  rescue: ['Relever les capsules','Approche à moins de 115 m et freine sous 85 m/s (X).'],
  jump: ['Changer de système','Carte (M) · sélectionne un autre système et saute.'],
  hunt: ['Abattre des hostiles','Tab pour cibler, P pour poursuivre, G pour tirer, B pour lancer un missile.'],
  escort: ['Détruire les escorteurs','Cherche les corvettes et les frégates. Tab change de cible.'],
  wreck: ['Récupérer les épaves','Reste à moins de 135 m des débris avant les pillards.'],
  extract: ['Extraire des ressources','Économie · extraction du secteur. Libère la soute au marché si nécessaire.'],
  refine: ['Raffiner une cargaison','Économie · transforme les matières brutes à la raffinerie.'],
  trade: ['Vendre au marché','Économie · vends une partie du stock aux marchands du secteur.'],
  cruiser: ['Neutraliser le croiseur','Évite son axe de tir et approche par le flanc.'],
  carrier: ['Neutraliser le porte-vaisseaux','Traverse son écran de chasse et vise ses hangars.'],
  destroyer: ['Neutraliser le destroyer','Cible ses sections et esquive le canon lourd.'],
  dreadnought: ['Détruire le cuirassé','Attaque les sections exposées entre deux salves.'],
} as const;
export type Order = keyof typeof ORDERS;
export type Stage = [Order, number];
type Mission = { name:string; radio:string; stages:Stage[]; alternate?:Stage[] };
const m = (name:string,radio:string,stages:Stage[],alternate?:Stage[]):Mission => ({name,radio,stages,alternate});
export const MISSIONS: Mission[] = [
  m('Une voix dans la nuit','Vey · On capte un SOS vieux de vingt ans. Suis les éclats dorés. Je couvre tes six heures.',[['scan',2],['hunt',2],['wreck',1]]),
  m('Les naufragés','Iris · Le sas a cédé. Il reste des signes vitaux entre les plaques de blindage.',[['rescue',2],['scan',1],['hunt',3]]),
  m('Saut à vide','Vey · La boîte noire indique un point de rendez-vous hors du système. La signature est la nôtre.',[['jump',1],['scan',3],['escort',1]]),
  m('Fausse piste','Iris · Deux groupes réclament les données. Écarte les chasseurs ou fais évacuer les témoins.',[['hunt',4],['wreck',2]],[['rescue',3],['jump',1],['scan',2]]),
  m('L’indicatif','Vey · Le pilote qui a enregistré cet appel, c’est moi. Je n’étais pas né.',[['escort',2],['wreck',1],['jump',1]]),
  m('Dette d’oxygène','Iris · La prochaine station ne distribue plus d’air sans paiement. Les prospecteurs ont besoin de nous.',[['extract',1],['trade',1],['rescue',2]]),
  m('Poussière de verre','Vey · Ces douilles proviennent de nos propres fonderies. Retrouve la raffinerie.',[['scan',3],['hunt',4],['extract',1],['refine',1]]),
  m('Droit de passage','Iris · Les corsaires taxent chaque départ. Force le blocus ou finance une traversée clandestine.',[['escort',3],['jump',1],['hunt',3]],[['trade',1],['jump',2],['rescue',3]]),
  m('Le passeur','Vey · Notre contact a éteint ses feux. On connaît seulement son dernier cap.',[['scan',4],['rescue',2],['wreck',2]]),
  m('Embarquement','Iris · Le passeur est à bord. Brise la ligne des frégates avant le départ.',[['hunt',4],['escort',3],['jump',1]]),
  m('Copie conforme','Vey · Chaque balise nous renvoie un ordre avec huit secondes d’avance.',[['scan',4],['hunt',5],['wreck',2]]),
  m('Le troisième pilote','Iris · Notre manifeste compte un siège en trop. Retrouve son occupant.',[['jump',1],['rescue',4],['escort',2]]),
  m('En miroir','Vey · Les corsaires connaissent notre formation. Détourne leur attention ou suis les transmissions.',[['hunt',6],['escort',3]],[['scan',5],['jump',1],['wreck',2]]),
  m('Le coffre','Iris · La clé se trouve dans les transpondeurs de la garde. Récupère-les entiers.',[['escort',3],['wreck',3],['scan',3]]),
  m('Contrechamp','Vey · On a déchiffré leurs archives. Ils évacuaient des familles, pas des armes.',[['rescue',3],['hunt',6],['jump',1]]),
  m('Masse silencieuse','Iris · Les capteurs passent au noir. Une coque immense vient de masquer le soleil.',[['scan',3],['escort',2],['cruiser',1]]),
  m('Le sillage','Vey · Chaque débris porte le numéro du convoi disparu. Fouille avant les pillards.',[['wreck',3],['rescue',4],['hunt',5]]),
  m('Nuit blanche','Iris · Les survivants ont faim. Ravitaille-les ou ouvre une route aux secours.',[['extract',1],['refine',1],['trade',1],['jump',1]],[['escort',4],['cruiser',1],['rescue',3]]),
  m('Marée basse','Vey · Le champ de débris bouge. Quelque chose passe en dessous.',[['scan',4],['cruiser',1],['wreck',3]]),
  m('La coque vide','Iris · Pas un corps à bord. Les couchettes sont encore chaudes.',[['hunt',6],['cruiser',1],['scan',4],['jump',1]]),
  m('Les négociateurs','Vey · Deux délégations partent en même temps. Récupère leurs émissaires.',[['jump',1],['rescue',4],['escort',4]]),
  m('Sel et métal','Iris · Les pilotes ont accepté une trêve le temps de réparer les ponts.',[['extract',1],['refine',1],['jump',1],['scan',4]]),
  m('La clause oubliée','Vey · Le traité livre les archives aux vainqueurs. Sauve les témoins ou prends les preuves.',[['rescue',5],['jump',2],['hunt',5]],[['cruiser',1],['wreck',4],['scan',4]]),
  m('Incident de frontière','Iris · Une frégate vient de traverser le corridor civil, armes chargées.',[['escort',4],['hunt',7],['rescue',3]]),
  m('Verre brisé','Vey · Ils ont tiré sur la délégation. Suis les codes des assaillants.',[['cruiser',2],['wreck',2],['jump',1],['scan',3]]),
  m('Les docks sans nom','Iris · Les matricules sont effacés, les hangars tournent encore.',[['scan',4],['escort',3],['carrier',1]]),
  m('La ruche','Vey · Ils sortent des baies par paires. Perce leur écran.',[['hunt',8],['carrier',1],['wreck',3]]),
  m('Service de nuit','Iris · On peut acheter les plans ou libérer les ouvriers qui les ont dessinés.',[['trade',1],['jump',1],['scan',5],['escort',3]],[['carrier',1],['rescue',5],['jump',1]]),
  m('Fonderie orbitale','Vey · Les forges utilisent des fragments du convoi. Copie leur procédé.',[['wreck',3],['refine',1],['escort',4],['carrier',1]]),
  m('Mise à feu','Iris · Ils lancent les dernières coques. Empêche le départ du groupe aéronaval.',[['hunt',8],['carrier',2],['rescue',4],['jump',1]]),
  m('Le fil de cuivre','Vey · Il reste une ligne ouverte. Le destroyer la garde depuis vingt ans.',[['scan',5],['escort',4],['destroyer',1]]),
  m('L’angle mort','Iris · Les batteries longues ont une fenêtre de recharge. Profites-en.',[['destroyer',1],['wreck',4],['hunt',8]]),
  m('Sous serment','Vey · Si on détourne leur escorte, les prisonniers pourront sauter. Sinon, coupe le signal.',[['escort',5],['rescue',5],['jump',1]],[['scan',5],['destroyer',2],['wreck',2]]),
  m('L’antenne','Iris · La triangulation pointe derrière notre dernier relais. Vérifie les deux extrémités.',[['jump',1],['scan',4],['cruiser',1],['jump',1],['scan',4]]),
  m('La dernière porte','Vey · Le relais nous reconnaît comme membres du convoi. Le passage est ouvert.',[['carrier',1],['escort',4],['destroyer',1],['jump',1]]),
  m('L’arche','Iris · Elle transporte des mémoires humaines. Chaque écho que nous avons entendu était un passager.',[['scan',5],['hunt',8],['dreadnought',1],['wreck',3]]),
  m('Les dormeurs','Vey · Les premières capsules s’ouvrent. On ne pourra pas toutes les prendre.',[['rescue',5],['escort',5],['carrier',1],['rescue',4]]),
  m('La relève','Iris · La défense se regroupe de l’autre côté du saut. Intercepte les renforts.',[['jump',1],['cruiser',2],['hunt',8],['destroyer',1]]),
  m('Le nom de la Terre','Vey · Ce signal n’est pas un appel au secours. C’est une route de retour.',[['scan',6],['carrier',1],['wreck',4],['dreadnought',1]]),
  m('La voix qui reste','Iris · Décide. Diffuser la route à toute la flotte, ou escorter les derniers passagers en secret.',[['destroyer',1],['dreadnought',1],['scan',5],['jump',1]],[['carrier',1],['dreadnought',1],['rescue',6],['jump',1]]),
];

export interface Campaign {
  index:number; phase:number; count:number; running:boolean; choices:number;
}
export const initialCampaign:Campaign = {index:0,phase:0,count:0,running:false,choices:0};
export function stages(c:Campaign) {
  const mission = MISSIONS[c.index];
  return (c.choices & (1 << Math.floor(c.index/5))) && mission?.alternate ? mission.alternate : mission?.stages ?? [];
}
export function readCampaign(raw:unknown):Campaign {
  if (!raw || typeof raw !== 'object') return {...initialCampaign};
  const v = raw as Partial<Campaign>;
  const bounded = (n:unknown,max:number) => Number.isInteger(n) ? Math.min(max,Math.max(0,Number(n))) : 0;
  const c = {index:bounded(v.index,MISSIONS.length), choices:bounded(v.choices,255),phase:0,count:0,running:false};
  const list = stages(c);
  if (list.length) {
    c.phase = bounded(v.phase,list.length-1);
    c.count = bounded(v.count,list[c.phase][1]-1);
    c.running = v.running === true;
  }
  return c;
}
export function reward(index:number) { return 65 + 35*Math.floor(index/5) + (index%5===4 ? 120 : 0); }

export function setMission(state:GameState, running:boolean, alternate?:boolean):GameState {
  const c = state.progression.campaign ?? initialCampaign;
  if (!MISSIONS[c.index]) return state;
  const bit = 1 << Math.floor(c.index/5);
  const choices = alternate != null && MISSIONS[c.index].alternate && !c.phase && !c.count
    ? alternate ? c.choices | bit : c.choices & ~bit : c.choices;
  return {...state, progression:{...state.progression,campaign:{...c,running,choices}}};
}

export function recordOrder(state:GameState, event:Order):GameState {
  const c = state.progression.campaign;
  if (!c?.running) return state;
  const list = stages(c);
  const step = list[c.phase];
  if (!step || step[0] !== event) return state;
  const next = {...c,count:c.count+1};
  if (next.count >= step[1]) { next.count = 0; next.phase++; }
  const done = next.phase === list.length;
  if (done) {
    next.index++; next.phase=0; next.running=false;
  }
  return {...state, progression:{...state.progression,campaign:next},
    resources:done ? {...state.resources,credits:Math.min(9999999,state.resources.credits+reward(c.index))} : state.resources};
}

export function recordVictory(state:GameState, arch:EnemyArch) {
  const c = state.progression.campaign;
  const order = c?.running && stages(c)[c.phase]?.[0];
  if (order === 'hunt') return recordOrder(state,'hunt');
  if (arch === 'frigate' || arch === 'corvette') return recordOrder(state,'escort');
  if (arch === 'cruiser' || arch === 'carrier' || arch === 'destroyer' || arch === 'dreadnought') return recordOrder(state,arch);
  return state;
}

export function encounter(order:Order, index:number): EnemyArch[] {
  const wing:EnemyArch = index < 6 ? 'corsair' : index%2 ? 'bomber' : 'fighter';
  switch(order) {
    case 'escort': return index < 10 ? ['corvette','frigate'] : ['frigate','corvette',wing];
    case 'hunt': case 'wreck': return index < 3 ? ['fighter','corsair'] : [wing,'fighter',index < 12 ? 'corsair' : 'bomber'];
    case 'cruiser': case 'carrier': case 'destroyer': case 'dreadnought':
      return [order,wing,index < 25 ? 'corvette' : 'frigate'];
    default: return [];
  }
}
