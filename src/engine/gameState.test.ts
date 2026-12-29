/**
 * Automated test suite for unified versioned GameState:
 * - Default state structure (version, fleet, resources, sectors, progression)
 * - Save & load round-trip fidelity
 * - Migration from legacy v1 (`astraea_progression_v1` & `{ version: 1 }`)
 * - Migration from legacy v0 (`astraea_custom_ship_v5`, `v4`, `v1`)
 * - Sector visit & jump tracking
 * - Resilience against corrupt JSON, invalid ranges, and future versions
 *
 * Run with: `npm test` (or `tsx src/engine/gameState.test.ts`)
 */

import {
  FACTION_ORDER,
  generateEnemyShipSpec,
  resolveClassCounterMultiplier,
  SHIP_CLASS_ORDER,
  SHIP_CLASSES,
} from './enemyShipGenerator';
import {
  AI_FORMATIONS,
  applyDestroyerPartLoss,
  buildChainExplosionSchedule,
  CINEMATIC_COMBAT_ENVELOPE,
  computeFormationOffset,
  computeHitstopDuration,
  computeHullClearanceDist,
  computeSafeSpawnDist,
  createBaseDestroyerModifiers,
  DESTROYER_PART_DEFS,
  pickAiTargetByRole,
  resolveAiRoleForArch,
  stepHitstopTimer,
  stepTacticalAiState,
} from './destroyerAndAi';
import {
  applyMissileInterceptDamage,
  CAPITAL_COMBAT_PACING,
  CHARGE_LASER_CONFIG,
  computeHangarLaunchCapacity,
  computePowerMultipliers,
  HANGAR_ORDERS,
  HEAVY_MISSILE_CONFIG,
  normalizePowerAllocation,
  POWER_PRESETS,
  shiftPowerRail,
  stepChargeLaser,
} from './capitalCombat';
import {
  assignShipCaptain,
  BASE_COMMAND_POINTS,
  buyFleetShip,
  computeCommandPoints,
  renameFleetShip,
  selectFlagship,
  sellFleetShip,
  setFleetFormation,
  setShipAssignment,
  setShipRole,
} from './fleetManager';
import {
  awardCaptainXp,
  canUnlockPlan,
  computeFleetLevel,
  evaluateCampaignRoadmap,
  getCaptainRank,
  getEnemyAlertSummary,
  MAX_FLEET_SLOTS,
  shiftEnemyAlert,
  SHIP_BLUEPRINT_PLANS,
  spendResources,
} from './gameProgression';
import {
  formatFleeReportHeadline,
  getHyperspaceFleeChargeSec,
  resolveHyperspaceFleeOutcome,
} from './hyperspaceFlee';
import {
  generateSectorProfile,
  simulateSectorBotConflictStep,
} from './starSystemGenerator';
import {
  resolveUiHudMode,
  SHORT_TUTORIAL_STEPS,
  UI_MODE_META,
} from './uiMode';
import { HIGH_QUALITY_AO_CONFIG } from './lightweightAoPass';
import {
  decodePacket,
  decodePositionOnlyPacket,
  encodePacket,
  encodePositionOnlyPacket,
  filterSameSectorPilots,
  hashSystemCoords,
  isPlausiblePositionStep,
  POSITION_ONLY_PACKET_LENGTH,
} from '../multiplayer/turbowarpCloud';
import {
  isValidCloudShipCode,
  isValidFirestoreShipCode,
  isValidShipCode,
  UNIFIED_SHIP_CODE_REGEX,
} from './shipBlueprint';
import * as THREE from 'three';
import { FlightDeck } from './flightDeck';
import type { MapSnapshot } from './types';
import {
  computeComfortVignetteIntensity,
  computeSeatedHorizonRotation,
  createEmptyXrFlightInput,
  createXrControllerPrevState,
  DEFAULT_VR_COMFORT_SETTINGS,
  mapXrGamepadsToFlightInput,
  sanitizeVrComfortSettings,
} from './webXrCockpit';
import {
  clearGameState,
  createDefaultGameState,
  GAME_STATE_STORAGE_KEY,
  GAME_STATE_VERSION,
  LEGACY_GAME_STATE_V2_KEY,
  LEGACY_GAME_STATE_V3_KEY,
  LEGACY_GAME_STATE_V4_KEY,
  LEGACY_PROGRESSION_KEY,
  loadGameState,
  loadGameStateWithMeta,
  makeSectorKey,
  migrateGameState,
  recordSectorVisit,
  saveGameState,
  serializeGameState,
  toPlayerProgressionView,
  type StorageLike,
} from './gameState';
import {
  applyEmergencyRepairToShip,
  cancelRepairItem,
  canRunEmergencyRepair,
  clearRepairQueue,
  EMERGENCY_REPAIR_TARGET_PCT,
  enqueueAllShipRepairs,
  enqueueSubsystemRepair,
  estimateSubsystemRepair,
  moveRepairItem,
  setRepairItemPriority,
  stepEmergencyRepair,
  tickRepairQueue,
} from './repairBay';
import {
  computeShipBuildStats,
  createHistoryState,
  createShipModule,
  generateEditableHull,
  pushHistorySnapshot,
  redoHistoryState,
  undoHistoryState,
} from './shipModules';
import {
  CRUISER_RECOVERY_MIN_PCT,
  isCruiserRecovered,
} from './shipSubsystems';
import {
  addResourcesWithStorage,
  buyMarketResource,
  checkCombatReserve,
  computeDamageLoot,
  ECONOMY_CONFIG,
  ensureRescueCorvette,
  extractSectorResources,
  getResourceAmount,
  getSectorMarketQuotes,
  getStorageCapacity,
  needsRescueCorvette,
  refineResource,
  sellMarketResource,
} from './economyConfig';
import {
  clampEscortDistance,
  CRUISER_CALL_CHARGE_SEC,
  interruptCruiserCall,
  pickNextQuickSwitchShip,
  resolveCallableCruiser,
  SHIP_TRANSFER_DURATION_SEC,
  startCruiserCall,
  startShipTransfer,
  stepEscortKinematics,
  tickCruiserCall,
  tickShipTransfer,
} from './fleetOps';
import { MISSIONS, stages, setMission, recordOrder, recordVictory, reward, encounter } from './campaign';
import { detail as surface } from './surfaceDetail';
import { DeckWalk } from './deckWalk';
import { CapitalEnvelope } from './capitalEnvelope';
import { DESIGNS } from './fleetDesigns';
import {
  analyzeVoxelConnectivity, decodeShipCode, encodeCloudShipCode,
  cloneBlueprint,
  computeShipMetrics,
  encodeShipCode,
  LEGACY_LOCAL_V1_KEY,
  LOCAL_SHIP_KEY_V5,
  SHIP_PRESETS,
} from './shipBlueprint';
import {
  applySubsystemDamage,
  computeSubsystemEffects,
  createFullSubsystems,
  getSubsystemTier,
  selectSubsystemHit,
  SUBSYSTEM_ORDER,
} from './shipSubsystems';

