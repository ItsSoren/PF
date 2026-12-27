/**
 * Pure deterministic fleet operations for Prompt 8:
 * - Fast ship transfer (< 3 seconds, default 1.2 s)
 * - Escort behavior ('follow' vs adjustable 'hold_distance') & kinematics
 * - Cruiser hyperspace call (20 s charge, interruptible, deterministic rebel fallback)
 *
 * Zero Three.js / DOM dependencies so Node tests (`npm test`) run directly.
 * Zero Math.random() anywhere (per REGLES.md).
 */

import {
  generateFactionShipSpec,
  SHIP_CLASSES,
  type ShipClassId,
} from './enemyShipGenerator';
import type { FleetShipEntry, FleetSpacing } from './gameProgression';
import type { GameState } from './gameState';
import type { CustomShipBlueprint } from './shipBlueprint';
import { createFullSubsystems, type ShipSubsystems } from './shipSubsystems';

export type EscortBehavior = 'follow' | 'hold_distance';
export type CruiserCallPhase = 'idle' | 'charging' | 'arriving' | 'arrived' | 'interrupted';

export const SHIP_TRANSFER_DURATION_SEC = 1.2;
export const CRUISER_CALL_CHARGE_SEC = 20.0;
export const CRUISER_ARRIVAL_FX_SEC = 2.6;

export const MIN_ESCORT_DISTANCE_M = 80;
export const MAX_ESCORT_DISTANCE_M = 1200;

export const DEFAULT_ESCORT_DISTANCE_BY_SPACING: Record<FleetSpacing, number> = {
  close: 140,
  medium: 320,
  far: 620,
};

export const ESCORT_DISTANCE_PRESETS: ReadonlyArray<{
  label: string;
  meters: number;
  spacing: FleetSpacing;
}> = [
  { label: '140 m', meters: 140, spacing: 'close' },
  { label: '320 m', meters: 320, spacing: 'medium' },
  { label: '620 m', meters: 620, spacing: 'far' },
];

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface ShipTransferState {
  active: boolean;
  elapsedSec: number;
  durationSec: number;
  swapped: boolean;
  fromShipId: string | null;
  toShipId: string | null;
  targetName: string;
}

export interface CallableCruiserSpec {
  shipId: string;
  name: string;
  shipClass: ShipClassId;
  blueprint: CustomShipBlueprint;
  subsystems: ShipSubsystems;
  hullPct: number;
  isOwned: boolean;
}

export interface CruiserCallState {
  phase: CruiserCallPhase;
  elapsedSec: number;
  chargeDurationSec: number;
  arrivalElapsedSec: number;
  arrivalDurationSec: number;
  target: CallableCruiserSpec | null;
  notice: string;
}

export interface EscortKinematicInput {
  pos: Vec3Like;
  vel: Vec3Like;
  playerPos: Vec3Like;
  playerForward: Vec3Like;
  playerRight: Vec3Like;
  playerUp: Vec3Like;
  playerSpeed: number;
  behavior: EscortBehavior;
  distanceM: number;
  slotIndex: number;
  isCapital: boolean;
  hullClearanceM?: number;
  dt: number;
}

export interface EscortKinematicOutput {
  pos: Vec3Like;
  vel: Vec3Like;
  distToPlayer: number;
  throttle: number; // 0..1 visual thruster glow
  desiredDir: Vec3Like;
}

export function clampEscortDistance(meters: number): number {
  if (!Number.isFinite(meters)) return DEFAULT_ESCORT_DISTANCE_BY_SPACING.medium;
  return Math.round(Math.max(MIN_ESCORT_DISTANCE_M, Math.min(MAX_ESCORT_DISTANCE_M, meters)));
}

export function distanceToFleetSpacing(meters: number): FleetSpacing {
  if (meters <= 220) return 'close';
  if (meters <= 460) return 'medium';
  return 'far';
}

export function createIdleTransferState(): ShipTransferState {
  return {
    active: false,
    elapsedSec: 0,
    durationSec: SHIP_TRANSFER_DURATION_SEC,
    swapped: false,
    fromShipId: null,
    toShipId: null,
    targetName: '',
  };
}

export function startShipTransfer(
  fromShipId: string,
  toShipId: string,
  targetName: string,
  durationSec = SHIP_TRANSFER_DURATION_SEC,
): ShipTransferState {
  // Always strictly under 3 seconds per REGLES / Prompt 8
  const clampedDuration = Math.max(0.4, Math.min(2.8, durationSec));
  return {
    active: true,
    elapsedSec: 0,
    durationSec: clampedDuration,
    swapped: false,
    fromShipId,
    toShipId,
    targetName,
  };
}

