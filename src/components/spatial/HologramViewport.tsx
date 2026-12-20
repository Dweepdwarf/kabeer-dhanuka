import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Expand,
  Eye,
  EyeOff,
  Hand,
  Minimize2,
  Move,
  Pause,
  Play,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { SpatialManipulationState } from '../../types/vision';
import {
  buildHologramModel,
  HOLOGRAM_PRESETS,
  type BuiltHologram,
  type HologramPresetId,
} from '../../services/spatial/hologramModels';

export interface HologramControlState {
  preset: HologramPresetId;
  selectedPart: string | null;
  hiddenParts: string[];
  interactionMode: 'rotate' | 'move';
  exploded: boolean;
  zoom: number; // 0.5..2.2
  rotYOffset: number;
  rotXOffset: number;
  paused: boolean;
}

interface HologramViewportProps {
  control: HologramControlState;
  spatialManipulation: SpatialManipulationState | null;
  handControlsEnabled: boolean;
  onUpdateControl: (patch: Partial<HologramControlState>) => void;
  onWebglStatusChange?: (status: 'ready' | 'software' | 'unavailable', detail?: string) => void;
  onClose: () => void;
}

function detectSoftwareGl(renderer: THREE.WebGLRenderer): boolean {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const info = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
    return /swiftshader|llvmpipe|software/i.test(info);
  } catch {
    return false;
  }
}

