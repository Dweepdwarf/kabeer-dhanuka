import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Activity,
  Box,
  Camera,
  ChevronDown,
  ChevronUp,
  Grid,
  Hand,
  Layers,
  Maximize2,
  Minimize2,
  Move,
  Orbit,
  Power,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  buildHologramModel,
  HOLOGRAM_PRESETS,
  type BuiltHologram,
  type HologramPresetId,
} from '../../services/spatial/hologramModels';
import { loadGltfAsset, type LoadedGltfAsset } from '../../services/spatial/gltfLoader';
import {
  spatialStore,
  type HologramPanelKind,
  type SpatialLightingPreset,
  type SpatialMaterialMode,
  type SpatialState,
} from '../../services/spatial/spatialStore';
import { detectSpatialCapabilities } from '../../services/spatial/arCapabilities';
import type { SpatialManipulationState, VisionFrameSnapshot } from '../../types/vision';
import { HologramPanelCard } from './HologramPanelCard';

interface HologramViewportProps {
  spatial: SpatialState;
  spatialManipulation?: SpatialManipulationState | null;
  visionSnapshot?: VisionFrameSnapshot | null;
  cameraActive?: boolean;
  onToggleCamera?: () => void;
  onOpenAr?: () => void;
  onEmergencyShutdown?: () => void;
  onClose?: () => void;
  embedded?: boolean;
}

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const PANEL_TOGGLES: Array<{ kind: HologramPanelKind; label: string }> = [
  { kind: 'system_metrics', label: 'System' },
  { kind: 'weather_time', label: 'Clock & Weather' },
  { kind: 'model_inspector', label: 'Inspector' },
  { kind: 'calendar_schedule', label: 'Schedule' },
  { kind: 'chart_3d', label: 'Metrics Graph' },
  { kind: 'spatial_map', label: 'Spatial Map' },
  { kind: 'camera_analysis', label: 'Vision Feed' },
  { kind: 'ai_concept', label: 'AI Concept' },
];