class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  public getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  public setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  public removeItem(key: string): void {
    this.map.delete(key);
  }
  public has(key: string): boolean {
    return this.map.has(key);
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion échouée : ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion échouée (${message}) : attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`,
    );
  }
}

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`Assertion échouée (${message}) :\n  attendu: ${b}\n  reçu   : ${a}`);
  }
}

const tests: Array<{ name: string; run: () => void }> = [];
function test(name: string, run: () => void): void {
  tests.push({ name, run });
}

// 1. Default state & version
test('crée un état de jeu par défaut en version 5 avec flotte, ressources, secteurs, progression et file de réparation', () => {
  const state = createDefaultGameState(undefined, 1_700_000_000_000);
  assertEqual(state.version, GAME_STATE_VERSION, 'version du schéma');
  assertEqual(state.savedAt, 1_700_000_000_000, 'horodatage initial');
  assertEqual(state.fleet.unlockedSlots, 2, 'emplacements initiaux');
  assertEqual(state.fleet.ships.length, 2, 'vaisseaux de départ');
  assertEqual(state.fleet.activeId, 'slot-starter', 'vaisseau actif par défaut');
  assertEqual(state.fleet.formation, 'wedge', 'formation par défaut');
  assertEqual(state.fleet.spacing, 'medium', 'distance de formation par défaut');
  assertEqual(state.resources.credits, 180, 'crédits initiaux');
  assertEqual(state.sectors.current, null, 'secteur courant vide avant premier vol');
  assertEqual(state.sectors.totalJumps, 0, 'sauts initiaux');
  assertEqual(state.progression.upgrades.lasers, 1, 'niveau lasers initial');
  assertEqual(state.progression.kills, 0, 'ennemis abattus initial');

  const view = toPlayerProgressionView(state);
  assertEqual(view.cargo, state.resources, 'vue progression -> ressources');
  assertEqual(view.fleet, state.fleet, 'vue progression -> flotte');
});

test('recentrage VR indépendant du framerate et sans dérive de la visée',()=>{
  const front=new THREE.Vector3(0,0,-1);
  const recenter=.47;
  const head=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),-recenter);
  const rig=new THREE.Quaternion(), ship=new THREE.Quaternion();
  for(const hz of [72,90,120]){
    for(let i=0;i<5*hz;i++){
      ship.setFromEuler(new THREE.Euler(.2*Math.sin(i/hz),i/hz,.3,'YXZ'));
      computeSeatedHorizonRotation(ship,recenter,true,rig,1/hz,rig);
      const sight=front.clone().applyQuaternion(head).applyQuaternion(rig);
      assert(sight.distanceTo(front.clone().applyQuaternion(ship))<1e-6,'le viseur reste sur l’axe du vaisseau');
    }
  }
});

test('textures de relief partagées, normales unitaires et libération au dernier usage',()=>{
  for(const kind of ['stone','deck','plate'] as const){
    const a=surface(new THREE.MeshStandardMaterial(),kind);
    const b=surface(new THREE.MeshStandardMaterial(),kind);
    assert(a.normalMap===b.normalMap && a.normalMap!==null,'relief partagé');
    assert(a.aoMap===a.roughnessMap && a.aoMap!==null,'canaux R et G groupés');
    const data=(a.normalMap as THREE.DataTexture).image.data as Uint8Array;
    const packed=(a.aoMap as THREE.DataTexture).image.data as Uint8Array;
    let cavity=false,variation=false;
    for(let i=0;i<data.length;i+=4){
      const size=Math.hypot(data[i]-127.5,data[i+1]-127.5,data[i+2]-127.5);
      assert(Math.abs(size-127.5)<2,'normale unitaire');
      if(packed[i]<236)cavity=true;
      if(packed[i+1]!==packed[1])variation=true;
    }
    assert(cavity && variation,'occlusion et rugosité variables');
    let released=0;
    a.aoMap!.addEventListener('dispose',()=>{released++;});
    a.dispose();
    assertEqual(released,0,'encore utilisé');
    b.dispose();
    assertEqual(released,1,'une libération par texture');
  }
});

test('visite guidée entre les deux ponts, avec ou sans mouvements réduits',()=>{
  for(const reduced of [false,true]) for(const hz of [30,60]){
    const walk=new DeckWalk(reduced);
    assert(!walk.useLift(),'pas de traversée du plancher');
    for(const id of ['hangar','reactor','lift','bridge'] as const){
      walk.route(id);
      for(let i=0;i<30*hz && walk.goal;i++){
        walk.step(1/hz);
        assert(walk.floor>=-11 && walk.floor<=0,'cabine dans la cage');
        if(walk.floor<-.01 && walk.floor>-10.99) assert(walk.shutter>.99,'portes fermées');
      }
      assertEqual(walk.goal,null,'guidage terminé');
      assertEqual(walk.station,id,'arrivée au poste');
    }
    assertEqual(walk.floor,0,'remontée');
  }
});

test('la marche manuelle annule le guidage et respecte les cloisons',()=>{
  const walk=new DeckWalk();
  walk.route('hangar');
  walk.keys.add('KeyW');
  for(let i=0;i<150;i++) walk.step(.05);
  assertEqual(walk.goal,null,'priorité au pilote');
  assert(walk.z>=-5.84 && walk.z<-5,'verrière');
  walk.stop();
  walk.strafe=1;
  for(let i=0;i<150;i++) walk.step(.05);
  assert(walk.x>1 && walk.x<=1.48,'pupitres');
  walk.route('lift');
  for(let i=0;i<240;i++) walk.step(.05);
  assert(walk.useLift(),'départ manuel');
  assert(!walk.useLift(),'double activation bloquée');
  for(let i=0;i<70;i++) walk.step(.05);
  assertEqual(walk.floor,-11,'arrivée au hangar');
});

test('la proue et les flancs suivent le cap du méga-croiseur', () => {
  const shape=new CapitalEnvelope();
  const pos=new THREE.Vector3(50,-28,600);
  const hull=computeShipMetrics(DESIGNS.dreadnought[3]);
  shape.configure(hull);
  const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI*.5);
  shape.align(q);
  const local=(x:number,y:number,z:number)=>new THREE.Vector3(x,y,z).applyQuaternion(q).add(pos);
  assert(shape.clearance>2099,'dégagement des patrouilles');
  assert(shape.crosses(pos,local(0,0,-2600),local(0,0,-1700)),'impact frontal');
  assert(!shape.crosses(pos,local(1200,0,-2500),local(1200,0,2500)),'survol du flanc');
  const contact=new THREE.Vector3();
  assert(shape.separation(pos,local(0,hull.hullOrigin!.y,2010),35,contact),'impact poupe');
  assert(Math.abs(contact.x-125)<.001 && Math.abs(contact.z)<.001,'réponse dans le repère du jeu');
  shape.configure(computeShipMetrics(DESIGNS.fighter[3]));
  assertEqual(shape.clearance,0,'retour au chasseur');
});

test('le renfort de 3,2 km contourne le pilote en rejoignant sa formation',()=>{
  let pos={x:690,y:350,z:-3080},vel={x:-19,y:0,z:9};
  for(let i=0;i<800;i++){
    const step=stepEscortKinematics({pos,vel,playerPos:{x:0,y:0,z:0},playerForward:{x:0,y:0,z:-1},
      playerUp:{x:0,y:1,z:0},playerRight:{x:1,y:0,z:0},playerSpeed:0,behavior:'follow',
      distanceM:320,slotIndex:0,isCapital:true,hullClearanceM:2016,dt:.05});
    assert(step.distToPlayer>1700,'traversée de la zone réservée');
    pos=step.pos;vel=step.vel;
  }
  assert(pos.z>0,'escorte en position arrière');
});

test('longueur de coque réelle après transmission du plan de vol', () => {
  const size = (bp: typeof DESIGNS.fighter[number]) => computeShipMetrics(decodeShipCode(encodeShipCode(bp)));
  const scout = size(DESIGNS.fighter[3]);
  const heavy = size(DESIGNS.dreadnought[2]);
  const flagship = size(DESIGNS.dreadnought[3]);
  assert(Math.abs(scout.lengthMeters-6.3)<.01, 'microchasseur');
  assert(heavy.lengthMeters>2200 && heavy.lengthMeters<2400,'méga-croiseur');
  assert(Math.abs(flagship.lengthMeters-4200)<.01,'forteresse');
  assert(flagship.camBack>flagship.lengthMeters && flagship.boundingRadius>2100,'caméra et ombres');
});

test('chaque modèle de série est éditable, connexe et stable après sauvegarde', () => {
  const layouts = new Set<string>();
  for (const list of Object.values(DESIGNS)) for (const ship of list) {
    const code = encodeShipCode(ship);
    const reloaded = decodeShipCode(code);
    assert(analyzeVoxelConnectivity(ship).isValid, ship.presetName);
    assertEqual(encodeShipCode(reloaded),code,'restauration du plan');
    assertEqual(computeShipMetrics(reloaded).voxels,computeShipMetrics(ship).voxels,'volume');
    assertEqual(computeShipMetrics(reloaded).isCarrier,computeShipMetrics(ship).isCarrier,'baies');
    assertEqual(encodeCloudShipCode(ship).length,130,'relais');
    layouts.add(JSON.stringify(ship.top));
  }
  assertEqual(layouts.size,21,'silhouettes distinctes');
  assertEqual(encodeShipCode(decodeShipCode('0')),encodeShipCode(DESIGNS.fighter[0]),'ancien code');
});

test('deux itinéraires de campagne avec reprise, contrôle des cibles et prime unique', () => {
  const storage=new MemoryStorage();
  assertEqual(MISSIONS.length,40,'opérations');
  for (const alternate of [false,true]) {
    let state=createDefaultGameState(undefined,1000);
    for(let i=0;i<MISSIONS.length;i++) {
      const credits=state.resources.credits;
      state=setMission(state,true,alternate);
      const c=state.progression.campaign!;
      assertEqual(c.index,i,'ordre');
      for(const [kind,n] of stages(c)) {
        const patrol=encounter(kind,i);
        assertEqual(recordOrder(state,kind==='jump'?'scan':'jump'),state,'ignorer action hors objectif');
        if (kind==='carrier') assertEqual(recordVictory(state,'cruiser'),state,'mauvaise classe');
        for(let j=0;j<n;j++){
          state=patrol.length && kind!=='wreck' ? recordVictory(state,patrol[0]) : recordOrder(state,kind);
        }
        const checkpoint=state.progression.campaign;
        assert(saveGameState(state,storage,1001),'sauvegarde');
        state=loadGameState(storage);
        assert(checkpoint && state.progression.campaign,'état de campagne sauvegardé');
        for (const key of Object.keys(checkpoint) as Array<keyof typeof checkpoint>) {
          assertEqual(state.progression.campaign[key],checkpoint[key],'reprise '+key);
        }
      }
      assertEqual(state.resources.credits,credits+reward(i),'prime');
      assertEqual(recordOrder(state,'jump'),state,'pas de double récompense');
    }
    assertEqual(state.progression.campaign?.choices,alternate?255:0,'choix mémorisés');
    assertEqual(setMission(state,true),state,'fin de campagne');
  }
});
test('les modules personnalisés survivent à la sauvegarde locale',()=>{
  const storage = new MemoryStorage();
  const state=createDefaultGameState(undefined,123);
  const bp=state.fleet.ships[0].blueprint;
  bp.modules=[createShipModule('armor',1,{mirrorX:true,color:'#123456'})];
  assert(saveGameState(state,storage),'enregistrement');
  const saved=loadGameState(storage).fleet.ships[0].blueprint.modules;
  assert(saved?.length===1,'module restauré');
  for(const key of Object.keys(bp.modules[0]) as Array<keyof typeof saved[0]>) {
    assertEqual(saved[0][key],bp.modules[0][key],'module '+key);
  }
});


// 2. Round-trip save & load
test('sauvegarde et recharge fidèlement la flotte, les ressources, les secteurs et la progression', () => {
  const storage = new MemoryStorage();
  const customBp = cloneBlueprint(SHIP_PRESETS.arrow);
  customBp.presetName = 'Faucon Rebelle';
  const customCode = encodeShipCode(customBp);

  let state = createDefaultGameState(undefined, 1000);
  state = {
    ...state,
    fleet: {
      activeId: 'ship-rebel-3',
      unlockedSlots: 4,
      formation: 'echelon',
      spacing: 'far',
      purchaseCounter: 2,
      ships: [
        ...state.fleet.ships.map((s, idx) => ({
          ...s,
          assignment: idx === 0 ? ('deployed' as const) : ('docked' as const),
          role: idx === 0 ? ('screen' as const) : ('reserve' as const),
          captainId: idx === 0 ? 'cap-solen' : null,
        })),
        {
          id: 'ship-rebel-3',
          name: 'Faucon Rebelle',
          blueprint: customBp,
          code: customCode,
          shipClass: 'corvette',
          status: 'damaged',
          hullPct: 72,
          captainId: null,
          role: 'flagship',
          assignment: 'flagship',
          subsystems: {
            propulsion: 65,
            shields: 48,
            hangars: 100,
            cockpit: 75,
            reactor: 24,
            power: 90,
            weapons: 0,
          },
        },
      ],
    },
    resources: {
      titane: 910,
      silicium: 420,
      plasma: 275,
      quantique: 19,
      credits: 4850,
      metaux: 140,
      cristaux: 95,
      gaz: 110,
      alliages: 80,
      composants: 62,
      carburant: 155,
    },
    progression: {
      upgrades: { lasers: 4, missiles: 3, shields: 5, hull: 2, engines: 4, mining: 3 },
      kills: 42,
      wrecksLooted: 11,
      asteroidsMined: 27,
      discoveredSystems: 3,
    },
  };

  const coordsA = {
    galaxy: { x: 0, y: 0, z: 0 },
    sector: { x: 122, y: 10, z: 124 },
    system: { x: 405, y: 9, z: 408 },
  };
  state = recordSectorVisit(state, {
    coords: coordsA,
    systemName: 'Vega-09',
    starType: 'Étoile A',
    planetCount: 6,
    coordsLabel: 'G 0·0·0 / S 122·10·124 / ★ 405·9·408',
    discovered: true,
    now: 2000,
  });

  const savedOk = saveGameState(state, storage, 5000);
  assert(savedOk, 'saveGameState retourne true');
  assert(storage.has(GAME_STATE_STORAGE_KEY), 'clé v2 écrite dans le stockage');

  const loaded = loadGameStateWithMeta(storage, { now: 6000 });
  assertEqual(loaded.source, 'current', 'source courante v2');
  assertEqual(loaded.migratedFromVersion, null, 'aucune migration nécessaire');
  assertEqual(loaded.state.version, GAME_STATE_VERSION, 'version v2 conservée');
  assertEqual(loaded.state.savedAt, 5000, 'savedAt conservé');
  assertEqual(loaded.state.fleet.activeId, 'ship-rebel-3', 'vaisseau actif restauré');
  assertEqual(loaded.state.fleet.unlockedSlots, 4, 'slots débloqués restaurés');
  assertEqual(loaded.state.fleet.formation, 'echelon', 'formation restaurée');
  assertEqual(loaded.state.fleet.spacing, 'far', 'distance de formation restaurée');
  assertEqual(loaded.state.fleet.purchaseCounter, 2, 'compteur d’achats restauré');
  assertEqual(loaded.state.fleet.ships.length, 3, '3 vaisseaux restaurés');
  assertEqual(loaded.state.fleet.ships[0].captainId, 'cap-solen', 'capitaine restauré');
  assertEqual(loaded.state.fleet.ships[0].role, 'screen', 'rôle restauré');
  assertEqual(loaded.state.fleet.ships[2].name, 'Faucon Rebelle', 'nom du vaisseau restauré');
  assertEqual(loaded.state.fleet.ships[2].shipClass, 'corvette', 'classe restaurée');
  assertEqual(loaded.state.fleet.ships[2].hullPct, 72, 'coque % restaurée');
  assertDeepEqual(
    loaded.state.fleet.ships[2].subsystems,
    {
      propulsion: 65,
      shields: 48,
      hangars: 100,
      cockpit: 75,
      reactor: 24,
      power: 90,
      weapons: 0,
    },
    'états des 7 fonctions sauvegardés et rechargés fidèlement',
  );
  assertDeepEqual(loaded.state.resources, state.resources, 'ressources restaurées');
  assertDeepEqual(loaded.state.progression.upgrades, state.progression.upgrades, 'améliorations restaurées');
  assertEqual(loaded.state.progression.kills, 42, 'kills restaurés');
  assertEqual(loaded.state.progression.wrecksLooted, 11, 'épaves restaurées');
  assertEqual(loaded.state.progression.asteroidsMined, 27, 'astéroïdes restaurés');
  assertEqual(loaded.state.progression.discoveredSystems, 4, 'systèmes découverts mis à jour');
  assertDeepEqual(loaded.state.sectors.current, coordsA, 'secteur courant restauré');
  const keyA = makeSectorKey(coordsA);
  assertEqual(loaded.state.sectors.visited[keyA]?.systemName, 'Vega-09', 'historique secteur restauré');
  assertEqual(loaded.state.sectors.visited[keyA]?.discovered, true, 'drapeau découverte restauré');
});

// 3. Migration from legacy v1 (`astraea_progression_v1`)
test('migre une ancienne sauvegarde v1 (astraea_progression_v1) vers v2 et la persiste', () => {
  const storage = new MemoryStorage();
  const shipBp = cloneBlueprint(SHIP_PRESETS.corvette);
  const shipCode = encodeShipCode(shipBp);

  const legacyV1Payload = {
    cargo: { titane: 310, silicium: 185, plasma: 90, quantique: 7, credits: 1450 },
    upgrades: { lasers: 3, missiles: 2, shields: 4, hull: 3, engines: 2, mining: 1 },
    kills: 19,
    wrecksLooted: 6,
    asteroidsMined: 14,
    activeId: 'legacy-corvette',
    unlockedSlots: 3,
    ships: [
      { id: 'slot-eolex', name: 'Éole-X (Standard)', code: '0' },
      { id: 'legacy-corvette', name: 'Corsaire MkII', code: shipCode },
    ],
  };
  storage.setItem(LEGACY_PROGRESSION_KEY, JSON.stringify(legacyV1Payload));

  const res = loadGameStateWithMeta(storage, { now: 9000 });
  assertEqual(res.source, 'migrated_v1', 'source migrée depuis v1');
  assertEqual(res.migratedFromVersion, 1, 'migratedFromVersion === 1');
  assertEqual(res.state.version, GAME_STATE_VERSION, 'version migrée en 2');
  assertDeepEqual(
    res.state.resources,
    {
      ...legacyV1Payload.cargo,
      metaux: ECONOMY_CONFIG.starterCargo.metaux,
      cristaux: ECONOMY_CONFIG.starterCargo.cristaux,
      gaz: ECONOMY_CONFIG.starterCargo.gaz,
      alliages: ECONOMY_CONFIG.starterCargo.alliages,
      composants: ECONOMY_CONFIG.starterCargo.composants,
      carburant: ECONOMY_CONFIG.starterCargo.carburant,
    },
    'cargo v1 migré vers resources avec dotation initiale bruts/transformés',
  );
  assertDeepEqual(res.state.progression.upgrades, legacyV1Payload.upgrades, 'upgrades v1 migrés');
  assertEqual(res.state.progression.kills, 19, 'kills v1 conservés');
  assertEqual(res.state.progression.wrecksLooted, 6, 'wrecksLooted v1 conservés');
  assertEqual(res.state.progression.asteroidsMined, 14, 'asteroidsMined v1 conservés');
  assertEqual(res.state.fleet.activeId, 'legacy-corvette', 'activeId v1 conservé');
  assertEqual(res.state.fleet.unlockedSlots, 3, 'unlockedSlots v1 conservé');
  assertEqual(res.state.fleet.ships.length, 2, 'flotte v1 conservée');
  assertEqual(res.state.fleet.ships[1].name, 'Corsaire MkII', 'nom du vaisseau v1 conservé');
  assertEqual(res.state.sectors.totalJumps, 0, 'secteurs initialisés proprement');
  assert(storage.has(GAME_STATE_STORAGE_KEY), 'migration automatiquement sauvegardée en v2');

  // Second load must read directly from v2 without re-migrating
  const secondLoad = loadGameStateWithMeta(storage, { now: 10000 });
  assertEqual(secondLoad.source, 'current', 'second chargement directement depuis v2');
  assertEqual(secondLoad.migratedFromVersion, null, 'pas de double migration');
});

// 4. Migration from legacy v0 ship-only save (`astraea_custom_ship_v5` and `v1` 12x12)
test('migre une très ancienne sauvegarde vaisseau seul v0 (v5 et v1 12x12) vers v2', () => {
  // v5 standalone ship
  const storageV5 = new MemoryStorage();
  const bpV5 = cloneBlueprint(SHIP_PRESETS.catamaran);
  bpV5.presetName = 'Nomade V5';
  storageV5.setItem(LOCAL_SHIP_KEY_V5, JSON.stringify(bpV5));

  const resV5 = loadGameStateWithMeta(storageV5, { now: 11000 });
  assertEqual(resV5.source, 'migrated_v0_ship', 'migration v0 depuis v5');
  assertEqual(resV5.migratedFromVersion, 0, 'migratedFromVersion === 0');
  assertEqual(resV5.state.fleet.activeId, 'slot-custom-1', 'vaisseau custom activé');
  assertEqual(resV5.state.fleet.ships[1].name, 'Nomade V5', 'nom du vaisseau v5 conservé');
  assert(storageV5.has(GAME_STATE_STORAGE_KEY), 'v2 persisté après migration v0');

  // v1 legacy 12x12 mask + 0..3 detail sliders
  const storageV1 = new MemoryStorage();
  const mask12 = new Array<boolean>(144).fill(false);
  for (let y = 3; y < 9; y++) {
    for (let x = 4; x < 8; x++) {
      mask12[y * 12 + x] = true;
    }
  }
  storageV1.setItem(
    LEGACY_LOCAL_V1_KEY,
    JSON.stringify({
      mode: 'custom',
      presetName: 'Relique 12x12',
      top: mask12,
      side: mask12,
      front: mask12,
      thrusterDensity: 3,
      textureWear: 3,
      panelDetail: 2,
    }),
  );

  const resV1 = loadGameStateWithMeta(storageV1, { now: 12000 });
  assertEqual(resV1.source, 'migrated_v0_ship', 'migration v0 depuis v1 12x12');
  assertEqual(resV1.state.fleet.ships[1].name, 'Relique 12x12', 'nom v1 conservé');
  assertEqual(resV1.state.fleet.ships[1].blueprint.top.length, 24 * 24, 'grille 12x12 convertie en 24x24');
  assertEqual(resV1.state.fleet.ships[1].blueprint.thrusterDensity, 8, 'curseurs 0..3 convertis vers 0..15');
});

// 5. Sector visits, revisits, jumps & no-op stability
test('suit les visites de secteurs, les sauts cumulés et reste idempotent sur même secteur', () => {
  let state = createDefaultGameState(undefined, 100);
  const sys1 = { galaxy: { x: 0, y: 0, z: 0 }, sector: { x: 1, y: 0, z: 0 }, system: { x: 10, y: 2, z: 3 } };
  const sys2 = { galaxy: { x: 0, y: 0, z: 0 }, sector: { x: 1, y: 0, z: 0 }, system: { x: 11, y: 2, z: 3 } };

  state = recordSectorVisit(state, {
    coords: sys1,
    systemName: 'Aurelia',
    starType: 'Étoile G',
    planetCount: 5,
    coordsLabel: 'G 0·0·0 / S 1·0·0 / ★ 10·2·3',
    now: 1000,
  });
  const sameRef = recordSectorVisit(state, {
    coords: sys1,
    systemName: 'Aurelia',
    starType: 'Étoile G',
    planetCount: 5,
    coordsLabel: 'G 0·0·0 / S 1·0·0 / ★ 10·2·3',
    now: 1500,
  });
  assertEqual(sameRef, state, 'appel identique sur le même secteur sans modification');

  state = recordSectorVisit(state, {
    coords: sys2,
    systemName: 'Borealis',
    starType: 'Étoile K',
    planetCount: 4,
    coordsLabel: 'G 0·0·0 / S 1·0·0 / ★ 11·2·3',
    isJump: true,
    discovered: true,
    now: 2000,
  });
  state = recordSectorVisit(state, {
    coords: sys1,
    systemName: 'Aurelia',
    starType: 'Étoile G',
    planetCount: 5,
    coordsLabel: 'G 0·0·0 / S 1·0·0 / ★ 10·2·3',
    isJump: true,
    now: 3000,
  });

  assertEqual(state.sectors.totalJumps, 2, '2 sauts comptabilisés');
  assertEqual(state.sectors.visited[makeSectorKey(sys1)].visitCount, 2, 'sys1 visité 2 fois');
  assertEqual(state.sectors.visited[makeSectorKey(sys2)].visitCount, 1, 'sys2 visité 1 fois');
  assertEqual(state.progression.discoveredSystems, 1, '1 découverte comptabilisée');
});

// 6. Corruption, out-of-range sanitization & future version handling
test('résiste aux sauvegardes corrompues, valeurs hors bornes et versions futures', () => {
  const corrupt = migrateGameState('{not valid json', { now: 500 });
  assertEqual(corrupt.source, 'default', 'JSON corrompu -> état par défaut');
  assert(corrupt.warnings.length > 0, 'avertissement signalé pour JSON corrompu');

  const dirtyV2 = migrateGameState({
    version: 2,
    savedAt: -50,
    fleet: {
      activeId: 'inexistant',
      unlockedSlots: 99,
      ships: [
        { id: 's1', name: '   ', code: '0' },
        { id: 's1', name: 'Doublon', code: '0' },
      ],
    },
    resources: { titane: -100, silicium: NaN, plasma: 999_999_999, quantique: 3.9, credits: '250' },
    sectors: { universeSeed: '', current: null, visited: {}, totalJumps: -4 },
    progression: {
      upgrades: { lasers: 0, missiles: 99, shields: -2, hull: 4, engines: '3', mining: NaN },
      kills: -10,
      wrecksLooted: 5.8,
      asteroidsMined: '12',
      discoveredSystems: 0,
    },
  });

  assertEqual(dirtyV2.state.fleet.activeId, 's1', 'activeId réparé sur un vaisseau valide');
  assertEqual(dirtyV2.state.fleet.ships.length, 1, 'doublon supprimé');
  assertEqual(dirtyV2.state.fleet.unlockedSlots, MAX_FLEET_SLOTS, 'slots bornés à MAX_FLEET_SLOTS');
  assertEqual(dirtyV2.state.resources.titane, 0, 'titane négatif borné à 0');
  assertEqual(dirtyV2.state.resources.silicium, 0, 'NaN borné à 0');
  assertEqual(dirtyV2.state.resources.plasma, 9_999_999, 'plasma borné au plafond');
  assertEqual(dirtyV2.state.resources.quantique, 3, 'quantique tronqué');
  assertEqual(dirtyV2.state.resources.credits, 250, 'chaîne numérique convertie');
  assertEqual(dirtyV2.state.progression.upgrades.lasers, 1, 'upgrade min clampé à 1');
  assertEqual(dirtyV2.state.progression.upgrades.missiles, 5, 'upgrade max clampé à 5');
  assertEqual(dirtyV2.state.progression.kills, 0, 'kills négatifs clampés à 0');
  assertEqual(dirtyV2.state.progression.wrecksLooted, 5, 'wrecksLooted tronqués');
  assertEqual(dirtyV2.state.progression.asteroidsMined, 12, 'asteroidsMined convertis');

  // Corrupt v3 in storage falls back cleanly to legacy v1 if present
  const storage = new MemoryStorage();
  storage.setItem(GAME_STATE_STORAGE_KEY, '<<<CORRUPT>>>');
  storage.setItem(LEGACY_PROGRESSION_KEY, JSON.stringify({ cargo: { credits: 777 }, kills: 8 }));
  const recovered = loadGameStateWithMeta(storage, { now: 7000 });
  assertEqual(recovered.source, 'migrated_v1', 'repli automatique sur v1 si v3 corrompu');
  assertEqual(recovered.state.resources.credits, 777, 'crédits v1 récupérés');
  assertEqual(recovered.state.progression.kills, 8, 'kills v1 récupérés');

  // Future version gracefully adapted
  const future = migrateGameState({
    version: 99,
    resources: { titane: 50, silicium: 10, plasma: 5, quantique: 1, credits: 999 },
  });
  assertEqual(future.state.version, GAME_STATE_VERSION, 'version future ramenée au schéma courant');
  assertEqual(future.state.resources.credits, 999, 'ressources préservées depuis version future');
  assert(future.warnings.length > 0, 'avertissement émis sur version future');

  // Deterministic serialization & clearGameState
  const s1 = JSON.stringify(serializeGameState(recovered.state, 4242));
  const s2 = JSON.stringify(serializeGameState(recovered.state, 4242));
  assertEqual(s1, s2, 'sérialisation déterministe');
  clearGameState(storage);
  assert(!storage.has(GAME_STATE_STORAGE_KEY), 'clearGameState supprime la clé v3');
  const freshAfterClear = loadGameState(new MemoryStorage());
  assertEqual(freshAfterClear.version, GAME_STATE_VERSION, 'état neuf valide après nettoyage');
});

// 7. Migration from legacy v2 (`aispaceslop_state_v2`) -> v3
test('migre une sauvegarde v2 (aispaceslop_state_v2) vers v3 avec métadonnées de flotte', () => {
  const storage = new MemoryStorage();
  const corvetteBp = cloneBlueprint(SHIP_PRESETS.corvette);
  const v2Payload = {
    version: 2,
    savedAt: 4200,
    fleet: {
      activeId: 's-corv',
      unlockedSlots: 3,
      ships: [
        { id: 'slot-eolex', name: 'Éole-X', code: '0' },
        { id: 's-corv', name: 'Corvette Libre', code: encodeShipCode(corvetteBp) },
      ],
    },
    resources: { titane: 200, silicium: 120, plasma: 50, quantique: 4, credits: 900 },
    sectors: {
      universeSeed: 'ASTRAEA-001',
      current: null,
      currentSystemName: '',
      currentCoordsLabel: '',
      visited: {},
      totalJumps: 5,
    },
    progression: {
      upgrades: { lasers: 2, missiles: 2, shields: 2, hull: 2, engines: 2, mining: 2 },
      kills: 10,
      wrecksLooted: 3,
      asteroidsMined: 6,
      discoveredSystems: 2,
    },
  };
  storage.setItem(LEGACY_GAME_STATE_V2_KEY, JSON.stringify(v2Payload));

  const res = loadGameStateWithMeta(storage, { now: 8000 });
  assertEqual(res.source, 'migrated_v2', 'migration détectée depuis v2');
  assertEqual(res.migratedFromVersion, 2, 'migratedFromVersion === 2');
  assertEqual(res.state.version, GAME_STATE_VERSION, 'version mise à jour en v3');
  assertEqual(res.state.fleet.activeId, 's-corv', 'activeId conservé');
  assertEqual(res.state.fleet.formation, 'wedge', 'formation par défaut ajoutée');
  assertEqual(res.state.fleet.ships[1].assignment, 'flagship', 'vaisseau amiral normalisé');
  assertEqual(res.state.fleet.ships[1].role, 'flagship', 'rôle amiral normalisé');
  assertEqual(res.state.fleet.ships[1].captainId, null, 'aucun capitaine IA sur le vaisseau amiral');
  assert(storage.has(GAME_STATE_STORAGE_KEY), 'v3 persisté automatiquement après migration v2');
});

// 8. Command points progression & complete fleet operations (buy, sell, assign, captain, role, formation, rename)
test('calcule les points de commandement selon la progression et gère achat, vente, capitaine, rôle, formation et sauvegarde', () => {
  const storage = new MemoryStorage();
  let state = createDefaultGameState(undefined, 1000);

  const initialCp = computeCommandPoints(state);
  assertEqual(initialCp.max, BASE_COMMAND_POINTS, 'PC initiaux = dotation de base');
  assertEqual(initialCp.used, 2, '2 chasseurs actifs au départ (1 + 1 PC)');

  // Increase progression & verify PC increases
  state = {
    ...state,
    resources: { titane: 2500, silicium: 1800, plasma: 900, quantique: 30, credits: 9500 },
    fleet: { ...state.fleet, unlockedSlots: 5 },
    sectors: { ...state.sectors, totalJumps: 6 },
    progression: {
      upgrades: { lasers: 3, missiles: 3, shields: 3, hull: 2, engines: 2, mining: 2 },
      kills: 12,
      wrecksLooted: 4,
      asteroidsMined: 5,
      discoveredSystems: 3,
      unlockedPlans: ['plan_frigate'],
    },
  };
  const boostedCp = computeCommandPoints(state);
  assert(boostedCp.max > initialCp.max, 'les PC augmentent avec la progression');
  assertEqual(boostedCp.max, BASE_COMMAND_POINTS + 4 + 3 + 5 + 3, 'somme exacte des bonus PC');

  // Buy a Rebel frigate (deterministic)
  const buyFrig = buyFleetShip(state, 'frigate');
  assert(buyFrig.ok, 'achat de frégate réussi');
  state = buyFrig.state;
  const frig = state.fleet.ships[state.fleet.ships.length - 1];
  assertEqual(frig.shipClass, 'frigate', 'classe frégate');
  assertEqual(frig.assignment, 'deployed', 'frégate déployée automatiquement car PC suffisants');
  assert(state.resources.credits < 9500, 'crédits débités à l’achat');

  // Rename, captain transfer, role change, formation change
  state = renameFleetShip(state, frig.id, 'Sentinelle Aurore');
  assertEqual(
    state.fleet.ships.find((s) => s.id === frig.id)?.name,
    'Sentinelle Aurore',
    'renommage appliqué',
  );

  const capRes = assignShipCaptain(state, frig.id, 'cap-vey');
  assert(capRes.ok, 'affectation capitaine réussie');
  state = capRes.state;
  assertEqual(
    state.fleet.ships.find((s) => s.id === frig.id)?.captainId,
    'cap-vey',
    'capitaine transféré sur la frégate',
  );
  assertEqual(
    state.fleet.ships.find((s) => s.id === 'slot-custom-1')?.captainId,
    null,
    'ancien poste du capitaine libéré sans doublon',
  );

  const roleRes = setShipRole(state, frig.id, 'screen');
  assert(roleRes.ok, 'changement de rôle réussi');
  state = roleRes.state;
  assertEqual(state.fleet.ships.find((s) => s.id === frig.id)?.role, 'screen', 'rôle garde à distance');

  state = setFleetFormation(state, 'line', 'far');
  assertEqual(state.fleet.formation, 'line', 'formation ligne');
  assertEqual(state.fleet.spacing, 'far', 'distance éloignée');

  // Switch flagship to the frigate
  const flagRes = selectFlagship(state, frig.id);
  assert(flagRes.ok, 'changement de vaisseau amiral réussi');
  state = flagRes.state;
  assertEqual(state.fleet.activeId, frig.id, 'frégate devenue vaisseau amiral');
  assertEqual(state.fleet.ships.find((s) => s.id === frig.id)?.captainId, null, 'joueur pilote l’amiral');

  // Dock an escort and verify PC drops
  const cpBeforeDock = computeCommandPoints(state).used;
  const dockRes = setShipAssignment(state, 'slot-custom-1', 'docked');
  assert(dockRes.ok, 'mise en réserve réussie');
  state = dockRes.state;
  assert(computeCommandPoints(state).used < cpBeforeDock, 'PC utilisés réduits après mise en réserve');

  // Sell a ship -> credits refunded; selling down to 1 ship blocks further sale
  const creditsBeforeSell = state.resources.credits;
  const sellRes = sellFleetShip(state, 'slot-custom-1');
  assert(sellRes.ok, 'vente réussie');
  state = sellRes.state;
  assert(state.resources.credits > creditsBeforeSell, 'crédits remboursés à la vente');

  // Save & reload v3 and verify full fleet state persisted
  assert(saveGameState(state, storage, 9999), 'sauvegarde flotte v3');
  const reloaded = loadGameState(storage);
  assertEqual(reloaded.fleet.activeId, frig.id, 'vaisseau amiral sauvegardé');
  assertEqual(reloaded.fleet.formation, 'line', 'formation sauvegardée');
  assertEqual(reloaded.fleet.spacing, 'far', 'distance sauvegardée');
  assertEqual(
    reloaded.fleet.ships.find((s) => s.id === frig.id)?.name,
    'Sentinelle Aurore',
    'nom de flotte sauvegardé',
  );

  // Refuses selling the last remaining ship
  const sellSecond = sellFleetShip(reloaded, 'slot-starter');
  assert(sellSecond.ok, 'vente avant-dernier vaisseau OK');
  const sellLast = sellFleetShip(sellSecond.state, frig.id);
  assert(!sellLast.ok, 'interdiction de vendre le dernier vaisseau');
});

// 9. Migration v3 -> v4 adding per-subsystem health
test('migre une sauvegarde v3 (aispaceslop_state_v3) vers v4 en initialisant les 7 fonctions', () => {
  const storage = new MemoryStorage();
  const corvetteBp = cloneBlueprint(SHIP_PRESETS.corvette);
  const v3Payload = {
    version: 3,
    savedAt: 5500,
    fleet: {
      activeId: 'v3-corv',
      unlockedSlots: 3,
      formation: 'echelon',
      spacing: 'close',
      purchaseCounter: 1,
      ships: [
        {
          id: 'slot-eolex',
          name: 'Éole-X',
          code: '0',
          shipClass: 'fighter',
          status: 'operational',
          hullPct: 100,
          captainId: 'cap-vey',
          role: 'escort',
          assignment: 'deployed',
        },
        {
          id: 'v3-corv',
          name: 'Corvette V3',
          code: encodeShipCode(corvetteBp),
          shipClass: 'corvette',
          status: 'damaged',
          hullPct: 60,
          captainId: null,
          role: 'flagship',
          assignment: 'flagship',
        },
      ],
    },
    resources: { titane: 150, silicium: 90, plasma: 40, quantique: 2, credits: 700 },
    sectors: {
      universeSeed: 'ASTRAEA-001',
      current: null,
      currentSystemName: '',
      currentCoordsLabel: '',
      visited: {},
      totalJumps: 2,
    },
    progression: {
      upgrades: { lasers: 1, missiles: 1, shields: 1, hull: 1, engines: 1, mining: 1 },
      kills: 4,
      wrecksLooted: 1,
      asteroidsMined: 2,
      discoveredSystems: 1,
    },
  };
  storage.setItem(LEGACY_GAME_STATE_V3_KEY, JSON.stringify(v3Payload));

  const res = loadGameStateWithMeta(storage, { now: 9000 });
  assertEqual(res.source, 'migrated_v3', 'migration détectée depuis v3');
  assertEqual(res.migratedFromVersion, 3, 'migratedFromVersion === 3');
  assertEqual(res.state.version, GAME_STATE_VERSION, 'version mise à jour en v4');
  assertDeepEqual(res.state.fleet.ships[0].subsystems, createFullSubsystems(), 'vaisseau intact initialisé à 100 %');
  assertEqual(res.state.fleet.ships[1].subsystems.propulsion, 60, 'vaisseau endommagé hérite de sa coque (60 %)');
  assert(storage.has(GAME_STATE_STORAGE_KEY), 'v4 persisté automatiquement après migration v3');
});

// 10. All 7 subsystems thresholds (75, 50, 25, 0 %) and deterministic hit routing
test('applique les effets définis à 75 %, 50 %, 25 % et 0 % sur les 7 fonctions et route les impacts de façon déterministe', () => {
  assertEqual(SUBSYSTEM_ORDER.length, 7, 'exactement 7 fonctions');
  assertEqual(getSubsystemTier(100), 'nominal', '100 % -> nominal');
  assertEqual(getSubsystemTier(75), 'tier75', '75 % -> tier75');
  assertEqual(getSubsystemTier(50), 'tier50', '50 % -> tier50');
  assertEqual(getSubsystemTier(25), 'tier25', '25 % -> tier25');
  assertEqual(getSubsystemTier(0), 'offline', '0 % -> offline');

  // Monotonic degradation for propulsion
  const prop100 = computeSubsystemEffects(createFullSubsystems());
  const prop75 = computeSubsystemEffects({ ...createFullSubsystems(), propulsion: 75 });
  const prop50 = computeSubsystemEffects({ ...createFullSubsystems(), propulsion: 50 });
  const prop25 = computeSubsystemEffects({ ...createFullSubsystems(), propulsion: 25 });
  const prop0 = computeSubsystemEffects({ ...createFullSubsystems(), propulsion: 0 });
  assert(prop100.thrustMult > prop75.thrustMult, 'propulsion 75 < 100');
  assert(prop75.thrustMult > prop50.thrustMult, 'propulsion 50 < 75');
  assert(prop50.thrustMult > prop25.thrustMult, 'propulsion 25 < 50');
  assertEqual(prop0.thrustMult, 0, 'propulsion 0 -> poussée coupée');
  assert(prop0.hyperspaceBlocked, 'propulsion 0 -> hyperespace bloqué');

  // Shields
  const shd50 = computeSubsystemEffects({ ...createFullSubsystems(), shields: 50 });
  const shd0 = computeSubsystemEffects({ ...createFullSubsystems(), shields: 0 });
  assertEqual(shd50.shieldCapMult, 0.75, 'bouclier 50 % -> capacité 0.75');
  assert(shd0.shieldsOffline && shd0.shieldCapMult === 0, 'bouclier 0 % -> coupé');

  // Hangars
  const hng50 = computeSubsystemEffects({ ...createFullSubsystems(), hangars: 50 });
  const hng0 = computeSubsystemEffects({ ...createFullSubsystems(), hangars: 0 });
  assertEqual(hng50.hangarCapMult, 0.75, 'hangars 50 % -> capacité 0.75');
  assert(hng0.hangarLaunchBlocked, 'hangars 0 % -> lancement bloqué');

  // Cockpit
  const ckp25 = computeSubsystemEffects({ ...createFullSubsystems(), cockpit: 25 });
  const ckp0 = computeSubsystemEffects({ ...createFullSubsystems(), cockpit: 0 });
  assertEqual(ckp25.lockTimeMult, 2.0, 'cockpit 25 % -> verrouillage ×2');
  assert(ckp0.lockBlocked && ckp0.gimbalMult === 0, 'cockpit 0 % -> verrouillage/visée coupés');

  // Reactor
  const rct0 = computeSubsystemEffects({ ...createFullSubsystems(), reactor: 0 });
  assertEqual(rct0.reactorOutputMult, 0.15, 'réacteur 0 % -> puissance 15 %');
  assert(rct0.hyperspaceBlocked, 'réacteur 0 % -> hyperespace bloqué');

  // Power bus
  const pwr0 = computeSubsystemEffects({ ...createFullSubsystems(), power: 0 });
  assert(pwr0.powerCut && pwr0.shieldsOffline && pwr0.fireBlocked && pwr0.hangarLaunchBlocked, 'alimentation 0 % -> coupure réseau');

  // Weapons
  const wpn25 = computeSubsystemEffects({ ...createFullSubsystems(), weapons: 25 });
  const wpn0 = computeSubsystemEffects({ ...createFullSubsystems(), weapons: 0 });
  assert(wpn25.missilesBlocked && !wpn25.fireBlocked, 'armes 25 % -> missiles bloqués, tir principal actif');
  assert(wpn0.fireBlocked && wpn0.missilesBlocked, 'armes 0 % -> tout armement coupé');

  // Deterministic hit routing by quadrant
  const bowHit1 = selectSubsystemHit(0, 0, -1, 12);
  const bowHit2 = selectSubsystemHit(0, 0, -1, 12);
  assertEqual(bowHit1, bowHit2, 'routage déterministe à séquence identique');
  assert(bowHit1 === 'cockpit' || bowHit1 === 'weapons', 'impact proue -> cockpit ou armes');

  const aftHit = selectSubsystemHit(0, 0, 1, 7);
  assert(aftHit === 'propulsion' || aftHit === 'reactor', 'impact poupe -> propulsion ou réacteur');

  const dmg = applySubsystemDamage(createFullSubsystems(), 200, 100, { x: 0, y: 0, z: 1 }, 5);
  assert(dmg.next[dmg.hitId] < 100 && dmg.next[dmg.hitId] >= 0, 'dégâts bornés entre 0 et 100');
});

// 11. Migration v4 -> v5 & repairQueue persistence
test('migre une sauvegarde v4 vers v5 et sauvegarde/charge la file de réparation', () => {
  const v4 = createDefaultGameState(undefined, 1000);
  const storage = new MemoryStorage();
  storage.setItem(
    LEGACY_GAME_STATE_V4_KEY,
    JSON.stringify({
      version: 4,
      savedAt: 1000,
      fleet: v4.fleet,
      resources: { titane: 400, silicium: 300, plasma: 200, quantique: 100, credits: 5000 },
      sectors: v4.sectors,
      progression: v4.progression,
    }),
  );

  const migrated = loadGameStateWithMeta(storage, { now: 2000 });
  assertEqual(migrated.source, 'migrated_v4', 'source migrée depuis v4');
  assertEqual(migrated.state.version, GAME_STATE_VERSION, 'version passée en v5');
  assertEqual(migrated.state.repairQueue.length, 0, 'file de réparation initialisée vide');

  // Add a docked damaged escort and enqueue a job to verify round-trip save/load
  let s: typeof migrated.state = {
    ...migrated.state,
    progression: {
      ...migrated.state.progression,
      unlockedPlans: ['plan_corvette', 'plan_cruiser'],
    },
    fleet: {
      ...migrated.state.fleet,
      unlockedSlots: MAX_FLEET_SLOTS,
    },
    resources: {
      titane: 600,
      silicium: 400,
      plasma: 250,
      quantique: 120,
      credits: 8000,
      alliages: 200,
      composants: 200,
      carburant: 200,
    },
  };
  const bought = buyFleetShip(s, 'corvette', 2100);
  assert(bought.ok, `achat corvette réussi (${bought.error ?? ''})`);
  s = bought.state;
  const corvetteId = s.fleet.ships[s.fleet.ships.length - 1].id;
  s = setShipAssignment(s, corvetteId, 'docked').state;
  s = {
    ...s,
    fleet: {
      ...s.fleet,
      ships: s.fleet.ships.map((sh) =>
        sh.id === corvetteId
          ? { ...sh, status: 'damaged' as const, subsystems: { ...createFullSubsystems(), propulsion: 40, weapons: 60 } }
          : sh,
      ),
    },
  };
  const enq = enqueueSubsystemRepair(s, corvetteId, 'propulsion', 'high', 2200);
  assert(enq.ok, 'réparation ajoutée pour persistance');

  const rtStorage = new MemoryStorage();
  saveGameState(enq.state, rtStorage, 2300);
  const loaded = loadGameStateWithMeta(rtStorage, { now: 2400 });
  assertEqual(loaded.source, 'current', 'lecture v5 courante');
  assertEqual(loaded.state.repairQueue.length, 1, '1 tâche persistée');
  assertEqual(loaded.state.repairQueue[0].priority, 'high', 'priorité persistée');
  assertEqual(loaded.state.repairQueue[0].status, 'active', 'statut actif persisté');
});

// 12. Cruiser repair bay rules
test('applique les règles de l’atelier du croiseur (hangar, coûts, priorités, tout réparer, remboursements, croiseur 0 %)', () => {
  let s = createDefaultGameState(undefined, 5000);
  s = {
    ...s,
    fleet: {
      ...s.fleet,
      unlockedSlots: MAX_FLEET_SLOTS,
    },
    resources: {
      titane: 1500,
      silicium: 1000,
      plasma: 600,
      quantique: 200,
      credits: 25000,
      metaux: 300,
      cristaux: 300,
      gaz: 300,
      alliages: 600,
      composants: 600,
      carburant: 400,
    },
  };
  const flagshipId = s.fleet.activeId;

  // Damage flagship (in flight) -> repair must be rejected
  s = {
    ...s,
    fleet: {
      ...s.fleet,
      ships: s.fleet.ships.map((sh) =>
        sh.id === flagshipId
          ? { ...sh, subsystems: { ...createFullSubsystems(), shields: 30 } }
          : sh,
      ),
    },
  };
  const denied = enqueueSubsystemRepair(s, flagshipId, 'shields', 'normal', 5010);
  assert(!denied.ok, 'refuse la réparation si le vaisseau n’est pas au hangar');

  // Cost & duration scaling by class
  const estFighter = estimateSubsystemRepair('fighter', 'propulsion', 0, 100);
  const estCorvette = estimateSubsystemRepair('corvette', 'propulsion', 0, 100);
  const estCruiser = estimateSubsystemRepair('cruiser', 'propulsion', 0, 100);
  assert(
    estCruiser.durationSec > estCorvette.durationSec && estCorvette.durationSec > estFighter.durationSec,
    'durée croissante selon la classe',
  );
  assert(
    (estCruiser.cost.credits ?? 0) > (estCorvette.cost.credits ?? 0) &&
      (estCorvette.cost.credits ?? 0) > (estFighter.cost.credits ?? 0),
    'coût croissant selon la classe',
  );

  // Add a disabled cruiser docked in hangar
  s = {
    ...s,
    progression: {
      ...s.progression,
      unlockedPlans: [...new Set([...(s.progression.unlockedPlans ?? []), 'plan_cruiser'])],
    },
  };
  const boughtCruiser = buyFleetShip(s, 'cruiser', 5020);
  assert(boughtCruiser.ok, `achat croiseur réussi (${boughtCruiser.error ?? ''})`);
  s = boughtCruiser.state;
  const cruiserId = s.fleet.ships[s.fleet.ships.length - 1].id;
  s = setShipAssignment(s, cruiserId, 'docked').state;
  s = {
    ...s,
    fleet: {
      ...s.fleet,
      ships: s.fleet.ships.map((sh) =>
        sh.id === cruiserId
          ? {
              ...sh,
              hullPct: 0,
              status: 'disabled_cruiser' as const,
              subsystems: {
                ...createFullSubsystems(),
                propulsion: 0,
                reactor: 0,
                shields: 50,
                weapons: 75,
              },
            }
          : sh,
      ),
    },
  };

  // Enqueue 3 separate jobs with same timestamp to verify priority sorting & reorder
  const creditsBefore = s.resources.credits;
  const r1 = enqueueSubsystemRepair(s, cruiserId, 'weapons', 'low', 6000);
  assert(r1.ok, 'ajout armes réussi');
  const r2 = enqueueSubsystemRepair(r1.state, cruiserId, 'shields', 'normal', 6000);
  assert(r2.ok, 'ajout boucliers réussi');
  const r3 = enqueueSubsystemRepair(r2.state, cruiserId, 'propulsion', 'critical', 6000);
  assert(r3.ok, 'ajout propulsion réussi');
  s = r3.state;
  assert(s.resources.credits < creditsBefore, 'ressources débitées à la mise en file');
  assertEqual(s.repairQueue[0].subsystemId, 'weapons', 'tâche active conservée tant que le vaisseau est au hangar');
  assertEqual(s.repairQueue[1].subsystemId, 'propulsion', 'priorité critique placée devant normale');

  // Reorder queued jobs even when timestamps match
  const shieldsItem = s.repairQueue.find((q) => q.subsystemId === 'shields')!;
  s = setRepairItemPriority(s, shieldsItem.id, 'critical').state;
  const movedUp = moveRepairItem(s, shieldsItem.id, 'up');
  assert(movedUp.ok, 'déplacement vers le haut réussi');
  s = movedUp.state;
  assertEqual(s.repairQueue[1].subsystemId, 'shields', 'boucliers passés devant propulsion');

  // Cancel a queued job -> 100% refund
  const creditsBeforeCancel = s.resources.credits;
  const cancelled = cancelRepairItem(s, shieldsItem.id);
  assert(cancelled.ok, 'annulation réussie');
  assert(
    cancelled.state.resources.credits === creditsBeforeCancel + (shieldsItem.cost.credits ?? 0),
    'remboursement intégral pour une tâche en attente',
  );

  // Clear queue -> refund remaining queued + active
  const cleared = clearRepairQueue(cancelled.state);
  assert(cleared.ok && cleared.state.repairQueue.length === 0, 'file vidée');
  assert(cleared.state.resources.credits > cancelled.state.resources.credits, 'remboursement au vidage');

  // "Tout réparer" queues all 4 damaged subsystems
  const allRes = enqueueAllShipRepairs(cleared.state, cruiserId, 'normal', 7000);
  assert(allRes.ok, 'tout réparer réussi');
  assertEqual(allRes.state.repairQueue.length, 4, '4 systèmes endommagés mis en file');

  // Tick enough time to finish propulsion -> still disabled because reactor is still 0 % (< 20 %)
  const propOnly = enqueueSubsystemRepair(cleared.state, cruiserId, 'propulsion', 'critical', 8000);
  assert(propOnly.ok, 'propulsion remise en file');
  const propDur = propOnly.state.repairQueue[0].durationSec;
  const halfTick = tickRepairQueue(propOnly.state, propDur / 2);
  assertEqual(halfTick.completed.length, 0, 'tâche toujours en cours à mi-durée');
  assert(
    halfTick.state.fleet.ships.find((sh) => sh.id === cruiserId)!.subsystems.propulsion > 0,
    'pourcentage interpolé pendant la réparation',
  );
  const donePropTick = tickRepairQueue(halfTick.state, propDur);
  assertEqual(donePropTick.completed.length, 1, 'réparation propulsion terminée');
  const partialCruiser = donePropTick.state.fleet.ships.find((sh) => sh.id === cruiserId)!;
  assertEqual(partialCruiser.subsystems.propulsion, 100, 'propulsion restaurée à 100 %');
  assertEqual(
    partialCruiser.status,
    'disabled_cruiser',
    'croiseur toujours immobilisé tant que le réacteur est sous 20 %',
  );

  // Repair reactor -> now both propulsion & reactor >= 20 %, so disabled_cruiser clears!
  const reactJob = enqueueSubsystemRepair(donePropTick.state, cruiserId, 'reactor', 'critical', 9000);
  assert(reactJob.ok, 'réacteur mis en file');
  const reactDur = reactJob.state.repairQueue[0].durationSec;
  const doneReactTick = tickRepairQueue(reactJob.state, reactDur);
  const recoveredCruiser = doneReactTick.state.fleet.ships.find((sh) => sh.id === cruiserId)!;
  assertEqual(recoveredCruiser.subsystems.reactor, 100, 'réacteur restauré à 100 %');
  assert(
    recoveredCruiser.status !== 'disabled_cruiser',
    'croiseur à 0 % redevient opérationnel/endommagé dès 20 % de propulsion et réacteur',
  );
});

// 13. Fast ship switching (< 3 s), follow/hold-distance escort & 20 s interruptible cruiser call
test('gère le changement rapide (< 3 s), le suivi/maintien de distance et l’appel du croiseur (20 s interruptible)', () => {
  assert(SHIP_TRANSFER_DURATION_SEC < 3, 'durée de changement strictement inférieure à 3 s');
  assertEqual(CRUISER_CALL_CHARGE_SEC, 20, 'charge d’appel du croiseur fixée à 20 s');

  // Transfer completes under 3 s and emits swap trigger once
  let transfer = startShipTransfer('ship-a', 'ship-b', 'Étoile-2');
  let swapCount = 0;
  let totalSec = 0;
  while (transfer.active && totalSec < 3) {
    const res = tickShipTransfer(transfer, 0.25);
    if (res.shouldSwap) swapCount += 1;
    transfer = res.state;
    totalSec += 0.25;
  }
  assert(!transfer.active, 'transfert terminé');
  assertEqual(swapCount, 1, 'échange déclenché exactement une fois');
  assert(totalSec < 3, `transfert achevé en ${totalSec.toFixed(2)} s (< 3 s)`);

  // Escort distance clamping
  assertEqual(clampEscortDistance(10), 80, 'distance min bornée à 80 m');
  assertEqual(clampEscortDistance(5000), 1200, 'distance max bornée à 1200 m');

  // Hold-distance pulls closer when too far and pushes away when too close
  const farStep = stepEscortKinematics({
    pos: { x: 0, y: 0, z: 900 },
    vel: { x: 0, y: 0, z: 0 },
    playerPos: { x: 0, y: 0, z: 0 },
    playerForward: { x: 0, y: 0, z: -1 },
    playerRight: { x: 1, y: 0, z: 0 },
    playerUp: { x: 0, y: 1, z: 0 },
    playerSpeed: 0,
    behavior: 'hold_distance',
    distanceM: 320,
    slotIndex: 0,
    isCapital: false,
    dt: 0.1,
  });
  assert(farStep.distToPlayer < 900, 'vaisseau éloigné se rapproche pour tenir la distance');

  const closeStep = stepEscortKinematics({
    pos: { x: 0, y: 0, z: 90 },
    vel: { x: 0, y: 0, z: 0 },
    playerPos: { x: 0, y: 0, z: 0 },
    playerForward: { x: 0, y: 0, z: -1 },
    playerRight: { x: 1, y: 0, z: 0 },
    playerUp: { x: 0, y: 1, z: 0 },
    playerSpeed: 0,
    behavior: 'hold_distance',
    distanceM: 320,
    slotIndex: 0,
    isCapital: false,
    dt: 0.1,
  });
  assert(closeStep.distToPlayer > 90, 'vaisseau trop proche s’écarte pour tenir la distance');

  // Follow steers toward player wake
  const followStep = stepEscortKinematics({
    pos: { x: 0, y: 0, z: 650 },
    vel: { x: 0, y: 0, z: 0 },
    playerPos: { x: 0, y: 0, z: -50 },
    playerForward: { x: 0, y: 0, z: -1 },
    playerRight: { x: 1, y: 0, z: 0 },
    playerUp: { x: 0, y: 1, z: 0 },
    playerSpeed: 120,
    behavior: 'follow',
    distanceM: 200,
    slotIndex: 0,
    isCapital: false,
    dt: 0.1,
  });
  assert(followStep.vel.z < 0, 'en mode Suivre le vaisseau accélère derrière le joueur');

  // Deterministic rebel fallback cruiser when player owns no separate cruiser
  const baseState = createDefaultGameState(undefined, 9000);
  const nextPick = pickNextQuickSwitchShip(baseState);
  assert(nextPick !== null && nextPick.id !== baseState.fleet.activeId, 'sélection rapide trouve un autre vaisseau');

  const callA = resolveCallableCruiser(baseState, 424242);
  const callB = resolveCallableCruiser(baseState, 424242);
  assert(callA.ok && callB.ok, 'résolution déterministe du croiseur rebelle');
  assertEqual(callA.cruiser.name, callB.cruiser.name, 'même croiseur rebelle pour une même graine');

  // Cruiser call charges for 20 s and supports interruption
  let callState = startCruiserCall(callA.cruiser, CRUISER_CALL_CHARGE_SEC);
  assertEqual(callState.phase, 'charging', 'phase charge démarrée');
  callState = tickCruiserCall(callState, 10).state;
  assertEqual(callState.phase, 'charging', 'toujours en charge à 10 s');
  const aborted = interruptCruiserCall(callState, 'Annulé par le pilote.');
  assertEqual(aborted.phase, 'interrupted', 'interruption propre pendant la charge');

  // Completing full 20 s triggers arrival
  let fullCall = startCruiserCall(callA.cruiser, CRUISER_CALL_CHARGE_SEC);
  const at19 = tickCruiserCall(fullCall, 19);
  assert(!at19.justArrived && at19.state.phase === 'charging', 'pas encore arrivé à 19 s');
  const at20 = tickCruiserCall(at19.state, 1);
  assert(at20.justArrived && at20.state.phase === 'arriving', 'arrivée déclenchée à 20 s');

  // Disabled cruiser (0 %) refuses the call per REGLES.md
  let stateWithDisabledCruiser: typeof baseState = {
    ...baseState,
    progression: {
      ...baseState.progression,
      unlockedPlans: ['plan_cruiser'],
    },
    fleet: {
      ...baseState.fleet,
      unlockedSlots: MAX_FLEET_SLOTS,
    },
    resources: { titane: 2000, silicium: 1500, plasma: 1000, quantique: 300, credits: 30000 },
  };
  const bought = buyFleetShip(stateWithDisabledCruiser, 'cruiser', 9100);
  assert(bought.ok, 'achat croiseur réussi');
  const crId = bought.state.fleet.ships[bought.state.fleet.ships.length - 1].id;
  stateWithDisabledCruiser = {
    ...bought.state,
    fleet: {
      ...bought.state.fleet,
      ships: bought.state.fleet.ships.map((sh) =>
        sh.id === crId ? { ...sh, hullPct: 0, status: 'disabled_cruiser' as const } : sh,
      ),
    },
  };
  const refused = resolveCallableCruiser(stateWithDisabledCruiser, 424242);
  assert(!refused.ok, 'un croiseur immobilisé à 0 % ne peut pas être appelé');
});

// 14. Prompt 9: disabled cruiser threshold (20% propulsion & reactor) + free slow emergency repair
test('exige 20 % de propulsion et réacteur pour réactiver le croiseur et répare gratuitement en urgence', () => {
  assertEqual(CRUISER_RECOVERY_MIN_PCT, 20, 'seuil minimal fixé à 20 %');
  assertEqual(EMERGENCY_REPAIR_TARGET_PCT, 20, 'cible de réparation d’urgence fixée à 20 %');

  const zeroSubs = {
    ...createFullSubsystems(),
    propulsion: 0,
    reactor: 0,
    hangars: 0,
  };
  assert(!isCruiserRecovered(zeroSubs), '0/0 non récupéré');
  assert(!isCruiserRecovered({ ...zeroSubs, propulsion: 20, reactor: 19 }), '20/19 encore bloqué');
  assert(!isCruiserRecovered({ ...zeroSubs, propulsion: 19, reactor: 20 }), '19/20 encore bloqué');
  assert(isCruiserRecovered({ ...zeroSubs, propulsion: 20, reactor: 20 }), '20/20 récupéré');
  assert(canRunEmergencyRepair(zeroSubs), 'réparation d’urgence disponible à 0 %');

  // Step slowly and verify zero cost & cap at 20%
  const mid = stepEmergencyRepair(zeroSubs, 5);
  assert(mid.subsystems.propulsion > 0 && mid.subsystems.propulsion < 20, 'progression lente propulsion');
  assert(mid.subsystems.reactor > 0 && mid.subsystems.reactor < 20, 'progression lente réacteur');
  assert(!mid.recovered, 'pas encore récupéré à 5 s');

  const full = stepEmergencyRepair(mid.subsystems, 30);
  assertEqual(full.subsystems.propulsion, 20, 'propulsion plafonnée à 20 %');
  assertEqual(full.subsystems.reactor, 20, 'réacteur plafonné à 20 %');
  assert(full.recovered, 'croiseur récupéré dès 20/20');
  assert(!canRunEmergencyRepair(full.subsystems), 'urgence inactive une fois à 20/20');

  // Full GameState emergency repair deducts zero resources and lifts disabled_cruiser
  let state = createDefaultGameState(undefined, 12000);
  state = {
    ...state,
    progression: {
      ...state.progression,
      unlockedPlans: ['plan_cruiser'],
    },
    fleet: {
      ...state.fleet,
      unlockedSlots: MAX_FLEET_SLOTS,
    },
    resources: { titane: 2000, silicium: 1500, plasma: 1000, quantique: 300, credits: 30000 },
  };
  const bought = buyFleetShip(state, 'cruiser', 12010);
  assert(bought.ok, 'achat croiseur réussi');
  const crId = bought.state.fleet.ships[bought.state.fleet.ships.length - 1].id;
  state = {
    ...bought.state,
    fleet: {
      ...bought.state.fleet,
      ships: bought.state.fleet.ships.map((sh) =>
        sh.id === crId
          ? { ...sh, hullPct: 0, status: 'disabled_cruiser' as const, subsystems: zeroSubs }
          : sh,
      ),
    },
  };
  const creditsBefore = state.resources.credits;
  const titaneBefore = state.resources.titane;
  const repaired = applyEmergencyRepairToShip(state, crId, 20);
  assert(repaired.changed && repaired.recovered, 'réparation d’urgence sur état complet réussie');
  assertEqual(repaired.state.resources.credits, creditsBefore, 'aucun crédit consommé');
  assertEqual(repaired.state.resources.titane, titaneBefore, 'aucun titane consommé');
  const afterCruiser = repaired.state.fleet.ships.find((sh) => sh.id === crId)!;
  assert(afterCruiser.status !== 'disabled_cruiser', 'statut disabled_cruiser levé');
  assert(afterCruiser.hullPct >= 20, 'coque minimale restaurée à 20 %');
});

// 15. Prompt 10: deterministic seed/class/faction hull generation, modules, undo/redo, cost/mass/energy
test('génère une coque déterministe, gère modules/symétrie/annuler/refaire et calcule coût/masse/énergie', () => {
  const g1 = generateEditableHull('pirates', 'corvette', 4242);
  const g2 = generateEditableHull('pirates', 'corvette', 4242);
  const g3 = generateEditableHull('central_empire', 'frigate', 4242);
  assertEqual(g1.displayName, g2.displayName, 'même nom pour graine/classe/faction identiques');
  assertEqual(encodeShipCode(g1.blueprint), encodeShipCode(g2.blueprint), 'coque strictement déterministe');
  assert(
    (g1.blueprint.modules?.length ?? 0) > 0,
    'modules de base attachés à la coque générée',
  );
  assert(
    encodeShipCode(g1.blueprint) !== encodeShipCode(g3.blueprint),
    'faction/classe différentes produisent une coque distincte',
  );

  // Cost / mass / energy reflect added & mirrored modules
  const baseMetrics = computeShipMetrics(g1.blueprint);
  const baseStats = computeShipBuildStats(g1.blueprint, baseMetrics, g1.blueprint.modules);
  const reactor = createShipModule('reactor', 9, { x: 0, mirrorX: false });
  const thrusterPair = createShipModule('thruster', 9, { x: 3.5, mirrorX: true });
  const withAdded = [...(g1.blueprint.modules ?? []), reactor, thrusterPair];
  const expandedStats = computeShipBuildStats(g1.blueprint, baseMetrics, withAdded);

  assert(expandedStats.massTons > baseStats.massTons, 'masse augmentée avec nouveaux modules');
  assert(
    (expandedStats.cost.titane ?? 0) > (baseStats.cost.titane ?? 0),
    'coût en titane augmenté avec nouveaux modules',
  );
  assert(
    expandedStats.energyGenMW > baseStats.energyGenMW,
    'énergie générée augmentée par le réacteur',
  );
  assert(
    expandedStats.energyUseMW > baseStats.energyUseMW,
    'énergie consommée augmentée par les propulseurs symétriques',
  );
  assertEqual(
    expandedStats.moduleInstances,
    baseStats.moduleInstances + 3,
    'symétrie X compte bien 2 propulseurs + 1 réacteur',
  );

  // Undo / redo history stack
  let hist = createHistoryState<number>();
  let cur = 1;
  hist = pushHistorySnapshot(hist, cur);
  cur = 2;
  hist = pushHistorySnapshot(hist, cur);
  cur = 3;
  const u1 = undoHistoryState(hist, cur);
  assertEqual(u1.value, 2, 'annuler revient à 2');
  hist = u1.state;
  cur = u1.value!;
  const r1 = redoHistoryState(hist, cur);
  assertEqual(r1.value, 3, 'refaire restaure 3');
});

// 16. Prompt 11: raw/refined resources, extraction, refinery, storage cap, damage-based loot, real repair costs
test('gère bruts/transformés, extraction, raffinerie, stockage limité, butin aux dégâts et vrais coûts de réparation', () => {
  let state = createDefaultGameState(undefined, 15000);
  const cap = getStorageCapacity(state);
  assert(cap >= ECONOMY_CONFIG.storage.baseCapacity, 'capacité de soute définie');

  // Extraction produces raw metaux, cristaux, gaz
  const beforeExt = state.resources;
  const ext = extractSectorResources(state, 9911);
  assert(ext.ok, 'extraction réussie');
  state = ext.state;
  assert(
    getResourceAmount(state.resources, 'metaux') > getResourceAmount(beforeExt, 'metaux') &&
      getResourceAmount(state.resources, 'cristaux') > getResourceAmount(beforeExt, 'cristaux') &&
      getResourceAmount(state.resources, 'gaz') > getResourceAmount(beforeExt, 'gaz'),
    'extraction produit métaux, cristaux et gaz bruts',
  );

  // Refinery transforms raw -> refined
  const refAll = refineResource(state, 'refine_alliages', 1);
  assert(refAll.ok, 'raffinage alliages réussi');
  assert(
    getResourceAmount(refAll.state.resources, 'alliages') >
      getResourceAmount(state.resources, 'alliages'),
    'métaux transformés en alliages',
  );
  const refFuel = refineResource(refAll.state, 'refine_carburant', 1);
  assert(refFuel.ok, 'raffinage carburant réussi');
  state = refFuel.state;

  // Limited storage caps physical gains while letting credits through
  const capped = addResourcesWithStorage(
    state.resources,
    { metaux: 99999, credits: 250 },
    cap,
  );
  assert(capped.used <= cap, 'soute respecte le plafond physique');
  assert((capped.overflow.metaux ?? 0) > 0, 'surplus détecté lorsque la soute est pleine');
  assertEqual(capped.stored.credits, 250, 'crédits non limités par la soute physique');

  // Damage-based loot scales positively with damage
  const lowDmg = computeDamageLoot(50, 'fighter', 123);
  const highDmg = computeDamageLoot(300, 'cruiser', 123);
  assert(
    (highDmg.credits ?? 0) > (lowDmg.credits ?? 0) &&
      (highDmg.metaux ?? 0) >= (lowDmg.metaux ?? 0),
    'butin proportionnel aux dégâts infligés',
  );

  // Real repair costs consume alliages, composants, carburant & credits
  const est = estimateSubsystemRepair('fighter', 'propulsion', 0, 100);
  assert(
    (est.cost.alliages ?? 0) > 0 &&
      (est.cost.composants ?? 0) > 0 &&
      (est.cost.carburant ?? 0) > 0 &&
      (est.cost.credits ?? 0) > 0,
    'réparation coûte de vraies ressources transformées et crédits',
  );
});

// 17. Prompt 12: sector market, combat engagement reserve, guaranteed rescue corvette
test('varie les prix du marché par secteur, exige une réserve avant combat et garantit une corvette de secours', () => {
  const qA = getSectorMarketQuotes('0:0:0|0:0:0|0:0:0', 'ASTRAEA-001');
  const qA2 = getSectorMarketQuotes('0:0:0|0:0:0|0:0:0', 'ASTRAEA-001');
  const qB = getSectorMarketQuotes('0:0:0|2:1:0|4:0:1', 'ASTRAEA-001');
  assertEqual(qA[0].buyPrice, qA2[0].buyPrice, 'cours déterministes pour un même secteur');
  assert(
    qA.some((item, i) => item.buyPrice !== qB[i].buyPrice),
    'cours différents selon le secteur',
  );

  // Buy & sell on sector market
  let state = createDefaultGameState(undefined, 16000);
  state = {
    ...state,
    resources: { ...state.resources, credits: 5000, metaux: 20 },
  };
  const buy = buyMarketResource(state, 'alliages', 5, 'sec-alpha');
  assert(buy.ok, 'achat marché réussi');
  assert(buy.state.resources.credits < 5000, 'crédits débités à l’achat');
  const sell = sellMarketResource(buy.state, 'metaux', 10, 'sec-alpha');
  assert(sell.ok, 'vente marché réussie');
  assert(
    getResourceAmount(sell.state.resources, 'metaux') === 10 &&
      sell.state.resources.credits > buy.state.resources.credits,
    'stock réduit et crédits encaissés à la vente',
  );

  // Combat engagement reserve check
  const ready = checkCombatReserve(state.resources);
  assert(ready.ok, 'réserve prête avec stock initial');
  const emptyCheck = checkCombatReserve({
    titane: 0,
    silicium: 0,
    plasma: 0,
    quantique: 0,
    credits: 0,
    carburant: 0,
    alliages: 0,
    composants: 0,
  });
  assert(!emptyCheck.ok, 'combat initié bloqué sans carburant ni pièces');

  // Guaranteed rescue corvette when all ships are wrecked/disabled
  const strandedState: typeof state = {
    ...state,
    resources: {
      titane: 0,
      silicium: 0,
      plasma: 0,
      quantique: 0,
      credits: 0,
      metaux: 0,
      cristaux: 0,
      gaz: 0,
      alliages: 0,
      composants: 0,
      carburant: 0,
    },
    fleet: {
      ...state.fleet,
      ships: state.fleet.ships.map((sh) => ({
        ...sh,
        hullPct: 0,
        status: 'wreck' as const,
      })),
    },
  };
  assert(needsRescueCorvette(strandedState), 'détecte l’absence totale de vaisseau pilotable');
  const rescued = ensureRescueCorvette(strandedState);
  assert(rescued.granted, 'corvette de secours attribuée gratuitement');
  assert(
    rescued.state.fleet.ships.some((sh) => sh.status === 'operational' && sh.shipClass === 'corvette'),
    'corvette opérationnelle présente dans la flotte',
  );
  assert(
    getResourceAmount(rescued.state.resources, 'carburant') >= 12,
    'réserve de secours minimale accordée',
  );
});

// 18. Prompt 13 — Cruiser hangar launch capacity & tactical orders
test('calcule la capacité de lancement du hangar selon son intégrité (chasseurs et corvettes) et les ordres', () => {
  assertEqual(HANGAR_ORDERS.length, 3, '3 ordres tactiques disponibles');
  const ids = HANGAR_ORDERS.map((o) => o.id);
  assert(
    ids.includes('attack_target') && ids.includes('protect_me') && ids.includes('return_to_hangar'),
    'ordres attaquer, protéger et rentrer présents',
  );

  const c100 = computeHangarLaunchCapacity(100, 6, 2, false);
  assertEqual(c100.maxFighters, 6, '100 % : 6 chasseurs');
  assertEqual(c100.maxCorvettes, 2, '100 % : 2 corvettes');
  assert(c100.canLaunch, '100 % : lancement actif');

  const c75 = computeHangarLaunchCapacity(75, 6, 2, false);
  assert(c75.maxFighters < c100.maxFighters && c75.maxFighters >= 4, '75 % : chasseurs réduits');
  assertEqual(c75.maxCorvettes, 1, '75 % : 1 corvette');

  const c50 = computeHangarLaunchCapacity(50, 6, 2, false);
  assertEqual(c50.maxCorvettes, 0, '50 % : plus de corvettes');
  assert(c50.maxFighters >= 1 && c50.maxFighters <= 3, '50 % : chasseurs seuls réduits');

  const c25 = computeHangarLaunchCapacity(25, 6, 2, false);
  assertEqual(c25.maxFighters, 1, '25 % : 1 chasseur minimal');
  assertEqual(c25.maxCorvettes, 0, '25 % : 0 corvette');

  const c0 = computeHangarLaunchCapacity(0, 6, 2, false);
  assert(!c0.canLaunch && c0.maxFighters === 0 && c0.maxCorvettes === 0, '0 % : lancement bloqué');

  const cDisabled = computeHangarLaunchCapacity(100, 6, 2, true);
  assert(!cDisabled.canLaunch, 'croiseur neutralisé : lancement bloqué même si hangars intacts');
});

// 19. Prompt 14 — Capital-ship combat mechanics
test('gère répartition énergie, laser à charge avec surchauffe, missiles interceptables et rythme ralenti', () => {
  // Power allocation invariants
  for (const preset of POWER_PRESETS) {
    const p = normalizePowerAllocation(preset.allocation);
    assertEqual(p.weapons + p.shields + p.engines, 100, `préréglage ${preset.id} somme à 100 %`);
  }
  const shifted = shiftPowerRail({ weapons: 34, shields: 33, engines: 33 }, 'weapons', 30);
  assertEqual(shifted.weapons + shifted.shields + shifted.engines, 100, 'décalage énergie conserve 100 %');
  assert(shifted.weapons > 50, 'armes augmentées');

  const wMult = computePowerMultipliers({ weapons: 70, shields: 15, engines: 15 });
  const sMult = computePowerMultipliers({ weapons: 15, shields: 70, engines: 15 });
  const eMult = computePowerMultipliers({ weapons: 15, shields: 15, engines: 70 });
  assert(wMult.weaponDmgMult > 1 && wMult.turretRateMult > 1, 'énergie armes booste dégâts & tourelles');
  assert(sMult.shieldRegenMult > 1 && sMult.shieldDelayMult < 1, 'énergie boucliers accélère regen');
  assert(eMult.thrustMult > 1 && eMult.turnMult > 1, 'énergie moteurs booste poussée & rotation');

  // Charge laser hold, release & overheat
  let laserState = { charging: false, charge: 0, cooldown: 0 };
  const mid = stepChargeLaser(laserState, true, false, false, CHARGE_LASER_CONFIG.chargeDurationSec * 0.6, 0.2);
  assert(mid.state.charging && mid.releasePower === 0 && mid.state.charge > 0.5, 'charge progressive');
  laserState = mid.state;
  const released = stepChargeLaser(laserState, false, false, false, 0.05, 0.55);
  assert(released.releasePower > 0.5, 'relâchement déclenche le tir chargé');
  assert(released.heatGain > 0 && released.triggeredOverheat, 'tir chargé sur forte chaleur déclenche la surchauffe');

  const blocked = stepChargeLaser({ charging: false, charge: 0, cooldown: 0 }, true, true, false, 0.5, 0.8);
  assert(!blocked.state.charging && blocked.releasePower === 0, 'surchauffe bloque la charge');

  // Interceptable heavy missiles
  const hit1 = applyMissileInterceptDamage(HEAVY_MISSILE_CONFIG.hp, 15);
  assert(!hit1.destroyed && hit1.hp > 0, 'missile lourd encaisse un premier tir');
  const hit2 = applyMissileInterceptDamage(hit1.hp, 20);
  assert(hit2.destroyed && hit2.hp === 0, 'missile lourd intercepté et détruit');

  // Slightly slower combat pacing
  assert(
    CAPITAL_COMBAT_PACING.enemySpeedMult < 1 &&
      CAPITAL_COMBAT_PACING.enemyTurnMult < 1 &&
      CAPITAL_COMBAT_PACING.enemyCooldownMult > 1 &&
      CAPITAL_COMBAT_PACING.missileSpeedMult < 1,
    'rythme des combats capitaux légèrement ralenti',
  );
});

// 20. Prompt 15 — Destroyer destructible parts & chain explosion finale
test('gère les 4 parties destructibles du destroyer et la destruction finale en plusieurs explosions', () => {
  assertEqual(DESTROYER_PART_DEFS.length, 4, '4 parties destructibles sur un destroyer');
  let mods = createBaseDestroyerModifiers();

  mods = applyDestroyerPartLoss(mods, 'weapons');
  assert(mods.fireCooldownMult > 1.5 && mods.heavySalvoBlocked, 'perte batterie lourde -> tirs ralentis & salve bloquée');

  mods = applyDestroyerPartLoss(mods, 'shields');
  assert(mods.shieldInstantLossRatio >= 0.5 && mods.shieldRegenMult < 0.3, 'perte générateur -> boucliers effondrés');

  mods = applyDestroyerPartLoss(mods, 'hangar');
  assert(mods.hangarDisabled, 'perte baie -> renforts chasseurs coupés');

  mods = applyDestroyerPartLoss(mods, 'engines');
  assert(mods.speedMult < 0.5 && mods.forceRetreat, 'perte propulseurs -> vitesse réduite & fuite forcée');

  const chain1 = buildChainExplosionSchedule(4242, 60, true);
  const chain2 = buildChainExplosionSchedule(4242, 60, true);
  assert(chain1.length >= 5, 'au moins 5 explosions en chaîne pour un destroyer');
  assert(chain1[chain1.length - 1].isFinalCore, 'dernière détonation = cœur final');
  assert(chain1[chain1.length - 1].delaySec > chain1[0].delaySec, 'explosions échelonnées dans le temps');
  assertEqual(chain1[2].offsetX, chain2[2].offsetX, 'séquence déterministe par graine');
});

// 21. Prompt 16 — Tactical AI states, formations & role-based target selection
test('enchaîne les états IA (patrouille, approche, attaque, esquive, repli), formations et choix de cibles par rôle', () => {
  // Formation offsets are deterministic and distinct
  assertEqual(AI_FORMATIONS.length, 4, '4 formations IA disponibles');
  const v0 = computeFormationOffset('wedge', 0, 3, 150);
  const v2 = computeFormationOffset('wedge', 2, 3, 150);
  assert(v0.x !== v2.x, 'slots distincts en formation en V');
  const c0 = computeFormationOffset('circle', 0, 4, 200);
  const c2 = computeFormationOffset('circle', 2, 4, 200);
  assert(c0.x !== c2.x || c0.z !== c2.z, 'positions réparties en cercle');

  // State machine transitions
  const sPatrol = stepTacticalAiState({
    current: 'patrol',
    aggro: false,
    dist: 2000,
    hpRatio: 1,
    shieldRatio: 1,
    phaseTimer: 1,
    tooClose: false,
    behindPlayer: false,
    forceRetreat: false,
    isCapital: false,
    recentlyHit: false,
  });
  assertEqual(sPatrol.next, 'patrol', 'hors aggro -> patrouille');

  const sApproach = stepTacticalAiState({
    current: 'patrol',
    aggro: true,
    dist: 2200,
    hpRatio: 1,
    shieldRatio: 1,
    phaseTimer: 0,
    tooClose: false,
    behindPlayer: false,
    forceRetreat: false,
    isCapital: false,
    recentlyHit: false,
  });
  assertEqual(sApproach.next, 'approach', 'aggro à distance -> approche');

  const sAttack = stepTacticalAiState({
    current: 'approach',
    aggro: true,
    dist: 800,
    hpRatio: 1,
    shieldRatio: 1,
    phaseTimer: 1,
    tooClose: false,
    behindPlayer: false,
    forceRetreat: false,
    isCapital: false,
    recentlyHit: false,
  });
  assertEqual(sAttack.next, 'attack', 'à portée -> attaque');

  const sEvade = stepTacticalAiState({
    current: 'attack',
    aggro: true,
    dist: 250,
    hpRatio: 0.9,
    shieldRatio: 0.5,
    phaseTimer: 2,
    tooClose: true,
    behindPlayer: false,
    forceRetreat: false,
    isCapital: false,
    recentlyHit: false,
  });
  assertEqual(sEvade.next, 'evade', 'trop proche -> esquive');

  const sRetreat = stepTacticalAiState({
    current: 'attack',
    aggro: true,
    dist: 700,
    hpRatio: 0.2,
    shieldRatio: 0,
    phaseTimer: 3,
    tooClose: false,
    behindPlayer: false,
    forceRetreat: false,
    isCapital: false,
    recentlyHit: true,
  });
  assertEqual(sRetreat.next, 'retreat', 'coque critique -> repli');

  // Role-based targeting
  assertEqual(resolveAiRoleForArch('destroyer'), 'line_breaker', 'rôle destroyer = briseur de ligne');
  assertEqual(resolveAiRoleForArch('corsair'), 'interceptor', 'rôle chasseur = intercepteur');

  const candidates = [
    { id: 'fighter-1', kind: 'fighter' as const, dist: 900, hpRatio: 1 },
    { id: 'player', kind: 'player' as const, dist: 1000, hpRatio: 1 },
    { id: 'cruiser-1', kind: 'cruiser' as const, dist: 1050, hpRatio: 1 },
  ];
  assertEqual(pickAiTargetByRole('interceptor', candidates)?.id, 'fighter-1', 'intercepteur cible chasseur d’escorte');
  assertEqual(pickAiTargetByRole('line_breaker', candidates)?.id, 'player', 'destroyer cible le vaisseau amiral');
});

// 22. Prompt 17 — Bombers, carriers, dreadnoughts, counter triangle & escort frigates
test('génère bombardiers, porte-vaisseaux et cuirassés avec triangle de contres et rôle d’escorte frégate', () => {
  assert(SHIP_CLASS_ORDER.includes('bomber'), 'classe bombardier présente');
  assert(SHIP_CLASS_ORDER.includes('carrier'), 'classe porte-vaisseaux présente');
  assert(SHIP_CLASS_ORDER.includes('dreadnought'), 'classe cuirassé présente');
  assertEqual(SHIP_CLASS_ORDER.length, 8, '8 classes de vaisseaux disponibles');

  // Deterministic generation across all 3 factions for the 3 new classes
  for (const factionId of FACTION_ORDER) {
    for (const cls of ['bomber', 'carrier', 'dreadnought'] as const) {
      const a = generateEnemyShipSpec(cls, 1337, factionId);
      const b = generateEnemyShipSpec(cls, 1337, factionId);
      assertEqual(a.displayName, b.displayName, `nom déterministe (${factionId}/${cls})`);
      assertEqual(a.blueprint.scale, b.blueprint.scale, `échelle déterministe (${factionId}/${cls})`);
      assertEqual(a.blueprint.detailSeed, b.blueprint.detailSeed, `graine déterministe (${factionId}/${cls})`);
      assertEqual(
        JSON.stringify(a.blueprint.top),
        JSON.stringify(b.blueprint.top),
        `coque déterministe (${factionId}/${cls})`,
      );
    }
  }

  // Counter triangle
  assert(
    resolveClassCounterMultiplier('bomber', 'dreadnought') > 1.5,
    'bombardiers forts contre cuirassés',
  );
  assert(
    resolveClassCounterMultiplier('corsair', 'bomber') > 1.5,
    'chasseurs forts contre bombardiers',
  );
  assert(
    resolveClassCounterMultiplier('frigate', 'bomber') > 1.2,
    'frégates d’escorte efficaces contre bombardiers',
  );
  assert(
    resolveClassCounterMultiplier('corsair', 'dreadnought') < 1.0,
    'chasseurs pénalisés contre cuirassés',
  );

  // AI roles & target priority
  assertEqual(resolveAiRoleForArch('bomber'), 'bomber', 'rôle bombardier');
  assertEqual(resolveAiRoleForArch('carrier'), 'carrier', 'rôle porte-vaisseaux');
  assertEqual(resolveAiRoleForArch('dreadnought'), 'line_breaker', 'rôle cuirassé');
  assertEqual(resolveAiRoleForArch('frigate'), 'escort_frigate', 'rôle frégate d’escorte');

  const mixedTargets = [
    { id: 'dread-1', kind: 'dreadnought' as const, dist: 1200, hpRatio: 1 },
    { id: 'bomber-1', kind: 'bomber' as const, dist: 1100, hpRatio: 1 },
    { id: 'fighter-1', kind: 'fighter' as const, dist: 1050, hpRatio: 1 },
    { id: 'player', kind: 'player' as const, dist: 950, hpRatio: 1 },
  ];
  assertEqual(pickAiTargetByRole('bomber', mixedTargets)?.id, 'dread-1', 'bombardiers priorisent les cuirassés');
  assertEqual(pickAiTargetByRole('interceptor', mixedTargets)?.id, 'bomber-1', 'chasseurs priorisent les bombardiers');
  assertEqual(pickAiTargetByRole('escort_frigate', mixedTargets)?.id, 'bomber-1', 'frégates d’escorte interceptent les bombardiers');

  // Round-trip persistence of dreadnought/carrier/bomber ships in GameState
  let state = createDefaultGameState(undefined, 9000);
  state = {
    ...state,
    resources: {
      ...state.resources,
      credits: 120000,
      titane: 5000,
      silicium: 5000,
      plasma: 5000,
      quantique: 1000,
      alliages: 2000,
      composants: 2000,
      carburant: 2000,
    },
    progression: {
      ...state.progression,
      unlockedPlans: ['plan_bomber'],
    },
    fleet: {
      ...state.fleet,
      unlockedSlots: MAX_FLEET_SLOTS,
    },
  };
  const boughtBomber = buyFleetShip(state, 'bomber', 9010);
  assert(boughtBomber.ok, `achat bombardier réussi (${boughtBomber.error ?? ''})`);
  const storage = new MemoryStorage();
  saveGameState(boughtBomber.state, storage, 9020);
  const reloaded = loadGameState(storage);
  assert(
    reloaded.fleet.ships.some((sh) => sh.shipClass === 'bomber'),
    'bombardier persisté après sauvegarde/chargement',
  );
});

// 23. Prompt 18 — Safe, contested & enemy sectors, bastions & bot conflicts
test('génère des secteurs sûrs, disputés et ennemis déterministes avec bastions producteurs et conflits de bots', () => {
  const origin = generateSectorProfile(12345, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 });
  assertEqual(origin.safety, 'safe', 'secteur d’origine toujours sûr');
  assertEqual(origin.dangerLevel, 1, 'danger initial minimal');
  assert(origin.hasStation, 'station présente dans le secteur d’origine');
  assert(!origin.hasAmbush, 'aucune embuscade dans le secteur d’origine');

  const sampleProfiles = [];
  for (let i = 1; i <= 40; i++) {
    const p1 = generateSectorProfile(12345, { x: 0, y: 0, z: 0 }, { x: i % 5, y: 0, z: Math.floor(i / 5) }, { x: i * 3, y: 1, z: i });
    const p2 = generateSectorProfile(12345, { x: 0, y: 0, z: 0 }, { x: i % 5, y: 0, z: Math.floor(i / 5) }, { x: i * 3, y: 1, z: i });
    assertEqual(p1.safety, p2.safety, `statut déterministe pour secteur ${i}`);
    assertEqual(p1.dangerLevel, p2.dangerLevel, `danger déterministe pour secteur ${i}`);
    assert(p1.dangerLevel >= 1 && p1.dangerLevel <= 5, 'danger borné entre 1 et 5');
    assert(p1.activities.some((a) => a.kind === 'patrol'), 'patrouilles présentes');
    assert(p1.activities.some((a) => a.kind === 'wreck'), 'épaves présentes');
    sampleProfiles.push(p1);
  }

  assert(sampleProfiles.some((p) => p.safety === 'safe'), 'au moins un secteur sûr généré');
  assert(sampleProfiles.some((p) => p.safety === 'contested'), 'au moins un secteur disputé généré');
  assert(sampleProfiles.some((p) => p.safety === 'enemy'), 'au moins un secteur ennemi généré');
  assert(sampleProfiles.some((p) => p.bastion !== null && p.bastion.productionPerTick > 0), 'bastions producteurs présents');
  assert(sampleProfiles.some((p) => p.activities.some((a) => a.kind === 'convoy')), 'convois présents');
  assert(sampleProfiles.some((p) => p.hasAmbush), 'embuscades présentes');

  const contested = sampleProfiles.filter((p) => p.safety === 'contested');
  const simA = simulateSectorBotConflictStep(contested, {}, 777, 10);
  const simB = simulateSectorBotConflictStep(contested, {}, 777, 10);
  assertDeepEqual(simA.nextControl, simB.nextControl, 'simulation bots strictement déterministe');

  const firstKey = contested[0].key;
  assert(simA.nextControl[firstKey].productionAccum > 0, 'le bastion accumule sa production');

  // Verify prolonged conflict can flip ownership on contested sectors
  const longSim = simulateSectorBotConflictStep(contested, simA.nextControl, 999, 10);
  assert(
    contested.some((p) => longSim.nextControl[p.key].ownerFactionId !== p.controllingFactionId) ||
      longSim.events.length > 0,
    'les bots contestent et produisent des événements de contrôle',
  );
});

// 24. Prompt 19 — Hyperspace flee charge scaling, interruption, recall & summary report
test('calcule la fuite en hypersaut selon la classe, compte interruptions et unités laissées sur place', () => {
  const f = getHyperspaceFleeChargeSec('fighter');
  const c = getHyperspaceFleeChargeSec('corvette');
  const fr = getHyperspaceFleeChargeSec('frigate');
  const cr = getHyperspaceFleeChargeSec('cruiser');
  const dr = getHyperspaceFleeChargeSec('dreadnought');
  assert(f < c && c < fr && fr < cr && cr < dr, 'temps de charge croissant selon la classe');

  const report = resolveHyperspaceFleeOutcome({
    shipClass: 'cruiser',
    chargeSec: cr,
    elapsedSec: cr + 4,
    interruptedCount: 2,
    fightersRecalled: 4,
    unitsOutsideLabels: ['Chasseur-2', 'Corvette-1'],
    lostCargoSummary: '-12 Métaux',
    hullDamagePct: 38,
    sectorName: 'Véga-IV',
    timestamp: 5000,
  });
  assertEqual(report.fightersRecovered, 2, '2 unités récupérées sur 4 rappelées');
  assertEqual(report.unitsLeftBehind.length, 2, '2 unités restées dans le secteur');
  assertEqual(report.interruptedCount, 2, 'interruptions comptabilisées');
  assert(formatFleeReportHeadline(report).includes('2 unité(s)'), 'résumé mentionne les unités laissées');

  // Persistence of stranded units per sector
  const state = createDefaultGameState(undefined, 11000);
  const withStranded = {
    ...state,
    sectors: {
      ...state.sectors,
      strandedUnitsBySector: {
        '0:0:0|1:0:0|2:0:0': ['Chasseur-2', 'Corvette-1'],
      },
    },
  };
  const storage = new MemoryStorage();
  saveGameState(withStranded, storage, 11010);
  const reloaded = loadGameState(storage);
  assertDeepEqual(
    reloaded.sectors.strandedUnitsBySector?.['0:0:0|1:0:0|2:0:0'],
    ['Chasseur-2', 'Corvette-1'],
    'unités laissées dans le secteur persistées',
  );
});

// 25. Prompt 20 — Blueprint plans, fleet levels, captain XP, enemy alert & 30-min roadmap
test('gère plans, niveaux de flotte, XP des capitaines, alerte ennemie et parcours de 30 minutes', () => {
  assertEqual(SHIP_BLUEPRINT_PLANS.length, 6, '6 plans de vaisseaux disponibles');

  const lv1 = computeFleetLevel({ kills: 0, wrecksLooted: 0, asteroidsMined: 0, discoveredSystems: 1 });
  const lvHigh = computeFleetLevel({
    kills: 14,
    wrecksLooted: 5,
    asteroidsMined: 10,
    discoveredSystems: 4,
    totalCaptainXp: 600,
  });
  assert(lvHigh.level > lv1.level && lvHigh.level >= 4, 'niveau de flotte progresse jusqu’au croiseur');

  // Captain XP & rank
  let capXp = awardCaptainXp({}, ['cap-vey', 'cap-sora'], 120);
  assertEqual(capXp['cap-vey'], 120, 'XP attribuée au capitaine');
  const rank = getCaptainRank('cap-vey', capXp['cap-vey']);
  assert(rank.level >= 2 && rank.bonusMult > 1, 'montée de rang augmente le bonus');
  capXp = awardCaptainXp(capXp, ['cap-vey'], 300);
  assert(getCaptainRank('cap-vey', capXp['cap-vey']).level > rank.level, 'XP cumulée débloque un rang supérieur');

  // Enemy alert thresholds
  assertEqual(getEnemyAlertSummary(shiftEnemyAlert(0, 10)).tier, 'low', 'alerte faible');
  assertEqual(getEnemyAlertSummary(shiftEnemyAlert(10, 20)).tier, 'watch', 'alerte vigilance');
  assertEqual(getEnemyAlertSummary(shiftEnemyAlert(30, 25)).tier, 'hunted', 'alerte chasse');
  assertEqual(getEnemyAlertSummary(shiftEnemyAlert(55, 30)).tier, 'manhunt', 'alerte traque active');

  // Blueprint plan gating
  const corvettePlan = SHIP_BLUEPRINT_PLANS.find((p) => p.id === 'plan_corvette')!;
  const cruiserPlan = SHIP_BLUEPRINT_PLANS.find((p) => p.id === 'plan_cruiser')!;
  const richCargo = {
    titane: 1000,
    silicium: 1000,
    plasma: 1000,
    quantique: 10,
    credits: 5000,
    metaux: 500,
    cristaux: 500,
    gaz: 500,
    alliages: 500,
    composants: 500,
    carburant: 500,
  };
  assert(
    !canUnlockPlan(cruiserPlan, {
      cargo: richCargo,
      fleetLevel: 1,
      kills: 0,
      wrecksLooted: 0,
      discoveredSystems: 1,
      unlockedPlans: [],
    }).ok,
    'plan croiseur verrouillé au début',
  );
  assert(
    canUnlockPlan(corvettePlan, {
      cargo: richCargo,
      fleetLevel: 1,
      kills: 1,
      wrecksLooted: 0,
      discoveredSystems: 1,
      unlockedPlans: [],
    }).ok,
    'plan corvette déblocable après la première victoire',
  );
  assert(
    canUnlockPlan(cruiserPlan, {
      cargo: richCargo,
      fleetLevel: 4,
      kills: 12,
      wrecksLooted: 3,
      discoveredSystems: 3,
      unlockedPlans: ['plan_corvette'],
    }).ok,
    'plan croiseur déblocable au niveau 4 avec ressources',
  );

  // 30-min roadmap
  const roadStart = evaluateCampaignRoadmap({
    fleetLevel: 1,
    kills: 0,
    wrecksLooted: 0,
    asteroidsMined: 0,
    discoveredSystems: 1,
    ownedClasses: ['fighter'],
    unlockedPlans: [],
    resources: richCargo,
  });
  assertEqual(roadStart.steps.length, 6, 'parcours en 6 étapes');
  assertEqual(roadStart.steps[0].timeWindow, '0–5 min', 'début 0–5 min');
  assertEqual(roadStart.steps[5].timeWindow, '25–30 min', 'fin 25–30 min');
  assert(!roadStart.cruiserUnlocked, 'croiseur non débloqué au départ');

  const roadDone = evaluateCampaignRoadmap({
    fleetLevel: 5,
    kills: 14,
    wrecksLooted: 4,
    asteroidsMined: 6,
    discoveredSystems: 3,
    ownedClasses: ['fighter', 'corvette', 'cruiser'],
    unlockedPlans: ['plan_corvette', 'plan_cruiser'],
    resources: richCargo,
  });
  assertEqual(roadDone.completedCount, 6, 'parcours complet atteint');
  assert(roadDone.cruiserUnlocked, 'premier croiseur validé');

  // Persistence of progression fields
  const state = createDefaultGameState(undefined, 12000);
  const savedState = {
    ...state,
    progression: {
      ...state.progression,
      unlockedPlans: ['plan_corvette'],
      captainXp: { 'cap-vey': 120 },
      enemyAlert: 42,
    },
  };
  const storage = new MemoryStorage();
  saveGameState(savedState, storage, 12010);
  const reloaded = loadGameState(storage);
  assertDeepEqual(reloaded.progression.unlockedPlans, ['plan_corvette'], 'plans débloqués persistés');
  assertEqual(reloaded.progression.captainXp?.['cap-vey'], 120, 'XP capitaine persistée');
  assertEqual(reloaded.progression.enemyAlert, 42, 'alerte ennemie persistée');
});

// 26. Prompts 21 & 22 — Simplified UI modes, tutorial & high-quality AO config
test('sélectionne correctement les modes d’interface, le tutoriel court et la passe AO haute qualité', () => {
  assertEqual(resolveUiHudMode({ shipClass: 'fighter', inCombat: false }), 'exploration', 'chasseur hors combat -> exploration');
  assertEqual(resolveUiHudMode({ shipClass: 'corvette', inCombat: false }), 'corvette', 'corvette -> mode corvette');
  assertEqual(resolveUiHudMode({ shipClass: 'fighter', inCombat: true }), 'corvette', 'combat actif -> mode corvette');
  assertEqual(resolveUiHudMode({ shipClass: 'cruiser', fighterBayCapacity: 6 }), 'cruiser', 'croiseur -> mode croiseur');
  assertEqual(resolveUiHudMode({ shipClass: 'carrier', fighterBayCapacity: 8 }), 'cruiser', 'porte-vaisseaux -> mode croiseur');

  assert(UI_MODE_META.exploration.showMarket && !UI_MODE_META.exploration.showHangar, 'exploration simplifiée');
  assert(UI_MODE_META.corvette.showCruiserCall && UI_MODE_META.corvette.showQuickSwitch, 'corvette orientée combat');
  assert(UI_MODE_META.cruiser.showHangar && UI_MODE_META.cruiser.showRepairBay, 'croiseur orienté commandement');
  assertEqual(SHORT_TUTORIAL_STEPS.length, 4, 'tutoriel court en 4 étapes');

  assert(
    HIGH_QUALITY_AO_CONFIG.sampleCount <= 8 &&
      HIGH_QUALITY_AO_CONFIG.intensity > 0 &&
      HIGH_QUALITY_AO_CONFIG.intensity <= 0.35,
    'AO haute qualité légère et calibrée',
  );
});

// 27. Prompt 24 — Position-only sector sync packet, sector filter & anti-teleport guard
test('synchronise uniquement les positions dans le secteur avec filtrage et garde-fou anti-téléportation', () => {
  const sysHashA = hashSystemCoords(1, 0, -1, 2, 1, 0, 3, -2, 4);
  const sysHashB = hashSystemCoords(1, 0, -1, 2, 1, 0, 9, -2, 4);
  const nowSec = Math.floor(Date.now() / 1000);

  const snap = {
    galaxyCoords: { x: 1, y: 0, z: -1 },
    sectorCoords: { x: 2, y: 1, z: 0 },
    systemCoords: { x: 3, y: -2, z: 4 },
    shipLocalFromStar: { x: 12_340, y: -4_560, z: 98_770 },
    shipForward: { x: 0.6, y: 0.0, z: -0.8 },
  } as MapSnapshot;

  const pkt = encodePositionOnlyPacket(
    { callsign: 'Vega-2', colorIndex: 4, modeCode: 1, snap },
    nowSec,
    sysHashA,
    456_789,
  );
  assertEqual(pkt.length, POSITION_ONLY_PACKET_LENGTH, 'paquet position-only = 120 chiffres exact');
  assert(/^\d{120}$/.test(pkt), 'paquet purement numérique compatible TurboWarp');
  assertEqual(pkt[0], '6', 'sentinelle v6 positions uniquement');

  const decodedSame = decodePositionOnlyPacket(2, pkt, sysHashA, true, true);
  assert(decodedSame !== null, 'décodage réussi');
  assertEqual(decodedSame.callsign, 'VEGA-2', 'indicatif conservé');
  assertEqual(decodedSame.clientId, 456_789, 'clientId conservé');
  assertEqual(decodedSame.colorIndex, 4, 'couleur conservée');
  assertEqual(decodedSame.modeCode, 1, 'mode de vol conservé');
  assert(decodedSame.sameSystem, 'même secteur détecté');
  assert(Math.abs(decodedSame.xMeters - 12_340) <= 10, 'position X fidèle à 10 m');
  assert(Math.abs(decodedSame.yMeters - -4_560) <= 10, 'position Y fidèle à 10 m');
  assert(Math.abs(decodedSame.zMeters - 98_770) <= 10, 'position Z fidèle à 10 m');
  assert(Math.abs(decodedSame.fwdX - 0.6) < 0.01 && Math.abs(decodedSame.fwdZ - -0.8) < 0.01, 'orientation fidèle');
  assertEqual(decodedSame.shipCode, '0', 'aucun blueprint transmis');
  assertEqual(decodedSame.pvpEnabled, false, 'PvP forcé à false');
  assertEqual(decodedSame.fireSeq, 0, 'aucun tir transmis');
  assertEqual(decodedSame.hitSlot, 0, 'aucune cible touchée transmise');
  assertEqual(decodedSame.hitDmg, 0, 'aucun dégât transmis');

  const decodedOther = decodePositionOnlyPacket(3, pkt, sysHashB, true, true);
  assert(decodedOther !== null && !decodedOther.sameSystem, 'autre secteur marqué sameSystem=false');
  const sectorOnly = filterSameSectorPilots([decodedSame, decodedOther!]);
  assertEqual(sectorOnly.length, 1, 'filterSameSectorPilots ne garde que le secteur courant');
  assertEqual(sectorOnly[0].slot, 2, 'bon pilote conservé');

  // Anti-teleport sanity check
  const maneuverPrev = { ...decodedSame, modeCode: 0 };
  const normalStep = { ...maneuverPrev, xMeters: maneuverPrev.xMeters + 120 };
  const cheatTeleport = { ...maneuverPrev, xMeters: maneuverPrev.xMeters + 50_000 };
  const hyperspaceJump = { ...cheatTeleport, modeCode: 3 };
  assert(isPlausiblePositionStep(undefined, maneuverPrev, 0), 'première apparition autorisée');
  assert(isPlausiblePositionStep(maneuverPrev, normalStep, 0.2), 'déplacement normal autorisé');
  assert(!isPlausiblePositionStep(maneuverPrev, cheatTeleport, 0.2), 'téléportation impossible en manœuvre rejetée');
  assert(isPlausiblePositionStep(maneuverPrev, hyperspaceJump, 0.2), 'hypersaut autorisé');
});

// 28. Default v3 PvP/combat sync restored + unified shipCode regex across all layers
test('rétablit le paquet v3 PvP/combat par défaut et harmonise la regex shipCode (v0..v5)', () => {
  const sysHash = hashSystemCoords(0, 0, 0, 1, 2, 3, -1, 0, 2);
  const nowSec = Math.floor(Date.now() / 1000);
  const snap = {
    galaxyCoords: { x: 0, y: 0, z: 0 },
    sectorCoords: { x: 1, y: 2, z: 3 },
    systemCoords: { x: -1, y: 0, z: 2 },
    shipLocalFromStar: { x: 1_000, y: 200, z: -3_000 },
    shipForward: { x: 0, y: 0, z: -1 },
  } as MapSnapshot;

  const v5Code = `5${'1'.repeat(129)}`;
  const v3Code = `3${'2'.repeat(111)}`;
  const v1Code = `1${'3'.repeat(107)}`;
  const v2Code = `2${'4'.repeat(371)}`;
  const v4Code = `4${'5'.repeat(389)}`;

  // Unified regex accepts every existing code format without invalidation
  for (const code of ['0', v1Code, v2Code, v3Code, v4Code, v5Code]) {
    assert(UNIFIED_SHIP_CODE_REGEX.test(code), `regex unifiée accepte ${code[0]}`);
    assert(isValidShipCode(code), `isValidShipCode accepte ${code[0]}`);
    assert(isValidFirestoreShipCode(code), `isValidFirestoreShipCode accepte ${code[0]}`);
  }
  assert(!UNIFIED_SHIP_CODE_REGEX.test('6' + '1'.repeat(100)), 'code invalide rejeté');
  assert(!UNIFIED_SHIP_CODE_REGEX.test('5' + '1'.repeat(10)), 'longueur v5 tronquée rejetée');
  assert(isValidCloudShipCode(v5Code), 'v5 accepté sur TurboWarp (≤ 130 chiffres)');
  assert(isValidCloudShipCode(v3Code), 'v3 accepté sur TurboWarp (≤ 130 chiffres)');
  assert(isValidCloudShipCode(v1Code), 'v1 accepté sur TurboWarp (≤ 130 chiffres)');
  assert(!isValidCloudShipCode(v4Code), 'v4 (390 chiffres) refusé dans paquet live TurboWarp 256');

  // Default v3 packet retains shipCode, PvP flag, fireSeq, hitSlot, hitDmg
  const fullPkt = encodePacket(
    {
      callsign: 'Ares',
      colorIndex: 2,
      modeCode: 0,
      shipCode: v5Code,
      pvpEnabled: true,
      fireSeq: 17,
      hitSlot: 4,
      hitDmg: 35,
      snap,
    },
    nowSec,
    sysHash,
    654_321,
  );
  assertEqual(fullPkt[0], '7', 'sentinelle v3 par défaut');
  assertEqual(fullPkt.length, 256, 'longueur exacte 256 chiffres avec shipCode v5');

  const decoded = decodePacket(1, fullPkt, sysHash, true, true);
  assert(decoded !== null, 'décodage v3 réussi');
  assertEqual(decoded.shipCode, v5Code, 'shipCode v5 préservé');
  assertEqual(decoded.pvpEnabled, true, 'pvpEnabled=true préservé');
  assertEqual(decoded.fireSeq, 17, 'fireSeq préservé');
  assertEqual(decoded.hitSlot, 4, 'hitSlot préservé');
  assertEqual(decoded.hitDmg, 35, 'hitDmg préservé');
});

test('VR · marche orientée par le casque et accès aux deux ponts',()=>{
  const deck=new DeckWalk(true);
  deck.z=-4.5;
  deck.setVrMotion(0,1,Math.PI);
  for(let i=0;i<230;i++)deck.step(.05);
  assert(deck.station==='lift' && deck.useLift(),'ascenseur arrière accessible');
  for(let i=0;i<10;i++)deck.step(.05);
  deck.setVrMotion(0,1,0);
  for(let i=0;i<170;i++)deck.step(.05);
  assertEqual(deck.station,'hangar','hangar accessible');
  for(let i=0;i<148;i++)deck.step(.05);
  assertEqual(deck.station,'reactor','réacteur accessible');
  assertEqual(deck.eye,-11+1.66,'pas de balancement VR');
});

test('VR · précision, descente et retour au neutre après un virage fin',()=>{
  const prev=createXrControllerPrevState();
  const keys=(pressed:boolean)=>[{}, {}, {},{pressed}];
  const left={handedness:'left',gamepad:{axes:[0,0],buttons:keys(true)}};
  const right={handedness:'right',gamepad:{axes:[0,0,.92,0],buttons:keys(true)}};
  const sample=()=>mapXrGamepadsToFlightInput([left,right],prev,{snapTurn:true},.1);
  const a=sample();
  assert(a.precision && a.vertical===-1 && !a.recenter,'deux clics indépendants');
  assert(a.yaw<-.7 && !a.snapTurnRad,'visée continue');
  right.gamepad.buttons=left.gamepad.buttons=keys(false);
  assert(!sample().snapTurnRad,'pas de cran en relâchant R3');
  right.gamepad.axes[2]=0;sample();right.gamepad.axes[2]=.96;
  assert(sample().snapTurnRad<0,'cran réarmé au neutre');
});

test('VR · rayon après recentrage, verrouillage des gâchettes et manches physiques',()=>{
  const before=Object.getOwnPropertyDescriptor(globalThis,'document');
  if(!before)Object.defineProperty(globalThis,'document',{configurable:true,value:{
    createElement:()=>({getContext:()=>({fillText(){},fillRect(){}})})
  }});
  const deck=new FlightDeck();
  try{
    const origin=new THREE.Vector3(.05,1.3,-.08);
    const yaw=.73,up=new THREE.Vector3(0,1,0);
    const pose=(p:THREE.Vector3,q=new THREE.Quaternion())=>({transform:{
      position:p.clone().applyAxisAngle(up,-yaw).add(origin),
      orientation:new THREE.Quaternion().setFromAxisAngle(up,-yaw).multiply(q)
    }});
    const grip={},ray={};
    const right={handedness:'right',gripSpace:grip,targetRaySpace:ray,
      gamepad:{buttons:[{value:0},{value:0}]}};
    const start=new THREE.Vector3(.19,-.17,-.1);
    const aim=(x:number,y:number,z:number)=>pose(start,new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0,0,-1),new THREE.Vector3(x,y,z).sub(start).normalize()));
    let pointing=aim(-.047,-.358,-.451);
    let hand=pose(start),lost=false;
    const frame={session:{inputSources:[right]},getPose:(s:unknown)=>lost?null:s===grip?hand:pointing} as unknown as XRFrame;
    const prev=createXrControllerPrevState();
    const tick=(trigger:number,squeeze=0)=>{
      right.gamepad.buttons[0].value=trigger;right.gamepad.buttons[1].value=squeeze;
      const i=mapXrGamepadsToFlightInput([right],prev,{snapTurn:false},.014,createEmptyXrFlightInput());
      deck.update(frame,{} as XRReferenceSpace,origin,i,undefined,10,0,yaw);
      return i;
    };
    const a=tick(1);assert(a.cycleTarget&&!a.fireLaser,'rayon sur cible');
    pointing=aim(.19,-.17,-1);const b=tick(1);
    assert(!b.cycleTarget&&!b.fireLaser,'pas de tir parasite en sortant du panneau');
    lost=true;tick(1);lost=false;assert(!tick(1).fireLaser,'perte du suivi');
    tick(0);assert(tick(1).fireLaser,'tir après relâchement');
    tick(0);hand=pose(new THREE.Vector3(.32,-.275,-.29));
    assert(!tick(0,1).fireMissile,'la prise du manche ne lance pas de missile');
    hand=pose(new THREE.Vector3(.42,-.275,-.22));
    const turn=tick(0,1);assert(turn.yaw<0 && turn.pitch>0,'manche droit');
    assertEqual(tick(0).yaw,0,'retour au neutre');
    hand=pose(new THREE.Vector3(.464,-.361,-.291));
    assert(tick(1).fireMissile && !tick(1).fireMissile,'touche missile en contact direct');
    tick(0);hand=pose(new THREE.Vector3(-.406,-.361,-.365));
    assert(tick(1).boost,'pupitre gauche');
    tick(0);hand=pose(new THREE.Vector3(.406,-.361,-.365));
    let swaps=0;deck.onCruiser=()=>{swaps++;return 'TRANSFERT';};
    tick(1);tick(1);assertEqual(swaps,1,'pupitre droit sans répétition');
    deck.reset();assert(!tick(1).fireLaser,'sécurité après recentrage');
  }finally{
    deck.dispose();
    if(!before)Reflect.deleteProperty(globalThis,'document');
  }
});

// 29. Prompt 26 — WebXR seated cockpit controls, snap turn & anti-motion-sickness comfort
test('mappe les manettes WebXR, la rotation crantée, la vignette et la stabilisation horizon', () => {
  const prev = createXrControllerPrevState();
  const sources = [
    {
      handedness: 'left',
      gamepad: {
        axes: [0, 0, 0.5, -0.8],
        buttons: [
          { pressed: true, value: 1 },   // 0: trigger -> boost
          { pressed: false, value: 0 },  // 1: grip -> brake
          { pressed: false, value: 0 },
          { pressed: false, value: 0 },
          { pressed: true, value: 1 },   // 4: X -> vertical up
          { pressed: true, value: 1 },   // 5: Y -> recenter (edge)
        ],
      },
    },
    {
      handedness: 'right',
      gamepad: {
        axes: [0, 0, 0.75, -0.6],
        buttons: [
          { pressed: true, value: 1 },   // 0: trigger -> fireLaser
          { pressed: true, value: 1 },   // 1: grip -> fireMissile (edge)
          { pressed: false, value: 0 },
          { pressed: false, value: 0 },
          { pressed: true, value: 1 },   // 4: A -> cycleTarget (edge)
          { pressed: false, value: 0 },
        ],
      },
    },
  ];

  // Frame 1 with continuous yaw
  const f1 = mapXrGamepadsToFlightInput(sources, prev, { snapTurn: false }, 0.016);
  assert(f1.moveX > 0.3 && f1.moveY > 0.6, 'stick gauche pilote dérive et poussée avant');
  assert(f1.boost && !f1.brake && f1.vertical === 1, 'gâchette/bouton gauches gèrent boost et montée');
  assert(f1.fireLaser && f1.fireMissile && f1.cycleTarget && f1.recenter, 'front montant missile/cible/recentrage détecté');
  assert(f1.yaw < -0.5 && f1.pitch > 0.4, 'stick droit oriente lacet et tangage');

  // Frame 2 holding same buttons -> edge actions suppressed
  const f2 = mapXrGamepadsToFlightInput(sources, prev, { snapTurn: false }, 0.016);
  assert(!f2.fireMissile && !f2.cycleTarget && !f2.recenter, 'aucune répétition parasite sur maintien');

  // Snap turn mode -> discrete 30° step + cooldown
  const snap1 = mapXrGamepadsToFlightInput(sources, prev, { snapTurn: true, snapAngleDeg: 30 }, 0.016);
  assertEqual(snap1.yaw, 0, 'lacet continu coupé en mode rotation crantée');
  assert(Math.abs(snap1.snapTurnRad + Math.PI / 6) < 1e-4, 'cran de -30° appliqué');
  const snapHold = mapXrGamepadsToFlightInput(sources, prev, { snapTurn: true, snapAngleDeg: 30 }, 0.05);
  assertEqual(snapHold.snapTurnRad, 0, 'délai anti-répétition bloque un second cran immédiat');

  const held=mapXrGamepadsToFlightInput(sources,prev,{snapTurn:true},.6);
  assertEqual(held.snapTurnRad,0,'un cran par impulsion, même après le délai');
  mapXrGamepadsToFlightInput([],prev,{snapTurn:true},.1);
  assert(mapXrGamepadsToFlightInput(sources,prev,{snapTurn:true},.1).snapTurnRad<0,'retour au neutre');
  const idle=mapXrGamepadsToFlightInput([{handedness:'right',gamepad:{axes:[.9,-.6,0,0]}}],prev,{snapTurn:false},.01);
  assert(!idle.yaw && !idle.pitch,'le pavé ne prend pas la main sur le stick neutre');

  // Motion-sickness comfort vignette
  assertEqual(
    computeComfortVignetteIntensity({
      vignetteLevel: 'off',
      angularSpeedRad: 1.5,
      rollSpeedRad: 1.2,
      boosting: true,
      inHyperspace: true,
    }),
    0,
    'vignette désactivée = 0',
  );
  const vLight = computeComfortVignetteIntensity({
    vignetteLevel: 'light',
    angularSpeedRad: 1.2,
    rollSpeedRad: 0.4,
    boosting: true,
    inHyperspace: false,
  });
  const vStrong = computeComfortVignetteIntensity({
    vignetteLevel: 'strong',
    angularSpeedRad: 1.2,
    rollSpeedRad: 0.4,
    boosting: true,
    inHyperspace: false,
  });
  assert(vLight > 0.2 && vStrong > vLight, 'vignette forte plus prononcée que légère');

  // Seated horizon lock attenuates banking roll on XR rig
  const rolledShip = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.2, 0.9, 'YXZ'));
  const prevRig = new THREE.Quaternion();
  const lockedRig = computeSeatedHorizonRotation(rolledShip, 0, true, prevRig, 1.0, new THREE.Quaternion());
  const freeRig = computeSeatedHorizonRotation(rolledShip, 0, false, prevRig, 1.0, new THREE.Quaternion());
  const shipUp = new THREE.Vector3(0, 1, 0).applyQuaternion(freeRig);
  const lockedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(lockedRig);
  assert(lockedUp.y > shipUp.y, 'horizonLock redresse l’axe vertical assis par rapport au roulis du vaisseau');

  // Comfort settings sanitization
  const clean = sanitizeVrComfortSettings({ vignetteLevel: 'strong', snapTurn: true });
  assertEqual(clean.vignetteLevel, 'strong', 'niveau vignette conservé');
  assertEqual(clean.snapTurn, true, 'snapTurn conservé');
  assertEqual(clean.horizonLock, DEFAULT_VR_COMFORT_SETTINGS.horizonLock, 'valeurs manquantes complétées');
});

test('Stock marchand fini par secteur et persistance des échanges', () => {
  const storage = new MemoryStorage();
  let state = createDefaultGameState();
  state.resources.credits = 20_000;
  const sectorKey = makeSectorKey({
    galaxy: { x: 0, y: 0, z: 0 },
    sector: { x: 1, y: 0, z: -2 },
    system: { x: 0, y: 0, z: 0 },
  });

  const initialQuotes = getSectorMarketQuotes(
    sectorKey,
    state.sectors.universeSeed,
    state.sectors.marketStockDeltaBySector,
  );
  const target = initialQuotes.find((q) => q.key === 'metaux');
  assert(target && target.stock > 0 && target.maxStock >= target.stock, 'cotation initiale avec stock fini valide');

  // Cannot buy more than available merchant stock
  const overBuy = buyMarketResource(state, 'metaux', target.stock + 5, sectorKey);
  assert(!overBuy.ok, 'achat supérieur au stock marchand refusé');

  // Buying decrements merchant stock and persists delta across save/load
  const qtyToBuy = Math.min(4, target.stock);
  const bought = buyMarketResource(state, 'metaux', qtyToBuy, sectorKey);
  assert(bought.ok, 'achat dans la limite du stock accepté');
  state = bought.state;

  const afterBuyQuotes = getSectorMarketQuotes(
    sectorKey,
    state.sectors.universeSeed,
    state.sectors.marketStockDeltaBySector,
  );
  const afterBuyTarget = afterBuyQuotes.find((q) => q.key === 'metaux');
  assertEqual(afterBuyTarget?.stock, target.stock - qtyToBuy, 'stock marchand décrémenté après achat');

  saveGameState(state, storage);
  const reloaded = loadGameState(storage);
  const reloadedTarget = getSectorMarketQuotes(
    sectorKey,
    reloaded.sectors.universeSeed,
    reloaded.sectors.marketStockDeltaBySector,
  ).find((q) => q.key === 'metaux');
  assertEqual(reloadedTarget?.stock, target.stock - qtyToBuy, 'delta de stock conservé après sauvegarde/rechargement');

  // Selling increments sector merchant stock
  const sold = sellMarketResource(reloaded, 'metaux', 2, sectorKey);
  assert(sold.ok, 'vente au marché réussie');
  const afterSellTarget = getSectorMarketQuotes(
    sectorKey,
    sold.state.sectors.universeSeed,
    sold.state.sectors.marketStockDeltaBySector,
  ).find((q) => q.key === 'metaux');
  assertEqual(afterSellTarget?.stock, target.stock - qtyToBuy + 2, 'stock marchand réapprovisionné après vente');
});

test('Déduction exacte des pertes de fuite en hypersaut sur la soute réelle', () => {
  const initialCargo = {
    titane: 15,
    silicium: 8,
    plasma: 5,
    quantique: 2,
    credits: 240,
    metaux: 20,
    cristaux: 12,
    gaz: 10,
    alliages: 7,
    composants: 6,
    carburant: 18,
  };
  const fleeLoss = {
    titane: 3,
    silicium: 1,
    plasma: 1,
    quantique: 0,
    credits: 72,
    metaux: 6,
    cristaux: 4,
    gaz: 3,
    alliages: 2,
    composants: 1,
    carburant: 5,
  };
  const next = spendResources(initialCargo, fleeLoss);
  assertEqual(next.titane, 12, 'titane déduit après fuite');
  assertEqual(next.silicium, 7, 'silicium déduit après fuite');
  assertEqual(next.plasma, 4, 'plasma déduit après fuite');
  assertEqual(next.credits, 168, 'crédits déduits après fuite');
  assertEqual(next.metaux, 14, 'métaux bruts déduits après fuite');
  assertEqual(next.cristaux, 8, 'cristaux bruts déduits après fuite');
  assertEqual(next.gaz, 7, 'gaz bruts déduits après fuite');
  assertEqual(next.alliages, 5, 'alliages déduits après fuite');
  assertEqual(next.composants, 5, 'composants déduits après fuite');
  assertEqual(next.carburant, 13, 'carburant déduit après fuite');

  // Clamping at 0 when loss exceeds current balance
  const clamped = spendResources(next, { credits: 9999, titane: 50, alliages: 50 });
  assertEqual(clamped.credits, 0, 'aucun crédit négatif');
  assertEqual(clamped.titane, 0, 'aucun titane négatif');
  assertEqual(clamped.alliages, 0, 'aucun alliage négatif');
});

test('Combats cinématiques 80–250 m, échelles agrandies, formations serrées et hitstop plafonné', () => {
  // 1. Safe hull clearance spawn distances never clip even enlarged dreadnought hulls
  for (const unitT of [0, 0.5, 1]) {
    const centerDist = computeSafeSpawnDist(
      CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMinM,
      CINEMATIC_COMBAT_ENVELOPE.capitalSpawnClearanceMaxM,
      105, // enlarged dreadnought collision radius
      14,
      unitT,
    );
    const clearance = computeHullClearanceDist(centerDist, 105, 14);
    assert(
      clearance >= CINEMATIC_COMBAT_ENVELOPE.minHullClearanceM &&
        clearance <= CINEMATIC_COMBAT_ENVELOPE.maxDuelClearanceM,
      `dégagement coque cuirassé dans 80–250 m (${clearance} m)`,
    );
  }

  // 2. Enlarged ship class scale hierarchy preserved cleanly
  assert(SHIP_CLASSES.dreadnought.scaleRange[0] > SHIP_CLASSES.destroyer.scaleRange[0], 'cuirassé > destroyer');
  assert(SHIP_CLASSES.destroyer.scaleRange[0] > SHIP_CLASSES.carrier.scaleRange[0], 'destroyer > porte-vaisseaux');
  assert(SHIP_CLASSES.carrier.scaleRange[0] > SHIP_CLASSES.cruiser.scaleRange[0], 'porte-vaisseaux > croiseur');
  assert(SHIP_CLASSES.cruiser.scaleRange[0] > SHIP_CLASSES.frigate.scaleRange[0], 'croiseur > frégate');
  assert(SHIP_CLASSES.frigate.scaleRange[0] > SHIP_CLASSES.corvette.scaleRange[0], 'frégate > corvette');
  assert(SHIP_CLASSES.corvette.scaleRange[0] > SHIP_CLASSES.bomber.scaleRange[0], 'corvette > bombardier');
  assert(SHIP_CLASSES.bomber.scaleRange[0] > SHIP_CLASSES.fighter.scaleRange[0], 'bombardier > chasseur');
  assert(SHIP_CLASSES.dreadnought.scaleRange[1] >= 20, 'cuirassé agrandi de façon monumentale');

  // 3. Default formation spacing is compact for close-range fleet lines
  const f1 = computeFormationOffset('line', 0, 3);
  const f2 = computeFormationOffset('line', 2, 3);
  assert(Math.abs(f2.x - f1.x) <= 220, 'ligne de front compacte lisible à l’écran');

  // 4. Capped arcade hitstop never freezes controls and recovers smoothly to 1.0
  const capHs = computeHitstopDuration('kill_capital');
  assert(capHs > 0 && capHs <= CINEMATIC_COMBAT_ENVELOPE.maxHitstopSec, 'hitstop capital borné <= 0.14 s');
  const mid = stepHitstopTimer(capHs, 0.04);
  assert(mid.timeScale >= CINEMATIC_COMBAT_ENVELOPE.minHitstopTimeScale && mid.timeScale < 1, 'ralenti actif');
  const done = stepHitstopTimer(mid.remainingSec, 0.25);
  assertEqual(done.remainingSec, 0, 'hitstop terminé');
  assertEqual(done.timeScale, 1.0, 'vitesse revenue à 1.0');
});

// Execute all tests
let passed = 0;
for (const t of tests) {
  try {
    t.run();
    passed += 1;
    console.log(`✓ ${t.name}`);
  } catch (err) {
    console.error(`✗ ${t.name}`);
    throw err;
  }
}
console.log(`\n${passed}/${tests.length} tests réussis.`);
