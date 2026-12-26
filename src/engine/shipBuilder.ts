import { vectorJets } from './vectorJets';
import * as THREE from 'three';
import { engineOptics } from './engineOptics';
import { HullKit, type Section } from './hullKit';
import { acquireAlloy } from './alloy';
import type { RcsInput, ShipConfig } from './types';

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

// Éole-X • two-stage interceptor. Hull stations in metres, nose at -Z.
function airframe(config:ShipConfig,mobile:boolean) {
  const hull=new HullKit(), glass=new HullKit(), lights=new HullKit();
  const chalk=new THREE.Color(config.primaryColor).lerp(new THREE.Color(0xe4ddca),.35);
  const slate=new THREE.Color(config.accentColor);
  const iron=0x505c67, dark=0x202736, black=0x0d1520, steel=0x89949e;
  const brass=0xb5713e, copper=0xd56627, ceramic=0x8c939a;
  // Central pressure hull and continuous keel. The cockpit eye lies inside
  // the single-sided canopy, above the coaming and below the crown.
  const stations:Section[]=[
    [-6.72,.13,-.24,-.08],[-5.74,.44,-.38,.05],[-3.4,.74,-.54,.34],
    [-1.22,1.14,-.69,.67],[.8,1.36,-.77,.81],[2.5,1.05,-.65,.62],[3.58,.66,-.42,.3]
  ];
  hull.spine(0,stations,slate,.24,iron);
  hull.spine(0,[[-6.68,.105,-.145,-.065],[-5.4,.4,-.23,.135],[-3.12,.63,.03,.43],
    [-2.46,.57,.19,.53]],chalk,.28,iron);
  hull.spine(0,[[-5.7,.14,-.4,-.32],[-2.8,.47,-.79,-.4],[.88,.6,-1.03,-.52],
    [2.4,.41,-.86,-.45],[3.08,.24,-.56,-.39]],dark,.23,black);
  hull.spine(0,[[-3.15,.42,.25,.46],[-1.28,.78,.28,.84],[.28,.75,.48,.96],
    [1.73,.46,.54,.88]],black,.23);
  glass.spine(0,[[-2.93,.36,.44,.49],[-1.23,.665,.68,1.31],[-.32,.68,.73,1.49],
    [.26,.61,.77,1.41],[.79,.45,.82,1.13]],0x285173,.36,0x18384a);
  hull.spine(0,[[.13,.651,.68,1.45],[.32,.655,.63,1.43],[1.55,.59,.56,1.06],
    [2.8,.51,.46,.75],[3.32,.41,.26,.45]],ceramic,.27,slate);
  hull.spine(0,[[.52,.32,1.19,1.4],[1.72,.29,.88,1.08],[2.9,.26,.52,.76]],iron);
  // Stern radiator, cooling shutters, segmented running lights.
  hull.block(0,.01,3.575,1.15,.58,.12,black);
  for(let i=0;i<6;i++) hull.block(0,.218-i*.085,3.66,.97,.033,.09,iron);
  hull.block(0,-.303,3.589,1.039,.076,.21,slate);
  for(const s of [-1,1]){
    hull.block(s*.565,.01,3.703,.074,.526,.077,steel);
    hull.block(s*.422,-.36,3.517,.117,.13,.166,brass);
    // Flush trim on the outside of the glass. Its back face is culled from
    // inside the cockpit, even when the camera rolls or moves under recoil.
    const crown=[[.306,.495,-2.93],[.417,1.315,-1.23],[.386,1.495,-.32],[.36,1.415,.26]];
    for(let i=1;i<crown.length;i++){
      const rim=(j:number,w:number):[number,number,number]=>[s*crown[j][0]+w,crown[j][1],crown[j][2]];
      hull.face(rim(i-1,-.017),rim(i,-.017),rim(i,.017),rim(i-1,.017),iron);
    }
  }
  hull.block(0,.336,3.465,.91,.095,.15,steel);
  for(let i=0;i<7;i++){
    const x=-.425+i*.12;
    hull.face([x,.303,3.544],[x+.065,.303,3.544],[x+.121,.369,3.544],[x+.056,.369,3.544],i%2?black:copper);
  }
  for(let i=0;i<7;i++) hull.block(0,1.345-.072*i,.82+.259*i,.51,.052,.095,dark);
  hull.block(0,.74,2.77,.14,.12,.19,dark);
  if(config.lightsEnabled)lights.block(0,.81,2.77,.08,.048,.12,0xff3d27);
  const n=mobile?20:32;
  for(const s of [-1,1]){
    // Leading-edge extensions fade into a broken delta with drooped tips.
    hull.blade(s,[.52,-.08,-4.76],[2.74,-.12,-1.89],7.66,4.52,.62,slate,dark);
    hull.blade(s,[.79,.09,-3.96],[2.48,.055,-1.69],4.6,2.71,.32,chalk,iron);
    hull.blade(s,[2.12,-.14,-2.14],[5.29,-.61,2.51],4.11,1.57,.35,slate,iron);
    hull.blade(s,[2.31,.008,-1.62],[4.78,-.366,2.03],2.65,1.03,.12,chalk,steel);
    hull.blade(s,[4.31,-.282,1.32],[4.57,-.315,1.71],1.38,1.25,.072,copper,brass);
    hull.blade(s,[2.5,-.172,1.52],[5.05,-.55,3.54],.78,.76,.158,iron,black);
    hull.spine(5.14*s,[[2.04,.04,-.6,-.49],[2.84,.151,-.68,-.404],
      [4.17,.118,-.65,-.41],[4.45,.05,-.57,-.49]],slate,.21,steel);
    if(config.lightsEnabled)lights.block(s*5.236,-.5,3.64,.075,.078,.49,s<0?0xff3820:0x39ffd0);
    // Shoulder chines, exposed bronze hydraulic lines and cannon fairings.
    hull.spine(0,[[-4.82,.064,-.22,.026,s*.49],[-2.57,.221,-.46,.42,s*.92],
      [-1,.29,-.39,.59,s*1.1],[1.63,.196,-.27,.64,s*1.15]],chalk,.31,iron);
    hull.spine(0,[[-4.33,.038,-.086,.075,s*.646],[-2.31,.08,.17,.425,s*1.027],
      [-1.69,.079,.26,.527,s*1.07]],copper);
    hull.spine(0,[[-2.67,.04,.32,.54,s*.46],[-1.19,.066,.45,.875,s*.686],
      [.27,.076,.57,.94,s*.66],[1.15,.067,.54,.79,s*.64]],steel,.29,dark);
    for(let i=0;i<2;i++){
      const x=(.76+i*.115)*s;
      hull.lathe(x,.702,[[.42,.042],[1.01,.066],[1.84,.066],[2.21,.029]],[dark,i?brass:steel,dark],8);
      for(const z of [1.21,1.67]) hull.block(x,.731,z,.129,.117,.086,dark);
    }
    hull.spine(s*2.65,[[-2.86,.13,-.46,-.17],[-1.79,.29,-.61,.12],
      [.51,.28,-.43,.164],[1.8,.148,-.39,.04]],iron,.29,dark);
    hull.lathe(s*2.65,-.32,[[-3.9,.045],[-3.9,.122],[-3.65,.129],[-3.57,.095],[-3.07,.095],
      [-3.02,.16],[-2.54,.16]],[steel,black,steel,iron,brass,dark],12);
    hull.block(s*2.65,-.32,-3.885,.09,.09,.024,black);

    // Gimballed turbines protected by faceted jackets. Each bell is an
    // annular shell with a recessed combustion chamber and overlapping petals.
    const x=1.885*s, y=-.018;
    hull.spine(x,[[-2.58,.203,-.28,.14],[-1.32,.625,-.44,.45],[.3,.83,-.63,.711],
      [1.86,.782,-.7,.73],[2.68,.61,-.48,.56]],dark,.24,slate);
    hull.spine(x,[[-2.36,.21,-.087,.226],[-1.08,.529,.042,.604],[.68,.739,.26,.84],
      [1.8,.661,.26,.826],[2.33,.526,.32,.71]],chalk,.32,steel);
    hull.spine(x,[[-.48,.293,.48,.713],[.89,.38,.55,.874],[1.91,.336,.53,.857]],iron);
    // Stencilled flight number, aligned to the sloping engine access hatch.
    // The paint is part of the hull batch so the lettering needs no texture.
    const mark=(u:number,v:number,w:number,h:number)=>{
      const p=(a:number,b:number):[number,number,number]=>[x+a,.775+b*.11752,b];
      hull.face(p(u,v),p(u,v+h),p(u+w,v+h),p(u+w,v),0xf5ebd2,1.35);
    };
    mark(-.226,-.28,.177,.045); mark(-.226,.143,.177,.045);
    mark(-.226,-.235,.046,.378); mark(-.095,-.235,.046,.378);
    mark(.022,-.28,.197,.045); mark(.173,-.235,.046,.112);
    mark(.117,-.123,.056,.136); mark(.069,.013,.048,.175);
    for(let k=0;k<6;k++) hull.block(x,.877,.56+k*.216,.537,.052,.11,black);
    hull.lathe(x,y,[[1.31,.705],[1.85,.89],[2.36,.897],[2.51,.865],[2.58,.853],
      [2.68,.91],[2.93,.91],[3.04,.793],[3.33,.789],[3.405,.863],[3.56,.853],
      [3.636,.768],[3.89,.773],[4.25,.694],[4.45,.662],[4.49,.574],[4.28,.519],
      [4.08,.459],[4.06,.002]],
      [dark,iron,steel,black,brass,copper,dark,black,steel,iron,dark,iron,slate,steel,iron,brass,0x7b3821,black],n,.21);
    for(const z of [3.087,3.188,3.289]) hull.lathe(x,y,[[z,.795],[z+.027,.83],[z+.055,.821],[z+.064,.782]],[dark,brass,iron],n);
    for(let i=0;i<n;i+=2){
      const p=(j:number,r:number,z:number):[number,number,number]=>{
        const a=(i+j)*Math.PI*2/n;
        return [x+Math.cos(a)*r,y+Math.sin(a)*r,z];
      };
      hull.face(p(.09,.829,3.69),p(1.86,.829,3.69),p(1.7,.709,4.42),p(.21,.709,4.42),i%4?steel:iron);
      hull.face(p(.18,.933,1.98),p(1.7,.933,1.98),p(1.69,.926,2.51),p(.12,.926,2.51),i%4?ceramic:chalk);
      if(config.lightsEnabled && i%4===0){
        lights.face(p(.32,.68,4.422),p(1.52,.68,4.422),p(1.52,.636,4.496),p(.32,.636,4.496),0xff8e32);
      }
    }
    lights.lathe(x,y,[[4.172,.477],[4.193,.395],[4.203,.258],[4.22,.001]],[0x9b3913,0xda540d,0xffc06a],n,.14);
    // Aft deck brace with a bronze fluid line nested behind offset ribs.
    hull.spine(s*.913,[[1.96,.21,-.37,.463],[3.015,.203,-.344,.432],[3.692,.121,-.263,.113]],dark,.18);
    hull.lathe(s*.932,.161,[[2.96,.049],[3.37,.068],[3.687,.064],[3.716,.029]],[iron,brass,black],8);
    for(let i=0;i<4;i++)hull.block(s*.91,.42-i*.073,3.07+.154*i,.342,.052,.09,steel);
    // Split tail fins leave the engine silhouette legible from the chase view.
    hull.blade(s,[2.449,.23,.54],[3.61,1.795,3.52],2.22,.862,.206,slate,steel,true);
    hull.blade(s,[2.529,.33,.79],[3.503,1.61,3.26],1.38,.88,.211,ceramic,iron,true);
    hull.blade(s,[3.453,1.58,3.12],[3.582,1.759,3.475],.935,.878,.164,copper,iron,true);
    hull.blade(s,[2.32,-.439,1.35],[2.94,-1.617,3.17],1.52,.59,.196,dark,steel,true);
    hull.blade(s,[2.878,-1.47,2.938],[2.96,-1.626,3.184],.691,.597,.14,copper,iron,true);
    hull.spine(s*.674,[[2.197,.142,-.37,.54],[3.48,.128,-.36,.31],[3.791,.108,-.265,.164]],iron,.22,black);
    if(config.lightsEnabled){
      lights.block(s*.671,.047,3.793,.152,.057,.032,0xf95834);
      lights.block(s*.671,-.067,3.793,.152,.034,.032,0xffb352);
      lights.block(s*.403,.311,3.565,.147,.027,.02,0xc3eeff);
    }
  }
  return {hull,glass,lights};
}

