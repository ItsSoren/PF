import type * as THREE from 'three';
import type { RcsInput } from './types';

export interface TurretRig {
  yawPivot: THREE.Object3D;
  pitchPivot: THREE.Object3D;
  muzzleLocal: THREE.Vector3;
  basePosLocal: THREE.Vector3;
  /** Current smoothed local yaw/pitch angles in radians */
  yaw: number;
  pitch: number;
  cooldown: number;
  isVentral?: boolean;
}

export interface SpacecraftAssembly {
  group: THREE.Group;
  /** Local-space blaster muzzle positions (already scaled by ship scale). */
  weaponHardpoints?: THREE.Vector3[];
  /** Articulated 360-degree rotating turret mounts for large ships & carriers. */
  turretGroups?: TurretRig[];
  /** Local-space hangar launch/dock coordinates for carrier fighter squadrons (already scaled). */
  hangarBayPoints?: THREE.Vector3[];
  updateThrusters: (
    throttle: number,
    cruiseFactor: number,
    brakeFactor: number,
    rcs: RcsInput,
    elapsed: number,
    angVel?: { x: number; y: number },
  ) => void;
  dispose: () => void;
}
