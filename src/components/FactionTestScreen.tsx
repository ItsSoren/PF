import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RotateCw,
  Shield,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { buildCustomSpacecraft } from '../engine/customShipBuilder';
import {
  ENEMY_FACTIONS,
  FACTION_ORDER,
  generateFactionShipSpec,
  SHIP_CLASS_ORDER,
  SHIP_CLASSES,
  type FactionId,
  type ShipClassId,
} from '../engine/enemyShipGenerator';
import { HexShieldRig } from '../engine/shieldDome';
import { computeShipMetrics } from '../engine/shipBlueprint';
import { createSpaceTextures } from '../engine/textures';
import { tapProps } from '../utils/tap';

interface FactionTestScreenProps {
  open: boolean;
  onClose: () => void;
}

const FINISH_LABELS = ['Mat', 'Satiné', 'Métal', 'Patiné'] as const;
const QUICK_SEEDS = [101, 404, 777, 1984] as const;
const IDLE_RCS = { forward: 0, right: 0, up: 0, pitch: 0, yaw: 0, roll: 0 };

const _boxScratch = new THREE.Box3();
const _sizeScratch = new THREE.Vector3();
const _centerScratch = new THREE.Vector3();

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) {
        materials.add(mat);
        const rec = mat as unknown as Record<string, unknown>;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          const tex = rec[key];
          if (tex instanceof THREE.Texture) textures.add(tex);
        }
      }
    }
  });

  for (const g of geometries) g.dispose();
  for (const m of materials) m.dispose();
  for (const t of textures) t.dispose();
}