export function tickShipTransfer(
  state: ShipTransferState,
  dt: number,
): { state: ShipTransferState; shouldSwap: boolean; completed: boolean; progress: number } {
  if (!state.active || dt <= 0) {
    return {
      state,
      shouldSwap: false,
      completed: false,
      progress: state.active ? state.elapsedSec / Math.max(0.1, state.durationSec) : 0,
    };
  }

  const nextElapsed = Math.min(state.durationSec, state.elapsedSec + dt);
  const progress = nextElapsed / Math.max(0.1, state.durationSec);
  const shouldSwap = !state.swapped && progress >= 0.45;
  const completed = nextElapsed >= state.durationSec;

  if (completed) {
    return {
      state: createIdleTransferState(),
      shouldSwap,
      completed: true,
      progress: 1,
    };
  }

  return {
    state: {
      ...state,
      elapsedSec: nextElapsed,
      swapped: state.swapped || shouldSwap,
    },
    shouldSwap,
    completed: false,
    progress,
  };
}

export function createIdleCruiserCallState(): CruiserCallState {
  return {
    phase: 'idle',
    elapsedSec: 0,
    chargeDurationSec: CRUISER_CALL_CHARGE_SEC,
    arrivalElapsedSec: 0,
    arrivalDurationSec: CRUISER_ARRIVAL_FX_SEC,
    target: null,
    notice: '',
  };
}

/**
 * Resolves which cruiser responds to the call:
 * 1. If the player already pilots a cruiser -> refuse cleanly.
 * 2. If the player owns another cruiser -> use it (unless disabled at 0 %).
 * 3. Otherwise -> generate a deterministic rebel support cruiser from the universe seed.
 */
export function resolveCallableCruiser(
  state: GameState,
  seedInt: number,
): { ok: true; cruiser: CallableCruiserSpec } | { ok: false; error: string } {
  const active = state.fleet.ships.find((s) => s.id === state.fleet.activeId);
  if (active && active.shipClass === 'cruiser') {
    return { ok: false, error: 'Vous êtes déjà aux commandes de votre croiseur.' };
  }

  const ownedCruiser = state.fleet.ships.find(
    (s) => s.shipClass === 'cruiser' && s.id !== state.fleet.activeId,
  );
  if (ownedCruiser) {
    if (ownedCruiser.status === 'disabled_cruiser' || ownedCruiser.hullPct <= 0) {
      return {
        ok: false,
        error: `${ownedCruiser.name} est immobilisé (0 %) : réparez-le au hangar avant de l’appeler.`,
      };
    }
    return {
      ok: true,
      cruiser: {
        shipId: ownedCruiser.id,
        name: ownedCruiser.name,
        shipClass: 'cruiser',
        blueprint: ownedCruiser.blueprint,
        subsystems: ownedCruiser.subsystems ?? createFullSubsystems(),
        hullPct: ownedCruiser.hullPct,
        isOwned: true,
      },
    };
  }

  const generated = generateFactionShipSpec('rebels', 'cruiser', (seedInt ^ 0x51a9d3) >>> 0);
  return {
    ok: true,
    cruiser: {
      shipId: 'rebel-support-cruiser',
      name: 'Astérion · 3,2 km',
      shipClass: 'cruiser',
      blueprint: generated.blueprint,
      subsystems: createFullSubsystems(),
      hullPct: 100,
      isOwned: false,
    },
  };
}

export function startCruiserCall(
  cruiser: CallableCruiserSpec,
  chargeDurationSec = CRUISER_CALL_CHARGE_SEC,
): CruiserCallState {
  return {
    phase: 'charging',
    elapsedSec: 0,
    chargeDurationSec: Math.max(1, chargeDurationSec),
    arrivalElapsedSec: 0,
    arrivalDurationSec: CRUISER_ARRIVAL_FX_SEC,
    target: cruiser,
    notice: `Balise d’hypersaut active · ${cruiser.name} (${Math.ceil(chargeDurationSec)} s).`,
  };
}

export function interruptCruiserCall(
  state: CruiserCallState,
  reason = 'Appel du croiseur interrompu.',
): CruiserCallState {
  if (state.phase !== 'charging') return state;
  return {
    phase: 'interrupted',
    elapsedSec: 0,
    chargeDurationSec: state.chargeDurationSec,
    arrivalElapsedSec: 0,
    arrivalDurationSec: state.arrivalDurationSec,
    target: null,
    notice: reason,
  };
}

