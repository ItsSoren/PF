/**
 * Three.js visual rig for Prompt 8:
 * - Renders left-behind player ships & the rebel support cruiser in 3D space
 * - Moves them via pure follow / hold_distance steering kinematics
 * - Renders the 20-second quantum beacon ring during cruiser call charge
 * - Renders the dramatic hyperspace exit flash, expanding shockwave torus & warp streaks
 *
 * Renders the fleet from the same editable plans as the studio.
 * Zero Math.random() anywhere (per REGLES.md).
 */

import * as THREE from 'three';
import { buildFlagship, FLAGSHIP_METRES } from './flagship';
import { buildCustomSpacecraft } from './customShipBuilder';
import { SHIP_CLASSES, type ShipClassId } from './enemyShipGenerator';
import {
  type CallableCruiserSpec,
  type EscortBehavior,
  stepEscortKinematics,
} from './fleetOps';
import { getShipAxisScales, SHIP_CUBE_METERS, type CustomShipBlueprint } from './shipBlueprint';
import type { SpacecraftAssembly } from './shipBuilder';
import type { SpaceTextureSet } from './textures';

export interface EscortShipDescriptor {
  shipId: string;
  name: string;
  shipClass: ShipClassId;
  blueprint: CustomShipBlueprint;
  hullPct: number;
  isCruiserCall?: boolean;
}

interface LiveEscortUnit {
  id: string;
  name: string;
  shipClass: ShipClassId;
  blueprintKey: string;
  hullPct: number;
  isCapital: boolean;
  assembly: SpacecraftAssembly;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  isCruiserArrival: boolean;
  hullClearanceM: number;
  arrivalProgress: number; // 0..1 while exiting hyperspace
  arrivalStartPos: THREE.Vector3;
  arrivalEndPos: THREE.Vector3;
  arrivalDir: THREE.Vector3;
  distToPlayer: number;
}

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _lookMat = new THREE.Matrix4();
const _targetQuat = new THREE.Quaternion();
const _zero = new THREE.Vector3(0, 0, 0);
const _worldUp = new THREE.Vector3(0, 1, 0);
const _dirScratch = new THREE.Vector3();

function blueprintSignature(bp: CustomShipBlueprint): string {
  return JSON.stringify(bp);
}

function overhang(bp: CustomShipBlueprint) {
  return Math.max(0, getShipAxisScales(bp.scale).sz * SHIP_CUBE_METERS * .63 - 235);
}

export class FleetEscortVisuals {
  private leaderOverhang = 0;
  private patrol?: SpacecraftAssembly;
  private readonly patrolVelocity = new THREE.Vector3();

  public setLeader(bp: CustomShipBlueprint) {
    this.leaderOverhang = overhang(bp);
  }

  // Local world-space traffic, never parented to the camera. The patrol can be
  // approached or left behind and hands off its actual geometry on a call.
  public startPatrol(pos: THREE.Vector3, q: THREE.Quaternion, aspect: number) {
    if (this.units.has('rebel-support-cruiser')) return;
    const patrol = this.patrol ??= buildFlagship(this.isMobile);
    const d = 4070 + this.leaderOverhang;
    patrol.group.position.set(-d*Math.min(.275,aspect*.155),d*.159,-d).applyQuaternion(q).add(pos);
    patrol.group.quaternion.copy(q).multiply(new THREE.Quaternion().setFromEuler(
      new THREE.Euler(.065,-1.03,-.44,'YXZ')));
    this.patrolVelocity.set(0,0,-29).applyQuaternion(patrol.group.quaternion);
    patrol.updateThrusters(.37,.1,0,{forward:.37,right:0,up:0,pitch:0,yaw:0,roll:0},0);
    this.group.add(patrol.group);
  }

  public clearPatrol() {
    if (!this.patrol) return;
    this.group.remove(this.patrol.group);
    this.patrol.dispose();
    this.patrol = undefined;
  }

