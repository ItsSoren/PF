import type { HierarchicalCoords, IntVec3 } from './coordinates';
import type { ShipSubsystems, SubsystemId } from './shipSubsystems';
import type { HangarOrder, PowerAllocation, TelegraphedAttackInfo } from './capitalCombat';
import type { HyperspaceFleeReport } from './hyperspaceFlee';
import type { SectorSafety } from './starSystemGenerator';

export type FlightMode = 'maneuver' | 'cruise' | 'brake' | 'hyperspace';
export type SpeedMode = 'slow' | 'fast';
export type TargetKind = 'planet' | 'moon' | 'star' | 'galaxy' | 'ally' | 'enemy' | 'wreck' | 'asteroid';
export type HyperspacePhase = 'idle' | 'charge' | 'tunnel' | 'exit';
export type CameraMode = 'chase' | 'cockpit';
export type QualityMode = 'high' | 'auto' | 'eco';
export type PlayerWeaponId = 'laser' | 'burst' | 'heavy';
export type VrVignetteLevel = 'off' | 'light' | 'strong';

export interface VrComfortSettings {
  vignetteLevel: VrVignetteLevel;
  horizonLock: boolean;
  snapTurn: boolean;
  reduceMotionFx: boolean;
  cockpitFrame: boolean;
}

export interface WebXrTelemetry {
  supported: boolean;
  active: boolean;
  statusLabel: string;
  comfort: VrComfortSettings;
}

export interface ShipConfig {
  hullPreset: 'interceptor' | 'explorer' | 'dart';
  wingPreset: 'delta' | 'swept' | 'twin';
  enginePreset: 'dual-ion' | 'vector' | 'plasma';
  primaryColor: string;
  accentColor: string;
  thrusterColor: string;
  cruiseThrusterColor: string;
  wear: number;
  lightsEnabled: boolean;
}

export const DEFAULT_SHIP_CONFIG: ShipConfig = {
  hullPreset: 'interceptor',
  wingPreset: 'delta',
  enginePreset: 'dual-ion',
  primaryColor: '#C9D0D8',
  accentColor: '#2B3544',
  thrusterColor: '#F59E0B',
  cruiseThrusterColor: '#38BDF8',
  wear: 0.22,
  lightsEnabled: true,
};

export interface BeaconInfo {
  id: string;
  name: string;
  coords: HierarchicalCoords;
  kind: 'relay' | 'marker' | 'monolith' | 'deep';
}

export interface DestinationItem {
  id: string;
  kind: TargetKind;
  name: string;
  kindLabel: string;
  distance: string;
}

export interface MapBodyNode {
  id: string;
  kind: 'planet' | 'moon' | 'star';
  name: string;
  kindLabel: string;
  xMeters: number;
  yMeters: number;
  zMeters: number;
  orbitRadiusMeters: number;
  radiusMeters: number;
  colorHex: number;
  hasRings: boolean;
  distanceLabel: string;
  parentPlanetId?: string;
}

export interface MapStarNode {
  id: string;
  name: string;
  spectralClass: string;
  kindLabel: string;
  xMeters: number;
  yMeters: number;
  zMeters: number;
  colorHex: number;
  distanceLabel: string;
  // Prompt 18 — Pre-jump sector danger & activities
  sectorKey?: string;
  safety?: SectorSafety;
  safetyLabel?: string;
  dangerLevel?: number;
  dangerLabel?: string;
  controllingFactionLabel?: string;
  bastionName?: string;
  hasAmbush?: boolean;
  hasStation?: boolean;
  botSkirmishActive?: boolean;
  activitiesSummary?: string;
}

export interface MapGalaxyNode {
  id: string;
  name: string;
  kindLabel: string;
  dir: [number, number, number];
  galaxy: IntVec3;
  colorHex: number;
  distanceLabel: string;
}

export interface MapSnapshot {
  systemName: string;
  starTempK: number;
  starSpectralClass: string;
  galaxyCoords: IntVec3;
  sectorCoords: IntVec3;
  systemCoords: IntVec3;
  shipLocalFromStar: { x: number; y: number; z: number };
  shipForward: { x: number; y: number; z: number };
  targetId: string | null;
  systemBodies: MapBodyNode[];
  neighborStars: MapStarNode[];
  galaxies: MapGalaxyNode[];
}

export interface TacticalScreenMarker {
  id: string;
  kind: 'enemy' | 'aerial' | 'wreck' | 'asteroid' | 'salvage' | 'weakpoint' | 'ally_fighter';
  label: string;
  classTag?: string;
  distanceLabel: string;
  onScreen: boolean;
  screenX: number;
  screenY: number;
  edgeX: number;
  edgeY: number;
  angleDeg: number;
  hpRatio: number;     // 0..1
  shieldRatio: number; // 0..1
  isLocked: boolean;
  isCapital?: boolean;
  colorHex: string;
}