export function tickCruiserCall(
  state: CruiserCallState,
  dt: number,
): {
  state: CruiserCallState;
  justArrived: boolean;
  arrivalFxDone: boolean;
} {
  if (dt <= 0) return { state, justArrived: false, arrivalFxDone: false };

  if (state.phase === 'charging') {
    const nextElapsed = state.elapsedSec + dt;
    if (nextElapsed >= state.chargeDurationSec) {
      return {
        state: {
          ...state,
          phase: 'arriving',
          elapsedSec: state.chargeDurationSec,
          arrivalElapsedSec: 0,
          notice: state.target
            ? `${state.target.name} sort d’hypersaut.`
            : 'Le croiseur sort d’hypersaut.',
        },
        justArrived: true,
        arrivalFxDone: false,
      };
    }
    return {
      state: {
        ...state,
        elapsedSec: nextElapsed,
      },
      justArrived: false,
      arrivalFxDone: false,
    };
  }

  if (state.phase === 'arriving') {
    const nextArr = state.arrivalElapsedSec + dt;
    if (nextArr >= state.arrivalDurationSec) {
      return {
        state: {
          ...state,
          phase: 'arrived',
          arrivalElapsedSec: state.arrivalDurationSec,
        },
        justArrived: false,
        arrivalFxDone: true,
      };
    }
    return {
      state: {
        ...state,
        arrivalElapsedSec: nextArr,
      },
      justArrived: false,
      arrivalFxDone: false,
    };
  }

  return { state, justArrived: false, arrivalFxDone: false };
}

/**
 * Pure deterministic steering for a left-behind player ship or arrived rebel cruiser:
 * - 'follow': tracks a crisp wingman formation slot behind/beside the player
 * - 'hold_distance': maintains a radial comfort band around [distanceM * 0.85, distanceM * 1.15]
 */
export function stepEscortKinematics(input: EscortKinematicInput): EscortKinematicOutput {
  const {
    pos,
    vel,
    playerPos,
    playerForward,
    playerRight,
    playerUp,
    playerSpeed,
    behavior,
    slotIndex,
    isCapital,
  } = input;

  const dt = Math.max(0.001, Math.min(0.1, input.dt));
  const targetDist = clampEscortDistance(input.distanceM) * (isCapital ? 1.35 : 1.0)
    + Math.max(0, input.hullClearanceM ?? 0);

  const rx = playerPos.x - pos.x;
  const ry = playerPos.y - pos.y;
  const rz = playerPos.z - pos.z;
  const distToPlayer = Math.hypot(rx, ry, rz);

  // Deterministic wing offset so multiple ships never stack on the same point
  const sideSign = slotIndex % 2 === 0 ? -1 : 1;
  const tier = Math.floor(slotIndex / 2) + 1;

  let desiredVelX = 0;
  let desiredVelY = 0;
  let desiredVelZ = 0;

  if (behavior === 'follow') {
    const lateral = sideSign * Math.max(55, targetDist * 0.48) * (isCapital ? 1.2 : 1.0);
    const back = targetDist * (0.78 + (tier - 1) * 0.25);
    const vertical = (isCapital ? 24 : 10) * (slotIndex % 2 === 0 ? 1 : -0.6);

    const anchorX =
      playerPos.x - playerForward.x * back + playerRight.x * lateral + playerUp.x * vertical;
    const anchorY =
      playerPos.y - playerForward.y * back + playerRight.y * lateral + playerUp.y * vertical;
    const anchorZ =
      playerPos.z - playerForward.z * back + playerRight.z * lateral + playerUp.z * vertical;

    const ex = anchorX - pos.x;
    const ey = anchorY - pos.y;
    const ez = anchorZ - pos.z;
    const errDist = Math.hypot(ex, ey, ez);

    const maxSpeed = Math.max(120, Math.min(4800, playerSpeed * 1.32 + (isCapital ? 180 : 280)));
    const pullSpeed = errDist > 6 ? Math.min(maxSpeed, errDist * (isCapital ? 1.05 : 1.65)) : 0;

    if (errDist > 1e-3) {
      desiredVelX = (ex / errDist) * pullSpeed;
      desiredVelY = (ey / errDist) * pullSpeed;
      desiredVelZ = (ez / errDist) * pullSpeed;
    }
  } else {
    // 'hold_distance': keep radial stand-off band around the player without crowding
    const minBand = targetDist * 0.88;
    const maxBand = targetDist * 1.12;
    const maxSpeed = Math.max(110, Math.min(4400, playerSpeed * 1.25 + (isCapital ? 150 : 250)));

    if (distToPlayer > 1e-3) {
      const nx = rx / distToPlayer;
      const ny = ry / distToPlayer;
      const nz = rz / distToPlayer;

      if (distToPlayer > maxBand) {
        const pull = Math.min(maxSpeed, (distToPlayer - maxBand) * (isCapital ? 0.9 : 1.4) + 18);
        desiredVelX = nx * pull;
        desiredVelY = ny * pull;
        desiredVelZ = nz * pull;
      } else if (distToPlayer < minBand) {
        const push = Math.min(maxSpeed, (minBand - distToPlayer) * (isCapital ? 0.95 : 1.55) + 18);
        desiredVelX = -nx * push;
        desiredVelY = -ny * push;
        desiredVelZ = -nz * push;
      } else {
        // Comfort band: hold relative station smoothly
        desiredVelX = vel.x * 0.15;
        desiredVelY = vel.y * 0.15;
        desiredVelZ = vel.z * 0.15;
      }
    }
  }

  // A kilometre-scale hull must go around the leader when joining from
  // ahead. Bleed radial speed before the turn and transfer it to the tangent.
  const gap = input.hullClearanceM ?? 0;
  if (gap>0 && distToPlayer>.01) {
    const x=rx/distToPlayer,y=ry/distToPlayer,z=rz/distToPlayer;
    const radial=x*desiredVelX+y*desiredVelY+z*desiredVelZ;
    const allowed=(distToPlayer-gap)*.46;
    if (radial>allowed) {
      desiredVelX-=radial*x; desiredVelY-=radial*y; desiredVelZ-=radial*z;
      if (behavior==='follow') {
        let lateral=Math.hypot(desiredVelX,desiredVelY,desiredVelZ);
        if(lateral<.05) {
          const dot=playerRight.x*x+playerRight.y*y+playerRight.z*z;
          desiredVelX=sideSign*(playerRight.x-dot*x);
          desiredVelY=sideSign*(playerRight.y-dot*y);
          desiredVelZ=sideSign*(playerRight.z-dot*z);
          lateral=Math.hypot(desiredVelX,desiredVelY,desiredVelZ);
        }
        const k=Math.hypot(lateral,Math.max(0,radial-Math.max(0,allowed)))/Math.max(.05,lateral);
        desiredVelX*=k; desiredVelY*=k; desiredVelZ*=k;
      }
      const closing=Math.max(-480-playerSpeed,allowed);
      desiredVelX+=closing*x;desiredVelY+=closing*y;desiredVelZ+=closing*z;
    }
  }

  // Smooth exponential damping matching ship inertia
  const response = isCapital ? 1.8 : 3.2;
  const k = 1 - Math.exp(-response * dt);
  const nextVelX = vel.x + (desiredVelX - vel.x) * k;
  const nextVelY = vel.y + (desiredVelY - vel.y) * k;
  const nextVelZ = vel.z + (desiredVelZ - vel.z) * k;

  const nextPosX = pos.x + nextVelX * dt;
  const nextPosY = pos.y + nextVelY * dt;
  const nextPosZ = pos.z + nextVelZ * dt;

  const nextSpeed = Math.hypot(nextVelX, nextVelY, nextVelZ);
  const nextDist = Math.hypot(playerPos.x - nextPosX, playerPos.y - nextPosY, playerPos.z - nextPosZ);

  const desiredDir: Vec3Like =
    nextSpeed > 8
      ? { x: nextVelX / nextSpeed, y: nextVelY / nextSpeed, z: nextVelZ / nextSpeed }
      : { x: playerForward.x, y: playerForward.y, z: playerForward.z };

  const throttle = Math.min(1, nextSpeed / 260);

  return {
    pos: { x: nextPosX, y: nextPosY, z: nextPosZ },
    vel: { x: nextVelX, y: nextVelY, z: nextVelZ },
    distToPlayer: nextDist,
    throttle,
    desiredDir,
  };
}