  public readonly group = new THREE.Group();
  private readonly units = new Map<string, LiveEscortUnit>();
  private readonly seedInt: number;
  private readonly textures: SpaceTextureSet;
  private readonly maxAnisotropy: number;
  private readonly isMobile: boolean;

  private behavior: EscortBehavior = 'follow';
  private distanceM = 320;
  private elapsed = 0;

  // 20-second quantum arrival beacon group
  private readonly beaconGroup = new THREE.Group();
  private readonly beaconOuterRing: THREE.Mesh;
  private readonly beaconInnerRing: THREE.Mesh;
  private readonly beaconCore: THREE.Mesh;
  private readonly beaconPos = new THREE.Vector3();
  private readonly beaconDir = new THREE.Vector3(0, 0, -1);
  private beaconVisible = false;

  // Hyperspace exit shockwave FX
  private readonly arrivalFxGroup = new THREE.Group();
  private readonly shockRing: THREE.Mesh;
  private readonly shockRingMat: THREE.MeshBasicMaterial;
  private readonly secondRing: THREE.Mesh;
  private readonly secondRingMat: THREE.MeshBasicMaterial;
  private readonly exitFlash: THREE.Mesh;
  private readonly exitFlashMat: THREE.MeshBasicMaterial;
  private readonly warpStreaks: THREE.LineSegments;
  private readonly warpStreaksMat: THREE.LineBasicMaterial;
  private arrivalFxTimer = 0;
  private arrivalFxDuration = 2.6;
  private arrivalFxActive = false;

  constructor(
    seedInt: number,
    textures: SpaceTextureSet,
    maxAnisotropy: number,
    isMobile: boolean,
  ) {
    this.seedInt = seedInt;
    this.textures = textures;
    this.maxAnisotropy = maxAnisotropy;
    this.isMobile = isMobile;
    this.group.name = 'FleetEscortVisuals';

    // Quantum beacon rings (visible while 20 s cruiser call charges)
    const outerGeo = new THREE.TorusGeometry(68, 1.35, 10, 64);
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beaconOuterRing = new THREE.Mesh(outerGeo, outerMat);

    const innerGeo = new THREE.TorusGeometry(42, 0.9, 8, 48);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.65,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beaconInnerRing = new THREE.Mesh(innerGeo, innerMat);

    const coreGeo = new THREE.SphereGeometry(7.5, 16, 12);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.beaconCore = new THREE.Mesh(coreGeo, coreMat);

    this.beaconGroup.add(this.beaconOuterRing, this.beaconInnerRing, this.beaconCore);
    this.beaconGroup.visible = false;
    this.group.add(this.beaconGroup);

    // Arrival FX: two expanding shockwave rings, bright exit flash sphere, deterministic warp streaks
    const sRingGeo = new THREE.TorusGeometry(55, 2.6, 12, 72);
    this.shockRingMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.shockRing = new THREE.Mesh(sRingGeo, this.shockRingMat);

    const sRing2Geo = new THREE.TorusGeometry(38, 1.2, 10, 56);
    this.secondRingMat = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.secondRing = new THREE.Mesh(sRing2Geo, this.secondRingMat);

    const flashGeo = new THREE.SphereGeometry(34, 20, 16);
    this.exitFlashMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.exitFlash = new THREE.Mesh(flashGeo, this.exitFlashMat);

    // Deterministic radial warp wake streaks
    const streakCount = this.isMobile ? 28 : 56;
    const positions = new Float32Array(streakCount * 6);
    for (let i = 0; i < streakCount; i++) {
      const a = (i / streakCount) * Math.PI * 2;
      const h = ((i * 73) % 100) / 100;
      const r = 18 + h * 115;
      const zStart = -420 + (i % 5) * 65;
      const len = 140 + (i % 4) * 55;
      const ox = Math.cos(a) * r;
      const oy = Math.sin(a) * r;
      const idx = i * 6;
      positions[idx] = ox;
      positions[idx + 1] = oy;
      positions[idx + 2] = zStart;
      positions[idx + 3] = ox;
      positions[idx + 4] = oy;
      positions[idx + 5] = zStart + len;
    }
    const streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.warpStreaksMat = new THREE.LineBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.warpStreaks = new THREE.LineSegments(streakGeo, this.warpStreaksMat);

    this.arrivalFxGroup.add(this.shockRing, this.secondRing, this.exitFlash, this.warpStreaks);
    this.arrivalFxGroup.visible = false;
    this.group.add(this.arrivalFxGroup);
  }