export const HologramViewport: React.FC<HologramViewportProps> = ({
  spatial,
  spatialManipulation,
  visionSnapshot = null,
  cameraActive = false,
  onToggleCamera,
  onOpenAr,
  onEmergencyShutdown,
  onClose,
  embedded = false,
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);
  const handCanvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [viewportSize, setViewportSize] = useState({ width: 1280, height: 720 });
  const [dockOpen, setDockOpen] = useState(true);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [panelsMenuOpen, setPanelsMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dragFileHover, setDragFileHover] = useState(false);
  const [gltfError, setGltfError] = useState<string | null>(null);
  const [gltfLoadingPct, setGltfLoadingPct] = useState<number | null>(null);
  const [gltfPartLabels, setGltfPartLabels] = useState<
    Array<{ id: string; label: string; description: string }>
  >([]);
  const [animationNames, setAnimationNames] = useState<string[]>([]);
  const [activeAnimation, setActiveAnimation] = useState<string | null>(null);
  const [fpsHistory, setFpsHistory] = useState<number[]>([0]);

  const modelRef = useRef<BuiltHologram | LoadedGltfAsset | null>(null);
  const gltfRef = useRef<LoadedGltfAsset | null>(null);
  const stateRef = useRef(spatial);
  stateRef.current = spatial;

  const manipRef = useRef<SpatialManipulationState | null | undefined>(spatialManipulation);
  manipRef.current = spatialManipulation;

  const viewStateRef = useRef({
    rotX: 0.14,
    rotY: 0,
    targetRotX: 0.14,
    targetRotY: 0,
    posX: 0,
    posY: 0,
    posZ: 0,
    zoom: 1,
    explode: 0,
  });

  const lastSwipeTsRef = useRef(0);

  // Sync store transforms & keyboard/voice resets into damped targets
  useEffect(() => {
    const v = viewStateRef.current;
    v.targetRotX = 0.14 + spatial.object.rotXOffset;
    v.targetRotY = spatial.object.rotYOffset;
    v.posX = spatial.object.posX;
    v.posY = spatial.object.posY;
    v.posZ = spatial.object.posZ;
  }, [
    spatial.object.rotXOffset,
    spatial.object.rotYOffset,
    spatial.object.posX,
    spatial.object.posY,
    spatial.object.posZ,
  ]);

  // Apply real MediaPipe hand manipulation signals
  useEffect(() => {
    const m = spatialManipulation;
    if (!m || m.handCount === 0 || !spatial.settings.handControlsEnabled || m.locked) return;
    const sens = spatial.settings.objectSensitivity * spatial.settings.handSensitivity;
    const v = viewStateRef.current;

    if (m.swipeDirection && m.timestampMs !== lastSwipeTsRef.current) {
      lastSwipeTsRef.current = m.timestampMs;
      spatialStore.cyclePanelFocus(m.swipeDirection === 'right' ? 'next' : 'prev');
    }

    if (m.handCount >= 2 && Math.abs(m.twoHandScaleDelta) > 0.004) {
      const nextZoom = Math.min(2.6, Math.max(0.45, spatial.object.zoom + m.twoHandScaleDelta * 0.8));
      spatialStore.updateObject({ zoom: nextZoom });
    }
    if (m.handCount >= 2 && Math.abs(m.twoHandRotationDeltaDeg) > 0.4) {
      v.targetRotY += (m.twoHandRotationDeltaDeg * Math.PI) / 180;
    }

    if (m.isPinching && (Math.abs(m.dragDeltaX) > 0.001 || Math.abs(m.dragDeltaY) > 0.001)) {
      if (spatial.object.interactionMode === 'move') {
        spatialStore.updateObject({
          posX: spatial.object.posX + m.dragDeltaX * 4.5 * sens,
          posY: spatial.object.posY - m.dragDeltaY * 3.5 * sens,
        });
      } else {
        v.targetRotY += m.dragDeltaX * 5.2 * sens;
        v.targetRotX = Math.max(-1.25, Math.min(1.25, v.targetRotX + m.dragDeltaY * 3.8 * sens));
      }
    } else if (Math.abs(m.rotationDeltaDeg) > 0.6) {
      v.targetRotY += ((m.rotationDeltaDeg * Math.PI) / 180) * 0.7 * sens;
    }
  }, [
    spatialManipulation,
    spatial.settings.handControlsEnabled,
    spatial.settings.handSensitivity,
    spatial.settings.objectSensitivity,
    spatial.object.interactionMode,
    spatial.object.zoom,
    spatial.object.posX,
    spatial.object.posY,
  ]);

  // Track container dimensions for floating panel layout
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) {
        setViewportSize({ width: r.width, height: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fullscreen listener
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const s = stateRef.current;
      const key = e.key.toLowerCase();
      if (key === 'escape') {
        if (libraryOpen) setLibraryOpen(false);
        else if (panelsMenuOpen) setPanelsMenuOpen(false);
        else onClose?.();
      } else if (key === 'r') {
        spatialStore.resetObject();
      } else if (key === 'x') {
        spatialStore.updateObject({ exploded: !s.object.exploded });
      } else if (key === 'g') {
        spatialStore.updateSettings({ gridVisible: !s.settings.gridVisible });
      } else if (key === 'h') {
        setDockOpen((v) => !v);
      } else if (key === 'f') {
        void toggleFullscreen();
      } else if (key === 'm') {
        const order: SpatialMaterialMode[] = ['hologram', 'wireframe', 'pbr', 'xray'];
        const next = order[(order.indexOf(s.settings.materialMode) + 1) % order.length];
        spatialStore.updateSettings({ materialMode: next });
      } else if (key === '+' || key === '=') {
        spatialStore.updateObject({ zoom: s.object.zoom + 0.14 });
      } else if (key === '-' || key === '_') {
        spatialStore.updateObject({ zoom: s.object.zoom - 0.14 });
      } else if (key === 'a' || key === 'arrowleft') {
        spatialStore.updateObject({ posX: s.object.posX - 0.25 });
      } else if (key === 'd' || key === 'arrowright') {
        spatialStore.updateObject({ posX: s.object.posX + 0.25 });
      } else if (key === 'w' || key === 'arrowup') {
        spatialStore.updateObject({ posY: s.object.posY + 0.2 });
      } else if (key === 's' || key === 'arrowdown') {
        spatialStore.updateObject({ posY: s.object.posY - 0.2 });
      } else if (key === 'q') {
        spatialStore.updateObject({ rotYOffset: s.object.rotYOffset - 0.35 });
      } else if (key === 'e') {
        spatialStore.updateObject({ rotYOffset: s.object.rotYOffset + 0.35 });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [libraryOpen, panelsMenuOpen, onClose]);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (rootRef.current?.requestFullscreen) {
        await rootRef.current.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside sandboxed iframes
    }
  };

  // Draw real MediaPipe hand landmark skeleton overlay (never synthetic)
  useEffect(() => {
    const canvas = handCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = viewportSize.width;
    const h = viewportSize.height;
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);

    if (!spatial.settings.showGestureOverlay || !spatial.settings.handControlsEnabled) return;
    const hands = visionSnapshot?.hands ?? [];
    if (hands.length === 0) return;

    for (const hand of hands) {
      const lms = hand.landmarks;
      if (!lms || lms.length < 21) continue;

      ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(lms[a].x * w, lms[a].y * h);
        ctx.lineTo(lms[b].x * w, lms[b].y * h);
      }
      ctx.stroke();

      for (let i = 0; i < lms.length; i++) {
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#f8fafc' : '#ef4444';
        ctx.beginPath();
        ctx.arc(lms[i].x * w, lms[i].y * h, isTip ? 3.8 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [visionSnapshot, viewportSize, spatial.settings.showGestureOverlay, spatial.settings.handControlsEnabled]);

  // Main Three.js scene lifecycle
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let rendererLabel = 'WebGL GPU';
    let isSoftwareGl = false;
    void detectSpatialCapabilities().then((c) => {
      rendererLabel = c.gpuRenderer;
      isSoftwareGl = c.isSoftwareGl;
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050507);
    scene.fog = new THREE.FogExp2(0x050507, 0.085);

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 240);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.65, 6.2);
    camera.lookAt(0, 0, 0);

    const quality = stateRef.current.settings.quality;
    const renderer = new THREE.WebGLRenderer({
      antialias: quality !== 'eco',
      powerPreference: 'high-performance',
      alpha: false,
    });
    const probeGl = renderer.getContext();
    const debugExt = probeGl.getExtension('WEBGL_debug_renderer_info');
    if (debugExt) {
      const rName = String(probeGl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || '');
      if (rName) {
        rendererLabel = rName;
        isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rName);
      }
    }
    const maxDpr = isSoftwareGl
      ? 1
      : quality === 'ultra'
        ? 2
        : quality === 'high'
          ? 1.75
          : quality === 'balanced'
            ? 1.5
            : 1;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    host.appendChild(renderer.domElement);

    // Subtle PBR environment for metallic/glass GLTF & PBR mode
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envRt = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRt.texture;
    scene.environmentIntensity = 0.42;

    // Lighting rig (updated dynamically by lightingPreset)
    const ambient = new THREE.AmbientLight(0xf8fafc, 0.45);
    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.45);
    keyLight.position.set(4.2, 5.2, 5.0);
    const rimLight = new THREE.PointLight(0xef4444, 18, 22, 1.6);
    rimLight.position.set(-4.2, 2.4, -2.5);
    const fillLight = new THREE.PointLight(0x991b1b, 10, 18, 1.6);
    fillLight.position.set(3.6, -1.6, 3.0);
    scene.add(ambient, keyLight, rimLight, fillLight);

    // Holographic floor emitter grid + concentric rings
    const floorGroup = new THREE.Group();
    floorGroup.position.y = -2.2;
    const grid = new THREE.GridHelper(18, 36, 0x991b1b, 0x1f1416);
    const gridMat = grid.material as THREE.Material | THREE.Material[];
    const setGridOpacity = (op: number) => {
      const list = Array.isArray(gridMat) ? gridMat : [gridMat];
      list.forEach((m) => {
        m.transparent = true;
        m.opacity = op;
      });
    };
    setGridOpacity(0.55);
    floorGroup.add(grid);

    const ringGeo1 = new THREE.RingGeometry(1.78, 1.82, 72);
    ringGeo1.rotateX(-Math.PI / 2);
    const ringMat1 = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
    });
    const ring1 = new THREE.Mesh(ringGeo1, ringMat1);
    ring1.position.y = 0.01;
    floorGroup.add(ring1);

    const ringGeo2 = new THREE.RingGeometry(2.65, 2.67, 72);
    ringGeo2.rotateX(-Math.PI / 2);
    const ringMat2 = new THREE.MeshBasicMaterial({
      color: 0xf8fafc,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
    });
    const ring2 = new THREE.Mesh(ringGeo2, ringMat2);
    ring2.position.y = 0.01;
    floorGroup.add(ring2);

    // Volumetric-looking additive light cone projecting upward from emitter
    const coneGeo = new THREE.ConeGeometry(2.15, 4.4, 40, 1, true);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0xdc2626,
      transparent: true,
      opacity: 0.065,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.rotation.x = Math.PI;
    cone.position.y = 2.2;
    floorGroup.add(cone);
    scene.add(floorGroup);

    // Atmospheric dust particles (scaled by density & software WebGL)
    const baseParticles = isSoftwareGl ? 140 : quality === 'ultra' ? 560 : quality === 'high' ? 420 : quality === 'eco' ? 160 : 280;
    const density = stateRef.current.settings.particleDensity;
    const pCount = Math.max(60, Math.round(baseParticles * density));
    const pGeo = new THREE.BufferGeometry();
    const pArr = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      const r = 2.2 + Math.random() * 5.8;
      const theta = Math.random() * Math.PI * 2;
      pArr[i * 3] = Math.cos(theta) * r;
      pArr[i * 3 + 1] = -2.0 + Math.random() * 4.8;
      pArr[i * 3 + 2] = Math.sin(theta) * r;
    }
    pGeo.setAttribute('position', new THREE.BufferAttribute(pArr, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0xf87171,
      size: 0.032,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    // Pivot container for active 3D object
    const modelPivot = new THREE.Group();
    scene.add(modelPivot);

    // Build initial procedural or GLTF model
    let activeKey = '';
    const loadCurrentModel = () => {
      const s = stateRef.current;
      const key = s.object.customModelUrl ? `gltf:${s.object.customModelUrl}` : `preset:${s.object.preset}`;
      if (key === activeKey) return;
      activeKey = key;

      if (modelRef.current) {
        modelPivot.remove(modelRef.current.group);
        modelRef.current.dispose();
        modelRef.current = null;
        gltfRef.current = null;
      }

      if (s.object.customModelUrl) {
        setGltfError(null);
        setGltfLoadingPct(0);
        setGltfPartLabels([]);
        setAnimationNames([]);
        setActiveAnimation(null);
        const targetUrl = s.object.customModelUrl;
        void loadGltfAsset(targetUrl, {
          fileName: s.object.customModelName || undefined,
          targetRadius: 2.6,
          onProgress: (pct) => setGltfLoadingPct(pct),
        })
          .then((asset) => {
            if (stateRef.current.object.customModelUrl !== targetUrl) {
              asset.dispose();
              return;
            }
            modelRef.current = asset;
            gltfRef.current = asset;
            modelPivot.add(asset.group);
            asset.applyStyle({
              materialMode: stateRef.current.settings.materialMode,
              crimsonIntensity: stateRef.current.settings.crimsonIntensity,
              brightness: stateRef.current.settings.hologramBrightness,
            });
            asset.setAnimationPlaying(stateRef.current.object.playAnimations);
            setGltfPartLabels(asset.partLabels);
            setAnimationNames(asset.animationNames);
            setActiveAnimation(asset.animationNames[0] ?? null);
            setGltfLoadingPct(null);
          })
          .catch((err) => {
            setGltfLoadingPct(null);
            setGltfError(err instanceof Error ? err.message : 'Could not load GLTF model');
          });
      } else {
        setGltfError(null);
        setGltfLoadingPct(null);
        setGltfPartLabels([]);
        setAnimationNames([]);
        setActiveAnimation(null);
        const built = buildHologramModel(s.object.preset);
        modelRef.current = built;
        modelPivot.add(built.group);
        built.applyStyle({
          materialMode: s.settings.materialMode,
          crimsonIntensity: s.settings.crimsonIntensity,
          brightness: s.settings.hologramBrightness,
        });
        built.highlightPart(s.object.selectedPart);
        built.setHiddenParts(s.object.hiddenParts);
      }
    };

    loadCurrentModel();

    // Pointer drag / wheel / click-to-select raycasting
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let dragging = false;
    let movedPx = 0;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      movedPx = 0;
      lastX = e.clientX;
      lastY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedPx += Math.hypot(dx, dy);
      lastX = e.clientX;
      lastY = e.clientY;

      const s = stateRef.current;
      const sens = s.settings.objectSensitivity;
      if (s.object.interactionMode === 'move') {
        spatialStore.updateObject({
          posX: s.object.posX + dx * 0.008 * sens,
          posY: s.object.posY - dy * 0.008 * sens,
        });
      } else {
        viewStateRef.current.targetRotY += dx * 0.0085 * sens;
        viewStateRef.current.targetRotX = Math.max(
          -1.25,
          Math.min(1.25, viewStateRef.current.targetRotX + dy * 0.007 * sens),
        );
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (movedPx < 5 && modelRef.current) {
        const rect = renderer.domElement.getBoundingClientRect();
        pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(modelPivot.children, true);
        const hitWithPart = hits.find((h) => h.object.userData?.partId);
        const nextPart = hitWithPart ? String(hitWithPart.object.userData.partId) : null;
        spatialStore.updateObject({
          selectedPart: stateRef.current.object.selectedPart === nextPart ? null : nextPart,
        });
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = stateRef.current;
      const nextZoom = s.object.zoom - e.deltaY * 0.0012 * s.settings.objectSensitivity;
      spatialStore.updateObject({ zoom: nextZoom });
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const resizeObserver = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width <= 0 || r.height <= 0) return;
      camera.aspect = r.width / r.height;
      camera.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    resizeObserver.observe(host);

    // Apply lighting presets cleanly
    const applyLighting = (preset: SpatialLightingPreset, crimsonGain: number, brightGain: number) => {
      if (preset === 'studio_white') {
        ambient.color.setHex(0xffffff);
        ambient.intensity = 0.72 * brightGain;
        keyLight.color.setHex(0xffffff);
        keyLight.intensity = 1.9 * brightGain;
        rimLight.color.setHex(0xef4444);
        rimLight.intensity = 10 * crimsonGain;
        fillLight.intensity = 8 * brightGain;
        coneMat.opacity = 0.04 * crimsonGain;
        scene.environmentIntensity = 0.75;
      } else if (preset === 'obsidian_stealth') {
        ambient.color.setHex(0x94a3b8);
        ambient.intensity = 0.25 * brightGain;
        keyLight.color.setHex(0xf8fafc);
        keyLight.intensity = 0.85 * brightGain;
        rimLight.color.setHex(0xdc2626);
        rimLight.intensity = 16 * crimsonGain;
        fillLight.intensity = 4;
        coneMat.opacity = 0.05 * crimsonGain;
        scene.environmentIntensity = 0.22;
      } else if (preset === 'clinical_xray') {
        ambient.color.setHex(0xfecaca);
        ambient.intensity = 0.65 * brightGain;
        keyLight.color.setHex(0xffffff);
        keyLight.intensity = 1.2 * brightGain;
        rimLight.color.setHex(0xf87171);
        rimLight.intensity = 14 * crimsonGain;
        fillLight.intensity = 12 * crimsonGain;
        coneMat.opacity = 0.085 * crimsonGain;
        scene.environmentIntensity = 0.3;
      } else {
        // crimson_core
        ambient.color.setHex(0xf8fafc);
        ambient.intensity = 0.42 * brightGain;
        keyLight.color.setHex(0xf8fafc);
        keyLight.intensity = 1.45 * brightGain;
        rimLight.color.setHex(0xef4444);
        rimLight.intensity = 20 * crimsonGain;
        fillLight.intensity = 11 * crimsonGain;
        coneMat.opacity = 0.072 * crimsonGain;
        scene.environmentIntensity = 0.42;
      }
    };

    let rafId = 0;
    let alive = true;
    let lastTime = performance.now();
    let elapsed = 0;
    let frameCount = 0;
    let perfTimer = 0;
    let lastStyleSig = '';
    let lastPartSig = '';
    let lastHiddenSig = '';
    let softwareTimeoutId: number | null = null;

    const animate = (now: number) => {
      if (!alive) return;
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const s = stateRef.current;

      elapsed += rawDt * (s.object.paused ? 0 : s.settings.animationSpeed);
      loadCurrentModel();

      floorGroup.visible = s.settings.gridVisible;
      applyLighting(
        s.settings.lightingPreset,
        s.settings.crimsonIntensity,
        s.settings.hologramBrightness,
      );

      // Update model material style & selection only when changed
      const activeModel = modelRef.current;
      if (activeModel) {
        const styleSig = `${s.settings.materialMode}:${s.settings.crimsonIntensity.toFixed(2)}:${s.settings.hologramBrightness.toFixed(2)}`;
        if (styleSig !== lastStyleSig) {
          lastStyleSig = styleSig;
          activeModel.applyStyle({
            materialMode: s.settings.materialMode,
            crimsonIntensity: s.settings.crimsonIntensity,
            brightness: s.settings.hologramBrightness,
          });
        }
        const partSig = s.object.selectedPart ?? '';
        if (partSig !== lastPartSig) {
          lastPartSig = partSig;
          activeModel.highlightPart(s.object.selectedPart);
        }
        const hiddenSig = s.object.hiddenParts.join(',');
        if (hiddenSig !== lastHiddenSig) {
          lastHiddenSig = hiddenSig;
          activeModel.setHiddenParts(s.object.hiddenParts);
        }
        if (gltfRef.current) {
          gltfRef.current.setAnimationPlaying(s.object.playAnimations && !s.object.paused);
        }
      }

      // Smooth exponential damping for transforms
      const v = viewStateRef.current;
      const lambda = 7.5;
      if (!dragging && !s.object.paused && !manipRef.current?.isPinching) {
        v.targetRotY += rawDt * 0.22 * s.settings.animationSpeed;
      }
      v.rotX = THREE.MathUtils.damp(v.rotX, v.targetRotX, lambda, rawDt);
      v.rotY = THREE.MathUtils.damp(v.rotY, v.targetRotY, lambda, rawDt);
      v.zoom = THREE.MathUtils.damp(v.zoom, s.object.zoom, lambda, rawDt);
      v.explode = THREE.MathUtils.damp(v.explode, s.object.exploded ? 1.0 : 0.0, 6.0, rawDt);

      modelPivot.rotation.set(v.rotX, v.rotY, 0);
      modelPivot.position.x = THREE.MathUtils.damp(modelPivot.position.x, v.posX, lambda, rawDt);
      modelPivot.position.y = THREE.MathUtils.damp(
        modelPivot.position.y,
        v.posY + Math.sin(elapsed * 1.1) * 0.055,
        lambda,
        rawDt,
      );
      modelPivot.position.z = THREE.MathUtils.damp(modelPivot.position.z, v.posZ, lambda, rawDt);
      modelPivot.scale.setScalar(v.zoom);

      if (activeModel) {
        activeModel.update(elapsed, rawDt, v.explode);
      }

      particles.rotation.y = elapsed * 0.055;
      ring1.rotation.z = -elapsed * 0.14;
      ring2.rotation.z = elapsed * 0.09;

      renderer.render(scene, camera);

      // Update live performance readout every 600ms
      frameCount += 1;
      perfTimer += rawDt;
      if (perfTimer >= 0.6) {
        const fps = Math.round(frameCount / perfTimer);
        const frameMs = (perfTimer / Math.max(1, frameCount)) * 1000;
        frameCount = 0;
        perfTimer = 0;
        spatialStore.updatePerf({
          fps,
          frameMs,
          geometries: renderer.info.memory.geometries,
          textures: renderer.info.memory.textures,
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          rendererLabel,
          isSoftwareGl,
        });
        setFpsHistory((prev) => [...prev.slice(-23), fps]);
      }

      if (isSoftwareGl) {
        softwareTimeoutId = window.setTimeout(() => {
          rafId = requestAnimationFrame(animate);
        }, 42);
      } else {
        rafId = requestAnimationFrame(animate);
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      if (softwareTimeoutId !== null) window.clearTimeout(softwareTimeoutId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      if (modelRef.current) {
        modelRef.current.dispose();
        modelRef.current = null;
        gltfRef.current = null;
      }
      grid.geometry.dispose();
      const gm = Array.isArray(gridMat) ? gridMat : [gridMat];
      gm.forEach((m) => m.dispose());
      ringGeo1.dispose();
      ringMat1.dispose();
      ringGeo2.dispose();
      ringMat2.dispose();
      coneGeo.dispose();
      coneMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      envRt.dispose();
      pmrem.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [spatial.settings.quality, spatial.settings.particleDensity]);

  const handleFileUpload = (file: File | undefined | null) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.glb') && !lower.endsWith('.gltf')) {
      setGltfError('Only .glb and .gltf 3D files are supported.');
      return;
    }
    const url = URL.createObjectURL(file);
    spatialStore.loadCustomGltf(file.name, url);
    setLibraryOpen(false);
  };

  const presetInfo = HOLOGRAM_PRESETS.find((p) => p.id === spatial.object.preset);

  return (
    <div
      ref={rootRef}
      onDragOver={(e) => {
        e.preventDefault();
        setDragFileHover(true);
      }}
      onDragLeave={() => setDragFileHover(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragFileHover(false);
        handleFileUpload(e.dataTransfer.files?.[0]);
      }}
      className={embedded ? 'relative h-full w-full overflow-hidden bg-[#050507] text-zinc-100 select-none' : 'fixed inset-0 z-40 overflow-hidden bg-[#050507] text-zinc-100 select-none'}
    >
      {/* WebGL Canvas Layer */}
      <div ref={canvasHostRef} className="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing" />

      {/* Real MediaPipe Hand Skeleton Overlay */}
      <canvas ref={handCanvasRef} className="pointer-events-none absolute inset-0 h-full w-full z-10" />

      {/* Minimal Top Bar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between px-4 py-2.5">
        <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-red-500/25 bg-[#08080c]/92 px-3 py-1.5">
          <Orbit className="h-4 w-4 text-red-500" />
          <div className="flex flex-col leading-tight">
            <span className="text-[11px] font-semibold tracking-[0.18em] text-zinc-100 uppercase">
              Hologram Mode
            </span>
            <span className="text-[10px] text-zinc-400">
              {spatial.object.customModelName || presetInfo?.label || spatial.object.preset}
              {' · '}Desktop Spatial Simulation
            </span>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {spatialManipulation && spatialManipulation.handCount > 0 && (
            <div className="flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-[#0c0708]/92 px-2.5 py-1 text-[10px] font-mono text-red-200">
              <Hand className="h-3.5 w-3.5 text-red-400" />
              <span>{spatialManipulation.activeGesture}</span>
              <span className="text-zinc-500">
                {spatialManipulation.activeHandedness} · {Math.round(spatialManipulation.confidence * 100)}%
              </span>
            </div>
          )}

          {onOpenAr && (
            <button
              type="button"
              onClick={onOpenAr}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-[#0d0708]/92 px-2.5 py-1.5 text-[11px] text-red-200 transition-colors hover:bg-red-950/60"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>AR Mode</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="rounded-lg border border-zinc-800 bg-[#08080c]/92 p-1.5 text-zinc-300 transition-colors hover:border-red-500/40 hover:text-white"
            title="Toggle fullscreen (F)"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>

          {onEmergencyShutdown && (
            <button
              type="button"
              onClick={onEmergencyShutdown}
              className="flex items-center gap-1 rounded-lg border border-red-600/50 bg-red-950/60 px-2.5 py-1.5 text-[11px] text-red-200 transition-colors hover:bg-red-900/70"
              title="Emergency camera & spatial shutdown"
            >
              <Power className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Stop All</span>
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-zinc-800 bg-[#08080c]/92 p-1.5 text-zinc-300 transition-colors hover:border-red-500/40 hover:text-white"
              title="Exit Hologram Mode (Esc)"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Compact Performance Monitor */}
      {spatial.settings.showPerfMonitor && (
        <div className="pointer-events-none absolute right-4 top-14 z-30 w-52 rounded-lg border border-red-500/25 bg-[#08080c]/92 px-2.5 py-2 font-mono text-[10px] text-zinc-300">
          <div className="mb-1 flex items-center gap-1.5 text-red-400">
            <Activity className="h-3 w-3" />
            <span>PERFORMANCE</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-500">FPS / ms</span>
            <span>{spatial.perf.fps} / {spatial.perf.frameMs.toFixed(1)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-500">Draw / Tris</span>
            <span>{spatial.perf.drawCalls} / {spatial.perf.triangles.toLocaleString()}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-500">Geo / Tex</span>
            <span>{spatial.perf.geometries} / {spatial.perf.textures}</span>
          </div>
          <div className="mt-1 truncate border-t border-zinc-800 pt-1 text-[9px] text-zinc-500">
            {spatial.perf.rendererLabel}
          </div>
        </div>
      )}

      {/* Action notice toast */}
      {spatial.lastActionNotice && (
        <div className="pointer-events-none absolute left-1/2 top-14 z-30 -translate-x-1/2 rounded-lg border border-red-500/35 bg-[#0c0708]/95 px-3 py-1 text-[11px] text-red-100">
          {spatial.lastActionNotice}
        </div>
      )}

      {/* GLTF loading / error banners */}
      {gltfLoadingPct !== null && (
        <div className="pointer-events-none absolute left-1/2 top-24 z-30 -translate-x-1/2 rounded-lg border border-red-500/35 bg-[#08080c]/95 px-3 py-1.5 text-[11px] text-zinc-200">
          Loading 3D asset… {gltfLoadingPct}%
        </div>
      )}
      {gltfError && (
        <div className="pointer-events-auto absolute left-1/2 top-24 z-30 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-red-500/50 bg-red-950/90 px-3 py-1.5 text-[11px] text-red-100">
          <ShieldAlert className="h-3.5 w-3.5" />
          <span>{gltfError}</span>
          <button type="button" onClick={() => setGltfError(null)} className="ml-1 text-red-300 hover:text-white">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Floating 3D Workspace Panels */}
      <div className="pointer-events-none absolute inset-0 z-20">
        {spatial.panels
          .filter((p) => p.visible)
          .map((panel) => (
            <HologramPanelCard
              key={panel.id}
              panel={panel}
              spatial={spatial}
              viewportSize={viewportSize}
              visionSnapshot={visionSnapshot}
              cameraActive={cameraActive}
              onToggleCamera={onToggleCamera}
              fpsHistory={fpsHistory}
              gltfPartLabels={gltfPartLabels}
              animationNames={animationNames}
              activeAnimation={activeAnimation}
              onSelectAnimation={(name) => {
                setActiveAnimation(name);
                gltfRef.current?.setActiveAnimation(name);
              }}
            />
          ))}
      </div>

      {/* Drag-and-drop overlay */}
      {dragFileHover && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center border-2 border-dashed border-red-500 bg-black/70">
          <div className="flex flex-col items-center gap-2 text-red-200">
            <Upload className="h-8 w-8" />
            <span className="text-sm font-medium">Drop .GLB or .GLTF 3D model to load</span>
          </div>
        </div>
      )}

      {/* Model Library Drawer */}
      {libraryOpen && (
        <div className="pointer-events-auto absolute bottom-16 left-1/2 z-40 w-[min(760px,92vw)] -translate-x-1/2 rounded-xl border border-red-500/35 bg-[#08080c]/95 p-3 shadow-2xl">
          <div className="mb-2 flex items-center justify-between border-b border-red-500/18 pb-2">
            <span className="text-xs font-semibold tracking-wider text-zinc-100 uppercase">
              3D Model Library ({HOLOGRAM_PRESETS.length} Procedural + GLB/GLTF)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-1 rounded border border-red-500/40 bg-red-950/40 px-2.5 py-1 text-[10px] text-red-200 hover:bg-red-900/50"
              >
                <Upload className="h-3 w-3" />
                <span>Import GLB/GLTF</span>
              </button>
              <button
                type="button"
                onClick={() => setLibraryOpen(false)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="grid max-h-56 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
            {HOLOGRAM_PRESETS.map((p) => {
              const active = !spatial.object.customModelUrl && spatial.object.preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    spatialStore.clearCustomGltf();
                    spatialStore.updateObject({
                      preset: p.id as HologramPresetId,
                      selectedPart: null,
                      hiddenParts: [],
                      exploded: false,
                    });
                    spatialStore.setNotice(`Loaded ${p.label}`);
                    setLibraryOpen(false);
                  }}
                  className={`flex flex-col rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-red-500 bg-red-950/45 text-white'
                      : 'border-zinc-800 bg-black/50 text-zinc-300 hover:border-red-500/35 hover:text-white'
                  }`}
                >
                  <span className="truncate text-[11px] font-medium">{p.label}</span>
                  <span className="text-[9px] text-zinc-500">{p.category}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Panels Toggle Popover */}
      {panelsMenuOpen && (
        <div className="pointer-events-auto absolute bottom-16 right-6 z-40 w-60 rounded-xl border border-red-500/35 bg-[#08080c]/95 p-2.5 shadow-2xl">
          <div className="mb-1.5 flex items-center justify-between border-b border-red-500/18 pb-1.5">
            <span className="text-[10px] font-semibold tracking-wider text-zinc-200 uppercase">
              Workspace Panels
            </span>
            <button
              type="button"
              onClick={() => spatialStore.resetPanels()}
              className="text-[10px] text-red-400 hover:text-red-300"
            >
              Reset
            </button>
          </div>
          <div className="space-y-1">
            {PANEL_TOGGLES.map((item) => {
              const found = spatial.panels.find((p) => p.kind === item.kind);
              const visible = Boolean(found?.visible);
              return (
                <button
                  key={item.kind}
                  type="button"
                  onClick={() => spatialStore.togglePanelKind(item.kind)}
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-[11px] transition-colors ${
                    visible
                      ? 'bg-red-950/45 text-red-200'
                      : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                  }`}
                >
                  <span>{item.label}</span>
                  <span className="font-mono text-[9px] uppercase">{visible ? 'On' : 'Off'}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hidden GLB/GLTF File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={(e) => {
          handleFileUpload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Collapsible Bottom Control Dock (keeps center unobstructed) */}
      <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-30 flex flex-col items-center gap-1.5 px-3">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="pointer-events-auto flex items-center gap-1 rounded-full border border-red-500/25 bg-[#08080c]/92 px-2.5 py-0.5 text-[10px] text-zinc-400 hover:border-red-500/45 hover:text-zinc-100"
          title="Toggle controls (H)"
        >
          {dockOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          <span>Controls</span>
        </button>

        {dockOpen && (
          <div className="pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-xl border border-red-500/28 bg-[#08080c]/94 px-2 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.8)]">
            <button
              type="button"
              onClick={() => {
                setPanelsMenuOpen(false);
                setLibraryOpen((v) => !v);
              }}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-colors ${
                libraryOpen
                  ? 'border-red-500 bg-red-950/55 text-white'
                  : 'border-zinc-800 text-zinc-200 hover:border-red-500/40'
              }`}
            >
              <Box className="h-3.5 w-3.5 text-red-400" />
              <span>Models</span>
            </button>

            <button
              type="button"
              onClick={() =>
                spatialStore.updateObject({
                  interactionMode: spatial.object.interactionMode === 'rotate' ? 'move' : 'rotate',
                })
              }
              className="flex items-center gap-1 rounded-lg border border-zinc-800 px-2 py-1 text-[11px] text-zinc-200 hover:border-red-500/40"
              title="Switch drag mode"
            >
              <Move className="h-3.5 w-3.5 text-red-400" />
              <span className="capitalize">{spatial.object.interactionMode}</span>
            </button>

            <button
              type="button"
              onClick={() => spatialStore.updateObject({ exploded: !spatial.object.exploded })}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                spatial.object.exploded
                  ? 'border-red-500 bg-red-950/55 text-red-100'
                  : 'border-zinc-800 text-zinc-200 hover:border-red-500/40'
              }`}
              title="Internal structure / Explode view (X)"
            >
              <Sparkles className="h-3.5 w-3.5 text-red-400" />
              <span>{spatial.object.exploded ? 'Internal' : 'Solid'}</span>
            </button>

            <select
              value={spatial.settings.materialMode}
              onChange={(e) =>
                spatialStore.updateSettings({
                  materialMode: e.target.value as SpatialMaterialMode,
                })
              }
              className="rounded-lg border border-zinc-800 bg-black px-2 py-1 text-[11px] text-zinc-200 focus:border-red-500/50 focus:outline-none"
              aria-label="Material mode"
            >
              <option value="hologram">Hologram</option>
              <option value="wireframe">Wireframe</option>
              <option value="pbr">PBR Studio</option>
              <option value="xray">X-Ray</option>
            </select>

            <select
              value={spatial.settings.lightingPreset}
              onChange={(e) =>
                spatialStore.updateSettings({
                  lightingPreset: e.target.value as SpatialLightingPreset,
                })
              }
              className="rounded-lg border border-zinc-800 bg-black px-2 py-1 text-[11px] text-zinc-200 focus:border-red-500/50 focus:outline-none"
              aria-label="Lighting preset"
            >
              <option value="crimson_core">Crimson Core</option>
              <option value="studio_white">Studio White</option>
              <option value="obsidian_stealth">Obsidian</option>
              <option value="clinical_xray">Clinical X-Ray</option>
            </select>

            <button
              type="button"
              onClick={() => spatialStore.updateSettings({ gridVisible: !spatial.settings.gridVisible })}
              className={`rounded-lg border p-1.5 transition-colors ${
                spatial.settings.gridVisible
                  ? 'border-red-500/45 bg-red-950/40 text-red-200'
                  : 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
              title="Toggle grid (G)"
            >
              <Grid className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                setLibraryOpen(false);
                setPanelsMenuOpen((v) => !v);
              }}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                panelsMenuOpen
                  ? 'border-red-500 bg-red-950/55 text-white'
                  : 'border-zinc-800 text-zinc-200 hover:border-red-500/40'
              }`}
            >
              <Layers className="h-3.5 w-3.5 text-red-400" />
              <span>Panels</span>
            </button>

            {onToggleCamera && (
              <button
                type="button"
                onClick={onToggleCamera}
                className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition-colors ${
                  cameraActive
                    ? 'border-red-500/60 bg-red-950/55 text-red-100'
                    : 'border-zinc-800 text-zinc-200 hover:border-red-500/40'
                }`}
                title="Toggle camera hand tracking"
              >
                <Hand className="h-3.5 w-3.5" />
                <span>{cameraActive ? 'Hands On' : 'Hands'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => spatialStore.resetObject()}
              className="rounded-lg border border-zinc-800 p-1.5 text-zinc-300 hover:border-red-500/40 hover:text-white"
              title="Reset object (R)"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