/**
 * Picks the next pilotable operational ship in the fleet (excluding current flagship, wrecks, and disabled cruisers).
 */
export function pickNextQuickSwitchShip(state: GameState): FleetShipEntry | null {
  const candidates = state.fleet.ships.filter(
    (s) =>
      s.id !== state.fleet.activeId &&
      s.status !== 'wreck' &&
      s.status !== 'disabled_cruiser' &&
      s.hullPct > 0,
  );
  if (candidates.length === 0) return null;

  const curIdx = state.fleet.ships.findIndex((s) => s.id === state.fleet.activeId);
  for (let offset = 1; offset <= state.fleet.ships.length; offset++) {
    const ship = state.fleet.ships[(curIdx + offset) % state.fleet.ships.length];
    if (
      ship.id !== state.fleet.activeId &&
      ship.status !== 'wreck' &&
      ship.status !== 'disabled_cruiser' &&
      ship.hullPct > 0
    ) {
      return ship;
    }
  }
  return candidates[0];
}

export function getQuickSwitchEligibleCount(state: GameState): number {
  return state.fleet.ships.filter(
    (s) =>
      s.id !== state.fleet.activeId &&
      s.status !== 'wreck' &&
      s.status !== 'disabled_cruiser' &&
      s.hullPct > 0,
  ).length;
}

export function formatShipShortLabel(shipClass: ShipClassId): string {
  return SHIP_CLASSES[shipClass].label;
}
