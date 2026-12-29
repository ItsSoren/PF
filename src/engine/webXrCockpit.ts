import * as THREE from 'three';
import { HullKit } from './hullKit';
import { detail } from './surfaceDetail';
import type { VrComfortSettings, VrVignetteLevel } from './types';

export const VR_COMFORT_STORAGE_KEY = 'astraea_vr_comfort_v1';

export const DEFAULT_VR_COMFORT_SETTINGS: VrComfortSettings = {
  vignetteLevel: 'light',
  horizonLock: true,
  snapTurn: false,
  reduceMotionFx: false,
  cockpitFrame: true,
};

export type VrComfortPresetId = 'strong' | 'balanced' | 'free';

export const VR_COMFORT_PRESETS: Record<VrComfortPresetId, VrComfortSettings> = {
  strong: {
    vignetteLevel: 'strong',
    horizonLock: true,
    snapTurn: true,
    reduceMotionFx: true,
    cockpitFrame: true,
  },
  balanced: {
    vignetteLevel: 'light',
    horizonLock: true,
    snapTurn: false,
    reduceMotionFx: false,
    cockpitFrame: true,
  },
  free: {
    vignetteLevel: 'off',
    horizonLock: false,
    snapTurn: false,
    reduceMotionFx: false,
    cockpitFrame: true,
  },
};

export function sanitizeVrComfortSettings(
  raw: Partial<VrComfortSettings> | null | undefined,
): VrComfortSettings {
  const vignette: VrVignetteLevel =
    raw?.vignetteLevel === 'off' || raw?.vignetteLevel === 'light' || raw?.vignetteLevel === 'strong'
      ? raw.vignetteLevel
      : DEFAULT_VR_COMFORT_SETTINGS.vignetteLevel;
  return {
    vignetteLevel: vignette,
    horizonLock:
      typeof raw?.horizonLock === 'boolean'
        ? raw.horizonLock
        : DEFAULT_VR_COMFORT_SETTINGS.horizonLock,
    snapTurn:
      typeof raw?.snapTurn === 'boolean'
        ? raw.snapTurn
        : DEFAULT_VR_COMFORT_SETTINGS.snapTurn,
    reduceMotionFx:
      typeof raw?.reduceMotionFx === 'boolean'
        ? raw.reduceMotionFx
        : DEFAULT_VR_COMFORT_SETTINGS.reduceMotionFx,
    cockpitFrame:
      typeof raw?.cockpitFrame === 'boolean'
        ? raw.cockpitFrame
        : DEFAULT_VR_COMFORT_SETTINGS.cockpitFrame,
  };
}

export function loadVrComfortSettings(): VrComfortSettings {
  try {
    const raw = window.localStorage.getItem(VR_COMFORT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VR_COMFORT_SETTINGS };
    return sanitizeVrComfortSettings(JSON.parse(raw) as Partial<VrComfortSettings>);
  } catch {
    return { ...DEFAULT_VR_COMFORT_SETTINGS };
  }
}