  public setBehavior(behavior: EscortBehavior): void {
    this.behavior = behavior;
  }

  public setDistance(meters: number): void {
    this.distanceM = meters;
  }

  public getBehavior(): EscortBehavior {
    return this.behavior;
  }

  public getDistance(): number {
    return this.distanceM;
  }

  public hasUnit(shipId: string): boolean {
    return this.units.has(shipId);
  }

  public getUnitCount(): number {
    return this.units.size;
  }

  public getUnitTransform(shipId: string): { pos: THREE.Vector3; quat: THREE.Quaternion; vel: THREE.Vector3 } | null {
    const unit = this.units.get(shipId);
    if (!unit) return null;
    return {
      pos: unit.pos.clone(),
      quat: unit.quat.clone(),
      vel: unit.vel.clone(),
    };
  }

  public getBeaconPosition(): THREE.Vector3 | null {
    return this.beaconVisible ? this.beaconPos : null;
  }

  public getUnitsSummary(): Array<{
    id: string;
    name: string;
    shipClass: ShipClassId;
    hullPct: number;
    isCapital: boolean;
    pos: THREE.Vector3;
    distToPlayer: number;
  }> {
    const out: Array<{
      id: string;
      name: string;
      shipClass: ShipClassId;
      hullPct: number;
      isCapital: boolean;
      pos: THREE.Vector3;
      distToPlayer: number;
    }> = [];
    for (const u of this.units.values()) {
      out.push({
        id: u.id,
        name: u.name,
        shipClass: u.shipClass,
        hullPct: u.hullPct,
        isCapital: u.isCapital,
        pos: u.pos,
        distToPlayer: u.distToPlayer,
      });
    }
    return out;
  }

  private buildAssembly(bp: CustomShipBlueprint, salt: number): SpacecraftAssembly {
    return buildCustomSpacecraft(bp, (this.seedInt ^ salt) >>> 0, this.textures.thrusterPlume,
      this.maxAnisotropy, this.textures.nozzleGlow, this.isMobile, true);
  }

  /**
   * Ensures a left-behind player ship stays physically at its last world transform.
   */
  public spawnDepartedShip(
    desc: EscortShipDescriptor,
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    vel: THREE.Vector3,
  ): void {
    const existing = this.units.get(desc.shipId);
    const sig = blueprintSignature(desc.blueprint);
    if (existing && existing.blueprintKey === sig) {
      existing.pos.copy(pos);
      existing.quat.copy(quat);
      existing.vel.copy(vel);
      existing.name = desc.name;
      existing.hullPct = desc.hullPct;
      existing.isCruiserArrival = false;
      existing.assembly.group.visible = true;
      existing.assembly.group.position.copy(pos);
      existing.assembly.group.quaternion.copy(quat);
      existing.assembly.group.scale.set(1, 1, 1);
      return;
    }
    if (existing) {
      this.removeUnit(desc.shipId);
    }

    const assembly = this.buildAssembly(desc.blueprint, desc.shipId.length * 997);
    assembly.group.position.copy(pos);
    assembly.group.quaternion.copy(quat);
    this.group.add(assembly.group);

    this.units.set(desc.shipId, {
      id: desc.shipId,
      name: desc.name,
      shipClass: desc.shipClass,
      blueprintKey: sig,
      hullPct: desc.hullPct,
      isCapital: SHIP_CLASSES[desc.shipClass].isCapital,
      assembly,
      pos: pos.clone(),
      vel: vel.clone(),
      quat: quat.clone(),
      isCruiserArrival: false,
      hullClearanceM: overhang(desc.blueprint),
      arrivalProgress: 1,
      arrivalStartPos: pos.clone(),
      arrivalEndPos: pos.clone(),
      arrivalDir: new THREE.Vector3(0, 0, -1),
      distToPlayer: 0,
    });
  }