export const FactionTestScreen: React.FC<FactionTestScreenProps> = ({ open, onClose }) => {
  const [factionId, setFactionId] = useState<FactionId>('rebels');
  const [shipClass, setShipClass] = useState<ShipClassId>('fighter');
  const [seed, setSeed] = useState<number>(101);
  const [showShield, setShowShield] = useState<boolean>(false);
  const [autoRotate, setAutoRotate] = useState<boolean>(true);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [contextLost, setContextLost] = useState<boolean>(false);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const shipHolderRef = useRef<THREE.Group | null>(null);
  const shipAssemblyRef = useRef<ReturnType<typeof buildCustomSpacecraft> | null>(null);
  const shieldRigRef = useRef<HexShieldRig | null>(null);
  const texturesRef = useRef<ReturnType<typeof createSpaceTextures> | null>(null);
  const maxAnisoRef = useRef<number>(4);
  const showShieldRef = useRef<boolean>(showShield);
  const autoRotateRef = useRef<boolean>(autoRotate);
  showShieldRef.current = showShield;
  autoRotateRef.current = autoRotate;

  // Smooth orbital camera state (never recreated on React state updates)
  const orbitRef = useRef({
    yaw: 0.72,
    pitch: 0.28,
    distance: 18,
    targetDistance: 18,
    minDist: 6,
    maxDist: 90,
    dragging: false,
    pointerId: -1,
    lastX: 0,
    lastY: 0,
  });

  const spec = useMemo(
    () => generateFactionShipSpec(factionId, shipClass, seed),
    [factionId, shipClass, seed],
  );
  const metrics = useMemo(() => computeShipMetrics(spec.blueprint), [spec.blueprint]);

  // Initialize Three.js inspection scene once while modal is open
  useEffect(() => {
    if (!open) return;
    const mount = mountRef.current;
    if (!mount) return;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });

    const glCtx = renderer.getContext();
    let isSoftwareGl = false;
    try {
      const dbg = glCtx.getExtension('WEBGL_debug_renderer_info');
      const gpuName = dbg ? String(glCtx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
      isSoftwareGl = /SwiftShader|llvmpipe|Software|Microsoft Basic Render/i.test(gpuName);
    } catch {
      isSoftwareGl = false;
    }

    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.setClearColor(0x050912, 1);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.VSMShadowMap;
    maxAnisoRef.current = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mount.appendChild(canvas);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x050912, 0.00055);
    sceneRef.current = scene;

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, 1, 0.25, 2200);

    // 3-point warm/cool aerospace lighting rig
    const hemi = new THREE.HemisphereLight(0x8cb8e8, 0x162033, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.4);
    keyLight.position.set(42, 58, 46);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.radius = 3;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6bb8ff, 1.15);
    rimLight.position.set(-48, 22, -52);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    fillLight.position.set(-24, -18, 36);
    scene.add(fillLight);

    // Reference scale deck beneath the hull
    const deckGroup = new THREE.Group();
    const grid = new THREE.GridHelper(320, 32, 0x26446b, 0x101c2f);
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.32;
      gm.depthWrite = false;
    }
    deckGroup.add(grid);
    scene.add(deckGroup);

    const shipHolder = new THREE.Group();
    scene.add(shipHolder);
    shipHolderRef.current = shipHolder;

    texturesRef.current = createSpaceTextures(42, maxAnisoRef.current);

    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    // Pointer orbit & wheel zoom
    const onPointerDown = (e: PointerEvent) => {
      const o = orbitRef.current;
      o.dragging = true;
      o.pointerId = e.pointerId;
      o.lastX = e.clientX;
      o.lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      const o = orbitRef.current;
      if (!o.dragging || e.pointerId !== o.pointerId) return;
      const dx = e.clientX - o.lastX;
      const dy = e.clientY - o.lastY;
      o.lastX = e.clientX;
      o.lastY = e.clientY;
      o.yaw -= dx * 0.0075;
      o.pitch = Math.max(-1.12, Math.min(1.18, o.pitch + dy * 0.0065));
    };
    const onPointerUp = (e: PointerEvent) => {
      const o = orbitRef.current;
      if (e.pointerId !== o.pointerId) return;
      o.dragging = false;
      o.pointerId = -1;
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const o = orbitRef.current;
      const factor = e.deltaY > 0 ? 1.12 : 0.89;
      o.targetDistance = Math.max(o.minDist, Math.min(o.maxDist, o.targetDistance * factor));
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    let frameId = 0;
    let disposed = false;
    let lastTs = performance.now();
    let elapsed = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0.001, (now - lastTs) * 0.001));
      lastTs = now;
      elapsed += dt;

      const o = orbitRef.current;
      if (autoRotateRef.current && !o.dragging && !isSoftwareGl) {
        o.yaw += dt * 0.32;
      }
      o.distance = THREE.MathUtils.damp(o.distance, o.targetDistance, 7.5, dt);

      const cosP = Math.cos(o.pitch);
      camera.position.set(
        Math.sin(o.yaw) * cosP * o.distance,
        Math.sin(o.pitch) * o.distance + o.distance * 0.08,
        Math.cos(o.yaw) * cosP * o.distance,
      );
      camera.lookAt(0, 0, 0);

      // Position scale grid cleanly below the active hull
      deckGroup.position.y = -(o.minDist * 0.55);

      if (shipAssemblyRef.current) {
        shipAssemblyRef.current.updateThrusters(0.32, 0.1, 0, IDLE_RCS, elapsed);
      }
      if (shieldRigRef.current) {
        shieldRigRef.current.mesh.visible = showShieldRef.current;
        if (showShieldRef.current) {
          shieldRigRef.current.update(dt, elapsed, 1, false);
        }
      }

      renderer.render(scene, camera);
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      if (shieldRigRef.current) {
        shieldRigRef.current.dispose();
        shieldRigRef.current = null;
      }
      if (shipAssemblyRef.current) {
        shipAssemblyRef.current.dispose();
        shipAssemblyRef.current = null;
      }
      if (shipHolderRef.current) {
        shipHolderRef.current.clear();
        shipHolderRef.current = null;
      }
      disposeObjectTree(deckGroup);
      envTarget.dispose();
      texturesRef.current?.dispose();
      texturesRef.current = null;
      sceneRef.current = null;
      renderer.dispose();
      if (canvas.parentElement === mount) {
        mount.removeChild(canvas);
      }
    };
  }, [open]);

  // Rebuild displayed 3D ship whenever faction, class, or seed changes
  useEffect(() => {
    if (!open) return;
    const holder = shipHolderRef.current;
    const textures = texturesRef.current;
    if (!holder || !textures) return;

    if (shieldRigRef.current) {
      holder.remove(shieldRigRef.current.mesh);
      shieldRigRef.current.dispose();
      shieldRigRef.current = null;
    }
    if (shipAssemblyRef.current) {
      holder.remove(shipAssemblyRef.current.group);
      shipAssemblyRef.current.dispose();
      shipAssemblyRef.current = null;
    }
    holder.clear();

    const assembly = buildCustomSpacecraft(
      spec.blueprint,
      seed,
      textures.thrusterPlume,
      maxAnisoRef.current,
      textures.nozzleGlow,
      false,
      false,
    );

    // Center hull around origin so every class (Chasseur -> Destroyer) frames predictably
    _boxScratch.setFromObject(assembly.group);
    _boxScratch.getCenter(_centerScratch);
    _boxScratch.getSize(_sizeScratch);
    assembly.group.position.sub(_centerScratch);

    holder.add(assembly.group);
    shipAssemblyRef.current = assembly;

    const isHeavy = spec.classSpec.isCapital;
    const shieldRig = new HexShieldRig({
      sourceGroup: assembly.group,
      colorFull: spec.faction.shieldColorHex,
      colorMid: 0xf59e0b,
      colorLow: 0xef4444,
      baseOpacity: isHeavy ? 0.24 : 0.3,
      hexScale: isHeavy ? 14 : 8,
      offsetFactor: isHeavy ? 0.045 : 0.036,
      distantOutline: 0.6,
    });
    shieldRig.mesh.visible = showShieldRef.current;
    holder.add(shieldRig.mesh);
    shieldRigRef.current = shieldRig;

    const radius = Math.max(2.5, _sizeScratch.length() * 0.52);
    const o = orbitRef.current;
    o.minDist = Math.max(3.5, radius * 1.15);
    o.maxDist = Math.max(40, radius * 6.5);
    o.targetDistance = Math.max(o.minDist * 1.1, radius * 2.45);
  }, [open, spec, seed]);

  if (!open) return null;

  const { faction, classSpec, combatProfile, blueprint } = spec;
  const approxLengthM = Math.round(
    classSpec.approxLengthRangeM[0] +
      ((blueprint.scale - classSpec.scaleRange[0]) /
        Math.max(0.01, classSpec.scaleRange[1] - classSpec.scaleRange[0])) *
        (classSpec.approxLengthRangeM[1] - classSpec.approxLengthRangeM[0]),
  );

  const handleZoom = (factor: number) => {
    const o = orbitRef.current;
    o.targetDistance = Math.max(o.minDist, Math.min(o.maxDist, o.targetDistance * factor));
  };

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#050912] text-slate-100 select-none"
      role="dialog"
      aria-modal="true"
      aria-label="Revue des factions et classes de vaisseaux"
    >
      {/* Full-viewport isolated 3D inspection stage */}
      <div
        ref={mountRef}
        className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing touch-none"
      />

      {contextLost && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-[#050912]/90 px-6 text-center">
          <div>
            <p className="text-sm font-medium text-slate-100">Rendu 3D momentanément suspendu</p>
            <p className="mt-1 text-xs text-slate-400">Reprise automatique dès le retour du contexte graphique.</p>
          </div>
        </div>
      )}

      {/* Top compact header bar */}
      <header
        className="pointer-events-none relative z-10 flex items-center justify-between gap-4 px-4 py-3 sm:px-6"
        style={{ paddingTop: 'max(12px, env(safe-area-inset-top))' }}
      >
        <div className="pointer-events-auto flex min-w-0 items-center gap-3 rounded-[4px] border border-slate-700/60 bg-[#070d1a]/92 px-3.5 py-2">
          <div
            className="h-5 w-1.5 shrink-0 rounded-[1px]"
            style={{ backgroundColor: faction.accentColor }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h1 className="truncate font-display text-sm font-semibold tracking-wide text-slate-50 sm:text-base">
              {spec.displayName}
            </h1>
            <div className="flex items-center gap-1.5 truncate text-xs text-slate-400">
              <span className="font-medium text-slate-200">{faction.label}</span>
              <span aria-hidden="true">·</span>
              <span>{classSpec.label}</span>
              <span aria-hidden="true">·</span>
              <span className="font-telemetry tabular-nums">Graine {seed}</span>
            </div>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5 rounded-[4px] border border-slate-700/60 bg-[#070d1a]/92 p-1">
          <button
            type="button"
            {...tapProps(() => setShowShield((v) => !v))}
            className={`flex h-9 items-center gap-1.5 rounded-[3px] px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              showShield
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
            title="Afficher le bouclier de faction"
          >
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Bouclier</span>
          </button>

          <button
            type="button"
            {...tapProps(() => setAutoRotate((v) => !v))}
            className={`flex h-9 items-center gap-1.5 rounded-[3px] px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
              autoRotate
                ? 'bg-sky-500/20 text-sky-200'
                : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
            }`}
            title="Rotation continue"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Rotation</span>
          </button>

          <button
            type="button"
            {...tapProps(() => handleZoom(0.84))}
            aria-label="Zoomer"
            className="flex h-9 w-9 items-center justify-center rounded-[3px] text-slate-300 hover:bg-slate-800/80 hover:text-white"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            {...tapProps(() => handleZoom(1.18))}
            aria-label="Dézoomer"
            className="flex h-9 w-9 items-center justify-center rounded-[3px] text-slate-300 hover:bg-slate-800/80 hover:text-white"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="h-5 w-px bg-slate-700/70" aria-hidden="true" />

          <button
            type="button"
            {...tapProps(onClose)}
            className="flex h-9 items-center gap-1.5 rounded-[3px] px-2.5 text-xs font-medium text-slate-200 hover:bg-rose-500/20 hover:text-rose-100 whitespace-nowrap"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Fermer</span>
          </button>
        </div>
      </header>

      {/* Bottom collapsible inspection dock (unobstructed center viewport) */}
      <div
        className="pointer-events-none relative z-10 mt-auto flex flex-col items-center px-3 pb-3 sm:px-6 sm:pb-4"
        style={{ paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}
      >
        <button
          type="button"
          {...tapProps(() => setDockCollapsed((v) => !v))}
          className="pointer-events-auto mb-1.5 flex h-7 items-center gap-1.5 rounded-[3px] border border-slate-700/70 bg-[#070d1a]/92 px-3 text-[11px] font-medium text-slate-300 hover:text-white"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Afficher les commandes</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Masquer les commandes</span>
            </>
          )}
        </button>

        {!dockCollapsed && (
          <section className="pointer-events-auto w-full max-w-[1040px] rounded-[5px] border border-slate-700/70 bg-[#070d1a]/95 p-3.5 sm:p-4">
            {/* Row 1: Factions + Seed selector */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-800/90">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Factions">
                {FACTION_ORDER.map((id) => {
                  const f = ENEMY_FACTIONS[id];
                  const active = id === factionId;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      {...tapProps(() => setFactionId(id))}
                      className={`flex h-9 items-center gap-2 rounded-[3px] border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'border-slate-400/70 bg-slate-800/95 text-white'
                          : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                      }`}
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-[1px]"
                        style={{ backgroundColor: f.accentColor }}
                        aria-hidden="true"
                      />
                      <span>{f.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Graine</span>
                <button
                  type="button"
                  {...tapProps(() => setSeed((s) => Math.max(1, s - 1)))}
                  aria-label="Graine précédente"
                  className="flex h-8 w-8 items-center justify-center rounded-[3px] border border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <span className="min-w-[54px] text-center font-telemetry text-xs tabular-nums text-slate-100">
                  #{seed}
                </span>
                <button
                  type="button"
                  {...tapProps(() => setSeed((s) => s + 1))}
                  aria-label="Graine suivante"
                  className="flex h-8 w-8 items-center justify-center rounded-[3px] border border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600 hover:text-white"
                >
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <div className="hidden sm:flex items-center gap-1 pl-1">
                  {QUICK_SEEDS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      {...tapProps(() => setSeed(preset))}
                      className={`h-8 rounded-[3px] px-2 font-telemetry text-[11px] tabular-nums transition-colors ${
                        seed === preset
                          ? 'bg-slate-700/80 text-white'
                          : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Row 2: 5 Ship Classes */}
            <div
              className="flex items-center gap-1.5 overflow-x-auto py-2.5 border-b border-slate-800/90 no-scrollbar"
              role="tablist"
              aria-label="Classes de vaisseaux"
            >
              {SHIP_CLASS_ORDER.map((cid) => {
                const c = SHIP_CLASSES[cid];
                const active = cid === shipClass;
                return (
                  <button
                    key={cid}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    {...tapProps(() => setShipClass(cid))}
                    className={`flex h-9 shrink-0 items-center gap-2 rounded-[3px] border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-sky-400/60 bg-sky-500/15 text-sky-100'
                        : 'border-slate-800/90 bg-slate-900/50 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <span>{c.label}</span>
                    <span className="font-telemetry text-[10.5px] tabular-nums text-slate-400">
                      {c.approxLengthRangeM[0]}–{c.approxLengthRangeM[1]} m
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Row 3: Faction palette, hull geometry & combat doctrine */}
            <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-slate-800/90">
              {/* Column 1: Palette */}
              <div className="sm:pr-4">
                <p className="text-[11px] font-medium text-slate-400">Palette & livrée</p>
                <p className="mt-1 text-xs text-slate-300 leading-relaxed">{faction.tagline}</p>
                <div className="mt-2.5 flex items-center gap-3 text-[11px] font-telemetry tabular-nums text-slate-300">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-3.5 w-3.5 rounded-[2px] border border-white/15"
                      style={{ backgroundColor: faction.primaryColor }}
                    />
                    <span>Coque</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-3.5 w-3.5 rounded-[2px] border border-white/15"
                      style={{ backgroundColor: faction.armorColor }}
                    />
                    <span>Blindage</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-3.5 w-3.5 rounded-[2px] border border-white/15"
                      style={{ backgroundColor: faction.accentColor }}
                    />
                    <span>Accent</span>
                  </div>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">
                  Finition {FINISH_LABELS[blueprint.finish] ?? 'Satiné'} · Usure{' '}
                  <span className="font-telemetry tabular-nums text-slate-300">
                    {Math.round((blueprint.textureWear / 15) * 100)} %
                  </span>
                </div>
              </div>

              {/* Column 2: Hull form & metrics */}
              <div className="sm:px-4">
                <p className="text-[11px] font-medium text-slate-400">Coque & gabarit</p>
                <p className="mt-1 text-xs font-medium text-slate-200">{faction.hullStyleLabel}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{classSpec.role}</p>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-telemetry text-[11px] tabular-nums text-slate-300">
                  <span>Longueur : ~{approxLengthM} m</span>
                  <span>Échelle : {blueprint.scale.toFixed(1)}×</span>
                  <span>
                    Grille : {blueprint.gridSize ?? 24}×{blueprint.gridSize ?? 24}
                  </span>
                  <span>
                    {classSpec.isCarrier
                      ? 'Hangars actifs'
                      : `Tourelles : ${metrics.turretCount}`}
                  </span>
                </div>
              </div>

              {/* Column 3: Combat style */}
              <div className="sm:pl-4">
                <p className="text-[11px] font-medium text-slate-400">Style de combat</p>
                <div className="mt-1 flex items-center gap-1.5 text-xs">
                  <span className="font-semibold text-slate-100">{combatProfile.doctrineLabel}</span>
                  <span className="text-slate-500" aria-hidden="true">·</span>
                  <span className="text-slate-300">{combatProfile.formation}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400 leading-relaxed">
                  {faction.combatStyle.summary}
                </p>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-telemetry text-[11px] tabular-nums text-slate-300">
                  <span>Coque : {combatProfile.hull}</span>
                  <span>Bouclier : {combatProfile.shield}</span>
                  <span>Vitesse : {combatProfile.maxSpeed} m/s</span>
                  <span>Portée : {combatProfile.preferredRangeM} m</span>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