export const HologramViewport: React.FC<HologramViewportProps> = ({
  control,
  spatialManipulation,
  handControlsEnabled,
  onUpdateControl,
  onWebglStatusChange,
  onClose,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockExpanded, setDockExpanded] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const controlRef = useRef(control);
  controlRef.current = control;
  const handRef = useRef(spatialManipulation);
  handRef.current = spatialManipulation;
  const handEnabledRef = useRef(handControlsEnabled);
  handEnabledRef.current = handControlsEnabled;
  const onUpdateRef = useRef(onUpdateControl);
  onUpdateRef.current = onUpdateControl;

  // Refs holding mutable scene handles so switching presets does not rebuild the WebGL context
  const modelRef = useRef<BuiltHologram | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const targetRotRef = useRef({ x: 0.18, y: 0.35 });
  const targetPosRef = useRef({ x: 0, y: 0 });
  const targetScaleRef = useRef(1.0);
  const targetExplodeRef = useRef(0);

  // Sync preset changes cleanly without recreating the WebGL renderer
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    if (modelRef.current) {
      scene.remove(modelRef.current.group);
      modelRef.current.dispose();
      modelRef.current = null;
    }
    const built = buildHologramModel(control.preset);
    built.highlightPart(control.selectedPart);
    built.setHiddenParts(control.hiddenParts);
    scene.add(built.group);
    modelRef.current = built;
  }, [control.preset]);

  // Sync highlighted & hidden parts
  useEffect(() => {
    modelRef.current?.highlightPart(control.selectedPart);
  }, [control.selectedPart]);

  useEffect(() => {
    modelRef.current?.setHiddenParts(control.hiddenParts);
  }, [control.hiddenParts]);

  // Sync external voice/button offsets
  useEffect(() => {
    targetScaleRef.current = control.zoom;
    targetExplodeRef.current = control.exploded ? 1 : 0;
  }, [control.zoom, control.exploded]);

  useEffect(() => {
    targetRotRef.current.y += control.rotYOffset;
    targetRotRef.current.x = THREE.MathUtils.clamp(
      targetRotRef.current.x + control.rotXOffset,
      -1.35,
      1.35,
    );
    if (control.rotYOffset !== 0 || control.rotXOffset !== 0) {
      onUpdateRef.current({ rotYOffset: 0, rotXOffset: 0 });
    }
  }, [control.rotYOffset, control.rotXOffset]);

  // Main isolated WebGL mount
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      onWebglStatusChange?.('unavailable', 'WebGL context creation failed');
      setWebglError('WebGL is unavailable on this device/browser. Switch to a WebGL-enabled browser to view 3D holograms.');
      return;
    }

    const isSoftwareGl = detectSoftwareGl(renderer);
    onWebglStatusChange?.(isSoftwareGl ? 'software' : 'ready', isSoftwareGl ? 'Software WebGL renderer' : 'Hardware WebGL active');
    const maxDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(maxDpr);
    renderer.setSize(container.clientWidth || 640, container.clientHeight || 420);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setClearColor(0x08080b, 1);

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x08080b);
    sceneRef.current = scene;

    // RoomEnvironment for realistic metallic/glassy specular accents
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(
      42,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      60,
    );
    camera.position.set(0, 0.45, 5.4);

    scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    const keyLight = new THREE.DirectionalLight(0xa78bfa, 1.4);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.1);
    rimLight.position.set(-4, -2, -3);
    scene.add(rimLight);

    // Subtle ground reference grid ring (no clutter)
    const floorRingGeo = new THREE.RingGeometry(1.75, 1.78, 64);
    floorRingGeo.rotateX(-Math.PI / 2);
    const floorRingMat = new THREE.MeshBasicMaterial({
      color: 0x7c3aed,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
    });
    const floorRing = new THREE.Mesh(floorRingGeo, floorRingMat);
    floorRing.position.y = -2.05;
    scene.add(floorRing);

    // Ambient holographic particles
    const particleCount = isSoftwareGl ? 90 : 180;
    const pPositions = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const r = 2.4 + Math.random() * 2.8;
      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.5) * Math.PI;
      pPositions[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
      pPositions[i * 3 + 1] = Math.sin(phi) * r * 0.7;
      pPositions[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x38bdf8,
      size: 0.035,
      transparent: true,
      opacity: 0.55,
      sizeAttenuation: true,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // Initial hologram preset
    const initial = buildHologramModel(controlRef.current.preset);
    initial.highlightPart(controlRef.current.selectedPart);
    initial.setHiddenParts(controlRef.current.hiddenParts);
    scene.add(initial.group);
    modelRef.current = initial;

    // Pointer orbit / zoom / raycast select
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let dragging = false;
    let movedDist = 0;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      movedDist = 0;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.hypot(dx, dy);
      targetRotRef.current.y += dx * 0.008;
      targetRotRef.current.x = THREE.MathUtils.clamp(
        targetRotRef.current.x + dy * 0.006,
        -1.35,
        1.35,
      );
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      dragging = false;
      if (movedDist < 6 && modelRef.current) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(modelRef.current.group.children, true);
        const hitPart = hits.find((h) => typeof h.object.userData?.partId === 'string')?.object.userData
          ?.partId as string | undefined;
        onUpdateRef.current({
          selectedPart: hitPart === controlRef.current.selectedPart ? null : hitPart ?? null,
        });
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const nextZoom = THREE.MathUtils.clamp(
        targetScaleRef.current + (e.deltaY > 0 ? -0.1 : 0.1),
        0.5,
        2.2,
      );
      targetScaleRef.current = nextZoom;
      onUpdateRef.current({ zoom: Number(nextZoom.toFixed(2)) });
    };

    const dom = renderer.domElement;
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let alive = true;
    let currentRotX = 0.18;
    let currentRotY = 0.35;
    let currentPosX = 0;
    let currentPosY = 0;
    let currentScale = 1.0;
    let currentExplode = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const animate = () => {
      if (!alive) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const ctrl = controlRef.current;
      const hand = handEnabledRef.current ? handRef.current : null;

      // Apply live hand manipulation when enabled
      if (hand) {
        if (hand.isPinching && hand.handCount === 1) {
          if (ctrl.interactionMode === 'move') {
            targetPosRef.current.x = THREE.MathUtils.clamp(
              targetPosRef.current.x + hand.dragDeltaX * 4.5,
              -2.5,
              2.5,
            );
            targetPosRef.current.y = THREE.MathUtils.clamp(
              targetPosRef.current.y - hand.dragDeltaY * 3.8,
              -1.8,
              1.8,
            );
          } else {
            targetRotRef.current.y += hand.dragDeltaX * 6.5;
            targetRotRef.current.x = THREE.MathUtils.clamp(
              targetRotRef.current.x + hand.dragDeltaY * 5.0,
              -1.35,
              1.35,
            );
          }
        }
        if (hand.handCount === 2 && Math.abs(hand.twoHandScaleDelta - 1) > 0.015) {
          targetScaleRef.current = THREE.MathUtils.clamp(
            targetScaleRef.current * hand.twoHandScaleDelta,
            0.5,
            2.2,
          );
        }
        if (hand.handCount === 2 && Math.abs(hand.twoHandRotationDeltaDeg) > 1.8) {
          targetRotRef.current.y += THREE.MathUtils.degToRad(hand.twoHandRotationDeltaDeg) * 0.7;
        }
        if (hand.handCount === 1 && Math.abs(hand.rotationDeltaDeg) > 4 && (hand.isOpenPalm || hand.isPinching)) {
          targetRotRef.current.y += THREE.MathUtils.degToRad(hand.rotationDeltaDeg) * 0.45;
        }
      }

      const autoOrbitPaused = ctrl.paused || dragging || Boolean(hand?.isOpenPalm);
      if (!autoOrbitPaused) {
        elapsed += dt;
        targetRotRef.current.y += dt * 0.22;
      }

      currentRotX = THREE.MathUtils.damp(currentRotX, targetRotRef.current.x, 7, dt);
      currentRotY = THREE.MathUtils.damp(currentRotY, targetRotRef.current.y, 7, dt);
      currentPosX = THREE.MathUtils.damp(currentPosX, targetPosRef.current.x, 7, dt);
      currentPosY = THREE.MathUtils.damp(currentPosY, targetPosRef.current.y, 7, dt);
      currentScale = THREE.MathUtils.damp(currentScale, targetScaleRef.current, 7, dt);
      currentExplode = THREE.MathUtils.damp(currentExplode, targetExplodeRef.current, 6, dt);

      if (modelRef.current) {
        modelRef.current.group.position.set(currentPosX, currentPosY, 0);
        modelRef.current.group.rotation.x = currentRotX;
        modelRef.current.group.rotation.y = currentRotY;
        modelRef.current.group.scale.setScalar(currentScale);
        modelRef.current.update(elapsed, dt, currentExplode);
      }
      particles.rotation.y = elapsed * 0.03;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        window.setTimeout(() => {
          if (alive) rafId = requestAnimationFrame(animate);
        }, 32);
      } else {
        rafId = requestAnimationFrame(animate);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      if (modelRef.current) {
        modelRef.current.dispose();
        modelRef.current = null;
      }
      floorRingGeo.dispose();
      floorRingMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      envTex.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (dom.parentNode === container) container.removeChild(dom);
      sceneRef.current = null;
    };
  }, []);

  const presetMeta = HOLOGRAM_PRESETS.find((p) => p.id === control.preset) ?? HOLOGRAM_PRESETS[0];
  const selectedPartMeta = presetMeta.parts.find((p) => p.id === control.selectedPart) ?? null;

  return (
    <div className="fixed inset-4 z-40 flex flex-col rounded-2xl border border-white/[0.12] bg-[#08080B] overflow-hidden shadow-2xl">
      {/* Compact Top Bar (solid obsidian, no blur over WebGL) */}
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#0C0C12] px-4 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[13px] font-medium text-[#F2F2F5] truncate">{presetMeta.label}</h2>
            <span className="text-[11px] text-[#8B8B96]">{presetMeta.category} · On-screen 3D visualization</span>
          </div>
          {selectedPartMeta ? (
            <p className="text-[11px] text-[#C4B5FD] truncate">
              {selectedPartMeta.label}: {selectedPartMeta.description}
            </p>
          ) : (
            <p className="text-[11px] text-[#6E6E7A] truncate">{presetMeta.subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {handControlsEnabled && spatialManipulation && (
            <span className="hidden sm:inline-block rounded-md border border-[#7C3AED]/40 bg-[#141422] px-2 py-1 text-[10px] text-[#C4B5FD]">
              {spatialManipulation.isPinching
                ? 'Hand pinch active'
                : spatialManipulation.isOpenPalm
                  ? 'Palm pause'
                  : `${spatialManipulation.handCount} hand${spatialManipulation.handCount === 1 ? '' : 's'} tracked`}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close hologram"
            className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Unobstructed 3D Canvas Area */}
      <div className="relative flex-1 min-h-0 bg-[#08080B]">
        {webglError ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-amber-200">
            {webglError}
          </div>
        ) : (
          <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
        )}
      </div>

      {/* Collapsible Bottom Control Dock */}
      <div className="border-t border-white/[0.08] bg-[#0C0C12] px-4 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdateControl({
                  interactionMode: control.interactionMode === 'rotate' ? 'move' : 'rotate',
                })
              }
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] ${
                control.interactionMode === 'move'
                  ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-100'
                  : 'border-white/[0.08] bg-[#14141B] text-[#E4E4EA] hover:border-white/[0.2]'
              }`}
              title="Toggle hand pinch mode between Rotate and Grab/Move"
            >
              {control.interactionMode === 'move' ? <Move className="h-3 w-3" /> : <Hand className="h-3 w-3" />}
              {control.interactionMode === 'move' ? 'Move' : 'Rotate'}
            </button>
            <button
              type="button"
              onClick={() => onUpdateControl({ paused: !control.paused })}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#E4E4EA] hover:border-white/[0.2]"
            >
              {control.paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {control.paused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => onUpdateControl({ exploded: !control.exploded })}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] ${
                control.exploded
                  ? 'border-[#7C3AED]/60 bg-[#7C3AED]/20 text-[#E9D5FF]'
                  : 'border-white/[0.08] bg-[#14141B] text-[#E4E4EA] hover:border-white/[0.2]'
              }`}
            >
              {control.exploded ? <Minimize2 className="h-3 w-3" /> : <Expand className="h-3 w-3" />}
              {control.exploded ? 'Reassemble' : 'Explode'}
            </button>
            {control.selectedPart && (
              <button
                type="button"
                onClick={() => {
                  const p = control.selectedPart!;
                  const isHidden = control.hiddenParts.includes(p);
                  onUpdateControl({
                    hiddenParts: isHidden
                      ? control.hiddenParts.filter((id) => id !== p)
                      : [...control.hiddenParts, p],
                  });
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] text-amber-100 hover:bg-amber-500/25"
              >
                {control.hiddenParts.includes(control.selectedPart) ? (
                  <>
                    <Eye className="h-3 w-3" />
                    Show part
                  </>
                ) : (
                  <>
                    <EyeOff className="h-3 w-3" />
                    Hide part
                  </>
                )}
              </button>
            )}
            {control.hiddenParts.length > 0 && (
              <button
                type="button"
                onClick={() => onUpdateControl({ hiddenParts: [] })}
                className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#E4E4EA] hover:border-white/[0.2]"
              >
                <Eye className="h-3 w-3" />
                Show all ({control.hiddenParts.length} hidden)
              </button>
            )}
            <button
              type="button"
              onClick={() => onUpdateControl({ zoom: Number(Math.min(2.2, control.zoom + 0.18).toFixed(2)) })}
              aria-label="Zoom in"
              className="rounded-lg border border-white/[0.08] bg-[#14141B] p-1 text-[#E4E4EA] hover:border-white/[0.2]"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onUpdateControl({ zoom: Number(Math.max(0.5, control.zoom - 0.18).toFixed(2)) })}
              aria-label="Zoom out"
              className="rounded-lg border border-white/[0.08] bg-[#14141B] p-1 text-[#E4E4EA] hover:border-white/[0.2]"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                targetRotRef.current = { x: 0.18, y: 0.35 };
                targetPosRef.current = { x: 0, y: 0 };
                onUpdateControl({
                  zoom: 1,
                  exploded: false,
                  selectedPart: null,
                  hiddenParts: [],
                  paused: false,
                });
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#E4E4EA] hover:border-white/[0.2]"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <button
            type="button"
            onClick={() => setDockExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-[#A1A1AA] hover:text-[#F2F2F5]"
          >
            Models &amp; parts
            {dockExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>

        {dockExpanded && (
          <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
            <div className="flex flex-wrap gap-1.5">
              {HOLOGRAM_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    onUpdateControl({ preset: p.id, selectedPart: null, hiddenParts: [], exploded: false })
                  }
                  className={`rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                    control.preset === p.id
                      ? 'border-[#7C3AED] bg-[#7C3AED]/20 text-[#F2F2F5]'
                      : 'border-white/[0.08] bg-[#14141B] text-[#A1A1AA] hover:text-[#F2F2F5]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wider text-[#6E6E7A] mr-1">Parts:</span>
              {presetMeta.parts.map((part) => {
                const isSelected = control.selectedPart === part.id;
                const isHidden = control.hiddenParts.includes(part.id);
                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() =>
                      onUpdateControl({
                        selectedPart: isSelected ? null : part.id,
                      })
                    }
                    className={`rounded-md border px-2 py-0.5 text-[11px] ${
                      isHidden
                        ? 'border-white/[0.06] text-[#5C5C66] line-through'
                        : isSelected
                          ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                          : 'border-white/[0.06] text-[#A1A1AA] hover:text-[#F2F2F5]'
                    }`}
                  >
                    {part.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