  /**
   * Synchronizes the 3D escort fleet roster with the player's currently deployed non-active ships.
   * Removes docked ships cleanly and leaves existing in-space ships at their live coordinates.
   */
  public syncRoster(
    deployedShips: EscortShipDescriptor[],
    activeShipId: string,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
  ): void {
    const keepIds = new Set(deployedShips.map((s) => s.shipId));
    keepIds.delete(activeShipId);

    // Keep rebel support cruiser if it already jumped in
    if (this.units.has('rebel-support-cruiser')) {
      keepIds.add('rebel-support-cruiser');
    }

    for (const id of [...this.units.keys()]) {
      if (!keepIds.has(id)) {
        this.removeUnit(id);
      }
    }

    _fwd.set(0, 0, -1).applyQuaternion(playerQuat);
    _right.set(1, 0, 0).applyQuaternion(playerQuat);
    _up.set(0, 1, 0).applyQuaternion(playerQuat);

    deployedShips.forEach((desc, idx) => {
      if (desc.shipId === activeShipId) return;
      const existing = this.units.get(desc.shipId);
      if (existing) {
        existing.name = desc.name;
        existing.hullPct = desc.hullPct;
        return;
      }
      // Spawn cleanly in formation flanking the player
      const side = idx % 2 === 0 ? -1 : 1;
      const dist = Math.max(120, this.distanceM * 0.85) + this.leaderOverhang + overhang(desc.blueprint);
      const spawnPos = playerPos
        .clone()
        .addScaledVector(_fwd, -dist * 0.7)
        .addScaledVector(_right, side * dist * 0.65)
        .addScaledVector(_up, (idx % 2 === 0 ? 1 : -1) * 18);
      this.spawnDepartedShip(desc, spawnPos, playerQuat, new THREE.Vector3());
    });
  }

  public removeUnit(shipId: string): void {
    const unit = this.units.get(shipId);
    if (!unit) return;
    this.group.remove(unit.assembly.group);
    unit.assembly.dispose();
    this.units.delete(shipId);
  }

  public updateBeacon(
    active: boolean,
    progress01: number,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    flagship = false,
  ): void {
    if (!active) {
      this.beaconVisible = false;
      this.beaconGroup.visible = false;
      return;
    }

    if (!this.beaconVisible) {
      // Lock beacon destination ahead-starboard of the player so the arrival frames dramatically
      _fwd.set(0, 0, -1).applyQuaternion(playerQuat).normalize();
      _right.set(1, 0, 0).applyQuaternion(playerQuat).normalize();
      _up.set(0, 1, 0).applyQuaternion(playerQuat).normalize();
      const range = (flagship ? FLAGSHIP_METRES*.96 : 520) + this.leaderOverhang;
      this.beaconPos.copy(playerPos)
        .addScaledVector(_fwd, range)
        .addScaledVector(_right, range*(flagship ? .22 : .44))
        .addScaledVector(_up, range*.12);
      this.beaconGroup.scale.setScalar(flagship ? 5 : 1);
      this.beaconDir.copy(_fwd).negate(); // arrives toward the flank vector
      this.beaconVisible = true;
    }

    this.beaconGroup.visible = true;
    this.beaconGroup.position.copy(this.beaconPos);
    _lookMat.lookAt(_zero, this.beaconDir, _worldUp);
    this.beaconGroup.quaternion.setFromRotationMatrix(_lookMat);

    const pulse = 0.88 + 0.12 * Math.sin(this.elapsed * (3.2 + progress01 * 12));
    const scaleOuter = (1.35 - progress01 * 0.45) * pulse;
    const scaleInner = (0.45 + progress01 * 0.7) * pulse;
    this.beaconOuterRing.scale.setScalar(scaleOuter);
    this.beaconOuterRing.rotation.z = this.elapsed * (0.9 + progress01 * 3.5);
    this.beaconInnerRing.scale.setScalar(scaleInner);
    this.beaconInnerRing.rotation.z = -this.elapsed * (1.4 + progress01 * 5.0);
    this.beaconCore.scale.setScalar(0.35 + progress01 * 1.45);
    (this.beaconOuterRing.material as THREE.MeshBasicMaterial).opacity = 0.25 + progress01 * 0.65;
    (this.beaconInnerRing.material as THREE.MeshBasicMaterial).opacity = 0.2 + progress01 * 0.72;
    (this.beaconCore.material as THREE.MeshBasicMaterial).opacity = 0.18 + progress01 * 0.82;
  }