export interface RadarTacticalBlip {
  x: number; // local offset from ship in meters
  z: number;
  kind: 'enemy' | 'aerial' | 'wreck' | 'asteroid' | 'salvage' | 'ally_fighter';
}

export type SectorThreat = 'peaceful' | 'contested' | 'pirate';

export interface CombatTelemetry {
  shield: number;
  maxShield: number;
  hull: number;
  maxHull: number;
  weaponHeat: number; // 0..1
  overheated: boolean;
  missileAmmo: number;
  missileMaxAmmo: number;
  missileReloadProgress: number; // 0..1
  lockTargetId: string | null;
  lockTargetName: string;
  lockProgress: number; // 0..1
  lockedOn: boolean;
  leadPipOnScreen: boolean;
  leadPipX: number;
  leadPipY: number;
  gimbalActive: boolean;
  gimbalX: number;
  gimbalY: number;
  autoPursuitActive: boolean;
  threatLevel: SectorThreat;
  threatLabel: string;
  planetHostile: boolean;
  miningActive: boolean;
  miningTargetName: string;
  miningProgress: number; // 0..1
  hitMarkerAlpha: number; // 0..1
  damageFlash: number;    // 0..1
  shieldFlash: number;    // 0..1
  destroyedTimer: number; // >0 while respawning
  lostCargoNotice: string;
  recentLootText: string;
  recentLootAge: number;
  hostileCount: number;
  aerialActive: boolean;
  pvpEnabled: boolean;
  activeWeapon?: PlayerWeaponId;
  activeWeaponLabel?: string;
  enemyLockIndex?: number; // 1-based index of currently locked enemy (0 if none)
  enemyTargetCount?: number;
  dockedFighterCount?: number;
  deployedFighterCount?: number;
  fighterBayCapacity?: number;
  fightersRecalling?: boolean;
  inCombat?: boolean;
  fleeConfirmOpen?: boolean;
  fleeActive?: boolean;
  fleeStatus?: 'idle' | 'advancing' | 'hit' | 'caught' | 'stalled';
  fleeRemainingSec?: number;
  fleeTotalSec?: number;
  fleeHitFreezeSec?: number;
  fleeEstimatedSummary?: string;
  fleeLootLossPct?: number;
  fleeCargoLossPct?: number;
  fleeHullDamagePct?: number;
  fleeEngagedCount?: number;
  fleeFinishedNotice?: string;
  fleeInterruptedCount?: number;
  fleeRecalledCount?: number;
  fleeReport?: HyperspaceFleeReport | null;
  subsystems?: ShipSubsystems;
  lastSubsystemHitId?: SubsystemId | null;
  lastSubsystemHitNotice?: string;
  lastSubsystemHitAge?: number;
  disabledCruiser?: boolean;
  emergencyRepairActive?: boolean;
  emergencyRepairPropulsionPct?: number;
  emergencyRepairReactorPct?: number;
  wreckEventNotice?: string;
  // Prompt 13 — Cruiser hangar launches & orders
  hangarOrder?: HangarOrder;
  hangarTierLabel?: string;
  hangarMaxFighters?: number;
  hangarFightersOut?: number;
  hangarMaxCorvettes?: number;
  hangarCorvettesOut?: number;
  hangarCanLaunch?: boolean;
  // Prompt 14 — Capital-ship combat
  powerAllocation?: PowerAllocation;
  chargeLaserPct?: number;
  chargeLaserActive?: boolean;
  chargeLaserCooldownSec?: number;
  incomingHeavyMissiles?: number;
  turretInterceptsCount?: number;
  telegraphedAttack?: TelegraphedAttackInfo | null;
  capitalNotice?: string;
  // Prompt 15 — Destroyer destructible parts & chain explosions
  activeDestroyerName?: string;
  activeDestroyerParts?: Array<{
    key: string;
    label: string;
    hpRatio: number;
    destroyed: boolean;
  }>;
  chainExplosionsActive?: number;
  // Prompt 16 — Tactical AI formation label
  aiFormationLabel?: string;
  markers: TacticalScreenMarker[];
  radarBlips: RadarTacticalBlip[];
}

