import * as THREE from 'three';
import type { CombatTelemetry, FlightTelemetry } from './types';
import { paintInstrument } from './instruments';
import type { XrFlightInput } from './webXrCockpit';

const labels = ['CIBLE', 'ARME', 'MISSILE', 'FREIN', 'BOOST', 'POURSUITE'] as const;
const neutral = 0x12374b;
const cyan = 0x63e5ff;

const seatUp=new THREE.Vector3(0,1,0);
function axis(n: number) {
  const x=THREE.MathUtils.clamp((Math.abs(n)-.015)/.115,0,1);
  return Math.sign(n)*x*(.42+.58*x);
}

export class FlightDeck {
  readonly group = new THREE.Group();
  private box = new THREE.BoxGeometry();
  private pointerGeometry = new THREE.SphereGeometry(0.012, 10, 8);
  private screen = document.createElement('canvas');
  private texture = new THREE.CanvasTexture(this.screen);
  private display = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.14),
    new THREE.MeshBasicMaterial({ map: this.texture, toneMapped: false }));
  private sight = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.06, 40),
    new THREE.MeshBasicMaterial({ color: cyan, transparent: true, opacity: 0.78, toneMapped: false }));
  private nextPaint = 0;
  private nextInstruments = 0;
  private panelPoint = new THREE.Vector3();
  private wings = [-1,1].map(side => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 376;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(0.223,0.175),
      new THREE.MeshBasicMaterial({map:texture,toneMapped:false}));
    panel.position.set(side*0.398,-0.175,-0.464);
    panel.rotation.set(-0.25,-side*0.70,0,'YXZ');
    panel.updateMatrix();
    const inverse = panel.matrix.clone().invert();
    this.group.add(panel);
    this.block(panel,0.237,0.189,0.014,0x1a3242).position.z = -0.008;
    return { canvas, texture, panel, inverse, secondary:false };
  });

  setTelemetry(flight: FlightTelemetry) {
    const now = performance.now();
    if (now < this.nextInstruments) return;
    this.nextInstruments = now + 200;
    this.wings.forEach(({canvas,texture,secondary},i)=>{
      paintInstrument(canvas,flight,i===0 ? secondary?'ÉCHO':'NAV' : secondary?'TIR':'SYST');
      texture.needsUpdate = true;
    });
  }

  private keys = labels.map((_, i) => {
    const key = this.block(this.group, 0.083, 0.042, 0.045, neutral);
    key.position.set((i - 2.5) * 0.094, -0.293, -0.451);
    key.rotation.x = -0.5;
    return key;
  });
  private hands = [-1, 1].map(side => {
    const stick = new THREE.Group();
    stick.position.set(side * 0.32, -0.435, -0.29);
    this.group.add(stick);
    this.block(stick, 0.035, 0.16, 0.045, 0x25394b).position.y = 0.08;
    const cap = this.block(stick, 0.055, 0.03, 0.06, cyan);
    cap.position.y = 0.16;
    const base = this.block(this.group, 0.13, 0.04, 0.15, 0x172637);
    base.position.copy(stick.position);
    const cursor = new THREE.Mesh(this.pointerGeometry, new THREE.MeshBasicMaterial({ color: cyan }));
    cursor.visible = false;
    this.group.add(cursor);
    return { stick, cap, cursor, held: false, grip: false, trigger: false, key: -1,
      origin: new THREE.Vector3(), seen: false };
  });

  constructor() {
    this.sight.position.z = -7;
    this.group.add(this.sight);
    this.screen.width = 1024;
    this.screen.height = 256;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.display.position.set(0, -0.201, -0.535);
    this.display.rotation.x = -0.43;
    this.group.add(this.display);
    this.block(this.group, 0.594, 0.046, 0.105, 0x09131f).position.set(0, -0.324, -0.46);
  }

  private block(parent: THREE.Object3D, x: number, y: number, z: number, color: number) {
    const mesh = new THREE.Mesh(this.box, new THREE.MeshBasicMaterial({ color, toneMapped: false }));
    mesh.scale.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  reset() {
    for (const hand of this.hands) {
      hand.held = hand.grip = hand.trigger = hand.cursor.visible = false;
      hand.key = -1;
      hand.stick.rotation.set(0, 0, 0);
    }
    this.nextPaint = this.nextInstruments = 0;
  }

  update(frame: XRFrame, space: XRReferenceSpace, seat: THREE.Vector3, input: XrFlightInput,
    status: CombatTelemetry | undefined, now: number, speed: number, seatYaw=0) {
    for (const key of this.keys) {
      key.material.color.setHex(neutral);
      key.position.y = -0.293;
    }
    for (const hand of this.hands) hand.seen = false;
    for (const source of Array.from(frame.session.inputSources)) {
      if (!source.gripSpace || !source.gamepad || source.handedness === 'none') continue;
      const left = source.handedness === 'left';
      const hand = this.hands[left ? 0 : 1];
      const pose = frame.getPose(source.gripSpace, space);
      if (!pose || hand.seen) continue;
      hand.seen = true;
      hand.cursor.visible = true;
      const p = pose.transform.position;
      const point = hand.cursor.position.set(p.x, p.y, p.z).sub(seat).applyAxisAngle(seatUp,seatYaw);
      const grip = (source.gamepad.buttons[1]?.value ?? 0) > 0.4;
      const trigger = (source.gamepad.buttons[0]?.value ?? 0) > 0.3;
      const base = hand.stick.position;
      const near = Math.hypot(point.x - base.x, point.y - base.y - 0.16, point.z - base.z) < 0.128;
      if(near && grip){
        if(left) input.brake=false;
        else input.fireMissile=false;
      }
      if (grip && !hand.grip && near) {
        hand.held = true;
        hand.origin.copy(point);
      }
      hand.grip = grip;
      if (!grip) hand.held = false;
      hand.cap.material.color.setHex(hand.held ? 0xffb451 : near ? 0xffffff : cyan);
      if (hand.held) {
        const x = axis(point.x - hand.origin.x);
        const z = axis(point.z - hand.origin.z);
        hand.stick.rotation.set(z * 0.48, 0, -x * 0.48);
        if (left) {
          input.brake = false;
          input.moveX = x;
          input.moveY = -z;
        } else {
          input.fireMissile = false;
          input.snapTurnRad = 0;
          input.yaw = -x;
          input.pitch = z;
        }
        input.active = true;
      } else {
        hand.stick.rotation.set(0, 0, 0);
      }

      const hover = hand.held ? -1 : this.keys.findIndex(key => point.distanceToSquared(key.position) < 0.0025);
      if (hover >= 0) this.keys[hover].material.color.setHex(0x347993);
      const pressed = trigger && !hand.trigger;
      if (pressed) {
        hand.key = hover;
        if (!hand.held && hover < 0) {
          for (const wing of this.wings) {
            const local = this.panelPoint.copy(point).applyMatrix4(wing.inverse);
            if (Math.abs(local.z)>0.045 || Math.abs(local.x)>0.112 || Math.abs(local.y)>0.088) continue;
            wing.secondary = !wing.secondary;
            this.nextInstruments = 0;
            hand.key = this.keys.length;
            break;
          }
        }
      }
      if (!trigger) hand.key = -1;
      hand.trigger = trigger;
      // Capture the trigger until release, even if the controller leaves the panel.
      if (hand.key < 0) continue;
      if (left) input.boost = false;
      else input.fireLaser = false;
      if (hand.key === this.keys.length) {
        input.active = true;
        continue;
      }
      const key = this.keys[hand.key];
      key.position.y -= 0.008;
      key.material.color.setHex(0xffaa44);
      input.active = true;
      switch (labels[hand.key]) {
        case 'CIBLE': if (pressed) input.cycleTarget = true; break;
        case 'ARME': if (pressed) input.cycleWeapon = true; break;
        case 'MISSILE': if (pressed) input.fireMissile = true; break;
        case 'FREIN': input.brake = true; break;
        case 'BOOST': input.boost = true; break;
        case 'POURSUITE': if (pressed) this.onPursuit?.(); break;
      }
    }
    for (const hand of this.hands) {
      if (hand.seen) continue;
      hand.cursor.visible = hand.held = hand.grip = hand.trigger = false;
      hand.key = -1;
      hand.stick.rotation.set(0, 0, 0);
    }
    this.sight.material.color.setHex(status?.overheated ? 0xff6542 : status?.lockedOn ? 0x86ffad : cyan);
    if (now >= this.nextPaint) {
      this.paint(status, speed);
      this.nextPaint = now + 100;
    }
  }

  onPursuit?: () => void;

  private paint(s: CombatTelemetry | undefined, speed: number) {
    const ctx = this.screen.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#06131f';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.font = 'bold 32px monospace';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ccf6ff';
    ctx.fillText(Math.round(speed) + ' m/s', 18, 38, 250);
    ctx.fillText((s?.activeWeaponLabel ?? 'LASER') + '   MSL ' + (s?.missileAmmo ?? 0), 300, 38, 420);
    ctx.fillStyle = s?.lockedOn ? '#72ffbd' : '#ffcb79';
    ctx.fillText('LOCK ' + Math.round(100 * (s?.lockProgress ?? 0)) + '%', 760, 38);
    const bars = [s ? s.hull / Math.max(1, s.maxHull) : 0, s ? s.shield / Math.max(1, s.maxShield) : 0, s?.weaponHeat ?? 0];
    bars.forEach((value, i) => {
      const x = 18 + i * 335;
      ctx.fillStyle = '#203849';
      ctx.fillRect(x, 58, 310, 12);
      ctx.fillStyle = ['#89f9c4', '#63deff', '#ffa55b'][i];
      ctx.fillRect(x, 58, 310 * THREE.MathUtils.clamp(value, 0, 1), 12);
      ctx.fillText(['COQUE ', 'ÉCRAN ', 'CHALEUR '][i] + Math.round(value * 100) + '%', x, 109);
    });
    ctx.fillStyle = s?.telegraphedAttack || s?.overheated ? '#ff8b67' : '#a9d8e9';
    const warning = s?.telegraphedAttack;
    ctx.fillText(warning ? warning.label + '  ' + warning.remainingSec + ' s' :
      s?.overheated ? 'SURCHAUFFE' : s?.capitalNotice || (s?.autoPursuitActive ? 'POURSUITE • ' : '') +
      (s?.lockTargetName || 'Y  RECENTRER    •    GRIP SUR MANCHE'), 18, 166, 985);
    ctx.textAlign = 'center';
    ctx.font = 'bold 29px monospace';
    ctx.fillStyle = '#80ddff';
    labels.forEach((label, i) => ctx.fillText(label, (i + 0.5) * 1024 / 6, 236, 154));
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.group.traverse(obj => {
      if (obj instanceof THREE.Mesh) obj.material.dispose();
    });
    for (const wing of this.wings) {
      wing.texture.dispose();
      wing.panel.geometry.dispose();
    }
    this.texture.dispose();
    this.sight.geometry.dispose();
    this.display.geometry.dispose();
    this.box.dispose();
    this.pointerGeometry.dispose();
  }
}