export function saveVrComfortSettings(settings: VrComfortSettings): void {
  try {
    window.localStorage.setItem(VR_COMFORT_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export interface XrGamepadButtonLike {
  pressed?: boolean;
  value?: number;
}

export interface XrGamepadLike {
  axes?: ReadonlyArray<number>;
  buttons?: ReadonlyArray<XrGamepadButtonLike>;
}

export interface XrInputSourceLike {
  handedness?: 'left' | 'right' | 'none' | string;
  gamepad?: XrGamepadLike | null;
}

export interface XrControllerPrevState {
  prevFireMissile: boolean;
  prevCycleWeapon: boolean;
  prevCycleTarget: boolean;
  prevRecenter: boolean;
  prevSnapDir: number;
  snapCooldownSec: number;
}

export function createXrControllerPrevState(): XrControllerPrevState {
  return {
    prevFireMissile: false,
    prevCycleWeapon: false,
    prevCycleTarget: false,
    prevRecenter: false,
    prevSnapDir: 0,
    snapCooldownSec: 0,
  };
}

export interface XrFlightInput {
  precision: boolean;
  moveX: number;
  moveY: number;
  vertical: number;
  yaw: number;
  pitch: number;
  snapTurnRad: number;
  fireLaser: boolean;
  fireMissile: boolean;
  boost: boolean;
  brake: boolean;
  cycleWeapon: boolean;
  cycleTarget: boolean;
  recenter: boolean;
  active: boolean;
}

export function createEmptyXrFlightInput(): XrFlightInput {
  return {
    precision: false,
    moveX: 0,
    moveY: 0,
    vertical: 0,
    yaw: 0,
    pitch: 0,
    snapTurnRad: 0,
    fireLaser: false,
    fireMissile: false,
    boost: false,
    brake: false,
    cycleWeapon: false,
    cycleTarget: false,
    recenter: false,
    active: false,
  };
}

function shapeStickAxis(raw: number, deadzone: number): number {
  if (!Number.isFinite(raw)) return 0;
  const abs = Math.abs(raw);
  if (abs <= deadzone) return 0;
  const norm = Math.min(1, (abs - deadzone) / Math.max(0.05, 1 - deadzone));
  const curved = norm * (0.65 + 0.35 * norm);
  return raw < 0 ? -curved : curved;
}

function readStickAxes(
  gamepad: XrGamepadLike | null | undefined,
  deadzone: number,
): { x: number; y: number } {
  const axes = gamepad?.axes;
  if (!axes || axes.length === 0) return { x: 0, y: 0 };
  // Standard WebXR xr-standard mapping exposes thumbstick at [2, 3], trackpad at [0, 1].
  const useThumbstick = axes.length >= 4;
  const rawX = useThumbstick ? (axes[2] ?? 0) : (axes[0] ?? 0);
  const rawY = useThumbstick ? (axes[3] ?? 0) : (axes[1] ?? 0);
  return {
    x: shapeStickAxis(rawX, deadzone),
    y: shapeStickAxis(rawY, deadzone),
  };
}

function isBtnPressed(
  gamepad: XrGamepadLike | null | undefined,
  idx: number,
  threshold = 0.45,
): boolean {
  const btn = gamepad?.buttons?.[idx];
  if (!btn) return false;
  return Boolean(btn.pressed) || (typeof btn.value === 'number' && btn.value >= threshold);
}

/**
 * Maps WebXR controller gamepads into cockpit flight & combat controls.
 * - Left stick: throttle/strafe (push up = forward)
 * - Left trigger: boost · Left grip: brake · Left X: ascend · Left Y: recenter seat · stick click: descend
 * - Right stick: pitch & yaw (or 30° comfort snap-turn when enabled)
 * - Right trigger: fire laser · Right grip: fire missile · Right A/B: cycle target/weapon
 */
export function mapXrGamepadsToFlightInput(
  sources: ArrayLike<XrInputSourceLike> | Iterable<XrInputSourceLike> | null | undefined,
  prevState: XrControllerPrevState,
  opts: { snapTurn: boolean; snapAngleDeg?: number; deadzone?: number },
  dt: number,
  out: XrFlightInput = createEmptyXrFlightInput(),
): XrFlightInput {
  out.precision = false;
  out.moveX = 0;
  out.moveY = 0;
  out.vertical = 0;
  out.yaw = 0;
  out.pitch = 0;
  out.snapTurnRad = 0;
  out.fireLaser = false;
  out.fireMissile = false;
  out.boost = false;
  out.brake = false;
  out.cycleWeapon = false;
  out.cycleTarget = false;
  out.recenter = false;
  out.active = false;

  if (!sources) return out;

  const deadzone = opts.deadzone ?? 0.16;
  const snapRad = ((opts.snapAngleDeg ?? 30) * Math.PI) / 180;
  let leftPad: XrGamepadLike | null = null;
  let rightPad: XrGamepadLike | null = null;
  const fallbackPads: XrGamepadLike[] = [];

  const list = Array.from(sources as Iterable<XrInputSourceLike>);
  for (let i = 0; i < list.length; i++) {
    const src = list[i];
    if (!src || !src.gamepad) continue;
    if (src.handedness === 'left' && !leftPad) {
      leftPad = src.gamepad;
    } else if (src.handedness === 'right' && !rightPad) {
      rightPad = src.gamepad;
    } else {
      fallbackPads.push(src.gamepad);
    }
  }
  if (!leftPad && fallbackPads.length > 0) leftPad = fallbackPads.shift() ?? null;
  if (!rightPad && fallbackPads.length > 0) rightPad = fallbackPads.shift() ?? null;

  let rawMissile = false;
  let rawCycleTarget = false;
  let rawCycleWeapon = false;
  let rawRecenter = false;
  let snapDir = 0;
  let stickX=0;

  if (leftPad) {
    const stick = readStickAxes(leftPad, deadzone);
    out.moveX = stick.x;
    out.moveY = -stick.y;
    out.boost = isBtnPressed(leftPad, 0, 0.45);
    out.brake = isBtnPressed(leftPad, 1, 0.45);
    if (isBtnPressed(leftPad, 4, 0.5)) {
      out.vertical = 1;
    }
    if(isBtnPressed(leftPad,3,.6))out.vertical-=1;
    rawRecenter = isBtnPressed(leftPad, 5, 0.5);
  }

  if (rightPad) {
    const stick = readStickAxes(rightPad, deadzone);
    out.pitch = -stick.y;
    stickX=stick.x;
    out.precision=isBtnPressed(rightPad,3,.6);
    if (opts.snapTurn && !out.precision) {
      if (stick.x > 0.55) snapDir = -1;
      else if (stick.x < -0.55) snapDir = 1;
    } else {
      out.yaw = -stick.x;
    }
    out.fireLaser = isBtnPressed(rightPad, 0, 0.35);
    rawMissile = isBtnPressed(rightPad, 1, 0.55);
    rawCycleTarget = isBtnPressed(rightPad, 4, 0.5);
    rawCycleWeapon = isBtnPressed(rightPad, 5, 0.5);
  }

  prevState.snapCooldownSec = Math.max(0, prevState.snapCooldownSec - Math.max(0, dt));
  if (opts.snapTurn && snapDir !== 0) {
    if (prevState.prevSnapDir === 0 && prevState.snapCooldownSec <= 0) {
      out.snapTurnRad = snapDir * snapRad;
      prevState.snapCooldownSec = 0.28;
    }
  }
  // A held stick must not keep rotating the entire ship. Rearm near neutral.
  if (!opts.snapTurn || !rightPad || Math.abs(stickX)<.28) prevState.prevSnapDir=0;
  else if(out.precision)prevState.prevSnapDir=stickX>0?-1:1;
  else if (snapDir) prevState.prevSnapDir=snapDir;

  out.fireMissile = rawMissile && !prevState.prevFireMissile;
  out.cycleTarget = rawCycleTarget && !prevState.prevCycleTarget;
  out.cycleWeapon = rawCycleWeapon && !prevState.prevCycleWeapon;
  out.recenter = rawRecenter && !prevState.prevRecenter;

  prevState.prevFireMissile = rawMissile;
  prevState.prevCycleTarget = rawCycleTarget;
  prevState.prevCycleWeapon = rawCycleWeapon;
  prevState.prevRecenter = rawRecenter;

  out.active =
    Math.abs(out.moveX) > 0.02 ||
    Math.abs(out.moveY) > 0.02 ||
    Math.abs(out.vertical) > 0.02 ||
    Math.abs(out.yaw) > 0.02 ||
    Math.abs(out.pitch) > 0.02 ||
    out.snapTurnRad !== 0 ||
    out.fireLaser ||
    out.fireMissile ||
    out.boost ||
    out.brake ||
    out.cycleWeapon ||
    out.cycleTarget ||
    out.recenter || out.precision;

  return out;
}

/**
 * Computes peripheral comfort vignette intensity [0..1] to curb VR motion sickness
 * during fast turns, barrel rolls, cruise boosts, and hyperspace jumps.
 */
export function computeComfortVignetteIntensity(params: {
  vignetteLevel: VrVignetteLevel;
  angularSpeedRad: number;
  rollSpeedRad: number;
  boosting: boolean;
  inHyperspace: boolean;
}): number {
  if (params.vignetteLevel === 'off') return 0;
  const turnTerm = Math.min(1, Math.abs(params.angularSpeedRad) / 1.35) * 0.72;
  const rollTerm = Math.min(1, Math.abs(params.rollSpeedRad) / 1.05) * 0.45;
  const boostTerm = params.boosting ? 0.34 : 0;
  const warpTerm = params.inHyperspace ? 0.52 : 0;
  const raw = Math.min(1, turnTerm + rollTerm + boostTerm + warpTerm);
  const scale = params.vignetteLevel === 'strong' ? 1.0 : 0.56;
  return THREE.MathUtils.clamp(raw * scale, 0, 1);
}

const _hrFwd = new THREE.Vector3();
const _hrShipUp = new THREE.Vector3();
const _hrWorldUp = new THREE.Vector3(0, 1, 0);
const _hrBlendUp = new THREE.Vector3();
const _hrRight = new THREE.Vector3();
const _hrOrthoUp = new THREE.Vector3();
const _hrNegFwd = new THREE.Vector3();
const _hrMat = new THREE.Matrix4();
const _hrTargetQuat = new THREE.Quaternion();
const _hrYawQuat = new THREE.Quaternion();
const _hrYAxis = new THREE.Vector3(0, 1, 0);

/**
 * Computes seated XR cockpit rig orientation.
 * When `horizonLock` is active, dampens ship roll oscillations toward cosmic up
 * (gracefully falling back near vertical climb/dive to avoid gimbal flips).
 */
export function computeSeatedHorizonRotation(
  shipQuat: THREE.Quaternion,
  yawRecenterRad: number,
  horizonLock: boolean,
  prevRigQuat: THREE.Quaternion,
  dt: number,
  outQuat: THREE.Quaternion,
): THREE.Quaternion {
  if (!horizonLock) {
    outQuat.copy(shipQuat);
  } else {
    _hrFwd.set(0, 0, -1).applyQuaternion(shipQuat).normalize();
    _hrShipUp.set(0, 1, 0).applyQuaternion(shipQuat).normalize();
    const poleDot = Math.abs(_hrFwd.dot(_hrWorldUp));
    if (poleDot < 0.88) {
      const lockWeight = 0.78 * (1 - Math.max(0, (poleDot - 0.65) / 0.23));
      _hrBlendUp.copy(_hrShipUp).lerp(_hrWorldUp, lockWeight).normalize();
    } else {
      _hrBlendUp.copy(_hrShipUp);
    }
    _hrRight.crossVectors(_hrFwd, _hrBlendUp);
    if (_hrRight.lengthSq() < 1e-4) {
      _hrRight.set(1, 0, 0).applyQuaternion(shipQuat);
    }
    _hrRight.normalize();
    _hrOrthoUp.crossVectors(_hrRight, _hrFwd).normalize();
    _hrNegFwd.copy(_hrFwd).negate();
    _hrMat.makeBasis(_hrRight, _hrOrthoUp, _hrNegFwd);
    _hrTargetQuat.setFromRotationMatrix(_hrMat);

    const alpha = dt > 0 ? 1 - Math.exp(-8.5 * dt) : 1;
    // Only smooth the bank. Project the previous up on the NEW sight plane.
    // Reusing a yaw-corrected quaternion here used to accumulate recenter yaw.
    _hrBlendUp.set(0,1,0).applyQuaternion(prevRigQuat);
    _hrRight.crossVectors(_hrFwd,_hrBlendUp);
    if(_hrRight.lengthSq()<1e-5) outQuat.copy(_hrTargetQuat);
    else {
      _hrRight.normalize();
      _hrOrthoUp.crossVectors(_hrRight,_hrFwd).normalize();
      _hrMat.makeBasis(_hrRight,_hrOrthoUp,_hrNegFwd);
      outQuat.setFromRotationMatrix(_hrMat).slerp(_hrTargetQuat,alpha).normalize();
    }
  }

  if (Math.abs(yawRecenterRad) > 1e-4) {
    _hrYawQuat.setFromAxisAngle(_hrYAxis, yawRecenterRad);
    outQuat.multiply(_hrYawQuat).normalize();
  }
  return outQuat;
}

export interface VrCockpitFrameRig {
  aft: THREE.Group;
  group: THREE.Group;
  dispose: () => void;
}

/**
 * Builds a clean, low-occlusion 3D cockpit canopy frame & instrument coaming
 * anchored around the seated pilot to provide fixed spatial cues against VR motion sickness.
 */
export function createVrCockpitRigFrame(accentHex = 0x38bdf8): VrCockpitFrameRig {
  const group = new THREE.Group();
  group.name = 'VrCockpitFrame';
  group.visible = false;

  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];

  const body=new HullKit(), marks=new HullKit();
  const frameMat=0x304257, trimMat=0x0f1722, glowMat=accentHex;
  // Bake all fixed fittings into the same two opaque batches for both eyes.
  const box=new THREE.BoxGeometry();
  const addBox=(w:number,h:number,d:number,x:number,y:number,z:number,
    rx:number,ry:number,rz:number,mat:number)=>{
    const kit=mat===glowMat?marks:body;
    const rot=new THREE.Euler(rx,ry,rz,'YXZ');
    const point=(i:number):[number,number,number]=>{
      const v=new THREE.Vector3().fromBufferAttribute(box.attributes.position,box.index!.getX(i));
      v.multiply(new THREE.Vector3(w,h,d)).applyEuler(rot);
      return [v.x+x,v.y+y,v.z+z];
    };
    for(let i=0;i<36;i+=6)kit.face(point(i),point(i+1),point(i+4),point(i+2),mat);
  };

  // Lower glare-shield console bar + subtle horizon indicator strip (never occludes forward center view)
  addBox(1.18, 0.085, 0.34, 0, -0.37, -0.68, 0.24, 0, 0, trimMat);
  addBox(0.84, 0.012, 0.02, 0, -0.315, -0.64, 0.24, 0, 0, glowMat);

  // Left & right angled canopy A-pillars (high peripheral anchors)
  for (const side of [-1, 1] as const) {
    addBox(0.036, 0.86, 0.055, side * 0.56, 0.14, -0.52, 0.44, 0, side * 0.22, frameMat);
    // Lateral canopy sill rails
    addBox(0.042, 0.05, 0.88, side * 0.58, -0.26, -0.26, 0, 0, 0, frameMat);
    // Armrest HOTAS side bolsters
    addBox(0.11, 0.055, 0.48, side * 0.44, -0.44, -0.26, 0.05, 0, 0, trimMat);
    addBox(0.035, 0.13, 0.04, side * 0.43, -0.35, -0.34, -0.15, 0, 0, frameMat);
    addBox(0.016, 0.016, 0.24, side * 0.43, -0.41, -0.28, 0.05, 0, 0, glowMat);
  }

  // A continuous coaming under the instruments, receding footwell and
  // recessed switch guards. Metres in the pilot's seat frame.

  const graphite=0x182637, alloy=0x52667c, rubber=0x080f19;
  body.spine(0,[[-1.24,.34,-.76,-.44],[-.72,.5,-.83,-.345],[-.46,.32,-.8,-.35],[-.39,.26,-.77,-.39]],graphite,.2,rubber);
  body.block(0,-.224,-.606,.59,.19,.055,rubber);
  body.block(0,-.124,-.56,.60,.014,.065,alloy);
  marks.block(0,-.116,-.55,.16,.003,.006,0x68dff6);
  for(const s of [-1,1]){
    body.spine(.47*s,[[-.81,.065,-.57,-.31],[-.51,.118,-.63,-.29],[-.3,.092,-.64,-.395],[.17,.105,-.62,-.43]],alloy,.2,graphite);
    body.spine(.32*s,[[-.42,.09,-.58,-.455],[-.22,.10,-.62,-.45],[.16,.11,-.61,-.48]],rubber,.21,graphite);
    body.block(.524*s,-.30,-.24,.065,.09,.63,graphite);
    marks.block(.519*s,-.251,-.22,.013,.004,.52,0x4695b8);
    for(let i=0;i<8;i++){
      body.block(.479*s,-.39,-.35+i*.035,.044,.025,.022,rubber);
      marks.block(.479*s,-.375,-.35+i*.035,.026,.004,.012,i<2?0xff932d:0x72dbef);
    }
    for(let i=0;i<4;i++){
      body.block(.43*s,-.31,-.67-i*.035,.13,.025,.019,alloy);
    }
    body.blade(s,[.36,.51,-.39],[.57,.35,-.4],.15,.12,.038,graphite,alloy);
    body.block(.57*s,.22,-.1,.045,.58,.085,graphite);
    marks.block(.544*s,.22,-.1,.004,.21,.012,0x58abdb);
  }
  addBox(.96,.036,.08,0,.53,-.34,.18,0,0,frameMat);
  for(const s of [-1,1]){
    // Recessed instrument cowls, thumb guards and amber index stripes.
    const yaw=-s*.70;
    const rim=(u:number,v:number,w:number,h:number,d:number,color:number)=>{
      const p=new THREE.Vector3(u,v,-.009).applyEuler(new THREE.Euler(-.25,yaw,0,'YXZ'));
      addBox(w,h,d,.398*s+p.x,-.175+p.y,-.464+p.z,-.25,yaw,0,color);
    };
    for(const edge of [-1,1]){
      rim(0,.098*edge,.25,.012,.038,alloy);
      rim(.12*edge,0,.009,.19,.027,graphite);
    }
    for(let j=0;j<3;j++)rim(s*(.087-j*.014),.098,.008,.006,.04,0xffa535);
    addBox(.012,.83,.013,.539*s,.14,-.502,.44,0,s*.22,alloy);
    // Raised shoulder rails, padded harness and seat sides.
    body.block(.25*s,-.39,.075,.08,.54,.24,graphite);
    body.block(.195*s,-.345,.147,.06,.47,.045,rubber);
    body.block(.195*s,-.24,.115,.045,.072,.026,alloy);
    marks.block(.195*s,-.24,.099,.037,.014,.006,0xff9348);
    body.block(.54*s,.53,.19,.075,.055,1.04,alloy);
    marks.block(.522*s,.499,.19,.009,.006,.93,0x68dff6);
  }
  body.block(0,-.415,.20,.46,.54,.125,rubber);
  body.block(0,-.63,0,.51,.12,.52,graphite);
  body.block(0,-.91,0,.45,.5,.46,rubber);
  body.block(0,-1.16,-.1,1.34,.08,1.7,graphite);
  body.block(0,.565,.24,1.18,.05,.97,graphite);
  box.dispose();
  // Compact hulls have a pressure bulkhead. Capital hulls open onto the bridge.
  const aft=new THREE.Group(), shell=new HullKit(), strips=new HullKit();
  group.add(aft);
  shell.block(0,-.32,1.58,1.64,1.92,.1,graphite);
  shell.block(0,.60,1.12,1.64,.12,1.11,graphite);
  shell.block(0,-1.16,1.1,1.64,.1,1.12,rubber);
  for(const s of [-1,1]){
    shell.block(.74*s,-.31,.86,.14,1.91,1.56,graphite);
    shell.block(.683*s,-.69,-.27,.13,.98,.84,graphite);
    shell.block(.206*s,-.34,1.48,.402,1.62,.09,alloy);
    shell.block(.206*s,-.34,1.417,.36,1.54,.05,graphite);
    shell.block(.469*s,-.34,1.41,.102,1.81,.22,rubber);
    strips.block(.467*s,.11,1.294,.026,.64,.012,0x71ddff);
    strips.block(.205*s,-.12,1.382,.36,.027,.02,0xffab45);
    for(let i=0;i<5;i++){
      const z=.2+i*.298;
      shell.block(.63*s,-.31,z,.108,1.78,.056,alloy);
      shell.block(0,.524,z,1.34,.064,.058,rubber);
      strips.block(.59*s,.37,z,.036,.154,.064,0x96edff);
      strips.block(.59*s,-.99,z,.036,.045,.064,0xff9738);
      shell.block(.566*s,-.43,z,.08,.34,.244,rubber);
      for(let j=0;j<6;j++)shell.block(.52*s,-.32-j*.045,z,.018,.018,.20,alloy);
    }
  }
  for(const mesh of [shell.mesh(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.28,roughness:.65,emissive:0x0b121e}),'Cloison'),
    strips.mesh(new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false}),'Balises')]){
    aft.add(mesh);geos.push(mesh.geometry);mats.push(mesh.material);
  }
  aft.position.y=-.065;
  const tub=body.mesh(detail(new THREE.MeshStandardMaterial({vertexColors:true,metalness:.28,
    roughness:.74,emissive:0x080e17}),'plate',.38),'Cockpit');
  const legends=marks.mesh(new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false}),'Repères');
  for(const mesh of [tub,legends]){
    mesh.position.y=-.065;group.add(mesh);geos.push(mesh.geometry);mats.push(mesh.material);
  }


  return {
    group, aft,
    dispose: () => {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}

export interface VrComfortVignette {
  mesh: THREE.Mesh;
  update: (intensity: number) => void;
  dispose: () => void;
}

const VR_VIGNETTE_VERT = /* glsl */ `
#include <common>
varying vec2 vUv;
void main() {
  vUv = uv;
  // Fill each eye's viewport, independently of headset FOV and IPD.
  gl_Position = vec4(position.xy,0.,1.);
}
`;

const VR_VIGNETTE_FRAG = /* glsl */ `
#include <common>
uniform float uIntensity;
varying vec2 vUv;

void main() {
  if (uIntensity <= 0.005) discard;
  vec2 centered = (vUv - 0.5) * 2.0;
  float dist = length(centered);
  float inner = mix(0.95, 0.34, clamp(uIntensity, 0.0, 1.0));
  float outer = mix(1.35, 0.78, clamp(uIntensity, 0.0, 1.0));
  float mask = smoothstep(inner, outer, dist);
  float alpha = mask * mix(0.0, 0.88, clamp(uIntensity, 0.0, 1.0));
  if (alpha <= 0.004) discard;
  gl_FragColor = vec4(vec3(0.012, 0.018, 0.03), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createVrComfortVignetteMesh(): VrComfortVignette {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: VR_VIGNETTE_VERT,
    fragmentShader: VR_VIGNETTE_FRAG,
    uniforms: {
      uIntensity: { value: 0 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'VrComfortVignette';
  mesh.position.set(0, 0, -0.35);
  mesh.renderOrder = 999;
  mesh.frustumCulled = false;
  mesh.visible = false;

  return {
    mesh,
    update: (intensity: number) => {
      const clamped = THREE.MathUtils.clamp(intensity, 0, 1);
      mat.uniforms.uIntensity.value = clamped;
      mesh.visible = clamped > 0.005;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
