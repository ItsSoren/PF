import * as THREE from 'three';
import type { CustomShipMetrics } from './shipBlueprint';

// Approximate the long hull in ship space instead of testing a 4 km sphere.
// Transform a swept bolt into the unit ball. No per-shot matrices or allocations.
export class CapitalEnvelope {
  private readonly radii = new THREE.Vector3();
  private readonly local = new THREE.Quaternion();
  private readonly world = new THREE.Quaternion();
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly delta = new THREE.Vector3();
  private readonly centre = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  clearance = 0;

  configure(m: CustomShipMetrics) {
    this.radii.set(m.widthMeters*.5,m.heightMeters*.5,m.lengthMeters*.5);
    this.centre.set(m.hullOrigin?.x??0,m.hullOrigin?.y??0,m.hullOrigin?.z??0);
    this.clearance=m.scale>21 ? Math.max(0,this.radii.z-this.centre.z) : 0;
  }
  align(rotation: THREE.Quaternion) {
    this.world.copy(rotation);
    this.local.copy(rotation).invert();
    this.offset.copy(this.centre).applyQuaternion(rotation);
  }
  crosses(ship:THREE.Vector3, start:THREE.Vector3, end:THREE.Vector3) {
    const a=this.a.copy(start).sub(ship).sub(this.offset).applyQuaternion(this.local).divide(this.radii);
    const b=this.b.copy(end).sub(ship).sub(this.offset).applyQuaternion(this.local).divide(this.radii);
    const d=this.delta.copy(b).sub(a);
    const t=THREE.MathUtils.clamp(-a.dot(d)/Math.max(1e-14,d.lengthSq()),0,1);
    return a.addScaledVector(d,t).lengthSq()<=1;
  }
  // Returns an outward separation for a nearby object, accounting for its own radius.
  separation(ship:THREE.Vector3, point:THREE.Vector3, radius:number, out:THREE.Vector3) {
    const a=this.a.copy(point).sub(ship).sub(this.offset);
    if(a.lengthSq() > (Math.max(this.radii.x,this.radii.y,this.radii.z)+radius)**2) return false;
    const ext=this.b.copy(this.radii).addScalar(radius);
    a.applyQuaternion(this.local).divide(ext);
    const d=a.lengthSq();
    if(d>=1)return false;
    if(d<1e-10) out.set(0,ext.y,0);
    else out.copy(a).multiplyScalar(1/Math.sqrt(d)-1).multiply(ext);
    out.applyQuaternion(this.world);
    return true;
  }
}