  /**
   * Triggers the massive hyperspace exit of the rebel cruiser at the locked beacon coordinates.
   */
  public triggerCruiserArrival(
    spec: CallableCruiserSpec,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    durationSec = 2.6,
  ): void {
    const endPos = this.beaconVisible
      ? this.beaconPos.clone()
      : (() => {
          _fwd.set(0, 0, -1).applyQuaternion(playerQuat).normalize();
          _right.set(1, 0, 0).applyQuaternion(playerQuat).normalize();
          return playerPos
            .clone()
            .addScaledVector(_fwd, 500)
            .addScaledVector(_right, 220);
        })();

    const arrivalDir = _dirScratch
      .copy(playerPos)
      .sub(endPos)
      .normalize()
      .clone();
    if (arrivalDir.lengthSq() < 1e-4) {
      arrivalDir.set(0, 0, -1).applyQuaternion(playerQuat);
    }

    // A crossing approach exposes the full length instead of foreshortening
    // both bows into a single rectangle directly along the line of sight.
    if(!spec.isOwned){
      _right.set(1,0,0).applyQuaternion(playerQuat);
      _fwd.set(0,0,-1).applyQuaternion(playerQuat);
      arrivalDir.copy(_right).multiplyScalar(-.91).addScaledVector(_fwd,-.42).normalize();
    }
    const clearance = spec.isOwned ? overhang(spec.blueprint) : FLAGSHIP_METRES*.63;
    // The pilot may have flown past the beacon during the charge.
    if (endPos.distanceTo(playerPos) < clearance + this.leaderOverhang + 220) {
      endPos.set(0,0,-(clearance+this.leaderOverhang+820)).applyQuaternion(playerQuat).add(playerPos);
    }
    const startPos = endPos.clone().addScaledVector(arrivalDir, -1100-clearance*1.6);
    _lookMat.lookAt(_zero, arrivalDir, _worldUp);
    const arrivalQuat = new THREE.Quaternion().setFromRotationMatrix(_lookMat);

    // Replace existing entry if already present
    if (this.units.has(spec.shipId)) {
      this.removeUnit(spec.shipId);
    }
    const assembly = spec.isOwned ? this.buildAssembly(spec.blueprint, 0x71c9)
      : this.patrol ?? buildFlagship(this.isMobile);
    if (!spec.isOwned) {
      this.patrol = undefined;
      const fittings=assembly.group.getObjectByName('Batteries et renforts');
      if(fittings)fittings.visible=true;
    }
    assembly.group.position.copy(startPos);
    assembly.group.quaternion.copy(arrivalQuat);
    assembly.group.scale.set(0.75, 0.75, 4.2);
    this.group.add(assembly.group);

    this.units.set(spec.shipId, {
      id: spec.shipId,
      name: spec.name,
      shipClass: 'cruiser',
      blueprintKey: blueprintSignature(spec.blueprint),
      hullPct: spec.hullPct,
      isCapital: true,
      assembly,
      pos: startPos.clone(),
      vel: arrivalDir.clone().multiplyScalar(680),
      quat: arrivalQuat,
      isCruiserArrival: true,
      hullClearanceM: clearance,
      arrivalProgress: 0,
      arrivalStartPos: startPos,
      arrivalEndPos: endPos,
      arrivalDir,
      distToPlayer: endPos.distanceTo(playerPos),
    });

    // Launch shockwave + wake streak FX at the exit tear
    this.arrivalFxGroup.scale.setScalar(spec.isOwned ? 1 : 4.2);
    this.arrivalFxGroup.position.copy(endPos);
    this.arrivalFxGroup.quaternion.copy(arrivalQuat);
    this.arrivalFxGroup.visible = true;
    this.arrivalFxTimer = 0;
    this.arrivalFxDuration = durationSec;
    this.arrivalFxActive = true;

    this.beaconVisible = false;
    this.beaconGroup.visible = false;
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    playerQuat: THREE.Quaternion,
    playerVel: THREE.Vector3,
  ): void {
    this.elapsed += dt;
    if (this.patrol) {
      const patrol = this.patrol.group;
      patrol.position.addScaledVector(this.patrolVelocity,dt);
      const d2=patrol.position.distanceToSquared(playerPos);
      if (d2>32000*32000) this.clearPatrol();
      else {
        const fittings=patrol.getObjectByName('Batteries et renforts');
        if(fittings)fittings.visible=d2<12000*12000;
      }
    }
    const playerSpeed = playerVel.length();
    _fwd.set(0, 0, -1).applyQuaternion(playerQuat).normalize();
    _right.set(1, 0, 0).applyQuaternion(playerQuat).normalize();
    _up.set(0, 1, 0).applyQuaternion(playerQuat).normalize();

    // Animate expanding hyperspace arrival FX
    if (this.arrivalFxActive) {
      this.arrivalFxTimer += dt;
      const p = Math.min(1, this.arrivalFxTimer / Math.max(0.1, this.arrivalFxDuration));
      const easeOut = 1 - Math.pow(1 - p, 3);
      const fade = Math.max(0, 1 - p);

      this.shockRing.scale.setScalar(0.45 + easeOut * 6.5);
      this.shockRingMat.opacity = Math.pow(fade, 1.35) * 0.88;

      this.secondRing.scale.setScalar(0.3 + easeOut * 4.2);
      this.secondRingMat.opacity = Math.pow(fade, 1.9) * 0.95;

      this.exitFlash.scale.setScalar(0.6 + easeOut * 5.2);
      this.exitFlashMat.opacity = Math.max(0, 1 - p * 2.2) * 0.92;

      this.warpStreaks.scale.set(0.9 + easeOut * 0.8, 0.9 + easeOut * 0.8, 1.0 - easeOut * 0.45);
      this.warpStreaksMat.opacity = Math.max(0, 1 - p * 1.45) * 0.82;

      if (p >= 1) {
        this.arrivalFxActive = false;
        this.arrivalFxGroup.visible = false;
      }
    }

    let slotIdx = 0;
    for (const unit of this.units.values()) {
      if (unit.isCruiserArrival) {
        unit.arrivalProgress = Math.min(1, unit.arrivalProgress + dt / Math.max(0.5, this.arrivalFxDuration * 0.72));
        const e = 1 - Math.pow(1 - unit.arrivalProgress, 3.2);
        unit.pos.lerpVectors(unit.arrivalStartPos, unit.arrivalEndPos, e);
        const zStretch = THREE.MathUtils.lerp(4.2, 1.0, Math.min(1, Math.pow(e, 0.75)));
        const xyScale = THREE.MathUtils.lerp(0.75, 1.0, Math.min(1, e * 1.6));
        unit.assembly.group.scale.set(xyScale, xyScale, zStretch);
        unit.assembly.group.position.copy(unit.pos);
        unit.assembly.group.quaternion.copy(unit.quat);
        unit.distToPlayer = unit.pos.distanceTo(playerPos);
        unit.assembly.updateThrusters(
          1 - e * 0.55,
          1 - e * 0.65,
          0,
          { forward: 1, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 },
          this.elapsed,
        );
        if (unit.arrivalProgress >= 1) {
          unit.isCruiserArrival = false;
          unit.vel.copy(unit.arrivalDir).multiplyScalar(22);
          unit.assembly.group.scale.set(1, 1, 1);
        }
        slotIdx += 1;
        continue;
      }

      const kin = stepEscortKinematics({
        pos: unit.pos,
        vel: unit.vel,
        playerPos,
        playerForward: _fwd,
        playerRight: _right,
        playerUp: _up,
        playerSpeed,
        behavior: this.behavior,
        distanceM: this.distanceM,
        hullClearanceM: unit.hullClearanceM + this.leaderOverhang,
        slotIndex: slotIdx,
        isCapital: unit.isCapital,
        dt,
      });

      unit.pos.set(kin.pos.x, kin.pos.y, kin.pos.z);
      unit.vel.set(kin.vel.x, kin.vel.y, kin.vel.z);
      unit.distToPlayer = kin.distToPlayer;

      _dirScratch.set(kin.desiredDir.x, kin.desiredDir.y, kin.desiredDir.z);
      if (_dirScratch.lengthSq() > 1e-4) {
        _dirScratch.normalize();
        _lookMat.lookAt(_zero, _dirScratch, _worldUp);
        _targetQuat.setFromRotationMatrix(_lookMat);
        unit.quat.slerp(_targetQuat, 1 - Math.exp(-(unit.isCapital ? 1.5 : 3.2) * dt));
      }

      unit.assembly.group.position.copy(unit.pos);
      unit.assembly.group.quaternion.copy(unit.quat);
      unit.assembly.updateThrusters(
        kin.throttle,
        kin.throttle * 0.45,
        0,
        { forward: kin.throttle, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 },
        this.elapsed,
      );
      slotIdx += 1;
    }
  }