export function buildSpacecraft(
  config:ShipConfig,
  _seed:number,
  _plumeTexture:THREE.Texture,
  _maxAnisotropy:number,
  _glowTexture?:THREE.Texture,
  isMobile=false,
):SpacecraftAssembly {
  const group=new THREE.Group();
  group.name='PlayerSpacecraft';
  // A swept delta carries most of its span aft of the bounding-box centre.
  group.userData.shieldProfile={center:[0,.09,.37],radii:[6.47,2.38,7.27]};
  const {hull,glass,lights}=airframe(config,isMobile);
  const alloy=acquireAlloy();

  const chassis=hull.mesh(new THREE.MeshStandardMaterial({
    vertexColors:true,map:alloy.map,metalness:.48,roughness:.43+config.wear*.24,
    envMapIntensity:.74,bumpMap:isMobile?null:alloy.map,bumpScale:.0018,
  }),'Éole-X / monocoque');
  chassis.castShadow=chassis.receiveShadow=!isMobile;
  // Soft sky bounce for low-end devices without the environment map.
  chassis.material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      float edge=1.0-clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
      outgoingLight+=diffuseColor.rgb*vec3(.033,.048,.075)
        +vec3(.026,.049,.079)*edge*edge*edge;
      #include <opaque_fragment>
    `);
  };
  const canopy=glass.mesh(new THREE.MeshStandardMaterial({
    vertexColors:true,metalness:.63,roughness:.105,envMapIntensity:1.75,emissive:0x03101d
  }),'Flight canopy');
  // A grazing blue horizon and a narrow reflection travel across the glass
  // with the viewing angle. Pigment remains dark when the camera is overhead.
  canopy.material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      float eyeCos=clamp(dot(normal,normalize(vViewPosition)),0.0,1.0);
      vec3 worldReflection=normalize((vec4(reflect(-normalize(vViewPosition),normal),0.0)*viewMatrix).xyz);
      float rim=pow(1.0-eyeCos,3.0);
      float ribbon=exp2(-100.0*pow(abs(worldReflection.y-0.18),2.0));
      outgoingLight=outgoingLight*.63+vec3(.034,.12,.19)*rim
        +vec3(.14,.28,.36)*ribbon*(rim+.22);
      #include <opaque_fragment>
    `);
  };
  const lamps=lights.mesh(new THREE.MeshBasicMaterial({
    vertexColors:true,toneMapped:false,
  }),'Formation lights and engine cores');
  group.add(chassis,canopy,lamps);
  const amber=new THREE.Color(config.thrusterColor),cruise=new THREE.Color(config.cruiseThrusterColor);
  const tint=amber.clone();
  const jets=vectorJets(group,isMobile);
  const optics=engineOptics(group,[-1,1].map(s=>({x:s*1.885,y:-.018,z:4.555,radius:1.75})),amber);
  const updateThrusters:SpacecraftAssembly['updateThrusters']=(throttle,warp,brake,rcs,time,vel)=>{
    const drive=Math.max(.08,Math.min(1.48,throttle+warp*.98-brake*.26));
    tint.copy(amber).lerp(cruise,THREE.MathUtils.clamp(warp,0,1));
    jets.update(tint,drive,brake,rcs,time,vel);
    optics.update(tint,drive);
  };
  updateThrusters(.18,0,0,{forward:0,right:0,up:0,pitch:0,yaw:0,roll:0},0);
  return {
    group,updateThrusters,
    weaponHardpoints:[-1,1].map(s=>new THREE.Vector3(s*2.65,-.32,-3.9)),
    dispose(){
      jets.dispose();optics.dispose();alloy.release();
      for(const m of [chassis,canopy,lamps]){m.geometry.dispose();m.material.dispose();}
    }
  };
}