export interface FlightTelemetry {
  headingDeg?: number;
  pitchDeg?: number;
  missionMarker?: { x:number; y:number; angle:number; onScreen:boolean; range:number; speed:number };
  speed: number;
  speedValue: string;
  speedUnit: string;
  throttleLimit: number;
  mode: FlightMode;
  flightAssist: boolean;
  cruiseToggle: boolean;
  systemName: string;
  systemStarType: string;
  systemPlanetCount: number;
  targetId: string | null;
  targetKind: TargetKind | null;
  targetName: string;
  targetKindLabel: string;
  targetDistance: string;
  targetOnScreen: boolean;
  targetScreenX: number;
  targetScreenY: number;
  targetEdgeX: number;
  targetEdgeY: number;
  targetOffscreenAngle: number;
  canHyperspace: boolean;
  autoAlignActive: boolean;
  autoCruiseActive?: boolean;
  targetSameSystem?: boolean;
  hyperspacePhase: HyperspacePhase;
  hyperspaceFlash: number;
  progradeOnScreen: boolean;
  progradeScreenX: number;
  progradeScreenY: number;
  coordsCompact: string;
  localOffset: string;
  sectorJumpCount: number;
  originShifts: number;
  audioEnabled: boolean;
  musicVolume?: number;
  sfxVolume?: number;
  cameraMode: CameraMode;
  pointerSteer: boolean;
  gyroEnabled: boolean;
  activeInput: boolean;
  backend: 'WebGPU' | 'WebGL2';
  qualityMode?: QualityMode;
  seedLabel: string;
  planetName: string;
  planetAltitude: string;
  planetInAtmosphere: boolean;
  inGasGiant: boolean;
  localGravityG: number;
  atmoPressureAtm: number;
  inEclipse: boolean;
  planetLod: number;
  planetPatches: number;
  destinations: DestinationItem[];
  allyMarkers?: AllyScreenMarker[];
  combat?: CombatTelemetry;
  thrustRampRatio?: number; // 0..1 continuous acceleration toward 0.1 al/s
  thrustRampSec?: number;   // 0..120 seconds held
  blasterCount?: number;    // 2..16 active plasma cannons
  turretCount?: number;     // 0..8 rotating 360° turrets
  isCarrier?: boolean;
  autoSlowdown?: boolean;   // true when approaching a destination automatically tapers speed
  nearEntityMode?: 'none' | 'player' | 'combat';
  speedMode?: SpeedMode;
  activeModeLabel?: string;
  targetEtaLabel?: string;
  targetEtaSec?: number | null;
  approachBraking?: boolean;
  fleetOps?: FleetOpsTelemetry;
  perf?: PerfMetrics;
  webXr?: WebXrTelemetry;
}

export interface FleetOpsTelemetry {
  transferActive: boolean;
  transferProgress: number; // 0..1
  transferTargetName: string;
  escortBehavior: 'follow' | 'hold_distance';
  escortDistanceM: number;
  escortCount: number;
  cruiserCallPhase: 'idle' | 'charging' | 'arriving' | 'arrived' | 'interrupted';
  cruiserCallRemainingSec: number;
  cruiserCallDurationSec: number;
  cruiserCallName: string;
  cruiserCallNotice: string;
  cruiserPresent: boolean;
}

export interface PerfMetrics {
  fps: number;
  frameMs: number;
  targetFps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  physicsMs: number;
  planetsMs: number;
  combatMs: number;
  renderMs: number;
  topCost: string;
  paused: boolean;
}

export interface AllyScreenMarker {
  slot: number;
  callsign: string;
  colorHex: string;
  distanceLabel: string;
  onScreen: boolean;
  screenX: number;
  screenY: number;
  edgeX: number;
  edgeY: number;
  angleDeg: number;
  isSelected?: boolean;
  pvpEnabled?: boolean;
}

export interface ReticleFrameData {
  width: number;
  height: number;
  mode: FlightMode;
  progradeOnScreen: boolean;
  progradeX: number;
  progradeY: number;
  targetId: string | null;
  targetName: string;
  targetDistance: string;
  targetOnScreen: boolean;
  targetX: number;
  targetY: number;
  targetEdgeX: number;
  targetEdgeY: number;
  targetAngleDeg: number;
  gimbalActive: boolean;
  gimbalX: number;
  gimbalY: number;
  leadPipOnScreen: boolean;
  leadPipX: number;
  leadPipY: number;
  lockProgress: number;
  lockedOn: boolean;
  autoPursuitActive: boolean;
  overheated: boolean;
  weaponHeat: number;
  hitMarkerAlpha: number;
  thrustRampRatio: number;
  combatMarkers: TacticalScreenMarker[];
  allyMarkers: AllyScreenMarker[];
}

export interface RcsInput {
  forward: number;
  right: number;
  up: number;
  pitch: number;
  yaw: number;
  roll: number;
}

export interface TouchFlightInput {
  moveX: number; // -1..1 strafe
  moveY: number; // -1..1 forward/reverse
  steerYaw: number; // -1..1 hold-to-turn yaw rate
  steerPitch: number; // -1..1 hold-to-turn pitch rate
  vertical: number; // -1..1 up/down
  roll: number; // -1..1 roll left/right
  brake: boolean;
  boost: boolean;
  fireLaser?: boolean;
  fireMissile?: boolean;
  mineBeam?: boolean;
  analogMove?: boolean; // when true, moveX/moveY carry raw deadzone-trimmed radial deflection for progressive speed curve
}