  public shiftOrigin(ox: number, oy: number, oz: number): void {
    if(this.patrol) {
      const p=this.patrol.group.position;
      p.x-=ox; p.y-=oy; p.z-=oz;
    }
    for (const unit of this.units.values()) {
      unit.pos.x -= ox;
      unit.pos.y -= oy;
      unit.pos.z -= oz;
      unit.arrivalStartPos.x -= ox;
      unit.arrivalStartPos.y -= oy;
      unit.arrivalStartPos.z -= oz;
      unit.arrivalEndPos.x -= ox;
      unit.arrivalEndPos.y -= oy;
      unit.arrivalEndPos.z -= oz;
      unit.assembly.group.position.copy(unit.pos);
    }
    if (this.beaconVisible) {
      this.beaconPos.x -= ox;
      this.beaconPos.y -= oy;
      this.beaconPos.z -= oz;
      this.beaconGroup.position.copy(this.beaconPos);
    }
    if (this.arrivalFxActive) {
      this.arrivalFxGroup.position.x -= ox;
      this.arrivalFxGroup.position.y -= oy;
      this.arrivalFxGroup.position.z -= oz;
    }
  }

  public dispose(): void {
    this.clearPatrol();
    for (const unit of this.units.values()) {
      this.group.remove(unit.assembly.group);
      unit.assembly.dispose();
    }
    this.units.clear();

    this.beaconOuterRing.geometry.dispose();
    (this.beaconOuterRing.material as THREE.Material).dispose();
    this.beaconInnerRing.geometry.dispose();
    (this.beaconInnerRing.material as THREE.Material).dispose();
    this.beaconCore.geometry.dispose();
    (this.beaconCore.material as THREE.Material).dispose();

    this.shockRing.geometry.dispose();
    this.shockRingMat.dispose();
    this.secondRing.geometry.dispose();
    this.secondRingMat.dispose();
    this.exitFlash.geometry.dispose();
    this.exitFlashMat.dispose();
    this.warpStreaks.geometry.dispose();
    this.warpStreaksMat.dispose();
  }
}
